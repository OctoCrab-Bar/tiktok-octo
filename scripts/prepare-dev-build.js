'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Подготовка `package.json` внутри CI-раннера для Dev pre-release сборки.
 *
 * Патчит `version` и первый элемент массива `build.publish` (`releaseType: 'prerelease'`,
 * `channel: 'dev'`), чтобы electron-builder генерировал `dev-linux.yml` / `dev.yml` /
 * `dev-mac.yml` без конфликта с CLI-переопределением массива `publish`.
 */

function patchPackageForDev(pkg, devVersion) {
  const cleanVersion = String(devVersion || '')
    .trim()
    .replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+-dev\.\d+$/.test(cleanVersion)) {
    throw new Error(`Некорректная Dev-версия: ${devVersion}`);
  }

  const next = structuredClone(pkg);
  next.version = cleanVersion;

  if (next.build && Array.isArray(next.build.publish) && next.build.publish.length > 0) {
    next.build.publish[0] = {
      ...next.build.publish[0],
      releaseType: 'prerelease',
      channel: 'dev',
    };
  }
  return next;
}

function main() {
  const devVersion = process.argv[2];
  if (!devVersion) {
    console.error('Использование: node scripts/prepare-dev-build.js <version>');
    process.exit(1);
  }
  const pkgPath = path.join(__dirname, '..', 'package.json');
  const raw = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const patched = patchPackageForDev(raw, devVersion);
  fs.writeFileSync(pkgPath, `${JSON.stringify(patched, null, 2)}\n`, 'utf8');
}

if (require.main === module) main();

module.exports = { patchPackageForDev };
