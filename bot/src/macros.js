import { listAllKeys } from './storage.js';
import { richButtonsRow, richTable, richTitle } from './views.js';

export const DEFAULT_MACROS = [
  {
    key: 'dpi',
    label: '🌐 Обход DPI / сеть',
    text: 'Попробуйте включить встроенный обход DPI или сменить режим в «Настройки → Сеть и регион», затем перезагрузите ленту (Ctrl+Shift+R).',
    builtin: true,
  },
  {
    key: 'update',
    label: '📦 Обновление клиента',
    text: 'Актуальная версия TikTok Octo уже доступна в разделе «Установщики» (/download). Рекомендуем обновиться до последнего релиза.',
    builtin: true,
  },
  {
    key: 'plugins',
    label: '🧩 Установка плагина',
    text: 'Плагины (.octoplugin) устанавливаются через «Плагины → Менеджер плагинов → Установить из файла». Новые плагины выходят в @octo_plugins.',
    builtin: true,
  },
  {
    key: 'badges',
    label: '⭐ Значки у ников',
    text: 'Убедитесь, что в «Настройки → Косметика» включены «Бейджи сообщества у ников». Новые значки подтягиваются из GitHub автоматически или после перезапуска клиента.',
    builtin: true,
  },
  {
    key: 'logs',
    label: '🛠️ Пришлите логи',
    text: 'Откройте в клиенте «Настройки → Приватность → Сохранить файл логов» и прикрепите файл сюда — это поможет быстро найти причину.',
    builtin: true,
  },
];

const MACRO_KEY_RE = /^[a-z0-9_-]{2,20}$/i;

export async function listMacros(kv) {
  const custom = [];
  if (kv) {
    const keys = await listAllKeys(kv, 'macro:');
    const docs = await Promise.all(keys.map((k) => kv.get(k, 'json')));
    for (const d of docs) {
      if (d && d.key && d.text) custom.push(d);
    }
  }
  const map = new Map();
  for (const m of DEFAULT_MACROS) map.set(m.key, m);
  for (const m of custom) map.set(m.key, { ...m, builtin: false });
  return [...map.values()];
}

export async function saveMacro(kv, { key, label, text }) {
  const cleanKey = String(key || '')
    .trim()
    .toLowerCase();
  if (!MACRO_KEY_RE.test(cleanKey)) {
    return { ok: false, reason: 'Ключ макроса: 2–20 латинских букв/цифр/_/-.' };
  }
  const cleanLabel = String(label || cleanKey)
    .trim()
    .slice(0, 32);
  const cleanText = String(text || '')
    .trim()
    .slice(0, 1000);
  if (!cleanText) {
    return { ok: false, reason: 'Текст макроса не может быть пустым.' };
  }
  const macro = { key: cleanKey, label: cleanLabel, text: cleanText, updatedAt: Date.now() };
  await kv.put(`macro:${cleanKey}`, JSON.stringify(macro));
  return { ok: true, macro };
}

export async function deleteMacro(kv, key) {
  await kv.delete(
    `macro:${String(key || '')
      .trim()
      .toLowerCase()}`,
  );
}

export function renderTicketMacrosMenu(ticketId, macros = DEFAULT_MACROS) {
  const blocks = [
    richTitle('chat', '⚡', `Быстрый ответ в тикет #${ticketId}`),
    {
      type: 'paragraph',
      text: 'Нажмите на шаблон, чтобы сразу отправить ответ пользователю:',
    },
  ];

  for (let i = 0; i < macros.length; i += 2) {
    const pair = macros.slice(i, i + 2).map((m) => ({
      text: m.label,
      callback_data: `ticket:macro_send:${ticketId}:${m.key}`,
    }));
    blocks.push(richButtonsRow(pair));
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Написать вручную',
        icon: 'chat',
        fallback: '💬',
        callback_data: `admin:reply:${ticketId}`,
        style: 'primary',
      },
      {
        text: 'К тикетам',
        icon: 'docs',
        fallback: '📖',
        callback_data: 'admin:tickets:all:0',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderAdminMacrosList(macros = DEFAULT_MACROS) {
  const custom = macros.filter((m) => !m.builtin);
  const blocks = [
    richTitle('docs', '⚡', `Макросы поддержки (${macros.length})`),
    richTable(
      macros
        .slice(0, 15)
        .map((m) => [
          `${m.label} (${m.key})`,
          `${m.text.slice(0, 55)}${m.text.length > 55 ? '…' : ''}`,
        ]),
    ),
  ];

  if (custom.length > 0) {
    for (let i = 0; i < Math.min(custom.length, 6); i += 2) {
      const pair = custom.slice(i, i + 2).map((m) => ({
        text: `🗑️ ${m.key}`,
        callback_data: `macro:delete:${m.key}`,
        style: 'danger',
      }));
      blocks.push(richButtonsRow(pair));
    }
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Добавить макрос',
        icon: 'sparkle',
        fallback: '✨',
        callback_data: 'macro:create_start',
        style: 'primary',
      },
    ]),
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
