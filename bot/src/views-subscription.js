import { formatExpiryDateMsk } from './badge-admin.js';
import {
  AVATAR_FRAMES,
  BADGE_BACKDROPS,
  CHAT_CARD_STYLES,
  CHAT_THEMES,
  NAME_PAINTS,
  SUBSCRIPTION_PLANS,
  canSwapSubscriberBadge,
  getEffectiveUserCosmetics,
  isUserSubscriber,
} from './subscription.js';
import { richButtonsRow, richEmoji, richTable, richTitle } from './views.js';

function findPresetLabel(list, id) {
  const found = list.find((item) => item.id === id);
  return found ? found.label : 'Нет';
}

function chunkButtons(items, perRow = 2) {
  const rows = [];
  for (let i = 0; i < items.length; i += perRow) {
    rows.push(richButtonsRow(items.slice(i, i + perRow)));
  }
  return rows;
}

export function renderSubscriptionHome(user, now = Date.now()) {
  const active = isUserSubscriber(user, now);
  const sub = user?.subscription || {};
  const cosmetics = getEffectiveUserCosmetics(user, now);
  const hasVerifiedTikTok = Boolean(user?.tiktok?.verified && user?.tiktok?.handle);
  const planMeta = SUBSCRIPTION_PLANS.find((p) => p.id === sub.planId);
  const baseMonthlyStars = SUBSCRIPTION_PLANS[0].stars;

  const statusValue = active
    ? `Активна (${planMeta?.label || sub.planId || 'PRO'}) до ${formatExpiryDateMsk(sub.expiresAt)}`
    : Number(sub.expiresAt) > 0
      ? `Истекла ${formatExpiryDateMsk(sub.expiresAt)} (косметика скрыта)`
      : 'Не активна';

  const tiktokLine = hasVerifiedTikTok
    ? `@${user.tiktok.handle} (виден всем)`
    : 'Не привязан (косметику увидят все после /tiktok)';

  const paintPresetsCount = NAME_PAINTS.filter((p) => p.id !== 'none' && p.id !== 'custom').length;
  const framePresetsCount = AVATAR_FRAMES.filter((p) => p.id !== 'none').length;
  const backdropPresetsCount = BADGE_BACKDROPS.filter(
    (p) => p.id !== 'none' && p.id !== 'custom',
  ).length;
  const chatThemePresetsCount = CHAT_THEMES.filter((p) => p.id !== 'none').length;
  const chatCardPresetsCount = CHAT_CARD_STYLES.filter((p) => p.id !== 'none').length;

  const tariffRows = SUBSCRIPTION_PLANS.map((plan) => {
    const perMonth = Math.round(plan.stars / plan.months);
    const saved = baseMonthlyStars * plan.months - plan.stars;
    const detail =
      saved > 0
        ? `${plan.stars} ⭐ (~${perMonth} ⭐/мес · экономия ${saved} ⭐)`
        : `${plan.stars} ⭐ (${perMonth} ⭐/мес)`;
    return [`${plan.label} (${plan.days} дн.)`, detail];
  });

  const blocks = [
    richTitle('star', '👑', 'Подписка TikTok Octo'),
    {
      type: 'paragraph',
      text: 'Подписка открывает совместный просмотр видео, расширенную косметику профиля и чатов, анимированный GIF-значок и приоритет поддержки. Все эффекты видят другие пользователи клиента.',
    },
    richTable([
      ['Статус', statusValue],
      ['TikTok-профиль', tiktokLine],
      ['Значок', cosmetics.badge?.title || 'Не выбран'],
    ]),
    {
      type: 'paragraph',
      text: { type: 'bold', text: 'Что входит в подписку:' },
    },
    richTable([
      [
        '🎬 Watch Party',
        'Создание комнат совместного просмотра видео с друзьями — гости подключаются бесплатно.',
      ],
      [
        '🎨 Профиль',
        `Краска и свечение ника (${paintPresetsCount} пресетов + свой градиент), ${framePresetsCount} рамок аватарки и ${backdropPresetsCount} фонов значков (+ свои цвета).`,
      ],
      [
        '✨ Свой GIF-значок',
        'Загрузка PNG, JPEG, WebP или анимированного GIF (до 256 КБ) с бесплатной сменой раз в 7 дней.',
      ],
      [
        '💬 Чаты и статус',
        `${chatThemePresetsCount} тем чата, ${chatCardPresetsCount} стилей карточки в списке чатов и ручной статус (эмодзи + текст до 60 символов).`,
      ],
      [
        '⚡ Приоритет',
        'Повышенный приоритет обращений в /feedback и ускоренное рассмотрение заявок.',
      ],
    ]),
    {
      type: 'paragraph',
      text: { type: 'bold', text: 'Тарифы Telegram Stars:' },
    },
    richTable(tariffRows),
    {
      type: 'details',
      summary: 'Как активировать и продлить',
      blocks: [
        {
          type: 'paragraph',
          text: [
            '1. Оплатите подходящий срок кнопкой ниже — подписка активируется мгновенно (повторная оплата продлевает текущий срок).\n',
            '2. Нажмите ',
            { type: 'bold', text: '«Привязать клиент»' },
            ' и введите код в приложении: ',
            { type: 'bold', text: 'Настройки → Подписка' },
            '.\n',
            '3. Подтвердите TikTok через ',
            { type: 'code', text: '/tiktok' },
            ', чтобы косметику видели все пользователи. После окончания срока настройки сохраняются, но эффекты скрываются до продления.',
          ],
        },
      ],
    },
    ...chunkButtons(
      SUBSCRIPTION_PLANS.map((plan) => ({
        text: `${plan.label} · ${plan.stars} ⭐`,
        callback_data: `sub:buy:${plan.id}`,
        style: plan.id === '3m' ? 'primary' : undefined,
      })),
      2,
    ),
  ];

  if (active) {
    blocks.push(
      richButtonsRow([
        { text: '🎨 Моя косметика', callback_data: 'sub:cosmetics', style: 'primary' },
        { text: '✨ Значок подписки', callback_data: 'sub:badge_swap' },
      ]),
    );
  }

  const accountActionBtns = [];
  if (active && hasVerifiedTikTok) {
    accountActionBtns.push({
      text: '🔗 Привязать клиент',
      callback_data: 'sub:link_code',
      style: 'primary',
    });
  }
  if (!hasVerifiedTikTok) {
    accountActionBtns.push({
      text: '🔗 Привязать TikTok',
      callback_data: 'tiktok:start',
      style: active ? 'primary' : undefined,
    });
  }
  if (accountActionBtns.length > 0) {
    blocks.push(richButtonsRow(accountActionBtns));
  }
  blocks.push(
    richButtonsRow([
      { text: '⭐ Магазин', callback_data: 'menu:shop' },
      { text: '🏠 Главная', callback_data: 'menu:home' },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderSubscriptionLinkCode(code, expiresInMin = 10, handle = '') {
  return {
    rich_message: {
      blocks: [
        richTitle('key', '🔑', 'Привязка клиента TikTok Octo'),
        {
          type: 'paragraph',
          text: [
            'Откройте ',
            { type: 'bold', text: 'Настройки → Подписка' },
            ' в клиенте TikTok Octo и введите этот одноразовый код:\n\n',
            { type: 'code', text: code },
            `\n\nКод действует ${expiresInMin} минут`,
            ...(handle
              ? [
                  ' и сработает только в клиенте, где выполнен вход в ',
                  { type: 'code', text: `@${handle}` },
                  '.',
                ]
              : [' и привязывает ваш аккаунт к этому профилю Telegram.']),
          ],
        },
        richButtonsRow([
          { text: '👑 Подписка', callback_data: 'menu:subscription', style: 'primary' },
          { text: '🏠 Главная', callback_data: 'menu:home' },
        ]),
      ],
    },
  };
}

export function renderSubscriptionCosmeticsMenu(user, now = Date.now()) {
  const active = isUserSubscriber(user, now);
  if (!active) {
    return renderSubscriptionHome(user, now);
  }
  const c = getEffectiveUserCosmetics(user, now);
  const statusLabel =
    c.status.emoji || c.status.text
      ? `${c.status.emoji ? `${c.status.emoji} ` : ''}${c.status.text || ''}`.trim()
      : 'Не задан';

  const blocks = [
    richTitle('palette', '🎨', 'Косметика подписки'),
    richTable([
      [
        'Краска ника',
        `${findPresetLabel(NAME_PAINTS, c.paint.preset)}${c.paint.glow ? ' + свечение' : ''}`,
      ],
      ['Рамка аватарки', findPresetLabel(AVATAR_FRAMES, c.avatarFrame)],
      ['Фон значков', findPresetLabel(BADGE_BACKDROPS, c.badgeBackdrop.preset)],
      ['Тема чата', findPresetLabel(CHAT_THEMES, c.chatTheme)],
      ['Карточка чата', findPresetLabel(CHAT_CARD_STYLES, c.chatCard)],
      ['Статус', statusLabel],
    ]),
    {
      type: 'paragraph',
      text: [
        richEmoji('sparkle', 'ℹ️'),
        ' Тонкая настройка своих градиентов доступна также в самом приложении в разделе «Подписка».',
      ],
    },
    richButtonsRow([
      { text: '🎨 Краска ника', callback_data: 'sub:pick:paint' },
      { text: '🖼️ Рамка аватарки', callback_data: 'sub:pick:frame' },
    ]),
    richButtonsRow([
      { text: '✨ Фон значков', callback_data: 'sub:pick:backdrop' },
      { text: '🎭 Тема чата', callback_data: 'sub:pick:chatTheme' },
    ]),
    richButtonsRow([
      { text: '🪪 Карточка чата', callback_data: 'sub:pick:chatCard' },
      {
        text: c.paint.glow ? '💡 Свечение: вкл' : '⚫ Свечение: выкл',
        callback_data: 'sub:toggle:glow',
      },
    ]),
    richButtonsRow([
      { text: '💬 Задать статус', callback_data: 'sub:status_prompt' },
      ...(c.status.emoji || c.status.text
        ? [{ text: '🧹 Очистить статус', callback_data: 'sub:status_clear' }]
        : []),
    ]),
    richButtonsRow([
      { text: '🗑️ Сбросить всё', callback_data: 'sub:reset_cosmetics', style: 'danger' },
      { text: '👑 Подписка', callback_data: 'menu:subscription', style: 'primary' },
    ]),
  ];

  return { rich_message: { blocks } };
}

export function renderSubscriptionPresetPicker(kind, user, now = Date.now()) {
  const c = getEffectiveUserCosmetics(user, now);
  const configs = {
    paint: {
      title: 'Краска ника',
      icon: '🎨',
      items: NAME_PAINTS,
      current: c.paint.preset,
    },
    frame: {
      title: 'Рамка вокруг аватарки',
      icon: '🖼️',
      items: AVATAR_FRAMES,
      current: c.avatarFrame,
    },
    backdrop: {
      title: 'Фон под значки',
      icon: '✨',
      items: BADGE_BACKDROPS,
      current: c.badgeBackdrop.preset,
    },
    chatTheme: {
      title: 'Оформление для чатов',
      icon: '🎭',
      items: CHAT_THEMES,
      current: c.chatTheme,
    },
    chatCard: {
      title: 'Выделение карточки в списке чатов',
      icon: '🪪',
      items: CHAT_CARD_STYLES,
      current: c.chatCard,
    },
  };
  const cfg = configs[kind];
  if (!cfg) return renderSubscriptionCosmeticsMenu(user, now);

  const buttons = cfg.items.map((item) => {
    const selected = item.id === cfg.current;
    return {
      text: selected ? `✅ ${item.label}` : `${cfg.icon} ${item.label}`,
      callback_data: `sub:set:${kind}:${item.id}`,
      style: selected ? 'primary' : undefined,
    };
  });

  return {
    rich_message: {
      blocks: [
        richTitle('palette', '🎨', cfg.title),
        {
          type: 'paragraph',
          text: 'Выберите вариант оформления. Изменение сразу попадёт в общий снимок косметики для всех пользователей клиента.',
        },
        ...chunkButtons(buttons, 2),
        richButtonsRow([{ text: '◀️ Назад к косметике', callback_data: 'sub:cosmetics' }]),
      ],
    },
  };
}

export function renderSubBadgeSwapPrompt(user, now = Date.now()) {
  const active = isUserSubscriber(user, now);
  if (!active) return renderSubscriptionHome(user, now);

  const hasVerifiedTikTok = Boolean(user?.tiktok?.verified && user?.tiktok?.handle);
  if (!hasVerifiedTikTok) {
    return {
      rich_message: {
        blocks: [
          richTitle('sparkle', '✨', 'Значок подписки'),
          {
            type: 'paragraph',
            text: 'Чтобы загрузить свой значок (включая GIF-анимацию), сначала привяжите и подтвердите свой TikTok-аккаунт.',
          },
          richButtonsRow([
            { text: '🔗 Привязать TikTok', callback_data: 'tiktok:start', style: 'primary' },
            { text: '◀️ Назад', callback_data: 'menu:subscription' },
          ]),
        ],
      },
    };
  }

  const swapCheck = canSwapSubscriberBadge(user, now);
  if (!swapCheck.ok) {
    return {
      rich_message: {
        blocks: [
          richTitle('sparkle', '✨', 'Значок подписки'),
          {
            type: 'paragraph',
            text: [
              'Бесплатная смена значка по подписке доступна ',
              { type: 'bold', text: '1 раз в 7 дней' },
              `.\nСледующая бесплатная смена откроется: `,
              { type: 'bold', text: formatExpiryDateMsk(swapCheck.nextAt) },
              '.',
            ],
          },
          richButtonsRow([
            { text: '◀️ Назад', callback_data: 'menu:subscription', style: 'primary' },
          ]),
        ],
      },
    };
  }

  return {
    rich_message: {
      blocks: [
        richTitle('sparkle', '✨', 'Свой / анимированный значок подписки'),
        {
          type: 'paragraph',
          text: [
            'Подписчики могут загрузить свой значок ',
            { type: 'code', text: 'PNG / JPEG / WebP / GIF' },
            ' (до 256 КБ) для профиля ',
            { type: 'code', text: `@${user.tiktok.handle}` },
            ' и бесплатно менять его раз в неделю. Заявка попадает в приоритетную модерацию.',
          ],
        },
        richButtonsRow([
          { text: '📤 Загрузить значок', callback_data: 'sub:badge_swap_start', style: 'primary' },
          { text: '◀️ Назад', callback_data: 'menu:subscription' },
        ]),
      ],
    },
  };
}

export function renderAdminSubGrantPrompt() {
  return {
    rich_message: {
      blocks: [
        richTitle('star', '👑', 'Выдать подписку'),
        {
          type: 'paragraph',
          text: [
            'Отправьте Telegram ID, ',
            { type: 'code', text: '@tg_username' },
            ' или TikTok ',
            { type: 'code', text: '@handle' },
            ', чтобы выбрать срок подписки и активировать её пользователю без оплаты.',
          ],
        },
        richButtonsRow([
          {
            text: '❌ Отмена',
            callback_data: 'admin:cancel',
            style: 'danger',
          },
        ]),
      ],
    },
  };
}

export function renderAdminSubGrantMenu(targetUser, now = Date.now()) {
  const active = isUserSubscriber(targetUser, now);
  const sub = targetUser?.subscription || {};
  const planMeta = SUBSCRIPTION_PLANS.find((p) => p.id === sub.planId);
  const tgLabel = targetUser?.username
    ? `@${targetUser.username} (${targetUser.id})`
    : `${targetUser?.firstName || 'Пользователь'} (${targetUser?.id})`;
  const ttLabel = targetUser?.tiktok?.handle
    ? `@${targetUser.tiktok.handle}${targetUser.tiktok.verified ? ' ✓' : ' (не подтверждён)'}`
    : 'Не привязан';
  const statusValue = active
    ? `Активна (${planMeta?.label || sub.planId || 'PRO'}) до ${formatExpiryDateMsk(sub.expiresAt)}`
    : Number(sub.expiresAt) > 0
      ? `Истекла ${formatExpiryDateMsk(sub.expiresAt)}`
      : 'Не активна';

  const blocks = [
    richTitle('star', '👑', 'Выдать подписку'),
    richTable([
      ['Пользователь', tgLabel],
      ['TikTok', ttLabel],
      ['Подписка', statusValue],
    ]),
    {
      type: 'paragraph',
      text: active
        ? 'Выберите срок — он продлит текущую активную подписку.'
        : 'Выберите срок бесплатной активации подписки TikTok Octo:',
    },
    ...chunkButtons(
      SUBSCRIPTION_PLANS.map((plan) => ({
        text: `👑 ${plan.label}`,
        callback_data: `admin:sub_grant_apply:${targetUser.id}:${plan.id}`,
        style: plan.id === '3m' ? 'primary' : undefined,
      })),
      2,
    ),
    richButtonsRow([
      { text: '🔍 Другой', callback_data: 'admin:sub_grant_start' },
      { text: '👤 Досье', callback_data: `staff:dossier:${targetUser.id}` },
      { text: '🛡️ Админка', callback_data: 'menu:admin' },
    ]),
  ];

  return { rich_message: { blocks } };
}
