'use strict';

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const logger = require('./logger');

const FILE = 'octo-state.json';

let cache = null;

function statePath() {
  return path.join(app.getPath('userData'), FILE);
}

function updateCache(file, data) {
  try {
    const stat = fs.statSync(file, { bigint: true });
    cache = {
      file,
      ino: stat.ino,
      mtimeNs: stat.mtimeNs,
      size: stat.size,
      data: structuredClone(data),
    };
  } catch {
    cache = null;
  }
}

function readState() {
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
    return structuredClone(cache.data);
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
    return structuredClone(parsed);
  } catch {
    cache = null;
    return {};
  }
}

function writeState(patch) {
  const file = statePath();
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const next = { ...readState(), ...patch };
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
    updateCache(file, JSON.parse(json));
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

/** Полная замена состояния: нужна восстановлению резервной копии. */
function replaceState(value) {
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
  updateCache(file, JSON.parse(json));
}

module.exports = { readState, writeState, replaceState, statePath };
