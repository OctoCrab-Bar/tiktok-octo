'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test, expect, _electron: electron } = require('@playwright/test');

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

test('unit: parseReplyTemplate и mergeArchiveData объединяют данные без потерь', () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-unit-archive-'));
  try {
    const script = `
      const Module = require('node:module');
      const origLoad = Module._load;
      const ipcChannels = [];
      Module._load = function(request, parent, isMain) {
        if (request === 'electron') {
          return {
            app: {
              getPath: () => ${JSON.stringify(userData)},
              getVersion: () => '2.5.1',
              on: () => {},
            },
            BrowserWindow: { getAllWindows: () => [] },
            ipcMain: {
              on(ch) { ipcChannels.push(ch); },
              handle() {},
            },
            dialog: {},
          };
        }
        return origLoad.apply(this, arguments);
      };
      const replies = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'main', 'replies.js'))});
      const slashTokenRegisteredOnLoad = ipcChannels.includes('octo:slash-token');
      const archive = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'main', 'archive.js'))});

      const parsed = {
        explicit: replies.parseReplyTemplate('/привет Привет, чем помочь?'),
        colon: replies.parseReplyTemplate('/реквизиты: Карта 4242'),
        plain: replies.parseReplyTemplate('Спасибо за подписку!'),
      };

      const currentState = {
        player: { speed: 1.5, mono: false },
        replies: ['/привет Привет'],
        library: {
          items: [
            {
              id: 'b1',
              url: 'https://www.tiktok.com/@demo/video/111',
              author: 'demo',
              title: 'Существующий ролик',
              time: 10,
              note: 'Личная заметка',
              tags: ['Рецепты'],
              savedAt: 1000,
            },
          ],
          queue: ['b1'],
          auto: false,
        },
        creatorNotes: {
          '@alpha': { author: '@alpha', note: 'Оставляем', tags: ['монтаж'], updatedAt: 100 },
        },
        stats: {
          days: { '2026-12-01': { ms: 60000, videos: 5, authors: { alpha: 3 } } },
        },
      };

      const archiveData = {
        library: {
          items: [
            {
              id: 'b1-dup',
              url: 'https://www.tiktok.com/@demo/video/111?q=1',
              time: 10,
              note: 'Чужая заметка не должна затереть личную',
              tags: ['Монтаж'],
            },
            {
              id: 'b2',
              url: 'https://www.tiktok.com/@demo/video/222',
              author: 'demo',
              title: 'Новый из архива',
              time: 30,
              note: 'Важный переход',
              tags: ['Референсы', 'Монтаж'],
              savedAt: 2000,
            },
          ],
          queue: ['b1', 'b2'],
        },
        creatorNotes: {
          '@alpha': { note: 'Старая', tags: ['референсы'], updatedAt: 200 },
          '@beta': { note: 'Новый автор', tags: ['звук'], updatedAt: 300 },
        },
        history: [
          {
            id: 'h1',
            url: 'https://www.tiktok.com/@demo/video/333',
            author: 'demo',
            title: 'История 1',
            watchedAt: 5000,
          },
        ],
        stats: {
          days: { '2026-12-01': { ms: 90000, videos: 4, authors: { alpha: 4, beta: 2 } } },
        },
        settings: {
          player: { speed: 1, normalize: true },
          replies: ['/привет Привет', '/пока До встречи!'],
          feedTabs: false,
        },
      };

      const merged = archive.mergeArchiveData(currentState, archiveData);
      process.stdout.write(JSON.stringify({ parsed, merged, slashTokenRegisteredOnLoad }));
    `;

    const out = JSON.parse(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
    expect(out.slashTokenRegisteredOnLoad).toBe(true);
    expect(out.parsed.explicit).toMatchObject({
      slash: 'привет',
      alias: '/привет',
      text: 'Привет, чем помочь?',
    });
    expect(out.parsed.colon).toMatchObject({
      slash: 'реквизиты',
      alias: '/реквизиты',
      text: 'Карта 4242',
    });
    expect(out.parsed.plain).toMatchObject({
      slash: 'спасибо',
      alias: '/спасибо',
      text: 'Спасибо за подписку!',
    });

    const { patch, stats } = out.merged;
    expect(stats).toEqual({ bookmarksAdded: 1, notesAdded: 1, historyAdded: 1 });
    expect(patch.library.items).toHaveLength(2);
    expect(patch.library.items[0].note).toBe('Личная заметка');
    expect(patch.library.items[0].tags).toEqual(['Рецепты', 'Монтаж']);
    expect(patch.library.items[1].id).toBe('b2');
    expect(patch.library.queue).toEqual(['b1', 'b2']);
    expect(patch.creatorNotes['@alpha'].note).toBe('Оставляем');
    expect(patch.creatorNotes['@alpha'].tags).toEqual(['монтаж', 'референсы']);
    expect(patch.creatorNotes['@beta'].note).toBe('Новый автор');
    expect(patch.watchHistory).toHaveLength(1);
    expect(patch.stats.days['2026-12-01']).toEqual({
      ms: 90000,
      videos: 5,
      authors: { alpha: 4, beta: 2 },
    });
    // Существующая настройка скорости 1.5 сохраняется, а недостающий normalize: true подтягивается.
    expect(patch.player).toMatchObject({ speed: 1.5, mono: false, normalize: true });
    expect(patch.replies).toEqual(['/привет Привет', '/пока До встречи!']);
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('/slash-команды в чате: автоподсказка в textarea и contenteditable без преждевременной отправки', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Chat Slash Test</title>
      <style>
        body { margin: 0; padding: 120px 24px 24px; background: #141218; color: #fff; font-family: system-ui, sans-serif; }
        textarea, [contenteditable] { display: block; width: 320px; min-height: 40px; margin-bottom: 16px; padding: 8px; background: #222; color: #fff; border: 1px solid #555; }
      </style></head><body>
      <textarea id="taBox" aria-label="Сообщение"></textarea>
      <div id="ceBox" contenteditable="true" role="textbox" aria-label="Редактор чата"></div>
      <script>
        window.__submitted = 0;
        document.getElementById('taBox').addEventListener('keydown', (e) => {
          if (e.key === 'Enter') window.__submitted += 1;
        });
      </script></body></html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-slash-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
    });

    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка',
    );
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith(url),
      'страница чата',
    );

    await expect.poll(() => site.evaluate(() => typeof window.__octoSlashReplies)).toBe('object');

    await page.evaluate(() =>
      window.octo.cmd('repliesSet', '/привет Привет, чем помочь?\n/реквизиты: Карта 4242'),
    );

    // 1. Вводим /прив в textarea и нажимаем Enter — текст подставляется без отправки сообщения.
    await site.locator('#taBox').click();
    await site.locator('#taBox').pressSequentially('Добрый день /прив');
    const menu = site.locator('#octo-slash-menu');
    await expect(menu).toBeVisible();
    await expect(menu).toContainText('/привет');
    await expect(menu).toContainText('Привет, чем помочь?');

    await site.keyboard.press('Enter');
    await expect(menu).toBeHidden();
    await expect(site.locator('#taBox')).toHaveValue('Добрый день Привет, чем помочь?');
    expect(await site.evaluate(() => window.__submitted)).toBe(0);

    // 2. Вводим /рек в contenteditable и кликаем по пункту меню.
    await site.locator('#ceBox').click();
    await site.locator('#ceBox').pressSequentially('/рек');
    await expect(menu).toBeVisible();
    await expect(menu).toContainText('/реквизиты');
    await menu.locator('.octo-slash-item').first().dispatchEvent('mousedown');
    await expect(menu).toBeHidden();
    await expect(site.locator('#ceBox')).toHaveText('Карта 4242');
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

const TINY_WEBM = Buffer.from(
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHNTbuMU6uEElTDZ1OsggEa7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmpyrXsYMPQkBNgI1MYXZmNjMuMTYuMTAwV0GNTGF2ZjYzLjE2LjEwMBZUrmvIrgEAAAAAAAA/14EBc8WIQ4kv7FyejzKcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QCYloA4JCwgSC6gSCagQJVsIRVuYEBElTDZ9hzc6BjwIBnyJpFo4dFTkNPREVSRIeNTGF2ZjYzLjE2LjEwMHNzsmPAi2PFiEOJL+xcno8yZ8ihRaOHRU5DT0RFUkSHlExhdmM2My4yNC4xMDAgbGlidnB4H0O2dUJq54EAo72BAACA0AIAnQEqIAAgAABHCIWFiIWEiAICAnWqA/gCCCEIPQD+/00S//xYV/FhX8WFf/FhX/z8zu3F/OYAo5WBACgAsQEABRCsABgAGFgv9AAIcACjlYEAUACxAQAFEKwAGAAYWC/0AAhwAKOVgQB4ALEBAAUQrAAYABhYL/QACHAAo5WBAKAAsQEABRCsABgAGFgv9AAIcACjlYEAyACxAQAFEKwAGAAYWC/0AAhwAKOVgQDwALEBAAUQrAAYABhYL/QACHAAo5WBARgAsQEABRAQFGAAYWC/0AAhwACjlYEBQACxAQAFEKwAGAAYWC/0AAhwAKOVgQFoALEBAAUQrAAYABhYL/QACHAAo5WBAZAAsQEABRCsABgAGFgv9AAIcACjlYEBuACxAQAFEKwAGAAYWC/0AAhwAKOVgQHgALEBAAUQrAAYABhYL/QACHAAo5WBAggAsQEABRCsABgAGFgv9AAIcACjlYECMACxAQAFEKwAGAAYWC/0AAhwAKOVgQJYALEBAAUQrAAYABhYL/QACHAAo5WBAoAAsQEABRCsABgAGFgv9AAIcACjlYECqACxAQAFEKwAGAAYWC/0AAhwAKOVgQLQALEBAAUQEBRgAGFgv9AAIcAAo5WBAvgAsQEABRCsABgAGFgv9AAIcACjlYEDIACxAQAFEKwAGAAYWC/0AAhwAKOVgQNIALEBAAUQrAAYABhYL/QACHAAo5WBA3AAsQEABRCsABgAGFgv9AAIcACjlYEDmACxAQAFEKwAGAAYWC/0AAhwAKOVgQPAALEBAAUQrAAYABhYL/QACHAA',
  'base64',
);

test('библиотека: теги закладок, оффлайн-плеер и импорт «Моего архива» в режиме слияния', async () => {
  test.setTimeout(90_000);
  const archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-archive-dir-'));
  const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-offline-media-'));
  const userData1 = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-lib-src-'));
  const userData2 = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-lib-dst-'));

  const localVideoPath = path.join(mediaDir, 'saved-clip.webm');
  fs.writeFileSync(localVideoPath, TINY_WEBM);

  const videoData = fs.readFileSync(localVideoPath);
  const server = http.createServer((req, res) => {
    if (req.url === '/clip.webm') {
      res.writeHead(200, {
        'content-type': 'video/webm',
        'content-disposition': 'attachment; filename="saved-clip.webm"',
        'content-length': videoData.length,
      });
      res.end(videoData);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Цветокоррекция за минуту | TikTok</title></head><body>
      <video id="v"></video>
      <a id="dlLink" href="/clip.webm" download="saved-clip.webm">Download</a>
      <script>
        const v = document.getElementById('v');
        Object.defineProperty(v, 'duration', { value: 45, configurable: true });
        Object.defineProperty(v, 'currentTime', { value: 2, configurable: true });
        v.getBoundingClientRect = () => ({ width: 320, height: 480, top: 0, left: 0 });
      </script>
    </body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const pageUrl = `http://127.0.0.1:${server.address().port}/`;

  let app1;
  let app2;
  let exportedZip = '';

  try {
    app1 = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData1,
        OCTO_DOWNLOADS_DIR: mediaDir,
        OCTO_HOME_URL: pageUrl,
        OCTO_LIBRARY_URL: 'https://www.tiktok.com/@editor_pro/video/777001',
        OCTO_ARCHIVE_DIR: archiveDir,
      },
    });

    await app1.firstWindow();
    const page1 = await waitForWindow(
      app1,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка 1',
    );
    const site1 = await waitForWindow(
      app1,
      (candidate) => candidate.url().startsWith(pageUrl),
      'страница 1',
    );

    await page1.evaluate(() => window.octo.cmd('libraryAdd'));
    await page1.evaluate(() => window.octo.cmd('panel'));
    await expect(page1.locator('#panel')).toBeVisible();
    await page1.locator('[data-cat-head="library"]').click();

    const firstCard = page1.locator('#libraryList .library-item').first();
    await firstCard.locator('[data-library-note]').fill('Секретный LUT');
    await firstCard.locator('[data-library-note]').press('Tab');
    // Дожидаемся перерисовки списка после сохранения заметки, чтобы не потерять ввод тегов.
    await expect
      .poll(() =>
        app1.evaluate(
          ({ app }) =>
            process.mainModule.require(`${app.getAppPath()}/src/main/app-context.js`).ctx.library
              ?.items?.[0]?.note || '',
        ),
      )
      .toBe('Секретный LUT');
    await expect(firstCard.locator('[data-library-note]')).toHaveValue('Секретный LUT');
    await firstCard.locator('[data-library-tags]').fill('Монтаж, Референсы');
    await firstCard.locator('[data-library-tags]').press('Tab');

    await expect(firstCard.locator('.library-item-tags .library-tag')).toHaveCount(2);
    await expect(page1.locator('#libraryTagsBar')).toBeVisible();
    await expect(page1.locator('#libraryTagsBar')).toContainText('#Монтаж');
    await expect(page1.locator('#libraryTagsBar')).toContainText('#Референсы');

    // Поиск по заметке и по тегу + фильтр по коллекции в #libraryTagsBar.
    await page1.locator('#librarySearch').fill('LUT');
    await expect(page1.locator('#libraryList .library-item')).toHaveCount(1);
    await page1.locator('#librarySearch').fill('референсы');
    await expect(page1.locator('#libraryList .library-item')).toHaveCount(1);
    await page1.locator('#librarySearch').fill('несуществующий');
    await expect(page1.locator('#libraryList .library-item')).toHaveCount(0);
    await page1.locator('#librarySearch').fill('');

    // Скачиваем ролик через менеджер загрузок: он автоматически привязывается к закладке.
    await page1.evaluate(() => window.octo.cmd('downloadNamingAuto', true));
    await site1.locator('#dlLink').click();

    const offlineBtn = firstCard.locator('[data-library-offline]');
    await expect(offlineBtn).toBeVisible();
    await offlineBtn.click();

    const offlineWin = await waitForWindow(
      app1,
      (candidate) => candidate.url().includes('offline-player.html'),
      'окно оффлайн-плеера',
    );
    await expect(offlineWin.locator('#offlineTitle')).toContainText('Цветокоррекция за минуту');
    await expect(offlineWin.locator('#offlineNote')).toHaveText('Секретный LUT');
    await expect(offlineWin.locator('#offlineTags .library-tag')).toHaveCount(2);
    await expect
      .poll(() =>
        offlineWin.evaluate(() => {
          const v = document.getElementById('offlineVideo');
          return Boolean(v && v.src.startsWith('octo-media://play/') && v.readyState >= 1);
        }),
      )
      .toBe(true);

    // Экспорт «Моего архива» в ZIP.
    await page1.locator('[data-cmd="archiveExport"]').click();
    await expect
      .poll(() => fs.readdirSync(archiveDir).find((name) => name.endsWith('.zip')) || '')
      .not.toBe('');
    exportedZip = path.join(
      archiveDir,
      fs.readdirSync(archiveDir).find((name) => name.endsWith('.zip')),
    );

    await app1.close();
    app1 = null;

    // Второй профиль со своими существующими данными — импортируем архив в режиме слияния.
    fs.writeFileSync(
      path.join(userData2, 'octo-state.json'),
      JSON.stringify({
        library: {
          items: [
            {
              id: 'local-existing',
              url: 'https://www.tiktok.com/@chef/video/999002',
              author: 'chef',
              title: 'Существующий рецепт',
              time: 15,
              note: 'Оставить при слиянии',
              tags: ['Рецепты'],
              savedAt: Date.now(),
            },
          ],
          queue: [],
          auto: false,
        },
        creatorNotes: {
          '@chef': {
            author: '@chef',
            note: 'Своя заметка',
            tags: ['кухня'],
            updatedAt: Date.now(),
          },
        },
      }),
    );

    app2 = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData2,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app2.firstWindow();
    const page2 = await waitForWindow(
      app2,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка 2',
    );

    await page2.evaluate(
      (zipPath) => window.octo.cmd('archiveImport', { path: zipPath }),
      exportedZip,
    );
    await page2.locator('#btnPanel').click();
    await page2.locator('[data-cat-head="library"]').click();

    await expect(page2.locator('#libraryList .library-item')).toHaveCount(2);
    await expect(page2.locator('#libraryList')).toContainText('Существующий рецепт');
    await expect(page2.locator('#libraryList')).toContainText('Цветокоррекция за минуту');
    await expect(page2.locator('#libraryTagsBar')).toContainText('#Рецепты');
    await expect(page2.locator('#libraryTagsBar')).toContainText('#Монтаж');

    // Фильтруем по тегу #Монтаж — остаётся только импортированная закладка.
    await page2.locator('#libraryTagsBar [data-library-tag="монтаж"]').click();
    await expect(page2.locator('#libraryList .library-item')).toHaveCount(1);
    await expect(page2.locator('#libraryList')).toContainText('Цветокоррекция за минуту');
  } finally {
    if (app1) await app1.close();
    if (app2) await app2.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(archiveDir, { recursive: true, force: true });
    fs.rmSync(mediaDir, { recursive: true, force: true });
    fs.rmSync(userData1, { recursive: true, force: true });
    fs.rmSync(userData2, { recursive: true, force: true });
  }
});
