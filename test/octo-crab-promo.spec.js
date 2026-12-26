'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

async function waitForWindow(app, predicate) {
  let page = app.windows().find(predicate);
  for (let attempt = 0; attempt < 60 && !page; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    page = app.windows().find(predicate);
  }
  return page;
}

function waitForFileWindow(app) {
  return waitForWindow(app, (candidate) => candidate.url().startsWith('file://'));
}

function readState(userData) {
  try {
    return JSON.parse(fs.readFileSync(path.join(userData, 'octo-state.json'), 'utf8'));
  } catch {
    return {};
  }
}

function launch(userData, extraEnv = {}) {
  return electron.launch({
    args: [path.join(__dirname, '..'), '--no-sandbox'],
    env: {
      ...process.env,
      OCTO_E2E: '1',
      OCTO_USER_DATA: userData,
      OCTO_HOME_URL: 'about:blank',
      ...extraEnv,
    },
  });
}

test('octo-crab promo: модалка при 1 запуске, сохранение, баннер и поиск в настройках', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-crab-promo-'));
  let app;

  try {
    // --- 1 запуск с флагом OCTO_CRAB_PROMO=1 ---
    app = await launch(userData, { OCTO_CRAB_PROMO: '1' });
    await app.firstWindow();
    const page = await waitForFileWindow(app);
    expect(page, 'окно с полосой заголовка не появилось').toBeTruthy();

    const modal = page.locator('#octoCrabModal');
    await expect(modal).toBeVisible();
    await expect(page.locator('#octoCrabTitle')).toContainText('Octo Crab');
    await expect(page.locator('#octoCrabHandleBtn')).toContainText('@tiktok_octo');
    await expect(page.locator('#octoCrabTelegramBtn')).toContainText('@tiktok_octo');

    // Иконка загружена корректно.
    const iconLoaded = await page.evaluate(() => {
      const img = document.querySelector('#octoCrabModal .octo-crab-icon');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    expect(iconLoaded).toBe(true);

    // Фокус находится внутри модалки и удерживается по Tab.
    const focusInside = await page.evaluate(() =>
      document.getElementById('octoCrabModal').contains(document.activeElement),
    );
    expect(focusInside).toBe(true);

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      const stillInside = await page.evaluate(() =>
        document.getElementById('octoCrabModal').contains(document.activeElement),
      );
      expect(stillInside).toBe(true);
    }

    // Закрытие по кнопке «Позже» скрывает окно и сохраняет octoCrabPromoSeen.
    await page.click('#octoCrabLaterBtn');
    await expect(modal).toBeHidden();
    await expect.poll(() => readState(userData)).toMatchObject({ octoCrabPromoSeen: true });

    // Открытие настроек: виден баннер Octo Crab.
    await expect(page.locator('#panelVersion')).toContainText('v');
    await page.click('#btnPanel');
    await expect(page.locator('#panel')).toBeVisible();
    await expect(page.locator('#settingsOctoCrabBanner')).toBeVisible();

    const bannerIconLoaded = await page.evaluate(() => {
      const img = document.querySelector('#settingsOctoCrabBanner .octo-crab-banner-icon');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    expect(bannerIconLoaded).toBe(true);

    // Поиск скрывает баннер и находит строку #rowOctoCrabPromo в разделе «Приложение».
    await page.locator('#panelSearch').fill('Octo Crab');
    await expect(page.locator('#settingsOctoCrabBanner')).toBeHidden();
    await expect(page.locator('#rowOctoCrabPromo')).toBeVisible();
    await page.locator('#btnPanelSearchClear').click();
    await expect(page.locator('#settingsOctoCrabBanner')).toBeVisible();

    // Кнопка «Подробнее» открывает модалку поверх панели настроек.
    await page.click('#btnOctoCrabBannerOpen');
    await expect(modal).toBeVisible();
    const zIndexes = await page.evaluate(() => {
      const z = (sel) => Number(getComputedStyle(document.querySelector(sel)).zIndex) || 0;
      return { panel: z('#panel'), modal: z('#octoCrabModal') };
    });
    expect(zIndexes.modal).toBeGreaterThan(zIndexes.panel);

    // Закрытие по кнопке close оставляет настройки открытыми.
    await page.click('#octoCrabClose');
    await expect(modal).toBeHidden();
    await expect(page.locator('#panel')).toBeVisible();

    // Светлая тема + RTL: отсутствие горизонтального переполнения.
    await page.evaluate(() => {
      window.octo.cmd('themeMode', 'light');
      window.octo.cmd('language', 'ar');
    });
    await expect.poll(() => page.evaluate(() => document.documentElement.dir)).toBe('rtl');
    await page.click('#btnOctoCrabBannerOpen');
    await expect(modal).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(2);
    await page.click('#octoCrabClose');
    await expect(modal).toBeHidden();

    // Повторный запуск с octoCrabPromoSeen: true не открывает модалку автоматически.
    await app.close();
    app = await launch(userData);
    await app.firstWindow();
    const page2 = await waitForFileWindow(app);
    await expect(page2.locator('#titlebar')).toBeVisible();
    await expect(page2.locator('#octoCrabModal')).toBeHidden();
  } finally {
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('octo-crab promo: unit check persistence and shouldShow', () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-crab-unit-'));
  const electronId = require.resolve('electron');
  const modIds = [
    require.resolve('../src/main/logger'),
    require.resolve('../src/main/store'),
    require.resolve('../src/main/app-context'),
    require.resolve('../src/main/links'),
    require.resolve('../src/main/octo-crab'),
  ];
  const prevElectron = require.cache[electronId];
  const prevMods = modIds.map((id) => [id, require.cache[id]]);
  const prevE2E = process.env.OCTO_E2E;
  const prevForced = process.env.OCTO_CRAB_PROMO;

  delete process.env.OCTO_E2E;
  delete process.env.OCTO_CRAB_PROMO;

  const openedUrls = [];
  require.cache[electronId] = {
    id: electronId,
    filename: electronId,
    loaded: true,
    exports: {
      app: { getPath: () => userData, setBadgeCount: () => {}, getVersion: () => '4.0.4' },
      BrowserWindow: { getAllWindows: () => [] },
      shell: {
        openExternal: (url) => {
          openedUrls.push(url);
          return Promise.resolve();
        },
      },
    },
  };
  for (const id of modIds) delete require.cache[id];

  try {
    const octoCrab = require('../src/main/octo-crab');
    const { ctx } = require('../src/main/app-context');
    const { readState: readDiskState } = require('../src/main/store');

    ctx.welcome = { open: false, done: true, mutedByUs: false, muteTouched: false };
    octoCrab.sync();
    expect(ctx.octoCrabPromo).toEqual({ open: true, seen: false });

    // Если открыт мастер настройки, анонс ждёт его завершения.
    ctx.welcome.open = true;
    octoCrab.sync();
    expect(ctx.octoCrabPromo).toEqual({ open: false, seen: false });

    ctx.welcome.open = false;
    octoCrab.maybeShowAfterWelcome();
    expect(ctx.octoCrabPromo.open).toBe(true);

    octoCrab.openTelegram();
    expect(openedUrls).toEqual(['https://t.me/tiktok_octo']);
    expect(ctx.octoCrabPromo).toEqual({ open: false, seen: true });
    expect(readDiskState().octoCrabPromoSeen).toBe(true);

    octoCrab.sync();
    expect(ctx.octoCrabPromo).toEqual({ open: false, seen: true });
  } finally {
    if (prevE2E === undefined) delete process.env.OCTO_E2E;
    else process.env.OCTO_E2E = prevE2E;
    if (prevForced === undefined) delete process.env.OCTO_CRAB_PROMO;
    else process.env.OCTO_CRAB_PROMO = prevForced;
    for (const [id, prev] of prevMods) {
      if (prev) require.cache[id] = prev;
      else delete require.cache[id];
    }
    if (prevElectron) require.cache[electronId] = prevElectron;
    else delete require.cache[electronId];
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
