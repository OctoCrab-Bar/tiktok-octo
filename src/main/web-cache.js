'use strict';

/**
 * Кэширование статических элементов TikTok Web поверх встроенного HTTP-кэша Chromium.
 *
 * Работает только через `webRequest.onHeadersReceived` для статических ресурсов
 * (JS, CSS, шрифты, картинки, эмодзи и статичные JSON-бандлы с доменов TikTok/CDN):
 * усиливает `Cache-Control` (`max-age` + `stale-while-revalidate`), чтобы Chromium
 * хранил их на диске и обновлял в фоне без потери `Referer`, `Origin`, `Sec-Fetch-*`
 * и без перехвата протокола `https://`.
 *
 * Видеопотоки (`media`, `Range`), HTML-документы, API ленты, чат, авторизация,
 * `POST`-запросы и ответы с `Set-Cookie`/`no-store`/`private` не изменяются.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app, session } = require('electron');
const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const { PARTITION } = require('./shared');
const logger = require('./logger');

const DIR_NAME = 'web-cache';

const MAX_CACHE_BYTES = 256 * 1024 * 1024;
const BLOATED_CACHE_BYTES = Math.round(MAX_CACHE_BYTES * 1.25);
const MAX_ENTRIES = 4000;
const MAX_ITEM_BYTES = 8 * 1024 * 1024;
const IMMUTABLE_FRESH_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_IMMUTABLE_MS = 365 * 24 * 60 * 60 * 1000;
const MUTABLE_FRESH_MS = 60 * 60 * 1000;
const MAX_MUTABLE_FRESH_MS = 24 * 60 * 60 * 1000;
const MAX_REVALIDATE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TRACKED_SKIP_IDS = 2000;

const TIKTOK_ASSET_HOST_RE =
  /(?:^|\.)(?:(?:tiktok|tiktokv|byteoversea|ttwstatic|tiktokcdn(?:-us|-eu)?|ibytedtos|ibyteimg|muscdn)\.com|tiktok(?:w|v)\.(?:us|eu)|tiktok\.in)$/i;
const CDN_ASSET_HOST_RE =
  /(?:^|\.)(?:ttwstatic|ibytedtos|ibyteimg|tiktokcdn(?:-us|-eu)?|muscdn|byteoversea)\.com$/i;
const EXCLUDED_PATH_RE =
  /^\/(?:api|node\/share|passport|login|signup|register|oauth|auth|verify|aweme|im|frontier|web_dm|captcha|mcs|monitor|collect|log|telemetry|service-worker|sw\.js)(?:\/|$)|^\/(?:tiktok\/v\d+|tiktokstudio\/api|business-suite\/api|v\d+\/list)(?:\/|$)/i;
const MEDIA_EXT_RE =
  /\.(?:mp4|m4s|m4a|m4v|webm|mov|avi|mkv|flv|ts|m3u8|mpd|mp3|aac|ogg|opus|wav|flac)$/i;
const STREAMING_MEDIA_PATH_RE = /(?:\/video\/tos\/|\/media-(?:video|audio)-)/i;
const STREAMING_MIME_RE =
  /^(?:video\/|audio\/|application\/x-mpegurl|application\/vnd\.apple\.mpegurl|application\/dash\+xml)/i;
const STATIC_EXT_RE =
  /\.(?:js|mjs|cjs|css|woff2?|ttf|otf|eot|svg|png|jpe?g|webp|avif|gif|ico|bmp|wasm|map)$/i;
const STATIC_JSON_EXT_RE = /\.json$/i;
const STATIC_JSON_PATH_RE = /^\/(?:obj|static|i18n|starling|web-static|assets)\//i;
const IMMUTABLE_PATH_RE = /(?:\.[0-9a-f]{8,}\.|~tplv-)/i;

const STATIC_DESTINATIONS = new Set(['script', 'style', 'font', 'image', 'manifest']);
const EXCLUDED_DESTINATIONS = new Set([
  'document',
  'iframe',
  'frame',
  'video',
  'audio',
  'track',
  'report',
  'object',
  'embed',
]);

const STATIC_MIME_RE =
  /^(?:text\/javascript|application\/javascript|application\/x-javascript|text\/ecmascript|application\/ecmascript|text\/css|image\/|font\/|application\/font-|application\/vnd\.ms-fontobject|application\/wasm|application\/manifest\+json)/i;
const REJECTED_MIME_RE =
  /^(?:text\/html|application\/xhtml\+xml|video\/|audio\/|application\/x-mpegurl|application\/vnd\.apple\.mpegurl|application\/dash\+xml|text\/event-stream|multipart\/)/i;
const BINARY_FONT_OR_IMG_EXT_RE = /\.(?:woff2?|ttf|otf|eot|wasm|png|webp|svg|ico)$/i;

const RESOURCE_TO_DESTINATION = Object.freeze({
  script: 'script',
  stylesheet: 'style',
  font: 'font',
  image: 'image',
});

const SAFE_RESPONSE_HEADERS = [
  'content-type',
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-expose-headers',
  'cross-origin-resource-policy',
  'timing-allow-origin',
  'vary',
];

const attachedSessions = new WeakSet();
const preparedCacheSessions = new WeakSet();
const trackedSessions = new Set();
const skippedRequestIds = new Set();
const sessionStats = { hits: 0, misses: 0, videoNoStore: 0 };

function cacheDir() {
  return path.join(app.getPath('userData'), DIR_NAME);
}

function hashUrl(rawUrl) {
  return crypto.createHash('sha256').update(String(rawUrl)).digest('hex');
}

function headerGet(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    return String(headers.get(name) || '');
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== lower) continue;
    return Array.isArray(v) ? String(v[0] || '') : String(v || '');
  }
  return '';
}

function headerHas(headers, name) {
  if (!headers) return false;
  if (typeof headers.has === 'function') return headers.has(name);
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}

function deleteHeaderInsensitive(headers, targetLower) {
  if (!headers || typeof headers !== 'object') return;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === targetLower) delete headers[key];
  }
}

function isTikTokAssetHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return Boolean(host && TIKTOK_ASSET_HOST_RE.test(host));
}

function isLocalTestHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === '127.0.0.1' || host === 'localhost';
}

function allowLocalHttpInTests() {
  return process.env.OCTO_E2E === '1' && process.env.OCTO_WEB_CACHE === '1';
}

function isStaticAcceptHeader(headers) {
  const accept = headerGet(headers, 'accept').toLowerCase();
  if (!accept || accept.includes('text/html')) return false;
  return /^(?:image\/|text\/css\b)/.test(accept);
}

function isCacheableStaticRequest(reqInfo, { allowLocalHttp = false } = {}) {
  if (!reqInfo || String(reqInfo.method || 'GET').toUpperCase() !== 'GET') return false;

  let parsed;
  try {
    parsed = new URL(String(reqInfo.url || ''));
  } catch {
    return false;
  }

  if (parsed.username || parsed.password) return false;
  const isHttps = parsed.protocol === 'https:';
  const isLocal = allowLocalHttp && isLocalTestHost(parsed.hostname);
  if (!isHttps && !(isLocal && parsed.protocol === 'http:')) return false;

  if (!isTikTokAssetHost(parsed.hostname) && !isLocal) return false;

  const headers = reqInfo.headers;
  if (headerHas(headers, 'range') || headerHas(headers, 'authorization')) return false;

  const dest = String(reqInfo.destination || '').toLowerCase();
  if (EXCLUDED_DESTINATIONS.has(dest)) return false;

  const pathname = parsed.pathname || '/';
  if (EXCLUDED_PATH_RE.test(pathname) || MEDIA_EXT_RE.test(pathname)) return false;

  if (STATIC_EXT_RE.test(pathname)) return true;

  if (
    STATIC_JSON_EXT_RE.test(pathname) &&
    (CDN_ASSET_HOST_RE.test(parsed.hostname) || STATIC_JSON_PATH_RE.test(pathname) || isLocal)
  ) {
    return true;
  }

  if (
    (STATIC_DESTINATIONS.has(dest) || isStaticAcceptHeader(headers)) &&
    (CDN_ASSET_HOST_RE.test(parsed.hostname) || STATIC_JSON_PATH_RE.test(pathname) || isLocal)
  ) {
    return true;
  }

  return false;
}

function shouldBypassCacheRead(reqInfo) {
  if (!reqInfo) return false;
  const cacheMode = String(reqInfo.cache || reqInfo.cacheMode || '').toLowerCase();
  if (cacheMode === 'reload' || cacheMode === 'no-store') return true;
  const pragma = headerGet(reqInfo.headers, 'pragma').toLowerCase();
  if (pragma.includes('no-cache')) return true;
  const cc = headerGet(reqInfo.headers, 'cache-control').toLowerCase();
  return /\b(?:no-cache|no-store)\b/.test(cc);
}

function normalizeMime(rawContentType) {
  return String(rawContentType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

function isCacheableStaticResponse(rawUrl, status, headers) {
  if (Number(status) !== 200) return false;
  if (headerHas(headers, 'set-cookie')) return false;

  const lenHeader = headerGet(headers, 'content-length');
  if (lenHeader) {
    const len = Number(lenHeader);
    if (Number.isFinite(len) && len > MAX_ITEM_BYTES) return false;
  }

  let pathname = '';
  let hostname = '';
  try {
    const parsed = new URL(String(rawUrl || ''));
    pathname = parsed.pathname || '';
    hostname = parsed.hostname || '';
  } catch {
    return false;
  }

  const mime = normalizeMime(headerGet(headers, 'content-type'));
  if (mime && REJECTED_MIME_RE.test(mime)) return false;
  if (!mime) return STATIC_EXT_RE.test(pathname);
  if (STATIC_MIME_RE.test(mime)) return true;

  if (mime === 'application/octet-stream' && BINARY_FONT_OR_IMG_EXT_RE.test(pathname)) {
    return true;
  }

  if (
    (mime === 'application/json' || mime === 'text/plain') &&
    (STATIC_JSON_EXT_RE.test(pathname) ||
      CDN_ASSET_HOST_RE.test(hostname) ||
      STATIC_JSON_PATH_RE.test(pathname))
  ) {
    return STATIC_EXT_RE.test(pathname) || STATIC_JSON_EXT_RE.test(pathname);
  }

  return false;
}

function parseMaxAgeMs(cacheControl) {
  const match = /(?:^|[,\s])max-age\s*=\s*(\d+)/i.exec(String(cacheControl || ''));
  if (!match) return 0;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
}

function computeCachePolicy(rawUrl, headers) {
  const cc = headerGet(headers, 'cache-control').toLowerCase();
  const maxAgeMs = parseMaxAgeMs(cc);
  let hostname = '';
  let pathname = '';
  try {
    const parsed = new URL(String(rawUrl || ''));
    hostname = parsed.hostname;
    pathname = parsed.pathname;
  } catch {
    /* некорректный URL обработается ниже */
  }

  const explicitNoCache =
    /\b(?:no-cache|no-store|must-revalidate)\b/.test(cc) || /(?:^|[,\s])max-age\s*=\s*0\b/.test(cc);
  const immutable =
    cc.includes('immutable') ||
    maxAgeMs >= 86400 * 1000 ||
    (!explicitNoCache && CDN_ASSET_HOST_RE.test(hostname) && IMMUTABLE_PATH_RE.test(pathname));

  let freshForMs = MUTABLE_FRESH_MS;
  if (immutable) {
    freshForMs = Math.min(MAX_IMMUTABLE_MS, Math.max(IMMUTABLE_FRESH_MS, maxAgeMs));
  } else if (maxAgeMs > 0) {
    freshForMs = Math.min(MAX_MUTABLE_FRESH_MS, Math.max(MUTABLE_FRESH_MS, maxAgeMs));
  }

  return { immutable, freshForMs };
}

function extractStoredHeaders(headers) {
  const out = {};
  for (const name of SAFE_RESPONSE_HEADERS) {
    const value = headerGet(headers, name);
    if (value) out[name] = value;
  }
  return out;
}

function corsMatchesRequest(entry, requestHeaders) {
  const acao = entry?.headers?.['access-control-allow-origin'];
  if (!acao || acao === '*') return true;
  const reqOrigin = headerGet(requestHeaders, 'origin');
  if (!reqOrigin) return true;
  return acao === reqOrigin;
}

function isEnabledForSession() {
  if (process.env.OCTO_E2E === '1' && process.env.OCTO_WEB_CACHE !== '1') return false;
  return ctx.webCache !== false;
}

function destinationForDetails(details) {
  const type = String(details?.resourceType || '').toLowerCase();
  if (type in RESOURCE_TO_DESTINATION) return RESOURCE_TO_DESTINATION[type];
  if (type !== 'xhr' && type !== 'other') return null;

  let parsed;
  try {
    parsed = new URL(String(details.url || ''));
  } catch {
    return null;
  }
  const pathname = parsed.pathname || '/';
  if (
    EXCLUDED_PATH_RE.test(pathname) ||
    MEDIA_EXT_RE.test(pathname) ||
    STREAMING_MEDIA_PATH_RE.test(pathname)
  ) {
    return null;
  }
  if (STATIC_EXT_RE.test(pathname)) return '';
  const isLocal = allowLocalHttpInTests() && isLocalTestHost(parsed.hostname);
  const isStaticJson =
    STATIC_JSON_EXT_RE.test(pathname) &&
    (CDN_ASSET_HOST_RE.test(parsed.hostname) || STATIC_JSON_PATH_RE.test(pathname) || isLocal);
  return isStaticJson ? '' : null;
}

function isStreamingMediaResponse(details, { allowLocalHttp = false } = {}) {
  if (!details || String(details.method || 'GET').toUpperCase() !== 'GET') return false;
  const status = Number(details.statusCode);
  if (status !== 200 && status !== 206) return false;
  if (!details.responseHeaders || headerHas(details.responseHeaders, 'set-cookie')) return false;

  let parsed;
  try {
    parsed = new URL(String(details.url || ''));
  } catch {
    return false;
  }
  const isHttps = parsed.protocol === 'https:';
  const isLocal = allowLocalHttp && isLocalTestHost(parsed.hostname);
  if (!isHttps && !(isLocal && parsed.protocol === 'http:')) return false;
  if (!isTikTokAssetHost(parsed.hostname) && !isLocal) return false;

  const mime = normalizeMime(headerGet(details.responseHeaders, 'content-type'));
  if (mime.startsWith('image/') || mime === 'text/html' || mime === 'application/xhtml+xml') {
    return false;
  }

  const type = String(details.resourceType || '').toLowerCase();
  const pathname = parsed.pathname || '/';
  return (
    type === 'media' ||
    status === 206 ||
    STREAMING_MIME_RE.test(mime) ||
    MEDIA_EXT_RE.test(pathname) ||
    STREAMING_MEDIA_PATH_RE.test(pathname)
  );
}

function markSkipped(id) {
  if (id === undefined || id === null) return;
  if (skippedRequestIds.size >= MAX_TRACKED_SKIP_IDS) {
    const oldest = skippedRequestIds.values().next().value;
    if (oldest !== undefined) skippedRequestIds.delete(oldest);
  }
  skippedRequestIds.add(id);
}

/** Отслеживаем запросы с Range/Authorization/no-store, чтобы не кэшировать их ответы. */
function noteRequest(details) {
  if (!isEnabledForSession() || !details) return;
  if (String(details.method || 'GET').toUpperCase() !== 'GET') return;
  if (destinationForDetails(details) === null) return;

  const headers = details.requestHeaders;
  const cc = headerGet(headers, 'cache-control').toLowerCase();
  if (
    headerHas(headers, 'range') ||
    headerHas(headers, 'authorization') ||
    /\bno-store\b/.test(cc)
  ) {
    markSkipped(details.id);
  }
}

function finishRequest(id) {
  if (id !== undefined && id !== null) skippedRequestIds.delete(id);
}

function noteCompleted(details) {
  finishRequest(details?.id);
  if (!isEnabledForSession() || !details) return;
  if (String(details.method || 'GET').toUpperCase() !== 'GET') return;

  const destination = destinationForDetails(details);
  if (destination === null) return;
  if (
    !isCacheableStaticRequest(
      { url: details.url, method: details.method, destination, headers: {} },
      { allowLocalHttp: allowLocalHttpInTests() },
    )
  ) {
    return;
  }

  if (details.fromCache) sessionStats.hits += 1;
  else if (Number(details.statusCode) === 200) sessionStats.misses += 1;
  else return;

  logger.throttled('web-cache-stats', 15000, 'DEBUG', 'web-cache', 'static cache stats', {
    ...sessionStats,
  });
}

/**
 * Усиливает `Cache-Control` на ответах статических ресурсов TikTok/CDN,
 * чтобы Chromium хранил их на диске и обновлял через SWR, не перехватывая https://.
 * Потоковые видео/аудио фрагменты помечаются `no-store`, чтобы не вытеснять статику.
 */
function applyResponseHeaders(details) {
  if (!details) return false;
  const id = details.id;
  const wasSkipped = id !== undefined && id !== null && skippedRequestIds.delete(id);

  if (!isEnabledForSession()) return false;
  if (String(details.method || 'GET').toUpperCase() !== 'GET') return false;
  if (!details.responseHeaders) return false;

  const allowLocalHttp = allowLocalHttpInTests();
  // Видеопотоки часто несут Range (wasSkipped=true) и статус 206, поэтому отсекаем их
  // до проверки wasSkipped/200, чтобы одноразовые медиафайлы не забивали общий кэш Chromium.
  if (isStreamingMediaResponse(details, { allowLocalHttp })) {
    deleteHeaderInsensitive(details.responseHeaders, 'cache-control');
    deleteHeaderInsensitive(details.responseHeaders, 'pragma');
    deleteHeaderInsensitive(details.responseHeaders, 'expires');
    deleteHeaderInsensitive(details.responseHeaders, 'age');
    details.responseHeaders['Cache-Control'] = ['no-store'];
    sessionStats.videoNoStore += 1;
    return true;
  }

  if (wasSkipped || Number(details.statusCode) !== 200) return false;

  const destination = destinationForDetails(details);
  if (destination === null) return false;

  if (
    !isCacheableStaticRequest(
      { url: details.url, method: details.method, destination, headers: {} },
      { allowLocalHttp },
    )
  ) {
    return false;
  }

  if (!isCacheableStaticResponse(details.url, details.statusCode, details.responseHeaders)) {
    return false;
  }

  const origCc = headerGet(details.responseHeaders, 'cache-control').toLowerCase();
  if (/\b(?:no-store|private)\b/.test(origCc)) return false;

  const policy = computeCachePolicy(details.url, details.responseHeaders);
  const overrideMutableSec = Number(process.env.OCTO_WEB_CACHE_MUTABLE_SEC);
  const freshSec =
    !policy.immutable && allowLocalHttp && overrideMutableSec > 0
      ? Math.max(1, Math.round(overrideMutableSec))
      : Math.max(1, Math.round(policy.freshForMs / 1000));
  const swrSec = Math.round(MAX_REVALIDATE_MS / 1000);
  const nextCc = policy.immutable
    ? `public, max-age=${freshSec}, immutable`
    : `public, max-age=${freshSec}, stale-while-revalidate=${swrSec}`;

  deleteHeaderInsensitive(details.responseHeaders, 'cache-control');
  deleteHeaderInsensitive(details.responseHeaders, 'pragma');
  deleteHeaderInsensitive(details.responseHeaders, 'expires');
  deleteHeaderInsensitive(details.responseHeaders, 'age');
  details.responseHeaders['Cache-Control'] = [nextCc];
  return true;
}

function attachSession(ses) {
  if (!ses || attachedSessions.has(ses)) return false;
  attachedSessions.add(ses);

  if (process.env.OCTO_E2E === '1' && process.env.OCTO_WEB_CACHE !== '1') {
    return false;
  }

  trackedSessions.add(ses);
  // Зачищаем старую папку дискового кэша из предыдущих dev-сборок: теперь
  // статические ресурсы хранит встроенный HTTP-кэш Chromium.
  fs.promises.rm(cacheDir(), { recursive: true, force: true }).catch(() => {});

  // На случай горячего переключения со старого обработчика снимаем https-перехват.
  try {
    if (ses.protocol?.isProtocolHandled?.('https')) {
      ses.protocol.unhandle('https');
    }
  } catch {
    /* протокол не зарегистрирован */
  }

  logger.info(
    'web-cache',
    ctx.webCache === false ? 'session cache registered (disabled)' : 'session cache attached',
  );
  return true;
}

function activeOrTrackedSessions() {
  const list = [...trackedSessions];
  if (list.length > 0) return list;
  try {
    const part = require('./profiles').activePartition() || PARTITION;
    return [session.fromPartition(part)];
  } catch {
    return [];
  }
}

async function clearSessionHttpCaches() {
  const sessions = activeOrTrackedSessions();
  await Promise.all(sessions.map((ses) => ses.clearCache?.().catch(() => {})));
}

/** Разовая очистка раздутого видеопотоками HTTP-кэша (> 320 МБ) перед первой загрузкой. */
async function prepareSessionCache(ses) {
  if (!ses || !isEnabledForSession() || process.env.OCTO_E2E === '1') return false;
  if (preparedCacheSessions.has(ses)) return false;
  preparedCacheSessions.add(ses);
  try {
    const bytes = Number(await ses.getCacheSize?.()) || 0;
    if (bytes > BLOATED_CACHE_BYTES) {
      await ses.clearCache?.();
      logger.info('web-cache', 'purged bloated HTTP cache', {
        previousBytes: bytes,
        limitBytes: BLOATED_CACHE_BYTES,
      });
      return true;
    }
  } catch {
    /* сессия ещё не готова */
  }
  return false;
}

function resetSessionStats() {
  sessionStats.hits = 0;
  sessionStats.misses = 0;
  sessionStats.videoNoStore = 0;
}

function sync() {
  ctx.webCache = readState().webCache !== false;
}

function init() {
  sync();
}

function setEnabled(value) {
  const next = value !== false;
  if (ctx.webCache === next) return next;
  ctx.webCache = next;
  if (!next) {
    resetSessionStats();
    clearSessionHttpCaches().catch(() => {});
  }
  writeState({ webCache: next });
  logger.info('web-cache', 'toggled', { enabled: next });
  pushState();
  toast(next ? 'Кэширование элементов TikTok включено' : 'Кэширование элементов TikTok выключено');
  return next;
}

async function statsAsync() {
  let bytes = 0;
  for (const ses of activeOrTrackedSessions()) {
    try {
      bytes += Number(await ses.getCacheSize?.()) || 0;
    } catch {
      /* сессия ещё не готова */
    }
  }
  return {
    count: 0,
    bytes,
    dir: cacheDir(),
  };
}

async function clear() {
  skippedRequestIds.clear();
  resetSessionStats();
  try {
    await clearSessionHttpCaches();
    await fs.promises.rm(cacheDir(), { recursive: true, force: true });
  } catch (err) {
    logger.warn('web-cache', 'clear failed', err?.message);
    return { ok: false, error: err?.message };
  }
  logger.info('web-cache', 'cache cleared');
  return { ok: true };
}

function flushSync() {}

module.exports = {
  init,
  sync,
  setEnabled,
  attachSession,
  prepareSessionCache,
  noteRequest,
  finishRequest,
  noteCompleted,
  applyResponseHeaders,
  statsAsync,
  clear,
  flushSync,
  isTikTokAssetHost,
  isCacheableStaticRequest,
  isCacheableStaticResponse,
  isStreamingMediaResponse,
  shouldBypassCacheRead,
  computeCachePolicy,
  extractStoredHeaders,
  corsMatchesRequest,
  hashUrl,
  cacheDir,
  MAX_CACHE_BYTES,
  BLOATED_CACHE_BYTES,
  MAX_ITEM_BYTES,
  MAX_ENTRIES,
};
