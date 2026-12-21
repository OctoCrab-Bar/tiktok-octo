'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { createChatBridgeCore, isAllowedMediaUrl } = require('../src/main/chat-bridge-core');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test('chat-bridge-core: isAllowedMediaUrl проверяет хосты и приватные IP', () => {
  expect(isAllowedMediaUrl('https://p16-sign.tiktokcdn.com/img.png')).toBe(true);
  expect(isAllowedMediaUrl('https://p16-sign-va.tiktokcdn-maliva.com/img.png')).toBe(true);
  expect(isAllowedMediaUrl('https://p19.tiktokcdn-useast2a.com/a.webp')).toBe(true);
  expect(isAllowedMediaUrl('https://sf16-ies-music.ttwstatic.com/a.webp')).toBe(true);
  expect(isAllowedMediaUrl('http://p16-sign.tiktokcdn.com/img.png')).toBe(false);
  expect(isAllowedMediaUrl('https://evil.example.com/img.png')).toBe(false);
  expect(isAllowedMediaUrl('https://127.0.0.1/a.png')).toBe(false);
  expect(isAllowedMediaUrl('https://192.168.1.5/a.png')).toBe(false);
  expect(isAllowedMediaUrl('https://10.0.0.1/a.png')).toBe(false);
  expect(isAllowedMediaUrl('http://127.0.0.1:8080/a.png', false)).toBe(false);
  expect(isAllowedMediaUrl('http://127.0.0.1:8080/a.png', true)).toBe(true);
});

test('chat-bridge-core: normalizeMessage разбирает все типы, instance-обёртки и коды эмодзи', () => {
  const core = createChatBridgeCore(false);

  const textMsg = core.normalizeMessage(
    {
      instance: {
        serverId: 'm1',
        sender: '200',
        type: 7,
        content: JSON.stringify({ text: 'Привет! [loveface] [глаза-сердечки]' }),
        createdAt: 1700000000,
        referenceInfo: { senderName: 'Аня', hint: 'Как дела?' },
        reactions: [{ emoji: '❤️', count: 2 }],
      },
    },
    '100',
  );
  expect(textMsg.kind).toBe('text');
  expect(textMsg.text).toBe('Привет! 😍 😍');
  expect(textMsg.isMine).toBe(false);
  expect(textMsg.createdAt).toBe(1700000000000);
  expect(textMsg.reply).toEqual({ sender: 'Аня', text: 'Как дела?' });
  expect(textMsg.reactions).toEqual([{ emoji: '❤️', count: 2, mine: false }]);

  const stickerMsg = core.normalizeMessage(
    {
      serverId: 'm2',
      sender: '100',
      type: 1805,
      content: JSON.stringify({
        text: 'Этот тип сообщений не поддерживается',
        sticker_card: {
          sticker: { url_list: ['https://p16-sign.tiktokcdn.com/sticker.webp'] },
        },
      }),
    },
    '100',
  );
  expect(stickerMsg.kind).toBe('sticker');
  expect(stickerMsg.isMine).toBe(true);
  expect(stickerMsg.mediaUrl).toBe('https://p16-sign.tiktokcdn.com/sticker.webp');

  const photoMsg = core.normalizeMessage(
    {
      serverId: 'm3',
      sender: '200',
      type: 2,
      content: JSON.stringify({
        resource_url: { url_list: ['https://p16-sign.tiktokcdn.com/photo.jpg'] },
        text: 'Фото',
      }),
    },
    '100',
  );
  expect(photoMsg.kind).toBe('image');
  expect(photoMsg.mediaUrl).toBe('https://p16-sign.tiktokcdn.com/photo.jpg');
  expect(photoMsg.text).toBe('Фото');

  const videoMsg = core.normalizeMessage(
    {
      serverId: 'm4',
      sender: '200',
      type: 8,
      content: JSON.stringify({
        aweme_id: '731234567890',
        aweme_info: {
          author: { unique_id: 'octouser', nickname: 'Octo User' },
          desc: 'Крутой ролик',
          cover: { url_list: ['https://p16-sign.tiktokcdn.com/cover.jpg'] },
        },
      }),
    },
    '100',
  );
  expect(videoMsg.kind).toBe('video');
  expect(videoMsg.video.awemeId).toBe('731234567890');
  expect(videoMsg.video.handle).toBe('octouser');
  expect(videoMsg.video.coverUrl).toBe('https://p16-sign.tiktokcdn.com/cover.jpg');

  const recalledMsg = core.normalizeMessage(
    { serverId: 'm5', sender: '100', ext: { 's:is_recalled': 'true' } },
    '100',
  );
  expect(recalledMsg.kind).toBe('recalled');

  const sysMsg = core.normalizeMessage(
    {
      serverId: 'm6',
      isStatusMsg: true,
      type: 100001,
      content: JSON.stringify({ tips: 'Серия 5 дн.' }),
    },
    '100',
  );
  expect(sysMsg.kind).toBe('system');
  expect(sysMsg.text).toBe('Серия 5 дн.');

  const replyJsonMsg = core.normalizeMessage(
    {
      serverId: 'm7',
      sender: '100',
      type: 7,
      content: JSON.stringify({ text: '😍' }),
      referenceInfo: {
        hint: JSON.stringify({
          content: JSON.stringify({
            aweType: 1800,
            uid: '7049704376080647169',
            itemId: '7716133268390808838',
            cover_url: JSON.stringify({ uri: 'tos-alisg-p-0037/abc' }),
          }),
        }),
      },
    },
    '100',
  );
  expect(replyJsonMsg.reply).toBeTruthy();
  expect(replyJsonMsg.reply.text).toBe('__OCTO_PREVIEW_VIDEO__');

  const sorted = core.sortMessagesChronologically([
    { id: 'b', createdAt: 2000, orderIndex: 2, kind: 'text', text: 'Второе' },
    { id: 'a', createdAt: 1000, orderIndex: 1, kind: 'text', text: '' },
    { id: 'a', createdAt: 1000, orderIndex: 1, kind: 'text', text: 'Первое' },
  ]);
  expect(sorted.map((m) => `${m.id}:${m.text}`)).toEqual(['a:Первое', 'b:Второе']);
});

test('chat-bridge-core: mergeConversations объединяет BytedIM, userLookup, DOM и огоньки', () => {
  const core = createChatBridgeCore(false);
  const userLookup = new Map([
    ['300', { uid: '300', nickname: 'Боб из userMap', uniqueId: 'bob' }],
  ]);
  const imList = [
    {
      instance: {
        id: '0:1:100:200',
        unreadCount: 3,
        coreInfo: { name: 'Алиса', lastMsgTime: 1700000100 },
        lastMessage: { text: 'Привет [smile]' },
      },
    },
    {
      instance: {
        id: '0:1:100:300',
        unreadCount: 0,
        coreInfo: { lastMsgTime: 1700000050 },
      },
    },
  ];
  const domList = [
    {
      id: '0:1:100:200',
      title: 'Алиса',
      handle: 'alice',
      lastText: 'Привет!',
      domIndex: 0,
      isActive: true,
    },
  ];
  const streaks = [
    {
      conversationId: '0:1:100:200',
      peerUid: '200',
      counter: 14,
      level: 3,
      active: true,
      status: { active: true, atRisk: true, hoursLeft: 4 },
    },
  ];

  const merged = core.mergeConversations(imList, domList, streaks, '100', userLookup);
  expect(merged).toHaveLength(2);
  expect(merged[0].id).toBe('0:1:100:200');
  expect(merged[0].handle).toBe('alice');
  expect(merged[0].unreadCount).toBe(3);
  expect(merged[0].streak).toMatchObject({
    counter: 14,
    level: 3,
    active: true,
    atRisk: true,
    hoursLeft: 4,
  });
  expect(merged[1].title).toBe('Боб из userMap');
  expect(merged[1].handle).toBe('bob');
  expect(merged[1].streak).toBeNull();

  // Региональные CDN-хосты разрешены
  expect(core.isValidUrl('https://p16-sign-sg.tiktokeu-cdn.com/obj/a.jpg')).toBe(true);
  expect(core.isValidUrl('https://p16.tiktokcdn-in.com/obj/a.jpg')).toBe(true);
  expect(core.isValidUrl('https://p16-sign-va.tiktokcdn-maliva.com/obj/a.jpg')).toBe(true);
  // Без selfUid двусторонний convId не должен возвращать случайного участника
  expect(core.extractPeerUidFromConvId('0:1:100:200', '')).toBe('');
  // restorableBefore в секундах переводится в миллисекунды, а level берётся из status.tier
  const restoreSec = Math.floor(Date.now() / 1000) + 3600;
  const restoredMerged = core.mergeConversations(
    [{ id: '0:1:100:200', coreInfo: { name: 'Алиса', lastMsgTime: 1700000100 } }],
    [],
    [
      {
        conversationId: '0:1:100:200',
        peerUid: '200',
        counter: 35,
        level: 30,
        active: false,
        restorableBefore: restoreSec,
        remainRestore: 1,
        status: { active: false, tier: 3, restorable: true, hoursLeft: 0 },
      },
    ],
    '100',
  );
  expect(restoredMerged[0].streak.restorableBefore).toBe(restoreSec * 1000);
  expect(restoredMerged[0].streak.level).toBe(3);

  // Превью для стикера (включая заглушку "isn't supported"), видео и фото + замена числового UID на DOM-имя
  const mediaAndUidMerged = core.mergeConversations(
    [
      {
        instance: {
          id: '0:1:100:6992136430421541',
          coreInfo: { name: '6992136430421541', lastMsgTime: 1700000300 },
          lastMessage: {
            type: 1805,
            content: JSON.stringify({ text: "This message type isn't supported" }),
          },
        },
      },
      {
        instance: {
          id: '0:1:100:6992136430421542',
          coreInfo: { lastMsgTime: 1700000200 },
          lastMessage: { type: 8, content: JSON.stringify({ itemId: '777' }) },
        },
      },
      {
        instance: {
          id: '0:1:100:6992136430421543',
          coreInfo: { lastMsgTime: 1700000100 },
          lastMessage: { type: 2, content: '{}' },
        },
      },
    ],
    [
      {
        id: '0:1:100:6992136430421541',
        title: 'Аня из DOM',
        avatarUrl: 'https://p16-sign-sg.tiktokeu-cdn.com/obj/anya.jpg',
        lastText: 'отправил(-а) стикер',
        domIndex: 0,
      },
    ],
    [],
    '100',
    new Map(),
  );
  expect(mediaAndUidMerged[0].title).toBe('Аня из DOM');
  expect(mediaAndUidMerged[0].avatarUrl).toBe('https://p16-sign-sg.tiktokeu-cdn.com/obj/anya.jpg');
  expect(mediaAndUidMerged[0].lastText).toBe('отправил(-а) стикер');
  expect(mediaAndUidMerged[1].lastText).toBe('__OCTO_PREVIEW_VIDEO__');
  expect(mediaAndUidMerged[2].lastText).toBe('__OCTO_PREVIEW_PHOTO__');

  const rawStickerImOnly = core.mergeConversations(
    [
      {
        instance: {
          id: '0:1:100:901',
          coreInfo: { name: 'Даня', lastMsgTime: 1700000400 },
          lastMessage: { type: 15, content: JSON.stringify({ aweType: 501 }) },
        },
      },
    ],
    [],
    [],
    '100',
    new Map(),
  );
  expect(rawStickerImOnly[0].lastText).toBe('__OCTO_PREVIEW_STICKER__');

  // Склеенная строка времени + сниппета сбрасывается, а формат YYYY/M/D сохраняется
  const gluedTimeConv = core.normalizeConversation(
    {
      id: '0:1:100:777',
      title: 'Максим',
      timeLabel: 'Поделился(-ась) видео18:16',
      lastTime: 1700000400,
    },
    '100',
  );
  expect(gluedTimeConv.timeLabel).toBe('');

  const slashDateConv = core.normalizeConversation(
    {
      id: '0:1:100:778',
      peerUser: {
        nickname: 'Оля',
        uniqueId: 'olya_tt',
        avatarThumb: { url_list: ['https://p16-sign.tiktokcdn-sg.com/olya.jpg'] },
      },
      timeLabel: '2026/12/7',
      lastTime: 1700000400,
    },
    '100',
  );
  expect(slashDateConv.title).toBe('Оля');
  expect(slashDateConv.handle).toBe('olya_tt');
  expect(slashDateConv.avatarUrl).toBe('https://p16-sign.tiktokcdn-sg.com/olya.jpg');
  expect(slashDateConv.timeLabel).toBe('2026/12/7');
  expect(isAllowedMediaUrl('https://p16-sign.tiktokcdn-sg.com/olya.jpg')).toBe(true);

  // Вторичное сопоставление DOM-строк без id/peerUid с IM-диалогами по префиксу текста и порядку (без дублей)
  const secondaryMerged = core.mergeConversations(
    [
      {
        instance: {
          id: '0:1:100:8101',
          coreInfo: { name: '8101', lastMsgTime: 1700000500 },
          lastMessage: { text: 'Очень длинное сообщение для проверки префикса' },
        },
      },
      {
        instance: {
          id: '0:1:100:8102',
          coreInfo: { name: '8102', lastMsgTime: 1700000400 },
          lastMessage: { text: 'Второй диалог' },
        },
      },
    ],
    [
      {
        title: 'Лена',
        avatarUrl: 'https://p16-sign.tiktokcdn-sg.com/lena.jpg',
        lastText: 'Очень длинное сообщение…',
        timeLabel: '20:09',
        domIndex: 0,
      },
      {
        title: 'Игорь',
        avatarUrl: 'https://p16-sign.tiktokcdn-sg.com/igor.jpg',
        lastText: 'Второй диалог',
        timeLabel: '19:45',
        domIndex: 1,
      },
    ],
    [],
    '100',
    new Map(),
  );
  expect(secondaryMerged).toHaveLength(2);
  expect(secondaryMerged[0]).toMatchObject({
    id: '0:1:100:8101',
    title: 'Лена',
    avatarUrl: 'https://p16-sign.tiktokcdn-sg.com/lena.jpg',
  });
  expect(secondaryMerged[1]).toMatchObject({
    id: '0:1:100:8102',
    title: 'Игорь',
    avatarUrl: 'https://p16-sign.tiktokcdn-sg.com/igor.jpg',
  });
});

async function waitForWindow(app, predicate) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('окно не появилось');
}

function viewLayout(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().startsWith('file://'),
    );
    if (!win) return [];
    return win.contentView.children.map((child, index) => ({
      index,
      url: child.webContents.getURL(),
      bounds: child.getBounds(),
      visible: child.getVisible ? child.getVisible() : true,
      audioMuted: child.webContents.isAudioMuted ? child.webContents.isAudioMuted() : false,
    }));
  });
}

test('кастомный чат E2E: диалоги, огоньки, отправка текста/стикера, переключатель в настройках и возврат к веб-чату', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-customchat-'));

  // Предзасеваем огонёк для диалога 0:1:100:200
  const nowSec = Math.floor(Date.now() / 1000);
  fs.writeFileSync(
    path.join(userData, 'streaks.json'),
    JSON.stringify({
      version: 1,
      items: [
        {
          conversationId: '0:1:100:200',
          peerUid: '200',
          counter: 9,
          level: 2,
          startedAt: nowSec - 86400 * 9,
          users: [
            { uid: '100', timestamp: nowSec - 3600 },
            { uid: '200', timestamp: nowSec - 3600 },
          ],
          active: true,
          updatedAt: Date.now(),
        },
      ],
    }),
    'utf8',
  );

  // Предзасеваем локальный стикер
  const stickersDir = path.join(userData, 'stickers');
  fs.mkdirSync(path.join(stickersDir, 'thumbs'), { recursive: true });
  const stickerId = 'st-e2e-1';
  fs.writeFileSync(path.join(stickersDir, `${stickerId}.png`), PNG);
  fs.writeFileSync(path.join(stickersDir, 'thumbs', `${stickerId}.png`), PNG);
  fs.writeFileSync(
    path.join(stickersDir, 'stickers.json'),
    JSON.stringify({
      items: [
        {
          id: stickerId,
          ext: '.png',
          name: 'TestSticker',
          size: PNG.length,
          addedAt: Date.now(),
          pack: '',
          favorite: false,
          usedAt: 0,
        },
      ],
    }),
    'utf8',
  );

  let baseUrl = '';
  const server = http.createServer((req, res) => {
    if (req.url === '/sticker.png' || req.url === '/cover.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(PNG);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html>
  <body style="margin:0;background:#111;color:#fff">
    <div data-e2e="dm-new-conversation-list">
      <div data-e2e="chat-list-item" data-conversation-id="0:1:100:200">
        <span data-e2e="chat-nickname">Алиса</span>
        <span data-e2e="chat-preview">Привет!</span>
      </div>
      <div data-e2e="chat-list-item" data-conversation-id="0:1:100:300">
        <span data-e2e="chat-nickname">Боб</span>
        <span data-e2e="chat-preview">Без огонька</span>
      </div>
    </div>
    <div data-e2e="dm-new-message-list" id="msgList"></div>
    <div role="textbox" contenteditable="true" id="composer" aria-label="Send a message..." style="min-height:24px;width:280px"></div>
    <input type="file" accept="image/*" style="display:none" />
    <button class="StyledSendButton" type="button">Send</button>
    <script>
      window.__events = { attached: null, sentMessages: [] };
      const state = {
        activeConversationId: '',
        conversationMap: new Map([
          ['0:1:100:200', { id: '0:1:100:200', unreadCount: 2, coreInfo: { name: 'Алиса', uniqueId: 'alice_tt', lastMsgTime: ${nowSec} }, lastMessage: { text: 'Привет!' } }],
          ['0:1:100:300', { id: '0:1:100:300', unreadCount: 0, coreInfo: { name: 'Боб', uniqueId: 'bob_tt', lastMsgTime: ${nowSec - 100} }, lastMessage: { text: 'Без огонька' } }],
        ]),
        messageMap: new Map([
          ['0:1:100:200', { list: [
            { serverId: 'm1', sender: '200', type: 7, createdAt: ${nowSec - 60}, content: JSON.stringify({ text: 'Привет из движка' }) },
            { serverId: 'm2', sender: '200', type: 1805, createdAt: ${nowSec - 30}, content: JSON.stringify({ text: 'Этот тип сообщений не поддерживается', sticker_card: { sticker: { url_list: ['${baseUrl}/sticker.png'] } } }) },
            { serverId: 'm3', sender: '200', type: 8, createdAt: ${nowSec - 10}, content: JSON.stringify({ aweme_id: '99887766', aweme_info: { author: { unique_id: 'creator_tt' }, desc: 'Видео в чате', cover: { url_list: ['${baseUrl}/cover.png'] } } }) },
          ] }],
          ['0:1:100:300', { list: [
            { serverId: 'b1', sender: '300', type: 7, createdAt: ${nowSec - 50}, content: JSON.stringify({ text: 'Сообщение Боба' }) },
          ] }],
        ]),
        setActiveConversation(id) {
          this.activeConversationId = id;
        }
      };
      window.__octoMockBytedIM = {
        option: { userId: '100' },
        getConversationList: () => Array.from(state.conversationMap.values()),
        resolve(name) {
          if (name === 'storePlugin') return { store: { getState: () => state } };
          return null;
        },
      };
      document.querySelectorAll('[data-e2e="chat-list-item"]').forEach((item) => {
        item.addEventListener('click', () => {
          document.querySelectorAll('[data-e2e="chat-list-item"]').forEach((el) => el.setAttribute('aria-selected', 'false'));
          item.setAttribute('aria-selected', 'true');
          state.activeConversationId = item.getAttribute('data-conversation-id');
          window.__octoChatBridge?.emitNow(true);
        });
      });
      const input = document.querySelector('input[type="file"]');
      input.addEventListener('change', () => {
        const f = input.files && input.files[0];
        window.__events.attached = f ? { name: f.name, size: f.size, type: f.type } : null;
      });
      document.querySelector('.StyledSendButton').addEventListener('click', () => {
        const txt = (document.getElementById('composer').textContent || '').trim();
        if (!txt) return;
        window.__events.sentMessages.push(txt);
        const list = state.messageMap.get(state.activeConversationId || '0:1:100:200')?.list;
        if (list) {
          list.push({ serverId: 'sent-' + Date.now(), sender: '100', type: 7, createdAt: Math.floor(Date.now() / 1000), content: JSON.stringify({ text: txt }) });
        }
        document.getElementById('composer').textContent = '';
        window.__octoChatBridge?.emitNow(true);
      });
    </script>
  </body>
</html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_CUSTOM_CHAT: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_CHAT_URL: `${baseUrl}/messages`,
      },
    });

    await app.firstWindow();
    const shellPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/index.html'),
    );
    await waitForWindow(app, (candidate) => candidate.url() === 'about:blank');

    await shellPage.evaluate(() => window.octo.cmd('chat'));

    const customChatPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/chat.html'),
    );
    const webChatPage = await waitForWindow(app, (candidate) =>
      candidate.url().startsWith('http://127.0.0.1'),
    );

    // Проверяем z-order и реальный viewport: кастомный UI лежит строго поверх
    // живого приглушённого веб-движка с теми же координатами
    await expect
      .poll(async () => {
        const views = await viewLayout(app);
        const customView = views.find((v) => v.url.endsWith('/chat.html'));
        const webView = views.find((v) => v.url.startsWith('http://127.0.0.1'));
        return Boolean(
          customView?.visible &&
          webView?.visible &&
          customView.index > webView.index &&
          customView.bounds.width === 420 &&
          webView.bounds.width === 420 &&
          webView.audioMuted,
        );
      })
      .toBe(true);

    const webViewport = await webChatPage.evaluate(() => ({
      w: window.innerWidth,
      h: window.innerHeight,
    }));
    expect(webViewport.w).toBeGreaterThanOrEqual(960);
    expect(webViewport.h).toBeGreaterThan(0);

    // Список диалогов и бейдж огонька
    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(2);
    await expect(
      customChatPage.locator('.chat-conv-item').first().locator('.chat-streak-badge'),
    ).toContainText('9');

    // Фильтр «Огоньки» оставляет только диалог с огоньком
    await customChatPage.click('.chat-chip[data-filter="streaks"]');
    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(1);
    await customChatPage.click('.chat-chip[data-filter="all"]');
    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(2);

    // Выбор диалога подгружает текст, спасённый стикер и карточку видео
    await customChatPage.locator('.chat-conv-item').first().click();
    await expect(customChatPage.locator('#threadPeerName')).toHaveText('Алиса');
    await expect(customChatPage.locator('.chat-messages-stream')).toContainText('Привет из движка');
    await expect(customChatPage.locator('.chat-sticker-img')).toBeVisible();
    await expect(customChatPage.locator('.chat-video-card')).toContainText('@creator_tt');

    // Единый ящик (Стикеры / Эмодзи / Ответы): вставка эмодзи в поле ввода и отправка стикера
    await customChatPage.click('#btnToggleStickers');
    await expect(customChatPage.locator('#chatTrayDrawer')).toBeVisible();
    await customChatPage.click('.chat-tray-tab[data-tray-tab="emojis"]');
    await customChatPage.locator('.chat-emoji-btn').first().click();
    await expect(customChatPage.locator('#chatInput')).not.toHaveValue('');
    await customChatPage.fill('#chatInput', 'Тест из кастомного чата');
    await customChatPage.click('#btnSendMsg');
    await expect
      .poll(() => webChatPage.evaluate(() => window.__events.sentMessages.slice()))
      .toContain('Тест из кастомного чата');

    await customChatPage.click('.chat-tray-tab[data-tray-tab="stickers"]');
    await expect(customChatPage.locator('.chat-sticker-tile')).toHaveCount(1);
    await customChatPage.locator('.chat-sticker-tile').first().click();
    await expect
      .poll(() => webChatPage.evaluate(() => Boolean(window.__events.attached)))
      .toBe(true);

    // Устаревшие переключатели веб-чата (#rowChatCustomUi и #btnThreadWeb) удалены,
    // а закрытие через #btnChat аккуратно скрывает кастомный вид.
    await shellPage.click('#btnPanel');
    await expect(shellPage.locator('#panel')).toBeVisible();
    await expect(shellPage.locator('#rowChatCustomUi')).toHaveCount(0);
    await shellPage.click('#btnPanelClose');
    await expect(customChatPage.locator('#btnThreadWeb')).toHaveCount(0);

    await shellPage.click('#btnChat');
    await expect(shellPage.locator('#btnChat')).toHaveAttribute('aria-pressed', 'false');
    await expect
      .poll(async () => {
        const views = await viewLayout(app);
        const customView = views.find((v) => v.url.endsWith('/chat.html'));
        return !customView || !customView.visible;
      })
      .toBe(true);
  } finally {
    if (app) await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('кастомный чат E2E: вложенный iframe Business Suite с storeProxy и плоской messageMap', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-customchat-bs-'));
  const nowSec = Math.floor(Date.now() / 1000);

  let baseUrl = '';
  let iframeLoads = 0;
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
  const server = http.createServer((req, res) => {
    if (req.url === '/avatar.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(tinyPng);
      return;
    }
    if (req.url === '/avatar-octet.bin') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(tinyPng);
      return;
    }
    if (req.url.startsWith('/messages?allow_label=1')) iframeLoads += 1;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (req.url.startsWith('/business-suite/messages')) {
      res.end(`<!doctype html>
<html>
  <body style="margin:0;background:#111;color:#fff">
    <div id="bs-shell">Business Suite Wrapper</div>
    <iframe src="${baseUrl}/messages?allow_label=1" style="width:100%;height:100vh;border:0"></iframe>
  </body>
</html>`);
      return;
    }

    res.end(`<!doctype html>
<html>
  <body style="margin:0;background:#111;color:#fff">
    <div id="root">
      <div data-e2e="dm-new-conversation-list" id="convList">
        <div class="DivSessionItem" id="domRow500" style="display:flex;align-items:center;height:56px">
          <div class="DivAvatarWrapper"><img src="${baseUrl}/avatar.png" width="36" height="36" /></div>
          <div>
            <div data-e2e="dm-new-conversation-nickname">Вика из DOM</div>
            <div class="DivInfoExtractAndTime"><span class="SpanInfoExtract">Поделился(-ась) видео</span><span class="SpanInfoTime">18:16</span></div>
          </div>
        </div>
        <div class="DivSessionItem" id="domRow502" style="display:flex;align-items:center;height:56px">
          <div class="DivAvatarWrapper"></div>
          <div>
            <div data-e2e="dm-new-conversation-nickname">Алина FiberKey</div>
            <div class="DivInfoExtractAndTime"><span class="SpanInfoExtract">Привет по ключу</span><span class="SpanInfoTime">2026/12/7</span></div>
          </div>
        </div>
      </div>
      <div data-e2e="dm-new-message-list" id="msgList"></div>
      <div role="textbox" contenteditable="true" id="composer" aria-label="Send a message..." style="min-height:24px;width:280px"></div>
      <button class="StyledSendButton" type="button">Send</button>
    </div>
    <script>
      window.__iframeSent = [];
      const row500 = document.getElementById('domRow500');
      row500['__reactFiber$test'] = {
        memoizedProps: { conversationId: '0:1:100:500' },
        memoizedState: null,
        return: null,
      };
      row500.addEventListener('click', () => {
        storeState.setActiveConversation('0:1:100:500');
      });
      const row502 = document.getElementById('domRow502');
      row502['__reactFiber$test'] = {
        key: '0:1:100:502',
        memoizedProps: {},
        memoizedState: null,
        return: null,
      };
      row502.addEventListener('click', () => {
        storeState.setActiveConversation('0:1:100:502');
      });
      const rootEl = document.getElementById('root');
      rootEl['__reactFiber$root'] = {
        memoizedProps: {},
        memoizedState: null,
        return: null,
        child: {
          memoizedProps: {},
          memoizedState: {
            memoizedState: {
              a: {
                '502': {
                  secUid: 'MS4wLjAB_alina',
                  nickname: 'Алина Контекст',
                  uniqueId: 'alina_ctx',
                  avatarThumb: { url_list: ['${baseUrl}/avatar-octet.bin'] },
                },
              },
            },
            next: null,
          },
          type: {
            _context: {
              _currentValue: {
                profileMap: {
                  '501': {
                    uid: '501',
                    nickname: 'Катя Контекст',
                    uniqueId: 'katya_ctx',
                    avatarThumb: '${baseUrl}/avatar.png',
                  },
                },
              },
            },
          },
          return: null,
        },
      };
      const storeState = {
        activeConversationId: '',
        conversationMap: new Map([
          ['0:1:100:500', {
            instance: {
              id: '0:1:100:500',
              unreadCount: 1,
              coreInfo: { lastMsgTime: ${nowSec} },
              lastMessage: { text: 'Привет [loveface]' },
            },
          }],
          ['0:1:100:501', {
            instance: {
              id: '0:1:100:501',
              unreadCount: 0,
              coreInfo: { name: '501', lastMsgTime: ${nowSec - 10} },
              lastMessage: {
                type: 1805,
                content: JSON.stringify({ text: "This message type isn't supported" }),
              },
            },
          }],
          ['0:1:100:502', {
            instance: {
              id: '0:1:100:502',
              unreadCount: 0,
              coreInfo: { name: '502', lastMsgTime: ${nowSec - 20} },
              lastMessage: { text: 'Привет по ключу' },
            },
          }],
        ]),
        userMap: new Map([
          ['500', { uid: '500', nickname: 'Вика', uniqueId: 'vika_tt' }],
        ]),
        messageMap: new Map([
          ['m10', {
            instance: {
              serverId: 'm10',
              conversationId: '0:1:100:500',
              sender: '500',
              type: 7,
              createdAt: ${nowSec - 20},
              content: JSON.stringify({ text: 'Привет из iframe [loveface]' }),
            },
          }],
          ['m11', {
            instance: {
              serverId: 'm11',
              conversationId: '0:1:100:500',
              sender: '100',
              type: 7,
              createdAt: ${nowSec - 10},
              content: JSON.stringify({ text: '😍' }),
              referenceInfo: {
                hint: JSON.stringify({
                  content: JSON.stringify({
                    aweType: 1800,
                    uid: '7049704376080647169',
                    itemId: '7716133268390808838',
                    cover_url: JSON.stringify({ uri: 'tos-alisg-p-0037/abc' }),
                  }),
                }),
              },
            },
          }],
        ]),
        setActiveConversation(id) {
          this.activeConversationId = id;
        },
      };
      window.__octoMockBytedIM = {
        option: { userId: '100' },
        resolve(name) {
          if (name === 'storeProxy') return { store: { getState: () => storeState } };
          return null;
        },
      };
      document.querySelector('.StyledSendButton').addEventListener('click', () => {
        const txt = (document.getElementById('composer').textContent || '').trim();
        if (!txt) return;
        window.__iframeSent.push(txt);
        storeState.messageMap.set('m-' + Date.now(), {
          instance: {
            serverId: 'm-' + Date.now(),
            conversationId: storeState.activeConversationId || '0:1:100:500',
            sender: '100',
            type: 7,
            createdAt: Math.floor(Date.now() / 1000),
            content: JSON.stringify({ text: txt }),
          },
        });
        document.getElementById('composer').textContent = '';
      });
    </script>
  </body>
</html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_CUSTOM_CHAT: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_CHAT_URL: `${baseUrl}/business-suite/messages`,
      },
    });

    await app.firstWindow();
    const shellPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/index.html'),
    );
    await waitForWindow(app, (candidate) => candidate.url() === 'about:blank');

    await shellPage.evaluate(() => window.octo.cmd('chat'));

    const customChatPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/chat.html'),
    );
    const webChatPage = await waitForWindow(app, (candidate) =>
      candidate.url().startsWith(`${baseUrl}/business-suite/messages`),
    );

    // Диалоги подтягиваются из DOM-строки + React fiber контекста вложенного iframe, без склейки времени и сниппета
    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(3, { timeout: 10000 });
    await expect(customChatPage.locator('.chat-conv-name').nth(0)).toHaveText('Вика из DOM');
    await expect(customChatPage.locator('.chat-conv-snippet').nth(0)).toHaveText(
      'Поделился(-ась) видео',
    );
    await expect(customChatPage.locator('.chat-conv-time').nth(0)).toHaveText('18:16');
    await expect(customChatPage.locator('.chat-conv-item .chat-avatar img').nth(0)).toBeVisible();
    await expect(customChatPage.locator('.chat-conv-name').nth(1)).toHaveText('Алина FiberKey');
    await expect(customChatPage.locator('.chat-conv-time').nth(1)).toHaveText('2026/12/7');
    await expect(customChatPage.locator('.chat-conv-item .chat-avatar img').nth(1)).toBeVisible();
    await expect(customChatPage.locator('.chat-conv-name').nth(2)).toHaveText('Катя Контекст');
    await expect(customChatPage.locator('.chat-conv-snippet').nth(2)).toHaveText('Стикер');

    // Выбор строки по fiber.key открывает нужный диалог
    await customChatPage.locator('.chat-conv-item').nth(1).click();
    await expect(customChatPage.locator('#threadPeerName')).toHaveText('Алина FiberKey');
    await customChatPage.click('#btnBackToList');

    // Выбор диалога открывает сообщения из плоской messageMap в iframe и форматирует цитату ответа на видео без сырого JSON
    await customChatPage.locator('.chat-conv-item').first().click();
    await expect(customChatPage.locator('#threadPeerName')).toHaveText('Вика из DOM');
    await expect(customChatPage.locator('.chat-messages-stream')).toContainText(
      'Привет из iframe 😍',
    );
    await expect(customChatPage.locator('.chat-reply-quote').first()).toHaveText('Видео');
    await expect(customChatPage.locator('.chat-messages-stream')).not.toContainText('{"content"');

    // Отправка текста попадает прямо в композер внутри iframe
    await customChatPage.fill('#chatInput', 'Ответ в iframe');
    await customChatPage.click('#btnSendMsg');
    await expect
      .poll(async () => {
        const inner = webChatPage.frames().find((f) => f.url().includes('/messages?allow_label=1'));
        if (!inner) return [];
        return inner.evaluate(() => window.__iframeSent.slice());
      })
      .toContain('Ответ в iframe');

    // Закрытие и повторное открытие чата переиспользует прогретые view без перезагрузки iframe
    const loadsBeforeReopen = iframeLoads;
    await shellPage.evaluate(() => window.octo.cmd('chat'));
    await expect
      .poll(() =>
        shellPage.evaluate(() => document.getElementById('btnChat')?.getAttribute('aria-pressed')),
      )
      .toBe('false');
    await shellPage.evaluate(() => window.octo.cmd('chat'));
    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(3, { timeout: 5000 });
    expect(iframeLoads).toBe(loadsBeforeReopen);
  } finally {
    if (app) await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('кастомный чат E2E: автовосстановление пустого iframe Business Suite (в панели и в основном окне)', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-customchat-bs-recover-'));
  const nowSec = Math.floor(Date.now() / 1000);

  let baseUrl = '';
  let iframeHits = 0;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (req.url.startsWith('/business-suite/messages')) {
      res.end(`<!doctype html>
<html>
  <body style="margin:0;background:#111;color:#fff">
    <div id="bs-shell">Business Suite Wrapper</div>
    <iframe src="${baseUrl}/messages?allow_label=1" style="width:100%;height:100vh;border:0"></iframe>
  </body>
</html>`);
      return;
    }

    if (req.url.startsWith('/messages')) {
      iframeHits += 1;
      if (iframeHits === 1) {
        // Имитация мёртвого 2ms iframe Business Suite: пустой белый body без скриптов и DOM чата
        res.end('<!doctype html><html><body></body></html>');
        return;
      }

      res.end(`<!doctype html>
<html>
  <body style="margin:0;background:#111;color:#fff">
    <div data-e2e="dm-new-conversation-list">
      <div data-e2e="chat-list-item" data-conversation-id="0:1:100:600">
        <span data-e2e="chat-nickname">Катя</span>
        <span data-e2e="chat-preview">Привет после перезагрузки</span>
      </div>
    </div>
    <div data-e2e="dm-new-message-list" id="msgList"></div>
    <script>
      const storeState = {
        activeConversationId: '',
        conversationMap: new Map([
          ['0:1:100:600', {
            instance: {
              id: '0:1:100:600',
              unreadCount: 0,
              coreInfo: { name: 'Катя', lastMsgTime: ${nowSec} },
              lastMessage: { text: 'Привет после перезагрузки' },
            },
          }],
        ]),
        messageMap: new Map(),
      };
      window.__octoMockBytedIM = {
        option: { userId: '100' },
        resolve(name) {
          if (name === 'storeProxy') return { store: { getState: () => storeState } };
          return null;
        },
      };
    </script>
  </body>
</html>`);
      return;
    }

    res.end('<!doctype html><html><body></body></html>');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_CUSTOM_CHAT: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_CHAT_URL: `${baseUrl}/business-suite/messages`,
      },
    });

    await app.firstWindow();
    const shellPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/index.html'),
    );
    const mainViewPage = await waitForWindow(app, (candidate) => candidate.url() === 'about:blank');

    // 1. В боковой панели (кастомный UI) пустой iframe автоматически перезагружается
    await shellPage.evaluate(() => window.octo.cmd('chat'));
    const customChatPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/chat.html'),
    );

    await expect.poll(() => iframeHits, { timeout: 10000 }).toBeGreaterThanOrEqual(2);
    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(1, { timeout: 10000 });
    await expect(customChatPage.locator('.chat-conv-name').first()).toHaveText('Катя');

    // 2. Полноэкранный Octo-чат (sideNav 'messages'): открывается на всю область без ухода основной ленты с about:blank
    await shellPage.evaluate(() => window.octo.cmd('chat'));
    await shellPage.evaluate(() => window.octo.cmd('sideNav', 'messages'));
    await expect
      .poll(async () => {
        const views = await viewLayout(app);
        const customView = views.find((v) => v.url.endsWith('/chat.html'));
        return Boolean(customView && customView.visible && customView.bounds.width > 600);
      })
      .toBe(true);
    expect(mainViewPage.url()).toBe('about:blank');
    await expect(customChatPage.locator('.chat-conv-name').first()).toHaveText('Катя');
  } finally {
    if (app) await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('custom-chat: диалоги внутри DivSideNavContainer открываются, профили и огонёк шапки не пропадают', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-chat-sidenav-'));
  let baseUrl = '';
  const server = http.createServer((req, res) => {
    if (req.url === '/avatar.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(PNG);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><body style="margin:0;background:#111;color:#fff">
      <div class="DivSideNavContainer">
        <div data-e2e="dm-new-conversation-list">
          <div id="row0" data-e2e="chat-list-item" style="height:64px;width:280px;cursor:pointer">
            <img src="${baseUrl}/avatar.png" />
            <div data-e2e="chat-nickname">Дима</div>
            <div class="Snippet">Привет</div>
          </div>
        </div>
      </div>
      <div id="thread"></div>
      <script>
        const row = document.getElementById('row0');
        const storeState = {
          userId: '100',
          activeConversationId: '',
          conversationMap: new Map([
            ['0:1:100:200', { id: '0:1:100:200', coreInfo: { lastMsgTime: 1700000100 }, lastMessage: { type: 7, content: '{"text":"Привет"}' } }]
          ]),
          userCache: {
            '200': { userInfo: { user: { id: '200', nickname: 'Дима', uniqueId: 'dima_ok', avatarThumb: '${baseUrl}/avatar.png' } } }
          },
          messageMap: new Map([
            ['0:1:100:200', [{ serverId: 'm1', sender: '200', type: 7, content: '{"text":"Привет"}', createdAt: 1700000100 }]]
          ]),
        };
        window.__octoMockBytedIM = {
          option: { userId: '100' },
          event: { subscribe() {} },
          resolve(name) {
            if (name === 'storeProxy') return { getState: () => storeState };
            return null;
          },
        };
        row.addEventListener('click', () => {
          storeState.activeConversationId = '0:1:100:200';
          row.setAttribute('aria-selected', 'true');
          document.getElementById('thread').innerHTML =
            '<div data-e2e="dm-new-conversation-header"><span data-e2e="dm-new-chat-nickname">Дима</span><a href="/@dima_ok">@dima_ok</a></div>';
        });
      </script>
    </body></html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(
    path.join(userData, 'streaks.json'),
    JSON.stringify({
      version: 1,
      items: [
        {
          conversationId: '0:1:100:200',
          peerUid: '200',
          counter: 12,
          level: 10,
          active: true,
          cmdType: 3,
          tzOffset: 0,
          users: [{ uid: '200', timestamp: Math.floor(Date.now() / 1000) - 60 }],
          updatedAt: Date.now(),
        },
      ],
    }),
  );

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_CUSTOM_CHAT: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_CHAT_URL: `${baseUrl}/messages`,
      },
    });

    await app.firstWindow();
    const shellPage = await waitForWindow(
      app,
      (c) => c.url().startsWith('file://') && c.url().endsWith('/index.html'),
    );
    await shellPage.evaluate(() => window.octo.cmd('chat'));
    const customChatPage = await waitForWindow(
      app,
      (c) => c.url().startsWith('file://') && c.url().endsWith('/chat.html'),
    );

    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(1, { timeout: 10000 });
    await expect(customChatPage.locator('.chat-conv-name').first()).toHaveText('Дима');

    // Клик по диалогу внутри DivSideNavContainer открывает переписку, подгружает handle и держит огонёк в шапке.
    await customChatPage.locator('.chat-conv-item').first().click();
    await expect(customChatPage.locator('#threadPeerName')).toHaveText('Дима', { timeout: 8000 });
    await expect(customChatPage.locator('#threadPeerHandle')).toHaveText('@dima_ok');
    await expect(customChatPage.locator('#threadStreakPill')).toBeVisible();

    // После следующего опроса снапшота (1.5с) огонёк шапки не исчезает.
    await customChatPage.waitForTimeout(1900);
    await expect(customChatPage.locator('#threadStreakPill')).toBeVisible();
  } finally {
    if (app) await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('custom-chat: отправка текста в Draft.js-композер TikTok не ломает DOM и доставляет сообщения подряд', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-chat-draftjs-'));
  const nowSec = Math.floor(Date.now() / 1000);
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html>
  <body style="margin:0;background:#111;color:#fff">
    <div data-e2e="dm-new-conversation-list">
      <div id="row0" data-e2e="chat-list-item" data-conversation-id="0:1:100:200" aria-selected="true">
        <span data-e2e="chat-nickname">Алиса</span>
        <span data-e2e="chat-preview">Привет</span>
      </div>
    </div>
    <button type="button" data-e2e="video-send-share" id="unrelatedSend">Share</button>
    <div data-e2e="dm-new-message-list" id="msgList"></div>
    <div data-e2e="message-input-area" id="inputArea" style="display:flex;align-items:center;gap:8px">
      <div class="DraftEditor-root">
        <div class="DraftEditor-editorContainer">
          <div
            id="draftComposer"
            class="notranslate public-DraftEditor-content"
            contenteditable="true"
            role="textbox"
            aria-label="Send a message..."
            spellcheck="false"
            style="min-height:24px;width:280px"
          ></div>
        </div>
      </div>
      <div id="sendSlot"></div>
    </div>
    <script>
      window.__draftDiag = {
        sent: [],
        errors: [],
        events: [],
        unrelatedClicks: 0,
        domDestroyed: false,
      };
      document.getElementById('unrelatedSend').addEventListener('click', () => {
        window.__draftDiag.unrelatedClicks += 1;
      });
      const composer = document.getElementById('draftComposer');
      const sendSlot = document.getElementById('sendSlot');
      let draftText = 'старый черновик';
      let strictTrustedOnly = false;
      let msgSeq = 1;
      window.__setStrictTrusted = (v) => {
        strictTrustedOnly = Boolean(v);
        renderDraft();
      };
      window.__removeComposer = () => {
        document.getElementById('inputArea')?.remove();
      };

      const storeState = {
        userId: '100',
        activeConversationId: '0:1:100:200',
        conversationMap: new Map([
          ['0:1:100:200', {
            id: '0:1:100:200',
            coreInfo: { name: 'Алиса', lastMsgTime: ${nowSec} },
            lastMessage: { type: 7, content: JSON.stringify({ text: 'Привет' }) },
          }],
        ]),
        messageMap: new Map([
          ['0:1:100:200', {
            list: [
              { serverId: 'm0', sender: '200', type: 7, createdAt: ${nowSec - 10}, content: JSON.stringify({ text: 'Привет' }) },
            ],
          }],
        ]),
      };
      window.__octoMockBytedIM = {
        option: { userId: '100' },
        resolve(name) {
          if (name === 'storeProxy') return { store: { getState: () => storeState } };
          return null;
        },
      };

      const nullthrows = (val) => {
        if (val === null || val === undefined) {
          window.__draftDiag.errors.push('Got unexpected null or undefined');
          throw new Error('Got unexpected null or undefined');
        }
        return val;
      };

      const findAncestorOffsetKey = (node) => {
        let cur = node;
        while (cur && cur !== composer) {
          if (cur.nodeType === 1 && cur.getAttribute('data-offset-key')) {
            return cur.getAttribute('data-offset-key');
          }
          cur = cur.parentNode;
        }
        return null;
      };

      const assertDraftSelection = (eventName) => {
        const contents = composer.querySelector('[data-contents="true"]');
        if (!contents) {
          window.__draftDiag.domDestroyed = true;
          nullthrows(null);
        }
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return null;
        const anchor = sel.anchorNode;
        if (!anchor || (anchor !== composer && !composer.contains(anchor))) return null;
        if (anchor === composer) {
          const leaf = contents.querySelector('span[data-offset-key]');
          return nullthrows(leaf ? leaf.getAttribute('data-offset-key') : null);
        }
        return nullthrows(findAncestorOffsetKey(anchor));
      };

      const commitSend = (via) => {
        if (!draftText.trim()) return;
        const text = draftText.trim();
        window.__draftDiag.sent.push({ text, via });
        storeState.messageMap.get('0:1:100:200').list.push({
          serverId: 'sent-' + (++msgSeq),
          sender: '100',
          type: 7,
          createdAt: Math.floor(Date.now() / 1000),
          content: JSON.stringify({ text }),
        });
        draftText = '';
        renderDraft();
        window.__octoChatBridge?.emitNow(true);
      };

      const renderDraft = () => {
        composer.innerHTML =
          '<div data-contents="true">' +
            '<div data-block="true" data-editor="ttdm1" data-offset-key="blk0-0-0">' +
              '<div data-offset-key="blk0-0-0" class="public-DraftStyleDefault-block public-DraftStyleDefault-ltr">' +
                '<span data-offset-key="blk0-0-0">' +
                  (draftText
                    ? '<span data-text="true"></span>'
                    : '<br data-text="true">') +
                '</span>' +
              '</div>' +
            '</div>' +
          '</div>';
        if (draftText) {
          composer.querySelector('[data-text="true"]').textContent = draftText;
        }
        sendSlot.innerHTML = '';
        if (draftText.trim() && !strictTrustedOnly) {
          // Имитация SVG-иконки отправки TikTok (у SVGElement нет .click())
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('data-e2e', 'message-send-button');
          svg.setAttribute('width', '20');
          svg.setAttribute('height', '20');
          svg.style.display = 'block';
          svg.addEventListener('click', () => commitSend('svg-button'));
          sendSlot.appendChild(svg);
        }
      };

      const applyReplaceSelection = (incoming) => {
        const sel = window.getSelection();
        const selectedStr = sel && sel.rangeCount ? sel.toString() : '';
        if (selectedStr && selectedStr === draftText) {
          draftText = incoming;
        } else {
          draftText = draftText + incoming;
        }
        // Имитация асинхронного React-коммита (1 кадр)
        Promise.resolve().then(renderDraft);
      };

      document.addEventListener('selectionchange', () => {
        if (document.activeElement === composer) {
          window.__draftDiag.events.push('selectionchange');
          assertDraftSelection('selectionchange');
        }
      });
      composer.addEventListener('beforeinput', (e) => {
        window.__draftDiag.events.push('beforeinput:' + (e.inputType || '') + ':' + Boolean(e.isTrusted));
        assertDraftSelection('beforeinput');
        if (strictTrustedOnly && !e.isTrusted) return;
        if (e.inputType === 'insertText' && typeof e.data === 'string' && e.data) {
          e.preventDefault();
          applyReplaceSelection(e.data);
        }
      });
      composer.addEventListener('paste', (e) => {
        window.__draftDiag.events.push('paste:' + Boolean(e.isTrusted));
        assertDraftSelection('paste');
        if (strictTrustedOnly && !e.isTrusted) return;
        const pasted = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
        if (pasted) {
          e.preventDefault();
          applyReplaceSelection(pasted);
        }
      });
      composer.addEventListener('input', (e) => {
        window.__draftDiag.events.push('input:' + (e.inputType || ''));
        assertDraftSelection('input');
      });
      composer.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          window.__draftDiag.events.push('keydown:Enter:' + Boolean(e.isTrusted));
          assertDraftSelection('keydown');
          if (strictTrustedOnly && !e.isTrusted) return;
          if (draftText.trim()) {
            e.preventDefault();
            commitSend('enter');
          }
        }
      });

      renderDraft();
    </script>
  </body>
</html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_CUSTOM_CHAT: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_CHAT_URL: `${baseUrl}/messages`,
      },
    });

    await app.firstWindow();
    const shellPage = await waitForWindow(
      app,
      (c) => c.url().startsWith('file://') && c.url().endsWith('/index.html'),
    );
    await shellPage.evaluate(() => window.octo.cmd('chat'));
    const customChatPage = await waitForWindow(
      app,
      (c) => c.url().startsWith('file://') && c.url().endsWith('/chat.html'),
    );
    const webChatPage = await waitForWindow(app, (c) => c.url().startsWith('http://127.0.0.1'));

    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(1, { timeout: 8000 });
    await customChatPage.locator('.chat-conv-item').first().click();
    await expect(customChatPage.locator('#threadPeerName')).toHaveText('Алиса', { timeout: 8000 });

    // Отправка первого сообщения (заменяет «старый черновик»)
    await customChatPage.fill('#chatInput', 'Привет :)');
    await customChatPage.click('#btnSendMsg');

    await expect
      .poll(
        () =>
          webChatPage.evaluate(() => ({
            sent: window.__draftDiag.sent.map((x) => x.text),
            errors: window.__draftDiag.errors,
            events: window.__draftDiag.events,
            domDestroyed: window.__draftDiag.domDestroyed,
            unrelatedClicks: window.__draftDiag.unrelatedClicks,
          })),
        { timeout: 3000 },
      )
      .toMatchObject({ sent: ['Привет :)'], errors: [], domDestroyed: false, unrelatedClicks: 0 });

    // Отправка второго сообщения подряд (композер остался целым)
    await customChatPage.fill('#chatInput', 'аа');
    await customChatPage.press('#chatInput', 'Enter');

    await expect
      .poll(() => webChatPage.evaluate(() => window.__draftDiag.sent.map((x) => x.text)), {
        timeout: 4000,
      })
      .toEqual(['Привет :)', 'аа']);

    // Отправка третьего сообщения в строгом isTrusted-режиме (без кнопки Send, только доверенный ввод + Enter)
    await webChatPage.evaluate(() => window.__setStrictTrusted(true));
    await customChatPage.fill('#chatInput', 'Доверенный ввод');
    await customChatPage.click('#btnSendMsg');

    await expect
      .poll(
        () =>
          webChatPage.evaluate(() => ({
            sent: window.__draftDiag.sent.map((x) => x.text),
            errors: window.__draftDiag.errors,
            text: document.getElementById('draftComposer')?.textContent || '',
            events: window.__draftDiag.events.slice(-20),
          })),
        { timeout: 5000 },
      )
      .toMatchObject({
        sent: ['Привет :)', 'аа', 'Доверенный ввод'],
        errors: [],
        text: '',
      });

    const diag = await webChatPage.evaluate(() => window.__draftDiag);
    expect(diag.errors).toEqual([]);
    expect(diag.domDestroyed).toBe(false);
    expect(diag.unrelatedClicks).toBe(0);
    await expect(customChatPage.locator('.chat-messages-stream')).toContainText('Привет :)');
    await expect(customChatPage.locator('.chat-messages-stream')).toContainText('аа');
    await expect(customChatPage.locator('.chat-messages-stream')).toContainText('Доверенный ввод');

    // Если композер недоступен — оптимистичный пузырь снимается, текст возвращается в поле ввода
    await webChatPage.evaluate(() => window.__removeComposer());
    await customChatPage.fill('#chatInput', 'Неотправленный текст');
    await customChatPage.click('#btnSendMsg');
    await expect(customChatPage.locator('#chatInput')).toHaveValue('Неотправленный текст', {
      timeout: 4000,
    });
    await expect(customChatPage.locator('.chat-messages-stream')).not.toContainText(
      'Неотправленный текст',
    );
  } finally {
    if (app) await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('chat-bridge: склейка runtime-частей проходит парсинг и строгий lint', () => {
  const acorn = require('acorn');
  const { Linter } = require('eslint');
  const eslintConfig = require('../eslint.config');

  const runtimeDir = path.join(__dirname, '..', 'src', 'main', 'chat-bridge', 'runtime');
  const parts = [
    '01-dom-profiles.js',
    '02-im-discovery.js',
    '03-snapshot.js',
    '04-composer.js',
  ].map((file) => fs.readFileSync(path.join(runtimeDir, file), 'utf8'));

  const assembled = `(() => {
  const TOKEN = 't';
  const ALLOW_LOCAL = false;
  const DIRTY_PREFIX = 'p';
  if (window.__octoChatBridge && window.__octoChatBridge.__token === TOKEN) {
    return true;
  }
  const core = ((flag) => ({ flag }))(ALLOW_LOCAL);
  const collectConversations = () => [];
  const indexChatModels = () => ({});
${parts.join('\n')}
})();\n`;

  expect(() => acorn.parse(assembled, { ecmaVersion: 2023 })).not.toThrow();

  const runtimeCfg = eslintConfig.find(
    (entry) =>
      Array.isArray(entry.files) && entry.files.includes('src/main/chat-bridge/runtime/*.js'),
  );
  const strictRules = eslintConfig.find((entry) => entry.rules && entry.rules['no-undef'])?.rules;
  const linter = new Linter({ configType: 'flat' });
  const messages = linter.verify(assembled, [
    {
      languageOptions: {
        ecmaVersion: 2023,
        sourceType: 'script',
        globals: runtimeCfg.languageOptions.globals,
      },
      rules: strictRules,
    },
  ]);
  expect(messages).toEqual([]);
});

test('кастомный чат E2E: дисковый кэш показывает диалоги сразу, ставит клик в очередь и скрывает sync-bar', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-customchat-cache-'));
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  fs.writeFileSync(
    path.join(userData, 'chat-cache-default.json'),
    JSON.stringify({
      version: 1,
      savedAt: nowMs,
      selfUid: '100',
      unreadTotal: 1,
      conversations: [
        {
          id: '0:1:100:200',
          conversationId: '0:1:100:200',
          peerUid: '200',
          title: 'Алиса Кэш',
          handle: 'alice_cache',
          avatarUrl: '',
          lastText: 'Последнее из кэша',
          lastTime: nowMs - 60_000,
          timeLabel: '12:00',
          unreadCount: 1,
          isPinned: false,
          isMuted: false,
          isActive: false,
          domIndex: -1,
        },
        {
          id: '0:1:100:300',
          conversationId: '0:1:100:300',
          peerUid: '300',
          title: 'Боб Кэш',
          handle: 'bob_cache',
          avatarUrl: '',
          lastText: 'Привет',
          lastTime: nowMs - 120_000,
          timeLabel: '11:50',
          unreadCount: 0,
          isPinned: false,
          isMuted: false,
          isActive: false,
          domIndex: -1,
        },
      ],
    }),
    'utf8',
  );

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Delayed IM</title></head>
  <body>
    <div id="mount"></div>
    <script>
      window.__mountLiveIm = () => {
        document.getElementById('mount').innerHTML =
          '<div data-e2e="chat-list-item" data-conversation-id="0:1:100:200">Алиса</div>' +
          '<div data-e2e="chat-list-item" data-conversation-id="0:1:100:300">Боб</div>';
        const state = {
          activeConversationId: '',
          conversationMap: new Map([
            ['0:1:100:200', { id: '0:1:100:200', toUserId: '200', unreadCount: 0, lastMessage: { type: 7, createdAt: ${nowSec}, content: JSON.stringify({ text: 'Живое сообщение после кэша' }) } }],
            ['0:1:100:300', { id: '0:1:100:300', toUserId: '300', unreadCount: 0, lastMessage: { type: 7, createdAt: ${nowSec - 10}, content: JSON.stringify({ text: 'Привет' }) } }],
          ]),
          messageMap: new Map([
            ['0:1:100:200', { list: [{ serverId: 'live-1', sender: '200', type: 7, createdAt: ${nowSec}, content: JSON.stringify({ text: 'Живое сообщение после кэша' }) }] }],
          ]),
          userMap: new Map([
            ['200', { id: '200', nickname: 'Алиса', uniqueId: 'alice_live' }],
            ['300', { id: '300', nickname: 'Боб', uniqueId: 'bob_live' }],
          ]),
        };
        window.__octoMockBytedIM = {
          option: { userId: '100' },
          getConversationList: () => Array.from(state.conversationMap.values()),
          resolve(name) {
            if (name === 'storePlugin') return { store: { getState: () => state } };
            return null;
          },
        };
        document.querySelectorAll('[data-e2e="chat-list-item"]').forEach((item) => {
          item.addEventListener('click', () => {
            document.querySelectorAll('[data-e2e="chat-list-item"]').forEach((el) => el.setAttribute('aria-selected', 'false'));
            item.setAttribute('aria-selected', 'true');
            state.activeConversationId = item.getAttribute('data-conversation-id');
            window.__octoChatBridge?.emitNow(true);
          });
        });
        window.__octoChatBridge?.emitNow(true);
      };
    </script>
  </body>
</html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_CHAT_DISK_CACHE: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_CHAT_URL: `${baseUrl}/messages`,
      },
    });

    await app.firstWindow();
    const shellPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/index.html'),
    );
    await waitForWindow(app, (candidate) => candidate.url() === 'about:blank');

    await shellPage.evaluate(() => window.octo.cmd('chat'));

    const customChatPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/chat.html'),
    );
    const webChatPage = await waitForWindow(app, (candidate) =>
      candidate.url().startsWith('http://127.0.0.1'),
    );

    // Кэшированные диалоги и индикатор синхронизации видны сразу, пока BytedIM ещё не готов
    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(2);
    await expect(customChatPage.locator('.chat-conv-item').first()).toContainText('Алиса Кэш');
    await expect(customChatPage.locator('#chatSyncBar')).toBeVisible();

    // Клик по кэшированному диалогу сразу показывает имя в шапке и ставит выбор в очередь
    await customChatPage.locator('.chat-conv-item').first().click();
    await expect(customChatPage.locator('#threadPeerName')).toHaveText('Алиса Кэш');

    // Как только BytedIM подключается, отложенный выбор срабатывает сам, а sync-bar исчезает
    await webChatPage.evaluate(() => window.__mountLiveIm());
    await expect(customChatPage.locator('.chat-messages-stream')).toContainText(
      'Живое сообщение после кэша',
      { timeout: 6000 },
    );
    await expect(customChatPage.locator('#chatSyncBar')).toBeHidden();
  } finally {
    if (app) await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('кастомный чат E2E: фоновый прогрев и повторное открытие /business-suite/messages без перезагрузки', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-customchat-prewarm-'));
  const nowSec = Math.floor(Date.now() / 1000);
  let messagesHits = 0;
  let bsHits = 0;

  const server = http.createServer((req, res) => {
    const reqPath = String(req.url || '').split('?')[0];
    if (reqPath === '/home') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>Feed Ready</body></html>');
      return;
    }
    if (reqPath === '/messages') {
      messagesHits += 1;
      res.writeHead(302, { location: '/business-suite/messages' });
      res.end();
      return;
    }
    if (reqPath === '/business-suite/messages') {
      bsHits += 1;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html>
  <head><meta charset="utf-8"><title>BS Messages</title></head>
  <body>
    <div data-e2e="chat-list-item" data-conversation-id="0:1:100:777">Прогретый чат</div>
    <script>
      const state = {
        activeConversationId: '0:1:100:777',
        conversationMap: new Map([
          ['0:1:100:777', { id: '0:1:100:777', toUserId: '777', unreadCount: 0, lastMessage: { type: 7, createdAt: ${nowSec}, content: JSON.stringify({ text: 'Уже прогрето' }) } }],
        ]),
        messageMap: new Map([
          ['0:1:100:777', { list: [{ serverId: 'pw-1', sender: '777', type: 7, createdAt: ${nowSec}, content: JSON.stringify({ text: 'Уже прогрето' }) }] }],
        ]),
        userMap: new Map([
          ['777', { id: '777', nickname: 'Прогретый чат', uniqueId: 'warm_user' }],
        ]),
      };
      window.__octoMockBytedIM = {
        option: { userId: '100' },
        getConversationList: () => Array.from(state.conversationMap.values()),
        resolve(name) {
          if (name === 'storePlugin') return { store: { getState: () => state } };
          return null;
        },
      };
    </script>
  </body>
</html>`);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_CHAT_PREWARM: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_CHAT_URL: `${baseUrl}/messages`,
      },
    });

    await app.firstWindow();
    const shellPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/index.html'),
    );

    // Фоновый прогрев поднимает оба view скрытыми без открытия панели
    await expect
      .poll(
        async () => {
          const views = await viewLayout(app);
          const customView = views.find((v) => v.url.endsWith('/chat.html'));
          const engineView = views.find((v) => v.url.includes('/business-suite/messages'));
          return Boolean(
            customView &&
            engineView &&
            customView.bounds.width === 0 &&
            messagesHits === 1 &&
            bsHits === 1,
          );
        },
        { timeout: 10000 },
      )
      .toBe(true);
    await expect(shellPage.locator('#btnChat')).toHaveAttribute('aria-pressed', 'false');

    // Открытие чата мгновенно показывает уже прогретый диалог без перезагрузки /messages
    await shellPage.evaluate(() => window.octo.cmd('chat'));
    const customChatPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/chat.html'),
    );
    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(1);
    await expect(customChatPage.locator('.chat-conv-item').first()).toContainText('Прогретый чат');
    expect(messagesHits).toBe(1);
    expect(bsHits).toBe(1);

    // Закрытие и повторное открытие на /business-suite/messages тоже обходится без перезагрузки
    await shellPage.click('#btnChat');
    await expect(shellPage.locator('#btnChat')).toHaveAttribute('aria-pressed', 'false');
    await shellPage.click('#btnChat');
    await expect(shellPage.locator('#btnChat')).toHaveAttribute('aria-pressed', 'true');
    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(1);
    expect(messagesHits).toBe(1);
    expect(bsHits).toBe(1);
  } finally {
    if (app) await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('кастомный чат E2E: новый чат через поиск, пустой тред, отправка первого сообщения и фоллбэк на профиль', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-newchat-'));
  const html = `<!doctype html><html><body>
    <aside>
      <button id="openNewChatBtn" type="button" data-e2e="dm-new-chat-button">Новый чат</button>
      <div data-e2e="dm-new-conversation-list">
        <div data-e2e="dm-new-conversation-item" data-conversation-id="0:1:100:200" style="width:280px;height:56px;">
          <span data-e2e="dm-new-conversation-nickname">Алиса</span>
        </div>
      </div>
    </aside>
    <main id="threadPane"></main>
    <div id="newChatModal" role="dialog" hidden style="width:320px;height:280px;">
      <input id="modalSearch" type="search" placeholder="Search users" />
      <div id="modalList" role="listbox"></div>
      <button id="modalClose" type="button" aria-label="Close">×</button>
    </div>
    <script>
      window.__sent = [];
      const directory = [
        { uid: '9988776655', handle: 'new_bob', nickname: 'Боб' },
        { uid: '5544332211', handle: 'fresh_kate', nickname: 'Катя' },
      ];
      const modal = document.getElementById('newChatModal');
      const modalSearch = document.getElementById('modalSearch');
      const modalList = document.getElementById('modalList');
      const threadPane = document.getElementById('threadPane');
      function openThread(user) {
        modal.hidden = true;
        threadPane.innerHTML =
          '<div data-e2e="dm-new-conversation-header">' +
            '<span data-e2e="dm-new-chat-nickname">' + user.nickname + '</span>' +
            '<a data-e2e="dm-new-chat-uniqueid" href="/@' + user.handle + '">@' + user.handle + '</a>' +
          '</div>' +
          '<div data-e2e="dm-new-message-list" id="msgList"></div>' +
          '<div data-e2e="dm-new-chat-bottom">' +
            '<textarea id="composer" placeholder="Write a message"></textarea>' +
            '<button id="sendBtn" type="button" data-e2e="message-send-button">Send</button>' +
          '</div>';
        document.getElementById('sendBtn').onclick = () => {
          const inp = document.getElementById('composer');
          const txt = (inp.value || '').trim();
          if (!txt) return;
          window.__sent.push({ to: user.handle, text: txt });
          const item = document.createElement('div');
          item.setAttribute('data-e2e', 'dm-new-chat-item');
          item.setAttribute('data-mine', 'true');
          item.textContent = txt;
          document.getElementById('msgList').appendChild(item);
          inp.value = '';
        };
      }
      function renderList(q) {
        const needle = String(q || '').trim().toLowerCase().replace(/^@+/, '');
        const rows = directory.filter(
          (u) => !needle || u.handle.toLowerCase().includes(needle) || u.nickname.toLowerCase().includes(needle),
        );
        modalList.innerHTML = '';
        for (const u of rows) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.setAttribute('role', 'option');
          btn.setAttribute('data-uid', u.uid);
          btn.style.display = 'block';
          btn.style.width = '240px';
          btn.style.height = '40px';
          btn.innerHTML =
            '<span class="Nickname">' + u.nickname + '</span> ' +
            '<a href="/@' + u.handle + '">@' + u.handle + '</a>';
          btn.onclick = () => openThread(u);
          modalList.appendChild(btn);
        }
      }
      document.getElementById('openNewChatBtn').onclick = () => {
        modal.hidden = false;
        renderList(modalSearch.value);
      };
      document.getElementById('modalClose').onclick = () => { modal.hidden = true; };
      modalSearch.addEventListener('input', () => renderList(modalSearch.value));
    </script>
  </body></html>`;

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..')],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_CUSTOM_CHAT: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_CHAT_URL: `${baseUrl}/messages`,
      },
    });

    await app.firstWindow();
    const shellPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/index.html'),
    );
    await waitForWindow(app, (candidate) => candidate.url() === 'about:blank');
    await shellPage.evaluate(() => window.octo.cmd('chat'));

    const customChatPage = await waitForWindow(
      app,
      (candidate) =>
        candidate.url().startsWith('file://') && candidate.url().endsWith('/chat.html'),
    );
    const webChatPage = await waitForWindow(app, (candidate) =>
      candidate.url().startsWith('http://127.0.0.1'),
    );

    await expect(customChatPage.locator('.chat-conv-item')).toHaveCount(1);

    // Открываем панель «Новый чат» и проверяем поиск неизвестного @handle -> фоллбэк на профиль
    await customChatPage.click('#btnNewChat');
    await expect(customChatPage.locator('#newChatPanel')).toBeVisible();
    await customChatPage.fill('#newChatInput', '@ghost_user');
    await expect(customChatPage.locator('#btnNewChatOpenProfile')).toBeVisible();
    await expect(customChatPage.locator('#btnNewChatOpenProfileText')).toContainText('@ghost_user');

    // Ищем нового пользователя через нативную модалку TikTok /messages
    await customChatPage.fill('#newChatInput', 'new_bob');
    await expect(customChatPage.locator('.chat-new-item')).toHaveCount(1);
    await expect(customChatPage.locator('.chat-new-item').first()).toContainText('Боб');
    await expect(customChatPage.locator('.chat-new-item').first()).toContainText('@new_bob');
    await expect(customChatPage.locator('.chat-new-item').first()).toContainText('Начать');

    // Запускаем новый чат и отправляем первое сообщение в пустой тред
    await customChatPage.locator('.chat-new-item').first().click();
    await expect(customChatPage.locator('#newChatPanel')).toBeHidden();
    await expect(customChatPage.locator('#threadPeerName')).toHaveText('Боб');
    await expect(customChatPage.locator('#threadPeerHandle')).toHaveText('@new_bob');
    await expect(customChatPage.locator('#chatComposerBar')).toBeVisible();

    await customChatPage.fill('#chatInput', 'Привет, Боб!');
    await customChatPage.click('#btnSendMsg');

    await expect
      .poll(async () => webChatPage.evaluate(() => window.__sent || []))
      .toEqual([{ to: 'new_bob', text: 'Привет, Боб!' }]);
    await expect(customChatPage.locator('#chatMessagesStream')).toContainText('Привет, Боб!');
  } finally {
    if (app) await app.close();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
