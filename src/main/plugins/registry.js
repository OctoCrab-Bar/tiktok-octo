'use strict';

const fs = require('node:fs');
const { session } = require('electron');
const state = require('./state');
const { compareVersions, isSemver, isAllowedNetworkHost } = require('./manifest');
const { normalizePermissions } = require('./permissions');
const { verifySignature } = require('./signature');
const { fetchWithSafeRedirects, isLoopbackHost, readResponseLimited } = require('./net-guard');
const { LIMITS } = require('./constants');

/**
 * Каталог плагинов.
 *
 * registry.json — обычный JSON в GitHub (или на своём сервере). Приложение
 * кеширует его, проверяет схему, хеши и (если есть) подписи. Сеть для
 * каталога не даёт доступа к сессии TikTok: отдельная сессия без cookies.
 */

const ID_RE = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;

let netSession = null;
let cache = null;

function getSession() {
  if (netSession) return netSession;
  netSession = session.fromPartition('octo-plugin-registry', { cache: false });
  netSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  return netSession;
}

function isLocalAllowed() {
  if (process.env.OCTO_E2E === '1' || Boolean(process.env.OCTO_PLUGIN_DEV_DIR)) return true;
  try {
    return state.getSettings().developerMode === true;
  } catch {
    return false;
  }
}

function isAllowedHttpsUrl(raw) {
  if (typeof raw !== 'string') return false;
  try {
    const url = new URL(raw.trim());
    return (
      url.protocol === 'https:' && isAllowedNetworkHost(url.hostname, { allowDevHosts: false })
    );
  } catch {
    return false;
  }
}

function isAllowedRegistryUrl(raw, { allowLocal } = {}) {
  try {
    const url = new URL(raw);
    const localOk = allowLocal !== undefined ? Boolean(allowLocal) : isLocalAllowed();
    if (url.protocol === 'https:') {
      return isAllowedNetworkHost(url.hostname, { allowDevHosts: localOk });
    }
    // Локальный реестр удобен для разработки и тестов.
    return localOk && url.protocol === 'http:' && isLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

function isAllowedDownloadUrl(raw) {
  return isAllowedRegistryUrl(raw);
}

function normalizeAuthor(raw) {
  if (typeof raw === 'string') return { name: raw.slice(0, 80), url: '' };
  if (!raw || typeof raw !== 'object') return { name: 'неизвестен', url: '' };
  return {
    name: typeof raw.name === 'string' ? raw.name.slice(0, 80) : 'неизвестен',
    url: typeof raw.url === 'string' && /^https:\/\//.test(raw.url) ? raw.url : '',
  };
}

function normalizeHosts(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((host) => isAllowedNetworkHost(host, { allowDevHosts: false }))
    .map((host) => host.trim().toLowerCase())
    .slice(0, 30);
}

function normalizeRelease(raw, pluginId) {
  if (!raw || typeof raw !== 'object') return null;
  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  if (!isSemver(version)) return null;

  const download = typeof raw.download === 'string' ? raw.download.trim() : '';
  if (!isAllowedDownloadUrl(download)) return null;

  const sha256 = typeof raw.sha256 === 'string' ? raw.sha256.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{64}$/.test(sha256)) return null;

  const signature = typeof raw.signature === 'string' ? raw.signature.trim().slice(0, 200) : '';
  const permissions = normalizePermissions(raw.permissions);
  const networkHosts = normalizeHosts(raw.networkHosts);
  if (permissions.includes('network') && networkHosts.length === 0) return null;

  return {
    pluginId,
    version,
    minAppVersion:
      typeof raw.minAppVersion === 'string' && isSemver(raw.minAppVersion)
        ? raw.minAppVersion
        : '0.0.0',
    download,
    sha256,
    signature,
    size: Math.max(0, Number(raw.size) || 0),
    publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt.slice(0, 40) : '',
    changelog: typeof raw.changelog === 'string' ? raw.changelog.slice(0, 4000) : '',
    permissions,
    networkHosts,
  };
}

function isAllowedIcon(raw) {
  if (typeof raw !== 'string') return false;
  const value = raw.trim();
  if (!value) return false;
  if (isAllowedRegistryUrl(value)) return true;
  return (
    value.length <= 32768 && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
  );
}

function normalizePlugin(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : '';
  if (!ID_RE.test(id) || id.length > 64) return null;

  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
  if (!name) return null;

  const releases = Array.isArray(raw.releases)
    ? raw.releases
        .map((release) => normalizeRelease(release, id))
        .filter(Boolean)
        .sort((left, right) => compareVersions(right.version, left.version))
    : [];
  if (!releases.length) return null;

  const latest = releases[0];
  return {
    id,
    name,
    registryUrl: typeof raw.registryUrl === 'string' ? raw.registryUrl.slice(0, 500) : '',
    registryLabel: typeof raw.registryLabel === 'string' ? raw.registryLabel.slice(0, 80) : '',
    author: normalizeAuthor(raw.author),
    description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 600) : '',
    homepage: isAllowedHttpsUrl(raw.homepage) ? raw.homepage.trim() : '',
    source: isAllowedHttpsUrl(raw.source) ? raw.source.trim() : '',
    license: typeof raw.license === 'string' ? raw.license.slice(0, 64) : 'UNLICENSED',
    categories: Array.isArray(raw.categories)
      ? raw.categories.filter((item) => typeof item === 'string').slice(0, 5)
      : [],
    icon: isAllowedIcon(raw.icon) ? raw.icon.trim() : '',
    screenshots: Array.isArray(raw.screenshots)
      ? raw.screenshots
          .filter((url) => isAllowedHttpsUrl(url))
          .map((url) => url.trim())
          .slice(0, 4)
      : [],
    releases,
    latest,
    // Необязательный счётчик установок: каталог может его не присылать.
    installs: Math.max(0, Math.round(Number(raw.installs) || 0)),
    verified: latest.signature ? verifySignature({ id, ...latest }) === 'verified' : false,
  };
}

function normalizeRegistry(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.plugins)) {
    throw new Error('Каталог: ожидается объект с массивом plugins');
  }
  if (raw.schema !== 1) throw new Error('Каталог: неподдерживаемая версия схемы');

  const plugins = [];
  const seen = new Set();
  for (const item of raw.plugins) {
    const plugin = normalizePlugin(item);
    if (!plugin || seen.has(plugin.id)) continue;
    seen.add(plugin.id);
    plugins.push(plugin);
  }

  return {
    schema: 1,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt.slice(0, 40) : '',
    plugins: plugins.sort((left, right) => left.name.localeCompare(right.name, 'ru')),
  };
}

function hostLabel(url) {
  try {
    return new URL(url).hostname.slice(0, 80) || 'каталог';
  } catch {
    return 'каталог';
  }
}

/** Текст каталога по адресу: общий путь для официального и дополнительных. */
async function fetchRegistryText(url) {
  const localOk = isLocalAllowed();
  if (!isAllowedRegistryUrl(url, { allowLocal: localOk })) {
    throw new Error('Некорректный адрес каталога');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const ses = getSession();
    const { response } = await fetchWithSafeRedirects(ses.fetch.bind(ses), url, {
      isUrlAllowed: (u) => isAllowedRegistryUrl(u.href, { allowLocal: localOk }),
      allowLocal: localOk,
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      const error = new Error(`Каталог ответил ${response.status}`);
      error.status = response.status;
      throw error;
    }
    const buf = await readResponseLimited(
      response,
      LIMITS.registryBytes,
      'Каталог слишком большой',
    );
    return buf.toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

async function readRegistryText(settings) {
  if (process.env.OCTO_PLUGIN_REGISTRY_FILE) {
    return fs.readFileSync(process.env.OCTO_PLUGIN_REGISTRY_FILE, 'utf8');
  }
  return fetchRegistryText(settings.registryUrl);
}

function loadCache() {
  if (cache) return cache;
  const saved = state.readRegistryCache();
  if (saved) {
    try {
      const plugins = normalizeRegistry(saved).plugins;
      const sources = [];
      const byCatalog = {};
      if (saved.byCatalog && typeof saved.byCatalog === 'object') {
        for (const [url, list] of Object.entries(saved.byCatalog)) {
          if (!Array.isArray(list)) continue;
          byCatalog[url] = normalizeRegistry({ schema: 1, plugins: list }).plugins.map(
            (plugin) => ({ ...plugin, registryUrl: plugin.registryUrl || url }),
          );
        }
      }
      for (const plugin of plugins) {
        const url = plugin.registryUrl || '';
        const label = plugin.registryLabel || 'официальный';
        if (!byCatalog[url]) byCatalog[url] = [];
        if (!byCatalog[url].some((item) => item.id === plugin.id)) byCatalog[url].push(plugin);
        let source = sources.find((entry) => entry.url === url);
        if (!source) {
          source = { url, label, count: 0 };
          sources.push(source);
        }
        source.count += 1;
      }
      cache = {
        status: 'stale',
        updatedAt: saved.updatedAt || '',
        fetchedAt: saved.fetchedAt || 0,
        error: '',
        warnings: [],
        sources,
        plugins,
        byCatalog,
      };
    } catch {
      cache = null;
    }
  }
  return cache;
}

function getCache() {
  return cache || loadCache();
}

/**
 * Загружает каталог. При ошибке возвращает кеш, если он есть.
 * @returns {Promise<{ ok: boolean, status: string, updatedAt: string, fetchedAt: number, error: string, plugins: object[] }>}
 */
async function load({ force = false, settings } = {}) {
  if (!force && cache && cache.status !== 'error' && Date.now() - cache.fetchedAt < 5 * 60 * 1000) {
    return { ...cache, ok: true };
  }

  const current = settings || state.getSettings();
  try {
    const text = await readRegistryText(current);
    const parsed = normalizeRegistry(JSON.parse(text));
    const fetchedAt = Date.now();
    const primaryUrl = process.env.OCTO_PLUGIN_REGISTRY_FILE
      ? process.env.OCTO_PLUGIN_REGISTRY_FILE
      : current.registryUrl;

    let plugins = parsed.plugins.map((plugin) => ({
      ...plugin,
      registryUrl: primaryUrl,
      registryLabel: 'официальный',
    }));
    const byCatalog = { [primaryUrl]: plugins };
    const sources = [{ url: primaryUrl, label: 'официальный', count: plugins.length }];
    const warnings = [];
    const known = new Set(plugins.map((plugin) => plugin.id));

    // Дополнительные каталоги не ломают основной: их ошибки — предупреждения.
    for (const url of (current.registryUrls || []).slice(0, 3)) {
      try {
        const extraText = await fetchRegistryText(url);
        const extra = normalizeRegistry(JSON.parse(extraText));
        const label = hostLabel(url);
        const allExtra = extra.plugins.map((plugin) => ({
          ...plugin,
          registryUrl: url,
          registryLabel: label,
        }));
        byCatalog[url] = allExtra;
        const added = allExtra.filter((plugin) => !known.has(plugin.id));
        for (const plugin of added) known.add(plugin.id);
        plugins = plugins.concat(added);
        sources.push({ url, label, count: added.length });
      } catch (err) {
        warnings.push(`${hostLabel(url)}: ${err.message}`);
      }
    }

    cache = {
      status: 'ready',
      updatedAt: parsed.updatedAt,
      fetchedAt,
      error: '',
      warnings,
      sources,
      plugins,
      byCatalog,
    };
    const stripLatest = (list) =>
      list.map((plugin) => ({ ...plugin, latest: undefined, releases: plugin.releases }));
    state.writeRegistryCache({
      schema: 1,
      updatedAt: parsed.updatedAt,
      fetchedAt,
      plugins: stripLatest(plugins),
      byCatalog: Object.fromEntries(
        Object.entries(byCatalog).map(([url, list]) => [url, stripLatest(list)]),
      ),
    });
    return { ...cache, ok: true };
  } catch (err) {
    const fallback = getCache();
    if (fallback) {
      cache = {
        ...fallback,
        status: 'stale',
        // 404 означает «каталог ещё не опубликован», а не ошибку сети.
        error: err.status === 404 ? '' : err.message,
      };
      return { ...cache, ok: true };
    }
    const empty = err.status === 404;
    cache = {
      status: empty ? 'empty' : 'error',
      updatedAt: '',
      fetchedAt: Date.now(),
      error: empty ? '' : err.message,
      plugins: [],
    };
    return { ...cache, ok: empty };
  }
}

function find(id, registryUrl = '') {
  const current = getCache();
  if (!current) return null;
  if (registryUrl) {
    const bucket = current.byCatalog?.[registryUrl];
    if (Array.isArray(bucket)) {
      return bucket.find((plugin) => plugin.id === id) || null;
    }
    return (
      current.plugins.find((plugin) => plugin.id === id && plugin.registryUrl === registryUrl) ||
      null
    );
  }
  return current.plugins.find((plugin) => plugin.id === id) || null;
}

function latestRelease(plugin) {
  return plugin?.latest || null;
}

function releaseSignature(release) {
  return verifySignature({
    id: release.pluginId,
    version: release.version,
    sha256: release.sha256,
    signature: release.signature,
  });
}

function reset() {
  cache = null;
  try {
    fs.rmSync(state.registryCachePath(), { force: true });
  } catch {
    /* кеш на диске мог отсутствовать */
  }
}

module.exports = {
  isAllowedRegistryUrl,
  isAllowedDownloadUrl,
  normalizeRegistry,
  load,
  getCache,
  find,
  latestRelease,
  releaseSignature,
  reset,
};
