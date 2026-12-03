'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Проверка сайта `site/`: загрузка релизов с GitHub API, прямое скачивание
 * без переходов со страницы, 20 палитр MD3, смена темы и языка, клавиатура
 * и адаптивная раскладка. Запускается в скрытом окне Electron под Xvfb.
 */

const SITE_DIR = path.join(__dirname, '..', 'site');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
};

const MOCK_RELEASES = [
  {
    tag_name: 'v2.9.0',
    name: 'v2.9.0',
    html_url: 'https://github.com/octomood/tiktok-octo/releases/tag/v2.9.0',
    published_at: '2026-11-30T10:00:00Z',
    draft: false,
    prerelease: false,
    body: '### Добавлено\n\n- **Проверка сайта** — релизы подставляются прямо с GitHub.\n\n### Исправлено\n\n- **Плеер** — плавный цикл `A–B`.',
    assets: [
      {
        name: 'tiktok-octo-2.9.0-win-x64-setup.exe',
        size: 124_000_000,
        digest: 'sha256:1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff',
        download_count: 15,
        browser_download_url:
          'https://github.com/octomood/tiktok-octo/releases/download/v2.9.0/tiktok-octo-2.9.0-win-x64-setup.exe',
      },
      {
        name: 'tiktok-octo-2.9.0-win-x64-portable.exe',
        size: 112_000_000,
        digest: 'sha256:aaaabbbbccccddddeeeeffff1111222233334444555566667777888899990000',
        download_count: 8,
        browser_download_url:
          'https://github.com/octomood/tiktok-octo/releases/download/v2.9.0/tiktok-octo-2.9.0-win-x64-portable.exe',
      },
      {
        name: 'tiktok-octo-2.9.0-mac-universal.dmg',
        size: 225_000_000,
        digest: 'sha256:2222333344445555666677778888999900001111aaaabbbbccccddddeeeeffff',
        download_count: 4,
        browser_download_url:
          'https://github.com/octomood/tiktok-octo/releases/download/v2.9.0/tiktok-octo-2.9.0-mac-universal.dmg',
      },
      {
        name: 'tiktok-octo-2.9.0-linux-x86_64.AppImage',
        size: 128_000_000,
        digest: 'sha256:3333444455556666777788889999000011112222aaaabbbbccccddddeeeeffff',
        download_count: 10,
        browser_download_url:
          'https://github.com/octomood/tiktok-octo/releases/download/v2.9.0/tiktok-octo-2.9.0-linux-x86_64.AppImage',
      },
      {
        name: 'tiktok-octo-2.9.0-linux-amd64.deb',
        size: 103_000_000,
        digest: 'sha256:4444555566667777888899990000111122223333aaaabbbbccccddddeeeeffff',
        download_count: 6,
        browser_download_url:
          'https://github.com/octomood/tiktok-octo/releases/download/v2.9.0/tiktok-octo-2.9.0-linux-amd64.deb',
      },
      {
        name: 'latest.yml',
        size: 367,
        browser_download_url:
          'https://github.com/octomood/tiktok-octo/releases/download/v2.9.0/latest.yml',
      },
    ],
  },
  {
    tag_name: 'v2.2.6',
    name: 'v2.2.6',
    html_url: 'https://github.com/octomood/tiktok-octo/releases/tag/v2.2.6',
    published_at: '2026-11-29T10:08:24Z',
    draft: false,
    prerelease: false,
    body: '### Исправлено\n\n- **Сетка видео** — исправлена раскладка.',
    assets: [],
  },
];

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const abs = path.resolve(SITE_DIR, rel);
      if (!abs.startsWith(SITE_DIR + path.sep) && abs !== path.join(SITE_DIR, 'index.html')) {
        res.writeHead(403);
        res.end();
        return;
      }
      fs.readFile(abs, (err, buf) => {
        if (err) {
          res.writeHead(404);
          res.end();
          return;
        }
        const ext = path.extname(abs).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(buf);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('сайт подгружает релизы с GitHub, скачивает без перехода, меняет 20 палитр и язык', async () => {
  const server = await startStaticServer();
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wantShots = process.env.OCTO_SITE_SHOTS === '1';

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-site-test-'));
  const runnerPath = path.join(workDir, 'runner.js');
  const dlDir = path.join(workDir, 'downloads');
  fs.mkdirSync(dlDir, { recursive: true });

  // Минимальный harness-процесс Electron открывает только страницу сайта.
  fs.writeFileSync(
    runnerPath,
    `'use strict';
const { app, BrowserWindow, session } = require('electron');
app.commandLine.appendSwitch('lang', 'ru');
app.whenReady().then(() => {
  session.defaultSession.on('will-download', (_event, item) => {
    item.setSavePath(${JSON.stringify(path.join(dlDir, 'asset.bin'))});
  });
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    show: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.loadURL(${JSON.stringify(baseUrl)});
});
app.on('window-all-closed', () => app.quit());
`,
  );

  let electronApp;
  const pageErrors = [];

  try {
    electronApp = await electron.launch({
      args: [runnerPath, '--no-sandbox', '--lang=ru'],
      env: {
        ...process.env,
        LANG: 'ru_RU.UTF-8',
        LC_ALL: 'ru_RU.UTF-8',
        ELECTRON_ENABLE_LOGGING: '0',
      },
    });

    const page = await electronApp.firstWindow();
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Перехватываем GitHub API и прямые файлы релиза (и шрифты в обычном прогоне).
    await page.route('https://api.github.com/**', (route) => {
      route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(MOCK_RELEASES),
      });
    });
    await page.route('https://github.com/octomood/tiktok-octo/releases/download/**', (route) => {
      route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="tiktok-octo-test.bin"',
        },
        body: Buffer.from('octo-binary-stub'),
      });
    });
    if (!wantShots) {
      await page.route('https://fonts.googleapis.com/**', (route) => {
        route.fulfill({ status: 200, contentType: 'text/css', body: '' });
      });
      await page.route('https://fonts.gstatic.com/**', (route) => {
        route.fulfill({ status: 200, contentType: 'font/woff2', body: Buffer.alloc(0) });
      });
    }

    // При первом запуске маршрут перехвата мог повеситься после первого запроса,
    // поэтому перезагружаем с уже активными route-перехватчиками и чистым кэшем.
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });

    // 1. Версия из GitHub API подставилась в hero, блок скачивания и список изменений (только заголовки).
    await expect(page.locator('#releaseChipText')).toContainText('v2.9.0');
    await expect(page.locator('#dlMeta')).toContainText('v2.9.0');
    await expect(page.locator('#releases .rel-tag')).toHaveText('v2.9.0');
    await expect(page.locator('#releases .rel-latest .notes')).toContainText('Проверка сайта');
    await expect(page.locator('#releases .rel-latest .notes')).toContainText('Плеер');
    await expect(page.locator('#releases .rel-latest .notes')).not.toContainText(
      'релизы подставляются прямо с GitHub',
    );
    await expect(page.locator('#releases .rel-item')).toHaveCount(1);
    await expect(page.locator('#releases .rel-item summary')).toContainText('v2.2.6');

    // Меню сплит-кнопки: не перекрывается бегущей лентой .ribbon.
    await page.click('#heroSplitToggle');
    await expect(page.locator('#heroMenu')).toBeVisible();
    await page.waitForTimeout(300);
    const menuCheck = await page.evaluate(() => {
      const menu = document.getElementById('heroMenu');
      const ribbon = document.querySelector('.ribbon');
      if (ribbon) ribbon.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = menu.getBoundingClientRect();
      const rr = ribbon ? ribbon.getBoundingClientRect() : null;
      const y = rr
        ? Math.max(r.top + 8, Math.min(r.bottom - 8, (rr.top + rr.bottom) / 2))
        : r.top + r.height / 2;
      const hit = document.elementFromPoint(r.left + r.width / 2, y);
      return {
        ok: Boolean(hit && menu.contains(hit)),
        hit: hit ? `${hit.tagName}.${hit.className}` : null,
        menuRect: { top: r.top, bottom: r.bottom },
        ribbonRect: rr ? { top: rr.top, bottom: rr.bottom } : null,
      };
    });
    expect(menuCheck.ok, JSON.stringify(menuCheck)).toBe(true);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.keyboard.press('Escape');
    await expect(page.locator('#heroMenu')).toBeHidden();

    // Вкладки ОС и прямые ссылки на файлы релиза.
    await expect(page.locator('#assets .asset')).toHaveCount(2);
    const linuxAppImage = page.locator(
      '#assets a[data-asset="tiktok-octo-2.9.0-linux-x86_64.AppImage"]',
    );
    await expect(linuxAppImage).toHaveAttribute(
      'href',
      'https://github.com/octomood/tiktok-octo/releases/download/v2.9.0/tiktok-octo-2.9.0-linux-x86_64.AppImage',
    );
    await expect(linuxAppImage).toHaveAttribute('download', '');

    // Переключение на macOS и Windows.
    await page.click('#tab-mac');
    await expect(
      page.locator('#assets a[data-asset="tiktok-octo-2.9.0-mac-universal.dmg"]'),
    ).toBeVisible();
    await expect(page.locator('#installSteps')).toContainText('xattr -dr com.apple.quarantine');

    await page.click('#tab-windows');
    await expect(page.locator('#assets .asset')).toHaveCount(2);

    // 2. Прямое скачивание без перехода со страницы.
    const urlBefore = page.url();
    await page.click('#assets a[data-asset="tiktok-octo-2.9.0-win-x64-setup.exe"]');
    await expect(page.locator('#assets .asset').first()).toHaveClass(/is-started/);
    await expect(page.locator('#snackbar')).toBeVisible();
    await expect(page.locator('#snackbarText')).toContainText(
      'tiktok-octo-2.9.0-win-x64-setup.exe',
    );
    await expect(page.locator('#installSteps .step.is-active')).toHaveCount(1);
    expect(page.url()).toBe(urlBefore);

    // Проверка отсутствия переполнения на десктопе.
    const desktopOverflow = await page.evaluate(() => {
      const vw = window.innerWidth;
      const offenders = [];
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > vw + 1 || r.left < -1)) {
          const st = getComputedStyle(el);
          offenders.push(
            `${el.tagName}.${el.className} [${Math.round(r.left)}..${Math.round(r.right)}/${vw}] ov=${st.overflowX}`,
          );
        }
      }
      return {
        sw: document.documentElement.scrollWidth,
        vw,
        offenders: offenders.slice(0, 8),
      };
    });
    expect(desktopOverflow.sw, JSON.stringify(desktopOverflow)).toBeLessThanOrEqual(
      desktopOverflow.vw,
    );

    if (wantShots) {
      await page.evaluate(() => document.fonts.ready);
      fs.mkdirSync(path.join(__dirname, '..', 'test-results'), { recursive: true });
      await page.click('#schemeGroup button[data-mode="dark"]');
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForTimeout(550);
      await page.screenshot({
        path: path.join(__dirname, '..', 'test-results', 'site-hero-dark.png'),
      });

      await page.locator('#features').scrollIntoViewIfNeeded();
      await page.waitForTimeout(550);
      await page.screenshot({
        path: path.join(__dirname, '..', 'test-results', 'site-features-dark.png'),
      });

      await page.locator('#download').scrollIntoViewIfNeeded();
      await page.waitForTimeout(550);
      await page.screenshot({
        path: path.join(__dirname, '..', 'test-results', 'site-download-dark.png'),
      });

      await page.locator('#palettes').scrollIntoViewIfNeeded();
      await page.waitForTimeout(550);
      await page.screenshot({
        path: path.join(__dirname, '..', 'test-results', 'site-palettes-dark.png'),
      });

      await page.locator('#docs').scrollIntoViewIfNeeded();
      await page.waitForTimeout(550);
      await page.screenshot({
        path: path.join(__dirname, '..', 'test-results', 'site-docs-dark.png'),
      });

      await page.locator('#changelog').scrollIntoViewIfNeeded();
      await page.waitForTimeout(550);
      await page.screenshot({
        path: path.join(__dirname, '..', 'test-results', 'site-changelog-dark.png'),
      });
    }

    // 2.5. Скользящий индикатор категорий в шапке и раздел документации.
    await page.click('.appbar__nav a[href="#features"]');
    await page.waitForTimeout(350);
    const navIndicatorBefore = await page.evaluate(
      () => getComputedStyle(document.getElementById('navIndicator')).transform,
    );
    await page.click('.appbar__nav a[href="#docs"]');
    await page.waitForTimeout(550);
    await expect(page.locator('.appbar__nav a[href="#docs"]')).toHaveClass(/is-active/);
    const navIndicatorAfter = await page.evaluate(() => {
      const el = document.getElementById('navIndicator');
      return {
        width: parseFloat(el.style.width || '0'),
        transform: getComputedStyle(el).transform,
      };
    });
    expect(navIndicatorAfter.width).toBeGreaterThan(20);
    expect(navIndicatorAfter.transform).not.toBe(navIndicatorBefore);

    await expect(page.locator('#docsNav .docs__tab')).toHaveCount(6);
    await page.click('#docsNav .docs__tab[data-doc="plugins-api"]');
    await expect(page.locator('#docsPanel')).toContainText('octo.*');
    await expect(page.locator('#docsPanel')).toContainText('npm run plugin:new');

    // 3. Палитры (20 штук) и светлая/тёмная тема.
    await expect(page.locator('#swatches .swatch')).toHaveCount(20);
    const initialPrimary = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--md-primary').trim(),
    );
    await page.click('#swatches .swatch[data-id="emerald-forest"]');
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'emerald-forest');
    const emeraldPrimary = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--md-primary').trim(),
    );
    expect(emeraldPrimary).not.toBe(initialPrimary);

    await page.click('#schemeGroup button[data-mode="light"]');
    await expect(page.locator('html')).toHaveAttribute('data-scheme', 'light');

    if (wantShots) {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForTimeout(450);
      await page.screenshot({
        path: path.join(__dirname, '..', 'test-results', 'site-hero-light.png'),
      });
    }

    // 4. Интерактив клавиатуры.
    if ((await page.locator('html').getAttribute('lang')) !== 'ru') {
      await page.click('#langBtn');
      await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    }
    await page.click('#keyGrid .key-row[data-id="pip"]');
    await expect(page.locator('#keyAction')).toContainText('Картинка в картинке');
    await expect(page.locator('#keyCombo')).toContainText('P');

    // 5. Переключение языка RU ↔ EN.
    await page.click('#langBtn');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('.hero__title')).toContainText('not in a tab');
    await expect(page.locator('#keyAction')).toContainText('Picture in picture');
    await expect(page.locator('#docsPanel')).toContainText('Plugin development');
    await page.click('#langBtn');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

    // 6. Мобильный вьюпорт (390×844): без горизонтальной прокрутки.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(mobileOverflow).toBe(false);

    if (wantShots) {
      await page.click('#swatches .swatch[data-id="octo-lavender"]');
      await page.click('#schemeGroup button[data-mode="dark"]');
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForTimeout(450);
      await page.screenshot({
        path: path.join(__dirname, '..', 'test-results', 'site-mobile.png'),
      });
    }

    expect(pageErrors).toEqual([]);
  } finally {
    if (electronApp) await electronApp.close().catch(() => {});
    server.close();
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
