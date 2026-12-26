'use strict';

const crypto = require('node:crypto');
const { BrowserWindow, ipcMain, nativeTheme } = require('electron');
const { ctx, setCosmeticsState, pushState } = require('../app-context');
const { readState, writeState } = require('../store');
const { evalInPage } = require('../page-eval');
const autoTheme = require('../auto-theme');
const badges = require('../badges');
const videoDate = require('../video-date');
const i18n = require('../i18n');
const md3Site = require('../md3-site');
const smoothScroll = require('../smooth-scroll');
const logger = require('../logger');
const { EMOJI_SCRIPT } = require('../tiktok-emoji');
const { COSMETIC_RULES } = require('../cosmetic-catalog');
const {
  PROMO_MARK,
  PROMO_JS,
  PROMO_CLEANUP_JS,
  brandScript,
  BRAND_CLEANUP_JS,
  SCROLLBAR_CSS,
  shadowFontRule,
  siteFontCss,
  frameInjectionScript,
  framesOf,
  resolveValue,
  NATIVE_NAV_HIDE_CSS,
  VIDEO_NO_SELECT_CSS,
  NATIVE_NAV_HIDE_JS,
  LOW_SPEC_PAGE_CSS,
  syncThemeCookies,
  COMMENTS_PANEL_CSS,
  COMMENTS_PANEL_JS,
  COMMENTS_PANEL_CLEANUP_JS,
  RAINBOW_HUE_ATTR,
  RAINBOW_CLEANUP_JS,
} = require('./rules');

const {
  getPaletteTokens,
  getIridescentCssTokens,
  listPalettes,
  RAINBOW_PRESETS,
  normalizeHex,
  normalizePaletteId,
  normalizeCustomTheme,
  normalizeRainbowConfig,
} = require('../md3-palettes');

try {
  const saved = readState();
  if (ctx) {
    ctx.reelVeil = saved.reelVeil !== false;
    ctx.smoothScroll = saved.smoothScroll !== false;
  }
} catch {
  if (ctx) {
    ctx.reelVeil = true;
    ctx.smoothScroll = true;
  }
}

let cachedDocKey = '';

let cachedDocCss = '';

let cachedShadowKey = '';

let cachedShadowCss = '';

function cssCacheKey() {
  const bits = RULES.map((rule) => (isEnabled(rule.id) ? '1' : '0')).join('');
  return `${bits}|${getThemePalette()}|${isEffectiveAmoled() ? '1' : '0'}|${lowSpec ? '1' : '0'}|${JSON.stringify(getThemeCustom())}`;
}

function cssStamp(key = cssCacheKey()) {
  return crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 8);
}

function enabledCss() {
  const key = cssCacheKey();
  if (key === cachedDocKey) return cachedDocCss;
  const rulesCss = RULES.filter((rule) => isEnabled(rule.id))
    .map((rule) => resolveValue(rule.css))
    .filter(Boolean);
  if (lowSpec) rulesCss.push(LOW_SPEC_PAGE_CSS);
  const stampRule = `:root { --octo-css-stamp: ${cssStamp(key)}; }`;
  cachedDocKey = key;
  cachedDocCss = [stampRule, NATIVE_NAV_HIDE_CSS, VIDEO_NO_SELECT_CSS, ...rulesCss].join('\n');
  return cachedDocCss;
}

function enabledShadowCss() {
  const key = cssCacheKey();
  if (key === cachedShadowKey) return cachedShadowCss;
  const parts = [VIDEO_NO_SELECT_CSS];
  if (isEnabled('modern-font')) parts.push(shadowFontRule());
  if (isEnabled('md3-design')) {
    parts.push(
      md3Site.shadowCss(
        isEnabled('dark-theme'),
        getThemePalette(),
        getThemeCustom(),
        isEffectiveAmoled(),
        isEnabled('rainbow-theme'),
      ),
    );
  }
  cachedShadowKey = key;
  cachedShadowCss = parts.join('\n');
  return cachedShadowCss;
}

/**
 * Досылает стили во вложенные фреймы и во все открытые shadow root.
 * Основной документ уже получает CSS через insertCSS, поэтому ему передаём
 * только правило для shadow root.
 */
function resetFrameState(wc) {
  if (!wc) return;
  const state = insertionState.get(wc);
  if (!state) return;
  state.mainShadowKey = '';
  state.frameKeys?.clear();
}

async function injectFrameStyles(
  wc = ctx.view?.webContents,
  { frame = null, forceMain = false } = {},
) {
  if (!wc || wc.isDestroyed()) return;

  const state = stateOf(wc);
  const shadowCss = enabledShadowCss();
  const baseKey = cssCacheKey();
  const useRainbow = isEnabled('rainbow-theme') && !lowSpec;

  if (frame) {
    if (frame.isDestroyed?.() || frame === wc.mainFrame) return;
    const fId = `${frame.processId}:${frame.routingId}`;
    const fUrl = frame.url || '';
    const fKey = `${fUrl}\0${baseKey}`;
    if (state.frameKeys.get(fId) === fKey) return;
    const documentCss = enabledCss();
    const frameMd3Script = isEnabled('md3-design')
      ? md3Site.syncScript(
          isEnabled('dark-theme'),
          isEffectiveAmoled(),
          lowSpec,
          ctx.reelVeil !== false,
          { subframe: true },
        )
      : md3Site.CLEANUP_JS;
    const frameRainbowScript = useRainbow ? rainbowScript() : RAINBOW_CLEANUP_JS;
    await frame
      .executeJavaScript(frameInjectionScript(documentCss, shadowCss), false)
      .catch(() => false);
    await frame.executeJavaScript(frameMd3Script, false).catch(() => false);
    await frame.executeJavaScript(frameRainbowScript, false).catch(() => false);
    await frame.executeJavaScript(EMOJI_SCRIPT, false).catch(() => false);
    state.frameKeys.set(fId, fKey);
    return;
  }

  if (forceMain || state.mainShadowKey !== baseKey) {
    try {
      await wc.mainFrame.executeJavaScript(frameInjectionScript('', shadowCss), false);
      state.mainShadowKey = baseKey;
    } catch {
      /* документ сменился во время инъекции */
    }
  }

  const frames = framesOf(wc);
  if (!frames.length) {
    state.frameKeys.clear();
    return;
  }

  const aliveIds = new Set();
  const pendingFrames = [];
  for (const subframe of frames) {
    const fId = `${subframe.processId}:${subframe.routingId}`;
    aliveIds.add(fId);
    const fKey = `${subframe.url || ''}\0${baseKey}`;
    if (state.frameKeys.get(fId) !== fKey) {
      pendingFrames.push({ subframe, fId, fKey });
    }
  }
  for (const existingId of Array.from(state.frameKeys.keys())) {
    if (!aliveIds.has(existingId)) state.frameKeys.delete(existingId);
  }
  if (!pendingFrames.length) return;

  const documentCss = enabledCss();
  const frameMd3Script = isEnabled('md3-design')
    ? md3Site.syncScript(
        isEnabled('dark-theme'),
        isEffectiveAmoled(),
        lowSpec,
        ctx.reelVeil !== false,
        { subframe: true },
      )
    : md3Site.CLEANUP_JS;
  const frameRainbowScript = useRainbow ? rainbowScript() : RAINBOW_CLEANUP_JS;

  await Promise.all(
    pendingFrames.map(async ({ subframe, fId, fKey }) => {
      await subframe
        .executeJavaScript(frameInjectionScript(documentCss, shadowCss), false)
        .catch(() => false);
      await subframe.executeJavaScript(frameMd3Script, false).catch(() => false);
      await subframe.executeJavaScript(frameRainbowScript, false).catch(() => false);
      await subframe.executeJavaScript(EMOJI_SCRIPT, false).catch(() => false);
      state.frameKeys.set(fId, fKey);
    }),
  );
}

function rainbowScript(config = getThemeRainbow()) {
  const cfg = normalizeRainbowConfig(config);
  return `(() => {
  const ATTR = '${RAINBOW_HUE_ATTR}';
  const BASE_DEG_PER_MS = 0.024;
  const INITIAL_CFG = ${JSON.stringify(cfg)};
  if (!document.documentElement) return 0;

  if (window.__octoRainbow) {
    window.__octoRainbow.update(INITIAL_CFG);
    return 0;
  }

  let cfg = INITIAL_CFG;
  const mq =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  const computeHue = (reduced) => {
    const from = Number(cfg.hueFrom) || 0;
    const to = Number(cfg.hueTo) ?? 360;
    const speed = Math.min(4, Math.max(0.2, Number(cfg.speed) || 1));
    const isFull = Math.abs(to - from) >= 360;
    const span = isFull ? 360 : ((to - from) % 360 + 360) % 360;
    if (reduced) {
      return ((from + (isFull ? 260 : span / 2)) % 360).toFixed(2);
    }
    if (!isFull && span === 0) {
      return (((from % 360) + 360) % 360).toFixed(2);
    }
    const degPerMs = BASE_DEG_PER_MS * speed;
    if (isFull) {
      return ((Date.now() * degPerMs) % 360).toFixed(2);
    }
    const periodMs = (2 * Math.max(span, 30)) / degPerMs;
    const phase = (Date.now() % periodMs) / periodMs;
    const wave = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
    return ((from + span * wave) % 360).toFixed(2);
  };

  const stepMsForSpeed = () => {
    const speed = Math.min(4, Math.max(0.2, Number(cfg.speed) || 1));
    return Math.round(Math.min(260, Math.max(100, 160 / Math.sqrt(speed))));
  };

  let lastHue = '';
  let scrolling = false;
  let scrollTimer = null;
  const paint = () => {
    if (!document.documentElement || scrolling) return;
    const hue = computeHue(Boolean(mq && mq.matches));
    if (hue !== lastHue) {
      lastHue = hue;
      document.documentElement.style.setProperty('--octo-hue', hue);
    }
    if (document.documentElement.getAttribute(ATTR) !== 'true') {
      document.documentElement.setAttribute(ATTR, 'true');
    }
  };

  let timer = null;
  const isRainbowPaused = () =>
    document.visibilityState === 'hidden' ||
    Boolean(document.fullscreenElement) ||
    Boolean(document.documentElement?.hasAttribute('data-octo-pip'));
  const sync = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    paint();
    if (isRainbowPaused()) return;
    if (mq && mq.matches) return;
    timer = setInterval(paint, stepMsForSpeed());
  };

  const onVisibility = () => sync();
  const onMotion = () => sync();
  const onScroll = () => {
    scrolling = true;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrolling = false;
      paint();
    }, 380);
  };

  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('fullscreenchange', onVisibility, true);
  document.addEventListener('octo-pip-change', onVisibility);
  window.addEventListener('scroll', onScroll, { passive: true, capture: true });
  window.addEventListener('wheel', onScroll, { passive: true, capture: true });
  if (mq && typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onMotion);
  }

  window.__octoRainbow = {
    sync,
    update(nextCfg) {
      if (nextCfg && typeof nextCfg === 'object') cfg = nextCfg;
      sync();
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      clearTimeout(scrollTimer);
      scrolling = false;
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onVisibility, true);
      document.removeEventListener('octo-pip-change', onVisibility);
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('wheel', onScroll, { capture: true });
      if (mq && typeof mq.removeEventListener === 'function') {
        mq.removeEventListener('change', onMotion);
      }
      if (document.documentElement) {
        document.documentElement.removeAttribute(ATTR);
        document.documentElement.style.removeProperty('--octo-hue');
      }
      delete window.__octoRainbow;
    },
  };

  sync();
  return 1;
})()`;
}

const IMPLEMENTATIONS = {
  'octo-brand': {
    css: '[data-octo-brand] svg { display: none !important; }',
    js: brandScript(),
    cleanupJs: BRAND_CLEANUP_JS,
  },
  'md3-design': {
    css: () =>
      md3Site.siteCss(
        isEnabled('dark-theme'),
        getThemePalette(),
        getThemeCustom(),
        isEffectiveAmoled(),
        isEnabled('rainbow-theme'),
      ),
    js: () =>
      md3Site.syncScript(
        isEnabled('dark-theme'),
        isEffectiveAmoled(),
        lowSpec,
        ctx.reelVeil !== false,
      ),
    cleanupJs: md3Site.CLEANUP_JS,
  },
  'rainbow-theme': {
    js: () => (lowSpec ? RAINBOW_CLEANUP_JS : rainbowScript()),
    cleanupJs: RAINBOW_CLEANUP_JS,
  },
  'modern-font': { css: siteFontCss() },
  'hide-app-promo': {
    css: `[${PROMO_MARK}] { display: none !important; }`,
    js: PROMO_JS,
    cleanupJs: PROMO_CLEANUP_JS,
  },
  'dark-scrollbars': { css: SCROLLBAR_CSS },
  // data-e2e у TikTok стабильнее хешированных классов.
  'hide-live-nav': { css: 'h2:has([data-e2e="nav-live"]) { display: none !important; }' },
  'hide-drama-nav': { css: 'h2:has([data-e2e="nav-short-drama"]) { display: none !important; }' },
  'comments-panel': {
    css: COMMENTS_PANEL_CSS,
    js: COMMENTS_PANEL_JS,
    cleanupJs: COMMENTS_PANEL_CLEANUP_JS,
  },
  'user-badges': {
    css: badges.BADGES_CSS,
    js: () => badges.badgesScript(),
    cleanupJs: badges.BADGES_CLEANUP_JS,
  },
  'feed-publish-date': {
    css: videoDate.FEED_DATE_CSS,
    js: () => videoDate.feedDateScript(i18n.currentLanguage()),
    cleanupJs: videoDate.FEED_DATE_CLEANUP_JS,
  },
  'hide-metrics': {
    css:
      [
        '[data-e2e="like-count"]',
        '[data-e2e="browse-like-count"]',
        '[data-e2e="comment-count"]',
        '[data-e2e="browse-comment-count"]',
        '[data-e2e="share-count"]',
        '[data-e2e="browse-share-count"]',
        '[data-e2e="undefined-count"]',
        '[data-e2e="collect-count"]',
        '[data-e2e="favorite-count"]',
        '[data-e2e="video-views"]',
        '[data-e2e="comment-like-count"]',
        '[data-e2e="search-card-like-container"]',
        '[data-e2e="live-viewer-count"]',
        '[data-e2e="live-like-count"]',
        '[data-e2e="followers-count"]',
        '[data-e2e="following-count"]',
        '[data-e2e="likes-count"]',
        '[data-e2e="followers"]',
        '[data-e2e="following"]',
        '[data-e2e="likes"]',
        '[class*="StrongVideoCount"]',
        '[class*="DivNumber"]:has([data-e2e="followers-count"], [data-e2e="following-count"], [data-e2e="likes-count"])',
      ].join(',\n') + ' {\n  display: none !important;\n}',
  },
};

/**
 * Ставит тему до первого рендера сайта: при старте окна и после сброса
 * данных TikTok, который стирает cookie.
 */
async function prepareTheme(ses) {
  const dark = isEnabled('dark-theme');
  await syncThemeCookies(ses, dark);
}

/**
 * @type {Array<{
 *   id: string,
 *   label: string,
 *   default: boolean,
 *   css?: string,
 *   js?: string,
 *   cleanupJs?: string,
 * }>}
 */
const RULES = COSMETIC_RULES.map((rule) => ({ ...rule, ...(IMPLEMENTATIONS[rule.id] || {}) }));

/**
 * Вставленный CSS живёт отдельно для каждого webContents: у основного окна и
 * панели чата свои ключи. removeInsertedCSS со старым ключом после навигации
 * просто отклоняется, это нормально.
 */
const insertionState = new WeakMap();

function stateOf(wc) {
  let state = insertionState.get(wc);
  if (!state) {
    state = {
      generation: 0,
      keys: [],
      mainShadowKey: '',
      frameKeys: new Map(),
      insertRetries: 0,
      retryTimer: null,
    };
    insertionState.set(wc, state);
  }
  return state;
}

const scheduleTimers = new WeakMap();

const activeScheduleTimers = new Set();

let scriptTimer = null;

let onChange = null;

let eco = false;

let lowSpec = false;

let cachedState = null;

function readCachedState() {
  if (!cachedState) {
    try {
      cachedState = readState();
    } catch {
      return {};
    }
  }
  return cachedState;
}

function invalidateCache() {
  cachedState = null;
  cachedDocKey = '';
  cachedShadowKey = '';
}

function settings() {
  const value = readCachedState().cosmetics;
  return value && typeof value === 'object' ? value : {};
}

function normalizeThemeMode(mode) {
  return mode === 'system' ? 'system' : 'dark';
}

function getThemeMode() {
  return normalizeThemeMode(readCachedState().themeMode);
}

/** Тёмная ли сейчас оболочка приложения. Сайт TikTok может быть светлым отдельно. */
function isThemeDark() {
  return getThemeMode() === 'system' ? Boolean(nativeTheme?.shouldUseDarkColors) : true;
}

function getThemePalette() {
  return normalizePaletteId(readCachedState().themePalette);
}

function getThemeCustom() {
  return normalizeCustomTheme(readCachedState().themeCustom);
}

function getThemeAmoled() {
  return readCachedState().themeAmoled === true;
}

function getThemeRandomOnStart() {
  return readCachedState().themeRandomOnStart === true;
}

function pickRandomPaletteId(currentPalette, random = Math.random) {
  const palettes = listPalettes();
  if (!palettes.length) return 'octo-lavender';
  const pool = palettes.filter((item) => item.id !== currentPalette);
  const candidates = pool.length ? pool : palettes;
  const idx = Math.min(
    candidates.length - 1,
    Math.max(0, Math.floor(random() * candidates.length)),
  );
  return candidates[idx].id;
}

function getThemeRainbow() {
  return normalizeRainbowConfig(readCachedState().themeRainbow);
}

function isEffectiveAmoled() {
  return isEnabled('dark-theme') && getThemeAmoled();
}

function getThemePayload() {
  const dark = isThemeDark();
  const amoled = dark && getThemeAmoled();
  const palette = getThemePalette();
  const custom = getThemeCustom();
  const rainbow = isEnabled('rainbow-theme');
  const rainbowConfig = getThemeRainbow();
  return {
    dark,
    amoled,
    palette,
    custom,
    rainbow,
    rainbowConfig,
    rainbowTokens: rainbow ? getIridescentCssTokens(dark, { amoled }) : null,
    tokens: getPaletteTokens(palette, dark, custom, { amoled }),
  };
}

function pageBackgroundColor(payload = getThemePayload()) {
  if (isEnabled('md3-design')) {
    return normalizeHex(payload?.tokens?.surface, payload?.dark ? '#181424' : '#f6f1f8');
  }
  return payload?.dark ? '#000000' : '#ffffff';
}

function tabViews() {
  try {
    return require('../tabs').allViews();
  } catch {
    return [];
  }
}

function tabWebContents() {
  try {
    return require('../tabs').allWebContents();
  } catch {
    return [];
  }
}

function syncThemeContext() {
  const payload = getThemePayload();
  ctx.themeDark = payload.dark;
  ctx.themeTokens = payload.tokens;
  ctx.themeRainbowTokens = payload.rainbowTokens;
  const bg = pageBackgroundColor(payload);
  try {
    if (
      ctx.view &&
      typeof ctx.view.setBackgroundColor === 'function' &&
      !ctx.view.webContents?.isDestroyed()
    ) {
      ctx.view.setBackgroundColor(bg);
    }
    if (
      ctx.chatView &&
      typeof ctx.chatView.setBackgroundColor === 'function' &&
      !ctx.chatView.webContents?.isDestroyed()
    ) {
      ctx.chatView.setBackgroundColor(bg);
    }
    for (const tabView of tabViews()) {
      if (
        tabView &&
        typeof tabView.setBackgroundColor === 'function' &&
        !tabView.webContents?.isDestroyed()
      ) {
        tabView.setBackgroundColor(bg);
      }
    }
  } catch {
    /* тестовая среда */
  }
  return payload;
}

function broadcastTheme() {
  const payload = syncThemeContext();
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win || win.isDestroyed()) continue;
      const wc = win.webContents;
      if (!wc || wc.isDestroyed()) continue;
      try {
        wc.send('octo:theme-changed', payload);
      } catch {
        /* окно закрывается */
      }
    }
    require('../context-menu').syncTheme?.(payload);
    require('../chat-ui').syncTheme?.(payload);
  } catch {
    /* тестовая среда */
  }
  try {
    require('../plugins').onThemeChange({ mode: getThemeMode(), ...payload });
  } catch {
    /* модуль плагинов ещё не инициализирован */
  }
}

function effectiveSettings() {
  return { ...settings() };
}

function isEnabled(id) {
  const rule = RULES.find((candidate) => candidate.id === id);
  if (!rule) return false;
  const saved = settings()[id];
  return saved === undefined ? rule.default : saved === true;
}

/** Дымовой тест и отладка могут подменить состояние без записи на диск. */
function setOnChange(callback) {
  onChange = callback;
}

const applyQueues = new WeakMap();

function apply(wc = ctx.view?.webContents) {
  if (!wc || wc.isDestroyed()) return Promise.resolve();
  // Быстрые переключения и dom-ready не должны вставлять CSS параллельно:
  // иначе ключ от первой вставки теряется и правило не снять до перезагрузки.
  const previous = applyQueues.get(wc) || Promise.resolve();
  const next = previous.then(() => applyNow(wc)).catch(() => {});
  applyQueues.set(wc, next);
  return next;
}

async function applyNow(wc) {
  if (!wc || wc.isDestroyed()) return;

  const state = stateOf(wc);
  if (state.retryTimer) {
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }
  const currentGeneration = ++state.generation;
  const previous = state.keys;
  state.keys = [];
  state.mainShadowKey = '';

  const css = enabledCss();

  if (css.trim()) {
    try {
      const key = await wc.insertCSS(css, { cssOrigin: 'user' });
      state.insertRetries = 0;
      if (currentGeneration === state.generation) state.keys.push(key);
      else wc.removeInsertedCSS(key).catch(() => {});
    } catch (err) {
      logger.throttled(
        'cosmetics-insert-css',
        5000,
        'WARN',
        'cosmetics',
        'insertCSS failed',
        err?.message,
      );
      if (state.insertRetries < 2 && !wc.isDestroyed()) {
        state.insertRetries += 1;
        state.retryTimer = setTimeout(() => {
          state.retryTimer = null;
          if (!wc.isDestroyed()) apply(wc).catch(() => {});
        }, 350);
        if (typeof state.retryTimer.unref === 'function') state.retryTimer.unref();
      }
    }
  }
  await Promise.all(previous.map((key) => wc.removeInsertedCSS(key).catch(() => {})));
  if (currentGeneration !== state.generation) return;

  await runScripts(wc);
  injectFrameStyles(wc).catch((err) => {
    logger.throttled(
      'cosmetics-frame-css',
      5000,
      'DEBUG',
      'cosmetics',
      'injectFrameStyles failed',
      err?.message,
    );
  });
}

const scriptRunning = new WeakSet();

const scriptPending = new WeakSet();

async function runScripts(wc = ctx.view?.webContents) {
  if (!wc || wc.isDestroyed()) return;
  if (scriptRunning.has(wc)) {
    scriptPending.add(wc);
    return;
  }

  const enabled = RULES.filter((rule) => isEnabled(rule.id));
  // Всегда включено, независимо от скина и переключателей косметики.
  const scripts = [
    EMOJI_SCRIPT,
    NATIVE_NAV_HIDE_JS,
    smoothScroll.smoothScrollScript(ctx.smoothScroll !== false, lowSpec),
  ];

  for (const rule of RULES) {
    const js = resolveValue(rule.js);
    if (!js) continue;
    if (enabled.includes(rule)) scripts.push(js);
    else {
      const cleanup = resolveValue(rule.cleanupJs);
      if (cleanup) scripts.push(cleanup);
    }
  }

  if (!scripts.length) return;

  scriptRunning.add(wc);
  try {
    await evalInPage(wc, scripts);
  } finally {
    scriptRunning.delete(wc);
    if (scriptPending.has(wc)) {
      scriptPending.delete(wc);
      runScripts(wc).catch(() => {});
    }
  }
}

const SCRIPT_GLOBALS = [
  { id: 'octo-brand', global: '__octoBrand', method: 'scan', light: false },
  { id: 'md3-design', global: '__octoMd3', method: 'refresh', light: true },
  { id: 'rainbow-theme', global: '__octoRainbow', method: 'sync', light: false },
  { id: 'hide-app-promo', global: '__octoPromo', method: 'scan', light: false },
  { id: 'comments-panel', global: '__octoCommentsPanel', method: '', light: false },
  // user-badges и feed-publish-date сами слушают DOM/медиа в странице —
  // не гоняем их полные сканы через IPC на каждый media-started-playing.
  { id: 'user-badges', global: '__octoBadges', method: 'scan', light: false },
  { id: 'feed-publish-date', global: '__octoVideoDate', method: 'scan', light: false },
];

async function rescanScripts(wc = ctx.view?.webContents, { light = false } = {}) {
  if (!wc || wc.isDestroyed()) return;
  if (scriptRunning.has(wc)) {
    scriptPending.add(wc);
    return;
  }

  const required = ['__octoNativeNavHide', '__octoEmoji'];
  const calls = light
    ? [
        'if (!document.querySelector(\'[data-octo-native-sidenav="1"], [data-octo-md3-surface="sidenav"]\')) window.__octoNativeNavHide.scan?.()',
      ]
    : ['window.__octoNativeNavHide.scan?.()'];
  const forbidden = [];

  for (const entry of SCRIPT_GLOBALS) {
    const active =
      entry.id === 'rainbow-theme' ? isEnabled(entry.id) && !lowSpec : isEnabled(entry.id);
    if (active) {
      required.push(entry.global);
      if (entry.method && (!light || entry.light)) {
        calls.push(`window.${entry.global}.${entry.method}?.()`);
      }
    } else {
      forbidden.push(entry.global);
    }
  }

  const md3Check = isEnabled('md3-design')
    ? `window.__octoMd3.mode !== ${JSON.stringify(isEnabled('dark-theme') ? 'dark' : 'light')} || Boolean(window.__octoMd3.amoled) !== ${isEffectiveAmoled()} || Boolean(window.__octoMd3.lowSpec) !== ${lowSpec}`
    : '';
  const expectedStamp = cssStamp();

  const checkScript = `(() => {
    const root = document.documentElement;
    if (!root) return 'js-missing';
    const stamp = getComputedStyle(root).getPropertyValue('--octo-css-stamp').trim();
    if (stamp !== ${JSON.stringify(expectedStamp)}) return 'css-missing';
    if (${required.map((g) => `!window.${g}`).join(' || ')}) return 'js-missing';
    ${md3Check ? `if (${md3Check}) return 'js-missing';` : ''}
    if (${forbidden.length ? forbidden.map((g) => `window.${g}`).join(' || ') : 'false'}) return 'js-missing';
    ${calls.join(';\n    ')};
    return 'ok';
  })()`;

  let status = 'js-missing';
  try {
    const target = wc.mainFrame || wc;
    status = String((await target.executeJavaScript(checkScript, false)) || 'js-missing');
  } catch {
    status = 'js-missing';
  }
  if (status === 'css-missing') {
    logger.info('cosmetics', 'rescan detected missing CSS -> full apply', {
      url: logger.sanitizeUrl(wc.getURL()),
    });
    await apply(wc);
  } else if (status !== 'ok') {
    logger.debug('cosmetics', 'rescan miss -> full runScripts');
    await runScripts(wc);
  }
}

/** Точечный перезапуск скрипта одного правила (без повторного прогона всего MD3). */
async function applyRuleScript(ruleId, wc = ctx.view?.webContents) {
  if (!wc || wc.isDestroyed()) return;
  const rule = RULES.find((candidate) => candidate.id === ruleId);
  if (!rule) return;
  const active = ruleId === 'rainbow-theme' ? isEnabled(ruleId) && !lowSpec : isEnabled(ruleId);
  const code = active ? resolveValue(rule.js) : resolveValue(rule.cleanupJs);
  if (!code) return;
  await evalInPage(wc, [code]);
}

function scheduleScripts(delay = 500) {
  clearTimeout(scriptTimer);
  if (eco || lowSpec) return;
  scriptTimer = setTimeout(() => {
    runScripts();
    injectFrameStyles().catch(() => {});
  }, delay);
}

function clearScheduledTimers() {
  for (const id of activeScheduleTimers) clearTimeout(id);
  activeScheduleTimers.clear();
}

/** Экономный режим на батарее: декоративные скрипты не пересканируют DOM. */
function setEco(value) {
  const next = Boolean(value);
  if (eco === next) return;
  eco = next;
  if (eco) {
    clearScheduledTimers();
    clearTimeout(scriptTimer);
  } else if (!lowSpec) {
    scheduleScripts(0);
  }
}

function setLowSpec(value) {
  const next = Boolean(value);
  if (lowSpec === next) return;
  lowSpec = next;
  cachedDocKey = '';
  cachedShadowKey = '';
  if (lowSpec) {
    clearScheduledTimers();
    clearTimeout(scriptTimer);
  }
  const viewWc = ctx.view?.webContents;
  if (viewWc && !viewWc.isDestroyed()) {
    resetFrameState(viewWc);
    apply(viewWc);
  }
  const chatWc = ctx.chatCustomUi === false ? ctx.chatView?.webContents : null;
  if (chatWc && !chatWc.isDestroyed()) {
    resetFrameState(chatWc);
    apply(chatWc);
  }
  for (const tabWc of tabWebContents()) {
    if (!tabWc || tabWc.isDestroyed()) continue;
    resetFrameState(tabWc);
    apply(tabWc);
  }
}

/** SPA-переходы и поздние баннеры: пересканировать DOM без перевставки CSS ленты. */
function schedule(delay = 300, wc = ctx.view?.webContents, { force = false, light = false } = {}) {
  if (!wc || wc.isDestroyed()) return;
  const previous = scheduleTimers.get(wc);
  if (previous) {
    clearTimeout(previous);
    activeScheduleTimers.delete(previous);
  }
  const id = setTimeout(() => {
    activeScheduleTimers.delete(id);
    if (scheduleTimers.get(wc) === id) scheduleTimers.delete(wc);
    if (wc.isDestroyed()) return;
    if (force || (!eco && !lowSpec)) rescanScripts(wc, { light }).catch(() => {});
    if (!light) injectFrameStyles(wc).catch(() => {});
  }, delay);
  scheduleTimers.set(wc, id);
  activeScheduleTimers.add(id);
}

function setReelVeil(enabled) {
  const script = `(() => { ${md3Site.reelVeilToggleScript(enabled)} })();`;
  const run = (wc) => {
    if (wc && !wc.isDestroyed()) evalInPage(wc, [script]).catch(() => {});
  };
  run(ctx.view?.webContents);
  if (ctx.chatCustomUi === false) run(ctx.chatView?.webContents);
  for (const tabWc of tabWebContents()) run(tabWc);
}

function setSmoothScroll(enabled) {
  const script = `(() => { ${smoothScroll.smoothScrollToggleScript(enabled, lowSpec)} })();`;
  const run = (wc) => {
    if (wc && !wc.isDestroyed()) evalInPage(wc, [script]).catch(() => {});
  };
  run(ctx.view?.webContents);
  if (ctx.chatCustomUi === false) run(ctx.chatView?.webContents);
  for (const tabWc of tabWebContents()) run(tabWc);
}

function applyThemeMode(mode) {
  const nextMode = normalizeThemeMode(mode);
  try {
    nativeTheme.themeSource = nextMode;
  } catch {
    /* в раннем тесте nativeTheme может быть недоступен */
  }

  ctx.themeMode = nextMode;
  writeState({ themeMode: nextMode });
  invalidateCache();
  broadcastTheme();
  logger.info('cosmetics', 'applyThemeMode', {
    mode: nextMode,
    dark: Boolean(ctx.themeDark),
  });
  pushState();
  if (onChange) onChange();
  return nextMode;
}

function applyThemePalette(paletteId) {
  const nextPalette = normalizePaletteId(paletteId);
  ctx.themePalette = nextPalette;
  writeState({ themePalette: nextPalette });
  invalidateCache();
  syncThemeContext();
  apply();
  const chatWc = ctx.chatCustomUi === false ? ctx.chatView?.webContents : null;
  if (chatWc && !chatWc.isDestroyed()) apply(chatWc);
  for (const tabWc of tabWebContents()) apply(tabWc);
  pushState();
  broadcastTheme();
  if (onChange) onChange();
  return nextPalette;
}

function applyThemeAmoled(enabled) {
  const nextAmoled = Boolean(enabled);
  ctx.themeAmoled = nextAmoled;
  writeState({ themeAmoled: nextAmoled });
  invalidateCache();
  syncThemeContext();
  apply();
  const chatWc = ctx.chatCustomUi === false ? ctx.chatView?.webContents : null;
  if (chatWc && !chatWc.isDestroyed()) apply(chatWc);
  for (const tabWc of tabWebContents()) apply(tabWc);
  pushState();
  broadcastTheme();
  if (onChange) onChange();
  return nextAmoled;
}

function applyThemeRandomOnStart(enabled) {
  const next = Boolean(enabled);
  ctx.themeRandomOnStart = next;
  writeState({ themeRandomOnStart: next });
  invalidateCache();
  pushState();
  if (onChange) onChange();
  return next;
}

function applyThemeCustom(customRaw, { activate = true } = {}) {
  const nextCustom = normalizeCustomTheme(customRaw);
  const nextPalette = activate ? 'custom' : getThemePalette();
  ctx.themeCustom = nextCustom;
  ctx.themePalette = nextPalette;
  writeState({ themeCustom: nextCustom, themePalette: nextPalette });
  invalidateCache();
  syncThemeContext();
  apply();
  const chatWc = ctx.chatView?.webContents;
  if (chatWc && !chatWc.isDestroyed()) apply(chatWc);
  for (const tabWc of tabWebContents()) apply(tabWc);
  pushState();
  broadcastTheme();
  if (onChange) onChange();
  return nextCustom;
}

function applyThemeRainbow(patch) {
  const current = getThemeRainbow();
  const nextRainbow = normalizeRainbowConfig({ ...current, ...(patch || {}) });
  ctx.themeRainbow = nextRainbow;
  writeState({ themeRainbow: nextRainbow });
  invalidateCache();
  syncThemeContext();
  if (isEnabled('rainbow-theme')) {
    applyRuleScript('rainbow-theme').catch(() => {});
    injectFrameStyles().catch(() => {});
    const chatWc = ctx.chatView?.webContents;
    if (chatWc && !chatWc.isDestroyed()) {
      applyRuleScript('rainbow-theme', chatWc).catch(() => {});
      injectFrameStyles(chatWc).catch(() => {});
    }
    for (const tabWc of tabWebContents()) {
      if (!tabWc || tabWc.isDestroyed()) continue;
      applyRuleScript('rainbow-theme', tabWc).catch(() => {});
      injectFrameStyles(tabWc).catch(() => {});
    }
  }
  pushState();
  broadcastTheme();
  if (onChange) onChange();
  return nextRainbow;
}

function initThemeListener() {
  try {
    invalidateCache();
    nativeTheme.themeSource = getThemeMode();
    setCosmeticsState(effectiveSettings());
    syncThemeContext();
    nativeTheme.on('updated', () => {
      if (getThemeMode() !== 'system') return;
      applyThemeMode('system');
    });
  } catch {
    /* тестовая среда */
  }
}

function toggle(id) {
  const rule = RULES.find((candidate) => candidate.id === id);
  if (!rule) return false;

  if (id === 'dark-theme') {
    // Переключатель «Тёмная тема везде» относится к сайту TikTok и панели чата,
    // но не меняет тему оболочки приложения.
    const nextDark = !isEnabled('dark-theme');
    writeState({ cosmetics: { ...settings(), 'dark-theme': nextDark } });
    invalidateCache();
    setCosmeticsState(effectiveSettings());
    apply();
    const chatWc = ctx.chatView?.webContents;
    if (chatWc && !chatWc.isDestroyed()) apply(chatWc);
    const tabsWc = tabWebContents();
    for (const tabWc of tabsWc) apply(tabWc);

    autoTheme.setMd3Enabled(isEnabled('md3-design'));
    const views = [ctx.view?.webContents, chatWc, ...tabsWc].filter(
      (wc) => wc && !wc.isDestroyed(),
    );
    for (const wc of views) autoTheme.setEnabled(wc, nextDark).catch(() => {});
    const ses = ctx.view?.webContents?.session || ctx.chatView?.webContents?.session;
    syncThemeCookies(ses, nextDark).finally(() => {
      for (const wc of views) {
        if (!wc.isDestroyed()) wc.reload();
      }
    });

    pushState();
    if (onChange) onChange();
    return nextDark;
  }

  const next = !isEnabled(id);
  logger.info('cosmetics', 'toggle', { id, enabled: next });
  writeState({ cosmetics: { ...settings(), [id]: next } });
  invalidateCache();
  setCosmeticsState(effectiveSettings());
  if (id === 'rainbow-theme') syncThemeContext();
  if (id === 'md3-design') autoTheme.setMd3Enabled(next);
  apply();
  const chatWc = ctx.chatView?.webContents;
  if (chatWc && !chatWc.isDestroyed()) apply(chatWc);
  const tabsWc = tabWebContents();
  for (const tabWc of tabsWc) apply(tabWc);
  if (id === 'md3-design') {
    for (const wc of [ctx.view?.webContents, chatWc, ...tabsWc]) {
      if (wc && !wc.isDestroyed()) autoTheme.sync(wc).catch(() => {});
    }
  }

  if (id === 'rainbow-theme' || id === 'hide-live-nav' || id === 'hide-drama-nav') {
    pushState();
    if (id === 'rainbow-theme') broadcastTheme();
  }

  if (onChange) onChange();
  return next;
}

function menuItems() {
  return RULES.filter((rule) => !rule.experimental).map((rule) => ({
    label: rule.label,
    type: 'checkbox',
    checked: isEnabled(rule.id),
    click: () => toggle(rule.id),
  }));
}

// Интерфейс получает актуальные галочки сразу при старте.
ctx.themeMode = getThemeMode();

ctx.themeAmoled = getThemeAmoled();

ctx.themeRandomOnStart = getThemeRandomOnStart();

if (ctx.themeRandomOnStart) {
  const nextPalette = pickRandomPaletteId(getThemePalette());
  writeState({ themePalette: nextPalette });
  invalidateCache();
  ctx.themePalette = nextPalette;
} else {
  ctx.themePalette = getThemePalette();
}

ctx.themeCustom = getThemeCustom();

ctx.themeRainbow = getThemeRainbow();

setCosmeticsState(effectiveSettings());

autoTheme.setMd3Enabled(isEnabled('md3-design'));

syncThemeContext();

try {
  ipcMain?.on('octo:theme', (event) => {
    event.returnValue = getThemePayload();
  });
  ipcMain?.on('octo:theme-palettes', (event) => {
    event.returnValue = listPalettes();
  });
  ipcMain?.on('octo:rainbow-presets', (event) => {
    event.returnValue = RAINBOW_PRESETS;
  });
} catch {
  /* тестовая среда без Electron IPC */
}

module.exports = {
  RULES,
  apply,
  applyRuleScript,
  schedule,
  scheduleScripts,
  injectFrameStyles,
  prepareTheme,
  applyThemeMode,
  applyThemeAmoled,
  applyThemeRandomOnStart,
  applyThemePalette,
  applyThemeCustom,
  applyThemeRainbow,
  getThemeAmoled,
  getThemeRandomOnStart,
  getThemePalette,
  getThemeCustom,
  getThemeRainbow,
  getThemePayload,
  pageBackgroundColor,
  pickRandomPaletteId,
  initThemeListener,
  toggle,
  isEnabled,
  setEco,
  setLowSpec,
  setReelVeil,
  setSmoothScroll,
  invalidateCache,
  resetFrameState,
  cssCacheKey,
  cssStamp,
  menuItems,
  setOnChange,
};
