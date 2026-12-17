'use strict';

/**
 * Единый движок декоративной атмосферы (частицы/снег, гирлянда, сезонные токены).
 *
 * Работает одинаково в оболочке приложения (`src/renderer/index.html`) и на
 * страницах TikTok / бокового чата: принимает только проверенный JSON-конфиг
 * из main-процесса и не исполняет код плагина напрямую.
 */
(() => {
  if (window.__octoAtmosphereApi) {
    window.octoAtmosphere = window.__octoAtmosphereApi;
    return;
  }

  const CANVAS_ID = 'octo-atmosphere-canvas';
  const GARLAND_ID = 'octo-atmosphere-garland';
  const BODY_VAR_KEYS = [
    '--md-primary',
    '--md-on-primary',
    '--md-primary-container',
    '--md-on-primary-container',
    '--md-secondary',
    '--md-on-secondary',
    '--md-secondary-container',
    '--md-on-secondary-container',
    '--md-tertiary',
    '--md-on-tertiary',
    '--md-tertiary-container',
    '--md-on-tertiary-container',
    '--md-surface-dim',
    '--md-surface',
    '--md-surface-container-lowest',
    '--md-surface-container-low',
    '--md-surface-container',
    '--md-surface-container-high',
    '--md-surface-container-highest',
    '--md-on-surface',
    '--md-on-surface-variant',
    '--md-outline',
    '--md-outline-variant',
    '--md-inverse-surface',
    '--md-inverse-on-surface',
    '--md-state-hover',
    '--md-state-pressed',
    '--md-scrim',
    '--bg',
    '--bar-top',
    '--bar-bottom',
    '--fg',
    '--muted',
    '--muted-strong',
    '--hover',
    '--line',
    '--field',
  ];

  const PALETTE_TOKEN_MAP = {
    primary: '--md-primary',
    onPrimary: '--md-on-primary',
    primaryContainer: '--md-primary-container',
    onPrimaryContainer: '--md-on-primary-container',
    secondary: '--md-secondary',
    onSecondary: '--md-on-secondary',
    secondaryContainer: '--md-secondary-container',
    onSecondaryContainer: '--md-on-secondary-container',
    tertiary: '--md-tertiary',
    onTertiary: '--md-on-tertiary',
    tertiaryContainer: '--md-tertiary-container',
    onTertiaryContainer: '--md-on-tertiary-container',
    surfaceDim: '--md-surface-dim',
    surface: '--md-surface',
    surfaceContainerLowest: '--md-surface-container-lowest',
    surfaceContainerLow: '--md-surface-container-low',
    surfaceContainer: '--md-surface-container',
    surfaceContainerHigh: '--md-surface-container-high',
    surfaceContainerHighest: '--md-surface-container-highest',
    onSurface: '--md-on-surface',
    onSurfaceVariant: '--md-on-surface-variant',
    outline: '--md-outline',
    outlineVariant: '--md-outline-variant',
    inverseSurface: '--md-inverse-surface',
    inverseOnSurface: '--md-inverse-on-surface',
    scrim: '--md-scrim',
  };

  const hasIpcAtmosphere = Boolean(window.octo && typeof window.octo.onAtmosphere === 'function');
  const isShell = hasIpcAtmosphere && Boolean(document.getElementById('chrome'));
  const motionQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  let config = null;
  let themeState = { dark: true, amoled: false };
  let canvas = null;
  let ctx2d = null;
  let garlandEl = null;
  let garlandAnim = null;
  let garlandKey = '';
  let sprites = [];
  let spriteKey = '';
  let particles = [];
  let rafId = 0;
  let lastTime = 0;
  let elapsed = 0;
  let viewWidth = 0;
  let viewHeight = 0;
  let viewDpr = 1;
  let pointerX = -9999;
  let pointerY = -9999;
  let pointerActive = false;
  let pointerListening = false;
  let zoneRects = [];
  let zoneScanAt = 0;
  let paletteApplied = false;

  function detectDark() {
    if (themeState && typeof themeState.dark === 'boolean') return themeState.dark;
    const ds = document.documentElement?.dataset;
    if (ds?.theme === 'light' || ds?.octoMd3 === 'light') return false;
    return true;
  }

  function detectAmoled() {
    if (themeState && typeof themeState.amoled === 'boolean') return themeState.amoled;
    const ds = document.documentElement?.dataset;
    return ds?.amoled === 'true' || ds?.octoMd3Amoled === 'true';
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function buildGarlandUri(style) {
    const sets = {
      classic: [
        [20, 17, '#ffd166', '#ffe9a8'],
        [60, 15, '#ff4d6d', '#ffa6b6'],
        [100, 18, '#67e8f9', '#bdf5ff'],
        [140, 15, '#4ade80', '#a7f3c4'],
        [180, 17, '#ffd166', '#ffe9a8'],
        [220, 15, '#ff758f', '#ffc2cf'],
        [260, 18, '#7cd4ff', '#cceeff'],
        [300, 15, '#a78bfa', '#ddd6fe'],
      ],
      ice: [
        [20, 17, '#7cd4ff', '#e0f4ff'],
        [60, 15, '#e8f7ff', '#ffffff'],
        [100, 18, '#67e8f9', '#d2fbff'],
        [140, 15, '#93c5fd', '#dbeafe'],
        [180, 17, '#ffd670', '#fff0bf'],
        [220, 15, '#7cd4ff', '#e0f4ff'],
        [260, 18, '#7ef0c2', '#d2fceb'],
        [300, 15, '#e8f7ff', '#ffffff'],
      ],
      gold: [
        [20, 17, '#ffd166', '#fff2c2'],
        [60, 15, '#ffb703', '#ffe599'],
        [100, 18, '#ffe08a', '#ffffff'],
        [140, 15, '#fb8500', '#ffd29d'],
        [180, 17, '#ffd166', '#fff2c2'],
        [220, 15, '#f4a261', '#ffe0c2'],
        [260, 18, '#ffe08a', '#ffffff'],
        [300, 15, '#ffb703', '#ffe599'],
      ],
    };
    const bulbs = sets[style] || sets.classic;
    const bulbNodes = bulbs
      .map(
        ([x, y, fill, core]) =>
          `<circle cx="${x}" cy="${y + 4}" r="8.5" fill="${fill}" opacity="0.25"/>` +
          `<line x1="${x}" y1="${y - 6}" x2="${x}" y2="${y - 1}" stroke="#1a4730" stroke-width="1.4"/>` +
          `<rect x="${x - 2}" y="${y - 2}" width="4" height="3" rx="1" fill="#9fb3c8"/>` +
          `<ellipse cx="${x}" cy="${y + 4}" rx="3.4" ry="4.5" fill="${fill}"/>` +
          `<circle cx="${x - 1}" cy="${y + 2.6}" r="1.2" fill="${core}"/>`,
      )
      .join('');
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="34" viewBox="0 0 320 34" fill="none">` +
      `<path d="M0 3Q40 16 80 5Q120 16 160 5Q200 16 240 5Q280 16 320 3" stroke="#16462d" stroke-width="4.4" stroke-linecap="round"/>` +
      `<path d="M0 3Q40 16 80 5Q120 16 160 5Q200 16 240 5Q280 16 320 3" stroke="#256d47" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="3 4"/>` +
      bulbNodes +
      `</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }

  function applyShellPalette() {
    if (!isShell || !document.body) return;
    const paletteSpec = config?.enabled !== false ? config?.shellPalette : null;
    const dark = detectDark();
    const amoled = dark && detectAmoled();
    const tokens = paletteSpec ? (dark ? paletteSpec.dark : paletteSpec.light) : null;

    if (!tokens || typeof tokens !== 'object') {
      if (paletteApplied) {
        for (const key of BODY_VAR_KEYS) document.body.style.removeProperty(key);
        paletteApplied = false;
      }
      return;
    }

    const bodyStyle = document.body.style;
    for (const key of BODY_VAR_KEYS) bodyStyle.removeProperty(key);
    for (const [tokenKey, cssVar] of Object.entries(PALETTE_TOKEN_MAP)) {
      const value = tokens[tokenKey];
      if (typeof value === 'string' && value) {
        bodyStyle.setProperty(cssVar, value);
      }
    }

    const surface = amoled ? '#000000' : tokens.surface;
    const surfaceLow = amoled ? '#050912' : tokens.surfaceContainerLow || surface;
    const surfaceHigh = tokens.surfaceContainerHigh || tokens.surfaceContainer || surfaceLow;
    if (amoled) {
      bodyStyle.setProperty('--md-surface', '#000000');
      bodyStyle.setProperty('--md-surface-dim', '#000000');
      bodyStyle.setProperty('--md-surface-container-lowest', '#000000');
      bodyStyle.setProperty('--md-surface-container-low', surfaceLow);
    }
    if (surface) bodyStyle.setProperty('--bg', surface);
    if (surfaceLow) {
      bodyStyle.setProperty('--bar-top', surfaceLow);
      bodyStyle.setProperty('--bar-bottom', surfaceLow);
    }
    if (tokens.onSurface) {
      bodyStyle.setProperty('--fg', tokens.onSurface);
      bodyStyle.setProperty(
        '--md-state-hover',
        `color-mix(in srgb, ${tokens.onSurface} 9%, transparent)`,
      );
      bodyStyle.setProperty('--hover', `color-mix(in srgb, ${tokens.onSurface} 9%, transparent)`);
      bodyStyle.setProperty(
        '--md-state-pressed',
        `color-mix(in srgb, ${tokens.onSurface} 14%, transparent)`,
      );
    }
    if (tokens.onSurfaceVariant) {
      bodyStyle.setProperty('--muted', tokens.onSurfaceVariant);
      bodyStyle.setProperty('--muted-strong', tokens.onSurfaceVariant);
    }
    if (tokens.outlineVariant) bodyStyle.setProperty('--line', tokens.outlineVariant);
    if (surfaceHigh) bodyStyle.setProperty('--field', surfaceHigh);
    paletteApplied = true;
  }

  function removeGarland() {
    if (garlandAnim) {
      try {
        garlandAnim.cancel();
      } catch {
        /* анимация уже завершена */
      }
      garlandAnim = null;
    }
    if (garlandEl) {
      garlandEl.remove();
      garlandEl = null;
    }
    garlandKey = '';
  }

  function syncGarland() {
    const g = config?.garland;
    if (!config || config.enabled === false || !g || !g.enabled) {
      removeGarland();
      return;
    }
    const reduced = config.reduceMotion !== false && Boolean(motionQuery && motionQuery.matches);
    const opacity = clamp(Number(g.opacity ?? 0.95), 0.1, 1);
    const twinkle = g.twinkle !== false && !reduced;
    const style = g.style || 'classic';
    const nextKey = `${style}|${opacity.toFixed(2)}|${twinkle ? 1 : 0}|${isShell ? 1 : 0}`;
    if (garlandEl && nextKey === garlandKey) return;
    garlandKey = nextKey;

    if (!garlandEl) {
      garlandEl = document.createElement('div');
      garlandEl.id = GARLAND_ID;
      garlandEl.setAttribute('aria-hidden', 'true');
      (document.body || document.documentElement).appendChild(garlandEl);
    }

    const s = garlandEl.style;
    s.setProperty('position', 'fixed', 'important');
    s.setProperty('top', isShell ? 'var(--chrome-h, 52px)' : '0', 'important');
    s.setProperty('left', '0', 'important');
    s.setProperty('right', '0', 'important');
    s.setProperty('height', '34px', 'important');
    s.setProperty('pointer-events', 'none', 'important');
    s.setProperty('z-index', isShell ? '2147482790' : '2147482910', 'important');
    s.setProperty('background-image', buildGarlandUri(style), 'important');
    s.setProperty('background-repeat', 'repeat-x', 'important');
    s.setProperty('background-position', '0 0', 'important');
    s.setProperty('background-size', '320px 34px', 'important');
    s.setProperty('opacity', String(opacity), 'important');

    if (garlandAnim) {
      try {
        garlandAnim.cancel();
      } catch {
        /* ignore */
      }
      garlandAnim = null;
    }

    if (twinkle && typeof garlandEl.animate === 'function') {
      try {
        garlandAnim = garlandEl.animate(
          [{ opacity: Math.max(0.25, opacity * 0.78) }, { opacity }],
          { duration: 2600, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' },
        );
        if (document.visibilityState === 'hidden') garlandAnim.pause();
      } catch {
        /* fallback without WAAPI */
      }
    }
  }

  function makeSpriteCanvas(sizePx, drawFn) {
    const scale = Math.min(1.25, window.devicePixelRatio || 1);
    const c = document.createElement('canvas');
    c.width = Math.round(sizePx * scale);
    c.height = Math.round(sizePx * scale);
    const g = c.getContext('2d');
    if (g) {
      g.scale(scale, scale);
      drawFn(g, sizePx);
    }
    return c;
  }

  function drawCrystal(g, size, color, glowPx, variant, dark) {
    const cx = size / 2;
    const cy = size / 2;
    const r = size * 0.36;
    g.save();
    g.translate(cx, cy);
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (glowPx > 0) {
      g.shadowColor = dark ? color : 'rgba(40, 110, 180, 0.45)';
      g.shadowBlur = glowPx;
    }

    if (!dark) {
      g.save();
      g.strokeStyle = 'rgba(40, 100, 165, 0.35)';
      g.lineWidth = variant === 2 ? 2.4 : 2.8;
      for (let i = 0; i < 6; i += 1) {
        g.save();
        g.rotate((Math.PI / 3) * i);
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(0, -r);
        g.stroke();
        g.restore();
      }
      g.restore();
    }

    g.lineWidth = variant === 2 ? 1.4 : 1.7;
    for (let i = 0; i < 6; i += 1) {
      g.save();
      g.rotate((Math.PI / 3) * i);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -r);
      // Основная ветка
      const b1 = r * 0.58;
      const l1 = r * 0.32;
      g.moveTo(-l1 * 0.68, -b1 - l1 * 0.65);
      g.lineTo(0, -b1);
      g.lineTo(l1 * 0.68, -b1 - l1 * 0.65);
      if (variant === 0) {
        const b2 = r * 0.32;
        const l2 = r * 0.22;
        g.moveTo(-l2 * 0.65, -b2 - l2 * 0.6);
        g.lineTo(0, -b2);
        g.lineTo(l2 * 0.65, -b2 - l2 * 0.6);
      } else if (variant === 1) {
        g.moveTo(0, -r * 0.4);
        g.lineTo(r * 0.2, -r * 0.28);
      }
      g.stroke();
      g.restore();
    }
    g.beginPath();
    g.arc(0, 0, variant === 2 ? 2.2 : 1.6, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  function drawOrnate(g, size, color, glowPx, variant, dark) {
    const cx = size / 2;
    const cy = size / 2;
    const r = size * 0.38;
    g.save();
    g.translate(cx, cy);
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (glowPx > 0) {
      g.shadowColor = dark ? color : 'rgba(35, 95, 165, 0.45)';
      g.shadowBlur = glowPx;
    }
    g.lineWidth = 1.45;

    // Внутренний шестиугольник
    g.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = (Math.PI / 3) * i;
      const x = Math.cos(a) * r * 0.32;
      const y = Math.sin(a) * r * 0.32;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.stroke();

    for (let i = 0; i < 6; i += 1) {
      g.save();
      g.rotate((Math.PI / 3) * i);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -r);
      g.moveTo(-r * 0.24, -r * 0.72);
      g.lineTo(0, -r * 0.56);
      g.lineTo(r * 0.24, -r * 0.72);
      if (variant % 2 === 0) {
        g.moveTo(0, -r * 0.96);
        g.lineTo(r * 0.1, -r * 0.84);
        g.lineTo(0, -r * 0.74);
        g.lineTo(-r * 0.1, -r * 0.84);
        g.closePath();
      }
      g.stroke();
      g.restore();
    }
    g.restore();
  }

  function drawSoft(g, size, color, glowPx, dark) {
    const cx = size / 2;
    const cy = size / 2;
    const r = size * 0.34 + glowPx * 0.35;
    const grad = g.createRadialGradient(cx, cy, r * 0.08, cx, cy, r);
    grad.addColorStop(0, color);
    grad.addColorStop(0.45, dark ? 'rgba(235, 248, 255, 0.58)' : 'rgba(130, 198, 248, 0.62)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
  }

  function drawStar(g, size, color, glowPx, points, dark) {
    const cx = size / 2;
    const cy = size / 2;
    const outer = size * 0.34;
    const inner = points === 4 ? size * 0.09 : size * 0.14;
    g.save();
    g.translate(cx, cy);
    g.fillStyle = color;
    if (glowPx > 0) {
      g.shadowColor = dark ? color : 'rgba(40, 100, 175, 0.4)';
      g.shadowBlur = glowPx;
    }
    g.beginPath();
    for (let i = 0; i < points * 2; i += 1) {
      const r = i % 2 === 0 ? outer : inner;
      const a = (Math.PI / points) * i - Math.PI / 2;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
    g.restore();
  }

  function drawPixel(g, size, color, variant) {
    const grid = 9;
    const cell = Math.floor(size / grid);
    const ox = Math.floor((size - cell * grid) / 2);
    const oy = ox;
    const patterns = [
      [
        [4, 1],
        [4, 2],
        [4, 3],
        [4, 4],
        [4, 5],
        [4, 6],
        [4, 7],
        [1, 4],
        [2, 4],
        [3, 4],
        [5, 4],
        [6, 4],
        [7, 4],
        [2, 2],
        [6, 2],
        [2, 6],
        [6, 6],
      ],
      [
        [4, 2],
        [4, 3],
        [4, 4],
        [4, 5],
        [4, 6],
        [2, 4],
        [3, 4],
        [5, 4],
        [6, 4],
      ],
      [
        [3, 3],
        [4, 3],
        [3, 4],
        [4, 4],
      ],
    ];
    g.save();
    g.imageSmoothingEnabled = false;
    g.fillStyle = color;
    for (const [px, py] of patterns[variant % patterns.length]) {
      g.fillRect(ox + px * cell, oy + py * cell, cell, cell);
    }
    g.restore();
  }

  function rebuildSprites() {
    const p = config?.particles;
    if (!p) return;
    const dark = detectDark();
    const texture = p.texture || 'crystal';
    const glow = clamp(Number(p.glow ?? 35), 0, 100);
    const primary = dark ? p.color || '#ffffff' : p.lightColor || '#5cb3f2';
    const secondary = dark ? p.secondaryColor || '#cbeaff' : p.lightSecondaryColor || '#ffffff';
    const key = `${texture}|${glow}|${primary}|${secondary}|${dark ? 1 : 0}`;
    if (sprites.length && key === spriteKey) return;
    spriteKey = key;

    const glowPx = (glow / 100) * 11;
    const spriteSize = 56;
    const list = [];

    if (texture === 'crystal') {
      list.push(
        makeSpriteCanvas(spriteSize, (g, s) => drawCrystal(g, s, primary, glowPx, 0, dark)),
      );
      list.push(
        makeSpriteCanvas(spriteSize, (g, s) => drawCrystal(g, s, secondary, glowPx, 1, dark)),
      );
      list.push(
        makeSpriteCanvas(spriteSize, (g, s) => drawCrystal(g, s, primary, glowPx, 2, dark)),
      );
    } else if (texture === 'ornate') {
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawOrnate(g, s, primary, glowPx, 0, dark)));
      list.push(
        makeSpriteCanvas(spriteSize, (g, s) => drawOrnate(g, s, secondary, glowPx, 1, dark)),
      );
    } else if (texture === 'soft') {
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawSoft(g, s, primary, glowPx, dark)));
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawSoft(g, s, secondary, glowPx, dark)));
    } else if (texture === 'stars') {
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawStar(g, s, primary, glowPx, 4, dark)));
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawStar(g, s, secondary, glowPx, 8, dark)));
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawStar(g, s, secondary, glowPx, 5, dark)));
    } else if (texture === 'pixel') {
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawPixel(g, s, primary, 0)));
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawPixel(g, s, secondary, 1)));
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawPixel(g, s, primary, 2)));
    } else {
      // mixed
      list.push(
        makeSpriteCanvas(spriteSize, (g, s) => drawCrystal(g, s, primary, glowPx, 0, dark)),
      );
      list.push(
        makeSpriteCanvas(spriteSize, (g, s) => drawOrnate(g, s, secondary, glowPx, 0, dark)),
      );
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawSoft(g, s, primary, glowPx, dark)));
      list.push(makeSpriteCanvas(spriteSize, (g, s) => drawStar(g, s, secondary, glowPx, 4, dark)));
    }

    sprites = list;
  }

  function createParticle(randomY) {
    const p = config.particles;
    const scatter = clamp(Number(p.scatter ?? 60), 0, 100) / 100;
    const depth = randRange(0.18, 1);
    const w = Math.max(240, viewWidth || window.innerWidth || 800);
    const h = Math.max(180, viewHeight || window.innerHeight || 600);
    const pad = 48 + scatter * 80;
    return {
      x: randRange(-pad, w + pad),
      y: randomY ? randRange(-20, h + 20) : randRange(-60, -10),
      depth,
      sizeFactor: randRange(0.35, 1.85),
      speedFactor: randRange(0.76, 1.26),
      driftBias: (Math.random() - 0.5) * 2,
      swayPhase: randRange(0, Math.PI * 2),
      swayFreq: randRange(0.7, 2.2),
      angle: randRange(0, Math.PI * 2),
      spinDir: (Math.random() - 0.5) * 2,
      spriteIndex: Math.floor(Math.random() * Math.max(1, sprites.length)),
      boostX: 0,
      boostY: 0,
    };
  }

  function syncParticleCount() {
    const p = config?.particles;
    if (!p) return;
    const target = clamp(Math.round(Number(p.density ?? 90)), 5, 300);
    if (particles.length < target) {
      while (particles.length < target) particles.push(createParticle(true));
    } else if (particles.length > target) {
      particles.length = target;
    }
    const maxSprite = Math.max(1, sprites.length);
    for (const item of particles) {
      if (item.spriteIndex >= maxSprite) item.spriteIndex = item.spriteIndex % maxSprite;
    }
  }

  function refreshZoneRects() {
    zoneScanAt = Date.now();
    const zone = !isShell && config?.zone ? config.zone : 'everywhere';
    if (zone === 'everywhere') {
      zoneRects = [];
      return;
    }

    const collect = (selectors, pad = 0) => {
      const out = [];
      const seen = new Set();
      for (const selector of selectors) {
        let nodes;
        try {
          nodes = document.querySelectorAll(selector);
        } catch {
          continue;
        }
        for (const node of nodes) {
          if (seen.has(node)) continue;
          seen.add(node);
          const rect = node.getBoundingClientRect();
          if (rect.width < 12 || rect.height < 12) continue;
          if (rect.bottom < 0 || rect.top > viewHeight || rect.right < 0 || rect.left > viewWidth) {
            continue;
          }
          out.push({
            x: rect.left - pad,
            y: rect.top - pad,
            w: rect.width + pad * 2,
            h: rect.height + pad * 2,
          });
        }
      }
      return out;
    };

    const VIDEO_SELECTORS = [
      'video',
      '[data-e2e="browse-video"]',
      '[class*="DivBasicPlayerWrapper"]',
      '[class*="DivVideoWrapper"]',
    ];
    const CARD_SELECTORS = [
      '[data-e2e="recommend-list-item-container"]',
      '[data-e2e="browse-video"]',
      '[data-e2e="feed-item"]',
      '[data-e2e="feed-video"]',
      'video',
    ];
    const collectArticlesWithVideo = () => {
      const out = [];
      const seen = new Set();
      for (const v of document.querySelectorAll('video')) {
        const article = v.closest('article');
        if (!article || seen.has(article)) continue;
        seen.add(article);
        const rect = article.getBoundingClientRect();
        if (rect.width < 12 || rect.height < 12) continue;
        if (rect.bottom < 0 || rect.top > viewHeight || rect.right < 0 || rect.left > viewWidth) {
          continue;
        }
        out.push({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
      }
      return out;
    };
    const SIDEBAR_SELECTORS = [
      '[class*="DivSideNavContainer"]',
      '[data-octo-md3-surface="sidenav"]',
      'nav',
    ];
    const OVERLAY_SELECTORS = ['[role="dialog"]', '[role="menu"]', '[aria-modal="true"]'];

    if (zone === 'around_video') {
      zoneRects = collect(VIDEO_SELECTORS, 6);
    } else if (zone === 'sides_only') {
      zoneRects = [
        ...collect([...SIDEBAR_SELECTORS, ...CARD_SELECTORS], 6),
        ...collectArticlesWithVideo().map((r) => ({
          x: r.x - 6,
          y: r.y - 6,
          w: r.w + 12,
          h: r.h + 12,
        })),
      ];
    } else if (zone === 'background') {
      zoneRects = [
        ...collect([...CARD_SELECTORS, ...SIDEBAR_SELECTORS, ...OVERLAY_SELECTORS], 2),
        ...collectArticlesWithVideo().map((r) => ({
          x: r.x - 2,
          y: r.y - 2,
          w: r.w + 4,
          h: r.h + 4,
        })),
      ];
    } else if (zone === 'video_only') {
      zoneRects = collect(VIDEO_SELECTORS, 0);
    } else if (zone === 'sidebar_only') {
      zoneRects = collect(SIDEBAR_SELECTORS, 0);
    } else {
      zoneRects = [];
    }
  }

  function resizeCanvas() {
    if (!canvas) return;
    const width = Math.max(1, window.innerWidth || document.documentElement?.clientWidth || 1);
    const height = Math.max(1, window.innerHeight || document.documentElement?.clientHeight || 1);
    const dpr = Math.min(1.25, window.devicePixelRatio || 1);
    if (width === viewWidth && height === viewHeight && dpr === viewDpr) return;
    viewWidth = width;
    viewHeight = height;
    viewDpr = dpr;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }

  function stepParticles(dt) {
    const p = config.particles;
    const gravity = clamp(Number(p.gravity ?? 1), 0.1, 4);
    const wind = clamp(Number(p.wind ?? 0.35), -3, 3);
    const turbulence = clamp(Number(p.turbulence ?? 0.7), 0, 2.5);
    const scatter = clamp(Number(p.scatter ?? 60), 0, 100) / 100;
    const spin = clamp(Number(p.spin ?? 0.8), 0, 3);
    const cursorMode = p.cursor || 'repel';
    const gust = Math.sin(elapsed * 0.52) * turbulence * 20;
    const damp = Math.exp(-3.5 * dt);
    const pad = 48 + scatter * 80;

    for (const item of particles) {
      const fallSpeed = (34 + item.depth * 56) * gravity * item.speedFactor;
      const windSpeed = wind * 58 * (0.42 + item.depth * 0.78);
      const scatterSpeed = item.driftBias * scatter * 28;
      const sway =
        Math.sin(elapsed * item.swayFreq + item.swayPhase) *
        (10 + turbulence * 24) *
        (0.45 + scatter * 0.75);

      if (pointerActive && cursorMode !== 'none') {
        const dx = item.x - pointerX;
        const dy = item.y - pointerY;
        const distSq = dx * dx + dy * dy;
        const radius = 120;
        if (distSq > 4 && distSq < radius * radius) {
          const dist = Math.sqrt(distSq);
          const force = (1 - dist / radius) * 240 * dt;
          if (cursorMode === 'swirl') {
            item.boostX += (-dy / dist) * force * 0.9 - (dx / dist) * force * 0.2;
            item.boostY += (dx / dist) * force * 0.9 - (dy / dist) * force * 0.2;
          } else {
            item.boostX += (dx / dist) * force;
            item.boostY += (dy / dist) * force;
          }
        }
      }

      item.boostX *= damp;
      item.boostY *= damp;

      item.x += (windSpeed + scatterSpeed + gust + sway + item.boostX) * dt;
      item.y += (fallSpeed + item.boostY) * dt;
      item.angle += item.spinDir * spin * 1.45 * dt;

      if (item.y > viewHeight + 40) {
        item.y = -randRange(14, 48);
        item.x = randRange(-pad, viewWidth + pad);
        item.boostX = 0;
        item.boostY = 0;
      } else if (item.y < -80) {
        item.y = viewHeight + 20;
      }

      if (item.x > viewWidth + pad) item.x = -pad + 4;
      else if (item.x < -pad) item.x = viewWidth + pad - 4;
    }
  }

  let shellClipsCache = null;
  let shellClipsAt = 0;

  function shellVisibleClips(now = Date.now()) {
    if (!isShell) return null;
    if (now - shellClipsAt < 250) return shellClipsCache;
    shellClipsAt = now;
    if (
      document.querySelector(
        '#panel:not([hidden]), #pluginsPanel:not([hidden]), #palette:not([hidden]), #offlineScreen:not([hidden]), #loadingScreen:not([hidden]), #pluginDialog:not([hidden]), .app-dialog:not([hidden]), #popover:not([hidden]), #welcome:not([hidden]), #welcomeOverlay:not([hidden]), .welcome:not([hidden])',
      )
    ) {
      shellClipsCache = null;
      return null;
    }
    const clips = [];
    const chrome = document.getElementById('chrome');
    if (chrome && !chrome.hidden) {
      const r = chrome.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) clips.push(r);
    }
    const sideNav = document.getElementById('appSideNav');
    if (sideNav && !sideNav.hidden) {
      const r = sideNav.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) clips.push(r);
    }
    shellClipsCache = clips.length > 0 ? clips : null;
    return shellClipsCache;
  }

  function renderFrame() {
    if (!ctx2d || !config?.particles) return;
    const p = config.particles;
    const zone = !isShell && config.zone ? config.zone : 'everywhere';
    if (zone !== 'everywhere' && Date.now() - zoneScanAt > 500) {
      refreshZoneRects();
    }

    ctx2d.setTransform(viewDpr, 0, 0, viewDpr, 0, 0);
    ctx2d.clearRect(0, 0, viewWidth, viewHeight);

    const clipOnly = zone === 'video_only' || zone === 'sidebar_only';
    if (clipOnly && zoneRects.length === 0) return;

    const shellClips = shellVisibleClips();
    const needsClip = clipOnly || Boolean(shellClips);

    if (needsClip) {
      ctx2d.save();
      ctx2d.beginPath();
      if (clipOnly) {
        for (const r of zoneRects) {
          ctx2d.rect(r.x, r.y, r.w, r.h);
        }
      } else {
        for (const r of shellClips) {
          ctx2d.rect(r.left, r.top, r.width, r.height);
        }
      }
      ctx2d.clip();
    }

    const baseSize = clamp(Number(p.size ?? 14), 4, 36);
    const sizeSpread = clamp(Number(p.sizeSpread ?? 55), 0, 100) / 100;
    const opacity = clamp(Number(p.opacity ?? 0.85), 0.05, 1);
    const opacitySpread = clamp(Number(p.opacitySpread ?? 0.35), 0, 0.9);
    const spriteCount = sprites.length;
    const rotateFlakes = p.texture !== 'soft' && p.texture !== 'pixel';

    if (spriteCount > 0) {
      for (const item of particles) {
        const sizeScale = 1 + (item.sizeFactor - 1) * sizeSpread;
        const drawSize = Math.max(4, baseSize * (0.55 + item.depth * 0.65) * sizeScale);
        const alpha = clamp(opacity * (1 - opacitySpread + opacitySpread * item.depth), 0.03, 1);
        const sprite = sprites[item.spriteIndex % spriteCount];
        ctx2d.globalAlpha = alpha;
        if (item.angle !== 0 && rotateFlakes) {
          const cos = Math.cos(item.angle) * viewDpr;
          const sin = Math.sin(item.angle) * viewDpr;
          ctx2d.setTransform(cos, sin, -sin, cos, item.x * viewDpr, item.y * viewDpr);
        } else {
          ctx2d.setTransform(viewDpr, 0, 0, viewDpr, item.x * viewDpr, item.y * viewDpr);
        }
        ctx2d.drawImage(sprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
      }
      ctx2d.setTransform(viewDpr, 0, 0, viewDpr, 0, 0);
    }

    if (!clipOnly && zone !== 'everywhere' && zoneRects.length > 0) {
      ctx2d.globalCompositeOperation = 'destination-out';
      ctx2d.globalAlpha = 1;
      ctx2d.fillStyle = '#000000';
      for (const r of zoneRects) {
        ctx2d.fillRect(r.x, r.y, r.w, r.h);
      }
      ctx2d.globalCompositeOperation = 'source-over';
    }

    if (needsClip) ctx2d.restore();
    else ctx2d.globalAlpha = 1;
  }

  const isOccluded = () =>
    document.visibilityState === 'hidden' ||
    (!isShell &&
      (Boolean(document.fullscreenElement) ||
        Boolean(document.documentElement?.hasAttribute('data-octo-pip'))));

  function tick(now) {
    rafId = 0;
    if (!config || config.enabled === false || !config.particles?.enabled) return;
    if (isOccluded()) return;
    if (lastTime && now - lastTime < 31) {
      rafId = window.requestAnimationFrame(tick);
      return;
    }
    const dt = lastTime ? Math.min(0.06, Math.max(0.001, (now - lastTime) / 1000)) : 0.016;
    lastTime = now;
    elapsed += dt;
    resizeCanvas();
    stepParticles(dt);
    renderFrame();

    const reduced = config.reduceMotion !== false && Boolean(motionQuery && motionQuery.matches);
    if (!reduced) {
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastTime = 0;
  }

  function startLoop() {
    stopLoop();
    if (!canvas || !config || config.enabled === false || !config.particles?.enabled) return;
    if (isOccluded()) {
      if (ctx2d) ctx2d.clearRect(0, 0, viewWidth, viewHeight);
      return;
    }
    resizeCanvas();
    refreshZoneRects();
    const reduced = config.reduceMotion !== false && Boolean(motionQuery && motionQuery.matches);
    renderFrame();
    if (!reduced) {
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function onPointerMove(event) {
    pointerX = event.clientX;
    pointerY = event.clientY;
    pointerActive = true;
  }

  function onPointerLeave() {
    pointerActive = false;
  }

  function syncPointerListener(needed) {
    if (needed && !pointerListening) {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      document.documentElement?.addEventListener('pointerleave', onPointerLeave, { passive: true });
      window.addEventListener('blur', onPointerLeave, { passive: true });
      pointerListening = true;
    } else if (!needed && pointerListening) {
      window.removeEventListener('pointermove', onPointerMove);
      document.documentElement?.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('blur', onPointerLeave);
      pointerListening = false;
      pointerActive = false;
    }
  }

  function removeCanvas() {
    stopLoop();
    syncPointerListener(false);
    if (canvas) {
      canvas.remove();
      canvas = null;
      ctx2d = null;
    }
    viewWidth = 0;
    viewHeight = 0;
    viewDpr = 1;
    particles = [];
    sprites = [];
    spriteKey = '';
  }

  function syncCanvas() {
    const p = config?.particles;
    if (!config || config.enabled === false || !p || !p.enabled) {
      removeCanvas();
      return;
    }

    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = CANVAS_ID;
      canvas.setAttribute('aria-hidden', 'true');
      const s = canvas.style;
      s.setProperty('position', 'fixed', 'important');
      s.setProperty('inset', '0', 'important');
      s.setProperty('width', '100%', 'important');
      s.setProperty('height', '100%', 'important');
      s.setProperty('pointer-events', 'none', 'important');
      s.setProperty('z-index', isShell ? '2147482800' : '2147482900', 'important');
      (document.documentElement || document.body).appendChild(canvas);
      ctx2d = canvas.getContext('2d');
    }

    resizeCanvas();
    rebuildSprites();
    syncParticleCount();
    syncPointerListener((p.cursor || 'repel') !== 'none');
    startLoop();
  }

  function setConfig(nextConfig, nextTheme) {
    if (nextTheme && typeof nextTheme === 'object') {
      themeState = {
        dark: nextTheme.dark !== false,
        amoled: Boolean(nextTheme.amoled),
      };
    }
    config = nextConfig && typeof nextConfig === 'object' ? nextConfig : null;
    if (!config || config.enabled === false) {
      stop();
      return;
    }
    applyShellPalette();
    syncGarland();
    syncCanvas();
  }

  let scrollZoneTimer = 0;

  function stop() {
    config = null;
    if (scrollZoneTimer) {
      window.clearTimeout(scrollZoneTimer);
      scrollZoneTimer = 0;
    }
    zoneRects = [];
    removeCanvas();
    removeGarland();
    if (isShell && paletteApplied && document.body) {
      for (const key of BODY_VAR_KEYS) document.body.style.removeProperty(key);
      paletteApplied = false;
    }
  }

  function onViewportChange() {
    if (!config || config.enabled === false) return;
    resizeCanvas();
    zoneScanAt = 0;
    refreshZoneRects();
  }

  window.addEventListener('resize', onViewportChange, { passive: true });
  window.addEventListener(
    'scroll',
    () => {
      if (!config || config.enabled === false) return;
      if (scrollZoneTimer) return;
      scrollZoneTimer = window.setTimeout(() => {
        scrollZoneTimer = 0;
        zoneScanAt = 0;
      }, 150);
    },
    { passive: true, capture: true },
  );
  const syncOccludedState = () => {
    if (isOccluded()) {
      stopLoop();
      if (ctx2d && !isShell) ctx2d.clearRect(0, 0, viewWidth, viewHeight);
      if (garlandAnim) {
        try {
          garlandAnim.pause();
        } catch {
          /* ignore */
        }
      }
    } else {
      startLoop();
      if (garlandAnim) {
        try {
          garlandAnim.play();
        } catch {
          /* ignore */
        }
      }
    }
  };
  document.addEventListener('visibilitychange', syncOccludedState);
  if (!isShell) {
    document.addEventListener('fullscreenchange', syncOccludedState, true);
    document.addEventListener('octo-pip-change', syncOccludedState);
  }
  if (motionQuery && typeof motionQuery.addEventListener === 'function') {
    motionQuery.addEventListener('change', () => {
      syncGarland();
      startLoop();
    });
  }

  const api = Object.freeze({ setConfig, stop });
  window.__octoAtmosphereApi = api;
  window.octoAtmosphere = api;

  if (hasIpcAtmosphere) {
    const syncShellTheme = (payload) => {
      if (!payload || typeof payload !== 'object') return;
      themeState = {
        dark: payload.dark !== false,
        amoled: Boolean(payload.amoled),
      };
      if (config) {
        applyShellPalette();
        rebuildSprites();
        startLoop();
      }
    };
    if (window.octo.theme) syncShellTheme(window.octo.theme);
    if (typeof window.octo.onTheme === 'function') window.octo.onTheme(syncShellTheme);
    window.octo.onAtmosphere((payload) => {
      if (!payload || !payload.spec) stop();
      else setConfig(payload.spec, payload.theme);
    });
    const currentAtmosphere =
      typeof window.octo.getAtmosphere === 'function' ? window.octo.getAtmosphere() : null;
    if (currentAtmosphere?.spec) {
      setConfig(currentAtmosphere.spec, currentAtmosphere.theme);
    }
  }
})();
