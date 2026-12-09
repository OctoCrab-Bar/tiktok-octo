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
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { Readable } = require('node:stream');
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
  unregisterWorld,
  prepareWorld,
  ensurePageWorld,
  wrapPageRun,
  unwrapPageRun,
  verifyBridgeToken,
  pluginIdForWorld,
} = require('./page-world');
const { isLoopbackHost, assertPublicHostIp, fetchWithSafeRedirects } = require('./net-guard');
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
const filesBridge = require('./files-bridge');
const pageNetwork = require('./page-network');
const { applyRefererMarker, moveRefererToMarker } = require('./media-guard');
const panelWindow = require('./panel-window');
const { PANEL_UI_CSS } = require('./panel-ui-css');
const atmosphere = require('./atmosphere');
const discordRpc = require('./discord-rpc');
const updates = require('../updates');
const { isTikTokUrl } = require('../shared');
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
const loadingPlugins = new Map();
const unloadingPlugins = new Map();
const pluginSessions = new Map();
const pendingEvents = new Map();
let initialized = false;
let onChange = null;
let notifyTimer = null;
let onError = null;
let onCheckUpdate = null;
let onProposeUpdate = null;
let onGetUpdateInfo = null;
let onRequestPermission = null;
const SYSTEM_VIDEO_WORLD_ID = 19999;
const STORAGE_MAX_BATCH_KEYS = 2000;
const FORBIDDEN_STORAGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** Изолированные миры, уже занятые плагинами в этом запуске. */
const usedWorldIds = new Set();
let networkSession = null;
let watchTimer = null;
let videoWatchTimer = null;
let spaWatchersTimer = null;
let videoPollDebounceTimer = null;
let videoWatchInFlight = false;
const SPA_POLL_DELAY_MS = process.env.OCTO_E2E ? 80 : 320;
let currentPluginThrottled = false;
let downloadsUnsub = null;
let resourceUnsub = null;
let activeDialog = null;
let nextDialogToken = 1;
let lastTabsSig = '';
let lastAppStateSig = '';
const pendingAiToolCalls = new Map();
const pendingOmniboxQueries = new Map();
const serviceRegistry = new Map();
const pendingServiceCalls = new Map();
const pendingDeepLinks = new Map();
const pendingLocalHttp = new Map();
const pendingSlashCalls = new Map();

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
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; " +
  "media-src 'self' data: blob:; connect-src 'self' data: blob:; " +
  "base-uri 'none'; form-action 'none';";

const LOCAL_ID_RE = /^[a-zA-Z0-9._-]{1,48}$/;
const STORAGE_KEY_RE = /^[a-zA-Z0-9._-]{1,64}$/;

function isSafeStorageKey(key) {
  return typeof key === 'string' && STORAGE_KEY_RE.test(key) && !FORBIDDEN_STORAGE_KEYS.has(key);
}

const ACTIVE_DOC_EXTS = new Set(['.html', '.htm', '.xhtml', '.svg', '.xml']);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const SCHEME_PRIVILEGE = {
  scheme: PROTOCOL,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
};

function registerScheme() {
  protocol.registerSchemesAsPrivileged([SCHEME_PRIVILEGE]);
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
    if (err.code !== undefined) out.code = err.code;
    if (err.retryAfterMs !== undefined) out.retryAfterMs = err.retryAfterMs;
    if (err.permission !== undefined) out.permission = err.permission;
    if (err.status !== undefined) out.status = err.status;
    if (err.mimeType !== undefined) out.mimeType = err.mimeType;
    return out;
  };
  const wrapPromise = (promise) =>
    promise.then(
      (res) => wrapHandle(res),
      (err) => {
        throw restore(err);
      },
    );
  const wrapHandle = (obj) => {
    if (typeof obj === 'function') return wrap(obj);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
    if (typeof obj.then === 'function') return wrapPromise(obj);
    const proto = Object.getPrototypeOf(obj);
    if (proto !== Object.prototype && proto !== null) return obj;
    const keys = Object.keys(obj);
    const hasCallable = keys.some((k) => {
      const v = obj[k];
      return typeof v === 'function' || (v && typeof v === 'object' && typeof v.then === 'function');
    });
    if (!hasCallable) return obj;
    const copy = {};
    for (const key of keys) {
      const v = obj[key];
      if (typeof v === 'function') copy[key] = wrap(v);
      else if (v && typeof v === 'object' && typeof v.then === 'function') copy[key] = wrapPromise(v);
      else copy[key] = v;
    }
    return Object.isFrozen(obj) ? Object.freeze(copy) : copy;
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
          return wrapPromise(out);
        }
        return wrapHandle(out);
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
      content="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self' data: blob:; base-uri 'none'; form-action 'none';"
    />
    <title>${manifest.name.replace(/[<>&"]/g, '')}</title>
  </head>
  <body>
    <script src="./__octo_shim.js"></script>
    <script ${manifest.module || manifest.main.endsWith('.mjs') ? 'type="module" ' : ''}src="./${manifest.main.replace(/[<>&"]/g, '')}"></script>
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
    if (ACTIVE_DOC_EXTS.has(ext)) {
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

function serveDataFile(entry, id, relPath, request) {
  if (!entry || !entry.active || !hasPermission(entry, 'files')) {
    return textResponse('Forbidden', 403);
  }
  const resolved = filesBridge.resolveSafeTarget(id, relPath, {
    allowEmpty: false,
    createRoot: false,
  });
  if (!resolved.ok) {
    return textResponse(
      resolved.error || 'Forbidden',
      resolved.code === 'SECURITY_ERROR' ? 403 : 404,
    );
  }
  if (!resolved.rootExists) return textResponse('Not found', 404);
  if (filesBridge.hasBlockedExtension(resolved.rel)) {
    return textResponse('Forbidden', 403);
  }
  let stat;
  try {
    stat = fs.lstatSync(resolved.target);
  } catch {
    return textResponse('Not found', 404);
  }
  if (stat.isSymbolicLink()) return textResponse('Forbidden', 403);
  if (!stat.isFile()) return textResponse('Not found', 404);

  const ext = path.extname(resolved.target).toLowerCase();
  const isActiveDoc = ACTIVE_DOC_EXTS.has(ext);
  const contentType = isActiveDoc
    ? 'application/octet-stream'
    : MIME[ext] || 'application/octet-stream';
  const totalSize = stat.size;
  const baseHeaders = {
    'content-type': contentType,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(isActiveDoc
      ? {
          'content-disposition': 'attachment',
          'content-security-policy': "sandbox; default-src 'none'",
        }
      : {}),
  };

  const rangeHeader = request?.headers?.get?.('range') || '';
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2])) {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, 'content-range': `bytes */${totalSize}` },
      });
    }
    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : totalSize - 1;
    if (!match[1] && match[2]) {
      const suffix = Number(match[2]);
      start = Math.max(0, totalSize - suffix);
      end = totalSize - 1;
    }
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      start >= totalSize
    ) {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, 'content-range': `bytes */${totalSize}` },
      });
    }
    end = Math.min(end, totalSize - 1);
    const stream = Readable.toWeb(fs.createReadStream(resolved.target, { start, end }));
    return new Response(stream, {
      status: 206,
      headers: {
        ...baseHeaders,
        'content-range': `bytes ${start}-${end}/${totalSize}`,
        'content-length': String(end - start + 1),
      },
    });
  }

  const stream = Readable.toWeb(fs.createReadStream(resolved.target));
  return new Response(stream, {
    status: 200,
    headers: {
      ...baseHeaders,
      'content-length': String(totalSize),
    },
  });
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
    if (pathname === '__octo_ui.css') {
      return textResponse(PANEL_UI_CSS, 200, MIME['.css']);
    }
    if (pathname.startsWith('__data/')) {
      return serveDataFile(current, id, pathname.slice('__data/'.length), request);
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
  let storageOk = true;
  if (entry.storageDirty) {
    storageOk = state.writePluginStorage(entry.id, entry.record.storage || {}) !== false;
    if (storageOk && fresh.storage && Object.keys(fresh.storage).length > 0) {
      fields.storage = {};
    }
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
  const patched = state.patch(entry.id, fields);
  if (storageOk) entry.storageDirty = false;
  if (patched) {
    entry.secretsCleared = false;
    entry.dirtySecrets.clear();
    entry.lastErrorDirty = false;
  }
}

function flushRuntime(id) {
  const entry = hostWindows.get(id);
  if (!entry) return;
  if (entry.saveTimer) {
    clearTimeout(entry.saveTimer);
    entry.saveTimer = null;
  }
  saveRuntime(entry);
}

function flushAllRuntime() {
  for (const id of hostWindows.keys()) flushRuntime(id);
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
  const item = {
    at: new Date().toISOString(),
    level: String(level || 'log').slice(0, 16),
    message: text,
  };
  entry.logs.push(item);
  if (entry.logs.length > 120) entry.logs.splice(0, entry.logs.length - 120);
  try {
    const managerWindow = require('./window');
    if (managerWindow.isOpen() && ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.webContents.send('octo:plugin-log', { id: entry.id, log: item });
    }
  } catch {
    /* окно закрывается */
  }
}

function clearLogs(id) {
  const entry = hostWindows.get(id);
  if (entry) entry.logs = [];
  if (state.get(id)) state.patch(id, { lastLogs: [] });
}
function send(entry, type, payload = {}) {
  if (!entry.wc || entry.wc.isDestroyed()) return;
  entry.wc.send('octo:plugin-event', { type, ...payload });
}

function requestDeactivate(entry) {
  if (!entry.wc || entry.wc.isDestroyed() || !entry.ready) return Promise.resolve();
  const token = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingEvents.delete(token);
      resolve();
    }, 800);
    pendingEvents.set(token, {
      wc: entry.wc,
      resolve: () => {
        clearTimeout(timer);
        pendingEvents.delete(token);
        resolve();
      },
    });
    send(entry, 'deactivate', { token });
  });
}

function normalizeCssTargets(raw) {
  const valid = ['page', 'chat', 'frames'];
  if (!Array.isArray(raw) || raw.length === 0) return ['page'];
  const out = [];
  for (const item of raw) {
    if (valid.includes(item) && !out.includes(item)) out.push(item);
  }
  return out.length ? out : ['page'];
}

function safeFrameStyleId(pluginId, blockId) {
  const cleanPlugin = String(pluginId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanBlock = String(blockId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  const hash = crypto
    .createHash('sha1')
    .update(`${String(pluginId || '')}\0${String(blockId || '')}`)
    .digest('hex')
    .slice(0, 6);
  return `octo-plugin-css-${cleanPlugin}-${cleanBlock}-${hash}`;
}

function framesOf(wc) {
  try {
    const main = wc?.mainFrame;
    if (!main) return [];
    const list = Array.isArray(main.framesInSubtree)
      ? main.framesInSubtree
      : [main, ...(Array.isArray(main.frames) ? main.frames : [])];
    const mainOrigin = main.origin;
    return list.filter((frame) => {
      if (!frame || frame === main || frame.isDestroyed?.()) return false;
      const url = frame.url || '';
      if (url.startsWith('about:')) return true;
      if (isTikTokUrl(url)) return true;
      return frame.origin === mainOrigin;
    });
  } catch {
    return [];
  }
}

function frameCssScript(styleId, css) {
  return `(() => {
    const ID = ${JSON.stringify(styleId)};
    const CSS = ${JSON.stringify(css || '')};
    try {
      const fe = window.frameElement;
      if (fe) {
        const pw = fe.ownerDocument && fe.ownerDocument.defaultView;
        const st = pw ? pw.getComputedStyle(fe) : getComputedStyle(fe);
        const r = fe.getBoundingClientRect();
        if ((st && (st.display === 'none' || st.visibility === 'hidden')) || (r.width < 20 && r.height < 20 && /^about:/i.test(location.href))) {
          const old = document.querySelector('style#' + ID);
          if (old) old.remove();
          return false;
        }
      }
    } catch {}
    const existing = document.querySelector('style#' + ID);
    if (!CSS) {
      if (existing) existing.remove();
      return true;
    }
    const el = existing || document.createElement('style');
    if (!existing) {
      el.id = ID;
      (document.head || document.documentElement).appendChild(el);
    }
    if (el.textContent !== CSS) el.textContent = CSS;
    return true;
  })()`;
}

function applyFramesCss(wc, styleId, css) {
  if (!hasCommittedPage(wc)) return;
  for (const frame of framesOf(wc)) {
    frame.executeJavaScript(frameCssScript(styleId, css), false).catch(() => {});
  }
}

function getTabsModule() {
  try {
    return require('../tabs');
  } catch {
    return null;
  }
}

function getAllPageWebContents() {
  const out = [];
  const seen = new Set();
  const push = (wc) => {
    if (wc && !wc.isDestroyed() && !seen.has(wc)) {
      seen.add(wc);
      out.push(wc);
    }
  };
  push(ctx.view?.webContents);
  const tabs = getTabsModule();
  if (tabs && typeof tabs.allWebContents === 'function') {
    for (const wc of tabs.allWebContents()) push(wc);
  }
  return out;
}

function getAllKnownWebContents() {
  const out = getAllPageWebContents();
  const chatWc = ctx.chatView?.webContents;
  if (chatWc && !chatWc.isDestroyed() && !out.includes(chatWc)) {
    out.push(chatWc);
  }
  return out;
}

function resolveTargetWebContents(target = 'active') {
  if (target === 'chat') {
    const wc = ctx.chatView?.webContents;
    return wc && !wc.isDestroyed() ? wc : null;
  }
  if (target === 'feed') {
    const wc = ctx.view?.webContents;
    return wc && !wc.isDestroyed() ? wc : null;
  }
  if (target && typeof target === 'object' && typeof target.tabId === 'string') {
    const tabId = target.tabId.trim();
    if (tabId === 'feed') {
      const wc = ctx.view?.webContents;
      return wc && !wc.isDestroyed() ? wc : null;
    }
    const tabs = getTabsModule();
    return tabs?.webContentsById?.(tabId) || null;
  }
  const tabs = getTabsModule();
  const activeWc = tabs?.activeWebContents?.();
  if (activeWc && !activeWc.isDestroyed()) return activeWc;
  const wc = ctx.view?.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

function tabIdForWebContents(wc) {
  if (!wc || wc.isDestroyed()) return '';
  if (wc === ctx.view?.webContents) return 'feed';
  const tabs = getTabsModule();
  if (
    tabs &&
    typeof tabs.getPublicState === 'function' &&
    typeof tabs.webContentsById === 'function'
  ) {
    const statePayload = tabs.getPublicState();
    for (const item of statePayload.items || []) {
      if (tabs.webContentsById(item.id) === wc) return item.id;
    }
  }
  return '';
}

async function removeCssFromWc(wc, keys) {
  if (!wc || wc.isDestroyed() || !keys || !keys.length) return;
  await Promise.all(keys.map((key) => wc.removeInsertedCSS(key).catch(() => {})));
}

function takeWcKeys(weakMap, wc) {
  if (!weakMap || !wc) return [];
  const keys = weakMap.get(wc);
  if (!keys || !keys.length) return [];
  weakMap.delete(wc);
  return keys;
}

async function removeCss(entry) {
  const allWcs = getAllKnownWebContents();
  const tasks = [];
  for (const wc of allWcs) {
    const keys = takeWcKeys(entry.cssKeysByWc, wc);
    for (const [id, item] of entry.namedCss.entries()) {
      keys.push(...takeWcKeys(item.keysByWc, wc));
      const styleId = safeFrameStyleId(entry.id, id);
      applyFramesCss(wc, styleId, '');
    }
    if (keys.length) tasks.push(removeCssFromWc(wc, keys));
  }
  await Promise.all(tasks);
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

async function applyCssToWc(entry, css, wc) {
  if (!hasCommittedPage(wc)) return false;
  try {
    const key = await wc.insertCSS(css, { cssOrigin: 'user' });
    if (entry.deactivating || !entry.cssBlocks.includes(css)) {
      wc.removeInsertedCSS(key).catch(() => {});
      return false;
    }
    const list = entry.cssKeysByWc.get(wc) || [];
    list.push(key);
    entry.cssKeysByWc.set(wc, list);
    return true;
  } catch {
    return false;
  }
}

async function applyCss(entry, css) {
  const wcs = getAllPageWebContents();
  let applied = false;
  for (const wc of wcs) {
    if (await applyCssToWc(entry, css, wc)) applied = true;
  }
  return applied;
}

async function insertNamedIntoWc(entry, id, item, wc, css) {
  if (!hasCommittedPage(wc)) return;
  try {
    const key = await wc.insertCSS(css, { cssOrigin: 'user' });
    const current = entry.namedCss.get(id);
    if (current && current.css === css && !entry.deactivating) {
      const prevKeys = current.keysByWc.get(wc);
      if (prevKeys && prevKeys.length) {
        removeCssFromWc(wc, prevKeys).catch(() => {});
      }
      current.keysByWc.set(wc, [key]);
    } else {
      wc.removeInsertedCSS(key).catch(() => {});
    }
  } catch {
    /* страница ушла */
  }
}

async function applyNamedCss(entry, id, css, targets = ['page']) {
  const normalizedTargets = normalizeCssTargets(targets);
  const allWcs = getAllKnownWebContents();
  const existing = entry.namedCss.get(id);
  if (existing) {
    await Promise.all(allWcs.map((wc) => removeCssFromWc(wc, takeWcKeys(existing.keysByWc, wc))));
  }
  const item = { css, targets: normalizedTargets, keysByWc: new WeakMap() };
  entry.namedCss.set(id, item);

  const styleId = safeFrameStyleId(entry.id, id);
  const wantsPage = normalizedTargets.includes('page');
  const wantsChat = normalizedTargets.includes('chat');
  const wantsFrames = normalizedTargets.includes('frames');
  const pageWcs = getAllPageWebContents();
  const chatWc = ctx.chatView?.webContents;

  if (wantsPage) {
    if (!pageWcs.some((wc) => hasCommittedPage(wc))) {
      logger.debug('plugin', 'named CSS queued until page ready', { id: entry.id, cssId: id });
    }
    for (const wc of pageWcs) {
      if (hasCommittedPage(wc)) await insertNamedIntoWc(entry, id, item, wc, css);
    }
  }
  if (wantsChat && hasCommittedPage(chatWc)) {
    await insertNamedIntoWc(entry, id, item, chatWc, css);
  }
  if (wantsFrames) {
    if (wantsPage) {
      for (const wc of pageWcs) applyFramesCss(wc, styleId, css);
    }
    if (wantsChat) applyFramesCss(chatWc, styleId, css);
  } else {
    for (const wc of allWcs) applyFramesCss(wc, styleId, '');
  }
  return true;
}

async function applyNamedCssForWc(entry, id, css, wc, targetKind = 'page') {
  if (!hasCommittedPage(wc)) return;
  const scopedId = `${id}::wc:${wc.id}`;
  const existing = entry.namedCss.get(scopedId);
  if (existing) {
    if (existing.css === css && existing.keysByWc.get(wc)?.length) return;
    await removeCssFromWc(wc, takeWcKeys(existing.keysByWc, wc));
  }
  const item = { css, targets: [targetKind], scopedWc: wc, keysByWc: new WeakMap() };
  entry.namedCss.set(scopedId, item);
  await insertNamedIntoWc(entry, scopedId, item, wc, css);
}

async function removeNamedCssForWc(entry, id, wc) {
  const scopedId = `${id}::wc:${wc?.id || 0}`;
  const existing = entry.namedCss.get(scopedId);
  if (!existing) return;
  entry.namedCss.delete(scopedId);
  await removeCssFromWc(wc, takeWcKeys(existing.keysByWc, wc));
}

async function removeNamedCss(entry, id) {
  const existing = entry.namedCss.get(id);
  if (!existing) return;
  entry.namedCss.delete(id);
  const allWcs = getAllKnownWebContents();
  const styleId = safeFrameStyleId(entry.id, id);
  await Promise.all(
    allWcs.map((wc) => {
      applyFramesCss(wc, styleId, '');
      return removeCssFromWc(wc, takeWcKeys(existing.keysByWc, wc));
    }),
  );
}

function totalCssBytes(entry) {
  let size = entry.cssBlocks.reduce((sum, block) => sum + Buffer.byteLength(block, 'utf8'), 0);
  for (const item of entry.namedCss.values()) size += Buffer.byteLength(item.css, 'utf8');
  return size;
}

async function reapplyCssForWc(entry, wc, targetKind = 'page') {
  if (!wc || wc.isDestroyed()) return;
  const oldKeys = takeWcKeys(entry.cssKeysByWc, wc);
  for (const [id, item] of entry.namedCss.entries()) {
    oldKeys.push(...takeWcKeys(item.keysByWc, wc));
    applyFramesCss(wc, safeFrameStyleId(entry.id, id), '');
  }
  if (oldKeys.length) await removeCssFromWc(wc, oldKeys);
  if (!hasPermission(entry, 'page:css') || !hasCommittedPage(wc)) return;

  if (targetKind === 'page') {
    for (const css of entry.cssBlocks) {
      await applyCssToWc(entry, css, wc);
    }
  }
  for (const [id, item] of entry.namedCss.entries()) {
    if (item.scopedWc && item.scopedWc !== wc) continue;
    const targets = normalizeCssTargets(item.targets);
    if (!targets.includes(targetKind)) continue;
    await insertNamedIntoWc(entry, id, item, wc, item.css);
    if (!entry.namedCss.has(id)) continue;
    if (targets.includes('frames')) {
      applyFramesCss(wc, safeFrameStyleId(entry.id, id), item.css);
    }
  }
}

async function reapplyCss(entry, { includeChat = true } = {}) {
  for (const wc of getAllPageWebContents()) {
    await reapplyCssForWc(entry, wc, 'page');
  }
  if (includeChat && ctx.chatView?.webContents) {
    await reapplyCssForWc(entry, ctx.chatView.webContents, 'chat');
  }
}

function effectivePermissions(entry) {
  if (Array.isArray(entry?.record?.permissions)) return entry.record.permissions;
  return entry?.manifest?.permissions || [];
}

function hasPermission(entry, permission) {
  return effectivePermissions(entry).includes(permission);
}

function overlayNodeId(pluginId, id) {
  const hash = crypto
    .createHash('sha1')
    .update(String(pluginId || ''))
    .digest('hex')
    .slice(0, 8);
  return `octo-plugin-overlay-${hash}-${id}`;
}

function removeAllOverlays(entry) {
  if (!entry?.overlays?.size) return;
  const ids = [...entry.overlays];
  entry.overlays.clear();
  const code = `(() => {
    for (const id of ${JSON.stringify(ids)}) {
      const node = document.getElementById(id);
      if (node) {
        clearTimeout(node.__octoTimer);
        node.remove();
      }
    }
  })()`;
  for (const wc of getAllKnownWebContents()) {
    if (hasCommittedPage(wc)) evalInPage(wc, [code]);
  }
}

async function load(record) {
  if (!initialized) return false;
  ensureSubscriptions();
  const prevLoad = loadingPlugins.get(record.id);
  const task = (async () => {
    if (prevLoad) await prevLoad.catch(() => {});
    return performLoad(record);
  })();
  loadingPlugins.set(record.id, task);
  try {
    return await task;
  } finally {
    if (loadingPlugins.get(record.id) === task) loadingPlugins.delete(record.id);
  }
}

async function performLoad(record) {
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

  if (!record.dev) {
    record.storage = state.readPluginStorage(record.id, record.storage);
  } else {
    record.storage =
      record.storage && typeof record.storage === 'object' ? { ...record.storage } : {};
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
    statusWidgets: new Map(),
    sockets: new Map(),
    localServers: new Map(),
    chatSlashCommands: new Map(),
    omniboxProviders: new Map(),
    seekMarkers: [],
    services: new Set(),
    cssBlocks: [],
    cssKeysByWc: new WeakMap(),
    namedCss: new Map(),
    injectedContentScripts: new WeakMap(),
    atmosphereSpec: null,
    watchers: new Map(),
    watchingVideo: false,
    lastVideoSig: '',
    resourceSince: Date.now(),
    lastPlaybackSig: '',
    activeStreams: new Map(),
    activeAiStreams: new Map(),
    overlays: new Set(),
    alarms: new Map(),
    aiTools: new Map(),
    aiCalls: [],
    calls: [],
    notifyCalls: [],
    networkCalls: [],
    sessionCalls: [],
    captureCalls: [],
    pageMessageCalls: [],
    pageCalls: [],
    downloadCalls: [],
    fileCalls: [],
    fileDialogCalls: [],
    systemCalls: [],
    cssCalls: [],
    wsSends: [],
    wsRecvCalls: [],
    localHttpReqs: [],
    busCalls: [],
    serviceCalls: [],
    logs: [],
    saveTimer: null,
    storageDirty: false,
    secretsCleared: false,
    dirtySecrets: new Map(),
    lastErrorDirty: false,
    unloading: null,
    cancelPendingPageReady: null,
    readyFallbackTimer: null,
    unresponsiveTimer: null,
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
        backgroundThrottling: Boolean(currentPluginThrottled),
        additionalArguments: [`--octo-plugin-id=${record.id}`],
      },
    });
  } catch (err) {
    unregisterWorld?.(entry.worldId);
    usedWorldIds.delete(entry.worldId);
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
  entry.wc.on('will-prevent-unload', (event) => event.preventDefault());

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
    unload(record.id).catch(() => {});
    notifyChange();
  });

  entry.wc.on('unresponsive', () => {
    setError(entry, 'Плагин не отвечает');
    notifyChange();
    if (entry.unresponsiveTimer) clearTimeout(entry.unresponsiveTimer);
    entry.unresponsiveTimer = setTimeout(() => {
      entry.unresponsiveTimer = null;
      if (hostWindows.get(record.id) === entry && entry.win && !entry.win.isDestroyed()) {
        setError(entry, 'Плагин завис и был остановлен', { crash: true });
        unload(record.id).catch(() => {});
        notifyChange();
      }
    }, 5000);
    if (typeof entry.unresponsiveTimer.unref === 'function') entry.unresponsiveTimer.unref();
  });

  entry.wc.on('responsive', () => {
    if (entry.unresponsiveTimer) {
      clearTimeout(entry.unresponsiveTimer);
      entry.unresponsiveTimer = null;
    }
  });

  win.on('closed', () => {
    if (hostWindows.get(record.id) === entry) hostWindows.delete(record.id);
    notifyChange();
  });

  try {
    await win.loadURL(`octo-plugin://${record.id}/__octo_host.html`);
  } catch (err) {
    if (hostWindows.get(record.id) !== entry || entry.deactivating) return false;
    setError(entry, `Не удалось загрузить плагин: ${err.message}`);
    await unload(record.id).catch(() => {});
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
  if (!entry) {
    downloadsBridge.cancelPluginDownloads?.(id);
    downloadsBridge.clearPluginDirs(id);
    panelWindow.closeAll(id);
    atmosphere.clear(id);
    discordRpc.clearPlugin(id);
    return;
  }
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
    if (entry.unresponsiveTimer) {
      clearTimeout(entry.unresponsiveTimer);
      entry.unresponsiveTimer = null;
    }
    if (entry.cancelPendingPageReady) {
      const cancel = entry.cancelPendingPageReady;
      entry.cancelPendingPageReady = null;
      cancel();
    }
    entry.watchers.clear();
    entry.watchingVideo = false;
    entry.toolbarButtons.clear();
    entry.statusWidgets.clear();
    clearAlarms(entry);
    abortActiveStreams(entry);
    abortActiveAiStreams(entry);
    closeActiveSockets(entry);
    closeLocalServers(entry);
    if (entry.chatSlashCommands?.size) {
      entry.chatSlashCommands.clear();
      try {
        require('../replies')
          .applyAll?.()
          .catch(() => {});
      } catch {
        /* ignore */
      }
    }
    for (const [rpcId, waiter] of pendingSlashCalls.entries()) {
      if (waiter.entry === entry) {
        clearTimeout(waiter.timer);
        pendingSlashCalls.delete(rpcId);
        waiter.resolve({ ok: false, error: 'Плагин выгружен' });
      }
    }
    entry.omniboxProviders.clear();
    if (entry.seekMarkers.length) {
      entry.seekMarkers = [];
      try {
        require('../library').syncSeekMarkers?.();
      } catch {
        /* ignore */
      }
    }
    for (const svcName of entry.services) {
      if (serviceRegistry.get(svcName)?.pluginId === id) serviceRegistry.delete(svcName);
    }
    entry.services.clear();
    for (const [reqId, waiter] of pendingOmniboxQueries.entries()) {
      if (waiter.entry === entry) {
        clearTimeout(waiter.timer);
        pendingOmniboxQueries.delete(reqId);
        waiter.resolve([]);
      }
    }
    for (const [rpcId, waiter] of pendingServiceCalls.entries()) {
      if (waiter.providerEntry === entry || waiter.callerId === id) {
        clearTimeout(waiter.timer);
        pendingServiceCalls.delete(rpcId);
        waiter.reject(new Error('Плагин выгружен'));
      }
    }
    entry.aiTools.clear();
    for (const [rpcId, waiter] of pendingAiToolCalls.entries()) {
      if (waiter.entry === entry) {
        clearTimeout(waiter.timer);
        pendingAiToolCalls.delete(rpcId);
        waiter.resolve({ ok: false, error: 'Плагин выгружен' });
      }
    }
    downloadsBridge.cancelPluginDownloads?.(id);
    downloadsBridge.clearPluginDirs(id);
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
      entry.atmosphereSpec = null;
      atmosphere.clear(id);
      discordRpc.clearPlugin(id);
      removeAllOverlays(entry);
      syncPageNetworkActive();
      await runPageCleanup(entry);
      await removeCss(entry);
      if (entry.win && !entry.win.isDestroyed()) entry.win.destroy();
      if (entry.session) {
        await entry.session.clearStorageData().catch(() => {});
      }
      unregisterWorld?.(entry.worldId);
      usedWorldIds.delete(entry.worldId);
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
  if (spaWatchersTimer) {
    clearTimeout(spaWatchersTimer);
    spaWatchersTimer = null;
  }
  if (videoPollDebounceTimer) {
    clearTimeout(videoPollDebounceTimer);
    videoPollDebounceTimer = null;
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
  atmosphere.clearAll();
  discordRpc.clearAll();
  syncPageNetworkActive();
  notifyChange(true);
}

function hasAnyWatchers() {
  for (const entry of hostWindows.values()) {
    if (entry.active && entry.watchers.size > 0) return true;
  }
  return false;
}

const WATCH_INTERVAL_MS = process.env.OCTO_E2E ? 900 : 2500;
const VIDEO_WATCH_INTERVAL_MS = process.env.OCTO_E2E ? 1200 : 3500;

function syncWatchTimer() {
  if (hasAnyWatchers()) {
    if (!watchTimer) {
      watchTimer = setInterval(() => {
        for (const entry of hostWindows.values()) {
          if (entry.active && entry.watchers.size > 0) {
            pollWatchersFor(entry).catch(() => {});
          }
        }
      }, WATCH_INTERVAL_MS);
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
  const byWc = new Map();
  for (const [id, item] of entry.watchers.entries()) {
    const wc = resolveTargetWebContents(item.target || 'active');
    if (!hasCommittedPage(wc)) continue;
    let group = byWc.get(wc);
    if (!group) {
      group = [];
      byWc.set(wc, group);
    }
    group.push({
      id,
      selector: item.selector,
      attributes: Array.isArray(item.attributes) ? item.attributes : [],
      limit: Number(item.limit) || 12,
    });
  }

  for (const [wc, specs] of byWc.entries()) {
    let results;
    try {
      if (!(await prepareWorld(wc, entry.worldId))) continue;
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
      continue;
    }
    if (!results || typeof results !== 'object') continue;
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

function syncPageNetworkActive() {
  let needed = false;
  for (const entry of hostWindows.values()) {
    if (entry.active && hasPermission(entry, 'page:network')) {
      needed = true;
      break;
    }
  }
  pageNetwork.setActiveReason('plugins', needed);
}

function setBackgroundThrottling(throttled) {
  const next = Boolean(throttled);
  if (currentPluginThrottled === next) return;
  currentPluginThrottled = next;
  for (const entry of hostWindows.values()) {
    if (!entry.wc || entry.wc.isDestroyed()) continue;
    try {
      entry.wc.setBackgroundThrottling(next);
    } catch {
      /* окно закрывается */
    }
  }
}

function hasAnyVideoWatchers() {
  for (const entry of hostWindows.values()) {
    if (entry.active && entry.watchingVideo) return true;
  }
  return false;
}

const VIDEO_SIG_PROBE_SCRIPT = `(() => {
  const pickActive = window.__octoPickActiveVideo || (window.__octoPickActiveVideo = (${ACTIVE_VIDEO_FN_SRC}));
  const videoEl = pickActive(document.querySelectorAll('video'), true);
  const src = videoEl ? String(videoEl.currentSrc || videoEl.getAttribute('src') || '') : '';
  return JSON.stringify([String(document.URL || ''), src, String(document.title || '')]);
})()`;

let lastSharedLightSig = '';
let lastSharedFullInfo = null;

async function pollAllVideoWatchers() {
  if (videoWatchInFlight) return;
  if (!ctx.win || ctx.win.isDestroyed() || !ctx.win.isVisible() || ctx.win.isMinimized()) {
    return;
  }
  const wc = resolveTargetWebContents('active');
  if (!hasCommittedPage(wc)) return;

  const watchers = [];
  for (const entry of hostWindows.values()) {
    if (entry.active && entry.watchingVideo && hasPermission(entry, 'page:script')) {
      watchers.push(entry);
    }
  }
  if (!watchers.length) return;

  videoWatchInFlight = true;
  try {
    const lightSig = await (wc.mainFrame || wc)
      .executeJavaScript(VIDEO_SIG_PROBE_SCRIPT, false)
      .catch(() => '');
    const needFull = !lastSharedFullInfo || lightSig !== lastSharedLightSig;
    let info = lastSharedFullInfo;
    if (needFull) {
      registerWorld(SYSTEM_VIDEO_WORLD_ID, '__octo_system_video');
      if (!(await prepareWorld(wc, SYSTEM_VIDEO_WORLD_ID))) return;
      info = await wc
        .executeJavaScriptInIsolatedWorld(SYSTEM_VIDEO_WORLD_ID, [
          { code: collectMediaInfoScript(true) },
        ])
        .catch(() => null);
      if (!info || typeof info !== 'object') return;
      lastSharedLightSig = lightSig;
      lastSharedFullInfo = info;
    }
    const sig = JSON.stringify([
      info.videoId || '',
      info.videoUrl || '',
      info.video?.currentSrc || '',
      info.url || '',
    ]);
    for (const entry of watchers) {
      if (!entry.active || !entry.watchingVideo) continue;
      if (sig === entry.lastVideoSig) continue;
      entry.lastVideoSig = sig;
      send(entry, 'video-changed', info);
    }
  } catch {
    /* страница переходит */
  } finally {
    videoWatchInFlight = false;
  }
}

function syncVideoWatchTimer() {
  if (hasAnyVideoWatchers()) {
    if (!videoWatchTimer) {
      videoWatchTimer = setInterval(() => {
        pollAllVideoWatchers().catch(() => {});
      }, VIDEO_WATCH_INTERVAL_MS);
      if (typeof videoWatchTimer.unref === 'function') videoWatchTimer.unref();
    }
  } else if (videoWatchTimer) {
    clearInterval(videoWatchTimer);
    videoWatchTimer = null;
    lastSharedLightSig = '';
    lastSharedFullInfo = null;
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
  syncPageNetworkActive();
  logger.info('plugin', 'host ready', {
    id: entry.id,
    commands: entry.commands.size,
    rows: entry.panelRows.size,
  });
  send(entry, 'activate');
  flushDeepLinks(entry);
  notifyChange();

  const wc = resolveTargetWebContents('active');
  if (!hasCommittedPage(wc)) return;

  const announce = () => {
    if (entry.cancelPendingPageReady) {
      const cancel = entry.cancelPendingPageReady;
      entry.cancelPendingPageReady = null;
      cancel();
    }
    if (entry.error || !entry.active || !hasCommittedPage(wc)) return;
    reapplyCss(entry);
    for (const pageWc of getAllPageWebContents()) {
      applyContentScripts(entry, 'page', pageWc).catch(() => {});
    }
    const chatWc = ctx.chatView?.webContents;
    if (hasCommittedPage(chatWc)) {
      applyContentScripts(entry, 'chat', chatWc).catch(() => {});
    }
    send(entry, 'page-ready', {
      url: wc.getURL(),
      title: wc.getTitle(),
      tabId: tabIdForWebContents(wc),
    });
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

function checkRateLimit(entry, bucket, limit, windowMs) {
  const now = Date.now();
  const list = entry[bucket].filter((time) => now - time < windowMs);
  if (list.length >= limit) {
    entry[bucket] = list;
    const oldest = list[0] || now;
    return { limited: true, retryAfterMs: Math.max(100, windowMs - (now - oldest)) };
  }
  list.push(now);
  entry[bucket] = list;
  return { limited: false, retryAfterMs: 0 };
}

function rateLimited(entry, bucket, limit, windowMs) {
  return checkRateLimit(entry, bucket, limit, windowMs).limited;
}

function rateLimitError(entry, bucket, limit, windowMs, message) {
  const check = checkRateLimit(entry, bucket, limit, windowMs);
  if (!check.limited) return null;
  return hostForbidden(message, { code: 'RATE_LIMITED', retryAfterMs: check.retryAfterMs });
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

function hostForbidden(message, extra = {}) {
  return { ok: false, error: message, ...extra };
}

function permissionDenied(permission) {
  return hostForbidden(`Нет разрешения ${permission}`, {
    code: 'PERMISSION_DENIED',
    permission,
  });
}

async function pageContents(_entry, target = 'active') {
  return resolveTargetWebContents(target);
}

function targetWebContents(target = 'active') {
  return resolveTargetWebContents(target);
}

async function executePageScript(
  entry,
  code,
  args,
  { target = 'active', timeoutMs = 10_000, wc: explicitWc = null } = {},
) {
  if (!hasPermission(entry, 'page:script')) {
    return permissionDenied('page:script');
  }
  const isChat = target === 'chat';
  const wc = explicitWc || resolveTargetWebContents(target === 'page' ? 'active' : target);
  if (!wc || wc.isDestroyed()) return hostForbidden('Страница ещё не готова');
  if (!hasCommittedPage(wc)) {
    if (isChat || !(await waitForCommittedPage(wc))) {
      return hostForbidden('Страница ещё не готова');
    }
  }
  if (typeof code !== 'string' || !code.trim()) return hostForbidden('Пустой скрипт');
  if (code.length > LIMITS.pageScriptBytes) {
    return hostForbidden('Скрипт для страницы слишком большой');
  }
  // Граница — CSP мира и замки в нём (page-world.js), а не только сканер:
  // без них код плагина на страницу не попадает.
  if (!(await ensurePageWorld(wc, entry.worldId))) {
    return hostForbidden('Не удалось включить защиту изолированного мира страницы');
  }
  const timeoutLimit = Math.min(60_000, Math.max(1000, Number(timeoutMs) || 10_000));
  try {
    let timer = null;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        const err = new Error('таймаут выполнения');
        err.code = 'TIMEOUT';
        reject(err);
      }, timeoutLimit);
    });
    const runInWorld = async () => {
      const { token, source } = wrapPageRun(code, args);
      const value = await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [{ code: source }]);
      return unwrapPageRun(value, token);
    };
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
    return hostForbidden(`Ошибка на странице: ${err.message}`, {
      ...(err?.code ? { code: err.code } : {}),
    });
  }
}

async function runPageCleanupForWc(entry, wc) {
  if (!entry || !entry.worldId || !hasCommittedPage(wc)) return;
  try {
    await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
      {
        code: 'if (typeof globalThis.__octoRunCleanup === "function") globalThis.__octoRunCleanup();',
      },
    ]);
  } catch {
    /* страница уже ушла */
  }
}

async function runPageCleanup(entry) {
  if (!entry || !entry.worldId) return;
  entry.injectedContentScripts = new WeakMap();
  for (const wc of getAllKnownWebContents()) {
    await runPageCleanupForWc(entry, wc);
  }
}

function matchesUrlPattern(url, patterns) {
  if (!Array.isArray(patterns) || !patterns.length) return true;
  const target = String(url || '');
  return patterns.some((pattern) => {
    const raw = String(pattern || '').trim();
    if (!raw || raw === '*' || raw === '<all_urls>') return true;
    const escaped = raw.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    try {
      return new RegExp(`^${escaped}$`, 'i').test(target);
    } catch {
      return false;
    }
  });
}

async function applyContentScripts(
  entry,
  target = 'page',
  wc = targetWebContents(target === 'chat' ? 'chat' : 'active'),
  { isSpa = false } = {},
) {
  if (!entry || !entry.active || !hasCommittedPage(wc)) return;
  const list = entry.manifest?.contentScripts;
  if (!Array.isArray(list) || !list.length) return;
  let url = '';
  try {
    url = wc.getURL() || '';
  } catch {
    return;
  }

  let injectedSet = entry.injectedContentScripts.get(wc);
  if (!injectedSet) {
    injectedSet = new Set();
    entry.injectedContentScripts.set(wc, injectedSet);
  }

  for (const spec of list) {
    if (spec.target !== 'both' && spec.target !== target) continue;
    const matched = matchesUrlPattern(url, spec.matches);
    if (!matched) {
      if (isSpa) {
        injectedSet.delete(spec.id);
        if (Array.isArray(spec.css) && spec.css.length) {
          for (let i = 0; i < spec.css.length; i += 1) {
            await removeNamedCssForWc(entry, `__cs_${spec.id}_${i}`, wc);
          }
        }
      }
      continue;
    }

    if (Array.isArray(spec.css) && spec.css.length && hasPermission(entry, 'page:css')) {
      for (let i = 0; i < spec.css.length; i += 1) {
        const cssId = `__cs_${spec.id}_${i}`;
        if (isSpa) {
          const existing = entry.namedCss.get(`${cssId}::wc:${wc.id}`);
          if (existing?.keysByWc?.get(wc)?.length) continue;
        }
        const resolved = resolvePluginAssetFile(entry, spec.css[i], LIMITS.cssBytes);
        if (!resolved) continue;
        try {
          const cssText = fs.readFileSync(resolved.file, 'utf8');
          await applyNamedCssForWc(entry, cssId, cssText, wc, target);
        } catch (err) {
          pushLog(entry, 'error', `contentScript CSS (${spec.css[i]}): ${err.message}`);
        }
      }
    }

    if (spec.file && hasPermission(entry, 'page:script') && !injectedSet.has(spec.id)) {
      const resolved = resolvePluginAssetFile(entry, spec.file, LIMITS.pageScriptBytes);
      if (!resolved) {
        pushLog(entry, 'error', `contentScript не найден: ${spec.file}`);
        continue;
      }
      injectedSet.add(spec.id);
      try {
        const code = fs.readFileSync(resolved.file, 'utf8');
        const outcome = await executePageScript(entry, code, undefined, { target, wc });
        if (!outcome.ok) {
          injectedSet.delete(spec.id);
          pushLog(entry, 'error', `contentScript (${spec.file}): ${outcome.error}`);
        }
      } catch (err) {
        injectedSet.delete(spec.id);
        pushLog(entry, 'error', `contentScript (${spec.file}): ${err.message}`);
      }
    }
  }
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

function clearAlarms(entry) {
  if (!entry?.alarms) return;
  for (const alarm of entry.alarms.values()) {
    if (alarm.timer) clearTimeout(alarm.timer);
  }
  entry.alarms.clear();
}

function abortActiveStreams(entry) {
  if (!entry?.activeStreams) return;
  for (const stream of entry.activeStreams.values()) {
    stream.aborted = true;
    try {
      stream.controller.abort();
    } catch {
      /* уже прерван */
    }
  }
  entry.activeStreams.clear();
}

function abortActiveAiStreams(entry) {
  if (!entry?.activeAiStreams) return;
  for (const stream of entry.activeAiStreams.values()) {
    stream.aborted = true;
    try {
      stream.controller.abort();
    } catch {
      /* уже прерван */
    }
  }
  entry.activeAiStreams.clear();
}

async function openOutboundResponse(
  entry,
  payload,
  { defaultTimeoutMs = 15_000, maxTimeoutMs = 60_000, externalController = null } = {},
) {
  if (!hasPermission(entry, 'network')) {
    return { ok: false, responseError: permissionDenied('network') };
  }
  const rl = rateLimitError(entry, 'networkCalls', 400, 60_000, 'Слишком много сетевых запросов');
  if (rl) return { ok: false, responseError: rl };

  const rawUrl = typeof payload?.url === 'string' ? payload.url : '';
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, responseError: hostForbidden('Некорректный URL') };
  }

  const allowLocal = Boolean(entry.record?.dev || process.env.OCTO_E2E === '1');
  const allowedHosts = entry.record?.networkHosts?.length
    ? entry.record.networkHosts
    : entry.manifest.networkHosts || [];
  const isHostPermitted = (hostname) =>
    allowedHosts.length
      ? hostAllowed(hostname, allowedHosts, allowLocal)
      : isAllowedNetworkHost(hostname, { allowDevHosts: allowLocal });

  const validateOutboundUrl = (candidate, isRedirect) => {
    const local =
      allowLocal && candidate.protocol === 'http:' && isLoopbackHost(candidate.hostname);
    if (candidate.protocol !== 'https:' && !local) {
      logger.warn(
        'plugin-net',
        isRedirect ? 'blocked redirect to unsafe protocol' : 'blocked non-https request',
        {
          id: entry.id,
          url: logger.sanitizeUrl(candidate.href),
          dev: Boolean(entry.record?.dev),
        },
      );
      return {
        ok: false,
        error: isRedirect ? 'Редирект увёл на небезопасный протокол' : 'Разрешён только https',
      };
    }
    if (!isHostPermitted(candidate.hostname)) {
      logger.warn(
        'plugin-net',
        isRedirect ? 'blocked redirect to disallowed host' : 'blocked disallowed host',
        {
          id: entry.id,
          url: logger.sanitizeUrl(candidate.href),
          dev: Boolean(entry.record?.dev),
        },
      );
      return {
        ok: false,
        error: isRedirect
          ? 'Редирект увёл на неразрешённый хост'
          : `Хост ${candidate.hostname} не разрешён в манифесте`,
        code: isRedirect ? undefined : 'HOST_DENIED',
      };
    }
    return { ok: true };
  };

  const initialCheck = validateOutboundUrl(url, false);
  if (!initialCheck.ok) {
    return {
      ok: false,
      responseError: hostForbidden(
        initialCheck.error,
        initialCheck.code ? { code: initialCheck.code } : undefined,
      ),
    };
  }

  const method = String(payload?.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return { ok: false, responseError: hostForbidden('Метод не разрешён') };
  }

  const headers = {};
  if (payload?.headers && typeof payload.headers === 'object') {
    for (const [key, value] of Object.entries(payload.headers).slice(0, 30)) {
      if (typeof value !== 'string' || value.length > 2000) continue;
      if (/^(?:cookie|host|origin|content-length|transfer-encoding|x-octo-referer)$/i.test(key)) {
        continue;
      }
      if (/^referer$/i.test(key) && !/^https:\/\//i.test(value.trim())) continue;
      headers[key] = value;
    }
  }
  moveRefererToMarker(headers);

  const parsedBody = pageNetwork.parseRequestBody(payload?.body);
  if (!parsedBody.ok) return { ok: false, responseError: hostForbidden(parsedBody.error) };
  const body = parsedBody.body;

  const redirectMode = payload?.redirect === 'manual' ? 'manual' : 'follow';
  const timeoutMs = Math.min(
    maxTimeoutMs,
    Math.max(1000, Number(payload?.timeoutMs) || defaultTimeoutMs),
  );
  const controller = externalController || new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const { response, finalUrl } = await fetchWithSafeRedirects(
      (nextUrl, init) => getNetworkSession().fetch(nextUrl, init),
      url.toString(),
      {
        method,
        headers,
        body: method !== 'GET' && method !== 'HEAD' ? body : undefined,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirectMode,
        maxHops: 5,
        allowLocal,
        isUrlAllowed: (candidate) => {
          const check = validateOutboundUrl(candidate, candidate.href !== url.href);
          if (!check.ok) {
            throw Object.assign(
              new Error(check.error),
              check.code ? { code: check.code } : undefined,
            );
          }
          return true;
        },
      },
    );

    const responseHeaders = {};
    response.headers.forEach((value, key) => {
      if (/^set-cookie2?$/i.test(key)) return;
      responseHeaders[key] = value;
    });
    const mimeType = String(response.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    return {
      ok: true,
      method,
      response,
      finalUrl: finalUrl.toString(),
      responseHeaders,
      mimeType,
      controller,
      timer,
    };
  } catch (err) {
    clearTimeout(timer);
    if (err?.code === 'HOST_DENIED') {
      return {
        ok: false,
        responseError: hostForbidden(err.message || 'Хост не разрешён', { code: 'HOST_DENIED' }),
      };
    }
    const isTimeout =
      err?.name === 'AbortError' || controller.signal?.reason?.message === 'timeout';
    return {
      ok: false,
      responseError: hostForbidden(`Сеть: ${isTimeout ? 'таймаут' : err.message}`, {
        ...(isTimeout ? { code: 'TIMEOUT' } : {}),
      }),
    };
  }
}

async function handleNetwork(entry, payload) {
  const responseType = ['text', 'json', 'bytes', 'base64'].includes(payload?.responseType)
    ? payload.responseType
    : 'text';
  const opened = await openOutboundResponse(entry, payload, {
    defaultTimeoutMs: 15_000,
    maxTimeoutMs: 60_000,
  });
  if (!opened.ok) return opened.responseError;

  const { method, response, finalUrl, responseHeaders, mimeType, timer } = opened;
  try {
    const maxRespMb = Math.round(LIMITS.networkResponseBytes / 1024 / 1024);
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
            return hostForbidden(`Ответ больше ${maxRespMb} МБ`);
          }
          chunks.push(Buffer.from(value));
        }
      } else {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > LIMITS.networkResponseBytes) {
          return hostForbidden(`Ответ больше ${maxRespMb} МБ`);
        }
        total += buffer.length;
        chunks.push(buffer);
      }
    }

    const rawBuffer = chunks.length ? Buffer.concat(chunks, total) : Buffer.alloc(0);
    const out = {
      ok: response.ok,
      status: response.status,
      statusText: String(response.statusText || ''),
      url: finalUrl,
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
    const isTimeout = err?.name === 'AbortError';
    return hostForbidden(`Сеть: ${isTimeout ? 'таймаут' : err.message}`, {
      ...(isTimeout ? { code: 'TIMEOUT' } : {}),
    });
  } finally {
    clearTimeout(timer);
  }
}

function emitSseEvent(entry, streamId, rawBlock) {
  if (!rawBlock) return;
  let event = 'message';
  let id = '';
  const dataLines = [];
  for (const line of rawBlock.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon >= 0 ? line.slice(0, colon) : line;
    const val = colon >= 0 ? line.slice(colon + 1).replace(/^ /, '') : '';
    if (field === 'event') event = val || 'message';
    else if (field === 'data') dataLines.push(val);
    else if (field === 'id' && !val.includes('\0')) id = val;
  }
  if (!dataLines.length && event === 'message' && !id) return;
  send(entry, 'net-stream-chunk', {
    streamId,
    chunk: { event, data: dataLines.join('\n'), ...(id ? { id } : {}) },
  });
}

async function handleNetworkStream(entry, payload) {
  if (!hasPermission(entry, 'network')) {
    return permissionDenied('network');
  }
  if (entry.activeStreams.size >= 6) {
    return hostForbidden('Максимум 6 одновременных потоков на плагин');
  }
  const mode = ['text', 'bytes', 'lines', 'sse'].includes(payload?.mode) ? payload.mode : 'text';
  const controller = new AbortController();
  const streamId = `st-${crypto.randomUUID()}`;
  const streamState = { controller, aborted: false };
  entry.activeStreams.set(streamId, streamState);

  let opened;
  try {
    opened = await openOutboundResponse(entry, payload, {
      defaultTimeoutMs: 60_000,
      maxTimeoutMs: 300_000,
      externalController: controller,
    });
  } catch (err) {
    entry.activeStreams.delete(streamId);
    return hostForbidden(`Сеть: ${err?.message || 'ошибка потока'}`);
  }
  if (!opened.ok) {
    entry.activeStreams.delete(streamId);
    return opened.responseError;
  }

  const { method, response, finalUrl, responseHeaders, mimeType, timer } = opened;
  const meta = {
    streamId,
    ok: response.ok,
    status: response.status,
    statusText: String(response.statusText || ''),
    url: finalUrl,
    mimeType,
    headers: responseHeaders,
  };

  const pump = async () => {
    let total = 0;
    let streamError = '';
    try {
      if (method !== 'HEAD' && response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const decoder = mode === 'bytes' ? null : new TextDecoder('utf-8');
        let lineBuf = '';
        let sseBuf = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!entry.active || streamState.aborted) {
            await reader.cancel().catch(() => {});
            break;
          }
          total += value.length;
          if (total > LIMITS.networkResponseBytes) {
            streamError = `Поток больше ${Math.round(LIMITS.networkResponseBytes / 1024 / 1024)} МБ`;
            await reader.cancel().catch(() => {});
            break;
          }
          if (mode === 'bytes') {
            send(entry, 'net-stream-chunk', { streamId, chunk: new Uint8Array(value) });
            continue;
          }
          const text = decoder.decode(value, { stream: true });
          if (!text) continue;
          if (mode === 'text') {
            send(entry, 'net-stream-chunk', { streamId, chunk: text });
          } else if (mode === 'lines') {
            lineBuf += text;
            const parts = lineBuf.split(/\r?\n/);
            lineBuf = parts.pop() || '';
            for (const line of parts) {
              send(entry, 'net-stream-chunk', { streamId, chunk: line });
            }
          } else if (mode === 'sse') {
            sseBuf += text;
            const blocks = sseBuf.split(/\r?\n\r?\n/);
            sseBuf = blocks.pop() || '';
            for (const block of blocks) {
              emitSseEvent(entry, streamId, block);
            }
          }
        }

        if (decoder && !streamError && !streamState.aborted && entry.active) {
          const tail = decoder.decode();
          if (mode === 'text' && tail) {
            send(entry, 'net-stream-chunk', { streamId, chunk: tail });
          } else if (mode === 'lines') {
            const rem = lineBuf + tail;
            if (rem) send(entry, 'net-stream-chunk', { streamId, chunk: rem });
          } else if (mode === 'sse') {
            const rem = sseBuf + tail;
            if (rem.trim()) emitSseEvent(entry, streamId, rem);
          }
        }
      }
    } catch (err) {
      if (!streamState.aborted) {
        const isTimeout =
          err?.name === 'AbortError' || controller.signal?.reason?.message === 'timeout';
        streamError = isTimeout ? 'таймаут потока' : err?.message || 'ошибка потока';
      }
    } finally {
      clearTimeout(timer);
      entry.activeStreams.delete(streamId);
      send(entry, 'net-stream-end', {
        streamId,
        ...meta,
        size: total,
        aborted: streamState.aborted,
        ...(streamError ? { error: streamError } : {}),
      });
    }
  };

  setImmediate(() => {
    pump().catch(() => {});
  });
  return { ok: true, result: meta };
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

function buildAppStateSnapshot() {
  const wc = resolveTargetWebContents('active');
  const language = i18n.currentLanguage();
  const tabs = getTabsModule();
  const tabState = tabs?.getPublicState?.();
  return {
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
    activeTabId: tabState?.activeId || 'feed',
    tabsCount: Array.isArray(tabState?.items) ? tabState.items.length : 0,
    lowSpecMode: Boolean(ctx.lowSpecMode),
    channel: updates.detectBuildChannel(),
    updateChannel: updates.getUpdateChannel(),
  };
}

function scheduleAlarm(entry, alarm) {
  if (alarm.timer) clearTimeout(alarm.timer);
  const delay = Math.max(100, alarm.nextAt - Date.now());
  alarm.timer = setTimeout(() => {
    alarm.timer = null;
    if (!entry.active || entry.deactivating || entry.alarms.get(alarm.id) !== alarm) return;
    const firedAt = Date.now();
    const scheduledAt = alarm.nextAt;
    if (alarm.periodMs > 0) {
      alarm.nextAt = firedAt + alarm.periodMs;
      scheduleAlarm(entry, alarm);
    } else {
      entry.alarms.delete(alarm.id);
    }
    send(entry, 'alarm', { id: alarm.id, scheduledAt, firedAt });
  }, delay);
  if (typeof alarm.timer.unref === 'function') alarm.timer.unref();
}

function closeActiveSockets(entry) {
  if (!entry?.sockets) return;
  for (const rec of entry.sockets.values()) {
    rec.closedByHost = true;
    try {
      rec.ws.close(1000, 'plugin unloaded');
    } catch {
      /* уже закрыт */
    }
  }
  entry.sockets.clear();
}

function validateWsUrl(entry, rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || ''));
  } catch {
    return { ok: false, error: hostForbidden('Некорректный WebSocket URL') };
  }
  const allowLocal = Boolean(entry.record?.dev || process.env.OCTO_E2E === '1');
  const local = allowLocal && url.protocol === 'ws:' && isLoopbackHost(url.hostname);
  if (url.protocol !== 'wss:' && !local) {
    return {
      ok: false,
      error: hostForbidden('Разрешён только wss:// (ws:// — только в dev-режиме)'),
    };
  }
  const allowedHosts = entry.record?.networkHosts?.length
    ? entry.record.networkHosts
    : entry.manifest?.networkHosts || [];
  if (allowedHosts.length) {
    if (!hostAllowed(url.hostname, allowedHosts, allowLocal)) {
      return {
        ok: false,
        error: hostForbidden(`Хост «${url.hostname}» не входит в networkHosts плагина`),
      };
    }
  } else if (!isAllowedNetworkHost(url.hostname, { allowDevHosts: allowLocal })) {
    return { ok: false, error: hostForbidden(`Локальный адрес «${url.hostname}» запрещён`) };
  }
  return { ok: true, url };
}

async function handleWsConnect(entry, payload) {
  if (!hasPermission(entry, 'network')) return permissionDenied('network');
  if (entry.sockets.size >= 4) {
    return hostForbidden('Максимум 4 активных WebSocket на плагин');
  }
  const rl = rateLimitError(
    entry,
    'networkCalls',
    400,
    60_000,
    'Слишком много сетевых подключений',
  );
  if (rl) return rl;
  const check = validateWsUrl(entry, payload?.url);
  if (!check.ok) return check.error;

  const allowLocal = Boolean(entry.record?.dev || process.env.OCTO_E2E === '1');
  const ipCheck = await assertPublicHostIp(check.url.hostname, { allowLocal });
  if (!ipCheck.ok) {
    logger.warn('plugin-ws', 'blocked private DNS target', {
      id: entry.id,
      url: logger.sanitizeUrl(check.url.href),
    });
    return hostForbidden(ipCheck.error || 'Подключение к локальному адресу запрещено');
  }
  if (!entry.active) return hostForbidden('Плагин выгружен');
  if (entry.sockets.size >= 4) {
    return hostForbidden('Максимум 4 активных WebSocket на плагин');
  }

  const WsCtor = globalThis.WebSocket;
  if (typeof WsCtor !== 'function') {
    return hostForbidden('WebSocket недоступен в среде выполнения');
  }

  const wsId = crypto.randomUUID();
  const rawProtos = payload?.protocols;
  const protoList = Array.isArray(rawProtos)
    ? rawProtos
    : typeof rawProtos === 'string' && rawProtos.trim()
      ? [rawProtos]
      : [];
  const protocols = protoList.length
    ? protoList
        .slice(0, 6)
        .map((p) => String(p || '').trim())
        .filter(Boolean)
    : undefined;
  const timeoutMs = Math.max(2000, Math.min(30_000, Number(payload?.timeoutMs) || 15_000));

  return new Promise((resolve) => {
    let settled = false;
    let ws;
    try {
      ws =
        protocols && protocols.length
          ? new WsCtor(check.url.href, protocols)
          : new WsCtor(check.url.href);
      ws.binaryType = 'arraybuffer';
    } catch (err) {
      resolve(hostForbidden(err?.message || 'Не удалось создать WebSocket'));
      return;
    }

    const rec = { wsId, ws, closedByHost: false };
    entry.sockets.set(wsId, rec);

    const openTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      entry.sockets.delete(wsId);
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve(hostForbidden('Таймаут подключения WebSocket'));
    }, timeoutMs);
    if (typeof openTimer.unref === 'function') openTimer.unref();

    ws.addEventListener('open', () => {
      if (settled) return;
      settled = true;
      clearTimeout(openTimer);
      if (!entry.active) {
        entry.sockets.delete(wsId);
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        resolve(hostForbidden('Плагин выгружен'));
        return;
      }
      logger.info('plugin-ws', 'connected', {
        id: entry.id,
        wsId,
        url: logger.sanitizeUrl(check.url.href),
      });
      resolve({ ok: true, result: { wsId, protocol: ws.protocol || '' } });
    });

    ws.addEventListener('message', (event) => {
      if (!entry.active || rec.closedByHost) return;
      if (rateLimited(entry, 'wsRecvCalls', 3000, 10_000)) return;
      const raw = event?.data;
      if (raw instanceof ArrayBuffer) {
        if (raw.byteLength > 1024 * 1024) return;
        send(entry, 'ws-message', { wsId, data: new Uint8Array(raw), binary: true });
      } else if (typeof raw === 'string') {
        if (Buffer.byteLength(raw, 'utf8') > 1024 * 1024) return;
        send(entry, 'ws-message', { wsId, data: raw, binary: false });
      }
    });

    ws.addEventListener('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(openTimer);
        entry.sockets.delete(wsId);
        resolve(hostForbidden('Ошибка подключения WebSocket'));
        return;
      }
      if (entry.active && !rec.closedByHost) {
        send(entry, 'ws-error', { wsId, error: 'Ошибка соединения WebSocket' });
      }
    });

    ws.addEventListener('close', (event) => {
      clearTimeout(openTimer);
      entry.sockets.delete(wsId);
      if (!settled) {
        settled = true;
        resolve(hostForbidden(event?.reason || `Соединение закрыто (${event?.code || 1006})`));
        return;
      }
      if (entry.active && !rec.closedByHost) {
        send(entry, 'ws-close', {
          wsId,
          code: Number(event?.code) || 1000,
          reason: String(event?.reason || ''),
          wasClean: Boolean(event?.wasClean),
        });
      }
    });
  });
}

async function handleAiStream(entry, payload) {
  if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
  if (entry.activeAiStreams.size >= 6) {
    return hostForbidden('Максимум 6 одновременных потоков на плагин');
  }
  const rl = rateLimitError(entry, 'aiCalls', 20, 60_000, 'Слишком много запросов к ИИ Окти');
  if (rl) return rl;

  const streamId = crypto.randomUUID();
  const controller = new AbortController();
  const streamState = { controller, aborted: false };
  entry.activeAiStreams.set(streamId, streamState);

  let streamPromise;
  try {
    const aiAgent = require('../ai-agent');
    streamPromise = aiAgent.streamForPlugin(
      payload || {},
      (delta) => {
        if (entry.active && !streamState.aborted && delta) {
          send(entry, 'ai-stream-delta', { streamId, delta: String(delta) });
        }
      },
      { signal: controller.signal },
    );
  } catch (err) {
    entry.activeAiStreams.delete(streamId);
    return hostForbidden(err?.message || 'Ошибка потока ИИ');
  }

  Promise.resolve(streamPromise)
    .then((res) => {
      entry.activeAiStreams.delete(streamId);
      if (!entry.active) return;
      if (res && res.ok) {
        send(entry, 'ai-stream-end', {
          streamId,
          ok: true,
          text: String(res.text || ''),
          provider: res.provider || '',
          model: res.model || '',
          aborted: streamState.aborted,
        });
      } else {
        send(entry, 'ai-stream-end', {
          streamId,
          ok: false,
          aborted: streamState.aborted,
          error: streamState.aborted ? '' : String(res?.error || 'Ошибка потока ИИ'),
        });
      }
    })
    .catch((err) => {
      entry.activeAiStreams.delete(streamId);
      if (entry.active) {
        send(entry, 'ai-stream-end', {
          streamId,
          ok: false,
          aborted: streamState.aborted,
          error: streamState.aborted ? '' : String(err?.message || 'Ошибка потока ИИ'),
        });
      }
    });

  return { ok: true, result: { streamId } };
}

function queryOmnibox(rawQuery) {
  const q = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (!q) return Promise.resolve([]);
  const firstToken = q.split(/\s+/)[0].toLowerCase();
  const tasks = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active || !entry.omniboxProviders?.size) continue;
    for (const prov of entry.omniboxProviders.values()) {
      if (prov.prefix && firstToken !== prov.prefix.toLowerCase()) continue;
      const cleanQuery = prov.prefix ? q.slice(firstToken.length).trim() : q;
      const reqId = `omni-${crypto.randomUUID()}`;
      tasks.push(
        new Promise((resolve) => {
          const timer = setTimeout(() => {
            if (!pendingOmniboxQueries.has(reqId)) return;
            pendingOmniboxQueries.delete(reqId);
            resolve([]);
          }, 1200);
          if (typeof timer.unref === 'function') timer.unref();
          pendingOmniboxQueries.set(reqId, {
            entry,
            pluginId: entry.id,
            providerId: prov.id,
            pluginName: entry.manifest.name,
            timer,
            resolve,
          });
          send(entry, 'omnibox-query', {
            reqId,
            providerId: prov.id,
            query: cleanQuery,
            rawQuery: q,
          });
        }),
      );
    }
  }
  if (!tasks.length) return Promise.resolve([]);
  return Promise.all(tasks).then((groups) => groups.flat().slice(0, 24));
}

function selectOmnibox(pluginId, providerId, itemId, meta = {}) {
  const entry = hostWindows.get(pluginId);
  if (!entry || !entry.active || !entry.omniboxProviders?.has(providerId)) return false;
  send(entry, 'omnibox-select', {
    providerId,
    itemId: String(itemId || ''),
    inTab: Boolean(meta?.inTab),
  });
  return true;
}

function getSeekMarkers() {
  const out = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active || !hasPermission(entry, 'playback') || !entry.seekMarkers?.length) continue;
    for (const marker of entry.seekMarkers) out.push({ ...marker });
  }
  return out;
}

function flushDeepLinks(entry) {
  if (!entry || !entry.active) return;
  const queue = pendingDeepLinks.get(entry.id);
  if (!queue || !queue.length) return;
  pendingDeepLinks.delete(entry.id);
  const cutoff = Date.now() - 30_000;
  for (const item of queue) {
    if (item.queuedAt < cutoff) continue;
    send(entry, 'deep-link', item.payload);
  }
}

function dispatchDeepLink(parsed) {
  if (!parsed || !parsed.pluginId) return false;
  const payload = {
    path: parsed.path || '/',
    query: parsed.query || {},
    hash: parsed.hash || '',
    url: parsed.rawUrl || '',
  };
  const entry = hostWindows.get(parsed.pluginId);
  if (entry && entry.active && entry.ready) {
    send(entry, 'deep-link', payload);
    return true;
  }
  const hasKnownRecord = Boolean(entry) || Boolean(state.get(parsed.pluginId));
  if (!hasKnownRecord) return false;
  const q = pendingDeepLinks.get(parsed.pluginId) || [];
  q.push({ queuedAt: Date.now(), payload });
  if (q.length > 8) q.shift();
  pendingDeepLinks.set(parsed.pluginId, q);
  return true;
}

function readLocaleJsonFile(rootReal, code) {
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(String(code || ''))) return null;
  const candidate = path.join(rootReal, 'locales', `${code}.json`);
  try {
    const realFile = fs.realpathSync(candidate);
    const rel = path.relative(rootReal, realFile);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    const stat = fs.statSync(realFile);
    if (!stat.isFile() || stat.size > 256 * 1024) return null;
    const parsed = JSON.parse(fs.readFileSync(realFile, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function loadPluginLocaleBundle(entry, rawLang) {
  const lang = String(rawLang || i18n.currentLanguage() || 'ru');
  const info = findAppLanguage(lang);
  const resolved = info?.id || lang || 'ru';
  const base = resolved.split('-')[0];
  const root = entry?.record?.devDir || (entry?.id ? state.pluginDir(entry.id) : '');
  const messages = {};
  if (!root) return { locale: resolved, dir: info?.dir || 'ltr', messages };
  let rootReal = '';
  try {
    rootReal = fs.realpathSync(root);
  } catch {
    return { locale: resolved, dir: info?.dir || 'ltr', messages };
  }
  const order = ['en'];
  if (base !== 'en') {
    if (base !== 'ru') order.push('ru');
    if (!order.includes(base)) order.push(base);
  }
  if (!order.includes(resolved)) order.push(resolved);
  for (const code of order) {
    const dict = readLocaleJsonFile(rootReal, code);
    if (!dict) continue;
    for (const [k, v] of Object.entries(dict)) {
      if (typeof v !== 'string') continue;
      const key = String(k).slice(0, 128);
      if (!key) continue;
      if (
        !Object.prototype.hasOwnProperty.call(messages, key) &&
        Object.keys(messages).length >= 1000
      ) {
        break;
      }
      messages[key] = v.slice(0, 2000);
    }
  }
  return { locale: resolved, dir: info?.dir === 'rtl' ? 'rtl' : 'ltr', messages };
}

function closeLocalServers(entry) {
  if (!entry?.localServers) return;
  for (const [serverId, rec] of entry.localServers.entries()) {
    try {
      rec.server.closeAllConnections?.();
      rec.server.close();
    } catch {
      /* уже закрыт */
    }
    entry.localServers.delete(serverId);
  }
  for (const [reqId, waiter] of pendingLocalHttp.entries()) {
    if (waiter.entry === entry) {
      clearTimeout(waiter.timer);
      pendingLocalHttp.delete(reqId);
      waiter.resolve({ status: 503, headers: {}, body: 'Plugin unloaded' });
    }
  }
}

function sanitizeResponseHeaders(rawHeaders) {
  const out = {};
  if (!rawHeaders || typeof rawHeaders !== 'object') return out;
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(rawHeaders)) {
    if (count >= 24) break;
    const key = String(rawKey || '')
      .trim()
      .toLowerCase();
    if (
      !key ||
      !/^[a-z0-9-]+$/.test(key) ||
      key === 'transfer-encoding' ||
      key === 'content-length' ||
      key === 'connection' ||
      key === 'host'
    ) {
      continue;
    }
    const val = String(rawVal ?? '')
      .replace(/[^\t\x20-\x7e]/g, '')
      .slice(0, 1024);
    out[key] = val;
    count += 1;
  }
  return out;
}

const LOCAL_HTTP_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

function readHttpRequestBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      total += chunk.length;
      if (total > limitBytes) {
        tooLarge = true;
        reject(Object.assign(new Error('Payload Too Large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function handleLocalServerListen(entry, payload) {
  if (!hasPermission(entry, 'network')) return Promise.resolve(permissionDenied('network'));
  if (entry.localServers.size >= 1) {
    return Promise.resolve(hostForbidden('Максимум 1 локальный HTTP-сервер на плагин'));
  }
  const reqTimeoutMs = Math.max(1000, Math.min(30_000, Number(payload?.timeoutMs) || 15_000));
  const rawPort = Number(payload?.port);
  const port = Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535 ? rawPort : 0;
  const serverId = crypto.randomUUID();

  return new Promise((resolve) => {
    let resolved = false;
    const server = http.createServer(async (req, res) => {
      try {
        if (!entry.active) {
          res.statusCode = 503;
          res.setHeader('x-content-type-options', 'nosniff');
          res.end('Plugin inactive');
          return;
        }
        const hostHeader = String(req.headers?.host || '').trim();
        if (hostHeader && !LOCAL_HTTP_HOST_RE.test(hostHeader)) {
          res.statusCode = 403;
          res.setHeader('x-content-type-options', 'nosniff');
          res.end('Forbidden');
          return;
        }
        if (rateLimited(entry, 'localHttpReqs', 120, 60_000)) {
          res.statusCode = 429;
          res.setHeader('x-content-type-options', 'nosniff');
          res.end('Too Many Requests');
          return;
        }
        let body = '';
        try {
          body = await readHttpRequestBody(req, 1024 * 1024);
        } catch (err) {
          res.statusCode = err?.statusCode === 413 ? 413 : 400;
          res.setHeader('x-content-type-options', 'nosniff');
          res.end(res.statusCode === 413 ? 'Payload Too Large' : 'Bad Request');
          return;
        }
        let parsedUrl;
        try {
          parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
        } catch {
          parsedUrl = new URL('/', 'http://127.0.0.1');
        }
        const query = {};
        let qCount = 0;
        for (const [k, v] of parsedUrl.searchParams.entries()) {
          if (!Object.prototype.hasOwnProperty.call(query, k)) {
            if (qCount >= 64) break;
            qCount += 1;
          }
          query[String(k).slice(0, 64)] = String(v).slice(0, 2048);
        }
        const headers = {};
        let hCount = 0;
        for (const [k, v] of Object.entries(req.headers || {})) {
          if (hCount >= 32) break;
          const val = Array.isArray(v) ? v.join(', ') : String(v ?? '');
          headers[String(k).toLowerCase().slice(0, 64)] = val.slice(0, 1024);
          hCount += 1;
        }
        const reqId = crypto.randomUUID();
        const reply = await new Promise((done) => {
          const timer = setTimeout(() => {
            pendingLocalHttp.delete(reqId);
            done({ status: 504, headers: {}, body: 'Gateway Timeout' });
          }, reqTimeoutMs);
          if (typeof timer.unref === 'function') timer.unref();
          pendingLocalHttp.set(reqId, { entry, resolve: done, timer });
          send(entry, 'local-http-request', {
            serverId,
            reqId,
            method: String(req.method || 'GET').toUpperCase(),
            path: parsedUrl.pathname.slice(0, 1024),
            url: String(req.url || '/').slice(0, 2048),
            query,
            headers,
            body,
          });
        });

        if (res.destroyed || res.writableEnded) return;
        const statusNum = Number(reply?.status);
        res.statusCode =
          Number.isInteger(statusNum) && statusNum >= 100 && statusNum <= 599 ? statusNum : 200;
        const safeHeaders = sanitizeResponseHeaders(reply?.headers);
        for (const [hk, hv] of Object.entries(safeHeaders)) {
          try {
            res.setHeader(hk, hv);
          } catch {
            /* пропускаем некорректный заголовок */
          }
        }
        res.setHeader('x-content-type-options', 'nosniff');
        const rawBody = reply?.body;
        let outBuf;
        if (rawBody instanceof Uint8Array || Buffer.isBuffer(rawBody)) {
          outBuf = Buffer.from(rawBody);
        } else {
          outBuf = Buffer.from(String(rawBody ?? ''), 'utf8');
        }
        if (outBuf.length > 4 * 1024 * 1024) {
          outBuf = outBuf.subarray(0, 4 * 1024 * 1024);
        }
        res.end(outBuf);
      } catch (err) {
        logger.warn('plugin-http', 'request handler failed', {
          id: entry.id,
          error: err?.message || String(err),
        });
        if (!res.destroyed && !res.writableEnded) {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('x-content-type-options', 'nosniff');
          }
          res.end('Internal Server Error');
        }
      }
    });

    entry.localServers.set(serverId, { server });

    server.on('error', (err) => {
      if (!resolved) {
        resolved = true;
        if (entry.localServers.get(serverId)?.server === server) {
          entry.localServers.delete(serverId);
        }
        resolve(hostForbidden(err?.message || 'Не удалось запустить локальный HTTP-сервер'));
      } else {
        logger.warn('plugin-http', 'server error', {
          id: entry.id,
          serverId,
          error: err?.message || String(err),
        });
      }
    });

    server.listen(port, '127.0.0.1', () => {
      if (resolved) return;
      if (
        !entry.active ||
        entry.deactivating ||
        entry.localServers.get(serverId)?.server !== server
      ) {
        resolved = true;
        if (entry.localServers.get(serverId)?.server === server) {
          entry.localServers.delete(serverId);
        }
        try {
          server.close();
        } catch {
          /* ignore */
        }
        resolve(hostForbidden('Плагин выгружен'));
        return;
      }
      resolved = true;
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      logger.info('plugin-http', 'listening', { id: entry.id, serverId, port: boundPort });
      resolve({
        ok: true,
        result: {
          serverId,
          host: '127.0.0.1',
          port: boundPort,
          url: `http://127.0.0.1:${boundPort}`,
        },
      });
    });
  });
}

function onLanguageChange() {
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    const bundle = loadPluginLocaleBundle(entry);
    send(entry, 'i18n-change', bundle);
    panelWindow.broadcastI18n(entry.id, bundle);
  }
}

function onChatStatusChange() {
  const payload = {
    open: Boolean(ctx.chatOpen),
    dock: ctx.chatDock || 'right',
    unread: Number(ctx.unread || 0),
    repliesCount: Array.isArray(ctx.replies) ? ctx.replies.length : 0,
  };
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'chat-status', payload);
  }
}

function getStreaksSummary() {
  const src = ctx.streaks && typeof ctx.streaks === 'object' ? ctx.streaks : {};
  return {
    count: Number(src.count || 0),
    atRiskCount: Number(src.atRiskCount || 0),
    items: Array.isArray(src.items) ? src.items.map((item) => ({ ...item })) : [],
  };
}

function onStreaksChange(snapshot) {
  const safe = snapshot || getStreaksSummary();
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'streaks-change', safe);
  }
}

function getChatSlashCommands() {
  const out = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active || !entry.chatSlashCommands?.size) continue;
    for (const cmd of entry.chatSlashCommands.values()) {
      out.push({
        pluginId: entry.id,
        pluginName: entry.manifest.name,
        id: cmd.id,
        command: cmd.command,
        title: cmd.title,
        description: cmd.description,
      });
    }
  }
  return out;
}

function invokeChatSlash(req) {
  const pluginId = String(req?.pluginId || '');
  const commandId = String(req?.commandId || '');
  const entry = hostWindows.get(pluginId);
  const cmd = entry && entry.active ? entry.chatSlashCommands?.get(commandId) : null;
  if (!entry || !cmd) {
    return Promise.resolve({ ok: false, error: 'Команда чата не найдена' });
  }
  const rpcId = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingSlashCalls.delete(rpcId);
      resolve({ ok: false, error: 'Таймаут /slash-команды плагина' });
    }, 15_000);
    if (typeof timer.unref === 'function') timer.unref();
    pendingSlashCalls.set(rpcId, { entry, resolve, timer });
    send(entry, 'chat-slash-run', {
      rpcId,
      commandId,
      command: cmd.command,
      args: String(req?.args || '').slice(0, 512),
      text: String(req?.text || '').slice(0, 4000),
    });
  });
}

function getAiTools() {
  const out = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active || !hasPermission(entry, 'ai') || !entry.aiTools?.size) continue;
    for (const tool of entry.aiTools.values()) {
      out.push({
        name: tool.fullName,
        description: `[Плагин «${tool.pluginName}»] ${tool.description}`,
        parameters: tool.parameters,
      });
    }
  }
  return out;
}

function invokeAiTool(fullName, args) {
  let targetEntry = null;
  let targetTool = null;
  for (const entry of hostWindows.values()) {
    if (!entry.active || !hasPermission(entry, 'ai') || !entry.aiTools?.size) continue;
    for (const tool of entry.aiTools.values()) {
      if (tool.fullName === fullName) {
        targetEntry = entry;
        targetTool = tool;
        break;
      }
    }
    if (targetTool) break;
  }
  if (!targetEntry || !targetTool) {
    return Promise.resolve({ ok: false, error: 'Инструмент плагина недоступен' });
  }
  const rpcId = `ai-${crypto.randomUUID()}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!pendingAiToolCalls.has(rpcId)) return;
      pendingAiToolCalls.delete(rpcId);
      resolve({ ok: false, error: 'Таймаут выполнения инструмента плагина' });
    }, 30_000);
    if (typeof timer.unref === 'function') timer.unref();
    pendingAiToolCalls.set(rpcId, { entry: targetEntry, resolve, timer });
    send(targetEntry, 'ai-tool-call', {
      rpcId,
      name: targetTool.name,
      args: args && typeof args === 'object' ? args : {},
    });
  });
}

async function handleApi(entry, method, payload) {
  if (!entry || !entry.record) return hostForbidden('Плагин не найден');
  const callLimitErr = rateLimitError(entry, 'calls', 6000, 60_000, 'Слишком много вызовов API');
  if (callLimitErr) return callLimitErr;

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

    case 'playback.status': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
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
          normalize: Boolean(ctx.player?.normalize),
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
        return permissionDenied('playback');
      }
      const rl = rateLimitError(entry, 'systemCalls', 300, 60_000, 'Слишком много вызовов API');
      if (rl) return rl;
      require('../commands').handleCommand('togglePlayback');
      return { ok: true };
    }

    case 'playback.play':
    case 'playback.pause': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const rl = rateLimitError(entry, 'systemCalls', 300, 60_000, 'Слишком много вызовов API');
      if (rl) return rl;
      const wc = await pageContents(entry, payload?.target);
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
        return permissionDenied('playback');
      }
      const wc = await pageContents(entry, payload?.target);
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
        return permissionDenied('playback');
      }
      require('../commands').handleCommand('mute');
      const wc = await pageContents(entry);
      return { ok: true, result: { muted: Boolean(wc && wc.isAudioMuted()) } };
    }

    case 'playback.seek': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const rl = rateLimitError(entry, 'systemCalls', 300, 60_000, 'Слишком много вызовов API');
      if (rl) return rl;
      const seconds = Number(payload?.seconds);
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 24 * 3600) {
        return hostForbidden('Некорректная позиция');
      }
      player.seekTo(seconds);
      return { ok: true, result: { seconds } };
    }

    case 'playback.volume': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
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
        return permissionDenied('playback');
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
        return permissionDenied('playback');
      }
      const want = Boolean(payload?.enabled);
      if (Boolean(ctx.player?.loop) !== want) {
        player.toggle('loop');
      }
      return { ok: true, result: { loop: Boolean(ctx.player?.loop) } };
    }

    case 'playback.setEqualizer': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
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
        return permissionDenied('playback');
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
        return permissionDenied('playback');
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
        return permissionDenied('playback');
      }
      player.resetPicture();
      return { ok: true };
    }

    case 'playback.setAbLoop': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const which = payload?.point === 'b' ? 'b' : 'a';
      const ok = await player.setAbPoint(which);
      return { ok: true, result: { ok, abLoop: { ...(ctx.abLoop || {}) } } };
    }

    case 'playback.clearAbLoop': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      player.clearAbLoop();
      return { ok: true };
    }

    case 'playback.stepFrame': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      player.stepFrame(Number(payload?.direction) < 0 ? -1 : 1);
      return { ok: true };
    }

    case 'playback.togglePip': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      require('../commands').handleCommand('pip');
      return { ok: true, result: { pip: Boolean(ctx.pipActive) } };
    }

    case 'playback.setNormalize': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const want = Boolean(payload?.enabled);
      if (Boolean(ctx.player?.normalize) !== want) {
        player.toggle('normalize');
      }
      return { ok: true, result: { normalize: Boolean(ctx.player?.normalize) } };
    }

    case 'playback.setMono': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const want = Boolean(payload?.enabled);
      if (Boolean(ctx.player?.mono) !== want) {
        player.toggle('mono');
      }
      return { ok: true, result: { mono: Boolean(ctx.player?.mono) } };
    }

    case 'playback.setMarkers': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const rawList = Array.isArray(payload?.markers) ? payload.markers.slice(0, 64) : [];
      const activeWc = resolveTargetWebContents('active');
      const fallbackUrl =
        typeof activeWc?.getURL === 'function' ? String(activeWc.getURL() || '') : '';
      const next = [];
      for (let i = 0; i < rawList.length; i += 1) {
        const m = rawList[i];
        if (!m || typeof m !== 'object') continue;
        const rawTime =
          m.time === undefined || m.time === null || m.time === '' ? NaN : Number(m.time);
        if (!Number.isFinite(rawTime) || rawTime < 0) continue;
        const time = Math.min(86400 * 7, Math.round(rawTime));
        const rawEnd =
          m.endTime === undefined || m.endTime === null || m.endTime === ''
            ? NaN
            : Number(m.endTime);
        const endTime =
          Number.isFinite(rawEnd) && rawEnd > time
            ? Math.min(86400 * 7, Math.round(rawEnd))
            : undefined;
        const colorRaw = typeof m.color === 'string' ? m.color.trim() : '';
        const color = /^#[0-9a-f]{3,8}$/i.test(colorRaw) ? colorRaw : '';
        const url =
          typeof m.url === 'string' && m.url.trim()
            ? m.url.trim().slice(0, 1000)
            : m.videoId
              ? ''
              : fallbackUrl;
        const videoId =
          typeof m.videoId === 'string' && m.videoId.trim() ? m.videoId.trim().slice(0, 48) : '';
        next.push({
          id: typeof m.id === 'string' && m.id.trim() ? m.id.trim().slice(0, 48) : `pm-${i}`,
          pluginId: entry.id,
          pluginName: entry.manifest.name,
          time,
          ...(endTime ? { endTime } : {}),
          label: typeof m.label === 'string' ? m.label.trim().slice(0, 120) : '',
          color,
          videoId,
          url,
        });
      }
      entry.seekMarkers = next;
      try {
        require('../library').syncSeekMarkers?.();
      } catch {
        /* library ещё не инициализирована */
      }
      return { ok: true, result: { count: next.length } };
    }

    case 'playback.clearMarkers': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      entry.seekMarkers = [];
      try {
        require('../library').syncSeekMarkers?.();
      } catch {
        /* ignore */
      }
      return { ok: true };
    }

    case 'feed.next':
    case 'feed.prev': {
      if (!hasPermission(entry, 'feed')) {
        return permissionDenied('feed');
      }
      const rl = rateLimitError(entry, 'systemCalls', 300, 60_000, 'Слишком много вызовов API');
      if (rl) return rl;
      require('../commands').handleCommand(method === 'feed.next' ? 'feedNext' : 'feedPrev');
      return { ok: true };
    }

    case 'downloads.add':
    case 'downloads.download': {
      const rl = rateLimitError(
        entry,
        'downloadCalls',
        300,
        60_000,
        'Слишком много загрузок из плагина',
      );
      if (rl) return rl;
      return downloadsBridge.startDownload(entry, payload, {
        defaultWait: method === 'downloads.download',
        hasPermissionFn: hasPermission,
        hostAllowedFn: hostAllowed,
        getNetworkSession,
      });
    }

    case 'downloads.save': {
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      const rl = rateLimitError(
        entry,
        'downloadCalls',
        300,
        60_000,
        'Слишком много сохранений файлов',
      );
      if (rl) return rl;
      return downloadsBridge.saveData(entry, payload);
    }

    case 'downloads.pickDirectory':
      return downloadsBridge.pickDirectory(entry, payload, { hasPermissionFn: hasPermission });

    case 'downloads.exists':
      return downloadsBridge.exists(entry, payload, { hasPermissionFn: hasPermission });

    case 'downloads.clearFinished':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      downloads.clearFinished();
      return { ok: true };

    case 'downloads.list':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      return { ok: true, result: downloads.list() };

    case 'downloads.get':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      return { ok: true, result: downloads.get(String(payload?.id || '')) };

    case 'downloads.wait':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      return downloadsBridge.waitDownload(payload?.id, payload?.timeoutMs);

    case 'downloads.pause':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      downloads.pause(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.resume':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      downloads.resume(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.cancel':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      downloads.cancel(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.showInFolder':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      downloads.showInFolder(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.extractAudio': {
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      const id = String(payload?.id || '');
      if (!downloads.get(id)) return hostForbidden('Загрузка не найдена');
      downloads.extractAudio(id);
      return { ok: true };
    }

    case 'library.list':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      return { ok: true, result: library.snapshot() };

    case 'library.addCurrent': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const item = await library.addCurrent({ queue: payload?.queue === true });
      if (item && typeof payload?.note === 'string' && payload.note.trim()) {
        library.setNote(item.id, payload.note);
        item.note = payload.note.slice(0, 500);
      }
      if (item && (Array.isArray(payload?.tags) || typeof payload?.tags === 'string')) {
        library.setTags(item.id, payload.tags);
        const fresh = library.getItem(item.id);
        if (fresh) item.tags = fresh.tags;
      }
      return { ok: true, result: item || null };
    }

    case 'library.add': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const item = library.addItem({
        url: payload?.url,
        author: payload?.author,
        title: payload?.title,
        time: payload?.time,
        note: payload?.note,
        tags: payload?.tags,
        queue: payload?.queue === true,
        silent: payload?.silent === true,
      });
      if (!item) return hostForbidden('Нужна корректная ссылка TikTok');
      return { ok: true, result: item };
    }

    case 'library.remove':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      library.remove(String(payload?.id || ''));
      return { ok: true };

    case 'library.setNote':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      library.setNote(String(payload?.id || ''), String(payload?.note || ''));
      return { ok: true };

    case 'library.setTags': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const id = String(payload?.id || '');
      const ok = library.setTags(id, payload?.tags);
      if (!ok) return hostForbidden('Закладка не найдена');
      const updated = library.getItem(id);
      return { ok: true, result: Array.isArray(updated?.tags) ? [...updated.tags] : [] };
    }

    case 'library.openOffline': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const item = library.getItem(String(payload?.id || ''));
      if (!item || !item.localPath || !fs.existsSync(item.localPath)) {
        return { ok: true, result: false };
      }
      const win = require('../offline-player').openBookmark(item);
      return { ok: true, result: Boolean(win) };
    }

    case 'library.toggleQueue':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      library.toggleQueue(String(payload?.id || ''));
      return { ok: true };

    case 'library.clearQueue':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      library.clearQueue();
      return { ok: true };

    case 'library.open':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      return { ok: true, result: Boolean(library.openItem(String(payload?.id || ''))) };

    case 'notes.list':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      return {
        ok: true,
        result: (ctx.creatorNotes || []).map((item) => ({ ...item, tags: [...item.tags] })),
      };

    case 'notes.get': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const author = creatorNotes.normalizeAuthor(payload?.author);
      if (!author) return { ok: true, result: null };
      const found = (ctx.creatorNotes || []).find((item) => item.author === author) || null;
      return { ok: true, result: found ? { ...found, tags: [...found.tags] } : null };
    }

    case 'notes.set': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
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
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      return { ok: true, result: Boolean(creatorNotes.remove(payload?.author)) };

    case 'history.list': {
      if (!hasPermission(entry, 'history')) return permissionDenied('history');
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
      if (!hasPermission(entry, 'history')) return permissionDenied('history');
      return { ok: true, result: Boolean(history.remove(String(payload?.id || ''))) };

    case 'history.clear':
      if (!hasPermission(entry, 'history')) return permissionDenied('history');
      history.clear();
      return { ok: true };

    case 'history.open':
      if (!hasPermission(entry, 'history')) return permissionDenied('history');
      return { ok: true, result: Boolean(history.open(String(payload?.id || ''))) };

    case 'stats.get': {
      if (!hasPermission(entry, 'history')) return permissionDenied('history');
      const s = ctx.stats || {};
      return {
        ok: true,
        result: {
          today: { ...(s.today || { minutes: 0, seconds: 0, videos: 0 }) },
          week: { ...(s.week || { minutes: 0, videos: 0 }) },
          topAuthors: Array.isArray(s.topAuthors) ? s.topAuthors.map((item) => ({ ...item })) : [],
        },
      };
    }

    case 'capture.frame': {
      if (!hasPermission(entry, 'capture')) return permissionDenied('capture');
      const rl = rateLimitError(entry, 'captureCalls', 120, 60_000, 'Слишком много снимков кадра');
      if (rl) return rl;
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      let rect;
      if (payload?.rect && typeof payload.rect === 'object') {
        const rx = Number(payload.rect.x);
        const ry = Number(payload.rect.y);
        const rw = Number(payload.rect.width);
        const rh = Number(payload.rect.height);
        if (Number.isFinite(rw) && Number.isFinite(rh) && rw > 0 && rh > 0) {
          const x = Number.isFinite(rx) ? Math.min(16384, Math.max(0, Math.round(rx))) : 0;
          const y = Number.isFinite(ry) ? Math.min(16384, Math.max(0, Math.round(ry))) : 0;
          const width = Math.min(8192, Math.max(1, Math.round(rw)));
          const height = Math.min(8192, Math.max(1, Math.round(rh)));
          rect = { x, y, width, height };
        }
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
            icon: path.join(__dirname, '../../../build/icon.png'),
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

    case 'net.fetch':
      return handleNetwork(entry, payload);

    case 'net.streamStart':
      return handleNetworkStream(entry, payload);

    case 'net.streamAbort': {
      if (!hasPermission(entry, 'network')) return permissionDenied('network');
      const streamId = String(payload?.streamId || '');
      const stream = entry.activeStreams.get(streamId);
      if (!stream) return { ok: true, result: false };
      stream.aborted = true;
      try {
        stream.controller.abort(new Error('aborted'));
      } catch {
        /* уже прерван */
      }
      return { ok: true, result: true };
    }

    case 'net.ws.connect':
      return handleWsConnect(entry, payload);

    case 'net.ws.send': {
      if (!hasPermission(entry, 'network')) return permissionDenied('network');
      const rl = rateLimitError(entry, 'wsSends', 300, 60_000, 'Слишком много сообщений WebSocket');
      if (rl) return rl;
      const wsId = String(payload?.wsId || '');
      const rec = entry.sockets.get(wsId);
      if (!rec || rec.ws.readyState !== 1) return hostForbidden('WebSocket не открыт');
      const data = payload?.data;
      if (data instanceof Uint8Array || data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        if (data.byteLength > 1024 * 1024) return hostForbidden('Сообщение WebSocket больше 1 МБ');
        rec.ws.send(data);
        return { ok: true };
      }
      const str = typeof data === 'string' ? data : JSON.stringify(data ?? '');
      if (Buffer.byteLength(str, 'utf8') > 1024 * 1024) {
        return hostForbidden('Сообщение WebSocket больше 1 МБ');
      }
      rec.ws.send(str);
      return { ok: true };
    }

    case 'net.ws.close': {
      if (!hasPermission(entry, 'network')) return permissionDenied('network');
      const wsId = String(payload?.wsId || '');
      const rec = entry.sockets.get(wsId);
      if (!rec) return { ok: true, result: false };
      entry.sockets.delete(wsId);
      try {
        const code = Number(payload?.code);
        const validCode =
          Number.isInteger(code) && (code === 1000 || (code >= 3000 && code <= 4999));
        if (validCode) {
          rec.ws.close(code, String(payload?.reason || '').slice(0, 120));
        } else {
          rec.ws.close();
        }
      } catch {
        /* ignore */
      }
      return { ok: true, result: true };
    }

    case 'omnibox.register': {
      const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('omnibox.register: некорректный id');
      if (!entry.omniboxProviders.has(id) && entry.omniboxProviders.size >= 4) {
        return hostForbidden('Максимум 4 провайдера омнибокса на плагин');
      }
      const prefixRaw = typeof payload?.prefix === 'string' ? payload.prefix.trim() : '';
      if (prefixRaw && !/^[a-z0-9._-]{1,16}$/i.test(prefixRaw)) {
        return hostForbidden('omnibox.register: некорректный prefix');
      }
      entry.omniboxProviders.set(id, {
        id,
        prefix: prefixRaw,
        title:
          typeof payload?.title === 'string'
            ? payload.title.trim().slice(0, 60)
            : entry.manifest.name,
        placeholder:
          typeof payload?.placeholder === 'string' ? payload.placeholder.trim().slice(0, 80) : '',
      });
      notifyChange();
      return { ok: true };
    }

    case 'omnibox.unregister':
      entry.omniboxProviders.delete(String(payload?.id || ''));
      notifyChange();
      return { ok: true };

    case 'services.provide': {
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      if (!/^[a-z][a-z0-9._:-]{1,63}$/i.test(name)) {
        return hostForbidden('services.provide: некорректное имя сервиса');
      }
      if (!entry.services.has(name) && entry.services.size >= 16) {
        return hostForbidden('Максимум 16 сервисов на один плагин');
      }
      const existingOwner = serviceRegistry.get(name);
      if (existingOwner && existingOwner.pluginId !== entry.id) {
        return hostForbidden(`Сервис «${name}» уже занят другим плагином`);
      }
      entry.services.add(name);
      serviceRegistry.set(name, { pluginId: entry.id, pluginName: entry.manifest.name });
      return { ok: true, result: name };
    }

    case 'services.revoke': {
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      entry.services.delete(name);
      if (serviceRegistry.get(name)?.pluginId === entry.id) serviceRegistry.delete(name);
      return { ok: true };
    }

    case 'services.list':
      return {
        ok: true,
        result: [...serviceRegistry.entries()].map(([name, info]) => ({
          name,
          pluginId: info.pluginId,
          pluginName: info.pluginName,
        })),
      };

    case 'services.has':
      return { ok: true, result: serviceRegistry.has(String(payload?.name || '').trim()) };

    case 'services.call': {
      const rl = rateLimitError(
        entry,
        'serviceCalls',
        300,
        60_000,
        'Слишком много вызовов сервисов',
      );
      if (rl) return rl;
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      const owner = serviceRegistry.get(name);
      const providerEntry = owner ? hostWindows.get(owner.pluginId) : null;
      if (!owner || !providerEntry || !providerEntry.active) {
        return hostForbidden(`Сервис «${name}» не найден`);
      }
      let argJson = 'null';
      try {
        argJson = JSON.stringify(payload?.args ?? null) || 'null';
      } catch {
        return hostForbidden('services.call: аргументы не сериализуются в JSON');
      }
      if (argJson.length > 2 * 1024 * 1024) {
        return hostForbidden('services.call: аргументы больше 2 МБ');
      }
      const timeoutMs = Math.max(1000, Math.min(30_000, Number(payload?.timeoutMs) || 10_000));
      const rpcId = `svc-${crypto.randomUUID()}`;
      try {
        const result = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            if (!pendingServiceCalls.has(rpcId)) return;
            pendingServiceCalls.delete(rpcId);
            reject(new Error(`services.call(${name}): таймаут`));
          }, timeoutMs);
          if (typeof timer.unref === 'function') timer.unref();
          pendingServiceCalls.set(rpcId, {
            callerId: entry.id,
            providerEntry,
            timer,
            resolve,
            reject,
          });
          send(providerEntry, 'service-call', {
            rpcId,
            name,
            args: JSON.parse(argJson),
            callerId: entry.id,
          });
        });
        return { ok: true, result };
      } catch (err) {
        return hostForbidden(err?.message || `Ошибка сервиса «${name}»`);
      }
    }

    case 'bus.emit': {
      const rl = rateLimitError(entry, 'busCalls', 300, 60_000, 'Слишком много событий шины');
      if (rl) return rl;
      const topic = typeof payload?.topic === 'string' ? payload.topic.trim() : '';
      if (!/^[a-z][a-z0-9._:-]{1,63}$/i.test(topic)) {
        return hostForbidden('bus.emit: некорректный topic');
      }
      let dataJson = 'null';
      try {
        dataJson = JSON.stringify(payload?.data ?? null) || 'null';
      } catch {
        return hostForbidden('bus.emit: данные не сериализуются в JSON');
      }
      if (dataJson.length > 512 * 1024) {
        return hostForbidden('bus.emit: данные больше 512 КБ');
      }
      const safeData = JSON.parse(dataJson);
      for (const peer of hostWindows.values()) {
        if (!peer.active || peer.id === entry.id) continue;
        send(peer, 'bus-event', { topic, data: safeData, from: entry.id });
      }
      return { ok: true };
    }

    case 'net.localServer.listen':
      return handleLocalServerListen(entry, payload);

    case 'net.localServer.close': {
      const serverId = String(payload?.serverId || '');
      const rec = entry.localServers.get(serverId);
      if (!rec) return { ok: true, result: false };
      entry.localServers.delete(serverId);
      try {
        rec.server.closeAllConnections?.();
        rec.server.close();
      } catch {
        /* уже закрыт */
      }
      return { ok: true, result: true };
    }

    case 'chat.getStatus':
      return {
        ok: true,
        result: {
          open: Boolean(ctx.chatOpen),
          dock: ctx.chatDock || 'right',
          unread: Number(ctx.unread || 0),
          repliesCount: Array.isArray(ctx.replies) ? ctx.replies.length : 0,
        },
      };

    case 'chat.open': {
      if (!hasPermission(entry, 'navigation')) return permissionDenied('navigation');
      const rawUrl = typeof payload?.url === 'string' ? payload.url.trim() : '';
      let targetUrl = undefined;
      if (rawUrl) {
        targetUrl = normalizeTikTokUrl(rawUrl);
        if (!targetUrl) return hostForbidden('Разрешены только ссылки tiktok.com');
      }
      return { ok: true, result: Boolean(require('../chat').open(targetUrl)) };
    }

    case 'chat.close': {
      if (!hasPermission(entry, 'navigation')) return permissionDenied('navigation');
      require('../chat').close();
      return { ok: true, result: true };
    }

    case 'chat.toggle': {
      if (!hasPermission(entry, 'navigation')) return permissionDenied('navigation');
      const rawUrl = typeof payload?.url === 'string' ? payload.url.trim() : '';
      let targetUrl = undefined;
      if (rawUrl) {
        targetUrl = normalizeTikTokUrl(rawUrl);
        if (!targetUrl) return hostForbidden('Разрешены только ссылки tiktok.com');
      }
      require('../chat').toggle(targetUrl);
      return { ok: true, result: Boolean(ctx.chatOpen) };
    }

    case 'chat.insertText': {
      if (!hasPermission(entry, 'page:script')) return permissionDenied('page:script');
      const text = typeof payload?.text === 'string' ? payload.text : String(payload?.text ?? '');
      if (!text) return hostForbidden('chat.insertText: пустой текст');
      const ok = await require('../replies').insertText(text);
      return { ok: true, result: Boolean(ok) };
    }

    case 'chat.replies.list': {
      const replies = require('../replies');
      return {
        ok: true,
        result: (Array.isArray(ctx.replies) ? ctx.replies : []).map((raw) =>
          replies.parseReplyTemplate(raw),
        ),
      };
    }

    case 'chat.slash.register': {
      const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('chat.slash.register: некорректный id');
      const command =
        typeof payload?.command === 'string' ? payload.command.trim().replace(/^\/+/, '') : '';
      if (!/^[a-z0-9а-яё._-]{1,32}$/iu.test(command)) {
        return hostForbidden('chat.slash.register: некорректное имя /команды');
      }
      if (!entry.chatSlashCommands.has(id) && entry.chatSlashCommands.size >= 8) {
        return hostForbidden('Максимум 8 /slash-команд на плагин');
      }
      const title =
        typeof payload?.title === 'string' && payload.title.trim()
          ? payload.title.trim().slice(0, 64)
          : `/${command}`;
      const description =
        typeof payload?.description === 'string' ? payload.description.trim().slice(0, 120) : '';
      entry.chatSlashCommands.set(id, {
        id,
        command: command.toLowerCase(),
        title,
        description,
      });
      require('../replies')
        .applyAll()
        .catch(() => {});
      return { ok: true, result: `/${command.toLowerCase()}` };
    }

    case 'chat.slash.unregister': {
      const id = String(payload?.id || '').trim();
      const deleted = entry.chatSlashCommands.delete(id);
      if (deleted) {
        require('../replies')
          .applyAll()
          .catch(() => {});
      }
      return { ok: true, result: deleted };
    }

    case 'streaks.get':
      return { ok: true, result: getStreaksSummary() };

    case 'ai.status': {
      if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
      return { ok: true, result: require('../ai-agent').getPluginAiStatus() };
    }

    case 'ai.complete': {
      if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
      const rl = rateLimitError(entry, 'aiCalls', 20, 60_000, 'Слишком много запросов к ИИ Окти');
      if (rl) return rl;
      const res = await require('../ai-agent').completeForPlugin(payload || {});
      if (!res || res.ok !== true) {
        return hostForbidden(res?.error || 'Запрос к ИИ не выполнен');
      }
      return { ok: true, result: res };
    }

    case 'ai.registerTool': {
      if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      if (!/^[a-zA-Z0-9_-]{1,32}$/.test(name)) {
        return hostForbidden('ai.registerTool: некорректное имя инструмента');
      }
      const description =
        typeof payload?.description === 'string' ? payload.description.trim().slice(0, 300) : '';
      if (!description) return hostForbidden('ai.registerTool: нужно описание инструмента');
      if (!entry.aiTools.has(name) && entry.aiTools.size >= 8) {
        return hostForbidden('Максимум 8 ИИ-инструментов на один плагин');
      }
      let parameters = { type: 'object', properties: {} };
      if (payload?.parameters !== undefined) {
        if (
          !payload.parameters ||
          typeof payload.parameters !== 'object' ||
          Array.isArray(payload.parameters)
        ) {
          return hostForbidden('ai.registerTool: parameters должен быть JSON Schema объектом');
        }
        let paramJson = '';
        try {
          paramJson = JSON.stringify(payload.parameters);
        } catch {
          return hostForbidden('ai.registerTool: parameters не сериализуется в JSON');
        }
        if (paramJson.length > 8192) {
          return hostForbidden('ai.registerTool: parameters больше 8 КБ');
        }
        parameters = JSON.parse(paramJson);
      }
      const shortHash = crypto.createHash('sha1').update(entry.id).digest('hex').slice(0, 6);
      const slug = entry.id.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 14);
      const fullName = `plugin__${slug}_${shortHash}__${name}`;
      entry.aiTools.set(name, {
        name,
        fullName,
        pluginId: entry.id,
        pluginName: entry.manifest.name,
        description,
        parameters,
      });
      return { ok: true, result: fullName };
    }

    case 'ai.unregisterTool': {
      if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
      entry.aiTools.delete(String(payload?.name || ''));
      return { ok: true };
    }

    case 'ai.streamStart':
      return handleAiStream(entry, payload);

    case 'ai.streamAbort': {
      if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
      const streamId = String(payload?.streamId || '');
      const st = entry.activeAiStreams.get(streamId);
      if (!st) return { ok: true, result: false };
      st.aborted = true;
      try {
        st.controller.abort(new Error('aborted'));
      } catch {
        /* ignore */
      }
      return { ok: true, result: true };
    }

    case 'openExternal': {
      if (!hasPermission(entry, 'links')) {
        return permissionDenied('links');
      }
      const rl = rateLimitError(entry, 'systemCalls', 30, 60_000, 'Слишком много внешних ссылок');
      if (rl) return rl;
      const raw = typeof payload?.url === 'string' ? payload.url.trim() : '';
      if (!raw || raw.length > 2048 || /[\u0000-\u001f\u007f]/.test(raw)) {
        return hostForbidden('Разрешены только https-ссылки');
      }
      let parsed;
      try {
        parsed = new URL(raw);
      } catch {
        return hostForbidden('Разрешены только https-ссылки');
      }
      if (parsed.protocol !== 'https:') return hostForbidden('Разрешены только https-ссылки');
      openExternal(parsed.toString());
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

    case 'updates.getInfo': {
      if (!onGetUpdateInfo) return { ok: true, result: null };
      return { ok: true, result: onGetUpdateInfo(entry.id) };
    }

    case 'updates.check': {
      const rl = rateLimitError(
        entry,
        'systemCalls',
        6,
        60_000,
        'Слишком частая проверка обновлений',
      );
      if (rl) return rl;
      if (!onCheckUpdate) return hostForbidden('Проверка обновлений недоступна');
      const res = await onCheckUpdate(entry.id);
      if (!res || !res.ok) return hostForbidden(res?.error || 'Не удалось проверить обновления');
      return {
        ok: true,
        result: {
          ok: true,
          available: Boolean(res.update),
          update: res.update || null,
        },
      };
    }

    case 'updates.propose': {
      const rl = rateLimitError(
        entry,
        'systemCalls',
        3,
        60_000,
        'Слишком много предложений обновления',
      );
      if (rl) return rl;
      if (!onProposeUpdate) return hostForbidden('Обновления недоступны');
      const res = await onProposeUpdate(entry.id, payload);
      if (!res || !res.ok) return hostForbidden(res?.error || 'Не удалось предложить обновление');
      return res;
    }

    case 'permissions.request': {
      const rl = rateLimitError(
        entry,
        'systemCalls',
        10,
        60_000,
        'Слишком много запросов разрешений',
      );
      if (rl) return rl;
      if (!onRequestPermission) return hostForbidden('Запрос разрешений недоступен');
      return onRequestPermission(
        entry.id,
        String(payload?.permission || ''),
        typeof payload?.reason === 'string' ? payload.reason : '',
      );
    }

    case 'files.readText':
    case 'files.readJson':
    case 'files.readBytes':
    case 'files.readRange':
    case 'files.writeText':
    case 'files.writeJson':
    case 'files.writeBytes':
    case 'files.append':
    case 'files.exists':
    case 'files.stat':
    case 'files.list':
    case 'files.mkdir':
    case 'files.move':
    case 'files.copy':
    case 'files.remove':
    case 'files.clear':
    case 'files.usage':
    case 'files.jsonl.append':
    case 'files.jsonl.query':
    case 'files.jsonl.count':
    case 'files.jsonl.compact': {
      if (!hasPermission(entry, 'files')) {
        return permissionDenied('files');
      }
      const rl = rateLimitError(
        entry,
        'fileCalls',
        LIMITS.filesRateLimitPerMin,
        60_000,
        'Слишком много файловых операций плагина',
      );
      if (rl) return rl;
      const fnMap = {
        'files.readText': filesBridge.readText,
        'files.readJson': filesBridge.readJson,
        'files.readBytes': filesBridge.readBytes,
        'files.readRange': filesBridge.readRange,
        'files.writeText': filesBridge.writeText,
        'files.writeJson': filesBridge.writeJson,
        'files.writeBytes': filesBridge.writeBytes,
        'files.append': filesBridge.append,
        'files.exists': filesBridge.exists,
        'files.stat': filesBridge.stat,
        'files.list': filesBridge.list,
        'files.mkdir': filesBridge.mkdir,
        'files.move': filesBridge.move,
        'files.copy': filesBridge.copy,
        'files.remove': filesBridge.remove,
        'files.clear': filesBridge.clear,
        'files.usage': filesBridge.usage,
        'files.jsonl.append': filesBridge.jsonlAppend,
        'files.jsonl.query': filesBridge.jsonlQuery,
        'files.jsonl.count': filesBridge.jsonlCount,
        'files.jsonl.compact': filesBridge.jsonlCompact,
      };
      return fnMap[method](entry.id, payload);
    }

    case 'files.pickOpen':
    case 'files.pickSave':
    case 'files.reveal': {
      if (!hasPermission(entry, 'files')) {
        return permissionDenied('files');
      }
      const rl = rateLimitError(
        entry,
        'fileDialogCalls',
        20,
        60_000,
        'Слишком много файловых диалогов плагина',
      );
      if (rl) return rl;
      if (method === 'files.pickOpen') return filesBridge.pickOpen(entry, payload);
      if (method === 'files.pickSave') return filesBridge.pickSave(entry, payload);
      return filesBridge.reveal(entry, payload);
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
  panelWindow.broadcastSettings(record.id, { ...entry.record.settings });
}

async function updatePermissions(record) {
  const entry = hostWindows.get(record.id);
  if (!entry) return;
  const prev = entry.permissionSnapshot || new Set();
  const hadCss = prev.has('page:css');
  const hadScript = prev.has('page:script');
  const hadUiWindow = prev.has('ui:window');
  const hadAtmosphere = prev.has('ui:atmosphere');
  const hadDiscord = prev.has('presence:discord');
  const hadNetwork = prev.has('network');
  const hadAi = prev.has('ai');
  const hadOverlay = prev.has('overlay');
  const hadDownloads = prev.has('downloads');
  entry.record.permissions = [...(record.permissions || [])];
  entry.record.permissionOverrides = { ...(record.permissionOverrides || {}) };
  entry.permissionSnapshot = new Set(effectivePermissions(entry));
  send(entry, 'permissions-changed', { permissions: [...entry.record.permissions] });
  const nowCss = hasPermission(entry, 'page:css');
  const nowScript = hasPermission(entry, 'page:script');
  const nowUiWindow = hasPermission(entry, 'ui:window');
  const nowAtmosphere = hasPermission(entry, 'ui:atmosphere');
  const nowDiscord = hasPermission(entry, 'presence:discord');
  const nowNetwork = hasPermission(entry, 'network');
  const nowPlayback = hasPermission(entry, 'playback');
  const nowAi = hasPermission(entry, 'ai');
  const nowOverlay = hasPermission(entry, 'overlay');
  const nowDownloads = hasPermission(entry, 'downloads');
  if (!nowCss && (hadCss || entry.cssBlocks.length || entry.namedCss.size)) {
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
    runPageCleanup(entry).catch(() => {});
  } else if ((!hadCss && nowCss) || (!hadScript && nowScript)) {
    for (const wc of getAllPageWebContents()) {
      if (hasCommittedPage(wc)) applyContentScripts(entry, 'page', wc).catch(() => {});
    }
    const chatWc = ctx.chatView?.webContents;
    if (hasCommittedPage(chatWc)) applyContentScripts(entry, 'chat', chatWc).catch(() => {});
  }
  if (
    !nowUiWindow &&
    (hadUiWindow ||
      entry.toolbarButtons.size ||
      entry.statusWidgets.size ||
      panelWindow.list(entry.id).length ||
      panelWindow.isOpen(entry.id, '__sidebar') ||
      panelWindow.isOpen(entry.id, '__popover'))
  ) {
    entry.toolbarButtons.clear();
    entry.statusWidgets.clear();
    panelWindow.closeAll(entry.id);
  }
  if (!nowPlayback && entry.seekMarkers.length) {
    entry.seekMarkers = [];
    try {
      require('../library').syncSeekMarkers?.();
    } catch {
      /* ignore */
    }
  }
  if (!nowAtmosphere && hadAtmosphere) {
    atmosphere.clear(record.id);
  } else if (!hadAtmosphere && nowAtmosphere && entry.atmosphereSpec) {
    atmosphere.set(record.id, entry.atmosphereSpec);
  }
  if (!nowDiscord && hadDiscord) {
    discordRpc.clearPlugin(record.id);
  }
  if (!nowNetwork && hadNetwork) {
    abortActiveStreams(entry);
    closeActiveSockets(entry);
    closeLocalServers(entry);
  }
  if (!nowAi && hadAi) {
    abortActiveAiStreams(entry);
    entry.aiTools.clear();
    for (const [rpcId, waiter] of pendingAiToolCalls.entries()) {
      if (waiter.entry === entry) {
        clearTimeout(waiter.timer);
        pendingAiToolCalls.delete(rpcId);
        waiter.resolve({ ok: false, error: 'Разрешение ai отозвано' });
      }
    }
  }
  if (!nowOverlay && (hadOverlay || entry.overlays.size)) {
    removeAllOverlays(entry);
  }
  if (!nowDownloads && hadDownloads) {
    downloadsBridge.cancelPluginDownloads?.(record.id);
    downloadsBridge.clearPluginDirs(record.id);
  }
  syncPageNetworkActive();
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

function openDevTools(id, { allowAll = false } = {}) {
  const entry = hostWindows.get(id);
  if (!entry || (!entry.record?.dev && !allowAll) || !entry.wc || entry.wc.isDestroyed()) {
    return false;
  }
  entry.wc.openDevTools({ mode: 'detach' });
  return true;
}

function onThemeChange(payload) {
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'theme-changed', payload);
  }
  panelWindow.broadcastTheme(payload);
  atmosphere.onThemeChange(payload);
}

function scheduleVideoWatchPoll(delayMs = SPA_POLL_DELAY_MS) {
  if (!hasAnyVideoWatchers()) return;
  if (videoPollDebounceTimer) clearTimeout(videoPollDebounceTimer);
  videoPollDebounceTimer = setTimeout(() => {
    videoPollDebounceTimer = null;
    if (hasAnyVideoWatchers()) pollAllVideoWatchers().catch(() => {});
  }, delayMs);
  if (typeof videoPollDebounceTimer.unref === 'function') videoPollDebounceTimer.unref();
}

function scheduleSpaWatchersPoll(delayMs = SPA_POLL_DELAY_MS) {
  if (spaWatchersTimer) clearTimeout(spaWatchersTimer);
  spaWatchersTimer = setTimeout(() => {
    spaWatchersTimer = null;
    for (const entry of hostWindows.values()) {
      if (entry.active && entry.watchers.size > 0) pollWatchersFor(entry).catch(() => {});
    }
  }, delayMs);
  if (typeof spaWatchersTimer.unref === 'function') spaWatchersTimer.unref();
}

function onPlaybackChange({ skipVideoPoll = false, deferVideoPoll = false } = {}) {
  const wc = resolveTargetWebContents('active');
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
  if (!skipVideoPoll && hasAnyVideoWatchers()) {
    if (deferVideoPoll) scheduleVideoWatchPoll(SPA_POLL_DELAY_MS);
    else pollAllVideoWatchers().catch(() => {});
  }
}

function onPageReady(info, targetWc) {
  const wc = targetWc && !targetWc.isDestroyed() ? targetWc : ctx.view?.webContents;
  const tabId = info?.tabId || tabIdForWebContents(wc) || 'feed';
  const payload = { ...(info || {}), tabId };
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    if (entry.cancelPendingPageReady && wc === ctx.view?.webContents) {
      const cancel = entry.cancelPendingPageReady;
      entry.cancelPendingPageReady = null;
      cancel();
    }
    if (wc) entry.injectedContentScripts.delete(wc);
    reapplyCssForWc(entry, wc, 'page').catch(() => {});
    applyContentScripts(entry, 'page', wc).catch(() => {});
    send(entry, 'page-ready', payload);
    if (entry.watchers.size > 0) pollWatchersFor(entry).catch(() => {});
  }
  if (hasAnyVideoWatchers()) pollAllVideoWatchers().catch(() => {});
  atmosphere.applyToView(wc);
  onAppStateChange();
}

async function onChatReady(wc = ctx.chatView?.webContents) {
  if (!hasCommittedPage(wc)) return;
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    entry.injectedContentScripts.delete(wc);
    await reapplyCssForWc(entry, wc, 'chat');
    applyContentScripts(entry, 'chat', wc).catch(() => {});
  }
  atmosphere.applyToChat(wc);
}

function onFrameReady(wc, frame) {
  if (!wc || wc.isDestroyed() || !frame || frame.isDestroyed?.()) return;
  const tabs = getTabsModule();
  const isPage = wc === ctx.view?.webContents || Boolean(tabs?.isTabContents?.(wc));
  const target = isPage ? 'page' : wc === ctx.chatView?.webContents ? 'chat' : '';
  if (!target) return;
  if (!framesOf(wc).includes(frame)) return;
  for (const entry of hostWindows.values()) {
    if (!entry.active || !hasPermission(entry, 'page:css')) continue;
    for (const [id, item] of entry.namedCss.entries()) {
      if (item.scopedWc && item.scopedWc !== wc) continue;
      const targets = normalizeCssTargets(item.targets);
      if (!targets.includes(target) || !targets.includes('frames')) continue;
      const script = frameCssScript(safeFrameStyleId(entry.id, id), item.css);
      frame.executeJavaScript(script, false).catch(() => {});
    }
  }
}

function onPageNavigate(info, targetWc) {
  const wc = targetWc && !targetWc.isDestroyed() ? targetWc : resolveTargetWebContents('active');
  const tabId = info?.tabId || tabIdForWebContents(wc) || 'feed';
  const payload = { ...(info || {}), tabId };
  const isSpa = Boolean(info?.spa);
  let hasWatchers = false;
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    if (isSpa && wc) {
      applyContentScripts(entry, 'page', wc, { isSpa: true }).catch(() => {});
    }
    send(entry, 'page-navigate', payload);
    if (entry.watchers.size > 0) {
      hasWatchers = true;
      if (!isSpa) pollWatchersFor(entry).catch(() => {});
    }
  }
  if (isSpa) {
    // При быстром листании ленты даём анимации скролла и первым кадрам видео
    // устояться, схлопывая опросы DOM/Fiber от свайпа и media-started-playing.
    if (hasWatchers) scheduleSpaWatchersPoll(SPA_POLL_DELAY_MS);
    if (hasAnyVideoWatchers()) scheduleVideoWatchPoll(SPA_POLL_DELAY_MS);
  } else if (hasAnyVideoWatchers()) {
    pollAllVideoWatchers().catch(() => {});
  }
  onAppStateChange();
}

function onTabsChange() {
  if (!initialized || hostWindows.size === 0) return;
  const tabs = getTabsModule();
  if (!tabs) return;
  const pub = tabs.getPublicState();
  const sig = JSON.stringify(pub);
  if (sig !== lastTabsSig) {
    lastTabsSig = sig;
    for (const entry of hostWindows.values()) {
      if (!entry.active) continue;
      send(entry, 'tabs-changed', pub);
    }
  }
  onAppStateChange();
}

function onAppStateChange() {
  if (!initialized || hostWindows.size === 0) return;
  const snapshot = buildAppStateSnapshot();
  const sig = JSON.stringify(snapshot);
  if (sig === lastAppStateSig) return;
  lastAppStateSig = sig;
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'app-state-changed', snapshot);
  }
}

function runCommand(commandId, payload) {
  const match = /^plugin:([a-z0-9.-]+):(row:|toolbar:|widget:)?([a-zA-Z0-9._-]+)$/.exec(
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

  if (match[2] === 'widget:') {
    if (!entry.statusWidgets.has(match[3])) return false;
    send(entry, 'widget-click', { id: match[3] });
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
  const statusWidgets = [];
  let hasOmniboxProviders = false;
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    if (entry.omniboxProviders?.size) hasOmniboxProviders = true;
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
      for (const w of entry.statusWidgets.values()) {
        statusWidgets.push({
          id: `plugin:${entry.id}:widget:${w.id}`,
          text: w.text,
          tooltip: w.tooltip,
          iconType: w.iconType,
          iconValue: w.iconValue,
          tone: w.tone,
          ...(typeof w.progress === 'number' ? { progress: w.progress } : {}),
          pluginId: entry.id,
          pluginName: entry.manifest.name,
        });
      }
    }
  }
  return { rows, commands, toolbarButtons, statusWidgets, hasOmniboxProviders };
}

function getHost(id) {
  return hostWindows.get(id) || null;
}

function init({
  onChange: changeHandler,
  onError: errorHandler,
  onCheckUpdate: checkUpdateHandler,
  onProposeUpdate: proposeUpdateHandler,
  onGetUpdateInfo: getUpdateInfoHandler,
  onRequestPermission: requestPermissionHandler,
} = {}) {
  if (initialized) return;
  initialized = true;
  onChange = typeof changeHandler === 'function' ? changeHandler : null;
  onError = typeof errorHandler === 'function' ? errorHandler : null;
  onCheckUpdate = typeof checkUpdateHandler === 'function' ? checkUpdateHandler : null;
  onProposeUpdate = typeof proposeUpdateHandler === 'function' ? proposeUpdateHandler : null;
  onGetUpdateInfo = typeof getUpdateInfoHandler === 'function' ? getUpdateInfoHandler : null;
  onRequestPermission =
    typeof requestPermissionHandler === 'function' ? requestPermissionHandler : null;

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
        channel: updates.detectBuildChannel(),
        updateChannel: updates.getUpdateChannel(),
      },
      settings: { ...entry.record.settings },
      i18n: loadPluginLocaleBundle(entry),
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

  ipcMain.on('octo:plugin-event-done', (event, token) => {
    const pending = pendingEvents.get(token);
    if (pending && event.sender === pending.wc) pending.resolve();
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
    const chatWc = ctx.chatView?.webContents;
    const tabs = getTabsModule();
    const isView = viewWc && !viewWc.isDestroyed() && event.sender === viewWc;
    const isTab = Boolean(tabs?.isTabContents?.(event.sender));
    const isChat = chatWc && !chatWc.isDestroyed() && event.sender === chatWc;
    if (!isView && !isTab && !isChat) return;
    const worldId = Number(payload?.worldId);
    if (!verifyBridgeToken(worldId, payload?.token)) return;
    const pluginId = pluginIdForWorld(worldId);
    const entry = hostWindows.get(pluginId);
    if (
      !entry ||
      !entry.active ||
      entry.worldId !== worldId ||
      !hasPermission(entry, 'page:script')
    ) {
      return;
    }
    if (rateLimited(entry, 'pageMessageCalls', 2000, 60_000)) return;
    const channel = typeof payload?.channel === 'string' ? payload.channel.trim().slice(0, 64) : '';
    if (!channel) return;
    const rawJson = typeof payload?.json === 'string' ? payload.json : 'null';
    if (rawJson.length > LIMITS.messageBytes) return;
    let data = null;
    try {
      data = JSON.parse(rawJson);
    } catch {
      return;
    }
    const tabId = isChat ? '' : tabIdForWebContents(event.sender);
    send(entry, 'page-message', {
      channel,
      data,
      target: isChat ? 'chat' : 'page',
      ...(tabId ? { tabId } : {}),
    });
  });

  ipcMain.on('octo:plugin-ai-tool-result', (event, payload) => {
    const rpcId = typeof payload?.rpcId === 'string' ? payload.rpcId : '';
    const waiter = pendingAiToolCalls.get(rpcId);
    if (!waiter || event.sender !== waiter.entry.wc) return;
    pendingAiToolCalls.delete(rpcId);
    clearTimeout(waiter.timer);
    if (!payload?.ok) {
      waiter.resolve({ ok: false, error: String(payload?.error || 'Ошибка инструмента плагина') });
      return;
    }
    let result = payload.result ?? null;
    try {
      const json = JSON.stringify(result);
      if (json && json.length > 128 * 1024) {
        waiter.resolve({ ok: false, error: 'Результат инструмента плагина больше 128 КБ' });
        return;
      }
      result = json ? JSON.parse(json) : null;
    } catch {
      waiter.resolve({ ok: false, error: 'Результат инструмента не сериализуется в JSON' });
      return;
    }
    waiter.resolve({ ok: true, result });
  });

  ipcMain.on('octo:plugin-omnibox-result', (event, payload) => {
    const reqId = typeof payload?.reqId === 'string' ? payload.reqId : '';
    const waiter = pendingOmniboxQueries.get(reqId);
    if (!waiter || event.sender !== waiter.entry.wc) return;
    pendingOmniboxQueries.delete(reqId);
    clearTimeout(waiter.timer);
    const rawItems = Array.isArray(payload?.items) ? payload.items.slice(0, 10) : [];
    const safe = [];
    for (let i = 0; i < rawItems.length; i += 1) {
      const it = rawItems[i];
      if (!it || typeof it !== 'object') continue;
      const label = typeof it.label === 'string' ? it.label.trim().slice(0, 100) : '';
      if (!label) continue;
      safe.push({
        id: typeof it.id === 'string' && it.id.trim() ? it.id.trim().slice(0, 80) : `item-${i}`,
        label,
        sublabel: typeof it.sublabel === 'string' ? it.sublabel.trim().slice(0, 120) : '',
        badge:
          typeof it.badge === 'string' && it.badge.trim()
            ? it.badge.trim().slice(0, 24)
            : waiter.pluginName.slice(0, 24),
        hint: typeof it.hint === 'string' ? it.hint.trim().slice(0, 16) : '',
        pluginId: waiter.pluginId,
        providerId: waiter.providerId,
      });
    }
    waiter.resolve(safe);
  });

  ipcMain.on('octo:plugin-service-result', (event, payload) => {
    const rpcId = typeof payload?.rpcId === 'string' ? payload.rpcId : '';
    const waiter = pendingServiceCalls.get(rpcId);
    if (!waiter || event.sender !== waiter.providerEntry.wc) return;
    pendingServiceCalls.delete(rpcId);
    clearTimeout(waiter.timer);
    if (!payload?.ok) {
      waiter.reject(new Error(String(payload?.error || 'Ошибка выполнения сервиса')));
      return;
    }
    let result = payload.result ?? null;
    try {
      const json = JSON.stringify(result);
      if (json && json.length > 2 * 1024 * 1024) {
        waiter.reject(new Error('Результат сервиса больше 2 МБ'));
        return;
      }
      result = json ? JSON.parse(json) : null;
    } catch {
      waiter.reject(new Error('Результат сервиса не сериализуется в JSON'));
      return;
    }
    waiter.resolve(result);
  });

  ipcMain.on('octo:plugin-local-http-response', (event, payload) => {
    const reqId = typeof payload?.reqId === 'string' ? payload.reqId : '';
    const waiter = pendingLocalHttp.get(reqId);
    if (!waiter || event.sender !== waiter.entry.wc) return;
    pendingLocalHttp.delete(reqId);
    clearTimeout(waiter.timer);
    waiter.resolve(payload && typeof payload === 'object' ? payload : { status: 200, body: '' });
  });

  ipcMain.on('octo:plugin-chat-slash-result', (event, payload) => {
    const rpcId = typeof payload?.rpcId === 'string' ? payload.rpcId : '';
    const waiter = pendingSlashCalls.get(rpcId);
    if (!waiter || event.sender !== waiter.entry.wc) return;
    pendingSlashCalls.delete(rpcId);
    clearTimeout(waiter.timer);
    waiter.resolve(
      payload && typeof payload === 'object'
        ? {
            ok: Boolean(payload.ok),
            ...(typeof payload.text === 'string' ? { text: payload.text.slice(0, 2000) } : {}),
            keepInput: Boolean(payload.keepInput),
            ...(payload.error ? { error: String(payload.error) } : {}),
          }
        : { ok: false, error: 'Некорректный ответ /slash-команды' },
    );
  });

  panelWindow.installIpc({
    sendFn: send,
    handleApiFn: handleApi,
    getI18nFn: loadPluginLocaleBundle,
    hasPermissionFn: hasPermission,
  });

  ensureSubscriptions();
}

function ensureSubscriptions() {
  if (!downloadsUnsub) {
    downloadsUnsub = downloads.onChange((item) => {
      for (const entry of hostWindows.values()) {
        if (!entry.active || !hasPermission(entry, 'downloads')) continue;
        send(entry, 'downloads-changed', { item });
      }
    });
  }
  if (!resourceUnsub) {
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
}

module.exports = {
  SCHEME_PRIVILEGE,
  registerScheme,
  init,
  load,
  unload,
  unloadAll,
  flushRuntime,
  flushAllRuntime,
  onPageReady,
  onChatReady,
  onFrameReady,
  onPageNavigate,
  onTabsChange,
  onAppStateChange,
  onThemeChange,
  onLanguageChange,
  onPlaybackChange,
  onChatStatusChange,
  onStreaksChange,
  getAiTools,
  invokeAiTool,
  getChatSlashCommands,
  invokeChatSlash,
  queryOmnibox,
  selectOmnibox,
  getSeekMarkers,
  dispatchDeepLink,
  sendSettingAction,
  openDevTools,
  cancelDialog,
  runCommand,
  handleShortcut,
  contextMenuItems,
  getLogs,
  clearLogs,
  updateSettings,
  updatePermissions,
  updateSecrets,
  setBackgroundThrottling,
  summaryRows,
  getHost,
  registrations,
  setRecordSettings,
};
