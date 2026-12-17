'use strict';

const { safeStorage } = require('electron');
const fs = require('node:fs');
const { ctx, toast } = require('../../app-context');
const { normalizeSettingValue } = require('../manifest');
const { prepareWorld, ensurePageWorld } = require('../page-world');
const { setRecordSettings } = require('../installer');
const { LIMITS } = require('../constants');
const { normalizeTikTokUrl } = require('../navigation');
const cosmetics = require('../../cosmetics');
const { normalizeAccelerator } = require('../accelerator');
const pageNetwork = require('../page-network');
const panelWindow = require('../panel-window');
const logger = require('../../logger');
const {
  UNHANDLED,
  STORAGE_MAX_BATCH_KEYS,
  LOCAL_ID_RE,
  isSafeStorageKey,
  notifyChange,
  send,
  getAllKnownWebContents,
  hasPermission,
  checkRateLimit,
  rateLimited,
  rateLimitError,
  scheduleSave,
  storageSize,
  hostForbidden,
  permissionDenied,
  pageContents,
  targetWebContents,
  resolvePluginAssetFile,
  listPluginAssets,
} = require('./context');
const {
  hasCommittedPage,
  waitForCommittedPage,
  applyCss,
  applyNamedCss,
  removeNamedCss,
  totalCssBytes,
  reapplyCss,
  syncWatchTimer,
  pollWatchersFor,
  collectMediaInfoScript,
  pollAllVideoWatchers,
  syncVideoWatchTimer,
  executePageScript,
} = require('./page-bridge');
const { openPluginDialog, markReady } = require('./lifecycle');

async function handleCoreApi(entry, method, payload) {
  switch (method) {
    case 'ready':
      markReady(entry);
      return { ok: true };

    case 'command.add': {
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const title = typeof payload?.title === 'string' ? payload.title.trim().slice(0, 80) : '';
      if (!LOCAL_ID_RE.test(id) || !title) return hostForbidden('Некорректная команда');
      if (!entry.commands.has(id) && entry.commands.size >= LIMITS.maxCommands) {
        return hostForbidden('Слишком много команд');
      }
      entry.commands.set(id, {
        id,
        title,
        description:
          typeof payload?.description === 'string' ? payload.description.trim().slice(0, 200) : '',
      });
      notifyChange();
      return { ok: true, result: `plugin:${entry.id}:${id}` };
    }

    case 'command.remove':
      entry.commands.delete(String(payload?.id || ''));
      notifyChange();
      return { ok: true };

    case 'panel.add': {
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const label = typeof payload?.label === 'string' ? payload.label.trim().slice(0, 80) : '';
      if (!LOCAL_ID_RE.test(id) || !label) return hostForbidden('Некорректная строка панели');
      if (!entry.panelRows.has(id) && entry.panelRows.size >= LIMITS.maxPanelRows) {
        return hostForbidden('Слишком много строк панели');
      }
      entry.panelRows.set(id, {
        id,
        label,
        description:
          typeof payload?.description === 'string' ? payload.description.trim().slice(0, 200) : '',
        badge: typeof payload?.badge === 'string' ? payload.badge.trim().slice(0, 24) : '',
      });
      notifyChange();
      return { ok: true, result: `plugin:${entry.id}:row:${id}` };
    }

    case 'panel.update': {
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const existing = entry.panelRows.get(id);
      if (!existing) return hostForbidden('Строка панели не найдена');
      const next = { ...existing };
      if (typeof payload?.label === 'string' && payload.label.trim()) {
        next.label = payload.label.trim().slice(0, 80);
      }
      if (typeof payload?.description === 'string') {
        next.description = payload.description.trim().slice(0, 200);
      }
      if (typeof payload?.badge === 'string') {
        next.badge = payload.badge.trim().slice(0, 24);
      }
      entry.panelRows.set(id, next);
      notifyChange();
      return { ok: true };
    }

    case 'panel.remove':
      entry.panelRows.delete(String(payload?.id || ''));
      notifyChange();
      return { ok: true };

    case 'ui.confirm': {
      if (entry.unloading) return hostForbidden('Плагин выключается');
      const rl = rateLimitError(entry, 'systemCalls', 30, 60_000, 'Слишком много диалогов');
      if (rl) return rl;
      const title =
        typeof payload?.title === 'string' && payload.title.trim()
          ? payload.title.trim().slice(0, 80)
          : entry.manifest.name;
      const message =
        typeof payload?.message === 'string' ? payload.message.trim().slice(0, 400) : '';
      if (!message) return hostForbidden('Нужен текст подтверждения');
      return openPluginDialog(entry, 'confirm', {
        title,
        message,
        confirmText:
          typeof payload?.confirmText === 'string' && payload.confirmText.trim()
            ? payload.confirmText.trim().slice(0, 32)
            : 'Подтвердить',
        cancelText:
          typeof payload?.cancelText === 'string' && payload.cancelText.trim()
            ? payload.cancelText.trim().slice(0, 32)
            : 'Отмена',
      });
    }

    case 'ui.prompt': {
      if (entry.unloading) return hostForbidden('Плагин выключается');
      const rl = rateLimitError(entry, 'systemCalls', 30, 60_000, 'Слишком много диалогов');
      if (rl) return rl;
      const title =
        typeof payload?.title === 'string' && payload.title.trim()
          ? payload.title.trim().slice(0, 80)
          : entry.manifest.name;
      const message =
        typeof payload?.message === 'string' ? payload.message.trim().slice(0, 300) : '';
      return openPluginDialog(entry, 'prompt', {
        title,
        message,
        placeholder:
          typeof payload?.placeholder === 'string' ? payload.placeholder.trim().slice(0, 100) : '',
        defaultValue:
          typeof payload?.defaultValue === 'string' ? payload.defaultValue.slice(0, 1000) : '',
        confirmText:
          typeof payload?.confirmText === 'string' && payload.confirmText.trim()
            ? payload.confirmText.trim().slice(0, 32)
            : 'Готово',
        cancelText:
          typeof payload?.cancelText === 'string' && payload.cancelText.trim()
            ? payload.cancelText.trim().slice(0, 32)
            : 'Отмена',
      });
    }

    case 'ui.pick': {
      if (entry.unloading) return hostForbidden('Плагин выключается');
      const rl = rateLimitError(entry, 'systemCalls', 30, 60_000, 'Слишком много диалогов');
      if (rl) return rl;
      const rawItems = Array.isArray(payload?.items) ? payload.items : [];
      const items = rawItems
        .slice(0, 100)
        .map((item) => {
          if (typeof item === 'string') {
            const label = item.trim().slice(0, 80);
            return label ? { value: label, label, description: '' } : null;
          }
          if (!item || typeof item !== 'object') return null;
          const value = typeof item.value === 'string' ? item.value.slice(0, 120) : '';
          const label = typeof item.label === 'string' ? item.label.trim().slice(0, 80) : '';
          if (!value || !label) return null;
          return {
            value,
            label,
            description:
              typeof item.description === 'string' ? item.description.trim().slice(0, 120) : '',
          };
        })
        .filter(Boolean);
      if (!items.length) return hostForbidden('Нужен хотя бы один вариант для выбора');
      const title =
        typeof payload?.title === 'string' && payload.title.trim()
          ? payload.title.trim().slice(0, 80)
          : entry.manifest.name;
      return openPluginDialog(entry, 'pick', {
        title,
        placeholder:
          typeof payload?.placeholder === 'string'
            ? payload.placeholder.trim().slice(0, 100)
            : 'Поиск…',
        items,
      });
    }

    case 'contextMenu.add': {
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const title = typeof payload?.title === 'string' ? payload.title.trim().slice(0, 80) : '';
      if (!LOCAL_ID_RE.test(id) || !title) return hostForbidden('Некорректный пункт меню');
      if (!entry.contextItems.has(id) && entry.contextItems.size >= 20) {
        return hostForbidden('Слишком много пунктов меню');
      }
      entry.contextItems.set(id, {
        id,
        title,
        description:
          typeof payload?.description === 'string' ? payload.description.trim().slice(0, 200) : '',
      });
      notifyChange();
      return { ok: true };
    }

    case 'contextMenu.remove':
      entry.contextItems.delete(String(payload?.id || ''));
      notifyChange();
      return { ok: true };

    case 'shortcuts.add': {
      if (!hasPermission(entry, 'shortcuts')) {
        return permissionDenied('shortcuts');
      }
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const title = typeof payload?.title === 'string' ? payload.title.trim().slice(0, 80) : '';
      const accelerator = normalizeAccelerator(payload?.accelerator);
      if (!LOCAL_ID_RE.test(id) || !title || !accelerator) {
        return hostForbidden('Некорректная горячая клавиша');
      }
      if (!entry.shortcuts.has(id) && entry.shortcuts.size >= 20) {
        return hostForbidden('Слишком много горячих клавиш');
      }
      entry.shortcuts.set(id, {
        id,
        title,
        accelerator: String(payload.accelerator).trim().slice(0, 80),
        parsed: accelerator,
      });
      notifyChange();
      return { ok: true };
    }

    case 'shortcuts.remove':
      entry.shortcuts.delete(String(payload?.id || ''));
      notifyChange();
      return { ok: true };

    case 'navigate': {
      if (!hasPermission(entry, 'navigation')) {
        return permissionDenied('navigation');
      }
      const url = normalizeTikTokUrl(payload?.url);
      if (!url) return hostForbidden('Разрешены только https-страницы tiktok.com');
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      wc.loadURL(url).catch(() => {});
      return { ok: true, result: url };
    }

    case 'secrets.set': {
      const key = String(payload?.key || '');
      if (!isSafeStorageKey(key)) return hostForbidden('Некорректный ключ секрета');
      if (typeof payload?.value !== 'string') return hostForbidden('Секрет должен быть строкой');
      if (payload.value.length > 64 * 1024) return hostForbidden('Секрет больше 64 КБ');
      if (!safeStorage.isEncryptionAvailable()) {
        return hostForbidden('Системное хранилище секретов недоступно');
      }
      try {
        const encrypted = safeStorage.encryptString(payload.value).toString('base64');
        const next = { ...(entry.record.secrets || {}), [key]: encrypted };
        if (storageSize(next) > 128 * 1024) {
          return hostForbidden('Хранилище секретов заполнено');
        }
        entry.record.secrets = next;
        entry.secretsCleared = false;
        entry.dirtySecrets.set(key, encrypted);
        scheduleSave(entry);
        return { ok: true };
      } catch (err) {
        return hostForbidden(`Не удалось сохранить секрет: ${err.message}`);
      }
    }

    case 'secrets.get': {
      const key = String(payload?.key || '');
      if (!isSafeStorageKey(key)) return hostForbidden('Некорректный ключ секрета');
      const encrypted =
        entry.record.secrets && Object.hasOwn(entry.record.secrets, key)
          ? entry.record.secrets[key]
          : null;
      if (!encrypted) return { ok: true, result: null };
      if (!safeStorage.isEncryptionAvailable()) {
        return hostForbidden('Системное хранилище секретов недоступно');
      }
      try {
        return {
          ok: true,
          result: safeStorage.decryptString(Buffer.from(encrypted, 'base64')),
        };
      } catch {
        return hostForbidden('Не удалось расшифровать секрет');
      }
    }

    case 'secrets.remove': {
      const key = String(payload?.key || '');
      if (!isSafeStorageKey(key)) return hostForbidden('Некорректный ключ секрета');
      const secrets = { ...(entry.record.secrets || {}) };
      delete secrets[key];
      entry.record.secrets = secrets;
      entry.dirtySecrets.set(key, null);
      scheduleSave(entry);
      return { ok: true };
    }

    case 'secrets.clear':
      entry.record.secrets = {};
      entry.secretsCleared = true;
      entry.dirtySecrets.clear();
      scheduleSave(entry);
      return { ok: true };

    case 'notify': {
      const rl = rateLimitError(entry, 'notifyCalls', 40, 60_000, 'Слишком много уведомлений');
      if (rl) return rl;
      const text = typeof payload?.text === 'string' ? payload.text.trim().slice(0, 300) : '';
      if (!text) return hostForbidden('Пустое уведомление');
      toast(`${entry.manifest.name}: ${text}`);
      return { ok: true };
    }

    case 'storage.get': {
      const key = String(payload?.key || '');
      if (!isSafeStorageKey(key)) return hostForbidden('Некорректный ключ хранилища');
      const value =
        entry.record.storage && Object.hasOwn(entry.record.storage, key)
          ? entry.record.storage[key]
          : null;
      return { ok: true, result: value };
    }

    case 'storage.set': {
      const key = String(payload?.key || '');
      if (!isSafeStorageKey(key)) return hostForbidden('Некорректный ключ хранилища');
      let value;
      try {
        value = JSON.parse(JSON.stringify(payload?.value ?? null));
      } catch {
        return hostForbidden('Значение не сериализуется в JSON');
      }
      let serialized = '';
      try {
        serialized = JSON.stringify(value);
      } catch {
        return hostForbidden('Значение не сериализуется в JSON');
      }
      if (Buffer.byteLength(serialized, 'utf8') > LIMITS.storageBytes) {
        return hostForbidden('Значение больше лимита хранилища');
      }
      const storage = { ...(entry.record.storage || {}), [key]: value };
      if (storageSize(storage) > LIMITS.storageBytes) {
        return hostForbidden('Хранилище плагина заполнено');
      }
      entry.record.storage = storage;
      entry.storageDirty = true;
      scheduleSave(entry);
      return { ok: true };
    }

    case 'storage.remove': {
      const key = String(payload?.key || '');
      if (!isSafeStorageKey(key)) return hostForbidden('Некорректный ключ хранилища');
      const storage = { ...(entry.record.storage || {}) };
      delete storage[key];
      entry.record.storage = storage;
      entry.storageDirty = true;
      scheduleSave(entry);
      return { ok: true };
    }

    case 'storage.clear':
      entry.record.storage = {};
      entry.storageDirty = true;
      scheduleSave(entry);
      return { ok: true };

    case 'storage.keys':
      return { ok: true, result: Object.keys(entry.record.storage || {}) };

    case 'storage.usage':
      return {
        ok: true,
        result: {
          bytes: storageSize(entry.record.storage || {}),
          limit: LIMITS.storageBytes,
        },
      };

    case 'storage.getAll':
      return { ok: true, result: { ...(entry.record.storage || {}) } };

    case 'storage.setMany': {
      const entries = payload?.entries;
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
        return hostForbidden('storage.setMany: нужен объект');
      }
      const pairs = Object.entries(entries);
      if (pairs.length > STORAGE_MAX_BATCH_KEYS) {
        return hostForbidden(`storage.setMany: максимум ${STORAGE_MAX_BATCH_KEYS} ключей за вызов`);
      }
      const next = { ...(entry.record.storage || {}) };
      for (const [key, rawVal] of pairs) {
        if (!isSafeStorageKey(key)) {
          return hostForbidden(`Некорректный ключ хранилища: ${key}`);
        }
        let val;
        try {
          val = JSON.parse(JSON.stringify(rawVal ?? null));
        } catch {
          return hostForbidden(`Значение «${key}» не сериализуется в JSON`);
        }
        next[key] = val;
      }
      if (storageSize(next) > LIMITS.storageBytes) {
        return hostForbidden('Хранилище плагина заполнено');
      }
      entry.record.storage = next;
      entry.storageDirty = true;
      scheduleSave(entry);
      return { ok: true };
    }

    case 'theme.get':
      return {
        ok: true,
        result: {
          mode: ctx.themeMode || 'dark',
          ...cosmetics.getThemePayload(),
        },
      };

    case 'settings.get':
      return { ok: true, result: { ...entry.record.settings } };

    case 'settings.set': {
      const key = typeof payload?.key === 'string' ? payload.key : '';
      const def = (entry.manifest.settings || []).find((item) => item.key === key);
      if (!def) return hostForbidden(`Неизвестная настройка: ${key}`);
      if (def.type === 'secret' || def.type === 'action' || def.type === 'section') {
        return hostForbidden('Эту настройку нельзя изменить через settings.set');
      }
      const nextVal = normalizeSettingValue(def, payload?.value);
      const nextSettings = { ...(entry.record.settings || {}), [key]: nextVal };
      entry.record.settings = nextSettings;
      if (!entry.record.dev) {
        setRecordSettings(entry.record, { [key]: nextVal });
      }
      send(entry, 'settings-changed', { settings: { ...nextSettings } });
      panelWindow.broadcastSettings(entry.id, { ...nextSettings });
      notifyChange(true);
      return { ok: true, result: nextVal };
    }

    case 'assets.read': {
      const resolved = resolvePluginAssetFile(entry, payload?.path);
      if (!resolved) return hostForbidden('Файл плагина не найден');
      const encoding = payload?.encoding || 'utf8';
      if (!['utf8', 'base64', 'bytes'].includes(encoding)) {
        return hostForbidden('Некорректная кодировка (utf8, base64 или bytes)');
      }
      try {
        const buf = fs.readFileSync(resolved.file);
        if (encoding === 'bytes') return { ok: true, result: new Uint8Array(buf) };
        return { ok: true, result: buf.toString(encoding) };
      } catch (err) {
        return hostForbidden(`Не удалось прочитать файл: ${err.message}`);
      }
    }

    case 'assets.list':
      return { ok: true, result: listPluginAssets(entry) };

    case 'page.css': {
      if (!hasPermission(entry, 'page:css')) {
        return permissionDenied('page:css');
      }
      const rl = rateLimitError(entry, 'cssCalls', 240, 60_000, 'Слишком много изменений CSS');
      if (rl) return rl;
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const css = typeof payload?.css === 'string' ? payload.css : '';
      const cssBytes = Buffer.byteLength(css, 'utf8');
      if (cssBytes > LIMITS.cssBytes) {
        return hostForbidden(`CSS больше ${Math.round(LIMITS.cssBytes / 1024)} КБ`);
      }
      if (totalCssBytes(entry) + cssBytes > LIMITS.cssBytes * 2) {
        return hostForbidden('Слишком много CSS для одного плагина');
      }
      entry.cssBlocks.push(css);
      const evicted = entry.cssBlocks.length > 32;
      if (evicted) entry.cssBlocks.shift();
      if (hasCommittedPage(wc)) {
        if (evicted) await reapplyCss(entry, { includeChat: false });
        else await applyCss(entry, css);
      } else {
        logger.debug('plugin', 'CSS queued until page ready', { id: entry.id });
      }
      return { ok: true };
    }

    case 'page.setCSS': {
      if (!hasPermission(entry, 'page:css')) {
        return permissionDenied('page:css');
      }
      const rl = rateLimitError(entry, 'cssCalls', 240, 60_000, 'Слишком много изменений CSS');
      if (rl) return rl;
      const id = typeof payload?.id === 'string' ? payload.id : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('Некорректный id CSS-блока');
      const nonScopedCount = [...entry.namedCss.values()].filter((v) => !v.scopedWc).length;
      if (!entry.namedCss.has(id) && nonScopedCount >= 32) {
        return hostForbidden('Слишком много именованных CSS-блоков');
      }
      if (!(await pageContents(entry)) && !getAllKnownWebContents().length) {
        return hostForbidden('Страница ещё не готова');
      }
      const css = typeof payload?.css === 'string' ? payload.css : '';
      const cssBytes = Buffer.byteLength(css, 'utf8');
      if (cssBytes > LIMITS.cssBytes) {
        return hostForbidden(`CSS больше ${Math.round(LIMITS.cssBytes / 1024)} КБ`);
      }
      const prevCss = entry.namedCss.get(id)?.css || '';
      const prevLen = prevCss ? Buffer.byteLength(prevCss, 'utf8') : 0;
      if (totalCssBytes(entry) - prevLen + cssBytes > LIMITS.cssBytes * 2) {
        return hostForbidden('Слишком много CSS для одного плагина');
      }
      await applyNamedCss(entry, id, css, payload?.targets);
      return { ok: true };
    }

    case 'page.removeCSS': {
      if (!hasPermission(entry, 'page:css')) {
        return permissionDenied('page:css');
      }
      const id = typeof payload?.id === 'string' ? payload.id : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('Некорректный id CSS-блока');
      await removeNamedCss(entry, id);
      return { ok: true };
    }

    case 'page.getMediaInfo': {
      if (!hasPermission(entry, 'page:script')) {
        return permissionDenied('page:script');
      }
      const rl = rateLimitError(
        entry,
        'pageCalls',
        400,
        60_000,
        'Слишком много запросов со страницы',
      );
      if (rl) return rl;
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      if (!hasCommittedPage(wc) && !(await waitForCommittedPage(wc))) {
        return hostForbidden('Страница ещё не готова');
      }
      if (!(await prepareWorld(wc, entry.worldId))) {
        return hostForbidden('Не удалось включить защиту изолированного мира страницы');
      }
      try {
        const result = await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
          { code: collectMediaInfoScript(true) },
        ]);
        return { ok: true, result };
      } catch (err) {
        return hostForbidden(`Ошибка чтения страницы: ${err.message}`);
      }
    }

    case 'page.waitFor': {
      if (!hasPermission(entry, 'page:script')) {
        return permissionDenied('page:script');
      }
      const rl = rateLimitError(
        entry,
        'pageCalls',
        400,
        60_000,
        'Слишком много запросов со страницы',
      );
      if (rl) return rl;
      const selector = typeof payload?.selector === 'string' ? payload.selector.trim() : '';
      if (!selector || selector.length > 200 || /[\0\n\r]/.test(selector)) {
        return hostForbidden('Некорректный CSS-селектор');
      }
      const timeoutMs = Math.min(30_000, Math.max(200, Number(payload?.timeoutMs) || 10_000));
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      if (!hasCommittedPage(wc) && !(await waitForCommittedPage(wc))) {
        return hostForbidden('Страница ещё не готова');
      }
      if (!(await ensurePageWorld(wc, entry.worldId))) {
        return hostForbidden('Не удалось включить защиту изолированного мира страницы');
      }
      try {
        const result = await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
          {
            code: `new Promise((resolve) => {
              const sel = ${JSON.stringify(selector)};
              const read = () => {
                try {
                  const nodes = document.querySelectorAll(sel);
                  if (!nodes.length) return null;
                  const first = nodes[0];
                  const attrs = {};
                  if (first.attributes) {
                    for (let i = 0; i < Math.min(20, first.attributes.length); i += 1) {
                      const a = first.attributes[i];
                      attrs[a.name] = String(a.value || '').slice(0, 400);
                    }
                  }
                  return {
                    found: true,
                    count: nodes.length,
                    text: String(first.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 500),
                    attrs,
                  };
                } catch (err) {
                  return { found: false, error: String(err && err.message || err) };
                }
              };
              const immediate = read();
              if (immediate) { resolve(immediate); return; }
              let done = false;
              let timer = null;
              let observer = null;
              const finish = (val) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                if (observer) observer.disconnect();
                resolve(val);
              };
              observer = new MutationObserver(() => {
                const hit = read();
                if (hit) finish(hit);
              });
              observer.observe(document.documentElement || document, {
                childList: true,
                subtree: true,
                attributes: true,
              });
              timer = setTimeout(() => finish({ found: false }), ${timeoutMs});
            })`,
          },
        ]);
        if (result && typeof result.error === 'string') {
          return hostForbidden('Некорректный CSS-селектор');
        }
        return { ok: true, result: result || { found: false } };
      } catch (err) {
        return hostForbidden(`Ошибка ожидания элемента: ${err.message}`);
      }
    }

    case 'page.watch': {
      if (!hasPermission(entry, 'page:script')) {
        return permissionDenied('page:script');
      }
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const selector = typeof payload?.selector === 'string' ? payload.selector.trim() : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('Некорректный id наблюдателя');
      if (!selector || selector.length > 200 || /[\0\n\r]/.test(selector)) {
        return hostForbidden('Некорректный CSS-селектор');
      }
      if (!entry.watchers.has(id) && entry.watchers.size >= 10) {
        return hostForbidden('Слишком много наблюдателей на странице');
      }
      const attributes = Array.isArray(payload?.attributes)
        ? payload.attributes
            .filter((item) => typeof item === 'string' && /^[a-zA-Z0-9._:-]{1,48}$/.test(item))
            .slice(0, 12)
        : [];
      const limit = Math.min(30, Math.max(1, Number(payload?.limit) || 12));
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      if (hasCommittedPage(wc)) {
        if (!(await prepareWorld(wc, entry.worldId))) {
          return hostForbidden('Не удалось включить защиту изолированного мира страницы');
        }
        try {
          await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
            { code: `document.querySelector(${JSON.stringify(selector)}); true;` },
          ]);
        } catch {
          return hostForbidden('Некорректный CSS-селектор');
        }
      } else {
        const execTarget =
          entry.frame && !entry.frame.isDestroyed()
            ? entry.frame
            : entry.wc && !entry.wc.isDestroyed()
              ? entry.wc
              : null;
        if (!execTarget) {
          return hostForbidden('Некорректный CSS-селектор');
        }
        try {
          await execTarget.executeJavaScript(
            `document.querySelector(${JSON.stringify(selector)}); true;`,
          );
        } catch {
          return hostForbidden('Некорректный CSS-селектор');
        }
      }
      entry.watchers.set(id, {
        selector,
        attributes,
        limit,
        target: payload?.target,
        lastHash: '',
      });
      syncWatchTimer();
      pollWatchersFor(entry).catch(() => {});
      return { ok: true };
    }

    case 'page.unwatch': {
      if (!hasPermission(entry, 'page:script')) {
        return permissionDenied('page:script');
      }
      entry.watchers.delete(String(payload?.id || ''));
      syncWatchTimer();
      return { ok: true };
    }

    case 'page.videoWatch': {
      if (!hasPermission(entry, 'page:script')) {
        return permissionDenied('page:script');
      }
      entry.watchingVideo = Boolean(payload?.enabled);
      if (!entry.watchingVideo) entry.lastVideoSig = '';
      syncVideoWatchTimer();
      if (entry.watchingVideo) pollAllVideoWatchers().catch(() => {});
      return { ok: true };
    }

    case 'page.postMessage': {
      if (!hasPermission(entry, 'page:script')) {
        return permissionDenied('page:script');
      }
      const channel =
        typeof payload?.channel === 'string' ? payload.channel.trim().slice(0, 64) : '';
      if (!channel) return hostForbidden('Нужен канал сообщения (channel)');
      let dataJson = 'null';
      try {
        dataJson = JSON.stringify(payload?.data === undefined ? null : payload.data);
      } catch {
        return hostForbidden('Данные сообщения не сериализуются в JSON');
      }
      if (dataJson && dataJson.length > LIMITS.messageBytes) {
        return hostForbidden('Сообщение больше 8 МБ');
      }
      const target = payload?.target || 'active';
      const wc = targetWebContents(target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      if (!hasCommittedPage(wc)) {
        if (target === 'chat' || !(await waitForCommittedPage(wc))) {
          return hostForbidden('Страница ещё не готова');
        }
      }
      if (!(await ensurePageWorld(wc, entry.worldId))) {
        return hostForbidden('Не удалось включить защиту изолированного мира страницы');
      }
      try {
        await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
          {
            code: `(() => {
              if (typeof globalThis.__octoDeliverBridge === 'function') {
                globalThis.__octoDeliverBridge(${JSON.stringify(channel)}, ${dataJson});
                return true;
              }
              return false;
            })()`,
          },
        ]);
        return { ok: true };
      } catch (err) {
        return hostForbidden(`Ошибка доставки сообщения: ${err.message}`);
      }
    }

    case 'page.getResources': {
      if (!hasPermission(entry, 'page:network')) {
        return permissionDenied('page:network');
      }
      const wc = await pageContents(entry);
      if (!wc) return { ok: true, result: [] };
      return {
        ok: true,
        result: pageNetwork.getResources(wc.session, payload, entry.resourceSince),
      };
    }

    case 'page.clearResources': {
      if (!hasPermission(entry, 'page:network')) {
        return permissionDenied('page:network');
      }
      entry.resourceSince = Date.now();
      return { ok: true };
    }

    case 'session.fetch':
      return pageNetwork.handleSessionFetch(entry, payload, {
        hasPermissionFn: hasPermission,
        checkRateLimitFn: checkRateLimit,
        rateLimitedFn: rateLimited,
      });

    case 'page.run': {
      if (!hasPermission(entry, 'page:script')) {
        return permissionDenied('page:script');
      }
      const rl = rateLimitError(
        entry,
        'pageCalls',
        400,
        60_000,
        'Слишком много скриптов на странице',
      );
      if (rl) return rl;
      return executePageScript(entry, payload?.code, payload?.args, {
        target: payload?.target,
        timeoutMs: payload?.timeoutMs,
      });
    }

    case 'page.runFile': {
      if (!hasPermission(entry, 'page:script')) {
        return permissionDenied('page:script');
      }
      const rl = rateLimitError(
        entry,
        'pageCalls',
        400,
        60_000,
        'Слишком много скриптов на странице',
      );
      if (rl) return rl;
      const relFile = typeof payload?.file === 'string' ? payload.file : '';
      const resolved = resolvePluginAssetFile(entry, relFile, LIMITS.pageScriptBytes);
      if (!resolved || !resolved.relative.endsWith('.js')) {
        return hostForbidden('Файл скрипта .js не найден внутри пакета плагина');
      }
      let code;
      try {
        code = fs.readFileSync(resolved.file, 'utf8');
      } catch (err) {
        return hostForbidden(`Не удалось прочитать скрипт: ${err.message}`);
      }
      return executePageScript(entry, code, payload?.args, {
        target: payload?.target,
        timeoutMs: payload?.timeoutMs,
      });
    }
    default:
      return UNHANDLED;
  }
}

module.exports = { handleCoreApi };
