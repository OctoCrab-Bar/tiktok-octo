'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const {
  REGION_PRESETS,
  findPreset,
  listRegions,
  regionLabel,
} = require('../src/main/region-catalog');

async function waitForWindow(app, predicate, label) {
  let target = app.windows().find(predicate);
  for (let attempt = 0; attempt < 80 && !target; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    target = app.windows().find(predicate);
  }
  expect(target, `окно «${label}» не появилось`).toBeTruthy();
  return target;
}

function launch(userData) {
  return electron.launch({
    args: [path.join(__dirname, '..'), '--no-sandbox'],
    env: {
      ...process.env,
      OCTO_E2E: '1',
      OCTO_USER_DATA: userData,
      OCTO_HOME_URL: 'about:blank',
    },
  });
}

test('каталог регионов покрывает страны мира и переводится под язык интерфейса', () => {
  expect(REGION_PRESETS.length).toBeGreaterThan(200);
  expect(findPreset('jp')).toMatchObject({
    id: 'jp',
    locale: 'ja-JP',
    timezone: 'Asia/Tokyo',
  });
  expect(findPreset('kr')).toMatchObject({ id: 'kr', locale: 'ko-KR' });
  expect(findPreset('unknown-xx')).toEqual({ id: 'off', label: 'Не подменять' });

  for (const preset of REGION_PRESETS) {
    if (preset.id === 'off') continue;
    expect(preset.locale).toMatch(/^[a-z]{2,3}-[A-Z]{2}$/);
    expect(preset.acceptLanguage).toContain(preset.locale);
    expect(() => new Intl.DateTimeFormat('en-US', { timeZone: preset.timezone })).not.toThrow();
    expect(typeof preset.latitude).toBe('number');
    expect(typeof preset.longitude).toBe('number');
  }

  expect(regionLabel(findPreset('jp'), 'en-US')).toBe('Japan');
  expect(regionLabel(findPreset('jp'), 'ja-JP')).toBe('日本');
  const ruList = listRegions('ru-RU');
  expect(ruList[0]).toMatchObject({ id: 'off', label: 'Не подменять' });
  expect(ruList.some((item) => item.id === 'jp' && item.label === 'Япония')).toBe(true);
});

test('поиск в списке стран, заголовки/cookies и адаптация контекста TikTok', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-region-rec-'));
  let app;

  try {
    app = await launch(userData);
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

    await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const ses = win.contentView.children[0].webContents.session;
      ses.protocol.handle('https', (req) => {
        const u = new URL(req.url);
        if (u.hostname !== 'www.tiktok.com') {
          return new Response('ok', { headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        return new Response(
          `<!doctype html><html><head><title>TikTok</title></head><body>
            <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(
              {
                __DEFAULT_SCOPE__: {
                  'webapp.app-context': {
                    language: 'ru',
                    region: 'AM',
                    priorityRegion: 'AM',
                  },
                },
              },
            )}</script>
            <script>
              window.__octoObserved = (() => {
                const raw = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__').textContent;
                const parsed = JSON.parse(raw);
                return {
                  parsedRegion: parsed.__DEFAULT_SCOPE__['webapp.app-context'].region,
                  parsedPriority: parsed.__DEFAULT_SCOPE__['webapp.app-context'].priorityRegion,
                  lang: navigator.language,
                  tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
                  tzUndef: Intl.DateTimeFormat(undefined, { timeZone: undefined }).resolvedOptions().timeZone,
                  dateStr: new Date('2026-11-30T10:40:23.000Z').toString(),
                  offset: new Date('2026-11-30T10:40:23.000Z').getTimezoneOffset(),
                };
              })();
            </script>
          </body></html>`,
          { headers: { 'content-type': 'text/html; charset=utf-8' } },
        );
      });
    });

    // Пользователь выставил русский интерфейс сайта, а страну рекомендаций — Японию через поиск.
    await page.evaluate(() => window.octo.cmd('siteLanguage', 'ru'));
    await page.click('#btnPanel');
    await page.click('[data-cat-head="region"]');
    await page.click('.octo-select-trigger[data-for="regionSelect"]');
    const search = page.locator('#octoSelectMenu .octo-select-search');
    await expect(search).toBeVisible();
    await search.fill('япо');
    await page.locator('#octoSelectMenu .octo-select-opt[data-value="jp"]').click();
    await expect(page.locator('#regionSelect')).toHaveValue('jp');

    await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const wc = win.contentView.children[0].webContents;
      try {
        await wc.loadURL('https://www.tiktok.com/foryou');
      } catch (err) {
        // Смена региона запускает асинхронный reload() — если он совпал с loadURL,
        // страница всё равно догрузится на тот же адрес уже с новыми cookies.
        if (!String(err?.message || '').includes('ERR_ABORTED')) throw err;
      }
    });

    await expect
      .poll(async () => {
        try {
          return await site.evaluate(() => window.__octoObserved || null);
        } catch {
          return null;
        }
      })
      .toMatchObject({
        parsedRegion: 'JP',
        parsedPriority: 'JP',
        lang: 'ja-JP',
        tz: 'Asia/Tokyo',
        tzUndef: 'Asia/Tokyo',
        offset: -540,
      });

    const observed = await site.evaluate(() => window.__octoObserved);
    expect(observed.dateStr).toContain('GMT+0900');

    // Accept-Language остаётся японским для рекомендаций, а default_lang удерживает русский UI.
    const netState = await app.evaluate(async ({ session, Menu }) => {
      const ses = session.fromPartition('persist:octo-tiktok');
      const mod = process.getBuiltinModule('module').createRequire(`${process.cwd()}/package.json`);
      const region = mod('./src/main/region');
      const headers = { 'Accept-Language': 'en-US' };
      region.applyRequestHeaders({ requestHeaders: headers });
      const countryCookies = await ses.cookies.get({ name: 'store-country-code' });
      const langCookies = await ses.cookies.get({ name: 'default_lang' });
      const viewMenu = Menu.getApplicationMenu().items.find((item) => item.label === 'Вид');
      const regionMenu = viewMenu?.submenu?.items.find((item) => item.label === 'Регион');
      const subLabels = (regionMenu?.submenu?.items || []).map((item) => item.label);
      return {
        acceptLanguage: headers['Accept-Language'] || '',
        country: countryCookies.map((c) => c.value),
        lang: langCookies.map((c) => c.value),
        subLabels,
      };
    });
    expect(netState.acceptLanguage).toContain('ja-JP');
    expect(netState.country).toContain('jp');
    expect(netState.lang).toContain('ru');
    expect(netState.subLabels).toContain('Популярные');
    expect(netState.subLabels).toContain('Азия');

    // Выключение подмены очищает store-country-code.
    await page.selectOption('#regionSelect', 'off');
    await expect
      .poll(async () =>
        app.evaluate(async ({ session }) => {
          const cookies = await session
            .fromPartition('persist:octo-tiktok')
            .cookies.get({ name: 'store-country-code' });
          return cookies.length;
        }),
      )
      .toBe(0);
  } finally {
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
