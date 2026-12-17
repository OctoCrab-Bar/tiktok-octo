'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ctx } = require('../../app-context');
const { isSafeRelativePath } = require('../manifest');
const { LIMITS, PROTOCOL } = require('../constants');
const state = require('../state');
const i18n = require('../../i18n');
const { findAppLanguage } = require('../../language-catalog');
const updates = require('../../updates');
const logger = require('../../logger');

const UNHANDLED = Symbol('octo.pluginApi.unhandled');

const hctx = {
  sharedSession: null,
  sharedHostWin: null,
  initialized: false,
  onChange: null,
  onError: null,
  onCheckUpdate: null,
  onProposeUpdate: null,
  onGetUpdateInfo: null,
  onRequestPermission: null,
  watchTimer: null,
  videoWatchTimer: null,
  currentPluginThrottled: false,
  activeDialog: null,
};

/**
 * Хост плагина.
 *
 * Все активные плагины делят один скрытый BrowserWindow-контейнер с единым
 * renderer-процессом; каждый плагин изолирован внутри собственного
 * `<iframe sandbox="allow-scripts">` с `octo-plugin://octo--host/__plugin/<id>/…`.
 * Сессия эфемерная (общая изолированная), сеть на уровне webRequest запрещена,
 * межплагинные запросы заблокированы. Всё общение идёт через узкий frame-scoped
 * IPC-мост с проверкой разрешений. Никакого vm/require: это не границы безопасности.
 */

const hostWindows = new Map();

const loadingPlugins = new Map();

const unloadingPlugins = new Map();

const pendingEvents = new Map();

const SHARED_HOST_NAME = 'octo--host';

const CONTAINER_URL = `${PROTOCOL}://${SHARED_HOST_NAME}/__octo_container.html`;

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'content-range, content-length, accept-ranges, content-type',
};

let notifyTimer = null;

const SYSTEM_VIDEO_WORLD_ID = 19999;

const STORAGE_MAX_BATCH_KEYS = 2000;

const FORBIDDEN_STORAGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Изолированные миры, уже занятые плагинами в этом запуске. */
const usedWorldIds = new Set();

const SPA_POLL_DELAY_MS = process.env.OCTO_E2E ? 80 : 320;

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

function pluginHostUrl(id) {
  return `${PROTOCOL}://${SHARED_HOST_NAME}/__plugin/${encodeURIComponent(id)}/__octo_host.html`;
}

function extractPluginIdFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== `${PROTOCOL}:`) return '';
    if (parsed.hostname === SHARED_HOST_NAME) {
      const m = /^\/__plugin\/([^/]+)(?:\/|$)/.exec(parsed.pathname);
      return m ? decodeURIComponent(m[1]) : '';
    }
    return parsed.hostname || '';
  } catch {
    return '';
  }
}

function isContainerUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === `${PROTOCOL}:` &&
      parsed.hostname === SHARED_HOST_NAME &&
      parsed.pathname === '/__octo_container.html'
    );
  } catch {
    return false;
  }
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

function findByEvent(event) {
  const senderFrame = event?.senderFrame || null;
  if (senderFrame && !senderFrame.isDestroyed?.()) {
    for (const entry of hostWindows.values()) {
      if (entry.frame === senderFrame) return entry;
    }
    if (
      hctx.sharedHostWin &&
      !hctx.sharedHostWin.isDestroyed() &&
      event?.sender === hctx.sharedHostWin.webContents &&
      senderFrame !== hctx.sharedHostWin.webContents.mainFrame
    ) {
      const frameId = extractPluginIdFromUrl(senderFrame.url || '');
      if (frameId) {
        const candidate = hostWindows.get(frameId);
        if (candidate && (!candidate.frame || candidate.frame === senderFrame)) {
          return candidate;
        }
      }
    }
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
  if (!hctx.onChange) return;
  if (immediate) {
    clearTimeout(notifyTimer);
    notifyTimer = null;
    hctx.onChange();
    return;
  }
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    if (hctx.onChange) hctx.onChange();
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
  if (hctx.onError) hctx.onError(entry.id, message, options);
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
    const managerWindow = require('../window');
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
  if (!entry.frame || entry.frame.isDestroyed()) return;
  entry.frame.send('octo:plugin-event', { type, ...payload });
}

function getTabsModule() {
  try {
    return require('../../tabs');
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

function effectivePermissions(entry) {
  if (Array.isArray(entry?.record?.permissions)) return entry.record.permissions;
  return entry?.manifest?.permissions || [];
}

function hasPermission(entry, permission) {
  return effectivePermissions(entry).includes(permission);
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

function getStreaksSummary() {
  const src = ctx.streaks && typeof ctx.streaks === 'object' ? ctx.streaks : {};
  return {
    count: Number(src.count || 0),
    atRiskCount: Number(src.atRiskCount || 0),
    items: Array.isArray(src.items) ? src.items.map((item) => ({ ...item })) : [],
  };
}

function getHost(id) {
  return hostWindows.get(id) || null;
}

module.exports = {
  hctx,
  UNHANDLED,
  hostWindows,
  loadingPlugins,
  unloadingPlugins,
  pendingEvents,
  SHARED_HOST_NAME,
  CONTAINER_URL,
  CORS_HEADERS,
  SYSTEM_VIDEO_WORLD_ID,
  STORAGE_MAX_BATCH_KEYS,
  usedWorldIds,
  SPA_POLL_DELAY_MS,
  pendingAiToolCalls,
  pendingOmniboxQueries,
  serviceRegistry,
  pendingServiceCalls,
  pendingDeepLinks,
  pendingLocalHttp,
  pendingSlashCalls,
  PANEL_WINDOW_CSP,
  LOCAL_ID_RE,
  isSafeStorageKey,
  ACTIVE_DOC_EXTS,
  MIME,
  pluginHostUrl,
  extractPluginIdFromUrl,
  isContainerUrl,
  worldIdFor,
  findByEvent,
  registrations,
  notifyChange,
  saveRuntime,
  flushRuntime,
  flushAllRuntime,
  setError,
  pushLog,
  clearLogs,
  send,
  getTabsModule,
  getAllPageWebContents,
  getAllKnownWebContents,
  resolveTargetWebContents,
  tabIdForWebContents,
  effectivePermissions,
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
  resolveToolbarIcon,
  buildAppStateSnapshot,
  loadPluginLocaleBundle,
  getStreaksSummary,
  getHost,
};
