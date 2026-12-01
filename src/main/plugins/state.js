'use strict';

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_REGISTRY_URL, LIMITS } = require('./constants');
const { PUBLIC_KEYS } = require('./plugin-trust');

/**
 * Состояние плагинов.
 *
 * Отдельный файл, а не octo-state.json: установленные плагины, их отчёты
 * безопасности и настройки не должны теряться при сбросе настроек окна.
 */

const SCHEMA = 1;
const STATE_FILE = 'plugins-state.json';
const REGISTRY_CACHE_FILE = 'plugins-registry.json';
const PLUGINS_DIR = 'plugins';

const DEFAULT_SETTINGS = {
  autoUpdate: true,
  updateIntervalHours: 6,
  allowUnsigned: true,
  requireSignatures: false,
  registryUrl: DEFAULT_REGISTRY_URL,
  // Дополнительные каталоги рядом с официальным (до трёх).
  registryUrls: [],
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

function pluginsDir() {
  return path.join(baseDir(), PLUGINS_DIR);
}

function pluginDir(id) {
  return path.join(pluginsDir(), id);
}

function versionsDir(id) {
  return path.join(pluginsDir(), '.versions', id);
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

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] plugins state write failed:', err.message);
    return false;
  }
}

function normalizeState(raw) {
  const plugins = raw && typeof raw.plugins === 'object' && raw.plugins ? { ...raw.plugins } : {};
  const settings = {
    ...DEFAULT_SETTINGS,
    ...(raw && typeof raw.settings === 'object' && raw.settings ? raw.settings : {}),
  };

  settings.autoUpdate = settings.autoUpdate === true;
  settings.allowUnsigned = settings.allowUnsigned !== false;
  settings.requireSignatures = PUBLIC_KEYS.length > 0 && settings.requireSignatures === true;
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

  return { schema: SCHEMA, settings, plugins };
}

function readCached() {
  const file = api.statePath();
  const stat = statFile(file);
  if (cacheMatches(stateCache, file, stat)) return stateCache.data;
  const normalized = normalizeState(stat ? readJson(file, {}) : {});
  stateCache = makeCacheEntry(file, stat, normalized);
  return stateCache.data;
}

function read() {
  return structuredClone(readCached());
}

function write(state) {
  const file = api.statePath();
  const payload = normalizeState(state);
  if (writeJson(file, payload)) {
    const stat = statFile(file);
    stateCache = stat ? makeCacheEntry(file, stat, payload) : null;
  } else {
    stateCache = null;
  }
}

function getSettings() {
  const settings = readCached().settings;
  return { ...settings, registryUrls: [...settings.registryUrls] };
}

function saveSettings(patch) {
  const state = read();
  state.settings = { ...state.settings, ...patch };
  if (PUBLIC_KEYS.length === 0) state.settings.requireSignatures = false;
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
  if (!record || typeof record.id !== 'string') return;
  const state = read();
  state.plugins[record.id] = record;
  write(state);
}

/** Точечно обновляет указанные поля записи плагина, не затирая соседние поля. */
function patch(id, fields) {
  if (typeof id !== 'string' || !id || !fields || typeof fields !== 'object') return null;
  const state = read();
  const current = Object.hasOwn(state.plugins, id) ? state.plugins[id] : null;
  if (!current) return null;
  const next = { ...current, ...fields };
  state.plugins[id] = next;
  write(state);
  return structuredClone(next);
}

function remove(id) {
  const state = read();
  if (!Object.hasOwn(state.plugins, id)) return false;
  delete state.plugins[id];
  write(state);
  return true;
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

/** Удаляет папку плагина без выхода за пределы plugins/. */
function removePluginDir(id) {
  const target = pluginDir(id);
  const root = pluginsDir();
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  try {
    fs.rmSync(target, { recursive: true, force: true });
    fs.rmSync(versionsDir(id), { recursive: true, force: true });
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
