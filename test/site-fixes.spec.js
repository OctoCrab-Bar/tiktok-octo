'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Регрессии по жалобам пользователей 2.2.6:
 * 1. /messages — нативный рельс TikTok в одной обёртке со списком переписок
 *    (обёртка получает chat-layout="sidebar") дублировал меню приложения.
 * 2. Меню скорости TikTok: выбор перезаписывался «липкой» скоростью, а пункты
 *    под курсором навсегда получали зелёную MD3-подсветку.
 */

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

async function launchWith(html, pathname, state) {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}${pathname}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-site-fixes-'));
  if (state) fs.writeFileSync(path.join(userData, 'octo-state.json'), JSON.stringify(state));
  const app = await electron.launch({
    args: [path.join(__dirname, '..'), '--no-sandbox'],
    env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
  });
  await app.firstWindow();
  const site = await waitForWindow(app, (c) => c.url().startsWith(url), 'страница сайта');
  const close = async () => {
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  };
  return { app, site, close };
}

const MESSAGES_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>TikTok</title>
<style>body{margin:0;background:#fff;color:#161823}</style></head><body>
<div id="app"><div style="display:flex;height:600px;">
  <div id="colWrap" style="display:flex;height:100%;">
    <div id="nativeRail" style="width:72px;height:100%;display:flex;flex-direction:column;">
      <a data-e2e="nav-foryou" href="/foryou">FY</a>
      <a data-e2e="nav-explore" href="/explore">EX</a>
      <a data-e2e="nav-following" href="/following">FO</a>
      <a data-e2e="nav-friends" href="/friends">FR</a>
      <a data-e2e="nav-messages" href="/messages">MS</a>
    </div>
    <div class="DivConversationListContainer" id="convList" style="width:300px;height:100%;">
      <div data-e2e="chat-list-item" style="height:56px;">Ame</div>
      <div data-e2e="chat-list-item" style="height:56px;">Dani</div>
    </div>
  </div>
  <div class="DivChatMainContent" id="chatPane" style="flex:1;height:100%;">Chat</div>
</div></div></body></html>`;

test('/messages: рельс меню TikTok в одной обёртке со списком переписок скрыт', async () => {
  test.setTimeout(60_000);
  const { site, close } = await launchWith(MESSAGES_PAGE, '/messages');
  try {
    await expect
      .poll(() =>
        site.evaluate(() => ({
          wrapLayout: document.getElementById('colWrap').getAttribute('data-octo-md3-chat-layout'),
          rail: getComputedStyle(document.getElementById('nativeRail')).display,
          list: getComputedStyle(document.getElementById('convList')).display,
          pane: getComputedStyle(document.getElementById('chatPane')).display,
        })),
      )
      .toEqual({ wrapLayout: 'sidebar', rail: 'none', list: 'block', pane: 'block' });

    // Повторные сканы (DOM чата меняется постоянно) не возвращают рельс.
    for (let i = 0; i < 4; i += 1) {
      await site.evaluate(() => {
        document.getElementById('chatPane').appendChild(document.createElement('i'));
      });
      await site.waitForTimeout(300);
    }
    expect(
      await site.evaluate(() => getComputedStyle(document.getElementById('nativeRail')).display),
    ).toBe('none');
  } finally {
    await close();
  }
});

const SPEED_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>TikTok</title>
<style>
body{margin:0;background:#000;color:#fff}
.xItem{width:56px;height:28px;line-height:28px;text-align:center;color:#fff;background:transparent}
.xItem:hover,.xItem.on{background:rgb(254,44,85)}
</style></head><body>
<div class="DivItemContainerV2" style="position:relative;width:820px;height:560px;">
 <div class="DivBasicPlayerWrapper" style="position:relative;width:400px;height:500px;margin:0 auto;">
  <video id="v" style="width:100%;height:100%"></video>
  <div class="DivVideoControlBottom" style="position:absolute;left:0;right:0;bottom:0;height:48px;display:flex;align-items:center;gap:8px;padding:0 12px;">
    <span id="time">00:01 / 00:10</span>
    <div style="position:relative;">
      <div id="speedLabel">2.0x</div>
      <div id="popup" style="position:absolute;bottom:32px;left:0;">
        <div class="xItem" id="s075">0.75x</div>
        <div class="xItem" id="s100">1.0x</div>
        <div class="xItem" id="s125">1.25x</div>
        <div class="xItem" id="s150">1.5x</div>
        <div class="xItem on" id="s200">2.0x</div>
      </div>
    </div>
  </div>
 </div>
</div>
<script>
document.getElementById('popup').addEventListener('click', (e) => {
  const item = e.target.closest('.xItem'); if (!item) return;
  document.querySelectorAll('.xItem').forEach((n) => n.classList.toggle('on', n === item));
  document.getElementById('speedLabel').textContent = item.textContent;
  document.getElementById('v').playbackRate = parseFloat(item.textContent);
});
</script></body></html>`;

test('меню скорости TikTok: выбор не перезаписывается и подсвечен один пункт', async () => {
  test.setTimeout(60_000);
  const { site, close } = await launchWith(SPEED_PAGE, '/foryou', {
    player: { speed: 2, stickySpeed: true },
  });
  const highlighted = () =>
    site.evaluate(() =>
      Array.from(document.querySelectorAll('.xItem'))
        .filter((n) => n.hasAttribute('data-octo-md3-accent'))
        .map((n) => n.id),
    );
  try {
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-octo-md3')))
      .toBe('dark');
    await expect.poll(() => site.evaluate(() => document.getElementById('v').playbackRate)).toBe(2);

    // Наведение на пункты не оставляет «залипшую» акцентную пометку.
    for (const id of ['s150', 's125', 's100']) {
      await site.hover('#' + id);
      await site.waitForTimeout(500);
    }
    await site.hover('#time');
    await site.waitForTimeout(800);
    expect(await highlighted()).toEqual([]);

    // Выбор 1.25x в меню сайта остаётся, а не возвращается к сохранённым 2.0x.
    await site.click('#s125');
    await site.waitForTimeout(1200);
    expect(await site.evaluate(() => document.getElementById('v').playbackRate)).toBe(1.25);

    // Обновление настроек плеера из приложения без смены скорости выбор не сбрасывает.
    await site.evaluate(() => window.__octoPlayer.update({ speed: 2, volume: 0.5 }));
    expect(await site.evaluate(() => document.getElementById('v').playbackRate)).toBe(1.25);

    // Новая скорость из приложения снова применяется.
    await site.evaluate(() => window.__octoPlayer.update({ speed: 1.5 }));
    expect(await site.evaluate(() => document.getElementById('v').playbackRate)).toBe(1.5);

    // Сброс скорости самим сайтом (без клика по меню) по-прежнему откатывается.
    await site.evaluate(() => {
      document.getElementById('v').playbackRate = 1;
    });
    await expect
      .poll(() => site.evaluate(() => document.getElementById('v').playbackRate))
      .toBe(1.5);
  } finally {
    await close();
  }
});
