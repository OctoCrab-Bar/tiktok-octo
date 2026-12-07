'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, WebContentsView, ipcMain, screen } = require('electron');
const { ctx, layoutSoon, setPopover, pushState } = require('../app-context');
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
const PANEL_API_METHODS = new Set([
  'settings.get',
  'settings.set',
  'storage.get',
  'storage.set',
  'storage.remove',
  'storage.getAll',
  'notify',
  'files.readText',
  'files.readJson',
  'files.readBytes',
  'files.readRange',
  'files.writeText',
  'files.writeJson',
  'files.writeBytes',
  'files.append',
  'files.exists',
  'files.stat',
  'files.list',
  'files.mkdir',
  'files.move',
  'files.copy',
  'files.remove',
  'files.clear',
  'files.usage',
  'files.pickOpen',
  'files.pickSave',
  'files.reveal',
  'files.jsonl.append',
  'files.jsonl.query',
  'files.jsonl.count',
  'files.jsonl.compact',
  'assets.read',
  'assets.list',
  'clipboard.write',
  'clipboard.writeImage',
  'clipboard.readText',
  'openExternal',
  'ui.window.update',
]);
const panelWindows = new Map();
const senderIndex = new WeakMap();
let activeSidebar = null;
let activePopover = null;
let ipcInstalled = false;
let sendToHost = null;
let handleHostApi = null;
let getPanelI18n = null;
let hasPanelPermission = null;

function finiteNum(val) {
  if (val === null || val === undefined || val === '') return NaN;
  return Number(val);
}

function estimatePayloadBytes(value, limit, seen = new WeakSet(), depth = 0) {
  if (depth > 40) throw new Error('Слишком глубокая вложенность данных');
  if (value === null || value === undefined) return 4;
  const t = typeof value;
  if (t === 'boolean') return 5;
  if (t === 'number') return 8;
  if (t === 'string') return Buffer.byteLength(value, 'utf8');
  if (t === 'function' || t === 'symbol' || t === 'bigint') {
    throw new Error('Сообщение не должно содержать функции или символы');
  }
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    if (value.byteLength > limit) throw new Error('Сообщение больше 8 МБ');
    return value.byteLength;
  }
  if (seen.has(value)) throw new Error('Циклическая ссылка в сообщении');
  seen.add(value);
  let total = 2;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      total += estimatePayloadBytes(value[i], limit, seen, depth + 1);
      if (total > limit) throw new Error('Сообщение больше 8 МБ');
    }
    return total;
  }
  for (const [k, v] of Object.entries(value)) {
    total += Buffer.byteLength(k, 'utf8') + estimatePayloadBytes(v, limit, seen, depth + 1);
    if (total > limit) throw new Error('Сообщение больше 8 МБ');
  }
  return total;
}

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
  if (
    relFile === '__data' ||
    relFile.startsWith('__data/') ||
    path.posix.basename(relFile).startsWith('__octo_')
  ) {
    return '';
  }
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

function isMainFrameEvent(event) {
  return !event?.senderFrame || event.senderFrame === event.sender?.mainFrame;
}

function installIpc({ sendFn, handleApiFn, getI18nFn, hasPermissionFn } = {}) {
  if (typeof sendFn === 'function') sendToHost = sendFn;
  if (typeof handleApiFn === 'function') handleHostApi = handleApiFn;
  if (typeof getI18nFn === 'function') getPanelI18n = getI18nFn;
  if (typeof hasPermissionFn === 'function') hasPanelPermission = hasPermissionFn;
  if (ipcInstalled) return;
  ipcInstalled = true;

  ipcMain.on('octo:plugin-panel-init', (event) => {
    const rec = isMainFrameEvent(event) ? senderIndex.get(event.sender) : null;
    if (!rec || !rec.entry) {
      event.returnValue = { ok: false };
      return;
    }
    const i18nMod = require('../i18n');
    const { findAppLanguage } = require('../language-catalog');
    const lang = i18nMod.currentLanguage();
    const i18nBundle = getPanelI18n
      ? getPanelI18n(rec.entry)
      : { locale: lang, dir: findAppLanguage(lang).dir, messages: {} };
    event.returnValue = {
      ok: true,
      plugin: {
        id: rec.entry.manifest.id,
        name: rec.entry.manifest.name,
        version: rec.entry.manifest.version,
      },
      windowId: rec.id,
      surface: rec.surface || 'window',
      title: rec.title,
      customChrome: rec.customChrome,
      theme: themePayload(),
      settings: { ...(rec.entry.record?.settings || {}) },
      i18n: i18nBundle,
    };
  });

  ipcMain.handle('octo:plugin-panel-msg', async (event, data) => {
    if (!isMainFrameEvent(event)) return { ok: false, error: 'Нет доступа из вложенного фрейма' };
    const rec = senderIndex.get(event.sender);
    if (!rec || !rec.entry || !rec.entry.active) {
      return { ok: false, error: 'Окно плагина не активно' };
    }
    const payload = data === undefined ? null : data;
    try {
      estimatePayloadBytes(payload, LIMITS.messageBytes);
    } catch (err) {
      return { ok: false, error: err?.message || 'Недопустимые данные сообщения' };
    }
    if (sendToHost) {
      sendToHost(rec.entry, 'window-message', { id: rec.id, data: payload });
    }
    return { ok: true };
  });

  ipcMain.handle('octo:plugin-panel-api', async (event, method, payload) => {
    if (!isMainFrameEvent(event)) return { ok: false, error: 'Нет доступа из вложенного фрейма' };
    const rec = senderIndex.get(event.sender);
    if (!rec || !rec.entry || !rec.entry.active) {
      return { ok: false, error: 'Окно плагина не активно' };
    }
    if (method === 'i18n.get') {
      if (hasPanelPermission && !hasPanelPermission(rec.entry, 'i18n')) {
        return {
          ok: false,
          error: 'Нет разрешения i18n',
          code: 'PERMISSION_DENIED',
          permission: 'i18n',
        };
      }
      const i18n = require('../i18n');
      const { findAppLanguage } = require('../language-catalog');
      const language = i18n.currentLanguage();
      return { ok: true, result: { locale: language, dir: findAppLanguage(language).dir } };
    }
    if (!PANEL_API_METHODS.has(method) || !handleHostApi) {
      return { ok: false, error: 'Метод недоступен из окна плагина' };
    }
    const scopedPayload =
      method === 'ui.window.update'
        ? { ...(payload && typeof payload === 'object' ? payload : {}), id: rec.id }
        : payload;
    try {
      return await handleHostApi(rec.entry, method, scopedPayload);
    } catch (err) {
      return { ok: false, error: err?.message || 'Ошибка вызова API' };
    }
  });

  ipcMain.on('octo:plugin-surface-close', (event) => {
    if (!isMainFrameEvent(event)) return;
    const rec = senderIndex.get(event.sender);
    if (!rec) return;
    if (rec.surface === 'sidebar' && activeSidebar?.wc === event.sender) {
      closeSidebar(rec.entry);
    } else if (rec.surface === 'popover' && activePopover?.wc === event.sender) {
      closePopover(rec.entry);
    }
  });
}

function clampWindowBounds({ x, y, width, height }) {
  const safeW = Math.min(1600, Math.max(120, Math.round(finiteNum(width) || 520)));
  const safeH = Math.min(1200, Math.max(120, Math.round(finiteNum(height) || 640)));
  const nx = finiteNum(x);
  const ny = finiteNum(y);
  const hasX = Number.isFinite(nx);
  const hasY = Number.isFinite(ny);
  if (!hasX && !hasY) return { width: safeW, height: safeH };
  try {
    const area = screen.getDisplayNearestPoint({
      x: hasX ? Math.round(nx) : 0,
      y: hasY ? Math.round(ny) : 0,
    }).workArea;
    const clampedX = hasX
      ? Math.min(area.x + area.width - 60, Math.max(area.x, Math.round(nx)))
      : area.x;
    const clampedY = hasY
      ? Math.min(area.y + area.height - 60, Math.max(area.y, Math.round(ny)))
      : area.y;
    return { x: clampedX, y: clampedY, width: safeW, height: safeH };
  } catch {
    return { width: safeW, height: safeH };
  }
}

function open(entry, spec, { hasPermissionFn, createSessionFn, sendFn } = {}) {
  installIpc({ sendFn, hasPermissionFn });
  if (hasPermissionFn && !hasPermissionFn(entry, 'ui:window')) {
    return {
      ok: false,
      error: 'Нет разрешения ui:window',
      code: 'PERMISSION_DENIED',
      permission: 'ui:window',
    };
  }

  const id = typeof spec?.id === 'string' && spec.id.trim() ? spec.id.trim() : 'main';
  if (!LOCAL_ID_RE.test(id) || id.startsWith('__')) {
    return { ok: false, error: 'Некорректный id окна' };
  }

  const map = pluginMap(entry.id);
  const existing = map.get(id);
  if (existing && existing.win && !existing.win.isDestroyed()) {
    if (typeof spec?.title === 'string' && spec.title.trim()) {
      existing.title = spec.title.trim().slice(0, 80);
      existing.win.setTitle(existing.title);
      try {
        existing.wc.send('octo:plugin-panel-title', existing.title);
      } catch {
        /* ignore */
      }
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

  const transparent = spec?.transparent === true;
  const minWLimit = transparent ? 80 : 200;
  const minHLimit = transparent ? 80 : 180;
  const width = Math.min(1600, Math.max(minWLimit, Math.round(Number(spec?.width) || 520)));
  const height = Math.min(1200, Math.max(minHLimit, Math.round(Number(spec?.height) || 640)));
  const minWidth = Math.min(
    width,
    Math.max(minWLimit, Math.round(Number(spec?.minWidth) || (transparent ? 80 : 320))),
  );
  const minHeight = Math.min(
    height,
    Math.max(minHLimit, Math.round(Number(spec?.minHeight) || (transparent ? 80 : 260))),
  );
  const positioned = clampWindowBounds({ x: spec?.x, y: spec?.y, width, height });
  const title =
    typeof spec?.title === 'string' && spec.title.trim()
      ? spec.title.trim().slice(0, 80)
      : entry.manifest.name;
  const customChrome = transparent ? true : spec?.customChrome === true;
  const focusable = spec?.focusable !== false;
  const skipTaskbar = spec?.skipTaskbar === true;
  const ignoreMouseEvents = spec?.ignoreMouseEvents === true;
  const ses =
    entry.session || (createSessionFn ? createSessionFn(entry.id, entry.manifest, entry) : null);

  const win = new BrowserWindow(
    windowChrome.framelessOptions({
      ...positioned,
      minWidth,
      minHeight,
      resizable: spec?.resizable !== false,
      alwaysOnTop: spec?.alwaysOnTop === true,
      skipTaskbar,
      focusable,
      ...(transparent ? { transparent: true, backgroundColor: '#00000000', hasShadow: false } : {}),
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

  if (ignoreMouseEvents) {
    win.setIgnoreMouseEvents(true, { forward: true });
  }

  windowChrome.attach(win, { closeOnEscape: spec?.closeOnEscape !== false });

  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event) => event.preventDefault());
  wc.on('will-redirect', (event) => event.preventDefault());
  wc.on('will-attach-webview', (event) => event.preventDefault());
  wc.on('will-prevent-unload', (event) => event.preventDefault());
  wc.on('render-process-gone', () => {
    if (!win.isDestroyed()) win.destroy();
  });

  const record = { id, win, wc, entry, title, file: safeFile, customChrome, surface: 'window' };
  map.set(id, record);
  senderIndex.set(wc, record);

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      if (focusable) {
        win.show();
        win.focus();
      } else {
        win.showInactive();
      }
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

function getEmbeddedRec(pluginId, id) {
  if (id === '__sidebar' && activeSidebar && activeSidebar.pluginId === pluginId) {
    return activeSidebar;
  }
  if (id === '__popover' && activePopover && activePopover.pluginId === pluginId) {
    return activePopover;
  }
  return null;
}

function attachSurfaceView(view) {
  if (!ctx.win || ctx.win.isDestroyed()) return false;
  try {
    ctx.win.contentView.addChildView(view);
    if (activePopover && activePopover.view && activePopover.view !== view) {
      ctx.win.contentView.addChildView(activePopover.view);
    }
    return true;
  } catch {
    return false;
  }
}

function destroyEmbeddedView(rec, hostEventId) {
  if (!rec) return false;
  if (ctx.win && !ctx.win.isDestroyed() && rec.view) {
    try {
      ctx.win.contentView.removeChildView(rec.view);
    } catch {
      /* view уже отцеплен */
    }
  }
  if (rec.wc && !rec.wc.isDestroyed()) {
    try {
      rec.wc.close();
    } catch {
      /* webContents уже закрывается */
    }
  }
  if (sendToHost && rec.entry?.active) {
    sendToHost(rec.entry, 'window-closed', { id: hostEventId });
  }
  return true;
}

function createEmbeddedView(entry, safeFile, ses) {
  const view = new WebContentsView({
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
  });
  const wc = view.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event) => event.preventDefault());
  wc.on('will-redirect', (event) => event.preventDefault());
  wc.on('will-attach-webview', (event) => event.preventDefault());
  wc.on('will-prevent-unload', (event) => event.preventDefault());
  return { view, wc };
}

function openSidebar(entry, spec = {}, { hasPermissionFn, createSessionFn, sendFn } = {}) {
  installIpc({ sendFn, hasPermissionFn });
  if (hasPermissionFn && !hasPermissionFn(entry, 'ui:window')) {
    return {
      ok: false,
      error: 'Нет разрешения ui:window',
      code: 'PERMISSION_DENIED',
      permission: 'ui:window',
    };
  }
  if (!ctx.win || ctx.win.isDestroyed()) {
    return { ok: false, error: 'Главное окно недоступно' };
  }
  const rawFile = typeof spec?.file === 'string' ? spec.file.trim().replace(/^\/+/, '') : '';
  const safeFile = resolveHtmlPath(entry, rawFile);
  if (!safeFile) {
    return { ok: false, error: 'Укажите существующий .html-файл внутри пакета плагина' };
  }
  const width = Math.min(560, Math.max(260, Math.round(finiteNum(spec?.width) || 360)));
  const side = spec?.side === 'left' ? 'left' : 'right';
  const title =
    typeof spec?.title === 'string' && spec.title.trim()
      ? spec.title.trim().slice(0, 80)
      : entry.manifest.name;
  const customChrome = spec?.customChrome === true;

  if (activeSidebar) closeSidebar();
  if (ctx.popover === 'plugins' || ctx.popover === 'agent') {
    setPopover(null);
  }

  const ses =
    entry.session || (createSessionFn ? createSessionFn(entry.id, entry.manifest, entry) : null);
  const { view, wc } = createEmbeddedView(entry, safeFile, ses);
  const record = {
    id: '__sidebar',
    pluginId: entry.id,
    entry,
    view,
    wc,
    title,
    file: safeFile,
    width,
    side,
    customChrome,
    surface: 'sidebar',
  };
  if (!attachSurfaceView(view)) {
    try {
      wc.close();
    } catch {
      /* ignore */
    }
    return { ok: false, error: 'Не удалось прикрепить боковую панель' };
  }
  activeSidebar = record;
  ctx.pluginSidebar = record;
  senderIndex.set(wc, record);

  wc.on('render-process-gone', () => {
    if (activeSidebar === record) closeSidebar();
  });
  wc.once('destroyed', () => {
    if (activeSidebar === record) {
      activeSidebar = null;
      ctx.pluginSidebar = null;
      layoutSoon();
      pushState();
    }
  });

  view.setBackgroundColor('#00000000');
  wc.loadURL(`${PROTOCOL}://${entry.id}/${safeFile}`).catch((err) => {
    logger.warn('plugin-win', 'failed to load plugin sidebar', {
      id: entry.id,
      error: err?.message,
    });
  });
  layoutSoon();
  pushState();
  return { ok: true, result: { id: '__sidebar', open: true, width, side, title, file: safeFile } };
}

function updateSidebar(entry, patch = {}) {
  if (!activeSidebar || activeSidebar.pluginId !== entry.id) {
    return { ok: false, error: 'Боковая панель плагина не открыта' };
  }
  const opts = patch && typeof patch === 'object' ? patch : {};
  if (typeof opts.title === 'string' && opts.title.trim()) {
    activeSidebar.title = opts.title.trim().slice(0, 80);
    try {
      activeSidebar.wc.send('octo:plugin-panel-title', activeSidebar.title);
    } catch {
      /* ignore */
    }
  }
  if (Number.isFinite(finiteNum(opts.width))) {
    activeSidebar.width = Math.min(560, Math.max(260, Math.round(finiteNum(opts.width))));
  }
  if (opts.side === 'left' || opts.side === 'right') {
    activeSidebar.side = opts.side;
  }
  layoutSoon();
  return {
    ok: true,
    result: {
      open: true,
      width: activeSidebar.width,
      side: activeSidebar.side,
      title: activeSidebar.title,
      file: activeSidebar.file,
    },
  };
}

function closeSidebar(entry = null) {
  if (!activeSidebar) return { ok: true, result: false };
  if (entry && activeSidebar.pluginId !== entry.id) return { ok: true, result: false };
  const prev = activeSidebar;
  activeSidebar = null;
  ctx.pluginSidebar = null;
  destroyEmbeddedView(prev, '__sidebar');
  layoutSoon();
  pushState();
  return { ok: true, result: true };
}

function getSidebarInfo(entry) {
  if (!activeSidebar || activeSidebar.pluginId !== entry.id) {
    return { open: false, width: 0, side: 'right', title: '', file: '' };
  }
  return {
    open: true,
    width: activeSidebar.width,
    side: activeSidebar.side,
    title: activeSidebar.title,
    file: activeSidebar.file,
  };
}

function openPopover(entry, spec = {}, { hasPermissionFn, createSessionFn, sendFn } = {}) {
  installIpc({ sendFn, hasPermissionFn });
  if (hasPermissionFn && !hasPermissionFn(entry, 'ui:window')) {
    return {
      ok: false,
      error: 'Нет разрешения ui:window',
      code: 'PERMISSION_DENIED',
      permission: 'ui:window',
    };
  }
  if (!ctx.win || ctx.win.isDestroyed()) {
    return { ok: false, error: 'Главное окно недоступно' };
  }
  const rawFile = typeof spec?.file === 'string' ? spec.file.trim().replace(/^\/+/, '') : '';
  const safeFile = resolveHtmlPath(entry, rawFile);
  if (!safeFile) {
    return { ok: false, error: 'Укажите существующий .html-файл внутри пакета плагина' };
  }
  const width = Math.min(520, Math.max(220, Math.round(finiteNum(spec?.width) || 320)));
  const height = Math.min(600, Math.max(160, Math.round(finiteNum(spec?.height) || 380)));
  const anchor = spec?.anchor === 'left' || spec?.anchor === 'center' ? spec.anchor : 'right';
  const anchorX = Number.isFinite(finiteNum(spec?.x)) ? finiteNum(spec?.x) : null;
  const title =
    typeof spec?.title === 'string' && spec.title.trim()
      ? spec.title.trim().slice(0, 80)
      : entry.manifest.name;
  const customChrome = spec?.customChrome !== false;

  if (activePopover) closePopover();
  if (ctx.popover) setPopover(null);

  const ses =
    entry.session || (createSessionFn ? createSessionFn(entry.id, entry.manifest, entry) : null);
  const { view, wc } = createEmbeddedView(entry, safeFile, ses);
  const record = {
    id: '__popover',
    pluginId: entry.id,
    entry,
    view,
    wc,
    title,
    file: safeFile,
    width,
    height,
    anchor,
    anchorX,
    customChrome,
    surface: 'popover',
  };
  if (!attachSurfaceView(view)) {
    try {
      wc.close();
    } catch {
      /* ignore */
    }
    return { ok: false, error: 'Не удалось прикрепить поповер' };
  }
  activePopover = record;
  ctx.pluginPopover = record;
  senderIndex.set(wc, record);

  wc.on('before-input-event', (event, input) => {
    if (input?.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault();
      closePopover();
    }
  });
  wc.on('render-process-gone', () => {
    if (activePopover === record) closePopover();
  });
  wc.once('destroyed', () => {
    if (activePopover === record) {
      activePopover = null;
      ctx.pluginPopover = null;
      layoutSoon();
    }
  });

  view.setBackgroundColor('#00000000');
  wc.loadURL(`${PROTOCOL}://${entry.id}/${safeFile}`).catch((err) => {
    logger.warn('plugin-win', 'failed to load plugin popover', {
      id: entry.id,
      error: err?.message,
    });
  });
  layoutSoon();
  return {
    ok: true,
    result: { id: '__popover', open: true, width, height, anchor, file: safeFile },
  };
}

function updatePopover(entry, patch = {}) {
  if (!activePopover || activePopover.pluginId !== entry.id) {
    return { ok: false, error: 'Поповер плагина не открыт' };
  }
  const opts = patch && typeof patch === 'object' ? patch : {};
  if (typeof opts.title === 'string' && opts.title.trim()) {
    activePopover.title = opts.title.trim().slice(0, 80);
    try {
      activePopover.wc.send('octo:plugin-panel-title', activePopover.title);
    } catch {
      /* ignore */
    }
  }
  if (Number.isFinite(finiteNum(opts.width))) {
    activePopover.width = Math.min(520, Math.max(220, Math.round(finiteNum(opts.width))));
  }
  if (Number.isFinite(finiteNum(opts.height))) {
    activePopover.height = Math.min(600, Math.max(160, Math.round(finiteNum(opts.height))));
  }
  if (Number.isFinite(finiteNum(opts.x))) {
    activePopover.anchorX = finiteNum(opts.x);
  }
  layoutSoon();
  return {
    ok: true,
    result: {
      open: true,
      width: activePopover.width,
      height: activePopover.height,
      title: activePopover.title,
      file: activePopover.file,
    },
  };
}

function closePopover(entry = null) {
  if (!activePopover) return { ok: true, result: false };
  if (entry && activePopover.pluginId !== entry.id) return { ok: true, result: false };
  const prev = activePopover;
  activePopover = null;
  ctx.pluginPopover = null;
  destroyEmbeddedView(prev, '__popover');
  layoutSoon();
  return { ok: true, result: true };
}

function getPopoverInfo(entry) {
  if (!activePopover || activePopover.pluginId !== entry.id) {
    return { open: false, width: 0, height: 0, title: '', file: '' };
  }
  return {
    open: true,
    width: activePopover.width,
    height: activePopover.height,
    title: activePopover.title,
    file: activePopover.file,
  };
}

function isPopoverOpen() {
  return Boolean(activePopover && activePopover.wc && !activePopover.wc.isDestroyed());
}

function postMessage(entry, id, data) {
  const key = typeof id === 'string' && id.trim() ? id.trim() : 'main';
  const rec = getEmbeddedRec(entry.id, key) || panelWindows.get(entry.id)?.get(key);
  if (!rec || !rec.wc || rec.wc.isDestroyed()) {
    return { ok: false, error: 'Окно плагина не открыто' };
  }
  const payload = data === undefined ? null : data;
  try {
    estimatePayloadBytes(payload, LIMITS.messageBytes);
  } catch (err) {
    return { ok: false, error: err?.message || 'Недопустимые данные сообщения' };
  }
  try {
    rec.wc.send('octo:plugin-panel-event', payload);
    return { ok: true };
  } catch {
    return { ok: false, error: 'Не удалось доставить сообщение окну плагина' };
  }
}

function close(entry, id) {
  const key = typeof id === 'string' && id.trim() ? id.trim() : 'main';
  if (key === '__sidebar') return closeSidebar(entry);
  if (key === '__popover') return closePopover(entry);
  const rec = panelWindows.get(entry.id)?.get(key);
  if (!rec || !rec.win || rec.win.isDestroyed()) return { ok: true, result: false };
  rec.win.close();
  return { ok: true, result: true };
}

function update(entry, id, patch) {
  const key = typeof id === 'string' && id.trim() ? id.trim() : 'main';
  if (key === '__sidebar') return updateSidebar(entry, patch);
  if (key === '__popover') return updatePopover(entry, patch);
  const rec = panelWindows.get(entry.id)?.get(key);
  if (!rec || !rec.win || rec.win.isDestroyed()) {
    return { ok: false, error: 'Окно плагина не открыто' };
  }
  const opts = patch && typeof patch === 'object' ? patch : {};
  if (typeof opts.title === 'string' && opts.title.trim()) {
    rec.title = opts.title.trim().slice(0, 80);
    rec.win.setTitle(rec.title);
    try {
      rec.wc.send('octo:plugin-panel-title', rec.title);
    } catch {
      /* окно закрывается */
    }
  }
  const nx = finiteNum(opts.x);
  const ny = finiteNum(opts.y);
  const nw = finiteNum(opts.width);
  const nh = finiteNum(opts.height);
  const hasGeom =
    Number.isFinite(nw) || Number.isFinite(nh) || Number.isFinite(nx) || Number.isFinite(ny);
  if (hasGeom) {
    const cur = rec.win.getBounds();
    const nextBounds = clampWindowBounds({
      x: Number.isFinite(nx) ? nx : cur.x,
      y: Number.isFinite(ny) ? ny : cur.y,
      width: Number.isFinite(nw) ? nw : cur.width,
      height: Number.isFinite(nh) ? nh : cur.height,
    });
    rec.win.setBounds(nextBounds);
  }
  if (typeof opts.alwaysOnTop === 'boolean') {
    rec.win.setAlwaysOnTop(opts.alwaysOnTop);
  }
  if (typeof opts.ignoreMouseEvents === 'boolean') {
    rec.win.setIgnoreMouseEvents(opts.ignoreMouseEvents, { forward: opts.ignoreMouseEvents });
  }
  if (typeof opts.visible === 'boolean') {
    if (opts.visible) rec.win.show();
    else rec.win.hide();
  }
  if (opts.focus === true) {
    if (rec.win.isMinimized()) rec.win.restore();
    rec.win.show();
    rec.win.focus();
  }
  return { ok: true, result: { id: rec.id, title: rec.title, bounds: rec.win.getBounds() } };
}

function closeAll(pluginId) {
  if (activeSidebar && activeSidebar.pluginId === pluginId) closeSidebar();
  if (activePopover && activePopover.pluginId === pluginId) closePopover();
  const map = panelWindows.get(pluginId);
  if (!map) return;
  for (const rec of [...map.values()]) {
    if (rec.win && !rec.win.isDestroyed()) {
      try {
        rec.win.destroy();
      } catch {
        /* ignore */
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
  if (key === '__sidebar') return Boolean(activeSidebar && activeSidebar.pluginId === pluginId);
  if (key === '__popover') return Boolean(activePopover && activePopover.pluginId === pluginId);
  const rec = panelWindows.get(pluginId)?.get(key);
  return Boolean(rec && rec.win && !rec.win.isDestroyed());
}

function broadcastTheme(payload) {
  for (const emb of [activeSidebar, activePopover]) {
    if (emb?.wc && !emb.wc.isDestroyed()) {
      try {
        emb.wc.send('octo:plugin-panel-theme', payload);
      } catch {
        /* ignore */
      }
    }
  }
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

function broadcastSettings(pluginId, settings) {
  for (const emb of [activeSidebar, activePopover]) {
    if (emb?.pluginId === pluginId && emb.wc && !emb.wc.isDestroyed()) {
      try {
        emb.wc.send('octo:plugin-panel-settings', { ...(settings || {}) });
      } catch {
        /* ignore */
      }
    }
  }
  const map = panelWindows.get(pluginId);
  if (!map) return;
  for (const rec of map.values()) {
    if (rec.wc && !rec.wc.isDestroyed()) {
      try {
        rec.wc.send('octo:plugin-panel-settings', { ...(settings || {}) });
      } catch {
        /* ignore */
      }
    }
  }
}

function broadcastI18n(pluginId, bundle) {
  const safe =
    bundle && typeof bundle === 'object'
      ? {
          locale: String(bundle.locale || 'ru'),
          dir: bundle.dir === 'rtl' ? 'rtl' : 'ltr',
          messages: { ...(bundle.messages || {}) },
        }
      : { locale: 'ru', dir: 'ltr', messages: {} };
  for (const emb of [activeSidebar, activePopover]) {
    if (emb?.pluginId === pluginId && emb.wc && !emb.wc.isDestroyed()) {
      try {
        emb.wc.send('octo:plugin-panel-i18n', safe);
      } catch {
        /* ignore */
      }
    }
  }
  const map = panelWindows.get(pluginId);
  if (!map) return;
  for (const rec of map.values()) {
    if (rec.wc && !rec.wc.isDestroyed()) {
      try {
        rec.wc.send('octo:plugin-panel-i18n', safe);
      } catch {
        /* ignore */
      }
    }
  }
}

function openDevTools(pluginId, windowId = 'main') {
  const key = typeof windowId === 'string' && windowId.trim() ? windowId.trim() : 'main';
  const rec = getEmbeddedRec(pluginId, key) || panelWindows.get(pluginId)?.get(key);
  if (!rec || !rec.wc || rec.wc.isDestroyed()) return false;
  rec.wc.openDevTools({ mode: 'detach' });
  return true;
}

module.exports = {
  installIpc,
  open,
  update,
  postMessage,
  close,
  closeAll,
  list,
  isOpen,
  openSidebar,
  updateSidebar,
  closeSidebar,
  getSidebarInfo,
  openPopover,
  updatePopover,
  closePopover,
  getPopoverInfo,
  isPopoverOpen,
  broadcastTheme,
  broadcastSettings,
  broadcastI18n,
  openDevTools,
};
