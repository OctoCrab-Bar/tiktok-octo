import { computeDiscountedStars, formatPromoEffect } from './promo.js';
import {
  CUSTOM_BADGE_STARS,
  ORDER_STATUS_LABELS,
  REFUND_PRESETS,
  REVISION_PRESETS,
  STANDARD_BADGE_STARS,
} from './shop.js';
import { richButtonsRow, richTable, richTitle } from './views.js';

export function renderShopHome(user) {
  const hasTikTok = Boolean(user.tiktok?.handle);
  const promo = user.activePromo || null;
  const stdPrice = computeDiscountedStars(STANDARD_BADGE_STARS, promo, 'standard');
  const custPrice = computeDiscountedStars(CUSTOM_BADGE_STARS, promo, 'custom');

  const blocks = [
    richTitle('star', '⭐', 'Магазин значков TikTok Octo'),
    {
      type: 'paragraph',
      text: 'Поддержите развитие клиента Telegram Stars и получите значок рядом с вашим ником TikTok — новый значок надевается рядом с уже имеющимися, и его видят все пользователи клиента.',
    },
    richTable([
      [
        `Обычный значок · ${stdPrice} ⭐`,
        'Готовая роль «Поддержал проект» со стандартной иконкой и описанием. Добавляется рядом с другими значками.',
      ],
      [
        `Кастомный значок · ${custPrice} ⭐`,
        'Ваша собственная картинка (PNG/JPEG/WebP/GIF), своё название и описание — отображается у всех в клиенте.',
      ],
      ...(promo ? [['🎟️ Активный промокод', `${promo.code} (${formatPromoEffect(promo)})`]] : []),
    ]),
    {
      type: 'paragraph',
      text: {
        type: 'italic',
        text: 'Обычный значок выдаётся сразу после оплаты. Кастомный значок проходит быструю проверку модератором — при отклонении звёзды возвращаются автоматически.',
      },
    },
    richButtonsRow([
      {
        text: `Обычный (${stdPrice} ⭐)`,
        icon: 'heart',
        fallback: '🤍',
        callback_data: 'shop:buy:standard',
      },
      {
        text: `Кастомный (${custPrice} ⭐)`,
        icon: 'palette',
        fallback: '🎨',
        callback_data: 'shop:buy:custom',
        style: 'primary',
      },
    ]),
    richButtonsRow([
      {
        text: 'Подарить другу 🎁',
        icon: 'sparkle',
        fallback: '🎁',
        callback_data: 'shop:gift_menu',
      },
      {
        text: promo ? `Промокод (${promo.code})` : 'Ввести промокод 🎟️',
        callback_data: 'promo:enter',
      },
    ]),
    richButtonsRow([
      {
        text: 'Мои заказы',
        icon: 'docs',
        fallback: '📖',
        callback_data: 'shop:my_orders',
      },
      ...(hasTikTok
        ? [
            {
              text: 'Гардероб 🎒',
              icon: 'star',
              fallback: '🎒',
              callback_data: 'menu:wardrobe',
            },
          ]
        : [
            {
              text: 'Привязать TikTok',
              icon: 'link',
              fallback: '🔗',
              callback_data: 'menu:tiktok',
            },
          ]),
    ]),
    richButtonsRow([
      {
        text: 'Все роли и бейджи',
        icon: 'sparkle',
        fallback: '✨',
        callback_data: 'menu:roles',
      },
      {
        text: 'На главную',
        icon: 'home',
        fallback: '🏠',
        callback_data: 'menu:home',
      },
    ]),
  ];

  return { rich_message: { blocks } };
}

export function renderShopGiftMenu(user) {
  const promo = user.activePromo || null;
  const stdPrice = computeDiscountedStars(STANDARD_BADGE_STARS, promo, 'standard');
  const custPrice = computeDiscountedStars(CUSTOM_BADGE_STARS, promo, 'custom');

  return {
    rich_message: {
      blocks: [
        richTitle('sparkle', '🎁', 'Подарить значок другу'),
        {
          type: 'paragraph',
          text: 'Выберите тип значка — он наденется рядом с существующими значками получателя. Если получатель привязан к боту, он получит праздничное уведомление.',
        },
        richButtonsRow([
          {
            text: `Обычный в подарок (${stdPrice} ⭐)`,
            icon: 'heart',
            fallback: '🤍',
            callback_data: 'shop:gift:standard',
          },
          {
            text: `Кастомный в подарок (${custPrice} ⭐)`,
            icon: 'palette',
            fallback: '🎨',
            callback_data: 'shop:gift:custom',
            style: 'primary',
          },
        ]),
        richButtonsRow([
          {
            text: 'Назад в магазин',
            icon: 'star',
            fallback: '⭐',
            callback_data: 'menu:shop',
          },
          {
            text: 'На главную',
            icon: 'home',
            fallback: '🏠',
            callback_data: 'menu:home',
          },
        ]),
      ],
    },
  };
}

export function renderShopOrderPreview(draft) {
  const isCustom = draft.kind === 'custom';
  const rows = [
    [
      'Тариф',
      isCustom ? `Кастомный значок (${draft.stars} ⭐)` : `Обычный значок (${draft.stars} ⭐)`,
    ],
    [draft.isGift ? 'Подарок для' : 'Профиль TikTok', `@${draft.handle}`],
    ...(draft.giftMessage ? [['Поздравление', draft.giftMessage]] : []),
    ...(draft.promoCode ? [['Промокод', draft.promoCode]] : []),
    ...(isCustom
      ? [
          ['Название', draft.title || '—'],
          ['Описание', draft.description || 'По умолчанию'],
          ['Картинка', draft.photoFileId ? 'Прикреплена ✓' : 'Не выбрана'],
        ]
      : [['Роль', '🤍 Поддержал проект']]),
  ];

  const blocks = [
    richTitle(
      'star',
      draft.isGift ? '🎁' : '⭐',
      draft.isGift ? 'Предпросмотр подарка' : 'Предпросмотр заказа',
    ),
    richTable(rows),
    richButtonsRow([
      {
        text: draft.stars === 0 ? 'Оформить бесплатно (0 ⭐)' : `Оплатить ${draft.stars} ⭐`,
        icon: 'star',
        fallback: '⭐',
        callback_data: 'shop:pay',
        style: 'primary',
      },
    ]),
  ];

  if (isCustom) {
    blocks.push(
      richButtonsRow([
        {
          text: 'Сменить картинку',
          icon: 'palette',
          fallback: '🎨',
          callback_data: 'shop:edit_photo',
        },
        {
          text: 'Сменить текст',
          icon: 'docs',
          fallback: '📖',
          callback_data: 'shop:edit_text',
        },
      ]),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Сменить @ник',
        icon: 'key',
        fallback: '🔑',
        callback_data: 'shop:edit_handle',
      },
      {
        text: 'Отмена',
        icon: 'alert',
        fallback: '⚠️',
        callback_data: 'shop:cancel',
        style: 'danger',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderUserOrders(orders = []) {
  const blocks = [richTitle('docs', '📖', 'Мои заказы значков')];

  if (orders.length === 0) {
    blocks.push({
      type: 'paragraph',
      text: 'У вас пока нет покупок значков.',
    });
  } else {
    blocks.push(
      richTable(
        orders
          .slice(0, 12)
          .map((o) => [
            `#${o.id} · @${o.handle} (${o.stars} ⭐)`,
            `${ORDER_STATUS_LABELS[o.status] || o.status}${o.title ? ` — ${o.title}` : ''}`,
          ]),
      ),
    );

    const editable = orders.filter((o) => o.status === 'needs_revision').slice(0, 3);
    for (const o of editable) {
      blocks.push(
        richButtonsRow([
          {
            text: `Исправить заказ #${o.id}`,
            icon: 'alert',
            fallback: '⚠️',
            callback_data: `shop:order_view:${o.id}`,
            style: 'primary',
          },
        ]),
      );
    }
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Магазин значков',
        icon: 'star',
        fallback: '⭐',
        callback_data: 'menu:shop',
        style: 'primary',
      },
      {
        text: 'На главную',
        icon: 'home',
        fallback: '🏠',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderUserOrderDetails(order) {
  const rows = [
    ['Заказ', `#${order.id}`],
    [
      'Тариф',
      order.kind === 'custom' ? `Кастомный (${order.stars} ⭐)` : `Обычный (${order.stars} ⭐)`,
    ],
    ['TikTok', `@${order.handle}`],
    ['Статус', ORDER_STATUS_LABELS[order.status] || order.status],
    ...(order.title ? [['Название', order.title]] : []),
    ...(order.description ? [['Описание', order.description]] : []),
    ...(order.reviewNote ? [['Комментарий модератора', order.reviewNote]] : []),
  ];

  const blocks = [richTitle('star', '⭐', `Заказ #${order.id}`), richTable(rows)];

  if (order.status === 'needs_revision') {
    if (order.kind === 'custom') {
      blocks.push(
        richButtonsRow([
          {
            text: 'Сменить картинку',
            icon: 'palette',
            fallback: '🎨',
            callback_data: `order:edit_photo:${order.id}`,
          },
          {
            text: 'Сменить текст',
            icon: 'docs',
            fallback: '📖',
            callback_data: `order:edit_text:${order.id}`,
          },
        ]),
      );
    }
    blocks.push(
      richButtonsRow([
        {
          text: 'Сменить @ник',
          icon: 'key',
          fallback: '🔑',
          callback_data: `order:edit_handle:${order.id}`,
        },
        {
          text: 'Отправить повторно',
          icon: 'check',
          fallback: '✅',
          callback_data: `order:resubmit:${order.id}`,
          style: 'primary',
        },
      ]),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'К моим заказам',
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
  );

  return { rich_message: { blocks } };
}

export function renderModerationOrderCard(order) {
  const buyerLabel = order.buyerUsername ? `@${order.buyerUsername}` : order.buyerName;
  const rows = [
    [
      'Тариф',
      order.kind === 'custom' ? `Кастомный (${order.stars} ⭐)` : `Обычный (${order.stars} ⭐)`,
    ],
    ['Покупатель', `${buyerLabel} (${order.buyerId})`],
    [
      order.isGift ? 'Подарок для' : 'TikTok',
      { type: 'url', text: `@${order.handle}`, url: `https://www.tiktok.com/@${order.handle}` },
    ],
    ...(order.giftMessage ? [['Поздравление', order.giftMessage]] : []),
    ...(order.promoCode ? [['Промокод', order.promoCode]] : []),
    ...(order.title ? [['Название', order.title]] : []),
    ...(order.description ? [['Описание', order.description]] : []),
    ['Статус', ORDER_STATUS_LABELS[order.status] || order.status],
    ...(order.reviewedBy ? [['Проверил', order.reviewedBy.name]] : []),
    ...(order.reviewNote ? [['Комментарий', order.reviewNote]] : []),
  ];

  const blocks = [
    richTitle('star', order.isGift ? '🎁' : '⭐', `Заказ значка #${order.id}`),
    richTable(rows),
  ];

  if (order.status === 'pending_review') {
    const rejectLabel =
      order.isFreePromo && !order.chargeId
        ? 'Отклонить заказ'
        : `Отклонить + возврат ${order.stars} ⭐`;
    blocks.push(
      richButtonsRow([
        {
          text: 'Одобрить',
          icon: 'check',
          fallback: '✅',
          callback_data: `order:approve:${order.id}`,
          style: 'success',
        },
        {
          text: 'На правку',
          icon: 'alert',
          fallback: '✏️',
          callback_data: `order:revision:${order.id}`,
        },
      ]),
      richButtonsRow([
        {
          text: rejectLabel,
          icon: 'lock',
          fallback: '💸',
          callback_data: `order:reject_refund:${order.id}`,
          style: 'danger',
        },
        {
          text: 'Профиль юзера',
          icon: 'key',
          fallback: '🔑',
          callback_data: `staff:dossier:${order.buyerId}`,
        },
      ]),
    );
  } else if (order.status === 'approved') {
    blocks.push(
      richButtonsRow([
        ...(order.commitUrl
          ? [
              {
                text: 'Коммит на GitHub',
                icon: 'code',
                fallback: '💻',
                url: order.commitUrl,
                style: 'primary',
              },
            ]
          : []),
        {
          text: `Возврат ${order.stars} ⭐`,
          icon: 'lock',
          fallback: '💸',
          callback_data: `order:reject_refund:${order.id}`,
          style: 'danger',
        },
      ]),
    );
  } else {
    blocks.push(
      richButtonsRow([
        {
          text: 'Профиль юзера',
          icon: 'key',
          fallback: '🔑',
          callback_data: `staff:dossier:${order.buyerId}`,
        },
        {
          text: 'Очередь заказов',
          icon: 'star',
          fallback: '⭐',
          callback_data: 'admin:orders:pending_review:0',
        },
      ]),
    );
  }

  return { rich_message: { blocks } };
}

export function renderModerationOrdersQueue(
  orders = [],
  filter = 'pending_review',
  page = 0,
  totalPages = 1,
) {
  const filterTitle =
    filter === 'pending_review'
      ? 'Ожидают проверки'
      : filter === 'needs_revision'
        ? 'На правке'
        : filter === 'approved'
          ? 'Одобренные'
          : 'Все заказы';

  const blocks = [
    richTitle('star', '⭐', `Заказы значков · ${filterTitle}`),
    richButtonsRow([
      {
        text: 'Ожидают',
        callback_data: 'admin:orders:pending_review:0',
        ...(filter === 'pending_review' ? { style: 'primary' } : {}),
      },
      {
        text: 'На правке',
        callback_data: 'admin:orders:needs_revision:0',
        ...(filter === 'needs_revision' ? { style: 'primary' } : {}),
      },
      {
        text: 'Все',
        callback_data: 'admin:orders:all:0',
        ...(filter === 'all' ? { style: 'primary' } : {}),
      },
    ]),
  ];

  if (orders.length === 0) {
    blocks.push({ type: 'paragraph', text: 'Заказов в этой категории пока нет.' });
  } else {
    blocks.push(
      richTable(
        orders.map((o) => [
          `#${o.id} · ${o.stars} ⭐ · @${o.handle}`,
          `${ORDER_STATUS_LABELS[o.status] || o.status}${o.title ? ` (${o.title})` : ''}`,
        ]),
      ),
    );
    for (let i = 0; i < orders.length; i += 2) {
      const pair = orders.slice(i, i + 2).map((o) => ({
        text: `Открыть #${o.id} (@${o.handle})`,
        icon: 'star',
        fallback: '⭐',
        callback_data: `order:view:${o.id}`,
      }));
      blocks.push(richButtonsRow(pair));
    }
  }

  if (totalPages > 1) {
    const nav = [];
    if (page > 0)
      nav.push({ text: '◀ Назад', callback_data: `admin:orders:${filter}:${page - 1}` });
    nav.push({
      text: `${page + 1} / ${totalPages}`,
      callback_data: `admin:orders:${filter}:${page}`,
    });
    if (page + 1 < totalPages) {
      nav.push({ text: 'Вперёд ▶', callback_data: `admin:orders:${filter}:${page + 1}` });
    }
    blocks.push(richButtonsRow(nav));
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Админ-панель',
        icon: 'shield',
        fallback: '🛡️',
        callback_data: 'menu:admin',
      },
      {
        text: 'На главную',
        icon: 'home',
        fallback: '🏠',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderRevisionPresets(orderId) {
  const blocks = [
    richTitle('alert', '✏️', `Отправить на правку заказ #${orderId}`),
    {
      type: 'paragraph',
      text: 'Выберите готовую причину или напишите свой комментарий одним сообщением (или /cancel):',
    },
    ...REVISION_PRESETS.map((text, idx) =>
      richButtonsRow([
        {
          text: text.slice(0, 52) + (text.length > 52 ? '…' : ''),
          callback_data: `order:rev_preset:${orderId}:${idx}`,
        },
      ]),
    ),
    richButtonsRow([
      {
        text: 'Отмена',
        icon: 'alert',
        fallback: '⚠️',
        callback_data: `order:view:${orderId}`,
        style: 'danger',
      },
    ]),
  ];
  return { rich_message: { blocks } };
}

export function renderRefundPresets(orderId) {
  const blocks = [
    richTitle('lock', '💸', `Отклонить и вернуть Stars (#${orderId})`),
    {
      type: 'paragraph',
      text: 'Выберите причину отказа и автоматического возврата Stars или напишите свою текстом (или /cancel):',
    },
    ...REFUND_PRESETS.map((text, idx) =>
      richButtonsRow([
        {
          text: text.slice(0, 52) + (text.length > 52 ? '…' : ''),
          callback_data: `order:ref_preset:${orderId}:${idx}`,
          style: 'danger',
        },
      ]),
    ),
    richButtonsRow([
      {
        text: 'Отмена',
        icon: 'alert',
        fallback: '⚠️',
        callback_data: `order:view:${orderId}`,
      },
    ]),
  ];
  return { rich_message: { blocks } };
}
