'use strict';

/**
 * Оформление всего сайта TikTok в стиле Material Design 3 Expressive.
 *
 * Палитра (#3e3854 / #8c84a9 / #ddd2e0) совпадает с оболочкой приложения в
 * `src/renderer/styles/tokens.css` и автоматически переключается между тёмным
 * и светлым вариантом вслед за настройкой темы.
 *
 * Стили вставляются как user-origin CSS (`cssOrigin: 'user'`), пробрасываются
 * во вложенные фреймы (Business Suite, Studio) и открытые Shadow DOM-корни
 * (TUX-компоненты). Для границ используем `box-shadow: inset`, чтобы не менять
 * геометрию и не ломать сетку сайта.
 */

const fs = require('node:fs');
const path = require('node:path');
const constants = require('./constants');
const {
  DEFAULT_PALETTE,
  DARK_TOKENS,
  LIGHT_TOKENS,
  TOKEN_ROOTS,
  getPaletteTokens,
  resolveStaticColorMix,
  tokenDeclarations,
  baseCanvasCss,
  reducedMotionCss,
  rainbowPerformanceCss,
  memoizeBounded,
  cssCacheKey,
} = require('./tokens');

const CSS_DIR = path.join(__dirname, 'css');
const RUNTIME_DIR = path.join(__dirname, 'runtime');

const COMPONENT_CSS = fs
  .readdirSync(CSS_DIR)
  .filter((file) => file.endsWith('.css'))
  .sort()
  .map((file) => fs.readFileSync(path.join(CSS_DIR, file), 'utf8'))
  .join('\n');

const CORE_RUNTIME_FILES = [
  '01-rules.js',
  '02-helpers.js',
  '03-nav-chat.js',
  '04-surfaces.js',
  '05-seekbar.js',
  '06-observer.js',
];

const CORE_RUNTIME_SRC = CORE_RUNTIME_FILES.map((file) =>
  fs.readFileSync(path.join(RUNTIME_DIR, file), 'utf8'),
).join('\n');

const REEL_FREEZE_SRC = fs.readFileSync(path.join(RUNTIME_DIR, '07-reel-freeze.js'), 'utf8');
const REEL_VEIL_SRC = fs.readFileSync(path.join(RUNTIME_DIR, '08-reel-veil.js'), 'utf8');
const CLEANUP_JS = fs.readFileSync(path.join(RUNTIME_DIR, 'cleanup.js'), 'utf8').trimEnd();

const SITE_CSS_CACHE = new Map();
const SHADOW_CSS_CACHE = new Map();
const SYNC_SCRIPT_CACHE = new Map();
const CSS_CACHE_LIMIT = 24;
const SYNC_CACHE_LIMIT = 32;

function siteCss(
  dark = true,
  paletteId = DEFAULT_PALETTE,
  customTheme = null,
  amoled = false,
  rainbow = false,
) {
  const key = cssCacheKey(dark, paletteId, customTheme, amoled, rainbow);
  return memoizeBounded(SITE_CSS_CACHE, CSS_CACHE_LIMIT, key, () => {
    const raw = `
      ${TOKEN_ROOTS} {
        ${tokenDeclarations(dark, paletteId, customTheme, amoled, rainbow)}
      }
      ${reducedMotionCss(TOKEN_ROOTS)}
      ${baseCanvasCss(dark, paletteId, customTheme, amoled, rainbow)}
      ${rainbow ? rainbowPerformanceCss(dark, paletteId, customTheme, amoled) : ''}
      ${COMPONENT_CSS}
    `;
    if (rainbow) return raw;
    const opts = { amoled: Boolean(dark && amoled) };
    return resolveStaticColorMix(raw, getPaletteTokens(paletteId, dark, customTheme, opts));
  });
}

function shadowCss(
  dark = true,
  paletteId = DEFAULT_PALETTE,
  customTheme = null,
  amoled = false,
  rainbow = false,
) {
  const key = cssCacheKey(dark, paletteId, customTheme, amoled, rainbow);
  return memoizeBounded(SHADOW_CSS_CACHE, CSS_CACHE_LIMIT, key, () => {
    const raw = `
      :host {
        ${tokenDeclarations(dark, paletteId, customTheme, amoled, rainbow)}
        ${rainbow ? '--octo-md-motion-scale: 0 !important;' : ''}
      }
      ${reducedMotionCss(':host')}
      ${COMPONENT_CSS}
    `;
    if (rainbow) return raw;
    const opts = { amoled: Boolean(dark && amoled) };
    return resolveStaticColorMix(raw, getPaletteTokens(paletteId, dark, customTheme, opts));
  });
}

function reelVeilToggleScript(enabled) {
  const useReelVeil = enabled !== false;
  return `window.__octoReelVeilEnabled = ${useReelVeil};
    if (!window.__octoReelVeilEnabled) {
      const veil = document.getElementById('octo-reel-veil');
      if (veil) {
        veil.getAnimations().forEach((animation) => animation.cancel());
        veil.style.opacity = '0';
      }
    }`;
}

function syncScript(
  dark = true,
  amoled = false,
  lowSpec = false,
  reelVeil = true,
  { subframe = false } = {},
) {
  const mode = dark ? 'dark' : 'light';
  const useAmoled = Boolean(dark && amoled);
  const useLowSpec = Boolean(lowSpec);
  const useReelVeil = reelVeil !== false;
  const isSubframe = Boolean(subframe);
  const key = `${dark ? 1 : 0}|${useAmoled ? 1 : 0}|${useLowSpec ? 1 : 0}|${useReelVeil ? 1 : 0}|${isSubframe ? 1 : 0}`;
  return memoizeBounded(SYNC_SCRIPT_CACHE, SYNC_CACHE_LIMIT, key, () => {
    const parts = [
      '(() => {',
      isSubframe ? '' : reelVeilToggleScript(useReelVeil),
      'if (!window.__octoMd3 && !document.documentElement) return 0;',
      `let MODE = '${mode}';`,
      `let AMOLED = ${useAmoled ? 'true' : 'false'};`,
      `let LOW_SPEC = ${useLowSpec ? 'true' : 'false'};`,
      CORE_RUNTIME_SRC,
      isSubframe
        ? ''
        : [
            '    // Outgoing reel frame freeze:',
            REEL_FREEZE_SRC,
            "installReelFreeze(typeof hideComputedBlurBackdrops === 'function' ? hideComputedBlurBackdrops : undefined);",
            '    // Reel transition veil:',
            REEL_VEIL_SRC,
            'installReelVeil();',
          ].join('\n'),
      '    return 1;',
      '})()',
    ];
    return parts.filter(Boolean).join('\n');
  });
}

module.exports = {
  MD3_ATTR: constants.MD3_ATTR,
  AMOLED_ATTR: constants.AMOLED_ATTR,
  ACCENT_ATTR: constants.ACCENT_ATTR,
  NAV_ATTR: constants.NAV_ATTR,
  POS_ATTR: constants.POS_ATTR,
  BTN_GROUP_ATTR: constants.BTN_GROUP_ATTR,
  ICON_ATTR: constants.ICON_ATTR,
  ACTION_ATTR: constants.ACTION_ATTR,
  SURFACE_ATTR: constants.SURFACE_ATTR,
  FG_ATTR: constants.FG_ATTR,
  CHAT_LAYOUT_ATTR: constants.CHAT_LAYOUT_ATTR,
  DARK_TOKENS,
  LIGHT_TOKENS,
  siteCss,
  shadowCss,
  reelVeilToggleScript,
  syncScript,
  CLEANUP_JS,
};
