'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { waitForPluginHost } = require('./helpers/plugin-host');

/**
 * Глобальные возможности плагинов (v2):
 * - downloads.download / save / onChange + проверка HTTP-статуса, MIME, magic bytes и Referer
 * - page:network (getResources / onResource) и page:session (session.fetch)
 * - net.fetch (bytes/base64/json/HEAD, пустой networkHosts), storage.setMany/getAll, settings.set, assets
 * - page.run(code, args), двусторонний мост octoBridge <-> page.onMessage/postMessage, waitFor, getMediaInfo
 * - library, notes, history, capture.frame, playback (до 200%, EQ, picture), clipboard.readText/writeImage, app.getState
 * - ui.toolbar и песочное окно ui.window + живой отзыв разрешения ui:window
 */

const MP4_BODY = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
  Buffer.alloc(1024, 0x42),
]);

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

const MANIFEST = {
  id: 'app.octo.pro',
  name: 'Pro Plugin',
  version: '1.0.0',
  apiVersion: 1,
  minAppVersion: '0.5.0',
  description: 'Интеграционный тест расширенных API плагинов',
  author: { name: 'octo' },
  license: 'MIT',
  main: 'index.js',
  permissions: [
    'page:css',
    'page:script',
    'page:network',
    'page:session',
    'network',
    'playback',
    'downloads',
    'ui:window',
    'overlay',
    'capture',
    'library',
    'history',
    'clipboard',
    'clipboard:read',
  ],
  settings: [
    {
      key: 'mode',
      type: 'select',
      title: 'Режим',
      options: [
        { value: 'fast', label: 'Быстрый' },
        { value: 'full', label: 'Полный' },
      ],
      default: 'fast',
    },
  ],
};

const PANEL_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Pro Panel</title></head>
  <body>
    <h1 id="panelTitle">Ready</h1>
    <button id="btnPing" type="button">Ping</button>
    <script src="./panel.js"></script>
  </body>
</html>`;

const PANEL_JS = `'use strict';
octoPanel.onMessage((msg) => {
  if (msg && msg.text) {
    document.getElementById('panelTitle').textContent = msg.text;
  }
});
document.getElementById('btnPing').addEventListener('click', () => {
  octoPanel.postMessage({ fromPanel: true, winId: octoPanel.windowId });
});
`;

const PLUGIN_SOURCE = `'use strict';

let lastResult = null;
const events = {
  dlChanges: [],
  resources: [],
  pageMessages: [],
  windowMessages: [],
  toolbarClicks: 0,
};

octo.onActivate(async () => {
  octo.downloads.onChange((item) => {
    events.dlChanges.push({ id: item.id, state: item.state, status: item.status });
  });
  octo.page.onResource((item) => {
    events.resources.push({ url: item.url, kind: item.kind, mimeType: item.mimeType });
  });
  octo.page.onMessage('btn-click', async (data) => {
    events.pageMessages.push(data);
    await octo.page.postMessage('btn-ack', { ok: true, n: data.n });
  });
  octo.ui.window.onMessage((msg) => {
    events.windowMessages.push(msg);
  });

  await octo.ui.toolbar.add({
    id: 'pro-btn',
    title: 'Pro Action',
    icon: 'download',
    badge: '0',
    run: async () => {
      events.toolbarClicks += 1;
      await octo.ui.toolbar.update('pro-btn', {
        badge: String(events.toolbarClicks),
        active: true,
      });
    },
  });

  await octo.commands.add({
    id: 'run',
    title: 'Run Pro Action',
    run: async (spec) => {
      try {
        switch (spec.op) {
          case 'dlFail403': {
            try {
              await octo.downloads.download(spec.url, {
                filename: 'should-not-exist.mp4',
                expectedMime: 'video/',
                useSession: false,
                saveAs: false,
              });
              lastResult = { rejected: false };
            } catch (err) {
              lastResult = {
                rejected: true,
                status: err.status,
                mimeType: err.mimeType,
                message: err.message,
              };
            }
            break;
          }
          case 'dlFakeHtml': {
            try {
              await octo.downloads.download(spec.url, {
                filename: 'fake.mp4',
                expectedMime: 'video/',
                saveAs: false,
              });
              lastResult = { rejected: false };
            } catch (err) {
              lastResult = { rejected: true, message: err.message };
            }
            break;
          }
          case 'dlOk': {
            lastResult = await octo.downloads.download(spec.url, {
              filename: 'my-clip.mp4',
              expectedMime: 'video/',
              referer: 'https://www.tiktok.com/',
              saveAs: false,
            });
            break;
          }
          case 'dlSave': {
            lastResult = await octo.downloads.save({
              filename: 'meta.json',
              data: JSON.stringify({ saved: true }),
              mimeType: 'application/json',
              silent: true,
            });
            break;
          }
          case 'getResources': {
            lastResult = await octo.page.getResources({ kind: 'video' });
            break;
          }
          case 'sessionFetch': {
            const res = await octo.session.fetch(spec.url, { responseType: 'bytes' });
            lastResult = {
              status: res.status,
              size: res.size,
              isUint8: res.bytes instanceof Uint8Array,
              hasSetCookie: Boolean(res.headers['set-cookie']),
              headBytes: Array.from(res.bytes.slice(4, 8)),
            };
            break;
          }
          case 'netFetch': {
            const bin = await octo.net.fetch(spec.binUrl, { responseType: 'bytes' });
            const json = await octo.net.fetch(spec.jsonUrl, { responseType: 'json' });
            const head = await octo.net.fetch(spec.binUrl, { method: 'HEAD' });
            lastResult = {
              binIsUint8: bin.bytes instanceof Uint8Array,
              binSize: bin.size,
              jsonVal: json.json,
              headStatus: head.status,
              headSize: head.size,
            };
            break;
          }
          case 'storageSettingsAssets': {
            await octo.storage.setMany({ k1: 'v1', k2: 42 });
            const all = await octo.storage.getAll();
            const updatedSetting = await octo.settings.set('mode', 'full');
            const assetList = await octo.assets.list();
            const panelText = await octo.assets.read('panel.html', 'utf8');
            const assetUrl = octo.assets.url('panel.html');
            lastResult = {
              all,
              updatedSetting,
              currentSettings: octo.settings.get(),
              assetList,
              hasPanelHtml: panelText.includes('Pro Panel'),
              assetUrl,
            };
            break;
          }
          case 'pageBridgeAndWait': {
            await octo.page.run(
              \`const btn = document.createElement('button');
               btn.id = 'octo-bridge-btn';
               btn.textContent = args.label;
               octoBridge.on('btn-ack', (ack) => {
                 btn.setAttribute('data-ack', JSON.stringify(ack));
               });
               btn.addEventListener('click', () => {
                 octoBridge.emit('btn-click', { n: args.n });
               });
               document.body.appendChild(btn);
               setTimeout(() => {
                 const late = document.createElement('div');
                 late.id = 'late-node';
                 late.textContent = 'arrived';
                 document.body.appendChild(late);
               }, 150);\`,
              { label: 'Bridge', n: 42 },
            );
            const waited = await octo.page.waitFor('#late-node', { timeoutMs: 5000 });
            const media = await octo.page.getMediaInfo();
            lastResult = { waited, media };
            break;
          }
          case 'integrations': {
            const libItem = await octo.library.add({
              url: 'https://www.tiktok.com/@octo/video/7351234567890123456',
              author: '@octo',
              title: 'Clip',
              silent: true,
            });
            const libList = await octo.library.list();
            const note = await octo.notes.set('@octo', { note: 'Creator', tags: ['vfx'] });
            const hist = await octo.history.list({ limit: 10 });
            const frame = await octo.capture.frame({ format: 'png', encoding: 'bytes' });
            await octo.playback.setVolume(1.5);
            await octo.playback.setLoop(true);
            await octo.playback.setEqualizer('music');
            await octo.playback.setPicture({ brightness: 112, sharpness: 25 });
            const pb = await octo.playback.status();
            await octo.clipboard.write('pro-clip-text');
            const readBack = await octo.clipboard.readText();
            const imgRes = await octo.clipboard.writeImage(spec.pngBase64);
            const appState = await octo.app.getState();
            lastResult = {
              libCount: libList.items.length,
              libId: libItem.id,
              noteAuthor: note.author,
              histCount: hist.length,
              frameIsUint8: frame.bytes instanceof Uint8Array && frame.bytes.length > 0,
              pb,
              readBack,
              imgRes,
              appState,
            };
            break;
          }
          case 'openWindow': {
            const winRes = await octo.ui.window.open({
              id: 'panel',
              file: 'panel.html',
              title: 'Pro Panel Window',
              width: 420,
              height: 320,
            });
            await octo.ui.window.postMessage('panel', { text: 'Hello Panel' });
            lastResult = {
              winRes,
              isOpen: await octo.ui.window.isOpen('panel'),
              list: await octo.ui.window.list(),
            };
            break;
          }
          case 'postToPanel': {
            await octo.ui.window.postMessage('panel', { text: spec.text });
            lastResult = { ok: true };
            break;
          }
          case 'state': {
            lastResult = {
              events,
              isOpen: await octo.ui.window.isOpen('panel').catch(() => false),
            };
            break;
          }
          default:
            lastResult = { unknown: spec.op };
        }
      } catch (err) {
        lastResult = { error: err.message, status: err.status, mimeType: err.mimeType };
      }
      await octo.storage.set('lastResult', lastResult);
    },
  });
});
`;

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

async function startServer() {
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath === '/@octo/video/7351234567890123456') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': 'octo_sess=secret_token; Path=/; HttpOnly',
      });
      res.end(`<!doctype html>
<html>
  <head><title>@octo — Test | TikTok</title></head>
  <body>
    <div id="xgwrapper-7351234567890123456">
      <span data-e2e="browse-username">octo</span>
      <span data-e2e="browse-video-desc">Тестовый ролик #vfx</span>
      <a href="/@octo/video/7351234567890123456">clip</a>
      <video src="/media/clip.mp4" muted playsinline></video>
    </div>
  </body>
</html>`);
      return;
    }
    if (urlPath === '/media/clip.mp4') {
      const ref = String(req.headers.referer || '');
      const cookie = String(req.headers.cookie || '');
      if (
        !ref.startsWith('https://www.tiktok.com/') ||
        !cookie.includes('octo_sess=secret_token')
      ) {
        res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<html><body>403 Forbidden</body></html>');
        return;
      }
      res.writeHead(200, {
        'content-type': 'video/mp4',
        'content-length': MP4_BODY.length,
        'set-cookie': 'cdn_leak=must_not_expose; Path=/',
      });
      res.end(req.method === 'HEAD' ? undefined : MP4_BODY);
      return;
    }
    if (urlPath === '/media/fake-html.mp4') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end('<!DOCTYPE html><html><body>Access denied</body></html>');
      return;
    }
    if (urlPath === '/api/bin') {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': MP4_BODY.length,
      });
      res.end(req.method === 'HEAD' ? undefined : MP4_BODY);
      return;
    }
    if (urlPath === '/api/json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ hello: 'world', count: 7 }));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

test('прокачанные API плагинов: загрузки, page:network/session, мост, интеграции и окна', async () => {
  test.setTimeout(120_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-pro-'));
  const devDir = path.join(userData, 'dev-plugins');
  const pluginDir = path.join(devDir, 'pro-plugin');
  const downloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-pro-dl-'));
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify(MANIFEST, null, 2));
  fs.writeFileSync(path.join(pluginDir, 'index.js'), PLUGIN_SOURCE);
  fs.writeFileSync(path.join(pluginDir, 'panel.html'), PANEL_HTML);
  fs.writeFileSync(path.join(pluginDir, 'panel.js'), PANEL_JS);

  const { server, baseUrl } = await startServer();
  const pageUrl = `${baseUrl}/@octo/video/7351234567890123456`;
  const mp4Url = `${baseUrl}/media/clip.mp4`;
  const fakeHtmlUrl = `${baseUrl}/media/fake-html.mp4`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: pageUrl,
        OCTO_PLUGIN_DEV_DIR: devDir,
        OCTO_DOWNLOADS_DIR: downloadsDir,
      },
    });

    await app.firstWindow();
    const titleWin = await waitForWindow(
      app,
      (w) => w.url().endsWith('/index.html'),
      'полоса заголовка',
    );
    const siteWin = await waitForWindow(app, (w) => w.url() === pageUrl, 'сайт');
    const hostWin = await waitForPluginHost(app, 'app.octo.pro', { label: 'хост плагина' });
    await expect.poll(() => siteWin.evaluate(() => document.readyState === 'complete')).toBe(true);

    let seq = 0;
    const runOp = async (spec) => {
      seq += 1;
      const nonce = seq;
      await hostWin.evaluate(() => window.octo.storage.set('__nonce', null));
      await titleWin.evaluate(({ command, payload }) => window.octo.cmd(command, payload), {
        command: 'plugin:app.octo.pro:run',
        payload: spec,
      });
      let result = null;
      await expect
        .poll(
          async () => {
            const val = await hostWin.evaluate(async () => {
              const r = await window.octo.storage.get('lastResult');
              return r;
            });
            if (val !== null && nonce > 0) {
              result = val;
              return true;
            }
            return false;
          },
          { timeout: 15_000 },
        )
        .toBe(true);
      await hostWin.evaluate(() => window.octo.storage.set('lastResult', null));
      return result;
    };

    // Дождаться активации плагина и появления кнопки в шапке.
    const toolbarBtn = titleWin.locator(
      '[data-plugin-toolbar-btn="plugin:app.octo.pro:toolbar:pro-btn"]',
    );
    await expect(toolbarBtn).toBeVisible({ timeout: 15_000 });
    await toolbarBtn.click();
    await expect(toolbarBtn.locator('.plugin-tool-badge')).toHaveText('1');
    await expect(toolbarBtn).toHaveClass(/is-on/);

    // 1. Загрузки: 403 text/html отклоняется до создания файла; fake-html отклоняется по magic bytes.
    const fail403 = await runOp({ op: 'dlFail403', url: mp4Url });
    expect(fail403).toMatchObject({ rejected: true, status: 403, mimeType: 'text/html' });
    expect(fs.readdirSync(downloadsDir)).toEqual([]);

    const fakeHtml = await runOp({ op: 'dlFakeHtml', url: fakeHtmlUrl });
    expect(fakeHtml.rejected).toBe(true);
    expect(fs.readdirSync(downloadsDir)).toEqual([]);

    // 2. Валидная загрузка с Referer и cookie сессии.
    const dlOk = await runOp({ op: 'dlOk', url: mp4Url });
    expect(dlOk.state).toBe('completed');
    expect(dlOk.status).toBe(200);
    expect(dlOk.mimeType).toBe('video/mp4');
    expect(fs.existsSync(dlOk.path)).toBe(true);
    expect(fs.readFileSync(dlOk.path).equals(MP4_BODY)).toBe(true);

    // 3. downloads.save
    const dlSave = await runOp({ op: 'dlSave' });
    expect(dlSave.state).toBe('completed');
    expect(JSON.parse(fs.readFileSync(dlSave.path, 'utf8'))).toEqual({ saved: true });

    // 4. page:network (getResources) и page:session (session.fetch без утечки set-cookie).
    const resources = await runOp({ op: 'getResources' });
    expect(resources.some((r) => r.url === mp4Url && r.kind === 'video')).toBe(true);

    const sessRes = await runOp({ op: 'sessionFetch', url: mp4Url });
    expect(sessRes.status).toBe(200);
    expect(sessRes.isUint8).toBe(true);
    expect(sessRes.size).toBe(MP4_BODY.length);
    expect(sessRes.hasSetCookie).toBe(false);
    expect(sessRes.headBytes).toEqual([0x66, 0x74, 0x79, 0x70]);

    // 5. net.fetch (бинарный, JSON, HEAD), storage.setMany/getAll, settings.set, assets.
    const netRes = await runOp({
      op: 'netFetch',
      binUrl: `${baseUrl}/api/bin`,
      jsonUrl: `${baseUrl}/api/json`,
    });
    expect(netRes).toEqual({
      binIsUint8: true,
      binSize: MP4_BODY.length,
      jsonVal: { hello: 'world', count: 7 },
      headStatus: 200,
      headSize: 0,
    });

    const ssa = await runOp({ op: 'storageSettingsAssets' });
    expect(ssa.all.k1).toBe('v1');
    expect(ssa.all.k2).toBe(42);
    expect(ssa.updatedSetting).toBe('full');
    expect(ssa.currentSettings.mode).toBe('full');
    expect(ssa.assetList).toContain('panel.html');
    expect(ssa.hasPanelHtml).toBe(true);
    expect(ssa.assetUrl).toBe('octo-plugin://app.octo.pro/panel.html');

    // 6. page.run(code, args), MutationObserver waitFor, двусторонний мост octoBridge, getMediaInfo.
    const pageRes = await runOp({ op: 'pageBridgeAndWait' });
    expect(pageRes.waited.found).toBe(true);
    expect(pageRes.waited.text).toBe('arrived');
    expect(pageRes.media.author).toBe('@octo');
    expect(pageRes.media.videoId).toBe('7351234567890123456');
    expect(pageRes.media.createTime).toBeGreaterThan(1_600_000_000);
    expect(pageRes.media.sources).toContain(mp4Url);

    await siteWin.click('#octo-bridge-btn');
    await expect
      .poll(() => siteWin.getAttribute('#octo-bridge-btn', 'data-ack'))
      .toBe('{"ok":true,"n":42}');

    // 7. Интеграции Octo: library, notes, history, capture, playback (150%), clipboard, app.getState.
    const integ = await runOp({
      op: 'integrations',
      pngBase64: `data:image/png;base64,${PNG_1X1.toString('base64')}`,
    });
    expect(integ.error).toBeUndefined();
    expect(integ.libCount).toBeGreaterThanOrEqual(1);
    expect(integ.noteAuthor).toBe('@octo');
    expect(integ.frameIsUint8).toBe(true);
    expect(integ.pb.volume).toBe(1.5);
    expect(integ.pb.loop).toBe(true);
    expect(integ.pb.equalizer).toBe('music');
    expect(integ.pb.picture.brightness).toBe(112);
    expect(integ.pb.picture.sharpness).toBe(25);
    expect(integ.readBack).toBe('pro-clip-text');
    expect(integ.imgRes).toEqual({ width: 1, height: 1 });
    expect(integ.appState.pageUrl).toBe(pageUrl);

    // 8. Песочное окно ui.window и двусторонний обмен с panel.html.
    const winInfo = await runOp({ op: 'openWindow' });
    expect(winInfo.winRes.open).toBe(true);
    expect(winInfo.isOpen).toBe(true);
    expect(winInfo.list).toHaveLength(1);

    const panelWin = await waitForWindow(
      app,
      (w) => w.url() === 'octo-plugin://app.octo.pro/panel.html',
      'окно панели плагина',
    );
    await expect(panelWin.locator('#octo-plugin-win-bar')).toBeVisible();
    await runOp({ op: 'postToPanel', text: 'Updated from index' });
    await expect(panelWin.locator('#panelTitle')).toHaveText('Updated from index');
    await panelWin.click('#btnPing');

    const finalState = await runOp({ op: 'state' });
    expect(finalState.events.pageMessages).toContainEqual({ n: 42 });
    expect(finalState.events.windowMessages).toContainEqual({
      id: 'panel',
      data: { fromPanel: true, winId: 'panel' },
    });
    expect(finalState.events.dlChanges.some((c) => c.state === 'completed')).toBe(true);

    // 9. Живой отзыв разрешения ui:window закрывает окно плагина и убирает кнопку из шапки.
    await titleWin.evaluate(() => window.octo.cmd('plugins'));
    const manager = titleWin.locator('#pluginsPanel');
    await expect(manager).toBeVisible();
    await manager
      .locator('.plugin-row')
      .filter({ hasText: 'Pro Plugin' })
      .locator('.plugin-row-btn')
      .click();
    await manager.locator('[data-detail-tab="permissions"]').click();
    const uiWinToggle = manager.locator('#pluginDetail [data-perm-toggle][data-perm="ui:window"]');
    await uiWinToggle.click();

    await expect(toolbarBtn).toHaveCount(0);
    await expect.poll(() => app.windows().some((w) => w.url().endsWith('/panel.html'))).toBe(false);
  } finally {
    if (app) await app.close();
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(downloadsDir, { recursive: true, force: true });
  }
});
