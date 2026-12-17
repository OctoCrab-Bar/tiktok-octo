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

const pageRuntimeGlobals = {
  ...browserGlobals,
  URL: 'readonly',
  console: 'readonly',
  Element: 'readonly',
  HTMLAnchorElement: 'readonly',
  HTMLVideoElement: 'readonly',
  IntersectionObserver: 'readonly',
  Node: 'readonly',
  PerformanceObserver: 'readonly',
  cancelAnimationFrame: 'readonly',
  cancelIdleCallback: 'readonly',
  location: 'readonly',
  performance: 'readonly',
  requestAnimationFrame: 'readonly',
  requestIdleCallback: 'readonly',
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
    files: ['src/main/md3-site/runtime/0[1-6]-*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      parserOptions: { ecmaFeatures: { globalReturn: true } },
      globals: pageRuntimeGlobals,
    },
    rules: { ...rules, 'no-undef': 'off', 'no-unused-vars': 'off', 'prefer-const': 'off' },
  },
  {
    files: ['src/main/chat-enhancements/runtime/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      parserOptions: { ecmaFeatures: { globalReturn: true } },
      globals: {
        ...pageRuntimeGlobals,
        atob: 'readonly',
        File: 'readonly',
        fetch: 'readonly',
        indexedDB: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
        AbortController: 'readonly',
        crypto: 'readonly',
      },
    },
    rules: { ...rules, 'no-undef': 'off', 'no-unused-vars': 'off', 'prefer-const': 'off' },
  },
  {
    files: ['src/main/chat-bridge/runtime/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      parserOptions: { ecmaFeatures: { globalReturn: true } },
      globals: {
        ...pageRuntimeGlobals,
        URLSearchParams: 'readonly',
        CSS: 'readonly',
        PointerEvent: 'readonly',
        MouseEvent: 'readonly',
        KeyboardEvent: 'readonly',
        DataTransfer: 'readonly',
        ClipboardEvent: 'readonly',
        HTMLTextAreaElement: 'readonly',
        HTMLInputElement: 'readonly',
        Event: 'readonly',
        InputEvent: 'readonly',
      },
    },
    rules: { ...rules, 'no-undef': 'off', 'no-unused-vars': 'off', 'prefer-const': 'off' },
  },
  {
    files: ['src/main/cosmetics/runtime/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: {
        ...pageRuntimeGlobals,
        CSS: 'readonly',
        history: 'readonly',
      },
    },
    rules: {
      ...rules,
      'no-unused-vars': [
        'error',
        {
          varsIgnorePattern: '^run(PromoHide|NativeNavHide|CommentsPanel)$',
          argsIgnorePattern: '^_',
          caughtErrors: 'none',
        },
      ],
    },
  },
  {
    files: [
      'src/main/md3-site/runtime/07-reel-freeze.js',
      'src/main/md3-site/runtime/08-reel-veil.js',
      'src/main/md3-site/runtime/cleanup.js',
    ],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: pageRuntimeGlobals,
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
    files: ['src/renderer/shell/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: browserGlobals,
    },
    rules: { ...rules, 'no-undef': 'off', 'no-unused-vars': 'off', 'prefer-const': 'off' },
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
