'use strict';

const { ipcMain } = require('electron');
const { ctx } = require('../../app-context');
const { verifyBridgeToken, pluginIdForWorld } = require('../page-world');
const { setRecordSettings } = require('../installer');
const { LIMITS } = require('../constants');
const panelWindow = require('../panel-window');
const updates = require('../../updates');
const { PLUGIN_SCHEME_PRIVILEGE: SCHEME_PRIVILEGE } = require('../../schemes');
const {
  hctx,
  UNHANDLED,
  hostWindows,
  pendingEvents,
  pendingAiToolCalls,
  pendingOmniboxQueries,
  pendingServiceCalls,
  pendingLocalHttp,
  pendingSlashCalls,
  isContainerUrl,
  findByEvent,
  registrations,
  notifyChange,
  flushRuntime,
  flushAllRuntime,
  setError,
  clearLogs,
  send,
  getTabsModule,
  tabIdForWebContents,
  effectivePermissions,
  hasPermission,
  rateLimited,
  rateLimitError,
  hostForbidden,
  loadPluginLocaleBundle,
  getHost,
} = require('./context');
const { registerScheme } = require('./protocol');
const { setBackgroundThrottling } = require('./page-bridge');
const {
  load,
  unload,
  unloadAll,
  cancelDialog,
  queryOmnibox,
  selectOmnibox,
  getSeekMarkers,
  dispatchDeepLink,
  onLanguageChange,
  onChatStatusChange,
  onStreaksChange,
  getChatSlashCommands,
  invokeChatSlash,
  getAiTools,
  invokeAiTool,
  updateSettings,
  updatePermissions,
  updateSecrets,
  sendSettingAction,
  openDevTools,
  onThemeChange,
  onPlaybackChange,
  onPageReady,
  onChatReady,
  onFrameReady,
  onPageNavigate,
  onTabsChange,
  onAppStateChange,
  runCommand,
  handleShortcut,
  contextMenuItems,
  getLogs,
  summaryRows,
  ensureSubscriptions,
} = require('./lifecycle');
const { handleCoreApi } = require('./api-core');
const { handleMediaApi } = require('./api-media');
const { handleUiApi } = require('./api-ui');
const { handleExtApi } = require('./api-ext');

async function handleApi(entry, method, payload) {
  if (!entry || !entry.record) return hostForbidden('Плагин не найден');
  const callLimitErr = rateLimitError(entry, 'calls', 6000, 60_000, 'Слишком много вызовов API');
  if (callLimitErr) return callLimitErr;

  const handlers = [handleCoreApi, handleMediaApi, handleUiApi, handleExtApi];
  for (const fn of handlers) {
    const result = await fn(entry, method, payload);
    if (result !== UNHANDLED) return result;
  }
  return hostForbidden(`Неизвестный метод API: ${method}`);
}

function init({
  onChange: changeHandler,
  onError: errorHandler,
  onCheckUpdate: checkUpdateHandler,
  onProposeUpdate: proposeUpdateHandler,
  onGetUpdateInfo: getUpdateInfoHandler,
  onRequestPermission: requestPermissionHandler,
} = {}) {
  if (hctx.initialized) return;
  hctx.initialized = true;
  hctx.onChange = typeof changeHandler === 'function' ? changeHandler : null;
  hctx.onError = typeof errorHandler === 'function' ? errorHandler : null;
  hctx.onCheckUpdate = typeof checkUpdateHandler === 'function' ? checkUpdateHandler : null;
  hctx.onProposeUpdate = typeof proposeUpdateHandler === 'function' ? proposeUpdateHandler : null;
  hctx.onGetUpdateInfo = typeof getUpdateInfoHandler === 'function' ? getUpdateInfoHandler : null;
  hctx.onRequestPermission =
    typeof requestPermissionHandler === 'function' ? requestPermissionHandler : null;

  ipcMain.on('octo:plugin-init', (event) => {
    if (
      hctx.sharedHostWin &&
      !hctx.sharedHostWin.isDestroyed() &&
      event.sender === hctx.sharedHostWin.webContents &&
      isContainerUrl(event.senderFrame?.url || '')
    ) {
      event.returnValue = { ok: true, container: true };
      return;
    }
    const entry = findByEvent(event);
    if (!entry) {
      event.returnValue = { ok: false };
      return;
    }
    entry.frame = event.senderFrame;
    event.returnValue = {
      ok: true,
      plugin: {
        id: entry.manifest.id,
        name: entry.manifest.name,
        version: entry.manifest.version,
        author: entry.manifest.author,
        permissions: effectivePermissions(entry),
      },
      app: {
        version: require('electron').app.getVersion(),
        electron: process.versions.electron,
        platform: process.platform,
        channel: updates.detectBuildChannel(),
        updateChannel: updates.getUpdateChannel(),
      },
      settings: { ...entry.record.settings },
      i18n: loadPluginLocaleBundle(entry),
    };
  });

  ipcMain.handle('octo:plugin-api', async (event, method, payload) => {
    const entry = findByEvent(event);
    if (!entry) return hostForbidden('Плагин не найден');
    try {
      return await handleApi(entry, method, payload);
    } catch (err) {
      return hostForbidden(err.message);
    }
  });

  ipcMain.on('octo:plugin-event-done', (event, token) => {
    const pending = pendingEvents.get(token);
    if (pending && event.senderFrame === pending.frame) pending.resolve();
  });

  ipcMain.on('octo:plugin-runtime-error', (event, message) => {
    const entry = findByEvent(event);
    if (!entry) return;
    const text = String(message || 'Неизвестная ошибка').slice(0, 800);
    setError(entry, text);
    notifyChange();
  });

  ipcMain.on('octo:plugin-dialog-result', (event, payload) => {
    const winWc = ctx.win && !ctx.win.isDestroyed() ? ctx.win.webContents : null;
    if (!winWc || event.sender !== winWc) return;
    if (!hctx.activeDialog || payload?.token !== hctx.activeDialog.token) return;
    if (payload.cancelled) {
      cancelDialog();
      return;
    }
    hctx.activeDialog.finish(payload.value);
  });

  ipcMain.on('octo:plugin-page-message', (event, payload) => {
    const viewWc = ctx.view?.webContents;
    const chatWc = ctx.chatView?.webContents;
    const tabs = getTabsModule();
    const isView = viewWc && !viewWc.isDestroyed() && event.sender === viewWc;
    const isTab = Boolean(tabs?.isTabContents?.(event.sender));
    const isChat = chatWc && !chatWc.isDestroyed() && event.sender === chatWc;
    if (!isView && !isTab && !isChat) return;
    const worldId = Number(payload?.worldId);
    if (!verifyBridgeToken(worldId, payload?.token)) return;
    const pluginId = pluginIdForWorld(worldId);
    const entry = hostWindows.get(pluginId);
    if (
      !entry ||
      !entry.active ||
      entry.worldId !== worldId ||
      !hasPermission(entry, 'page:script')
    ) {
      return;
    }
    if (rateLimited(entry, 'pageMessageCalls', 2000, 60_000)) return;
    const channel = typeof payload?.channel === 'string' ? payload.channel.trim().slice(0, 64) : '';
    if (!channel) return;
    const rawJson = typeof payload?.json === 'string' ? payload.json : 'null';
    if (rawJson.length > LIMITS.messageBytes) return;
    let data = null;
    try {
      data = JSON.parse(rawJson);
    } catch {
      return;
    }
    const tabId = isChat ? '' : tabIdForWebContents(event.sender);
    send(entry, 'page-message', {
      channel,
      data,
      target: isChat ? 'chat' : 'page',
      ...(tabId ? { tabId } : {}),
    });
  });

  ipcMain.on('octo:plugin-ai-tool-result', (event, payload) => {
    const rpcId = typeof payload?.rpcId === 'string' ? payload.rpcId : '';
    const waiter = pendingAiToolCalls.get(rpcId);
    if (!waiter || event.senderFrame !== waiter.entry.frame) return;
    pendingAiToolCalls.delete(rpcId);
    clearTimeout(waiter.timer);
    if (!payload?.ok) {
      waiter.resolve({ ok: false, error: String(payload?.error || 'Ошибка инструмента плагина') });
      return;
    }
    let result = payload.result ?? null;
    try {
      const json = JSON.stringify(result);
      if (json && json.length > 128 * 1024) {
        waiter.resolve({ ok: false, error: 'Результат инструмента плагина больше 128 КБ' });
        return;
      }
      result = json ? JSON.parse(json) : null;
    } catch {
      waiter.resolve({ ok: false, error: 'Результат инструмента не сериализуется в JSON' });
      return;
    }
    waiter.resolve({ ok: true, result });
  });

  ipcMain.on('octo:plugin-omnibox-result', (event, payload) => {
    const reqId = typeof payload?.reqId === 'string' ? payload.reqId : '';
    const waiter = pendingOmniboxQueries.get(reqId);
    if (!waiter || event.senderFrame !== waiter.entry.frame) return;
    pendingOmniboxQueries.delete(reqId);
    clearTimeout(waiter.timer);
    const rawItems = Array.isArray(payload?.items) ? payload.items.slice(0, 10) : [];
    const safe = [];
    for (let i = 0; i < rawItems.length; i += 1) {
      const it = rawItems[i];
      if (!it || typeof it !== 'object') continue;
      const label = typeof it.label === 'string' ? it.label.trim().slice(0, 100) : '';
      if (!label) continue;
      safe.push({
        id: typeof it.id === 'string' && it.id.trim() ? it.id.trim().slice(0, 80) : `item-${i}`,
        label,
        sublabel: typeof it.sublabel === 'string' ? it.sublabel.trim().slice(0, 120) : '',
        badge:
          typeof it.badge === 'string' && it.badge.trim()
            ? it.badge.trim().slice(0, 24)
            : waiter.pluginName.slice(0, 24),
        hint: typeof it.hint === 'string' ? it.hint.trim().slice(0, 16) : '',
        pluginId: waiter.pluginId,
        providerId: waiter.providerId,
      });
    }
    waiter.resolve(safe);
  });

  ipcMain.on('octo:plugin-service-result', (event, payload) => {
    const rpcId = typeof payload?.rpcId === 'string' ? payload.rpcId : '';
    const waiter = pendingServiceCalls.get(rpcId);
    if (!waiter || event.senderFrame !== waiter.providerEntry.frame) return;
    pendingServiceCalls.delete(rpcId);
    clearTimeout(waiter.timer);
    if (!payload?.ok) {
      waiter.reject(new Error(String(payload?.error || 'Ошибка выполнения сервиса')));
      return;
    }
    let result = payload.result ?? null;
    try {
      const json = JSON.stringify(result);
      if (json && json.length > 2 * 1024 * 1024) {
        waiter.reject(new Error('Результат сервиса больше 2 МБ'));
        return;
      }
      result = json ? JSON.parse(json) : null;
    } catch {
      waiter.reject(new Error('Результат сервиса не сериализуется в JSON'));
      return;
    }
    waiter.resolve(result);
  });

  ipcMain.on('octo:plugin-local-http-response', (event, payload) => {
    const reqId = typeof payload?.reqId === 'string' ? payload.reqId : '';
    const waiter = pendingLocalHttp.get(reqId);
    if (!waiter || event.senderFrame !== waiter.entry.frame) return;
    pendingLocalHttp.delete(reqId);
    clearTimeout(waiter.timer);
    waiter.resolve(payload && typeof payload === 'object' ? payload : { status: 200, body: '' });
  });

  ipcMain.on('octo:plugin-chat-slash-result', (event, payload) => {
    const rpcId = typeof payload?.rpcId === 'string' ? payload.rpcId : '';
    const waiter = pendingSlashCalls.get(rpcId);
    if (!waiter || event.senderFrame !== waiter.entry.frame) return;
    pendingSlashCalls.delete(rpcId);
    clearTimeout(waiter.timer);
    waiter.resolve(
      payload && typeof payload === 'object'
        ? {
            ok: Boolean(payload.ok),
            ...(typeof payload.text === 'string' ? { text: payload.text.slice(0, 2000) } : {}),
            keepInput: Boolean(payload.keepInput),
            ...(payload.error ? { error: String(payload.error) } : {}),
          }
        : { ok: false, error: 'Некорректный ответ /slash-команды' },
    );
  });

  panelWindow.installIpc({
    sendFn: send,
    handleApiFn: handleApi,
    getI18nFn: loadPluginLocaleBundle,
    hasPermissionFn: hasPermission,
  });

  ensureSubscriptions();
}

function getLocaleMessages(record) {
  if (!record || !record.id) return {};
  const bundle = loadPluginLocaleBundle({ id: record.id, record });
  return bundle && bundle.messages && typeof bundle.messages === 'object' ? bundle.messages : {};
}

module.exports = {
  SCHEME_PRIVILEGE,
  registerScheme,
  init,
  getLocaleMessages,
  load,
  unload,
  unloadAll,
  flushRuntime,
  flushAllRuntime,
  onPageReady,
  onChatReady,
  onFrameReady,
  onPageNavigate,
  onTabsChange,
  onAppStateChange,
  onThemeChange,
  onLanguageChange,
  onPlaybackChange,
  onChatStatusChange,
  onStreaksChange,
  getAiTools,
  invokeAiTool,
  getChatSlashCommands,
  invokeChatSlash,
  queryOmnibox,
  selectOmnibox,
  getSeekMarkers,
  dispatchDeepLink,
  sendSettingAction,
  openDevTools,
  cancelDialog,
  runCommand,
  handleShortcut,
  contextMenuItems,
  getLogs,
  clearLogs,
  updateSettings,
  updatePermissions,
  updateSecrets,
  setBackgroundThrottling,
  summaryRows,
  getHost,
  registrations,
  setRecordSettings,
};
