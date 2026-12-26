'use strict';

const { app, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {
  ctx,
  activeContents,
  layoutSoon,
  pushState,
  setUiScale,
  toast,
  stepHistory,
  setPanelOpen,
  setPluginsOpen,
  setPopover,
  setPaletteOpen,
  setCloseToTray,
  sendToWindow,
} = require('./app-context');
const { writeState } = require('./store');
const { HOME_URL, PARTITION, TITLEBAR_H, isTikTokUrl, isTikTokAuthUrl } = require('./shared');
const { openExternal } = require('./links');
const { refreshTrayMenu } = require('./tray');
const { showAbout } = require('./about');
const { checkNow, setUpdateChannel } = require('./updates');
const cosmetics = require('./cosmetics');
const downloads = require('./downloads');
const sleepTimer = require('./sleep-timer');
const player = require('./player');
const videoQuality = require('./video-quality');
const pip = require('./pip');
const fullscreenNav = require('./fullscreen-nav');
const { captureFrame, captureForAnnotation } = require('./screenshot');
const autostart = require('./autostart');
const linkHandler = require('./link-handler');
const appimage = require('./appimage-install');
const ads = require('./ads');
const region = require('./region');
const bypassEngine = require('./bypass-engine');
const welcome = require('./welcome');
const octoCrab = require('./octo-crab');
const find = require('./find');
const plugins = require('./plugins');
const dialogs = require('./dialogs');
const uiFont = require('./ui-font');
const uiCustom = require('./ui-custom');
const stickers = require('./stickers');
const streaks = require('./streaks');
const i18n = require('./i18n');
const autoTheme = require('./auto-theme');
const chat = require('./chat');
const tabs = require('./tabs');
const keymap = require('./keymap');
const feedKeys = require('./feed-keys');
const attention = require('./attention');
const captions = require('./captions');
const qr = require('./qr');
const barOnly = require('./bar-only');
const notifications = require('./notifications');
const replies = require('./replies');
const library = require('./library');
const stats = require('./stats');
const focus = require('./focus');
const ambient = require('./ambient');
const archive = require('./archive');
const settingsTransfer = require('./settings-transfer');
const privacy = require('./privacy');
const resilience = require('./resilience');
const webCache = require('./web-cache');
const filters = require('./filters');
const gif = require('./gif');
const customCode = require('./custom-code');
const downloadsWindow = require('./downloads-window');
const profiles = require('./profiles');
const history = require('./history');
const creatorNotes = require('./creator-notes');
const profileRoute = require('./profile-route');
const aiAgent = require('./ai-agent');
const { showMessageBox } = require('./dialogs');
const logger = require('./logger');
// Ступени масштаба как в браузерах.
const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

function viewContents() {
  return activeContents() || ctx.view?.webContents || null;
}

function zoomBy(direction) {
  const wc = viewContents();
  if (!wc) return;
  const current = wc.getZoomFactor();

  // Chromium-подобные ступени: 100 → 110 → 125 → 150 …
  let nearest = 0;
  let best = Infinity;
  ZOOM_STEPS.forEach((step, index) => {
    const distance = Math.abs(step - current);
    if (distance < best) {
      best = distance;
      nearest = index;
    }
  });

  const next = Math.min(ZOOM_STEPS.length - 1, Math.max(0, nearest + direction));
  applyZoom(ZOOM_STEPS[next]);
}

function applyZoom(factor, options = {}) {
  const wc = viewContents();
  if (!wc) return;
  const rounded = Math.round(Number(factor) * 100) / 100;
  if (!Number.isFinite(rounded)) return;
  const clamped = Math.min(3, Math.max(0.5, rounded));
  if (ctx.view?.webContents && !ctx.view.webContents.isDestroyed()) {
    ctx.view.webContents.setZoomFactor(clamped);
  }
  for (const tabWc of tabs.allWebContents()) {
    tabWc.setZoomFactor(clamped);
  }
  writeState({ zoomFactor: clamped });
  logger.debug('view', 'zoom changed', { zoomFactor: clamped });
  pushState();
  if (!options.silent) {
    toast(`Масштаб видео: ${Math.round(clamped * 100)} %`);
  }
}

async function togglePlayback() {
  const wc = viewContents();
  if (!wc) return;
  try {
    await wc.executeJavaScript(
      `(() => {
         if (window.__octoMedia && typeof window.__octoMedia.toggle === 'function') {
           return window.__octoMedia.toggle({ syncUi: true });
         }
         const videos = [...document.querySelectorAll('video')];
         const playing = videos.find((video) => !video.paused);
         if (playing) {
           videos.forEach((video) => video.pause());
           return 'paused';
         }
         const video = (${require('./media').ACTIVE_VIDEO_FN_SRC})(videos, true);
         if (!video) return 'none';
         video.play();
         return 'playing';
       })()`,
      true,
    );
    pushState();
  } catch {
    /* нет видео на странице */
  }
}

async function pausePlayback() {
  const wc = viewContents();
  if (!wc) return;
  try {
    await wc.executeJavaScript(
      `(() => {
         if (window.__octoMedia && typeof window.__octoMedia.pause === 'function') {
           return window.__octoMedia.pause({ syncUi: true, allowSurfaceClick: false, includeAudio: false });
         }
         document.querySelectorAll('video').forEach((video) => { try { video.pause(); } catch {} });
         return 'paused';
       })()`,
      true,
    );
    pushState();
  } catch {
    /* нет видео на странице */
  }
}

function openSettingsCategory(category) {
  if (ctx.barOnly) barOnly.exit({ silent: true });
  if (ctx.htmlFullscreen || ctx.pipActive) return;
  setPanelOpen(true);
  player.watchPanel(true);
  player.refreshDevices();
  sendToWindow('octo:panel-category', category);
}

const SIDE_NAV_FALLBACKS = {
  foryou: HOME_URL,
  explore: 'https://www.tiktok.com/explore',
  following: 'https://www.tiktok.com/following',
  friends: 'https://www.tiktok.com/friends',
  'short-drama': 'https://www.tiktok.com/short-drama',
  live: 'https://www.tiktok.com/live',
  upload: 'https://www.tiktok.com/upload',
  settings: 'https://www.tiktok.com/setting',
};

function loadFreshProfileUrl(wc, url) {
  wc.session
    ?.clearStorageData({ origin: 'https://www.tiktok.com', storages: ['cachestorage'] })
    .catch(() => {})
    .finally(() => {
      if (!wc.isDestroyed()) {
        wc.loadURL(url, { extraHeaders: profileRoute.NO_CACHE_HEADERS }).catch((err) => {
          logger.warn('sidenav', 'profile loadURL failed', { err: err?.message });
        });
      }
    });
}

function reloadFreshProfile(wc) {
  wc.session
    ?.clearStorageData({ origin: 'https://www.tiktok.com', storages: ['cachestorage'] })
    .catch(() => {})
    .finally(() => {
      if (!wc.isDestroyed()) wc.reloadIgnoringCache();
    });
}

const PROFILE_RESOLVE_URL = isTikTokUrl(HOME_URL) ? HOME_URL : 'https://www.tiktok.com/foryou';

async function openProfileRoute(wc) {
  if (!wc || wc.isDestroyed()) return;
  find.close({ focusView: false });
  if (ctx.panelOpen) {
    setPanelOpen(false);
    player.watchPanel(false);
  }
  if (ctx.pluginsOpen) setPluginsOpen(false);

  const currentUrl = wc.getURL();
  const partition = profiles.activePartition() || PARTITION;
  const loggedIn = await profileRoute.hasAuthCookies(wc.session);
  if (!loggedIn) profileRoute.clearKnownProfilePath(partition);
  profileRoute.setPendingRedirect(wc, false);

  if (!isTikTokUrl(currentUrl)) {
    const known = loggedIn ? profileRoute.getKnownProfilePath(partition) : '';
    if (known) {
      logger.info('sidenav', 'profile from non-TikTok URL using cached handle');
      loadFreshProfileUrl(wc, `https://www.tiktok.com${known}`);
    } else if (loggedIn) {
      logger.info('sidenav', 'profile from non-TikTok URL resolving via home');
      profileRoute.setPendingRedirect(wc, true);
      wc.loadURL(PROFILE_RESOLVE_URL).catch(() => {});
    } else {
      wc.loadURL('https://www.tiktok.com/login').catch(() => {});
    }
    try {
      wc.focus();
    } catch {
      /* view закрывается */
    }
    return;
  }

  try {
    const result = await wc.executeJavaScript(
      `(() => {
        const loggedIn = ${JSON.stringify(loggedIn)};
        const MODAL_SEL = '[role="dialog"], [aria-modal="true"], #loginContainer, [data-e2e="modal-close-inner-button"]';
        const hadDialogBefore = Boolean(document.querySelector(MODAL_SEL));
        const hasLoginButton = Boolean(
          document.querySelector('[data-e2e="top-login-button"], [data-e2e="nav-login-button"]'),
        );
        const isLoginHref = (href) =>
          /^\\/(?:login|signup|register|passport|auth|verify)(?:\\/|$)/i.test(String(href || '')) ||
          /^https?:\\/\\/[^/]+\\/(?:login|signup|register|passport|auth|verify)(?:\\/|$)/i.test(String(href || ''));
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

        let target = null;
        let isLoginTarget = false;
        let href = '';

        const navProfile = document.querySelector('[data-e2e="nav-profile"]');
        if (navProfile) {
          const h = hrefOf(navProfile);
          if (!loggedIn || !isLoginHref(h)) {
            target = navProfile.matches('a, button, [role="button"]')
              ? navProfile
              : navProfile.querySelector('a[href], button, [role="button"]') || navProfile;
            href = h;
          }
        }

        if (!target) {
          const scopes = document.querySelectorAll(
            '[class*="DivSideNavContainer"], [data-octo-md3-surface="sidenav"], [data-octo-native-sidenav="1"], nav, aside',
          );
          for (const scope of scopes) {
            for (const el of scope.querySelectorAll('a, button, [role="button"]')) {
              if (el.id?.startsWith('octo-') || el.closest('[role="dialog"], [data-octo-md3-surface="drawer"]')) {
                continue;
              }
              const h = hrefOf(el);
              if (loggedIn && isLoginHref(h)) continue;
              const label = (el.getAttribute('aria-label') || el.textContent || '').trim();
              const p = pathFromHref(h);
              if (/^(?:profile|профиль)$/i.test(label) || (p && !el.closest('[class*="DivUserContainer"], [class*="DivAccountItem"]'))) {
                target = el;
                href = h;
                break;
              }
            }
            if (target) break;
          }
        }

        if (!target) {
          const headerProfile = document.querySelector('[data-e2e="profile-icon"], header a[href^="/@"]');
          if (headerProfile) {
            const h = hrefOf(headerProfile);
            if (!loggedIn || !isLoginHref(h)) {
              target = headerProfile;
              href = h;
            }
          }
        }

        let detectedPath = pathFromHref(href);
        if (!detectedPath) {
          try {
            const uid =
              window.__UNIVERSAL_DATA_FOR_REHYDRATION__?.__DEFAULT_SCOPE__?.['webapp.app-context']?.user
                ?.uniqueId ||
              window.SIGI_STATE?.AppContext?.appContext?.user?.uniqueId ||
              '';
            if (uid) detectedPath = cleanHandle(uid);
          } catch {
            /* нет данных гидрации */
          }
        }
        if (!detectedPath && document.querySelector('[data-e2e="edit-profile-button"]')) {
          detectedPath = pathFromHref(location.href);
        }

        if (!target && !detectedPath && !loggedIn) {
          for (const sel of ['[data-e2e="top-login-button"]', '[data-e2e="nav-login-button"]']) {
            const el = document.querySelector(sel);
            if (el) {
              target = el;
              href = hrefOf(el);
              isLoginTarget = true;
              break;
            }
          }
        }

        const alreadyAtProfile = Boolean(
          detectedPath && pathFromHref(location.href).toLowerCase() === detectedPath.toLowerCase(),
        );
        if (target && !alreadyAtProfile) target.click();

        return {
          clicked: Boolean(target && !alreadyAtProfile),
          isLoginTarget,
          href,
          detectedPath,
          alreadyAtProfile,
          hadDialogBefore,
          hasLoginButton,
        };
      })()`,
      true,
    );

    const detected = profileRoute.setKnownProfilePath(partition, result?.detectedPath);
    const resolvedPath = detected || (loggedIn ? profileRoute.getKnownProfilePath(partition) : '');

    if (resolvedPath && profileRoute.isOwnProfileUrl(currentUrl, resolvedPath)) {
      logger.info('sidenav', 'already on own profile, reloading without cache');
      reloadFreshProfile(wc);
    } else if (result?.clicked) {
      const clickedHref = String(result.href || '');
      const absHref = clickedHref.startsWith('/')
        ? `https://www.tiktok.com${clickedHref}`
        : isTikTokUrl(clickedHref)
          ? clickedHref
          : '';
      const nextUrl = resolvedPath
        ? `https://www.tiktok.com${resolvedPath}`
        : profileRoute.isProfilePageUrl(absHref) || (!loggedIn && isTikTokAuthUrl(absHref))
          ? absHref
          : '';
      logger.info('sidenav', 'clicked profile item', {
        hasResolvedPath: Boolean(resolvedPath),
        hasNextUrl: Boolean(nextUrl),
      });
      if ((nextUrl && (!loggedIn || !isTikTokAuthUrl(nextUrl))) || !loggedIn) {
        setTimeout(() => {
          if (wc.isDestroyed() || wc.getURL() !== currentUrl) return;
          wc.executeJavaScript(
            'Boolean(document.querySelector(\'[role="dialog"], [aria-modal="true"], #loginContainer, [data-e2e="modal-close-inner-button"]\'))',
            false,
          )
            .catch(() => false)
            .then((modalOpen) => {
              if (wc.isDestroyed() || wc.getURL() !== currentUrl) return;
              if (modalOpen && (!result.hadDialogBefore || !loggedIn)) {
                logger.info('sidenav', 'keeping login modal open after profile click');
                return;
              }
              if (nextUrl && wc.getURL() !== nextUrl) {
                logger.info('sidenav', 'SPA profile click did not change URL, loading directly');
                loadFreshProfileUrl(wc, nextUrl);
              } else if (!loggedIn && !isTikTokAuthUrl(wc.getURL())) {
                logger.info('sidenav', 'not logged in after profile click, opening login');
                wc.loadURL('https://www.tiktok.com/login').catch(() => {});
              }
            });
        }, 320);
      }
    } else if (resolvedPath) {
      logger.info('sidenav', 'opening resolved profile URL directly');
      loadFreshProfileUrl(wc, `https://www.tiktok.com${resolvedPath}`);
    } else if (loggedIn) {
      let currentPath = '';
      try {
        currentPath = new URL(currentUrl).pathname;
      } catch {
        currentPath = '';
      }
      const onFeedHome = /^\/(?:foryou)?\/?$/i.test(currentPath);
      if (onFeedHome && result?.hasLoginButton) {
        logger.info('sidenav', 'stale auth cookies on feed home, opening login');
        profileRoute.clearKnownProfilePath(partition);
        wc.loadURL('https://www.tiktok.com/login').catch(() => {});
      } else {
        logger.info(
          'sidenav',
          'logged-in session without handle on current page, resolving via home',
        );
        profileRoute.setPendingRedirect(wc, true);
        wc.loadURL(PROFILE_RESOLVE_URL).catch(() => {});
      }
    } else {
      logger.info('sidenav', 'not logged in, opening login');
      wc.loadURL('https://www.tiktok.com/login').catch(() => {});
    }
  } catch (err) {
    logger.warn('sidenav', 'profile probe failed', { err: err?.message });
    const known = loggedIn ? profileRoute.getKnownProfilePath(partition) : '';
    if (known) loadFreshProfileUrl(wc, `https://www.tiktok.com${known}`);
    else if (loggedIn) {
      profileRoute.setPendingRedirect(wc, true);
      wc.loadURL(PROFILE_RESOLVE_URL).catch(() => {});
    } else {
      wc.loadURL('https://www.tiktok.com/login').catch(() => {});
    }
  }

  try {
    wc.focus();
  } catch {
    /* view закрывается */
  }
}

/**
 * Переход по разделу из кастомного левого меню.
 *
 * Сначала пробуем кликнуть по скрытому SPA-пункту TikTok на текущей странице,
 * чтобы переключение прошло мгновенно без перезагрузки; если пункта нет или
 * сайт ещё не загружен, переходим по прямому URL.
 */
async function openSideNavRoute(wc, key) {
  if (!wc || wc.isDestroyed()) return;
  if (key === 'profile') {
    await openProfileRoute(wc);
    return;
  }
  const fallback = SIDE_NAV_FALLBACKS[key];
  if (!fallback) return;

  find.close({ focusView: false });
  if (ctx.panelOpen) {
    setPanelOpen(false);
    player.watchPanel(false);
  }
  if (ctx.pluginsOpen) setPluginsOpen(false);

  const currentUrl = wc.getURL();
  if (!isTikTokUrl(currentUrl)) {
    wc.loadURL(fallback).catch(() => {});
    wc.focus();
    return;
  }

  try {
    const result = await wc.executeJavaScript(
      `(() => {
        const key = ${JSON.stringify(key)};
        const hadDialogBefore = Boolean(
          document.querySelector(
            '[role="dialog"], [aria-modal="true"], #loginContainer, [data-e2e="modal-close-inner-button"]',
          ),
        );
        const selectors = {
          foryou: ['[data-e2e="nav-foryou"]', 'a[href="/foryou"]', 'a[href="/"]'],
          explore: ['[data-e2e="nav-explore"]', 'a[href="/explore"]'],
          following: ['[data-e2e="nav-following"]', 'a[href="/following"]'],
          friends: ['[data-e2e="nav-friends"]', 'a[href="/friends"]'],
          'short-drama': [
            '[data-e2e="nav-short-drama"]',
            'a[href="/short-drama"]',
            'a[href="/shortdrama"]',
          ],
          live: ['[data-e2e="nav-live"]', 'a[href="/live"]'],
          upload: ['[data-e2e="nav-upload"]', 'a[href="/upload"]'],
          settings: ['a[href="/setting"]', 'a[href^="/setting"]'],
        };
        const list = selectors[key] || [];
        let target = null;
        for (const sel of list) {
          const el = document.querySelector(sel);
          if (el) {
            target = el;
            break;
          }
        }
        if (!target) return { clicked: false, href: '', hadDialogBefore };
        const link = target.closest('a[href]') || target.querySelector('a[href]');
        const href = link ? link.getAttribute('href') || '' : '';
        target.click();
        return { clicked: true, href, hadDialogBefore };
      })()`,
      true,
    );

    if (!result || !result.clicked) {
      logger.info('sidenav', 'fallback loadURL', { key, fallback });
      wc.loadURL(fallback).catch((err) => {
        logger.warn('sidenav', 'fallback loadURL failed', { key, err: err?.message });
      });
    } else if (result.href && (result.href.startsWith('/') || isTikTokUrl(result.href))) {
      const targetUrl = result.href.startsWith('/')
        ? `https://www.tiktok.com${result.href}`
        : result.href;
      let isSameForYouRoute = false;
      if (key === 'foryou') {
        try {
          const curPath = new URL(currentUrl).pathname;
          const nextPath = new URL(targetUrl).pathname;
          const isHome = (p) => p === '/' || /^\/foryou\/?$/i.test(p);
          isSameForYouRoute = isHome(curPath) && isHome(nextPath);
        } catch {
          isSameForYouRoute = false;
        }
      }
      logger.info('sidenav', 'clicked SPA nav item', { key, href: result.href });
      if (!isSameForYouRoute) {
        setTimeout(() => {
          if (wc.isDestroyed()) return;
          const nowUrl = wc.getURL();
          if (nowUrl !== currentUrl || nowUrl === targetUrl) return;
          wc.executeJavaScript(
            'Boolean(document.querySelector(\'[role="dialog"], [aria-modal="true"], #loginContainer, [data-e2e="modal-close-inner-button"]\'))',
            false,
          )
            .catch(() => false)
            .then((modalOpen) => {
              if (wc.isDestroyed() || wc.getURL() !== currentUrl) return;
              if (!result.hadDialogBefore && modalOpen) {
                logger.info('sidenav', 'keeping modal open after SPA nav click', { key });
                return;
              }
              logger.info('sidenav', 'SPA click did not change URL, loading directly', {
                key,
                targetUrl,
              });
              wc.loadURL(targetUrl).catch((err) => {
                logger.warn('sidenav', 'direct loadURL failed', { key, err: err?.message });
              });
            });
        }, 320);
      }
    } else {
      logger.info('sidenav', 'clicked item without href', { key });
    }
  } catch (err) {
    logger.warn('sidenav', 'executeJavaScript failed, loading fallback', {
      key,
      err: err?.message,
    });
    wc.loadURL(fallback).catch(() => {});
  }

  try {
    wc.focus();
  } catch {
    /* view закрывается */
  }
}

function handleCommand(command, payload) {
  if (!ctx.win || !ctx.view) {
    logger.warn('cmd', 'ignored (no win/view)', { command });
    return;
  }
  if (
    command !== 'uiPickerActive' &&
    command !== 'selectMenuOpen' &&
    command !== 'panelSearchActive' &&
    command !== 'pipSeek'
  ) {
    logger.info('cmd', String(command || ''), logger.sanitizeCommandPayload(command, payload));
  }
  const wc = ctx.view.webContents;
  const activeWc = activeContents() || wc;

  switch (command) {
    case 'back':
      stepHistory(-1);
      break;
    case 'forward':
      stepHistory(1);
      break;
    case 'reload':
      if (activeWc.isLoading()) activeWc.stop();
      else if (
        activeWc === wc &&
        (ctx.offline || /^chrome-error:/i.test(activeWc.getURL() || ''))
      ) {
        require('./view').retryLoad();
      } else if (profileRoute.isProfilePageUrl(activeWc.getURL())) reloadFreshProfile(activeWc);
      else activeWc.reload();
      break;
    case 'hardReload':
      if (activeWc === wc && (ctx.offline || /^chrome-error:/i.test(activeWc.getURL() || ''))) {
        require('./view').retryLoad();
      } else activeWc.reloadIgnoringCache();
      break;
    case 'home':
      find.close({ focusView: false });
      if (tabs.isTabActive()) tabs.activate('feed');
      else wc.loadURL(HOME_URL);
      break;
    case 'minimize':
      ctx.win.minimize();
      break;
    case 'maximize':
      if (ctx.pipActive) {
        pip.exit();
        refreshTrayMenu();
      } else {
        ctx.win.isMaximized() ? ctx.win.unmaximize() : ctx.win.maximize();
      }
      break;
    case 'close':
      ctx.win.close();
      break;
    case 'quit':
      ctx.quitting = true;
      app.quit();
      break;
    case 'pip':
      if (ctx.barOnly) barOnly.toPip();
      if (!ctx.pipActive) setPopover(null);
      pip.toggle();
      refreshTrayMenu();
      break;
    case 'pipClose':
      pip.exit();
      refreshTrayMenu();
      break;
    case 'feedNext':
      if (ctx.htmlFullscreen) fullscreenNav.next();
      else pip.next();
      break;
    case 'feedPrev':
      if (ctx.htmlFullscreen) fullscreenNav.prev();
      else pip.prev();
      break;
    case 'pipAuto':
      pip.toggleAuto();
      refreshTrayMenu();
      break;
    case 'pipAdaptive':
      pip.toggleAdaptive();
      refreshTrayMenu();
      break;
    case 'pipOnTop':
      pip.toggleOnTop(typeof payload === 'boolean' ? payload : undefined);
      break;
    case 'pipBarToggle':
      pip.toggleBar(typeof payload === 'boolean' ? payload : undefined);
      break;
    case 'pipSeek':
      pip.seek(payload);
      break;
    case 'pipRewind':
      pip.nudge(-10);
      break;
    case 'togglePlayback':
      togglePlayback();
      break;
    case 'pause':
      pausePlayback();
      break;
    case 'mute': {
      const next = !wc.isAudioMuted();
      wc.setAudioMuted(next);
      for (const tabWc of tabs.allWebContents()) tabWc.setAudioMuted(next);
      require('./document-pip').setMuted(next);
      // Пользователь сам распорядился звуком под мастером — на закрытии не
      // возвращаем прежнее состояние.
      if (ctx.welcome.open) ctx.welcome.muteTouched = true;
      toast(next ? 'Звук выключен' : 'Звук включён');
      refreshTrayMenu();
      break;
    }
    case 'onTop': {
      if (ctx.pipActive) {
        pip.toggleOnTop(typeof payload === 'boolean' ? payload : undefined);
        break;
      }
      const next = !ctx.win.isAlwaysOnTop();
      ctx.win.setAlwaysOnTop(next, 'floating');
      writeState({ alwaysOnTop: next });
      pip.setRestoreOnTop(next);
      toast(next ? 'Поверх всех окон' : 'Обычное окно');
      refreshTrayMenu();
      break;
    }
    case 'uiScale': {
      const raw = Number(payload);
      if (!Number.isFinite(raw)) break;
      const factor = raw > 3 ? raw / 100 : raw;
      const scale = setUiScale(factor);
      writeState({ uiScale: scale });
      toast(`Масштаб интерфейса: ${Math.round(scale * 100)} %`);
      break;
    }
    case 'uiFont': {
      const next = uiFont.normalizeUiFont(payload);
      ctx.uiFont = next;
      writeState({ uiFont: next });
      pushState();
      if (next.preset === 'custom-name' && next.family) {
        toast(`Шрифт интерфейса: ${next.family}`);
      } else if (next.preset === 'inter') {
        toast('Шрифт интерфейса: Inter');
      } else if (next.preset === 'system') {
        toast('Шрифт интерфейса: системный');
      } else if (next.preset === 'google-sans-medium') {
        toast('Шрифт интерфейса: Google Sans');
      } else if (next.preset === 'onest') {
        toast('Шрифт интерфейса: Onest');
      }
      break;
    }
    case 'uiFontPick': {
      const applyFile = (filePath) => {
        const installed = uiFont.installFontFile(filePath);
        if (!installed.ok) {
          toast(installed.error);
          return;
        }
        ctx.uiFont = installed.uiFont;
        writeState({ uiFont: installed.uiFont });
        pushState();
        toast(`Шрифт интерфейса: ${installed.uiFont.fileName}`);
      };

      if (process.env.OCTO_E2E === '1' && typeof payload === 'string' && payload.trim()) {
        applyFile(payload);
        break;
      }

      dialogs
        .showOpenDialog(ctx.win, {
          title: 'Выберите файл шрифта',
          properties: ['openFile'],
          filters: [{ name: 'Шрифты', extensions: ['ttf', 'otf', 'woff', 'woff2'] }],
        })
        .then((res) => {
          if (!res.canceled && res.filePaths && res.filePaths[0]) {
            applyFile(res.filePaths[0]);
          }
        });
      break;
    }
    case 'zoomIn':
      zoomBy(1);
      break;
    case 'zoomOut':
      zoomBy(-1);
      break;
    case 'zoomReset':
      applyZoom(1);
      break;
    case 'zoomSet': {
      const raw = Number(payload);
      if (!Number.isFinite(raw)) break;
      const factor = raw > 3 ? raw / 100 : raw;
      applyZoom(factor, { silent: true });
      break;
    }
    case 'devtools':
      // DevTools и webContents.debugger не могут работать одновременно.
      // Снимаем auto dark mode; после закрытия окна view.js включит его снова.
      autoTheme.suspend(activeWc).finally(() => activeWc.toggleDevTools());
      break;
    case 'fullscreen':
      if (!ctx.pipActive) ctx.win.setFullScreen(!ctx.win.isFullScreen());
      break;
    case 'topbarToggle': {
      if (ctx.pipActive) {
        pip.toggleBar(typeof payload === 'boolean' ? payload : undefined);
        break;
      }
      if (ctx.barOnly || ctx.ambient || ctx.htmlFullscreen) break;
      const next = typeof payload === 'boolean' ? payload : !ctx.topbarHidden;
      if (next === ctx.topbarHidden) break;
      ctx.topbarHidden = next;
      logger.info('ui', 'topbar toggle', { hidden: next });
      writeState({ topbarHidden: next });
      if (!ctx.find?.open && (!ctx.popover || ctx.popover === 'plugins')) {
        ctx.chromeHeightCss = next ? 0 : TITLEBAR_H;
        ctx.chromeHeight = next ? 0 : Math.round(TITLEBAR_H * (ctx.uiScale || 1));
      }
      layoutSoon();
      pushState();
      require('./menu').buildAppMenu();
      refreshTrayMenu();
      toast(next ? 'Верхняя полоса скрыта' : 'Верхняя полоса показана');
      break;
    }
    case 'find':
      if (!ctx.pipActive && !ctx.barOnly) find.open();
      break;
    case 'findNext':
      find.next();
      break;
    case 'findPrev':
      find.prev();
      break;
    case 'findClose':
      find.close();
      break;
    case 'panel':
    case 'settings': {
      if (!ctx.htmlFullscreen && !ctx.pipActive && !ctx.barOnly) {
        const opening = !ctx.panelOpen;
        setPanelOpen(opening);
        // Список аудиовыходов и дата ролика нужны только открытым настройкам.
        player.watchPanel(opening);
        if (opening) player.refreshDevices();
      }
      refreshTrayMenu();
      break;
    }
    case 'settingsClose':
      if (ctx.panelOpen) {
        setPanelOpen(false);
        player.watchPanel(false);
      }
      refreshTrayMenu();
      break;
    case 'chat':
      if (!ctx.htmlFullscreen && !ctx.pipActive && !ctx.barOnly) chat.toggle();
      refreshTrayMenu();
      break;
    case 'chatResize':
      chat.setWidth(payload);
      break;
    case 'chatResizeStart':
      chat.beginWidthDrag?.(payload);
      break;
    case 'chatResizeEnd':
      chat.endWidthDrag?.(payload);
      break;
    case 'chatDock':
      chat.toggleDock();
      break;
    case 'chatCustomUi':
      chat.toggleCustomUi();
      break;
    case 'chatFiles':
      if (Array.isArray(payload)) chat.sendFiles(payload);
      break;
    case 'palette':
      if (
        !ctx.htmlFullscreen &&
        !ctx.pipActive &&
        !ctx.barOnly &&
        !ctx.welcome?.open &&
        !ctx.appDialogOpen &&
        !ctx.pluginDialogOpen
      ) {
        setPaletteOpen(!ctx.paletteOpen);
      }
      break;
    case 'screenshot':
      captureFrame();
      break;
    case 'screenshotAnnotate':
      captureForAnnotation();
      break;
    case 'playerSpeed':
      player.setSpeed(payload);
      break;
    case 'framePrev':
      player.stepFrame(-1);
      break;
    case 'frameNext':
      player.stepFrame(1);
      break;
    case 'abLoopA':
      player.setAbPoint('a');
      break;
    case 'abLoopB':
      player.setAbPoint('b');
      break;
    case 'abLoopClear':
      player.clearAbLoop();
      break;
    case 'playerVolume':
      player.setVolume(payload);
      break;
    case 'playerToggle':
      if (typeof payload === 'string') player.toggle(payload);
      break;
    case 'playerEqualizer':
      if (typeof payload === 'string') player.setEqualizer(payload);
      break;
    case 'picture':
      player.setPicture(payload);
      break;
    case 'pictureFit':
      player.setFit(payload);
      break;
    case 'pictureEnhance':
      player.enhancePicture();
      break;
    case 'hardwareVideo':
      videoQuality.toggle();
      break;
    case 'reelVeil': {
      ctx.reelVeil = !(ctx.reelVeil !== false);
      writeState({ reelVeil: ctx.reelVeil });
      pushState();
      cosmetics.setReelVeil?.(ctx.reelVeil);
      break;
    }
    case 'smoothScroll': {
      ctx.smoothScroll = !(ctx.smoothScroll !== false);
      writeState({ smoothScroll: ctx.smoothScroll });
      pushState();
      cosmetics.setSmoothScroll?.(ctx.smoothScroll);
      logger.info('cosmetics', 'smoothScroll toggled', { enabled: ctx.smoothScroll });
      break;
    }
    case 'pictureReset':
      player.resetPicture();
      break;
    case 'captionToggle':
      captions.toggle();
      break;
    case 'captionSize':
      captions.setSize(payload);
      break;
    case 'captionBackground':
      captions.toggleBackground();
      break;
    case 'captionOutline':
      captions.toggleOutline();
      break;
    case 'qrVideo':
      qr.show();
      break;
    case 'barOnly':
      barOnly.toggle();
      break;
    case 'barExit':
      barOnly.exit();
      break;
    case 'barPip':
      barOnly.toPip();
      pip.enter();
      break;
    case 'playerSink':
      player.setSink(payload);
      break;
    case 'audioDevices':
      player.refreshDevices();
      break;
    case 'openUrl': {
      const rawUrl =
        typeof payload === 'string'
          ? payload
          : payload && typeof payload.url === 'string'
            ? payload.url
            : '';
      const inTab = Boolean(payload && typeof payload === 'object' && payload.inTab);
      const trimmed = rawUrl.trim();
      if (!trimmed) break;
      const target = trimmed.startsWith('/') ? `https://www.tiktok.com${trimmed}` : trimmed;
      if (isTikTokUrl(target)) {
        find.close({ focusView: false });
        if (inTab) {
          tabs.open(target, {
            title: typeof payload?.title === 'string' ? payload.title : '',
            background: Boolean(payload?.background),
          });
        } else {
          activeWc.loadURL(target);
        }
      } else {
        openExternal(target);
      }
      break;
    }
    case 'sideNavToggle':
      ctx.sideNavCollapsed = !ctx.sideNavCollapsed;
      writeState({ sideNavCollapsed: ctx.sideNavCollapsed });
      layoutSoon();
      break;
    case 'sideNav': {
      const key =
        typeof payload === 'string'
          ? payload
          : payload && typeof payload.key === 'string'
            ? payload.key
            : '';
      const inTab = Boolean(payload && typeof payload === 'object' && payload.inTab);
      if (key === 'messages') {
        find.close({ focusView: false });
        if (tabs.isTabActive()) tabs.activate('feed', { focus: false });
        if (ctx.panelOpen) {
          setPanelOpen(false);
          player.watchPanel(false);
        }
        if (ctx.pluginsOpen) setPluginsOpen(false);
        // Левое меню: отдельный полноэкранный Octo-чат (повторный клик — закрыть).
        chat.toggleFull();
        refreshTrayMenu();
        break;
      }
      if (ctx.chatFull) chat.setFullMode(false);
      if (inTab) {
        find.close({ focusView: false });
        if (ctx.panelOpen) {
          setPanelOpen(false);
          player.watchPanel(false);
        }
        if (ctx.pluginsOpen) setPluginsOpen(false);
        if (key === 'profile') {
          const known = profileRoute.getKnownProfilePath(profiles.activePartition() || PARTITION);
          if (known) {
            tabs.open(`https://www.tiktok.com${known}`, { title: known.slice(1) });
            break;
          }
        } else if (SIDE_NAV_FALLBACKS[key]) {
          tabs.open(SIDE_NAV_FALLBACKS[key]);
          break;
        }
      }
      if (tabs.isTabActive()) {
        if (key === 'foryou' && tabs.isFeedUrl(wc.getURL())) {
          tabs.activate('feed');
          break;
        }
        tabs.activate('feed', { focus: false });
      }
      openSideNavRoute(wc, key);
      break;
    }
    case 'sideNavSearch': {
      const rawQuery =
        typeof payload === 'string'
          ? payload
          : payload && typeof payload.query === 'string'
            ? payload.query
            : '';
      const inTab = Boolean(payload && typeof payload === 'object' && payload.inTab);
      const query = rawQuery.trim();
      if (!query) break;
      find.close({ focusView: false });
      if (ctx.panelOpen) {
        setPanelOpen(false);
        player.watchPanel(false);
      }
      if (ctx.pluginsOpen) setPluginsOpen(false);
      const searchUrl = `https://www.tiktok.com/search?q=${encodeURIComponent(query)}`;
      if (inTab) {
        tabs.open(searchUrl, { title: `Поиск: ${query.slice(0, 40)}` });
        break;
      }
      if (tabs.isTabActive()) tabs.activate('feed', { focus: false });
      wc.loadURL(searchUrl).catch(() => {});
      wc.focus();
      break;
    }
    case 'openInBrowser': {
      const url = activeWc.getURL();
      if (isTikTokUrl(url)) {
        openExternal(url);
        toast('Открываю в браузере');
      }
      break;
    }
    case 'keymapProfile':
      if (typeof payload === 'string') keymap.setProfile(payload);
      break;
    case 'keymapSet':
      if (payload && typeof payload.id === 'string') {
        keymap.setKeys(payload.id, typeof payload.keys === 'string' ? payload.keys : '');
      }
      break;
    case 'keymapCapturing':
      // Пока в редакторе ждут сочетание, Esc отменяет захват, а не панель.
      ctx.keymapCapturing = payload === true;
      break;
    case 'keymapReset':
      keymap.resetProfile();
      break;
    case 'keysPanel':
      openSettingsCategory('keys');
      break;
    case 'libraryPanel':
      openSettingsCategory('library');
      break;
    case 'statsPanel':
      openSettingsCategory('stats');
      break;
    case 'feedKeys':
      feedKeys.toggle();
      break;
    case 'idlePause':
      attention.setIdlePause(payload);
      break;
    case 'keepAwake':
      attention.toggleKeepAwake();
      break;
    case 'notifyToggle':
      notifications.toggle('enabled');
      break;
    case 'notifyDnd':
      notifications.toggle('dnd');
      break;
    case 'notifyQuiet':
      notifications.toggle('quietFocused');
      break;
    case 'notifyFrom':
      notifications.setTime('dndFrom', payload);
      break;
    case 'notifyTo':
      notifications.setTime('dndTo', payload);
      break;
    case 'repliesSet':
      replies.set(payload);
      break;
    case 'replyInsert':
      replies.insert(payload);
      break;
    case 'libraryAdd':
      library.addCurrent();
      break;
    case 'libraryQueueAdd':
      library.addCurrent({ queue: true });
      break;
    case 'libraryRemove':
      if (typeof payload === 'string') library.remove(payload);
      break;
    case 'libraryNote':
      if (payload && typeof payload.id === 'string') {
        library.setNote(payload.id, typeof payload.note === 'string' ? payload.note : '');
      }
      break;
    case 'libraryTags':
      if (payload && typeof payload.id === 'string') {
        library.setTags(payload.id, payload.tags);
      }
      break;
    case 'libraryOpenOffline':
      if (typeof payload === 'string') require('./offline-player').openBookmark(payload);
      break;
    case 'libraryQueue':
      if (typeof payload === 'string') library.toggleQueue(payload);
      break;
    case 'libraryQueueClear':
      library.clearQueue();
      break;
    case 'libraryOpen':
      if (typeof payload === 'string') library.openItem(payload);
      else if (payload && typeof payload.id === 'string') {
        library.openItem(payload.id, { inTab: payload.inTab === true });
      }
      break;
    case 'libraryNext':
      library.openNext();
      break;
    case 'libraryExport':
      if (typeof payload === 'string') library.exportLibrary(payload);
      break;
    case 'statsReset':
      stats.reset();
      break;
    case 'libraryAuto':
      library.toggleAuto();
      break;
    case 'focusToggle':
      focus.toggle();
      break;
    case 'focusExit':
      focus.stop();
      break;
    case 'focusMinutes':
      focus.setMinutes(payload);
      break;
    case 'focusBreak':
      focus.setBreak(payload);
      break;
    case 'ambientToggle':
      ambient.toggle();
      break;
    case 'ambientExit':
      ambient.exit();
      break;
    case 'archiveExport':
      archive.exportArchive();
      break;
    case 'archiveImport':
      archive.importArchive(payload || {});
      break;
    case 'settingsExport':
      settingsTransfer.exportSettings();
      break;
    case 'settingsImport':
      settingsTransfer.importSettings(payload || {});
      break;
    case 'backupNow':
      settingsTransfer.createBackup('manual');
      break;
    case 'backupRestore': {
      const restore = () => settingsTransfer.restoreBackup(payload || {});
      if (process.env.OCTO_E2E) {
        restore();
        break;
      }
      showMessageBox(ctx.win, {
        type: 'warning',
        title: 'Восстановление из копии',
        message: 'Заменить текущие настройки резервной копией?',
        detail:
          'Настройки и список плагинов будут заменены выбранной копией, приложение перезапустится.',
        buttons: ['Восстановить', 'Отмена'],
        defaultId: 0,
        cancelId: 1,
      }).then((answer) => {
        if (answer.response === 0) restore();
      });
      break;
    }
    case 'backupFolder':
      settingsTransfer.openBackupFolder();
      break;
    case 'privacyRefresh':
      privacy.refresh();
      break;
    case 'retryLoad': {
      const retryWc = viewContents();
      if (!retryWc) break;
      toast('Повторяю загрузку…');
      if (retryWc === ctx.view?.webContents) {
        require('./view').retryLoad();
      } else {
        retryWc.reload();
      }
      break;
    }
    case 'memoryGuard':
      resilience.setMemoryGuard(ctx.memoryGuard === false);
      break;
    case 'ecoOnBattery':
      resilience.setEcoOnBattery(ctx.ecoOnBattery === false);
      break;
    case 'lowSpecMode':
      resilience.setLowSpecMode(!ctx.lowSpecMode);
      break;
    case 'webCache':
      webCache.setEnabled(ctx.webCache === false);
      break;
    case 'webCacheClear':
      privacy.remove('webcache');
      break;
    case 'safeModeExit':
      resilience.exitSafeMode(payload || {});
      break;
    case 'privacyDelete':
      if (payload && typeof payload.id === 'string') privacy.remove(payload.id);
      break;
    case 'diagnosticsCopy':
      privacy.copyDiagnostics();
      break;
    case 'logsSave':
      privacy.saveLogs();
      break;
    case 'logsFolder':
      privacy.openLogsFolder();
      break;
    case 'logsClear':
      privacy.clearLogs();
      break;
    case 'showLicenses':
      privacy.showLicenses();
      break;
    case 'showDisclaimer':
      privacy.showDisclaimer();
      break;
    case 'cosmetic':
      if (typeof payload === 'string') cosmetics.toggle(payload);
      break;
    case 'closeToTray': {
      const next = !ctx.closeToTray;
      setCloseToTray(next);
      writeState({ closeToTray: next });
      toast(next ? 'Окно будет закрываться в трей' : 'Окно закрывается как обычно');
      refreshTrayMenu();
      break;
    }
    case 'downloadManager':
      downloadsWindow.open();
      break;
    case 'openDownloads':
      shell.openPath(app.getPath('downloads')).then((error) => {
        if (error) toast('Не удалось открыть папку загрузок');
      });
      break;
    case 'downloadCancel':
      if (typeof payload === 'string') downloads.cancel(payload);
      break;
    case 'downloadPause':
      if (typeof payload === 'string') downloads.pause(payload);
      break;
    case 'downloadResume':
      if (typeof payload === 'string') downloads.resume(payload);
      break;
    case 'downloadNamingAuto':
      downloads.setAuto(payload === true);
      break;
    case 'downloadTemplate':
      if (typeof payload === 'string') downloads.setTemplate(payload);
      break;
    case 'downloadFolderPerAuthor':
      downloads.toggleFolder();
      break;
    case 'downloadLimit':
      downloads.setLimit(payload);
      break;
    case 'downloadShow':
      if (typeof payload === 'string') downloads.showInFolder(payload);
      break;
    case 'downloadClear':
      downloads.clearFinished();
      break;
    case 'sleepTimer':
      sleepTimer.set(payload);
      break;
    case 'sleepMode':
      sleepTimer.setStopAtEnd(payload === 'end');
      break;
    case 'sleepVideos':
      sleepTimer.setVideos(payload);
      break;
    case 'sleepFade':
      sleepTimer.toggleFade();
      break;
    case 'autostart': {
      const next = !ctx.autostart;
      autostart.setEnabled(next);
      ctx.autostart = autostart.isEnabled();
      toast(
        ctx.autostart === next
          ? next
            ? 'Автозапуск включён'
            : 'Автозапуск выключен'
          : 'Не удалось изменить автозапуск',
      );
      break;
    }
    case 'linkHandler': {
      if (!linkHandler.isAvailable()) {
        toast('Доступно только на Linux');
        break;
      }
      const next = !ctx.linkHandler;
      const result = next ? linkHandler.enable() : linkHandler.disable();
      ctx.linkHandler = linkHandler.isEnabled();
      if (result.ok && ctx.linkHandler === next) {
        toast(
          next
            ? 'Ссылки TikTok будут открываться в клиенте'
            : 'Ссылки TikTok снова открываются в браузере',
        );
      } else {
        toast('Не удалось изменить обработчик ссылок');
      }
      break;
    }
    case 'startInTray': {
      ctx.startInTray = !ctx.startInTray;
      writeState({ startInTray: ctx.startInTray });
      toast(ctx.startInTray ? 'Будет запускаться свёрнутым' : 'Будет открывать окно');
      break;
    }
    case 'adsSkip': {
      const next = ads.toggle();
      toast(next ? 'Пропуск рекламы включён' : 'Пропуск рекламы выключен');
      break;
    }
    case 'adsPip':
      ads.setInPip(!ctx.adsInPip);
      toast(ctx.adsInPip ? 'Реклама пропускается и в PiP' : 'В PiP реклама не пропускается');
      break;
    case 'adsReset':
      ads.resetCounter();
      toast('Счётчик пропущенной рекламы сброшен');
      break;
    case 'filtersToggle':
      filters.toggle();
      break;
    case 'gifExport':
      gif.exportGif();
      break;
    case 'customCodeToggle':
      customCode.toggle();
      break;
    case 'customCodeSet':
      if (payload && typeof payload === 'object') customCode.setCode(payload);
      break;
    case 'gifDuration':
      gif.setDuration(payload);
      break;
    case 'gifFps':
      gif.setFps(payload);
      break;
    case 'gifWidth':
      gif.setWidth(payload);
      break;
    case 'filtersSet':
      if (payload && typeof payload === 'object') filters.setLists(payload);
      break;
    case 'language':
      if (typeof payload === 'string') i18n.setLanguage(payload);
      break;
    case 'siteLanguage':
      if (typeof payload === 'string') region.setSiteLanguage(payload);
      break;
    case 'region':
      if (typeof payload === 'string') region.setPreset(payload);
      break;
    case 'regionProxyApply':
      region.setProxy(typeof payload === 'string' ? payload : '');
      break;
    case 'regionProxyClear':
      region.setProxy('');
      break;
    case 'dpiToggle':
      region.setDpiBypass(!ctx.dpi.enabled);
      break;
    case 'malwDnsToggle':
      region.setMalwDns(!ctx.dpi.malwDns);
      break;
    case 'dnsPreset':
      if (typeof payload === 'string') region.setDnsPreset(payload);
      break;
    case 'dnsCustomApply':
      region.setDnsCustomUrl(typeof payload === 'string' ? payload : '');
      break;
    case 'dnsCustomClear':
      region.setDnsCustomUrl('');
      break;
    case 'bypassRfToggle':
      if (
        ctx.bypass.mode === 'rf' &&
        (ctx.bypass.status === 'active' ||
          ctx.bypass.status === 'downloading' ||
          ctx.bypass.status === 'connecting')
      ) {
        bypassEngine.disable();
      } else {
        bypassEngine.enableRf();
      }
      break;
    case 'bypassRfRefresh':
      bypassEngine.enableRf({ refresh: true });
      break;
    case 'bypassWarpToggle':
      if (
        ctx.bypass.mode === 'warp' &&
        (ctx.bypass.status === 'active' ||
          ctx.bypass.status === 'downloading' ||
          ctx.bypass.status === 'connecting')
      ) {
        bypassEngine.disable();
      } else {
        bypassEngine.enableWarp();
      }
      break;
    case 'bypassWarpRotate':
      bypassEngine.enableWarp({ rotate: true });
      break;
    case 'bypassApplyInput':
      bypassEngine.applyInput(typeof payload === 'string' ? payload : '');
      break;
    case 'bypassSelectNode':
      if (typeof payload === 'string') bypassEngine.selectNode(payload);
      break;
    case 'bypassRefreshSub':
      bypassEngine.refreshSubscription();
      break;
    case 'bypassPingNodes':
      bypassEngine.pingNodes();
      break;
    case 'bypassDisable':
      bypassEngine.disable();
      break;
    case 'bypassRemoveEngine':
      bypassEngine.removeEngine();
      break;
    case 'regionCheckIp':
      region.checkIp();
      break;
    case 'regionTestProxy':
      region.testConnection();
      break;
    case 'themeMode':
      if (typeof payload === 'string') cosmetics.applyThemeMode(payload);
      break;
    case 'themeAmoled':
      cosmetics.applyThemeAmoled(Boolean(payload));
      break;
    case 'themeRandomOnStart':
      cosmetics.applyThemeRandomOnStart(Boolean(payload));
      break;
    case 'themePalette':
      if (typeof payload === 'string') cosmetics.applyThemePalette(payload);
      break;
    case 'themeCustom':
      if (payload && typeof payload === 'object') cosmetics.applyThemeCustom(payload);
      break;
    case 'themeRainbow':
      if (payload && typeof payload === 'object') cosmetics.applyThemeRainbow(payload);
      break;
    case 'uiPickerActive':
      ctx.uiPickerActive = Boolean(payload);
      return;
    case 'selectMenuOpen':
      ctx.selectMenuOpen = Boolean(payload);
      return;
    case 'panelSearchActive':
      ctx.panelSearchActive = Boolean(payload);
      return;
    case 'uiCustomSet': {
      if (!payload || typeof payload !== 'object') break;
      const current = ctx.uiCustom && typeof ctx.uiCustom === 'object' ? { ...ctx.uiCustom } : {};
      if (typeof payload.id === 'string' && payload.patch && typeof payload.patch === 'object') {
        const merged = { ...(current[payload.id] || {}), ...payload.patch };
        const cleaned = uiCustom.normalizeComponentConfig(payload.id, merged);
        if (cleaned) current[payload.id] = cleaned;
        else delete current[payload.id];
      } else {
        Object.assign(current, uiCustom.normalizeUiCustom(payload));
      }
      const next = uiCustom.normalizeUiCustom(current);
      ctx.uiCustom = next;
      writeState({ uiCustom: next });
      uiCustom.broadcastUiCustom(next);
      if (ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.setTitle(next.brand?.label || 'TikTok Octo');
      }
      break;
    }
    case 'uiCustomReset': {
      if (typeof payload === 'string' && payload && payload !== 'all') {
        const next = { ...(ctx.uiCustom || {}) };
        delete next[payload];
        uiCustom.removeComponentFiles(payload);
        ctx.uiCustom = uiCustom.normalizeUiCustom(next);
        writeState({ uiCustom: ctx.uiCustom });
        uiCustom.broadcastUiCustom(ctx.uiCustom);
        if (payload === 'brand' && ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.setTitle('TikTok Octo');
        }
        toast('Оформление компонента сброшено');
      } else {
        uiCustom.removeComponentFiles('');
        ctx.uiCustom = {};
        writeState({ uiCustom: {} });
        uiCustom.broadcastUiCustom({});
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.setTitle('TikTok Octo');
        }
        toast('Оформление всех компонентов сброшено');
      }
      break;
    }
    case 'uiCustomIconPick': {
      const compId = payload && typeof payload.id === 'string' ? payload.id : '';
      if (!compId) break;
      const applyIcon = (filePath) => {
        const res = uiCustom.installComponentIcon(compId, filePath);
        if (!res.ok) {
          toast(res.error);
          return;
        }
        const current = { ...(ctx.uiCustom || {}) };
        const merged = { ...(current[compId] || {}), iconType: 'file', iconValue: res.fileName };
        const cleaned = uiCustom.normalizeComponentConfig(compId, merged);
        if (cleaned) current[compId] = cleaned;
        ctx.uiCustom = uiCustom.normalizeUiCustom(current);
        writeState({ uiCustom: ctx.uiCustom });
        uiCustom.broadcastUiCustom(ctx.uiCustom);
        pushState();
        toast(`Иконка обновлена: ${res.fileName}`);
      };
      if (
        process.env.OCTO_E2E === '1' &&
        payload &&
        typeof payload.filePath === 'string' &&
        payload.filePath.trim()
      ) {
        applyIcon(payload.filePath);
        break;
      }
      dialogs
        .showOpenDialog(ctx.win, {
          title: 'Выберите файл иконки',
          properties: ['openFile'],
          filters: [
            { name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'] },
          ],
        })
        .then((res) => {
          if (!res.canceled && res.filePaths && res.filePaths[0]) {
            applyIcon(res.filePaths[0]);
          }
        });
      break;
    }
    case 'uiCustomFontPick': {
      const compId = payload && typeof payload.id === 'string' ? payload.id : '';
      if (!compId) break;
      const applyCompFont = (filePath) => {
        const res = uiCustom.installComponentFont(compId, filePath);
        if (!res.ok) {
          toast(res.error);
          return;
        }
        const current = { ...(ctx.uiCustom || {}) };
        const merged = {
          ...(current[compId] || {}),
          fontPreset: 'custom-file',
          fontFileName: res.fileName,
        };
        const cleaned = uiCustom.normalizeComponentConfig(compId, merged);
        if (cleaned) current[compId] = cleaned;
        ctx.uiCustom = uiCustom.normalizeUiCustom(current);
        writeState({ uiCustom: ctx.uiCustom });
        uiCustom.broadcastUiCustom(ctx.uiCustom);
        pushState();
        toast(`Шрифт компонента: ${res.fileName}`);
      };
      if (
        process.env.OCTO_E2E === '1' &&
        payload &&
        typeof payload.filePath === 'string' &&
        payload.filePath.trim()
      ) {
        applyCompFont(payload.filePath);
        break;
      }
      dialogs
        .showOpenDialog(ctx.win, {
          title: 'Выберите файл шрифта',
          properties: ['openFile'],
          filters: [{ name: 'Шрифты', extensions: ['ttf', 'otf', 'woff', 'woff2'] }],
        })
        .then((res) => {
          if (!res.canceled && res.filePaths && res.filePaths[0]) {
            applyCompFont(res.filePaths[0]);
          }
        });
      break;
    }
    case 'topbarButtonAdd': {
      if (!payload || typeof payload !== 'object') break;
      const list = Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons.slice() : [];
      const nextList = uiCustom.normalizeTopbarButtons([...list, payload]);
      ctx.topbarButtons = nextList;
      ctx.pendingTopbarIcon = null;
      writeState({ topbarButtons: nextList });
      toast('Кнопка добавлена в верхнюю полосу');
      break;
    }
    case 'topbarButtonUpdate': {
      if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') break;
      const list = Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons.slice() : [];
      const updated = list.map((item) =>
        item.id === payload.id && payload.patch && typeof payload.patch === 'object'
          ? { ...item, ...payload.patch, id: item.id }
          : item,
      );
      const nextList = uiCustom.normalizeTopbarButtons(updated);
      ctx.topbarButtons = nextList;
      writeState({ topbarButtons: nextList });
      break;
    }
    case 'topbarButtonRemove': {
      if (typeof payload !== 'string' || !payload) break;
      const list = Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons : [];
      const nextList = list.filter((item) => item.id !== payload);
      ctx.topbarButtons = nextList;
      const compId = `customBtn:${payload}`;
      uiCustom.removeComponentFiles(compId);
      if (ctx.uiCustom && ctx.uiCustom[compId]) {
        const nextCustom = { ...ctx.uiCustom };
        delete nextCustom[compId];
        ctx.uiCustom = uiCustom.normalizeUiCustom(nextCustom);
        writeState({ topbarButtons: nextList, uiCustom: ctx.uiCustom });
        uiCustom.broadcastUiCustom(ctx.uiCustom);
      } else {
        writeState({ topbarButtons: nextList });
      }
      toast('Кнопка удалена из верхней полосы');
      break;
    }
    case 'topbarButtonMove': {
      if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') break;
      const dir = Number(payload.dir) < 0 ? -1 : 1;
      const list = Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons.slice() : [];
      const idx = list.findIndex((item) => item.id === payload.id);
      if (idx < 0) break;
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= list.length) break;
      const [moved] = list.splice(idx, 1);
      list.splice(nextIdx, 0, moved);
      ctx.topbarButtons = uiCustom.normalizeTopbarButtons(list);
      writeState({ topbarButtons: ctx.topbarButtons });
      break;
    }
    case 'topbarButtonsReset': {
      for (const item of ctx.topbarButtons || []) {
        uiCustom.removeComponentFiles(`customBtn:${item.id}`);
      }
      ctx.topbarButtons = [];
      ctx.pendingTopbarIcon = null;
      if (ctx.uiCustom) {
        const nextCustom = { ...ctx.uiCustom };
        let changed = false;
        for (const key of Object.keys(nextCustom)) {
          if (key.startsWith('customBtn:')) {
            delete nextCustom[key];
            changed = true;
          }
        }
        if (changed) {
          ctx.uiCustom = uiCustom.normalizeUiCustom(nextCustom);
          writeState({ topbarButtons: [], uiCustom: ctx.uiCustom });
          uiCustom.broadcastUiCustom(ctx.uiCustom);
        } else {
          writeState({ topbarButtons: [] });
        }
      } else {
        writeState({ topbarButtons: [] });
      }
      toast('Свои кнопки верхней полосы удалены');
      break;
    }
    case 'topbarButtonIconPick': {
      const btnId =
        payload && typeof payload.id === 'string' && payload.id.trim()
          ? payload.id
              .trim()
              .replace(/[^a-zA-Z0-9_-]/g, '')
              .slice(0, 40)
          : '';
      if (!btnId) break;
      const compId = `customBtn:${btnId}`;
      const applyBtnIcon = (filePath) => {
        const res = uiCustom.installComponentIcon(compId, filePath);
        if (!res.ok) {
          toast(res.error);
          return;
        }
        const list = Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons.slice() : [];
        const exists = list.some((item) => item.id === btnId);
        if (exists) {
          ctx.topbarButtons = uiCustom.normalizeTopbarButtons(
            list.map((item) =>
              item.id === btnId ? { ...item, iconType: 'file', iconValue: res.fileName } : item,
            ),
          );
          writeState({ topbarButtons: ctx.topbarButtons });
        } else {
          ctx.pendingTopbarIcon = { id: btnId, fileName: res.fileName, dataUrl: res.dataUrl };
        }
        pushState();
        toast(`Иконка кнопки: ${res.fileName}`);
      };
      if (
        process.env.OCTO_E2E === '1' &&
        payload &&
        typeof payload.filePath === 'string' &&
        payload.filePath.trim()
      ) {
        applyBtnIcon(payload.filePath);
        break;
      }
      dialogs
        .showOpenDialog(ctx.win, {
          title: 'Выберите иконку для кнопки',
          properties: ['openFile'],
          filters: [
            { name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'] },
          ],
        })
        .then((res) => {
          if (!res.canceled && res.filePaths && res.filePaths[0]) {
            applyBtnIcon(res.filePaths[0]);
          }
        });
      break;
    }
    case 'uiCustomReplace': {
      const rawMap = payload && typeof payload === 'object' ? payload : {};
      const next = uiCustom.normalizeUiCustom(rawMap);
      logger.info('ui-custom', 'replace', { count: Object.keys(next).length });
      ctx.uiCustom = next;
      writeState({ uiCustom: next });
      uiCustom.broadcastUiCustom(next);
      if (ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.setTitle(next.brand?.label || 'TikTok Octo');
      }
      break;
    }
    case 'topbarButtonsReorder': {
      const ids = payload && Array.isArray(payload.ids) ? payload.ids : [];
      if (!ids.length) break;
      const nextList = uiCustom.reorderTopbarButtons(ctx.topbarButtons, ids);
      logger.info('ui-custom', 'topbar-reorder', { count: nextList.length });
      ctx.topbarButtons = nextList;
      writeState({ topbarButtons: nextList });
      break;
    }
    case 'topbarButtonsReplace': {
      const rawButtons = payload && Array.isArray(payload.buttons) ? payload.buttons : [];
      const nextList = uiCustom.normalizeTopbarButtons(rawButtons);
      ctx.topbarButtons = nextList;
      ctx.pendingTopbarIcon = null;
      const currentCustom =
        ctx.uiCustom && typeof ctx.uiCustom === 'object' ? { ...ctx.uiCustom } : {};
      let customChanged = false;
      if (payload?.resetBuiltinHidden) {
        for (const comp of uiCustom.UI_COMPONENTS) {
          if (comp.group !== 'titlebar' || !currentCustom[comp.id]?.hidden) continue;
          const copy = { ...currentCustom[comp.id] };
          delete copy.hidden;
          const cleaned = uiCustom.normalizeComponentConfig(comp.id, copy);
          if (cleaned) currentCustom[comp.id] = cleaned;
          else delete currentCustom[comp.id];
          customChanged = true;
        }
      }
      if (payload?.uiCustomPatch && typeof payload.uiCustomPatch === 'object') {
        for (const [compId, patch] of Object.entries(payload.uiCustomPatch)) {
          if (!patch || typeof patch !== 'object') continue;
          const merged = { ...(currentCustom[compId] || {}), ...patch };
          const cleaned = uiCustom.normalizeComponentConfig(compId, merged);
          if (cleaned) currentCustom[compId] = cleaned;
          else delete currentCustom[compId];
          customChanged = true;
        }
      }
      if (customChanged) {
        ctx.uiCustom = uiCustom.normalizeUiCustom(currentCustom);
        writeState({ topbarButtons: nextList, uiCustom: ctx.uiCustom });
        uiCustom.broadcastUiCustom(ctx.uiCustom);
      } else {
        writeState({ topbarButtons: nextList });
      }
      logger.info('ui-custom', 'topbar-replace', {
        buttons: nextList.length,
        customChanged,
      });
      toast(
        typeof payload?.toast === 'string' && payload.toast
          ? payload.toast
          : 'Макет верхней полосы обновлён',
      );
      break;
    }
    case 'uiCustomPackExport': {
      const pack = uiCustom.buildComponentsPack(ctx.uiCustom, ctx.topbarButtons, app.getVersion());
      const content = `${JSON.stringify(pack, null, 2)}\n`;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const fileName = `tiktok-octo-components-${stamp}.json`;
      const saveTo = (targetPath) => {
        try {
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          fs.writeFileSync(targetPath, content, 'utf8');
          logger.info('ui-custom', 'pack-export', {
            components: Object.keys(pack.uiCustom).length,
            buttons: pack.topbarButtons.length,
          });
          toast('Пак компонентов экспортирован');
        } catch (err) {
          logger.error('ui-custom', 'pack-export-failed', { err: err?.message });
          toast(`Не удалось сохранить пак: ${err.message}`);
        }
      };
      if (
        process.env.OCTO_E2E === '1' &&
        payload &&
        typeof payload.filePath === 'string' &&
        payload.filePath.trim()
      ) {
        saveTo(path.resolve(payload.filePath));
        break;
      }
      if (process.env.OCTO_EXPORT_DIR) {
        saveTo(path.join(process.env.OCTO_EXPORT_DIR, fileName));
        break;
      }
      dialogs
        .showSaveDialog(ctx.win, {
          title: 'Экспорт пака компонентов',
          defaultPath: path.join(app.getPath('downloads'), fileName),
          filters: [{ name: 'JSON', extensions: ['json'] }],
        })
        .then((res) => {
          if (!res.canceled && res.filePath) saveTo(res.filePath);
        });
      break;
    }
    case 'uiCustomPackImport': {
      const mode = payload?.mode === 'merge' ? 'merge' : 'replace';
      const applyPackFile = (filePath) => {
        let rawText = '';
        try {
          rawText = fs.readFileSync(path.resolve(filePath), 'utf8');
        } catch (err) {
          logger.error('ui-custom', 'pack-import-read-failed', { err: err?.message });
          toast(`Не удалось прочитать файл: ${err.message}`);
          return;
        }
        const parsed = uiCustom.parseComponentsPack(rawText);
        if (!parsed.ok) {
          toast(parsed.error);
          return;
        }
        let nextCustom;
        let nextButtons;
        if (mode === 'merge') {
          nextCustom = uiCustom.normalizeUiCustom({
            ...(ctx.uiCustom || {}),
            ...parsed.uiCustom,
          });
          const existing = Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons : [];
          const existingIds = new Set(existing.map((b) => b.id));
          const extra = parsed.topbarButtons.filter((b) => !existingIds.has(b.id));
          nextButtons = uiCustom.normalizeTopbarButtons([...existing, ...extra]);
        } else {
          nextCustom = parsed.uiCustom;
          nextButtons = parsed.topbarButtons;
        }
        ctx.uiCustom = nextCustom;
        ctx.topbarButtons = nextButtons;
        ctx.pendingTopbarIcon = null;
        writeState({ uiCustom: nextCustom, topbarButtons: nextButtons });
        uiCustom.broadcastUiCustom(nextCustom);
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.setTitle(nextCustom.brand?.label || 'TikTok Octo');
        }
        pushState();
        logger.info('ui-custom', 'pack-import', {
          mode,
          components: Object.keys(nextCustom).length,
          buttons: nextButtons.length,
        });
        toast('Пак компонентов импортирован');
      };
      if (
        process.env.OCTO_E2E === '1' &&
        payload &&
        typeof payload.filePath === 'string' &&
        payload.filePath.trim()
      ) {
        applyPackFile(payload.filePath);
        break;
      }
      dialogs
        .showOpenDialog(ctx.win, {
          title: 'Импорт пака компонентов',
          properties: ['openFile'],
          filters: [{ name: 'JSON', extensions: ['json'] }],
        })
        .then((res) => {
          if (!res.canceled && res.filePaths && res.filePaths[0]) {
            applyPackFile(res.filePaths[0]);
          }
        });
      break;
    }
    case 'profileSwitch':
      if (typeof payload === 'string') profiles.switchTo(payload);
      break;
    case 'profileCreate':
      profiles.create(typeof payload === 'string' ? payload : '');
      break;
    case 'profileRename':
      if (payload && typeof payload === 'object') profiles.rename(payload.id, payload.name);
      break;
    case 'profileDelete':
      if (typeof payload === 'string') profiles.remove(payload);
      break;
    case 'historyOpen':
      if (typeof payload === 'string') history.open(payload);
      else if (payload && typeof payload.id === 'string') {
        history.open(payload.id, { inTab: payload.inTab === true });
      }
      break;
    case 'historyRemove':
      if (typeof payload === 'string') history.remove(payload);
      break;
    case 'historyClear':
      history.clear();
      break;
    case 'creatorNoteSet':
      if (payload && typeof payload === 'object') creatorNotes.set(payload.author, payload);
      break;
    case 'creatorNoteRemove':
      if (typeof payload === 'string') creatorNotes.remove(payload);
      break;
    case 'creatorNoteOpen':
      if (typeof payload === 'string') creatorNotes.openAuthor(payload);
      else if (payload && typeof payload.author === 'string') {
        creatorNotes.openAuthor(payload.author, { inTab: payload.inTab === true });
      }
      break;
    case 'tabOpen':
      if (typeof payload === 'string') tabs.open(payload);
      else if (payload && typeof payload.url === 'string') tabs.open(payload.url, payload);
      break;
    case 'tabSwitch':
      if (typeof payload === 'string') tabs.activate(payload);
      break;
    case 'tabClose':
      if (typeof payload === 'string') tabs.close(payload);
      else tabs.closeActive();
      break;
    case 'tabCloseAll':
      tabs.closeAll();
      break;
    case 'tabNext':
      tabs.cycle(1);
      break;
    case 'tabPrev':
      tabs.cycle(-1);
      break;
    case 'tabReturnFeed':
      tabs.activate('feed');
      break;
    case 'feedTabsToggle':
      if (typeof payload === 'boolean') tabs.setAuto(payload);
      else tabs.toggleAuto();
      break;
    case 'regionResetData':
      region.resetSiteData();
      break;
    case 'regionPanel':
      openSettingsCategory('region');
      break;
    case 'languagePanel':
      openSettingsCategory('language');
      break;
    case 'experimentalPanel':
      openSettingsCategory('experimental');
      break;
    case 'aiAgentToggle':
      aiAgent.setEnabled(!ctx.aiAgent?.enabled);
      break;
    case 'aiAgentDrawer':
      if (!ctx.aiAgent?.enabled) {
        openSettingsCategory('experimental');
        toast('Сначала включите ИИ-агента «Окти» в Экспериментальных');
        break;
      }
      if (!ctx.htmlFullscreen && !ctx.pipActive && !ctx.barOnly) setPopover('agent');
      break;
    case 'aiAgentPanel':
      openSettingsCategory('experimental');
      break;
    case 'aiAgentConfirmToggle':
      aiAgent.updateConfig({ confirmActions: !(ctx.aiAgent?.confirmActions !== false) });
      break;
    case 'aiAgentProxyToggle':
      aiAgent.updateConfig({ useAppProxy: !ctx.aiAgent?.useAppProxy });
      break;
    case 'aiAgentAutoFixToggle':
      aiAgent.updateConfig({ autoFixPlugins: !(ctx.aiAgent?.autoFixPlugins !== false) });
      break;
    case 'welcomeFinish':
      welcome.finish(payload);
      break;
    case 'welcomeSkip':
      welcome.skip();
      break;
    case 'welcomeDiscover':
      welcome.discover();
      break;
    case 'welcomeOpen':
      // Открывается из панели и палитры: панель уступает место мастеру.
      setPanelOpen(false);
      welcome.open();
      break;
    case 'octoCrabPromoOpen':
      octoCrab.open();
      break;
    case 'octoCrabPromoDismiss':
      octoCrab.dismiss();
      break;
    case 'octoCrabPromoTelegram':
      octoCrab.openTelegram();
      break;
    case 'stickerPanel':
      if (!ctx.htmlFullscreen && !ctx.pipActive && !ctx.barOnly) setPopover('stickers');
      break;
    case 'stickerAdd':
      if (!ctx.htmlFullscreen && !ctx.pipActive) {
        setPopover('stickers', { toggle: false });
      }
      stickers.addFromDialog();
      break;
    case 'stickerAddPack':
      if (!ctx.htmlFullscreen && !ctx.pipActive) {
        setPopover('stickers', { toggle: false });
      }
      stickers.addFromFolder();
      break;
    case 'stickerFavorite':
      if (typeof payload === 'string') stickers.toggleFavorite(payload);
      break;
    case 'streakDiagnose':
      streaks.diagnose();
      break;
    case 'pluginsActive':
      if (!ctx.htmlFullscreen && !ctx.pipActive && !ctx.barOnly) setPopover('plugins');
      break;
    case 'stickerSend':
      if (typeof payload === 'string') stickers.send(payload);
      break;
    case 'stickerRemove':
      if (typeof payload === 'string') stickers.remove(payload);
      break;
    case 'stickerFolder':
      stickers.openFolder();
      break;
    case 'nativeStickers':
      stickers.openNativePanel();
      break;
    case 'stickerDiagnose':
      stickers.diagnoseNative();
      break;
    case 'stickerTestSend':
      stickers.testSendNative();
      break;
    case 'appimageInstall': {
      if (!appimage.isAvailable()) {
        toast('Установка доступна только из AppImage');
        break;
      }

      const result = ctx.appimageInstalled ? appimage.uninstall() : appimage.install();
      if (!result.ok) {
        toast(result.error || 'Не удалось изменить меню приложений');
        break;
      }

      ctx.appimageInstalled = appimage.isInstalled();
      toast(ctx.appimageInstalled ? 'Добавлено в меню приложений' : 'Удалено из меню приложений');
      break;
    }
    case 'checkUpdates':
      checkNow();
      break;
    case 'updateChannel':
      setUpdateChannel(payload);
      break;
    case 'updateChannel':
      setUpdateChannel(payload);
      break;
    case 'plugins':
      if (!ctx.htmlFullscreen && !ctx.pipActive && !ctx.barOnly) {
        setPopover(null);
        if (ctx.pluginsOpen) plugins.closeManager();
        else plugins.openManager();
      }
      refreshTrayMenu();
      break;
    case 'pluginsClose':
      if (ctx.pluginsOpen) plugins.closeManager();
      refreshTrayMenu();
      break;
    case 'pluginInstallFile':
      plugins.installFromFile();
      break;
    case 'pluginToggle':
      if (typeof payload === 'string') plugins.toggle(payload);
      else if (payload && typeof payload.id === 'string') {
        plugins.setEnabled(payload.id, payload.enabled !== false);
      }
      break;
    case 'pluginDocs':
      plugins.openDocs();
      break;
    case 'pluginRules':
      plugins.openRules();
      break;
    case 'pluginFolder':
      plugins.openFolder();
      break;
    case 'about':
      showAbout(ctx.win);
      break;
    default:
      plugins.runCommand(command, payload);
      break;
  }
  pushState();
}

module.exports = { handleCommand };
