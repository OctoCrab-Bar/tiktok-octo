'use strict';

const { isTikTokUrl, isTikTokAuthUrl } = require('../shared');

const BLOCKED_NAV_PATH_RE = /^\/(?:logout|passport|link)(?:\/|$)/i;

/**
 * Безопасная навигация плагина.
 *
 * Разрешаем только https-страницы самого TikTok. Относительные пути
 * (/@user, /search?q=…) считаются страницами tiktok.com. Всё остальное —
 * null, чтобы плагин не мог увести приложение на внешний сайт.
 */
function normalizeTikTokUrl(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > 2000) return null;
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  if (text.startsWith('//')) return null;

  let candidate = text;
  if (candidate.startsWith('/')) candidate = `https://www.tiktok.com${candidate}`;

  let url;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:') return null;
  if (url.port) return null;
  if (url.username || url.password) return null;
  const href = url.toString();
  if (!isTikTokUrl(href)) return null;
  if (isTikTokAuthUrl(href) || BLOCKED_NAV_PATH_RE.test(url.pathname || '')) return null;
  return href;
}

module.exports = { normalizeTikTokUrl };
