import { UI_EMOJI, tgEmoji } from './emojis.js';
import { createPromo } from './promo.js';
import { appendAuditLog, parseEnvIdList } from './staff.js';
import { findUserIdByTikTokHandle, getUser, listAllKeys } from './storage.js';
import {
  editMessageCaption,
  editMessageReplyMarkup,
  editMessageText,
  getChat,
  getChatMember,
  getMe,
  pinChatMessage,
  sendMessage,
  sendPhoto,
  sendRichMessage,
} from './telegram.js';
import {
  escapeHtml,
  richButtonsRow,
  richEmoji,
  richTable,
  richTitle,
  stripButtonEmojis,
} from './views.js';

export const CONTEST_STATUS_LABELS = {
  draft: '📝 Черновик',
  active: '🟢 Идёт приём заявок',
  finished: '🏁 Завершён',
  cancelled: '⛔ Отменён',
};

export const CONTEST_PRIZE_KINDS = {
  custom_badge: {
    key: 'custom_badge',
    label: '🎨 Кастомный значок (своя картинка)',
    defaultText: '🎨 Кастомный значок TikTok Octo (0 ⭐)',
  },
  standard_badge: {
    key: 'standard_badge',
    label: '⭐ Обычный значок (из каталога)',
    defaultText: '⭐ Значок TikTok Octo (0 ⭐)',
  },
  custom_text: {
    key: 'custom_text',
    label: '🎁 Свой приз (без промокода)',
    defaultText: '🎁 Специальный приз от команды TikTok Octo',
  },
};

const MSK_OFFSET_MS = 3 * 3600 * 1000;
const CONTEST_CHANNELS_KEY = 'meta:contest_channels';
const BOT_USERNAME_CACHE_KEY = 'meta:bot_username';

function randomInt(max) {
  if (max <= 1) return 0;
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % max;
}

function generateWinPromoCode(contestId) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += alphabet[randomInt(alphabet.length)];
  }
  return `WIN${contestId}_${suffix}`;
}

export function formatContestDateMsk(ts) {
  if (!ts) return 'Вручную (без таймера)';
  const d = new Date(Number(ts) + MSK_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} МСК`;
}

export function parseContestDurationOrDate(raw) {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, reason: 'Пустое значение.' };

  if (/^(0|нет|без|вручную|manual|off|none)$/i.test(text)) {
    return { ok: true, endsAt: null };
  }

  if (/^\d{1,3}$/.test(text)) {
    const days = Number.parseInt(text, 10);
    if (days < 1 || days > 365) {
      return { ok: false, reason: 'Длительность должна быть от 1 до 365 дней.' };
    }
    return { ok: true, endsAt: Date.now() + days * 24 * 3600 * 1000 };
  }

  const relMatch = text.match(
    /^\+?(\d{1,4})\s*(м|мин|минут[ауы]?|m|min|ч|час(?:а|ов)?|h|hr|д|дн(?:я|ей)?|d|н|нед(?:ел[юяи])?|w)$/i,
  );
  if (relMatch) {
    const amount = Number.parseInt(relMatch[1], 10);
    const unit = relMatch[2].toLowerCase();
    let multMs = 0;
    if (/^(м|мин|минут|m|min)/.test(unit)) multMs = 60 * 1000;
    else if (/^(ч|час|h|hr)/.test(unit)) multMs = 3600 * 1000;
    else if (/^(д|дн|d)/.test(unit)) multMs = 24 * 3600 * 1000;
    else if (/^(н|нед|w)/.test(unit)) multMs = 7 * 24 * 3600 * 1000;
    if (amount <= 0 || multMs <= 0 || amount * multMs > 365 * 24 * 3600 * 1000) {
      return { ok: false, reason: 'Длительность должна быть от 1 минуты до 365 дней.' };
    }
    return { ok: true, endsAt: Date.now() + amount * multMs };
  }

  const absMatch = text.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?:\s+(\d{1,2}):(\d{2}))?$/);
  if (absMatch) {
    const day = Number.parseInt(absMatch[1], 10);
    const month = Number.parseInt(absMatch[2], 10);
    const nowMsk = new Date(Date.now() + MSK_OFFSET_MS);
    const year = absMatch[3] ? Number.parseInt(absMatch[3], 10) : nowMsk.getUTCFullYear();
    const hour = absMatch[4] !== undefined ? Number.parseInt(absMatch[4], 10) : 20;
    const min = absMatch[5] !== undefined ? Number.parseInt(absMatch[5], 10) : 0;

    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || min > 59) {
      return { ok: false, reason: 'Некорректная дата или время.' };
    }

    const utcTs = Date.UTC(year, month - 1, day, hour, min, 0) - MSK_OFFSET_MS;
    const check = new Date(utcTs + MSK_OFFSET_MS);
    if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
      return { ok: false, reason: 'Такого дня в календаре нет.' };
    }
    if (utcTs <= Date.now()) {
      return { ok: false, reason: 'Укажите дату и время в будущем (по МСК).' };
    }
    return { ok: true, endsAt: utcTs };
  }

  return {
    ok: false,
    reason:
      'Неверный формат. Примеры: <code>2ч</code>, <code>3д</code>, <code>30м</code>, <code>25.12.2026 20:00</code> или <code>вручную</code>.',
  };
}

export async function resolveBotUsername(env) {
  const fromEnv = String(env?.BOT_USERNAME || '')
    .trim()
    .replace(/^@+/, '');
  if (fromEnv) return fromEnv;

  if (env?.BOT_KV) {
    const cached = await env.BOT_KV.get(BOT_USERNAME_CACHE_KEY);
    if (cached) return cached;
  }

  if (env?.BOT_TOKEN) {
    const me = await getMe(env.BOT_TOKEN).catch(() => null);
    const uname = String(me?.username || '')
      .trim()
      .replace(/^@+/, '');
    if (uname) {
      if (env?.BOT_KV) {
        await env.BOT_KV.put(BOT_USERNAME_CACHE_KEY, uname, { expirationTtl: 86400 }).catch(
          () => {},
        );
      }
      return uname;
    }
  }
  return '';
}

export async function listAuthorizedContestChannels(kv) {
  if (!kv) return [];
  const raw = await kv.get(CONTEST_CHANNELS_KEY, 'json');
  return Array.isArray(raw) ? raw : [];
}

export async function saveAuthorizedContestChannel(kv, channel, addedBy = null) {
  if (!kv || !channel?.id) return [];
  const list = await listAuthorizedContestChannels(kv);
  const idStr = String(channel.id);
  const entry = {
    id: idStr,
    username: channel.username ? String(channel.username).replace(/^@+/, '') : null,
    title: String(channel.title || (channel.username ? `@${channel.username}` : `Канал ${idStr}`)),
    addedBy: addedBy ? String(addedBy) : null,
    addedAt: Date.now(),
  };
  const next = [entry, ...list.filter((c) => String(c.id) !== idStr)].slice(0, 20);
  await kv.put(CONTEST_CHANNELS_KEY, JSON.stringify(next));
  return next;
}

export async function isAuthorizedContestChannel(kv, chat, env = {}) {
  if (!chat) return false;
  const chatId = chat.id !== undefined && chat.id !== null ? String(chat.id) : '';
  const username = String(chat.username || '')
    .replace(/^@+/, '')
    .toLowerCase();

  const envChannels = [
    ...parseEnvIdList(env.ALLOWED_CHANNELS),
    ...String(env.ALLOWED_CHANNELS || '')
      .split(/[\s,;]+/)
      .map((s) => s.trim().replace(/^@+/, '').toLowerCase())
      .filter(Boolean),
    ...String(env.ALLOWED_GROUP_CHATS || '')
      .split(/[\s,;]+/)
      .map((s) => s.trim().replace(/^@+/, '').toLowerCase())
      .filter(Boolean),
  ];
  if (envChannels.some((e) => (chatId && e === chatId) || (username && e === username))) {
    return true;
  }

  const saved = await listAuthorizedContestChannels(kv);
  return saved.some(
    (c) =>
      (chatId && String(c.id) === chatId) ||
      (username && c.username && String(c.username).toLowerCase() === username),
  );
}

export function normalizeChannelRef(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^-100\d{5,}$/.test(s)) return s;
  const linkMatch = s.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([a-z0-9_]{4,32})/i);
  if (linkMatch) return `@${linkMatch[1]}`;
  const unameMatch = s.match(/^@?([a-z0-9_]{4,32})$/i);
  if (unameMatch) return `@${unameMatch[1]}`;
  return null;
}

export async function resolveTelegramChannelInput(env, rawInput, forwardedChat = null) {
  let targetRef = null;
  if (forwardedChat?.id && forwardedChat.type === 'channel') {
    targetRef = String(forwardedChat.id);
  } else {
    targetRef = normalizeChannelRef(rawInput);
  }
  if (!targetRef) {
    return {
      ok: false,
      reason:
        'Укажите канал как @username, ссылку t.me/канал, ID (-100...) или перешлите пост из канала.',
    };
  }

  const chat = await getChat(env.BOT_TOKEN, targetRef).catch(() => null);
  if (chat && chat.type && chat.type !== 'channel') {
    return { ok: false, reason: 'Это не Telegram-канал. Выберите именно канал.' };
  }
  const resolvedId = chat?.id
    ? String(chat.id)
    : forwardedChat?.id
      ? String(forwardedChat.id)
      : null;
  if (!resolvedId) {
    return {
      ok: false,
      reason:
        'Не удалось найти канал. Убедитесь, что бот добавлен в канал администратором и @username указан верно.',
    };
  }

  return {
    ok: true,
    channel: {
      id: resolvedId,
      username: chat?.username || forwardedChat?.username || null,
      title: chat?.title || forwardedChat?.title || targetRef,
    },
  };
}

export async function nextContestId(kv) {
  const raw = await kv.get('meta:contest_seq');
  const next = (Number.parseInt(raw || '0', 10) || 0) + 1;
  await kv.put('meta:contest_seq', String(next));
  return next;
}

export async function createContestDraft(kv, createdBy = null) {
  const id = await nextContestId(kv);
  const now = Date.now();
  const contest = {
    id,
    status: 'draft',
    title: 'Конкурс на кастомный значок TikTok Octo',
    description:
      'Участвуйте в розыгрыше уникального кастомного значка для вашего профиля в клиенте TikTok Octo!',
    prizeKind: 'custom_badge',
    prizeText: CONTEST_PRIZE_KINDS.custom_badge.defaultText,
    autoIssuePromo: true,
    prizeBadgeDays: 0,
    winnersCount: 1,
    maxParticipants: null,
    channelId: null,
    channelUsername: null,
    channelTitle: null,
    postMessageId: null,
    resultsMessageId: null,
    photoFileId: null,
    buttonText: '🎉 Участвовать',
    requireTikTok: true,
    requireVerifiedTikTok: false,
    requireChannelSub: true,
    extraSubChannels: [],
    endsAt: null,
    pinPost: false,
    participantsCount: 0,
    winners: [],
    createdBy: createdBy ? String(createdBy) : null,
    createdAt: now,
    publishedAt: null,
    finishedAt: null,
    updatedAt: now,
  };
  await kv.put(`contest:${id}`, JSON.stringify(contest));
  return contest;
}

export async function getContest(kv, id) {
  if (!kv || !id) return null;
  const num = Number.parseInt(String(id), 10);
  if (!num) return null;
  return kv.get(`contest:${num}`, 'json');
}

export async function saveContest(kv, contest) {
  contest.updatedAt = Date.now();
  await kv.put(`contest:${contest.id}`, JSON.stringify(contest));
  return contest;
}

export async function listContests(kv) {
  if (!kv) return [];
  const keys = await listAllKeys(kv, 'contest:');
  const items = await Promise.all(keys.map((k) => kv.get(k, 'json')));
  return items.filter(Boolean).sort((a, b) => (b.id || 0) - (a.id || 0));
}

export async function deleteContest(kv, id) {
  const num = Number.parseInt(String(id), 10);
  if (!kv || !num) return false;
  const [partKeys, ttKeys] = await Promise.all([
    listAllKeys(kv, `contest_part:${num}:`),
    listAllKeys(kv, `contest_tt:${num}:`),
  ]);
  await Promise.all([
    kv.delete(`contest:${num}`),
    ...partKeys.map((k) => kv.delete(k)),
    ...ttKeys.map((k) => kv.delete(k)),
  ]);
  return true;
}

export async function getContestParticipant(kv, contestId, userId) {
  if (!kv || !contestId || !userId) return null;
  return kv.get(`contest_part:${contestId}:${userId}`, 'json');
}

export async function listContestParticipants(kv, contestId) {
  if (!kv || !contestId) return [];
  const keys = await listAllKeys(kv, `contest_part:${contestId}:`);
  const list = await Promise.all(keys.map((k) => kv.get(k, 'json')));
  return list.filter(Boolean).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
}

export async function findContestParticipant(kv, contestId, rawQuery) {
  const clean = String(rawQuery || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  if (!kv || !contestId || !clean) return null;
  const participants = await listContestParticipants(kv, contestId);
  return (
    participants.find(
      (p) =>
        String(p.userId) === clean ||
        (p.username && String(p.username).toLowerCase() === clean) ||
        (p.tiktokHandle && String(p.tiktokHandle).toLowerCase() === clean),
    ) || null
  );
}

export async function removeContestParticipant(env, contestId, targetUserId, actor = null) {
  const kv = env?.BOT_KV;
  const contest = await getContest(kv, contestId);
  if (!contest) return { ok: false, reason: 'Конкурс не найден.' };
  const participant = await getContestParticipant(kv, contest.id, targetUserId);
  if (!participant) return { ok: false, reason: 'Участник не найден в этом конкурсе.' };

  await kv.delete(`contest_part:${contest.id}:${participant.userId}`);
  if (participant.tiktokHandle) {
    const ttKey = `contest_tt:${contest.id}:${String(participant.tiktokHandle).toLowerCase()}`;
    const ownerId = await kv.get(ttKey);
    if (String(ownerId) === String(participant.userId)) {
      await kv.delete(ttKey);
    }
  }

  const participants = await listContestParticipants(kv, contest.id);
  contest.participantsCount = participants.length;
  await saveContest(kv, contest);

  if (contest.status === 'active') {
    await syncContestChannelPost(env, contest, { markupOnly: true }).catch(() => {});
  }

  if (actor) {
    await appendAuditLog(kv, {
      actorId: actor.userId,
      actorName: actor.username ? `@${actor.username}` : actor.firstName || actor.userId,
      action: `Убрал участника из конкурса #${contest.id}`,
      target: participant.tiktokHandle
        ? `${participant.username ? `@${participant.username}` : participant.userId} (@${participant.tiktokHandle})`
        : participant.username
          ? `@${participant.username}`
          : String(participant.userId),
    });
  }

  return { ok: true, contest, removed: participant, participants };
}

export function buildChannelPostUrl(contest) {
  if (!contest?.postMessageId || !contest?.channelId) return null;
  if (contest.channelUsername) {
    return `https://t.me/${String(contest.channelUsername).replace(/^@+/, '')}/${contest.postMessageId}`;
  }
  const idStr = String(contest.channelId);
  if (idStr.startsWith('-100')) {
    return `https://t.me/c/${idStr.slice(4)}/${contest.postMessageId}`;
  }
  return null;
}

export function formatParticipantMentionHtml(p) {
  if (!p) return 'Участник';
  const id = String(p.userId || '');
  const label = p.username
    ? `@${p.username}`
    : p.firstName
      ? p.firstName
      : id
        ? `ID ${id}`
        : 'Участник';
  if (!id) return escapeHtml(label);
  return `<a href="tg://user?id=${escapeHtml(id)}">${escapeHtml(label)}</a>`;
}

function formatChannelRefHtml(ch) {
  if (!ch) return 'канал';
  if (ch.username) {
    const clean = String(ch.username).replace(/^@+/, '');
    return `<a href="https://t.me/${escapeHtml(clean)}">@${escapeHtml(clean)}</a>`;
  }
  return `<b>${escapeHtml(ch.title || String(ch.id))}</b>`;
}

export function buildContestPostHtml(contest) {
  const maxLen = contest.photoFileId ? 1020 : 4000;
  const condLines = [];
  if (contest.requireTikTok) {
    condLines.push(
      contest.requireVerifiedTikTok
        ? '• Привязать и подтвердить TikTok-профиль (✓) в боте'
        : '• Привязать свой TikTok-профиль в боте',
    );
  }
  if (contest.requireChannelSub && contest.channelId) {
    condLines.push(
      `• Быть подписанным на ${formatChannelRefHtml({
        id: contest.channelId,
        username: contest.channelUsername,
        title: contest.channelTitle,
      })}`,
    );
  }
  for (const extra of contest.extraSubChannels || []) {
    condLines.push(`• Подписаться на ${formatChannelRefHtml(extra)}`);
  }
  if (condLines.length === 0) {
    condLines.push('• Нажать кнопку участия ниже');
  }

  const prizeBase = contest.prizeText || CONTEST_PRIZE_KINDS.custom_badge.defaultText;
  const prizeDurationNote =
    contest.prizeKind !== 'custom_text' && Number(contest.prizeBadgeDays) > 0
      ? ` (на ${contest.prizeBadgeDays} дн.)`
      : '';
  const maxPart = Number(contest.maxParticipants || 0);
  const curPart = Number(contest.participantsCount || 0);
  const footerLines = [
    `🎁 <b>Приз:</b> ${escapeHtml(`${prizeBase}${prizeDurationNote}`)}`,
    `🏆 <b>Победителей:</b> ${contest.winnersCount || 1}`,
    ...(maxPart > 0 ? [`👥 <b>Участников:</b> ${curPart} / ${maxPart}`] : []),
    '',
    '📋 <b>Условия участия:</b>',
    ...condLines,
    '',
    contest.endsAt
      ? `⏳ <b>Итоги:</b> ${escapeHtml(formatContestDateMsk(contest.endsAt))}`
      : '⏳ <b>Итоги:</b> по решению организатора',
  ];

  if (contest.status === 'finished') {
    footerLines.push('', '🏁 <b>Конкурс завершён!</b>');
    if (Array.isArray(contest.winners) && contest.winners.length > 0) {
      footerLines.push('<b>Победители:</b>');
      contest.winners.forEach((w, idx) => {
        const tt = w.tiktokHandle ? ` · TikTok <code>@${escapeHtml(w.tiktokHandle)}</code>` : '';
        footerLines.push(`${idx + 1}. ${formatParticipantMentionHtml(w)}${tt}`);
      });
    } else {
      footerLines.push('Подходящих участников не оказалось.');
    }
  } else if (contest.status === 'cancelled') {
    footerLines.push('', '⛔ <b>Конкурс отменён организатором.</b>');
  }

  const header = `${tgEmoji('star', '🎁')} <b>${escapeHtml(contest.title || 'Конкурс')}</b>`;
  const footer = footerLines.join('\n');
  const rawDesc = String(contest.description || '').trim();
  const budget = Math.max(0, maxLen - header.length - footer.length - 4);

  let desc = rawDesc;
  if (desc.length > budget) {
    desc = budget > 4 ? `${desc.slice(0, budget - 1).trimEnd()}…` : '';
  }

  const parts = [header];
  if (desc) parts.push('', escapeHtml(desc));
  parts.push('', footer);
  return parts.join('\n');
}

export function buildContestReplyMarkup(contest, botUsername = '') {
  if (contest.status !== 'active') {
    return { inline_keyboard: [] };
  }
  const rawBtnText = String(contest.buttonText || '').trim();
  const baseBtnText = !rawBtnText || rawBtnText === 'Участвовать' ? 'Участвовать' : rawBtnText;
  const joinLabel = stripButtonEmojis(baseBtnText) || 'Участвовать';
  const count = Number(contest.participantsCount || 0);
  const maxPart = Number(contest.maxParticipants || 0);
  const countLabel = maxPart > 0 ? `${count}/${maxPart}` : `${count}`;
  const rows = [
    [
      {
        text: `${joinLabel} (${countLabel})`,
        icon_custom_emoji_id: UI_EMOJI.sparkle,
        callback_data: `contest:join:${contest.id}`,
      },
    ],
  ];
  const cleanBot = String(botUsername || '')
    .trim()
    .replace(/^@+/, '');
  if (cleanBot && contest.requireTikTok) {
    rows.push([
      {
        text: 'Привязать TikTok',
        icon_custom_emoji_id: UI_EMOJI.link,
        url: `https://t.me/${cleanBot}?start=contest_${contest.id}`,
      },
    ]);
  }
  return { inline_keyboard: rows };
}

export async function syncContestChannelPost(env, contest, { markupOnly = false } = {}) {
  if (!contest?.channelId || !contest?.postMessageId || !env?.BOT_TOKEN) return false;
  const botUsername = await resolveBotUsername(env);
  const replyMarkup = buildContestReplyMarkup(contest, botUsername);

  if (markupOnly) {
    await editMessageReplyMarkup(
      env.BOT_TOKEN,
      contest.channelId,
      contest.postMessageId,
      replyMarkup,
    ).catch(() => {});
    return true;
  }

  const html = buildContestPostHtml(contest);
  if (contest.photoFileId) {
    await editMessageCaption(env.BOT_TOKEN, contest.channelId, contest.postMessageId, html, {
      reply_markup: replyMarkup,
    }).catch(() => {});
  } else {
    await editMessageText(env.BOT_TOKEN, contest.channelId, contest.postMessageId, html, {
      reply_markup: replyMarkup,
    }).catch(() => {});
  }
  return true;
}

export async function publishContestToChannel(env, contest, actor = null) {
  const kv = env.BOT_KV;
  if (!contest?.channelId) {
    return { ok: false, reason: 'Сначала выберите или привяжите канал публикации.' };
  }
  if (contest.status === 'active' && contest.postMessageId) {
    return { ok: false, reason: 'Конкурс уже опубликован в канале.' };
  }

  const chat = await getChat(env.BOT_TOKEN, contest.channelId).catch(() => null);
  if (chat?.id) {
    contest.channelId = String(chat.id);
    contest.channelUsername = chat.username || contest.channelUsername || null;
    contest.channelTitle = chat.title || contest.channelTitle || null;
  }

  const botUsername = await resolveBotUsername(env);
  const prevStatus = contest.status;
  contest.status = 'active';
  contest.publishedAt = Date.now();

  const html = buildContestPostHtml(contest);
  const replyMarkup = buildContestReplyMarkup(contest, botUsername);

  let sent;
  try {
    if (contest.photoFileId) {
      sent = await sendPhoto(env.BOT_TOKEN, contest.channelId, contest.photoFileId, {
        caption: html,
        reply_markup: replyMarkup,
      });
    } else {
      sent = await sendMessage(env.BOT_TOKEN, contest.channelId, html, {
        reply_markup: replyMarkup,
      });
    }
  } catch (err) {
    contest.status = prevStatus;
    contest.publishedAt = null;
    return {
      ok: false,
      reason: `Не удалось отправить пост в канал (${err?.message || 'проверьте права бота на публикацию'}).`,
    };
  }

  contest.postMessageId = sent?.message_id || null;
  await saveContest(kv, contest);
  await saveAuthorizedContestChannel(
    kv,
    {
      id: contest.channelId,
      username: contest.channelUsername,
      title: contest.channelTitle,
    },
    actor?.userId || null,
  );

  if (contest.pinPost && contest.postMessageId) {
    await pinChatMessage(env.BOT_TOKEN, contest.channelId, contest.postMessageId, {
      disable_notification: true,
    }).catch(() => {});
  }

  if (actor) {
    await appendAuditLog(kv, {
      actorId: actor.userId,
      actorName: actor.username ? `@${actor.username}` : actor.firstName || actor.userId,
      action: `Опубликовал конкурс #${contest.id}`,
      target: contest.channelUsername ? `@${contest.channelUsername}` : contest.channelTitle,
    });
  }

  return { ok: true, contest };
}

function isChannelMemberStatusOk(member) {
  const status = member?.status;
  if (status === 'creator' || status === 'administrator' || status === 'member') return true;
  if (status === 'restricted' && member?.is_member !== false) return true;
  return false;
}

async function checkUserSubscriptions(env, contest, userId) {
  const checks = [];
  if (contest.requireChannelSub && contest.channelId) {
    checks.push({
      id: contest.channelId,
      username: contest.channelUsername,
      title: contest.channelTitle,
    });
  }
  for (const extra of contest.extraSubChannels || []) {
    if (extra?.id && !checks.some((c) => String(c.id) === String(extra.id))) {
      checks.push(extra);
    }
  }

  for (const ch of checks) {
    try {
      const member = await getChatMember(env.BOT_TOKEN, ch.id, userId);
      if (!isChannelMemberStatusOk(member)) {
        return { ok: false, missingChannel: ch };
      }
    } catch {
      return { ok: false, missingChannel: ch };
    }
  }
  return { ok: true };
}

export async function tryJoinContest(env, contestId, user, { skipSubCheck = false } = {}) {
  const kv = env.BOT_KV;
  const contest = await getContest(kv, contestId);
  if (!contest) {
    return { ok: false, code: 'not_found', message: 'Конкурс не найден или удалён.' };
  }
  if (contest.status !== 'active') {
    return {
      ok: false,
      code: 'not_active',
      contest,
      message:
        contest.status === 'finished'
          ? 'Этот конкурс уже завершён.'
          : 'Приём заявок в этом конкурсе закрыт.',
    };
  }
  if (user?.banned) {
    return {
      ok: false,
      code: 'banned',
      contest,
      message: `Участие недоступно: ${user.banned.reason || 'доступ ограничен'}.`,
    };
  }

  const existing = await getContestParticipant(kv, contest.id, user.id);
  if (existing) {
    return {
      ok: true,
      alreadyJoined: true,
      contest,
      participant: existing,
      message: `Вы уже участвуете в конкурсе!${existing.tiktokHandle ? ` (TikTok: @${existing.tiktokHandle})` : ''}`,
    };
  }

  if (contest.maxParticipants && Number(contest.maxParticipants) > 0) {
    const participants = await listContestParticipants(kv, contest.id);
    if (participants.length >= Number(contest.maxParticipants)) {
      return {
        ok: false,
        code: 'full',
        contest,
        message: `Места в розыгрыше закончились (лимит ${contest.maxParticipants} участников).`,
      };
    }
  }

  const handle = user.tiktok?.handle ? String(user.tiktok.handle).toLowerCase() : '';
  if (contest.requireTikTok && !handle) {
    return {
      ok: false,
      code: 'need_tiktok',
      contest,
      message:
        'Для участия нужно привязать свой TikTok-аккаунт в боте! Откройте бота по кнопке под постом или через /tiktok.',
    };
  }

  if (contest.requireVerifiedTikTok && !user.tiktok?.verified) {
    return {
      ok: false,
      code: 'need_verified_tiktok',
      contest,
      message:
        'Для участия требуется подтверждённый (✓) TikTok-аккаунт! Откройте бота и отправьте скриншот профиля в разделе /tiktok.',
    };
  }

  if (handle) {
    const verifiedOwnerId = await findUserIdByTikTokHandle(kv, handle);
    if (verifiedOwnerId && String(verifiedOwnerId) !== String(user.id)) {
      return {
        ok: false,
        code: 'duplicate_tiktok',
        contest,
        message: `TikTok @${handle} уже подтверждён за другим пользователем Telegram.`,
      };
    }
    const ownerUserId = await kv.get(`contest_tt:${contest.id}:${handle}`);
    if (ownerUserId && String(ownerUserId) !== String(user.id)) {
      const existingPart = await kv.get(`contest_part:${contest.id}:${ownerUserId}`, 'json');
      if (user.tiktok?.verified && !existingPart?.tiktokVerified) {
        if (existingPart) {
          existingPart.tiktokHandle = null;
          existingPart.tiktokVerified = false;
          await kv.put(`contest_part:${contest.id}:${ownerUserId}`, JSON.stringify(existingPart));
        }
      } else {
        return {
          ok: false,
          code: 'duplicate_tiktok',
          contest,
          message: `TikTok @${handle} уже участвует в этом конкурсе с другого Telegram-аккаунта.`,
        };
      }
    }
  }

  if (!skipSubCheck) {
    const subCheck = await checkUserSubscriptions(env, contest, user.id);
    if (!subCheck.ok) {
      const ch = subCheck.missingChannel;
      const chLabel = ch?.username ? `@${ch.username}` : ch?.title || 'канал';
      return {
        ok: false,
        code: 'need_sub',
        missingChannel: ch,
        contest,
        message: `Для участия подпишитесь на ${chLabel} и нажмите кнопку ещё раз.`,
      };
    }
  }

  const participant = {
    userId: String(user.id),
    username: user.username || null,
    firstName: user.firstName || null,
    tiktokHandle: handle || null,
    tiktokVerified: Boolean(user.tiktok?.verified),
    joinedAt: Date.now(),
  };

  await kv.put(`contest_part:${contest.id}:${user.id}`, JSON.stringify(participant));
  if (handle) {
    await kv.put(`contest_tt:${contest.id}:${handle}`, String(user.id));
  }
  contest.participantsCount = (contest.participantsCount || 0) + 1;
  await saveContest(kv, contest);
  await syncContestChannelPost(env, contest, { markupOnly: true }).catch(() => {});

  return {
    ok: true,
    alreadyJoined: false,
    contest,
    participant,
    message: `✅ Вы участвуете в конкурсе!${handle ? (user.tiktok?.verified ? ` Подтверждённый TikTok: @${handle}` : ` Указанный TikTok: @${handle} (не подтверждён)`) : ''}`,
  };
}

async function isParticipantEligibleForWin(env, contest, participant) {
  const kv = env.BOT_KV;
  const freshUser = await getUser(kv, participant.userId).catch(() => null);
  if (freshUser?.banned) return false;

  const currentHandle = freshUser?.tiktok?.handle
    ? String(freshUser.tiktok.handle).toLowerCase()
    : null;
  if (contest.requireTikTok && !currentHandle) return false;
  if (contest.requireVerifiedTikTok && !freshUser?.tiktok?.verified) {
    return false;
  }
  if (currentHandle) {
    const verifiedOwnerId = await findUserIdByTikTokHandle(kv, currentHandle);
    if (verifiedOwnerId && String(verifiedOwnerId) !== String(participant.userId)) {
      return false;
    }
  }

  if (contest.requireChannelSub && contest.channelId) {
    try {
      const member = await getChatMember(env.BOT_TOKEN, contest.channelId, participant.userId);
      if (!isChannelMemberStatusOk(member)) return false;
    } catch {
      // При временной ошибке API не выкидываем участника
    }
  }
  return true;
}

async function pickRandomEligibleWinners(
  env,
  contest,
  participants,
  count,
  excludeIds = new Set(),
) {
  const pool = participants.filter((p) => !excludeIds.has(String(p.userId)));
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  const picked = [];
  for (const candidate of pool) {
    if (picked.length >= count) break;
    if (await isParticipantEligibleForWin(env, contest, candidate)) {
      picked.push(candidate);
    }
  }
  return picked;
}

async function issueContestPrizeToWinner(env, contest, winner, actorId = 'contest') {
  const kv = env.BOT_KV;
  let promoCode = null;
  const isBadgePrize =
    contest.prizeKind === 'custom_badge' || contest.prizeKind === 'standard_badge';

  if (contest.autoIssuePromo && isBadgePrize) {
    const kind = contest.prizeKind === 'custom_badge' ? 'free_custom' : 'free_standard';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = generateWinPromoCode(contest.id);
      const existing = await kv.get(`promo:${candidate}`);
      if (!existing) {
        const res = await createPromo(kv, {
          code: candidate,
          kind,
          value: 0,
          maxUses: 1,
          badgeDurationDays: Number(contest.prizeBadgeDays) || 0,
          createdBy: actorId,
        });
        if (res.ok) {
          promoCode = res.promo.code;
          break;
        }
      }
    }
  }

  const prizeRecord = {
    userId: String(winner.userId),
    username: winner.username || null,
    firstName: winner.firstName || null,
    tiktokHandle: winner.tiktokHandle || null,
    tiktokVerified: Boolean(winner.tiktokVerified),
    promoCode,
    drawnAt: Date.now(),
  };

  const blocks = [
    richTitle('star', '🏆', 'Поздравляем с победой в конкурсе!'),
    {
      type: 'paragraph',
      text: [
        `Вы победили в конкурсе «${contest.title}»!`,
        ...(winner.tiktokHandle
          ? [
              winner.tiktokVerified
                ? `\nВаш TikTok: @${winner.tiktokHandle}`
                : `\nУказанный TikTok: @${winner.tiktokHandle} (не подтверждён)`,
            ]
          : []),
      ],
    },
    richTable([
      ['Приз', contest.prizeText || CONTEST_PRIZE_KINDS[contest.prizeKind]?.defaultText || 'Приз'],
      ...(contest.prizeKind !== 'custom_text' && Number(contest.prizeBadgeDays) > 0
        ? [['Срок значка', `${contest.prizeBadgeDays} дн.`]]
        : []),
      ...(promoCode ? [['Персональный промокод', { type: 'code', text: promoCode }]] : []),
    ]),
  ];

  if (promoCode) {
    blocks.push({
      type: 'paragraph',
      text: 'Нажмите кнопку ниже, чтобы сразу активировать промокод и оформить значок бесплатно (0 ⭐).',
    });
    blocks.push(
      richButtonsRow([
        {
          text: '🎁 Забрать значок (0 ⭐)',
          callback_data: `contest:claim:${contest.id}:${promoCode}`,
          style: 'primary',
        },
      ]),
    );
  } else {
    blocks.push({
      type: 'paragraph',
      text: 'Свяжитесь с командой через кнопку «Поддержка» или ожидайте выдачи приза администратором.',
    });
  }

  await sendRichMessage(env.BOT_TOKEN, winner.userId, { blocks }).catch(() => {});
  return prizeRecord;
}

export async function finishContest(env, contestId, actor = null) {
  const kv = env.BOT_KV;
  const contest = await getContest(kv, contestId);
  if (!contest) return { ok: false, reason: 'Конкурс не найден.' };
  if (contest.status !== 'active') {
    return { ok: false, reason: 'Завершить можно только активный конкурс.' };
  }

  const participants = await listContestParticipants(kv, contest.id);
  const picked = await pickRandomEligibleWinners(
    env,
    contest,
    participants,
    Math.max(1, Number(contest.winnersCount || 1)),
  );

  const winners = [];
  for (const w of picked) {
    const record = await issueContestPrizeToWinner(env, contest, w, actor?.userId || 'contest');
    winners.push(record);
  }

  contest.status = 'finished';
  contest.finishedAt = Date.now();
  contest.participantsCount = participants.length;
  contest.winners = winners;
  await saveContest(kv, contest);

  await syncContestChannelPost(env, contest, { markupOnly: false }).catch(() => {});

  if (contest.channelId) {
    const lines = [
      `${tgEmoji('star', '🏆')} <b>Итоги конкурса «${escapeHtml(contest.title)}»</b>`,
      `Участников: <b>${participants.length}</b>`,
      '',
    ];
    if (winners.length > 0) {
      lines.push('<b>Победители:</b>');
      winners.forEach((w, idx) => {
        const tt = w.tiktokHandle ? ` (TikTok: <code>@${escapeHtml(w.tiktokHandle)}</code>)` : '';
        lines.push(`${idx + 1}. ${formatParticipantMentionHtml(w)}${tt}`);
      });
      if (contest.autoIssuePromo && contest.prizeKind !== 'custom_text') {
        lines.push('', '📩 Победителям отправлены персональные промокоды в личные сообщения бота!');
      }
    } else {
      lines.push('К сожалению, подходящих участников не оказалось.');
    }

    const resMsg = await sendMessage(env.BOT_TOKEN, contest.channelId, lines.join('\n'), {
      ...(contest.postMessageId
        ? {
            reply_parameters: {
              message_id: contest.postMessageId,
              allow_sending_without_reply: true,
            },
          }
        : {}),
    }).catch(() => null);

    if (resMsg?.message_id) {
      contest.resultsMessageId = resMsg.message_id;
      await saveContest(kv, contest);
    }
  }

  if (actor) {
    await appendAuditLog(kv, {
      actorId: actor.userId || 'auto',
      actorName: actor.username
        ? `@${actor.username}`
        : actor.firstName || actor.userId || 'Система',
      action: `Завершил конкурс #${contest.id}`,
      target: `${winners.length} побед. из ${participants.length} уч.`,
    });
  }

  return { ok: true, contest, winners };
}

export async function rerollContestWinner(env, contestId, actor = null) {
  const kv = env.BOT_KV;
  const contest = await getContest(kv, contestId);
  if (!contest) return { ok: false, reason: 'Конкурс не найден.' };
  if (contest.status !== 'finished') {
    return { ok: false, reason: 'Реролл доступен только для завершённого конкурса.' };
  }

  const participants = await listContestParticipants(kv, contest.id);
  const exclude = new Set((contest.winners || []).map((w) => String(w.userId)));
  const picked = await pickRandomEligibleWinners(env, contest, participants, 1, exclude);
  if (picked.length === 0) {
    return { ok: false, reason: 'Больше нет подходящих участников для реролла.' };
  }

  const record = await issueContestPrizeToWinner(
    env,
    contest,
    picked[0],
    actor?.userId || 'contest',
  );
  contest.winners = [...(contest.winners || []), record];
  await saveContest(kv, contest);

  await syncContestChannelPost(env, contest, { markupOnly: false }).catch(() => {});

  if (contest.channelId) {
    const tt = record.tiktokHandle
      ? ` (TikTok: <code>@${escapeHtml(record.tiktokHandle)}</code>)`
      : '';
    await sendMessage(
      env.BOT_TOKEN,
      contest.channelId,
      `${tgEmoji('sparkle', '🎲')} <b>Реролл победителя в конкурсе «${escapeHtml(contest.title)}»!</b>\nНовый победитель: ${formatParticipantMentionHtml(record)}${tt}`,
      {
        ...(contest.postMessageId
          ? {
              reply_parameters: {
                message_id: contest.postMessageId,
                allow_sending_without_reply: true,
              },
            }
          : {}),
      },
    ).catch(() => {});
  }

  if (actor) {
    await appendAuditLog(kv, {
      actorId: actor.userId,
      actorName: actor.username ? `@${actor.username}` : actor.firstName || actor.userId,
      action: `Реролл победителя конкурса #${contest.id}`,
      target: record.tiktokHandle ? `@${record.tiktokHandle}` : record.userId,
    });
  }

  return { ok: true, contest, winner: record };
}

export async function cancelContest(env, contestId, actor = null) {
  const kv = env.BOT_KV;
  const contest = await getContest(kv, contestId);
  if (!contest) return { ok: false, reason: 'Конкурс не найден.' };
  contest.status = 'cancelled';
  contest.finishedAt = Date.now();
  await saveContest(kv, contest);
  await syncContestChannelPost(env, contest, { markupOnly: false }).catch(() => {});

  if (actor) {
    await appendAuditLog(kv, {
      actorId: actor.userId,
      actorName: actor.username ? `@${actor.username}` : actor.firstName || actor.userId,
      action: `Отменил конкурс #${contest.id}`,
      target: contest.title,
    });
  }
  return { ok: true, contest };
}

export async function processDueContests(env) {
  const kv = env?.BOT_KV;
  if (!kv || !env?.BOT_TOKEN) return 0;
  const contests = await listContests(kv);
  const now = Date.now();
  let finishedCount = 0;

  for (const contest of contests) {
    if (contest.status === 'active' && contest.endsAt && now >= Number(contest.endsAt)) {
      const res = await finishContest(env, contest.id, {
        userId: 'cron',
        firstName: 'Авто-итоги',
      }).catch(() => null);
      if (res?.ok) finishedCount += 1;
    }
  }
  return finishedCount;
}

// === Rich Message Views ===

export function renderAdminContestsList(contests = []) {
  const blocks = [
    richTitle('star', '🎁', `Розыгрыши (${contests.length})`),
    {
      type: 'paragraph',
      text: 'Создавайте и настраивайте розыгрыши значков с лимитом участников, сроком в днях и публикацией в канал.',
    },
  ];

  if (contests.length === 0) {
    blocks.push({ type: 'paragraph', text: 'Конкурсов пока нет.' });
  } else {
    blocks.push(
      richTable(
        contests.slice(0, 12).map((c) => {
          const ch = c.channelUsername
            ? `@${c.channelUsername}`
            : c.channelTitle || 'канал не выбран';
          return [
            `#${c.id} ${c.title.slice(0, 26)}${c.title.length > 26 ? '…' : ''}`,
            `${CONTEST_STATUS_LABELS[c.status] || c.status} · ${c.participantsCount || 0} уч. · ${ch}`,
          ];
        }),
      ),
    );

    for (let i = 0; i < Math.min(contests.length, 10); i += 2) {
      const pair = contests.slice(i, i + 2).map((c) => ({
        text: `🎁 #${c.id} · ${c.title.slice(0, 16)}`,
        callback_data: `contest:view:${c.id}`,
        ...(c.status === 'active' ? { style: 'primary' } : {}),
      }));
      blocks.push(richButtonsRow(pair));
    }
  }

  blocks.push(
    richButtonsRow([
      {
        text: '➕ Создать',
        callback_data: 'contest:create',
        style: 'primary',
      },
      {
        text: '🛡️ Админка',
        callback_data: 'menu:admin',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

function formatTikTokRuleLabel(contest) {
  if (!contest.requireTikTok) return 'Не требуется';
  return contest.requireVerifiedTikTok ? 'Обязателен + подтверждён (✓)' : 'Обязателен (привязан)';
}

export function renderAdminContestCard(contest) {
  const chLabel = contest.channelUsername
    ? `@${contest.channelUsername}`
    : contest.channelTitle || (contest.channelId ? `ID ${contest.channelId}` : 'Не выбран');
  const postUrl = buildChannelPostUrl(contest);
  const subParts = [contest.requireChannelSub ? 'основной канал' : 'без основного'];
  if ((contest.extraSubChannels || []).length > 0) {
    subParts.push(`+${contest.extraSubChannels.length} доп.`);
  }

  const blocks = [
    richTitle('star', '🎁', `Конкурс #${contest.id}`),
    richTable([
      ['Статус', CONTEST_STATUS_LABELS[contest.status] || contest.status],
      ['Заголовок', contest.title || '—'],
      ['Описание', (contest.description || '—').slice(0, 90)],
      [
        'Приз',
        `${contest.prizeText || '—'}${
          contest.prizeKind !== 'custom_text' && Number(contest.prizeBadgeDays) > 0
            ? ` (на ${contest.prizeBadgeDays} дн.)`
            : ''
        }${contest.prizeKind !== 'custom_text' ? (contest.autoIssuePromo ? ' · автопромо 0 ⭐' : ' · без промо') : ''}`,
      ],
      ['Победителей', String(contest.winnersCount || 1)],
      [
        'Лимит участников',
        contest.maxParticipants ? `${contest.maxParticipants} чел.` : 'Без лимита',
      ],
      ['Канал', chLabel],
      ['Картинка', contest.photoFileId ? 'Прикреплена ✅' : 'Нет'],
      ['Итоги', formatContestDateMsk(contest.endsAt)],
      ['TikTok', formatTikTokRuleLabel(contest)],
      ['Подписка', subParts.join(' · ')],
      ['Кнопка', contest.buttonText || 'Участвовать'],
      ['Закреп поста', contest.pinPost ? 'Да' : 'Нет'],
      ['Участников', String(contest.participantsCount || 0)],
    ]),
  ];

  if (Array.isArray(contest.winners) && contest.winners.length > 0) {
    blocks.push(
      richTable(
        contest.winners.map((w, idx) => [
          `Победитель #${idx + 1}`,
          `${w.username ? `@${w.username}` : w.firstName || w.userId}${w.tiktokHandle ? ` (@${w.tiktokHandle})` : ''}${w.promoCode ? ` · ${w.promoCode}` : ''}`,
        ]),
      ),
    );
  }

  if (contest.status === 'draft' || contest.status === 'active') {
    blocks.push(
      richButtonsRow([
        {
          text: '🎁 Приз',
          callback_data: `contest:prize_menu:${contest.id}`,
        },
        {
          text: `🏆 Победители (${contest.winnersCount || 1})`,
          callback_data: `contest:winners_menu:${contest.id}`,
        },
      ]),
    );
    blocks.push(
      richButtonsRow([
        {
          text: contest.maxParticipants
            ? `👥 Участники (${contest.maxParticipants})`
            : '👥 Лимит мест',
          callback_data: `contest:limit_menu:${contest.id}`,
        },
        {
          text: contest.endsAt ? '⏳ Срок (задан)' : '⏳ На сколько дней',
          callback_data: `contest:time_menu:${contest.id}`,
        },
      ]),
    );
    blocks.push(
      richButtonsRow([
        {
          text: '✏️ Заголовок',
          callback_data: `contest:edit:title:${contest.id}`,
        },
        {
          text: '📝 Описание',
          callback_data: `contest:edit:desc:${contest.id}`,
        },
        {
          text: contest.photoFileId ? '🖼️ Фото: да' : '🖼️ Фото',
          callback_data: `contest:edit:photo:${contest.id}`,
        },
      ]),
    );
    blocks.push(
      richButtonsRow([
        {
          text: '📢 Канал',
          callback_data: `contest:channel_menu:${contest.id}`,
        },
        {
          text: '⚙️ Условия',
          callback_data: `contest:rules_menu:${contest.id}`,
        },
      ]),
    );
  }

  if (contest.status === 'draft') {
    blocks.push(
      richButtonsRow([
        {
          text: '👁️ Превью',
          callback_data: `contest:preview:${contest.id}`,
        },
        {
          text: '🚀 Опубликовать',
          callback_data: `contest:publish:${contest.id}`,
          style: 'primary',
        },
      ]),
    );
    blocks.push(
      richButtonsRow([
        {
          text: '🗑️ Удалить',
          callback_data: `contest:delete:${contest.id}`,
          style: 'danger',
        },
      ]),
    );
  } else if (contest.status === 'active') {
    blocks.push(
      richButtonsRow([
        {
          text: `👥 Участники (${contest.participantsCount || 0})`,
          callback_data: `contest:participants:${contest.id}:0`,
        },
        {
          text: '🔄 Обновить пост',
          callback_data: `contest:sync_post:${contest.id}`,
        },
      ]),
    );
    blocks.push(
      richButtonsRow([
        {
          text: '🏁 Завершить',
          callback_data: `contest:finish_confirm:${contest.id}`,
          style: 'primary',
        },
        {
          text: '❌ Отменить',
          callback_data: `contest:cancel:${contest.id}`,
          style: 'danger',
        },
      ]),
    );
  } else {
    const postRow = [
      {
        text: `👥 Участники (${contest.participantsCount || 0})`,
        callback_data: `contest:participants:${contest.id}:0`,
      },
    ];
    if (contest.status === 'finished') {
      postRow.push({
        text: '🔄 Реролл (+1)',
        callback_data: `contest:reroll:${contest.id}`,
        style: 'primary',
      });
    }
    blocks.push(richButtonsRow(postRow));
    blocks.push(
      richButtonsRow([
        {
          text: '🗑️ Удалить',
          callback_data: `contest:delete:${contest.id}`,
          style: 'danger',
        },
      ]),
    );
  }

  const navRow = [
    { text: '🎁 Розыгрыши', callback_data: 'admin:contests' },
    { text: '🛡️ Админка', callback_data: 'menu:admin' },
  ];
  if (postUrl) {
    navRow.unshift({ text: '📰 Пост', url: postUrl });
  }
  blocks.push(richButtonsRow(navRow));

  return { rich_message: { blocks } };
}

export function renderContestPrizeMenu(contest) {
  const days = Number(contest.prizeBadgeDays || 0);
  const blocks = [
    richTitle('palette', '🎨', `Приз конкурса #${contest.id}`),
    richTable([
      ['Тип приза', CONTEST_PRIZE_KINDS[contest.prizeKind]?.label || contest.prizeKind],
      ['Текст приза', contest.prizeText || '—'],
      ...(contest.prizeKind !== 'custom_text'
        ? [['Срок значка', days > 0 ? `${days} дн.` : 'Навсегда']]
        : []),
      ['Автовыдача промокода 0 ⭐', contest.autoIssuePromo ? 'Вкл ✅' : 'Выкл'],
    ]),
    richButtonsRow([
      {
        text: '🎨 Кастомный',
        callback_data: `contest:set_prize_kind:${contest.id}:custom_badge`,
        ...(contest.prizeKind === 'custom_badge' ? { style: 'primary' } : {}),
      },
      {
        text: '🤍 Обычный',
        callback_data: `contest:set_prize_kind:${contest.id}:standard_badge`,
        ...(contest.prizeKind === 'standard_badge' ? { style: 'primary' } : {}),
      },
    ]),
    richButtonsRow([
      {
        text: '🎁 Свой приз',
        callback_data: `contest:set_prize_kind:${contest.id}:custom_text`,
        ...(contest.prizeKind === 'custom_text' ? { style: 'primary' } : {}),
      },
      {
        text: '✏️ Текст приза',
        callback_data: `contest:edit:prize_text:${contest.id}`,
      },
    ]),
    ...(contest.prizeKind !== 'custom_text'
      ? [
          richButtonsRow([
            {
              text: `⏳ Срок значка: ${days > 0 ? `${days} дн.` : 'навсегда'}`,
              callback_data: `contest:prize_days_menu:${contest.id}`,
              ...(days > 0 ? { style: 'primary' } : {}),
            },
          ]),
        ]
      : []),
    richButtonsRow([
      {
        text: `🎟️ Автопромо: ${contest.autoIssuePromo ? 'вкл' : 'выкл'}`,
        callback_data: `contest:toggle_autopromo:${contest.id}`,
      },
      {
        text: '◀️ Назад',
        callback_data: `contest:view:${contest.id}`,
      },
    ]),
  ];
  return { rich_message: { blocks } };
}

export function renderContestPrizeDaysMenu(contest) {
  const cur = Number(contest.prizeBadgeDays || 0);
  const blocks = [
    richTitle('bell', '⏳', `Срок значка-приза #${contest.id}`),
    {
      type: 'paragraph',
      text: 'Выберите, на сколько дней выдаётся призовой значок победителям (после окончания срока он снимется автоматически):',
    },
    richButtonsRow(
      [
        { label: '♾️ Навсегда', days: 0 },
        { label: '⏳ 1 дн.', days: 1 },
        { label: '⏳ 3 дн.', days: 3 },
      ].map((opt) => ({
        text: opt.label,
        callback_data: `contest:set_prize_days:${contest.id}:${opt.days}`,
        ...(cur === opt.days ? { style: 'primary' } : {}),
      })),
    ),
    richButtonsRow(
      [
        { label: '⏳ 7 дн.', days: 7 },
        { label: '⏳ 14 дн.', days: 14 },
        { label: '⏳ 30 дн.', days: 30 },
      ].map((opt) => ({
        text: opt.label,
        callback_data: `contest:set_prize_days:${contest.id}:${opt.days}`,
        ...(cur === opt.days ? { style: 'primary' } : {}),
      })),
    ),
    richButtonsRow([
      {
        text: '◀️ Назад',
        callback_data: `contest:prize_menu:${contest.id}`,
      },
    ]),
  ];
  return { rich_message: { blocks } };
}

export function renderContestLimitMenu(contest) {
  const cur = Number(contest.maxParticipants || 0);
  const blocks = [
    richTitle('docs', '👥', `Лимит участников #${contest.id}`),
    {
      type: 'paragraph',
      text: cur > 0 ? `Текущий лимит: ${cur} участников.` : 'Текущий лимит: без ограничений.',
    },
    richButtonsRow([
      {
        text: '♾️ Без лимита',
        callback_data: `contest:set_limit:${contest.id}:0`,
        ...(cur === 0 ? { style: 'primary' } : {}),
      },
      {
        text: '10',
        callback_data: `contest:set_limit:${contest.id}:10`,
        ...(cur === 10 ? { style: 'primary' } : {}),
      },
      {
        text: '25',
        callback_data: `contest:set_limit:${contest.id}:25`,
        ...(cur === 25 ? { style: 'primary' } : {}),
      },
    ]),
    richButtonsRow([
      {
        text: '50',
        callback_data: `contest:set_limit:${contest.id}:50`,
        ...(cur === 50 ? { style: 'primary' } : {}),
      },
      {
        text: '100',
        callback_data: `contest:set_limit:${contest.id}:100`,
        ...(cur === 100 ? { style: 'primary' } : {}),
      },
      {
        text: '250',
        callback_data: `contest:set_limit:${contest.id}:250`,
        ...(cur === 250 ? { style: 'primary' } : {}),
      },
    ]),
    richButtonsRow([
      {
        text: '✏️ Своё число',
        callback_data: `contest:edit:limit:${contest.id}`,
      },
      {
        text: '◀️ Назад',
        callback_data: `contest:view:${contest.id}`,
      },
    ]),
  ];
  return { rich_message: { blocks } };
}

export function renderContestWinnersMenu(contest) {
  const cur = Number(contest.winnersCount || 1);
  const blocks = [
    richTitle('star', '🏆', `Победителей в конкурсе #${contest.id}: ${cur}`),
    richButtonsRow(
      [1, 2, 3, 5, 10].map((n) => ({
        text: `${n}`,
        callback_data: `contest:set_winners:${contest.id}:${n}`,
        ...(cur === n ? { style: 'primary' } : {}),
      })),
    ),
    richButtonsRow([
      {
        text: '✏️ Своё число',
        callback_data: `contest:edit:winners:${contest.id}`,
      },
      {
        text: '◀️ Назад',
        callback_data: `contest:view:${contest.id}`,
      },
    ]),
  ];
  return { rich_message: { blocks } };
}

export function renderContestChannelMenu(contest, savedChannels = []) {
  const blocks = [
    richTitle('megaphone', '📢', `Канал публикации конкурса #${contest.id}`),
    {
      type: 'paragraph',
      text: contest.channelId
        ? `Текущий канал: ${contest.channelUsername ? `@${contest.channelUsername}` : contest.channelTitle || contest.channelId}`
        : 'Канал ещё не выбран. Бот должен быть добавлен администратором канала с правом публикации постов.',
    },
  ];

  for (let i = 0; i < Math.min(savedChannels.length, 6); i += 2) {
    const pair = savedChannels.slice(i, i + 2).map((ch) => ({
      text: ch.username ? `📢 @${ch.username}` : `📢 ${ch.title.slice(0, 16)}`,
      callback_data: `contest:set_channel:${contest.id}:${ch.id}`,
      ...(String(contest.channelId) === String(ch.id) ? { style: 'primary' } : {}),
    }));
    blocks.push(richButtonsRow(pair));
  }

  blocks.push(
    richButtonsRow([
      {
        text: '📢 Указать канал',
        callback_data: `contest:edit:channel:${contest.id}`,
        style: 'primary',
      },
      {
        text: '◀️ Назад',
        callback_data: `contest:view:${contest.id}`,
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderContestTimeMenu(contest) {
  const blocks = [
    richTitle('bell', '⏳', `Время итогов конкурса #${contest.id}`),
    {
      type: 'paragraph',
      text: `Сейчас: ${formatContestDateMsk(contest.endsAt)}`,
    },
    richButtonsRow([
      { text: '⏳ 1 день', callback_data: `contest:set_time:${contest.id}:1d` },
      { text: '⏳ 3 дня', callback_data: `contest:set_time:${contest.id}:3d` },
      { text: '⏳ 7 дней', callback_data: `contest:set_time:${contest.id}:7d` },
    ]),
    richButtonsRow([
      { text: '⏳ 14 дней', callback_data: `contest:set_time:${contest.id}:14d` },
      { text: '⏳ 30 дней', callback_data: `contest:set_time:${contest.id}:30d` },
      {
        text: '✋ Вручную',
        callback_data: `contest:set_time:${contest.id}:manual`,
        ...(!contest.endsAt ? { style: 'primary' } : {}),
      },
    ]),
    richButtonsRow([
      {
        text: '✏️ Свой срок',
        callback_data: `contest:edit:time:${contest.id}`,
      },
      {
        text: '◀️ Назад',
        callback_data: `contest:view:${contest.id}`,
      },
    ]),
  ];
  return { rich_message: { blocks } };
}

export function renderContestRulesMenu(contest) {
  const extraList =
    (contest.extraSubChannels || []).length > 0
      ? contest.extraSubChannels
          .map((c) => (c.username ? `@${c.username}` : c.title || c.id))
          .join(', ')
      : 'Нет';

  const blocks = [
    richTitle('key', '⚙️', `Условия участия и пост #${contest.id}`),
    richTable([
      ['Привязка TikTok', formatTikTokRuleLabel(contest)],
      ['Подписка на канал', contest.requireChannelSub ? 'Обязательна ✅' : 'Не требуется'],
      ['Доп. каналы подписки', extraList],
      ['Закреп поста', contest.pinPost ? 'Да ✅' : 'Нет'],
      ['Текст кнопки', contest.buttonText || 'Участвовать'],
    ]),
    richButtonsRow([
      {
        text: `🔗 TikTok: ${contest.requireTikTok ? (contest.requireVerifiedTikTok ? 'вериф' : 'нужен') : 'выкл'}`,
        callback_data: `contest:cycle_tiktok:${contest.id}`,
        ...(contest.requireTikTok ? { style: 'primary' } : {}),
      },
      {
        text: `📢 Подписка: ${contest.requireChannelSub ? 'вкл' : 'выкл'}`,
        callback_data: `contest:toggle_sub:${contest.id}`,
      },
    ]),
    richButtonsRow([
      {
        text: `📌 Закреп: ${contest.pinPost ? 'вкл' : 'выкл'}`,
        callback_data: `contest:toggle_pin:${contest.id}`,
      },
      {
        text: '✏️ Кнопка',
        callback_data: `contest:edit:button:${contest.id}`,
      },
    ]),
    richButtonsRow([
      {
        text: '📢 Доп. каналы',
        callback_data: `contest:edit:extra_subs:${contest.id}`,
      },
      ...((contest.extraSubChannels || []).length > 0
        ? [
            {
              text: '🗑️ Очистить',
              callback_data: `contest:clear_extra_subs:${contest.id}`,
              style: 'danger',
            },
          ]
        : []),
    ]),
    richButtonsRow([
      {
        text: '◀️ Назад',
        callback_data: `contest:view:${contest.id}`,
      },
    ]),
  ];

  return { rich_message: { blocks } };
}

export function renderContestParticipantsPage(contest, participants = [], page = 0) {
  const perPage = 8;
  const totalPages = Math.max(1, Math.ceil(participants.length / perPage));
  const safePage = Math.max(0, Math.min(totalPages - 1, page));
  const slice = participants.slice(safePage * perPage, (safePage + 1) * perPage);

  const blocks = [
    richTitle('docs', '👥', `Участники конкурса #${contest.id} (${participants.length})`),
  ];

  if (slice.length === 0) {
    blocks.push({ type: 'paragraph', text: 'Пока нет ни одного участника.' });
  } else {
    blocks.push(
      richTable(
        slice.map((p, idx) => [
          `${safePage * perPage + idx + 1}. ${p.username ? `@${p.username}` : p.firstName || `ID ${p.userId}`}`,
          p.tiktokHandle ? `@${p.tiktokHandle}${p.tiktokVerified ? ' ✓' : ''}` : 'без TikTok',
        ]),
      ),
    );
    for (let i = 0; i < slice.length; i += 2) {
      const pair = slice.slice(i, i + 2).map((p, offset) => {
        const num = safePage * perPage + i + offset + 1;
        const label = p.username ? `@${p.username}` : p.firstName || `ID ${p.userId}`;
        const shortLabel = label.length > 12 ? `${label.slice(0, 11)}…` : label;
        return {
          text: `🗑️ #${num} ${shortLabel}`,
          callback_data: `contest:rm_part:${contest.id}:${p.userId}:${safePage}`,
          style: 'danger',
        };
      });
      blocks.push(richButtonsRow(pair));
    }
  }

  const nav = [];
  if (safePage > 0) {
    nav.push({
      text: '◀️ Назад',
      callback_data: `contest:participants:${contest.id}:${safePage - 1}`,
    });
  }
  if (safePage < totalPages - 1) {
    nav.push({
      text: '▶️ Вперёд',
      callback_data: `contest:participants:${contest.id}:${safePage + 1}`,
    });
  }
  if (nav.length > 0) blocks.push(richButtonsRow(nav));

  const bottomRow = [];
  if (participants.length > 0) {
    bottomRow.push({
      text: '🗑️ Убрать по ID',
      callback_data: `contest:edit:remove_part:${contest.id}`,
    });
  }
  bottomRow.push({ text: '◀️ К конкурсу', callback_data: `contest:view:${contest.id}` });
  blocks.push(richButtonsRow(bottomRow));

  return { rich_message: { blocks } };
}

export function renderContestFinishConfirm(contest, participantsCount) {
  const blocks = [
    richTitle('star', '🏆', `Завершить конкурс #${contest.id}?`),
    {
      type: 'paragraph',
      text: `Будет случайно выбрано до ${contest.winnersCount || 1} победителей из ${participantsCount} участников. Победители получат уведомление в ЛС${contest.autoIssuePromo && contest.prizeKind !== 'custom_text' ? ' и персональный промокод 0 ⭐' : ''}, а итоги будут опубликованы в канале.`,
    },
    richButtonsRow([
      {
        text: '🏁 Завершить',
        callback_data: `contest:finish_run:${contest.id}`,
        style: 'primary',
      },
      {
        text: '❌ Отмена',
        callback_data: `contest:view:${contest.id}`,
      },
    ]),
  ];
  return { rich_message: { blocks } };
}

export function renderUserContestStatusCard(contest, joinResult) {
  const postUrl = buildChannelPostUrl(contest);
  const blocks = [
    richTitle('star', '🎁', contest?.title || 'Конкурс TikTok Octo'),
    {
      type: 'paragraph',
      text: [
        richEmoji(joinResult.ok ? 'check' : 'alert', joinResult.ok ? '✅' : '⚠️'),
        ` ${joinResult.message}`,
      ],
    },
  ];

  const row = [];
  if (!joinResult.ok && joinResult.code === 'need_sub') {
    if (joinResult.missingChannel?.username) {
      row.push({
        text: `📢 @${joinResult.missingChannel.username}`,
        url: `https://t.me/${joinResult.missingChannel.username}`,
      });
    }
    row.push({
      text: '🔄 Проверить',
      callback_data: `contest:join_dm:${contest.id}`,
      style: 'primary',
    });
  } else if (!joinResult.ok && joinResult.code === 'need_verified_tiktok') {
    row.push({
      text: '✅ Подтвердить TikTok',
      callback_data: 'tiktok:request_verify',
      style: 'primary',
    });
  }

  if (row.length > 0) blocks.push(richButtonsRow(row));

  const nav = [];
  if (postUrl) {
    nav.push({ text: '📰 Пост', url: postUrl });
  }
  nav.push({ text: '🏠 Главная', callback_data: 'menu:home' });
  blocks.push(richButtonsRow(nav));

  return { rich_message: { blocks } };
}
