'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { CONTAINER_URL, waitForPluginHost } = require('./helpers/plugin-host');

const REPO_ROOT = path.resolve(__dirname, '..');

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

test('метаданные установщика и список размеров иконок Linux корректны', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  expect(pkg.description).toBe('TikTok Octo');
  expect(pkg.description.length).toBeLessThanOrEqual(30);
  expect(/^[\x20-\x7e]+$/.test(pkg.description)).toBe(true);
  expect(/^[\x20-\x7e]+$/.test(pkg.build?.copyright || '')).toBe(true);
  expect(pkg.build?.nsis?.uninstallDisplayName).toBe('${productName}');

  const appimageSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/main/appimage-install.js'), 'utf8');
  const iconMatch = /ICON_SIZES\s*=\s*\[([^\]]+)\]/.exec(appimageSrc);
  expect(iconMatch).toBeTruthy();
  const sizes = iconMatch[1].split(',').map((s) => Number(s.trim()));
  expect(sizes).toContain(16);
  expect(sizes).toContain(24);
  expect(sizes).toContain(512);
  expect(appimageSrc).toContain('StartupWMClass=tiktok-octo');

  const installLocalSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts/install-local.js'), 'utf8');
  expect(installLocalSrc).toContain("'24x24'");
  expect(installLocalSrc).toContain("'16x16'");
});

test('неактивные мини-вкладки уходят в гибернацию без удаления и пробуждаются при выборе', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-tt-hibernate-'));
  let app;

  try {
    app = await electron.launch({
      args: [REPO_ROOT, '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();
    const page = await waitForWindow(app, (w) => w.url().endsWith('/index.html'), 'главное окно');
    await waitForWindow(app, (w) => w.url() === 'about:blank', 'основная лента');

    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const ses = win.contentView.children[0].webContents.session;
      ses.protocol.handle('https', (req) => {
        const u = new URL(req.url);
        return new Response(
          `<!doctype html><html><head><title>TT ${u.pathname}</title></head><body>ok</body></html>`,
          { headers: { 'content-type': 'text/html; charset=utf-8' } },
        );
      });
    });

    await expect(page.locator('#panelVersion')).toContainText('v');

    const tabIds = await app.evaluate(({ app: electronApp }) => {
      const tabs = process.mainModule.require(`${electronApp.getAppPath()}/src/main/tabs.js`);
      const first = tabs.open('https://www.tiktok.com/@alpha', { background: false });
      const second = tabs.open('https://www.tiktok.com/@beta', { background: true });
      return { firstId: first || '', secondId: second || '' };
    });
    expect(tabIds.firstId).toBeTruthy();
    expect(tabIds.secondId).toBeTruthy();

    const hibernatedState = await app.evaluate(({ app: electronApp }, targetId) => {
      const tabs = process.mainModule.require(`${electronApp.getAppPath()}/src/main/tabs.js`);
      const unloaded = tabs.unloadInactive({ maxAgeMs: 0 });
      const items = tabs.getStatePayload().items;
      const beta = items.find((it) => it.id === targetId);
      const hasLiveBeta = tabs
        .allViews()
        .some((v) => !v.webContents.isDestroyed() && v.webContents.getURL().includes('/@beta'));
      return { unloaded, beta, total: items.length, hasLiveBeta };
    }, tabIds.secondId);

    expect(hibernatedState.unloaded).toBeGreaterThanOrEqual(1);
    expect(hibernatedState.total).toBeGreaterThanOrEqual(2);
    expect(hibernatedState.beta?.hibernated).toBe(true);
    expect(hibernatedState.hasLiveBeta).toBe(false);

    await app.evaluate(({ app: electronApp }, targetId) => {
      const tabs = process.mainModule.require(`${electronApp.getAppPath()}/src/main/tabs.js`);
      tabs.activate(targetId);
    }, tabIds.secondId);

    await expect
      .poll(() =>
        app.evaluate(({ app: electronApp }, targetId) => {
          const tabs = process.mainModule.require(`${electronApp.getAppPath()}/src/main/tabs.js`);
          const beta = tabs.getStatePayload().items.find((it) => it.id === targetId);
          return {
            hibernated: Boolean(beta?.hibernated),
            activeId: tabs.activeTab()?.id || '',
            hasView: Boolean(tabs.activeView()),
          };
        }, tabIds.secondId),
      )
      .toEqual({ hibernated: false, activeId: tabIds.secondId, hasView: true });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('общий песочный хост плагинов делит 1 процесс ОС и блокирует межплагинный доступ', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-tt-plug-iso-'));
  const devDir = path.join(userData, 'dev-plugins');

  for (const [suffix, secret] of [
    ['a', 'secret-alpha'],
    ['b', 'secret-beta'],
  ]) {
    const dir = path.join(devDir, `iso-${suffix}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'plugin.json'),
      JSON.stringify({
        id: `app.octo.iso-${suffix}`,
        name: `Iso ${suffix.toUpperCase()}`,
        version: '1.0.0',
        apiVersion: 1,
        minAppVersion: '0.5.0',
        description: 'Isolation test plugin',
        author: { name: 'octo' },
        license: 'MIT',
        main: 'index.js',
        permissions: [],
      }),
    );
    fs.writeFileSync(path.join(dir, 'index.js'), `'use strict'; window.__isoLoaded = '${suffix}';`);
    fs.writeFileSync(path.join(dir, 'secret.txt'), secret);
  }

  let app;
  try {
    app = await electron.launch({
      args: [REPO_ROOT, '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_PLUGIN_DEV_DIR: devDir,
      },
    });

    await app.firstWindow();
    const frameA = await waitForPluginHost(app, 'app.octo.iso-a');
    const frameB = await waitForPluginHost(app, 'app.octo.iso-b');

    const hostMetrics = await app.evaluate(({ app: electronApp, BrowserWindow }, containerUrl) => {
      const host = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/plugins/host.js`,
      );
      const entryA = host.getHost('app.octo.iso-a');
      const entryB = host.getHost('app.octo.iso-b');
      const containers = BrowserWindow.getAllWindows().filter(
        (w) => w.webContents.getURL() === containerUrl,
      );
      return {
        containerCount: containers.length,
        pidA: entryA?.frame?.osProcessId || 0,
        pidB: entryB?.frame?.osProcessId || 0,
      };
    }, CONTAINER_URL);

    expect(hostMetrics.containerCount).toBe(1);
    expect(hostMetrics.pidA).toBeGreaterThan(0);
    expect(hostMetrics.pidA).toBe(hostMetrics.pidB);

    const isolation = await frameA.evaluate(async () => {
      let parentBlocked = false;
      try {
        void window.parent.document.title;
      } catch {
        parentBlocked = true;
      }

      const ownText = await (await window.fetch('./secret.txt')).text();

      let crossDirectBlocked = false;
      try {
        const r = await window.fetch('octo-plugin://app.octo.iso-b/secret.txt');
        crossDirectBlocked = !r.ok;
      } catch {
        crossDirectBlocked = true;
      }

      let crossHostBlocked = false;
      try {
        const r = await window.fetch('octo-plugin://octo--host/__plugin/app.octo.iso-b/secret.txt');
        crossHostBlocked = !r.ok;
      } catch {
        crossHostBlocked = true;
      }

      return { parentBlocked, ownText, crossDirectBlocked, crossHostBlocked };
    });

    expect(isolation).toEqual({
      parentBlocked: true,
      ownText: 'secret-alpha',
      crossDirectBlocked: true,
      crossHostBlocked: true,
    });
    expect(await frameB.evaluate(() => window.__isoLoaded)).toBe('b');
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
