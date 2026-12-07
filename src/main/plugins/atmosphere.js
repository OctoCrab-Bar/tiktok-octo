'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ipcMain } = require('electron');
const { ctx } = require('../app-context');
const { evalInPage } = require('../page-eval');
const cosmetics = require('../cosmetics');
const logger = require('../logger');

/**
 * Безопасный координатор декоративной атмосферы плагинов (ui:atmosphere).
 *
 * Плагин передаёт только строго проверенный JSON-конфиг (числа, флаги,
 * перечисления, HEX-цвета). Никакой код плагина не попадает в оболочку
 * приложения (ctx.win): во всех поверхностях работает единый доверенный
 * движок src/renderer/atmosphere.js.
 */

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const ZONES = new Set([
  'everywhere',
  'around_video',
  'sides_only',
  'background',
  'video_only',
  'sidebar_only',
]);
const TEXTURES = new Set(['crystal', 'ornate', 'soft', 'stars', 'pixel', 'mixed']);
const CURSORS = new Set(['repel', 'swirl', 'none']);
const GARLAND_STYLES = new Set(['classic', 'ice', 'gold']);
const PALETTE_KEYS = [
  'primary',
  'onPrimary',
  'primaryContainer',
  'onPrimaryContainer',
  'secondary',
  'onSecondary',
  'secondaryContainer',
  'onSecondaryContainer',
  'tertiary',
  'onTertiary',
  'tertiaryContainer',
  'onTertiaryContainer',
  'surfaceDim',
  'surface',
  'surfaceContainerLowest',
  'surfaceContainerLow',
  'surfaceContainer',
  'surfaceContainerHigh',
  'surfaceContainerHighest',
  'onSurface',
  'onSurfaceVariant',
  'outline',
  'outlineVariant',
  'inverseSurface',
  'inverseOnSurface',
  'scrim',
];

const activeSpecs = new Map();
const injectedWcs = new WeakSet();
let cachedSource = null;
let revision = 0;

function getEngineSource() {
  if (cachedSource !== null) return cachedSource;
  try {
    cachedSource = fs.readFileSync(
      path.join(__dirname, '..', '..', 'renderer', 'atmosphere.js'),
      'utf8',
    );
  } catch (err) {
    logger.warn('plugin', 'failed to read renderer/atmosphere.js', err?.message);
    cachedSource = '';
  }
  return cachedSource;
}

function clamp(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function pickEnum(value, allowed, fallback) {
  return typeof value === 'string' && allowed.has(value) ? value : fallback;
}

function pickHex(value, fallback = '') {
  const text = typeof value === 'string' ? value.trim() : '';
  return HEX_RE.test(text) ? text.toLowerCase() : fallback;
}

function sanitizePaletteMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  let count = 0;
  for (const key of PALETTE_KEYS) {
    const color = pickHex(raw[key], '');
    if (color) {
      out[key] = color;
      count += 1;
    }
  }
  return count > 0 ? out : null;
}

function sanitizeSpec(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const enabled = raw.enabled !== false;
  if (!enabled) return { enabled: false };

  const rawTargets = raw.targets && typeof raw.targets === 'object' ? raw.targets : {};
  const targets = {
    site: rawTargets.site !== false,
    chat: rawTargets.chat !== false,
    shell: rawTargets.shell !== false,
    frames: rawTargets.frames !== false,
  };

  const rawParticles = raw.particles && typeof raw.particles === 'object' ? raw.particles : {};
  const particles = {
    enabled: rawParticles.enabled !== false,
    texture: pickEnum(rawParticles.texture, TEXTURES, 'crystal'),
    density: Math.round(clamp(rawParticles.density, 5, 300, 90)),
    size: Math.round(clamp(rawParticles.size, 4, 36, 14)),
    sizeSpread: Math.round(clamp(rawParticles.sizeSpread, 0, 100, 55)),
    scatter: Math.round(clamp(rawParticles.scatter, 0, 100, 60)),
    opacity: clamp(rawParticles.opacity, 0.05, 1, 0.85),
    opacitySpread: clamp(rawParticles.opacitySpread, 0, 0.9, 0.35),
    gravity: clamp(rawParticles.gravity, 0.1, 4, 1),
    wind: clamp(rawParticles.wind, -3, 3, 0.35),
    turbulence: clamp(rawParticles.turbulence, 0, 2.5, 0.7),
    spin: clamp(rawParticles.spin, 0, 3, 0.8),
    glow: Math.round(clamp(rawParticles.glow, 0, 100, 35)),
    cursor: pickEnum(rawParticles.cursor, CURSORS, 'repel'),
    color: pickHex(rawParticles.color, '#ffffff'),
    secondaryColor: pickHex(rawParticles.secondaryColor, '#cbeaff'),
    lightColor: pickHex(rawParticles.lightColor, '#5cb3f2'),
    lightSecondaryColor: pickHex(rawParticles.lightSecondaryColor, '#ffffff'),
  };

  const rawGarland = raw.garland && typeof raw.garland === 'object' ? raw.garland : {};
  const garland = {
    enabled: rawGarland.enabled === true,
    opacity: clamp(rawGarland.opacity, 0.1, 1, 0.95),
    twinkle: rawGarland.twinkle !== false,
    style: pickEnum(rawGarland.style, GARLAND_STYLES, 'classic'),
  };

  const rawShellPalette =
    raw.shellPalette && typeof raw.shellPalette === 'object' ? raw.shellPalette : {};
  const darkPalette = sanitizePaletteMap(rawShellPalette.dark);
  const lightPalette = sanitizePaletteMap(rawShellPalette.light);
  const shellPalette =
    darkPalette || lightPalette ? { dark: darkPalette, light: lightPalette } : null;

  const hasAnyTarget = targets.site || targets.chat || targets.shell || targets.frames;
  if (
    (!particles.enabled && !garland.enabled && !shellPalette) ||
    (!hasAnyTarget && !shellPalette)
  ) {
    return { enabled: false };
  }

  return {
    enabled: true,
    targets,
    zone: pickEnum(raw.zone, ZONES, 'everywhere'),
    particles,
    garland,
    shellPalette,
    reduceMotion: raw.reduceMotion !== false,
  };
}

function effectiveSpec() {
  let latest = null;
  for (const spec of activeSpecs.values()) {
    if (spec && spec.enabled) latest = spec;
  }
  return latest;
}

function buildTargetSpec(spec, targetName) {
  if (!spec || !spec.enabled) return null;
  const lowSpec = ctx.lowSpecMode === true;
  const targetEnabled = Boolean(spec.targets?.[targetName]);
  const allowParticles = !lowSpec && Boolean(spec.particles?.enabled && targetEnabled);
  const hasGarland = !lowSpec && Boolean(spec.garland?.enabled && targetEnabled);
  const hasPalette = targetName === 'shell' && Boolean(spec.shellPalette);
  if (!allowParticles && !hasGarland && !hasPalette) return null;

  const out = {
    enabled: true,
    zone: targetName === 'site' ? spec.zone : 'everywhere',
    particles: { ...spec.particles, enabled: allowParticles },
    garland: hasGarland ? { ...spec.garland } : { ...spec.garland, enabled: false },
    reduceMotion: spec.reduceMotion,
  };
  if (targetName === 'shell' && spec.shellPalette) {
    out.shellPalette = spec.shellPalette;
  }
  return out;
}

function currentThemeSnapshot() {
  const payload = cosmetics.getThemePayload();
  return {
    dark: payload?.dark !== false,
    amoled: Boolean(payload?.amoled),
  };
}

function getShellPayload() {
  return {
    spec: buildTargetSpec(effectiveSpec(), 'shell'),
    theme: currentThemeSnapshot(),
  };
}

function getChatPayload() {
  return {
    spec: buildTargetSpec(effectiveSpec(), 'chat'),
    theme: currentThemeSnapshot(),
  };
}

function pushToShell() {
  const payload = getShellPayload();
  const winWc = ctx.win && !ctx.win.isDestroyed() ? ctx.win.webContents : null;
  if (winWc && !winWc.isDestroyed()) {
    try {
      winWc.send('octo:atmosphere', payload);
    } catch {
      /* окно закрывается */
    }
  }
  try {
    require('../chat-ui').syncAtmosphere?.(getChatPayload());
  } catch {
    /* chat-ui ещё не инициализирован */
  }
}

function hasCommittedUrl(wc) {
  if (!wc || wc.isDestroyed()) return false;
  try {
    return Boolean(wc.getURL());
  } catch {
    return false;
  }
}

function applyToWebContents(wc, targetName) {
  if (!hasCommittedUrl(wc)) return;
  const rev = revision;
  const spec = buildTargetSpec(effectiveSpec(), targetName);
  if (!spec) {
    if (injectedWcs.has(wc)) {
      evalInPage(wc, ['if (window.octoAtmosphere) window.octoAtmosphere.stop(); true;']);
    }
    return;
  }
  const theme = currentThemeSnapshot();
  const configArgs = `${JSON.stringify(spec)}, ${JSON.stringify(theme)}`;
  if (injectedWcs.has(wc)) {
    const target = wc.mainFrame || wc;
    target
      .executeJavaScript(
        `(() => { if (!window.octoAtmosphere) return false; window.octoAtmosphere.setConfig(${configArgs}); return true; })()`,
        false,
      )
      .then((ok) => {
        if (ok || rev !== revision || wc.isDestroyed()) return;
        injectedWcs.delete(wc);
        const source = getEngineSource();
        if (!source) return;
        injectedWcs.add(wc);
        evalInPage(wc, [
          `${source}\nif (window.octoAtmosphere) window.octoAtmosphere.setConfig(${configArgs}); true;`,
        ]);
      })
      .catch(() => {
        injectedWcs.delete(wc);
      });
    return;
  }
  const source = getEngineSource();
  if (!source) return;
  injectedWcs.add(wc);
  const script =
    `${source}\n` +
    `if (window.octoAtmosphere) window.octoAtmosphere.setConfig(${configArgs}); true;`;
  evalInPage(wc, [script]);
}

function applyToView(wc = ctx.view?.webContents) {
  applyToWebContents(wc, 'site');
}

function applyToChat(wc = ctx.chatView?.webContents) {
  applyToWebContents(wc, 'chat');
}

function pushAll() {
  pushToShell();
  applyToView();
  try {
    const tabs = require('../tabs');
    if (typeof tabs.allWebContents === 'function') {
      for (const wc of tabs.allWebContents()) {
        applyToView(wc);
      }
    }
  } catch {
    /* tabs не инициализирован */
  }
  applyToChat();
}

function set(pluginId, rawSpec) {
  const id = String(pluginId || '').trim();
  if (!id) return false;
  revision += 1;
  const spec = sanitizeSpec(rawSpec);
  if (!spec || !spec.enabled) {
    activeSpecs.delete(id);
  } else {
    // Обновляем порядок вставки, чтобы последний активный плагин был сверху.
    activeSpecs.delete(id);
    activeSpecs.set(id, spec);
  }
  pushAll();
  return true;
}

function clear(pluginId) {
  const id = String(pluginId || '').trim();
  if (!id || !activeSpecs.has(id)) return false;
  revision += 1;
  activeSpecs.delete(id);
  pushAll();
  return true;
}

function clearAll() {
  if (activeSpecs.size === 0) return;
  revision += 1;
  activeSpecs.clear();
  pushAll();
}

function onThemeChange() {
  if (activeSpecs.size === 0) return;
  revision += 1;
  pushAll();
}

try {
  ipcMain?.on('octo:atmosphere', (event) => {
    const isMainWin = Boolean(
      ctx.win && !ctx.win.isDestroyed() && event.sender === ctx.win.webContents,
    );
    event.returnValue = isMainWin ? getShellPayload() : getChatPayload();
  });
} catch {
  /* тестовая среда без Electron IPC */
}

module.exports = {
  sanitizeSpec,
  set,
  clear,
  clearAll,
  applyToView,
  applyToChat,
  pushAll,
  onThemeChange,
  getShellPayload,
};
