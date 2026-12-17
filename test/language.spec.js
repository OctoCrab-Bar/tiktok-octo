'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Язык оболочки и языка сайта.
 *
 * Сайт не грузим: проверяем панель, меню, cookie default_lang и RTL. Для
 * TikTok язык задаётся cookie + Accept-Language, поэтому сеть тесту не нужна.
 */

async function waitForWindow(app, predicate) {
  let page = app.windows().find(predicate);
  for (let attempt = 0; attempt < 60 && !page; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    page = app.windows().find(predicate);
  }
  return page;
}

function waitForFileWindow(app) {
  return waitForWindow(app, (candidate) => candidate.url().startsWith('file://'));
}

function launch(userData) {
  return electron.launch({
    args: [path.join(__dirname, '..'), '--no-sandbox'],
    env: {
      ...process.env,
      OCTO_E2E: '1',
      OCTO_USER_DATA: userData,
      OCTO_HOME_URL: 'about:blank',
    },
  });
}

test('язык интерфейса и сайта переключается и сохраняется', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-language-'));
  let app;

  try {
    app = await launch(userData);
    await app.firstWindow();
    const page = await waitForFileWindow(app);
    expect(page, 'окно с полосой заголовка не появилось').toBeTruthy();

    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page.locator('#panelVersion')).toContainText('v');
    if (await page.locator('#panel').evaluate((node) => node.hidden)) {
      await page.click('#btnPanel');
    }
    await expect(page.locator('#panel')).not.toHaveAttribute('hidden', '');
    await page.click('[data-cat-head="language"]');
    await expect(page.locator('#catLanguage')).toBeVisible();
    await expect(page.locator('#appLanguageSelect')).toHaveValue('ru');
    await expect(page.locator('#siteLanguageSelect')).toHaveValue('auto');

    // Интерфейс: панель и нативное меню переходят на немецкий.
    await page.selectOption('#appLanguageSelect', 'de');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('[data-cat="page"] .panel-cat-title')).toHaveText('Seite');
    await expect(page.locator('[data-cat="language"] .panel-cat-title')).toHaveText('Sprache');
    await expect(page.locator('#panelHeadTitle')).toHaveText('Einstellungen');
    await expect(page.locator('[data-cat-head="language"]')).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(page.locator('.panel-group').first()).toHaveText('Anzeige');
    // Размер данных в «Приватности»: единица переводится, без кириллицы «КБ».
    await expect(page.locator('#privacySize')).toHaveText(/^\d[\d.]* (B|KB|MB)$/);

    const menu = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu().items.map((item) => item.label),
    );
    expect(menu).toContain('Datei');
    expect(menu).toContain('Sprache');

    // Менеджер плагинов открывается оверлеем поверх окна, как панель функций.
    await page.evaluate(() => window.octo.cmd('plugins'));
    const manager = page.locator('#pluginsPanel');
    await expect(manager, 'оверлей менеджера плагинов не появился').toBeVisible();
    await expect(manager.locator('#pluginsHeadTitle')).toHaveText('Plugins');
    await expect(manager.locator('.plugins-sidebar-title')).toHaveText('Installiert');
    await expect(manager.locator('#btnInstallFile span')).toHaveText('Aus Datei installieren');
    await page.evaluate(() => window.octo.cmd('pluginsClose'));
    await expect(manager).toBeHidden();

    // Возвращаемся в панель функций для проверки языка сайта.
    await page.click('#btnPanel');
    await page.locator('[data-cat-head="language"]').click();

    // Язык сайта: cookie default_lang и состояние селекта.
    await page.selectOption('#siteLanguageSelect', 'de');
    await expect(page.locator('#siteLanguageSelect')).toHaveValue('de');
    const cookies = await app.evaluate(({ session }) =>
      session.fromPartition('persist:octo-tiktok').cookies.get({ name: 'default_lang' }),
    );
    expect(cookies.some((cookie) => cookie.value === 'de')).toBe(true);

    // Арабский включает RTL.
    await page.evaluate(() => window.octo.cmd('language', 'ar'));
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('[data-cat="language"] .panel-cat-title')).toHaveText('اللغة');

    // Возвращаем немецкий и проверяем сохранение после перезапуска.
    await page.evaluate(() => window.octo.cmd('language', 'de'));
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await app.close();
    app = null;

    app = await launch(userData);
    await app.firstWindow();
    const restarted = await waitForFileWindow(app);
    await expect(restarted.locator('html')).toHaveAttribute('lang', 'de');
    await expect(restarted.locator('#panelVersion')).toContainText('v');
    if (await restarted.locator('#panel').evaluate((node) => node.hidden)) {
      await restarted.click('#btnPanel');
    }
    await expect(restarted.locator('#panel')).not.toHaveAttribute('hidden', '');
    await restarted.click('[data-cat-head="language"]');
    await expect(restarted.locator('#appLanguageSelect')).toHaveValue('de');
    await expect(restarted.locator('#siteLanguageSelect')).toHaveValue('de');
    const savedCookies = await app.evaluate(({ session }) =>
      session.fromPartition('persist:octo-tiktok').cookies.get({ name: 'default_lang' }),
    );
    expect(savedCookies.some((cookie) => cookie.value === 'de')).toBe(true);

    // Английский поиск в палитре команд и корректный заголовок «Поиск команды».
    await restarted.selectOption('#appLanguageSelect', 'en');
    await expect(restarted.locator('html')).toHaveAttribute('lang', 'en');
    await expect(restarted.locator('#paletteInput')).toHaveAttribute(
      'aria-label',
      'Search commands',
    );
    await restarted.evaluate(() => window.octo.cmd('palette'));
    await expect(restarted.locator('#paletteInput')).toBeVisible();
    await restarted.fill('#paletteInput', 'equalizer');
    await expect(restarted.locator('#paletteList .palette-item').first()).toBeVisible();
    await expect(restarted.locator('#paletteList')).not.toContainText('Ничего не найдено');
    await restarted.evaluate(() => window.octo.cmd('palette'));

    // Защита бренда не портит «TikTok de outubro», «TikTok Okt.» и немецкие дефисные формы.
    const i18nPath = path.join(__dirname, '..', 'src', 'main', 'i18n');
    const mainTranslate = (source) =>
      app.evaluate(
        (_electron, arg) => {
          const req =
            process.mainModule?.require ||
            process.getBuiltinModule('module').createRequire(arg.modPath);
          return req(arg.modPath).t(arg.source);
        },
        { modPath: i18nPath, source },
      );

    await restarted.selectOption('#appLanguageSelect', 'pt-BR');
    await expect(restarted.locator('html')).toHaveAttribute('lang', 'pt-BR');
    const brandNeedMain = await mainTranslate('Нужен TikTok Octo 2.0.0 или новее');
    const brandNeedDom = await restarted.evaluate(() =>
      window.octoI18n.translate('Нужен TikTok Octo 2.0.0 или новее'),
    );
    expect(brandNeedMain).toContain('TikTok Octo');
    expect(brandNeedMain).not.toContain('outubro');
    expect(brandNeedDom).toContain('TikTok Octo');
    expect(brandNeedDom).not.toContain('outubro');

    await restarted.selectOption('#appLanguageSelect', 'de');
    await expect(restarted.locator('html')).toHaveAttribute('lang', 'de');
    const germanSign = await mainTranslate('Официальный плагин: подпись TikTok Octo проверена.');
    expect(germanSign).toContain('TikTok-Octo-Signatur');

    // CJK/агглютинативные суффиксы после «TikTok Octo» не обрезаются.
    await restarted.selectOption('#appLanguageSelect', 'ja');
    await expect(restarted.locator('html')).toHaveAttribute('lang', 'ja');
    expect(await mainTranslate('Плагины TikTok Octo')).toContain('のプラグイン');

    await restarted.selectOption('#appLanguageSelect', 'ko');
    await expect(restarted.locator('html')).toHaveAttribute('lang', 'ko');
    expect(await mainTranslate('Добро пожаловать в TikTok Octo')).toContain('TikTok Octo에');

    await restarted.selectOption('#appLanguageSelect', 'tr');
    await expect(restarted.locator('html')).toHaveAttribute('lang', 'tr');
    expect(await mainTranslate('Добро пожаловать в TikTok Octo')).toContain("TikTok Octo'ya");

    // Перевод <textarea>, <kbd> и живое обновление селектов редактора компонентов.
    await restarted.selectOption('#appLanguageSelect', 'en');
    await expect(restarted.locator('html')).toHaveAttribute('lang', 'en');
    await expect(restarted.locator('#filterHashtags')).toHaveAttribute('placeholder', '#spoiler');
    await expect(restarted.locator('#catFilters .panel-note').last()).not.toContainText('Смотрим');
    await expect(restarted.locator('#catFocus .panel-note')).toContainText('turns the mode off');
    await expect(restarted.locator('#catDownloads .panel-note').last()).toContainText(
      'Placeholders:',
    );
    const firstKey = restarted.locator('.keymap-key').first();
    await expect(firstKey).not.toHaveText(/Не назначено|Нажмите/);

    await restarted.click('[data-cat-head="components"]');
    await expect(restarted.locator('#compPageSelect option[value="all"]')).toHaveText('All pages');
    await expect(
      restarted.locator('.octo-select-trigger[data-for="compPageSelect"] .octo-select-value'),
    ).toHaveText('All pages');
    await restarted.evaluate(() => window.octo.cmd('language', 'de'));
    await expect(restarted.locator('html')).toHaveAttribute('lang', 'de');
    await expect(restarted.locator('#compPageSelect option[value="all"]')).toHaveText(
      'Alle Seiten',
    );
    await expect(
      restarted.locator('.octo-select-trigger[data-for="compPageSelect"] .octo-select-value'),
    ).toHaveText('Alle Seiten');
    const compOptText = await restarted
      .locator('#compSelect option[value="id:rowMute"]')
      .textContent();
    expect(compOptText).toContain('Schalter');
    expect(compOptText).not.toMatch(/^(Кнопка|Переключатель)\b/);
  } finally {
    await app?.close();
  }
});

test('словари всех 11 языков имеют единый набор ключей, плейсхолдеров и без кириллицы', async () => {
  const localesDir = path.join(__dirname, '..', 'src', 'main', 'locales');
  const files = fs
    .readdirSync(localesDir)
    .filter((name) => name.endsWith('.json'))
    .sort();
  expect(files).toHaveLength(11);
  const enKeys = Object.keys(
    JSON.parse(fs.readFileSync(path.join(localesDir, 'en.json'), 'utf8')),
  ).sort();

  for (const file of files) {
    const dict = JSON.parse(fs.readFileSync(path.join(localesDir, file), 'utf8'));
    const keys = Object.keys(dict).sort();
    expect(keys, `ключи в ${file}`).toEqual(enKeys);
    const issues = [];
    for (const [k, v] of Object.entries(dict)) {
      if (typeof v !== 'string') issues.push(`тип ${file}:${k}`);
      else if (/[А-Яа-яЁё]/.test(v)) issues.push(`кириллица в ${file}:${k}`);
      else {
        const expectedPh = (k.match(/\{\d+\}/g) || []).sort().join(',');
        const actualPh = (v.match(/\{\d+\}/g) || []).sort().join(',');
        if (actualPh !== expectedPh) {
          issues.push(`плейсхолдеры в ${file}:${k}: ${actualPh} !== ${expectedPh}`);
        }
      }
    }
    expect(issues, `ошибки словаря ${file}`).toEqual([]);
  }
});

test('словари: все строки интерфейса и ключи переведены без английских заглушек', () => {
  const localesDir = path.join(__dirname, '..', 'src', 'main', 'locales');
  const en = JSON.parse(fs.readFileSync(path.join(localesDir, 'en.json'), 'utf8'));
  const files = fs.readdirSync(localesDir).filter((name) => name.endsWith('.json'));
  const enKeys = Object.keys(en).sort();

  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(localesDir, file), 'utf8'));
    expect(Object.keys(data).sort(), `${file}: набор ключей`).toEqual(enKeys);
    if (file !== 'en.json') {
      for (const mustTranslate of [
        'Закреплять скорость',
        'Добавить профиль',
        'История просмотров',
        '+1 кадр',
        '−1 кадр',
        'Автор TikTok',
        'Доступ к камере и микрофону',
        'Обновить аудиовыходы',
      ]) {
        expect(data[mustTranslate], `${file}:${mustTranslate}`).toBeTruthy();
        expect(
          data[mustTranslate],
          `${file}:${mustTranslate} не должен быть на английском`,
        ).not.toBe(en[mustTranslate]);
      }
    }
  }

  for (const required of [
    'Обновить аудиовыходы',
    'Плагин',
    'Менеджер',
    'Доступна версия',
    'экономный режим включён',
    'Питание: сеть · экономный режим включён',
    'Обновления приходят через пакетный менеджер',
    'Непрочитанных: {0}',
    'Новое сообщение',
  ]) {
    expect(en[required], `отсутствует ключ en.json: ${required}`).toBeTruthy();
  }
});

test('RTL ОС (--lang=ar): WebContentsView не зеркалится и не оставляет пустую колонку справа', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-rtl-bounds-'));
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
    res.end(
      '<!doctype html><html><body style="margin:0"><div style="position:fixed;inset:0;background:#ff0000;z-index:2147483647"></div></body></html>',
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const home = `http://127.0.0.1:${server.address().port}/`;

  const isRed = (px) => Boolean(px && px.r > 200 && px.g < 50 && px.b < 50);
  const samplePixels = (app, points) =>
    app.evaluate(async ({ BrowserWindow, desktopCapturer, screen }, pts) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const cb = win.getContentBounds();
      const db = screen.getPrimaryDisplay().bounds;
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: db.width, height: db.height },
      });
      const src = sources[0];
      if (!src) return null;
      const img = src.thumbnail;
      const { width, height } = img.getSize();
      if (!width || !height) return null;
      const scaleX = width / db.width;
      const scaleY = height / db.height;
      const buf = img.toBitmap();
      const out = {};
      for (const [key, pt] of Object.entries(pts)) {
        const px = Math.min(width - 1, Math.max(0, Math.round((cb.x - db.x + pt.x) * scaleX)));
        const py = Math.min(height - 1, Math.max(0, Math.round((cb.y - db.y + pt.y) * scaleY)));
        const idx = (py * width + px) * 4;
        out[key] = { b: buf[idx], g: buf[idx + 1], r: buf[idx + 2], a: buf[idx + 3] };
      }
      return out;
    }, points);

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox', '--lang=ar'],
      env: {
        ...process.env,
        LANGUAGE: 'ar',
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: home,
      },
    });
    await app.firstWindow();
    const page = await waitForFileWindow(app);
    const site = await waitForWindow(app, (candidate) => candidate.url() === home);
    expect(page, 'главное окно не появилось').toBeTruthy();
    expect(site, 'страница сайта не появилась').toBeTruthy();
    await expect.poll(() => site.evaluate(() => document.readyState === 'complete')).toBe(true);

    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      win.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
    });

    // Начальное состояние (дровер плагинов закрыт): левое меню не перекрыто, справа нет пустой колонки.
    await expect
      .poll(async () => {
        const px = await samplePixels(app, {
          left: { x: 40, y: 200 },
          mid: { x: 300, y: 200 },
          right: { x: 1240, y: 200 },
        });
        return px && { left: isRed(px.left), mid: isRed(px.mid), right: isRed(px.right) };
      })
      .toEqual({ left: false, mid: true, right: true });

    // Арабский UI (HTML dir="rtl") + открытый дровер плагинов.
    await page.evaluate(() => window.octo.cmd('language', 'ar'));
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.click('#btnPluginsActive');
    await expect(page.locator('#pluginsPopover')).toBeVisible();

    await expect
      .poll(
        async () => {
          const px = await samplePixels(app, {
            left: { x: 40, y: 200 },
            afterNav: { x: 260, y: 200 },
            drawer: { x: 980, y: 200 },
          });
          return (
            px && {
              left: isRed(px.left),
              afterNav: isRed(px.afterNav),
              drawer: isRed(px.drawer),
            }
          );
        },
        { timeout: 5000 },
      )
      .toEqual({ left: false, afterNav: true, drawer: false });

    // Закрытие дровера плагинов: лента снова занимает всю ширину до правого края.
    await page.click('#btnPluginsPopoverClose');
    await expect(page.locator('#popover')).toBeHidden();

    await expect
      .poll(
        async () => {
          const px = await samplePixels(app, {
            left: { x: 40, y: 200 },
            right: { x: 1240, y: 200 },
          });
          return px && { left: isRed(px.left), right: isRed(px.right) };
        },
        { timeout: 5000 },
      )
      .toEqual({ left: false, right: true });

    // Переключение интерфейса на английский (LTR): пустой колонки справа нет.
    await page.evaluate(() => window.octo.cmd('language', 'en'));
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

    await expect
      .poll(async () => {
        const px = await samplePixels(app, {
          left: { x: 40, y: 200 },
          right: { x: 1240, y: 200 },
        });
        return px && { left: isRed(px.left), right: isRed(px.right) };
      })
      .toEqual({ left: false, right: true });
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('i18n: индексированный поиск совпадает с линейным по всем шаблонам и сбрасывает кэш при смене языка', () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-i18n-unit-'));
  const electronId = require.resolve('electron');
  const modIds = [
    require.resolve('../src/main/logger'),
    require.resolve('../src/main/store'),
    require.resolve('../src/main/app-context'),
    require.resolve('../src/main/i18n'),
  ];
  const prevElectron = require.cache[electronId];
  const prevMods = modIds.map((id) => [id, require.cache[id]]);

  require.cache[electronId] = {
    id: electronId,
    filename: electronId,
    loaded: true,
    exports: {
      app: { getPath: () => userData, setBadgeCount: () => {} },
      BrowserWindow: { getAllWindows: () => [] },
    },
  };
  for (const id of modIds) delete require.cache[id];

  try {
    const i18n = require('../src/main/i18n');
    const enDict = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../src/main/locales/en.json'), 'utf8'),
    );

    const escapeRx = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const linearPatterns = Object.entries(enDict)
      .filter(([key, val]) => typeof val === 'string' && /\{\d+\}/.test(key))
      .map(([key, val]) => ({
        regex: new RegExp(`^${escapeRx(key).replace(/\\\{(\d+)\\\}/g, '([\\s\\S]+?)')}$`, 's'),
        value: val,
        weight: key.replace(/\{\d+\}/g, '').length,
      }))
      .sort((a, b) => b.weight - a.weight);

    const linearLookup = (source) => {
      if (typeof enDict[source] === 'string') return enDict[source];
      for (const pat of linearPatterns) {
        const match = source.match(pat.regex);
        if (match) {
          return pat.value.replace(/\{(\d+)\}/g, (_all, idx) => match[Number(idx) + 1] ?? '');
        }
      }
      return source;
    };

    i18n.setLanguage('en');
    const templateKeys = Object.keys(enDict).filter((k) => /\{\d+\}/.test(k));
    expect(templateKeys.length).toBeGreaterThan(200);
    for (const tpl of templateKeys) {
      const sample = tpl.replace(/\{(\d+)\}/g, (_all, idx) => `VAL_${idx}`);
      const expected = linearLookup(sample);
      const actual = i18n.t(sample);
      expect(actual, `pattern mismatch for: ${tpl}`).toBe(expected);
      // Повторный вызов из кэша даёт тот же результат.
      expect(i18n.t(sample)).toBe(expected);
    }

    // Проверка защиты бренда и сброса кэша при переключении языка.
    const brandSample = 'Добро пожаловать в TikTok Octo';
    const enBrand = i18n.t(brandSample);
    expect(enBrand).toBe('Welcome to TikTok Octo');

    i18n.setLanguage('de');
    const deBrand = i18n.t(brandSample);
    expect(deBrand).toContain('TikTok Octo');
    expect(deBrand).not.toBe(enBrand);

    i18n.setLanguage('ru');
    expect(i18n.t(brandSample)).toBe(brandSample);
  } finally {
    for (const [id, prev] of prevMods) {
      if (prev) require.cache[id] = prev;
      else delete require.cache[id];
    }
    if (prevElectron) require.cache[electronId] = prevElectron;
    else delete require.cache[electronId];
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
