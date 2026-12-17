'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, powerMonitor } = require('electron');
const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const { showMessageBox } = require('./dialogs');
const logger = require('./logger');

/**
 * Устойчивость: безопасный режим после падений, сторож памяти и экономный
 * режим на батарее.
 *
 * Файл `resilience.json` отдельный от настроек: резервные копии и экспорт не
 * должны случайно включать безопасный режим. Если приложение завершилось
 * аварийно, в файле остаётся `running: true`; два таких запуска подряд
 * включают безопасный режим — без плагинов и своего кода.
 */

const FILE = 'resilience.json';
const DEFAULT_MEMORY_LIMIT_MB = 1500;
const SOFT_TRIM_RATIO = 0.65;
const TRIM_COOLDOWN_MS = 30_000;
const MAX_RELOADS = 3;
const RELOAD_COOLDOWN_MS = 10 * 60 * 1000;

let running = false;
let initialized = false;
let safeMode = false;
let memoryTimer = null;
let memoryCheckBusy = false;
let lastMemoryReload = 0;
let lastTrimAt = 0;
let memoryReloads = 0;

function guardPath() {
  return path.join(app.getPath('userData'), FILE);
}

function readGuard() {
  try {
    const value = JSON.parse(fs.readFileSync(guardPath(), 'utf8'));
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function writeGuard(value) {
  const next = {
    running: value.running === true,
    failures: Math.max(0, Number(value.failures) || 0),
    safeMode: value.safeMode === true,
  };
  try {
    fs.mkdirSync(path.dirname(guardPath()), { recursive: true });
    const tmp = `${guardPath()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, guardPath());
  } catch {
    /* без файла защита просто не накопится между запусками */
  }
  return next;
}

function markCleanExit() {
  if (!running) return;
  running = false;
  writeGuard({ running: false, failures: 0, safeMode });
}

/** Вызывается один раз при старте, до создания окна. */
function init() {
  if (initialized) return;
  initialized = true;
  const saved = readGuard();
  let failures = Math.max(0, Number(saved.failures) || 0);
  if (saved.running === true) failures += 1;
  else failures = 0;

  safeMode = saved.safeMode === true || failures >= 2;
  running = true;
  writeGuard({ running: true, failures, safeMode });
  logger.info('resilience', 'init', { failures, safeMode });

  ctx.safeMode = safeMode;
  const state = readState();
  ctx.ecoOnBattery = state.ecoOnBattery !== false;
  ctx.memoryGuard = state.memoryGuard !== false;
  ctx.lowSpecMode = state.lowSpecMode === true;
  applyLowSpec(ctx.lowSpecMode);

  app.on('will-quit', markCleanExit);
  app.on('before-quit', () => {
    // app.exit() не всегда доходит до will-quit, но перед ним ставим флаг.
    markCleanExit();
  });

  powerMonitor.on('on-battery', () => setBattery(true));
  powerMonitor.on('on-ac', () => setBattery(false));
  updatePower();

  startMemoryGuard();

  if (safeMode && ctx.win && !ctx.win.isDestroyed()) {
    toast('Безопасный режим: плагины и свой код отключены');
  }
}

function isSafeMode() {
  return safeMode;
}

function setSafeMode(value) {
  safeMode = value === true;
  ctx.safeMode = safeMode;
  writeGuard({ running, failures: 0, safeMode });
  if (!safeMode) {
    lastMemoryReload = 0;
    memoryReloads = 0;
  }
  pushState();
  return safeMode;
}

async function exitSafeMode(payload = {}) {
  if (!safeMode) return { ok: true };
  const restart = !(process.env.OCTO_E2E && payload.restart === false);
  if (restart) {
    const answer = await showMessageBox(ctx.win, {
      type: 'question',
      title: 'Безопасный режим',
      message: 'Выключить безопасный режим и перезапустить приложение?',
      detail: 'Плагины и свой CSS/JavaScript снова будут загружаться.',
      buttons: ['Перезапустить', 'Отмена'],
      defaultId: 0,
      cancelId: 1,
    });
    if (answer.response !== 0) return { ok: false, canceled: true };
  }

  setSafeMode(false);
  toast('Безопасный режим выключен');
  if (restart) {
    markCleanExit();
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 300);
  }
  return { ok: true, restart };
}

function setBattery(value) {
  const next = value === true;
  if (ctx.onBattery === next) return;
  ctx.onBattery = next;
  applyEco();
}

function applyEco() {
  const wanted = ctx.ecoOnBattery !== false && ctx.onBattery === true;
  if (ctx.eco === wanted) return;
  ctx.eco = wanted;
  try {
    require('./cosmetics').setEco(wanted);
  } catch {
    /* косметика ещё не загружена */
  }
  pushState();
}

function updatePower() {
  const forced = process.env.OCTO_POWER_SOURCE;
  let onBattery;
  if (forced === 'battery') onBattery = true;
  else if (forced === 'ac') onBattery = false;
  else {
    try {
      onBattery = powerMonitor.isOnBatteryPower();
    } catch {
      onBattery = false;
    }
  }
  ctx.onBattery = onBattery;
  applyEco();
}

function applyLowSpec(wanted) {
  const enabled = wanted === true;
  try {
    require('./cosmetics').setLowSpec(enabled);
  } catch {
    /* косметика ещё не загружена */
  }
  try {
    require('./plugins/atmosphere').pushAll();
  } catch {
    /* атмосфера ещё не инициализирована */
  }
  try {
    require('./app-context').syncBackgroundThrottling();
  } catch {
    /* окно ещё не создано */
  }
}

function memoryLimitMb() {
  const envLimit = Number(process.env.OCTO_MEMORY_LIMIT_MB);
  if (envLimit > 0) return envLimit;
  if (ctx.lowSpecMode) {
    return Math.min(1200, Math.max(700, Math.round((os.totalmem() / (1024 * 1024)) * 0.2)));
  }
  return DEFAULT_MEMORY_LIMIT_MB;
}

function sync() {
  const state = readState();
  ctx.ecoOnBattery = state.ecoOnBattery !== false;
  ctx.memoryGuard = state.memoryGuard !== false;
  ctx.lowSpecMode = state.lowSpecMode === true;
  applyEco();
  applyLowSpec(ctx.lowSpecMode);
}

function setEcoOnBattery(value) {
  ctx.ecoOnBattery = value !== false;
  writeState({ ecoOnBattery: ctx.ecoOnBattery });
  applyEco();
  pushState();
  toast(ctx.ecoOnBattery ? 'Экономный режим на батарее включён' : 'Экономный режим выключен');
}

function setLowSpecMode(value) {
  ctx.lowSpecMode = value === true;
  writeState({ lowSpecMode: ctx.lowSpecMode });
  logger.info('resilience', 'low-spec mode changed', { enabled: ctx.lowSpecMode });
  applyLowSpec(ctx.lowSpecMode);
  pushState();
  toast(ctx.lowSpecMode ? 'Режим для слабых ПК включён' : 'Режим для слабых ПК выключен');
}

function setMemoryGuard(value) {
  ctx.memoryGuard = value !== false;
  writeState({ memoryGuard: ctx.memoryGuard });
  pushState();
  toast(ctx.memoryGuard ? 'Проверка памяти включена' : 'Проверка памяти выключена');
}

function readLinuxPssKb(pid) {
  if (process.platform !== 'linux' || !Number.isInteger(pid) || pid <= 0) return 0;
  try {
    const text = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    const match = /^Pss:\s+(\d+)\s+kB$/m.exec(text);
    return match ? Number(match[1]) || 0 : 0;
  } catch {
    return 0;
  }
}

function memoryUsed() {
  try {
    return app.getAppMetrics().reduce((sum, metric) => {
      // На Linux workingSetSize (RSS) многократно суммирует общие библиотеки Chromium
      // по всем процессам; Pss из smaps_rollup даёт реальное потребление памяти.
      const pss = readLinuxPssKb(metric?.pid);
      if (pss > 0) return sum + pss;
      const priv = Number(metric?.memory?.privateBytes) || 0;
      const ws = Number(metric?.memory?.workingSetSize) || 0;
      return sum + (priv > 0 ? priv : ws);
    }, 0);
  } catch {
    return 0;
  }
}

function noteMemoryReload(kb) {
  const file = process.env.OCTO_MEMORY_LOG;
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ at: Date.now(), kb })}\n`);
  } catch {
    /* журнал только для тестов */
  }
}

function isPlayingVideo(wc) {
  if (ctx.win && !ctx.win.isDestroyed()) {
    if (!ctx.win.isVisible() || ctx.win.isMinimized()) return Promise.resolve(false);
  }
  const check = wc
    .executeJavaScript(
      'Array.from(document.querySelectorAll("video, audio")).some((v) => !v.paused && !v.ended && v.readyState >= 2)',
      true,
    )
    .then(Boolean)
    .catch(() => false);
  const timeout = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 1500);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([check, timeout]);
}

function trimMemory({ aggressive = false, reason = 'guard' } = {}) {
  const now = Date.now();
  if (!aggressive && now - lastTrimAt < TRIM_COOLDOWN_MS) {
    return { skipped: true, hibernatedTabs: 0, disposedChat: false };
  }
  lastTrimAt = now;

  let hibernatedTabs = 0;
  let disposedChat = false;
  try {
    const tabs = require('./tabs');
    if (typeof tabs.unloadInactive === 'function') {
      hibernatedTabs = Number(tabs.unloadInactive({ maxAgeMs: aggressive ? 0 : 60_000 })) || 0;
    }
  } catch {
    /* tabs ещё не готов */
  }
  try {
    const chat = require('./chat');
    if (typeof chat.disposeIfClosed === 'function') {
      disposedChat = Boolean(chat.disposeIfClosed());
    }
  } catch {
    /* chat ещё не готов */
  }
  if (!ctx.chatOpen) {
    try {
      require('./chat-bridge').clearMediaCache?.();
    } catch {
      /* chat-bridge ещё не готов */
    }
  }

  const winHidden = Boolean(
    ctx.win && !ctx.win.isDestroyed() && (!ctx.win.isVisible() || ctx.win.isMinimized()),
  );
  const skipActive = !aggressive && reason !== 'window-hidden' && !winHidden;
  let activeWc = null;
  if (skipActive) {
    try {
      activeWc = require('./app-context').activeContents?.() || ctx.view?.webContents || null;
    } catch {
      activeWc = ctx.view?.webContents || null;
    }
  }

  const targets = [
    skipActive ? null : ctx.win?.webContents,
    ctx.view?.webContents,
    skipActive && ctx.chatOpen ? null : ctx.chatView?.webContents,
    skipActive && ctx.chatOpen ? null : ctx.customChatView?.webContents,
  ];
  try {
    const tabs = require('./tabs');
    if (typeof tabs.allWebContents === 'function') {
      targets.push(...tabs.allWebContents());
    }
  } catch {
    /* ignore */
  }
  const seenTargets = new Set();
  for (const wc of targets) {
    if (!wc || wc.isDestroyed() || seenTargets.has(wc)) continue;
    seenTargets.add(wc);
    if (skipActive && wc === activeWc) continue;
    try {
      wc.send('octo:trim-memory');
    } catch {
      /* ignore */
    }
  }
  logger.debug('resilience', 'trimMemory', { reason, aggressive, hibernatedTabs, disposedChat });
  return { hibernatedTabs, disposedChat };
}

async function checkMemory() {
  if (memoryCheckBusy || ctx.memoryGuard === false || ctx.offline) return;
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return;

  let kb = memoryUsed();
  const limitMb = memoryLimitMb();
  const softLimitKb = Math.round(limitMb * 1024 * SOFT_TRIM_RATIO);
  if (kb < softLimitKb) return;
  if (kb < limitMb * 1024) {
    trimMemory({ aggressive: false, reason: 'soft-limit' });
    return;
  }

  trimMemory({ aggressive: true, reason: 'hard-limit' });
  kb = memoryUsed();
  if (kb < limitMb * 1024) return;
  if (memoryReloads >= MAX_RELOADS) return;

  const now = Date.now();
  if (now - lastMemoryReload < RELOAD_COOLDOWN_MS) return;

  memoryCheckBusy = true;
  try {
    if (await isPlayingVideo(wc)) return;
    if (wc.isDestroyed() || ctx.memoryGuard === false || ctx.offline) return;

    lastMemoryReload = Date.now();
    memoryReloads += 1;
    noteMemoryReload(kb);
    logger.warn('resilience', 'memory guard reload', {
      mb: Math.round(kb / 1024),
      limitMb,
      reload: memoryReloads,
    });
    toast('Высокий расход памяти — перезапускаю страницу');
    try {
      wc.reload();
    } catch {
      /* страница уже закрылась */
    }
  } finally {
    memoryCheckBusy = false;
  }
}

function startMemoryGuard() {
  clearInterval(memoryTimer);
  const poll = Math.max(50, Number(process.env.OCTO_MEMORY_POLL_MS) || 60000);
  memoryTimer = setInterval(checkMemory, poll);
  if (typeof memoryTimer.unref === 'function') memoryTimer.unref();
}

module.exports = {
  init,
  sync,
  markCleanExit,
  isSafeMode,
  setSafeMode,
  exitSafeMode,
  setEcoOnBattery,
  setLowSpecMode,
  setMemoryGuard,
  memoryLimitMb,
  applyEco,
  updatePower,
  checkMemory,
  trimMemory,
  memoryUsed,
  guardPath,
};
