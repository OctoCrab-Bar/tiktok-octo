export const BADGES_CONFIG_KEY = 'badges:config';
export const LEGACY_BADGES_CACHE_KEY = 'cache:client_badges';
export const BADGE_ASSET_PREFIX = 'badge_asset:';
export const SAFE_BADGE_ASSET_PATH_RE = /^assets\/badges\/[a-z0-9._-]+\.(png|jpe?g|webp|gif)$/i;
export const SAFE_BADGE_FILENAME_RE = /^[a-z0-9._-]+\.(png|jpe?g|webp|gif)$/i;
export const MAX_BADGES_PER_USER = 8;
export const MAX_BADGE_IMAGE_BYTES = 256 * 1024;

export const DEFAULT_BADGE_ROLES = {
  creator: {
    icon: '01_code_brackets',
    title: 'Разработчик',
    description: 'Участвует в разработке TikTok Octo',
    accent: 'primary',
  },
  designer: {
    icon: '29_palette_brush',
    title: 'Дизайнер',
    description: 'Участвует в оформлении интерфейса, иконок и визуала TikTok Octo',
    accent: 'tertiary',
  },
  dev: {
    icon: '05_puzzle_module',
    title: 'Разработчик плагинов',
    description: 'Выдается за написание плагинов для клиента',
    accent: 'secondary',
  },
  contributor: {
    icon: '22_git_branch',
    title: 'Контрибьютор',
    description: 'Внёс вклад в код, документацию или развитие TikTok Octo',
    accent: 'secondary',
  },
  translator: {
    icon: '45_globe_web',
    title: 'Переводчик',
    description: 'За помощь с локализацией и переводами интерфейса TikTok Octo',
    accent: 'secondary',
  },
  supporter: {
    icon: '09_heart_pulse',
    title: 'Поддержал проект',
    description: 'Поддержал развитие проект финансово!',
    accent: 'tertiary',
  },
  bug_hunter: {
    icon: '03_bug_radar',
    title: 'Искатель багов',
    description: 'За активную помощь в нахождении багов клиента',
    accent: 'primary',
  },
  tester: {
    icon: '06_rocket_launch',
    title: 'Бета-тестер',
    description: 'Помогает тестировать ранние сборки и новые функции до релиза',
    accent: 'primary',
  },
  moderator: {
    icon: '14_shield_check',
    title: 'Модератор',
    description: 'Следит за порядком и помогает участникам в сообществе TikTok Octo',
    accent: 'primary',
  },
  helper: {
    icon: '20_handshake_collab',
    title: 'Помощник сообщества',
    description: 'Активно помогает другим пользователям с настройкой, плагинами и вопросами',
    accent: 'secondary',
  },
  ambassador: {
    icon: '19_megaphone_news',
    title: 'Амбассадор Octo',
    description: 'Рассказывает о TikTok Octo и поддерживает развитие сообщества',
    accent: 'tertiary',
  },
  verified: {
    icon: '15_check_pill',
    title: 'Оффициальное лицо Octo',
    description:
      'Активный пользователь TikTok Octo. Выдается только популярным личностям, или за сотрудничество от 10к подписчиков',
    accent: 'primary',
  },
};

function cloneRoles(roles) {
  return JSON.parse(JSON.stringify(roles));
}

function normalizeHandle(handle) {
  return String(handle || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export function detectImageMime(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return '';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return '';
}

export function encodeBase64Bytes(bytes) {
  let bin = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    bin += String.fromCharCode(...slice);
  }
  return btoa(bin);
}

export function decodeBase64Bytes(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function computeEtag(input) {
  const bytes = input instanceof Uint8Array ? input : new TextEncoder().encode(String(input || ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `"${hex}"`;
}

export function etagMatches(ifNoneMatchHeader, etag) {
  if (!ifNoneMatchHeader || !etag) return false;
  const target = String(etag).trim().replace(/^W\//i, '');
  return String(ifNoneMatchHeader)
    .split(',')
    .some((part) => {
      const candidate = part.trim();
      if (candidate === '*') return true;
      return candidate.replace(/^W\//i, '') === target;
    });
}

export function badgeEntryKey(spec) {
  if (!spec || typeof spec !== 'object') {
    return typeof spec === 'string' ? `r:${spec}|i:|t:` : '';
  }
  if (spec.image) return `img:${spec.image}`;
  const role = spec.role && spec.role !== 'custom' ? spec.role : '';
  return `r:${role}|i:${spec.icon || ''}|t:${spec.title || ''}`;
}

function isSameStandardRole(a, b) {
  const ao = typeof a === 'string' ? { role: a } : a;
  if (!ao || typeof ao !== 'object' || !b || typeof b !== 'object') return false;
  return Boolean(
    ao.role && b.role && ao.role === b.role && !ao.image && !b.image && !ao.title && !b.title,
  );
}

function sanitizePublicBadgesConfig(raw) {
  const version = Math.max(3, Number(raw?.version) || 3);
  const roles =
    raw?.roles && typeof raw.roles === 'object' && Object.keys(raw.roles).length > 0
      ? raw.roles
      : cloneRoles(DEFAULT_BADGE_ROLES);
  const users = raw?.users && typeof raw.users === 'object' ? raw.users : {};
  return { version, roles, users };
}

function cloneConfigData(data) {
  return JSON.parse(JSON.stringify(data));
}

export async function getBadgesSnapshot(kv) {
  let stored = null;
  if (kv) {
    stored = await kv.get(BADGES_CONFIG_KEY, 'json');
    if (!stored) {
      stored = await kv.get(LEGACY_BADGES_CACHE_KEY, 'json');
    }
  }
  const data = sanitizePublicBadgesConfig(stored);
  const etag =
    typeof stored?.etag === 'string' && stored.etag
      ? stored.etag
      : await computeEtag(JSON.stringify(data));
  return {
    data,
    etag,
    updatedAt: Number(stored?.updatedAt) || 0,
  };
}

export async function getBadgesConfig(kv) {
  return (await getBadgesSnapshot(kv)).data;
}

export async function saveBadgesConfig(kv, rawData) {
  if (!kv) {
    throw new Error('Хранилище бейджей не настроено.');
  }
  const data = sanitizePublicBadgesConfig(rawData);
  const etag = await computeEtag(JSON.stringify(data));
  const record = {
    ...data,
    updatedAt: Date.now(),
    etag,
  };
  await kv.put(BADGES_CONFIG_KEY, JSON.stringify(record));
  await kv.delete(LEGACY_BADGES_CACHE_KEY).catch(() => {});
  return { data, etag };
}

export async function uploadBadgeImage({ kv, path: assetPath, bytes }) {
  if (!kv) {
    return { ok: false, reason: 'Хранилище бейджей не настроено.' };
  }
  const cleanPath = String(assetPath || '').trim();
  if (!SAFE_BADGE_ASSET_PATH_RE.test(cleanPath) || cleanPath.includes('..')) {
    return { ok: false, reason: 'Некорректный путь файла изображения.' };
  }
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    return { ok: false, reason: 'Пустой файл изображения.' };
  }
  if (bytes.length > MAX_BADGE_IMAGE_BYTES) {
    return { ok: false, reason: 'Файл изображения превышает лимит 256 КБ.' };
  }

  const mime = detectImageMime(bytes);
  if (!mime) {
    return { ok: false, reason: 'Неподдерживаемый или повреждённый формат изображения.' };
  }

  const filename = cleanPath.slice('assets/badges/'.length);
  const etag = await computeEtag(bytes);
  const record = {
    contentType: mime,
    base64: encodeBase64Bytes(bytes),
    size: bytes.length,
    etag,
    updatedAt: Date.now(),
  };

  await kv.put(`${BADGE_ASSET_PREFIX}${filename}`, JSON.stringify(record));

  return {
    ok: true,
    path: cleanPath,
    contentType: mime,
    size: bytes.length,
    etag,
  };
}

export async function getBadgeImage(kv, filename) {
  const cleanName = String(filename || '').trim();
  if (!kv || !cleanName || !SAFE_BADGE_FILENAME_RE.test(cleanName) || cleanName.includes('..')) {
    return null;
  }

  const record = await kv.get(`${BADGE_ASSET_PREFIX}${cleanName}`, 'json');
  if (!record || typeof record !== 'object' || !record.base64) return null;

  let bytes;
  try {
    bytes = decodeBase64Bytes(record.base64);
  } catch {
    return null;
  }
  if (bytes.length === 0 || bytes.length > MAX_BADGE_IMAGE_BYTES) return null;

  const mime = detectImageMime(bytes);
  const contentType = mime || String(record.contentType || '');
  if (!contentType.startsWith('image/')) return null;

  const etag =
    typeof record.etag === 'string' && record.etag ? record.etag : await computeEtag(bytes);

  return {
    bytes,
    contentType,
    size: bytes.length,
    etag,
  };
}

export async function upsertBadge({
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
  if (!kv) {
    return { ok: false, reason: 'Хранилище бейджей не настроено.' };
  }

  const normHandle = normalizeHandle(handle);
  if (!normHandle) {
    return { ok: false, reason: 'Не указан TikTok username.' };
  }

  if (image && !SAFE_BADGE_ASSET_PATH_RE.test(String(image))) {
    return { ok: false, reason: 'Некорректный путь изображения бейджа.' };
  }

  const current = await getBadgesConfig(kv);
  const data = cloneConfigData(current);
  if (!data.users || typeof data.users !== 'object') data.users = {};

  if (role && !data.roles?.[role]) {
    return { ok: false, reason: `Роль "${role}" не найдена в конфигурации бейджей.` };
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

  const saved = await saveBadgesConfig(kv, data);
  const roleMeta = entry.role ? saved.data.roles?.[entry.role] : null;
  return {
    ok: true,
    handle: normHandle,
    entry,
    title: entry.title || roleMeta?.title || 'Бейдж',
    icon: entry.icon || roleMeta?.icon || null,
    image: entry.image || null,
    description: entry.description || roleMeta?.description || '',
    commitUrl: null,
    badgesConfig: saved.data,
  };
}

export async function removeBadge({ kv, handle, index = null }) {
  if (!kv) {
    return { ok: false, reason: 'Хранилище бейджей не настроено.' };
  }

  const normHandle = normalizeHandle(handle);
  if (!normHandle) {
    return { ok: false, reason: 'Не указан TikTok username.' };
  }

  const current = await getBadgesConfig(kv);
  const data = cloneConfigData(current);
  if (!data.users?.[normHandle]) {
    return { ok: false, reason: `У @${normHandle} нет бейджа.` };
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

  const saved = await saveBadgesConfig(kv, data);
  return {
    ok: true,
    handle: normHandle,
    commitUrl: null,
    badgesConfig: saved.data,
  };
}

export async function moveBadgeToTop({ kv, handle, index }) {
  if (!kv) {
    return { ok: false, reason: 'Хранилище бейджей не настроено.' };
  }

  const normHandle = normalizeHandle(handle);
  const idx = Number(index);
  if (!normHandle || !Number.isInteger(idx) || idx < 0) {
    return { ok: false, reason: 'Некорректные параметры значка.' };
  }

  const current = await getBadgesConfig(kv);
  const data = cloneConfigData(current);
  const raw = data.users?.[normHandle];
  if (!Array.isArray(raw) || idx >= raw.length) {
    return { ok: false, reason: 'У пользователя меньше значков или индекс не найден.' };
  }
  if (idx === 0) {
    return { ok: true, handle: normHandle, badgesConfig: data, commitUrl: null };
  }

  const [picked] = raw.splice(idx, 1);
  raw.unshift(picked);

  const saved = await saveBadgesConfig(kv, data);
  return {
    ok: true,
    handle: normHandle,
    commitUrl: null,
    badgesConfig: saved.data,
  };
}

export async function removeBadgeByMatch({ kv, handle, matchEntry }) {
  if (!kv) {
    return { ok: false, reason: 'Хранилище бейджей не настроено.' };
  }

  const normHandle = normalizeHandle(handle);
  const targetKey = badgeEntryKey(matchEntry);
  if (!normHandle || !targetKey) {
    return { ok: false, reason: 'Некорректные параметры значка.' };
  }

  const current = await getBadgesConfig(kv);
  const data = cloneConfigData(current);
  const entry = data.users?.[normHandle];
  if (!entry) {
    return { ok: true, alreadyGone: true, handle: normHandle, badgesConfig: data };
  }

  if (Array.isArray(entry)) {
    const idx = entry.findIndex((item) => badgeEntryKey(item) === targetKey);
    if (idx === -1) {
      return { ok: true, alreadyGone: true, handle: normHandle, badgesConfig: data };
    }
    entry.splice(idx, 1);
    if (entry.length === 0) {
      delete data.users[normHandle];
    } else if (entry.length === 1) {
      data.users[normHandle] = entry[0];
    }
  } else if (badgeEntryKey(entry) === targetKey) {
    delete data.users[normHandle];
  } else {
    return { ok: true, alreadyGone: true, handle: normHandle, badgesConfig: data };
  }

  const saved = await saveBadgesConfig(kv, data);
  return {
    ok: true,
    removed: true,
    handle: normHandle,
    commitUrl: null,
    badgesConfig: saved.data,
  };
}

export async function handleBadgesPublicRequest(request, env, ctx) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return null;
  }

  const url = new URL(request.url);

  if (url.pathname === '/badges.json') {
    const snap = await getBadgesSnapshot(env.BOT_KV);
    const headers = {
      ETag: snap.etag,
      'Cache-Control': 'public, max-age=60',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
    };

    if (etagMatches(request.headers.get('If-None-Match'), snap.etag)) {
      return new Response(null, { status: 304, headers });
    }

    return new Response(request.method === 'HEAD' ? null : JSON.stringify(snap.data), {
      status: 200,
      headers: {
        ...headers,
        'Content-Type': 'application/json; charset=utf-8',
      },
    });
  }

  if (url.pathname.startsWith('/assets/badges/')) {
    const filename = url.pathname.slice('/assets/badges/'.length);
    if (
      !filename ||
      filename.includes('/') ||
      filename.includes('..') ||
      !SAFE_BADGE_FILENAME_RE.test(filename)
    ) {
      return new Response('Not Found', { status: 404 });
    }

    const edgeCache = typeof caches !== 'undefined' && caches?.default ? caches.default : null;
    const cacheKey = new Request(url.toString(), { method: 'GET' });

    if (request.method === 'GET' && edgeCache) {
      const cached = await edgeCache.match(cacheKey).catch(() => null);
      if (cached) {
        const cachedEtag = cached.headers.get('ETag');
        if (etagMatches(request.headers.get('If-None-Match'), cachedEtag)) {
          return new Response(null, {
            status: 304,
            headers: {
              ETag: cachedEtag,
              'Cache-Control': 'public, max-age=31536000, immutable',
              'X-Content-Type-Options': 'nosniff',
              'Access-Control-Allow-Origin': '*',
            },
          });
        }
        return cached;
      }
    }

    const asset = await getBadgeImage(env.BOT_KV, filename);
    if (!asset) {
      return new Response('Not Found', {
        status: 404,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    const headers = {
      'Content-Type': asset.contentType,
      'Content-Length': String(asset.size),
      ETag: asset.etag,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
    };

    if (etagMatches(request.headers.get('If-None-Match'), asset.etag)) {
      return new Response(null, { status: 304, headers });
    }

    const response = new Response(request.method === 'HEAD' ? null : asset.bytes, {
      status: 200,
      headers,
    });

    if (request.method === 'GET' && edgeCache && typeof ctx?.waitUntil === 'function') {
      ctx.waitUntil(edgeCache.put(cacheKey, response.clone()).catch(() => {}));
    }

    return response;
  }

  return null;
}
