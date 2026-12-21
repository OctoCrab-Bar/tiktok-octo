'use strict';

const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const { evalInPage } = require('./page-eval');
const { isTikTokUrl } = require('./shared');
const logger = require('./logger');
const videoDate = require('./video-date');
const upscale = require('./upscale');
const i18n = require('./i18n');

/**
 * Настройки плеера, которых нет у сайта: скорость по умолчанию, старт без
 * звука, повтор видео, пауза в фоне, усиление громкости, эквалайзер, моно и
 * выбор аудиовыхода. Применяются к каждому новому <video>.
 *
 * Громкость выше 100 % и обработка звука идут через Web Audio. Chromium
 * глушит такой звук, если медиа пришло с чужого домена без CORS, поэтому
 * цепочка строится только для blob:/data:/своих источников или для видео с
 * атрибутом crossOrigin. Для остальных роликов громкость остаётся обычной.
 */

const DEFAULTS = {
  speed: 1,
  stickySpeed: true,
  volume: 1,
  startMuted: false,
  loop: false,
  pauseOnBlur: false,
  sinkId: '',
  equalizer: 'off',
  mono: false,
  normalize: false,
  brightness: 100,
  contrast: 100,
  warmth: 0,
  sharpness: 0,
  fit: 'auto',
  upscale: false,
};

const FIT_MODES = ['auto', 'contain', 'cover'];
const SPEEDS = [0.5, 1, 1.5, 2];
const MIN_SPEED = 0.5;
const MAX_SPEED = 3;
const MAX_VOLUME = 2;
const EQUALIZERS = ['off', 'speech', 'music'];
const BOOLEAN_KEYS = [
  'startMuted',
  'loop',
  'pauseOnBlur',
  'mono',
  'normalize',
  'stickySpeed',
  'upscale',
];

let abLoop = { a: null, b: null, enabled: false };

const EQ_LABELS = {
  off: 'Эквалайзер выключен',
  speech: 'Эквалайзер: речь',
  music: 'Эквалайзер: музыка',
};

let blockedNotified = false;

function readSettings() {
  const saved = readState().player;
  const stored = saved && typeof saved === 'object' ? { ...saved } : {};
  // «Заполнить» раньше было значением по умолчанию и попадало в состояние при
  // любом сохранении настроек, даже если кадр никто не выбирал. Такие записи
  // возвращаем сайту; явный выбор пользователя помечаем fitChosen, чтобы
  // миграция не срабатывала повторно.
  if (stored.fit === 'cover' && stored.fitChosen !== true) {
    stored.fit = 'auto';
    stored.fitChosen = true;
    writeState({ player: { ...DEFAULTS, ...stored } });
  }
  return { ...DEFAULTS, ...stored };
}

function sync() {
  ctx.player = readSettings();
  ctx.abLoop = { ...abLoop };
}

function save(patch) {
  writeState({ player: { ...readSettings(), ...patch } });
  sync();
}

/** Конфиг страничного скрипта: настройки плеера плюс таймер сна и субтитры. */
function pageConfig() {
  const sleep = ctx.sleepPage || {};
  const captions = ctx.subtitles || {};
  return {
    ...ctx.player,
    sleepEndsAt: Number(sleep.endsAt) || 0,
    sleepStopAtEnd: sleep.stopAtEnd === true,
    sleepVideosLeft:
      sleep.videosLeft === null || sleep.videosLeft === undefined ? null : Number(sleep.videosLeft),
    sleepFade: sleep.fade === true,
    captionEnabled: captions.enabled === true,
    captionSize: Number(captions.size) || 100,
    captionBackground: captions.background !== false,
    captionOutline: captions.outline !== false,
    abLoop: { ...abLoop },
    // В Xvfb нет видеокарты: тестам разрешаем программный WebGL.
    upscaleSoftware: process.env.OCTO_E2E === '1',
    // В PiP кадр всегда вписан: там важна целиком картинка, а не «заполнить».
    fit: ctx.pipActive ? 'contain' : FIT_MODES.includes(ctx.player.fit) ? ctx.player.fit : 'auto',
  };
}

function pageScript(config) {
  return `(() => {
    const next = ${JSON.stringify(config)};

    if (window.__octoPlayer) {
      window.__octoPlayer.update(next);
      return 0;
    }

    const MAX_GAIN = ${MAX_VOLUME};
    // Затухание занимает последние 20 секунд таймера сна.
    const FADE_MS = 20000;
    // После остановки держим паузу недолго: сайт не должен включить следующий ролик.
    const HALT_MS = 2500;
    const EQ = {
      off: [0, 0, 0],
      speech: [-5, 4, -2],
      music: [3, -1, 2],
    };

    let current = next;
    const seen = new WeakSet();
    const playedOnce = new WeakSet();
    const activatedAt = new WeakMap();
    // Видео, которым мы сами выставили object-fit: при возврате к «как на
    // сайте» снимаем только своё, не трогая инлайн-стиль самого сайта.
    const fitted = new WeakSet();
    const graphs = new WeakMap();
    // Последняя громкость, которую выставили мы: по ней отличаем свою запись
    // от того, что сайт вернул сам.
    const appliedVolume = new WeakMap();
    const appliedRate = new WeakMap();
    const volumeGuard = new WeakMap();
    const directBound = new WeakSet();
    const handledEvents = new WeakSet();
    const trackedRefs = [];
    const state = {
      blocked: false,
      graphs: 0,
      ended: 0,
      done: false,
      haltedUntil: 0,
      videosLeft: next.sleepVideosLeft,
      ticker: null,
      // Скорость, выбранная в собственном меню скорости TikTok. Пока приложение
      // само не меняло скорость, она важнее сохранённой по умолчанию.
      userSpeed: null,
      configSpeed: next.speed,
      pickedRate: null,
      pickedAt: 0,
      userVolume: null,
      configVolume: next.volume,
      volumeInteractAt: 0,
      volumeDragging: false,
      pickedVolume: null,
      pickedVolumeAt: 0,
    };

    const isMedia = (node) => node instanceof HTMLMediaElement;
    const isVideo = (node) => node instanceof HTMLVideoElement;

    const SHADOW_CACHE_MS = 30000;
    let shadowHosts = [];
    let shadowScanAt = 0;

    if (typeof Element !== 'undefined' && Element.prototype && !Element.prototype.__octoShadowHooked) {
      const origAttachShadow = Element.prototype.attachShadow;
      if (typeof origAttachShadow === 'function') {
        const trackedSet = new Set();
        window.__octoShadowHosts = trackedSet;
        try {
          Object.defineProperty(Element.prototype, '__octoShadowHooked', {
            value: true,
            configurable: false,
          });
          Element.prototype.attachShadow = function (init) {
            const root = origAttachShadow.call(this, init);
            if (root && init && init.mode === 'open') trackedSet.add(this);
            return root;
          };
        } catch {
          /* прототип заморожен */
        }
      }
    }

    const collectShadowHosts = (root, out) => {
      if (!root || typeof root.querySelectorAll !== 'function') return;
      const nodes = root.querySelectorAll('*');
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        if (node.shadowRoot) {
          out.push(node);
          collectShadowHosts(node.shadowRoot, out);
        }
      }
    };

    const getShadowRoots = () => {
      const tracked = window.__octoShadowHosts;
      if (tracked && tracked.size > 0) {
        const roots = [];
        for (const host of tracked) {
          if (!host || !host.isConnected || !host.shadowRoot) {
            tracked.delete(host);
            continue;
          }
          roots.push(host.shadowRoot);
        }
        if (roots.length > 0) return roots;
      }
      const now = Date.now();
      if (now - shadowScanAt >= SHADOW_CACHE_MS && !document.querySelector('video, audio')) {
        const fresh = [];
        collectShadowHosts(document, fresh);
        shadowHosts = fresh;
        shadowScanAt = now;
      } else if (!shadowScanAt) {
        shadowScanAt = now;
      }
      const roots = [];
      for (let i = shadowHosts.length - 1; i >= 0; i -= 1) {
        const host = shadowHosts[i];
        if (!host || !host.isConnected || !host.shadowRoot) {
          shadowHosts.splice(i, 1);
          continue;
        }
        roots.push(host.shadowRoot);
      }
      return roots;
    };

    const collectFromRoot = (root, list, seenSet, selector) => {
      if (!root || typeof root.querySelectorAll !== 'function') return;
      const found = root.querySelectorAll(selector);
      for (let i = 0; i < found.length; i += 1) {
        const item = found[i];
        if (!seenSet.has(item)) {
          seenSet.add(item);
          list.push(item);
        }
      }
      if (root === document) {
        const roots = getShadowRoots();
        for (let i = 0; i < roots.length; i += 1) {
          collectFromRoot(roots[i], list, seenSet, selector);
        }
      }
    };

    const videos = () => {
      const list = [];
      collectFromRoot(document, list, new Set(), 'video');
      return list;
    };

    const mediaElements = () => {
      const list = [];
      const seenSet = new Set();
      collectFromRoot(document, list, seenSet, 'video, audio');
      for (let i = trackedRefs.length - 1; i >= 0; i -= 1) {
        const ref = trackedRefs[i];
        const item = ref && typeof ref.deref === 'function' ? ref.deref() : ref;
        if (!item) {
          trackedRefs.splice(i, 1);
          continue;
        }
        if (!seenSet.has(item)) {
          seenSet.add(item);
          list.push(item);
        }
      }
      return list;
    };

    const pickActiveVideo = (${require('./media').ACTIVE_VIDEO_FN_SRC});
    const activeVideo = () => pickActiveVideo(videos(), true);
    const onScreenVideo = () => pickActiveVideo(videos(), false);

    // Повышение чёткости: WebGL-апскейл и RCAS поверх видимого на экране видео
    // (см. upscale.js). Если кадры ролика закрыты, возвращаем SVG-резкость.
    const upscaler = ${upscale.pageSource()}(
      onScreenVideo,
      ${upscale.fitRect.toString()},
      ${upscale.rcasSharpness.toString()},
      (video) => applyPicture(video),
    );
    const syncUpscale = () =>
      upscaler.set({
        enabled: current.upscale === true,
        sharpness: current.sharpness,
        allowSoftware: current.upscaleSoftware === true,
      });

    /**
     * MediaElementSource для чужого домена без CORS даёт тишину. Поэтому
     * строим цепочку только там, где браузер не считает медиа «чужим», и
     * только когда источник уже известен (иначе можно заглушить будущий src).
     */
    const allowed = (media) => {
      const source = media.currentSrc || media.getAttribute('src') || '';
      if (!source) return false;
      if (/^(?:blob:|data:|mediastream:)/i.test(source)) return true;
      if (media.crossOrigin) return true;
      try {
        return new URL(source, location.href).origin === location.origin;
      } catch (err) {
        return false;
      }
    };

    let sharedContext = null;
    let stopped = false;
    let resumeHooked = false;

    /** Один AudioContext на страницу: несколько медиа-источников хватает. */
    const audioContext = () => {
      if (sharedContext) return sharedContext;
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return null;
      sharedContext = new Context();
      return sharedContext;
    };

    const ensureRunningContext = () => {
      const context = audioContext();
      if (!context) return null;
      if (context.state === 'suspended') {
        if (!resumeHooked && typeof context.addEventListener === 'function') {
          resumeHooked = true;
          context.addEventListener('statechange', () => {
            if (!stopped && context.state === 'running') {
              mediaElements().forEach((media) => apply(media));
            }
          });
        }
        const resumed = context.resume();
        if (resumed && typeof resumed.then === 'function') {
          resumed
            .then(() => {
              if (!stopped && context.state === 'running') {
                mediaElements().forEach((media) => apply(media));
              }
            })
            .catch(() => {});
        }
        if (context.state === 'suspended') return null;
      }
      return context;
    };

    const buildGraph = (video) => {
      const existing = graphs.get(video);
      if (existing) return existing;
      if (!allowed(video)) return null;

      try {
        const context = ensureRunningContext();
        if (!context) return null;
        const source = context.createMediaElementSource(video);
        const low = context.createBiquadFilter();
        low.type = 'lowshelf';
        low.frequency.value = 140;
        const mid = context.createBiquadFilter();
        mid.type = 'peaking';
        mid.frequency.value = 1800;
        mid.Q.value = 0.9;
        const high = context.createBiquadFilter();
        high.type = 'highshelf';
        high.frequency.value = 5200;
        const splitter = context.createChannelSplitter(2);
        const left = context.createGain();
        const right = context.createGain();
        // Моно — это (L+R)/2, а не громкая сумма двух каналов.
        left.gain.value = 0.5;
        right.gain.value = 0.5;
        const merger = context.createChannelMerger(1);
        const compressor =
          typeof context.createDynamicsCompressor === 'function'
            ? context.createDynamicsCompressor()
            : null;
        if (compressor) {
          compressor.threshold.value = -24;
          compressor.knee.value = 18;
          compressor.ratio.value = 8;
          compressor.attack.value = 0.005;
          compressor.release.value = 0.2;
        }
        const makeup = context.createGain();
        makeup.gain.value = 1;
        const gain = context.createGain();

        source.connect(low);
        low.connect(mid);
        mid.connect(high);

        const entry = {
          context,
          source,
          low,
          mid,
          high,
          splitter,
          left,
          right,
          merger,
          compressor,
          makeup,
          gain,
          mono: null,
          normalize: null,
        };
        graphs.set(video, entry);
        state.graphs += 1;
        return entry;
      } catch (err) {
        return null;
      }
    };

    const route = (entry, mono, normalize) => {
      const useNormalize = Boolean(normalize && entry.compressor);
      if (entry.mono === mono && entry.normalize === useNormalize) return;
      try {
        entry.high.disconnect();
        entry.splitter.disconnect();
        entry.left.disconnect();
        entry.right.disconnect();
        entry.merger.disconnect();
        if (entry.compressor) entry.compressor.disconnect();
        entry.makeup.disconnect();
        entry.gain.disconnect();
      } catch (err) {
        /* узлы уже отключены */
      }

      let tail = entry.high;
      if (mono) {
        entry.high.connect(entry.splitter);
        entry.splitter.connect(entry.left, 0, 0);
        entry.splitter.connect(entry.right, 1, 0);
        entry.left.connect(entry.merger, 0, 0);
        entry.right.connect(entry.merger, 0, 0);
        tail = entry.merger;
      }
      if (useNormalize) {
        tail.connect(entry.compressor);
        entry.compressor.connect(entry.makeup);
        entry.makeup.connect(entry.gain);
        entry.makeup.gain.value = 1.6;
      } else {
        tail.connect(entry.gain);
        entry.makeup.gain.value = 1;
      }
      entry.gain.connect(entry.context.destination);
      entry.mono = mono;
      entry.normalize = useNormalize;
    };

    const applyEq = (entry, preset) => {
      const bands = EQ[preset] || EQ.off;
      entry.low.gain.value = bands[0];
      entry.mid.gain.value = bands[1];
      entry.high.gain.value = bands[2];
    };

    /** Аудиовыход: у Web Audio-цепочки свой выход, у обычного элемента — свой. */
    const applySink = (media, entry) => {
      const sink = typeof current.sinkId === 'string' ? current.sinkId : '';
      const target = entry ? entry.context : media;
      if (!target || typeof target.setSinkId !== 'function') return;
      if (target.__octoSink === undefined && sink === '') {
        target.__octoSink = '';
        return;
      }
      if (target.__octoSink === sink) return;
      target.__octoSink = sink;
      try {
        const result = target.setSinkId(sink);
        if (result && typeof result.catch === 'function') {
          result.catch(() => {
            target.__octoSink = null;
          });
        }
      } catch (err) {
        target.__octoSink = null;
      }
    };

    const fadeFactor = () => {
      const endsAt = Number(current.sleepEndsAt) || 0;
      if (!current.sleepFade || endsAt <= 0) return 1;
      return Math.max(0, Math.min(1, (endsAt - Date.now()) / FADE_MS));
    };

    const sleeping = () => {
      const endsAt = Number(current.sleepEndsAt) || 0;
      const left = current.sleepVideosLeft;
      return endsAt > 0 || Boolean(current.sleepStopAtEnd) || (left !== null && left !== undefined);
    };

    const halt = () => {
      state.done = true;
      state.haltedUntil = Date.now() + HALT_MS;
      window.__octoSleepHaltedUntil = state.haltedUntil;
      mediaElements().forEach((media) => {
        try {
          media.pause();
        } catch (err) {
          /* элемент уже выгружен */
        }
      });
    };

    const unhalt = () => {
      state.done = false;
      state.haltedUntil = 0;
      window.__octoSleepHaltedUntil = 0;
    };

    let applyRevision = 0;
    const lastAppliedMeta = new WeakMap();
    let lastCaptionMeta = '';

    const getAppliedKey = (media) =>
      [
        applyRevision,
        media.currentSrc || media.src || '',
        media.paused ? 1 : 0,
        media.muted ? 1 : 0,
        Math.round(Number(media.volume) * 100),
        Math.round(Number(media.playbackRate) * 100),
        media.loop ? 1 : 0,
        state.haltedUntil > Date.now() ? 1 : 0,
        media.style?.filter || '',
        media.style?.transform || '',
      ].join('|');

    const apply = (media, forceSpeed = false) => {
      if (!forceSpeed && lastAppliedMeta.get(media) === getAppliedKey(media)) return;
      if (!media) return;

      const targetSpeed = Number(current.speed) || 1;
      const customSpeed = Math.abs(targetSpeed - 1) > 0.001;
      const shouldApplySpeed = forceSpeed || (customSpeed && Boolean(current.stickySpeed));
      // При скорости по умолчанию (1×) или с выключенным закреплением не
      // перебиваем встроенное меню скорости TikTok (0.75x–2.0x) и удержание 2×.
      // Пишем скорость только при реальном отличии. Лишняя запись playbackRate
      // перезапускает видео-конвейер: на Linux звук продолжается, а кадры
      // замирают на первой секунде.
      if (shouldApplySpeed && Math.abs(media.playbackRate - targetSpeed) > 0.001) {
        try {
          appliedRate.set(media, targetSpeed);
          media.playbackRate = targetSpeed;
        } catch (err) {
          /* некоторые медиа запрещают смену скорости */
        }
      }

      const raw = Number(current.volume);
      const volume = Math.min(MAX_GAIN, Math.max(0, Number.isFinite(raw) ? raw : 1));
      const needsGraph =
        volume > 1.001 ||
        current.equalizer !== 'off' ||
        Boolean(current.mono) ||
        Boolean(current.normalize);
      if (!needsGraph) state.blocked = false;

      let entry = graphs.get(media) || null;
      if (!entry && needsGraph) entry = buildGraph(media);

      const factor = fadeFactor();
      if (entry) {
        route(entry, Boolean(current.mono), Boolean(current.normalize));
        applyEq(entry, current.equalizer);
        if (state.userVolume !== null && volume <= 1.001) {
          if (Math.abs(entry.gain.gain.value - factor) > 0.001) entry.gain.gain.value = factor;
          if (Math.abs(media.volume - volume) > 0.001) {
            appliedVolume.set(media, volume);
            media.volume = volume;
          }
        } else {
          const target = volume * factor;
          if (Math.abs(entry.gain.gain.value - target) > 0.001) entry.gain.gain.value = target;
          if (Math.abs(media.volume - 1) > 0.001) {
            appliedVolume.set(media, 1);
            media.volume = 1;
          }
        }
        if (entry.context.state === 'suspended') {
          const resumed = entry.context.resume();
          if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
        }
        applySink(media, entry);
      } else {
        const hasSource = Boolean(media.currentSrc || media.getAttribute('src'));
        const suspended = Boolean(sharedContext && sharedContext.state === 'suspended');
        if (needsGraph && hasSource && (!allowed(media) || !suspended)) state.blocked = true;
        const target = Math.min(1, volume) * factor;
        if (Math.abs(media.volume - target) > 0.001) {
          appliedVolume.set(media, target);
          media.volume = target;
        }
        applySink(media, null);
      }

      if (media.loop !== Boolean(current.loop)) media.loop = Boolean(current.loop);
      if (state.haltedUntil > Date.now() && !media.paused) media.pause();
      if (isVideo(media)) applyPicture(media);
      lastAppliedMeta.set(media, getAppliedKey(media));
    };

    // --- Картинка: фильтр и кадрирование -----------------------------------
    // Резкость — свёртка по SVG-фильтру: она подчёркивает контуры уже
    // отрисованного кадра и не требует доступа к пикселям чужого видео.
    // Фильтр живёт в документе один и обновляется при смене ползунка.
    const sharpenFilter = (fraction) => {
      try {
        let svg = document.getElementById('octo-sharpen-svg');
        if (!svg) {
          const ns = 'http://www.w3.org/2000/svg';
          svg = document.createElementNS(ns, 'svg');
          svg.id = 'octo-sharpen-svg';
          svg.setAttribute('width', '0');
          svg.setAttribute('height', '0');
          svg.setAttribute('aria-hidden', 'true');
          svg.style.setProperty('position', 'absolute');
          svg.style.setProperty('width', '0');
          svg.style.setProperty('height', '0');
          svg.style.setProperty('overflow', 'hidden');
          svg.style.setProperty('pointer-events', 'none');

          const defs = document.createElementNS(ns, 'defs');
          const filter = document.createElementNS(ns, 'filter');
          filter.id = 'octo-sharpen';
          filter.setAttribute('color-interpolation-filters', 'sRGB');
          filter.setAttribute('x', '-5%');
          filter.setAttribute('y', '-5%');
          filter.setAttribute('width', '110%');
          filter.setAttribute('height', '110%');

          const convolve = document.createElementNS(ns, 'feConvolveMatrix');
          convolve.setAttribute('order', '3');
          convolve.setAttribute('preserveAlpha', 'true');
          convolve.setAttribute('edgeMode', 'duplicate');
          convolve.setAttribute('divisor', '1');

          filter.appendChild(convolve);
          defs.appendChild(filter);
          svg.appendChild(defs);
          (document.body || document.documentElement).appendChild(svg);
        }

        const convolve = svg.querySelector('feConvolveMatrix');
        if (!convolve) return false;
        // Сумма ядра равна 1, поэтому яркость кадра не меняется.
        const amount = Math.max(0, Math.min(0.5, fraction * 0.5));
        const kernel = [
          0,
          -amount,
          0,
          -amount,
          1 + 4 * amount,
          -amount,
          0,
          -amount,
          0,
        ].join(' ');
        convolve.setAttribute('kernelMatrix', kernel);
        return true;
      } catch (err) {
        return false;
      }
    };

    // Ставим только своё: при настройках по умолчанию ничего не трогаем,
    // чтобы не сбрасывать фильтры сайта.
    const applyPicture = (video) => {
      const brightness = Math.min(150, Math.max(50, Number(current.brightness) || 100));
      const contrast = Math.min(150, Math.max(50, Number(current.contrast) || 100));
      const warmth = Math.min(100, Math.max(0, Number(current.warmth) || 0));
      const sharpness = Math.min(100, Math.max(0, Number(current.sharpness) || 0));
      const parts = [];
      if (brightness !== 100) parts.push('brightness(' + brightness / 100 + ')');
      if (contrast !== 100) parts.push('contrast(' + contrast / 100 + ')');
      if (warmth > 0) {
        parts.push('sepia(' + (warmth / 100) * 0.35 + ')');
        parts.push('saturate(' + (1 + (warmth / 100) * 0.25) + ')');
      }
      if (sharpness > 0 && !upscaler.handles(video) && sharpenFilter(sharpness / 100)) {
        parts.push('url("#octo-sharpen")');
      }
      let srWrap = null;
      const parent = video.parentElement;
      if (parent && parent.children) {
        for (let i = 0; i < parent.children.length; i += 1) {
          const child = parent.children[i];
          if (child !== video && String(child.tagName || '').toUpperCase() === 'TT-VOD-SR-WRAP') {
            srWrap = child;
            break;
          }
        }
      }
      try {
        const value = parts.join(' ');
        if (parts.length) {
          video.style.setProperty('filter', value, 'important');
          if (srWrap) srWrap.style.setProperty('filter', value, 'important');
        } else {
          if (video.style.getPropertyValue('filter')) video.style.removeProperty('filter');
          if (srWrap && srWrap.style.getPropertyValue('filter')) {
            srWrap.style.removeProperty('filter');
          }
        }
      } catch (err) {
        /* инлайн-стиль недоступен */
      }

      try {
        // По умолчанию кадр остаётся таким, каким его показывает сайт:
        // принудительный cover обрезал и «увеличивал» ролики без причины.
        const fit = current.fit === 'contain' || current.fit === 'cover' ? current.fit : '';
        if (fit) {
          fitted.add(video);
          if (video.style.getPropertyValue('object-fit') !== fit) {
            video.style.setProperty('object-fit', fit, 'important');
          }
        } else if (fitted.has(video)) {
          video.style.removeProperty('object-fit');
          fitted.delete(video);
        }
      } catch (err) {
        /* инлайн-стиль недоступен */
      }
    };

    // --- Субтитры ----------------------------------------------------------
    // Сайт сам решает, как называть кнопку и разметку субтитров, поэтому ищем
    // по нескольким признака и жмём только явно выключенную кнопку. Если
    // сигнала нет, оставляем как есть — лучше не гасить включённые субтитры.
    const captionButton = () => {
      const selectors = [
        '[data-e2e="subtitle"]',
        '[data-e2e*="subtitle"]',
        '[data-e2e*="caption"]',
        'button[aria-label*="aption" i]',
        'button[aria-label*="убтитр" i]',
        '[role="button"][aria-label*="aption" i]',
        'button[title*="aption" i]',
      ];
      const visible = (node) => {
        if (!node || node.tagName === 'STYLE') return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const clickable = (node) => {
        if (!node || typeof node.closest !== 'function') return false;
        const target = node.closest('button, [role="button"], a');
        if (!target) return false;
        return visible(target) ? target : false;
      };

      for (const selector of selectors) {
        let list = [];
        try {
          list = [...document.querySelectorAll(selector)];
        } catch (err) {
          continue;
        }
        for (const node of list) {
          const button = clickable(node);
          if (button) return button;
        }
      }
      return null;
    };

    const captionOff = (button) => {
      if (button.getAttribute('aria-pressed') === 'false') return true;
      if (button.getAttribute('aria-pressed') === 'true') return false;
      if (button.getAttribute('data-state') === 'off') return true;
      if (button.getAttribute('data-state') === 'on') return false;
      const classes = typeof button.className === 'string' ? button.className : '';
      if (/(^|\\s)(off|is-off)(\\s|$)/.test(classes)) return true;
      return false;
    };

    let captionsAt = 0;
    const ensureCaptions = () => {
      if (!current.captionEnabled) return;
      const now = Date.now();
      if (now - captionsAt < 2500) return;
      const button = captionButton();
      if (!button || !captionOff(button)) return;
      captionsAt = now;
      try {
        button.click();
      } catch (err) {
        /* кнопка уже исчезла */
      }
    };

    const captionStyles = () => {
      let node = document.getElementById('octo-caption-style');
      if (!current.captionEnabled) {
        if (node) node.remove();
        return;
      }
      if (!node) {
        node = document.createElement('style');
        node.id = 'octo-caption-style';
        (document.head || document.documentElement).appendChild(node);
      }
      const size = Math.min(150, Math.max(75, Number(current.captionSize) || 100));
      const rules = [
        '[data-e2e*="caption"], [data-e2e*="subtitle"], [class*="DivCaption"], [class*="DivSubtitle"], [class*="captions"] {',
        '  font-size: ' + Math.round((16 * size) / 100) + 'px !important;',
      ];
      if (current.captionBackground) {
        rules.push('  background: rgba(0, 0, 0, 0.62) !important;');
        rules.push('  border-radius: 6px !important;');
        rules.push('  padding: 2px 6px !important;');
      }
      if (current.captionOutline) {
        rules.push('  text-shadow: 0 1px 2px #000, 0 0 4px #000 !important;');
      }
      rules.push('}');
      const css = rules.join('\\n');
      if (node.textContent !== css) node.textContent = css;
    };

    const extractVideoTimestamp = (${videoDate.EXTRACT_TIMESTAMP_FN_SRC});

    /** Дата публикации: сначала читаем из карточки или метаданных, затем с документа. */
    const publishDateInfo = (video) => {
      const CLASSIC_CARD_SELECTOR =
        '[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [data-e2e="browse-video"], article, [class*="DivItemContainerV2"], [class*="DivVideoDetailContainer"]';
      const AUTHOR_PROBE_SELECTOR =
        '[data-e2e="cinema-creator-identity"], [data-e2e="video-author-uniqueid"], [data-e2e="browse-username"], [data-e2e="anchoring-description-layer"], [data-e2e="like-icon"], a[href*="/@"]';
      const ACTION_PROBE_SELECTOR =
        '[data-e2e="like-icon"], [data-e2e="comment-icon"], [data-e2e="share-icon"], [data-e2e="cinema-creator-identity"], [data-e2e="video-author-uniqueid"]';
      const selectors = [
        '[data-e2e="browse-video-date"]',
        '[data-e2e*="publish-date"]',
        '[data-e2e*="date"]',
        'time',
      ];
      const readDomDate = (root) => {
        if (!root || !root.querySelectorAll) return '';
        for (const selector of selectors) {
          let list = [];
          try {
            list = [...root.querySelectorAll(selector)];
          } catch (err) {
            continue;
          }
          for (const node of list) {
            if (node.matches && node.matches('.octo-video-date')) continue;
            if (node.closest && node.closest('[data-e2e*="comment"], [class*="Comment"]')) continue;
            const datetime = node.getAttribute ? node.getAttribute('datetime') : '';
            const text = (node.textContent || '').trim();
            if (datetime) return datetime;
            if (text) return text.slice(0, 40);
          }
        }
        return '';
      };

      const findScope = (vid) => {
        if (!vid) return null;
        const classic = vid.closest ? vid.closest(CLASSIC_CARD_SELECTOR) : null;
        if (classic) return classic;
        let cur = vid.parentElement;
        let lastMain = null;
        for (let depth = 0; depth < 20 && cur && cur !== document.documentElement; depth += 1) {
          if (cur.matches && cur.matches('main, [role="main"]')) {
            lastMain = cur;
            if (cur.querySelector && cur.querySelector(AUTHOR_PROBE_SELECTOR)) return cur;
          }
          if (cur.querySelector && cur.querySelector(AUTHOR_PROBE_SELECTOR)) return cur;
          cur = cur.parentElement;
        }
        return lastMain;
      };

      const card = findScope(video);
      const cardDom = card ? readDomDate(card) : '';
      if (cardDom) return { date: cardDom, dateTs: 0 };

      const scope = card || document;
      let ts = extractVideoTimestamp(scope, true, video);
      if (!ts && scope.querySelectorAll) {
        for (const probe of scope.querySelectorAll(ACTION_PROBE_SELECTOR)) {
          ts = extractVideoTimestamp(scope, true, probe);
          if (ts > 0) break;
        }
      }
      if (ts > 0) return { date: '', dateTs: ts };

      return { date: readDomDate(document), dateTs: 0 };
    };

    // --- Диагностика качества ----------------------------------------------
    // Битрейт TikTok пишет в query как bt в кбит/с. Кодек отдельно не отдаёт,
    // зато Chromium честно сообщает, доступен ли системный декодер HEVC.
    const bitrateOf = (video) => {
      try {
        const source = video.currentSrc || video.src || '';
        if (source) {
          const bt = Number(new URL(source, location.href).searchParams.get('bt'));
          if (Number.isFinite(bt) && bt > 0) return bt;
        }
      } catch (err) {
        /* источник может быть blob: или уже выгружен */
      }

      // TikTok часто играет через MSE: у <video> тогда blob:, а настоящий
      // адрес сегмента виден в записях performance. Берём самый свежий.
      try {
        const entries = performance.getEntriesByType('resource');
        for (let index = entries.length - 1; index >= 0; index -= 1) {
          const name = entries[index] && entries[index].name;
          if (!name || name.indexOf('/video/tos/') === -1) continue;
          const bt = Number(new URL(name).searchParams.get('bt'));
          if (Number.isFinite(bt) && bt > 0) return bt;
        }
      } catch (err) {
        /* performance может быть ограничен политикой страницы */
      }
      return 0;
    };

    let hevcSupported = null;
    const hevcAvailable = () => {
      if (hevcSupported !== null) return hevcSupported;
      try {
        const probe = document.createElement('video');
        const type = 'video/mp4; codecs="hvc1.1.6.L93.B0"';
        hevcSupported = Boolean(
          probe.canPlayType(type) ||
            (window.MediaSource && window.MediaSource.isTypeSupported(type)),
        );
      } catch (err) {
        hevcSupported = false;
      }
      return hevcSupported;
    };

    const onEnded = (event) => {
      if (handledEvents.has(event)) return;
      handledEvents.add(event);
      const video = event.target;
      if (!(video instanceof HTMLVideoElement) || video.loop) return;

      state.ended += 1;

      if (current.sleepStopAtEnd) {
        halt();
        return;
      }

      const left = current.sleepVideosLeft;
      if (left === null || left === undefined || !Number.isFinite(Number(left))) return;
      if (Number(left) <= 0) return;

      current.sleepVideosLeft = Number(left) - 1;
      state.videosLeft = current.sleepVideosLeft;
      if (current.sleepVideosLeft <= 0) halt();
    };

    const tick = () => {
      if (!sleeping()) return;
      const endsAt = Number(current.sleepEndsAt) || 0;
      if (endsAt > 0 && Date.now() >= endsAt) {
        halt();
        return;
      }
      mediaElements().forEach((media) => apply(media));
    };

    const syncTicker = () => {
      if (sleeping() && !state.ticker) {
        state.ticker = setInterval(tick, 500);
      } else if (!sleeping() && state.ticker) {
        clearInterval(state.ticker);
        state.ticker = null;
      }
    };

    const resumeAudio = () => {
      if (stopped || !sharedContext || sharedContext.state !== 'suspended') return;
      const resumed = sharedContext.resume();
      if (resumed && typeof resumed.then === 'function') {
        resumed
          .then(() => {
            if (!stopped && sharedContext && sharedContext.state !== 'suspended') {
              mediaElements().forEach((media) => apply(media));
            }
          })
          .catch(() => {});
      }
    };

    const reapplyTimers = new WeakMap();

    const handle = (event) => {
      if (handledEvents.has(event)) return;
      handledEvents.add(event);
      const media = event.target;
      if (!isMedia(media)) return;
      trackMedia(media);

      if (!seen.has(media)) {
        seen.add(media);
        if (current.startMuted && !media.muted) media.muted = true;
      }
      if (event.type === 'play' && !playedOnce.has(media)) {
        playedOnce.add(media);
        activatedAt.set(media, Date.now());
      } else if (!activatedAt.has(media)) {
        activatedAt.set(media, Date.now());
      }

      apply(media);
      if (isVideo(media)) {
        const capKey = [
          current.captionEnabled ? 1 : 0,
          current.captionSize || 100,
          current.captionBackground ? 1 : 0,
          current.captionOutline ? 1 : 0,
        ].join('|');
        if (capKey !== lastCaptionMeta || (current.captionEnabled && !document.getElementById('octo-caption-style'))) {
          lastCaptionMeta = capKey;
          if (current.captionEnabled) {
            ensureCaptions();
            captionStyles();
          } else if (document.getElementById('octo-caption-style')) {
            captionStyles();
          }
        }
      }
      // Сайт иногда выставляет свою скорость и громкость уже после play.
      const prevTimer = reapplyTimers.get(media);
      if (prevTimer) clearTimeout(prevTimer);
      const timer = setTimeout(() => {
        if (reapplyTimers.get(media) === timer) reapplyTimers.delete(media);
      if (media.isConnected) apply(media);
    }, 600);
      reapplyTimers.set(media, timer);
    };

    const reapplyMedia = (event) => {
      if (handledEvents.has(event)) return;
      handledEvents.add(event);
      const media = event.target;
      if (!isMedia(media)) return;
      apply(media);
    };

    const VOLUME_INTERACT_WINDOW_MS = 2500;
    const VOLUME_META_RE =
      /(?:volume|voice[-_]?control|sound[-_]?control|audio[-_]?control|mute|громкост|звук)/i;
    const VOLUME_CONTROL_SELECTOR = [
      '[data-octo-md3-surface="player-volume-slider"]',
      '[data-octo-md3-surface="player-volume-thumb"]',
      '[data-e2e="cinema-playback-panel-volume"]',
      '[data-cinema-playback-panel="volume"]',
      '[data-e2e="cinema-playback-control-volume"]',
      '[data-cinema-playback-control="volume"]',
      '[data-e2e="video-sound"]',
      '[data-e2e="browse-sound"]',
    ].join(', ');

    const eventTargetOf = (event) =>
      (typeof event?.composedPath === 'function' && event.composedPath()[0]) || event?.target;

    const deepActiveElement = () => {
      let cur = document.activeElement;
      for (let depth = 0; depth < 8 && cur && cur.shadowRoot && cur.shadowRoot.activeElement; depth += 1) {
        cur = cur.shadowRoot.activeElement;
      }
      return cur;
    };

    const elementMeta = (node) =>
      [
        typeof node.className === 'string' ? node.className : '',
        node.getAttribute('data-e2e') || '',
        node.getAttribute('data-cinema-playback-panel') || '',
        node.getAttribute('data-cinema-playback-control') || '',
        node.getAttribute('aria-label') || '',
        node.getAttribute('title') || '',
      ].join(' ');

    const isVolumeControlTarget = (target) => {
      if (!(target instanceof Element)) return false;
      if (target.closest('[id^="octo-"]')) return false;
      if (target.closest(VOLUME_CONTROL_SELECTOR)) return true;
      const range = target.closest('input[type="range"]');
      if (range) {
        const rr = range.getBoundingClientRect();
        if (
          VOLUME_META_RE.test(elementMeta(range)) ||
          (range.getAttribute('aria-orientation') || '') === 'vertical' ||
          rr.height > rr.width
        ) {
          return true;
        }
      }
      if (
        target.closest(
          '[data-octo-md3-surface="player-seekbar"], [class*="SeekBar" i], [class*="ProgressBar" i]',
        )
      ) {
        return false;
      }
      const btn = target.closest('button, [role="button"]');
      if (
        btn &&
        !btn.matches('[role="slider"]') &&
        !btn.closest('[role="slider"]') &&
        !btn.querySelector('[role="slider"], input[type="range"]') &&
        !btn.closest(VOLUME_CONTROL_SELECTOR) &&
        !VOLUME_META_RE.test(elementMeta(btn)) &&
        btn.querySelector('svg')
      ) {
        const br = btn.getBoundingClientRect();
        if (br.width <= 52 && br.height <= 52) return false;
      }
      let cur = target;
      for (
        let depth = 0;
        depth < 8 && cur && cur !== document.body && cur !== document.documentElement;
        depth += 1
      ) {
        if (cur.matches('input[type="range"]')) return true;
        if (cur.matches(VOLUME_CONTROL_SELECTOR)) return true;
        if (cur.matches('[role="slider"]')) {
          const r = cur.getBoundingClientRect();
          const orient = cur.getAttribute('aria-orientation') || '';
          if (
            orient === 'vertical' ||
            r.height > r.width ||
            r.width <= 160 ||
            VOLUME_META_RE.test(elementMeta(cur))
          ) {
            return true;
          }
        }
        if (VOLUME_META_RE.test(elementMeta(cur))) {
          return true;
        }
        if (
          !cur.matches('a, button, video') &&
          !cur.closest(
            '[data-octo-md3-surface="sidenav"], [data-octo-md3-surface="drawer"], [role="menu"], [role="listbox"], [role="dialog"], nav',
          )
        ) {
          if (cur.querySelector('input[type="range"]')) return true;
          const r = cur.getBoundingClientRect();
          if (
            r.width >= 10 &&
            r.width <= 80 &&
            r.height >= 48 &&
            r.height <= 260 &&
            r.height > r.width * 1.4
          ) {
            const pos = getComputedStyle(cur).position;
            if (
              cur.closest(
                '[data-octo-md3-surface="player-controls"], [data-e2e="anchoring-playback-chrome"], [class*="Player" i], [class*="Control" i], [class*="VideoWrapper" i], [data-e2e="feed-video"]',
              ) ||
              pos === 'absolute' ||
              pos === 'fixed'
            ) {
              return true;
            }
          }
        }
        cur =
          cur.parentElement ||
          (typeof cur.getRootNode === 'function' ? cur.getRootNode().host || null : null);
      }
      return false;
    };

    const recordVolumePick = (target) => {
      if (!(target instanceof Element)) return;
      const range = target.matches('input[type="range"]')
        ? target
        : target.closest('input[type="range"]');
      if (range) {
        const min = range.min === '' ? 0 : Number(range.min);
        const max = range.max === '' ? 100 : Number(range.max);
        const raw = Number(range.value);
        if (Number.isFinite(min) && Number.isFinite(max) && Number.isFinite(raw) && max > min) {
          const norm = max > 1.5 ? (raw - min) / (max - min) : raw;
          state.pickedVolume = Math.max(0, Math.min(1, norm));
          state.pickedVolumeAt = Date.now();
          return;
        }
      }
      const slider = target.matches('[role="slider"]')
        ? target
        : target.closest('[role="slider"]');
      if (slider) {
        const raw = Number(slider.getAttribute('aria-valuenow'));
        const min = Number(slider.getAttribute('aria-valuemin') || 0);
        const max = Number(slider.getAttribute('aria-valuemax') || 1);
        if (Number.isFinite(raw) && max > min) {
          const norm = max > 1.5 ? (raw - min) / (max - min) : raw;
          state.pickedVolume = Math.max(0, Math.min(1, norm));
          state.pickedVolumeAt = Date.now();
        }
      }
    };

    const onVolumePointerDown = (event) => {
      const target = eventTargetOf(event);
      if (event.isTrusted && isVolumeControlTarget(target)) {
        state.volumeInteractAt = Date.now();
        state.volumeDragging = true;
      }
    };

    const onVolumePointerMove = (event) => {
      if (!state.volumeDragging) return;
      if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
        state.volumeDragging = false;
        state.volumeInteractAt = Date.now();
      } else if (event.isTrusted) {
        state.volumeInteractAt = Date.now();
      }
    };

    const onVolumePointerEnd = (event) => {
      if (!state.volumeDragging) return;
      state.volumeDragging = false;
      state.volumeInteractAt = Date.now();
      recordVolumePick(eventTargetOf(event));
    };

    const onVolumeInteract = (event) => {
      const target = eventTargetOf(event);
      if (event.isTrusted && isVolumeControlTarget(target)) {
        state.volumeInteractAt = Date.now();
        recordVolumePick(target);
      }
    };

    const onVolumeKeyDown = (event) => {
      const target = eventTargetOf(event) || deepActiveElement();
      const active = isVolumeControlTarget(target) ? target : deepActiveElement();
      if (
        event.isTrusted &&
        /^(?:ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown)$/.test(event.key) &&
        isVolumeControlTarget(active)
      ) {
        state.volumeInteractAt = Date.now();
      }
    };

    /**
     * TikTok возвращает свою громкость у нового ролика уже после play — обычно
     * когда снимает mute с автозапуска. Свою запись отличаем по appliedVolume,
     * поэтому «записали → volumechange → записали» не зацикливается.
     * Если громкость изменил сам пользователь ползунком на сайте, принимаем её.
     */
    const handleVolume = (event) => {
      if (handledEvents.has(event)) return;
      handledEvents.add(event);
      const media = event.target;
      if (!isMedia(media)) return;
      const own = appliedVolume.get(media);
      if (own !== undefined && Math.abs(media.volume - own) <= 0.001) return;
      const now = Date.now();
      const mediaBase = activatedAt.get(media) || 0;
      const pickedMatch =
        state.pickedVolume !== null &&
        state.pickedVolumeAt >= mediaBase &&
        now - state.pickedVolumeAt < 3000 &&
        Math.abs(media.volume - state.pickedVolume) <= 0.025;
      const recentInteract =
        state.volumeInteractAt >= mediaBase && now - state.volumeInteractAt < VOLUME_INTERACT_WINDOW_MS;
      const userDriven = state.volumeDragging || recentInteract || pickedMatch;
      if (userDriven) {
        const nextVol = Math.max(0, Math.min(1, Number(media.volume)));
        if (Number.isFinite(nextVol)) {
          state.userVolume = nextVol;
          current = { ...current, volume: nextVol };
          appliedVolume.set(media, nextVol);
          volumeGuard.delete(media);
          const entry = graphs.get(media);
          if (entry) {
            const targetGain = fadeFactor();
            if (Math.abs(entry.gain.gain.value - targetGain) > 0.001) {
              entry.gain.gain.value = targetGain;
            }
          }
          mediaElements().forEach((other) => {
            if (other !== media) apply(other);
          });
          return;
        }
      }
      let guard = volumeGuard.get(media);
      if (!guard || now - guard.at > 250) {
        guard = { at: now, count: 0, timer: null };
        volumeGuard.set(media, guard);
      }
      guard.count += 1;
      if (guard.count > 10) {
        if (!guard.timer) {
          guard.timer = setTimeout(() => {
            guard.timer = null;
            guard.count = 0;
            apply(media);
          }, 30);
        }
        return;
      }
      apply(media);
    };

    /**
     * Клик пользователя по пункту меню скорости на сайте («0.75x», «1.25x»…).
     * Только по реальному (isTrusted) клику: сброс скорости самим сайтом при
     * смене ролика не должен приниматься за выбор пользователя.
     */
    const RATE_LABEL = /^(\\d+(?:[.,]\\d+)?)\\s*[x×]$/i;
    const handlePick = (event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      let node = event.target;
      for (let depth = 0; node && depth < 3; depth += 1) {
        const match = RATE_LABEL.exec((node.textContent || '').trim());
        if (match) {
          const rate = Number(match[1].replace(',', '.'));
          if (rate > 0) {
            state.pickedRate = rate;
            state.pickedAt = Date.now();
          }
          return;
        }
        node = node.parentElement;
      }
    };

    const handleRate = (event) => {
      if (handledEvents.has(event)) return;
      handledEvents.add(event);
      const media = event.target;
      if (!isMedia(media)) return;
      const own = appliedRate.get(media);
      if (own !== undefined && Math.abs(media.playbackRate - own) <= 0.001) return;
      // Пользователь выбрал скорость в меню сайта: принимаем её, а не возвращаем
      // сохранённую. Раньше «липкая скорость» сразу перезаписывала выбор, и
      // выбрать 0.75x/1.25x/1.5x в меню TikTok было невозможно.
      if (
        isVideo(media) &&
        state.pickedRate !== null &&
        Date.now() - state.pickedAt < 3000 &&
        Math.abs(media.playbackRate - state.pickedRate) <= 0.01
      ) {
        state.userSpeed = media.playbackRate;
        current = { ...current, speed: media.playbackRate };
        appliedRate.set(media, media.playbackRate);
        state.pickedRate = null;
        return;
      }
      const targetSpeed = Number(current.speed) || 1;
      if (!current.stickySpeed || Math.abs(targetSpeed - 1) <= 0.001) return;
      if (Math.abs(media.playbackRate - targetSpeed) > 0.001) apply(media);
    };

    const onTimeUpdate = (event) => {
      const ab = current.abLoop;
      if (!ab || !ab.enabled || ab.a === null || ab.b === null || !(ab.b > ab.a)) return;
      const video = event.target;
      if (!(video instanceof HTMLVideoElement) || video !== activeVideo()) return;
      const now = Number(video.currentTime) || 0;
      if (now >= ab.b || now < ab.a - 0.15) {
        try {
          video.currentTime = ab.a;
        } catch {
          /* перемотка недоступна */
        }
      }
    };

    const bindDirect = (media) => {
      if (directBound.has(media)) return;
      directBound.add(media);
      media.addEventListener('play', handle);
      media.addEventListener('playing', reapplyMedia);
      media.addEventListener('loadedmetadata', handle);
      media.addEventListener('loadeddata', reapplyMedia);
      media.addEventListener('canplay', reapplyMedia);
      media.addEventListener('volumechange', handleVolume);
      media.addEventListener('ratechange', handleRate);
      media.addEventListener('ended', onEnded);
    };

    const unbindDirect = (media) => {
      if (!directBound.has(media)) return;
      directBound.delete(media);
      media.removeEventListener('play', handle);
      media.removeEventListener('playing', reapplyMedia);
      media.removeEventListener('loadedmetadata', handle);
      media.removeEventListener('loadeddata', reapplyMedia);
      media.removeEventListener('canplay', reapplyMedia);
      media.removeEventListener('volumechange', handleVolume);
      media.removeEventListener('ratechange', handleRate);
      media.removeEventListener('ended', onEnded);
    };

    function trackMedia(media) {
      if (!isMedia(media)) return;
      const root = typeof media.getRootNode === 'function' ? media.getRootNode() : null;
      if (!media.isConnected || (root && root !== document)) {
        if (!directBound.has(media)) {
          bindDirect(media);
          trackedRefs.push(typeof WeakRef === 'function' ? new WeakRef(media) : media);
        }
      }
    }

    const origPlay =
      typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.prototype.play : null;
    if (typeof origPlay === 'function') {
      HTMLMediaElement.prototype.play = function () {
        try {
          if (isMedia(this)) {
            trackMedia(this);
            if (!seen.has(this)) {
              seen.add(this);
              if (current.startMuted && !this.muted) this.muted = true;
            }
            if (!playedOnce.has(this)) {
              playedOnce.add(this);
              activatedAt.set(this, Date.now());
            }
            apply(this);
          }
        } catch {
          /* не мешаем запуску воспроизведения */
        }
        return origPlay.apply(this, arguments);
      };
    }

    document.addEventListener('play', handle, true);
    document.addEventListener('playing', reapplyMedia, true);
    document.addEventListener('loadedmetadata', handle, true);
    document.addEventListener('loadeddata', reapplyMedia, true);
    document.addEventListener('canplay', reapplyMedia, true);
    document.addEventListener('volumechange', handleVolume, true);
    document.addEventListener('ratechange', handleRate, true);
    document.addEventListener('pointerdown', handlePick, { capture: true, passive: true });
    document.addEventListener('click', handlePick, { capture: true, passive: true });
    document.addEventListener('pointerdown', onVolumePointerDown, { capture: true, passive: true });
    document.addEventListener('mousedown', onVolumePointerDown, { capture: true, passive: true });
    document.addEventListener('click', onVolumeInteract, { capture: true, passive: true });
    document.addEventListener('input', onVolumeInteract, { capture: true, passive: true });
    document.addEventListener('change', onVolumeInteract, { capture: true, passive: true });
    document.addEventListener('wheel', onVolumeInteract, { capture: true, passive: true });
    document.addEventListener('keydown', onVolumeKeyDown, true);
    window.addEventListener('pointermove', onVolumePointerMove, { capture: true, passive: true });
    window.addEventListener('mousemove', onVolumePointerMove, { capture: true, passive: true });
    window.addEventListener('pointerup', onVolumePointerEnd, { capture: true, passive: true });
    window.addEventListener('mouseup', onVolumePointerEnd, { capture: true, passive: true });
    window.addEventListener('pointercancel', onVolumePointerEnd, { capture: true, passive: true });
    window.addEventListener('blur', onVolumePointerEnd);
    document.addEventListener('timeupdate', onTimeUpdate, { capture: true, passive: true });
    document.addEventListener('ended', onEnded, { capture: true, passive: true });
    document.addEventListener('pointerdown', resumeAudio, { capture: true, passive: true });
    document.addEventListener('keydown', resumeAudio, true);

    window.__octoPlayer = {
      halt,
      unhalt,
      isSleepingAtStop() {
        return Boolean(current.sleepStopAtEnd) || state.done || state.haltedUntil > Date.now();
      },
      update(configuration) {
        applyRevision += 1;
        const prevSpeed = Number(current.speed) || 1;
        const beforeEnds = Number(current.sleepEndsAt) || 0;
        const beforeLeft = current.sleepVideosLeft;
        const beforeStop = Boolean(current.sleepStopAtEnd);
        current = { ...current, ...configuration };
        delete current.forceSpeed;
        // Любое обновление настроек (громкость, эквалайзер…) присылает и скорость.
        // Выбор из меню сайта сохраняем, пока приложение не задало новую скорость.
        if (
          configuration.speed !== undefined &&
          Math.abs(Number(configuration.speed) - Number(state.configSpeed)) > 0.001
        ) {
          state.userSpeed = null;
        } else if (state.userSpeed !== null) {
          current.speed = state.userSpeed;
        }
        if (configuration.speed !== undefined) {
          state.configSpeed = configuration.speed;
        }
        if (
          configuration.forceVolume ||
          (configuration.volume !== undefined &&
            Math.abs(Number(configuration.volume) - Number(state.configVolume)) > 0.001)
        ) {
          state.userVolume = null;
          state.pickedVolume = null;
          state.pickedVolumeAt = 0;
        } else if (state.userVolume !== null) {
          current.volume = state.userVolume;
        }
        if (configuration.volume !== undefined) {
          state.configVolume = configuration.volume;
        }
        delete current.forceVolume;
        const nextSpeed = Number(current.speed) || 1;
        const forceSpeed =
          Boolean(configuration.forceSpeed) || Math.abs(nextSpeed - prevSpeed) > 0.001;

        const hasTimer =
          (Number(current.sleepEndsAt) || 0) > 0 ||
          Boolean(current.sleepStopAtEnd) ||
          (current.sleepVideosLeft !== null && current.sleepVideosLeft !== undefined);
        if (
          !configuration.preserveHalt &&
          hasTimer &&
          ((Number(current.sleepEndsAt) || 0) !== beforeEnds ||
            current.sleepVideosLeft !== beforeLeft ||
            Boolean(current.sleepStopAtEnd) !== beforeStop)
        ) {
          state.done = false;
          state.haltedUntil = 0;
          window.__octoSleepHaltedUntil = 0;
        }
        delete current.preserveHalt;
        state.videosLeft = current.sleepVideosLeft;
        syncUpscale();

        mediaElements().forEach((media) => {
          trackMedia(media);
          const isNew = !seen.has(media);
          seen.add(media);
          if (isNew && current.startMuted && !media.muted) media.muted = true;
          apply(media, forceSpeed);
        });
        upscaler.refresh();
        syncTicker();
        captionStyles();
        ensureCaptions();
      },
      stop() {
        stopped = true;
        clearInterval(state.ticker);
        state.ticker = null;
        if (typeof origPlay === 'function' && typeof HTMLMediaElement !== 'undefined') {
          HTMLMediaElement.prototype.play = origPlay;
        }
        document.removeEventListener('play', handle, true);
        document.removeEventListener('playing', reapplyMedia, true);
        document.removeEventListener('loadedmetadata', handle, true);
        document.removeEventListener('loadeddata', reapplyMedia, true);
        document.removeEventListener('canplay', reapplyMedia, true);
        document.removeEventListener('volumechange', handleVolume, true);
        document.removeEventListener('ratechange', handleRate, true);
        document.removeEventListener('pointerdown', handlePick, true);
        document.removeEventListener('click', handlePick, true);
        document.removeEventListener('pointerdown', onVolumePointerDown, true);
        document.removeEventListener('mousedown', onVolumePointerDown, true);
        document.removeEventListener('click', onVolumeInteract, true);
        document.removeEventListener('input', onVolumeInteract, true);
        document.removeEventListener('change', onVolumeInteract, true);
        document.removeEventListener('wheel', onVolumeInteract, true);
        document.removeEventListener('keydown', onVolumeKeyDown, true);
        window.removeEventListener('pointermove', onVolumePointerMove, true);
        window.removeEventListener('mousemove', onVolumePointerMove, true);
        window.removeEventListener('pointerup', onVolumePointerEnd, true);
        window.removeEventListener('mouseup', onVolumePointerEnd, true);
        window.removeEventListener('pointercancel', onVolumePointerEnd, true);
        window.removeEventListener('blur', onVolumePointerEnd);
        document.removeEventListener('timeupdate', onTimeUpdate, true);
        document.removeEventListener('ended', onEnded, true);
        document.removeEventListener('pointerdown', resumeAudio, true);
        document.removeEventListener('keydown', resumeAudio, true);
        mediaElements().forEach((media) => {
          unbindDirect(media);
          media.playbackRate = 1;
          media.loop = false;
        });
        trackedRefs.length = 0;
        upscaler.stop();
        delete window.__octoPlayer;
      },
      nudge(seconds) {
        const video = activeVideo();
        if (!video) return false;
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        const target = Math.max(0, (Number(video.currentTime) || 0) + (Number(seconds) || 0));
        try {
          video.currentTime = duration > 0 ? Math.min(duration, target) : target;
        } catch (err) {
          return false;
        }
        return true;
      },
      stepFrame(direction) {
        const video = activeVideo();
        if (!video) return false;
        const dir = Number(direction) < 0 ? -1 : 1;
        try {
          if (!video.paused) video.pause();
          const duration = Number.isFinite(video.duration) ? video.duration : 0;
          const step = 1 / 30;
          const target = Math.max(0, (Number(video.currentTime) || 0) + dir * step);
          video.currentTime = duration > 0 ? Math.min(duration, target) : target;
        } catch (err) {
          return false;
        }
        return true;
      },
      seekPercent(fraction) {
        const video = activeVideo();
        if (!video) return false;
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        if (!(duration > 0)) return false;
        const value = Math.max(0, Math.min(1, Number(fraction) || 0));
        try {
          video.currentTime = duration * value;
        } catch (err) {
          return false;
        }
        return true;
      },
      seekTo(seconds) {
        const video = activeVideo();
        if (!video) return false;
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        if (video.readyState === 0 && !(duration > 0)) return false;
        const target = Math.max(0, Number(seconds) || 0);
        try {
          video.currentTime = duration > 0 ? Math.min(duration, target) : target;
        } catch (err) {
          return false;
        }
        return true;
      },
      halt() {
        halt();
        return true;
      },
      position() {
        const video = activeVideo();
        return video ? Number(video.currentTime) || 0 : 0;
      },
      status() {
        const video = activeVideo();
        const dateInfo = publishDateInfo(video);
        return {
          blocked: Boolean(state.blocked),
          graphs: state.graphs,
          done: Boolean(state.done),
          ended: state.ended,
          videosLeft: state.videosLeft,
          time: video ? Number(video.currentTime) || 0 : 0,
          duration: video && Number.isFinite(video.duration) ? video.duration : 0,
          volume: video ? video.volume : 0,
          date: dateInfo.date,
          dateTs: dateInfo.dateTs,
          width: video ? Number(video.videoWidth) || 0 : 0,
          height: video ? Number(video.videoHeight) || 0 : 0,
          bitrate: video ? bitrateOf(video) : 0,
          hevc: hevcAvailable(),
          upscale: upscaler.status(),
          upscaleMetrics: upscaler.metrics(),
        };
      },
    };

    const initForceSpeed = Boolean(current.forceSpeed);
    delete current.forceSpeed;
    delete current.forceVolume;
    delete current.preserveHalt;
    syncUpscale();
    mediaElements().forEach((media) => {
      trackMedia(media);
      seen.add(media);
      if (current.startMuted) media.muted = true;
      apply(media, initForceSpeed);
    });
    syncTicker();
    return 1;
  })()`;
}

function contents() {
  const wc = ctx.view?.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

function chatContents() {
  const wc = ctx.chatView?.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

function chatPageConfig({ forceSpeed = false, forceVolume = false } = {}) {
  return {
    ...pageConfig(),
    ...(forceSpeed ? { forceSpeed: true } : {}),
    ...(forceVolume ? { forceVolume: true } : {}),
    sleepEndsAt: 0,
    sleepStopAtEnd: false,
    sleepVideosLeft: null,
    sleepFade: false,
    captionEnabled: false,
    abLoop: { a: null, b: null, enabled: false },
  };
}

function applyFrames(wc, config, { userGesture = false } = {}) {
  if (!wc || wc.isDestroyed()) return;
  const updateScript = `(() => { if (!window.__octoPlayer) return false; window.__octoPlayer.update(${JSON.stringify(config)}); return true; })()`;
  let cachedScript = null;
  const fullScript = () => {
    if (cachedScript === null) cachedScript = pageScript(config);
    return cachedScript;
  };

  const mainTarget = wc.mainFrame || wc;
  try {
    mainTarget
      .executeJavaScript(updateScript, Boolean(userGesture))
      .then((ok) => {
        if (!ok && !wc.isDestroyed()) return evalInPage(wc, [fullScript()], { userGesture });
        return null;
      })
      .catch(() => {
        if (!wc.isDestroyed()) evalInPage(wc, [fullScript()], { userGesture }).catch(() => {});
      });
  } catch {
    evalInPage(wc, [fullScript()], { userGesture });
  }

  let frames = [];
  try {
    frames = wc.mainFrame?.framesInSubtree || [];
  } catch {
    frames = [];
  }
  for (const frame of frames) {
    if (!frame || frame === wc.mainFrame) continue;
    const url = frame.url || '';
    // В чужие фреймы (капча, платёжные виджеты) не лезем.
    if (!url.startsWith('about:') && !isTikTokUrl(url)) continue;
    try {
      frame
        .executeJavaScript(updateScript, Boolean(userGesture))
        .then((ok) => {
          if (!ok && !frame.isDestroyed?.()) {
            return frame.executeJavaScript(fullScript(), Boolean(userGesture));
          }
          return null;
        })
        .catch(() => {});
    } catch {
      /* фрейм уже ушёл */
    }
  }
}

function applyChat({ userGesture = false, forceSpeed = false, forceVolume = false } = {}) {
  const chatWc = chatContents();
  if (!chatWc) return;
  applyFrames(chatWc, chatPageConfig({ forceSpeed, forceVolume }), { userGesture });
}

function applyToContents(
  wc,
  { userGesture = false, forceSpeed = false, forceVolume = false } = {},
) {
  if (!wc || wc.isDestroyed()) return;
  applyFrames(wc, chatPageConfig({ forceSpeed, forceVolume }), { userGesture });
}

function apply({
  userGesture = false,
  forceSpeed = false,
  forceVolume = false,
  preserveHalt = false,
} = {}) {
  const wc = contents();
  if (wc) {
    const config = {
      ...pageConfig(),
      ...(forceSpeed ? { forceSpeed: true } : {}),
      ...(forceVolume ? { forceVolume: true } : {}),
      ...(preserveHalt ? { preserveHalt: true } : {}),
    };
    applyFrames(wc, config, { userGesture });
  }
  if (ctx.chatOpen) applyChat({ userGesture, forceSpeed, forceVolume });
  try {
    for (const tabWc of require('./tabs').allWebContents()) {
      applyToContents(tabWc, { userGesture, forceSpeed, forceVolume });
    }
  } catch {
    /* вкладки ещё не инициализированы */
  }
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => {
      setTimeout(() => resolve(null), ms);
    }),
  ]);
}

function setSpeed(value) {
  const raw = Number(value) || 1;
  const speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(raw * 4) / 4));
  save({ speed });
  logger.info('player', 'setSpeed', { speed });
  apply({ forceSpeed: true });
  pushState();
  try {
    require('./plugins').onPlaybackChange();
  } catch {
    /* плагины ещё не загружены */
  }
}

/**
 * Громкость 0…2: сайт не даёт своего ползунка, поэтому задаём её у каждого
 * <video> и <audio>, а выше 100 % — усилением в Web Audio-цепочке.
 */
function setVolume(value) {
  const volume = Math.min(MAX_VOLUME, Math.max(0, Number(value) || 0));
  const rounded = Math.round(volume * 100) / 100;
  save({ volume: rounded });
  logger.throttled('player-volume', 800, 'INFO', 'player', 'setVolume', { volume: rounded });
  apply({ userGesture: true, forceVolume: true });
  pushState();
  try {
    require('./plugins').onPlaybackChange();
  } catch {
    /* плагины ещё не загружены */
  }
  if (volume > 1.001) probeBlocked();
}

function setEqualizer(value) {
  const name = EQUALIZERS.includes(value) ? value : 'off';
  save({ equalizer: name });
  logger.info('player', 'setEqualizer', { equalizer: name });
  apply({ userGesture: true });
  pushState();
  toast(EQ_LABELS[name]);
  if (name !== 'off') probeBlocked();
}

/** Картинка: яркость, контраст, тёплый оттенок и резкость. */
function setPicture(patch) {
  if (!patch || typeof patch !== 'object') return;
  const next = { ...readSettings() };

  if ('brightness' in patch) {
    next.brightness = Math.min(150, Math.max(50, Math.round(Number(patch.brightness) || 100)));
  }
  if ('contrast' in patch) {
    next.contrast = Math.min(150, Math.max(50, Math.round(Number(patch.contrast) || 100)));
  }
  if ('warmth' in patch) {
    next.warmth = Math.min(100, Math.max(0, Math.round(Number(patch.warmth) || 0)));
  }
  if ('sharpness' in patch) {
    next.sharpness = Math.min(100, Math.max(0, Math.round(Number(patch.sharpness) || 0)));
  }

  writeState({ player: next });
  sync();
  apply();
  pushState();
}

/** «Как на сайте», «вписать» или «заполнить окно». */
function setFit(value) {
  const fit = FIT_MODES.includes(value) ? value : 'auto';
  save({ fit, fitChosen: true });
  apply();
  pushState();
}

/**
 * Быстрый пресет: чуть больше контраста и заметная резкость. Разрешение
 * ролика это не поднимает, но размытый 540p-поток TikTok выглядит чётче.
 */
function enhancePicture() {
  save({ sharpness: 45, contrast: 108 });
  apply();
  pushState();
  toast('Картинка стала чётче');
}

function resetPicture() {
  save({
    brightness: 100,
    contrast: 100,
    warmth: 0,
    sharpness: 0,
    fit: 'auto',
    fitChosen: true,
    upscale: false,
  });
  ctx.upscaleStatus = 'off';
  apply();
  pushState();
  toast('Картинка сброшена');
}

let panelTimer = null;

/**
 * Пока панель открыта, обновляем дату публикации: она меняется при
 * пролистывании ленты, а своих событий сайт не присылает.
 */
function watchPanel(active) {
  if (!active) {
    if (panelTimer) clearInterval(panelTimer);
    panelTimer = null;
    return;
  }
  if (panelTimer) return;

  const refresh = async () => {
    const wc = contents();
    if (!wc || wc.isLoading()) return;
    const info = await status();
    if (!info) return;
    let changed = false;

    const rawDate = typeof info.date === 'string' ? info.date : '';
    const dateTs = Number(info.dateTs) || 0;
    const date =
      rawDate || (dateTs > 0 ? videoDate.formatFullDate(dateTs, i18n.currentLanguage()) : '');
    if (date !== ctx.videoDate) {
      ctx.videoDate = date;
      logger.throttled('player-video-date', 15000, 'DEBUG', 'player', 'videoDate', {
        hasDomDate: Boolean(rawDate),
        hasTs: dateTs > 0,
      });
      changed = true;
    }

    // Панель показывает, что реально играет: разрешение, битрейт и доступен
    // ли системный HEVC. Это помогает проверить аппаратное декодирование.
    const quality = {
      width: Number(info.width) || 0,
      height: Number(info.height) || 0,
      bitrate: Number(info.bitrate) || 0,
      hevc: info.hevc === true,
    };
    const previous = ctx.videoQuality || {};
    if (
      quality.width !== previous.width ||
      quality.height !== previous.height ||
      quality.bitrate !== previous.bitrate ||
      quality.hevc !== previous.hevc
    ) {
      ctx.videoQuality = quality;
      changed = true;
    }

    const upscaleStatus = ctx.player.upscale
      ? typeof info.upscale === 'string'
        ? info.upscale
        : 'idle'
      : 'off';
    if (upscaleStatus !== ctx.upscaleStatus) {
      logger.info('player', 'upscaleStatus', {
        from: ctx.upscaleStatus,
        to: upscaleStatus,
        ...(info.upscaleMetrics || {}),
      });
      ctx.upscaleStatus = upscaleStatus;
      changed = true;
    }

    if (changed) pushState();
  };

  // Не ждём первого тика: при открытии панели значения должны быть сразу.
  refresh();
  panelTimer = setInterval(refresh, 2000);
  if (typeof panelTimer.unref === 'function') panelTimer.unref();
}

function setSink(value) {
  const sinkId = typeof value === 'string' ? value : '';
  save({ sinkId });
  logger.info('player', 'setSink', { custom: Boolean(sinkId) });
  apply({ userGesture: true });
  pushState();
  toast(sinkId ? 'Звук выведен на выбранное устройство' : 'Звук идёт на устройство системы');
}

const DEVICES_SCRIPT = `(async () => {
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((device) => device.kind === 'audiooutput')
      .map((device) => ({ id: device.deviceId, label: device.label || '' }));
  } catch (err) {
    return [];
  }
})()`;

/** Список аудиовыходов нужен и панели, и палитре команд. */
async function refreshDevices() {
  const wc = contents();
  if (!wc) return [];
  let devices = [];
  try {
    const result = await withTimeout(wc.executeJavaScript(DEVICES_SCRIPT, false), 2000);
    if (Array.isArray(result)) {
      devices = result
        .filter((item) => item && typeof item.id === 'string')
        .map((item) => ({ id: item.id, label: String(item.label || '') }));
    }
  } catch {
    devices = [];
  }
  ctx.audioDevices = devices;
  pushState();
  return devices;
}

async function position() {
  const wc = contents();
  if (!wc) return null;
  try {
    const time = await withTimeout(
      wc.executeJavaScript(
        `(() => (window.__octoPlayer && window.__octoPlayer.position ? window.__octoPlayer.position() : null))()`,
        false,
      ),
      1200,
    );
    return typeof time === 'number' && Number.isFinite(time) ? time : null;
  } catch {
    return null;
  }
}

async function status() {
  const wc = contents();
  if (!wc) return null;
  try {
    const info = await withTimeout(
      wc.executeJavaScript(
        `(() => (window.__octoPlayer && window.__octoPlayer.status ? window.__octoPlayer.status() : null))()`,
        false,
      ),
      1500,
    );
    return info && typeof info === 'object' ? info : null;
  } catch {
    return null;
  }
}

/** Перемотка клавиатурной лентой: ±секунды, кадры и доля ролика. */
function nudge(seconds) {
  const wc = contents();
  if (!wc) return;
  const step = Number(seconds) || 0;
  evalInPage(wc, [`window.__octoPlayer && window.__octoPlayer.nudge(${step})`]);
}

function stepFrame(direction) {
  const wc = contents();
  if (!wc) return;
  const dir = Number(direction) < 0 ? -1 : 1;
  evalInPage(wc, [`window.__octoPlayer && window.__octoPlayer.stepFrame(${dir})`]);
}

function formatSec(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = String(s % 60).padStart(2, '0');
  return `${m}:${rem}`;
}

async function setAbPoint(which) {
  const info = await status();
  if (!info || !(info.duration > 0)) {
    toast('Откройте видео для настройки цикла A–B');
    return false;
  }
  const time = Math.max(0, Math.round((Number(info.time) || 0) * 10) / 10);
  if (which === 'a') {
    abLoop.a = time;
    if (abLoop.b !== null && abLoop.b <= abLoop.a) abLoop.b = null;
  } else if (which === 'b') {
    if (abLoop.a !== null && time <= abLoop.a) {
      abLoop.b = abLoop.a;
      abLoop.a = time;
    } else {
      abLoop.b = time;
    }
  }
  abLoop.enabled = abLoop.a !== null && abLoop.b !== null && abLoop.b > abLoop.a;
  ctx.abLoop = { ...abLoop };
  apply();
  pushState();
  if (abLoop.enabled) {
    toast(`Цикл A–B: ${formatSec(abLoop.a)} – ${formatSec(abLoop.b)}`);
  } else {
    toast(which === 'a' ? `Точка A: ${formatSec(abLoop.a)}` : `Точка B: ${formatSec(abLoop.b)}`);
  }
  return true;
}

function clearAbLoop({ silent = false } = {}) {
  if (abLoop.a === null && abLoop.b === null && !abLoop.enabled) return;
  abLoop = { a: null, b: null, enabled: false };
  ctx.abLoop = { ...abLoop };
  apply();
  pushState();
  if (!silent) toast('Цикл A–B сброшен');
}

function seekPercent(fraction) {
  const wc = contents();
  if (!wc) return;
  const value = Math.min(1, Math.max(0, Number(fraction) || 0));
  evalInPage(wc, [`window.__octoPlayer && window.__octoPlayer.seekPercent(${value})`]);
}

/** Вернуться на секунду сохранённого ролика в конкретном webContents. */
function seekToSeconds(targetWc, seconds) {
  const target = Math.max(0, Math.round(Number(seconds) || 0));
  if (!target || !targetWc || targetWc.isDestroyed()) return;
  const startUrl = targetWc.getURL();
  let attempt = 0;
  const trySeek = async () => {
    attempt += 1;
    if (!targetWc || targetWc.isDestroyed()) return;
    if (startUrl && targetWc.getURL() !== startUrl) return;
    const ok = await withTimeout(
      targetWc.executeJavaScript(
        `Boolean(window.__octoPlayer && window.__octoPlayer.seekTo(${target}))`,
        false,
      ),
      1500,
    ).catch(() => false);
    if (ok) return;
    if (attempt < 4) setTimeout(trySeek, 900);
  };
  trySeek();
}

/** Вернуться на секунду сохранённого ролика: сайт грузится не мгновенно. */
function seekTo(seconds) {
  seekToSeconds(contents(), seconds);
}

/**
 * Включили усиление или обработку звука: если ролик пришёл с чужого домена,
 * честно предупреждаем, что приложение оставит обычную громкость.
 */
async function probeBlocked() {
  if (blockedNotified) return;
  const info = await status();
  if (!info || !info.blocked || blockedNotified) return;
  blockedNotified = true;
  logger.info('player', 'gain blocked (cross-origin media without CORS)');
  toast('Усиление свыше 100 % недоступно для этого видео');
}

function toggle(key) {
  if (!BOOLEAN_KEYS.includes(key)) return;
  save({ [key]: !ctx.player[key] });
  logger.info('player', 'toggle', { key, value: Boolean(ctx.player[key]) });
  apply({ userGesture: true });
  if (key === 'upscale') {
    ctx.upscaleStatus = ctx.player.upscale ? 'idle' : 'off';
    toast(ctx.player.upscale ? 'Повышение чёткости включено' : 'Повышение чёткости выключено');
  }
  pushState();
  if ((key === 'mono' && ctx.player.mono) || (key === 'normalize' && ctx.player.normalize)) {
    probeBlocked();
  }
}

/** Поставить воспроизведение на паузу и удержать автозапуск при срабатывании таймера сна. */
function halt() {
  const wc = contents();
  if (!wc) return;
  evalInPage(wc, [
    `if (window.__octoPlayer && window.__octoPlayer.halt) { window.__octoPlayer.halt(); } else { window.__octoSleepHaltedUntil = Date.now() + 12000; document.querySelectorAll('video, audio').forEach((media) => { try { media.pause(); } catch {} }); }`,
  ]);
}

function unhalt() {
  const wc = contents();
  if (!wc) return;
  evalInPage(wc, [
    `window.__octoSleepHaltedUntil = 0; if (window.__octoPlayer && window.__octoPlayer.unhalt) window.__octoPlayer.unhalt();`,
  ]);
}

/** Пауза при потере фокуса/сворачивании — только если включено. */
function pauseForBackground() {
  if (!ctx.player.pauseOnBlur) return;
  if (require('./document-pip').isOpen()) return;
  const wc = contents();
  if (!wc) return;
  logger.debug('player', 'pauseForBackground');
  evalInPage(wc, [
    `if (window.__octoMedia && typeof window.__octoMedia.pause === 'function') { window.__octoMedia.pause({ syncUi: true, allowSurfaceClick: true, includeAudio: true }); } else { document.querySelectorAll('video, audio').forEach((media) => media.pause()); }`,
  ]);
}

sync();

module.exports = {
  SPEEDS,
  EQUALIZERS,
  MAX_VOLUME,
  sync,
  apply,
  applyChat,
  applyToContents,
  setSpeed,
  setVolume,
  setEqualizer,
  setSink,
  setPicture,
  setFit,
  enhancePicture,
  resetPicture,
  watchPanel,
  refreshDevices,
  position,
  status,
  nudge,
  stepFrame,
  setAbPoint,
  clearAbLoop,
  seekPercent,
  seekTo,
  seekToSeconds,
  toggle,
  halt,
  unhalt,
  pauseForBackground,
  pageConfig,
};
