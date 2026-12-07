'use strict';

const { BrowserWindow, clipboard, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { ctx } = require('../app-context');
const { openExternal } = require('../links');
const { t } = require('../i18n');
const windowChrome = require('../window-chrome');
const logger = require('../logger');

/**
 * Встроенная документация.
 *
 * Статический HTML собирается scripts/build-plugin-docs.js и лежит внутри
 * приложения. Окно полностью офлайн: внешние ссылки уходят в системный
 * браузер, внутренние страницы открываются в этом же окне.
 */

const ROOT = path.join(__dirname, '../../renderer/plugins-docs');

let win = null;
let ipcInstalled = false;

function installIpc() {
  if (ipcInstalled || !ipcMain) return;
  ipcInstalled = true;
  ipcMain.handle('octo:docs-copy-llms', (event) => {
    if (!isDocsContents(event.sender)) return { ok: false };
    try {
      const file = path.join(ROOT, 'llms.txt');
      if (!fs.existsSync(file)) return { ok: false };
      const text = fs.readFileSync(file, 'utf8');
      clipboard.writeText(text);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });
}

function docsUrl(url) {
  if (!/^file:\/\//i.test(url || '')) return false;
  try {
    const target = fileURLToPath(url);
    const relative = path.relative(ROOT, target);
    return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}

function openPage(page = 'index.html') {
  installIpc();
  const file = path.join(ROOT, path.basename(page));
  if (!fs.existsSync(file)) return false;

  if (win && !win.isDestroyed()) {
    win.loadFile(file).catch((err) => {
      logger.warn('plugin-docs', 'failed to load docs page', err?.message);
    });
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return true;
  }

  win = new BrowserWindow(
    windowChrome.framelessOptions({
      width: 1080,
      height: 800,
      minWidth: 760,
      minHeight: 520,
      show: false,
      parent: ctx.win && !ctx.win.isDestroyed() && ctx.win.isVisible() ? ctx.win : undefined,
      title: t('Документация — TikTok Octo'),
      webPreferences: {
        preload: path.join(__dirname, 'docs-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        webviewTag: false,
        sandbox: true,
        spellcheck: false,
      },
    }),
  );
  windowChrome.attach(win);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (docsUrl(url)) return;
    event.preventDefault();
    if (/^https:\/\//i.test(url)) openExternal(url);
  });

  win.webContents.on('will-redirect', (event, url) => {
    if (docsUrl(url)) return;
    event.preventDefault();
  });

  win.webContents.on('will-attach-webview', (event) => event.preventDefault());

  win.once('ready-to-show', () => {
    if (!win || win.isDestroyed()) return;
    win.show();
    win.focus();
  });

  win.on('closed', () => {
    win = null;
  });

  win.loadFile(file).catch((err) => {
    logger.warn('plugin-docs', 'failed to load docs window', err?.message);
  });
  return true;
}

function close() {
  if (win && !win.isDestroyed()) win.close();
}

function isOpen() {
  return Boolean(win && !win.isDestroyed());
}

function isDocsContents(wc) {
  return Boolean(win && !win.isDestroyed() && wc === win.webContents);
}

module.exports = { openPage, close, isOpen, isDocsContents };
