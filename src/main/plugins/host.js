'use strict';

const {
  BrowserWindow,
  Notification,
  clipboard,
  ipcMain,
  protocol,
  session,
  safeStorage,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { ctx, toast, setPluginDialogOpen } = require('../app-context');
const { openExternal } = require('../links');
const { isSafeRelativePath, isCompatible, isAllowedNetworkHost } = require('./manifest');
const {
  registerWorld,
  prepareWorld,
  ensurePageWorld,
  wrapPageRun,
  unwrapPageRun,
} = require('./page-world');
const { verifyInstalled, manifestFor, setRecordSettings } = require('./installer');
const { LIMITS, PROTOCOL } = require('./constants');
const state = require('./state');
const { normalizeTikTokUrl } = require('./navigation');
const { evalInPage } = require('../page-eval');
const player = require('../player');
const cosmetics = require('../cosmetics');
const i18n = require('../i18n');
const { findAppLanguage } = require('../language-catalog');
const { normalizeAccelerator, matchesInput } = require('./accelerator');
const logger = require('../logger');

/**
 * Хост плагина.
 *
 * Каждый плагин живёт в собственном скрытом BrowserWindow с sandbox: true,
 * contextIsolation: true и без Node. Страница хоста загружается с
 * octo-plugin://<id>/…, сессия эфемерная, сеть на уровне webRequest запрещена.
 * Всё, что плагину действительно нужно, идёт через узкий IPC-мост с проверкой
 * разрешений. Никакого vm/require: это не границы безопасности.
 */

const hostWindows = new Map();
const unloadingPlugins = new Map();
const pluginSessions = new Map();
const pendingEvents = new Map();
let initialized = false;
let onChange = null;
let notifyTimer = null;
let onError = null;
let nextEventToken = 1;
/** Изолированные миры, уже занятые плагинами в этом запуске. */
const usedWorldIds = new Set();
let networkSession = null;
let watchTimer = null;
let activeDialog = null;
let nextDialogToken = 1;

const LOCAL_ID_RE = /^[a-zA-Z0-9._-]{1,48}$/;
const STORAGE_KEY_RE = /^[a-zA-Z0-9._-]{1,64}$/;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.ico': 'image/x-icon',
};

function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PROTOCOL,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
      },
    },
  ]);
}

function hostHtml(manifest) {
  return `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none';"
    />
    <title>${manifest.name.replace(/[<>&"]/g, '')}</title>
  </head>
  <body>
    <script ${manifest.module ? 'type="module" ' : ''}src="./${manifest.main.replace(/[<>&"]/g, '')}"></script>
  </body>
</html>`;
}

function textResponse(body, status = 200, type = 'text/plain; charset=utf-8') {
  return new Response(body, {
    status,
    headers: {
      'content-type': type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function serveHostFile(manifest) {
  return textResponse(hostHtml(manifest), 200, MIME['.html']);
}

function servePluginFile(id, rawUrl, root = state.pluginDir(id)) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(rawUrl).pathname).replace(/^\/+/, '');
  } catch {
    return textResponse('Bad request', 400);
  }

  if (!isSafeRelativePath(pathname)) return textResponse('Not found', 404);

  const file = path.join(root, ...pathname.split('/'));
  const relative = path.relative(root, file);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return textResponse('Not found', 404);
  }

  try {
    const realRoot = fs.realpathSync(root);
    const realFile = fs.realpathSync(file);
    const realRel = path.relative(realRoot, realFile);
    if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
      return textResponse('Not found', 404);
    }
    const stat = fs.statSync(realFile);
    if (!stat.isFile() || stat.size > LIMITS.fileBytes) return textResponse('Not found', 404);
    const data = fs.readFileSync(realFile);
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        'content-type': MIME[path.extname(realFile).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch {
    return textResponse('Not found', 404);
  }
}

function createSession(id, manifest, entry) {
  const cached = pluginSessions.get(id);
  if (cached) {
    entry.session = cached;
    return cached;
  }

  const ses = session.fromPartition(`octo-plugin-runtime:${id}`);
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setSpellCheckerEnabled(false);

  // Сеть плагину не нужна: его код загружается с octo-plugin://, а данные —
  // через разрешение network и отдельную сессию без cookies.
  ses.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true }),
  );

  ses.protocol.handle(PROTOCOL, (request) => {
    let host;
    let pathname;
    try {
      const url = new URL(request.url);
      host = url.hostname;
      pathname = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    } catch {
      return textResponse('Bad request', 400);
    }
    if (host !== id) return textResponse('Not found', 404);

    // Манифест мог обновиться: точку входа берём у текущего экземпляра.
    const current = hostWindows.get(id);
    if (pathname === '__octo_host.html') {
      return serveHostFile(current ? current.manifest : manifest);
    }
    const root = current?.record?.devDir || state.pluginDir(id);
    return servePluginFile(id, request.url, root);
  });

  pluginSessions.set(id, ses);
  entry.session = ses;
  return ses;
}

function worldIdFor(id) {
  // id стабилен для плагина, уникален в пределах запущенных и не пересекается
  // с WORLD_ID = 4242 из custom-code.js (там живёт «свой JS» пользователя).
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  let candidate = 20000 + (hash % 60000);
  while (usedWorldIds.has(candidate)) {
    candidate += 1;
    if (candidate >= 80000) candidate = 20000;
  }
  usedWorldIds.add(candidate);
  return candidate;
}

function findBySender(sender) {
  for (const entry of hostWindows.values()) {
    if (entry.wc === sender && !entry.wc.isDestroyed()) return entry;
  }
  return null;
}

function registrations(entry) {
  return {
    pluginId: entry.id,
    pluginName: entry.manifest.name,
    commands: [...entry.commands.values()].map((item) => ({ ...item })),
    panelRows: [...entry.panelRows.values()].map((item) => ({ ...item })),
  };
}

function notifyChange(immediate = false) {
  if (!onChange) return;
  if (immediate) {
    clearTimeout(notifyTimer);
    notifyTimer = null;
    onChange();
    return;
  }
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    if (onChange) onChange();
  }, 24);
  if (typeof notifyTimer.unref === 'function') notifyTimer.unref();
}

function saveRuntime(entry, { includeError = false } = {}) {
  if (!entry || entry.record?.dev) return;
  const fresh = state.get(entry.id);
  if (!fresh) return;
  const fields = {};
  if (entry.storageDirty) {
    fields.storage =
      entry.record.storage && typeof entry.record.storage === 'object'
        ? { ...entry.record.storage }
        : {};
  }
  if (entry.secretsCleared || entry.dirtySecrets.size > 0) {
    const nextSecrets = entry.secretsCleared ? {} : { ...(fresh.secrets || {}) };
    for (const [key, value] of entry.dirtySecrets) {
      if (value === null) delete nextSecrets[key];
      else nextSecrets[key] = value;
    }
    fields.secrets = nextSecrets;
    entry.record.secrets = nextSecrets;
  }
  entry.record.lastLogs = entry.logs.slice(-60);
  fields.lastLogs = entry.record.lastLogs;
  if (includeError || entry.lastErrorDirty) {
    fields.lastError = entry.error || entry.record.lastError || '';
  }
  state.patch(entry.id, fields);
  entry.storageDirty = false;
  entry.secretsCleared = false;
  entry.dirtySecrets.clear();
  entry.lastErrorDirty = false;
}

function setError(entry, message, options = {}) {
  entry.error = message;
  entry.active = false;
  entry.lastErrorDirty = true;
  entry.record.lastError = message;
  logger.error('plugin', `${entry.id}: ${message}`, { crash: Boolean(options.crash) });
  pushLog(entry, 'error', message);
  if (options.crash) {
    saveRuntime(entry, { includeError: true });
  }
  if (onError) onError(entry.id, message, options);
}

function pushLog(entry, level, message) {
  if (!entry) return;
  const text = String(message || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
  if (!text) return;
  entry.logs.push({
    at: new Date().toISOString(),
    level: String(level || 'log').slice(0, 16),
    message: text,
  });
  if (entry.logs.length > 120) entry.logs.splice(0, entry.logs.length - 120);
}
function send(entry, type, payload = {}) {
  if (!entry.wc || entry.wc.isDestroyed()) return;
  entry.wc.send('octo:plugin-event', { type, ...payload });
}

function requestDeactivate(entry) {
  if (!entry.wc || entry.wc.isDestroyed() || !entry.ready) return Promise.resolve();
  const token = `evt-${nextEventToken++}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingEvents.delete(token);
      resolve();
    }, 800);
    pendingEvents.set(token, () => {
      clearTimeout(timer);
      pendingEvents.delete(token);
      resolve();
    });
    send(entry, 'deactivate', { token });
  });
}

async function removeCss(entry) {
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) {
    entry.cssKeys = [];
    for (const item of entry.namedCss.values()) item.keys = [];
    return;
  }
  const keys = entry.cssKeys.splice(0);
  for (const item of entry.namedCss.values()) {
    keys.push(...item.keys.splice(0));
  }
  await Promise.all(keys.map((key) => wc.removeInsertedCSS(key).catch(() => {})));
}

function hasCommittedPage(wc) {
  if (!wc || wc.isDestroyed()) return false;
  try {
    return Boolean(wc.getURL());
  } catch {
    return false;
  }
}

function waitForCommittedPage(wc, timeoutMs = 8000) {
  if (hasCommittedPage(wc)) return Promise.resolve(true);
  if (!wc || wc.isDestroyed()) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!wc.isDestroyed()) {
        wc.removeListener('dom-ready', done);
        wc.removeListener('destroyed', done);
      }
      resolve(hasCommittedPage(wc));
    };
    const timer = setTimeout(done, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    wc.once('dom-ready', done);
    wc.once('destroyed', done);
  });
}

async function applyCss(entry, css) {
  const wc = ctx.view?.webContents;
  if (!hasCommittedPage(wc)) return false;
  try {
    const key = await wc.insertCSS(css, { cssOrigin: 'user' });
    entry.cssKeys.push(key);
    return true;
  } catch {
    return false;
  }
}

async function applyNamedCss(entry, id, css) {
  const wc = ctx.view?.webContents;
  const existing = entry.namedCss.get(id);
  if (existing && existing.keys.length && wc && !wc.isDestroyed()) {
    await Promise.all(
      existing.keys.splice(0).map((key) => wc.removeInsertedCSS(key).catch(() => {})),
    );
  }
  entry.namedCss.set(id, { css, keys: [] });
  if (!hasCommittedPage(wc)) {
    logger.debug('plugin', 'named CSS queued until page ready', { id: entry.id, cssId: id });
    return true;
  }
  try {
    const key = await wc.insertCSS(css, { cssOrigin: 'user' });
    const current = entry.namedCss.get(id);
    if (current && current.css === css && !entry.deactivating) {
      current.keys = [key];
    } else {
      wc.removeInsertedCSS(key).catch(() => {});
    }
    return true;
  } catch {
    return true;
  }
}

async function removeNamedCss(entry, id) {
  const existing = entry.namedCss.get(id);
  if (!existing) return;
  entry.namedCss.delete(id);
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  await Promise.all(
    existing.keys.splice(0).map((key) => wc.removeInsertedCSS(key).catch(() => {})),
  );
}

function totalCssBytes(entry) {
  let size = entry.cssBlocks.reduce((sum, block) => sum + block.length, 0);
  for (const item of entry.namedCss.values()) size += item.css.length;
  return size;
}

async function reapplyCss(entry) {
  await removeCss(entry);
  if (!hasPermission(entry, 'page:css')) return;
  const wc = ctx.view?.webContents;
  if (!hasCommittedPage(wc)) return;
  for (const css of entry.cssBlocks) {
    await applyCss(entry, css);
  }
  for (const [id, item] of entry.namedCss.entries()) {
    if (!hasCommittedPage(wc)) break;
    try {
      const key = await wc.insertCSS(item.css, { cssOrigin: 'user' });
      if (entry.namedCss.get(id)?.css === item.css && !entry.deactivating) {
        item.keys = [key];
      } else {
        wc.removeInsertedCSS(key).catch(() => {});
      }
    } catch {
      /* страница ушла */
    }
    if (!entry.namedCss.has(id)) break;
  }
}

function effectivePermissions(entry) {
  if (Array.isArray(entry?.record?.permissions)) return entry.record.permissions;
  return entry?.manifest?.permissions || [];
}

function hasPermission(entry, permission) {
  return effectivePermissions(entry).includes(permission);
}

async function load(record) {
  if (!initialized) return false;
  if (unloadingPlugins.has(record.id)) await unloadingPlugins.get(record.id);
  if (hostWindows.has(record.id)) await unload(record.id);
  if (hostWindows.size >= LIMITS.maxPlugins) {
    if (onError) onError(record.id, 'Слишком много одновременно запущенных плагинов');
    return false;
  }

  const manifest = manifestFor(record);
  if (!manifest) {
    if (onError) onError(record.id, 'Манифест плагина не читается');
    return false;
  }
  if (!isCompatible(manifest, require('electron').app.getVersion())) {
    if (onError) onError(record.id, `Нужен TikTok Octo ${manifest.minAppVersion} или новее`);
    return false;
  }

  const integrity = verifyInstalled(record);
  if (!integrity.ok) {
    if (onError) onError(record.id, integrity.error);
    return false;
  }

  const entry = {
    id: record.id,
    record,
    manifest,
    win: null,
    wc: null,
    session: null,
    active: false,
    deactivating: false,
    ready: false,
    error: '',
    worldId: worldIdFor(record.id),
    commands: new Map(),
    panelRows: new Map(),
    contextItems: new Map(),
    shortcuts: new Map(),
    cssBlocks: [],
    cssKeys: [],
    namedCss: new Map(),
    watchers: new Map(),
    lastPlaybackSig: '',
    calls: [],
    notifyCalls: [],
    networkCalls: [],
    pageCalls: [],
    downloadCalls: [],
    systemCalls: [],
    cssCalls: [],
    logs: [],
    saveTimer: null,
    storageDirty: false,
    secretsCleared: false,
    dirtySecrets: new Map(),
    lastErrorDirty: false,
    unloading: null,
    cancelPendingPageReady: null,
    readyFallbackTimer: null,
  };
  registerWorld(entry.worldId, record.id);

  let win;
  try {
    const ses = createSession(record.id, manifest, entry);
    win = new BrowserWindow({
      show: false,
      width: 420,
      height: 300,
      skipTaskbar: true,
      focusable: false,
      backgroundColor: '#000000',
      webPreferences: {
        preload: path.join(__dirname, '../plugin-host-preload.js'),
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webviewTag: false,
        spellcheck: false,
        backgroundThrottling: false,
        additionalArguments: [`--octo-plugin-id=${record.id}`],
      },
    });
  } catch (err) {
    if (onError) onError(record.id, `Не удалось запустить плагин: ${err.message}`);
    return false;
  }

  entry.win = win;
  entry.wc = win.webContents;
  hostWindows.set(record.id, entry);

  win.removeMenu();
  entry.wc.setAudioMuted(true);
  entry.wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  entry.wc.on('will-navigate', (event) => event.preventDefault());
  entry.wc.on('will-redirect', (event) => event.preventDefault());
  entry.wc.on('will-attach-webview', (event) => event.preventDefault());

  entry.wc.on('console-message', (event) => {
    const message = String(event.message || '').slice(0, 1200);
    pushLog(entry, event.level ?? 'log', message);
    if (process.env.OCTO_DEBUG) {
      console.log(`[plugin:${record.id}:${event.level}]`, message.slice(0, 500));
    }
  });

  entry.wc.on('preload-error', (_event, preloadPath, error) => {
    setError(entry, `Ошибка preload: ${error?.message || preloadPath}`);
    notifyChange();
  });

  entry.wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame) return;
    setError(entry, `Не удалось загрузить ${url}: ${description} (${code})`);
    notifyChange();
  });

  entry.wc.on('render-process-gone', (_event, details) => {
    setError(entry, `Процесс плагина завершился: ${details.reason}`, { crash: true });
    notifyChange();
  });

  entry.wc.on('unresponsive', () => {
    setError(entry, 'Плагин не отвечает');
    notifyChange();
    setTimeout(() => {
      if (hostWindows.get(record.id) === entry && entry.win && !entry.win.isDestroyed()) {
        entry.win.destroy();
        setError(entry, 'Плагин завис и был остановлен', { crash: true });
        notifyChange();
      }
    }, 5000);
  });

  win.on('closed', () => {
    if (hostWindows.get(record.id) === entry) hostWindows.delete(record.id);
    notifyChange();
  });

  try {
    await win.loadURL(`octo-plugin://${record.id}/__octo_host.html`);
  } catch (err) {
    setError(entry, `Не удалось загрузить плагин: ${err.message}`);
    notifyChange();
    return false;
  }

  if (!entry.ready && !entry.error && !entry.deactivating) {
    entry.readyFallbackTimer = setTimeout(() => {
      entry.readyFallbackTimer = null;
      if (
        hostWindows.get(record.id) === entry &&
        !entry.ready &&
        !entry.error &&
        !entry.deactivating
      ) {
        logger.warn('plugin', 'ready fallback triggered', { id: record.id });
        markReady(entry);
      }
    }, 2000);
    if (typeof entry.readyFallbackTimer.unref === 'function') entry.readyFallbackTimer.unref();
  }

  return true;
}

async function performUnload(id) {
  const entry = hostWindows.get(id);
  if (!entry) return;
  if (entry.unloading) {
    await entry.unloading;
    return;
  }

  const task = (async () => {
    entry.active = false;
    entry.deactivating = true;
    if (entry.readyFallbackTimer) {
      clearTimeout(entry.readyFallbackTimer);
      entry.readyFallbackTimer = null;
    }
    if (entry.cancelPendingPageReady) {
      const cancel = entry.cancelPendingPageReady;
      entry.cancelPendingPageReady = null;
      cancel();
    }
    entry.watchers.clear();
    syncWatchTimer();
    try {
      if (activeDialog && activeDialog.pluginId === id) {
        cancelDialog();
      }
      await requestDeactivate(entry);
    } finally {
      if (hostWindows.get(id) === entry) {
        hostWindows.delete(id);
      }
      if (entry.saveTimer) {
        clearTimeout(entry.saveTimer);
        entry.saveTimer = null;
      }
      if (!entry.record.dev) saveRuntime(entry);
      await removeCss(entry);
      if (entry.win && !entry.win.isDestroyed()) entry.win.destroy();
      if (entry.session) {
        entry.session.clearStorageData().catch(() => {});
      }
      notifyChange(true);
    }
  })();

  entry.unloading = task;
  await task;
}

async function unload(id) {
  const pending = unloadingPlugins.get(id);
  if (pending) return pending;
  const task = performUnload(id).finally(() => {
    if (unloadingPlugins.get(id) === task) unloadingPlugins.delete(id);
  });
  unloadingPlugins.set(id, task);
  return task;
}

async function unloadAll() {
  cancelDialog();
  if (watchTimer) {
    clearInterval(watchTimer);
    watchTimer = null;
  }
  await Promise.all([...hostWindows.keys()].map((id) => unload(id)));
  notifyChange(true);
}

function hasAnyWatchers() {
  for (const entry of hostWindows.values()) {
    if (entry.active && entry.watchers.size > 0) return true;
  }
  return false;
}

function syncWatchTimer() {
  if (hasAnyWatchers()) {
    if (!watchTimer) {
      watchTimer = setInterval(() => {
        for (const entry of hostWindows.values()) {
          if (entry.active && entry.watchers.size > 0) {
            pollWatchersFor(entry).catch(() => {});
          }
        }
      }, 900);
      if (typeof watchTimer.unref === 'function') watchTimer.unref();
    }
  } else if (watchTimer) {
    clearInterval(watchTimer);
    watchTimer = null;
  }
}

async function pollWatchersFor(entry) {
  if (!entry || !entry.active || !entry.watchers.size || !hasPermission(entry, 'page:script')) {
    return;
  }
  const wc = ctx.view?.webContents;
  if (!hasCommittedPage(wc)) return;
  const specs = [...entry.watchers.entries()].map(([id, item]) => ({
    id,
    selector: item.selector,
  }));
  let results;
  try {
    if (!(await prepareWorld(wc, entry.worldId))) return;
    results = await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
      {
        code: `(() => {
          const specs = ${JSON.stringify(specs)};
          const out = {};
          for (const spec of specs) {
            try {
              const nodes = [...document.querySelectorAll(spec.selector)];
              out[spec.id] = {
                count: nodes.length,
                texts: nodes.slice(0, 12).map((n) => String(n.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 160)),
              };
            } catch {
              out[spec.id] = { count: 0, texts: [], invalid: true };
            }
          }
          return out;
        })()`,
      },
    ]);
  } catch {
    return;
  }
  if (!results || typeof results !== 'object') return;
  for (const [id, data] of Object.entries(results)) {
    const watcher = entry.watchers.get(id);
    if (!watcher || !data) continue;
    const hash = JSON.stringify(data);
    if (hash === watcher.lastHash) continue;
    watcher.lastHash = hash;
    send(entry, 'page-watch', {
      id,
      count: Number(data.count) || 0,
      matched: (Number(data.count) || 0) > 0,
      texts: Array.isArray(data.texts) ? data.texts : [],
    });
  }
}

function cancelDialog() {
  if (!activeDialog) return;
  const current = activeDialog;
  activeDialog = null;
  clearTimeout(current.timer);
  setPluginDialogOpen(false);
  if (ctx.win && !ctx.win.isDestroyed()) {
    try {
      ctx.win.webContents.send('octo:plugin-dialog', { action: 'close', token: current.token });
    } catch {
      /* окно закрывается */
    }
  }
  current.resolve(current.kind === 'confirm' ? false : null);
}

function openPluginDialog(entry, kind, spec) {
  if (!ctx.win || ctx.win.isDestroyed()) {
    return Promise.resolve(hostForbidden('Окно приложения недоступно'));
  }
  if (activeDialog) {
    return Promise.resolve(hostForbidden('Другой диалог плагина уже открыт'));
  }

  const token = `dlg-${nextDialogToken++}`;
  return new Promise((resolve) => {
    const finish = (value) => {
      if (!activeDialog || activeDialog.token !== token) return;
      clearTimeout(activeDialog.timer);
      activeDialog = null;
      setPluginDialogOpen(false);
      resolve({ ok: true, result: value });
    };
    const timer = setTimeout(() => {
      if (activeDialog && activeDialog.token === token) cancelDialog();
    }, 120_000);
    if (typeof timer.unref === 'function') timer.unref();
    activeDialog = {
      token,
      pluginId: entry.id,
      kind,
      timer,
      resolve: (val) => resolve({ ok: true, result: val }),
      finish,
    };
    setPluginDialogOpen(true);
    try {
      ctx.win.webContents.send('octo:plugin-dialog', {
        action: 'open',
        token,
        kind,
        pluginName: entry.manifest.name,
        ...spec,
      });
    } catch (err) {
      clearTimeout(timer);
      activeDialog = null;
      setPluginDialogOpen(false);
      resolve(hostForbidden(`Не удалось открыть диалог: ${err.message}`));
    }
  });
}

function markReady(entry) {
  if (entry.ready || entry.error || entry.deactivating) return;
  if (entry.readyFallbackTimer) {
    clearTimeout(entry.readyFallbackTimer);
    entry.readyFallbackTimer = null;
  }
  entry.ready = true;
  entry.active = true;
  logger.info('plugin', 'host ready', {
    id: entry.id,
    commands: entry.commands.size,
    rows: entry.panelRows.size,
  });
  send(entry, 'activate');
  notifyChange();

  const wc = ctx.view?.webContents;
  if (!hasCommittedPage(wc)) return;

  const announce = () => {
    if (entry.cancelPendingPageReady) {
      const cancel = entry.cancelPendingPageReady;
      entry.cancelPendingPageReady = null;
      cancel();
    }
    if (entry.error || !entry.active || !hasCommittedPage(wc)) return;
    reapplyCss(entry);
    send(entry, 'page-ready', { url: wc.getURL(), title: wc.getTitle() });
  };

  if (!wc.isLoading()) {
    announce();
    return;
  }

  // Плагин мог загрузиться уже после dom-ready, когда страница ещё
  // догружается. Ждём did-stop-loading: иначе onPageReady терялся и,
  // например, hello-плагин не ставил свой маркер.
  const onStop = () => announce();
  entry.cancelPendingPageReady = () => {
    if (!wc.isDestroyed()) wc.removeListener('did-stop-loading', onStop);
  };
  wc.once('did-stop-loading', onStop);
}

function rateLimited(entry, bucket, limit, windowMs) {
  const now = Date.now();
  const list = entry[bucket].filter((time) => now - time < windowMs);
  if (list.length >= limit) {
    entry[bucket] = list;
    return true;
  }
  list.push(now);
  entry[bucket] = list;
  return false;
}

function scheduleSave(entry) {
  if (!entry || entry.record.dev || entry.unloading) return;
  if (entry.saveTimer) return;
  entry.saveTimer = setTimeout(() => {
    entry.saveTimer = null;
    saveRuntime(entry);
  }, 300);
  if (typeof entry.saveTimer.unref === 'function') entry.saveTimer.unref();
}

function storageSize(storage) {
  try {
    return Buffer.byteLength(JSON.stringify(storage), 'utf8');
  } catch {
    return 0;
  }
}

function hostForbidden(message) {
  return { ok: false, error: message };
}

async function pageContents(_entry) {
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return null;
  return wc;
}

function getNetworkSession() {
  if (networkSession) return networkSession;
  networkSession = session.fromPartition('octo-plugin-outbound', { cache: false });
  networkSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  networkSession.setPermissionCheckHandler(() => false);
  return networkSession;
}

function isLoopbackHost(hostname) {
  const value = String(hostname || '').toLowerCase();
  return value === '127.0.0.1' || value === 'localhost' || value === '[::1]' || value === '::1';
}

function hostAllowed(host, allowed, allowDevHosts = false) {
  const value = String(host || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!isAllowedNetworkHost(value, { allowDevHosts })) return false;
  return (Array.isArray(allowed) ? allowed : []).some((pattern) => {
    const normalized = String(pattern || '')
      .toLowerCase()
      .replace(/^\[|\]$/g, '');
    if (!isAllowedNetworkHost(normalized, { allowDevHosts })) return false;
    if (normalized === value) return true;
    if (normalized.startsWith('*.')) {
      const suffix = normalized.slice(1);
      return value.endsWith(suffix) && value !== suffix.slice(1);
    }
    return false;
  });
}

async function handleNetwork(entry, payload) {
  if (!hasPermission(entry, 'network')) {
    return hostForbidden('Нет разрешения network');
  }
  if (rateLimited(entry, 'networkCalls', 30, 60_000)) {
    return hostForbidden('Слишком много сетевых запросов');
  }

  const rawUrl = typeof payload?.url === 'string' ? payload.url : '';
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return hostForbidden('Некорректный URL');
  }

  const allowLocal = Boolean(entry.record?.dev || process.env.OCTO_E2E === '1');
  const local = allowLocal && url.protocol === 'http:' && isLoopbackHost(url.hostname);
  if (url.protocol !== 'https:' && !local) {
    logger.warn('plugin-net', 'blocked non-https request', {
      id: entry.id,
      url: logger.sanitizeUrl(url.href),
      dev: Boolean(entry.record?.dev),
    });
    return hostForbidden('Разрешён только https');
  }
  const allowedHosts = entry.record?.networkHosts?.length
    ? entry.record.networkHosts
    : entry.manifest.networkHosts || [];
  const isHostPermitted = (hostname) =>
    allowedHosts.length
      ? hostAllowed(hostname, allowedHosts, allowLocal)
      : isAllowedNetworkHost(hostname, { allowDevHosts: allowLocal });
  if (!isHostPermitted(url.hostname)) {
    logger.warn('plugin-net', 'blocked disallowed host', {
      id: entry.id,
      url: logger.sanitizeUrl(url.href),
      dev: Boolean(entry.record?.dev),
    });
    return hostForbidden(`Хост ${url.hostname} не разрешён в манифесте`);
  }

  const method = String(payload?.method || 'GET').toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return hostForbidden('Метод не разрешён');
  }

  const headers = {};
  if (payload?.headers && typeof payload.headers === 'object') {
    for (const [key, value] of Object.entries(payload.headers).slice(0, 30)) {
      if (typeof value !== 'string' || value.length > 1000) continue;
      if (/^(?:cookie|host|origin|referer|content-length)$/i.test(key)) continue;
      headers[key] = value;
    }
  }

  let body;
  if (payload?.body !== undefined && payload?.body !== null) {
    body = typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body);
    if (Buffer.byteLength(body, 'utf8') > 100 * 1024) {
      return hostForbidden('Тело запроса больше 100 КБ');
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    let currentUrl = url;
    let response = null;
    for (let hop = 0; hop <= 5; hop += 1) {
      response = await getNetworkSession().fetch(currentUrl.toString(), {
        method: hop === 0 ? method : 'GET',
        headers,
        body: hop === 0 && method !== 'GET' ? body : undefined,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc || hop === 5) {
          return hostForbidden('Слишком много редиректов');
        }
        let nextUrl;
        try {
          nextUrl = new URL(loc, currentUrl);
        } catch {
          return hostForbidden('Некорректный URL редиректа');
        }
        const nextLocal =
          allowLocal && nextUrl.protocol === 'http:' && isLoopbackHost(nextUrl.hostname);
        if (nextUrl.protocol !== 'https:' && !nextLocal) {
          logger.warn('plugin-net', 'blocked redirect to unsafe protocol', {
            id: entry.id,
            url: logger.sanitizeUrl(nextUrl.href),
          });
          return hostForbidden('Редирект увёл на небезопасный протокол');
        }
        if (!isHostPermitted(nextUrl.hostname)) {
          logger.warn('plugin-net', 'blocked redirect to disallowed host', {
            id: entry.id,
            url: logger.sanitizeUrl(nextUrl.href),
          });
          return hostForbidden('Редирект увёл на неразрешённый хост');
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    const finalUrl = new URL(response.url || currentUrl.toString());
    const finalLocal =
      allowLocal && finalUrl.protocol === 'http:' && isLoopbackHost(finalUrl.hostname);
    if (finalUrl.protocol !== 'https:' && !finalLocal) {
      logger.warn('plugin-net', 'blocked final response unsafe protocol', {
        id: entry.id,
        url: logger.sanitizeUrl(finalUrl.href),
      });
      return hostForbidden('Редирект увёл на небезопасный протокол');
    }
    if (!isHostPermitted(finalUrl.hostname)) {
      logger.warn('plugin-net', 'blocked final response disallowed host', {
        id: entry.id,
        url: logger.sanitizeUrl(finalUrl.href),
      });
      return hostForbidden('Редирект увёл на неразрешённый хост');
    }

    const chunks = [];
    let total = 0;
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > LIMITS.networkResponseBytes) {
          try {
            await reader.cancel();
          } catch {
            /* поток уже закрыт */
          }
          return hostForbidden('Ответ больше 2 МБ');
        }
        chunks.push(Buffer.from(value));
      }
    } else {
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > LIMITS.networkResponseBytes) {
        return hostForbidden('Ответ больше 2 МБ');
      }
      total += buffer.length;
      chunks.push(buffer);
    }

    const text = Buffer.concat(chunks, total).toString('utf8');
    const responseHeaders = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    return {
      ok: true,
      result: {
        ok: response.ok,
        status: response.status,
        url: finalUrl.toString(),
        headers: responseHeaders,
        text,
      },
    };
  } catch (err) {
    return hostForbidden(`Сеть: ${err.name === 'AbortError' ? 'таймаут' : err.message}`);
  } finally {
    clearTimeout(timer);
  }
}

async function handleApi(entry, method, payload) {
  if (!entry || !entry.record) return hostForbidden('Плагин не найден');
  if (rateLimited(entry, 'calls', 600, 60_000)) {
    return hostForbidden('Слишком много вызовов API');
  }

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
      if (rateLimited(entry, 'systemCalls', 20, 60_000)) {
        return hostForbidden('Слишком много диалогов');
      }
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
      if (rateLimited(entry, 'systemCalls', 20, 60_000)) {
        return hostForbidden('Слишком много диалогов');
      }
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
      if (rateLimited(entry, 'systemCalls', 20, 60_000)) {
        return hostForbidden('Слишком много диалогов');
      }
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
      if (entry.contextItems.size >= 20) return hostForbidden('Слишком много пунктов меню');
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
        return hostForbidden('Нет разрешения shortcuts');
      }
      const id = typeof payload?.id === 'string' ? payload.id : '';
      const title = typeof payload?.title === 'string' ? payload.title.trim().slice(0, 80) : '';
      const accelerator = normalizeAccelerator(payload?.accelerator);
      if (!LOCAL_ID_RE.test(id) || !title || !accelerator) {
        return hostForbidden('Некорректная горячая клавиша');
      }
      if (entry.shortcuts.size >= 20) return hostForbidden('Слишком много горячих клавиш');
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
        return hostForbidden('Нет разрешения navigation');
      }
      const url = normalizeTikTokUrl(payload?.url);
      if (!url) return hostForbidden('Разрешены только https-страницы tiktok.com');
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      wc.loadURL(url).catch(() => {});
      return { ok: true, result: url };
    }

    case 'secrets.set': {
      const key = String(payload?.key || '');
      if (!STORAGE_KEY_RE.test(key)) return hostForbidden('Некорректный ключ секрета');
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
      if (!STORAGE_KEY_RE.test(key)) return hostForbidden('Некорректный ключ секрета');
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
      if (!STORAGE_KEY_RE.test(key)) return hostForbidden('Некорректный ключ секрета');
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
      if (rateLimited(entry, 'notifyCalls', 20, 60_000)) {
        return hostForbidden('Слишком много уведомлений');
      }
      const text = typeof payload?.text === 'string' ? payload.text.trim().slice(0, 300) : '';
      if (!text) return hostForbidden('Пустое уведомление');
      toast(`${entry.manifest.name}: ${text}`);
      return { ok: true };
    }

    case 'storage.get': {
      const key = String(payload?.key || '');
      if (!STORAGE_KEY_RE.test(key)) return hostForbidden('Некорректный ключ хранилища');
      const value =
        entry.record.storage && Object.hasOwn(entry.record.storage, key)
          ? entry.record.storage[key]
          : null;
      return { ok: true, result: value };
    }

    case 'storage.set': {
      const key = String(payload?.key || '');
      if (!STORAGE_KEY_RE.test(key)) return hostForbidden('Некорректный ключ хранилища');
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
      if (serialized.length > LIMITS.storageBytes) {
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
      if (!STORAGE_KEY_RE.test(key)) return hostForbidden('Некорректный ключ хранилища');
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

    case 'page.css': {
      if (!hasPermission(entry, 'page:css')) {
        return hostForbidden('Нет разрешения page:css');
      }
      if (rateLimited(entry, 'cssCalls', 30, 60_000)) {
        return hostForbidden('Слишком много изменений CSS');
      }
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const css = typeof payload?.css === 'string' ? payload.css : '';
      if (css.length > LIMITS.cssBytes) {
        return hostForbidden(`CSS больше ${Math.round(LIMITS.cssBytes / 1024)} КБ`);
      }
      if (totalCssBytes(entry) + css.length > LIMITS.cssBytes * 2) {
        return hostForbidden('Слишком много CSS для одного плагина');
      }
      entry.cssBlocks.push(css);
      if (entry.cssBlocks.length > 32) entry.cssBlocks.shift();
      if (hasCommittedPage(wc)) {
        await applyCss(entry, css);
      } else {
        logger.debug('plugin', 'CSS queued until page ready', { id: entry.id });
      }
      return { ok: true };
    }

    case 'page.setCSS': {
      if (!hasPermission(entry, 'page:css')) {
        return hostForbidden('Нет разрешения page:css');
      }
      if (rateLimited(entry, 'cssCalls', 60, 60_000)) {
        return hostForbidden('Слишком много изменений CSS');
      }
      const id = typeof payload?.id === 'string' ? payload.id : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('Некорректный id CSS-блока');
      if (!entry.namedCss.has(id) && entry.namedCss.size >= 32) {
        return hostForbidden('Слишком много именованных CSS-блоков');
      }
      if (!(await pageContents(entry))) return hostForbidden('Страница ещё не готова');
      const css = typeof payload?.css === 'string' ? payload.css : '';
      if (css.length > LIMITS.cssBytes) {
        return hostForbidden(`CSS больше ${Math.round(LIMITS.cssBytes / 1024)} КБ`);
      }
      const prevLen = entry.namedCss.get(id)?.css.length || 0;
      if (totalCssBytes(entry) - prevLen + css.length > LIMITS.cssBytes * 2) {
        return hostForbidden('Слишком много CSS для одного плагина');
      }
      await applyNamedCss(entry, id, css);
      return { ok: true };
    }

    case 'page.removeCSS': {
      if (!hasPermission(entry, 'page:css')) {
        return hostForbidden('Нет разрешения page:css');
      }
      const id = typeof payload?.id === 'string' ? payload.id : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('Некорректный id CSS-блока');
      await removeNamedCss(entry, id);
      return { ok: true };
    }

    case 'page.getMediaInfo': {
      if (!hasPermission(entry, 'page:script')) {
        return hostForbidden('Нет разрешения page:script');
      }
      if (rateLimited(entry, 'pageCalls', 120, 60_000)) {
        return hostForbidden('Слишком много запросов со страницы');
      }
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      if (!hasCommittedPage(wc) && !(await waitForCommittedPage(wc))) {
        return hostForbidden('Страница ещё не готова');
      }
      if (!(await prepareWorld(wc, entry.worldId))) {
        return hostForbidden('Не удалось включить защиту изолированного мира страницы');
      }
      try {
        const result = await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
          {
            code: `(() => {
              const pickText = (selectors) => {
                for (const sel of selectors) {
                  const el = document.querySelector(sel);
                  if (el && el.textContent && el.textContent.trim()) {
                    return el.textContent.replace(/\\s+/g, ' ').trim();
                  }
                }
                return '';
              };
              const url = String(document.URL || '');
              let author = pickText([
                '[data-e2e="browse-username"]',
                '[data-e2e="video-author-uniqueid"]',
                '[data-e2e="user-title"]',
              ]);
              if (!author) {
                try {
                  const match = /^\\/@([^/]+)/.exec(new URL(url).pathname);
                  if (match) author = '@' + decodeURIComponent(match[1]);
                } catch {}
              } else if (!author.startsWith('@')) {
                author = '@' + author;
              }
              const description = pickText([
                '[data-e2e="browse-video-desc"]',
                '[data-e2e="video-desc"]',
                'h1',
              ]).slice(0, 500);
              const videos = [...document.querySelectorAll('video')];
              const videoEl = videos.find((v) => !v.paused && v.readyState > 0) || videos[0] || null;
              return {
                url,
                title: String(document.title || ''),
                author: author.slice(0, 120),
                description,
                video: videoEl
                  ? {
                      playing: !videoEl.paused && !videoEl.ended,
                      paused: Boolean(videoEl.paused),
                      time: Number(videoEl.currentTime) || 0,
                      duration: Number.isFinite(videoEl.duration) ? videoEl.duration : 0,
                      width: Number(videoEl.videoWidth) || 0,
                      height: Number(videoEl.videoHeight) || 0,
                    }
                  : null,
              };
            })()`,
          },
        ]);
        return { ok: true, result };
      } catch (err) {
        return hostForbidden(`Ошибка чтения страницы: ${err.message}`);
      }
    }

    case 'page.watch': {
      if (!hasPermission(entry, 'page:script')) {
        return hostForbidden('Нет разрешения page:script');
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
      const wc = await pageContents(entry);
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
        if (!entry.wc || entry.wc.isDestroyed()) {
          return hostForbidden('Некорректный CSS-селектор');
        }
        try {
          await entry.wc.executeJavaScript(
            `document.querySelector(${JSON.stringify(selector)}); true;`,
          );
        } catch {
          return hostForbidden('Некорректный CSS-селектор');
        }
      }
      entry.watchers.set(id, { selector, lastHash: '' });
      syncWatchTimer();
      pollWatchersFor(entry).catch(() => {});
      return { ok: true };
    }

    case 'page.unwatch': {
      if (!hasPermission(entry, 'page:script')) {
        return hostForbidden('Нет разрешения page:script');
      }
      entry.watchers.delete(String(payload?.id || ''));
      syncWatchTimer();
      return { ok: true };
    }

    case 'page.run': {
      if (!hasPermission(entry, 'page:script')) {
        return hostForbidden('Нет разрешения page:script');
      }
      if (rateLimited(entry, 'pageCalls', 120, 60_000)) {
        return hostForbidden('Слишком много скриптов на странице');
      }
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      if (!hasCommittedPage(wc) && !(await waitForCommittedPage(wc))) {
        return hostForbidden('Страница ещё не готова');
      }
      const code = typeof payload?.code === 'string' ? payload.code : '';
      if (!code.trim()) return hostForbidden('Пустой скрипт');
      if (code.length > LIMITS.pageScriptBytes) {
        return hostForbidden('Скрипт для страницы слишком большой');
      }
      // Граница — CSP мира и замки в нём (page-world.js), а не только сканер:
      // без них код плагина на страницу не попадает.
      if (!(await ensurePageWorld(wc, entry.worldId))) {
        return hostForbidden('Не удалось включить защиту изолированного мира страницы');
      }
      try {
        let timer = null;
        const timeout = new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('таймаут выполнения')), 10000);
        });
        const runInWorld = async () => {
          const { token, source } = wrapPageRun(code);
          const value = await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
            { code: source },
          ]);
          return unwrapPageRun(value, token);
        };
        // Страница могла смениться между проверкой и запуском (новый документ
        // или процесс рендерера): мир готовим заново, код плагина ещё не шёл.
        const execution = runInWorld().then(async (reply) => {
          if (!reply.notReady) return reply;
          if (!(await ensurePageWorld(wc, entry.worldId))) {
            return { error: 'защита изолированного мира не включилась' };
          }
          const retry = await runInWorld();
          return retry.notReady ? { error: 'защита изолированного мира не включилась' } : retry;
        });
        let reply;
        try {
          reply = await Promise.race([execution, timeout]);
        } finally {
          clearTimeout(timer);
        }
        if (typeof reply.error === 'string') {
          return hostForbidden(`Ошибка на странице: ${reply.error}`);
        }
        return { ok: true, result: reply.result };
      } catch (err) {
        return hostForbidden(`Ошибка на странице: ${err.message}`);
      }
    }

    case 'playback.status': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      const info = await player.status();
      const wc = await pageContents(entry);
      return {
        ok: true,
        result: {
          playing: Boolean(ctx.playing),
          muted: Boolean(wc && wc.isAudioMuted()),
          time: Number(info?.time) || 0,
          duration: Number(info?.duration) || 0,
          volume: Number(ctx.player?.volume ?? 1),
          speed: Number(ctx.player?.speed ?? 1),
        },
      };
    }

    case 'playback.playPause': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      if (rateLimited(entry, 'systemCalls', 120, 60_000)) {
        return hostForbidden('Слишком много вызовов API');
      }
      require('../commands').handleCommand('togglePlayback');
      return { ok: true };
    }

    case 'playback.seek': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      if (rateLimited(entry, 'systemCalls', 120, 60_000)) {
        return hostForbidden('Слишком много вызовов API');
      }
      const seconds = Number(payload?.seconds);
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 24 * 3600) {
        return hostForbidden('Некорректная позиция');
      }
      player.seekTo(seconds);
      return { ok: true, result: { seconds } };
    }

    case 'playback.volume': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      const value = Number(payload?.value);
      if (!Number.isFinite(value) || value < 0 || value > 1) {
        return hostForbidden('Громкость должна быть от 0 до 1');
      }
      player.setVolume(value);
      return { ok: true, result: { volume: value } };
    }

    case 'playback.speed': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      const value = Number(payload?.value);
      if (!Number.isFinite(value) || value < 0.5 || value > 3) {
        return hostForbidden('Скорость должна быть от 0.5 до 3');
      }
      player.setSpeed(value);
      return { ok: true, result: { speed: value } };
    }

    case 'feed.next':
    case 'feed.prev': {
      if (!hasPermission(entry, 'feed')) {
        return hostForbidden('Нет разрешения feed');
      }
      if (rateLimited(entry, 'systemCalls', 120, 60_000)) {
        return hostForbidden('Слишком много вызовов API');
      }
      require('../commands').handleCommand(method === 'feed.next' ? 'feedNext' : 'feedPrev');
      return { ok: true };
    }

    case 'downloads.add': {
      if (!hasPermission(entry, 'downloads')) {
        return hostForbidden('Нет разрешения downloads');
      }
      const raw = typeof payload?.url === 'string' ? payload.url.trim() : '';
      let url;
      try {
        url = new URL(raw);
      } catch {
        return hostForbidden('Некорректный URL');
      }
      const tiktokHost =
        /(^|\.)tiktok\.com$/i.test(url.hostname) ||
        /(^|\.)tiktokcdn(-[a-z0-9]+)?\.com$/i.test(url.hostname);
      const testHost =
        process.env.OCTO_E2E === '1' && /^(127\.0\.0\.1|localhost)$/.test(url.hostname);
      if (url.protocol !== 'https:' && !testHost) {
        return hostForbidden('Разрешены только https-ссылки');
      }
      if (!tiktokHost && !testHost) {
        return hostForbidden('Можно скачивать только файлы TikTok');
      }
      if (rateLimited(entry, 'downloadCalls', 5, 60_000)) {
        return hostForbidden('Слишком много загрузок из плагина');
      }
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const wcForDownload = wc;
      try {
        wcForDownload.downloadURL(url.href);
      } catch (err) {
        return hostForbidden(`Загрузка не началась: ${err.message}`);
      }
      return { ok: true, result: { url: url.href } };
    }

    case 'overlay.show': {
      if (!hasPermission(entry, 'overlay')) {
        return hostForbidden('Нет разрешения overlay');
      }
      if (rateLimited(entry, 'systemCalls', 60, 60_000)) {
        return hostForbidden('Слишком много вызовов API');
      }
      const text = String(payload?.text || '')
        .trim()
        .slice(0, 200);
      const timeout = Math.min(15000, Math.max(500, Number(payload?.timeoutMs) || 2500));
      if (!text) return hostForbidden('Нужен текст плашки');
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const id = `ov-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const nodeId = `octo-plugin-overlay-${id}`;
      evalInPage(wc, [
        `(() => {
           const ID = ${JSON.stringify(nodeId)};
           let node = document.getElementById(ID);
           if (!node) {
             node = document.createElement('div');
             node.id = ID;
             node.setAttribute('role', 'status');
             const set = (name, value) => node.style.setProperty(name, value, 'important');
             set('position', 'fixed');
             set('top', '24px');
             set('left', '50%');
             set('transform', 'translate(-50%, 0)');
             set('z-index', '2147483647');
             set('padding', '10px 18px');
             set('border-radius', '999px');
             set('background', 'rgba(24, 24, 27, 0.92)');
             set('color', '#ffffff');
             set('font', '500 14px/1.2 system-ui, -apple-system, sans-serif');
             set('pointer-events', 'none');
             document.documentElement.appendChild(node);
           }
           node.textContent = ${JSON.stringify(text)};
           clearTimeout(node.__octoTimer);
           node.__octoTimer = setTimeout(() => node.remove(), ${timeout});
         })()`,
      ]);
      return { ok: true, result: { id } };
    }

    case 'overlay.hide': {
      if (!hasPermission(entry, 'overlay')) {
        return hostForbidden('Нет разрешения overlay');
      }
      const id = String(payload?.id || '');
      if (!/^ov-[a-z0-9-]{4,40}$/.test(id)) return hostForbidden('Некорректный id плашки');
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      evalInPage(wc, [
        `(() => {
           const node = document.getElementById(${JSON.stringify('octo-plugin-overlay-')} + ${JSON.stringify(id)});
           if (node) node.remove();
         })()`,
      ]);
      return { ok: true };
    }

    case 'i18n.get': {
      if (!hasPermission(entry, 'i18n')) {
        return hostForbidden('Нет разрешения i18n');
      }
      const language = i18n.currentLanguage();
      return {
        ok: true,
        result: { locale: language, dir: findAppLanguage(language).dir },
      };
    }

    case 'clipboard.write': {
      if (!hasPermission(entry, 'clipboard')) {
        return hostForbidden('Нет разрешения clipboard');
      }
      if (rateLimited(entry, 'systemCalls', 30, 60_000)) {
        return hostForbidden('Слишком часто копируете');
      }
      const text = typeof payload?.text === 'string' ? payload.text.slice(0, 10000) : '';
      if (!text) return hostForbidden('Нужен текст');
      clipboard.writeText(text);
      return { ok: true, result: { length: text.length } };
    }

    case 'os.notify': {
      if (!hasPermission(entry, 'os:notify')) {
        return hostForbidden('Нет разрешения os:notify');
      }
      if (rateLimited(entry, 'systemCalls', 10, 60_000)) {
        return hostForbidden('Слишком много системных уведомлений');
      }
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
        if (Notification.isSupported()) new Notification(note).show();
      } catch {
        toast(`${entry.manifest.name}: ${body || title}`);
      }
      return { ok: true };
    }

    case 'net.fetch':
      return handleNetwork(entry, payload);

    case 'openExternal': {
      if (!hasPermission(entry, 'links')) {
        return hostForbidden('Нет разрешения links');
      }
      const raw = typeof payload?.url === 'string' ? payload.url : '';
      if (!/^https:\/\//i.test(raw)) return hostForbidden('Разрешены только https-ссылки');
      openExternal(raw);
      return { ok: true };
    }

    case 'log': {
      const args = Array.isArray(payload?.args)
        ? payload.args.map((item) => String(item).slice(0, 500))
        : [];
      pushLog(entry, 'log', args.join(' '));
      if (process.env.OCTO_DEBUG) console.log(`[plugin:${entry.id}]`, ...args);
      return { ok: true };
    }

    default:
      return hostForbidden(`Неизвестный метод API: ${String(method).slice(0, 40)}`);
  }
}

function updateSettings(record) {
  const entry = hostWindows.get(record.id);
  if (!entry) return;
  entry.record.settings = { ...(record.settings || {}) };
  send(entry, 'settings-changed', { settings: { ...entry.record.settings } });
}

async function updatePermissions(record) {
  const entry = hostWindows.get(record.id);
  if (!entry) return;
  const hadCss = hasPermission(entry, 'page:css');
  const hadScript = hasPermission(entry, 'page:script');
  entry.record.permissions = [...(record.permissions || [])];
  entry.record.permissionOverrides = { ...(record.permissionOverrides || {}) };
  send(entry, 'permissions-changed', { permissions: [...entry.record.permissions] });
  const nowCss = hasPermission(entry, 'page:css');
  const nowScript = hasPermission(entry, 'page:script');
  if (hadCss && !nowCss) {
    await removeCss(entry);
  } else if (!hadCss && nowCss) {
    await reapplyCss(entry);
  }
  if (hadScript && !nowScript) {
    entry.watchers.clear();
    syncWatchTimer();
  }
  notifyChange();
}

function updateSecrets(id, secrets) {
  const entry = hostWindows.get(id);
  if (!entry) return;
  entry.record.secrets = { ...(secrets || {}) };
  entry.secretsCleared = false;
  entry.dirtySecrets.clear();
}

function sendSettingAction(id, key) {
  const entry = hostWindows.get(id);
  if (!entry || !entry.active) return false;
  send(entry, 'setting-action', { key });
  return true;
}

function openDevTools(id) {
  const entry = hostWindows.get(id);
  if (!entry || !entry.record?.dev || !entry.wc || entry.wc.isDestroyed()) return false;
  entry.wc.openDevTools({ mode: 'detach' });
  return true;
}

function onThemeChange(payload) {
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'theme-changed', payload);
  }
}

function onPlaybackChange() {
  const wc = ctx.view?.webContents;
  const snapshot = {
    playing: Boolean(ctx.playing),
    muted: Boolean(wc && !wc.isDestroyed() && wc.isAudioMuted()),
    volume: Number(ctx.player?.volume ?? 1),
    speed: Number(ctx.player?.speed ?? 1),
    url: wc && !wc.isDestroyed() ? wc.getURL() : '',
  };
  const sig = JSON.stringify(snapshot);
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    if (!hasPermission(entry, 'playback')) continue;
    if (entry.lastPlaybackSig === sig) continue;
    entry.lastPlaybackSig = sig;
    send(entry, 'playback-changed', snapshot);
  }
}

function onPageReady(info) {
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    if (entry.cancelPendingPageReady) {
      const cancel = entry.cancelPendingPageReady;
      entry.cancelPendingPageReady = null;
      cancel();
    }
    reapplyCss(entry);
    send(entry, 'page-ready', info);
    if (entry.watchers.size > 0) pollWatchersFor(entry).catch(() => {});
  }
}

function onPageNavigate(info) {
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'page-navigate', info);
    if (entry.watchers.size > 0) pollWatchersFor(entry).catch(() => {});
  }
}

function runCommand(commandId, payload) {
  const match = /^plugin:([a-z0-9.-]+):(row:)?([a-zA-Z0-9._-]+)$/.exec(String(commandId || ''));
  if (!match) return false;

  const entry = hostWindows.get(match[1]);
  if (!entry || !entry.active) return false;

  if (match[2]) {
    if (!entry.panelRows.has(match[3])) return false;
    send(entry, 'panel-row', { id: match[3] });
    return true;
  }

  if (!entry.commands.has(match[3])) return false;
  send(entry, 'command', { id: match[3], payload });
  return true;
}

function handleShortcut(input) {
  for (const entry of hostWindows.values()) {
    if (!entry.active || !hasPermission(entry, 'shortcuts')) continue;
    for (const shortcut of entry.shortcuts.values()) {
      if (!matchesInput(shortcut.parsed, input)) continue;
      send(entry, 'shortcut', { id: shortcut.id });
      return true;
    }
  }
  return false;
}

function contextMenuItems(context) {
  const safeContext = {
    linkURL: String(context?.linkURL || '').slice(0, 1000),
    selectionText: String(context?.selectionText || '').slice(0, 1000),
    isEditable: context?.isEditable === true,
    mediaType: String(context?.mediaType || '').slice(0, 40),
    srcURL: String(context?.srcURL || '').slice(0, 1000),
    pageURL: String(context?.pageURL || '').slice(0, 1000),
  };

  const items = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    for (const item of entry.contextItems.values()) {
      if (items.length >= 12) return items;
      items.push({
        label: `${item.title} · ${entry.manifest.name}`,
        click: () => send(entry, 'context-menu', { id: item.id, context: safeContext }),
      });
    }
  }
  return items;
}

function getLogs(id, limit = 60) {
  const entry = hostWindows.get(id);
  const logs = entry ? entry.logs : state.get(id)?.lastLogs || [];
  return logs.slice(-Math.max(1, Math.min(120, limit))).map((item) => ({ ...item }));
}

function summaryRows() {
  const rows = [];
  const commands = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    for (const row of entry.panelRows.values()) {
      rows.push({
        id: `plugin:${entry.id}:row:${row.id}`,
        label: row.label,
        description: row.description,
        badge: row.badge || '',
        pluginId: entry.id,
        pluginName: entry.manifest.name,
      });
    }
    for (const command of entry.commands.values()) {
      commands.push({
        id: `plugin:${entry.id}:${command.id}`,
        title: command.title,
        description: command.description,
        pluginId: entry.id,
        pluginName: entry.manifest.name,
      });
    }
  }
  return { rows, commands };
}

function getHost(id) {
  return hostWindows.get(id) || null;
}

function init({ onChange: changeHandler, onError: errorHandler } = {}) {
  if (initialized) return;
  initialized = true;
  onChange = typeof changeHandler === 'function' ? changeHandler : null;
  onError = typeof errorHandler === 'function' ? errorHandler : null;

  ipcMain.on('octo:plugin-init', (event) => {
    const entry = findBySender(event.sender);
    if (!entry) {
      event.returnValue = { ok: false };
      return;
    }
    event.returnValue = {
      ok: true,
      plugin: {
        id: entry.manifest.id,
        name: entry.manifest.name,
        version: entry.manifest.version,
        author: entry.manifest.author,
        permissions: effectivePermissions(entry),
      },
      app: {
        version: require('electron').app.getVersion(),
        electron: process.versions.electron,
        platform: process.platform,
      },
      settings: { ...entry.record.settings },
    };
  });

  ipcMain.handle('octo:plugin-api', async (event, method, payload) => {
    const entry = findBySender(event.sender);
    if (!entry) return hostForbidden('Плагин не найден');
    try {
      return await handleApi(entry, method, payload);
    } catch (err) {
      return hostForbidden(err.message);
    }
  });

  ipcMain.on('octo:plugin-event-done', (_event, token) => {
    const resolve = pendingEvents.get(token);
    if (resolve) resolve();
  });

  ipcMain.on('octo:plugin-runtime-error', (event, message) => {
    const entry = findBySender(event.sender);
    if (!entry) return;
    const text = String(message || 'Неизвестная ошибка').slice(0, 800);
    setError(entry, text);
    notifyChange();
  });

  ipcMain.on('octo:plugin-dialog-result', (event, payload) => {
    const winWc = ctx.win && !ctx.win.isDestroyed() ? ctx.win.webContents : null;
    if (!winWc || event.sender !== winWc) return;
    if (!activeDialog || payload?.token !== activeDialog.token) return;
    if (payload.cancelled) {
      cancelDialog();
      return;
    }
    activeDialog.finish(payload.value);
  });
}

module.exports = {
  registerScheme,
  init,
  load,
  unload,
  unloadAll,
  onPageReady,
  onPageNavigate,
  onThemeChange,
  onPlaybackChange,
  sendSettingAction,
  openDevTools,
  cancelDialog,
  runCommand,
  handleShortcut,
  contextMenuItems,
  getLogs,
  updateSettings,
  updatePermissions,
  updateSecrets,
  summaryRows,
  getHost,
  registrations,
  setRecordSettings,
};
