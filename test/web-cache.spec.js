'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const webCache = require('../src/main/web-cache');

function generateTestCert(dir) {
  const keyPath = path.join(dir, 'key.pem');
  const certPath = path.join(dir, 'cert.pem');
  execFileSync('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-keyout',
    keyPath,
    '-out',
    certPath,
    '-days',
    '1',
    '-nodes',
    '-subj',
    '/CN=*.tiktok.com',
    '-addext',
    'subjectAltName=DNS:*.tiktok.com,DNS:*.ttwstatic.com,DNS:*.tiktokcdn.com',
  ]);
  return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
}

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

test('предикаты web-cache: фильтрация статики, медиа, API, заголовков и CORS', () => {
  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://sf16-website-login.neutral.ttwstatic.com/obj/tiktok-web/app.1234abcd.js',
      method: 'GET',
      destination: 'script',
      headers: {},
    }),
  ).toBe(true);

  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://lf16-tiktok-web.ttwstatic.com/obj/tiktok-web/fonts/sans.woff2',
      method: 'GET',
      destination: 'font',
      headers: {},
    }),
  ).toBe(true);

  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://p16-sign.tiktokcdn.com/tos-maliva-avt-0068/avatar~tplv-crop',
      method: 'GET',
      destination: 'image',
      headers: {},
    }),
  ).toBe(true);

  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://lf16-tiktok-web.ttwstatic.com/obj/i18n/ru.json',
      method: 'GET',
      destination: '',
      headers: {},
    }),
  ).toBe(true);

  // Документы, API, авторизация, POST, Range, видеопотоки и чужие хосты не кэшируются.
  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://www.tiktok.com/foryou',
      method: 'GET',
      destination: 'document',
      headers: {},
    }),
  ).toBe(false);
  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://www.tiktok.com/api/recommend/item_list/',
      method: 'GET',
      destination: '',
      headers: {},
    }),
  ).toBe(false);
  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://www.tiktok.com/passport/web/user/login/',
      method: 'GET',
      destination: '',
      headers: {},
    }),
  ).toBe(false);
  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://lf16-tiktok-web.ttwstatic.com/obj/app.js',
      method: 'POST',
      destination: 'script',
      headers: {},
    }),
  ).toBe(false);
  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://p16-sign.tiktokcdn.com/tos/video.mp4',
      method: 'GET',
      destination: 'video',
      headers: {},
    }),
  ).toBe(false);
  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://p16-sign.tiktokcdn.com/tos/asset.js',
      method: 'GET',
      destination: 'script',
      headers: { range: 'bytes=0-100' },
    }),
  ).toBe(false);
  expect(
    webCache.isCacheableStaticRequest({
      url: 'https://accounts.google.com/gsi/client.js',
      method: 'GET',
      destination: 'script',
      headers: {},
    }),
  ).toBe(false);

  expect(
    webCache.isCacheableStaticResponse('https://lf16-tiktok-web.ttwstatic.com/obj/app.js', 200, {
      'content-type': 'application/javascript; charset=utf-8',
    }),
  ).toBe(true);
  expect(
    webCache.isCacheableStaticResponse('https://lf16-tiktok-web.ttwstatic.com/obj/app.js', 200, {
      'content-type': 'application/javascript',
      'set-cookie': 'a=1',
    }),
  ).toBe(false);
  expect(
    webCache.isCacheableStaticResponse('https://www.tiktok.com/foryou', 200, {
      'content-type': 'text/html; charset=utf-8',
    }),
  ).toBe(false);
  expect(
    webCache.isCacheableStaticResponse('https://p16-sign.tiktokcdn.com/tos/v.mp4', 206, {
      'content-type': 'video/mp4',
    }),
  ).toBe(false);
  expect(
    webCache.isCacheableStaticResponse('https://lf16-tiktok-web.ttwstatic.com/obj/big.js', 200, {
      'content-type': 'application/javascript',
      'content-length': String(webCache.MAX_ITEM_BYTES + 1),
    }),
  ).toBe(false);

  const stored = webCache.extractStoredHeaders({
    'Content-Type': 'text/css; charset=utf-8',
    'Content-Encoding': 'br',
    'Content-Length': '1234',
    'Set-Cookie': 'sid=secret',
    'Access-Control-Allow-Origin': 'https://www.tiktok.com',
  });
  expect(stored['content-type']).toBe('text/css; charset=utf-8');
  expect(stored['access-control-allow-origin']).toBe('https://www.tiktok.com');
  expect(stored['content-encoding']).toBeUndefined();
  expect(stored['content-length']).toBeUndefined();
  expect(stored['set-cookie']).toBeUndefined();

  expect(
    webCache.corsMatchesRequest(
      { headers: { 'access-control-allow-origin': 'https://www.tiktok.com' } },
      { origin: 'https://www.tiktok.com' },
    ),
  ).toBe(true);
  expect(
    webCache.corsMatchesRequest(
      { headers: { 'access-control-allow-origin': 'https://www.tiktok.com' } },
      { origin: 'https://business.tiktok.com' },
    ),
  ).toBe(false);

  expect(
    webCache.shouldBypassCacheRead({
      cache: 'reload',
      headers: {},
    }),
  ).toBe(true);
  expect(
    webCache.shouldBypassCacheRead({
      cache: 'default',
      headers: { pragma: 'no-cache' },
    }),
  ).toBe(true);
  expect(
    webCache.shouldBypassCacheRead({
      cache: 'default',
      headers: { 'cache-control': 'max-age=0' },
    }),
  ).toBe(false);

  // Проверка header-перехватчика (без https-перехвата): статика усиливает Cache-Control,
  // а Range / Authorization / видеопотоки / API остаются нетронутыми.
  const prevE2e = process.env.OCTO_E2E;
  const prevWc = process.env.OCTO_WEB_CACHE;
  process.env.OCTO_E2E = '1';
  process.env.OCTO_WEB_CACHE = '1';
  try {
    const scriptDetails = {
      id: 101,
      url: 'https://lf16-tiktok-web.ttwstatic.com/obj/app.js',
      method: 'GET',
      resourceType: 'script',
      statusCode: 200,
      requestHeaders: {},
      responseHeaders: {
        'content-type': ['application/javascript; charset=utf-8'],
        'cache-control': ['no-cache'],
        Expires: ['0'],
      },
    };
    webCache.noteRequest(scriptDetails);
    expect(webCache.applyResponseHeaders(scriptDetails)).toBe(true);
    expect(scriptDetails.responseHeaders['Cache-Control'][0]).toMatch(
      /^public, max-age=\d+, stale-while-revalidate=\d+$/,
    );
    expect(scriptDetails.responseHeaders.Expires).toBeUndefined();

    const rangeScript = {
      id: 102,
      url: 'https://lf16-tiktok-web.ttwstatic.com/obj/app.js',
      method: 'GET',
      resourceType: 'script',
      statusCode: 200,
      requestHeaders: { Range: 'bytes=0-99' },
      responseHeaders: { 'content-type': ['application/javascript'] },
    };
    webCache.noteRequest(rangeScript);
    expect(webCache.applyResponseHeaders(rangeScript)).toBe(false);

    const videoMedia = {
      id: 103,
      url: 'https://v16-web-newkey.tiktokcdn.com/video/tos/video.mp4',
      method: 'GET',
      resourceType: 'media',
      statusCode: 206,
      requestHeaders: { Referer: 'https://www.tiktok.com/' },
      responseHeaders: {
        'content-type': ['video/mp4'],
        'cache-control': ['max-age=86400'],
        Expires: ['Wed, 06 Jan 2027 00:00:00 GMT'],
        Age: ['120'],
      },
    };
    webCache.noteRequest(videoMedia);
    expect(webCache.applyResponseHeaders(videoMedia)).toBe(true);
    expect(videoMedia.responseHeaders['Cache-Control']).toEqual(['no-store']);
    expect(videoMedia.responseHeaders.Expires).toBeUndefined();
    expect(videoMedia.responseHeaders.Age).toBeUndefined();

    // MSE-видеопоток через xhr (HTTP 200 с video/mp4 или application/octet-stream) получает no-store.
    for (const mime of ['video/mp4', 'application/octet-stream']) {
      const mseVideo = {
        id: 1031,
        url: 'https://v19-webapp.tiktokcdn-eu.com/abc/video/tos/alisg/item',
        method: 'GET',
        resourceType: 'xhr',
        statusCode: 200,
        requestHeaders: {},
        responseHeaders: {
          'content-type': [mime],
          'cache-control': ['public, max-age=3600'],
          Expires: ['Wed, 06 Jan 2027 00:00:00 GMT'],
          Age: ['42'],
        },
      };
      webCache.noteRequest(mseVideo);
      expect(webCache.applyResponseHeaders(mseVideo)).toBe(true);
      expect(mseVideo.responseHeaders['Cache-Control']).toEqual(['no-store']);
      expect(mseVideo.responseHeaders.Expires).toBeUndefined();
      expect(mseVideo.responseHeaders.Age).toBeUndefined();
    }

    // Превью/картинка не помечается no-store, а получает положительный Cache-Control.
    const thumbImg = {
      id: 1032,
      url: 'https://p16-sign.tiktokcdn.com/tos-maliva/poster~tplv-crop.webp',
      method: 'GET',
      resourceType: 'image',
      statusCode: 200,
      requestHeaders: {},
      responseHeaders: {
        'content-type': ['image/webp'],
      },
    };
    webCache.noteRequest(thumbImg);
    expect(webCache.applyResponseHeaders(thumbImg)).toBe(true);
    expect(thumbImg.responseHeaders['Cache-Control'][0]).toMatch(
      /^public, max-age=\d+, immutable$/,
    );

    // Длинный max-age от CDN (30 дней) сохраняется, а заголовок Age удаляется.
    const longTtlJs = {
      id: 1033,
      url: 'https://sf16-website-login.neutral.tiktokcdn-eu.com/obj/tiktok_web_login_static_eu/webmssdk/1.0.0.422/webmssdk.js',
      method: 'GET',
      resourceType: 'script',
      statusCode: 200,
      requestHeaders: {},
      responseHeaders: {
        'content-type': ['application/javascript'],
        'cache-control': ['max-age=2592000'],
        Age: ['172800'],
      },
    };
    webCache.noteRequest(longTtlJs);
    expect(webCache.applyResponseHeaders(longTtlJs)).toBe(true);
    expect(longTtlJs.responseHeaders['Cache-Control'][0]).toBe(
      'public, max-age=2592000, immutable',
    );
    expect(longTtlJs.responseHeaders.Age).toBeUndefined();

    // Воркеры и WASM с resourceType='other'/'xhr' тоже кэшируются.
    for (const [assetUrl, resourceType, contentType] of [
      [
        'https://www.tiktok.com/webapp-desktop/static/worker/multiple.worker-0.5.6.js',
        'other',
        'application/javascript',
      ],
      [
        'https://sf16-website-login.neutral.tiktokcdn-eu.com/obj/decoder.wasm',
        'xhr',
        'application/wasm',
      ],
    ]) {
      const staticOther = {
        id: 1034,
        url: assetUrl,
        method: 'GET',
        resourceType,
        statusCode: 200,
        requestHeaders: {},
        responseHeaders: {
          'content-type': [contentType],
          'cache-control': ['max-age=3600'],
        },
      };
      webCache.noteRequest(staticOther);
      expect(webCache.applyResponseHeaders(staticOther)).toBe(true);
      expect(staticOther.responseHeaders['Cache-Control'][0]).toMatch(/^public, max-age=\d+/);
    }

    webCache.noteRequest({
      id: 104,
      url: 'https://lf16-tiktok-web.ttwstatic.com/obj/app.js',
      method: 'GET',
      resourceType: 'script',
      requestHeaders: { Authorization: 'Bearer token' },
    });
    webCache.finishRequest(104);
    expect(
      webCache.applyResponseHeaders({
        id: 104,
        url: 'https://lf16-tiktok-web.ttwstatic.com/obj/app.js',
        method: 'GET',
        resourceType: 'script',
        statusCode: 200,
        responseHeaders: { 'content-type': ['application/javascript'] },
      }),
    ).toBe(true);
  } finally {
    if (prevE2e === undefined) delete process.env.OCTO_E2E;
    else process.env.OCTO_E2E = prevE2e;
    if (prevWc === undefined) delete process.env.OCTO_WEB_CACHE;
    else process.env.OCTO_WEB_CACHE = prevWc;
  }
});

test('дисковый кэш статики, SWR-обновление, прокси-пропуск, настройки и ранний показ на dom-ready', async () => {
  test.setTimeout(90_000);
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-wc-cert-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-wc-data-'));
  const creds = generateTestCert(certDir);

  let jsVersion = 1;
  let cdnVersion = 1;
  let swrVersion = 1;
  let blockStatic = false;
  const hits = Object.create(null);
  const videoTagRequests = [];
  const pendingSlowResponses = [];
  let port = 0;

  const bump = (key) => {
    hits[key] = (hits[key] || 0) + 1;
  };

  const server = https.createServer(creds, (req, res) => {
    const hostHeader = req.headers.host || `www.tiktok.com:${port}`;
    const parsed = new URL(req.url, `https://${hostHeader}`);
    const p = parsed.pathname;

    if (p === '/start-redir') {
      bump('/start-redir');
      res.writeHead(302, {
        Location: `https://www.tiktok.com:${port}/foryou`,
      });
      res.end();
      return;
    }

    if (p === '/foryou') {
      bump('/foryou');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': 'sessionid=keep_me; Domain=.tiktok.com; Path=/; Secure; HttpOnly',
      });
      res.end(`<!doctype html><html><head>
        <title>TikTok Web Cache Test</title>
        <link rel="stylesheet" href="https://lf16-tiktok-web.ttwstatic.com:${port}/obj/app.css" />
      </head><body>
        <div id="probe">ready</div>
        <img id="avatar" src="https://p16-sign.tiktokcdn.com:${port}/avatar-asset" />
        <script src="https://lf16-tiktok-web.ttwstatic.com:${port}/obj/app.js"></script>
        <script src="https://lf16-tiktok-web.ttwstatic.com:${port}/obj/cdn-bundle.js"></script>
      </body></html>`);
      return;
    }

    if (p === '/swr-page') {
      bump('/swr-page');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>SWR Page</title></head><body>
        <script src="https://lf16-tiktok-web.ttwstatic.com:${port}/obj/swr.js"></script>
      </body></html>`);
      return;
    }

    if (p === '/slow-page') {
      bump('/slow-page');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Slow Assets</title></head><body>
        <h1>DOM Ready Fast</h1>
        <img src="https://lf16-tiktok-web.ttwstatic.com:${port}/hanging-img.png" />
      </body></html>`);
      return;
    }

    if (p === '/hanging-img.png') {
      bump('/hanging-img.png');
      res.writeHead(200, { 'Content-Type': 'image/png' });
      pendingSlowResponses.push(res);
      return;
    }

    if (p === '/obj/app.js') {
      bump('/obj/app.js');
      if (blockStatic) {
        res.writeHead(503);
        res.end('offline');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache, must-revalidate',
        ETag: `"js-v${jsVersion}"`,
        'Access-Control-Allow-Origin': '*',
      });
      res.end(`window.__octoTestJsVersion = ${jsVersion};`);
      return;
    }

    if (p === '/obj/cdn-bundle.js') {
      bump('/obj/cdn-bundle.js');
      if (blockStatic) {
        res.writeHead(503);
        res.end('offline');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=120',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(`window.__octoTestCdnVersion = ${cdnVersion};`);
      return;
    }

    if (p === '/obj/swr.js') {
      bump('/obj/swr.js');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=1, stale-while-revalidate=86400',
        ETag: `"swr-v${swrVersion}"`,
        'Access-Control-Allow-Origin': '*',
      });
      res.end(`window.__octoTestSwrVersion = ${swrVersion};`);
      return;
    }

    if (p === '/obj/app.css') {
      bump('/obj/app.css');
      if (blockStatic) {
        res.writeHead(503);
        res.end('offline');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/css; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(
        `/* ${'x'.repeat(1600)} */\n#probe { border-left-width: 7px; border-left-style: solid; }`,
      );
      return;
    }

    if (p === '/avatar-asset') {
      bump('/avatar-asset');
      if (blockStatic) {
        res.writeHead(503);
        res.end('offline');
        return;
      }
      const png1x1 = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      );
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'max-age=60',
      });
      res.end(png1x1);
      return;
    }

    if (p === '/api/echo' && req.method === 'POST') {
      bump('/api/echo');
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, body: Buffer.concat(chunks).toString('utf8') }));
      });
      return;
    }

    if (p === '/api/blob-echo' && req.method === 'POST') {
      bump('/api/blob-echo');
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const buf = Buffer.concat(chunks);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, size: buf.length, hex: buf.toString('hex') }));
      });
      return;
    }

    if (p === '/api/cors-probe') {
      const origin = req.headers.origin || '';
      const expectedOrigin = `https://www.tiktok.com:${port}`;
      if (origin !== expectedOrigin) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('missing origin');
        return;
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': expectedOrigin,
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        res.end();
        return;
      }
      bump('/api/cors-probe');
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': expectedOrigin,
        'Access-Control-Allow-Credentials': 'true',
      });
      res.end(
        JSON.stringify({
          ok: true,
          origin,
          secFetchSite: req.headers['sec-fetch-site'] || '',
          secFetchMode: req.headers['sec-fetch-mode'] || '',
        }),
      );
      return;
    }

    if (p === '/media/video.mp4') {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range',
        });
        res.end();
        return;
      }
      bump('/media/video.mp4');
      const referer = String(req.headers.referer || '');
      const hasValidReferer = referer.includes('tiktok.com');
      if (!hasValidReferer) {
        if (parsed.searchParams.get('probe') === 'tag') {
          videoTagRequests.push({ status: 403, referer, range: req.headers.range || '' });
        }
        res.writeHead(403, {
          'Content-Type': 'text/plain',
          'Access-Control-Allow-Origin': '*',
        });
        res.end('missing referer');
        return;
      }
      const payload = Buffer.from('0123456789abcdef');
      const range = req.headers.range || '';
      if (range === 'bytes=0-4' || range.startsWith('bytes=')) {
        const end = range === 'bytes=0-4' ? 4 : payload.length - 1;
        if (parsed.searchParams.get('probe') === 'tag') {
          videoTagRequests.push({ status: 206, referer, range });
        }
        res.writeHead(206, {
          'Content-Type': 'video/mp4',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes 0-${end}/${payload.length}`,
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges',
        });
        res.end(payload.subarray(0, end + 1));
        return;
      }
      if (parsed.searchParams.get('probe') === 'tag') {
        videoTagRequests.push({ status: 200, referer, range: '' });
      }
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(payload);
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;

  const launchApp = () =>
    electron.launch({
      args: [
        path.join(__dirname, '..'),
        '--no-sandbox',
        '--host-resolver-rules=MAP *.tiktok.com 127.0.0.1,MAP *.ttwstatic.com 127.0.0.1,MAP *.tiktokcdn.com 127.0.0.1',
      ],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_WEB_CACHE: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

  fs.mkdirSync(path.join(userData, 'web-cache'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'web-cache', 'legacy.bin'), 'old');

  let app;
  try {
    app = await launchApp();
    await app.firstWindow();
    const shell = await waitForWindow(app, (w) => w.url().endsWith('/index.html'), 'оболочка');

    await app.evaluate(({ app: electronApp, session }) => {
      electronApp.on('certificate-error', (event, _wc, _url, _err, _cert, callback) => {
        event.preventDefault();
        callback(true);
      });
      session.fromPartition('persist:octo-tiktok').setCertificateVerifyProc((_req, callback) => {
        callback(0);
      });
    });

    // 1. Проверяем, что главный 302-редирект корректно обновляет URL и стреляет did-redirect-navigation.
    const redirResult = await app.evaluate(async ({ app: electronApp }, serverPort) => {
      const { ctx } = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/app-context.js`,
      );
      const wc = ctx.view.webContents;
      if (wc.isLoading()) {
        await new Promise((resolve) => wc.once('did-stop-loading', resolve));
      }
      const redirects = [];
      const onRedir = (details) => {
        if (details?.isMainFrame) redirects.push(details.url);
      };
      wc.on('did-redirect-navigation', onRedir);
      await wc.loadURL(`https://www.tiktok.com:${serverPort}/start-redir`);
      wc.removeListener('did-redirect-navigation', onRedir);
      const jsVersion = await wc.executeJavaScript('window.__octoTestJsVersion');
      const cssBorder = await wc.executeJavaScript(
        'getComputedStyle(document.getElementById("probe")).borderLeftWidth',
      );
      const postRes = await wc.executeJavaScript(
        `fetch('/api/echo', { method: 'POST', body: 'hello-octo' }).then(r => r.json())`,
      );
      const blobRes = await wc.executeJavaScript(
        `fetch('/api/blob-echo', { method: 'POST', body: new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'application/octet-stream' }) }).then(r => r.json())`,
      );
      const corsRes = await wc.executeJavaScript(
        `fetch('https://v16-web-newkey.tiktokcdn.com:${serverPort}/api/cors-probe', { method: 'POST', mode: 'cors', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(async r => ({ status: r.status, json: await r.json() }))`,
      );
      const rangeRes = await wc.executeJavaScript(
        `fetch('https://v16-web-newkey.tiktokcdn.com:${serverPort}/media/video.mp4', { headers: { Range: 'bytes=0-4' } }).then(async r => ({ status: r.status, text: await r.text() }))`,
      );
      await wc.executeJavaScript(`new Promise((resolve) => {
        const video = document.createElement('video');
        video.preload = 'auto';
        video.src = 'https://v16-web-newkey.tiktokcdn.com:${serverPort}/media/video.mp4?probe=tag';
        video.addEventListener('error', () => resolve(true), { once: true });
        video.addEventListener('loadeddata', () => resolve(true), { once: true });
        document.body.appendChild(video);
      })`);
      return {
        finalUrl: wc.getURL(),
        redirects,
        jsVersion,
        cssBorder,
        postRes,
        blobRes,
        corsRes,
        rangeRes,
      };
    }, port);

    expect(redirResult.finalUrl).toBe(`https://www.tiktok.com:${port}/foryou`);
    expect(redirResult.redirects).toContain(`https://www.tiktok.com:${port}/foryou`);
    expect(redirResult.jsVersion).toBe(1);
    expect(redirResult.cssBorder).toBe('7px');
    expect(redirResult.postRes).toEqual({ ok: true, body: 'hello-octo' });
    expect(redirResult.blobRes).toEqual({ ok: true, size: 5, hex: '0102030405' });
    expect(redirResult.corsRes).toEqual({
      status: 200,
      json: {
        ok: true,
        origin: `https://www.tiktok.com:${port}`,
        secFetchSite: 'cross-site',
        secFetchMode: 'cors',
      },
    });
    expect(redirResult.rangeRes).toEqual({ status: 206, text: '01234' });
    expect(videoTagRequests.length).toBeGreaterThanOrEqual(1);
    expect(videoTagRequests.every((r) => r.status === 206 || r.status === 200)).toBe(true);
    expect(
      videoTagRequests.every((r) => r.referer.startsWith(`https://www.tiktok.com:${port}/`)),
    ).toBe(true);
    expect(hits['/obj/app.js']).toBe(1);
    expect(hits['/obj/app.css']).toBe(1);
    expect(hits['/avatar-asset']).toBe(1);
    expect(hits['/api/cors-probe']).toBe(1);
    expect(hits['/foryou']).toBe(1);

    // Ждём сохранения ресурсов во встроенный HTTP-кэш Chromium (без папки web-cache/).
    await expect
      .poll(() =>
        app.evaluate(async ({ app: electronApp }) => {
          const wcMod = process.mainModule.require(
            `${electronApp.getAppPath()}/src/main/web-cache.js`,
          );
          return (await wcMod.statsAsync()).bytes;
        }),
      )
      .toBeGreaterThan(0);
    expect(fs.existsSync(path.join(userData, 'web-cache'))).toBe(false);

    // 2. Блокируем статику (503) и перезагружаем /foryou: HTML идёт в сеть, статика берётся из кэша.
    blockStatic = true;
    const secondLoad = await app.evaluate(async ({ app: electronApp }, serverPort) => {
      const { ctx } = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/app-context.js`,
      );
      const wc = ctx.view.webContents;
      await wc.loadURL(`https://www.tiktok.com:${serverPort}/foryou`);
      return {
        jsVersion: await wc.executeJavaScript('window.__octoTestJsVersion'),
        cdnVersion: await wc.executeJavaScript('window.__octoTestCdnVersion'),
        cssBorder: await wc.executeJavaScript(
          'getComputedStyle(document.getElementById("probe")).borderLeftWidth',
        ),
      };
    }, port);
    expect(secondLoad).toEqual({ jsVersion: 1, cdnVersion: 1, cssBorder: '7px' });
    expect(hits['/foryou']).toBe(2);
    expect(hits['/obj/app.js']).toBe(1);
    expect(hits['/obj/app.css']).toBe(1);
    expect(hits['/obj/cdn-bundle.js']).toBe(1);
    expect(hits['/avatar-asset']).toBe(1);

    // 3. Перезапускаем приложение с blockStatic=true — кэшируемые CDN-ресурсы переживают перезапуск в HTTP-кэше Chromium.
    await app.close();
    app = null;

    app = await launchApp();
    await app.firstWindow();
    const restartedShell = await waitForWindow(
      app,
      (w) => w.url().endsWith('/index.html'),
      'оболочка после перезапуска',
    );
    await app.evaluate(({ app: electronApp, session }) => {
      electronApp.on('certificate-error', (event, _wc, _url, _err, _cert, callback) => {
        event.preventDefault();
        callback(true);
      });
      session.fromPartition('persist:octo-tiktok').setCertificateVerifyProc((_req, callback) => {
        callback(0);
      });
    });

    const thirdLoad = await app.evaluate(async ({ app: electronApp }, serverPort) => {
      const { ctx } = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/app-context.js`,
      );
      const wc = ctx.view.webContents;
      if (wc.isLoading()) {
        await new Promise((resolve) => wc.once('did-stop-loading', resolve));
      }
      await wc.loadURL(`https://www.tiktok.com:${serverPort}/foryou`);
      return {
        cdnVersion: await wc.executeJavaScript('window.__octoTestCdnVersion'),
        avatarComplete: await wc.executeJavaScript(
          'Boolean(document.getElementById("avatar")?.complete && document.getElementById("avatar")?.naturalWidth === 1)',
        ),
      };
    }, port);
    expect(thirdLoad).toEqual({ cdnVersion: 1, avatarComplete: true });
    expect(hits['/obj/cdn-bundle.js']).toBe(1);
    expect(hits['/avatar-asset']).toBe(1);

    // 4. Фоновое обновление SWR (stale-while-revalidate) во встроенном HTTP-кэше Chromium (v1 -> v2).
    blockStatic = false;
    await app.evaluate(async ({ app: electronApp }, serverPort) => {
      process.env.OCTO_WEB_CACHE_MUTABLE_SEC = '1';
      const { ctx } = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/app-context.js`,
      );
      const wc = ctx.view.webContents;
      await wc.loadURL(`https://www.tiktok.com:${serverPort}/swr-page`);
      return wc.executeJavaScript('window.__octoTestSwrVersion');
    }, port);
    expect(hits['/obj/swr.js']).toBe(1);

    await new Promise((resolve) => setTimeout(resolve, 1300));
    swrVersion = 2;

    const swrImmediate = await app.evaluate(async ({ app: electronApp }, serverPort) => {
      const { ctx } = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/app-context.js`,
      );
      const wc = ctx.view.webContents;
      await wc.loadURL(`https://www.tiktok.com:${serverPort}/swr-page`);
      return wc.executeJavaScript('window.__octoTestSwrVersion');
    }, port);
    // Сразу отдалась устаревшая v1, а в фоне Chromium обновил её до v2.
    expect(swrImmediate).toBe(1);
    await expect.poll(() => hits['/obj/swr.js']).toBe(2);
    await expect
      .poll(() =>
        app.evaluate(async ({ app: electronApp }, serverPort) => {
          const { ctx } = process.mainModule.require(
            `${electronApp.getAppPath()}/src/main/app-context.js`,
          );
          const wc = ctx.view.webContents;
          await wc.loadURL(`https://www.tiktok.com:${serverPort}/swr-page`);
          return wc.executeJavaScript('window.__octoTestSwrVersion');
        }, port),
      )
      .toBe(2);
    await app.evaluate(() => {
      delete process.env.OCTO_WEB_CACHE_MUTABLE_SEC;
    });

    // 5. Выключаем кэш (#rowWebCache) -> HTTP-кэш очищается, свежие версии грузятся заново.
    jsVersion = 2;
    cdnVersion = 2;
    if (await restartedShell.locator('#panel').evaluate((node) => node.hidden)) {
      await restartedShell.click('#btnPanel');
    }
    await expect(restartedShell.locator('#panel')).not.toHaveAttribute('hidden', '');
    await restartedShell.click('[data-cat-head="app"]');
    await expect(restartedShell.locator('#rowWebCache')).toHaveAttribute('aria-checked', 'true');
    await restartedShell.evaluate(() => window.octo.cmd('webCache'));
    await expect(restartedShell.locator('#rowWebCache')).toHaveAttribute('aria-checked', 'false');

    await restartedShell.evaluate(() => window.octo.cmd('privacyRefresh'));
    const cacheRow = restartedShell
      .locator('#privacyList .privacy-row')
      .filter({ hasText: 'Кэш элементов TikTok' });
    await expect(cacheRow).toContainText('Выключен');
    await expect(cacheRow.locator('.panel-value')).toHaveText('0 Б');

    const appHitsBeforeOff = hits['/obj/app.js'];
    const offLoad1 = await app.evaluate(async ({ app: electronApp }, serverPort) => {
      const { ctx } = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/app-context.js`,
      );
      const wc = ctx.view.webContents;
      await wc.loadURL(`https://www.tiktok.com:${serverPort}/foryou`);
      return wc.executeJavaScript('window.__octoTestJsVersion');
    }, port);
    expect(offLoad1).toBe(2);

    jsVersion = 3;
    const offLoad2 = await app.evaluate(async ({ app: electronApp }, serverPort) => {
      const { ctx } = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/app-context.js`,
      );
      const wc = ctx.view.webContents;
      await wc.loadURL(`https://www.tiktok.com:${serverPort}/foryou`);
      return wc.executeJavaScript('window.__octoTestJsVersion');
    }, port);
    expect(offLoad2).toBe(3);
    expect(hits['/obj/app.js']).toBe(appHitsBeforeOff + 2);

    // 6. Включаем обратно, наполняем кэш и очищаем в «Приватности» (cookies сохраняются).
    await restartedShell.evaluate(() => window.octo.cmd('webCache'));
    await expect(restartedShell.locator('#rowWebCache')).toHaveAttribute('aria-checked', 'true');
    await app.evaluate(async ({ app: electronApp }, serverPort) => {
      const { ctx } = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/app-context.js`,
      );
      await ctx.view.webContents.loadURL(`https://www.tiktok.com:${serverPort}/foryou`);
    }, port);
    await expect
      .poll(() =>
        app.evaluate(async ({ app: electronApp }) => {
          const wcMod = process.mainModule.require(
            `${electronApp.getAppPath()}/src/main/web-cache.js`,
          );
          return (await wcMod.statsAsync()).bytes;
        }),
      )
      .toBeGreaterThan(0);

    await restartedShell.evaluate(() => window.octo.cmd('privacyRefresh'));
    await expect(cacheRow).toContainText('Включён');
    await expect(cacheRow.locator('.panel-value')).not.toHaveText('0 Б');

    await restartedShell.evaluate(() => window.octo.cmd('privacyDelete', { id: 'webcache' }));
    await expect(cacheRow.locator('.panel-value')).toHaveText('0 Б');
    const cookiesLeft = await app.evaluate(({ session }) =>
      session.fromPartition('persist:octo-tiktok').cookies.get({ name: 'sessionid' }),
    );
    expect(cookiesLeft.some((c) => c.value === 'keep_me')).toBe(true);

    // 7. Раннее снятие #loadingScreen на dom-ready, даже если картинка висит в сети.
    await app.evaluate(async ({ app: electronApp }, serverPort) => {
      const { ctx } = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/app-context.js`,
      );
      ctx.view.webContents
        .loadURL(`https://www.tiktok.com:${serverPort}/slow-page`)
        .catch(() => {});
    }, port);
    await expect.poll(() => hits['/hanging-img.png']).toBe(1);
    await expect(restartedShell.locator('#loadingScreen')).toBeHidden({
      timeout: 4000,
    });
    expect(restartedShell).toBeTruthy();
    expect(shell).toBeTruthy();
  } finally {
    for (const pending of pendingSlowResponses) {
      try {
        pending.end();
      } catch {
        /* сокет уже закрыт */
      }
    }
    if (app) await app.close();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(certDir, { recursive: true, force: true });
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
