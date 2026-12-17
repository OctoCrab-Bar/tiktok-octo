'use strict';

/**
 * Привилегированные кастомные схемы Electron.
 *
 * Вынесены в лёгкий модуль без зависимостей от подсистем, чтобы main.js мог
 * зарегистрировать их до app.whenReady() без ранней загрузки плагинов, стикеров,
 * моста чата и оффлайн-плеера.
 */

const PLUGIN_SCHEME_PRIVILEGE = {
  scheme: 'octo-plugin',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true,
  },
};

const STICKER_SCHEME_PRIVILEGE = {
  scheme: 'octo-sticker',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: false,
    corsEnabled: false,
  },
};

const CHAT_MEDIA_SCHEME_PRIVILEGE = {
  scheme: 'octo-chat-media',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: false,
  },
};

const OFFLINE_MEDIA_SCHEME_PRIVILEGE = {
  scheme: 'octo-media',
  privileges: {
    standard: true,
    secure: true,
    stream: true,
    supportFetchAPI: true,
  },
};

const PRIVILEGED_SCHEMES = [
  PLUGIN_SCHEME_PRIVILEGE,
  STICKER_SCHEME_PRIVILEGE,
  CHAT_MEDIA_SCHEME_PRIVILEGE,
  OFFLINE_MEDIA_SCHEME_PRIVILEGE,
];

module.exports = {
  PLUGIN_SCHEME_PRIVILEGE,
  STICKER_SCHEME_PRIVILEGE,
  CHAT_MEDIA_SCHEME_PRIVILEGE,
  OFFLINE_MEDIA_SCHEME_PRIVILEGE,
  PRIVILEGED_SCHEMES,
};
