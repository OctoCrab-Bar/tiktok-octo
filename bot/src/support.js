import {
  formatDurationShort,
  formatExpiryDateMsk,
  grantBadgeAndSync,
  parseGrantArgs,
  ungrantBadgeAndSync,
} from './badge-admin.js';
import { listContests, renderAdminContestsList } from './contest.js';
import { BADGE_ICON_MAP, tgEmoji } from './emojis.js';
import { saveMacro } from './macros.js';
import { createPromo, formatPromoEffect } from './promo.js';
import { listOrders, rejectAndRefundOrder } from './shop.js';
import {
  STAFF_ROLES,
  appendAuditLog,
  canManageTarget,
  hasPermission,
  incrementStaffKpi,
  listStaff,
  notifyStaff,
  parseEnvIdList,
  removeStaff,
  resolveStaff,
  updateTrackedStaffCards,
  upsertStaff,
} from './staff.js';
import {
  bindAdminMessage,
  bindTikTokHandleOwner,
  createTicket,
  deleteVerifyRequest,
  findUserIdByTelegramUsername,
  findUserIdByTikTokHandle,
  getStats,
  getTicket,
  getTicketIdByAdminMessage,
  getUser,
  listAllUserIds,
  listOpenTickets,
  saveTicket,
  saveUser,
} from './storage.js';
import { copyMessage, editRichMessage, sendMessage, sendRichMessage } from './telegram.js';
import {
  fetchClientBadges,
  parseTikTokHandle,
  resolveClientBadge,
  resolveClientBadges,
} from './tiktok.js';
import {
  FEEDBACK_TOPICS,
  escapeHtml,
  renderAdminPanel,
  renderAdminTickets,
  richButtonsRow,
  richEmoji,
  richTable,
  richTitle,
} from './views.js';
import { renderModerationOrdersQueue } from './views-shop.js';
import { renderStaffList, renderUserDossier } from './views-staff.js';

export function isAdmin(userId, env) {
  if (!userId || !env) return false;
  const id = String(userId);
  const owners = new Set([
    ...parseEnvIdList(env.ADMIN_ID),
    ...parseEnvIdList(env.OWNER_IDS),
    ...parseEnvIdList(env.ADMIN_IDS),
  ]);
  return owners.has(id);
}

export async function sendAdminPanel(env, chatId, msgId = null, staffMember = null) {
  const repo = env.GITHUB_REPO || 'OctoCrab-Bar/tiktok-octo';
  const [stats, badgesConfig, openTickets, staffList] = await Promise.all([
    getStats(env.BOT_KV),
    fetchClientBadges(repo, env.BOT_KV),
    listOpenTickets(env.BOT_KV, { limit: 100 }),
    listStaff(env.BOT_KV, env),
  ]);
  const badgesCount = Object.keys(badgesConfig?.users || {}).length;
  const view = renderAdminPanel(
    stats,
    badgesCount,
    openTickets.length,
    staffMember,
    staffList.length,
  );
  if (msgId) {
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
  } else {
    await sendRichMessage(env.BOT_TOKEN, chatId, view.rich_message);
  }
}

export async function promptFeedback(env, user, chatId, editMsgId = null, topicKey = null) {
  const topic =
    FEEDBACK_TOPICS[topicKey] || FEEDBACK_TOPICS[user.feedbackTopic] || FEEDBACK_TOPICS.general;
  user.state = 'awaiting_feedback';
  user.feedbackTopic =
    topicKey && FEEDBACK_TOPICS[topicKey] ? topicKey : user.feedbackTopic || 'general';
  await saveUser(env.BOT_KV, user);

  const blocks = [
    richTitle('chat', '💬', `Обращение: ${topic.label}`),
    {
      type: 'paragraph',
      text: [
        `${topic.hint}\n\n`,
        'Можно отправить текст, фото или файл. Для отмены нажмите кнопку ниже или отправьте ',
        { type: 'code', text: '/cancel' },
        '.',
      ],
    },
  ];

  if (user.activeTicketId) {
    blocks.push({
      type: 'paragraph',
      text: {
        type: 'italic',
        text: `У вас уже открыто обращение #${user.activeTicketId} — новое сообщение дополнит его.`,
      },
    });
    blocks.push(
      richButtonsRow([
        {
          text: `🔒 Закрыть #${user.activeTicketId}`,
          callback_data: `ticket:close:${user.activeTicketId}`,
          style: 'danger',
        },
      ]),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: '❌ Отмена',
        callback_data: 'feedback:cancel',
        style: 'danger',
      },
    ]),
  );

  if (editMsgId) {
    await editRichMessage(env.BOT_TOKEN, chatId, editMsgId, { blocks });
  } else {
    await sendRichMessage(env.BOT_TOKEN, chatId, { blocks });
  }
}

export function buildTicketStaffCard(ticket, user, textBody = null) {
  const userDisplay = user?.username
    ? `@${user.username}`
    : ticket.username
      ? `@${ticket.username}`
      : ticket.firstName || ticket.userId;
  const ttLine = user?.tiktok?.handle
    ? `@${user.tiktok.handle}${user.tiktok.verified ? ' ✓' : ' (не подтв.)'}`
    : 'не привязан';

  const rows = [
    ['Тема', ticket.topic || FEEDBACK_TOPICS.general.label],
    ['От', `${userDisplay} (${ticket.userId})`],
    ['Бейдж', user?.badge || 'Пользователь'],
    ['TikTok', ttLine],
    ...(ticket.assignedTo?.name ? [['В работе у', ticket.assignedTo.name]] : []),
    ...(ticket.status === 'closed' ? [['Статус', 'Закрыто 🔒']] : []),
  ];

  const blocks = [
    richTitle(
      'chat',
      '💬',
      ticket.status === 'closed'
        ? `Обращение #${ticket.id} (закрыто)`
        : (ticket.messagesCount || 1) > 1
          ? `Дополнение к обращению #${ticket.id}`
          : `Новое обращение #${ticket.id}`,
    ),
    richTable(rows),
    ...(textBody ? [{ type: 'paragraph', text: textBody }] : []),
  ];

  if (ticket.status === 'open') {
    blocks.push(
      richButtonsRow([
        {
          text: ticket.assignedTo ? `🙋 Взял: ${ticket.assignedTo.name}` : '🙋 Взять',
          callback_data: ticket.assignedTo
            ? `ticket:release:${ticket.id}`
            : `ticket:claim:${ticket.id}`,
        },
        {
          text: '💬 Ответить',
          callback_data: `admin:reply:${ticket.id}`,
          style: 'primary',
        },
        {
          text: '🔒 Закрыть',
          callback_data: `ticket:close:${ticket.id}`,
          style: 'success',
        },
      ]),
      richButtonsRow([
        {
          text: '⚡ Макрос',
          callback_data: `ticket:macros:${ticket.id}`,
        },
        {
          text: '👤 Профиль',
          callback_data: `staff:dossier:${ticket.userId}`,
        },
        ...(user?.tiktok?.verified && user?.tiktok?.handle
          ? [
              {
                text: '🏅 Бейдж',
                callback_data: `admin:grant_for:${user.tiktok.handle}`,
              },
            ]
          : []),
      ]),
    );
  }

  return { blocks };
}

export async function handleUserFeedbackMessage(env, user, message) {
  const kv = env.BOT_KV;
  const preview = (message.text || message.caption || '[медиа]').slice(0, 200);

  let ticket = user.activeTicketId ? await getTicket(kv, user.activeTicketId) : null;
  const isNew = !ticket || ticket.status !== 'open';

  if (isNew) {
    ticket = await createTicket(kv, user, preview);
    user.activeTicketId = ticket.id;
  } else {
    ticket.messagesCount = (ticket.messagesCount || 1) + 1;
    ticket.preview = preview;
  }

  const topicLabel = FEEDBACK_TOPICS[user.feedbackTopic]?.label || FEEDBACK_TOPICS.general.label;
  user.state = null;
  if (isNew) {
    ticket.topic = topicLabel;
  }
  await saveTicket(kv, ticket);
  await saveUser(kv, user);

  const staffCard = buildTicketStaffCard(ticket, user, message.text || null);
  const delivered = await notifyStaff(env, 'tickets', staffCard, {
    mediaCopy: !message.text
      ? { fromChatId: message.chat.id, messageId: message.message_id }
      : null,
    trackKey: `ticket:${ticket.id}`,
  });

  await Promise.all(
    delivered.flatMap((d) => {
      const binds = [bindAdminMessage(kv, d.messageId, ticket.id, d.chatId)];
      if (d.mediaMessageId) {
        binds.push(bindAdminMessage(kv, d.mediaMessageId, ticket.id, d.chatId));
      }
      return binds;
    }),
  );

  const userBlocks = [
    {
      type: 'paragraph',
      text: [
        richEmoji('check', '✅'),
        isNew
          ? ` Обращение #${ticket.id} создано и отправлено в поддержку. Ожидайте ответа.`
          : ` Сообщение добавлено к обращению #${ticket.id}.`,
      ],
    },
    richButtonsRow([
      {
        text: `🔒 Закрыть #${ticket.id}`,
        callback_data: `ticket:close:${ticket.id}`,
        style: 'danger',
      },
    ]),
    richButtonsRow([
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  ];

  await sendRichMessage(env.BOT_TOKEN, message.chat.id, { blocks: userBlocks });
}

export async function claimTicket(env, ticketId, staffMember) {
  const kv = env.BOT_KV;
  const ticket = await getTicket(kv, ticketId);
  if (!ticket || ticket.status !== 'open') {
    return { ok: false, reason: `Обращение #${ticketId} не найдено или уже закрыто.` };
  }
  const name = staffMember.username
    ? `@${staffMember.username}`
    : staffMember.firstName || staffMember.userId;
  ticket.assignedTo = { userId: String(staffMember.userId), name };
  await saveTicket(kv, ticket);
  const user = await getUser(kv, ticket.userId);
  await updateTrackedStaffCards(env, `ticket:${ticket.id}`, buildTicketStaffCard(ticket, user));
  return { ok: true, ticket };
}

export async function releaseTicket(env, ticketId) {
  const kv = env.BOT_KV;
  const ticket = await getTicket(kv, ticketId);
  if (!ticket || ticket.status !== 'open') {
    return { ok: false, reason: `Обращение #${ticketId} не найдено или уже закрыто.` };
  }
  ticket.assignedTo = null;
  await saveTicket(kv, ticket);
  const user = await getUser(kv, ticket.userId);
  await updateTrackedStaffCards(env, `ticket:${ticket.id}`, buildTicketStaffCard(ticket, user));
  return { ok: true, ticket };
}

export async function sendSupportReplyToUser(env, ticketId, adminMessage, staffMember = null) {
  const kv = env.BOT_KV;
  const ticket = await getTicket(kv, ticketId);
  if (!ticket) {
    return { ok: false, reason: `Обращение #${ticketId} не найдено.` };
  }
  if (ticket.status !== 'open') {
    return { ok: false, reason: `Обращение #${ticketId} уже закрыто.` };
  }

  if (staffMember && !ticket.assignedTo) {
    const name = staffMember.username
      ? `@${staffMember.username}`
      : staffMember.firstName || staffMember.userId;
    ticket.assignedTo = { userId: String(staffMember.userId), name };
  }
  await saveTicket(kv, ticket);

  if (adminMessage.text) {
    const blocks = [
      richTitle('chat', '💬', `Ответ поддержки (обращение #${ticket.id})`),
      { type: 'paragraph', text: adminMessage.text },
      richButtonsRow([
        {
          text: '💬 Ответить',
          callback_data: 'menu:feedback',
          style: 'primary',
        },
      ]),
      richButtonsRow([
        {
          text: `🔒 Закрыть #${ticket.id}`,
          callback_data: `ticket:close:${ticket.id}`,
          style: 'danger',
        },
      ]),
    ];
    await sendRichMessage(env.BOT_TOKEN, ticket.userId, { blocks });
  } else {
    await sendMessage(
      env.BOT_TOKEN,
      ticket.userId,
      `${tgEmoji('chat', '💬')} <b>Ответ поддержки (обращение #${ticket.id}):</b>`,
    );
    await copyMessage(env.BOT_TOKEN, ticket.userId, adminMessage.chat.id, adminMessage.message_id);
  }

  return { ok: true, ticket };
}

export async function closeTicket(env, ticketId, closedByStaff = false, actor = null) {
  const kv = env.BOT_KV;
  const ticket = await getTicket(kv, ticketId);
  if (!ticket) {
    return { ok: false, reason: `Обращение #${ticketId} не найдено.` };
  }
  if (ticket.status === 'closed') {
    return { ok: false, reason: `Обращение #${ticketId} уже закрыто.` };
  }

  ticket.status = 'closed';
  ticket.closedAt = Date.now();
  if (actor) {
    const actorName = actor.username ? `@${actor.username}` : actor.firstName || actor.userId;
    ticket.closedBy = { userId: String(actor.userId), name: actorName };
  }
  await saveTicket(kv, ticket);

  if (actor) {
    await incrementStaffKpi(kv, actor.userId, 'ticketsClosed');
  }

  const user = await getUser(kv, ticket.userId);
  if (user.activeTicketId === ticket.id) {
    user.activeTicketId = null;
    if (user.state === 'awaiting_feedback') user.state = null;
    await saveUser(kv, user);
  }

  const canRate = Boolean(closedByStaff && (ticket.closedBy || ticket.assignedTo));
  const notice = `Обращение #${ticket.id} закрыто.`;
  await sendRichMessage(env.BOT_TOKEN, ticket.userId, {
    blocks: [
      { type: 'paragraph', text: [richEmoji('lock', '🔒'), ` ${notice}`] },
      ...(canRate
        ? [
            { type: 'paragraph', text: 'Оцените, пожалуйста, работу поддержки:' },
            richButtonsRow([
              {
                text: '👍 Помогло',
                callback_data: `ticket:rate:${ticket.id}:up`,
                style: 'success',
              },
              {
                text: '👎 Не решено',
                callback_data: `ticket:rate:${ticket.id}:down`,
                style: 'danger',
              },
            ]),
          ]
        : []),
      richButtonsRow([
        {
          text: '🏠 Главная',
          callback_data: 'menu:home',
        },
      ]),
    ],
  }).catch(() => {});

  await updateTrackedStaffCards(env, `ticket:${ticket.id}`, buildTicketStaffCard(ticket, user));

  if (actor) {
    await appendAuditLog(kv, {
      actorId: actor.userId,
      actorName: actor.username ? `@${actor.username}` : actor.firstName || actor.userId,
      action: `Закрыл тикет #${ticket.id}`,
      target: user.username ? `@${user.username}` : String(ticket.userId),
    });
  } else if (!closedByStaff) {
    await notifyStaff(env, 'tickets', {
      blocks: [
        {
          type: 'paragraph',
          text: [richEmoji('lock', '🔒'), ` ${notice} (закрыто пользователем)`],
        },
      ],
    });
  }

  return { ok: true, ticket };
}

export async function findUserByQuery(kv, rawQuery) {
  const q = String(rawQuery || '').trim();
  if (!q) return null;

  if (/^\d+$/.test(q)) {
    const existing = await kv.get(`user:${q}`, 'json');
    return existing || getUser(kv, q);
  }

  const clean = q.replace(/^@+/, '').toLowerCase();
  const byTg = await findUserIdByTelegramUsername(kv, clean);
  if (byTg) return getUser(kv, byTg);

  const ttHandle = parseTikTokHandle(q);
  if (ttHandle) {
    const byTt = await findUserIdByTikTokHandle(kv, ttHandle);
    if (byTt) return getUser(kv, byTt);
  }

  return null;
}

export async function buildDossierView(env, targetUser, actor) {
  const repo = env.GITHUB_REPO || 'OctoCrab-Bar/tiktok-octo';
  const [badgesConfig, staffRole, orders, ticket] = await Promise.all([
    fetchClientBadges(repo, env.BOT_KV),
    resolveStaff(env.BOT_KV, targetUser.id, env),
    listOrders(env.BOT_KV, { buyerId: targetUser.id, limit: 20 }),
    targetUser.activeTicketId ? getTicket(env.BOT_KV, targetUser.activeTicketId) : null,
  ]);
  const clientBadges =
    targetUser.tiktok?.verified && targetUser.tiktok?.handle
      ? resolveClientBadges(badgesConfig, targetUser.tiktok.handle)
      : [];
  return renderUserDossier({
    user: targetUser,
    clientBadges,
    staffRole,
    orders,
    openTicket: ticket && ticket.status === 'open' ? ticket : null,
    actor,
  });
}

async function denyNoPerm(env, chatId, permName) {
  await sendMessage(
    env.BOT_TOKEN,
    chatId,
    `${tgEmoji('lock', '🔒')} Недостаточно прав (требуется право: <b>${escapeHtml(permName)}</b>).`,
  );
}

export async function handleAdminMessage(
  env,
  staffUser,
  message,
  onCheckReleases,
  onSyncCommands = null,
) {
  const kv = env.BOT_KV;
  const staff = await resolveStaff(kv, staffUser.id, env);
  if (!staff) return false;

  const text = (message.text || '').trim();

  if (message.reply_to_message && !text.startsWith('/')) {
    const ticketId = await getTicketIdByAdminMessage(
      kv,
      message.reply_to_message.message_id,
      message.chat.id,
    );
    if (ticketId) {
      if (!hasPermission(staff, 'tickets')) {
        await denyNoPerm(env, message.chat.id, 'Тикеты');
        return true;
      }
      const res = await sendSupportReplyToUser(env, ticketId, message, staff);
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        res.ok
          ? `${tgEmoji('check', '✅')} Ответ отправлен в обращение #${ticketId}.`
          : `${tgEmoji('alert', '⚠️')} ${res.reason}`,
      );
      return true;
    }
  }

  if (staffUser.replyTargetTicketId && !text.startsWith('/')) {
    if (!hasPermission(staff, 'tickets')) {
      staffUser.replyTargetTicketId = null;
      await saveUser(kv, staffUser);
      await denyNoPerm(env, message.chat.id, 'Тикеты');
      return true;
    }
    const ticketId = staffUser.replyTargetTicketId;
    staffUser.replyTargetTicketId = null;
    await saveUser(kv, staffUser);

    const res = await sendSupportReplyToUser(env, ticketId, message, staff);
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      res.ok
        ? `${tgEmoji('check', '✅')} Ответ отправлен в обращение #${ticketId}.`
        : `${tgEmoji('alert', '⚠️')} ${res.reason}`,
    );
    return true;
  }

  if (text === '/admin') {
    await sendAdminPanel(env, message.chat.id, null, staff);
    return true;
  }

  if (text === '/orders') {
    if (!hasPermission(staff, 'orders')) {
      await denyNoPerm(env, message.chat.id, 'Модерация заказов');
      return true;
    }
    const pending = await listOrders(kv, { status: 'pending_review', limit: 20 });
    const filter = pending.length > 0 ? 'pending_review' : 'all';
    const orders =
      pending.length > 0 ? pending : await listOrders(kv, { status: 'all', limit: 20 });
    const view = renderModerationOrdersQueue(
      orders.slice(0, 8),
      filter,
      0,
      Math.max(1, Math.ceil(orders.length / 8)),
    );
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return true;
  }

  if (text === '/giveaway' || text === '/contest') {
    if (!hasPermission(staff, 'contests')) {
      await denyNoPerm(env, message.chat.id, 'Розыгрыши');
      return true;
    }
    const contests = await listContests(kv);
    const view = renderAdminContestsList(contests);
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return true;
  }

  if (text === '/tickets') {
    if (!hasPermission(staff, 'tickets')) {
      await denyNoPerm(env, message.chat.id, 'Тикеты');
      return true;
    }
    const tickets = await listOpenTickets(kv, { limit: 20 });
    const view = renderAdminTickets(tickets, { filter: 'all', page: 0, totalPages: 1 });
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return true;
  }

  if (text === '/staff' || text.startsWith('/staff ')) {
    if (!hasPermission(staff, 'manage_staff')) {
      await denyNoPerm(env, message.chat.id, 'Команда');
      return true;
    }
    const parts = text.split(/\s+/).filter(Boolean);
    if (parts.length === 1) {
      const members = await listStaff(kv, env);
      const view = renderStaffList(members, staff);
      await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
      return true;
    }
    const sub = parts[1];
    if (sub === 'add' && parts.length >= 4) {
      const targetUser = await findUserByQuery(kv, parts[2]);
      const roleKey = parts[3].toLowerCase();
      if (!targetUser) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} Пользователь не найден в базе бота.`,
        );
        return true;
      }
      const roleMeta = STAFF_ROLES[roleKey];
      if (!roleMeta || !canManageTarget(staff, roleKey)) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} Недопустимая роль или недостаточно прав.`,
        );
        return true;
      }
      await upsertStaff(kv, {
        userId: targetUser.id,
        role: roleKey,
        addedBy: staff.userId,
        username: targetUser.username,
        firstName: targetUser.firstName,
      });
      await appendAuditLog(kv, {
        actorId: staff.userId,
        actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
        action: `Назначил роль ${roleMeta.shortLabel}`,
        target: targetUser.username ? `@${targetUser.username}` : targetUser.id,
      });
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('check', '✅')} Пользователю <code>${targetUser.id}</code> назначена роль <b>${escapeHtml(roleMeta.label)}</b>.`,
      );
      return true;
    }
    if (sub === 'remove' && parts.length >= 3) {
      const targetUser = await findUserByQuery(kv, parts[2]);
      if (!targetUser) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} Пользователь не найден.`,
        );
        return true;
      }
      const targetStaff = await resolveStaff(kv, targetUser.id, env);
      if (!targetStaff || !canManageTarget(staff, targetStaff)) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} Нельзя снять этого сотрудника.`,
        );
        return true;
      }
      await removeStaff(kv, targetUser.id);
      await appendAuditLog(kv, {
        actorId: staff.userId,
        actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
        action: 'Снял с должности',
        target: targetUser.username ? `@${targetUser.username}` : targetUser.id,
      });
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('lock', '🔒')} Сотрудник <code>${targetUser.id}</code> снят.`,
      );
      return true;
    }
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      'Использование: <code>/staff</code>, <code>/staff add &lt;id|@user&gt; &lt;moderator|badge_mod|support|admin&gt;</code>, <code>/staff remove &lt;id|@user&gt;</code>',
    );
    return true;
  }

  if (text.startsWith('/find ')) {
    if (!hasPermission(staff, 'users')) {
      await denyNoPerm(env, message.chat.id, 'Поиск юзеров');
      return true;
    }
    const query = text.slice('/find '.length).trim();
    const found = await findUserByQuery(kv, query);
    if (!found) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Пользователь по запросу «${escapeHtml(query)}» не найден.`,
      );
      return true;
    }
    const view = await buildDossierView(env, found, staff);
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return true;
  }

  if (text === '/roles') {
    if (!hasPermission(staff, 'badges')) {
      await denyNoPerm(env, message.chat.id, 'Выдача бейджей');
      return true;
    }
    const repo = env.GITHUB_REPO || 'OctoCrab-Bar/tiktok-octo';
    const badgesConfig = await fetchClientBadges(repo, kv);
    const rolesLines = Object.entries(badgesConfig?.roles || {}).map(
      ([k, r]) =>
        `• <code>${escapeHtml(k)}</code> — ${escapeHtml(r.title)} (<code>${escapeHtml(r.icon)}</code>)`,
    );
    const iconKeys = Object.keys(BADGE_ICON_MAP)
      .map((k) => `<code>${escapeHtml(k)}</code>`)
      .join(', ');

    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      [
        `${tgEmoji('star', '⭐')} <b>Доступные роли бейджей:</b>`,
        ...rolesLines,
        '',
        '<b>Быстрые иконки:</b>',
        iconKeys,
        '',
        '<i>Пример:</i> <code>/grant @vasya bug_hunter</code> или <code>/grant @vasya 03_bug_radar | Топ баг-хантер</code>',
      ].join('\n'),
    );
    return true;
  }

  if (text.startsWith('/grant ') || text.startsWith('/addbadge ')) {
    if (!hasPermission(staff, 'badges')) {
      await denyNoPerm(env, message.chat.id, 'Выдача бейджей');
      return true;
    }
    const isAddOnly = text.startsWith('/addbadge ');
    const rawArgs = text.slice(isAddOnly ? '/addbadge '.length : '/grant '.length);
    const repo = env.GITHUB_REPO || 'OctoCrab-Bar/tiktok-octo';
    const badgesConfig = await fetchClientBadges(repo, kv);
    const parsed = parseGrantArgs(rawArgs, badgesConfig, message);
    if (!parsed) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        'Использование: <code>/grant @tiktok &lt;роль_или_иконка&gt; [| Название] [| Описание]</code>',
      );
      return true;
    }
    if (isAddOnly) parsed.mode = 'append';

    const res = await grantBadgeAndSync({ env, ...parsed, grantedBy: staff.userId });
    if (!res.ok) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
      );
      return true;
    }

    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: `Выдал бейдж ${res.title}`,
      target: `@${res.handle}`,
      details: res.expiresAt ? formatDurationShort(res.durationMs) : '',
    });

    await sendRichMessage(env.BOT_TOKEN, message.chat.id, {
      blocks: [
        richTitle('check', '✅', `Бейдж выдан для @${res.handle}`),
        richTable([
          ['Бейдж', res.title],
          ...(res.expiresAt
            ? [
                [
                  'Срок',
                  `${formatDurationShort(res.durationMs)} (до ${formatExpiryDateMsk(res.expiresAt)})`,
                ],
              ]
            : []),
          ['Запись', { type: 'code', text: JSON.stringify(res.entry) }],
        ]),
        richButtonsRow([
          {
            text: `🏅 Бейджи @${res.handle}`,
            callback_data: `admin:grant_for:${res.handle}`,
            style: 'primary',
          },
        ]),
      ],
    });
    return true;
  }

  if (text.startsWith('/ungrant ')) {
    if (!hasPermission(staff, 'badges')) {
      await denyNoPerm(env, message.chat.id, 'Выдача бейджей');
      return true;
    }
    const handle = parseTikTokHandle(text.slice('/ungrant '.length));
    if (!handle) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        'Использование: <code>/ungrant @tiktok</code>',
      );
      return true;
    }
    const res = await ungrantBadgeAndSync({ env, handle });
    if (!res.ok) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
      );
      return true;
    }
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: 'Снял бейдж',
      target: `@${res.handle}`,
    });
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, {
      blocks: [
        richTitle('lock', '🔒', `Бейдж снят с @${res.handle}`),
        richButtonsRow([
          {
            text: '🛡️ Админка',
            callback_data: 'menu:admin',
          },
        ]),
      ],
    });
    return true;
  }

  if (text.startsWith('/badge ')) {
    if (!hasPermission(staff, 'badges')) {
      await denyNoPerm(env, message.chat.id, 'Выдача бейджей');
      return true;
    }
    const match = text.match(/^\/badge\s+(\d+)\s+(.+)$/s);
    if (!match) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        'Использование: <code>/badge &lt;user_id&gt; &lt;название бейджа&gt;</code>',
      );
      return true;
    }
    const [, targetId, badgeName] = match;
    const targetUser = await getUser(kv, targetId);
    targetUser.badge = badgeName.trim();
    await saveUser(kv, targetUser);

    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('check', '✅')} Пользователю <code>${targetId}</code> выдан бейдж: ${escapeHtml(targetUser.badge)}`,
    );
    await sendMessage(
      env.BOT_TOKEN,
      targetId,
      `${tgEmoji('star', '⭐')} Вам выдан новый бейдж: <b>${escapeHtml(targetUser.badge)}</b>`,
    ).catch(() => {});
    return true;
  }

  if (text.startsWith('/reply ')) {
    if (!hasPermission(staff, 'tickets')) {
      await denyNoPerm(env, message.chat.id, 'Тикеты');
      return true;
    }
    const match = text.match(/^\/reply\s+(\d+)\s+(.+)$/s);
    if (!match) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        'Использование: <code>/reply &lt;номер&gt; &lt;текст&gt;</code>',
      );
      return true;
    }
    const ticketId = Number.parseInt(match[1], 10);
    const res = await sendSupportReplyToUser(env, ticketId, { text: match[2].trim() }, staff);
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      res.ok
        ? `${tgEmoji('check', '✅')} Ответ отправлен в обращение #${ticketId}.`
        : `${tgEmoji('alert', '⚠️')} ${res.reason}`,
    );
    return true;
  }

  if (text.startsWith('/close ')) {
    if (!hasPermission(staff, 'tickets')) {
      await denyNoPerm(env, message.chat.id, 'Тикеты');
      return true;
    }
    const ticketId = Number.parseInt(text.slice(7).trim(), 10);
    if (!ticketId) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        'Использование: <code>/close &lt;номер&gt;</code>',
      );
      return true;
    }
    const res = await closeTicket(env, ticketId, true, staff);
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      res.ok
        ? `${tgEmoji('lock', '🔒')} Обращение #${ticketId} закрыто.`
        : `${tgEmoji('alert', '⚠️')} ${res.reason}`,
    );
    return true;
  }

  if (text.startsWith('/verify ')) {
    if (!hasPermission(staff, 'verify')) {
      await denyNoPerm(env, message.chat.id, 'Верификация TikTok');
      return true;
    }
    const targetId = text.slice('/verify '.length).trim();
    if (!/^\d+$/.test(targetId)) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        'Использование: <code>/verify &lt;user_id&gt;</code>',
      );
      return true;
    }
    const targetUser = await getUser(kv, targetId);
    if (!targetUser.tiktok?.handle) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} У пользователя <code>${targetId}</code> не привязан TikTok-аккаунт.`,
      );
      return true;
    }
    const verifiedOwnerId = await findUserIdByTikTokHandle(kv, targetUser.tiktok.handle);
    if (verifiedOwnerId && String(verifiedOwnerId) !== String(targetId)) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Профиль @${escapeHtml(targetUser.tiktok.handle)} уже подтверждён за ID <code>${escapeHtml(String(verifiedOwnerId))}</code>. Сначала снимите привязку в его досье.`,
      );
      return true;
    }
    targetUser.tiktok.verified = true;
    await bindTikTokHandleOwner(kv, targetUser.tiktok.handle, targetId);
    const repo = env.GITHUB_REPO || 'OctoCrab-Bar/tiktok-octo';
    const badgesConfig = await fetchClientBadges(repo, kv);
    const clientBadge = resolveClientBadge(badgesConfig, targetUser.tiktok.handle);
    if (clientBadge) {
      targetUser.badge = clientBadge.title;
      targetUser.badgeIcon = clientBadge.icon || null;
      targetUser.badgeDescription = clientBadge.description || null;
    }
    await saveUser(kv, targetUser);
    await deleteVerifyRequest(kv, targetId);
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || String(staff.userId),
      action: 'Подтвердил TikTok',
      target: `@${targetUser.tiktok.handle}`,
    });
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('check', '✅')} TikTok @${escapeHtml(targetUser.tiktok.handle)} пользователя <code>${targetId}</code> подтверждён.`,
    );
    await sendMessage(
      env.BOT_TOKEN,
      targetId,
      `${tgEmoji('check', '✅')} Ваш TikTok аккаунт @${escapeHtml(targetUser.tiktok.handle)} подтверждён администратором!`,
    ).catch(() => {});
    return true;
  }

  if (text.startsWith('/refund ')) {
    if (!hasPermission(staff, 'refund')) {
      await denyNoPerm(env, message.chat.id, 'Возврат Stars');
      return true;
    }
    const match = text.match(/^\/refund\s+(\d+)(?:\s+(.+))?$/s);
    if (!match) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        'Использование: <code>/refund &lt;номер_заказа&gt; [причина]</code>',
      );
      return true;
    }
    const orderId = Number.parseInt(match[1], 10);
    const note = (match[2] || '').trim() || 'Возврат выполнен администратором.';
    const res = await rejectAndRefundOrder(env, orderId, staff, note);
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      res.ok
        ? `${tgEmoji('check', '✅')} Заказ #${orderId} отклонён, ${res.order.stars} ⭐ возвращены.`
        : `${tgEmoji('alert', '⚠️')} ${res.reason}`,
    );
    return true;
  }

  if (text.startsWith('/broadcast ')) {
    if (!hasPermission(staff, 'broadcast')) {
      await denyNoPerm(env, message.chat.id, 'Рассылки');
      return true;
    }
    const body = text.slice('/broadcast '.length).trim();
    if (!body) {
      await sendMessage(env.BOT_TOKEN, message.chat.id, 'Укажите текст рассылки после /broadcast.');
      return true;
    }
    const ids = await listAllUserIds(kv);
    let sent = 0;
    for (const id of ids) {
      try {
        await sendMessage(env.BOT_TOKEN, id, escapeHtml(body));
        sent += 1;
      } catch {
        // Пользователь заблокировал бота — пропускаем
      }
    }
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: 'Рассылка',
      target: `${sent}/${ids.length}`,
      details: body.slice(0, 60),
    });
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('check', '✅')} Рассылка завершена: доставлено ${sent} из ${ids.length}.`,
    );
    return true;
  }

  if (text === '/check_releases') {
    if (!hasPermission(staff, 'releases')) {
      await denyNoPerm(env, message.chat.id, 'Релизы');
      return true;
    }
    const summary = await onCheckReleases(true);
    await sendMessage(env.BOT_TOKEN, message.chat.id, summary);
    return true;
  }

  if (text === '/sync_commands') {
    if (!hasPermission(staff, 'manage_staff')) {
      await denyNoPerm(env, message.chat.id, 'Команда');
      return true;
    }
    if (typeof onSyncCommands === 'function') {
      await onSyncCommands();
    }
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('check', '✅')} Команды меню бота обновлены.`,
    );
    return true;
  }

  if (text.startsWith('/ban ')) {
    if (!hasPermission(staff, 'users')) {
      await denyNoPerm(env, message.chat.id, 'Поиск и баны');
      return true;
    }
    const rest = text.slice('/ban '.length).trim();
    const sp = rest.search(/\s/);
    const query = sp === -1 ? rest : rest.slice(0, sp);
    const reason = sp === -1 ? 'Нарушение правил' : rest.slice(sp + 1).trim();
    const targetUser = await findUserByQuery(kv, query);
    if (!targetUser) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Пользователь не найден.`,
      );
      return true;
    }
    const targetStaff = await resolveStaff(kv, targetUser.id, env);
    if (targetStaff && staff.rank <= targetStaff.rank) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('lock', '🔒')} Нельзя заблокировать сотрудника равного или выше вас.`,
      );
      return true;
    }
    targetUser.banned = { reason, by: staff.userId, at: Date.now() };
    await saveUser(kv, targetUser);
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: 'Заблокировал',
      target: targetUser.username ? `@${targetUser.username}` : targetUser.id,
      details: reason.slice(0, 60),
    });
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('lock', '🔒')} Пользователь <code>${targetUser.id}</code> заблокирован (${escapeHtml(reason)}).`,
    );
    return true;
  }

  if (text.startsWith('/unban ')) {
    if (!hasPermission(staff, 'users')) {
      await denyNoPerm(env, message.chat.id, 'Поиск и баны');
      return true;
    }
    const query = text.slice('/unban '.length).trim();
    const targetUser = await findUserByQuery(kv, query);
    if (!targetUser) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Пользователь не найден.`,
      );
      return true;
    }
    targetUser.banned = null;
    await saveUser(kv, targetUser);
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: 'Разблокировал',
      target: targetUser.username ? `@${targetUser.username}` : targetUser.id,
    });
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('check', '✅')} Пользователь <code>${targetUser.id}</code> разблокирован.`,
    );
    return true;
  }

  if (text.startsWith('/promo_create ')) {
    if (!hasPermission(staff, 'promos')) {
      await denyNoPerm(env, message.chat.id, 'Промокоды');
      return true;
    }
    const parts = text.slice('/promo_create '.length).trim().split(/\s+/).filter(Boolean);
    const [code, kind, arg3, arg4] = parts;
    const isFree = kind === 'free_standard' || kind === 'free_custom';
    const value = isFree ? 0 : arg3 || 0;
    const maxUses = isFree ? arg3 || 1 : arg4 || 1;
    const res = await createPromo(kv, {
      code,
      kind,
      value,
      maxUses,
      createdBy: staff.userId,
    });
    if (!res.ok) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
      );
      return true;
    }
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: `Создал промокод ${res.promo.code}`,
      details: formatPromoEffect(res.promo),
    });
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('check', '✅')} Промокод <code>${res.promo.code}</code> создан: ${escapeHtml(formatPromoEffect(res.promo))} (лимит: ${res.promo.maxUses}).`,
    );
    return true;
  }

  if (text.startsWith('/macro ')) {
    if (!hasPermission(staff, 'tickets')) {
      await denyNoPerm(env, message.chat.id, 'Тикеты');
      return true;
    }
    const parts = text
      .slice('/macro '.length)
      .split('|')
      .map((s) => s.trim());
    const [key, label, body] = parts;
    const res = await saveMacro(kv, { key, label: label || key, text: body });
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      res.ok
        ? `${tgEmoji('check', '✅')} Макрос <code>${escapeHtml(res.macro.key)}</code> сохранён.`
        : `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
    );
    return true;
  }

  return false;
}
