/* Ранняя тема: ставится до первой отрисовки, чтобы не было вспышки цвета. */
(function boot() {
  'use strict';
  const root = document.documentElement;
  let mode = 'system';
  let paletteId = 'octo-lavender';
  try {
    mode = localStorage.getItem('octo-site-theme') || 'system';
    paletteId = localStorage.getItem('octo-site-palette') || 'octo-lavender';
  } catch (_) {}

  const kebab = (key) => key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
  const media = window.matchMedia('(prefers-color-scheme: light)');

  function resolveScheme(value) {
    if (value === 'light' || value === 'dark') return value;
    return media.matches ? 'light' : 'dark';
  }

  function apply(nextMode, nextPalette) {
    const list = window.OCTO_PALETTES || [];
    const palette = list.find((item) => item.id === nextPalette) || list[0];
    const scheme = resolveScheme(nextMode);
    root.dataset.scheme = scheme;
    root.dataset.mode = nextMode;
    root.style.colorScheme = scheme;
    if (!palette) return;
    root.dataset.palette = palette.id;
    const tokens = palette[scheme];
    for (const key of Object.keys(tokens)) {
      root.style.setProperty(`--md-${kebab(key)}`, tokens[key]);
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', tokens.surface);
  }

  window.OctoTheme = { apply, resolveScheme, media };
  apply(mode, paletteId);
})();
