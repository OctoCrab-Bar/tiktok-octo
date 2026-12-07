'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Минимальный мост для встроенного окна документации:
 * только управление окном, тема и словарь i18n (без доступа к Node и API приложения).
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
  copyLlms() {
    return ipcRenderer.invoke('octo:docs-copy-llms');
  },
});

contextBridge.exposeInMainWorld('octoWindow', {
  control(action) {
    ipcRenderer.send('octo:win-control', action);
  },
  state() {
    return ipcRenderer.sendSync('octo:win-state');
  },
  onState(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('octo:win-state', listener);
    return () => ipcRenderer.removeListener('octo:win-state', listener);
  },
});
