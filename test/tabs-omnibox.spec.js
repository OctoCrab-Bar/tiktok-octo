'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const {
  isFeedUrl,
  classifyTabUrl,
  shouldAutoOpenInTab,
  normalizeComparableUrl,
  fallbackTitleForUrl,
} = require('../src/main/tabs');

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

function readState(userData) {
  try {
    return JSON.parse(fs.readFileSync(path.join(userData, 'octo-state.json'), 'utf8'));
  } catch {
    return {};
  }
}

test('предикаты мини-вкладок корректно классифицируют адреса TikTok', () => {
  expect(isFeedUrl('https://www.tiktok.com/')).toBe(true);
  expect(isFeedUrl('https://www.tiktok.com/foryou')).toBe(true);
  expect(isFeedUrl('https://www.tiktok.com/following/')).toBe(true);
  expect(isFeedUrl('https://www.tiktok.com/friends')).toBe(true);
  expect(isFeedUrl('https://www.tiktok.com/ru-RU/')).toBe(true);
  expect(isFeedUrl('https://www.tiktok.com/en/foryou')).toBe(true);
  expect(isFeedUrl('https://www.tiktok.com/@creator')).toBe(false);
  expect(isFeedUrl('https://www.tiktok.com/search?q=cats')).toBe(false);
  expect(isFeedUrl('https://evil.example/foryou')).toBe(false);

  expect(classifyTabUrl('https://www.tiktok.com/@creator')).toBe('profile');
  expect(classifyTabUrl('https://www.tiktok.com/search?q=cats')).toBe('search');
  expect(classifyTabUrl('https://www.tiktok.com/tag/coding')).toBe('search');
  expect(classifyTabUrl('https://www.tiktok.com/music/track-123')).toBe('search');
  expect(classifyTabUrl('https://www.tiktok.com/tiktokstudio/upload')).toBe('studio');
  expect(classifyTabUrl('https://studio.tiktok.com/')).toBe('studio');
  expect(classifyTabUrl('https://www.tiktok.com/@creator/video/735123456')).toBe('video');

  expect(
    shouldAutoOpenInTab('https://www.tiktok.com/@creator', 'https://www.tiktok.com/foryou'),
  ).toBe(true);
  expect(
    shouldAutoOpenInTab('https://www.tiktok.com/search?q=cats', 'https://www.tiktok.com/foryou'),
  ).toBe(true);
  expect(
    shouldAutoOpenInTab('https://www.tiktok.com/tiktokstudio', 'https://www.tiktok.com/foryou'),
  ).toBe(true);
  expect(
    shouldAutoOpenInTab(
      'https://www.tiktok.com/@creator/video/123',
      'https://www.tiktok.com/foryou',
    ),
  ).toBe(false);
  expect(
    shouldAutoOpenInTab('https://www.tiktok.com/messages', 'https://www.tiktok.com/foryou'),
  ).toBe(false);
  expect(
    shouldAutoOpenInTab('https://www.tiktok.com/@other', 'https://www.tiktok.com/@creator'),
  ).toBe(false);

  expect(
    normalizeComparableUrl(
      'https://www.tiktok.com/@Creator/?is_from_webapp=1&sender_device=pc&foo=bar',
    ),
  ).toBe('https://www.tiktok.com/@Creator?foo=bar');

  expect(fallbackTitleForUrl('https://www.tiktok.com/@octo_dev')).toBe('@octo_dev');
  expect(fallbackTitleForUrl('https://www.tiktok.com/search?q=cats')).toBe('Поиск: cats');
  expect(fallbackTitleForUrl('https://www.tiktok.com/tag/music')).toBe('#music');
  expect(fallbackTitleForUrl('https://www.tiktok.com/tiktokstudio')).toBe('TikTok Studio');
});

test('мини-вкладки сохраняют ленту живой, а омнибокс Ctrl+K ищет по всем данным', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-tabs-omnibox-'));
  const stateFile = path.join(userData, 'octo-state.json');

  fs.writeFileSync(
    stateFile,
    JSON.stringify({
      watchHistory: [
        {
          id: 'hist-1',
          url: 'https://www.tiktok.com/@luna/video/111',
          author: 'luna',
          title: 'Лунный кот прыгает',
          watchedAt: Date.now(),
        },
      ],
      library: {
        items: [
          {
            id: 'lib-1',
            url: 'https://www.tiktok.com/@chef/video/222',
            author: 'chef',
            title: 'Быстрый рецепт пасты',
            time: 75,
            note: 'проверить соус',
            savedAt: Date.now(),
          },
        ],
        queue: [],
        auto: false,
      },
      creatorNotes: {
        '@montage_pro': {
          note: 'Крутой переход под бит',
          tags: ['монтаж', 'референс'],
          updatedAt: Date.now(),
        },
      },
    }),
  );

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'главное окно',
    );
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );
    await expect(page.locator('#panelVersion')).toContainText('v');

    // Мокаем https://www.tiktok.com в общей сессии.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const ses = win.contentView.children[0].webContents.session;
      ses.protocol.handle('https', (req) => {
        const u = new URL(req.url);
        if (u.hostname === 'www.tiktok.com') {
          return new Response(
            `<!doctype html><html><head><title>TikTok — ${u.pathname}${u.search}</title></head><body>
              <main id="mockMain">
                <a id="creatorLink" href="/@creator_demo">@creator_demo</a>
                <a id="searchLink" href="/search?q=octo">Поиск</a>
              </main>
            </body></html>`,
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response('ok', { headers: { 'content-type': 'text/html; charset=utf-8' } });
      });
    });

    await site.goto('https://www.tiktok.com/foryou');
    await expect(page.locator('#tabstrip')).toBeHidden();

    // Помечаем живую страницу ленты, чтобы убедиться, что она не перезагружается.
    await site.evaluate(() => {
      window.__feedAlive = 'alive-marker';
    });

    // Клик по профилю автора из ленты открывает мини-вкладку поверх замороженной ленты.
    await site.click('#creatorLink');
    await expect(page.locator('#tabstrip')).toBeVisible();
    await expect(page.locator('#tabstripList .tabstrip-item')).toHaveCount(2);
    await expect(page.locator('#tabstripList .tabstrip-item').nth(1)).toHaveClass(/is-active/);
    await expect(page.locator('#tabstripList .tabstrip-item').nth(1)).toContainText(
      '@creator_demo',
    );

    const afterOpen = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const children = win.contentView.children;
      return {
        count: children.length,
        feedUrl: children[0]?.webContents.getURL(),
        tabUrl: children[1]?.webContents.getURL(),
        tabBoundsY: children[1]?.getBounds().y,
      };
    });
    expect(afterOpen.count).toBeGreaterThanOrEqual(2);
    expect(afterOpen.feedUrl).toBe('https://www.tiktok.com/foryou');
    expect(afterOpen.tabUrl).toBe('https://www.tiktok.com/@creator_demo');
    expect(afterOpen.tabBoundsY).toBeGreaterThan(70);
    expect(await site.evaluate(() => window.__feedAlive)).toBe('alive-marker');

    // Возврат к «Ленте» и закрытие вкладки оставляют /foryou живой и скрывают полосу вкладок.
    await page.locator('#tabstripList [data-tab-id="feed"]').click();
    await expect(page.locator('#tabstripList [data-tab-id="feed"]')).toHaveClass(/is-active/);
    expect(await site.evaluate(() => window.__feedAlive)).toBe('alive-marker');

    await page.locator('#tabstripList [data-tab-close]').click();
    await expect(page.locator('#tabstrip')).toBeHidden();
    expect(await site.evaluate(() => window.__feedAlive)).toBe('alive-marker');

    // Редирект на главную («Назад в TikTok») из вкладки Studio возвращает к «Ленте» без дублирующей вкладки.
    await page.evaluate(() =>
      window.octo.cmd('tabOpen', { url: 'https://www.tiktok.com/tiktokstudio/upload' }),
    );
    const studioPage = await waitForWindow(
      app,
      (candidate) => candidate.url().includes('/tiktokstudio/upload'),
      'вкладка Studio',
    );
    await expect(page.locator('#tabstripList .tabstrip-item')).toHaveCount(2);
    await expect(page.locator('#tabstripList .tabstrip-item').nth(1)).toHaveClass(/is-active/);

    await page.evaluate(() =>
      window.octo.cmd('tabOpen', { url: 'https://www.tiktok.com/?enter_from=tiktokstudio' }),
    );
    await expect(page.locator('#tabstripList .tabstrip-item')).toHaveCount(2);
    await expect(page.locator('#tabstripList [data-tab-id="feed"]')).toHaveClass(/is-active/);
    expect(await site.evaluate(() => window.__feedAlive)).toBe('alive-marker');

    // window.open('/foryou') из самой вкладки Studio тоже переводит в основную ленту без создания новой вкладки.
    await page.locator('#tabstripList .tabstrip-item').nth(1).click();
    await expect(page.locator('#tabstripList .tabstrip-item').nth(1)).toHaveClass(/is-active/);
    await studioPage.evaluate(() => {
      window.open('https://www.tiktok.com/foryou', '_blank');
    });
    await expect(page.locator('#tabstripList .tabstrip-item')).toHaveCount(2);
    await expect(page.locator('#tabstripList [data-tab-id="feed"]')).toHaveClass(/is-active/);
    expect(await site.evaluate(() => window.__feedAlive)).toBe('alive-marker');

    await page.locator('#tabstripList [data-tab-close]').click();
    await expect(page.locator('#tabstrip')).toBeHidden();

    // Единый омнибокс Ctrl+K: быстрый переход @quick_user по Shift+Enter во вкладке.
    await page.evaluate(() => window.octo.cmd('palette'));
    await expect(page.locator('#palette')).toBeVisible();
    await page.locator('#paletteInput').fill('@quick_user');
    await expect(page.locator('#paletteList')).toContainText('@quick_user');
    await page.locator('#paletteInput').press('Shift+Enter');
    await expect(page.locator('#palette')).toBeHidden();
    await expect(page.locator('#tabstrip')).toBeVisible();
    await expect(page.locator('#tabstripList .tabstrip-item').nth(1)).toContainText('@quick_user');

    // Закрытие активной вкладки через Ctrl+W (команда tabClose).
    await page.evaluate(() => window.octo.cmd('tabClose'));
    await expect(page.locator('#tabstrip')).toBeHidden();

    // Поиск в омнибоксе по заметкам к авторам, закладкам, истории и fallback-поиску.
    await page.evaluate(() => window.octo.cmd('palette'));
    await page.locator('#paletteInput').fill('монтаж');
    await expect(page.locator('#paletteList')).toContainText('@montage_pro');
    await expect(page.locator('#paletteList')).toContainText('Автор');

    await page.locator('#paletteInput').fill('пасты');
    await expect(page.locator('#paletteList')).toContainText('Быстрый рецепт пасты');
    await expect(page.locator('#paletteList')).toContainText('Закладка');

    await page.locator('#paletteInput').fill('лунный');
    await expect(page.locator('#paletteList')).toContainText('Лунный кот прыгает');
    await expect(page.locator('#paletteList')).toContainText('История');

    await page.locator('#paletteInput').fill('редкий запрос');
    await expect(page.locator('#paletteList')).toContainText('Искать в TikTok: «редкий запрос»');
    await page.evaluate(() => window.octo.cmd('palette'));

    // Переключатель «Не терять ленту» в настройках сохраняет feedTabs: false.
    await page.click('#btnPanel');
    await expect(page.locator('#panel')).toBeVisible();
    await page.click('[data-cat-head="page"]');
    await expect(page.locator('#rowFeedTabs')).toHaveAttribute('aria-checked', 'true');
    await page.click('#rowFeedTabs');
    await expect(page.locator('#rowFeedTabs')).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => readState(userData).feedTabs).toBe(false);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('мини-вкладка сохраняет MD3-дизайн и волновой ползунок плеера при фоновом открытии и активации', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-tab-seek-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'главное окно',
    );
    const feed = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'основная лента',
    );
    await expect(page.locator('#panelVersion')).toContainText('v');

    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const ses = win.contentView.children[0].webContents.session;
      ses.protocol.handle('https', (req) => {
        const u = new URL(req.url);
        if (u.hostname !== 'www.tiktok.com') return new Response('', { status: 404 });
        if (u.pathname.includes('/video/')) {
          return new Response(
            `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Video Tab</title>
              <style>
                body { margin: 0; background: #000; color: #fff; font-family: system-ui, sans-serif; }
                .DivItemContainerV2 { position: relative; width: 640px; height: 480px; margin: 16px auto; }
                .DivBasicPlayerWrapper { position: relative; width: 480px; height: 420px; background: #111; }
                video { width: 100%; height: 100%; display: block; }
                .DivPlayerProgressWrap { position: absolute; left: 0; right: 0; bottom: 50px; }
                .DivSeekBar { position: relative; width: 100%; height: 4px; cursor: pointer; }
                .DivSeekBarBackground { width: 100%; height: 100%; background: rgba(255,255,255,0.2); }
                .DivSeekBarProgress { width: 40%; height: 100%; background: #fe2c55; }
                .DivSeekBarCircle { position: absolute; left: 40%; top: -3px; width: 10px; height: 10px; }
                .DivVideoControlBottom { position: absolute; left: 0; right: 0; bottom: 0; height: 44px; display: flex; align-items: center; }
              </style></head><body>
              <div class="DivItemContainerV2">
                <div class="DivBasicPlayerWrapper">
                  <video id="tabVideo"></video>
                  <div class="DivPlayerProgressWrap">
                    <div class="DivSeekBar" id="seekBar">
                      <div class="DivSeekBarBackground"></div>
                      <div class="DivSeekBarProgress" id="seekFill"></div>
                      <div class="DivSeekBarCircle" id="seekDot"></div>
                    </div>
                  </div>
                  <div class="DivVideoControlBottom"><span>00:16 / 00:40</span></div>
                </div>
              </div>
              <script>
                (() => {
                  const v = document.getElementById('tabVideo');
                  Object.defineProperty(v, 'duration', { value: 40, configurable: true });
                  Object.defineProperty(v, 'currentTime', { value: 16, configurable: true });
                  Object.defineProperty(v, 'paused', { value: true, configurable: true });
                })();
              </script></body></html>`,
            { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response(
          '<!doctype html><html><head><title>TikTok Feed</title></head><body><main>Feed</main></body></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        );
      });
    });

    await feed.goto('https://www.tiktok.com/foryou');

    // Открываем видео в фоновой вкладке, затем переключаемся на неё.
    await page.evaluate(() =>
      window.octo.cmd('tabOpen', {
        url: 'https://www.tiktok.com/@creator_demo/video/555',
        background: true,
      }),
    );

    const tabPage = await waitForWindow(
      app,
      (candidate) => candidate.url().includes('/video/555'),
      'фоновая мини-вкладка',
    );
    await expect(page.locator('#tabstripList .tabstrip-item')).toHaveCount(2);
    await page.locator('#tabstripList .tabstrip-item').nth(1).click();

    await expect(tabPage.locator('#seekBar')).toHaveAttribute('data-octo-md3-seek-wave', '1');
    await expect(tabPage.locator('#seekBar .octo-md3-seek-canvas')).toBeVisible();
    await expect
      .poll(() =>
        tabPage.evaluate(() => ({
          fill: getComputedStyle(document.getElementById('seekFill')).opacity,
          dot: getComputedStyle(document.getElementById('seekDot')).opacity,
        })),
      )
      .toEqual({ fill: '0', dot: '0' });
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
