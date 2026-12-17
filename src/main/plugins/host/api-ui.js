'use strict';

const { ClipboardItem, Notification, clipboard, nativeImage } = require('electron');
const { Blob } = require('node:buffer');
const fs = require('node:fs');
const path = require('node:path');
const { toast } = require('../../app-context');
const { LIMITS } = require('../constants');
const { normalizeTikTokUrl } = require('../navigation');
const { evalInPage } = require('../../page-eval');
const i18n = require('../../i18n');
const { findAppLanguage } = require('../../language-catalog');
const panelWindow = require('../panel-window');
const atmosphere = require('../atmosphere');
const discordRpc = require('../discord-rpc');
const {
  UNHANDLED,
  LOCAL_ID_RE,
  notifyChange,
  send,
  getTabsModule,
  hasPermission,
  rateLimitError,
  hostForbidden,
  permissionDenied,
  pageContents,
  resolveToolbarIcon,
  buildAppStateSnapshot,
} = require('./context');
const { createSession } = require('./protocol');
const { overlayNodeId } = require('./page-bridge');
const { clearAlarms, scheduleAlarm } = require('./network');

async function handleUiApi(entry, method, payload) {
  switch (method) {
    case 'ui.window.open':
      return panelWindow.open(entry, payload, {
        hasPermissionFn: hasPermission,
        createSessionFn: createSession,
        sendFn: send,
      });

    case 'ui.window.close':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return panelWindow.close(entry, payload?.id);

    case 'ui.window.postMessage':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return panelWindow.postMessage(entry, payload?.id, payload?.data);

    case 'ui.window.list':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return { ok: true, result: panelWindow.list(entry.id) };

    case 'ui.window.isOpen':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return { ok: true, result: panelWindow.isOpen(entry.id, payload?.id) };

    case 'ui.window.update':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return panelWindow.update(entry, payload?.id, payload?.patch || payload);

    case 'ui.sidebar.open':
      return panelWindow.openSidebar(entry, payload, {
        hasPermissionFn: hasPermission,
        createSessionFn: createSession,
        sendFn: send,
      });

    case 'ui.sidebar.update':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return panelWindow.updateSidebar(entry, payload);

    case 'ui.sidebar.close':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return panelWindow.closeSidebar(entry);

    case 'ui.sidebar.get':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return { ok: true, result: panelWindow.getSidebarInfo(entry) };

    case 'ui.popover.open':
      return panelWindow.openPopover(entry, payload, {
        hasPermissionFn: hasPermission,
        createSessionFn: createSession,
        sendFn: send,
      });

    case 'ui.popover.update':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return panelWindow.updatePopover(entry, payload);

    case 'ui.popover.close':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return panelWindow.closePopover(entry);

    case 'ui.popover.get':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      return { ok: true, result: panelWindow.getPopoverInfo(entry) };

    case 'ui.statusWidget.set': {
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
      const text = typeof payload?.text === 'string' ? payload.text.trim().slice(0, 64) : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('statusWidget.set: некорректный id');
      if (!entry.statusWidgets.has(id) && entry.statusWidgets.size >= 4) {
        return hostForbidden('Максимум 4 виджета статуса на плагин');
      }
      const resolvedIcon =
        typeof payload?.icon === 'string' && payload.icon.trim()
          ? resolveToolbarIcon(entry, payload.icon)
          : { iconType: 'none', iconValue: '' };
      const tone =
        payload?.tone === 'accent' ||
        payload?.tone === 'success' ||
        payload?.tone === 'warning' ||
        payload?.tone === 'error'
          ? payload.tone
          : 'default';
      const progress =
        typeof payload?.progress === 'number' && Number.isFinite(payload.progress)
          ? Math.max(0, Math.min(100, payload.progress))
          : undefined;
      entry.statusWidgets.set(id, {
        id,
        text,
        tooltip: typeof payload?.tooltip === 'string' ? payload.tooltip.trim().slice(0, 120) : '',
        iconType: resolvedIcon.iconType === 'data' ? 'none' : resolvedIcon.iconType,
        iconValue: resolvedIcon.iconType === 'data' ? '' : resolvedIcon.iconValue,
        tone,
        ...(progress !== undefined ? { progress } : {}),
      });
      notifyChange();
      return { ok: true, result: `plugin:${entry.id}:widget:${id}` };
    }

    case 'ui.statusWidget.update': {
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
      const existing = entry.statusWidgets.get(id);
      if (!existing) return hostForbidden('Виджет статуса не найден');
      const next = { ...existing };
      if (typeof payload?.text === 'string') next.text = payload.text.trim().slice(0, 64);
      if (typeof payload?.tooltip === 'string') next.tooltip = payload.tooltip.trim().slice(0, 120);
      if (typeof payload?.icon === 'string') {
        const resolvedIcon = payload.icon.trim()
          ? resolveToolbarIcon(entry, payload.icon)
          : { iconType: 'none', iconValue: '' };
        next.iconType = resolvedIcon.iconType === 'data' ? 'none' : resolvedIcon.iconType;
        next.iconValue = resolvedIcon.iconType === 'data' ? '' : resolvedIcon.iconValue;
      }
      if (
        payload?.tone === 'default' ||
        payload?.tone === 'accent' ||
        payload?.tone === 'success' ||
        payload?.tone === 'warning' ||
        payload?.tone === 'error'
      ) {
        next.tone = payload.tone;
      }
      if (payload?.progress === null) {
        delete next.progress;
      } else if (typeof payload?.progress === 'number' && Number.isFinite(payload.progress)) {
        next.progress = Math.max(0, Math.min(100, payload.progress));
      }
      entry.statusWidgets.set(id, next);
      notifyChange();
      return { ok: true };
    }

    case 'ui.statusWidget.remove':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      entry.statusWidgets.delete(String(payload?.id || ''));
      notifyChange();
      return { ok: true };

    case 'tabs.list': {
      const tabs = getTabsModule();
      return {
        ok: true,
        result: tabs?.getPublicState?.() || {
          activeId: 'feed',
          feedFrozen: false,
          feedUrl: '',
          feedTitle: 'Лента',
          items: [],
        },
      };
    }

    case 'tabs.getActive': {
      const tabs = getTabsModule();
      const pub = tabs?.getPublicState?.();
      if (!pub || pub.activeId === 'feed') {
        return {
          ok: true,
          result: {
            id: 'feed',
            url: pub?.feedUrl || '',
            title: pub?.feedTitle || 'Лента',
            kind: 'page',
            isFeed: true,
          },
        };
      }
      const active = (pub.items || []).find((item) => item.id === pub.activeId);
      return {
        ok: true,
        result: active
          ? { ...active, isFeed: false }
          : {
              id: 'feed',
              url: pub.feedUrl || '',
              title: pub.feedTitle || 'Лента',
              kind: 'page',
              isFeed: true,
            },
      };
    }

    case 'tabs.open': {
      if (!hasPermission(entry, 'navigation')) return permissionDenied('navigation');
      const target = normalizeTikTokUrl(payload?.url);
      if (!target) return hostForbidden('Разрешены только адреса tiktok.com');
      const tabs = getTabsModule();
      if (!tabs) return hostForbidden('Вкладки недоступны');
      const id = tabs.open(target, {
        background: payload?.background === true,
        forceNew: payload?.forceNew === true,
        title: typeof payload?.title === 'string' ? payload.title : undefined,
      });
      if (!id) return hostForbidden('Не удалось открыть вкладку');
      return { ok: true, result: { id, url: target } };
    }

    case 'tabs.activate': {
      if (!hasPermission(entry, 'navigation')) return permissionDenied('navigation');
      const tabs = getTabsModule();
      if (!tabs) return hostForbidden('Вкладки недоступны');
      return { ok: true, result: Boolean(tabs.activate(String(payload?.id || 'feed'))) };
    }

    case 'tabs.close': {
      if (!hasPermission(entry, 'navigation')) return permissionDenied('navigation');
      const tabs = getTabsModule();
      if (!tabs) return hostForbidden('Вкладки недоступны');
      return { ok: true, result: Boolean(tabs.close(String(payload?.id || ''))) };
    }

    case 'alarms.create': {
      const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('alarms.create: некорректный id');
      if (!entry.alarms.has(id) && entry.alarms.size >= 16) {
        return hostForbidden('Максимум 16 таймеров для одного плагина');
      }
      const maxDelay = 7 * 86_400_000;
      const periodMs =
        payload?.periodMs !== undefined && payload?.periodMs !== null
          ? Math.min(maxDelay, Math.max(10_000, Math.round(Number(payload.periodMs) || 10_000)))
          : 0;
      const delayMs =
        payload?.delayMs !== undefined && payload?.delayMs !== null
          ? Math.min(maxDelay, Math.max(1000, Math.round(Number(payload.delayMs) || 1000)))
          : periodMs || 1000;
      const prev = entry.alarms.get(id);
      if (prev?.timer) clearTimeout(prev.timer);
      const alarm = { id, periodMs, nextAt: Date.now() + delayMs, timer: null };
      entry.alarms.set(id, alarm);
      scheduleAlarm(entry, alarm);
      return { ok: true, result: { id, delayMs, periodMs, nextAt: alarm.nextAt } };
    }

    case 'alarms.clear': {
      const id = String(payload?.id || '');
      const alarm = entry.alarms.get(id);
      if (!alarm) return { ok: true, result: false };
      if (alarm.timer) clearTimeout(alarm.timer);
      entry.alarms.delete(id);
      return { ok: true, result: true };
    }

    case 'alarms.clearAll':
      clearAlarms(entry);
      return { ok: true };

    case 'alarms.list':
      return {
        ok: true,
        result: [...entry.alarms.values()].map((item) => ({
          id: item.id,
          periodMs: item.periodMs,
          nextAt: item.nextAt,
        })),
      };

    case 'ui.toolbar.add': {
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const title = typeof payload?.title === 'string' ? payload.title.trim().slice(0, 60) : '';
      if (!LOCAL_ID_RE.test(id) || !title) {
        return hostForbidden('toolbar.add: нужны id и title');
      }
      if (!entry.toolbarButtons.has(id) && entry.toolbarButtons.size >= LIMITS.maxToolbarButtons) {
        return hostForbidden(`Максимум ${LIMITS.maxToolbarButtons} кнопки полосы для плагина`);
      }
      const resolvedIcon = resolveToolbarIcon(entry, payload?.icon);
      entry.toolbarButtons.set(id, {
        id,
        title,
        ...resolvedIcon,
        badge: typeof payload?.badge === 'string' ? payload.badge.trim().slice(0, 12) : '',
        active: payload?.active === true,
      });
      notifyChange();
      return { ok: true, result: `plugin:${entry.id}:toolbar:${id}` };
    }

    case 'ui.toolbar.update': {
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const existing = entry.toolbarButtons.get(id);
      if (!existing) return hostForbidden('Кнопка полосы не найдена');
      const next = { ...existing };
      if (typeof payload?.title === 'string' && payload.title.trim()) {
        next.title = payload.title.trim().slice(0, 60);
      }
      if (typeof payload?.icon === 'string') {
        Object.assign(next, resolveToolbarIcon(entry, payload.icon));
      }
      if (typeof payload?.badge === 'string') {
        next.badge = payload.badge.trim().slice(0, 12);
      }
      if (typeof payload?.active === 'boolean') {
        next.active = payload.active;
      }
      entry.toolbarButtons.set(id, next);
      notifyChange();
      return { ok: true };
    }

    case 'ui.toolbar.remove':
      if (!hasPermission(entry, 'ui:window')) return permissionDenied('ui:window');
      entry.toolbarButtons.delete(String(payload?.id || ''));
      notifyChange();
      return { ok: true };

    case 'ui.atmosphere.set': {
      if (!hasPermission(entry, 'ui:atmosphere')) {
        return permissionDenied('ui:atmosphere');
      }
      const rl = rateLimitError(
        entry,
        'systemCalls',
        300,
        60_000,
        'Слишком много обновлений атмосферы',
      );
      if (rl) return rl;
      entry.atmosphereSpec = payload;
      atmosphere.set(entry.id, payload);
      return { ok: true };
    }

    case 'ui.atmosphere.clear':
      if (!hasPermission(entry, 'ui:atmosphere')) {
        return permissionDenied('ui:atmosphere');
      }
      entry.atmosphereSpec = null;
      atmosphere.clear(entry.id);
      return { ok: true };

    case 'app.getState':
      return { ok: true, result: buildAppStateSnapshot() };

    case 'overlay.show': {
      if (!hasPermission(entry, 'overlay')) {
        return permissionDenied('overlay');
      }
      const rl = rateLimitError(entry, 'systemCalls', 300, 60_000, 'Слишком много вызовов API');
      if (rl) return rl;
      const text = String(payload?.text || '')
        .trim()
        .slice(0, 200);
      const subtext =
        typeof payload?.subtext === 'string' ? payload.subtext.trim().slice(0, 120) : '';
      const hasProgress =
        payload?.progress !== undefined &&
        payload?.progress !== null &&
        Number.isFinite(Number(payload.progress));
      const progress = hasProgress ? Math.min(100, Math.max(0, Number(payload.progress))) : null;
      const position = ['top', 'bottom', 'top-right', 'bottom-right'].includes(payload?.position)
        ? payload.position
        : 'top';
      const tone = ['default', 'success', 'error'].includes(payload?.tone)
        ? payload.tone
        : 'default';
      const rawTimeout = payload?.timeoutMs;
      const sticky = rawTimeout === 0;
      const timeout = sticky ? 0 : Math.min(15000, Math.max(500, Number(rawTimeout) || 2500));
      if (!text) return hostForbidden('Нужен текст плашки');
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const rawId = typeof payload?.id === 'string' ? payload.id.trim() : '';
      const id = LOCAL_ID_RE.test(rawId)
        ? rawId
        : `ov-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const nodeId = overlayNodeId(entry.id, id);
      entry.overlays.add(nodeId);
      if (entry.overlays.size > 64) {
        const oldest = entry.overlays.values().next().value;
        if (oldest) entry.overlays.delete(oldest);
      }
      evalInPage(wc, [
        `(() => {
           const ID = ${JSON.stringify(nodeId)};
           let node = document.getElementById(ID);
           const pos = ${JSON.stringify(position)};
           const tone = ${JSON.stringify(tone)};
           if (!node) {
             node = document.createElement('div');
             node.id = ID;
             node.setAttribute('role', 'status');
             const set = (name, value) => node.style.setProperty(name, value, 'important');
             set('position', 'fixed');
             set('z-index', '2147483647');
             set('padding', '10px 18px');
             set('border-radius', '18px');
             set('color', '#ffffff');
             set('font', '500 14px/1.25 system-ui, -apple-system, sans-serif');
             set('pointer-events', 'none');
             set('max-width', '360px');
             set('box-shadow', '0 8px 24px rgba(0,0,0,0.35)');
             const titleEl = document.createElement('div');
             titleEl.dataset.octoOvTitle = '1';
             const subEl = document.createElement('div');
             subEl.dataset.octoOvSub = '1';
             subEl.style.setProperty('font-size', '12px', 'important');
             subEl.style.setProperty('opacity', '0.82', 'important');
             subEl.style.setProperty('margin-top', '2px', 'important');
             const barWrap = document.createElement('div');
             barWrap.dataset.octoOvBar = '1';
             barWrap.style.setProperty('height', '3px', 'important');
             barWrap.style.setProperty('border-radius', '999px', 'important');
             barWrap.style.setProperty('background', 'rgba(255,255,255,0.2)', 'important');
             barWrap.style.setProperty('margin-top', '6px', 'important');
             barWrap.style.setProperty('overflow', 'hidden', 'important');
             const barFill = document.createElement('div');
             barFill.dataset.octoOvFill = '1';
             barFill.style.setProperty('height', '100%', 'important');
             barFill.style.setProperty('background', '#ffffff', 'important');
             barWrap.appendChild(barFill);
             node.append(titleEl, subEl, barWrap);
             document.documentElement.appendChild(node);
           }
           const set = (name, value) => node.style.setProperty(name, value, 'important');
           set('top', pos.startsWith('top') ? '24px' : 'auto');
           set('bottom', pos.startsWith('bottom') ? '24px' : 'auto');
           set('left', pos.endsWith('right') ? 'auto' : '50%');
           set('right', pos.endsWith('right') ? '24px' : 'auto');
           set('transform', pos.endsWith('right') ? 'none' : 'translate(-50%, 0)');
           set(
             'background',
             tone === 'error'
               ? 'rgba(147, 24, 34, 0.94)'
               : tone === 'success'
                 ? 'rgba(22, 101, 52, 0.94)'
                 : 'rgba(24, 24, 27, 0.92)',
           );
           const titleEl = node.querySelector('[data-octo-ov-title]');
           const subEl = node.querySelector('[data-octo-ov-sub]');
           const barWrap = node.querySelector('[data-octo-ov-bar]');
           const barFill = node.querySelector('[data-octo-ov-fill]');
           if (titleEl) titleEl.textContent = ${JSON.stringify(text)};
           if (subEl) {
             const sub = ${JSON.stringify(subtext)};
             subEl.textContent = sub;
             subEl.style.setProperty('display', sub ? 'block' : 'none', 'important');
           }
           if (barWrap && barFill) {
             const pct = ${JSON.stringify(progress)};
             barWrap.style.setProperty('display', pct === null ? 'none' : 'block', 'important');
             if (pct !== null) barFill.style.setProperty('width', pct + '%', 'important');
           }
           clearTimeout(node.__octoTimer);
           if (${timeout} > 0) {
             node.__octoTimer = setTimeout(() => node.remove(), ${timeout});
           }
         })()`,
      ]);
      return { ok: true, result: { id } };
    }

    case 'overlay.hide': {
      if (!hasPermission(entry, 'overlay')) {
        return permissionDenied('overlay');
      }
      const id = String(payload?.id || '');
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('Некорректный id плашки');
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const nodeId = overlayNodeId(entry.id, id);
      entry.overlays.delete(nodeId);
      evalInPage(wc, [
        `(() => {
           const node = document.getElementById(${JSON.stringify(nodeId)});
           if (node) {
             clearTimeout(node.__octoTimer);
             node.remove();
           }
         })()`,
      ]);
      return { ok: true };
    }

    case 'i18n.get': {
      if (!hasPermission(entry, 'i18n')) {
        return permissionDenied('i18n');
      }
      const language = i18n.currentLanguage();
      return {
        ok: true,
        result: { locale: language, dir: findAppLanguage(language).dir },
      };
    }

    case 'clipboard.write': {
      if (!hasPermission(entry, 'clipboard')) {
        return permissionDenied('clipboard');
      }
      const rl = rateLimitError(entry, 'systemCalls', 120, 60_000, 'Слишком часто копируете');
      if (rl) return rl;
      const text = typeof payload?.text === 'string' ? payload.text.slice(0, 100000) : '';
      if (!text) return hostForbidden('Нужен текст');
      await clipboard.writeText(text);
      return { ok: true, result: { length: text.length } };
    }

    case 'clipboard.writeImage': {
      if (!hasPermission(entry, 'clipboard')) {
        return permissionDenied('clipboard');
      }
      const rl = rateLimitError(entry, 'systemCalls', 60, 60_000, 'Слишком часто копируете');
      if (rl) return rl;
      const input = payload?.image;
      let image = null;
      if (typeof input === 'string' && input.startsWith('data:image/')) {
        if (input.length > 24 * 1024 * 1024) return hostForbidden('Картинка слишком большая');
        image = nativeImage.createFromDataURL(input);
      } else if (
        Buffer.isBuffer(input) ||
        input instanceof Uint8Array ||
        ArrayBuffer.isView(input) ||
        input instanceof ArrayBuffer
      ) {
        const buf = Buffer.isBuffer(input)
          ? input
          : input instanceof ArrayBuffer
            ? Buffer.from(input)
            : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
        if (buf.length > 16 * 1024 * 1024) return hostForbidden('Картинка больше 16 МБ');
        image = nativeImage.createFromBuffer(buf);
      } else {
        return hostForbidden('Нужен data URL или Uint8Array картинки');
      }
      if (!image || image.isEmpty()) return hostForbidden('Некорректная картинка');
      if (typeof clipboard.writeImage === 'function') {
        clipboard.writeImage(image);
      } else if (ClipboardItem && typeof clipboard.write === 'function') {
        const png = image.toPNG();
        await clipboard.write([
          new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) }),
        ]);
      } else {
        return hostForbidden('Запись изображения в буфер не поддерживается');
      }
      return { ok: true, result: image.getSize() };
    }

    case 'clipboard.readText': {
      if (!hasPermission(entry, 'clipboard:read')) {
        return permissionDenied('clipboard:read');
      }
      const rl = rateLimitError(
        entry,
        'systemCalls',
        60,
        60_000,
        'Слишком часто читаете буфер обмена',
      );
      if (rl) return rl;
      const text = await Promise.resolve(clipboard.readText());
      return { ok: true, result: String(text || '').slice(0, 100000) };
    }

    case 'os.notify': {
      if (!hasPermission(entry, 'os:notify')) {
        return permissionDenied('os:notify');
      }
      const rl = rateLimitError(
        entry,
        'systemCalls',
        20,
        60_000,
        'Слишком много системных уведомлений',
      );
      if (rl) return rl;
      const title =
        typeof payload?.title === 'string'
          ? payload.title.trim().slice(0, 80)
          : entry.manifest.name;
      const body = typeof payload?.body === 'string' ? payload.body.trim().slice(0, 300) : '';
      if (!title && !body) return hostForbidden('Пустое уведомление');
      const note = { title: title || entry.manifest.name, body };
      if (process.env.OCTO_NOTIFY_LOG) {
        try {
          fs.mkdirSync(path.dirname(process.env.OCTO_NOTIFY_LOG), { recursive: true });
          fs.appendFileSync(process.env.OCTO_NOTIFY_LOG, `${JSON.stringify(note)}\n`);
        } catch {
          /* журнал только для тестов */
        }
      }
      try {
        // Во время E2E не спамим системными уведомлениями на экран пользователя.
        if (
          !process.env.OCTO_NOTIFY_LOG &&
          process.env.OCTO_E2E !== '1' &&
          Notification.isSupported()
        ) {
          new Notification({
            ...note,
            icon: path.join(__dirname, '../../../../build/icon.png'),
          }).show();
        }
      } catch {
        toast(`${entry.manifest.name}: ${body || title}`);
      }
      return { ok: true };
    }

    case 'discord.setActivity': {
      if (!hasPermission(entry, 'presence:discord')) {
        return permissionDenied('presence:discord');
      }
      const rl = rateLimitError(
        entry,
        'systemCalls',
        60,
        60_000,
        'Слишком частые обновления Discord Rich Presence',
      );
      if (rl) return rl;
      const result = await discordRpc.setActivity(entry.id, payload);
      return { ok: true, result };
    }

    case 'discord.clearActivity': {
      if (!hasPermission(entry, 'presence:discord')) {
        return permissionDenied('presence:discord');
      }
      const result = await discordRpc.clearActivity(entry.id);
      return { ok: true, result };
    }

    case 'discord.disconnect': {
      if (!hasPermission(entry, 'presence:discord')) {
        return permissionDenied('presence:discord');
      }
      const result = discordRpc.disconnect(entry.id);
      return { ok: true, result };
    }

    case 'discord.status': {
      if (!hasPermission(entry, 'presence:discord')) {
        return permissionDenied('presence:discord');
      }
      return { ok: true, result: discordRpc.getStatus(entry.id) };
    }
    default:
      return UNHANDLED;
  }
}

module.exports = { handleUiApi };
