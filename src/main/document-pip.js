'use strict';

const path = require('node:path');
const { BrowserWindow, WebContentsView, ipcMain, screen } = require('electron');
const { ctx } = require('./app-context');
const hardening = require('./hardening');
const i18n = require('./i18n');
const { keyFromInput } = require('./key-input');
const logger = require('./logger');
const windowChrome = require('./window-chrome');

/**
 * Окно Document Picture-in-Picture («Плавающий плеер» на сайте TikTok).
 *
 * В Electron 45 вызов documentPictureInPicture.requestWindow() приходит в
 * основной процесс с disposition === 'other', и встроенный слушатель
 * '-add-new-contents' отклоняет его до создания окна. Здесь мы перехватываем
 * только явно разрешённый Document PiP запрос, переводим его в 'new-window' и
 * помещаем созданный guest WebContents в безрамочное окно поверх всех.
 */

const BAR_H = 38;
const MIN_W = 240;
const MIN_H = 240;
const DEFAULT_W = 360;
const DEFAULT_H = 640;
const MARGIN = 16;

const pendingByOpener = new WeakMap();
let active = null;
let ipcInstalled = false;

function isDocumentPipRequest(url, disposition) {
  return (
    (disposition === 'other' || disposition === 'picture-in-picture') &&
    (!url || /^about:blank$/i.test(String(url).trim()))
  );
}

function clearPending(openerWc) {
  if (openerWc) pendingByOpener.delete(openerWc);
}

function install(openerWc) {
  if (!openerWc || openerWc.isDestroyed()) return;
  const originalListeners = openerWc.rawListeners('-add-new-contents');
  if (originalListeners.length === 0) {
    logger.warn('doc-pip', 'no -add-new-contents listener found');
    return;
  }

  openerWc.removeAllListeners('-add-new-contents');
  openerWc.on(
    '-add-new-contents',
    (
      event,
      guestWc,
      disposition,
      userGesture,
      left,
      top,
      width,
      height,
      url,
      frameName,
      referrer,
      rawFeatures,
      postData,
    ) => {
      const pending = pendingByOpener.get(openerWc);
      pendingByOpener.delete(openerWc);

      let effectiveDisposition = disposition;
      if (pending?.allowed && isDocumentPipRequest(url, disposition)) {
        pendingByOpener.set(openerWc, {
          allowed: false,
          bounds: { x: left, y: top, width, height, rawFeatures },
        });
        logger.info('doc-pip', 'promoting -add-new-contents', {
          width,
          height,
          rawFeatures,
        });
        effectiveDisposition = 'new-window';
      }

      try {
        for (const fn of originalListeners) {
          fn.call(
            openerWc,
            event,
            guestWc,
            effectiveDisposition,
            userGesture,
            left,
            top,
            width,
            height,
            url,
            frameName,
            referrer,
            rawFeatures,
            postData,
          );
        }
      } finally {
        pendingByOpener.delete(openerWc);
      }
    },
  );
}

function parseFeatureSize(rawFeatures, name) {
  if (!rawFeatures) return 0;
  const match = String(rawFeatures).match(new RegExp(`(?:^|[,\\s])${name}\\s*=\\s*(\\d+)`, 'i'));
  return match ? Number(match[1]) : 0;
}

function positiveInt(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
}

function computeBounds(requested) {
  const reqW =
    positiveInt(requested?.width) || parseFeatureSize(requested?.rawFeatures, 'width') || DEFAULT_W;
  const reqH =
    positiveInt(requested?.height) ||
    parseFeatureSize(requested?.rawFeatures, 'height') ||
    DEFAULT_H;

  const display =
    ctx.win && !ctx.win.isDestroyed()
      ? screen.getDisplayMatching(ctx.win.getBounds())
      : screen.getPrimaryDisplay();
  const area = display.workArea;

  const maxContentW = Math.max(MIN_W, Math.round(area.width * 0.8));
  const maxContentH = Math.max(MIN_H - BAR_H, Math.round(area.height * 0.85) - BAR_H);

  const contentW = Math.min(maxContentW, Math.max(MIN_W, reqW));
  const contentH = Math.min(maxContentH, Math.max(MIN_H - BAR_H, reqH));

  const width = contentW;
  const height = contentH + BAR_H;

  return {
    x: Math.round(area.x + area.width - width - MARGIN),
    y: Math.round(area.y + area.height - height - MARGIN),
    width,
    height,
  };
}

function isOpen() {
  return Boolean(
    active &&
    active.win &&
    !active.win.isDestroyed() &&
    active.guest &&
    !active.guest.isDestroyed(),
  );
}

function close() {
  const current = active;
  if (!current) return;
  if (current.win && !current.win.isDestroyed()) {
    if (!current.closing) {
      try {
        current.win.close();
      } catch {
        /* окно уже закрывается */
      }
    }
    return;
  }
  if (current.guest && !current.guest.isDestroyed()) {
    try {
      current.guest.close();
    } catch {
      /* webContents уже закрывается */
    }
  }
  active = null;
}

function setMuted(muted) {
  if (!active?.guest || active.guest.isDestroyed()) return;
  try {
    active.guest.setAudioMuted(Boolean(muted));
  } catch {
    /* webContents уже закрывается */
  }
}

function installIpc() {
  if (ipcInstalled) return;
  ipcInstalled = true;

  ipcMain.on('octo:doc-pip-return', (event) => {
    if (!active || !active.win || active.win.isDestroyed()) return;
    if (event.sender !== active.win.webContents) return;
    logger.info('doc-pip', 'return to main window');
    if (ctx.win && !ctx.win.isDestroyed()) {
      if (ctx.win.isMinimized()) ctx.win.restore();
      ctx.win.show();
      ctx.win.focus();
    }
    close();
  });
}

function openWindow(openerWc, options) {
  const guestWc = options?.webContents;
  if (!guestWc || guestWc.isDestroyed()) {
    throw new Error('Document PiP: invalid guest WebContents');
  }

  const requested = pendingByOpener.get(openerWc)?.bounds || null;
  close();
  installIpc();

  const bounds = computeBounds(requested);
  const pipWin = new BrowserWindow(
    windowChrome.framelessOptions({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      minWidth: MIN_W,
      minHeight: MIN_H,
      show: true,
      alwaysOnTop: true,
      resizable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      title: i18n.t('Плавающий плеер'),
      webPreferences: {
        preload: path.join(__dirname, 'doc-pip-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
      },
    }),
  );

  pipWin.setAlwaysOnTop(true, 'floating');
  windowChrome.attach(pipWin, { closeOnEscape: true, closeOnCtrlW: true });
  pipWin.loadFile(path.join(__dirname, '../renderer/doc-pip.html'));

  const contentView = new WebContentsView({ webContents: guestWc });
  contentView.setBackgroundColor('#000000');
  pipWin.contentView.addChildView(contentView);

  const layoutContent = () => {
    if (pipWin.isDestroyed()) return;
    const [cw, ch] = pipWin.getContentSize();
    contentView.setBounds({
      x: 0,
      y: BAR_H,
      width: Math.max(0, cw),
      height: Math.max(0, ch - BAR_H),
    });
  };
  layoutContent();
  pipWin.on('resize', layoutContent);
  pipWin.once('ready-to-show', layoutContent);

  if (openerWc && !openerWc.isDestroyed() && openerWc.isAudioMuted()) {
    guestWc.setAudioMuted(true);
  }
  hardening.registerDocumentPip(guestWc);

  guestWc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const mod = input.control || input.meta;
    if (mod && !input.alt && keyFromInput(input).toLowerCase() === 'w') {
      event.preventDefault();
      if (!pipWin.isDestroyed()) pipWin.close();
    }
  });

  guestWc.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 'warning') {
      logger.throttled(
        `doc-pip-console:${String(event.message).slice(0, 60)}`,
        3000,
        event.level === 'error' ? 'ERROR' : 'WARN',
        'doc-pip:console',
        event.message,
      );
    }
  });

  guestWc.on('render-process-gone', (_event, details) => {
    logger.error('doc-pip', 'render-process-gone', details);
  });

  pipWin.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    logger.error('doc-pip', 'chrome did-fail-load', {
      code,
      description,
      url: logger.sanitizeUrl(url),
    });
  });

  const entry = {
    win: pipWin,
    view: contentView,
    guest: guestWc,
    closing: false,
    destroyTimer: null,
  };
  active = entry;

  const detachView = () => {
    if (pipWin.isDestroyed()) return;
    try {
      pipWin.contentView.removeChildView(contentView);
    } catch {
      /* view уже откреплён */
    }
  };

  guestWc.once('destroyed', () => {
    if (entry.destroyTimer) {
      clearTimeout(entry.destroyTimer);
      entry.destroyTimer = null;
    }
    logger.info('doc-pip', 'guest destroyed');
    if (active === entry) active = null;
    detachView();
    if (!entry.closing && !pipWin.isDestroyed()) {
      entry.closing = true;
      pipWin.close();
    }
    if (ctx.win && !ctx.win.isDestroyed() && (ctx.win.isMinimized() || !ctx.win.isVisible())) {
      if (ctx.win.isMinimized()) ctx.win.restore();
      ctx.win.show();
      ctx.win.focus();
    }
  });

  pipWin.on('close', () => {
    if (entry.closing) return;
    entry.closing = true;
    logger.info('doc-pip', 'window closing');
    if (active === entry) active = null;
    detachView();
    if (!guestWc.isDestroyed()) {
      try {
        // close() вызывает pagehide на pipWindow, чтобы сайт вернул плеер на место.
        guestWc.close();
      } catch {
        /* webContents уже закрывается */
      }
      entry.destroyTimer = setTimeout(() => {
        if (!guestWc.isDestroyed()) guestWc.destroy();
      }, 1500);
      if (typeof entry.destroyTimer.unref === 'function') entry.destroyTimer.unref();
    }
  });

  pipWin.on('closed', () => {
    if (active === entry) active = null;
    logger.info('doc-pip', 'window closed');
  });

  logger.info('doc-pip', 'opened', {
    width: bounds.width,
    height: bounds.height,
    contentWidth: bounds.width,
    contentHeight: bounds.height - BAR_H,
  });

  return guestWc;
}

function windowOpenResponse(openerWc) {
  pendingByOpener.set(openerWc, { allowed: true, bounds: null });
  return {
    action: 'allow',
    overrideBrowserWindowOptions: {
      webPreferences: {
        session: openerWc.session,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    },
    createWindow: (options) => openWindow(openerWc, options),
  };
}

module.exports = {
  isDocumentPipRequest,
  clearPending,
  install,
  windowOpenResponse,
  isOpen,
  close,
  setMuted,
};
