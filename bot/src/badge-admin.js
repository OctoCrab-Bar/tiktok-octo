import { BADGE_ICON_MAP, findBadgeIconByCustomEmojiId, tgEmoji } from './emojis.js';
import {
  badgeEntryKey,
  moveBadgeToTopOnGitHub,
  removeBadgeByMatchOnGitHub,
  removeBadgeOnGitHub,
  upsertBadgeOnGitHub,
} from './github.js';
import { appendAuditLog } from './staff.js';
import { findUserIdByTikTokHandle, getUser, listAllKeys, saveUser } from './storage.js';
import { sendMessage } from './telegram.js';
import { parseTikTokHandle } from './tiktok.js';
import { escapeHtml } from './views.js';

const MSK_OFFSET_MS = 3 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const TEMP_BADGE_PREFIX = 'temp_badge:';

export function formatDurationShort(durationMs) {
  const ms = Number(durationMs) || 0;
  if (ms <= 0) return 'Навсегда';
  if (ms % DAY_MS === 0) return `${ms / DAY_MS} дн.`;
  if (ms % (3600 * 1000) === 0) return `${ms / (3600 * 1000)} ч.`;
  return `${Math.max(1, Math.round(ms / 60000))} мин.`;
}

export function formatExpiryDateMsk(ts, { short = false } = {}) {
  if (!ts) return 'Навсегда';
  const d = new Date(Number(ts) + MSK_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, '0');
  if (short) {
    return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} МСК`;
}

export function parseBadgeDuration(raw) {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, reason: 'Укажите срок (например 3, 3д, 12ч или навсегда).' };

  if (/^(0|навсегда|вечно|бессрочно|нет|off|none|forever)$/i.test(text)) {
    return { ok: true, durationMs: 0, days: 0, label: 'Навсегда' };
  }

  if (/^\d{1,3}$/.test(text)) {
    const days = Number.parseInt(text, 10);
    if (days < 1 || days > 365) {
      return { ok: false, reason: 'Срок в днях должен быть от 1 до 365.' };
    }
    const durationMs = days * DAY_MS;
    return { ok: true, durationMs, days, label: formatDurationShort(durationMs) };
  }

  const m = text.match(
    /^\+?(\d{1,4})\s*(м|мин|минут[ауы]?|m|min|ч|час(?:а|ов)?|h|hr|д|дн(?:я|ей)?|d|н|нед(?:ел[юяи])?|w)$/i,
  );
  if (!m) {
    return {
      ok: false,
      reason:
        'Неверный срок. Примеры: <code>3</code>, <code>3д</code>, <code>12ч</code>, <code>навсегда</code>.',
    };
  }

  const amount = Number.parseInt(m[1], 10);
  const unit = m[2].toLowerCase();
  let multMs = 0;
  if (/^(м|мин|минут|m|min)/.test(unit)) multMs = 60 * 1000;
  else if (/^(ч|час|h|hr)/.test(unit)) multMs = 3600 * 1000;
  else if (/^(д|дн|d)/.test(unit)) multMs = DAY_MS;
  else if (/^(н|нед|w)/.test(unit)) multMs = 7 * DAY_MS;

  const durationMs = amount * multMs;
  if (amount <= 0 || multMs <= 0 || durationMs > 365 * DAY_MS) {
    return { ok: false, reason: 'Срок должен быть от 1 минуты до 365 дней.' };
  }
  return {
    ok: true,
    durationMs,
    days: durationMs >= DAY_MS ? Math.round(durationMs / DAY_MS) : 0,
    label: formatDurationShort(durationMs),
  };
}

export async function scheduleTempBadge(
  kv,
  { handle, entry, title, durationMs, expiresAt, grantedBy = null },
) {
  if (!kv || !handle || !entry || !expiresAt) return null;
  const normHandle = String(handle).trim().replace(/^@+/, '').toLowerCase();
  const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const record = {
    id,
    handle: normHandle,
    entry,
    entryKey: badgeEntryKey(entry),
    title: title || entry.title || 'Бейдж',
    durationMs: Number(durationMs) || 0,
    expiresAt: Number(expiresAt),
    grantedBy: grantedBy ? String(grantedBy) : null,
    createdAt: Date.now(),
  };
  await kv.put(`${TEMP_BADGE_PREFIX}${id}`, JSON.stringify(record));
  return record;
}

export async function listTempBadges(kv, handle = null) {
  if (!kv) return [];
  const keys = await listAllKeys(kv, TEMP_BADGE_PREFIX);
  if (keys.length === 0) return [];
  const docs = await Promise.all(keys.map((k) => kv.get(k, 'json')));
  const normHandle = handle ? String(handle).trim().replace(/^@+/, '').toLowerCase() : null;
  return docs
    .filter((d) => d && d.id && (!normHandle || d.handle === normHandle))
    .sort((a, b) => (a.expiresAt || 0) - (b.expiresAt || 0));
}

const ROLE_ALIASES = [
  ['creator', ['разраб', 'разработчик', 'создател', 'creator', 'dev_main']],
  ['designer', ['дизайн', 'дизайнер', 'designer']],
  ['dev', ['плагин', 'plugin', 'dev']],
  ['contributor', ['контриб', 'вклад', 'contributor']],
  ['translator', ['перевод', 'локал', 'translator']],
  ['supporter', ['поддерж', 'донат', 'спонсор', 'supporter']],
  ['bug_hunter', ['баг', 'искатель', 'bug', 'hunter']],
  ['tester', ['тест', 'бета', 'tester']],
  ['moderator', ['модер', 'moderator']],
  ['helper', ['помощ', 'helper']],
  ['ambassador', ['амбас', 'ambassador']],
  ['verified', ['офиц', 'вериф', 'verified']],
];

export function resolveRoleAlias(raw, badgesConfig = null) {
  const token = String(raw || '')
    .trim()
    .toLowerCase();
  if (!token) return null;

  if (badgesConfig?.roles?.[token]) return token;

  for (const [roleKey, prefixes] of ROLE_ALIASES) {
    if (prefixes.some((p) => token.startsWith(p))) {
      return roleKey;
    }
  }

  for (const [roleKey, role] of Object.entries(badgesConfig?.roles || {})) {
    if (
      String(role.title || '')
        .toLowerCase()
        .includes(token)
    ) {
      return roleKey;
    }
  }
  return null;
}

/**
 * Разбирает аргументы команды:
 * /grant [--replace] @handle <роль | иконка | custom_emoji> [| Название] [| Описание]
 */
export function parseGrantArgs(rawArgs, badgesConfig = null, message = null) {
  let trimmed = String(rawArgs || '').trim();
  let mode = 'append';
  let durationMs = 0;

  const consumeFlags = () => {
    let changed = true;
    while (changed) {
      changed = false;
      if (trimmed.startsWith('--replace ')) {
        mode = 'replace';
        trimmed = trimmed.slice('--replace '.length).trim();
        changed = true;
      }
      const ttlMatch = trimmed.match(/^--(?:ttl|days)\s+(\S+)\s+(.+)$/s);
      if (ttlMatch) {
        const parsedTtl = parseBadgeDuration(ttlMatch[1]);
        if (parsedTtl.ok) {
          durationMs = parsedTtl.durationMs;
          trimmed = ttlMatch[2].trim();
          changed = true;
        }
      }
    }
  };

  consumeFlags();
  const spaceIdx = trimmed.search(/\s/);
  if (spaceIdx === -1) return null;

  const handlePart = trimmed.slice(0, spaceIdx);
  let rest = trimmed.slice(spaceIdx + 1).trim();

  let restChanged = true;
  while (restChanged) {
    restChanged = false;
    if (rest.startsWith('--replace ')) {
      mode = 'replace';
      rest = rest.slice('--replace '.length).trim();
      restChanged = true;
    }
    const ttlMatch = rest.match(/^--(?:ttl|days)\s+(\S+)\s+(.+)$/s);
    if (ttlMatch) {
      const parsedTtl = parseBadgeDuration(ttlMatch[1]);
      if (parsedTtl.ok) {
        durationMs = parsedTtl.durationMs;
        rest = ttlMatch[2].trim();
        restChanged = true;
      }
    }
  }

  const inlineDurMatch = rest.match(
    /^(\d{1,3}(?:д|дн(?:я|ей)?|d|ч|час(?:а|ов)?|h|м|мин|m|н|нед|w))\s+(.+)$/is,
  );
  if (inlineDurMatch && durationMs === 0) {
    const parsedDur = parseBadgeDuration(inlineDurMatch[1]);
    if (parsedDur.ok) {
      durationMs = parsedDur.durationMs;
      rest = inlineDurMatch[2].trim();
    }
  }

  const handle = parseTikTokHandle(handlePart);
  if (!handle || !rest) return null;

  // Ищем custom_emoji в entities после @handle
  let detectedEmojiIcon = null;
  if (message?.entities && message.text) {
    const cmdPrefixLen = message.text.indexOf(rest);
    for (const ent of message.entities) {
      if (ent.type === 'custom_emoji' && ent.offset + ent.length > cmdPrefixLen) {
        const mapped = findBadgeIconByCustomEmojiId(ent.custom_emoji_id);
        if (mapped) {
          detectedEmojiIcon = mapped;
          break;
        }
      }
    }
  }

  const parts = rest
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  // Уберём символ-заглушку custom emoji из начала строки, если есть пробел после него
  const first = parts[0];
  const words = first.split(/\s+/).filter(Boolean);
  const customTitle = parts[1] || null;
  const customDesc = parts[2] || null;

  // Проверяем прямое совпадение роли или русского алиаса по первому слову / всей фразе
  const directRole =
    resolveRoleAlias(first, badgesConfig) ||
    (words.length > 1 ? resolveRoleAlias(words[words.length - 1], badgesConfig) : null);

  if (directRole && !detectedEmojiIcon && !customTitle) {
    return {
      handle,
      role: directRole,
      icon: null,
      title: null,
      description: customDesc,
      mode,
      durationMs,
    };
  }

  const isExplicitIcon = Boolean(BADGE_ICON_MAP[words[0]]) || /^\d{2}_[a-z0-9_]+$/i.test(words[0]);
  if (isExplicitIcon) {
    const restTitle = words.slice(1).join(' ').trim();
    return {
      handle,
      role: directRole,
      icon: words[0],
      title: customTitle || restTitle || (directRole ? null : 'Участник'),
      description: customDesc || '',
      mode,
      durationMs,
    };
  }

  if (detectedEmojiIcon) {
    const restText = words.slice(1).join(' ').trim();
    const roleFromRest = resolveRoleAlias(restText, badgesConfig);
    return {
      handle,
      role: roleFromRest,
      icon: detectedEmojiIcon,
      title: customTitle || (roleFromRest ? null : restText || 'Участник'),
      description: customDesc || '',
      mode,
      durationMs,
    };
  }

  if (directRole) {
    return {
      handle,
      role: directRole,
      icon: null,
      title: customTitle,
      description: customDesc,
      mode,
      durationMs,
    };
  }

  return {
    handle,
    role: first,
    icon: null,
    title: customTitle,
    description: customDesc,
    mode,
    durationMs,
  };
}

function wardrobeKey(spec) {
  if (!spec || typeof spec !== 'object') return '';
  if (spec.image) return `img:${spec.image}`;
  return `r:${spec.role || ''}|i:${spec.icon || ''}|t:${spec.title || ''}`;
}

export function addEntryToUserWardrobe(user, entry, resolvedMeta = {}, { expiresAt = null } = {}) {
  if (!user) return;
  const list = Array.isArray(user.wardrobe) ? [...user.wardrobe] : [];
  const item = {
    uid: `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    role: entry.role || null,
    icon: entry.icon || resolvedMeta.icon || null,
    image: entry.image || null,
    title: entry.title || resolvedMeta.title || 'Бейдж',
    description: entry.description || resolvedMeta.description || '',
    accent: entry.accent || null,
    ...(expiresAt ? { expiresAt: Number(expiresAt) } : {}),
  };
  const key = wardrobeKey(item);
  if (key) {
    const existing = list.find((w) => wardrobeKey(w) === key);
    if (existing) {
      if (expiresAt) {
        existing.expiresAt = Number(expiresAt);
        user.wardrobe = list;
      }
    } else {
      list.push(item);
      user.wardrobe = list.slice(0, 30);
    }
  }
}

/**
 * Выдаёт бейдж в badges.json на GitHub и синхронизирует профиль в боте.
 */
export async function grantBadgeAndSync({
  env,
  handle,
  role = null,
  icon = null,
  image = null,
  title = null,
  description = null,
  accent = null,
  mode = 'append',
  durationMs = 0,
  grantedBy = null,
}) {
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  const res = await upsertBadgeOnGitHub({
    repo,
    token: env.GITHUB_TOKEN,
    kv: env.BOT_KV,
    handle,
    role,
    icon,
    image,
    title,
    description,
    accent,
    mode,
  });

  if (!res.ok) return res;

  const cleanDurationMs = Number(durationMs) > 0 ? Number(durationMs) : 0;
  const expiresAt = cleanDurationMs > 0 ? Date.now() + cleanDurationMs : null;
  if (expiresAt && env.BOT_KV) {
    await scheduleTempBadge(env.BOT_KV, {
      handle: res.handle,
      entry: res.entry,
      title: res.title,
      durationMs: cleanDurationMs,
      expiresAt,
      grantedBy,
    });
  }

  const ownerId = await findUserIdByTikTokHandle(env.BOT_KV, res.handle);
  if (ownerId) {
    const owner = await getUser(env.BOT_KV, ownerId);
    owner.badge = res.title;
    owner.badgeIcon = res.icon;
    owner.badgeDescription = res.description;
    addEntryToUserWardrobe(
      owner,
      res.entry,
      {
        icon: res.icon,
        title: res.title,
        description: res.description,
      },
      { expiresAt },
    );
    await saveUser(env.BOT_KV, owner);

    const ttlText = expiresAt
      ? ` (временно: ${formatDurationShort(cleanDurationMs)}, до ${formatExpiryDateMsk(expiresAt)})`
      : '';
    await sendMessage(
      env.BOT_TOKEN,
      ownerId,
      `${tgEmoji('star', '⭐')} На профиль @${escapeHtml(res.handle)} надет значок <b>${escapeHtml(res.title)}</b>${escapeHtml(ttlText)} — он уже отправлен в репозиторий TikTok Octo!`,
    ).catch(() => {});
  }

  return { ...res, durationMs: cleanDurationMs, expiresAt };
}

/**
 * Снимает истёкшие временные значки из badges.json и уведомляет владельцев.
 */
export async function processExpiredBadges(env) {
  const kv = env?.BOT_KV;
  if (!kv || !env?.GITHUB_TOKEN) return 0;
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  const records = await listTempBadges(kv);
  const now = Date.now();
  let removedCount = 0;

  for (const rec of records) {
    if (!rec.expiresAt || now < Number(rec.expiresAt)) continue;
    const res = await removeBadgeByMatchOnGitHub({
      repo,
      token: env.GITHUB_TOKEN,
      kv,
      handle: rec.handle,
      matchEntry: rec.entry,
    }).catch(() => null);
    if (!res?.ok) continue;

    await kv.delete(`${TEMP_BADGE_PREFIX}${rec.id}`);
    removedCount += 1;

    const ownerId = await findUserIdByTikTokHandle(kv, rec.handle);
    if (ownerId) {
      const owner = await getUser(kv, ownerId);
      const targetWKey = wardrobeKey(rec.entry);
      if (Array.isArray(owner.wardrobe)) {
        owner.wardrobe = owner.wardrobe.filter((w) => wardrobeKey(w) !== targetWKey);
      }
      const remaining = res.badgesConfig?.users?.[rec.handle];
      if (remaining) {
        const first = Array.isArray(remaining) ? remaining[0] : remaining;
        const spec = typeof first === 'string' ? { role: first } : first || {};
        const roleMeta = spec.role ? res.badgesConfig?.roles?.[spec.role] : null;
        owner.badge = spec.title || roleMeta?.title || 'Участник';
        owner.badgeIcon = spec.icon || roleMeta?.icon || null;
        owner.badgeDescription = spec.description || roleMeta?.description || null;
      } else {
        owner.badge = 'Пользователь';
        owner.badgeIcon = null;
        owner.badgeDescription = null;
      }
      await saveUser(kv, owner);

      await sendMessage(
        env.BOT_TOKEN,
        ownerId,
        `${tgEmoji('bell', '⏳')} Срок действия временного значка <b>${escapeHtml(rec.title)}</b> на профиле @${escapeHtml(rec.handle)} истёк — значок снят.`,
      ).catch(() => {});
    }

    await appendAuditLog(kv, {
      actorId: 'cron',
      actorName: 'Автоснятие',
      action: 'Истёк временный значок',
      target: `@${rec.handle}`,
      details: rec.title || '',
    });
  }

  return removedCount;
}

/**
 * Перемещает значок на 1-е место (главный) и обновляет профиль владельца в боте.
 */
export async function moveBadgeToTopAndSync({ env, handle, index }) {
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  const res = await moveBadgeToTopOnGitHub({
    repo,
    token: env.GITHUB_TOKEN,
    kv: env.BOT_KV,
    handle,
    index,
  });

  if (!res.ok) return res;

  const ownerId = await findUserIdByTikTokHandle(env.BOT_KV, res.handle);
  if (ownerId) {
    const owner = await getUser(env.BOT_KV, ownerId);
    const firstRaw = res.badgesConfig?.users?.[res.handle];
    const first = Array.isArray(firstRaw) ? firstRaw[0] : firstRaw;
    if (first) {
      const spec = typeof first === 'string' ? { role: first } : first;
      const roleMeta = spec.role ? res.badgesConfig?.roles?.[spec.role] : null;
      owner.badge = spec.title || roleMeta?.title || 'Участник';
      owner.badgeIcon = spec.icon || roleMeta?.icon || null;
      owner.badgeDescription = spec.description || roleMeta?.description || null;
      await saveUser(env.BOT_KV, owner);
    }
  }

  return res;
}

/**
 * Снимает бейдж (или конкретный индекс) из badges.json на GitHub и обновляет профиль в боте.
 */
export async function ungrantBadgeAndSync({ env, handle, index = null }) {
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  const res = await removeBadgeOnGitHub({
    repo,
    token: env.GITHUB_TOKEN,
    kv: env.BOT_KV,
    handle,
    index,
  });

  if (!res.ok) return res;

  const ownerId = await findUserIdByTikTokHandle(env.BOT_KV, res.handle);
  if (ownerId) {
    const owner = await getUser(env.BOT_KV, ownerId);
    const remaining = res.badgesConfig?.users?.[res.handle];
    if (remaining) {
      const first = Array.isArray(remaining) ? remaining[0] : remaining;
      const spec = typeof first === 'string' ? { role: first } : first || {};
      const roleMeta = spec.role ? res.badgesConfig?.roles?.[spec.role] : null;
      owner.badge = spec.title || roleMeta?.title || 'Участник';
      owner.badgeIcon = spec.icon || roleMeta?.icon || null;
      owner.badgeDescription = spec.description || roleMeta?.description || null;
    } else {
      owner.badge = 'Пользователь';
      owner.badgeIcon = null;
      owner.badgeDescription = null;
    }
    await saveUser(env.BOT_KV, owner);
  }

  return res;
}
