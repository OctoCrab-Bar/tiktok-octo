'use strict';

/**
 * Сборка `src/renderer/index.html` из `src/renderer/shell-html/template.html`
 * и именованных секций разметки.
 *
 * Использовать через `npm run shell:build` или `node scripts/build-shell-html.js --check`.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SHELL_HTML_DIR = path.join(ROOT, 'src', 'renderer', 'shell-html');
const TEMPLATE_PATH = path.join(SHELL_HTML_DIR, 'template.html');
const OUTPUT_PATH = path.join(ROOT, 'src', 'renderer', 'index.html');
const INCLUDE_RE = /^[ \t]*<!-- @include ([a-z0-9._-]+) -->\r?$/gm;

function buildShellHtml() {
  const template = fs.readFileSync(TEMPLATE_PATH, 'utf8');
  const assembled = template.replace(INCLUDE_RE, (_match, file) => {
    const target = path.resolve(SHELL_HTML_DIR, file);
    if (!target.startsWith(SHELL_HTML_DIR + path.sep) || target === TEMPLATE_PATH) {
      throw new Error(`Недопустимый @include путь: ${file}`);
    }
    if (!fs.existsSync(target)) {
      throw new Error(`Не найден фрагмент @include: ${file}`);
    }
    return fs.readFileSync(target, 'utf8').replace(/\n+$/, '');
  });
  return assembled.endsWith('\n') ? assembled : `${assembled}\n`;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const next = buildShellHtml();
  const prev = fs.existsSync(OUTPUT_PATH) ? fs.readFileSync(OUTPUT_PATH, 'utf8') : '';

  if (checkOnly) {
    if (next !== prev) {
      console.error(
        'src/renderer/index.html не синхронизирован с src/renderer/shell-html/. Запустите npm run shell:build.',
      );
      process.exit(1);
    }
    console.log('OK: src/renderer/index.html синхронизирован с shell-html/.');
    return;
  }

  if (next !== prev) {
    fs.writeFileSync(OUTPUT_PATH, next, 'utf8');
    console.log(`Собран: ${OUTPUT_PATH}`);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  buildShellHtml,
  SHELL_HTML_DIR,
  TEMPLATE_PATH,
  OUTPUT_PATH,
};
