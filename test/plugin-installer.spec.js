'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { createZip } = require('../src/main/plugins/zip');

/**
 * Установщик проверяется без Electron: подменяем только файловые пути и
 * хранилище состояния, а распаковка, аудит, запись и проверка целостности —
 * настоящие.
 */

function rawManifest(version = '1.0.0') {
  return {
    id: 'app.octo.install-test',
    name: 'Install test',
    version,
    apiVersion: 1,
    minAppVersion: '0.5.0',
    description: 'Проверка установки',
    author: { name: 'octo' },
    license: 'MIT',
    main: 'index.js',
    permissions: ['page:css'],
    settings: [
      {
        key: 'greeting',
        type: 'string',
        title: 'Приветствие',
        default: 'Привет',
      },
    ],
  };
}

function packageBuffer(version = '1.0.0') {
  return createZip(
    new Map([
      ['plugin.json', JSON.stringify(rawManifest(version))],
      ['index.js', "octo.page.injectCSS('body { color: red; }');"],
      ['README.md', '# Test'],
    ]),
  );
}

test('установка, обновление с сохранением настроек, проверка и удаление', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-installer-'));
  const pluginsDir = path.join(root, 'plugins');
  const records = {};

  const state = require('../src/main/plugins/state');
  state.pluginsDir = () => pluginsDir;
  state.pluginDir = (id) => path.join(pluginsDir, id);
  state.versionsDir = (id) => path.join(pluginsDir, '.versions', id);
  state.ensureDirs = () => fs.mkdirSync(pluginsDir, { recursive: true });
  state.get = (id) => records[id] || null;
  state.stats = () => ({ installed: Object.keys(records).length, limit: 24 });
  state.set = (record) => {
    records[record.id] = record;
  };
  state.remove = (id) => {
    delete records[id];
    return true;
  };
  state.removePluginDir = (id) => {
    fs.rmSync(path.join(pluginsDir, id), { recursive: true, force: true });
    return true;
  };

  try {
    const installer = require('../src/main/plugins/installer');
    const id = 'app.octo.install-test';

    const inspection = installer.inspectPackage(packageBuffer('1.0.0'));
    expect(inspection.ok, inspection.error).toBe(true);

    const installed = installer.install(inspection, { source: 'file' });
    expect(installed.ok, installed.error).toBe(true);
    expect(records[id]).toBeTruthy();
    expect(records[id].enabled).toBe(true);
    expect(records[id].settings.greeting).toBe('Привет');

    const filesPath = path.join(pluginsDir, id);
    expect(fs.existsSync(path.join(filesPath, 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(filesPath, 'plugin.json'))).toBe(true);
    expect(installer.verifyInstalled(records[id]).ok).toBe(true);

    // Обновление сохраняет настройки, хранилище и включённость.
    records[id].settings.greeting = 'Своё приветствие';
    records[id].storage = { counter: 3 };
    const update = installer.inspectPackage(packageBuffer('1.0.1'));
    expect(update.ok, update.error).toBe(true);
    const updated = installer.install(update, { source: 'file' });
    expect(updated.ok, updated.error).toBe(true);
    expect(records[id].version).toBe('1.0.1');
    expect(records[id].enabled).toBe(true);
    expect(records[id].settings.greeting).toBe('Своё приветствие');
    expect(records[id].storage.counter).toBe(3);
    expect(records[id].history.map((item) => item.version)).toContain('1.0.0');

    // Откат возвращает старые файлы, сохраняя данные плагина.
    const rolled = installer.rollback(id, '1.0.0');
    expect(rolled.ok, rolled.error).toBe(true);
    expect(records[id].version).toBe('1.0.0');
    expect(records[id].settings.greeting).toBe('Своё приветствие');
    expect(records[id].storage.counter).toBe(3);
    expect(records[id].history.map((item) => item.version)).toContain('1.0.1');
    expect(installer.verifyInstalled(records[id]).ok).toBe(true);

    // Ручная правка файла не блокирует запуск; блокируется только отсутствие точки входа.
    fs.appendFileSync(path.join(filesPath, 'index.js'), '\n// edited\n');
    expect(installer.verifyInstalled(records[id]).ok).toBe(true);
    fs.rmSync(path.join(filesPath, 'index.js'));
    const missing = installer.verifyInstalled(records[id]);
    expect(missing.ok).toBe(false);
    expect(missing.reason).toBe('missing-file');

    installer.remove(id);
    expect(records[id]).toBeUndefined();
    expect(fs.existsSync(filesPath)).toBe(false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function trustManifest({ version = '1.0.0', author = 'octo', permissions = ['page:css'], hosts }) {
  return {
    ...rawManifest(version),
    author: { name: author },
    permissions,
    ...(hosts ? { networkHosts: hosts } : {}),
  };
}

function trustPackage(manifest, privateKey) {
  const files = new Map([
    ['plugin.json', Buffer.from(JSON.stringify(manifest))],
    ['index.js', Buffer.from("octo.page.injectCSS('body { color: red; }');")],
  ]);
  if (privateKey) {
    const { SIGNATURE_FILE, createSignatureManifest } = require('../src/main/plugins/signature');
    files.set(
      SIGNATURE_FILE,
      Buffer.from(
        createSignatureManifest(privateKey, {
          id: manifest.id,
          version: manifest.version,
          files,
        }),
      ),
    );
  }
  return createZip(files);
}

test('обновление файлом сохраняет настройки, хранилище, секреты и переопределённые права', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-update-persist-'));
  const pluginsDir = path.join(root, 'plugins');
  const records = {};

  const state = require('../src/main/plugins/state');
  state.pluginsDir = () => pluginsDir;
  state.pluginDir = (id) => path.join(pluginsDir, id);
  state.versionsDir = (id) => path.join(pluginsDir, '.versions', id);
  state.ensureDirs = () => fs.mkdirSync(pluginsDir, { recursive: true });
  state.get = (id) => records[id] || null;
  state.stats = () => ({ installed: Object.keys(records).length, limit: 24 });
  state.set = (record) => {
    records[record.id] = record;
  };

  try {
    const installer = require('../src/main/plugins/installer');
    const id = 'app.octo.install-test';
    const inspect = (manifest) => {
      const result = installer.inspectPackage(trustPackage(manifest));
      expect(result.ok, result.error).toBe(true);
      return result;
    };

    expect(installer.install(inspect(trustManifest({})), { source: 'file' }).ok).toBe(true);
    records[id].settings.greeting = 'Своё';
    records[id].storage = { counter: 7 };
    records[id].secrets = { token: 'encrypted' };
    records[id].permissionOverrides = { 'page:css': false, clipboard: true };
    records[id].permissions = ['clipboard'];

    // Обновление от любого автора без подписи сохраняет данные и пользовательские права.
    const next = inspect(
      trustManifest({
        version: '1.1.0',
        author: 'other-author',
        permissions: ['page:css', 'network'],
        hosts: ['api.example.com'],
      }),
    );
    const result = installer.install(next, { source: 'file' });
    expect(result.ok, result.error).toBe(true);
    expect(result.dataKept).toBe(true);
    expect(records[id].storage.counter).toBe(7);
    expect(records[id].secrets.token).toBe('encrypted');
    expect(records[id].settings.greeting).toBe('Своё');
    expect(records[id].permissionOverrides).toEqual({ 'page:css': false, clipboard: true });
    expect(records[id].permissions).toEqual(['network', 'clipboard']);

    // Откат восстанавливает метаданные версии и сохраняет данные и переопределения.
    const v3 = inspect({
      ...trustManifest({ version: '3.0.0' }),
      name: 'Renamed v3',
      description: 'New desc',
    });
    expect(installer.install(v3, { source: 'file' }).ok).toBe(true);
    expect(records[id].name).toBe('Renamed v3');
    expect(records[id].description).toBe('New desc');
    expect(installer.rollback(id, '1.1.0').ok).toBe(true);
    expect(records[id].name).toBe('Install test');
    expect(records[id].storage.counter).toBe(7);
    expect(records[id].permissions).toEqual(['network', 'clipboard']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('каталог проверяет подпись релиза с id плагина', () => {
  const crypto = require('node:crypto');
  const registry = require('../src/main/plugins/registry');
  const { PUBLIC_KEYS } = require('../src/main/plugins/plugin-trust');

  const keypair = crypto.generateKeyPairSync('ed25519');
  const pem = keypair.publicKey.export({ type: 'spki', format: 'pem' });
  const id = 'app.octo.registry-signed';
  const version = '1.2.3';
  const sha256 = 'a'.repeat(64);
  const signature = crypto
    .sign(null, Buffer.from(`octo-plugin-v1\n${id}\n${version}\n${sha256}`), keypair.privateKey)
    .toString('base64');

  PUBLIC_KEYS.push(pem);
  try {
    const normalized = registry.normalizeRegistry({
      schema: 1,
      plugins: [
        {
          id,
          name: 'Signed Plugin',
          releases: [
            {
              version,
              sha256,
              signature,
              download: 'https://example.com/signed.octoplugin',
            },
          ],
        },
      ],
    });
    expect(normalized.plugins).toHaveLength(1);
    expect(normalized.plugins[0].verified).toBe(true);
  } finally {
    PUBLIC_KEYS.pop();
  }
});

test('кэш состояния плагинов возвращает копии и реагирует на внешнюю запись', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-plugin-state-'));
  const stateId = require.resolve('../src/main/plugins/state');
  const prevModule = require.cache[stateId];
  delete require.cache[stateId];
  const freshState = require(stateId);
  const file = path.join(root, 'plugins-state.json');
  freshState.statePath = () => file;
  freshState.resetCacheForTests();

  try {
    freshState.set({ id: 'app.octo.cached', version: '1.0.0', enabled: true, settings: { a: 1 } });

    const snapshot = freshState.read();
    snapshot.plugins['app.octo.cached'].version = '9.9.9';
    snapshot.settings.autoUpdate = false;

    // Мутация возвращённого снимка не портит кэш.
    expect(freshState.get('app.octo.cached').version).toBe('1.0.0');
    expect(freshState.getSettings().autoUpdate).toBe(true);
    expect(freshState.stats().installed).toBe(1);

    freshState.patch('app.octo.cached', { enabled: false });
    expect(freshState.get('app.octo.cached').enabled).toBe(false);

    // Внешняя запись с другим размером файла сбрасывает stat-кэш.
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    onDisk.plugins['app.octo.cached'].version = '2.0.0-external';
    fs.writeFileSync(file, JSON.stringify(onDisk, null, 2));
    expect(freshState.get('app.octo.cached').version).toBe('2.0.0-external');

    expect(freshState.remove('app.octo.cached')).toBe(true);
    expect(freshState.list()).toEqual([]);
  } finally {
    freshState.resetCacheForTests();
    if (prevModule) require.cache[stateId] = prevModule;
    else delete require.cache[stateId];
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('каталог: find(id, registryUrl) не путает плагин с тем же id из другого каталога', () => {
  const reg = require('../src/main/plugins/registry');
  const state = require('../src/main/plugins/state');
  const origReadCache = state.readRegistryCache;

  const makeEntry = (author, version, url) => ({
    id: 'app.octo.shared',
    name: `Shared ${author}`,
    author,
    registryUrl: url,
    releases: [
      {
        version,
        download: `https://example.com/${author}-${version}.octoplugin`,
        sha256: 'b'.repeat(64),
      },
    ],
  });

  const u1 = 'https://official.example/registry.json';
  const u2 = 'https://mirror.example/registry.json';
  state.readRegistryCache = () => ({
    schema: 1,
    updatedAt: '2026-01-01T00:00:00Z',
    fetchedAt: Date.now(),
    plugins: [makeEntry('official', '1.0.0', u1)],
    byCatalog: {
      [u1]: [makeEntry('official', '1.0.0', u1)],
      [u2]: [makeEntry('mirror', '9.9.9', u2)],
    },
  });

  try {
    reg.reset();
    expect(reg.find('app.octo.shared', u1)?.latest?.version).toBe('1.0.0');
    expect(reg.find('app.octo.shared', u2)?.latest?.version).toBe('9.9.9');
    expect(reg.find('app.octo.shared', 'https://other.example/registry.json')).toBeNull();
  } finally {
    state.readRegistryCache = origReadCache;
    reg.reset();
  }
});

test('установщик: блокирует исполняемые/служебные пути, поддельные подписи, NUL в превью и чистит keepData=false', () => {
  const crypto = require('node:crypto');
  const installer = require('../src/main/plugins/installer');
  const { createSignatureManifest } = require('../src/main/plugins/signature');

  // 1. Запрещённые расширения и служебные пути отклоняются.
  for (const extraName of ['dropper.sh', 'bin/run.exe', '__data/hack.txt', '__octo_ui.css']) {
    const buf = createZip(
      new Map([
        ['plugin.json', JSON.stringify(rawManifest('1.0.0'))],
        ['index.js', 'octo.log("hi");'],
        [extraName, 'bad'],
      ]),
    );
    const res = installer.inspectPackage(buf);
    expect(res.ok, `${extraName} должен быть отклонён`).toBe(false);
  }

  // 2. Поддельная встроенная подпись OCTO-SIGNATURE.json отклоняется.
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const signedMap = new Map([
    ['plugin.json', Buffer.from(JSON.stringify(rawManifest('1.0.0')))],
    ['index.js', Buffer.from('octo.log("orig");')],
  ]);
  const sigJson = createSignatureManifest(privPem, {
    id: 'app.octo.install-test',
    version: '1.0.0',
    files: signedMap,
  });
  signedMap.set('OCTO-SIGNATURE.json', Buffer.from(sigJson, 'utf8'));
  signedMap.set('index.js', Buffer.from('octo.log("tampered");'));
  const tamperedRes = installer.inspectPackage(createZip(signedMap));
  expect(tamperedRes.ok).toBe(false);

  // 3. Превью исходников не пропускает файлы с NUL-байтом, заменяя \0 на \uFFFD.
  const nulZip = createZip(
    new Map([
      ['plugin.json', JSON.stringify(rawManifest('1.0.0'))],
      ['index.js', Buffer.from('octo.log("a\0b");', 'utf8')],
    ]),
  );
  const nulInspection = installer.inspectPackage(nulZip);
  expect(nulInspection.ok, nulInspection.error).toBe(true);
  const preview = installer.preview(nulInspection);
  const idxPreview = preview.sourceFiles.find((s) => s.path === 'index.js');
  expect(idxPreview).toBeTruthy();
  expect(idxPreview.content).toContain('\uFFFD');
  expect(idxPreview.content).not.toContain('\0');

  // 4. keepData: false очищает plugins/.storage/<id>.json и plugins/.data/<id>/.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-keepdata-'));
  const prevUserData = process.env.OCTO_USER_DATA;
  process.env.OCTO_USER_DATA = root;
  const statePath = require.resolve('../src/main/plugins/state');
  const instPath = require.resolve('../src/main/plugins/installer');
  const prevStateMod = require.cache[statePath];
  const prevInstMod = require.cache[instPath];
  delete require.cache[statePath];
  delete require.cache[instPath];
  try {
    const freshState = require('../src/main/plugins/state');
    const freshInstaller = require('../src/main/plugins/installer');
    freshState.resetCacheForTests();
    const id = 'app.octo.install-test';

    const i1 = freshInstaller.inspectPackage(packageBuffer('1.0.0'));
    expect(freshInstaller.install(i1, { source: 'file' }).ok).toBe(true);
    freshState.writePluginStorage(id, { secretNote: 'old' });
    fs.mkdirSync(freshState.pluginDataDir(id), { recursive: true });
    fs.writeFileSync(path.join(freshState.pluginDataDir(id), 'cache.txt'), 'old');
    expect(fs.existsSync(freshState.pluginStoragePath(id))).toBe(true);
    expect(fs.existsSync(freshState.pluginDataDir(id))).toBe(true);

    const i2 = freshInstaller.inspectPackage(packageBuffer('2.0.0'));
    expect(freshInstaller.install(i2, { source: 'file', keepData: false }).ok).toBe(true);
    expect(fs.existsSync(freshState.pluginStoragePath(id))).toBe(false);
    expect(fs.existsSync(freshState.pluginDataDir(id))).toBe(false);
  } finally {
    if (prevUserData === undefined) delete process.env.OCTO_USER_DATA;
    else process.env.OCTO_USER_DATA = prevUserData;
    if (prevStateMod) require.cache[statePath] = prevStateMod;
    else delete require.cache[statePath];
    if (prevInstMod) require.cache[instPath] = prevInstMod;
    else delete require.cache[instPath];
    fs.rmSync(root, { recursive: true, force: true });
  }
});
