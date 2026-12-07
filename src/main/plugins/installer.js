'use strict';

const { session, nativeImage } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { readZip } = require('./zip');
const {
  validateManifest,
  applySettings,
  settingsDefaults,
  isSafeRelativePath,
  isAllowedNetworkHost,
} = require('./manifest');
const {
  SIGNATURE_FILES,
  sha256,
  verifyEmbeddedSignature,
  verifySignature,
} = require('./signature');
const { signerFingerprint, publisherOf } = require('./update-trust');
const { trustNotice, needsTrustWarning } = require('./plugin-trust');
const { fetchWithSafeRedirects, isLoopbackHost, readResponseLimited } = require('./net-guard');
const { LIMITS } = require('./constants');
const { describePermissions, baselinePermissions, resolvePermissions } = require('./permissions');
const state = require('./state');

const BLOCKED_PACKAGE_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.com',
  '.msi',
  '.msp',
  '.scr',
  '.pif',
  '.vbs',
  '.vbe',
  '.wsf',
  '.wsh',
  '.ps1',
  '.psm1',
  '.psd1',
  '.sh',
  '.bash',
  '.zsh',
  '.csh',
  '.ksh',
  '.command',
  '.app',
  '.dmg',
  '.pkg',
  '.deb',
  '.rpm',
  '.appimage',
  '.desktop',
  '.lnk',
  '.url',
  '.dll',
  '.so',
  '.dylib',
  '.node',
  '.sys',
  '.drv',
  '.cpl',
  '.inf',
  '.reg',
  '.hta',
  '.jar',
]);

const RESERVED_PACKAGE_PATH_RE = /^(?:__data(?:\/|$)|__octo_)/i;

function checkPackageFilePaths(files) {
  for (const name of files.keys()) {
    if (RESERVED_PACKAGE_PATH_RE.test(name)) {
      return `Зарезервированный путь внутри пакета: «${name}»`;
    }
    const ext = path.posix.extname(name).toLowerCase();
    if (ext && BLOCKED_PACKAGE_EXTENSIONS.has(ext)) {
      return `Исполняемый файл «${name}» запрещён в пакете плагина`;
    }
  }
  return '';
}

/**
 * Установка, проверка манифеста и удаление плагинов.
 *
 * Пакет сначала распаковывается в память, проверяется по манифесту — и
 * затем попадает на диск. Запись идёт во временную папку с атомарной заменой,
 * чтобы прерванная установка не оставила полурабочий плагин.
 */

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

let downloadSession = null;

function getDownloadSession() {
  if (downloadSession) return downloadSession;
  downloadSession = session.fromPartition('octo-plugin-download', { cache: false });
  downloadSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  return downloadSession;
}

function isDevMode() {
  return Boolean(process.env.OCTO_PLUGIN_DEV_DIR);
}

function dataUriFor(name, buffer) {
  if (!name || !Buffer.isBuffer(buffer)) return '';
  const ext = path.posix.extname(name).toLowerCase();
  const mime = MIME[ext];
  if (!mime || buffer.length > LIMITS.iconBytes) return '';
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

function screenshotUriFor(buffer) {
  if (!buffer || buffer.length > LIMITS.iconBytes) return '';
  try {
    const image = nativeImage.createFromBuffer(buffer);
    if (image.isEmpty()) return '';
    const size = image.getSize();
    const scale = Math.min(1, 640 / Math.max(1, size.width), 360 / Math.max(1, size.height));
    const resized =
      scale < 1
        ? image.resize({
            width: Math.max(1, Math.round(size.width * scale)),
            height: Math.max(1, Math.round(size.height * scale)),
          })
        : image;
    return `data:image/jpeg;base64,${resized.toJPEG(82).toString('base64')}`;
  } catch {
    return '';
  }
}

function findManifest(files) {
  const entry = files.get('plugin.json');
  if (!entry) throw new Error('В пакете нет plugin.json');
  if (entry.length > LIMITS.manifestBytes) throw new Error('plugin.json слишком большой');
  let raw;
  try {
    raw = JSON.parse(entry.toString('utf8'));
  } catch {
    throw new Error('plugin.json — некорректный JSON');
  }
  return raw;
}

/**
 * Разбирает пакет без записи на диск.
 * @param {Buffer} buffer
 * @param {{registryEntry?: object|null, expectedId?: string, allowDevHosts?: boolean}} options
 */
function inspectPackage(
  buffer,
  { registryEntry = null, expectedId = '', allowDevHosts = false } = {},
) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, error: 'Пустой файл плагина' };
  }
  if (buffer.length > LIMITS.packageBytes) {
    return { ok: false, error: `Пакет больше ${Math.round(LIMITS.packageBytes / 1024 / 1024)} МБ` };
  }

  let files;
  try {
    files = readZip(buffer, {
      entries: LIMITS.files,
      entryBytes: LIMITS.fileBytes,
      totalBytes: LIMITS.totalBytes,
    });
  } catch (err) {
    return { ok: false, error: err.message };
  }

  let raw;
  try {
    raw = findManifest(files);
  } catch (err) {
    return { ok: false, error: err.message };
  }

  const validation = validateManifest(raw, { allowDevHosts });
  if (!validation.ok) {
    return { ok: false, error: validation.errors.join('\n'), errors: validation.errors };
  }
  const manifest = validation.manifest;

  if (expectedId && manifest.id !== expectedId) {
    return { ok: false, error: 'Идентификатор в манифесте не совпадает с каталогом' };
  }

  if (!files.has(manifest.main)) {
    return { ok: false, error: `В пакете нет точки входа «${manifest.main}»` };
  }
  if (files.get(manifest.main).length > LIMITS.entryBytes) {
    return {
      ok: false,
      error: `Точка входа больше ${Math.round(LIMITS.entryBytes / 1024 / 1024)} МБ`,
    };
  }
  if (manifest.icon && !files.has(manifest.icon)) {
    return { ok: false, error: `В пакете нет иконки «${manifest.icon}»` };
  }
  for (const shot of manifest.screenshots || []) {
    if (!files.has(shot)) return { ok: false, error: `В пакете нет скриншота «${shot}»` };
  }
  for (const cs of manifest.contentScripts || []) {
    if (cs.file) {
      if (!files.has(cs.file)) {
        return { ok: false, error: `В пакете нет скрипта страницы «${cs.file}»` };
      }
      if (files.get(cs.file).length > LIMITS.pageScriptBytes) {
        return { ok: false, error: `Скрипт страницы «${cs.file}» слишком большой` };
      }
    }
    for (const cssFile of cs.css || []) {
      if (!files.has(cssFile)) {
        return { ok: false, error: `В пакете нет файла стилей «${cssFile}»` };
      }
      if (files.get(cssFile).length > LIMITS.cssBytes) {
        return { ok: false, error: `Файл стилей «${cssFile}» слишком большой` };
      }
    }
  }

  const pathErr = checkPackageFilePaths(files);
  if (pathErr) return { ok: false, error: pathErr };

  const hash = sha256(buffer);

  if (registryEntry) {
    if (manifest.id !== registryEntry.pluginId || manifest.version !== registryEntry.version) {
      return {
        ok: false,
        error: 'Содержимое пакета не совпадает с версией в каталоге',
      };
    }
    if (registryEntry.sha256 && registryEntry.sha256 !== hash) {
      return { ok: false, error: 'SHA-256 пакета не совпадает с каталогом' };
    }
    if (registryEntry.size && registryEntry.size !== buffer.length) {
      return { ok: false, error: 'Размер пакета не совпадает с каталогом' };
    }
  }

  const embedded = verifyEmbeddedSignature(files, { id: manifest.id, version: manifest.version });
  if (embedded.status === 'invalid') {
    return { ok: false, error: embedded.error || 'Встроенная подпись пакета недействительна' };
  }
  let registrySigStatus = 'unsigned';
  if (registryEntry?.signature) {
    registrySigStatus = verifySignature({
      id: manifest.id,
      version: manifest.version,
      sha256: hash,
      signature: registryEntry.signature,
    });
    if (registrySigStatus === 'invalid') {
      return { ok: false, error: 'Подпись пакета в каталоге недействительна' };
    }
  }
  const signature =
    embedded.status === 'verified' || registrySigStatus === 'verified' ? 'verified' : 'unsigned';
  const signatureNote = signature === 'verified' ? '' : embedded.note || '';
  const signer = signerFingerprint({
    files,
    manifest,
    sha256: hash,
    signature,
    registrySignature: registryEntry?.signature || '',
  });

  return {
    ok: true,
    buffer,
    files,
    manifest,
    rawManifest: raw,
    sha256: hash,
    signature,
    signatureNote,
    signer,
    icon: manifest.icon ? dataUriFor(manifest.icon, files.get(manifest.icon)) : '',
    screenshots: (manifest.screenshots || [])
      .map((shot) => screenshotUriFor(files.get(shot)))
      .filter(Boolean),
    size: buffer.length,
    warnings: validation.warnings,
  };
}

function readDirectoryFiles(
  root,
  { prefix = '', depth = 0, files = new Map(), bytes = { total: 0 } } = {},
) {
  if (depth > 6) throw new Error('Слишком глубокая вложенность папок');
  const entries = fs.readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name.startsWith('.')) {
      continue;
    }
    if (entry.name.endsWith('.octoplugin') || entry.name.endsWith('.zip')) continue;
    if (SIGNATURE_FILES.includes(entry.name) && !prefix) continue;
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(root, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Символические ссылки в плагине запрещены');
    if (entry.isDirectory()) {
      readDirectoryFiles(absolute, { prefix: relative, depth: depth + 1, files, bytes });
      continue;
    }
    if (!entry.isFile()) continue;
    if (!isSafeRelativePath(relative)) throw new Error(`Недопустимый путь: ${relative}`);
    if (files.size >= LIMITS.files) throw new Error('Слишком много файлов');
    const st = fs.statSync(absolute);
    if (st.size > LIMITS.fileBytes) throw new Error(`Файл «${relative}» слишком большой`);
    if (bytes.total + st.size > LIMITS.totalBytes) throw new Error('Плагин слишком большой');
    const data = fs.readFileSync(absolute);
    if (data.length > LIMITS.fileBytes) throw new Error(`Файл «${relative}» слишком большой`);
    bytes.total += data.length;
    if (bytes.total > LIMITS.totalBytes) throw new Error('Плагин слишком большой');
    files.set(relative, data);
  }
  return files;
}

/**
 * Разбор распакованной папки для режима разработки (OCTO_PLUGIN_DEV_DIR).
 */
function inspectDirectory(dir, { allowDevHosts = isDevMode() } = {}) {
  let files;
  try {
    files = readDirectoryFiles(dir);
  } catch (err) {
    return { ok: false, error: err.message };
  }

  let raw;
  try {
    raw = findManifest(files);
  } catch (err) {
    return {
      ok: false,
      error:
        err.message === 'plugin.json слишком большой'
          ? err.message
          : 'В папке нет корректного plugin.json',
    };
  }

  const validation = validateManifest(raw, { allowDevHosts });
  if (!validation.ok) {
    return { ok: false, error: validation.errors.join('\n'), errors: validation.errors };
  }
  const manifest = validation.manifest;
  if (!files.has(manifest.main)) {
    return { ok: false, error: `В папке нет точки входа «${manifest.main}»` };
  }
  if (files.get(manifest.main).length > LIMITS.entryBytes) {
    return {
      ok: false,
      error: `Точка входа больше ${Math.round(LIMITS.entryBytes / 1024 / 1024)} МБ`,
    };
  }
  if (manifest.icon && !files.has(manifest.icon)) {
    return { ok: false, error: `В папке нет иконки «${manifest.icon}»` };
  }
  for (const shot of manifest.screenshots || []) {
    if (!files.has(shot)) return { ok: false, error: `В папке нет скриншота «${shot}»` };
  }
  for (const cs of manifest.contentScripts || []) {
    if (cs.file) {
      if (!files.has(cs.file)) {
        return { ok: false, error: `В папке нет скрипта страницы «${cs.file}»` };
      }
      if (files.get(cs.file).length > LIMITS.pageScriptBytes) {
        return { ok: false, error: `Скрипт страницы «${cs.file}» слишком большой` };
      }
    }
    for (const cssFile of cs.css || []) {
      if (!files.has(cssFile)) {
        return { ok: false, error: `В папке нет файла стилей «${cssFile}»` };
      }
      if (files.get(cssFile).length > LIMITS.cssBytes) {
        return { ok: false, error: `Файл стилей «${cssFile}» слишком большой` };
      }
    }
  }

  return {
    ok: true,
    files,
    manifest,
    rawManifest: raw,
    sha256: 'dev',
    icon: manifest.icon ? dataUriFor(manifest.icon, files.get(manifest.icon)) : '',
    screenshots: (manifest.screenshots || [])
      .map((shot) => screenshotUriFor(files.get(shot)))
      .filter(Boolean),
    size: [...files.values()].reduce((sum, data) => sum + data.length, 0),
    warnings: validation.warnings,
    dev: true,
  };
}

const TEXT_PREVIEW_EXTS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.css',
  '.html',
  '.md',
  '.txt',
  '.svg',
]);
const MAX_PREVIEW_FILES = 24;
const MAX_PREVIEW_FILE_BYTES = 64 * 1024;
const MAX_PREVIEW_TOTAL_BYTES = 256 * 1024;

function extractSourcePreview(files, manifest) {
  if (!(files instanceof Map)) return { files: [], omittedFilesCount: 0 };
  const required = new Set();
  if (manifest?.main) required.add(manifest.main);
  for (const cs of manifest?.contentScripts || []) {
    if (cs?.file) required.add(cs.file);
    for (const cssFile of cs?.css || []) required.add(cssFile);
  }
  const candidates = [];
  for (const [name, buf] of files.entries()) {
    if (!Buffer.isBuffer(buf)) continue;
    const ext = path.extname(name).toLowerCase();
    const isCodeOrText = TEXT_PREVIEW_EXTS.has(ext) || required.has(name);
    if (!isCodeOrText) continue;
    candidates.push([name, buf]);
  }
  candidates.sort(([a], [b]) => {
    if (a === manifest?.main) return -1;
    if (b === manifest?.main) return 1;
    if (a === 'plugin.json') return -1;
    if (b === 'plugin.json') return 1;
    if (required.has(a) && !required.has(b)) return -1;
    if (required.has(b) && !required.has(a)) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });

  const out = [];
  let total = 0;
  for (const [name, buf] of candidates.slice(0, MAX_PREVIEW_FILES)) {
    const remaining = MAX_PREVIEW_TOTAL_BYTES - total;
    if (remaining <= 0) break;
    const limit = Math.min(MAX_PREVIEW_FILE_BYTES, remaining);
    const truncated = buf.length > limit;
    const slice = truncated ? buf.subarray(0, limit) : buf;
    const hasNullBytes = slice.includes(0);
    total += slice.length;
    out.push({
      path: name,
      size: buf.length,
      truncated,
      ...(hasNullBytes ? { hasNullBytes: true } : {}),
      content: slice.toString('utf8').replace(/\u0000/g, '\uFFFD'),
    });
  }
  return { files: out, omittedFilesCount: Math.max(0, candidates.length - out.length) };
}

/** Данные для диалога подтверждения. */
function preview(inspection, { source = 'file', entry = null } = {}) {
  if (!inspection?.ok) return null;
  const permissions = describePermissions(inspection.manifest.permissions);
  const extracted = extractSourcePreview(inspection.files, inspection.manifest);
  const signature = inspection.signature || 'unsigned';
  const signatureNote = inspection.signatureNote || '';
  const summaryForTrust = { signature, signatureNote, permissions };
  return {
    id: inspection.manifest.id,
    name: inspection.manifest.name,
    version: inspection.manifest.version,
    author: inspection.manifest.author,
    description: inspection.manifest.description,
    license: inspection.manifest.license,
    homepage: inspection.manifest.homepage,
    source,
    registryVersion: entry?.version || '',
    signature,
    signatureNote,
    trustNotice: trustNotice(summaryForTrust),
    needsTrustWarning: needsTrustWarning(summaryForTrust),
    permissions,
    baseline: baselinePermissions(),
    networkHosts: inspection.manifest.networkHosts || [],
    icon: inspection.icon || '',
    size: inspection.size,
    sourceFiles: extracted.files,
    omittedFilesCount: extracted.omittedFilesCount,
  };
}

function writeFiles(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, data] of files) {
    const target = path.join(dir, ...name.split('/'));
    const relative = path.relative(dir, target);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`Недопустимый путь файла: ${name}`);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data, { mode: 0o644 });
  }
}

function installRecord(inspection, { source, registryUrl = '', previous = null, keepData = true }) {
  const manifest = inspection.manifest;
  const now = new Date().toISOString();
  const inherit = previous && keepData !== false ? previous : null;
  const previousSettings = inherit?.settings || {};
  const values = applySettings(manifest, previousSettings);
  const permissionOverrides =
    inherit?.permissionOverrides && typeof inherit.permissionOverrides === 'object'
      ? { ...inherit.permissionOverrides }
      : {};
  const permissions = resolvePermissions(manifest.permissions, permissionOverrides);

  return {
    id: manifest.id,
    version: manifest.version,
    name: manifest.name,
    author: manifest.author,
    description: manifest.description,
    license: manifest.license,
    homepage: manifest.homepage,
    sourceCode: manifest.source,
    enabled: previous ? previous.enabled === true : true,
    autoUpdate: previous ? previous.autoUpdate !== false : true,
    source,
    registryUrl,
    installedAt: previous?.installedAt || now,
    updatedAt: now,
    sha256: inspection.sha256,
    signature: inspection.signature || 'unsigned',
    signatureNote: inspection.signatureNote || '',
    publisher: publisherOf(inspection),
    permissions,
    permissionOverrides,
    networkHosts: manifest.networkHosts,
    settings: values,
    storage: inherit?.storage && typeof inherit.storage === 'object' ? { ...inherit.storage } : {},
    secrets: inherit?.secrets && typeof inherit.secrets === 'object' ? { ...inherit.secrets } : {},
    manifest,
    icon: inspection.icon,
    screenshots: inspection.screenshots || [],
    lastError: null,
    dev: false,
    pendingUpdate: null,
  };
}

function historyEntry(record) {
  return {
    version: record.version,
    name: record.name,
    author: record.author,
    publisher: record.publisher || null,
    signature: record.signature || 'unsigned',
    description: record.description,
    license: record.license,
    homepage: record.homepage,
    sourceCode: record.sourceCode,
    installedAt: record.installedAt,
    updatedAt: record.updatedAt,
    sha256: record.sha256,
    manifest: record.manifest,
    permissions: record.permissions,
    permissionOverrides: record.permissionOverrides || {},
    networkHosts: record.networkHosts,
    source: record.source,
    registryUrl: record.registryUrl,
    icon: record.icon,
    screenshots: record.screenshots,
    settings: record.settings,
  };
}

function backupVersion(record, target) {
  if (!record?.version || !fs.existsSync(target)) return null;
  const dir = path.join(state.versionsDir(record.id), record.version);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.cpSync(target, dir, { recursive: true });
  return historyEntry(record);
}

function trimHistory(id, history) {
  while (history.length > 3) {
    const removed = history.pop();
    if (removed?.version) {
      fs.rmSync(path.join(state.versionsDir(id), removed.version), {
        recursive: true,
        force: true,
      });
    }
  }
}

/**
 * Записывает проверенный плагин в userData.
 * @returns {{ ok: boolean, error?: string, record?: object }}
 */
function install(inspection, options = {}) {
  if (!inspection?.ok) return { ok: false, error: inspection?.error || 'Пакет не проверен' };

  const existing = state.get(inspection.manifest.id);
  if (!existing && state.stats().installed >= LIMITS.maxPlugins) {
    return { ok: false, error: `Установлено уже ${LIMITS.maxPlugins} плагинов` };
  }

  const id = inspection.manifest.id;
  const root = state.pluginsDir();
  const target = state.pluginDir(id);
  const stamp = crypto.randomUUID();
  const temp = path.join(root, `.tmp-${id}-${stamp}`);
  const backup = path.join(root, `.old-${id}-${stamp}`);
  const history = Array.isArray(existing?.history) ? [...existing.history] : [];
  let swapped = false;

  try {
    state.ensureDirs();
    writeFiles(temp, inspection.files);

    if (fs.existsSync(target)) fs.renameSync(target, backup);
    try {
      fs.renameSync(temp, target);
      swapped = true;
    } catch (err) {
      if (fs.existsSync(backup) && !fs.existsSync(target)) fs.renameSync(backup, target);
      throw err;
    }

    const keepData = options.keepData !== false;
    const record = installRecord(inspection, { ...options, previous: existing, keepData });
    let backedUpVersion = '';
    if (existing && fs.existsSync(backup)) {
      try {
        const entry = backupVersion(existing, backup);
        if (entry) {
          backedUpVersion = entry.version;
          const deduped = history.filter((item) => item?.version !== entry.version);
          deduped.unshift(entry);
          record.history = deduped;
        } else {
          record.history = history;
        }
      } catch {
        record.history = history;
      }
    } else {
      record.history = history;
    }

    const saved = state.set(record);
    if (saved === false) {
      if (backedUpVersion) {
        fs.rmSync(path.join(state.versionsDir(id), backedUpVersion), {
          recursive: true,
          force: true,
        });
      }
      throw new Error('Не удалось сохранить состояние плагинов');
    }

    trimHistory(id, record.history);
    if (typeof state.patch === 'function' && record.history.length !== history.length) {
      state.patch(id, { history: record.history });
    }
    if (fs.existsSync(backup)) fs.rmSync(backup, { recursive: true, force: true });
    if (existing && !keepData) {
      if (typeof state.removePluginStorage === 'function') state.removePluginStorage(id);
      if (typeof state.removePluginDataDir === 'function') state.removePluginDataDir(id);
    }

    return { ok: true, record, dataKept: Boolean(existing) && keepData };
  } catch (err) {
    try {
      fs.rmSync(temp, { recursive: true, force: true });
      if (swapped && fs.existsSync(backup)) {
        fs.rmSync(target, { recursive: true, force: true });
        fs.renameSync(backup, target);
      } else if (fs.existsSync(backup) && !fs.existsSync(target)) {
        fs.renameSync(backup, target);
      }
    } catch {
      /* уборка не должна скрывать исходную ошибку */
    }
    return { ok: false, error: `Не удалось записать плагин: ${err.message}` };
  }
}

function rollback(id, version) {
  const record = state.get(id);
  if (!record) return { ok: false, error: 'Плагин не найден' };
  if (record.dev) return { ok: false, error: 'Для dev-плагина откат не нужен' };
  if (record.version === version) return { ok: false, error: 'Эта версия уже установлена' };

  const history = Array.isArray(record.history) ? record.history : [];
  const entry = history.find((item) => item.version === version);
  if (!entry) return { ok: false, error: 'Такая версия не найдена в истории' };
  if (!entry.manifest) return { ok: false, error: 'В истории нет манифеста версии' };

  const target = state.pluginDir(id);
  const backupDir = path.join(state.versionsDir(id), version);
  if (!fs.existsSync(backupDir)) {
    return { ok: false, error: 'Резервная копия версии не найдена' };
  }

  let currentEntry = null;
  const stamp = crypto.randomUUID();
  const staged = path.join(state.pluginsDir(), `.tmp-rollback-${id}-${stamp}`);
  const tempOld = path.join(state.pluginsDir(), `.rollback-${id}-${stamp}`);
  let swapped = false;
  try {
    state.ensureDirs();
    fs.cpSync(backupDir, staged, { recursive: true });
    if (fs.existsSync(target)) fs.renameSync(target, tempOld);
    try {
      fs.renameSync(staged, target);
      swapped = true;
    } catch (err) {
      if (fs.existsSync(tempOld) && !fs.existsSync(target)) fs.renameSync(tempOld, target);
      throw err;
    }

    currentEntry = fs.existsSync(tempOld) ? backupVersion(record, tempOld) : null;

    const manifest = entry.manifest;
    const permissionOverrides =
      record.permissionOverrides && typeof record.permissionOverrides === 'object'
        ? { ...record.permissionOverrides }
        : entry.permissionOverrides && typeof entry.permissionOverrides === 'object'
          ? { ...entry.permissionOverrides }
          : {};
    const permissions = resolvePermissions(manifest.permissions || [], permissionOverrides);

    const restored = {
      ...record,
      version: entry.version,
      name: entry.name || manifest?.name || record.name,
      author: entry.author || manifest?.author || record.author,
      publisher: entry.publisher || record.publisher || null,
      signature: entry.signature || 'unsigned',
      description:
        entry.description !== undefined
          ? entry.description
          : (manifest?.description ?? record.description),
      license: entry.license || manifest?.license || record.license,
      homepage:
        entry.homepage !== undefined ? entry.homepage : (manifest?.homepage ?? record.homepage),
      sourceCode:
        entry.sourceCode !== undefined ? entry.sourceCode : (manifest?.source ?? record.sourceCode),
      installedAt: entry.installedAt || record.installedAt,
      updatedAt: new Date().toISOString(),
      sha256: entry.sha256,
      manifest,
      permissions,
      permissionOverrides,
      networkHosts: entry.networkHosts,
      source: entry.source,
      registryUrl: entry.registryUrl,
      icon: entry.icon !== undefined ? entry.icon : record.icon,
      screenshots: entry.screenshots !== undefined ? entry.screenshots : record.screenshots,
      pendingUpdate: null,
      lastError: '',
      crashCount: 0,
      lastCrashAt: 0,
    };
    restored.settings = applySettings(entry.manifest || { settings: [] }, record.settings);
    restored.history = [
      ...(currentEntry ? [currentEntry] : []),
      ...history.filter(
        (item) => item.version !== version && item.version !== currentEntry?.version,
      ),
    ];
    const saved = state.set(restored);
    if (saved === false) {
      throw new Error('Не удалось сохранить состояние плагинов');
    }
    trimHistory(id, restored.history);
    if (fs.existsSync(tempOld)) fs.rmSync(tempOld, { recursive: true, force: true });
    fs.rmSync(backupDir, { recursive: true, force: true });
    return { ok: true, record: restored };
  } catch (err) {
    try {
      fs.rmSync(staged, { recursive: true, force: true });
      if (swapped && fs.existsSync(tempOld)) {
        fs.rmSync(target, { recursive: true, force: true });
        fs.renameSync(tempOld, target);
      } else if (fs.existsSync(tempOld) && !fs.existsSync(target)) {
        fs.renameSync(tempOld, target);
      }
    } catch {
      /* восстановление уже не критично */
    }
    return { ok: false, error: `Не удалось откатить версию: ${err.message}` };
  }
}

function remove(id) {
  state.remove(id);
  state.removePluginDir(id);
}

/**
 * Проверяет, что папка и точка входа установленного плагина существуют.
 */
function verifyInstalled(record) {
  if (!record) return { ok: false, reason: 'missing', error: 'Плагин не найден' };
  if (record.dev) return { ok: true };

  const dir = state.pluginDir(record.id);
  if (!fs.existsSync(dir)) {
    return { ok: false, reason: 'missing-dir', error: 'Папка плагина удалена' };
  }

  const mainFile = record.manifest?.main;
  if (mainFile) {
    const target = path.join(dir, ...mainFile.split('/'));
    if (!fs.existsSync(target)) {
      return { ok: false, reason: 'missing-file', error: `Файл «${mainFile}» отсутствует` };
    }
  }

  return { ok: true };
}

function manifestFor(record) {
  if (!record) return null;
  if (record.manifest) return record.manifest;
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(state.pluginDir(record.id), 'plugin.json'), 'utf8'),
    );
    const validation = validateManifest(raw, { allowDevHosts: Boolean(record.dev) });
    return validation.ok ? validation.manifest : null;
  } catch {
    return null;
  }
}

function saveRecord(record) {
  if (!record) return;
  state.set(record);
}

function setRecordSettings(record, patch) {
  if (!record) return record;
  const manifest = record.manifest || manifestFor(record);
  if (!manifest) return record;
  const next = { ...record.settings, ...patch };
  record.settings = applySettings(manifest, next);
  if (typeof state.patch === 'function') {
    state.patch(record.id, { settings: record.settings });
  } else {
    saveRecord(record);
  }
  return record;
}

function defaultSettingsFor(record) {
  return settingsDefaults(record?.manifest || { settings: [] });
}

function getDownloadSessionForTests() {
  return getDownloadSession();
}

function readLimited(response, maxBytes) {
  return readResponseLimited(response, maxBytes);
}

function isLocalAllowedByEnv() {
  if (isDevMode() || process.env.OCTO_E2E === '1') return true;
  try {
    return state.getSettings().developerMode === true;
  } catch {
    return false;
  }
}

async function downloadPackage(release, { allowLocal } = {}) {
  if (!release?.download) throw new Error('В каталоге нет ссылки на пакет');

  let downloadUrl;
  try {
    downloadUrl = new URL(release.download);
  } catch {
    throw new Error('Некорректная ссылка на пакет');
  }
  const effectiveLocal = allowLocal !== undefined ? Boolean(allowLocal) : isLocalAllowedByEnv();
  const isUrlAllowed = (url) => {
    if (url.protocol === 'https:') {
      return isAllowedNetworkHost(url.hostname, { allowDevHosts: effectiveLocal });
    }
    return effectiveLocal && url.protocol === 'http:' && isLoopbackHost(url.hostname);
  };
  if (!isUrlAllowed(downloadUrl)) {
    throw new Error('Пакет можно скачать только по https');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const ses = getDownloadSession();
    const { response } = await fetchWithSafeRedirects(ses.fetch.bind(ses), downloadUrl, {
      isUrlAllowed,
      allowLocal: effectiveLocal,
      signal: controller.signal,
      headers: { Accept: 'application/octet-stream' },
    });
    if (!response.ok) throw new Error(`Не удалось скачать пакет: ${response.status}`);
    const buffer = await readLimited(response, LIMITS.packageBytes);
    const hash = sha256(buffer);
    if (release.sha256 && hash !== release.sha256) {
      throw new Error('SHA-256 скачанного пакета не совпадает с каталогом');
    }
    return { buffer, sha256: hash };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  inspectPackage,
  inspectDirectory,
  preview,
  install,
  installRecord,
  rollback,
  remove,
  verifyInstalled,
  manifestFor,
  saveRecord,
  setRecordSettings,
  defaultSettingsFor,
  downloadPackage,
  getDownloadSessionForTests,
  readLimited,
};
