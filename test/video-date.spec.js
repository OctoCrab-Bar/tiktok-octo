'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const {
  timestampFromSnowflake,
  normalizeUnixSeconds,
  formatFeedDate,
  formatFullDate,
  EXTRACT_TIMESTAMP_FN_SRC,
} = require('../src/main/video-date');

async function waitForWindow(app, predicate) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('окно не появилось');
}

async function launch(userData) {
  const app = await electron.launch({
    args: [path.join(__dirname, '..'), '--no-sandbox'],
    env: {
      ...process.env,
      OCTO_E2E: '1',
      OCTO_USER_DATA: userData,
      OCTO_HOME_URL: 'about:blank',
    },
  });
  await app.firstWindow();
  const page = await waitForWindow(app, (candidate) => candidate.url().startsWith('file://'));
  const site = await waitForWindow(app, (candidate) => candidate.url() === 'about:blank');
  return { app, page, site };
}

test('unit: декодирование Snowflake ID, нормализация и форматирование дат', () => {
  const nowMs = Date.UTC(2026, 11, 3, 12, 0, 0);

  // 7363813742584954880 >> 32 === 1714521493 (2024-04-30T23:58:13Z).
  expect(timestampFromSnowflake('7363813742584954880', nowMs)).toBe(1714521493);
  expect(timestampFromSnowflake(7363813742584954880n, nowMs)).toBe(1714521493);
  expect(timestampFromSnowflake('12345', nowMs)).toBe(0);
  expect(timestampFromSnowflake('not-a-number', nowMs)).toBe(0);
  expect(timestampFromSnowflake('9999999999999999999', nowMs)).toBe(0);

  expect(normalizeUnixSeconds(1714521600, nowMs)).toBe(1714521600);
  expect(normalizeUnixSeconds('1714521600', nowMs)).toBe(1714521600);
  expect(normalizeUnixSeconds(1714521600000, nowMs)).toBe(1714521600);
  expect(normalizeUnixSeconds(1000, nowMs)).toBe(0);
  expect(normalizeUnixSeconds(null, nowMs)).toBe(0);
  expect(normalizeUnixSeconds(false, nowMs)).toBe(0);

  const nowSec = Math.floor(nowMs / 1000);
  expect(formatFeedDate(nowSec - 3 * 3600, 'ru', nowMs)).toMatch(/3/);
  expect(formatFeedDate(nowSec - 3 * 3600, 'en', nowMs)).toMatch(/3.*ago/i);
  expect(formatFeedDate(nowSec - 5 * 86400, 'de', nowMs)).toMatch(/5/);
  expect(formatFeedDate(nowSec - 3 * 3600, 'ar', nowMs)).toBeTruthy();

  const sameYearSec = Math.floor(Date.UTC(2026, 4, 12, 10, 0, 0) / 1000);
  expect(formatFeedDate(sameYearSec, 'en', nowMs)).toMatch(/May/i);

  const olderYearSec = 1714521600;
  expect(formatFeedDate(olderYearSec, 'ru', nowMs)).toMatch(/2024/);
  expect(formatFullDate(olderYearSec, 'ru')).toMatch(/2024/);
  expect(formatFullDate(0, 'ru')).toBe('');
});

test('лента и панель «Плеер»: дата публикации рядом с ником, переключение языка и тумблер', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-video-date-'));
  let app;

  try {
    const launched = await launch(userData);
    app = launched.app;
    const { page, site } = launched;

    await site.evaluate(() => {
      document.body.innerHTML = `
        <article id="card1" data-e2e="recommend-list-item-container">
          <div id="xgwrapper-0-7363813742584954880">
            <video id="v1"></video>
          </div>
          <div style="display:flex; flex-direction:column;">
            <a href="/@creator_one">
              <span data-e2e="video-author-uniqueid">creator_one</span>
            </a>
          </div>
        </article>

        <article id="card2" data-e2e="recommend-list-item-container">
          <div id="card2Header" style="display:flex; flex-direction:row; justify-content:space-between;">
            <a id="card2Author" href="/@creator_two">creator_two</a>
            <button id="card2Follow" type="button">Follow</button>
          </div>
          <a href="/@creator_two/video/7363813742584954880">Watch</a>
        </article>

        <article id="card3" data-e2e="browse-video">
          <a href="/@creator_three" data-e2e="browse-username">creator_three</a>
          <span data-e2e="browse-video-date">2024-5-1</span>
        </article>

        <article id="card4" data-e2e="live-card">
          <a href="/@live_user" data-e2e="video-author-uniqueid">live_user</a>
        </article>

        <div data-e2e="comment-list">
          <a id="commentAuthor" href="/@commenter">commenter</a>
        </div>
      `;

      const v1 = document.getElementById('v1');
      v1.getBoundingClientRect = () => ({
        width: 320,
        height: 480,
        top: 0,
        left: 0,
        right: 320,
        bottom: 480,
      });
      Object.defineProperty(v1, 'videoWidth', { configurable: true, value: 720 });
      Object.defineProperty(v1, 'videoHeight', { configurable: true, value: 1280 });
      Object.defineProperty(v1, 'paused', { configurable: true, value: false });
      Object.defineProperty(v1, 'readyState', { configurable: true, value: 2 });

      window.__octoVideoDate?.scan();
    });

    // Карточка 1: дата появилась рядом с ником и содержит подсказку с полным временем.
    const card1Date = site.locator('#card1 .octo-video-date');
    await expect(card1Date).toHaveCount(1);
    await expect(card1Date).toHaveAttribute('data-octo-video-ts', '1714521493');
    await expect(card1Date).toContainText('2024');
    const titleAttr = await card1Date.getAttribute('title');
    expect(titleAttr).toMatch(/2024/);

    // Панель «Плеер»: строка «Дата публикации» показывает полную дату вместо «—».
    await page.locator('#btnPanel').click();
    await expect(page.locator('#videoDateValue')).toContainText('2024', { timeout: 8000 });
    await expect(page.locator('#videoDateValue')).not.toHaveText('—');

    // Карточка 2: при justify-content: space-between дата вставляется внутрь автора, а не между ними.
    const card2Date = site.locator('#card2Author .octo-video-date');
    await expect(card2Date).toHaveCount(1);
    expect(await site.locator('#card2Header > .octo-video-date').count()).toBe(0);

    // Клик по дате внутри <a> не уводит со страницы.
    const urlBefore = site.url();
    await card2Date.click();
    expect(site.url()).toBe(urlBefore);

    // Карточка 3 (уже с нативной датой), карточка 4 (эфир) и комментарии без дублей.
    await expect(site.locator('#card3 .octo-video-date')).toHaveCount(0);
    await expect(site.locator('#card4 .octo-video-date')).toHaveCount(0);
    await expect(site.locator('#commentAuthor .octo-video-date')).toHaveCount(0);

    // Переиспользование DOM-карточки в SPA обновляет timestamp.
    await site.evaluate(() => {
      const wrap = document.getElementById('xgwrapper-0-7363813742584954880');
      // 7500000000000000000 >> 32 === 1746229827 (2025-05-02T23:50:27Z).
      wrap.id = 'xgwrapper-0-7500000000000000000';
      window.__octoVideoDate?.scan();
    });
    await expect(card1Date).toHaveAttribute('data-octo-video-ts', '1746229827');
    await expect(card1Date).toContainText('2025');

    // Смена языка оболочки переформатирует даты.
    await page.evaluate(() => window.octo.cmd('language', 'en'));
    await expect(card1Date).toHaveAttribute('data-octo-video-locale', 'en');
    await page.evaluate(() => window.octo.cmd('language', 'ru'));
    await expect(card1Date).toHaveAttribute('data-octo-video-locale', 'ru');

    // Тумблер в «Косметике» убирает и возвращает даты в ленте.
    await page.evaluate(() => window.octo.cmd('cosmetic', 'feed-publish-date'));
    await expect(site.locator('.octo-video-date')).toHaveCount(0);
    await page.evaluate(() => window.octo.cmd('cosmetic', 'feed-publish-date'));
    await expect(site.locator('#card1 .octo-video-date')).toHaveCount(1);
    await expect(site.locator('#card2 .octo-video-date')).toHaveCount(1);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('Cinema-плеер без <article> и ссылок /video/: дата из глубокого React Fiber и обновление по play', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-cinema-date-'));
  let app;

  try {
    const launched = await launch(userData);
    app = launched.app;
    const { page, site } = launched;

    await site.evaluate(() => {
      document.body.innerHTML = `
        <main id="cinemaMain">
          <div id="cinemaStage" style="position:relative; width:800px; height:600px;">
            <video id="cinemaVideo"></video>
            <div id="cinemaBottomBar" style="display:flex; flex-direction:row; align-items:center; gap:8px;">
              <img alt="avatar" width="32" height="32" />
              <div id="cinemaAuthor" data-e2e="cinema-creator-identity">КУЗБАСС</div>
              <button type="button" data-e2e="feed-follow">Подписаться</button>
            </div>
          </div>
        </main>
      `;

      const video = document.getElementById('cinemaVideo');
      video.getBoundingClientRect = () => ({
        width: 360,
        height: 540,
        top: 0,
        left: 200,
        right: 560,
        bottom: 540,
      });
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: 720 });
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1280 });
      Object.defineProperty(video, 'paused', { configurable: true, value: false });
      Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });

      const authorEl = document.getElementById('cinemaAuthor');
      authorEl.getBoundingClientRect = () => ({
        width: 80,
        height: 20,
        top: 560,
        left: 60,
        right: 140,
        bottom: 580,
      });

      const contextValue = {
        currentItem: {
          createTime: 1746229827,
          author: { id: '6500000000000000000', uniqueId: 'kuzbass' },
        },
      };
      window.__cinemaCtx = contextValue;

      // Глубокая цепочка из 22 fiber-фреймов: на ближнем фрейме — приманка author.id,
      // чтобы убедиться, что ID автора не декодируется вместо даты ролика.
      const rootFiber = {
        memoizedProps: { value: contextValue },
        pendingProps: null,
        return: null,
      };
      let cur = rootFiber;
      for (let i = 0; i < 20; i += 1) {
        cur = { memoizedProps: {}, pendingProps: null, return: cur };
      }
      const leafFiber = {
        memoizedProps: {
          author: { id: '6500000000000000000', uniqueId: 'kuzbass' },
        },
        pendingProps: null,
        return: cur,
      };
      video.__reactFiber$test = leafFiber;
      authorEl.__reactFiber$test = leafFiber;

      window.__octoVideoDate?.scan();
    });

    const cinemaDate = site.locator('#cinemaMain .octo-video-date');
    await expect(cinemaDate).toHaveCount(1);
    await expect(cinemaDate).toHaveAttribute('data-octo-video-ts', '1746229827');
    await expect(cinemaDate).toContainText('2025');

    // Панель «Плеер» также видит дату из глубокого fiber-дерева Cinema-сцены.
    await page.locator('#btnPanel').click();
    await expect(page.locator('#videoDateValue')).toContainText('2025', { timeout: 8000 });
    await expect(page.locator('#videoDateValue')).not.toHaveText('—');

    // Смена ролика на том же <video> + событие play обновляет дату.
    await site.evaluate(() => {
      window.__cinemaCtx.currentItem = {
        createTime: 1714521493,
        author: { id: '6500000000000000000', uniqueId: 'kuzbass' },
      };
      document
        .getElementById('cinemaVideo')
        .dispatchEvent(new window.Event('play', { bubbles: true }));
    });
    await expect(cinemaDate).toHaveAttribute('data-octo-video-ts', '1714521493', { timeout: 8000 });
    await expect(cinemaDate).toContainText('2024');
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('Cinema с обёрткой video-stage, автором без data-e2e у кнопки «Подписаться», itemList[activeIndex] и throwing Proxy', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-cinema-proxy-'));
  let app;

  try {
    const launched = await launch(userData);
    app = launched.app;
    const { page, site } = launched;

    await site.evaluate(() => {
      document.body.innerHTML = `
        <main id="cinemaMain2">
          <div id="outerStage" style="position:relative; width:800px; height:600px;">
            <div class="DivBasicPlayerWrapper" data-octo-md3-surface="video-stage" style="width:400px; height:500px;">
              <video id="stageVideo"></video>
            </div>
            <div id="overlayBottom" style="display:flex; flex-direction:row; align-items:center; gap:8px;">
              <img alt="avatar" width="32" height="32" />
              <div id="emojiAuthor">👽</div>
              <button id="followBtn" type="button">Подписаться</button>
            </div>
          </div>
        </main>
      `;

      const video = document.getElementById('stageVideo');
      video.getBoundingClientRect = () => ({
        width: 360,
        height: 500,
        top: 0,
        left: 200,
        right: 560,
        bottom: 500,
      });
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: 720 });
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1280 });
      Object.defineProperty(video, 'paused', { configurable: true, value: false });
      Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });

      const throwingProxy = new Proxy(
        {},
        {
          get() {
            throw new Error('blocked cross-origin getter');
          },
        },
      );

      const listFiber = {
        memoizedProps: {
          value: {
            activeIndex: 1,
            itemList: [
              { createTime: 1700000000 },
              { createTime: 1746229827, author: { id: '6500000000000000000' } },
            ],
          },
        },
        pendingProps: null,
        return: null,
      };
      const midFiber = {
        memoizedProps: { item: throwingProxy },
        pendingProps: null,
        return: listFiber,
      };
      video.__reactFiber$stage = midFiber;

      window.__octoVideoDate?.scan();
    });

    const dateBadge = site.locator('#overlayBottom .octo-video-date');
    await expect(dateBadge).toHaveCount(1);
    await expect(dateBadge).toHaveAttribute('data-octo-video-ts', '1746229827');
    await expect(dateBadge).toContainText('2025');

    await page.locator('#btnPanel').click();
    await expect(page.locator('#videoDateValue')).toContainText('2025', { timeout: 8000 });
    await expect(page.locator('#videoDateValue')).not.toHaveText('—');
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('unit: EXTRACT_TIMESTAMP_FN_SRC укладывается в бюджет и выдерживает циклический React Fiber + Proxy', () => {
  const extract = new Function(`return (${EXTRACT_TIMESTAMP_FN_SRC})`)();
  const throwingProxy = new Proxy(
    {},
    {
      get() {
        throw new Error('blocked');
      },
    },
  );
  const cyclic = { foo: { bar: {} } };
  cyclic.foo.bar.self = cyclic;

  let fiber = null;
  for (let i = 0; i < 50; i += 1) {
    let hook = null;
    for (let h = 0; h < 10; h += 1) {
      hook = { memoizedState: h % 2 === 0 ? [cyclic, []] : { value: throwingProxy }, next: hook };
    }
    fiber = {
      memoizedProps: { data: cyclic, bad: throwingProxy },
      pendingProps: { extra: cyclic },
      memoizedState: hook,
      dependencies: { firstContext: { context: { _currentValue: cyclic }, next: null } },
      return: fiber,
    };
  }

  const fakeNode = {
    nodeType: 1,
    id: '',
    tagName: 'DIV',
    attributes: [],
    parentElement: null,
    __reactFiber$bench: fiber,
    querySelector: () => null,
    querySelectorAll: () => [],
  };

  const t0 = Date.now();
  const result = extract(fakeNode, false, fakeNode);
  const elapsed = Date.now() - t0;
  expect(result).toBe(0);
  expect(elapsed).toBeLessThan(50);
});

test('Cinema: anchoring-description-layer, составной cinema-creator-identity, XGPlayer без fiber и React 18 useContext на ActionBar', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-cinema-ctx-'));
  let app;

  try {
    const launched = await launch(userData);
    app = launched.app;
    const { page, site } = launched;

    await site.evaluate(() => {
      document.body.innerHTML = `
        <main id="realCinemaMain">
          <div id="realCinemaStage" style="position:relative; width:900px; height:640px;">
            <div class="DivBasicPlayerWrapper" data-octo-md3-surface="video-stage" style="width:420px; height:580px;">
              <div class="xgplayer">
                <video id="xgv"></video>
              </div>
            </div>
            <div data-e2e="anchoring-description-layer">
              <div id="creatorRow" data-e2e="cinema-creator-identity" style="display:flex; flex-direction:row; align-items:center; color: rgb(22, 24, 35);">
                <a href="/@hebrew"><img alt="avatar" width="32" height="32" /></a>
                <a id="hebrewName" href="/@hebrew" style="color: rgb(255, 255, 255);">טיגריס יפה וקריר</a>
                <button id="realFollowBtn" type="button">Подписаться</button>
              </div>
              <div data-e2e="video-desc">
                описание <a id="captionMention" href="/@mentioned">@mentioned</a>
              </div>
            </div>
            <div class="ActionBar">
              <span id="likeBtn" data-e2e="like-icon">96.2K</span>
            </div>
          </div>
        </main>
      `;

      const video = document.getElementById('xgv');
      video.getBoundingClientRect = () => ({
        width: 400,
        height: 560,
        top: 0,
        left: 200,
        right: 600,
        bottom: 560,
      });
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: 720 });
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1280 });
      Object.defineProperty(video, 'paused', { configurable: true, value: false });
      Object.defineProperty(video, 'readyState', { configurable: true, value: 2 });

      // React 18 useContext хранит контекст в fiber.dependencies.firstContext, а не на <video>.
      const likeBtn = document.getElementById('likeBtn');
      likeBtn.__reactFiber$ctx = {
        memoizedProps: {},
        pendingProps: null,
        dependencies: {
          firstContext: {
            context: {
              _currentValue: {
                item: { id: '7500000000000000000', video: {} },
              },
            },
            next: null,
          },
        },
        return: null,
      };

      window.__octoVideoDate?.scan();
    });

    const dateBadge = site.locator('#creatorRow .octo-video-date');
    await expect(dateBadge).toHaveCount(1);
    await expect(dateBadge).toHaveAttribute('data-octo-video-ts', '1746229827');
    await expect(dateBadge).toContainText('2025');

    // Дата стоит сразу после имени автора (до кнопки «Подписаться»), а не у @упоминания в описании.
    const placement = await site.evaluate(() => {
      const row = document.getElementById('creatorRow');
      const name = document.getElementById('hebrewName');
      const follow = document.getElementById('realFollowBtn');
      const badge = row.querySelector('.octo-video-date');
      const st = badge ? getComputedStyle(badge) : null;
      const children = [...row.children];
      return {
        nameIdx: children.indexOf(name),
        badgeIdx: children.indexOf(badge),
        followIdx: children.indexOf(follow),
        captionBadges: document
          .getElementById('captionMention')
          .parentElement.querySelectorAll('.octo-video-date').length,
        color: st ? st.color : '',
        unicodeBidi: st ? st.unicodeBidi : '',
      };
    });
    expect(placement.badgeIdx).toBe(placement.nameIdx + 1);
    expect(placement.badgeIdx).toBeLessThan(placement.followIdx);
    expect(placement.captionBadges).toBe(0);
    expect(placement.color).toBe('rgb(255, 255, 255)');
    expect(placement.unicodeBidi).toBe('isolate');

    await page.locator('#btnPanel').click();
    await expect(page.locator('#videoDateValue')).toContainText('2025', { timeout: 8000 });
    await expect(page.locator('#videoDateValue')).not.toHaveText('—');
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
