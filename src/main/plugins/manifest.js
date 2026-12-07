'use strict';

const net = require('node:net');
const path = require('node:path');
const { API_VERSION, LIMITS } = require('./constants');
const { isKnownPermission } = require('./permissions');

/**
 * Манифест плагина.
 *
 * Валидация намеренно строгая: опечатка в разрешении не должна молча
 * превращаться в «плагин без прав», а путь к точке входа не должен выходить
 * за пределы папки плагина. Всё, что не прошло проверку, не устанавливается.
 */

const ID_RE = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
const VERSION_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const SETTING_KEY_RE = /^[a-z][a-z0-9_]{0,47}$/;
const HOST_RE =
  /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const PUBLIC_SUFFIX_2L = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'net.uk',
  'me.uk',
  'ltd.uk',
  'plc.uk',
  'sch.uk',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'asn.au',
  'id.au',
  'com.br',
  'net.br',
  'org.br',
  'gov.br',
  'edu.br',
  'art.br',
  'co.jp',
  'ne.jp',
  'or.jp',
  'ac.jp',
  'ad.jp',
  'ed.jp',
  'go.jp',
  'gr.jp',
  'lg.jp',
  'co.kr',
  'ne.kr',
  'or.kr',
  're.kr',
  'pe.kr',
  'go.kr',
  'mil.kr',
  'ac.kr',
  'co.nz',
  'net.nz',
  'org.nz',
  'govt.nz',
  'ac.nz',
  'co.za',
  'org.za',
  'gov.za',
  'ac.za',
  'net.za',
  'co.in',
  'net.in',
  'org.in',
  'gen.in',
  'firm.in',
  'ind.in',
  'gov.in',
  'ac.in',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'ac.cn',
  'com.tw',
  'org.tw',
  'net.tw',
  'gov.tw',
  'edu.tw',
  'com.hk',
  'org.hk',
  'net.hk',
  'gov.hk',
  'edu.hk',
  'com.sg',
  'org.sg',
  'net.sg',
  'gov.sg',
  'edu.sg',
  'com.mx',
  'org.mx',
  'net.mx',
  'gob.mx',
  'edu.mx',
  'com.ar',
  'org.ar',
  'net.ar',
  'gov.ar',
  'edu.ar',
  'com.tr',
  'org.tr',
  'net.tr',
  'gov.tr',
  'edu.tr',
  'com.ua',
  'org.ua',
  'net.ua',
  'gov.ua',
  'edu.ua',
  'com.ru',
  'net.ru',
  'org.ru',
  'pp.ru',
  'msk.ru',
  'spb.ru',
  'com.kz',
  'org.kz',
  'edu.kz',
  'gov.kz',
  'com.by',
  'gov.by',
  'mil.by',
  'co.id',
  'or.id',
  'ac.id',
  'go.id',
  'web.id',
  'my.id',
  'co.th',
  'or.th',
  'ac.th',
  'go.th',
  'in.th',
  'com.vn',
  'net.vn',
  'org.vn',
  'gov.vn',
  'edu.vn',
  'com.my',
  'net.my',
  'org.my',
  'gov.my',
  'edu.my',
  'com.ph',
  'net.ph',
  'org.ph',
  'gov.ph',
  'edu.ph',
  'com.pk',
  'net.pk',
  'org.pk',
  'gov.pk',
  'edu.pk',
  'com.eg',
  'net.eg',
  'org.eg',
  'gov.eg',
  'edu.eg',
  'com.sa',
  'net.sa',
  'org.sa',
  'gov.sa',
  'edu.sa',
  'com.ng',
  'org.ng',
  'gov.ng',
  'edu.ng',
  'co.ke',
  'or.ke',
  'go.ke',
  'ac.ke',
  'co.il',
  'org.il',
  'net.il',
  'ac.il',
  'gov.il',
  'muni.il',
  'com.pl',
  'net.pl',
  'org.pl',
  'gov.pl',
  'edu.pl',
  'com.es',
  'org.es',
  'nom.es',
  'edu.es',
  'gob.es',
  'eu.org',
  'us.org',
  'uk.com',
  'uk.net',
  'gb.com',
  'gb.net',
  'de.com',
  'jp.net',
  'ru.com',
  'br.com',
  'cn.com',
  'se.com',
  'se.net',
  'github.io',
  'githubusercontent.com',
  'herokuapp.com',
  'netlify.app',
  'vercel.app',
  'pages.dev',
  'workers.dev',
  'appspot.com',
  'blogspot.com',
  'firebaseapp.com',
  'web.app',
  'azurewebsites.net',
  'cloudfront.net',
  's3.amazonaws.com',
]);
const SECOND_LEVEL_DOMAINS = new Set([
  'co',
  'com',
  'org',
  'net',
  'gov',
  'govt',
  'gob',
  'edu',
  'ac',
  'mil',
  'nom',
  'or',
  'ne',
  'go',
  'ed',
  'gr',
  'lg',
  'ad',
  'pe',
  're',
  'hs',
  'ms',
  'es',
  'kg',
  'gen',
  'ind',
  'asn',
  'id',
  'ltd',
  'plc',
  'sch',
  'in',
  'web',
  'my',
  'pp',
  'mus',
  'biz',
  'info',
]);
const SAFE_FILE_RE = /^[A-Za-z0-9._/-]+$/;
const SAFE_URL_RE = /^https:\/\/[^\s]+$/i;
const GITHUB_REPO_RE = /^[a-zA-Z0-9._-]{1,64}\/[a-zA-Z0-9._-]{1,100}$/;
const LOCAL_ID_RE = /^[a-zA-Z0-9._-]{1,48}$/;
const ICON_RE = /\.(?:png|jpe?g|webp|svg)$/i;
const COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const SETTING_TYPES = [
  'boolean',
  'string',
  'number',
  'range',
  'select',
  'color',
  'textarea',
  'tags',
  'secret',
  'action',
  'section',
];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSemver(value) {
  return typeof value === 'string' && VERSION_RE.test(value);
}

function parseVersion(value) {
  const match = typeof value === 'string' ? value.match(VERSION_RE) : null;
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function comparePrerelease(left, right) {
  // Отсутствие prerelease означает более новую версию.
  if (!left.length && !right.length) return 0;
  if (!left.length) return 1;
  if (!right.length) return -1;

  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (a === b) continue;

    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
      const aBig = BigInt(a);
      const bBig = BigInt(b);
      if (aBig === bBig) continue;
      return aBig < bBig ? -1 : 1;
    }
    if (aNumeric) return -1;
    if (bNumeric) return 1;
    return a < b ? -1 : 1;
  }
  return 0;
}

/** Сравнение semver: -1, 0 или 1. Невалидные версии считаются старыми. */
function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;

  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

function isCompatible(manifest, appVersion) {
  return compareVersions(appVersion, manifest.minAppVersion) >= 0;
}

/** Путь внутри пакета: только относительный, без «..», абсолютных путей и дисков. */
function isSafeRelativePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 240) return false;
  if (!SAFE_FILE_RE.test(value)) return false;
  if (value.startsWith('/') || value.includes('\\') || value.includes('\0')) return false;
  if (/^[A-Za-z]:/.test(value)) return false;
  const segments = value.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return false;
  }
  return true;
}

function normalizeString(value, { max, fallback = '' } = {}) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return max ? trimmed.slice(0, max) : trimmed;
}

function normalizeUrl(value) {
  const text = normalizeString(value, { max: 500 });
  return SAFE_URL_RE.test(text) ? text : '';
}

function normalizeAuthor(value) {
  if (typeof value === 'string') {
    const name = normalizeString(value, { max: 80 });
    return name ? { name, url: '' } : null;
  }
  if (!isPlainObject(value)) return null;
  const name = normalizeString(value.name, { max: 80 });
  if (!name) return null;
  return { name, url: normalizeUrl(value.url) };
}

function normalizeTagsList(value, maxItems = 100) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    const text = typeof raw === 'string' ? raw.trim().slice(0, 120) : '';
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeSetting(raw, index, errors) {
  if (!isPlainObject(raw)) {
    errors.push(`settings[${index}]: ожидается объект`);
    return null;
  }

  const key = raw.key;
  if (typeof key !== 'string' || !SETTING_KEY_RE.test(key)) {
    errors.push(`settings[${index}].key: нужен ключ вида lower_snake_case`);
    return null;
  }

  const type = SETTING_TYPES.includes(raw.type) ? raw.type : '';
  if (!type) {
    errors.push(
      `settings[${index}].type: boolean, string, number, range, select, color, textarea, tags, secret, action или section`,
    );
    return null;
  }

  const title = normalizeString(raw.title, { max: 80 });
  if (!title) {
    errors.push(`settings[${index}].title: обязателен`);
    return null;
  }

  const description = normalizeString(raw.description, { max: 300 });
  const placeholder = normalizeString(raw.placeholder, { max: 80 });
  const setting = { key, type, title, description };
  if (placeholder) setting.placeholder = placeholder;

  if (
    isPlainObject(raw.showIf) &&
    typeof raw.showIf.key === 'string' &&
    SETTING_KEY_RE.test(raw.showIf.key)
  ) {
    const cond = { key: raw.showIf.key };
    if (
      raw.showIf.equals !== undefined &&
      ['boolean', 'string', 'number'].includes(typeof raw.showIf.equals)
    ) {
      cond.equals = raw.showIf.equals;
    } else if (
      raw.showIf.notEquals !== undefined &&
      ['boolean', 'string', 'number'].includes(typeof raw.showIf.notEquals)
    ) {
      cond.notEquals = raw.showIf.notEquals;
    }
    if ('equals' in cond || 'notEquals' in cond) {
      setting.showIf = cond;
    }
  }

  if (type === 'boolean') {
    setting.default = raw.default === true;
  } else if (type === 'string') {
    setting.default = typeof raw.default === 'string' ? raw.default.slice(0, 1000) : '';
    setting.maxLength = Math.min(1000, Math.max(1, Number(raw.maxLength) || 200));
  } else if (type === 'textarea') {
    setting.default = typeof raw.default === 'string' ? raw.default.slice(0, 4000) : '';
    setting.maxLength = Math.min(4000, Math.max(1, Number(raw.maxLength) || 1000));
  } else if (type === 'color') {
    const rawColor = typeof raw.default === 'string' ? raw.default.trim() : '';
    setting.default = COLOR_RE.test(rawColor) ? rawColor.toLowerCase() : '#8c84a9';
  } else if (type === 'secret') {
    // Значение секрета хранится отдельно через safeStorage и никогда не пишется в settings.
    setting.default = '';
    setting.maxLength = Math.min(4096, Math.max(1, Number(raw.maxLength) || 1000));
  } else if (type === 'action' || type === 'section') {
    if (type === 'action') {
      setting.buttonLabel = normalizeString(raw.buttonLabel, { max: 48 }) || title;
    }
    setting.default = null;
  } else if (type === 'tags') {
    setting.maxItems = Math.min(200, Math.max(1, Math.round(Number(raw.maxItems) || 100)));
    setting.default = normalizeTagsList(raw.default, setting.maxItems);
  } else if (type === 'number' || type === 'range') {
    const min = Number.isFinite(Number(raw.min)) ? Number(raw.min) : 0;
    const max = Number.isFinite(Number(raw.max)) ? Number(raw.max) : 100;
    setting.min = min;
    setting.max = Math.max(min, max);
    setting.step = Math.max(0.001, Number(raw.step) || 1);
    if (type === 'range') {
      const unit = normalizeString(raw.unit, { max: 16 });
      if (unit) setting.unit = unit;
    }
    const fallback = Number.isFinite(Number(raw.default)) ? Number(raw.default) : min;
    setting.default = Math.min(setting.max, Math.max(setting.min, fallback));
  } else {
    const options = Array.isArray(raw.options) ? raw.options : [];
    setting.options = options
      .filter(
        (option) =>
          isPlainObject(option) &&
          typeof option.value === 'string' &&
          option.value.length > 0 &&
          option.value.length <= 80,
      )
      .slice(0, 30)
      .map((option) => ({
        value: option.value,
        label: normalizeString(option.label, { max: 80 }) || option.value,
      }));
    if (!setting.options.length) {
      errors.push(`settings[${index}].options: нужен хотя бы один вариант`);
      return null;
    }
    const fallback = setting.options[0].value;
    setting.default =
      typeof raw.default === 'string' && setting.options.some((item) => item.value === raw.default)
        ? raw.default
        : fallback;
  }

  return setting;
}

/** Проверка хоста для networkHosts: вне dev-режима запрещены localhost, IP и маски публичных суффиксов. */
function isDevOnlyHost(rawHost) {
  const value = typeof rawHost === 'string' ? rawHost.trim().toLowerCase() : '';
  const bare = value.replace(/^\[|\]$/g, '');
  if (bare === 'localhost' || bare.endsWith('.localhost') || bare === '::1') return true;
  if (net.isIP(bare) === 4 && bare.startsWith('127.')) return true;
  return false;
}

function isAllowedNetworkHost(rawHost, { allowDevHosts = false } = {}) {
  const value = typeof rawHost === 'string' ? rawHost.trim().toLowerCase() : '';
  if (!value || value.length > 253 || value.endsWith('.')) return false;

  const bare = value.replace(/^\[|\]$/g, '');
  if (bare === '::1') return allowDevHosts === true;

  if (!HOST_RE.test(value)) return false;

  const isWildcard = value.startsWith('*.');
  const base = isWildcard ? value.slice(2) : value;
  const labels = base.split('.');

  if (base === 'localhost' || base.endsWith('.localhost')) {
    return allowDevHosts === true;
  }

  // Любые IP-литералы (loopback, приватные и публичные) вне dev-режима запрещены;
  // в dev-режиме допускается только loopback 127.x / ::1 без wildcard.
  if (net.isIP(base) !== 0) {
    return allowDevHosts === true && !isWildcard && net.isIP(base) === 4 && base.startsWith('127.');
  }

  // Числовые/hex/восьмеричные формы IPv4 (127.1, 2130706433, 0177.0.0.1) и числовые TLD.
  if (
    labels.every((label) => /^(?:0x[0-9a-f]+|\d+)$/i.test(label)) ||
    /^\d+$/.test(labels[labels.length - 1])
  ) {
    return false;
  }

  if (
    base === 'local' ||
    base.endsWith('.local') ||
    base === 'internal' ||
    base.endsWith('.internal') ||
    base === 'arpa' ||
    base.endsWith('.arpa')
  ) {
    return false;
  }

  if (isWildcard) {
    if (labels.length < 2) return false;
    if (PUBLIC_SUFFIX_2L.has(base)) return false;
    if (labels.length === 2) {
      if (labels[1].length === 2 && SECOND_LEVEL_DOMAINS.has(labels[0])) return false;
    }
    return true;
  }

  if (labels.length < 2) return false;
  return true;
}

function normalizeUpdateSpec(raw, { allowDevHosts = false } = {}, errors = []) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim().slice(0, 500);
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      errors.push('update: нужен корректный https-адрес');
      return null;
    }
    const local = allowDevHosts && parsed.protocol === 'http:' && isDevOnlyHost(parsed.hostname);
    if (
      (parsed.protocol !== 'https:' && !local) ||
      !isAllowedNetworkHost(parsed.hostname, { allowDevHosts })
    ) {
      errors.push('update: разрешён только публичный https-адрес');
      return null;
    }
    return { type: 'url', url: parsed.href };
  }
  if (!isPlainObject(raw)) {
    errors.push('update: ожидается объект или https-адрес');
    return null;
  }
  if (typeof raw.github === 'string' && raw.github.trim()) {
    const repo = raw.github.trim();
    if (!GITHUB_REPO_RE.test(repo)) {
      errors.push('update.github: нужен формат owner/repo');
      return null;
    }
    const assetPattern = normalizeString(raw.assetPattern, { max: 80 });
    return {
      type: 'github',
      github: repo,
      ...(assetPattern ? { assetPattern } : {}),
      prerelease: raw.prerelease === true,
    };
  }
  if (typeof raw.url === 'string' && raw.url.trim()) {
    const trimmed = raw.url.trim().slice(0, 500);
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      errors.push('update.url: нужен корректный https-адрес');
      return null;
    }
    const local = allowDevHosts && parsed.protocol === 'http:' && isDevOnlyHost(parsed.hostname);
    if (
      (parsed.protocol !== 'https:' && !local) ||
      !isAllowedNetworkHost(parsed.hostname, { allowDevHosts })
    ) {
      errors.push('update.url: разрешён только публичный https-адрес');
      return null;
    }
    return { type: 'url', url: parsed.href };
  }
  errors.push('update: укажите github ("owner/repo") или url ("https://...")');
  return null;
}

function normalizeContentScripts(raw, permissions, errors, warnings) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    errors.push('contentScripts: ожидается массив');
    return [];
  }
  const out = [];
  const seenIds = new Set();
  for (let index = 0; index < raw.slice(0, 10).length; index += 1) {
    const item = raw[index];
    if (!isPlainObject(item)) {
      errors.push(`contentScripts[${index}]: ожидается объект`);
      continue;
    }
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `cs-${index + 1}`;
    if (!LOCAL_ID_RE.test(id)) {
      errors.push(`contentScripts[${index}].id: некорректный id`);
      continue;
    }
    if (seenIds.has(id)) {
      errors.push(`contentScripts[${index}].id: id «${id}» повторяется`);
      continue;
    }
    seenIds.add(id);

    let file = '';
    if (item.file !== undefined && item.file !== '') {
      if (
        typeof item.file !== 'string' ||
        !item.file.endsWith('.js') ||
        !isSafeRelativePath(item.file)
      ) {
        errors.push(`contentScripts[${index}].file: нужен относительный путь к .js`);
        continue;
      }
      file = item.file;
    }

    const css = [];
    if (item.css !== undefined) {
      const list = Array.isArray(item.css) ? item.css : [item.css];
      for (const cssPath of list.slice(0, 8)) {
        if (
          typeof cssPath !== 'string' ||
          !cssPath.endsWith('.css') ||
          !isSafeRelativePath(cssPath)
        ) {
          errors.push(`contentScripts[${index}].css: нужен относительный путь к .css`);
          continue;
        }
        if (!css.includes(cssPath)) css.push(cssPath);
      }
    }

    if (!file && !css.length) {
      errors.push(`contentScripts[${index}]: укажите file (.js) или css (.css)`);
      continue;
    }

    const target = ['page', 'chat', 'both'].includes(item.target) ? item.target : 'page';
    const matches = Array.isArray(item.matches)
      ? item.matches
          .filter((m) => typeof m === 'string' && m.trim() && m.trim().length <= 200)
          .map((m) => m.trim())
          .slice(0, 10)
      : ['*'];

    if (file && !permissions.includes('page:script')) {
      warnings.push(`contentScripts[${index}]: для file нужен page:script в permissions`);
    }
    if (css.length && !permissions.includes('page:css')) {
      warnings.push(`contentScripts[${index}]: для css нужен page:css в permissions`);
    }

    out.push({
      id,
      file,
      css,
      matches: matches.length ? matches : ['*'],
      target,
    });
  }
  return out;
}

/**
 * Разбирает и нормализует plugin.json.
 * @returns {{ ok: boolean, manifest: object|null, errors: string[], warnings: string[] }}
 */
function validateManifest(raw, options = {}) {
  const errors = [];
  const warnings = [];
  const allowDevHosts = options?.allowDevHosts === true;

  if (!isPlainObject(raw)) {
    return { ok: false, manifest: null, errors: ['plugin.json: ожидается JSON-объект'], warnings };
  }

  const id = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : '';
  if (!ID_RE.test(id) || id.length > 64) {
    errors.push('id: нужен идентификатор вида app.author.plugin (латиница, цифры, точки и дефисы)');
  }

  const name = normalizeString(raw.name, { max: 80 });
  if (!name) errors.push('name: обязательное короткое название');

  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  if (!isSemver(version)) errors.push('version: нужна семантическая версия, например 1.2.0');

  const apiVersion = Number(raw.apiVersion);
  if (apiVersion !== API_VERSION) {
    errors.push(`apiVersion: поддерживается только ${API_VERSION}`);
  }

  const minAppVersion = typeof raw.minAppVersion === 'string' ? raw.minAppVersion.trim() : '0.0.0';
  if (!isSemver(minAppVersion)) errors.push('minAppVersion: нужна семантическая версия');

  const description = normalizeString(raw.description, { max: 600 });
  if (!description) errors.push('description: расскажите, что делает плагин');

  const author = normalizeAuthor(raw.author);
  if (!author) errors.push('author: имя автора обязательно');

  const license = normalizeString(raw.license, { max: 64 }) || 'UNLICENSED';

  const main = typeof raw.main === 'string' && raw.main.trim() ? raw.main.trim() : 'index.js';
  if (!/\.(?:m?js)$/.test(main) || !isSafeRelativePath(main) || !main.includes('.')) {
    errors.push('main: относительный путь к .js или .mjs внутри пакета');
  } else if (path.posix.normalize(main) !== main) {
    errors.push('main: путь должен быть нормализован (без ./ и ..)');
  }

  let icon = '';
  if (raw.icon !== undefined && raw.icon !== '') {
    if (typeof raw.icon !== 'string' || !isSafeRelativePath(raw.icon) || !ICON_RE.test(raw.icon)) {
      errors.push('icon: относительный путь к png, jpg, webp или svg');
    } else {
      icon = raw.icon;
    }
  }

  const screenshots = [];
  if (raw.screenshots !== undefined) {
    if (!Array.isArray(raw.screenshots)) {
      errors.push('screenshots: ожидается массив путей');
    } else if (raw.screenshots.length > 4) {
      errors.push('screenshots: не больше 4 изображений');
    } else {
      for (const shot of raw.screenshots) {
        if (typeof shot !== 'string' || !isSafeRelativePath(shot) || !ICON_RE.test(shot)) {
          errors.push('screenshots: только относительные png, jpg, webp или svg');
          continue;
        }
        if (!screenshots.includes(shot)) screenshots.push(shot);
      }
    }
  }

  const permissions = [];
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions)) {
      errors.push('permissions: ожидается массив');
    } else {
      for (const permission of raw.permissions) {
        if (typeof permission !== 'string' || !isKnownPermission(permission)) {
          errors.push(`permissions: неизвестное разрешение «${String(permission).slice(0, 40)}»`);
          continue;
        }
        if (!permissions.includes(permission)) permissions.push(permission);
      }
    }
  }
  if (permissions.length > 30) errors.push('permissions: не больше 30 разрешений');

  const networkHosts = [];
  if (raw.networkHosts !== undefined) {
    if (!Array.isArray(raw.networkHosts)) {
      errors.push('networkHosts: ожидается массив хостов');
    } else {
      for (const host of raw.networkHosts.slice(0, 30)) {
        const value = typeof host === 'string' ? host.trim().toLowerCase() : '';
        const normalized = value === '[::1]' ? '::1' : value;
        if (!isAllowedNetworkHost(normalized, { allowDevHosts })) {
          errors.push(`networkHosts: некорректный хост «${String(host).slice(0, 60)}»`);
          continue;
        }
        if (!networkHosts.includes(normalized)) networkHosts.push(normalized);
      }
    }
  }
  if (permissions.includes('network') && networkHosts.length === 0) {
    warnings.push('networkHosts не указаны: разрешены любые публичные https-хосты');
  }
  if (!permissions.includes('network') && networkHosts.length) {
    warnings.push('networkHosts указаны, но разрешение network не запрошено');
  }

  // Косметический пак — только CSS: никаких скриптов, сети и навигации.
  const cosmetic = raw.cosmetic === true;
  if (raw.cosmetic !== undefined && typeof raw.cosmetic !== 'boolean') {
    errors.push('cosmetic: ожидается true или false');
  }
  const isModule = raw.module === true;
  if (raw.module !== undefined && typeof raw.module !== 'boolean') {
    errors.push('module: ожидается true или false');
  }
  if (cosmetic) {
    if (!permissions.includes('page:css')) {
      errors.push('cosmetic: косметическому паку нужно разрешение page:css');
    }
    const extra = permissions.filter((permission) => permission !== 'page:css');
    if (extra.length) {
      errors.push(`cosmetic: косметическому паку нельзя разрешения ${extra.join(', ')}`);
    }
    if (isModule) {
      errors.push('cosmetic: косметическому паку нельзя module: true');
    }
  }

  const settings = [];
  if (raw.settings !== undefined) {
    const maxSettings = LIMITS.maxSettings || 64;
    if (!Array.isArray(raw.settings)) {
      errors.push('settings: ожидается массив');
    } else if (raw.settings.length > maxSettings) {
      errors.push(`settings: не больше ${maxSettings} настроек`);
    } else {
      const keys = new Set();
      raw.settings.forEach((item, index) => {
        const setting = normalizeSetting(item, index, errors);
        if (!setting) return;
        if (keys.has(setting.key)) {
          errors.push(`settings[${index}].key: ключ «${setting.key}» повторяется`);
          return;
        }
        keys.add(setting.key);
        settings.push(setting);
      });
    }
  }

  const homepage = normalizeUrl(raw.homepage);
  const source = normalizeUrl(raw.source);
  if (raw.homepage && !homepage) warnings.push('homepage: нужен https-адрес');
  if (raw.source && !source) warnings.push('source: нужен https-адрес');

  const changelog = normalizeString(raw.changelog, { max: 4000 });
  const categories = Array.isArray(raw.categories)
    ? raw.categories
        .filter((item) => typeof item === 'string' && /^[a-z0-9-]{1,24}$/.test(item))
        .slice(0, 5)
    : [];
  const update = normalizeUpdateSpec(raw.update, { allowDevHosts }, errors);
  const contentScripts = normalizeContentScripts(raw.contentScripts, permissions, errors, warnings);

  if (errors.length) {
    return { ok: false, manifest: null, errors, warnings };
  }

  return {
    ok: true,
    manifest: {
      id,
      name,
      version,
      apiVersion: API_VERSION,
      minAppVersion,
      description,
      author,
      license,
      homepage,
      source,
      main,
      icon,
      screenshots,
      permissions,
      networkHosts,
      cosmetic,
      module: cosmetic ? false : isModule,
      settings,
      contentScripts,
      update,
      changelog,
      categories,
    },
    errors,
    warnings,
  };
}

/** Значения настроек по умолчанию + сохранённые значения правильного типа. */
function settingsDefaults(manifest) {
  const values = {};
  for (const setting of manifest.settings || []) {
    if (setting.type === 'secret' || setting.type === 'action' || setting.type === 'section') {
      continue;
    }
    values[setting.key] = Array.isArray(setting.default) ? [...setting.default] : setting.default;
  }
  return values;
}

function normalizeSettingValue(setting, value) {
  if (!setting) return undefined;
  if (setting.type === 'boolean') return value === true;
  if (setting.type === 'string') {
    return typeof value === 'string' ? value.slice(0, setting.maxLength || 1000) : setting.default;
  }
  if (setting.type === 'textarea') {
    return typeof value === 'string' ? value.slice(0, setting.maxLength || 4000) : setting.default;
  }
  if (setting.type === 'color') {
    const raw = typeof value === 'string' ? value.trim() : '';
    return COLOR_RE.test(raw) ? raw.toLowerCase() : setting.default;
  }
  if (setting.type === 'number' || setting.type === 'range') {
    const number = Number(value);
    if (!Number.isFinite(number)) return setting.default;
    return Math.min(setting.max, Math.max(setting.min, number));
  }
  if (setting.type === 'tags') {
    return Array.isArray(value)
      ? normalizeTagsList(value, setting.maxItems || 100)
      : [...(setting.default || [])];
  }
  if (setting.type === 'select') {
    return setting.options.some((option) => option.value === value) ? value : setting.default;
  }
  return undefined;
}

function applySettings(manifest, saved) {
  const values = settingsDefaults(manifest);
  if (!isPlainObject(saved)) return values;
  const byKey = new Map((manifest.settings || []).map((setting) => [setting.key, setting]));
  for (const [key, value] of Object.entries(saved)) {
    const setting = byKey.get(key);
    if (
      !setting ||
      setting.type === 'secret' ||
      setting.type === 'action' ||
      setting.type === 'section'
    ) {
      continue;
    }
    values[key] = normalizeSettingValue(setting, value);
  }
  return values;
}

module.exports = {
  LIMITS,
  isSemver,
  parseVersion,
  compareVersions,
  isCompatible,
  isSafeRelativePath,
  isDevOnlyHost,
  isAllowedNetworkHost,
  validateManifest,
  settingsDefaults,
  applySettings,
  normalizeSettingValue,
  isPlainObject,
};
