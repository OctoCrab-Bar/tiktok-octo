import test from 'node:test';
import assert from 'node:assert/strict';

import { parseGrantArgs } from '../src/badge-admin.js';
import { getReleaseSnapshot } from '../src/github.js';
import {
  AI_INSULT_MUTE_MINUTES,
  AI_MAX_MUTE_MINUTES,
  OWNER_MENTION,
  analyzeMessageSignals,
  extractInlineModAction,
  normalizeAiModVerdict,
  resetAiRuntimeStateForTests,
} from '../src/group-ai.js';
import { getUserWarns, renderGroupModSettings } from '../src/group-mod.js';
import { handleUpdate } from '../src/index.js';
import { resolveStaff } from '../src/staff.js';
import { bindTikTokHandleOwner, getUser, toggleNotifyOs } from '../src/storage.js';
import { parseTikTokHandle, resolveClientBadge } from '../src/tiktok.js';
import {
  renderAdminIconPicker,
  renderBadge,
  renderDownload,
  renderHome,
  renderRoles,
} from '../src/views.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function createMemoryKv() {
  const store = new Map();
  return {
    async get(key, type) {
      const val = store.get(key);
      if (val === undefined) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    async delete(key) {
      store.delete(key);
    },
    async list({ prefix = '' } = {}) {
      const keys = [];
      for (const name of store.keys()) {
        if (name.startsWith(prefix)) keys.push({ name });
      }
      return { keys, list_complete: true };
    },
  };
}

function mockFetch(calls) {
  let badgesState = {
    version: 3,
    roles: {
      creator: { title: 'Разработчик', icon: '01_code_brackets', description: 'Создаёт клиент' },
      bug_hunter: { title: 'Искатель багов', icon: '03_bug_radar', description: 'Находит баги' },
      supporter: {
        title: 'Поддержал проект',
        icon: '09_heart_pulse',
        description: 'Поддержал проект',
      },
    },
    users: { churros_dev: { role: 'creator', title: 'Создатель TikTok Octo' } },
  };
  const uploadedAssets = new Map();
  let msgSeq = 100;
  return async (url, options = {}) => {
    const u = String(url);
    if (u.includes('/contents/assets/badges/')) {
      if ((options.method || 'GET') === 'PUT') {
        const body = JSON.parse(options.body);
        uploadedAssets.set(u, body);
        calls.push({
          method: 'GITHUB_ASSET_PUT',
          url: u,
          body: { message: body.message, hasContent: Boolean(body.content) },
        });
        return new Response(
          JSON.stringify({
            commit: { html_url: 'https://github.com/octomood/tiktok-octo/commit/asset123' },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    }

    if (u.includes('/contents/src/main/badges.json')) {
      if ((options.method || 'GET') === 'PUT') {
        const body = JSON.parse(options.body);
        const jsonText = Buffer.from(body.content, 'base64').toString('utf8');
        badgesState = JSON.parse(jsonText);
        calls.push({
          method: 'GITHUB_PUT',
          body: { message: body.message, users: badgesState.users },
        });
        return new Response(
          JSON.stringify({
            commit: { html_url: 'https://github.com/octomood/tiktok-octo/commit/abc123' },
          }),
          { status: 200 },
        );
      }
      const b64 = Buffer.from(JSON.stringify(badgesState, null, 2), 'utf8').toString('base64');
      return new Response(JSON.stringify({ sha: 'sha_1', content: b64 }), { status: 200 });
    }

    if (u.startsWith('https://api.github.com/repos/')) {
      if (u.includes('/releases')) {
        return new Response(
          JSON.stringify([
            {
              tag_name: 'v2.2.5',
              name: 'TikTok Octo 2.2.5',
              prerelease: false,
              draft: false,
              published_at: '2026-11-28T12:00:00Z',
              html_url: 'https://github.com/octomood/tiktok-octo/releases/tag/v2.2.5',
              body: '- Исправлены ошибки\n- Добавлены новые функции',
              assets: [
                {
                  name: 'tiktok-octo-2.2.5-win-x64-setup.exe',
                  browser_download_url: 'https://example.com/win-setup.exe',
                },
                {
                  name: 'tiktok-octo-2.2.5-linux-x86_64.AppImage',
                  browser_download_url: 'https://example.com/linux.AppImage',
                },
              ],
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
    }

    if (u.includes('raw.githubusercontent.com') && u.includes('badges.json')) {
      return new Response(JSON.stringify(badgesState), { status: 200 });
    }

    if (u.startsWith('https://www.tiktok.com/@')) {
      return new Response(
        `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify({
          __DEFAULT_SCOPE__: {
            'webapp.user-detail': {
              userInfo: { user: { nickname: 'Churros', signature: 'hello OCTO-TEST' } },
            },
          },
        })}</script><!-- ${'x'.repeat(600)} --></html>`,
        { status: 200 },
      );
    }

    if (u.startsWith('https://api.telegram.org/file/bot')) {
      calls.push({ method: 'TELEGRAM_FILE_DOWNLOAD', url: u });
      return new Response(TINY_PNG, { status: 200 });
    }

    if (u.startsWith('https://api.telegram.org/')) {
      const method = u.split('/').pop();
      let body = {};
      if (typeof options.body === 'string') {
        body = JSON.parse(options.body);
      } else if (options.body instanceof FormData) {
        body = { chat_id: options.body.get('chat_id'), caption: options.body.get('caption') };
      }
      calls.push({ method, body });
      msgSeq += 1;
      if (method === 'getFile') {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              file_id: body.file_id,
              file_path: 'photos/custom_badge.png',
              file_size: TINY_PNG.length,
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: msgSeq, chat: { id: body.chat_id } } }),
        { status: 200 },
      );
    }

    throw new Error(`Unexpected fetch: ${u}`);
  };
}

test('renderHome и renderDownload формируют самобытные Rich Message blocks', () => {
  const user = {
    id: '42',
    badge: 'Создатель TikTok Octo',
    tiktok: { handle: 'churros_dev', verified: true },
    notifyOs: ['linux'],
  };
  const snapshot = {
    repo: 'octomood/tiktok-octo',
    latest: {
      version: '2.2.5',
      dateRu: '28 ноября',
      htmlUrl: 'https://github.com/octomood/tiktok-octo/releases/tag/v2.2.5',
      body: 'Список изменений',
      status: { windows: 'готово', linux: 'готово', macos: 'собирается' },
      assets: {
        windows: { ready: true, setupUrl: 'https://example.com/win.exe', portableUrl: null },
        linux: { ready: true, appImageUrl: 'https://example.com/app.AppImage', debUrl: null },
        macos: { ready: false, dmgUrl: null, zipUrl: null },
      },
    },
    prereleases: [],
    recent: [],
  };

  const home = renderHome(user, snapshot);
  const blocks = home.rich_message.blocks;
  assert.equal(home.reply_markup, undefined);

  const table = blocks.find((b) => b.type === 'table');
  assert.ok(table);
  assert.equal(table.is_bordered, true);
  assert.equal(table.cells.length, 3);

  const buttonBlocks = blocks.filter((b) => b.type === 'buttons');
  assert.equal(buttonBlocks.length, 5);

  const adminHome = renderHome(user, snapshot, null, true);
  assert.equal(adminHome.rich_message.blocks.filter((b) => b.type === 'buttons').length, 6);
  const dlBtn = buttonBlocks[0].buttons[0];
  assert.equal(dlBtn.style, 'primary');
  assert.equal(dlBtn.text[0].type, 'custom_emoji');
  assert.equal(dlBtn.text[1], ' Установить 2.2.5');

  const pluginsBtn = buttonBlocks[2].buttons[1];
  assert.equal(pluginsBtn.url, 'https://t.me/octo_plugins');
  assert.equal(pluginsBtn.text[1], ' Плагины');

  const dl = renderDownload(user, snapshot);
  const details = dl.rich_message.blocks.find((b) => b.type === 'details');
  assert.ok(details);
  assert.equal(details.summary, 'Что нового в релизе');
});

test('parseTikTokHandle и resolveClientBadge корректно разбирают профиль и бейдж', () => {
  assert.equal(parseTikTokHandle('@Churros_Dev'), 'churros_dev');
  assert.equal(parseTikTokHandle('https://www.tiktok.com/@pashahatsune?lang=ru'), 'pashahatsune');
  assert.equal(parseTikTokHandle('invalid handle!!'), null);

  const badge = resolveClientBadge(
    {
      roles: { bug_hunter: { title: 'Искатель багов', icon: '03_bug_radar' } },
      users: { pashahatsune: { role: 'bug_hunter' } },
    },
    'pashahatsune',
  );
  assert.equal(badge.title, 'Искатель багов');
  assert.equal(badge.icon, '03_bug_radar');

  const badgeView = renderBadge(
    { id: '1', badge: badge.title, tiktok: null },
    { icon: badge.icon, description: 'За поиск багов' },
  );
  const badgeTable = badgeView.rich_message.blocks.find((b) => b.type === 'table');
  assert.equal(badgeTable.cells[0][1].text[0].custom_emoji_id, '4925162843705182141');

  const rolesView = renderRoles({
    roles: {
      creator: { title: 'Разработчик', icon: '01_code_brackets', description: 'Создаёт клиент' },
    },
  });
  const rolesTable = rolesView.rich_message.blocks.find((b) => b.type === 'table');
  assert.equal(rolesTable.cells[0][0].text[0].custom_emoji_id, '4927083492950411792');
});

test('toggleNotifyOs включает и выключает подписки в KV', async () => {
  const kv = createMemoryKv();
  let user = await getUser(kv, '101', { first_name: 'Alex', username: 'alex' });
  assert.deepEqual(user.notifyOs, []);

  user = await toggleNotifyOs(kv, user, 'linux');
  assert.deepEqual(user.notifyOs, ['linux']);
  assert.equal(await kv.get('notify:linux:101'), '1');

  user = await toggleNotifyOs(kv, user, 'linux');
  assert.deepEqual(user.notifyOs, []);
  assert.equal(await kv.get('notify:linux:101'), null);
});

test('Полный цикл: /start, TikTok, тема обращения, SKILL.md и Telegram Stars', async () => {
  const kv = createMemoryKv();
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = mockFetch(calls);

  try {
    const env = {
      BOT_TOKEN: 'test-token',
      ADMIN_ID: '8124619753',
      GITHUB_REPO: 'octomood/tiktok-octo',
      BOT_KV: kv,
    };

    // 1. /start
    await handleUpdate(env, {
      message: {
        message_id: 1,
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        chat: { id: 555, type: 'private' },
        text: '/start',
      },
    });
    assert.equal(calls.at(-1).method, 'sendRichMessage');
    assert.ok(calls.at(-1).body.rich_message.blocks.some((b) => b.type === 'buttons'));

    // 2. Выбор темы обращения "Баг в клиенте" -> отправка текста
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_topic',
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        message: { message_id: 101, chat: { id: 555 } },
        data: 'feedback:topic:bug',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 2,
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        chat: { id: 555, type: 'private' },
        text: 'Упал мини-плеер на Linux',
      },
    });
    const adminMsg = calls.find(
      (c) => String(c.body.chat_id) === '8124619753' && c.method === 'sendRichMessage',
    );
    assert.ok(adminMsg);
    assert.ok(JSON.stringify(adminMsg.body.rich_message).includes('Баг в клиенте'));

    // 3. Скачивание SKILL.md
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_skill',
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        message: { message_id: 102, chat: { id: 555 } },
        data: 'docs:get_skill',
      },
    });
    assert.ok(calls.some((c) => c.method === 'sendDocument'));

    // Команда /agent присылает тот же файл
    const docsBefore = calls.filter((c) => c.method === 'sendDocument').length;
    await handleUpdate(env, {
      message: {
        message_id: 3,
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        chat: { id: 555, type: 'private' },
        text: '/agent',
      },
    });
    const docsAfter = calls.filter((c) => c.method === 'sendDocument');
    assert.equal(docsAfter.length, docsBefore + 1);
    assert.ok(String(docsAfter.at(-1).body.caption).includes('ИИ-ассистентов'));

    // 4. Экран "Поддержать" ведёт в ЛС к @itschur
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_support',
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        message: { message_id: 103, chat: { id: 555 } },
        data: 'menu:support',
      },
    });
    const supportCall = calls.find(
      (c) =>
        c.method === 'editMessageText' &&
        JSON.stringify(c.body.rich_message || '').includes('https://t.me/itschur'),
    );
    assert.ok(supportCall);

    // 5. Привязка TikTok -> запрос подтверждения -> отправка фото (и 2-го фото альбома) -> одобрение админом
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_tt',
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        message: { message_id: 104, chat: { id: 555 } },
        data: 'tiktok:link',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 5,
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        chat: { id: 555, type: 'private' },
        text: '@churros_dev',
      },
    });
    let linked = await getUser(kv, '555');
    assert.equal(linked.tiktok.handle, 'churros_dev');
    assert.equal(linked.tiktok.verified, false);

    // Нажимаем "Отправить подтверждение"
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_req_verify',
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        message: { message_id: 105, chat: { id: 555 } },
        data: 'tiktok:request_verify',
      },
    });
    linked = await getUser(kv, '555');
    assert.equal(linked.state, 'awaiting_tiktok_proof');

    // Отправка текста без фото просит прикрепить скриншот
    await handleUpdate(env, {
      message: {
        message_id: 6,
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        chat: { id: 555, type: 'private' },
        text: 'вот мой ник',
      },
    });
    linked = await getUser(kv, '555');
    assert.equal(linked.state, 'awaiting_tiktok_proof');

    // Отправка альбома из 2 фото с подписью
    const callsBeforeProof = calls.length;
    await handleUpdate(env, {
      message: {
        message_id: 7,
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        chat: { id: 555, type: 'private' },
        media_group_id: 'grp_1',
        photo: [{ file_id: 'ph_1' }],
        caption: 'Скриншот из клиента',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 8,
        from: { id: 555, first_name: 'Иван', username: 'ivan' },
        chat: { id: 555, type: 'private' },
        media_group_id: 'grp_1',
        photo: [{ file_id: 'ph_2' }],
      },
    });

    const proofCalls = calls.slice(callsBeforeProof);
    const copiedToAdmin = proofCalls.filter(
      (c) => c.method === 'copyMessage' && String(c.body.chat_id) === '8124619753',
    );
    assert.equal(copiedToAdmin.length, 2);

    const adminCard = proofCalls.find(
      (c) =>
        c.method === 'sendRichMessage' &&
        String(c.body.chat_id) === '8124619753' &&
        JSON.stringify(c.body.rich_message).includes('Заявка на подтверждение TikTok'),
    );
    assert.ok(adminCard);
    assert.ok(JSON.stringify(adminCard.body.rich_message).includes('Скриншот из клиента'));

    // Админ одобряет заявку
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_approve',
        from: { id: 8124619753, first_name: 'Admin' },
        message: { message_id: 108, chat: { id: 8124619753 } },
        data: 'admin:tt_approve:555',
      },
    });
    linked = await getUser(kv, '555');
    assert.equal(linked.tiktok.verified, true);
    assert.equal(linked.badge, 'Создатель TikTok Octo');
    // 6. Выдача бейджа: русские алиасы, custom_emoji и интерактивное Админ-меню
    const parsedRu = parseGrantArgs('@ivan_tt разраб', {
      roles: { creator: { title: 'Разработчик' } },
    });
    assert.equal(parsedRu.role, 'creator');

    const parsedEmoji = parseGrantArgs(
      '@ivan_tt 👾 Супер Кодер',
      { roles: {} },
      {
        text: '/grant @ivan_tt 👾 Супер Кодер',
        entities: [
          { type: 'custom_emoji', offset: 15, length: 2, custom_emoji_id: '4927083492950411792' },
        ],
      },
    );
    assert.equal(parsedEmoji.icon, '01_code_brackets');
    assert.equal(parsedEmoji.title, 'Супер Кодер');

    const envWithGh = { ...env, GITHUB_TOKEN: 'ghp_test_token' };
    await handleUpdate(envWithGh, {
      callback_query: {
        id: 'cb_admin_menu',
        from: { id: 8124619753, first_name: 'Admin' },
        message: { message_id: 118, chat: { id: 8124619753 } },
        data: 'menu:admin',
      },
    });
    assert.ok(
      calls.some(
        (c) =>
          c.method === 'editMessageText' &&
          JSON.stringify(c.body.rich_message || '').includes('Панель администратора'),
      ),
    );

    // Интерактивный кастомный бейдж: выбор handle -> pick_icon -> название
    await handleUpdate(envWithGh, {
      callback_query: {
        id: 'cb_grant_for',
        from: { id: 8124619753, first_name: 'Admin' },
        message: { message_id: 119, chat: { id: 8124619753 } },
        data: 'admin:grant_for:churros_dev',
      },
    });
    await handleUpdate(envWithGh, {
      callback_query: {
        id: 'cb_pick_icon',
        from: { id: 8124619753, first_name: 'Admin' },
        message: { message_id: 119, chat: { id: 8124619753 } },
        data: 'admin:pick_icon:01_code_brackets',
      },
    });
    await handleUpdate(envWithGh, {
      message: {
        message_id: 21,
        from: { id: 8124619753, first_name: 'Admin' },
        chat: { id: 8124619753, type: 'private' },
        text: 'Главный разработчик | Пишет код',
      },
    });
    const customPut = calls.filter((c) => c.method === 'GITHUB_PUT').at(-1);
    assert.ok(Array.isArray(customPut.body.users.churros_dev));
    assert.equal(customPut.body.users.churros_dev.length, 2);
    assert.equal(customPut.body.users.churros_dev[0].role, 'creator');
    assert.equal(customPut.body.users.churros_dev[1].icon, '01_code_brackets');
    assert.equal(customPut.body.users.churros_dev[1].title, 'Главный разработчик');
    assert.doesNotMatch(customPut.body.message, /бейдж|badge|churros_dev|@/i);

    // Снятие бейджа через кнопку
    await handleUpdate(envWithGh, {
      callback_query: {
        id: 'cb_ungrant',
        from: { id: 8124619753, first_name: 'Admin' },
        message: { message_id: 120, chat: { id: 8124619753 } },
        data: 'admin:ungrant:churros_dev',
      },
    });
    const lastPut = calls.filter((c) => c.method === 'GITHUB_PUT').at(-1);
    assert.equal(lastPut.body.users.churros_dev, undefined);
    assert.doesNotMatch(lastPut.body.message, /бейдж|badge|churros_dev|@/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Магазин значков Stars (100 ⭐ / 250 ⭐), модерация с правкой и авто-возврат', async () => {
  const kv = createMemoryKv();
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = mockFetch(calls);

  try {
    const env = {
      BOT_TOKEN: 'test-token',
      ADMIN_ID: '8124619753',
      MODERATOR_IDS: '9001',
      GITHUB_TOKEN: 'ghp_test_token',
      GITHUB_REPO: 'octomood/tiktok-octo',
      BOT_KV: kv,
    };

    // Регистрируем модератора 9001 в базе пользователей
    await handleUpdate(env, {
      message: {
        message_id: 1,
        from: { id: 9001, first_name: 'Модер', username: 'mod_one' },
        chat: { id: 9001, type: 'private' },
        text: '/start',
      },
    });

    // Покупатель 7001 начинает покупку обычного значка за 100 ⭐ для @churros_dev (уже есть роль creator)
    await handleUpdate(env, {
      message: {
        message_id: 2,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        text: '/shop',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_std',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 201, chat: { id: 7001 } },
        data: 'shop:buy:standard',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 3,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        text: '@churros_dev',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_pay_std',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 202, chat: { id: 7001 } },
        data: 'shop:pay',
      },
    });

    const stdInvoice = calls.filter((c) => c.method === 'sendInvoice').at(-1);
    assert.equal(stdInvoice.body.currency, 'XTR');
    assert.equal(stdInvoice.body.provider_token, '');
    assert.equal(stdInvoice.body.prices[0].amount, 100);
    assert.equal(stdInvoice.body.payload, 'badge_order:1');

    // Pre-checkout и успешная оплата 100 ⭐
    await handleUpdate(env, {
      pre_checkout_query: {
        id: 'pcq_1',
        from: { id: 7001 },
        currency: 'XTR',
        total_amount: 100,
        invoice_payload: 'badge_order:1',
      },
    });
    assert.equal(calls.at(-1).method, 'answerPreCheckoutQuery');
    assert.equal(calls.at(-1).body.ok, true);

    await handleUpdate(env, {
      message: {
        message_id: 4,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        successful_payment: {
          currency: 'XTR',
          total_amount: 100,
          invoice_payload: 'badge_order:1',
          telegram_payment_charge_id: 'chg_std_1',
        },
      },
    });

    // Обычный значок (100 ⭐) выдаётся автоматически сразу после оплаты, без модератора
    const modOrderCards = calls.filter(
      (c) =>
        c.method === 'sendRichMessage' &&
        (String(c.body.chat_id) === '9001' || String(c.body.chat_id) === '8124619753') &&
        JSON.stringify(c.body.rich_message).includes('Заказ значка #1'),
    );
    assert.equal(modOrderCards.length, 0);

    const stdPut = calls.filter((c) => c.method === 'GITHUB_PUT').at(-1);
    assert.ok(Array.isArray(stdPut.body.users.churros_dev));
    assert.equal(stdPut.body.users.churros_dev.length, 2);
    assert.equal(stdPut.body.users.churros_dev[0].role, 'creator');
    assert.equal(stdPut.body.users.churros_dev[1].role, 'supporter');
    assert.doesNotMatch(stdPut.body.message, /бейдж|badge|churros_dev|@/i);
    assert.ok(
      calls.some(
        (c) =>
          c.method === 'sendRichMessage' &&
          String(c.body.chat_id) === '7001' &&
          JSON.stringify(c.body.rich_message).includes('Оплата получена — значок выдан!'),
      ),
    );

    // Покупатель 7001 оформляет кастомный значок со своей картинкой за 250 ⭐
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_custom',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 205, chat: { id: 7001 } },
        data: 'shop:buy:custom',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 10,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        text: '@custom_hero',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 11,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        photo: [{ file_id: 'custom_ph_1', file_size: 1200, width: 256 }],
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 12,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        text: 'Звезда Octo',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 13,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        text: 'Первая версия описания',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_pay_custom',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 206, chat: { id: 7001 } },
        data: 'shop:pay',
      },
    });

    const customInvoice = calls.filter((c) => c.method === 'sendInvoice').at(-1);
    assert.equal(customInvoice.body.prices[0].amount, 250);
    assert.equal(customInvoice.body.payload, 'badge_order:2');

    await handleUpdate(env, {
      message: {
        message_id: 14,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        successful_payment: {
          currency: 'XTR',
          total_amount: 250,
          invoice_payload: 'badge_order:2',
          telegram_payment_charge_id: 'chg_custom_2',
        },
      },
    });

    // Модератор 9001 отправляет заказ #2 на правку (пресет #1), покупатель меняет текст и переотправляет без доплаты
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_rev_2',
        from: { id: 9001, first_name: 'Модер', username: 'mod_one' },
        message: { message_id: 305, chat: { id: 9001 } },
        data: 'order:rev_preset:2:1',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_edit_txt_2',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 306, chat: { id: 7001 } },
        data: 'order:edit_text:2',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 15,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        text: 'Топ Герой | Обновлённое описание',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_resubmit_2',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 307, chat: { id: 7001 } },
        data: 'order:resubmit:2',
      },
    });

    // Модератор 9001 одобряет заказ #2 -> скачивается PNG, загружается в assets/badges/, обновляется badges.json
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_approve_2',
        from: { id: 9001, first_name: 'Модер', username: 'mod_one' },
        message: { message_id: 308, chat: { id: 9001 } },
        data: 'order:approve:2',
      },
    });
    const assetPut = calls.filter((c) => c.method === 'GITHUB_ASSET_PUT').at(-1);
    assert.ok(assetPut);
    assert.match(assetPut.url, /\/assets\/badges\/custom_hero-ord2-[a-f0-9]+\.png$/);
    assert.doesNotMatch(assetPut.body.message, /бейдж|badge|@/i);

    const customBadgePut = calls.filter((c) => c.method === 'GITHUB_PUT').at(-1);
    assert.equal(customBadgePut.body.users.custom_hero.title, 'Топ Герой');
    assert.equal(customBadgePut.body.users.custom_hero.description, 'Обновлённое описание');
    assert.match(customBadgePut.body.users.custom_hero.image, /^assets\/badges\/custom_hero-ord2-/);

    // Третий заказ (кастомный, 250 ⭐) отклоняется модератором с авто-возвратом Stars
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_std_3',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 309, chat: { id: 7001 } },
        data: 'shop:buy:custom',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 16,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        text: '@refund_target',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 17,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        photo: [{ file_id: 'custom_ph_3', file_size: 1200, width: 256 }],
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 18,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        text: 'Отказ Тест',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_skip_desc_3',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 310, chat: { id: 7001 } },
        data: 'shop:skip_desc',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_pay_3',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 310, chat: { id: 7001 } },
        data: 'shop:pay',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 19,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        successful_payment: {
          currency: 'XTR',
          total_amount: 250,
          invoice_payload: 'badge_order:3',
          telegram_payment_charge_id: 'chg_refund_3',
        },
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_refund_3',
        from: { id: 9001, first_name: 'Модер', username: 'mod_one' },
        message: { message_id: 311, chat: { id: 9001 } },
        data: 'order:ref_preset:3:0',
      },
    });

    const refundCall = calls.find((c) => c.method === 'refundStarPayment');
    assert.ok(refundCall);
    assert.equal(String(refundCall.body.user_id), '7001');
    assert.equal(refundCall.body.telegram_payment_charge_id, 'chg_refund_3');

    // Если автовыдача обычного значка (100 ⭐) не сработала (нет GITHUB_TOKEN), заказ уходит на модерацию
    const envNoGh = { ...env, GITHUB_TOKEN: '' };
    await handleUpdate(envNoGh, {
      callback_query: {
        id: 'cb_std_4',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 312, chat: { id: 7001 } },
        data: 'shop:buy:standard',
      },
    });
    await handleUpdate(envNoGh, {
      message: {
        message_id: 20,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        text: '@fallback_mod',
      },
    });
    await handleUpdate(envNoGh, {
      callback_query: {
        id: 'cb_pay_4',
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        message: { message_id: 313, chat: { id: 7001 } },
        data: 'shop:pay',
      },
    });
    await handleUpdate(envNoGh, {
      message: {
        message_id: 21,
        from: { id: 7001, first_name: 'Покупатель', username: 'buyer_one' },
        chat: { id: 7001, type: 'private' },
        successful_payment: {
          currency: 'XTR',
          total_amount: 100,
          invoice_payload: 'badge_order:4',
          telegram_payment_charge_id: 'chg_fallback_4',
        },
      },
    });
    assert.ok(
      calls.some(
        (c) =>
          c.method === 'sendRichMessage' &&
          String(c.body.chat_id) === '9001' &&
          JSON.stringify(c.body.rich_message).includes('Заказ значка #4'),
      ),
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('RBAC: роли админов и модераторов, точечные права, аудит и удобства', async () => {
  const kv = createMemoryKv();
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = mockFetch(calls);

  try {
    const env = {
      BOT_TOKEN: 'test-token',
      ADMIN_ID: '8124619753',
      GITHUB_REPO: 'octomood/tiktok-octo',
      BOT_KV: kv,
    };

    // Пользователь 9002 открывает бота, владелец назначает его badge_mod через /staff add
    await handleUpdate(env, {
      message: {
        message_id: 1,
        from: { id: 9002, first_name: 'Алиса', username: 'alice_mod' },
        chat: { id: 9002, type: 'private' },
        text: '/start',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 2,
        from: { id: 8124619753, first_name: 'Owner' },
        chat: { id: 8124619753, type: 'private' },
        text: '/staff add @alice_mod badge_mod',
      },
    });

    const aliceStaff = await resolveStaff(kv, '9002', env);
    assert.equal(aliceStaff.role, 'badge_mod');
    assert.equal(aliceStaff.permissions.has('orders'), true);
    assert.equal(aliceStaff.permissions.has('broadcast'), false);

    // Алиса не может делать рассылку, но может открыть поиск /find @alice_mod
    const beforeDenied = calls.length;
    await handleUpdate(env, {
      message: {
        message_id: 3,
        from: { id: 9002, first_name: 'Алиса', username: 'alice_mod' },
        chat: { id: 9002, type: 'private' },
        text: '/broadcast Секретный спам',
      },
    });
    assert.ok(
      calls
        .slice(beforeDenied)
        .some(
          (c) => c.method === 'sendMessage' && String(c.body.text).includes('Недостаточно прав'),
        ),
    );

    // Владелец выдаёт Алисе точечное право broadcast через callback
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_perm_bc',
        from: { id: 8124619753, first_name: 'Owner' },
        message: { message_id: 401, chat: { id: 8124619753 } },
        data: 'staff:toggle_perm:9002:broadcast',
      },
    });
    const updatedAlice = await resolveStaff(kv, '9002', env);
    assert.equal(updatedAlice.permissions.has('broadcast'), true);

    // Поиск /find по @username
    await handleUpdate(env, {
      message: {
        message_id: 4,
        from: { id: 9002, first_name: 'Алиса', username: 'alice_mod' },
        chat: { id: 9002, type: 'private' },
        text: '/find @alice_mod',
      },
    });
    const dossierCall = calls.at(-1);
    assert.equal(dossierCall.method, 'sendRichMessage');
    assert.ok(JSON.stringify(dossierCall.body.rich_message).includes('Досье: @alice_mod'));

    // Переход на menu:home сбрасывает застрявшее состояние пользователя
    const aliceDoc = await getUser(kv, '9002');
    aliceDoc.state = 'awaiting_feedback';
    await kv.put('user:9002', JSON.stringify(aliceDoc));
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_home_reset',
        from: { id: 9002, first_name: 'Алиса', username: 'alice_mod' },
        message: { message_id: 402, chat: { id: 9002 } },
        data: 'menu:home',
      },
    });
    const resetDoc = await getUser(kv, '9002');
    assert.equal(resetDoc.state, null);

    // Палитра 50 иконок с пагинацией
    const page0 = renderAdminIconPicker('churros_dev', 0);
    const page4 = renderAdminIconPicker('churros_dev', 4);
    assert.ok(JSON.stringify(page0).includes('1/5'));
    assert.ok(JSON.stringify(page4).includes('50_coffee_chill'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Стекирование значков (append), прямой значок с картинкой и Гардероб (/wardrobe)', async () => {
  const kv = createMemoryKv();
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = mockFetch(calls);

  try {
    const env = {
      BOT_TOKEN: 'test-token',
      ADMIN_ID: '8124619753',
      GITHUB_TOKEN: 'ghp_test_token',
      GITHUB_REPO: 'octomood/tiktok-octo',
      BOT_KV: kv,
    };

    // Владелец @churros_dev привязывает и верифицирует TikTok профиль
    await handleUpdate(env, {
      message: {
        message_id: 1,
        from: { id: 6001, first_name: 'Churros', username: 'churros_tg' },
        chat: { id: 6001, type: 'private' },
        text: '/start',
      },
    });
    const u6001 = await getUser(kv, '6001');
    u6001.tiktok = { handle: 'churros_dev', verified: true };
    await kv.put('user:6001', JSON.stringify(u6001));

    // Админ выдаёт ещё один значок с картинкой поверх creator через admin:grant_for -> admin:grant_image
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_gfor',
        from: { id: 8124619753, first_name: 'Owner' },
        message: { message_id: 500, chat: { id: 8124619753 } },
        data: 'admin:grant_for:churros_dev',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_gimg',
        from: { id: 8124619753, first_name: 'Owner' },
        message: { message_id: 500, chat: { id: 8124619753 } },
        data: 'admin:grant_image',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 2,
        from: { id: 8124619753, first_name: 'Owner' },
        chat: { id: 8124619753, type: 'private' },
        photo: [{ file_id: 'img_admin_1', file_size: TINY_PNG.length }],
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 3,
        from: { id: 8124619753, first_name: 'Owner' },
        chat: { id: 8124619753, type: 'private' },
        text: 'Окто Кот | Свой значок',
      },
    });

    const ghPut1 = calls.filter((c) => c.method === 'GITHUB_PUT').at(-1);
    assert.ok(Array.isArray(ghPut1.body.users.churros_dev));
    assert.equal(ghPut1.body.users.churros_dev.length, 2);
    assert.equal(ghPut1.body.users.churros_dev[0].role, 'creator');
    assert.equal(ghPut1.body.users.churros_dev[1].title, 'Окто Кот');
    assert.match(ghPut1.body.users.churros_dev[1].image, /^assets\/badges\/churros_dev-adm-/);

    // Админ поднимает второй значок на #1 (admin:badge_top:churros_dev:1)
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_top',
        from: { id: 8124619753, first_name: 'Owner' },
        message: { message_id: 501, chat: { id: 8124619753 } },
        data: 'admin:badge_top:churros_dev:1',
      },
    });
    const ghPut2 = calls.filter((c) => c.method === 'GITHUB_PUT').at(-1);
    assert.equal(ghPut2.body.users.churros_dev[0].title, 'Окто Кот');
    assert.equal(ghPut2.body.users.churros_dev[1].role, 'creator');

    // Пользователь открывает /wardrobe, убирает первый значок в гардероб и надевает обратно
    await handleUpdate(env, {
      message: {
        message_id: 4,
        from: { id: 6001, first_name: 'Churros', username: 'churros_tg' },
        chat: { id: 6001, type: 'private' },
        text: '/wardrobe',
      },
    });
    const syncedUser = await getUser(kv, '6001');
    assert.equal(syncedUser.wardrobe.length, 2);
    const hiddenUid = syncedUser.wardrobe[0].uid;

    await handleUpdate(env, {
      callback_query: {
        id: 'cb_unequip',
        from: { id: 6001, first_name: 'Churros' },
        message: { message_id: 502, chat: { id: 6001 } },
        data: 'wardrobe:unequip:0',
      },
    });
    const ghPut3 = calls.filter((c) => c.method === 'GITHUB_PUT').at(-1);
    assert.equal(ghPut3.body.users.churros_dev.role, 'creator');

    await handleUpdate(env, {
      callback_query: {
        id: 'cb_equip',
        from: { id: 6001, first_name: 'Churros' },
        message: { message_id: 502, chat: { id: 6001 } },
        data: `wardrobe:equip:${hiddenUid}`,
      },
    });
    const ghPut4 = calls.filter((c) => c.method === 'GITHUB_PUT').at(-1);
    assert.ok(Array.isArray(ghPut4.body.users.churros_dev));
    assert.equal(ghPut4.body.users.churros_dev.length, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Подарок значка другу и промокоды (бесплатный 0 ⭐ + возврат активации)', async () => {
  const kv = createMemoryKv();
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = mockFetch(calls);

  try {
    const env = {
      BOT_TOKEN: 'test-token',
      ADMIN_ID: '8124619753',
      GITHUB_TOKEN: 'ghp_test_token',
      GITHUB_REPO: 'octomood/tiktok-octo',
      BOT_KV: kv,
    };

    // Регистрация дарителя (7001) и получателя подарка (7002 с привязанным @friend_tt)
    await handleUpdate(env, {
      message: {
        message_id: 1,
        from: { id: 7001, first_name: 'Даритель', username: 'giver' },
        chat: { id: 7001, type: 'private' },
        text: '/start',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 2,
        from: { id: 7002, first_name: 'Друг', username: 'friend_tg' },
        chat: { id: 7002, type: 'private' },
        text: '/start',
      },
    });
    const u7002 = await getUser(kv, '7002');
    u7002.tiktok = { handle: 'friend_tt', verified: true };
    await kv.put('user:7002', JSON.stringify(u7002));
    await bindTikTokHandleOwner(kv, 'friend_tt', '7002');

    // Владелец создаёт бесплатный промокод на обычный значок (1 активация)
    await handleUpdate(env, {
      message: {
        message_id: 3,
        from: { id: 8124619753, first_name: 'Owner' },
        chat: { id: 8124619753, type: 'private' },
        text: '/promo_create FREESTD free_standard 1',
      },
    });

    // Даритель активирует промокод
    await handleUpdate(env, {
      message: {
        message_id: 4,
        from: { id: 7001, first_name: 'Даритель', username: 'giver' },
        chat: { id: 7001, type: 'private' },
        text: '/promo FREESTD',
      },
    });

    // Дарит обычный значок @friend_tt за 0 ⭐ с поздравлением
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_gift_std',
        from: { id: 7001, first_name: 'Даритель', username: 'giver' },
        message: { message_id: 600, chat: { id: 7001 } },
        data: 'shop:gift:standard',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 5,
        from: { id: 7001, first_name: 'Даритель', username: 'giver' },
        chat: { id: 7001, type: 'private' },
        text: '@friend_tt',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 6,
        from: { id: 7001, first_name: 'Даритель', username: 'giver' },
        chat: { id: 7001, type: 'private' },
        text: 'С днём рождения!',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_pay_free',
        from: { id: 7001, first_name: 'Даритель', username: 'giver' },
        message: { message_id: 601, chat: { id: 7001 } },
        data: 'shop:pay',
      },
    });

    // sendInvoice НЕ вызывается для 0 ⭐, а обычный подарок сразу выдаётся автоматически и уведомляет получателя 7002
    assert.equal(calls.filter((c) => c.method === 'sendInvoice').length, 0);
    const ghGiftPut = calls.filter((c) => c.method === 'GITHUB_PUT').at(-1);
    assert.equal(ghGiftPut.body.users.friend_tt.role, 'supporter');
    assert.ok(
      calls.some(
        (c) =>
          c.method === 'sendRichMessage' &&
          String(c.body.chat_id) === '7002' &&
          JSON.stringify(c.body.rich_message).includes('Вам подарили значок'),
      ),
    );

    // Скидочный промокод SALE40 (-40 ⭐ -> 210 ⭐ за кастомный) + отказ модератора возвращает активацию
    await handleUpdate(env, {
      message: {
        message_id: 7,
        from: { id: 8124619753, first_name: 'Owner' },
        chat: { id: 8124619753, type: 'private' },
        text: '/promo_create SALE40 discount_stars 40 1',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 8,
        from: { id: 7002, first_name: 'Друг', username: 'friend_tg' },
        chat: { id: 7002, type: 'private' },
        text: '/promo SALE40',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_buy_sale',
        from: { id: 7002, first_name: 'Друг', username: 'friend_tg' },
        message: { message_id: 603, chat: { id: 7002 } },
        data: 'shop:buy:custom',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_use_my_sale',
        from: { id: 7002, first_name: 'Друг', username: 'friend_tg' },
        message: { message_id: 603, chat: { id: 7002 } },
        data: 'shop:use_my_tt',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 9,
        from: { id: 7002, first_name: 'Друг', username: 'friend_tg' },
        chat: { id: 7002, type: 'private' },
        photo: [{ file_id: 'sale_ph_1', file_size: 1200, width: 256 }],
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 10,
        from: { id: 7002, first_name: 'Друг', username: 'friend_tg' },
        chat: { id: 7002, type: 'private' },
        text: 'Скидочный Знак',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_skip_sale_desc',
        from: { id: 7002, first_name: 'Друг', username: 'friend_tg' },
        message: { message_id: 603, chat: { id: 7002 } },
        data: 'shop:skip_desc',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_pay_sale',
        from: { id: 7002, first_name: 'Друг', username: 'friend_tg' },
        message: { message_id: 603, chat: { id: 7002 } },
        data: 'shop:pay',
      },
    });
    const saleInv = calls.filter((c) => c.method === 'sendInvoice').at(-1);
    assert.equal(saleInv.body.prices[0].amount, 210);
    await handleUpdate(env, {
      message: {
        message_id: 11,
        from: { id: 7002, first_name: 'Друг', username: 'friend_tg' },
        chat: { id: 7002, type: 'private' },
        successful_payment: {
          currency: 'XTR',
          total_amount: 210,
          invoice_payload: 'badge_order:2',
          telegram_payment_charge_id: 'chg_sale_2',
        },
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_ref_sale',
        from: { id: 8124619753, first_name: 'Owner' },
        message: { message_id: 604, chat: { id: 8124619753 } },
        data: 'order:ref_preset:2:0',
      },
    });
    const promoDoc = await kv.get('promo:SALE40', 'json');
    assert.deepEqual(promoDoc.usedBy, []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Сообщество (/top, /check), FAQ, макросы, KPI + CSAT, баны и таргет-рассылка', async () => {
  const kv = createMemoryKv();
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = mockFetch(calls);

  try {
    const env = {
      BOT_TOKEN: 'test-token',
      ADMIN_ID: '8124619753',
      GITHUB_REPO: 'octomood/tiktok-octo',
      BOT_KV: kv,
    };

    // Два пользователя: 8001 (Linux подписчик) и 8002 (Windows подписчик)
    await handleUpdate(env, {
      message: {
        message_id: 1,
        from: { id: 8001, first_name: 'Лёша', username: 'linux_user' },
        chat: { id: 8001, type: 'private' },
        text: '/start',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 2,
        from: { id: 8002, first_name: 'Ваня', username: 'win_user' },
        chat: { id: 8002, type: 'private' },
        text: '/start',
      },
    });
    const u1 = await getUser(kv, '8001');
    await toggleNotifyOs(kv, u1, 'linux');
    const u2 = await getUser(kv, '8002');
    await toggleNotifyOs(kv, u2, 'windows');

    // /top, /check @churros_dev и /help
    await handleUpdate(env, {
      message: {
        message_id: 3,
        from: { id: 8001, first_name: 'Лёша', username: 'linux_user' },
        chat: { id: 8001, type: 'private' },
        text: '/top',
      },
    });
    assert.ok(JSON.stringify(calls.at(-1).body.rich_message).includes('Сообщество TikTok Octo'));

    await handleUpdate(env, {
      message: {
        message_id: 4,
        from: { id: 8001, first_name: 'Лёша', username: 'linux_user' },
        chat: { id: 8001, type: 'private' },
        text: '/check @churros_dev',
      },
    });
    assert.ok(JSON.stringify(calls.at(-1).body.rich_message).includes('Создатель TikTok Octo'));

    await handleUpdate(env, {
      message: {
        message_id: 5,
        from: { id: 8001, first_name: 'Лёша', username: 'linux_user' },
        chat: { id: 8001, type: 'private' },
        text: '/help',
      },
    });
    assert.ok(JSON.stringify(calls.at(-1).body.rich_message).includes('Частые вопросы'));

    // Пользователь 8001 пишет тикет, владелец отвечает макросом, закрывает и получает 👍 CSAT
    await handleUpdate(env, {
      message: {
        message_id: 6,
        from: { id: 8001, first_name: 'Лёша', username: 'linux_user' },
        chat: { id: 8001, type: 'private' },
        text: '/feedback Не запускается клиент',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_macro_send',
        from: { id: 8124619753, first_name: 'Owner' },
        message: { message_id: 700, chat: { id: 8124619753 } },
        data: 'ticket:macro_send:1:logs',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_tclose',
        from: { id: 8124619753, first_name: 'Owner' },
        message: { message_id: 700, chat: { id: 8124619753 } },
        data: 'ticket:close:1',
      },
    });
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_trate',
        from: { id: 8001, first_name: 'Лёша' },
        message: { message_id: 701, chat: { id: 8001 } },
        data: 'ticket:rate:1:up',
      },
    });

    await handleUpdate(env, {
      callback_query: {
        id: 'cb_kpi',
        from: { id: 8124619753, first_name: 'Owner' },
        message: { message_id: 702, chat: { id: 8124619753 } },
        data: 'admin:kpi',
      },
    });
    const kpiCall = calls
      .filter((c) => c.method === 'editMessageText' && c.body?.rich_message)
      .at(-1);
    const kpiStr = JSON.stringify(kpiCall.body.rich_message);
    assert.ok(kpiStr.includes('Тикетов: 1'));
    assert.ok(kpiStr.includes('👍 1'));

    // Бан 8002: не пускает в /feedback, после /unban — пускает
    await handleUpdate(env, {
      message: {
        message_id: 7,
        from: { id: 8124619753, first_name: 'Owner' },
        chat: { id: 8124619753, type: 'private' },
        text: '/ban @win_user Спам',
      },
    });
    const beforeBannedMsg = calls.length;
    await handleUpdate(env, {
      message: {
        message_id: 8,
        from: { id: 8002, first_name: 'Ваня', username: 'win_user' },
        chat: { id: 8002, type: 'private' },
        text: '/feedback Привет',
      },
    });
    assert.ok(
      calls
        .slice(beforeBannedMsg)
        .some((c) => c.method === 'sendMessage' && String(c.body.text).includes('ограничен')),
    );
    await handleUpdate(env, {
      message: {
        message_id: 9,
        from: { id: 8124619753, first_name: 'Owner' },
        chat: { id: 8124619753, type: 'private' },
        text: '/unban @win_user',
      },
    });
    const unbannedDoc = await getUser(kv, '8002');
    assert.equal(unbannedDoc.banned, null);

    // Таргетированная рассылка только для Linux
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_bc_tgt',
        from: { id: 8124619753, first_name: 'Owner' },
        message: { message_id: 703, chat: { id: 8124619753 } },
        data: 'admin:bc_target:linux',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 10,
        from: { id: 8124619753, first_name: 'Owner' },
        chat: { id: 8124619753, type: 'private' },
        text: 'Вышла сборка AppImage!',
      },
    });
    assert.ok(JSON.stringify(calls.at(-1).body.rich_message).includes('Подтверждение рассылки'));

    const beforeBcConfirm = calls.length;
    await handleUpdate(env, {
      callback_query: {
        id: 'cb_bc_ok',
        from: { id: 8124619753, first_name: 'Owner' },
        message: { message_id: 704, chat: { id: 8124619753 } },
        data: 'admin:bc_confirm',
      },
    });
    const bcMessages = calls
      .slice(beforeBcConfirm)
      .filter(
        (c) => c.method === 'sendMessage' && String(c.body.text).includes('Вышла сборка AppImage!'),
      );
    assert.equal(bcMessages.length, 1);
    assert.equal(String(bcMessages[0].body.chat_id), '8001');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('getReleaseSnapshot использует GITHUB_TOKEN, web-резерв при rate-limit и stale-кэш без фейковой версии', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. Токен передаётся в api.github.com, а при rate-limit (403) срабатывает web-резерв
    const kv = createMemoryKv();
    const seenAuths = [];
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.startsWith('https://api.github.com/')) {
        seenAuths.push(init.headers?.Authorization || null);
        return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
        });
      }
      if (u.endsWith('/releases/latest')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://github.com/octomood/tiktok-octo/releases/tag/v3.1.1' },
        });
      }
      if (u.endsWith('/releases.atom')) {
        return new Response(
          `<feed><entry>
            <id>tag:github.com,2008:Repository/1/v3.1.1</id>
            <updated>2026-12-09T22:10:42Z</updated>
            <link rel="alternate" type="text/html" href="https://github.com/octomood/tiktok-octo/releases/tag/v3.1.1"/>
            <title>3.1.1</title>
            <content type="html">&lt;ul&gt;&lt;li&gt;Улучшена плавность ленты&lt;/li&gt;&lt;/ul&gt;</content>
          </entry></feed>`,
          { status: 200 },
        );
      }
      if (u.includes('/releases/expanded_assets/v3.1.1')) {
        return new Response(
          `<a href="/octomood/tiktok-octo/releases/download/v3.1.1/tiktok-octo-3.1.1-win-x64-setup.exe">win</a>
           <a href="/octomood/tiktok-octo/releases/download/v3.1.1/tiktok-octo-3.1.1-linux-x86_64.AppImage">linux</a>`,
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };

    const webSnap = await getReleaseSnapshot('octomood/tiktok-octo', kv, {
      forceRefresh: true,
      token: 'ghp_release_token',
    });
    assert.ok(seenAuths.includes('Bearer ghp_release_token'));
    assert.equal(webSnap.fallback, false);
    assert.equal(webSnap.latest.version, '3.1.1');
    assert.equal(webSnap.latest.dateRu, '9 декабря');
    assert.match(webSnap.latest.body, /Улучшена плавность ленты/);
    assert.equal(webSnap.latest.assets.windows.ready, true);
    assert.equal(webSnap.latest.assets.linux.ready, true);

    // 2. Если свежий кэш истёк, а все запросы к GitHub упали — отдаётся stale-кэш с актуальной версией 3.1.1
    await kv.delete('cache:github_releases');
    globalThis.fetch = async () => new Response('down', { status: 503 });
    const staleSnap = await getReleaseSnapshot('octomood/tiktok-octo', kv);
    assert.equal(staleSnap.fallback, true);
    assert.equal(staleSnap.latest.version, '3.1.1');
    assert.equal(staleSnap.latest.assets.windows.ready, true);

    // 3. При абсолютно пустом KV и полном отказе сети не показывается устаревшая заглушка (2.2.5)
    const emptyKv = createMemoryKv();
    const emptySnap = await getReleaseSnapshot('octomood/tiktok-octo', emptyKv);
    assert.equal(emptySnap.fallback, true);
    assert.equal(emptySnap.latest.version, null);

    const homeFallback = renderHome({ id: '1', badge: 'Пользователь' }, emptySnap);
    const homeJson = JSON.stringify(homeFallback.rich_message);
    assert.ok(!homeJson.includes('2.2.5'));
    assert.ok(homeJson.includes('Установить клиент'));

    const dlFallback = renderDownload({ id: '1', notifyOs: [] }, emptySnap);
    assert.ok(!JSON.stringify(dlFallback.rich_message).includes('2.2.5'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('ИИ-модератор: нормализация, потолок 10 мин, обида ИИ без @itschur и подозрительное с @itschur', async () => {
  // 1. Потолок мута строго 10 минут; ban безопасно сводится к муту 10 мин + delete + @itschur
  const clamped = normalizeAiModVerdict({ action: 'mute', muteMinutes: 45, reason: 'флуд' });
  assert.equal(clamped.action, 'mute');
  assert.equal(clamped.muteMinutes, AI_MAX_MUTE_MINUTES);

  const banEscalated = normalizeAiModVerdict({ action: 'ban', reason: 'скам' });
  assert.equal(banEscalated.action, 'mute');
  assert.equal(banEscalated.muteMinutes, AI_MAX_MUTE_MINUTES);
  assert.equal(banEscalated.deleteMessage, true);
  assert.equal(banEscalated.notifyOwner, true);

  // 2. Обида ИИ: строго 10 мин и notifyOwner всегда false (даже если модель пыталась тегнуть @itschur)
  const insultVerdict = normalizeAiModVerdict({
    action: 'mute',
    muteMinutes: 3,
    notifyOwner: true,
    aiInsult: true,
    reply: `Не хами, ${OWNER_MENTION}`,
  });
  assert.equal(insultVerdict.muteMinutes, AI_INSULT_MUTE_MINUTES);
  assert.equal(insultVerdict.notifyOwner, false);
  assert.ok(!insultVerdict.reply.includes(OWNER_MENTION));

  // 3. Парсинг [[MOD:...]] из активного ответа ИИ
  const extracted = extractInlineModAction(
    'Потише, пожалуйста.\n[[MOD:{"action":"mute","muteMinutes":7,"deleteMessage":true,"notifyOwner":false,"reason":"оскорбления"}]]',
  );
  assert.equal(extracted.text, 'Потише, пожалуйста.');
  assert.equal(extracted.verdict.action, 'mute');
  assert.equal(extracted.verdict.muteMinutes, 7);
  assert.equal(extracted.verdict.deleteMessage, true);

  // 4. Анализатор сигналов: обычное сообщение тихое, обида бота и скам ловятся
  const botInfo = { id: '999000', username: 'tiktokoctobot' };
  const calm = analyzeMessageSignals({ text: 'Привет, как поставить TikTok Octo?' }, botInfo);
  assert.equal(calm.isAiInsultCandidate, false);
  assert.equal(calm.isSuspicious, false);
  assert.equal(calm.isToxic, false);

  // Обычный мат в чате и мат «к слову» в вопросе к боту НЕ триггерят авто-мут
  const casualSwear = analyzeMessageSignals(
    { text: 'блять опять хуйня какая-то лагает, похуй' },
    botInfo,
  );
  assert.equal(casualSwear.isAiInsultCandidate, false);
  assert.equal(casualSwear.isSuspicious, false);
  assert.equal(casualSwear.isToxic, false);

  const swearInAiQuestion = analyzeMessageSignals({ text: 'ии блять как скачать видео?' }, botInfo);
  assert.equal(swearInAiQuestion.isDirectAiInsult, false);
  assert.equal(swearInAiQuestion.isAiInsultCandidate, false);

  const botInsult = analyzeMessageSignals({ text: 'окто бот тупой мусор' }, botInfo);
  assert.equal(botInsult.isDirectAiInsult, true);

  const scam = analyzeMessageSignals(
    { text: 'Бесплатный Telegram Premium и заработок в лс https://bit.ly/fake' },
    botInfo,
  );
  assert.equal(scam.isSuspicious, true);

  // 5. Настройка aiModEnabled отображается в /modsettings
  const settingsView = renderGroupModSettings('Тест', {
    deleteDmCommands: true,
    antiLinks: false,
    antiForwards: false,
    antiFlood: false,
    stopWordsEnabled: false,
    stopWords: [],
    deleteServiceMessages: false,
    welcomeEnabled: true,
    captchaEnabled: false,
    warnLimit: 3,
    warnAction: 'mute',
    logToStaffChat: false,
    funEnabled: true,
    aiEnabled: true,
    aiModEnabled: true,
  });
  assert.ok(JSON.stringify(settingsView.rich_message).includes('gmod:toggle:aiModEnabled'));
});

test('ИИ-модератор (сквозной): мут 10 мин за обиду ИИ без @itschur, скам -> @itschur, варны, реплай и защита админов', async () => {
  resetAiRuntimeStateForTests();
  const origFetch = globalThis.fetch;
  const calls = [];
  const kv = createMemoryKv();
  const chatId = -100555777;
  const adminId = 7001;
  const regularId = 7002;
  const spammerId = 7003;
  const victimReporterId = 7004;
  const offenderId = 7005;
  const ownerId = 7006;

  let aiNextResponse = '';
  let aiCallCount = 0;

  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    const m = u.match(/\/bot[^/]+\/([^/?]+)/);
    const method = m ? m[1] : 'UNKNOWN';
    const body = options.body ? JSON.parse(options.body) : {};
    calls.push({ method, body });

    if (method === 'getMe') {
      return new Response(
        JSON.stringify({
          ok: true,
          result: { id: 999000, is_bot: true, username: 'tiktokoctobot' },
        }),
        { status: 200 },
      );
    }
    if (method === 'getChatMember') {
      const uid = Number(body.user_id);
      const status = uid === adminId ? 'administrator' : uid === ownerId ? 'creator' : 'member';
      return new Response(JSON.stringify({ ok: true, result: { status } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: calls.length + 10 } }), {
      status: 200,
    });
  };

  const env = {
    BOT_TOKEN: 'TEST_AI_MOD_TOKEN',
    BOT_USERNAME: 'tiktokoctobot',
    BOT_KV: kv,
    AI: {
      async run() {
        aiCallCount += 1;
        return { response: aiNextResponse };
      },
    },
  };

  try {
    // 1. Обычное сообщение и обычный мат в чате НЕ тратят нейроны AI и НЕ выдают мут
    await handleUpdate(env, {
      message: {
        message_id: 1,
        chat: { id: chatId, type: 'supergroup', title: 'Octo Chat', username: 'octo_chat' },
        from: { id: regularId, first_name: 'Вася', username: 'vasya' },
        text: 'Всем привет, отличное приложение!',
      },
    });
    await handleUpdate(env, {
      message: {
        message_id: 11,
        chat: { id: chatId, type: 'supergroup', title: 'Octo Chat', username: 'octo_chat' },
        from: { id: regularId, first_name: 'Вася', username: 'vasya' },
        text: 'блять сука опять хуйня лагает, да и похуй',
      },
    });
    assert.equal(aiCallCount, 0);
    assert.ok(!calls.some((c) => c.method === 'restrictChatMember'));

    // 1b. Вопрос к ИИ с матом «к слову» НЕ мутит пользователя
    const beforeSwearQuestion = calls.length;
    aiNextResponse = 'Нажми кнопку скачивания под видео.';
    await handleUpdate(env, {
      message: {
        message_id: 12,
        chat: { id: chatId, type: 'supergroup', title: 'Octo Chat', username: 'octo_chat' },
        from: { id: regularId, first_name: 'Вася', username: 'vasya' },
        text: 'ии блять как скачать видео?',
      },
    });
    assert.ok(
      !calls.slice(beforeSwearQuestion).some((c) => c.method === 'restrictChatMember'),
      'мат к слову в вопросе к ИИ не должен приводить к муту',
    );
    resetAiRuntimeStateForTests();

    // 2. Обида ИИ (активное обращение) -> мут ровно 10 минут (600 сек) БЕЗ упоминания @itschur
    const beforeInsult = calls.length;
    aiNextResponse =
      'Обижать ИИ — плохая идея.\n[[MOD:{"action":"mute","target":"sender","muteMinutes":10,"notifyOwner":true,"aiInsult":true,"reason":"оскорбление ИИ"}]]';
    const tsBefore = Math.floor(Date.now() / 1000);
    await handleUpdate(env, {
      message: {
        message_id: 2,
        chat: { id: chatId, type: 'supergroup', title: 'Octo Chat', username: 'octo_chat' },
        from: { id: regularId, first_name: 'Вася', username: 'vasya' },
        text: 'ии ты тупой даун',
      },
    });
    const insultCalls = calls.slice(beforeInsult);
    const insultMute = insultCalls.find((c) => c.method === 'restrictChatMember');
    assert.ok(insultMute, 'должен быть выдан мут за обиду ИИ');
    assert.equal(insultMute.body.user_id, regularId);
    const muteDelta = insultMute.body.until_date - tsBefore;
    assert.ok(muteDelta >= 595 && muteDelta <= 610, `ожидался мут ~600 сек, получено ${muteDelta}`);
    const insultTexts = insultCalls
      .filter((c) => c.method === 'sendMessage')
      .map((c) => String(c.body.text))
      .join('\n');
    assert.ok(!insultTexts.includes('@itschur'), 'при обиде ИИ нельзя отмечать @itschur');
    assert.match(insultTexts, /10 мин/);

    // 3. Пассивная обида ИИ в общем чате (без префикса) -> мут 10 минут без @itschur
    resetAiRuntimeStateForTests();
    const beforePassiveInsult = calls.length;
    aiNextResponse = JSON.stringify({
      action: 'mute',
      muteMinutes: 10,
      deleteMessage: false,
      notifyOwner: false,
      aiInsult: true,
      reason: 'оскорбление ИИ',
      reply: 'Сам такой. Отдохни 10 минут.',
    });
    await handleUpdate(env, {
      message: {
        message_id: 3,
        chat: { id: chatId, type: 'supergroup', title: 'Octo Chat', username: 'octo_chat' },
        from: { id: offenderId, first_name: 'Тролль' },
        text: 'этот бот окто вообще тупое говно',
      },
    });
    const pInsultCalls = calls.slice(beforePassiveInsult);
    const pMute = pInsultCalls.find((c) => c.method === 'restrictChatMember');
    assert.ok(pMute);
    assert.equal(pMute.body.user_id, offenderId);
    const pTexts = pInsultCalls
      .filter((c) => c.method === 'sendMessage')
      .map((c) => String(c.body.text))
      .join('\n');
    assert.ok(!pTexts.includes('@itschur'));

    // 4. Подозрительный скам в чате -> удаление + мут до 10 мин + отметка @itschur
    const beforeScam = calls.length;
    aiNextResponse = JSON.stringify({
      action: 'mute',
      muteMinutes: 99, // проверяем, что потолок режется до 10 мин
      deleteMessage: true,
      notifyOwner: true,
      aiInsult: false,
      reason: 'фишинг и скам-реклама',
      reply: '',
    });
    const tsScam = Math.floor(Date.now() / 1000);
    await handleUpdate(env, {
      message: {
        message_id: 4,
        chat: { id: chatId, type: 'supergroup', title: 'Octo Chat', username: 'octo_chat' },
        from: { id: spammerId, first_name: 'Скаммер', username: 'scam_bot_1' },
        text: 'Бесплатный Telegram Premium и лёгкий заработок от 50000 в лс https://bit.ly/scam123',
      },
    });
    const scamCalls = calls.slice(beforeScam);
    assert.ok(
      scamCalls.some((c) => c.method === 'deleteMessage' && c.body.message_id === 4),
      'скам-сообщение должно удаляться',
    );
    const scamMute = scamCalls.find((c) => c.method === 'restrictChatMember');
    assert.ok(scamMute, 'скаммер должен быть замучен');
    assert.equal(scamMute.body.user_id, spammerId);
    const scamDelta = scamMute.body.until_date - tsScam;
    assert.ok(
      scamDelta >= 595 && scamDelta <= 610,
      `мут должен быть ограничен 10 мин (${scamDelta}с)`,
    );
    const scamTexts = scamCalls
      .filter((c) => c.method === 'sendMessage')
      .map((c) => String(c.body.text))
      .join('\n');
    assert.ok(scamTexts.includes('@itschur'), 'при подозрительном нужно отметить @itschur');

    // 5. Разбор реплая: участник отвечает на нарушителя "окто разберись" -> ИИ выдаёт варн нарушителю (target="reply")
    resetAiRuntimeStateForTests();
    const beforeReplyMod = calls.length;
    aiNextResponse =
      'Выдал предупреждение за оскорбления.\n[[MOD:{"action":"warn","target":"reply","deleteMessage":true,"notifyOwner":false,"reason":"оскорбление участника"}]]';
    await handleUpdate(env, {
      message: {
        message_id: 5,
        chat: { id: chatId, type: 'supergroup', title: 'Octo Chat', username: 'octo_chat' },
        from: { id: victimReporterId, first_name: 'Алиса' },
        text: 'окто разберись пожалуйста',
        reply_to_message: {
          message_id: 50,
          from: { id: offenderId, first_name: 'Тролль' },
          text: 'ты идиот и дебил',
        },
      },
    });
    const replyModCalls = calls.slice(beforeReplyMod);
    assert.ok(
      replyModCalls.some((c) => c.method === 'deleteMessage' && c.body.message_id === 50),
      'должно удалиться цитируемое сообщение нарушителя',
    );
    const warnsAfter = await getUserWarns(kv, chatId, offenderId);
    assert.equal(warnsAfter.length, 1);
    assert.equal(warnsAfter[0].by, 'ai_mod');

    // 6. Защита @itschur и админов: ИИ НЕ применяет мут/варн к админу или @itschur
    resetAiRuntimeStateForTests();
    const beforeAdmin = calls.length;
    aiNextResponse =
      'Ха-ха, ладно, босс!\n[[MOD:{"action":"mute","target":"sender","muteMinutes":10,"aiInsult":true,"reason":"оскорбление ИИ"}]]';
    await handleUpdate(env, {
      message: {
        message_id: 6,
        chat: { id: chatId, type: 'supergroup', title: 'Octo Chat', username: 'octo_chat' },
        from: { id: ownerId, first_name: 'Churros', username: 'itschur' },
        text: 'окто ты смешной дурак',
      },
    });
    const adminCalls = calls.slice(beforeAdmin);
    assert.ok(
      !adminCalls.some((c) => c.method === 'restrictChatMember'),
      '@itschur никогда не должен попадать под мут ИИ',
    );

    // 7. Защита от чужих бесед: при приглашении или сообщении вне @octo_chat бот не работает и сразу выходит (leaveChat)
    const foreignChatId = -100999888;
    const beforeForeignInvite = calls.length;
    const aiCallsBeforeForeign = aiCallCount;
    await handleUpdate(env, {
      my_chat_member: {
        chat: { id: foreignChatId, type: 'supergroup', title: 'Чужой чат', username: 'other_chat' },
        from: { id: 8888, first_name: 'Чужак' },
        old_chat_member: { user: { id: 999000, is_bot: true }, status: 'left' },
        new_chat_member: { user: { id: 999000, is_bot: true }, status: 'member' },
      },
    });
    const foreignInviteCalls = calls.slice(beforeForeignInvite);
    assert.ok(
      foreignInviteCalls.some((c) => c.method === 'leaveChat' && c.body.chat_id === foreignChatId),
      'бот должен сразу выходить при приглашении в чужую беседу',
    );

    const foreignChatId2 = -100999777;
    const beforeForeignMsg = calls.length;
    await handleUpdate(env, {
      message: {
        message_id: 7,
        chat: { id: foreignChatId2, type: 'group', title: 'Левый приватный чат' },
        from: { id: regularId, first_name: 'Вася' },
        text: 'ии привет, ты тупой бот',
      },
    });
    const foreignMsgCalls = calls.slice(beforeForeignMsg);
    assert.equal(aiCallCount, aiCallsBeforeForeign, 'в чужой беседе ИИ не должен вызываться');
    assert.ok(
      foreignMsgCalls.some((c) => c.method === 'leaveChat' && c.body.chat_id === foreignChatId2),
      'бот должен выходить из чужой беседы при любом сообщении',
    );
    assert.ok(
      !foreignMsgCalls.some((c) => c.method === 'restrictChatMember'),
      'в чужой беседе бот не должен применять модерацию',
    );
  } finally {
    globalThis.fetch = origFetch;
    resetAiRuntimeStateForTests();
  }
});
