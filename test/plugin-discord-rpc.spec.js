'use strict';

const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { createOctoMock } = require('../plugins/sdk/octo-mock.js');
const { validateManifest } = require('../src/main/plugins/manifest');
const discordRpc = require('../src/main/plugins/discord-rpc');
const { waitForPluginHost } = require('./helpers/plugin-host');

/**
 * Тесты Discord Rich Presence:
 *  • санитайзер активности и локальный IPC-клиент (реальный сокет + фрейминг);
 *  • плагин app.octo.discord-rpc (приватность, все разделы, плеер, пресеты и шаблон);
 *  • живой Electron: подключение плагина к mock Discord IPC, переключение приватности
 *    и мгновенный отзыв права presence:discord.
 */

function defaultSettings(manifest) {
  const out = {};
  for (const setting of manifest.settings || []) {
    if ('default' in setting) out[setting.key] = setting.default;
  }
  return out;
}

function startMockDiscordIpc(socketPath, { rejectClientId = '' } = {}) {
  const events = [];
  const sockets = new Set();

  const server = net.createServer((socket) => {
    sockets.add(socket);
    let buf = Buffer.alloc(0);

    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 8) {
        const op = buf.readUInt32LE(0);
        const len = buf.readUInt32LE(4);
        if (buf.length < 8 + len) return;
        const body = buf.subarray(8, 8 + len);
        buf = buf.subarray(8 + len);
        const msg = JSON.parse(body.toString('utf8'));
        events.push({ op, msg });

        if (op === discordRpc.OP_HANDSHAKE) {
          if (rejectClientId && msg.client_id === rejectClientId) {
            socket.write(
              discordRpc.encodeFrame(discordRpc.OP_FRAME, {
                cmd: 'DISPATCH',
                evt: 'ERROR',
                data: { code: 4000, message: 'Invalid Client ID' },
              }),
            );
            socket.end();
            return;
          }
          socket.write(
            discordRpc.encodeFrame(discordRpc.OP_FRAME, {
              cmd: 'DISPATCH',
              evt: 'READY',
              data: {
                v: 1,
                user: { id: '424242', username: 'churros', global_name: 'Churros' },
              },
            }),
          );
          continue;
        }

        if (op === discordRpc.OP_FRAME && msg.cmd === 'SET_ACTIVITY') {
          socket.write(
            discordRpc.encodeFrame(discordRpc.OP_FRAME, {
              cmd: 'SET_ACTIVITY',
              nonce: msg.nonce,
              evt: null,
              data: msg.args?.activity || null,
            }),
          );
        }
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      resolve({
        events,
        close: async () => {
          for (const s of sockets) s.destroy();
          await new Promise((done) => server.close(done));
          try {
            fs.unlinkSync(socketPath);
          } catch {
            /* ignore */
          }
        },
      });
    });
  });
}

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

test('sanitizeActivity: строгая очистка полей, URL, кнопок и таймкодов', () => {
  const clean = discordRpc.sanitizeActivity({
    clientId: '123456789012345678',
    type: 3,
    details: '  A  ',
    state: 'Смотрит   TikTok\nв ленте',
    startTimestamp: 1700000000123,
    endTimestamp: 1700000030123,
    largeImage: 'javascript:alert(1)',
    largeImageText: 'TikTok Octo',
    smallImage: 'https://cdn.example.com/icon.png',
    smallImageText: 'OK',
    buttons: [
      { label: 'Bad', url: 'http://insecure.example/x' },
      { label: 'Открыть видео', url: 'https://www.tiktok.com/@churros/video/1' },
      { label: 'Вторая кнопка', url: 'https://www.tiktok.com/@churros' },
      { label: 'Лишняя третья', url: 'https://www.tiktok.com/' },
    ],
  });

  expect(clean.clientId).toBe('123456789012345678');
  expect(clean.activity.details).toBe('A ');
  expect(clean.activity.state).toBe('Смотрит TikTok в ленте');
  expect(clean.activity.timestamps).toEqual({ start: 1700000000, end: 1700000030 });
  expect(clean.activity.assets).toEqual({
    small_image: 'https://cdn.example.com/icon.png',
    small_text: 'OK',
  });
  expect(clean.activity.buttons).toEqual([
    { label: 'Открыть видео', url: 'https://www.tiktok.com/@churros/video/1' },
    { label: 'Вторая кнопка', url: 'https://www.tiktok.com/@churros' },
  ]);
});

test('discordRpc IPC: рукопожатие, SET_ACTIVITY, очистка и ошибки', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-ipc-'));
  const socketPath = path.join(tmpDir, 'discord-ipc-0');
  const prevEnv = process.env.OCTO_DISCORD_IPC_PATH;
  process.env.OCTO_DISCORD_IPC_PATH = socketPath;

  const missing = await discordRpc.setActivity('test.plugin', {
    clientId: '123456789012345678',
    details: 'Смотрит TikTok',
  });
  expect(missing.ok).toBe(false);
  expect(missing.errorCode).toBe('DISCORD_NOT_RUNNING');

  const ipc = await startMockDiscordIpc(socketPath, { rejectClientId: '999999999999999999' });
  try {
    const badId = await discordRpc.setActivity('test.plugin', {
      clientId: '999999999999999999',
      details: 'Смотрит TikTok',
    });
    expect(badId.ok).toBe(false);
    expect(badId.errorCode).toBe('INVALID_CLIENT_ID');

    const okRes = await discordRpc.setActivity('test.plugin', {
      clientId: '123456789012345678',
      type: 3,
      details: 'Смотрит TikTok',
      state: 'Рекомендации',
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.connected).toBe(true);
    expect(okRes.user).toEqual({ id: '424242', username: 'churros', globalName: 'Churros' });
    expect(okRes.activity.details).toBe('Смотрит TikTok');

    const clearRes = await discordRpc.clearActivity('test.plugin');
    expect(clearRes.ok).toBe(true);
    expect(clearRes.activity).toBeNull();

    const setEvents = ipc.events.filter((e) => e.msg?.cmd === 'SET_ACTIVITY');
    expect(setEvents).toHaveLength(2);
    expect(setEvents[0].msg.args.activity.details).toBe('Смотрит TikTok');
    expect(setEvents[1].msg.args.activity).toBeUndefined();
  } finally {
    discordRpc.clearPlugin('test.plugin');
    await ipc.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevEnv === undefined) delete process.env.OCTO_DISCORD_IPC_PATH;
    else process.env.OCTO_DISCORD_IPC_PATH = prevEnv;
  }
});

test('плагин app.octo.discord-rpc: приватность, разделы, плеер, пресеты и шаблон', async () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'plugins', 'discord-rpc', 'plugin.json'), 'utf8'),
  );
  const validated = validateManifest(manifest);
  expect(validated.ok).toBe(true);
  expect(validated.manifest.author).toEqual({
    name: 'Churros',
    url: 'https://github.com/octomood',
  });
  expect(manifest.permissions).toEqual([
    'presence:discord',
    'page:script',
    'playback',
    'ui:window',
  ]);

  let mediaInfo = {
    url: 'https://www.tiktok.com/@creator/video/7111111111111111111',
    title: 'Creator on TikTok',
    author: '@creator',
    description: 'Секретный ролик с котиком',
    music: 'Lo-Fi Beat',
    videoId: '7111111111111111111',
    videoUrl: 'https://www.tiktok.com/@creator/video/7111111111111111111',
    poster: 'https://p16-sign.tiktokcdn.com/poster.jpg',
    video: { playing: true, muted: false, playbackRate: 1, time: 5, duration: 25 },
  };

  const mock = createOctoMock({
    id: 'app.octo.discord-rpc',
    name: manifest.name,
    permissions: manifest.permissions,
    settings: {
      ...defaultSettings(manifest),
      client_id: '123456789012345678',
    },
    mediaInfo: () => mediaInfo,
  });

  const pluginPath = path.join(__dirname, '..', 'plugins', 'discord-rpc', 'index.js');
  const prevOcto = globalThis.octo;
  globalThis.octo = mock.octo;
  delete require.cache[require.resolve(pluginPath)];

  try {
    require(pluginPath);
    await mock.emit('activate');
    await mock.emit('pageReady', { url: mediaInfo.url, title: mediaInfo.title });
    await new Promise((resolve) => setTimeout(resolve, 350));

    // 1. По умолчанию приватность включена: автор и название скрыты.
    let current = mock.state.discord().activity;
    expect(current.details).toBe('Смотрит TikTok');
    expect(current.state).not.toContain('@creator');
    expect(current.state).not.toContain('Секретный ролик');
    expect(current.buttons).toBeUndefined();

    // 2. Переключаем приватность командой — автор и описание появляются + таймкод видео.
    await mock.state.commands.get('toggle-privacy').run();
    current = mock.state.discord().activity;
    expect(current.details).toBe('Секретный ролик с котиком');
    expect(current.state).toContain('@creator');
    expect(current.endTimestamp).toBeGreaterThan(current.startTimestamp);

    // 3. Пауза, PiP и скорость отображаются в статусе.
    mock.state.playback.playing = false;
    mock.state.playback.pip = true;
    mock.state.playback.speed = 1.5;
    mock.state.playback.muted = true;
    await mock.emit('playback', { playing: false, muted: true, speed: 1.5, url: mediaInfo.url });
    await new Promise((resolve) => setTimeout(resolve, 300));
    current = mock.state.discord().activity;
    expect(current.state).toContain('На паузе');
    expect(current.state).toContain('Мини-плеер (PiP)');
    expect(current.state).toContain('1.5×');
    expect(current.state).toContain('без звука');

    // 4. Возвращаем приватность и проверяем разделы (эфир, поиск, сообщения).
    await mock.state.commands.get('toggle-privacy').run();
    mock.state.playback.playing = true;
    mock.state.playback.pip = false;
    mock.state.playback.speed = 1;
    mock.state.playback.muted = false;
    mediaInfo = {
      ...mediaInfo,
      url: 'https://www.tiktok.com/@streamer/live',
      author: '@streamer',
      description: 'Стрим по кодингу',
      videoId: '',
    };
    await mock.emit('pageNavigate', { url: 'https://www.tiktok.com/@streamer/live' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mock.state.discord().activity.details).toBe('Смотрит прямой эфир');
    expect(mock.state.discord().activity.details).not.toContain('@streamer');

    mediaInfo = { ...mediaInfo, url: 'https://www.tiktok.com/search?q=secret+query' };
    await mock.emit('pageNavigate', { url: 'https://www.tiktok.com/search?q=secret+query' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mock.state.discord().activity.details).toBe('Ищет в TikTok');
    expect(mock.state.discord().activity.details).not.toContain('secret');

    // 5. Пресеты («Ночной скроллинг») и свой шаблон.
    await mock.emit('settings', {
      ...mock.octo.settings.get(),
      status_mode: 'night',
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mock.state.discord().activity.details).toBe('Ночной скроллинг TikTok');

    await mock.emit('settings', {
      ...mock.octo.settings.get(),
      status_mode: 'custom',
      custom_details: 'Смотрю {section} ({count})',
      custom_state: 'Автор: {author} · {speed}',
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mock.state.discord().activity.details).toContain('Поиск');
    expect(mock.state.discord().activity.state).toContain('автор скрыт');

    // 6. Максимальный уровень приватности (ghost).
    await mock.emit('settings', {
      ...mock.octo.settings.get(),
      privacy_level: 'ghost',
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mock.state.discord().activity.details).toBe('В TikTok Octo');
    expect(mock.state.discord().activity.state).toBe('Приватный режим');

    await mock.emit('deactivate');
    expect(mock.state.discord().connected).toBe(false);
  } finally {
    globalThis.octo = prevOcto;
  }
});

test('плагин app.octo.discord-rpc: английская локализация статусов и переключение языка', async () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'plugins', 'discord-rpc', 'plugin.json'), 'utf8'),
  );
  const enMessages = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, '..', 'plugins', 'discord-rpc', 'locales', 'en.json'),
      'utf8',
    ),
  );
  const ruMessages = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, '..', 'plugins', 'discord-rpc', 'locales', 'ru.json'),
      'utf8',
    ),
  );

  const mediaInfo = {
    url: 'https://www.tiktok.com/@creator/video/7111111111111111111',
    title: 'Creator on TikTok',
    author: '@creator',
    description: 'Секретный ролик с котиком',
    music: 'Lo-Fi Beat',
    videoId: '7111111111111111111',
    videoUrl: 'https://www.tiktok.com/@creator/video/7111111111111111111',
    video: { playing: true, muted: false, playbackRate: 1, time: 5, duration: 25 },
  };

  const mock = createOctoMock({
    id: 'app.octo.discord-rpc',
    name: manifest.name,
    permissions: manifest.permissions,
    settings: {
      ...defaultSettings(manifest),
      client_id: '123456789012345678',
    },
    locale: 'en',
    messages: enMessages,
    assets: {
      'locales/en.json': JSON.stringify(enMessages),
      'locales/ru.json': JSON.stringify(ruMessages),
    },
    mediaInfo: () => mediaInfo,
  });

  const pluginPath = path.join(__dirname, '..', 'plugins', 'discord-rpc', 'index.js');
  const prevOcto = globalThis.octo;
  globalThis.octo = mock.octo;
  delete require.cache[require.resolve(pluginPath)];

  try {
    require(pluginPath);
    await mock.emit('activate');
    await mock.emit('pageReady', { url: mediaInfo.url, title: mediaInfo.title });
    await new Promise((resolve) => setTimeout(resolve, 350));

    let current = mock.state.discord().activity;
    expect(current.details).toBe('Watching TikTok');
    expect(current.state).toContain('Video #1');
    expect(mock.state.commands.get('open-center').title).toBe('Discord RPC: Open status center');
    expect(mock.state.panelRows.get('discord-rpc-row').description).toContain('Watching TikTok');

    // Пресет из панели тоже переведён.
    await mock.emit('settings', { ...mock.octo.settings.get(), status_mode: 'night' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mock.state.discord().activity.details).toBe('Late-night TikTok scrolling');

    // Смена языка приложения на лету возвращает русские строки.
    await mock.emit('i18nChange', { locale: 'ru', dir: 'ltr', messages: ruMessages });
    await new Promise((resolve) => setTimeout(resolve, 350));
    current = mock.state.discord().activity;
    expect(current.details).toBe('Ночной скроллинг TikTok');
    expect(mock.state.commands.get('open-center').title).toBe(
      'Discord RPC: Открыть центр статусов',
    );

    // Явный выбор языка плагина переопределяет язык приложения.
    await mock.octo.settings.set('language', 'en');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(mock.state.discord().activity.details).toBe('Late-night TikTok scrolling');
    expect(mock.state.commands.get('open-center').title).toBe('Discord RPC: Open status center');

    await mock.emit('deactivate');
  } finally {
    globalThis.octo = prevOcto;
  }
});

test('Electron E2E: подключение к mock Discord IPC, приватность и живой отзыв права', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-discord-e2e-'));
  const ipcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-discord-sock-'));
  const socketPath = path.join(ipcDir, 'discord-ipc-0');
  const ipc = await startMockDiscordIpc(socketPath);

  const site = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html><head><title>TikTok</title></head><body>' +
        '<article data-e2e="recommend-list-item-container">' +
        '<a href="/@churros_dev">@churros_dev</a>' +
        '<div data-e2e="video-desc">Тестовый ролик про электрон</div>' +
        '<video width="320" height="560"></video>' +
        '</article></body></html>',
    );
  });
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  const port = site.address().port;

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: `http://127.0.0.1:${port}/`,
        OCTO_PLUGIN_DEV_DIR: path.join(__dirname, '..', 'plugins'),
        OCTO_DISCORD_IPC_PATH: socketPath,
      },
    });

    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (w) => w.url().startsWith('file://') && w.url().endsWith('/index.html'),
      'main',
    );
    await waitForPluginHost(app, 'app.octo.discord-rpc', { label: 'plugin host' });

    await page.evaluate(() => window.octo.cmd('plugins'));
    const manager = page.locator('#pluginsPanel');
    await expect(manager).toBeVisible();

    const row = manager.locator('.plugin-row').filter({ hasText: 'Discord Rich Presence' });
    await expect(row).toHaveCount(1);
    await row.locator('.plugin-row-btn').click();

    const detail = manager.locator('#pluginDetail');
    await expect(detail).toContainText('Churros');

    // Плагин сразу подключается со встроенным Application ID без ручной настройки.
    await expect
      .poll(() =>
        ipc.events.some(
          (e) => e.op === discordRpc.OP_HANDSHAKE && e.msg?.client_id === '1579098868203917384',
        ),
      )
      .toBe(true);
    await expect
      .poll(() => ipc.events.some((e) => e.msg?.cmd === 'SET_ACTIVITY' && e.msg?.args?.activity))
      .toBe(true);

    const firstActivity = ipc.events
      .filter((e) => e.msg?.cmd === 'SET_ACTIVITY' && e.msg?.args?.activity)
      .pop().msg.args.activity;
    expect(firstActivity.details).toBe('Смотрит TikTok');
    expect(firstActivity.state).not.toContain('churros_dev');

    // Отключаем приватность — теперь в Discord уходят автор и описание.
    await page.evaluate((payload) => window.octoPlugins.action('pluginSettings', payload), {
      id: 'app.octo.discord-rpc',
      key: 'hide_media_details',
      value: false,
    });

    await expect
      .poll(() => {
        const last = ipc.events
          .filter((e) => e.msg?.cmd === 'SET_ACTIVITY' && e.msg?.args?.activity)
          .pop();
        return last?.msg?.args?.activity?.details || '';
      })
      .toContain('Тестовый ролик');

    // Открываем «Центр статусов» и проверяем, что #permWarning и #customBox действительно скрыты.
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.discord-rpc:open-center'));
    const centerWin = await waitForWindow(
      app,
      (w) => w.url().startsWith('octo-plugin://app.octo.discord-rpc/panel.html'),
      'discord center window',
    );
    await expect(centerWin.locator('#permWarning')).toBeHidden();
    await expect(centerWin.locator('#customBox')).toBeHidden();

    // Переключение языка приложения переводит статус в Discord, окно центра и настройки плагина.
    await page.evaluate(() =>
      window.octoPlugins.action('pluginSettings', {
        id: 'app.octo.discord-rpc',
        key: 'hide_media_details',
        value: true,
      }),
    );
    await page.evaluate(() => window.octo.cmd('language', 'en'));
    await expect
      .poll(() => {
        const last = ipc.events
          .filter((e) => e.msg?.cmd === 'SET_ACTIVITY' && e.msg?.args?.activity)
          .pop();
        return last?.msg?.args?.activity?.details || '';
      })
      .toBe('Watching TikTok');
    await expect(centerWin.locator('label[for="privacyLevel"]')).toHaveText('Privacy level');
    await expect(centerWin.locator('#presetGrid')).toContainText('Night scrolling');
    await manager.locator('[data-detail-tab="settings"]').click();
    await expect(detail).toContainText('Enable Discord Rich Presence');

    // Переключатель языка в самом плагине не зависит от языка приложения.
    await expect(centerWin.locator('#languageSelect')).toHaveValue('auto');
    await centerWin.locator('#languageSelect').selectOption('ru');
    await expect(centerWin.locator('label[for="privacyLevel"]')).toHaveText('Уровень приватности');
    await expect
      .poll(() => {
        const last = ipc.events
          .filter((e) => e.msg?.cmd === 'SET_ACTIVITY' && e.msg?.args?.activity)
          .pop();
        return last?.msg?.args?.activity?.details || '';
      })
      .toBe('Смотрит TikTok');
    await centerWin.locator('#languageSelect').selectOption('en');
    await expect(centerWin.locator('label[for="privacyLevel"]')).toHaveText('Privacy level');

    // Живой отзыв права presence:discord очищает статус, рвёт IPC и показывает #permWarning.
    await manager.locator('[data-detail-tab="permissions"]').click();
    const permToggle = detail.locator('[data-perm-toggle][data-perm="presence:discord"]');
    await expect(permToggle).toHaveAttribute('aria-checked', 'true');
    await permToggle.click();
    await expect(permToggle).toHaveAttribute('aria-checked', 'false');

    await expect(centerWin.locator('#permWarning')).toBeVisible();

    await expect
      .poll(() => {
        const last = ipc.events.filter((e) => e.msg?.cmd === 'SET_ACTIVITY').pop();
        return last?.msg?.args?.activity === undefined;
      })
      .toBe(true);
  } finally {
    if (app) await app.close().catch(() => {});
    await ipc.close();
    site.close();
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(ipcDir, { recursive: true, force: true });
  }
});
