'use strict';

const { ipcRenderer, webFrame, webUtils } = require('electron');

/**
 * Preload страницы TikTok для подмены региона.
 *
 * Он ничего не отдаёт странице и не даёт ей доступ к Node: contextIsolation и
 * sandbox остаются включёнными. Единственная задача — до выполнения скриптов
 * сайта подменить те сигналы региона, которые читает браузерный клиент:
 * язык navigator, часовой пояс Intl/Date и координаты геолокации.
 *
 * Функция ниже сериализуется в главный мир страницы, поэтому она не должна
 * ссылаться ни на что снаружи — только на переданный config.
 */
function installRegion(config) {
  const { locale, timezone } = config;
  const configured = Array.isArray(config.languages)
    ? config.languages.map((value) => String(value || '').trim()).filter(Boolean)
    : [];
  const fallback = [locale, String(locale || '').split('-')[0], 'en-US', 'en'];

  try {
    const languages = (configured.length ? configured : fallback).filter(
      (value, index, list) => value && list.indexOf(value) === index,
    );
    const primary = languages[0] || locale;

    Object.defineProperty(window.Navigator.prototype, 'language', {
      configurable: true,
      get: () => primary,
    });
    Object.defineProperty(window.Navigator.prototype, 'languages', {
      configurable: true,
      get: () => languages.slice(),
    });
  } catch {
    /* браузер не дал переопределить navigator */
  }

  // Intl по умолчанию берёт часовой пояс и локаль из системы.
  if (timezone) {
    const OriginalDateTimeFormat = Intl.DateTimeFormat;
    try {
      const WrappedDateTimeFormat = function (locales, options) {
        const next = Object.assign({}, options || {});
        if (!next.timeZone) next.timeZone = timezone;
        return new OriginalDateTimeFormat(locales || locale, next);
      };
      WrappedDateTimeFormat.prototype = OriginalDateTimeFormat.prototype;
      WrappedDateTimeFormat.supportedLocalesOf =
        OriginalDateTimeFormat.supportedLocalesOf.bind(OriginalDateTimeFormat);
      Intl.DateTimeFormat = WrappedDateTimeFormat;
    } catch {
      /* Intl может быть заморожен страницей */
    }

    // Date.getTimezoneOffset() и строковые методы читают системную зону напрямую, мимо Intl.
    try {
      const MONTHS = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ];
      const formatter = new OriginalDateTimeFormat('en-US', {
        timeZone: timezone,
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
      const tzNameFormatter = new OriginalDateTimeFormat('en-US', {
        timeZone: timezone,
        timeZoneName: 'long',
      });

      const zonedParts = (date, includeTzName = false) => {
        const time = date.getTime();
        if (Number.isNaN(time)) return null;
        const map = {};
        for (const part of formatter.formatToParts(date)) map[part.type] = part.value;
        const monthIdx = MONTHS.indexOf(map.month);
        if (monthIdx < 0) return null;
        const asUTC = Date.UTC(
          Number(map.year),
          monthIdx,
          Number(map.day),
          Number(map.hour),
          Number(map.minute),
          Number(map.second),
        );
        const wholeSeconds = Math.floor(time / 1000) * 1000;
        const offsetMin = Math.round((asUTC - wholeSeconds) / 60000);
        let tzName = '';
        if (includeTzName) {
          for (const part of tzNameFormatter.formatToParts(date)) {
            if (part.type === 'timeZoneName') {
              tzName = part.value;
              break;
            }
          }
        }
        return { map, offsetMin, tzName };
      };

      const formatOffset = (offsetMin) => {
        const sign = offsetMin >= 0 ? '+' : '-';
        const abs = Math.abs(offsetMin);
        const hh = String(Math.floor(abs / 60)).padStart(2, '0');
        const mm = String(abs % 60).padStart(2, '0');
        return `GMT${sign}${hh}${mm}`;
      };

      const offsetCache = new Map();
      const cachedOffsetMin = (date) => {
        const time = date.getTime();
        if (Number.isNaN(time)) return NaN;
        const bucket = Math.floor(time / 900000);
        if (offsetCache.has(bucket)) return offsetCache.get(bucket);
        const info = zonedParts(date, false);
        if (!info) return NaN;
        if (offsetCache.size >= 32) offsetCache.clear();
        offsetCache.set(bucket, info.offsetMin);
        return info.offsetMin;
      };

      Date.prototype.getTimezoneOffset = function () {
        const off = cachedOffsetMin(this);
        return Number.isNaN(off) ? NaN : -off;
      };
      Date.prototype.toDateString = function () {
        const info = zonedParts(this, false);
        if (!info) return 'Invalid Date';
        return `${info.map.weekday} ${info.map.month} ${info.map.day} ${info.map.year}`;
      };
      Date.prototype.toTimeString = function () {
        const info = zonedParts(this, true);
        if (!info) return 'Invalid Date';
        const suffix = info.tzName ? ` (${info.tzName})` : '';
        return `${info.map.hour}:${info.map.minute}:${info.map.second} ${formatOffset(info.offsetMin)}${suffix}`;
      };
      Date.prototype.toString = function () {
        const info = zonedParts(this, true);
        if (!info) return 'Invalid Date';
        const suffix = info.tzName ? ` (${info.tzName})` : '';
        return `${info.map.weekday} ${info.map.month} ${info.map.day} ${info.map.year} ${info.map.hour}:${info.map.minute}:${info.map.second} ${formatOffset(info.offsetMin)}${suffix}`;
      };
    } catch {
      /* оставляем системную зону */
    }
  }

  if (typeof config.latitude === 'number' && typeof config.longitude === 'number') {
    try {
      const position = {
        coords: {
          latitude: config.latitude,
          longitude: config.longitude,
          accuracy: 100,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
        timestamp: Date.now(),
      };

      let watchId = 0;
      const geolocation = window.navigator.geolocation;
      if (geolocation) {
        geolocation.getCurrentPosition = (success) => {
          if (typeof success === 'function') setTimeout(() => success(position), 0);
        };
        geolocation.watchPosition = (success) => {
          watchId += 1;
          if (typeof success === 'function') setTimeout(() => success(position), 0);
          return watchId;
        };
        geolocation.clearWatch = () => {};
      }
    } catch {
      /* геолокация отключена политикой */
    }
  }

  if (!config.skipDocumentLang) {
    try {
      const applyLang = () => {
        document.documentElement.lang = locale;
      };
      if (document.documentElement) applyLang();
      else document.addEventListener('DOMContentLoaded', applyLang, { once: true });
    } catch {
      /* документ ещё не готов */
    }
  }
}

/**
 * Патчит __UNIVERSAL_DATA_FOR_REHYDRATION__ до гидрации сайта:
 * - если выбрана страна, подменяет region/priorityRegion/priority_region;
 * - включает клиентский флаг web_dm_sticker_msg_display = "v2", чтобы
 *   превью стикеров в DM отображались вместо заглушки «не поддерживается».
 */
function installUniversalDataPatch(country) {
  if (window.__octoUniversalPatched) return;
  window.__octoUniversalPatched = true;

  const patchRehydration = (data) => {
    if (!data || typeof data !== 'object') return data;
    const scope = data.__DEFAULT_SCOPE__;
    if (!scope || typeof scope !== 'object') return data;
    const appCtx = scope['webapp.app-context'];
    if (appCtx && typeof appCtx === 'object') {
      if (country) {
        appCtx.region = country;
        if ('priorityRegion' in appCtx) appCtx.priorityRegion = country;
        if ('priority_region' in appCtx) appCtx.priority_region = country;
      }
      if (appCtx.abTestVersion && typeof appCtx.abTestVersion === 'object') {
        const ab = appCtx.abTestVersion;
        const params =
          ab.parameters && typeof ab.parameters === 'object' ? ab.parameters : (ab.parameters = {});
        const prev = params.web_dm_sticker_msg_display;
        params.web_dm_sticker_msg_display = Object.assign(
          {},
          prev && typeof prev === 'object' ? prev : {},
          { vid: 'v2' },
        );
      }
    }
    return data;
  };

  const origParse = JSON.parse;
  let parseRestored = false;
  const restoreParse = () => {
    if (parseRestored) return;
    parseRestored = true;
    try {
      if (JSON.parse !== origParse) JSON.parse = origParse;
    } catch {
      /* JSON заморожен */
    }
  };
  try {
    JSON.parse = function (text, reviver) {
      const parsed = origParse.call(this, text, reviver);
      if (
        typeof text === 'string' &&
        text.length > 100 &&
        text.charCodeAt(0) === 123 &&
        text.indexOf('"webapp.app-context"') !== -1
      ) {
        patchRehydration(parsed);
        restoreParse();
      }
      return parsed;
    };
  } catch {
    /* JSON заморожен */
  }
  try {
    const scheduleRestore = () => {
      const t = setTimeout(restoreParse, 5000);
      if (typeof t.unref === 'function') t.unref();
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', scheduleRestore, { once: true });
    } else {
      scheduleRestore();
    }
  } catch {
    /* документ недоступен */
  }

  try {
    let stored = patchRehydration(window.__UNIVERSAL_DATA_FOR_REHYDRATION__);
    Object.defineProperty(window, '__UNIVERSAL_DATA_FOR_REHYDRATION__', {
      configurable: true,
      enumerable: true,
      get: () => stored,
      set: (next) => {
        stored = patchRehydration(next);
      },
    });
  } catch {
    /* свойство уже зафиксировано */
  }

  try {
    const patchScriptNode = (node) => {
      if (!node || node.id !== '__UNIVERSAL_DATA_FOR_REHYDRATION__') return false;
      const raw = node.textContent;
      if (!raw || raw.indexOf('"webapp.app-context"') === -1) return false;
      if (!country) {
        if (raw.indexOf('"abTestVersion"') === -1) return true;
        if (raw.indexOf('"web_dm_sticker_msg_display":{"vid":"v2"}') !== -1) return true;
      }
      try {
        const parsed = origParse(raw);
        patchRehydration(parsed);
        node.textContent = JSON.stringify(parsed);
        return true;
      } catch {
        return false;
      }
    };

    const existing = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
    if (!patchScriptNode(existing) && typeof MutationObserver === 'function') {
      const observer = new MutationObserver(() => {
        const node = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
        if (node && patchScriptNode(node)) {
          observer.disconnect();
        }
      });
      observer.observe(document.documentElement || document, {
        childList: true,
        subtree: true,
      });
      document.addEventListener(
        'DOMContentLoaded',
        () => {
          patchScriptNode(document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__'));
          observer.disconnect();
        },
        { once: true },
      );
    }
  } catch {
    /* DOM недоступен */
  }
}

let pageBootstrap = null;
try {
  const res = ipcRenderer.sendSync('octo:page-bootstrap');
  if (res && typeof res === 'object') pageBootstrap = res;
} catch {
  pageBootstrap = null;
}

const config = pageBootstrap
  ? pageBootstrap.regionConfig
  : ipcRenderer.sendSync('octo:region-config');
const authLocaleConfig = pageBootstrap
  ? pageBootstrap.authLocaleConfig
  : ipcRenderer.sendSync('octo:auth-locale');
const clientHints = pageBootstrap
  ? pageBootstrap.clientHints
  : ipcRenderer.sendSync('octo:client-hints');
// «chat» — панель сообщений, «feed» — основной сайт. Нужно, чтобы перетаскивание
// файлов работало только в чате и не ломало загрузку на самом TikTok.
const pageRole = pageBootstrap ? pageBootstrap.pageRole : ipcRenderer.sendSync('octo:page-role');
const host = window.location?.hostname || '';
const isTikTok = host === 'tiktok.com' || host.endsWith('.tiktok.com');

// Перехват «Сообщений» ставим раньше скриптов сайта: иначе собственный чат
// TikTok успевает открыться на pointerdown/mousedown до нашего click.
// Слушатель живёт в изолированном мире preload и не отдаёт странице ничего,
// кроме факта перехвата: сама страница не может отправить этот IPC.
function installChatLinks() {
  const isChatPath = (pathname, hostname = window.location.hostname) =>
    /^\/(?:messages|inbox|business-suite|tiktokstudio|creator-center|web[-_]?dm)(?:\/|$)/i.test(
      pathname || '',
    ) || /(?:^|\.)business\.tiktok\.com$/i.test(hostname || '');
  const isMessages = (raw) => {
    try {
      const url = new URL(raw);
      return (
        /(^|\.)tiktok\.com$/i.test(url.hostname) &&
        /^\/(?:messages|inbox|web[-_]?dm)(?:\/|$)/i.test(url.pathname)
      );
    } catch {
      return false;
    }
  };
  const CHAT_LINK_NAV_CONTAINER =
    'header, [role="banner"], nav, [role="navigation"], [id*="nav" i], [id*="header" i], [class*="SideNav" i], [class*="NavBar" i], [class*="TopNav" i], [class*="Header" i], aside';
  const CHAT_LINK_IGNORE_SELECTOR =
    '[data-e2e="chat-list-item"], [data-e2e="message-input-area"], [class*="DivChatMain" i], [class*="ConversationList" i], [class*="SessionList" i]';
  const extractProfileUserForDm = (msgBtn) => {
    try {
      const pathMatch = /^\/@([A-Za-z0-9._-]{1,64})(?:\/|$)/.exec(window.location.pathname || '');
      const handle = pathMatch ? pathMatch[1] : '';
      let uid = '';
      let secUid = '';
      let nickname = '';
      let avatarUrl = '';
      const selfUidFromScript = (scope) => {
        const appUser = scope?.['webapp.app-context']?.user;
        return String(appUser?.uid || appUser?.id || '').trim();
      };
      if (handle) {
        const lower = handle.toLowerCase();
        for (const id of ['__UNIVERSAL_DATA_FOR_REHYDRATION__', 'SIGI_STATE']) {
          const el = document.getElementById(id);
          if (!el || !el.textContent) continue;
          let parsed = null;
          try {
            parsed = JSON.parse(el.textContent);
          } catch {
            continue;
          }
          const scope = parsed?.__DEFAULT_SCOPE__;
          const selfUid = selfUidFromScript(scope);
          const candidate =
            scope?.['webapp.user-detail']?.userInfo?.user ||
            parsed?.UserModule?.users?.[handle] ||
            parsed?.UserModule?.users?.[lower] ||
            null;
          if (!candidate || typeof candidate !== 'object') continue;
          const candHandle = String(candidate.uniqueId || candidate.unique_id || '').trim();
          if (!candHandle || candHandle.toLowerCase() !== lower) continue;
          const candUid = String(candidate.id || candidate.uid || candidate.userId || '').trim();
          if (/^\d{5,24}$/.test(candUid) && (!selfUid || candUid !== selfUid)) {
            uid = candUid;
          }
          const candSec = String(candidate.secUid || candidate.sec_uid || '').trim();
          if (/^[A-Za-z0-9_-]{8,256}$/.test(candSec)) secUid = candSec;
          nickname = String(candidate.nickname || candidate.nickName || '')
            .trim()
            .slice(0, 120);
          const rawAva = String(candidate.avatarThumb || candidate.avatarMedium || '').trim();
          if (/^https:\/\//i.test(rawAva)) avatarUrl = rawAva.slice(0, 512);
          break;
        }
      }
      if (!nickname) {
        const nickEl = document.querySelector(
          '[data-e2e="user-subtitle"], [data-e2e="user-title"]',
        );
        const text = (nickEl?.textContent || '').trim();
        if (text && text.toLowerCase() !== handle.toLowerCase()) nickname = text.slice(0, 120);
      }
      const attrUid = String(
        msgBtn?.getAttribute('data-uid') ||
          msgBtn?.getAttribute('data-user-id') ||
          msgBtn?.getAttribute('data-peer-uid') ||
          '',
      ).trim();
      if (!uid && /^\d{5,24}$/.test(attrUid)) uid = attrUid;
      if (!handle && !uid) return null;
      return { handle, uid, secUid, nickname, avatarUrl };
    } catch {
      return null;
    }
  };
  const chatTargetOf = (target) => {
    if (!(target instanceof window.Element)) return null;
    if (target.closest(CHAT_LINK_IGNORE_SELECTOR)) return null;
    // Кнопка «Сообщение» в профиле должна открывать Octo-чат, а не /messages на всё окно.
    const msgBtn = target.closest('[data-e2e="message-button"]');
    if (msgBtn) {
      const a2 = msgBtn.closest('a[href]');
      const h2 = a2 ? a2.href : '';
      const targetUser = extractProfileUserForDm(msgBtn);
      if (isMessages(h2)) return { href: h2, targetUser };
      if (targetUser?.uid) {
        const qs = new URLSearchParams();
        qs.set('u', targetUser.uid);
        if (targetUser.secUid) qs.set('sec_uid', targetUser.secUid);
        return { href: `https://www.tiktok.com/messages?${qs.toString()}`, targetUser };
      }
      return { href: 'https://www.tiktok.com/messages', targetUser };
    }
    const href = hrefOf(target);
    return href ? { href, targetUser: null } : null;
  };
  const hrefOf = (target) => {
    if (!(target instanceof window.Element)) return null;
    if (target.closest(CHAT_LINK_IGNORE_SELECTOR)) return null;
    let anchor = target.closest('a[href]');
    let href = anchor ? anchor.href : '';
    if (!isMessages(href)) {
      const explicitNav = target.closest(
        '#octo-messages, [data-e2e="nav-messages"], [data-e2e="nav-inbox"], [data-e2e*="nav"][data-e2e*="message" i], [data-e2e*="nav"][data-e2e*="inbox" i]',
      );
      if (explicitNav) {
        anchor = explicitNav.closest('a[href]');
        href = anchor ? anchor.href : '';
      } else {
        const item = target.closest('[data-e2e*="message" i], [data-e2e*="inbox" i]');
        const navItem = item && item.closest(CHAT_LINK_NAV_CONTAINER) ? item : null;
        anchor = navItem ? navItem.closest('a[href]') : null;
        href = anchor ? anchor.href : '';
        if (!href && !navItem) {
          const candidate = target.closest('a, button, [role="button"], [role="link"], [data-e2e]');
          if (!candidate || candidate.matches('[data-e2e="message-button"]')) return null;
          if (!candidate.closest(CHAT_LINK_NAV_CONTAINER)) return null;
          const text = (candidate.textContent || '').trim().toLowerCase();
          const aria = (
            candidate.getAttribute('aria-label') ||
            candidate.getAttribute('title') ||
            ''
          ).toLowerCase();
          const byText = /^(сообщения|messages|inbox|direct messages)(?=$|[^\p{L}\p{N}_])/iu.test(
            text,
          );
          const byAria = /(messages|сообщен|inbox|direct)/.test(aria);
          if (!byText && !byAria) return null;
        }
      }
      if (!isMessages(href)) href = 'https://www.tiktok.com/messages';
    }
    return href;
  };

  let cachedTarget = null;
  let cachedChat = null;
  let cachedAt = 0;
  const cachedChatOf = (target) => {
    const now = Date.now();
    if (target === cachedTarget && now - cachedAt < 80) {
      return cachedChat;
    }
    const result = chatTargetOf(target);
    cachedTarget = target;
    cachedChat = result;
    cachedAt = now;
    return result;
  };

  const onPage = () => isChatPath(window.location.pathname, window.location.hostname);
  let pending = null;
  const onPress = (event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    if (onPage() || !cachedChatOf(event.target)) return;
    event.stopPropagation();
    event.stopImmediatePropagation();
  };
  const onClick = (event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    if (onPage()) return;
    const hit = cachedChatOf(event.target);
    if (!hit) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    clearTimeout(pending);
    if (event.detail > 1) {
      // Двойной клик больше не открывает отдельное окно: всегда мини-панель Octo.
      ipcRenderer.send('octo:chat-open', {
        url: hit.href,
        full: false,
        targetUser: hit.targetUser || null,
      });
      pending = null;
      return;
    }
    // Панель перекроет ссылку, поэтому даём второму клику двойного нажатия
    // дойти до страницы, и только потом просим открыть панель.
    pending = setTimeout(() => {
      pending = null;
      ipcRenderer.send('octo:chat-open', {
        url: hit.href,
        full: false,
        targetUser: hit.targetUser || null,
      });
    }, 280);
  };

  window.addEventListener('pointerdown', onPress, true);
  window.addEventListener('pointerup', onPress, true);
  window.addEventListener('mousedown', onPress, true);
  window.addEventListener('mouseup', onPress, true);
  window.addEventListener('click', onClick, true);
  // Страничному fallback-скрипту сообщаем, что перехват уже стоит.
  webFrame
    .executeJavaScript('window.__octoChatLinks = window.__octoChatLinks || { native: true }')
    .catch(() => {});
}

if (
  pageRole !== 'chat' &&
  isTikTok &&
  !/^\/(?:messages|inbox|business-suite|tiktokstudio|creator-center|web[-_]?dm)(?:\/|$)/i.test(
    window.location.pathname,
  ) &&
  !/(?:^|\.)business\.tiktok\.com$/i.test(host)
) {
  try {
    installChatLinks();
  } catch {
    /* DOM ещё не готов — обработчики не нужны */
  }
}

/**
 * Клавиатурная лента.
 *
 * Слушатель живёт в изолированном мире preload: страница не может отправить
 * этот IPC, а обычный ввод в комментариях и поиске не перехватывается.
 * preventDefault нужен, чтобы пробел не прокручивал ленту поверх действия.
 */
let feedKeysEnabled = true;

function installFeedKeys() {
  const isEditable = (element) => {
    if (!element || element.nodeType !== 1) return false;
    const tag = element.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (element.isContentEditable) return true;
    return Boolean(
      typeof element.closest === 'function' &&
      element.closest(
        '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]',
      ),
    );
  };

  const actionOf = (event) => {
    // Латиница приходит по key, нелатинская раскладка — только по code.
    // Сравниваем с обоими: так J/K/L работают и по подписи, и по позиции.
    const key = event.key;
    const code = event.code;
    if (key === ' ' || key === 'k' || key === 'K' || code === 'Space' || code === 'KeyK') {
      return 'playPause';
    }
    if (key === 'j' || key === 'J' || code === 'KeyJ') return 'seekBack';
    if (key === 'l' || key === 'L' || code === 'KeyL') return 'seekForward';
    if (!event.shiftKey && (key === ',' || code === 'Comma')) return 'framePrev';
    if (!event.shiftKey && (key === '.' || code === 'Period')) return 'frameNext';
    if (key === 's' || key === 'S' || code === 'KeyS') return 'screenshot';
    // «?» зависит от раскладки: на US это Shift+/, на других — свой символ.
    if (key === '?' || (code === 'Slash' && event.shiftKey)) return 'help';
    if (/^[0-9]$/.test(key) || /^Digit[0-9]$/.test(code)) return 'seekPercent';
    return null;
  };

  window.addEventListener(
    'keydown',
    (event) => {
      if (!feedKeysEnabled || !event.isTrusted || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (
        /^\/(?:messages|inbox|business-suite|tiktokstudio|creator-center|web[-_]?dm)(?:\/|$)/i.test(
          window.location.pathname,
        ) ||
        /(?:^|\.)business\.tiktok\.com$/i.test(window.location.hostname)
      ) {
        return;
      }
      const origin = typeof event.composedPath === 'function' ? event.composedPath()[0] : null;
      if (isEditable(origin) || isEditable(event.target) || isEditable(document.activeElement)) {
        return;
      }

      const action = actionOf(event);
      if (!action) return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      const repeat = event.repeat === true;
      if (
        repeat &&
        action !== 'seekBack' &&
        action !== 'seekForward' &&
        action !== 'seekPercent' &&
        action !== 'framePrev' &&
        action !== 'frameNext'
      ) {
        return;
      }
      const digit =
        action === 'seekPercent'
          ? Number(/^[0-9]$/.test(event.key) ? event.key : event.code.replace('Digit', ''))
          : undefined;
      ipcRenderer.send('octo:feed-key', action, digit, repeat);
    },
    true,
  );
}

ipcRenderer.on('octo:feed-keys', (_event, enabled) => {
  feedKeysEnabled = enabled !== false;
});

try {
  installFeedKeys();
} catch {
  /* DOM ещё не готов — обработчики не нужны */
}

/**
 * Переключение видео в полноэкранном режиме сайта: стрелки вверх/вниз,
 * PageUp/PageDown и прокрутка колёсиком мыши.
 */
function installFullscreenNav() {
  if (pageRole === 'chat') return;

  const isBlockedTarget = (element) => {
    if (!element || element.nodeType !== 1) return false;
    const tag = element.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (element.isContentEditable) return true;
    if (typeof element.closest !== 'function') return false;
    return Boolean(
      element.closest(
        '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="slider"]',
      ),
    );
  };

  const hasScrollableParent = (target, root) => {
    let el = target instanceof window.Element ? target : null;
    while (el && el !== root && el !== document.body && el !== document.documentElement) {
      if (el.scrollHeight > el.clientHeight + 2) {
        const overflowY = window.getComputedStyle(el).overflowY;
        if (overflowY === 'auto' || overflowY === 'scroll') return true;
      }
      el = el.parentElement;
    }
    return false;
  };

  window.addEventListener(
    'keydown',
    (event) => {
      if (!document.fullscreenElement || !event.isTrusted || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const origin = typeof event.composedPath === 'function' ? event.composedPath()[0] : null;
      if (
        isBlockedTarget(origin) ||
        isBlockedTarget(event.target) ||
        isBlockedTarget(document.activeElement)
      ) {
        return;
      }

      if (event.key === 'ArrowDown' || event.key === 'PageDown') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        ipcRenderer.send('octo:fullscreen-nav', 'next');
      } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        ipcRenderer.send('octo:fullscreen-nav', 'prev');
      }
    },
    true,
  );

  let lastWheel = 0;
  let wheelBound = false;
  const onFullscreenWheel = (event) => {
    if (!document.fullscreenElement || !event.isTrusted || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (Math.abs(event.deltaY) < 15 || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    if (hasScrollableParent(event.target, document.fullscreenElement)) return;

    event.preventDefault();
    event.stopPropagation();
    const now = Date.now();
    if (now - lastWheel < 450) return;
    lastWheel = now;
    ipcRenderer.send('octo:fullscreen-nav', event.deltaY > 0 ? 'next' : 'prev');
  };
  const syncWheelListener = () => {
    const active = Boolean(document.fullscreenElement);
    if (active && !wheelBound) {
      wheelBound = true;
      window.addEventListener('wheel', onFullscreenWheel, { capture: true, passive: false });
    } else if (!active && wheelBound) {
      wheelBound = false;
      window.removeEventListener('wheel', onFullscreenWheel, { capture: true });
    }
  };
  document.addEventListener('fullscreenchange', syncWheelListener, true);
  syncWheelListener();

  window.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || !document.fullscreenElement) return;
      if (!(event.target instanceof window.Element)) return;
      if (event.target.closest('#octo-fs-prev, #octo-fs-next')) {
        ipcRenderer.send('octo:fullscreen-switching');
      }
    },
    true,
  );
}

try {
  installFullscreenNav();
} catch {
  /* DOM ещё не готов — обработчики не нужны */
}

/**
 * Перетаскивание файлов в панель чата: drop = отправить как фото.
 *
 * Работает только в роли «chat»: на самом сайте TikTok файл, брошенный в
 * загрузчик, должен остаться загрузчиком. Путь к файлу даёт webUtils —
 * страница его не видит и IPC отправить не может.
 */
function installDropFiles() {
  if (pageRole !== 'chat') return;
  const IMAGE = /\.(png|jpe?g|webp|gif)$/i;

  const pathsOf = (event) => {
    const files = event.dataTransfer ? Array.from(event.dataTransfer.files || []) : [];
    const paths = [];
    for (const file of files) {
      let full = '';
      try {
        full = webUtils.getPathForFile ? webUtils.getPathForFile(file) : file.path || '';
      } catch {
        full = '';
      }
      if (full && IMAGE.test(full)) paths.push(full);
    }
    return paths;
  };

  window.addEventListener(
    'dragover',
    (event) => {
      const types = event.dataTransfer ? Array.from(event.dataTransfer.types || []) : [];
      if (!types.includes('Files')) return;
      event.preventDefault();
      try {
        event.dataTransfer.dropEffect = 'copy';
      } catch {
        /* тип данных уже зафиксирован */
      }
    },
    true,
  );

  window.addEventListener(
    'drop',
    (event) => {
      const types = event.dataTransfer ? Array.from(event.dataTransfer.types || []) : [];
      if (!types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      const paths = pathsOf(event);
      if (paths.length) ipcRenderer.send('octo:chat-files', { paths });
    },
    true,
  );
}

try {
  installDropFiles();
} catch {
  /* DOM ещё не готов — перетаскивание не нужно */
}

function installUserAgentData(hints) {
  try {
    const orig = window.navigator.userAgentData;
    if (!orig || !Array.isArray(orig.brands)) return;
    const normalize = (list) =>
      Array.isArray(list)
        ? list
            .filter((item) => item && typeof item === 'object')
            .map((item) => ({
              brand: String(item.brand || ''),
              version: String(item.version || ''),
            }))
            .filter((item) => item.brand)
        : [];
    const brands = normalize(hints && hints.brands);
    if (brands.length) {
      const fullVersionList = normalize(hints && hints.fullVersionList);
      const wrapper = {
        get brands() {
          return brands.map((item) => ({ ...item }));
        },
        get mobile() {
          return orig.mobile;
        },
        get platform() {
          return orig.platform;
        },
        toJSON() {
          return {
            brands: brands.map((item) => ({ ...item })),
            mobile: orig.mobile,
            platform: orig.platform,
          };
        },
        async getHighEntropyValues(types) {
          const res = await orig.getHighEntropyValues(types);
          if (!res || typeof res !== 'object') return res;
          return {
            ...res,
            ...(Array.isArray(res.brands) ? { brands: brands.map((item) => ({ ...item })) } : {}),
            ...(Array.isArray(res.fullVersionList) && fullVersionList.length
              ? { fullVersionList: fullVersionList.map((item) => ({ ...item })) }
              : {}),
          };
        },
      };
      Object.defineProperty(window.Navigator.prototype, 'userAgentData', {
        configurable: true,
        get: () => wrapper,
      });
      return;
    }
    if (orig.brands.some((b) => b && b.brand === 'Google Chrome')) return;
    const match = /Chrome\/((\d+)\.\d+\.\d+\.\d+)/.exec(window.navigator.userAgent || '');
    if (!match) return;
    const full = match[1];
    const major = match[2];
    const patchedBrands = [...orig.brands, { brand: 'Google Chrome', version: major }];
    const withChrome = (list) => {
      if (!Array.isArray(list)) return list;
      if (list.some((b) => b && b.brand === 'Google Chrome')) return list.map((b) => ({ ...b }));
      return [...list.map((b) => ({ ...b })), { brand: 'Google Chrome', version: full }];
    };
    const wrapper = {
      get brands() {
        return patchedBrands.map((b) => ({ ...b }));
      },
      get mobile() {
        return orig.mobile;
      },
      get platform() {
        return orig.platform;
      },
      toJSON() {
        return {
          brands: patchedBrands.map((b) => ({ ...b })),
          mobile: orig.mobile,
          platform: orig.platform,
        };
      },
      async getHighEntropyValues(hintList) {
        const res = await orig.getHighEntropyValues(hintList);
        if (!res || typeof res !== 'object') return res;
        return {
          ...res,
          ...(Array.isArray(res.brands) ? { brands: patchedBrands.map((b) => ({ ...b })) } : {}),
          ...(Array.isArray(res.fullVersionList)
            ? { fullVersionList: withChrome(res.fullVersionList) }
            : {}),
        };
      },
    };
    Object.defineProperty(window.Navigator.prototype, 'userAgentData', {
      configurable: true,
      get: () => wrapper,
    });
  } catch {
    /* navigator.userAgentData уже зафиксирован */
  }
}
const isAuthPage =
  /^passport/i.test(host) ||
  /^login(?:-[a-z0-9]+)?\./i.test(host) ||
  /^\/(?:login|signup|register|passport|auth|verify|oauth(?:line)?)(?:\/|$)/i.test(
    window.location?.pathname || '',
  );

let chatBridgeInfo = { token: '', e2e: false };
try {
  const res = pageBootstrap
    ? pageBootstrap.chatBridgeToken
    : ipcRenderer.sendSync('octo:chat-bridge-token');
  if (res && typeof res === 'object') chatBridgeInfo = res;
} catch {
  /* мост чата ещё не готов */
}

const isE2eLocal = Boolean(chatBridgeInfo.e2e) && (host === '127.0.0.1' || host === 'localhost');

if (isTikTok) {
  const uadScript = `(${installUserAgentData.toString()})(${JSON.stringify(clientHints || null)})`;
  webFrame.executeJavaScript(uadScript).catch(() => {
    /* страница уже ушла — Client Hints не нужны */
  });
}

if (isTikTok) {
  const activeConfig = isAuthPage ? authLocaleConfig : config;
  if (activeConfig && activeConfig.locale) {
    const script = `(${installRegion.toString()})(${JSON.stringify(activeConfig)})`;
    webFrame.executeJavaScript(script).catch(() => {
      /* страница уже ушла — патчи не нужны */
    });
  }
}

function installSmoothScrollDefer() {
  if (window.__octoIoDefer || typeof window.IntersectionObserver !== 'function') return;
  const OrigIO = window.IntersectionObserver;
  const origProto = OrigIO.prototype;
  const origObserve = origProto && origProto.observe;
  const origDisconnect = origProto && origProto.disconnect;
  const origUnobserve = origProto && origProto.unobserve;
  const origTakeRecords = origProto && origProto.takeRecords;
  if (
    typeof origObserve !== 'function' ||
    typeof origDisconnect !== 'function' ||
    typeof origUnobserve !== 'function'
  ) {
    return;
  }

  const IDLE_FLUSH_MS = 110;
  const MAX_DEFER_MS = 500;
  const MAX_ANIM_DEFER_MS = 700;
  const NON_FEED_SEL =
    '[data-e2e*="comment"], [class*="CommentList"], [class*="DivComment"], [class*="CommentContainer"], [class*="SideNav"], [class*="Drawer"], [role="menu"], [role="listbox"], aside';
  const FEED_IO_SEL =
    '[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [data-e2e="search-card-video"], [class*="ArticleItemContainer"], [class*="DivItemContainerV2"], [class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [class*="DivColumnItem"], [class*="column-item-video"], article[data-scroll-index]';

  const stateByIo = new WeakMap();
  const deferredStates = new Set();
  const beforeFlushListeners = new Set();
  const stats = {
    deferredBatches: 0,
    flushedBatches: 0,
    coalescedEntries: 0,
    maxWaitMs: 0,
  };

  let scrolling = false;
  let animActive = false;
  let landingScheduled = false;
  let idleTimer = 0;
  let capTimer = 0;
  let landingRaf = 0;
  let landingTimer = 0;
  let deferStartedAt = 0;

  const isNonFeedNode = (el) =>
    Boolean(el && typeof el.closest === 'function' && el.closest(NON_FEED_SEL));

  const isFeedScroller = (target) => {
    if (!target) return false;
    if (
      target === window ||
      target === document ||
      target === document.documentElement ||
      target === document.body ||
      target === document.scrollingElement
    ) {
      return true;
    }
    if (target.nodeType !== 1 || isNonFeedNode(target)) return false;
    return (target.scrollHeight || 0) > (target.clientHeight || 0) + 100;
  };

  const isFeedIoTarget = (entry) => {
    const el = entry && entry.target;
    if (!el || el.nodeType !== 1 || el === document.body || el === document.documentElement) {
      return false;
    }
    if (isNonFeedNode(el)) return false;
    if (typeof el.matches === 'function' && el.matches(FEED_IO_SEL)) return true;
    const parent = el.parentElement;
    if (parent && typeof parent.matches === 'function' && parent.matches(FEED_IO_SEL)) {
      return true;
    }
    const br = entry.boundingClientRect;
    return Boolean(br && br.height >= 300);
  };

  const cancelLanding = () => {
    if (landingRaf && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(landingRaf);
    }
    landingRaf = 0;
    if (landingTimer) clearTimeout(landingTimer);
    landingTimer = 0;
    landingScheduled = false;
  };

  const cancelTimers = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = 0;
    if (capTimer) clearTimeout(capTimer);
    capTimer = 0;
    cancelLanding();
  };

  const mergePending = (state, entries) => {
    const merged = new Map(state.pending);
    state.pending.clear();
    deferredStates.delete(state);
    if (Array.isArray(entries)) {
      for (let i = 0; i < entries.length; i += 1) {
        const e = entries[i];
        if (e && e.target) merged.set(e.target, e);
      }
    }
    return Array.from(merged.values());
  };

  const getNow = () => (window.performance ? window.performance.now() : Date.now());

  const flushAll = () => {
    scrolling = false;
    animActive = false;
    cancelTimers();
    if (deferredStates.size === 0) {
      deferStartedAt = 0;
      return;
    }
    if (deferStartedAt) {
      const waited = Math.round(getNow() - deferStartedAt);
      if (waited > stats.maxWaitMs) stats.maxWaitMs = waited;
      deferStartedAt = 0;
    }
    for (const fn of Array.from(beforeFlushListeners)) {
      try {
        fn();
      } catch {
        /* listener cleanup ignored */
      }
    }
    const states = Array.from(deferredStates);
    deferredStates.clear();
    for (let i = 0; i < states.length; i += 1) {
      const st = states[i];
      if (!st || st.disconnected || st.pending.size === 0) continue;
      const entries = Array.from(st.pending.values());
      st.pending.clear();
      stats.flushedBatches += 1;
      try {
        st.cb.call(st.io, entries, st.io);
      } catch {
        /* observer callback errors stay isolated */
      }
    }
  };

  const scheduleLandingFlush = () => {
    if (landingScheduled) return;
    if (deferredStates.size === 0) {
      scrolling = false;
      cancelTimers();
      return;
    }
    landingScheduled = true;
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = 0;
    }
    if (
      document.visibilityState === 'hidden' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      landingTimer = setTimeout(flushAll, 0);
      return;
    }
    landingRaf = window.requestAnimationFrame(() => {
      landingRaf = 0;
      landingTimer = setTimeout(flushAll, 0);
    });
  };

  window.addEventListener(
    'scroll',
    (e) => {
      if (!isFeedScroller(e && e.target)) return;
      scrolling = true;
      if (landingScheduled) cancelLanding();
      if (animActive) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(flushAll, IDLE_FLUSH_MS);
    },
    { capture: true, passive: true },
  );

  window.addEventListener(
    'scrollend',
    (e) => {
      if (animActive) return;
      if (!isFeedScroller(e && e.target)) return;
      scheduleLandingFlush();
    },
    { capture: true, passive: true },
  );

  window.addEventListener(
    'wheel',
    (e) => {
      const h = window.__octoSmoothScroll;
      if (h && typeof h.handleWheel === 'function') h.handleWheel(e);
    },
    { capture: true, passive: false },
  );

  window.addEventListener(
    'keydown',
    (e) => {
      const h = window.__octoSmoothScroll;
      if (h && typeof h.handleKeyDown === 'function') h.handleKeyDown(e);
    },
    { capture: true },
  );

  if (typeof document.addEventListener === 'function') {
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden' && deferredStates.size > 0) flushAll();
      },
      { passive: true },
    );
  }

  origProto.observe = function (target, options) {
    const st = stateByIo.get(this);
    if (st) st.disconnected = false;
    return origObserve.call(this, target, options);
  };

  origProto.disconnect = function () {
    const st = stateByIo.get(this);
    if (st) {
      st.disconnected = true;
      st.pending.clear();
      deferredStates.delete(st);
    }
    return origDisconnect.call(this);
  };

  origProto.unobserve = function (target) {
    const st = stateByIo.get(this);
    if (st) {
      st.pending.delete(target);
      if (st.pending.size === 0) deferredStates.delete(st);
    }
    return origUnobserve.call(this, target);
  };

  if (typeof origTakeRecords === 'function') {
    origProto.takeRecords = function () {
      const nativeRecs = origTakeRecords.call(this) || [];
      const st = stateByIo.get(this);
      if (!st || st.pending.size === 0) return nativeRecs;
      return mergePending(st, nativeRecs);
    };
  }

  function OctoIntersectionObserver(callback, options) {
    if (typeof callback !== 'function' || (options && options.__octoNoDefer)) {
      return new OrigIO(callback, options);
    }
    const state = { cb: callback, io: null, pending: new Map(), disconnected: false };
    const io = new OrigIO((entries, observer) => {
      if (state.disconnected) return;
      if (
        scrolling &&
        Array.isArray(entries) &&
        entries.length > 0 &&
        entries.some(isFeedIoTarget)
      ) {
        for (let i = 0; i < entries.length; i += 1) {
          const entry = entries[i];
          if (!entry || !entry.target) continue;
          if (state.pending.has(entry.target)) stats.coalescedEntries += 1;
          state.pending.set(entry.target, entry);
        }
        deferredStates.add(state);
        stats.deferredBatches += 1;
        if (!deferStartedAt) deferStartedAt = getNow();
        if (!capTimer) capTimer = setTimeout(flushAll, MAX_DEFER_MS);
        return;
      }
      const delivered = state.pending.size > 0 ? mergePending(state, entries) : entries;
      callback.call(observer, delivered, observer);
    }, options);
    state.io = io;
    stateByIo.set(io, state);
    return io;
  }

  OctoIntersectionObserver.prototype = origProto;
  window.IntersectionObserver = OctoIntersectionObserver;

  window.__octoIoDefer = {
    hasPreloadInput: true,
    isDeferring() {
      return Boolean(animActive || (scrolling && deferredStates.size > 0));
    },
    hasPending() {
      return deferredStates.size > 0;
    },
    beginAnim() {
      animActive = true;
      scrolling = true;
      cancelLanding();
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = 0;
      }
      if (capTimer) clearTimeout(capTimer);
      capTimer = setTimeout(flushAll, MAX_ANIM_DEFER_MS);
    },
    endAnim() {
      if (!animActive) return;
      animActive = false;
      if (deferredStates.size > 0) {
        scheduleLandingFlush();
      } else {
        scrolling = false;
        cancelTimers();
      }
    },
    flushNow() {
      flushAll();
    },
    onBeforeFlush(fn) {
      if (typeof fn !== 'function') return () => {};
      beforeFlushListeners.add(fn);
      return () => beforeFlushListeners.delete(fn);
    },
    stats() {
      return {
        deferredBatches: stats.deferredBatches,
        flushedBatches: stats.flushedBatches,
        coalescedEntries: stats.coalescedEntries,
        maxWaitMs: stats.maxWaitMs,
        pendingObservers: deferredStates.size,
      };
    },
  };
}

if ((isTikTok || isE2eLocal) && !isAuthPage) {
  webFrame.executeJavaScript(`(${installSmoothScrollDefer.toString()})()`).catch(() => {
    /* страница уже ушла — сглаживание скролла не нужно */
  });
  const patchScript = `(${installUniversalDataPatch.toString()})(${JSON.stringify(
    config?.country || '',
  )})`;
  webFrame.executeJavaScript(patchScript).catch(() => {
    /* страница уже ушла — патч гидрации не нужен */
  });

  // Мост чата в изолированном мире preload: приём read-only обновлений огоньков по токену сессии.
  window.addEventListener(
    '__octo_streak',
    (event) => {
      const detail = event && event.detail;
      if (!detail || detail.octoStreak !== true) return;
      if (!chatBridgeInfo.token || detail.token !== chatBridgeInfo.token) return;
      event.stopImmediatePropagation();
      event.stopPropagation();
      ipcRenderer.send('octo:streak-update', detail.payload);
    },
    { capture: true },
  );
}

// Изолированные миры скриптов плагинов (octo.page.run) получают свою строгую
// CSP (src/main/plugins/page-world.js). setIsolatedWorldInfo есть только у
// webFrame, поэтому это делает preload: сразу при загрузке документа — для всех
// известных миров, до первого кода в них, — и по просьбе main для новых.
// Странице ничего не отдаётся, миры вне диапазона плагинов не трогаем.
const pluginWorldTokens = new Map();

window.addEventListener(
  '__octo_pb',
  (event) => {
    const detail = event && event.detail;
    if (!detail || detail.octoPb !== true) return;
    event.stopImmediatePropagation();
    event.stopPropagation();
    const worldId = Number(detail.worldId);
    const expected = pluginWorldTokens.get(worldId);
    if (!expected || detail.token !== expected) return;
    ipcRenderer.send('octo:plugin-page-message', {
      worldId,
      token: detail.token,
      channel: String(detail.channel || '').slice(0, 64),
      json: typeof detail.json === 'string' ? detail.json : 'null',
    });
  },
  { capture: true },
);

function applyPluginWorld(info) {
  const worldId = Number(info?.worldId);
  if (
    !Number.isInteger(worldId) ||
    worldId < 20000 ||
    worldId >= 80000 ||
    typeof info.csp !== 'string' ||
    typeof info.origin !== 'string' ||
    !info.origin.startsWith('octo-plugin://')
  ) {
    return false;
  }
  if (typeof info.bridgeToken === 'string' && info.bridgeToken) {
    pluginWorldTokens.set(worldId, info.bridgeToken);
  }
  webFrame.setIsolatedWorldInfo(worldId, {
    securityOrigin: info.origin,
    csp: info.csp,
    name: String(info.name || 'octo-plugin'),
  });
  return true;
}

try {
  const pluginWorlds = pageBootstrap
    ? pageBootstrap.pluginWorlds
    : ipcRenderer.sendSync('octo:plugin-worlds');
  const appliedWorlds = [];
  for (const info of Array.isArray(pluginWorlds) ? pluginWorlds : []) {
    try {
      if (applyPluginWorld(info)) appliedWorlds.push(Number(info.worldId));
    } catch {
      /* main проверит мир перед запуском и попросит ещё раз */
    }
  }
  if (appliedWorlds.length > 0) {
    ipcRenderer.send('octo:plugin-worlds-ready', appliedWorlds);
  }
} catch {
  /* плагины ещё не запущены */
}

ipcRenderer.on('octo:plugin-world', (_event, info) => {
  let ok = false;
  try {
    ok = applyPluginWorld(info);
  } catch {
    ok = false;
  }
  ipcRenderer.send('octo:plugin-world-ready', info?.token, ok);
});

let chatSlashToken = '';
try {
  chatSlashToken = String(
    (pageBootstrap ? pageBootstrap.slashToken : ipcRenderer.sendSync('octo:slash-token')) || '',
  );
} catch {
  chatSlashToken = '';
}

window.addEventListener(
  '__octo_slash_run',
  (event) => {
    const detail = event && event.detail;
    if (!chatSlashToken || !detail || detail.token !== chatSlashToken) return;
    event.stopImmediatePropagation();
    event.stopPropagation();
    ipcRenderer
      .invoke('octo:plugin-chat-slash', {
        token: detail.token,
        pluginId: detail.pluginId,
        commandId: detail.commandId,
        command: detail.command,
        args: detail.args,
        text: detail.text,
      })
      .then(
        (res) => {
          window.dispatchEvent(
            new window.CustomEvent('__octo_slash_res', {
              detail: {
                token: chatSlashToken,
                callId: detail.callId,
                ...(res && typeof res === 'object' ? res : { ok: false }),
              },
            }),
          );
        },
        () => {
          window.dispatchEvent(
            new window.CustomEvent('__octo_slash_res', {
              detail: {
                token: chatSlashToken,
                callId: detail.callId,
                ok: false,
              },
            }),
          );
        },
      );
  },
  { capture: true },
);

let customChatBridgeToken = '';
try {
  customChatBridgeToken = String(
    (pageBootstrap
      ? pageBootstrap.customChatBridgeToken
      : ipcRenderer.sendSync('octo:custom-chat-bridge-token')) || '',
  );
} catch {
  customChatBridgeToken = '';
}

window.addEventListener(
  '__octo_custom_chat_bridge',
  (event) => {
    const detail = event && event.detail;
    if (!customChatBridgeToken || !detail || detail.token !== customChatBridgeToken) return;
    event.stopImmediatePropagation();
    event.stopPropagation();
    ipcRenderer.send('octo:custom-chat-bridge-snapshot', {
      token: detail.token,
      payload: detail.payload,
    });
  },
  { capture: true },
);

ipcRenderer.on('octo:trim-memory', () => {
  try {
    webFrame.clearCache();
  } catch {
    /* ignore */
  }
});
