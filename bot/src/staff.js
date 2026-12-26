import { listAllKeys, getUser } from './storage.js';
import {
  copyMessage,
  editRichMessage,
  sendDocumentById,
  sendPhoto,
  sendRichMessage,
} from './telegram.js';

export const PERMISSIONS = {
  tickets: 'Тикеты',
  verify: 'Верификация TikTok',
  orders: 'Модерация заказов',
  badges: 'Выдача бейджей',
  users: 'Поиск и баны',
  promos: 'Промокоды',
  contests: 'Конкурсы',
  releases: 'Релизы',
  broadcast: 'Рассылки',
  refund: 'Возврат Stars',
  manage_staff: 'Команда',
  audit: 'Журнал аудита',
};

export const ALL_PERMISSION_KEYS = Object.keys(PERMISSIONS);

export const STAFF_ROLES = {
  owner: {
    key: 'owner',
    label: '👑 Владелец',
    shortLabel: 'Владелец',
    rank: 100,
    permissions: [...ALL_PERMISSION_KEYS],
  },
  head_admin: {
    key: 'head_admin',
    label: '🛡️ Главный админ',
    shortLabel: 'Главный админ',
    rank: 80,
    permissions: [...ALL_PERMISSION_KEYS],
  },
  admin: {
    key: 'admin',
    label: '⚡ Администратор',
    shortLabel: 'Администратор',
    rank: 60,
    permissions: [
      'tickets',
      'verify',
      'orders',
      'badges',
      'users',
      'promos',
      'contests',
      'releases',
      'audit',
    ],
  },
  senior_mod: {
    key: 'senior_mod',
    label: '🧭 Старший модератор',
    shortLabel: 'Ст. модератор',
    rank: 50,
    permissions: ['tickets', 'verify', 'orders', 'badges', 'users', 'audit'],
  },
  moderator: {
    key: 'moderator',
    label: '🔨 Модератор',
    shortLabel: 'Модератор',
    rank: 40,
    permissions: ['tickets', 'verify', 'orders', 'users'],
  },
  badge_mod: {
    key: 'badge_mod',
    label: '🎨 Модератор значков',
    shortLabel: 'Модер значков',
    rank: 35,
    permissions: ['orders', 'verify', 'badges', 'users'],
  },
  support: {
    key: 'support',
    label: '💬 Поддержка',
    shortLabel: 'Поддержка',
    rank: 20,
    permissions: ['tickets', 'users'],
  },
};

export const ASSIGNABLE_ROLE_KEYS = [
  'head_admin',
  'admin',
  'senior_mod',
  'moderator',
  'badge_mod',
  'support',
];

export function parseEnvIdList(raw) {
  return String(raw || '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s));
}

function getEnvStaffMap(env = {}) {
  const map = new Map();
  for (const id of parseEnvIdList(env.MODERATOR_IDS)) {
    map.set(id, 'moderator');
  }
  for (const id of parseEnvIdList(env.ADMIN_IDS)) {
    map.set(id, 'admin');
  }
  for (const id of parseEnvIdList(env.OWNER_IDS)) {
    map.set(id, 'owner');
  }
  for (const id of parseEnvIdList(env.ADMIN_ID)) {
    map.set(id, 'owner');
  }
  return map;
}

function buildEffectiveStaff(userId, roleKey, kvRecord = null, envSource = false, userMeta = null) {
  const roleMeta = STAFF_ROLES[roleKey] || STAFF_ROLES.support;
  const extraPerms = Array.isArray(kvRecord?.extraPerms) ? kvRecord.extraPerms : [];
  const revokedPerms = Array.isArray(kvRecord?.revokedPerms) ? kvRecord.revokedPerms : [];

  const permSet = new Set(roleMeta.permissions);
  if (roleKey !== 'owner') {
    for (const p of extraPerms) {
      if (PERMISSIONS[p]) permSet.add(p);
    }
    for (const p of revokedPerms) {
      permSet.delete(p);
    }
  }

  return {
    userId: String(userId),
    role: roleKey,
    roleLabel: roleMeta.label,
    shortLabel: roleMeta.shortLabel,
    rank: roleMeta.rank,
    permissions: permSet,
    extraPerms,
    revokedPerms,
    muted: Boolean(kvRecord?.muted),
    source: envSource ? 'env' : 'kv',
    username: kvRecord?.username || userMeta?.username || null,
    firstName: kvRecord?.firstName || userMeta?.firstName || null,
    addedBy: kvRecord?.addedBy || null,
    addedAt: kvRecord?.addedAt || null,
  };
}

export async function resolveStaff(kv, userId, env = {}) {
  if (!userId) return null;
  const id = String(userId);
  const envMap = getEnvStaffMap(env);
  const envRole = envMap.get(id) || null;

  const [kvRecord, prefs, userMeta] = await Promise.all([
    kv ? kv.get(`staff:${id}`, 'json') : null,
    kv ? kv.get(`staff_prefs:${id}`, 'json') : null,
    kv ? kv.get(`user:${id}`, 'json') : null,
  ]);

  if (envRole === 'owner') {
    return buildEffectiveStaff(id, 'owner', { muted: Boolean(prefs?.muted) }, true, userMeta);
  }

  if (kvRecord && STAFF_ROLES[kvRecord.role]) {
    return buildEffectiveStaff(id, kvRecord.role, kvRecord, Boolean(envRole), userMeta);
  }

  if (envRole && STAFF_ROLES[envRole]) {
    return buildEffectiveStaff(id, envRole, { muted: Boolean(prefs?.muted) }, true, userMeta);
  }

  return null;
}

export function hasPermission(member, perm) {
  if (!member) return false;
  if (member.role === 'owner') return true;
  return member.permissions instanceof Set
    ? member.permissions.has(perm)
    : Array.isArray(member.permissions) && member.permissions.includes(perm);
}

export function canManageTarget(actor, target) {
  if (!actor || !hasPermission(actor, 'manage_staff')) return false;
  if (!target) return false;
  const targetRank = typeof target === 'string' ? STAFF_ROLES[target]?.rank || 0 : target.rank || 0;
  if (target.userId && String(target.userId) === String(actor.userId)) return false;
  if (actor.role === 'owner') return targetRank < 100;
  return actor.rank > targetRank;
}

export async function listStaff(kv, env = {}) {
  const envMap = getEnvStaffMap(env);
  const kvKeys = kv ? await listAllKeys(kv, 'staff:') : [];
  const ids = new Set(envMap.keys());
  for (const key of kvKeys) {
    ids.add(key.slice('staff:'.length));
  }

  const members = await Promise.all([...ids].map((id) => resolveStaff(kv, id, env)));
  return members
    .filter(Boolean)
    .sort((a, b) => b.rank - a.rank || Number(a.userId) - Number(b.userId));
}

export async function upsertStaff(
  kv,
  { userId, role, addedBy = null, username = null, firstName = null },
) {
  const id = String(userId);
  if (!STAFF_ROLES[role] || role === 'owner') {
    return { ok: false, reason: 'Недопустимая роль сотрудника.' };
  }
  const existing = await kv.get(`staff:${id}`, 'json');
  const userDoc = await getUser(kv, id).catch(() => null);
  const record = {
    userId: id,
    role,
    extraPerms: Array.isArray(existing?.extraPerms) ? existing.extraPerms : [],
    revokedPerms: Array.isArray(existing?.revokedPerms) ? existing.revokedPerms : [],
    muted: Boolean(existing?.muted),
    username: username || existing?.username || userDoc?.username || null,
    firstName: firstName || existing?.firstName || userDoc?.firstName || null,
    addedBy: addedBy || existing?.addedBy || null,
    addedAt: existing?.addedAt || Date.now(),
    updatedAt: Date.now(),
  };
  await kv.put(`staff:${id}`, JSON.stringify(record));
  return { ok: true, record };
}

export async function removeStaff(kv, userId) {
  await kv.delete(`staff:${String(userId)}`);
}

export async function toggleStaffPermission(kv, userId, perm, env = {}) {
  if (!PERMISSIONS[perm]) return null;
  const id = String(userId);
  const resolved = await resolveStaff(kv, id, env);
  if (!resolved || resolved.role === 'owner') return null;

  let record = await kv.get(`staff:${id}`, 'json');
  if (!record) {
    record = {
      userId: id,
      role: resolved.role,
      extraPerms: [],
      revokedPerms: [],
      muted: resolved.muted,
      username: resolved.username,
      firstName: resolved.firstName,
      addedAt: Date.now(),
    };
  }

  const roleMeta = STAFF_ROLES[record.role] || STAFF_ROLES.support;
  const baseHas = roleMeta.permissions.includes(perm);
  const extra = new Set(Array.isArray(record.extraPerms) ? record.extraPerms : []);
  const revoked = new Set(Array.isArray(record.revokedPerms) ? record.revokedPerms : []);

  const currentlyHas = (baseHas && !revoked.has(perm)) || extra.has(perm);
  if (currentlyHas) {
    extra.delete(perm);
    if (baseHas) revoked.add(perm);
  } else {
    revoked.delete(perm);
    if (!baseHas) extra.add(perm);
  }

  record.extraPerms = [...extra];
  record.revokedPerms = [...revoked];
  record.updatedAt = Date.now();
  await kv.put(`staff:${id}`, JSON.stringify(record));
  return resolveStaff(kv, id, env);
}

export async function toggleStaffMute(kv, userId, env = {}) {
  const id = String(userId);
  const resolved = await resolveStaff(kv, id, env);
  if (!resolved) return null;

  const nextMuted = !resolved.muted;
  const kvStaff = await kv.get(`staff:${id}`, 'json');
  if (kvStaff) {
    kvStaff.muted = nextMuted;
    kvStaff.updatedAt = Date.now();
    await kv.put(`staff:${id}`, JSON.stringify(kvStaff));
  } else {
    await kv.put(`staff_prefs:${id}`, JSON.stringify({ muted: nextMuted }));
  }
  return resolveStaff(kv, id, env);
}

export const DEFAULT_ADMIN_MENTION = '@itschur';

export function formatAdminMentions(members = [], fallback = DEFAULT_ADMIN_MENTION) {
  const admins = (Array.isArray(members) ? members : []).filter((m) => (m?.rank || 0) >= 60);
  const activeAdmins = admins.filter((m) => !m.muted);
  const pool = activeAdmins.length > 0 ? activeAdmins : admins;
  const seen = new Set();
  const mentions = [];
  for (const m of pool) {
    const uname = String(m?.username || '')
      .trim()
      .replace(/^@+/, '');
    if (!uname) continue;
    const key = uname.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    mentions.push(`@${uname}`);
  }
  if (mentions.length === 0 && fallback) {
    mentions.push(fallback);
  }
  return mentions.join(', ');
}

export async function getAdminMentions(env) {
  const members = await listStaff(env?.BOT_KV, env);
  return formatAdminMentions(members);
}

export async function getStaffChatId(kv, env = {}) {
  const fromKv = kv ? await kv.get('config:staff_chat_id') : null;
  if (fromKv) return fromKv;
  return env.STAFF_CHAT_ID ? String(env.STAFF_CHAT_ID) : null;
}

export async function setStaffChatId(kv, chatId) {
  if (!chatId) {
    await kv.delete('config:staff_chat_id');
    return null;
  }
  await kv.put('config:staff_chat_id', String(chatId));
  return String(chatId);
}

export async function notifyStaff(
  env,
  permission,
  richMessage,
  {
    mediaCopy = null,
    photoFileId = null,
    photoIsDocument = false,
    photoCaption = null,
    trackKey = null,
    excludeUserId = null,
    minRank = 0,
  } = {},
) {
  const [members, staffChatId] = await Promise.all([
    listStaff(env.BOT_KV, env),
    getStaffChatId(env.BOT_KV, env),
  ]);

  const targets = new Set();
  for (const m of members) {
    if (m.muted) continue;
    if (excludeUserId && String(m.userId) === String(excludeUserId)) continue;
    if (minRank > 0 && (m.rank || 0) < minRank) continue;
    if (!permission || hasPermission(m, permission)) {
      targets.add(String(m.userId));
    }
  }
  if (staffChatId) {
    targets.add(String(staffChatId));
  }

  const delivered = [];
  for (const chatId of targets) {
    try {
      let mediaMessageId = null;
      if (mediaCopy) {
        const copied = await copyMessage(
          env.BOT_TOKEN,
          chatId,
          mediaCopy.fromChatId,
          mediaCopy.messageId,
        ).catch(() => null);
        mediaMessageId = copied?.message_id || null;
      } else if (photoFileId) {
        const extra = photoCaption ? { caption: photoCaption } : {};
        const sentMedia = photoIsDocument
          ? await sendDocumentById(env.BOT_TOKEN, chatId, photoFileId, extra).catch(() => null)
          : await sendPhoto(env.BOT_TOKEN, chatId, photoFileId, extra).catch(() => null);
        mediaMessageId = sentMedia?.message_id || null;
      }

      const sentCard = await sendRichMessage(env.BOT_TOKEN, chatId, richMessage);
      if (sentCard?.message_id) {
        delivered.push({
          chatId,
          messageId: sentCard.message_id,
          mediaMessageId,
        });
      }
    } catch {
      // Сотрудник мог не запускать бота или заблокировать его
    }
  }

  if (trackKey && delivered.length > 0 && env.BOT_KV) {
    await env.BOT_KV.put(`tracked:${trackKey}`, JSON.stringify(delivered), {
      expirationTtl: 60 * 60 * 24 * 14,
    });
  }

  return delivered;
}

export async function updateTrackedStaffCards(env, trackKey, richMessage) {
  if (!trackKey || !env.BOT_KV) return;
  const tracked = await env.BOT_KV.get(`tracked:${trackKey}`, 'json');
  if (!Array.isArray(tracked) || tracked.length === 0) return;

  await Promise.all(
    tracked.map((item) =>
      editRichMessage(env.BOT_TOKEN, item.chatId, item.messageId, richMessage).catch(() => {}),
    ),
  );
}

export async function appendAuditLog(
  kv,
  { actorId, actorName, action, target = '', details = '' },
) {
  if (!kv) return;
  const existing = (await kv.get('audit:log', 'json')) || [];
  const next = [
    {
      at: Date.now(),
      actorId: String(actorId),
      actorName: actorName || String(actorId),
      action,
      target,
      details,
    },
    ...(Array.isArray(existing) ? existing : []),
  ].slice(0, 50);
  await kv.put('audit:log', JSON.stringify(next));
}

export async function getAuditLog(kv, limit = 15) {
  if (!kv) return [];
  const list = (await kv.get('audit:log', 'json')) || [];
  return Array.isArray(list) ? list.slice(0, limit) : [];
}

export async function getStaffKpi(kv, userId) {
  const empty = {
    ticketsClosed: 0,
    ordersReviewed: 0,
    verificationsReviewed: 0,
    ratingUp: 0,
    ratingDown: 0,
  };
  if (!kv || !userId) return empty;
  const saved = await kv.get(`staff_kpi:${userId}`, 'json');
  return { ...empty, ...(saved || {}) };
}

export async function incrementStaffKpi(kv, userId, field) {
  if (!kv || !userId || !field) return null;
  const kpi = await getStaffKpi(kv, userId);
  kpi[field] = (Number(kpi[field]) || 0) + 1;
  await kv.put(`staff_kpi:${userId}`, JSON.stringify(kpi));
  return kpi;
}

export async function listStaffKpi(kv, env = {}) {
  const members = await listStaff(kv, env);
  const rows = await Promise.all(
    members.map(async (m) => ({
      member: m,
      kpi: await getStaffKpi(kv, m.userId),
    })),
  );
  return rows.sort(
    (a, b) =>
      b.kpi.ticketsClosed +
      b.kpi.ordersReviewed +
      b.kpi.verificationsReviewed -
      (a.kpi.ticketsClosed + a.kpi.ordersReviewed + a.kpi.verificationsReviewed),
  );
}
