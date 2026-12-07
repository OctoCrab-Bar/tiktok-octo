'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { createOctoMock } = require('../plugins/sdk/octo-mock.js');
const { validateManifest } = require('../src/main/plugins/manifest');
const { sanitizeSpec } = require('../src/main/plugins/atmosphere');

/**
 * Плагин «Новогодний интерфейс» и расширение API `ui:atmosphere` + `page:css` targets:
 *  • валидация манифеста (20 настроек, права page:css и ui:atmosphere) и sanitizeSpec;
 *  • мок-тест: физика, текстуры, прозрачность, разброс, зоны, команды и смена темы;
 *  • живой Electron: canvas-снег и гирлянда на сайте, во вложенном фрейме и в
 *    оболочке (верхняя полоса, Настройки), переключение экранов, отзыв права
 *    ui:atmosphere на лету и чистый откат при выключении.
 */

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

const PAGE = [
  '<!doctype html>',
  '<html lang="ru"><head><meta charset="utf-8" /><title>Лента — octo</title>',
  '<style>#card { display: block; width: 320px; height: 560px; background: #111; margin: 0 auto; }</style>',
  '</head><body>',
  '<article id="card" data-e2e="recommend-list-item-container"><video width="320" height="560"></video></article>',
  '<iframe id="subframe" src="/frame" style="width:220px;height:120px;border:0"></iframe>',
  '</body></html>',
].join('');

const FRAME_PAGE =
  '<!doctype html><html lang="ru"><head><meta charset="utf-8" /></head><body><div>frame</div></body></html>';

function defaultSettings(manifest) {
  const out = {};
  for (const setting of manifest.settings || []) {
    out[setting.key] = setting.default;
  }
  return out;
}

async function setSetting(manager, key, value) {
  const result = await manager.evaluate(
    (payload) => window.octoPlugins.action('pluginSettings', payload),
    { id: 'app.octo.new-year', key, value },
  );
  expect(result?.ok).toBe(true);
}

test('sanitizeSpec: строго нормализует физику, цвета и перечисления', () => {
  const clean = sanitizeSpec({
    enabled: true,
    zone: 'bad_zone',
    particles: {
      texture: 'unknown',
      density: 9999,
      size: 1,
      sizeSpread: 250,
      scatter: -20,
      opacity: 3,
      opacitySpread: 2,
      gravity: 99,
      wind: -99,
      turbulence: 50,
      spin: -5,
      glow: 200,
      cursor: 'hack',
      color: 'javascript:alert(1)',
      secondaryColor: '#ff00aa',
    },
    garland: { enabled: true, opacity: 5, style: 'invalid' },
    shellPalette: {
      dark: { primary: '#7cd4ff', badKey: '#fff', surface: 'expression(1)' },
    },
  });

  expect(clean.zone).toBe('everywhere');
  expect(clean.particles.texture).toBe('crystal');
  expect(clean.particles.density).toBe(300);
  expect(clean.particles.size).toBe(4);
  expect(clean.particles.sizeSpread).toBe(100);
  expect(clean.particles.scatter).toBe(0);
  expect(clean.particles.opacity).toBe(1);
  expect(clean.particles.opacitySpread).toBe(0.9);
  expect(clean.particles.gravity).toBe(4);
  expect(clean.particles.wind).toBe(-3);
  expect(clean.particles.turbulence).toBe(2.5);
  expect(clean.particles.spin).toBe(0);
  expect(clean.particles.glow).toBe(100);
  expect(clean.particles.cursor).toBe('repel');
  expect(clean.particles.color).toBe('#ffffff');
  expect(clean.particles.secondaryColor).toBe('#ff00aa');
  expect(clean.garland).toEqual({ enabled: true, opacity: 1, twinkle: true, style: 'classic' });
  expect(clean.shellPalette.dark).toEqual({ primary: '#7cd4ff' });
});

test('плагин «Новогодний интерфейс»: мок, физика, текстуры, зоны и команды', async () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'plugins', 'new-year', 'plugin.json'), 'utf8'),
  );
  const validated = validateManifest(manifest);
  expect(validated.ok).toBe(true);
  expect(validated.manifest.author).toEqual({ name: '@iwuusu', url: '' });
  expect(validated.manifest.description).toBe('Праздничное зимнее оформление для клиента');
  expect(validated.manifest.homepage).toBe('');
  expect(validated.manifest.source).toBe('');
  expect(validated.manifest.icon).toBe('icon.jpg');
  expect(manifest.permissions).toEqual(['page:css', 'ui:atmosphere']);
  expect(manifest.settings).toHaveLength(20);

  const mock = createOctoMock({
    id: 'app.octo.new-year',
    name: manifest.name,
    permissions: manifest.permissions,
    settings: defaultSettings(manifest),
  });

  const pluginPath = path.join(__dirname, '..', 'plugins', 'new-year', 'index.js');
  const prevOcto = globalThis.octo;
  globalThis.octo = mock.octo;
  delete require.cache[require.resolve(pluginPath)];
  try {
    require(pluginPath);
    await mock.emit('activate');
    await mock.emit('pageReady', { url: 'https://www.tiktok.com/', title: 'TikTok' });
    await new Promise((resolve) => setTimeout(resolve, 180));

    expect(mock.state.commands.has('toggle-snow')).toBe(true);
    expect(mock.state.commands.has('next-palette')).toBe(true);
    expect(mock.state.panelRows.has('new-year-palette')).toBe(true);

    const atm = mock.state.atmosphere();
    expect(atm).toMatchObject({
      enabled: true,
      zone: 'around_video',
      targets: { site: true, chat: true, shell: true, frames: true },
      particles: {
        enabled: true,
        texture: 'crystal',
        density: 90,
        size: 14,
        sizeSpread: 55,
        scatter: 60,
        opacity: 0.85,
        opacitySpread: 0.35,
        gravity: 1,
        wind: 0.35,
        turbulence: 0.7,
        spin: 0.8,
        cursor: 'repel',
      },
      garland: { enabled: true, style: 'ice' },
    });
    expect(atm.shellPalette.dark.primary).toBe('#7cd4ff');

    await mock.emit('settings', {
      ...mock.octo.settings.get(),
      snow_texture: 'pixel',
      snow_zone: 'sides_only',
      snow_opacity: 0.45,
      snow_opacity_spread: 0.7,
      snow_scatter: 95,
      snow_gravity: 2.2,
      snow_wind: -1.5,
      snow_turbulence: 1.8,
      snow_spin: 2.1,
      snow_cursor: 'swirl',
      snow_on_shell: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(mock.state.atmosphere()).toMatchObject({
      zone: 'sides_only',
      targets: { site: true, chat: true, shell: false },
      particles: {
        texture: 'pixel',
        opacity: 0.45,
        opacitySpread: 0.7,
        scatter: 95,
        gravity: 2.2,
        wind: -1.5,
        turbulence: 1.8,
        spin: 2.1,
        cursor: 'swirl',
      },
    });

    await mock.state.commands.get('toggle-snow').run();
    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(mock.octo.settings.get().snow_on_site).toBe(false);
    expect(mock.octo.settings.get().snow_on_chat).toBe(false);
    expect(mock.state.atmosphere().particles.enabled).toBe(false);

    // Повторное включение восстанавливает прежние экраны (site + chat, без shell).
    await mock.state.commands.get('toggle-snow').run();
    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(mock.octo.settings.get().snow_on_site).toBe(true);
    expect(mock.octo.settings.get().snow_on_chat).toBe(true);
    expect(mock.octo.settings.get().snow_on_shell).toBe(false);

    await mock.state.commands.get('next-palette').run();
    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(mock.octo.settings.get().theme).toBe('pine');
    expect(mock.state.namedCss.get('new-year-theme') || '').toContain('#ffd166');

    await mock.emit('deactivate');
    expect(mock.state.atmosphere()).toBeNull();
    expect(mock.state.namedCss.has('new-year-theme')).toBe(false);
    expect(mock.state.commands.size).toBe(0);
    expect(mock.state.panelRows.size).toBe(0);
  } finally {
    delete require.cache[require.resolve(pluginPath)];
    if (prevOcto === undefined) delete globalThis.octo;
    else globalThis.octo = prevOcto;
  }
});

test('плагин «Новогодний интерфейс»: снег и тема на сайте, в подфрейме, в оболочке и отзыв права', async () => {
  test.setTimeout(90_000);

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-new-year-'));
  const devDir = path.join(userData, 'dev-plugins');
  fs.mkdirSync(devDir, { recursive: true });
  fs.cpSync(path.join(__dirname, '..', 'plugins', 'new-year'), path.join(devDir, 'new-year'), {
    recursive: true,
  });

  const server = http.createServer((request, response) => {
    const body = request.url === '/frame' ? FRAME_PAGE : PAGE;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
    response.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const home = `http://127.0.0.1:${server.address().port}/`;

  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: home,
        OCTO_PLUGIN_DEV_DIR: devDir,
      },
    });

    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка',
    );
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === home,
      'страница сайта',
    );
    await expect.poll(() => site.evaluate(() => document.readyState === 'complete')).toBe(true);
    await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith('octo-plugin://app.octo.new-year/'),
      'хост плагина',
    );

    // 1. Canvas и гирлянда работают одновременно и на сайте, и в оболочке (верхняя полоса/панели).
    await expect
      .poll(
        () =>
          site.evaluate(() => {
            const c = document.getElementById('octo-atmosphere-canvas');
            const g = document.getElementById('octo-atmosphere-garland');
            return Boolean(c && c.width > 0 && getComputedStyle(c).pointerEvents === 'none' && g);
          }),
        { timeout: 15000 },
      )
      .toBe(true);

    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const c = document.getElementById('octo-atmosphere-canvas');
            const g = document.getElementById('octo-atmosphere-garland');
            return {
              hasCanvas: Boolean(c && c.width > 0 && getComputedStyle(c).pointerEvents === 'none'),
              hasGarland: Boolean(g),
              shellPrimary: document.body.style.getPropertyValue('--md-primary').trim(),
            };
          }),
        { timeout: 15000 },
      )
      .toEqual({ hasCanvas: true, hasGarland: true, shellPrimary: '#7cd4ff' });

    // 2. Вложенный фрейм получает зимние CSS-переменные через targets: ['page', 'chat', 'frames'].
    await expect
      .poll(() =>
        site.evaluate(() => {
          const frame = document.getElementById('subframe');
          const doc = frame?.contentDocument;
          if (!doc) return '';
          return getComputedStyle(doc.documentElement).getPropertyValue('--octo-md-primary').trim();
        }),
      )
      .toBe('#7cd4ff');

    // 3. На экране Настроек (не на главном экране) снег и гирлянда в оболочке продолжают работать.
    await page.click('#btnPanel');
    await expect(page.locator('#panel')).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => Boolean(document.getElementById('octo-atmosphere-canvas'))))
      .toBe(true);
    await page.click('#btnPanelClose');

    // 4. В карточке плагина видны новые настройки (физика, текстуры, разброс, выбор экранов).
    await page.evaluate(() => window.octo.cmd('plugins'));
    const manager = page.locator('#pluginsPanel');
    await expect(manager).toBeVisible();
    const listRow = manager.locator('.plugin-row').filter({ hasText: 'Новогодний интерфейс' });
    await expect(listRow).toHaveCount(1);
    await listRow.locator('.plugin-row-btn').click();
    const detail = manager.locator('#pluginDetail');
    await expect(detail.locator('.plugin-detail-author')).toContainText('@iwuusu');
    await expect(detail.locator('.plugin-detail-desc')).toHaveText(
      'Праздничное зимнее оформление для клиента',
    );
    await expect(detail.locator('.plugin-detail-icon img')).toHaveAttribute(
      'src',
      /^data:image\/jpeg;base64,/,
    );
    await expect(detail.locator('.plugin-info-links')).toHaveCount(0);
    await manager.locator('[data-detail-tab="settings"]').click();
    await expect(detail).toContainText('Текстура снежинок');
    await expect(detail).toContainText('Гравитация');
    await expect(detail).toContainText('Разброс траекторий');
    await expect(detail).toContainText('Где падает на экране сайта');

    // 5. Настройки применяются на лету: палитра, текстура, физика и выбор экранов.
    await setSetting(page, 'theme', 'pine');
    await expect
      .poll(() => page.evaluate(() => document.body.style.getPropertyValue('--md-primary').trim()))
      .toBe('#ffd166');
    await expect
      .poll(() =>
        site.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--octo-md-primary').trim(),
        ),
      )
      .toBe('#ffd166');

    await setSetting(page, 'snow_texture', 'ornate');
    await setSetting(page, 'snow_zone', 'sides_only');
    await setSetting(page, 'snow_wind', -1.2);
    await setSetting(page, 'snow_on_shell', false);
    await expect
      .poll(() => page.evaluate(() => document.getElementById('octo-atmosphere-canvas') === null))
      .toBe(true);
    await expect
      .poll(() => site.evaluate(() => document.getElementById('octo-atmosphere-canvas') !== null))
      .toBe(true);

    await setSetting(page, 'snow_on_site', false);
    await expect
      .poll(() => site.evaluate(() => document.getElementById('octo-atmosphere-canvas') === null))
      .toBe(true);

    await setSetting(page, 'snow_on_shell', true);
    await setSetting(page, 'snow_on_site', true);
    await expect
      .poll(() => page.evaluate(() => document.getElementById('octo-atmosphere-canvas') !== null))
      .toBe(true);

    // 6. Живой отзыв права ui:atmosphere сразу убирает снег/гирлянду из оболочки и с сайта.
    await manager.locator('[data-detail-tab="permissions"]').click();
    const atmToggle = detail.locator('[data-perm-toggle][data-perm="ui:atmosphere"]');
    await expect(atmToggle).toHaveAttribute('aria-checked', 'true');
    await atmToggle.click();
    await expect(atmToggle).toHaveAttribute('aria-checked', 'false');
    await expect
      .poll(() =>
        page.evaluate(() => ({
          canvas: Boolean(document.getElementById('octo-atmosphere-canvas')),
          garland: Boolean(document.getElementById('octo-atmosphere-garland')),
          primary: document.body.style.getPropertyValue('--md-primary'),
        })),
      )
      .toEqual({ canvas: false, garland: false, primary: '' });
    await expect
      .poll(() => site.evaluate(() => document.getElementById('octo-atmosphere-canvas') === null))
      .toBe(true);

    // Возврат права мгновенно возвращает атмосферу.
    await atmToggle.click();
    await expect(atmToggle).toHaveAttribute('aria-checked', 'true');
    await expect
      .poll(() => page.evaluate(() => document.getElementById('octo-atmosphere-canvas') !== null))
      .toBe(true);

    // 7. Выключение плагина убирает всё с сайта, из подфрейма и из оболочки.
    const disabled = await page.evaluate(() =>
      window.octoPlugins.action('toggle', { id: 'app.octo.new-year', enabled: false }),
    );
    expect(disabled?.ok).toBe(true);
    await expect
      .poll(() =>
        page.evaluate(() => ({
          canvas: Boolean(document.getElementById('octo-atmosphere-canvas')),
          garland: Boolean(document.getElementById('octo-atmosphere-garland')),
          primary: document.body.style.getPropertyValue('--md-primary'),
        })),
      )
      .toEqual({ canvas: false, garland: false, primary: '' });
    await expect
      .poll(() =>
        site.evaluate(() => {
          const doc = document.getElementById('subframe').contentDocument;
          return {
            canvas: Boolean(document.getElementById('octo-atmosphere-canvas')),
            garland: Boolean(document.getElementById('octo-atmosphere-garland')),
            hasPluginStyle: Boolean(doc.querySelector('style[id^="octo-plugin-css-"]')),
            framePrimary: getComputedStyle(doc.documentElement)
              .getPropertyValue('--octo-md-primary')
              .trim(),
          };
        }),
      )
      .toEqual({ canvas: false, garland: false, hasPluginStyle: false, framePrimary: '#8c84a9' });
  } finally {
    if (app) await app.close();
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
