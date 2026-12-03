'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, ipcMain } = require('electron');
const { ctx } = require('../app-context');
const cosmetics = require('../cosmetics');
const windowChrome = require('../window-chrome');
const { isSafeRelativePath } = require('./manifest');
const { LIMITS, PROTOCOL } = require('./constants');
const state = require('./state');
const logger = require('../logger');

/**
 * Песочные HTML-окна плагинов (octo.ui.window.*).
 *
 * Каждое окно грузится из octo-plugin://<id>/<file>.html в той же изолированной
 * сессии без Node и без внешней сети, получает токены темы MD3 и общается с
 * хостом плагина только через структурированный postMessage/onMessage.
 */

const LOCAL_ID_RE = /^[a-zA-Z0-9._-]{1,48}$/;
const panelWindows = new Map();
const senderIndex = new WeakMap();
let ipcInstalled = false;
let sendToHost = null;

function pluginMap(pluginId) {
  let map = panelWindows.get(pluginId);
  if (!map) {
    map = new Map();
    panelWindows.set(pluginId, map);
  }
  return map;
}

function themePayload() {
  return {
    mode: ctx.themeMode || 'dark',
    ...cosmetics.getThemePayload(),
  };
}

function resolveHtmlPath(entry, relFile) {
  if (!isSafeRelativePath(relFile) || !/\.html?$/i.test(relFile)) return '';
  const root = entry.record?.devDir || state.pluginDir(entry.id);
  const candidate = path.join(root, ...relFile.split('/'));
  try {
    const realRoot = fs.realpathSync(root);
    const realFile = fs.realpathSync(candidate);
    const rel = path.relative(realRoot, realFile);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '';
    const stat = fs.statSync(realFile);
    if (!stat.isFile() || stat.size > LIMITS.fileBytes) return '';
    return relFile;
  } catch {
    return '';
  }
}

function installIpc({ sendFn } = {}) {
  if (typeof sendFn === 'function') sendToHost = sendFn;
  if (ipcInstalled) return;
  ipcInstalled = true;

  ipcMain.on('octo:plugin-panel-init', (event) => {
    const rec = senderIndex.get(event.sender);
    if (!rec || !rec.entry) {
      event.returnValue = { ok: false };
      return;
    }
    event.returnValue = {
      ok: true,
      plugin: {
        id: rec.entry.manifest.id,
        name: rec.entry.manifest.name,
        version: rec.entry.manifest.version,
      },
      windowId: rec.id,
      title: rec.title,
      customChrome: rec.customChrome,
      theme: themePayload(),
    };
  });

  ipcMain.handle('octo:plugin-panel-msg', async (event, data) => {
    const rec = senderIndex.get(event.sender);
    if (!rec || !rec.entry || !rec.entry.active) {
      return { ok: false, error: 'Окно плагина не активно' };
    }
    let cloned;
    try {
      const json = JSON.stringify(data === undefined ? null : data);
      if (json && json.length > 512 * 1024) {
        return { ok: false, error: 'Сообщение больше 512 КБ' };
      }
      cloned = json ? JSON.parse(json) : null;
    } catch {
      return { ok: false, error: 'Сообщение должно сериализоваться в JSON' };
    }
    if (sendToHost) {
      sendToHost(rec.entry, 'window-message', { id: rec.id, data: cloned });
    }
    return { ok: true };
  });
}

function open(entry, spec, { hasPermissionFn, createSessionFn, sendFn } = {}) {
  installIpc({ sendFn });
  if (hasPermissionFn && !hasPermissionFn(entry, 'ui:window')) {
    return { ok: false, error: 'Нет разрешения ui:window' };
  }

  const id = typeof spec?.id === 'string' && spec.id.trim() ? spec.id.trim() : 'main';
  if (!LOCAL_ID_RE.test(id)) return { ok: false, error: 'Некорректный id окна' };

  const map = pluginMap(entry.id);
  const existing = map.get(id);
  if (existing && existing.win && !existing.win.isDestroyed()) {
    if (typeof spec?.title === 'string' && spec.title.trim()) {
      existing.title = spec.title.trim().slice(0, 80);
      existing.win.setTitle(existing.title);
    }
    if (existing.win.isMinimized()) existing.win.restore();
    existing.win.show();
    existing.win.focus();
    return { ok: true, result: { id, open: true, reused: true } };
  }

  if (map.size >= LIMITS.maxPluginWindows) {
    return { ok: false, error: `Максимум ${LIMITS.maxPluginWindows} окон для одного плагина` };
  }

  const rawFile = typeof spec?.file === 'string' ? spec.file.trim().replace(/^\/+/, '') : '';
  const safeFile = resolveHtmlPath(entry, rawFile);
  if (!safeFile) {
    return { ok: false, error: 'Укажите существующий .html-файл внутри пакета плагина' };
  }

  const width = Math.min(1600, Math.max(260, Math.round(Number(spec?.width) || 520)));
  const height = Math.min(1200, Math.max(220, Math.round(Number(spec?.height) || 640)));
  const minWidth = Math.min(width, Math.max(200, Math.round(Number(spec?.minWidth) || 320)));
  const minHeight = Math.min(height, Math.max(180, Math.round(Number(spec?.minHeight) || 260)));
  const title =
    typeof spec?.title === 'string' && spec.title.trim()
      ? spec.title.trim().slice(0, 80)
      : entry.manifest.name;
  const customChrome = spec?.customChrome === true;
  const ses =
    entry.session || (createSessionFn ? createSessionFn(entry.id, entry.manifest, entry) : null);

  const win = new BrowserWindow(
    windowChrome.framelessOptions({
      width,
      height,
      minWidth,
      minHeight,
      resizable: spec?.resizable !== false,
      alwaysOnTop: spec?.alwaysOnTop === true,
      show: false,
      title,
      webPreferences: {
        preload: path.join(__dirname, '../plugin-panel-preload.js'),
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webviewTag: false,
        spellcheck: false,
      },
    }),
  );

  windowChrome.attach(win, { closeOnEscape: spec?.closeOnEscape !== false });

  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event) => event.preventDefault());
  wc.on('will-redirect', (event) => event.preventDefault());
  wc.on('will-attach-webview', (event) => event.preventDefault());

  const record = { id, win, wc, entry, title, file: safeFile, customChrome };
  map.set(id, record);
  senderIndex.set(wc, record);

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.show();
      win.focus();
    }
  });

  win.on('closed', () => {
    const currentMap = panelWindows.get(entry.id);
    if (currentMap && currentMap.get(id) === record) {
      currentMap.delete(id);
      if (currentMap.size === 0) panelWindows.delete(entry.id);
    }
    if (sendToHost && entry.active) {
      sendToHost(entry, 'window-closed', { id });
    }
  });

  const url = `${PROTOCOL}://${entry.id}/${safeFile}`;
  win.loadURL(url).catch((err) => {
    logger.warn('plugin-win', 'failed to load plugin window', {
      id: entry.id,
      windowId: id,
      error: err?.message,
    });
  });

  logger.info('plugin-win', 'opened plugin window', {
    id: entry.id,
    windowId: id,
    file: safeFile,
  });
  return { ok: true, result: { id, open: true, reused: false } };
}

function postMessage(entry, id, data) {
  const key = typeof id === 'string' && id.trim() ? id.trim() : 'main';
  const rec = panelWindows.get(entry.id)?.get(key);
  if (!rec || !rec.wc || rec.wc.isDestroyed()) {
    return { ok: false, error: 'Окно плагина не открыто' };
  }
  let cloned;
  try {
    const json = JSON.stringify(data === undefined ? null : data);
    if (json && json.length > 512 * 1024) {
      return { ok: false, error: 'Сообщение больше 512 КБ' };
    }
    cloned = json ? JSON.parse(json) : null;
  } catch {
    return { ok: false, error: 'Сообщение должно сериализоваться в JSON' };
  }
  try {
    rec.wc.send('octo:plugin-panel-event', cloned);
    return { ok: true };
  } catch {
    return { ok: false, error: 'Не удалось доставить сообщение окну плагина' };
  }
}

function close(entry, id) {
  const key = typeof id === 'string' && id.trim() ? id.trim() : 'main';
  const rec = panelWindows.get(entry.id)?.get(key);
  if (!rec || !rec.win || rec.win.isDestroyed()) return { ok: true, result: false };
  rec.win.close();
  return { ok: true, result: true };
}

function closeAll(pluginId) {
  const map = panelWindows.get(pluginId);
  if (!map) return;
  for (const rec of [...map.values()]) {
    if (rec.win && !rec.win.isDestroyed()) {
      try {
        rec.win.close();
      } catch {
        try {
          rec.win.destroy();
        } catch {
          /* ignore */
        }
      }
    }
  }
  panelWindows.delete(pluginId);
}

function list(pluginId) {
  const map = panelWindows.get(pluginId);
  if (!map) return [];
  const out = [];
  for (const rec of map.values()) {
    if (rec.win && !rec.win.isDestroyed()) {
      out.push({ id: rec.id, title: rec.title, file: rec.file });
    }
  }
  return out;
}

function isOpen(pluginId, id) {
  const key = typeof id === 'string' && id.trim() ? id.trim() : 'main';
  const rec = panelWindows.get(pluginId)?.get(key);
  return Boolean(rec && rec.win && !rec.win.isDestroyed());
}

function broadcastTheme(payload) {
  for (const map of panelWindows.values()) {
    for (const rec of map.values()) {
      if (rec.wc && !rec.wc.isDestroyed()) {
        try {
          rec.wc.send('octo:plugin-panel-theme', payload);
        } catch {
          /* ignore */
        }
      }
    }
  }
}

module.exports = {
  installIpc,
  open,
  postMessage,
  close,
  closeAll,
  list,
  isOpen,
  broadcastTheme,
};
