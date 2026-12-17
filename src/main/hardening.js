'use strict';

const { app } = require('electron');
const { ctx } = require('./app-context');
const { isOAuthPopupUrl, isTikTokUrl } = require('./shared');
const { openExternal } = require('./links');
const docsWindow = require('./plugins/docs-window');
const logger = require('./logger');

/**
 * Общие ограничения для всех webContents.
 *
 * Главное здесь — popup'ы OAuth: они создаются самим Electron по
 * action: 'allow' в view.js и регистрируются через registerOAuthPopup(),
 * чтобы не смешивать их с главным окном оболочки, дочерними окнами и
 * песочницами плагинов. Для всех неуправляемых локальных окон и плагинов
 * навигация и открытие новых окон блокируются полностью, без openExternal().
 */

const oauthPopups = new WeakSet();
const documentPipContents = new WeakSet();
const pluginHostContents = new WeakSet();
const PLUGIN_IFRAME_URL_RE =
  /^octo-plugin:\/\/octo--host\/__plugin\/[a-zA-Z0-9._-]+\/__octo_host\.html$/;

function registerOAuthPopup(wc) {
  if (wc && !wc.isDestroyed()) oauthPopups.add(wc);
}

function registerDocumentPip(wc) {
  if (wc && !wc.isDestroyed()) documentPipContents.add(wc);
}

function registerPluginHost(wc) {
  if (wc && !wc.isDestroyed()) pluginHostContents.add(wc);
}

function forwardToMainView(url) {
  const mainWc = ctx.view?.webContents;
  if (mainWc && !mainWc.isDestroyed() && /^https:/i.test(url || '')) {
    mainWc.loadURL(url).catch(() => {});
  }
  if (ctx.win && !ctx.win.isDestroyed()) {
    if (ctx.win.isMinimized()) ctx.win.restore();
    ctx.win.show();
    ctx.win.focus();
  }
}

function isManagedContents(wc) {
  let tabManaged = false;
  try {
    tabManaged = require('./tabs').isTabContents(wc);
  } catch {
    tabManaged = false;
  }
  return (
    wc === ctx.view?.webContents ||
    wc === ctx.chatView?.webContents ||
    tabManaged ||
    docsWindow.isDocsContents(wc)
  );
}

function isMainFrameNav(wc, event, isMainFrame) {
  const isMain =
    typeof event?.isMainFrame === 'boolean' ? event.isMainFrame : isMainFrame !== false;
  return isMain && (!event?.frame || event.frame === wc.mainFrame);
}

/** Навигация, разрешённая внутри popup'а: сам TikTok и экраны OAuth. */
function isPopupUrl(url) {
  return isOAuthPopupUrl(url);
}

function installWebContentsGuards() {
  app.on('web-contents-created', (_event, wc) => {
    // Встраиваемые <webview> не нужны: сайт живёт в WebContentsView.
    wc.on('will-attach-webview', (event) => {
      logger.warn('hardening', 'blocked webview attach');
      event.preventDefault();
    });

    // Плагины и служебные окна не должны блокировать закрытие через beforeunload.
    wc.on('will-prevent-unload', (event) => {
      if (isManagedContents(wc) || oauthPopups.has(wc) || documentPipContents.has(wc)) return;
      event.preventDefault();
    });

    // Новые окна из popup'ов не открываем: ссылки OAuth ведём в том же popup,
    // а сторонние ссылки — в системный браузер. Остальным окнам/плагинам запрещаем.
    wc.setWindowOpenHandler(({ url }) => {
      if (isManagedContents(wc)) return { action: 'deny' };
      if (documentPipContents.has(wc)) {
        if (isTikTokUrl(url)) {
          logger.info('hardening', 'doc-pip windowOpen -> main view', {
            url: logger.sanitizeUrl(url),
          });
          forwardToMainView(url);
        } else if (/^https:/i.test(url || '')) {
          logger.info('hardening', 'doc-pip windowOpen -> external', {
            url: logger.sanitizeUrl(url),
          });
          openExternal(url);
        } else {
          logger.warn('hardening', 'doc-pip windowOpen blocked', {
            url: logger.sanitizeUrl(url),
          });
        }
        return { action: 'deny' };
      }
      if (oauthPopups.has(wc)) {
        const allowed = isPopupUrl(url);
        logger.info('hardening', 'popup windowOpen intercepted', {
          url: logger.sanitizeUrl(url),
          allowedHost: allowed,
        });
        if (allowed && /^https:/i.test(url || '')) {
          wc.loadURL(url).catch(() => {});
        } else if (!allowed) {
          openExternal(url);
        }
        return { action: 'deny' };
      }
      logger.warn('hardening', 'windowOpen blocked on restricted webContents', {
        url: logger.sanitizeUrl(url),
      });
      return { action: 'deny' };
    });

    wc.on('will-navigate', (event, url, _isInPlace, isMainFrame) => {
      if (wc.isDestroyed() || isManagedContents(wc)) return;
      if (documentPipContents.has(wc)) {
        event.preventDefault();
        if (isMainFrameNav(wc, event, isMainFrame) && isTikTokUrl(url)) {
          logger.info('hardening', 'doc-pip will-navigate -> main view', {
            url: logger.sanitizeUrl(url),
          });
          forwardToMainView(url);
        } else {
          logger.warn('hardening', 'doc-pip will-navigate blocked', {
            url: logger.sanitizeUrl(url),
          });
        }
        return;
      }
      if (oauthPopups.has(wc)) {
        if (!isMainFrameNav(wc, event, isMainFrame) || isPopupUrl(url)) return;
        logger.warn('hardening', 'popup will-navigate blocked -> external', {
          url: logger.sanitizeUrl(url),
        });
        event.preventDefault();
        openExternal(url);
        return;
      }
      if (pluginHostContents.has(wc)) {
        if (!isMainFrameNav(wc, event, isMainFrame) && PLUGIN_IFRAME_URL_RE.test(url || '')) {
          return;
        }
      }
      logger.warn('hardening', 'will-navigate blocked on shell/aux/plugin', {
        url: logger.sanitizeUrl(url),
      });
      event.preventDefault();
    });

    wc.on('will-redirect', (event, url, _isInPlace, isMainFrame) => {
      if (wc.isDestroyed() || isManagedContents(wc)) return;
      if (documentPipContents.has(wc)) {
        event.preventDefault();
        if (isMainFrameNav(wc, event, isMainFrame) && isTikTokUrl(url)) {
          logger.info('hardening', 'doc-pip will-redirect -> main view', {
            url: logger.sanitizeUrl(url),
          });
          forwardToMainView(url);
        } else {
          logger.warn('hardening', 'doc-pip will-redirect blocked', {
            url: logger.sanitizeUrl(url),
          });
        }
        return;
      }
      if (oauthPopups.has(wc)) {
        if (!isMainFrameNav(wc, event, isMainFrame) || isPopupUrl(url)) return;
        logger.warn('hardening', 'popup will-redirect blocked -> external', {
          url: logger.sanitizeUrl(url),
        });
        event.preventDefault();
        openExternal(url);
        return;
      }
      logger.warn('hardening', 'will-redirect blocked on shell/aux/plugin', {
        url: logger.sanitizeUrl(url),
      });
      event.preventDefault();
    });
  });
}

module.exports = {
  installWebContentsGuards,
  registerOAuthPopup,
  registerDocumentPip,
  registerPluginHost,
};
