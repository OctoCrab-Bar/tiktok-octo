'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Чат сбоку: один клик по «Сообщениям» открывает панель поверх ленты,
 * двойной — обычную страницу сообщений на всё окно.
 *
 * Сайт не грузим: OCTO_HOME_URL и OCTO_CHAT_URL указывают на локальные
 * about:blank/data:-страницы, поэтому тест не зависит от TikTok и сети.
 * Клики синтетические: так проверяется наш перехватчик в странице, а не
 * навигация самого сайта.
 */

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

function views(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return [];
    return win.contentView.children.map((child) => ({
      url: child.webContents.getURL(),
      bounds: child.getBounds(),
      destroyed: child.webContents.isDestroyed(),
    }));
  });
}

test('чат открывается панелью слева, двойной клик — страницей', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-chat-'));
  const chatHtml = `<!doctype html>
<html><body style="margin:0;background:#fff;color:#111">
  <div class="DivSideNavContainer" id="site-nav">nav</div>
  <div class="DivHeaderContainer" id="site-header">header</div>
  <div class="DivBodyContainer"><p id="chat">chat</p></div>
</body></html>`;
  const chatUrl = `data:text/html,${encodeURIComponent(chatHtml)}`;
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_CHAT_URL: chatUrl,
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

    const before = await views(app);
    expect(before).toHaveLength(1);
    expect(before[0].url).toBe('about:blank');

    // Ссылка «Сообщения» как на сайте: перехватчик должен открыть панель,
    // а не пустить роутер TikTok на отдельную страницу.
    await site.evaluate(() => {
      const link = document.createElement('a');
      link.id = 'octo-messages';
      link.href = 'https://www.tiktok.com/messages';
      link.textContent = 'Сообщения';
      document.body.append(link);
      // Сайт может открывать свой чат уже на pointerdown/click: проверяем,
      // что до его обработчиков событие не доходит.
      window.__siteOpened = false;
      link.addEventListener('pointerdown', () => {
        window.__siteOpened = true;
      });
      link.addEventListener('click', () => {
        window.__siteOpened = true;
      });
    });
    await site.click('#octo-messages');
    expect(await site.evaluate(() => window.__siteOpened)).toBe(false);

    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(
        async () => {
          const list = await views(app);
          return (
            list.length === 3 &&
            list.some((view) => view.url.startsWith('data:text/html')) &&
            list.some((view) => view.url.endsWith('/chat.html'))
          );
        },
        { message: 'панель чата не появилась' },
      )
      .toBe(true);

    const withChat = await views(app);
    const chatEngineView = withChat.find((view) => view.url.startsWith('data:text/html'));
    const customChatView = withChat.find((view) => view.url.endsWith('/chat.html'));
    const feedView = withChat.find((view) => view.url === 'about:blank');
    expect(chatEngineView, 'движок загрузил адрес чата').toBeTruthy();
    expect(customChatView, 'кастомный интерфейс чата смонтирован').toBeTruthy();
    expect(feedView, 'лента осталась на своей странице').toBeTruthy();
    // По умолчанию слева стоит кастомное меню (240 px), а чат поджимает ленту после завершения анимации.
    await expect
      .poll(async () => {
        const list = await views(app);
        const ui = list.find((view) => view.url.endsWith('/chat.html'));
        const feed = list.find((view) => view.url === 'about:blank');
        return Boolean(
          ui &&
          feed &&
          ui.bounds.width === 420 &&
          ui.bounds.x === 240 &&
          feed.bounds.x === 240 + 420 + 12,
        );
      })
      .toBe(true);

    // Кастомный интерфейс чата наследует тему приложения, а скрытый веб-движок
    // работает в лёгком headless-режиме без тяжёлых feed-наблюдателей косметики.
    const customChatPage = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/chat.html'),
      'кастомный интерфейс чата',
    );
    const chatPage = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith('data:text/html'),
      'страница панели чата',
    );

    const readCustomTheme = async () => {
      try {
        return await customChatPage.evaluate(
          () => document.documentElement?.getAttribute('data-theme') || '',
        );
      } catch {
        return '';
      }
    };
    await expect.poll(readCustomTheme).toBe('dark');

    // Переключатель AMOLED-темы синхронизируется с кастомным чатом.
    const readCustomAmoled = async () => {
      try {
        return await customChatPage.evaluate(
          () => document.documentElement?.getAttribute('data-amoled') || '',
        );
      } catch {
        return '';
      }
    };
    await page.evaluate(() => window.octo.cmd('themeAmoled', true));
    await expect.poll(readCustomAmoled).toBe('true');
    await page.evaluate(() => window.octo.cmd('themeAmoled', false));
    await expect.poll(readCustomAmoled).toBe('false');

    // Скрытый движок не нагружается MD3-наблюдателем ленты.
    const engineMd3 = await chatPage.evaluate(
      () => document.documentElement?.getAttribute('data-octo-md3') || '',
    );
    expect(engineMd3).toBe('');

    // Кнопка в полосе заголовка закрывает панель.
    await page.click('#btnChat');
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await views(app)).length).toBe(1);

    // И открывает её снова — без клика по сайту.
    await page.click('#btnChat');
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await views(app)).length).toBe(3);
    await page.click('#btnChat');
    await expect.poll(async () => (await views(app)).length).toBe(1);

    // Кнопка «Сообщения» в левом меню открывает полноэкранный Octo-чат без навигации ленты.
    await page.evaluate(() => window.octo.cmd('sideNav', 'messages'));
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(async () => {
        const list = await views(app);
        const ui = list.find((view) => view.url.endsWith('/chat.html'));
        return ui ? ui.bounds.width : 0;
      })
      .toBeGreaterThan(600);
    const fullViews = await views(app);
    expect(fullViews.some((view) => view.url === 'about:blank')).toBe(true);

    // Повторный вызов sideNav('messages') закрывает полный чат.
    await page.evaluate(() => window.octo.cmd('sideNav', 'messages'));
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await views(app)).length).toBe(1);
  } finally {
    if (app) await app.close();
  }
});

test('панель чата пропускает вложенный iframe Business Suite, не уводя основное окно', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-chat-iframe-'));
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
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );

    // Мокаем https://www.tiktok.com прямо в сессии, чтобы не ходить в сеть.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const ses = win.contentView.children[0].webContents.session;
      ses.protocol.handle('https', (req) => {
        const url = new URL(req.url);
        if (url.hostname === 'www.tiktok.com' && url.pathname === '/@creator') {
          return new Response(
            '<!doctype html><html><body><header id="site-header"><a id="octo-messages" href="https://www.tiktok.com/messages">Сообщения</a></header><main><button id="profileDmBtn" type="button" data-e2e="message-button" onclick="window.__profileDmClicked = (window.__profileDmClicked || 0) + 1;">Сообщение</button></main></body></html>',
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        if (url.hostname === 'www.tiktok.com' && url.pathname === '/messages') {
          return new Response(
            '<!doctype html><html><body><iframe id="dmFrame" src="https://www.tiktok.com/business-suite/messages"></iframe></body></html>',
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        if (url.hostname === 'www.tiktok.com' && url.pathname === '/business-suite/messages') {
          return new Response(
            '<!doctype html><html><body><div id="bs-ready">Inbox OK</div></body></html>',
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response('<!doctype html><html><body>ok</body></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      });
    });

    // Кнопка «Сообщение» ([data-e2e="message-button"]) в профиле перехватывается
    // и открывает панель Octo-чата, не уводя основное окно в Business Suite.
    await site.goto('https://www.tiktok.com/@creator');
    await site.click('#profileDmBtn');
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'true');
    expect(await site.evaluate(() => window.__profileDmClicked || 0)).toBe(0);

    const chatPage = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'https://www.tiktok.com/messages',
      'панель /messages',
    );

    await expect
      .poll(async () =>
        chatPage.evaluate(() => {
          const frame = document.getElementById('dmFrame');
          return frame?.contentDocument?.getElementById('bs-ready')?.textContent || '';
        }),
      )
      .toBe('Inbox OK');

    // Основное окно не должно быть перенаправлено на Business Suite.
    const list = await views(app);
    expect(list.some((view) => view.url === 'https://www.tiktok.com/@creator')).toBe(true);
    expect(list.some((view) => view.url.includes('/business-suite'))).toBe(false);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('кнопка «Сообщение» в профиле передаёт uid и sec_uid нового человека в /messages', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-chat-profile-uid-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..')],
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
      (candidate) => candidate.url().includes('index.html'),
      'оболочка',
    );
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );

    const rehydration = JSON.stringify({
      __DEFAULT_SCOPE__: {
        'webapp.app-context': { user: { uid: '100000001' } },
        'webapp.user-detail': {
          userInfo: {
            user: {
              id: '7123456789012345678',
              uniqueId: 'new_creator',
              nickname: 'Новый Автор',
              secUid: 'MS4wLjABAAAAtestsecuid',
            },
          },
        },
      },
    });

    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const ses = win.contentView.children[0].webContents.session;
      ses.protocol.handle('https', (req) => {
        const url = new URL(req.url);
        if (url.hostname === 'www.tiktok.com' && url.pathname === '/@new_creator') {
          return new Response(
            `<!doctype html><html><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${globalThis.__octoTestRehydration}</script><main><button id="profileDmBtn" type="button" data-e2e="message-button">Сообщение</button></main></body></html>`,
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response('<!doctype html><html><body>ok</body></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      });
    });
    await app.evaluate((_e, json) => {
      globalThis.__octoTestRehydration = json;
    }, rehydration);

    await site.goto('https://www.tiktok.com/@new_creator');
    await site.click('#profileDmBtn');
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'true');

    const chatPage = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith('https://www.tiktok.com/messages'),
      'панель /messages?u=...',
    );
    const parsed = new URL(chatPage.url());
    expect(parsed.searchParams.get('u')).toBe('7123456789012345678');
    expect(parsed.searchParams.get('sec_uid')).toBe('MS4wLjABAAAAtestsecuid');
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('sideNav("messages") открывает полный Octo-чат без ухода ленты с /foryou', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-chat-full-video-'));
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
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );

    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const ses = win.contentView.children[0].webContents.session;
      ses.protocol.handle('https', (request) => {
        const url = new URL(request.url);
        if (url.hostname === 'www.tiktok.com' && url.pathname === '/messages') {
          return new Response(
            '<!doctype html><html><body><div id="native-messages">Messages</div></body></html>',
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response('<!doctype html><html><body>ok</body></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      });
    });

    await site.goto('https://www.tiktok.com/foryou');
    await page.evaluate(() => window.octo.cmd('sideNav', 'messages'));
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(async () => {
        const list = await views(app);
        const ui = list.find((view) => view.url.endsWith('/chat.html'));
        const engine = list.find((view) => view.url === 'https://www.tiktok.com/messages');
        return Boolean(ui && ui.bounds.width > 600 && engine);
      })
      .toBe(true);
    expect(site.url()).toBe('https://www.tiktok.com/foryou');

    await page.evaluate(() => window.octo.cmd('sideNav', 'messages'));
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await views(app)).length).toBe(1);
    expect(site.url()).toBe('https://www.tiktok.com/foryou');
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
