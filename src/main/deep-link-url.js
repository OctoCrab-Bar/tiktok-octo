'use strict';

const { isTikTokUrl } = require('./shared');

/** Разбор ссылок tiktok-octo:// и argv без зависимостей от Electron. */

const PROTOCOL = 'tiktok-octo';
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i;

function decodePluginDeepLink(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > 4096 || !raw.startsWith(`${PROTOCOL}://`)) return null;
  const pathPart = raw.slice(`${PROTOCOL}://`.length).split(/[?#]/, 1)[0];
  if (/(?:^|\/)\.\.(?:\/|$)/.test(pathPart)) return null;
  try {
    const parsed = new URL(raw);
    if (String(parsed.hostname || '').toLowerCase() !== 'plugin') return null;
    const segments = String(parsed.pathname || '')
      .replace(/^\/+/, '')
      .split('/');
    const pluginId = decodeURIComponent(segments.shift() || '');
    if (!PLUGIN_ID_RE.test(pluginId)) return null;
    const subPath = '/' + segments.map((s) => decodeURIComponent(s)).join('/');
    const query = {};
    let keyCount = 0;
    for (const [k, v] of parsed.searchParams.entries()) {
      if (keyCount >= 32) break;
      if (!Object.prototype.hasOwnProperty.call(query, k)) keyCount += 1;
      query[String(k).slice(0, 64)] = String(v).slice(0, 1024);
    }
    return {
      pluginId,
      path: subPath.slice(0, 512),
      query,
      hash: String(parsed.hash || '').slice(0, 256),
      rawUrl: raw,
    };
  } catch {
    return null;
  }
}

function pluginDeepLinkFromArgv(argv) {
  for (const value of argv || []) {
    const parsed = decodePluginDeepLink(value);
    if (parsed) return parsed;
  }
  return null;
}

function normalizeTikTokHttp(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'tiktok.com' || parsed.hostname.endsWith('.tiktok.com'))
    ) {
      parsed.protocol = 'https:';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

function decodeArgument(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const raw = value.trim();

  if (raw.startsWith(`${PROTOCOL}://`)) {
    try {
      const url = new URL(raw);
      const target = url.searchParams.get('url');
      if (target) return normalizeTikTokHttp(target);
      const host = url.hostname;
      if (!host) return '';
      return `https://${host}${url.pathname}${url.search}${url.hash}`;
    } catch {
      return '';
    }
  }

  return normalizeTikTokHttp(raw);
}

function targetFromArgv(argv) {
  for (const value of argv || []) {
    const url = decodeArgument(value);
    if (isTikTokUrl(url)) return url;
  }
  return '';
}

function externalHttpUrlFromArgv(argv) {
  for (const value of argv || []) {
    if (typeof value !== 'string') continue;
    const raw = value.trim();
    if (!raw || raw.startsWith('-') || raw.startsWith(`${PROTOCOL}://`)) continue;
    try {
      const url = new URL(raw);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      if (isTikTokUrl(normalizeTikTokHttp(url.href))) continue;
      return url.href;
    } catch {
      /* не URL */
    }
  }
  return '';
}

module.exports = {
  PROTOCOL,
  decodeArgument,
  targetFromArgv,
  externalHttpUrlFromArgv,
  decodePluginDeepLink,
  pluginDeepLinkFromArgv,
};
