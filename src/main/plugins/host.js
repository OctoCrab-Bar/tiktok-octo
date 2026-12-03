'use strict';

const {
  BrowserWindow,
  ClipboardItem,
  Notification,
  clipboard,
  ipcMain,
  nativeImage,
  protocol,
  session,
  safeStorage,
} = require('electron');
const { Blob } = require('node:buffer');
const fs = require('node:fs');
const path = require('node:path');
const { ctx, toast, setPluginDialogOpen, pushState } = require('../app-context');
const { openExternal } = require('../links');
const {
  isSafeRelativePath,
  isCompatible,
  isAllowedNetworkHost,
  normalizeSettingValue,
} = require('./manifest');
const {
  registerWorld,
  prepareWorld,
  ensurePageWorld,
  wrapPageRun,
  unwrapPageRun,
  verifyBridgeToken,
  pluginIdForWorld,
} = require('./page-world');
const { verifyInstalled, manifestFor, setRecordSettings } = require('./installer');
const { LIMITS, PROTOCOL } = require('./constants');
const state = require('./state');
const { normalizeTikTokUrl } = require('./navigation');
const { evalInPage } = require('../page-eval');
const player = require('../player');
const { ACTIVE_VIDEO_FN_SRC } = require('../media');
const { EXTRACT_TIMESTAMP_FN_SRC } = require('../video-date');
const cosmetics = require('../cosmetics');
const downloads = require('../downloads');
const library = require('../library');
const creatorNotes = require('../creator-notes');
const history = require('../history');
const screenshot = require('../screenshot');
const i18n = require('../i18n');
const { findAppLanguage } = require('../language-catalog');
const { normalizeAccelerator, matchesInput } = require('./accelerator');
const downloadsBridge = require('./downloads-bridge');
const pageNetwork = require('./page-network');
const { applyRefererMarker, moveRefererToMarker } = require('./media-guard');
const panelWindow = require('./panel-window');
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
let videoWatchTimer = null;
let downloadsUnsub = null;
let resourceUnsub = null;
let activeDialog = null;
let nextDialogToken = 1;

const TOOLBAR_ICON_PRESETS = new Set([
  'download',
  'bolt',
  'star',
  'bookmark',
  'sparkle',
  'camera',
  'music',
  'video',
  'sliders',
  'code',
  'eye',
  'folder',
  'puzzle',
  'heart',
  'bell',
]);

const PANEL_WINDOW_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; " +
  "connect-src 'none'; base-uri 'none'; form-action 'none';";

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

/**
 * contextBridge копирует Error без своих полей (status, mimeType), поэтому
 * preload отклоняет промисы простым объектом, а этот скрипт в мире плагина
 * собирает из него настоящий Error и публикует window.octo.
 */
const HOST_SHIM_JS = `'use strict';
(() => {
  const raw = window.__octoBridge;
  if (!raw) return;
  const restore = (err) => {
    if (!err || typeof err !== 'object' || err.__octoError !== true) return err;
    const out = new Error(String(err.message || 'Плагин: вызов API отклонён'));
    if (err.status !== undefined) out.status = err.status;
    if (err.mimeType !== undefined) out.mimeType = err.mimeType;
    return out;
  };
  const wrap = (value) => {
    if (typeof value === 'function') {
      return function octoApi(...args) {
        let out;
        try {
          out = value(...args);
        } catch (err) {
          throw restore(err);
        }
        if (out && typeof out.then === 'function') {
          return out.then(undefined, (err) => {
            throw restore(err);
          });
        }
        return out;
      };
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const copy = {};
      for (const key of Object.keys(value)) copy[key] = wrap(value[key]);
      return Object.isFrozen(value) ? Object.freeze(copy) : copy;
    }
    return value;
  };
  Object.defineProperty(window, 'octo', {
    value: Object.freeze(wrap(raw)),
    writable: false,
    configurable: false,
    enumerable: true,
  });
  try {
    delete window.__octoBridge;
  } catch {
    /* свойство моста может быть неудаляемым */
  }
})();
`;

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
    <script src="./__octo_shim.js"></script>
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
    const ext = path.extname(realFile).toLowerCase();
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    };
    if (ext === '.html' || ext === '.htm') {
      headers['content-security-policy'] = PANEL_WINDOW_CSP;
    }
    return new Response(new Uint8Array(data), {
      status: 200,
      headers,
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
    if (pathname === '__octo_shim.js') {
      return textResponse(HOST_SHIM_JS, 200, MIME['.js']);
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
    toolbarButtons: [...entry.toolbarButtons.values()].map((item) => ({ ...item })),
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
    permissionSnapshot: new Set(
      Array.isArray(record.permissions) ? record.permissions : manifest.permissions || [],
    ),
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
    toolbarButtons: new Map(),
    cssBlocks: [],
    cssKeys: [],
    namedCss: new Map(),
    watchers: new Map(),
    watchingVideo: false,
    lastVideoSig: '',
    resourceSince: 0,
    lastPlaybackSig: '',
    calls: [],
    notifyCalls: [],
    networkCalls: [],
    sessionCalls: [],
    captureCalls: [],
    pageMessageCalls: [],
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
    entry.watchingVideo = false;
    entry.toolbarButtons.clear();
    syncWatchTimer();
    syncVideoWatchTimer();
    panelWindow.closeAll(id);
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
  if (videoWatchTimer) {
    clearInterval(videoWatchTimer);
    videoWatchTimer = null;
  }
  if (downloadsUnsub) {
    downloadsUnsub();
    downloadsUnsub = null;
  }
  if (resourceUnsub) {
    resourceUnsub();
    resourceUnsub = null;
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
    attributes: Array.isArray(item.attributes) ? item.attributes : [],
    limit: Number(item.limit) || 12,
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
              const slice = nodes.slice(0, Math.min(30, Math.max(1, spec.limit || 12)));
              const texts = slice.map((n) => String(n.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 160));
              const entry = { count: nodes.length, texts };
              if (Array.isArray(spec.attributes) && spec.attributes.length > 0) {
                entry.items = slice.map((n, idx) => {
                  const attrs = {};
                  for (const attr of spec.attributes) {
                    const val = n.getAttribute(attr);
                    if (val !== null) attrs[attr] = String(val).slice(0, 400);
                  }
                  return { text: texts[idx] || '', attrs };
                });
              }
              out[spec.id] = entry;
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
    const payload = {
      id,
      count: Number(data.count) || 0,
      matched: (Number(data.count) || 0) > 0,
      texts: Array.isArray(data.texts) ? data.texts : [],
    };
    if (Array.isArray(data.items)) payload.items = data.items;
    send(entry, 'page-watch', payload);
  }
}

function collectMediaInfoScript(includeTimestamp = true) {
  return `(() => {
    const pickActive = (${ACTIVE_VIDEO_FN_SRC});
    const videos = [...document.querySelectorAll('video')];
    const videoEl = pickActive(videos, true);
    const card =
      (videoEl &&
        videoEl.closest(
          '[data-e2e="recommend-list-item-container"], [data-e2e="browse-video"], [data-e2e="feed-item"], article',
        )) ||
      document;
    // Текст без бейджей самого Octo (дата публикации и т. п. вставляются внутрь ника).
    const ownText = (el) => {
      if (!el.querySelector('.octo-video-date, [data-octo-video-date]')) return el.textContent || '';
      const clone = el.cloneNode(true);
      clone.querySelectorAll('.octo-video-date, [data-octo-video-date]').forEach((n) => n.remove());
      return clone.textContent || '';
    };
    const pickText = (selectors) => {
      for (const scope of card === document ? [document] : [card, document]) {
        for (const sel of selectors) {
          const el = scope.querySelector(sel);
          const text = el ? ownText(el).replace(/\\s+/g, ' ').trim() : '';
          if (text) return text;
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
    if (!author && card !== document) {
      const authorLink = card.querySelector('a[href^="/@"]');
      if (authorLink) {
        const m = /^\\/@([^/?#]+)/.exec(authorLink.getAttribute('href') || '');
        if (m) author = '@' + decodeURIComponent(m[1]);
      }
    }
    if (!author) {
      try {
        const match = /^\\/@([^/]+)/.exec(new URL(url).pathname);
        if (match) author = '@' + decodeURIComponent(match[1]);
      } catch {}
    } else if (!author.startsWith('@')) {
      author = '@' + author;
    }
    const authorName = pickText([
      '[data-e2e="browse-nickname"]',
      '[data-e2e="video-author-nickname"]',
      '[data-e2e="user-subtitle"]',
    ]).slice(0, 120);
    const description = pickText([
      '[data-e2e="browse-video-desc"]',
      '[data-e2e="video-desc"]',
      'h1',
    ]).slice(0, 500);
    const music = pickText([
      '[data-e2e="browse-music"]',
      '[data-e2e="video-music"]',
      'a[href*="/music/"]',
    ]).slice(0, 160);
    const hashtags = [];
    const tagSet = new Set();
    const tagNodes = card.querySelectorAll('a[href*="/tag/"]');
    for (const node of tagNodes) {
      const tag = String(node.textContent || '').replace(/\\s+/g, '').trim();
      if (tag && !tagSet.has(tag.toLowerCase())) {
        tagSet.add(tag.toLowerCase());
        hashtags.push(tag.slice(0, 64));
        if (hashtags.length >= 20) break;
      }
    }

    let videoId = '';
    let videoUrl = '';
    const xgNode =
      (card !== document && card.id && card.id.includes('xgwrapper') ? card : null) ||
      card.querySelector('[id*="xgwrapper"]');
    if (xgNode) {
      const m = /(\\d{18,20})/.exec(xgNode.id || '');
      if (m) videoId = m[1];
    }
    if (!videoId) {
      const idAttrNode =
        (card !== document && card.getAttribute && card.getAttribute('data-video-id') ? card : null) ||
        card.querySelector('[data-video-id], [data-item-id], [data-aweme-id]');
      if (idAttrNode) {
        for (const attr of ['data-video-id', 'data-item-id', 'data-aweme-id']) {
          const val = String(idAttrNode.getAttribute(attr) || '').trim();
          if (/^\\d{15,22}$/.test(val)) {
            videoId = val;
            break;
          }
        }
      }
    }
    const videoLink = card.querySelector('a[href*="/video/"], a[href*="/photo/"]');
    if (videoLink) {
      const href = videoLink.getAttribute('href') || '';
      const m = /\\/(?:video|photo)\\/(\\d{15,22})/.exec(href);
      if (m && !videoId) videoId = m[1];
      if (href) {
        try {
          videoUrl = new URL(href, location.origin).href;
        } catch {}
      }
    }
    if (!videoId) {
      const m = /\\/(?:video|photo)\\/(\\d{15,22})/.exec(url);
      if (m) videoId = m[1];
    }
    if (!videoUrl) {
      if (videoId && author && url.startsWith('http')) {
        try {
          videoUrl = new URL('/' + author + '/video/' + videoId, location.origin).href;
        } catch {
          videoUrl = url;
        }
      } else {
        videoUrl = url;
      }
    }

    let createTime = 0;
    ${
      includeTimestamp
        ? `try {
      const extractTs = (${EXTRACT_TIMESTAMP_FN_SRC});
      createTime = Number(extractTs(card, true, videoEl)) || 0;
    } catch {}`
        : ''
    }

    const sources = [];
    const seenSrc = new Set();
    if (videoEl) {
      const candidates = [videoEl.currentSrc, videoEl.getAttribute('src')];
      for (const s of videoEl.querySelectorAll('source')) {
        candidates.push(s.src || s.getAttribute('src'));
      }
      for (const cand of candidates) {
        const str = typeof cand === 'string' ? cand.trim() : '';
        if (str && !seenSrc.has(str)) {
          seenSrc.add(str);
          sources.push(str);
        }
      }
    }
    const currentSrc = videoEl ? String(videoEl.currentSrc || videoEl.getAttribute('src') || '') : '';
    const poster = videoEl ? String(videoEl.poster || '') : '';
    const isBlob = Boolean(currentSrc && currentSrc.startsWith('blob:'));

    return {
      url,
      title: String(document.title || ''),
      author: author.slice(0, 120),
      authorName,
      description,
      videoId,
      videoUrl,
      hashtags,
      music,
      createTime,
      poster,
      sources,
      isBlob,
      video: videoEl
        ? {
            playing: !videoEl.paused && !videoEl.ended,
            paused: Boolean(videoEl.paused),
            ended: Boolean(videoEl.ended),
            muted: Boolean(videoEl.muted),
            volume: Number(videoEl.volume) || 0,
            playbackRate: Number(videoEl.playbackRate) || 1,
            time: Number(videoEl.currentTime) || 0,
            duration: Number.isFinite(videoEl.duration) ? videoEl.duration : 0,
            width: Number(videoEl.videoWidth) || 0,
            height: Number(videoEl.videoHeight) || 0,
            currentSrc,
            src: String(videoEl.getAttribute('src') || ''),
            poster,
            isBlob,
          }
        : null,
    };
  })()`;
}

function hasAnyVideoWatchers() {
  for (const entry of hostWindows.values()) {
    if (entry.active && entry.watchingVideo) return true;
  }
  return false;
}

function syncVideoWatchTimer() {
  if (hasAnyVideoWatchers()) {
    if (!videoWatchTimer) {
      videoWatchTimer = setInterval(() => {
        for (const entry of hostWindows.values()) {
          if (entry.active && entry.watchingVideo) {
            pollVideoChangeFor(entry).catch(() => {});
          }
        }
      }, 700);
      if (typeof videoWatchTimer.unref === 'function') videoWatchTimer.unref();
    }
  } else if (videoWatchTimer) {
    clearInterval(videoWatchTimer);
    videoWatchTimer = null;
  }
}

async function pollVideoChangeFor(entry) {
  if (!entry || !entry.active || !entry.watchingVideo || !hasPermission(entry, 'page:script')) {
    return;
  }
  const wc = ctx.view?.webContents;
  if (!hasCommittedPage(wc)) return;
  try {
    if (!(await prepareWorld(wc, entry.worldId))) return;
    const info = await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
      { code: collectMediaInfoScript(true) },
    ]);
    if (!info || typeof info !== 'object') return;
    const sig = JSON.stringify([
      info.videoId || '',
      info.videoUrl || '',
      info.video?.currentSrc || '',
      info.url || '',
    ]);
    if (sig === entry.lastVideoSig) return;
    entry.lastVideoSig = sig;
    send(entry, 'video-changed', info);
  } catch {
    /* страница переходит */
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
  networkSession.webRequest.onBeforeSendHeaders((details, callback) => {
    if (details.requestHeaders) applyRefererMarker(details.requestHeaders);
    callback({ requestHeaders: details.requestHeaders });
  });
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
  if (rateLimited(entry, 'networkCalls', 120, 60_000)) {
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
  if (!['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return hostForbidden('Метод не разрешён');
  }

  const headers = {};
  if (payload?.headers && typeof payload.headers === 'object') {
    for (const [key, value] of Object.entries(payload.headers).slice(0, 30)) {
      if (typeof value !== 'string' || value.length > 2000) continue;
      if (/^(?:cookie|host|origin|content-length|transfer-encoding)$/i.test(key)) continue;
      if (/^referer$/i.test(key) && !/^https:\/\//i.test(value.trim())) continue;
      headers[key] = value;
    }
  }
  moveRefererToMarker(headers);

  const parsedBody = pageNetwork.parseRequestBody(payload?.body);
  if (!parsedBody.ok) return hostForbidden(parsedBody.error);
  const body = parsedBody.body;

  const redirectMode = payload?.redirect === 'manual' ? 'manual' : 'follow';
  const responseType = ['text', 'json', 'bytes', 'base64'].includes(payload?.responseType)
    ? payload.responseType
    : 'text';
  const timeoutMs = Math.min(60_000, Math.max(1000, Number(payload?.timeoutMs) || 15_000));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let currentUrl = url;
    let response = null;
    for (let hop = 0; hop <= 5; hop += 1) {
      response = await getNetworkSession().fetch(currentUrl.toString(), {
        method: hop === 0 ? method : 'GET',
        headers,
        body: hop === 0 && method !== 'GET' && method !== 'HEAD' ? body : undefined,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400 && redirectMode === 'follow') {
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
    if (method !== 'HEAD') {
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
            return hostForbidden('Ответ больше 32 МБ');
          }
          chunks.push(Buffer.from(value));
        }
      } else {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > LIMITS.networkResponseBytes) {
          return hostForbidden('Ответ больше 32 МБ');
        }
        total += buffer.length;
        chunks.push(buffer);
      }
    }

    const rawBuffer = chunks.length ? Buffer.concat(chunks, total) : Buffer.alloc(0);
    const responseHeaders = {};
    response.headers.forEach((value, key) => {
      if (/^set-cookie2?$/i.test(key)) return;
      responseHeaders[key] = value;
    });
    const mimeType = String(response.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    const out = {
      ok: response.ok,
      status: response.status,
      statusText: String(response.statusText || ''),
      url: finalUrl.toString(),
      mimeType,
      headers: responseHeaders,
      size: total,
    };

    if (responseType === 'bytes') {
      out.bytes = new Uint8Array(rawBuffer);
    } else if (responseType === 'base64') {
      out.base64 = rawBuffer.toString('base64');
    } else if (responseType === 'json') {
      const text = rawBuffer.toString('utf8');
      out.text = text;
      try {
        out.json = text ? JSON.parse(text) : null;
      } catch {
        out.json = null;
      }
    } else {
      out.text = rawBuffer.toString('utf8');
    }

    return { ok: true, result: out };
  } catch (err) {
    return hostForbidden(`Сеть: ${err.name === 'AbortError' ? 'таймаут' : err.message}`);
  } finally {
    clearTimeout(timer);
  }
}

function pluginRootDir(entry) {
  return entry.record?.devDir || state.pluginDir(entry.id);
}

function resolvePluginAssetFile(entry, relPath, maxBytes = LIMITS.fileBytes) {
  const clean = typeof relPath === 'string' ? relPath.trim().replace(/^\/+/, '') : '';
  if (!isSafeRelativePath(clean)) return null;
  const root = pluginRootDir(entry);
  const candidate = path.join(root, ...clean.split('/'));
  try {
    const realRoot = fs.realpathSync(root);
    const realFile = fs.realpathSync(candidate);
    const rel = path.relative(realRoot, realFile);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    const stat = fs.statSync(realFile);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return { file: realFile, relative: clean, size: stat.size };
  } catch {
    return null;
  }
}

function listPluginAssets(entry) {
  const root = pluginRootDir(entry);
  const out = [];
  const walk = (dir, prefix, depth) => {
    if (depth > 6 || out.length >= LIMITS.files) return;
    let items;
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (out.length >= LIMITS.files) break;
      if (item.name === 'node_modules' || item.name === '.git' || item.name.startsWith('.')) {
        continue;
      }
      if (item.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${item.name}` : item.name;
      const abs = path.join(dir, item.name);
      if (item.isDirectory()) {
        walk(abs, rel, depth + 1);
      } else if (item.isFile() && isSafeRelativePath(rel)) {
        out.push(rel);
      }
    }
  };
  walk(root, '', 0);
  return out.sort();
}

function resolveToolbarIcon(entry, rawIcon) {
  if (typeof rawIcon !== 'string' || !rawIcon.trim()) {
    return { iconType: 'preset', iconValue: 'puzzle' };
  }
  const value = rawIcon.trim();
  if (TOOLBAR_ICON_PRESETS.has(value)) {
    return { iconType: 'preset', iconValue: value };
  }
  if (isSafeRelativePath(value) && /\.(?:png|jpe?g|webp|svg|ico)$/i.test(value)) {
    const resolved = resolvePluginAssetFile(entry, value, 64 * 1024);
    if (resolved) {
      try {
        const ext = path.extname(resolved.file).toLowerCase();
        const mime = MIME[ext];
        if (mime) {
          const data = fs.readFileSync(resolved.file);
          return {
            iconType: 'data',
            iconValue: `data:${mime};base64,${data.toString('base64')}`,
          };
        }
      } catch {
        /* fallback */
      }
    }
  }
  const chars = Array.from(value).slice(0, 2).join('');
  return { iconType: 'text', iconValue: chars || '•' };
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

    case 'storage.getAll':
      return { ok: true, result: { ...(entry.record.storage || {}) } };

    case 'storage.setMany': {
      const entries = payload?.entries;
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
        return hostForbidden('storage.setMany: нужен объект');
      }
      const next = { ...(entry.record.storage || {}) };
      for (const [key, rawVal] of Object.entries(entries)) {
        if (!STORAGE_KEY_RE.test(key)) {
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
      if (def.type === 'secret' || def.type === 'action') {
        return hostForbidden('Эту настройку нельзя изменить через settings.set');
      }
      const nextVal = normalizeSettingValue(def, payload?.value);
      const nextSettings = { ...(entry.record.settings || {}), [key]: nextVal };
      entry.record.settings = nextSettings;
      if (!entry.record.dev) {
        setRecordSettings(entry.id, nextSettings);
      }
      send(entry, 'settings-changed', { settings: { ...nextSettings } });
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
          { code: collectMediaInfoScript(true) },
        ]);
        return { ok: true, result };
      } catch (err) {
        return hostForbidden(`Ошибка чтения страницы: ${err.message}`);
      }
    }

    case 'page.waitFor': {
      if (!hasPermission(entry, 'page:script')) {
        return hostForbidden('Нет разрешения page:script');
      }
      if (rateLimited(entry, 'pageCalls', 120, 60_000)) {
        return hostForbidden('Слишком много запросов со страницы');
      }
      const selector = typeof payload?.selector === 'string' ? payload.selector.trim() : '';
      if (!selector || selector.length > 200 || /[\0\n\r]/.test(selector)) {
        return hostForbidden('Некорректный CSS-селектор');
      }
      const timeoutMs = Math.min(30_000, Math.max(200, Number(payload?.timeoutMs) || 10_000));
      const wc = await pageContents(entry);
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
      const attributes = Array.isArray(payload?.attributes)
        ? payload.attributes
            .filter((item) => typeof item === 'string' && /^[a-zA-Z0-9._:-]{1,48}$/.test(item))
            .slice(0, 12)
        : [];
      const limit = Math.min(30, Math.max(1, Number(payload?.limit) || 12));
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
      entry.watchers.set(id, { selector, attributes, limit, lastHash: '' });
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

    case 'page.videoWatch': {
      if (!hasPermission(entry, 'page:script')) {
        return hostForbidden('Нет разрешения page:script');
      }
      entry.watchingVideo = Boolean(payload?.enabled);
      if (!entry.watchingVideo) entry.lastVideoSig = '';
      syncVideoWatchTimer();
      if (entry.watchingVideo) pollVideoChangeFor(entry).catch(() => {});
      return { ok: true };
    }

    case 'page.postMessage': {
      if (!hasPermission(entry, 'page:script')) {
        return hostForbidden('Нет разрешения page:script');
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
      if (dataJson && dataJson.length > 256 * 1024) {
        return hostForbidden('Сообщение больше 256 КБ');
      }
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      if (!hasCommittedPage(wc) && !(await waitForCommittedPage(wc))) {
        return hostForbidden('Страница ещё не готова');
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
        return hostForbidden('Нет разрешения page:network');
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
        return hostForbidden('Нет разрешения page:network');
      }
      entry.resourceSince = Date.now();
      return { ok: true };
    }

    case 'session.fetch':
      return pageNetwork.handleSessionFetch(entry, payload, {
        hasPermissionFn: hasPermission,
        rateLimitedFn: rateLimited,
      });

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
          const { token, source } = wrapPageRun(code, payload?.args);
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
          loop: Boolean(ctx.player?.loop),
          equalizer: ctx.player?.equalizer || 'off',
          mono: Boolean(ctx.player?.mono),
          fit: ctx.player?.fit || 'auto',
          picture: {
            brightness: Number(ctx.player?.brightness ?? 100),
            contrast: Number(ctx.player?.contrast ?? 100),
            warmth: Number(ctx.player?.warmth ?? 0),
            sharpness: Number(ctx.player?.sharpness ?? 0),
          },
          abLoop: { ...(ctx.abLoop || { a: null, b: null, enabled: false }) },
          pip: Boolean(ctx.pipActive),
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

    case 'playback.play':
    case 'playback.pause': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      if (rateLimited(entry, 'systemCalls', 120, 60_000)) {
        return hostForbidden('Слишком много вызовов API');
      }
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const wantPlay = method === 'playback.play';
      await wc
        .executeJavaScript(
          `(() => {
            const pick = (${ACTIVE_VIDEO_FN_SRC});
            const v = pick([...document.querySelectorAll('video')], true);
            if (!v) return false;
            if (${wantPlay}) { v.play().catch(() => {}); } else { v.pause(); }
            return true;
          })()`,
          false,
        )
        .catch(() => {});
      return { ok: true };
    }

    case 'playback.setMuted': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const next = Boolean(payload?.muted);
      wc.setAudioMuted(next);
      require('../document-pip').setMuted(next);
      pushState();
      onPlaybackChange();
      return { ok: true, result: { muted: next } };
    }

    case 'playback.toggleMute': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      require('../commands').handleCommand('mute');
      const wc = await pageContents(entry);
      return { ok: true, result: { muted: Boolean(wc && wc.isAudioMuted()) } };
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
      if (!Number.isFinite(value) || value < 0 || value > player.MAX_VOLUME) {
        return hostForbidden(`Громкость должна быть от 0 до ${player.MAX_VOLUME}`);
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

    case 'playback.setLoop': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      const want = Boolean(payload?.enabled);
      if (Boolean(ctx.player?.loop) !== want) {
        player.toggle('loop');
      }
      return { ok: true, result: { loop: Boolean(ctx.player?.loop) } };
    }

    case 'playback.setEqualizer': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      const mode = String(payload?.mode || 'off');
      if (!player.EQUALIZERS.includes(mode)) {
        return hostForbidden('Режим эквалайзера: off, speech или music');
      }
      player.setEqualizer(mode);
      return { ok: true, result: { equalizer: mode } };
    }

    case 'playback.setFit': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      const mode = String(payload?.fit || 'auto');
      if (!['auto', 'contain', 'cover'].includes(mode)) {
        return hostForbidden('Режим кадра: auto, contain или cover');
      }
      player.setFit(mode);
      return { ok: true, result: { fit: mode } };
    }

    case 'playback.setPicture': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      player.setPicture(payload || {});
      return {
        ok: true,
        result: {
          brightness: Number(ctx.player?.brightness ?? 100),
          contrast: Number(ctx.player?.contrast ?? 100),
          warmth: Number(ctx.player?.warmth ?? 0),
          sharpness: Number(ctx.player?.sharpness ?? 0),
        },
      };
    }

    case 'playback.resetPicture': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      player.resetPicture();
      return { ok: true };
    }

    case 'playback.setAbLoop': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      const which = payload?.point === 'b' ? 'b' : 'a';
      const ok = await player.setAbPoint(which);
      return { ok: true, result: { ok, abLoop: { ...(ctx.abLoop || {}) } } };
    }

    case 'playback.clearAbLoop': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      player.clearAbLoop();
      return { ok: true };
    }

    case 'playback.stepFrame': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      player.stepFrame(Number(payload?.direction) < 0 ? -1 : 1);
      return { ok: true };
    }

    case 'playback.togglePip': {
      if (!hasPermission(entry, 'playback')) {
        return hostForbidden('Нет разрешения playback');
      }
      require('../commands').handleCommand('pip');
      return { ok: true, result: { pip: Boolean(ctx.pipActive) } };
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

    case 'downloads.add':
    case 'downloads.download': {
      if (rateLimited(entry, 'downloadCalls', 20, 60_000)) {
        return hostForbidden('Слишком много загрузок из плагина');
      }
      return downloadsBridge.startDownload(entry, payload, {
        defaultWait: method === 'downloads.download',
        hasPermissionFn: hasPermission,
        hostAllowedFn: hostAllowed,
        getNetworkSession,
      });
    }

    case 'downloads.save': {
      if (!hasPermission(entry, 'downloads')) {
        return hostForbidden('Нет разрешения downloads');
      }
      if (rateLimited(entry, 'downloadCalls', 30, 60_000)) {
        return hostForbidden('Слишком много сохранений файлов');
      }
      return downloadsBridge.saveData(entry, payload);
    }

    case 'downloads.list':
      if (!hasPermission(entry, 'downloads')) {
        return hostForbidden('Нет разрешения downloads');
      }
      return { ok: true, result: downloads.list() };

    case 'downloads.get':
      if (!hasPermission(entry, 'downloads')) {
        return hostForbidden('Нет разрешения downloads');
      }
      return { ok: true, result: downloads.get(String(payload?.id || '')) };

    case 'downloads.wait':
      if (!hasPermission(entry, 'downloads')) {
        return hostForbidden('Нет разрешения downloads');
      }
      return downloadsBridge.waitDownload(payload?.id, payload?.timeoutMs);

    case 'downloads.pause':
      if (!hasPermission(entry, 'downloads')) {
        return hostForbidden('Нет разрешения downloads');
      }
      downloads.pause(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.resume':
      if (!hasPermission(entry, 'downloads')) {
        return hostForbidden('Нет разрешения downloads');
      }
      downloads.resume(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.cancel':
      if (!hasPermission(entry, 'downloads')) {
        return hostForbidden('Нет разрешения downloads');
      }
      downloads.cancel(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.showInFolder':
      if (!hasPermission(entry, 'downloads')) {
        return hostForbidden('Нет разрешения downloads');
      }
      downloads.showInFolder(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.extractAudio': {
      if (!hasPermission(entry, 'downloads')) {
        return hostForbidden('Нет разрешения downloads');
      }
      const id = String(payload?.id || '');
      if (!downloads.get(id)) return hostForbidden('Загрузка не найдена');
      downloads.extractAudio(id);
      return { ok: true };
    }

    case 'library.list':
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      return { ok: true, result: library.snapshot() };

    case 'library.addCurrent': {
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      const item = await library.addCurrent({ queue: payload?.queue === true });
      if (item && typeof payload?.note === 'string' && payload.note.trim()) {
        library.setNote(item.id, payload.note);
        item.note = payload.note.slice(0, 500);
      }
      return { ok: true, result: item || null };
    }

    case 'library.add': {
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      const item = library.addItem({
        url: payload?.url,
        author: payload?.author,
        title: payload?.title,
        time: payload?.time,
        note: payload?.note,
        queue: payload?.queue === true,
        silent: payload?.silent === true,
      });
      if (!item) return hostForbidden('Нужна корректная ссылка TikTok');
      return { ok: true, result: item };
    }

    case 'library.remove':
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      library.remove(String(payload?.id || ''));
      return { ok: true };

    case 'library.setNote':
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      library.setNote(String(payload?.id || ''), String(payload?.note || ''));
      return { ok: true };

    case 'library.toggleQueue':
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      library.toggleQueue(String(payload?.id || ''));
      return { ok: true };

    case 'library.clearQueue':
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      library.clearQueue();
      return { ok: true };

    case 'library.open':
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      return { ok: true, result: Boolean(library.openItem(String(payload?.id || ''))) };

    case 'notes.list':
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      return {
        ok: true,
        result: (ctx.creatorNotes || []).map((item) => ({ ...item, tags: [...item.tags] })),
      };

    case 'notes.get': {
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      const author = creatorNotes.normalizeAuthor(payload?.author);
      if (!author) return { ok: true, result: null };
      const found = (ctx.creatorNotes || []).find((item) => item.author === author) || null;
      return { ok: true, result: found ? { ...found, tags: [...found.tags] } : null };
    }

    case 'notes.set': {
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      const ok = creatorNotes.set(payload?.author, {
        note: payload?.note,
        tags: payload?.tags,
      });
      if (!ok) return hostForbidden('Некорректный автор (например, @username)');
      const author = creatorNotes.normalizeAuthor(payload?.author);
      const saved = (ctx.creatorNotes || []).find((item) => item.author === author) || null;
      return { ok: true, result: saved };
    }

    case 'notes.remove':
      if (!hasPermission(entry, 'library')) return hostForbidden('Нет разрешения library');
      return { ok: true, result: Boolean(creatorNotes.remove(payload?.author)) };

    case 'history.list': {
      if (!hasPermission(entry, 'history')) return hostForbidden('Нет разрешения history');
      let list = Array.isArray(ctx.history) ? ctx.history : [];
      const query = typeof payload?.query === 'string' ? payload.query.trim().toLowerCase() : '';
      const author = typeof payload?.author === 'string' ? payload.author.trim().toLowerCase() : '';
      if (author) {
        list = list.filter((item) =>
          String(item.author || '')
            .toLowerCase()
            .includes(author),
        );
      }
      if (query) {
        list = list.filter(
          (item) =>
            String(item.title || '')
              .toLowerCase()
              .includes(query) ||
            String(item.author || '')
              .toLowerCase()
              .includes(query) ||
            String(item.url || '')
              .toLowerCase()
              .includes(query),
        );
      }
      const limit = Math.min(300, Math.max(1, Number(payload?.limit) || 100));
      return { ok: true, result: list.slice(0, limit).map((item) => ({ ...item })) };
    }

    case 'history.remove':
      if (!hasPermission(entry, 'history')) return hostForbidden('Нет разрешения history');
      return { ok: true, result: Boolean(history.remove(String(payload?.id || ''))) };

    case 'history.clear':
      if (!hasPermission(entry, 'history')) return hostForbidden('Нет разрешения history');
      history.clear();
      return { ok: true };

    case 'history.open':
      if (!hasPermission(entry, 'history')) return hostForbidden('Нет разрешения history');
      return { ok: true, result: Boolean(history.open(String(payload?.id || ''))) };

    case 'capture.frame': {
      if (!hasPermission(entry, 'capture')) return hostForbidden('Нет разрешения capture');
      if (rateLimited(entry, 'captureCalls', 30, 60_000)) {
        return hostForbidden('Слишком много снимков кадра');
      }
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      let rect;
      if (payload?.rect && typeof payload.rect === 'object') {
        const x = Math.max(0, Math.round(Number(payload.rect.x) || 0));
        const y = Math.max(0, Math.round(Number(payload.rect.y) || 0));
        const width = Math.max(1, Math.round(Number(payload.rect.width) || 0));
        const height = Math.max(1, Math.round(Number(payload.rect.height) || 0));
        if (width > 0 && height > 0) rect = { x, y, width, height };
      }
      const image = rect ? await wc.capturePage(rect) : await wc.capturePage();
      if (!image || image.isEmpty()) {
        return hostForbidden('Не удалось захватить кадр');
      }
      const format = payload?.format === 'jpeg' ? 'jpeg' : 'png';
      const quality = Math.min(100, Math.max(10, Math.round(Number(payload?.quality) || 90)));
      const buf = format === 'jpeg' ? image.toJPEG(quality) : image.toPNG();
      const mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const size = image.getSize();
      const encoding = ['dataUrl', 'base64', 'bytes'].includes(payload?.encoding)
        ? payload.encoding
        : 'dataUrl';

      const out = {
        width: size.width,
        height: size.height,
        format,
        mimeType,
      };
      if (encoding === 'bytes') out.bytes = new Uint8Array(buf);
      else if (encoding === 'base64') out.base64 = buf.toString('base64');
      else out.dataUrl = `data:${mimeType};base64,${buf.toString('base64')}`;

      if (payload?.save === true) {
        const dir = screenshot.outputDir();
        fs.mkdirSync(dir, { recursive: true });
        const ext = format === 'jpeg' ? 'jpg' : 'png';
        const filePath = downloads.uniquePath(
          path.join(dir, `plugin-frame-${screenshot.timestamp()}.${ext}`),
        );
        fs.writeFileSync(filePath, buf);
        out.savedPath = filePath;
      }
      return { ok: true, result: out };
    }

    case 'ui.window.open':
      return panelWindow.open(entry, payload, {
        hasPermissionFn: hasPermission,
        createSessionFn: createSession,
        sendFn: send,
      });

    case 'ui.window.close':
      if (!hasPermission(entry, 'ui:window')) return hostForbidden('Нет разрешения ui:window');
      return panelWindow.close(entry, payload?.id);

    case 'ui.window.postMessage':
      if (!hasPermission(entry, 'ui:window')) return hostForbidden('Нет разрешения ui:window');
      return panelWindow.postMessage(entry, payload?.id, payload?.data);

    case 'ui.window.list':
      if (!hasPermission(entry, 'ui:window')) return hostForbidden('Нет разрешения ui:window');
      return { ok: true, result: panelWindow.list(entry.id) };

    case 'ui.window.isOpen':
      if (!hasPermission(entry, 'ui:window')) return hostForbidden('Нет разрешения ui:window');
      return { ok: true, result: panelWindow.isOpen(entry.id, payload?.id) };

    case 'ui.toolbar.add': {
      if (!hasPermission(entry, 'ui:window')) return hostForbidden('Нет разрешения ui:window');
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
      if (!hasPermission(entry, 'ui:window')) return hostForbidden('Нет разрешения ui:window');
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
      if (!hasPermission(entry, 'ui:window')) return hostForbidden('Нет разрешения ui:window');
      entry.toolbarButtons.delete(String(payload?.id || ''));
      notifyChange();
      return { ok: true };

    case 'app.getState': {
      const wc = await pageContents(entry);
      const language = i18n.currentLanguage();
      return {
        ok: true,
        result: {
          version: require('electron').app.getVersion(),
          electron: process.versions.electron,
          platform: process.platform,
          locale: language,
          dir: findAppLanguage(language).dir,
          focused: Boolean(ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused()),
          fullscreen: Boolean(
            ctx.htmlFullscreen || (ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen()),
          ),
          pip: Boolean(ctx.pipActive),
          chatOpen: Boolean(ctx.chatOpen),
          playing: Boolean(ctx.playing),
          profile: ctx.profiles?.active || 'default',
          pageUrl: wc ? wc.getURL() : '',
        },
      };
    }

    case 'overlay.show': {
      if (!hasPermission(entry, 'overlay')) {
        return hostForbidden('Нет разрешения overlay');
      }
      if (rateLimited(entry, 'systemCalls', 120, 60_000)) {
        return hostForbidden('Слишком много вызовов API');
      }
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
      const wc = await pageContents(entry);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const rawId = typeof payload?.id === 'string' ? payload.id.trim() : '';
      const id = LOCAL_ID_RE.test(rawId)
        ? rawId
        : `ov-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const nodeId = `octo-plugin-overlay-${id}`;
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
        return hostForbidden('Нет разрешения overlay');
      }
      const id = String(payload?.id || '');
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('Некорректный id плашки');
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
      const text = typeof payload?.text === 'string' ? payload.text.slice(0, 100000) : '';
      if (!text) return hostForbidden('Нужен текст');
      await clipboard.writeText(text);
      return { ok: true, result: { length: text.length } };
    }

    case 'clipboard.writeImage': {
      if (!hasPermission(entry, 'clipboard')) {
        return hostForbidden('Нет разрешения clipboard');
      }
      if (rateLimited(entry, 'systemCalls', 20, 60_000)) {
        return hostForbidden('Слишком часто копируете');
      }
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
        return hostForbidden('Нет разрешения clipboard:read');
      }
      if (rateLimited(entry, 'systemCalls', 30, 60_000)) {
        return hostForbidden('Слишком часто читаете буфер обмена');
      }
      const text = await Promise.resolve(clipboard.readText());
      return { ok: true, result: String(text || '').slice(0, 100000) };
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
        // Во время E2E не спамим системными уведомлениями на экран пользователя.
        if (
          !process.env.OCTO_NOTIFY_LOG &&
          process.env.OCTO_E2E !== '1' &&
          Notification.isSupported()
        ) {
          new Notification({
            ...note,
            icon: path.join(__dirname, '../../../build/icon.png'),
          }).show();
        }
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
  const prev = entry.permissionSnapshot || new Set();
  const hadCss = prev.has('page:css');
  const hadScript = prev.has('page:script');
  const hadUiWindow = prev.has('ui:window');
  entry.record.permissions = [...(record.permissions || [])];
  entry.record.permissionOverrides = { ...(record.permissionOverrides || {}) };
  entry.permissionSnapshot = new Set(effectivePermissions(entry));
  send(entry, 'permissions-changed', { permissions: [...entry.record.permissions] });
  const nowCss = hasPermission(entry, 'page:css');
  const nowScript = hasPermission(entry, 'page:script');
  const nowUiWindow = hasPermission(entry, 'ui:window');
  if (!nowCss && (hadCss || entry.cssKeys.length || entry.namedCss.size)) {
    await removeCss(entry);
  } else if (!hadCss && nowCss) {
    await reapplyCss(entry);
  }
  if (!nowScript && (hadScript || entry.watchers.size || entry.watchingVideo)) {
    entry.watchers.clear();
    entry.watchingVideo = false;
    entry.lastVideoSig = '';
    syncWatchTimer();
    syncVideoWatchTimer();
  }
  if (
    !nowUiWindow &&
    (hadUiWindow || entry.toolbarButtons.size || panelWindow.list(entry.id).length)
  ) {
    entry.toolbarButtons.clear();
    panelWindow.closeAll(entry.id);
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
  panelWindow.broadcastTheme(payload);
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
    if (entry.watchingVideo) pollVideoChangeFor(entry).catch(() => {});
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
    if (entry.watchingVideo) pollVideoChangeFor(entry).catch(() => {});
  }
}

function onPageNavigate(info) {
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'page-navigate', info);
    if (entry.watchers.size > 0) pollWatchersFor(entry).catch(() => {});
    if (entry.watchingVideo) pollVideoChangeFor(entry).catch(() => {});
  }
}

function runCommand(commandId, payload) {
  const match = /^plugin:([a-z0-9.-]+):(row:|toolbar:)?([a-zA-Z0-9._-]+)$/.exec(
    String(commandId || ''),
  );
  if (!match) return false;

  const entry = hostWindows.get(match[1]);
  if (!entry || !entry.active) return false;

  if (match[2] === 'row:') {
    if (!entry.panelRows.has(match[3])) return false;
    send(entry, 'panel-row', { id: match[3] });
    return true;
  }

  if (match[2] === 'toolbar:') {
    if (!entry.toolbarButtons.has(match[3])) return false;
    send(entry, 'toolbar', { id: match[3] });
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
  const toolbarButtons = [];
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
    if (hasPermission(entry, 'ui:window')) {
      for (const btn of entry.toolbarButtons.values()) {
        toolbarButtons.push({
          id: `plugin:${entry.id}:toolbar:${btn.id}`,
          title: btn.title,
          iconType: btn.iconType,
          iconValue: btn.iconValue,
          badge: btn.badge || '',
          active: Boolean(btn.active),
          pluginId: entry.id,
          pluginName: entry.manifest.name,
        });
      }
    }
  }
  return { rows, commands, toolbarButtons };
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

  ipcMain.on('octo:plugin-page-message', (event, payload) => {
    const viewWc = ctx.view?.webContents;
    if (!viewWc || viewWc.isDestroyed() || event.sender !== viewWc) return;
    const worldId = Number(payload?.worldId);
    if (!verifyBridgeToken(worldId, payload?.token)) return;
    const pluginId = pluginIdForWorld(worldId);
    const entry = hostWindows.get(pluginId);
    if (!entry || !entry.active || !hasPermission(entry, 'page:script')) return;
    if (rateLimited(entry, 'pageMessageCalls', 300, 60_000)) return;
    const channel = typeof payload?.channel === 'string' ? payload.channel.trim().slice(0, 64) : '';
    if (!channel) return;
    const rawJson = typeof payload?.json === 'string' ? payload.json : 'null';
    if (rawJson.length > 262144) return;
    let data = null;
    try {
      data = JSON.parse(rawJson);
    } catch {
      return;
    }
    send(entry, 'page-message', { channel, data });
  });

  panelWindow.installIpc({ sendFn: send });

  downloadsUnsub = downloads.onChange((item) => {
    for (const entry of hostWindows.values()) {
      if (!entry.active || !hasPermission(entry, 'downloads')) continue;
      send(entry, 'downloads-changed', { item });
    }
  });

  resourceUnsub = pageNetwork.onResourceEvent((ses, item) => {
    const wc = ctx.view?.webContents;
    if (!wc || wc.isDestroyed() || wc.session !== ses) return;
    for (const entry of hostWindows.values()) {
      if (!entry.active || !hasPermission(entry, 'page:network')) continue;
      if (item.timestamp < (entry.resourceSince || 0)) continue;
      send(entry, 'page-resource', { item });
    }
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
