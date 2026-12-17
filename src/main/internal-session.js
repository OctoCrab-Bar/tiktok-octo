'use strict';

const { session } = require('electron');

/**
 * Общая изолированная эфемерная сессия для служебных запросов приложения
 * (бейджи, каталог плагинов, проверка обновлений и загрузка .octoplugin).
 * Не делит cookies с сессией TikTok и не плодит отдельные NetworkContext в памяти.
 */
let internalSession = null;

function getInternalSession() {
  if (internalSession) return internalSession;
  if (!session || typeof session.fromPartition !== 'function') return null;
  internalSession = session.fromPartition('octo-internal', { cache: false });
  internalSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  internalSession.setPermissionCheckHandler(() => false);
  if (typeof internalSession.setSpellCheckerEnabled === 'function') {
    internalSession.setSpellCheckerEnabled(false);
  }
  return internalSession;
}

module.exports = { getInternalSession };
