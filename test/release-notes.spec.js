'use strict';

const { test, expect } = require('@playwright/test');
const { extract, unwrap, buildDevNotes } = require('../scripts/release-notes');
const { computeDevVersion } = require('../scripts/dev-version');
const { patchPackageForDev } = require('../scripts/prepare-dev-build');

/**
 * Сборка заметок к релизу из CHANGELOG.md без мягких переносов строк.
 */

test('extract склеивает перенесённые строки пунктов и абзацев, сохраняя блоки', () => {
  const source = [
    '# Changelog',
    '',
    '## 2.0.1',
    '',
    '### Добавлено',
    '',
    '- **Фича** — длинное описание,',
    '  которое перенесено',
    '  на несколько строк.',
    '  - Вложенный пункт',
    '    с продолжением.',
    '',
    'Обычный абзац',
    'из двух строк.',
    '',
    '```bash',
    'npm run lint',
    'npm test',
    '```',
    '',
    '## 2.0.0',
    '',
    '- Старая запись',
  ].join('\n');

  expect(extract('2.0.1', source)).toBe(
    [
      '### Добавлено',
      '',
      '- **Фича** — длинное описание, которое перенесено на несколько строк.',
      '  - Вложенный пункт с продолжением.',
      '',
      'Обычный абзац из двух строк.',
      '',
      '```bash',
      'npm run lint',
      'npm test',
      '```',
    ].join('\n'),
  );

  expect(unwrap('### Заголовок\n\n- Раз\n  два')).toBe('### Заголовок\n\n- Раз два');
  expect(extract('9.9.9', source)).toBeNull();
});

test('dev-version, prepare-dev-build и buildDevNotes', () => {
  expect(computeDevVersion('2.5.1', { runNumber: 42 })).toBe('2.6.0-dev.42');
  expect(computeDevVersion('2.6.0-dev.3', { runNumber: 43 })).toBe('2.6.0-dev.43');
  expect(computeDevVersion('2.5.1', { runNumber: 7, base: '3.0.0' })).toBe('3.0.0-dev.7');
  expect(() => computeDevVersion('2.5.1', { runNumber: 1, base: 'bad' })).toThrow();

  const patched = patchPackageForDev(
    {
      name: 'tiktok-octo',
      version: '2.5.1',
      build: {
        publish: [
          { provider: 'github', owner: 'octomood', repo: 'tiktok-octo', releaseType: 'release' },
        ],
      },
    },
    'v2.6.0-dev.42',
  );
  expect(patched.version).toBe('2.6.0-dev.42');
  expect(patched.build.publish[0].releaseType).toBe('prerelease');
  expect(patched.build.publish[0].channel).toBe('dev');

  const notes = buildDevNotes({
    version: '2.6.0-dev.42',
    sha: 'abcdef1234567890',
    changelogSource: [
      '# Changelog',
      '',
      '## Не выпущено',
      '',
      '### Добавлено',
      '',
      '- **Новая фича** — описание.',
      '',
      '## 2.5.1',
      '',
      '- Старое',
    ].join('\n'),
    commits: ['- `abcdef1` feat: что-то новое'],
  });
  expect(notes).toContain('Dev-сборка `2.6.0-dev.42`');
  expect(notes).toContain('`abcdef1`');
  expect(notes).toContain('**Новая фича**');
  expect(notes).not.toContain('Старое');
  expect(notes).toContain('### Последние коммиты');
});
