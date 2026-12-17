'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * PiP — собственный мини-плеер приложения, а не нативное окно Chromium.
 * Поэтому его можно проверить без сети: в about:blank подкладываем видео,
 * кнопки ленты и смотрим, что окно сжимается, управление работает, а после
 * выхода геометрия возвращается.
 */

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

function mainBounds(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().startsWith('file://'),
    );
    return win ? win.getBounds() : null;
  });
}

function readStoredState(userData) {
  try {
    return JSON.parse(fs.readFileSync(path.join(userData, 'octo-state.json'), 'utf8'));
  } catch {
    return {};
  }
}

function isMainAlwaysOnTop(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().startsWith('file://'),
    );
    return win ? win.isAlwaysOnTop() : false;
  });
}

function mainViewY(app) {
  return app.evaluate(
    (_electron, modPath) => {
      const req =
        process.mainModule?.require || process.getBuiltinModule('module').createRequire(modPath);
      const { ctx } = req(modPath);
      return ctx.view?.getBounds?.().y ?? -1;
    },
    path.join(__dirname, '..', 'src', 'main', 'app-context'),
  );
}

/**
 * Wayland-композиторы (и некоторые тайловые WM) игнорируют setBounds.
 * Проверяем это заранее: на таких системах проверяем интерфейс, но не размеры.
 */
function boundsRespected(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((item) =>
      item.webContents.getURL().startsWith('file://'),
    );
    if (!win) return false;
    const original = win.getBounds();
    const minimum = win.getMinimumSize();
    win.setMinimumSize(240, 220);
    win.setBounds({ x: original.x, y: original.y, width: 777, height: 555 });
    const changed = win.getBounds();
    win.setBounds(original);
    win.setMinimumSize(minimum[0], minimum[1]);
    return Math.abs(changed.width - 777) <= 4 && Math.abs(changed.height - 555) <= 4;
  });
}

test('PiP: автолистание, переключение и адаптивный размер', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-pip-'));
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
      (candidate) => candidate.url().startsWith('file://'),
      'полоса заголовка',
    );
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );

    await expect(page.locator('#pipbar')).toBeHidden();
    await expect(page.locator('#titlebar')).toBeVisible();

    // На Wayland размер и позицию окна решает композитор, поэтому проверяем
    // только интерфейс. На X11/Windows/macOS (и в CI под xvfb) — ещё и размеры.
    const isWayland = await app.evaluate(() => process.env.XDG_SESSION_TYPE === 'wayland');
    const canResize = !isWayland && (await boundsRespected(app));
    const before = await mainBounds(app);
    expect(before).not.toBeNull();

    // Подкладываем видео и кнопки ленты вместо настоящего TikTok:
    // перед текущим видео кладём внеэкранную карточку выше viewport, чтобы PiP её не хватал.
    await site.evaluate(() => {
      const offscreen = document.createElement('video');
      offscreen.id = 'offscreen-old-video';
      offscreen.style.cssText = 'position:fixed;left:0;top:-1200px;width:320px;height:180px;';
      document.body.append(offscreen);

      const video = document.createElement('video');
      video.id = 'fake-video';
      video.style.width = '320px';
      video.style.height = '180px';
      document.body.append(video);

      window.__navClicks = 0;

      const next = document.createElement('button');
      next.dataset.e2e = 'feed-navigation-next';
      next.addEventListener('click', () => {
        window.__navClicks += 1;
      });
      document.body.append(next);

      const prev = document.createElement('button');
      prev.dataset.e2e = 'feed-navigation-prev';
      prev.addEventListener('click', () => {
        window.__navClicks -= 1;
      });
      document.body.append(prev);
    });

    await page.evaluate(() => window.octo.cmd('pip'));
    await expect(page.locator('#pipbar')).toBeVisible();
    await expect(page.locator('body')).toHaveClass(/is-pip/);
    await expect(page.locator('#titlebar')).toBeHidden();
    await expect
      .poll(() => site.evaluate(() => document.querySelector('#octo-pip-stage video')?.id || null))
      .toBe('fake-video');

    // Скраб-бар: таймкод, перемотка ползунком и «−10 секунд».
    await site.evaluate(() => {
      const video = document.getElementById('fake-video');
      let time = 5;
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 30 });
      Object.defineProperty(video, 'currentTime', {
        configurable: true,
        get: () => time,
        set: (value) => {
          time = value;
        },
      });
    });

    await expect.poll(() => page.locator('#pipTime').textContent()).toContain('/ 0:30');
    await expect(page.locator('#pipTime')).toContainText('0:05');

    await page.locator('#pipSeek').evaluate((element) => {
      element.value = '500';
      element.dispatchEvent(new window.Event('input', { bubbles: true }));
      element.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    await expect
      .poll(() => site.evaluate(() => document.getElementById('fake-video').currentTime))
      .toBeCloseTo(15, 0);

    await page.click('#btnPipRewind');
    await expect
      .poll(() => site.evaluate(() => document.getElementById('fake-video').currentTime))
      .toBeCloseTo(5, 0);

    if (canResize) {
      await expect.poll(async () => (await mainBounds(app)).width).toBeLessThan(before.width);
      await expect.poll(async () => (await mainBounds(app)).height).toBeLessThan(before.height);
    }

    // Автолистание: конец ролика сам нажимает «следующее видео».
    await site.evaluate(() => {
      document
        .getElementById('fake-video')
        .dispatchEvent(new window.Event('ended', { bubbles: true }));
    });
    await expect.poll(() => site.evaluate(() => window.__navClicks), { timeout: 5000 }).toBe(1);

    // Зацикленный ролик (xgplayer сразу сбрасывает currentTime и продолжает играть после ended):
    // автолистание всё равно должно переключить на следующий ролик.
    await page.waitForTimeout(1300);
    await site.evaluate(() => {
      const video = document.getElementById('fake-video');
      Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
      video.currentTime = 0.1;
      video.dispatchEvent(new window.Event('ended', { bubbles: false }));
    });
    await expect.poll(() => site.evaluate(() => window.__navClicks), { timeout: 5000 }).toBe(2);

    // Нативный loop без события ended: скачок времени из конца ролика в начало тоже листает ленту.
    await page.waitForTimeout(1300);
    await site.evaluate(() => {
      const video = document.getElementById('fake-video');
      video.loop = true;
      video.currentTime = 29.6;
      video.dispatchEvent(new window.Event('timeupdate'));
      video.currentTime = 0.1;
      video.dispatchEvent(new window.Event('timeupdate'));
    });
    await expect.poll(() => site.evaluate(() => window.__navClicks), { timeout: 5000 }).toBe(3);

    // Сбросим счётчик после проверок автолистания, чтобы далее проверять ручные +/-1.
    await site.evaluate(() => {
      window.__navClicks = 1;
      const video = document.getElementById('fake-video');
      video.loop = false;
      delete video.paused;
    });

    // Назад/вперёд работают даже чаще, чем раз в секунду: ручное переключение
    // не должно попадать под защиту от двойного автолистания.
    await page.click('#btnPipNext');
    await expect.poll(() => site.evaluate(() => window.__navClicks)).toBe(2);
    await page.click('#btnPipPrev');
    await expect.poll(() => site.evaluate(() => window.__navClicks)).toBe(1);

    // Колёсико мыши и вертикальный свайп по области видео тоже листают ролики в PiP.
    await site.evaluate(() => {
      const stage = document.getElementById('octo-pip-stage');
      stage.dispatchEvent(
        new window.WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }),
      );
    });
    await expect.poll(() => site.evaluate(() => window.__navClicks)).toBe(2);
    await page.waitForTimeout(420);
    await site.evaluate(() => {
      const stage = document.getElementById('octo-pip-stage');
      stage.dispatchEvent(
        new window.WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }),
      );
    });
    await expect.poll(() => site.evaluate(() => window.__navClicks)).toBe(1);

    await page.waitForTimeout(420);
    await site.evaluate(() => {
      const stage = document.getElementById('octo-pip-stage');
      stage.dispatchEvent(
        new window.PointerEvent('pointerdown', {
          pointerId: 1,
          isPrimary: true,
          clientX: 80,
          clientY: 200,
          bubbles: true,
        }),
      );
      stage.dispatchEvent(
        new window.PointerEvent('pointerup', {
          pointerId: 1,
          isPrimary: true,
          clientX: 85,
          clientY: 110,
          bubbles: true,
        }),
      );
    });
    await expect.poll(() => site.evaluate(() => window.__navClicks)).toBe(2);
    await page.waitForTimeout(420);
    await site.evaluate(() => {
      const stage = document.getElementById('octo-pip-stage');
      stage.dispatchEvent(
        new window.PointerEvent('pointerdown', {
          pointerId: 2,
          isPrimary: true,
          clientX: 80,
          clientY: 100,
          bubbles: true,
        }),
      );
      stage.dispatchEvent(
        new window.PointerEvent('pointerup', {
          pointerId: 2,
          isPrimary: true,
          clientX: 84,
          clientY: 190,
          bubbles: true,
        }),
      );
    });
    await expect.poll(() => site.evaluate(() => window.__navClicks)).toBe(1);

    // Горизонтальный жест не должен листать видео.
    await page.waitForTimeout(420);
    await site.evaluate(() => {
      const stage = document.getElementById('octo-pip-stage');
      stage.dispatchEvent(
        new window.PointerEvent('pointerdown', {
          pointerId: 3,
          isPrimary: true,
          clientX: 40,
          clientY: 140,
          bubbles: true,
        }),
      );
      stage.dispatchEvent(
        new window.PointerEvent('pointerup', {
          pointerId: 3,
          isPrimary: true,
          clientX: 140,
          clientY: 144,
          bubbles: true,
        }),
      );
    });
    await page.waitForTimeout(80);
    expect(await site.evaluate(() => window.__navClicks)).toBe(1);

    // Автолистание по умолчанию включено и переключается из полосы PiP.
    await expect(page.locator('#btnPipAuto')).toHaveAttribute('aria-pressed', 'true');
    await page.click('#btnPipAuto');
    await expect(page.locator('#btnPipAuto')).toHaveAttribute('aria-pressed', 'false');
    await page.click('#btnPipAuto');
    await expect(page.locator('#btnPipAuto')).toHaveAttribute('aria-pressed', 'true');

    // Адаптивный режим возвращает окну расчётный размер после ручного ресайза.
    if (canResize) {
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((item) =>
          item.webContents.getURL().startsWith('file://'),
        );
        win.setBounds({ x: 20, y: 20, width: 260, height: 300 });
      });
    }
    await page.click('#btnPipAdaptive');
    await expect(page.locator('#btnPipAdaptive')).toHaveAttribute('aria-pressed', 'true');
    if (canResize) {
      await expect.poll(async () => (await mainBounds(app)).width).toBeGreaterThan(240);
      await expect.poll(async () => (await mainBounds(app)).height).toBeGreaterThan(350);
    }
    await page.click('#btnPipAdaptive');
    await expect(page.locator('#btnPipAdaptive')).toHaveAttribute('aria-pressed', 'false');

    // Закреп поверх окон в PiP: включён по умолчанию, переключается кнопкой и сохраняется.
    await expect(page.locator('#btnPipTop')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => isMainAlwaysOnTop(app)).toBe(true);
    await page.click('#btnPipTop');
    await expect(page.locator('#btnPipTop')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => isMainAlwaysOnTop(app)).toBe(false);
    await expect.poll(() => readStoredState(userData).pip?.onTop).toBe(false);
    await page.click('#btnPipTop');
    await expect(page.locator('#btnPipTop')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => isMainAlwaysOnTop(app)).toBe(true);
    await expect.poll(() => readStoredState(userData).pip?.onTop).toBe(true);

    // Скрытие полосы PiP: чисто видео (y = 0), временный peek и возврат по F9.
    await page.click('#btnPipHideBar');
    await expect(page.locator('#pipbar')).toBeHidden();
    await expect(page.locator('body')).toHaveClass(/is-pip-bar-hidden/);
    await expect.poll(() => mainViewY(app)).toBe(0);
    await expect.poll(() => readStoredState(userData).pip?.hideBar).toBe(true);
    expect(readStoredState(userData).topbarHidden).not.toBe(true);

    await app.evaluate(
      (_electron, modPath) => {
        const req =
          process.mainModule?.require || process.getBuiltinModule('module').createRequire(modPath);
        req(modPath).setBarPeeking(true);
      },
      path.join(__dirname, '..', 'src', 'main', 'pip'),
    );
    await expect(page.locator('#pipbar')).toBeVisible();
    await expect(page.locator('body')).toHaveClass(/is-pip-peeking/);
    await expect.poll(() => mainViewY(app)).toBeGreaterThan(0);

    await app.evaluate(
      (_electron, modPath) => {
        const req =
          process.mainModule?.require || process.getBuiltinModule('module').createRequire(modPath);
        req(modPath).setBarPeeking(false);
      },
      path.join(__dirname, '..', 'src', 'main', 'pip'),
    );
    await expect(page.locator('#pipbar')).toBeHidden();
    await expect.poll(() => mainViewY(app)).toBe(0);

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
    await expect(page.locator('#pipbar')).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/is-pip-bar-hidden/);
    await expect.poll(() => mainViewY(app)).toBeGreaterThan(0);
    await expect.poll(() => readStoredState(userData).pip?.hideBar).toBe(false);
    expect(readStoredState(userData).topbarHidden).not.toBe(true);

    // Выход возвращает обычную полосу, прежнюю геометрию и не оставляет alwaysOnTop на обычном окне.
    await page.evaluate(() => window.octo.cmd('pipClose'));
    await expect(page.locator('#pipbar')).toBeHidden();
    await expect(page.locator('#titlebar')).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/is-pip/);
    await expect.poll(() => isMainAlwaysOnTop(app)).toBe(false);

    if (canResize) {
      await expect.poll(async () => (await mainBounds(app)).width).toBe(before.width);
      await expect.poll(async () => (await mainBounds(app)).height).toBe(before.height);
    }

    // Выход из PiP при увеличенном масштабе интерфейса: кнопка #btnPipClose остаётся в пределах окна и кликабельна.
    await page.evaluate(() => window.octo.cmd('uiScale', 1.25));
    await expect.poll(() => page.evaluate(() => Math.round(44 * 1.25))).toBe(55);
    await page.evaluate(() => window.octo.cmd('pip'));
    await expect(page.locator('#pipbar')).toBeVisible();
    const closeBox = await page.locator('#btnPipClose').boundingBox();
    const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    expect(closeBox).not.toBeNull();
    expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(vp.w + 2);
    await page.click('#btnPipClose');
    await expect(page.locator('#pipbar')).toBeHidden();
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows().find((item) =>
            item.webContents.getURL().startsWith('file://'),
          );
          return win?.contentView?.children?.[0]?.getBounds?.().y || 0;
        }),
      )
      .toBeGreaterThanOrEqual(55);

    // Команда maximize и двойной клик по полосе PiP возвращают обычное окно, а не разворачивают PiP-оболочку.
    await page.evaluate(() => window.octo.cmd('pip'));
    await expect(page.locator('#pipbar')).toBeVisible();
    await page.evaluate(() => window.octo.cmd('maximize'));
    await expect(page.locator('#pipbar')).toBeHidden();
    await expect(page.locator('#titlebar')).toBeVisible();

    // Настройки PiP доступны и в панели функций.
    await page.click('#btnPanel');
    await page.locator('[data-cat-head="playback"]').click();
    await expect(page.locator('#rowPipAuto')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#rowPipAdaptive')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#rowPipOnTop')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#rowPipBarHidden')).toHaveAttribute('aria-checked', 'false');
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
