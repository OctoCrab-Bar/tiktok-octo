'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { test, expect, _electron: electron } = require('@playwright/test');
const { createZip } = require('../src/main/plugins/zip');
const updater = require('../src/main/plugins/updater');

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

function makePack(files) {
  return createZip(
    Object.entries(files).map(([name, body]) => ({
      name,
      data: Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'),
    })),
  );
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function startServer(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        port: addr.port,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('unit: updater.js (JSON URL, GitHub Releases + sha256, resolveInstallUrl)', async () => {
  const pkgBytes = Buffer.from('dummy-package-data');
  const pkgHash = sha256Hex(pkgBytes);
  let srv;
  const prevApiBase = process.env.OCTO_GITHUB_API_BASE;

  try {
    srv = await startServer((req, res) => {
      if (req.url === '/feed.json') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            version: '2.1.0',
            url: `${srv.baseUrl}/pkg.octoplugin`,
            sha256: pkgHash,
            changelog: 'JSON release notes',
          }),
        );
        return;
      }
      if (req.url === '/repos/octomood/demo/releases/latest') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            tag_name: 'v1.4.0',
            body: 'GitHub release notes',
            assets: [
              {
                name: 'demo-1.4.0.octoplugin',
                size: pkgBytes.length,
                browser_download_url: `${srv.baseUrl}/pkg.octoplugin`,
              },
              {
                name: 'demo-1.4.0.octoplugin.sha256',
                size: 128,
                browser_download_url: `${srv.baseUrl}/pkg.sha256`,
              },
            ],
          }),
        );
        return;
      }
      if (req.url === '/pkg.sha256') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(`${pkgHash}  demo-1.4.0.octoplugin\n`);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    process.env.OCTO_GITHUB_API_BASE = srv.baseUrl;

    const jsonRel = await updater.checkRecordUpdate(
      {
        id: 'app.test.json',
        manifest: { update: { type: 'url', url: `${srv.baseUrl}/feed.json` } },
      },
      { allowLocal: true },
    );
    expect(jsonRel).toMatchObject({
      pluginId: 'app.test.json',
      version: '2.1.0',
      sha256: pkgHash,
      download: `${srv.baseUrl}/pkg.octoplugin`,
    });

    const ghRel = await updater.checkRecordUpdate(
      { id: 'app.test.gh', manifest: { update: { type: 'github', github: 'octomood/demo' } } },
      { allowLocal: true },
    );
    expect(ghRel).toMatchObject({
      pluginId: 'app.test.gh',
      version: '1.4.0',
      sha256: pkgHash,
      download: `${srv.baseUrl}/pkg.octoplugin`,
    });

    const resolvedRepo = await updater.resolveInstallUrl('octomood/demo', { allowLocal: true });
    expect(resolvedRepo.download).toBe(`${srv.baseUrl}/pkg.octoplugin`);
    expect(resolvedRepo.sha256).toBe(pkgHash);

    const resolvedDirect = await updater.resolveInstallUrl(`${srv.baseUrl}/direct.octoplugin`, {
      allowLocal: true,
    });
    expect(resolvedDirect.download).toBe(`${srv.baseUrl}/direct.octoplugin`);
  } finally {
    if (prevApiBase === undefined) delete process.env.OCTO_GITHUB_API_BASE;
    else process.env.OCTO_GITHUB_API_BASE = prevApiBase;
    await srv?.close();
  }
});

test('E2E: пакетная тихая загрузка >20 роликов, автообновление и UI/RPC Plugins 2.0', async () => {
  test.setTimeout(120_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-v2-e2e-'));
  const devDir = path.join(userData, 'dev-plugins');
  const dlSubdir = `e2e-batch-${Date.now()}`;
  fs.mkdirSync(devDir, { recursive: true });

  const mp4Bytes = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
    Buffer.from('mock-mp4-stream-payload'),
  ]);

  const v1Pkg = makePack({
    'plugin.json': JSON.stringify({
      id: 'app.octo.updemo',
      name: 'Up Demo',
      version: '1.0.0',
      apiVersion: 1,
      minAppVersion: '0.1.0',
      description: 'Update demo plugin',
      author: 'octo',
      license: 'MIT',
      main: 'index.js',
      permissions: ['page:css'],
      update: { github: 'octomood/updemo' },
    }),
    'index.js': 'console.log("updemo 1.0.0");',
  });

  const v11Pkg = makePack({
    'plugin.json': JSON.stringify({
      id: 'app.octo.updemo',
      name: 'Up Demo',
      version: '1.1.0',
      apiVersion: 1,
      minAppVersion: '0.1.0',
      description: 'Update demo plugin',
      author: 'octo',
      license: 'MIT',
      main: 'index.js',
      permissions: ['page:css'],
      update: { github: 'octomood/updemo' },
      changelog: 'Тихое обновление',
    }),
    'index.js': 'console.log("updemo 1.1.0");',
  });

  const v12Pkg = makePack({
    'plugin.json': JSON.stringify({
      id: 'app.octo.updemo',
      name: 'Up Demo',
      version: '1.2.0',
      apiVersion: 1,
      minAppVersion: '0.1.0',
      description: 'Update demo plugin',
      author: 'octo',
      license: 'MIT',
      main: 'index.js',
      permissions: ['page:css', 'network'],
      update: { github: 'octomood/updemo' },
      changelog: 'Требует сеть',
    }),
    'index.js': 'console.log("updemo 1.2.0");',
  });

  let releaseStage = '1.1.0';
  let srv;
  let app;
  let batchTargetDir = '';

  try {
    srv = await startServer((req, res) => {
      if (req.url === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body><div id="hero">ok</div></body></html>');
        return;
      }
      if (req.url.startsWith('/video/')) {
        res.writeHead(200, {
          'content-type': 'video/mp4',
          'content-length': String(mp4Bytes.length),
        });
        res.end(mp4Bytes);
        return;
      }
      if (req.url === '/pkg-1.0.0.octoplugin') {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        res.end(v1Pkg);
        return;
      }
      if (req.url === '/pkg-1.1.0.octoplugin') {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        res.end(v11Pkg);
        return;
      }
      if (req.url === '/pkg-1.2.0.octoplugin') {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        res.end(v12Pkg);
        return;
      }
      if (req.url === '/repos/octomood/updemo/releases/latest') {
        const tag = releaseStage === '1.2.0' ? 'v1.2.0' : 'v1.1.0';
        const buf = releaseStage === '1.2.0' ? v12Pkg : v11Pkg;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            tag_name: tag,
            body: releaseStage === '1.2.0' ? 'Требует сеть' : 'Тихое обновление',
            assets: [
              {
                name: `updemo-${releaseStage}.octoplugin`,
                size: buf.length,
                browser_download_url: `${srv.baseUrl}/pkg-${releaseStage}.octoplugin`,
              },
              {
                name: `updemo-${releaseStage}.octoplugin.sha256`,
                size: 90,
                browser_download_url: `${srv.baseUrl}/sha-${releaseStage}.txt`,
              },
            ],
          }),
        );
        return;
      }
      if (req.url === '/sha-1.1.0.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(`${sha256Hex(v11Pkg)}  updemo-1.1.0.octoplugin\n`);
        return;
      }
      if (req.url === '/sha-1.2.0.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end(`${sha256Hex(v12Pkg)}  updemo-1.2.0.octoplugin\n`);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    // Создаём dev-плагин для проверки batch download, conflictAction, contentScripts, RPC, панели и настроек 2.0.
    const demoDir = path.join(devDir, 'v2-demo');
    fs.mkdirSync(demoDir, { recursive: true });
    fs.writeFileSync(
      path.join(demoDir, 'plugin.json'),
      JSON.stringify({
        id: 'app.octo.v2demo',
        name: 'V2 Demo',
        version: '1.0.0',
        apiVersion: 1,
        minAppVersion: '0.1.0',
        description: 'Plugins 2.0 integration test',
        author: 'octo',
        license: 'MIT',
        main: 'index.js',
        permissions: ['downloads', 'page:script', 'page:css', 'ui:window'],
        contentScripts: [
          {
            id: 'cs-main',
            file: 'content.js',
            css: ['content.css'],
            matches: ['*'],
            target: 'page',
          },
        ],
        settings: [
          { key: 'sec_main', type: 'section', title: 'Основные параметры' },
          { key: 'enable_adv', type: 'boolean', title: 'Показать ползунок', default: true },
          {
            key: 'speed_pct',
            type: 'range',
            title: 'Скорость',
            min: 50,
            max: 200,
            step: 10,
            unit: '%',
            default: 100,
            showIf: { key: 'enable_adv', equals: true },
          },
          { key: 'tags_list', type: 'tags', title: 'Теги', maxItems: 5, default: ['one'] },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(demoDir, 'content.css'),
      '#hero { border-left: 4px solid rgb(255, 0, 128); }\n',
    );
    fs.writeFileSync(
      path.join(demoDir, 'content.js'),
      `
        document.documentElement.setAttribute('data-v2-cs', 'yes');
        octoBridge.onCleanup(() => {
          document.documentElement.setAttribute('data-v2-cleaned', 'yes');
        });
        octoBridge.invoke('hostEcho', { from: 'cs' }).then((res) => {
          document.documentElement.setAttribute('data-v2-rpc', String(res?.echo || ''));
        }).catch(() => {});
      `,
    );
    fs.writeFileSync(
      path.join(demoDir, 'runfile.js'),
      `return { ok: true, arg: args?.val, hadBridge: typeof octoBridge?.invoke === 'function' };`,
    );
    fs.writeFileSync(
      path.join(demoDir, 'panel.html'),
      `<!doctype html>
      <html>
        <head><link rel="stylesheet" href="__octo_ui.css" /></head>
        <body>
          <div class="octo-card" id="panelCard">
            <button class="octo-btn octo-btn--primary" id="panelBtn">Ok</button>
          </div>
          <script src="panel.js"></script>
        </body>
      </html>`,
    );
    fs.writeFileSync(
      path.join(demoDir, 'panel.js'),
      `
        octoPanel.handle('getPanelState', () => ({
          winId: octoPanel.windowId,
          settings: octoPanel.settings.get(),
        }));
        document.documentElement.dataset.panelReady = '1';
      `,
    );
    fs.writeFileSync(
      path.join(demoDir, 'index.js'),
      `
        'use strict';
        octo.onActivate(() => {
          console.log('v2demo-boot');
          octo.page.handle('hostEcho', (p) => ({ echo: 'reply-' + (p?.from || '') }));

          octo.commands.add({
            id: 'batch-dl',
            title: 'Run Batch',
            run: async () => {
              let invalidTokenBlocked = false;
              try {
                await octo.downloads.save({
                  filename: 'bad.txt',
                  dirToken: 'fake-token',
                  data: 'x',
                  silent: true,
                });
              } catch {
                invalidTokenBlocked = true;
              }
              const sContained = await octo.downloads.save({
                filename: 'contained.txt',
                subdir: '../' + ${JSON.stringify(dlSubdir)},
                data: 'safe',
                conflictAction: 'overwrite',
                silent: true,
              });
              const s1 = await octo.downloads.save({
                filename: 'note.txt',
                subdir: ${JSON.stringify(dlSubdir)},
                data: 'v1',
                conflictAction: 'overwrite',
                silent: true,
              });
              const sSkip = await octo.downloads.save({
                filename: 'note.txt',
                subdir: ${JSON.stringify(dlSubdir)},
                data: 'v2',
                conflictAction: 'skip',
                silent: true,
              });
              const items = Array.from({ length: 24 }, (_, i) => ({
                url: ${JSON.stringify(srv.baseUrl)} + '/video/' + (i + 1) + '.mp4',
                filename: 'clip-' + (i + 1) + '.mp4',
              }));
              const first = await octo.downloads.downloadBatch(items, {
                concurrency: 4,
                silent: true,
                subdir: ${JSON.stringify(dlSubdir)},
                conflictAction: 'skip',
              });
              const second = await octo.downloads.downloadBatch(items.slice(0, 2), {
                concurrency: 2,
                silent: true,
                subdir: ${JSON.stringify(dlSubdir)},
                conflictAction: 'skip',
              });
              const ex = await octo.downloads.exists('clip-1.mp4', { subdir: ${JSON.stringify(dlSubdir)} });
              const rf = await octo.page.runFile('runfile.js', { val: 77 });
              await octo.storage.set('batchReport', {
                invalidTokenBlocked,
                containedPath: sContained.path,
                saveOk: s1.state === 'completed',
                saveSkipped: sSkip.state === 'skipped',
                firstCompleted: first.completed,
                firstFailed: first.failed,
                secondSkipped: second.skipped,
                exists: ex,
                runFile: rf,
                perms: octo.permissions.list(),
                hasDownloads: octo.permissions.has('downloads'),
              });
            },
          });

          octo.commands.add({
            id: 'open-panel',
            title: 'Open Panel',
            run: async () => {
              await octo.ui.window.open({ id: 'main', file: 'panel.html', title: 'V2 Panel' });
            },
          });

          octo.commands.add({
            id: 'panel-rpc',
            title: 'Panel RPC',
            run: async () => {
              const res = await octo.ui.window.invoke('main', 'getPanelState');
              await octo.storage.set('panelRpc', res);
            },
          });
        });
      `,
    );

    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: srv.baseUrl,
        OCTO_PLUGIN_DEV_DIR: devDir,
        OCTO_GITHUB_API_BASE: srv.baseUrl,
      },
    });

    await app.firstWindow();
    const downloadsRoot = await app.evaluate(({ app: electronApp }) =>
      electronApp.getPath('downloads'),
    );
    batchTargetDir = path.join(downloadsRoot, dlSubdir);

    const page = await waitForWindow(app, (w) => w.url().startsWith('file://'), 'main window');
    const site = await waitForWindow(app, (w) => w.url().startsWith(srv.baseUrl), 'site view');
    await page.waitForLoadState('load');

    // 1. contentScripts + bidirectional RPC (octoBridge.invoke -> octo.page.handle)
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-v2-cs')))
      .toBe('yes');
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-v2-rpc')))
      .toBe('reply-cs');

    // 2. Batch downloads (>20 в минуту) + subdir + silent + skip + save conflictAction + runFile + permissions
    await page.evaluate(() => window.octo.cmd('plugins'));
    const hostWin = await waitForWindow(
      app,
      (w) => w.url().startsWith('octo-plugin://app.octo.v2demo/__octo_host.html'),
      'v2demo host',
    );
    expect(hostWin).toBeTruthy();

    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v2demo:batch-dl'));
    await expect
      .poll(() => hostWin.evaluate(() => window.octo.storage.get('batchReport')), {
        timeout: 25_000,
      })
      .toBeTruthy();

    const batchReport = await hostWin.evaluate(() => window.octo.storage.get('batchReport'));
    expect(batchReport).toMatchObject({
      invalidTokenBlocked: true,
      saveOk: true,
      saveSkipped: true,
      firstCompleted: 24,
      firstFailed: 0,
      secondSkipped: 2,
      runFile: { ok: true, arg: 77, hadBridge: true },
      hasDownloads: true,
    });
    expect(batchReport.containedPath.startsWith(batchTargetDir)).toBe(true);
    expect(batchReport.exists.exists).toBe(true);
    expect(batchReport.exists.size).toBe(mp4Bytes.length);

    // 3. Панельное окно (__octo_ui.css + octoPanel.invoke + settings)
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v2demo:open-panel'));
    const panelWin = await waitForWindow(
      app,
      (w) => w.url().startsWith('octo-plugin://app.octo.v2demo/panel.html'),
      'panel window',
    );
    await expect
      .poll(() =>
        panelWin.evaluate(() => {
          const btn = document.getElementById('panelBtn');
          return btn ? getComputedStyle(btn).borderRadius : '';
        }),
      )
      .toBe('999px');
    await expect
      .poll(() => panelWin.evaluate(() => document.documentElement.dataset.panelReady))
      .toBe('1');

    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v2demo:panel-rpc'));
    await expect
      .poll(() => hostWin.evaluate(() => window.octo.storage.get('panelRpc')))
      .toBeTruthy();
    const panelRpc = await hostWin.evaluate(() => window.octo.storage.get('panelRpc'));
    expect(panelRpc.winId).toBe('main');
    expect(panelRpc.settings.speed_pct).toBe(100);

    // 4. octoBridge.onCleanup срабатывает при reloadDev
    await page.evaluate(() => window.octoPlugins.action('reloadDev'));
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-v2-cleaned')))
      .toBe('yes');

    // 5. UI Менеджера: URL bar, Settings tab (developerMode), range/tags settings, logs clear
    await expect(page.locator('#pluginsPanel')).toBeVisible();
    await page.click('#btnInstallUrl');
    await expect(page.locator('#pluginsUrlBar')).toBeVisible();
    await page.fill('#pluginsUrlInput', `${srv.baseUrl}/pkg-1.0.0.octoplugin`);
    const urlInstallPromise = page.click('#btnInstallUrlSubmit');
    await expect(page.locator('#appDialog')).toBeVisible();
    await page.locator('#appDialogActions button', { hasText: 'Установить' }).click();
    await urlInstallPromise;
    await expect(page.locator('#appDialog')).toBeHidden();

    // Настройки 2.0 у V2 Demo: range, tags, reset
    await page.locator('[data-select-plugin="app.octo.v2demo"]').click();
    await page.locator('[data-detail-tab="settings"]').click();
    await expect(page.locator('.setting-section-title')).toHaveText('Основные параметры');
    await expect(page.locator('[data-range-value="app.octo.v2demo:speed_pct"]')).toHaveText(
      '100 %',
    );

    await page.fill('[data-tag-input="tags_list"]', 'two');
    await page.locator('[data-act="tagAdd"]').click();
    await expect(page.locator('.setting-tag-chip')).toHaveCount(2);

    await page.locator('[data-act="resetPluginSettings"]').click();
    await expect(page.locator('.setting-tag-chip')).toHaveCount(1);

    // Логи: очистка
    await page.locator('[data-detail-tab="logs"]').click();
    await expect(page.locator('pre[data-plugin-logs="app.octo.v2demo"]')).toContainText(
      'v2demo-boot',
    );
    await page.locator('[data-act="clearLogs"]').click();
    await expect(page.locator('pre[data-plugin-logs="app.octo.v2demo"]')).toContainText(
      'Логов пока нет',
    );

    // Вкладка Настройки менеджера: ширина inline-инпутов + developerMode + DevTools для обычного плагина + создание шаблона
    await page.click('#tabPluginsSettings');
    await expect(page.locator('#pluginsSettingsView')).toBeVisible();
    const inlineInputs = page.locator('#pluginsSettingsView .plugins-inline-add .text-input');
    await expect(inlineInputs).toHaveCount(2);
    for (let i = 0; i < 2; i += 1) {
      const box = await inlineInputs.nth(i).boundingBox();
      expect(box && box.width).toBeGreaterThan(250);
    }
    await page.locator('#pluginsSettingsView [data-key="developerMode"]').click();
    await page.click('#tabPluginsInstalled');
    await page.locator('[data-select-plugin="app.octo.updemo"]').click();
    await expect(
      page.locator('.plugin-detail-actions button', { hasText: 'DevTools' }),
    ).toBeVisible();

    const templateRoot = path.join(userData, 'tpl-root');
    fs.mkdirSync(templateRoot, { recursive: true });
    await app.evaluate(async ({ dialog }, targetRoot) => {
      globalThis.__origShowOpenDialogV2 = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [targetRoot] });
    }, templateRoot);
    let tplRes;
    try {
      tplRes = await page.evaluate(() =>
        window.octoPlugins.action('createPluginTemplate', { name: 'Template Test' }),
      );
    } finally {
      await app.evaluate(({ dialog }) => {
        if (globalThis.__origShowOpenDialogV2) {
          dialog.showOpenDialog = globalThis.__origShowOpenDialogV2;
          delete globalThis.__origShowOpenDialogV2;
        }
      });
    }
    expect(tplRes?.ok).toBe(true);
    const tplDir = path.join(templateRoot, 'template-test');
    expect(fs.existsSync(path.join(tplDir, 'plugin.json'))).toBe(true);
    expect(fs.existsSync(path.join(tplDir, 'main.js'))).toBe(true);
    expect(fs.existsSync(path.join(tplDir, 'panel.html'))).toBe(true);
    expect(fs.existsSync(path.join(tplDir, 'panel.js'))).toBe(true);
    const tplReady = await page.evaluate(() => window.octoPlugins.ready());
    const tplLoaded = tplReady?.state?.installed?.find((r) => r.id === 'template-test');
    expect(tplLoaded?.dev).toBe(true);
    expect(tplLoaded?.lastError).toBe('');

    // 6. Автообновление: тихое для 1.1.0 (права не меняются), SDK propose, и ожидание подтверждения для 1.2.0 (+network)
    await page.evaluate(() =>
      window.octoPlugins.action('checkUpdates', { auto: true, silent: true }),
    );
    await expect
      .poll(async () => {
        const res = await page.evaluate(() => window.octoPlugins.ready());
        return res?.state?.installed?.find((r) => r.id === 'app.octo.updemo')?.version;
      })
      .toBe('1.1.0');

    releaseStage = '1.2.0';
    await page.evaluate(() =>
      window.octoPlugins.action('checkUpdates', { auto: true, silent: true }),
    );
    await expect
      .poll(async () => {
        const res = await page.evaluate(() => window.octoPlugins.ready());
        return res?.state?.installed?.find((r) => r.id === 'app.octo.updemo')?.pendingUpdate;
      })
      .toBe('1.2.0');

    const updHost = await waitForWindow(
      app,
      (w) => w.url().startsWith('octo-plugin://app.octo.updemo/__octo_host.html'),
      'updemo host 1.1.0',
    );
    await updHost.evaluate(
      (pkgUrl) =>
        window.octo.updates.propose({
          version: '1.3.0',
          url: pkgUrl,
          changelog: 'SDK proposed',
        }),
      `${srv.baseUrl}/pkg-1.2.0.octoplugin`,
    );
    await expect
      .poll(async () => {
        const res = await page.evaluate(() => window.octoPlugins.ready());
        return res?.state?.installed?.find((r) => r.id === 'app.octo.updemo')?.update?.version;
      })
      .toBe('1.3.0');
    await page.evaluate(() =>
      window.octoPlugins.action('checkUpdates', { auto: true, silent: true }),
    );
    const finalReady = await page.evaluate(() => window.octoPlugins.ready());
    const updemo = finalReady?.state?.installed?.find((r) => r.id === 'app.octo.updemo');
    expect(updemo?.version).toBe('1.1.0');
    expect(updemo?.pendingUpdate).toBe('1.3.0');
  } finally {
    await app?.close();
    await srv?.close();
    fs.rmSync(userData, { recursive: true, force: true });
    if (batchTargetDir) fs.rmSync(batchTargetDir, { recursive: true, force: true });
  }
});
