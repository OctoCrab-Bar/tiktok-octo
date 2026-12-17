'use strict';

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const logger = require('./logger');

const FILE = 'octo-state.json';

let cache = null;
let deferredPatch = null;
let deferredTimer = null;

function statePath() {
  return path.join(app.getPath('userData'), FILE);
}

function takeDeferredPatch() {
  if (deferredTimer) {
    clearTimeout(deferredTimer);
    deferredTimer = null;
  }
  const pending = deferredPatch;
  deferredPatch = null;
  return pending;
}

function updateCache(file, data, { clone = true } = {}) {
  try {
    const stat = fs.statSync(file, { bigint: true });
    cache = {
      file,
      ino: stat.ino,
      mtimeNs: stat.mtimeNs,
      size: stat.size,
      data: clone ? structuredClone(data) : data,
    };
  } catch {
    cache = null;
  }
}

function loadCachedState() {
  const file = statePath();
  let stat;
  try {
    stat = fs.statSync(file, { bigint: true });
  } catch {
    cache = null;
    return {};
  }
  if (
    cache &&
    cache.file === file &&
    cache.ino === stat.ino &&
    cache.mtimeNs === stat.mtimeNs &&
    cache.size === stat.size
  ) {
    return cache.data;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    cache = {
      file,
      ino: stat.ino,
      mtimeNs: stat.mtimeNs,
      size: stat.size,
      data: parsed,
    };
    return parsed;
  } catch {
    cache = null;
    return {};
  }
}

function readState() {
  return structuredClone(loadCachedState());
}

/** Прочитать одно поле состояния без клонирования всего объекта. */
function readStateField(key, fallback = undefined) {
  const data = loadCachedState();
  if (!Object.prototype.hasOwnProperty.call(data, key)) return fallback;
  const value = data[key];
  if (value === null || typeof value !== 'object') return value;
  return structuredClone(value);
}

function writeState(patch) {
  const pending = takeDeferredPatch();
  const mergedPatch = pending ? { ...pending, ...patch } : patch;
  const file = statePath();
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const next = { ...loadCachedState(), ...mergedPatch };
    const json = JSON.stringify(next, null, 2);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    // В состоянии лежит адрес прокси с паролем: файл — только для владельца.
    fs.writeFileSync(tmp, json, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      /* Windows и файловые системы без прав доступа */
    }
    fs.renameSync(tmp, file);
    updateCache(file, JSON.parse(json), { clone: false });
  } catch (err) {
    cache = null;
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* временный файл мог не создаться */
    }
    logger.warn('store', 'writeState failed', err?.message);
  }
}

/**
 * Схлопывает частые фоновые записи (lastUrl, stats, watchHistory при листании
 * ленты) в одну атомарную запись на диск вместо нескольких подряд.
 */
function writeStateDeferred(patch, delayMs = 2000) {
  if (!patch || typeof patch !== 'object') return;
  deferredPatch = deferredPatch ? { ...deferredPatch, ...patch } : { ...patch };
  if (deferredTimer) clearTimeout(deferredTimer);
  const wait = Math.max(0, Number(delayMs) || 0);
  deferredTimer = setTimeout(() => {
    deferredTimer = null;
    flushDeferredWrites();
  }, wait);
  if (typeof deferredTimer.unref === 'function') deferredTimer.unref();
}

function flushDeferredWrites() {
  const pending = takeDeferredPatch();
  if (!pending) return;
  writeState(pending);
}

/** Полная замена состояния: нужна восстановлению резервной копии. */
function replaceState(value) {
  takeDeferredPatch();
  const next = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const file = statePath();
  cache = null;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  const json = JSON.stringify(next, null, 2);
  fs.writeFileSync(tmp, json, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* Windows и файловые системы без прав доступа */
  }
  updateCache(file, JSON.parse(json), { clone: false });
}

if (typeof app?.on === 'function') {
  app.on('before-quit', flushDeferredWrites);
  app.on('will-quit', flushDeferredWrites);
}

module.exports = {
  readState,
  readStateField,
  writeState,
  writeStateDeferred,
  flushDeferredWrites,
  replaceState,
  statePath,
};
