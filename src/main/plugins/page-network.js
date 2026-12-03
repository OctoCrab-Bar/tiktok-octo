'use strict';

const { ctx } = require('../app-context');
const {
  isTikTokMediaUrl,
  isLoopbackHost,
  normalizeMime,
  classifyResource,
  moveRefererToMarker,
} = require('./media-guard');
const { LIMITS } = require('./constants');
const logger = require('../logger');

const MAX_BUFFER = 300;
const attachedSessions = new WeakSet();
const sessionBuffers = new WeakMap();
const resourceListeners = new Set();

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
  if (!ses) return [];
  let list = sessionBuffers.get(ses);
  if (!list) {
    list = [];
    sessionBuffers.set(ses, list);
  }
  return list;
}

function pageUrlForDetails(details) {
  try {
    const wc = ctx.view?.webContents;
    if (wc && !wc.isDestroyed()) {
      if (!details?.webContentsId || details.webContentsId === wc.id) {
        return wc.getURL() || '';
      }
    }
  } catch {
    /* страница ещё не готова */
  }
  return '';
}

function recordDetails(ses, details) {
  if (!ses || !details || !details.url) return null;
  const rawUrl = String(details.url);
  if (!/^https?:/i.test(rawUrl)) return null;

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
  const existingIdx = buf.findIndex((item) => item.url === rawUrl && item.method === entry.method);
  if (existingIdx >= 0) {
    const prev = buf[existingIdx];
    entry.contentLength = entry.contentLength || prev.contentLength;
    entry.mimeType = entry.mimeType || prev.mimeType;
    entry.kind = entry.kind !== 'other' ? entry.kind : prev.kind;
    buf.splice(existingIdx, 1);
  }
  buf.push(entry);
  if (buf.length > MAX_BUFFER) {
    buf.splice(0, buf.length - MAX_BUFFER);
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
    recordDetails(ses, details);
  });
}

function recordCompleted(ses, details) {
  if (!ses || !attachedSessions.has(ses)) return;
  recordDetails(ses, details);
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
  const buf = getBuffer(ses);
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
  if (rawBody === undefined || rawBody === null) return { ok: true, body: undefined };
  if (Buffer.isBuffer(rawBody)) {
    if (rawBody.length > LIMITS.networkRequestBytes) {
      return { ok: false, error: 'Тело запроса больше 10 МБ' };
    }
    return { ok: true, body: rawBody };
  }
  if (rawBody instanceof Uint8Array || ArrayBuffer.isView(rawBody)) {
    const buf = Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
    if (buf.length > LIMITS.networkRequestBytes) {
      return { ok: false, error: 'Тело запроса больше 10 МБ' };
    }
    return { ok: true, body: buf };
  }
  if (rawBody instanceof ArrayBuffer) {
    const buf = Buffer.from(rawBody);
    if (buf.length > LIMITS.networkRequestBytes) {
      return { ok: false, error: 'Тело запроса больше 10 МБ' };
    }
    return { ok: true, body: buf };
  }
  if (typeof rawBody === 'object' && typeof rawBody.base64 === 'string') {
    const buf = Buffer.from(rawBody.base64, 'base64');
    if (buf.length > LIMITS.networkRequestBytes) {
      return { ok: false, error: 'Тело запроса больше 10 МБ' };
    }
    return { ok: true, body: buf };
  }
  const text = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody);
  if (Buffer.byteLength(text, 'utf8') > LIMITS.networkRequestBytes) {
    return { ok: false, error: 'Тело запроса больше 10 МБ' };
  }
  return { ok: true, body: text };
}

async function handleSessionFetch(entry, payload, { hasPermissionFn, rateLimitedFn }) {
  if (!hasPermissionFn(entry, 'page:session')) {
    return { ok: false, error: 'Нет разрешения page:session' };
  }
  if (rateLimitedFn(entry, 'sessionCalls', 60, 60_000)) {
    return { ok: false, error: 'Слишком много сессионных запросов' };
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

  const method = String(payload?.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return { ok: false, error: 'Метод не разрешён' };
  }

  const headers = {};
  if (payload?.headers && typeof payload.headers === 'object') {
    for (const [key, value] of Object.entries(payload.headers).slice(0, 30)) {
      if (typeof value !== 'string' || value.length > 2000) continue;
      if (/^(?:cookie|host|content-length|transfer-encoding)$/i.test(key)) continue;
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

  try {
    let currentUrl = urlObj;
    let response = null;
    for (let hop = 0; hop <= 5; hop += 1) {
      response = await wc.session.fetch(currentUrl.toString(), {
        method: hop === 0 ? method : 'GET',
        headers,
        body: hop === 0 && method !== 'GET' && method !== 'HEAD' ? parsedBody.body : undefined,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'include',
        redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400 && redirectMode === 'follow') {
        const loc = response.headers.get('location');
        if (!loc || hop === 5) {
          return { ok: false, error: 'Слишком много редиректов' };
        }
        let nextUrl;
        try {
          nextUrl = new URL(loc, currentUrl);
        } catch {
          return { ok: false, error: 'Некорректный URL редиректа' };
        }
        if (!isTikTokMediaUrl(nextUrl, allowLocal)) {
          return { ok: false, error: 'Редирект увёл за пределы tiktok.com и его CDN' };
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    const finalUrl = new URL(response.url || currentUrl.toString());
    if (
      !isTikTokMediaUrl(finalUrl, allowLocal) &&
      !(allowLocal && finalUrl.protocol === 'http:' && isLoopbackHost(finalUrl.hostname))
    ) {
      return { ok: false, error: 'Редирект увёл за пределы tiktok.com и его CDN' };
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
            return { ok: false, error: 'Ответ больше 32 МБ' };
          }
          chunks.push(Buffer.from(value));
        }
      } else {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > LIMITS.networkResponseBytes) {
          return { ok: false, error: 'Ответ больше 32 МБ' };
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
  attachSession,
  recordCompleted,
  getResources,
  onResourceEvent,
  handleSessionFetch,
  parseRequestBody,
};
