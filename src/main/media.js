'use strict';

const { ctx, activeContents } = require('./app-context');
const { evalInPage } = require('./page-eval');

/**
 * Сторож воспроизведения.
 *
 * TikTok иногда оставляет <video> в состоянии «должно играть, но кадры
 * встали»: paused === false, плеер рисует кнопку паузы, а currentTime стоит
 * на месте. Обычно это сетевой провал, сбой декодера или пауза, которую
 * Chromium сделал в фоне, а сайт о ней не узнал. Сам сайт такую остановку не
 * лечит — ролик висит до перезагрузки страницы.
 *
 * Скрипт живёт в странице и раз в секунду проверяет активное видео. Если
 * время не двигается, он сначала повторяет play(), затем перезагружает
 * источник с возвратом на ту же секунду. Пользовательскую паузу не трогает:
 * paused === true — всегда сигнал «оставь как есть». После серии неудач
 * выдерживает паузу, чтобы не дёргать сеть в цикле.
 */

const ACTIVE_VIDEO_FN_SRC = `(videos, allowFallback = false) => {
  const vw = window.innerWidth || 0;
  const vh = window.innerHeight || 0;
  const isNodeVisible = (node) => {
    if (!node || !node.isConnected) return false;
    if (typeof node.checkVisibility === 'function') {
      try {
        if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
          return false;
        }
      } catch {
        /* fallback к getComputedStyle ниже */
      }
    }
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const op = parseFloat(style.opacity);
    return Number.isNaN(op) || op > 0.01;
  };
  const isVideoVisible = (video) => {
    if (isNodeVisible(video)) return true;
    if (!video || !video.isConnected) return false;
    const style = getComputedStyle(video);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const parent = video.parentElement;
    if (!parent || !parent.children) return false;
    for (let i = 0; i < parent.children.length; i += 1) {
      const child = parent.children[i];
      if (child === video || String(child.tagName || '').toUpperCase() !== 'TT-VOD-SR-WRAP') {
        continue;
      }
      if (!isNodeVisible(child)) continue;
      const srRect = child.getBoundingClientRect();
      if (srRect.width > 40 && srRect.height > 40) return true;
    }
    return false;
  };
  let activeModal = null;
  let bestModalArea = 0;
  for (const cand of document.querySelectorAll('[class*="DivBrowserModeContainer"], [role="dialog"], [aria-modal="true"]')) {
    if (cand.id?.startsWith('octo-') || !cand.querySelector('video')) continue;
    const mr = cand.getBoundingClientRect();
    const mw = Math.max(0, Math.min(mr.right, vw) - Math.max(mr.left, 0));
    const mh = Math.max(0, Math.min(mr.bottom, vh) - Math.max(mr.top, 0));
    const area = mw * mh;
    if (mw > 200 && mh > 200 && area >= bestModalArea && isNodeVisible(cand)) {
      bestModalArea = area;
      activeModal = cand;
    }
  }
  const onScreenItems = [];
  const offScreenCandidates = [];
  for (const video of videos) {
    if (!video || !video.isConnected) continue;
    if (activeModal && !activeModal.contains(video)) continue;
    const rect = video.getBoundingClientRect();
    if (rect.width <= 40 || rect.height <= 40) continue;
    const w = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
    const h = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
    const area = w * h;
    if (area > 0) {
      if (isVideoVisible(video)) onScreenItems.push({ video, area });
    } else if (allowFallback) {
      offScreenCandidates.push(video);
    }
  }
  if (onScreenItems.length) {
    onScreenItems.sort((a, b) => b.area - a.area);
    const onScreen = onScreenItems.map((item) => item.video);
    return onScreen.find((video) => !video.paused && !video.ended) || onScreen[0];
  }
  if (!allowFallback) return null;
  const list = offScreenCandidates.filter((video) => isVideoVisible(video));
  return list.find((video) => !video.paused && !video.ended) || list[0] || (!activeModal && [...videos][0]) || null;
}`;

const PAGE_SCRIPT = `(() => {
  if (window.__octoMedia) {
    window.__octoMedia.start();
    return 0;
  }

  const ACTIVE_VIDEO_FN = ${ACTIVE_VIDEO_FN_SRC};

  const TICK_MS = 1000;
  // Столько ждём движения currentTime, прежде чем считать видео зависшим.
  const STALL_MS = 3500;
  // Столько ждём новых *показанных* кадров: звук и время идут, картинки нет.
  const FRAME_STALL_MS = 3000;
  // Минимальная пауза между попытками внутри одной серии.
  const RETRY_MS = 1500;
  // После стольких попыток оставляем видео в покое на COOLDOWN_MS.
  const MAX_ATTEMPTS = 4;
  const COOLDOWN_MS = 20000;
  const MOVE_EPSILON = 0.05;

  const state = {
    timer: null,
    video: null,
    src: '',
    lastTime: -1,
    progressAt: 0,
    attempts: 0,
    lastAttemptAt: 0,
    cooldownUntil: 0,
    frames: null,
    framesAt: 0,
    frameAttempts: 0,
    lastFrameAttemptAt: 0,
    frameCooldownUntil: 0,
    recoveries: 0,
    lastRecovery: null,
    pendingResume: false,
    resumeRetryTimer: null,
    pendingUiPause: null,
    lastUiToggleAt: 0,
    lastUserClickAt: 0,
    lastPointerDown: null,
    desyncTimer: null,
  };

  const sourceOf = (video) => {
    if (!video) return '';
    try {
      return String(video.currentSrc || video.getAttribute('src') || '');
    } catch {
      return '';
    }
  };

  const reportRecovery = (kind, action, video, attempt, now) => {
    state.recoveries += 1;
    state.lastRecovery = { kind, action, attempt, at: now };
    try {
      console.warn(
        '[octo-media] ' +
          kind +
          ':' +
          action +
          ' attempt=' +
          attempt +
          ' ready=' +
          Number(video?.readyState || 0) +
          ' frames=' +
          String(framesOf(video)) +
          ' blob=' +
          (/^blob:/i.test(sourceOf(video)) ? '1' : '0'),
      );
    } catch {
      /* консоль недоступна */
    }
  };

  const clearResumeRetry = () => {
    if (!state.resumeRetryTimer) return;
    clearTimeout(state.resumeRetryTimer);
    state.resumeRetryTimer = null;
  };

  const clearPendingUiPause = () => {
    if (!state.pendingUiPause) return;
    clearTimeout(state.pendingUiPause.timer);
    state.pendingUiPause = null;
  };

  const clearDesyncTimer = () => {
    if (!state.desyncTimer) return;
    clearTimeout(state.desyncTimer);
    state.desyncTimer = null;
  };

  const CARD_LINK_GUARD_SEL =
    'a[href], [data-e2e="user-post-item"], [data-e2e="explore-item"], [data-e2e="search_top-item"], [data-e2e="favorites-item"], [class*="DivVideoCard"], [class*="DivExploreCard"]';
  const PLAYER_SCOPE_SEL =
    '[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [class*="DivItemContainerV2"], [class*="DivBrowserModeContainer"], [class*="DivVideoDetailContainer"], [data-e2e="feed-video"], [class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [class*="xgplayer"]';
  const PLAY_LABEL_RE =
    /(?:^|\\b)(?:play|resume)(?:\\b|$)|воспроизвес|продолж|играть|reproduc|lecture|abspiel|wiedergab|riproduc|oynat|phát|再生|재생|تشغيل|播放/i;
  const PAUSE_LABEL_RE =
    /(?:^|\\b)pause(?:\\b|$)|пауз|приостанов|pausar|mettre en pause|pausier|pausa|duraklat|tạm dừng|一時停止|일시정지|إيقاف|暂停/i;
  const EXCLUDED_CTRL_RE =
    /(?:playback|rate|speed|auto[-_]?scroll|auto[-_]?play|pip|picture|mute|unmute|sound|vol|volume|full|caption|subtitle|next|prev|share|like|comment|more|setting|quality|mini|clear|floating|playlist|display|replay|close|back|search|скорост|автопрокрут|громк|звук|субтитр|полноэкран|далее|назад|поделит|лайк|коммент)/i;
  const CLICK_EXCLUDED_SEL =
    'a[href], input, textarea, select, [contenteditable], [role="slider"], [role="switch"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="tooltip"], [data-octo-md3-surface="player-seekbar"], [class*="SeekBar"], [class*="ProgressBar"], [class*="DivSlider"], [data-e2e*="author"], [data-e2e*="desc"], [data-e2e*="music"], [data-e2e*="like"], [data-e2e*="comment"], [data-e2e*="favorite"], [data-e2e*="collect"], [data-e2e*="bookmark"], [data-e2e*="share"], [data-e2e*="follow"], [data-e2e*="more"], [data-e2e*="arrow"], [data-e2e*="feed-navigation"], [data-e2e*="volume"], [data-e2e*="sound"], [data-e2e*="mute"], [class*="ActionBar"], [class*="DivActionItemContainer"], [class*="ButtonActionItem"], [class*="DivVideoInfo"], [class*="DivDescription"], [class*="AutoScroll"], [class*="PlaybackRate"], [class*="Volume"], [class*="Sound"], [class*="Speed"], [class*="Caption"], [class*="Subtitle"], [class*="Fullscreen"], [class*="MiniPlayer"], [class*="Pip" i]';
  const LIVE_PLAYER_SEL =
    '[data-e2e="live-room-content"], [class*="DivLivePlayer"], [class*="LivePlayer"]';

  const playerScopeOf = (video) => {
    if (!video || !video.isConnected || video.closest(CARD_LINK_GUARD_SEL)) return null;
    let cur = video.parentElement;
    let best = null;
    for (let depth = 0; depth < 6 && cur && cur !== document.body && cur !== document.documentElement; depth += 1) {
      if (cur.matches(PLAYER_SCOPE_SEL)) {
        if (cur.querySelectorAll('video').length !== 1) break;
        best = cur;
      }
      cur = cur.parentElement;
    }
    return best;
  };

  const controlLabelText = (el) =>
    [el.getAttribute('aria-label') || '', el.getAttribute('title') || ''].join(' ').trim();

  const controlMetaText = (el) =>
    [
      controlLabelText(el),
      el.getAttribute('data-e2e') || '',
      typeof el.className === 'string' ? el.className : '',
    ]
      .join(' ')
      .trim();

  const buttonUiState = (el) => {
    if (!el) return 'unknown';
    const label = controlLabelText(el);
    const isPlay = PLAY_LABEL_RE.test(label);
    const isPause = PAUSE_LABEL_RE.test(label);
    if (isPlay && !isPause) return 'paused';
    if (isPause && !isPlay) return 'playing';
    const cls = typeof el.className === 'string' ? el.className : '';
    const hasXgPause = /xgplayer-pause/i.test(cls);
    const hasXgPlaying = /xgplayer-playing/i.test(cls);
    if (hasXgPause && !hasXgPlaying) return 'paused';
    if (hasXgPlaying && !hasXgPause) return 'playing';
    return 'unknown';
  };

  const isControlUsable = (el, video) => {
    if (!(el instanceof Element) || !el.isConnected) return false;
    if (el.id && el.id.startsWith('octo-')) return false;
    if (el.matches('a[href], input, textarea, select, [contenteditable], [role="switch"], [role="slider"]')) {
      return false;
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    if (el.closest('[role="menu"], [role="listbox"]')) return false;
    const dialog = el.closest('[role="dialog"], [aria-modal="true"]');
    if (dialog && !dialog.contains(video)) return false;
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden';
  };

  const findPlayPauseButton = (video) => {
    const scope = playerScopeOf(video);
    if (!scope) return null;

    const direct = scope.querySelectorAll(
      '[data-e2e="video-play"], [data-e2e="browse-video-play"], [data-e2e="play-button"], xg-play, .xgplayer-play, [class*="xgplayer-play"]',
    );
    for (const candidate of direct) {
      if (isControlUsable(candidate, video)) return candidate;
    }

    const bars = scope.querySelectorAll(
      '[data-octo-md3-surface="player-controls"], [class*="DivVideoControlBottom"], [class*="DivPlayerControls"], [class*="DivBottomControls"], [class*="DivMediaControl"], [class*="DivControlBottom"], xg-controls',
    );
    for (const bar of bars) {
      for (const candidate of bar.querySelectorAll('button, [role="button"]')) {
        if (!isControlUsable(candidate, video)) continue;
        const meta = controlMetaText(candidate);
        if (!meta || EXCLUDED_CTRL_RE.test(meta)) continue;
        if (PLAY_LABEL_RE.test(meta) || PAUSE_LABEL_RE.test(meta)) return candidate;
      }
    }
    return null;
  };

  const findPlayOverlayTarget = (video) => {
    if (!onScreen(video) || video.closest(LIVE_PLAYER_SEL)) return null;
    const scope = playerScopeOf(video);
    if (!scope) return null;

    const candidates = scope.querySelectorAll(
      '[class*="PlayOverlay"], [class*="VideoMask"], [class*="ClickArea"], xg-video-container',
    );
    for (const candidate of candidates) {
      if (!(candidate instanceof Element) || !candidate.isConnected) continue;
      if (candidate.id && candidate.id.startsWith('octo-')) continue;
      if (candidate.matches('a[href]')) continue;
      const st = getComputedStyle(candidate);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      return candidate;
    }

    const wrapper = video.closest('[class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"]');
    if (wrapper && scope.contains(wrapper) && isControlUsable(wrapper, video)) return wrapper;
    return null;
  };

  const videos = () => [...document.querySelectorAll('video')];

  const isShownNode = (node) => {
    if (!node || !node.isConnected) return false;
    if (typeof node.checkVisibility === 'function') {
      try {
        if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
          return false;
        }
      } catch {
        /* fallback к getComputedStyle ниже */
      }
    }
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const op = parseFloat(style.opacity);
    return Number.isNaN(op) || op > 0.01;
  };

  const visibleRect = (video) => {
    if (!video || !video.isConnected) return null;
    const rect = video.getBoundingClientRect();
    if (rect.width <= 80 || rect.height <= 80) return null;
    if (isShownNode(video)) return rect;
    const style = getComputedStyle(video);
    if (style.display === 'none' || style.visibility === 'hidden') return null;
    const parent = video.parentElement;
    if (parent && parent.children) {
      for (let i = 0; i < parent.children.length; i += 1) {
        const child = parent.children[i];
        if (child === video || String(child.tagName || '').toUpperCase() !== 'TT-VOD-SR-WRAP') {
          continue;
        }
        if (!isShownNode(child)) continue;
        const srRect = child.getBoundingClientRect();
        if (srRect.width > 80 && srRect.height > 80) return rect;
      }
    }
    return null;
  };

  const visible = (video) => Boolean(visibleRect(video));

  // Лента держит в DOM соседние ролики: размер у всех большой, поэтому
  // «на экране» — это ещё и центр в пределах окна.
  const onScreen = (video) => {
    const rect = visibleRect(video);
    if (!rect) return false;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    return x >= 0 && x <= window.innerWidth && y >= 0 && y <= window.innerHeight;
  };

  const inViewport = (video) => {
    const rect = visibleRect(video);
    if (!rect) return false;
    return (
      rect.bottom > 0 &&
      rect.top < window.innerHeight &&
      rect.right > 0 &&
      rect.left < window.innerWidth
    );
  };

  /**
   * Оставить звук одному ролику. После смены видео TikTok иногда продолжает
   * играть предыдущий <video>: на экране уже другой кадр, а звучит старый.
   * Если открыта модалка (репосты, профиль, диалог), гасим также фоновые
   * превью-видео за ней, даже если они геометрически в пределах окна.
   */
  const solePlayer = (allVideos = videos()) => {
    const playing = allVideos.filter((video) => !video.paused && !video.ended);
    if (playing.length < 2) return null;
    const screen = ACTIVE_VIDEO_FN(playing, false) || playing.find(onScreen) || null;
    if (!screen) return null;
    const modal = screen.closest('[class*="DivBrowserModeContainer"], [role="dialog"], [aria-modal="true"]');
    let paused = false;
    for (const video of playing) {
      if (video === screen) continue;
      // Вне активной модалки ставим на паузу даже «видимые по координатам» превью сетки.
      if (!modal && (onScreen(video) || inViewport(video))) continue;
      if (modal && modal.contains(video) && (onScreen(video) || inViewport(video))) continue;
      try {
        video.pause();
        paused = true;
      } catch (err) {
        /* элемент уже выгружен */
      }
    }
    return paused ? screen : null;
  };

  const activeVideo = (allVideos = videos()) => ACTIVE_VIDEO_FN(allVideos, true);

  const pageHidden = () => document.visibilityState === 'hidden';

  // totalVideoFrames считает показанные (или отброшенные) кадры. Если звук
  // играет, а счётчик стоит — кадры не доходят до экрана.
  const framesOf = (video) => {
    try {
      const quality = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
      return quality ? quality.totalVideoFrames : null;
    } catch (err) {
      return null;
    }
  };

  // Источник есть, но данных нет: сеть не отдала сегмент или декодер упал.
  const withoutData = (video) =>
    Boolean(video.error) ||
    video.readyState === 0 ||
    video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE;

  const kicked = new WeakMap();

  /**
   * Сдвиг слоя заставляет композитор собрать кадр заново. Лечит «застывший»
   * кадр, когда звук играет, а картинка не обновляется, без перезагрузки.
   */
  const kick = (video) => {
    try {
      const existing = kicked.get(video);
      if (existing) {
        clearTimeout(existing.timer);
      } else {
        kicked.set(video, { previous: video.style.transform, timer: null });
      }
      const entry = kicked.get(video);
      video.style.transform = 'translateZ(0)';
      entry.timer = setTimeout(() => {
        const saved = kicked.get(video);
        kicked.delete(video);
        if (saved) video.style.transform = saved.previous;
      }, 150);
    } catch (err) {
      /* видео ушло со страницы */
    }
  };

  const forget = () => {
    state.video = null;
    state.src = '';
    state.lastTime = -1;
    state.progressAt = 0;
    state.attempts = 0;
    state.lastAttemptAt = 0;
    state.cooldownUntil = 0;
    state.frames = null;
    state.framesAt = 0;
    state.frameAttempts = 0;
    state.lastFrameAttemptAt = 0;
    state.frameCooldownUntil = 0;
  };

  const reset = (video) => {
    state.video = video;
    state.src = sourceOf(video);
    state.lastTime = video.currentTime;
    state.progressAt = Date.now();
    state.attempts = 0;
    state.lastAttemptAt = 0;
    state.cooldownUntil = 0;
    state.frames = framesOf(video);
    state.framesAt = Date.now();
    state.frameAttempts = 0;
    state.lastFrameAttemptAt = 0;
    state.frameCooldownUntil = 0;
  };

  /**
   * Мягкий пинок медиа-пайплайна для MSE (blob:) и потоков с буфером:
   * переустановка currentTime заставляет декодер выдать свежий кадр
   * композитору без сброса буфера через load().
   */
  const nudgePipeline = (video) => {
    try {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const position = Number(video.currentTime) || 0;
        const seekable = video.seekable;
        let nextPos = position;
        if (seekable && seekable.length > 0) {
          const end = seekable.end(seekable.length - 1);
          const start = typeof seekable.start === 'function' ? seekable.start(0) : 0;
          if (Number.isFinite(end) && end > start + 0.05) {
            // Крошечный сдвиг (~2 мс) заставляет MSE-декодер реально сбросить старую текстуру,
            // когда переприсваивание того же currentTime игнорируется конвейером.
            nextPos = position + 0.01 < end ? position + 0.002 : Math.max(start, position - 0.002);
          } else {
            nextPos = Number.isFinite(end) && end > 0 ? Math.min(position, end) : position;
          }
        }
        video.currentTime = nextPos;
      }
      kick(video);
      if (!video.paused && !video.ended) video.play().catch(() => {});
      return true;
    } catch (err) {
      return false;
    }
  };

  /** Перезагрузка источника с возвратом на ту же секунду. */
  const reload = (video) => {
    const source = video.currentSrc || video.getAttribute('src');
    if (!source || /^blob:/i.test(source)) return false;

    const position = video.currentTime;
    const seekBack = () => {
      try {
        const seekable = video.seekable;
        if (position > 0.25 && seekable && seekable.length > 0) {
          video.currentTime = Math.min(position, seekable.end(seekable.length - 1));
          return true;
        }
      } catch (err) {
        /* метаданные ещё не пришли */
      }
      return false;
    };
    const resume = () => {
      if (!seekBack() && position > 0.25) {
        video.addEventListener('canplay', seekBack, { once: true });
      }
      video.addEventListener('loadeddata', () => kick(video), { once: true });
      video.play().catch(() => {});
    };

    video.addEventListener('loadedmetadata', resume, { once: true });
    try {
      if (video.currentSrc !== source) video.src = source;
      video.load();
    } catch (err) {
      video.removeEventListener('loadedmetadata', resume);
      return false;
    }
    // После load() счётчик кадров начинается заново.
    state.frames = null;
    state.framesAt = Date.now();
    return true;
  };

  const findRetryButton = (video) => {
    const scope = playerScopeOf(video) || video.parentElement;
    if (!scope || typeof scope.querySelector !== 'function') return null;
    const btn = scope.querySelector('.xgplayer-error-refresh, [data-e2e="video-retry"]');
    return btn instanceof Element ? btn : null;
  };

  const recover = (video, now) => {
    state.lastAttemptAt = now;
    state.attempts += 1;

    if (state.attempts >= MAX_ATTEMPTS) {
      // Сеть или декодер залипли безнадёжно: ждём смены видео или действия
      // пользователя, чтобы не перезагружать источник по кругу.
      state.cooldownUntil = now + COOLDOWN_MS;
      state.attempts = 0;
      state.progressAt = now;
      state.lastTime = video.currentTime;
      return;
    }

    if (video.error) {
      const retryBtn = findRetryButton(video);
      if (retryBtn) {
        reportRecovery('error', 'retry-btn', video, state.attempts, now);
        try {
          retryBtn.click();
        } catch {
          /* кнопка ушла из DOM */
        }
        state.progressAt = now;
        state.lastTime = video.currentTime;
        return;
      }
    }

    if (state.attempts === 1 && !withoutData(video)) {
      // Первая попытка мягкая: play() мог быть отклонён политикой автозапуска,
      // а сайт об этом не узнал.
      reportRecovery('time', 'play', video, state.attempts, now);
      kick(video);
      video.play().catch(() => {});
    } else if (!reload(video)) {
      reportRecovery('time', 'nudge', video, state.attempts, now);
      nudgePipeline(video);
    } else {
      reportRecovery('time', 'reload', video, state.attempts, now);
    }

    state.progressAt = now;
    state.lastTime = video.currentTime;
  };

  /**
   * Звук и currentTime идут, но новые кадры не показываются. Сначала просим
   * композитор пересобрать слой, затем пересоздаём медиа-пайплайн.
   */
  const recoverFrames = (video, now) => {
    state.lastFrameAttemptAt = now;
    state.frameAttempts += 1;

    if (state.frameAttempts > MAX_ATTEMPTS) {
      state.frameCooldownUntil = now + COOLDOWN_MS;
      state.frameAttempts = 0;
      state.framesAt = now;
      return false;
    }

    if (state.frameAttempts === 1) {
      reportRecovery('frames', 'kick', video, state.frameAttempts, now);
      kick(video);
      state.framesAt = now;
      return true;
    }

    if (!reload(video)) {
      reportRecovery('frames', 'nudge', video, state.frameAttempts, now);
      nudgePipeline(video);
      state.framesAt = now;
    } else {
      reportRecovery('frames', 'reload', video, state.frameAttempts, now);
    }
    // load()/seek сбрасывает или двигает позицию: обычному сторожу тоже нужен отсчёт.
    state.progressAt = now;
    state.lastTime = video.currentTime;
    state.lastAttemptAt = now;
    return true;
  };

  function tick() {
    if (pageHidden()) return;

    const now = Date.now();
    const allVideos = videos();
    let playingCount = 0;
    for (let i = 0; i < allVideos.length; i += 1) {
      if (!allVideos[i].paused && !allVideos[i].ended) playingCount += 1;
    }

    let video;
    const steadySingle =
      playingCount === 1 &&
      state.video &&
      state.video.isConnected &&
      !state.video.paused &&
      !state.video.ended &&
      sourceOf(state.video) === state.src &&
      now - (state.layoutCheckedAt || 0) < 3000;

    if (steadySingle) {
      video = state.video;
    } else {
      // Сайт иногда оставляет играть прошлый ролик — звук от него, картинка от
      // нового. Здесь же ловим это и без сворачивания окна.
      solePlayer(allVideos);

      video = activeVideo(allVideos);
      if (!video) {
        forget();
        return;
      }
      state.layoutCheckedAt = now;
    }

    const currentSrc = sourceOf(video);
    if (video !== state.video || currentSrc !== state.src) {
      reset(video);
      state.layoutCheckedAt = now;
      return;
    }

    // Пауза (без ошибки) или конец ролика — решение сайта/пользователя, не вмешиваемся.
    if ((video.paused && !video.error) || video.ended) {
      state.lastTime = video.currentTime;
      state.progressAt = now;
      state.attempts = 0;
      state.frames = null;
      state.framesAt = now;
      state.frameAttempts = 0;
      return;
    }

    const moved = Math.abs(video.currentTime - state.lastTime) > MOVE_EPSILON;
    if (moved) {
      state.lastTime = video.currentTime;
      state.progressAt = now;
      state.attempts = 0;
      state.cooldownUntil = 0;
    }

    // Кадры не показываются, хотя время и звук идут. Если стоит и время,
    // это обычный сторож ниже: здесь именно «звук есть, картинки нет».
    if (moved && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      const frames = framesOf(video);
      if (frames !== null) {
        // Сброс счётчика вниз (frames < state.frames) бывает при переиспользовании
        // того же <video> под новый MSE-поток: принимаем новую базу без ложного пинка.
        if (state.frames === null || frames > state.frames || frames < state.frames) {
          state.frames = frames;
          state.framesAt = now;
          state.frameAttempts = 0;
          state.frameCooldownUntil = 0;
        } else if (now - state.framesAt >= FRAME_STALL_MS) {
          if (now - state.lastFrameAttemptAt >= RETRY_MS && now >= state.frameCooldownUntil) {
            if (recoverFrames(video, now)) return;
          }
        }
      }
    }

    if (!moved) {
      if (!state.progressAt) state.progressAt = now;
      if (now - state.progressAt < STALL_MS) return;
      if (now - state.lastAttemptAt < RETRY_MS) return;
      if (now < state.cooldownUntil) return;
      recover(video, now);
    }
  }

  // Битый источник: не ждём полный таймаут, следующая проверка перезагрузит.
  const onError = (event) => {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement) || video !== state.video) return;
    if (pageHidden()) return;
    state.progressAt = Date.now() - STALL_MS - 1;
    state.lastAttemptAt = 0;
  };

  const onVisibility = () => {
    if (pageHidden()) return;
    // Пока окно было скрыто, сайт мог переключить ролик: звук старого
    // оставался, а на экране уже другой. Гасим лишние и начинаем заново.
    solePlayer();
    forget();
    if (state.pendingResume) {
      state.pendingResume = false;
      window.__octoMedia?.resume();
    }
  };

  const pauseVideo = (video, { syncUi = true, allowSurfaceClick = false } = {}) => {
    state.pendingResume = false;
    clearResumeRetry();
    clearDesyncTimer();
    if (!video || !video.isConnected || video.paused || video.ended) return false;

    if (syncUi) {
      if (state.pendingUiPause && state.pendingUiPause.video === video) return true;
      const btn = findPlayPauseButton(video);
      if (btn && buttonUiState(btn) !== 'paused' && Date.now() - state.lastUiToggleAt > 120) {
        state.lastUiToggleAt = Date.now();
        try {
          btn.click();
        } catch {
          /* кнопка ушла из DOM */
        }
        if (video.paused) return true;
      } else if (
        !btn &&
        allowSurfaceClick &&
        Date.now() - state.lastUiToggleAt > 500 &&
        Date.now() - state.lastUserClickAt > 450
      ) {
        const surface = findPlayOverlayTarget(video);
        if (surface) {
          state.lastUiToggleAt = Date.now();
          try {
            surface.click();
          } catch {
            /* оверлей ушёл из DOM */
          }
          if (video.paused) return true;
          clearPendingUiPause();
          state.pendingUiPause = {
            video,
            timer: setTimeout(() => {
              state.pendingUiPause = null;
              if (video.isConnected && !video.paused && !video.ended) {
                try {
                  video.pause();
                } catch {
                  /* элемент уже выгружен */
                }
              }
            }, 340),
          };
          return true;
        }
      }
    }

    try {
      video.pause();
    } catch {
      /* элемент уже выгружен */
    }
    return true;
  };

  const playVideo = (video, { syncUi = true, onlyIfUiPaused = false } = {}) => {
    clearPendingUiPause();
    clearDesyncTimer();
    if (!video || !video.isConnected || video.ended) return false;
    if (!video.paused) return true;

    if (syncUi) {
      const btn = findPlayPauseButton(video);
      const uiState = btn ? buttonUiState(btn) : 'unknown';
      const shouldClick =
        btn &&
        (onlyIfUiPaused ? uiState === 'paused' : uiState !== 'playing') &&
        Date.now() - state.lastUiToggleAt > 120;
      if (shouldClick) {
        state.lastUiToggleAt = Date.now();
        try {
          btn.click();
        } catch {
          /* кнопка ушла из DOM */
        }
        if (!onlyIfUiPaused && video.paused && buttonUiState(btn) === 'paused') {
          try {
            btn.click();
          } catch {
            /* кнопка ушла из DOM */
          }
        }
      }
    }

    if (video.paused && !video.ended) {
      video.play().catch(() => {});
    }
    return true;
  };

  const classifyClickTarget = (raw, video) => {
    if (!(raw instanceof Element) || !video || !video.isConnected) return null;
    const scope = playerScopeOf(video);
    if (!scope || !scope.contains(raw)) return null;
    if (raw.id && raw.id.startsWith('octo-')) return null;
    if (raw.closest(CLICK_EXCLUDED_SEL)) return null;
    const dialog = raw.closest('[role="dialog"], [aria-modal="true"]');
    if (dialog && !dialog.contains(video)) return null;

    const btn = findPlayPauseButton(video);
    if (btn && (raw === btn || btn.contains(raw))) {
      return { kind: 'button', el: btn };
    }

    const buttonHost = raw.closest('button, [role="button"]');
    if (buttonHost) {
      if (
        !buttonHost.matches(
          '[class*="PlayOverlay"], [class*="VideoMask"], [class*="ClickArea"], [class*="DivPlayIcon"], [class*="PlayIcon"]',
        )
      ) {
        return null;
      }
    }

    if (video.closest(LIVE_PLAYER_SEL)) return null;
    if (
      raw === video ||
      raw.closest(
        '[class*="PlayOverlay"], [class*="VideoMask"], [class*="ClickArea"], xg-video-container, [class*="DivPlayIcon"], [class*="PlayIcon"], [class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"]',
      )
    ) {
      return { kind: 'surface', el: raw };
    }
    return null;
  };

  const onPointerDown = (event) => {
    if (!event.isTrusted || event.button !== 0) return;
    clearResumeRetry();
    clearDesyncTimer();
    const active = activeVideo();
    const scope = active ? playerScopeOf(active) : null;
    if (scope && event.target instanceof Element && scope.contains(event.target)) {
      state.lastUserClickAt = Date.now();
      if (state.pendingUiPause && state.pendingUiPause.video === active) {
        clearPendingUiPause();
      }
    }
    const hit = classifyClickTarget(event.target, active);
    state.lastPointerDown = hit
      ? {
          kind: hit.kind,
          el: hit.el,
          video: active,
          wasPaused: Boolean(active && active.paused && !active.ended),
          x: Number(event.clientX) || 0,
          y: Number(event.clientY) || 0,
          at: Date.now(),
        }
      : null;
  };

  const onClick = (event) => {
    if (!event.isTrusted || event.button !== 0) return;
    if (event.detail >= 2) {
      clearDesyncTimer();
      state.lastPointerDown = null;
      return;
    }
    if (event.defaultPrevented) return;
    const snap = state.lastPointerDown;
    state.lastPointerDown = null;

    if (window.__octoPlayer && window.__octoPlayer.isSleepingAtStop && window.__octoPlayer.isSleepingAtStop()) {
      return;
    }

    const active = activeVideo();
    if (!active || !active.isConnected || active.ended) return;

    let hit = null;
    if (
      snap &&
      snap.video === active &&
      Date.now() - snap.at < 800 &&
      Math.hypot((Number(event.clientX) || 0) - snap.x, (Number(event.clientY) || 0) - snap.y) <= 10
    ) {
      hit = { kind: snap.kind, el: snap.el };
    } else {
      hit = classifyClickTarget(event.target, active);
    }
    if (!hit) return;

    const wasPaused = snap ? snap.wasPaused : active.paused;
    if (!wasPaused || !active.paused || active.ended) return;

    clearDesyncTimer();
    const delayMs = hit.kind === 'button' ? 120 : 360;
    state.desyncTimer = setTimeout(() => {
      state.desyncTimer = null;
      if (
        !active.isConnected ||
        active !== activeVideo() ||
        !active.paused ||
        active.ended ||
        pageHidden() ||
        (window.__octoPlayer && window.__octoPlayer.isSleepingAtStop && window.__octoPlayer.isSleepingAtStop())
      ) {
        return;
      }

      const btn = findPlayPauseButton(active);
      if (btn && buttonUiState(btn) !== 'playing') {
        state.lastUiToggleAt = Date.now();
        try {
          btn.click();
        } catch {
          /* кнопка ушла из DOM */
        }
        if (active.paused && !active.ended) {
          state.desyncTimer = setTimeout(() => {
            state.desyncTimer = null;
            if (active.isConnected && active === activeVideo() && active.paused && !active.ended) {
              active.play().catch(() => {});
            }
          }, 80);
        }
        return;
      }

      if (hit.kind === 'surface' && hit.el && hit.el.isConnected) {
        state.lastUiToggleAt = Date.now();
        try {
          hit.el.click();
        } catch {
          /* элемент ушёл из DOM */
        }
        if (active.paused && !active.ended) {
          state.desyncTimer = setTimeout(() => {
            state.desyncTimer = null;
            if (active.isConnected && active === activeVideo() && active.paused && !active.ended) {
              active.play().catch(() => {});
            }
          }, 340);
        }
        return;
      }

      active.play().catch(() => {});
    }, delayMs);
  };

  const onPlay = (event) => {
    if (!(event.target instanceof HTMLVideoElement)) return;
    clearDesyncTimer();
    clearResumeRetry();
  };

  const onPause = (event) => {
    if (state.pendingUiPause && event.target === state.pendingUiPause.video) {
      clearPendingUiPause();
    }
  };

  const onLoadedMetadata = (event) => {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement) || video !== state.video) return;
    state.src = sourceOf(video);
    state.frames = framesOf(video);
    state.framesAt = Date.now();
    state.frameAttempts = 0;
    state.frameCooldownUntil = 0;
  };

  const playingChecks = new WeakMap();

  // Первый кадр нового ролика иногда не доезжает до экрана: просим
  // композитор пересобрать слой только если за 180 мс кадры так и не пошли,
  // чтобы не дёргать здоровый видеослой на каждом старте и автоповторе.
  const onPlaying = (event) => {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement) || !inViewport(video)) return;
    const prevTimer = playingChecks.get(video);
    if (prevTimer) clearTimeout(prevTimer);
    const before = framesOf(video);
    const timer = setTimeout(() => {
      if (playingChecks.get(video) === timer) playingChecks.delete(video);
      if (!video.isConnected || video.paused || video.ended || !inViewport(video)) return;
      const after = framesOf(video);
      // Снижение счётчика (after > 0 && after < before) означает сброс MSE-потока
      // при зацикливании/смене ролика: кадры реально идут, пинок слоя не нужен.
      const mseResetHealthy = before !== null && after !== null && after > 0 && after < before;
      if (mseResetHealthy) return;
      if (
        after === null ||
        after === 0 ||
        video.videoWidth === 0 ||
        (before !== null && after === before)
      ) {
        kick(video);
      }
    }, 180);
    playingChecks.set(video, timer);
  };

  const onScroll = () => {
    state.layoutCheckedAt = 0;
  };

  function start() {
    if (state.timer) return;
    document.addEventListener('error', onError, true);
    document.addEventListener('play', onPlay, true);
    document.addEventListener('pause', onPause, true);
    document.addEventListener('loadedmetadata', onLoadedMetadata, true);
    document.addEventListener('playing', onPlaying, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    state.timer = setInterval(tick, TICK_MS);
    tick();
  }

  function stop() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    clearResumeRetry();
    clearPendingUiPause();
    clearDesyncTimer();
    state.pendingResume = false;
    state.lastPointerDown = null;
    document.removeEventListener('error', onError, true);
    document.removeEventListener('play', onPlay, true);
    document.removeEventListener('pause', onPause, true);
    document.removeEventListener('loadedmetadata', onLoadedMetadata, true);
    document.removeEventListener('playing', onPlaying, true);
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('scroll', onScroll, { capture: true });
    forget();
    delete window.__octoMedia;
  }

  window.__octoMedia = {
    start,
    stop,
    tick,
    /** Поставить медиа на паузу с синхронизацией кнопки Play в плеере сайта. */
    pause(options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      const syncUi = opts.syncUi !== false;
      const allowSurfaceClick = opts.allowSurfaceClick === true;
      const includeAudio = opts.includeAudio !== false;
      state.pendingResume = false;
      clearResumeRetry();
      clearDesyncTimer();

      const active = activeVideo();
      let handledActive = false;
      if (active && !active.paused && !active.ended) {
        pauseVideo(active, { syncUi, allowSurfaceClick });
        handledActive = Boolean(
          active.paused || (state.pendingUiPause && state.pendingUiPause.video === active),
        );
      }

      const selector = includeAudio ? 'video, audio' : 'video';
      for (const node of document.querySelectorAll(selector)) {
        if (node === active && handledActive) continue;
        try {
          node.pause();
        } catch {
          /* элемент уже выгружен */
        }
      }
      return 'paused';
    },
    /** Переключить воспроизведение с синхронизацией кнопки Play в плеере сайта. */
    toggle(options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      const syncUi = opts.syncUi !== false;
      if (state.pendingUiPause) {
        const pendingVideo = state.pendingUiPause.video;
        clearPendingUiPause();
        if (pendingVideo && pendingVideo.isConnected && pendingVideo.paused && !pendingVideo.ended) {
          playVideo(pendingVideo, { syncUi, onlyIfUiPaused: false });
        }
        return 'playing';
      }
      const playing = videos().find((video) => !video.paused && !video.ended);
      if (playing) {
        window.__octoMedia.pause({ syncUi, allowSurfaceClick: false, includeAudio: false });
        return 'paused';
      }
      const video = activeVideo();
      if (!video) return 'none';
      playVideo(video, { syncUi, onlyIfUiPaused: false });
      return 'playing';
    },
    /** Возобновить видимое видео после возврата окна. Паузу пользователя не трогает. */
    resume() {
      clearPendingUiPause();
      if (window.__octoPlayer && window.__octoPlayer.isSleepingAtStop && window.__octoPlayer.isSleepingAtStop()) {
        state.pendingResume = false;
        clearResumeRetry();
        return;
      }
      if (pageHidden()) {
        state.pendingResume = true;
        return;
      }
      state.pendingResume = false;
      clearResumeRetry();

      const video = activeVideo();
      if (!video) return;
      // Старый ролик мог остаться играть, пока окно было в трее: его звук
      // слышен, а на экране уже другое видео. Гасим всех, кроме текущего.
      for (const other of videos()) {
        if (other === video || other.paused || other.ended) continue;
        if (onScreen(other)) continue;
        try {
          other.pause();
        } catch (err) {
          /* элемент уже выгружен */
        }
      }
      kick(video);
      if (video.paused && !video.ended) {
        playVideo(video, { syncUi: true, onlyIfUiPaused: true });
        state.resumeRetryTimer = setTimeout(() => {
          state.resumeRetryTimer = null;
          if (!pageHidden() && video.isConnected && video === activeVideo() && video.paused && !video.ended) {
            kick(video);
            video.play().catch(() => {});
          }
        }, 220);
      }
    },
    /** Перерисовать видимое видео после сброса GPU или показа view без снятия паузы. */
    repaint() {
      const video = activeVideo();
      if (!video || !video.isConnected) return false;
      kick(video);
      if (!video.paused && !video.ended && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const frames = framesOf(video);
        if (frames === 0 || video.videoWidth === 0) nudgePipeline(video);
      }
      return true;
    },
    info() {
      return {
        attempts: state.attempts,
        stalledFor: state.progressAt ? Date.now() - state.progressAt : 0,
        frameAttempts: state.frameAttempts,
        frames: state.frames,
        paused: state.video ? state.video.paused : null,
        recoveries: state.recoveries,
        lastRecovery: state.lastRecovery,
      };
    },
  };

  start();
  return 1;
})()`;

const RESUME_SCRIPT = `window.__octoMedia && window.__octoMedia.resume()`;
const REPAINT_SCRIPT = `window.__octoMedia && window.__octoMedia.repaint()`;

function contents() {
  const wc = activeContents() || ctx.view?.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

/** dom-ready и повторно после навигации — скрипт должен пережить переход. */
function apply() {
  const wc = contents();
  if (!wc) return;
  evalInPage(wc, [PAGE_SCRIPT]);
}

/** Окно вернулось из фона: если сайт сам поставил паузу, продолжить. */
function resume() {
  const wc = contents();
  if (!wc) return;
  evalInPage(wc, [RESUME_SCRIPT]);
}

/** View вернулся на экран или перезапустился GPU: пересобрать видеослой. */
function repaint() {
  const wc = contents();
  if (!wc) return;
  evalInPage(wc, [REPAINT_SCRIPT]);
}

module.exports = { apply, resume, repaint, ACTIVE_VIDEO_FN_SRC };
