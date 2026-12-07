'use strict';

const path = require('node:path');
const { app } = require('electron');
const { showMessageBox } = require('./dialogs');
const { t } = require('./i18n');
const { detectBuildChannel, getUpdateChannel } = require('./updates');

/** Одно диалоговое окно «О программе» для меню и панели функций. */
function showAbout(parent) {
  const version = app.getVersion();
  const buildChannel = detectBuildChannel(version);
  const updateChannel = getUpdateChannel();
  const versionLine =
    buildChannel === 'dev' ? t('Версия {0}', `${version} (Dev)`) : t(`Версия ${version}`);
  const channelLine =
    updateChannel === 'dev'
      ? t('Канал обновлений: Dev (тестовые сборки)')
      : t('Канал обновлений: Стабильный');

  const options = {
    type: 'info',
    title: 'О программе',
    message: 'TikTok Octo',
    icon: path.join(__dirname, '../../build/icon.png'),
    detail: [
      versionLine,
      channelLine,
      `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}`,
      '',
      t('Неофициальный клиент. Не связан с TikTok Ltd.'),
    ].join('\n'),
    buttons: ['ОК'],
  };
  if (parent) showMessageBox(parent, options);
  else showMessageBox(options);
}

module.exports = { showAbout };
