'use strict';

const { test, expect } = require('@playwright/test');
const releases = require('../site/js/releases');

/**
 * Модульный тест ядра `site/js/releases.js`: классификация файлов релиза,
 * группировка по ОС и архитектуре, определение системы, Markdown-рендер и кэш.
 */

test('classifyAsset распознаёт установщики и отсекает служебные файлы', () => {
  expect(releases.classifyAsset('tiktok-octo-2.2.6-win-x64-setup.exe')).toEqual({
    os: 'windows',
    kind: 'setup',
    arch: 'x64',
    rank: 0,
  });
  expect(releases.classifyAsset('tiktok-octo-2.2.6-win-x64-portable.exe')).toEqual({
    os: 'windows',
    kind: 'portable',
    arch: 'x64',
    rank: 1,
  });
  expect(releases.classifyAsset('tiktok-octo-2.2.6-mac-universal.dmg')).toEqual({
    os: 'mac',
    kind: 'dmg',
    arch: 'universal',
    rank: 0,
  });
  expect(releases.classifyAsset('tiktok-octo-2.2.6-mac-universal.zip')).toEqual({
    os: 'mac',
    kind: 'zip',
    arch: 'universal',
    rank: 1,
  });
  expect(releases.classifyAsset('sources.zip')).toBeNull();
  expect(releases.classifyAsset('tiktok-octo-2.2.6-linux-x86_64.AppImage')).toEqual({
    os: 'linux',
    kind: 'appimage',
    arch: 'x64',
    rank: 0,
  });
  expect(releases.classifyAsset('tiktok-octo-2.2.6-linux-amd64.deb')).toEqual({
    os: 'linux',
    kind: 'deb',
    arch: 'x64',
    rank: 1,
  });
  expect(releases.classifyAsset('tiktok-octo-2.2.6-linux-aarch64.rpm')).toEqual({
    os: 'linux',
    kind: 'rpm',
    arch: 'arm64',
    rank: 2,
  });
  expect(releases.classifyAsset('tiktok-octo-2.2.6.pkg.tar.zst')).toEqual({
    os: 'linux',
    kind: 'pacman',
    arch: 'x64',
    rank: 3,
  });

  for (const ignored of ['latest.yml', 'latest-linux.yml', 'app.exe.blockmap', 'SHA256SUMS.txt']) {
    expect(releases.classifyAsset(ignored)).toBeNull();
  }
});

test('groupAssets сортирует файлы по архитектуре и помечает рекомендуемый', () => {
  const sample = {
    assets: [
      {
        name: 'tiktok-octo-2.2.6-win-x64-portable.exe',
        size: 112_000_000,
        browser_download_url: 'https://example.test/portable.exe',
      },
      {
        name: 'tiktok-octo-2.2.6-win-x64-setup.exe',
        size: 123_000_000,
        digest: 'sha256:abcd',
        browser_download_url: 'https://example.test/setup.exe',
      },
      {
        name: 'tiktok-octo-2.2.6-linux-amd64.deb',
        size: 103_000_000,
        browser_download_url: 'https://example.test/app.deb',
      },
      {
        name: 'tiktok-octo-2.2.6-linux-arm64.AppImage',
        size: 129_000_000,
        browser_download_url: 'https://example.test/arm.AppImage',
      },
      {
        name: 'tiktok-octo-2.2.6-linux-x86_64.AppImage',
        size: 128_000_000,
        browser_download_url: 'https://example.test/x64.AppImage',
      },
      {
        name: 'latest.yml',
        size: 367,
        browser_download_url: 'https://example.test/latest.yml',
      },
    ],
  };

  const x64 = releases.groupAssets(sample, 'x64');
  expect(x64.windows.map((a) => a.kind)).toEqual(['setup', 'portable']);
  expect(x64.windows[0].recommended).toBe(true);
  expect(x64.windows[0].digest).toBe('sha256:abcd');
  expect(x64.windows[1].recommended).toBe(false);
  expect(x64.linux[0].name).toBe('tiktok-octo-2.2.6-linux-x86_64.AppImage');
  expect(x64.linux[0].recommended).toBe(true);

  const arm = releases.groupAssets(sample, 'arm64');
  expect(arm.linux[0].name).toBe('tiktok-octo-2.2.6-linux-arm64.AppImage');
});

test('detectOS и latestStable корректно определяют платформу и стабильный релиз', () => {
  expect(releases.detectOS('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32')).toBe('windows');
  expect(releases.detectOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel')).toBe(
    'mac',
  );
  expect(releases.detectOS('Mozilla/5.0 (X11; Linux x86_64)', 'Linux x86_64')).toBe('linux');
  expect(releases.detectOS('Mozilla/5.0 (Linux; Android 14)', 'Linux aarch64')).toBe('android');
  expect(releases.detectOS('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', 'iPhone')).toBe('ios');

  const stable = releases.latestStable([
    { tag_name: 'v3.0.0-draft', draft: true, prerelease: false },
    { tag_name: 'v2.3.0-beta.1', draft: false, prerelease: true },
    { tag_name: 'v2.2.6', draft: false, prerelease: false },
  ]);
  expect(stable && stable.tag_name).toBe('v2.2.6');
});

test('renderMarkdown рендерит списки, ссылки и экранирует HTML', () => {
  const html = releases.renderMarkdown(
    '### Исправлено\n\n- **Плеер** — добавлен `A-B` [ссылка](https://github.com/octomood/tiktok-octo) <script>alert(1)</script>',
  );
  expect(html).toContain('<h3>Исправлено</h3>');
  expect(html).toContain('<ul><li><strong>Плеер</strong> — добавлен <code>A-B</code>');
  expect(html).toContain(
    '<a href="https://github.com/octomood/tiktok-octo" rel="noopener">ссылка</a>',
  );
  expect(html).not.toContain('<script>');
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
});

test('renderHeadlines оставляет только заголовки пунктов и убирает длинные описания', () => {
  const html = releases.renderHeadlines(
    [
      '### Добавлено',
      '',
      '- **Конструктор кнопок верхней полосы** — длинное описание с подробностями,',
      '  перенесённое на вторую строку.',
      '- **Роли для `badges.json`** — ещё одно длинное описание <script>x</script>',
      '- Короткий пункт без выделения — подробности после тире',
    ].join('\n'),
  );
  expect(html).toContain('<h3>Добавлено</h3>');
  expect(html).toContain('<li>Конструктор кнопок верхней полосы</li>');
  expect(html).toContain('<li>Роли для <code>badges.json</code></li>');
  expect(html).toContain('<li>Короткий пункт без выделения</li>');
  expect(html).not.toContain('длинное описание');
  expect(html).not.toContain('вторую строку');
  expect(html).not.toContain('<script>');
});

test('fetchReleases использует свежий кэш, сохраняет сеть и откатывается на старый кэш при 403', async () => {
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };

  let calls = 0;
  const okFetch = async () => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      json: async () => [
        { tag_name: 'v2.9.0', draft: false, prerelease: false, body: 'ok', assets: [] },
        { tag_name: 'v2.9.1-draft', draft: true, prerelease: false, body: '', assets: [] },
      ],
    };
  };

  const first = await releases.fetchReleases({ fetchImpl: okFetch, storage, now: 100_000 });
  expect(first.source).toBe('network');
  expect(first.list.map((r) => r.tag_name)).toEqual(['v2.9.0']);
  expect(calls).toBe(1);

  const cached = await releases.fetchReleases({ fetchImpl: okFetch, storage, now: 105_000 });
  expect(cached.source).toBe('cache');
  expect(calls).toBe(1);

  const rateLimited = async () => ({ ok: false, status: 403 });
  const stale = await releases.fetchReleases({
    fetchImpl: rateLimited,
    storage,
    now: 100_000 + 20 * 60 * 1000,
  });
  expect(stale.source).toBe('stale');
  expect(stale.list[0].tag_name).toBe('v2.9.0');
});
