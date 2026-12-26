const CACHE_KEY = 'cache:github_releases';
const STALE_CACHE_KEY = 'cache:github_releases:stale';
const CACHE_TTL_SEC = 300;
const STALE_CACHE_TTL_SEC = 30 * 24 * 60 * 60;
const PRERELEASE_TAG_RE = /-(?:alpha|beta|rc|dev|pre|nightly)(?:[.\-]\d+)?$/i;

const MONTHS_RU = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

export function formatDateRu(isoDate) {
  if (!isoDate) return 'недавно';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return 'недавно';
  return `${d.getUTCDate()} ${MONTHS_RU[d.getUTCMonth()]}`;
}

function pickAssets(assets = []) {
  const find = (pred) => assets.find((a) => pred(String(a.name || '').toLowerCase())) || null;

  const winSetup = find(
    (n) => n.endsWith('.exe') && (n.includes('setup') || !n.includes('portable')),
  );
  const winPortable = find((n) => n.endsWith('.exe') && n.includes('portable'));
  const linuxAppImage = find((n) => n.endsWith('.appimage'));
  const linuxDeb = find((n) => n.endsWith('.deb'));
  const macDmg = find((n) => n.endsWith('.dmg'));
  const macZip = find((n) => n.endsWith('.zip') && (n.includes('mac') || n.includes('darwin')));

  return {
    windows: {
      ready: Boolean(winSetup || winPortable),
      setupUrl: winSetup?.browser_download_url || null,
      portableUrl: winPortable?.browser_download_url || null,
    },
    linux: {
      ready: Boolean(linuxAppImage || linuxDeb),
      appImageUrl: linuxAppImage?.browser_download_url || null,
      debUrl: linuxDeb?.browser_download_url || null,
    },
    macos: {
      ready: Boolean(macDmg || macZip),
      dmgUrl: macDmg?.browser_download_url || null,
      zipUrl: macZip?.browser_download_url || null,
    },
  };
}

function normalizeRelease(release, isBuilding = false) {
  const tag = release.tag_name || release.name || '';
  const version = tag.replace(/^v/i, '');
  const assets = pickAssets(release.assets);

  const statusOf = (ready) => {
    if (ready) return 'готово';
    return isBuilding ? 'собирается' : 'ожидается';
  };

  return {
    tag,
    version,
    name: release.name || (version ? `TikTok Octo ${version}` : 'TikTok Octo'),
    prerelease: Boolean(release.prerelease),
    publishedAt: release.published_at || release.created_at || null,
    dateRu: formatDateRu(release.published_at || release.created_at),
    htmlUrl: release.html_url,
    body: (release.body || '').trim(),
    assets,
    status: {
      windows: statusOf(assets.windows.ready),
      linux: statusOf(assets.linux.ready),
      macos: statusOf(assets.macos.ready),
    },
  };
}

function buildFallbackSnapshot(repo) {
  const htmlUrl = `https://github.com/${repo}/releases`;
  return {
    repo,
    latest: {
      tag: null,
      version: null,
      name: 'TikTok Octo',
      prerelease: false,
      publishedAt: null,
      dateRu: 'на GitHub',
      htmlUrl,
      body: 'Подробный список изменений доступен на странице релизов GitHub.',
      assets: {
        windows: { ready: false, setupUrl: null, portableUrl: null },
        linux: { ready: false, appImageUrl: null, debUrl: null },
        macos: { ready: false, dmgUrl: null, zipUrl: null },
      },
      status: { windows: 'на GitHub', linux: 'на GitHub', macos: 'на GitHub' },
    },
    prereleases: [],
    recent: [],
    fetchedAt: Date.now(),
    fallback: true,
  };
}

async function ghFetch(path, token = null) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'tiktok-octo-telegram-bot',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`https://api.github.com/${path}`, { headers });
  if (!res.ok) {
    if (token && (res.status === 401 || res.status === 403)) {
      return ghFetch(path, null);
    }
    throw new Error(`GitHub API ${path}: HTTP ${res.status}`);
  }
  return res.json();
}

function decodeXmlEntities(str) {
  return String(str || '').replace(
    /&(#x?[0-9a-f]+|lt|gt|amp|quot|apos|nbsp|mdash|ndash|laquo|raquo);/gi,
    (m, entity) => {
      const lower = entity.toLowerCase();
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';
      if (lower === 'amp') return '&';
      if (lower === 'quot') return '"';
      if (lower === 'apos') return "'";
      if (lower === 'nbsp') return ' ';
      if (lower === 'mdash') return '—';
      if (lower === 'ndash') return '–';
      if (lower === 'laquo') return '«';
      if (lower === 'raquo') return '»';
      if (lower.startsWith('#x')) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      if (lower.startsWith('#')) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return m;
    },
  );
}

function stripAtomHtml(escapedHtml) {
  const html = decodeXmlEntities(escapedHtml)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/(h[1-6]|p|li|ul|ol|div|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeXmlEntities(html)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseReleasesAtom(xml, repo) {
  const entries = [];
  const entryRe = /<entry>([\s\S]*?)<\/entry>/gi;
  let match;
  while ((match = entryRe.exec(String(xml || ''))) !== null) {
    const block = match[1];
    const linkMatch = block.match(/<link[^>]+href="([^"]*\/releases\/tag\/([^"]+))"/i);
    const idMatch = block.match(/<id>[^<]*\/([^/<]+)<\/id>/i);
    const rawTag = linkMatch?.[2] || idMatch?.[1] || '';
    let tag = rawTag;
    try {
      tag = decodeURIComponent(rawTag);
    } catch {
      tag = rawTag;
    }
    if (!tag) continue;
    const updatedMatch = block.match(/<updated>([^<]+)<\/updated>/i);
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const contentMatch = block.match(/<content[^>]*>([\s\S]*?)<\/content>/i);
    const version = tag.replace(/^v/i, '');
    entries.push({
      tag_name: tag,
      name: decodeXmlEntities(titleMatch?.[1] || '').trim() || `TikTok Octo ${version}`,
      prerelease: PRERELEASE_TAG_RE.test(tag),
      published_at: updatedMatch?.[1]?.trim() || null,
      html_url:
        linkMatch?.[1] || `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`,
      body: contentMatch ? stripAtomHtml(contentMatch[1]) : '',
      assets: [],
    });
  }
  return entries;
}

function parseExpandedAssetsHtml(html) {
  const assets = [];
  const seen = new Set();
  const hrefRe = /href="((?:https:\/\/github\.com)?\/[^"]+\/releases\/download\/[^"]+)"/gi;
  let match;
  while ((match = hrefRe.exec(String(html || ''))) !== null) {
    const rawHref = match[1];
    const fullUrl = rawHref.startsWith('http') ? rawHref : `https://github.com${rawHref}`;
    if (seen.has(fullUrl)) continue;
    seen.add(fullUrl);
    const rawName = fullUrl.split('/').pop()?.split('?')[0] || '';
    let name = rawName;
    try {
      name = decodeURIComponent(rawName);
    } catch {
      name = rawName;
    }
    if (name) {
      assets.push({ name, browser_download_url: fullUrl });
    }
  }
  return assets;
}

async function fetchReleaseSnapshotFromWeb(repo) {
  const headers = { 'User-Agent': 'tiktok-octo-telegram-bot' };
  const [latestRes, atomRes] = await Promise.all([
    fetch(`https://github.com/${repo}/releases/latest`, {
      redirect: 'manual',
      headers,
    }).catch(() => null),
    fetch(`https://github.com/${repo}/releases.atom`, { headers }).catch(() => null),
  ]);

  let latestTag = null;
  if (latestRes) {
    const targetUrl = latestRes.headers?.get?.('location') || latestRes.url || '';
    const tagMatch = targetUrl.match(/\/releases\/tag\/([^/?#]+)/i);
    if (tagMatch?.[1]) {
      try {
        latestTag = decodeURIComponent(tagMatch[1]);
      } catch {
        latestTag = tagMatch[1];
      }
    }
  }

  let atomEntries = [];
  if (atomRes?.ok) {
    const xml = await atomRes.text().catch(() => '');
    atomEntries = parseReleasesAtom(xml, repo);
  }

  if (!latestTag && atomEntries.length > 0) {
    const stableEntry = atomEntries.find((e) => !e.prerelease) || atomEntries[0];
    latestTag = stableEntry?.tag_name || null;
  }

  if (!latestTag) {
    const pkgRes = await fetch(`https://raw.githubusercontent.com/${repo}/main/package.json`, {
      headers,
    }).catch(() => null);
    if (pkgRes?.ok) {
      const pkg = await pkgRes.json().catch(() => null);
      const pkgVersion = typeof pkg?.version === 'string' ? pkg.version.trim() : '';
      if (/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(pkgVersion)) {
        const tag = `v${pkgVersion}`;
        return {
          repo,
          latest: {
            tag,
            version: pkgVersion,
            name: `TikTok Octo ${pkgVersion}`,
            prerelease: PRERELEASE_TAG_RE.test(pkgVersion),
            publishedAt: null,
            dateRu: 'актуальная',
            htmlUrl: `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`,
            body: 'Подробный список изменений доступен на странице релизов GitHub.',
            assets: {
              windows: { ready: false, setupUrl: null, portableUrl: null },
              linux: { ready: false, appImageUrl: null, debUrl: null },
              macos: { ready: false, dmgUrl: null, zipUrl: null },
            },
            status: { windows: 'на GitHub', linux: 'на GitHub', macos: 'на GitHub' },
          },
          prereleases: [],
          recent: [],
          fetchedAt: Date.now(),
          fallback: true,
        };
      }
    }
    return null;
  }

  const matchedEntry = atomEntries.find((e) => e.tag_name === latestTag);
  const assetsRes = await fetch(
    `https://github.com/${repo}/releases/expanded_assets/${encodeURIComponent(latestTag)}`,
    { headers },
  ).catch(() => null);
  const assetsOk = Boolean(assetsRes?.ok);
  const assetsHtml = assetsOk ? await assetsRes.text().catch(() => '') : '';
  const assets = assetsOk ? parseExpandedAssetsHtml(assetsHtml) : [];

  const baseRelease = matchedEntry
    ? { ...matchedEntry, assets }
    : {
        tag_name: latestTag,
        name: `TikTok Octo ${latestTag.replace(/^v/i, '')}`,
        prerelease: false,
        published_at: null,
        html_url: `https://github.com/${repo}/releases/tag/${encodeURIComponent(latestTag)}`,
        body: '',
        assets,
      };

  const latest = normalizeRelease(baseRelease, false);
  if (!assetsOk) {
    latest.status = { windows: 'на GitHub', linux: 'на GitHub', macos: 'на GitHub' };
  }

  const prereleases = atomEntries
    .filter((e) => e.prerelease)
    .slice(0, 5)
    .map((e) => normalizeRelease(e, false));
  const recent = atomEntries.slice(0, 5).map((e) => normalizeRelease(e, false));

  return {
    repo,
    latest,
    prereleases,
    recent,
    fetchedAt: Date.now(),
    fallback: !assetsOk,
  };
}

async function saveReleaseSnapshotCache(kv, snapshot) {
  if (!kv || !snapshot || !snapshot.latest?.version) return;
  const payload = JSON.stringify(snapshot);
  await kv.put(CACHE_KEY, payload, { expirationTtl: CACHE_TTL_SEC });
  if (!snapshot.fallback) {
    await kv.put(STALE_CACHE_KEY, payload, { expirationTtl: STALE_CACHE_TTL_SEC });
  }
}

/**
 * Получить актуальные релизы и статус сборок из GitHub с кэшем в KV.
 */
export async function getReleaseSnapshot(repo, kv, forceRefreshOrOptions = false, tokenArg = null) {
  const opts =
    typeof forceRefreshOrOptions === 'object' && forceRefreshOrOptions !== null
      ? forceRefreshOrOptions
      : { forceRefresh: Boolean(forceRefreshOrOptions), token: tokenArg };
  const forceRefresh = Boolean(opts.forceRefresh);
  const token = opts.token || tokenArg || null;

  if (!forceRefresh && kv) {
    const cached = await kv.get(CACHE_KEY, 'json');
    if (cached && cached.latest && cached.latest.version) {
      return cached;
    }
  }

  try {
    const [releasesRaw, runsRaw] = await Promise.all([
      ghFetch(`repos/${repo}/releases?per_page=10`, token),
      ghFetch(`repos/${repo}/actions/workflows/release.yml/runs?per_page=3`, token).catch(
        () => null,
      ),
    ]);

    const releases = Array.isArray(releasesRaw) ? releasesRaw.filter((r) => !r.draft) : [];
    const activeRun = runsRaw?.workflow_runs?.some(
      (run) => run.status === 'in_progress' || run.status === 'queued',
    );

    const stableRaw = releases.find((r) => !r.prerelease) || releases[0];
    if (stableRaw) {
      const latest = normalizeRelease(stableRaw, Boolean(activeRun));
      const prereleases = releases
        .filter((r) => r.prerelease)
        .slice(0, 5)
        .map((r) => normalizeRelease(r, Boolean(activeRun)));
      const recent = releases.slice(0, 5).map((r) => normalizeRelease(r, false));

      const snapshot = {
        repo,
        latest,
        prereleases,
        recent,
        fetchedAt: Date.now(),
        fallback: false,
      };

      await saveReleaseSnapshotCache(kv, snapshot);
      return snapshot;
    }
  } catch {
    // Пробуем резервный источник без ограничений REST API GitHub
  }

  const stale = kv ? await kv.get(STALE_CACHE_KEY, 'json') : null;

  try {
    const webSnapshot = await fetchReleaseSnapshotFromWeb(repo);
    if (webSnapshot?.latest?.version) {
      if (webSnapshot.fallback && stale?.latest?.version === webSnapshot.latest.version) {
        return { ...stale, fallback: true };
      }
      await saveReleaseSnapshotCache(kv, webSnapshot);
      return webSnapshot;
    }
  } catch {
    // Игнорируем ошибку резервного источника и отдаём последний кэш или заглушку
  }

  if (stale && stale.latest && stale.latest.version) {
    return { ...stale, fallback: true };
  }

  return buildFallbackSnapshot(repo);
}
