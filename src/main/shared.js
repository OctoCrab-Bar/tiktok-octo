'use strict';

const path = require('node:path');

/**
 * Константы и предикаты, общие для main-процесса.
 *
 * Важно: preload работает в песочнице и не может требовать этот файл,
 * поэтому всё, что нужно мосту, дублируется там явно.
 */

// Тесты и отладка могут подменить стартовую страницу (см. OCTO_HOME_URL).
const HOME_URL = process.env.OCTO_HOME_URL || 'https://www.tiktok.com/foryou';

// Высота нашей собственной полосы заголовка (px).
const TITLEBAR_H = 50;

// Верхняя граница «хрома»: полоса заголовка, панель поиска и меню стикеров.
const MAX_CHROME_H = 480;

// Ширина боковой панели плагинов под кнопкой в шапке.
const PLUGINS_DRAWER_W = 320;

// Ширина боковой панели ИИ-агента «Окти».
const AGENT_DRAWER_W = 380;
const AGENT_DRAWER_WIDE_W = 540;

// Ширина боковой панели функций.
const PANEL_W = 300;

// Ширина кастомного левого меню навигации (развёрнутого и свёрнутого).
const SIDENAV_W = 240;
const SIDENAV_COLLAPSED_W = 72;

// Ширина панели чата: список переписок и узкий диалог помещаются целиком.
const CHAT_W = 420;

// Полоска между чатом и лентой: за неё тянем ширину чата.
const CHAT_HANDLE_W = 12;

// Отдельная persistent-сессия: логин и настройки сайта живут между запусками.
const PARTITION = 'persist:octo-tiktok';

// Базовый язык сессии и заголовка Accept-Language (см. session.js/region.js).
const DEFAULT_LOCALE = 'ru-RU';
const DEFAULT_ACCEPT_LANGUAGES = 'ru-RU,ru,en-US,en';
const DEFAULT_ACCEPT_LANGUAGE = 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7';

// Preload страницы TikTok: только подмена языка/часового пояса/геолокации.
// Ничего не отдаёт странице и не трогает contextIsolation.
const REGION_PRELOAD = path.join(__dirname, 'region-preload.js');

/**
 * TikTok и часть CDN отсекают неизвестные UA с токеном Electron,
 * поэтому представляемся обычным свежим Chrome.
 */
function buildUserAgent() {
  const chrome = process.versions.chrome || '128.0.0.0';
  const os =
    process.platform === 'darwin'
      ? 'Macintosh; Intel Mac OS X 10_15_7'
      : process.platform === 'win32'
        ? 'Windows NT 10.0; Win64; x64'
        : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
}

const CHROME_UA = buildUserAgent();

/**
 * OAuth-окна (Google, Apple, Facebook, X).
 *
 * Проверяем не только хост, но и путь: иначе любая ссылка на facebook.com
 * (пост, профиль) открывалась бы в маленьком popup вместо системного браузера.
 */
const AUTH_RULES = [
  {
    host: /^accounts\.google\.(?:[a-z]{2,3}|com\.[a-z]{2}|co\.[a-z]{2})$/,
    path: /^\/(?:o\/oauth2|oauth2|signin|v3\/signin|ServiceLogin|gsi|AccountChooser|InteractiveLogin|CheckCookie|AddSession|RotateCookies|Logout|ListAccounts|accounts\/SetSID)/i,
  },
  { host: 'appleid.apple.com', path: /^\/(?:auth|appleid|signin|account)/i },
  { host: 'idmsa.apple.com', path: /^\// },
  {
    host: /^(?:www\.|m\.|web\.|mbasic\.)?facebook\.com$/,
    path: /^\/(?:v\d+\.\d+\/dialog\/oauth|dialog\/oauth|login\.php|login\/|r\.php|reg\/|privacy\/consent|checkpoint)/i,
  },
  {
    host: /^(?:www\.|api\.)?twitter\.com$/,
    path: /^\/(?:i\/(?:oauth|flow\/(?:login|signup))|oauth|account)/i,
  },
  {
    host: /^(?:www\.|api\.)?x\.com$/,
    path: /^\/(?:i\/(?:oauth|flow\/(?:login|signup))|oauth|account)/i,
  },
  { host: /^(?:id|oauth|login)\.vk\.(?:com|ru)$/, path: /^\// },
  {
    host: /^(?:www\.|m\.)?vk\.(?:com|ru)$/,
    path: /^\/(?:login|auth|authorize|oauth|join|restore)/i,
  },
  { host: /^(?:kauth|accounts)\.kakao\.com$/, path: /^\// },
  { host: 'access.line.me', path: /^\// },
];

// Промежуточные хосты, на которые провайдеры OAuth перенаправляют уже открытое popup-окно
// во время входа (например, установка cookie YouTube / экран согласия Google).
const OAUTH_POPUP_HELPER_HOSTS = new Set([
  'accounts.youtube.com',
  'consent.google.com',
  'gds.google.com',
  'myaccount.google.com',
  'ogs.google.com',
  'apis.google.com',
  'gsa.apple.com',
  'iforgot.apple.com',
]);

/** @returns {URL | null} */
function parseUrl(rawUrl) {
  if (!rawUrl) return null;
  if (rawUrl instanceof URL) return rawUrl;
  try {
    return new URL(rawUrl);
  } catch {
    return null;
  }
}

function isTikTokUrl(rawUrl) {
  const url = parseUrl(rawUrl);
  if (!url || url.protocol !== 'https:') return false;
  return url.hostname === 'tiktok.com' || url.hostname.endsWith('.tiktok.com');
}

function isAuthUrl(rawUrl) {
  const url = parseUrl(rawUrl);
  if (!url || url.protocol !== 'https:') return false;
  return AUTH_RULES.some((rule) => {
    const hostOk =
      typeof rule.host === 'string' ? url.hostname === rule.host : rule.host.test(url.hostname);
    return hostOk && rule.path.test(url.pathname);
  });
}

/** Хост из списка OAuth-провайдеров, без проверки пути (для popup-окон). */
function isAuthHost(rawUrl) {
  const url = parseUrl(rawUrl);
  if (!url || url.protocol !== 'https:') return false;
  return AUTH_RULES.some((rule) =>
    typeof rule.host === 'string' ? url.hostname === rule.host : rule.host.test(url.hostname),
  );
}

/** Навигация, разрешённая внутри открытого OAuth popup-окна. */
function isOAuthPopupUrl(rawUrl) {
  if (/^about:blank$/i.test(String(rawUrl || '').trim())) return true;
  if (isTikTokUrl(rawUrl) || isAuthHost(rawUrl)) return true;
  const url = parseUrl(rawUrl);
  return Boolean(url && url.protocol === 'https:' && OAUTH_POPUP_HELPER_HOSTS.has(url.hostname));
}

/** Страницы входа, регистрации и паспорта TikTok. */
function isTikTokAuthUrl(rawUrl) {
  const url = parseUrl(rawUrl);
  if (!url || url.protocol !== 'https:') return false;
  if (!isTikTokUrl(rawUrl)) return false;
  if (/^(?:passport|login(?:-[a-z0-9]+)?\.)/i.test(url.hostname)) return true;
  return /^\/(?:login|signup|register|passport|auth|verify|oauth(?:line)?)(?:\/|$)/i.test(
    url.pathname,
  );
}

/** Ссылки, которые можно безопасно отдать системному браузеру. */
function isExternalUrl(rawUrl) {
  return /^(?:https?|mailto):/i.test(rawUrl || '');
}

/** Имя автора из адреса ролика: `tiktok.com/@name/video/123`. */
function authorFromUrl(rawUrl) {
  const url = parseUrl(rawUrl);
  if (!url) return '';
  const match = /^\/@([^/]+)/.exec(url.pathname);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]).slice(0, 80);
  } catch {
    return match[1].slice(0, 80);
  }
}

/** Внутри приложения живут только TikTok, OAuth-экраны и служебные схемы. */
function isInternalUrl(rawUrl) {
  return isTikTokUrl(rawUrl) || isAuthUrl(rawUrl) || /^about:blank$/i.test(rawUrl || '');
}

const GREASE_CHARS = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
const GREASE_VERSIONS = ['8', '99', '24'];
const BRAND_ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

/**
 * Список брендов Chrome в том же порядке, что формирует Chromium
 * (GenerateBrandVersionList/GetRandomOrder в user_agent_utils.cc).
 * Без него Sec-CH-UA не совпадает с navigator.userAgentData.brands.
 */
function browserBrands(fullVersion, { full = false } = {}) {
  const raw = String(fullVersion || '0');
  const major = raw.split('.')[0] || '0';
  const seed = Math.max(0, Number(major) || 0);
  const greaseBrand = `Not${GREASE_CHARS[seed % GREASE_CHARS.length]}A${
    GREASE_CHARS[(seed + 1) % GREASE_CHARS.length]
  }Brand`;
  const greaseVersion = `${GREASE_VERSIONS[seed % GREASE_VERSIONS.length]}${full ? '.0.0.0' : ''}`;
  const version = full ? raw : major;
  const base = [
    { brand: greaseBrand, version: greaseVersion },
    { brand: 'Chromium', version },
    { brand: 'Google Chrome', version },
  ];
  const order = BRAND_ORDERS[seed % BRAND_ORDERS.length];
  const out = new Array(base.length);
  for (let i = 0; i < order.length; i += 1) out[order[i]] = base[i];
  return out;
}

function formatBrandList(list) {
  return list.map((item) => `"${item.brand}";v="${item.version}"`).join(', ');
}

function parseAcceptLanguages(header) {
  const out = [];
  for (const part of String(header || '').split(',')) {
    const tag = part.split(';')[0].trim();
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

function clientHintValues(fullVersion = process.versions.chrome || '0') {
  const full = String(fullVersion || '0');
  const brands = browserBrands(full, { full: false });
  const fullVersionList = browserBrands(full, { full: true });
  const platform =
    process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux';
  return {
    brands,
    fullVersionList,
    ua: formatBrandList(brands),
    fullVersionListHeader: formatBrandList(fullVersionList),
    mobile: '?0',
    platform: `"${platform}"`,
    platformName: platform,
  };
}

/**
 * TikTok кладёт число непрочитанных в заголовок страницы — этого достаточно
 * для бейджа, не нужно лезть в DOM и приватные запросы.
 */
function parseUnreadCount(title) {
  if (!title) return 0;
  const leading = title.match(/^\s*\((\d+)\+?\)/);
  if (leading) return Number(leading[1]);
  const worded = title.match(/(\d+)\s*(?:new\s+)?(?:notifications?|уведомлен)/i);
  return worded ? Number(worded[1]) : 0;
}

module.exports = {
  HOME_URL,
  TITLEBAR_H,
  MAX_CHROME_H,
  PLUGINS_DRAWER_W,
  AGENT_DRAWER_W,
  AGENT_DRAWER_WIDE_W,
  PANEL_W,
  SIDENAV_W,
  SIDENAV_COLLAPSED_W,
  CHAT_W,
  CHAT_HANDLE_W,
  PARTITION,
  DEFAULT_LOCALE,
  DEFAULT_ACCEPT_LANGUAGES,
  DEFAULT_ACCEPT_LANGUAGE,
  REGION_PRELOAD,
  AUTH_RULES,
  CHROME_UA,
  parseUrl,
  isTikTokUrl,
  isTikTokAuthUrl,
  isAuthUrl,
  isAuthHost,
  isOAuthPopupUrl,
  isExternalUrl,
  authorFromUrl,
  isInternalUrl,
  parseUnreadCount,
  browserBrands,
  formatBrandList,
  parseAcceptLanguages,
  clientHintValues,
};
