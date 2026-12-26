import { formatDurationShort, formatExpiryDateMsk } from './badge-admin.js';
import {
  ALL_BADGE_ICONS,
  BADGE_ICON_MAP,
  UI_EMOJI,
  getBadgeIconMeta,
  resolveBadgeEmojiNode,
} from './emojis.js';
import { hasPermission } from './staff.js';
import { OS_LABELS } from './storage.js';

export const PLUGINS_CHANNEL_URL = 'https://t.me/octo_plugins';
export const SUPPORT_CONTACT_URL = 'https://t.me/itschur';

export const FEEDBACK_TOPICS = {
  bug: {
    label: 'Баг в клиенте',
    hint: 'Опишите проблему, укажите вашу ОС и версию TikTok Octo. Можно прикрепить скриншот.',
  },
  idea: {
    label: 'Идея или улучшение',
    hint: 'Расскажите, какой функции не хватает в клиенте и как она должна работать.',
  },
  plugins: {
    label: 'Плагины и SDK',
    hint: 'Задайте вопрос по API window.octo, публикации плагина или песочнице.',
  },
  badge: {
    label: 'Заявка на бейдж',
    hint: 'Укажите ваш TikTok (если ещё не привязан) и расскажите о вкладе в проект.',
  },
  general: {
    label: 'Общий вопрос',
    hint: 'Опишите ваш вопрос одним сообщением — можно прикрепить скриншот или файл.',
  },
};

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatNotifyList(notifyOs = []) {
  if (!Array.isArray(notifyOs) || notifyOs.length === 0) return 'выкл';
  return notifyOs.map((os) => OS_LABELS[os] || os).join(', ');
}

function trimReleaseNotes(body, maxLen = 900) {
  const clean = String(body || '')
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s*/gm, '')
    .trim();
  if (!clean) return 'Список изменений доступен на GitHub.';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).trimEnd()}…`;
}

export function richEmoji(key, fallback = '•') {
  const id = UI_EMOJI[key];
  if (!id) return fallback;
  return {
    type: 'custom_emoji',
    custom_emoji_id: id,
    alternative_text: fallback,
  };
}

export function richTitle(iconKey, fallback, title, suffix = null) {
  const parts = [richEmoji(iconKey, fallback), { type: 'bold', text: ` ${title}` }];
  if (suffix) parts.push(suffix);
  return { type: 'paragraph', text: parts };
}

export function richTable(rows) {
  return {
    type: 'table',
    is_bordered: true,
    cells: rows.map(([label, value]) => [
      { text: label, align: 'left', valign: 'middle' },
      { text: value, align: 'left', valign: 'middle' },
    ]),
  };
}

function badgeIconFallback(iconId, def = '🏅') {
  return BADGE_ICON_MAP[iconId]?.fallback || getBadgeIconMeta(iconId)?.fallback || def;
}

export function stripButtonEmojis(text) {
  return String(text || '')
    .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D\u20E3]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const BUTTON_EMOJI_TO_UI_KEY = {
  '✨': 'sparkle',
  '🎁': 'sparkle',
  '🎉': 'party',
  '➕': 'sparkle',
  '🎟': 'sparkle',
  '♾': 'sparkle',
  '💡': 'lightbulb',
  '🆕': 'sparkle',
  '🌊': 'sparkle',
  '📦': 'download',
  '📥': 'download',
  '🤍': 'heart',
  '💍': 'heart',
  '⭐': 'star',
  '🏅': 'medal',
  '🎒': 'backpack',
  '👑': 'crown',
  '🏆': 'trophy',
  '💬': 'chat',
  '❓': 'chat',
  '🔗': 'link',
  '📖': 'docs',
  '🧾': 'docs',
  '📋': 'docs',
  '📜': 'docs',
  '📚': 'docs',
  '📝': 'docs',
  '📊': 'chart',
  '🧩': 'plugin',
  '⚙': 'gear',
  '🎮': 'gamepad',
  '🎛': 'sliders',
  '🔔': 'bell',
  '⏳': 'hourglass',
  '📌': 'pin',
  '🏠': 'home',
  '✅': 'check',
  '🏁': 'check',
  '👍': 'thumbs_up',
  '🔒': 'lock',
  '🚫': 'lock',
  '🔇': 'lock',
  '🚪': 'lock',
  '🔑': 'key',
  '👤': 'key',
  '🔓': 'key',
  '🪪': 'key',
  '💻': 'code',
  '🤖': 'code',
  '⌨': 'terminal',
  '🌐': 'globe',
  '🌍': 'globe',
  '🔍': 'globe',
  '👁': 'eye',
  '⚠': 'alert',
  '❌': 'alert',
  '🗑': 'alert',
  '🚨': 'alert',
  '👎': 'alert',
  '🧹': 'alert',
  '🎨': 'palette',
  '✏': 'wand',
  '🖼': 'camera',
  '🎭': 'palette',
  '🌿': 'branch',
  '🔄': 'branch',
  '🐛': 'bug',
  '🧪': 'bug',
  '🚀': 'rocket',
  '📤': 'send',
  '⚡': 'bolt',
  '🛡': 'shield',
  '⚖': 'shield',
  '✋': 'shield',
  '⚔': 'swords',
  '🤝': 'handshake',
  '👥': 'users',
  '👋': 'wave',
  '🙋': 'wave',
  '📢': 'megaphone',
  '📰': 'megaphone',
  '📨': 'send',
  '🍎': 'apple',
  '🪙': 'coin',
  '📅': 'calendar',
  '🕒': 'clock',
};

const LEADING_BUTTON_EMOJI_RE = /^([\p{Extended_Pictographic}\uFE0E\uFE0F\u200D\u20E3]+)\s+(.+)$/u;

export function richBtn({ text, icon, fallback, style, callback_data, url }) {
  const cleanText = String(text || '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  let richText = cleanText;
  if (icon) {
    richText = [richEmoji(icon, fallback || '•'), ` ${cleanText}`];
  } else {
    const match = cleanText.match(LEADING_BUTTON_EMOJI_RE);
    if (match) {
      const lead = match[1];
      const normalized = lead.replace(/\uFE0F/g, '');
      const uiKey = BUTTON_EMOJI_TO_UI_KEY[lead] || BUTTON_EMOJI_TO_UI_KEY[normalized];
      if (uiKey && UI_EMOJI[uiKey]) {
        richText = [richEmoji(uiKey, lead), ` ${match[2]}`];
      }
    }
  }
  const btn = {
    text: richText,
  };
  if (style) btn.style = style;
  if (callback_data) btn.callback_data = callback_data;
  if (url) btn.url = url;
  return btn;
}

export function richButtonsRow(buttons) {
  return {
    type: 'buttons',
    buttons: buttons.map(richBtn),
  };
}

function tiktokCellValue(tiktok) {
  if (!tiktok || !tiktok.handle) return 'Не привязан';
  const mark = tiktok.verified ? ' ✓' : ' (ожидает проверки)';
  return [
    {
      type: 'url',
      text: `@${tiktok.handle}`,
      url: `https://www.tiktok.com/@${tiktok.handle}`,
    },
    mark,
  ];
}

/**
 * Главное меню TikTok Octo (самобытная структура и тексты).
 */
export function renderHome(user, snapshot, badgeMeta = null, staffOrIsAdmin = false) {
  const { latest } = snapshot;
  const badge = user.badge || 'Пользователь';
  const badgeIconNode = resolveBadgeEmojiNode(badgeMeta?.icon || user.badgeIcon);
  const versionLine = latest.version ? `${latest.version} · ${latest.dateRu}` : latest.dateRu;
  const isStaffMember = Boolean(staffOrIsAdmin);
  const canContest =
    staffOrIsAdmin === true ||
    (typeof staffOrIsAdmin === 'object' &&
      staffOrIsAdmin &&
      hasPermission(staffOrIsAdmin, 'contests'));
  const panelBtnLabel =
    typeof staffOrIsAdmin === 'object' && staffOrIsAdmin && staffOrIsAdmin.rank < 60
      ? staffOrIsAdmin.shortLabel || 'Модерация'
      : 'Админка';

  const blocks = [
    richTitle('sparkle', '✨', 'TikTok Octo'),
    {
      type: 'paragraph',
      text: 'Нативный клиент TikTok на базе Electron: мини-плеер, менеджер загрузок, плагины в песочнице и темы Material You.',
    },
    richTable([
      ['Релиз', { type: 'code', text: versionLine }],
      ['Профиль TikTok', tiktokCellValue(user.tiktok)],
      ['Роль / бейдж', [badgeIconNode, ` ${badge}`]],
    ]),
    richButtonsRow([
      {
        text: latest.version ? `📦 Скачать ${latest.version}` : '📦 Скачать',
        callback_data: 'menu:download',
        style: 'primary',
      },
      {
        text: '⭐ Магазин',
        callback_data: 'menu:shop',
      },
    ]),
    richButtonsRow([
      {
        text: '🔗 TikTok',
        callback_data: 'menu:tiktok',
      },
      {
        text: '🏅 Бейджи',
        callback_data: 'menu:badge',
      },
    ]),
    richButtonsRow([
      {
        text: '💬 Поддержка',
        callback_data: 'menu:feedback',
      },
      {
        text: '🧩 Плагины',
        url: PLUGINS_CHANNEL_URL,
      },
    ]),
    richButtonsRow([
      {
        text: '🤍 Поддержать',
        callback_data: 'menu:support',
      },
    ]),
    richButtonsRow([
      {
        text: '📖 SDK',
        callback_data: 'menu:docs',
      },
      {
        text: '🌐 Ссылки',
        callback_data: 'menu:links',
      },
    ]),
    ...(isStaffMember
      ? [
          richButtonsRow([
            {
              text: `🛡️ ${panelBtnLabel}`,
              callback_data: 'menu:admin',
            },
            ...(canContest
              ? [
                  {
                    text: '🎁 Розыгрыш',
                    callback_data: 'admin:contests',
                    style: 'primary',
                  },
                ]
              : []),
          ]),
        ]
      : []),
  ];

  return { rich_message: { blocks } };
}

/**
 * Экран выбора темы обращения в поддержку.
 */
export function renderFeedbackMenu(user) {
  const blocks = [
    richTitle('chat', '💬', 'Центр поддержки'),
    {
      type: 'paragraph',
      text: 'Выберите тему обращения — это поможет быстрее разобрать ваш запрос.',
    },
    ...(user.activeTicketId
      ? [
          {
            type: 'paragraph',
            text: {
              type: 'italic',
              text: `У вас есть открытое обращение #${user.activeTicketId}.`,
            },
          },
          richButtonsRow([
            {
              text: `🔒 Закрыть #${user.activeTicketId}`,
              callback_data: `ticket:close:${user.activeTicketId}`,
              style: 'danger',
            },
          ]),
        ]
      : []),
    richButtonsRow([
      {
        text: '🐛 Баг',
        callback_data: 'feedback:topic:bug',
      },
      {
        text: '💡 Идея',
        callback_data: 'feedback:topic:idea',
      },
    ]),
    richButtonsRow([
      {
        text: '🧩 Плагины / SDK',
        callback_data: 'feedback:topic:plugins',
      },
      {
        text: '🏅 Бейдж',
        callback_data: 'feedback:topic:badge',
      },
    ]),
    richButtonsRow([
      {
        text: '💬 Вопрос',
        callback_data: 'feedback:topic:general',
      },
      {
        text: '❓ FAQ',
        callback_data: 'menu:faq',
      },
    ]),
    richButtonsRow([
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  ];

  return { rich_message: { blocks } };
}

/**
 * Экран скачивания и уведомлений о сборках.
 */
export function renderDownload(user, snapshot) {
  const { latest } = snapshot;
  const notifySet = new Set(user.notifyOs || []);
  const notifyText = formatNotifyList(user.notifyOs);
  const notes = trimReleaseNotes(latest.body);

  const blocks = [
    richTitle(
      'download',
      '📦',
      'Установщики TikTok Octo',
      latest.version ? { type: 'code', text: ` ${latest.version}` } : null,
    ),
    richTable([
      ['Выпуск', latest.dateRu],
      ['Windows', latest.status.windows],
      ['Linux', latest.status.linux],
      ['macOS', latest.status.macos],
      ['Оповещения', notifyText],
    ]),
    {
      type: 'paragraph',
      text: {
        type: 'italic',
        text: 'Выберите вашу ОС ниже, чтобы получать уведомление о выходе новой сборки.',
      },
    },
    {
      type: 'details',
      summary: 'Что нового в релизе',
      blocks: [{ type: 'paragraph', text: notes }],
    },
  ];

  const winRow = [];
  if (latest.assets.windows.setupUrl) {
    winRow.push({
      text: '🪟 Win Setup',
      url: latest.assets.windows.setupUrl,
      style: 'primary',
    });
  }
  if (latest.assets.windows.portableUrl) {
    winRow.push({
      text: '🪟 Win Portable',
      url: latest.assets.windows.portableUrl,
    });
  }
  if (winRow.length > 0) blocks.push(richButtonsRow(winRow));

  const unixRow = [];
  if (latest.assets.linux.appImageUrl) {
    unixRow.push({ text: '🐧 Linux AppImage', url: latest.assets.linux.appImageUrl });
  }
  if (latest.assets.linux.debUrl) {
    unixRow.push({ text: '🐧 Linux .deb', url: latest.assets.linux.debUrl });
  }
  if (unixRow.length > 0) blocks.push(richButtonsRow(unixRow));

  const macRow = [];
  if (latest.assets.macos.dmgUrl) {
    macRow.push({ text: '🍎 macOS .dmg', url: latest.assets.macos.dmgUrl });
  }
  if (latest.assets.macos.zipUrl) {
    macRow.push({ text: '🍎 macOS .zip', url: latest.assets.macos.zipUrl });
  }
  if (macRow.length > 0) blocks.push(richButtonsRow(macRow));

  blocks.push(
    richButtonsRow([
      {
        text: '💻 Релиз на GitHub',
        url: latest.htmlUrl,
      },
    ]),
  );

  const osBtn = (os, label) => ({
    text: label,
    callback_data: `notify:toggle:${os}`,
    ...(notifySet.has(os) ? { style: 'primary' } : {}),
  });
  blocks.push(
    richButtonsRow([
      osBtn('windows', '🪟 Windows'),
      osBtn('linux', '🐧 Linux'),
      osBtn('macos', '🍎 macOS'),
    ]),
  );

  blocks.push(
    richButtonsRow([
      {
        text: '🧪 Тест-сборки',
        callback_data: 'menu:prereleases',
      },
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

/**
 * Экран привязки TikTok-аккаунта и синхронизации бейджа из клиента.
 */
export function renderTikTokAccount(user, clientBadgesOrBadge = null) {
  const tt = user.tiktok;
  const badgesList = Array.isArray(clientBadgesOrBadge)
    ? clientBadgesOrBadge
    : clientBadgesOrBadge
      ? [clientBadgesOrBadge]
      : [];
  const firstBadge = badgesList[0] || null;
  const blocks = [];

  if (!tt || !tt.handle) {
    blocks.push(
      richTitle('key', '🔑', 'Профиль TikTok'),
      {
        type: 'paragraph',
        text: 'Привяжите ваш TikTok-аккаунт, чтобы подтвердить владение профилем, автоматически подтянуть бейдж из клиента и ускорить ответы поддержки.',
      },
      richTable([['Состояние', 'Не привязан']]),
      richButtonsRow([
        {
          text: '🔗 Привязать',
          callback_data: 'tiktok:link',
          style: 'primary',
        },
      ]),
    );
  } else {
    const statusText = tt.verified ? 'Подтверждён ✓' : 'Ожидает проверки';
    let badgeCell = tt.verified ? 'Не назначен' : 'Доступен после подтверждения';
    if (tt.verified && badgesList.length === 1) {
      badgeCell = [
        resolveBadgeEmojiNode(firstBadge.icon),
        ` ${firstBadge.title}${firstBadge.image ? ' 🖼️' : ''}`,
      ];
    } else if (tt.verified && badgesList.length > 1) {
      badgeCell = [
        resolveBadgeEmojiNode(firstBadge.icon),
        ` ${badgesList.map((b) => `${b.title}${b.image ? ' 🖼️' : ''}`).join(' · ')}`,
      ];
    }

    const rows = [
      [
        'Профиль',
        { type: 'url', text: `@${tt.handle}`, url: `https://www.tiktok.com/@${tt.handle}` },
      ],
      ...(tt.nickname ? [['Имя', tt.nickname]] : []),
      ['Статус', statusText],
      [badgesList.length > 1 ? `Бейджи (${badgesList.length})` : 'Бейдж в клиенте', badgeCell],
    ];

    blocks.push(richTitle('key', '🔑', 'Профиль TikTok'), richTable(rows));

    if (!tt.verified) {
      blocks.push(
        {
          type: 'paragraph',
          text: [
            { type: 'bold', text: 'Как подтвердить профиль:\n' },
            '1. Откройте ваш профиль в приложении TikTok или в клиенте TikTok Octo (экран ',
            { type: 'bold', text: '«Изменить профиль»' },
            ', где виден ',
            { type: 'code', text: `@${tt.handle}` },
            ').\n',
            '2. Нажмите кнопку ниже и прикрепите скриншот для проверки администратором.',
          ],
        },
        richButtonsRow([
          {
            text: '✅ Подтвердить',
            callback_data: 'tiktok:request_verify',
            style: 'primary',
          },
        ]),
      );
    } else {
      blocks.push(
        richButtonsRow([
          {
            text: '🎒 Гардероб',
            callback_data: 'menu:wardrobe',
            style: 'primary',
          },
          {
            text: '⭐ Купить ещё',
            callback_data: 'menu:shop',
          },
        ]),
      );
      if (firstBadge) {
        blocks.push(
          richButtonsRow([
            {
              text: '🔄 Обновить бейдж',
              callback_data: 'tiktok:sync_badge',
            },
          ]),
        );
      }
    }

    blocks.push(
      richButtonsRow([
        {
          text: '✏️ Сменить ник',
          callback_data: 'tiktok:link',
        },
        {
          text: '🔓 Отвязать',
          callback_data: 'tiktok:unlink',
          style: 'danger',
        },
      ]),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

/**
 * Список последних / pre-release версий.
 */
export function renderPreReleases(snapshot) {
  const list = snapshot.prereleases.length > 0 ? snapshot.prereleases : snapshot.recent.slice(0, 5);

  const blocks = [richTitle('download', '📦', 'Тестовые и последние сборки')];

  if (list.length === 0) {
    blocks.push({
      type: 'paragraph',
      text: 'Тестовых сборок пока нет. Следите за обновлениями на странице релизов GitHub.',
    });
  } else {
    blocks.push(
      richTable(
        list.map((rel) => [
          { type: 'bold', text: rel.version },
          `${rel.prerelease ? 'pre-release' : 'release'} · ${rel.dateRu}`,
        ]),
      ),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: '💻 Релизы GitHub',
        url: `https://github.com/${snapshot.repo}/releases`,
      },
    ]),
    richButtonsRow([
      {
        text: '📦 Скачать',
        callback_data: 'menu:download',
      },
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

/**
 * Экран «Бейджи и роли» (текущий статус пользователя).
 */
export function renderBadge(user, badgeMeta = null, allBadges = []) {
  const badge = user.badge || 'Пользователь';
  const iconName = badgeMeta?.icon || user.badgeIcon || null;
  const description = badgeMeta?.description || user.badgeDescription || null;
  const badgeIconNode = resolveBadgeEmojiNode(iconName);

  const badgesCell =
    Array.isArray(allBadges) && allBadges.length > 1
      ? allBadges.map((b) => b.title).join(' · ')
      : [badgeIconNode, ` ${badge}`];

  const rows = [
    [Array.isArray(allBadges) && allBadges.length > 1 ? 'Мои значки' : 'Текущая роль', badgesCell],
    ...(description ? [['Описание', description]] : []),
    ['Telegram ID', { type: 'code', text: String(user.id) }],
    ['Профиль TikTok', tiktokCellValue(user.tiktok)],
  ];

  const blocks = [
    {
      type: 'paragraph',
      text: [badgeIconNode, { type: 'bold', text: ' Мой бейдж в TikTok Octo' }],
    },
    richTable(rows),
    {
      type: 'paragraph',
      text: 'Бейджи отображаются у ников внутри клиента TikTok Octo и синхронизируются с сервера TikTok Octo. Можно купить обычный значок за 100 ⭐ или кастомный со своей картинкой за 250 ⭐.',
    },
    richButtonsRow([
      {
        text: '⭐ Купить значок',
        callback_data: 'menu:shop',
        style: 'primary',
      },
      ...(user.tiktok?.verified
        ? [
            {
              text: '🎒 Гардероб',
              callback_data: 'menu:wardrobe',
            },
          ]
        : []),
    ]),
    richButtonsRow([
      {
        text: '🧾 Заказы',
        callback_data: 'shop:my_orders',
      },
      {
        text: '✨ Роли',
        callback_data: 'menu:roles',
      },
    ]),
    richButtonsRow([
      {
        text: '🔗 TikTok',
        callback_data: 'menu:tiktok',
      },
      {
        text: '📝 Заявка',
        callback_data: 'feedback:topic:badge',
      },
    ]),
    richButtonsRow([
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  ];

  return { rich_message: { blocks } };
}

/**
 * Список всех ролей из badges.json.
 */
export function renderRoles(badgesConfig) {
  const roles = badgesConfig?.roles || {};
  const entries = Object.entries(roles);

  const blocks = [
    richTitle('star', '⭐', 'Роли сообщества TikTok Octo'),
    {
      type: 'paragraph',
      text: 'Бейджи выдаются участникам за вклад в клиент, плагины, переводы, тестирование и поддержку проекта.',
    },
  ];

  if (entries.length > 0) {
    blocks.push(
      richTable(
        entries.map(([, role]) => [
          [resolveBadgeEmojiNode(role.icon), { type: 'bold', text: ` ${role.title || 'Роль'}` }],
          role.description || '',
        ]),
      ),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: '📝 Подать заявку',
        callback_data: 'feedback:topic:badge',
        style: 'primary',
      },
    ]),
    richButtonsRow([
      {
        text: '🏅 Мой бейдж',
        callback_data: 'menu:badge',
      },
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

/**
 * Экран «Поддержать проект» (связь с @itschur + вклад в проект).
 */
export function renderSupport(repo) {
  const blocks = [
    richTitle('heart', '🤍', 'Поддержать TikTok Octo'),
    {
      type: 'paragraph',
      text: 'TikTok Octo — открытый и бесплатный клиент. Вы можете поддержать проект прямо в боте через Telegram Stars (100 ⭐ за обычный значок или 250 ⭐ за кастомный со своей картинкой) либо написать напрямую создателю.',
    },
    richTable([
      ['Значок в боте', '100 ⭐ обычный / 250 ⭐ кастомный с картинкой'],
      ['Прямая поддержка', 'Перевод или подарок в ЛС @itschur'],
      ['Вклад в клиент', 'Плагины, переводы, PR или поиск багов (бейдж в badges.json)'],
      ['Звезда GitHub', 'Помогает проекту в поиске и рекомендациях'],
    ]),
    richButtonsRow([
      {
        text: '⭐ Купить значок',
        callback_data: 'menu:shop',
        style: 'primary',
      },
      {
        text: '💬 @itschur',
        url: SUPPORT_CONTACT_URL,
      },
    ]),
    richButtonsRow([
      {
        text: '💻 GitHub',
        url: `https://github.com/${repo}`,
      },
      {
        text: '✨ Роли',
        callback_data: 'menu:roles',
      },
    ]),
    richButtonsRow([
      {
        text: '📝 Заявка',
        callback_data: 'feedback:topic:badge',
      },
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  ];

  return { rich_message: { blocks } };
}

/**
 * Экран «Ресурсы проекта».
 */
export function renderLinks(repo) {
  const blocks = [
    richTitle('globe', '🌐', 'Ресурсы TikTok Octo'),
    {
      type: 'paragraph',
      text: 'Официальные ссылки проекта, исходный код, каталог плагинов и история версий:',
    },
    richButtonsRow([
      {
        text: '📢 Канал плагинов',
        url: PLUGINS_CHANNEL_URL,
        style: 'primary',
      },
    ]),
    richButtonsRow([
      {
        text: '💻 GitHub',
        url: `https://github.com/${repo}`,
      },
      {
        text: '🚀 Релизы',
        url: `https://github.com/${repo}/releases`,
      },
    ]),
    richButtonsRow([
      {
        text: '🐛 Баги',
        url: `https://github.com/${repo}/issues`,
      },
      {
        text: '📝 Changelog',
        url: `https://github.com/${repo}/blob/main/CHANGELOG.md`,
      },
    ]),
    richButtonsRow([
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  ];

  return { rich_message: { blocks } };
}

/**
 * Экран «Справочник и SDK» с прямыми разделами документации TikTok Octo.
 */
export function renderDocs(repo) {
  const sdkBase = `https://github.com/${repo}/blob/main/docs/plugins/README.md`;
  const pubUrl = `https://github.com/${repo}/blob/main/docs/plugins/PUBLISHING.md`;
  const readmeUrl = `https://github.com/${repo}/blob/main/README.ru.md`;

  const blocks = [
    richTitle('docs', '📖', 'Справочник и SDK плагинов'),
    {
      type: 'paragraph',
      text: 'Документация клиента TikTok Octo: архитектура песочницы, манифест plugin.json, API window.octo и правила публикации.',
    },
    richButtonsRow([
      {
        text: '📖 Гайд SDK',
        url: sdkBase,
        style: 'primary',
      },
    ]),
    richButtonsRow([
      { text: '🚀 Старт', url: `${sdkBase}#быстрый-старт` },
      { text: '🧩 plugin.json', url: `${sdkBase}#манифест-pluginjson` },
    ]),
    richButtonsRow([
      { text: '⚙️ window.octo', url: `${sdkBase}#api` },
      { text: '🔑 Права', url: `${sdkBase}#разрешения` },
    ]),
    richButtonsRow([
      { text: '🛡️ Безопасность', url: `${sdkBase}#безопасность` },
      { text: '📤 Публикация', url: pubUrl },
    ]),
    richButtonsRow([
      { text: '🎛️ Настройки', url: readmeUrl },
      { text: '⌨️ Клавиши', url: `${readmeUrl}#горячие-клавиши` },
    ]),
    richButtonsRow([
      {
        text: '🤖 SKILL.md',
        callback_data: 'menu:ai_skill',
      },
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  ];

  return { rich_message: { blocks } };
}

/**
 * Экран ИИ-ассистента для создания плагинов TikTok Octo.
 */
export function renderAiSkill(repo) {
  const blocks = [
    richTitle('sparkle', '✨', 'ИИ-ассистент для плагинов'),
    {
      type: 'paragraph',
      text: [
        'Файл ',
        { type: 'code', text: 'tiktok-octo-plugins-SKILL.md' },
        ' содержит спецификацию ',
        { type: 'code', text: 'window.octo' },
        ', структуру ',
        { type: 'code', text: 'plugin.json' },
        ' и правила песочницы. С ним ИИ напишет рабочий плагин с первой попытки.\n\n',
        '1. ',
        { type: 'bold', text: 'Antigravity / Claude Code / Cursor:' },
        ' положите файл в папку skills проекта.\n',
        '2. ',
        { type: 'bold', text: 'ChatGPT / Claude Web:' },
        ' прикрепите файл к диалогу и опишите идею плагина.\n',
        '3. ',
        { type: 'bold', text: 'Упаковка:' },
        ' соберите пакет командой ',
        { type: 'code', text: 'node scripts/pack-plugin.js <папка> --out plugins/packages' },
        '.',
        '\n4. ',
        { type: 'bold', text: 'Установка:' },
        ' Плагины → Менеджер плагинов → Установить из файла.',
      ],
    },
    richButtonsRow([
      {
        text: '📥 Скачать SKILL.md',
        callback_data: 'docs:get_skill',
        style: 'primary',
      },
    ]),
    richButtonsRow([
      {
        text: '📖 SDK',
        callback_data: 'menu:docs',
      },
      {
        text: '🧩 Плагины',
        url: PLUGINS_CHANNEL_URL,
      },
    ]),
    richButtonsRow([
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  ];

  return { rich_message: { blocks } };
}

/**
 * Экран «Плагины» (fallback для прямого вызова).
 */
export function renderPlugins(repo) {
  const blocks = [
    richTitle('plugin', '🧩', 'Плагины TikTok Octo'),
    {
      type: 'paragraph',
      text: 'Клиент поддерживает изолированные плагины в песочнице без доступа к Node и файловой системе. Новые плагины и обновления публикуются в нашем Telegram-канале.',
    },
    richButtonsRow([
      {
        text: '🧩 @octo_plugins',
        url: PLUGINS_CHANNEL_URL,
        style: 'primary',
      },
    ]),
    richButtonsRow([
      {
        text: '📖 SDK',
        callback_data: 'menu:docs',
      },
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  ];

  return { rich_message: { blocks } };
}

/**
 * Главная панель администратора / модератора (с учётом прав RBAC).
 */
export function renderAdminPanel(
  stats,
  badgesCount = 0,
  openTicketsCount = 0,
  staffMember = null,
  staffCount = 0,
) {
  const can = (perm) => (!staffMember ? true : hasPermission(staffMember, perm));
  const pendingOrders = stats.pendingOrders || 0;
  const pendingVerify = stats.pendingVerifications || 0;

  const blocks = [
    richTitle(
      'shield',
      '🛡️',
      staffMember
        ? `${staffMember.rank >= 60 ? 'Панель администратора' : 'Панель модератора'} · ${staffMember.roleLabel}`
        : 'Панель администратора',
    ),
    richTable([
      ['Пользователей', { type: 'code', text: String(stats.totalUsers) }],
      [
        'Заказы Stars',
        {
          type: 'code',
          text: `${stats.totalOrders || 0} (${stats.totalStars || 0} ⭐)${pendingOrders > 0 ? ` · ${pendingOrders} ждут` : ''}`,
        },
      ],
      [
        'Обращения',
        { type: 'code', text: `${openTicketsCount} открыто / ${stats.totalTickets} всего` },
      ],
      ['Верификация TikTok', { type: 'code', text: `${pendingVerify} в очереди` }],
      ['Выданных бейджей', { type: 'code', text: String(badgesCount) }],
      ...(staffCount ? [['Команда', { type: 'code', text: String(staffCount) }]] : []),
      [
        'Подписки (W/L/M)',
        {
          type: 'code',
          text: `${stats.subscribers.windows} / ${stats.subscribers.linux} / ${stats.subscribers.macos}`,
        },
      ],
    ]),
  ];

  const rowOrdersVerify = [];
  if (can('orders')) {
    rowOrdersVerify.push({
      text:
        pendingOrders > 0
          ? `🧾 Заказы (${pendingOrders})`
          : `🧾 Заказы (${stats.totalOrders || 0})`,
      callback_data: pendingOrders > 0 ? 'admin:orders:pending_review:0' : 'admin:orders:all:0',
      ...(pendingOrders > 0 ? { style: 'primary' } : {}),
    });
  }
  if (can('tickets')) {
    rowOrdersVerify.push({
      text: `💬 Тикеты (${openTicketsCount})`,
      callback_data: 'admin:tickets:all:0',
    });
  }
  if (rowOrdersVerify.length > 0) blocks.push(richButtonsRow(rowOrdersVerify));

  const rowVerifyFind = [];
  if (can('verify')) {
    rowVerifyFind.push({
      text: `🔗 TikTok (${pendingVerify})`,
      callback_data: 'admin:verifications',
    });
  }
  if (can('users')) {
    rowVerifyFind.push({
      text: '🔍 Поиск',
      callback_data: 'admin:find_start',
    });
  }
  if (rowVerifyFind.length > 0) blocks.push(richButtonsRow(rowVerifyFind));

  if (can('badges')) {
    blocks.push(
      richButtonsRow([
        {
          text: '🏅 Выдать бейдж',
          callback_data: 'admin:grant_start',
          style: 'primary',
        },
        {
          text: '📋 Все бейджи',
          callback_data: 'admin:badges:0',
        },
      ]),
    );
  }

  const rowStaffAudit = [];
  if (can('manage_staff')) {
    rowStaffAudit.push({
      text: '👥 Команда',
      callback_data: 'staff:list',
    });
  } else if (can('badges')) {
    rowStaffAudit.push({
      text: '🗑️ Снять бейдж',
      callback_data: 'admin:ungrant_start',
    });
  }
  if (can('audit')) {
    rowStaffAudit.push({
      text: '📜 Аудит',
      callback_data: 'admin:audit',
    });
  }
  if (rowStaffAudit.length > 0) blocks.push(richButtonsRow(rowStaffAudit));

  const rowSystem = [];
  if (can('promos')) {
    rowSystem.push({
      text: '🎟️ Промо',
      callback_data: 'admin:promos',
    });
  }
  if (can('contests')) {
    rowSystem.push({
      text: '🎁 Розыгрыш',
      callback_data: 'admin:contests',
    });
  }
  if (can('tickets')) {
    rowSystem.push({
      text: '⚡ Макросы',
      callback_data: 'admin:macros',
    });
  }
  if (rowSystem.length > 0) blocks.push(richButtonsRow(rowSystem));

  const rowTools = [];
  if (can('audit')) {
    rowTools.push({
      text: '📊 KPI',
      callback_data: 'admin:kpi',
    });
  }
  if (can('releases')) {
    rowTools.push({
      text: '🚀 Релизы',
      callback_data: 'admin:check_releases',
    });
  }
  if (can('broadcast')) {
    rowTools.push({
      text: '📢 Рассылка',
      callback_data: 'admin:broadcast_start',
    });
  }
  if (rowTools.length > 0) blocks.push(richButtonsRow(rowTools));

  const rowPersonal = [
    {
      text: staffMember?.muted ? '🔕 Звук: выкл' : '🔔 Звук: вкл',
      callback_data: 'staff:toggle_mute',
    },
    ...(can('manage_staff')
      ? [
          {
            text: '⌨️ Команды',
            callback_data: 'admin:sync_commands',
          },
        ]
      : []),
    {
      text: '🏠 Главная',
      callback_data: 'menu:home',
    },
  ];
  blocks.push(richButtonsRow(rowPersonal));

  return { rich_message: { blocks } };
}

/**
 * Админ/Модер: список открытых обращений с фильтрами, захватом в работу и пагинацией.
 */
export function renderAdminTickets(
  tickets = [],
  { filter = 'all', page = 0, totalPages = 1 } = {},
) {
  const blocks = [
    richTitle('chat', '💬', 'Открытые обращения'),
    richButtonsRow([
      {
        text: '📋 Все',
        callback_data: 'admin:tickets:all:0',
        ...(filter === 'all' ? { style: 'primary' } : {}),
      },
      {
        text: '🆕 Свободные',
        callback_data: 'admin:tickets:unassigned:0',
        ...(filter === 'unassigned' ? { style: 'primary' } : {}),
      },
      {
        text: '🙋 Мои',
        callback_data: 'admin:tickets:mine:0',
        ...(filter === 'mine' ? { style: 'primary' } : {}),
      },
    ]),
  ];

  if (tickets.length === 0) {
    blocks.push({
      type: 'paragraph',
      text: 'Открытых обращений в этом фильтре сейчас нет.',
    });
  } else {
    blocks.push(
      richTable(
        tickets.slice(0, 8).map((t) => {
          const who = t.username ? `@${t.username}` : t.firstName || t.userId;
          const topic = t.topic ? `[${t.topic}] ` : '';
          const owner = t.assignedTo?.name ? ` · [${t.assignedTo.name}]` : '';
          return [
            { type: 'bold', text: `#${t.id} (${who})${owner}` },
            `${topic}${String(t.preview || '').slice(0, 60)}`,
          ];
        }),
      ),
    );
    for (const t of tickets.slice(0, 5)) {
      blocks.push(
        richButtonsRow([
          {
            text: t.assignedTo ? `🙋 #${t.id} взят` : `🙋 Взять #${t.id}`,
            callback_data: t.assignedTo ? `ticket:release:${t.id}` : `ticket:claim:${t.id}`,
          },
          {
            text: `💬 Ответ #${t.id}`,
            callback_data: `admin:reply:${t.id}`,
            style: 'primary',
          },
          {
            text: '🔒 Закрыть',
            callback_data: `ticket:close:${t.id}`,
            style: 'success',
          },
        ]),
      );
    }
  }

  if (totalPages > 1) {
    const nav = [];
    if (page > 0)
      nav.push({ text: '◀️ Назад', callback_data: `admin:tickets:${filter}:${page - 1}` });
    nav.push({
      text: `${page + 1}/${totalPages}`,
      callback_data: `admin:tickets:${filter}:${page}`,
    });
    if (page + 1 < totalPages) {
      nav.push({ text: '▶️ Вперёд', callback_data: `admin:tickets:${filter}:${page + 1}` });
    }
    blocks.push(richButtonsRow(nav));
  }

  blocks.push(
    richButtonsRow([
      {
        text: '🛡️ Админка',
        callback_data: 'menu:admin',
      },
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

/**
 * Админ: выбор роли из badges.json или кастомного бейджа для @handle.
 */
export function renderAdminGrantRoleMenu(
  badgesConfig,
  targetHandle,
  grantMode = 'append',
  grantDurationMs = 0,
  tempBadges = [],
) {
  const roles = Object.entries(badgesConfig?.roles || {});
  const rawUser = badgesConfig?.users?.[targetHandle];
  const existingList = rawUser ? (Array.isArray(rawUser) ? rawUser : [rawUser]) : [];

  const blocks = [
    richTitle('star', '⭐', `Бейджи для @${targetHandle}`),
    {
      type: 'paragraph',
      text: [
        'Выберите готовую роль, создайте кастомный бейдж или загрузите картинку. Текущий срок выдачи: ',
        { type: 'bold', text: formatDurationShort(grantDurationMs) },
        '.',
      ],
    },
  ];

  if (existingList.length > 0) {
    const tempByKey = new Map();
    for (const tb of tempBadges || []) {
      if (tb?.entryKey && tb?.expiresAt) {
        tempByKey.set(tb.entryKey, tb);
      }
    }
    blocks.push(
      richTable(
        existingList.map((raw, idx) => {
          const spec = typeof raw === 'string' ? { role: raw } : raw || {};
          const role = spec.role ? badgesConfig?.roles?.[spec.role] : null;
          const title = spec.title || role?.title || spec.role || 'Бейдж';
          const key = spec.image
            ? `img:${spec.image}`
            : `r:${spec.role && spec.role !== 'custom' ? spec.role : ''}|i:${spec.icon || ''}|t:${spec.title || ''}`;
          const tb = tempByKey.get(key);
          const ttlSuffix = tb ? ` (до ${formatExpiryDateMsk(tb.expiresAt, { short: true })})` : '';
          return [
            idx === 0 ? '#1 (главный)' : `#${idx + 1}`,
            [
              resolveBadgeEmojiNode(spec.icon || role?.icon),
              ` ${title}${spec.image ? ' 🖼️' : ''}${ttlSuffix}`,
            ],
          ];
        }),
      ),
    );
    for (let i = 0; i < Math.min(existingList.length, 4); i += 1) {
      const row = [];
      if (i > 0) {
        row.push({
          text: `⬆️ Главный #${i + 1}`,
          callback_data: `admin:badge_top:${targetHandle}:${i}`,
        });
      }
      row.push({
        text: `🗑️ Снять #${i + 1}`,
        callback_data: `admin:ungrant_idx:${targetHandle}:${i}`,
        style: 'danger',
      });
      blocks.push(richButtonsRow(row));
    }
  }

  blocks.push(
    richButtonsRow([
      {
        text: grantMode === 'append' ? '➕ Режим: рядом' : '🔁 Режим: заменить',
        callback_data: 'admin:grant_mode_toggle',
      },
      {
        text: `⏳ Срок: ${formatDurationShort(grantDurationMs)}`,
        callback_data: 'admin:grant_ttl_menu',
        ...(Number(grantDurationMs) > 0 ? { style: 'primary' } : {}),
      },
    ]),
  );

  for (let i = 0; i < roles.length; i += 2) {
    const pair = roles.slice(i, i + 2).map(([roleKey, role]) => ({
      text: `${badgeIconFallback(role.icon)} ${role.title || roleKey}`,
      callback_data: `admin:grant_role:${roleKey}`,
    }));
    blocks.push(richButtonsRow(pair));
  }

  blocks.push(
    richButtonsRow([
      {
        text: '🎨 50 иконок',
        callback_data: 'admin:grant_custom',
        style: 'primary',
      },
      {
        text: '🖼️ С картинкой',
        callback_data: 'admin:grant_image',
        style: 'primary',
      },
    ]),
    richButtonsRow([
      {
        text: '🗑️ Снять все',
        callback_data: `admin:ungrant:${targetHandle}`,
        style: 'danger',
      },
      {
        text: '✏️ Сменить ник',
        callback_data: 'admin:grant_start',
      },
    ]),
    richButtonsRow([
      {
        text: '🛡️ Админка',
        callback_data: 'menu:admin',
      },
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

/**
 * Админ: палитра всех 50 встроенных MD3-иконок для кастомного бейджа (с пагинацией).
 */
export function renderAdminIconPicker(targetHandle, page = 0) {
  const perPage = 12;
  const totalPages = Math.max(1, Math.ceil(ALL_BADGE_ICONS.length / perPage));
  const safePage = Math.max(0, Math.min(totalPages - 1, Number(page) || 0));
  const slice = ALL_BADGE_ICONS.slice(safePage * perPage, (safePage + 1) * perPage);

  const blocks = [
    richTitle('palette', '🎨', `Иконка для @${targetHandle} (${safePage + 1}/${totalPages})`),
    {
      type: 'paragraph',
      text: 'Выберите иконку из 50 встроенных в клиент, затем отправьте название бейджа (например: «Легенда Octo» или «Топ участник | За активность»).',
    },
  ];

  for (let i = 0; i < slice.length; i += 3) {
    const chunk = slice.slice(i, i + 3).map((item) => ({
      text: `${item.fallback} ${item.label}`,
      callback_data: `admin:pick_icon:${item.id}`,
    }));
    blocks.push(richButtonsRow(chunk));
  }

  if (totalPages > 1) {
    const nav = [];
    if (safePage > 0) {
      nav.push({ text: '◀️ Назад', callback_data: `admin:pick_icon_page:${safePage - 1}` });
    }
    nav.push({
      text: `${safePage + 1}/${totalPages}`,
      callback_data: `admin:pick_icon_page:${safePage}`,
    });
    if (safePage + 1 < totalPages) {
      nav.push({ text: '▶️ Вперёд', callback_data: `admin:pick_icon_page:${safePage + 1}` });
    }
    blocks.push(richButtonsRow(nav));
  }

  blocks.push(
    richButtonsRow([
      {
        text: '◀️ К ролям',
        callback_data: `admin:grant_for:${targetHandle}`,
      },
      {
        text: '🛡️ Админка',
        callback_data: 'menu:admin',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

/**
 * Админ: список всех пользователей с бейджами в badges.json (с пагинацией).
 */
export function renderAdminBadgesList(badgesConfig, page = 0) {
  const users = Object.entries(badgesConfig?.users || {});
  const roles = badgesConfig?.roles || {};
  const perPage = 10;
  const totalPages = Math.max(1, Math.ceil(users.length / perPage));
  const safePage = Math.max(0, Math.min(totalPages - 1, Number(page) || 0));
  const slice = users.slice(safePage * perPage, (safePage + 1) * perPage);

  const blocks = [richTitle('star', '⭐', `Выданные бейджи (${users.length})`)];

  if (users.length === 0) {
    blocks.push({ type: 'paragraph', text: 'Список пользователей со значками пуст.' });
  } else {
    blocks.push(
      richTable(
        slice.map(([handle, raw]) => {
          const list = Array.isArray(raw) ? raw : [raw];
          const first = typeof list[0] === 'string' ? { role: list[0] } : list[0] || {};
          const role = first.role ? roles[first.role] : null;
          const icon = first.icon || role?.icon || null;
          const names = list.map((item) => {
            const s = typeof item === 'string' ? { role: item } : item || {};
            const r = s.role ? roles[s.role] : null;
            return `${s.title || r?.title || s.role || 'Бейдж'}${s.image ? ' 🖼️' : ''}`;
          });
          return [`@${handle}`, [resolveBadgeEmojiNode(icon), ` ${names.join(' · ')}`]];
        }),
      ),
    );
    for (let i = 0; i < Math.min(slice.length, 8); i += 2) {
      const pair = slice.slice(i, i + 2).map(([handle]) => ({
        text: `👤 @${handle}`,
        callback_data: `admin:grant_for:${handle}`,
      }));
      blocks.push(richButtonsRow(pair));
    }
  }

  if (totalPages > 1) {
    const nav = [];
    if (safePage > 0) {
      nav.push({ text: '◀️ Назад', callback_data: `admin:badges:${safePage - 1}` });
    }
    nav.push({
      text: `${safePage + 1}/${totalPages}`,
      callback_data: `admin:badges:${safePage}`,
    });
    if (safePage + 1 < totalPages) {
      nav.push({ text: '▶️ Вперёд', callback_data: `admin:badges:${safePage + 1}` });
    }
    blocks.push(richButtonsRow(nav));
  }

  blocks.push(
    richButtonsRow([
      {
        text: '🏅 Выдать бейдж',
        callback_data: 'admin:grant_start',
        style: 'primary',
      },
    ]),
    richButtonsRow([
      {
        text: '🛡️ Админка',
        callback_data: 'menu:admin',
      },
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderBroadcastTargetMenu() {
  return {
    rich_message: {
      blocks: [
        richTitle('megaphone', '📢', 'Таргетированная рассылка'),
        {
          type: 'paragraph',
          text: 'Выберите аудиторию для рассылки сообщения:',
        },
        richButtonsRow([
          { text: '🌍 Все', callback_data: 'admin:bc_target:all', style: 'primary' },
          { text: '👥 Команда', callback_data: 'admin:bc_target:staff' },
        ]),
        richButtonsRow([
          { text: '🪟 Windows', callback_data: 'admin:bc_target:windows' },
          { text: '🐧 Linux', callback_data: 'admin:bc_target:linux' },
          { text: '🍎 macOS', callback_data: 'admin:bc_target:macos' },
        ]),
        richButtonsRow([
          { text: '🔗 С TikTok', callback_data: 'admin:bc_target:tiktok' },
          { text: '❌ Отмена', callback_data: 'admin:cancel', style: 'danger' },
        ]),
      ],
    },
  };
}

export function renderBroadcastConfirm(targetLabel, count, preview) {
  return {
    rich_message: {
      blocks: [
        richTitle('megaphone', '📢', 'Подтверждение рассылки'),
        richTable([
          ['Аудитория', targetLabel],
          ['Получателей', { type: 'code', text: String(count) }],
        ]),
        { type: 'paragraph', text: preview },
        richButtonsRow([
          {
            text: `📢 Отправить (${count})`,
            callback_data: 'admin:bc_confirm',
            style: 'primary',
          },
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

export function renderAdminGrantDurationMenu(targetHandle, currentDurationMs = 0) {
  const cur = Number(currentDurationMs) || 0;
  const dayMs = 24 * 3600 * 1000;
  return {
    rich_message: {
      blocks: [
        richTitle('bell', '⏳', `Срок значка для @${targetHandle}`),
        {
          type: 'paragraph',
          text: `Текущий срок: ${formatDurationShort(cur)}. После истечения срока временный значок автоматически снимется.`,
        },
        richButtonsRow([
          {
            text: '♾️ Навсегда',
            callback_data: 'admin:grant_ttl_set:0',
            ...(cur === 0 ? { style: 'primary' } : {}),
          },
          {
            text: '⏳ 1 день',
            callback_data: 'admin:grant_ttl_set:1d',
            ...(cur === dayMs ? { style: 'primary' } : {}),
          },
          {
            text: '⏳ 3 дня',
            callback_data: 'admin:grant_ttl_set:3d',
            ...(cur === 3 * dayMs ? { style: 'primary' } : {}),
          },
        ]),
        richButtonsRow([
          {
            text: '⏳ 7 дней',
            callback_data: 'admin:grant_ttl_set:7d',
            ...(cur === 7 * dayMs ? { style: 'primary' } : {}),
          },
          {
            text: '⏳ 14 дней',
            callback_data: 'admin:grant_ttl_set:14d',
            ...(cur === 14 * dayMs ? { style: 'primary' } : {}),
          },
          {
            text: '⏳ 30 дней',
            callback_data: 'admin:grant_ttl_set:30d',
            ...(cur === 30 * dayMs ? { style: 'primary' } : {}),
          },
        ]),
        richButtonsRow([
          {
            text: '✏️ Свой срок',
            callback_data: 'admin:grant_ttl_custom',
          },
          {
            text: '◀️ Назад',
            callback_data: `admin:grant_for:${targetHandle}`,
          },
        ]),
      ],
    },
  };
}
