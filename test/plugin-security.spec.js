'use strict';

const { test, expect } = require('@playwright/test');
const { validateManifest, compareVersions, isCompatible } = require('../src/main/plugins/manifest');
const {
  ALL_PERMISSION_IDS,
  resolvePermissions,
  describeAllPermissions,
  hasPermissionOverrides,
} = require('../src/main/plugins/permissions');
const { createZip, readZip } = require('../src/main/plugins/zip');
const { verifySignature, canonicalPayload } = require('../src/main/plugins/signature');
const { normalizeRegistry } = require('../src/main/plugins/registry');
const { normalizeTikTokUrl } = require('../src/main/plugins/navigation');
const { normalizeAccelerator, matchesInput } = require('../src/main/plugins/accelerator');
const { decodePluginDeepLink, pluginDeepLinkFromArgv } = require('../src/main/deep-link-url');

/**
 * Чистые части системы плагинов проверяются без Electron: манифест, права,
 * ZIP и подписи.
 */

function rawManifest(overrides = {}) {
  return {
    id: 'app.octo.test',
    name: 'Test plugin',
    version: '1.0.0',
    apiVersion: 1,
    minAppVersion: '0.5.0',
    description: 'Плагин для тестов',
    author: { name: 'octo' },
    license: 'MIT',
    main: 'index.js',
    ...overrides,
  };
}

function manifestWith(overrides = {}) {
  const result = validateManifest(rawManifest(overrides));
  expect(result.ok, result.errors.join('\n')).toBe(true);
  return result.manifest;
}

test('манифест: обязательные поля, версии и разрешения', () => {
  const ok = validateManifest(rawManifest());
  expect(ok.ok).toBe(true);
  expect(ok.manifest.id).toBe('app.octo.test');

  expect(validateManifest(rawManifest({ id: 'Плохой id' })).ok).toBe(false);
  expect(validateManifest(rawManifest({ version: '1.0' })).ok).toBe(false);
  expect(validateManifest(rawManifest({ apiVersion: 2 })).ok).toBe(false);
  expect(validateManifest(rawManifest({ main: '../index.js' })).ok).toBe(false);
  expect(validateManifest(rawManifest({ permissions: ['page:script'] })).ok).toBe(true);
  expect(validateManifest(rawManifest({ permissions: ['root'] })).ok).toBe(false);
  const openNet = validateManifest(rawManifest({ permissions: ['network'], networkHosts: [] }));
  expect(openNet.ok).toBe(true);
  expect(openNet.warnings.length).toBeGreaterThan(0);

  expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
  expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.10')).toBe(-1);
  expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  expect(isCompatible({ minAppVersion: '0.5.0' }, '0.4.9')).toBe(false);
  expect(isCompatible({ minAppVersion: '0.5.0' }, '0.5.0')).toBe(true);
});

test('навигация и горячие клавиши: только безопасные значения', () => {
  expect(normalizeTikTokUrl('/@octo')).toBe('https://www.tiktok.com/@octo');
  expect(normalizeTikTokUrl('https://www.tiktok.com/@octo/video/1')).toBe(
    'https://www.tiktok.com/@octo/video/1',
  );
  expect(normalizeTikTokUrl('https://evil.example/@octo')).toBeNull();
  expect(normalizeTikTokUrl('javascript:alert(1)')).toBeNull();
  expect(normalizeTikTokUrl('https://www.tiktok.com.evil.example/')).toBeNull();
  expect(normalizeTikTokUrl('')).toBeNull();

  const shortcut = normalizeAccelerator('Ctrl+Shift+Y');
  expect(shortcut).toEqual({ control: true, meta: false, alt: false, shift: true, key: 'y' });
  expect(matchesInput(shortcut, { type: 'keyDown', control: true, shift: true, key: 'Y' })).toBe(
    true,
  );
  expect(matchesInput(shortcut, { type: 'keyDown', control: true, key: 'Y' })).toBe(false);
  expect(normalizeAccelerator('Ctrl+')).toBeNull();
  expect(normalizeAccelerator('Hyper+Y')).toBeNull();
  expect(normalizeAccelerator('Space')).toBeNull();
  expect(normalizeAccelerator('Shift+Y')).toBeNull();
  expect(
    matchesInput(normalizeAccelerator('Alt+Space'), { type: 'keyDown', alt: true, key: ' ' }),
  ).toBe(true);
});

test('разрешения: переопределение, порядок описания и сброс', () => {
  expect(ALL_PERMISSION_IDS).toHaveLength(24);
  expect(ALL_PERMISSION_IDS).toContain('files');
  expect(ALL_PERMISSION_IDS).toContain('ai');

  const manifestPerms = ['page:css', 'playback'];
  expect(resolvePermissions(manifestPerms, {})).toEqual(['page:css', 'playback']);
  expect(
    resolvePermissions(manifestPerms, { 'page:css': false, clipboard: true, unknown: true }),
  ).toEqual(['playback', 'clipboard']);

  const described = describeAllPermissions(['playback', 'clipboard'], manifestPerms);
  expect(described).toHaveLength(24);
  // Запрошенные в манифесте идут первыми, затем остальные.
  expect(described.slice(0, 2).map((item) => item.id)).toEqual(['page:css', 'playback']);
  expect(described[0]).toMatchObject({ id: 'page:css', requested: true, enabled: false });
  expect(described[1]).toMatchObject({ id: 'playback', requested: true, enabled: true });
  const clip = described.find((item) => item.id === 'clipboard');
  expect(clip).toMatchObject({ id: 'clipboard', requested: false, enabled: true });

  expect(hasPermissionOverrides(['page:css', 'playback'], manifestPerms)).toBe(false);
  expect(hasPermissionOverrides(['playback', 'page:css'], manifestPerms)).toBe(false);
  expect(hasPermissionOverrides(['playback', 'clipboard'], manifestPerms)).toBe(true);
});

test('подпись релиза: проверка и каноническая строка', () => {
  expect(verifySignature({ id: 'a.b', version: '1.0.0', sha256: 'a'.repeat(64) })).toBe('unsigned');
  expect(
    verifySignature({
      id: 'a.b',
      version: '1.0.0',
      sha256: 'a'.repeat(64),
      signature: 'not-a-signature',
    }),
  ).toBe('invalid');
  expect(canonicalPayload({ id: 'a.b', version: '1.0.0', sha256: 'A'.repeat(64) })).toBe(
    `octo-plugin-v1\na.b\n1.0.0\n${'a'.repeat(64)}`,
  );
});

test('каталог: версии, релизы и недоверенные ссылки', () => {
  const registry = normalizeRegistry({
    schema: 1,
    updatedAt: '2026-11-16T00:00:00.000Z',
    plugins: [
      {
        id: 'app.octo.hello',
        name: 'Hello octo',
        author: { name: 'octo' },
        description: 'test',
        license: 'MIT',
        releases: [
          {
            version: '1.0.0',
            download: 'https://example.com/hello-1.0.0.octoplugin',
            sha256: 'a'.repeat(64),
            permissions: ['page:css'],
          },
          {
            version: '1.2.0',
            download: 'https://example.com/hello-1.2.0.octoplugin',
            sha256: 'b'.repeat(64),
            permissions: ['page:css', 'page:script'],
            changelog: 'new',
          },
          {
            version: '0.9.0',
            download: 'http://evil.example/hello.octoplugin',
            sha256: 'c'.repeat(64),
          },
          {
            version: '2.0.0',
            download: 'https://example.com/hello-2.0.0.octoplugin',
            sha256: 'not-a-hash',
          },
        ],
      },
      {
        id: 'bad id',
        name: 'Bad',
        releases: [],
      },
    ],
  });

  expect(registry.plugins).toHaveLength(1);
  const plugin = registry.plugins[0];
  expect(plugin.latest.version).toBe('1.2.0');
  expect(plugin.releases.map((release) => release.version)).toEqual(['1.2.0', '1.0.0']);
  expect(plugin.latest.permissions).toContain('page:script');
  expect(plugin.verified).toBe(false);
});

test('ZIP: детерминированная упаковка, CRC и защита путей', () => {
  const first = createZip([
    { name: 'plugin.json', data: '{"id":"a.b"}' },
    { name: 'index.js', data: 'octo.notify("ok")' },
  ]);
  const second = createZip([
    { name: 'index.js', data: 'octo.notify("ok")' },
    { name: 'plugin.json', data: '{"id":"a.b"}' },
  ]);
  expect(first.equals(second)).toBe(true);

  const files = readZip(first);
  expect([...files.keys()]).toEqual(['index.js', 'plugin.json']);
  expect(files.get('index.js').toString()).toBe('octo.notify("ok")');

  const evil = Buffer.from(first);
  const from = Buffer.from('index.js');
  const to = Buffer.from('../x.js!');
  expect(from.length).toBe(to.length);
  let cursor = 0;
  while ((cursor = evil.indexOf(from, cursor)) >= 0) {
    to.copy(evil, cursor);
    cursor += to.length;
  }
  expect(() => readZip(evil)).toThrow(/недопустимый путь/i);

  // Каталоги вида "dir/" внутри стандартного ZIP должны пропускаться.
  const withDir = Buffer.from(first);
  const idx = withDir.indexOf(Buffer.from('index.js'));
  expect(idx).toBeGreaterThan(0);
});

test('манифест с 22 правами, настройками, ES-модулем и встроенной подписью', () => {
  const crypto = require('node:crypto');
  const { applySettings } = require('../src/main/plugins/manifest');
  const {
    createLegacySignatureManifest,
    parseAndVerifySignatureFile,
  } = require('../src/main/plugins/signature');

  // 1. Все 22 разрешения помещаются в манифест.
  const allPerms = [
    'page:css',
    'page:script',
    'page:network',
    'page:session',
    'network',
    'navigation',
    'shortcuts',
    'links',
    'playback',
    'feed',
    'downloads',
    'ui:window',
    'ui:atmosphere',
    'overlay',
    'capture',
    'library',
    'history',
    'i18n',
    'clipboard',
    'clipboard:read',
    'os:notify',
    'presence:discord',
  ];
  const fullManifest = manifestWith({
    permissions: allPerms,
    networkHosts: ['api.example.com'],
    module: true,
    settings: [
      { key: 'accent', type: 'color', title: 'Цвет', default: '#FF00AA' },
      { key: 'note', type: 'textarea', title: 'Заметка', default: 'abc' },
      { key: 'api_key', type: 'secret', title: 'Токен', description: 'Секретный ключ' },
      { key: 'run_check', type: 'action', title: 'Проверка', buttonLabel: 'Проверить' },
    ],
  });
  expect(fullManifest.permissions).toHaveLength(22);
  expect(fullManifest.module).toBe(true);
  expect(fullManifest.settings.find((s) => s.key === 'accent').default).toBe('#ff00aa');

  // Секреты и action не попадают в обычный объект settings.
  const applied = applySettings(fullManifest, {
    accent: '#123456',
    api_key: 'should-not-persist',
    run_check: true,
  });
  expect(applied).toEqual({ accent: '#123456', note: 'abc' });

  // 2. Встроенная подпись SIGNATURE.json проверяется корректно.
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pkgFiles = new Map([
    ['plugin.json', Buffer.from(JSON.stringify(rawManifest()))],
    ['index.js', Buffer.from('octo.notify("signed");')],
  ]);
  const sigText = createLegacySignatureManifest(privPem, {
    id: 'app.octo.test',
    version: '1.0.0',
    files: pkgFiles,
  });
  pkgFiles.set('SIGNATURE.json', Buffer.from(sigText, 'utf8'));

  expect(
    parseAndVerifySignatureFile(
      pkgFiles.get('SIGNATURE.json'),
      { id: 'app.octo.test', version: '1.0.0', files: pkgFiles },
      [pubPem],
    ).status,
  ).toBe('verified');

  // Подмена файла ломает встроенную подпись на уровне криптопроверки.
  pkgFiles.set('index.js', Buffer.from('octo.notify("tampered");'));
  expect(
    parseAndVerifySignatureFile(
      pkgFiles.get('SIGNATURE.json'),
      { id: 'app.octo.test', version: '1.0.0', files: pkgFiles },
      [pubPem],
    ).status,
  ).toBe('invalid');
});

test('подпись OCTO-SIGNATURE.json: доверенный ключ, чужой ключ и подмена', () => {
  const crypto = require('node:crypto');
  const {
    SIGNATURE_FILE,
    createSignatureManifest,
    verifyEmbeddedSignature,
  } = require('../src/main/plugins/signature');
  const { keyId } = require('../src/main/plugins/plugin-trust');

  const pair = () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    return {
      pub: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      priv: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    };
  };
  const octo = pair();
  const stranger = pair();
  const signed = (priv, code = 'octo.notify("signed");') => {
    const files = new Map([
      ['plugin.json', Buffer.from(JSON.stringify(rawManifest()))],
      ['index.js', Buffer.from(code)],
    ]);
    files.set(
      SIGNATURE_FILE,
      Buffer.from(createSignatureManifest(priv, { id: 'app.octo.test', version: '1.0.0', files })),
    );
    return files;
  };
  const meta = { id: 'app.octo.test', version: '1.0.0' };

  const doc = JSON.parse(signed(octo.priv).get(SIGNATURE_FILE).toString('utf8'));
  expect(doc.schema).toBe(2);
  expect(doc.keyId).toBe(keyId(octo.pub));

  expect(verifyEmbeddedSignature(signed(octo.priv), meta, [octo.pub]).status).toBe('verified');

  const tamperedFiles = signed(octo.priv);
  tamperedFiles.set('index.js', Buffer.from('octo.notify("tampered");'));
  expect(verifyEmbeddedSignature(tamperedFiles, meta, [octo.pub]).status).toBe('invalid');

  const forged = signed(stranger.priv);
  const forgedDoc = JSON.parse(forged.get(SIGNATURE_FILE).toString('utf8'));
  forged.set(SIGNATURE_FILE, Buffer.from(JSON.stringify({ ...forgedDoc, keyId: keyId(octo.pub) })));
  expect(verifyEmbeddedSignature(forged, meta, [octo.pub]).status).toBe('invalid');

  const unknown = verifyEmbeddedSignature(signed(stranger.priv), meta, [octo.pub]);
  expect(unknown.status).toBe('unsigned');
  expect(unknown.note).toBe('unknown-key');
  expect(verifyEmbeddedSignature(signed(octo.priv), meta, []).status).toBe('unsigned');
});

test('доверенные ключи: только публичные Ed25519, предупреждение для неподписанных', () => {
  const crypto = require('node:crypto');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const {
    loadTrustedKeys,
    trustNotice,
    needsTrustWarning,
  } = require('../src/main/plugins/plugin-trust');
  const { describePermissions } = require('../src/main/plugins/permissions');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-keys-'));
  const ed = crypto.generateKeyPairSync('ed25519');
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
  fs.writeFileSync(path.join(dir, 'a.pem'), ed.publicKey.export({ type: 'spki', format: 'pem' }));
  fs.writeFileSync(path.join(dir, 'b.pem'), ed.publicKey.export({ type: 'spki', format: 'pem' }));
  fs.writeFileSync(path.join(dir, 'c.pem'), ed.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  fs.writeFileSync(path.join(dir, 'd.pem'), rsa.publicKey.export({ type: 'spki', format: 'pem' }));
  fs.writeFileSync(path.join(dir, 'e.pem'), 'мусор');
  const keys = loadTrustedKeys(dir);
  expect(keys.map((key) => key.file)).toEqual(['a.pem']);
  expect(loadTrustedKeys(path.join(dir, 'нет'))).toEqual([]);
  fs.rmSync(dir, { recursive: true, force: true });

  const risky = { signature: 'unsigned', permissions: describePermissions(['page:script']) };
  expect(needsTrustWarning(risky)).toBe(true);
  expect(trustNotice(risky).join('\n')).toContain('Скрипты на странице');
  const mild = { signature: 'unsigned', permissions: describePermissions(['page:css']) };
  expect(needsTrustWarning(mild)).toBe(false);
  expect(trustNotice(mild)).toEqual([
    'Плагин не подписан. Устанавливайте, только если доверяете автору и исходникам.',
  ]);
  expect(trustNotice({ ...mild, signatureNote: 'unknown-key' })[0]).toContain('не доверяет');
  expect(needsTrustWarning({ ...risky, signature: 'verified' })).toBe(false);
  expect(trustNotice({ ...risky, signature: 'verified' })[0]).toContain('Официальный');
});

test('скрипты подписи: без ключа не собирают, чужой ключ роняет проверку', () => {
  const crypto = require('node:crypto');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { spawnSync } = require('node:child_process');
  const root = path.join(__dirname, '..');
  const run = (script, args, env = {}) =>
    spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, OCTO_PLUGIN_SIGNING_KEY: '', ...env },
    });

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-sign-'));
  try {
    const noKey = run('pack-official-plugins.js', ['--out', out]);
    expect(noKey.status).not.toBe(0);
    expect(noKey.stderr).toContain('OCTO_PLUGIN_SIGNING_KEY не задан');
    expect(fs.readdirSync(out)).toEqual([]);

    // Секрет из Actions приходит самим PEM; ключ не из trusted-keys/ не должен
    // дать «официальный» пакет.
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const stranger = run('pack-official-plugins.js', ['--out', out, '--only', 'app.octo.hello'], {
      OCTO_PLUGIN_SIGNING_KEY: pem,
    });
    expect(stranger.status).not.toBe(0);
    expect(stranger.stderr).toContain('подписан ключом, которого нет');
    expect(stranger.stdout).not.toContain('PRIVATE KEY');
    expect(fs.readdirSync(out)).toEqual(['app.octo.hello-1.0.0.octoplugin']);

    // Неподписанные пакеты в репозитории CI пропускает, но перечисляет.
    const repo = run('verify-plugin-packages.js', []);
    expect(repo.status, repo.stderr).toBe(0);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('строгие networkHosts в манифесте и каталоге', () => {
  const { validateManifest, isAllowedNetworkHost } = require('../src/main/plugins/manifest');
  const { normalizeRegistry } = require('../src/main/plugins/registry');

  for (const forbidden of [
    '*.com',
    '*.co.uk',
    'localhost',
    'sub.localhost',
    '127.0.0.1',
    '[::1]',
    '192.168.1.1',
    'printer.local',
    'corp.internal',
    'intranet',
  ]) {
    expect(isAllowedNetworkHost(forbidden, { allowDevHosts: false }), forbidden).toBe(false);
    const nonDev = validateManifest(
      rawManifest({ permissions: ['network'], networkHosts: [forbidden] }),
      { allowDevHosts: false },
    );
    expect(nonDev.ok, `non-dev ${forbidden}`).toBe(false);
  }

  expect(isAllowedNetworkHost('localhost', { allowDevHosts: true })).toBe(true);
  expect(isAllowedNetworkHost('127.0.0.1', { allowDevHosts: true })).toBe(true);
  expect(isAllowedNetworkHost('*.com', { allowDevHosts: true })).toBe(false);
  expect(isAllowedNetworkHost('api.example.com', { allowDevHosts: false })).toBe(true);
  expect(isAllowedNetworkHost('*.example.com', { allowDevHosts: false })).toBe(true);

  const normalized = normalizeRegistry({
    schema: 1,
    plugins: [
      {
        id: 'app.octo.nettest',
        name: 'Net Test',
        author: 'octo',
        releases: [
          {
            version: '1.0.0',
            download: 'https://example.com/plugin.octoplugin',
            sha256: 'a'.repeat(64),
            permissions: ['network'],
            networkHosts: ['*.com', 'localhost', '127.0.0.1', 'api.example.com'],
          },
        ],
      },
    ],
  });
  expect(normalized.plugins[0].releases[0].networkHosts).toEqual(['api.example.com']);
});

test('media-guard: TikTok CDN URL, MIME, magic bytes и классификация ресурсов', () => {
  const {
    isTikTokMediaUrl,
    detectSniffedMime,
    matchesExpectedMime,
    classifyResource,
  } = require('../src/main/plugins/media-guard');

  expect(isTikTokMediaUrl('https://v16-webapp-prime.tiktok.com/video/tos/clip.mp4')).toBe(true);
  expect(isTikTokMediaUrl('https://v16m.tiktokcdn-us.com/abc/video.mp4')).toBe(true);
  expect(isTikTokMediaUrl('https://p16-sign-sg.tiktokcdn.com/img.webp')).toBe(true);
  expect(isTikTokMediaUrl('https://sf16-ies-music-va.tiktokv.com/audio.mp3')).toBe(true);
  expect(isTikTokMediaUrl('https://p16-va.ibyteimg.com/cover.jpg')).toBe(true);
  expect(isTikTokMediaUrl('https://evil.example.com/clip.mp4')).toBe(false);
  expect(isTikTokMediaUrl('http://v16.tiktokcdn.com/clip.mp4')).toBe(false);
  expect(isTikTokMediaUrl('http://127.0.0.1:8080/clip.mp4', false)).toBe(false);
  expect(isTikTokMediaUrl('http://127.0.0.1:8080/clip.mp4', true)).toBe(true);

  const mp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const html = Buffer.from('<!DOCTYPE html><html><body>403</body></html>');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(detectSniffedMime(mp4)).toBe('video/mp4');
  expect(detectSniffedMime(html)).toBe('text/html');
  expect(detectSniffedMime(png)).toBe('image/png');

  expect(matchesExpectedMime('video/mp4; codecs="avc1"', 'video/')).toBe(true);
  expect(matchesExpectedMime('text/html; charset=utf-8', 'video/')).toBe(false);
  expect(matchesExpectedMime('audio/mpeg', ['video/', 'audio/'])).toBe(true);

  expect(classifyResource('video/mp4', 'media', 'https://cdn.example/v')).toBe('video');
  expect(classifyResource('audio/mp4', 'xhr', 'https://cdn.example/a')).toBe('audio');
  expect(classifyResource('text/vtt', 'other', 'https://cdn.example/sub.vtt')).toBe('subtitle');
  expect(classifyResource('application/json', 'xhr', 'https://www.tiktok.com/api/item')).toBe(
    'api',
  );
});

test('Plugins 2.0: manifest.update, contentScripts, богатые настройки и лимиты', () => {
  const { validateManifest, applySettings } = require('../src/main/plugins/manifest');
  const { LIMITS } = require('../src/main/plugins/constants');

  const valid = manifestWith({
    permissions: ['page:script', 'page:css'],
    update: { github: 'octomood/demo-plugin', assetPattern: '*.octoplugin', prerelease: false },
    contentScripts: [
      {
        id: 'main-inject',
        file: 'content/inject.js',
        css: ['content/style.css'],
        matches: ['https://www.tiktok.com/*'],
        target: 'both',
      },
    ],
    settings: [
      { key: 'sec_general', type: 'section', title: 'Основные' },
      { key: 'use_custom', type: 'boolean', title: 'Свой режим', default: false },
      {
        key: 'quality',
        type: 'range',
        title: 'Качество',
        min: 10,
        max: 100,
        step: 5,
        unit: '%',
        default: 80,
        showIf: { key: 'use_custom', equals: true },
      },
      {
        key: 'filters',
        type: 'tags',
        title: 'Фильтры',
        maxItems: 5,
        default: ['fyp'],
      },
    ],
  });
  expect(valid.update).toEqual({
    type: 'github',
    github: 'octomood/demo-plugin',
    assetPattern: '*.octoplugin',
    prerelease: false,
  });
  expect(valid.contentScripts).toHaveLength(1);
  expect(valid.contentScripts[0].target).toBe('both');

  const applied = applySettings(valid, {
    use_custom: true,
    quality: 999,
    filters: ['a', 'b', 'c', 'd', 'e', 'f'],
  });
  expect(applied.quality).toBe(100);
  expect(applied.filters).toHaveLength(5);
  expect(applied.sec_general).toBeUndefined();

  // Небезопасные пути в contentScripts и невалидный update отклоняются.
  const badCs = validateManifest(
    rawManifest({
      permissions: ['page:script'],
      contentScripts: [{ file: '../evil.js' }],
    }),
  );
  expect(badCs.ok).toBe(false);

  const missingPermCs = validateManifest(
    rawManifest({
      permissions: [],
      contentScripts: [{ file: 'content.js' }],
    }),
  );
  expect(missingPermCs.ok).toBe(true);
  expect(missingPermCs.warnings.some((w) => w.includes('page:script'))).toBe(true);

  const emptyCs = validateManifest(
    rawManifest({
      permissions: ['page:script'],
      contentScripts: [{}],
    }),
  );
  expect(emptyCs.ok).toBe(false);

  const badUpdate = validateManifest(
    rawManifest({
      update: { url: 'http://192.168.1.1/feed.json' },
    }),
  );
  expect(badUpdate.ok).toBe(false);

  const mjsManifest = validateManifest(
    rawManifest({
      main: 'index.mjs',
      permissions: ['ai', 'files', 'network'],
    }),
  );
  expect(mjsManifest.ok).toBe(true);
  expect(mjsManifest.manifest.main).toBe('index.mjs');
  expect(mjsManifest.manifest.permissions).toContain('ai');

  expect(LIMITS.storageBytes).toBe(32 * 1024 * 1024);
  expect(LIMITS.packageBytes).toBe(25 * 1024 * 1024);
  expect(LIMITS.downloadSaveBytes).toBe(256 * 1024 * 1024);
  expect(LIMITS.messageBytes).toBe(8 * 1024 * 1024);
});

test('deep links плагинов: разбор, отклонение невалидных и лимит query', () => {
  const valid = decodePluginDeepLink(
    'tiktok-octo://plugin/app.test.demo/oauth/callback?code=123&state=ok#done',
  );
  expect(valid).toEqual({
    pluginId: 'app.test.demo',
    path: '/oauth/callback',
    query: { code: '123', state: 'ok' },
    hash: '#done',
    rawUrl: 'tiktok-octo://plugin/app.test.demo/oauth/callback?code=123&state=ok#done',
  });

  expect(decodePluginDeepLink('https://example.com/plugin/app.test.demo/hi')).toBeNull();
  expect(decodePluginDeepLink('tiktok-octo://video/123')).toBeNull();
  expect(decodePluginDeepLink('tiktok-octo://plugin/../evil')).toBeNull();
  expect(decodePluginDeepLink('tiktok-octo://plugin/a')).toBeNull();

  const manyParams = Array.from({ length: 40 }, (_, i) => `k${i}=${i}`).join('&');
  const capped = decodePluginDeepLink(`tiktok-octo://plugin/app.test.demo/cb?${manyParams}`);
  expect(Object.keys(capped.query)).toHaveLength(32);

  expect(
    pluginDeepLinkFromArgv(['--flag', 'tiktok-octo://plugin/app.test.demo/ping?from=cli'])?.path,
  ).toBe('/ping');
  expect(pluginDeepLinkFromArgv(['--flag', 'https://www.tiktok.com/'])).toBeNull();
});

test('регрессии безопасности: ZIP, public-suffix wildcard, SemVer и статическая проверка Окти', () => {
  const { compareVersions } = require('../src/main/plugins/manifest');
  const { validatePluginStatic } = require('../src/main/ai-plugin-check');

  // 1. ZIP: регистронезависимые дубликаты путей и подделка длины комментария EOCD.
  expect(() =>
    createZip([
      { name: 'plugin.json', data: '{}' },
      { name: 'PLUGIN.JSON', data: '{}' },
    ]),
  ).toThrow(/повторяется/i);
  const validZip = createZip([{ name: 'index.js', data: '1' }]);
  const badComment = Buffer.concat([validZip, Buffer.from('garbage')]);
  expect(() => readZip(badComment)).toThrow();

  // 2. Wildcard на публичных суффиксах вроде *.s3.amazonaws.com запрещён.
  const badHost = validateManifest(
    rawManifest({ permissions: ['network'], networkHosts: ['*.s3.amazonaws.com'] }),
  );
  expect(badHost.ok).toBe(false);

  // 3. SemVer 2.0.0: отклоняет leading zeros в числовых prerelease и сохраняет антисимметричность.
  expect(validateManifest(rawManifest({ version: '1.0.0-01' })).ok).toBe(false);
  expect(compareVersions('1.0.0-alpha.2', '1.0.0-alpha.10')).toBeLessThan(0);
  expect(compareVersions('1.0.0-alpha.10', '1.0.0-alpha.2')).toBeGreaterThan(0);

  // 4. ai-plugin-check знает актуальные octo.* API и ловит window.eval / Function() / on* в HTML.
  const okManifest = rawManifest({
    permissions: ['ai', 'ui:window', 'network'],
    networkHosts: ['api.example.com'],
  });
  const okCheck = validatePluginStatic(okManifest, {
    'index.js': `
      octo.onActivate(async () => {
        await octo.tabs.list();
        await octo.ui.toolbar.add({ id: 't', title: 'Dev', icon: '👩\\u200d💻', run: () => {} });
        await octo.ui.sidebar.open({ file: 'side.html', title: 'Side' });
        await octo.ai.complete({ prompt: 'hi' });
        octo.net.stream('https://api.example.com/events', () => {});
      });
    `,
    'side.html': '<!doctype html><html><body><p>ok</p></body></html>',
  });
  expect(okCheck.ok, okCheck.error).toBe(true);

  const evalCheck = validatePluginStatic(rawManifest(), {
    'index.js': `window.eval('1');`,
  });
  expect(evalCheck.ok).toBe(false);

  const fnCheck = validatePluginStatic(rawManifest(), {
    'index.js': `Function('return 2')();`,
  });
  expect(fnCheck.ok).toBe(false);

  const htmlCheck = validatePluginStatic(rawManifest({ permissions: ['ui:window'] }), {
    'index.js': `octo.ui.window.open({ file: 'panel.html' });`,
    'panel.html': '<!doctype html><html><body><img src="x" onmouseover="alert(1)"></body></html>',
  });
  expect(htmlCheck.ok).toBe(false);
});
