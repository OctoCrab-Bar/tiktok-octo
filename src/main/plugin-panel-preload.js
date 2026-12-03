'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Мост для песочных HTML-окон плагина (octo.ui.window.open).
 *
 * Работает с sandbox: true и contextIsolation: true без Node, ФС и прямой сети.
 * Применяет токены темы MD3 и монтирует стандартную безрамочную шапку окна
 * (если плагин не указал customChrome: true).
 */

const init = (() => {
  try {
    return ipcRenderer.sendSync('octo:plugin-panel-init');
  } catch {
    return { ok: false };
  }
})();

if (!init || !init.ok) {
  throw new Error('Окно плагина не зарегистрировано');
}

const TOKEN_TO_SUFFIX = {
  primary: 'primary',
  onPrimary: 'on-primary',
  primaryContainer: 'primary-container',
  onPrimaryContainer: 'on-primary-container',
  secondary: 'secondary',
  onSecondary: 'on-secondary',
  secondaryContainer: 'secondary-container',
  onSecondaryContainer: 'on-secondary-container',
  tertiary: 'tertiary',
  onTertiary: 'on-tertiary',
  tertiaryContainer: 'tertiary-container',
  onTertiaryContainer: 'on-tertiary-container',
  error: 'error',
  onError: 'on-error',
  errorContainer: 'error-container',
  onErrorContainer: 'on-error-container',
  surfaceDim: 'surface-dim',
  surface: 'surface',
  surfaceContainerLowest: 'surface-container-lowest',
  surfaceContainerLow: 'surface-container-low',
  surfaceContainer: 'surface-container',
  surfaceContainerHigh: 'surface-container-high',
  surfaceContainerHighest: 'surface-container-highest',
  onSurface: 'on-surface',
  onSurfaceVariant: 'on-surface-variant',
  outline: 'outline',
  outlineVariant: 'outline-variant',
  inverseSurface: 'inverse-surface',
  inverseOnSurface: 'inverse-on-surface',
  stateHover: 'state-hover',
  statePressed: 'state-pressed',
  scrim: 'scrim',
  elevation1: 'elev-1',
  elevation2: 'elev-2',
  elevation3: 'elev-3',
};

let currentTheme = init.theme || {
  mode: 'dark',
  dark: true,
  amoled: false,
  palette: 'octo-lavender',
  tokens: {},
};
const themeHandlers = [];
const messageHandlers = [];

function applyThemeTokens(theme) {
  if (!theme || typeof theme !== 'object') return;
  currentTheme = theme;
  const root = document.documentElement;
  if (!root) return;
  const dark = theme.dark !== false;
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.style.setProperty('--octo-dark', dark ? '1' : '0');
  root.dataset.octoTheme = dark ? 'dark' : 'light';
  if (theme.palette) root.dataset.octoPalette = String(theme.palette);
  const tokens = theme.tokens && typeof theme.tokens === 'object' ? theme.tokens : {};
  for (const [key, suffix] of Object.entries(TOKEN_TO_SUFFIX)) {
    const val = tokens[key];
    if (typeof val === 'string' && val) {
      root.style.setProperty(`--md-sys-color-${suffix}`, val);
      root.style.setProperty(`--md-${suffix}`, val);
    }
  }
}

function mountChromeBar() {
  if (init.customChrome) return;
  const root = document.documentElement;
  const body = document.body;
  if (!root || !body || document.getElementById('octo-plugin-win-bar')) return;

  const style = document.createElement('style');
  style.textContent = `
    html { padding-top: 34px !important; box-sizing: border-box !important; }
    #octo-plugin-win-bar {
      position: fixed !important;
      inset: 0 0 auto 0 !important;
      z-index: 2147483647 !important;
      height: 34px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      padding: 0 6px 0 12px !important;
      background: var(--md-sys-color-surface-container-low, #211d30) !important;
      color: var(--md-sys-color-on-surface, #e6e0e9) !important;
      border-bottom: 1px solid var(--md-sys-color-outline-variant, #49454f) !important;
      font: 600 12px/1 system-ui, -apple-system, sans-serif !important;
      user-select: none !important;
      -webkit-app-region: drag !important;
      box-sizing: border-box !important;
    }
    #octo-plugin-win-title {
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      white-space: nowrap !important;
      color: var(--md-sys-color-on-surface-variant, #cac4d0) !important;
    }
    #octo-plugin-win-actions {
      display: flex !important;
      align-items: center !important;
      gap: 2px !important;
      -webkit-app-region: no-drag !important;
    }
    #octo-plugin-win-actions button {
      width: 26px !important;
      height: 24px !important;
      display: grid !important;
      place-items: center !important;
      padding: 0 !important;
      border: 0 !important;
      border-radius: 6px !important;
      background: transparent !important;
      color: var(--md-sys-color-on-surface-variant, #cac4d0) !important;
      cursor: pointer !important;
    }
    #octo-plugin-win-actions button:hover {
      background: var(--md-sys-color-state-hover, rgba(255,255,255,0.08)) !important;
      color: var(--md-sys-color-on-surface, #fff) !important;
    }
    #octo-plugin-win-actions button[data-act="close"]:hover {
      background: var(--md-sys-color-error-container, #601410) !important;
      color: var(--md-sys-color-on-error-container, #f9dedc) !important;
    }
  `;
  (document.head || root).appendChild(style);

  const bar = document.createElement('header');
  bar.id = 'octo-plugin-win-bar';
  const titleEl = document.createElement('span');
  titleEl.id = 'octo-plugin-win-title';
  titleEl.textContent = String(init.title || init.plugin?.name || 'Plugin');

  const actions = document.createElement('div');
  actions.id = 'octo-plugin-win-actions';

  const makeBtn = (act, label, pathD) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.act = act;
    btn.setAttribute('aria-label', label);
    btn.title = label;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('width', '13');
    svg.setAttribute('height', '13');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pathEl.setAttribute('d', pathD);
    svg.appendChild(pathEl);
    btn.appendChild(svg);
    btn.addEventListener('click', () => ipcRenderer.send('octo:win-control', act));
    return btn;
  };

  actions.append(
    makeBtn('minimize', 'Свернуть', 'M5 10h10'),
    makeBtn('maximize', 'Развернуть', 'M5.5 5.5h9v9h-9z'),
    makeBtn('close', 'Закрыть', 'M6 6l8 8M14 6l-8 8'),
  );
  bar.append(titleEl, actions);
  body.prepend(bar);
}

applyThemeTokens(currentTheme);

if (document.readyState === 'loading') {
  document.addEventListener(
    'DOMContentLoaded',
    () => {
      applyThemeTokens(currentTheme);
      mountChromeBar();
    },
    { once: true },
  );
} else {
  mountChromeBar();
}

ipcRenderer.on('octo:plugin-panel-theme', (_event, payload) => {
  applyThemeTokens(payload);
  for (const fn of [...themeHandlers]) {
    try {
      fn(currentTheme);
    } catch {
      /* ignore */
    }
  }
});

ipcRenderer.on('octo:plugin-panel-event', (_event, data) => {
  for (const fn of [...messageHandlers]) {
    try {
      fn(data);
    } catch {
      /* ignore */
    }
  }
});

const panelApi = Object.freeze({
  plugin: Object.freeze({ ...(init.plugin || {}) }),
  windowId: String(init.windowId || ''),
  theme: Object.freeze({
    get() {
      return currentTheme;
    },
    onChange(callback) {
      if (typeof callback !== 'function') return () => {};
      themeHandlers.push(callback);
      return () => {
        const idx = themeHandlers.indexOf(callback);
        if (idx >= 0) themeHandlers.splice(idx, 1);
      };
    },
  }),
  postMessage(data) {
    return ipcRenderer.invoke('octo:plugin-panel-msg', data);
  },
  onMessage(callback) {
    if (typeof callback !== 'function') return () => {};
    messageHandlers.push(callback);
    return () => {
      const idx = messageHandlers.indexOf(callback);
      if (idx >= 0) messageHandlers.splice(idx, 1);
    };
  },
  window: Object.freeze({
    minimize() {
      ipcRenderer.send('octo:win-control', 'minimize');
    },
    maximize() {
      ipcRenderer.send('octo:win-control', 'maximize');
    },
    close() {
      ipcRenderer.send('octo:win-control', 'close');
    },
  }),
});

contextBridge.exposeInMainWorld('octoPanel', panelApi);
