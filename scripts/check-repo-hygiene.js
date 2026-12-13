'use strict';

const { execFileSync } = require('child_process');

const ALLOWED_ROOT_DIRS = new Set([
  '.github',
  'assets',
  'aur',
  'bot',
  'build',
  'docs',
  'flatpak',
  'plugins',
  'scripts',
  'site',
  'src',
  'test',
]);

const ALLOWED_ROOT_FILES = new Set([
  '.editorconfig',
  '.gitignore',
  '.prettierignore',
  '.prettierrc.json',
  'CHANGELOG.md',
  'LICENSE',
  'README.md',
  'README.ru.md',
  'eslint.config.js',
  'package.json',
  'package-lock.json',
  'playwright.config.js',
]);

const FORBIDDEN_PREFIXES = [
  'AGENTS.md',
  'opencode.json',
  'docs/promo/',
  'src/renderer/plugins-docs/',
  'dist/',
  'test-results/',
  'playwright-report/',
  '.octo-keys/',
  '.worktrees/',
  'node_modules/',
];

const FORBIDDEN_EXTENSIONS = [
  '.pdf',
  '.appimage',
  '.deb',
  '.rpm',
  '.dmg',
  '.exe',
  '.msi',
  '.pyc',
  '.log',
  '.key',
];

const FORBIDDEN_SEGMENTS = new Set([
  '.DS_Store',
  '__pycache__',
  '.octo-keys',
  '.worktrees',
  'node_modules',
]);

/**
 * Выполняет git-команду с NUL-разделителем и возвращает массив путей.
 * @param {string[]} args Аргументы для git.
 * @returns {string[]}
 */
function gitNullSeparated(args) {
  const out = execFileSync('git', args, { encoding: 'buffer' });
  if (!out.length) return [];
  return out.toString('utf8').split('\0').filter(Boolean);
}

/**
 * Возвращает список проверяемых файлов в зависимости от режима запуска.
 * @param {boolean} stagedOnly Проверять только индексированные файлы.
 * @returns {string[]}
 */
function getTargetFiles(stagedOnly) {
  if (stagedOnly) {
    return gitNullSeparated(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']);
  }
  const tracked = gitNullSeparated(['ls-files', '-z']);
  const deleted = new Set(gitNullSeparated(['ls-files', '--deleted', '-z']));
  return tracked.filter((filePath) => !deleted.has(filePath));
}

/**
 * Проверяет один путь репозитория на соответствие правилам чистоты.
 * @param {string} rawPath Путь относительно корня репозитория.
 * @returns {string | null} Причина отклонения или null, если файл допустим.
 */
function validatePath(rawPath) {
  const filePath = rawPath.replace(/\\/g, '/');
  const segments = filePath.split('/');
  const rootEntry = segments[0];

  if (segments.length === 1) {
    if (!ALLOWED_ROOT_FILES.has(rootEntry)) {
      return 'корневой файл не входит в белый список';
    }
  } else if (!ALLOWED_ROOT_DIRS.has(rootEntry)) {
    return `корневой каталог «${rootEntry}/» не входит в белый список`;
  }

  for (const prefix of FORBIDDEN_PREFIXES) {
    if (prefix.endsWith('/')) {
      if (filePath.startsWith(prefix)) {
        return `запрещённый каталог «${prefix}»`;
      }
    } else if (filePath === prefix) {
      return `локальный служебный файл «${prefix}» не должен попадать в Git`;
    }
  }

  for (const seg of segments) {
    if (FORBIDDEN_SEGMENTS.has(seg)) {
      return `запрещённый элемент пути «${seg}»`;
    }
    if (seg === '.dev.vars') {
      return 'файл секретов «.dev.vars» не должен попадать в Git';
    }
    if ((seg === '.env' || seg.startsWith('.env.')) && seg !== '.env.example') {
      return `файл окружения «${seg}» не должен попадать в Git`;
    }
  }

  const lower = filePath.toLowerCase();
  if (lower.endsWith('.octoplugin') && !/^plugins\/packages\/[^/]+\.octoplugin$/.test(filePath)) {
    return 'пакеты *.octoplugin разрешены только в plugins/packages/<имя>.octoplugin';
  }

  for (const ext of FORBIDDEN_EXTENSIONS) {
    if (lower.endsWith(ext)) {
      return `запрещённое расширение «${ext}»`;
    }
  }

  return null;
}

function main() {
  const stagedOnly = process.argv.includes('--staged');
  const files = getTargetFiles(stagedOnly);
  const violations = [];

  for (const filePath of files) {
    const reason = validatePath(filePath);
    if (reason) {
      violations.push({ filePath, reason });
    }
  }

  if (violations.length > 0) {
    console.error('Найдены посторонние или запрещённые файлы:');
    for (const item of violations) {
      console.error(`  - ${item.filePath}: ${item.reason}`);
    }
    process.exit(1);
  }

  console.log(`OK: проверено ${files.length} файлов, лишних нет.`);
}

main();
