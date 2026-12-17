'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { createZip } = require('../src/main/plugins/zip');
const { waitForPluginHost } = require('./helpers/plugin-host');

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

    // Хост плагина — изолированный фрейм на octo-plugin://octo--host/__plugin/<id>/.
    const host = await waitForPluginHost(app, 'app.octo.hello', { label: 'хост плагина' });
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

    // Быстрое меню — узкая боковая панель справа без сдвига полосы и ленты.
    await page.click('#btnPluginsActive');
    await expect(page.locator('#popover')).toHaveClass(/is-plugins-drawer/);
    await expect(page.locator('#pluginsPopover')).toBeVisible();
    const drawerBox = await page.locator('#pluginsPopover').boundingBox();
    const chromeBox = await page.locator('#chrome').boundingBox();
    expect(drawerBox?.width).toBeLessThanOrEqual(360);
    expect(chromeBox?.height).toBeLessThanOrEqual(60);
    await expect(page.locator('#pluginsPopoverList')).toContainText('Hello octo');
    const quickRow = page
      .locator('#pluginsPopoverList .active-plugin-action')
      .filter({ hasText: 'Посчитать видео' });
    await expect(quickRow).toBeVisible();
    await quickRow.click();
    await expect(page.locator('#pageTitle')).toContainText('Hello octo: Видео на странице: 0');

    // Тумблер в быстрой панели выключает и включает плагин без перехода в менеджер.
    const quickSwitch = page.locator('[data-quick-plugin-toggle="app.octo.hello"]');
    await expect(quickSwitch).toHaveAttribute('aria-checked', 'true');
    await quickSwitch.click();
    await expect(quickSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(quickRow).toHaveCount(0);
    await quickSwitch.click();
    await expect(quickSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(quickRow).toBeVisible();

    await page.click('#btnPluginsPopoverClose');
    await expect(page.locator('#popover')).toBeHidden();

    // Менеджер плагинов открывается оверлеем сразу на списке установленных.
    await page.evaluate(() => window.octo.cmd('plugins'));
    const manager = page.locator('#pluginsPanel');
    await expect(manager).toBeVisible();

    // Кнопка Telegram-канала в шапке открывает t.me/octo_plugins.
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

    await expect(manager.locator('#installedList')).toContainText('Hello octo');
    await expect(manager.locator('#pluginDetail')).toContainText('Скрипты на странице');
    await expect(manager.locator('#pluginDetail')).toContainText('Хранилище:');
    await expect(manager.locator('#pluginDetail')).toContainText('Команды: 1 из 128');

    await manager.locator('[data-detail-tab="logs"]').click();
    await expect(manager.locator('#pluginDetail .plugin-logs')).toContainText('активирован');

    await expect(manager.locator('#rowRequireSignatures')).toHaveCount(0);
    await expect(manager.locator('#switchAllowUnsigned')).toHaveCount(0);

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

test('обновление файлом показывает новые права и хосты и сохраняет данные', async () => {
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

    // Короткий диалог обновления от любого автора: показывает новые права и хосты без блокировок.
    capturedDialogs.length = 0;
    expect(await install(v2, ['Обновить'])).toMatchObject({ ok: true });
    expect(savedVersion()).toBe('1.1.0');
    expect(capturedDialogs).toHaveLength(1);
    expect(capturedDialogs[0].body).toContain('Обновление с версии 1.0.0 до 1.1.0.');
    expect(capturedDialogs[0].body).toContain('Новые разрешения');
    expect(capturedDialogs[0].body).toContain('Новые сетевые хосты');
    expect(capturedDialogs[0].body).toContain('api.example.com');
    expect(capturedDialogs[0].body).not.toContain('Проверка безопасности');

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

    const savedStorage = JSON.parse(
      fs.readFileSync(path.join(userData, 'plugins', '.storage', 'app.octo.beta.json'), 'utf8'),
    );
    const seenUrls = savedStorage.seenUrls || [];
    expect(seenUrls.length).toBeGreaterThanOrEqual(1);
    expect(seenUrls.every((value) => typeof value === 'string' && value.length > 0)).toBe(true);
    const savedState = JSON.parse(
      fs.readFileSync(path.join(userData, 'plugins-state.json'), 'utf8'),
    );
    expect(Object.keys(savedState.plugins?.['app.octo.beta']?.storage || {})).toHaveLength(0);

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
    await expect(third.page.locator('#pluginsPopoverList .plugins-safe-banner')).toHaveCount(1);
    await expect(third.page.locator('[data-safe-mode-exit]')).toBeVisible();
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

test('плагин ставится без сканера и позволяет включать и отключать все разрешения в карточке', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-plugin-perms-'));
  const pkgFile = path.join(userData, 'flexible.octoplugin');
  fs.writeFileSync(
    pkgFile,
    createZip(
      new Map([
        [
          'plugin.json',
          JSON.stringify({
            id: 'app.octo.flexible',
            name: 'Flexible plugin',
            version: '1.0.0',
            apiVersion: 1,
            minAppVersion: '0.5.0',
            description: 'Проверка установки без сканера и управления разрешениями',
            author: { name: 'octo' },
            license: 'MIT',
            main: 'index.js',
            permissions: ['page:css', 'page:script'],
          }),
        ],
        [
          'index.js',
          `'use strict';
octo.onActivate(async () => {
  // Конструкции, которые раньше резал сканер (atob, innerHTML, img, незаявленный clipboard):
  const label = atob('Y2xpcC1vaw==');
  await octo.page.setCSS('flex-css', 'body { border-top: 4px solid rgb(10, 20, 30); }');
  await octo.commands.add({
    id: 'run-script',
    title: 'Run page script',
    run: async () => {
      try {
        const res = await octo.page.run(\`
          const box = document.createElement('div');
          box.id = 'flex-box';
          box.innerHTML = '<span>' + ${JSON.stringify('html-ok')} + '</span>';
          const img = document.createElement('img');
          img.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
          box.append(img);
          document.body.append(box);
          return box.querySelector('span')?.textContent || '';
        \`);
        octo.notify('script:' + res);
      } catch (err) {
        octo.notify('script-err:' + err.message);
      }
    },
  });
  await octo.commands.add({
    id: 'write-clip',
    title: 'Write clipboard',
    run: async () => {
      try {
        await octo.clipboard.write(label);
        octo.notify('clip:ok');
      } catch (err) {
        octo.notify('clip-err:' + err.message);
      }
    },
  });
});
`,
        ],
      ]),
    ),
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
      'полоса заголовка',
    );
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );
    await page.waitForLoadState('load');
    await expect(page.locator('#titlebar')).toBeVisible();

    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, pkgFile);
    const installPending = page.evaluate(() => window.octoPlugins.action('installFile'));
    await expect(page.locator('#appDialog')).toBeVisible();
    await page.locator('#appDialogActions button', { hasText: 'Установить' }).click();
    await expect(page.locator('#appDialog')).toBeHidden();
    expect(await installPending).toMatchObject({ ok: true });

    await expect
      .poll(() => site.evaluate(() => getComputedStyle(document.body).borderTopColor))
      .toBe('rgb(10, 20, 30)');

    // Открываем менеджер: плагин уже выбран слева, открываем вкладку «Разрешения».
    await page.evaluate(() => window.octo.cmd('plugins'));
    const manager = page.locator('#pluginsPanel');
    await expect(manager).toBeVisible();

    const listRow = manager.locator('.plugin-row').filter({ hasText: 'Flexible plugin' });
    await expect(listRow).toHaveCount(1);
    await expect(listRow).toBeVisible();
    await expect.poll(async () => (await listRow.boundingBox())?.height ?? 999).toBeLessThan(72);
    await listRow.locator('.plugin-row-btn').click();

    await manager.locator('[data-detail-tab="permissions"]').click();
    const detail = manager.locator('#pluginDetail');
    const permSwitch = (perm) => detail.locator(`[data-perm-toggle][data-perm="${perm}"]`);
    await expect(detail.locator('[data-perm-toggle]')).toHaveCount(24);
    const firstPermRow = detail.locator('.permission-toggle-row').first();
    await expect(firstPermRow).toBeVisible();
    await expect
      .poll(async () => (await firstPermRow.boundingBox())?.height ?? 999)
      .toBeLessThan(110);
    await expect(permSwitch('page:css')).toHaveAttribute('aria-checked', 'true');
    await expect(permSwitch('page:script')).toHaveAttribute('aria-checked', 'true');
    await expect(permSwitch('clipboard')).toHaveAttribute('aria-checked', 'false');

    // 1. Отключаем page:css — стиль пропадает со страницы сразу; включаем обратно — возвращается.
    await permSwitch('page:css').click();
    await expect(permSwitch('page:css')).toHaveAttribute('aria-checked', 'false');
    await expect
      .poll(() => site.evaluate(() => getComputedStyle(document.body).borderTopColor))
      .not.toBe('rgb(10, 20, 30)');
    await permSwitch('page:css').click();
    await expect(permSwitch('page:css')).toHaveAttribute('aria-checked', 'true');
    await expect
      .poll(() => site.evaluate(() => getComputedStyle(document.body).borderTopColor))
      .toBe('rgb(10, 20, 30)');

    // 2. Отключаем page:script — page.run запрещён; включаем — работает даже с innerHTML.
    await permSwitch('page:script').click();
    await expect(permSwitch('page:script')).toHaveAttribute('aria-checked', 'false');
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.flexible:run-script'));
    await expect(page.locator('#pageTitle')).toContainText('script-err:Нет разрешения page:script');

    await permSwitch('page:script').click();
    await expect(permSwitch('page:script')).toHaveAttribute('aria-checked', 'true');
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.flexible:run-script'));
    await expect(page.locator('#pageTitle')).toContainText('script:html-ok');

    // 3. Незаявленный в манифесте clipboard: выключен -> ошибка, включаем -> записывает в буфер.
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.flexible:write-clip'));
    await expect(page.locator('#pageTitle')).toContainText('clip-err:Нет разрешения clipboard');

    await permSwitch('clipboard').click();
    await expect(permSwitch('clipboard')).toHaveAttribute('aria-checked', 'true');
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.flexible:write-clip'));
    await expect(page.locator('#pageTitle')).toContainText('clip:ok');
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('clip-ok');

    // Проверяем сохранение переопределений в plugins-state.json.
    const savedBeforeReset = JSON.parse(
      fs.readFileSync(path.join(userData, 'plugins-state.json'), 'utf8'),
    );
    expect(savedBeforeReset.plugins['app.octo.flexible'].permissions).toContain('clipboard');
    expect(savedBeforeReset.plugins['app.octo.flexible'].permissionOverrides.clipboard).toBe(true);

    // 4. Сброс по умолчанию возвращает права к манифесту.
    await detail.locator('[data-act="resetPermissions"]').click();
    await expect(permSwitch('clipboard')).toHaveAttribute('aria-checked', 'false');
    await expect(detail.locator('[data-act="resetPermissions"]')).toHaveCount(0);
    const savedAfterReset = JSON.parse(
      fs.readFileSync(path.join(userData, 'plugins-state.json'), 'utf8'),
    );
    expect(savedAfterReset.plugins['app.octo.flexible'].permissions).toEqual([
      'page:css',
      'page:script',
    ]);
    expect(savedAfterReset.plugins['app.octo.flexible'].permissionOverrides).toEqual({});
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('библиотека плагинов: загрузка с сервера, поиск, установка и обновление по кнопке', async () => {
  test.setTimeout(90_000);
  const crypto = require('node:crypto');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-plugin-library-'));

  const buildPkg = (version, changelog) => {
    const buf = createZip(
      new Map([
        [
          'plugin.json',
          JSON.stringify({
            id: 'app.octo.lib-demo',
            name: 'Library Demo',
            version,
            apiVersion: 1,
            minAppVersion: '0.5.0',
            description: 'Тестовый плагин из библиотеки',
            author: { name: 'octo' },
            license: 'MIT',
            main: 'index.js',
            permissions: ['page:css'],
            changelog,
          }),
        ],
        [
          'index.js',
          `octo.page.setCSS('lib-demo', 'body { border-left: 2px solid rgb(1, 2, 3); }');`,
        ],
      ]),
    );
    return {
      buf,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      size: buf.length,
    };
  };

  const pkg1 = buildPkg('1.0.0', 'Первый релиз');
  const pkg2 = buildPkg('1.1.0', 'Улучшена рамка');
  let activeRelease = '1.0.0';
  const tinyPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

  const server = http.createServer((request, response) => {
    if (request.url === '/registry.json') {
      const pkg = activeRelease === '1.1.0' ? pkg2 : pkg1;
      const body = JSON.stringify({
        schema: 1,
        updatedAt: new Date().toISOString(),
        plugins: [
          {
            id: 'app.octo.lib-demo',
            name: 'Library Demo',
            author: { name: 'octo', url: '' },
            description: 'Тестовый плагин из библиотеки',
            homepage: '',
            source: '',
            license: 'MIT',
            categories: ['appearance'],
            icon: `data:image/png;base64,${tinyPngBase64}`,
            releases: [
              {
                version: activeRelease,
                minAppVersion: '0.5.0',
                download: `http://127.0.0.1:${server.address().port}/lib-demo-${activeRelease}.octoplugin`,
                sha256: pkg.sha256,
                size: pkg.size,
                publishedAt: new Date().toISOString(),
                changelog: activeRelease === '1.1.0' ? 'Улучшена рамка' : 'Первый релиз',
                permissions: ['page:css'],
                networkHosts: [],
              },
            ],
          },
        ],
      });
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      response.end(body);
      return;
    }
    if (request.url === '/lib-demo-1.0.0.octoplugin') {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(pkg1.buf);
      return;
    }
    if (request.url === '/lib-demo-1.1.0.octoplugin') {
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(pkg2.buf);
      return;
    }
    response.writeHead(404);
    response.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const registryUrl = `http://127.0.0.1:${server.address().port}/registry.json`;

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_PLUGIN_REGISTRY: registryUrl,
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

    await page.evaluate(() => window.octo.cmd('plugins'));
    const manager = page.locator('#pluginsPanel');
    await expect(manager).toBeVisible();
    await expect(manager.locator('#btnOpenLibraryEmpty')).toBeVisible();

    // Открываем категорию «Библиотека плагинов» из пустого экрана.
    await manager.locator('#btnOpenLibraryEmpty').click();
    await expect(manager.locator('#pluginsSidebarTitle')).toHaveText('Библиотека плагинов');
    await expect(manager.locator('#pluginsLibraryList')).toContainText('Library Demo');
    await expect(manager.locator('#pluginsLibraryList .plugin-row-icon img')).toHaveCount(1);
    await expect(manager.locator('#pluginsLibraryDetail .plugin-detail-icon img')).toHaveCount(1);
    await expect(manager.locator('#pluginsLibraryDetail')).toContainText('Первый релиз');

    // Поиск фильтрует список.
    await manager.locator('#pluginsLibrarySearch').fill('нет-такого');
    await expect(manager.locator('#pluginsLibrarySidebarEmpty')).toBeVisible();
    await manager.locator('#pluginsLibrarySearch').fill('');
    await expect(manager.locator('#pluginsLibraryList .plugin-row')).toHaveCount(1);

    // Установка по одной кнопке показывает окно прав и устанавливает плагин.
    await manager.locator('#pluginsLibraryDetail [data-act="libInstall"]').click();
    await expect(page.locator('#appDialog')).toBeVisible();
    await page.locator('#appDialogActions button', { hasText: 'Установить' }).click();
    await expect(page.locator('#appDialog')).toBeHidden();
    await expect(manager.locator('#badgeInstalled')).toHaveText('1');
    await expect(manager.locator('#pluginsLibraryDetail [data-act="openInstalled"]')).toBeVisible();

    // Выходит новая версия 1.1.0 -> обновляем список и нажимаем «Обновить до v1.1.0».
    activeRelease = '1.1.0';
    await manager.locator('#btnRefreshLibrary').click();
    await expect(manager.locator('#badgeLibraryUpdates')).toHaveText('1');
    await expect(manager.locator('#btnUpdateAll')).toBeVisible();
    await expect(manager.locator('#pluginsLibraryDetail [data-act="libUpdate"]')).toContainText(
      'Обновить до v1.1.0',
    );

    await manager.locator('#pluginsLibraryDetail [data-act="libUpdate"]').click();
    await expect(page.locator('#appDialog')).toBeVisible();
    await expect(page.locator('#appDialogBody')).toContainText(
      'Обновление с версии 1.0.0 до 1.1.0.',
    );
    await page.locator('#appDialogActions button', { hasText: 'Обновить' }).click();
    await expect(page.locator('#appDialog')).toBeHidden();

    await expect(manager.locator('#badgeLibraryUpdates')).toBeHidden();
    await manager.locator('#pluginsLibraryDetail [data-act="openInstalled"]').click();
    await expect(manager.locator('#pluginsSidebarTitle')).toHaveText('Установленные');
    await expect(manager.locator('#pluginDetail')).toContainText('v1.1.0');
  } finally {
    if (app) await app.close();
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
