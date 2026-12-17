'use strict';

const { screen } = require('electron');
const {
  ctx,
  activeContents,
  layout,
  pushState,
  sendToWindow,
  toast,
  setPanelOpen,
  setPaletteOpen,
  restoreChromeHeight,
} = require('./app-context');
const { readState, writeState } = require('./store');
const { evalInPage } = require('./page-eval');
const { ACTIVE_VIDEO_FN_SRC } = require('./media');
const { refreshTrayMenu } = require('./tray');
const find = require('./find');
const documentPip = require('./document-pip');
const logger = require('./logger');

/**
 * Картинка в картинке — собственный мини-плеер.
 *
 * Нативное PiP-окно Chromium не умеет ни листать ленту, ни переключать
 * видео, ни подстраиваться под экран. Поэтому в этом режиме главное окно
 * приложения само становится компактным окном поверх всех: сайт остаётся
 * тем же WebContents, видео через страничный скрипт разворачивается на весь
 * кадр, а управление живёт в собственной полосе PiP.
 */

const BAR_H = 62;
const MIN_W = 240;
const MIN_H = 240;
const PIP_ROW_MIN_W = 296;
const NORMAL_MIN_W = 900;
const NORMAL_MIN_H = 600;
const MARGIN = 16;
const STATUS_MS = 500;
const PEEK_EDGE_PX = 14;
const PEEK_LEAVE_MARGIN_PX = 12;
const PEEK_POLL_MS = 100;
const PEEK_HIDE_DELAY_MS = 280;
const MOVE_GRACE_MS = 450;
const DEFAULTS = { auto: true, adaptive: false, onTop: true, hideBar: false };

let normal = null;
let entering = false;
let pipTargetWc = null;
let fitTimer = null;
let moveTimer = null;
let statusTimer = null;
let pinTimer = null;
let peekTimer = null;
let peekHideTimer = null;
let lastWinMoveAt = 0;
let lastPeekCursor = null;
let lastStatusPush = 0;
let lastDisplayId = null;
let displayWatchers = false;

function scaledMinWidth() {
  return Math.max(MIN_W, Math.ceil(PIP_ROW_MIN_W * (ctx.uiScale || 1)));
}

function scaledMinHeight() {
  return Math.max(MIN_H, Math.ceil(MIN_H * (ctx.uiScale || 1)));
}

function scaledBarHeight() {
  return Math.round(BAR_H * (ctx.uiScale || 1));
}

function isBarVisible() {
  return !ctx.pipBarHidden || Boolean(ctx.pipBarPeeking);
}

function barHeight() {
  return isBarVisible() ? scaledBarHeight() : 0;
}

function readSettings() {
  const saved = readState().pip;
  return {
    ...DEFAULTS,
    ...(saved && typeof saved === 'object' ? saved : {}),
  };
}

/** Синхронизировать сохранённые настройки PiP с общим состоянием. */
function sync() {
  const saved = readSettings();
  ctx.pipAuto = saved.auto !== false;
  ctx.pipAdaptive = saved.adaptive === true;
  ctx.pipOnTop = saved.onTop !== false;
  ctx.pipBarHidden = saved.hideBar === true;
}

function save(patch) {
  writeState({
    pip: {
      auto: ctx.pipAuto,
      adaptive: ctx.pipAdaptive,
      onTop: ctx.pipOnTop,
      hideBar: ctx.pipBarHidden,
      ...patch,
    },
  });
  sync();
}

function contents() {
  const wc = activeContents() || ctx.view?.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

/** executeJavaScript может ждать did-stop-loading — ограничиваем ожидание. */
function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => {
      setTimeout(() => resolve(null), ms);
    }),
  ]);
}

async function videoInfo(wc) {
  if (!wc || wc.isDestroyed()) return null;
  try {
    const target = wc.mainFrame || wc;
    const info = await withTimeout(
      target.executeJavaScript(
        `(() => {
           if (window.__octoPip && typeof window.__octoPip.info === 'function') {
             return window.__octoPip.info();
           }
           const pickActive = ${ACTIVE_VIDEO_FN_SRC};
           const video = pickActive(document.querySelectorAll('video'), true);
           return video
             ? {
                 width: video.videoWidth || 0,
                 height: video.videoHeight || 0,
                 paused: Boolean(video.paused),
                 ended: Boolean(video.ended),
                 currentTime: Number(video.currentTime) || 0,
                 duration: Number.isFinite(video.duration) ? video.duration : 0,
               }
             : null;
         })()`,
        false,
      ),
      1500,
    );
    return info && typeof info === 'object' ? info : null;
  } catch {
    return null;
  }
}

function aspectOf(info) {
  const width = Number(info?.width) || 0;
  const height = Number(info?.height) || 0;
  return width > 0 && height > 0 ? width / height : 9 / 16;
}

/**
 * Таймкод и прогресс полосы PiP. Сайт не присылает timeupdate в main, поэтому,
 * пока PiP открыт, раз в полсекунды спрашиваем страницу о текущем ролике.
 */
async function pollStatus() {
  if (!ctx.pipActive) return;
  const wc = contents();
  if (!wc || wc.isLoading()) return;
  const info = await videoInfo(wc);
  if (!ctx.pipActive || !info) return;

  const time = Number(info.currentTime) || 0;
  const duration = Number(info.duration) || 0;
  const paused = Boolean(info.paused);
  const moved = Math.abs(time - ctx.pipTime) > 0.24 || duration !== ctx.pipDuration;
  const playingChanged = !paused !== ctx.playing;

  ctx.pipTime = time;
  ctx.pipDuration = duration;
  ctx.playing = !paused;

  if (!moved && !playingChanged) return;
  const now = Date.now();
  if (moved && !playingChanged && now - lastStatusPush < 300) return;
  lastStatusPush = now;
  sendToWindow('octo:state', {
    pipStatus: {
      pipTime: time,
      pipDuration: duration,
      playing: !paused,
    },
  });
}

function startStatus() {
  if (statusTimer) return;
  statusTimer = setInterval(pollStatus, STATUS_MS);
}

function stopStatus() {
  if (statusTimer) clearInterval(statusTimer);
  statusTimer = null;
}

/** Размер окна под экран и пропорции текущего видео. */
function fitSize(info) {
  const win = ctx.win;
  if (!win) return { x: 0, y: 0, width: 360, height: 680 };

  const display = screen.getDisplayMatching(win.getBounds());
  const area = display.workArea;
  const aspect = aspectOf(info);
  const minW = scaledMinWidth();
  const minH = scaledMinHeight();
  const barH = ctx.pipBarHidden ? 0 : scaledBarHeight();
  const capWidth = aspect >= 1 ? 720 : 420;
  const maxWidth = Math.max(minW, area.width * 0.4);
  const maxHeight = Math.max(minH, area.height * 0.8);

  let width = Math.min(capWidth, maxWidth, (maxHeight - barH) * aspect);
  width = Math.max(minW, Math.round(width));
  let videoHeight = Math.round(width / aspect);

  if (videoHeight + barH > maxHeight) {
    videoHeight = Math.max(minH - barH, Math.round(maxHeight - barH));
    width = Math.max(minW, Math.round(videoHeight * aspect));
  }

  const height = Math.max(minH, videoHeight + barH);
  return {
    x: Math.round(area.x + area.width - width - MARGIN),
    y: Math.round(area.y + area.height - height - MARGIN),
    width,
    height,
  };
}

async function applyFit() {
  if (!ctx.pipActive || !ctx.win || ctx.win.isDestroyed()) return;
  const info = await videoInfo(contents());
  if (!ctx.pipActive || !ctx.win || ctx.win.isDestroyed()) return;
  ctx.win.setBounds(fitSize(info));
}

/** Пересчитать размер после смены видео, дисплея или настроек. */
function scheduleFit(delay = 350) {
  if (!ctx.pipActive || !ctx.pipAdaptive) return;
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    applyFit();
  }, delay);
}

function onDisplayChange() {
  if (!ctx.pipActive || !ctx.pipAdaptive || !ctx.win) return;
  applyFit();
}

function onWindowMoved() {
  if (!ctx.pipActive || !ctx.pipAdaptive || !ctx.win) return;
  clearTimeout(moveTimer);
  moveTimer = setTimeout(() => {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const display = screen.getDisplayMatching(ctx.win.getBounds());
    if (display.id === lastDisplayId) return;
    lastDisplayId = display.id;
    applyFit();
  }, 250);
}

function attachWatchers() {
  if (displayWatchers) return;
  displayWatchers = true;
  screen.on('display-metrics-changed', onDisplayChange);
  screen.on('display-added', onDisplayChange);
  screen.on('display-removed', onDisplayChange);
  ctx.win?.on('moved', onWindowMoved);
}

function detachWatchers() {
  if (!displayWatchers) return;
  displayWatchers = false;
  screen.removeListener('display-metrics-changed', onDisplayChange);
  screen.removeListener('display-added', onDisplayChange);
  screen.removeListener('display-removed', onDisplayChange);
  ctx.win?.removeListener('moved', onWindowMoved);
}

/** Надёжно применяем «поверх всех окон» (включая уровень floating и macOS spaces). */
function applyOnTop(win, enabled) {
  if (!win || win.isDestroyed()) return;
  const flag = Boolean(enabled);
  try {
    if (flag) {
      win.setAlwaysOnTop(true, 'floating', 1);
      if (process.platform === 'darwin') {
        try {
          win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        } catch {
          /* платформа не поддерживает */
        }
      }
    } else {
      if (process.platform === 'darwin') {
        try {
          win.setVisibleOnAllWorkspaces(false);
        } catch {
          /* платформа не поддерживает */
        }
      }
      win.setAlwaysOnTop(false);
    }
  } catch {
    /* окно закрывается */
  }
}

function clearPeekHideTimer() {
  if (peekHideTimer) {
    clearTimeout(peekHideTimer);
    peekHideTimer = null;
  }
}

function setBarPeeking(next) {
  const target = ctx.pipActive && ctx.pipBarHidden ? Boolean(next) : false;
  clearPeekHideTimer();
  if (Boolean(ctx.pipBarPeeking) === target) return;
  ctx.pipBarPeeking = target;
  if (ctx.pipActive) {
    ctx.chromeHeight = barHeight();
    layout();
  }
  pushState();
}

function onWinMoveForPeek() {
  lastWinMoveAt = Date.now();
}

function pollPeek() {
  if (!ctx.pipActive || !ctx.pipBarHidden || !ctx.win || ctx.win.isDestroyed()) {
    stopPeekWatcher();
    return;
  }
  if (!ctx.win.isVisible() || ctx.win.isMinimized()) {
    setBarPeeking(false);
    return;
  }
  if (require('./context-menu').isOpen() || Date.now() - lastWinMoveAt < MOVE_GRACE_MS) {
    clearPeekHideTimer();
    return;
  }

  let pt;
  let b;
  try {
    pt = screen.getCursorScreenPoint();
    b = ctx.win.getContentBounds();
  } catch {
    return;
  }
  if (!pt || !b) return;

  // Защита от Wayland, где без фокуса getCursorScreenPoint() иногда отдаёт (0, 0).
  if (
    pt.x === 0 &&
    pt.y === 0 &&
    (!lastPeekCursor || (lastPeekCursor.x === 0 && lastPeekCursor.y === 0))
  ) {
    lastPeekCursor = { x: 0, y: 0 };
    return;
  }
  lastPeekCursor = { x: pt.x, y: pt.y };

  if (!ctx.pipBarPeeking) {
    const inTopEdge =
      pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + PEEK_EDGE_PX;
    if (inTopEdge) setBarPeeking(true);
    return;
  }

  const keepOpen =
    pt.x >= b.x - 16 &&
    pt.x <= b.x + b.width + 16 &&
    pt.y >= b.y - 16 &&
    pt.y <= b.y + scaledBarHeight() + PEEK_LEAVE_MARGIN_PX;
  if (keepOpen) {
    clearPeekHideTimer();
  } else if (!peekHideTimer) {
    peekHideTimer = setTimeout(() => {
      peekHideTimer = null;
      setBarPeeking(false);
    }, PEEK_HIDE_DELAY_MS);
    if (typeof peekHideTimer.unref === 'function') peekHideTimer.unref();
  }
}

function startPeekWatcher() {
  if (peekTimer) return;
  lastPeekCursor = null;
  if (ctx.win && !ctx.win.isDestroyed()) {
    ctx.win.on('move', onWinMoveForPeek);
    ctx.win.on('moved', onWinMoveForPeek);
  }
  peekTimer = setInterval(pollPeek, PEEK_POLL_MS);
  if (typeof peekTimer.unref === 'function') peekTimer.unref();
}

function stopPeekWatcher() {
  clearPeekHideTimer();
  if (peekTimer) {
    clearInterval(peekTimer);
    peekTimer = null;
  }
  lastPeekCursor = null;
  if (ctx.win && !ctx.win.isDestroyed()) {
    ctx.win.removeListener('move', onWinMoveForPeek);
    ctx.win.removeListener('moved', onWinMoveForPeek);
  }
}

function syncPeekWatcher() {
  if (ctx.pipActive && ctx.pipBarHidden) startPeekWatcher();
  else stopPeekWatcher();
}

function pageScript(auto) {
  return `(() => {
    try {
      if (window.__octoPip) {
        window.__octoPip.update({ auto: ${auto ? 'true' : 'false'} });
        return true;
      }

      const STAGE_ID = 'octo-pip-stage';
      const state = {
        active: false,
        auto: ${auto ? 'true' : 'false'},
        video: null,
        home: null,
        nextSibling: null,
        style: null,
        item: null,
        lastAdvance: 0,
        ticker: null,
        htmlOverflow: '',
        bodyOverflow: '',
        lastVideoTime: 0,
        lastVideoDuration: 0,
        lastSeekAt: 0,
        pendingAutoTimer: null,
        wheelDelta: 0,
        lastWheelAt: 0,
        lastGestureNavAt: 0,
        swipe: null,
        suppressClickUntil: 0,
      };

      const important = (el, styles) => {
        for (const [name, value] of Object.entries(styles)) {
          el.style.setProperty(name, value, 'important');
        }
      };

      const videos = () => [...document.querySelectorAll('video')];
      const pickActiveVideo = ${ACTIVE_VIDEO_FN_SRC};

      /** Видео занимает заметную часть экрана: так отсекаем предзагрузку соседей. */
      const mostlyVisible = (video) => {
        if (!video || !video.isConnected) return false;
        const rect = video.getBoundingClientRect();
        const width = Math.min(rect.right, innerWidth) - Math.max(rect.left, 0);
        const height = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
        if (width <= 0 || height <= 0) return false;
        return width * height >= innerWidth * innerHeight * 0.25;
      };

      /**
       * Звук должен идти только от ролика, который сейчас на экране.
       * Иначе сайт тихо доигрывает соседнее видео, и картинка в PiP
       * расходится со звуком.
       */
      const pauseOthers = (keep) => {
        for (const video of videos()) {
          if (video === keep) continue;
          try {
            video.pause();
          } catch (err) {
            /* элемент уже выгружен */
          }
        }
      };

      const activeVideo = () => pickActiveVideo(videos(), true);

      const bindStageGestures = (stage) => {
        if (!stage || stage.__octoGesturesBound) return;
        stage.__octoGesturesBound = true;
        stage.addEventListener('wheel', onWheel, { passive: false });
        stage.addEventListener('pointerdown', onPointerDown);
        stage.addEventListener('click', onStageClickCapture, true);
      };

      const ensureStage = () => {
        let stage = document.getElementById(STAGE_ID);
        if (stage) {
          bindStageGestures(stage);
          return stage;
        }
        stage = document.createElement('div');
        stage.id = STAGE_ID;
        important(stage, {
          position: 'fixed',
          inset: '0',
          'z-index': '2147483647',
          display: 'block',
          background: '#000',
          overflow: 'hidden',
          'pointer-events': 'auto',
          'touch-action': 'none',
        });
        document.documentElement.appendChild(stage);
        bindStageGestures(stage);
        return stage;
      };

      const restoreVideo = (dropOrphan) => {
        const video = state.video;
        const home = state.home;
        if (video) {
          // Старое видео не должно продолжать звучать под новым.
          if (dropOrphan) {
            try {
              video.pause();
            } catch (err) {
              /* уже остановлено */
            }
          }
          if (state.style === null) video.removeAttribute('style');
          else video.setAttribute('style', state.style);

          if (home && home.isConnected) {
            try {
              home.insertBefore(
                video,
                state.nextSibling && state.nextSibling.parentNode === home
                  ? state.nextSibling
                  : null,
              );
            } catch (err) {
              home.appendChild(video);
            }
          } else if (!dropOrphan) {
            document.body.appendChild(video);
          } else if (video.parentNode) {
            video.parentNode.removeChild(video);
          }
        }
        state.video = null;
        state.home = null;
        state.nextSibling = null;
        state.style = null;
        state.item = null;
      };

      const fitVideo = (video) => {
        important(video, {
          position: 'absolute',
          inset: '0',
          display: 'block',
          visibility: 'visible',
          opacity: '1',
          width: '100%',
          height: '100%',
          'max-width': 'none',
          'max-height': 'none',
          'min-width': '0',
          'min-height': '0',
          margin: '0',
          padding: '0',
          transform: 'none',
          'object-fit': 'contain',
          background: '#000',
          'z-index': '2147483647',
        });
      };

      const adopt = (video) => {
        if (!video) return;
        if (state.video === video) {
          // Сайт мог перерисовать контейнер и вынуть видео из сцены.
          const stage = ensureStage();
          if (video.parentNode !== stage) stage.appendChild(video);
          fitVideo(video);
          return;
        }

        if (state.video) restoreVideo(true);

        state.item =
          video.closest('[data-e2e="recommend-list-item-container"]') ||
          video.closest('article') ||
          null;
        state.video = video;
        state.home = video.parentNode;
        state.nextSibling = video.nextSibling;
        state.style = video.getAttribute('style');
        state.lastVideoTime = Number(video.currentTime) || 0;
        state.lastVideoDuration = Number.isFinite(video.duration) ? video.duration : 0;

        fitVideo(video);
        ensureStage().appendChild(video);
        pauseOthers(video);
      };

      const playActive = () => {
        const video = activeVideo();
        if (video && video.paused) video.play().catch(() => {});
      };

      const navigate = (direction, immediate = false) => {
        const now = Date.now();
        if (!immediate && now - state.lastAdvance < 1000) return false;
        state.lastAdvance = now;
        if (state.pendingAutoTimer) {
          clearTimeout(state.pendingAutoTimer);
          state.pendingAutoTimer = null;
        }

        const next = direction === 'next';
        const selector = next
          ? '[data-e2e="feed-navigation-next"]'
          : '[data-e2e="feed-navigation-prev"]';
        const button = document.querySelector(selector);
        if (button) {
          button.click();
          setTimeout(playActive, 900);
          return true;
        }

        const key = next ? 'ArrowDown' : 'ArrowUp';
        const code = next ? 40 : 38;
        for (const target of [document, window]) {
          target.dispatchEvent(
            new KeyboardEvent('keydown', {
              key,
              code: key,
              keyCode: code,
              which: code,
              bubbles: true,
              cancelable: true,
            }),
          );
        }

        const items = [
          ...document.querySelectorAll('[data-e2e="recommend-list-item-container"], article'),
        ];
        const index = state.item ? items.indexOf(state.item) : -1;
        const item = index >= 0 ? items[index + (next ? 1 : -1)] : null;
        if (item) {
          item.scrollIntoView({ block: 'center', behavior: 'smooth' });
          setTimeout(playActive, 900);
          return true;
        }

        window.scrollBy({
          top: next ? window.innerHeight : -window.innerHeight,
          behavior: 'smooth',
        });
        setTimeout(playActive, 900);
        return false;
      };

      const onPlay = (event) => {
        const video = event.target;
        if (!state.active || !(video instanceof HTMLVideoElement)) return;

        // Новый ролик зазвучал раньше, чем мы успели переставить кадр:
        // сразу глушим старый, иначе секунду звучат оба.
        if (
          video !== state.video &&
          !video.muted &&
          state.video &&
          !state.video.paused
        ) {
          try {
            state.video.pause();
          } catch (err) {
            /* элемент уже выгружен */
          }
        }

        setTimeout(() => {
          if (!state.active || !video.isConnected || video.paused) return;

          // Сайт начал играть новый ролик. Берём именно его, а не висящее
          // в сцене старое видео: иначе картинка и звук разъезжаются.
          if (video !== state.video) {
            // Тихая/внеэкранная предзагрузка соседнего ролика не должна перебивать кадр.
            if (!mostlyVisible(video) && state.video) {
              try {
                video.pause();
              } catch (err) {
                /* элемент уже выгружен */
              }
              return;
            }
            adopt(video);
          } else {
            fitVideo(video);
          }
        }, 80);
      };

      const sleepHalted = () =>
        (Number(window.__octoSleepHaltedUntil) || 0) > Date.now() ||
        Boolean(window.__octoPlayer && window.__octoPlayer.isSleepingAtStop?.());

      const scheduleAutoAdvance = (video) => {
        if (!state.active || !state.auto) return;
        if (!(video instanceof HTMLVideoElement)) return;
        if (sleepHalted()) return;
        if (Date.now() - state.lastAdvance < 1200) return;
        if (state.pendingAutoTimer) return;

        const href = location.href;
        const src = video.currentSrc || video.getAttribute('src') || '';
        state.pendingAutoTimer = setTimeout(() => {
          state.pendingAutoTimer = null;
          if (!state.active || !state.auto) return;
          if (sleepHalted()) return;
          if (Date.now() - state.lastAdvance < 1200) return;
          if (location.href !== href) return;

          const current = activeVideo();
          // Сайт уже сам переключил на другой видеоэлемент или сменил источник.
          if (current && current !== video) return;
          const curSrc = current ? current.currentSrc || current.getAttribute('src') || '' : '';
          if (src && curSrc && curSrc !== src) return;

          // Если TikTok/xgplayer перезапустил тот же ролик по кругу (current === video && !video.paused),
          // всё равно листаем дальше, т.к. в PiP включено автолистание.
          navigate('next');
        }, 260);
      };

      const onEnded = (event) => {
        const video = event.target;
        if (!state.active || !state.auto) return;
        if (!(video instanceof HTMLVideoElement)) return;
        if (state.video && video !== state.video && !mostlyVisible(video)) return;
        scheduleAutoAdvance(video);
      };

      const checkLoopWrap = (video) => {
        if (!state.active || !video || video !== state.video) return;
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        const curTime = Number(video.currentTime) || 0;
        const prevTime = state.lastVideoTime;
        const prevDur = state.lastVideoDuration;
        if (
          state.auto &&
          duration > 0.8 &&
          prevDur === duration &&
          Date.now() - state.lastSeekAt > 1200 &&
          prevTime >= duration - 0.9 &&
          curTime <= 0.6 &&
          prevTime - curTime >= 0.6
        ) {
          scheduleAutoAdvance(video);
        }
        state.lastVideoTime = curTime;
        state.lastVideoDuration = duration;
      };

      const onTimeUpdate = (event) => {
        const video = event.target;
        if (!(video instanceof HTMLVideoElement) || video !== state.video) return;
        checkLoopWrap(video);
      };

      const onWheel = (event) => {
        if (!state.active) return;
        event.preventDefault();
        event.stopPropagation();
        if (Math.abs(event.deltaX) > Math.abs(event.deltaY) * 1.2) return;
        const rawDy =
          event.deltaMode === 1
            ? event.deltaY * 32
            : event.deltaMode === 2
              ? event.deltaY * 240
              : event.deltaY;
        if (!Number.isFinite(rawDy) || Math.abs(rawDy) < 1) return;
        const now = Date.now();
        if (
          now - state.lastWheelAt > 240 ||
          (state.wheelDelta !== 0 && Math.sign(rawDy) !== Math.sign(state.wheelDelta))
        ) {
          state.wheelDelta = 0;
        }
        state.lastWheelAt = now;
        state.wheelDelta += rawDy;
        if (Math.abs(state.wheelDelta) >= 36 && now - state.lastGestureNavAt >= 380) {
          const direction = state.wheelDelta > 0 ? 'next' : 'prev';
          state.wheelDelta = 0;
          state.lastGestureNavAt = now;
          navigate(direction, true);
        }
      };

      const onPointerDown = (event) => {
        if (!state.active || event.isPrimary === false) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        state.swipe = {
          id: event.pointerId ?? 0,
          x: Number(event.clientX) || 0,
          y: Number(event.clientY) || 0,
          t: Date.now(),
        };
      };

      const onPointerUp = (event) => {
        if (!state.active || !state.swipe) return;
        const id = event.pointerId ?? 0;
        if (id !== state.swipe.id) return;
        const start = state.swipe;
        state.swipe = null;
        const dx = (Number(event.clientX) || 0) - start.x;
        const dy = (Number(event.clientY) || 0) - start.y;
        const dt = Date.now() - start.t;
        const now = Date.now();
        if (
          dt <= 900 &&
          Math.abs(dy) >= 42 &&
          Math.abs(dy) > Math.abs(dx) * 1.25 &&
          now - state.lastGestureNavAt >= 380
        ) {
          state.lastGestureNavAt = now;
          state.suppressClickUntil = now + 300;
          navigate(dy < 0 ? 'next' : 'prev', true);
        }
      };

      const onPointerCancel = () => {
        state.swipe = null;
      };

      const onStageClickCapture = (event) => {
        if (Date.now() < state.suppressClickUntil) {
          event.preventDefault();
          event.stopPropagation();
        }
      };

      const tick = () => {
        if (!state.active) return;

        const current = state.video;
        if (!current || !current.isConnected) {
          const video = activeVideo();
          if (video) adopt(video);
          return;
        }

        // Сайт переключил ленту, а наше видео осталось на паузе: показываем
        // ролик, который реально играет на экране, иначе картинка отстаёт.
        if (current.paused || current.ended) {
          const playing = videos().find(
            (video) =>
              video !== current &&
              video.isConnected &&
              !video.paused &&
              !video.ended &&
              mostlyVisible(video),
          );
          if (playing) {
            adopt(playing);
            return;
          }
        }

        const stage = ensureStage();
        if (current.parentNode !== stage) {
          stage.appendChild(current);
          fitVideo(current);
        }
        checkLoopWrap(current);
      };

      const activate = () => {
        if (state.active) return;
        state.active = true;
        document.documentElement.setAttribute('data-octo-pip', '1');
        document.dispatchEvent(new Event('octo-pip-change'));

        state.htmlOverflow = document.documentElement.style.getPropertyValue('overflow');
        document.documentElement.style.setProperty('overflow', 'hidden', 'important');
        if (document.body) {
          state.bodyOverflow = document.body.style.getPropertyValue('overflow');
          document.body.style.setProperty('overflow', 'hidden', 'important');
        }

        document.addEventListener('play', onPlay, true);
        document.addEventListener('loadedmetadata', onPlay, true);
        document.addEventListener('ended', onEnded, true);
        document.addEventListener('timeupdate', onTimeUpdate, true);
        window.addEventListener('pointerup', onPointerUp, true);
        window.addEventListener('pointercancel', onPointerCancel, true);

        ensureStage();
        state.ticker = setInterval(tick, 700);
        adopt(activeVideo());
      };

      const stop = () => {
        state.active = false;
        state.swipe = null;
        state.wheelDelta = 0;
        clearInterval(state.ticker);
        state.ticker = null;
        if (state.pendingAutoTimer) {
          clearTimeout(state.pendingAutoTimer);
          state.pendingAutoTimer = null;
        }

        document.removeEventListener('play', onPlay, true);
        document.removeEventListener('loadedmetadata', onPlay, true);
        document.removeEventListener('ended', onEnded, true);
        document.removeEventListener('timeupdate', onTimeUpdate, true);
        window.removeEventListener('pointerup', onPointerUp, true);
        window.removeEventListener('pointercancel', onPointerCancel, true);

        restoreVideo(false);
        document.documentElement.removeAttribute('data-octo-pip');
        document.dispatchEvent(new Event('octo-pip-change'));
        const stage = document.getElementById(STAGE_ID);
        if (stage) {
          stage.removeEventListener('wheel', onWheel);
          stage.removeEventListener('pointerdown', onPointerDown);
          stage.removeEventListener('click', onStageClickCapture, true);
          stage.remove();
        }

        if (state.htmlOverflow) {
          document.documentElement.style.setProperty('overflow', state.htmlOverflow);
        } else {
          document.documentElement.style.removeProperty('overflow');
        }
        if (document.body) {
          if (state.bodyOverflow) {
            document.body.style.setProperty('overflow', state.bodyOverflow);
          } else {
            document.body.style.removeProperty('overflow');
          }
        }

        delete window.__octoPip;
      };

      window.__octoPip = {
        update(configuration = {}) {
          if (typeof configuration.auto === 'boolean') state.auto = configuration.auto;
          activate();
        },
        detach: stop,
        next: () => navigate('next', true),
        prev: () => navigate('prev', true),
        playPause() {
          const video = state.video || activeVideo();
          if (!video) return;
          if (video.paused) video.play().catch(() => {});
          else video.pause();
        },
        seek(seconds) {
          const video = state.video || activeVideo();
          if (!video) return false;
          const duration = Number.isFinite(video.duration) ? video.duration : 0;
          const target = Math.max(0, Number(seconds) || 0);
          const clamped = duration > 0 ? Math.min(duration, target) : target;
          state.lastSeekAt = Date.now();
          state.lastVideoTime = clamped;
          try {
            video.currentTime = clamped;
          } catch (err) {
            return false;
          }
          return true;
        },
        nudge(delta) {
          const video = state.video || activeVideo();
          if (!video) return false;
          return window.__octoPip.seek((Number(video.currentTime) || 0) + (Number(delta) || 0));
        },
        info() {
          const video = state.video || activeVideo();
          if (!video) return null;
          return {
            width: video.videoWidth || 0,
            height: video.videoHeight || 0,
            paused: Boolean(video.paused),
            ended: Boolean(video.ended),
            currentTime: Number(video.currentTime) || 0,
            duration: Number.isFinite(video.duration) ? video.duration : 0,
          };
        },
      };

      activate();
      return true;
    } catch (err) {
      return false;
    }
  })()`;
}

function applyPage(active, targetWc = null) {
  const wc = targetWc && !targetWc.isDestroyed() ? targetWc : contents();
  if (!wc || wc.isDestroyed()) return;
  if (active) pipTargetWc = wc;
  evalInPage(wc, [
    active ? pageScript(ctx.pipAuto) : 'window.__octoPip && window.__octoPip.detach()',
  ]);
}

/** dom-ready после полной навигации: страничный скрипт нужно вернуть. */
function reapply() {
  if (ctx.pipActive) applyPage(true);
}

async function enter() {
  if (!ctx.win || ctx.win.isDestroyed() || ctx.pipActive || ctx.ambient || entering) return;

  const wc = contents();
  if (!wc || wc.isDestroyed()) return;

  entering = true;
  if (documentPip.isOpen()) {
    documentPip.close();
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const info = await videoInfo(wc);
  if (!info) {
    entering = false;
    toast('На странице нет видео');
    return;
  }

  const win = ctx.win;
  if (!win || win.isDestroyed() || !entering || ctx.ambient || ctx.barOnly) {
    entering = false;
    return;
  }

  const wasHtmlFullscreen = Boolean(ctx.htmlFullscreen);
  if (wasHtmlFullscreen) {
    await withTimeout(
      (wc.mainFrame || wc)
        .executeJavaScript(
          'document.exitFullscreen && document.exitFullscreen().catch(() => {})',
          false,
        )
        .catch(() => {}),
      350,
    );
    ctx.htmlFullscreen = false;
  }

  // Если сайт успел открыть системный PiP, закрываем его: у нас свой плеер.
  wc.executeJavaScript(
    'document.exitPictureInPicture && document.exitPictureInPicture().catch(() => {})',
    false,
  ).catch(() => {});

  setPanelOpen(false, { persist: false });
  setPaletteOpen(false);
  find.close({ focusView: false });
  // Панель закрыта — дата ролика больше не нужна.
  require('./player').watchPanel(false);
  if (!ctx.adsInPip) require('./ads').suspend();

  normal = {
    bounds: win.getNormalBounds(),
    maximized: win.isMaximized(),
    fullscreen: Boolean(win.isFullScreen() && !wasHtmlFullscreen),
    alwaysOnTop: win.isAlwaysOnTop(),
    visible: win.isVisible(),
    minimized: win.isMinimized(),
  };

  if (win.isMinimized()) win.restore();
  if (win.isFullScreen()) win.setFullScreen(false);
  if (win.isMaximized()) win.unmaximize();

  ctx.pipActive = true;
  ctx.pipBarPeeking = false;
  ctx.chromeHeight = barHeight();
  win.setMinimumSize(scaledMinWidth(), scaledMinHeight());
  win.setMaximizable(false);
  win.setSkipTaskbar(true);
  applyOnTop(win, ctx.pipOnTop);
  if (process.platform === 'darwin') {
    try {
      win.setWindowButtonVisibility(false);
    } catch {
      /* платформа не поддерживает */
    }
  }

  const bounds = fitSize(info);
  win.setBounds(bounds);
  layout();
  lastDisplayId = screen.getDisplayMatching(bounds).id;
  attachWatchers();
  syncPeekWatcher();

  ctx.pipTime = Number(info.currentTime) || 0;
  ctx.pipDuration = Number(info.duration) || 0;
  lastStatusPush = 0;
  startStatus();

  applyPage(true, wc);

  win.show();
  win.focus();
  wc.focus();

  clearTimeout(pinTimer);
  pinTimer = null;
  if (ctx.pipOnTop) {
    // Некоторые WM (Linux/Windows) сбрасывают alwaysOnTop сразу после unmaximize/show.
    applyOnTop(win, true);
    pinTimer = setTimeout(() => {
      pinTimer = null;
      if (ctx.pipActive && ctx.pipOnTop && ctx.win && !ctx.win.isDestroyed()) {
        applyOnTop(ctx.win, true);
      }
    }, 120);
    if (typeof pinTimer.unref === 'function') pinTimer.unref();
  }

  entering = false;
  logger.info('pip', 'entered', {
    width: bounds.width,
    height: bounds.height,
    uiScale: ctx.uiScale || 1,
    wasMinimized: normal.minimized,
    onTop: ctx.pipOnTop,
    hideBar: ctx.pipBarHidden,
  });
  pushState();
  refreshTrayMenu();
  toast('Картинка в картинке включена');
}

function exit({ silent = false, restore = true } = {}) {
  entering = false;
  if (!ctx.pipActive) return;

  const saved = normal;
  const targetWc = pipTargetWc;
  pipTargetWc = null;
  ctx.pipActive = false;
  ctx.pipBarPeeking = false;
  clearTimeout(fitTimer);
  clearTimeout(moveTimer);
  clearTimeout(pinTimer);
  fitTimer = null;
  moveTimer = null;
  pinTimer = null;
  stopPeekWatcher();
  stopStatus();
  ctx.pipTime = 0;
  ctx.pipDuration = 0;

  if (targetWc && !targetWc.isDestroyed()) applyPage(false, targetWc);
  const currentWc = contents();
  if (currentWc && currentWc !== targetWc) applyPage(false, currentWc);
  detachWatchers();
  // Возвращаем страничный скрипт рекламы, если его снимали на время PiP.
  require('./ads').apply();

  if (ctx.win && !ctx.win.isDestroyed()) {
    const win = ctx.win;
    win.setSkipTaskbar(false);
    win.setMaximizable(true);
    win.setMinimumSize(NORMAL_MIN_W, NORMAL_MIN_H);
    if (process.platform === 'darwin') {
      try {
        win.setVisibleOnAllWorkspaces(false);
      } catch {
        /* платформа не поддерживает */
      }
    }
    win.setAlwaysOnTop(Boolean(saved?.alwaysOnTop), saved?.alwaysOnTop ? 'floating' : 'normal');
    if (process.platform === 'darwin') {
      try {
        win.setWindowButtonVisibility(true);
      } catch {
        /* платформа не поддерживает */
      }
    }

    if (restore && saved) {
      if (win.isMinimized()) win.restore();
      if (saved.bounds) {
        try {
          win.setBounds(saved.bounds);
        } catch {
          /* композитор может игнорировать setBounds */
        }
      }
      if (saved.fullscreen) {
        win.setFullScreen(true);
      } else if (saved.maximized) {
        win.maximize();
      }
    }

    restoreChromeHeight();
    layout();

    if (!restore && saved && saved.minimized) {
      win.minimize();
    } else if (!restore && saved && !saved.visible) {
      win.hide();
    } else {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      contents()?.focus();
    }

    if (restore) {
      const followUp = setTimeout(() => {
        if (!ctx.win || ctx.win.isDestroyed() || ctx.pipActive) return;
        if (saved?.bounds && !saved.maximized && !saved.fullscreen) {
          const cur = ctx.win.getBounds();
          if (cur.width < NORMAL_MIN_W || cur.height < NORMAL_MIN_H) {
            try {
              ctx.win.setBounds(saved.bounds);
            } catch {
              /* ignore */
            }
          }
        }
        layout();
      }, 60);
      if (typeof followUp.unref === 'function') followUp.unref();
    }
  }

  normal = null;
  logger.info('pip', 'exited', { silent, restore });
  pushState();
  refreshTrayMenu();
  if (!silent) toast('Картинка в картинке выключена');
}

function toggle() {
  if (ctx.pipActive) exit();
  else enter();
}

function targetContents() {
  if (ctx.pipActive && pipTargetWc && !pipTargetWc.isDestroyed()) return pipTargetWc;
  return contents();
}

function next() {
  const wc = targetContents();
  if (!wc || wc.isDestroyed()) return;
  evalInPage(wc, [
    `(() => {
       if (window.__octoPip) {
         window.__octoPip.next();
         return;
       }
       const button = document.querySelector('[data-e2e="feed-navigation-next"]');
       if (button) {
         button.click();
         return;
       }
       for (const target of [document, window]) {
         target.dispatchEvent(new KeyboardEvent('keydown', {
           key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, which: 40,
           bubbles: true, cancelable: true,
         }));
       }
     })()`,
  ]);
  scheduleFit(1200);
}

function prev() {
  const wc = targetContents();
  if (!wc || wc.isDestroyed()) return;
  evalInPage(wc, [
    `(() => {
       if (window.__octoPip) {
         window.__octoPip.prev();
         return;
       }
       const button = document.querySelector('[data-e2e="feed-navigation-prev"]');
       if (button) {
         button.click();
         return;
       }
       for (const target of [document, window]) {
         target.dispatchEvent(new KeyboardEvent('keydown', {
           key: 'ArrowUp', code: 'ArrowUp', keyCode: 38, which: 38,
           bubbles: true, cancelable: true,
         }));
       }
     })()`,
  ]);
  scheduleFit(1200);
}

function seek(seconds) {
  const wc = targetContents();
  if (!wc || wc.isDestroyed()) return;
  const value = Math.max(0, Number(seconds) || 0);
  evalInPage(wc, [`window.__octoPip && window.__octoPip.seek(${value})`]);
  ctx.pipTime = value;
  pushState();
}

/** «−10 секунд» в полосе PiP. */
function nudge(delta) {
  const wc = targetContents();
  if (!wc || wc.isDestroyed()) return;
  const step = Number(delta) || 0;
  evalInPage(wc, [`window.__octoPip && window.__octoPip.nudge(${step})`]);
  ctx.pipTime = Math.max(0, ctx.pipTime + step);
  pushState();
}

function toggleAuto() {
  ctx.pipAuto = !ctx.pipAuto;
  save({ auto: ctx.pipAuto });
  const wc = targetContents();
  if (ctx.pipActive && wc && !wc.isDestroyed()) {
    evalInPage(wc, [
      `window.__octoPip && window.__octoPip.update({ auto: ${ctx.pipAuto ? 'true' : 'false'} })`,
    ]);
  }
  toast(ctx.pipAuto ? 'Автолистание включено' : 'Автолистание выключено');
  pushState();
}

function toggleAdaptive() {
  ctx.pipAdaptive = !ctx.pipAdaptive;
  save({ adaptive: ctx.pipAdaptive });

  if (ctx.pipActive) {
    if (ctx.pipAdaptive) applyFit();
    else {
      clearTimeout(fitTimer);
      fitTimer = null;
    }
  }

  toast(ctx.pipAdaptive ? 'Адаптивный режим включён' : 'Адаптивный режим выключен');
  pushState();
}

/** Пользователь переключил «поверх всех» уже внутри PiP. */
function setRestoreOnTop(value) {
  if (normal) normal.alwaysOnTop = Boolean(value);
}

function toggleOnTop(forceValue) {
  const next = typeof forceValue === 'boolean' ? forceValue : !ctx.pipOnTop;
  ctx.pipOnTop = next;
  save({ onTop: next });
  clearTimeout(pinTimer);
  pinTimer = null;
  if (ctx.pipActive && ctx.win && !ctx.win.isDestroyed()) {
    applyOnTop(ctx.win, next);
  }
  logger.info('pip', 'on-top toggled', { onTop: next });
  toast(next ? 'PiP поверх всех окон' : 'PiP: обычное окно');
  pushState();
  refreshTrayMenu();
}

function toggleBar(forceValue) {
  const next = typeof forceValue === 'boolean' ? forceValue : !ctx.pipBarHidden;
  ctx.pipBarHidden = next;
  ctx.pipBarPeeking = false;
  save({ hideBar: next });
  if (ctx.pipActive) {
    ctx.chromeHeight = barHeight();
    syncPeekWatcher();
    if (ctx.pipAdaptive) applyFit();
    else layout();
  }
  logger.info('pip', 'bar toggled', { hideBar: next });
  toast(next ? 'Полоса PiP скрыта (F9 — вернуть)' : 'Полоса PiP показана');
  pushState();
  refreshTrayMenu();
}

/** Геометрия до PiP — чтобы закрытие окна не сохранило крошечные размеры. */
function savedGeometry() {
  if (!ctx.pipActive || !normal) return null;
  return { bounds: normal.bounds, maximized: normal.maximized };
}

/** Окно закрывается: снимаем режим без попыток что-то восстановить. */
function reset() {
  ctx.pipActive = false;
  ctx.pipBarPeeking = false;
  entering = false;
  normal = null;
  pipTargetWc = null;
  clearTimeout(fitTimer);
  clearTimeout(moveTimer);
  clearTimeout(pinTimer);
  fitTimer = null;
  moveTimer = null;
  pinTimer = null;
  stopPeekWatcher();
  stopStatus();
  ctx.pipTime = 0;
  ctx.pipDuration = 0;
  detachWatchers();
}

sync();

module.exports = {
  sync,
  enter,
  exit,
  toggle,
  next,
  prev,
  seek,
  nudge,
  toggleAuto,
  toggleAdaptive,
  toggleOnTop,
  toggleBar,
  setBarPeeking,
  barHeight,
  reapply,
  scheduleFit,
  savedGeometry,
  setRestoreOnTop,
  reset,
};
