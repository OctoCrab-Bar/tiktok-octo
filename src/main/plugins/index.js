'use strict';

const { shell, safeStorage } = require('electron');
const { ctx, toast } = require('../app-context');
const { openExternal } = require('../links');
const state = require('./state');
const installer = require('./installer');
const host = require('./host');
const filesBridge = require('./files-bridge');
const panelWindow = require('./panel-window');
const managerWindow = require('./window');
const docsWindow = require('./docs-window');
const { applySettings, settingsDefaults } = require('./manifest');
const {
  isKnownPermission,
  normalizePermissions,
  resolvePermissions,
  describePermissions,
  riskLabel,
} = require('./permissions');
const { DOCS_URL, PUBLISHING_URL, TELEGRAM_URL } = require('./constants');
const logger = require('../logger');
const {
  mctx,
  devWatchTimers,
  previewTimers,
  PREVIEW_MS,
  runPluginOp,
  settings,
  allRecords,
  getRecord,
  manifestOf,
  showMessage,
} = require('./manager-state');
const { managerState, publishSummary, safePublish, readPluginFiles } = require('./catalog-views');
const {
  loadRecord,
  installFromPath,
  installFromFile,
  installFromUrl,
  installFromRegistry,
  checkForUpdates,
  checkSinglePluginUpdate,
  getPluginUpdateInfo,
  proposePluginUpdate,
  clearUpdateTimers,
  scheduleUpdates,
  refreshCatalog,
  setEnabled,
  rollbackPlugin,
  removePlugin,
  saveSettings,
  updatePlugin,
  updateAll,
  inspectArchiveBuffer,
  installFromBuffer,
} = require('./install-flow');
const {
  loadInstalled,
  closeDevWatchers,
  loadDevPlugins,
  reloadDevPlugins,
  addDevFolder,
  removeDevFolder,
  createPluginTemplate,
  packDevPlugin,
  copyAiGuide,
} = require('./dev-loader');

/** Превью косметического пака: включаем на время и возвращаем как было. */
async function previewPlugin(id) {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  if (!(record.manifest?.cosmetic === true || record.cosmetic === true)) {
    return { ok: false, error: 'Это не косметический пак' };
  }
  if (record.enabled === true) return { ok: false, error: 'Пакет уже включён' };

  const result = await setEnabled(id, true);
  if (!result.ok) return result;

  const seconds = Math.max(1, Math.round(PREVIEW_MS / 1000));
  toast(`Превью «${record.name}»: ${seconds} с`);
  const timer = setTimeout(() => {
    previewTimers.delete(id);
    setEnabled(id, false)
      .catch(() => {})
      .then(() => toast(`Превью «${record.name}» закончилось`));
  }, PREVIEW_MS);
  if (typeof timer.unref === 'function') timer.unref();
  previewTimers.set(id, timer);
  return { ok: true };
}

async function togglePlugin(id) {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  return setEnabled(id, record.enabled !== true);
}

async function reloadPlugin(id) {
  return runPluginOp(id, async () => {
    const record = getRecord(id);
    if (!record) return { ok: false, error: 'Плагин не найден' };
    if (record.enabled !== true) return { ok: false, error: 'Плагин выключен' };
    await host.unload(id);
    const fresh = getRecord(id) || record;
    fresh.lastError = '';
    if (!fresh.dev) state.patch(fresh.id, { lastError: '' });
    const loaded = await loadRecord(fresh, { silent: true });
    publishSummary();
    if (!loaded) return { ok: false, error: fresh.lastError || 'Не удалось запустить' };
    toast(`Плагин «${fresh.name}» перезагружен`);
    return { ok: true };
  });
}

async function setPluginAutoUpdate(id, value) {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  record.autoUpdate = Boolean(value);
  if (!record.dev) state.patch(record.id, { autoUpdate: record.autoUpdate });
  const running = host.getHost(id);
  if (running) running.record.autoUpdate = record.autoUpdate;
  publishSummary();
  return { ok: true };
}

function savePluginSetting(id, key, value) {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  const manifest = manifestOf(record);
  const setting = manifest?.settings?.find((item) => item.key === key);
  if (!setting) return { ok: false, error: 'Неизвестная настройка' };
  if (setting.type === 'action') return { ok: false, error: 'Это кнопка действия' };
  if (setting.type === 'section') return { ok: false, error: 'Это заголовок раздела' };

  if (setting.type === 'secret') {
    host.flushRuntime?.(record.id);
    const freshRecord = getRecord(id) || record;
    const raw = typeof value === 'string' ? value : '';
    const secrets = { ...(freshRecord.secrets || {}) };
    if (!raw) {
      delete secrets[key];
    } else {
      if (raw.length > (setting.maxLength || 4096)) {
        return { ok: false, error: 'Секрет слишком длинный' };
      }
      if (!safeStorage.isEncryptionAvailable()) {
        return { ok: false, error: 'Системное хранилище секретов недоступно' };
      }
      try {
        secrets[key] = safeStorage.encryptString(raw).toString('base64');
      } catch (err) {
        return { ok: false, error: `Не удалось сохранить секрет: ${err.message}` };
      }
    }
    freshRecord.secrets = secrets;
    if (!freshRecord.dev) state.patch(freshRecord.id, { secrets });
    host.updateSecrets(freshRecord.id, secrets);
    publishSummary();
    return { ok: true };
  }

  if (record.dev) {
    record.settings = applySettings(manifest, { ...record.settings, [key]: value });
  } else {
    installer.setRecordSettings(record, { [key]: value });
  }
  host.updateSettings(record);
  publishSummary();
  return { ok: true };
}

function resetPluginSettings(id) {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  const manifest = manifestOf(record);
  if (!manifest) return { ok: false, error: 'Манифест не читается' };
  const defaults = settingsDefaults(manifest);
  record.settings = defaults;
  if (!record.dev) state.patch(record.id, { settings: defaults });
  host.updateSettings(record);
  publishSummary();
  toast(`Настройки «${record.name}» сброшены`);
  return { ok: true };
}

function triggerPluginSettingAction(id, key) {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  const manifest = manifestOf(record);
  const setting = manifest?.settings?.find((item) => item.key === key && item.type === 'action');
  if (!setting) return { ok: false, error: 'Действие не найдено' };
  if (!host.sendSettingAction(id, key)) {
    return { ok: false, error: 'Включите плагин, чтобы выполнить действие' };
  }
  return { ok: true };
}

function openPluginDevTools(id, windowId = '') {
  const record = getRecord(id);
  if (!record || (!record.dev && !settings().developerMode)) {
    return { ok: false, error: 'Включите режим разработчика в настройках плагинов' };
  }
  if (windowId) {
    if (!panelWindow.openDevTools(id, windowId)) {
      return { ok: false, error: 'Окно плагина не открыто' };
    }
    return { ok: true };
  }
  if (!host.openDevTools(id, { allowAll: settings().developerMode })) {
    return { ok: false, error: 'Плагин сейчас не запущен' };
  }
  return { ok: true };
}

async function setPluginPermission(id, permission, enabled) {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  if (!isKnownPermission(permission)) return { ok: false, error: 'Неизвестное разрешение' };

  const manifestPermissions = normalizePermissions(manifestOf(record)?.permissions || []);
  const overrides = { ...(record.permissionOverrides || {}), [permission]: Boolean(enabled) };
  const permissions = resolvePermissions(manifestPermissions, overrides);

  record.permissions = permissions;
  record.permissionOverrides = overrides;
  if (!record.dev) {
    state.patch(record.id, { permissions, permissionOverrides: overrides });
  }
  logger.info('plugins', 'permission toggled', { id, permission, enabled: Boolean(enabled) });
  await host.updatePermissions(record);
  publishSummary();
  return { ok: true, permissions };
}

async function resetPluginPermissions(id) {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };

  const permissions = normalizePermissions(manifestOf(record)?.permissions || []);
  record.permissions = permissions;
  record.permissionOverrides = {};
  if (!record.dev) {
    state.patch(record.id, { permissions, permissionOverrides: {} });
  }
  logger.info('plugins', 'permissions reset', { id });
  await host.updatePermissions(record);
  publishSummary();
  return { ok: true, permissions };
}

async function requestPluginPermission(id, permission, reason = '') {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  if (!isKnownPermission(permission)) return { ok: false, error: 'Неизвестное разрешение' };
  if (Array.isArray(record.permissions) && record.permissions.includes(permission)) {
    return { ok: true, result: true };
  }
  const [permInfo] = describePermissions([permission]);
  const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 240) : '';
  const detailLines = [
    `${permInfo.label} (риск: ${riskLabel(permInfo.risk)})`,
    permInfo.description,
  ];
  if (cleanReason) detailLines.push('', `Причина плагина: ${cleanReason}`);

  const { response } = await showMessage({
    type: 'question',
    title: 'Запрос разрешения',
    message: `Плагин «${record.name}» запрашивает разрешение «${permInfo.label}»`,
    detail: detailLines.join('\n'),
    buttons: ['Разрешить', 'Отклонить'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return { ok: true, result: false };
  await setPluginPermission(id, permission, true);
  return { ok: true, result: true };
}

async function dispatchAction(action, payload) {
  switch (action) {
    case 'refreshCatalog':
      await refreshCatalog({
        silent: payload?.silent === true,
        force: payload?.force !== false,
      });
      return {};
    case 'install':
      return installFromRegistry(String(payload.id || ''));
    case 'installFile':
      return installFromFile();
    case 'installFilePath':
      return installFromPath(String(payload.path || ''));
    case 'installUrl':
      return installFromUrl(String(payload.url || ''));
    case 'checkPluginUpdate':
      return checkSinglePluginUpdate(String(payload.id || ''), {
        silent: payload?.silent === true,
      });
    case 'remove':
      return removePlugin(String(payload.id || ''));
    case 'toggle':
      return setEnabled(String(payload.id || ''), payload.enabled === true);
    case 'reload':
      return reloadPlugin(String(payload.id || ''));

    case 'preview':
      return previewPlugin(String(payload.id || ''));
    case 'rollback':
      return rollbackPlugin(String(payload.id || ''), String(payload.version || ''));
    case 'logs':
      return { logs: host.getLogs(String(payload.id || '')) };
    case 'clearLogs':
      host.clearLogs(String(payload.id || ''));
      return { logs: [] };
    case 'autoUpdate':
      return setPluginAutoUpdate(String(payload.id || ''), payload.value === true);
    case 'setSettings':
      return saveSettings(payload.patch || {});
    case 'pluginSettings':
      return savePluginSetting(String(payload.id || ''), String(payload.key || ''), payload.value);
    case 'resetPluginSettings':
      return resetPluginSettings(String(payload.id || ''));
    case 'pluginSettingAction':
      return triggerPluginSettingAction(String(payload.id || ''), String(payload.key || ''));
    case 'pluginPermission':
      return setPluginPermission(
        String(payload.id || ''),
        String(payload.permission || ''),
        payload.enabled === true,
      );
    case 'resetPermissions':
      return resetPluginPermissions(String(payload.id || ''));
    case 'openDevTools':
      return openPluginDevTools(String(payload.id || ''), String(payload.windowId || ''));
    case 'addDevFolder':
      return addDevFolder();
    case 'removeDevFolder':
      return removeDevFolder(String(payload.dir || ''));
    case 'createPluginTemplate':
      return createPluginTemplate(payload || {});
    case 'packDevPlugin':
      return packDevPlugin(String(payload.id || ''));
    case 'omniboxQuery':
      return { items: await host.queryOmnibox(String(payload?.query || '')) };
    case 'omniboxSelect':
      return {
        ok: host.selectOmnibox(
          String(payload?.pluginId || ''),
          String(payload?.providerId || ''),
          String(payload?.itemId || ''),
          { inTab: Boolean(payload?.inTab) },
        ),
      };
    case 'copyAiGuide':
      return copyAiGuide();
    case 'update':
      return updatePlugin(String(payload.id || ''));
    case 'updateAll':
      return updateAll();
    case 'checkUpdates':
      await checkForUpdates({
        auto: payload?.auto === true && process.env.OCTO_E2E === '1',
        forceE2e: process.env.OCTO_E2E === '1',
        silent: payload?.silent === true,
      });
      return {};
    case 'openFolder':
      shell.openPath(state.pluginsDir());
      return {};
    case 'openPluginDataFolder': {
      const id = String(payload.id || '');
      const record = getRecord(id);
      if (!record) return { ok: false, error: 'Плагин не найден' };
      try {
        const dir = filesBridge.ensurePluginDataDir(id);
        await shell.openPath(dir);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err?.message || 'Не удалось открыть папку' };
      }
    }
    case 'clearPluginFiles': {
      const id = String(payload.id || '');
      const record = getRecord(id);
      if (!record) return { ok: false, error: 'Плагин не найден' };
      const { response } = await showMessage({
        type: 'warning',
        title: 'Очистить файлы плагина',
        message: `Удалить сохранённые файлы «${record.name}»?`,
        detail:
          'Все локальные файлы в папке данных плагина будут удалены. Настройки и обычное хранилище не затронутся.',
        buttons: ['Очистить', 'Отмена'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      if (response !== 0) return { ok: false, cancelled: true };
      const cleared = filesBridge.clearPluginData(id);
      if (!cleared.ok) return cleared;
      toast(`Файлы плагина «${record.name}» очищены`);
      publishSummary();
      return { ok: true, ...cleared.result };
    }
    case 'openDocs':
      openDocs();
      return {};
    case 'openRules':
      openRules();
      return {};
    case 'openTelegram':
      openExternal(TELEGRAM_URL);
      return {};
    case 'openHomepage': {
      const url = String(payload.url || '');
      if (/^https:\/\//i.test(url)) openExternal(url);
      return {};
    }
    case 'reloadDev':
      await reloadDevPlugins();
      return {};
    default:
      return { ok: false, error: `Неизвестное действие: ${action}` };
  }
}

function init(options = {}) {
  if (mctx.initialized) return;
  mctx.initialized = true;
  mctx.safeMode = options.safeMode === true;
  mctx.onChange = typeof options.onChange === 'function' ? options.onChange : null;

  state.ensureDirs();

  host.init({
    onChange: () => safePublish(),
    onCheckUpdate: (id) => checkSinglePluginUpdate(id, { silent: true }),
    onProposeUpdate: (id, spec) => proposePluginUpdate(id, spec),
    onGetUpdateInfo: (id) => getPluginUpdateInfo(id),
    onRequestPermission: (id, permission, reason) =>
      requestPluginPermission(id, permission, reason),
    onError: (id, message, options = {}) => {
      const record = getRecord(id);
      if (record) {
        record.lastError = message;
        const patchFields = { lastError: message };
        if (options.crash) {
          const now = Date.now();
          const recent = now - (record.lastCrashAt || 0) < 10 * 60 * 1000;
          record.crashCount = recent ? (record.crashCount || 0) + 1 : 1;
          record.lastCrashAt = now;
          patchFields.crashCount = record.crashCount;
          patchFields.lastCrashAt = now;
          if (record.crashCount >= 3) {
            record.enabled = false;
            record.lastError = 'Автоотключён после 3 падений подряд';
            patchFields.enabled = false;
            patchFields.lastError = record.lastError;
            setTimeout(() => host.unload(id).catch(() => {}), 0);
          }
        }
        if (!record.dev) state.patch(record.id, patchFields);
      }
      toast(`${record?.name || id}: ${record?.lastError || message}`);
      safePublish();
    },
  });

  managerWindow.init({
    getState: managerState,
    dispatch: dispatchAction,
    onChange: () => safePublish(),
  });

  if (mctx.safeMode) {
    logger.warn('plugins', 'safeMode active, skipping plugin load');
    publishSummary();
    return;
  }

  loadInstalled()
    .catch((err) => {
      logger.error('plugins', 'loadInstalled failed', err?.message);
      console.warn('[octo] plugins load failed:', err.message);
    })
    .finally(() => {
      loadDevPlugins();
      publishSummary();
      scheduleUpdates();
      if (
        process.env.OCTO_E2E !== '1' &&
        settings().autoUpdate &&
        settings().updateIntervalHours > 0
      ) {
        mctx.startupUpdateTimer = setTimeout(() => {
          mctx.startupUpdateTimer = null;
          checkForUpdates({ auto: true, silent: true }).catch(() => {});
        }, 25_000);
        if (typeof mctx.startupUpdateTimer.unref === 'function') mctx.startupUpdateTimer.unref();
      }
      logger.info('plugins', 'initialized', {
        installed: ctx.plugins?.installedCount,
        enabled: ctx.plugins?.enabledCount,
      });
    });
}

function dispose() {
  clearUpdateTimers();
  for (const timer of devWatchTimers.values()) clearTimeout(timer);
  devWatchTimers.clear();
  closeDevWatchers();
  docsWindow.close();
  managerWindow.close();
  host.flushAllRuntime?.();
  host.unloadAll().catch(() => {});
}

async function suspend() {
  clearUpdateTimers();
  docsWindow.close();
  managerWindow.close();
  await host.unloadAll().catch(() => {});
  publishSummary();
}

async function resume() {
  if (!mctx.initialized || !ctx.win || mctx.safeMode) return;
  for (const record of mctx.devRecords) {
    if (record.enabled) await loadRecord(record, { silent: true });
  }
  await loadInstalled().catch(() => {});
  scheduleUpdates();
  publishSummary();
}

function openManager() {
  managerWindow.open();
  publishSummary();
  if (
    mctx.catalog.status === 'idle' ||
    (mctx.catalog.status !== 'loading' &&
      Date.now() - (mctx.catalog.fetchedAt || 0) > 5 * 60 * 1000)
  ) {
    refreshCatalog({ silent: true, force: false }).catch(() => {});
  }
}

function closeManager() {
  managerWindow.close();
}

function onPageReady(info, wc) {
  host.onPageReady(info, wc);
}

function onChatReady(wc) {
  host.onChatReady(wc);
}

function onFrameReady(wc, frame) {
  host.onFrameReady(wc, frame);
}

function onPageNavigate(info, wc) {
  host.onPageNavigate(info, wc);
}

function onTabsChange() {
  host.onTabsChange();
}

function onAppStateChange() {
  host.onAppStateChange();
}

function getAiTools() {
  return host.getAiTools();
}

function invokeAiTool(name, args) {
  return host.invokeAiTool(name, args);
}

function getSeekMarkers() {
  return host.getSeekMarkers();
}

function dispatchDeepLink(parsed) {
  return host.dispatchDeepLink(parsed);
}

function onThemeChange(payload) {
  host.onThemeChange(payload);
}

function onLanguageChange() {
  host.onLanguageChange();
  if (managerWindow.isOpen()) managerWindow.send(managerState());
}

function onPlaybackChange(opts) {
  host.onPlaybackChange(opts);
}

function onChatStatusChange() {
  host.onChatStatusChange();
}

function onStreaksChange(snapshot) {
  host.onStreaksChange(snapshot);
}

function getChatSlashCommands() {
  return host.getChatSlashCommands();
}

function invokeChatSlash(req) {
  return host.invokeChatSlash(req);
}

function cancelDialog() {
  host.cancelDialog();
}

function runCommand(commandId, payload) {
  return host.runCommand(commandId, payload);
}

function handleShortcut(input) {
  return host.handleShortcut(input);
}

function contextMenuItems(context) {
  return host.contextMenuItems(context);
}

function menuItems() {
  const records = allRecords().filter((record) => record.enabled === true);
  if (!records.length) return [{ label: 'Плагины не установлены', enabled: false }];

  return records.map((record) => {
    const entry = host.getHost(record.id);
    const registrations =
      entry && entry.active ? host.registrations(entry) : { commands: [], panelRows: [] };
    const items = [
      ...registrations.commands.map((command) => ({
        label: command.title,
        click: () => host.runCommand(`plugin:${record.id}:${command.id}`),
      })),
      ...registrations.panelRows.map((row) => ({
        label: row.label,
        click: () => host.runCommand(`plugin:${record.id}:row:${row.id}`),
      })),
    ];
    return {
      label: `${record.name}${record.version ? ` ${record.version}` : ''}`,
      submenu: items.length ? items : [{ label: 'Нет команд', enabled: false }],
    };
  });
}

function openFolder() {
  shell.openPath(state.pluginsDir());
}

function openDocs() {
  if (!docsWindow.openPage('index.html')) {
    toast('Документация не собрана — запустите npm run docs:build');
    openExternal(DOCS_URL);
  }
}

function openRules() {
  if (!docsWindow.openPage('publishing.html')) {
    toast('Документация не собрана — запустите npm run docs:build');
    openExternal(PUBLISHING_URL);
  }
}

module.exports = {
  SCHEME_PRIVILEGE: host.SCHEME_PRIVILEGE,
  registerScheme: host.registerScheme,
  init,
  dispose,
  suspend,
  resume,
  openManager,
  closeManager,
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
  getSeekMarkers,
  dispatchDeepLink,
  cancelDialog,
  runCommand,
  handleShortcut,
  contextMenuItems,
  installFromFile,
  inspectArchiveBuffer,
  installFromBuffer,
  readPluginFiles,
  remove: removePlugin,
  menuItems,
  openFolder,
  openDocs,
  openRules,
  getState: managerState,
  getSummary: () => ctx.plugins,
  setEnabled,
  setSettings: saveSettings,
  savePluginSetting,
  setPermission: setPluginPermission,
  resetPermissions: resetPluginPermissions,
  setBackgroundThrottling: host.setBackgroundThrottling,
  toggle: togglePlugin,
  reloadDevPlugins,
  checkForUpdates,
};
