'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Окно обновления: предложение, фоновая загрузка, готовность и повтор.
 *
 * Сам updater с сетью не поднимаем: окно — отдельный слой, поэтому тест
 * подставляет состояние и проверяет кнопки через main. Реальный GitHub
 * Releases в тестах не трогаем.
 */

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

async function showUpdate(app, state) {
  await app.evaluate(({ app: electronApp }, next) => {
    const updateWindow = process.mainModule.require(
      `${electronApp.getAppPath()}/src/main/update-window.js`,
    );
    updateWindow.setHandlers({
      install() {
        global.__octoUpdateAction = 'install';
      },
      restart() {
        global.__octoUpdateAction = 'restart';
      },
    });
    updateWindow.show(next);
  }, state);
}

async function clickAndWaitForClose(page, selector) {
  const closed = page.waitForEvent('close');
  await page
    .locator(selector)
    .click()
    .catch((error) => {
      if (!page.isClosed()) throw error;
    });
  await closed;
}

test('окно обновления: предложение, загрузка и перезапуск', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-update-'));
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

    await showUpdate(app, { phase: 'available', version: '9.9.9', percent: 0 });
    let update = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/update.html'),
      'окно обновления',
    );

    await expect(update.locator('#updateTitle')).toHaveText('Обновление приложения');
    await expect(update.locator('#updateMessage')).toHaveText('Доступна версия 9.9.9');
    await expect(update.locator('#updateHint')).toHaveText(
      'Скачать обновление сейчас? Загрузка пойдёт в фоне.',
    );
    await expect(update.locator('#btnAction')).toHaveText('Обновить');
    await expect(update.locator('#btnLater')).toHaveText('Позже');
    await expect(update.locator('#updateProgress')).toBeHidden();

    // Кнопка обновления уходит в main: сам updater начинает фоновую загрузку.
    await update.locator('#btnAction').click();
    await expect.poll(() => app.evaluate(() => global.__octoUpdateAction)).toBe('install');

    await showUpdate(app, { phase: 'downloading', version: '9.9.9', percent: 42 });
    await expect(update.locator('#updateMessage')).toHaveText('Загрузка обновления…');
    await expect(update.locator('#updateHint')).toHaveText(
      'Загрузка идёт в фоне, окно можно закрыть.',
    );
    await expect(update.locator('#updateProgress')).toBeVisible();
    await expect(update.locator('#updateBar .md3-progress-canvas')).toBeVisible();
    await expect(update.locator('#updatePercent')).toHaveText('42 %');
    expect(await update.locator('#updateFill').evaluate((node) => node.style.width)).toBe('42%');
    await expect(update.locator('#btnAction')).toBeHidden();
    await expect(update.locator('#btnLater')).toHaveText('Скрыть');

    // Закрытие во время загрузки не отменяет её: окно откроется после установки.
    await clickAndWaitForClose(update, '#btnClose');
    await expect.poll(() => update.isClosed()).toBe(true);

    await showUpdate(app, { phase: 'ready', version: '9.9.9', percent: 100 });
    update = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/update.html'),
      'окно готового обновления',
    );

    await expect(update.locator('#updateMessage')).toHaveText('Обновление готово');
    await expect(update.locator('#updateHint')).toHaveText('Перезапустить приложение сейчас?');
    await expect(update.locator('#btnAction')).toHaveText('Перезапустить');
    await expect(update.locator('#updatePercent')).toHaveText('100 %');

    await update.locator('#btnAction').click();
    await expect.poll(() => app.evaluate(() => global.__octoUpdateAction)).toBe('restart');

    await showUpdate(app, { phase: 'error', version: '9.9.9', percent: 0 });
    await expect(update.locator('#updateMessage')).toHaveText('Не удалось скачать обновление');
    await expect(update.locator('#updateHint')).toHaveText(
      'Проверьте соединение и попробуйте ещё раз.',
    );
    await expect(update.locator('#btnAction')).toHaveText('Повторить');
    await expect(update.locator('#btnLater')).toHaveText('Закрыть');
    await expect(update.locator('#updateProgress')).toBeHidden();

    await clickAndWaitForClose(update, '#btnLater');
    await expect.poll(() => update.isClosed()).toBe(true);
  } finally {
    await app?.close();
  }
});

test('проверка обновлений отличает null (пакетный менеджер) от актуальной версии', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-update-null-'));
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
    await expect(page.locator('#panelVersion')).toContainText('v');

    await app.evaluate(async ({ app: electronApp }) => {
      const updates = process.mainModule.require(`${electronApp.getAppPath()}/src/main/updates.js`);
      await updates.checkNow({
        packaged: true,
        flatpak: false,
        autoUpdater: { checkForUpdates: async () => null },
      });
    });

    const expectedNullToast =
      process.platform === 'linux'
        ? 'Обновления приходят через пакетный менеджер'
        : 'Автообновление недоступно для этой сборки';
    await expect(page.locator('#pageTitle')).toHaveText(expectedNullToast);

    await app.evaluate(async ({ app: electronApp }) => {
      const updates = process.mainModule.require(`${electronApp.getAppPath()}/src/main/updates.js`);
      await updates.checkNow({
        packaged: true,
        flatpak: false,
        autoUpdater: {
          checkForUpdates: async () => ({ updateInfo: { version: electronApp.getVersion() } }),
        },
      });
    });
    await expect(page.locator('#pageTitle')).toHaveText('Обновлений нет');
  } finally {
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('бейдж DEV в окне обновления, applyUpdaterChannel и сохранение канала обновлений', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-update-channel-'));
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

    // Проверяем detectBuildChannel и критичный порядок allowDowngrade после сеттера channel.
    const channelChecks = await app.evaluate(({ app: electronApp }) => {
      const { applyUpdaterChannel, detectBuildChannel } = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/updates.js`,
      );
      const fakeUpdater = {
        _channel: 'latest',
        allowPrerelease: false,
        allowDowngrade: false,
        set channel(val) {
          this._channel = val;
          this.allowDowngrade = true;
        },
        get channel() {
          return this._channel;
        },
      };

      applyUpdaterChannel(fakeUpdater, 'dev', '2.5.1');
      const devState = {
        channel: fakeUpdater.channel,
        allowPrerelease: fakeUpdater.allowPrerelease,
        allowDowngrade: fakeUpdater.allowDowngrade,
      };

      applyUpdaterChannel(fakeUpdater, 'stable', '2.6.0-dev.12');
      const stableFromDev = {
        channel: fakeUpdater.channel,
        allowPrerelease: fakeUpdater.allowPrerelease,
        allowDowngrade: fakeUpdater.allowDowngrade,
      };

      applyUpdaterChannel(fakeUpdater, 'stable', '2.5.1');
      const stableFromStable = {
        allowDowngrade: fakeUpdater.allowDowngrade,
      };

      return {
        detectedStable: detectBuildChannel('2.5.1'),
        detectedDev: detectBuildChannel('2.6.0-dev.12'),
        devState,
        stableFromDev,
        stableFromStable,
      };
    });

    expect(channelChecks.detectedStable).toBe('stable');
    expect(channelChecks.detectedDev).toBe('dev');
    expect(channelChecks.devState).toEqual({
      channel: 'dev',
      allowPrerelease: true,
      allowDowngrade: false,
    });
    expect(channelChecks.stableFromDev).toEqual({
      channel: 'latest',
      allowPrerelease: false,
      allowDowngrade: true,
    });
    expect(channelChecks.stableFromStable.allowDowngrade).toBe(false);

    // Стабильное обновление скрывает бейдж DEV, dev-сборка показывает его.
    await showUpdate(app, { phase: 'available', version: '2.5.2', channel: 'stable', percent: 0 });
    const update = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/update.html'),
      'окно обновления',
    );
    await expect(update.locator('#updateChannelBadge')).toBeHidden();

    await showUpdate(app, {
      phase: 'available',
      version: '2.6.0-dev.5',
      channel: 'dev',
      percent: 0,
    });
    await expect(update.locator('#updateChannelBadge')).toBeVisible();
    await expect(update.locator('#updateChannelBadge')).toHaveText('DEV');
    await clickAndWaitForClose(update, '#btnLater');

    // Переключение канала в настройках сохраняется после перезапуска.
    if (await page.locator('#panel').evaluate((node) => node.hidden)) {
      await page.click('#btnPanel');
    }
    await page.click('[data-cat-head="app"]');
    await expect(page.locator('#updateChannelSelect')).toHaveValue('stable');
    await expect(page.locator('#updateChannelNote')).toBeHidden();
    await page.selectOption('#updateChannelSelect', 'dev');
    await expect(page.locator('#updateChannelSelect')).toHaveValue('dev');
    await expect(page.locator('#updateChannelNote')).toBeVisible();

    await app.close();
    app = null;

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
    const restarted = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'главное окно после перезапуска',
    );
    if (await restarted.locator('#panel').evaluate((node) => node.hidden)) {
      await restarted.click('#btnPanel');
    }
    await restarted.click('[data-cat-head="app"]');
    await expect(restarted.locator('#updateChannelSelect')).toHaveValue('dev');
    await expect(restarted.locator('#updateChannelNote')).toBeVisible();
  } finally {
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
