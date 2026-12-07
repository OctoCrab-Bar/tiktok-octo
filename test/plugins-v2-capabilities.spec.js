'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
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

test('E2E: права PERMISSION_DENIED, WASM/Worker/.mjs, Range /__data/, net.stream, alarms, tabs/SPA, ai и ui.window', async () => {
  test.setTimeout(120_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-caps-e2e-'));
  const devDir = path.join(userData, 'dev-plugins');
  fs.mkdirSync(devDir, { recursive: true });

  let srv;
  let app;

  try {
    srv = await startServer((req, res) => {
      if (req.url === '/' || req.url.startsWith('/spa')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body><div id="hero">ok</div></body></html>');
        return;
      }
      if (req.url === '/lines') {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        res.write('alpha\nbeta\n');
        setTimeout(() => {
          res.end('gamma\n');
        }, 40);
        return;
      }
      if (req.url === '/sse') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
        });
        res.write('event: ping\ndata: one\n\n');
        setTimeout(() => {
          res.end('data: two\n\n');
        }, 40);
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    const noPermDir = path.join(devDir, 'caps-noperm');
    fs.mkdirSync(noPermDir, { recursive: true });
    fs.writeFileSync(
      path.join(noPermDir, 'plugin.json'),
      JSON.stringify({
        id: 'app.octo.caps-noperm',
        name: 'Caps NoPerm',
        version: '1.0.0',
        apiVersion: 1,
        description: 'No permissions probe',
        author: 'octo',
        license: 'MIT',
        main: 'index.js',
        permissions: [],
      }),
    );
    fs.writeFileSync(
      path.join(noPermDir, 'index.js'),
      `
        'use strict';
        octo.onActivate(() => {
          octo.commands.add({
            id: 'probe',
            title: 'Probe NoPerm',
            run: async () => {
              const probeCall = async (fn) => {
                try {
                  await fn();
                  return { unexpected: true };
                } catch (err) {
                  return { code: err?.code, permission: err?.permission, message: err?.message };
                }
              };
              const res = {
                uiWindow: await probeCall(() => octo.ui.window.open({ file: 'panel.html' })),
                playback: await probeCall(() => octo.playback.status()),
                pageNet: await probeCall(() => octo.page.getResources()),
                ai: await probeCall(() => octo.ai.status()),
                stats: await probeCall(() => octo.stats.get()),
                tabsOpen: await probeCall(() => octo.tabs.open('https://www.tiktok.com/@tiktok')),
                netStream: await (async () => {
                  try {
                    const st = octo.net.stream('https://example.com/events');
                    await st.done;
                    return { unexpected: true };
                  } catch (err) {
                    return { code: err?.code, permission: err?.permission, message: err?.message };
                  }
                })(),
              };
              await octo.storage.set('permErrors', res);
            },
          });
        });
      `,
    );

    const fullDir = path.join(devDir, 'caps-full');
    fs.mkdirSync(fullDir, { recursive: true });
    fs.writeFileSync(
      path.join(fullDir, 'plugin.json'),
      JSON.stringify({
        id: 'app.octo.caps-full',
        name: 'Caps Full',
        version: '1.0.0',
        apiVersion: 1,
        description: 'Full capabilities test',
        author: 'octo',
        license: 'MIT',
        main: 'index.mjs',
        networkHosts: ['127.0.0.1'],
        permissions: [
          'files',
          'network',
          'navigation',
          'page:css',
          'page:script',
          'ui:window',
          'library',
          'playback',
          'history',
          'clipboard',
          'ai',
        ],
        contentScripts: [
          {
            id: 'cs-main',
            file: 'cs.js',
            css: ['cs.css'],
            matches: ['*'],
            target: 'page',
          },
          {
            id: 'cs-spa',
            file: 'spa.js',
            css: ['spa.css'],
            matches: [`${srv.baseUrl}/spa*`],
            target: 'page',
          },
        ],
      }),
    );
    fs.writeFileSync(path.join(fullDir, 'hello.txt'), 'asset-body-ok');
    fs.writeFileSync(
      path.join(fullDir, 'config.json'),
      JSON.stringify({ srvBaseUrl: srv.baseUrl }),
    );
    fs.writeFileSync(path.join(fullDir, 'helper.mjs'), 'export const helperAnswer = 21;\n');
    fs.writeFileSync(path.join(fullDir, 'cs.css'), '#hero { padding-left: 17px; }\n');
    fs.writeFileSync(
      path.join(fullDir, 'cs.js'),
      `
        const cur = Number(document.documentElement.getAttribute('data-caps-cs') || '0') + 1;
        document.documentElement.setAttribute('data-caps-cs', String(cur));
      `,
    );
    fs.writeFileSync(path.join(fullDir, 'spa.css'), '#hero { padding-top: 23px; }\n');
    fs.writeFileSync(
      path.join(fullDir, 'spa.js'),
      `
        const cur = Number(document.documentElement.getAttribute('data-spa-cs') || '0') + 1;
        document.documentElement.setAttribute('data-spa-cs', String(cur));
      `,
    );
    fs.writeFileSync(
      path.join(fullDir, 'panel.html'),
      `<!doctype html>
      <html>
        <head><link rel="stylesheet" href="__octo_ui.css" /></head>
        <body>
          <div id="box">panel</div>
          <script src="panel.js"></script>
        </body>
      </html>`,
    );
    fs.writeFileSync(
      path.join(fullDir, 'panel.js'),
      `
        octoPanel.handle('panelProbe', async () => {
          const assetText = await octoPanel.assets.read('hello.txt', 'utf8');
          const fileUrl = octoPanel.files.url('stream.bin');
          const rangeRes = await fetch(fileUrl, { headers: { Range: 'bytes=0-3' } });
          const rangeBody = await rangeRes.text();
          await octoPanel.window.setTitle('FromPanel');
          await octoPanel.clipboard.write('clip-from-panel');
          return { assetText, fileUrl, rangeStatus: rangeRes.status, rangeBody };
        });
        document.documentElement.dataset.capsPanel = '1';
      `,
    );
    fs.writeFileSync(
      path.join(fullDir, 'index.mjs'),
      `
        import { helperAnswer } from './helper.mjs';

        const appStates = [];

        octo.onActivate(async () => {
          octo.app.onStateChange((state) => {
            appStates.push({ activeTabId: state.activeTabId, focused: state.focused });
          });

          await octo.ai.registerTool({
            name: 'echo_caps',
            description: 'Echo message back',
            parameters: {
              type: 'object',
              properties: { msg: { type: 'string' } },
              required: ['msg'],
            },
            run: (args) => ({ ok: true, echoed: String(args?.msg || '') }),
          });

          octo.commands.add({
            id: 'run-checks',
            title: 'Run Capabilities Checks',
            run: async () => {
              try {
                const cfg = JSON.parse(await octo.assets.read('config.json', 'utf8'));

              // 1. WASM + Web Worker + local fetch + external fetch blocked
              let wasmOk = false;
              try {
                const mod = await WebAssembly.instantiate(
                  new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
                );
                wasmOk = Boolean(mod && mod.instance);
              } catch {
                wasmOk = false;
              }

              const workerVal = await new Promise((resolve) => {
                try {
                  const blob = new Blob(
                    ['self.onmessage = (e) => self.postMessage(Number(e.data) * 2);'],
                    { type: 'text/javascript' },
                  );
                  const url = URL.createObjectURL(blob);
                  const w = new Worker(url);
                  w.onmessage = (e) => {
                    URL.revokeObjectURL(url);
                    w.terminate();
                    resolve(e.data);
                  };
                  w.onerror = () => resolve(-1);
                  w.postMessage(helperAnswer);
                } catch {
                  resolve(-2);
                }
              });

              const assetText = await (await fetch(octo.assets.url('hello.txt'))).text();
              let externalBlocked = false;
              try {
                await fetch('https://example.com/blocked.json');
              } catch {
                externalBlocked = true;
              }

              // 2. octo.files.url + HTTP Range 200/206/416 + 403 on blocked extension
              await octo.files.writeText('stream.bin', '0123456789abcdef');
              const dataUrl = octo.files.url('stream.bin');
              const rFull = await fetch(dataUrl);
              const fullBody = await rFull.text();
              const rPart = await fetch(dataUrl, { headers: { Range: 'bytes=2-6' } });
              const partBody = await rPart.text();
              const rInvalid = await fetch(dataUrl, { headers: { Range: 'bytes=999-1000' } });
              const rBlocked = await fetch('octo-plugin://app.octo.caps-full/__data/bad.exe');

              // 3. octo.net.stream lines + SSE
              const lines = [];
              const lineHandle = octo.net.stream(cfg.srvBaseUrl + '/lines', { mode: 'lines' }, (line) => {
                lines.push(line);
              });
              const lineDone = await lineHandle.done;

              const sseEvents = [];
              const sseHandle = octo.net.stream(cfg.srvBaseUrl + '/sse', { mode: 'sse' }, (ev) => {
                sseEvents.push(ev);
              });
              const sseDone = await sseHandle.done;

              // 4. octo.alarms
              const firedAlarms = [];
              const offAlarm = octo.alarms.onAlarm((alarm) => firedAlarms.push(alarm.id));
              await octo.alarms.create('tick1', { delayMs: 1000 });
              const listedAlarms = await octo.alarms.list();
              await new Promise((r) => setTimeout(r, 1250));
              offAlarm();
              await octo.alarms.clearAll();

              // 5. playback, library tags, stats, tabs, ai status, ui.window open + update
              const norm = await octo.playback.setNormalize(true);
              const mono = await octo.playback.setMono(true);
              const added = await octo.library.add({
                url: 'https://www.tiktok.com/@caps/video/1',
                title: 'Caps Clip',
                tags: ['alpha'],
              });
              const tags = await octo.library.setTags(added.id, ['alpha', 'beta']);
              const stats = await octo.stats.get();
              const tabsList = await octo.tabs.list();
              const activeTab = await octo.tabs.getActive();
              let invalidTabBlocked = false;
              try {
                await octo.tabs.open('https://evil.example/page');
              } catch {
                invalidTabBlocked = true;
              }
              const aiStatus = await octo.ai.status();

              await octo.ui.window.open({
                id: 'w1',
                file: 'panel.html',
                title: 'Init',
                transparent: true,
                x: 40,
                y: 40,
                width: 360,
                height: 260,
              });
              const updatedWin = await octo.ui.window.update('w1', { title: 'Updated' });

              await octo.storage.set('checks', {
                helperAnswer,
                wasmOk,
                workerVal,
                assetText,
                externalBlocked,
                dataUrl,
                rFullStatus: rFull.status,
                fullBody,
                rPartStatus: rPart.status,
                partRangeHeader: rPart.headers.get('content-range'),
                partBody,
                rInvalidStatus: rInvalid.status,
                rBlockedStatus: rBlocked.status,
                lines,
                lineDoneOk: lineDone.ok,
                sseEvents,
                sseDoneOk: sseDone.ok,
                listedAlarmIds: listedAlarms.map((a) => a.id),
                firedAlarms,
                norm,
                mono,
                tags,
                statsHasToday: Boolean(stats && stats.today),
                tabsHasActive: Boolean(tabsList && tabsList.activeId === 'feed'),
                activeIsFeed: Boolean(activeTab && activeTab.isFeed),
                invalidTabBlocked,
                aiStatus,
                updatedWinTitle: updatedWin.title,
                appStatesCount: appStates.length,
              });
              } catch (err) {
                await octo.storage.set('checksError', String(err?.stack || err?.message || err));
              }
            },
          });

          octo.commands.add({
            id: 'panel-probe',
            title: 'Panel Probe',
            run: async () => {
              const res = await octo.ui.window.invoke('w1', 'panelProbe');
              await octo.storage.set('panelProbe', res);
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
      },
    });

    await app.firstWindow();
    const page = await waitForWindow(app, (w) => w.url().startsWith('file://'), 'main window');
    const site = await waitForWindow(app, (w) => w.url().startsWith(srv.baseUrl), 'site view');
    await page.waitForLoadState('load');

    const noPermHost = await waitForWindow(
      app,
      (w) => w.url().startsWith('octo-plugin://app.octo.caps-noperm/'),
      'noperm plugin host',
    );
    const fullHost = await waitForWindow(
      app,
      (w) => w.url().startsWith('octo-plugin://app.octo.caps-full/'),
      'full plugin host',
    );

    // 1. Verify unified PERMISSION_DENIED errors
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.caps-noperm:probe'));
    await expect
      .poll(() => noPermHost.evaluate(() => window.octo.storage.get('permErrors')))
      .toBeTruthy();
    const permErrors = await noPermHost.evaluate(() => window.octo.storage.get('permErrors'));
    expect(permErrors.uiWindow).toMatchObject({
      code: 'PERMISSION_DENIED',
      permission: 'ui:window',
    });
    expect(permErrors.playback).toMatchObject({
      code: 'PERMISSION_DENIED',
      permission: 'playback',
    });
    expect(permErrors.pageNet).toMatchObject({
      code: 'PERMISSION_DENIED',
      permission: 'page:network',
    });
    expect(permErrors.ai).toMatchObject({ code: 'PERMISSION_DENIED', permission: 'ai' });
    expect(permErrors.stats).toMatchObject({ code: 'PERMISSION_DENIED', permission: 'history' });
    expect(permErrors.tabsOpen).toMatchObject({
      code: 'PERMISSION_DENIED',
      permission: 'navigation',
    });
    expect(permErrors.netStream).toMatchObject({
      code: 'PERMISSION_DENIED',
      permission: 'network',
    });

    // 2. Verify initial contentScript & SPA route contentScript injection + CSS cleanup
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-caps-cs')))
      .toBe('1');
    await expect
      .poll(() =>
        site.evaluate(() => getComputedStyle(document.querySelector('#hero')).paddingLeft),
      )
      .toBe('17px');
    expect(
      await site.evaluate(() => document.documentElement.getAttribute('data-spa-cs')),
    ).toBeNull();
    await site.evaluate(() => {
      window.history.pushState({}, '', '/spa-next');
    });
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-spa-cs')))
      .toBe('1');
    await expect
      .poll(() => site.evaluate(() => getComputedStyle(document.querySelector('#hero')).paddingTop))
      .toBe('23px');
    expect(await site.evaluate(() => document.documentElement.getAttribute('data-caps-cs'))).toBe(
      '1',
    );
    await site.evaluate(() => {
      window.history.pushState({}, '', '/');
    });
    await expect
      .poll(() => site.evaluate(() => getComputedStyle(document.querySelector('#hero')).paddingTop))
      .toBe('0px');

    // 3. Run full capabilities command
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.caps-full:run-checks'));
    let pollState = 'WAIT';
    await expect
      .poll(
        async () => {
          const val = await fullHost.evaluate(async () => ({
            checks: await window.octo.storage.get('checks'),
            err: await window.octo.storage.get('checksError'),
          }));
          if (val.err) {
            pollState = `ERR:${val.err}`;
            return pollState;
          }
          if (val.checks && typeof val.checks === 'object') {
            pollState = 'OK';
            return pollState;
          }
          const logRes = await page.evaluate(() =>
            window.octoPlugins.action('logs', { id: 'app.octo.caps-full' }),
          );
          if (logRes?.logs?.some((l) => l.level === 'error')) {
            pollState = `LOGERR:${JSON.stringify(logRes.logs)}`;
            return pollState;
          }
          return 'WAIT';
        },
        { timeout: 15_000 },
      )
      .toBe('OK');
    const checks = await fullHost.evaluate(() => window.octo.storage.get('checks'));
    expect(checks.helperAnswer).toBe(21);
    expect(checks.wasmOk).toBe(true);
    expect(checks.workerVal).toBe(42);
    expect(checks.assetText).toBe('asset-body-ok');
    expect(checks.externalBlocked).toBe(true);
    expect(checks.dataUrl).toBe('octo-plugin://app.octo.caps-full/__data/stream.bin');
    expect(checks.rFullStatus).toBe(200);
    expect(checks.fullBody).toBe('0123456789abcdef');
    expect(checks.rPartStatus).toBe(206);
    expect(checks.partRangeHeader).toBe('bytes 2-6/16');
    expect(checks.partBody).toBe('23456');
    expect(checks.rInvalidStatus).toBe(416);
    expect(checks.rBlockedStatus).toBe(403);
    expect(checks.lineDoneOk).toBe(true);
    expect(checks.lines).toEqual(['alpha', 'beta', 'gamma']);
    expect(checks.sseDoneOk).toBe(true);
    expect(checks.sseEvents).toEqual([
      { event: 'ping', data: 'one' },
      { event: 'message', data: 'two' },
    ]);
    expect(checks.listedAlarmIds).toEqual(['tick1']);
    expect(checks.firedAlarms).toEqual(['tick1']);
    expect(checks.norm).toEqual({ normalize: true });
    expect(checks.mono).toEqual({ mono: true });
    expect(checks.tags).toEqual(['alpha', 'beta']);
    expect(checks.statsHasToday).toBe(true);
    expect(checks.tabsHasActive).toBe(true);
    expect(checks.activeIsFeed).toBe(true);
    expect(checks.invalidTabBlocked).toBe(true);
    expect(checks.aiStatus).toMatchObject({ available: false, enabled: false });
    expect(checks.updatedWinTitle).toBe('Updated');

    // 4. Verify panel window octoPanel.{assets, files.url Range, window.setTitle, clipboard}
    const panelWin = await waitForWindow(
      app,
      (w) => w.url() === 'octo-plugin://app.octo.caps-full/panel.html',
      'caps panel window',
    );
    await expect
      .poll(() => panelWin.evaluate(() => document.documentElement.dataset.capsPanel))
      .toBe('1');
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.caps-full:panel-probe'));
    await expect
      .poll(() => fullHost.evaluate(() => window.octo.storage.get('panelProbe')))
      .toBeTruthy();
    const panelProbe = await fullHost.evaluate(() => window.octo.storage.get('panelProbe'));
    expect(panelProbe).toMatchObject({
      assetText: 'asset-body-ok',
      fileUrl: 'octo-plugin://app.octo.caps-full/__data/stream.bin',
      rangeStatus: 206,
      rangeBody: '0123',
    });

    // 5. Verify registered plugin AI tool through plugins.getAiTools / invokeAiTool
    const pluginsModulePath = path.resolve(__dirname, '..', 'src', 'main', 'plugins');
    const aiToolResult = await app.evaluate(async (_electronApp, modPath) => {
      const plugins = process.mainModule.require(modPath);
      const tools = plugins.getAiTools();
      const found = tools.find((t) => t.name.endsWith('__echo_caps'));
      if (!found) return { missing: true, names: tools.map((t) => t.name) };
      const out = await plugins.invokeAiTool(found.name, { msg: 'octi-ping' });
      return { name: found.name, out };
    }, pluginsModulePath);
    expect(aiToolResult.out).toEqual({ ok: true, result: { ok: true, echoed: 'octi-ping' } });
  } finally {
    if (app) await app.close().catch(() => {});
    if (srv) await srv.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
