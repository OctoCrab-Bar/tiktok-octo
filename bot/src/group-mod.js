import { formatDurationShort, formatExpiryDateMsk } from './badge-admin.js';
import { isAuthorizedContestChannel, saveAuthorizedContestChannel } from './contest.js';
import { tgEmoji } from './emojis.js';
import { handleGroupAiMessage, handleGroupAiModeration } from './group-ai.js';
import { handleGroupFunMessage } from './group-fun.js';
import { appendAuditLog, getStaffChatId, hasPermission, resolveStaff } from './staff.js';
import { findUserIdByTelegramUsername } from './storage.js';
import {
  answerCallbackQuery,
  banChatMember,
  deleteMessage,
  editRichMessage,
  getChat,
  getChatMember,
  getMe,
  leaveChat,
  pinChatMessage,
  restrictChatMember,
  sendMessage,
  sendRichMessage,
  unbanChatMember,
  unpinChatMessage,
} from './telegram.js';
import { escapeHtml, richButtonsRow, richTable, richTitle } from './views.js';

/**
 * Команды, доступные только в личных сообщениях (ЛС) бота.
 * В беседах они никогда не выполняются и по умолчанию удаляются ботом.
 */
export const DM_ONLY_COMMANDS = new Set([
  'start',
  'menu',
  'shop',
  'wardrobe',
  'top',
  'check',
  'promo',
  'promo_create',
  'download',
  'tiktok',
  'badge',
  'feedback',
  'help',
  'agent',
  'cancel',
  'admin',
  'orders',
  'tickets',
  'staff',
  'find',
  'roles',
  'grant',
  'addbadge',
  'ungrant',
  'reply',
  'close',
  'verify',
  'refund',
  'broadcast',
  'check_releases',
  'sync_commands',
  'macro',
]);

/**
 * Команды для обычных участников в группах (scope: all_group_chats).
 */
export const GROUP_USER_COMMANDS = [
  { command: 'ai', description: 'Короткий ответ ИИ на любой вопрос' },
  { command: 'rules', description: 'Правила беседы' },
  { command: 'report', description: 'Пожаловаться модераторам (в ответ)' },
  { command: 'warns', description: 'Мои предупреждения в беседе' },
  { command: 'ranks', description: 'Список рангов модераторов беседы' },
  { command: 'fun', description: 'Фан-команды (РП, игры, карма, браки)' },
];

/**
 * Команды для администраторов бесед (scope: all_chat_administrators).
 */
export const GROUP_ADMIN_COMMANDS = [
  { command: 'ban', description: 'Забанить участника (реплай или ID)' },
  { command: 'unban', description: 'Разбанить участника' },
  { command: 'mute', description: 'Замутить участника (/mute 1h причина)' },
  { command: 'unmute', description: 'Снять мут с участника' },
  { command: 'kick', description: 'Кикнуть участника из беседы' },
  { command: 'warn', description: 'Выдать предупреждение' },
  { command: 'unwarn', description: 'Снять предупреждение (или all)' },
  { command: 'warns', description: 'Посмотреть предупреждения' },
  { command: 'del', description: 'Удалить сообщение (в ответ)' },
  { command: 'pin', description: 'Закрепить сообщение (в ответ)' },
  { command: 'unpin', description: 'Открепить сообщение' },
  { command: 'rules', description: 'Показать правила беседы' },
  { command: 'setrules', description: 'Задать правила беседы' },
  { command: 'setwelcome', description: 'Задать текст приветствия' },
  { command: 'stopwords', description: 'Стоп-слова (add / del / list / clear)' },
  { command: 'setrank', description: 'Выдать ранг модератору (1–3)' },
  { command: 'delrank', description: 'Снять ранг модератора' },
  { command: 'ranks', description: 'Список рангов модераторов беседы' },
  { command: 'report', description: 'Пожаловаться модераторам' },
  { command: 'ai', description: 'Короткий ответ ИИ на любой вопрос' },
  { command: 'fun', description: 'Фан-команды (РП, игры, карма, браки)' },
  { command: 'sanctions', description: 'Муты, варны и баны беседы' },
  { command: 'modsettings', description: 'Настройки модерации беседы' },
  { command: 'modcheck', description: 'Проверить права бота в беседе' },
  { command: 'modhelp', description: 'Все команды по категориям' },
];

export const GROUP_RANKS = {
  0: { level: 0, label: 'Участник', short: 'Участник', emoji: '👤' },
  1: { level: 1, label: '🛡️ Помощник (1)', short: 'Помощник', emoji: '🛡️' },
  2: { level: 2, label: '⚡ Модератор (2)', short: 'Модератор', emoji: '⚡' },
  3: { level: 3, label: '👑 Админ (3)', short: 'Админ', emoji: '👑' },
  4: { level: 4, label: '👑 Владелец', short: 'Владелец', emoji: '👑' },
};

export const DEFAULT_GROUP_RULES = [
  '1. Уважайте участников беседы — без оскорблений, травли и провокаций.',
  '2. Запрещён спам, флуд, реклама и подозрительные ссылки.',
  '3. Не публикуйте 18+ / шок-контент и материалы, нарушающие правила Telegram.',
  '4. Соблюдайте тематику чата и указания модераторов.',
  '5. Увидели нарушение — ответьте на сообщение командой /report (или «жалоба»).',
].join('\n');

const COMMAND_MIN_RANK = {
  // Ранг 1 — Помощник
  del: 1,
  warn: 1,
  unwarn: 1,
  mute: 1,
  unmute: 1,
  sanctions: 1,
  mutes: 1,
  bans: 1,
  warnlist: 1,
  modhelp: 1,
  modcheck: 1,
  // Ранг 2 — Модератор
  ban: 2,
  unban: 2,
  kick: 2,
  resetwarns: 2,
  pin: 2,
  unpin: 2,
  setrules: 2,
  setwelcome: 2,
  welcome: 2,
  testwelcome: 2,
  aitoggle: 2,
  aimodtoggle: 2,
  aipunish: 2,
  stopwords: 2,
  setrank: 2,
  promote: 2,
  demote: 2,
  delrank: 2,
  // Ранг 3 — Админ (и TG-админы)
  modsettings: 3,
  // Только владелец бота
  mute_sticker: 4,
};

export const OWNER_MUTE_STICKER_MINUTES = 5;
const OWNER_MUTE_STICKER_SEC = OWNER_MUTE_STICKER_MINUTES * 60;
const OWNER_MUTE_STICKER_KEY = 'gmod:owner_mute_sticker';

export const DEFAULT_GROUP_SETTINGS = {
  deleteDmCommands: true,
  deleteServiceMessages: false,
  antiLinks: false,
  antiForwards: false,
  antiFlood: false,
  floodLimit: 5,
  floodWindowSec: 8,
  stopWordsEnabled: false,
  stopWords: [],
  welcomeEnabled: true,
  welcomeExplicit: false,
  welcomeText: '',
  captchaEnabled: false,
  warnLimit: 3,
  warnAction: 'mute', // 'mute' | 'kick' | 'ban'
  rules: '',
  rulesDisabled: false,
  logToStaffChat: false,
  funEnabled: true,
  aiEnabled: true,
  aiModEnabled: true,
  aiPunishEnabled: true,
};

const TOGGLEABLE_SETTINGS = new Set([
  'deleteDmCommands',
  'deleteServiceMessages',
  'antiLinks',
  'antiForwards',
  'antiFlood',
  'stopWordsEnabled',
  'welcomeEnabled',
  'captchaEnabled',
  'logToStaffChat',
  'funEnabled',
  'aiEnabled',
  'aiModEnabled',
  'aiPunishEnabled',
]);

const MUTED_PERMISSIONS = {
  can_send_messages: false,
  can_send_audios: false,
  can_send_documents: false,
  can_send_photos: false,
  can_send_videos: false,
  can_send_video_notes: false,
  can_send_voice_notes: false,
  can_send_polls: false,
  can_send_other_messages: false,
  can_add_web_page_previews: false,
};

const UNMUTED_PERMISSIONS = {
  can_send_messages: true,
  can_send_audios: true,
  can_send_documents: true,
  can_send_photos: true,
  can_send_videos: true,
  can_send_video_notes: true,
  can_send_voice_notes: true,
  can_send_polls: true,
  can_send_other_messages: true,
  can_add_web_page_previews: true,
};

const WARN_ACTION_LABELS = {
  mute: 'Мут 24 ч',
  kick: 'Кик',
  ban: 'Бан',
};

const SYSTEM_USER_IDS = {
  TELEGRAM: '777000',
  GROUP_ANONYMOUS: '1087968824',
  CHANNEL_BOT: '136817688',
};

const LINK_RE = /((https?:\/\/)|(t\.me\/)|(telegram\.me\/)|(www\.))\S+/i;

const botInfoCache = new Map();

async function getBotInfo(env) {
  const token = env?.BOT_TOKEN;
  if (!token) return null;
  const cached = botInfoCache.get(token);
  if (cached) return cached;
  const me = await getMe(token).catch(() => null);
  if (me && me.id) {
    const info = {
      id: String(me.id),
      username: me.username ? String(me.username).toLowerCase() : '',
    };
    botInfoCache.set(token, info);
    return info;
  }
  const envUser = env.BOT_USERNAME ? String(env.BOT_USERNAME).replace(/^@+/, '').toLowerCase() : '';
  return envUser ? { id: '', username: envUser } : null;
}

function cfgKey(chatId) {
  return `gmod:cfg:${chatId}`;
}

function warnsKey(chatId, userId) {
  return `gmod:warns:${chatId}:${userId}`;
}

function floodKey(chatId, userId) {
  return `gmod:flood:${chatId}:${userId}`;
}

function ranksKey(chatId) {
  return `gmod:ranks:${chatId}`;
}

export async function getGroupRanks(kv, chatId) {
  if (!kv || !chatId) return {};
  const saved = await kv.get(ranksKey(chatId), 'json');
  return saved && typeof saved === 'object' ? saved : {};
}

export async function saveGroupRanks(kv, chatId, ranks) {
  if (!kv || !chatId) return ranks;
  await kv.put(ranksKey(chatId), JSON.stringify(ranks || {}));
  return ranks;
}

export function parseRankLevel(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (/^(0|участник|снять|нет|none|off)$/.test(s)) return 0;
  if (/^(1|помощник|помощника|помощником|хелпер|helper|мл|1ранг)$/.test(s)) return 1;
  if (/^(2|модер|модера|модератор|модератора|модератором|mod|moderator|2ранг)$/.test(s)) return 2;
  if (
    /^(3|админ|админа|админом|администратор|администратора|администратором|admin|3ранг)$/.test(s)
  ) {
    return 3;
  }
  return null;
}

export async function getGroupSettings(kv, chatId) {
  if (!kv) return { ...DEFAULT_GROUP_SETTINGS, stopWords: [] };
  const saved = await kv.get(cfgKey(chatId), 'json');
  if (!saved || typeof saved !== 'object') {
    return { ...DEFAULT_GROUP_SETTINGS, stopWords: [] };
  }
  return {
    ...DEFAULT_GROUP_SETTINGS,
    ...saved,
    welcomeEnabled: saved.welcomeExplicit === true ? Boolean(saved.welcomeEnabled) : true,
    stopWords: Array.isArray(saved.stopWords) ? saved.stopWords : [],
  };
}

export function getEffectiveRules(settings) {
  if (settings?.rulesDisabled) return '';
  if (settings?.rules && String(settings.rules).trim()) {
    return String(settings.rules).trim();
  }
  return DEFAULT_GROUP_RULES;
}

export async function saveGroupSettings(kv, chatId, settings) {
  if (!kv) return settings;
  const clean = {
    ...DEFAULT_GROUP_SETTINGS,
    ...settings,
    stopWords: Array.isArray(settings.stopWords) ? settings.stopWords : [],
  };
  await kv.put(cfgKey(chatId), JSON.stringify(clean));
  return clean;
}

function stickerIds(sticker) {
  return {
    uniqueId: String(sticker?.file_unique_id || '').trim(),
    fileId: String(sticker?.file_id || '').trim(),
  };
}

export async function getOwnerMuteSticker(kv) {
  if (!kv) return null;
  const saved = await kv.get(OWNER_MUTE_STICKER_KEY, 'json');
  if (!saved || typeof saved !== 'object') return null;
  const uniqueId = String(saved.uniqueId || '').trim();
  const fileId = String(saved.fileId || '').trim();
  if (!uniqueId && !fileId) return null;
  return { ...saved, uniqueId, fileId };
}

export async function setOwnerMuteSticker(kv, sticker, setBy = null) {
  if (!kv) return null;
  const { uniqueId, fileId } = stickerIds(sticker);
  if (!uniqueId && !fileId) return null;
  const record = {
    uniqueId,
    fileId,
    setBy: setBy ? String(setBy) : null,
    setAt: Date.now(),
  };
  await kv.put(OWNER_MUTE_STICKER_KEY, JSON.stringify(record));
  return record;
}

export async function clearOwnerMuteSticker(kv) {
  if (!kv) return;
  await kv.delete(OWNER_MUTE_STICKER_KEY);
}

function matchesOwnerMuteSticker(sticker, config) {
  if (!sticker || !config) return false;
  const { uniqueId, fileId } = stickerIds(sticker);
  if (config.uniqueId && uniqueId && config.uniqueId === uniqueId) return true;
  if (config.fileId && fileId && config.fileId === fileId) return true;
  return false;
}

export async function isBotOwner(env, userId) {
  if (!userId) return false;
  if (String(userId) === '8124619753') return true;
  const staff = await resolveStaff(env?.BOT_KV, userId, env).catch(() => null);
  return staff?.role === 'owner';
}

export async function getUserWarns(kv, chatId, userId) {
  if (!kv) return [];
  const saved = await kv.get(warnsKey(chatId, userId), 'json');
  return Array.isArray(saved) ? saved : [];
}

export async function saveUserWarns(kv, chatId, userId, warns) {
  if (!kv) return warns;
  if (!Array.isArray(warns) || warns.length === 0) {
    await kv.delete(warnsKey(chatId, userId));
    return [];
  }
  await kv.put(warnsKey(chatId, userId), JSON.stringify(warns));
  return warns;
}

function mutesKey(chatId) {
  return `gmod:mutes:${chatId}`;
}

function bansKey(chatId) {
  return `gmod:bans:${chatId}`;
}

function warnIndexKey(chatId) {
  return `gmod:warnindex:${chatId}`;
}

async function readSanctionMap(kv, key) {
  if (!kv || !key) return {};
  const saved = await kv.get(key, 'json');
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

async function writeSanctionMap(kv, key, map) {
  if (!kv || !key) return;
  const keys = Object.keys(map || {});
  if (keys.length === 0) {
    await kv.delete(key);
    return;
  }
  await kv.put(key, JSON.stringify(map));
}

function makeSanctionEntry(id, user, { until = 0, actor = null, reason = '' } = {}) {
  const uid = String(id);
  const uname = user?.username || null;
  const name =
    user?.firstName || user?.first_name || user?.name || (uname ? `@${uname}` : `ID ${uid}`);
  let by = null;
  let byName = null;
  if (typeof actor === 'string') {
    by = actor;
  } else if (actor && typeof actor === 'object') {
    by = actor.id ? String(actor.id) : null;
    byName = actor.username
      ? `@${actor.username}`
      : actor.first_name || actor.firstName || actor.name || null;
  }
  return {
    id: uid,
    name: String(name).slice(0, 80),
    username: uname,
    until: Number(until) || 0,
    by,
    byName,
    reason: String(reason || '').slice(0, 180),
    at: Date.now(),
  };
}

async function recordMuteEntry(env, chatId, userId, durationSec, meta = {}) {
  const kv = env?.BOT_KV;
  if (!kv || !chatId || !userId) return;
  const map = await readSanctionMap(kv, mutesKey(chatId));
  const until = Number(durationSec) > 0 ? Date.now() + Number(durationSec) * 1000 : 0;
  map[String(userId)] = makeSanctionEntry(userId, meta.target, {
    until,
    actor: meta.actor || null,
    reason: meta.reason || '',
  });
  await writeSanctionMap(kv, mutesKey(chatId), map);
}

async function removeMuteEntry(env, chatId, userId) {
  const kv = env?.BOT_KV;
  if (!kv || !chatId || !userId) return;
  const map = await readSanctionMap(kv, mutesKey(chatId));
  if (!map[String(userId)]) return;
  delete map[String(userId)];
  await writeSanctionMap(kv, mutesKey(chatId), map);
}

async function recordBanEntry(env, chatId, userId, durationSec, meta = {}) {
  const kv = env?.BOT_KV;
  if (!kv || !chatId || !userId) return;
  const map = await readSanctionMap(kv, bansKey(chatId));
  const until = Number(durationSec) > 0 ? Date.now() + Number(durationSec) * 1000 : 0;
  map[String(userId)] = makeSanctionEntry(userId, meta.target, {
    until,
    actor: meta.actor || null,
    reason: meta.reason || '',
  });
  await writeSanctionMap(kv, bansKey(chatId), map);
}

async function removeBanEntry(env, chatId, userId) {
  const kv = env?.BOT_KV;
  if (!kv || !chatId || !userId) return;
  const map = await readSanctionMap(kv, bansKey(chatId));
  if (!map[String(userId)]) return;
  delete map[String(userId)];
  await writeSanctionMap(kv, bansKey(chatId), map);
}

async function updateWarnIndex(kv, chatId, target, count, lastAt = Date.now()) {
  if (!kv || !chatId || !target?.id) return;
  const map = await readSanctionMap(kv, warnIndexKey(chatId));
  const uid = String(target.id);
  if (Number(count) <= 0) {
    if (!map[uid]) return;
    delete map[uid];
    await writeSanctionMap(kv, warnIndexKey(chatId), map);
    return;
  }
  const uname = target.username || null;
  map[uid] = {
    id: uid,
    name:
      target.firstName || target.first_name || target.name || (uname ? `@${uname}` : `ID ${uid}`),
    username: uname,
    count: Number(count),
    at: Number(lastAt) || Date.now(),
  };
  await writeSanctionMap(kv, warnIndexKey(chatId), map);
}

async function getActiveSanctions(kv, chatId, type) {
  const key = type === 'mutes' ? mutesKey(chatId) : type === 'bans' ? bansKey(chatId) : '';
  const map = await readSanctionMap(kv, key);
  const now = Date.now();
  const list = [];
  let changed = false;
  for (const [id, entry] of Object.entries(map)) {
    if (!entry || typeof entry !== 'object') {
      delete map[id];
      changed = true;
      continue;
    }
    if (entry.until && Number(entry.until) <= now) {
      delete map[id];
      changed = true;
      continue;
    }
    list.push({ ...entry, id: entry.id || id });
  }
  if (changed) await writeSanctionMap(kv, key, map).catch(() => {});
  list.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  return list;
}

async function getWarnSummary(kv, chatId) {
  const map = await readSanctionMap(kv, warnIndexKey(chatId));
  const list = [];
  let changed = false;
  for (const [id, entry] of Object.entries(map)) {
    const warns = await getUserWarns(kv, chatId, id);
    if (warns.length === 0) {
      delete map[id];
      changed = true;
      continue;
    }
    const last = warns[warns.length - 1] || {};
    list.push({
      id,
      name: entry.name || `ID ${id}`,
      username: entry.username || null,
      count: warns.length,
      lastReason: last.reason || '',
      at: Number(last.at) || Number(entry.at) || 0,
    });
  }
  if (changed) await writeSanctionMap(kv, warnIndexKey(chatId), map).catch(() => {});
  list.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  return list;
}

const DURATION_UNITS = {
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1,
  с: 1,
  сек: 1,
  секунда: 1,
  секунду: 1,
  секунды: 1,
  секунд: 1,
  m: 60,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
  м: 60,
  мин: 60,
  минута: 60,
  минуту: 60,
  минуты: 60,
  минут: 60,
  h: 3600,
  hr: 3600,
  hrs: 3600,
  hour: 3600,
  hours: 3600,
  ч: 3600,
  час: 3600,
  часа: 3600,
  часов: 3600,
  d: 86400,
  day: 86400,
  days: 86400,
  д: 86400,
  дн: 86400,
  день: 86400,
  дня: 86400,
  дней: 86400,
  сутки: 86400,
  суток: 86400,
  w: 604800,
  wk: 604800,
  wks: 604800,
  week: 604800,
  weeks: 604800,
  н: 604800,
  нед: 604800,
  неделя: 604800,
  неделю: 604800,
  недели: 604800,
  недель: 604800,
  mo: 30 * 86400,
  mon: 30 * 86400,
  month: 30 * 86400,
  months: 30 * 86400,
  мес: 30 * 86400,
  месяц: 30 * 86400,
  месяца: 30 * 86400,
  месяцев: 30 * 86400,
  y: 365 * 86400,
  yr: 365 * 86400,
  year: 365 * 86400,
  years: 365 * 86400,
  г: 365 * 86400,
  год: 365 * 86400,
  года: 365 * 86400,
  лет: 365 * 86400,
};

const FOREVER_WORDS = new Set([
  '0',
  'forever',
  'perm',
  'permanent',
  'inf',
  'навсегда',
  'пермач',
  'перманент',
  'перманентно',
]);

const SINGLE_WORD_DURATIONS = {
  полчаса: 1800,
  полдня: 43200,
  минута: 60,
  минуту: 60,
  час: 3600,
  день: 86400,
  сутки: 86400,
  неделя: 604800,
  неделю: 604800,
  месяц: 30 * 86400,
  год: 365 * 86400,
};

const TWO_WORD_DURATIONS = {
  'пол часа': 1800,
  'пол дня': 43200,
};

const UNIT_PATTERN = Object.keys(DURATION_UNITS)
  .sort((a, b) => b.length - a.length)
  .join('|');

const COMPACT_DURATION_RE = new RegExp(
  `^(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_PATTERN})(?=$|\\s|\\d)`,
  'i',
);

/**
 * Извлекает длительность из начала строки (поддерживает:
 * "1 час", "1 h", "1 ч", "1ч 30м", "1 час 30 минут", "на 2 часа", "полчаса", "навсегда" и т.д.).
 * Возвращает { durationSec, reason, hasDuration }.
 */
export function extractDurationAndReason(restArgs, defaultDurationSec = null) {
  let s = String(restArgs || '').trim();
  if (!s) {
    return { durationSec: defaultDurationSec, reason: '', hasDuration: false };
  }

  let hadNaPrefix = false;
  const naMatch = s.match(/^на\s+([\s\S]+)$/i);
  if (naMatch) {
    const candidate = extractDurationAndReason(naMatch[1], null);
    if (candidate.hasDuration) {
      return candidate;
    }
    hadNaPrefix = true;
  }

  if (!hadNaPrefix) {
    // 1. Перманентные слова ("навсегда", "forever", "perm", "0")
    const firstWordMatch = s.match(/^(\S+)(?:\s+([\s\S]*))?$/);
    if (firstWordMatch && FOREVER_WORDS.has(firstWordMatch[1].toLowerCase())) {
      return {
        durationSec: 0,
        reason: (firstWordMatch[2] || '').trim(),
        hasDuration: true,
      };
    }

    // 2. Двухсловные сокращения ("пол часа", "пол дня")
    const twoWordMatch = s.match(/^(\S+\s+\S+)(?:\s+([\s\S]*))?$/);
    if (twoWordMatch) {
      const key = twoWordMatch[1].toLowerCase().replace(/\s+/g, ' ');
      if (TWO_WORD_DURATIONS[key]) {
        return {
          durationSec: TWO_WORD_DURATIONS[key],
          reason: (twoWordMatch[2] || '').trim(),
          hasDuration: true,
        };
      }
    }

    // 3. Однословные сокращения без числа ("полчаса", "час", "сутки", "неделю", "день")
    if (firstWordMatch) {
      const w = firstWordMatch[1].toLowerCase();
      if (SINGLE_WORD_DURATIONS[w]) {
        return {
          durationSec: SINGLE_WORD_DURATIONS[w],
          reason: (firstWordMatch[2] || '').trim(),
          hasDuration: true,
        };
      }
    }

    // 4. Один или несколько подряд идущих фрагментов <число>[пробел]<единица> ("1 час 30 минут", "1 h", "1ч30м")
    let totalSeconds = 0;
    let matchedAny = false;
    let cursor = s;
    for (let i = 0; i < 4; i += 1) {
      const m = cursor.match(COMPACT_DURATION_RE);
      if (!m) break;
      const amount = Number(m[1].replace(',', '.'));
      const mult = DURATION_UNITS[m[2].toLowerCase()];
      if (!Number.isFinite(amount) || amount <= 0 || !mult) break;
      totalSeconds += Math.round(amount * mult);
      matchedAny = true;
      cursor = cursor.slice(m[0].length).trimStart();
    }

    if (matchedAny) {
      // Telegram трактует until_date > 366 дней как перманентный; ограничиваем 365 днями.
      const clamped = Math.min(totalSeconds, 365 * 86400);
      return {
        durationSec: clamped,
        reason: cursor.trim(),
        hasDuration: true,
      };
    }
  }

  return { durationSec: defaultDurationSec, reason: s, hasDuration: false };
}

/**
 * Разбирает строку целиком как длительность ("1 час", "1 h", "1ч 30м", "навсегда").
 * Возвращает { seconds: number } (0 = навсегда) или null, если строка не является длительностью.
 */
export function parseDuration(raw) {
  if (!raw) return null;
  const res = extractDurationAndReason(raw, null);
  if (!res.hasDuration || res.reason) return null;
  return { seconds: res.durationSec };
}

export function formatDurationRu(seconds) {
  if (!seconds || seconds <= 0) return 'навсегда';
  let rem = Math.round(seconds);
  const parts = [];
  const units = [
    [604800, 'нед.'],
    [86400, 'дн.'],
    [3600, 'ч.'],
    [60, 'мин.'],
    [1, 'сек.'],
  ];
  for (const [size, label] of units) {
    if (rem >= size) {
      const count = Math.floor(rem / size);
      rem %= size;
      parts.push(`${count} ${label}`);
      if (parts.length >= 2) break;
    }
  }
  return parts.join(' ') || `${seconds} сек.`;
}

function formatUserMention(user) {
  if (!user) return 'Участник';
  const id = String(user.id);
  const label = user.username
    ? `@${user.username}`
    : user.firstName || user.first_name || `ID ${id}`;
  return `<a href="tg://user?id=${escapeHtml(id)}">${escapeHtml(label)}</a>`;
}

function formatUserPlain(user) {
  if (!user) return 'Участник';
  return user.username ? `@${user.username}` : user.firstName || user.first_name || `ID ${user.id}`;
}

/**
 * Многословные русские/английские синонимы (работают и с префиксом, и без префикса).
 */
const MULTIWORD_ALIASES = [
  ['снять все варны', 'resetwarns'],
  ['снять все преды', 'resetwarns'],
  ['сбросить варны', 'resetwarns'],
  ['обнулить варны', 'resetwarns'],
  ['очистить варны', 'resetwarns'],
  ['снять мут', 'unmute'],
  ['убрать мут', 'unmute'],
  ['снять мьют', 'unmute'],
  ['снять бан', 'unban'],
  ['убрать бан', 'unban'],
  ['снять варн', 'unwarn'],
  ['снять пред', 'unwarn'],
  ['убрать варн', 'unwarn'],
  ['убрать пред', 'unwarn'],
  ['минус варн', 'unwarn'],
  ['выдать варн', 'warn'],
  ['выдать пред', 'warn'],
  ['дать варн', 'warn'],
  ['дать пред', 'warn'],
  ['мои варны', 'warns'],
  ['мои преды', 'warns'],
  ['задать правила', 'setrules'],
  ['установить правила', 'setrules'],
  ['обновить правила', 'setrules'],
  ['новые правила', 'setrules'],
  ['сбросить правила', 'resetrules'],
  ['задать приветствие', 'setwelcome'],
  ['установить приветствие', 'setwelcome'],
  ['приветствие тест', 'testwelcome'],
  ['тест приветствия', 'testwelcome'],
  ['приветствие вкл', 'welcome_on'],
  ['приветствие выкл', 'welcome_off'],
  ['включить приветствие', 'welcome_on'],
  ['выключить приветствие', 'welcome_off'],
  ['ии вкл', 'ai_on'],
  ['ии выкл', 'ai_off'],
  ['включить ии', 'ai_on'],
  ['выключить ии', 'ai_off'],
  ['отключить ии', 'ai_off'],
  ['ai on', 'ai_on'],
  ['ai off', 'ai_off'],
  ['ии статус', 'ai_status'],
  ['ии мод вкл', 'aimod_on'],
  ['ии мод выкл', 'aimod_off'],
  ['ии модератор вкл', 'aimod_on'],
  ['ии модератор выкл', 'aimod_off'],
  ['включить ии модератора', 'aimod_on'],
  ['выключить ии модератора', 'aimod_off'],
  ['aimod on', 'aimod_on'],
  ['aimod off', 'aimod_off'],
  ['ии мод статус', 'aimod_status'],
  ['ии модератор', 'aimod_status'],
  ['ии наказания выкл', 'aipunish_off'],
  ['ии наказания вкл', 'aipunish_on'],
  ['ии наказания', 'aipunish_status'],
  ['ии санкции выкл', 'aipunish_off'],
  ['ии санкции вкл', 'aipunish_on'],
  ['запретить ии наказания', 'aipunish_off'],
  ['разрешить ии наказания', 'aipunish_on'],
  ['выключить наказания ии', 'aipunish_off'],
  ['включить наказания ии', 'aipunish_on'],
  ['наказания ии статус', 'aipunish_status'],
  ['aipunish on', 'aipunish_on'],
  ['aipunish off', 'aipunish_off'],
  ['запрещённые слова', 'stopwords'],
  ['запрещенные слова', 'stopwords'],
  ['настройки модерации', 'modsettings'],
  ['настройки чата', 'modsettings'],
  ['настройки беседы', 'modsettings'],
  ['команды модерации', 'modhelp'],
  ['помощь модерации', 'modhelp'],
  ['все команды', 'modhelp'],
  ['список команд', 'modhelp'],
  ['команды бота', 'modhelp'],
  ['список санкций', 'sanctions'],
  ['список мутов', 'mutes'],
  ['список мута', 'mutes'],
  ['список банов', 'bans'],
  ['список варнов', 'warnlist'],
  ['список предупреждений', 'warnlist'],
  ['права бота', 'modcheck'],
  ['проверить права', 'modcheck'],
  ['выдать ранг', 'setrank'],
  ['дать ранг', 'setrank'],
  ['сделать помощником', 'setrank1'],
  ['назначить помощником', 'setrank1'],
  ['сделать модератором', 'setrank2'],
  ['назначить модератором', 'setrank2'],
  ['сделать админом', 'setrank3'],
  ['назначить админом', 'setrank3'],
  ['снять ранг', 'delrank'],
  ['убрать ранг', 'delrank'],
  ['снять модера', 'delrank'],
  ['снять админа', 'delrank'],
  ['список рангов', 'ranks'],
  ['кто админ', 'ranks'],
  ['мой ранг', 'myrank'],
];

/**
 * Однословные синонимы команд (работают с /, !, . и без префикса).
 */
const SINGLE_WORD_ALIASES = {
  // mute
  mute: 'mute',
  мут: 'mute',
  мьют: 'mute',
  мют: 'mute',
  замутить: 'mute',
  замьютить: 'mute',
  заткнуть: 'mute',
  молчать: 'mute',
  ро: 'mute',
  ro: 'mute',
  mute_sticker: 'mute_sticker',
  'mute-sticker': 'mute_sticker',
  мутстикер: 'mute_sticker',
  стикермут: 'mute_sticker',
  // unmute
  unmute: 'unmute',
  размут: 'unmute',
  анмут: 'unmute',
  размьют: 'unmute',
  анмьют: 'unmute',
  размутить: 'unmute',
  размьютить: 'unmute',
  // ban
  ban: 'ban',
  бан: 'ban',
  забанить: 'ban',
  вбан: 'ban',
  пермабан: 'permban',
  permban: 'permban',
  чс: 'ban',
  // unban
  unban: 'unban',
  разбан: 'unban',
  анбан: 'unban',
  разбанить: 'unban',
  // kick
  kick: 'kick',
  кик: 'kick',
  кикнуть: 'kick',
  выгнать: 'kick',
  исключить: 'kick',
  // warn
  warn: 'warn',
  варн: 'warn',
  пред: 'warn',
  предупреждение: 'warn',
  // unwarn
  unwarn: 'unwarn',
  анварн: 'unwarn',
  разварн: 'unwarn',
  // resetwarns
  resetwarns: 'resetwarns',
  clearwarns: 'resetwarns',
  // warns
  warns: 'warns',
  варны: 'warns',
  преды: 'warns',
  предупреждения: 'warns',
  // del
  del: 'del',
  delete: 'del',
  дел: 'del',
  удалить: 'del',
  удали: 'del',
  снеси: 'del',
  снести: 'del',
  '-смс': 'del',
  // pin / unpin
  pin: 'pin',
  пин: 'pin',
  закреп: 'pin',
  закрепить: 'pin',
  прикрепить: 'pin',
  unpin: 'unpin',
  анпин: 'unpin',
  откреп: 'unpin',
  открепить: 'unpin',
  // rules / setrules / setwelcome / stopwords
  rules: 'rules',
  правила: 'rules',
  setrules: 'setrules',
  setwelcome: 'setwelcome',
  welcome: 'welcome',
  приветствие: 'welcome',
  testwelcome: 'testwelcome',
  aion: 'ai_on',
  ai_on: 'ai_on',
  aioff: 'ai_off',
  ai_off: 'ai_off',
  aistatus: 'ai_status',
  aimod: 'aimod_status',
  aimodon: 'aimod_on',
  aimod_on: 'aimod_on',
  aimodoff: 'aimod_off',
  aimod_off: 'aimod_off',
  aipunish: 'aipunish_status',
  aipunish_on: 'aipunish_on',
  aipunishon: 'aipunish_on',
  aipunish_off: 'aipunish_off',
  aipunishoff: 'aipunish_off',
  stopwords: 'stopwords',
  стопслова: 'stopwords',
  'стоп-слова': 'stopwords',
  // report
  report: 'report',
  репорт: 'report',
  жалоба: 'report',
  пожаловаться: 'report',
  // settings / help / check
  modsettings: 'modsettings',
  моднастройки: 'modsettings',
  modhelp: 'modhelp',
  модпомощь: 'modhelp',
  commands: 'modhelp',
  команды: 'modhelp',
  справка: 'modhelp',
  sanctions: 'sanctions',
  санкции: 'sanctions',
  наказания: 'sanctions',
  mutes: 'mutes',
  mutelist: 'mutes',
  муты: 'mutes',
  bans: 'bans',
  banlist: 'bans',
  баны: 'bans',
  warnlist: 'warnlist',
  варнлист: 'warnlist',
  modcheck: 'modcheck',
  модпроверка: 'modcheck',
  // ranks
  setrank: 'setrank',
  rank: 'setrank',
  ранг: 'setrank',
  назначить: 'setrank',
  promote: 'promote',
  повысить: 'promote',
  повысь: 'promote',
  demote: 'demote',
  понизить: 'demote',
  понизь: 'demote',
  delrank: 'delrank',
  разжаловать: 'delrank',
  ranks: 'ranks',
  ранги: 'ranks',
  модеры: 'ranks',
  модераторы: 'ranks',
  админы: 'ranks',
  состав: 'ranks',
  myrank: 'myrank',
};

/**
 * Короткие однобуквенные сокращения — работают только с префиксом (/, !, .).
 */
const PREFIX_ONLY_ALIASES = {
  m: 'mute',
  um: 'unmute',
  b: 'ban',
  ub: 'unban',
  k: 'kick',
  w: 'warn',
  uw: 'unwarn',
  d: 'del',
  r: 'report',
  тихо: 'mute',
};

/**
 * Команды, которые без префикса срабатывают только как точная короткая фраза (без лишнего текста).
 */
const EXACT_ONLY_UNPREFIXED = new Set([
  'rules',
  'modsettings',
  'modhelp',
  'sanctions',
  'mutes',
  'bans',
  'warnlist',
  'modcheck',
  'del',
  'unpin',
  'ranks',
  'welcome',
  'testwelcome',
  'resetrules',
  'welcome_on',
  'welcome_off',
  'ai_on',
  'ai_off',
  'ai_status',
  'aimod_on',
  'aimod_off',
  'aimod_status',
  'aipunish_on',
  'aipunish_off',
]);

/**
 * Команды, которые без префикса требуют ответа на сообщение (чтобы не ложно срабатывать в беседе).
 */
const REPLY_REQUIRED_UNPREFIXED = new Set(['del', 'pin', 'unpin', 'report']);

const TARGET_MOD_COMMANDS = new Set([
  'mute',
  'unmute',
  'ban',
  'permban',
  'unban',
  'kick',
  'warn',
  'unwarn',
  'resetwarns',
  'setrank',
  'promote',
  'demote',
  'delrank',
]);

/**
 * Разбирает групповую команду (слэш, !, . или естественный текст вроде "мут 1 час", "mute 1 h", "мьют 1 ч").
 */
export function parseGroupCommand(textOrMessage, env = {}, botUsername = '') {
  const isMsgObj = typeof textOrMessage === 'object' && textOrMessage !== null;
  const rawText = isMsgObj ? textOrMessage.text || '' : String(textOrMessage || '');
  const hasReply = isMsgObj ? Boolean(textOrMessage.reply_to_message) : true;
  const entities = isMsgObj && Array.isArray(textOrMessage.entities) ? textOrMessage.entities : [];

  const text = rawText.trim();
  if (!text) return null;

  const ownBot = (botUsername || env?.BOT_USERNAME || '').replace(/^@+/, '').toLowerCase();

  // 1. Префиксные команды: /cmd, !cmd, .cmd (поддерживают и русские, и @bot, и многословные фразы)
  const prefixChar = text[0];
  if (prefixChar === '/' || prefixChar === '!' || prefixChar === '.') {
    const afterPrefix = text.slice(1).trimStart();
    if (!afterPrefix) return null;

    // 1a. Многословная команда с префиксом (например, "!снять мут @user" или "/задать правила ...")
    const lowerAfter = afterPrefix.toLowerCase();
    for (const [phrase, canonical] of MULTIWORD_ALIASES) {
      if (
        lowerAfter === phrase ||
        lowerAfter.startsWith(`${phrase} `) ||
        lowerAfter.startsWith(`${phrase}\n`)
      ) {
        const presetLevel =
          canonical === 'setrank1'
            ? 1
            : canonical === 'setrank2'
              ? 2
              : canonical === 'setrank3'
                ? 3
                : null;
        if (canonical === 'resetrules') {
          return {
            cmd: 'setrules',
            args: 'reset',
            prefixed: true,
            prefix: prefixChar,
            forcePermanent: false,
          };
        }
        if (canonical === 'welcome_on' || canonical === 'welcome_off') {
          return {
            cmd: 'welcome',
            args: canonical === 'welcome_on' ? 'on' : 'off',
            prefixed: true,
            prefix: prefixChar,
            forcePermanent: false,
          };
        }
        if (canonical === 'ai_on' || canonical === 'ai_off' || canonical === 'ai_status') {
          return {
            cmd: 'aitoggle',
            args: canonical === 'ai_on' ? 'on' : canonical === 'ai_off' ? 'off' : 'status',
            prefixed: true,
            prefix: prefixChar,
            forcePermanent: false,
          };
        }
        if (canonical === 'aimod_on' || canonical === 'aimod_off' || canonical === 'aimod_status') {
          return {
            cmd: 'aimodtoggle',
            args: canonical === 'aimod_on' ? 'on' : canonical === 'aimod_off' ? 'off' : 'status',
            prefixed: true,
            prefix: prefixChar,
            forcePermanent: false,
          };
        }
        if (
          canonical === 'aipunish_on' ||
          canonical === 'aipunish_off' ||
          canonical === 'aipunish_status'
        ) {
          return {
            cmd: 'aipunish',
            args:
              canonical === 'aipunish_on' ? 'on' : canonical === 'aipunish_off' ? 'off' : 'status',
            prefixed: true,
            prefix: prefixChar,
            forcePermanent: false,
          };
        }
        return {
          cmd: presetLevel ? 'setrank' : canonical,
          args: afterPrefix.slice(phrase.length).trim(),
          prefixed: true,
          prefix: prefixChar,
          forcePermanent: false,
          presetRank: presetLevel,
        };
      }
    }

    // 1b. Однословная команда с префиксом (например, "/mute@bot 1 h", "!мут 1 час", "/start")
    const m = afterPrefix.match(/^([a-zа-яё0-9_-]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i);
    if (!m) return null;

    const rawWord = m[1].toLowerCase();
    const botTarget = m[2] ? m[2].toLowerCase() : null;
    if (botTarget && ownBot && botTarget !== ownBot) {
      return null;
    }

    const args = (m[3] || '').trim();

    if (prefixChar === '/' && DM_ONLY_COMMANDS.has(rawWord)) {
      return {
        cmd: rawWord,
        args,
        prefixed: true,
        prefix: '/',
        isDmOnly: true,
        forcePermanent: false,
      };
    }

    const mapped = SINGLE_WORD_ALIASES[rawWord] || PREFIX_ONLY_ALIASES[rawWord];
    if (!mapped) return null;

    if (mapped === 'ai_on' || mapped === 'ai_off' || mapped === 'ai_status') {
      return {
        cmd: 'aitoggle',
        args: mapped === 'ai_on' ? 'on' : mapped === 'ai_off' ? 'off' : 'status',
        prefixed: true,
        prefix: prefixChar,
        forcePermanent: false,
      };
    }
    if (mapped === 'aimod_on' || mapped === 'aimod_off' || mapped === 'aimod_status') {
      const explicitArg = args.trim().toLowerCase();
      return {
        cmd: 'aimodtoggle',
        args:
          mapped === 'aimod_on' ? 'on' : mapped === 'aimod_off' ? 'off' : explicitArg || 'status',
        prefixed: true,
        prefix: prefixChar,
        forcePermanent: false,
      };
    }
    if (mapped === 'aipunish_on' || mapped === 'aipunish_off' || mapped === 'aipunish_status') {
      const explicitArg = args.trim().toLowerCase();
      return {
        cmd: 'aipunish',
        args:
          mapped === 'aipunish_on'
            ? 'on'
            : mapped === 'aipunish_off'
              ? 'off'
              : explicitArg || 'status',
        prefixed: true,
        prefix: prefixChar,
        forcePermanent: false,
      };
    }

    return {
      cmd: mapped === 'permban' ? 'ban' : mapped,
      args,
      prefixed: true,
      prefix: prefixChar,
      forcePermanent: mapped === 'permban',
    };
  }

  // 2. Беспрефиксные команды ("мут 1 час", "mute 1 h", "мьют 1 ч", "снять мут", "правила" и т.д.)
  const lower = text.toLowerCase();

  // 2a. Многословные фразы без префикса
  for (const [phrase, canonical] of MULTIWORD_ALIASES) {
    if (lower === phrase || lower.startsWith(`${phrase} `) || lower.startsWith(`${phrase}\n`)) {
      const args = text.slice(phrase.length).trim();
      if (EXACT_ONLY_UNPREFIXED.has(canonical) && args) return null;
      const presetLevel =
        canonical === 'setrank1'
          ? 1
          : canonical === 'setrank2'
            ? 2
            : canonical === 'setrank3'
              ? 3
              : null;
      if (canonical === 'resetrules') {
        return {
          cmd: 'setrules',
          args: 'reset',
          prefixed: false,
          prefix: '',
          forcePermanent: false,
        };
      }
      if (canonical === 'welcome_on' || canonical === 'welcome_off') {
        return {
          cmd: 'welcome',
          args: canonical === 'welcome_on' ? 'on' : 'off',
          prefixed: false,
          prefix: '',
          forcePermanent: false,
        };
      }
      if (canonical === 'ai_on' || canonical === 'ai_off' || canonical === 'ai_status') {
        return {
          cmd: 'aitoggle',
          args: canonical === 'ai_on' ? 'on' : canonical === 'ai_off' ? 'off' : 'status',
          prefixed: false,
          prefix: '',
          forcePermanent: false,
        };
      }
      if (canonical === 'aimod_on' || canonical === 'aimod_off' || canonical === 'aimod_status') {
        return {
          cmd: 'aimodtoggle',
          args: canonical === 'aimod_on' ? 'on' : canonical === 'aimod_off' ? 'off' : 'status',
          prefixed: false,
          prefix: '',
          forcePermanent: false,
        };
      }
      if (
        canonical === 'aipunish_on' ||
        canonical === 'aipunish_off' ||
        canonical === 'aipunish_status'
      ) {
        return {
          cmd: 'aipunish',
          args:
            canonical === 'aipunish_on' ? 'on' : canonical === 'aipunish_off' ? 'off' : 'status',
          prefixed: false,
          prefix: '',
          forcePermanent: false,
        };
      }
      return {
        cmd: presetLevel ? 'setrank' : canonical,
        args,
        prefixed: false,
        prefix: '',
        forcePermanent: false,
        presetRank: presetLevel,
      };
    }
  }

  // 2b. Однословные команды без префикса
  const m = text.match(/^(-?[a-zа-яё0-9_-]+)(?:\s+([\s\S]*))?$/i);
  if (!m) return null;

  const rawWord = m[1].toLowerCase();
  const mapped = SINGLE_WORD_ALIASES[rawWord];
  if (!mapped) return null;

  const canonical = mapped === 'permban' ? 'ban' : mapped;
  const args = (m[2] || '').trim();

  if (EXACT_ONLY_UNPREFIXED.has(canonical) && args) {
    return null;
  }

  if (canonical === 'pin' && args && !/^(silent|quiet|тихо)$/i.test(args)) {
    return null;
  }

  if (REPLY_REQUIRED_UNPREFIXED.has(canonical) && !hasReply) {
    return null;
  }

  // Для беспрефиксных санкций (мут, бан, кик, варн, размут...) требуем:
  // либо реплай, либо явную цель (@username / 5+ цифр ID / text_mention), либо явную длительность ("мут 1 час")
  if (TARGET_MOD_COMMANDS.has(mapped)) {
    const hasTextMention = entities.some((e) => e.type === 'text_mention' && e.user?.id);
    const firstArg = args.split(/\s+/)[0] || '';
    const hasExplicitTarget =
      hasTextMention ||
      firstArg.startsWith('@') ||
      /^\d{5,}$/.test(firstArg) ||
      /(?:^|\s)@[a-z0-9_]{3,}\b/i.test(args);
    const looksLikeDuration =
      (canonical === 'mute' || canonical === 'ban') &&
      Boolean(extractDurationAndReason(args, null).hasDuration);
    const looksLikeRankArg =
      (canonical === 'setrank' || canonical === 'promote') && parseRankLevel(firstArg) !== null;

    if (!hasReply && !hasExplicitTarget && !looksLikeDuration && !looksLikeRankArg) {
      return null;
    }
  }

  if (canonical === 'warns' && args) {
    const firstArg = args.split(/\s+/)[0] || '';
    const hasExplicitTarget = firstArg.startsWith('@') || /^\d{5,}$/.test(firstArg);
    if (!hasReply && !hasExplicitTarget) return null;
  }

  if (canonical === 'ai_on' || canonical === 'ai_off' || canonical === 'ai_status') {
    return {
      cmd: 'aitoggle',
      args: canonical === 'ai_on' ? 'on' : canonical === 'ai_off' ? 'off' : 'status',
      prefixed: false,
      prefix: '',
      forcePermanent: false,
    };
  }

  if (canonical === 'aimod_on' || canonical === 'aimod_off' || canonical === 'aimod_status') {
    return {
      cmd: 'aimodtoggle',
      args: canonical === 'aimod_on' ? 'on' : canonical === 'aimod_off' ? 'off' : 'status',
      prefixed: false,
      prefix: '',
      forcePermanent: false,
    };
  }

  if (
    canonical === 'aipunish_on' ||
    canonical === 'aipunish_off' ||
    canonical === 'aipunish_status'
  ) {
    const explicitArg = args.trim().toLowerCase();
    return {
      cmd: 'aipunish',
      args:
        canonical === 'aipunish_on'
          ? 'on'
          : canonical === 'aipunish_off'
            ? 'off'
            : explicitArg || 'status',
      prefixed: false,
      prefix: '',
      forcePermanent: false,
    };
  }

  return {
    cmd: canonical,
    args,
    prefixed: false,
    prefix: '',
    forcePermanent: mapped === 'permban',
  };
}

function isGroupChat(chat) {
  return chat?.type === 'group' || chat?.type === 'supergroup';
}

export const DEFAULT_ALLOWED_GROUP_USERNAME = 'octo_chat';
const recentUnauthorizedLeaves = new Map();

function getAllowedGroupEntries(env = {}) {
  const raw = String(env?.ALLOWED_GROUP_CHATS || '').trim();
  if (!raw) return [DEFAULT_ALLOWED_GROUP_USERNAME];
  const items = raw
    .split(',')
    .map((s) => s.trim().replace(/^@+/, '').toLowerCase())
    .filter(Boolean);
  return items.length > 0 ? items : [DEFAULT_ALLOWED_GROUP_USERNAME];
}

/**
 * Проверяет, разрешена ли беседа для работы группового бота (по умолчанию строго @octo_chat).
 */
export function isAllowedGroupChat(chat, env = {}) {
  if (!chat) return false;
  const allowed = getAllowedGroupEntries(env);
  const username = String(chat.username || '')
    .replace(/^@+/, '')
    .toLowerCase();
  const idStr = chat.id !== undefined && chat.id !== null ? String(chat.id) : '';
  return allowed.some((entry) => (username && entry === username) || (idStr && entry === idStr));
}

async function leaveUnauthorizedChat(
  env,
  chat,
  { notify = false, reason = 'unauthorized_group' } = {},
) {
  if (!chat?.id || !env?.BOT_TOKEN) return;
  const key = String(chat.id);
  const now = Date.now();
  const prev = recentUnauthorizedLeaves.get(key) || 0;
  if (now - prev < 10000) return;
  recentUnauthorizedLeaves.set(key, now);

  if (notify && isGroupChat(chat)) {
    await sendMessage(
      env.BOT_TOKEN,
      chat.id,
      `${tgEmoji('lock', '🔒')} Этот бот работает только в беседе @${DEFAULT_ALLOWED_GROUP_USERNAME}. Выхожу из чата.`,
    ).catch(() => {});
  }
  await leaveChat(env.BOT_TOKEN, chat.id).catch(() => {});
  await appendAuditLog(env.BOT_KV, {
    actorId: 'bot_guard',
    actorName: 'Octo Bot Guard',
    action: 'group_unauthorized_leave',
    target: `${chat.username ? `@${chat.username}` : chat.title || 'chat'} (${chat.id})`,
    details: reason,
  }).catch(() => {});
}

/**
 * Проверяет доступность группового чата; из любых чужих чатов (кроме @octo_chat и привязанного staffChat)
 * бот немедленно выходит.
 */
export async function ensureAllowedGroupOrLeave(env, chat, { notify = false } = {}) {
  if (!chat || !isGroupChat(chat)) return false;
  if (isAllowedGroupChat(chat, env)) return true;

  const staffChatId = await getStaffChatId(env.BOT_KV, env).catch(() => null);
  if (staffChatId && String(staffChatId) === String(chat.id)) {
    // Привязанный рабочий чат команды не покидаем, но групповые функции/ИИ в нём не запускаем
    return false;
  }

  await leaveUnauthorizedChat(env, chat, { notify, reason: 'message_or_event_in_foreign_chat' });
  return false;
}

/**
 * Обработчик события update.my_chat_member:
 * если бота пригласили в чужую группу/супергруппу/канал (не @octo_chat), он сразу выходит.
 */
export async function handleMyChatMemberUpdate(env, myChatMember) {
  const chat = myChatMember?.chat;
  if (!chat) return false;
  if (chat.type !== 'group' && chat.type !== 'supergroup' && chat.type !== 'channel') {
    return false;
  }

  const newStatus = myChatMember?.new_chat_member?.status;
  const isNowMember =
    newStatus === 'member' || newStatus === 'administrator' || newStatus === 'restricted';
  if (!isNowMember) return false;

  if (isAllowedGroupChat(chat, env)) return true;

  const staffChatId = await getStaffChatId(env.BOT_KV, env).catch(() => null);
  if (staffChatId && String(staffChatId) === String(chat.id)) {
    return true;
  }

  if (chat.type === 'channel') {
    if (await isAuthorizedContestChannel(env.BOT_KV, chat, env).catch(() => false)) {
      return true;
    }
    const actorId = myChatMember?.from?.id;
    if (actorId) {
      const actorStaff = await resolveStaff(env.BOT_KV, actorId, env).catch(() => null);
      if (actorStaff && hasPermission(actorStaff, 'contests')) {
        await saveAuthorizedContestChannel(env.BOT_KV, chat, actorStaff.userId).catch(() => {});
        return true;
      }
    }
  }

  await leaveUnauthorizedChat(env, chat, {
    notify: isGroupChat(chat),
    reason: 'invited_to_foreign_chat',
  });
  return true;
}

async function getTelegramMemberRank(env, chatId, userId) {
  if (!chatId || !userId) return 0;
  const member = await getChatMember(env.BOT_TOKEN, chatId, userId).catch(() => null);
  if (member?.status === 'creator') return 4;
  if (member?.status === 'administrator') return 3;
  return 0;
}

async function isTelegramAdmin(env, chatId, userId) {
  return (await getTelegramMemberRank(env, chatId, userId)) >= 3;
}

/**
 * Возвращает эффективный ранг участника в беседе (0..4):
 * 0 — участник, 1 — Помощник, 2 — Модератор, 3 — Админ / TG-админ, 4 — Владелец чата / владелец бота.
 */
export async function getEffectiveRank(env, chatId, userId, message = null) {
  if (message?.sender_chat && String(message.sender_chat.id) === String(chatId)) {
    return 4;
  }
  if (!userId) return 0;

  let rank = 0;
  const staff = await resolveStaff(env.BOT_KV, userId, env);
  if (hasPermission(staff, 'manage_staff')) {
    rank = Math.max(rank, 4);
  } else if (hasPermission(staff, 'users')) {
    rank = Math.max(rank, 3);
  }

  const tgRank = await getTelegramMemberRank(env, chatId, userId);
  rank = Math.max(rank, tgRank);

  if (rank < 3) {
    const ranks = await getGroupRanks(env.BOT_KV, chatId);
    const assigned = Number(ranks[String(userId)]?.rank) || 0;
    if (assigned > 0 && assigned <= 3) {
      rank = Math.max(rank, assigned);
    }
  }
  return rank;
}

async function isChatModerator(env, chatId, userId, message = null) {
  return (await getEffectiveRank(env, chatId, userId, message)) >= 1;
}

/**
 * Определяет целевого пользователя из reply, text_mention или первого аргумента (ID >= 5 цифр / @username).
 */
async function resolveTarget(env, message, rawArgs) {
  const replyMsg = message.reply_to_message;
  if (replyMsg) {
    // Сообщение от имени канала или анонимного админа
    if (replyMsg.sender_chat) {
      const isAnonGroupAdmin = String(replyMsg.sender_chat.id) === String(message.chat.id);
      return {
        target: {
          id: String(replyMsg.from?.id || SYSTEM_USER_IDS.CHANNEL_BOT),
          username: replyMsg.sender_chat.username || null,
          firstName: replyMsg.sender_chat.title || 'Канал',
          isBot: false,
          isAnonymousAdmin: isAnonGroupAdmin,
          isChannelSender: !isAnonGroupAdmin,
        },
        restArgs: rawArgs.trim(),
        repliedMessageId: replyMsg.message_id || null,
      };
    }
    if (replyMsg.from?.id) {
      return {
        target: {
          id: String(replyMsg.from.id),
          username: replyMsg.from.username || null,
          firstName: replyMsg.from.first_name || 'Участник',
          isBot: Boolean(replyMsg.from.is_bot),
        },
        restArgs: rawArgs.trim(),
        repliedMessageId: replyMsg.message_id || null,
      };
    }
  }

  const entities = Array.isArray(message.entities) ? message.entities : [];
  const textMention = entities.find((e) => e.type === 'text_mention' && e.user?.id);
  if (textMention) {
    const fullText = message.text || '';
    const afterEntity = fullText.slice(textMention.offset + textMention.length).trim();
    return {
      target: {
        id: String(textMention.user.id),
        username: textMention.user.username || null,
        firstName: textMention.user.first_name || 'Участник',
        isBot: Boolean(textMention.user.is_bot),
      },
      restArgs: afterEntity,
      repliedMessageId: null,
    };
  }

  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return { target: null, restArgs: '', repliedMessageId: null };
  }

  const sp = trimmed.search(/\s/);
  const firstToken = sp === -1 ? trimmed : trimmed.slice(0, sp);
  const restArgs = sp === -1 ? '' : trimmed.slice(sp + 1).trim();

  // Telegram user ID имеет минимум 5 цифр — так "1" в "мут 1 час" не спутается с user_id=1
  if (/^\d{5,}$/.test(firstToken)) {
    return {
      target: {
        id: firstToken,
        username: null,
        firstName: `ID ${firstToken}`,
        isBot: false,
      },
      restArgs,
      repliedMessageId: null,
    };
  }

  if (firstToken.startsWith('@')) {
    const uid = await findUserIdByTelegramUsername(env.BOT_KV, firstToken);
    if (uid) {
      return {
        target: {
          id: String(uid),
          username: firstToken.replace(/^@+/, ''),
          firstName: firstToken,
          isBot: false,
        },
        restArgs,
        repliedMessageId: null,
      };
    }
    return {
      target: null,
      restArgs,
      repliedMessageId: null,
      error: `Не удалось найти <code>${escapeHtml(firstToken)}</code> в базе. Ответьте на сообщение участника или укажите его числовой Telegram ID.`,
    };
  }

  // Поддержка порядка "мут 1 час @username [причина]" (упоминание не на первом месте)
  const mentionMatch = trimmed.match(/(?:^|\s)(@[a-z0-9_]{3,})\b/i);
  if (mentionMatch) {
    const mention = mentionMatch[1];
    const uid = await findUserIdByTelegramUsername(env.BOT_KV, mention);
    const withoutMention = trimmed.replace(mentionMatch[0], ' ').replace(/\s+/g, ' ').trim();
    if (uid) {
      return {
        target: {
          id: String(uid),
          username: mention.replace(/^@+/, ''),
          firstName: mention,
          isBot: false,
        },
        restArgs: withoutMention,
        repliedMessageId: null,
      };
    }
    return {
      target: null,
      restArgs: withoutMention,
      repliedMessageId: null,
      error: `Не удалось найти <code>${escapeHtml(mention)}</code> в базе. Ответьте на сообщение участника или укажите его числовой Telegram ID.`,
    };
  }

  return { target: null, restArgs: trimmed, repliedMessageId: null };
}

async function checkCanModerateTarget(env, chatId, actorId, actorRank, target, botInfo = null) {
  if (!target) {
    return 'Укажите участника: ответьте на его сообщение или передайте Telegram ID / @username.';
  }
  if (target.isAnonymousAdmin || target.id === SYSTEM_USER_IDS.GROUP_ANONYMOUS) {
    return 'Нельзя применить санкцию к анонимному администратору беседы.';
  }
  if (target.id === SYSTEM_USER_IDS.TELEGRAM) {
    return 'Нельзя применить санкцию к системному аккаунту Telegram.';
  }
  if (target.isChannelSender || target.id === SYSTEM_USER_IDS.CHANNEL_BOT) {
    return 'Это сообщение отправлено от имени канала. Используйте <code>/del</code> для удаления сообщения.';
  }
  if (botInfo?.id && String(target.id) === String(botInfo.id)) {
    return 'Нельзя применить санкцию к самому боту.';
  }
  if (String(target.id) === String(actorId)) {
    return 'Нельзя применить это действие к самому себе.';
  }
  if (await isTelegramAdmin(env, chatId, target.id)) {
    return 'Нельзя применить санкцию к администратору беседы.';
  }
  const targetRank = await getEffectiveRank(env, chatId, target.id);
  if (targetRank > 0 && targetRank >= actorRank) {
    const label = GROUP_RANKS[targetRank]?.label || `ранг ${targetRank}`;
    return `Нельзя применить санкцию к участнику с рангом <b>${label}</b> (равен или выше вашего).`;
  }
  return null;
}

/**
 * Превращает ошибки Telegram API в понятную диагностику на русском с проверкой реальных прав бота.
 */
async function explainModApiError(env, chat, action, err, botInfo = null) {
  const raw = String(err?.message || err || '');
  const lower = raw.toLowerCase();

  if (
    (action === 'mute' || action === 'unmute') &&
    chat?.type === 'group' &&
    (lower.includes('not enough rights') ||
      lower.includes('method is available only for supergroups'))
  ) {
    return 'Эта беседа — обычная группа, а Telegram разрешает выдавать мут только в супергруппах. Включите в настройках группы «История чата для новых участников → Видна» (группа автоматически станет супергруппой).';
  }

  if (
    lower.includes('not enough rights') ||
    lower.includes('chat_admin_required') ||
    lower.includes('need administrator rights')
  ) {
    const info = botInfo || (await getBotInfo(env));
    if (info?.id) {
      const botMember = await getChatMember(env.BOT_TOKEN, chat.id, info.id).catch(() => null);
      if (botMember && botMember.status !== 'administrator' && botMember.status !== 'creator') {
        return 'Бот не является администратором этой беседы. Назначьте бота администратором с правами на блокировку и удаление сообщений.';
      }
      if (botMember) {
        if (
          (action === 'mute' || action === 'unmute' || action === 'ban' || action === 'kick') &&
          !botMember.can_restrict_members
        ) {
          return 'У бота выключено право «Блокировка пользователей» (<code>can_restrict_members</code>) в списке администраторов этой беседы. Включите его и попробуйте снова.';
        }
        if (action === 'pin' && !botMember.can_pin_messages) {
          return 'У бота выключено право «Закрепление сообщений» (<code>can_pin_messages</code>) в настройках администраторов.';
        }
        if (action === 'del' && !botMember.can_delete_messages) {
          return 'У бота выключено право «Удаление сообщений» (<code>can_delete_messages</code>) в настройках администраторов.';
        }
      }
    }
    return `Недостаточно прав в беседе (проверьте права бота командой <code>/modcheck</code> или убедитесь, что участник не является администратором/владельцем чата). Детали: ${escapeHtml(raw)}`;
  }

  if (lower.includes('user_admin_invalid') || lower.includes("can't remove chat owner")) {
    return 'Нельзя применить санкцию к владельцу или администратору беседы.';
  }

  if (lower.includes('user_not_participant') || lower.includes('user not found')) {
    return 'Участник не найден в этой беседе.';
  }

  return escapeHtml(raw);
}

async function renderModCheckCard(env, chat) {
  const botInfo = await getBotInfo(env);
  const botMember = botInfo?.id
    ? await getChatMember(env.BOT_TOKEN, chat.id, botInfo.id).catch(() => null)
    : null;

  const isSupergroup = chat?.type === 'supergroup';
  const isAdmin = botMember?.status === 'administrator' || botMember?.status === 'creator';
  const canRestrict = Boolean(botMember?.can_restrict_members);
  const canDelete = Boolean(botMember?.can_delete_messages);
  const canPin = Boolean(botMember?.can_pin_messages);

  const rows = [
    ['Тип беседы', isSupergroup ? '✅ Супергруппа' : '⚠️ Обычная группа (мут недоступен)'],
    ['Статус бота', isAdmin ? '✅ Администратор' : '❌ Не администратор'],
    ['Блокировка / мут', canRestrict ? '✅ Разрешено' : '❌ Выключено'],
    ['Удаление сообщений', canDelete ? '✅ Разрешено' : '❌ Выключено'],
    ['Закрепление сообщений', canPin ? '✅ Разрешено' : '❌ Выключено'],
  ];

  const hints = [];
  if (!isSupergroup) {
    hints.push(
      '• Чтобы работал мут, переведите группу в супергруппу: Настройки группы → История чата для новых участников → Видна.',
    );
  }
  if (!isAdmin || !canRestrict || !canDelete) {
    hints.push(
      '• Выдайте боту права администратора: «Блокировка пользователей» и «Удаление сообщений».',
    );
  }
  if (hints.length === 0) {
    hints.push('Все основные права выданы — модерация готова к работе!');
  }

  return {
    rich_message: {
      blocks: [
        richTitle('shield', '🛡️', `Диагностика прав · ${chat.title || 'Беседа'}`),
        richTable(rows),
        { type: 'paragraph', text: hints.join('\n') },
      ],
    },
  };
}

function untilDateFromDuration(durationSec) {
  if (!durationSec || durationSec <= 0) return undefined;
  // Telegram игнорирует until_date < 30 секунд (считает перманентным), поэтому минимум 60 сек.
  const safeSec = Math.max(60, durationSec);
  return Math.floor(Date.now() / 1000) + safeSec;
}

async function applyMute(env, chatId, userId, durationSec, meta = {}) {
  const untilDate = untilDateFromDuration(durationSec);
  const result = await restrictChatMember(env.BOT_TOKEN, chatId, userId, MUTED_PERMISSIONS, {
    use_independent_chat_permissions: true,
    ...(untilDate ? { until_date: untilDate } : {}),
  });
  if (meta.track !== false) {
    await recordMuteEntry(env, chatId, userId, durationSec, meta).catch(() => {});
  }
  return result;
}

async function applyUnmute(env, chatId, userId) {
  const chatInfo = await getChat(env.BOT_TOKEN, chatId).catch(() => null);
  const perms =
    chatInfo?.permissions && typeof chatInfo.permissions === 'object'
      ? chatInfo.permissions
      : UNMUTED_PERMISSIONS;
  const result = await restrictChatMember(env.BOT_TOKEN, chatId, userId, perms, {
    use_independent_chat_permissions: false,
  });
  await removeMuteEntry(env, chatId, userId).catch(() => {});
  return result;
}

function onOff(flag) {
  return flag ? '✅ Вкл' : '⚪ Выкл';
}

export function renderGroupModSettings(chatTitle, settings) {
  const titleText = chatTitle ? `Модерация · ${chatTitle}` : 'Настройки модерации беседы';
  const rows = [
    ['Удалять ЛС-команды бота', onOff(settings.deleteDmCommands)],
    ['Анти-ссылки', onOff(settings.antiLinks)],
    ['Анти-пересылки', onOff(settings.antiForwards)],
    [
      'Анти-флуд',
      settings.antiFlood
        ? `✅ ${settings.floodLimit} сообщ. / ${settings.floodWindowSec}с`
        : '⚪ Выкл',
    ],
    [
      'Стоп-слова',
      settings.stopWordsEnabled
        ? `✅ Вкл (${settings.stopWords.length})`
        : `⚪ Выкл (${settings.stopWords.length})`,
    ],
    ['Удалять входы/выходы', onOff(settings.deleteServiceMessages)],
    ['Приветствие новичков', onOff(settings.welcomeEnabled)],
    ['Капча для новичков', onOff(settings.captchaEnabled)],
    [
      'Авто-наказание за варны',
      `${settings.warnLimit} варн. → ${WARN_ACTION_LABELS[settings.warnAction] || 'Мут 24 ч'}`,
    ],
    ['Дублировать жалобы в чат команды', onOff(settings.logToStaffChat)],
    ['Фан-команды (РП, игры, карма)', onOff(settings.funEnabled)],
    ['ИИ-помощник (короткие ответы)', onOff(settings.aiEnabled)],
    ['ИИ-модератор (мут до 10 мин)', onOff(settings.aiModEnabled)],
    ['ИИ-наказания (муты, варны, удаления)', onOff(settings.aiPunishEnabled !== false)],
  ];

  const blocks = [
    richTitle('shield', '🛡️', titleText),
    {
      type: 'paragraph',
      text: 'Нажмите на пункт, чтобы переключить его для этой беседы. Администраторы беседы не попадают под автофильтры.',
    },
    richTable(rows),
    richButtonsRow([
      {
        text: `💬 ЛС: ${settings.deleteDmCommands ? 'удалять' : 'игнор'}`,
        style: settings.deleteDmCommands ? 'success' : undefined,
        callback_data: 'gmod:toggle:deleteDmCommands',
      },
      {
        text: `🔗 Ссылки: ${settings.antiLinks ? 'вкл' : 'выкл'}`,
        style: settings.antiLinks ? 'success' : undefined,
        callback_data: 'gmod:toggle:antiLinks',
      },
    ]),
    richButtonsRow([
      {
        text: `↪️ Пересылки: ${settings.antiForwards ? 'вкл' : 'выкл'}`,
        style: settings.antiForwards ? 'success' : undefined,
        callback_data: 'gmod:toggle:antiForwards',
      },
      {
        text: `🌊 Флуд: ${settings.antiFlood ? 'вкл' : 'выкл'}`,
        style: settings.antiFlood ? 'success' : undefined,
        callback_data: 'gmod:toggle:antiFlood',
      },
    ]),
    richButtonsRow([
      {
        text: `🚫 Стоп-слова: ${settings.stopWordsEnabled ? 'вкл' : 'выкл'}`,
        style: settings.stopWordsEnabled ? 'success' : undefined,
        callback_data: 'gmod:toggle:stopWordsEnabled',
      },
      {
        text: `🚪 Вход: ${settings.deleteServiceMessages ? 'удалять' : 'оставить'}`,
        style: settings.deleteServiceMessages ? 'success' : undefined,
        callback_data: 'gmod:toggle:deleteServiceMessages',
      },
    ]),
    richButtonsRow([
      {
        text: `👋 Привет: ${settings.welcomeEnabled ? 'вкл' : 'выкл'}`,
        style: settings.welcomeEnabled ? 'success' : undefined,
        callback_data: 'gmod:toggle:welcomeEnabled',
      },
      {
        text: `🤖 Капча: ${settings.captchaEnabled ? 'вкл' : 'выкл'}`,
        style: settings.captchaEnabled ? 'success' : undefined,
        callback_data: 'gmod:toggle:captchaEnabled',
      },
    ]),
    richButtonsRow([
      {
        text: `⚠️ Варны: ${settings.warnLimit}`,
        callback_data: 'gmod:warnlimit',
      },
      {
        text: `⚖️ Мера: ${WARN_ACTION_LABELS[settings.warnAction] || 'Мут 24 ч'}`,
        callback_data: 'gmod:warnaction',
      },
    ]),
    richButtonsRow([
      {
        text: `🚨 Жалобы: ${settings.logToStaffChat ? 'вкл' : 'выкл'}`,
        style: settings.logToStaffChat ? 'success' : undefined,
        callback_data: 'gmod:toggle:logToStaffChat',
      },
      {
        text: `🎮 Фан: ${settings.funEnabled ? 'вкл' : 'выкл'}`,
        style: settings.funEnabled ? 'success' : undefined,
        callback_data: 'gmod:toggle:funEnabled',
      },
    ]),
    richButtonsRow([
      {
        text: `✨ ИИ: ${settings.aiEnabled ? 'вкл' : 'выкл'}`,
        style: settings.aiEnabled ? 'success' : undefined,
        callback_data: 'gmod:toggle:aiEnabled',
      },
      {
        text: `🛡️ ИИ-мод: ${settings.aiModEnabled ? 'вкл' : 'выкл'}`,
        style: settings.aiModEnabled ? 'success' : undefined,
        callback_data: 'gmod:toggle:aiModEnabled',
      },
    ]),
    richButtonsRow([
      {
        text: `⚖️ ИИ-наказания: ${settings.aiPunishEnabled !== false ? 'вкл' : 'выкл'}`,
        style: settings.aiPunishEnabled !== false ? 'success' : undefined,
        callback_data: 'gmod:toggle:aiPunishEnabled',
      },
      {
        text: '📊 Санкции',
        callback_data: 'gmod:list:home',
      },
    ]),
    richButtonsRow([
      {
        text: '📚 Все команды',
        callback_data: 'gmod:help:home',
      },
    ]),
    richButtonsRow([
      {
        text: '❌ Закрыть',
        style: 'danger',
        callback_data: 'gmod:close',
      },
    ]),
  ];

  return { rich_message: { blocks } };
}

function hasLinkInMessage(message) {
  const entities = [
    ...(Array.isArray(message.entities) ? message.entities : []),
    ...(Array.isArray(message.caption_entities) ? message.caption_entities : []),
  ];
  if (entities.some((e) => e.type === 'url' || e.type === 'text_link')) {
    return true;
  }
  const combined = `${message.text || ''} ${message.caption || ''}`;
  return LINK_RE.test(combined);
}

function isForwardedMessage(message) {
  if (message.is_automatic_forward) return false;
  return Boolean(
    message.forward_origin ||
    message.forward_from ||
    message.forward_from_chat ||
    message.forward_sender_name,
  );
}

function findMatchedStopWord(message, stopWords) {
  if (!Array.isArray(stopWords) || stopWords.length === 0) return null;
  const hay = `${message.text || ''} ${message.caption || ''}`.toLowerCase();
  if (!hay.trim()) return null;
  for (const word of stopWords) {
    if (word && hay.includes(word)) return word;
  }
  return null;
}

async function runAutomodChecks(env, message, settings, { checkFlood = true } = {}) {
  const chatId = message.chat.id;
  const userId = message.from?.id;
  if (!userId || message.from.is_bot || message.is_automatic_forward) return false;

  const anyFilterEnabled =
    settings.antiLinks ||
    settings.antiForwards ||
    (settings.stopWordsEnabled && settings.stopWords.length > 0) ||
    (checkFlood && settings.antiFlood);
  if (!anyFilterEnabled) return false;

  // Администраторы беседы и сотрудники бота освобождены от автофильтров
  if (await isChatModerator(env, chatId, userId, message)) {
    return false;
  }

  if (settings.stopWordsEnabled && settings.stopWords.length > 0) {
    const matched = findMatchedStopWord(message, settings.stopWords);
    if (matched) {
      await deleteMessage(env.BOT_TOKEN, chatId, message.message_id).catch(() => {});
      return true;
    }
  }

  if (settings.antiLinks && hasLinkInMessage(message)) {
    await deleteMessage(env.BOT_TOKEN, chatId, message.message_id).catch(() => {});
    return true;
  }

  if (settings.antiForwards && isForwardedMessage(message)) {
    await deleteMessage(env.BOT_TOKEN, chatId, message.message_id).catch(() => {});
    return true;
  }

  if (checkFlood && settings.antiFlood) {
    const now = Date.now();
    const windowMs = (Number(settings.floodWindowSec) || 8) * 1000;
    const limit = Math.max(2, Number(settings.floodLimit) || 5);
    const key = floodKey(chatId, userId);
    const saved = floodBuckets.get(key) || [];
    const recent = saved.filter((ts) => now - ts < windowMs);
    recent.push(now);

    if (recent.length >= limit) {
      floodBuckets.delete(key);
      await deleteMessage(env.BOT_TOKEN, chatId, message.message_id).catch(() => {});
      await applyMute(env, chatId, userId, 5 * 60, {
        target: message.from,
        actor: 'auto',
        reason: 'флуд',
      }).catch(() => {});
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('shield', '🛡️')} ${formatUserMention(message.from)} получил(а) мут на <b>5 мин.</b> за флуд.`,
      ).catch(() => {});
      return true;
    }

    if (floodBuckets.size >= 2000 && !floodBuckets.has(key)) {
      floodBuckets.clear();
    }
    floodBuckets.set(key, recent);
  }

  return false;
}

const floodBuckets = new Map();
const recentWelcomes = new Map();

function buildWelcomeCard(member, chatTitle, settings) {
  const nameLabel = formatUserPlain(member);
  const safeChat = chatTitle || 'беседу';
  let bodyParagraph;
  if (settings?.welcomeText && settings.welcomeText.trim()) {
    const filled = settings.welcomeText
      .trim()
      .replace(/\{name\}/gi, nameLabel)
      .replace(/\{chat\}/gi, safeChat);
    bodyParagraph = { type: 'paragraph', text: filled };
  } else {
    bodyParagraph = {
      type: 'paragraph',
      text: [
        'Привет, ',
        { type: 'bold', text: nameLabel },
        `! Рады видеть тебя в беседе «${safeChat}». Загляни в правила по кнопке ниже — и приятного общения!`,
      ],
    };
  }

  const blocks = [richTitle('sparkle', '✨', `Добро пожаловать в ${safeChat}!`), bodyParagraph];
  if (getEffectiveRules(settings)) {
    blocks.push(
      richButtonsRow([
        {
          text: '📜 Правила',
          callback_data: 'gmod:rules',
        },
      ]),
    );
  }
  return { rich_message: { blocks } };
}

async function welcomeSingleMember(env, chat, member, settings) {
  if (!member || member.is_bot || !chat?.id) return;
  const chatId = chat.id;
  const dedupKey = `${chatId}:${member.id}`;
  const now = Date.now();
  const prevAt = recentWelcomes.get(dedupKey) || 0;
  if (now - prevAt < 5000) return;
  recentWelcomes.set(dedupKey, now);

  if (settings.captchaEnabled) {
    await applyMute(env, chatId, member.id, 0, { track: false }).catch(() => {});
    const nameLabel = formatUserPlain(member);
    const blocks = [
      richTitle('shield', '🛡️', 'Проверка нового участника'),
      {
        type: 'paragraph',
        text: [
          'Привет, ',
          { type: 'bold', text: nameLabel },
          '! Нажми кнопку ниже, чтобы подтвердить, что ты не бот, и получить доступ к чату.',
        ],
      },
      richButtonsRow([
        {
          text: '✅ Я не бот',
          style: 'success',
          callback_data: `gmod:captcha:${member.id}`,
        },
      ]),
    ];
    await sendRichMessage(env.BOT_TOKEN, chatId, { blocks }).catch(() => {});
  } else if (settings.welcomeEnabled) {
    const card = buildWelcomeCard(member, chat.title, settings);
    await sendRichMessage(env.BOT_TOKEN, chatId, card.rich_message).catch(() => {});
  }
}

async function handleNewMembers(env, message, settings) {
  const members = Array.isArray(message.new_chat_members) ? message.new_chat_members : [];
  if (members.length === 0) return;

  for (const member of members) {
    await welcomeSingleMember(env, message.chat, member, settings);
  }
}

/**
 * Обрабатывает событие update.chat_member (при входе по пригласительной ссылке или в крупных супергруппах).
 */
export async function handleGroupChatMemberUpdate(env, chatMemberUpdate) {
  if (!chatMemberUpdate || !isGroupChat(chatMemberUpdate.chat)) return false;
  if (!(await ensureAllowedGroupOrLeave(env, chatMemberUpdate.chat))) return false;
  const oldMember = chatMemberUpdate.old_chat_member;
  const newMember = chatMemberUpdate.new_chat_member;
  const oldStatus = oldMember?.status;
  const newStatus = newMember?.status;

  if (newMember?.user?.id && (newStatus === 'left' || newStatus === 'kicked')) {
    recentWelcomes.delete(`${chatMemberUpdate.chat.id}:${newMember.user.id}`);
    return false;
  }

  const wasInChat =
    oldStatus === 'member' ||
    oldStatus === 'administrator' ||
    oldStatus === 'creator' ||
    (oldStatus === 'restricted' && oldMember?.is_member === true);
  const isNowInChat =
    newStatus === 'member' || (newStatus === 'restricted' && newMember?.is_member !== false);

  if (wasInChat || !isNowInChat || !newMember?.user || newMember.user.is_bot) return false;

  const settings = await getGroupSettings(env.BOT_KV, chatMemberUpdate.chat.id);
  await welcomeSingleMember(env, chatMemberUpdate.chat, newMember.user, settings);
  return true;
}

async function applyWarnAutoPunishment(env, chat, target, settings, botInfo) {
  const action = settings.warnAction || 'mute';
  try {
    if (action === 'ban') {
      await banChatMember(env.BOT_TOKEN, chat.id, target.id);
      await recordBanEntry(env, chat.id, target.id, 0, {
        target,
        actor: 'auto',
        reason: 'лимит предупреждений',
      }).catch(() => {});
      return 'бан (достигнут лимит предупреждений)';
    }
    if (action === 'kick') {
      await banChatMember(env.BOT_TOKEN, chat.id, target.id);
      await unbanChatMember(env.BOT_TOKEN, chat.id, target.id, { only_if_banned: true }).catch(
        () => {},
      );
      return 'кик (достигнут лимит предупреждений)';
    }
    await applyMute(env, chat.id, target.id, 86400, {
      target,
      actor: 'auto',
      reason: 'лимит предупреждений',
    });
    return 'мут на 24 ч. (достигнут лимит предупреждений)';
  } catch (err) {
    const why = await explainModApiError(env, chat, action, err, botInfo);
    return `не удалось применить меру: ${why}`;
  }
}

function buildAiModOps(env, chat, settings, botInfo) {
  const kv = env.BOT_KV;
  const chatId = chat.id;
  return {
    rules: getEffectiveRules(settings),
    getRank: (userId, msg = null) => getEffectiveRank(env, chatId, userId, msg),
    getWarnCount: async (userId) => {
      const list = await getUserWarns(kv, chatId, userId);
      return list.length;
    },
    mute: (userId, durationSec, meta = {}) =>
      applyMute(env, chatId, userId, durationSec, {
        actor: 'ai_mod',
        ...meta,
      }),
    warn: async (target, reason) => {
      const cleanReason = String(reason || 'Нарушение правил (ИИ-модератор)').slice(0, 200);
      const warns = await getUserWarns(kv, chatId, target.id);
      const warnedAt = Date.now();
      warns.push({
        at: warnedAt,
        by: 'ai_mod',
        reason: cleanReason,
      });
      const limit = Math.max(2, Number(settings.warnLimit) || 3);
      if (warns.length >= limit) {
        await saveUserWarns(kv, chatId, target.id, []);
        await updateWarnIndex(kv, chatId, target, 0, warnedAt);
        const autoOutcome = await applyWarnAutoPunishment(env, chat, target, settings, botInfo);
        return { count: warns.length, limit, autoOutcome };
      }
      await saveUserWarns(kv, chatId, target.id, warns);
      await updateWarnIndex(kv, chatId, target, warns.length, warnedAt);
      return { count: warns.length, limit, autoOutcome: null };
    },
    audit: (action, target, details) =>
      appendAuditLog(kv, {
        actorId: 'ai_mod',
        actorName: 'Octo AI Moderator',
        action,
        target: `${target?.id || 'unknown'} (chat ${chatId})`,
        details,
      }),
  };
}

const GROUP_HELP_CATEGORIES = [
  {
    key: 'sanctions',
    label: '⚔️ Санкции',
    title: 'Санкции и наказания',
    icon: 'shield',
    fallback: '⚔️',
    lines: [
      'Команды: /mute /unmute /ban /unban /kick /warn /unwarn /resetwarns /warns',
      '• мут 1 час [причина] / мьют 1 ч / mute 1 h / мут полчаса / мут на 2 дня',
      '• размут / снять мут',
      '• бан [7 дней] [причина] / пермабан',
      '• разбан / снять бан',
      '• кик [причина] / выгнать',
      '• варн [причина] / пред / снять варн / сбросить варны',
      '• варны [@user|ID] — предупреждения участника',
      '• санкции / муты / баны / список варнов — списки активных санкций беседы',
      '• /mute_sticker — стикер для мута на 5 мин (владелец; ответом на стикер)',
      'Работают с /, !, . и просто текстом (ответом или с @username / ID).',
    ],
  },
  {
    key: 'chat',
    label: '💬 Чат',
    title: 'Управление чатом',
    icon: 'chat',
    fallback: '💬',
    lines: [
      'Команды: /del /pin /unpin /rules /report /modcheck',
      '• удалить / дел — удалить сообщение (в ответ)',
      '• закреп [тихо] / откреп',
      '• правила / report [причина] / жалоба (в ответ)',
      '• права бота / modcheck — диагностика прав бота',
      '• задать правила <текст|clear|reset>',
      '• задать приветствие <текст|clear>, приветствие вкл|выкл|тест',
      '• стопслова add|del|list|clear <слово>',
    ],
  },
  {
    key: 'roles',
    label: '👑 Ранги',
    title: 'Ранги модераторов (1–3)',
    icon: 'shield',
    fallback: '👑',
    lines: [
      'Команды: /ranks /setrank /delrank (+ промоуты и понижения)',
      '• 1 — 🛡️ Помощник: del, warn/unwarn, mute/unmute',
      '• 2 — ⚡ Модератор: + ban/kick, pin, правила, выдача ранга 1',
      '• 3 — 👑 Админ (и TG-админы): + /modsettings, выдача рангов 1–2',
      '• повысить / ранг 1-3 / сделать помощником|модератором|админом',
      '• понизить / снять ранг / delrank',
      '• ранги — список модераторов, мой ранг — ваш ранг',
    ],
  },
  {
    key: 'settings',
    label: '⚙️ Настройки',
    title: 'Настройки беседы',
    icon: 'shield',
    fallback: '⚙️',
    lines: [
      'Команды: /modsettings /setrules /setwelcome /stopwords',
      '• настройки модерации / modsettings — кнопки всех фильтров',
      '• анти-ссылки, анти-пересылки, анти-флуд, стоп-слова, капча',
      '• лимит варнов 2–5 и авто-мера: мут 24 ч / кик / бан',
      '• приветствие новичков и очистка сервисных сообщений',
      '• жалобы в рабочий чат команды, фан-команды, ИИ и ИИ-модератор',
      '• ии наказания выкл|вкл / /aipunish off|on — отключить или включить наказания от ИИ (вызовы админов остаются)',
      '• права бота / modcheck — проверить права бота в беседе',
    ],
  },
  {
    key: 'ai',
    label: '✨ ИИ и фан',
    title: 'ИИ-помощник, модератор и фан',
    icon: 'sparkle',
    fallback: '✨',
    lines: [
      'Команды: /ai /aion /aioff /aimod /fun',
      '• ии <вопрос> / ии мод вкл|выкл — ответы и ИИ-модерация',
      '• ии наказания выкл|вкл / /aipunish off|on — запретить ИИ муты/варны/удаления (ответы и вызовы @itschur остаются)',
      '• ии выкл / ии вкл — включить или выключить ИИ-помощника',
      '• ии запомни, что ... / ии что ты обо мне знаешь / ии забудь обо мне — личная память (до 12 фактов, /remember, /memory, /forgetme)',
      '• фото/скриншот с подписью «ии ...» или реплай боту с фото — анализ изображения (vision)',
      '• голосовое в ответ на сообщение бота — распознавание речи и ответ текстом (Whisper)',
      '• /ai — короткий ответ на любой вопрос',
      '• /fun — фан-меню: РП, гадания, карма, браки, дуэли',
      '• ИИ-модератор: удаление, варны, мут до 10 мин, вызов @itschur',
    ],
  },
  {
    key: 'users',
    label: '👤 Участникам',
    title: 'Команды для участников',
    icon: 'chat',
    fallback: '👤',
    lines: [
      'Команды: /ai /rules /report /warns /ranks /fun',
      '• /rules — правила беседы',
      '• /report [причина] / жалоба — пожаловаться (в ответ на сообщение)',
      '• /warns / варны — свои предупреждения',
      '• /ranks — список рангов модераторов',
      '• /fun — фан-команды (РП, игры, карма, браки)',
      '• /ai <вопрос> / ии <вопрос> — спросить ИИ-помощника',
      '• ии запомни, что ... / ии что ты обо мне знаешь / ии забудь обо мне — личная память',
      '• фото с подписью «ии ...» или реплай боту с фото — распознавание изображения',
      '• голосовое реплаем на сообщение бота — распознавание речи',
    ],
  },
];

function renderGroupModHelpView(category = 'home') {
  const active =
    GROUP_HELP_CATEGORIES.find((item) => item.key === category) || GROUP_HELP_CATEGORIES[0];
  const showActive = category !== 'home';
  const blocks = [
    richTitle('shield', '🛡️', 'Все команды бота по категориям'),
    {
      type: 'paragraph',
      text: showActive
        ? `${active.label} · ${active.title}`
        : 'Выберите категорию кнопкой ниже — покажу команды с примерами. Работают /, !, . и обычный текст на русском или английском.',
    },
  ];
  if (showActive) {
    blocks.push({
      type: 'paragraph',
      text: active.lines.join('\n'),
    });
  }
  const catButtons = GROUP_HELP_CATEGORIES.map((item) => ({
    text: item.label,
    callback_data: `gmod:help:${item.key}`,
    ...(showActive && item.key === active.key ? { style: 'primary' } : {}),
  }));
  blocks.push(richButtonsRow(catButtons.slice(0, 3)));
  blocks.push(richButtonsRow(catButtons.slice(3)));
  blocks.push(
    richButtonsRow([
      {
        text: '🏠 Категории',
        callback_data: 'gmod:help:home',
        ...(!showActive ? { style: 'primary' } : {}),
      },
      {
        text: '📊 Санкции',
        callback_data: 'gmod:list:home',
      },
      {
        text: '❌ Закрыть',
        style: 'danger',
        callback_data: 'gmod:close',
      },
    ]),
  );
  return { rich_message: { blocks } };
}

function formatSanctionUserLabel(entry) {
  const uname = entry?.username ? `@${entry.username}` : null;
  const name = entry?.name || uname || `ID ${entry?.id || '?'}`;
  const id = entry?.id ? `ID ${entry.id}` : '';
  if (uname && name === uname) return `${uname} (${id})`;
  if (uname) return `${name} (${uname}, ${id})`;
  return `${name} (${id})`;
}

function formatSanctionUntil(entry) {
  if (!entry?.until) return 'навсегда';
  const until = Number(entry.until);
  if (!until) return 'навсегда';
  const left = until - Date.now();
  if (left <= 0) return 'истёк';
  return `до ${formatExpiryDateMsk(until, { short: true })} (${formatDurationShort(left)})`;
}

function buildSanctionsView(
  chatTitle,
  category = 'home',
  { mutes = [], warns = [], bans = [], warnLimit = 3 } = {},
) {
  const counts = { mutes: mutes.length, warns: warns.length, bans: bans.length };
  const cat = ['mutes', 'warns', 'bans'].includes(category) ? category : 'home';
  const blocks = [
    richTitle('shield', '🛡️', `Санкции беседы${chatTitle ? ` · ${chatTitle}` : ''}`),
    {
      type: 'paragraph',
      text:
        cat === 'home'
          ? 'Выберите категорию: активные муты, предупреждения или баны участников. Списки обновляются автоматически.'
          : `${cat === 'mutes' ? '🔇 Активные муты' : cat === 'warns' ? '⚠️ Предупреждения' : '🚫 Баны'} · всего: ${counts[cat]}`,
    },
  ];

  if (cat === 'mutes') {
    if (mutes.length === 0) {
      blocks.push({ type: 'paragraph', text: 'Активных мутов нет.' });
    } else {
      const lines = mutes.slice(0, 30).map((entry) => {
        const reason = entry.reason ? ` · ${entry.reason}` : '';
        const by = entry.byName ? ` · выдал ${entry.byName}` : '';
        return `• ${formatSanctionUserLabel(entry)} — ${formatSanctionUntil(entry)}${reason}${by}`;
      });
      if (mutes.length > 30) lines.push(`… и ещё ${mutes.length - 30}`);
      blocks.push({ type: 'paragraph', text: lines.join('\n') });
    }
  } else if (cat === 'warns') {
    if (warns.length === 0) {
      blocks.push({ type: 'paragraph', text: 'Предупреждений ни у кого нет.' });
    } else {
      const lines = warns.slice(0, 30).map((entry) => {
        const reason = entry.lastReason ? ` · последнее: ${entry.lastReason}` : '';
        return `• ${formatSanctionUserLabel(entry)} — ${entry.count}/${warnLimit} варн.${reason}`;
      });
      if (warns.length > 30) lines.push(`… и ещё ${warns.length - 30}`);
      blocks.push({ type: 'paragraph', text: lines.join('\n') });
    }
  } else if (cat === 'bans') {
    if (bans.length === 0) {
      blocks.push({ type: 'paragraph', text: 'Активных банов нет.' });
    } else {
      const lines = bans.slice(0, 30).map((entry) => {
        const reason = entry.reason ? ` · ${entry.reason}` : '';
        const by = entry.byName ? ` · выдал ${entry.byName}` : '';
        return `• ${formatSanctionUserLabel(entry)} — ${formatSanctionUntil(entry)}${reason}${by}`;
      });
      if (bans.length > 30) lines.push(`… и ещё ${bans.length - 30}`);
      blocks.push({ type: 'paragraph', text: lines.join('\n') });
    }
  }

  blocks.push(
    richButtonsRow([
      {
        text: `🔇 Муты (${counts.mutes})`,
        callback_data: 'gmod:list:mutes',
        ...(cat === 'mutes' ? { style: 'primary' } : {}),
      },
      {
        text: `⚠️ Варны (${counts.warns})`,
        callback_data: 'gmod:list:warns',
        ...(cat === 'warns' ? { style: 'primary' } : {}),
      },
      {
        text: `🚫 Баны (${counts.bans})`,
        callback_data: 'gmod:list:bans',
        ...(cat === 'bans' ? { style: 'primary' } : {}),
      },
    ]),
    richButtonsRow([
      {
        text: '🔄 Обновить',
        callback_data: `gmod:list:${cat}`,
      },
      {
        text: '📚 Все команды',
        callback_data: 'gmod:help:home',
      },
      {
        text: '❌ Закрыть',
        style: 'danger',
        callback_data: 'gmod:close',
      },
    ]),
  );
  return { rich_message: { blocks } };
}

async function loadSanctionsView(kv, chatId, chatTitle, settings, category) {
  const [mutes, warns, bans] = await Promise.all([
    getActiveSanctions(kv, chatId, 'mutes'),
    getWarnSummary(kv, chatId),
    getActiveSanctions(kv, chatId, 'bans'),
  ]);
  return buildSanctionsView(chatTitle, category, {
    mutes,
    warns,
    bans,
    warnLimit: Math.max(2, Number(settings?.warnLimit) || 3),
  });
}

async function handleOwnerMuteSticker(env, message, kv, botInfo) {
  const sticker = message?.sticker;
  if (!sticker) return false;
  if (!(await isBotOwner(env, message.from?.id))) return false;

  const config = await getOwnerMuteSticker(kv);
  if (!matchesOwnerMuteSticker(sticker, config)) return false;

  const replied = message.reply_to_message;
  if (!replied || (!replied.from && !replied.sender_chat)) return true;

  const resolved = await resolveTarget(env, message, '');
  const target = resolved.target;
  if (!target) return true;

  const modError = await checkCanModerateTarget(
    env,
    message.chat.id,
    message.from.id,
    4,
    target,
    botInfo,
  );
  if (modError) {
    await sendMessage(env.BOT_TOKEN, message.chat.id, `${tgEmoji('alert', '⚠️')} ${modError}`);
    return true;
  }

  try {
    await applyMute(env, message.chat.id, target.id, OWNER_MUTE_STICKER_SEC, {
      target,
      actor: message.from,
      reason: 'Стикер владельца',
    });
    await appendAuditLog(kv, {
      actorId: message.from.id,
      actorName: formatUserPlain(message.from),
      action: 'group_mute',
      target: `${target.id} (chat ${message.chat.id})`,
      details: `${formatDurationRu(OWNER_MUTE_STICKER_SEC)} · стикер владельца`,
    }).catch(() => {});
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('shield', '🛡️')} ${formatUserMention(target)} замьючен(а) на <b>${formatDurationRu(OWNER_MUTE_STICKER_SEC)}</b>.`,
    );
  } catch (err) {
    const why = await explainModApiError(env, message.chat, 'mute', err, botInfo);
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('alert', '⚠️')} Не удалось выдать мут: ${why}`,
    );
  }
  return true;
}

/**
 * Основной обработчик сообщений в группах и супергруппах.
 */
export async function handleGroupMessage(env, message) {
  if (!message || !isGroupChat(message.chat)) return false;
  if (!(await ensureAllowedGroupOrLeave(env, message.chat, { notify: true }))) return false;

  const kv = env.BOT_KV;
  const chatId = message.chat.id;
  const settings = await getGroupSettings(kv, chatId);

  // 1. Сервисные сообщения о входе/выходе/закреплении
  const isServiceMsg = Boolean(
    message.new_chat_members || message.left_chat_member || message.pinned_message,
  );
  if (message.left_chat_member?.id) {
    recentWelcomes.delete(`${chatId}:${message.left_chat_member.id}`);
  }
  if (message.new_chat_members) {
    await handleNewMembers(env, message, settings);
  }
  if (isServiceMsg) {
    if (settings.deleteServiceMessages) {
      await deleteMessage(env.BOT_TOKEN, chatId, message.message_id).catch(() => {});
    }
    return true;
  }

  if (!message.from) return true;

  const botInfo = await getBotInfo(env);
  if (await handleOwnerMuteSticker(env, message, kv, botInfo)) return true;
  const parsed = parseGroupCommand(message, env, botInfo?.username || '');

  // 2. Жёсткая блокировка ЛС-команд бота в беседах
  if (parsed?.isDmOnly) {
    if (settings.deleteDmCommands) {
      await deleteMessage(env.BOT_TOKEN, chatId, message.message_id).catch(() => {});
    }
    return true;
  }

  // 3. Команды, доступные всем участникам беседы
  if (parsed?.cmd === 'rules') {
    const activeRules = getEffectiveRules(settings);
    const body = activeRules
      ? `${tgEmoji('docs', '📜')} <b>Правила беседы:</b>\n\n${escapeHtml(activeRules)}`
      : `${tgEmoji('docs', '📜')} Правила этой беседы отключены. Вернуть стандартные: <code>/setrules reset</code>.`;
    await sendMessage(env.BOT_TOKEN, chatId, body);
    return true;
  }

  if (parsed?.cmd === 'report') {
    const replied = message.reply_to_message;
    if (!replied || !replied.from) {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('alert', '⚠️')} Используйте <code>/report [причина]</code> или <code>жалоба</code> ответом на сообщение нарушителя.`,
      );
      return true;
    }
    const targetUser = replied.from;
    const reasonText = parsed.args || 'Не указана';
    const reporterLabel = formatUserPlain(message.from);
    const targetLabel = formatUserPlain(targetUser);
    const snippet = (replied.text || replied.caption || '[медиа/вложение]').slice(0, 220);

    const blocks = [
      richTitle('alert', '🚨', 'Жалоба на сообщение'),
      richTable([
        ['От кого', reporterLabel],
        ['Нарушитель', `${targetLabel} (ID ${targetUser.id})`],
        ['Причина', reasonText],
        ['Фрагмент', snippet],
      ]),
      richButtonsRow([
        {
          text: '🗑️ Удалить',
          callback_data: `gmod:rep:del:${replied.message_id}`,
        },
        {
          text: '🔇 Мут 1 ч.',
          callback_data: `gmod:rep:mute:${replied.message_id}:${targetUser.id}`,
        },
      ]),
      richButtonsRow([
        {
          text: '🚫 Бан',
          style: 'danger',
          callback_data: `gmod:rep:ban:${replied.message_id}:${targetUser.id}`,
        },
        {
          text: '❌ Отклонить',
          callback_data: 'gmod:rep:dismiss',
        },
      ]),
    ];

    await sendRichMessage(env.BOT_TOKEN, chatId, { blocks });

    if (settings.logToStaffChat) {
      const staffChatId = await getStaffChatId(kv, env);
      if (staffChatId && String(staffChatId) !== String(chatId)) {
        const staffBlocks = [
          richTitle('alert', '🚨', `Жалоба из беседы «${message.chat.title || chatId}»`),
          richTable([
            ['От кого', reporterLabel],
            ['Нарушитель', `${targetLabel} (ID ${targetUser.id})`],
            ['Причина', reasonText],
            ['Фрагмент', snippet],
          ]),
        ];
        await sendRichMessage(env.BOT_TOKEN, staffChatId, { blocks: staffBlocks }).catch(() => {});
      }
    }
    return true;
  }

  if (parsed?.cmd === 'warns') {
    const isMod = await isChatModerator(env, chatId, message.from.id, message);
    let target = {
      id: String(message.from.id),
      username: message.from.username || null,
      firstName: message.from.first_name || 'Участник',
    };
    if (isMod && (message.reply_to_message?.from || parsed.args)) {
      const resolved = await resolveTarget(env, message, parsed.args);
      if (resolved.error) {
        await sendMessage(env.BOT_TOKEN, chatId, `${tgEmoji('alert', '⚠️')} ${resolved.error}`);
        return true;
      }
      if (resolved.target) target = resolved.target;
    }
    const warns = await getUserWarns(kv, chatId, target.id);
    if (warns.length === 0) {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('check', '✅')} У ${formatUserMention(target)} нет предупреждений (0/${settings.warnLimit}).`,
      );
      return true;
    }
    const lines = warns.map((w, idx) => `${idx + 1}. ${escapeHtml(w.reason || 'Без причины')}`);
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${tgEmoji('alert', '⚠️')} Предупреждения ${formatUserMention(target)} (<b>${warns.length}/${settings.warnLimit}</b>):\n${lines.join('\n')}`,
    );
    return true;
  }

  if (parsed?.cmd === 'ranks') {
    const ranksMap = await getGroupRanks(kv, chatId);
    const entries = Object.values(ranksMap).filter(
      (r) => Number(r?.rank) >= 1 && Number(r?.rank) <= 3,
    );
    const byLevel = { 3: [], 2: [], 1: [] };
    for (const item of entries) {
      byLevel[Number(item.rank)].push(item);
    }

    const sections = [];
    for (const lvl of [3, 2, 1]) {
      const list = byLevel[lvl];
      if (list.length === 0) continue;
      const meta = GROUP_RANKS[lvl];
      const names = list
        .map((u) => `• ${formatUserMention({ id: u.id, firstName: u.name, username: u.username })}`)
        .join('\n');
      sections.push(`<b>${meta.label}:</b>\n${names}`);
    }

    const body =
      sections.length > 0
        ? `${tgEmoji('shield', '🛡️')} <b>Модераторы беседы</b>\n\n${sections.join('\n\n')}\n\n<i>Telegram-администраторы чата также автоматически имеют права ранга 3.</i>`
        : `${tgEmoji('shield', '🛡️')} <b>Модераторы беседы</b>\n\nНазначенных рангов пока нет (работают Telegram-администраторы чата).\nВыдать ранг: ответьте на сообщение командой <code>ранг 1</code>, <code>ранг 2</code> или <code>повысить</code>.`;
    await sendMessage(env.BOT_TOKEN, chatId, body);
    return true;
  }

  if (parsed?.cmd === 'myrank') {
    const targetUser =
      message.reply_to_message?.from && !message.reply_to_message.from.is_bot
        ? message.reply_to_message.from
        : message.from;
    const rank = await getEffectiveRank(
      env,
      chatId,
      targetUser.id,
      targetUser.id === message.from.id ? message : null,
    );
    const meta = GROUP_RANKS[rank] || GROUP_RANKS[0];
    const permsDesc =
      rank >= 3
        ? 'Все команды модерации, /modsettings, выдача рангов'
        : rank === 2
          ? 'del, warn, mute, ban, kick, pin, правила, выдача ранга 1'
          : rank === 1
            ? 'del, warn/unwarn, mute/unmute'
            : 'Обычный участник (/rules, /report, /warns, /fun)';
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${tgEmoji('shield', '🛡️')} Ранг ${formatUserMention(targetUser)}: <b>${meta.label}</b>\nДоступно: <i>${permsDesc}</i>`,
    );
    return true;
  }

  // 4. Команды модерации (с проверкой ранга 1–3 и TG-админов)
  if (parsed && Object.prototype.hasOwnProperty.call(COMMAND_MIN_RANK, parsed.cmd)) {
    const minRank = COMMAND_MIN_RANK[parsed.cmd];
    const actorRank = await getEffectiveRank(env, chatId, message.from.id, message);
    if (actorRank < minRank) {
      // Если обычный участник написал текстом без слэша (напр. "мут 1 час") — не спамим ошибкой
      if (parsed.prefixed || actorRank > 0) {
        const reqLabel = GROUP_RANKS[minRank]?.label || `ранг ${minRank}`;
        const curLabel = GROUP_RANKS[actorRank]?.label || 'Участник';
        const reasonText =
          actorRank === 0
            ? `Команда <code>/${parsed.cmd}</code> доступна только администраторам и модераторам беседы (нужен ранг <b>${reqLabel}</b>).`
            : `Недостаточно прав для <code>/${parsed.cmd}</code>: нужен ранг <b>${reqLabel}</b> и выше (ваш ранг: <b>${curLabel}</b>).`;
        await sendMessage(env.BOT_TOKEN, chatId, `${tgEmoji('lock', '🔒')} ${reasonText}`);
      } else {
        const blocked = await runAutomodChecks(env, message, settings, { checkFlood: true });
        if (!blocked && settings.aiEnabled !== false && settings.aiModEnabled !== false) {
          const modOps = buildAiModOps(env, message.chat, settings, botInfo);
          await handleGroupAiModeration(env, message, settings, botInfo, modOps);
        }
      }
      return true;
    }

    const actorName = formatUserPlain(message.from);

    if (parsed.cmd === 'modhelp') {
      const view = renderGroupModHelpView('home');
      await sendRichMessage(env.BOT_TOKEN, chatId, view.rich_message);
      return true;
    }

    if (parsed.cmd === 'aipunish') {
      const mode = parsed.args.trim().toLowerCase();
      if (mode === 'off' || mode === 'выкл' || mode === '0' || mode === 'false') {
        settings.aiPunishEnabled = false;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('lock', '🔒')} ИИ больше <b>не выдаёт наказания</b> в этой беседе: без мутов, варнов и удалений. Отвечать на вопросы ИИ и <b>вызывать админов (@itschur)</b> при подозрительном продолжит. Включить: <code>ии наказания вкл</code> или <code>/aipunish on</code>.`,
        );
        return true;
      }
      if (mode === 'on' || mode === 'вкл' || mode === '1' || mode === 'true') {
        settings.aiPunishEnabled = true;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} ИИ снова может <b>выдавать наказания</b> в этой беседе (при включённом ИИ-модераторе).`,
        );
        return true;
      }
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('shield', '🛡️')} ИИ-наказания в этой беседе: <b>${settings.aiPunishEnabled !== false ? '✅ Вкл' : '⚪ Выкл'}</b>.\nПереключить: <code>ии наказания выкл</code> / <code>ии наказания вкл</code> или <code>/aipunish off</code> / <code>/aipunish on</code>.\n<i>ИИ-помощник продолжает отвечать на вопросы даже при выключенных наказаниях.</i>`,
      );
      return true;
    }

    if (
      parsed.cmd === 'sanctions' ||
      parsed.cmd === 'mutes' ||
      parsed.cmd === 'bans' ||
      parsed.cmd === 'warnlist'
    ) {
      const category =
        parsed.cmd === 'mutes'
          ? 'mutes'
          : parsed.cmd === 'bans'
            ? 'bans'
            : parsed.cmd === 'warnlist'
              ? 'warns'
              : 'home';
      const view = await loadSanctionsView(kv, chatId, message.chat.title, settings, category);
      await sendRichMessage(env.BOT_TOKEN, chatId, view.rich_message);
      return true;
    }

    if (parsed.cmd === 'modcheck') {
      const view = await renderModCheckCard(env, message.chat);
      await sendRichMessage(env.BOT_TOKEN, chatId, view.rich_message);
      return true;
    }

    if (parsed.cmd === 'modsettings') {
      const view = renderGroupModSettings(message.chat.title, settings);
      await sendRichMessage(env.BOT_TOKEN, chatId, view.rich_message);
      return true;
    }

    if (parsed.cmd === 'mute_sticker') {
      const mode = parsed.args.trim().toLowerCase();
      if (['off', 'выкл', 'сброс', 'reset', 'clear', 'удалить', '0'].includes(mode)) {
        await clearOwnerMuteSticker(kv);
        await sendMessage(env.BOT_TOKEN, chatId, `${tgEmoji('check', '✅')} Стикер-мут отключён.`);
        return true;
      }
      const sticker = message.reply_to_message?.sticker;
      if (!sticker) {
        const current = await getOwnerMuteSticker(kv);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          [
            `${tgEmoji('shield', '🛡️')} <b>Мут стикером</b> (только владелец)`,
            current
              ? `Сейчас стикер выбран. Ответьте им на сообщение участника — бот замьютит его на <b>${OWNER_MUTE_STICKER_MINUTES} мин.</b>`
              : 'Сейчас стикер не выбран.',
            'Чтобы выбрать: ответьте на нужный стикер командой <code>/mute_sticker</code>.',
            'Отключить: <code>/mute_sticker off</code>.',
          ].join('\n'),
        );
        return true;
      }
      const saved = await setOwnerMuteSticker(kv, sticker, message.from.id);
      if (!saved) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Не удалось распознать стикер. Попробуйте ответить на него ещё раз.`,
        );
        return true;
      }
      await appendAuditLog(kv, {
        actorId: message.from.id,
        actorName,
        action: 'group_mute_sticker_set',
        target: `chat ${chatId}`,
        details: `${OWNER_MUTE_STICKER_MINUTES} мин.`,
      }).catch(() => {});
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('check', '✅')} Стикер-мут настроен: теперь ответьте этим стикером на сообщение участника — бот выдаст ему мут на <b>${OWNER_MUTE_STICKER_MINUTES} минут</b>.\nОтключить: <code>/mute_sticker off</code>.`,
      );
      return true;
    }

    if (parsed.cmd === 'setrules') {
      const val = parsed.args.trim();
      if (!val) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Укажите текст правил: <code>/setrules 1. Без спама...</code>\n• <code>/setrules reset</code> — вернуть стандартные\n• <code>/setrules clear</code> — отключить правила`,
        );
        return true;
      }
      const low = val.toLowerCase();
      if (low === 'reset' || low === 'default' || low === 'сброс') {
        settings.rules = '';
        settings.rulesDisabled = false;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} Восстановлены стандартные правила беседы. Посмотреть: /rules`,
        );
        return true;
      }
      if (low === 'clear' || low === 'off') {
        settings.rules = '';
        settings.rulesDisabled = true;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} Правила беседы очищены.`,
        );
        return true;
      }
      settings.rules = val.slice(0, 3000);
      settings.rulesDisabled = false;
      await saveGroupSettings(kv, chatId, settings);
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('check', '✅')} Правила беседы обновлены. Посмотреть: /rules`,
      );
      return true;
    }

    if (parsed.cmd === 'welcome') {
      const arg = parsed.args.trim().toLowerCase();
      if (arg === 'on' || arg === 'вкл') {
        settings.welcomeEnabled = true;
        settings.welcomeExplicit = true;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} Автоприветствие новичков <b>включено</b>. Проверить: <code>приветствие тест</code>.`,
        );
        return true;
      }
      if (arg === 'off' || arg === 'выкл') {
        settings.welcomeEnabled = false;
        settings.welcomeExplicit = true;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} Автоприветствие новичков <b>выключено</b>.`,
        );
        return true;
      }
      const preview = settings.welcomeText
        ? escapeHtml(settings.welcomeText)
        : '<i>Стандартное приветствие с кнопкой «Правила беседы»</i>';
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        [
          `${tgEmoji('sparkle', '✨')} <b>Автоприветствие:</b> ${settings.welcomeEnabled ? '✅ Вкл' : '⚪ Выкл'}`,
          `Текст: ${preview}`,
          '',
          '• <code>приветствие тест</code> — предпросмотр карточки',
          '• <code>приветствие вкл</code> / <code>приветствие выкл</code>',
          '• <code>задать приветствие Привет, {name}!</code> (или <code>/setwelcome clear</code>)',
        ].join('\n'),
      );
      return true;
    }

    if (parsed.cmd === 'testwelcome') {
      const card = buildWelcomeCard(message.from, message.chat.title, settings);
      await sendRichMessage(env.BOT_TOKEN, chatId, card.rich_message);
      return true;
    }

    if (parsed.cmd === 'aitoggle') {
      const mode = parsed.args.trim().toLowerCase();
      if (mode === 'off') {
        settings.aiEnabled = false;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} ИИ-помощник в этой беседе <b>выключен</b>. Включить обратно: <code>ии вкл</code> или <code>/aion</code>.`,
        );
        return true;
      }
      if (mode === 'on') {
        settings.aiEnabled = true;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} ИИ-помощник в этой беседе <b>включён</b>.`,
        );
        return true;
      }
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('sparkle', '✨')} ИИ-помощник в этой беседе: <b>${settings.aiEnabled !== false ? '✅ Вкл' : '⚪ Выкл'}</b>.\nПереключить: <code>ии выкл</code> / <code>ии вкл</code>.`,
      );
      return true;
    }

    if (parsed.cmd === 'aimodtoggle') {
      const mode = parsed.args.trim().toLowerCase();
      if (mode === 'off' || mode === 'выкл') {
        settings.aiModEnabled = false;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} ИИ-модератор в этой беседе <b>выключен</b>. Включить обратно: <code>ии мод вкл</code> или <code>/aimod on</code>.`,
        );
        return true;
      }
      if (mode === 'on' || mode === 'вкл') {
        settings.aiModEnabled = true;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} ИИ-модератор в этой беседе <b>включён</b> (авто-модерация, временный мут до 10 мин, вызов @itschur при подозрительном).`,
        );
        return true;
      }
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('shield', '🛡️')} ИИ-модератор в этой беседе: <b>${settings.aiModEnabled !== false ? '✅ Вкл' : '⚪ Выкл'}</b>.\nПереключить: <code>ии мод выкл</code> / <code>ии мод вкл</code>.`,
      );
      return true;
    }

    if (parsed.cmd === 'setwelcome') {
      const val = parsed.args.trim();
      if (!val) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Укажите текст приветствия (можно использовать <code>{name}</code> и <code>{chat}</code>), либо <code>/setwelcome clear</code>.`,
        );
        return true;
      }
      settings.welcomeText = val.toLowerCase() === 'clear' ? '' : val.slice(0, 1000);
      if (settings.welcomeText) {
        settings.welcomeEnabled = true;
        settings.welcomeExplicit = true;
      }
      await saveGroupSettings(kv, chatId, settings);
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        settings.welcomeText
          ? `${tgEmoji('check', '✅')} Приветствие обновлено и включено. Проверить: <code>приветствие тест</code>.`
          : `${tgEmoji('check', '✅')} Текст приветствия сброшен к стандартному.`,
      );
      return true;
    }

    if (parsed.cmd === 'stopwords') {
      const parts = parsed.args.trim().split(/\s+/);
      const sub = (parts[0] || 'list').toLowerCase();
      const word = parts.slice(1).join(' ').trim().toLowerCase();

      if (sub === 'add' || sub === 'добавить' || sub === '+') {
        if (!word || word.length < 2) {
          await sendMessage(
            env.BOT_TOKEN,
            chatId,
            `${tgEmoji('alert', '⚠️')} Укажите слово (от 2 символов): <code>/stopwords add спам</code>`,
          );
          return true;
        }
        const set = new Set(settings.stopWords);
        set.add(word);
        settings.stopWords = [...set].slice(0, 100);
        settings.stopWordsEnabled = true;
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} Стоп-слово <code>${escapeHtml(word)}</code> добавлено (фильтр включён, всего: ${settings.stopWords.length}).`,
        );
        return true;
      }

      if (sub === 'del' || sub === 'remove' || sub === 'удалить' || sub === '-') {
        if (!word) {
          await sendMessage(
            env.BOT_TOKEN,
            chatId,
            `${tgEmoji('alert', '⚠️')} Укажите слово: <code>/stopwords del спам</code>`,
          );
          return true;
        }
        const before = settings.stopWords.length;
        settings.stopWords = settings.stopWords.filter((w) => w !== word);
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          settings.stopWords.length < before
            ? `${tgEmoji('check', '✅')} Стоп-слово <code>${escapeHtml(word)}</code> удалено.`
            : `${tgEmoji('alert', '⚠️')} Слова <code>${escapeHtml(word)}</code> нет в списке.`,
        );
        return true;
      }

      if (sub === 'clear' || sub === 'очистить') {
        settings.stopWords = [];
        await saveGroupSettings(kv, chatId, settings);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} Список стоп-слов очищен.`,
        );
        return true;
      }

      const listText =
        settings.stopWords.length > 0
          ? settings.stopWords.map((w) => `<code>${escapeHtml(w)}</code>`).join(', ')
          : 'пусто';
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('shield', '🛡️')} <b>Стоп-слова</b> (${settings.stopWordsEnabled ? 'вкл' : 'выкл'}): ${listText}`,
      );
      return true;
    }

    if (parsed.cmd === 'del') {
      const targetMsgId = message.reply_to_message?.message_id;
      if (!targetMsgId) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Ответьте командой <code>/del</code> или <code>удалить</code> на сообщение, которое нужно удалить.`,
        );
        return true;
      }
      try {
        await deleteMessage(env.BOT_TOKEN, chatId, targetMsgId);
      } catch (err) {
        const why = await explainModApiError(env, message.chat, 'del', err, botInfo);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Не удалось удалить сообщение: ${why}`,
        );
        return true;
      }
      await deleteMessage(env.BOT_TOKEN, chatId, message.message_id).catch(() => {});
      return true;
    }

    if (parsed.cmd === 'pin') {
      const targetMsgId = message.reply_to_message?.message_id;
      if (!targetMsgId) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Ответьте командой <code>/pin</code> или <code>закреп</code> на сообщение, которое нужно закрепить.`,
        );
        return true;
      }
      const silent = /^(silent|quiet|тихо)$/i.test(parsed.args.trim());
      try {
        await pinChatMessage(env.BOT_TOKEN, chatId, targetMsgId, {
          disable_notification: silent,
        });
        await sendMessage(env.BOT_TOKEN, chatId, `${tgEmoji('check', '✅')} Сообщение закреплено.`);
      } catch (err) {
        const why = await explainModApiError(env, message.chat, 'pin', err, botInfo);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Не удалось закрепить сообщение: ${why}`,
        );
      }
      return true;
    }

    if (parsed.cmd === 'unpin') {
      const targetMsgId = message.reply_to_message?.message_id || null;
      try {
        await unpinChatMessage(env.BOT_TOKEN, chatId, targetMsgId);
        await sendMessage(env.BOT_TOKEN, chatId, `${tgEmoji('check', '✅')} Сообщение откреплено.`);
      } catch (err) {
        const why = await explainModApiError(env, message.chat, 'pin', err, botInfo);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Не удалось открепить сообщение: ${why}`,
        );
      }
      return true;
    }

    // Команды, требующие целевого участника
    const resolved = await resolveTarget(env, message, parsed.args);
    if (resolved.error) {
      await sendMessage(env.BOT_TOKEN, chatId, `${tgEmoji('alert', '⚠️')} ${resolved.error}`);
      return true;
    }
    const { target, restArgs } = resolved;

    if (
      parsed.cmd === 'setrank' ||
      parsed.cmd === 'promote' ||
      parsed.cmd === 'demote' ||
      parsed.cmd === 'delrank'
    ) {
      if (!target) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Укажите участника: ответьте на его сообщение или передайте <code>@username</code> / ID (например: <code>ранг 1</code>, <code>повысить</code>, <code>снять ранг</code>).`,
        );
        return true;
      }
      if (target.isBot || (botInfo?.id && String(target.id) === String(botInfo.id))) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Нельзя выдавать ранг боту.`,
        );
        return true;
      }
      if (String(target.id) === String(message.from.id)) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Нельзя изменять собственный ранг.`,
        );
        return true;
      }

      const targetRank = await getEffectiveRank(env, chatId, target.id);
      if (targetRank >= actorRank) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('lock', '🔒')} Нельзя изменить ранг участника с рангом <b>${GROUP_RANKS[targetRank]?.label || targetRank}</b> (равен или выше вашего).`,
        );
        return true;
      }

      const maxAssignable = Math.min(3, actorRank - 1);
      let nextLevel = null;

      if (parsed.cmd === 'delrank') {
        nextLevel = 0;
      } else if (parsed.cmd === 'demote') {
        const explicit = parseRankLevel(restArgs.split(/\s+/)[0]);
        nextLevel = explicit !== null ? explicit : Math.max(0, targetRank - 1);
      } else if (parsed.presetRank !== null && parsed.presetRank !== undefined) {
        nextLevel = parsed.presetRank;
      } else if (parsed.cmd === 'promote') {
        const explicit = parseRankLevel(restArgs.split(/\s+/)[0]);
        nextLevel = explicit !== null ? explicit : Math.min(3, targetRank + 1);
      } else {
        const firstTok = restArgs.split(/\s+/)[0] || '';
        nextLevel = parseRankLevel(firstTok);
        if (nextLevel === null) {
          await sendMessage(
            env.BOT_TOKEN,
            chatId,
            `${tgEmoji('alert', '⚠️')} Укажите ранг от <b>1</b> до <b>3</b> (или <code>помощник</code> / <code>модератор</code> / <code>админ</code> / <code>0</code> для снятия).\nПример: <code>ранг 1</code>, <code>ранг 2 @user</code>, <code>повысить</code>.`,
          );
          return true;
        }
      }

      if (nextLevel > maxAssignable) {
        const maxLabel = GROUP_RANKS[maxAssignable]?.label || `ранг ${maxAssignable}`;
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('lock', '🔒')} Ваш ранг (<b>${GROUP_RANKS[actorRank]?.label}</b>) позволяет выдавать максимум <b>${maxLabel}</b>.`,
        );
        return true;
      }

      const ranksMap = await getGroupRanks(kv, chatId);
      if (nextLevel <= 0) {
        delete ranksMap[String(target.id)];
        await saveGroupRanks(kv, chatId, ranksMap);
        await appendAuditLog(kv, {
          actorId: message.from.id,
          actorName,
          action: 'group_delrank',
          target: `${target.id} (chat ${chatId})`,
        });
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} С ${formatUserMention(target)} снят ранг модератора.`,
        );
      } else {
        ranksMap[String(target.id)] = {
          id: String(target.id),
          name: target.firstName || target.username || `ID ${target.id}`,
          username: target.username || null,
          rank: nextLevel,
          by: String(message.from.id),
          at: Date.now(),
        };
        await saveGroupRanks(kv, chatId, ranksMap);
        await appendAuditLog(kv, {
          actorId: message.from.id,
          actorName,
          action: 'group_setrank',
          target: `${target.id} (chat ${chatId})`,
          details: GROUP_RANKS[nextLevel]?.label || String(nextLevel),
        });
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} ${formatUserMention(target)} назначен(а) на ранг <b>${GROUP_RANKS[nextLevel]?.label}</b>.`,
        );
      }
      return true;
    }

    if (parsed.cmd === 'unban') {
      if (!target) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Укажите участника (ответом на сообщение, ID или @username).`,
        );
        return true;
      }
      try {
        await unbanChatMember(env.BOT_TOKEN, chatId, target.id, { only_if_banned: true });
        await removeBanEntry(env, chatId, target.id).catch(() => {});
        await appendAuditLog(kv, {
          actorId: message.from.id,
          actorName,
          action: 'group_unban',
          target: `${target.id} (chat ${chatId})`,
        });
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} ${formatUserMention(target)} разбанен(а) в беседе.`,
        );
      } catch (err) {
        const why = await explainModApiError(env, message.chat, 'ban', err, botInfo);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Не удалось разбанить: ${why}`,
        );
      }
      return true;
    }

    if (parsed.cmd === 'unmute') {
      if (!target) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Укажите участника (ответом на сообщение, ID или @username).`,
        );
        return true;
      }
      try {
        await applyUnmute(env, chatId, target.id);
        await appendAuditLog(kv, {
          actorId: message.from.id,
          actorName,
          action: 'group_unmute',
          target: `${target.id} (chat ${chatId})`,
        });
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} С ${formatUserMention(target)} сняты ограничения.`,
        );
      } catch (err) {
        const why = await explainModApiError(env, message.chat, 'unmute', err, botInfo);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Не удалось снять мут: ${why}`,
        );
      }
      return true;
    }

    if (parsed.cmd === 'unwarn' || parsed.cmd === 'resetwarns') {
      if (!target) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Укажите участника (ответом на сообщение, ID или @username).`,
        );
        return true;
      }
      const warns = await getUserWarns(kv, chatId, target.id);
      if (warns.length === 0) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('check', '✅')} У ${formatUserMention(target)} нет активных предупреждений.`,
        );
        return true;
      }
      const clearAll = parsed.cmd === 'resetwarns' || /^(all|все|всё)$/i.test(restArgs.trim());
      const nextWarns = clearAll ? [] : warns.slice(0, -1);
      await saveUserWarns(kv, chatId, target.id, nextWarns);
      await updateWarnIndex(kv, chatId, target, nextWarns.length).catch(() => {});
      await appendAuditLog(kv, {
        actorId: message.from.id,
        actorName,
        action: 'group_unwarn',
        target: `${target.id} (chat ${chatId})`,
        details: clearAll ? 'all' : `осталось ${nextWarns.length}`,
      });
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        clearAll
          ? `${tgEmoji('check', '✅')} Все предупреждения ${formatUserMention(target)} сняты.`
          : `${tgEmoji('check', '✅')} Снято 1 предупреждение с ${formatUserMention(target)} (осталось <b>${nextWarns.length}/${settings.warnLimit}</b>).`,
      );
      return true;
    }

    // Проверка, что цель не админ, не бот, не выше/равна по рангу и не сам отправитель
    const modError = await checkCanModerateTarget(
      env,
      chatId,
      message.from.id,
      actorRank,
      target,
      botInfo,
    );
    if (modError) {
      await sendMessage(env.BOT_TOKEN, chatId, `${tgEmoji('alert', '⚠️')} ${modError}`);
      return true;
    }

    if (parsed.cmd === 'ban') {
      const { durationSec, reason } = parsed.forcePermanent
        ? { durationSec: 0, reason: restArgs.trim() }
        : extractDurationAndReason(restArgs, 0);
      const untilDate = untilDateFromDuration(durationSec);
      try {
        await banChatMember(
          env.BOT_TOKEN,
          chatId,
          target.id,
          untilDate ? { until_date: untilDate } : {},
        );
        await recordBanEntry(env, chatId, target.id, durationSec, {
          target,
          actor: message.from,
          reason,
        }).catch(() => {});
        await appendAuditLog(kv, {
          actorId: message.from.id,
          actorName,
          action: 'group_ban',
          target: `${target.id} (chat ${chatId})`,
          details: `${formatDurationRu(durationSec)}${reason ? ` · ${reason}` : ''}`,
        }).catch(() => {});
        const durLabel = formatDurationRu(durationSec);
        const reasonPart = reason ? `\nПричина: <i>${escapeHtml(reason)}</i>` : '';
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('shield', '🛡️')} ${formatUserMention(target)} забанен(а) (<b>${durLabel}</b>).${reasonPart}`,
        );
      } catch (err) {
        const why = await explainModApiError(env, message.chat, 'ban', err, botInfo);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Не удалось забанить: ${why}`,
        );
      }
      return true;
    }

    if (parsed.cmd === 'mute') {
      const { durationSec, reason } = extractDurationAndReason(restArgs, 3600);
      try {
        await applyMute(env, chatId, target.id, durationSec, {
          target,
          actor: message.from,
          reason,
        });
        await appendAuditLog(kv, {
          actorId: message.from.id,
          actorName,
          action: 'group_mute',
          target: `${target.id} (chat ${chatId})`,
          details: `${formatDurationRu(durationSec)}${reason ? ` · ${reason}` : ''}`,
        }).catch(() => {});
        const durLabel = formatDurationRu(durationSec);
        const reasonPart = reason ? `\nПричина: <i>${escapeHtml(reason)}</i>` : '';
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('shield', '🛡️')} ${formatUserMention(target)} замьючен(а) на <b>${durLabel}</b>.${reasonPart}`,
        );
      } catch (err) {
        const why = await explainModApiError(env, message.chat, 'mute', err, botInfo);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Не удалось выдать мут: ${why}`,
        );
      }
      return true;
    }

    if (parsed.cmd === 'kick') {
      const reason = restArgs.trim();
      try {
        await banChatMember(env.BOT_TOKEN, chatId, target.id);
        await unbanChatMember(env.BOT_TOKEN, chatId, target.id, { only_if_banned: true }).catch(
          () => {},
        );
        await appendAuditLog(kv, {
          actorId: message.from.id,
          actorName,
          action: 'group_kick',
          target: `${target.id} (chat ${chatId})`,
          details: reason,
        }).catch(() => {});
        const reasonPart = reason ? `\nПричина: <i>${escapeHtml(reason)}</i>` : '';
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('shield', '🛡️')} ${formatUserMention(target)} исключён(а) из беседы.${reasonPart}`,
        );
      } catch (err) {
        const why = await explainModApiError(env, message.chat, 'kick', err, botInfo);
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} Не удалось кикнуть: ${why}`,
        );
      }
      return true;
    }

    if (parsed.cmd === 'warn') {
      const reason = restArgs.trim() || 'Нарушение правил';
      const warns = await getUserWarns(kv, chatId, target.id);
      const warnedAt = Date.now();
      warns.push({
        at: warnedAt,
        by: String(message.from.id),
        reason: reason.slice(0, 200),
      });
      const limit = Math.max(2, Number(settings.warnLimit) || 3);

      if (warns.length >= limit) {
        await saveUserWarns(kv, chatId, target.id, []);
        await updateWarnIndex(kv, chatId, target, 0, warnedAt).catch(() => {});
        const outcome = await applyWarnAutoPunishment(env, message.chat, target, settings, botInfo);
        await appendAuditLog(kv, {
          actorId: message.from.id,
          actorName,
          action: 'group_warn_limit',
          target: `${target.id} (chat ${chatId})`,
          details: `${warns.length}/${limit} · ${reason} -> ${outcome}`,
        });
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} ${formatUserMention(target)} получил(а) предупреждение <b>${warns.length}/${limit}</b>.\nПричина: <i>${escapeHtml(reason)}</i>\nАвто-мера: <b>${outcome}</b>.`,
        );
      } else {
        await saveUserWarns(kv, chatId, target.id, warns);
        await updateWarnIndex(kv, chatId, target, warns.length, warnedAt).catch(() => {});
        await appendAuditLog(kv, {
          actorId: message.from.id,
          actorName,
          action: 'group_warn',
          target: `${target.id} (chat ${chatId})`,
          details: `${warns.length}/${limit} · ${reason}`,
        });
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('alert', '⚠️')} ${formatUserMention(target)} получил(а) предупреждение (<b>${warns.length}/${limit}</b>).\nПричина: <i>${escapeHtml(reason)}</i>`,
        );
      }
      return true;
    }
  }

  // 5. Автомодерация обычных сообщений, фан-команды, активный ИИ и пассивный ИИ-модератор
  const blocked = await runAutomodChecks(env, message, settings, { checkFlood: true });
  if (!blocked) {
    let handled = false;
    if (settings.funEnabled) {
      handled = await handleGroupFunMessage(env, message, settings);
    }
    if (!handled && settings.aiEnabled !== false) {
      const modOps = buildAiModOps(env, message.chat, settings, botInfo);
      handled = await handleGroupAiMessage(env, message, settings, botInfo, modOps);
      if (!handled && settings.aiModEnabled !== false) {
        await handleGroupAiModeration(env, message, settings, botInfo, modOps);
      }
    }
  }
  return true;
}

/**
 * Проверка отредактированных сообщений в группах (защита от обхода фильтров редактированием).
 */
export async function handleGroupEditedMessage(env, message) {
  if (!message || !isGroupChat(message.chat)) return false;
  if (!(await ensureAllowedGroupOrLeave(env, message.chat))) return false;
  const settings = await getGroupSettings(env.BOT_KV, message.chat.id);
  const blocked = await runAutomodChecks(env, message, settings, { checkFlood: false });
  if (!blocked && settings.aiEnabled !== false && settings.aiModEnabled !== false) {
    const botInfo = await getBotInfo(env);
    const modOps = buildAiModOps(env, message.chat, settings, botInfo);
    await handleGroupAiModeration(env, message, settings, botInfo, modOps);
  }
  return true;
}

/**
 * Обработчик inline-кнопок модерации бесед (префикс `gmod:`).
 */
export async function handleGroupModCallback(env, query) {
  const data = query.data || '';
  if (!data.startsWith('gmod:')) return false;

  const msg = query.message;
  const from = query.from;
  if (!msg || !from) {
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return true;
  }

  if (isGroupChat(msg.chat) && !(await ensureAllowedGroupOrLeave(env, msg.chat))) {
    await answerCallbackQuery(env.BOT_TOKEN, query.id).catch(() => {});
    return true;
  }

  const chatId = msg.chat.id;
  const msgId = msg.message_id;
  const kv = env.BOT_KV;

  // Кнопка «Правила беседы» под карточкой приветствия (доступна любому участнику)
  if (data === 'gmod:rules') {
    const settings = await getGroupSettings(kv, chatId);
    const activeRules = getEffectiveRules(settings);
    const rulesBlocks = [
      richTitle('docs', '📜', `Правила · ${msg.chat.title || 'Беседа'}`),
      {
        type: 'paragraph',
        text: activeRules || 'Правила беседы сейчас отключены.',
      },
    ];
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, { blocks: rulesBlocks }).catch(() => {});
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Правила беседы открыты' });
    return true;
  }

  // Капча нового участника
  if (data.startsWith('gmod:captcha:')) {
    const targetUserId = data.slice('gmod:captcha:'.length);
    if (String(from.id) !== String(targetUserId)) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Эта кнопка предназначена только для нового участника.',
        show_alert: true,
      });
      return true;
    }
    await applyUnmute(env, chatId, from.id).catch(() => {});
    await deleteMessage(env.BOT_TOKEN, chatId, msgId).catch(() => {});
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: 'Проверка пройдена! Добро пожаловать.',
    });
    const settings = await getGroupSettings(kv, chatId);
    if (settings.welcomeEnabled) {
      const card = buildWelcomeCard(from, msg.chat.title, settings);
      await sendRichMessage(env.BOT_TOKEN, chatId, card.rich_message).catch(() => {});
    }
    return true;
  }

  // Кнопки gmod:* проверяют ранг (настройки — ранг 3, жалобы del/mute — ранг 1, ban — ранг 2)
  const actorRank = await getEffectiveRank(env, chatId, from.id);
  const isReportCallback = data.startsWith('gmod:rep:');
  const isViewCallback = data.startsWith('gmod:help:') || data.startsWith('gmod:list:');
  const requiredRank = isViewCallback
    ? 1
    : !isReportCallback
      ? 3
      : data.startsWith('gmod:rep:ban:')
        ? 2
        : 1;

  if (actorRank < requiredRank) {
    const needLabel = GROUP_RANKS[requiredRank]?.label || `ранг ${requiredRank}`;
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: `Недостаточно прав: нужен ранг ${needLabel}.`,
      show_alert: true,
    });
    return true;
  }

  if (data === 'gmod:close') {
    await deleteMessage(env.BOT_TOKEN, chatId, msgId).catch(() => {});
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return true;
  }

  if (data.startsWith('gmod:help:')) {
    const category = data.slice('gmod:help:'.length) || 'home';
    const view = renderGroupModHelpView(category);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message).catch(() => {});
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Команды обновлены' });
    return true;
  }

  if (data.startsWith('gmod:list:')) {
    const category = data.slice('gmod:list:'.length) || 'home';
    const settings = await getGroupSettings(kv, chatId);
    const view = await loadSanctionsView(kv, chatId, msg.chat.title, settings, category);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message).catch(() => {});
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Списки обновлены' });
    return true;
  }

  if (data.startsWith('gmod:toggle:')) {
    const key = data.slice('gmod:toggle:'.length);
    if (!TOGGLEABLE_SETTINGS.has(key)) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id);
      return true;
    }
    const settings = await getGroupSettings(kv, chatId);
    settings[key] = !settings[key];
    if (key === 'welcomeEnabled') {
      settings.welcomeExplicit = true;
    }
    await saveGroupSettings(kv, chatId, settings);
    const view = renderGroupModSettings(msg.chat.title, settings);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: settings[key] ? 'Включено' : 'Выключено',
    });
    return true;
  }

  if (data === 'gmod:warnlimit') {
    const settings = await getGroupSettings(kv, chatId);
    const cycle = [2, 3, 4, 5];
    const idx = cycle.indexOf(Number(settings.warnLimit));
    settings.warnLimit = cycle[(idx + 1) % cycle.length];
    await saveGroupSettings(kv, chatId, settings);
    const view = renderGroupModSettings(msg.chat.title, settings);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: `Лимит варнов: ${settings.warnLimit}`,
    });
    return true;
  }

  if (data === 'gmod:warnaction') {
    const settings = await getGroupSettings(kv, chatId);
    const cycle = ['mute', 'kick', 'ban'];
    const idx = cycle.indexOf(settings.warnAction);
    settings.warnAction = cycle[(idx + 1) % cycle.length];
    await saveGroupSettings(kv, chatId, settings);
    const view = renderGroupModSettings(msg.chat.title, settings);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: `Мера: ${WARN_ACTION_LABELS[settings.warnAction]}`,
    });
    return true;
  }

  // Обработка кнопок карточки жалобы (/report)
  if (data.startsWith('gmod:rep:')) {
    const parts = data.split(':');
    const action = parts[2];
    const actorLabel = formatUserPlain(from);

    if (action === 'dismiss') {
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
        blocks: [
          richTitle('check', '✅', 'Жалоба отклонена'),
          { type: 'paragraph', text: `Модератор: ${actorLabel}` },
        ],
      });
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Жалоба отклонена' });
      return true;
    }

    const reportedMsgId = Number(parts[3]) || 0;
    const targetId = parts[4] || '';

    if (action === 'del') {
      if (reportedMsgId) {
        await deleteMessage(env.BOT_TOKEN, chatId, reportedMsgId).catch(() => {});
      }
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
        blocks: [
          richTitle('check', '✅', 'Жалоба обработана: сообщение удалено'),
          { type: 'paragraph', text: `Модератор: ${actorLabel}` },
        ],
      });
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Сообщение удалено' });
      return true;
    }

    if ((action === 'mute' || action === 'ban') && targetId) {
      const targetRank = await getEffectiveRank(env, chatId, targetId);
      if (targetRank >= actorRank && targetRank > 0) {
        await answerCallbackQuery(env.BOT_TOKEN, query.id, {
          text: 'Нельзя применить санкцию к участнику с таким же или более высоким рангом.',
          show_alert: true,
        });
        return true;
      }
      if (await isTelegramAdmin(env, chatId, targetId)) {
        await answerCallbackQuery(env.BOT_TOKEN, query.id, {
          text: 'Нельзя применить санкцию к администратору беседы.',
          show_alert: true,
        });
        return true;
      }
      if (reportedMsgId) {
        await deleteMessage(env.BOT_TOKEN, chatId, reportedMsgId).catch(() => {});
      }
      if (action === 'mute') {
        await applyMute(env, chatId, targetId, 3600, {
          actor: from,
          reason: 'жалоба',
        }).catch(() => {});
      } else {
        await banChatMember(env.BOT_TOKEN, chatId, targetId)
          .then(() =>
            recordBanEntry(env, chatId, targetId, 0, {
              actor: from,
              reason: 'жалоба',
            }).catch(() => {}),
          )
          .catch(() => {});
      }
      await appendAuditLog(kv, {
        actorId: from.id,
        actorName: actorLabel,
        action: action === 'mute' ? 'group_report_mute' : 'group_report_ban',
        target: `${targetId} (chat ${chatId})`,
      });
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
        blocks: [
          richTitle(
            'shield',
            '🛡️',
            action === 'mute'
              ? 'Жалоба обработана: мут 1 ч. и удаление'
              : 'Жалоба обработана: бан и удаление',
          ),
          { type: 'paragraph', text: `Нарушитель: ID ${targetId} · Модератор: ${actorLabel}` },
        ],
      });
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: action === 'mute' ? 'Мут выдан' : 'Пользователь забанен',
      });
      return true;
    }
  }

  await answerCallbackQuery(env.BOT_TOKEN, query.id);
  return true;
}
