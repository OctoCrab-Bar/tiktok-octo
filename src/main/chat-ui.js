'use strict';

/**
 * Контроллер кастомного интерфейса чата (`ctx.customChatView`).
 *
 * Отдельный изолированный `WebContentsView` с локальной страницей
 * `src/renderer/chat.html` в стиле настроек MD3 Expressive.
 * Данные диалогов и отправка идут через мост `chat-bridge.js` поверх
 * скрытого `ctx.chatView`.
 */

const fs = require('node:fs');
const path = require('node:path');
const { ipcMain, WebContentsView } = require('electron');
const { ctx } = require('./app-context');
const { isTikTokUrl } = require('./shared');
const { openExternal } = require('./links');
const chatBridge = require('./chat-bridge');
const cosmetics = require('./cosmetics');
const logger = require('./logger');

let ipcInstalled = false;
let viewReady = false;
let pendingSnapshot = null;

const petSpineAssetsCache = new Map();

function readPetSpineAssets(level) {
  const numeric = Number(level);
  const lv = Number.isInteger(numeric) && numeric >= 1 && numeric <= 9 ? numeric : 1;
  if (petSpineAssetsCache.has(lv)) return petSpineAssetsCache.get(lv);
  let result = null;
  try {
    const dir = path.join(__dirname, '..', 'renderer', 'pet-assets', `lv${lv}`);
    const json = JSON.parse(fs.readFileSync(path.join(dir, `lv${lv}.json`), 'utf8'));
    const atlasText = fs.readFileSync(path.join(dir, `lv${lv}.atlas`), 'utf8');
    const png = fs.readFileSync(path.join(dir, `lv${lv}.png`));
    result = {
      json,
      atlasText,
      pngDataUrl: `data:image/png;base64,${png.toString('base64')}`,
    };
  } catch (err) {
    logger.warn('chat-ui', 'pet spine assets unavailable', {
      level: lv,
      message: String(err?.message || err),
    });
    if (lv !== 1) return readPetSpineAssets(1);
    return null;
  }
  petSpineAssetsCache.set(lv, result);
  return result;
}

function isCustomChatSender(sender) {
  return Boolean(
    sender &&
    ctx.customChatView &&
    !ctx.customChatView.webContents.isDestroyed() &&
    sender === ctx.customChatView.webContents,
  );
}

function sendToCustomChat(channel, payload) {
  const view = ctx.customChatView;
  if (!view || view.webContents.isDestroyed()) return;
  try {
    view.webContents.send(channel, payload);
  } catch {
    /* view закрывается */
  }
}

function pushSnapshot(snapshot) {
  const payload = snapshot || chatBridge.getSnapshot();
  pendingSnapshot = payload;
  if (!viewReady) return;
  sendToCustomChat('octo:chat-ui-snapshot', payload);
}

function insertText(text) {
  if (typeof text !== 'string' || !text) return false;
  if (!ctx.customChatView || ctx.customChatView.webContents.isDestroyed()) return false;
  sendToCustomChat('octo:chat-ui-insert-text', text);
  try {
    ctx.customChatView.webContents.focus();
  } catch {
    /* view ещё не готов */
  }
  return true;
}

function syncTheme(payload) {
  sendToCustomChat('octo:theme-changed', payload);
  const view = ctx.customChatView;
  if (view && !view.webContents.isDestroyed()) {
    try {
      view.setBackgroundColor(cosmetics.pageBackgroundColor());
    } catch {
      /* view закрывается */
    }
  }
}

function syncI18n(data) {
  sendToCustomChat('octo:i18n-changed', data);
}

function syncUiCustom(payload) {
  sendToCustomChat('octo:ui-custom-changed', payload);
}

function syncAtmosphere(payload) {
  sendToCustomChat('octo:atmosphere', payload);
}

function syncZoom(scale) {
  const wc = ctx.customChatView?.webContents;
  if (!wc || wc.isDestroyed()) return;
  try {
    wc.setZoomFactor(Number(scale) || 1);
  } catch {
    /* view закрывается */
  }
}

function installIpc() {
  if (ipcInstalled || !ipcMain || typeof ipcMain.handle !== 'function') return;
  ipcInstalled = true;

  ipcMain.handle('octo:chat-ui-ready', (event) => {
    if (!isCustomChatSender(event.sender)) return null;
    viewReady = true;
    const snap = pendingSnapshot || chatBridge.getSnapshot();
    pendingSnapshot = null;
    return snap;
  });

  ipcMain.handle('octo:chat-ui-action', async (event, action, payload = {}) => {
    if (!isCustomChatSender(event.sender)) return { ok: false, error: 'forbidden' };

    const chat = require('./chat');
    const stickers = require('./stickers');
    const dialogs = require('./dialogs');

    switch (action) {
      case 'renamePet':
        return require('./streak-pets').renamePet(payload?.conversationId, payload?.name);
      case 'getPetWardrobe':
        return require('./streak-pets').getPetWardrobe(payload?.conversationId);
      case 'refreshPetInfo':
        return require('./streak-pets').refreshPetInfo(payload?.conversationId);
      case 'setPetOutfit':
        return require('./streak-pets').setPetOutfit(
          payload?.conversationId,
          payload?.equipped,
          payload?.appearanceLevel,
        );
      case 'getPetSpineAssets':
        return readPetSpineAssets(payload?.level);
      case 'select':
        return chatBridge.selectConversation(payload);
      case 'sendText':
        return chatBridge.sendText(payload?.text);
      case 'sendSticker': {
        const res = await stickers.send(String(payload?.id || ''));
        chatBridge.refresh().catch(() => {});
        return res;
      }
      case 'sendFile': {
        const res = await stickers.sendFile(String(payload?.path || ''));
        chatBridge.refresh().catch(() => {});
        return res;
      }
      case 'pickPhoto': {
        const res = await dialogs.showOpenDialog(ctx.win || undefined, {
          title: 'Отправить фото в чат',
          properties: ['openFile'],
          filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
        });
        if (res.canceled || !res.filePaths?.[0]) return { ok: false, canceled: true };
        const sent = await stickers.sendFile(res.filePaths[0]);
        chatBridge.refresh().catch(() => {});
        return sent;
      }
      case 'addSticker': {
        const res = await stickers.addFromDialog();
        pushSnapshot(chatBridge.getSnapshot());
        return res;
      }
      case 'saveStickerUrl': {
        const url = typeof payload?.url === 'string' ? payload.url : '';
        if (!url) return { ok: false, error: 'empty-url' };
        const res = await stickers.addFromUrl(
          url,
          ctx.chatView?.webContents || ctx.view?.webContents,
        );
        pushSnapshot(chatBridge.getSnapshot());
        return res;
      }
      case 'searchStickers':
        return stickers.searchOfficialStickers(String(payload?.query || ''));
      case 'sendOfficialSticker': {
        const res = await stickers.sendOfficialSticker(payload?.sticker ?? payload?.url ?? '');
        chatBridge.refresh().catch(() => {});
        return res;
      }
      case 'loadOlder':
        return chatBridge.loadOlder();
      case 'refresh':
        return chatBridge.refresh();
      case 'openUrl': {
        const rawUrl = typeof payload?.url === 'string' ? payload.url.trim() : '';
        if (!rawUrl) return { ok: false };
        if (isTikTokUrl(rawUrl)) {
          // Из полного Octo-чата ссылка уводит в ленту/вкладку: чат остаётся
          // открытой мини-панелью сбоку, иначе цель не будет видна.
          if (ctx.chatFull && typeof chat.setFullMode === 'function') chat.setFullMode(false);
          try {
            const tabs = require('./tabs');
            if (ctx.feedTabs && tabs?.open) {
              tabs.open(rawUrl, { activate: true });
              return { ok: true, target: 'tab' };
            }
          } catch {
            /* вкладки недоступны */
          }
          const mainWc = ctx.view?.webContents;
          if (mainWc && !mainWc.isDestroyed()) {
            mainWc.loadURL(rawUrl).catch(() => {});
            return { ok: true, target: 'main' };
          }
          return { ok: false };
        }
        if (/^https:\/\//i.test(rawUrl)) {
          openExternal(rawUrl);
          return { ok: true, target: 'external' };
        }
        return { ok: false };
      }
      case 'switchToWeb':
        chat.setCustomUi(false);
        return { ok: true };
      case 'toggleDock':
        chat.toggleDock();
        return { ok: true };
      case 'resizeStart':
        chat.beginWidthDrag?.(payload);
        return { ok: true };
      case 'resizeTo':
        chat.setWidth(payload?.width);
        return { ok: true };
      case 'resizeEnd':
        chat.endWidthDrag?.(payload);
        return { ok: true };
      case 'close':
        chat.close();
        return { ok: true };
      case 'runSlash':
        try {
          return await require('./plugins').invokeChatSlash({
            pluginId: payload?.pluginId,
            commandId: payload?.commandId,
            command: payload?.command,
            args: payload?.args,
            text: payload?.text,
          });
        } catch (err) {
          return { ok: false, error: err?.message || 'Ошибка /slash-команды плагина' };
        }
      default:
        return { ok: false, error: 'unknown-action' };
    }
  });
}

function ensureView({ hidden = false } = {}) {
  installIpc();
  if (ctx.customChatView && !ctx.customChatView.webContents.isDestroyed()) {
    try {
      if (ctx.win && !ctx.win.isDestroyed()) {
        if (hidden) ctx.customChatView.setVisible(false);
        const children = ctx.win.contentView.children || [];
        if (!children.includes(ctx.customChatView)) {
          ctx.win.contentView.addChildView(ctx.customChatView);
        }
        if (hidden) ctx.customChatView.setVisible(false);
      }
    } catch {
      /* окно закрывается */
    }
    return ctx.customChatView;
  }
  if (!ctx.win || ctx.win.isDestroyed()) {
    logger.warn('chat-ui', 'ensureView skipped (missing win)');
    return null;
  }

  viewReady = false;
  logger.info('chat-ui', 'creating custom chat WebContentsView', { hidden });
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'chat-ui-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  if (hidden) {
    try {
      view.setVisible(false);
    } catch {
      /* ignore */
    }
  }
  ctx.customChatView = view;
  ctx.win.contentView.addChildView(view);
  if (hidden) {
    try {
      view.setVisible(false);
    } catch {
      /* ignore */
    }
  }
  view.setBackgroundColor(cosmetics.pageBackgroundColor());

  const wc = view.webContents;
  try {
    wc.setZoomFactor(ctx.uiScale || 1);
  } catch {
    /* view ещё не готов */
  }
  require('./menu').attachContextMenu(wc, { editableOnly: true });

  wc.on('did-finish-load', () => {
    logger.debug('chat-ui', 'did-finish-load');
    syncZoom(ctx.uiScale || 1);
  });

  wc.on('render-process-gone', (_event, details) => {
    logger.error('chat-ui', 'render-process-gone', {
      reason: details?.reason,
      exitCode: details?.exitCode,
    });
  });

  wc.on('destroyed', () => {
    logger.info('chat-ui', 'customChatView destroyed');
    viewReady = false;
    if (ctx.customChatView === view) {
      ctx.customChatView = null;
    }
  });

  wc.loadFile(path.join(__dirname, '../renderer/chat.html')).catch((err) => {
    logger.warn('chat-ui', 'loadFile failed', err?.message);
  });

  return view;
}

function detach() {
  const view = ctx.customChatView;
  if (!view) return;
  try {
    if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(view);
  } catch {
    /* окно уже закрывается */
  }
}

function dispose() {
  const view = ctx.customChatView;
  ctx.customChatView = null;
  viewReady = false;
  pendingSnapshot = null;
  if (!view) return;
  try {
    if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(view);
  } catch {
    /* окно уже закрывается */
  }
  try {
    if (!view.webContents.isDestroyed()) view.webContents.close();
  } catch {
    /* webContents уже уничтожен */
  }
}

module.exports = {
  installIpc,
  ensureView,
  detach,
  dispose,
  pushSnapshot,
  insertText,
  syncTheme,
  syncI18n,
  syncUiCustom,
  syncAtmosphere,
  syncZoom,
};
