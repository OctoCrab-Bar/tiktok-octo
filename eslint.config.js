'use strict';

/** Общие глобалы Node/main-процесса. */
const nodeGlobals = {
  require: 'readonly',
  module: 'readonly',
  exports: 'readonly',
  __dirname: 'readonly',
  __filename: 'readonly',
  process: 'readonly',
  Buffer: 'readonly',
  console: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  structuredClone: 'readonly',
  AbortController: 'readonly',
  Response: 'readonly',
  TextDecoder: 'readonly',
  setImmediate: 'readonly',
};

const browserGlobals = {
  window: 'readonly',
  document: 'readonly',
  ResizeObserver: 'readonly',
  MutationObserver: 'readonly',
  NodeFilter: 'readonly',
  getComputedStyle: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
};

const rules = {
  'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
  'no-dupe-keys': 'error',
  'no-undef': 'error',
  'no-redeclare': 'error',
  'no-var': 'error',
  'prefer-const': ['error', { destructuring: 'all' }],
  eqeqeq: ['error', 'smart'],
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-self-compare': 'error',
  curly: ['error', 'multi-line'],
  'no-useless-return': 'error',
};

module.exports = [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'test-results/**',
      'playwright-report/**',
      'src/renderer/plugins-docs/**',
      'src/renderer/vendor/**',
    ],
  },
  {
    files: ['src/main/**/*.js', 'eslint.config.js', 'playwright.config.js', 'test/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: { ...nodeGlobals, ...browserGlobals },
    },
    rules,
  },
  {
    files: ['src/renderer/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: browserGlobals,
    },
    rules,
  },
  {
    // Модуль-кодировщик GIF: в браузере он грузится как type="module".
    files: ['src/renderer/gif-worker.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: browserGlobals,
    },
    rules,
  },
];
