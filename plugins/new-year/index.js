'use strict';

/**
 * «Новогодний интерфейс» — зимнее оформление и физический снегопад для TikTok Octo.
 *
 * • Стилизация сайта TikTok, бокового чата и вложенных фреймов (`page:css` с
 *   `targets: ['page', 'chat', 'frames']`): 4 зимние палитры + морозный блеск.
 * • Физический снегопад, гирлянда и палитра оболочки (`ui:atmosphere`):
 *   работает на страницах сайта, в боковом чате, верхней полосе и Настройках,
 *   с настройками прозрачности, разброса, физики, текстур и выбора зон.
 */

const CSS_ID = 'new-year-theme';
const PANEL_ROW_ID = 'new-year-palette';
const CMD_TOGGLE_SNOW = 'toggle-snow';
const CMD_NEXT_PALETTE = 'next-palette';

const THEME_ORDER = ['frost', 'pine', 'garnet', 'aurora', 'none'];
const DECORS = ['all', 'garland', 'frost', 'none'];
const ZONES = [
  'everywhere',
  'around_video',
  'sides_only',
  'background',
  'video_only',
  'sidebar_only',
];
const TEXTURES = ['crystal', 'ornate', 'soft', 'stars', 'pixel', 'mixed'];
const CURSORS = ['repel', 'swirl', 'none'];

const PALETTES = {
  frost: {
    label: 'Морозная ночь',
    badge: 'Мороз',
    garlandStyle: 'ice',
    snow: {
      color: '#ffffff',
      secondaryColor: '#bfeaff',
      lightColor: '#4fa8eb',
      lightSecondaryColor: '#ffffff',
    },
    dark: {
      surface: '#09111f',
      surfaceDim: '#060c17',
      surfaceLow: '#0e1a2e',
      surfaceContainer: '#13223b',
      surfaceHigh: '#1a2d4c',
      surfaceHighest: '#22395e',
      primary: '#7cd4ff',
      onPrimary: '#042136',
      primaryContainer: '#143c5e',
      onPrimaryContainer: '#cceeff',
      secondary: '#ffd670',
      onSecondary: '#2e2000',
      secondaryContainer: '#47350e',
      onSecondaryContainer: '#ffebb3',
      tertiary: '#7ef0c2',
      onTertiary: '#04291d',
      tertiaryContainer: '#124535',
      onTertiaryContainer: '#c6fae3',
      onSurface: '#ebf4ff',
      onSurfaceVariant: '#adc4e0',
      outline: '#6d88ab',
      outlineVariant: '#293f61',
      inverseSurface: '#e4f0ff',
      inverseOnSurface: '#0c182b',
      scrim: '#040a14b8',
      auroraA: 'rgba(124, 212, 255, 0.16)',
      auroraB: 'rgba(255, 214, 112, 0.10)',
      frost: '#a6e1ff',
      glow: '#4da6ff',
    },
    light: {
      surface: '#f3f8ff',
      surfaceDim: '#e4eefc',
      surfaceLow: '#eaf2fd',
      surfaceContainer: '#dfeaf9',
      surfaceHigh: '#d4e3f6',
      surfaceHighest: '#c7d9f1',
      primary: '#135d9e',
      onPrimary: '#ffffff',
      primaryContainer: '#cfe6ff',
      onPrimaryContainer: '#072b4d',
      secondary: '#986200',
      onSecondary: '#ffffff',
      secondaryContainer: '#ffe7b8',
      onSecondaryContainer: '#331e00',
      tertiary: '#146c53',
      onTertiary: '#ffffff',
      tertiaryContainer: '#c8f5e4',
      onTertiaryContainer: '#062e22',
      onSurface: '#0f213b',
      onSurfaceVariant: '#425b7d',
      outline: '#728dad',
      outlineVariant: '#b8cde6',
      inverseSurface: '#13223b',
      inverseOnSurface: '#eef5ff',
      scrim: '#0c1c3473',
      auroraA: 'rgba(19, 93, 158, 0.11)',
      auroraB: 'rgba(152, 98, 0, 0.08)',
      frost: '#4ea4e8',
      glow: '#2573bd',
    },
  },
  pine: {
    label: 'Ёлка и золото',
    badge: 'Ёлка',
    garlandStyle: 'classic',
    snow: {
      color: '#fff9ed',
      secondaryColor: '#ffe08a',
      lightColor: '#36966f',
      lightSecondaryColor: '#ffffff',
    },
    dark: {
      surface: '#081510',
      surfaceDim: '#050f0b',
      surfaceLow: '#0d2018',
      surfaceContainer: '#122a20',
      surfaceHigh: '#19362a',
      surfaceHighest: '#204435',
      primary: '#ffd166',
      onPrimary: '#291b00',
      primaryContainer: '#4c380b',
      onPrimaryContainer: '#ffebb8',
      secondary: '#ff6b7d',
      onSecondary: '#380611',
      secondaryContainer: '#5c1726',
      onSecondaryContainer: '#ffd9df',
      tertiary: '#7ce0ff',
      onTertiary: '#032533',
      tertiaryContainer: '#124052',
      onTertiaryContainer: '#ccf2ff',
      onSurface: '#eff8f3',
      onSurfaceVariant: '#a8cab8',
      outline: '#658c78',
      outlineVariant: '#274838',
      inverseSurface: '#e8f5ee',
      inverseOnSurface: '#0c1f17',
      scrim: '#040e0ab8',
      auroraA: 'rgba(255, 209, 102, 0.14)',
      auroraB: 'rgba(124, 224, 255, 0.12)',
      frost: '#ffe08a',
      glow: '#2ea870',
    },
    light: {
      surface: '#f2faf6',
      surfaceDim: '#e2f1ea',
      surfaceLow: '#e8f5ee',
      surfaceContainer: '#dcede5',
      surfaceHigh: '#d0e6db',
      surfaceHighest: '#c2dccf',
      primary: '#166948',
      onPrimary: '#ffffff',
      primaryContainer: '#c4f2db',
      onPrimaryContainer: '#052b1b',
      secondary: '#995f00',
      onSecondary: '#ffffff',
      secondaryContainer: '#ffe6b8',
      onSecondaryContainer: '#331d00',
      tertiary: '#b32946',
      onTertiary: '#ffffff',
      tertiaryContainer: '#ffd9e0',
      onTertiaryContainer: '#3d0713',
      onSurface: '#0f261c',
      onSurfaceVariant: '#3f6353',
      outline: '#6f9684',
      outlineVariant: '#b4d1c2',
      inverseSurface: '#122a20',
      inverseOnSurface: '#eef8f3',
      scrim: '#0a1c1470',
      auroraA: 'rgba(22, 105, 72, 0.10)',
      auroraB: 'rgba(153, 95, 0, 0.08)',
      frost: '#2c8c64',
      glow: '#166948',
    },
  },
  garnet: {
    label: 'Новогодний бархат',
    badge: 'Бархат',
    garlandStyle: 'gold',
    snow: {
      color: '#fff5f7',
      secondaryColor: '#ffd670',
      lightColor: '#c84b6b',
      lightSecondaryColor: '#ffffff',
    },
    dark: {
      surface: '#170a0f',
      surfaceDim: '#10060a',
      surfaceLow: '#220f17',
      surfaceContainer: '#2c141e',
      surfaceHigh: '#381b27',
      surfaceHighest: '#462231',
      primary: '#ff758f',
      onPrimary: '#380513',
      primaryContainer: '#5c1428',
      onPrimaryContainer: '#ffd9e1',
      secondary: '#ffd670',
      onSecondary: '#2e2000',
      secondaryContainer: '#4d3609',
      onSecondaryContainer: '#ffebb3',
      tertiary: '#88dcff',
      onTertiary: '#042333',
      tertiaryContainer: '#143c52',
      onTertiaryContainer: '#d1f2ff',
      onSurface: '#fff4f6',
      onSurfaceVariant: '#deb7c1',
      outline: '#9c707d',
      outlineVariant: '#542c39',
      inverseSurface: '#ffecef',
      inverseOnSurface: '#260d15',
      scrim: '#14060cbd',
      auroraA: 'rgba(255, 117, 143, 0.15)',
      auroraB: 'rgba(255, 214, 112, 0.11)',
      frost: '#ffb3c3',
      glow: '#e64b6f',
    },
    light: {
      surface: '#fff6f7',
      surfaceDim: '#f7e5e8',
      surfaceLow: '#fbecef',
      surfaceContainer: '#f5e0e4',
      surfaceHigh: '#eed3d9',
      surfaceHighest: '#e6c5cd',
      primary: '#a92043',
      onPrimary: '#ffffff',
      primaryContainer: '#ffd9e1',
      onPrimaryContainer: '#3c0413',
      secondary: '#8e5c00',
      onSecondary: '#ffffff',
      secondaryContainer: '#ffe6b8',
      onSecondaryContainer: '#301d00',
      tertiary: '#146666',
      onTertiary: '#ffffff',
      tertiaryContainer: '#c4f0f0',
      onTertiaryContainer: '#052929',
      onSurface: '#2b1018',
      onSurfaceVariant: '#6e4551',
      outline: '#a37582',
      outlineVariant: '#dfb9c2',
      inverseSurface: '#2c141e',
      inverseOnSurface: '#fff3f5',
      scrim: '#220a1270',
      auroraA: 'rgba(169, 32, 67, 0.10)',
      auroraB: 'rgba(142, 92, 0, 0.08)',
      frost: '#c84b6b',
      glow: '#a92043',
    },
  },
  aurora: {
    label: 'Северное сияние',
    badge: 'Сияние',
    garlandStyle: 'ice',
    snow: {
      color: '#e8fff7',
      secondaryColor: '#9bf6ff',
      lightColor: '#1b917d',
      lightSecondaryColor: '#ffffff',
    },
    dark: {
      surface: '#09111c',
      surfaceDim: '#050b13',
      surfaceLow: '#0e1929',
      surfaceContainer: '#142237',
      surfaceHigh: '#1b2d47',
      surfaceHighest: '#233858',
      primary: '#6ef3c5',
      onPrimary: '#03291d',
      primaryContainer: '#114737',
      onPrimaryContainer: '#c4fce7',
      secondary: '#b89aff',
      onSecondary: '#200f4a',
      secondaryContainer: '#39256e',
      onSecondaryContainer: '#e7ddff',
      tertiary: '#7cd4ff',
      onTertiary: '#042136',
      tertiaryContainer: '#143c5e',
      onTertiaryContainer: '#cceeff',
      onSurface: '#ecf7f8',
      onSurfaceVariant: '#acc7cc',
      outline: '#6a8a91',
      outlineVariant: '#29434d',
      inverseSurface: '#e5f5f5',
      inverseOnSurface: '#0d1b24',
      scrim: '#040a12b8',
      auroraA: 'rgba(110, 243, 197, 0.15)',
      auroraB: 'rgba(184, 154, 255, 0.13)',
      frost: '#8ff5d4',
      glow: '#53c8b2',
    },
    light: {
      surface: '#f2fbfa',
      surfaceDim: '#e0f1ef',
      surfaceLow: '#e7f6f4',
      surfaceContainer: '#d9eeeb',
      surfaceHigh: '#cbe5e1',
      surfaceHighest: '#bcdbd6',
      primary: '#0b6b5d',
      onPrimary: '#ffffff',
      primaryContainer: '#bdf5ea',
      onPrimaryContainer: '#032b24',
      secondary: '#5b469b',
      onSecondary: '#ffffff',
      secondaryContainer: '#e5ddff',
      onSecondaryContainer: '#1f104d',
      tertiary: '#135d9e',
      onTertiary: '#ffffff',
      tertiaryContainer: '#cfe6ff',
      onTertiaryContainer: '#072b4d',
      onSurface: '#0b2420',
      onSurfaceVariant: '#3e5e59',
      outline: '#6c918b',
      outlineVariant: '#b2d1cc',
      inverseSurface: '#142237',
      inverseOnSurface: '#ecfaf8',
      scrim: '#081a1870',
      auroraA: 'rgba(11, 107, 93, 0.10)',
      auroraB: 'rgba(91, 70, 155, 0.08)',
      frost: '#249482',
      glow: '#0b6b5d',
    },
  },
};

const FEED_TARGETS = [
  '[data-e2e="recommend-list-item-container"]',
  '[data-e2e="browse-video"]',
  '[data-e2e="feed-item"]',
  '[data-e2e="feed-video"]',
];

const TOKEN_ROOTS = [
  'html:root',
  'html[data-octo-md3]',
  'html > body:not([data-octo-ny-never])',
  'html [data-theme]',
  'html [data-tux-theme]',
  'html [data-tux-color-scheme]',
  'html [class*="ThemeProvider"]',
].join(',\n  ');

let settingsState = null;
let themeInfo = { dark: true, amoled: false };
let lastCss = '';
let cssApplied = false;
let lastAtmosphereJson = '';
let applying = false;
let applyAgain = false;
let deactivated = false;
let applyTimer = null;
let savedSnowTargets = { site: true, chat: true, shell: true };
let suppressSaveTargets = false;
let suppressSaveTimer = null;

function pickNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function readSettings(raw) {
  const values = raw && typeof raw === 'object' ? raw : {};
  settingsState = {
    enabled: values.enabled !== false,
    theme: THEME_ORDER.includes(values.theme) ? values.theme : 'frost',
    decor: DECORS.includes(values.decor) ? values.decor : 'all',
    snowOnSite: values.snow_on_site !== false,
    snowOnChat: values.snow_on_chat !== false,
    snowOnShell: values.snow_on_shell !== false,
    snowZone: ZONES.includes(values.snow_zone) ? values.snow_zone : 'around_video',
    snowTexture: TEXTURES.includes(values.snow_texture) ? values.snow_texture : 'crystal',
    snowOpacity: pickNumber(values.snow_opacity, 0.1, 1, 0.85),
    snowOpacitySpread: pickNumber(values.snow_opacity_spread, 0, 0.85, 0.35),
    snowDensity: Math.round(pickNumber(values.snow_density, 10, 280, 90)),
    snowSize: Math.round(pickNumber(values.snow_size, 4, 36, 14)),
    snowSizeSpread: Math.round(pickNumber(values.snow_size_spread, 0, 100, 55)),
    snowScatter: Math.round(pickNumber(values.snow_scatter, 0, 100, 60)),
    snowGravity: pickNumber(values.snow_gravity, 0.2, 3, 1),
    snowWind: pickNumber(values.snow_wind, -2.5, 2.5, 0.35),
    snowTurbulence: pickNumber(values.snow_turbulence, 0, 2, 0.7),
    snowSpin: pickNumber(values.snow_spin, 0, 2.5, 0.8),
    snowCursor: CURSORS.includes(values.snow_cursor) ? values.snow_cursor : 'repel',
    reduceMotion: values.reduce_motion !== false,
  };
  if (
    !suppressSaveTargets &&
    (settingsState.snowOnSite || settingsState.snowOnChat || settingsState.snowOnShell)
  ) {
    savedSnowTargets = {
      site: settingsState.snowOnSite,
      chat: settingsState.snowOnChat,
      shell: settingsState.snowOnShell,
    };
  }
}

function mixAlpha(color, pct) {
  return `color-mix(in srgb, ${color} ${pct}%, transparent)`;
}

function buildPaletteCss(current, isDark, isAmoled) {
  if (current.theme === 'none') return '';
  const palette = PALETTES[current.theme];
  if (!palette) return '';
  const t = isDark ? palette.dark : palette.light;
  const surface = isDark && isAmoled ? '#000000' : t.surface;
  const surfaceDim = isDark && isAmoled ? '#000000' : t.surfaceDim;
  const surfaceLow = isDark && isAmoled ? '#060a12' : t.surfaceLow;
  const stateHover = mixAlpha(t.onSurface, 8);
  const statePressed = mixAlpha(t.onSurface, 12);

  const vars = [
    `color-scheme: ${isDark ? 'dark' : 'light'} !important`,
    `--octo-ny-frost: ${t.frost} !important`,
    `--octo-ny-glow: ${t.glow} !important`,
    `--octo-md-primary: ${t.primary} !important`,
    `--octo-md-on-primary: ${t.onPrimary} !important`,
    `--octo-md-primary-container: ${t.primaryContainer} !important`,
    `--octo-md-on-primary-container: ${t.onPrimaryContainer} !important`,
    `--octo-md-secondary: ${t.secondary} !important`,
    `--octo-md-on-secondary: ${t.onSecondary} !important`,
    `--octo-md-secondary-container: ${t.secondaryContainer} !important`,
    `--octo-md-on-secondary-container: ${t.onSecondaryContainer} !important`,
    `--octo-md-tertiary: ${t.tertiary} !important`,
    `--octo-md-on-tertiary: ${t.onTertiary} !important`,
    `--octo-md-tertiary-container: ${t.tertiaryContainer} !important`,
    `--octo-md-on-tertiary-container: ${t.onTertiaryContainer} !important`,
    `--octo-md-surface-dim: ${surfaceDim} !important`,
    `--octo-md-surface: ${surface} !important`,
    `--octo-md-surface-container-lowest: ${surfaceDim} !important`,
    `--octo-md-surface-container-low: ${surfaceLow} !important`,
    `--octo-md-surface-container: ${t.surfaceContainer} !important`,
    `--octo-md-surface-container-high: ${t.surfaceHigh} !important`,
    `--octo-md-surface-container-highest: ${t.surfaceHighest} !important`,
    `--octo-md-on-surface: ${t.onSurface} !important`,
    `--octo-md-on-surface-variant: ${t.onSurfaceVariant} !important`,
    `--octo-md-outline: ${t.outline} !important`,
    `--octo-md-outline-variant: ${t.outlineVariant} !important`,
    `--octo-md-inverse-surface: ${t.inverseSurface} !important`,
    `--octo-md-inverse-on-surface: ${t.inverseOnSurface} !important`,
    `--octo-md-state-hover: ${stateHover} !important`,
    `--octo-md-state-pressed: ${statePressed} !important`,
    `--octo-md-scrim: ${t.scrim} !important`,
    `--tux-colorBGPrimary: ${surface} !important`,
    `--tux-colorBGSecondary: ${surfaceLow} !important`,
    `--tux-colorBGTertiary: ${t.surfaceContainer} !important`,
    `--tux-colorBGQuaternary: ${t.surfaceHigh} !important`,
    `--tux-colorBGView: ${surfaceLow} !important`,
    `--tux-colorBGView2: ${t.surfaceContainer} !important`,
    `--tux-colorBGReverse: ${t.inverseSurface} !important`,
    `--tux-colorBGInput: ${t.surfaceHigh} !important`,
    `--tux-colorBGInput2: ${t.surfaceHighest} !important`,
    `--tux-colorBGBrand: ${t.primary} !important`,
    `--tux-colorBGBrand2: ${t.primaryContainer} !important`,
    `--tux-colorFillBrand: ${t.primary} !important`,
    `--tux-colorBrand: ${t.primary} !important`,
    `--tux-colorPrimary: ${t.primary} !important`,
    `--tux-colorPrimary2: ${t.primary} !important`,
    `--tux-colorPrimaryTint: ${t.primaryContainer} !important`,
    `--tux-colorPrimaryOpacity12: ${statePressed} !important`,
    `--tux-colorPrimaryOpacity8: ${stateHover} !important`,
    `--tux-colorLink: ${t.primary} !important`,
    `--tux-colorTextBrand: ${t.primary} !important`,
    `--tux-colorAssistColorRed: ${t.primary} !important`,
    `--tux-colorAssistColorBlue: ${t.tertiary} !important`,
    `--tux-colorSecondary: ${t.secondary} !important`,
    `--tux-colorTextPrimary: ${t.onSurface} !important`,
    `--tux-colorTextSecondary: ${t.onSurfaceVariant} !important`,
    `--tux-colorTextTertiary: ${t.onSurfaceVariant} !important`,
    `--tux-colorTextQuaternary: ${t.onSurfaceVariant} !important`,
    `--tux-colorTextPrimaryInverse: ${t.inverseOnSurface} !important`,
    `--tux-colorLinePrimary: ${t.outlineVariant} !important`,
    `--tux-colorLineSecondary: ${t.outlineVariant} !important`,
    `--tux-colorLineInput: ${t.outline} !important`,
    `--ui-bg-primary: ${surface} !important`,
    `--ui-bg-secondary: ${surfaceLow} !important`,
    `--ui-text-primary: ${t.onSurface} !important`,
    `--ui-text-secondary: ${t.onSurfaceVariant} !important`,
    `--ui-color-primary: ${t.primary} !important`,
    `--bg-base: ${surfaceLow} !important`,
    `--bg-creation: ${surfaceLow} !important`,
    `--bg-primary: ${surfaceLow} !important`,
    `--bg-secondary-2: ${t.surfaceContainer} !important`,
    `--bg-tertiary: ${t.surfaceContainer} !important`,
    `--bg-quaternary: ${t.surfaceHigh} !important`,
    `--bg-quinary: ${t.surfaceHighest} !important`,
    `--bg-view: ${surfaceLow} !important`,
    `--bg-input: ${t.surfaceHigh} !important`,
    `--bg-input-2: ${t.surfaceContainer} !important`,
    `--primary: ${t.primary} !important`,
    `--text-primary: ${t.onSurface} !important`,
    `--text-secondary: ${t.onSurfaceVariant} !important`,
    `--tux-v2-color-ui-page-flat-1: ${surface} !important`,
    `--tux-v2-color-ui-page-flat-2: ${surfaceLow} !important`,
    `--tux-v2-color-ui-page-flat-3: ${t.surfaceContainer} !important`,
    `--tux-v2-color-ui-shape-primary: ${t.primary} !important`,
    `--tux-v2-color-ui-shape-text-1-on-primary: ${t.onPrimary} !important`,
    `--tux-v2-color-ui-text-1: ${t.onSurface} !important`,
    `--tux-v2-color-ui-text-2: ${t.onSurfaceVariant} !important`,
    `--tux-v2-color-ui-text-primary: ${t.primary} !important`,
    `--tux-v2-color-brand-tiktok-background: ${surface} !important`,
    `--tux-v2-color-brand-tiktok-neutral-background: ${surface} !important`,
    `--tux-v2-color-brand-tiktok-neutral-foreground: ${t.onSurface} !important`,
    `--tux-v2-color-brand-tiktok-razzmatazz: ${t.primary} !important`,
    `--tux-v2-color-brand-tiktok-splash: ${t.secondary} !important`,
    `--semi-color-bg-0: ${surface} !important`,
    `--semi-color-bg-1: ${surfaceLow} !important`,
    `--semi-color-bg-2: ${t.surfaceContainer} !important`,
    `--semi-color-bg-3: ${t.surfaceHigh} !important`,
    `--semi-color-bg-4: ${t.surfaceHighest} !important`,
    `--semi-color-text-0: ${t.onSurface} !important`,
    `--semi-color-text-1: ${t.onSurfaceVariant} !important`,
    `--semi-color-primary: ${t.primary} !important`,
    `--color-background-primary: ${surface} !important`,
    `--color-background-secondary: ${surfaceLow} !important`,
    `--color-text-primary: ${t.onSurface} !important`,
    `--color-text-secondary: ${t.onSurfaceVariant} !important`,
  ].join(';\n    ');

  const bodyBg =
    isDark && isAmoled
      ? `html > body:not([data-octo-ny-never]) {\n    background-color: #000000 !important;\n    background-image: none !important;\n    color: ${t.onSurface} !important;\n  }`
      : `html > body:not([data-octo-ny-never]) {\n    background-color: ${surface} !important;\n    background-image:\n      radial-gradient(680px 440px at 18% 12%, ${t.auroraA}, transparent 72%),\n      radial-gradient(620px 420px at 84% 86%, ${t.auroraB}, transparent 74%) !important;\n    background-repeat: no-repeat !important;\n    background-attachment: fixed !important;\n    color: ${t.onSurface} !important;\n  }`;

  return [
    `${TOKEN_ROOTS} {\n    ${vars};\n  }`,
    `html:not([data-octo-ny-never]) {\n    background-color: ${surface} !important;\n    color: ${t.onSurface} !important;\n  }`,
    bodyBg,
  ].join('\n\n');
}

function buildFrostUiCss(current, isDark) {
  if (current.decor !== 'all' && current.decor !== 'frost') return '';
  const palette = PALETTES[current.theme] || PALETTES.frost;
  const t = isDark ? palette.dark : palette.light;
  const frostBorder = mixAlpha(t.frost, isDark ? 28 : 34);
  const frostGlow = mixAlpha(t.glow, isDark ? 16 : 12);
  const topSheen = mixAlpha(t.frost, isDark ? 18 : 22);

  return [
    `${FEED_TARGETS.join(',\n  ')} {\n    box-shadow: 0 0 0 1px ${frostBorder}, 0 10px 28px ${frostGlow} !important;\n    border-radius: 18px !important;\n  }`,
    `[class*="DivSideNavContainer"],\n  [data-octo-md3-surface="sidenav"] {\n    box-shadow: inset 0 1px 0 ${topSheen}, inset -1px 0 0 ${frostBorder} !important;\n  }`,
    `[data-e2e="search-box"],\n  [role="dialog"],\n  [role="menu"] {\n    box-shadow: 0 0 0 1px ${frostBorder}, 0 12px 32px ${frostGlow} !important;\n  }`,
  ].join('\n\n');
}

function buildCss() {
  const current = settingsState;
  if (!current || !current.enabled) return '';
  const isDark = themeInfo.dark !== false;
  const isAmoled = Boolean(isDark && themeInfo.amoled);

  return [buildPaletteCss(current, isDark, isAmoled), buildFrostUiCss(current, isDark)]
    .filter(Boolean)
    .join('\n\n');
}

function buildShellPaletteTokens(map) {
  return {
    primary: map.primary,
    onPrimary: map.onPrimary,
    primaryContainer: map.primaryContainer,
    onPrimaryContainer: map.onPrimaryContainer,
    secondary: map.secondary,
    onSecondary: map.onSecondary,
    secondaryContainer: map.secondaryContainer,
    onSecondaryContainer: map.onSecondaryContainer,
    tertiary: map.tertiary,
    onTertiary: map.onTertiary,
    tertiaryContainer: map.tertiaryContainer,
    onTertiaryContainer: map.onTertiaryContainer,
    surfaceDim: map.surfaceDim,
    surface: map.surface,
    surfaceContainerLowest: map.surfaceDim,
    surfaceContainerLow: map.surfaceLow,
    surfaceContainer: map.surfaceContainer,
    surfaceContainerHigh: map.surfaceHigh,
    surfaceContainerHighest: map.surfaceHighest,
    onSurface: map.onSurface,
    onSurfaceVariant: map.onSurfaceVariant,
    outline: map.outline,
    outlineVariant: map.outlineVariant,
    inverseSurface: map.inverseSurface,
    inverseOnSurface: map.inverseOnSurface,
    scrim: map.scrim,
  };
}

function buildAtmosphereSpec() {
  const current = settingsState;
  if (!current || !current.enabled) return { enabled: false };

  const palette = PALETTES[current.theme] || null;
  const snowColors = palette?.snow || {
    color: '#ffffff',
    secondaryColor: '#cbeaff',
    lightColor: '#5cb3f2',
    lightSecondaryColor: '#ffffff',
  };
  const showGarland = current.decor === 'all' || current.decor === 'garland';
  const snowActive = current.snowOnSite || current.snowOnChat || current.snowOnShell;

  if (!snowActive && !showGarland && !palette) {
    return { enabled: false };
  }

  return {
    enabled: true,
    targets: {
      site: current.snowOnSite,
      chat: current.snowOnChat,
      shell: current.snowOnShell,
      frames: true,
    },
    zone: current.snowZone,
    particles: {
      enabled: snowActive,
      texture: current.snowTexture,
      density: current.snowDensity,
      size: current.snowSize,
      sizeSpread: current.snowSizeSpread,
      scatter: current.snowScatter,
      opacity: current.snowOpacity,
      opacitySpread: current.snowOpacitySpread,
      gravity: current.snowGravity,
      wind: current.snowWind,
      turbulence: current.snowTurbulence,
      spin: current.snowSpin,
      glow: 35,
      cursor: current.snowCursor,
      ...snowColors,
    },
    garland: {
      enabled: showGarland,
      opacity: 0.95,
      twinkle: true,
      style: palette?.garlandStyle || 'classic',
    },
    shellPalette: palette
      ? {
          dark: buildShellPaletteTokens(palette.dark),
          light: buildShellPaletteTokens(palette.light),
        }
      : null,
    reduceMotion: current.reduceMotion,
  };
}

async function applyOnce() {
  if (deactivated) return;
  if (!settingsState) readSettings(octo.settings.get());

  const css = buildCss();
  if (!css) {
    if (cssApplied || lastCss) {
      try {
        await octo.page.removeCSS(CSS_ID);
        lastCss = '';
        cssApplied = false;
      } catch {
        /* ignore */
      }
    }
  } else if (!cssApplied || css !== lastCss) {
    try {
      await octo.page.setCSS(CSS_ID, css, { targets: ['page', 'chat', 'frames'] });
      if (deactivated) {
        await octo.page.removeCSS(CSS_ID).catch(() => {});
        return;
      }
      lastCss = css;
      cssApplied = true;
    } catch (error) {
      cssApplied = false;
      const msg = error && error.message ? String(error.message) : String(error || '');
      if (!msg.includes('Страница ещё не готова') && !msg.includes('Нет разрешения page:css')) {
        octo.log('Не удалось применить новогодние стили:', msg);
      }
    }
  }

  if (deactivated) return;
  const spec = buildAtmosphereSpec();
  const json = JSON.stringify(spec);
  if (json !== lastAtmosphereJson) {
    try {
      if (spec.enabled) {
        await octo.ui.atmosphere.set(spec);
        if (deactivated) {
          await octo.ui.atmosphere.clear().catch(() => {});
          return;
        }
      } else {
        await octo.ui.atmosphere.clear();
      }
      lastAtmosphereJson = json;
    } catch (error) {
      const msg = error && error.message ? String(error.message) : String(error || '');
      if (!msg.includes('Нет разрешения ui:atmosphere')) {
        octo.log('Не удалось обновить атмосферу:', msg);
      }
    }
  }
}

async function applyAll() {
  if (applying) {
    applyAgain = true;
    return;
  }
  applying = true;
  try {
    do {
      applyAgain = false;
      await applyOnce();
    } while (applyAgain && !deactivated);
  } finally {
    applying = false;
  }
}

function scheduleApply() {
  if (applyTimer) clearTimeout(applyTimer);
  applyTimer = setTimeout(() => {
    applyTimer = null;
    applyAll();
  }, 120);
}

function paletteBadge(themeId) {
  if (themeId === 'none') return 'Выкл';
  return PALETTES[themeId]?.badge || 'Мороз';
}

function paletteLabel(themeId) {
  if (themeId === 'none') return 'Стандартная тема';
  return PALETTES[themeId]?.label || 'Морозная ночь';
}

async function syncPanelRowBadge() {
  if (!settingsState) return;
  await octo.ui
    .updatePanelRow(PANEL_ROW_ID, {
      badge: settingsState.enabled ? paletteBadge(settingsState.theme) : 'Выкл',
    })
    .catch(() => {});
}

async function cyclePalette() {
  if (!settingsState) readSettings(octo.settings.get());
  const currentIndex = THEME_ORDER.indexOf(settingsState.theme);
  const nextTheme = THEME_ORDER[(currentIndex + 1) % THEME_ORDER.length];
  if (!settingsState.enabled) {
    await octo.settings.set('enabled', true);
  }
  await octo.settings.set('theme', nextTheme);
  await octo.notify(`Зимняя палитра: ${paletteLabel(nextTheme)}`);
}

async function toggleSnow() {
  if (!settingsState) readSettings(octo.settings.get());
  const anyOn = settingsState.snowOnSite || settingsState.snowOnChat || settingsState.snowOnShell;
  if (anyOn) {
    savedSnowTargets = {
      site: settingsState.snowOnSite,
      chat: settingsState.snowOnChat,
      shell: settingsState.snowOnShell,
    };
    suppressSaveTargets = true;
    try {
      if (settingsState.snowOnSite) await octo.settings.set('snow_on_site', false);
      if (settingsState.snowOnChat) await octo.settings.set('snow_on_chat', false);
      if (settingsState.snowOnShell) await octo.settings.set('snow_on_shell', false);
    } finally {
      if (suppressSaveTimer) clearTimeout(suppressSaveTimer);
      suppressSaveTimer = setTimeout(() => {
        suppressSaveTimer = null;
        suppressSaveTargets = false;
      }, 250);
    }
    await octo.notify('Снегопад выключен');
    return;
  }

  if (!settingsState.enabled) await octo.settings.set('enabled', true);
  const restore =
    savedSnowTargets.site || savedSnowTargets.chat || savedSnowTargets.shell
      ? { ...savedSnowTargets }
      : { site: true, chat: true, shell: true };
  suppressSaveTargets = true;
  try {
    if (restore.site !== settingsState.snowOnSite) {
      await octo.settings.set('snow_on_site', restore.site);
    }
    if (restore.chat !== settingsState.snowOnChat) {
      await octo.settings.set('snow_on_chat', restore.chat);
    }
    if (restore.shell !== settingsState.snowOnShell) {
      await octo.settings.set('snow_on_shell', restore.shell);
    }
  } finally {
    if (suppressSaveTimer) clearTimeout(suppressSaveTimer);
    suppressSaveTimer = setTimeout(() => {
      suppressSaveTimer = null;
      suppressSaveTargets = false;
    }, 250);
  }
  await octo.notify('Снегопад включён');
}

octo.onActivate(async () => {
  deactivated = false;
  lastAtmosphereJson = '';
  readSettings(octo.settings.get());
  try {
    const currentTheme = await octo.theme.get();
    if (currentTheme && typeof currentTheme === 'object') {
      themeInfo = {
        dark: currentTheme.dark !== false,
        amoled: Boolean(currentTheme.amoled),
      };
    }
  } catch {
    /* оставляем значения по умолчанию */
  }

  await octo.commands
    .add({
      id: CMD_TOGGLE_SNOW,
      title: 'Новогодний интерфейс: вкл/выкл снег',
      description: 'Быстро включает или убирает падающие снежинки.',
      run: toggleSnow,
    })
    .catch(() => {});

  await octo.commands
    .add({
      id: CMD_NEXT_PALETTE,
      title: 'Новогодний интерфейс: следующая палитра',
      description: 'Переключает зимнюю палитру оформления.',
      run: cyclePalette,
    })
    .catch(() => {});

  await octo.ui
    .panelRow({
      id: PANEL_ROW_ID,
      label: 'Новогодняя палитра',
      description: 'Переключить зимнюю палитру оформления TikTok.',
      badge: settingsState.enabled ? paletteBadge(settingsState.theme) : 'Выкл',
      run: cyclePalette,
    })
    .catch(() => {});
});

octo.onPageReady(() => {
  if (!settingsState) readSettings(octo.settings.get());
  scheduleApply();
});

octo.onThemeChange((next) => {
  if (!next || typeof next !== 'object') return;
  const nextDark = next.dark !== false;
  const nextAmoled = Boolean(next.amoled);
  if (nextDark === themeInfo.dark && nextAmoled === themeInfo.amoled) return;
  themeInfo = { dark: nextDark, amoled: nextAmoled };
  scheduleApply();
});

octo.onSettingsChange((values) => {
  readSettings(values);
  syncPanelRowBadge();
  scheduleApply();
});

octo.onDeactivate(async () => {
  deactivated = true;
  if (applyTimer) clearTimeout(applyTimer);
  applyTimer = null;
  if (suppressSaveTimer) clearTimeout(suppressSaveTimer);
  suppressSaveTimer = null;
  suppressSaveTargets = false;
  applyAgain = false;
  cssApplied = false;
  lastCss = '';
  lastAtmosphereJson = '';
  await octo.commands.remove(CMD_TOGGLE_SNOW).catch(() => {});
  await octo.commands.remove(CMD_NEXT_PALETTE).catch(() => {});
  await octo.ui.removePanelRow(PANEL_ROW_ID).catch(() => {});
  await octo.ui.atmosphere.clear().catch(() => {});
  await octo.page.removeCSS(CSS_ID).catch(() => {});
});
