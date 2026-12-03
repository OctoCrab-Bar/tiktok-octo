'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Мост для плагина.
 *
 * Плагин видит только этот объект: ни require, ни process, ни ipcRenderer.
 * Все вызовы уходят в main, где проверяются разрешения из манифеста. Сами
 * колбэки живут здесь, в preload, поэтому плагин не может подменить обработчик
 * команды уже после регистрации.
 */

const arg = process.argv.find((value) => value.startsWith('--octo-plugin-id='));
const pluginId = arg ? arg.slice('--octo-plugin-id='.length) : '';

function reportError(error, { fatal = false } = {}) {
  const message =
    error && error.stack
      ? error.stack
      : error && typeof error === 'object' && typeof error.message === 'string'
        ? error.message
        : String(error);
  ipcRenderer.invoke('octo:plugin-api', 'log', { args: [message] }).catch(() => {});
  if (fatal) ipcRenderer.send('octo:plugin-runtime-error', message);
}

let init = { ok: false };
try {
  init = ipcRenderer.sendSync('octo:plugin-init');
} catch (error) {
  reportError(error, { fatal: true });
}

if (!init || !init.ok) {
  throw new Error(`Плагин ${pluginId || '(без id)'} не зарегистрирован в приложении`);
}

let settings = { ...(init.settings || {}) };
let permissions = [...(init.plugin.permissions || [])];
let activated = false;
const activateHandlers = [];
const deactivateHandlers = [];
const pageReadyHandlers = [];
const pageNavigateHandlers = [];
const settingsHandlers = [];
const settingActionHandlers = [];
const themeHandlers = [];
const playbackHandlers = [];
const pageMessageHandlers = [];
const videoChangeHandlers = [];
const resourceHandlers = [];
const downloadChangeHandlers = [];
const windowMessageHandlers = [];
const windowCloseHandlers = [];
const watchers = new Map();
const commands = new Map();
const panelRows = new Map();
const contextItems = new Map();
const shortcuts = new Map();
const toolbarHandlers = new Map();

function register(list, callback) {
  if (typeof callback !== 'function') return () => {};
  list.push(callback);
  return () => {
    const index = list.indexOf(callback);
    if (index >= 0) list.splice(index, 1);
  };
}

async function runHandler(callback, ...args) {
  try {
    return await callback(...args);
  } catch (error) {
    reportError(error);
    return undefined;
  }
}

function runAll(list, ...args) {
  for (const callback of [...list]) runHandler(callback, ...args);
}

async function call(method, payload) {
  const response = await ipcRenderer.invoke('octo:plugin-api', method, payload);
  if (!response || response.ok !== true) {
    // Простой объект, а не Error: contextBridge теряет свои поля у Error,
    // а __octo_shim.js в мире плагина собирает из него Error со status/mimeType.
    const err = {
      __octoError: true,
      message: String(response?.error || 'Плагин: вызов API отклонён'),
    };
    if (response?.status !== undefined) err.status = response.status;
    if (response?.mimeType !== undefined) err.mimeType = response.mimeType;
    throw err;
  }
  return response.result;
}

async function addCommand(spec) {
  if (!spec || typeof spec !== 'object') throw new Error('commands.add: нужен объект');
  if (typeof spec.id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(spec.id)) {
    throw new Error('commands.add: некорректный id');
  }
  if (typeof spec.title !== 'string' || !spec.title.trim()) {
    throw new Error('commands.add: нужен title');
  }
  if (typeof spec.run !== 'function') throw new Error('commands.add: нужен run()');

  commands.set(spec.id, spec.run);
  try {
    return await call('command.add', {
      id: spec.id,
      title: spec.title,
      description: spec.description,
    });
  } catch (error) {
    commands.delete(spec.id);
    throw error;
  }
}

async function addPanelRow(spec) {
  if (!spec || typeof spec !== 'object') throw new Error('ui.panelRow: нужен объект');
  if (typeof spec.id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(spec.id)) {
    throw new Error('ui.panelRow: некорректный id');
  }
  if (typeof spec.label !== 'string' || !spec.label.trim()) {
    throw new Error('ui.panelRow: нужен label');
  }
  if (typeof spec.run !== 'function') throw new Error('ui.panelRow: нужен run()');

  panelRows.set(spec.id, spec.run);
  try {
    return await call('panel.add', {
      id: spec.id,
      label: spec.label,
      description: spec.description,
      badge: spec.badge,
    });
  } catch (error) {
    panelRows.delete(spec.id);
    throw error;
  }
}

async function updatePanelRow(id, patch) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(id)) {
    throw new Error('ui.updatePanelRow: некорректный id');
  }
  const options = patch && typeof patch === 'object' ? patch : {};
  if (typeof options.run === 'function') panelRows.set(id, options.run);
  return call('panel.update', {
    id,
    label: options.label,
    description: options.description,
    badge: options.badge,
  });
}

async function addContextItem(spec) {
  if (!spec || typeof spec !== 'object') throw new Error('ui.contextMenu.add: нужен объект');
  if (typeof spec.id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(spec.id)) {
    throw new Error('ui.contextMenu.add: некорректный id');
  }
  if (typeof spec.title !== 'string' || !spec.title.trim()) {
    throw new Error('ui.contextMenu.add: нужен title');
  }
  if (typeof spec.run !== 'function') throw new Error('ui.contextMenu.add: нужен run()');

  contextItems.set(spec.id, spec.run);
  try {
    return await call('contextMenu.add', {
      id: spec.id,
      title: spec.title,
      description: spec.description,
    });
  } catch (error) {
    contextItems.delete(spec.id);
    throw error;
  }
}

async function addShortcut(spec) {
  if (!spec || typeof spec !== 'object') throw new Error('shortcuts.add: нужен объект');
  if (typeof spec.id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(spec.id)) {
    throw new Error('shortcuts.add: некорректный id');
  }
  if (typeof spec.title !== 'string' || !spec.title.trim()) {
    throw new Error('shortcuts.add: нужен title');
  }
  if (typeof spec.run !== 'function') throw new Error('shortcuts.add: нужен run()');
  if (typeof spec.accelerator !== 'string' || !spec.accelerator.trim()) {
    throw new Error('shortcuts.add: нужен accelerator');
  }

  shortcuts.set(spec.id, spec.run);
  try {
    return await call('shortcuts.add', {
      id: spec.id,
      title: spec.title,
      accelerator: spec.accelerator,
    });
  } catch (error) {
    shortcuts.delete(spec.id);
    throw error;
  }
}

async function addToolbarButton(spec) {
  if (!spec || typeof spec !== 'object') throw new Error('ui.toolbar.add: нужен объект');
  if (typeof spec.id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(spec.id)) {
    throw new Error('ui.toolbar.add: некорректный id');
  }
  if (typeof spec.title !== 'string' || !spec.title.trim()) {
    throw new Error('ui.toolbar.add: нужен title');
  }
  if (typeof spec.run !== 'function') throw new Error('ui.toolbar.add: нужен run()');

  toolbarHandlers.set(spec.id, spec.run);
  try {
    return await call('ui.toolbar.add', {
      id: spec.id,
      title: spec.title,
      icon: spec.icon,
      badge: spec.badge,
      active: spec.active,
    });
  } catch (error) {
    toolbarHandlers.delete(spec.id);
    throw error;
  }
}

async function updateToolbarButton(id, patch) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(id)) {
    throw new Error('ui.toolbar.update: некорректный id');
  }
  const options = patch && typeof patch === 'object' ? patch : {};
  if (typeof options.run === 'function') toolbarHandlers.set(id, options.run);
  return call('ui.toolbar.update', {
    id,
    title: options.title,
    icon: options.icon,
    badge: options.badge,
    active: options.active,
  });
}

function resourceMatchesFilter(item, filter) {
  if (!filter || typeof filter !== 'object') return true;
  if (filter.kind && filter.kind !== 'all') {
    if (filter.kind === 'media') {
      if (item.kind !== 'video' && item.kind !== 'audio') return false;
    } else if (item.kind !== filter.kind) {
      return false;
    }
  }
  if (typeof filter.mimePrefix === 'string' && filter.mimePrefix.trim()) {
    if (!String(item.mimeType || '').startsWith(filter.mimePrefix.trim().toLowerCase())) {
      return false;
    }
  }
  if (typeof filter.urlIncludes === 'string' && filter.urlIncludes) {
    if (!String(item.url || '').includes(filter.urlIncludes)) return false;
  }
  return true;
}

ipcRenderer.on('octo:plugin-event', (_event, message) => {
  if (!message || typeof message !== 'object') return;
  switch (message.type) {
    case 'activate':
      activated = true;
      runAll(activateHandlers);
      break;
    case 'deactivate':
      Promise.allSettled(deactivateHandlers.map((callback) => runHandler(callback))).finally(() => {
        ipcRenderer.send('octo:plugin-event-done', message.token);
      });
      break;
    case 'page-ready':
      runAll(pageReadyHandlers, { url: message.url || '', title: message.title || '' });
      break;
    case 'page-navigate':
      runAll(pageNavigateHandlers, { url: message.url || '', title: message.title || '' });
      break;
    case 'settings-changed':
      settings = { ...(message.settings || {}) };
      runAll(settingsHandlers, { ...settings });
      break;
    case 'permissions-changed':
      permissions = Array.isArray(message.permissions) ? [...message.permissions] : [];
      break;
    case 'setting-action':
      runAll(settingActionHandlers, String(message.key || ''));
      break;
    case 'theme-changed':
      runAll(themeHandlers, {
        mode: message.mode || 'dark',
        dark: Boolean(message.dark),
        amoled: Boolean(message.amoled),
        palette: message.palette || 'octo-lavender',
        tokens: message.tokens || {},
      });
      break;
    case 'playback-changed':
      runAll(playbackHandlers, {
        playing: Boolean(message.playing),
        muted: Boolean(message.muted),
        volume: Number(message.volume ?? 1),
        speed: Number(message.speed ?? 1),
        url: message.url || '',
      });
      break;
    case 'page-watch': {
      const handler = watchers.get(message.id);
      if (handler) {
        const eventPayload = {
          id: message.id,
          count: Number(message.count) || 0,
          matched: Boolean(message.matched),
          texts: Array.isArray(message.texts) ? message.texts : [],
        };
        if (Array.isArray(message.items)) eventPayload.items = message.items;
        runHandler(handler, eventPayload);
      }
      break;
    }
    case 'page-message': {
      const channel = String(message.channel || '');
      for (const entry of [...pageMessageHandlers]) {
        if (entry.channel === null) {
          runHandler(entry.callback, { channel, data: message.data });
        } else if (entry.channel === channel) {
          runHandler(entry.callback, message.data, channel);
        }
      }
      break;
    }
    case 'video-changed':
      runAll(videoChangeHandlers, message);
      break;
    case 'page-resource': {
      const item = message.item;
      if (!item) break;
      for (const entry of [...resourceHandlers]) {
        if (resourceMatchesFilter(item, entry.filter)) {
          runHandler(entry.callback, item);
        }
      }
      break;
    }
    case 'downloads-changed':
      if (message.item) runAll(downloadChangeHandlers, message.item);
      break;
    case 'window-message':
      runAll(windowMessageHandlers, { id: String(message.id || ''), data: message.data });
      break;
    case 'window-closed':
      runAll(windowCloseHandlers, { id: String(message.id || '') });
      break;
    case 'toolbar': {
      const handler = toolbarHandlers.get(message.id);
      if (handler) runHandler(handler);
      break;
    }
    case 'command': {
      const handler = commands.get(message.id);
      if (handler) runHandler(handler, message.payload);
      break;
    }
    case 'panel-row': {
      const handler = panelRows.get(message.id);
      if (handler) runHandler(handler);
      break;
    }
    case 'context-menu': {
      const handler = contextItems.get(message.id);
      if (handler) runHandler(handler, message.context || {});
      break;
    }
    case 'shortcut': {
      const handler = shortcuts.get(message.id);
      if (handler) runHandler(handler);
      break;
    }
    default:
      break;
  }
});

window.addEventListener(
  'load',
  () => {
    ipcRenderer.invoke('octo:plugin-api', 'ready').catch(reportError);
  },
  { once: true },
);

window.addEventListener('error', (event) => {
  reportError(event.error || event.message || 'Неизвестная ошибка плагина', { fatal: true });
});

window.addEventListener('unhandledrejection', (event) => {
  reportError(event.reason || 'Необработанный Promise в плагине');
});

const api = {
  apiVersion: 1,
  plugin: Object.freeze({
    id: init.plugin.id,
    name: init.plugin.name,
    version: init.plugin.version,
    author: init.plugin.author,
    permissions: Object.freeze([...(init.plugin.permissions || [])]),
  }),
  app: Object.freeze({
    ...init.app,
    getState() {
      return call('app.getState', {});
    },
  }),
  onActivate(callback) {
    const off = register(activateHandlers, callback);
    if (activated && typeof callback === 'function') runHandler(callback);
    return off;
  },
  onDeactivate(callback) {
    return register(deactivateHandlers, callback);
  },
  onPageReady(callback) {
    return register(pageReadyHandlers, callback);
  },
  onPageNavigate(callback) {
    return register(pageNavigateHandlers, callback);
  },
  onSettingsChange(callback) {
    return register(settingsHandlers, callback);
  },
  onSettingAction(callback) {
    return register(settingActionHandlers, callback);
  },
  onThemeChange(callback) {
    return register(themeHandlers, callback);
  },
  settings: {
    get() {
      return { ...settings };
    },
    set(key, value) {
      return call('settings.set', { key: String(key), value });
    },
  },
  theme: {
    get() {
      return call('theme.get', {});
    },
  },
  storage: {
    get(key) {
      return call('storage.get', { key: String(key) });
    },
    set(key, value) {
      return call('storage.set', { key: String(key), value });
    },
    remove(key) {
      return call('storage.remove', { key: String(key) });
    },
    clear() {
      return call('storage.clear', {});
    },
    keys() {
      return call('storage.keys', {});
    },
    usage() {
      return call('storage.usage', {});
    },
    getAll() {
      return call('storage.getAll', {});
    },
    setMany(entries) {
      return call('storage.setMany', { entries });
    },
  },
  assets: {
    read(relPath, encoding = 'utf8') {
      return call('assets.read', { path: String(relPath), encoding });
    },
    list() {
      return call('assets.list', {});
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
      return `octo-plugin://${init.plugin.id}/${clean}`;
    },
  },
  commands: {
    add(spec) {
      return addCommand(spec);
    },
    remove(id) {
      commands.delete(String(id));
      return call('command.remove', { id: String(id) });
    },
  },
  ui: {
    panelRow(spec) {
      return addPanelRow(spec);
    },
    updatePanelRow(id, patch) {
      return updatePanelRow(id, patch);
    },
    removePanelRow(id) {
      panelRows.delete(String(id));
      return call('panel.remove', { id: String(id) });
    },
    confirm(spec = {}) {
      const options = spec && typeof spec === 'object' ? spec : {};
      return call('ui.confirm', {
        title: options.title,
        message: options.message,
        confirmText: options.confirmText,
        cancelText: options.cancelText,
      });
    },
    prompt(spec = {}) {
      const options = spec && typeof spec === 'object' ? spec : {};
      return call('ui.prompt', {
        title: options.title,
        message: options.message,
        placeholder: options.placeholder,
        defaultValue: options.defaultValue,
        confirmText: options.confirmText,
        cancelText: options.cancelText,
      });
    },
    pick(spec = {}) {
      const options = spec && typeof spec === 'object' ? spec : {};
      return call('ui.pick', {
        title: options.title,
        placeholder: options.placeholder,
        items: options.items,
      });
    },
    contextMenu: {
      add(spec) {
        return addContextItem(spec);
      },
      remove(id) {
        contextItems.delete(String(id));
        return call('contextMenu.remove', { id: String(id) });
      },
    },
    overlay: {
      show(spec) {
        const options = spec && typeof spec === 'object' ? spec : {};
        return call('overlay.show', {
          id: options.id,
          text: String(options.text || '').slice(0, 200),
          subtext: typeof options.subtext === 'string' ? options.subtext.slice(0, 120) : undefined,
          progress: options.progress,
          position: options.position,
          tone: options.tone,
          timeoutMs: options.timeoutMs === 0 ? 0 : Number(options.timeoutMs) || 2500,
        });
      },
      hide(id) {
        return call('overlay.hide', { id: String(id) });
      },
    },
    window: {
      open(spec = {}) {
        return call('ui.window.open', spec);
      },
      close(id = 'main') {
        return call('ui.window.close', { id: String(id) });
      },
      postMessage(idOrData, maybeData) {
        const hasTwo = arguments.length >= 2;
        return call('ui.window.postMessage', {
          id: hasTwo ? String(idOrData) : 'main',
          data: hasTwo ? maybeData : idOrData,
        });
      },
      onMessage(callback) {
        if (!permissions.includes('ui:window')) {
          throw new Error('Нет разрешения ui:window');
        }
        return register(windowMessageHandlers, callback);
      },
      onClose(callback) {
        if (!permissions.includes('ui:window')) {
          throw new Error('Нет разрешения ui:window');
        }
        return register(windowCloseHandlers, callback);
      },
      list() {
        return call('ui.window.list', {});
      },
      isOpen(id = 'main') {
        return call('ui.window.isOpen', { id: String(id) });
      },
    },
    toolbar: {
      add(spec) {
        return addToolbarButton(spec);
      },
      update(id, patch) {
        return updateToolbarButton(id, patch);
      },
      remove(id) {
        toolbarHandlers.delete(String(id));
        return call('ui.toolbar.remove', { id: String(id) });
      },
    },
  },
  shortcuts: {
    add(spec) {
      return addShortcut(spec);
    },
    remove(id) {
      shortcuts.delete(String(id));
      return call('shortcuts.remove', { id: String(id) });
    },
  },
  secrets: {
    get(key) {
      return call('secrets.get', { key: String(key) });
    },
    set(key, value) {
      return call('secrets.set', { key: String(key), value: String(value) });
    },
    remove(key) {
      return call('secrets.remove', { key: String(key) });
    },
    clear() {
      return call('secrets.clear', {});
    },
  },
  page: {
    injectCSS(css) {
      if (typeof css !== 'string') throw new Error('page.injectCSS принимает строку');
      return call('page.css', { css });
    },
    setCSS(id, css) {
      if (typeof id !== 'string') throw new Error('page.setCSS принимает id и css');
      if (typeof css !== 'string') throw new Error('page.setCSS принимает строку CSS');
      return call('page.setCSS', { id, css });
    },
    removeCSS(id) {
      return call('page.removeCSS', { id: String(id) });
    },
    run(code, args) {
      if (typeof code !== 'string') throw new Error('page.run принимает строку кода');
      return call('page.run', { code, args });
    },
    postMessage(channel, data) {
      return call('page.postMessage', { channel: String(channel || ''), data });
    },
    onMessage(channelOrCb, maybeCb) {
      if (!permissions.includes('page:script')) {
        throw new Error('Нет разрешения page:script');
      }
      const hasChannel = typeof channelOrCb === 'string';
      const channel = hasChannel ? channelOrCb : null;
      const callback = hasChannel ? maybeCb : channelOrCb;
      if (typeof callback !== 'function') return () => {};
      const entry = { channel, callback };
      pageMessageHandlers.push(entry);
      return () => {
        const idx = pageMessageHandlers.indexOf(entry);
        if (idx >= 0) pageMessageHandlers.splice(idx, 1);
      };
    },
    waitFor(selector, options = {}) {
      if (typeof selector !== 'string' || !selector.trim()) {
        throw new Error('page.waitFor: нужен CSS-селектор');
      }
      const opts = options && typeof options === 'object' ? options : {};
      return call('page.waitFor', { selector, timeoutMs: opts.timeoutMs });
    },
    getMediaInfo() {
      return call('page.getMediaInfo', {});
    },
    onVideoChange(callback) {
      if (!permissions.includes('page:script')) {
        throw new Error('Нет разрешения page:script');
      }
      if (typeof callback !== 'function') return () => {};
      const wasEmpty = videoChangeHandlers.length === 0;
      const off = register(videoChangeHandlers, callback);
      if (wasEmpty) {
        call('page.videoWatch', { enabled: true }).catch(() => {});
      }
      return () => {
        off();
        if (videoChangeHandlers.length === 0) {
          call('page.videoWatch', { enabled: false }).catch(() => {});
        }
      };
    },
    async watch(id, selector, callback, options = {}) {
      if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(id)) {
        throw new Error('page.watch: некорректный id');
      }
      if (typeof selector !== 'string' || !selector.trim()) {
        throw new Error('page.watch: нужен CSS-селектор');
      }
      if (typeof callback !== 'function') {
        throw new Error('page.watch: нужен callback');
      }
      const opts = options && typeof options === 'object' ? options : {};
      watchers.set(id, callback);
      try {
        await call('page.watch', {
          id,
          selector,
          attributes: opts.attributes,
          limit: opts.limit,
        });
      } catch (error) {
        watchers.delete(id);
        throw error;
      }
      return () => {
        watchers.delete(id);
        return call('page.unwatch', { id }).catch(() => {});
      };
    },
    unwatch(id) {
      watchers.delete(String(id));
      return call('page.unwatch', { id: String(id) });
    },
    getResources(filter = {}) {
      return call('page.getResources', filter && typeof filter === 'object' ? filter : {});
    },
    onResource(callback, filter = {}) {
      if (!permissions.includes('page:network')) {
        throw new Error('Нет разрешения page:network');
      }
      if (typeof callback !== 'function') return () => {};
      const entry = {
        callback,
        filter: filter && typeof filter === 'object' ? filter : {},
      };
      resourceHandlers.push(entry);
      return () => {
        const idx = resourceHandlers.indexOf(entry);
        if (idx >= 0) resourceHandlers.splice(idx, 1);
      };
    },
    clearResources() {
      return call('page.clearResources', {});
    },
  },
  session: {
    fetch(url, options = {}) {
      return call('session.fetch', { url: String(url), ...(options || {}) });
    },
  },
  net: {
    fetch(url, options = {}) {
      return call('net.fetch', { url: String(url), ...(options || {}) });
    },
  },
  playback: {
    status() {
      return call('playback.status', {});
    },
    playPause() {
      return call('playback.playPause', {});
    },
    play() {
      return call('playback.play', {});
    },
    pause() {
      return call('playback.pause', {});
    },
    setMuted(muted) {
      return call('playback.setMuted', { muted: Boolean(muted) });
    },
    toggleMute() {
      return call('playback.toggleMute', {});
    },
    seek(seconds) {
      return call('playback.seek', { seconds: Number(seconds) });
    },
    setVolume(value) {
      return call('playback.volume', { value: Number(value) });
    },
    setSpeed(value) {
      return call('playback.speed', { value: Number(value) });
    },
    setLoop(enabled) {
      return call('playback.setLoop', { enabled: Boolean(enabled) });
    },
    setEqualizer(mode) {
      return call('playback.setEqualizer', { mode: String(mode || 'off') });
    },
    setFit(fit) {
      return call('playback.setFit', { fit: String(fit || 'auto') });
    },
    setPicture(patch = {}) {
      return call('playback.setPicture', patch);
    },
    resetPicture() {
      return call('playback.resetPicture', {});
    },
    setAbLoop(point) {
      const val = point && typeof point === 'object' ? point.point : point;
      return call('playback.setAbLoop', { point: String(val || 'a') });
    },
    clearAbLoop() {
      return call('playback.clearAbLoop', {});
    },
    stepFrame(direction = 1) {
      return call('playback.stepFrame', { direction: Number(direction) < 0 ? -1 : 1 });
    },
    togglePip() {
      return call('playback.togglePip', {});
    },
    onChange(callback) {
      if (!permissions.includes('playback')) {
        throw new Error('Нет разрешения playback');
      }
      return register(playbackHandlers, callback);
    },
  },
  feed: {
    next() {
      return call('feed.next', {});
    },
    prev() {
      return call('feed.prev', {});
    },
  },
  downloads: {
    add(url, options = {}) {
      return call('downloads.add', {
        url: String(url),
        ...(options && typeof options === 'object' ? options : {}),
      });
    },
    download(url, options = {}) {
      return call('downloads.download', {
        url: String(url),
        ...(options && typeof options === 'object' ? options : {}),
      });
    },
    save(spec = {}) {
      return call('downloads.save', spec && typeof spec === 'object' ? spec : {});
    },
    list() {
      return call('downloads.list', {});
    },
    get(id) {
      return call('downloads.get', { id: String(id) });
    },
    wait(id, timeoutMs) {
      return call('downloads.wait', { id: String(id), timeoutMs });
    },
    pause(id) {
      return call('downloads.pause', { id: String(id) });
    },
    resume(id) {
      return call('downloads.resume', { id: String(id) });
    },
    cancel(id) {
      return call('downloads.cancel', { id: String(id) });
    },
    showInFolder(id) {
      return call('downloads.showInFolder', { id: String(id) });
    },
    extractAudio(id) {
      return call('downloads.extractAudio', { id: String(id) });
    },
    onChange(callback) {
      if (!permissions.includes('downloads')) {
        throw new Error('Нет разрешения downloads');
      }
      return register(downloadChangeHandlers, callback);
    },
  },
  library: {
    list() {
      return call('library.list', {});
    },
    addCurrent(options = {}) {
      return call('library.addCurrent', options && typeof options === 'object' ? options : {});
    },
    add(item = {}) {
      return call('library.add', item && typeof item === 'object' ? item : {});
    },
    remove(id) {
      return call('library.remove', { id: String(id) });
    },
    setNote(id, note) {
      return call('library.setNote', { id: String(id), note: String(note || '') });
    },
    toggleQueue(id) {
      return call('library.toggleQueue', { id: String(id) });
    },
    clearQueue() {
      return call('library.clearQueue', {});
    },
    open(id) {
      return call('library.open', { id: String(id) });
    },
  },
  notes: {
    list() {
      return call('notes.list', {});
    },
    get(author) {
      return call('notes.get', { author: String(author || '') });
    },
    set(author, payload = {}) {
      return call('notes.set', {
        author: String(author || ''),
        ...(payload && typeof payload === 'object' ? payload : {}),
      });
    },
    remove(author) {
      return call('notes.remove', { author: String(author || '') });
    },
  },
  history: {
    list(options = {}) {
      return call('history.list', options && typeof options === 'object' ? options : {});
    },
    remove(id) {
      return call('history.remove', { id: String(id) });
    },
    clear() {
      return call('history.clear', {});
    },
    open(id) {
      return call('history.open', { id: String(id) });
    },
  },
  capture: {
    frame(options = {}) {
      return call('capture.frame', options && typeof options === 'object' ? options : {});
    },
  },
  i18n: {
    get() {
      return call('i18n.get', {});
    },
  },
  clipboard: {
    write(text) {
      return call('clipboard.write', { text: String(text) });
    },
    writeImage(image) {
      return call('clipboard.writeImage', { image });
    },
    readText() {
      return call('clipboard.readText', {});
    },
  },
  os: {
    notify(spec = {}) {
      return call('os.notify', {
        title: String(spec.title || ''),
        body: String(spec.body || ''),
      });
    },
  },
  navigate(url) {
    return call('navigate', { url: String(url) });
  },
  openExternal(url) {
    return call('openExternal', { url: String(url) });
  },
  notify(text) {
    return call('notify', { text: String(text) });
  },
  log(...args) {
    const values = args.map((item) => {
      if (typeof item === 'string') return item;
      try {
        return JSON.stringify(item);
      } catch {
        return String(item);
      }
    });
    ipcRenderer.invoke('octo:plugin-api', 'log', { args: values }).catch(() => {});
  },
};

Object.freeze(api);
contextBridge.exposeInMainWorld('__octoBridge', api);
