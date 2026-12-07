'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { decodePluginDeepLink } = require('../src/main/deep-link-url');

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    throw new Error('Frame too large for test server');
  }
  return Buffer.concat([header, payloadBuf]);
}

function attachWsEchoServer(server) {
  const sockets = new Set();
  server.on('upgrade', (req, socket) => {
    const key = String(req.headers['sec-websocket-key'] || '');
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    const reqProto = String(req.headers['sec-websocket-protocol'] || '')
      .split(',')[0]
      .trim();
    const lines = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
    ];
    if (reqProto) lines.push(`Sec-WebSocket-Protocol: ${reqProto}`);
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    sockets.add(socket);

    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const b0 = buf[0];
        const b1 = buf[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (buf.length < 4) break;
          payloadLen = buf.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buf.length < 10) break;
          payloadLen = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + payloadLen) break;
        const mask = masked ? buf.subarray(offset, offset + 4) : null;
        offset += maskLen;
        const payload = Buffer.from(buf.subarray(offset, offset + payloadLen));
        buf = buf.subarray(offset + payloadLen);
        if (mask) {
          for (let i = 0; i < payload.length; i += 1) {
            payload[i] ^= mask[i % 4];
          }
        }
        if (opcode === 0x8) {
          socket.end(encodeWsFrame(0x8, payload.subarray(0, Math.min(payload.length, 2))));
          break;
        }
        if (opcode === 0x9) {
          socket.write(encodeWsFrame(0x0a, payload));
        } else if (opcode === 0x1 || opcode === 0x2) {
          socket.write(encodeWsFrame(opcode, payload));
        }
      }
    });
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));
  });
  return () => {
    for (const sock of sockets) {
      try {
        sock.destroy();
      } catch {}
    }
    sockets.clear();
  };
}

function startLocalServer() {
  let closeWsSockets = () => {};
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'octi-v3-mock' }] }));
      return;
    }

    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}');
        if (parsed.stream) {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
          });
          res.write('data: {"choices":[{"delta":{"content":"Поток "}}]}\n\n');
          setTimeout(() => {
            res.end('data: {"choices":[{"delta":{"content":"Окти!"}}]}\n\ndata: [DONE]\n\n');
          }, 30);
          return;
        }
        const lastMsg = Array.isArray(parsed.messages)
          ? parsed.messages[parsed.messages.length - 1]
          : null;
        const parts = Array.isArray(lastMsg?.content) ? lastMsg.content : [];
        const imgParts = parts.filter((p) => p?.type === 'image_url').length;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: `Вижу картинок: ${imgParts}` } }],
          }),
        );
      });
      return;
    }

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>V3 Test</title>
      <style>
        body { margin: 0; background: #000; color: #fff; font-family: system-ui, sans-serif; }
        .DivItemContainerV2 { position: relative; width: 760px; height: 520px; margin: 20px auto; }
        .DivBasicPlayerWrapper { position: relative; width: 480px; height: 440px; background: #111; }
        video { width: 100%; height: 100%; display: block; }
        .DivPlayerProgressWrap { position: absolute; left: 0; right: 0; bottom: 52px; }
        .DivSeekBar { position: relative; width: 100%; height: 4px; cursor: pointer; }
        .DivSeekBarBackground { width: 100%; height: 100%; background: rgba(255,255,255,0.2); }
        .DivSeekBarProgress { width: 10%; height: 100%; background: #fe2c55; }
        .DivSeekBarCircle { position: absolute; left: 10%; top: -3px; width: 10px; height: 10px; }
        .DivVideoControlBottom { position: absolute; left: 0; right: 0; bottom: 0; height: 44px; display: flex; align-items: center; padding: 0 12px; }
      </style></head><body>
      <div class="DivItemContainerV2">
        <a href="https://www.tiktok.com/@demo/video/11223344">Видео</a>
        <div class="DivBasicPlayerWrapper" id="playerWrap">
          <video id="mainVideo"></video>
          <div class="DivPlayerProgressWrap">
            <div class="DivSeekBar" id="seekBar">
              <div class="DivSeekBarBackground"></div>
              <div class="DivSeekBarProgress"></div>
              <div class="DivSeekBarCircle"></div>
            </div>
          </div>
          <div class="DivVideoControlBottom" id="ctrlBar">
            <span id="timeLabel">00:10 / 01:40</span>
          </div>
        </div>
      </div>
      <script>
        (() => {
          const v = document.getElementById('mainVideo');
          Object.defineProperty(v, 'duration', { value: 100, configurable: true });
          Object.defineProperty(v, 'paused', { value: false, configurable: true });
          Object.defineProperty(v, 'ended', { value: false, configurable: true });
          Object.defineProperty(v, 'currentTime', { value: 10, configurable: true });
        })();
      </script>
      </body></html>`);
  });
  closeWsSockets = attachWsEchoServer(server);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        wsUrl: `ws://127.0.0.1:${addr.port}/ws`,
        aiUrl: `http://127.0.0.1:${addr.port}/v1`,
        close: () => {
          closeWsSockets();
          return new Promise((r) => server.close(r));
        },
      });
    });
  });
}

test('E2E Топ-6 плагинов: sidebar/popover/statusWidget, WebSocket, omnibox, seek markers, deep links, services/bus, multimodal/stream AI и hot-reload', async () => {
  test.setTimeout(120_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-v3-e2e-'));
  const devDir = path.join(userData, 'dev-plugins');
  fs.mkdirSync(devDir, { recursive: true });

  const srv = await startLocalServer();
  let app;

  try {
    const providerDir = path.join(devDir, 'v3-provider');
    fs.mkdirSync(path.join(providerDir, 'sub'), { recursive: true });
    fs.writeFileSync(
      path.join(providerDir, 'plugin.json'),
      JSON.stringify({
        id: 'app.octo.v3.provider',
        name: 'V3 Provider',
        version: '1.0.0',
        apiVersion: 1,
        description: 'V3 ecosystem test provider',
        author: { name: 'octo' },
        license: 'MIT',
        main: 'index.js',
        networkHosts: ['127.0.0.1'],
        permissions: ['ui:window', 'network', 'playback', 'ai'],
      }),
    );
    fs.writeFileSync(path.join(providerDir, 'config.json'), JSON.stringify({ wsUrl: srv.wsUrl }));
    fs.writeFileSync(
      path.join(providerDir, 'sidebar.html'),
      `<!doctype html><html><body>
        <div id="surfaceVal"></div>
        <button id="closeBtn">close</button>
        <script src="sidebar.js"></script>
      </body></html>`,
    );
    fs.writeFileSync(
      path.join(providerDir, 'sidebar.js'),
      `document.getElementById('surfaceVal').textContent = window.octoPanel.surface;
      window.octoPanel.handle('getSurface', () => ({ surface: window.octoPanel.surface, windowId: window.octoPanel.windowId }));
      document.getElementById('closeBtn').addEventListener('click', () => window.octoPanel.window.close());`,
    );
    fs.writeFileSync(
      path.join(providerDir, 'popover.html'),
      `<!doctype html><html><body>
        <div id="popSurface"></div>
        <script src="popover.js"></script>
      </body></html>`,
    );
    fs.writeFileSync(
      path.join(providerDir, 'popover.js'),
      `document.getElementById('popSurface').textContent = window.octoPanel.surface;`,
    );
    fs.writeFileSync(
      path.join(providerDir, 'index.js'),
      `
      octo.onActivate(async () => {
        const { wsUrl } = JSON.parse(await octo.assets.read('config.json', 'utf8'));

        await octo.services.provide('v3:sum', ({ a, b }) => ({ sum: Number(a) + Number(b) }));

        const busEvents = [];
        octo.bus.on('v3:ping', (data, meta) => {
          busEvents.push({ data, meta });
          octo.storage.set('busEvents', busEvents);
        });

        octo.onDeepLink((ev) => {
          octo.storage.set('deepLink', ev);
        });

        await octo.omnibox.registerProvider({
          id: 'v3marks',
          prefix: 'go',
          title: 'V3 Jump',
          onQuery: async (q) => [{ id: 'item-' + q, label: 'V3 Jump ' + q, sublabel: 'Marker ' + q, badge: 'V3' }],
          onSelect: async (itemId, meta) => {
            await octo.storage.set('omniboxSelected', { itemId, meta });
          },
        });

        let widgetClicks = 0;
        octo.commands.add({
          id: 'widget-add',
          title: 'Widget Add',
          run: async () => {
            await octo.ui.statusWidget.set({
              id: 'sync',
              text: 'V3 1/2',
              tone: 'accent',
              progress: 50,
              onClick: async () => {
                widgetClicks += 1;
                await octo.storage.set('widgetClicks', widgetClicks);
              },
            });
            await octo.ui.statusWidget.update('sync', { text: 'V3 2/2', tone: 'success', progress: 100 });
          },
        });

        octo.commands.add({
          id: 'widget-remove',
          title: 'Widget Remove',
          run: () => octo.ui.statusWidget.remove('sync'),
        });

        octo.commands.add({
          id: 'surfaces-open',
          title: 'Open Surfaces',
          run: async () => {
            const sb = await octo.ui.sidebar.open({ file: 'sidebar.html', title: 'Side V3', width: 320, side: 'right' });
            const pop = await octo.ui.popover.open({ file: 'popover.html', title: 'Pop V3', width: 280, height: 220, anchor: 'right' });
            await octo.storage.set('surfaceOpen', { sb, pop });
          },
        });

        octo.commands.add({
          id: 'sidebar-rpc',
          title: 'Sidebar RPC',
          run: async () => {
            const rpc = await octo.ui.sidebar.invoke('getSurface');
            await octo.storage.set('sidebarRpc', rpc);
          },
        });

        octo.commands.add({
          id: 'popover-close',
          title: 'Close Popover',
          run: () => octo.ui.popover.close(),
        });

        octo.commands.add({
          id: 'ws-probe',
          title: 'WS Probe',
          run: async () => {
            try {
              const ws = octo.net.ws.connect(wsUrl, { protocols: 'v3-proto' });
              const readyInfo = await ws.ready;
              const received = [];
              ws.onMessage((data, meta) => {
                if (meta.binary) {
                  received.push({ binary: true, bytes: Array.from(data) });
                } else {
                  received.push({ binary: false, text: String(data) });
                }
              });
              ws.onError((err) => {
                received.push({ error: String(err?.message || err) });
              });
              await ws.send('hello-ws');
              await ws.send(new Uint8Array([9, 8, 7]));
              const deadline = Date.now() + 3000;
              while (received.length < 2 && Date.now() < deadline) {
                await new Promise((r) => setTimeout(r, 30));
              }
              const closed = await Promise.race([
                new Promise((resolve) => {
                  ws.onClose((ev) => resolve(ev));
                  ws.close(1000, 'done');
                }),
                new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 2000)),
              ]);
              await octo.storage.set('wsResult', { readyInfo, received, closed });
            } catch (err) {
              await octo.storage.set('wsResult', {
                error: String(err?.stack || err?.message || err),
              });
            }
          },
        });

        octo.commands.add({
          id: 'markers-set',
          title: 'Set Seek Markers',
          run: () =>
            octo.playback.setMarkers([
              { id: 'seg-1', time: 10, endTime: 35, label: 'Вступление', color: '#ff4081', videoId: '*' },
              { id: 'pt-1', time: 65, label: 'Дроп', color: '#00e5ff', videoId: '*' },
            ]),
        });

        octo.commands.add({
          id: 'markers-clear',
          title: 'Clear Seek Markers',
          run: () => octo.playback.clearMarkers(),
        });

        octo.commands.add({
          id: 'ai-probe',
          title: 'AI Probe',
          run: async () => {
            const imgRes = await octo.ai.complete({
              prompt: 'What is on frame?',
              image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF9sAAAAASUVORK5CYII=',
            });
            const deltas = [];
            const streamHandle = octo.ai.stream({ prompt: 'Stream hello' }, (delta) => {
              deltas.push(delta);
            });
            const streamDone = await streamHandle.done;
            await octo.storage.set('aiResult', { imgRes, deltas, streamDone });
          },
        });

        await octo.storage.set('ready', true);
      });
      `,
    );

    const consumerDir = path.join(devDir, 'v3-consumer');
    fs.mkdirSync(path.join(consumerDir, 'sub'), { recursive: true });
    fs.writeFileSync(
      path.join(consumerDir, 'plugin.json'),
      JSON.stringify({
        id: 'app.octo.v3.consumer',
        name: 'V3 Consumer',
        version: '1.0.0',
        apiVersion: 1,
        description: 'V3 ecosystem test consumer',
        author: { name: 'octo' },
        license: 'MIT',
        main: 'index.js',
        permissions: [],
      }),
    );
    fs.writeFileSync(path.join(consumerDir, 'sub', 'state.txt'), 'gen-1');
    fs.writeFileSync(
      path.join(consumerDir, 'index.js'),
      `
      octo.onActivate(async () => {
        const gen = (await octo.assets.read('sub/state.txt', 'utf8')).trim();
        await octo.storage.set('hotGen', gen);

        octo.commands.add({
          id: 'call-provider',
          title: 'Call Provider',
          run: async () => {
            const list = await octo.services.list();
            const res = await octo.services.call('v3:sum', { a: 19, b: 23 });
            const emitted = await octo.bus.emit('v3:ping', { ok: true, gen });
            await octo.storage.set('consumerOut', { list, res, emitted });
          },
        });

        await octo.storage.set('ready', true);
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

    const providerHost = await waitForWindow(
      app,
      (w) => w.url().startsWith('octo-plugin://app.octo.v3.provider/'),
      'provider plugin host',
    );
    const consumerHost = await waitForWindow(
      app,
      (w) => w.url().startsWith('octo-plugin://app.octo.v3.consumer/'),
      'consumer plugin host',
    );
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.storage.get('ready')))
      .toBe(true);
    await expect
      .poll(() => consumerHost.evaluate(() => window.octo.storage.get('ready')))
      .toBe(true);

    // 1. Embedded sidebar, popover & statusWidget inside main window
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.provider:widget-add'));
    const pill = page.locator('#pluginStatusWidgets .plugin-status-pill');
    await expect(pill).toHaveCount(1);
    await expect(pill).toContainText('V3 2/2');
    await expect(pill).toHaveClass(/is-success/);
    await pill.click();
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.storage.get('widgetClicks')))
      .toBe(1);
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.provider:widget-remove'));
    await expect(pill).toHaveCount(0);

    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.provider:surfaces-open'));
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.storage.get('surfaceOpen')))
      .toBeTruthy();
    const surfaceOpen = await providerHost.evaluate(() => window.octo.storage.get('surfaceOpen'));
    expect(surfaceOpen.sb.open).toBe(true);
    expect(surfaceOpen.pop.open).toBe(true);

    const sidebarView = await waitForWindow(
      app,
      (w) => w.url() === 'octo-plugin://app.octo.v3.provider/sidebar.html',
      'sidebar view',
    );
    const popoverView = await waitForWindow(
      app,
      (w) => w.url() === 'octo-plugin://app.octo.v3.provider/popover.html',
      'popover view',
    );
    await expect(sidebarView.locator('#surfaceVal')).toHaveText('sidebar');
    await expect(popoverView.locator('#popSurface')).toHaveText('popover');

    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.provider:sidebar-rpc'));
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.storage.get('sidebarRpc')))
      .toEqual({ surface: 'sidebar', windowId: '__sidebar' });

    // Close sidebar from inside via octoPanel.window.close() — main window must stay alive!
    await sidebarView.click('#closeBtn');
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.ui.sidebar.isOpen()))
      .toBe(false);
    expect(page.isClosed()).toBe(false);

    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.provider:popover-close'));
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.ui.popover.isOpen()))
      .toBe(false);

    // 2. WebSocket client echo (text + binary + subprotocol + clean close)
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.provider:ws-probe'));
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.storage.get('wsResult')))
      .toBeTruthy();
    const wsResult = await providerHost.evaluate(() => window.octo.storage.get('wsResult'));
    expect(wsResult).not.toHaveProperty('error');
    expect(wsResult.readyInfo.protocol).toBe('v3-proto');
    expect(wsResult.received).toEqual([
      { binary: false, text: 'hello-ws' },
      { binary: true, bytes: [9, 8, 7] },
    ]);
    expect(wsResult.closed.code).toBe(1000);

    // 3. Omnibox Ctrl+K async provider
    await page.evaluate(() => window.octo.cmd('palette'));
    await expect(page.locator('#paletteInput')).toBeVisible();
    await page.fill('#paletteInput', 'go 42');
    const omniItem = page.locator('#paletteList .palette-item', { hasText: 'V3 Jump 42' });
    await expect(omniItem).toBeVisible();
    await omniItem.click();
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.storage.get('omniboxSelected')))
      .toEqual({ itemId: 'item-42', meta: { inTab: false } });

    // 4. Playback seek markers + segments
    await expect(site.locator('#seekBar')).toHaveAttribute('data-octo-md3-seek-wave', '1');
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.provider:markers-set'));
    await expect(site.locator('#seekBar .octo-md3-seek-segment')).toHaveCount(1);
    await expect(site.locator('#seekBar .octo-md3-seek-marker')).toHaveCount(1);
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.provider:markers-clear'));
    await expect(site.locator('#seekBar .octo-md3-seek-markers')).toHaveCount(0);

    // 5. Plugin deep link delivery
    const deepUrl = await providerHost.evaluate(() =>
      window.octo.app.deepLinkUrl('oauth/callback', { code: 'abc' }),
    );
    expect(deepUrl).toBe('tiktok-octo://plugin/app.octo.v3.provider/oauth/callback?code=abc');
    const pluginsModulePath = path.resolve(__dirname, '..', 'src', 'main', 'plugins');
    await app.evaluate(
      (_el, arg) => {
        const plugins = process.mainModule.require(arg.modPath);
        plugins.dispatchDeepLink(arg.parsed);
      },
      { modPath: pluginsModulePath, parsed: decodePluginDeepLink(deepUrl) },
    );
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.storage.get('deepLink')))
      .toMatchObject({ path: '/oauth/callback', query: { code: 'abc' } });

    // 6. Inter-plugin services & bus
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.consumer:call-provider'));
    await expect
      .poll(() => consumerHost.evaluate(() => window.octo.storage.get('consumerOut')))
      .toBeTruthy();
    const consumerOut = await consumerHost.evaluate(() => window.octo.storage.get('consumerOut'));
    expect(consumerOut.res).toEqual({ sum: 42 });
    expect(consumerOut.list.some((s) => s.name === 'v3:sum')).toBe(true);
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.storage.get('busEvents')))
      .toHaveLength(1);
    const busEvents = await providerHost.evaluate(() => window.octo.storage.get('busEvents'));
    expect(busEvents[0]).toEqual({
      data: { ok: true, gen: 'gen-1' },
      meta: { topic: 'v3:ping', from: 'app.octo.v3.consumer' },
    });

    // 7. Multimodal + streaming octo.ai via Окти configuration
    await page.click('#btnPanel');
    await page.click('[data-cat-head="experimental"]');
    await page.click('#rowAiAgent');
    await page.selectOption('#agentProviderSelect', 'custom');
    await page.fill('#agentBaseUrlInput', srv.aiUrl);
    await page.locator('#agentBaseUrlInput').press('Enter');
    await page.fill('#agentApiKeyInput', 'sk-v3-local-key-1234');
    await page.click('#btnAgentKeySave');
    await page.fill('#agentModelInput', 'octi-v3-mock');
    await page.click('#btnAgentModelApply');
    await page.click('#btnPanel');

    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.provider:ai-probe'));
    await expect
      .poll(() => providerHost.evaluate(() => window.octo.storage.get('aiResult')))
      .toBeTruthy();
    const aiResult = await providerHost.evaluate(() => window.octo.storage.get('aiResult'));
    expect(aiResult.imgRes.text).toBe('Вижу картинок: 1');
    expect(aiResult.deltas).toEqual(['Поток ', 'Окти!']);
    expect(aiResult.streamDone).toMatchObject({ ok: true, text: 'Поток Окти!', aborted: false });

    // 8. Dev hot-reload on subdirectory file change (without touching other plugin)
    expect(await consumerHost.evaluate(() => window.octo.storage.get('hotGen'))).toBe('gen-1');
    fs.writeFileSync(path.join(consumerDir, 'sub', 'state.txt'), 'gen-2');
    const consumerHost2 = await waitForWindow(
      app,
      (w) => w !== consumerHost && w.url().startsWith('octo-plugin://app.octo.v3.consumer/'),
      'reloaded consumer plugin host',
    );
    await expect
      .poll(() => consumerHost2.evaluate(() => window.octo?.storage?.get('hotGen')))
      .toBe('gen-2');
  } finally {
    if (app) await app.close().catch(() => {});
    await srv.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('E2E: chat /slash-команды, insertText, streaks, net.listenLocal и локализация плагинов locales/*.json', async () => {
  test.setTimeout(90_000);
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Chat & V3</title>
      <style>
        body { margin: 0; padding: 120px 24px 24px; background: #141218; color: #fff; font-family: system-ui, sans-serif; }
        textarea { display: block; width: 320px; min-height: 44px; padding: 8px; background: #222; color: #fff; border: 1px solid #555; }
      </style></head><body>
      <textarea id="taBox" aria-label="Сообщение"></textarea>
      <script>
        window.__submitted = 0;
        document.getElementById('taBox').addEventListener('keydown', (e) => {
          if (e.key === 'Enter') window.__submitted += 1;
        });
      </script></body></html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-v3-extras-'));
  const devDir = path.join(userData, 'dev-plugins');
  const pluginDir = path.join(devDir, 'v3-extras');
  fs.mkdirSync(path.join(pluginDir, 'locales'), { recursive: true });

  fs.writeFileSync(
    path.join(pluginDir, 'plugin.json'),
    JSON.stringify({
      id: 'app.octo.v3.extras',
      name: 'V3 Extras',
      version: '1.0.0',
      apiVersion: 1,
      description: 'Chat slash, streaks, listenLocal, i18n',
      author: { name: 'octo' },
      license: 'MIT',
      main: 'index.js',
      networkHosts: ['127.0.0.1'],
      permissions: ['network', 'page:script', 'navigation', 'ui:window'],
    }),
  );
  fs.writeFileSync(
    path.join(pluginDir, 'locales', 'ru.json'),
    JSON.stringify({ greet: 'Привет, {name}!', onlyEn: 'Русское значение' }),
  );
  fs.writeFileSync(
    path.join(pluginDir, 'locales', 'en.json'),
    JSON.stringify({ greet: 'Hello, {name}!', onlyEn: 'English fallback' }),
  );
  fs.writeFileSync(
    path.join(pluginDir, 'sidebar.html'),
    `<!doctype html><html><body><div id="panelGreet"></div><script src="sidebar.js"></script></body></html>`,
  );
  fs.writeFileSync(
    path.join(pluginDir, 'sidebar.js'),
    `const render = () => {
      document.getElementById('panelGreet').textContent = window.octoPanel.i18n.t('greet', { name: 'Panel' });
    };
    render();
    window.octoPanel.i18n.onChange(render);`,
  );
  fs.writeFileSync(
    path.join(pluginDir, 'index.js'),
    `
    let localSrv = null;
    octo.onActivate(async () => {
      await octo.storage.set('greetInitial', octo.i18n.t('greet', { name: 'Octo' }));
      octo.i18n.onChange((bundle) => {
        octo.storage.set('greetUpdated', {
          locale: bundle.locale,
          text: octo.i18n.t('greet', { name: 'Octo' }),
        });
      });

      const streakEvents = [];
      octo.streaks.onChange((snap) => {
        streakEvents.push(snap.count);
        octo.storage.set('streakEvents', streakEvents);
      });

      await octo.chat.slash.register({
        id: 'hi',
        command: 'octohi',
        title: 'Вставить приветствие',
        run: () => 'Привет, плагин!',
      });

      octo.commands.add({
        id: 'open-sidebar',
        title: 'Open i18n sidebar',
        run: () => octo.ui.sidebar.open({ file: 'sidebar.html', title: 'i18n', width: 280 }),
      });

      octo.commands.add({
        id: 'start-local',
        title: 'Start listenLocal',
        run: async () => {
          localSrv = await octo.net.listenLocal((req) => ({
            status: 201,
            headers: { 'x-plugin-test': 'ok' },
            body: { ok: true, method: req.method, path: req.path, code: req.query.code || '' },
          }));
          await octo.storage.set('localUrl', localSrv.url);
        },
      });

      octo.commands.add({
        id: 'stop-local',
        title: 'Stop listenLocal',
        run: async () => {
          if (localSrv) await localSrv.close();
          localSrv = null;
          await octo.storage.set('localStopped', true);
        },
      });

      octo.commands.add({
        id: 'chat-insert',
        title: 'Insert chat text',
        run: async () => {
          const ok = await octo.chat.insertText('Вставлено плагином');
          const status = await octo.chat.getStatus();
          const streaks = await octo.streaks.get();
          await octo.storage.set('chatCheck', { ok, status, streaks });
        },
      });

      await octo.storage.set('ready', true);
    });
    `,
  );

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: url,
        OCTO_PLUGIN_DEV_DIR: devDir,
      },
    });

    await app.firstWindow();
    const page = await waitForWindow(app, (w) => w.url().startsWith('file://'), 'main window');
    const site = await waitForWindow(app, (w) => w.url().startsWith(url), 'chat page');
    const hostWin = await waitForWindow(
      app,
      (w) => w.url().startsWith('octo-plugin://app.octo.v3.extras/'),
      'extras plugin host',
    );
    await expect.poll(() => hostWin.evaluate(() => window.octo?.storage?.get('ready'))).toBe(true);

    // 1. Локализация плагина locales/*.json + автопереключение через UI приложения
    expect(await hostWin.evaluate(() => window.octo.storage.get('greetInitial'))).toBe(
      'Привет, Octo!',
    );
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.extras:open-sidebar'));
    const sidebarView = await waitForWindow(
      app,
      (w) => w.url() === 'octo-plugin://app.octo.v3.extras/sidebar.html',
      'i18n sidebar',
    );
    await expect(sidebarView.locator('#panelGreet')).toHaveText('Привет, Panel!');

    await page.click('#btnPanel');
    await page.click('[data-cat-head="language"]');
    await page.selectOption('#appLanguageSelect', 'en');
    await page.click('#btnPanel');

    await expect
      .poll(() => hostWin.evaluate(() => window.octo.storage.get('greetUpdated')))
      .toEqual({ locale: 'en', text: 'Hello, Octo!' });
    await expect(sidebarView.locator('#panelGreet')).toHaveText('Hello, Panel!');

    // 2. Loopback HTTP octo.net.listenLocal
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.extras:start-local'));
    await expect
      .poll(() => hostWin.evaluate(() => window.octo.storage.get('localUrl')))
      .toBeTruthy();
    const localUrl = await hostWin.evaluate(() => window.octo.storage.get('localUrl'));
    expect(localUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const httpReply = await new Promise((resolve, reject) => {
      const req = http.request(`${localUrl}/oauth/callback?code=xyz`, { method: 'GET' }, (res) => {
        let data = '';
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data) }),
        );
      });
      req.on('error', reject);
      req.end();
    });
    expect(httpReply.status).toBe(201);
    expect(httpReply.headers['x-plugin-test']).toBe('ok');
    expect(httpReply.headers['x-content-type-options']).toBe('nosniff');
    expect(httpReply.body).toEqual({
      ok: true,
      method: 'GET',
      path: '/oauth/callback',
      code: 'xyz',
    });

    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.extras:stop-local'));
    await expect
      .poll(() => hostWin.evaluate(() => window.octo.storage.get('localStopped')))
      .toBe(true);
    await expect(
      new Promise((resolve) => {
        const req = http.get(`${localUrl}/ping`, () => resolve('open'));
        req.on('error', (err) => resolve(err.code || 'err'));
      }),
    ).resolves.toBe('ECONNREFUSED');

    // 3. Чат /slash-команда плагина + insertText + streaks
    await expect.poll(() => site.evaluate(() => typeof window.__octoSlashReplies)).toBe('object');
    await site.locator('#taBox').click();
    await site.locator('#taBox').pressSequentially('/octo');
    const menu = site.locator('#octo-slash-menu');
    await expect(menu).toBeVisible();
    await expect(menu).toContainText('/octohi');
    await site.keyboard.press('Enter');
    await expect(menu).toBeHidden();
    await expect(site.locator('#taBox')).toHaveValue('Привет, плагин!');
    expect(await site.evaluate(() => window.__submitted)).toBe(0);

    await page.evaluate(() => window.octo.cmd('plugin:app.octo.v3.extras:chat-insert'));
    await expect
      .poll(() => hostWin.evaluate(() => window.octo.storage.get('chatCheck')))
      .toBeTruthy();
    const chatCheck = await hostWin.evaluate(() => window.octo.storage.get('chatCheck'));
    expect(chatCheck.ok).toBe(true);
    expect(chatCheck.status).toHaveProperty('open');
    expect(chatCheck.streaks.count).toBe(0);
    await expect(site.locator('#taBox')).toHaveValue('Вставлено плагином');

    const streaksModPath = path.resolve(__dirname, '..', 'src', 'main', 'streaks');
    await app.evaluate((_el, modPath) => {
      const streaks = process.mainModule.require(modPath);
      streaks.mergePayload([
        { conversationId: 'conv-1', peerUid: 'u-1', counter: 7, level: 2, active: true },
      ]);
    }, streaksModPath);
    await expect
      .poll(() => hostWin.evaluate(() => window.octo.storage.get('streakEvents')))
      .toEqual([1]);
    expect((await hostWin.evaluate(() => window.octo.streaks.get())).items[0].counter).toBe(7);
  } finally {
    if (app) await app.close().catch(() => {});
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
