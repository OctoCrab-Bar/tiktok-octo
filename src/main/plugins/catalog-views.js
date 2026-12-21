'use strict';

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { ctx, pushState, setPluginsState } = require('../app-context');
const state = require('./state');
const host = require('./host');
const filesBridge = require('./files-bridge');
const panelWindow = require('./panel-window');
const managerWindow = require('./window');
const { compareVersions, isCompatible } = require('./manifest');
const {
  normalizePermissions,
  describePermissions,
  describeAllPermissions,
  hasPermissionOverrides,
  baselinePermissions,
  highestRisk,
  riskLabel,
} = require('./permissions');
const { DOCS_URL, PUBLISHING_URL, LIMITS } = require('./constants');
const {
  mctx,
  proposedUpdates,
  settings,
  sourceLabel,
  allRecords,
  getRecord,
  manifestOf,
  resolveLatestRelease,
  updateSourceLabel,
  updateInfo,
  findCatalogItem,
  showMessage,
} = require('./manager-state');

function localizeSetting(setting, messages) {
  const pick = (key, fallback) =>
    Object.prototype.hasOwnProperty.call(messages, key) && typeof messages[key] === 'string'
      ? messages[key]
      : fallback;
  const localized = {
    ...setting,
    title: pick(`setting.${setting.key}.title`, setting.title),
    description: pick(`setting.${setting.key}.description`, setting.description),
  };
  if (setting.placeholder) {
    localized.placeholder = pick(`setting.${setting.key}.placeholder`, setting.placeholder);
  }
  if (setting.buttonLabel) {
    localized.buttonLabel = pick(`setting.${setting.key}.button`, setting.buttonLabel);
  }
  if (Array.isArray(setting.options)) {
    localized.options = setting.options.map((option) => ({
      ...option,
      label: pick(`setting.${setting.key}.option.${option.value}`, option.label),
    }));
  }
  return localized;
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
  const localeMessages =
    typeof host.getLocaleMessages === 'function' ? host.getLocaleMessages(record) || {} : {};

  return {
    id: record.id,
    name: record.name || manifest?.name || record.id,
    version: record.version,
    author: record.author || manifest?.author || { name: 'неизвестен', url: '' },
    description:
      typeof localeMessages['plugin.description'] === 'string'
        ? localeMessages['plugin.description']
        : record.description || manifest?.description || '',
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
    settings: (manifest?.settings || []).map((rawSetting) => {
      const setting = localizeSetting(rawSetting, localeMessages);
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
      status: mctx.catalog.status,
      updatedAt: mctx.catalog.updatedAt,
      fetchedAt: mctx.catalog.fetchedAt,
      error: mctx.catalog.error,
      warnings: Array.isArray(mctx.catalog.warnings) ? mctx.catalog.warnings : [],
      sources: Array.isArray(mctx.catalog.sources) ? mctx.catalog.sources : [],
      plugins: mctx.catalog.plugins.map(catalogView),
    },
    installed,
    updates,
    busy: mctx.busy,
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
  if (!mctx.initialized || ctx.quitting) return;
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
  if (mctx.onChange) {
    try {
      mctx.onChange();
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

module.exports = {
  managerState,
  publishSummary,
  safePublish,
  computeUpdateDiff,
  confirmInstall,
  readPluginFiles,
};
