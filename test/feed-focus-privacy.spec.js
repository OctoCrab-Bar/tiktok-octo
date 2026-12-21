'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

test('режим «Без цифр»: скрывает счётчики лайков, просмотров и подписчиков, не трогая кнопки и текст', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Anti-vanity Test</title></head><body>
      <main>
        <h2 id="videoTitle">Утренний кофе</h2>
        <button type="button" id="likeBtn">
          <span id="likeIcon">♥</span>
          <strong id="likeCount" data-e2e="like-count">12.4K</strong>
        </button>
        <button type="button"><strong id="commentCount" data-e2e="comment-count">340</strong></button>
        <button type="button"><strong id="shareCount" data-e2e="share-count">89</strong></button>
        <button type="button"><strong id="bookmarkCount" data-e2e="undefined-count">45</strong></button>
        <strong id="viewsCount" data-e2e="video-views">1.2M</strong>
        <div class="DivNumber" id="followersWrap">
          <strong data-e2e="followers-count">250K</strong>
          <span>Подписчики</span>
        </div>
        <div class="DivNumber" id="followingWrap">
          <strong data-e2e="following-count">18</strong>
          <span>Подписки</span>
        </div>
        <div class="DivNumber" id="likesTotalWrap">
          <strong data-e2e="likes-count">4.8M</strong>
          <span>Лайки</span>
        </div>
      </main>
    </body></html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-anti-vanity-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
    });

    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith('file://'),
      'полоса заголовка',
    );
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith(url),
      'тестовая страница',
    );

    const readVisibility = () =>
      site.evaluate(() => {
        const displayOf = (selector) => {
          const node = document.querySelector(selector);
          return node ? getComputedStyle(node).display : null;
        };
        return {
          likeCount: displayOf('#likeCount'),
          commentCount: displayOf('#commentCount'),
          shareCount: displayOf('#shareCount'),
          bookmarkCount: displayOf('#bookmarkCount'),
          viewsCount: displayOf('#viewsCount'),
          followersWrap: displayOf('#followersWrap'),
          followingWrap: displayOf('#followingWrap'),
          likesTotalWrap: displayOf('#likesTotalWrap'),
          likeIcon: displayOf('#likeIcon'),
          videoTitle: displayOf('#videoTitle'),
        };
      });

    await expect.poll(readVisibility).toMatchObject({
      likeCount: 'inline',
      viewsCount: 'inline',
      followersWrap: 'block',
      likeIcon: 'inline',
      videoTitle: 'block',
    });

    // Проверяем команду в палитре Ctrl+K.
    await page.evaluate(() => window.octo.cmd('palette'));
    await expect(page.locator('#paletteInput')).toBeVisible();
    await page.locator('#paletteInput').fill('Без цифр');
    await expect(page.locator('#paletteList')).toContainText('Режим «Без цифр»');
    await page.evaluate(() => window.octo.cmd('palette'));
    await expect(page.locator('#palette')).toBeHidden();

    // Включаем через «Настройки → Оформление».
    await page.locator('#btnPanel').click();
    await page.locator('[data-cat-head="cosmetics"]').click();
    const toggle = page.locator('#panelCosmetics [data-cosmetic="hide-metrics"]');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');

    await expect
      .poll(() =>
        Boolean(readJson(path.join(userData, 'octo-state.json')).cosmetics?.['hide-metrics']),
      )
      .toBe(true);

    await expect.poll(readVisibility).toEqual({
      likeCount: 'none',
      commentCount: 'none',
      shareCount: 'none',
      bookmarkCount: 'none',
      viewsCount: 'none',
      followersWrap: 'none',
      followingWrap: 'none',
      likesTotalWrap: 'none',
      likeIcon: 'inline',
      videoTitle: 'block',
    });

    // Выключаем — цифры возвращаются.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => readVisibility().then((s) => s.likeCount)).not.toBe('none');
    await expect.poll(() => readVisibility().then((s) => s.followersWrap)).not.toBe('none');
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('фильтры типов контента: скрытие LIVE, фото-каруселей и роликов короче/длиннее порога', async () => {
  test.setTimeout(60_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-content-filters-'));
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
      'страница ленты',
    );

    await site.evaluate(() => {
      window.__filterClicks = 0;
      const next = document.createElement('button');
      next.setAttribute('data-e2e', 'feed-navigation-next');
      next.style.cssText = 'position: fixed; right: 10px; bottom: 10px; width: 40px; height: 40px;';
      next.addEventListener('click', () => {
        window.__filterClicks += 1;
      });
      document.body.append(next);
    });

    // Настраиваем через UI раздела «Фильтры». Отдельный тумблер LIVE должен
    // сам включать общий фильтр, даже если его не трогали.
    await page.evaluate(() => window.octo.cmd('panel'));
    await expect(page.locator('#panel')).toBeVisible();
    await page.locator('[data-cat-head="filters"]').click();
    await expect(page.locator('#rowFilters')).toHaveAttribute('aria-checked', 'false');
    await page.locator('#rowFilterHideLive').click();
    await expect(page.locator('#rowFilters')).toHaveAttribute('aria-checked', 'true');
    await page.locator('#rowFilterHidePhoto').click();
    await page.locator('#filterMinDuration').selectOption('15');
    await page.locator('#filterMaxDuration').selectOption('60');

    await expect(page.locator('#rowFilters')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#rowFilterHideLive')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#rowFilterHidePhoto')).toHaveAttribute('aria-checked', 'true');

    await expect
      .poll(() => readJson(path.join(userData, 'octo-state.json')).filters)
      .toMatchObject({
        enabled: true,
        hideLive: true,
        hidePhoto: true,
        minDuration: 15,
        maxDuration: 60,
      });

    // 1. LIVE-трансляция в актуальном контейнере ленты (DivItemContainerV2)
    // должна перелистываться после прокрутки, даже если метка не data-e2e.
    await expect.poll(() => site.evaluate(() => Boolean(window.__octoFilters))).toBe(true);
    await site.evaluate(() => {
      const card = document.createElement('div');
      card.className = 'DivItemContainerV2';
      card.style.cssText = 'position: relative; width: 420px; height: 320px;';
      const videoWrap = document.createElement('div');
      videoWrap.style.cssText = 'width: 320px; height: 280px;';
      const video = document.createElement('video');
      video.style.cssText = 'width: 320px; height: 280px;';
      videoWrap.append(video);
      const badge = document.createElement('span');
      badge.className = 'DivBadge';
      badge.textContent = 'LIVE';
      card.append(videoWrap, badge);
      document.body.append(card);
      window.dispatchEvent(new window.WheelEvent('wheel', { deltaY: 120, bubbles: true }));
    });
    await expect.poll(() => site.evaluate(() => window.__filterClicks), { timeout: 6000 }).toBe(1);

    // 2. Фото-карусель без <video> должна перелистываться.
    await site.evaluate(() => {
      document
        .querySelectorAll('[data-e2e="recommend-list-item-container"], .DivItemContainerV2')
        .forEach((n) => n.remove());
      const card = document.createElement('div');
      card.setAttribute('data-e2e', 'recommend-list-item-container');
      card.style.cssText = 'position: relative; width: 480px; height: 360px;';
      const photo = document.createElement('div');
      photo.setAttribute('data-e2e', 'photo-mode');
      photo.style.cssText = 'width: 440px; height: 320px;';
      const link = document.createElement('a');
      link.href = 'https://www.tiktok.com/@demo/photo/112233';
      link.textContent = 'Фото';
      card.append(photo, link);
      document.body.append(card);
      window.__octoFilters.tick();
    });
    await expect.poll(() => site.evaluate(() => window.__filterClicks), { timeout: 6000 }).toBe(2);

    // 3. Ролик короче 15 с (7 с) должен перелистываться.
    await site.evaluate(() => {
      document
        .querySelectorAll('[data-e2e="recommend-list-item-container"], .DivItemContainerV2')
        .forEach((n) => n.remove());
      const card = document.createElement('div');
      card.setAttribute('data-e2e', 'recommend-list-item-container');
      card.style.cssText = 'position: relative; width: 420px; height: 320px;';
      const video = document.createElement('video');
      video.style.cssText = 'width: 320px; height: 280px;';
      Object.defineProperty(video, 'duration', { value: 7, configurable: true });
      card.append(video);
      document.body.append(card);
      window.__octoFilters.tick();
    });
    await expect.poll(() => site.evaluate(() => window.__filterClicks), { timeout: 6000 }).toBe(3);

    // 4. Ролик длиннее 60 с (120 с) должен перелистываться.
    await site.evaluate(() => {
      document
        .querySelectorAll('[data-e2e="recommend-list-item-container"], .DivItemContainerV2')
        .forEach((n) => n.remove());
      const card = document.createElement('div');
      card.setAttribute('data-e2e', 'recommend-list-item-container');
      card.style.cssText = 'position: relative; width: 420px; height: 320px;';
      const video = document.createElement('video');
      video.style.cssText = 'width: 320px; height: 280px;';
      Object.defineProperty(video, 'duration', { value: 120, configurable: true });
      card.append(video);
      document.body.append(card);
      window.__octoFilters.tick();
    });
    await expect.poll(() => site.evaluate(() => window.__filterClicks), { timeout: 6000 }).toBe(4);

    // 5. Обычный ролик 30 с (внутри диапазона 15–60 с) остаётся в ленте.
    await site.evaluate(() => {
      document
        .querySelectorAll('[data-e2e="recommend-list-item-container"], .DivItemContainerV2')
        .forEach((n) => n.remove());
      const card = document.createElement('div');
      card.setAttribute('data-e2e', 'recommend-list-item-container');
      card.style.cssText = 'position: relative; width: 420px; height: 320px;';
      const video = document.createElement('video');
      video.style.cssText = 'width: 320px; height: 280px;';
      Object.defineProperty(video, 'duration', { value: 30, configurable: true });
      card.append(video);
      document.body.append(card);
      window.__octoFilters.tick();
    });
    await new Promise((resolve) => setTimeout(resolve, 2200));
    expect(await site.evaluate(() => window.__filterClicks)).toBe(4);

    // 6. Обновление текстового списка сохраняет включённые фильтры типов и длительности.
    await page.evaluate(() => window.octo.cmd('filtersSet', { keywords: 'спойлер' }));
    await expect
      .poll(() => readJson(path.join(userData, 'octo-state.json')).filters)
      .toMatchObject({
        enabled: true,
        keywords: ['спойлер'],
        hideLive: true,
        hidePhoto: true,
        minDuration: 15,
        maxDuration: 60,
      });

    await site.evaluate(() => {
      const caption = document.createElement('span');
      caption.textContent = 'Спойлер в описании';
      document.querySelector('[data-e2e="recommend-list-item-container"]')?.append(caption);
      window.__octoFilters.tick();
    });
    await expect.poll(() => site.evaluate(() => window.__filterClicks), { timeout: 6000 }).toBe(5);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
