const CACHE_KEY = 'cache:github_releases';
const BADGES_CACHE_KEY = 'cache:client_badges';
const BADGES_PATH = 'src/main/badges.json';
const BADGES_COMMIT_MESSAGE = 'Конфигурация: обновить данные';
const ASSETS_COMMIT_MESSAGE = 'Конфигурация: обновить ресурсы';
const SAFE_BADGE_ASSET_PATH_RE = /^assets\/badges\/[a-z0-9._-]+\.(png|jpe?g|webp|gif)$/i;
const MAX_BADGES_PER_USER = 8;
const CACHE_TTL_SEC = 300;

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
  const tag = release.tag_name || 'v2.2.5';
  const version = tag.replace(/^v/i, '');
  const assets = pickAssets(release.assets);

  const statusOf = (ready) => {
    if (ready) return 'готово';
    return isBuilding ? 'собирается' : 'ожидается';
  };

  return {
    tag,
    version,
    name: release.name || `TikTok Octo ${version}`,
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
      tag: 'v2.2.5',
      version: '2.2.5',
      name: 'TikTok Octo 2.2.5',
      prerelease: false,
      publishedAt: null,
      dateRu: 'актуальная',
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

async function ghFetch(path) {
  const res = await fetch(`https://api.github.com/${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'tiktok-octo-telegram-bot',
    },
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${path}: HTTP ${res.status}`);
  }
  return res.json();
}

/**
 * Получить актуальные релизы и статус сборок из GitHub с кэшем в KV.
 */
export async function getReleaseSnapshot(repo, kv, forceRefresh = false) {
  if (!forceRefresh && kv) {
    const cached = await kv.get(CACHE_KEY, 'json');
    if (cached && cached.latest) {
      return cached;
    }
  }

  try {
    const [releasesRaw, runsRaw] = await Promise.all([
      ghFetch(`repos/${repo}/releases?per_page=10`),
      ghFetch(`repos/${repo}/actions/workflows/release.yml/runs?per_page=3`).catch(() => null),
    ]);

    const releases = Array.isArray(releasesRaw) ? releasesRaw.filter((r) => !r.draft) : [];
    const activeRun = runsRaw?.workflow_runs?.some(
      (run) => run.status === 'in_progress' || run.status === 'queued',
    );

    const stableRaw = releases.find((r) => !r.prerelease) || releases[0];
    if (!stableRaw) {
      return buildFallbackSnapshot(repo);
    }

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

    if (kv) {
      await kv.put(CACHE_KEY, JSON.stringify(snapshot), { expirationTtl: CACHE_TTL_SEC });
    }
    return snapshot;
  } catch {
    return buildFallbackSnapshot(repo);
  }
}

function encodeBase64Bytes(bytes) {
  let bin = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    bin += String.fromCharCode(...slice);
  }
  return btoa(bin);
}

function encodeBase64Utf8(str) {
  return encodeBase64Bytes(new TextEncoder().encode(str));
}

function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function ghHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'tiktok-octo-telegram-bot',
    'Content-Type': 'application/json',
  };
}

/**
 * Читает src/main/badges.json и его SHA через GitHub Contents API.
 */
export async function fetchBadgesContent(repo, token) {
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${BADGES_PATH}`, {
    headers: ghHeaders(token),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload?.content || !payload?.sha) {
    throw new Error(`GitHub GET ${BADGES_PATH}: ${payload?.message || `HTTP ${res.status}`}`);
  }
  const json = JSON.parse(decodeBase64Utf8(payload.content));
  return { sha: payload.sha, data: json };
}

function isSameStandardRole(a, b) {
  const ao = typeof a === 'string' ? { role: a } : a;
  if (!ao || typeof ao !== 'object' || !b || typeof b !== 'object') return false;
  return Boolean(
    ao.role && b.role && ao.role === b.role && !ao.image && !b.image && !ao.title && !b.title,
  );
}

/**
 * Загружает картинку бейджа в репозиторий GitHub (assets/badges/...).
 */
export async function uploadBadgeImageToGitHub({ repo, token, path: assetPath, bytes }) {
  if (!token) {
    return {
      ok: false,
      reason: 'Не настроен секрет GITHUB_TOKEN для записи в репозиторий.',
    };
  }
  if (!SAFE_BADGE_ASSET_PATH_RE.test(String(assetPath || ''))) {
    return { ok: false, reason: 'Некорректный путь файла изображения.' };
  }
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    return { ok: false, reason: 'Пустой файл изображения.' };
  }

  let existingSha = null;
  try {
    const getRes = await fetch(`https://api.github.com/repos/${repo}/contents/${assetPath}`, {
      headers: ghHeaders(token),
    });
    if (getRes.ok) {
      const payload = await getRes.json().catch(() => null);
      if (payload?.sha) existingSha = payload.sha;
    }
  } catch {
    /* файла ещё может не быть */
  }

  const body = {
    message: ASSETS_COMMIT_MESSAGE,
    content: encodeBase64Bytes(bytes),
    ...(existingSha ? { sha: existingSha } : {}),
  };

  const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${assetPath}`, {
    method: 'PUT',
    headers: ghHeaders(token),
    body: JSON.stringify(body),
  });
  const putPayload = await putRes.json().catch(() => null);
  if (!putRes.ok) {
    return {
      ok: false,
      reason: `GitHub API: ${putPayload?.message || `HTTP ${putRes.status}`}`,
    };
  }

  return {
    ok: true,
    path: assetPath,
    commitUrl: putPayload?.commit?.html_url || `https://github.com/${repo}/blob/main/${assetPath}`,
  };
}

/**
 * Выдаёт или обновляет бейдж пользователя в src/main/badges.json на GitHub.
 */
export async function upsertBadgeOnGitHub({
  repo,
  token,
  kv,
  handle,
  role,
  icon,
  image = null,
  title,
  description,
  accent,
  mode = 'append',
}) {
  if (!token) {
    return {
      ok: false,
      reason: 'Не настроен секрет GITHUB_TOKEN для записи в репозиторий.',
    };
  }

  const normHandle = String(handle || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  if (!normHandle) {
    return { ok: false, reason: 'Не указан TikTok username.' };
  }

  if (image && !SAFE_BADGE_ASSET_PATH_RE.test(String(image))) {
    return { ok: false, reason: 'Некорректный путь изображения бейджа.' };
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { sha, data } = await fetchBadgesContent(repo, token);
    if (!data.users || typeof data.users !== 'object') data.users = {};

    if (role && !data.roles?.[role]) {
      return { ok: false, reason: `Роль "${role}" не найдена в badges.json.` };
    }

    const entry = {};
    if (role) entry.role = role;
    if (icon) entry.icon = icon;
    if (image) entry.image = image;
    if (title) entry.title = title;
    if (description) entry.description = description;
    if (accent) entry.accent = accent;

    if (!entry.role && !entry.icon && !entry.image) {
      return { ok: false, reason: 'Укажите роль, иконку или картинку бейджа.' };
    }

    if (mode === 'append' && data.users[normHandle]) {
      const prev = data.users[normHandle];
      const list = Array.isArray(prev) ? [...prev] : [prev];
      const existingIdx = list.findIndex((item) => isSameStandardRole(item, entry));
      if (existingIdx !== -1) {
        list[existingIdx] = entry;
        data.users[normHandle] = list.length === 1 ? list[0] : list;
      } else if (list.length >= MAX_BADGES_PER_USER) {
        return {
          ok: false,
          reason: `Достигнут лимит (${MAX_BADGES_PER_USER} значков на один профиль).`,
        };
      } else {
        list.push(entry);
        data.users[normHandle] = list;
      }
    } else {
      data.users[normHandle] = entry;
    }

    const nextContent = `${JSON.stringify(data, null, 2)}\n`;
    const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${BADGES_PATH}`, {
      method: 'PUT',
      headers: ghHeaders(token),
      body: JSON.stringify({
        message: BADGES_COMMIT_MESSAGE,
        content: encodeBase64Utf8(nextContent),
        sha,
      }),
    });

    const putPayload = await putRes.json().catch(() => null);
    if (putRes.status === 409 && attempt < 2) {
      continue;
    }
    if (!putRes.ok) {
      return {
        ok: false,
        reason: `GitHub API: ${putPayload?.message || `HTTP ${putRes.status}`}`,
      };
    }

    if (kv) {
      await kv.put(BADGES_CACHE_KEY, JSON.stringify(data), { expirationTtl: CACHE_TTL_SEC });
    }

    const roleMeta = entry.role ? data.roles?.[entry.role] : null;
    return {
      ok: true,
      handle: normHandle,
      entry,
      title: entry.title || roleMeta?.title || 'Бейдж',
      icon: entry.icon || roleMeta?.icon || null,
      image: entry.image || null,
      description: entry.description || roleMeta?.description || '',
      commitUrl:
        putPayload?.commit?.html_url || `https://github.com/${repo}/blob/main/${BADGES_PATH}`,
      badgesConfig: data,
    };
  }

  return { ok: false, reason: 'Конфликт записи в badges.json, попробуйте ещё раз.' };
}

/**
 * Удаляет бейдж (или конкретный индекс из массива) пользователя в src/main/badges.json на GitHub.
 */
export async function removeBadgeOnGitHub({ repo, token, kv, handle, index = null }) {
  if (!token) {
    return {
      ok: false,
      reason: 'Не настроен секрет GITHUB_TOKEN для записи в репозиторий.',
    };
  }

  const normHandle = String(handle || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  if (!normHandle) {
    return { ok: false, reason: 'Не указан TikTok username.' };
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { sha, data } = await fetchBadgesContent(repo, token);
    if (!data.users?.[normHandle]) {
      return { ok: false, reason: `У @${normHandle} нет бейджа в badges.json.` };
    }

    if (index !== null && index !== undefined) {
      if (Array.isArray(data.users[normHandle])) {
        const idx = Number(index);
        if (!Number.isInteger(idx) || idx < 0 || idx >= data.users[normHandle].length) {
          return { ok: false, reason: 'Указанный бейдж не найден.' };
        }
        data.users[normHandle].splice(idx, 1);
        if (data.users[normHandle].length === 0) {
          delete data.users[normHandle];
        } else if (data.users[normHandle].length === 1) {
          data.users[normHandle] = data.users[normHandle][0];
        }
      } else if (Number(index) === 0) {
        delete data.users[normHandle];
      } else {
        return { ok: false, reason: 'Указанный бейдж не найден.' };
      }
    } else {
      delete data.users[normHandle];
    }

    const nextContent = `${JSON.stringify(data, null, 2)}\n`;
    const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${BADGES_PATH}`, {
      method: 'PUT',
      headers: ghHeaders(token),
      body: JSON.stringify({
        message: BADGES_COMMIT_MESSAGE,
        content: encodeBase64Utf8(nextContent),
        sha,
      }),
    });

    const putPayload = await putRes.json().catch(() => null);
    if (putRes.status === 409 && attempt < 2) {
      continue;
    }
    if (!putRes.ok) {
      return {
        ok: false,
        reason: `GitHub API: ${putPayload?.message || `HTTP ${putRes.status}`}`,
      };
    }

    if (kv) {
      await kv.put(BADGES_CACHE_KEY, JSON.stringify(data), { expirationTtl: CACHE_TTL_SEC });
    }

    return {
      ok: true,
      handle: normHandle,
      commitUrl:
        putPayload?.commit?.html_url || `https://github.com/${repo}/blob/main/${BADGES_PATH}`,
      badgesConfig: data,
    };
  }

  return { ok: false, reason: 'Конфликт записи в badges.json, попробуйте ещё раз.' };
}

/**
 * Перемещает бейдж по индексу на первое место (делает главным) в src/main/badges.json.
 */
export async function moveBadgeToTopOnGitHub({ repo, token, kv, handle, index }) {
  if (!token) {
    return {
      ok: false,
      reason: 'Не настроен секрет GITHUB_TOKEN для записи в репозиторий.',
    };
  }

  const normHandle = String(handle || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  const idx = Number(index);
  if (!normHandle || !Number.isInteger(idx) || idx < 0) {
    return { ok: false, reason: 'Некорректные параметры значка.' };
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { sha, data } = await fetchBadgesContent(repo, token);
    const raw = data.users?.[normHandle];
    if (!Array.isArray(raw) || idx >= raw.length) {
      return { ok: false, reason: 'У пользователя меньше значков или индекс не найден.' };
    }
    if (idx === 0) {
      return { ok: true, handle: normHandle, badgesConfig: data, commitUrl: null };
    }

    const [picked] = raw.splice(idx, 1);
    raw.unshift(picked);

    const nextContent = `${JSON.stringify(data, null, 2)}\n`;
    const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${BADGES_PATH}`, {
      method: 'PUT',
      headers: ghHeaders(token),
      body: JSON.stringify({
        message: BADGES_COMMIT_MESSAGE,
        content: encodeBase64Utf8(nextContent),
        sha,
      }),
    });

    const putPayload = await putRes.json().catch(() => null);
    if (putRes.status === 409 && attempt < 2) {
      continue;
    }
    if (!putRes.ok) {
      return {
        ok: false,
        reason: `GitHub API: ${putPayload?.message || `HTTP ${putRes.status}`}`,
      };
    }

    if (kv) {
      await kv.put(BADGES_CACHE_KEY, JSON.stringify(data), { expirationTtl: CACHE_TTL_SEC });
    }

    return {
      ok: true,
      handle: normHandle,
      commitUrl:
        putPayload?.commit?.html_url || `https://github.com/${repo}/blob/main/${BADGES_PATH}`,
      badgesConfig: data,
    };
  }

  return { ok: false, reason: 'Конфликт записи в badges.json, попробуйте ещё раз.' };
}
