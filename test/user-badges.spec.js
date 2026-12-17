'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Бейджи сообщества у ников:
 * проверяем встроенный бейдж создателя (`churros_dev`), удалённую загрузку
 * `badges.json` по локальному HTTP-серверу, отсутствие дубликатов, открытие
 * MD3-модалки с описанием по клику (без перехода по ссылке) и снятие при
 * выключении правила в косметике.
 */

const BUNDLED_BADGES = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'badges.json'), 'utf8'),
);
const bundledCreator = BUNDLED_BADGES.users?.churros_dev;
const EXPECTED_CREATOR_COUNT = Array.isArray(bundledCreator)
  ? bundledCreator.length
  : bundledCreator
    ? 1
    : 0;

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const MOCK_BADGES = {
  version: 3,
  roles: {
    supporter: {
      icon: '09_heart_pulse',
      title: 'Поддержал проект',
      description: 'Поддержал TikTok Octo материально — спасибо ему!',
      accent: 'tertiary',
    },
  },
  users: {
    supporter_test: [
      {
        role: 'supporter',
        description: 'Поддержал развитие клиента на старте. Огромное спасибо!',
        since: 'с 2025',
      },
      {
        image: 'assets/badges/custom_test.png',
        title: 'Свой значок',
        description: 'Кастомная картинка',
      },
    ],
    broken_img_user: {
      image: 'assets/badges/broken_test.png',
      icon: '11_star_shine',
      title: 'Резервная иконка',
      description: 'Должен показать SVG при битой картинке',
    },
  },
};

const SITE_PAGE = `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <title>TikTok Badges Test</title>
    <style>
      .profile-head-wrap,
      [data-e2e='user-subtitle'] {
        display: inline-flex;
        align-items: center;
        overflow: hidden;
        height: 22px;
      }
    </style>
  </head>
  <body>
    <nav>
      <a href="/@churros_dev" data-e2e="nav-profile">Профиль</a>
    </nav>
    <header>
      <h1 data-e2e="user-title">Churros</h1>
      <div class="profile-head-wrap">
        <h2 data-e2e="user-subtitle">churros_dev</h2>
      </div>
    </header>
    <section id="comments">
      <div data-e2e="comment-username-1">
        <a href="/@supporter_test" id="supporterLink"><span>supporter_test</span></a>
      </div>
      <div data-e2e="comment-username-2">
        <a href="/@ordinary_user" id="ordinaryLink"><span>ordinary_user</span></a>
      </div>
      <div data-e2e="comment-username-3">
        <a href="/@broken_img_user" id="brokenImgLink"><span>broken_img_user</span></a>
      </div>
    </section>
  </body>
</html>`;

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

test('бейджи сообщества отображаются у ников и показывают описание по клику', async () => {
  const server = http.createServer((request, response) => {
    if (request.url === '/badges.json') {
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        etag: '"badges-v3"',
      });
      response.end(JSON.stringify(MOCK_BADGES));
      return;
    }
    if (request.url === '/assets/badges/custom_test.png') {
      response.writeHead(200, {
        'content-type': 'image/png',
        'content-length': String(TINY_PNG.length),
      });
      response.end(TINY_PNG);
      return;
    }
    if (request.url === '/assets/badges/broken_test.png') {
      const bad = Buffer.from('<svg></svg>', 'utf8');
      response.writeHead(200, {
        'content-type': 'image/svg+xml',
        'content-length': String(bad.length),
      });
      response.end(bad);
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(SITE_PAGE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-badges-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: `${baseUrl}/@churros_dev`,
        OCTO_BADGES_URL: `${baseUrl}/badges.json`,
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
      (candidate) => candidate.url().startsWith(baseUrl),
      'страница сайта',
    );

    await expect.poll(() => site.evaluate(() => typeof window.__octoBadges)).toBe('object');

    // Профиль создателя churros_dev получает значок кода, обычный пользователь — нет.
    const creatorBadges = site.locator(
      '[data-e2e="user-subtitle"] .octo-user-badge[data-octo-badge-user="churros_dev"]',
    );
    const creatorBadge = site.locator(
      '[data-e2e="user-subtitle"] .octo-user-badge[data-octo-badge-user="churros_dev"][data-octo-badge-icon="01_code_brackets"]',
    );
    await expect(creatorBadges).toHaveCount(EXPECTED_CREATOR_COUNT);
    await expect(creatorBadge).toHaveCount(1);
    await expect(creatorBadge).toHaveAttribute('data-octo-badge-icon', '01_code_brackets');
    const badgeBg = await creatorBadge.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(badgeBg).toBe('rgba(0, 0, 0, 0)');

    // Обёртки с overflow: hidden в профиле снимают обрезку, а при наведении значок реально увеличивается.
    const hostOverflow = await site.evaluate(() => ({
      wrap: getComputedStyle(document.querySelector('.profile-head-wrap')).overflow,
      subtitle: getComputedStyle(document.querySelector('[data-e2e="user-subtitle"]')).overflow,
    }));
    expect(hostOverflow).toEqual({ wrap: 'visible', subtitle: 'visible' });
    const restBox = await creatorBadge.boundingBox();
    expect(restBox.width).toBeCloseTo(22, 0);
    await creatorBadge.hover();
    await expect
      .poll(async () => (await creatorBadge.boundingBox()).width)
      .toBeGreaterThanOrEqual(26);
    await site.mouse.move(0, 0);

    // Навигационный пункт сайдбара не должен получать бейдж.
    await expect(site.locator('[data-e2e="nav-profile"] .octo-user-badge')).toHaveCount(0);
    await expect(site.locator('#ordinaryLink .octo-user-badge')).toHaveCount(0);

    // Удалённо загруженные бейджи (ролевой + кастомная картинка) появляются рядом у одного ника.
    const supporterBadges = site.locator(
      '#supporterLink .octo-user-badge[data-octo-badge-user="supporter_test"]',
    );
    await expect(supporterBadges).toHaveCount(2);
    const supporterBadge = supporterBadges.nth(0);
    await expect(supporterBadge).toHaveAttribute('data-octo-badge-icon', '09_heart_pulse');

    const customImageBadge = supporterBadges.nth(1);
    await expect(customImageBadge).toHaveAttribute('data-octo-badge-image', '1');
    const customImg = customImageBadge.locator('img.octo-user-badge-img');
    await expect(customImg).toHaveCount(1);
    await expect(customImg).toHaveAttribute('src', /^data:image\/png;base64,/);

    // При невалидном формате картинки показывается резервная SVG-иконка без <img>.
    const brokenBadge = site.locator(
      '#brokenImgLink .octo-user-badge[data-octo-badge-user="broken_img_user"]',
    );
    await expect(brokenBadge).toHaveCount(1);
    await expect(brokenBadge).toHaveAttribute('data-octo-badge-icon', '11_star_shine');
    await expect(brokenBadge.locator('img')).toHaveCount(0);
    await expect(brokenBadge.locator('svg')).toHaveCount(1);

    // Клик по бейджу создателя открывает увеличенную вертикальную MD3-карточку с крупным значком сверху и описанием под ним.
    await creatorBadge.click();
    const modal = site.locator('#octo-badge-modal');
    await expect(modal).toBeVisible();
    const box = await modal.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(360);
    expect(box.width).toBeLessThanOrEqual(420);
    expect(box.height).toBeGreaterThanOrEqual(280);
    expect(box.height).toBeLessThanOrEqual(480);
    const emblemBox = await modal.locator('#octo-badge-modal-emblem').boundingBox();
    const titleBox = await modal.locator('#octo-badge-modal-title').boundingBox();
    const descBox = await modal.locator('#octo-badge-modal-desc').boundingBox();
    expect(emblemBox.width).toBeGreaterThanOrEqual(140);
    expect(emblemBox.height).toBeGreaterThanOrEqual(140);
    expect(emblemBox.y + emblemBox.height).toBeLessThanOrEqual(titleBox.y + 4);
    expect(titleBox.y + titleBox.height).toBeLessThanOrEqual(descBox.y + 4);
    await expect(modal.locator('#octo-badge-modal-handle')).toHaveText('@churros_dev');
    await expect(modal.locator('#octo-badge-modal-title')).toHaveText('Создатель TikTok Octo');
    await expect(modal.locator('#octo-badge-modal-desc')).toContainText('TikTok Octo');
    await expect(modal.locator('#octo-badge-modal-emblem-shape')).toBeVisible();
    await expect(modal.locator('#octo-badge-modal-since')).toHaveCount(0);
    const modalBorder = await modal.evaluate((el) => getComputedStyle(el).borderTopWidth);
    expect(modalBorder).toBe('0px');
    await site.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);

    // Клик по бейджу внутри ссылки <a href="/@supporter_test"> не уводит со страницы.
    const urlBefore = site.url();
    await supporterBadge.click();
    await expect(modal).toBeVisible();
    await expect(modal.locator('#octo-badge-modal-handle')).toHaveText('@supporter_test');
    await expect(modal.locator('#octo-badge-modal-since')).toHaveText('с 2025');
    await expect(modal.locator('#octo-badge-modal-title')).toHaveText('Поддержал проект');
    await expect(modal.locator('#octo-badge-modal-desc')).toContainText('Поддержал развитие');
    const supporterAccent = await modal.evaluate((el) =>
      el.style.getPropertyValue('--octo-badge-accent'),
    );
    expect(supporterAccent).toContain('--octo-md-tertiary');
    expect(site.url()).toBe(urlBefore);
    await modal.locator('#octo-badge-modal-close').click();
    await expect(modal).toHaveCount(0);

    // Клик по кастомному бейджу с картинкой открывает модалку с крупной <img> внутри эмблемы.
    await customImageBadge.click();
    await expect(modal).toBeVisible();
    await expect(modal.locator('#octo-badge-modal-title')).toHaveText('Свой значок');
    await expect(modal.locator('#octo-badge-modal-desc')).toHaveText('Кастомная картинка');
    const modalImg = modal.locator('#octo-badge-modal-emblem-icon img.octo-badge-modal-img');
    await expect(modalImg).toHaveAttribute('src', /^data:image\/png;base64,/);
    const imgBox = await modalImg.boundingBox();
    expect(imgBox.width).toBeGreaterThanOrEqual(90);
    expect(imgBox.height).toBeGreaterThanOrEqual(90);
    await site.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);

    // Клик вне карточки также закрывает окно.
    await creatorBadge.click();
    await expect(modal).toBeVisible();
    await site.locator('[data-e2e="user-title"]').click();
    await expect(modal).toHaveCount(0);

    // «Уменьшить движение»: без пружины у значка, перехода у кнопки закрытия и
    // анимации появления окна; без настройки анимации остаются прежними.
    const badgeMotion = () =>
      site.evaluate(() => {
        const badge = document.querySelector(
          '.octo-user-badge[data-octo-badge-user="churros_dev"]',
        );
        const box = document.getElementById('octo-badge-modal');
        const close = document.getElementById('octo-badge-modal-close');
        return {
          badge: getComputedStyle(badge).transitionDuration,
          close: close ? getComputedStyle(close).transitionDuration : '',
          modal: box ? getComputedStyle(box).animationName : '',
        };
      });
    await creatorBadge.click();
    await expect(modal).toBeVisible();
    expect(await badgeMotion()).toEqual({
      badge: '0.2s, 0.15s',
      close: '0.14s, 0.14s',
      modal: 'octo-badge-pop',
    });
    await site.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await site.emulateMedia({ reducedMotion: 'reduce' });
    await creatorBadge.click();
    await expect(modal).toBeVisible();
    expect(await badgeMotion()).toEqual({ badge: '0s', close: '0s', modal: 'none' });
    await site.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await site.emulateMedia({ reducedMotion: 'no-preference' });

    // Переключатель в косметике убирает и возвращает бейджи.
    await page.evaluate(() => window.octo.cmd('cosmetic', 'user-badges'));
    await expect(site.locator('.octo-user-badge')).toHaveCount(0);
    const hiddenAgain = await site.evaluate(
      () => getComputedStyle(document.querySelector('.profile-head-wrap')).overflow,
    );
    expect(hiddenAgain).toBe('hidden');
    await page.evaluate(() => window.octo.cmd('cosmetic', 'user-badges'));
    await expect(creatorBadges).toHaveCount(EXPECTED_CREATOR_COUNT);
    await expect(creatorBadge).toHaveCount(1);
    await expect(supporterBadges).toHaveCount(2);

    // Прототипные ключи вроде constructor не получают бейдж, а на переиспользованных SPA-ссылках старый бейдж убирается.
    await site.evaluate(() => {
      const protoEl = document.createElement('span');
      protoEl.id = 'proto-handle-node';
      protoEl.setAttribute('data-octo-user-handle', 'constructor');
      protoEl.textContent = 'constructor';
      document.body.append(protoEl);
      window.__octoBadges.scan();
    });
    await expect(site.locator('#proto-handle-node .octo-user-badge')).toHaveCount(0);

    await site.evaluate(() => {
      const link = document.getElementById('supporterLink');
      if (link) {
        link.setAttribute('href', '/@random_other_user');
        link.textContent = '@random_other_user';
      }
      window.__octoBadges?.scan();
    });
    await expect(supporterBadge).toHaveCount(0);
    await expect(creatorBadges).toHaveCount(EXPECTED_CREATOR_COUNT);
    await expect(creatorBadge).toHaveCount(1);
    await site.evaluate(() =>
      window.__octoBadges?.update({ version: 2, icons: {}, users: {}, aliases: {} }),
    );
    await expect(site.locator('.octo-user-badge')).toHaveCount(0);
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
