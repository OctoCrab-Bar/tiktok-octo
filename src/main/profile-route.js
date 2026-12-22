'use strict';

const { isTikTokUrl, isTikTokAuthUrl } = require('./shared');

/**
 * Определение и кэш маршрута собственного профиля TikTok + предикаты
 * свежести для страниц и API профиля.
 *
 * Когда на текущей странице нет скрытой нативной ссылки `[data-e2e="nav-profile"]`
 * (например, на `/login`, `/upload`, `/live` или до гидрации), приложение не
 * должно уводить авторизованного пользователя на `/login` («Вы уже вошли,
 * повторять не нужно»).
 */

const AUTH_COOKIE_NAMES = new Set(['sessionid', 'sessionid_ss', 'sid_tt', 'uid_tt']);

const RESERVED_HANDLES = new Set([
  'login',
  'signup',
  'register',
  'passport',
  'auth',
  'verify',
  'foryou',
  'explore',
  'following',
  'friends',
  'live',
  'messages',
  'inbox',
  'upload',
  'search',
  'setting',
  'settings',
  'profile',
  'short-drama',
  'miniseries',
  'drama',
  'business-suite',
  'creator-center',
  'tiktokstudio',
]);

const NO_CACHE_HEADERS = 'Cache-Control: no-cache\nPragma: no-cache\n';

const knownPaths = new Map();
const pendingRedirects = new WeakSet();

/**
 * Извлекает нормализованный путь вида `/@handle` из пути, URL или имени.
 * Отбрасывает пути роликов/эфиров (`/@user/video/...`, `/@user/live`) и
 * служебные сегменты, которые не могут быть профилем пользователя.
 */
function normalizeProfilePath(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';

  let candidate = text;
  if (/^https?:\/\//i.test(text)) {
    if (!isTikTokUrl(text)) return '';
    try {
      candidate = new URL(text).pathname;
    } catch {
      return '';
    }
  } else {
    candidate = text.split(/[?#]/)[0];
  }

  if (candidate.startsWith('@')) candidate = `/${candidate}`;
  else if (!candidate.startsWith('/')) candidate = `/@${candidate}`;

  const match = /^\/@([a-zA-Z0-9._]{1,64})(?:\/(.*))?$/.exec(candidate);
  if (!match) return '';
  if (match[2]) return '';

  const handle = match[1];
  if (RESERVED_HANDLES.has(handle.toLowerCase())) return '';
  return `/@${handle}`;
}

function getKnownProfilePath(partition) {
  if (!partition) return '';
  return knownPaths.get(partition) || '';
}

function setKnownProfilePath(partition, raw) {
  if (!partition) return '';
  const normalized = normalizeProfilePath(raw);
  if (!normalized) return '';
  knownPaths.set(partition, normalized);
  return normalized;
}

function clearKnownProfilePath(partition) {
  if (!partition) return;
  knownPaths.delete(partition);
}

function setPendingRedirect(wc, value) {
  if (!wc) return;
  if (value) pendingRedirects.add(wc);
  else pendingRedirects.delete(wc);
}

function consumePendingRedirect(wc) {
  if (!wc || !pendingRedirects.has(wc)) return false;
  pendingRedirects.delete(wc);
  return true;
}

function hasPendingRedirect(wc) {
  return Boolean(wc && pendingRedirects.has(wc));
}

function isTikTokCookieDomain(domain) {
  const host = String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/^\./, '');
  return host === 'tiktok.com' || host.endsWith('.tiktok.com');
}

/** Все cookies TikTok в сессии, включая host-only на www.tiktok.com и .www.tiktok.com. */
async function listTikTokCookies(ses) {
  if (!ses || !ses.cookies || typeof ses.cookies.get !== 'function') return [];
  try {
    const cookies = await ses.cookies.get({});
    return Array.isArray(cookies)
      ? cookies.filter((cookie) => cookie && isTikTokCookieDomain(cookie.domain))
      : [];
  } catch {
    return [];
  }
}

async function hasAuthCookies(ses) {
  const cookies = await listTikTokCookies(ses);
  return cookies.some((cookie) => cookie && cookie.value && AUTH_COOKIE_NAMES.has(cookie.name));
}

function isProfilePageUrl(rawUrl) {
  if (!isTikTokUrl(rawUrl) || isTikTokAuthUrl(rawUrl)) return false;
  try {
    const pathname = new URL(rawUrl).pathname;
    return Boolean(normalizeProfilePath(pathname));
  } catch {
    return false;
  }
}

function isOwnProfileUrl(rawUrl, ownPath) {
  const normalizedOwn = normalizeProfilePath(ownPath);
  if (!normalizedOwn || !isTikTokUrl(rawUrl)) return false;
  try {
    const current = normalizeProfilePath(new URL(rawUrl).pathname);
    return Boolean(current && current.toLowerCase() === normalizedOwn.toLowerCase());
  } catch {
    return false;
  }
}

function isProfileDetailApiUrl(rawUrl) {
  if (!isTikTokUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      /^\/(?:api|tiktok)\/(?:v\d+\/)?user\/(?:detail|info)(?:\/|$)/i.test(parsed.pathname) ||
      /^\/node\/share\/user(?:\/|$)/i.test(parsed.pathname) ||
      /^\/passport\/(?:web\/)?account\/info(?:\/v\d+)?(?:\/|$)/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

function isProfileUpdateApiUrl(rawUrl) {
  if (!isTikTokUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    return /^\/(?:(?:api|tiktok|node\/share)\/(?:v\d+\/)?(?:update\/(?:profile|user)|user\/(?:profile\/)?update|commit\/user)|passport\/web\/(?:account\/info|user)\/update|aweme\/v\d+\/commit\/user)(?:\/|$)/i.test(
      parsed.pathname,
    );
  } catch {
    return false;
  }
}

/**
 * Скрипт для поиска собственного профиля в DOM и состоянии страницы TikTok.
 * Никогда не возвращает ссылки входа/регистрации как профиль пользователя.
 */
const PROBE_OWN_PROFILE_JS = `(() => {
  const cleanHandle = (raw) => {
    const text = String(raw || '').trim().replace(/^@+/, '');
    if (!/^[a-zA-Z0-9._]{1,64}$/.test(text)) return '';
    if (/^(?:login|signup|register|passport|auth|verify)$/i.test(text)) return '';
    return '/@' + text;
  };
  const pathFromHref = (href) => {
    if (!href) return '';
    try {
      const u = new URL(href, location.origin);
      if (u.hostname && u.hostname !== 'tiktok.com' && !u.hostname.endsWith('.tiktok.com')) return '';
      const m = /^\\/@([a-zA-Z0-9._]{1,64})(?:\\/?$)/.exec(u.pathname);
      return m ? cleanHandle(m[1]) : '';
    } catch {
      return '';
    }
  };
  const hrefOf = (el) => {
    if (!el) return '';
    const link = el.matches('a[href]') ? el : el.closest('a[href]') || el.querySelector('a[href]');
    return link ? link.getAttribute('href') || '' : '';
  };

  let profilePath = '';
  const navProfile = document.querySelector('[data-e2e="nav-profile"]');
  if (navProfile) {
    profilePath = pathFromHref(hrefOf(navProfile));
  }

  if (!profilePath) {
    const sideScopes = document.querySelectorAll(
      '[class*="DivSideNavContainer"], [data-octo-md3-surface="sidenav"], [data-octo-native-sidenav="1"], nav, aside',
    );
    for (const scope of sideScopes) {
      for (const el of scope.querySelectorAll('a, button, [role="button"]')) {
        if (el.id?.startsWith('octo-') || el.closest('[role="dialog"], [data-octo-md3-surface="drawer"]')) {
          continue;
        }
        const label = (el.getAttribute('aria-label') || el.textContent || '').trim();
        const candidatePath = pathFromHref(hrefOf(el));
        if (/^(?:profile|профиль)$/i.test(label) && candidatePath) {
          profilePath = candidatePath;
          break;
        }
        if (
          candidatePath &&
          !el.closest('[class*="DivUserContainer"], [class*="DivAccountItem"]') &&
          !/\\b(?:following|подписки)\\b/i.test(label)
        ) {
          profilePath = candidatePath;
          break;
        }
      }
      if (profilePath) break;
    }
  }

  if (!profilePath) {
    const headerLink = document.querySelector('[data-e2e="profile-icon"], header a[href^="/@"]');
    if (headerLink) profilePath = pathFromHref(hrefOf(headerLink));
  }

  if (!profilePath) {
    try {
      const uid =
        window.__UNIVERSAL_DATA_FOR_REHYDRATION__?.__DEFAULT_SCOPE__?.['webapp.app-context']?.user
          ?.uniqueId ||
        window.SIGI_STATE?.AppContext?.appContext?.user?.uniqueId ||
        '';
      if (uid) profilePath = cleanHandle(uid);
    } catch {
      /* нет данных гидрации */
    }
  }

  if (!profilePath && document.querySelector('[data-e2e="edit-profile-button"]')) {
    profilePath = pathFromHref(location.href);
  }

  return profilePath;
})()`;

async function probeProfileFromPage(wc) {
  if (!wc || wc.isDestroyed()) return '';
  try {
    const raw = await wc.executeJavaScript(PROBE_OWN_PROFILE_JS, false);
    return normalizeProfilePath(raw);
  } catch {
    return '';
  }
}

module.exports = {
  NO_CACHE_HEADERS,
  normalizeProfilePath,
  getKnownProfilePath,
  setKnownProfilePath,
  clearKnownProfilePath,
  setPendingRedirect,
  consumePendingRedirect,
  hasPendingRedirect,
  isTikTokCookieDomain,
  listTikTokCookies,
  hasAuthCookies,
  isProfilePageUrl,
  isOwnProfileUrl,
  isProfileDetailApiUrl,
  isProfileUpdateApiUrl,
  probeProfileFromPage,
};
