'use strict';

const path = require('node:path');
const { WebContentsView, session, webFrameMain } = require('electron');
const {
  HOME_URL,
  PARTITION,
  REGION_PRELOAD,
  isTikTokUrl,
  isTikTokAuthUrl,
  isAuthUrl,
  isOAuthPopupUrl,
  isInternalUrl,
  parseUnreadCount,
} = require('./shared');
const {
  ctx,
  layout,
  pushState,
  toast,
  setUnread,
  setPanelOpen,
  syncViewVisibility,
  applyWelcomeAudio,
} = require('./app-context');
const { prepareSession } = require('./session');
const { readState, writeStateDeferred } = require('./store');
const { openExternal } = require('./links');
const { attachContextMenu } = require('./menu');
const { handleShortcut } = require('./shortcuts');
const cosmetics = require('./cosmetics');
const ads = require('./ads');
const player = require('./player');
const media = require('./media');
const pip = require('./pip');
const documentPip = require('./document-pip');
const fullscreenNav = require('./fullscreen-nav');
const feedKeys = require('./feed-keys');
const qr = require('./qr');
const stats = require('./stats');
const focus = require('./focus');
const filters = require('./filters');
const customCode = require('./custom-code');
const mpris = require('./mpris');
const find = require('./find');
const plugins = require('./plugins');
const chatEnhancements = require('./chat-enhancements');
const region = require('./region');
const autoTheme = require('./auto-theme');
const chat = require('./chat');
const tabs = require('./tabs');
const resilience = require('./resilience');
const windowsMedia = require('./windows-media');
const profiles = require('./profiles');
const history = require('./history');
const profileRoute = require('./profile-route');
const { registerOAuthPopup } = require('./hardening');
const deepLinks = require('./deep-links');
const webCache = require('./web-cache');
const logger = require('./logger');

async function logAuthCookieSummary(ses, reason) {
  if (!ses || !ses.cookies) return;
  try {
    const cookies = await profileRoute.listTikTokCookies(ses);
    const names = new Set(cookies.map((c) => c.name));
    logger.info('auth:cookies', reason, {
      count: cookies.length,
      sessionid: names.has('sessionid') || names.has('sessionid_ss'),
      sid_tt: names.has('sid_tt'),
      uid_tt: names.has('uid_tt'),
      passport_csrf: names.has('passport_csrf_token'),
      ttwid: names.has('ttwid'),
      store_country: names.has('store-country-code'),
      store_country_sign: names.has('store-country-sign'),
    });
  } catch (err) {
    logger.warn('auth:cookies', 'failed to inspect cookie summary', err?.message);
  }
}

/** Окно OAuth: то же persistent-хранилище, без системной рамки, Node и preload. */
function authWindowOptions() {
  return {
    width: 520,
    height: 760,
    parent: ctx.win ?? undefined,
    frame: false,
    autoHideMenuBar: true,
    minimizable: false,
    maximizable: false,
    backgroundColor: ctx.themeTokens?.surface || '#191624',
    webPreferences: {
      session: session.fromPartition(profiles.activePartition() || PARTITION),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
}

function attachOAuthChrome(childWin) {
  if (!childWin || childWin.isDestroyed()) return;
  try {
    childWin.setMenuBarVisibility(false);
  } catch {
    /* окно закрывается */
  }
  const cwc = childWin.webContents;
  if (!cwc || cwc.isDestroyed()) return;
  const ses = cwc.session;

  cwc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'Escape' && !input.control && !input.meta && !input.alt) {
      event.preventDefault();
      childWin.close();
      return;
    }
    if ((input.control || input.meta) && !input.alt && input.key?.toLowerCase() === 'w') {
      event.preventDefault();
      childWin.close();
    }
  });

  const injectBar = () => {
    if (childWin.isDestroyed() || cwc.isDestroyed()) return;
    const tokens = ctx.themeTokens || {};
    const bg = tokens.surfaceContainerLow || '#211d30';
    const fg = tokens.onSurface || '#ddd2e0';
    const muted = tokens.onSurfaceVariant || '#b8aec8';
    const border = tokens.outlineVariant || '#47405e';
    const errBg = tokens.errorContainer || '#601410';
    const errFg = tokens.onErrorContainer || '#f9dedc';
    const css = `
      html { padding-top: 34px !important; }
      #octo-oauth-bar {
        position: fixed !important;
        inset: 0 0 auto 0 !important;
        z-index: 2147483647 !important;
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        height: 34px !important;
        padding: 0 6px 0 12px !important;
        background: ${bg} !important;
        color: ${fg} !important;
        border-bottom: 1px solid ${border} !important;
        font: 600 12px/1 'Inter', system-ui, sans-serif !important;
        user-select: none !important;
        -webkit-app-region: drag !important;
        box-sizing: border-box !important;
      }
      #octo-oauth-bar-title {
        overflow: hidden !important;
        color: ${muted} !important;
        white-space: nowrap !important;
        text-overflow: ellipsis !important;
      }
      #octo-oauth-bar-close {
        display: grid !important;
        place-items: center !important;
        width: 26px !important;
        height: 24px !important;
        padding: 0 !important;
        border: 0 !important;
        border-radius: 9999px !important;
        background: transparent !important;
        color: ${muted} !important;
        cursor: pointer !important;
        -webkit-app-region: no-drag !important;
      }
      #octo-oauth-bar-close:hover {
        background: ${errBg} !important;
        color: ${errFg} !important;
      }
    `;
    cwc.insertCSS(css, { cssOrigin: 'user' }).catch(() => {});
    const hostText = (() => {
      try {
        return new URL(cwc.getURL()).hostname || 'Вход';
      } catch {
        return 'Вход';
      }
    })();
    cwc
      .executeJavaScript(
        `(() => {
          const root = document.documentElement;
          if (!root) return;
          let bar = document.getElementById('octo-oauth-bar');
          if (!bar) {
            bar = document.createElement('div');
            bar.id = 'octo-oauth-bar';
            const title = document.createElement('span');
            title.id = 'octo-oauth-bar-title';
            const btn = document.createElement('button');
            btn.id = 'octo-oauth-bar-close';
            btn.type = 'button';
            btn.setAttribute('aria-label', 'Закрыть');
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('viewBox', '0 0 20 20');
            svg.setAttribute('width', '14');
            svg.setAttribute('height', '14');
            svg.setAttribute('stroke', 'currentColor');
            svg.setAttribute('stroke-width', '1.7');
            svg.setAttribute('stroke-linecap', 'round');
            const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            p.setAttribute('d', 'M6.4 6.4l7.2 7.2M13.6 6.4l-7.2 7.2');
            svg.appendChild(p);
            btn.appendChild(svg);
            btn.addEventListener('click', () => window.close());
            bar.append(title, btn);
            root.appendChild(bar);
          }
          const titleEl = document.getElementById('octo-oauth-bar-title');
          if (titleEl) titleEl.textContent = ${JSON.stringify(hostText)};
        })()`,
        false,
      )
      .catch(() => {});
  };

  cwc.on('dom-ready', injectBar);
  cwc.on('did-navigate', (_event, url, httpResponseCode, httpStatusText) => {
    logger.info('oauth', 'did-navigate', {
      url: logger.sanitizeUrl(url),
      status: httpResponseCode,
      statusText: httpStatusText,
    });
    injectBar();
  });
  cwc.on('did-navigate-in-page', (_event, url) => {
    logger.debug('oauth', 'did-navigate-in-page', { url: logger.sanitizeUrl(url) });
    injectBar();
  });
  cwc.on('did-start-navigation', (details) => {
    if (details?.isMainFrame) {
      logger.info('oauth', 'did-start-navigation', {
        url: logger.sanitizeUrl(details.url),
        inPlace: Boolean(details.isSameDocument),
      });
    }
  });
  cwc.on('did-redirect-navigation', (details) => {
    if (details?.isMainFrame) {
      logger.info('oauth', 'did-redirect-navigation', { url: logger.sanitizeUrl(details.url) });
    }
  });
  cwc.on('did-finish-load', () => {
    logger.info('oauth', 'did-finish-load', { url: logger.sanitizeUrl(cwc.getURL()) });
  });
  cwc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    logger.error('oauth', 'did-fail-load', {
      code,
      description,
      url: logger.sanitizeUrl(url),
    });
  });
  cwc.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 'warning') {
      logger.throttled(
        `oauth-console:${String(event.message).slice(0, 60)}`,
        2000,
        event.level === 'error' ? 'ERROR' : 'WARN',
        'oauth:console',
        event.message,
      );
    }
  });
  cwc.on('render-process-gone', (_event, details) => {
    logger.error('oauth', 'render-process-gone', details);
  });
  childWin.on('closed', () => {
    logger.info('oauth', 'popup closed');
    logAuthCookieSummary(ses, 'after-oauth-close');
  });
}

async function syncOwnProfile(
  wc,
  ses,
  partition,
  isCurrent,
  attempt = 0,
  { skipIfKnown = false } = {},
) {
  if (!wc || wc.isDestroyed() || (isCurrent && !isCurrent())) return;
  const currentUrl = wc.getURL();
  if (!isTikTokUrl(currentUrl) || isTikTokAuthUrl(currentUrl)) return;

  const targetPartition = partition || PARTITION;
  if (
    skipIfKnown &&
    !profileRoute.hasPendingRedirect(wc) &&
    profileRoute.getKnownProfilePath(targetPartition)
  ) {
    return;
  }
  const loggedIn = await profileRoute.hasAuthCookies(ses);
  if (!wc || wc.isDestroyed() || (isCurrent && !isCurrent())) return;
  if (!loggedIn) {
    profileRoute.clearKnownProfilePath(targetPartition);
    if (profileRoute.consumePendingRedirect(wc)) {
      wc.loadURL('https://www.tiktok.com/login').catch(() => {});
    }
    return;
  }

  const found = await profileRoute.probeProfileFromPage(wc);
  if (found) profileRoute.setKnownProfilePath(targetPartition, found);
  if (!wc || wc.isDestroyed() || (isCurrent && !isCurrent())) return;

  if (!profileRoute.hasPendingRedirect(wc)) return;

  const targetPath = found || profileRoute.getKnownProfilePath(targetPartition);
  if (targetPath) {
    profileRoute.setPendingRedirect(wc, false);
    if (!profileRoute.isOwnProfileUrl(wc.getURL(), targetPath)) {
      logger.info('sidenav', 'resolved pending profile redirect');
      wc.loadURL(`https://www.tiktok.com${targetPath}`, {
        extraHeaders: profileRoute.NO_CACHE_HEADERS,
      }).catch(() => {});
    }
    return;
  }

  if (attempt < 1) {
    setTimeout(() => {
      syncOwnProfile(wc, ses, targetPartition, isCurrent, attempt + 1).catch(() => {});
    }, 700);
  } else {
    profileRoute.setPendingRedirect(wc, false);
  }
}

function startUrl() {
  if (resilience.isSafeMode()) return HOME_URL;
  const saved = readState();
  // В тестах и при явном OCTO_HOME_URL не восстанавливаем прошлую страницу.
  if (process.env.OCTO_HOME_URL) return HOME_URL;
  if (saved.restoreSession === false) return HOME_URL;
  return isTikTokUrl(saved.lastUrl) && !isTikTokAuthUrl(saved.lastUrl) ? saved.lastUrl : HOME_URL;
}

let currentRetryHandler = null;

function createView(urlOverride) {
  if (!ctx.win) return;

  // Забираем ожидающий deep link до асинхронной подготовки сессии,
  // иначе отложенный startUrl() перетрёт открытый по ссылке ролик.
  const initialTarget = urlOverride || require('./deep-links').takePending();
  const partition = profiles.activePartition();
  const ses = prepareSession(partition);
  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      // Свёрнутое или перекрытое окно не должно замедлять таймеры и видео:
      // иначе ролик замирает и сайт об этом не узнаёт.
      backgroundThrottling: false,
      v8CacheOptions: 'bypassHeatCheck',
      // Свои preload в контент TikTok не подключаем: страница недоверенная.
      // Единственное исключение — подмена региона: preload ничего не отдаёт
      // странице, contextIsolation и sandbox остаются включёнными.
      preload: REGION_PRELOAD,
    },
  });

  const isCurrent = () => ctx.view === view;
  ctx.view = view;
  ctx.win.contentView.addChildView(view);
  logger.info('view', 'createView', {
    profile: profiles.activeProfile()?.id,
    partition,
    proxy: logger.describeProxy(ctx.region.proxy),
    dpi: Boolean(ctx.dpi?.active),
    urlOverride: urlOverride ? logger.sanitizeUrl(urlOverride) : '',
  });

  const viewCreatedAt = Date.now();
  const wc = view.webContents;
  try {
    // Стартовый view не должен тормозиться фоновым троттлингом Chromium,
    // пока окно ещё скрыто или показан экран загрузки до dom-ready.
    wc.setBackgroundThrottling(false);
  } catch {
    /* платформа не поддерживает переключение */
  }
  documentPip.install(wc);
  // Окно пересоздали, пока открыт мастер: новый view тоже должен молчать.
  if (ctx.welcome.open) applyWelcomeAudio(true, wc);
  const setOffline = (next) => {
    if (!isCurrent()) return;
    const value = Boolean(next);
    if (ctx.offline === value) return;
    ctx.offline = value;
    syncViewVisibility();
    pushState();
  };
  const setViewLoading = (next) => {
    if (!isCurrent()) return;
    const value = Boolean(next);
    if (ctx.viewLoading === value) return;
    ctx.viewLoading = value;
    syncViewVisibility();
    pushState();
  };
  setViewLoading(true);

  // Непрозрачный фон в цвет поверхности темы: полупрозрачный WebContentsView на Linux
  // заставляет композитор собирать видео через лишний слой, а жёсткий #000000
  // даёт чёрную вспышку в светлой теме и на экране входа.
  view.setBackgroundColor(cosmetics.pageBackgroundColor());
  wc.setZoomFactor(readState().zoomFactor ?? 1);

  // --- Навигация: внутри приложения только TikTok и OAuth --------------------
  wc.on('will-navigate', (event, url, _isInPlace, isMainFrame) => {
    // Навигации вложенных iframe (Business Suite, платежи, капча) не должны
    // перехватываться как уход основного окна или открываться во внешнем браузере.
    const isMain =
      typeof event?.isMainFrame === 'boolean' ? event.isMainFrame : isMainFrame !== false;
    if (!isMain || (event?.frame && event.frame !== wc.mainFrame)) return;
    // «Сообщения» живут в панели: не отдаём им всё окно, даже если клик
    // проскочил мимо перехватчика в странице.
    if (chat.interceptNavigation(url, wc.getURL())) {
      logger.info('view', 'will-navigate intercepted by chat panel', {
        url: logger.sanitizeUrl(url),
      });
      event.preventDefault();
      return;
    }
    if (tabs.shouldAutoOpenInTab(url, wc.getURL())) {
      logger.info('view', 'will-navigate intercepted to tab', {
        url: logger.sanitizeUrl(url),
      });
      event.preventDefault();
      tabs.open(url);
      return;
    }
    if (isInternalUrl(url)) {
      logger.info('view', 'will-navigate internal', { url: logger.sanitizeUrl(url) });
      return;
    }
    logger.info('view', 'will-navigate external', { url: logger.sanitizeUrl(url) });
    event.preventDefault();
    openExternal(url);
  });

  wc.on('will-redirect', (event, url, _isInPlace, isMainFrame) => {
    if (!isMainFrame) return;
    const current = wc.getURL();
    const inAuthFlow =
      isTikTokAuthUrl(current) || (!isTikTokUrl(current) && isOAuthPopupUrl(current));
    if (isInternalUrl(url) || (inAuthFlow && isOAuthPopupUrl(url))) {
      logger.info('view', 'will-redirect internal', { url: logger.sanitizeUrl(url) });
      return;
    }
    logger.warn('view', 'will-redirect external', { url: logger.sanitizeUrl(url) });
    event.preventDefault();
    openExternal(url);
  });

  wc.setWindowOpenHandler(({ url, frameName, disposition }) => {
    documentPip.clearPending(wc);
    // TikTok-страницы входа/паспорта, открытые как popup (например Twitter OAuth),
    // должны сохранять window.opener, поэтому оставляем их в popup-окне.
    if (isTikTokAuthUrl(url) && disposition === 'new-window') {
      logger.info('oauth', 'windowOpen allow tiktok auth popup', {
        url: logger.sanitizeUrl(url),
        frameName,
        disposition,
      });
      return { action: 'allow', overrideBrowserWindowOptions: authWindowOptions() };
    }
    // Внутренние ссылки TikTok с target=_blank: если открываем из ленты, бережём скролл во вкладке.
    if (isTikTokUrl(url)) {
      if (
        !isTikTokAuthUrl(url) &&
        !chat.isChatPanelUrl(url) &&
        !tabs.isFeedUrl(url) &&
        (disposition === 'background-tab' ||
          disposition === 'foreground-tab' ||
          disposition === 'new-window') &&
        ctx.tabs?.auto !== false
      ) {
        logger.info('view', 'windowOpen -> tab', {
          url: logger.sanitizeUrl(url),
          disposition,
        });
        tabs.open(url, { background: disposition === 'background-tab' });
        return { action: 'deny' };
      }
      if (tabs.isFeedUrl(url) && tabs.isFeedUrl(wc.getURL())) {
        const curKind = tabs.feedRouteKind?.(wc.getURL());
        const nextKind = tabs.feedRouteKind?.(url);
        if (curKind && curKind === nextKind) {
          logger.info('view', 'windowOpen feed-to-same-feed ignored', {
            url: logger.sanitizeUrl(url),
            disposition,
          });
          return { action: 'deny' };
        }
      }
      logger.info('view', 'windowOpen same-view TikTok', {
        url: logger.sanitizeUrl(url),
        disposition,
      });
      wc.loadURL(url);
      return { action: 'deny' };
    }
    // «Плавающий видеоплеер» TikTok — Document Picture-in-Picture:
    // documentPictureInPicture.requestWindow() открывает about:blank с
    // disposition 'other'. Electron по умолчанию закрывает такое окно до
    // показа, поэтому продвигаем его через document-pip.js в своё окно поверх всех.
    if (documentPip.isDocumentPipRequest(url, disposition)) {
      logger.info('view', 'windowOpen allow document PiP', { disposition });
      return documentPip.windowOpenResponse(wc);
    }
    // Окна OAuth (Google/Apple/Facebook/X) — безрамочные popup'ы поверх приложения.
    // Часть SDK открывает окно на about:blank и тут же перенаправляет его на провайдера;
    // дальнейшую навигацию в таком popup'е контролирует hardening.js.
    const allowBlankPopup =
      (!url || /^about:blank$/i.test(url)) &&
      (disposition === 'new-window' ||
        (disposition === 'foreground-tab' && isTikTokAuthUrl(wc.getURL())));
    if (isAuthUrl(url) || allowBlankPopup) {
      logger.info('oauth', 'windowOpen allow popup', {
        url: logger.sanitizeUrl(url),
        frameName,
        disposition,
      });
      return { action: 'allow', overrideBrowserWindowOptions: authWindowOptions() };
    }
    logger.info('view', 'windowOpen external deny', {
      url: logger.sanitizeUrl(url),
      disposition,
    });
    openExternal(url);
    return { action: 'deny' };
  });
  wc.on('did-create-window', (childWin, details) => {
    logger.info('oauth', 'did-create-window', { url: logger.sanitizeUrl(details?.url) });
    registerOAuthPopup(childWin?.webContents);
    attachOAuthChrome(childWin);
  });

  // --- Состояние -----------------------------------------------------------
  let navPushTimer = null;
  const refresh = () => {
    if (navPushTimer) {
      clearTimeout(navPushTimer);
      navPushTimer = null;
    }
    pushState();
  };
  const scheduleRefresh = () => {
    if (navPushTimer) return;
    navPushTimer = setTimeout(() => {
      navPushTimer = null;
      pushState();
    }, 80);
  };
  for (const event of ['did-start-loading', 'did-stop-loading', 'did-navigate']) {
    wc.on(event, refresh);
  }
  for (const event of ['did-navigate-in-page', 'page-title-updated']) {
    wc.on(event, scheduleRefresh);
  }

  // Предыдущий адрес нужен, чтобы отличить переход на сообщения из ленты от
  // внутреннего перехода уже открытой страницы сообщений, а также свайп ролика
  // в ленте от смены раздела сайта.
  let lastUrl = wc.getURL();
  let lastNavInPageUrl = '';
  let lastAttemptedUrl = '';
  let lastSpaFeedSwipe = false;

  const isFeedVideoRoute = (rawUrl) => {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
      const p = new URL(rawUrl).pathname;
      if (p === '/' || /^\/(?:foryou|following|friends)(?:\/|$)/i.test(p)) return true;
      return /^\/@[^/]+\/(?:video|photo)\/\d+/i.test(p);
    } catch {
      return false;
    }
  };

  const rememberUrl = (url) => {
    if (!isTikTokUrl(url)) return;
    // SPA меняет URL на каждом видео — складываем с stats/history в одну отложенную запись.
    writeStateDeferred({ lastUrl: url }, process.env.OCTO_E2E ? 150 : 2500);
  };

  wc.on('did-navigate', (_event, navUrl, httpResponseCode, httpStatusText) => {
    const previousUrl = lastUrl;
    lastUrl = wc.getURL();
    lastNavInPageUrl = '';
    navCommittedAt = Date.now();
    const committedUrl = lastUrl || navUrl || '';
    // Сервер ответил реальным HTTP-кодом: сбрасываем флаг предыдущего сбоя,
    // чтобы dom-ready сразу снял экран «Нет соединения», не дожидаясь did-finish-load.
    if (
      committedUrl &&
      !/^chrome-error:/i.test(committedUrl) &&
      httpResponseCode >= 200 &&
      httpResponseCode < 600
    ) {
      clearTimeout(retryTimer);
      retryTimer = null;
      loadFailed = false;
      loadFailures = 0;
      crashCount = 0;
    }
    scheduleCommitWatchdogs(navToken, committedUrl);
    chat.resetSubframeWatch(wc);
    cosmetics.resetFrameState(wc);
    chatEnhancements.resetFrameState(wc);
    require('./library').resetSeekMarkerCache(wc);
    logger.info('view', 'did-navigate', {
      url: logger.sanitizeUrl(lastUrl || navUrl),
      prev: logger.sanitizeUrl(previousUrl),
      status: httpResponseCode,
      statusText: httpStatusText,
    });
    ctx.playing = false;
    // Ссылка сменилась — старый QR-код показывал бы чужую страницу.
    qr.clear();
    player.clearAbLoop({ silent: true });
    find.resetOnNavigate();
    rememberUrl(wc.getURL());
    stats.noteVideo(wc.getURL());
    history.noteVideo(wc.getURL(), wc.getTitle());
    mpris.setPlaying(false);
    mpris.scheduleMetadata(1200);
    pushState();
    // Восстановленная сессия могла закончиться на /messages: показываем чат
    // панелью и возвращаем ленту вместо страницы на всё окно.
    if (chat.interceptNavigation(wc.getURL(), previousUrl)) {
      logger.info('view', 'restored /messages redirected to HOME_URL');
      wc.loadURL(HOME_URL).catch(() => {});
    } else {
      chat.noteMainNavigation(wc.getURL(), previousUrl);
    }
  });

  let lastMediaPausedAt = 0;
  let lastMediaStartedUrl = '';
  let lastLightRescanAt = 0;
  let playerAppliedToken = -1;
  let stopLoadingAppliedToken = -1;

  wc.on('did-navigate-in-page', () => {
    const previousUrl = lastUrl;
    const currentUrl = wc.getURL();
    lastUrl = currentUrl;
    lastSpaFeedSwipe = isFeedVideoRoute(previousUrl) && isFeedVideoRoute(currentUrl);
    if (currentUrl && currentUrl === previousUrl) return;
    logger.info('view', 'did-navigate-in-page', { url: logger.sanitizeUrl(currentUrl) });
    // SPA сменила ролик: старый QR показывал бы чужую ссылку.
    if (qr.clear()) pushState();
    player.clearAbLoop({ silent: true });
    rememberUrl(currentUrl);
    stats.noteVideo(currentUrl, { push: false });
    history.noteVideo(currentUrl, wc.getTitle(), { push: false });
    mpris.scheduleMetadata(1400);
    // SPA-роутер мог успеть уйти на страницу сообщений. Возвращаем ленту:
    // переписка уже открыта панелью слева.
    if (!chat.interceptNavigation(currentUrl, previousUrl)) {
      chat.noteMainNavigation(currentUrl, previousUrl);
      if (chat.isChatPanelUrl(currentUrl)) chat.scheduleDomDiagnostic(wc, 'view');
      return;
    }
    try {
      const history = wc.navigationHistory;
      const index = history.getActiveIndex();
      if (index > 0) history.goToIndex(index - 1);
      else wc.loadURL(HOME_URL);
    } catch {
      /* история недоступна — панель всё равно открыта */
    }
  });

  wc.on('media-started-playing', () => {
    if (!isCurrent()) return;
    const wasPlaying = ctx.playing;
    const now = Date.now();
    const curUrl = wc.getURL();
    // Короткий разрыв при буферизации или автоповторе того же ролика:
    // не гоняем лишние executeJavaScript-инъекции и полные пересканы DOM.
    const briefBlip =
      Boolean(lastMediaStartedUrl) &&
      curUrl === lastMediaStartedUrl &&
      (wasPlaying || (lastMediaPausedAt > 0 && now - lastMediaPausedAt < 1500));
    lastMediaStartedUrl = curUrl;
    ctx.playing = true;
    windowsMedia.setPlaying(true);
    mpris.setPlaying(true, { skipPositionSync: true });
    if (!briefBlip) {
      mpris.scheduleMetadata(1400);
    }
    if (playerAppliedToken !== navToken) {
      playerAppliedToken = navToken;
      player.apply();
    }
    if (!briefBlip && now - lastLightRescanAt >= 2500) {
      lastLightRescanAt = now;
      cosmetics.schedule(1400, wc, { force: true, light: true });
    }
    // Новое видео может быть другим по пропорциям — адаптивный PiP подстроится.
    pip.scheduleFit(600);
    require('./attention').onPlaybackChange();
    require('./app-context').syncBackgroundThrottling();
    if (!wasPlaying) pushState();
    plugins.onPlaybackChange({ skipVideoPoll: briefBlip, deferVideoPoll: !briefBlip });
  });

  wc.on('media-paused', () => {
    if (!isCurrent()) return;
    const wasPlaying = ctx.playing;
    lastMediaPausedAt = Date.now();
    ctx.playing = false;
    windowsMedia.setPlaying(false);
    mpris.setPlaying(false);
    require('./attention').onPlaybackChange();
    require('./app-context').syncBackgroundThrottling();
    if (wasPlaying) pushState();
    plugins.onPlaybackChange({ skipVideoPoll: true });
  });

  wc.on('page-title-updated', (_event, title) => {
    if (!isCurrent()) return;
    setUnread(parseUnreadCount(title));
    mpris.setTitle(title);
    history.updateTitle(wc.getURL(), title);
  });

  // --- Ошибки загрузки: повтор с backoff, без бесконечного цикла -----------
  let loadFailures = 0;
  let loadFailed = false;
  let crashCount = 0;
  let retryTimer = null;
  let crashTimer = null;
  let stallRevealTimer = null;
  let stallDiagTimer = null;
  let navToken = 0;
  let navStartedAt = 0;
  let navCommittedAt = 0;
  let domReadyLoggedToken = -1;

  const clearLoadTimers = () => {
    clearTimeout(stallRevealTimer);
    stallRevealTimer = null;
    clearTimeout(stallDiagTimer);
    stallDiagTimer = null;
  };

  const describeRunningServiceWorkers = () => {
    try {
      const running = ses.serviceWorkers?.getAllRunning?.();
      if (!running || typeof running !== 'object') return { swCount: 0, swScopes: [] };
      const list = Object.values(running);
      const swScopes = list
        .slice(0, 4)
        .map((info) => logger.sanitizeUrl(info?.scope || ''))
        .filter(Boolean);
      return { swCount: list.length, swScopes };
    } catch {
      return { swCount: 0, swScopes: [] };
    }
  };

  const scheduleCommitWatchdogs = (commitToken, commitUrl) => {
    clearLoadTimers();
    if (/^chrome-error:/i.test(commitUrl || '') || commitUrl === 'about:blank') return;

    // Если dom-ready не пришёл за 5 с после HTTP 200, раскрываем view заранее:
    // скрытый WebContentsView (Visibility::HIDDEN) в Chromium на Windows может
    // откладывать отрисовку/завершение загрузки, а фон view уже окрашен в цвет темы.
    stallRevealTimer = setTimeout(() => {
      stallRevealTimer = null;
      if (!isCurrent() || wc.isDestroyed() || loadFailed || commitToken !== navToken) return;
      if (domReadyLoggedToken === commitToken || !ctx.viewLoading) return;
      if (/^chrome-error:/i.test(wc.getURL() || '')) return;
      const now = Date.now();
      logger.warn('view', 'slow dom-ready after commit: revealing view early', {
        url: logger.sanitizeUrl(wc.getURL()),
        sinceCreateMs: now - viewCreatedAt,
        commitMs: navCommittedAt ? now - navCommittedAt : null,
        isLoading: wc.isLoading(),
        isLoadingMainFrame: wc.isLoadingMainFrame(),
        backgroundThrottling:
          typeof wc.getBackgroundThrottling === 'function' ? wc.getBackgroundThrottling() : null,
        winVisible: Boolean(ctx.win && !ctx.win.isDestroyed() && ctx.win.isVisible()),
      });
      try {
        wc.setBackgroundThrottling(false);
      } catch {
        /* уже уничтожен */
      }
      setViewLoading(false);
    }, 5000);
    if (typeof stallRevealTimer.unref === 'function') stallRevealTimer.unref();

    // Если dom-ready всё ещё не наступил через 8 с — пишем диагностический срез
    // (состояние renderer main thread, readyState и активные Service Worker).
    stallDiagTimer = setTimeout(() => {
      stallDiagTimer = null;
      if (!isCurrent() || wc.isDestroyed() || loadFailed || commitToken !== navToken) return;
      if (domReadyLoggedToken === commitToken) return;
      const now = Date.now();
      const sw = describeRunningServiceWorkers();
      const probeStart = Date.now();
      let probeDone = false;
      const probe = (wc.mainFrame || wc)
        .executeJavaScript('document.readyState', false)
        .then((rs) => String(rs || ''))
        .catch((err) => `error:${err?.message || 'unknown'}`)
        .finally(() => {
          probeDone = true;
        });
      const probeTimeout = new Promise((resolve) => {
        const t = setTimeout(() => resolve(probeDone ? '' : 'timeout'), 2000);
        if (typeof t.unref === 'function') t.unref();
      });
      Promise.race([probe, probeTimeout]).then((readyState) => {
        if (!isCurrent() || wc.isDestroyed() || domReadyLoggedToken === commitToken) return;
        logger.warn('view', 'dom-ready stalled after commit', {
          url: logger.sanitizeUrl(wc.getURL()),
          sinceCreateMs: now - viewCreatedAt,
          commitMs: navCommittedAt ? now - navCommittedAt : null,
          isLoading: wc.isLoading(),
          isLoadingMainFrame: wc.isLoadingMainFrame(),
          readyState,
          probeMs: Date.now() - probeStart,
          swCount: sw.swCount,
          swScopes: sw.swScopes,
          osPid: typeof wc.getOSProcessId === 'function' ? wc.getOSProcessId() : null,
        });
      });
    }, 8000);
    if (typeof stallDiagTimer.unref === 'function') stallDiagTimer.unref();
  };

  wc.on('did-start-navigation', (details) => {
    if (!isCurrent()) return;
    if (details && details.isMainFrame && !details.isSameDocument) {
      logger.info('view', 'did-start-navigation', { url: logger.sanitizeUrl(details.url) });
      if (!/^chrome-error:/i.test(details.url || '')) {
        clearTimeout(retryTimer);
        retryTimer = null;
        if (details.url && details.url !== 'about:blank') {
          lastAttemptedUrl = details.url;
        }
        navToken += 1;
        navStartedAt = Date.now();
        navCommittedAt = 0;
        clearLoadTimers();
        setViewLoading(true);
      }
    }
  });

  wc.on('did-redirect-navigation', (details) => {
    if (details && details.isMainFrame) {
      logger.info('view', 'did-redirect-navigation', { url: logger.sanitizeUrl(details.url) });
    }
  });

  wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isCurrent()) return;
    if (!isMainFrame) {
      if (code !== -3) {
        logger.warn('view', 'subframe did-fail-load', {
          code,
          description,
          url: logger.sanitizeUrl(url),
        });
      }
      return;
    }
    clearLoadTimers();
    setViewLoading(false);
    if (code === -3 /* ERR_ABORTED */) {
      logger.debug('view', 'main did-fail-load ERR_ABORTED', { url: logger.sanitizeUrl(url) });
      return;
    }

    navToken += 1;
    loadFailed = true;
    setOffline(true);
    loadFailures += 1;
    logger.error('view', 'did-fail-load', {
      code,
      description,
      url: logger.sanitizeUrl(url),
      attempt: loadFailures,
    });
    if (loadFailures > 3) {
      toast('Не удалось загрузить — нажмите ⟳ для повтора');
      return;
    }

    const delay = 1200 * 2 ** (loadFailures - 1);
    toast(`Нет соединения, повтор через ${Math.round(delay / 1000)} с…`);
    if (process.env.OCTO_DEBUG) console.warn('[octo] load failed', code, description, url);

    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (isCurrent() && !wc.isDestroyed()) {
        logger.info('view', 'retrying reload after failure');
        reloadOrRecover();
      }
    }, delay);
  });

  const reloadOrRecover = ({ manual = false } = {}) => {
    clearTimeout(retryTimer);
    retryTimer = null;
    if (!isCurrent() || wc.isDestroyed()) return false;
    const cur = wc.getURL();
    if (!cur || cur === 'about:blank' || /^chrome-error:/i.test(cur)) {
      const target =
        lastAttemptedUrl && !/^chrome-error:/i.test(lastAttemptedUrl)
          ? lastAttemptedUrl
          : startUrl();
      wc.loadURL(target).catch(() => {});
    } else if (manual) {
      wc.reloadIgnoringCache();
    } else {
      wc.reload();
    }
    return true;
  };
  currentRetryHandler = () => {
    loadFailures = 0;
    return reloadOrRecover({ manual: true });
  };

  wc.on('render-process-gone', (_event, details) => {
    logger.error('view', 'render-process-gone', {
      reason: details?.reason,
      exitCode: details?.exitCode,
    });
    console.error('[octo] renderer gone:', details.reason);
    // Штатное завершение рендерера (закрытие окна) перезагружать не нужно.
    if (details.reason === 'clean-exit' || process.env.OCTO_E2E || !isCurrent()) return;

    crashCount += 1;
    if (crashCount > 3) {
      toast('Страница падает повторно. Перезапустите приложение.');
      return;
    }

    toast('Страница упала, перезагружаю…');
    clearTimeout(crashTimer);
    crashTimer = setTimeout(() => {
      if (isCurrent() && !wc.isDestroyed()) wc.reload();
    }, 800 * crashCount);
  });

  wc.on('did-finish-load', () => {
    if (!isCurrent()) return;
    const loadedUrl = wc.getURL();
    logger.info('view', 'did-finish-load', {
      url: logger.sanitizeUrl(loadedUrl),
      hadLoadFailure: loadFailed,
    });
    if (
      /\/(?:login|signup|register|passport|tiktokstudio|foryou|messages|inbox)/i.test(loadedUrl)
    ) {
      logAuthCookieSummary(ses, `page-load:${logger.sanitizeUrl(loadedUrl)}`);
    }
    if (chat.isChatPanelUrl(loadedUrl)) {
      chat.scheduleDomDiagnostic(wc, 'view');
    }
    syncOwnProfile(wc, ses, partition, isCurrent).catch(() => {});
    // did-finish-load приходит и после сетевой ошибки (в т.ч. для chrome-error://).
    // В этом случае оставляем свой экран «Нет соединения» и не сбрасываем счётчик повторов.
    if (loadFailed || /^chrome-error:/i.test(loadedUrl || '')) {
      if (/^chrome-error:/i.test(loadedUrl || '')) {
        loadFailed = true;
        setViewLoading(false);
        setOffline(true);
        return;
      }
      wc.executeJavaScript(
        '!document.body || (document.body.childElementCount === 0 && !document.body.innerText.trim())',
        true,
      )
        .then((empty) => {
          if (!isCurrent()) return;
          setViewLoading(false);
          if (empty) {
            logger.warn('view', 'did-finish-load body empty after failure');
            setOffline(true);
            return;
          }
          loadFailed = false;
          loadFailures = 0;
          crashCount = 0;
          setOffline(false);
          autoTheme.sync(wc).catch(() => {});
          cosmetics.injectFrameStyles().catch(() => {});
          chatEnhancements.apply(wc);
          if (chat.isChatPanelUrl(wc.getURL()) || process.env.OCTO_E2E === '1') {
            require('./replies')
              .apply(wc)
              .catch(() => {});
          }
          pushState();
        })
        .catch(() => {
          if (!isCurrent()) return;
          setViewLoading(false);
          setOffline(true);
        });
      return;
    }
    loadFailures = 0;
    crashCount = 0;
    setViewLoading(false);
    setOffline(false);
    autoTheme.sync(wc).catch(() => {});
    cosmetics.injectFrameStyles().catch(() => {});
    chatEnhancements.apply(wc);
    if (chat.isChatPanelUrl(wc.getURL()) || process.env.OCTO_E2E === '1') {
      require('./replies')
        .apply(wc)
        .catch(() => {});
    }
    chatEnhancements.scheduleApply(wc, 1500);
    player.apply();
    pushState();
    if (!chat.isChatPanelUrl(wc.getURL()) && !ctx.chatView && !ctx.chatOpen) {
      clearTimeout(chatPrewarmTimer);
      chatPrewarmTimer = setTimeout(() => {
        chatPrewarmTimer = null;
        if (!wc.isDestroyed()) {
          chat.prewarm().catch(() => {});
        }
      }, 1800);
      if (typeof chatPrewarmTimer.unref === 'function') chatPrewarmTimer.unref();
    }
  });

  // Зависший рендерер: звук из медиа-пайплайна может ещё играть, но страница
  // уже не отвечает и не перерисовывается. Если сама не очнётся — перезапускаем
  // её, иначе приложение остаётся с «застывшим» кадром навсегда.
  let hangTimer = null;
  let chatPrewarmTimer = null;
  let lastHangReload = 0;

  wc.on('unresponsive', () => {
    logger.warn('view', 'webContents unresponsive', { url: logger.sanitizeUrl(wc.getURL()) });
    toast('Страница не отвечает…');
    clearTimeout(hangTimer);
    hangTimer = setTimeout(() => {
      if (wc.isDestroyed()) return;
      const now = Date.now();
      if (now - lastHangReload < 120000) return;
      lastHangReload = now;
      logger.warn('view', 'reloading unresponsive page');
      toast('Перезапускаю зависшую страницу…');
      wc.reload();
    }, 20000);
  });
  wc.on('responsive', () => {
    logger.info('view', 'webContents responsive again');
    clearTimeout(hangTimer);
    hangTimer = null;
  });
  wc.once('destroyed', () => {
    clearTimeout(retryTimer);
    clearTimeout(crashTimer);
    clearTimeout(hangTimer);
    clearTimeout(chatPrewarmTimer);
    chatPrewarmTimer = null;
    clearTimeout(navPushTimer);
    navPushTimer = null;
    clearLoadTimers();
  });

  wc.on('preload-error', (_event, preloadPath, err) => {
    logger.error('view', 'preload-error', {
      file: preloadPath ? path.basename(String(preloadPath)) : '',
      error: err?.message || String(err || ''),
    });
  });

  const NOISY_SITE_CONSOLE_RE =
    /data:,octo|deprecatedStyle|sibyl_sdk_collector_init_result|check _loadingTrack fail|invalid first data segment pos|\[i18n\] missing key|powerPreference option is currently ignored|\[TikTok desktop app SDK Monitor\]|\[audio-equalizer\]|upgrade-insecure-requests.*report-only/i;
  wc.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 'warning') {
      const msg = String(event.message || '');
      if (NOISY_SITE_CONSOLE_RE.test(msg)) return;
      logger.throttled(
        `view-console:${msg.slice(0, 60)}`,
        event.level === 'error' ? 15_000 : 30_000,
        event.level === 'error' ? 'ERROR' : 'WARN',
        'view:console',
        msg,
      );
    }
  });

  // --- Косметика: промо, скроллбары, лишние разделы ------------------------
  wc.on('dom-ready', () => {
    const readyToken = navToken;
    const readyUrl = wc.getURL();
    domReadyLoggedToken = readyToken;
    clearLoadTimers();
    const now = Date.now();
    logger.info('view', 'dom-ready', {
      url: logger.sanitizeUrl(readyUrl),
      sinceCreateMs: now - viewCreatedAt,
      navMs: navStartedAt ? now - navStartedAt : null,
      commitMs: navCommittedAt ? now - navCommittedAt : null,
    });
    const cosmeticsReady = cosmetics.apply();
    chatEnhancements.apply(wc);
    if (chat.isChatPanelUrl(wc.getURL()) || process.env.OCTO_E2E === '1') {
      require('./replies')
        .apply(wc)
        .catch(() => {});
    }
    autoTheme.sync(wc).catch(() => {});
    playerAppliedToken = readyToken;
    player.apply();
    focus.reapply();
    media.apply();
    pip.reapply();
    fullscreenNav.apply();
    feedKeys.sync();
    ads.apply();
    filters.apply();
    customCode.reapply();
    require('./library').syncSeekMarkers(wc);
    plugins.onPageReady({ url: readyUrl, title: wc.getTitle(), tabId: 'feed' }, wc);
    // Промо в сайдбаре иногда дорисовывается позже — просканируем ещё раз.
    cosmetics.schedule(3000);

    // Раскрываем страницу сразу после готовности DOM и базовых стилей,
    // не дожидаясь загрузки всех картинок и сторонних фреймов (did-finish-load).
    if (!loadFailed && !/^chrome-error:/i.test(readyUrl || '')) {
      let revealTimer = null;
      const timeout = new Promise((resolve) => {
        revealTimer = setTimeout(resolve, 250);
        if (typeof revealTimer.unref === 'function') revealTimer.unref();
      });
      Promise.race([cosmeticsReady, timeout]).finally(() => {
        clearTimeout(revealTimer);
        if (!isCurrent() || wc.isDestroyed()) return;
        if (loadFailed || readyToken !== navToken) return;
        if (/^chrome-error:/i.test(wc.getURL() || '')) return;
        setViewLoading(false);
        setOffline(false);
        cosmetics.schedule(450, wc, { force: true, light: true });
      });
    }
  });
  wc.on('did-frame-finish-load', (_event, isMainFrame, frameProcessId, frameRoutingId) => {
    if (!isMainFrame) {
      let frame = null;
      let frameUrl = '';
      try {
        frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
        frameUrl = frame?.url || '';
      } catch {
        frame = null;
        frameUrl = '';
      }
      const pageUrl = wc.getURL();
      if (chat.isChatPanelUrl(pageUrl)) {
        const cleanFrame = logger.sanitizeUrl(frameUrl) || 'unknown';
        logger.throttled(
          `view-subframe:${cleanFrame}`,
          2000,
          'DEBUG',
          'view',
          'subframe finished load',
          { url: logger.sanitizeUrl(pageUrl), frame: cleanFrame },
        );
      }
      // insertCSS не проникает во вложенные фреймы, а Business Suite и часть
      // экранов TikTok живут именно там.
      cosmetics.injectFrameStyles(wc, frame ? { frame } : undefined).catch(() => {});
      chatEnhancements.apply(wc);
      if (chat.isChatPanelUrl(wc.getURL()) || process.env.OCTO_E2E === '1') {
        require('./replies')
          .apply(wc)
          .catch(() => {});
      }
      chatEnhancements.scheduleApply(wc, 1500);
      try {
        if (frame) {
          chat.watchBusinessSubframe(wc, frame, 'view');
          plugins.onFrameReady(wc, frame);
        }
      } catch {
        /* фрейм уже уничтожен */
      }
      player.apply();
    }
  });
  wc.on('did-frame-navigate', (_event, _url, _httpCode, _statusText, isMainFrame) => {
    if (isMainFrame) return;
    cosmetics.injectFrameStyles().catch(() => {});
    const isChatUrl = chat.isChatPanelUrl(wc.getURL());
    if (isChatUrl || chatEnhancements.hasChatSubframe(wc)) {
      chatEnhancements.apply(wc);
      chatEnhancements.scheduleApply(wc, 1500);
    }
    if (isChatUrl || process.env.OCTO_E2E === '1') {
      require('./replies')
        .apply(wc)
        .catch(() => {});
    }
  });
  wc.on('devtools-closed', () => autoTheme.sync(wc).catch(() => {}));
  wc.on('did-navigate-in-page', () => {
    const currentUrl = wc.getURL();
    if (currentUrl && currentUrl === lastNavInPageUrl) return;
    lastNavInPageUrl = currentUrl;
    if (lastSpaFeedSwipe) {
      // Перелистывание роликов внутри ленты: не запускаем полный перескан
      // промо/сайдбара/фреймов и не переинжектим плеер на каждый свайп.
      cosmetics.schedule(1400, wc, { light: true });
    } else {
      cosmetics.schedule(500);
    }
    const isChatUrl = chat.isChatPanelUrl(currentUrl);
    if (isChatUrl || chatEnhancements.hasChatSubframe(wc)) {
      chatEnhancements.apply(wc);
      chatEnhancements.scheduleApply(wc, 1500);
    }
    if (isChatUrl || (process.env.OCTO_E2E === '1' && !lastSpaFeedSwipe)) {
      require('./replies')
        .apply(wc)
        .catch(() => {});
    }
    if (playerAppliedToken !== navToken) {
      playerAppliedToken = navToken;
      player.apply();
    }
    require('./library').syncSeekMarkers(wc, { spa: true });
    plugins.onPageNavigate({ url: currentUrl, title: wc.getTitle(), tabId: 'feed', spa: true }, wc);
    syncOwnProfile(wc, ses, partition, isCurrent, 0, { skipIfKnown: true }).catch(() => {});
  });
  wc.on('did-stop-loading', () => {
    if (!isCurrent()) return;
    clearLoadTimers();
    setViewLoading(false);
    if (!loadFailed && ctx.offline && !/^chrome-error:/i.test(wc.getURL() || '')) {
      setOffline(false);
    }
    // Chromium шлёт did-stop-loading ещё и после SPA history.pushState на каждом
    // свайпе видео. Полный перескан нужен только один раз на реальную загрузку документа.
    if (stopLoadingAppliedToken === navToken) return;
    stopLoadingAppliedToken = navToken;
    cosmetics.schedule(600);
    const currentUrl = wc.getURL();
    const isChatUrl = chat.isChatPanelUrl(currentUrl);
    if (isChatUrl || chatEnhancements.hasChatSubframe(wc)) {
      chatEnhancements.apply(wc);
      chatEnhancements.scheduleApply(wc, 1500);
    }
    if (isChatUrl || process.env.OCTO_E2E === '1') {
      require('./replies')
        .apply(wc)
        .catch(() => {});
    }
  });

  // --- Поиск по странице ---------------------------------------------------
  wc.on('found-in-page', (_event, result) => find.onFound(result));

  // --- Полноэкранное видео --------------------------------------------------
  wc.on('enter-html-full-screen', () => {
    if (!isCurrent()) return;
    fullscreenNav.onEnterFullscreen();
    ctx.htmlFullscreen = true;
    // Панель сбоку не должна мешать видео на весь экран.
    setPanelOpen(false, { persist: false });
    layout();
    pushState();
  });
  wc.on('leave-html-full-screen', () => {
    if (!isCurrent()) return;
    if (fullscreenNav.onLeaveFullscreen()) return;
    ctx.htmlFullscreen = false;
    layout();
    pushState();
  });

  wc.on('before-input-event', handleShortcut);
  attachContextMenu(wc);
  chat.attach(wc);
  tabs.attachFeed(wc);
  chatEnhancements.attach(wc);

  layout();
  // Auto dark mode включается до первой загрузки: страницы, которые не
  // понимают cookie темы TikTok (Business Suite), не должны мигнуть белым.
  autoTheme.setEnabled(wc, cosmetics.isEnabled('dark-theme')).catch(() => {});
  // Тема сайта ставится cookie до первой загрузки: чат и другие разделы
  // читают её при монтировании и иначе останутся светлыми до перезагрузки.
  // Прокси (в том числе сохранённый обход DPI) применяем до первой загрузки:
  // иначе стартовый запрос уйдёт напрямую и получит блокировку.
  region
    .whenProxyReady()
    .catch(() => {})
    .then(() =>
      Promise.all([
        cosmetics.prepareTheme(ses).catch(() => {}),
        region.applySiteLanguageCookie(ses, { clear: true }).catch(() => {}),
        region.applyRegionCookies(ses, { clear: true }).catch(() => {}),
        webCache.prepareSessionCache(ses).catch(() => {}),
      ]),
    )
    .finally(() => {
      const target = initialTarget || deepLinks.takePending() || startUrl();
      lastAttemptedUrl = target;
      logger.info('view', 'initial loadURL', {
        url: logger.sanitizeUrl(target),
        prepareMs: Date.now() - viewCreatedAt,
      });
      if (!wc.isDestroyed() && isCurrent()) wc.loadURL(target);
      deepLinks.setReady();
    });
}

function retryLoad() {
  if (typeof currentRetryHandler === 'function') {
    return currentRetryHandler();
  }
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return false;
  wc.reload();
  return true;
}

function recreateView() {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  logger.info('view', 'recreateView', { profile: profiles.activeProfile()?.id });
  if (ctx.pipActive) pip.exit({ silent: true });
  documentPip.close();
  fullscreenNav.cancelSwitch();
  ctx.htmlFullscreen = false;
  ctx.offline = false;
  find.close({ focusView: false });
  player.clearAbLoop({ silent: true });
  chat.resetView();
  tabs.resetAll();
  const old = ctx.view;
  ctx.view = null;
  ctx.playing = false;
  setUnread(0);
  if (old) {
    try {
      autoTheme.detach(old.webContents).catch(() => {});
      ctx.win.contentView.removeChildView(old);
      if (!old.webContents.isDestroyed()) old.webContents.close();
    } catch {
      /* уже уничтожено */
    }
  }
  createView(HOME_URL);
  syncViewVisibility();
  pushState();
}

profiles.setSwitcher(() => recreateView());

module.exports = { createView, recreateView, retryLoad, authWindowOptions, attachOAuthChrome };
