'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

/**
 * Мост для кастомного интерфейса чата (`src/renderer/chat.html`).
 *
 * Песочница включена: страница не имеет доступа к Node/FS, а общается с
 * main-процессом только через строго проверенные IPC-каналы.
 */

contextBridge.exposeInMainWorld('octo', {
  i18n: ipcRenderer.sendSync('octo:i18n'),
  onI18n(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('octo:i18n-changed', listener);
    return () => ipcRenderer.removeListener('octo:i18n-changed', listener);
  },
  theme: ipcRenderer.sendSync('octo:theme'),
  onTheme(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('octo:theme-changed', listener);
    return () => ipcRenderer.removeListener('octo:theme-changed', listener);
  },
  uiCustom: ipcRenderer.sendSync('octo:ui-custom'),
  onUiCustom(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('octo:ui-custom-changed', listener);
    return () => ipcRenderer.removeListener('octo:ui-custom-changed', listener);
  },
  getAtmosphere() {
    return ipcRenderer.sendSync('octo:atmosphere');
  },
  onAtmosphere(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('octo:atmosphere', listener);
    return () => ipcRenderer.removeListener('octo:atmosphere', listener);
  },
  log(level, scope, message, meta) {
    ipcRenderer.send('octo:log', { level, scope, message, meta });
  },
});

contextBridge.exposeInMainWorld('octoChat', {
  ready() {
    return ipcRenderer.invoke('octo:chat-ui-ready');
  },
  onSnapshot(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('octo:chat-ui-snapshot', listener);
    return () => ipcRenderer.removeListener('octo:chat-ui-snapshot', listener);
  },
  onInsertText(callback) {
    const listener = (_event, text) => callback(text);
    ipcRenderer.on('octo:chat-ui-insert-text', listener);
    return () => ipcRenderer.removeListener('octo:chat-ui-insert-text', listener);
  },
  selectConversation(payload) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'select', payload);
  },
  sendText(text) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'sendText', { text });
  },
  sendSticker(id) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'sendSticker', { id });
  },
  sendFile(filePath) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'sendFile', { path: filePath });
  },
  pickPhoto() {
    return ipcRenderer.invoke('octo:chat-ui-action', 'pickPhoto');
  },
  addSticker() {
    return ipcRenderer.invoke('octo:chat-ui-action', 'addSticker');
  },
  saveStickerUrl(url) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'saveStickerUrl', { url });
  },
  searchStickers(query) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'searchStickers', { query });
  },
  sendOfficialSticker(sticker) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'sendOfficialSticker', { sticker });
  },
  loadOlder() {
    return ipcRenderer.invoke('octo:chat-ui-action', 'loadOlder');
  },
  refresh() {
    return ipcRenderer.invoke('octo:chat-ui-action', 'refresh');
  },

  renamePet(conversationId, name) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'renamePet', { conversationId, name });
  },
  getPetWardrobe(conversationId) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'getPetWardrobe', { conversationId });
  },
  setPetOutfit(conversationId, equipped, appearanceLevel) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'setPetOutfit', {
      conversationId,
      equipped,
      appearanceLevel,
    });
  },
  getPetSpineAssets(level) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'getPetSpineAssets', { level: level || 1 });
  },
  refreshPetInfo(conversationId) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'refreshPetInfo', { conversationId });
  },
  openUrl(url) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'openUrl', { url });
  },
  switchToWeb() {
    return ipcRenderer.invoke('octo:chat-ui-action', 'switchToWeb');
  },
  toggleDock() {
    return ipcRenderer.invoke('octo:chat-ui-action', 'toggleDock');
  },
  resizeStart(p) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'resizeStart', p);
  },
  resizeTo(p) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'resizeTo', p);
  },
  resizeEnd(p) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'resizeEnd', p);
  },
  close() {
    return ipcRenderer.invoke('octo:chat-ui-action', 'close');
  },
  runSlash(req) {
    return ipcRenderer.invoke('octo:chat-ui-action', 'runSlash', req);
  },
  getFilePath(file) {
    try {
      return webUtils && typeof webUtils.getPathForFile === 'function'
        ? webUtils.getPathForFile(file)
        : '';
    } catch {
      return '';
    }
  },
});
