'use strict';

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_REGISTRY_URL, LIMITS } = require('./constants');

/**
 * Состояние плагинов.
 *
 * Отдельный файл, а не octo-state.json: установленные плагины, их разрешения
 * и настройки не должны теряться при сбросе настроек окна.
 */

const SCHEMA = 1;
const STATE_FILE = 'plugins-state.json';
const REGISTRY_CACHE_FILE = 'plugins-registry.json';
const PLUGINS_DIR = 'plugins';
const SAFE_PLUGIN_ID_RE = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;

const DEFAULT_SETTINGS = {
  autoUpdate: true,
  updateIntervalHours: 6,
  registryUrl: DEFAULT_REGISTRY_URL,
  // Дополнительные каталоги рядом с официальным (до трёх).
  registryUrls: [],
  developerMode: false,
  devDirs: [],
};

function baseDir() {
  if (app && typeof app.getPath === 'function') return app.getPath('userData');
  return process.env.OCTO_USER_DATA || '';
}

function statePath() {
  return path.join(baseDir(), STATE_FILE);
}

function registryCachePath() {
  return path.join(baseDir(), REGISTRY_CACHE_FILE);
}

function isSafePluginId(id) {
  return typeof id === 'string' && id.length <= 64 && SAFE_PLUGIN_ID_RE.test(id);
}

function pluginsDir() {
  return path.join(baseDir(), PLUGINS_DIR);
}

function pluginDir(id) {
  return path.join(api.pluginsDir(), id);
}

function versionsDir(id) {
  return path.join(api.pluginsDir(), '.versions', id);
}

function pluginDataDir(id) {
  if (!isSafePluginId(id)) {
    throw new Error('Некорректный идентификатор плагина для папки данных');
  }
  return path.join(api.pluginsDir(), '.data', id);
}

function pluginStorageDir() {
  return path.join(api.pluginsDir(), '.storage');
}

function pluginStoragePath(id) {
  if (!isSafePluginId(id)) {
    throw new Error('Некорректный идентификатор плагина для хранилища');
  }
  return path.join(pluginStorageDir(), `${id}.json`);
}

function ensureDirs() {
  fs.mkdirSync(pluginsDir(), { recursive: true });
}

let stateCache = null;
let registryCache = null;

function statFile(file) {
  try {
    const stat = fs.statSync(file);
    return { mtimeMs: stat.mtimeMs, size: stat.size };
  } catch {
    return null;
  }
}

function cacheMatches(cache, file, stat) {
  if (!cache || cache.file !== file) return false;
  if (!stat) return cache.missing === true;
  return !cache.missing && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size;
}

function makeCacheEntry(file, stat, data) {
  return stat
    ? { file, missing: false, mtimeMs: stat.mtimeMs, size: stat.size, data: structuredClone(data) }
    : { file, missing: true, mtimeMs: 0, size: 0, data: structuredClone(data) };
}

function backupCorruptFile(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size === 0) return;
    const backup = `${file}.corrupt-${Date.now()}`;
    fs.copyFileSync(file, backup);
  } catch {
    /* резервная копия битого файла опциональна */
  }
}

function readJson(file, fallback, { backupOnCorrupt = false } = {}) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return fallback;
  }
  try {
    return JSON.parse(text);
  } catch {
    if (backupOnCorrupt && text.trim()) backupCorruptFile(file);
    return fallback;
  }
}

function writeJson(file, value, { mode = 0o600 } = {}) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode });
    try {
      fs.chmodSync(tmp, mode);
    } catch {
      /* Windows и файловые системы без прав доступа */
    }
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* временный файл мог не создаться */
    }
    if (process.env.OCTO_DEBUG) console.warn('[octo] plugins state write failed:', err.message);
    return false;
  }
}

function normalizeState(raw) {
  const plugins = {};
  if (raw && typeof raw.plugins === 'object' && raw.plugins && !Array.isArray(raw.plugins)) {
    for (const [key, value] of Object.entries(raw.plugins)) {
      if (!isSafePluginId(key) || !isPlainObject(value)) continue;
      plugins[key] = value;
    }
  }
  const settings = {
    ...DEFAULT_SETTINGS,
    ...(raw && typeof raw.settings === 'object' && raw.settings ? raw.settings : {}),
  };
  delete settings.allowUnsigned;
  delete settings.requireSignatures;

  settings.autoUpdate = settings.autoUpdate === true;
  const interval = Number(settings.updateIntervalHours);
  settings.updateIntervalHours = [0, 1, 6, 24].includes(interval)
    ? interval
    : DEFAULT_SETTINGS.updateIntervalHours;
  settings.registryUrl =
    typeof settings.registryUrl === 'string' && settings.registryUrl.trim()
      ? settings.registryUrl.trim()
      : DEFAULT_SETTINGS.registryUrl;

  const urls = Array.isArray(settings.registryUrls) ? settings.registryUrls : [];
  settings.registryUrls = urls
    .filter((url) => typeof url === 'string' && url.trim())
    .map((url) => url.trim())
    .filter((url, index, list) => list.indexOf(url) === index && url !== settings.registryUrl)
    .slice(0, 3);

  settings.developerMode = settings.developerMode === true;
  const devDirs = Array.isArray(settings.devDirs) ? settings.devDirs : [];
  settings.devDirs = devDirs
    .filter((dir) => typeof dir === 'string' && dir.trim())
    .map((dir) => dir.trim())
    .filter((dir, index, list) => list.indexOf(dir) === index)
    .slice(0, 16);

  return { schema: SCHEMA, settings, plugins };
}

function readCached() {
  const file = api.statePath();
  const stat = statFile(file);
  if (cacheMatches(stateCache, file, stat)) return stateCache.data;
  const normalized = normalizeState(stat ? readJson(file, {}, { backupOnCorrupt: true }) : {});
  stateCache = makeCacheEntry(file, stat, normalized);
  return stateCache.data;
}

function read() {
  return structuredClone(readCached());
}

function write(state) {
  const file = api.statePath();
  const payload = normalizeState(state);
  if (writeJson(file, payload, { mode: 0o600 })) {
    const stat = statFile(file);
    stateCache = stat ? makeCacheEntry(file, stat, payload) : null;
    return true;
  }
  stateCache = null;
  return false;
}

function getSettings() {
  const settings = readCached().settings;
  return {
    ...settings,
    registryUrls: [...settings.registryUrls],
    devDirs: [...settings.devDirs],
  };
}

function saveSettings(patch) {
  const state = read();
  state.settings = { ...state.settings, ...patch };
  write(state);
  return getSettings();
}

function list() {
  return Object.values(readCached().plugins).map((entry) => structuredClone(entry));
}

function get(id) {
  const entry = Object.hasOwn(readCached().plugins, id) ? readCached().plugins[id] : null;
  return entry ? structuredClone(entry) : null;
}

function set(record) {
  if (!record || !isSafePluginId(record.id)) return false;
  const state = read();
  state.plugins[record.id] = record;
  return write(state);
}

/** Точечно обновляет указанные поля записи плагина, не затирая соседние поля. */
function patch(id, fields) {
  if (!isSafePluginId(id) || !fields || typeof fields !== 'object') return null;
  const state = read();
  const current = Object.hasOwn(state.plugins, id) ? state.plugins[id] : null;
  if (!current) return null;
  const next = { ...current, ...fields };
  state.plugins[id] = next;
  if (!write(state)) return null;
  return structuredClone(next);
}

function remove(id) {
  if (!isSafePluginId(id)) return false;
  const state = read();
  if (!Object.hasOwn(state.plugins, id)) return false;
  delete state.plugins[id];
  return write(state);
}

function readRegistryCache() {
  const file = api.registryCachePath();
  const stat = statFile(file);
  if (cacheMatches(registryCache, file, stat)) {
    return registryCache.data ? structuredClone(registryCache.data) : null;
  }
  const raw = stat ? readJson(file, null) : null;
  const valid = raw && typeof raw === 'object' && Array.isArray(raw.plugins) ? raw : null;
  registryCache = makeCacheEntry(file, stat, valid);
  return valid ? structuredClone(valid) : null;
}

function writeRegistryCache(value) {
  const file = api.registryCachePath();
  if (writeJson(file, value)) {
    const stat = statFile(file);
    const valid = value && typeof value === 'object' && Array.isArray(value.plugins) ? value : null;
    registryCache = stat ? makeCacheEntry(file, stat, valid) : null;
  } else {
    registryCache = null;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readPluginStorage(id, legacyStorage) {
  if (!isSafePluginId(id)) return {};
  const file = pluginStoragePath(id);
  if (fs.existsSync(file)) {
    const parsed = readJson(file, null, { backupOnCorrupt: true });
    if (isPlainObject(parsed)) return parsed;
    return {};
  }
  if (isPlainObject(legacyStorage) && Object.keys(legacyStorage).length > 0) {
    const cloned = structuredClone(legacyStorage);
    writePluginStorage(id, cloned);
    return cloned;
  }
  return {};
}

function writePluginStorage(id, data) {
  if (!isSafePluginId(id)) return false;
  const file = pluginStoragePath(id);
  const payload = isPlainObject(data) ? data : {};
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      /* Windows и файловые системы без прав доступа */
    }
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* временный файл мог не создаться */
    }
    if (process.env.OCTO_DEBUG) console.warn('[octo] plugin storage write failed:', err.message);
    return false;
  }
}

function pluginStorageBytes(id, legacyStorage) {
  if (!isSafePluginId(id)) return 0;
  try {
    const stat = fs.statSync(pluginStoragePath(id));
    if (stat.isFile()) return stat.size;
  } catch {
    /* отдельного файла ещё нет — проверяем legacy inline */
  }
  if (isPlainObject(legacyStorage) && Object.keys(legacyStorage).length > 0) {
    try {
      return Buffer.byteLength(JSON.stringify(legacyStorage), 'utf8');
    } catch {
      return 0;
    }
  }
  return 0;
}

function removePluginStorage(id) {
  if (!isSafePluginId(id)) return false;
  const root = pluginStorageDir();
  const target = pluginStoragePath(id);
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  try {
    fs.rmSync(target, { force: true });
    return true;
  } catch {
    return false;
  }
}

function removePluginDataDir(id) {
  if (!isSafePluginId(id)) return false;
  const root = path.join(api.pluginsDir(), '.data');
  const target = pluginDataDir(id);
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  try {
    fs.rmSync(target, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/** Удаляет папку плагина, историю версий, файлы и хранилище без выхода за пределы plugins/. */
function removePluginDir(id) {
  if (!isSafePluginId(id)) return false;
  const target = api.pluginDir(id);
  const root = api.pluginsDir();
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  try {
    fs.rmSync(target, { recursive: true, force: true });
    fs.rmSync(api.versionsDir(id), { recursive: true, force: true });
    removePluginDataDir(id);
    removePluginStorage(id);
    return true;
  } catch {
    return false;
  }
}

function stats() {
  return {
    installed: Object.keys(readCached().plugins).length,
    limit: LIMITS.maxPlugins,
  };
}

function resetCacheForTests() {
  stateCache = null;
  registryCache = null;
}

const api = {
  SCHEMA,
  DEFAULT_SETTINGS,
  statePath,
  registryCachePath,
  pluginsDir,
  pluginDir,
  versionsDir,
  isSafePluginId,
  pluginDataDir,
  pluginStorageDir,
  pluginStoragePath,
  readPluginStorage,
  writePluginStorage,
  pluginStorageBytes,
  removePluginStorage,
  removePluginDataDir,
  ensureDirs,
  read,
  write,
  getSettings,
  saveSettings,
  list,
  get,
  set,
  patch,
  remove,
  readRegistryCache,
  writeRegistryCache,
  removePluginDir,
  stats,
  resetCacheForTests,
};

module.exports = api;
