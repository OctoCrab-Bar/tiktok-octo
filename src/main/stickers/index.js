'use strict';

const { STICKER_SCHEME_PRIVILEGE: SCHEME_PRIVILEGE } = require('../schemes');
const {
  registerScheme,
  init,
  addFromDialog,
  addFromFolder,
  addFromUrl,
  toggleFavorite,
  remove,
  openFolder,
  detectImageExt,
  isSafeStickerUrl,
  importFromArchiveEntries,
} = require('./storage');
const { openNativePanel, findChatFrame, DEEP_QUERY_EXPR } = require('./attach');
const {
  searchOfficialStickers,
  sendOfficialSticker,
  diagnoseNative,
  testSendNative,
  send,
  sendFile,
} = require('./official');

module.exports = {
  SCHEME_PRIVILEGE,
  registerScheme,
  init,
  addFromDialog,
  addFromFolder,
  addFromUrl,
  toggleFavorite,
  remove,
  openFolder,
  openNativePanel,
  searchOfficialStickers,
  sendOfficialSticker,
  diagnoseNative,
  testSendNative,
  send,
  sendFile,
  findChatFrame,
  detectImageExt,
  isSafeStickerUrl,
  importFromArchiveEntries,
  DEEP_QUERY_EXPR,
};
