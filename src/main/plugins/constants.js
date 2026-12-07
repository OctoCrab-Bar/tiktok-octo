'use strict';

/**
 * Константы системы плагинов.
 *
 * Здесь же — значения по умолчанию для каталога и документации. Их можно
 * переопределить переменными окружения: так тесты и форки не зависят от
 * конкретного репозитория.
 */

const DEFAULT_REGISTRY_URL =
  process.env.OCTO_PLUGIN_REGISTRY ||
  'https://raw.githubusercontent.com/octomood/tiktok-octo/main/plugins/registry.json';

const DOCS_URL =
  process.env.OCTO_PLUGIN_DOCS_URL ||
  'https://github.com/octomood/tiktok-octo/tree/main/docs/plugins';

const PUBLISHING_URL =
  process.env.OCTO_PLUGIN_RULES_URL ||
  'https://github.com/octomood/tiktok-octo/blob/main/docs/plugins/PUBLISHING.md';

const TELEGRAM_URL = process.env.OCTO_PLUGIN_TELEGRAM_URL || 'https://t.me/octo_plugins';

/** Плагин — это ZIP с JSON-манифестом и JavaScript, без нативных бинарников. */
const LIMITS = {
  packageBytes: 25 * 1024 * 1024,
  manifestBytes: 128 * 1024,
  entryBytes: 6 * 1024 * 1024,
  fileBytes: 16 * 1024 * 1024,
  totalBytes: 64 * 1024 * 1024,
  files: 500,
  registryBytes: 4 * 1024 * 1024,
  iconBytes: 512 * 1024,
  pageScriptBytes: 2 * 1024 * 1024,
  cssBytes: 512 * 1024,
  storageBytes: 32 * 1024 * 1024,
  networkResponseBytes: 64 * 1024 * 1024,
  networkRequestBytes: 32 * 1024 * 1024,
  downloadSaveBytes: 256 * 1024 * 1024,
  downloadStreamBytes: 2 * 1024 * 1024 * 1024,
  filesQuotaBytes: 512 * 1024 * 1024,
  filesMaxFileBytes: 64 * 1024 * 1024,
  filesMaxIpcBytes: 32 * 1024 * 1024,
  filesMaxEntries: 2000,
  filesMaxDepth: 8,
  filesMaxRangeBytes: 8 * 1024 * 1024,
  filesMaxPickBytes: 64 * 1024 * 1024,
  filesRateLimitPerMin: 600,
  maxPlugins: 64,
  maxCommands: 128,
  maxPanelRows: 128,
  maxPluginWindows: 8,
  maxToolbarButtons: 8,
  maxSettings: 64,
  messageBytes: 8 * 1024 * 1024,
};

const API_VERSION = 1;

const PACKAGE_EXTENSIONS = ['.octoplugin', '.zip'];

const PROTOCOL = 'octo-plugin';

module.exports = {
  DEFAULT_REGISTRY_URL,
  DOCS_URL,
  PUBLISHING_URL,
  TELEGRAM_URL,
  LIMITS,
  API_VERSION,
  PACKAGE_EXTENSIONS,
  PROTOCOL,
};
