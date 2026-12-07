'use strict';

const { session } = require('electron');
const { isSemver, isAllowedNetworkHost, compareVersions } = require('./manifest');
const { normalizePermissions } = require('./permissions');
const { fetchWithSafeRedirects, isLoopbackHost, readResponseLimited } = require('./net-guard');
const logger = require('../logger');

/**
 * Проверка обновлений плагинов из GitHub Releases и произвольных HTTPS JSON,
 * а также разрешение прямых ссылок для установки.
 *
 * Работает через отдельную эфемерную сессию без cookies и доступа к TikTok.
 */

const GITHUB_REPO_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?\/[a-zA-Z0-9._-]{1,100}$/;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_CUSTOM_JSON_BYTES = 256 * 1024;

let updaterSession = null;

function getSession() {
  if (updaterSession) return updaterSession;
  if (!session || typeof session.fromPartition !== 'function') return null;
  updaterSession = session.fromPartition('octo-plugin-updater', { cache: false });
  updaterSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  return updaterSession;
}

function githubApiBase() {
  return (process.env.OCTO_GITHUB_API_BASE || 'https://api.github.com').replace(/\/$/, '');
}

function isAllowedUpdateUrl(raw, { allowLocal = false } = {}) {
  try {
    const url = new URL(String(raw || '').trim());
    if (url.protocol === 'https:') {
      return isAllowedNetworkHost(url.hostname, { allowDevHosts: allowLocal });
    }
    if (allowLocal && url.protocol === 'http:' && isLoopbackHost(url.hostname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function fetchText(
  url,
  { maxBytes = MAX_JSON_BYTES, accept = 'application/json', allowLocal = false } = {},
) {
  if (!isAllowedUpdateUrl(url, { allowLocal })) {
    throw new Error('Недопустимый адрес обновления');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const ses = getSession();
    const doFetch = ses ? ses.fetch.bind(ses) : globalThis.fetch;
    const { response } = await fetchWithSafeRedirects(doFetch, url, {
      isUrlAllowed: (u) => isAllowedUpdateUrl(u.href, { allowLocal }),
      allowLocal,
      signal: controller.signal,
      headers: {
        Accept: accept,
        'User-Agent': 'TikTok-Octo-Plugin-Updater',
      },
    });
    if (!response.ok) {
      const error = new Error(`Сервер обновлений ответил ${response.status}`);
      error.status = response.status;
      throw error;
    }
    const buf = await readResponseLimited(response, maxBytes, 'Ответ обновлений слишком большой');
    return buf.toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

function matchGlobLinear(pattern, input) {
  const p = String(pattern || '').toLowerCase();
  const s = String(input || '').toLowerCase();
  let pi = 0;
  let si = 0;
  let starIdx = -1;
  let matchIdx = 0;
  while (si < s.length) {
    if (pi < p.length && p[pi] === s[si]) {
      pi += 1;
      si += 1;
    } else if (pi < p.length && p[pi] === '*') {
      starIdx = pi;
      matchIdx = si;
      pi += 1;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx += 1;
      si = matchIdx;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === '*') pi += 1;
  return pi === p.length;
}

function parseVersionFromTag(tag) {
  const cleaned = String(tag || '')
    .trim()
    .replace(/^v(?=\d)/i, '');
  return isSemver(cleaned) ? cleaned : '';
}

function pickReleaseAsset(assets, assetPattern) {
  if (!Array.isArray(assets) || !assets.length) return null;
  const pattern =
    typeof assetPattern === 'string' && assetPattern.trim()
      ? assetPattern.trim().toLowerCase()
      : '';
  const candidates = assets.filter((item) => {
    const name = String(item?.name || '').toLowerCase();
    return name.endsWith('.octoplugin') || name.endsWith('.zip');
  });
  if (!candidates.length) return null;

  if (pattern) {
    let matched = null;
    if (pattern.includes('*')) {
      matched = candidates.find((item) => matchGlobLinear(pattern, String(item.name || '')));
    } else {
      matched = candidates.find((item) =>
        String(item.name || '')
          .toLowerCase()
          .includes(pattern),
      );
    }
    return matched || null;
  }
  const octoPkg = candidates.find((item) =>
    String(item.name || '')
      .toLowerCase()
      .endsWith('.octoplugin'),
  );
  return octoPkg || candidates[0];
}

function extractSha256FromText(text, assetName) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    const m = /^([a-f0-9]{64})(?:\s+\*?(.+))?$/i.exec(line);
    if (!m) continue;
    const rawFile = m[2] ? m[2].trim().replace(/\\/g, '/') : '';
    if (!rawFile || rawFile === assetName || rawFile.endsWith(`/${assetName}`)) {
      return m[1].toLowerCase();
    }
  }
  if (lines.length === 1 && !/\s/.test(lines[0])) {
    const single = /^([a-f0-9]{64})$/i.exec(lines[0]);
    if (single) return single[1].toLowerCase();
  }
  return '';
}

async function tryFetchAssetSha256(assets, assetName, { allowLocal = false } = {}) {
  if (!Array.isArray(assets) || !assetName) return '';
  const lowerAsset = assetName.toLowerCase();
  const checksumAsset =
    assets.find((item) => String(item?.name || '').toLowerCase() === `${lowerAsset}.sha256`) ||
    assets.find((item) => {
      const n = String(item?.name || '').toLowerCase();
      return n === 'checksums.txt' || n === 'sha256sums' || n === 'sha256sums.txt';
    });
  if (!checksumAsset?.browser_download_url) return '';
  const text = await fetchText(checksumAsset.browser_download_url, {
    maxBytes: 64 * 1024,
    accept: 'text/plain',
    allowLocal,
  });
  return extractSha256FromText(text, assetName);
}

async function fetchGitHubRelease(
  { github, assetPattern = '', prerelease = false },
  { allowLocal = false } = {},
) {
  if (typeof github !== 'string' || !GITHUB_REPO_RE.test(github.trim())) {
    throw new Error('Некорректный репозиторий GitHub (ожидается owner/repo)');
  }
  const repo = github.trim();
  const base = githubApiBase();
  const baseIsLocal = isAllowedUpdateUrl(base, {
    allowLocal: allowLocal || process.env.OCTO_E2E === '1',
  });
  if (!baseIsLocal) throw new Error('Недопустимый базовый адрес GitHub API');

  const endpoint = prerelease
    ? `${base}/repos/${repo}/releases?per_page=10`
    : `${base}/repos/${repo}/releases/latest`;
  const text = await fetchText(endpoint, {
    maxBytes: MAX_JSON_BYTES,
    accept: 'application/vnd.github+json',
    allowLocal: allowLocal || process.env.OCTO_E2E === '1',
  });
  const parsed = JSON.parse(text);
  let release = null;
  if (Array.isArray(parsed)) {
    const valid = parsed
      .filter((item) => item && !item.draft)
      .map((item) => ({ item, ver: parseVersionFromTag(item.tag_name || item.name) }))
      .filter((entry) => Boolean(entry.ver))
      .sort((a, b) => compareVersions(b.ver, a.ver));
    release = valid[0]?.item || parsed.find((item) => item && !item.draft) || null;
  } else {
    release = parsed;
  }
  if (!release || typeof release !== 'object') {
    throw new Error('Релизы GitHub не найдены');
  }

  const version = parseVersionFromTag(release.tag_name || release.name);
  if (!version) {
    throw new Error(`В релизе GitHub некорректная версия: ${String(release.tag_name || '')}`);
  }

  const asset = pickReleaseAsset(release.assets, assetPattern);
  if (!asset || !asset.browser_download_url) {
    throw new Error('В релизе GitHub не найден файл .octoplugin');
  }
  const dlLocal = allowLocal || process.env.OCTO_E2E === '1';
  if (!isAllowedUpdateUrl(asset.browser_download_url, { allowLocal: dlLocal })) {
    throw new Error('Недопустимая ссылка на пакет в релизе GitHub');
  }

  const sha256 = await tryFetchAssetSha256(release.assets, asset.name, { allowLocal: dlLocal });

  return {
    version,
    minAppVersion: '0.0.0',
    download: String(asset.browser_download_url),
    sha256,
    size: Math.max(0, Number(asset.size) || 0),
    publishedAt: typeof release.published_at === 'string' ? release.published_at.slice(0, 40) : '',
    changelog: typeof release.body === 'string' ? release.body.trim().slice(0, 4000) : '',
    releaseUrl:
      typeof release.html_url === 'string' && /^https:\/\//i.test(release.html_url)
        ? release.html_url
        : '',
    permissions: [],
    networkHosts: [],
    sourceType: 'github',
  };
}

function normalizeJsonRelease(rawInput, { allowLocal = false } = {}) {
  const raw =
    rawInput &&
    typeof rawInput === 'object' &&
    rawInput.latest &&
    typeof rawInput.latest === 'object'
      ? rawInput.latest
      : rawInput;
  if (!raw || typeof raw !== 'object') throw new Error('Файл обновлений: ожидается JSON-объект');
  const version = parseVersionFromTag(raw.version);
  if (!version) throw new Error('Файл обновлений: некорректная SemVer-версия');
  const rawUrl =
    typeof raw.download === 'string' ? raw.download : typeof raw.url === 'string' ? raw.url : '';
  const download = rawUrl.trim();
  if (!isAllowedUpdateUrl(download, { allowLocal })) {
    throw new Error('Файл обновлений: некорректный URL пакета');
  }
  const sha256 =
    typeof raw.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(raw.sha256.trim())
      ? raw.sha256.trim().toLowerCase()
      : '';
  const minAppVersion =
    typeof raw.minAppVersion === 'string' && isSemver(raw.minAppVersion.trim())
      ? raw.minAppVersion.trim()
      : '0.0.0';
  const permissions = normalizePermissions(raw.permissions);
  const networkHosts = Array.isArray(raw.networkHosts)
    ? raw.networkHosts
        .filter((host) => isAllowedNetworkHost(host, { allowDevHosts: allowLocal }))
        .map((host) => String(host).trim().toLowerCase())
        .slice(0, 30)
    : [];

  return {
    version,
    minAppVersion,
    download,
    sha256,
    size: Math.max(0, Number(raw.size) || 0),
    publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt.slice(0, 40) : '',
    changelog: typeof raw.changelog === 'string' ? raw.changelog.trim().slice(0, 4000) : '',
    releaseUrl:
      typeof raw.releaseUrl === 'string' && /^https:\/\//i.test(raw.releaseUrl)
        ? raw.releaseUrl
        : '',
    permissions,
    networkHosts,
    sourceType: 'url',
  };
}

async function fetchJsonUpdate(url, { allowLocal = false } = {}) {
  const effectiveLocal = allowLocal || process.env.OCTO_E2E === '1';
  const text = await fetchText(url, {
    maxBytes: MAX_CUSTOM_JSON_BYTES,
    accept: 'application/json',
    allowLocal: effectiveLocal,
  });
  const parsed = JSON.parse(text);
  return normalizeJsonRelease(parsed, { allowLocal: effectiveLocal });
}

async function checkRecordUpdate(record, { allowLocal = false } = {}) {
  const spec = record?.manifest?.update;
  if (!spec || typeof spec !== 'object') return null;
  try {
    let release = null;
    if (spec.type === 'github' && spec.github) {
      release = await fetchGitHubRelease(spec, { allowLocal });
    } else if (spec.type === 'url' && spec.url) {
      release = await fetchJsonUpdate(spec.url, { allowLocal });
    }
    if (!release) return null;
    return { ...release, pluginId: record.id };
  } catch (err) {
    logger.debug('plugin-updater', 'check failed', {
      id: record.id,
      type: spec.type,
      error: err?.message,
    });
    return null;
  }
}

async function resolveInstallUrl(rawInput, { allowLocal = false } = {}) {
  const text = String(rawInput || '').trim();
  if (!text) throw new Error('Укажите ссылку на плагин или GitHub-репозиторий');

  // Короткий формат owner/repo.
  if (GITHUB_REPO_RE.test(text) && !text.includes('://')) {
    const release = await fetchGitHubRelease({ github: text }, { allowLocal });
    return { download: release.download, sha256: release.sha256, sourceType: 'github', release };
  }

  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error('Некорректная ссылка');
  }

  const effectiveLocal = allowLocal || process.env.OCTO_E2E === '1';
  if (!isAllowedUpdateUrl(url.href, { allowLocal: effectiveLocal })) {
    throw new Error('Разрешены только публичные https-ссылки');
  }

  const lowerPath = url.pathname.toLowerCase();
  if (
    url.hostname.toLowerCase() === 'github.com' &&
    !lowerPath.endsWith('.octoplugin') &&
    !lowerPath.endsWith('.zip')
  ) {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const repoName = parts[1].replace(/\.git$/i, '');
      const repo = `${parts[0]}/${repoName}`;
      if (GITHUB_REPO_RE.test(repo)) {
        const release = await fetchGitHubRelease({ github: repo }, { allowLocal: effectiveLocal });
        return {
          download: release.download,
          sha256: release.sha256,
          sourceType: 'github',
          release,
        };
      }
    }
  }

  if (lowerPath.endsWith('.json')) {
    const release = await fetchJsonUpdate(url.href, { allowLocal: effectiveLocal });
    return { download: release.download, sha256: release.sha256, sourceType: 'url', release };
  }

  return { download: url.href, sha256: '', sourceType: 'url', release: null };
}

module.exports = {
  isAllowedUpdateUrl,
  parseVersionFromTag,
  fetchGitHubRelease,
  fetchJsonUpdate,
  checkRecordUpdate,
  resolveInstallUrl,
  normalizeJsonRelease,
};
