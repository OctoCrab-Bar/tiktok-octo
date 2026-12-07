'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { BrowserWindow, ipcMain, net, protocol, shell } = require('electron');
const { pushState, toast } = require('./app-context');
const i18n = require('./i18n');
const library = require('./library');
const logger = require('./logger');
const windowChrome = require('./window-chrome');

/**
 * Встроенный оффлайн-плеер для локально скачанных роликов из библиотеки.
 *
 * Отдаёт только явно разрешённые файлы по непрозрачным UUID-токенам через
 * собственную схему octo-media://: renderer не получает прямого доступа к ФС.
 */

const SCHEME = 'octo-media';
const tokenToPath = new Map();

let win = null;
let initialized = false;
let currentToken = '';
let currentPath = '';
let pendingPayload = null;

const SCHEME_PRIVILEGE = {
  scheme: SCHEME,
  privileges: {
    standard: true,
    secure: true,
    stream: true,
    supportFetchAPI: true,
  },
};

function registerScheme() {
  protocol.registerSchemesAsPrivileged([SCHEME_PRIVILEGE]);
}

function init() {
  if (initialized) return;
  initialized = true;
  try {
    protocol.handle(SCHEME, (request) => {
      try {
        const parsed = new URL(request.url);
        const token = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
        const filePath = tokenToPath.get(token);
        if (!filePath || !fs.existsSync(filePath)) {
          return new Response('', { status: 404 });
        }
        return net.fetch(pathToFileURL(filePath).href, { headers: request.headers });
      } catch {
        return new Response('', { status: 404 });
      }
    });
  } catch (err) {
    logger.warn('offline-player', 'protocol handle failed', err?.message);
  }
}

function pushVideo() {
  if (!win || win.isDestroyed() || !pendingPayload) return;
  try {
    win.webContents.send('octo:offline-video', pendingPayload);
  } catch {
    /* окно закрывается */
  }
}

function fromPlayer(event) {
  return Boolean(win && !win.isDestroyed() && event.sender === win.webContents);
}

ipcMain.on('octo:offline-reveal', (event) => {
  if (!fromPlayer(event) || !currentPath) return;
  shell.showItemInFolder(currentPath);
});

ipcMain.on('octo:offline-close', (event) => {
  if (!fromPlayer(event)) return;
  win.close();
});

function openBookmark(id) {
  init();
  const item = library.getItem(id);
  if (!item || !item.localPath || !fs.existsSync(item.localPath)) {
    toast('Локальный файл ролика не найден');
    library.sync();
    pushState();
    return null;
  }

  if (currentToken) tokenToPath.delete(currentToken);
  const token = crypto.randomUUID();
  currentToken = token;
  currentPath = item.localPath;
  tokenToPath.set(token, currentPath);

  pendingPayload = {
    id: item.id,
    title: item.title || path.basename(currentPath),
    author: item.author || '',
    time: Number(item.time) || 0,
    note: item.note || '',
    tags: Array.isArray(item.tags) ? item.tags.slice() : [],
    src: `${SCHEME}://play/${token}`,
    fileName: path.basename(currentPath),
  };

  logger.info('offline-player', 'open', {
    id: item.id,
    hasTime: pendingPayload.time > 0,
  });

  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    pushVideo();
    return win;
  }

  win = new BrowserWindow(
    windowChrome.framelessOptions({
      width: 780,
      height: 580,
      minWidth: 460,
      minHeight: 380,
      show: false,
      title: i18n.t('Оффлайн-плеер'),
      webPreferences: {
        preload: path.join(__dirname, 'offline-player-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    }),
  );
  windowChrome.attach(win, { closeOnEscape: true });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  win.loadFile(path.join(__dirname, '../renderer/offline-player.html'));
  win.webContents.once('did-finish-load', pushVideo);
  win.once('ready-to-show', () => {
    pushVideo();
    win.show();
  });
  win.on('closed', () => {
    if (currentToken) tokenToPath.delete(currentToken);
    currentToken = '';
    currentPath = '';
    pendingPayload = null;
    win = null;
  });

  return win;
}

module.exports = {
  SCHEME_PRIVILEGE,
  registerScheme,
  init,
  openBookmark,
};
