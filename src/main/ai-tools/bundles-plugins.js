'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const {
  TOOLBAR_ICON_PRESETS,
  normalizePluginId,
  validateJsSyntax,
  validatePluginStatic,
} = require('../ai-plugin-check');
const { ctx } = require('../app-context');
const { COSMETIC_RULES } = require('../cosmetic-catalog');
const { listPalettes } = require('../md3-palettes');
const downloads = require('../downloads');
const plugins = require('../plugins');
const pluginsHost = require('../plugins/host');
const pluginsState = require('../plugins/state');
const pluginsRegistry = require('../plugins/registry');
const pluginsInstaller = require('../plugins/installer');
const { createZip } = require('../plugins/zip');
const logger = require('../logger');
const { getAppContext } = require('./browser-tools');
const { execConfigureSettings } = require('./settings-media');

/**
 * Набор инструментов (function calling) для ИИ-агента «Окти».
 *
 * Позволяет агенту читать состояние клиента, управлять лентой, поиском,
 * плеером, вкладками, лайками/избранным/подписками/комментариями и настройками,
 * скачивать ролики, работать с чатом, собирать и экспортировать сборки, а также
 * писать, проверять и устанавливать плагины.
 */

const MAX_PLUGIN_DOCS_CHARS = 24000;

const REGISTRY_FILE = path.join(__dirname, '..', '..', '..', 'plugins', 'registry.json');

const PACKAGES_DIR = path.join(__dirname, '..', '..', '..', 'plugins', 'packages');

const PLUGIN_UI_BEST_PRACTICES = [
  '# ВАЖНО ДЛЯ ОКИ / ИИ: точные правила Plugin 2.0 и частые ошибки',
  '- НЕ пиши плагин, если нужно поменять цвет, текст, иконку, шрифт или скрыть кнопку самого интерфейса TikTok Octo (Настройки, шапка, меню) — используй инструмент `customize_ui`. `page:css` действует ТОЛЬКО на tiktok.com!',
  '- В `permissions[]` НЕ включай встроенные базовые API (`"ui"`, `"storage"`, `"notify"`). Указывай только нужные права, например `["ui:window"]` или `["page:css"]`.',
  `- Пресеты иконок toolbar (\`TOOLBAR_ICON_PRESETS\`): ${[...TOOLBAR_ICON_PRESETS].join(', ')} (ИЛИ короткий эмодзи 1-2 символа вроде \`"🧮"\`, НЕ выдумывай имена вроде \`"calculate"\`).`,
  '- В `octo.ui.toolbar.add`, `octo.commands.add`, `octo.ui.panelRow`, `octo.ui.contextMenu.add`, `octo.shortcuts.add` колбэк называется `run`, НЕ `onClick`.',
  '- Событие смены темы называется `octo.onThemeChange(fn)` (НЕ `octo.onTheme`).',
  '- В `contentScripts` путь к скрипту задаётся полем `file: "content.js"` (НЕ `js`).',
  '- В `panel.html` подключай `<link rel="stylesheet" href="__octo_ui.css" />` и внешний `<script src="panel.js"></script>`. Запрещены inline `<script>` и `onclick=`.',
  '',
  '## Рецепт 1: Отдельное окно + кнопка в верхней полосе (`permissions: ["ui:window"]`)',
  '```js',
  "const WIN = { id: 'tool', title: 'Калькулятор', file: 'panel.html', width: 320, height: 440 };",
  'octo.onActivate(() => {',
  '  octo.ui.toolbar.add({',
  "    id: 'tool-btn',",
  "    title: 'Калькулятор',",
  "    icon: '🧮',",
  '    run: () => octo.ui.window.open(WIN),',
  '  });',
  '});',
  '```',
  '',
  '## Рецепт 2: Стилизация сайта tiktok.com (`permissions: ["page:css"]`)',
  '```js',
  "const STYLE_ID = 'custom-page-style';",
  'octo.onActivate(() => {',
  "  octo.page.setCSS(STYLE_ID, 'video { border-radius: 16px; }', { targets: ['page'] });",
  '});',
  'octo.onDeactivate(() => { octo.page.removeCSS(STYLE_ID); });',
  '```',
  '',
  '## Рецепт 3: Скрипт на странице TikTok (`permissions: ["page:script"]`)',
  '`plugin.json`: `"contentScripts": [{ "id": "cs", "file": "content.js", "matches": ["https://www.tiktok.com/*"], "target": "page" }]`',
  'В `content.js` используй `octoBridge.onCleanup(fn)` и `document`.',
  '',
].join('\n');

function readPluginDocsText() {
  const candidates = [
    path.join(__dirname, '..', '..', 'renderer', 'plugins-docs', 'llms.txt'),
    path.join(__dirname, '..', '..', '..', 'docs', 'plugins', 'llms.txt'),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        const ref = fs.readFileSync(file, 'utf8');
        return `${PLUGIN_UI_BEST_PRACTICES}\n${ref}`.slice(0, MAX_PLUGIN_DOCS_CHARS);
      }
    } catch {
      /* пробуем следующий путь */
    }
  }
  return PLUGIN_UI_BEST_PRACTICES;
}

function readCatalogPlugins() {
  const byId = new Map();

  try {
    if (fs.existsSync(REGISTRY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
      for (const item of parsed?.plugins || []) {
        if (!item || !item.id) continue;
        const releases = Array.isArray(item.releases) ? item.releases : [];
        const latest = releases[0] || {};
        byId.set(item.id, {
          id: item.id,
          name: item.name || item.id,
          description: item.description || '',
          version: latest.version || '1.0.0',
          permissions: Array.isArray(latest.permissions) ? latest.permissions : [],
          networkHosts: Array.isArray(latest.networkHosts) ? latest.networkHosts : [],
          sha256: latest.sha256 || '',
          download: latest.download || '',
          category: item.category || '',
        });
      }
    }
  } catch {
    /* локальный реестр опционален */
  }

  const cached = pluginsRegistry.getCache();
  for (const item of cached?.plugins || []) {
    if (!item || !item.id) continue;
    const rel = item.latest || (Array.isArray(item.releases) ? item.releases[0] : {}) || {};
    byId.set(item.id, {
      id: item.id,
      name: item.name || item.id,
      description: item.description || '',
      version: rel.version || byId.get(item.id)?.version || '1.0.0',
      permissions: Array.isArray(rel.permissions) ? rel.permissions : [],
      networkHosts: Array.isArray(rel.networkHosts) ? rel.networkHosts : [],
      sha256: rel.sha256 || '',
      download: rel.download || '',
      category: item.category || byId.get(item.id)?.category || '',
    });
  }

  const installedIds = new Set((ctx.plugins?.items || []).map((p) => p.id));
  const enabledIds = new Set((ctx.plugins?.items || []).filter((p) => p.enabled).map((p) => p.id));

  return [...byId.values()].map((entry) => {
    const exactLocal = path.join(PACKAGES_DIR, `${entry.id}-${entry.version}.octoplugin`);
    let localFile = fs.existsSync(exactLocal) ? exactLocal : '';
    if (!localFile && fs.existsSync(PACKAGES_DIR)) {
      try {
        const match = fs
          .readdirSync(PACKAGES_DIR)
          .find((name) => name.startsWith(`${entry.id}-`) && name.endsWith('.octoplugin'));
        if (match) localFile = path.join(PACKAGES_DIR, match);
      } catch {
        /* без локальных пакетов */
      }
    }
    return {
      ...entry,
      installed: installedIds.has(entry.id),
      enabled: enabledIds.has(entry.id),
      localFile,
    };
  });
}

async function resolveCatalogPackageBuffer(entry) {
  if (entry.localFile && fs.existsSync(entry.localFile)) {
    const buf = fs.readFileSync(entry.localFile);
    if (entry.sha256) {
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      if (actual !== entry.sha256.toLowerCase()) {
        throw new Error(`Контрольная сумма локального пакета ${entry.id} не совпадает с каталогом`);
      }
    }
    return buf;
  }
  if (entry.download) {
    const { buffer } = await pluginsInstaller.downloadPackage({
      version: entry.version,
      download: entry.download,
      sha256: entry.sha256,
    });
    return buffer;
  }
  throw new Error(`Пакет плагина ${entry.id} недоступен для загрузки`);
}

function collectPluginFilesForZip(rootDir, currentDir = rootDir, entries = [], ref = { bytes: 0 }) {
  const list = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const item of list) {
    if (item.name === 'node_modules' || item.name === '.git' || item.name.startsWith('.DS_')) {
      continue;
    }
    const full = path.join(currentDir, item.name);
    if (item.isDirectory()) {
      collectPluginFilesForZip(rootDir, full, entries, ref);
      continue;
    }
    if (!item.isFile()) continue;
    const data = fs.readFileSync(full);
    ref.bytes += data.length;
    if (ref.bytes > 8 * 1024 * 1024 || entries.length >= 200) {
      throw new Error('Размер плагина превышает допустимый предел для экспорта');
    }
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    entries.push({ name: rel, data });
  }
  return entries;
}

function packInstalledPluginBuffer(pluginId) {
  const rec = (ctx.plugins?.items || []).find((p) => p.id === pluginId);
  if (!rec) throw new Error(`Плагин "${pluginId}" не установлен`);
  const dir =
    rec.devDir && fs.existsSync(rec.devDir) ? rec.devDir : pluginsState.pluginDir(pluginId);
  if (!dir || !fs.existsSync(dir)) {
    throw new Error(`Папка плагина "${pluginId}" не найдена`);
  }
  const entries = collectPluginFilesForZip(dir);
  const version = rec.version || '1.0.0';
  return {
    id: pluginId,
    name: rec.name || pluginId,
    version,
    filename: `${pluginId}-${version}.octoplugin`,
    buffer: createZip(entries),
  };
}

function writeBufferToDownloads(filename, buf, mimeType) {
  const dlDir = app.getPath('downloads');
  fs.mkdirSync(dlDir, { recursive: true });
  const targetPath = downloads.uniquePath(path.join(dlDir, filename));
  const tmpPath = `${targetPath}.tmp`;
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, targetPath);

  const managed = downloads.registerManaged(
    {
      name: path.basename(targetPath),
      path: targetPath,
      sourceUrl: '',
      url: '',
      mimeType: mimeType || 'application/octet-stream',
      state: 'progressing',
    },
    { cancel: () => {} },
  );
  managed.finish('completed', {
    path: targetPath,
    name: path.basename(targetPath),
    totalBytes: buf.length,
    receivedBytes: buf.length,
    mimeType: mimeType || 'application/octet-stream',
    status: 200,
  });
  return targetPath;
}

function sanitizeBundleSlug(name) {
  const clean = String(name || 'custom')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9а-яё._-]+/gi, '-')
    .replace(/^-+|-+$/g, '');
  return (clean || 'custom').slice(0, 40);
}

async function execBundleTools(args = {}, options = {}) {
  const action = String(args.action || '').trim();
  const confirmActions = options.confirmActions !== false;
  const bypassConfirm = options.bypassConfirm === true;

  if (action === 'list_catalog') {
    const catalog = readCatalogPlugins().map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      version: item.version,
      permissions: item.permissions,
      installed: item.installed,
      enabled: item.enabled,
      localReady: Boolean(item.localFile),
    }));
    const installed = (ctx.plugins?.items || []).map((p) => ({
      id: p.id,
      name: p.name,
      version: p.version,
      enabled: Boolean(p.enabled),
      source: p.source,
    }));
    return {
      ok: true,
      catalog,
      installed,
      palettes: listPalettes().map((p) => p.id),
      cosmeticIds: COSMETIC_RULES.map((r) => r.id),
    };
  }

  if (action === 'install_from_catalog') {
    const pluginId = String(args.id || args.pluginId || '').trim();
    if (!pluginId) return { ok: false, error: 'Укажите id плагина из каталога' };
    const entry = readCatalogPlugins().find((c) => c.id === pluginId);
    if (!entry) return { ok: false, error: `Плагин "${pluginId}" не найден в каталоге` };
    let buffer;
    try {
      buffer = await resolveCatalogPackageBuffer(entry);
    } catch (err) {
      return { ok: false, error: err?.message || 'Не удалось получить пакет плагина' };
    }
    const inspected = plugins.inspectArchiveBuffer(buffer, {
      source: 'catalog',
      ...(entry.signature ? { signature: entry.signature } : {}),
    });
    if (!inspected.ok) {
      return { ok: false, error: `Пакет не прошёл проверку: ${inspected.error}` };
    }
    const enable = args.enable !== false;
    if (confirmActions && !bypassConfirm) {
      return {
        requiresConfirmation: true,
        kind: 'plugin_install',
        source: 'catalog',
        title: `Установить плагин «${inspected.preview.name}» из каталога`,
        summary: `${inspected.preview.name} v${inspected.preview.version} (${inspected.preview.id})`,
        detail: inspected.preview.description || entry.description || '',
        permissions: inspected.preview.permissions || [],
        hosts: inspected.preview.networkHosts || [],
        files: [],
        bufferBase64: buffer.toString('base64'),
        enable,
      };
    }
    const res = await plugins.installFromBuffer(buffer, {
      source: 'catalog',
      auto: true,
      enable,
      ...(entry.signature ? { signature: entry.signature } : {}),
    });
    if (!res?.ok) return { ok: false, error: res?.error || 'Не удалось установить плагин' };
    logger.info('ai-tools', 'catalog plugin installed', { id: pluginId });
    return { ok: true, plugin: res.record };
  }

  if (action === 'export_plugin_package') {
    const pluginId = String(args.id || args.pluginId || '').trim();
    if (!pluginId) return { ok: false, error: 'Укажите id установленного плагина' };
    try {
      const packed = packInstalledPluginBuffer(pluginId);
      const savedPath = writeBufferToDownloads(
        packed.filename,
        packed.buffer,
        'application/octet-stream',
      );
      logger.info('ai-tools', 'plugin package exported', {
        id: pluginId,
        bytes: packed.buffer.length,
      });
      return {
        ok: true,
        id: pluginId,
        filename: path.basename(savedPath),
        path: savedPath,
        bytes: packed.buffer.length,
      };
    } catch (err) {
      return { ok: false, error: err?.message || 'Не удалось экспортировать пакет плагина' };
    }
  }

  if (action === 'apply_bundle') {
    const bundleName = String(args.name || 'Пользовательская сборка').trim();
    const settingsPatch = args.settings && typeof args.settings === 'object' ? args.settings : null;
    const enableList = Array.isArray(args.enablePlugins) ? args.enablePlugins.map(String) : [];
    const disableList = Array.isArray(args.disablePlugins) ? args.disablePlugins.map(String) : [];
    const catalogIds = Array.isArray(args.catalogPlugins) ? args.catalogPlugins.map(String) : [];

    const catalog = readCatalogPlugins();
    const installedIds = new Set((ctx.plugins?.items || []).map((p) => p.id));
    const missingCatalog = catalogIds.filter((id) => !installedIds.has(id));

    if (missingCatalog.length > 0 && confirmActions && !bypassConfirm) {
      const permSet = new Set();
      const hostSet = new Set();
      for (const id of missingCatalog) {
        const entry = catalog.find((c) => c.id === id);
        if (!entry) {
          return { ok: false, error: `Плагин "${id}" из сборки не найден в каталоге` };
        }
        (entry.permissions || []).forEach((p) => permSet.add(p));
        (entry.networkHosts || []).forEach((h) => hostSet.add(h));
      }
      return {
        requiresConfirmation: true,
        kind: 'bundle_apply',
        title: `Применить сборку «${bundleName}»`,
        summary: `Будут установлены из каталога: ${missingCatalog.join(', ')}`,
        detail: settingsPatch ? 'Также будут применены настройки темы, оформления и плеера.' : '',
        permissions: [...permSet],
        hosts: [...hostSet],
        files: [],
        actionArgs: args,
      };
    }

    const installedCatalog = [];
    for (const id of catalogIds) {
      if (!installedIds.has(id)) {
        const entry = catalog.find((c) => c.id === id);
        if (!entry) {
          return { ok: false, error: `Плагин "${id}" не найден в каталоге` };
        }
        const buf = await resolveCatalogPackageBuffer(entry);
        const ins = await plugins.installFromBuffer(buf, {
          source: 'catalog',
          auto: true,
          enable: true,
        });
        if (!ins?.ok) return { ok: false, error: ins?.error || `Ошибка установки ${id}` };
        installedCatalog.push(id);
      } else {
        await plugins.setEnabled(id, true);
      }
    }

    for (const id of enableList) {
      await plugins.setEnabled(id, true);
    }
    for (const id of disableList) {
      await plugins.setEnabled(id, false);
    }

    let settingsResult = null;
    if (settingsPatch) {
      settingsResult = await execConfigureSettings(settingsPatch);
    }

    let exported = null;
    if (args.exportToDownloads === true) {
      exported = await execBundleTools({
        action: 'export_bundle',
        name: bundleName,
        includePlugins: [
          ...new Set([
            ...catalogIds,
            ...enableList,
            ...(ctx.plugins?.items || []).filter((p) => p.enabled).map((p) => p.id),
          ]),
        ],
      });
    }

    logger.info('ai-tools', 'bundle applied', {
      installedCount: installedCatalog.length,
      hasSettings: Boolean(settingsResult),
      exported: Boolean(exported?.ok),
    });

    return {
      ok: true,
      name: bundleName,
      installedCatalog,
      enabledPlugins: [...new Set([...catalogIds, ...enableList])],
      disabledPlugins: disableList,
      settingsApplied: settingsResult?.applied || [],
      exported: exported?.ok ? exported : null,
    };
  }

  if (action === 'export_bundle') {
    const bundleName = String(args.name || 'TikTok Octo Bundle').trim();
    const ctxSnap = await getAppContext();
    const allItems = ctx.plugins?.items || [];
    const targetIds = Array.isArray(args.includePlugins)
      ? [...new Set(args.includePlugins.map(String))]
      : allItems.filter((p) => p.enabled).map((p) => p.id);

    const entries = [];
    const bundledPlugins = [];
    for (const id of targetIds) {
      const rec = allItems.find((p) => p.id === id);
      if (!rec) continue;
      try {
        const packed = packInstalledPluginBuffer(id);
        const relPkg = `plugins/${packed.filename}`;
        entries.push({ name: relPkg, data: packed.buffer });
        bundledPlugins.push({
          id: packed.id,
          name: packed.name,
          version: packed.version,
          enabled: Boolean(rec.enabled),
          file: relPkg,
        });
      } catch {
        /* пропускаем плагин, если его каталог недоступен */
      }
    }

    const bundleManifest = {
      schema: 1,
      name: bundleName,
      exportedAt: new Date().toISOString(),
      settings: ctxSnap.settings,
      plugins: bundledPlugins,
    };
    const readme = [
      `Сборка TikTok Octo: ${bundleName}`,
      `Экспортировано: ${bundleManifest.exportedAt}`,
      '',
      `Включено плагинов: ${bundledPlugins.length}`,
      ...bundledPlugins.map((p) => `- ${p.name} (${p.id} v${p.version}) -> ${p.file}`),
      '',
      'Файлы .octoplugin из папки plugins/ можно установить в менеджере плагинов («Установить из файла»).',
    ].join('\n');

    entries.push({
      name: 'bundle.json',
      data: Buffer.from(JSON.stringify(bundleManifest, null, 2), 'utf8'),
    });
    entries.push({ name: 'README.txt', data: Buffer.from(readme, 'utf8') });

    const archiveBuf = createZip(entries);
    const filename = `tiktok-octo-bundle-${sanitizeBundleSlug(bundleName)}.zip`;
    const savedPath = writeBufferToDownloads(filename, archiveBuf, 'application/zip');
    logger.info('ai-tools', 'bundle exported', {
      pluginCount: bundledPlugins.length,
      bytes: archiveBuf.length,
    });
    return {
      ok: true,
      name: bundleName,
      filename: path.basename(savedPath),
      path: savedPath,
      pluginCount: bundledPlugins.length,
      plugins: bundledPlugins.map((p) => p.id),
    };
  }

  return { ok: false, error: `Неизвестное действие со сборкой: ${action}` };
}

function coerceJsonObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return { ...value };
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value.trim());
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function detectRuntimeLogError(logs, sinceTime = 0) {
  for (let i = (logs || []).length - 1; i >= 0; i -= 1) {
    const item = logs[i];
    if (!item || typeof item.message !== 'string') continue;
    const itemTs = item.at ? Date.parse(item.at) : 0;
    if (sinceTime > 0 && Number.isFinite(itemTs) && itemTs > 0 && itemTs < sinceTime) {
      continue;
    }
    if (
      item.level === 'error' ||
      /^(?:[A-Z]\w*Error|Error|SyntaxError|TypeError|ReferenceError):|Нет разрешения |некорректный id|отклонён/i.test(
        item.message,
      )
    ) {
      return item.message;
    }
  }
  return '';
}

async function verifyInstalledPluginRuntime(pluginId, { timeoutMs = 1800, startedAt = 0 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let entry = pluginsHost.getHost(pluginId);

  while (Date.now() < deadline) {
    entry = pluginsHost.getHost(pluginId);
    if (entry?.error) break;
    if (entry?.ready && entry?.active) {
      await new Promise((r) => setTimeout(r, 180));
      entry = pluginsHost.getHost(pluginId) || entry;
      break;
    }
    await new Promise((r) => setTimeout(r, 80));
  }

  const rawLogs = pluginsHost.getLogs(pluginId, 20);
  const logErr = detectRuntimeLogError(rawLogs, startedAt);
  const lastError = String(entry?.error || entry?.record?.lastError || logErr || '').trim();
  const active = Boolean(entry?.active);
  const ready = Boolean(entry?.ready);
  return {
    ok: !lastError && active,
    ready,
    active,
    lastError,
    toolbarButtons: entry?.toolbarButtons?.size || 0,
    commands: entry?.commands?.size || 0,
    panelRows: entry?.panelRows?.size || 0,
    logs: rawLogs.slice(-15).map((l) => l.message),
  };
}

function bumpPatchVersion(rawVersion) {
  const match = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(String(rawVersion || '').trim());
  if (!match) return '1.0.1';
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}${match[4] || ''}`;
}

async function execPluginTools(args = {}, options = {}) {
  const action = String(args.action || '').trim();
  const confirmActions = options.confirmActions !== false;
  const bypassConfirm = options.bypassConfirm === true;

  if (action === 'get_docs') {
    return { ok: true, docs: readPluginDocsText() };
  }
  if (action === 'list') {
    return {
      ok: true,
      plugins: (plugins.getState?.()?.installed || ctx.plugins?.items || []).map((p) => ({
        id: p.id,
        name: p.name,
        version: p.version,
        enabled: Boolean(p.enabled),
        source: p.source || '',
        lastError: p.lastError || p.error || '',
        permissions: (p.permissions || []).map((perm) => perm.id || perm),
        settings: (p.settings || []).map((s) => ({ key: s.key, type: s.type, value: s.value })),
      })),
    };
  }
  if (action === 'read_files') {
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, error: 'Укажите id плагина' };
    return plugins.readPluginFiles(id);
  }
  if (action === 'diagnose') {
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, error: 'Укажите id плагина' };
    const fullList = plugins.getState?.()?.installed || ctx.plugins?.items || [];
    const rec = fullList.find((p) => p.id === id);
    if (!rec) return { ok: false, error: `Плагин "${id}" не найден` };
    const entry = pluginsHost.getHost(id);
    const logs = pluginsHost.getLogs(id, 30);
    return {
      ok: true,
      plugin: {
        id: rec.id,
        name: rec.name,
        version: rec.version,
        enabled: Boolean(rec.enabled),
        source: rec.source || '',
        permissions: (rec.permissions || []).map((perm) => perm.id || perm),
      },
      active: Boolean(entry?.active),
      ready: Boolean(entry?.ready),
      lastError: String(
        entry?.error || rec.lastError || rec.error || detectRuntimeLogError(logs, 0) || '',
      ),
      toolbarButtons: entry?.toolbarButtons?.size || 0,
      commands: entry?.commands?.size || 0,
      panelRows: entry?.panelRows?.size || 0,
      logs,
    };
  }
  if (action === 'create_or_update') {
    const rawManifest = coerceJsonObject(args.manifest);
    const rawFiles = coerceJsonObject(args.files);
    if (!rawManifest) return { ok: false, error: 'Укажите объект manifest (plugin.json)' };
    if (!rawFiles || !Object.keys(rawFiles).length) {
      return { ok: false, error: 'Укажите объект files с кодом плагина (например, index.js)' };
    }

    const normalizedId = normalizePluginId(rawManifest.id || rawManifest.name);
    const existing = (ctx.plugins?.items || []).find((p) => p.id === normalizedId);
    if (existing && args.updateExisting !== true) {
      const existingName = String(existing.name || '')
        .trim()
        .toLowerCase();
      const wantedName = String(rawManifest.name || '')
        .trim()
        .toLowerCase();
      const sameFamily =
        existingName &&
        wantedName &&
        (existingName.includes(wantedName) || wantedName.includes(existingName));
      if (!sameFamily) {
        return {
          ok: false,
          error:
            `Плагин с id "${normalizedId}" («${existing.name}») уже установлен. ` +
            `Не перезаписывайте чужой плагин: придумайте новый уникальный id (например "ai.<имя>"), ` +
            `либо передайте updateExisting: true, если действительно обновляете именно «${existing.name}».`,
        };
      }
    }

    const manifest = {
      apiVersion: 1,
      minAppVersion: '2.0.0',
      version: '1.0.0',
      license: 'MIT',
      author: { name: 'Octi AI' },
      main: 'index.js',
      ...rawManifest,
      id: normalizedId,
    };
    if (existing && manifest.version === existing.version) {
      manifest.version = bumpPatchVersion(existing.version);
    }

    const filesMap = {};
    for (const [rawPath, rawContent] of Object.entries(rawFiles)) {
      const cleanPath = String(rawPath || '')
        .replace(/^\/+/, '')
        .replace(/\\/g, '/');
      if (!cleanPath || cleanPath === 'plugin.json') continue;
      filesMap[cleanPath] = String(rawContent ?? '');
    }
    filesMap['plugin.json'] = JSON.stringify(manifest, null, 2);

    const syntaxCheck = validateJsSyntax(filesMap, manifest.module === true);
    if (!syntaxCheck.ok) return syntaxCheck;

    const staticCheck = validatePluginStatic(manifest, filesMap);
    if (!staticCheck.ok) return staticCheck;

    const entries = Object.entries(filesMap).map(([name, text]) => ({
      name,
      data: Buffer.from(text, 'utf8'),
    }));
    let archiveBuffer;
    try {
      archiveBuffer = createZip(entries);
    } catch (err) {
      return { ok: false, error: `Ошибка сборки пакета плагина: ${err.message}` };
    }

    const inspected = plugins.inspectArchiveBuffer(archiveBuffer, { source: 'ai' });
    if (!inspected.ok) {
      return { ok: false, error: `Манифест/пакет не прошёл проверку: ${inspected.error}` };
    }

    const enable = args.enable !== false;
    if (confirmActions && !bypassConfirm) {
      return {
        requiresConfirmation: true,
        kind: 'plugin_install',
        title: inspected.update
          ? `Обновить плагин «${inspected.preview.name}»`
          : `Установить плагин «${inspected.preview.name}»`,
        summary: `${inspected.preview.name} v${inspected.preview.version} (${inspected.preview.id})`,
        detail: inspected.preview.description || '',
        permissions: inspected.preview.permissions || [],
        hosts: inspected.preview.networkHosts || [],
        files: Object.entries(filesMap).map(([filePath, content]) => ({
          path: filePath,
          content: content.slice(0, 6000),
          truncated: content.length > 6000,
        })),
        bufferBase64: archiveBuffer.toString('base64'),
        enable,
      };
    }

    const startedAt = Date.now();
    const res = await plugins.installFromBuffer(archiveBuffer, {
      source: 'ai',
      auto: true,
      enable,
    });
    if (!res?.ok) return { ok: false, error: res?.error || 'Не удалось установить плагин' };

    let runtime = null;
    if (res.record?.enabled) {
      runtime = await verifyInstalledPluginRuntime(res.record.id, { startedAt });
    }
    logger.info('ai-tools', 'plugin installed by agent', {
      id: res.record.id,
      version: res.record.version,
      enabled: res.record.enabled,
      runtimeError: runtime?.lastError || '',
    });
    if (runtime && runtime.lastError) {
      return {
        ok: false,
        error: `Плагин «${res.record.name}» установлен, но возникла ошибка запуска: ${runtime.lastError}`,
        plugin: res.record,
        runtime,
        autoFixHint:
          'Исправь ошибку через plugin_tools(action="patch_file") или create_or_update с updateExisting: true и проверь снова.',
      };
    }
    return { ok: true, plugin: res.record, runtime };
  }

  if (action === 'patch_file') {
    const id = String(args.id || '').trim();
    const targetFile = String(args.file || '')
      .replace(/^\/+/, '')
      .replace(/\\/g, '/')
      .trim();
    if (!id) return { ok: false, error: 'Укажите id плагина для точечной правки' };
    if (!targetFile) return { ok: false, error: 'Укажите относительный путь файла (file)' };

    const readRes = plugins.readPluginFiles(id);
    if (!readRes?.ok || !readRes.files) {
      return { ok: false, error: readRes?.error || `Не удалось прочитать файлы плагина "${id}"` };
    }
    const existingFiles = { ...readRes.files };
    let manifestObj = null;
    try {
      manifestObj = JSON.parse(existingFiles['plugin.json'] || '{}');
    } catch {
      return { ok: false, error: 'Некорректный plugin.json у существующего плагина' };
    }
    delete existingFiles['plugin.json'];

    if (typeof args.content === 'string') {
      if (targetFile === 'plugin.json') {
        try {
          manifestObj = JSON.parse(args.content);
        } catch (err) {
          return { ok: false, error: `Некорректный JSON в plugin.json: ${err.message}` };
        }
      } else {
        existingFiles[targetFile] = args.content;
      }
    } else if (Array.isArray(args.edits) && args.edits.length) {
      const currentText =
        targetFile === 'plugin.json'
          ? JSON.stringify(manifestObj, null, 2)
          : existingFiles[targetFile];
      if (typeof currentText !== 'string') {
        return {
          ok: false,
          error: `Файл "${targetFile}" не найден в плагине "${id}". Доступны: ${Object.keys(
            existingFiles,
          ).join(', ')}`,
        };
      }
      let patched = currentText;
      for (let i = 0; i < args.edits.length; i += 1) {
        const edit = args.edits[i];
        const find = typeof edit?.find === 'string' ? edit.find : '';
        const replace = typeof edit?.replace === 'string' ? edit.replace : '';
        if (!find) {
          return { ok: false, error: `Правка #${i + 1}: пустое поле find` };
        }
        if (!patched.includes(find)) {
          return {
            ok: false,
            error: `Правка #${i + 1}: фрагмент не найден в "${targetFile}". Прочитай файл через read_files и укажи точный фрагмент.`,
          };
        }
        patched = patched.replace(find, () => replace);
      }
      if (targetFile === 'plugin.json') {
        try {
          manifestObj = JSON.parse(patched);
        } catch (err) {
          return { ok: false, error: `После правки plugin.json стал невалидным: ${err.message}` };
        }
      } else {
        existingFiles[targetFile] = patched;
      }
    } else {
      return {
        ok: false,
        error:
          'Для patch_file передайте массив edits ([{find, replace}]) или новое содержимое content',
      };
    }

    const manifestPatch = coerceJsonObject(args.manifestPatch);
    if (manifestPatch) {
      manifestObj = { ...manifestObj, ...manifestPatch };
    }
    manifestObj.id = id;

    return execPluginTools(
      {
        action: 'create_or_update',
        updateExisting: true,
        manifest: manifestObj,
        files: existingFiles,
        enable: args.enable !== false,
      },
      options,
    );
  }

  if (action === 'trigger_action') {
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, error: 'Укажите id плагина' };
    const entry = pluginsHost.getHost(id);
    if (!entry || !entry.active) {
      return { ok: false, error: `Плагин "${id}" не активен или не установлен` };
    }
    const buttonId = String(args.buttonId || '').trim();
    const commandName = String(args.command || '').trim();
    if (commandName) {
      const ran = pluginsHost.runCommand(`plugin:${id}:${commandName}`);
      return ran
        ? { ok: true, id, command: commandName }
        : { ok: false, error: `Команда "${commandName}" не найдена у плагина "${id}"` };
    }
    const buttons = [...(entry.toolbarButtons?.values?.() || [])];
    const targetBtn = buttonId ? buttons.find((b) => b.id === buttonId) : buttons[0];
    if (!targetBtn) {
      return {
        ok: false,
        error: `У плагина "${id}" нет кнопок в верхней полосе`,
        commands: [...(entry.commands?.keys?.() || [])],
      };
    }
    const ran = pluginsHost.runCommand(`plugin:${id}:toolbar:${targetBtn.id}`);
    return ran
      ? { ok: true, id, buttonId: targetBtn.id, title: targetBtn.title }
      : { ok: false, error: `Не удалось запустить кнопку "${targetBtn.id}" плагина "${id}"` };
  }

  if (action === 'manage') {
    const op = String(args.op || '').trim();
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, error: 'Укажите id плагина' };
    if (op === 'enable') return plugins.setEnabled(id, true);
    if (op === 'disable') return plugins.setEnabled(id, false);
    if (op === 'toggle') return plugins.toggle(id);
    if (op === 'set_setting') {
      return plugins.savePluginSetting(id, String(args.settingKey || ''), args.settingValue);
    }
    if (op === 'remove') {
      if (confirmActions && !bypassConfirm) {
        return {
          requiresConfirmation: true,
          kind: 'plugin_remove',
          title: 'Удалить плагин',
          summary: `Удалить плагин ${id}?`,
          detail: 'Файлы и данные плагина будут удалены.',
          actionArgs: { ...args, action: 'manage', op: 'remove', id },
        };
      }
      return plugins.remove(id, { auto: true });
    }
    return { ok: false, error: `Неизвестная операция с плагином: ${op}` };
  }

  return { ok: false, error: `Неизвестное действие plugin_tools: ${action}` };
}

module.exports = {
  verifyInstalledPluginRuntime,
  execBundleTools,
  execPluginTools,
};
