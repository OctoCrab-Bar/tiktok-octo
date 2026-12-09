'use strict';

const { app, BrowserWindow, clipboard, shell, safeStorage } = require('electron');
const { showMessageBox, showOpenDialog, showSaveDialog } = require('../dialogs');
const fs = require('node:fs');
const path = require('node:path');
const { ctx, pushState, setPluginsState, toast } = require('../app-context');
const { openExternal } = require('../links');
const state = require('./state');
const registry = require('./registry');
const installer = require('./installer');
const updater = require('./updater');
const { compareUpdate } = require('./update-trust');
const host = require('./host');
const filesBridge = require('./files-bridge');
const panelWindow = require('./panel-window');
const { createZip } = require('./zip');
const { sha256 } = require('./signature');
const managerWindow = require('./window');
const docsWindow = require('./docs-window');
const {
  compareVersions,
  isCompatible,
  isSemver,
  applySettings,
  settingsDefaults,
  validateManifest,
  isSafeRelativePath,
} = require('./manifest');
const {
  isKnownPermission,
  normalizePermissions,
  resolvePermissions,
  describePermissions,
  describeAllPermissions,
  hasPermissionOverrides,
  baselinePermissions,
  highestRisk,
  riskLabel,
} = require('./permissions');
const {
  DOCS_URL,
  PUBLISHING_URL,
  TELEGRAM_URL,
  LIMITS,
  PACKAGE_EXTENSIONS,
} = require('./constants');
const logger = require('../logger');

/**
 * Система плагинов целиком.
 *
 * Здесь сходятся каталог, установка, безопасность, хосты и менеджер.
 * Renderer не принимает решений об установке: диалоги подтверждения и все
 * проверки живут в main-процессе.
 */

let initialized = false;
let safeMode = false;
let onChange = null;
let catalog = {
  status: 'idle',
  updatedAt: '',
  fetchedAt: 0,
  error: '',
  plugins: [],
};
let busy = null;
let catalogInFlight = null;
let updateCheckInFlight = null;
let devRecords = [];
const devWatchers = new Map();
const devWatchTimers = new Map();
let devReloadInFlight = null;
let devReloadQueued = false;
let updateTimer = null;
let startupUpdateTimer = null;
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
  for (const record of devRecords) {
    byId.set(record.id, record);
  }
  return [...byId.values()];
}

function getRecord(id) {
  return devRecords.find((record) => record.id === id) || state.get(id);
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
  return catalog.plugins.find((plugin) => plugin.id === id) || null;
}

function installedView(record) {
  const manifest = manifestOf(record);
  const latest = resolveLatestRelease(record);
  const update = updateInfo(record, latest);
  const manifestPermissions = normalizePermissions(manifest?.permissions || []);
  const activePermissions = Array.isArray(record.permissions)
    ? normalizePermissions(record.permissions)
    : manifestPermissions;
  const liveLogs = host.getLogs(record.id, 60);
  const logs = liveLogs.length ? liveLogs : (record.lastLogs || []).slice(-60);

  return {
    id: record.id,
    name: record.name || manifest?.name || record.id,
    version: record.version,
    author: record.author || manifest?.author || { name: 'неизвестен', url: '' },
    description: record.description || manifest?.description || '',
    license: record.license || manifest?.license || 'UNLICENSED',
    homepage: record.homepage || manifest?.homepage || '',
    sourceCode: record.sourceCode || manifest?.source || '',
    source: record.source,
    sourceLabel: sourceLabel(record.source),
    enabled: record.enabled === true,
    autoUpdate: record.autoUpdate !== false,
    dev: record.dev === true,
    devDir: record.dev ? record.devDir || '' : '',
    cosmetic: record.manifest?.cosmetic === true || record.cosmetic === true,
    lastError: record.lastError || '',
    permissions: describePermissions(activePermissions),
    allPermissions: describeAllPermissions(activePermissions, manifestPermissions),
    hasPermissionOverrides: hasPermissionOverrides(activePermissions, manifestPermissions),
    baseline: baselinePermissions(),
    risk: highestRisk(activePermissions),
    networkHosts: record.networkHosts || manifest?.networkHosts || [],
    hasUpdateSource: Boolean(
      !record.dev &&
      (manifest?.update ||
        findCatalogItem(record.id, record.registryUrl) ||
        proposedUpdates.has(record.id)),
    ),
    updateSourceLabel: record.dev ? '' : updateSourceLabel(record, update),
    settings: (manifest?.settings || []).map((setting) => {
      if (setting.type === 'secret') {
        return {
          ...setting,
          value: '',
          hasValue: Boolean(
            record.secrets &&
            Object.hasOwn(record.secrets, setting.key) &&
            record.secrets[setting.key],
          ),
        };
      }
      return {
        ...setting,
        value: record.settings?.[setting.key],
      };
    }),
    icon: record.icon || '',
    screenshots: record.screenshots || [],
    logs,
    secretsCount: Object.keys(record.secrets || {}).length,
    history: (Array.isArray(record.history) ? record.history : []).map((item) => ({
      version: item.version,
      installedAt: item.installedAt || '',
      updatedAt: item.updatedAt || '',
    })),
    installedAt: record.installedAt || '',
    updatedAt: record.updatedAt || '',
    minAppVersion: manifest?.minAppVersion || '0.0.0',
    apiVersion: manifest?.apiVersion || 0,
    update,
    pendingUpdate: record.pendingUpdate || '',
    active: Boolean(host.getHost(record.id)?.active),
    openWindows: panelWindow.list(record.id),
    resources: resourceReport(record),
  };
}

/** Сколько плагин занимает: хранилище, файлы, команды, строки панели, таймауты. */
function resourceReport(record) {
  const entry = host.getHost(record.id);
  let storageBytes = 0;
  if (entry?.record?.storage) {
    try {
      storageBytes = Buffer.byteLength(JSON.stringify(entry.record.storage), 'utf8');
    } catch {
      storageBytes = 0;
    }
  } else {
    storageBytes = state.pluginStorageBytes(record.id, record.storage);
  }
  const filesUsage = filesBridge.getUsageSync(record.id);
  const activePermissions = Array.isArray(record.permissions)
    ? record.permissions
    : manifestOf(record)?.permissions || [];
  return {
    storageBytes,
    storageLimit: LIMITS.storageBytes,
    filesBytes: filesUsage.bytes,
    filesLimit: LIMITS.filesQuotaBytes,
    filesCount: filesUsage.files,
    filesCountLimit: LIMITS.filesMaxEntries,
    hasFilesAccess: activePermissions.includes('files'),
    commands: entry?.commands?.size || 0,
    commandsLimit: LIMITS.maxCommands,
    rows: entry?.panelRows?.size || 0,
    rowsLimit: LIMITS.maxPanelRows,
    scriptTimeoutMs: 10000,
  };
}

function permissionDiff(from, to) {
  const labels = (ids) => describePermissions(ids).map((permission) => permission.label);
  const before = new Set(Array.isArray(from) ? from : []);
  const after = new Set(Array.isArray(to) ? to : []);
  return {
    added: labels([...after].filter((id) => !before.has(id))),
    removed: labels([...before].filter((id) => !after.has(id))),
  };
}

function catalogView(plugin) {
  const record = getRecord(plugin.id);
  const release = plugin.latest;
  const update = record ? updateInfo(record, release) : null;
  const previous = plugin.releases[1] || null;

  return {
    id: plugin.id,
    name: plugin.name,
    author: plugin.author,
    description: plugin.description,
    license: plugin.license,
    categories: plugin.categories,
    homepage: plugin.homepage,
    sourceCode: plugin.source,
    icon: plugin.icon,
    screenshots: plugin.screenshots,
    version: release.version,
    minAppVersion: release.minAppVersion,
    size: release.size,
    publishedAt: release.publishedAt,
    changelog: release.changelog,
    permissions: describePermissions(release.permissions),
    networkHosts: release.networkHosts,
    releases: plugin.releases.length,
    installs: plugin.installs || 0,
    registryLabel: plugin.registryLabel || 'официальный',
    registryUrl: plugin.registryUrl || '',
    permissionChanges: previous
      ? permissionDiff(previous.permissions, release.permissions)
      : { added: [], removed: [] },
    installedPermissionChanges: record
      ? permissionDiff(record.permissions || [], release.permissions || [])
      : null,
    installedVersion: record?.version || '',
    installedEnabled: record?.enabled === true,
    installedSource: record?.source || '',
    installedDev: record?.dev === true,
    verified: plugin.verified === true,
    update,
    compatible: isCompatible({ minAppVersion: release.minAppVersion }, app.getVersion()),
  };
}

function managerState() {
  const records = allRecords();
  const installed = records.map(installedView);
  const updates = installed.filter((record) => record.update && !record.dev);

  return {
    version: app.getVersion(),
    settings: settings(),
    catalog: {
      status: catalog.status,
      updatedAt: catalog.updatedAt,
      fetchedAt: catalog.fetchedAt,
      error: catalog.error,
      warnings: Array.isArray(catalog.warnings) ? catalog.warnings : [],
      sources: Array.isArray(catalog.sources) ? catalog.sources : [],
      plugins: catalog.plugins.map(catalogView),
    },
    installed,
    updates,
    busy,
    info: managerWindow.info(),
    limits: {
      maxPlugins: LIMITS.maxPlugins,
      maxPackageBytes: LIMITS.packageBytes,
    },
    docsUrl: DOCS_URL,
    rulesUrl: PUBLISHING_URL,
  };
}

function publishSummary() {
  if (!initialized || ctx.quitting) return;
  try {
    publishSummaryNow();
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] plugins summary failed:', err.message);
  }
}

function publishSummaryNow() {
  const records = allRecords();
  const updates = records
    .map((record) => {
      const latest = resolveLatestRelease(record);
      return { record, update: updateInfo(record, latest) };
    })
    .filter((entry) => entry.update);

  const registrations = host.summaryRows();

  setPluginsState({
    managerOpen: managerWindow.isOpen(),
    installedCount: records.length,
    enabledCount: records.filter((record) => record.enabled === true).length,
    updateCount: updates.length,
    errorCount: records.filter((record) => Boolean(record.lastError)).length,
    items: records.map((record) => ({
      id: record.id,
      name: record.name || record.id,
      version: record.version,
      enabled: record.enabled === true,
      dev: record.dev === true,
      error: record.lastError || '',
      update: Boolean(updateInfo(record, resolveLatestRelease(record))),
      icon: record.icon || '',
    })),
    rows: registrations.rows,
    commands: registrations.commands,
    toolbarButtons: registrations.toolbarButtons,
    statusWidgets: registrations.statusWidgets || [],
    hasOmniboxProviders: Boolean(registrations.hasOmniboxProviders),
    docsUrl: DOCS_URL,
    rulesUrl: PUBLISHING_URL,
  });

  pushState();
  if (managerWindow.isOpen()) managerWindow.send(managerState());
  if (onChange) {
    try {
      onChange();
    } catch (err) {
      if (process.env.OCTO_DEBUG) console.warn('[octo] plugins onChange failed:', err.message);
    }
  }
}

function safePublish() {
  try {
    publishSummary();
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] plugins summary failed:', err.message);
  }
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

function computeUpdateDiff(current, inspection) {
  if (!current || !inspection?.manifest) return null;
  const prevPerms = new Set(current.manifest?.permissions || current.permissions || []);
  const nextPerms = new Set(inspection.manifest.permissions || []);
  const prevHosts = new Set(current.manifest?.networkHosts || current.networkHosts || []);
  const nextHosts = new Set(inspection.manifest.networkHosts || []);
  const hostsWidenedToAll = nextPerms.has('network') && prevHosts.size > 0 && nextHosts.size === 0;
  return {
    previousVersion: current.version || '',
    downgrade: compareVersions(inspection.manifest.version, current.version || '0.0.0') < 0,
    addedPermissions: [...nextPerms].filter((item) => !prevPerms.has(item)),
    addedHosts: [...nextHosts].filter((item) => !prevHosts.has(item)),
    hostsWidenedToAll,
  };
}

function confirmDetail(
  preview,
  { update = false, addedPermissions = [], updateDiff = null, trustDiff = null } = {},
) {
  const lines = [
    `${preview.name} ${preview.version} · ${preview.author?.name || 'неизвестный автор'}`,
    preview.description,
    '',
    `Источник: ${sourceLabel(preview.source)}`,
  ];

  if (Array.isArray(preview.trustNotice) && preview.trustNotice.length) {
    lines.push('', ...preview.trustNotice);
  }
  if (trustDiff?.publisherChanged) {
    lines.push(
      '',
      'Издатель сменился: настройки, хранилище и секреты предыдущей версии не будут переданы.',
    );
  }
  if (preview.permissions.length) {
    lines.push('', 'Разрешения:');
    for (const item of preview.permissions) {
      lines.push(`• ${item.label} (риск: ${riskLabel(item.risk)}) — ${item.description}`);
    }
  }
  if (preview.networkHosts?.length) {
    lines.push('', 'Сетевые хосты:', ...preview.networkHosts.map((item) => `• ${item}`));
  }
  if (updateDiff) {
    lines.push(
      '',
      updateDiff.downgrade
        ? `Версия ${preview.version} старше установленной ${updateDiff.previousVersion}.`
        : `Обновление с версии ${updateDiff.previousVersion} до ${preview.version}.`,
    );
  }
  if (update && preview.registryVersion) {
    lines.push('', `Обновление до версии ${preview.registryVersion}.`);
  }
  if (addedPermissions.length) {
    lines.push(
      '',
      'Новые разрешения:',
      ...describePermissions(addedPermissions).map((item) => `• ${item.label}`),
    );
  }
  if (updateDiff?.addedHosts?.length) {
    lines.push('', 'Новые сетевые хосты:', ...updateDiff.addedHosts.map((item) => `• ${item}`));
  }
  if (updateDiff?.hostsWidenedToAll) {
    lines.push(
      '',
      'Ограничение сетевых хостов снято: плагин сможет обращаться к любым публичным https-сайтам.',
    );
  }
  lines.push('', 'Разрешения можно в любой момент включить или отключить в карточке плагина.');

  return lines.filter((line) => line !== undefined && line !== null).join('\n');
}

function confirmRich(
  preview,
  { update = false, addedPermissions = [], updateDiff = null, trustDiff = null } = {},
) {
  const badges = [{ label: 'Источник', value: sourceLabel(preview.source), tone: 'neutral' }];
  if (preview.signature === 'verified') {
    badges.push({ label: 'Подпись', value: 'проверена', tone: 'good' });
  }

  const notices = [];
  if (Array.isArray(preview.trustNotice) && preview.trustNotice.length) {
    notices.push(...preview.trustNotice);
  }
  if (trustDiff?.publisherChanged) {
    notices.push(
      'Издатель сменился: настройки, хранилище и секреты предыдущей версии не будут переданы.',
    );
  }
  if (updateDiff) {
    notices.push(
      updateDiff.downgrade
        ? `Версия ${preview.version} старше установленной ${updateDiff.previousVersion}.`
        : `Обновление с версии ${updateDiff.previousVersion} до ${preview.version}.`,
    );
  }
  if (updateDiff?.hostsWidenedToAll) {
    notices.push(
      'Ограничение сетевых хостов снято: плагин сможет обращаться к любым публичным https-сайтам.',
    );
  }
  if (update && preview.registryVersion) {
    notices.push(`Обновление до версии ${preview.registryVersion}.`);
  }
  notices.push('Разрешения можно в любой момент включить или отключить в карточке плагина.');

  const sections = [];
  const addedList = updateDiff?.addedPermissions?.length
    ? updateDiff.addedPermissions
    : addedPermissions;
  if (addedList.length) {
    const known = describePermissions(addedList).map((item) => item.label);
    sections.push({
      title: 'Новые разрешения',
      items: known.length ? known : addedList,
    });
  }
  if (updateDiff?.addedHosts?.length) {
    sections.push({ title: 'Новые сетевые хосты', items: updateDiff.addedHosts });
  }

  return {
    summary: {
      title: preview.name,
      version: preview.version,
      subtitle: preview.author?.name || 'неизвестный автор',
      description: preview.description || '',
      icon: preview.icon || '',
    },
    badges,
    permissionsTitle: 'Разрешения',
    permissions: preview.permissions.map((item) => ({
      label: item.label,
      risk: item.risk,
      riskLabel: riskLabel(item.risk),
      description: item.description,
    })),
    hostsTitle: 'Сетевые хосты',
    hosts: preview.networkHosts || [],
    filesTitle: 'Код плагина',
    files: preview.sourceFiles || [],
    sections,
    notices,
  };
}

async function confirmInstall(preview, options = {}) {
  const isWarning = Boolean(preview?.needsTrustWarning || options?.trustDiff?.publisherChanged);
  const { response } = await showMessage({
    type: isWarning ? 'warning' : 'question',
    title: options.update ? 'Обновление плагина' : 'Установка плагина',
    message: options.update
      ? `Обновить «${preview.name}» до ${preview.version}?`
      : `Установить «${preview.name}» ${preview.version}?`,
    detail: confirmDetail(preview, options),
    rich: confirmRich(preview, options),
    buttons: [options.update ? 'Обновить' : 'Установить', 'Отмена'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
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

async function loadRecord(record, { silent = false } = {}) {
  if (!record || record.enabled !== true) return false;

  const integrity = installer.verifyInstalled(record);
  if (!integrity.ok) {
    record.lastError = integrity.error;
    if (!record.dev) state.patch(record.id, { lastError: integrity.error });
    if (!silent) toast(`${record.name}: ${integrity.error}`);
    return false;
  }

  const loaded = await host.load(record);
  if (!loaded) {
    record.lastError = record.lastError || 'Не удалось запустить плагин';
    if (!record.dev) state.patch(record.id, { lastError: record.lastError });
  } else {
    const running = host.getHost(record.id);
    if (running && !running.error) {
      record.lastError = '';
      if (!record.dev) state.patch(record.id, { lastError: '' });
    }
  }
  return loaded;
}

function applyInspection(inspection) {
  // host.load() всё равно откажет, но установка не должна оставлять в списке
  // заведомо неработающий плагин с зелёной галочкой.
  if (!isCompatible(inspection.manifest, app.getVersion())) {
    return {
      ok: false,
      error: `Нужен TikTok Octo ${inspection.manifest.minAppVersion} или новее`,
    };
  }

  const current = getRecord(inspection.manifest.id);

  if (
    current &&
    current.version === inspection.manifest.version &&
    current.sha256 === inspection.sha256
  ) {
    return { ok: false, error: 'Эта версия уже установлена', unchanged: true };
  }

  return { ok: true, current };
}

async function installInspection(inspection, options = {}) {
  if (!inspection?.ok) return { ok: false, error: inspection?.error || 'Пакет не проверен' };
  const managedBusy = options.managedBusy === true;
  if (busy && !managedBusy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  if (!managedBusy) {
    busy = { scope: options.update ? 'update' : 'install', id: inspection.manifest.id };
    publishSummary();
  }

  try {
    const applied = applyInspection(inspection);
    if (!applied.ok) {
      if (options.auto) return applied;
      await showError(
        applied.error,
        applied.unchanged ? 'Уже установлено' : 'Плагин не установлен',
      );
      return applied;
    }

    const current = applied.current;
    const preview = installer.preview(inspection, {
      source: options.source || 'file',
      entry: options.entry || null,
    });
    const updateDiff = computeUpdateDiff(current, inspection);
    const trustDiff = current && !current.dev ? compareUpdate(current, inspection) : null;

    if (!options.auto) {
      const confirmed = await confirmInstall(preview, {
        update: Boolean(current),
        addedPermissions: options.addedPermissions || [],
        updateDiff,
        trustDiff,
      });
      if (!confirmed) return { ok: false, cancelled: true };
    }

    if (current && host.getHost(current.id)) await host.unload(current.id);

    const keepData = trustDiff ? trustDiff.keepData : true;
    const result = installer.install(inspection, {
      source: options.source || 'file',
      registryUrl: options.registryUrl || '',
      entry: options.entry || null,
      keepData,
    });

    if (!result.ok) {
      if (current) await loadRecord(current, { silent: true });
      if (!options.auto) await showError(result.error);
      return result;
    }

    if (result.ok && current?.dev) {
      devRecords = devRecords.filter((record) => record.id !== current.id);
    }
    // Настройки, права и данные dev-версии не теряются при переходе на пакет.
    if (result.ok && current?.dev) {
      if (current.settings && Object.keys(current.settings).length) {
        result.record.settings = applySettings(result.record.manifest, current.settings);
      }
      if (current.storage && Object.keys(current.storage).length) {
        state.writePluginStorage(result.record.id, current.storage);
        result.record.storage = {};
      }
      if (current.permissionOverrides && Object.keys(current.permissionOverrides).length) {
        result.record.permissionOverrides = { ...current.permissionOverrides };
        result.record.permissions = resolvePermissions(
          result.record.manifest.permissions,
          current.permissionOverrides,
        );
      }
      state.patch(result.record.id, {
        settings: result.record.settings,
        storage: {},
        permissionOverrides: result.record.permissionOverrides,
        permissions: result.record.permissions,
      });
    }

    if (options.enable === false && result.record.enabled !== false) {
      result.record.enabled = false;
      state.patch(result.record.id, { enabled: false });
    }

    if (result.record.enabled) await loadRecord(result.record, { silent: options.auto });

    if (!options.auto) {
      toast(`Плагин «${result.record.name}» установлен`);
    }
    return { ok: true, record: result.record };
  } finally {
    if (!managedBusy) {
      busy = null;
      publishSummary();
    }
  }
}

async function installFromPath(file, { silent = false } = {}) {
  if (busy) {
    if (!silent) toast('Дождитесь окончания текущей операции');
    return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  }
  const target = typeof file === 'string' ? file.trim() : '';
  if (!target) return { ok: false, error: 'Не указан путь к файлу' };
  const ext = path.extname(target).toLowerCase();
  if (!PACKAGE_EXTENSIONS.includes(ext)) {
    const msg = 'Поддерживаются только файлы .octoplugin и .zip';
    if (!silent) await showError(msg);
    return { ok: false, error: msg };
  }

  let buffer;
  try {
    const stat = fs.statSync(target);
    if (stat.size > LIMITS.packageBytes) {
      const msg = `Пакет больше ${Math.round(LIMITS.packageBytes / 1024 / 1024)} МБ`;
      if (!silent) await showError(msg);
      return { ok: false, error: msg };
    }
    buffer = fs.readFileSync(target);
  } catch (err) {
    const msg = `Не удалось прочитать файл: ${err.message}`;
    if (!silent) await showError(msg);
    return { ok: false, error: msg };
  }

  const inspection = installer.inspectPackage(buffer, {});
  if (!inspection.ok) {
    if (!silent) await showError(inspection.error);
    return { ok: false, error: inspection.error };
  }

  try {
    return await installInspection(inspection, { source: 'file' });
  } catch (err) {
    if (!silent) await showError(`Не удалось установить плагин: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

async function installFromFile() {
  if (busy) {
    toast('Дождитесь окончания текущей операции');
    return { ok: false };
  }

  let picked;
  try {
    picked = await showOpenDialog(parentWindow(), {
      title: 'Установить плагин из файла',
      properties: ['openFile'],
      filters: [
        { name: 'Плагины TikTok Octo', extensions: ['octoplugin', 'zip'] },
        { name: 'Все файлы', extensions: ['*'] },
      ],
    });
  } catch (err) {
    await showError(`Не удалось открыть диалог: ${err.message}`);
    return { ok: false };
  }
  const { canceled, filePaths } = picked;
  if (canceled || !filePaths?.length) return { ok: false, cancelled: true };
  return installFromPath(filePaths[0]);
}

async function installFromUrl(rawUrl) {
  if (busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  const input = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!input) return { ok: false, error: 'Укажите ссылку на плагин или GitHub (owner/repo)' };

  logger.info('plugins', 'installFromUrl', { url: logger.sanitizeUrl(input) });
  busy = { scope: 'install', id: input };
  publishSummary();
  try {
    const resolved = await updater.resolveInstallUrl(input, {
      allowLocal: process.env.OCTO_E2E === '1',
    });
    const downloaded = await installer.downloadPackage({
      download: resolved.download,
      sha256: resolved.sha256 || '',
    });
    const inspection = installer.inspectPackage(downloaded.buffer, {});
    if (!inspection.ok) {
      await showError(inspection.error);
      return { ok: false, error: inspection.error };
    }
    return await installInspection(inspection, {
      source: 'url',
      managedBusy: true,
    });
  } catch (err) {
    await showError(err.message);
    return { ok: false, error: err.message };
  } finally {
    busy = null;
    publishSummary();
  }
}

async function installFromRegistry(id) {
  if (busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  busy = { scope: 'install', id };
  publishSummary();
  try {
    let item = findCatalogItem(id);
    if (!item) {
      await refreshCatalog({ silent: true });
      item = findCatalogItem(id);
    }
    if (!item) {
      await showError('Плагин не найден в каталоге');
      return { ok: false };
    }

    const release = item.latest;
    const existing = getRecord(id);
    if (existing && !existing.dev && compareVersions(release.version, existing.version) > 0) {
      return await performUpdate(existing, release, { auto: false, managedBusy: true });
    }

    if (!isCompatible({ minAppVersion: release.minAppVersion }, app.getVersion())) {
      await showError(`Нужен TikTok Octo ${release.minAppVersion} или новее`);
      return { ok: false };
    }

    logger.info('plugins', 'installFromRegistry', {
      id,
      version: release.version,
      url: logger.sanitizeUrl(release.download),
    });
    const downloaded = await installer.downloadPackage(release);
    const inspection = installer.inspectPackage(downloaded.buffer, {
      registryEntry: release,
      expectedId: id,
    });
    if (!inspection.ok) {
      await showError(inspection.error);
      return { ok: false };
    }
    return await installInspection(inspection, {
      source: 'registry',
      registryUrl: item.registryUrl || settings().registryUrl,
      entry: release,
      managedBusy: true,
    });
  } catch (err) {
    await showError(err.message);
    return { ok: false, error: err.message };
  } finally {
    busy = null;
    publishSummary();
  }
}

async function performUpdate(
  record,
  release,
  { auto = false, interactiveOnExpansion = false, managedBusy = false } = {},
) {
  if (!record || !release) return { ok: false, error: 'Нет данных об обновлении' };
  if (busy && !managedBusy) return { ok: false, error: 'Другая операция уже идёт' };
  if (!isCompatible({ minAppVersion: release.minAppVersion }, app.getVersion())) {
    return { ok: false, error: `Нужен TikTok Octo ${release.minAppVersion} или новее` };
  }

  const currentRecord = getRecord(record.id) || record;
  const manifest = manifestOf(currentRecord);
  const sourceType = release.sourceType || 'registry';
  if (auto && !interactiveOnExpansion && sourceType === 'sdk') {
    if (currentRecord.pendingUpdate !== release.version) {
      currentRecord.pendingUpdate = release.version;
      if (!currentRecord.dev) state.patch(currentRecord.id, { pendingUpdate: release.version });
      publishSummary();
    }
    return {
      ok: false,
      pending: true,
      error: 'Обновление предложено плагином и ждёт подтверждения',
    };
  }

  const currentPerms = manifest?.permissions || currentRecord.permissions || [];
  const nextPerms = Array.isArray(release.permissions) ? release.permissions : [];
  const added = nextPerms.filter((permission) => !currentPerms.includes(permission));
  const prevHosts = currentRecord.networkHosts || manifest?.networkHosts || [];
  const nextHosts = Array.isArray(release.networkHosts) ? release.networkHosts : [];
  const hostsWidenedToAll =
    nextPerms.includes('network') && prevHosts.length > 0 && nextHosts.length === 0;
  const changedHosts =
    hostsWidenedToAll || (nextHosts.length > 0 ? !sameList(nextHosts, prevHosts) : false);
  if (auto && !interactiveOnExpansion && (added.length || changedHosts)) {
    currentRecord.pendingUpdate = release.version;
    if (!currentRecord.dev) state.patch(currentRecord.id, { pendingUpdate: release.version });
    publishSummary();
    return {
      ok: false,
      pending: true,
      error: 'Обновление меняет разрешения и ждёт подтверждения',
    };
  }

  if (!managedBusy) {
    busy = { scope: 'update', id: currentRecord.id };
    publishSummary();
  }
  try {
    const downloaded = await installer.downloadPackage(release);
    const freshRecord = getRecord(currentRecord.id);
    if (!freshRecord) return { ok: false, error: 'Плагин был удалён во время обновления' };
    const registryEntry =
      sourceType === 'registry'
        ? release
        : release.sha256
          ? {
              pluginId: freshRecord.id,
              version: release.version,
              sha256: release.sha256,
              size: 0,
            }
          : null;
    const inspection = installer.inspectPackage(downloaded.buffer, {
      registryEntry,
      expectedId: freshRecord.id,
    });
    if (!inspection.ok) {
      if (!auto || interactiveOnExpansion) {
        await showError(inspection.error, 'Обновление не установлено');
      }
      return { ok: false, error: inspection.error };
    }

    const applied = applyInspection(inspection);
    if (!applied.ok) {
      if (!auto || interactiveOnExpansion) {
        await showError(
          applied.error,
          applied.unchanged ? 'Уже установлено' : 'Обновление не установлено',
        );
      }
      return applied;
    }

    const installSource =
      sourceType === 'registry'
        ? 'registry'
        : freshRecord.source === 'url'
          ? 'url'
          : freshRecord.source || 'file';
    const preview = installer.preview(inspection, { source: installSource, entry: release });
    const updateDiff = computeUpdateDiff(freshRecord, inspection);
    const trustDiff = compareUpdate(freshRecord, inspection);
    const effectiveAdded = updateDiff?.addedPermissions?.length
      ? updateDiff.addedPermissions
      : added;
    const effectiveHostsChanged = Boolean(
      updateDiff?.addedHosts?.length || updateDiff?.hostsWidenedToAll || changedHosts,
    );
    const needsManualApproval = Boolean(
      effectiveAdded.length ||
      effectiveHostsChanged ||
      updateDiff?.downgrade ||
      trustDiff?.publisherChanged ||
      sourceType === 'sdk',
    );

    if (auto && !interactiveOnExpansion && needsManualApproval) {
      freshRecord.pendingUpdate = release.version;
      if (!freshRecord.dev) state.patch(freshRecord.id, { pendingUpdate: release.version });
      publishSummary();
      return {
        ok: false,
        pending: true,
        error: 'Обновление меняет разрешения и ждёт подтверждения',
      };
    }

    if (!auto || (interactiveOnExpansion && needsManualApproval)) {
      const confirmed = await confirmInstall(preview, {
        update: true,
        addedPermissions: effectiveAdded,
        updateDiff,
        trustDiff,
      });
      if (!confirmed) return { ok: false, cancelled: true };
    }

    const wasEnabled = freshRecord.enabled === true;
    if (host.getHost(freshRecord.id)) await host.unload(freshRecord.id);

    const result = installer.install(inspection, {
      source: installSource,
      registryUrl:
        installSource === 'registry'
          ? freshRecord.registryUrl ||
            findCatalogItem(freshRecord.id, freshRecord.registryUrl)?.registryUrl ||
            settings().registryUrl
          : '',
      entry: release,
      keepData: trustDiff ? trustDiff.keepData : true,
    });

    if (!result.ok) {
      if (wasEnabled) await loadRecord(freshRecord, { silent: true });
      if (!auto || interactiveOnExpansion) {
        await showError(result.error, 'Обновление не установлено');
      }
      return result;
    }

    externalUpdates.delete(freshRecord.id);
    proposedUpdates.delete(freshRecord.id);

    if (result.record.enabled) await loadRecord(result.record, { silent: auto });
    if (!auto) {
      toast(`«${result.record.name}» обновлён до ${result.record.version}`);
    } else {
      toast(`Плагин «${result.record.name}» обновлён до ${result.record.version}`);
    }
    return { ok: true, record: result.record };
  } catch (err) {
    if (!auto || interactiveOnExpansion) await showError(err.message, 'Обновление не установлено');
    return { ok: false, error: err.message };
  } finally {
    if (!managedBusy) {
      busy = null;
      publishSummary();
    }
  }
}

async function checkExternalUpdates(records) {
  const queue = records.filter((record) => !record.dev && manifestOf(record)?.update);
  if (!queue.length) return;
  const allowLocal = process.env.OCTO_E2E === '1';
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const record = queue[cursor];
      cursor += 1;
      const manifest = manifestOf(record);
      const release = await updater.checkRecordUpdate({ ...record, manifest }, { allowLocal });
      if (release) externalUpdates.set(record.id, release);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
}

async function checkForUpdates({ auto = false, silent = false, forceE2e = false } = {}) {
  if (busy) return [];
  if (updateCheckInFlight) return updateCheckInFlight;
  const current = settings();
  if (auto && (!current.autoUpdate || current.updateIntervalHours === 0)) return [];
  if (process.env.OCTO_E2E === '1' && auto && !forceE2e) return [];

  updateCheckInFlight = (async () => {
    const records = state.list();
    const [result] = await Promise.all([
      registry.load({ force: true, settings: current }),
      checkExternalUpdates(records),
    ]);
    catalog = result;
    publishSummary();

    const updates = [];
    for (const record of state.list()) {
      if (record.dev || !['registry', 'file', 'url'].includes(record.source)) continue;
      const latest = resolveLatestRelease(record);
      const update = updateInfo(record, latest);
      if (!update) continue;
      updates.push({ record, update });
    }

    if (auto) {
      for (const entry of updates) {
        const record = getRecord(entry.record.id);
        if (!record || record.autoUpdate === false) continue;
        // Уже ждёт подтверждения — не тратим трафик на повторное скачивание.
        if (record.pendingUpdate === entry.update.version) continue;
        if (entry.update.incompatible || entry.update.blocked) {
          if (record.pendingUpdate) {
            record.pendingUpdate = '';
            state.patch(record.id, { pendingUpdate: '' });
          }
          continue;
        }
        if (entry.update.requiresApproval) {
          if (record.pendingUpdate !== entry.update.version) {
            record.pendingUpdate = entry.update.version;
            state.patch(record.id, { pendingUpdate: entry.update.version });
            toast(`«${record.name}»: обновление ждёт подтверждения`);
          }
          continue;
        }
        await performUpdate(record, entry.update.release, { auto: true });
      }
    }

    if (!silent) {
      if (!result.ok && !result.plugins.length && !updates.length) {
        toast('Не удалось проверить обновления');
      } else if (updates.length === 0) {
        toast('Обновлений нет');
      } else {
        toast(`Доступно обновлений: ${updates.length}`);
      }
    }

    publishSummary();
    return updates;
  })().finally(() => {
    updateCheckInFlight = null;
  });
  return updateCheckInFlight;
}

async function checkSinglePluginUpdate(id, { silent = false } = {}) {
  const record = getRecord(id);
  if (!record || record.dev) return { ok: false, error: 'Плагин не найден' };
  const manifest = manifestOf(record);
  const allowLocal = process.env.OCTO_E2E === '1';

  if (manifest?.update) {
    const ext = await updater.checkRecordUpdate({ ...record, manifest }, { allowLocal });
    if (ext) externalUpdates.set(record.id, ext);
  }
  await refreshCatalog({ silent: true, force: true }).catch(() => {});

  const latest = resolveLatestRelease(record);
  const update = updateInfo(record, latest);
  publishSummary();

  if (!silent) {
    if (update) toast(`«${record.name}»: доступна v${update.version}`);
    else toast(`«${record.name}»: установлена последняя версия`);
  }
  return {
    ok: true,
    update: update
      ? {
          version: update.version,
          changelog: update.changelog,
          releaseUrl: update.releaseUrl,
          sourceType: update.sourceType,
          compatible: update.compatible,
          requiresApproval: update.requiresApproval,
        }
      : null,
  };
}

function getPluginUpdateInfo(id) {
  const record = getRecord(id);
  if (!record) return null;
  const manifest = manifestOf(record);
  const latest = resolveLatestRelease(record);
  const update = updateInfo(record, latest);
  return {
    version: record.version,
    currentVersion: record.version,
    hasSource: Boolean(
      !record.dev &&
      (manifest?.update ||
        (record.source === 'registry' && findCatalogItem(record.id, record.registryUrl)) ||
        proposedUpdates.has(record.id)),
    ),
    source: updateSourceLabel(record, update),
    sourceType: updateSourceLabel(record, update),
    autoUpdate: record.autoUpdate !== false,
    pendingUpdate: update?.version || '',
    update: update
      ? {
          version: update.version,
          changelog: update.changelog,
          releaseUrl: update.releaseUrl,
          sourceType: update.sourceType,
          compatible: update.compatible,
          pendingApproval: Boolean(update.requiresApproval),
        }
      : null,
  };
}

function proposePluginUpdate(id, spec) {
  const record = getRecord(id);
  if (!record || record.dev) return { ok: false, error: 'Для dev-плагина обновления отключены' };
  const version =
    typeof spec?.version === 'string' ? spec.version.trim().replace(/^v(?=\d)/i, '') : '';
  if (!isSemver(version)) return { ok: false, error: 'Некорректная SemVer-версия' };
  if (compareVersions(version, record.version) <= 0) {
    return { ok: true, result: { accepted: false, reason: 'already-up-to-date' } };
  }
  const rawDownload =
    typeof spec?.downloadUrl === 'string'
      ? spec.downloadUrl
      : typeof spec?.url === 'string'
        ? spec.url
        : '';
  const downloadUrl = rawDownload.trim();
  if (!updater.isAllowedUpdateUrl(downloadUrl, { allowLocal: process.env.OCTO_E2E === '1' })) {
    return { ok: false, error: 'Разрешён только публичный https-адрес пакета' };
  }
  const sha256 =
    typeof spec?.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(spec.sha256.trim())
      ? spec.sha256.trim().toLowerCase()
      : '';
  const release = {
    pluginId: record.id,
    version,
    minAppVersion:
      typeof spec?.minAppVersion === 'string' && isSemver(spec.minAppVersion.trim())
        ? spec.minAppVersion.trim()
        : '0.0.0',
    download: downloadUrl,
    sha256,
    size: 0,
    publishedAt: new Date().toISOString(),
    changelog: typeof spec?.changelog === 'string' ? spec.changelog.trim().slice(0, 4000) : '',
    releaseUrl:
      typeof spec?.releaseUrl === 'string' && /^https:\/\//i.test(spec.releaseUrl)
        ? spec.releaseUrl
        : '',
    permissions: [],
    networkHosts: [],
    sourceType: 'sdk',
  };

  const prev = proposedUpdates.get(record.id);
  proposedUpdates.set(record.id, release);
  if (!prev || prev.version !== version) {
    toast(`«${record.name}»: доступно обновление до v${version}`);
  }
  publishSummary();
  return { ok: true, result: { accepted: true, version } };
}

function clearUpdateTimers() {
  if (startupUpdateTimer) {
    clearTimeout(startupUpdateTimer);
    startupUpdateTimer = null;
  }
  if (updateTimer) {
    clearInterval(updateTimer);
    updateTimer = null;
  }
}

function scheduleUpdates() {
  if (updateTimer) {
    clearInterval(updateTimer);
    updateTimer = null;
  }
  if (!initialized || safeMode || process.env.OCTO_E2E === '1') return;
  const current = settings();
  if (!current.autoUpdate || !current.updateIntervalHours) return;
  const intervalMs = Math.max(1, Number(current.updateIntervalHours)) * 3600_000;
  updateTimer = setInterval(() => {
    checkForUpdates({ auto: true, silent: true }).catch((err) => {
      logger.warn('plugins', 'scheduled update check failed', { error: err?.message });
    });
  }, intervalMs);
  if (typeof updateTimer.unref === 'function') updateTimer.unref();
}

async function refreshCatalog({ silent = false, force = true } = {}) {
  if (catalogInFlight) return catalogInFlight;

  catalogInFlight = (async () => {
    catalog = { ...catalog, status: 'loading', error: '' };
    if (managerWindow.isOpen()) managerWindow.send(managerState());

    try {
      const result = await registry.load({ force, settings: settings() });
      catalog = {
        status: result.status,
        updatedAt: result.updatedAt,
        fetchedAt: result.fetchedAt,
        error: result.error,
        warnings: Array.isArray(result.warnings) ? result.warnings : [],
        sources: Array.isArray(result.sources) ? result.sources : [],
        plugins: result.plugins,
      };
      logger.info('plugins', 'catalog refreshed', {
        status: result.status,
        count: Array.isArray(result.plugins) ? result.plugins.length : 0,
        error: result.error || '',
      });
      if (!silent) {
        if (result.status === 'empty') toast('Библиотека плагинов пока пуста');
        else if (result.ok) toast('Библиотека плагинов обновлена');
        else toast('Библиотека плагинов недоступна');
      }
      return catalog;
    } finally {
      catalogInFlight = null;
      publishSummary();
    }
  })();

  return catalogInFlight;
}

async function waitForInitialFeedReady() {
  if (process.env.OCTO_E2E === '1') return;
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const url = wc.getURL();
  const awaitingInitialNav = !url || url === 'about:blank';
  if (!wc.isLoading() && !awaitingInitialNav) return;
  // Даём главной ленте дойти до dom-ready без конкуренции за CPU/IPC с хостами плагинов,
  // даже если createView() ещё заканчивает prepareSession перед loadURL(), но не дольше 1500 мс.
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!wc.isDestroyed()) wc.removeListener('dom-ready', finish);
      resolve();
    };
    const timer = setTimeout(finish, 1500);
    if (typeof timer.unref === 'function') timer.unref();
    wc.once('dom-ready', finish);
  });
}

async function loadInstalled() {
  const records = state.list();
  if (records.some((r) => r && r.enabled === true && !r.dev && r.source !== 'dev')) {
    await waitForInitialFeedReady();
  }
  let launched = 0;
  for (const record of records) {
    try {
      if (record.dev || record.source === 'dev') {
        state.remove(record.id);
        continue;
      }
      if (
        record.tampered === true ||
        record.lastError === 'Плагин заблокирован проверкой безопасности' ||
        record.lastError === 'Проверка безопасности запретила запуск этого плагина' ||
        /изменён после установки/.test(String(record.lastError || ''))
      ) {
        record.tampered = false;
        record.lastError = '';
        state.patch(record.id, { tampered: false, lastError: '' });
      }
      const integrity = installer.verifyInstalled(record);
      if (!integrity.ok) {
        record.lastError = integrity.error;
        record.enabled = false;
        state.set(record);
        continue;
      }
      const manifest = installer.manifestFor(record);
      if (!manifest) {
        record.lastError = 'Манифест плагина не читается';
        record.enabled = false;
        state.set(record);
        continue;
      }
      record.manifest = manifest;
      if (!Array.isArray(record.permissions)) {
        record.permissions = resolvePermissions(manifest.permissions, record.permissionOverrides);
      } else {
        record.permissions = normalizePermissions(record.permissions);
      }
      if (!isCompatible(manifest, app.getVersion())) {
        record.lastError = `Нужен TikTok Octo ${manifest.minAppVersion} или новее`;
        state.set(record);
        continue;
      }
      if (record.enabled === true) {
        if (launched > 0 && process.env.OCTO_E2E !== '1') {
          await new Promise((resolve) => {
            const t = setTimeout(resolve, 50);
            if (typeof t.unref === 'function') t.unref();
          });
        }
        await loadRecord(record, { silent: true });
        launched += 1;
      }
    } catch (err) {
      logger.error('plugins', 'loadInstalled record failed', {
        id: record?.id,
        err: err?.message,
      });
    }
  }
}

function closeDevWatchers() {
  for (const watcher of devWatchers.values()) {
    try {
      watcher.close();
    } catch {
      /* наблюдатель уже закрыт */
    }
  }
  devWatchers.clear();
}

function tryLoadDevPluginDir(full, previousById, seenIds, loadTasks = null) {
  if (!fs.existsSync(path.join(full, 'plugin.json'))) return false;
  const inspection = installer.inspectDirectory(full, { allowDevHosts: true });
  if (!inspection.ok) {
    console.warn(`[octo] dev plugin ${path.basename(full)}: ${inspection.error}`);
    return false;
  }
  const id = inspection.manifest.id;
  if (seenIds.has(id)) return false;
  seenIds.add(id);

  const existing = state.get(id);
  if (existing) {
    // Запись могла остаться от ранней версии, которая сохраняла dev-плагины.
    if (existing.source === 'dev' || existing.dev === true) state.remove(id);
    else {
      console.warn(`[octo] dev plugin ${path.basename(full)}: id уже установлен, пропускаю`);
      return false;
    }
  }

  const previous = previousById.get(id) || null;
  const record = installer.installRecord(inspection, {
    source: 'dev',
    registryUrl: '',
    previous,
  });
  record.dev = true;
  record.devDir = full;
  record.autoUpdate = false;
  record.enabled = previous ? previous.enabled !== false : true;
  record.lastError = '';
  devRecords.push(record);
  if (record.enabled) {
    const task = loadRecord(record, { silent: true }).catch(() => {});
    if (Array.isArray(loadTasks)) loadTasks.push(task);
  }
  return true;
}

function loadDevPlugins(previousById = new Map()) {
  const dirs = [];
  const seenDirs = new Set();
  const addDir = (raw) => {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) return;
    const resolved = path.resolve(trimmed);
    if (seenDirs.has(resolved)) return;
    seenDirs.add(resolved);
    dirs.push(resolved);
  };

  addDir(process.env.OCTO_PLUGIN_DEV_DIR);
  for (const dir of settings().devDirs || []) {
    addDir(dir);
  }
  if (!dirs.length) return Promise.resolve();

  const seenIds = new Set();
  const loadTasks = [];
  for (const dir of dirs) {
    if (fs.existsSync(path.join(dir, 'plugin.json'))) {
      tryLoadDevPluginDir(dir, previousById, seenIds, loadTasks);
      watchDevPlugins(dir);
      continue;
    }

    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      console.warn('[octo] dev plugins:', err.message);
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      tryLoadDevPluginDir(path.join(dir, entry.name), previousById, seenIds, loadTasks);
    }
    watchDevPlugins(dir);
  }
  return Promise.all(loadTasks);
}

function shouldIgnoreDevWatchPath(filename) {
  if (!filename) return false;
  const norm = String(filename).replace(/\\/g, '/');
  if (!norm) return false;
  if (
    /(?:^|\/)(?:\.git|node_modules|dist|\.DS_Store)(?:\/|$)/i.test(norm) ||
    /\.(?:octoplugin|swp|swo|tmp|bak)$/i.test(norm) ||
    norm.endsWith('~')
  ) {
    return true;
  }
  return false;
}

function collectWatchSubdirs(rootDir, depth = 0, out = []) {
  if (depth > 3 || out.length >= 64) return out;
  out.push(rootDir);
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    collectWatchSubdirs(path.join(rootDir, entry.name), depth + 1, out);
  }
  return out;
}

function findDevRecordByChangedPath(baseDir, filename) {
  if (!filename) return null;
  const abs = path.resolve(baseDir, String(filename));
  return (
    devRecords.find(
      (rec) => rec.devDir && (abs === rec.devDir || abs.startsWith(rec.devDir + path.sep)),
    ) || null
  );
}

async function reloadSingleDevPlugin(id) {
  if (devReloadInFlight) {
    devReloadQueued = true;
    return devReloadInFlight;
  }
  const idx = devRecords.findIndex((r) => r.id === id);
  const existing = idx >= 0 ? devRecords[idx] : null;
  if (!existing || !existing.devDir || !fs.existsSync(path.join(existing.devDir, 'plugin.json'))) {
    return reloadDevPlugins();
  }
  devReloadInFlight = (async () => {
    try {
      await host.unload(existing.id);
      const inspection = installer.inspectDirectory(existing.devDir, { allowDevHosts: true });
      if (!inspection.ok || inspection.manifest.id !== existing.id) {
        devReloadQueued = true;
        return;
      }
      const next = installer.installRecord(inspection, {
        source: 'dev',
        registryUrl: '',
        previous: existing,
      });
      next.dev = true;
      next.devDir = existing.devDir;
      next.autoUpdate = false;
      next.enabled = existing.enabled !== false;
      next.lastError = '';
      const currentIdx = devRecords.findIndex((r) => r.id === existing.id);
      if (currentIdx < 0) return;
      devRecords[currentIdx] = next;
      if (next.enabled) await loadRecord(next, { silent: true });
      logger.info('plugins', 'dev hot-reload', { id: next.id });
      publishSummary();
    } finally {
      devReloadInFlight = null;
      if (devReloadQueued) {
        devReloadQueued = false;
        reloadDevPlugins().catch(() => {});
      }
    }
  })();
  return devReloadInFlight;
}

/** Изменения в папке разработки перезагружают dev-плагины автоматически. */
function watchDevPlugins(dir) {
  if (devWatchers.has(dir)) return;
  let pendingTargetId = null;
  let sawMultiple = false;

  const onWatchEvent = (watchedDir, _eventType, filename) => {
    if (shouldIgnoreDevWatchPath(filename)) return;
    const hit =
      findDevRecordByChangedPath(watchedDir, filename || '') ||
      findDevRecordByChangedPath(watchedDir, '.');
    if (hit) {
      if (pendingTargetId && pendingTargetId !== hit.id) sawMultiple = true;
      else pendingTargetId = hit.id;
    } else {
      sawMultiple = true;
    }
    const prevTimer = devWatchTimers.get(dir);
    if (prevTimer) clearTimeout(prevTimer);
    const timer = setTimeout(() => {
      devWatchTimers.delete(dir);
      const targetId = !sawMultiple ? pendingTargetId : null;
      pendingTargetId = null;
      sawMultiple = false;
      const task = targetId ? reloadSingleDevPlugin(targetId) : reloadDevPlugins();
      task.catch((err) => {
        if (process.env.OCTO_DEBUG) console.warn('[octo] dev reload failed:', err.message);
      });
    }, 350);
    if (typeof timer.unref === 'function') timer.unref();
    devWatchTimers.set(dir, timer);
  };

  try {
    let recursiveOk = false;
    try {
      const watcher = fs.watch(dir, { recursive: true }, (ev, name) => onWatchEvent(dir, ev, name));
      watcher.on('error', (err) => {
        if (process.env.OCTO_DEBUG) console.warn('[octo] dev watch:', err.message);
      });
      devWatchers.set(dir, watcher);
      recursiveOk = true;
    } catch {
      recursiveOk = false;
    }
    if (!recursiveOk) {
      for (const sub of collectWatchSubdirs(dir)) {
        if (devWatchers.has(sub)) continue;
        const watcher = fs.watch(sub, (ev, name) => onWatchEvent(sub, ev, name));
        watcher.on('error', (err) => {
          if (process.env.OCTO_DEBUG) console.warn('[octo] dev watch:', err.message);
        });
        devWatchers.set(sub, watcher);
      }
    }
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] dev watch failed:', err.message);
  }
}

async function reloadDevPlugins() {
  if (devReloadInFlight) {
    devReloadQueued = true;
    return devReloadInFlight;
  }
  devReloadInFlight = (async () => {
    try {
      do {
        devReloadQueued = false;
        const previousById = new Map(devRecords.map((record) => [record.id, record]));
        await Promise.all(devRecords.map((record) => host.unload(record.id)));
        devRecords = [];
        closeDevWatchers();
        await loadDevPlugins(previousById);
      } while (devReloadQueued);
      publishSummary();
      toast('Плагины разработки перезагружены');
    } finally {
      devReloadInFlight = null;
    }
  })();
  return devReloadInFlight;
}

async function setEnabled(id, enabled) {
  return runPluginOp(id, async () => {
    const record = getRecord(id);
    if (!record) return { ok: false, error: 'Плагин не найден' };
    logger.info('plugins', enabled ? 'enabling plugin' : 'disabling plugin', { id });
    const preview = previewTimers.get(id);
    if (preview) {
      clearTimeout(preview);
      previewTimers.delete(id);
    }

    if (enabled) {
      if (!manifestOf(record)) return { ok: false, error: 'Манифест не читается' };
      record.enabled = true;
      record.crashCount = 0;
      record.lastCrashAt = 0;
      if (!record.dev) {
        state.patch(record.id, {
          enabled: true,
          crashCount: 0,
          lastCrashAt: 0,
        });
      }
      publishSummary();
      const loaded = await loadRecord(record);
      publishSummary();
      if (!loaded) return { ok: false, error: record.lastError || 'Не удалось запустить' };
      toast(`Плагин «${record.name}» включён`);
    } else {
      record.enabled = false;
      if (!record.dev) state.patch(record.id, { enabled: false });
      await host.unload(id);
      toast(`Плагин «${record.name}» выключен`);
      publishSummary();
    }
    return { ok: true };
  });
}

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

async function rollbackPlugin(id, version) {
  if (busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  const entry = (record.history || []).find((item) => item.version === version);
  if (!entry) return { ok: false, error: 'Версия не найдена' };

  const { response } = await showMessage({
    type: 'warning',
    title: 'Откатить плагин',
    message: `Откатить «${record.name}» с ${record.version} до ${version}?`,
    detail:
      'Файлы текущей версии сохранятся в истории, настройки и обычное хранилище ' +
      'останутся. Плагин будет перезапущен.',
    buttons: ['Откатить', 'Отмена'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return { ok: false, cancelled: true };
  if (busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };

  busy = { scope: 'rollback', id };
  publishSummary();
  try {
    return await runPluginOp(id, async () => {
      const fresh = getRecord(id);
      if (!fresh) return { ok: false, error: 'Плагин не найден' };
      if (host.getHost(id)) await host.unload(id);
      const result = installer.rollback(id, version);
      if (!result.ok) {
        await showError(result.error, 'Откат не выполнен');
        if (fresh.enabled) await loadRecord(fresh, { silent: true });
        return result;
      }

      if (result.record.enabled) await loadRecord(result.record, { silent: true });
      toast(`«${result.record.name}» откатан до ${result.record.version}`);
      return { ok: true, record: result.record };
    });
  } finally {
    busy = null;
    publishSummary();
  }
}

async function removePlugin(id, { auto = false } = {}) {
  if (busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };

  if (!auto) {
    const { response } = await showMessage({
      type: 'warning',
      title: 'Удалить плагин',
      message: `Удалить «${record.name}»?`,
      detail:
        'Файлы плагина, его настройки и сохранённые данные будут удалены. ' +
        'Действие нельзя отменить.',
      buttons: ['Удалить', 'Отмена'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return { ok: false, cancelled: true };
  }
  if (busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };

  busy = { scope: 'remove', id };
  publishSummary();
  try {
    return await runPluginOp(id, async () => {
      const fresh = getRecord(id);
      if (!fresh) return { ok: false, error: 'Плагин не найден' };
      const preview = previewTimers.get(id);
      if (preview) {
        clearTimeout(preview);
        previewTimers.delete(id);
      }
      externalUpdates.delete(id);
      proposedUpdates.delete(id);
      await host.unload(id);
      if (fresh.dev) {
        devRecords = devRecords.filter((item) => item.id !== id);
      } else {
        installer.remove(id);
      }
      toast(`Плагин «${fresh.name}» удалён`);
      return { ok: true };
    });
  } finally {
    busy = null;
    publishSummary();
  }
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

function collectPackEntries(rootDir, currentDir = rootDir, entries = [], totalRef = { bytes: 0 }) {
  const items = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const item of items) {
    if (
      item.name === '.git' ||
      item.name === 'node_modules' ||
      item.name === '.DS_Store' ||
      item.name.endsWith('.octoplugin')
    ) {
      continue;
    }
    const full = path.join(currentDir, item.name);
    if (item.isSymbolicLink()) continue;
    if (item.isDirectory()) {
      collectPackEntries(rootDir, full, entries, totalRef);
      continue;
    }
    if (!item.isFile()) continue;

    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    if (!isSafeRelativePath(rel)) continue;
    if (entries.length >= LIMITS.files) {
      throw new Error(`Слишком много файлов в пакете (максимум ${LIMITS.files})`);
    }
    const data = fs.readFileSync(full);
    if (data.length > LIMITS.fileBytes) {
      throw new Error(`Файл «${rel}» больше ${Math.round(LIMITS.fileBytes / 1024 / 1024)} МБ`);
    }
    totalRef.bytes += data.length;
    if (totalRef.bytes > LIMITS.totalBytes) {
      throw new Error(`Плагин больше ${Math.round(LIMITS.totalBytes / 1024 / 1024)} МБ`);
    }
    entries.push({ name: rel, data });
  }
  return entries;
}

async function addDevFolder() {
  const parent = parentWindow();
  const result = await showOpenDialog(parent, {
    title: 'Подключить папку разработки',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
  const dir = path.resolve(result.filePaths[0]);
  const current = settings().devDirs || [];
  if (current.includes(dir)) {
    toast('Эта папка уже подключена');
    return { ok: true, devDirs: current };
  }
  if (current.length >= 16) {
    return { ok: false, error: 'Можно подключить не более 16 папок разработки' };
  }
  const next = [...current, dir];
  state.saveSettings({ devDirs: next, developerMode: true });
  await reloadDevPlugins();
  return { ok: true, devDirs: settings().devDirs };
}

async function removeDevFolder(dir) {
  const target = path.resolve(String(dir || ''));
  const current = settings().devDirs || [];
  const next = current.filter((item) => path.resolve(item) !== target);
  state.saveSettings({ devDirs: next });
  await reloadDevPlugins();
  return { ok: true, devDirs: settings().devDirs };
}

function slugifyPluginId(raw) {
  let clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  if (clean && !/^[a-z]/.test(clean)) clean = `p-${clean}`.slice(0, 48).replace(/-+$/g, '');
  return clean.length >= 2 ? clean : 'my-plugin';
}

function escapeHtmlAttrText(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function createPluginTemplate(payload = {}) {
  const rawName =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim().slice(0, 60)
      : 'Мой плагин';
  const id = slugifyPluginId(payload.id || rawName);
  const parent = parentWindow();
  const result = await showOpenDialog(parent, {
    title: 'Выберите папку для нового плагина',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };

  const targetDir = path.join(path.resolve(result.filePaths[0]), id);
  if (fs.existsSync(targetDir)) {
    return { ok: false, error: `Папка «${id}» уже существует` };
  }

  const manifest = {
    id,
    name: rawName,
    version: '0.1.0',
    apiVersion: 1,
    description: 'Новый плагин для TikTok Octo',
    author: 'developer',
    license: 'MIT',
    minAppVersion: '2.0.0',
    main: 'main.js',
    permissions: ['ui:window'],
    settings: [
      {
        key: 'enabled_feature',
        type: 'boolean',
        title: 'Включить функцию',
        default: true,
      },
    ],
  };

  const valid = validateManifest(manifest);
  if (!valid.ok) {
    return { ok: false, error: (valid.errors && valid.errors.join('; ')) || 'Ошибка манифеста' };
  }

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, 'plugin.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(targetDir, 'main.js'),
    [
      `'use strict';`,
      ``,
      `function openPanel() {`,
      `  return octo.ui.window.open({`,
      `    id: 'main',`,
      `    title: ${JSON.stringify(rawName)},`,
      `    file: 'panel.html',`,
      `    width: 460,`,
      `    height: 540,`,
      `  });`,
      `}`,
      ``,
      `octo.onActivate(async () => {`,
      `  console.log('Плагин запущен');`,
      ``,
      `  await octo.commands.add({`,
      `    id: 'open',`,
      `    title: 'Открыть панель',`,
      `    run: openPanel,`,
      `  });`,
      ``,
      `  await octo.ui.toolbar.add({`,
      `    id: 'main',`,
      `    title: ${JSON.stringify(rawName)},`,
      `    run: openPanel,`,
      `  });`,
      `});`,
      ``,
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(
    path.join(targetDir, 'panel.html'),
    [
      `<!doctype html>`,
      `<html lang="ru">`,
      `<head>`,
      `  <meta charset="utf-8" />`,
      `  <link rel="stylesheet" href="__octo_ui.css" />`,
      `</head>`,
      `<body style="padding: 16px;">`,
      `  <div class="octo-card octo-stack">`,
      `    <h3>${escapeHtmlAttrText(rawName)}</h3>`,
      `    <p>Отредактируйте panel.html, panel.js и main.js — изменения подхватятся автоматически.</p>`,
      `    <button class="octo-btn octo-btn--primary" id="ping">Проверить toast</button>`,
      `  </div>`,
      `  <script src="panel.js" defer></script>`,
      `</body>`,
      `</html>`,
      ``,
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(
    path.join(targetDir, 'panel.js'),
    [
      `'use strict';`,
      `document.getElementById('ping')?.addEventListener('click', () => {`,
      `  octoPanel.notify('Работает!');`,
      `});`,
      ``,
    ].join('\n'),
    'utf8',
  );

  const devDirs = settings().devDirs || [];
  if (!devDirs.includes(targetDir) && devDirs.length < 16) {
    state.saveSettings({ devDirs: [...devDirs, targetDir], developerMode: true });
  } else if (!settings().developerMode) {
    state.saveSettings({ developerMode: true });
  }
  await reloadDevPlugins();
  toast(`Шаблон плагина «${id}» создан`);
  return { ok: true, id, dir: targetDir };
}

async function packDevPlugin(id) {
  const record = getRecord(id);
  if (!record || !record.dev || !record.devDir) {
    return { ok: false, error: 'Сборка пакета доступна только для папок разработки' };
  }
  const inspection = installer.inspectDirectory(record.devDir);
  if (!inspection.ok) {
    return { ok: false, error: inspection.error || 'Ошибка проверки плагина' };
  }

  let archive;
  try {
    const entries = collectPackEntries(record.devDir);
    archive = createZip(entries);
  } catch (err) {
    return { ok: false, error: err?.message || 'Не удалось собрать архив' };
  }
  if (archive.length > LIMITS.packageBytes) {
    return {
      ok: false,
      error: `Архив больше ${Math.round(LIMITS.packageBytes / 1024 / 1024)} МБ`,
    };
  }

  const parent = parentWindow();
  const saveResult = await showSaveDialog(parent, {
    title: 'Сохранить пакет плагина',
    defaultPath: path.join(
      path.dirname(record.devDir),
      `${record.id}-${record.version}.octoplugin`,
    ),
    filters: [{ name: 'Пакеты Octo', extensions: ['octoplugin', 'zip'] }],
  });
  if (saveResult.canceled || !saveResult.filePath) return { ok: false, canceled: true };

  const outPath =
    saveResult.filePath.endsWith('.octoplugin') || saveResult.filePath.endsWith('.zip')
      ? saveResult.filePath
      : `${saveResult.filePath}.octoplugin`;
  fs.writeFileSync(outPath, archive);
  const hash = sha256(archive);
  toast(`Пакет сохранён: ${path.basename(outPath)}`);
  return { ok: true, path: outPath, sha256: hash, bytes: archive.length };
}

function copyAiGuide() {
  const candidates = [
    path.join(__dirname, '..', '..', 'renderer', 'plugins-docs', 'llms.txt'),
    path.join(__dirname, '..', '..', '..', 'docs', 'plugins', 'llms.txt'),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        const text = fs.readFileSync(file, 'utf8');
        clipboard.writeText(text);
        toast('Документация API для AI скопирована в буфер обмена');
        return { ok: true, bytes: Buffer.byteLength(text, 'utf8') };
      }
    } catch {
      /* пробуем следующий путь */
    }
  }
  return { ok: false, error: 'Файл llms.txt не найден' };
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

function saveSettings(patch) {
  const next = {};
  if (patch.autoUpdate !== undefined) next.autoUpdate = patch.autoUpdate === true;
  if (patch.developerMode !== undefined) next.developerMode = patch.developerMode === true;
  if (patch.updateIntervalHours !== undefined) {
    const value = Number(patch.updateIntervalHours);
    if (![0, 1, 6, 24].includes(value)) return { ok: false, error: 'Некорректный интервал' };
    next.updateIntervalHours = value;
  }
  if (patch.registryUrls !== undefined) {
    if (!Array.isArray(patch.registryUrls)) {
      return { ok: false, error: 'Список каталогов должен быть массивом' };
    }
    const urls = [];
    for (const item of patch.registryUrls.slice(0, 3)) {
      const url = String(item || '').trim();
      if (!url) continue;
      if (!registry.isAllowedRegistryUrl(url)) {
        return {
          ok: false,
          error: 'Адреса каталогов должны быть https:// (или localhost для разработки)',
        };
      }
      if (!urls.includes(url)) urls.push(url);
    }
    next.registryUrls = urls;
  }
  if (patch.registryUrl !== undefined) {
    const url = String(patch.registryUrl || '').trim();
    if (!registry.isAllowedRegistryUrl(url)) {
      return {
        ok: false,
        error: 'Адрес каталога должен быть https:// (или localhost для разработки)',
      };
    }
    next.registryUrl = url;
  }

  const previous = settings();
  state.saveSettings(next);
  const current = settings();

  if (
    current.registryUrl !== previous.registryUrl ||
    JSON.stringify(current.registryUrls) !== JSON.stringify(previous.registryUrls)
  ) {
    registry.reset();
    catalog = { status: 'idle', updatedAt: '', fetchedAt: 0, error: '', plugins: [] };
  }
  scheduleUpdates();
  publishSummary();
  return { ok: true };
}

async function updatePlugin(id) {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  if (record.dev || !['registry', 'file', 'url'].includes(record.source)) {
    return { ok: false, error: 'Обновление недоступно для этого плагина' };
  }
  let release = resolveLatestRelease(record);
  if (!release) {
    await checkSinglePluginUpdate(id, { silent: true });
    release = resolveLatestRelease(record);
  }
  if (!release) return { ok: false, error: 'Обновление не найдено' };
  logger.info('plugins', 'updatePlugin', {
    id,
    from: record.version,
    to: release.version || '',
    sourceType: release.sourceType || 'registry',
  });
  return performUpdate(record, release, { auto: false });
}

async function updateAll() {
  if (busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  const records = state.list();
  const planned = [];
  for (const record of records) {
    if (record.dev || !['registry', 'file', 'url'].includes(record.source)) continue;
    const latest = resolveLatestRelease(record);
    const update = updateInfo(record, latest);
    if (update && !update.blocked && !update.incompatible) {
      planned.push({ record, update });
    }
  }
  if (!planned.length) {
    toast('Обновлений нет');
    return { ok: true, updated: 0 };
  }

  busy = { scope: 'update-all', id: '' };
  publishSummary();
  let updated = 0;
  try {
    for (const entry of planned) {
      const record = getRecord(entry.record.id);
      if (!record) continue;
      if (entry.update.requiresApproval) {
        // Новые разрешения всегда подтверждает пользователь — даже при «обновить всё».
        const result = await performUpdate(record, entry.update.release, {
          auto: false,
          managedBusy: true,
        });
        if (result.ok) updated += 1;
      } else {
        const result = await performUpdate(record, entry.update.release, {
          auto: true,
          interactiveOnExpansion: true,
          managedBusy: true,
        });
        if (result.ok) updated += 1;
      }
    }
  } finally {
    busy = null;
    publishSummary();
  }
  toast(updated ? `Обновлено плагинов: ${updated}` : 'Обновления не установлены');
  return { ok: true, updated };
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
  if (initialized) return;
  initialized = true;
  safeMode = options.safeMode === true;
  onChange = typeof options.onChange === 'function' ? options.onChange : null;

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

  if (safeMode) {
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
        startupUpdateTimer = setTimeout(() => {
          startupUpdateTimer = null;
          checkForUpdates({ auto: true, silent: true }).catch(() => {});
        }, 25_000);
        if (typeof startupUpdateTimer.unref === 'function') startupUpdateTimer.unref();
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
  if (!initialized || !ctx.win || safeMode) return;
  for (const record of devRecords) {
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
    catalog.status === 'idle' ||
    (catalog.status !== 'loading' && Date.now() - (catalog.fetchedAt || 0) > 5 * 60 * 1000)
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

function inspectArchiveBuffer(buffer, { source = 'ai' } = {}) {
  const inspection = installer.inspectPackage(buffer, {});
  if (!inspection.ok) return { ok: false, error: inspection.error || 'Пакет не проверен' };
  const applied = applyInspection(inspection);
  if (!applied.ok) return { ok: false, error: applied.error || 'Пакет несовместим' };
  const preview = installer.preview(inspection, { source });
  return {
    ok: true,
    inspection,
    preview,
    update: Boolean(applied.current),
    updateDiff: computeUpdateDiff(applied.current, inspection),
  };
}

async function installFromBuffer(buffer, { source = 'ai', auto = true, enable = true } = {}) {
  if (busy) {
    return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  }
  const inspection = installer.inspectPackage(buffer, {});
  if (!inspection.ok) {
    return { ok: false, error: inspection.error || 'Пакет не проверен' };
  }
  const res = await installInspection(inspection, { source, auto, enable });
  if (!res?.ok || !res.record) return res;

  const targetEnabled = enable !== false;
  if (res.record.enabled !== targetEnabled) {
    await setEnabled(res.record.id, targetEnabled);
  }
  const fresh = getRecord(res.record.id) || res.record;
  return {
    ok: true,
    record: {
      id: fresh.id,
      name: fresh.name,
      version: fresh.version,
      enabled: fresh.enabled === true,
      lastError: fresh.lastError || '',
      permissions: fresh.permissions || [],
    },
  };
}

const READABLE_PLUGIN_EXTS = new Set([
  '.json',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.md',
  '.txt',
  '.svg',
]);

function readPluginFiles(id) {
  const record = getRecord(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  const rootDir = record.dev && record.devDir ? record.devDir : state.pluginDir(record.id);
  if (!rootDir || !fs.existsSync(rootDir)) {
    return { ok: false, error: 'Папка плагина не найдена на диске' };
  }
  const files = {};
  const skipped = [];
  let count = 0;
  let limitHit = false;
  const walk = (dir, prefix) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      if (entry.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!READABLE_PLUGIN_EXTS.has(ext)) continue;
        if (count >= 25) {
          limitHit = true;
          skipped.push({ path: rel, reason: 'file-count-limit' });
          continue;
        }
        try {
          const stat = fs.statSync(full);
          if (stat.size > 64 * 1024) {
            skipped.push({ path: rel, reason: 'too-large', size: stat.size });
            continue;
          }
          files[rel] = fs.readFileSync(full, 'utf8');
          count += 1;
        } catch {
          skipped.push({ path: rel, reason: 'read-error' });
        }
      }
    }
  };
  walk(rootDir, '');
  return {
    ok: true,
    id: record.id,
    name: record.name,
    version: record.version,
    enabled: record.enabled === true,
    source: record.source || 'file',
    lastError: record.lastError || '',
    files,
    ...(skipped.length ? { skipped, truncated: true, limitHit } : { truncated: false }),
  };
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
