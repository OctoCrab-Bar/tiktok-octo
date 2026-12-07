'use strict';

const { ctx } = require('../app-context');
const { isTikTokAuthUrl } = require('../shared');
const {
  isTikTokMediaUrl,
  isLoopbackHost,
  normalizeMime,
  classifyResource,
  moveRefererToMarker,
} = require('./media-guard');
const { fetchWithSafeRedirects } = require('./net-guard');
const { LIMITS } = require('./constants');
const logger = require('../logger');

const MAX_BUFFER = 300;
const AUTH_PATH_RE = /^\/(?:passport|oauth|login|logout|auth)(?:\/|$)/i;
const attachedSessions = new WeakSet();
let sessionBuffers = new WeakMap();
const recentRecordIds = new Map();
const resourceListeners = new Set();
const activeReasons = new Set();
let recordingActive = false;

function isSensitiveTikTokPath(urlObj) {
  if (!urlObj) return false;
  if (isTikTokAuthUrl(urlObj.href)) return true;
  return AUTH_PATH_RE.test(urlObj.pathname || '');
}

function setActiveReason(reason, active) {
  const key = String(reason || 'default');
  if (active) activeReasons.add(key);
  else activeReasons.delete(key);
  const nextActive = activeReasons.size > 0;
  if (recordingActive && !nextActive) {
    sessionBuffers = new WeakMap();
    recentRecordIds.clear();
  }
  recordingActive = nextActive;
}

function setActive(active) {
  setActiveReason('default', active);
}

function headerValue(headers, targetLower) {
  if (!headers || typeof headers !== 'object') return '';
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== targetLower) continue;
    if (Array.isArray(value)) return String(value[0] || '');
    return String(value || '');
  }
  return '';
}

function parseTotalLength(headers) {
  const range = headerValue(headers, 'content-range');
  if (range) {
    const match = /\/(\d+)\s*$/.exec(range);
    if (match) return Number(match[1]) || 0;
  }
  const len = headerValue(headers, 'content-length');
  return Number(len) || 0;
}

function getBuffer(ses) {
  if (!ses) return new Map();
  let map = sessionBuffers.get(ses);
  if (!map) {
    map = new Map();
    sessionBuffers.set(ses, map);
  }
  return map;
}

function pageUrlForDetails(details) {
  try {
    const wc = ctx.view?.webContents;
    if (wc && !wc.isDestroyed()) {
      if (!details?.webContentsId || details.webContentsId === wc.id) {
        return wc.getURL() || '';
      }
    }
    if (details?.webContentsId) {
      const tabs = require('../tabs');
      if (typeof tabs.allWebContents === 'function') {
        for (const tabWc of tabs.allWebContents()) {
          if (tabWc && !tabWc.isDestroyed() && tabWc.id === details.webContentsId) {
            return tabWc.getURL() || '';
          }
        }
      }
    }
  } catch {
    /* страница ещё не готова */
  }
  return '';
}

function recordDetails(ses, details, { fromCompleted = false } = {}) {
  if (!recordingActive) return null;
  if (!ses || !details || !details.url) return null;
  const chatWcId =
    ctx.chatView?.webContents && !ctx.chatView.webContents.isDestroyed()
      ? ctx.chatView.webContents.id
      : 0;
  if (chatWcId && details.webContentsId === chatWcId) return null;

  const rawUrl = String(details.url);
  if (!/^https?:/i.test(rawUrl)) return null;
  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return null;
  }
  const allowLocal = process.env.OCTO_E2E === '1';
  if (!isTikTokMediaUrl(parsedUrl, allowLocal) || isSensitiveTikTokPath(parsedUrl)) {
    return null;
  }

  const reqIdKey = details.id ? `${details.id}` : '';
  const alreadyRecorded = Boolean(reqIdKey && recentRecordIds.has(reqIdKey));
  if (reqIdKey && !alreadyRecorded) {
    recentRecordIds.set(reqIdKey, Date.now());
    while (recentRecordIds.size > 600) {
      const oldest = recentRecordIds.keys().next().value;
      if (oldest === undefined) break;
      recentRecordIds.delete(oldest);
    }
  }

  const mimeType = normalizeMime(headerValue(details.responseHeaders, 'content-type'));
  const resourceType = String(details.resourceType || 'other');
  const contentRange = headerValue(details.responseHeaders, 'content-range');
  const contentLength = parseTotalLength(details.responseHeaders);
  const kind = classifyResource(mimeType, resourceType, rawUrl);

  const entry = {
    id: String(details.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
    url: rawUrl,
    method: String(details.method || 'GET').toUpperCase(),
    status: Number(details.statusCode) || 0,
    resourceType,
    kind,
    mimeType,
    contentLength,
    contentRange,
    pageUrl: pageUrlForDetails(details),
    timestamp: Date.now(),
  };

  const buf = getBuffer(ses);
  const mapKey = `${entry.method}\0${rawUrl}`;
  const prev = buf.get(mapKey);
  if (prev) {
    entry.contentLength = entry.contentLength || prev.contentLength;
    entry.mimeType = entry.mimeType || prev.mimeType;
    entry.kind = entry.kind !== 'other' ? entry.kind : prev.kind;
    buf.delete(mapKey);
  }
  buf.set(mapKey, entry);
  while (buf.size > MAX_BUFFER) {
    const oldestKey = buf.keys().next().value;
    if (oldestKey === undefined) break;
    buf.delete(oldestKey);
  }

  if (fromCompleted && alreadyRecorded) {
    return entry;
  }

  for (const listener of [...resourceListeners]) {
    try {
      listener(ses, { ...entry });
    } catch {
      /* ошибка подписчика не ломает сетевой хук */
    }
  }
  return entry;
}

function attachSession(ses) {
  if (!ses || attachedSessions.has(ses)) return;
  attachedSessions.add(ses);
  const filter = { urls: ['https://*/*', 'http://127.0.0.1/*', 'http://localhost/*'] };
  ses.webRequest.onResponseStarted(filter, (details) => {
    recordDetails(ses, details, { fromCompleted: false });
  });
}

function recordCompleted(ses, details) {
  if (!ses || !attachedSessions.has(ses)) return;
  recordDetails(ses, details, { fromCompleted: true });
}

function matchesFilter(item, filter = {}) {
  if (!filter || typeof filter !== 'object') return true;
  if (typeof filter.since === 'number' && item.timestamp < filter.since) return false;
  if (filter.kind && filter.kind !== 'all') {
    if (filter.kind === 'media') {
      if (item.kind !== 'video' && item.kind !== 'audio') return false;
    } else if (item.kind !== filter.kind) {
      return false;
    }
  }
  if (typeof filter.mimePrefix === 'string' && filter.mimePrefix.trim()) {
    const prefix = filter.mimePrefix.trim().toLowerCase();
    if (!item.mimeType.startsWith(prefix)) return false;
  }
  if (typeof filter.host === 'string' && filter.host.trim()) {
    const wanted = filter.host.trim().toLowerCase();
    try {
      const host = new URL(item.url).hostname.toLowerCase();
      if (host !== wanted && !host.endsWith(`.${wanted}`)) return false;
    } catch {
      return false;
    }
  }
  if (typeof filter.urlIncludes === 'string' && filter.urlIncludes) {
    if (!item.url.includes(filter.urlIncludes)) return false;
  }
  return true;
}

function getResources(ses, filter = {}, minTimestamp = 0) {
  const buf = Array.from(getBuffer(ses).values());
  const effectiveFilter = {
    ...(filter && typeof filter === 'object' ? filter : {}),
    since: Math.max(Number(filter?.since) || 0, Number(minTimestamp) || 0),
  };
  const limit = Math.min(200, Math.max(1, Number(filter?.limit) || 100));
  const out = [];
  for (let i = buf.length - 1; i >= 0 && out.length < limit; i -= 1) {
    const item = buf[i];
    if (matchesFilter(item, effectiveFilter)) {
      out.push({ ...item });
    }
  }
  return out;
}

function onResourceEvent(listener) {
  if (typeof listener !== 'function') return () => {};
  resourceListeners.add(listener);
  return () => resourceListeners.delete(listener);
}

function parseRequestBody(rawBody) {
  const maxMb = Math.round(LIMITS.networkRequestBytes / 1024 / 1024);
  if (rawBody === undefined || rawBody === null) return { ok: true, body: undefined };
  if (Buffer.isBuffer(rawBody)) {
    if (rawBody.length > LIMITS.networkRequestBytes) {
      return { ok: false, error: `Тело запроса больше ${maxMb} МБ` };
    }
    return { ok: true, body: rawBody };
  }
  if (rawBody instanceof Uint8Array || ArrayBuffer.isView(rawBody)) {
    const buf = Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
    if (buf.length > LIMITS.networkRequestBytes) {
      return { ok: false, error: `Тело запроса больше ${maxMb} МБ` };
    }
    return { ok: true, body: buf };
  }
  if (rawBody instanceof ArrayBuffer) {
    const buf = Buffer.from(rawBody);
    if (buf.length > LIMITS.networkRequestBytes) {
      return { ok: false, error: `Тело запроса больше ${maxMb} МБ` };
    }
    return { ok: true, body: buf };
  }
  if (typeof rawBody === 'object' && typeof rawBody.base64 === 'string') {
    const maxB64 = Math.ceil((LIMITS.networkRequestBytes * 4) / 3) + 8;
    if (rawBody.base64.length > maxB64) {
      return { ok: false, error: `Тело запроса больше ${maxMb} МБ` };
    }
    const buf = Buffer.from(rawBody.base64, 'base64');
    if (buf.length > LIMITS.networkRequestBytes) {
      return { ok: false, error: `Тело запроса больше ${maxMb} МБ` };
    }
    return { ok: true, body: buf };
  }
  let text;
  if (typeof rawBody === 'string') {
    text = rawBody;
  } else {
    try {
      text = JSON.stringify(rawBody);
    } catch {
      return { ok: false, error: 'Тело запроса не сериализуется в JSON' };
    }
    if (typeof text !== 'string') {
      return { ok: false, error: 'Тело запроса не сериализуется в JSON' };
    }
  }
  if (Buffer.byteLength(text, 'utf8') > LIMITS.networkRequestBytes) {
    return { ok: false, error: `Тело запроса больше ${maxMb} МБ` };
  }
  return { ok: true, body: text };
}

async function handleSessionFetch(
  entry,
  payload,
  { hasPermissionFn, checkRateLimitFn, rateLimitedFn },
) {
  if (!hasPermissionFn(entry, 'page:session')) {
    return {
      ok: false,
      error: 'Нет разрешения page:session',
      code: 'PERMISSION_DENIED',
      permission: 'page:session',
    };
  }
  if (checkRateLimitFn) {
    const rl = checkRateLimitFn(entry, 'sessionCalls', 240, 60_000);
    if (rl.limited) {
      return {
        ok: false,
        error: 'Слишком много сессионных запросов',
        code: 'RATE_LIMITED',
        retryAfterMs: rl.retryAfterMs,
      };
    }
  } else if (rateLimitedFn && rateLimitedFn(entry, 'sessionCalls', 240, 60_000)) {
    return { ok: false, error: 'Слишком много сессионных запросов', code: 'RATE_LIMITED' };
  }

  const rawUrl = typeof payload?.url === 'string' ? payload.url.trim() : '';
  let urlObj;
  try {
    urlObj = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Некорректный URL' };
  }

  const allowLocal = Boolean(entry.record?.dev || process.env.OCTO_E2E === '1');
  if (!isTikTokMediaUrl(urlObj, allowLocal)) {
    logger.warn('plugin-session', 'blocked non-tiktok session fetch', {
      id: entry.id,
      url: logger.sanitizeUrl(urlObj.href),
    });
    return { ok: false, error: 'Сессионные запросы разрешены только к tiktok.com и его CDN' };
  }
  if (isSensitiveTikTokPath(urlObj)) {
    logger.warn('plugin-session', 'blocked sensitive auth session fetch', {
      id: entry.id,
      url: logger.sanitizeUrl(urlObj.href),
    });
    return { ok: false, error: 'Сессионные запросы к адресам авторизации запрещены' };
  }

  const method = String(payload?.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return { ok: false, error: 'Метод не разрешён' };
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
  const hasReferer = Object.keys(headers).some((key) => key.toLowerCase() === 'referer');
  if (!hasReferer && (method === 'GET' || method === 'HEAD')) {
    headers.Referer = 'https://www.tiktok.com/';
  }
  moveRefererToMarker(headers);

  const parsedBody = parseRequestBody(payload?.body);
  if (!parsedBody.ok) return { ok: false, error: parsedBody.error };

  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) {
    return { ok: false, error: 'Страница ещё не готова' };
  }

  const redirectMode = payload?.redirect === 'manual' ? 'manual' : 'follow';
  const responseType = ['text', 'json', 'bytes', 'base64'].includes(payload?.responseType)
    ? payload.responseType
    : 'text';
  const timeoutMs = Math.min(120_000, Math.max(1000, Number(payload?.timeoutMs) || 30_000));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const { response, finalUrl } = await fetchWithSafeRedirects(
      (nextUrl, init) => wc.session.fetch(nextUrl, init),
      urlObj.toString(),
      {
        method,
        headers,
        body: method !== 'GET' && method !== 'HEAD' ? parsedBody.body : undefined,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'include',
        redirectMode,
        maxHops: 5,
        allowLocal,
        isUrlAllowed: (candidate) => {
          if (
            !isTikTokMediaUrl(candidate, allowLocal) &&
            !(allowLocal && candidate.protocol === 'http:' && isLoopbackHost(candidate.hostname))
          ) {
            throw Object.assign(new Error('Редирект увёл за пределы tiktok.com и его CDN'), {
              code: 'HOST_DENIED',
            });
          }
          if (isSensitiveTikTokPath(candidate)) {
            throw Object.assign(new Error('Редирект увёл на адрес авторизации'), {
              code: 'HOST_DENIED',
            });
          }
          return true;
        },
      },
    );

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
            return { ok: false, error: `Ответ больше ${maxRespMb} МБ` };
          }
          chunks.push(Buffer.from(value));
        }
      } else {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > LIMITS.networkResponseBytes) {
          return { ok: false, error: `Ответ больше ${maxRespMb} МБ` };
        }
        total = buffer.length;
        chunks.push(buffer);
      }
    }

    const rawBuffer = chunks.length ? Buffer.concat(chunks, total) : Buffer.alloc(0);
    const responseHeaders = {};
    response.headers.forEach((value, key) => {
      if (/^set-cookie2?$/i.test(key)) return;
      responseHeaders[key] = value;
    });

    const mimeType = normalizeMime(response.headers.get('content-type'));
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

    logger.info('plugin-session', 'session fetch completed', {
      id: entry.id,
      method,
      status: response.status,
      size: total,
      url: logger.sanitizeUrl(finalUrl.toString()),
    });

    return { ok: true, result: out };
  } catch (err) {
    return {
      ok: false,
      error: `Сессия: ${err.name === 'AbortError' ? 'таймаут' : err.message}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  classifyResource,
  setActive,
  setActiveReason,
  attachSession,
  recordCompleted,
  getResources,
  onResourceEvent,
  handleSessionFetch,
  parseRequestBody,
};
