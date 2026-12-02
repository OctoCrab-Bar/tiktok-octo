'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { createZip } = require('../src/main/plugins/zip');

/**
 * Плагины в живом Electron:
 *  • dev-плагин проходит манифест и аудит, запускается в скрытом хосте;
 *  • команда и строка панели появляются в интерфейсе и работают;
 *  • страница получает безопасный скрипт через изолированный мир;
 *  • отдельный менеджер открывается, показывает установленные и настройки.
 */

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

test('плагин, команды, панель и менеджер', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-plugins-'));
  const devDir = path.join(userData, 'dev-plugins');
  fs.mkdirSync(devDir, { recursive: true });
  fs.cpSync(
    path.join(__dirname, '..', 'plugins', 'examples', 'hello-octo'),
    path.join(devDir, 'hello'),
    {
      recursive: true,
    },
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
        OCTO_PLUGIN_DEV_DIR: devDir,
        OCTO_PLUGIN_REGISTRY_FILE: path.join(__dirname, '..', 'plugins', 'registry.json'),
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

    // Хост плагина — отдельное скрытое окно на octo-plugin://.
    const host = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith('octo-plugin://app.octo.hello/'),
      'хост плагина',
    );
    expect(host).toBeTruthy();

    // onPageReady выполняется в изолированном мире и ставит маркер в DOM.
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-octo-hello')))
      .toBe('1');

    // Панель функций: плагин виден, включён и добавил свою строку.
    await page.waitForLoadState('load');
    await page.click('#btnPanel');
    await expect(page.locator('#panel')).toBeVisible();
    await page.locator('[data-cat-head="plugins"]').click();
    await expect(page.locator('#panelPlugins')).toContainText('Hello octo');
    await expect(page.locator('#panelPlugins [data-plugin-toggle]')).toHaveAttribute(
      'aria-checked',
      'true',
    );

    const pluginRow = page
      .locator('#panelPluginActions .panel-row')
      .filter({ hasText: 'Посчитать видео' });
    await expect(pluginRow).toBeVisible();
    await pluginRow.click();
    await expect(page.locator('#pageTitle')).toContainText('Hello octo: Видео на странице: 0');

    // Команда из палитры/плагина идёт через общий диспетчер команд.
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.hello:hello'));
    await expect(page.locator('#pageTitle')).toContainText('Привет из плагина!');

    // Выключение плагина снимает строки и останавливает команды.
    await page.locator('#panelPlugins [data-plugin-toggle]').click();
    await expect(page.locator('#panelPlugins [data-plugin-toggle]')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await expect(page.locator('#panelPluginActions .panel-row')).toHaveCount(0);

    // Включение возвращает плагин без перезапуска приложения.
    await page.locator('#panelPlugins [data-plugin-toggle]').click();
    await expect(page.locator('#panelPluginActions .panel-row')).toHaveCount(1);

    // Быстрое меню показывает только активные плагины и их действия.
    await page.click('#btnPluginsActive');
    await expect(page.locator('#pluginsPopover')).toBeVisible();
    await expect(page.locator('#pluginsPopoverList')).toContainText('Hello octo');
    const quickRow = page
      .locator('#pluginsPopoverList .active-plugin-action')
      .filter({ hasText: 'Посчитать видео' });
    await expect(quickRow).toBeVisible();
    await quickRow.click();
    await expect(page.locator('#pageTitle')).toContainText('Hello octo: Видео на странице: 0');
    await page.click('#btnPluginsPopoverClose');
    await expect(page.locator('#popover')).toBeHidden();

    // Менеджер плагинов открывается оверлеем, как меню функций.
    await page.evaluate(() => window.octo.cmd('plugins'));
    const manager = page.locator('#pluginsPanel');
    await expect(manager).toBeVisible();

    // Каталог заменён ссылкой на Telegram-канал, кнопка уводит в него.
    await expect(manager.locator('[data-page="catalog"]')).toBeVisible();
    await expect(manager.locator('#telegramPanel')).toContainText('t.me/octo_plugins');
    await expect(manager.locator('#catalogList')).toHaveCount(0);

    await app.evaluate(({ shell }) => {
      global.__openedUrls = [];
      shell.openExternal = async (url) => {
        global.__openedUrls.push(url);
      };
    });
    await manager.locator('#btnTelegram').click();
    await expect
      .poll(() => app.evaluate(() => global.__openedUrls))
      .toEqual(['https://t.me/octo_plugins']);

    await manager.locator('[data-tab="installed"]').click();
    await expect(manager.locator('#installedList')).toContainText('Hello octo');
    await expect(manager.locator('#installedList')).toContainText('Скрипты на странице');
    await expect(manager.locator('#installedList')).toContainText('замечаний нет');
    await expect(manager.locator('#installedList .plugin-logs')).toContainText('активирован');
    await expect(manager.locator('#installedList')).toContainText('Хранилище:');
    await expect(manager.locator('#installedList')).toContainText('Команды: 1 из 64');

    await manager.locator('[data-tab="settings"]').click();
    // Пока в trusted-keys нет публичных ключей, строгий режим подписей скрыт и не включается.
    await expect(manager.locator('#rowRequireSignatures')).toBeHidden();
    await manager.evaluate(() =>
      window.octoPlugins.action('setSettings', { patch: { requireSignatures: true } }),
    );
    await expect(manager.locator('#switchRequireSignatures')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await expect(manager.locator('#rowRequireSignatures')).toBeHidden();

    await page.evaluate(() => {
      window.octoPlugins.action('close').catch(() => {});
    });
    await expect(manager).toBeHidden();

    // Встроенная документация работает офлайн и без публикации.
    await page.evaluate(() => window.octo.cmd('pluginDocs'));
    const docs = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/renderer/plugins-docs/index.html'),
      'встроенная документация',
    );
    await expect(docs.locator('h1')).toContainText('Плагины TikTok Octo');
    await docs.locator('.topnav a[href="publishing.html"]').click();
    await expect.poll(() => docs.url()).toContain('/renderer/plugins-docs/publishing.html');
    await expect(docs.locator('h1')).toContainText('Правила публикации плагинов');

    // Плагин под будущую версию приложения не устанавливается: иначе он висел
    // бы в списке включённым, а host.load() отказывал бы при каждом запуске.
    const tooNew = createZip(
      new Map([
        [
          'plugin.json',
          JSON.stringify({
            id: 'app.octo.too-new',
            name: 'Слишком новый',
            version: '1.0.0',
            apiVersion: 1,
            minAppVersion: '99.0.0',
            description: 'Плагин для будущей версии приложения',
            author: { name: 'octo' },
            license: 'MIT',
            main: 'index.js',
            permissions: ['page:css'],
          }),
        ],
        ['index.js', "octo.page.injectCSS('body { outline: 1px solid red; }');"],
        ['README.md', '# Too new'],
      ]),
    );
    const tooNewFile = path.join(userData, 'too-new.octoplugin');
    fs.writeFileSync(tooNewFile, tooNew);

    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, tooNewFile);

    await page.evaluate(() => window.octo.cmd('pluginInstallFile'));
    await expect(page.locator('#appDialog')).toBeVisible();
    await expect(page.locator('#appDialogTitle')).toContainText('99.0.0');
    await page.locator('#appDialogActions button').first().click();
    await expect(page.locator('#appDialog')).toBeHidden();
    const pluginsStateFile = path.join(userData, 'plugins-state.json');
    const savedPlugins = fs.existsSync(pluginsStateFile)
      ? fs.readFileSync(pluginsStateFile, 'utf8')
      : '';
    expect(savedPlugins).not.toContain('app.octo.too-new');
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('обновление файлом показывает смену издателя, новые права и хосты', async () => {
  test.setTimeout(60_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-plugin-update-'));
  const pack = (version, author, extra = {}) => {
    const file = path.join(userData, `trust-${version}.octoplugin`);
    fs.writeFileSync(
      file,
      createZip(
        new Map([
          [
            'plugin.json',
            JSON.stringify({
              id: 'app.octo.update-trust',
              name: 'Издатель',
              version,
              apiVersion: 1,
              minAppVersion: '0.5.0',
              description: 'Проверка обновления файлом',
              author: { name: author },
              license: 'MIT',
              main: 'index.js',
              permissions: ['page:css'],
              ...extra,
            }),
          ],
          ['index.js', "octo.page.injectCSS('body { outline: 1px solid red; }');"],
        ]),
      ),
    );
    return file;
  };
  const v1 = pack('1.0.0', 'octo');
  const v2 = pack('1.1.0', 'mallory', {
    permissions: ['page:css', 'network'],
    networkHosts: ['api.example.com'],
  });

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
    await waitForWindow(app, (candidate) => candidate.url() === 'about:blank', 'страница сайта');
    await page.waitForLoadState('load');
    await expect(page.locator('#titlebar')).toBeVisible();
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some(
            (w) => w.webContents.getURL().endsWith('/index.html') && w.isVisible(),
          ),
        ),
      )
      .toBe(true);

    const capturedDialogs = [];
    const install = async (file, buttonLabels) => {
      await app.evaluate(({ dialog }, picked) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
      }, file);
      const pending = page.evaluate(() => window.octoPlugins.action('installFile'));
      for (const label of buttonLabels) {
        await expect(page.locator('#appDialog')).toBeVisible();
        capturedDialogs.push({
          eyebrow: await page.locator('#appDialogEyebrow').textContent(),
          title: await page.locator('#appDialogTitle').textContent(),
          body: await page.locator('#appDialogBody').textContent(),
        });
        await page.locator('#appDialogActions button', { hasText: label }).click();
      }
      await expect(page.locator('#appDialog')).toBeHidden();
      return pending;
    };
    const savedVersion = () => {
      const file = path.join(userData, 'plugins-state.json');
      if (!fs.existsSync(file)) return '';
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      return saved.plugins?.['app.octo.update-trust']?.version || '';
    };

    expect(await install(v1, ['Установить'])).toMatchObject({ ok: true });
    expect(savedVersion()).toBe('1.0.0');

    // Чужой автор: сначала отдельное предупреждение, «Отмена» оставляет 1.0.0.
    capturedDialogs.length = 0;
    expect(await install(v2, ['Отмена'])).toMatchObject({ cancelled: true });
    expect(capturedDialogs).toHaveLength(1);
    expect(capturedDialogs[0].eyebrow).toBe('Другой издатель');
    expect(capturedDialogs[0].body).toContain('«mallory»');
    expect(capturedDialogs[0].body).toContain('не передадутся');
    expect(savedVersion()).toBe('1.0.0');

    // Согласие: второй диалог показывает новые права и хосты, данные не переходят.
    capturedDialogs.length = 0;
    expect(await install(v2, ['Продолжить без данных', 'Обновить'])).toMatchObject({ ok: true });
    expect(savedVersion()).toBe('1.1.0');
    expect(capturedDialogs).toHaveLength(2);
    expect(capturedDialogs[1].body).toContain('Обновление с версии 1.0.0 до 1.1.0.');
    expect(capturedDialogs[1].body).toContain('Издатель сменился');
    expect(capturedDialogs[1].body).toContain('Новые разрешения');
    expect(capturedDialogs[1].body).toContain('Новые сетевые хосты');
    expect(capturedDialogs[1].body).toContain('api.example.com');

    // Просмотр кода плагина доступен прямо в диалоге установки/обновления.
    const v3 = pack('1.2.0', 'mallory');
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
    }, v3);
    const installPending = page.evaluate(() => window.octoPlugins.action('installFile'));
    await expect(page.locator('#appDialog')).toBeVisible();
    await page.locator('#appDialogCodeToggle').click();
    await expect(page.locator('#appDialogCodeBody')).toBeVisible();
    await expect(page.locator('.app-dialog-code-view')).toContainText('octo.page.injectCSS');
    await page.locator('.app-dialog-code-tab', { hasText: 'plugin.json' }).click();
    await expect(page.locator('.app-dialog-code-view')).toContainText('"app.octo.update-trust"');
    await page.locator('#appDialogActions button', { hasText: 'Отмена' }).click();
    await expect(page.locator('#appDialog')).toBeHidden();
    expect(await installPending).toMatchObject({ cancelled: true });
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('установленные плагины сохраняют кнопки и стили после перезапуска при медленной загрузке страницы', async () => {
  test.setTimeout(120_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-plugin-restart-'));

  const makeZipFile = (filename, manifest, code) => {
    const file = path.join(userData, filename);
    fs.writeFileSync(
      file,
      createZip(
        new Map([
          ['plugin.json', JSON.stringify(manifest)],
          ['index.js', code],
        ]),
      ),
    );
    return file;
  };

  const alphaZip = makeZipFile(
    'alpha.octoplugin',
    {
      id: 'app.octo.alpha',
      name: 'Alpha plugin',
      version: '0.1.0',
      apiVersion: 1,
      minAppVersion: '0.5.0',
      description: 'Плагин с CSS, watch и page.run в onActivate',
      author: { name: 'octo' },
      license: 'MIT',
      main: 'index.js',
      permissions: ['page:css', 'page:script'],
    },
    `'use strict';
octo.onActivate(async () => {
  await octo.page.setCSS('alpha-named', 'body { border-top: 3px solid rgb(12, 34, 56); }');
  await octo.page.injectCSS('body { border-bottom: 4px solid rgb(65, 43, 21); }');
  await octo.page.watch('alpha-watch', '#watch-target', () => {});
  const title = await octo.page.run('return document.title;');
  await octo.ui.panelRow({
    id: 'alpha-row',
    label: 'Кнопка Alpha',
    run: () => octo.notify('alpha:' + title),
  });
  await octo.commands.add({
    id: 'alpha-cmd',
    title: 'Команда Alpha',
    run: () => octo.notify('cmd-alpha'),
  });
});
`,
  );

  const betaZip = makeZipFile(
    'beta.octoplugin',
    {
      id: 'app.octo.beta',
      name: 'Beta plugin',
      version: '0.1.0',
      apiVersion: 1,
      minAppVersion: '0.5.0',
      description: 'Плагин с однократной регистрацией в onPageReady',
      author: { name: 'octo' },
      license: 'MIT',
      main: 'index.js',
      permissions: ['page:script'],
    },
    `'use strict';
let readyOnce = false;
const seenUrls = [];
octo.onPageReady(async ({ url }) => {
  seenUrls.push(url);
  await octo.storage.set('seenUrls', seenUrls);
  if (readyOnce) return;
  readyOnce = true;
  await octo.ui.panelRow({
    id: 'beta-row',
    label: 'Кнопка Beta',
    run: () => octo.notify('beta-ok'),
  });
});
`,
  );

  let delayMs = 0;
  const server = http.createServer((_request, response) => {
    const send = () => {
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        connection: 'close',
      });
      response.end(
        '<!doctype html><html><head><title>Delayed Page</title></head><body><div id="watch-target">ok</div></body></html>',
      );
    };
    if (delayMs > 0) setTimeout(send, delayMs);
    else send();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const homeUrl = `http://127.0.0.1:${server.address().port}/@octo/video/1`;

  const launchApp = async () => {
    const instance = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: homeUrl,
      },
    });
    await instance.firstWindow();
    const page = await waitForWindow(
      instance,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка',
    );
    await page.waitForLoadState('load');
    await expect(page.locator('#titlebar')).toBeVisible();
    await expect
      .poll(() =>
        instance.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some(
            (w) => w.webContents.getURL().endsWith('/index.html') && w.isVisible(),
          ),
        ),
      )
      .toBe(true);
    return { instance, page };
  };

  let app;
  try {
    // 1. Установка обоих плагинов в первом запуске.
    const first = await launchApp();
    app = first.instance;

    for (const file of [alphaZip, betaZip]) {
      await app.evaluate(({ dialog }, picked) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
      }, file);
      const pending = first.page.evaluate(() => window.octoPlugins.action('installFile'));
      await expect(first.page.locator('#appDialog')).toBeVisible();
      await first.page.locator('#appDialogActions button', { hasText: 'Установить' }).click();
      await expect(first.page.locator('#appDialog')).toBeHidden();
      expect(await pending).toMatchObject({ ok: true });
    }

    await first.page.click('#btnPluginsActive');
    await expect(first.page.locator('#pluginsPopover')).toBeVisible();
    await expect(first.page.locator('#pluginsPopoverList')).toContainText('Кнопка Alpha');
    await expect(first.page.locator('#pluginsPopoverList')).toContainText('Кнопка Beta');
    await expect(first.page.locator('#pluginsPopoverList')).not.toContainText('Нет действий');

    await app.close();
    app = null;

    // 2. Перезапуск с задержкой ответа страницы: плагины стартуют раньше коммита view.
    delayMs = 600;
    const second = await launchApp();
    app = second.instance;

    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === homeUrl,
      'страница сайта',
    );
    await expect.poll(() => site.evaluate(() => document.title)).toBe('Delayed Page');

    await second.page.click('#btnPluginsActive');
    await expect(second.page.locator('#pluginsPopover')).toBeVisible();
    const list = second.page.locator('#pluginsPopoverList');
    await expect(list).toContainText('Alpha plugin');
    await expect(list).toContainText('Beta plugin');
    await expect(list).toContainText('Кнопка Alpha');
    await expect(list).toContainText('Команда Alpha');
    await expect(list).toContainText('Кнопка Beta');
    await expect(list).not.toContainText('Нет действий');
    await expect(list.locator('.is-error')).toHaveCount(0);

    await list.locator('.active-plugin-action', { hasText: 'Кнопка Alpha' }).click();
    await expect(second.page.locator('#pageTitle')).toContainText('alpha:Delayed Page');

    await list.locator('.active-plugin-action', { hasText: 'Кнопка Beta' }).click();
    await expect(second.page.locator('#pageTitle')).toContainText('beta-ok');

    await expect
      .poll(() =>
        site.evaluate(() => {
          const style = getComputedStyle(document.body);
          return `${style.borderTopColor}|${style.borderBottomColor}`;
        }),
      )
      .toBe('rgb(12, 34, 56)|rgb(65, 43, 21)');

    await app.close();
    app = null;

    const savedState = JSON.parse(
      fs.readFileSync(path.join(userData, 'plugins-state.json'), 'utf8'),
    );
    const seenUrls = savedState.plugins?.['app.octo.beta']?.storage?.seenUrls || [];
    expect(seenUrls.length).toBeGreaterThanOrEqual(1);
    expect(seenUrls.every((value) => typeof value === 'string' && value.length > 0)).toBe(true);

    // 3. В безопасном режиме меню активных плагинов показывает причину вместо «Нет действий».
    delayMs = 0;
    fs.writeFileSync(
      path.join(userData, 'resilience.json'),
      JSON.stringify({ running: true, failures: 1, safeMode: false }),
    );
    const third = await launchApp();
    app = third.instance;

    await third.page.click('#btnPluginsActive');
    await expect(third.page.locator('#pluginsPopover')).toBeVisible();
    await expect(third.page.locator('#pluginsPopoverList')).toContainText(
      'Безопасный режим: плагины и свой код отключены',
    );
    await expect(third.page.locator('#pluginsPopoverList')).not.toContainText('Нет действий');
  } finally {
    if (app) await app.close();
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
