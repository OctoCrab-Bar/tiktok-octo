'use strict';

/**
 * Наблюдатель за dev-плагинами: `npm run plugin:dev [папка]`.
 *
 * Сам ничего не запускает и окон не открывает. Проверяет манифесты при
 * изменении файлов и напоминает, что запущенное приложение с
 * OCTO_PLUGIN_DEV_DIR перезагружает плагины само.
 */

const fs = require('node:fs');
const path = require('node:path');
const { validateManifest } = require('../src/main/plugins/manifest');
const { inspectDirectory } = require('../src/main/plugins/installer');

const dir = path.resolve(process.argv[2] || process.env.OCTO_PLUGIN_DEV_DIR || 'plugins/examples');

function checkPluginDir(pluginDir, label) {
  const file = path.join(pluginDir, 'plugin.json');
  if (!fs.existsSync(file)) return;

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`[octo] ${label}: plugin.json не читается: ${error.message}`);
    return;
  }

  const result = validateManifest(manifest, { allowDevHosts: true });
  if (!result.ok) {
    console.error(`[octo] ${label}: ${result.errors.join('; ')}`);
    return;
  }

  const inspection = inspectDirectory(pluginDir, { allowDevHosts: true });
  if (!inspection.ok) {
    console.error(`[octo] ${label}: ${inspection.error}`);
    return;
  }
  console.log(`[octo] ${label}: манифест в порядке (id ${manifest.id})`);
}

function check() {
  if (fs.existsSync(path.join(dir, 'plugin.json'))) {
    checkPluginDir(dir, path.basename(dir));
    return;
  }
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    console.error(`[octo] не читается ${dir}: ${error.message}`);
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    checkPluginDir(path.join(dir, entry.name), entry.name);
  }
}

console.log(`[octo] наблюдаю ${dir}`);
console.log('       приложение с OCTO_PLUGIN_DEV_DIR перезагружает плагины само.');
check();

let timer = null;
try {
  const watcher = fs.watch(dir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(check, 300);
  });
  watcher.on('error', (error) => console.error(`[octo] наблюдатель: ${error.message}`));
  process.on('SIGINT', () => {
    watcher.close();
    process.exit(0);
  });
} catch (error) {
  console.error(`[octo] не удалось наблюдать: ${error.message}`);
}
