import { grantBadgeAndSync, moveBadgeToTopAndSync, ungrantBadgeAndSync } from './badge-admin.js';
import {
  renderCommunityHub,
  renderFaqArticle,
  renderFaqMenu,
  renderHandleBadgeLookup,
} from './community.js';
import { tgEmoji } from './emojis.js';
import { getReleaseSnapshot, uploadBadgeImageToGitHub } from './github.js';
import { handleGroupFunCallback } from './group-fun.js';
import {
  GROUP_ADMIN_COMMANDS,
  GROUP_USER_COMMANDS,
  ensureAllowedGroupOrLeave,
  handleGroupChatMemberUpdate,
  handleGroupEditedMessage,
  handleGroupMessage,
  handleGroupModCallback,
  handleMyChatMemberUpdate,
} from './group-mod.js';
import {
  deleteMacro,
  listMacros,
  renderAdminMacrosList,
  renderTicketMacrosMenu,
  saveMacro,
} from './macros.js';
import {
  computeDiscountedStars,
  createPromo,
  deletePromo,
  formatPromoEffect,
  listPromos,
  redeemPromo,
  renderAdminPromosList,
  renderPromoCreateMenu,
} from './promo.js';
import { OCTO_PLUGINS_SKILL_MD } from './skill-doc.js';
import {
  CUSTOM_BADGE_STARS,
  MAX_DESC_LEN,
  MAX_IMAGE_BYTES,
  MAX_TITLE_LEN,
  MIN_TITLE_LEN,
  REFUND_PRESETS,
  REVISION_PRESETS,
  STANDARD_BADGE_STARS,
  approveOrder,
  createOrder,
  getOrder,
  handlePreCheckoutQuery,
  handleSuccessfulPayment,
  listOrders,
  notifyModeratorsAboutOrder,
  pickBestPhotoFromMessage,
  rejectAndRefundOrder,
  requestOrderRevision,
  resubmitOrderForReview,
  saveOrder,
  sendOrderInvoice,
} from './shop.js';
import {
  STAFF_ROLES,
  appendAuditLog,
  canManageTarget,
  getAuditLog,
  getStaffKpi,
  hasPermission,
  incrementStaffKpi,
  listStaff,
  listStaffKpi,
  notifyStaff,
  removeStaff,
  resolveStaff,
  setStaffChatId,
  toggleStaffMute,
  toggleStaffPermission,
  updateTrackedStaffCards,
  upsertStaff,
} from './staff.js';
import {
  OS_LABELS,
  bindTikTokHandleOwner,
  deleteVerifyRequest,
  getTicket,
  getUser,
  listAllUserIds,
  listOpenTickets,
  listPendingVerifyRequests,
  listSubscribersForOs,
  saveTicket,
  saveUser,
  saveVerifyRequest,
  toggleNotifyOs,
  unbindTikTokHandleOwner,
} from './storage.js';
import {
  buildDossierView,
  claimTicket,
  closeTicket,
  findUserByQuery,
  handleAdminMessage,
  handleUserFeedbackMessage,
  promptFeedback,
  releaseTicket,
  sendAdminPanel,
  sendSupportReplyToUser,
} from './support.js';
import {
  answerCallbackQuery,
  deleteMyCommands,
  downloadTelegramFile,
  editRichMessage,
  getWebhookInfo,
  sendDocument,
  sendDocumentById,
  sendMessage,
  sendPhoto,
  sendRichMessage,
  setMyCommands,
  setWebhook,
} from './telegram.js';
import {
  fetchClientBadges,
  findBadgeMetaByTitle,
  parseTikTokHandle,
  resolveClientBadge,
  resolveClientBadges,
} from './tiktok.js';
import {
  escapeHtml,
  renderAdminBadgesList,
  renderAdminGrantRoleMenu,
  renderAdminIconPicker,
  renderAdminTickets,
  renderAiSkill,
  renderBadge,
  renderBroadcastConfirm,
  renderBroadcastTargetMenu,
  renderDocs,
  renderDownload,
  renderFeedbackMenu,
  renderHome,
  renderLinks,
  renderPlugins,
  renderPreReleases,
  renderRoles,
  renderSupport,
  renderTikTokAccount,
  richButtonsRow,
  richEmoji,
  richTable,
  richTitle,
} from './views.js';
import {
  renderModerationOrderCard,
  renderModerationOrdersQueue,
  renderRefundPresets,
  renderRevisionPresets,
  renderShopGiftMenu,
  renderShopHome,
  renderShopOrderPreview,
  renderUserOrderDetails,
  renderUserOrders,
} from './views-shop.js';
import {
  renderAuditLog,
  renderPendingVerifications,
  renderStaffKpiBoard,
  renderStaffList,
  renderStaffMemberCard,
  renderStaffPermissionsEditor,
  renderStaffRolePicker,
} from './views-staff.js';
import {
  equipWardrobeBadge,
  makeWardrobeBadgePrimary,
  renderWardrobeView,
  syncUserWardrobe,
  unequipWardrobeBadge,
} from './wardrobe.js';

const NOTIFY_STATE_KEY = 'state:last_notified_release';
const WEBHOOK_UPDATES_STATE_KEY = 'state:webhook_allowed_updates_v1';
const REQUIRED_WEBHOOK_UPDATES = [
  'message',
  'edited_message',
  'callback_query',
  'pre_checkout_query',
  'chat_member',
  'my_chat_member',
];

const webhookUpdatesEnsuredTokens = new Set();

export async function ensureWebhookAllowedUpdates(env, force = false) {
  if (!env?.BOT_TOKEN) return false;
  if (!force && webhookUpdatesEnsuredTokens.has(env.BOT_TOKEN)) return false;

  if (!force && env.BOT_KV) {
    const done = await env.BOT_KV.get(WEBHOOK_UPDATES_STATE_KEY);
    if (done === '1') {
      webhookUpdatesEnsuredTokens.add(env.BOT_TOKEN);
      return false;
    }
  }

  const info = await getWebhookInfo(env.BOT_TOKEN).catch(() => null);
  if (!info?.url) return false;

  const current = Array.isArray(info.allowed_updates) ? info.allowed_updates : [];
  const hasAll = REQUIRED_WEBHOOK_UPDATES.every((u) => current.includes(u));
  if (!hasAll) {
    await setWebhook(env.BOT_TOKEN, info.url, {
      allowed_updates: REQUIRED_WEBHOOK_UPDATES,
      ...(env.WEBHOOK_SECRET ? { secret_token: env.WEBHOOK_SECRET } : {}),
    }).catch(() => {});
  }

  webhookUpdatesEnsuredTokens.add(env.BOT_TOKEN);
  if (env.BOT_KV) {
    await env.BOT_KV.put(WEBHOOK_UPDATES_STATE_KEY, '1');
  }
  return !hasAll;
}

const BASE_USER_COMMANDS = [
  { command: 'start', description: 'Главное меню TikTok Octo' },
  { command: 'shop', description: 'Магазин значков (100 ⭐ / 250 ⭐)' },
  { command: 'wardrobe', description: 'Гардероб значков (надеть / снять / порядок)' },
  { command: 'top', description: 'Сообщество и топ коллекционеров' },
  { command: 'check', description: 'Проверить значки любого @username' },
  { command: 'promo', description: 'Активировать промокод' },
  { command: 'download', description: 'Установщики и уведомления о сборках' },
  { command: 'tiktok', description: 'Привязка и подтверждение TikTok' },
  { command: 'badge', description: 'Мой бейдж и роли' },
  { command: 'feedback', description: 'Обратиться в поддержку' },
  { command: 'help', description: 'Частые вопросы (FAQ)' },
  { command: 'agent', description: 'Гайд SKILL.md для ИИ-плагинов' },
  { command: 'cancel', description: 'Отменить текущее действие' },
];

export async function syncBotCommands(env) {
  await ensureWebhookAllowedUpdates(env, true).catch(() => {});
  await deleteMyCommands(env.BOT_TOKEN, { type: 'default' }).catch(() => {});
  await setMyCommands(env.BOT_TOKEN, BASE_USER_COMMANDS, {
    type: 'all_private_chats',
  }).catch(() => {});
  await setMyCommands(env.BOT_TOKEN, GROUP_USER_COMMANDS, {
    type: 'all_group_chats',
  }).catch(() => {});
  await setMyCommands(env.BOT_TOKEN, GROUP_ADMIN_COMMANDS, {
    type: 'all_chat_administrators',
  }).catch(() => {});
  const members = await listStaff(env.BOT_KV, env);
  for (const m of members) {
    const staffCmds = [
      ...BASE_USER_COMMANDS,
      { command: 'admin', description: 'Панель управления' },
    ];
    if (hasPermission(m, 'orders')) {
      staffCmds.push({ command: 'orders', description: 'Заказы значков на проверке' });
    }
    if (hasPermission(m, 'tickets')) {
      staffCmds.push({ command: 'tickets', description: 'Открытые тикеты поддержки' });
    }
    if (hasPermission(m, 'badges')) {
      staffCmds.push({ command: 'addbadge', description: 'Надеть значок поверх существующих' });
    }
    if (hasPermission(m, 'promos')) {
      staffCmds.push({ command: 'promo_create', description: 'Создать промокод' });
    }
    if (hasPermission(m, 'users')) {
      staffCmds.push({ command: 'find', description: 'Найти пользователя' });
      staffCmds.push({ command: 'ban', description: 'Заблокировать пользователя' });
      staffCmds.push({ command: 'unban', description: 'Разблокировать пользователя' });
    }
    if (hasPermission(m, 'manage_staff')) {
      staffCmds.push({ command: 'staff', description: 'Управление командой' });
    }
    await setMyCommands(env.BOT_TOKEN, staffCmds.slice(0, 100), {
      type: 'chat',
      chat_id: Number(m.userId) || m.userId,
    }).catch(() => {});
  }
}

async function checkAndNotifyReleases(env, forceRefresh = false) {
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  const snapshot = await getReleaseSnapshot(repo, env.BOT_KV, {
    forceRefresh,
    token: env.GITHUB_TOKEN,
  });
  if (snapshot.fallback) {
    return '⚠️ Не удалось получить релизы с GitHub.';
  }

  const { latest } = snapshot;
  const prev = (await env.BOT_KV.get(NOTIFY_STATE_KEY, 'json')) || {
    tag: null,
    notified: { windows: false, linux: false, macos: false },
  };

  if (prev.tag !== latest.tag) {
    prev.tag = latest.tag;
    prev.notified = { windows: false, linux: false, macos: false };
  }

  let totalSent = 0;
  const newlyReady = [];

  for (const os of ['windows', 'linux', 'macos']) {
    if (latest.assets[os]?.ready && !prev.notified[os]) {
      prev.notified[os] = true;
      newlyReady.push(os);
      const subscribers = await listSubscribersForOs(env.BOT_KV, os);
      const blocks = [
        richTitle(
          'bell',
          '🔔',
          `Готова сборка TikTok Octo ${latest.version} для ${OS_LABELS[os]}!`,
        ),
        { type: 'paragraph', text: 'Нажмите кнопку ниже, чтобы открыть загрузки.' },
        richButtonsRow([
          {
            text: `Скачать ${latest.version}`,
            icon: 'download',
            fallback: '📦',
            callback_data: 'menu:download',
            style: 'primary',
          },
        ]),
      ];

      for (const userId of subscribers) {
        try {
          await sendRichMessage(env.BOT_TOKEN, userId, { blocks });
          totalSent += 1;
        } catch {
          // Игнорируем недоступных пользователей
        }
      }
    }
  }

  await env.BOT_KV.put(NOTIFY_STATE_KEY, JSON.stringify(prev));

  if (newlyReady.length === 0) {
    return `✅ Проверено (${latest.version}): новых готовых сборок нет.`;
  }
  return `🔔 Отправлено уведомлений: ${totalSent} (ОС: ${newlyReady.map((o) => OS_LABELS[o]).join(', ')}).`;
}

async function resolveUserBadgeMeta(repo, kv, user) {
  const badgesConfig = await fetchClientBadges(repo, kv);
  if (!badgesConfig) return { badgeMeta: null, allBadges: [] };
  if (user.tiktok?.verified && user.tiktok?.handle) {
    const allBadges = resolveClientBadges(badgesConfig, user.tiktok.handle);
    if (allBadges.length > 0) {
      return { badgeMeta: allBadges[0], allBadges };
    }
  }
  return { badgeMeta: findBadgeMetaByTitle(badgesConfig, user.badge), allBadges: [] };
}

async function sendHomeView(env, user, chatId, msgId = null) {
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  const [snapshot, resolvedBadge, staffMember] = await Promise.all([
    getReleaseSnapshot(repo, env.BOT_KV, { token: env.GITHUB_TOKEN }),
    resolveUserBadgeMeta(repo, env.BOT_KV, user),
    resolveStaff(env.BOT_KV, user.id, env),
  ]);
  const view = renderHome(user, snapshot, resolvedBadge.badgeMeta, staffMember || false);
  if (msgId) {
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
  } else {
    await sendRichMessage(env.BOT_TOKEN, chatId, view.rich_message);
  }
}

async function openTikTokScreen(env, user, chatId, msgId = null) {
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  let clientBadges = [];
  if (user.tiktok?.handle) {
    const badgesConfig = await fetchClientBadges(repo, env.BOT_KV);
    clientBadges = resolveClientBadges(badgesConfig, user.tiktok.handle);
  }
  const view = renderTikTokAccount(user, clientBadges);
  if (msgId) {
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
  } else {
    await sendRichMessage(env.BOT_TOKEN, chatId, view.rich_message);
  }
}

async function sendBannedNotice(env, chatId, user) {
  if (!user?.banned) return false;
  const reason = user.banned.reason || 'Нарушение правил';
  await sendMessage(
    env.BOT_TOKEN,
    chatId,
    `${tgEmoji('lock', '🚫')} Доступ к этой функции ограничен. Причина: ${escapeHtml(reason)}`,
  );
  return true;
}

async function openWardrobeScreen(env, user, chatId, msgId = null) {
  const kv = env.BOT_KV;
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  if (!user.tiktok?.verified || !user.tiktok?.handle) {
    const rich = {
      blocks: [
        richTitle('lock', '🎒', 'Гардероб значков'),
        {
          type: 'paragraph',
          text: 'Чтобы управлять значками, сначала привяжите и подтвердите свой TikTok профиль.',
        },
        richButtonsRow([
          {
            text: 'Привязать TikTok',
            icon: 'key',
            fallback: '🔑',
            callback_data: 'menu:tiktok',
            style: 'primary',
          },
          {
            text: 'На главную',
            icon: 'home',
            fallback: '🏠',
            callback_data: 'menu:home',
          },
        ]),
      ],
    };
    if (msgId) {
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, rich);
    } else {
      await sendRichMessage(env.BOT_TOKEN, chatId, rich);
    }
    return;
  }
  const badgesConfig = await fetchClientBadges(repo, kv);
  const synced = await syncUserWardrobe(kv, user, badgesConfig);
  const view = renderWardrobeView(user, synced);
  if (msgId) {
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
  } else {
    await sendRichMessage(env.BOT_TOKEN, chatId, view.rich_message);
  }
}

async function resolveBroadcastRecipients(kv, env, target) {
  if (target === 'staff') {
    const members = await listStaff(kv, env);
    return {
      label: '🛡️ Только команде',
      ids: [...new Set(members.map((m) => String(m.userId)))],
    };
  }
  if (target === 'windows' || target === 'linux' || target === 'macos') {
    const ids = await listSubscribersForOs(kv, target);
    return { label: `Подписчики ${OS_LABELS[target] || target}`, ids };
  }
  if (target === 'tiktok') {
    const allIds = await listAllUserIds(kv);
    const ids = [];
    for (const id of allIds) {
      const u = await kv.get(`user:${id}`, 'json');
      if (u?.tiktok?.handle) ids.push(String(id));
    }
    return { label: '🔑 С привязанным TikTok', ids };
  }
  const ids = await listAllUserIds(kv);
  return { label: '👥 Всем пользователям', ids };
}

async function promptShopHandle(env, user, chatId, msgId = null) {
  user.state = 'shop_await_handle';
  await saveUser(env.BOT_KV, user);
  const isGift = Boolean(user.draftOrder?.isGift);
  const rich = {
    blocks: [
      richTitle(
        'key',
        '🔑',
        isGift ? 'Укажите TikTok профиль друга' : 'Укажите ваш TikTok профиль',
      ),
      {
        type: 'paragraph',
        text: isGift
          ? [
              'Отправьте TikTok username получателя подарка (например ',
              { type: 'code', text: '@vasya' },
              ') или ссылку на профиль — значок будет добавлен рядом с его существующими значками.',
            ]
          : [
              'Отправьте ваш username в TikTok (например ',
              { type: 'code', text: '@vasya' },
              ') или ссылку на профиль — именно рядом с ним в клиенте появится значок.',
            ],
      },
      richButtonsRow([
        {
          text: 'Отмена',
          icon: 'alert',
          fallback: '⚠️',
          callback_data: 'shop:cancel',
          style: 'danger',
        },
      ]),
    ],
  };
  if (msgId) {
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, rich);
  } else {
    await sendRichMessage(env.BOT_TOKEN, chatId, rich);
  }
}

async function promptShopGiftMessage(env, user, chatId, msgId = null) {
  user.state = 'shop_await_gift_msg';
  await saveUser(env.BOT_KV, user);
  const rich = {
    blocks: [
      richTitle('sparkle', '🎁', 'Поздравление для получателя'),
      {
        type: 'paragraph',
        text: [
          'Напишите короткое поздравление для ',
          { type: 'code', text: `@${user.draftOrder?.handle || ''}` },
          ' (до 160 символов) или пропустите этот шаг.',
        ],
      },
      richButtonsRow([
        {
          text: 'Пропустить поздравление',
          icon: 'check',
          fallback: '⏭️',
          callback_data: 'shop:skip_gift_msg',
          style: 'primary',
        },
        {
          text: 'Отмена',
          icon: 'alert',
          fallback: '⚠️',
          callback_data: 'shop:cancel',
          style: 'danger',
        },
      ]),
    ],
  };
  if (msgId) {
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, rich);
  } else {
    await sendRichMessage(env.BOT_TOKEN, chatId, rich);
  }
}

async function promptShopPhoto(env, user, chatId, msgId = null) {
  user.state = 'shop_await_photo';
  await saveUser(env.BOT_KV, user);
  const rich = {
    blocks: [
      richTitle('palette', '🎨', 'Шаг 2/3 · Картинка значка'),
      {
        type: 'paragraph',
        text: [
          'Отправьте квадратную картинку (фото или файл ',
          { type: 'code', text: 'PNG / JPEG / WebP / GIF' },
          ' до 256 КБ) для профиля ',
          { type: 'code', text: `@${user.draftOrder?.handle || ''}` },
          '. Она будет отображаться рядом с вашим ником у всех пользователей клиента.',
        ],
      },
      richButtonsRow([
        {
          text: 'Отмена',
          icon: 'alert',
          fallback: '⚠️',
          callback_data: 'shop:cancel',
          style: 'danger',
        },
      ]),
    ],
  };
  if (msgId) {
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, rich);
  } else {
    await sendRichMessage(env.BOT_TOKEN, chatId, rich);
  }
}

async function promptShopTitle(env, user, chatId, msgId = null) {
  user.state = 'shop_await_title';
  await saveUser(env.BOT_KV, user);
  const rich = {
    blocks: [
      richTitle('docs', '✏️', 'Шаг 3/3 · Название значка'),
      {
        type: 'paragraph',
        text: `Отправьте короткое название значка (${MIN_TITLE_LEN}–${MAX_TITLE_LEN} символов) — оно показывается при наведении и в карточке.`,
      },
      richButtonsRow([
        {
          text: 'Отмена',
          icon: 'alert',
          fallback: '⚠️',
          callback_data: 'shop:cancel',
          style: 'danger',
        },
      ]),
    ],
  };
  if (msgId) {
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, rich);
  } else {
    await sendRichMessage(env.BOT_TOKEN, chatId, rich);
  }
}

async function promptShopDesc(env, user, chatId) {
  user.state = 'shop_await_desc';
  await saveUser(env.BOT_KV, user);
  await sendRichMessage(env.BOT_TOKEN, chatId, {
    blocks: [
      richTitle('docs', '📝', 'Описание значка (необязательно)'),
      {
        type: 'paragraph',
        text: `Отправьте описание до ${MAX_DESC_LEN} символов (показывается в карточке при клике) или нажмите «Пропустить».`,
      },
      richButtonsRow([
        {
          text: 'Пропустить описание',
          icon: 'check',
          fallback: '✅',
          callback_data: 'shop:skip_desc',
          style: 'primary',
        },
        {
          text: 'Отмена',
          icon: 'alert',
          fallback: '⚠️',
          callback_data: 'shop:cancel',
          style: 'danger',
        },
      ]),
    ],
  });
}

async function handleTikTokInput(env, user, message) {
  const kv = env.BOT_KV;
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  const handle = parseTikTokHandle(message.text);

  if (!handle) {
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('alert', '⚠️')} Некорректный username. Отправьте ник в формате <code>@username</code> или ссылку <code>https://www.tiktok.com/@username</code> (или /cancel для отмены).`,
    );
    return;
  }

  if (user.tiktok?.handle && user.tiktok.handle !== handle) {
    await unbindTikTokHandleOwner(kv, user.tiktok.handle);
  }

  user.state = null;
  user.tiktok = {
    handle,
    nickname: null,
    verified: false,
    linkedAt: Date.now(),
  };

  await bindTikTokHandleOwner(kv, handle, user.id);

  const badgesConfig = await fetchClientBadges(repo, kv);
  const clientBadge = resolveClientBadge(badgesConfig, handle);
  await saveUser(kv, user);

  const view = renderTikTokAccount(user, clientBadge);
  await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
}

async function handleTikTokProof(env, user, message) {
  const kv = env.BOT_KV;
  if (!user.tiktok?.handle) {
    user.state = null;
    await saveUser(kv, user);
    await openTikTokScreen(env, user, message.chat.id);
    return;
  }

  const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;
  const hasDocImage =
    message.document && String(message.document.mime_type || '').startsWith('image/');
  const hasVideo = Boolean(message.video);

  if (!hasPhoto && !hasDocImage && !hasVideo) {
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, {
      blocks: [
        {
          type: 'paragraph',
          text: [
            richEmoji('alert', '⚠️'),
            ' Пожалуйста, прикрепите скриншот (фото или изображение файлом), где виден ваш профиль TikTok ',
            { type: 'code', text: `@${user.tiktok.handle}` },
            '. При необходимости добавьте комментарий подписью к фото.',
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: 'tiktok:cancel',
            style: 'danger',
          },
        ]),
      ],
    });
    return;
  }

  // Дополнительное фото из того же альбома пересылаем модераторам без дублирования карточки
  if (message.media_group_id && user.lastProofGroupId === message.media_group_id) {
    await notifyStaff(
      env,
      'verify',
      {
        blocks: [
          {
            type: 'paragraph',
            text: `Доп. скриншот подтверждения TikTok @${user.tiktok.handle} (${user.id})`,
          },
        ],
      },
      { mediaCopy: { fromChatId: message.chat.id, messageId: message.message_id } },
    );
    return;
  }

  user.state = null;
  user.lastProofGroupId = message.media_group_id || null;
  await saveUser(kv, user);

  const userDisplay = user.username ? `@${user.username}` : user.firstName;
  const caption = (message.caption || '').trim();
  await saveVerifyRequest(kv, {
    userId: user.id,
    username: user.username,
    firstName: user.firstName,
    handle: user.tiktok.handle,
    caption: caption.slice(0, 200),
    createdAt: Date.now(),
  });

  const rows = [
    ['Пользователь', `${userDisplay} (${user.id})`],
    [
      'TikTok',
      {
        type: 'url',
        text: `@${user.tiktok.handle}`,
        url: `https://www.tiktok.com/@${user.tiktok.handle}`,
      },
    ],
    ...(caption ? [['Комментарий', caption.slice(0, 200)]] : []),
  ];

  const blocks = [
    richTitle('key', '🔑', 'Заявка на подтверждение TikTok'),
    richTable(rows),
    richButtonsRow([
      {
        text: `Подтвердить @${user.tiktok.handle}`,
        icon: 'check',
        fallback: '✅',
        callback_data: `admin:tt_approve:${user.id}`,
        style: 'success',
      },
      {
        text: 'Отклонить',
        icon: 'alert',
        fallback: '⚠️',
        callback_data: `admin:tt_reject:${user.id}`,
        style: 'danger',
      },
    ]),
  ];

  await notifyStaff(
    env,
    'verify',
    { blocks },
    {
      mediaCopy: { fromChatId: message.chat.id, messageId: message.message_id },
      trackKey: `verify:${user.id}`,
    },
  );

  await sendRichMessage(env.BOT_TOKEN, message.chat.id, {
    blocks: [
      {
        type: 'paragraph',
        text: [
          richEmoji('check', '✅'),
          ` Заявка и скриншот для @${user.tiktok.handle} отправлены на проверку. Вы получите уведомление после подтверждения.`,
        ],
      },
      richButtonsRow([
        {
          text: 'Профиль TikTok',
          icon: 'key',
          fallback: '🔑',
          callback_data: 'menu:tiktok',
        },
        {
          text: 'На главную',
          icon: 'home',
          fallback: '🏠',
          callback_data: 'menu:home',
        },
      ]),
    ],
  });
}

async function handleCallbackQuery(env, query) {
  const kv = env.BOT_KV;
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  const from = query.from;
  const msg = query.message;
  const data = query.data || '';

  if (!msg) {
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('gmod:')) {
    await handleGroupModCallback(env, query);
    return;
  }

  if (data.startsWith('gfun:')) {
    if (
      (msg.chat?.type === 'group' || msg.chat?.type === 'supergroup') &&
      !(await ensureAllowedGroupOrLeave(env, msg.chat))
    ) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id).catch(() => {});
      return;
    }
    await handleGroupFunCallback(env, query);
    return;
  }

  const user = await getUser(kv, from.id, from);
  const staff = await resolveStaff(kv, from.id, env);
  const chatId = msg.chat.id;
  const msgId = msg.message_id;

  const denyCallback = async (permLabel = 'Нет доступа') => {
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: permLabel,
      show_alert: true,
    });
  };

  if (data.startsWith('menu:') && data !== 'menu:admin') {
    if (user.state || user.replyTargetTicketId) {
      user.state = null;
      user.replyTargetTicketId = null;
      await saveUser(kv, user);
    }
  }

  if (data === 'menu:home') {
    await sendHomeView(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'menu:download') {
    const snapshot = await getReleaseSnapshot(repo, kv, { token: env.GITHUB_TOKEN });
    const view = renderDownload(user, snapshot);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('notify:toggle:')) {
    const os = data.slice('notify:toggle:'.length);
    const updatedUser = await toggleNotifyOs(kv, user, os);
    const snapshot = await getReleaseSnapshot(repo, kv, { token: env.GITHUB_TOKEN });
    const view = renderDownload(updatedUser, snapshot);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    const enabled = updatedUser.notifyOs.includes(os);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: `${OS_LABELS[os] || os}: уведомления ${enabled ? 'включены' : 'выключены'}`,
    });
    return;
  }

  if (data === 'menu:prereleases') {
    const snapshot = await getReleaseSnapshot(repo, kv, { token: env.GITHUB_TOKEN });
    const view = renderPreReleases(snapshot);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'menu:badge') {
    const resolved = await resolveUserBadgeMeta(repo, kv, user);
    const view = renderBadge(user, resolved.badgeMeta, resolved.allBadges);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'menu:roles') {
    const badgesConfig = await fetchClientBadges(repo, kv);
    const view = renderRoles(badgesConfig);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'menu:support') {
    const view = renderSupport(repo);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'menu:links') {
    const view = renderLinks(repo);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'menu:docs') {
    const view = renderDocs(repo);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'menu:ai_skill') {
    const view = renderAiSkill(repo);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'docs:get_skill') {
    await sendDocument(
      env.BOT_TOKEN,
      chatId,
      'tiktok-octo-plugins-SKILL.md',
      OCTO_PLUGINS_SKILL_MD,
      'Гайд для ИИ-ассистентов по созданию плагинов TikTok Octo',
    );
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Файл SKILL.md отправлен' });
    return;
  }

  if (data === 'menu:plugins') {
    const view = renderPlugins(repo);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  // Гардероб значков
  if (data === 'menu:wardrobe') {
    await openWardrobeScreen(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('wardrobe:equip:')) {
    const uid = data.slice('wardrobe:equip:'.length);
    const res = await equipWardrobeBadge(env, user, uid);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    await openWardrobeScreen(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Значок надет!' });
    return;
  }

  if (data.startsWith('wardrobe:unequip:')) {
    const idx = Number.parseInt(data.slice('wardrobe:unequip:'.length), 10);
    const res = await unequipWardrobeBadge(env, user, idx);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    await openWardrobeScreen(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Убрано в гардероб' });
    return;
  }

  if (data.startsWith('wardrobe:top:')) {
    const idx = Number.parseInt(data.slice('wardrobe:top:'.length), 10);
    const res = await makeWardrobeBadgePrimary(env, user, idx);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    await openWardrobeScreen(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Сделан главным' });
    return;
  }

  // Сообщество, поиск по нику и FAQ
  if (data === 'menu:community') {
    const badgesConfig = await fetchClientBadges(repo, kv);
    const view = renderCommunityHub(badgesConfig);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'community:check_start') {
    user.state = 'community_await_check';
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('key', '🔎', 'Проверить значки пользователя'),
        {
          type: 'paragraph',
          text: [
            'Отправьте TikTok username (например ',
            { type: 'code', text: '@churros_dev' },
            ') или ссылку на профиль, чтобы увидеть его активные значки в клиенте.',
          ],
        },
        richButtonsRow([
          {
            text: 'Назад',
            icon: 'alert',
            fallback: '◀️',
            callback_data: 'menu:community',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'menu:faq') {
    const view = renderFaqMenu();
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('faq:topic:')) {
    const topicKey = data.slice('faq:topic:'.length);
    const view = renderFaqArticle(topicKey);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  // Промокоды (ввод пользователем)
  if (data === 'promo:enter') {
    if (user.banned) {
      await denyCallback(`Ограничен доступ: ${user.banned.reason || 'блокировка'}`);
      return;
    }
    user.state = 'promo_await_code';
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('sparkle', '🎟️', 'Активация промокода'),
        {
          type: 'paragraph',
          text: [
            'Отправьте промокод (например ',
            { type: 'code', text: 'OCTO50' },
            ') ответным сообщением — скидка сразу применится к следующему заказу в магазине.',
          ],
        },
        richButtonsRow([
          {
            text: 'Назад в магазин',
            icon: 'star',
            fallback: '⭐',
            callback_data: 'menu:shop',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  // Магазин значков за Telegram Stars
  if (data === 'menu:shop') {
    user.giftTargetHandle = null;
    await saveUser(kv, user);
    const view = renderShopHome(user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'shop:gift_menu') {
    if (user.banned) {
      await denyCallback(`Ограничен доступ: ${user.banned.reason || 'блокировка'}`);
      return;
    }
    const view = renderShopGiftMenu(user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('shop:gift_for:')) {
    if (user.banned) {
      await denyCallback(`Ограничен доступ: ${user.banned.reason || 'блокировка'}`);
      return;
    }
    const handle = parseTikTokHandle(data.slice('shop:gift_for:'.length));
    user.giftTargetHandle = handle || null;
    await saveUser(kv, user);
    const view = renderShopGiftMenu(user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: handle ? `Подарок для @${handle}` : 'Подарить значок',
    });
    return;
  }

  if (
    data === 'shop:buy:standard' ||
    data === 'shop:buy:custom' ||
    data === 'shop:gift:standard' ||
    data === 'shop:gift:custom'
  ) {
    if (user.banned) {
      await denyCallback(`Ограничен доступ: ${user.banned.reason || 'блокировка'}`);
      return;
    }
    const kind = data.endsWith(':custom') ? 'custom' : 'standard';
    const isGift = data.startsWith('shop:gift:');
    const baseStars = kind === 'custom' ? CUSTOM_BADGE_STARS : STANDARD_BADGE_STARS;
    const stars = computeDiscountedStars(baseStars, user.activePromo, kind);
    const applied = Boolean(user.activePromo && stars !== baseStars);
    const prefilledHandle = isGift ? user.giftTargetHandle || null : null;
    user.giftTargetHandle = null;
    user.draftOrder = {
      kind,
      stars,
      baseStars,
      promoCode: applied ? user.activePromo?.code || null : null,
      isGift,
      giftMessage: '',
      handle: prefilledHandle,
      title: null,
      description: '',
      photoFileId: null,
      photoIsDocument: false,
    };
    user.state = null;
    await saveUser(kv, user);

    if (prefilledHandle) {
      if (kind === 'standard') {
        await promptShopGiftMessage(env, user, chatId, msgId);
      } else {
        await promptShopPhoto(env, user, chatId, msgId);
      }
    } else if (!isGift && user.tiktok?.handle) {
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
        blocks: [
          richTitle(
            'star',
            '⭐',
            kind === 'custom' ? `Кастомный значок (${stars} ⭐)` : `Обычный значок (${stars} ⭐)`,
          ),
          {
            type: 'paragraph',
            text: [
              'Для какого профиля TikTok выдать значок? У вас привязан ',
              { type: 'code', text: `@${user.tiktok.handle}` },
              '.',
            ],
          },
          richButtonsRow([
            {
              text: `Использовать @${user.tiktok.handle}`,
              icon: 'check',
              fallback: '✅',
              callback_data: 'shop:use_my_tt',
              style: 'primary',
            },
          ]),
          richButtonsRow([
            {
              text: 'Указать другой @ник',
              icon: 'key',
              fallback: '🔑',
              callback_data: 'shop:enter_tt',
            },
            {
              text: 'Отмена',
              icon: 'alert',
              fallback: '⚠️',
              callback_data: 'shop:cancel',
              style: 'danger',
            },
          ]),
        ],
      });
    } else {
      await promptShopHandle(env, user, chatId, msgId);
    }
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'shop:use_my_tt') {
    if (!user.draftOrder || !user.tiktok?.handle) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Начните оформление заново',
        show_alert: true,
      });
      return;
    }
    user.draftOrder.handle = user.tiktok.handle;
    if (user.draftOrder.kind === 'standard') {
      if (user.draftOrder.isGift) {
        await promptShopGiftMessage(env, user, chatId, msgId);
      } else {
        user.state = null;
        await saveUser(kv, user);
        const view = renderShopOrderPreview(user.draftOrder);
        await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
      }
    } else {
      await promptShopPhoto(env, user, chatId, msgId);
    }
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'shop:enter_tt' || data === 'shop:edit_handle') {
    if (!user.draftOrder) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Сначала выберите значок',
        show_alert: true,
      });
      return;
    }
    await promptShopHandle(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'shop:edit_photo') {
    if (!user.draftOrder || user.draftOrder.kind !== 'custom') {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Нет активного черновика',
        show_alert: true,
      });
      return;
    }
    await promptShopPhoto(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'shop:edit_text') {
    if (!user.draftOrder || user.draftOrder.kind !== 'custom') {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Нет активного черновика',
        show_alert: true,
      });
      return;
    }
    await promptShopTitle(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'shop:skip_desc') {
    if (!user.draftOrder) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id);
      return;
    }
    user.draftOrder.description = '';
    if (user.draftOrder.isGift) {
      await promptShopGiftMessage(env, user, chatId, msgId);
    } else {
      user.state = null;
      await saveUser(kv, user);
      const view = renderShopOrderPreview(user.draftOrder);
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    }
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'shop:skip_gift_msg') {
    if (!user.draftOrder) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id);
      return;
    }
    user.draftOrder.giftMessage = '';
    user.state = null;
    await saveUser(kv, user);
    const view = renderShopOrderPreview(user.draftOrder);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'shop:pay') {
    if (user.banned) {
      await denyCallback(`Ограничен доступ: ${user.banned.reason || 'блокировка'}`);
      return;
    }
    const draft = user.draftOrder;
    if (
      !draft ||
      !draft.handle ||
      (draft.kind === 'custom' && (!draft.photoFileId || !draft.title))
    ) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Черновик заказа неполный. Заполните все поля.',
        show_alert: true,
      });
      return;
    }
    const isFreePromo = draft.stars === 0 && Boolean(draft.promoCode);
    const order = await createOrder(kv, {
      kind: draft.kind,
      stars: draft.stars,
      buyerId: user.id,
      buyerUsername: user.username,
      buyerName: user.firstName,
      handle: draft.handle,
      title: draft.title,
      description: draft.description,
      photoFileId: draft.photoFileId,
      photoIsDocument: draft.photoIsDocument,
      isGift: Boolean(draft.isGift),
      giftMessage: draft.giftMessage || '',
      promoCode: draft.promoCode || null,
      isFreePromo,
      status: isFreePromo ? 'pending_review' : 'awaiting_payment',
    });

    if (isFreePromo) {
      const ids = Array.isArray(user.orderIds) ? user.orderIds : [];
      if (!ids.includes(order.id)) ids.unshift(order.id);
      user.orderIds = ids.slice(0, 50);
      user.draftOrder = null;
      if (user.activePromo?.code === order.promoCode) {
        user.activePromo = null;
      }
      user.state = null;
      await saveUser(kv, user);

      const autoIssued =
        order.kind === 'standard' &&
        (await approveOrder(env, order.id, null, { auto: true, skipBuyerMessage: true })).ok;

      await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
        blocks: [
          richTitle(
            'check',
            '✅',
            autoIssued
              ? `Промокод применён — значок выдан!`
              : `Промокод применён — заказ #${order.id}`,
          ),
          {
            type: 'paragraph',
            text: autoIssued
              ? [
                  'Значок «Поддержал проект» для ',
                  { type: 'code', text: `@${order.handle}` },
                  ' сразу добавлен в ',
                  { type: 'code', text: 'badges.json' },
                  ' и скоро появится у всех пользователей TikTok Octo.',
                ]
              : [
                  'Бесплатный значок для ',
                  { type: 'code', text: `@${order.handle}` },
                  ' отправлен на быструю проверку модератору.',
                ],
          },
          richButtonsRow([
            {
              text: 'Мои заказы',
              icon: 'star',
              fallback: '⭐',
              callback_data: 'shop:my_orders',
              style: 'primary',
            },
            {
              text: 'На главную',
              icon: 'home',
              fallback: '🏠',
              callback_data: 'menu:home',
            },
          ]),
        ],
      });
      if (!autoIssued) {
        await notifyModeratorsAboutOrder(env, order);
      }
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: autoIssued
          ? `Значок по заказу #${order.id} выдан`
          : `Заказ #${order.id} отправлен на проверку`,
      });
      return;
    }

    await sendOrderInvoice(env, order);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: `Счёт #${order.id} отправлен` });
    return;
  }

  if (data === 'shop:cancel') {
    user.draftOrder = null;
    user.state = null;
    await saveUser(kv, user);
    const view = renderShopHome(user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Отменено' });
    return;
  }

  if (data === 'shop:my_orders') {
    const orders = await listOrders(kv, { buyerId: user.id, limit: 20 });
    const view = renderUserOrders(orders);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('shop:order_view:')) {
    const orderId = Number.parseInt(data.slice('shop:order_view:'.length), 10);
    const order = await getOrder(kv, orderId);
    if (!order || String(order.buyerId) !== String(user.id)) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Заказ не найден',
        show_alert: true,
      });
      return;
    }
    const view = renderUserOrderDetails(order);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('order:edit_photo:')) {
    const orderId = Number.parseInt(data.slice('order:edit_photo:'.length), 10);
    const order = await getOrder(kv, orderId);
    if (!order || String(order.buyerId) !== String(user.id) || order.status !== 'needs_revision') {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Заказ недоступен для правки',
        show_alert: true,
      });
      return;
    }
    user.state = 'order_rev_photo';
    user.editingOrderId = orderId;
    await saveUser(kv, user);
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${tgEmoji('palette', '🎨')} Пришлите новую картинку для заказа <b>#${orderId}</b> (или /cancel).`,
    );
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('order:edit_text:')) {
    const orderId = Number.parseInt(data.slice('order:edit_text:'.length), 10);
    const order = await getOrder(kv, orderId);
    if (!order || String(order.buyerId) !== String(user.id) || order.status !== 'needs_revision') {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Заказ недоступен для правки',
        show_alert: true,
      });
      return;
    }
    user.state = 'order_rev_text';
    user.editingOrderId = orderId;
    await saveUser(kv, user);
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${tgEmoji('docs', '✏️')} Отправьте новое название и (через <code>|</code>) описание для заказа <b>#${orderId}</b>.\nПример: <code>Легенда Octo | Лучший зритель</code>`,
    );
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('order:edit_handle:')) {
    const orderId = Number.parseInt(data.slice('order:edit_handle:'.length), 10);
    const order = await getOrder(kv, orderId);
    if (!order || String(order.buyerId) !== String(user.id) || order.status !== 'needs_revision') {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Заказ недоступен для правки',
        show_alert: true,
      });
      return;
    }
    user.state = 'order_rev_handle';
    user.editingOrderId = orderId;
    await saveUser(kv, user);
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${tgEmoji('key', '🔑')} Отправьте новый TikTok username для заказа <b>#${orderId}</b> (например <code>@vasya</code>).`,
    );
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('order:resubmit:')) {
    const orderId = Number.parseInt(data.slice('order:resubmit:'.length), 10);
    const res = await resubmitOrderForReview(env, orderId, user);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('check', '✅', `Заказ #${orderId} отправлен на повторную проверку`),
        {
          type: 'paragraph',
          text: 'Модераторы получили обновлённый заказ и рассмотрят его в ближайшее время.',
        },
        richButtonsRow([
          {
            text: 'Мои заказы',
            icon: 'docs',
            fallback: '📖',
            callback_data: 'shop:my_orders',
          },
          {
            text: 'На главную',
            icon: 'home',
            fallback: '🏠',
            callback_data: 'menu:home',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Отправлено на проверку' });
    return;
  }

  // Профиль TikTok
  if (data === 'menu:tiktok') {
    await openTikTokScreen(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'tiktok:link') {
    user.state = 'awaiting_tiktok_handle';
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('key', '🔑', 'Привязка TikTok аккаунта'),
        {
          type: 'paragraph',
          text: [
            'Отправьте ваш username в TikTok (например ',
            { type: 'code', text: '@churros_dev' },
            ') или ссылку на профиль.\nДля отмены нажмите кнопку ниже.',
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: 'tiktok:cancel',
            style: 'danger',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'tiktok:cancel') {
    user.state = null;
    user.lastProofGroupId = null;
    await saveUser(kv, user);
    await openTikTokScreen(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Отменено' });
    return;
  }

  if (data === 'tiktok:request_verify') {
    if (user.banned) {
      await denyCallback(`Ограничен доступ: ${user.banned.reason || 'блокировка'}`);
      return;
    }
    if (!user.tiktok?.handle) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Сначала привяжите аккаунт',
        show_alert: true,
      });
      return;
    }
    if (user.tiktok.verified) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Аккаунт уже подтверждён' });
      return;
    }

    user.state = 'awaiting_tiktok_proof';
    user.lastProofGroupId = null;
    await saveUser(kv, user);

    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('check', '✅', 'Подтверждение профиля TikTok'),
        {
          type: 'paragraph',
          text: [
            'Пришлите скриншот (фото или картинку файлом) вашего профиля ',
            { type: 'code', text: `@${user.tiktok.handle}` },
            ' — например, экран ',
            { type: 'bold', text: '«Изменить профиль»' },
            ' в приложении TikTok или открытую сессию в клиенте TikTok Octo.\n\n',
            'Можно прикрепить несколько фото и добавить подпись с комментарием.',
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: 'tiktok:cancel',
            style: 'danger',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'tiktok:sync_badge') {
    if (!user.tiktok?.handle || !user.tiktok?.verified) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Сначала подтвердите владение аккаунтом',
        show_alert: true,
      });
      return;
    }
    const badgesConfig = await fetchClientBadges(repo, kv);
    const clientBadge = resolveClientBadge(badgesConfig, user.tiktok.handle);
    if (!clientBadge) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Для вашего профиля пока нет бейджа в badges.json',
        show_alert: true,
      });
      return;
    }
    user.badge = clientBadge.title;
    user.badgeIcon = clientBadge.icon || null;
    user.badgeDescription = clientBadge.description || null;
    await saveUser(kv, user);
    await openTikTokScreen(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: `Бейдж обновлён: ${clientBadge.title}`,
    });
    return;
  }

  if (data === 'tiktok:unlink') {
    if (user.tiktok?.handle) {
      await unbindTikTokHandleOwner(kv, user.tiktok.handle);
    }
    user.tiktok = null;
    user.state = null;
    await saveUser(kv, user);
    await openTikTokScreen(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'TikTok аккаунт отвязан' });
    return;
  }

  // Верификация TikTok модератором/админом
  if (data.startsWith('admin:tt_approve:')) {
    if (!hasPermission(staff, 'verify')) {
      await denyCallback('Нет права на верификацию TikTok');
      return;
    }
    const targetId = data.slice('admin:tt_approve:'.length);
    const targetUser = await getUser(kv, targetId);
    if (!targetUser.tiktok?.handle) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'У пользователя нет привязанного TikTok',
        show_alert: true,
      });
      return;
    }
    targetUser.tiktok.verified = true;
    await bindTikTokHandleOwner(kv, targetUser.tiktok.handle, targetId);
    const badgesConfig = await fetchClientBadges(repo, kv);
    const clientBadge = resolveClientBadge(badgesConfig, targetUser.tiktok.handle);
    if (clientBadge) {
      targetUser.badge = clientBadge.title;
      targetUser.badgeIcon = clientBadge.icon || null;
      targetUser.badgeDescription = clientBadge.description || null;
    }
    await saveUser(kv, targetUser);
    await deleteVerifyRequest(kv, targetId);

    const reviewerName = staff.username ? `@${staff.username}` : staff.firstName || staff.userId;
    await incrementStaffKpi(kv, staff.userId, 'verificationsReviewed');
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: reviewerName,
      action: 'Подтвердил TikTok',
      target: `@${targetUser.tiktok.handle}`,
    });

    const resultCard = {
      blocks: [
        {
          type: 'paragraph',
          text: [
            richEmoji('check', '✅'),
            ` Подтверждён TikTok @${targetUser.tiktok.handle} для ${targetId} (${reviewerName})`,
            ...(clientBadge ? [` · бейдж: ${clientBadge.title}`] : []),
          ],
        },
        ...(hasPermission(staff, 'badges')
          ? [
              richButtonsRow([
                {
                  text: `Выдать бейдж @${targetUser.tiktok.handle}`,
                  icon: 'star',
                  fallback: '⭐',
                  callback_data: `admin:grant_for:${targetUser.tiktok.handle}`,
                  style: 'primary',
                },
              ]),
            ]
          : []),
      ],
    };

    await editRichMessage(env.BOT_TOKEN, chatId, msgId, resultCard);
    await updateTrackedStaffCards(env, `verify:${targetId}`, resultCard);

    await sendMessage(
      env.BOT_TOKEN,
      targetId,
      `${tgEmoji('check', '✅')} Ваш TikTok аккаунт @${escapeHtml(targetUser.tiktok.handle)} подтверждён!` +
        (clientBadge
          ? `\n${tgEmoji('star', '⭐')} Применён бейдж: <b>${escapeHtml(clientBadge.title)}</b>`
          : ''),
    ).catch(() => {});
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Аккаунт подтверждён' });
    return;
  }

  if (data.startsWith('admin:tt_reject:')) {
    if (!hasPermission(staff, 'verify')) {
      await denyCallback('Нет права на верификацию TikTok');
      return;
    }
    const targetId = data.slice('admin:tt_reject:'.length);
    await deleteVerifyRequest(kv, targetId);

    const reviewerName = staff.username ? `@${staff.username}` : staff.firstName || staff.userId;
    await incrementStaffKpi(kv, staff.userId, 'verificationsReviewed');
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: reviewerName,
      action: 'Отклонил TikTok',
      target: String(targetId),
    });

    const resultCard = {
      blocks: [
        {
          type: 'paragraph',
          text: [
            richEmoji('alert', '⚠️'),
            ` Заявка на привязку TikTok для ${targetId} отклонена (${reviewerName}).`,
          ],
        },
      ],
    };
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, resultCard);
    await updateTrackedStaffCards(env, `verify:${targetId}`, resultCard);

    await sendRichMessage(env.BOT_TOKEN, targetId, {
      blocks: [
        {
          type: 'paragraph',
          text: [
            richEmoji('alert', '⚠️'),
            ' Заявка на подтверждение TikTok отклонена модератором. Убедитесь, что на скриншоте чётко виден ваш @username и экран редактирования профиля, и попробуйте снова.',
          ],
        },
        richButtonsRow([
          {
            text: 'Отправить заново',
            icon: 'check',
            fallback: '✅',
            callback_data: 'tiktok:request_verify',
            style: 'primary',
          },
        ]),
      ],
    }).catch(() => {});
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Отклонено' });
    return;
  }

  // Модерация заказов Stars
  if (data.startsWith('admin:orders:')) {
    if (!hasPermission(staff, 'orders')) {
      await denyCallback('Нет права на модерацию заказов');
      return;
    }
    const [, , filter = 'pending_review', pageRaw = '0'] = data.split(':');
    const all = await listOrders(kv, { status: filter, limit: 100 });
    const perPage = 8;
    const totalPages = Math.max(1, Math.ceil(all.length / perPage));
    const page = Math.max(0, Math.min(totalPages - 1, Number.parseInt(pageRaw, 10) || 0));
    const slice = all.slice(page * perPage, (page + 1) * perPage);
    const view = renderModerationOrdersQueue(slice, filter, page, totalPages);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('order:view:')) {
    if (!hasPermission(staff, 'orders')) {
      await denyCallback('Нет права на просмотр заказов');
      return;
    }
    const orderId = Number.parseInt(data.slice('order:view:'.length), 10);
    const order = await getOrder(kv, orderId);
    if (!order) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Заказ не найден',
        show_alert: true,
      });
      return;
    }
    if (order.kind === 'custom' && order.photoFileId) {
      const caption = `Картинка заказа #${order.id} (@${order.handle})`;
      if (order.photoIsDocument) {
        await sendDocumentById(env.BOT_TOKEN, chatId, order.photoFileId, { caption }).catch(
          () => {},
        );
      } else {
        await sendPhoto(env.BOT_TOKEN, chatId, order.photoFileId, { caption }).catch(() => {});
      }
      const view = renderModerationOrderCard(order);
      await sendRichMessage(env.BOT_TOKEN, chatId, view.rich_message);
    } else {
      const view = renderModerationOrderCard(order);
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    }
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('order:approve:')) {
    if (!hasPermission(staff, 'orders')) {
      await denyCallback('Нет права на одобрение заказов');
      return;
    }
    const orderId = Number.parseInt(data.slice('order:approve:'.length), 10);
    const res = await approveOrder(env, orderId, staff);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    const view = renderModerationOrderCard(res.order);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: `Заказ #${orderId} одобрен` });
    return;
  }

  if (data.startsWith('order:revision:')) {
    if (!hasPermission(staff, 'orders')) {
      await denyCallback('Нет права на модерацию заказов');
      return;
    }
    const orderId = Number.parseInt(data.slice('order:revision:'.length), 10);
    user.state = 'staff_await_revision_note';
    user.pendingReviewOrderId = orderId;
    await saveUser(kv, user);
    const view = renderRevisionPresets(orderId);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('order:rev_preset:')) {
    if (!hasPermission(staff, 'orders')) {
      await denyCallback('Нет доступа');
      return;
    }
    const parts = data.split(':');
    const orderId = Number.parseInt(parts[2], 10);
    const idx = Number.parseInt(parts[3], 10);
    const note = REVISION_PRESETS[idx] || REVISION_PRESETS[0];
    user.state = null;
    user.pendingReviewOrderId = null;
    await saveUser(kv, user);

    const res = await requestOrderRevision(env, orderId, staff, note);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    const view = renderModerationOrderCard(res.order);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Отправлено на правку' });
    return;
  }

  if (data.startsWith('order:reject_refund:')) {
    if (!hasPermission(staff, 'orders') && !hasPermission(staff, 'refund')) {
      await denyCallback('Нет права на отклонение и возврат');
      return;
    }
    const orderId = Number.parseInt(data.slice('order:reject_refund:'.length), 10);
    user.state = 'staff_await_refund_note';
    user.pendingReviewOrderId = orderId;
    await saveUser(kv, user);
    const view = renderRefundPresets(orderId);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('order:ref_preset:')) {
    if (!hasPermission(staff, 'orders') && !hasPermission(staff, 'refund')) {
      await denyCallback('Нет доступа');
      return;
    }
    const parts = data.split(':');
    const orderId = Number.parseInt(parts[2], 10);
    const idx = Number.parseInt(parts[3], 10);
    const note = REFUND_PRESETS[idx] || REFUND_PRESETS[0];
    user.state = null;
    user.pendingReviewOrderId = null;
    await saveUser(kv, user);

    const res = await rejectAndRefundOrder(env, orderId, staff, note);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    const view = renderModerationOrderCard(res.order);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Stars возвращены' });
    return;
  }

  // Управление командой (админы и модераторы)
  if (data === 'staff:list') {
    if (!staff) {
      await denyCallback();
      return;
    }
    const members = await listStaff(kv, env);
    const view = renderStaffList(members, staff);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'staff:add_start') {
    if (!hasPermission(staff, 'manage_staff')) {
      await denyCallback('Нет права управлять командой');
      return;
    }
    user.state = 'staff_await_add_target';
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('sparkle', '✨', 'Добавить админа или модератора'),
        {
          type: 'paragraph',
          text: [
            'Отправьте Telegram ID, ',
            { type: 'code', text: '@username' },
            ' или перешлите любое сообщение от пользователя (он должен хотя бы раз открыть бота).',
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: 'staff:list',
            style: 'danger',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('staff:view:')) {
    if (!staff) {
      await denyCallback();
      return;
    }
    const targetId = data.slice('staff:view:'.length);
    const target = await resolveStaff(kv, targetId, env);
    if (!target) {
      if (!hasPermission(staff, 'manage_staff')) {
        await denyCallback('Сотрудник не найден');
        return;
      }
      const targetUser = await getUser(kv, targetId);
      const label = targetUser.username
        ? `@${targetUser.username}`
        : targetUser.firstName || targetId;
      const view = renderStaffRolePicker(targetId, label, staff);
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
      await answerCallbackQuery(env.BOT_TOKEN, query.id);
      return;
    }
    const kpi = await getStaffKpi(kv, targetId);
    const view = renderStaffMemberCard(target, staff, kpi);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('staff:set_role:')) {
    if (!hasPermission(staff, 'manage_staff')) {
      await denyCallback('Нет права управлять командой');
      return;
    }
    const parts = data.split(':');
    const targetId = parts[2];
    const roleKey = parts[3];
    const existingTarget = await resolveStaff(kv, targetId, env);
    if (
      (existingTarget && !canManageTarget(staff, existingTarget)) ||
      !canManageTarget(staff, roleKey)
    ) {
      await denyCallback('Нельзя менять роль сотрудника равного или выше вас');
      return;
    }
    const targetUser = await getUser(kv, targetId);
    const res = await upsertStaff(kv, {
      userId: targetId,
      role: roleKey,
      addedBy: staff.userId,
      username: targetUser.username,
      firstName: targetUser.firstName,
    });
    if (!res.ok) {
      await denyCallback(res.reason);
      return;
    }
    const roleMeta = STAFF_ROLES[roleKey];
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: `Назначил роль ${roleMeta.shortLabel}`,
      target: targetUser.username ? `@${targetUser.username}` : targetId,
    });
    await sendMessage(
      env.BOT_TOKEN,
      targetId,
      `${tgEmoji('shield', '🛡️')} Вам назначена роль в TikTok Octo: <b>${escapeHtml(roleMeta.label)}</b>.\nОткройте /admin для доступа к панели.`,
    ).catch(() => {});
    const updatedTarget = await resolveStaff(kv, targetId, env);
    const kpi = await getStaffKpi(kv, targetId);
    const view = renderStaffMemberCard(updatedTarget, staff, kpi);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: `Назначено: ${roleMeta.shortLabel}`,
    });
    return;
  }

  if (data.startsWith('staff:perms:')) {
    if (!hasPermission(staff, 'manage_staff')) {
      await denyCallback('Нет доступа');
      return;
    }
    const targetId = data.slice('staff:perms:'.length);
    const target = await resolveStaff(kv, targetId, env);
    if (!target || !canManageTarget(staff, target)) {
      await denyCallback('Нельзя редактировать права этого сотрудника');
      return;
    }
    const view = renderStaffPermissionsEditor(target);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('staff:toggle_perm:')) {
    if (!hasPermission(staff, 'manage_staff')) {
      await denyCallback('Нет доступа');
      return;
    }
    const parts = data.split(':');
    const targetId = parts[2];
    const permKey = parts[3];
    const target = await resolveStaff(kv, targetId, env);
    if (!target || !canManageTarget(staff, target)) {
      await denyCallback('Недостаточно прав');
      return;
    }
    const updated = await toggleStaffPermission(kv, targetId, permKey, env);
    if (!updated) {
      await denyCallback('Не удалось изменить право');
      return;
    }
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: `Изменил право ${permKey}`,
      target: updated.username ? `@${updated.username}` : targetId,
    });
    const view = renderStaffPermissionsEditor(updated);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('staff:remove:')) {
    if (!hasPermission(staff, 'manage_staff')) {
      await denyCallback('Нет доступа');
      return;
    }
    const targetId = data.slice('staff:remove:'.length);
    const target = await resolveStaff(kv, targetId, env);
    if (!target || !canManageTarget(staff, target)) {
      await denyCallback('Нельзя снять этого сотрудника');
      return;
    }
    await removeStaff(kv, targetId);
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: 'Снял с должности',
      target: target.username ? `@${target.username}` : targetId,
    });
    const members = await listStaff(kv, env);
    const view = renderStaffList(members, staff);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Сотрудник снят' });
    return;
  }

  if (data === 'staff:toggle_mute') {
    if (!staff) {
      await denyCallback();
      return;
    }
    const updated = await toggleStaffMute(kv, staff.userId, env);
    await sendAdminPanel(env, chatId, msgId, updated);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: updated?.muted ? 'Уведомления отключены' : 'Уведомления включены',
    });
    return;
  }

  if (data.startsWith('staff:dossier:')) {
    if (!hasPermission(staff, 'users')) {
      await denyCallback('Нет права на просмотр досье');
      return;
    }
    const targetId = data.slice('staff:dossier:'.length);
    const targetUser = await getUser(kv, targetId);
    const view = await buildDossierView(env, targetUser, staff);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'admin:find_start') {
    if (!hasPermission(staff, 'users')) {
      await denyCallback('Нет права на поиск');
      return;
    }
    user.state = 'staff_await_find_query';
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('key', '🔎', 'Поиск пользователя'),
        {
          type: 'paragraph',
          text: [
            'Отправьте Telegram ID, ',
            { type: 'code', text: '@tg_username' },
            ' или TikTok ',
            { type: 'code', text: '@handle' },
            ' для открытия карточки пользователя.',
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: 'admin:cancel',
            style: 'danger',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'admin:audit') {
    if (!hasPermission(staff, 'audit')) {
      await denyCallback('Нет доступа к журналу аудита');
      return;
    }
    const entries = await getAuditLog(kv, 15);
    const view = renderAuditLog(entries);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('staff:ban:') || data.startsWith('staff:unban:')) {
    if (!hasPermission(staff, 'users')) {
      await denyCallback('Нет права на блокировку пользователей');
      return;
    }
    const isBan = data.startsWith('staff:ban:');
    const targetId = data.slice((isBan ? 'staff:ban:' : 'staff:unban:').length);
    const targetUser = await getUser(kv, targetId);
    const targetStaff = await resolveStaff(kv, targetId, env);
    if (isBan && targetStaff && staff.rank <= targetStaff.rank) {
      await denyCallback('Нельзя заблокировать сотрудника равного или выше вас');
      return;
    }
    targetUser.banned = isBan
      ? { reason: 'Заблокирован модератором', by: staff.userId, at: Date.now() }
      : null;
    await saveUser(kv, targetUser);
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: isBan ? 'Заблокировал' : 'Разблокировал',
      target: targetUser.username ? `@${targetUser.username}` : targetId,
    });
    const view = await buildDossierView(env, targetUser, staff);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: isBan ? 'Пользователь заблокирован' : 'Пользователь разблокирован',
    });
    return;
  }

  if (data === 'admin:kpi') {
    if (!hasPermission(staff, 'audit')) {
      await denyCallback('Нет доступа к KPI команды');
      return;
    }
    const rows = await listStaffKpi(kv, env);
    const view = renderStaffKpiBoard(rows);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'admin:promos') {
    if (!hasPermission(staff, 'promos')) {
      await denyCallback('Нет права управлять промокодами');
      return;
    }
    const promos = await listPromos(kv);
    const view = renderAdminPromosList(promos);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'promo:create_start') {
    if (!hasPermission(staff, 'promos')) {
      await denyCallback('Нет права создавать промокоды');
      return;
    }
    user.state = 'awaiting_promo_create';
    await saveUser(kv, user);
    const view = renderPromoCreateMenu();
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('promo:delete:')) {
    if (!hasPermission(staff, 'promos')) {
      await denyCallback('Нет права удалять промокоды');
      return;
    }
    const code = data.slice('promo:delete:'.length);
    await deletePromo(kv, code);
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: `Удалил промокод ${code}`,
    });
    const promos = await listPromos(kv);
    const view = renderAdminPromosList(promos);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: `Удалён: ${code}` });
    return;
  }

  if (data === 'admin:macros') {
    if (!hasPermission(staff, 'tickets')) {
      await denyCallback('Нет доступа к макросам');
      return;
    }
    const macros = await listMacros(kv);
    const view = renderAdminMacrosList(macros);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'macro:create_start') {
    if (!hasPermission(staff, 'tickets')) {
      await denyCallback('Нет доступа к макросам');
      return;
    }
    user.state = 'awaiting_macro_create';
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('sparkle', '⚡', 'Добавить быстрый макрос'),
        {
          type: 'paragraph',
          text: [
            'Отправьте строку в формате:\n',
            { type: 'code', text: 'ключ | Короткое название | Полный текст ответа' },
            '\nНапример:\n',
            {
              type: 'code',
              text: 'logs | Пришлите логи | Откройте ~/.config/tiktok-octo/logs и отправьте файл сюда.',
            },
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: 'admin:macros',
            style: 'danger',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('macro:delete:')) {
    if (!hasPermission(staff, 'tickets')) {
      await denyCallback('Нет доступа к макросам');
      return;
    }
    const key = data.slice('macro:delete:'.length);
    await deleteMacro(kv, key);
    const macros = await listMacros(kv);
    const view = renderAdminMacrosList(macros);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Макрос удалён' });
    return;
  }

  if (data === 'admin:verifications') {
    if (!hasPermission(staff, 'verify')) {
      await denyCallback('Нет права на верификацию TikTok');
      return;
    }
    const reqs = await listPendingVerifyRequests(kv, 20);
    const view = renderPendingVerifications(reqs);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'admin:sync_commands') {
    if (!hasPermission(staff, 'manage_staff')) {
      await denyCallback('Нет доступа');
      return;
    }
    await syncBotCommands(env);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: 'Команды меню Telegram обновлены!',
      show_alert: true,
    });
    return;
  }

  // Выдача / снятие бейджей вручную
  if (data === 'admin:grant_start') {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права выдавать бейджи');
      return;
    }
    user.state = 'awaiting_admin_grant_handle';
    user.grantTargetHandle = null;
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('star', '⭐', 'Выдать бейдж на GitHub'),
        {
          type: 'paragraph',
          text: [
            'Отправьте TikTok username (например ',
            { type: 'code', text: '@vasya' },
            '), чтобы выбрать роль и сразу отправить обновление в ',
            { type: 'code', text: 'src/main/badges.json' },
            '.',
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: 'admin:cancel',
            style: 'danger',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('admin:grant_for:')) {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права выдавать бейджи');
      return;
    }
    const targetHandle = parseTikTokHandle(data.slice('admin:grant_for:'.length));
    if (!targetHandle) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Некорректный ник',
        show_alert: true,
      });
      return;
    }
    user.state = null;
    user.grantTargetHandle = targetHandle;
    if (!user.grantMode) user.grantMode = 'append';
    await saveUser(kv, user);
    const badgesConfig = await fetchClientBadges(repo, kv);
    const view = renderAdminGrantRoleMenu(badgesConfig, targetHandle, user.grantMode);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'admin:grant_mode_toggle') {
    if (!hasPermission(staff, 'badges') || !user.grantTargetHandle) {
      await denyCallback();
      return;
    }
    user.grantMode = user.grantMode === 'replace' ? 'append' : 'replace';
    await saveUser(kv, user);
    const badgesConfig = await fetchClientBadges(repo, kv);
    const view = renderAdminGrantRoleMenu(badgesConfig, user.grantTargetHandle, user.grantMode);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: user.grantMode === 'append' ? 'Режим: добавить рядом' : 'Режим: заменить текущие',
    });
    return;
  }

  if (data.startsWith('admin:grant_role:')) {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права выдавать бейджи');
      return;
    }
    const roleKey = data.slice('admin:grant_role:'.length);
    const targetHandle = user.grantTargetHandle;
    if (!targetHandle) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Сначала выберите @username',
        show_alert: true,
      });
      return;
    }

    const mode = user.grantMode || 'append';
    const res = await grantBadgeAndSync({ env, handle: targetHandle, role: roleKey, mode });
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: res.reason,
        show_alert: true,
      });
      return;
    }

    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: `Выдал роль ${res.title}`,
      target: `@${res.handle}`,
    });

    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('check', '✅', `Бейдж отправлен на GitHub`),
        richTable([
          ['Профиль', `@${res.handle}`],
          ['Бейдж', res.title],
          ['Запись', { type: 'code', text: JSON.stringify(res.entry) }],
        ]),
        richButtonsRow([
          {
            text: 'Открыть коммит на GitHub',
            icon: 'code',
            fallback: '💻',
            url: res.commitUrl,
            style: 'primary',
          },
        ]),
        richButtonsRow([
          {
            text: 'Выдать ещё',
            icon: 'star',
            fallback: '⭐',
            callback_data: 'admin:grant_start',
          },
          {
            text: 'На главную',
            icon: 'home',
            fallback: '🏠',
            callback_data: 'menu:home',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: `Выдан: ${res.title}` });
    return;
  }

  if (data.startsWith('admin:badge_top:')) {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права менять порядок бейджей');
      return;
    }
    const parts = data.split(':');
    const targetHandle = parseTikTokHandle(parts[2]);
    const idx = Number.parseInt(parts[3], 10);
    const res = await moveBadgeToTopAndSync({ env, handle: targetHandle, index: idx });
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: `Сделал главным бейдж #${idx + 1}`,
      target: `@${res.handle}`,
    });
    const view = renderAdminGrantRoleMenu(res.badgesConfig, res.handle, user.grantMode || 'append');
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Бейдж сделан главным' });
    return;
  }

  if (data.startsWith('admin:ungrant_idx:')) {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права снимать бейджи');
      return;
    }
    const parts = data.split(':');
    const targetHandle = parseTikTokHandle(parts[2]);
    const idx = Number.parseInt(parts[3], 10);
    const res = await ungrantBadgeAndSync({ env, handle: targetHandle, index: idx });
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: `Снял бейдж #${idx + 1}`,
      target: `@${res.handle}`,
    });
    const view = renderAdminGrantRoleMenu(res.badgesConfig, res.handle, user.grantMode || 'append');
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Бейдж снят' });
    return;
  }

  if (data.startsWith('admin:ungrant:')) {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права снимать бейджи');
      return;
    }
    const targetHandle = parseTikTokHandle(data.slice('admin:ungrant:'.length));
    const res = await ungrantBadgeAndSync({ env, handle: targetHandle });
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: 'Снял все бейджи',
      target: `@${res.handle}`,
    });
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('lock', '🔒', `Бейджи сняты с @${res.handle}`),
        richButtonsRow([
          {
            text: 'Открыть коммит на GitHub',
            icon: 'code',
            fallback: '💻',
            url: res.commitUrl,
          },
          {
            text: 'На главную',
            icon: 'home',
            fallback: '🏠',
            callback_data: 'menu:home',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Бейдж снят' });
    return;
  }

  if (data === 'menu:admin' || data === 'admin:cancel') {
    if (!staff) {
      await denyCallback();
      return;
    }
    user.state = null;
    user.pendingReviewOrderId = null;
    await saveUser(kv, user);
    await sendAdminPanel(env, chatId, msgId, staff);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'admin:tickets_list' || data.startsWith('admin:tickets:')) {
    if (!hasPermission(staff, 'tickets')) {
      await denyCallback('Нет права на тикеты');
      return;
    }
    let filter = 'all';
    let page = 0;
    if (data.startsWith('admin:tickets:')) {
      const parts = data.split(':');
      filter = parts[2] || 'all';
      page = Number.parseInt(parts[3] || '0', 10) || 0;
    }
    const allTickets = await listOpenTickets(kv, {
      limit: 100,
      filter,
      assigneeId: staff.userId,
    });
    const perPage = 5;
    const totalPages = Math.max(1, Math.ceil(allTickets.length / perPage));
    const safePage = Math.max(0, Math.min(totalPages - 1, page));
    const slice = allTickets.slice(safePage * perPage, (safePage + 1) * perPage);
    const view = renderAdminTickets(slice, { filter, page: safePage, totalPages });
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('ticket:claim:')) {
    if (!hasPermission(staff, 'tickets')) {
      await denyCallback('Нет права на тикеты');
      return;
    }
    const ticketId = Number.parseInt(data.slice('ticket:claim:'.length), 10);
    const res = await claimTicket(env, ticketId, staff);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: `Обращение #${ticketId} взято в работу`,
    });
    return;
  }

  if (data.startsWith('ticket:release:')) {
    if (!hasPermission(staff, 'tickets')) {
      await denyCallback('Нет права на тикеты');
      return;
    }
    const ticketId = Number.parseInt(data.slice('ticket:release:'.length), 10);
    const res = await releaseTicket(env, ticketId);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    await answerCallbackQuery(env.BOT_TOKEN, query.id, {
      text: `Обращение #${ticketId} освобождено`,
    });
    return;
  }

  if (data === 'admin:ungrant_start') {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права снимать бейджи');
      return;
    }
    user.state = 'awaiting_admin_ungrant_handle';
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('lock', '🔒', 'Снять бейдж с GitHub'),
        {
          type: 'paragraph',
          text: [
            'Отправьте TikTok username (например ',
            { type: 'code', text: '@vasya' },
            '), чтобы удалить его бейдж из ',
            { type: 'code', text: 'src/main/badges.json' },
            '.',
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: 'admin:cancel',
            style: 'danger',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'admin:broadcast_start') {
    if (!hasPermission(staff, 'broadcast')) {
      await denyCallback('Нет права на рассылку');
      return;
    }
    const view = renderBroadcastTargetMenu();
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('admin:bc_target:')) {
    if (!hasPermission(staff, 'broadcast')) {
      await denyCallback('Нет права на рассылку');
      return;
    }
    const target = data.slice('admin:bc_target:'.length);
    user.broadcastTarget = target;
    user.state = 'awaiting_admin_broadcast';
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('megaphone', '📢', 'Текст рассылки'),
        {
          type: 'paragraph',
          text: [
            'Аудитория: ',
            { type: 'code', text: target },
            '.\nОтправьте текст объявления — перед отправкой бот покажет точное число получателей и кнопку подтверждения.',
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: 'admin:cancel',
            style: 'danger',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'admin:bc_confirm') {
    if (!hasPermission(staff, 'broadcast')) {
      await denyCallback('Нет права на рассылку');
      return;
    }
    const textBody = user.broadcastText;
    const target = user.broadcastTarget || 'all';
    user.broadcastText = null;
    user.broadcastTarget = null;
    await saveUser(kv, user);
    if (!textBody) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Текст рассылки не найден',
        show_alert: true,
      });
      return;
    }
    const { label, ids } = await resolveBroadcastRecipients(kv, env, target);
    let sent = 0;
    for (const id of ids) {
      try {
        await sendMessage(env.BOT_TOKEN, id, escapeHtml(textBody));
        sent += 1;
      } catch {
        // Игнорируем недоступных
      }
    }
    await appendAuditLog(kv, {
      actorId: staff.userId,
      actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
      action: `Рассылка (${label})`,
      target: `${sent}/${ids.length}`,
      details: textBody.slice(0, 60),
    });
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('check', '✅', 'Рассылка завершена'),
        richTable([
          ['Аудитория', label],
          ['Доставлено', `${sent} из ${ids.length}`],
        ]),
        richButtonsRow([
          {
            text: 'Админ-панель',
            icon: 'shield',
            fallback: '🛡️',
            callback_data: 'menu:admin',
            style: 'primary',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: `Отправлено: ${sent}` });
    return;
  }

  if (data === 'admin:check_releases') {
    if (!hasPermission(staff, 'releases')) {
      await denyCallback('Нет права проверять релизы');
      return;
    }
    const summary = await checkAndNotifyReleases(env, true);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: summary, show_alert: true });
    return;
  }

  if (data === 'admin:grant_image') {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права выдавать бейджи');
      return;
    }
    if (!user.grantTargetHandle) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Сначала выберите @username',
        show_alert: true,
      });
      return;
    }
    user.state = 'awaiting_admin_badge_image';
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('palette', '🖼️', `Значок с картинкой для @${user.grantTargetHandle}`),
        {
          type: 'paragraph',
          text: [
            'Отправьте картинку (фото или файл ',
            { type: 'code', text: 'PNG / JPEG / WebP / GIF' },
            ' до 256 КБ) для этого профиля.',
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: `admin:grant_for:${user.grantTargetHandle}`,
            style: 'danger',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'admin:grant_custom') {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права выдавать бейджи');
      return;
    }
    if (!user.grantTargetHandle) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Сначала выберите @username',
        show_alert: true,
      });
      return;
    }
    const view = renderAdminIconPicker(user.grantTargetHandle, 0);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('admin:pick_icon_page:')) {
    if (!hasPermission(staff, 'badges') || !user.grantTargetHandle) {
      await denyCallback();
      return;
    }
    const page = Number.parseInt(data.slice('admin:pick_icon_page:'.length), 10) || 0;
    const view = renderAdminIconPicker(user.grantTargetHandle, page);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('admin:pick_icon:')) {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права выдавать бейджи');
      return;
    }
    if (!user.grantTargetHandle) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Сначала выберите @username',
        show_alert: true,
      });
      return;
    }
    const iconName = data.slice('admin:pick_icon:'.length);
    user.grantPickedIcon = iconName;
    user.state = 'awaiting_admin_custom_title';
    await saveUser(kv, user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('palette', '🎨', `Название бейджа для @${user.grantTargetHandle}`),
        {
          type: 'paragraph',
          text: [
            'Выбрана иконка ',
            { type: 'code', text: iconName },
            '.\nОтправьте название бейджа (и при желании описание через ',
            { type: 'code', text: '|' },
            ', например: ',
            { type: 'code', text: 'Топ участник | За помощь' },
            ').',
          ],
        },
        richButtonsRow([
          {
            text: 'Отмена',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: 'admin:cancel',
            style: 'danger',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'admin:badges_list' || data.startsWith('admin:badges:')) {
    if (!hasPermission(staff, 'badges')) {
      await denyCallback('Нет права просматривать бейджи');
      return;
    }
    const page = data.startsWith('admin:badges:')
      ? Number.parseInt(data.slice('admin:badges:'.length), 10) || 0
      : 0;
    const badgesConfig = await fetchClientBadges(repo, kv);
    const view = renderAdminBadgesList(badgesConfig, page);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'menu:feedback') {
    const view = renderFeedbackMenu(user);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('feedback:topic:')) {
    const topicKey = data.slice('feedback:topic:'.length);
    await promptFeedback(env, user, chatId, msgId, topicKey);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data === 'feedback:cancel') {
    user.state = null;
    await saveUser(kv, user);
    await sendHomeView(env, user, chatId, msgId);
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Отменено' });
    return;
  }

  if (data.startsWith('admin:reply:')) {
    if (!hasPermission(staff, 'tickets')) {
      await denyCallback('Нет права отвечать на тикеты');
      return;
    }
    const ticketId = Number.parseInt(data.slice('admin:reply:'.length), 10);
    user.replyTargetTicketId = ticketId;
    await saveUser(kv, user);
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${tgEmoji('chat', '💬')} Напишите ответ для обращения <b>#${ticketId}</b> (или /cancel для отмены).`,
    );
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('ticket:macros:')) {
    if (!hasPermission(staff, 'tickets')) {
      await denyCallback('Нет доступа к макросам');
      return;
    }
    const ticketId = Number.parseInt(data.slice('ticket:macros:'.length), 10);
    const macros = await listMacros(kv);
    const view = renderTicketMacrosMenu(ticketId, macros);
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, view.rich_message);
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return;
  }

  if (data.startsWith('ticket:macro_send:')) {
    if (!hasPermission(staff, 'tickets')) {
      await denyCallback('Нет доступа к макросам');
      return;
    }
    const rest = data.slice('ticket:macro_send:'.length);
    const colon = rest.indexOf(':');
    const ticketId = Number.parseInt(colon === -1 ? rest : rest.slice(0, colon), 10);
    const macroKey = colon === -1 ? '' : rest.slice(colon + 1);
    const macros = await listMacros(kv);
    const macro = macros.find((m) => m.key === macroKey);
    if (!macro) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Макрос не найден',
        show_alert: true,
      });
      return;
    }
    const res = await sendSupportReplyToUser(env, ticketId, { text: macro.text }, staff);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${tgEmoji('check', '✅')} Макрос «${escapeHtml(macro.label)}» отправлен в тикет #${ticketId}.`,
    );
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Макрос отправлен' });
    return;
  }

  if (data.startsWith('ticket:rate:')) {
    const parts = data.split(':');
    const ticketId = Number.parseInt(parts[2], 10);
    const dir = parts[3] === 'down' ? 'down' : 'up';
    const ticket = await getTicket(kv, ticketId);
    if (!ticket || String(ticket.userId) !== String(user.id)) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Обращение не найдено' });
      return;
    }
    if (ticket.rated) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Оценка уже сохранена' });
      return;
    }
    ticket.rated = dir;
    ticket.ratedAt = Date.now();
    await saveTicket(kv, ticket);
    const staffId = ticket.closedBy?.userId || ticket.assignedTo?.userId;
    if (staffId) {
      await incrementStaffKpi(kv, staffId, dir === 'up' ? 'ratingUp' : 'ratingDown');
    }
    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        {
          type: 'paragraph',
          text: [
            richEmoji(dir === 'up' ? 'check' : 'alert', dir === 'up' ? '👍' : '👎'),
            ` Спасибо за оценку по обращению #${ticketId}!`,
          ],
        },
        richButtonsRow([
          {
            text: 'На главную',
            icon: 'home',
            fallback: '🏠',
            callback_data: 'menu:home',
          },
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Спасибо за отзыв!' });
    return;
  }

  if (data.startsWith('ticket:close:')) {
    const ticketId = Number.parseInt(data.slice('ticket:close:'.length), 10);
    const canCloseAsStaff = hasPermission(staff, 'tickets');
    const res = await closeTicket(env, ticketId, canCloseAsStaff, canCloseAsStaff ? staff : null);
    if (!res.ok) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: res.reason, show_alert: true });
      return;
    }
    if (canCloseAsStaff) {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('lock', '🔒')} Обращение #${ticketId} закрыто.`,
      );
    }
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: `Обращение #${ticketId} закрыто` });
    return;
  }

  await answerCallbackQuery(env.BOT_TOKEN, query.id);
}

async function handleMessage(env, message) {
  if (!message) return;

  const kv = env.BOT_KV;
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  const text = (message.text || '').trim();
  const cmdBase = text.split(/[\s@]/)[0].toLowerCase();

  if (message.chat?.type === 'group' || message.chat?.type === 'supergroup') {
    if (cmdBase === '/bind_staff_chat' || cmdBase === '/unbind_staff_chat') {
      if (!message.from) return;
      const staff = await resolveStaff(kv, message.from.id, env);
      if (!hasPermission(staff, 'manage_staff')) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('lock', '🔒')} Привязывать рабочий чат могут только владелец и главный админ.`,
        );
        return;
      }
      if (cmdBase === '/bind_staff_chat') {
        await setStaffChatId(kv, message.chat.id);
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('check', '✅')} Этот чат привязан как рабочий чат модерации TikTok Octo! Сюда будут приходить заказы, тикеты и заявки.`,
        );
      } else {
        await setStaffChatId(kv, null);
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('lock', '🔒')} Рабочий чат модерации отвязан.`,
        );
      }
      return;
    }
    await handleGroupMessage(env, message);
    return;
  }

  if (!message.from) return;

  if (message.chat?.type !== 'private') {
    return;
  }

  const user = await getUser(kv, message.from.id, message.from);

  if (message.successful_payment) {
    await handleSuccessfulPayment(env, user, message);
    return;
  }

  if (text === '/cancel') {
    user.state = null;
    user.replyTargetTicketId = null;
    user.draftOrder = null;
    user.pendingReviewOrderId = null;
    user.editingOrderId = null;
    user.broadcastTarget = null;
    user.broadcastText = null;
    user.giftTargetHandle = null;
    user.grantImageFileId = null;
    user.grantImageIsDocument = false;
    await saveUser(kv, user);
    await sendHomeView(env, user, message.chat.id);
    return;
  }

  const staff = await resolveStaff(kv, message.from.id, env);

  if (staff) {
    if (user.state === 'staff_await_add_target' && !text.startsWith('/')) {
      if (!hasPermission(staff, 'manage_staff')) {
        user.state = null;
        await saveUser(kv, user);
        return;
      }
      let targetUser = null;
      if (message.forward_from?.id) {
        targetUser = await getUser(kv, message.forward_from.id, message.forward_from);
      } else {
        targetUser = await findUserByQuery(kv, text);
      }
      if (!targetUser) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} Пользователь не найден. Отправьте числовой Telegram ID, <code>@username</code> (пользователь должен хотя бы раз написать боту) или перешлите его сообщение.`,
        );
        return;
      }
      user.state = null;
      await saveUser(kv, user);
      const label = targetUser.username
        ? `@${targetUser.username}`
        : targetUser.firstName || targetUser.id;
      const view = renderStaffRolePicker(targetUser.id, label, staff);
      await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
      return;
    }

    if (user.state === 'staff_await_find_query' && !text.startsWith('/')) {
      user.state = null;
      await saveUser(kv, user);
      const found = await findUserByQuery(kv, text);
      if (!found) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} Пользователь по запросу «${escapeHtml(text)}» не найден.`,
        );
        return;
      }
      const view = await buildDossierView(env, found, staff);
      await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
      return;
    }

    if (user.state === 'staff_await_revision_note' && !text.startsWith('/')) {
      const orderId = user.pendingReviewOrderId;
      user.state = null;
      user.pendingReviewOrderId = null;
      await saveUser(kv, user);
      if (!orderId || !text) {
        await sendAdminPanel(env, message.chat.id, null, staff);
        return;
      }
      const res = await requestOrderRevision(env, orderId, staff, text);
      if (!res.ok) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
        );
        return;
      }
      const view = renderModerationOrderCard(res.order);
      await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
      return;
    }

    if (user.state === 'staff_await_refund_note' && !text.startsWith('/')) {
      const orderId = user.pendingReviewOrderId;
      user.state = null;
      user.pendingReviewOrderId = null;
      await saveUser(kv, user);
      if (!orderId || !text) {
        await sendAdminPanel(env, message.chat.id, null, staff);
        return;
      }
      const res = await rejectAndRefundOrder(env, orderId, staff, text);
      if (!res.ok) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
        );
        return;
      }
      const view = renderModerationOrderCard(res.order);
      await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
      return;
    }

    if (user.state === 'awaiting_admin_grant_handle' && !text.startsWith('/')) {
      const targetHandle = parseTikTokHandle(text);
      if (!targetHandle) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} Некорректный username. Отправьте <code>@username</code> или /cancel.`,
        );
        return;
      }
      user.state = null;
      user.grantTargetHandle = targetHandle;
      if (!user.grantMode) user.grantMode = 'append';
      await saveUser(kv, user);
      const badgesConfig = await fetchClientBadges(repo, kv);
      const view = renderAdminGrantRoleMenu(badgesConfig, targetHandle, user.grantMode);
      await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
      return;
    }

    if (user.state === 'awaiting_admin_ungrant_handle' && !text.startsWith('/')) {
      const targetHandle = parseTikTokHandle(text);
      if (!targetHandle) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} Некорректный username. Отправьте <code>@username</code> или /cancel.`,
        );
        return;
      }
      user.state = null;
      await saveUser(kv, user);
      const res = await ungrantBadgeAndSync({ env, handle: targetHandle });
      if (!res.ok) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
        );
        return;
      }
      await sendRichMessage(env.BOT_TOKEN, message.chat.id, {
        blocks: [
          richTitle('lock', '🔒', `Бейдж снят с @${res.handle}`),
          richButtonsRow([
            {
              text: 'Открыть коммит',
              icon: 'code',
              fallback: '💻',
              url: res.commitUrl,
            },
            {
              text: 'Админ-панель',
              icon: 'shield',
              fallback: '🛡️',
              callback_data: 'menu:admin',
            },
          ]),
        ],
      });
      return;
    }

    if (user.state === 'awaiting_admin_custom_title' && !text.startsWith('/')) {
      const parts = text
        .split('|')
        .map((p) => p.trim())
        .filter(Boolean);
      const title = parts[0];
      const description = parts[1] || '';
      const targetHandle = user.grantTargetHandle;
      const iconName = user.grantPickedIcon;
      const mode = user.grantMode || 'append';

      user.state = null;
      user.grantPickedIcon = null;
      await saveUser(kv, user);

      if (!title || !targetHandle || !iconName) {
        await sendAdminPanel(env, message.chat.id, null, staff);
        return;
      }

      const res = await grantBadgeAndSync({
        env,
        handle: targetHandle,
        icon: iconName,
        title,
        description,
        mode,
      });
      if (!res.ok) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
        );
        return;
      }

      await appendAuditLog(kv, {
        actorId: staff.userId,
        actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
        action: `Выдал кастомный бейдж ${res.title}`,
        target: `@${res.handle}`,
      });

      await sendRichMessage(env.BOT_TOKEN, message.chat.id, {
        blocks: [
          richTitle('check', '✅', 'Кастомный бейдж отправлен на GitHub'),
          richTable([
            ['Профиль', `@${res.handle}`],
            ['Бейдж', res.title],
            ['Иконка', { type: 'code', text: res.icon }],
          ]),
          richButtonsRow([
            {
              text: 'Открыть коммит',
              icon: 'code',
              fallback: '💻',
              url: res.commitUrl,
              style: 'primary',
            },
            {
              text: 'Админ-панель',
              icon: 'shield',
              fallback: '🛡️',
              callback_data: 'menu:admin',
            },
          ]),
        ],
      });
      return;
    }

    if (user.state === 'awaiting_admin_badge_image' && !text.startsWith('/')) {
      if (!hasPermission(staff, 'badges') || !user.grantTargetHandle) {
        user.state = null;
        await saveUser(kv, user);
        return;
      }
      const picked = pickBestPhotoFromMessage(message);
      if (!picked.ok) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} ${escapeHtml(picked.reason)}`,
        );
        return;
      }
      user.grantImageFileId = picked.fileId;
      user.grantImageIsDocument = picked.isDocument;
      user.state = 'awaiting_admin_badge_image_text';
      await saveUser(kv, user);
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('docs', '✏️')} Отправьте название и (необязательно через <code>|</code>) описание для значка @${escapeHtml(user.grantTargetHandle)}.\nНапример: <code>VIP Друг | За помощь проекту</code>`,
      );
      return;
    }

    if (user.state === 'awaiting_admin_badge_image_text' && !text.startsWith('/')) {
      const targetHandle = user.grantTargetHandle;
      const fileId = user.grantImageFileId;
      const mode = user.grantMode || 'append';
      const parts = text.split('|').map((p) => p.trim());
      const title = parts[0] || '';
      const description = parts[1] || '';

      if (!targetHandle || !fileId) {
        user.state = null;
        user.grantImageFileId = null;
        user.grantImageIsDocument = false;
        await saveUser(kv, user);
        await sendAdminPanel(env, message.chat.id, null, staff);
        return;
      }

      if (title.length < MIN_TITLE_LEN || title.length > MAX_TITLE_LEN) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} Название должно быть от ${MIN_TITLE_LEN} до ${MAX_TITLE_LEN} символов.`,
        );
        return;
      }
      if (description.length > MAX_DESC_LEN) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} Описание слишком длинное (максимум ${MAX_DESC_LEN} символов).`,
        );
        return;
      }

      user.state = null;
      user.grantImageFileId = null;
      user.grantImageIsDocument = false;
      await saveUser(kv, user);

      const dl = await downloadTelegramFile(env.BOT_TOKEN, fileId, MAX_IMAGE_BYTES);
      if (!dl.ok) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} ${escapeHtml(dl.reason)}`,
        );
        return;
      }
      const safeHandle = String(targetHandle)
        .replace(/[^a-z0-9._-]/gi, '')
        .toLowerCase();
      const assetPath = `assets/badges/${safeHandle}-adm-${Date.now().toString(36)}.${dl.ext}`;
      const uploadRes = await uploadBadgeImageToGitHub({
        repo,
        token: env.GITHUB_TOKEN,
        path: assetPath,
        bytes: dl.bytes,
      });
      if (!uploadRes.ok) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} ${escapeHtml(uploadRes.reason)}`,
        );
        return;
      }

      const res = await grantBadgeAndSync({
        env,
        handle: targetHandle,
        icon: '11_star_shine',
        image: assetPath,
        title,
        description,
        accent: 'primary',
        mode,
      });
      if (!res.ok) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
        );
        return;
      }

      await appendAuditLog(kv, {
        actorId: staff.userId,
        actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
        action: `Выдал значок с картинкой ${res.title}`,
        target: `@${res.handle}`,
      });

      await sendRichMessage(env.BOT_TOKEN, message.chat.id, {
        blocks: [
          richTitle('check', '✅', 'Значок с картинкой отправлен на GitHub'),
          richTable([
            ['Профиль', `@${res.handle}`],
            ['Бейдж', res.title],
            ['Файл', { type: 'code', text: assetPath }],
          ]),
          richButtonsRow([
            {
              text: 'Открыть коммит',
              icon: 'code',
              fallback: '💻',
              url: res.commitUrl,
              style: 'primary',
            },
            {
              text: `Значки @${res.handle}`,
              icon: 'star',
              fallback: '⭐',
              callback_data: `admin:grant_for:${res.handle}`,
            },
          ]),
        ],
      });
      return;
    }

    if (user.state === 'awaiting_promo_create' && !text.startsWith('/')) {
      if (!hasPermission(staff, 'promos')) {
        user.state = null;
        await saveUser(kv, user);
        return;
      }
      const parts = text.split(/\s+/).filter(Boolean);
      const [code, kind, arg3, arg4] = parts;
      const isFree = kind === 'free_standard' || kind === 'free_custom';
      const value = isFree ? 0 : arg3 || 0;
      const maxUses = isFree ? arg4 || arg3 || 1 : arg4 || 1;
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
        return;
      }
      user.state = null;
      await saveUser(kv, user);
      await appendAuditLog(kv, {
        actorId: staff.userId,
        actorName: staff.username ? `@${staff.username}` : staff.firstName || staff.userId,
        action: `Создал промокод ${res.promo.code}`,
        details: formatPromoEffect(res.promo),
      });
      const promos = await listPromos(kv);
      await sendRichMessage(
        env.BOT_TOKEN,
        message.chat.id,
        renderAdminPromosList(promos).rich_message,
      );
      return;
    }

    if (user.state === 'awaiting_macro_create' && !text.startsWith('/')) {
      if (!hasPermission(staff, 'tickets')) {
        user.state = null;
        await saveUser(kv, user);
        return;
      }
      const parts = text.split('|').map((s) => s.trim());
      const [key, label, body] = parts;
      const res = await saveMacro(kv, { key, label: label || key, text: body });
      if (!res.ok) {
        await sendMessage(
          env.BOT_TOKEN,
          message.chat.id,
          `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
        );
        return;
      }
      user.state = null;
      await saveUser(kv, user);
      const macros = await listMacros(kv);
      await sendRichMessage(
        env.BOT_TOKEN,
        message.chat.id,
        renderAdminMacrosList(macros).rich_message,
      );
      return;
    }

    if (user.state === 'awaiting_admin_broadcast' && !text.startsWith('/')) {
      if (!text) {
        user.state = null;
        await saveUser(kv, user);
        await sendAdminPanel(env, message.chat.id, null, staff);
        return;
      }
      const target = user.broadcastTarget || 'all';
      user.broadcastText = text;
      user.state = null;
      await saveUser(kv, user);
      const { label, ids } = await resolveBroadcastRecipients(kv, env, target);
      const view = renderBroadcastConfirm(label, ids.length, text);
      await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
      return;
    }

    const handled = await handleAdminMessage(
      env,
      user,
      message,
      (force) => checkAndNotifyReleases(env, force),
      () => syncBotCommands(env),
    );
    if (handled) return;
  }

  if (text === '/start' || text === '/menu') {
    user.state = null;
    user.replyTargetTicketId = null;
    await saveUser(kv, user);
    await sendHomeView(env, user, message.chat.id);
    return;
  }

  if (text === '/shop') {
    user.state = null;
    await saveUser(kv, user);
    const view = renderShopHome(user);
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return;
  }

  if (text === '/download') {
    user.state = null;
    await saveUser(kv, user);
    const snapshot = await getReleaseSnapshot(repo, kv, { token: env.GITHUB_TOKEN });
    const view = renderDownload(user, snapshot);
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return;
  }

  if (text === '/tiktok') {
    user.state = null;
    await saveUser(kv, user);
    await openTikTokScreen(env, user, message.chat.id);
    return;
  }

  if (text === '/feedback') {
    user.state = null;
    await saveUser(kv, user);
    const view = renderFeedbackMenu(user);
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return;
  }

  if (text.startsWith('/feedback ')) {
    if (await sendBannedNotice(env, message.chat.id, user)) return;
    const body = text.slice('/feedback '.length).trim();
    if (body) {
      await handleUserFeedbackMessage(env, user, { ...message, text: body });
      return;
    }
  }

  if (text === '/agent') {
    await sendDocument(
      env.BOT_TOKEN,
      message.chat.id,
      'tiktok-octo-plugins-SKILL.md',
      OCTO_PLUGINS_SKILL_MD,
      'Гайд для ИИ-ассистентов по созданию плагинов TikTok Octo',
    );
    return;
  }

  if (text === '/badge') {
    const resolved = await resolveUserBadgeMeta(repo, kv, user);
    const view = renderBadge(user, resolved.badgeMeta, resolved.allBadges);
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return;
  }

  if (text === '/wardrobe') {
    user.state = null;
    await saveUser(kv, user);
    await openWardrobeScreen(env, user, message.chat.id);
    return;
  }

  if (text === '/top') {
    user.state = null;
    await saveUser(kv, user);
    const badgesConfig = await fetchClientBadges(repo, kv);
    const view = renderCommunityHub(badgesConfig);
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return;
  }

  if (text === '/check' || text.startsWith('/check ')) {
    const rawArg = text.slice('/check'.length).trim();
    if (!rawArg) {
      user.state = 'community_await_check';
      await saveUser(kv, user);
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('key', '🔎')} Отправьте TikTok <code>@username</code>, чтобы посмотреть его значки (или /cancel).`,
      );
      return;
    }
    const handle = parseTikTokHandle(rawArg);
    if (!handle) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Некорректный username. Пример: <code>/check @churros_dev</code>`,
      );
      return;
    }
    const badgesConfig = await fetchClientBadges(repo, kv);
    const view = renderHandleBadgeLookup(badgesConfig, handle);
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return;
  }

  if (text === '/promo' || text.startsWith('/promo ')) {
    if (await sendBannedNotice(env, message.chat.id, user)) return;
    const rawCode = text.slice('/promo'.length).trim();
    if (!rawCode) {
      user.state = 'promo_await_code';
      await saveUser(kv, user);
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('sparkle', '🎟️')} Отправьте промокод ответным сообщением (или /cancel).`,
      );
      return;
    }
    const res = await redeemPromo(kv, rawCode, user.id);
    if (!res.ok) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
      );
      return;
    }
    user.activePromo = {
      code: res.promo.code,
      kind: res.promo.kind,
      value: res.promo.value,
    };
    user.state = null;
    await saveUser(kv, user);
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('check', '✅')} Промокод <code>${escapeHtml(res.promo.code)}</code> активирован: ${escapeHtml(formatPromoEffect(res.promo))}.`,
    );
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, renderShopHome(user).rich_message);
    return;
  }

  if (text === '/help') {
    user.state = null;
    await saveUser(kv, user);
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, renderFaqMenu().rich_message);
    return;
  }

  // Шаги оформления заказа в магазине
  if (user.state === 'shop_await_handle') {
    if (await sendBannedNotice(env, message.chat.id, user)) return;
    if (!user.draftOrder) {
      user.state = null;
      await saveUser(kv, user);
      await sendRichMessage(env.BOT_TOKEN, message.chat.id, renderShopHome(user).rich_message);
      return;
    }
    const handle = parseTikTokHandle(text);
    if (!handle) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Некорректный username. Отправьте <code>@username</code> или ссылку на профиль TikTok (или /cancel).`,
      );
      return;
    }
    user.draftOrder.handle = handle;
    if (
      user.draftOrder.kind === 'standard' ||
      (user.draftOrder.photoFileId && user.draftOrder.title)
    ) {
      if (user.draftOrder.isGift && !user.draftOrder.giftMessage) {
        await promptShopGiftMessage(env, user, message.chat.id);
      } else {
        user.state = null;
        await saveUser(kv, user);
        await sendRichMessage(
          env.BOT_TOKEN,
          message.chat.id,
          renderShopOrderPreview(user.draftOrder).rich_message,
        );
      }
    } else {
      await promptShopPhoto(env, user, message.chat.id);
    }
    return;
  }

  if (user.state === 'shop_await_photo') {
    if (await sendBannedNotice(env, message.chat.id, user)) return;
    if (!user.draftOrder) {
      user.state = null;
      await saveUser(kv, user);
      return;
    }
    const picked = pickBestPhotoFromMessage(message);
    if (!picked.ok) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} ${escapeHtml(picked.reason)}`,
      );
      return;
    }
    user.draftOrder.photoFileId = picked.fileId;
    user.draftOrder.photoIsDocument = picked.isDocument;
    if (user.draftOrder.title) {
      user.state = null;
      await saveUser(kv, user);
      await sendRichMessage(
        env.BOT_TOKEN,
        message.chat.id,
        renderShopOrderPreview(user.draftOrder).rich_message,
      );
    } else {
      await promptShopTitle(env, user, message.chat.id);
    }
    return;
  }

  if (user.state === 'shop_await_title') {
    if (await sendBannedNotice(env, message.chat.id, user)) return;
    if (!user.draftOrder) {
      user.state = null;
      await saveUser(kv, user);
      return;
    }
    if (text.length < MIN_TITLE_LEN || text.length > MAX_TITLE_LEN) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Название должно быть от ${MIN_TITLE_LEN} до ${MAX_TITLE_LEN} символов (сейчас ${text.length}).`,
      );
      return;
    }
    user.draftOrder.title = text;
    await promptShopDesc(env, user, message.chat.id);
    return;
  }

  if (user.state === 'shop_await_desc') {
    if (await sendBannedNotice(env, message.chat.id, user)) return;
    if (!user.draftOrder) {
      user.state = null;
      await saveUser(kv, user);
      return;
    }
    if (text.length > MAX_DESC_LEN) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Описание слишком длинное (максимум ${MAX_DESC_LEN} символов).`,
      );
      return;
    }
    user.draftOrder.description = text;
    if (user.draftOrder.isGift) {
      await promptShopGiftMessage(env, user, message.chat.id);
    } else {
      user.state = null;
      await saveUser(kv, user);
      await sendRichMessage(
        env.BOT_TOKEN,
        message.chat.id,
        renderShopOrderPreview(user.draftOrder).rich_message,
      );
    }
    return;
  }

  if (user.state === 'shop_await_gift_msg') {
    if (await sendBannedNotice(env, message.chat.id, user)) return;
    if (!user.draftOrder) {
      user.state = null;
      await saveUser(kv, user);
      return;
    }
    if (text.length > 160) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Поздравление слишком длинное (максимум 160 символов).`,
      );
      return;
    }
    user.draftOrder.giftMessage = text;
    user.state = null;
    await saveUser(kv, user);
    await sendRichMessage(
      env.BOT_TOKEN,
      message.chat.id,
      renderShopOrderPreview(user.draftOrder).rich_message,
    );
    return;
  }

  if (user.state === 'promo_await_code' && !text.startsWith('/')) {
    if (await sendBannedNotice(env, message.chat.id, user)) return;
    const res = await redeemPromo(kv, text, user.id);
    if (!res.ok) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} ${escapeHtml(res.reason)}`,
      );
      return;
    }
    user.activePromo = {
      code: res.promo.code,
      kind: res.promo.kind,
      value: res.promo.value,
    };
    user.state = null;
    await saveUser(kv, user);
    await sendMessage(
      env.BOT_TOKEN,
      message.chat.id,
      `${tgEmoji('check', '✅')} Промокод <code>${escapeHtml(res.promo.code)}</code> активирован: ${escapeHtml(formatPromoEffect(res.promo))}.`,
    );
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, renderShopHome(user).rich_message);
    return;
  }

  if (user.state === 'community_await_check' && !text.startsWith('/')) {
    const handle = parseTikTokHandle(text);
    if (!handle) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Некорректный username. Отправьте <code>@username</code> (или /cancel).`,
      );
      return;
    }
    user.state = null;
    await saveUser(kv, user);
    const badgesConfig = await fetchClientBadges(repo, kv);
    const view = renderHandleBadgeLookup(badgesConfig, handle);
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, view.rich_message);
    return;
  }

  // Исправление заказа после запроса правки модератором
  if (user.state === 'order_rev_photo' && user.editingOrderId) {
    const order = await getOrder(kv, user.editingOrderId);
    if (!order || String(order.buyerId) !== String(user.id) || order.status !== 'needs_revision') {
      user.state = null;
      user.editingOrderId = null;
      await saveUser(kv, user);
      return;
    }
    const picked = pickBestPhotoFromMessage(message);
    if (!picked.ok) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} ${escapeHtml(picked.reason)}`,
      );
      return;
    }
    order.photoFileId = picked.fileId;
    order.photoIsDocument = picked.isDocument;
    await saveOrder(kv, order);
    user.state = null;
    user.editingOrderId = null;
    await saveUser(kv, user);
    await sendRichMessage(
      env.BOT_TOKEN,
      message.chat.id,
      renderUserOrderDetails(order).rich_message,
    );
    return;
  }

  if (user.state === 'order_rev_text' && user.editingOrderId) {
    const order = await getOrder(kv, user.editingOrderId);
    if (!order || String(order.buyerId) !== String(user.id) || order.status !== 'needs_revision') {
      user.state = null;
      user.editingOrderId = null;
      await saveUser(kv, user);
      return;
    }
    const parts = text.split('|').map((s) => s.trim());
    const newTitle = parts[0] || '';
    const newDesc = parts[1] !== undefined ? parts[1] : order.description;
    if (newTitle.length < MIN_TITLE_LEN || newTitle.length > MAX_TITLE_LEN) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Название должно быть от ${MIN_TITLE_LEN} до ${MAX_TITLE_LEN} символов.`,
      );
      return;
    }
    if (String(newDesc || '').length > MAX_DESC_LEN) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Описание не должно превышать ${MAX_DESC_LEN} символов.`,
      );
      return;
    }
    order.title = newTitle;
    order.description = newDesc || '';
    await saveOrder(kv, order);
    user.state = null;
    user.editingOrderId = null;
    await saveUser(kv, user);
    await sendRichMessage(
      env.BOT_TOKEN,
      message.chat.id,
      renderUserOrderDetails(order).rich_message,
    );
    return;
  }

  if (user.state === 'order_rev_handle' && user.editingOrderId) {
    const order = await getOrder(kv, user.editingOrderId);
    if (!order || String(order.buyerId) !== String(user.id) || order.status !== 'needs_revision') {
      user.state = null;
      user.editingOrderId = null;
      await saveUser(kv, user);
      return;
    }
    const handle = parseTikTokHandle(text);
    if (!handle) {
      await sendMessage(
        env.BOT_TOKEN,
        message.chat.id,
        `${tgEmoji('alert', '⚠️')} Некорректный TikTok username.`,
      );
      return;
    }
    order.handle = handle;
    await saveOrder(kv, order);
    user.state = null;
    user.editingOrderId = null;
    await saveUser(kv, user);
    await sendRichMessage(
      env.BOT_TOKEN,
      message.chat.id,
      renderUserOrderDetails(order).rich_message,
    );
    return;
  }

  if (user.state === 'awaiting_tiktok_handle') {
    await handleTikTokInput(env, user, message);
    return;
  }

  if (
    user.state === 'awaiting_tiktok_proof' ||
    (message.media_group_id && user.lastProofGroupId === message.media_group_id)
  ) {
    if (await sendBannedNotice(env, message.chat.id, user)) return;
    await handleTikTokProof(env, user, message);
    return;
  }

  if (user.state === 'awaiting_feedback' || user.activeTicketId) {
    if (await sendBannedNotice(env, message.chat.id, user)) return;
    await handleUserFeedbackMessage(env, user, message);
    return;
  }

  await sendHomeView(env, user, message.chat.id);
}

export async function handleUpdate(env, update) {
  await ensureWebhookAllowedUpdates(env, false).catch(() => {});
  if (update.pre_checkout_query) {
    await handlePreCheckoutQuery(env, update.pre_checkout_query);
    return;
  }
  if (update.callback_query) {
    await handleCallbackQuery(env, update.callback_query);
    return;
  }
  if (update.message) {
    await handleMessage(env, update.message);
    return;
  }
  if (update.edited_message) {
    await handleGroupEditedMessage(env, update.edited_message);
    return;
  }
  if (update.chat_member) {
    await handleGroupChatMemberUpdate(env, update.chat_member);
  }
  if (update.my_chat_member) {
    await handleMyChatMemberUpdate(env, update.my_chat_member);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/') {
      return new Response('TikTok Octo Telegram Bot is running.', { status: 200 });
    }

    if (request.method === 'POST' && url.pathname === '/webhook') {
      if (env.WEBHOOK_SECRET) {
        const header = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
        if (header !== env.WEBHOOK_SECRET) {
          return new Response('Unauthorized', { status: 401 });
        }
      }

      const update = await request.json().catch(() => null);
      if (!update) {
        return new Response('Bad Request', { status: 400 });
      }

      ctx.waitUntil(handleUpdate(env, update).catch((err) => console.error(err)));
      return new Response('OK', { status: 200 });
    }

    return new Response('Not Found', { status: 404 });
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(checkAndNotifyReleases(env, true).catch((err) => console.error(err)));
  },
};
