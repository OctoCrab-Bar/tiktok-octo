'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Устойчивость: безопасный режим после двух падений, свой экран «нет сети»,
 * сторож памяти и экономный режим на батарее.
 */

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

async function waitForValue(read, check, label, timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await read();
    if (check(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`не дождались: ${label}`);
}

async function openAppCategory(page) {
  await expect(page.locator('#panelVersion')).toContainText('v');
  const panel = page.locator('#panel');
  if (await panel.evaluate((node) => node.hidden)) {
    await page.locator('#btnPanel').click();
  }
  await expect(panel).not.toHaveAttribute('hidden', '');
  const head = page.locator('[data-cat-head="app"]');
  await expect(head).toBeVisible();
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
}

function launch(userData, extraEnv = {}) {
  return electron.launch({
    args: [path.join(__dirname, '..'), '--no-sandbox'],
    env: {
      ...process.env,
      OCTO_E2E: '1',
      OCTO_USER_DATA: userData,
      OCTO_HOME_URL: 'about:blank',
      ...extraEnv,
    },
  });
}

test('безопасный режим включается после двух падений и выключается вручную', async () => {
  test.setTimeout(60_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-safe-'));
  const guardFile = path.join(userData, 'resilience.json');
  fs.writeFileSync(guardFile, JSON.stringify({ running: true, failures: 0, safeMode: false }));

  let app;
  try {
    app = await launch(userData);
    await app.firstWindow();
    let page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка',
    );

    // Одно падение подряд — ещё не безопасный режим.
    await openAppCategory(page);
    await page.waitForTimeout(500);
    await expect(page.locator('#rowSafeMode')).toBeHidden();
    expect(readJson(guardFile).failures).toBe(1);
    expect(readJson(guardFile).safeMode).toBe(false);

    await app.close();
    app = null;

    // Второе падение подряд — включается безопасный режим.
    fs.writeFileSync(guardFile, JSON.stringify({ running: true, failures: 1, safeMode: false }));
    app = await launch(userData);
    await app.firstWindow();
    page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка',
    );
    await openAppCategory(page);
    await expect(page.locator('#rowSafeMode')).toBeVisible();
    await expect(page.locator('#safeModeNote')).toBeVisible();
    expect(readJson(guardFile).safeMode).toBe(true);

    // Выход из режима в тесте без перезапуска.
    await page.evaluate(() => window.octo.cmd('safeModeExit', { restart: false }));
    await waitForValue(
      () => readJson(guardFile).safeMode,
      (value) => value === false,
      'безопасный режим выключен',
    );
    await expect(page.locator('#rowSafeMode')).toBeHidden();
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('экран «нет сети» вместо белой страницы', async () => {
  test.setTimeout(60_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-offline-'));
  let app;

  try {
    app = await launch(userData, { OCTO_HOME_URL: 'http://127.0.0.1:51789/' });
    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка',
    );

    await expect(page.locator('#offlineScreen')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#offlineScreen')).toContainText('Нет соединения');
    await expect(page.locator('[data-cmd="retryLoad"]')).toBeVisible();

    // Кнопка повторяет загрузку немедленно и не убирает экран до успеха.
    await page.locator('[data-cmd="retryLoad"]').click();
    await expect(page.locator('#pagePill')).toContainText('Повторяю загрузку…', { timeout: 5000 });
    await expect(page.locator('#offlineScreen')).toBeVisible();
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('экран «нет сети» снимается на dom-ready после повтора, не дожидаясь медленного did-finish-load', async () => {
  test.setTimeout(60_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-offline-recover-'));
  let app;
  let server;
  const openSockets = new Set();

  try {
    // Резервируем свободный порт и закрываем его, чтобы первая загрузка дала did-fail-load.
    const probe = http.createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));

    app = await launch(userData, { OCTO_HOME_URL: `http://127.0.0.1:${port}/` });
    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка',
    );

    await expect(page.locator('#offlineScreen')).toBeVisible({ timeout: 15000 });

    // Поднимаем сервер: HTML отдаётся сразу (HTTP 200 -> dom-ready), но картинка
    // держит соединение открытым, как медленные подресурсы, задерживающие did-finish-load.
    server = http.createServer((req, res) => {
      if (req.url === '/slow.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><main>Loaded</main><img src="/slow.png"></body></html>');
    });
    server.on('connection', (socket) => {
      openSockets.add(socket);
      socket.on('close', () => openSockets.delete(socket));
    });
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

    await page.locator('[data-cmd="retryLoad"]').click();
    await expect(page.locator('#pagePill')).toContainText('Повторяю загрузку…', { timeout: 5000 });
    await expect(page.locator('#offlineScreen')).toBeHidden({ timeout: 8000 });
  } finally {
    if (app) await app.close();
    for (const socket of openSockets) socket.destroy();
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('команда reload с экрана «нет сети» восстанавливает страницу, а не перезагружает chrome-error', async () => {
  test.setTimeout(60_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-offline-reload-cmd-'));
  let app;
  let server;
  const openSockets = new Set();

  try {
    const probe = http.createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));

    app = await launch(userData, { OCTO_HOME_URL: `http://127.0.0.1:${port}/` });
    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка',
    );

    await expect(page.locator('#offlineScreen')).toBeVisible({ timeout: 15000 });

    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><main>Recovered</main></body></html>');
    });
    server.on('connection', (socket) => {
      openSockets.add(socket);
      socket.on('close', () => openSockets.delete(socket));
    });
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

    await page.evaluate(() => window.octo.cmd('reload'));
    await expect(page.locator('#offlineScreen')).toBeHidden({ timeout: 8000 });
  } finally {
    if (app) await app.close();
    for (const socket of openSockets) socket.destroy();
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('экономный режим на батарее и сторож памяти', async () => {
  test.setTimeout(60_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-power-'));
  const memoryLog = path.join(userData, 'memory.log');
  const stateFile = path.join(userData, 'octo-state.json');
  let app;

  try {
    app = await launch(userData, {
      OCTO_POWER_SOURCE: 'battery',
      OCTO_MEMORY_LIMIT_MB: '1',
      OCTO_MEMORY_POLL_MS: '100',
      OCTO_MEMORY_LOG: memoryLog,
    });
    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка',
    );

    await waitForValue(
      () => (fs.existsSync(memoryLog) ? fs.readFileSync(memoryLog, 'utf8') : ''),
      (value) => value.trim().length > 0,
      'сторож памяти перезапустил страницу',
    );

    await openAppCategory(page);
    await expect(page.locator('#rowEco')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#ecoNote')).toContainText('Питание: батарея');
    await expect(page.locator('#ecoNote')).toContainText('экономный режим включён');

    // Отключаем экономию: состояние сохраняется, режим снимается.
    await page.locator('#rowEco').click();
    await waitForValue(
      () => readJson(stateFile).ecoOnBattery,
      (value) => value === false,
      'экономный режим выключен',
    );
    await expect(page.locator('#rowEco')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#ecoNote')).toContainText('Питание: батарея');
    await expect(page.locator('#ecoNote')).not.toContainText('экономный режим включён');

    // Сторож памяти можно выключить переключателем.
    await page.locator('#rowMemoryGuard').click();
    await waitForValue(
      () => readJson(stateFile).memoryGuard,
      (value) => value === false,
      'проверка памяти выключена',
    );

    // Режим для слабых ПК переключает data-low-spec, снижает лимит памяти и сохраняется в state.
    await expect(page.locator('#rowLowSpec')).toHaveAttribute('aria-checked', 'false');
    await page.locator('#rowLowSpec').click();
    await waitForValue(
      () => readJson(stateFile).lowSpecMode,
      (value) => value === true,
      'режим для слабых ПК включён',
    );
    await expect(page.locator('#rowLowSpec')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-low-spec', 'true');

    const computedLimit = await app.evaluate(({ app: electronApp }) => {
      const mod = process.mainModule.require(`${electronApp.getAppPath()}/src/main/resilience`);
      const prevEnv = process.env.OCTO_MEMORY_LIMIT_MB;
      delete process.env.OCTO_MEMORY_LIMIT_MB;
      try {
        return {
          withLowSpec: mod.memoryLimitMb(),
          withEnvOverride: (() => {
            process.env.OCTO_MEMORY_LIMIT_MB = prevEnv;
            return mod.memoryLimitMb();
          })(),
        };
      } finally {
        if (prevEnv !== undefined) process.env.OCTO_MEMORY_LIMIT_MB = prevEnv;
      }
    });
    expect(computedLimit.withLowSpec).toBeGreaterThanOrEqual(700);
    expect(computedLimit.withLowSpec).toBeLessThanOrEqual(1200);
    expect(computedLimit.withEnvOverride).toBe(1);

    await page.locator('#rowLowSpec').click();
    await waitForValue(
      () => readJson(stateFile).lowSpecMode,
      (value) => value === false,
      'режим для слабых ПК выключен',
    );
    await expect(page.locator('html')).toHaveAttribute('data-low-spec', 'false');
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('сторож памяти не перезагружает страницу во время воспроизведения видео', async () => {
  test.setTimeout(60_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-mem-playing-'));
  const memoryLog = path.join(userData, 'memory.log');
  let app;

  try {
    app = await launch(userData, {
      OCTO_MEMORY_LIMIT_MB: '1',
      OCTO_MEMORY_POLL_MS: '60000',
      OCTO_MEMORY_LOG: memoryLog,
    });
    await app.firstWindow();
    const viewPage = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница просмотра',
    );
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows().find((item) =>
            item.webContents.getURL().endsWith('/index.html'),
          );
          return Boolean(win && win.isVisible());
        }),
      )
      .toBe(true);

    await viewPage.evaluate(() => {
      const video = document.createElement('video');
      window.__mockPaused = false;
      Object.defineProperty(video, 'paused', { get: () => window.__mockPaused });
      Object.defineProperty(video, 'ended', { get: () => false });
      Object.defineProperty(video, 'readyState', { get: () => 4 });
      document.body.appendChild(video);
    });

    await app.evaluate(({ app: electronApp }) =>
      process.mainModule.require(`${electronApp.getAppPath()}/src/main/resilience`).checkMemory(),
    );
    expect(fs.existsSync(memoryLog)).toBe(false);

    await viewPage.evaluate(() => {
      window.__mockPaused = true;
    });

    await app.evaluate(({ app: electronApp }) =>
      process.mainModule.require(`${electronApp.getAppPath()}/src/main/resilience`).checkMemory(),
    );
    expect(fs.readFileSync(memoryLog, 'utf8').trim().length).toBeGreaterThan(0);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('во время загрузки страницы показывается экран с вращающимся логотипом', async () => {
  test.setTimeout(60_000);
  let releaseResponse = null;
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    releaseResponse = () => response.end('<!doctype html><title>Loaded</title><h1>OK</h1>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/`;

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-loading-'));
  let app;

  try {
    app = await launch(userData, { OCTO_HOME_URL: baseUrl });
    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'полоса заголовка',
    );

    await expect(page.locator('#loadingScreen')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#loadingScreen .loading-logo')).toBeVisible();
    await expect(page.locator('#loadingScreen .loading-ring .md3-progress-canvas')).toBeVisible();
    await expect(page.locator('#progress .md3-progress-canvas')).toBeAttached();

    const progressPerfCheck = await page.evaluate(async () => {
      const progressEl = document.getElementById('progress');
      const contain = progressEl ? getComputedStyle(progressEl).contain : '';

      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;top:0;left:0;width:320px;height:7px;opacity:1;';
      document.body.append(host);

      const origRaf = window.requestAnimationFrame;
      const origCancel = window.cancelAnimationFrame;
      const origGetComputedStyle = window.getComputedStyle;
      const origClearRect = window.CanvasRenderingContext2D.prototype.clearRect;

      let seq = 0;
      const queued = new Map();
      let clearCalls = 0;
      let styleCalls = 0;
      const prevLowSpec = document.documentElement.dataset.lowSpec;

      try {
        window.requestAnimationFrame = (cb) => {
          const id = ++seq;
          queued.set(id, cb);
          return id;
        };
        window.cancelAnimationFrame = (id) => {
          queued.delete(id);
        };
        window.CanvasRenderingContext2D.prototype.clearRect = function (...args) {
          if (this.canvas?.parentElement === host) clearCalls += 1;
          return origClearRect.apply(this, args);
        };

        document.documentElement.dataset.lowSpec = 'false';
        const ctrl = window.octoProgress.attachLinear(host, {
          mode: 'indeterminate',
          active: true,
        });

        const step = (ts) => {
          const entries = [...queued.entries()];
          queued.clear();
          for (const [, cb] of entries) cb(ts);
        };

        // Первый кадр прогревает размеры, следующие 4 шага по 16.6 мс проверяют 60 FPS.
        step(1000);
        await Promise.resolve();
        window.getComputedStyle = (target, ...rest) => {
          if (target === host) styleCalls += 1;
          return origGetComputedStyle.call(window, target, ...rest);
        };
        clearCalls = 0;
        for (const ts of [1016.6, 1033.2, 1049.8, 1066.4]) step(ts);
        const normalDraws = clearCalls;

        // Длинный прогон > 500 мс не должен вызывать периодический getComputedStyle/reflow.
        for (let i = 1; i <= 28; i += 1) step(1066.4 + i * 16.6);
        const steadyStyleCalls = styleCalls;

        // Повторный set() и запись того же lowSpec не должны вызывать лишний schedule/getComputedStyle.
        ctrl.set({ mode: 'indeterminate', active: true });
        const styleCallsOnNoop = styleCalls;
        document.documentElement.dataset.lowSpec = 'false';
        await Promise.resolve();
        step(1547.8);
        const styleCallsOnSameAttr = styleCalls;

        // В режиме lowSpec полоска не пропускает кадры и сохраняет волну (плоской остаётся только при reduced-motion).
        document.documentElement.dataset.lowSpec = 'true';
        clearCalls = 0;
        for (const ts of [1564.4, 1581.0, 1597.6, 1614.2]) step(ts);
        const lowSpecDraws = clearCalls;

        const canvas = host.querySelector('.md3-progress-canvas');
        const ctx2d = canvas ? canvas.getContext('2d') : null;
        let lowSpecHasWaveCrest = false;
        if (ctx2d && canvas.width > 0 && canvas.height > 0) {
          const topRow = ctx2d.getImageData(0, 0, canvas.width, 1).data;
          for (let i = 3; i < topRow.length; i += 4) {
            if (topRow[i] > 20) {
              lowSpecHasWaveCrest = true;
              break;
            }
          }
        }

        ctrl.destroy();
        return {
          contain,
          normalDraws,
          steadyStyleCalls,
          styleCallsOnNoop,
          styleCallsOnSameAttr,
          lowSpecDraws,
          lowSpecHasWaveCrest,
        };
      } finally {
        document.documentElement.dataset.lowSpec = prevLowSpec || 'false';
        window.requestAnimationFrame = origRaf;
        window.cancelAnimationFrame = origCancel;
        window.getComputedStyle = origGetComputedStyle;
        window.CanvasRenderingContext2D.prototype.clearRect = origClearRect;
        host.remove();
      }
    });
    expect(progressPerfCheck.contain).toBe('strict');
    expect(progressPerfCheck.normalDraws).toBe(4);
    expect(progressPerfCheck.steadyStyleCalls).toBe(0);
    expect(progressPerfCheck.styleCallsOnNoop).toBe(0);
    expect(progressPerfCheck.styleCallsOnSameAttr).toBe(0);
    expect(progressPerfCheck.lowSpecDraws).toBe(4);
    expect(progressPerfCheck.lowSpecHasWaveCrest).toBe(true);
    const animState = await page.locator('#loadingScreen').evaluate((screen) => {
      const logo = screen.querySelector('.loading-logo');
      const halo = screen.querySelector('.loading-halo');
      const normal = {
        logoName: getComputedStyle(logo).animationName,
        logoDuration: parseFloat(getComputedStyle(logo).animationDuration),
      };
      document.documentElement.dataset.lowSpec = 'true';
      const lowSpec = {
        logoName: getComputedStyle(logo).animationName,
        logoDuration: parseFloat(getComputedStyle(logo).animationDuration),
        haloName: getComputedStyle(halo).animationName,
      };
      document.documentElement.dataset.lowSpec = 'false';
      return { normal, lowSpec };
    });
    expect(animState.normal.logoName).toBe('loading-logo-spin');
    expect(animState.normal.logoDuration).toBeGreaterThan(1);
    expect(animState.lowSpec.logoName).toBe('loading-logo-spin');
    expect(animState.lowSpec.logoDuration).toBeGreaterThan(1);
    expect(animState.lowSpec.haloName).toBe('loading-halo-pulse');

    const trimCheck = await app.evaluate(({ app: electronApp }) => {
      const appCtxMod = process.mainModule.require(
        `${electronApp.getAppPath()}/src/main/app-context`,
      );
      const resMod = process.mainModule.require(`${electronApp.getAppPath()}/src/main/resilience`);
      const origSend = [];
      const targets = [
        ['win', appCtxMod.ctx.win?.webContents],
        ['view', appCtxMod.ctx.view?.webContents],
      ];
      for (const [label, wc] of targets) {
        if (!wc || wc.isDestroyed()) continue;
        const prev = wc.send.bind(wc);
        const sent = [];
        wc.send = (ch, ...args) => {
          if (ch === 'octo:trim-memory') sent.push(ch);
          return prev(ch, ...args);
        };
        origSend.push({ label, wc, prev, sent });
      }
      resMod.trimMemory({ aggressive: false, reason: 'soft-limit' });
      const softSent = Object.fromEntries(origSend.map((t) => [t.label, t.sent.length]));
      for (const t of origSend) t.sent.length = 0;
      resMod.trimMemory({ aggressive: true, reason: 'hard-limit' });
      const hardSent = Object.fromEntries(origSend.map((t) => [t.label, t.sent.length]));
      for (const t of origSend) t.wc.send = t.prev;
      return { softSent, hardSent };
    });
    expect(trimCheck.softSent.win).toBe(0);
    expect(trimCheck.softSent.view).toBe(0);
    expect(trimCheck.hardSent.view).toBe(1);

    await expect.poll(() => typeof releaseResponse).toBe('function');
    releaseResponse();

    await expect(page.locator('#loadingScreen')).toBeHidden({ timeout: 15000 });
  } finally {
    if (releaseResponse) releaseResponse();
    if (app) await app.close();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
