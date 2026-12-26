'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const {
  normalizeProfilePath,
  isProfilePageUrl,
  isOwnProfileUrl,
  isProfileDetailApiUrl,
  isProfileUpdateApiUrl,
} = require('../src/main/profile-route');

test('предикаты маршрутов и API профиля корректно распознают пути и отсекают служебные адреса', () => {
  expect(normalizeProfilePath('@churros_dev')).toBe('/@churros_dev');
  expect(normalizeProfilePath('https://www.tiktok.com/@churros_dev?lang=ru')).toBe('/@churros_dev');
  expect(normalizeProfilePath('/@churros_dev/video/123')).toBe('');
  expect(normalizeProfilePath('/@churros_dev/live')).toBe('');
  expect(normalizeProfilePath('/login')).toBe('');
  expect(normalizeProfilePath('https://evil.example/@churros_dev')).toBe('');

  expect(isProfilePageUrl('https://www.tiktok.com/@churros_dev')).toBe(true);
  expect(isProfilePageUrl('https://www.tiktok.com/@churros_dev/video/123')).toBe(false);
  expect(isProfilePageUrl('https://www.tiktok.com/login')).toBe(false);

  expect(isOwnProfileUrl('https://www.tiktok.com/@Churros_Dev', '/@churros_dev')).toBe(true);
  expect(isOwnProfileUrl('https://www.tiktok.com/@other', '/@churros_dev')).toBe(false);

  expect(
    isProfileDetailApiUrl('https://www.tiktok.com/api/user/detail/?uniqueId=churros_dev'),
  ).toBe(true);
  expect(isProfileDetailApiUrl('https://www.tiktok.com/tiktok/user/detail/v1/')).toBe(true);
  expect(isProfileDetailApiUrl('https://www.tiktok.com/passport/web/account/info/')).toBe(true);
  expect(isProfileDetailApiUrl('https://www.tiktok.com/passport/account/info/v2/')).toBe(true);
  expect(isProfileDetailApiUrl('https://www.tiktok.com/api/post/item_list/')).toBe(false);

  expect(isProfileUpdateApiUrl('https://www.tiktok.com/api/update/profile/')).toBe(true);
  expect(isProfileUpdateApiUrl('https://www.tiktok.com/tiktok/user/profile/update/v1/')).toBe(true);
  expect(isProfileUpdateApiUrl('https://www.tiktok.com/api/commit/user/')).toBe(true);
  expect(isProfileUpdateApiUrl('https://www.tiktok.com/passport/web/account/info/update/')).toBe(
    true,
  );
  expect(isProfileUpdateApiUrl('https://www.tiktok.com/api/user/detail/')).toBe(false);
});

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

function viewInfo(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith('/index.html'),
    );
    const view = win?.contentView?.children?.[0];
    return view ? { url: view.webContents.getURL() } : null;
  });
}

test('авторизованный профиль не попадает на /login и обновляется без устаревшего кэша', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-profile-route-'));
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
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );

    await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const ses = win.contentView.children[0].webContents.session;
      globalThis.__profileBioText = 'Нет описания.';
      globalThis.__profileLoads = 0;

      await ses.cookies.set({
        url: 'https://www.tiktok.com/',
        domain: '.tiktok.com',
        name: 'sessionid',
        value: 'mock-session-123',
        path: '/',
        secure: true,
      });

      ses.protocol.handle('https', (req) => {
        const u = new URL(req.url);
        if (u.hostname !== 'www.tiktok.com') {
          return new Response('ok', { headers: { 'content-type': 'text/html; charset=utf-8' } });
        }

        if (u.pathname === '/login') {
          return new Response(
            `<!doctype html><html><head><title>Войти</title></head><body>
              <div>Вы уже вошли, повторять не нужно</div>
              <button data-e2e="top-login-button">Войти</button>
            </body></html>`,
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }

        if (u.pathname === '/foryou') {
          // Страница без [data-e2e="nav-profile"] в DOM, но с данными пользователя в гидрации.
          return new Response(
            `<!doctype html><html><head><title>TikTok</title></head><body>
              <script>
                window.__UNIVERSAL_DATA_FOR_REHYDRATION__ = {
                  __DEFAULT_SCOPE__: { 'webapp.app-context': { user: { uniqueId: 'churros_dev' } } }
                };
              </script>
              <main>ForYou</main>
            </body></html>`,
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }

        if (u.pathname === '/@churros_dev') {
          globalThis.__profileLoads += 1;
          return new Response(
            `<!doctype html><html><head><title>Churros (@churros_dev)</title></head><body>
              <main>
                <button data-e2e="edit-profile-button">Изменить профиль</button>
                <div data-e2e="user-bio" id="bio">${globalThis.__profileBioText}</div>
              </main>
            </body></html>`,
            {
              headers: {
                'content-type': 'text/html; charset=utf-8',
                'cache-control': 'max-age=3600',
              },
            },
          );
        }

        return new Response('<!doctype html><html><body>OK</body></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      });

      await win.contentView.children[0].webContents.loadURL('https://www.tiktok.com/login');
    });

    // На /login не подсвечивается «Рекомендации».
    await expect.poll(async () => (await viewInfo(app))?.url).toBe('https://www.tiktok.com/login');
    await expect(page.locator('[data-sidenav="foryou"]')).not.toHaveClass(/is-current/);

    // Клик по «Профиль» при наличии сессии не остаётся на /login, а переходит в /@churros_dev.
    await page.locator('[data-sidenav="profile"]').click();
    await expect
      .poll(async () => (await viewInfo(app))?.url)
      .toBe('https://www.tiktok.com/@churros_dev');
    await expect(page.locator('[data-sidenav="profile"]')).toHaveClass(/is-current/);
    await expect(site.locator('#bio')).toHaveText('Нет описания.');

    // После изменения описания на сервере повторный клик по «Профиль» или reload обновляет страницу без кэша.
    await app.evaluate(() => {
      globalThis.__profileBioText = 'Новое описание профиля';
    });
    await page.locator('[data-sidenav="profile"]').click();
    await expect(site.locator('#bio')).toHaveText('Новое описание профиля');

    await app.evaluate(() => {
      globalThis.__profileBioText = 'Обновлено через reload';
    });
    await page.evaluate(() => window.octo.cmd('reload'));
    await expect(site.locator('#bio')).toHaveText('Обновлено через reload');

    // Без cookies сессии клик по «Профиль» со страницы без nav-profile ведёт на /login.
    await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const wc = win.contentView.children[0].webContents;
      await wc.session.cookies.remove('https://www.tiktok.com/', 'sessionid');
      await wc.loadURL('https://www.tiktok.com/upload');
    });
    await expect.poll(async () => (await viewInfo(app))?.url).toBe('https://www.tiktok.com/upload');
    await page.locator('[data-sidenav="profile"]').click();
    await expect.poll(async () => (await viewInfo(app))?.url).toBe('https://www.tiktok.com/login');
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('без входа клик по «Профиль» с href="/@" не закрывает модалку входа и не перезагружает /foryou', async () => {
  test.setTimeout(60_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-profile-modal-'));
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
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );

    await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const ses = win.contentView.children[0].webContents.session;
      globalThis.__atProfileHits = 0;

      ses.protocol.handle('https', (req) => {
        const u = new URL(req.url);
        if (u.pathname === '/@') globalThis.__atProfileHits += 1;
        if (u.pathname === '/foryou') {
          return new Response(
            `<!doctype html><html><head><title>TikTok</title></head><body>
              <a data-e2e="nav-profile" href="/@" id="navProf">
                <button type="button">Профиль</button>
              </a>
              <script>
                document.getElementById('navProf').addEventListener('click', (e) => {
                  e.preventDefault();
                  if (!document.getElementById('loginModal')) {
                    const dlg = document.createElement('div');
                    dlg.id = 'loginModal';
                    dlg.setAttribute('role', 'dialog');
                    dlg.textContent = 'Войдите в TikTok';
                    document.body.appendChild(dlg);
                  }
                });
              </script>
            </body></html>`,
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response('<!doctype html><html><body>OK</body></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      });

      await win.contentView.children[0].webContents.loadURL('https://www.tiktok.com/foryou');
    });

    await expect.poll(async () => (await viewInfo(app))?.url).toBe('https://www.tiktok.com/foryou');
    await page.locator('[data-sidenav="profile"]').click();
    await expect(site.locator('#loginModal')).toBeVisible({ timeout: 5000 });
    await site.waitForTimeout(700);
    expect((await viewInfo(app))?.url).toBe('https://www.tiktok.com/foryou');
    await expect(site.locator('#loginModal')).toBeVisible();
    const hits = await app.evaluate(() => globalThis.__atProfileHits);
    expect(hits).toBe(0);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
