'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { waitForPluginHost } = require('./helpers/plugin-host');

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

test('unit: files-bridge песочница, gzip, jsonl, безопасность и квоты', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-files-unit-'));
  const prevUserData = process.env.OCTO_USER_DATA;
  process.env.OCTO_USER_DATA = tmp;

  const state = require('../src/main/plugins/state');
  state.resetCacheForTests();
  const filesBridge = require('../src/main/plugins/files-bridge');
  const { LIMITS } = require('../src/main/plugins/constants');
  const pluginId = 'app.octo.files.unit';

  try {
    // 1. Базовая запись/чтение текста, JSON, байтов и gzip.
    const wText = await filesBridge.writeText(pluginId, {
      path: 'notes/hello.txt',
      text: 'Привет, мир!',
    });
    expect(wText.ok).toBe(true);
    expect((await filesBridge.readText(pluginId, { path: 'notes/hello.txt' })).result).toBe(
      'Привет, мир!',
    );
    expect(
      (await filesBridge.readText(pluginId, { path: 'notes/missing.txt', fallback: 'empty' }))
        .result,
    ).toBe('empty');

    const payloadObj = {
      items: Array.from({ length: 100 }, (_, i) => ({ i, text: 'track-name' })),
    };
    const wGz = await filesBridge.writeJson(pluginId, {
      path: 'cache/data.json.gz',
      value: payloadObj,
      gzip: true,
    });
    expect(wGz.ok).toBe(true);
    expect(wGz.result.size).toBeLessThan(JSON.stringify(payloadObj).length);
    const rGz = await filesBridge.readJson(pluginId, {
      path: 'cache/data.json.gz',
      gzip: 'auto',
    });
    expect(rGz.ok).toBe(true);
    expect(rGz.result).toEqual(payloadObj);

    const wBin = await filesBridge.writeBytes(pluginId, {
      path: 'bin/sample.bin',
      data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
    });
    expect(wBin.ok).toBe(true);
    const rRange = await filesBridge.readRange(pluginId, {
      path: 'bin/sample.bin',
      offset: 2,
      length: 4,
      encoding: 'bytes',
    });
    expect(rRange.ok).toBe(true);
    expect([...rRange.result.data]).toEqual([3, 4, 5, 6]);
    expect(rRange.result.totalSize).toBe(8);
    expect(rRange.result.eof).toBe(false);

    // 2. list, stat, copy, move, remove.
    await filesBridge.mkdir(pluginId, { path: 'sub/nested' });
    await filesBridge.copy(pluginId, { from: 'notes/hello.txt', to: 'sub/copy.txt' });
    await filesBridge.move(pluginId, { from: 'sub/copy.txt', to: 'sub/nested/moved.txt' });
    expect((await filesBridge.exists(pluginId, { path: 'sub/nested/moved.txt' })).result).toBe(
      true,
    );
    const listed = await filesBridge.list(pluginId, { dir: '', recursive: true, ext: '.txt' });
    expect(listed.ok).toBe(true);
    expect(listed.result.map((e) => e.path)).toEqual(['notes/hello.txt', 'sub/nested/moved.txt']);
    expect((await filesBridge.stat(pluginId, { path: 'notes/hello.txt' })).result.isFile).toBe(
      true,
    );
    expect((await filesBridge.remove(pluginId, { path: 'sub', recursive: true })).result).toBe(
      true,
    );

    // 3. JSONL-движок: append, query (reverse/match/search/since), count, compact.
    const app1 = await filesBridge.jsonlAppend(pluginId, {
      path: 'history.jsonl',
      records: [
        { id: 'v1', author: '@alice', track: 'First', ts: 1000 },
        { id: 'v2', author: '@bob', track: 'Night Drive', ts: 2000 },
        { id: 'v1', author: '@alice', track: 'First Replayed', ts: 3000 },
        { id: 'v3', author: '@alice', track: 'Sunset', ts: 4000 },
      ],
    });
    expect(app1.ok).toBe(true);
    expect(app1.result.appended).toBe(4);

    // Добавляем битую строку — query должен пропустить её без сбоя.
    await filesBridge.append(pluginId, { path: 'history.jsonl', text: '{broken-json\n' });

    const qRev = await filesBridge.jsonlQuery(pluginId, {
      path: 'history.jsonl',
      reverse: true,
      offset: 1,
      limit: 2,
    });
    expect(qRev.ok).toBe(true);
    expect(qRev.result.total).toBe(4);
    expect(qRev.result.hasMore).toBe(true);
    expect(qRev.result.items.map((x) => x.track)).toEqual(['First Replayed', 'Night Drive']);

    const qMatch = await filesBridge.jsonlQuery(pluginId, {
      path: 'history.jsonl',
      match: { author: '@alice' },
      since: 2500,
      search: 'sunset',
      searchFields: ['track'],
    });
    expect(qMatch.result.items.map((x) => x.id)).toEqual(['v3']);
    expect(
      (
        await filesBridge.jsonlCount(pluginId, {
          path: 'history.jsonl',
          match: { author: '@alice' },
        })
      ).result,
    ).toBe(3);

    const compacted = await filesBridge.jsonlCompact(pluginId, {
      path: 'history.jsonl',
      dedupeBy: 'id',
      dedupeKeep: 'last',
    });
    expect(compacted.ok).toBe(true);
    expect(compacted.result.afterLines).toBe(3);
    const afterCompact = await filesBridge.jsonlQuery(pluginId, { path: 'history.jsonl' });
    expect(afterCompact.result.items.map((x) => x.track)).toEqual([
      'Night Drive',
      'First Replayed',
      'Sunset',
    ]);

    // 4. Безопасность: path traversal, Windows-имена, запрет расширений и симлинков.
    for (const badPath of [
      '../escape.txt',
      'a/../../escape.txt',
      'bad\\slash.txt',
      'C:\\win.txt',
      '/abs/path.txt',
      '~/home.txt',
      'CON.txt',
      '.octo-tmp-fake',
      'a/b/c/d/e/f/g/h/i/too-deep.txt',
    ]) {
      const res = await filesBridge.writeText(pluginId, { path: badPath, text: 'x' });
      expect(res.ok, `путь должен быть отклонён: ${badPath}`).toBe(false);
    }

    for (const badExt of ['drop.exe', 'run.sh', 'script.ps1', 'evil.js', 'link.desktop']) {
      const res = await filesBridge.writeText(pluginId, { path: badExt, text: 'x' });
      expect(res.ok, `расширение должно быть запрещено: ${badExt}`).toBe(false);
      expect(res.code).toBe('BLOCKED_EXTENSION');
    }

    // Симлинк-побег (файл и папка наружу).
    const outsideFile = path.join(tmp, 'secret-outside.txt');
    fs.writeFileSync(outsideFile, 'SECRET', 'utf8');
    const dataRoot = state.pluginDataDir(pluginId);
    fs.symlinkSync(outsideFile, path.join(dataRoot, 'leak.txt'));
    const symRead = await filesBridge.readText(pluginId, { path: 'leak.txt' });
    expect(symRead.ok).toBe(false);
    expect(symRead.code).toBe('SECURITY_ERROR');

    const outsideDir = path.join(tmp, 'outside-dir');
    fs.mkdirSync(outsideDir);
    fs.symlinkSync(outsideDir, path.join(dataRoot, 'linkdir'));
    const symWrite = await filesBridge.writeText(pluginId, { path: 'linkdir/pwn.txt', text: 'x' });
    expect(symWrite.ok).toBe(false);
    expect(symWrite.code).toBe('SECURITY_ERROR');

    // 5. Квота (переопределение maxFileBytes проверяем через writeText > лимита).
    const prevMax = LIMITS.filesMaxFileBytes;
    LIMITS.filesMaxFileBytes = 64;
    try {
      const tooBig = await filesBridge.writeText(pluginId, {
        path: 'big.txt',
        text: 'x'.repeat(100),
      });
      expect(tooBig.ok).toBe(false);
      expect(tooBig.code).toBe('QUOTA_EXCEEDED');
    } finally {
      LIMITS.filesMaxFileBytes = prevMax;
    }

    // 5b. Обходы расширений (пробел/точка на конце, NTFS ADS, .app бандл) и параллельная квота.
    for (const badPath of ['evil.sh ', 'evil.exe.', 'note.txt:evil.exe', 'bad.app/data.txt']) {
      const r = await filesBridge.writeText(pluginId, { path: badPath, text: 'x' });
      expect(r.ok, `путь ${badPath} должен блокироваться`).toBe(false);
    }

    const prevQuota = LIMITS.filesQuotaBytes;
    const beforeUsage = (await filesBridge.usage(pluginId)).result.bytes;
    LIMITS.filesQuotaBytes = beforeUsage + 80;
    try {
      const [w1, w2] = await Promise.all([
        filesBridge.writeText(pluginId, { path: 'race1.txt', text: 'a'.repeat(60) }),
        filesBridge.writeText(pluginId, { path: 'race2.txt', text: 'b'.repeat(60) }),
      ]);
      expect([w1.ok, w2.ok].filter(Boolean)).toHaveLength(1);
      expect([w1.code, w2.code]).toContain('QUOTA_EXCEEDED');
    } finally {
      LIMITS.filesQuotaBytes = prevQuota;
    }

    const usageBeforeClear = await filesBridge.usage(pluginId);
    expect(usageBeforeClear.result.files).toBeGreaterThan(0);
    await filesBridge.clear(pluginId);
    expect((await filesBridge.usage(pluginId)).result.files).toBe(0);
  } finally {
    if (prevUserData === undefined) delete process.env.OCTO_USER_DATA;
    else process.env.OCTO_USER_DATA = prevUserData;
    state.resetCacheForTests();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('unit: вынос octo.storage в plugins/.storage/<id>.json и миграция legacy', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-storage-split-'));
  const prevUserData = process.env.OCTO_USER_DATA;
  process.env.OCTO_USER_DATA = tmp;

  const state = require('../src/main/plugins/state');
  state.resetCacheForTests();

  try {
    const id = 'app.octo.legacy-mig';
    const migrated = state.readPluginStorage(id, { count: 42, history: ['a', 'b'] });
    expect(migrated).toEqual({ count: 42, history: ['a', 'b'] });
    expect(fs.existsSync(state.pluginStoragePath(id))).toBe(true);

    state.writePluginStorage(id, { count: 99 });
    expect(state.readPluginStorage(id)).toEqual({ count: 99 });
    expect(state.pluginStorageBytes(id)).toBeGreaterThan(5);

    fs.mkdirSync(state.pluginDir(id), { recursive: true });
    fs.mkdirSync(state.pluginDataDir(id), { recursive: true });
    fs.writeFileSync(path.join(state.pluginDataDir(id), 'log.txt'), 'hi');

    expect(state.removePluginDir(id)).toBe(true);
    expect(fs.existsSync(state.pluginStoragePath(id))).toBe(false);
    expect(fs.existsSync(state.pluginDataDir(id))).toBe(false);
  } finally {
    if (prevUserData === undefined) delete process.env.OCTO_USER_DATA;
    else process.env.OCTO_USER_DATA = prevUserData;
    state.resetCacheForTests();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('e2e: octo.files, octoPanel.files, octo.app.channel, живой отзыв прав и менеджер', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-files-'));
  const userData = path.join(tmp, 'userData');
  const devDir = path.join(tmp, 'dev-plugin');
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(devDir, { recursive: true });

  fs.writeFileSync(
    path.join(devDir, 'plugin.json'),
    JSON.stringify({
      id: 'app.octo.files-e2e',
      name: 'Files E2E Plugin',
      version: '1.0.0',
      apiVersion: 1,
      minAppVersion: '0.5.0',
      description: 'Тест файловой песочницы',
      author: { name: 'octo' },
      license: 'MIT',
      main: 'index.js',
      permissions: ['files', 'ui:window'],
    }),
  );

  fs.writeFileSync(
    path.join(devDir, 'panel.html'),
    `<!doctype html>
<html>
  <body>
    <div id="out">pending</div>
    <script src="panel.js"></script>
  </body>
</html>`,
  );

  fs.writeFileSync(
    path.join(devDir, 'panel.js'),
    `'use strict';
(async () => {
  const q = await window.octoPanel.files.jsonl.query('tracks.jsonl', { reverse: true, limit: 2 });
  const usage = await window.octoPanel.files.usage();
  document.getElementById('out').textContent = JSON.stringify({
    tracks: q.items.map((x) => x.track),
    files: usage.files,
  });
})();`,
  );

  fs.writeFileSync(
    path.join(devDir, 'index.js'),
    `'use strict';
octo.onActivate(async () => {
  await octo.files.writeJson('meta.json', { channel: octo.app.channel }, { gzip: true });
  await octo.files.jsonl.append('tracks.jsonl', [
    { track: 'Song One', ts: 1 },
    { track: 'Song Two', ts: 2 },
    { track: 'Song Three', ts: 3 },
  ]);
  const meta = await octo.files.readJson('meta.json', { gzip: 'auto' });
  await octo.storage.set('boot', { channel: meta.channel, appStateChannel: (await octo.app.getState()).channel });

  octo.commands.add({
    id: 'open-files-panel',
    title: 'Open Files Panel',
    run: () => octo.ui.window.open({ id: 'files', file: 'panel.html', title: 'Files' }),
  });

  octo.commands.add({
    id: 'check-files-access',
    title: 'Check Files Access',
    run: async () => {
      try {
        await octo.files.readText('meta.json');
        await octo.storage.set('accessResult', { ok: true });
      } catch (err) {
        await octo.storage.set('accessResult', { ok: false, code: err.code || '', msg: err.message });
      }
    },
  });
});`,
  );

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_PLUGIN_DEV_DIR: devDir,
      },
    });

    await app.firstWindow();
    const page = await waitForWindow(app, (w) => w.url().startsWith('file://'), 'main window');
    const hostWin = await waitForPluginHost(app, 'app.octo.files-e2e', { label: 'plugin host' });

    await expect
      .poll(() => hostWin.evaluate(() => window.octo.storage.get('boot')))
      .toEqual({ channel: 'stable', appStateChannel: 'stable' });

    // Открываем HTML-окно плагина и проверяем прямой доступ octoPanel.files.
    await page.evaluate(() => window.octo.cmd('plugin:app.octo.files-e2e:open-files-panel'));
    const panelWin = await waitForWindow(
      app,
      (w) => w.url().startsWith('octo-plugin://app.octo.files-e2e/panel.html'),
      'plugin panel',
    );
    await expect
      .poll(() => panelWin.locator('#out').textContent())
      .toBe(JSON.stringify({ tracks: ['Song Three', 'Song Two'], files: 2 }));

    // В менеджере плагинов отображается строка «Файлы плагина:» и кнопки.
    await page.evaluate(() => window.octo.cmd('plugins'));
    const manager = page.locator('#pluginsPanel');
    await expect(manager).toBeVisible();
    await expect(manager.locator('#pluginDetail')).toContainText('Файлы плагина:');
    await expect(manager.locator('[data-act="openPluginDataFolder"]')).toBeVisible();
    await expect(manager.locator('[data-act="clearPluginFiles"]')).toBeVisible();

    // Отзываем разрешение files в реальном времени — доступ сразу блокируется без удаления файлов.
    await manager.locator('[data-detail-tab="permissions"]').click();
    const filesSwitch = manager.locator('[data-perm-toggle][data-perm="files"]');
    await filesSwitch.click();
    await expect(filesSwitch).toHaveAttribute('aria-checked', 'false');

    await page.evaluate(() => window.octo.cmd('plugin:app.octo.files-e2e:check-files-access'));
    await expect
      .poll(() => hostWin.evaluate(() => window.octo.storage.get('accessResult')))
      .toMatchObject({ ok: false, code: 'PERMISSION_DENIED' });

    // Файлы в .data/<id> не потерялись при отзыве разрешения.
    expect(
      fs.existsSync(path.join(userData, 'plugins', '.data', 'app.octo.files-e2e', 'tracks.jsonl')),
    ).toBe(true);
  } finally {
    await app?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
