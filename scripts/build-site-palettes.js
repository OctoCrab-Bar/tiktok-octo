'use strict';

/**
 * Собирает `site/js/palettes.js` из палитр приложения (`src/main/md3-palettes.js`),
 * чтобы сайт показывал ровно те же 20 схем MD3, что и «Настройки → Внешний вид».
 *
 * Запуск: `node scripts/build-site-palettes.js`. Результат — статический файл
 * без зависимостей: сайт открывается с любого хостинга без сборки.
 */

const fs = require('node:fs');
const path = require('node:path');
const { PALETTES } = require('../src/main/md3-palettes');
const en = require('../src/main/locales/en.json');

const OUT = path.join(__dirname, '..', 'site', 'js', 'palettes.js');

function pickTokens(scheme) {
  const out = {};
  for (const [key, value] of Object.entries(scheme)) {
    if (key === 'scheme' || typeof value !== 'string') continue;
    out[key] = value;
  }
  return out;
}

const data = PALETTES.map((palette) => ({
  id: palette.id,
  ru: palette.label,
  en: en[palette.label] || palette.label,
  dark: pickTokens(palette.dark),
  light: pickTokens(palette.light),
}));

const header =
  '/* Сгенерировано scripts/build-site-palettes.js из src/main/md3-palettes.js.\n' +
  '   Не правьте руками: перезапустите скрипт после изменения палитр приложения. */\n';

fs.writeFileSync(OUT, `${header}window.OCTO_PALETTES = ${JSON.stringify(data)};\n`);
console.log(`[site] палитр: ${data.length} → ${path.relative(process.cwd(), OUT)}`);
