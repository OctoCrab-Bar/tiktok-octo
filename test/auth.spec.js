'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { isTikTokAuthUrl, isAuthUrl, isAuthHost, isOAuthPopupUrl } = require('../src/main/shared');

test('предикаты OAuth и страниц входа/регистрации покрывают провайдеров и редиректы', () => {
  expect(isAuthUrl('https://accounts.google.com/o/oauth2/v2/auth?client_id=1')).toBe(true);
  expect(isAuthUrl('https://accounts.google.com/v3/signin/identifier')).toBe(true);
  expect(isAuthUrl('https://accounts.google.com/gsi/select')).toBe(true);
  expect(isAuthUrl('https://accounts.google.com/AccountChooser')).toBe(true);
  expect(isAuthUrl('https://accounts.google.com/signin/oauth/legacy/consent?authuser=0')).toBe(
    true,
  );
  expect(isAuthUrl('https://www.facebook.com/login.php?skip_api_login=1')).toBe(true);
  expect(isAuthUrl('https://www.facebook.com/r.php')).toBe(true);
  expect(isAuthUrl('https://x.com/i/flow/login')).toBe(true);
  expect(isAuthUrl('https://api.x.com/oauth/authenticate')).toBe(true);
  expect(isAuthUrl('https://id.vk.com/auth')).toBe(true);
  expect(isAuthUrl('https://id.vk.ru/auth')).toBe(true);
  expect(isAuthUrl('https://login.vk.com/')).toBe(true);
  expect(isAuthUrl('https://vk.ru/login?act=mobile')).toBe(true);
  expect(isAuthUrl('https://vk.ru/feed')).toBe(false);
  expect(isAuthUrl('https://accounts.google.ru/accounts/SetSID?continue=1')).toBe(true);
  expect(isAuthUrl('https://accounts.google.evil.com/signin')).toBe(false);
  expect(isAuthUrl('https://www.tiktok.com/login')).toBe(false);
  expect(isAuthHost('https://evil.example/oauth')).toBe(false);

  expect(isOAuthPopupUrl('about:blank')).toBe(true);
  expect(isOAuthPopupUrl('https://accounts.youtube.com/accounts/SetSID')).toBe(true);
  expect(isOAuthPopupUrl('https://consent.google.com/m')).toBe(true);
  expect(isOAuthPopupUrl('https://gds.google.com/web/landing')).toBe(true);
  expect(isOAuthPopupUrl('https://ogs.google.com/widget/account')).toBe(true);
  expect(isOAuthPopupUrl('https://www.tiktok.com/login')).toBe(true);
  expect(isOAuthPopupUrl('https://www.youtube.com/watch?v=1')).toBe(false);

  expect(isTikTokAuthUrl('https://www.tiktok.com/login/phone-or-email/email')).toBe(true);
  expect(isTikTokAuthUrl('https://www.tiktok.com/oauth/?page=new')).toBe(true);
  expect(isTikTokAuthUrl('https://www.tiktok.com/oauthLine/?code=1')).toBe(true);
  expect(isTikTokAuthUrl('https://www.tiktok.com/signup')).toBe(true);
  expect(isTikTokAuthUrl('https://www-useast1a.tiktok.com/passport/web/user/login/')).toBe(true);
  expect(isTikTokAuthUrl('https://login-us.www.tiktok.com/passport/web/web_login/')).toBe(true);
  expect(isTikTokAuthUrl('https://login-eu.www.tiktok.com/passport/web/user/login/')).toBe(true);
  expect(isTikTokAuthUrl('https://www.tiktok.com/foryou')).toBe(false);
  expect(isTikTokAuthUrl('https://www.tiktok.com/business-suite')).toBe(false);
});

test('заголовки входа, отсутствие CDP-отладчика на auth-страницах и OAuth popup', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-auth-'));
  const keyPath = path.join(tmpDir, 'key.pem');
  const certPath = path.join(tmpDir, 'cert.pem');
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
    'subjectAltName=DNS:*.tiktok.com,DNS:*.www.tiktok.com,DNS:*.google.com,DNS:*.google.ru,DNS:*.youtube.com,DNS:*.vk.ru',
  ]);

  const seen = [];
  let port = 0;
  const server = https.createServer(
    { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
    (req, res) => {
      seen.push({ host: req.headers.host, url: req.url, headers: req.headers });
      if (req.url === '/login') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><body>
          <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
            __DEFAULT_SCOPE__: {
              'webapp.app-context': {
                region: 'RU',
                priorityRegion: 'RU',
              },
            },
          })}</script>
          <script>
            window.__rehydrationRegion = (() => {
              const raw = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__').textContent;
              return JSON.parse(raw).__DEFAULT_SCOPE__['webapp.app-context'].region;
            })();
            window.testLoginXhr = () => fetch('/passport/web/user/login/', { method: 'POST', credentials: 'include' }).then(r => r.json());
            window.testEuLogin = () => fetch('https://login-eu.www.tiktok.com:${port}/passport/web/user/login/', { method: 'POST', credentials: 'include' }).then(r => r.json());
            window.testRefreshSession = () => fetch('https://www.tiktok.com:${port}/passport/web/account/info/', { method: 'GET', credentials: 'include', headers: { 'x-tt-passport-force-refresh-cookie': '1' } }).then(r => r.json());
            window.openOAuth = () => window.open('https://accounts.google.com:${port}/v3/signin/identifier', 'oauth', 'width=500,height=700');
            window.openTikTokAuthPopup = () => window.open('https://login-us.www.tiktok.com:${port}/passport/web/web_login/', 'oauth_tw', 'width=500,height=700');
            window.openBlankOAuth = () => {
              const w = window.open('about:blank', 'oauth2', 'width=500,height=700');
              if (w) w.location = 'https://accounts.youtube.com:${port}/accounts/SetSID';
              return Boolean(w);
            };
          </script>
        </body></html>`);
        return;
      }
      if (req.url === '/foryou') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body>foryou-ok</body></html>');
        return;
      }
      if (
        req.url === '/passport/web/user/login/' &&
        req.headers.host.startsWith('www.tiktok.com')
      ) {
        res.writeHead(307, {
          Location: `https://www-useast1a.tiktok.com:${port}/passport/web/user/login/`,
          'Access-Control-Allow-Origin': `https://www.tiktok.com:${port}`,
          'Access-Control-Allow-Credentials': 'true',
        });
        res.end();
        return;
      }
      if (
        req.url === '/passport/web/user/login/' &&
        req.headers.host.startsWith('www-useast1a.tiktok.com')
      ) {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': `https://www.tiktok.com:${port}`,
          'Access-Control-Allow-Credentials': 'true',
          'Set-Cookie':
            'sessionid=test_session; Domain=.tiktok.com; Path=/; HttpOnly; Secure; SameSite=None',
        });
        res.end(JSON.stringify({ message: 'success' }));
        return;
      }
      if (
        req.url === '/passport/web/user/login/' &&
        req.headers.host.startsWith('login-eu.www.tiktok.com')
      ) {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': `https://www.tiktok.com:${port}`,
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Headers': 'x-tt-passport-force-refresh-cookie',
          'Set-Cookie': [
            'sessionid=eu_session; Domain=.tiktok.com; Path=/; HttpOnly; Secure; SameSite=None',
            'sid_tt=eu_sid; Domain=.tiktok.com; Path=/; HttpOnly; Secure; SameSite=None',
            'store-country-code=ru; Domain=.tiktok.com; Path=/; HttpOnly; Secure',
          ],
        });
        res.end(JSON.stringify({ message: 'success' }));
        return;
      }
      if (req.url === '/passport/web/account/info/') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: { uid: '1' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>oauth-ok</body></html>');
    },
  );

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;

  let app;
  try {
    app = await electron.launch({
      args: [
        path.join(__dirname, '..'),
        '--no-sandbox',
        '--host-resolver-rules=MAP *.tiktok.com 127.0.0.1,MAP *.google.com 127.0.0.1,MAP *.google.ru 127.0.0.1,MAP *.youtube.com 127.0.0.1,MAP *.vk.ru 127.0.0.1',
      ],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: tmpDir,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();

    let shellPage = app.windows().find((w) => w.url().startsWith('file://'));
    for (let attempt = 0; attempt < 60 && !shellPage; attempt += 1) {
      await new Promise((r) => setTimeout(r, 100));
      shellPage = app.windows().find((w) => w.url().startsWith('file://'));
    }
    expect(shellPage).toBeTruthy();
    await shellPage.evaluate(() => {
      window.location.href = 'https://evil.example/';
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(shellPage.url()).toMatch(/^file:\/\//);

    const result = await app.evaluate(
      async ({ app: electronApp, BrowserWindow, session }, serverPort) => {
        electronApp.on('certificate-error', (event, _wc, _url, _err, _cert, callback) => {
          event.preventDefault();
          callback(true);
        });

        const win = BrowserWindow.getAllWindows()[0];
        const wc = win.contentView.children[0].webContents;
        await wc.loadURL(`https://www.tiktok.com:${serverPort}/login`);

        const debuggerOnLogin = wc.debugger.isAttached();
        const uaDataBrands = await wc.executeJavaScript(
          'navigator.userAgentData ? navigator.userAgentData.brands : []',
        );
        const loginLanguages = await wc.executeJavaScript(
          '({ language: navigator.language, languages: navigator.languages })',
        );
        const xhrRes = await wc.executeJavaScript('window.testLoginXhr()');
        const euRes = await wc.executeJavaScript('window.testEuLogin()');
        const refreshRes = await wc.executeJavaScript('window.testRefreshSession()');
        const ses = session.fromPartition('persist:octo-tiktok');
        const cookies = await ses.cookies.get({ domain: 'tiktok.com', name: 'sessionid' });

        await wc.executeJavaScript('Boolean(window.openOAuth())');
        await new Promise((r) => setTimeout(r, 400));
        const popupsAfterGoogle = BrowserWindow.getAllWindows()
          .filter((w) => w !== win)
          .map((w) => w.webContents.getURL());

        await wc.executeJavaScript('Boolean(window.openTikTokAuthPopup())');
        await new Promise((r) => setTimeout(r, 400));
        const popupsAfterTikTokAuth = BrowserWindow.getAllWindows()
          .filter((w) => w !== win)
          .map((w) => w.webContents.getURL());
        const mainUrlAfterTikTokPopup = wc.getURL();

        const blankPopupCreated = await wc.executeJavaScript('window.openBlankOAuth()');
        await new Promise((r) => setTimeout(r, 400));
        const popupsAfterYoutube = BrowserWindow.getAllWindows()
          .filter((w) => w !== win)
          .map((w) => w.webContents.getURL());

        for (const w of BrowserWindow.getAllWindows()) {
          if (w !== win && !w.isDestroyed()) w.close();
        }

        await wc.loadURL(`https://www.tiktok.com:${serverPort}/foryou`);

        const mod = process
          .getBuiltinModule('module')
          .createRequire(`${process.cwd()}/package.json`);
        const sessionMod = mod('./src/main/session');
        const regionMod = mod('./src/main/region');
        const infraAndPermChecks = {
          euInfra: sessionMod.isTikTokInfraUrl('https://mcs-ie.tiktokw.eu/'),
          euStorage: sessionMod.permissionAllowed('storage-access', 'https://mcs-ie.tiktokw.eu/'),
          googleStorage: sessionMod.permissionAllowed(
            'storage-access',
            'https://accounts.google.com/',
          ),
          evilStorage: sessionMod.permissionAllowed('storage-access', 'https://evil.example/'),
        };

        // Не-HttpOnly подменная cookie удаляется при выключенном регионе,
        // а HttpOnly cookie от паспорта TikTok (store-country-code=ru) сохраняется.
        await ses.cookies.set({
          url: `https://www.tiktok.com:${serverPort}/`,
          name: 'store-country-code',
          value: 'jp',
          path: '/',
          secure: true,
        });
        await regionMod.applyRegionCookies(ses, { clear: true });
        const countryAfterClear = await ses.cookies.get({ name: 'store-country-code' });

        // При включённом регионе на /login не подменяется контекст/часовой пояс и не пишется host-only cookie.
        const presetReloaded = new Promise((resolve) => {
          const timer = setTimeout(resolve, 600);
          wc.once('did-finish-load', () => {
            clearTimeout(timer);
            resolve();
          });
        });
        regionMod.setPreset('jp');
        await presetReloaded;
        await regionMod.applyRegionCookies(ses, { clear: true });
        const countryOnPreset = await ses.cookies.get({ name: 'store-country-code' });
        await wc.loadURL(`https://www.tiktok.com:${serverPort}/login`);
        const loginRegionState = await wc.executeJavaScript(
          '({ region: window.__rehydrationRegion, tz: Intl.DateTimeFormat().resolvedOptions().timeZone })',
        );

        await ses.cookies.remove(`https://www.tiktok.com:${serverPort}/`, 'store-country-code');
        await regionMod.applyRegionCookies(ses, { clear: false });
        const countryOnCleanPreset = await ses.cookies.get({ name: 'store-country-code' });

        const profileRouteMod = mod('./src/main/profile-route');
        await ses.cookies.remove('https://www.tiktok.com/', 'sessionid');
        await ses.cookies.set({
          url: 'https://www.tiktok.com/',
          name: 'sessionid',
          value: 'host_only_session',
          path: '/',
          secure: true,
          httpOnly: true,
        });
        const hostOnlyLoggedIn = await profileRouteMod.hasAuthCookies(ses);

        return {
          debuggerOnLogin,
          uaDataBrands,
          loginLanguages,
          hostOnlyLoggedIn,
          xhrRes,
          euRes,
          refreshRes,
          hasSessionCookie: cookies.some((c) => c.value === 'eu_session'),
          popupsAfterGoogle,
          popupsAfterTikTokAuth,
          mainUrlAfterTikTokPopup,
          blankPopupCreated,
          popupsAfterYoutube,
          infraAndPermChecks,
          countryAfterClear: countryAfterClear.map((c) => ({
            value: c.value,
            httpOnly: c.httpOnly,
            domain: c.domain,
          })),
          countryOnPreset: countryOnPreset.map((c) => ({
            value: c.value,
            httpOnly: c.httpOnly,
            domain: c.domain,
          })),
          countryOnCleanPreset: countryOnCleanPreset.map((c) => ({
            value: c.value,
            httpOnly: c.httpOnly,
            domain: c.domain,
          })),
          loginRegionState,
        };
      },
      port,
    );

    expect(result.debuggerOnLogin).toBe(false);
    expect(result.uaDataBrands.map((b) => b.brand)).toContain('Google Chrome');
    expect(result.loginLanguages).toEqual({
      language: 'ru-RU',
      languages: ['ru-RU', 'ru', 'en-US', 'en'],
    });
    expect(result.hostOnlyLoggedIn).toBe(true);
    expect(result.xhrRes).toEqual({ message: 'success' });
    expect(result.euRes).toEqual({ message: 'success' });
    expect(result.refreshRes).toEqual({ data: { uid: '1' } });
    expect(result.hasSessionCookie).toBe(true);
    expect(result.popupsAfterGoogle.some((u) => u.includes('accounts.google.com'))).toBe(true);
    expect(result.popupsAfterTikTokAuth.some((u) => u.includes('login-us.www.tiktok.com'))).toBe(
      true,
    );
    expect(result.mainUrlAfterTikTokPopup).toContain('/login');
    expect(result.blankPopupCreated).toBe(true);
    expect(result.popupsAfterYoutube.some((u) => u.includes('accounts.youtube.com'))).toBe(true);
    expect(result.infraAndPermChecks).toEqual({
      euInfra: true,
      euStorage: true,
      googleStorage: true,
      evilStorage: false,
    });
    expect(result.countryAfterClear.some((c) => c.value === 'ru' && c.httpOnly === true)).toBe(
      true,
    );
    expect(result.countryAfterClear.some((c) => c.value === 'jp' && c.httpOnly === false)).toBe(
      false,
    );
    expect(result.countryOnPreset.some((c) => c.domain === 'www.tiktok.com')).toBe(false);
    expect(
      result.countryOnPreset.some(
        (c) => c.value === 'ru' && c.httpOnly === true && c.domain === '.tiktok.com',
      ),
    ).toBe(true);
    expect(result.countryOnCleanPreset.some((c) => c.domain === 'www.tiktok.com')).toBe(false);
    expect(
      result.countryOnCleanPreset.some(
        (c) => c.value === 'jp' && c.httpOnly === false && c.domain === '.tiktok.com',
      ),
    ).toBe(true);
    expect(result.loginRegionState.region).toBe('RU');
    expect(result.loginRegionState.tz).not.toBe('Asia/Tokyo');

    const loginNav = seen.find((s) => s.url === '/login');
    expect(loginNav).toBeTruthy();
    expect(loginNav.headers['accept-language']).toBe('ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7');
    expect(loginNav.headers['sec-ch-ua']).toBe(
      result.uaDataBrands.map((b) => `"${b.brand}";v="${b.version}"`).join(', '),
    );
    expect(loginNav.headers['sec-ch-ua']).toContain('"Google Chrome"');
    expect(loginNav.headers['sec-ch-ua']).toContain('"Chromium"');

    const redirectXhr = seen.find(
      (s) => s.url === '/passport/web/user/login/' && s.host.startsWith('www-useast1a.tiktok.com'),
    );
    expect(redirectXhr).toBeTruthy();
    expect(redirectXhr.headers['accept-language']).toBe('ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7');
    expect(redirectXhr.headers['sec-ch-ua']).toContain('"Google Chrome"');

    const accountInfoReq = seen.find((s) => s.url === '/passport/web/account/info/');
    expect(accountInfoReq).toBeTruthy();
    expect(accountInfoReq.headers['cache-control']).toBeUndefined();
    expect(accountInfoReq.headers['pragma']).toBeUndefined();

    const foryouReq = seen.find((s) => s.url === '/foryou');
    expect(foryouReq).toBeTruthy();
    expect(foryouReq.headers.cookie).toContain('sessionid=eu_session');
    expect(foryouReq.headers.cookie).toContain('sid_tt=eu_sid');
  } finally {
    if (app) await app.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
