import { resolveBadgeEmojiNode } from './emojis.js';
import { resolveClientBadges } from './tiktok.js';
import { richButtonsRow, richTable, richTitle } from './views.js';

export const FAQ_TOPICS = {
  dpi: {
    label: '🌐 Не грузится TikTok / обход DPI',
    title: 'Не открывается TikTok или лента',
    text:
      '1. Откройте «Настройки → Сеть и регион» и включите встроенный обход DPI или выберите прокси.\n' +
      '2. Проверьте, что в системе не конфликтуют сторонние VPN / Zapret.\n' +
      '3. Если не грузятся аватары или медиа, очистите кэш страницы через Ctrl+Shift+R или «Настройки → Сеть → Очистить кэш».',
  },
  auth: {
    label: '🔐 Вход и профили аккаунтов',
    title: 'Вход, OAuth и переключение аккаунтов',
    text:
      '• OAuth (Google, Apple, VK, X, Facebook) открываются в безопасных дочерних окнах поверх клиента.\n' +
      '• Для нескольких аккаунтов используйте «Настройки → Профили аккаунтов» — каждый профиль хранит изолированную сессию.\n' +
      '• Если TikTok просит капчу, пройдите её один раз в открывшемся окне без авто-перезагрузки.',
  },
  plugins: {
    label: '🧩 Плагины и ИИ-ассистент',
    title: 'Установка и создание плагинов',
    text:
      '• Готовые плагины выходят в @octo_plugins (формат .octoplugin).\n' +
      '• Установка: откройте «Плагины → Менеджер плагинов → Установить из файла».\n' +
      '• Чтобы создать свой плагин с ИИ, скачайте SKILL.md в разделе «Справочник SDK» или командой /agent.',
  },
  badges: {
    label: '⭐ Значки, картинки и гардероб',
    title: 'Как работают значки сообщества',
    text:
      '• Значки отображаются у ников в профилях, ленте, комментариях и чате (отключаются в «Настройки → Косметика»).\n' +
      '• На одном нике можно носить несколько значков сразу — новый надевается рядом со старыми.\n' +
      '• Подтвердите свой TikTok (/tiktok), чтобы открыть «Гардероб» и свободно надевать/снимать и переставлять свои значки.',
  },
  logs: {
    label: '🛠️ Где взять логи для баг-репорта',
    title: 'Сбор логов и диагностики',
    text:
      '1. Откройте в клиенте «Настройки → Приватность».\n' +
      '2. Нажмите «Скопировать диагностику» или «Сохранить файл логов» (токены и переписка автоматически вырезаются).\n' +
      '3. Приложите файл к обращению в /feedback — это ускорит исправление бага.',
  },
};

export function renderCommunityHub(badgesConfig) {
  const users = Object.entries(badgesConfig?.users || {});
  const roles = badgesConfig?.roles || {};
  let totalBadges = 0;
  let customImages = 0;

  const ranked = users
    .map(([handle, raw]) => {
      const list = Array.isArray(raw) ? raw : [raw];
      totalBadges += list.length;
      for (const item of list) {
        if (item && typeof item === 'object' && item.image) customImages += 1;
      }
      const first = typeof list[0] === 'string' ? { role: list[0] } : list[0] || {};
      const roleMeta = first.role ? roles[first.role] : null;
      return {
        handle,
        count: list.length,
        hasImage: list.some((i) => i && typeof i === 'object' && i.image),
        icon: first.icon || roleMeta?.icon || null,
        firstTitle: first.title || roleMeta?.title || first.role || 'Бейдж',
      };
    })
    .sort((a, b) => b.count - a.count || Number(b.hasImage) - Number(a.hasImage));

  const blocks = [
    richTitle('sparkle', '🏆', 'Сообщество TikTok Octo'),
    richTable([
      ['Участников со значками', { type: 'code', text: String(users.length) }],
      ['Всего надето значков', { type: 'code', text: String(totalBadges) }],
      ['С кастомной картинкой 🖼️', { type: 'code', text: String(customImages) }],
    ]),
  ];

  if (ranked.length > 0) {
    blocks.push(
      { type: 'paragraph', text: { type: 'bold', text: 'Топ-10 коллекционеров:' } },
      richTable(
        ranked
          .slice(0, 10)
          .map((r, idx) => [
            `${idx + 1}. @${r.handle}`,
            [
              resolveBadgeEmojiNode(r.icon),
              ` ${r.count} шт. (${r.firstTitle}${r.hasImage ? ' 🖼️' : ''})`,
            ],
          ]),
      ),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Проверить @ник 🔍',
        icon: 'key',
        fallback: '🔍',
        callback_data: 'community:check_start',
        style: 'primary',
      },
      {
        text: 'Подарить значок 🎁',
        icon: 'star',
        fallback: '🎁',
        callback_data: 'shop:gift_menu',
      },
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
  );

  return { rich_message: { blocks } };
}

export function renderHandleBadgeLookup(badgesConfig, handle) {
  const list = resolveClientBadges(badgesConfig, handle);
  const blocks = [richTitle('key', '🔍', `Значки профиля @${handle}`)];

  if (list.length === 0) {
    blocks.push({
      type: 'paragraph',
      text: `У профиля @${handle} пока нет значков в badges.json. Вы можете подарить первый значок прямо сейчас!`,
    });
  } else {
    blocks.push(
      richTable(
        list.map((b, idx) => [
          `${idx + 1}. ${b.title}${b.image ? ' 🖼️' : ''}`,
          b.description || 'Участник сообщества TikTok Octo',
        ]),
      ),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: `Подарить значок @${handle} 🎁`,
        icon: 'star',
        fallback: '🎁',
        callback_data: `shop:gift_for:${handle}`,
        style: 'primary',
      },
    ]),
    richButtonsRow([
      {
        text: 'Проверить другой @ник',
        icon: 'key',
        fallback: '🔍',
        callback_data: 'community:check_start',
      },
      {
        text: 'Сообщество 🏆',
        callback_data: 'menu:community',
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

export function renderFaqMenu() {
  const entries = Object.entries(FAQ_TOPICS);
  const blocks = [
    richTitle('docs', '💡', 'Частые вопросы (FAQ)'),
    {
      type: 'paragraph',
      text: 'Выберите тему — возможно, решение вашей задачи уже здесь. Если нет, создайте обращение в поддержку.',
    },
    ...entries.map(([key, item]) =>
      richButtonsRow([
        {
          text: item.label,
          callback_data: `faq:topic:${key}`,
        },
      ]),
    ),
    richButtonsRow([
      {
        text: 'Написать в поддержку',
        icon: 'chat',
        fallback: '💬',
        callback_data: 'menu:feedback',
        style: 'primary',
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

export function renderFaqArticle(topicKey) {
  const topic = FAQ_TOPICS[topicKey] || FAQ_TOPICS.dpi;
  return {
    rich_message: {
      blocks: [
        richTitle('docs', '💡', topic.title),
        { type: 'paragraph', text: topic.text },
        richButtonsRow([
          {
            text: 'Не помогло — в поддержку',
            icon: 'chat',
            fallback: '💬',
            callback_data: 'menu:feedback',
            style: 'primary',
          },
        ]),
        richButtonsRow([
          {
            text: 'Все темы FAQ',
            icon: 'docs',
            fallback: '📖',
            callback_data: 'menu:faq',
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
