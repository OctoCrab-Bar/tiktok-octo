import { grantBadgeAndSync } from './badge-admin.js';
import { uploadBadgeImage } from './badges-store.js';
import { releasePromoUse } from './promo.js';
import {
  appendAuditLog,
  getAdminMentions,
  hasPermission,
  incrementStaffKpi,
  notifyStaff,
  updateTrackedStaffCards,
} from './staff.js';
import { findUserIdByTikTokHandle, getUser, listAllKeys, saveUser } from './storage.js';
import {
  answerPreCheckoutQuery,
  downloadTelegramFile,
  refundStarPayment,
  sendInvoice,
  sendRichMessage,
} from './telegram.js';
import { richButtonsRow, richEmoji, richTitle } from './views.js';
import { renderModerationOrderCard } from './views-shop.js';

export const STANDARD_BADGE_STARS = 100;
export const CUSTOM_BADGE_STARS = 250;
export const MAX_IMAGE_BYTES = 256 * 1024;
export const MIN_TITLE_LEN = 2;
export const MAX_TITLE_LEN = 40;
export const MAX_DESC_LEN = 200;

export const ORDER_STATUS_LABELS = {
  awaiting_payment: 'Ожидает оплаты',
  pending_review: 'На проверке',
  publishing: 'Публикуется…',
  needs_revision: 'Нужна правка',
  approved: 'Одобрен и выдан',
  refunded: 'Отклонён (возврат Stars)',
};

export const REVISION_PRESETS = [
  'На картинке плохо читается изображение или есть неприемлемый контент — загрузите другую картинку.',
  'Название или описание значка нарушают правила сообщества — измените текст.',
  'Указанный TikTok @username не найден или не совпадает — проверьте ник.',
];

export const REFUND_PRESETS = [
  'Нарушение правил сообщества (неприемлемое изображение или текст).',
  'Некорректный или несуществующий TikTok аккаунт.',
  'Отмена заказа по запросу покупателя.',
];

const ALLOWED_DOC_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

export function pickBestPhotoFromMessage(message) {
  if (!message) {
    return { ok: false, reason: 'Сообщение пустое.' };
  }

  if (Array.isArray(message.photo) && message.photo.length > 0) {
    const sorted = [...message.photo].sort((a, b) => (b.file_size || 0) - (a.file_size || 0));
    const preferred =
      sorted.find(
        (p) => (!p.file_size || p.file_size <= 200 * 1024) && (!p.width || p.width <= 640),
      ) ||
      sorted.find((p) => !p.file_size || p.file_size <= MAX_IMAGE_BYTES) ||
      message.photo[0];
    return { ok: true, fileId: preferred.file_id, isDocument: false };
  }

  if (message.document) {
    const mime = String(message.document.mime_type || '').toLowerCase();
    if (!ALLOWED_DOC_MIMES.has(mime)) {
      return {
        ok: false,
        reason: 'Поддерживаются только изображения PNG, JPEG, WebP или GIF (без SVG и видео).',
      };
    }
    if (Number(message.document.file_size || 0) > MAX_IMAGE_BYTES) {
      return {
        ok: false,
        reason: `Файл превышает ${Math.round(MAX_IMAGE_BYTES / 1024)} КБ. Сожмите картинку или отправьте её как фото.`,
      };
    }
    return { ok: true, fileId: message.document.file_id, isDocument: true };
  }

  return {
    ok: false,
    reason: 'Пришлите картинку: фото или файл (PNG, JPEG, WebP, GIF до 256 КБ).',
  };
}

export async function nextOrderId(kv) {
  const raw = await kv.get('meta:order_seq');
  const next = (Number.parseInt(raw || '0', 10) || 0) + 1;
  await kv.put('meta:order_seq', String(next));
  return next;
}

export async function createOrder(kv, data) {
  const id = await nextOrderId(kv);
  const now = Date.now();
  const order = {
    id,
    kind: data.kind,
    stars: data.stars,
    buyerId: String(data.buyerId),
    buyerUsername: data.buyerUsername || null,
    buyerName: data.buyerName || 'Пользователь',
    handle: data.handle,
    title: data.title || null,
    description: data.description || '',
    photoFileId: data.photoFileId || null,
    photoIsDocument: Boolean(data.photoIsDocument),
    isGift: Boolean(data.isGift),
    giftMessage: data.giftMessage || '',
    promoCode: data.promoCode || null,
    isFreePromo: Boolean(data.isFreePromo),
    badgeDurationDays: Math.max(0, Math.min(365, Number.parseInt(data.badgeDurationDays, 10) || 0)),
    status: data.status || 'awaiting_payment',
    chargeId: null,
    reviewNote: null,
    reviewedBy: null,
    commitUrl: null,
    publishedImagePath: null,
    createdAt: now,
    updatedAt: now,
  };
  await kv.put(`order:${id}`, JSON.stringify(order));
  return order;
}

export async function getOrder(kv, orderId) {
  if (!orderId) return null;
  return kv.get(`order:${orderId}`, 'json');
}

export async function saveOrder(kv, order) {
  order.updatedAt = Date.now();
  await kv.put(`order:${order.id}`, JSON.stringify(order));
  return order;
}

export async function listOrders(kv, { status = 'all', buyerId = null, limit = 50 } = {}) {
  const keys = await listAllKeys(kv, 'order:');
  const orders = await Promise.all(keys.map((k) => kv.get(k, 'json')));
  return orders
    .filter((o) => {
      if (!o) return false;
      if (buyerId && String(o.buyerId) !== String(buyerId)) return false;
      if (status !== 'all' && o.status !== status) return false;
      return true;
    })
    .sort((a, b) => b.id - a.id)
    .slice(0, limit);
}

async function adjustStarsTotal(kv, delta) {
  const raw = await kv.get('meta:stars_total');
  const current = Number.parseInt(raw || '0', 10) || 0;
  const next = Math.max(0, current + delta);
  await kv.put('meta:stars_total', String(next));
  return next;
}

async function shortOrderHash(order) {
  const source = `${order.id}-${order.paidAt || order.createdAt || 0}-${order.handle}`;
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
    return Array.from(new Uint8Array(digest))
      .slice(0, 4)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return String(order.id).padStart(6, '0');
  }
}

export async function sendOrderInvoice(env, order) {
  const isCustom = order.kind === 'custom';
  const title = isCustom
    ? `Кастомный значок @${order.handle}`.slice(0, 32)
    : `Значок «Поддержал проект»`;
  const description = isCustom
    ? `Значок «${order.title}» со своей картинкой для @${order.handle} в TikTok Octo. Выдаётся сразу после оплаты.`
    : `Роль «Поддержал проект» в TikTok Octo для @${order.handle}. Выдаётся сразу после оплаты.`;

  return sendInvoice(env.BOT_TOKEN, order.buyerId, {
    title,
    description,
    payload: `badge_order:${order.id}`,
    currency: 'XTR',
    provider_token: '',
    prices: [
      {
        label: isCustom ? 'Кастомный значок (своя картинка)' : 'Обычный значок поддержки',
        amount: order.stars,
      },
    ],
  });
}

export async function handlePreCheckoutQuery(env, query) {
  const payload = String(query?.invoice_payload || '');
  const match = payload.match(/^badge_order:(\d+)$/);
  if (!match) {
    await answerPreCheckoutQuery(env.BOT_TOKEN, query.id, {
      ok: false,
      error_message: 'Некорректный идентификатор заказа.',
    });
    return;
  }

  const orderId = Number.parseInt(match[1], 10);
  const order = await getOrder(env.BOT_KV, orderId);
  if (!order) {
    await answerPreCheckoutQuery(env.BOT_TOKEN, query.id, {
      ok: false,
      error_message: 'Заказ не найден. Оформите покупку заново.',
    });
    return;
  }

  if (String(order.buyerId) !== String(query.from?.id)) {
    await answerPreCheckoutQuery(env.BOT_TOKEN, query.id, {
      ok: false,
      error_message: 'Этот счёт создан для другого пользователя.',
    });
    return;
  }

  if (order.status !== 'awaiting_payment') {
    await answerPreCheckoutQuery(env.BOT_TOKEN, query.id, {
      ok: false,
      error_message: 'Этот заказ уже оплачен или отменён.',
    });
    return;
  }

  if (query.currency !== 'XTR' || Number(query.total_amount) !== Number(order.stars)) {
    await answerPreCheckoutQuery(env.BOT_TOKEN, query.id, {
      ok: false,
      error_message: 'Сумма или валюта счёта изменились. Оформите заказ заново.',
    });
    return;
  }

  await answerPreCheckoutQuery(env.BOT_TOKEN, query.id, { ok: true });
}

export async function notifyModeratorsAboutOrder(env, order, { autoError = null } = {}) {
  const effectiveAutoError = autoError || order.autoError || null;
  const adminMentions = effectiveAutoError ? await getAdminMentions(env) : null;
  const modView = renderModerationOrderCard(order, {
    adminMentions,
    autoError: effectiveAutoError,
  });
  const hasPhoto = order.kind === 'custom';
  return notifyStaff(env, 'orders', modView.rich_message, {
    photoFileId: hasPhoto ? order.photoFileId : null,
    photoIsDocument: Boolean(order.photoIsDocument),
    photoCaption: hasPhoto
      ? `Картинка для заказа #${order.id} (@${order.handle})${adminMentions ? ` · ${adminMentions}` : ''}`
      : null,
    trackKey: `order:${order.id}`,
  });
}

export async function notifyAdminsAboutPublishedOrder(env, order) {
  const adminMentions = await getAdminMentions(env);
  const card = renderModerationOrderCard(order, { adminMentions });
  const hasPhoto = order.kind === 'custom';
  return notifyStaff(env, null, card.rich_message, {
    minRank: 60,
    photoFileId: hasPhoto ? order.photoFileId : null,
    photoIsDocument: Boolean(order.photoIsDocument),
    photoCaption: hasPhoto
      ? `Установлен значок #${order.id} (@${order.handle}): ${order.title || ''} · ${adminMentions}`
      : null,
    trackKey: `order:${order.id}`,
  });
}

export async function handleSuccessfulPayment(env, user, message) {
  const payment = message?.successful_payment;
  if (!payment) return false;

  const match = String(payment.invoice_payload || '').match(/^badge_order:(\d+)$/);
  if (!match) return false;

  const orderId = Number.parseInt(match[1], 10);
  const order = await getOrder(env.BOT_KV, orderId);
  if (!order) {
    await sendRichMessage(env.BOT_TOKEN, message.chat.id, {
      blocks: [
        {
          type: 'paragraph',
          text: [
            richEmoji('alert', '⚠️'),
            ` Оплата получена, но заказ #${orderId} не найден. Обратитесь в поддержку.`,
          ],
        },
      ],
    });
    return true;
  }

  if (order.status !== 'awaiting_payment') {
    return true;
  }

  order.status = 'pending_review';
  order.chargeId = payment.telegram_payment_charge_id;
  order.paidAt = Date.now();
  await saveOrder(env.BOT_KV, order);
  await adjustStarsTotal(env.BOT_KV, order.stars);

  const ids = Array.isArray(user.orderIds) ? user.orderIds : [];
  if (!ids.includes(order.id)) ids.unshift(order.id);
  user.orderIds = ids.slice(0, 50);
  user.draftOrder = null;
  if (order.promoCode && user.activePromo?.code === order.promoCode) {
    user.activePromo = null;
  }
  user.state = null;
  await saveUser(env.BOT_KV, user);

  const autoRes = await approveOrder(env, order.id, null, { auto: true });
  if (autoRes.ok) {
    return true;
  }

  await sendRichMessage(env.BOT_TOKEN, message.chat.id, {
    blocks: [
      richTitle('check', '✅', `Оплата получена — заказ #${order.id}`),
      {
        type: 'paragraph',
        text: [
          `Спасибо! Оплачено `,
          { type: 'bold', text: `${order.stars} ⭐` },
          ` для профиля `,
          { type: 'code', text: `@${order.handle}` },
          `.\nНе удалось опубликовать значок автоматически — администратор уже уведомлён и завершит выдачу вручную.`,
        ],
      },
      richButtonsRow([
        {
          text: '🧾 Заказы',
          callback_data: 'shop:my_orders',
          style: 'primary',
        },
        {
          text: '🏠 Главная',
          callback_data: 'menu:home',
        },
      ]),
    ],
  });

  await notifyModeratorsAboutOrder(env, order, { autoError: autoRes.reason });
  return true;
}

function actorDisplayName(actor) {
  if (actor.username) return `@${actor.username}`;
  if (actor.firstName) return actor.firstName;
  return `ID ${actor.userId}`;
}

export async function approveOrder(env, orderId, actor = null, options = {}) {
  const kv = env.BOT_KV;
  const repo = env.GITHUB_REPO || 'OctoCrab-Bar/tiktok-octo';
  const isAuto = Boolean(options.auto);
  const skipBuyerMessage = Boolean(options.skipBuyerMessage);
  const actorInfo = actor || { userId: 'system', firstName: 'Автовыдача' };
  const order = await getOrder(kv, orderId);

  if (!order) {
    return { ok: false, reason: `Заказ #${orderId} не найден.` };
  }
  if (order.status === 'publishing') {
    return { ok: false, reason: `Заказ #${orderId} уже публикуется.` };
  }
  if (order.status !== 'pending_review') {
    return {
      ok: false,
      reason: `Заказ #${orderId} имеет статус «${ORDER_STATUS_LABELS[order.status] || order.status}».`,
    };
  }

  order.status = 'publishing';
  await saveOrder(kv, order);

  let grantRes;
  let uploadedImagePath = null;

  const orderDurationMs =
    Number(order.badgeDurationDays) > 0 ? Number(order.badgeDurationDays) * 24 * 3600 * 1000 : 0;

  try {
    if (order.kind === 'custom') {
      const dl = await downloadTelegramFile(env.BOT_TOKEN, order.photoFileId, MAX_IMAGE_BYTES);
      if (!dl.ok) {
        order.status = 'pending_review';
        if (isAuto) order.autoError = dl.reason;
        await saveOrder(kv, order);
        return { ok: false, reason: dl.reason };
      }

      const hash = await shortOrderHash(order);
      const safeHandle = String(order.handle)
        .replace(/[^a-z0-9._-]/gi, '')
        .toLowerCase();
      uploadedImagePath = `assets/badges/${safeHandle}-ord${order.id}-${hash}.${dl.ext}`;

      const uploadRes = await uploadBadgeImage({
        kv,
        path: uploadedImagePath,
        bytes: dl.bytes,
      });
      if (!uploadRes.ok) {
        order.status = 'pending_review';
        if (isAuto) order.autoError = uploadRes.reason;
        await saveOrder(kv, order);
        return { ok: false, reason: uploadRes.reason };
      }

      grantRes = await grantBadgeAndSync({
        env,
        handle: order.handle,
        icon: '11_star_shine',
        image: uploadedImagePath,
        title: order.title,
        description: order.description || 'Кастомный значок участника TikTok Octo',
        accent: 'primary',
        mode: 'append',
        durationMs: orderDurationMs,
        grantedBy: isAuto ? 'shop' : actorInfo.userId,
      });
    } else {
      grantRes = await grantBadgeAndSync({
        env,
        handle: order.handle,
        role: 'supporter',
        mode: 'append',
        durationMs: orderDurationMs,
        grantedBy: isAuto ? 'shop' : actorInfo.userId,
      });
    }
  } catch (err) {
    const reason = err?.message || 'Ошибка при публикации значка.';
    order.status = 'pending_review';
    if (isAuto) order.autoError = reason;
    await saveOrder(kv, order);
    return { ok: false, reason };
  }

  if (!grantRes?.ok) {
    const reason = grantRes?.reason || 'Не удалось обновить конфигурацию значков.';
    order.status = 'pending_review';
    if (isAuto) order.autoError = reason;
    await saveOrder(kv, order);
    return { ok: false, reason };
  }

  order.status = 'approved';
  order.approvedAt = Date.now();
  order.autoError = null;
  order.reviewedBy = isAuto
    ? { userId: 'system', name: 'Автовыдача' }
    : { userId: String(actorInfo.userId), name: actorDisplayName(actorInfo) };
  order.commitUrl = null;
  order.publishedImagePath = uploadedImagePath;
  await saveOrder(kv, order);
  if (!isAuto && actorInfo.userId) {
    await incrementStaffKpi(kv, actorInfo.userId, 'ordersReviewed');
  }

  await appendAuditLog(kv, {
    actorId: isAuto ? 'system' : actorInfo.userId,
    actorName: isAuto ? 'Автовыдача' : actorDisplayName(actorInfo),
    action: isAuto ? `Автовыдача заказа #${order.id}` : `Одобрил заказ #${order.id}`,
    target: `@${order.handle}`,
    details: order.kind === 'custom' ? order.title : 'Поддержал проект',
  });

  if (isAuto) {
    await notifyAdminsAboutPublishedOrder(env, order);
  } else {
    const updatedView = renderModerationOrderCard(order);
    await updateTrackedStaffCards(env, `order:${order.id}`, updatedView.rich_message);
  }

  if (order.isGift) {
    const recipientId = await findUserIdByTikTokHandle(kv, order.handle);
    if (recipientId && String(recipientId) !== String(order.buyerId)) {
      const fromName = order.buyerUsername ? `@${order.buyerUsername}` : order.buyerName;
      await sendRichMessage(env.BOT_TOKEN, recipientId, {
        blocks: [
          richTitle('sparkle', '🎁', 'Вам подарили значок в TikTok Octo!'),
          {
            type: 'paragraph',
            text: [
              `Пользователь ${fromName} подарил значок `,
              { type: 'bold', text: order.kind === 'custom' ? order.title : 'Поддержал проект' },
              ` для вашего профиля `,
              { type: 'code', text: `@${order.handle}` },
              ` — он уже добавлен рядом с остальными значками.`,
              ...(order.giftMessage ? [`\n\nПоздравление: «${order.giftMessage}»`] : []),
            ],
          },
          richButtonsRow([
            {
              text: '🎒 Гардероб',
              callback_data: 'menu:wardrobe',
              style: 'primary',
            },
            {
              text: '🏠 Главная',
              callback_data: 'menu:home',
            },
          ]),
        ],
      }).catch(() => {});
    }
  }

  if (!skipBuyerMessage) {
    const buyerTitle = isAuto
      ? `Оплата получена — значок выдан!`
      : `Значок по заказу #${order.id} опубликован!`;
    const badgeLabel = order.kind === 'custom' ? `«${order.title}»` : '«Поддержал проект»';
    const buyerText = isAuto
      ? [
          `Спасибо! Оплачено `,
          { type: 'bold', text: `${order.stars} ⭐` },
          `. Значок ${badgeLabel} для `,
          { type: 'code', text: `@${order.handle}` },
          ` опубликован и скоро появится у всех пользователей TikTok Octo.`,
        ]
      : [
          `Модератор одобрил ваш заказ. Значок для `,
          { type: 'code', text: `@${order.handle}` },
          ` опубликован и скоро появится у всех пользователей TikTok Octo.`,
        ];

    await sendRichMessage(env.BOT_TOKEN, order.buyerId, {
      blocks: [
        richTitle('check', '✅', buyerTitle),
        {
          type: 'paragraph',
          text: buyerText,
        },
        richButtonsRow([
          ...(order.commitUrl
            ? [
                {
                  text: '💻 GitHub',
                  url: order.commitUrl,
                  style: 'primary',
                },
              ]
            : []),
          {
            text: '🏠 Главная',
            callback_data: 'menu:home',
          },
        ]),
      ],
    }).catch(() => {});
  }

  return { ok: true, order };
}

export async function requestOrderRevision(env, orderId, actor, note) {
  const kv = env.BOT_KV;
  const order = await getOrder(kv, orderId);
  if (!order) {
    return { ok: false, reason: `Заказ #${orderId} не найден.` };
  }
  if (order.status !== 'pending_review') {
    return {
      ok: false,
      reason: `Заказ #${orderId} имеет статус «${ORDER_STATUS_LABELS[order.status] || order.status}».`,
    };
  }

  order.status = 'needs_revision';
  order.reviewNote = String(note || 'Требуется исправление данных заказа.').slice(0, 300);
  order.reviewedBy = { userId: String(actor.userId), name: actorDisplayName(actor) };
  await saveOrder(kv, order);
  await incrementStaffKpi(kv, actor.userId, 'ordersReviewed');

  await appendAuditLog(kv, {
    actorId: actor.userId,
    actorName: actorDisplayName(actor),
    action: `Отправил на правку заказ #${order.id}`,
    target: `@${order.handle}`,
    details: order.reviewNote.slice(0, 60),
  });

  const updatedView = renderModerationOrderCard(order);
  await updateTrackedStaffCards(env, `order:${order.id}`, updatedView.rich_message);

  const editBtns = [];
  if (order.kind === 'custom') {
    editBtns.push(
      {
        text: '🖼️ Картинка',
        callback_data: `order:edit_photo:${order.id}`,
      },
      {
        text: '✏️ Текст',
        callback_data: `order:edit_text:${order.id}`,
      },
    );
  }
  const secondRow = [
    {
      text: '✏️ Ник',
      callback_data: `order:edit_handle:${order.id}`,
    },
    {
      text: '📨 Отправить',
      callback_data: `order:resubmit:${order.id}`,
      style: 'primary',
    },
  ];

  await sendRichMessage(env.BOT_TOKEN, order.buyerId, {
    blocks: [
      richTitle('alert', '⚠️', `Нужна правка по заказу #${order.id}`),
      {
        type: 'paragraph',
        text: [
          'Модератор попросил поправить заказ перед публикацией:\n',
          { type: 'bold', text: order.reviewNote },
          '\n\nИсправьте данные кнопками ниже и отправьте повторно — ',
          { type: 'bold', text: 'доплачивать звёзды не нужно' },
          '.',
        ],
      },
      ...(editBtns.length > 0 ? [richButtonsRow(editBtns)] : []),
      richButtonsRow(secondRow),
    ],
  }).catch(() => {});

  return { ok: true, order };
}

export async function resubmitOrderForReview(env, orderId, buyer) {
  const kv = env.BOT_KV;
  const order = await getOrder(kv, orderId);
  if (!order) {
    return { ok: false, reason: `Заказ #${orderId} не найден.` };
  }
  if (String(order.buyerId) !== String(buyer.id)) {
    return { ok: false, reason: 'Это не ваш заказ.' };
  }
  if (order.status !== 'needs_revision') {
    return { ok: false, reason: 'Заказ не ожидает исправления.' };
  }

  order.status = 'pending_review';
  order.reviewNote = null;
  await saveOrder(kv, order);

  await notifyModeratorsAboutOrder(env, order);
  return { ok: true, order };
}

export async function rejectAndRefundOrder(env, orderId, actor, note) {
  const kv = env.BOT_KV;
  const order = await getOrder(kv, orderId);
  if (!order) {
    return { ok: false, reason: `Заказ #${orderId} не найден.` };
  }
  const isFree = Boolean(order.isFreePromo && !order.chargeId);
  if (!isFree && !order.chargeId) {
    return { ok: false, reason: `У заказа #${orderId} нет charge_id для возврата Stars.` };
  }
  if (order.status === 'refunded') {
    return { ok: false, reason: `По заказу #${orderId} уже выполнен возврат.` };
  }
  if (order.status === 'approved' && !hasPermission(actor, 'refund')) {
    return { ok: false, reason: 'У вас нет права возвращать уже одобренные заказы.' };
  }
  if (!['pending_review', 'needs_revision', 'approved'].includes(order.status)) {
    return { ok: false, reason: `Нельзя вернуть заказ со статусом «${order.status}».` };
  }

  if (!isFree) {
    await refundStarPayment(env.BOT_TOKEN, order.buyerId, order.chargeId);
    await adjustStarsTotal(kv, -order.stars);
  }
  if (order.promoCode) {
    await releasePromoUse(kv, order.promoCode, order.buyerId);
  }

  order.status = 'refunded';
  order.refundedAt = Date.now();
  order.reviewNote = String(note || 'Заказ отклонён модератором.').slice(0, 300);
  order.reviewedBy = { userId: String(actor.userId), name: actorDisplayName(actor) };
  await saveOrder(kv, order);
  await incrementStaffKpi(kv, actor.userId, 'ordersReviewed');

  await appendAuditLog(kv, {
    actorId: actor.userId,
    actorName: actorDisplayName(actor),
    action: isFree
      ? `Отклонил бесплатный заказ #${order.id}`
      : `Отклонил и вернул ${order.stars} ⭐ (#${order.id})`,
    target: `@${order.handle}`,
    details: order.reviewNote.slice(0, 60),
  });

  const updatedView = renderModerationOrderCard(order);
  await updateTrackedStaffCards(env, `order:${order.id}`, updatedView.rich_message);

  await sendRichMessage(env.BOT_TOKEN, order.buyerId, {
    blocks: [
      richTitle(
        'lock',
        '🔒',
        isFree ? `Заказ #${order.id} отклонён` : `Заказ #${order.id} отклонён — Stars возвращены`,
      ),
      {
        type: 'paragraph',
        text: [
          `Причина: `,
          { type: 'bold', text: order.reviewNote },
          isFree
            ? '\n\nАктивация промокода возвращена — вы можете оформить заказ заново.'
            : `\n\nВсе `,
          ...(!isFree
            ? [
                { type: 'bold', text: `${order.stars} ⭐` },
                ` автоматически возвращены на ваш баланс Telegram.`,
              ]
            : []),
        ],
      },
      richButtonsRow([
        {
          text: '⭐ Магазин',
          callback_data: 'menu:shop',
        },
        {
          text: '🏠 Главная',
          callback_data: 'menu:home',
        },
      ]),
    ],
  }).catch(() => {});

  return { ok: true, order };
}

export async function linkBuyerDraftHandle(user, handle) {
  if (!user.draftOrder) return null;
  user.draftOrder.handle = handle;
  return user.draftOrder;
}

export async function syncBuyerOrderHandle(kv, orderId, buyerId, handle) {
  const order = await getOrder(kv, orderId);
  if (!order || String(order.buyerId) !== String(buyerId)) return null;
  order.handle = handle;
  return saveOrder(kv, order);
}

export async function refreshUserOrderBuyerMeta(kv, user) {
  const u = await getUser(kv, user.id);
  return u;
}
