'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

async function waitForWindow(app, predicate) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('окно не появилось');
}

function readState(userData) {
  try {
    return JSON.parse(fs.readFileSync(path.join(userData, 'octo-state.json'), 'utf8'));
  } catch {
    return {};
  }
}

async function launch(userData) {
  const app = await electron.launch({
    args: [path.join(__dirname, '..'), '--no-sandbox'],
    env: {
      ...process.env,
      OCTO_E2E: '1',
      OCTO_USER_DATA: userData,
      OCTO_HOME_URL: 'about:blank',
    },
  });
  await app.firstWindow();
  const page = await waitForWindow(app, (candidate) => candidate.url().startsWith('file://'));
  const site = await waitForWindow(app, (candidate) => candidate.url() === 'about:blank');
  await expect(page.locator('#panelVersion')).toContainText('v');
  return { app, page, site };
}

async function viewMetrics(app) {
  return app.evaluate(
    (_electron, modPath) => {
      const req =
        process.mainModule?.require || process.getBuiltinModule('module').createRequire(modPath);
      const { ctx } = req(modPath);
      const bounds = ctx.view?.getBounds();
      const [, winH] = ctx.win.getContentSize();
      return { y: bounds?.y ?? -1, height: bounds?.height ?? 0, winH };
    },
    path.join(__dirname, '..', 'src', 'main', 'app-context'),
  );
}

test('верхняя полоса скрывается по F9, уступает поиску и сохраняется', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-topbar-'));
  let app;

  try {
    let page;
    let site;
    ({ app, page, site } = await launch(userData));

    await expect(page.locator('#titlebar')).toBeVisible();
    await expect.poll(() => viewMetrics(app).then((m) => m.y)).toBeGreaterThan(0);

    // Скрытие по горячей клавише с фокусом на сайте (через rawKeyDown → before-input-event).
    const cdp = await site.context().newCDPSession(site);
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'F9',
      code: 'F9',
      windowsVirtualKeyCode: 120,
      nativeVirtualKeyCode: 120,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'F9',
      code: 'F9',
      windowsVirtualKeyCode: 120,
      nativeVirtualKeyCode: 120,
    });
    await expect(page.locator('#titlebar')).toBeHidden();
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--chrome-h').trim(),
        ),
      )
      .toBe('0px');
    await expect.poll(() => viewMetrics(app)).toMatchObject({ y: 0 });
    await expect.poll(() => readState(userData).topbarHidden).toBe(true);

    // Поиск по странице при скрытой полосе сдвигает контент и возвращает y=0 после Esc.
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'f',
      code: 'KeyF',
      modifiers: 2,
      windowsVirtualKeyCode: 70,
      nativeVirtualKeyCode: 70,
    });
    await expect(page.locator('#findbar')).toBeVisible();
    await expect.poll(() => viewMetrics(app).then((m) => m.y)).toBeGreaterThan(0);
    await page.locator('#btnFindClose').click();
    await expect(page.locator('#findbar')).toBeHidden();
    await expect.poll(() => viewMetrics(app).then((m) => m.y)).toBe(0);

    // После перезапуска полоса остаётся скрытой, а вернуть её можно из настроек.
    await app.close();
    app = null;

    ({ app, page } = await launch(userData));
    await expect(page.locator('#titlebar')).toBeHidden();
    await expect.poll(() => viewMetrics(app).then((m) => m.y)).toBe(0);

    await expect(page.locator('#btnSideNavOctoSettings')).toBeVisible();
    await page.locator('#appSideNav [data-sidenav-quick="panel"]').click();
    await expect(page.locator('#panel')).toBeVisible();
    await expect(page.locator('#rowTopbarHidden')).toHaveAttribute('aria-checked', 'true');

    await page.locator('#rowTopbarHidden').click();
    await expect(page.locator('#rowTopbarHidden')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#titlebar')).toBeVisible();
    await expect(page.locator('#btnSideNavOctoSettings')).toBeHidden();
    await expect.poll(() => viewMetrics(app).then((m) => m.y)).toBeGreaterThan(0);
    await expect.poll(() => readState(userData).topbarHidden).toBe(false);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
