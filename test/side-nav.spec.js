'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

function viewBounds(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith('/index.html'),
    );
    if (!win) return null;
    const view = win.contentView.children[0];
    return view ? { url: view.webContents.getURL(), bounds: view.getBounds() } : null;
  });
}

test('кастомное левое меню навигации: поиск, разделы, сворачивание и скрытие нативного меню', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-sidenav-'));
  const stateFile = path.join(userData, 'octo-state.json');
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

    // Мокаем https://www.tiktok.com, чтобы не ходить в сеть.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const ses = win.contentView.children[0].webContents.session;
      ses.protocol.handle('https', (req) => {
        const u = new URL(req.url);
        if (u.hostname === 'www.tiktok.com') {
          return new Response(
            `<!doctype html><html><head><title>(5) TikTok</title></head><body>
              <aside class="DivSideNavContainer" id="nativeSideNav">
                <a data-e2e="nav-foryou" href="/foryou">For You</a>
                <a data-e2e="nav-profile" href="/@octo_user">Profile</a>
              </aside>
              <main id="mockMain" data-path="${u.pathname}${u.search}">OK ${u.pathname}${u.search}</main>
            </body></html>`,
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response('ok', { headers: { 'content-type': 'text/html; charset=utf-8' } });
      });
    });

    // 1. Меню видно, занимает 240 px, сдвигает WebContentsView и подсвечивает «Рекомендации».
    await expect(page.locator('#appSideNav')).toBeVisible();
    const navBox = await page.locator('#appSideNav').boundingBox();
    expect(Math.round(navBox.width)).toBe(240);
    const navBorders = await page.evaluate(() => ({
      nav: getComputedStyle(document.getElementById('appSideNav')).borderRightWidth,
      search: getComputedStyle(document.getElementById('sideNavSearchBar')).borderTopWidth,
    }));
    expect(navBorders).toEqual({ nav: '0px', search: '0px' });
    await expect.poll(async () => (await viewBounds(app))?.bounds?.x).toBe(240);
    await expect(page.locator('[data-sidenav="foryou"]')).toHaveClass(/is-current/);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const ind = document.getElementById('appSideNavIndicator')?.getBoundingClientRect();
          const btn = document.querySelector('[data-sidenav="foryou"]')?.getBoundingClientRect();
          return ind && btn ? Math.abs(ind.top - btn.top) : 999;
        }),
      )
      .toBeLessThan(2);

    // 2. Переходы по разделам, профиль через скрытый data-e2e и поиск.
    await page.locator('[data-sidenav="explore"]').click();
    await expect
      .poll(async () => (await viewBounds(app))?.url)
      .toBe('https://www.tiktok.com/explore');
    await expect(page.locator('[data-sidenav="explore"]')).toHaveClass(/is-current/);

    // Нативное меню TikTok на загруженной странице полностью скрыто, а при потере CSS самовосстанавливается.
    await expect
      .poll(() =>
        site.evaluate(() => getComputedStyle(document.getElementById('nativeSideNav')).display),
      )
      .toBe('none');

    const selfHealOk = await app.evaluate(
      async ({ BrowserWindow }, cosmeticsPath) => {
        const req =
          process.mainModule?.require ||
          process.getBuiltinModule('module').createRequire(cosmeticsPath);
        const cosmetics = req(cosmeticsPath);
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().endsWith('/index.html'),
        );
        const wc = win.contentView.children[0].webContents;
        const expected = cosmetics.cssStamp();
        const actual = await wc.executeJavaScript(
          'getComputedStyle(document.documentElement).getPropertyValue("--octo-css-stamp").trim()',
        );
        let reapplied = false;
        const origInsert = wc.insertCSS.bind(wc);
        wc.insertCSS = (...args) => {
          reapplied = true;
          return origInsert(...args);
        };
        await wc.executeJavaScript(
          'document.documentElement.style.setProperty("--octo-css-stamp", "stale")',
        );
        cosmetics.schedule(10, wc, { force: true });
        await new Promise((resolve) => setTimeout(resolve, 160));
        await wc.executeJavaScript(
          'document.documentElement.style.removeProperty("--octo-css-stamp")',
        );
        wc.insertCSS = origInsert;
        return { expected, actual, reapplied };
      },
      path.join(__dirname, '..', 'src', 'main', 'cosmetics'),
    );
    expect(selfHealOk.actual).toBe(selfHealOk.expected);
    expect(selfHealOk.reapplied).toBe(true);

    // Счётчик непрочитанных из заголовка страницы отражается на пункте «Сообщения».
    await expect(page.locator('#sideNavUnread')).toHaveText('5');

    // Профиль читает /@octo_user из скрытого [data-e2e="nav-profile"].
    await page.locator('[data-sidenav="profile"]').click();
    await expect
      .poll(async () => (await viewBounds(app))?.url)
      .toBe('https://www.tiktok.com/@octo_user');
    await expect(page.locator('[data-sidenav="profile"]')).toHaveClass(/is-current/);

    // Поиск переходит на /search?q=...
    await page.locator('#sideNavSearch').fill('cats');
    await expect(page.locator('#btnSideNavSearchClear')).toBeVisible();
    await page.locator('#sideNavSearch').press('Enter');
    await expect
      .poll(async () => (await viewBounds(app))?.url)
      .toBe('https://www.tiktok.com/search?q=cats');

    // 3. «Сообщения» в меню открывают полный Octo-чат (и закрываются повторным кликом),
    // а кнопка сверху — мини-панель сбоку; URL /messages и /inbox также подсвечивают пункт.
    await page.locator('[data-sidenav="messages"]').click();
    await expect(page.locator('[data-sidenav="messages"]')).toHaveClass(/is-current/);
    await expect
      .poll(() =>
        app.evaluate(
          (_electron, ctxPath) => {
            const req =
              process.mainModule?.require ||
              process.getBuiltinModule('module').createRequire(ctxPath);
            const { ctx } = req(ctxPath);
            return { open: Boolean(ctx.chatOpen), full: Boolean(ctx.chatFull) };
          },
          path.join(__dirname, '..', 'src', 'main', 'app-context'),
        ),
      )
      .toEqual({ open: true, full: true });
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'true');

    await page.locator('[data-sidenav="messages"]').click();
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'false');

    await site.evaluate(() => window.history.pushState({}, '', '/business-suite/messages'));
    await expect(page.locator('[data-sidenav="messages"]')).toHaveClass(/is-current/);
    await site.evaluate(() => window.history.pushState({}, '', '/inbox'));
    await expect(page.locator('[data-sidenav="messages"]')).toHaveClass(/is-current/);

    await page.locator('[data-sidenav="foryou"]').click();
    await expect
      .poll(async () => (await viewBounds(app))?.url)
      .toBe('https://www.tiktok.com/foryou');

    await page.click('#btnChat');
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-sidenav="foryou"]')).toHaveClass(/is-current/);
    await page.click('#btnChat');
    await expect(page.locator('#btnChat')).toHaveAttribute('aria-pressed', 'false');

    // 3.1. Пункт «Настройки TikTok» в боковом меню ведёт на /setting, дубль Octo-настроек скрыт пока видна шапка.
    await expect(page.locator('#btnSideNavOctoSettings')).toBeHidden();
    await page.locator('[data-sidenav="settings"]').click();
    await expect
      .poll(async () => (await viewBounds(app))?.url)
      .toBe('https://www.tiktok.com/setting');
    await expect(page.locator('[data-sidenav="settings"]')).toHaveClass(/is-current/);

    // 4. Косметика скрывает «Трансляция» и «Мини-сериалы» в кастомном меню.
    await page.click('#btnPanel');
    await expect(page.locator('#panel')).toBeVisible();
    await page.locator('[data-cat-head="cosmetics"]').click();
    await page.locator('#panelCosmetics [data-cosmetic="hide-live-nav"]').click();
    await page.locator('#panelCosmetics [data-cosmetic="hide-drama-nav"]').click();
    await page.click('#btnPanelClose');
    await expect(page.locator('[data-sidenav="live"]')).toBeHidden();
    await expect(page.locator('[data-sidenav="short-drama"]')).toBeHidden();

    // 5. Сворачивание до узкого рельса (72 px), сохранение и разворот через иконку поиска.
    await page.locator('#btnSideNavToggle').click();
    await expect(page.locator('#appSideNav')).toHaveClass(/is-collapsed/);
    await expect.poll(async () => (await viewBounds(app))?.bounds?.x).toBe(72);
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    expect(saved.sideNavCollapsed).toBe(true);

    await page.locator('#btnSideNavSearch').click();
    await expect(page.locator('#appSideNav')).not.toHaveClass(/is-collapsed/);
    await expect(page.locator('#sideNavSearch')).toBeFocused();
    await expect.poll(async () => (await viewBounds(app))?.bounds?.x).toBe(240);

    // 6. В режиме «только полоса» кастомное меню скрывается и возвращается при выходе.
    await page.evaluate(() => window.octo.cmd('barOnly'));
    await expect(page.locator('#appSideNav')).toBeHidden();
    await page.evaluate(() => window.octo.cmd('barExit'));
    await expect(page.locator('#appSideNav')).toBeVisible();
    await expect.poll(async () => (await viewBounds(app))?.bounds?.x).toBe(240);

    // 7. Обёртка нативного сайдбара, пустая распорка, левый отступ и grid-колонка
    // не оставляют пустоту слева от видео, а центрированный профиль не ломается.
    await site.evaluate(() => {
      document.body.style.margin = '0';
      document.body.innerHTML = `
        <div id="app">
          <div id="layoutWrap" style="display:flex;width:100vw;height:480px;padding-left:240px;box-sizing:border-box;">
            <div id="navOuterWrap" style="width:240px;flex-shrink:0;height:100%;">
              <aside class="DivSideNavContainer" style="width:240px;height:100%;">
                <a data-e2e="nav-foryou" href="/foryou">For You</a>
                <a data-e2e="nav-explore" href="/explore">Explore</a>
              </aside>
            </div>
            <div id="emptySpacer" style="width:240px;flex-shrink:0;height:100%;"></div>
            <main id="main-content-homepage_hot" style="width:calc(100% - 240px);margin-left:auto;height:100%;">
              <div class="DivFeedContainer" id="feedCol" style="padding:0 16px;height:100%;">
                <div class="DivBasicPlayerWrapper" id="playerBox" style="width:100%;height:100%;"></div>
              </div>
            </main>
          </div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          wrapDisplay: getComputedStyle(document.getElementById('navOuterWrap')).display,
          spacerDisplay: getComputedStyle(document.getElementById('emptySpacer')).display,
          playerLeft: Math.round(document.getElementById('playerBox').getBoundingClientRect().left),
          playerWidth: Math.round(
            document.getElementById('playerBox').getBoundingClientRect().width,
          ),
          winWidth: window.innerWidth,
        })),
      )
      .toEqual({
        wrapDisplay: 'none',
        spacerDisplay: 'none',
        playerLeft: 16,
        playerWidth: (await site.evaluate(() => window.innerWidth)) - 32,
        winWidth: await site.evaluate(() => window.innerWidth),
      });

    // Повторный скан после мутации не возвращает скрытую обёртку и распорку.
    await site.evaluate(() => {
      const pulse = document.createElement('div');
      pulse.textContent = 'tick';
      document.getElementById('feedCol')?.appendChild(pulse);
      window.__octoNativeNavHide?.scan?.();
    });
    await site.waitForTimeout(200);
    expect(
      await site.evaluate(() => ({
        wrapDisplay: getComputedStyle(document.getElementById('navOuterWrap')).display,
        spacerDisplay: getComputedStyle(document.getElementById('emptySpacer')).display,
      })),
    ).toEqual({ wrapDisplay: 'none', spacerDisplay: 'none' });

    // Grid-раскладка с колонкой 240px слева + центрированный блок с margin: 0 auto.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="app">
          <div id="gridShell" style="display:grid;grid-template-columns:240px 1fr;width:100vw;height:420px;">
            <aside class="DivSideNavContainer"></aside>
            <main id="main-content-profile" style="grid-column:2;min-width:0;">
              <div class="DivProfileLayout" id="centeredProfile" style="width:500px;margin:0 auto;height:300px;"></div>
            </main>
          </div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const mainRect = document.getElementById('main-content-profile').getBoundingClientRect();
          const profRect = document.getElementById('centeredProfile').getBoundingClientRect();
          return {
            mainLeft: Math.round(mainRect.left),
            mainWidth: Math.round(mainRect.width),
            winWidth: window.innerWidth,
            centeredDelta: Math.abs(
              Math.round(profRect.left - (window.innerWidth - profRect.right)),
            ),
          };
        }),
      )
      .toEqual({
        mainLeft: 0,
        mainWidth: await site.evaluate(() => window.innerWidth),
        winWidth: await site.evaluate(() => window.innerWidth),
        centeredDelta: 0,
      });

    // 8. Многоколоночная сетка видео в профиле и избранном не схлопывается в один столбец.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="app">
          <div id="gridShell" style="display:grid;grid-template-columns:240px 1fr;width:100vw;min-height:520px;">
            <aside class="DivSideNavContainer"></aside>
            <main id="main-content-others_homepage" style="grid-column:2;min-width:0;">
              <div class="DivShareLayoutV2" style="max-width:860px;margin:0 auto;">
                <div data-e2e="favorites-item-list" id="favGrid"
                     style="display:grid;grid-template-columns:repeat(4, 180px);gap:16px;">
                  <div class="DivItemContainerV2" data-e2e="favorites-item" style="height:220px;">1</div>
                  <div class="DivItemContainerV2" data-e2e="favorites-item" style="height:220px;">2</div>
                  <div class="DivItemContainerV2" data-e2e="favorites-item" style="height:220px;">3</div>
                  <div class="DivItemContainerV2" data-e2e="favorites-item" style="height:220px;">4</div>
                </div>
              </div>
            </main>
          </div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const grid = document.getElementById('favGrid');
          const items = Array.from(grid.children).map((el) => el.getBoundingClientRect());
          return {
            gridAttr: grid.getAttribute('data-octo-native-nav-grid'),
            firstChildAttr: grid.firstElementChild.getAttribute('data-octo-native-nav-grid'),
            colsInFirstRow: items.filter((r) => Math.abs(r.top - items[0].top) <= 2).length,
            distinctLefts: new Set(items.map((r) => Math.round(r.left))).size,
          };
        }),
      )
      .toEqual({
        gridAttr: null,
        firstChildAttr: null,
        colsInFirstRow: 4,
        distinctLefts: 4,
      });

    // Сетка с обфусцированным контейнером без <main> (fallback через DivItemContainerV2).
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="app">
          <div style="width:100vw;min-height:420px;">
            <div id="obfuscatedGrid"
                 style="display:grid;grid-template-columns:repeat(3, 200px);gap:16px;width:632px;margin:0 auto;">
              <div class="DivItemContainerV2" data-e2e="user-post-item" style="height:240px;">1</div>
              <div class="DivItemContainerV2" data-e2e="user-post-item" style="height:240px;">2</div>
              <div class="DivItemContainerV2" data-e2e="user-post-item" style="height:240px;">3</div>
            </div>
          </div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const grid = document.getElementById('obfuscatedGrid');
          const items = Array.from(grid.children).map((el) => el.getBoundingClientRect());
          return {
            gridAttr: grid.getAttribute('data-octo-native-nav-grid'),
            colsInFirstRow: items.filter((r) => Math.abs(r.top - items[0].top) <= 2).length,
          };
        }),
      )
      .toEqual({
        gridAttr: null,
        colsInFirstRow: 3,
      });

    // 9. Сайдбар с обфусцированными классами (без DivSideNavContainer/nav/aside),
    // смонтированный вместе с карточкой ленты, сразу скрывается.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="app">
          <div id="hashedShell" style="display:flex;width:100vw;height:600px;">
            <div id="hashedSide" class="css-abc123" style="width:240px;height:600px;flex-shrink:0;">
              <a data-e2e="nav-foryou" href="/">Рекомендации</a>
              <a data-e2e="nav-explore" href="/explore">Смотреть</a>
              <a data-e2e="nav-profile" href="/@">Профиль</a>
            </div>
            <div data-e2e="recommend-list-item-container" style="flex:1;height:600px;">feed</div>
          </div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const el = document.getElementById('hashedSide');
          return {
            hiddenByAttr:
              el?.getAttribute('data-octo-native-sidenav') === '1' ||
              el?.getAttribute('data-octo-md3-surface') === 'sidenav',
            display: el ? getComputedStyle(el).display : null,
          };
        }),
      )
      .toEqual({ hiddenByAttr: true, display: 'none' });
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
