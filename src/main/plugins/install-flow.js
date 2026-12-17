'use strict';

const { app } = require('electron');
const { showOpenDialog } = require('../dialogs');
const fs = require('node:fs');
const path = require('node:path');
const { toast } = require('../app-context');
const state = require('./state');
const registry = require('./registry');
const installer = require('./installer');
const updater = require('./updater');
const { compareUpdate } = require('./update-trust');
const host = require('./host');
const managerWindow = require('./window');
const { compareVersions, isCompatible, isSemver, applySettings } = require('./manifest');
const { resolvePermissions } = require('./permissions');
const { LIMITS, PACKAGE_EXTENSIONS } = require('./constants');
const logger = require('../logger');
const {
  mctx,
  externalUpdates,
  proposedUpdates,
  previewTimers,
  runPluginOp,
  settings,
  sameList,
  getRecord,
  manifestOf,
  resolveLatestRelease,
  updateSourceLabel,
  updateInfo,
  findCatalogItem,
  parentWindow,
  showMessage,
  showError,
} = require('./manager-state');
const {
  managerState,
  publishSummary,
  computeUpdateDiff,
  confirmInstall,
} = require('./catalog-views');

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
  if (mctx.busy && !managedBusy) {
    return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  }
  if (!managedBusy) {
    mctx.busy = { scope: options.update ? 'update' : 'install', id: inspection.manifest.id };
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
      mctx.devRecords = mctx.devRecords.filter((record) => record.id !== current.id);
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
      mctx.busy = null;
      publishSummary();
    }
  }
}

async function installFromPath(file, { silent = false } = {}) {
  if (mctx.busy) {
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
  if (mctx.busy) {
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
  if (mctx.busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  const input = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!input) return { ok: false, error: 'Укажите ссылку на плагин или GitHub (owner/repo)' };

  logger.info('plugins', 'installFromUrl', { url: logger.sanitizeUrl(input) });
  mctx.busy = { scope: 'install', id: input };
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
    mctx.busy = null;
    publishSummary();
  }
}

async function installFromRegistry(id) {
  if (mctx.busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
  mctx.busy = { scope: 'install', id };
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
    mctx.busy = null;
    publishSummary();
  }
}

async function performUpdate(
  record,
  release,
  { auto = false, interactiveOnExpansion = false, managedBusy = false } = {},
) {
  if (!record || !release) return { ok: false, error: 'Нет данных об обновлении' };
  if (mctx.busy && !managedBusy) return { ok: false, error: 'Другая операция уже идёт' };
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
    mctx.busy = { scope: 'update', id: currentRecord.id };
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
      mctx.busy = null;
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
  if (mctx.busy) return [];
  if (mctx.updateCheckInFlight) return mctx.updateCheckInFlight;
  const current = settings();
  if (auto && (!current.autoUpdate || current.updateIntervalHours === 0)) return [];
  if (process.env.OCTO_E2E === '1' && auto && !forceE2e) return [];

  mctx.updateCheckInFlight = (async () => {
    const records = state.list();
    const [result] = await Promise.all([
      registry.load({ force: true, settings: current }),
      checkExternalUpdates(records),
    ]);
    mctx.catalog = result;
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
    mctx.updateCheckInFlight = null;
  });
  return mctx.updateCheckInFlight;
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
  if (mctx.startupUpdateTimer) {
    clearTimeout(mctx.startupUpdateTimer);
    mctx.startupUpdateTimer = null;
  }
  if (mctx.updateTimer) {
    clearInterval(mctx.updateTimer);
    mctx.updateTimer = null;
  }
}

function scheduleUpdates() {
  if (mctx.updateTimer) {
    clearInterval(mctx.updateTimer);
    mctx.updateTimer = null;
  }
  if (!mctx.initialized || mctx.safeMode || process.env.OCTO_E2E === '1') return;
  const current = settings();
  if (!current.autoUpdate || !current.updateIntervalHours) return;
  const intervalMs = Math.max(1, Number(current.updateIntervalHours)) * 3600_000;
  mctx.updateTimer = setInterval(() => {
    checkForUpdates({ auto: true, silent: true }).catch((err) => {
      logger.warn('plugins', 'scheduled update check failed', { error: err?.message });
    });
  }, intervalMs);
  if (typeof mctx.updateTimer.unref === 'function') mctx.updateTimer.unref();
}

async function refreshCatalog({ silent = false, force = true } = {}) {
  if (mctx.catalogInFlight) return mctx.catalogInFlight;

  mctx.catalogInFlight = (async () => {
    mctx.catalog = { ...mctx.catalog, status: 'loading', error: '' };
    if (managerWindow.isOpen()) managerWindow.send(managerState());

    try {
      const result = await registry.load({ force, settings: settings() });
      mctx.catalog = {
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
      return mctx.catalog;
    } finally {
      mctx.catalogInFlight = null;
      publishSummary();
    }
  })();

  return mctx.catalogInFlight;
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

async function rollbackPlugin(id, version) {
  if (mctx.busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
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
  if (mctx.busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };

  mctx.busy = { scope: 'rollback', id };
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
    mctx.busy = null;
    publishSummary();
  }
}

async function removePlugin(id, { auto = false } = {}) {
  if (mctx.busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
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
  if (mctx.busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };

  mctx.busy = { scope: 'remove', id };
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
        mctx.devRecords = mctx.devRecords.filter((item) => item.id !== id);
      } else {
        installer.remove(id);
      }
      toast(`Плагин «${fresh.name}» удалён`);
      return { ok: true };
    });
  } finally {
    mctx.busy = null;
    publishSummary();
  }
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
    mctx.catalog = { status: 'idle', updatedAt: '', fetchedAt: 0, error: '', plugins: [] };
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
  if (mctx.busy) return { ok: false, error: 'Другая операция с плагинами уже идёт' };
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

  mctx.busy = { scope: 'update-all', id: '' };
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
    mctx.busy = null;
    publishSummary();
  }
  toast(updated ? `Обновлено плагинов: ${updated}` : 'Обновления не установлены');
  return { ok: true, updated };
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
  if (mctx.busy) {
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

module.exports = {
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
};
