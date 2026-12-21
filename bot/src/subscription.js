import { getUser, saveUser } from './storage.js';
import { answerPreCheckoutQuery, sendInvoice } from './telegram.js';

export const SUBSCRIPTION_PLANS = [
  { id: '1m', months: 1, days: 30, stars: 100, label: '1 месяц' },
  { id: '3m', months: 3, days: 90, stars: 275, label: '3 месяца' },
  { id: '6m', months: 6, days: 180, stars: 525, label: '6 месяцев' },
  { id: '12m', months: 12, days: 365, stars: 990, label: '12 месяцев' },
];

export const PLAN_MAP = new Map(SUBSCRIPTION_PLANS.map((p) => [p.id, p]));
export const SUB_BADGE_SWAP_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
export const LINK_CODE_TTL_SEC = 10 * 60;

export const NAME_PAINTS = [
  { id: 'none', label: 'Без эффекта' },
  { id: 'aurora', label: 'Северное сияние' },
  { id: 'gold', label: 'Золото' },
  { id: 'chrome', label: 'Хром' },
  { id: 'holo', label: 'Голограмма' },
  { id: 'cyber-glitch', label: 'Кибер-глитч' },
  { id: 'neon-tube', label: 'Неон-трубка' },
  { id: 'fire', label: 'Пламя' },
  { id: 'frost', label: 'Лёд' },
  { id: 'candy', label: 'Карамель' },
  { id: 'galactic', label: 'Космос' },
  { id: 'sunset', label: 'Закат' },
  { id: 'ocean', label: 'Океан' },
  { id: 'neon-mint', label: 'Неоновая мята' },
  { id: 'sakura', label: 'Сакура' },
  { id: 'crimson', label: 'Рубин' },
  { id: 'prism', label: 'Призма' },
  { id: 'custom', label: 'Свой градиент' },
];

export const AVATAR_FRAMES = [
  { id: 'none', label: 'Без рамки' },
  { id: 'gold-halo', label: 'Золотой ореол' },
  { id: 'double-gold', label: 'Двойное золото' },
  { id: 'royal-crown', label: 'Корона' },
  { id: 'orbit-dot', label: 'Орбита' },
  { id: 'dashed-tech', label: 'Радар' },
  { id: 'electric-arc', label: 'Разряд' },
  { id: 'holo-foil', label: 'Голо-рамка' },
  { id: 'frost-crystal', label: 'Кристалл' },
  { id: 'glitch-frame', label: 'Глитч' },
  { id: 'aurora-spin', label: 'Сияние' },
  { id: 'neon-ring', label: 'Неоновое кольцо' },
  { id: 'prism-ring', label: 'Призма' },
  { id: 'sunset-ring', label: 'Закатный контур' },
  { id: 'sakura-bloom', label: 'Цветение сакуры' },
  { id: 'cyber-pulse', label: 'Кибер-импульс' },
  { id: 'ember', label: 'Искра' },
  { id: 'custom', label: 'Своя рамка' },
];

export const BADGE_BACKDROPS = [
  { id: 'none', label: 'Без подложки' },
  { id: 'metal-gold', label: 'Литое золото' },
  { id: 'cyber-hex', label: 'Кибер-гекс' },
  { id: 'prism-foil', label: 'Фольга' },
  { id: 'starburst', label: 'Вспышка' },
  { id: 'frost', label: 'Иней' },
  { id: 'velvet', label: 'Бархат' },
  { id: 'glass', label: 'Стекло' },
  { id: 'aurora', label: 'Сияние' },
  { id: 'sunset', label: 'Закат' },
  { id: 'neon', label: 'Неон' },
  { id: 'holo', label: 'Голограмма' },
  { id: 'sakura', label: 'Сакура' },
  { id: 'gold', label: 'Золото' },
  { id: 'ocean', label: 'Океан' },
  { id: 'galaxy', label: 'Галактика' },
  { id: 'custom', label: 'Свои цвета' },
];

export const CHAT_THEMES = [
  { id: 'none', label: 'Стандартный' },
  { id: 'starfield', label: 'Звёздное небо' },
  { id: 'synthwave', label: 'Синтвейв' },
  { id: 'blueprint', label: 'Чертёж' },
  { id: 'topography', label: 'Волны' },
  { id: 'stripes-silk', label: 'Шёлк' },
  { id: 'polka-luxe', label: 'Точки люкс' },
  { id: 'checker-glass', label: 'Мозаика' },
  { id: 'aurora-mist', label: 'Туман сияния' },
  { id: 'sunset-glow', label: 'Тёплый закат' },
  { id: 'midnight-ocean', label: 'Ночной океан' },
  { id: 'sakura-breeze', label: 'Бриз сакуры' },
  { id: 'cyber-grid', label: 'Кибер-сетка' },
  { id: 'golden-hour', label: 'Золотой час' },
  { id: 'velvet-night', label: 'Бархатная ночь' },
  { id: 'forest-dew', label: 'Лесная роса' },
  { id: 'custom', label: 'Свой фон' },
];

export const CHAT_CARD_STYLES = [
  { id: 'none', label: 'Без выделения' },
  { id: 'royal-gold', label: 'Премиум золото' },
  { id: 'cyber-edge', label: 'Кибер-грань' },
  { id: 'holo-card', label: 'Голо-карта' },
  { id: 'glass', label: 'Стекло' },
  { id: 'retro-stripe', label: 'Ретро-линии' },
  { id: 'ember-glow', label: 'Тление' },
  { id: 'frost-pane', label: 'Иней' },
  { id: 'aurora', label: 'Сияние' },
  { id: 'sunset', label: 'Закат' },
  { id: 'ocean', label: 'Океан' },
  { id: 'sakura', label: 'Сакура' },
  { id: 'gold', label: 'Золото' },
  { id: 'neon', label: 'Неон' },
  { id: 'velvet', label: 'Бархат' },
  { id: 'custom', label: 'Свой стиль' },
];

const PAINT_IDS = new Set(NAME_PAINTS.map((p) => p.id));
const PAINT_EFFECT_IDS = new Set([
  'none',
  'shimmer',
  'wave',
  'pulse',
  'glitch',
  'outline',
  'shadow3d',
  'underline',
]);
const PAINT_SPEED_IDS = new Set(['slow', 'normal', 'fast', 'still']);
const PAINT_WEIGHT_IDS = new Set(['normal', 'bold', 'black']);
const PAINT_TRACKING_IDS = new Set(['tight', 'normal', 'wide']);
const FRAME_IDS = new Set(AVATAR_FRAMES.map((p) => p.id));
const FRAME_MODE_IDS = new Set([
  'auto',
  'solid',
  'gradient',
  'spin',
  'dashed',
  'double',
  'orbit',
  'pulse',
  'glitch',
]);
const FRAME_SHAPE_IDS = new Set([
  'circle',
  'squircle',
  'hexagon',
  'scallop',
  'clover',
  'diamond',
  'burst',
  'shield',
  'arch',
  'flower',
]);
const BACKDROP_IDS = new Set(BADGE_BACKDROPS.map((p) => p.id));
const BADGE_SHAPE_IDS = new Set([
  'rounded',
  'circle',
  'pill',
  'diamond',
  'hexagon',
  'scallop',
  'shield',
]);
const BADGE_BORDER_IDS = new Set(['none', 'thin', 'glow', 'dashed', 'double']);
const BADGE_EFFECT_IDS = new Set(['none', 'shimmer', 'pulse', 'sparkle']);
const CHAT_THEME_IDS = new Set(CHAT_THEMES.map((p) => p.id));
const PROFILE_BG_IDS = new Set([
  'auto',
  'none',
  ...CHAT_THEMES.filter((p) => p.id !== 'none').map((p) => p.id),
]);
const PROFILE_BG_EFFECT_IDS = new Set([
  'none',
  'shimmer',
  'aurora',
  'particles',
  'rays',
  'pulse',
  'scanline',
  'embers',
]);
const PROFILE_BG_BORDER_IDS = new Set(['none', 'thin', 'glow', 'gradient', 'dashed', 'double']);
const CHAT_PATTERN_IDS = new Set([
  'auto',
  'none',
  'dots',
  'grid',
  'stripes',
  'waves',
  'stars',
  'blueprint',
  'mosaic',
  'diagonal',
  'bokeh',
]);
const CHAT_BUBBLE_IDS = new Set(['default', 'glass', 'accent', 'outlined', 'soft', 'neon']);
const CHAT_CARD_IDS = new Set(CHAT_CARD_STYLES.map((p) => p.id));
const CARD_ACCENT_IDS = new Set(['auto', 'none', 'bar', 'border', 'glow', 'shimmer', 'brackets']);
const CARD_PATTERN_IDS = new Set(['auto', 'none', 'dots', 'grid', 'stripes']);
const STATUS_STYLE_IDS = new Set([
  'default',
  'glass',
  'gradient',
  'gold',
  'neon',
  'outlined',
  'shimmer',
  'pulse-dot',
]);

function clampInt(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function pickEnum(raw, allowSet, fallback) {
  return typeof raw === 'string' && allowSet.has(raw) ? raw : fallback;
}

const HEX_RE = /^#[0-9a-f]{6}$/i;
const HANDLE_RE = /^[a-z0-9._]{1,64}$/;
const COSMETICS_SNAPSHOT_KEY = 'meta:cosmetics_snapshot';

function stripControls(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/[<>]/g, '')
    .trim();
}

export function normalizeHandle(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().replace(/^@+/, '').toLowerCase();
  return HANDLE_RE.test(clean) ? clean : '';
}

export function sanitizeHex(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim();
  return HEX_RE.test(clean) ? clean.toLowerCase() : '';
}

export function sanitizeStatusEmoji(raw) {
  if (typeof raw !== 'string') return '';
  const clean = stripControls(raw).split(/\s+/)[0] || '';
  return clean ? clean.slice(0, 8) : '';
}

export function sanitizeStatusText(raw) {
  if (typeof raw !== 'string') return '';
  return stripControls(raw).replace(/\s+/g, ' ').slice(0, 60);
}

export function normalizeSubscriberBadge(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const image = typeof raw.image === 'string' ? stripControls(raw.image).slice(0, 300) : '';
  const icon = typeof raw.icon === 'string' ? stripControls(raw.icon).slice(0, 48) : '';
  if (!image && !icon) return null;
  const accent =
    raw.accent === 'primary' || raw.accent === 'secondary' || raw.accent === 'tertiary'
      ? raw.accent
      : 'primary';
  return {
    image,
    icon: icon || '12_sparkles',
    title: stripControls(raw.title || 'Подписчик TikTok Octo').slice(0, 80),
    description: stripControls(raw.description || '').slice(0, 320),
    accent,
    color: sanitizeHex(raw.color),
    animated: Boolean(raw.animated || /\.gif$/i.test(image)),
    subscriber: true,
  };
}

export function normalizeUserCosmetics(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const paintSrc = src.paint && typeof src.paint === 'object' ? src.paint : {};
  const frameStyleSrc = src.frameStyle && typeof src.frameStyle === 'object' ? src.frameStyle : {};
  const backdropSrc =
    src.badgeBackdrop && typeof src.badgeBackdrop === 'object' ? src.badgeBackdrop : {};
  const chatThemeStyleSrc =
    src.chatThemeStyle && typeof src.chatThemeStyle === 'object' ? src.chatThemeStyle : {};
  const chatCardStyleSrc =
    src.chatCardStyle && typeof src.chatCardStyle === 'object' ? src.chatCardStyle : {};
  const statusSrc = src.status && typeof src.status === 'object' ? src.status : {};
  const profileBgSrc = src.profileBg && typeof src.profileBg === 'object' ? src.profileBg : {};

  return {
    active: Boolean(src.active),
    tier: typeof src.tier === 'string' ? stripControls(src.tier).slice(0, 16) : '',
    paint: {
      preset: pickEnum(paintSrc.preset, PAINT_IDS, 'none'),
      color: sanitizeHex(paintSrc.color) || '#9ac1fc',
      color2: sanitizeHex(paintSrc.color2) || '#efb8c8',
      color3: sanitizeHex(paintSrc.color3) || '#c084fc',
      glow: Boolean(paintSrc.glow),
      glowIntensity: clampInt(paintSrc.glowIntensity, 0, 100, 55),
      glowColor: sanitizeHex(paintSrc.glowColor),
      effect: pickEnum(paintSrc.effect, PAINT_EFFECT_IDS, 'none'),
      angle: clampInt(paintSrc.angle, 0, 360, 120),
      speed: pickEnum(paintSrc.speed, PAINT_SPEED_IDS, 'normal'),
      fontStyle: paintSrc.fontStyle === 'italic' ? 'italic' : 'normal',
      weight: pickEnum(paintSrc.weight, PAINT_WEIGHT_IDS, 'bold'),
      tracking: pickEnum(paintSrc.tracking, PAINT_TRACKING_IDS, 'normal'),
    },
    avatarFrame: pickEnum(src.avatarFrame, FRAME_IDS, 'none'),
    frameStyle: {
      mode: pickEnum(frameStyleSrc.mode, FRAME_MODE_IDS, 'auto'),
      color: sanitizeHex(frameStyleSrc.color) || '#f5c542',
      color2: sanitizeHex(frameStyleSrc.color2) || '#a855f7',
      thickness: clampInt(frameStyleSrc.thickness, 2, 6, 3),
      gap: clampInt(frameStyleSrc.gap, 0, 5, 2),
      shape: pickEnum(frameStyleSrc.shape, FRAME_SHAPE_IDS, 'circle'),
      glow: clampInt(frameStyleSrc.glow, 0, 100, 55),
      speed: pickEnum(frameStyleSrc.speed, PAINT_SPEED_IDS, 'normal'),
    },
    badgeBackdrop: {
      preset: pickEnum(backdropSrc.preset, BACKDROP_IDS, 'none'),
      color: sanitizeHex(backdropSrc.color) || '#9ac1fc',
      color2: sanitizeHex(backdropSrc.color2) || '#efb8c8',
      shape: pickEnum(backdropSrc.shape, BADGE_SHAPE_IDS, 'rounded'),
      border: pickEnum(backdropSrc.border, BADGE_BORDER_IDS, 'thin'),
      effect: pickEnum(backdropSrc.effect, BADGE_EFFECT_IDS, 'none'),
      glow: clampInt(backdropSrc.glow, 0, 100, 40),
    },
    chatTheme: pickEnum(src.chatTheme, CHAT_THEME_IDS, 'none'),
    chatThemeStyle: {
      pattern: pickEnum(chatThemeStyleSrc.pattern, CHAT_PATTERN_IDS, 'auto'),
      color: sanitizeHex(chatThemeStyleSrc.color) || '#818cf8',
      color2: sanitizeHex(chatThemeStyleSrc.color2) || '#5eead4',
      intensity: clampInt(chatThemeStyleSrc.intensity, 10, 100, 55),
      animated: chatThemeStyleSrc.animated !== false,
      bubbleStyle: pickEnum(chatThemeStyleSrc.bubbleStyle, CHAT_BUBBLE_IDS, 'default'),
    },
    chatCard: pickEnum(src.chatCard, CHAT_CARD_IDS, 'none'),
    chatCardStyle: {
      accent: pickEnum(chatCardStyleSrc.accent, CARD_ACCENT_IDS, 'auto'),
      pattern: pickEnum(chatCardStyleSrc.pattern, CARD_PATTERN_IDS, 'auto'),
      color: sanitizeHex(chatCardStyleSrc.color) || '#f5c542',
      color2: sanitizeHex(chatCardStyleSrc.color2) || '#a855f7',
      intensity: clampInt(chatCardStyleSrc.intensity, 10, 100, 60),
      radius: clampInt(chatCardStyleSrc.radius, 8, 24, 16),
    },
    status: {
      emoji: sanitizeStatusEmoji(statusSrc.emoji),
      text: sanitizeStatusText(statusSrc.text),
      style: pickEnum(statusSrc.style, STATUS_STYLE_IDS, 'default'),
      color: sanitizeHex(statusSrc.color) || '#818cf8',
      color2: sanitizeHex(statusSrc.color2) || '#f472b6',
    },
    profileBg: {
      preset: pickEnum(profileBgSrc.preset, PROFILE_BG_IDS, 'auto'),
      pattern: pickEnum(profileBgSrc.pattern, CHAT_PATTERN_IDS, 'auto'),
      effect: pickEnum(profileBgSrc.effect, PROFILE_BG_EFFECT_IDS, 'none'),
      border: pickEnum(profileBgSrc.border, PROFILE_BG_BORDER_IDS, 'thin'),
      intensity: clampInt(profileBgSrc.intensity, 10, 100, 65),
      color: sanitizeHex(profileBgSrc.color) || '#f5c542',
      color2: sanitizeHex(profileBgSrc.color2) || '#c9890b',
      radius: clampInt(profileBgSrc.radius, 12, 32, 22),
    },
    badge: normalizeSubscriberBadge(src.badge),
  };
}

export function isUserSubscriber(user, now = Date.now()) {
  const sub = user?.subscription;
  if (!sub || typeof sub !== 'object') return false;
  return Boolean(Number(sub.expiresAt) > now && sub.active !== false);
}

export function getSubscriptionAccountPayload(user, now = Date.now()) {
  const sub = user?.subscription || {};
  const active = isUserSubscriber(user, now);
  return {
    telegramId: String(user?.id || ''),
    telegramUsername: user?.username || '',
    handle: user?.tiktok?.verified && user?.tiktok?.handle ? user.tiktok.handle : '',
    active,
    planId: sub.planId || '',
    startedAt: Number(sub.startedAt) || 0,
    expiresAt: Number(sub.expiresAt) || 0,
    badgeSwapNextAt: Number(sub.badgeSwapNextAt) || 0,
  };
}

export function getEffectiveUserCosmetics(user, now = Date.now()) {
  const active = isUserSubscriber(user, now);
  return normalizeUserCosmetics({
    ...(user?.subscription?.cosmetics || {}),
    active,
    tier: user?.subscription?.planId || '',
  });
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomHex(bytes = 24) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateCode(prefix = 'OCTO') {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  let suffix = '';
  for (let i = 0; i < arr.length; i += 1) {
    suffix += alphabet[arr[i] % alphabet.length];
  }
  return `${prefix}-${suffix}`;
}

export async function rebuildCosmeticsSnapshot(kv) {
  if (!kv) return { version: 1, updatedAt: Date.now(), etag: '"v0"', users: {} };

  const prefix = 'sub_active:';
  const userIds = [];
  let cursor;
  do {
    const res = await kv.list(cursor ? { prefix, cursor } : { prefix });
    for (const k of res.keys || []) {
      userIds.push(k.name.slice(prefix.length));
    }
    cursor = res.list_complete ? undefined : res.cursor;
  } while (cursor);

  const now = Date.now();
  const users = {};
  for (const uid of userIds) {
    const u = await getUser(kv, uid);
    if (!u || !isUserSubscriber(u, now)) continue;
    if (!u.tiktok?.verified || !u.tiktok?.handle) continue;
    const handle = normalizeHandle(u.tiktok.handle);
    if (!handle) continue;
    users[handle] = getEffectiveUserCosmetics(u, now);
  }

  const updatedAt = now;
  const body = { version: 1, updatedAt, users };
  const etag = `"${(await sha256Hex(JSON.stringify(users))).slice(0, 16)}"`;
  const stored = { ...body, etag };
  await kv.put(COSMETICS_SNAPSHOT_KEY, JSON.stringify(stored));
  return stored;
}

export async function getCosmeticsSnapshot(kv) {
  const cached = kv ? await kv.get(COSMETICS_SNAPSHOT_KEY, 'json') : null;
  if (cached && typeof cached === 'object' && cached.users) return cached;
  return { version: 1, updatedAt: 0, etag: '"v0"', users: {} };
}

export async function activateSubscription(
  env,
  user,
  planId,
  { chargeId = null, grantedBy = null, stars = null } = {},
) {
  const plan = PLAN_MAP.get(planId);
  if (!plan) return { ok: false, reason: 'Неизвестный тариф подписки.' };

  const now = Date.now();
  const prev = user.subscription && typeof user.subscription === 'object' ? user.subscription : {};
  const baseExpiry = Number(prev.expiresAt) > now ? Number(prev.expiresAt) : now;
  const expiresAt = baseExpiry + plan.days * 86400 * 1000;

  user.subscription = {
    active: true,
    planId: plan.id,
    startedAt: Number(prev.startedAt) || now,
    expiresAt,
    badgeSwapNextAt: Number(prev.badgeSwapNextAt) || 0,
    lastChargeId: chargeId || prev.lastChargeId || null,
    grantedBy: grantedBy || prev.grantedBy || null,
    cosmetics: normalizeUserCosmetics({
      ...(prev.cosmetics || {}),
      active: true,
      tier: plan.id,
    }),
  };

  if (env?.BOT_KV) {
    await env.BOT_KV.put(`sub_active:${user.id}`, '1');
    if (stars && Number(stars) > 0) {
      const raw = await env.BOT_KV.get('meta:stars_total');
      const cur = Number.parseInt(raw || '0', 10) || 0;
      await env.BOT_KV.put('meta:stars_total', String(cur + Number(stars)));
    }
    await saveUser(env.BOT_KV, user);
    await rebuildCosmeticsSnapshot(env.BOT_KV);
  }

  return { ok: true, plan, user };
}

export async function processExpiredSubscriptions(env) {
  const kv = env?.BOT_KV;
  if (!kv) return { checked: 0, expired: 0 };

  const prefix = 'sub_active:';
  const userIds = [];
  let cursor;
  do {
    const res = await kv.list(cursor ? { prefix, cursor } : { prefix });
    for (const k of res.keys || []) {
      userIds.push(k.name.slice(prefix.length));
    }
    cursor = res.list_complete ? undefined : res.cursor;
  } while (cursor);

  const now = Date.now();
  let expired = 0;
  for (const uid of userIds) {
    const user = await getUser(kv, uid);
    if (!user) {
      await kv.delete(`sub_active:${uid}`);
      continue;
    }
    const exp = Number(user.subscription?.expiresAt) || 0;
    if (exp <= now) {
      // Мягкое окончание: сохранённые настройки косметики и разовые значки не удаляются.
      user.subscription = {
        ...(user.subscription || {}),
        active: false,
        cosmetics: normalizeUserCosmetics({
          ...(user.subscription?.cosmetics || {}),
          active: false,
        }),
      };
      await saveUser(kv, user);
      await kv.delete(`sub_active:${uid}`);
      expired += 1;
    }
  }

  if (expired > 0) {
    await rebuildCosmeticsSnapshot(kv);
  }

  return { checked: userIds.length, expired };
}

export async function createClientLinkCode(kv, user) {
  if (!isUserSubscriber(user)) {
    return {
      ok: false,
      error: 'Код привязки доступен только при активной подписке TikTok Octo.',
    };
  }
  const ownerHandle = normalizeHandle(user?.tiktok?.verified ? user?.tiktok?.handle : '');
  if (!ownerHandle) {
    return {
      ok: false,
      error: 'Сначала привяжите и подтвердите ваш TikTok-аккаунт (/tiktok).',
    };
  }

  const code = generateCode('OCTO');
  const now = Date.now();
  await kv.put(
    `link_code:${code}`,
    JSON.stringify({
      userId: String(user.id),
      handle: ownerHandle,
      attempts: 0,
      expiresAt: now + LINK_CODE_TTL_SEC * 1000,
    }),
    { expirationTtl: LINK_CODE_TTL_SEC },
  );
  return { ok: true, code, handle: ownerHandle, expiresInMin: 10 };
}

export async function redeemClientLinkCode(kv, rawCode, rawClientHandle = '') {
  const code = String(rawCode || '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z0-9-]{4,32}$/.test(code)) {
    return { ok: false, status: 400, error: 'Некорректный формат кода привязки.' };
  }

  const key = `link_code:${code}`;
  const rec = await kv.get(key, 'json');

  if (!rec || !rec.userId || Number(rec.expiresAt) <= Date.now()) {
    await kv.delete(key);
    return { ok: false, status: 400, error: 'Код привязки не найден или истёк.' };
  }

  const user = await getUser(kv, rec.userId);
  if (!user) {
    await kv.delete(key);
    return { ok: false, status: 400, error: 'Пользователь не найден.' };
  }

  if (!isUserSubscriber(user)) {
    await kv.delete(key);
    return {
      ok: false,
      status: 403,
      error: 'Подписка не активна. Код привязки недействителен.',
    };
  }

  const ownerHandle = normalizeHandle(user.tiktok?.verified ? user.tiktok?.handle : '');
  if (!ownerHandle || (rec.handle && normalizeHandle(rec.handle) !== ownerHandle)) {
    await kv.delete(key);
    return {
      ok: false,
      status: 403,
      error: 'Подтверждённый TikTok-аккаунт не найден или изменился. Создайте новый код в боте.',
    };
  }

  const clientHandle = normalizeHandle(rawClientHandle);
  if (!clientHandle) {
    return {
      ok: false,
      status: 403,
      error: `Войдите в свой TikTok-аккаунт @${ownerHandle} в клиенте перед привязкой кода.`,
    };
  }
  if (clientHandle !== ownerHandle) {
    const nextAttempts = (Number(rec.attempts) || 0) + 1;
    if (nextAttempts >= 5) {
      await kv.delete(key);
    } else {
      const ttl = Math.max(60, Math.ceil((Number(rec.expiresAt) - Date.now()) / 1000));
      await kv.put(key, JSON.stringify({ ...rec, attempts: nextAttempts }), {
        expirationTtl: ttl,
      });
    }
    return {
      ok: false,
      status: 403,
      error: `Этот код выдан для @${ownerHandle}, а в клиенте открыт @${clientHandle}.`,
    };
  }

  await kv.delete(key);

  if (user.clientTokenHash) {
    await kv.delete(`client_token:${user.clientTokenHash}`);
  }

  const token = randomHex(24);
  const hash = await sha256Hex(token);
  user.clientTokenHash = hash;
  await kv.put(
    `client_token:${hash}`,
    JSON.stringify({ userId: user.id, handle: ownerHandle, createdAt: Date.now() }),
  );
  await saveUser(kv, user);

  return {
    ok: true,
    token,
    account: getSubscriptionAccountPayload(user),
    cosmetics: getEffectiveUserCosmetics(user),
  };
}

export async function resolveClientByToken(kv, rawToken) {
  const token = String(rawToken || '').trim();
  if (!token || token.length < 16 || token.length > 256) return null;
  const hash = await sha256Hex(token);
  const rec = await kv.get(`client_token:${hash}`, 'json');
  if (!rec?.userId) return null;
  const user = await getUser(kv, rec.userId);
  if (!user || user.clientTokenHash !== hash) return null;
  const currentHandle = normalizeHandle(user.tiktok?.verified ? user.tiktok?.handle : '');
  if (rec.handle && (!currentHandle || normalizeHandle(rec.handle) !== currentHandle)) {
    return null;
  }
  return { user, tokenHash: hash, handle: currentHandle };
}

export async function revokeClientTokenForUser(kv, user) {
  if (!kv || !user?.clientTokenHash) return false;
  await kv.delete(`client_token:${user.clientTokenHash}`);
  user.clientTokenHash = null;
  return true;
}

export async function revokeClientToken(kv, rawToken) {
  const resolved = await resolveClientByToken(kv, rawToken);
  if (!resolved) return false;
  await kv.delete(`client_token:${resolved.tokenHash}`);
  resolved.user.clientTokenHash = null;
  await saveUser(kv, resolved.user);
  return true;
}

export async function updateUserCosmetics(kv, user, patch = {}, { allowBadgeEdit = false } = {}) {
  const now = Date.now();
  const active = isUserSubscriber(user, now);
  if (!active) {
    return { ok: false, status: 403, error: 'Требуется активная подписка TikTok Octo.' };
  }

  const prev = getEffectiveUserCosmetics(user, now);
  const merged = normalizeUserCosmetics({
    ...prev,
    ...(patch && typeof patch === 'object' ? patch : {}),
    active: true,
    tier: user.subscription?.planId || prev.tier,
    badge: allowBadgeEdit ? patch?.badge : prev.badge,
  });

  user.subscription = {
    ...(user.subscription || {}),
    active: true,
    cosmetics: merged,
  };
  await saveUser(kv, user);
  await rebuildCosmeticsSnapshot(kv);
  return { ok: true, cosmetics: merged };
}

export function canSwapSubscriberBadge(user, now = Date.now()) {
  if (!isUserSubscriber(user, now)) return { ok: false, reason: 'Нужна активная подписка.' };
  const nextAt = Number(user?.subscription?.badgeSwapNextAt) || 0;
  if (nextAt > now) {
    return { ok: false, nextAt, reason: 'Бесплатная смена доступна раз в 7 дней.' };
  }
  return { ok: true, nextAt: 0 };
}

export async function sendSubscriptionInvoice(env, user, planId) {
  const plan = PLAN_MAP.get(planId);
  if (!plan) return { ok: false, error: 'Неизвестный тариф.' };

  return sendInvoice(env.BOT_TOKEN, user.id, {
    title: `Подписка TikTok Octo · ${plan.label}`,
    description:
      'Octo Watch Party, краска ника, рамки аватарки, фоны значков, анимированный значок, темы чатов, статус и приоритет поддержки.',
    payload: `sub_plan:${plan.id}:${user.id}`,
    currency: 'XTR',
    provider_token: '',
    prices: [{ label: `TikTok Octo (${plan.label})`, amount: plan.stars }],
  });
}

export async function handleSubscriptionPreCheckout(env, query) {
  const payload = String(query?.invoice_payload || '');
  const match = payload.match(/^sub_plan:(1m|3m|6m|12m):(\d+)$/);
  if (!match) return false;

  const [, planId, buyerId] = match;
  const plan = PLAN_MAP.get(planId);
  if (!plan || String(buyerId) !== String(query.from?.id)) {
    await answerPreCheckoutQuery(env.BOT_TOKEN, query.id, {
      ok: false,
      error_message: 'Некорректный счёт подписки.',
    });
    return true;
  }

  if (query.currency !== 'XTR' || Number(query.total_amount) !== Number(plan.stars)) {
    await answerPreCheckoutQuery(env.BOT_TOKEN, query.id, {
      ok: false,
      error_message: 'Сумма или валюта счёта изменились.',
    });
    return true;
  }

  await answerPreCheckoutQuery(env.BOT_TOKEN, query.id, { ok: true });
  return true;
}

export async function handleSubscriptionPayment(env, user, message) {
  const payment = message?.successful_payment;
  if (!payment) return null;
  const match = String(payment.invoice_payload || '').match(/^sub_plan:(1m|3m|6m|12m):(\d+)$/);
  if (!match) return null;

  const [, planId] = match;
  const plan = PLAN_MAP.get(planId);
  if (!plan) return null;

  const res = await activateSubscription(env, user, planId, {
    chargeId: payment.telegram_payment_charge_id,
    stars: plan.stars,
  });
  return res.ok ? { plan, user: res.user } : null;
}
