'use strict';

/**
 * Вычисляет semver-версию для Dev-сборки из ветки `dev`.
 *
 * Формат: `X.Y.Z-dev.<runNumber>`, где `X.Y.Z` строго больше последней
 * стабильной версии (например, `2.5.1` -> `2.6.0-dev.42`), чтобы при
 * переключении на dev-канал пользователь получал обновление, а при выходе
 * стабильного релиза `2.6.0` мог вернуться на `stable` (`2.6.0 > 2.6.0-dev.42`).
 */

function parseSemverBase(raw) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(
    String(raw || '')
      .trim()
      .replace(/^v/i, ''),
  );
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function computeDevVersion(currentVersion, { runNumber = 1, base = '' } = {}) {
  const num = Math.max(1, Math.floor(Number(runNumber) || 1));
  const cleanCurrent = String(currentVersion || '').trim();
  const explicitBase = String(base || '').trim();

  if (explicitBase) {
    const parsedBase = parseSemverBase(explicitBase);
    if (!parsedBase) {
      throw new Error(`Некорректная базовая версия: ${explicitBase}`);
    }
    return `${parsedBase.major}.${parsedBase.minor}.${parsedBase.patch}-dev.${num}`;
  }

  const parsed = parseSemverBase(cleanCurrent);
  if (!parsed) {
    throw new Error(`Некорректная текущая версия: ${cleanCurrent}`);
  }

  // Если package.json уже содержит -dev.*, сохраняем её базу X.Y.Z.
  if (/-dev(?:\.|$)/i.test(cleanCurrent)) {
    return `${parsed.major}.${parsed.minor}.${parsed.patch}-dev.${num}`;
  }

  return `${parsed.major}.${parsed.minor + 1}.0-dev.${num}`;
}

function main() {
  const args = process.argv.slice(2);
  let runNumber = process.env.GITHUB_RUN_NUMBER || '1';
  let base = '';

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--run-number') {
      runNumber = args[i + 1] || runNumber;
      i += 1;
    } else if (args[i] === '--base') {
      base = args[i + 1] || '';
      i += 1;
    }
  }

  const pkg = require('../package.json');
  const next = computeDevVersion(pkg.version, { runNumber, base });
  process.stdout.write(`${next}\n`);
}

if (require.main === module) main();

module.exports = { computeDevVersion, parseSemverBase };
