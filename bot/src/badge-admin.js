import { BADGE_ICON_MAP, findBadgeIconByCustomEmojiId, tgEmoji } from './emojis.js';
import { moveBadgeToTopOnGitHub, removeBadgeOnGitHub, upsertBadgeOnGitHub } from './github.js';
import { findUserIdByTikTokHandle, getUser, saveUser } from './storage.js';
import { sendMessage } from './telegram.js';
import { parseTikTokHandle } from './tiktok.js';
import { escapeHtml } from './views.js';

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
  if (trimmed.startsWith('--replace ')) {
    mode = 'replace';
    trimmed = trimmed.slice('--replace '.length).trim();
  }
  const spaceIdx = trimmed.search(/\s/);
  if (spaceIdx === -1) return null;

  const handlePart = trimmed.slice(0, spaceIdx);
  let rest = trimmed.slice(spaceIdx + 1).trim();
  if (rest.startsWith('--replace ')) {
    mode = 'replace';
    rest = rest.slice('--replace '.length).trim();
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
    };
  }

  return {
    handle,
    role: first,
    icon: null,
    title: customTitle,
    description: customDesc,
    mode,
  };
}

function wardrobeKey(spec) {
  if (!spec || typeof spec !== 'object') return '';
  if (spec.image) return `img:${spec.image}`;
  return `r:${spec.role || ''}|i:${spec.icon || ''}|t:${spec.title || ''}`;
}

export function addEntryToUserWardrobe(user, entry, resolvedMeta = {}) {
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
  };
  const key = wardrobeKey(item);
  if (key && !list.some((w) => wardrobeKey(w) === key)) {
    list.push(item);
    user.wardrobe = list.slice(0, 30);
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

  const ownerId = await findUserIdByTikTokHandle(env.BOT_KV, res.handle);
  if (ownerId) {
    const owner = await getUser(env.BOT_KV, ownerId);
    owner.badge = res.title;
    owner.badgeIcon = res.icon;
    owner.badgeDescription = res.description;
    addEntryToUserWardrobe(owner, res.entry, {
      icon: res.icon,
      title: res.title,
      description: res.description,
    });
    await saveUser(env.BOT_KV, owner);

    await sendMessage(
      env.BOT_TOKEN,
      ownerId,
      `${tgEmoji('star', '⭐')} На профиль @${escapeHtml(res.handle)} надет значок <b>${escapeHtml(res.title)}</b> — он уже отправлен в репозиторий TikTok Octo!`,
    ).catch(() => {});
  }

  return res;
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
