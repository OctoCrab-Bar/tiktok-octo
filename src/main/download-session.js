'use strict';

const logger = require('./logger');

/**
 * Изолированная сессия Chromium для служебных загрузок (движок обхода,
 * подписки и списки узлов). В отличие от Node.js `https`, стек Chromium
 * учитывает системный прокси/PAC (в том числе VPN-клиенты Windows, которые
 * работают через системный прокси) и хранилище сертификатов ОС.
 *
 * Если приложение запущено не в Electron (unit-тесты), возвращаем `null` —
 * вызывающий код использует запасной загрузчик на Node.js.
 */

let downloadSession = null;

function getElectronSessionApi() {
  try {
    const electron = require('electron');
    if (!electron || typeof electron !== 'object') return null;
    return electron.session && typeof electron.session.fromPartition === 'function'
      ? electron.session
      : null;
  } catch {
    return null;
  }
}

function proxyRulesFromRaw(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `socks5://${text}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return '';
  }
  if (!['socks5:', 'socks4:', 'http:', 'https:'].includes(url.protocol) || !url.hostname) {
    return '';
  }
  const port =
    url.port || (url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : '1080');
  return `${url.protocol}//${url.hostname}:${port}`;
}

async function prepareDownloadSession(proxy = '') {
  const sessionApi = getElectronSessionApi();
  if (!sessionApi) return null;

  if (!downloadSession) {
    try {
      downloadSession = sessionApi.fromPartition('octo-bypass-download', { cache: false });
      if (typeof downloadSession.setPermissionRequestHandler === 'function') {
        downloadSession.setPermissionRequestHandler((_wc, _permission, callback) =>
          callback(false),
        );
      }
      if (typeof downloadSession.setPermissionCheckHandler === 'function') {
        downloadSession.setPermissionCheckHandler(() => false);
      }
      if (typeof downloadSession.setSpellCheckerEnabled === 'function') {
        downloadSession.setSpellCheckerEnabled(false);
      }
    } catch (err) {
      logger.warn('download-session', 'failed to create session', { err: err?.message });
      downloadSession = null;
      return null;
    }
  }

  const proxyRules = proxyRulesFromRaw(proxy);
  const config = proxyRules ? { proxyRules, proxyBypassRules: '<local>' } : { mode: 'system' };
  try {
    await downloadSession.setProxy(config);
  } catch (err) {
    logger.warn('download-session', 'failed to apply proxy', { err: err?.message });
  }
  return downloadSession;
}

module.exports = { prepareDownloadSession, proxyRulesFromRaw };
