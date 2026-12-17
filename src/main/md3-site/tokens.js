'use strict';

const { DEFAULT_PALETTE, getPaletteTokens, getIridescentCssTokens } = require('../md3-palettes');
const { MD3_ATTR, AMOLED_ATTR, RAINBOW_ATTR, SCOPE_THM } = require('./constants');

const DARK_TOKENS = getPaletteTokens(DEFAULT_PALETTE, true);
const LIGHT_TOKENS = getPaletteTokens(DEFAULT_PALETTE, false);

function parseSrgbColor(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const hex6 = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex6) {
    const n = parseInt(hex6[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const hex3 = /^#([0-9a-f]{3})$/i.exec(s);
  if (hex3) {
    const h = hex3[1];
    return {
      r: parseInt(h[0] + h[0], 16),
      g: parseInt(h[1] + h[1], 16),
      b: parseInt(h[2] + h[2], 16),
      a: 1,
    };
  }
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(
    s,
  );
  if (rgba) {
    return {
      r: Math.round(Number(rgba[1])),
      g: Math.round(Number(rgba[2])),
      b: Math.round(Number(rgba[3])),
      a: rgba[4] !== undefined ? Number(rgba[4]) : 1,
    };
  }
  return null;
}

function formatRgba(r, g, b, a) {
  const alpha = Math.max(0, Math.min(1, Math.round(a * 1000) / 1000));
  if (alpha >= 1) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function mixAlpha(color, pct) {
  const parsed = parseSrgbColor(color);
  if (parsed) {
    return formatRgba(parsed.r, parsed.g, parsed.b, parsed.a * (pct / 100));
  }
  if (typeof color === 'string' && color.startsWith('oklch(') && !color.includes('/')) {
    return `${color.slice(0, -1)} / ${(pct / 100).toFixed(2)})`;
  }
  return `color-mix(in srgb, ${color} ${pct}%, transparent)`;
}

function buildTokenLookup(tokens) {
  return {
    '--octo-md-primary': tokens.primary,
    '--octo-md-on-primary': tokens.onPrimary,
    '--octo-md-primary-container': tokens.primaryContainer,
    '--octo-md-on-primary-container': tokens.onPrimaryContainer,
    '--octo-md-secondary': tokens.secondary,
    '--octo-md-on-secondary': tokens.onSecondary,
    '--octo-md-secondary-container': tokens.secondaryContainer,
    '--octo-md-on-secondary-container': tokens.onSecondaryContainer,
    '--octo-md-tertiary': tokens.tertiary,
    '--octo-md-on-tertiary': tokens.onTertiary,
    '--octo-md-tertiary-container': tokens.tertiaryContainer,
    '--octo-md-on-tertiary-container': tokens.onTertiaryContainer,
    '--octo-md-surface-dim': tokens.surfaceDim,
    '--octo-md-surface': tokens.surface,
    '--octo-md-surface-container-lowest': tokens.surfaceContainerLowest,
    '--octo-md-surface-container-low': tokens.surfaceContainerLow,
    '--octo-md-surface-container': tokens.surfaceContainer,
    '--octo-md-surface-container-high': tokens.surfaceContainerHigh,
    '--octo-md-surface-container-highest': tokens.surfaceContainerHighest,
    '--octo-md-on-surface': tokens.onSurface,
    '--octo-md-on-surface-variant': tokens.onSurfaceVariant,
    '--octo-md-outline': tokens.outline,
    '--octo-md-outline-variant': tokens.outlineVariant,
    '--octo-md-inverse-surface': tokens.inverseSurface,
    '--octo-md-inverse-on-surface': tokens.inverseOnSurface,
  };
}

/**
 * Предвычисляет `color-mix(in srgb, var(--octo-md-*) N%, transparent | var(...))`
 * в статические `rgba(...)`/`rgb(...)` для не-радужных тем: в Blink runtime `color-mix()`
 * с CSS-переменными ломает MatchedPropertiesCache и замедляет RecalcStyle в 3-5 раз.
 */
function resolveStaticColorMix(css, tokens) {
  const lookup = buildTokenLookup(tokens);
  return css.replace(
    /color-mix\(\s*in srgb\s*,\s*var\((--octo-md-[a-z-]+)\)\s+([\d.]+)%\s*,\s*(transparent|var\(--octo-md-[a-z-]+\))\s*\)/gi,
    (full, var1, pctStr, second) => {
      const c1 = parseSrgbColor(lookup[var1]);
      const pct = Number(pctStr);
      if (!c1 || !Number.isFinite(pct)) return full;
      if (second === 'transparent') {
        return formatRgba(c1.r, c1.g, c1.b, c1.a * (pct / 100));
      }
      const m2 = /^var\((--octo-md-[a-z-]+)\)$/i.exec(second);
      const c2 = m2 ? parseSrgbColor(lookup[m2[1]]) : null;
      if (!c2 || c1.a < 1 || c2.a < 1) return full;
      const w = Math.max(0, Math.min(1, pct / 100));
      return formatRgba(
        Math.round(c1.r * w + c2.r * (1 - w)),
        Math.round(c1.g * w + c2.g * (1 - w)),
        Math.round(c1.b * w + c2.b * (1 - w)),
        1,
      );
    },
  );
}

function tokenDeclarations(
  dark,
  paletteId = DEFAULT_PALETTE,
  customTheme = null,
  amoled = false,
  rainbow = false,
) {
  const opts = { amoled: Boolean(dark && amoled) };
  const t = rainbow
    ? getIridescentCssTokens(dark, opts)
    : getPaletteTokens(paletteId, dark, customTheme, opts);
  return `
    color-scheme: ${t.scheme} !important;
    --octo-md-primary: ${t.primary} !important;
    --octo-md-on-primary: ${t.onPrimary} !important;
    --octo-md-primary-container: ${t.primaryContainer} !important;
    --octo-md-on-primary-container: ${t.onPrimaryContainer} !important;
    --octo-md-secondary: ${t.secondary} !important;
    --octo-md-on-secondary: ${t.onSecondary} !important;
    --octo-md-secondary-container: ${t.secondaryContainer} !important;
    --octo-md-on-secondary-container: ${t.onSecondaryContainer} !important;
    --octo-md-tertiary: ${t.tertiary} !important;
    --octo-md-on-tertiary: ${t.onTertiary} !important;
    --octo-md-tertiary-container: ${t.tertiaryContainer} !important;
    --octo-md-on-tertiary-container: ${t.onTertiaryContainer} !important;
    --octo-md-error: ${t.error} !important;
    --octo-md-on-error: ${t.onError} !important;
    --octo-md-error-container: ${t.errorContainer} !important;
    --octo-md-on-error-container: ${t.onErrorContainer} !important;
    --octo-md-surface-dim: ${t.surfaceDim} !important;
    --octo-md-surface: ${t.surface} !important;
    --octo-md-surface-container-lowest: ${t.surfaceContainerLowest} !important;
    --octo-md-surface-container-low: ${t.surfaceContainerLow} !important;
    --octo-md-surface-container: ${t.surfaceContainer} !important;
    --octo-md-surface-container-high: ${t.surfaceContainerHigh} !important;
    --octo-md-surface-container-highest: ${t.surfaceContainerHighest} !important;
    --octo-md-on-surface: ${t.onSurface} !important;
    --octo-md-on-surface-variant: ${t.onSurfaceVariant} !important;
    --octo-md-outline: ${t.outline} !important;
    --octo-md-outline-variant: ${t.outlineVariant} !important;
    --octo-md-inverse-surface: ${t.inverseSurface} !important;
    --octo-md-inverse-on-surface: ${t.inverseOnSurface} !important;
    --octo-md-state-hover: ${t.stateHover} !important;
    --octo-md-state-pressed: ${t.statePressed} !important;
    --octo-md-scrim: ${t.scrim} !important;
    --octo-md-elevation-1: ${t.elevation1} !important;
    --octo-md-elevation-2: ${t.elevation2} !important;
    --octo-md-elevation-3: ${t.elevation3} !important;
    --octo-md-ease: cubic-bezier(0.2, 0, 0, 1);
    --octo-md-motion-scale: 1 !important;

    /* TUX (TikTok UI Kit) — системная перекраска встроенных компонентов */
    --tux-colorBGPrimary: ${t.surface} !important;
    --tux-colorBGSecondary: ${t.surfaceContainerLow} !important;
    --tux-colorBGTertiary: ${t.surfaceContainer} !important;
    --tux-colorBGQuaternary: ${t.surfaceContainerHigh} !important;
    --tux-colorBGView: ${t.surfaceContainerLow} !important;
    --tux-colorBGView2: ${t.surfaceContainer} !important;
    --tux-colorBGReverse: ${t.inverseSurface} !important;
    --tux-colorBGInput: ${t.surfaceContainerHigh} !important;
    --tux-colorBGInput2: ${t.surfaceContainerHighest} !important;
    --tux-colorBGPlaceholderOpaque: ${t.surfaceContainerHigh} !important;
    --tux-colorBGPlaceholderDefault: ${t.surfaceContainer} !important;
    --tux-colorBGCreation: ${t.surfaceContainerLow} !important;
    --tux-colorBGCreation2: ${t.surfaceContainer} !important;
    --tux-colorBGCreation3: ${t.surfaceContainerHigh} !important;
    --tux-colorBGBrand: ${t.primary} !important;
    --tux-colorBGBrand2: ${t.primaryContainer} !important;
    --tux-colorFillBrand: ${t.primary} !important;
    --tux-colorBrand: ${t.primary} !important;
    --tux-colorPrimary: ${t.primary} !important;
    --tux-colorPrimary2: ${t.primary} !important;
    --tux-colorPrimaryTint: ${t.primaryContainer} !important;
    --tux-colorPrimaryOpacity12: ${t.statePressed} !important;
    --tux-colorPrimaryOpacity8: ${t.stateHover} !important;
    --tux-colorLink: ${t.primary} !important;
    --tux-colorTextBrand: ${t.primary} !important;
    --tux-colorAssistColorRed: ${t.primary} !important;
    --tux-colorAssistColorBlue: ${t.primary} !important;
    --tux-colorSecondary: ${t.secondary} !important;
    --tux-colorTextPrimary: ${t.onSurface} !important;
    --tux-colorTextSecondary: ${t.onSurfaceVariant} !important;
    --tux-colorTextTertiary: ${t.onSurfaceVariant} !important;
    --tux-colorTextQuaternary: ${t.onSurfaceVariant} !important;
    --tux-colorTextPrimaryInverse: ${t.inverseOnSurface} !important;
    --tux-colorTextConstWhite: #ffffff !important;
    --tux-colorLinePrimary: ${t.outlineVariant} !important;
    --tux-colorLineSecondary: ${t.outlineVariant} !important;
    --tux-colorLineInput: ${t.outline} !important;
    --tux-colorSDPrimary: ${t.scrim} !important;
    --tux-colorSDSecondary: ${t.scrim} !important;
    --tux-colorToast: ${t.inverseSurface} !important;
    --ui-bg-primary: ${t.surface} !important;
    --ui-bg-secondary: ${t.surfaceContainerLow} !important;
    --ui-text-primary: ${t.onSurface} !important;
    --ui-text-secondary: ${t.onSurfaceVariant} !important;
    --ui-color-primary: ${t.primary} !important;

    /* live_new / Tailwind v4 & TUX v2 (Трансляции) */
    --bg-base: ${t.surfaceContainerLow} !important;
    --bg-creation: ${t.surfaceContainerLow} !important;
    --bg-primary: ${t.surfaceContainerLow} !important;
    --bg-secondary-2: ${t.surfaceContainer} !important;
    --bg-tertiary: ${t.surfaceContainer} !important;
    --bg-quaternary: ${t.surfaceContainerHigh} !important;
    --bg-quinary: ${t.surfaceContainerHighest} !important;
    --bg-view: ${t.surfaceContainerLow} !important;
    --bg-input: ${t.surfaceContainerHigh} !important;
    --bg-input-2: ${t.surfaceContainer} !important;
    --bg-inverse-3: ${mixAlpha(t.surfaceContainerHigh, 78)} !important;
    --BG-Dark-BGLevitation: ${t.surfaceContainerHigh} !important;
    --primary: ${t.primary} !important;
    --primary-2: ${t.onSurface} !important;
    --live-color-start: ${t.primary} !important;
    --live-color-end: ${t.secondary} !important;
    --text-primary: ${t.onSurface} !important;
    --text-secondary: ${t.onSurfaceVariant} !important;
    --text-tertiary: ${t.onSurfaceVariant} !important;
    --text-tertiary-2: ${t.onSurfaceVariant} !important;
    --text-tertiary-alt: ${t.onSurfaceVariant} !important;
    --text-quaternary: ${t.onSurfaceVariant} !important;
    --text-reverse: ${t.onSurface} !important;
    --text-reverse-2: ${t.onSurfaceVariant} !important;
    --const-text-primary: #ffffff !important;
    --line-primary: ${mixAlpha(t.outlineVariant, 45)} !important;
    --line-primary-2: ${mixAlpha(t.outlineVariant, 55)} !important;
    --line-secondary: ${mixAlpha(t.outlineVariant, 42)} !important;
    --line-reverse-2: ${mixAlpha(t.outlineVariant, 42)} !important;
    --ui-page-flat-1: ${t.surface} !important;
    --ui-page-flat-2: ${t.surfaceContainerLow} !important;
    --ui-page-flat-3: ${t.surfaceContainer} !important;
    --ui-page-grouped-1: ${t.surface} !important;
    --ui-page-grouped-2: ${t.surfaceContainerLow} !important;
    --ui-page-grouped-3: ${t.surfaceContainer} !important;
    --ui-sheet-flat-1: ${t.surfaceContainerLow} !important;
    --ui-sheet-flat-2: ${t.surfaceContainer} !important;
    --ui-sheet-flat-3: ${t.surfaceContainerHigh} !important;
    --ui-sheet-grouped-1: ${t.surfaceContainerLow} !important;
    --ui-sheet-grouped-2: ${t.surfaceContainer} !important;
    --ui-sheet-grouped-3: ${t.surfaceContainerHigh} !important;
    --ui-shape-primary: ${t.primary} !important;
    --ui-shape-primary-2: ${mixAlpha(t.primary, 60)} !important;
    --ui-shape-primary-3: ${mixAlpha(t.primary, 42)} !important;
    --ui-shape-primary-4: ${mixAlpha(t.primary, 24)} !important;
    --ui-shape-text-1-on-primary: ${t.onPrimary} !important;
    --ui-shape-neutral: ${t.surfaceContainerHigh} !important;
    --ui-shape-neutral-2: ${mixAlpha(t.onSurface, 24)} !important;
    --ui-shape-neutral-3: ${mixAlpha(t.onSurface, 14)} !important;
    --ui-shape-neutral-4: ${mixAlpha(t.onSurface, 8)} !important;
    --ui-shape-text-1-on-neutral: ${t.onSurface} !important;
    --ui-text-1: ${t.onSurface} !important;
    --ui-text-1-display: ${t.onSurface} !important;
    --ui-text-2: ${t.onSurfaceVariant} !important;
    --ui-text-3: ${t.onSurfaceVariant} !important;
    --ui-text-placeholder: ${t.onSurfaceVariant} !important;
    --ui-text-primary: ${t.primary} !important;
    --ui-text-primary-display: ${t.primary} !important;
    --tux-v2-color-ui-page-flat-1: ${t.surface} !important;
    --tux-v2-color-ui-page-flat-2: ${t.surfaceContainerLow} !important;
    --tux-v2-color-ui-page-flat-3: ${t.surfaceContainer} !important;
    --tux-v2-color-ui-page-grouped-1: ${t.surface} !important;
    --tux-v2-color-ui-page-grouped-2: ${t.surfaceContainerLow} !important;
    --tux-v2-color-ui-page-grouped-3: ${t.surfaceContainer} !important;
    --tux-v2-color-ui-sheet-flat-1: ${t.surfaceContainerLow} !important;
    --tux-v2-color-ui-sheet-flat-2: ${t.surfaceContainer} !important;
    --tux-v2-color-ui-sheet-flat-3: ${t.surfaceContainerHigh} !important;
    --tux-v2-color-ui-sheet-grouped-1: ${t.surfaceContainerLow} !important;
    --tux-v2-color-ui-sheet-grouped-2: ${t.surfaceContainer} !important;
    --tux-v2-color-ui-sheet-grouped-3: ${t.surfaceContainerHigh} !important;
    --tux-v2-color-ui-sheet-backdrop-1: ${t.scrim} !important;
    --tux-v2-color-ui-sheet-backdrop-2: ${mixAlpha(t.scrim, 72)} !important;
    --tux-v2-color-ui-shape-primary: ${t.primary} !important;
    --tux-v2-color-ui-shape-primary-2: ${mixAlpha(t.primary, 60)} !important;
    --tux-v2-color-ui-shape-primary-3: ${mixAlpha(t.primary, 42)} !important;
    --tux-v2-color-ui-shape-primary-4: ${mixAlpha(t.primary, 24)} !important;
    --tux-v2-color-ui-shape-text-1-on-primary: ${t.onPrimary} !important;
    --tux-v2-color-ui-shape-text-2-on-primary: ${t.onPrimaryContainer} !important;
    --tux-v2-color-ui-shape-neutral: ${t.surfaceContainerHigh} !important;
    --tux-v2-color-ui-shape-neutral-2: ${mixAlpha(t.onSurface, 24)} !important;
    --tux-v2-color-ui-shape-neutral-3: ${mixAlpha(t.onSurface, 14)} !important;
    --tux-v2-color-ui-shape-neutral-4: ${mixAlpha(t.onSurface, 8)} !important;
    --tux-v2-color-ui-shape-text-1-on-neutral: ${t.onSurface} !important;
    --tux-v2-color-ui-text-1: ${t.onSurface} !important;
    --tux-v2-color-ui-text-1-display: ${t.onSurface} !important;
    --tux-v2-color-ui-text-2: ${t.onSurfaceVariant} !important;
    --tux-v2-color-ui-text-3: ${t.onSurfaceVariant} !important;
    --tux-v2-color-ui-text-placeholder: ${t.onSurfaceVariant} !important;
    --tux-v2-color-ui-text-primary: ${t.primary} !important;
    --tux-v2-color-ui-text-primary-display: ${t.primary} !important;
    --tux-v2-color-misc-toast-background: ${t.inverseSurface} !important;
    --tux-v2-color-misc-tooltip-background: ${t.inverseSurface} !important;
    --tux-v2-color-misc-tooltip-text-1: ${t.inverseOnSurface} !important;
    --tux-v2-color-brand-tiktok-background: ${t.surface} !important;
    --tux-v2-color-brand-tiktok-neutral-background: ${t.surface} !important;
    --tux-v2-color-brand-tiktok-neutral-foreground: ${t.onSurface} !important;
    --tux-v2-color-brand-tiktok-razzmatazz: ${t.primary} !important;
    --tux-v2-color-brand-tiktok-splash: ${t.secondary} !important;
    --tux-v2-color-live-brand-1: ${t.primary} !important;
    --tux-v2-color-live-brand-2: ${t.secondary} !important;
    --tux-v2-color-live-foundation-background-1: ${mixAlpha(t.surfaceContainer, 78)} !important;
    --tux-v2-color-live-foundation-shape-1: ${mixAlpha(t.surfaceContainerHigh, 72)} !important;
    --tux-v2-color-live-foundation-shape-2: ${t.surfaceContainerHigh} !important;
    --tux-v2-color-live-revenue-recharge-shape-1: ${t.surfaceContainerHigh} !important;
    --tux-v2-color-live-revenue-recharge-shape-2: ${mixAlpha(t.surfaceContainerHigh, 76)} !important;

    /* Semi / Arco Design (Business Suite, Studio, web_dm) */
    --semi-color-bg-0: ${t.surface} !important;
    --semi-color-bg-1: ${t.surfaceContainerLow} !important;
    --semi-color-bg-2: ${t.surfaceContainer} !important;
    --semi-color-bg-3: ${t.surfaceContainerHigh} !important;
    --semi-color-bg-4: ${t.surfaceContainerHighest} !important;
    --semi-color-fill-0: ${t.surfaceContainer} !important;
    --semi-color-fill-1: ${t.surfaceContainerHigh} !important;
    --semi-color-fill-2: ${t.surfaceContainerHighest} !important;
    --semi-color-text-0: ${t.onSurface} !important;
    --semi-color-text-1: ${t.onSurfaceVariant} !important;
    --semi-color-text-2: ${t.onSurfaceVariant} !important;
    --semi-color-text-3: ${t.onSurfaceVariant} !important;
    --semi-color-primary: ${t.primary} !important;
    --semi-color-primary-hover: ${t.primary} !important;
    --semi-color-primary-active: ${t.primary} !important;
    --semi-color-link: ${t.secondary} !important;
    --semi-color-border: ${t.outlineVariant} !important;
    --color-bg-1: ${t.surface} !important;
    --color-bg-2: ${t.surfaceContainerLow} !important;
    --color-bg-3: ${t.surfaceContainer} !important;
    --color-bg-4: ${t.surfaceContainerHigh} !important;
    --color-bg-5: ${t.surfaceContainerHighest} !important;
    --color-fill-1: ${t.surfaceContainer} !important;
    --color-fill-2: ${t.surfaceContainerHigh} !important;
    --color-fill-3: ${t.surfaceContainerHighest} !important;
    --color-border: ${t.outlineVariant} !important;
    --color-border-1: ${t.outlineVariant} !important;
    --color-border-2: ${t.outlineVariant} !important;
    --color-text-1: ${t.onSurface} !important;
    --color-text-2: ${t.onSurfaceVariant} !important;
    --color-text-3: ${t.onSurfaceVariant} !important;
    --color-background-primary: ${t.surface} !important;
    --color-background-secondary: ${t.surfaceContainerLow} !important;
    --color-text-primary: ${t.onSurface} !important;
    --color-text-secondary: ${t.onSurfaceVariant} !important;
  `;
}

function expressiveBg(
  dark = true,
  paletteId = DEFAULT_PALETTE,
  customTheme = null,
  amoled = false,
  rainbow = false,
) {
  if (rainbow) {
    return `
      radial-gradient(520px 360px at 18% 22%, color-mix(in srgb, var(--octo-md-primary) 13%, transparent), transparent 70%),
      radial-gradient(460px 340px at 84% 76%, color-mix(in srgb, var(--octo-md-primary-container) 36%, transparent), transparent 72%)
    `;
  }
  const t = getPaletteTokens(paletteId, dark, customTheme, { amoled: Boolean(dark && amoled) });
  const c1 = encodeURIComponent(t.primaryContainer);
  const c2 = encodeURIComponent(t.primary);
  const c3 = encodeURIComponent(t.tertiary);
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1440 900' fill='none'%3E%3Crect x='250' y='96' width='220' height='98' rx='49' transform='rotate(-18 360 145)' fill='${c1}' fill-opacity='0.34'/%3E%3Cpath d='M335 560c22-40 78-40 100 0 18 32 58 39 85 15 34-30 90-2 85 45-4 36 25 66 60 63 46-4 75 50 45 85-24 28-16 68 15 85 40 22 40 78 0 100-32 18-39 58-15 85 30 34 2 90-45 85-36-4-66 25-63 60 4 46-50 75-85 45-28-24-68-16-85 15-22 40-78 40-100 0-18-32-58-39-85-15-34 30-90 2-85-45 4-36-25-66-60-63-46 4-75-50-45-85 24-28 16-68-15-85-40-22-40-78 0-100 32-18 39-58 15-85-30-34-2-90 45-85 36 4 66-25 63-60-4-46 50-75 85-45 28 24 68 16 85-15Z' fill='${c2}' fill-opacity='0.065'/%3E%3Cpath d='M1040 110q11 58 69 69-58 11-69 69-11-58-69-69 58-11 69-69Z' fill='${c3}' fill-opacity='0.065'/%3E%3Crect x='1100' y='240' width='200' height='200' rx='58' transform='rotate(22 1200 340)' fill='${c1}' fill-opacity='0.24'/%3E%3Cpath d='M1190 610c14-26 50-26 64 0 12 21 38 25 56 10 22-20 59-1 55 29-3 24 16 43 40 41 30-3 49 33 29 56-16 18-11 44 10 55 26 14 26 50 0 64-21 12-25 38-10 56 20 22 1 59-29 55-24-3-43 16-41 40 3 30-33 49-56 29-18-16-44-11-55 10-14 26-50 26-64 0-12-21-38-25-56-10-22 20-59 1-55-29 3-24-16-43-40-41-30 3-49-33-29-56 16-18 11-44-10-55-26-14-26-50 0-64 21-12 25-38 10-56-20-22-1-59 29-55 24 3 43-16 41-40-3-30 33-49 56-29 18 16 44 11 55-10Z' fill='${c2}' fill-opacity='0.075'/%3E%3Crect x='230' y='340' width='90' height='42' rx='21' transform='rotate(32 275 361)' stroke='${c2}' stroke-opacity='0.14' stroke-width='2'/%3E%3Cpath d='M950 510q7 34 41 41-34 7-41 41-7-34-41-41 34-7 41-41Z' fill='${c2}' fill-opacity='0.1'/%3E%3C/svg%3E")`;
}

function baseCanvasCss(
  dark = true,
  paletteId = DEFAULT_PALETTE,
  customTheme = null,
  amoled = false,
  rainbow = false,
) {
  const bgLayer = expressiveBg(dark, paletteId, customTheme, amoled, rainbow);
  return `
  /* --- Базовый холст, MD3 Expressive фигуры фона и выделение --------------- */
  :where(html, body) {
    background-color: var(--octo-md-surface) !important;
    color: var(--octo-md-on-surface) !important;
  }

  ::selection {
    background-color: var(--octo-md-primary-container) !important;
    color: var(--octo-md-on-primary-container) !important;
  }

  #app,
  #root {
    background-color: transparent !important;
    background-image: none !important;
    color: var(--octo-md-on-surface) !important;
  }

  body {
    isolation: isolate !important;
    background-image: none !important;
  }

  body::before {
    content: '' !important;
    position: fixed !important;
    inset: 0 !important;
    z-index: -1 !important;
    pointer-events: none !important;
    transform: translateZ(0) !important;
    contain: paint style !important;
    background-image:
      ${bgLayer},
      radial-gradient(640px 440px at 26% 14%, color-mix(in srgb, var(--octo-md-primary) 12%, transparent), transparent 70%),
      radial-gradient(580px 420px at 76% 84%, color-mix(in srgb, var(--octo-md-primary-container) 34%, transparent), transparent 72%) !important;
    background-repeat: no-repeat, no-repeat, no-repeat !important;
    background-size: cover, auto, auto !important;
    background-position: center, center, center !important;
  }

  [${MD3_ATTR}="light"] body::before {
    background-image:
      ${bgLayer},
      radial-gradient(640px 440px at 26% 14%, color-mix(in srgb, var(--octo-md-primary) 14%, transparent), transparent 70%),
      radial-gradient(580px 420px at 76% 84%, color-mix(in srgb, var(--octo-md-primary-container) 55%, transparent), transparent 72%) !important;
  }

  [${MD3_ATTR}="dark"][${AMOLED_ATTR}="true"] body {
    background-color: #000000 !important;
    background-image: none !important;
  }

  [${MD3_ATTR}="dark"][${AMOLED_ATTR}="true"] body::before {
    display: none !important;
    background-image: none !important;
  }

  html[data-octo-low-spec="1"] {
    --octo-md-motion-scale: 0 !important;
  }

  html[data-octo-low-spec="1"] body::before {
    display: none !important;
    background-image: none !important;
  }

  video {
    background-color: transparent !important;
    background-image: none !important;
  }
`;
}

/**
 * Длительность перехода скина. Умножается на `--octo-md-motion-scale`, который
 * при системной настройке «Уменьшить движение» становится `0`: правила скина
 * объявлены с `!important` и высокой специфичностью, поэтому общее правило
 * `* { transition-duration }` их бы не перекрыло.
 */
function motion(seconds) {
  return `calc(${seconds}s * var(--octo-md-motion-scale, 1))`;
}

function reducedMotionCss(selector) {
  return `
    @media (prefers-reduced-motion: reduce) {
      ${selector} {
        --octo-md-motion-scale: 0 !important;
      }
    }
  `;
}

const TOKEN_ROOTS = `
    :root,
    html,
    body,
    [data-theme],
    [data-tux-theme],
    [data-tux-color-scheme],
    [${SCOPE_THM}],
    [${MD3_ATTR}]`;

function rainbowPerformanceCss(
  dark = true,
  paletteId = DEFAULT_PALETTE,
  customTheme = null,
  amoled = false,
) {
  const bgLayer = expressiveBg(dark, paletteId, customTheme, amoled, true);
  return `
    html[${RAINBOW_ATTR}="true"] {
      --octo-md-motion-scale: 0 !important;
    }
    html[${RAINBOW_ATTR}="true"] body::before {
      background-image: ${bgLayer} !important;
    }
    html[${RAINBOW_ATTR}="true"][${AMOLED_ATTR}="true"] body::before {
      display: none !important;
      background-image: none !important;
    }
  `;
}

function stableSerialize(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableSerialize(value[k])}`)
    .join(',')}}`;
}

function memoizeBounded(cache, limit, key, compute) {
  if (cache.has(key)) return cache.get(key);
  const value = compute();
  if (cache.size >= limit) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(key, value);
  return value;
}

function cssCacheKey(dark, paletteId, customTheme, amoled, rainbow) {
  return `${dark ? 1 : 0}|${String(paletteId ?? '')}|${dark && amoled ? 1 : 0}|${rainbow ? 1 : 0}|${stableSerialize(customTheme)}`;
}

module.exports = {
  DEFAULT_PALETTE,
  DARK_TOKENS,
  LIGHT_TOKENS,
  TOKEN_ROOTS,
  getPaletteTokens,
  resolveStaticColorMix,
  tokenDeclarations,
  expressiveBg,
  baseCanvasCss,
  motion,
  reducedMotionCss,
  rainbowPerformanceCss,
  stableSerialize,
  memoizeBounded,
  cssCacheKey,
};
