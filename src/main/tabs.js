'use strict';

const crypto = require('node:crypto');
const { WebContentsView, webFrameMain } = require('electron');
const { ctx, layoutSoon, pushState, toast, syncBackgroundThrottling } = require('./app-context');
const {
  REGION_PRELOAD,
  isTikTokUrl,
  isTikTokAuthUrl,
  isAuthUrl,
  isOAuthPopupUrl,
  isInternalUrl,
  parseUrl,
} = require('./shared');
const { readState, writeState } = require('./store');
const { evalInPage } = require('./page-eval');
const profileRoute = require('./profile-route');
const logger = require('./logger');

/**
 * Лёгкие мини-вкладки («заморозка ленты»).
 *
 * Основная лента остаётся в ctx.view и не выгружается при переходе на профиль
 * автора, поиск или TikTok Studio: эти страницы открываются в отдельном
 * WebContentsView с общей сессией. При возврате на «Ленту» или закрытии
 * вкладки лента мгновенно возвращается на том же ролике и месте прокрутки.
 */

const MAX_TABS = 6;
const DEFAULT_HIBERNATE_MS = 5 * 60 * 1000;
const LOW_SPEC_HIBERNATE_MS = 90_000;
const SIGNAL_PREFIX = 'OCTO_TAB_LINK';
const signalToken = crypto.randomBytes(8).toString('hex');
const TRACKING_PARAMS = ['is_from_webapp', 'sender_device', 'web_id', 'utm_source', '_r', '_t'];

const attachedLinks = new WeakSet();
const feedControllers = new Set();

let seq = 0;
let activeId = 'feed';
let autoEnabled = true;
let feedPausedByTab = false;
let hibernateTimer = null;
/** @type {Array<{ id: string, url: string, title: string, customTitle: boolean, kind: string, loading: boolean, hibernated: boolean, lastActiveAt: number, view: import('electron').WebContentsView | null }>} */
let tabEntries = [];

function normalizeTargetUrl(rawUrl) {
  const text = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!text) return '';
  if (text.startsWith('/')) return `https://www.tiktok.com${text}`;
  if (text.startsWith('@')) return `https://www.tiktok.com/${text}`;
  return text;
}

function isFeedUrl(rawUrl) {
  if (!isTikTokUrl(rawUrl)) return false;
  const url = parseUrl(rawUrl);
  if (!url) return false;
  return /^\/(?:(?:ar|de|en|es|fr|id|ja|ko|pt|ru|tr|vi)(?:-[a-z]{2})?\/)?(?:foryou|following|friends)?\/?$/i.test(
    url.pathname,
  );
}

function feedRouteKind(rawUrl) {
  const url = parseUrl(rawUrl);
  const pathname = (url?.pathname || '').toLowerCase();
  if (/\/following(?:\/|$)/.test(pathname)) return 'following';
  if (/\/friends(?:\/|$)/.test(pathname)) return 'friends';
  return 'foryou';
}

function openInFeed(url, { background = false } = {}) {
  const feedWc = ctx.view?.webContents;
  if (!feedWc || feedWc.isDestroyed()) return 'feed';
  const currentFeedUrl = feedWc.getURL();
  const sameKind =
    isFeedUrl(currentFeedUrl) && feedRouteKind(currentFeedUrl) === feedRouteKind(url);
  if (!sameKind) {
    feedWc.loadURL(url).catch((err) => {
      logger.warn('tabs', 'feed loadURL failed', { err: err?.message });
    });
  }
  logger.info('tabs', 'redirect feed url to feed tab', {
    url: logger.sanitizeUrl(url),
    reloaded: !sameKind,
    background: Boolean(background),
  });
  if (!background) activate('feed');
  return 'feed';
}

function classifyTabUrl(rawUrl) {
  if (!isTikTokUrl(rawUrl)) return 'page';
  if (profileRoute.isProfilePageUrl(rawUrl)) return 'profile';
  const url = parseUrl(rawUrl);
  if (!url) return 'page';
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname;
  if (
    host === 'studio.tiktok.com' ||
    /^\/(?:tiktokstudio|creator-center|upload)(?:\/|$)/i.test(pathname)
  ) {
    return 'studio';
  }
  if (/^\/(?:search|tag|music)(?:\/|$)/i.test(pathname)) return 'search';
  if (/\/(?:video|photo)\/\d+/.test(pathname)) return 'video';
  return 'page';
}

function normalizeComparableUrl(rawUrl) {
  const candidate = normalizeTargetUrl(rawUrl);
  if (!isTikTokUrl(candidate)) return '';
  const url = parseUrl(candidate);
  if (!url) return '';
  for (const key of TRACKING_PARAMS) url.searchParams.delete(key);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const search = url.searchParams.toString();
  return `https://${url.hostname.toLowerCase()}${pathname}${search ? `?${search}` : ''}`;
}

function fallbackTitleForUrl(rawUrl, kind = classifyTabUrl(rawUrl)) {
  const url = parseUrl(normalizeTargetUrl(rawUrl));
  if (!url) return 'TikTok';
  if (kind === 'profile') {
    const profilePath = profileRoute.normalizeProfilePath(rawUrl);
    return profilePath ? profilePath.slice(1) : 'Профиль';
  }
  if (kind === 'studio') return 'TikTok Studio';
  if (kind === 'search') {
    const query = (url.searchParams.get('q') || '').trim();
    if (query) return `Поиск: ${query.slice(0, 40)}`;
    const tagMatch = /^\/tag\/([^/?#]+)/i.exec(url.pathname);
    if (tagMatch) {
      try {
        return `#${decodeURIComponent(tagMatch[1]).slice(0, 40)}`;
      } catch {
        return '#tag';
      }
    }
    const musicMatch = /^\/music\/([^/?#]+)/i.exec(url.pathname);
    if (musicMatch) {
      try {
        return decodeURIComponent(musicMatch[1]).slice(0, 40);
      } catch {
        return 'Звук';
      }
    }
    return 'Поиск';
  }
  const clean = url.pathname.replace(/^\/+|\/+$/g, '');
  return clean ? clean.slice(0, 48) : 'TikTok';
}

function cleanPageTitle(rawTitle, url, kind) {
  const stripped = String(rawTitle || '')
    .replace(/^\(\d+\)\s*/, '')
    .replace(/\s*[|—–-]\s*TikTok(?:\s+.*)?$/i, '')
    .replace(/^TikTok\s*[-–—|]\s*/i, '')
    .trim();
  if (!stripped || /^tiktok$/i.test(stripped)) {
    return fallbackTitleForUrl(url, kind);
  }
  return stripped.slice(0, 64);
}

function shouldAutoOpenInTab(targetUrl, sourceUrl) {
  if (!autoEnabled) return false;
  if (!isFeedUrl(sourceUrl)) return false;
  if (!isTikTokUrl(targetUrl) || isTikTokAuthUrl(targetUrl)) return false;
  try {
    if (require('./chat').isChatPanelUrl(targetUrl)) return false;
  } catch {
    /* chat не инициализирован */
  }
  const kind = classifyTabUrl(targetUrl);
  return kind === 'profile' || kind === 'search' || kind === 'studio';
}

function syncContextState() {
  ctx.tabs = getPublicState();
  try {
    require('./plugins').onTabsChange?.();
  } catch {
    /* plugins ещё не инициализирован */
  }
}

function getStatePayload() {
  const feedWc = ctx.view?.webContents;
  const feedAlive = Boolean(feedWc && !feedWc.isDestroyed());
  return {
    activeId,
    auto: autoEnabled,
    enabled: autoEnabled,
    navEnabled: Boolean(ctx.feedTabsNav),
    feedFrozen: activeId !== 'feed',
    feedUrl: feedAlive ? feedWc.getURL() : '',
    feedTitle: feedAlive ? cleanPageTitle(feedWc.getTitle(), feedWc.getURL(), 'page') : 'Лента',
    items: tabEntries.map((entry) => ({
      id: entry.id,
      url: entry.url,
      title: entry.title,
      kind: entry.kind,
      loading: entry.loading,
      hibernated: Boolean(entry.hibernated),
    })),
  };
}

function getPublicState() {
  return getStatePayload();
}

function isFeedActive() {
  return !activeEntry();
}

function syncPrefs() {
  const saved = readState();
  autoEnabled = saved.feedTabs !== false;
  ctx.feedTabs = autoEnabled;
  ctx.feedTabsNav = saved.feedTabsNav === true;
  syncContextState();
}

function syncFeedLinkScripts() {
  const nextAuto = Boolean(autoEnabled);
  for (const wc of feedControllers) {
    if (!wc || wc.isDestroyed()) {
      feedControllers.delete(wc);
      continue;
    }
    wc.mainFrame
      ?.executeJavaScript(
        `window.__octoTabLinks && window.__octoTabLinks.setAuto(${JSON.stringify(nextAuto)})`,
        false,
      )
      .catch(() => {});
  }
}

function setAuto(enabled, { silent = false } = {}) {
  const next = Boolean(enabled);
  if (next === autoEnabled && ctx.feedTabs === next) return autoEnabled;
  autoEnabled = next;
  ctx.feedTabs = next;
  writeState({ feedTabs: next });
  syncContextState();
  syncFeedLinkScripts();
  logger.info('tabs', 'feedTabs changed', { enabled: next });
  if (!silent) {
    toast(
      next ? 'Вкладки для профилей и поиска включены' : 'Вкладки для профилей и поиска выключены',
    );
  }
  pushState();
  return autoEnabled;
}

function toggleAuto() {
  return setAuto(!autoEnabled);
}

function activeEntry() {
  if (activeId === 'feed') return null;
  return tabEntries.find((entry) => entry.id === activeId) || null;
}

function activeView() {
  return activeEntry()?.view || ctx.view || null;
}

function activeWebContents() {
  const view = activeView();
  const wc = view?.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

function isTabActive() {
  return Boolean(activeEntry());
}

function isTabContents(wc) {
  if (!wc) return false;
  return tabEntries.some((entry) => entry.view?.webContents === wc);
}

function viewForContents(wc) {
  if (!wc) return null;
  const entry = tabEntries.find((candidate) => candidate.view?.webContents === wc);
  return entry ? entry.view : null;
}

function webContentsById(tabId) {
  if (!tabId || tabId === 'feed') {
    const wc = ctx.view?.webContents;
    return wc && !wc.isDestroyed() ? wc : null;
  }
  const entry = tabEntries.find((candidate) => candidate.id === tabId);
  const wc = entry?.view?.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

function allTabViews() {
  return tabEntries.map((entry) => entry.view).filter(Boolean);
}

function allTabWebContents() {
  return tabEntries.map((entry) => entry.view?.webContents).filter((wc) => wc && !wc.isDestroyed());
}

function pauseWebContents(wc) {
  if (!wc || wc.isDestroyed()) return;
  wc.executeJavaScript(
    `(() => {
      if (window.__octoMedia && typeof window.__octoMedia.pause === 'function') {
        window.__octoMedia.pause({ syncUi: true, allowSurfaceClick: false, includeAudio: false });
        return;
      }
      document.querySelectorAll('video').forEach((v) => { try { v.pause(); } catch {} });
    })()`,
    false,
  ).catch(() => {});
}

function resumeWebContents(wc) {
  if (!wc || wc.isDestroyed()) return;
  wc.executeJavaScript(
    `(() => {
      if (window.__octoMedia && typeof window.__octoMedia.play === 'function') {
        window.__octoMedia.play({ syncUi: true });
        return;
      }
      const videos = [...document.querySelectorAll('video')];
      const v = videos.find((el) => el.readyState >= 2) || videos[0];
      if (v && v.paused) v.play().catch(() => {});
    })()`,
    false,
  ).catch(() => {});
}

function buildLinkScript({ allowAuto }) {
  return `(() => {
  const TOKEN = ${JSON.stringify(signalToken)};
  const SIGNAL_PREFIX = ${JSON.stringify(SIGNAL_PREFIX)};
  const ALLOW_AUTO = ${JSON.stringify(Boolean(allowAuto))};
  if (window.__octoTabLinks) {
    window.__octoTabLinks.setAuto(${JSON.stringify(Boolean(autoEnabled))});
    return 0;
  }

  let auto = ${JSON.stringify(Boolean(autoEnabled))};
  const isFeedPage = () => /^\\/(?:foryou|following|friends)?\\/?$/i.test(location.pathname || '/');
  const isTikTokHref = (href) => {
    try {
      const u = new URL(href, location.origin);
      if (u.protocol !== 'https:') return null;
      if (u.hostname !== 'tiktok.com' && !u.hostname.endsWith('.tiktok.com')) return null;
      return u;
    } catch {
      return null;
    }
  };
  const isIgnoredPath = (u) =>
    /^\\/(?:login|signup|register|passport|auth|verify|messages|inbox|web[-_]?dm|business-suite\\/(?:messages|inbox|chat))(?:\\/|$)/i.test(
      u.pathname,
    );
  const isAutoTabTarget = (u) => {
    const host = u.hostname.toLowerCase();
    const p = u.pathname;
    if (host === 'studio.tiktok.com') return true;
    if (/^\\/@[a-zA-Z0-9._]{1,64}\\/?$/.test(p)) return true;
    if (/^\\/(?:search|tag|music|tiktokstudio|creator-center|upload)(?:\\/|$)/i.test(p)) return true;
    return false;
  };
  const shouldIgnoreElement = (target) => {
    if (!(target instanceof Element)) return true;
    if (target.closest('[id^="octo-"], [data-octo-native-sidenav="1"], [class*="DivSideNavContainer"], [data-e2e^="nav-"]')) {
      return true;
    }
    return false;
  };
  const sendSignal = (url, background) => {
    try {
      console.log(SIGNAL_PREFIX + ' ' + TOKEN + ' ' + JSON.stringify({ url, background: Boolean(background) }));
    } catch {}
  };
  const findAnchor = (target) => {
    if (shouldIgnoreElement(target)) return null;
    const anchor = target.closest('a[href]');
    if (!anchor) return null;
    const u = isTikTokHref(anchor.href);
    if (!u || isIgnoredPath(u)) return null;
    return u;
  };
  const onClick = (event) => {
    if (!event.isTrusted) return;
    if (event.button !== 0 || event.altKey) return;
    const u = findAnchor(event.target);
    if (!u) return;
    const modifierOpen = event.ctrlKey || event.metaKey;
    const autoOpen = ALLOW_AUTO && auto && !modifierOpen && !event.shiftKey && isFeedPage() && isAutoTabTarget(u);
    if (!modifierOpen && !autoOpen) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    sendSignal(u.href, modifierOpen && event.shiftKey);
  };
  const onAuxClick = (event) => {
    if (!event.isTrusted || event.button !== 1) return;
    const u = findAnchor(event.target);
    if (!u) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    sendSignal(u.href, event.shiftKey);
  };

  document.addEventListener('click', onClick, true);
  document.addEventListener('auxclick', onAuxClick, true);
  window.__octoTabLinks = {
    setAuto(value) {
      auto = Boolean(value);
    },
    stop() {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('auxclick', onAuxClick, true);
      delete window.__octoTabLinks;
    },
  };
  return 1;
})()`;
}

const injectedLinkWcs = new WeakSet();

function injectLinks(wc, { allowAuto }) {
  if (!wc || wc.isDestroyed()) return;
  const currentUrl = wc.getURL();
  if (currentUrl && !isTikTokUrl(currentUrl) && currentUrl !== 'about:blank') return;
  injectedLinkWcs.add(wc);
  evalInPage(wc, [buildLinkScript({ allowAuto })], { userGesture: false }).catch(() => {
    injectedLinkWcs.delete(wc);
  });
}

function attachLinkInterceptor(wc, { allowAuto }) {
  if (!wc || wc.isDestroyed() || attachedLinks.has(wc)) return;
  attachedLinks.add(wc);
  if (allowAuto) feedControllers.add(wc);

  const prefix = `${SIGNAL_PREFIX} ${signalToken} `;
  wc.on('console-message', (event) => {
    const message = typeof event?.message === 'string' ? event.message : '';
    if (!message.startsWith(prefix)) return;
    try {
      const data = JSON.parse(message.slice(prefix.length));
      if (!data || typeof data.url !== 'string' || !isTikTokUrl(data.url)) return;
      open(data.url, { background: Boolean(data.background) });
    } catch {
      /* некорректный сигнал */
    }
  });

  const apply = () => injectLinks(wc, { allowAuto });
  wc.on('did-navigate', () => injectedLinkWcs.delete(wc));
  wc.on('dom-ready', apply);
  wc.on('did-navigate-in-page', () => {
    // document-слушатель переживает SPA-переходы — не перекомпилируем скрипт на каждый свайп.
    if (!injectedLinkWcs.has(wc)) apply();
  });
  wc.once('destroyed', () => {
    injectedLinkWcs.delete(wc);
    feedControllers.delete(wc);
  });
}

function attachFeed(wc) {
  attachLinkInterceptor(wc, { allowAuto: true });
}

function keepChatOnTop() {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  const chat = ctx.chatView;
  if (chat && !chat.webContents.isDestroyed()) {
    try {
      ctx.win.contentView.addChildView(chat);
    } catch {
      /* view уже переносится */
    }
  }
  const customChat = ctx.customChatView;
  if (customChat && !customChat.webContents.isDestroyed()) {
    try {
      ctx.win.contentView.addChildView(customChat);
    } catch {
      /* view уже переносится */
    }
  }
}

function focusActiveIfReady() {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  if (
    ctx.panelOpen ||
    ctx.pluginsOpen ||
    ctx.paletteOpen ||
    ctx.pluginDialogOpen ||
    ctx.appDialogOpen ||
    ctx.welcome.open ||
    ctx.octoCrabPromo?.open ||
    ctx.find.open ||
    ctx.barOnly
  ) {
    return;
  }
  const wc = activeWebContents();
  if (wc) {
    try {
      wc.focus();
    } catch {
      /* view закрывается */
    }
  }
}

function hibernateMaxAgeMs() {
  const override = Number(process.env.OCTO_TAB_HIBERNATE_MS);
  if (Number.isFinite(override) && override > 0) return override;
  return ctx.lowSpecMode ? LOW_SPEC_HIBERNATE_MS : DEFAULT_HIBERNATE_MS;
}

function hibernateEntry(entry) {
  if (!entry || entry.id === activeId || entry.hibernated || !entry.view) return false;
  const view = entry.view;
  const wc = view.webContents;
  if (wc && !wc.isDestroyed()) {
    const nextUrl = wc.getURL() || entry.url;
    if (isTikTokUrl(nextUrl)) {
      entry.url = nextUrl;
      entry.kind = classifyTabUrl(nextUrl);
    }
    const rawTitle = wc.getTitle();
    if (rawTitle || !entry.customTitle) {
      entry.title = cleanPageTitle(rawTitle, entry.url, entry.kind);
    }
  }
  entry.view = null;
  entry.hibernated = true;
  entry.loading = false;
  try {
    if (wc && !wc.isDestroyed()) {
      require('./auto-theme')
        .detach(wc)
        .catch(() => {});
    }
    if (ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.contentView.removeChildView(view);
    }
    if (wc && !wc.isDestroyed()) wc.close();
  } catch {
    /* view уже уничтожен */
  }
  logger.info('tabs', 'hibernate', { id: entry.id });
  return true;
}

function unloadInactive({ maxAgeMs = 0 } = {}) {
  if (!tabEntries.length) return 0;
  const now = Date.now();
  const limit = Math.max(0, Number(maxAgeMs) || 0);
  let count = 0;
  for (const entry of tabEntries) {
    if (entry.id === activeId || entry.hibernated || !entry.view) continue;
    const age = now - (entry.lastActiveAt || 0);
    if (limit > 0 && age < limit) continue;
    if (hibernateEntry(entry)) count += 1;
  }
  if (count > 0) {
    syncContextState();
    syncBackgroundThrottling();
    pushState();
  }
  return count;
}

function ensureHibernateTimer() {
  if (hibernateTimer) return;
  if (process.env.OCTO_E2E && !process.env.OCTO_TAB_HIBERNATE_MS) return;
  const override = Number(process.env.OCTO_TAB_HIBERNATE_MS);
  const pollMs =
    Number.isFinite(override) && override > 0 ? Math.min(60_000, Math.max(50, override)) : 60_000;
  hibernateTimer = setInterval(() => {
    if (!tabEntries.length) return;
    unloadInactive({ maxAgeMs: hibernateMaxAgeMs() });
  }, pollMs);
  if (typeof hibernateTimer.unref === 'function') hibernateTimer.unref();
}

function activate(tabId, { focus = true } = {}) {
  const targetEntry =
    tabId === 'feed' ? null : tabEntries.find((entry) => entry.id === tabId) || null;
  const targetId = targetEntry ? targetEntry.id : 'feed';
  if (targetId === activeId) {
    if (targetEntry && targetEntry.hibernated) {
      wakeEntry(targetEntry);
      syncContextState();
      syncBackgroundThrottling();
      layoutSoon();
      pushState();
    }
    if (focus) focusActiveIfReady();
    return true;
  }

  const prevId = activeId;
  const prevEntry = prevId === 'feed' ? null : tabEntries.find((entry) => entry.id === prevId);
  if (prevId === 'feed') {
    feedPausedByTab = Boolean(ctx.playing);
    pauseWebContents(ctx.view?.webContents);
  } else if (prevEntry) {
    prevEntry.lastActiveAt = Date.now();
    pauseWebContents(prevEntry.view?.webContents);
  }

  require('./find').close({ focusView: false });
  activeId = targetId;
  if (targetEntry) {
    targetEntry.lastActiveAt = Date.now();
    if (
      targetEntry.hibernated ||
      !targetEntry.view ||
      targetEntry.view.webContents?.isDestroyed()
    ) {
      wakeEntry(targetEntry);
    }
  }
  syncContextState();
  syncBackgroundThrottling();

  if (targetId === 'feed') {
    const feedWc = ctx.view?.webContents;
    if (feedPausedByTab) {
      feedPausedByTab = false;
      if (feedWc && !feedWc.isDestroyed() && !ctx.pipActive) {
        resumeWebContents(feedWc);
      }
    }
  }

  logger.info('tabs', 'activate', { prevId, nextId: activeId });
  layoutSoon();
  const nextWc = activeWebContents();
  if (nextWc) require('./cosmetics').schedule(180, nextWc, { force: true });
  pushState();
  if (focus) focusActiveIfReady();
  return true;
}

function removeEntry(entry, { activateFallback = true } = {}) {
  const index = tabEntries.indexOf(entry);
  if (index === -1) return false;

  const wasActive = activeId === entry.id;
  tabEntries.splice(index, 1);

  const wc = entry.view?.webContents;
  if (entry.view) {
    try {
      if (wc && !wc.isDestroyed()) {
        require('./auto-theme')
          .detach(wc)
          .catch(() => {});
      }
      if (ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.contentView.removeChildView(entry.view);
      }
      if (wc && !wc.isDestroyed()) wc.close();
    } catch {
      /* view уже уничтожен */
    }
  }

  logger.info('tabs', 'close', { id: entry.id, remaining: tabEntries.length });

  if (wasActive && activateFallback) {
    const next = tabEntries[index] || tabEntries[index - 1] || null;
    activeId = next ? next.id : 'feed';
    if (activeId === 'feed' && feedPausedByTab) {
      feedPausedByTab = false;
      const feedWc = ctx.view?.webContents;
      if (feedWc && !feedWc.isDestroyed() && !ctx.pipActive) {
        resumeWebContents(feedWc);
      }
    }
    require('./find').close({ focusView: false });
    syncContextState();
    syncBackgroundThrottling();
    layoutSoon();
    const nextWc = activeWebContents();
    if (nextWc) require('./cosmetics').schedule(180, nextWc, { force: true });
    pushState();
    focusActiveIfReady();
    return true;
  }

  syncContextState();
  syncBackgroundThrottling();
  layoutSoon();
  pushState();
  return true;
}

function close(tabId) {
  if (!tabId || tabId === 'feed') return false;
  const entry = tabEntries.find((item) => item.id === tabId);
  if (!entry) return false;
  return removeEntry(entry, { activateFallback: true });
}

function closeActive() {
  const entry = activeEntry();
  if (!entry) return false;
  return close(entry.id);
}

function closeAll() {
  if (!tabEntries.length) return false;
  const list = tabEntries.slice();
  tabEntries = [];
  for (const entry of list) {
    const wc = entry.view?.webContents;
    try {
      if (wc && !wc.isDestroyed()) {
        require('./auto-theme')
          .detach(wc)
          .catch(() => {});
      }
      if (ctx.win && !ctx.win.isDestroyed() && entry.view) {
        ctx.win.contentView.removeChildView(entry.view);
      }
      if (wc && !wc.isDestroyed()) wc.close();
    } catch {
      /* уже закрыто */
    }
  }
  const wasTab = activeId !== 'feed';
  activeId = 'feed';
  if (wasTab && feedPausedByTab) {
    feedPausedByTab = false;
    const feedWc = ctx.view?.webContents;
    if (feedWc && !feedWc.isDestroyed() && !ctx.pipActive) {
      resumeWebContents(feedWc);
    }
  }
  require('./find').close({ focusView: false });
  syncContextState();
  syncBackgroundThrottling();
  logger.info('tabs', 'closeAll');
  layoutSoon();
  pushState();
  focusActiveIfReady();
  return true;
}

function resetAll() {
  feedPausedByTab = false;
  if (!tabEntries.length && activeId === 'feed') return;
  closeAll();
}

function cycle(delta = 1) {
  if (!tabEntries.length) return false;
  const order = ['feed', ...tabEntries.map((entry) => entry.id)];
  const currentIndex = Math.max(0, order.indexOf(activeId));
  const step = delta < 0 ? -1 : 1;
  const nextIndex = (currentIndex + step + order.length) % order.length;
  return activate(order[nextIndex]);
}

function open(rawUrl, options = {}) {
  const url = normalizeTargetUrl(rawUrl);
  if (!isTikTokUrl(url) || isTikTokAuthUrl(url)) return null;
  try {
    if (require('./chat').isChatPanelUrl(url)) {
      require('./chat').open(url);
      return null;
    }
  } catch {
    /* chat не обязателен */
  }
  if (!ctx.win || ctx.win.isDestroyed() || !ctx.view || ctx.view.webContents.isDestroyed()) {
    return null;
  }
  if (!options.forceNew && isFeedUrl(url)) {
    return openInFeed(url, { background: Boolean(options.background) });
  }

  const comparable = normalizeComparableUrl(url);
  if (comparable && !options.forceNew) {
    const existing = tabEntries.find((entry) => normalizeComparableUrl(entry.url) === comparable);
    if (existing) {
      if (options.seekTo > 0) {
        if (existing.hibernated || !existing.view || existing.view.webContents?.isDestroyed()) {
          if (!options.background) {
            wakeEntry(existing, { seekTo: options.seekTo });
            activate(existing.id);
            return existing.id;
          }
          existing.pendingSeek = Number(options.seekTo);
        } else {
          const wc = existing.view?.webContents;
          if (wc && !wc.isDestroyed()) {
            require('./player').seekToSeconds?.(wc, options.seekTo);
          }
        }
      }
      if (!options.background) activate(existing.id);
      return existing.id;
    }
  }

  if (tabEntries.length >= MAX_TABS) {
    const victim =
      tabEntries.find((entry) => entry.id !== activeId && entry.hibernated) ||
      tabEntries.find((entry) => entry.id !== activeId) ||
      tabEntries[0];
    if (victim) removeEntry(victim, { activateFallback: false });
  }

  const kind = classifyTabUrl(url);
  const initialTitle =
    typeof options.title === 'string' && options.title.trim()
      ? options.title.trim().slice(0, 64)
      : fallbackTitleForUrl(url, kind);

  const entry = {
    id: `tab-${++seq}`,
    url,
    title: initialTitle,
    customTitle: Boolean(typeof options.title === 'string' && options.title.trim()),
    kind,
    loading: true,
    hibernated: false,
    lastActiveAt: Date.now(),
    pendingSeek: Number(options.seekTo) > 0 ? Number(options.seekTo) : 0,
    view: null,
  };
  tabEntries.push(entry);
  ensureHibernateTimer();

  attachTabView(entry, { background: Boolean(options.background), seekTo: options.seekTo });

  logger.info('tabs', 'open', {
    id: entry.id,
    kind,
    background: Boolean(options.background),
    url: logger.sanitizeUrl(url),
  });

  syncContextState();
  if (!options.background) {
    activate(entry.id);
  } else {
    entry.view?.setVisible(false);
    layoutSoon();
    pushState();
  }
  return entry.id;
}

function wakeEntry(entry, { seekTo = 0 } = {}) {
  if (!entry) return false;
  if (!entry.hibernated && entry.view && !entry.view.webContents?.isDestroyed()) return false;
  entry.hibernated = false;
  entry.loading = true;
  entry.lastActiveAt = Date.now();
  attachTabView(entry, { background: false, seekTo: seekTo || entry.pendingSeek || 0 });
  entry.pendingSeek = 0;
  logger.info('tabs', 'wake', { id: entry.id });
  return true;
}

function attachTabView(entry, options = {}) {
  const mainWc = ctx.view.webContents;
  const ses = mainWc.session;
  const url = entry.url;
  const kind = entry.kind;

  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      backgroundThrottling: Boolean(options.background),
      preload: REGION_PRELOAD,
    },
  });

  entry.view = view;
  ctx.win.contentView.addChildView(view);
  const initialBounds = require('./app-context').contentBounds?.();
  if (initialBounds) view.setBounds(initialBounds);
  if (options.background) view.setVisible(false);
  keepChatOnTop();

  const cosmetics = require('./cosmetics');
  const autoTheme = require('./auto-theme');
  const chat = require('./chat');
  const chatEnhancements = require('./chat-enhancements');
  const { handleShortcut } = require('./shortcuts');
  const { attachContextMenu } = require('./menu');
  const { openExternal } = require('./links');
  const { registerOAuthPopup } = require('./hardening');
  const history = require('./history');
  const player = require('./player');
  const find = require('./find');

  view.setBackgroundColor(cosmetics.pageBackgroundColor());
  const wc = view.webContents;
  wc.setZoomFactor(readState().zoomFactor ?? 1);
  if (mainWc.isAudioMuted()) wc.setAudioMuted(true);
  require('./document-pip').install(wc);

  const syncMeta = () => {
    if (wc.isDestroyed() || entry.view !== view) return;
    const nextUrl = wc.getURL() || entry.url;
    if (isTikTokUrl(nextUrl)) {
      entry.url = nextUrl;
      entry.kind = classifyTabUrl(nextUrl);
    }
    const rawTitle = wc.getTitle();
    if (rawTitle || !entry.customTitle) {
      entry.title = cleanPageTitle(rawTitle, entry.url, entry.kind);
    }
    entry.loading = wc.isLoading();
    syncContextState();
    pushState();
  };

  wc.on('will-navigate', (event, navUrl, _isInPlace, isMainFrame) => {
    const isMain =
      typeof event?.isMainFrame === 'boolean' ? event.isMainFrame : isMainFrame !== false;
    if (!isMain || (event?.frame && event.frame !== wc.mainFrame)) return;
    if (chat.interceptNavigation(navUrl, wc.getURL())) {
      event.preventDefault();
      return;
    }
    if (
      (entry.kind === 'studio' || classifyTabUrl(wc.getURL()) === 'studio') &&
      isFeedUrl(navUrl)
    ) {
      event.preventDefault();
      openInFeed(navUrl);
      return;
    }
    if (isInternalUrl(navUrl)) return;
    event.preventDefault();
    openExternal(navUrl);
  });

  wc.on('will-redirect', (event, redirUrl, _isInPlace, isMainFrame) => {
    if (!isMainFrame) return;
    const current = wc.getURL();
    if ((entry.kind === 'studio' || classifyTabUrl(current) === 'studio') && isFeedUrl(redirUrl)) {
      event.preventDefault();
      openInFeed(redirUrl);
      return;
    }
    const inAuthFlow =
      isTikTokAuthUrl(current) || (!isTikTokUrl(current) && isOAuthPopupUrl(current));
    if (isInternalUrl(redirUrl) || (inAuthFlow && isOAuthPopupUrl(redirUrl))) return;
    event.preventDefault();
    openExternal(redirUrl);
  });

  wc.setWindowOpenHandler(({ url: popupUrl, disposition }) => {
    const documentPip = require('./document-pip');
    if (documentPip.isDocumentPipRequest(popupUrl, disposition)) {
      return documentPip.windowOpenResponse(wc);
    }
    if (isTikTokAuthUrl(popupUrl) && disposition === 'new-window') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: require('./view').authWindowOptions(),
      };
    }
    if (isTikTokUrl(popupUrl)) {
      open(popupUrl);
      return { action: 'deny' };
    }
    const allowBlankPopup =
      (!popupUrl || /^about:blank$/i.test(popupUrl)) &&
      (disposition === 'new-window' ||
        (disposition === 'foreground-tab' && isTikTokAuthUrl(wc.getURL())));
    if (isAuthUrl(popupUrl) || allowBlankPopup) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: require('./view').authWindowOptions(),
      };
    }
    openExternal(popupUrl);
    return { action: 'deny' };
  });

  wc.on('did-create-window', (childWin) => {
    registerOAuthPopup(childWin?.webContents);
    require('./view').attachOAuthChrome(childWin);
  });

  let pendingSeek = Number(options.seekTo) > 0 ? Number(options.seekTo) : 0;
  let lastTabUrl = '';
  let tabPlayerApplied = false;
  let tabStopLoadingApplied = false;
  const isTabFeedRoute = (rawUrl) => {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
      const p = new URL(rawUrl).pathname;
      if (p === '/' || /^\/(?:foryou|following|friends)(?:\/|$)/i.test(p)) return true;
      return /^\/@[^/]+\/(?:video|photo)\/\d+/i.test(p);
    } catch {
      return false;
    }
  };

  wc.on('did-start-loading', syncMeta);
  wc.on('did-stop-loading', () => {
    syncMeta();
    if (tabStopLoadingApplied) return;
    tabStopLoadingApplied = true;
    cosmetics.schedule(600, wc);
    if (chatEnhancements.isChatPageUrl(wc.getURL()) || chatEnhancements.hasChatSubframe(wc)) {
      chatEnhancements.apply(wc);
    }
  });
  wc.on('did-navigate', () => {
    lastTabUrl = wc.getURL();
    tabPlayerApplied = false;
    tabStopLoadingApplied = false;
    cosmetics.resetFrameState(wc);
    chatEnhancements.resetFrameState(wc);
    require('./library').resetSeekMarkerCache(wc);
    if (activeId === entry.id) find.resetOnNavigate();
    history.noteVideo(lastTabUrl, wc.getTitle());
    syncMeta();
  });
  wc.on('did-navigate-in-page', () => {
    const prevTabUrl = lastTabUrl;
    const curTabUrl = wc.getURL();
    lastTabUrl = curTabUrl;
    const feedSwipe = isTabFeedRoute(prevTabUrl) && isTabFeedRoute(curTabUrl);
    history.noteVideo(curTabUrl, wc.getTitle());
    if (feedSwipe) cosmetics.schedule(1400, wc, { light: true });
    else cosmetics.schedule(500, wc);
    if (chatEnhancements.isChatPageUrl(curTabUrl) || chatEnhancements.hasChatSubframe(wc)) {
      chatEnhancements.apply(wc);
    }
    if (!tabPlayerApplied) {
      tabPlayerApplied = true;
      player.applyToContents(wc);
    }
    require('./library').syncSeekMarkers(wc, { spa: true });
    syncMeta();
    try {
      require('./plugins').onPageNavigate(
        { url: curTabUrl, title: wc.getTitle(), tabId: entry.id, spa: true },
        wc,
      );
    } catch {
      /* plugins ещё не готов */
    }
  });
  wc.on('page-title-updated', (_event, title) => {
    history.updateTitle(wc.getURL(), title);
    syncMeta();
  });

  wc.on('dom-ready', () => {
    lastTabUrl = wc.getURL();
    tabPlayerApplied = true;
    cosmetics.apply(wc);
    chatEnhancements.apply(wc);
    autoTheme.sync(wc).catch(() => {});
    player.applyToContents(wc);
    require('./media').apply();
    require('./fullscreen-nav').apply();
    require('./library').syncSeekMarkers(wc);
    require('./plugins').onPageReady(
      { url: wc.getURL(), title: wc.getTitle(), tabId: entry.id },
      wc,
    );
    syncMeta();
  });
  wc.on('did-finish-load', () => {
    cosmetics.injectFrameStyles(wc).catch(() => {});
    cosmetics.schedule(600, wc);
    chatEnhancements.apply(wc);
    autoTheme.sync(wc).catch(() => {});
    player.applyToContents(wc);
    syncMeta();
    if (pendingSeek > 0) {
      const targetSec = pendingSeek;
      pendingSeek = 0;
      setTimeout(() => {
        if (!wc.isDestroyed()) player.seekToSeconds(wc, targetSec);
      }, 900);
    }
  });
  wc.on('did-frame-finish-load', (_event, isMainFrame, frameProcessId, frameRoutingId) => {
    if (isMainFrame) return;
    let frame = null;
    try {
      frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
    } catch {
      frame = null;
    }
    cosmetics.injectFrameStyles(wc, frame ? { frame } : undefined).catch(() => {});
    chatEnhancements.apply(wc);
    try {
      if (frame) require('./plugins').onFrameReady(wc, frame);
    } catch {
      /* фрейм уже ушёл */
    }
  });
  wc.on('did-frame-navigate', () => {
    cosmetics.injectFrameStyles(wc).catch(() => {});
    chatEnhancements.apply(wc);
  });
  wc.on('found-in-page', (_event, result) => {
    if (activeId === entry.id) find.onFound(result);
  });
  wc.on('enter-html-full-screen', () => {
    if (activeId !== entry.id) return;
    require('./fullscreen-nav').onEnterFullscreen();
    ctx.htmlFullscreen = true;
    require('./app-context').setPanelOpen(false, { persist: false });
    layoutSoon();
    pushState();
  });
  wc.on('leave-html-full-screen', () => {
    if (activeId !== entry.id) return;
    if (require('./fullscreen-nav').onLeaveFullscreen()) return;
    ctx.htmlFullscreen = false;
    layoutSoon();
    pushState();
  });

  wc.on('before-input-event', handleShortcut);
  attachContextMenu(wc);
  chat.attach(wc);
  chatEnhancements.attach(wc);
  attachLinkInterceptor(wc, { allowAuto: false });

  wc.once('destroyed', () => {
    if (entry.view !== view) return;
    if (tabEntries.includes(entry)) removeEntry(entry, { activateFallback: true });
  });

  autoTheme.setEnabled(wc, cosmetics.isEnabled('dark-theme')).catch(() => {});
  const loadOpts = kind === 'profile' ? { extraHeaders: profileRoute.NO_CACHE_HEADERS } : undefined;
  wc.loadURL(url, loadOpts).catch((err) => {
    logger.warn('tabs', 'loadURL failed', { id: entry.id, err: err?.message });
  });
}

module.exports = {
  MAX_TABS,
  isFeedUrl,
  feedRouteKind,
  classifyTabUrl,
  shouldAutoOpenInTab,
  normalizeComparableUrl,
  fallbackTitleForUrl,
  syncPrefs,
  setAuto,
  toggleAuto,
  attachFeed,
  open,
  activate,
  close,
  closeActive,
  closeAll,
  resetAll,
  unloadInactive,
  cycle,
  isFeedActive,
  activeTab: activeEntry,
  activeView,
  activeContents: activeWebContents,
  activeWebContents,
  isTabActive,
  isTabContents,
  viewForContents,
  webContentsById,
  allViews: allTabViews,
  allWebContents: allTabWebContents,
  allTabViews,
  allTabWebContents,
  getStatePayload,
  getPublicState,
};
