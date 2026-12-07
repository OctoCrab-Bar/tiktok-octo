'use strict';

const { app } = require('electron');
const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const updateWindow = require('./update-window');
const logger = require('./logger');

/**
 * Автообновление (electron-updater) — только для упакованной сборки.
 *
 * Поддерживает два канала: стабильный (`latest`) и ранний доступ (`dev`,
 * pre-release из ветки `dev`). В dev-режиме запуска из исходников автопроверка
 * молчит, но выбранный канал сохраняется в состоянии приложения.
 */

/**
 * В Flatpak приложение обновляется вместе с пакетом: собственный апдейтер
 * качал бы мимо песочницы и нарушал правила Flathub.
 */
const IS_FLATPAK = Boolean(process.env.FLATPAK_ID);
const CHANNELS = ['stable', 'dev'];

/** @type {import('electron-updater').AppUpdater | null} */
let autoUpdater = null;
let packaged = false;

/** idle → available → downloading → ready | error */
let phase = 'idle';
let offeredVersion = '';
let checking = false;

function isPrereleaseVersion(version) {
  return /-(?:dev|beta|alpha|rc)(?:\.|$)/i.test(String(version || ''));
}

function detectBuildChannel(version = app.getVersion()) {
  return isPrereleaseVersion(version) ? 'dev' : 'stable';
}

function normalizeChannel(value) {
  if (value === 'dev') return 'dev';
  if (value === 'stable') return 'stable';
  return '';
}

function getUpdateChannel() {
  if (ctx.updateChannel === 'dev' || ctx.updateChannel === 'stable') {
    return ctx.updateChannel;
  }
  return initUpdateChannelState();
}

/**
 * Настраивает канал у electron-updater.
 *
 * Сеттер `updater.channel = ...` внутри electron-updater принудительно
 * включает `allowDowngrade = true`, поэтому `allowDowngrade` выставляется строго
 * после `channel`.
 */
function applyUpdaterChannel(updater, channel, currentVersion = app.getVersion()) {
  if (!updater) return;
  const normalized = normalizeChannel(channel) || 'stable';
  if (normalized === 'dev') {
    updater.allowPrerelease = true;
    updater.channel = 'dev';
    updater.allowDowngrade = false;
  } else {
    updater.allowPrerelease = false;
    updater.channel = 'latest';
    updater.allowDowngrade = isPrereleaseVersion(currentVersion);
  }
}

function initUpdateChannelState() {
  const stored = normalizeChannel(readState().updateChannel);
  ctx.buildChannel = detectBuildChannel();
  ctx.updateChannel = stored || ctx.buildChannel;
  return ctx.updateChannel;
}

function setUpdateChannel(rawChannel, { silent = false } = {}) {
  const next = normalizeChannel(rawChannel);
  if (!next) return getUpdateChannel();

  const prev = getUpdateChannel();
  ctx.buildChannel = detectBuildChannel();
  ctx.updateChannel = next;
  writeState({ updateChannel: next });

  if (autoUpdater) {
    applyUpdaterChannel(autoUpdater, next);
  }
  if (prev !== next && phase === 'available') {
    phase = 'idle';
    offeredVersion = '';
    updateWindow.close();
  }

  logger.info('updates', 'channel changed', { prev, next });
  if (!silent) {
    toast(
      next === 'dev' ? 'Канал обновлений: Dev (тестовые сборки)' : 'Канал обновлений: Стабильный',
    );
  }
  pushState();
  return next;
}

async function startDownload() {
  if (!autoUpdater || (phase !== 'available' && phase !== 'error')) return;

  logger.info('updates', 'startDownload', { version: offeredVersion });
  phase = 'downloading';
  updateWindow.show({ phase, percent: 0 });

  try {
    await autoUpdater.downloadUpdate();
  } catch (err) {
    logger.error('updates', 'downloadUpdate failed', err?.message ?? err);
    console.warn('[octo] update download failed:', err?.message ?? err);
    phase = 'error';
    updateWindow.show({ phase, percent: 0 });
  }
}

function restartNow() {
  if (!autoUpdater || phase !== 'ready') return;
  logger.info('updates', 'quitAndInstall', { version: offeredVersion });
  logger.flush();
  // isSilent=true: обновляем без окна установщика NSIS на Windows.
  // isForceRunAfter=true: после тихой установки приложение запускается снова.
  autoUpdater.quitAndInstall(true, true);
}

function offer(info, { force = false } = {}) {
  const version = String(info?.version || '');
  if (!version) return;
  // Не сбиваем уже идущую загрузку или готовое обновление новой карточкой.
  if (phase === 'downloading' || phase === 'ready') return;
  if (!force && phase === 'available' && offeredVersion === version && updateWindow.isOpen()) {
    return;
  }

  phase = 'available';
  offeredVersion = version;
  updateWindow.show({ phase, version, channel: detectBuildChannel(version), percent: 0 });
}

function initUpdates() {
  initUpdateChannelState();
  // В Electron 45 app.isPackaged бывает true и при запуске из папки,
  // поэтому дополнительно проверяем process.defaultApp («это Electron, а не
  // собранное приложение»).
  packaged = app.isPackaged && !process.defaultApp;
  if (!packaged || IS_FLATPAK || process.env.OCTO_E2E) return;

  try {
    // Пакет может отсутствовать в урезанной сборке — приложение важнее.
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    return;
  }

  updateWindow.setHandlers({
    install: startDownload,
    restart: restartNow,
  });

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  applyUpdaterChannel(autoUpdater, getUpdateChannel());

  autoUpdater.on('error', (err) => {
    logger.error('updates', 'autoUpdater error', err?.message ?? err);
    console.warn('[octo] update error:', err?.message ?? err);
    if (phase !== 'downloading') return;
    phase = 'error';
    updateWindow.show({ phase, percent: 0 });
  });

  autoUpdater.on('update-available', (info) => {
    logger.info('updates', 'update-available', { version: info?.version });
    offer(info);
  });

  autoUpdater.on('update-not-available', () => {
    logger.debug('updates', 'update-not-available');
    if (phase !== 'available') return;
    phase = 'idle';
    updateWindow.close();
  });

  autoUpdater.on('download-progress', (info) => {
    if (phase !== 'downloading') return;
    updateWindow.progress(Number(info?.percent) || 0);
  });

  autoUpdater.on('update-downloaded', (info) => {
    const version = String(info?.version || offeredVersion);
    logger.info('updates', 'update-downloaded', { version });
    phase = 'ready';
    updateWindow.show({
      phase,
      version,
      channel: detectBuildChannel(version),
      percent: 100,
    });
  });

  checking = true;
  logger.info('updates', 'startup checkForUpdates', { channel: getUpdateChannel() });
  autoUpdater
    .checkForUpdates()
    .then((result) => {
      if (!result) logger.info('updates', 'startup check skipped: updater inactive');
    })
    .catch((err) => {
      logger.warn('updates', 'startup check failed', err?.message ?? err);
      console.warn('[octo] update check failed:', err?.message ?? err);
    })
    .finally(() => {
      checking = false;
    });
}

/** Ручная проверка из панели функций. */
async function checkNow(overrides = null) {
  const testOverrides = process.env.OCTO_E2E === '1' && overrides ? overrides : null;
  const isFlatpak = testOverrides?.flatpak ?? IS_FLATPAK;
  const isPackaged = testOverrides?.packaged ?? packaged;
  const updater =
    testOverrides?.autoUpdater !== undefined ? testOverrides.autoUpdater : autoUpdater;

  logger.info('updates', 'manual checkNow', {
    packaged: isPackaged,
    flatpak: isFlatpak,
    phase,
    channel: getUpdateChannel(),
  });
  if (isFlatpak) {
    toast('Обновления приходят через Flathub');
    return;
  }

  if (!isPackaged) {
    toast('Обновления доступны только в собранной версии');
    return;
  }

  if (!updater) {
    toast(
      process.platform === 'linux'
        ? 'Обновления приходят через пакетный менеджер'
        : 'Обновления доступны только в собранной версии',
    );
    return;
  }

  // Уже качаем или ждём перезапуска — просто показываем окно, без новой проверки.
  if (phase === 'downloading' || phase === 'ready') {
    updateWindow.show({ phase });
    return;
  }

  if (checking) return;
  checking = true;

  try {
    applyUpdaterChannel(updater, getUpdateChannel());
    const result = await updater.checkForUpdates();
    if (!result) {
      logger.info('updates', 'manual check skipped (updater inactive)');
      toast(
        process.platform === 'linux'
          ? 'Обновления приходят через пакетный менеджер'
          : 'Автообновление недоступно для этой сборки',
      );
      return;
    }
    const version = String(result.updateInfo?.version || '');
    if (!version || version === app.getVersion()) {
      logger.info('updates', 'no updates available', { current: app.getVersion() });
      toast('Обновлений нет');
    }
  } catch (err) {
    const msg = String(err?.message || err || '');
    logger.warn('updates', 'manual check failed', msg);
    if (
      getUpdateChannel() === 'dev' &&
      (err?.code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' || /No published versions/i.test(msg))
    ) {
      toast('Тестовые сборки пока недоступны');
    } else {
      toast('Не удалось проверить обновления');
    }
  } finally {
    checking = false;
  }
}

module.exports = {
  CHANNELS,
  initUpdates,
  initUpdateChannelState,
  checkNow,
  setUpdateChannel,
  getUpdateChannel,
  detectBuildChannel,
  applyUpdaterChannel,
};
