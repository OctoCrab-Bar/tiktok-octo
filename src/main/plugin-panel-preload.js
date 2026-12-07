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
let currentSettings = { ...(init.settings || {}) };
let currentI18n =
  init.i18n && typeof init.i18n === 'object'
    ? {
        locale: String(init.i18n.locale || 'ru'),
        dir: init.i18n.dir === 'rtl' ? 'rtl' : 'ltr',
        messages: { ...(init.i18n.messages || {}) },
      }
    : { locale: 'ru', dir: 'ltr', messages: {} };
const themeHandlers = [];
const settingsHandlers = [];
const i18nHandlers = [];
const messageHandlers = [];
const rpcHandlers = new Map();
const pendingRpc = new Map();
let rpcSeq = 0;

function formatI18nTemplate(template, params) {
  let out = String(template ?? '');
  if (!params || typeof params !== 'object') return out;
  if (Array.isArray(params)) {
    out = out.replace(/\{(\d+)\}/g, (full, idx) => {
      const i = Number(idx);
      return i >= 0 && i < params.length && params[i] !== undefined ? String(params[i]) : full;
    });
    return out;
  }
  return out.replace(/\{([a-zA-Z0-9._-]+)\}/g, (full, name) =>
    Object.prototype.hasOwnProperty.call(params, name) && params[name] !== undefined
      ? String(params[name])
      : full,
  );
}

async function callPanelApi(method, payload) {
  const response = await ipcRenderer.invoke('octo:plugin-panel-api', method, payload);
  if (!response || response.ok !== true) {
    throw new Error(String(response?.error || 'Вызов API окна отклонён'));
  }
  return response.result;
}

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

function isEmbeddedSurface() {
  return init.surface === 'sidebar' || init.surface === 'popover';
}

function requestSurfaceClose() {
  if (isEmbeddedSurface()) {
    ipcRenderer.send('octo:plugin-surface-close');
    return;
  }
  ipcRenderer.send('octo:win-control', 'close');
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
      padding-block: 0 !important;
      padding-inline: 12px 6px !important;
      background: var(--md-sys-color-surface-container-low, #211d30) !important;
      color: var(--md-sys-color-on-surface, #e6e0e9) !important;
      border-bottom: 1px solid var(--md-sys-color-outline-variant, #49454f) !important;
      font: 600 12px/1 system-ui, -apple-system, sans-serif !important;
      user-select: none !important;
      -webkit-app-region: ${isEmbeddedSurface() ? 'no-drag' : 'drag'} !important;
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
    btn.addEventListener('click', () => {
      if (act === 'close') requestSurfaceClose();
      else ipcRenderer.send('octo:win-control', act);
    });
    return btn;
  };

  if (isEmbeddedSurface()) {
    actions.append(makeBtn('close', 'Закрыть', 'M6 6l8 8M14 6l-8 8'));
  } else {
    actions.append(
      makeBtn('minimize', 'Свернуть', 'M5 10h10'),
      makeBtn('maximize', 'Развернуть', 'M5.5 5.5h9v9h-9z'),
      makeBtn('close', 'Закрыть', 'M6 6l8 8M14 6l-8 8'),
    );
  }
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

ipcRenderer.on('octo:plugin-panel-settings', (_event, next) => {
  currentSettings = { ...(next || {}) };
  for (const fn of [...settingsHandlers]) {
    try {
      fn({ ...currentSettings });
    } catch {
      /* ignore */
    }
  }
});

ipcRenderer.on('octo:plugin-panel-i18n', (_event, bundle) => {
  if (bundle && typeof bundle === 'object') {
    currentI18n = {
      locale: String(bundle.locale || 'ru'),
      dir: bundle.dir === 'rtl' ? 'rtl' : 'ltr',
      messages: { ...(bundle.messages || {}) },
    };
  }
  const snap = { ...currentI18n, messages: { ...currentI18n.messages } };
  for (const fn of [...i18nHandlers]) {
    try {
      fn(snap);
    } catch {
      /* ignore */
    }
  }
});

ipcRenderer.on('octo:plugin-panel-title', (_event, nextTitle) => {
  const titleEl = document.getElementById('octo-plugin-win-title');
  if (titleEl && typeof nextTitle === 'string') titleEl.textContent = nextTitle;
});

ipcRenderer.on('octo:plugin-panel-event', (_event, data) => {
  if (data && typeof data === 'object' && data.__octoRpc === 'res' && data.rpcId) {
    const waiter = pendingRpc.get(data.rpcId);
    if (waiter) {
      pendingRpc.delete(data.rpcId);
      clearTimeout(waiter.timer);
      if (data.ok) waiter.resolve(data.result);
      else waiter.reject(new Error(String(data.error || 'RPC error')));
    }
    return;
  }
  if (data && typeof data === 'object' && data.__octoRpc === 'req' && data.rpcId) {
    const handler = rpcHandlers.get(String(data.method || ''));
    if (!handler) {
      ipcRenderer
        .invoke('octo:plugin-panel-msg', {
          __octoRpc: 'res',
          rpcId: data.rpcId,
          ok: false,
          error: `Метод не зарегистрирован в окне: ${String(data.method || '')}`,
        })
        .catch(() => {});
      return;
    }
    Promise.resolve()
      .then(() => handler(data.data))
      .then(async (result) => {
        const ack = await ipcRenderer.invoke('octo:plugin-panel-msg', {
          __octoRpc: 'res',
          rpcId: data.rpcId,
          ok: true,
          result,
        });
        if (!ack || ack.ok !== true) {
          throw new Error(String(ack?.error || 'Не удалось передать ответ RPC'));
        }
      })
      .catch((err) =>
        ipcRenderer
          .invoke('octo:plugin-panel-msg', {
            __octoRpc: 'res',
            rpcId: data.rpcId,
            ok: false,
            error: String((err && err.message) || err),
          })
          .catch(() => {}),
      );
    return;
  }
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
  surface: init.surface || 'window',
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
  settings: Object.freeze({
    get() {
      return { ...currentSettings };
    },
    set(key, value) {
      return callPanelApi('settings.set', { key: String(key), value });
    },
    onChange(callback) {
      if (typeof callback !== 'function') return () => {};
      settingsHandlers.push(callback);
      return () => {
        const idx = settingsHandlers.indexOf(callback);
        if (idx >= 0) settingsHandlers.splice(idx, 1);
      };
    },
  }),
  storage: Object.freeze({
    get(key) {
      return callPanelApi('storage.get', { key: String(key) });
    },
    set(key, value) {
      return callPanelApi('storage.set', { key: String(key), value });
    },
    remove(key) {
      return callPanelApi('storage.remove', { key: String(key) });
    },
    getAll() {
      return callPanelApi('storage.getAll', {});
    },
  }),
  files: Object.freeze({
    readText(filePath, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.readText', {
        path: String(filePath ?? ''),
        gzip: opts.gzip,
        fallback: opts.fallback,
      });
    },
    readJson(filePath, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.readJson', {
        path: String(filePath ?? ''),
        gzip: opts.gzip,
        fallback: opts.fallback,
      });
    },
    readBytes(filePath, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.readBytes', { path: String(filePath ?? ''), gzip: opts.gzip });
    },
    readRange(filePath, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.readRange', {
        path: String(filePath ?? ''),
        offset: opts.offset,
        length: opts.length,
        encoding: opts.encoding,
      });
    },
    writeText(filePath, text, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.writeText', {
        path: String(filePath ?? ''),
        text,
        gzip: opts.gzip === true,
      });
    },
    writeJson(filePath, value, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.writeJson', {
        path: String(filePath ?? ''),
        value,
        pretty: opts.pretty === true,
        gzip: opts.gzip === true,
      });
    },
    writeBytes(filePath, data, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.writeBytes', {
        path: String(filePath ?? ''),
        data,
        encoding: opts.encoding,
        gzip: opts.gzip === true,
      });
    },
    append(filePath, text) {
      return callPanelApi('files.append', { path: String(filePath ?? ''), text });
    },
    exists(filePath) {
      return callPanelApi('files.exists', { path: String(filePath ?? '') });
    },
    stat(filePath) {
      return callPanelApi('files.stat', { path: String(filePath ?? '') });
    },
    list(dir = '', options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.list', {
        dir: typeof dir === 'string' ? dir : '',
        recursive: opts.recursive === true,
        prefix: opts.prefix,
        ext: opts.ext,
        limit: opts.limit,
      });
    },
    mkdir(dirPath) {
      return callPanelApi('files.mkdir', { path: String(dirPath ?? '') });
    },
    move(from, to, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.move', {
        from: String(from ?? ''),
        to: String(to ?? ''),
        overwrite: opts.overwrite === true,
      });
    },
    copy(from, to, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.copy', {
        from: String(from ?? ''),
        to: String(to ?? ''),
        overwrite: opts.overwrite === true,
      });
    },
    remove(filePath, options = {}) {
      const opts = options && typeof options === 'object' ? options : {};
      return callPanelApi('files.remove', {
        path: String(filePath ?? ''),
        recursive: opts.recursive === true,
      });
    },
    clear() {
      return callPanelApi('files.clear', {});
    },
    usage() {
      return callPanelApi('files.usage', {});
    },
    pickOpen(options = {}) {
      return callPanelApi('files.pickOpen', options && typeof options === 'object' ? options : {});
    },
    pickSave(options = {}) {
      return callPanelApi('files.pickSave', options && typeof options === 'object' ? options : {});
    },
    reveal(filePath = '') {
      return callPanelApi('files.reveal', { path: typeof filePath === 'string' ? filePath : '' });
    },
    url(relPath) {
      const clean = String(relPath || '')
        .trim()
        .replace(/^\/+/, '');
      if (
        !clean ||
        clean.includes('\\') ||
        clean.includes('\0') ||
        clean.includes('..') ||
        /^[a-zA-Z]+:/.test(clean)
      ) {
        throw new Error('files.url: некорректный относительный путь');
      }
      const encoded = clean
        .split('/')
        .filter(Boolean)
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      return `octo-plugin://${init.plugin.id}/__data/${encoded}`;
    },
    jsonl: Object.freeze({
      append(filePath, recordOrRecords) {
        const payload = Array.isArray(recordOrRecords)
          ? { path: String(filePath ?? ''), records: recordOrRecords }
          : { path: String(filePath ?? ''), record: recordOrRecords };
        return callPanelApi('files.jsonl.append', payload);
      },
      query(filePath, options = {}) {
        const opts = options && typeof options === 'object' ? options : {};
        return callPanelApi('files.jsonl.query', { ...opts, path: String(filePath ?? '') });
      },
      count(filePath, options = {}) {
        const opts = options && typeof options === 'object' ? options : {};
        return callPanelApi('files.jsonl.count', { ...opts, path: String(filePath ?? '') });
      },
      compact(filePath, options = {}) {
        const opts = options && typeof options === 'object' ? options : {};
        return callPanelApi('files.jsonl.compact', { ...opts, path: String(filePath ?? '') });
      },
    }),
  }),
  i18n: Object.freeze({
    get() {
      return callPanelApi('i18n.get', {});
    },
    t(key, paramsOrFallback, maybeFallback) {
      const k = String(key ?? '');
      const hasParams = paramsOrFallback && typeof paramsOrFallback === 'object';
      const params = hasParams ? paramsOrFallback : null;
      const fallback = hasParams
        ? typeof maybeFallback === 'string'
          ? maybeFallback
          : k
        : typeof paramsOrFallback === 'string'
          ? paramsOrFallback
          : k;
      const dict = currentI18n.messages || {};
      const raw = Object.prototype.hasOwnProperty.call(dict, k) ? dict[k] : fallback;
      return formatI18nTemplate(raw, params);
    },
    locale() {
      return currentI18n.locale;
    },
    dir() {
      return currentI18n.dir;
    },
    messages() {
      return { ...(currentI18n.messages || {}) };
    },
    onChange(callback) {
      if (typeof callback !== 'function') return () => {};
      i18nHandlers.push(callback);
      return () => {
        const idx = i18nHandlers.indexOf(callback);
        if (idx >= 0) i18nHandlers.splice(idx, 1);
      };
    },
  }),
  assets: Object.freeze({
    read(relPath, encoding = 'utf8') {
      return callPanelApi('assets.read', { path: String(relPath), encoding });
    },
    list() {
      return callPanelApi('assets.list', {});
    },
    url(relPath) {
      const clean = String(relPath || '')
        .trim()
        .replace(/^\/+/, '');
      if (
        !clean ||
        clean.includes('\\') ||
        clean.includes('\0') ||
        clean.includes('..') ||
        /^[a-zA-Z]+:/.test(clean)
      ) {
        throw new Error('assets.url: некорректный относительный путь');
      }
      const encoded = clean
        .split('/')
        .filter(Boolean)
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      return `octo-plugin://${init.plugin.id}/${encoded}`;
    },
  }),
  clipboard: Object.freeze({
    write(text) {
      return callPanelApi('clipboard.write', { text: String(text) });
    },
    writeImage(image) {
      return callPanelApi('clipboard.writeImage', { image });
    },
    readText() {
      return callPanelApi('clipboard.readText', {});
    },
  }),
  openExternal(url) {
    return callPanelApi('openExternal', { url: String(url) });
  },
  notify(text) {
    return callPanelApi('notify', { text: String(text || '') });
  },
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
  handle(method, handler) {
    const name = String(method || '').slice(0, 80);
    if (!name || typeof handler !== 'function') return () => {};
    rpcHandlers.set(name, handler);
    return () => {
      if (rpcHandlers.get(name) === handler) rpcHandlers.delete(name);
    };
  },
  invoke(method, data, options = {}) {
    const name = String(method || '').slice(0, 80);
    if (!name) return Promise.reject(new Error('octoPanel.invoke: нужен method'));
    const timeoutMs = Math.min(60_000, Math.max(500, Number(options?.timeoutMs) || 15_000));
    const rpcId = `pan-${++rpcSeq}-${Date.now().toString(36)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRpc.delete(rpcId);
        reject(new Error(`octoPanel.invoke(${name}): таймаут`));
      }, timeoutMs);
      pendingRpc.set(rpcId, { resolve, reject, timer });
      ipcRenderer
        .invoke('octo:plugin-panel-msg', {
          __octoRpc: 'req',
          rpcId,
          method: name,
          data,
        })
        .then((res) => {
          if (!res || res.ok !== true) {
            clearTimeout(timer);
            pendingRpc.delete(rpcId);
            reject(new Error(String(res?.error || 'Не удалось отправить запрос')));
          }
        })
        .catch((err) => {
          clearTimeout(timer);
          pendingRpc.delete(rpcId);
          reject(err);
        });
    });
  },
  window: Object.freeze({
    minimize() {
      if (!isEmbeddedSurface()) ipcRenderer.send('octo:win-control', 'minimize');
    },
    maximize() {
      if (!isEmbeddedSurface()) ipcRenderer.send('octo:win-control', 'maximize');
    },
    close() {
      requestSurfaceClose();
    },
    setTitle(title) {
      return callPanelApi('ui.window.update', { title: String(title ?? '') });
    },
    setBounds(bounds) {
      const patch = bounds && typeof bounds === 'object' ? bounds : {};
      return callPanelApi('ui.window.update', {
        x: patch.x,
        y: patch.y,
        width: patch.width,
        height: patch.height,
      });
    },
    setAlwaysOnTop(flag) {
      return callPanelApi('ui.window.update', { alwaysOnTop: Boolean(flag) });
    },
    setIgnoreMouseEvents(flag) {
      return callPanelApi('ui.window.update', { ignoreMouseEvents: Boolean(flag) });
    },
    focus() {
      return callPanelApi('ui.window.update', { focus: true });
    },
    hide() {
      return callPanelApi('ui.window.update', { visible: false });
    },
    show() {
      return callPanelApi('ui.window.update', { visible: true });
    },
  }),
});

contextBridge.exposeInMainWorld('octoPanel', panelApi);
