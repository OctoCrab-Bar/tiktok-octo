'use strict';

/**
 * Чистые проверки URL, MIME-типов, magic bytes и классификации ресурсов.
 * Вынесены отдельно от Electron-модулей для unit-тестов без Electron.
 */

const TIKTOK_MEDIA_HOST_RE =
  /(?:^|\.)(?:tiktok\.com|tiktokcdn(?:-[a-z0-9]+)?\.com|tiktokv(?:-[a-z0-9]+)?\.com|tiktokw\.us|ibyteimg\.com|muscdn\.com|byteoversea\.com|ttwstatic\.com)$/i;

function isLoopbackHost(hostname) {
  const value = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return value === '127.0.0.1' || value === 'localhost' || value === '::1';
}

function isTikTokMediaUrl(parsedUrl, allowLocal = false) {
  if (!parsedUrl) return false;
  let url = parsedUrl;
  if (typeof parsedUrl === 'string') {
    try {
      url = new URL(parsedUrl);
    } catch {
      return false;
    }
  }
  if (allowLocal && url.protocol === 'http:' && isLoopbackHost(url.hostname)) return true;
  if (url.protocol !== 'https:') return false;
  return TIKTOK_MEDIA_HOST_RE.test(url.hostname);
}

function normalizeMime(raw) {
  return String(raw || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

function isGenericMime(mime) {
  return !mime || mime === 'application/octet-stream' || mime === 'binary/octet-stream';
}

function detectSniffedMime(chunk) {
  if (!chunk || chunk.length === 0) return '';
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);

  const headText = buf.subarray(0, 128).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<head') ||
    headText.startsWith('<body') ||
    headText.startsWith('<script')
  ) {
    return 'text/html';
  }
  if (headText.startsWith('<?xml') || headText.startsWith('<error')) {
    return 'application/xml';
  }

  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (brand === 'M4A ' || brand === 'M4B ') return 'audio/mp4';
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1') return 'image/heic';
    if (brand === 'qt  ') return 'video/quicktime';
    return 'video/mp4';
  }
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'video/webm';
  }
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  if (
    (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'ID3') ||
    (buf.length >= 2 &&
      buf[0] === 0xff &&
      buf[1] !== 0xfe &&
      buf[1] !== 0xff &&
      (buf[1] & 0xe0) === 0xe0 &&
      (buf[1] & 0x18) !== 0x08 &&
      (buf[1] & 0x06) !== 0x00)
  ) {
    return 'audio/mpeg';
  }
  if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg';
  return '';
}

function matchesExpectedMime(actualMime, expected) {
  if (!expected) return true;
  const list = (Array.isArray(expected) ? expected : [expected])
    .map((item) =>
      String(item || '')
        .trim()
        .toLowerCase(),
    )
    .filter(Boolean);
  if (!list.length) return true;
  const actual = normalizeMime(actualMime);
  if (!actual) return false;
  return list.some((pattern) =>
    pattern.endsWith('/') ? actual.startsWith(pattern) : actual === pattern,
  );
}

function classifyResource(mimeType, resourceType, url = '') {
  const mime = normalizeMime(mimeType);
  const type = String(resourceType || '').toLowerCase();
  if (mime.startsWith('video/') || /\.(?:mp4|webm|m3u8|mpd|mov)(?:[?#]|$)/i.test(url)) {
    return 'video';
  }
  if (mime.startsWith('audio/') || /\.(?:mp3|m4a|ogg|aac|wav|opus)(?:[?#]|$)/i.test(url)) {
    return 'audio';
  }
  if (mime.includes('vtt') || mime.includes('subrip') || /\.(?:vtt|srt)(?:[?#]|$)/i.test(url)) {
    return 'subtitle';
  }
  if (mime.startsWith('image/') || type === 'image') {
    return 'image';
  }
  if (mime.includes('json') || type === 'xhr' || type === 'fetch' || /\/api\//i.test(url)) {
    return 'api';
  }
  if (type === 'media') {
    return 'video';
  }
  return 'other';
}

/**
 * Chromium не даёт выставить Referer прямо в session.fetch (ERR_BLOCKED_BY_CLIENT),
 * поэтому запрос несёт служебный заголовок, а webRequest.onBeforeSendHeaders
 * превращает его в настоящий Referer.
 */
const REFERER_MARKER = 'X-Octo-Referer';

/** Переносит Referer из входных заголовков плагина в служебный маркер. */
function moveRefererToMarker(headers) {
  if (!headers || typeof headers !== 'object') return headers;
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (lower === 'referer' || lower === REFERER_MARKER.toLowerCase()) {
      const value = headers[key];
      delete headers[key];
      if (typeof value === 'string' && value) headers[REFERER_MARKER] = value;
    }
  }
  return headers;
}

/** В onBeforeSendHeaders: убирает маркер и ставит Referer, если адрес корректный. */
function applyRefererMarker(requestHeaders) {
  if (!requestHeaders || typeof requestHeaders !== 'object') return false;
  const markerLower = REFERER_MARKER.toLowerCase();
  let value = '';
  for (const key of Object.keys(requestHeaders)) {
    if (key.toLowerCase() !== markerLower) continue;
    value = String(requestHeaders[key] || '');
    delete requestHeaders[key];
  }
  if (!value || value.length > 1000) return false;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  for (const key of Object.keys(requestHeaders)) {
    if (key.toLowerCase() === 'referer') delete requestHeaders[key];
  }
  requestHeaders.Referer = parsed.href;
  return true;
}

module.exports = {
  TIKTOK_MEDIA_HOST_RE,
  REFERER_MARKER,
  isLoopbackHost,
  isTikTokMediaUrl,
  normalizeMime,
  isGenericMime,
  detectSniffedMime,
  matchesExpectedMime,
  classifyResource,
  moveRefererToMarker,
  applyRefererMarker,
};
