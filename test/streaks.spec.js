'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

const {
  decodeStreakStatusValue,
  extractPeerUid,
  extractStreakFromObject,
  resolveStreakTier,
  computeStreakStatus,
  sanitizeDiagnosticReport,
} = require('../src/main/streak-core');
const { detectImageExt, isSafeStickerUrl } = require('../src/main/stickers');
const { isChatPageUrl } = require('../src/main/chat-enhancements');
const { isTrustedEmojiUrl, parseOfficialEmojiCatalog } = require('../src/main/tiktok-emoji');

// Минимальный энкодер protobuf для сборки тестовых пакетов StreakStatusValue.
function encodeVarint(value) {
  let v = BigInt.asUintN(64, BigInt(value));
  const out = [];
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

function encodeFieldVarint(field, value) {
  return Buffer.concat([encodeVarint((field << 3) | 0), encodeVarint(value)]);
}

function encodeFieldBytes(field, buf) {
  return Buffer.concat([encodeVarint((field << 3) | 2), encodeVarint(buf.length), buf]);
}

function encodeFieldString(field, str) {
  return encodeFieldBytes(field, Buffer.from(str, 'utf8'));
}

function buildStreakStatusValueBytes({
  conversationId,
  counter,
  level = 2,
  tzOffset = 0,
  cmdType = 3,
  startedAt = 1700000000,
  restorableBefore = 0,
  remainRestore = 0,
  users = [],
}) {
  const userBufs = users.map((u) =>
    Buffer.concat([encodeFieldVarint(1, BigInt(u.uid)), encodeFieldVarint(2, u.timestamp)]),
  );
  const streakValue = Buffer.concat([
    ...userBufs.map((b) => encodeFieldBytes(1, b)),
    encodeFieldVarint(2, startedAt),
    encodeFieldVarint(3, counter),
    encodeFieldVarint(5, restorableBefore),
    encodeFieldVarint(6, remainRestore),
    encodeFieldVarint(7, level),
    encodeFieldVarint(9, tzOffset),
    encodeFieldString(101, conversationId),
  ]);
  const streakCmd = Buffer.concat([
    encodeFieldVarint(1, cmdType),
    encodeFieldBytes(2, streakValue),
  ]);
  const msgContent = encodeFieldBytes(200, streakCmd);
  return Buffer.concat([
    encodeFieldBytes(1, msgContent),
    encodeFieldString(2, 'streak_update'),
    encodeFieldVarint(3, Date.now()),
  ]);
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function waitForPage(app, predicate) {
  await expect.poll(() => app.windows().some(predicate), { timeout: 15_000 }).toBe(true);
  return app.windows().find(predicate);
}

test('streak-core: декодирование protobuf StreakStatusValue, 64-bit UID, tzOffset и статус', () => {
  const uidSelf = '7412345678901234567';
  const uidPeer = '7498765432109876543';
  const convId = `0:1:${uidSelf}:${uidPeer}`;
  const nowSec = Math.floor(Date.UTC(2026, 5, 10, 14, 0, 0) / 1000);
  const pb = buildStreakStatusValueBytes({
    conversationId: convId,
    counter: 12,
    level: 3,
    tzOffset: -18000,
    cmdType: 3,
    users: [
      { uid: uidSelf, timestamp: nowSec - 600 },
      { uid: uidPeer, timestamp: nowSec - 1200 },
    ],
  });

  const decoded = decodeStreakStatusValue(pb);
  expect(decoded).toBeTruthy();
  expect(decoded.scene).toBe('streak_update');
  expect(decoded.streakCmd.cmdType).toBe(3);
  expect(decoded.streakCmd.streakValue.streakCounter).toBe(12);
  expect(decoded.streakCmd.streakValue.streakLevel).toBe(3);
  expect(decoded.streakCmd.streakValue.streakTimezoneOffset).toBe(-18000);
  expect(decoded.streakCmd.streakValue.users.map((u) => u.uid)).toEqual([uidSelf, uidPeer]);

  const rec = extractStreakFromObject({ statusContentPb: { value: pb } }, '', uidSelf);
  expect(rec).toBeTruthy();
  expect(rec.conversationId).toBe(convId);
  expect(rec.peerUid).toBe(uidPeer);
  expect(rec.counter).toBe(12);
  expect(rec.level).toBe(3);

  const bothStatus = computeStreakStatus(rec, uidSelf, nowSec * 1000);
  expect(bothStatus).toMatchObject({
    active: true,
    counter: 12,
    level: 3,
    tier: 3,
    bothSentToday: true,
    selfSentToday: true,
    peerSentToday: true,
    atRisk: false,
  });

  // Пороговые уровни TikTok (3, 10, 30, 100, 200), явные уровни 1..5 и фоллбэк по дням.
  expect([
    resolveStreakTier(3, 5),
    resolveStreakTier(10, 14),
    resolveStreakTier(30, 54),
    resolveStreakTier(100, 128),
    resolveStreakTier(200, 487),
  ]).toEqual([1, 2, 3, 4, 5]);
  expect([
    resolveStreakTier(0, 5),
    resolveStreakTier(0, 14),
    resolveStreakTier(0, 54),
    resolveStreakTier(0, 128),
    resolveStreakTier(0, 487),
    resolveStreakTier(0, 0),
  ]).toEqual([1, 2, 3, 4, 5, 0]);
  expect([resolveStreakTier(1, 4), resolveStreakTier(2, 9), resolveStreakTier(3, 12)]).toEqual([
    1, 2, 3,
  ]);

  // Если написал только собеседник, для нас серия под риском сегодня.
  const riskPb = buildStreakStatusValueBytes({
    conversationId: convId,
    counter: 5,
    level: 2,
    users: [{ uid: uidPeer, timestamp: nowSec - 60 }],
  });
  const riskRec = extractStreakFromObject({ statusContentPb: { value: riskPb } }, '', uidSelf);
  const riskStatus = computeStreakStatus(riskRec, uidSelf, nowSec * 1000);
  expect(riskStatus).toMatchObject({
    active: true,
    bothSentToday: false,
    selfSentToday: false,
    peerSentToday: true,
    atRisk: true,
  });
  expect(riskStatus.hoursLeft).toBeGreaterThanOrEqual(1);

  // Сырые protobuf-байты в contentPb и camelCase в statusValue также декодируются.
  const rawContentPbRec = extractStreakFromObject({ contentPb: riskPb }, '', uidSelf);
  expect(rawContentPbRec).toMatchObject({
    conversationId: convId,
    peerUid: uidPeer,
    counter: 5,
    active: true,
  });
  const camelStatusRec = extractStreakFromObject(
    {
      statusValue: {
        streakCommandMessage: {
          streakCmd: {
            cmdType: 3,
            streakValue: { streakCounter: 7, streakLevel: 10, conversationId: convId },
          },
        },
      },
    },
    '',
    uidSelf,
  );
  expect(camelStatusRec).toMatchObject({
    conversationId: convId,
    peerUid: uidPeer,
    counter: 7,
    level: 10,
    active: true,
  });

  // Завершение серии (cmdType = 2) с окном восстановления.
  const endPb = buildStreakStatusValueBytes({
    conversationId: convId,
    counter: 5,
    cmdType: 2,
    restorableBefore: nowSec + 86400,
    remainRestore: 2,
  });
  const endRec = extractStreakFromObject({ statusContentPb: { value: endPb } }, '', uidSelf);
  expect(computeStreakStatus(endRec, uidSelf, nowSec * 1000)).toMatchObject({
    active: false,
    restorable: true,
  });

  // Base64 protobuf в ext, snake_case status_content_pb, streak_count и защита от ложных байтов.
  const b64ExtRec = extractStreakFromObject(
    {
      id: convId,
      coreInfo: { ext: { 'a:streak_pb': riskPb.toString('base64') } },
    },
    '',
    uidSelf,
  );
  expect(b64ExtRec).toMatchObject({
    conversationId: convId,
    peerUid: uidPeer,
    counter: 5,
    active: true,
  });

  const snakePbRec = extractStreakFromObject({ status_content_pb: { value: riskPb } }, '', uidSelf);
  expect(snakePbRec).toMatchObject({
    conversationId: convId,
    peerUid: uidPeer,
    counter: 5,
    active: true,
  });

  const countExtRec = extractStreakFromObject(
    { id: convId, coreInfo: { ext: { 'a:streak_count': '11', 'a:streak_level': '2' } } },
    '',
    uidSelf,
  );
  expect(countExtRec).toMatchObject({
    conversationId: convId,
    peerUid: uidPeer,
    counter: 11,
    level: 2,
  });

  // Произвольный не-streak protobuf с полем 3 (например, стикер) не создаёт ложный огонёк.
  const noisePb = encodeFieldVarint(3, 42);
  expect(
    extractStreakFromObject({ conversationId: convId, contentPb: noisePb }, '', uidSelf),
  ).toBeNull();

  expect(decodeStreakStatusValue(Uint8Array.from([0x08, 0xff]))).toBeNull();
  expect(extractPeerUid(convId, uidSelf)).toBe(uidPeer);
  expect(extractPeerUid(convId, uidPeer)).toBe(uidSelf);
});

test('streak-core: извлечение из ext и обезличивание диагностического отчёта', () => {
  const recJson = extractStreakFromObject(
    {
      id: '0:1:111:222',
      coreInfo: {
        ext: {
          'a:streak_info': JSON.stringify({ streak_counter: 9, streak_level: 2 }),
        },
      },
    },
    '',
    '111',
  );
  expect(recJson).toMatchObject({
    conversationId: '0:1:111:222',
    peerUid: '222',
    counter: 9,
    level: 2,
    active: true,
  });

  const recNum = extractStreakFromObject({
    id: '0:1:111:333',
    settingInfo: { ext: { 's:streak_counter': '4', 's:streak_level': '1' } },
  });
  expect(recNum).toMatchObject({ conversationId: '0:1:111:333', counter: 4, level: 1 });

  const recNestedTip = extractStreakFromObject({
    id: '0:1:111:444',
    lastMessage: {
      type: 1,
      content: JSON.stringify({ scene: 'streak_update', streak_info: { streak_days: 8 } }),
    },
  });
  expect(recNestedTip).toBeNull();

  const recMapExt = extractStreakFromObject({
    id: '0:1:111:555',
    coreInfo: {
      ext: new Map([['a:streak_info', JSON.stringify({ streak_counter: 15, streak_level: 3 })]]),
    },
  });
  expect(recMapExt).toMatchObject({
    conversationId: '0:1:111:555',
    counter: 15,
    level: 3,
    active: true,
  });

  const recPersistent = extractStreakFromObject({
    id: '0:1:111:666',
    coreInfo: {
      bizCorePersistentExtra: JSON.stringify({ streak_info: { streak_days: 19, streak_level: 2 } }),
    },
  });
  expect(recPersistent).toMatchObject({
    conversationId: '0:1:111:666',
    counter: 19,
    level: 2,
    active: true,
  });

  const recPlugin = extractStreakFromObject({
    id: '0:1:111:777',
    plugin: [{ streakInfo: { streak_counter: 14, streak_level: 2 } }],
  });
  expect(recPlugin).toMatchObject({
    conversationId: '0:1:111:777',
    counter: 14,
    level: 2,
    active: true,
  });

  const clean = sanitizeDiagnosticReport({
    hasBytedIM: true,
    bytedIMSource: 'react-fiber',
    convListSource: 'cmConvs.toArray',
    convSampleMeta: {
      ctor: 'ConvModel',
      protoKeys: ['plugin', 'resolve'],
      coreProtoKeys: ['ext', 'bad secret key'],
      settingProtoKeys: ['muted'],
      pluginKeys: ['streak_99999999_plugin'],
      hasId: true,
      hasCoreInfo: true,
      extType: 'Map',
      zeroType: 'none',
    },
    idbCount: 1,
    idbNames: ['secure-store', 'user_88889999_db'],
    idbStores: ['secure-store:kv_88889999', 'bad store name'],
    idbConvCount: 5,
    conversationCount: 10,
    mmMsgCount: 4,
    mmReportedCount: 12,
    mmMsgTypes: [
      '1:0:0:streak_update',
      '100001:0:2000:S',
      '7412345678901234567:0:0',
      'msg from Имя',
    ],
    lsKeys: ['imsdk_12345678_cfg', 'other value'],
    matchedRows: 3,
    lastError: '',
    convKeys: ['id', 'coreInfo.ext', 'hello world bad'],
    convExtKeys: ['a:12345678:pin', 'a:streak_meta', 'Текст сообщения'],
    statusSubTypes: [2000, 100],
    streakExtKeys: ['a:streak_info', 'unrelated_secret_key'],
    streakTipCount: 2,
    livePacketsSeen: 1,
    extractedCount: 1,
    cachedCount: 1,
    activeCount: 1,
    tipShapes: [
      {
        kind: 'tip',
        type: 1,
        subType: 0,
        statusSubType: 0,
        isStatusMsg: false,
        scene: 'Вы потеряли Серийчика',
        jsonScene: 'streak_lost',
        extKeys: ['a:55556666:flag', 'bad value with space'],
        jsonKeys: ['scene', 'tips'],
      },
    ],
    samples: [
      {
        conversationId: '0:1:111:222',
        peerUid: '222',
        nickname: 'SecretUser',
        counter: 9,
        level: 2,
        active: true,
        source: 'conv',
        usersCount: 2,
      },
    ],
  });

  const text = JSON.stringify(clean);
  expect(clean.streakExtKeys).toEqual(['a:streak_info']);
  expect(clean.convKeys).toEqual(['id', 'coreInfo.ext']);
  expect(clean.convExtKeys).toEqual(['a:#:pin', 'a:streak_meta']);
  expect(clean.idbNames).toEqual(['secure-store', 'user_#_db']);
  expect(clean.idbStores).toEqual(['secure-store:kv_#']);
  expect(clean.mmMsgCount).toBe(4);
  expect(clean.mmReportedCount).toBe(12);
  expect(clean.mmMsgTypes).toEqual(['1:0:0:streak_update', '100001:0:2000:S']);
  expect(clean.lsKeys).toEqual(['imsdk_#_cfg']);
  expect(clean.convSampleMeta).toMatchObject({
    ctor: 'ConvModel',
    coreProtoKeys: ['ext'],
    settingProtoKeys: ['muted'],
    pluginKeys: ['streak_#_plugin'],
    hasCoreInfo: true,
  });
  expect(clean.statusSubTypes).toEqual([2000, 100]);
  expect(clean.tipShapes).toEqual([
    {
      kind: 'tip',
      type: 1,
      subType: 0,
      statusSubType: 0,
      isStatusMsg: false,
      scene: '',
      jsonScene: 'streak_lost',
      extKeys: ['a:#:flag'],
      jsonKeys: ['scene', 'tips'],
    },
  ]);
  expect(clean.idbConvCount).toBe(5);
  expect(clean.matchedRows).toBe(3);
  expect(clean.lastError).toBe('');
  expect(text).not.toContain('0:1:111:222');
  expect(text).not.toContain('222');
  expect(text).not.toContain('12345678');
  expect(text).not.toContain('88889999');
  expect(text).not.toContain('99999999');
  expect(text).not.toContain('55556666');
  expect(text).not.toContain('Серийчика');
  expect(text).not.toContain('SecretUser');
  expect(text).not.toContain('unrelated_secret_key');

  expect(isChatPageUrl('https://www.tiktok.com/business-suite/im/messages')).toBe(true);
  expect(isChatPageUrl('https://www.tiktok.com/business-suite/home')).toBe(true);
  expect(isChatPageUrl('https://business.tiktok.com/messages')).toBe(true);
  expect(isChatPageUrl('https://www.tiktok.com/foryou')).toBe(false);
});

test('stickers & emoji helpers: сигнатуры изображений, безопасность URL и каталог эмодзи', () => {
  expect(detectImageExt(PNG)).toBe('.png');
  expect(detectImageExt(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(
    '.jpg',
  );
  expect(detectImageExt(Buffer.from('GIF89a000000'))).toBe('.gif');
  expect(detectImageExt(Buffer.from('RIFF1234WEBP'))).toBe('.webp');
  expect(detectImageExt(Buffer.from('not-an-image'))).toBe('');

  expect(isSafeStickerUrl('https://sf16-cdn.tiktokcdn-eu.com/sticker.png')).toBe(true);
  expect(isSafeStickerUrl('http://127.0.0.1/sticker.png', false)).toBe(false);
  expect(isSafeStickerUrl('http://127.0.0.1:8080/sticker.png', true)).toBe(true);
  expect(isSafeStickerUrl('https://192.168.1.10/a.png')).toBe(false);
  expect(isSafeStickerUrl('https://10.0.0.1/a.png')).toBe(false);
  expect(isSafeStickerUrl('https://localhost/a.png')).toBe(false);
  expect(isSafeStickerUrl('javascript:alert(1)')).toBe(false);
  expect(isSafeStickerUrl('file:///etc/passwd')).toBe(false);

  expect(isTrustedEmojiUrl('https://p16-tiktokcdn-com.akamaized.net/a.webp')).toBe(false);
  expect(isTrustedEmojiUrl('https://lf16-cdn.tiktokcdn.com/obj/emoji/smile.webp')).toBe(true);
  expect(isTrustedEmojiUrl('https://evil.example/smile.webp')).toBe(false);

  const catalog = parseOfficialEmojiCatalog(
    JSON.stringify({
      idToUrl: {
        '[Smile]': 'https://lf16-cdn.tiktokcdn.com/obj/emoji/smile.webp',
        bad: 'https://evil.example/bad.webp',
      },
    }),
  );
  expect(catalog.smile).toBe('https://lf16-cdn.tiktokcdn.com/obj/emoji/smile.webp');
  expect(catalog.bad).toBeUndefined();
});

test('E2E: стикеры в чате, заглушка, поповер/вкладки, A/B-флаг и огоньки BytedIM', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-streaks-e2e-'));
  const server = http.createServer((req, res) => {
    if (req.url === '/sticker.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(PNG);
      return;
    }
    const base = `http://127.0.0.1:${server.address().port}`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
      __DEFAULT_SCOPE__: {
        'webapp.app-context': {
          user: { uid: '100' },
          abTestVersion: {
            parameters: {
              web_dm_sticker_msg_display: { vid: 'v1' },
            },
          },
        },
      },
    })}</script>
  </head>
  <body>
    <div data-e2e="dm-new-conversation-list">
      <div data-e2e="dm-new-conversation-item" data-conversation-id="0:1:100:200">
        <span data-e2e="dm-new-conversation-nickname">Alice</span>
      </div>
    </div>
    <div data-e2e="dm-new-conversation-header" data-conversation-id="0:1:100:200">
      <span data-e2e="dm-new-chat-nickname">Alice</span>
    </div>
    <div data-e2e="dm-new-message-list">
      <div id="unsupported-bubble" data-e2e="dm-new-chat-item">
        <span>This message type isn't supported, download TikTok app to view this message</span>
      </div>
    </div>
    <div data-e2e="message-input-area">
      <button type="button" data-e2e="dm-new-emoji-btn">Emoji</button>
    </div>
    <script>
      window.__REHYDRATION_SEEN = JSON.parse(
        document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__').textContent
      );
      const bubble = document.getElementById('unsupported-bubble');
      bubble['__reactProps$test'] = {
        message: {
          type: 1805,
          contentPb: {
            sticker_card: {
              sticker: { url_list: ['${base}/sticker.png'] }
            }
          }
        }
      };
      window.__octoMockBytedIM = {
        ctx: { option: { userId: '100' } },
        event: { subscribe() { return { unsubscribe() {} }; } },
        getConversationList() {
          return [{ id: '0:1:100:200', coreInfo: { ext: { 'a:streak_meta': 'secret_uid_999' } } }];
        },
        resolve(name) {
          if (name === 'messageManager') {
            return {
              injectProcessor(proc) {
                window.__octoTestProc = proc;
              }
            };
          }
          return null;
        }
      };
    </script>
  </body>
</html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: url,
      },
    });

    await app.firstWindow();
    const shell = await waitForPage(app, (p) => p.url().startsWith('file://'));
    await shell.waitForLoadState('load');
    const site = await waitForPage(app, (p) => p.url().startsWith('http://127.0.0.1'));

    // 1. Клиентский A/B-флаг web_dm_sticker_msg_display пропатчен до v2.
    const vid = await site.evaluate(
      () =>
        window.__REHYDRATION_SEEN?.__DEFAULT_SCOPE__?.['webapp.app-context']?.abTestVersion
          ?.parameters?.web_dm_sticker_msg_display?.vid,
    );
    expect(vid).toBe('v2');

    // 2. Заглушка неподдерживаемого стикера заменилась картинкой без инъекции кнопок в DOM сайта.
    const fallbackImg = site.locator('.octo-dm-sticker-fallback img');
    await expect(fallbackImg).toBeVisible();
    await expect(fallbackImg).toHaveAttribute('src', `${url}sticker.png`);
    await expect(site.locator('.octo-chat-sticker-btn, .octo-sticker-save-btn')).toHaveCount(0);

    // 3. Команда полосы открывает обновлённый поповер стикеров с пустым экраном.
    await shell.evaluate(() => window.octo.cmd('stickerPanel'));
    await expect(shell.locator('#stickerPopover')).toBeVisible();
    await expect(shell.locator('#stickerPopoverEmpty')).toBeVisible();
    await expect(shell.locator('[data-sticker-empty-add]')).toBeVisible();
    await expect(shell.locator('#stickerPopoverToolbar')).toBeHidden();

    // 4. Сохранение по URL (путь контекстного меню ПКМ) без дублей.
    const saveViaContextPath = (imgUrl) =>
      app.evaluate(({ webContents }, targetUrl) => {
        const req =
          process.mainModule?.require?.bind(process.mainModule) ||
          process.getBuiltinModule('module').createRequire(`${process.cwd()}/package.json`);
        const { ctx } = req('./src/main/app-context');
        const { addFromUrl } = req('./src/main/stickers');
        return addFromUrl(targetUrl, ctx.view?.webContents || webContents.getAllWebContents()[0]);
      }, imgUrl);
    await expect
      .poll(async () => Boolean(await saveViaContextPath(`${url}sticker.png`)))
      .toBe(true);
    await saveViaContextPath(`${url}sticker.png`);
    const indexPath = path.join(userData, 'stickers', 'stickers.json');
    await expect.poll(() => fs.existsSync(indexPath)).toBe(true);
    await expect(shell.locator('#stickerPopoverToolbar')).toBeVisible();
    await expect(shell.locator('#stickerPopoverGrid .sticker-tile')).toHaveCount(1);
    await expect(shell.locator('.sticker-fav svg')).toHaveCount(1);
    await expect(shell.locator('.sticker-remove svg')).toHaveCount(1);

    // 5. Избранное (addFromUrl сразу добавляет в избранное) и вкладки, схема stickers.json v2.
    await expect(shell.locator('.sticker-fav').first()).toHaveAttribute('aria-pressed', 'true');
    await shell.locator('.sticker-fav').first().click({ force: true });
    await expect(shell.locator('.sticker-fav').first()).toHaveAttribute('aria-pressed', 'false');
    await shell.locator('.sticker-fav').first().click({ force: true });
    await expect(shell.locator('.sticker-fav').first()).toHaveAttribute('aria-pressed', 'true');
    await shell.locator('[data-sticker-tab="favorites"]').click();
    await expect(shell.locator('#stickerPopoverGrid .sticker-tile')).toHaveCount(1);
    await shell.locator('[data-sticker-tab="recent"]').click();
    await expect(shell.locator('#stickerPopoverGrid .sticker-tile')).toHaveCount(0);
    await expect(shell.locator('#stickerPopoverEmpty')).toBeVisible();
    await expect(shell.locator('[data-sticker-empty-add]')).toBeHidden();

    const savedStickers = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    expect(savedStickers.version).toBe(2);
    expect(savedStickers.items).toHaveLength(1);
    expect(savedStickers.items[0].favorite).toBe(true);

    // 6. Входящий protobuf BizStatusMessageType.Streak = 2000 через BytedIM processor.
    const streakBytes = Array.from(
      buildStreakStatusValueBytes({
        conversationId: '0:1:100:200',
        counter: 7,
        level: 2,
        cmdType: 3,
      }),
    );
    await site.evaluate(async (bytes) => {
      await window.__octoTestProc.process({
        needContinue: true,
        data: {
          conversationId: '0:1:100:200',
          isStatusMsg: true,
          statusSubType: 2000,
          statusContentPb: {
            value: new Uint8Array(bytes),
          },
        },
      });
    }, streakBytes);

    await expect(
      site.locator('[data-e2e="dm-new-conversation-item"] .octo-streak-badge'),
    ).toHaveText('7');
    await expect(
      site.locator('[data-e2e="dm-new-conversation-item"] .octo-streak-fire-svg'),
    ).toHaveCount(1);
    await expect(
      site.locator('[data-e2e="dm-new-conversation-header"] .octo-streak-badge'),
    ).toHaveText('7');

    const streaksPath = path.join(userData, 'streaks.json');
    await expect.poll(() => fs.existsSync(streaksPath)).toBe(true);
    const storedStreaks = JSON.parse(fs.readFileSync(streaksPath, 'utf8'));
    expect(storedStreaks.items[0].counter).toBe(7);

    // Диагностика огоньков копирует обезличенный отчёт в буфер обмена.
    await shell.evaluate(() => window.octo.cmd('streakDiagnose'));
    await expect
      .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
      .toContain('"hasBytedIM": true');
    const clipText = await app.evaluate(({ clipboard }) => clipboard.readText());
    const report = JSON.parse(clipText);
    expect(report.livePacketsSeen).toBeGreaterThanOrEqual(1);
    expect(report.activeCount).toBeGreaterThanOrEqual(1);
    expect(report.streakExtKeys).toContain('a:streak_meta');
    expect(clipText).not.toContain('0:1:100:200');
    expect(clipText).not.toContain('secret_uid_999');
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('E2E Business Suite iframe: стиль и огоньки работают во вложенном фрейме без data-e2e', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-bs-streaks-'));
  let app;

  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url === '/sticker.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(PNG);
      return;
    }
    if (req.url === '/frame/dm') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html>
  <body style="margin:0;height:100vh;display:flex;flex-direction:column;">
    <div id="app" style="flex:1;display:flex;flex-direction:column;">
      <div class="ChatHeader" data-conversation-id="0:1:100:300" style="height:52px;display:flex;align-items:center;">
        <span class="PeerName">Андрюша</span>
      </div>
      <div style="flex:1;display:flex;">
        <div class="SessionList" style="width:220px;">
          <div class="SessionItem" data-conversation-id="0:1:100:300" style="height:56px;display:flex;align-items:center;">
            <span class="PeerNickname">Андрюша</span>
          </div>
        </div>
        <div class="MessageList" style="flex:1;padding:12px;">
          <div class="bs-sticker-box" style="width:96px;height:96px;">
            <img id="bsSticker" src="${base}/sticker.png" width="96" height="96" />
          </div>
        </div>
      </div>
      <div style="position:fixed;left:0;right:0;bottom:0;height:56px;display:flex;align-items:center;padding:0 12px;gap:8px;">
        <div id="bsComposer" contenteditable="true" style="flex:1;height:36px;"></div>
        <div id="bsIconBar" style="display:flex;align-items:center;gap:4px;">
          <button type="button" id="bsPhotoBtn" aria-label="Фото" style="width:28px;height:28px;">
            <svg width="16" height="16" viewBox="0 0 16 16"><rect x="1" y="1" width="14" height="14" /></svg>
          </button>
          <button type="button" id="bsEmojiBtn" aria-label="Смайлы" style="width:28px;height:28px;">
            <svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /></svg>
          </button>
        </div>
      </div>
    </div>
    <script>
      const appEl = document.getElementById('app');
      const mockIm = {
        ctx: { option: { userId: '100' } },
        event: { subscribe() { return { unsubscribe() {} }; } },
        getConversationList() {
          return [{
            id: '0:1:100:300',
            streakCounter: 9,
            streakLevel: 2,
            cmdType: 3,
            startedAt: 1700000000,
          }];
        },
      };
      appEl['__reactContainer$bs'] = {
        current: {
          memoizedProps: {},
          memoizedState: null,
          sibling: null,
          child: {
            memoizedProps: { bytedIM: mockIm },
            memoizedState: null,
            child: null,
            sibling: null,
          },
        },
      };
    </script>
  </body>
</html>`);
      return;
    }

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html>
  <body style="margin:0;height:100vh;">
    <iframe id="dmFrame" src="${base}/frame/dm" style="width:100vw;height:100vh;border:0;display:block;"></iframe>
  </body>
</html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: `${baseUrl}/business-suite/messages`,
      },
    });

    await app.firstWindow();
    const shell = await waitForPage(app, (p) => p.url().startsWith('file://'));
    const site = await waitForPage(app, (p) => p.url().startsWith(baseUrl));
    const dmFrame = site.frameLocator('#dmFrame');

    // 1. Вложенный фрейм получил <style id="octo-chat-enhance-css">, без лишних кнопок в DOM сайта.
    await expect(dmFrame.locator('style#octo-chat-enhance-css')).toHaveCount(1);
    await expect(
      dmFrame.locator(
        '[data-octo-sticker-trigger], [data-octo-sticker-save], .octo-chat-sticker-btn, .octo-sticker-save-btn',
      ),
    ).toHaveCount(0);

    // 2. Поповер стикеров в оболочке открывается командой верхней полосы.
    await shell.evaluate(() => window.octo.cmd('stickerPanel'));
    await expect(shell.locator('#stickerPopover')).toBeVisible();

    // 3. Огоньки рендерятся во фрейме из React 18 __reactContainer$ -> BytedIM.
    await expect(dmFrame.locator('.SessionItem .octo-streak-badge')).toHaveText('9');
    await expect(dmFrame.locator('.SessionItem .octo-streak-fire-svg')).toHaveCount(1);
    await expect(dmFrame.locator('.ChatHeader .octo-streak-badge')).toHaveText('9');

    // 4. Диагностика сканирует вложенные фреймы и сообщает о найденном BytedIM.
    await shell.evaluate(() => window.octo.cmd('streakDiagnose'));
    await expect
      .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
      .toContain('"hasBytedIM": true');
    const report = JSON.parse(await app.evaluate(({ clipboard }) => clipboard.readText()));
    expect(report.framesScanned).toBeGreaterThanOrEqual(1);
    expect(report.hasBytedIM).toBe(true);
    expect(report.bytedIMSource).toBe('react-fiber-tree');
    expect(report.extractedCount).toBeGreaterThanOrEqual(1);
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('E2E Business Suite Trusted Types, hooks и fiber.return: огоньки без button и классов', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-bs-real-'));
  let app;

  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url === '/frame/im') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "require-trusted-types-for 'script'",
      });
      res.end(`<!doctype html>
<html>
  <body style="margin:0;height:100vh;display:flex;flex-direction:column;">
    <div id="root" style="flex:1;display:flex;flex-direction:column;">
      <div style="flex:1;display:flex;">
        <div class="x1list" style="width:240px;">
          <div id="obfRow" class="x1row" role="option" style="height:56px;display:flex;align-items:center;">
            <span class="x1nick">Xidintonka</span>
          </div>
          <div id="obfRow2" class="x1row" role="option" style="height:56px;display:flex;align-items:center;">
            <span class="x1nick">CachedPeer</span>
          </div>
        </div>
        <div class="x1main" style="flex:1;"></div>
      </div>
      <div id="composerBar" style="position:fixed;left:0;right:0;bottom:0;height:52px;display:flex;align-items:center;padding:0 12px;gap:6px;">
        <input id="bsInput" type="text" placeholder="Отправить сообщение..." style="flex:1;height:36px;" />
        <div id="iconGroup" style="display:flex;align-items:center;gap:4px;">
          <div class="icon-slot" style="width:28px;height:28px;overflow:hidden;display:flex;align-items:center;justify-content:center;">
            <span class="semi-icon" style="display:inline-flex;width:28px;height:28px;align-items:center;justify-content:center;">
              <svg width="18" height="18" viewBox="0 0 18 18"><title>Photo</title><rect x="2" y="2" width="14" height="14" /></svg>
            </span>
          </div>
          <div class="icon-slot" style="width:28px;height:28px;overflow:hidden;display:flex;align-items:center;justify-content:center;">
            <span class="semi-icon" style="display:inline-flex;width:28px;height:28px;align-items:center;justify-content:center;">
              <svg width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="7" /></svg>
            </span>
          </div>
        </div>
      </div>
    </div>
    <script>
      const rootEl = document.getElementById('root');
      const rowEl = document.getElementById('obfRow');
      const rowEl2 = document.getElementById('obfRow2');
      class CoreModel {
        get streakHintGetter() { return 'ok'; }
      }
      const coreObj = new CoreModel();
      coreObj.ext = new Map([['a:streak_info', JSON.stringify({ streak_counter: 9, streak_level: 2 })]]);
      class SamplePlugin {
        get pluginMarker() { return true; }
      }
      const cmMock = {
        conversations: {
          toArray() {
            return [
              { id: '0:1:100:555', coreInfo: coreObj, plugin: [new SamplePlugin()] },
              { id: '0:1:100:777', bizExt: { stranger: '0' } },
            ];
          },
        },
      };
      const mmMock = {
        getAllMessageCount() {
          return 1;
        },
        messages: {
          itemMap: new Map([
            ['0:1:100:777', {
              list: [{
                type: 100001,
                isStatusMsg: true,
                statusSubType: 2000,
                conversationId: '0:1:100:777',
                statusValue: {
                  streakCommandMessage: {
                    streak_cmd: {
                      cmd_type: 3,
                      streak_value: {
                        conversation_id: '0:1:100:777',
                        streak_counter: 21,
                        streak_level: 3,
                      },
                    },
                  },
                },
              }],
            }],
          ]),
        },
        injectProcessor() {},
      };
      const mockIm = {
        option: { userId: '100' },
        event: { subscribe() { return { unsubscribe() {} }; } },
        resolve(name) {
          if (name === 'conversationManager') return cmMock;
          if (name === 'messageManager') return mmMock;
          return null;
        },
      };
      const mockTelemetry = {
        __internal_ctx: null,
        aggBuckets: new Map(),
        emitMetrics() {},
        resolve() { return null; },
        on() {},
      };
      // React 18 связный список из 6 хуков: сначала стоит telemetry, а BytedIM — только в hook #6.
      const hook6 = { memoizedState: { imClient: mockIm }, next: null };
      const hook5 = { memoizedState: null, next: hook6 };
      const hook4 = { memoizedState: {}, next: hook5 };
      const hook3 = { memoizedState: {}, next: hook4 };
      const hook2 = { memoizedState: {}, next: hook3 };
      const hook1 = { memoizedState: { monitor: mockTelemetry }, next: hook2 };
      rootEl['__reactContainer$real'] = {
        current: {
          memoizedProps: {},
          memoizedState: null,
          sibling: null,
          child: {
            memoizedProps: {},
            memoizedState: hook1,
            child: null,
            sibling: null,
          },
        },
      };
      // Внешние props хранят лишь conversationId, а вложенный объект содержит coreInfo.ext.
      const ownerFiber = {
        memoizedProps: {
          conversation: {
            conversationId: '0:1:100:555',
            deepConv: { coreInfo: { ext: new Map([['a:row_flag', '1']]) } },
          },
        },
        memoizedState: null,
        return: null,
      };
      const f3 = { memoizedProps: {}, memoizedState: null, return: ownerFiber };
      const f2 = { memoizedProps: {}, memoizedState: null, return: f3 };
      const f1 = { memoizedProps: {}, memoizedState: null, return: f2 };
      rowEl['__reactFiber$real'] = { memoizedProps: {}, memoizedState: null, return: f1 };
      rowEl2['__reactFiber$real'] = {
        memoizedProps: { conversation: { conversationId: '0:1:100:777' } },
        memoizedState: null,
        return: null,
      };
    </script>
  </body>
</html>`);
      return;
    }

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html>
  <body style="margin:0;height:100vh;">
    <iframe id="dmFrame" src="${base}/frame/im" style="width:100vw;height:100vh;border:0;display:block;"></iframe>
  </body>
</html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: `${baseUrl}/business-suite/im/messages`,
      },
    });

    await app.firstWindow();
    const shell = await waitForPage(app, (p) => p.url().startsWith('file://'));
    const site = await waitForPage(app, (p) => p.url().startsWith(baseUrl));
    const dmFrame = site.frameLocator('#dmFrame');

    await expect(
      dmFrame.locator('[data-octo-sticker-trigger], [data-octo-sticker-save]'),
    ).toHaveCount(0);
    await expect(dmFrame.locator('#obfRow .octo-streak-badge')).toHaveText('9');
    await expect(dmFrame.locator('#obfRow2 .octo-streak-badge')).toHaveText('21');
    const badgeStyles = await dmFrame.locator('#obfRow .octo-streak-badge').evaluate((el) => {
      const st = getComputedStyle(el);
      const fire = el.querySelector('.octo-streak-fire');
      const count = el.querySelector('.octo-streak-count');
      return {
        bg: st.backgroundColor,
        radius: st.borderRadius,
        borderWidth: st.borderTopWidth,
        level: el.getAttribute('data-level'),
        hasSvg: Boolean(el.querySelector('.octo-streak-fire-svg')),
        firePx: fire ? parseFloat(getComputedStyle(fire).fontSize) : 0,
        countPx: count ? parseFloat(getComputedStyle(count).fontSize) : 0,
      };
    });
    expect(badgeStyles.bg).toBe('rgba(0, 0, 0, 0)');
    expect(badgeStyles.radius).toBe('0px');
    expect(badgeStyles.borderWidth).toBe('0px');
    expect(badgeStyles.level).toBe('2');
    expect(badgeStyles.hasSvg).toBe(true);
    expect(badgeStyles.firePx).toBeGreaterThanOrEqual(15);
    expect(badgeStyles.countPx).toBeGreaterThanOrEqual(14);

    // Все 5 уровней (3, 10, 30, 100, 200 дн.) дают разные цвета SVG-пламени и текста,
    // а MD3 chat-hover не перекрашивает пламя и счётчик.
    const tierProbe = await dmFrame.locator('#obfRow2').evaluate((row) => {
      const api = window.__octoChatEnhance;
      const samples = [
        [5, 3],
        [14, 10],
        [54, 30],
        [128, 100],
        [487, 200],
      ];
      row.setAttribute('data-octo-md3-surface', 'chat-hover');
      document.documentElement.setAttribute('data-octo-md3', 'dark');
      const seen = [];
      for (const [counter, level] of samples) {
        api._ingestRaw({
          id: '0:1:100:777',
          coreInfo: {
            ext: {
              'a:streak_info': JSON.stringify({ streak_counter: counter, streak_level: level }),
            },
          },
        });
        const b = row.querySelector('.octo-streak-badge');
        const mid = b?.querySelector('.octo-streak-flame-mid');
        const outer = b?.querySelector('.octo-streak-flame-outer');
        const cnt = b?.querySelector('.octo-streak-count');
        seen.push({
          levelAttr: b?.getAttribute('data-level'),
          text: b?.textContent,
          midFill: mid ? getComputedStyle(mid).fill : '',
          outerFill: outer ? getComputedStyle(outer).fill : '',
          cntColor: cnt ? getComputedStyle(cnt).color : '',
        });
      }
      window.__octoMd3?.apply?.();
      const afterMd3 = row.querySelector('.octo-streak-badge');
      return {
        seen,
        afterMd3TextColor: afterMd3
          ? getComputedStyle(afterMd3.querySelector('.octo-streak-count')).color
          : '',
        afterMd3MidFill: afterMd3
          ? getComputedStyle(afterMd3.querySelector('.octo-streak-flame-mid')).fill
          : '',
        svgIconAttr:
          afterMd3?.querySelector('.octo-streak-fire-svg')?.getAttribute('data-octo-md3-icon') ??
          null,
      };
    });
    expect(tierProbe.seen.map((s) => s.levelAttr)).toEqual(['1', '2', '3', '4', '5']);
    expect(tierProbe.seen.map((s) => s.text)).toEqual(['5', '14', '54', '128', '487']);
    expect(new Set(tierProbe.seen.map((s) => s.midFill)).size).toBe(5);
    expect(new Set(tierProbe.seen.map((s) => s.outerFill)).size).toBe(5);
    expect(new Set(tierProbe.seen.map((s) => s.cntColor)).size).toBe(5);
    expect(tierProbe.afterMd3TextColor).toBe(tierProbe.seen[4].cntColor);
    expect(tierProbe.afterMd3MidFill).toBe(tierProbe.seen[4].midFill);
    expect(tierProbe.svgIconAttr).toBeNull();

    await shell.evaluate(() => window.octo.cmd('streakDiagnose'));
    await expect
      .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
      .toContain('"hasBytedIM": true');
    const clipText = await app.evaluate(({ clipboard }) => clipboard.readText());
    const report = JSON.parse(clipText);
    expect(report.hasBytedIM).toBe(true);
    expect(report.convListSource).toBe('cmConvs');
    expect(report.convSampleMeta?.hasCoreInfo).toBe(true);
    expect(report.convSampleMeta?.coreProtoKeys).toContain('streakHintGetter');
    expect(report.convSampleMeta?.pluginKeys).toContain('p0:SamplePlugin');
    expect(report.reactConvExtKeys).toContain('a:row_flag');
    expect(report.mmMsgCount).toBeGreaterThanOrEqual(1);
    expect(report.mmReportedCount).toBe(1);
    expect(report.mmMsgTypes).toContain('100001:0:2000:S');
    expect(report.matchedRows).toBeGreaterThanOrEqual(2);
    expect(report.lastError).toBe('');
    expect(clipText).not.toContain('0:1:100:555');
    expect(clipText).not.toContain('0:1:100:777');
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('E2E: диагностика нативных стикеров BytedIM и пилотный тест пересылки с подтверждением', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-native-sticker-'));
  const server = http.createServer((req, res) => {
    if (req.url === '/sticker.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(PNG);
      return;
    }
    const base = `http://127.0.0.1:${server.address().port}`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html>
  <head><meta charset="utf-8" /></head>
  <body>
    <div data-e2e="dm-new-conversation-list">
      <div data-e2e="dm-new-conversation-item" data-conversation-id="0:1:100:888">
        <span data-e2e="dm-new-conversation-nickname">Bob</span>
      </div>
    </div>
    <div data-e2e="dm-new-message-list">
      <div data-e2e="dm-new-chat-item"><span>ok</span></div>
    </div>
    <script>
      window.__octoStickerCalls = { forwards: [], sends: [] };
      const msg1805 = {
        clientId: 'cli-sticker-secret-1805',
        serverId: 'srv-1805',
        conversationId: '0:1:100:888',
        type: 1805,
        subType: 0,
        scene: 'sticker_chat',
        content: '{"secret_text":"hello_secret"}',
        ext: { 'a:client_message_id': 'c1', 's:visible': '1' },
        contentPb: {
          sticker_card: {
            sticker_biz_type: 'im_sticker',
            sticker: {
              url_list: ['${base}/sticker.png?x-expires=999999&token=secret_tok'],
              resolution: { width: 112, height: 112 },
            },
          },
        },
      };
      const msg5 = {
        clientId: 'cli-sticker-5',
        serverId: 'srv-5',
        conversationId: '0:1:100:999',
        type: 5,
        content: JSON.stringify({ url: { url_list: ['${base}/sticker.png?v=5'] }, width: 180, height: 180 }),
        ext: { 'a:src': 'emoji' },
      };
      const storeConvApi = {
        instance: { id: '0:1:100:888', shortId: '888', type: 1 },
        forwardMessage: async (clientId) => {
          window.__octoStickerCalls.forwards.push(clientId);
          return {
            ok: true,
            value: {
              success: true,
              statusCode: 0,
              statusMsg: '',
              payload: { serverId: '9001', flightStatus: 2, ext: {} },
            },
          };
        },
      };
      const storeState = {
        activeConversationId: '0:1:100:888',
        conversationMap: new Map([['0:1:100:888', { api: storeConvApi, instance: storeConvApi.instance }]]),
        messageMap: new Map([
          ['cli-sticker-secret-1805', { clientId: 'cli-sticker-secret-1805', serverId: 'srv-1805', type: 1805, instance: msg1805 }],
          ['cli-sticker-5', { clientId: 'cli-sticker-5', serverId: 'srv-5', type: 5, instance: msg5 }],
        ]),
      };
      const storePlugin = { store: { getState: () => storeState } };
      window.__octoMockBytedIM = {
        ctx: { option: { userId: '100' } },
        event: { subscribe() { return { unsubscribe() {} }; } },
        getConversationList() {
          return [{ id: '0:1:100:888', coreInfo: { ext: {} } }];
        },
        async createMessage(opts) {
          return { ...opts, clientId: 'created-client-id' };
        },
        async sendMessage({ message }) {
          window.__octoStickerCalls.sends.push(message.type);
          return {
            success: false,
            statusCode: 72001,
            statusMsg: 'reject https://private.tiktok.com/x uid=1234567890',
            payload: { flightStatus: 3, ext: { 's:send_response_check_code': '10042', 's:send_response_check_message': 'sticker blocked' } },
          };
        },
        resolve(name) {
          if (name === 'storePlugin') return storePlugin;
          if (name === 'messageManager') {
            return { messages: new Map([['0:1:100:888', [msg1805]], ['0:1:100:999', [msg5]]]), injectProcessor() {} };
          }
          if (name === 'conversationManager') {
            return { getRaw: (id) => (id === '0:1:100:888' ? storeConvApi.instance : null) };
          }
          return null;
        },
      };
    </script>
  </body>
</html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: url,
      },
    });

    await app.firstWindow();
    const shell = await waitForPage(app, (p) => p.url().startsWith('file://'));
    await shell.waitForLoadState('load');
    const site = await waitForPage(app, (p) => p.url().startsWith('http://127.0.0.1'));

    // 1. Read-only диагностика стикеров в BytedIM: считает типы 1805 и 5, без утечки PII/токенов.
    await expect
      .poll(async () =>
        site.evaluate(() => Boolean(window.__octoChatEnhance?.diagnoseStickers?.().hasBytedIM)),
      )
      .toBe(true);

    await shell.evaluate(() => window.octo.cmd('stickerDiagnose'));
    await expect
      .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
      .toContain('"stickerMsgTotal": 2');
    const diagText = await app.evaluate(({ clipboard }) => clipboard.readText());
    const diag = JSON.parse(diagText);
    expect(diag.hasStorePlugin).toBe(true);
    expect(diag.activeConvFound).toBe(true);
    expect(diag.canForwardMessage).toBe(true);
    expect(diag.canCreateMessage).toBe(true);
    expect(diag.stickerTypeCounts).toEqual({ 5: 1, 1805: 1 });
    expect(diag.bestCandidate?.type).toBe(1805);
    expect(diag.bestCandidate?.stickerBizType).toBe('im_sticker');
    expect(diag.bestCandidate?.urlHost).toBe('127.0.0.1');
    expect(diagText).not.toContain('cli-sticker-secret-1805');
    expect(diagText).not.toContain('hello_secret');
    expect(diagText).not.toContain('secret_tok');
    expect(diagText).not.toContain('0:1:100:888');

    // 2. Тест отправки требует явного подтверждения: при отмене forwardMessage не вызывается.
    await shell.evaluate(() => window.octo.cmd('stickerTestSend'));
    await expect(shell.locator('#appDialog')).toBeVisible();
    await expect(shell.locator('#appDialogEyebrow')).toHaveText('Тест отправки стикера TikTok');
    await expect(shell.locator('#appDialogTitle')).toHaveText(
      'Отправить один найденный стикер TikTok в текущий открытый диалог?',
    );
    await shell.locator('#appDialogActions button', { hasText: 'Отмена' }).click();
    await expect(shell.locator('#appDialog')).toBeHidden();
    expect(await site.evaluate(() => window.__octoStickerCalls.forwards.length)).toBe(0);

    // 3. При подтверждении отправляется один стикер через forwardMessage и результат копируется в буфер.
    await shell.evaluate(() => window.octo.cmd('stickerTestSend'));
    await expect(shell.locator('#appDialog')).toBeVisible();
    await shell
      .locator('#appDialogActions button', { hasText: 'Отправить тестовый стикер' })
      .click();
    await expect(shell.locator('#appDialog')).toBeHidden();
    await expect.poll(() => site.evaluate(() => window.__octoStickerCalls.forwards.length)).toBe(1);
    const sendText = await app.evaluate(({ clipboard }) => clipboard.readText());
    const sendReport = JSON.parse(sendText);
    expect(sendReport.ok).toBe(true);
    expect(sendReport.via).toBe('store-forward');
    expect(sendReport.statusCode).toBe(0);
    expect(sendReport.hasServerId).toBe(true);

    // 4. Запасной путь BytedIM.createMessage + sendMessage (когда нет StorePlugin.forwardMessage).
    const fallbackRes = await site.evaluate(async () => {
      const im = window.__octoMockBytedIM;
      const convApi = im
        .resolve('storePlugin')
        .store.getState()
        .conversationMap.get('0:1:100:888').api;
      delete convApi.forwardMessage;
      return window.__octoChatEnhance.testSendNativeSticker();
    });
    expect(fallbackRes.ok).toBe(false);
    expect(fallbackRes.via).toBe('im-create-send');
    expect(fallbackRes.statusCode).toBe(72001);
    expect(fallbackRes.checkCode).toBe(10042);
    expect(fallbackRes.checkMsg).toBe('sticker blocked');
    expect(fallbackRes.statusMsg).not.toContain('private.tiktok.com');
    expect(fallbackRes.statusMsg).not.toContain('1234567890');
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('streaks: автосбор из IndexedDB (messages/status_messages) и Map-ключей storeState при живом BytedIM', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-streaks-idb-live-'));
  const nowSec = Math.floor(Date.now() / 1000);
  const pbConv1 = buildStreakStatusValueBytes({
    conversationId: '0:1:100:200',
    counter: 14,
    level: 10,
    users: [
      { uid: '100', timestamp: nowSec - 120 },
      { uid: '200', timestamp: nowSec - 60 },
    ],
  }).toString('base64');
  const pbConv2 = buildStreakStatusValueBytes({
    conversationId: '0:1:100:300',
    counter: 31,
    level: 30,
    users: [{ uid: '300', timestamp: nowSec - 180 }],
  }).toString('base64');

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html>
<html>
  <body style="margin:0;background:#111;color:#fff;font-family:sans-serif;">
    <div data-e2e="dm-new-conversation-list">
      <div class="ConversationItem" data-e2e="chat-list-item" data-conversation-id="0:1:100:200">
        <span data-e2e="chat-nickname">Аня</span>
      </div>
      <div class="ConversationItem" data-e2e="chat-list-item" data-conversation-id="0:1:100:300">
        <span data-e2e="chat-nickname">Боря</span>
      </div>
      <div class="ConversationItem" data-e2e="chat-list-item" data-conversation-id="0:1:100:400">
        <span data-e2e="chat-nickname">Вера</span>
      </div>
    </div>
    <script>
      window.__UNIVERSAL_DATA_FOR_REHYDRATION__ = {
        __DEFAULT_SCOPE__: { 'webapp.app-context': { user: { uid: '100' } } },
      };

      // Засеиваем IndexedDB с реальными именами хранилищ messages и status_messages.
      const openReq = indexedDB.open('byted_im_sdk_test', 1);
      openReq.onupgradeneeded = (ev) => {
        const db = ev.target.result;
        db.createObjectStore('messages', { keyPath: 'serverId' });
        db.createObjectStore('status_messages', { keyPath: 'serverId' });
      };
      openReq.onsuccess = (ev) => {
        const db = ev.target.result;
        const tx = db.transaction(['messages', 'status_messages'], 'readwrite');
        tx.objectStore('messages').put({
          serverId: 'srv-msg-1',
          id: 'msg-id-not-conv',
          conversationId: '0:1:100:200',
          type: 100001,
          content_pb: ${JSON.stringify(pbConv1)},
        });
        tx.objectStore('status_messages').put({
          serverId: 'srv-status-2',
          conversation_id: '0:1:100:300',
          isStatusMsg: true,
          statusSubType: 2000,
          status_content_pb: { value: ${JSON.stringify(pbConv2)} },
        });
        tx.oncomplete = () => {
          db.close();
          window.__idbReady = true;
        };
      };

      // Живой BytedIM: в conversationMap нет ext с огоньками, а streakMap хранит convId только в ключе Map.
      const storeState = {
        conversationMap: new Map([
          ['0:1:100:200', { instance: { id: '0:1:100:200', coreInfo: { ext: {} } } }],
          ['0:1:100:300', { instance: { id: '0:1:100:300', coreInfo: { ext: {} } } }],
          ['0:1:100:400', { instance: { id: '0:1:100:400', coreInfo: { ext: {} } } }],
        ]),
        streakMap: new Map([
          ['0:1:100:400', { streak_count: 6, streak_level: 1 }],
        ]),
      };
      window.__octoMockBytedIM = {
        ctx: { option: { userId: '100' } },
        event: { subscribe() { return { unsubscribe() {} }; } },
        resolve(name) {
          if (name === 'storeProxy') return { store: { getState: () => storeState } };
          return null;
        },
      };
    </script>
  </body>
</html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/messages`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: url,
      },
    });

    await app.firstWindow();
    await waitForPage(app, (p) => p.url().startsWith('file://'));
    const site = await waitForPage(app, (p) => p.url().startsWith('http://127.0.0.1'));

    await expect.poll(() => site.evaluate(() => Boolean(window.__idbReady))).toBe(true);
    // Не вызывая diagnoseStreaks(), проверяем, что все 3 серии собраны автоматически и сохранены в streaks.json.
    const streaksPath = path.join(userData, 'streaks.json');
    await expect
      .poll(
        () => {
          if (!fs.existsSync(streaksPath)) return { count: 0, counters: [] };
          const parsed = JSON.parse(fs.readFileSync(streaksPath, 'utf8'));
          const items = Array.isArray(parsed?.items) ? parsed.items : [];
          return {
            count: items.filter((x) => x.active).length,
            counters: items.map((x) => x.counter).sort((a, b) => a - b),
          };
        },
        { timeout: 15000 },
      )
      .toEqual({ count: 3, counters: [6, 14, 31] });

    await expect(site.locator('.octo-streak-badge')).toHaveCount(3, { timeout: 6000 });
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('chat-enhancements: склейка runtime-частей и styles.css проходит парсинг и строгий lint', () => {
  const acorn = require('acorn');
  const { Linter } = require('eslint');
  const eslintConfig = require('../eslint.config');

  const dir = path.join(__dirname, '..', 'src', 'main', 'chat-enhancements');
  const css = fs.readFileSync(path.join(dir, 'styles.css'), 'utf8');
  expect(css).toContain('.octo-dm-sticker-fallback');
  expect(css).toContain('.octo-streak-badge');

  const parts = [
    '01-state.js',
    '02-stickers-fallback.js',
    '03-message-walk.js',
    '04-inbox-idb-hook.js',
    '05-streak-badges.js',
    '06-native-send-bridge.js',
  ].map((file) => fs.readFileSync(path.join(dir, 'runtime', file), 'utf8'));

  const assembled = `function installChatEnhancements(
  config,
  buildCodec,
  collectConversations,
  indexChatModels,
  buildPetCodec,
) {\n${parts.join('\n')}\n}\ninstallChatEnhancements;\n`;

  expect(() => acorn.parse(assembled, { ecmaVersion: 2023 })).not.toThrow();

  const runtimeCfg = eslintConfig.find(
    (entry) =>
      Array.isArray(entry.files) && entry.files.includes('src/main/chat-enhancements/runtime/*.js'),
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
