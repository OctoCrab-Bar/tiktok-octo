'use strict';

const { app, BrowserWindow } = require('electron');
const { showMessageBox } = require('../dialogs');
const { ctx } = require('../app-context');
const state = require('./state');
const registry = require('./registry');
const installer = require('./installer');
const { compareVersions, isCompatible } = require('./manifest');
const { normalizePermissions, resolvePermissions, describePermissions } = require('./permissions');

const mctx = {
  initialized: false,
  safeMode: false,
  onChange: null,
  catalog: {
    status: 'idle',
    updatedAt: '',
    fetchedAt: 0,
    error: '',
    plugins: [],
  },
  busy: null,
  catalogInFlight: null,
  updateCheckInFlight: null,
  devRecords: [],
  devReloadInFlight: null,
  devReloadQueued: false,
  updateTimer: null,
  startupUpdateTimer: null,
};

const devWatchers = new Map();

const devWatchTimers = new Map();

const externalUpdates = new Map();

const proposedUpdates = new Map();

const previewTimers = new Map();

const pluginOpQueues = new Map();

const PREVIEW_MS = Number(process.env.OCTO_PLUGIN_PREVIEW_MS) || 20000;

function runPluginOp(id, fn) {
  const prev = pluginOpQueues.get(id) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tracked = next.finally(() => {
    if (pluginOpQueues.get(id) === tracked) pluginOpQueues.delete(id);
  });
  pluginOpQueues.set(id, tracked);
  return next;
}

function settings() {
  return state.getSettings();
}

function sameList(left, right) {
  const a = [...new Set(left || [])].sort();
  const b = [...new Set(right || [])].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sourceLabel(source) {
  if (source === 'registry') return 'каталог';
  if (source === 'url') return 'ссылка';
  if (source === 'dev') return 'папка разработки';
  if (source === 'ai') return 'ИИ-агент';
  return 'файл';
}

function allRecords() {
  const installed = state.list().map((record) => {
    if (!record.manifest) record.manifest = installer.manifestFor(record);
    if (!record.settings && record.manifest) {
      record.settings = installer.defaultSettingsFor(record);
    }
    if (Array.isArray(record.permissions)) {
      record.permissions = normalizePermissions(record.permissions);
    } else if (record.manifest) {
      record.permissions = resolvePermissions(
        record.manifest.permissions,
        record.permissionOverrides,
      );
    } else {
      record.permissions = [];
    }
    if (!record.networkHosts && record.manifest) record.networkHosts = record.manifest.networkHosts;
    record.tampered = false;
    return record;
  });

  const byId = new Map(installed.map((record) => [record.id, record]));
  for (const record of mctx.devRecords) {
    byId.set(record.id, record);
  }
  return [...byId.values()];
}

function getRecord(id) {
  return mctx.devRecords.find((record) => record.id === id) || state.get(id);
}

function manifestOf(record) {
  return record?.manifest || installer.manifestFor(record);
}

function resolveLatestRelease(record) {
  if (!record || record.dev) return null;
  const candidates = [];
  if (record.source === 'registry') {
    const catalogRelease = findCatalogItem(record.id, record.registryUrl)?.latest || null;
    if (catalogRelease) candidates.push({ ...catalogRelease, sourceType: 'registry' });
  }
  const extRelease = externalUpdates.get(record.id) || null;
  if (extRelease) candidates.push(extRelease);
  const sdkRelease = proposedUpdates.get(record.id) || null;
  if (sdkRelease) candidates.push(sdkRelease);
  if (!candidates.length) return null;
  candidates.sort((a, b) => compareVersions(b.version, a.version));
  return candidates[0];
}

function updateSourceLabel(record, update) {
  if (update?.sourceType === 'github') return 'GitHub';
  if (update?.sourceType === 'url') return 'URL';
  if (update?.sourceType === 'sdk') return 'SDK плагина';
  if (update?.sourceType === 'registry') return 'каталог';
  const spec = manifestOf(record)?.update;
  if (spec?.type === 'github') return 'GitHub';
  if (spec?.type === 'url') return 'URL';
  if (record?.source === 'registry' && findCatalogItem(record.id, record.registryUrl)) {
    return 'каталог';
  }
  if (proposedUpdates.has(record.id)) return 'SDK плагина';
  return '';
}

function updateInfo(record, release) {
  if (!record || !release || record.dev) return null;
  if (!['registry', 'file', 'url'].includes(record.source)) return null;

  const manifest = manifestOf(record);
  if (!manifest) return null;
  if (compareVersions(release.version, record.version) <= 0) return null;

  const currentPermissions = manifest.permissions || record.permissions || [];
  const nextPermissions = Array.isArray(release.permissions) ? release.permissions : [];
  const addedPermissions = nextPermissions.filter(
    (permission) => !currentPermissions.includes(permission),
  );
  const prevHosts = record.networkHosts || manifest.networkHosts || [];
  const nextHosts = Array.isArray(release.networkHosts) ? release.networkHosts : [];
  const hostsWidenedToAll =
    nextPermissions.includes('network') && prevHosts.length > 0 && nextHosts.length === 0;
  const changedHosts =
    hostsWidenedToAll || (nextHosts.length > 0 ? !sameList(nextHosts, prevHosts) : false);
  const compatible = isCompatible({ minAppVersion: release.minAppVersion }, app.getVersion());
  const sourceType = release.sourceType || 'registry';

  return {
    version: release.version,
    minAppVersion: release.minAppVersion || '0.0.0',
    changelog: release.changelog || '',
    publishedAt: release.publishedAt || '',
    releaseUrl: release.releaseUrl || '',
    sourceType,
    compatible,
    incompatible: !compatible,
    requiresApproval: sourceType === 'sdk' || addedPermissions.length > 0 || changedHosts,
    addedPermissions,
    changedHosts,
    hostsWidenedToAll,
    permissions: describePermissions(release.permissions),
    networkHosts: nextHosts,
    release,
  };
}

function findCatalogItem(id, registryUrl = '') {
  const fromRegistry = registry.find(id, registryUrl);
  if (fromRegistry) return fromRegistry;
  if (registryUrl) return null;
  return mctx.catalog.plugins.find((plugin) => plugin.id === id) || null;
}

function parentWindow() {
  if (ctx.win && !ctx.win.isDestroyed() && ctx.win.isVisible()) return ctx.win;
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed()) return focused;
  if (ctx.win && !ctx.win.isDestroyed()) return ctx.win;
  return undefined;
}

async function showMessage(options) {
  const parent = parentWindow();
  try {
    return parent ? await showMessageBox(parent, options) : await showMessageBox(options);
  } catch {
    // Ошибка диалога не должна означать согласие: по умолчанию — отмена.
    return { response: 1 };
  }
}

async function showError(message, title = 'Плагин не установлен') {
  await showMessage({
    type: 'error',
    title,
    message,
    buttons: ['ОК'],
    noLink: true,
  });
}

module.exports = {
  mctx,
  devWatchers,
  devWatchTimers,
  externalUpdates,
  proposedUpdates,
  previewTimers,
  PREVIEW_MS,
  runPluginOp,
  settings,
  sameList,
  sourceLabel,
  allRecords,
  getRecord,
  manifestOf,
  resolveLatestRelease,
  updateSourceLabel,
  updateInfo,
  findCatalogItem,
  parentWindow,
  showMessage,
  showError,
};
