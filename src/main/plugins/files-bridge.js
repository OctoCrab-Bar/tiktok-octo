'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const electron = require('electron');
const { LIMITS } = require('./constants');
const state = require('./state');

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);
const shell = electron && typeof electron === 'object' ? electron.shell : null;

const TEMP_PREFIX = '.octo-tmp-';
const USAGE_TTL_MS = 10_000;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const MAX_JSONL_BATCH = 5000;
const MAX_JSONL_QUERY_LIMIT = 2000;
const MAX_JSONL_RECORD_BYTES = 4 * 1024 * 1024;
const MAX_LIST_ENTRIES = 2000;
const MAX_PICK_MULTIPLE = 10;

const BLOCKED_EXTENSIONS = new Set([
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
  '.js',
  '.jse',
  '.mjs',
  '.cjs',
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
  '.sys',
  '.drv',
  '.cpl',
  '.inf',
  '.reg',
  '.hta',
  '.jar',
  '.workflow',
  '.scptd',
  '.action',
  '.bundle',
  '.prefpane',
  '.qlgenerator',
]);

const MACOS_BUNDLE_EXTS = new Set([
  '.app',
  '.workflow',
  '.scptd',
  '.action',
  '.bundle',
  '.prefpane',
  '.qlgenerator',
]);

const WINDOWS_ILLEGAL_CHAR_RE = /[<>:"|?*]/;

const usageCache = new Map();
const pluginWriteQueues = new Map();

function withPluginWriteLock(pluginId, fn) {
  const prev = pluginWriteQueues.get(pluginId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tail = next.finally(() => {
    if (pluginWriteQueues.get(pluginId) === tail) pluginWriteQueues.delete(pluginId);
  });
  pluginWriteQueues.set(pluginId, tail);
  return next;
}

function ioErrCode(err) {
  return err && typeof err.code === 'string' && err.code ? err.code : 'IO_ERROR';
}

function logInfo(message, meta) {
  try {
    require('../logger').info('plugin-files', message, meta);
  } catch {
    /* в чистых unit-тестах logger может быть неинициализирован */
  }
}

function logWarn(message, meta) {
  try {
    require('../logger').warn('plugin-files', message, meta);
  } catch {
    /* в чистых unit-тестах logger может быть неинициализирован */
  }
}

function fail(error, code, extra = {}) {
  return { ok: false, error, ...(code ? { code } : {}), ...extra };
}

function getDataRoot(pluginId) {
  if (!state.isSafePluginId(pluginId)) {
    throw new Error('Некорректный идентификатор плагина');
  }
  return state.pluginDataDir(pluginId);
}

function normalizeRelPath(raw, { allowEmpty = false } = {}) {
  if (raw === undefined || raw === null) {
    if (allowEmpty) return { ok: true, rel: '', segments: [] };
    return fail('Укажите путь к файлу', 'INVALID_PATH');
  }
  if (typeof raw !== 'string') {
    return fail('Путь должен быть строкой', 'INVALID_PATH');
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    if (allowEmpty) return { ok: true, rel: '', segments: [] };
    return fail('Укажите непустой путь', 'INVALID_PATH');
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return fail('Путь содержит недопустимые управляющие символы', 'INVALID_PATH');
  }
  if (trimmed.includes('\\')) {
    return fail('Используйте прямые слэши (/) в пути', 'INVALID_PATH');
  }
  if (/^[a-zA-Z]:/.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('~')) {
    return fail('Абсолютные пути запрещены', 'INVALID_PATH');
  }

  const withoutTrailing = trimmed.replace(/\/+$/, '');
  if (!withoutTrailing) {
    return fail('Недопустимый путь', 'INVALID_PATH');
  }

  const segments = withoutTrailing.split('/');
  if (segments.length > LIMITS.filesMaxDepth) {
    return fail(`Максимальная вложенность папок: ${LIMITS.filesMaxDepth}`, 'INVALID_PATH');
  }

  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return fail('Переход выше папки плагина (..) запрещён', 'INVALID_PATH');
    }
    if (seg.length > 120) {
      return fail('Слишком длинное имя файла или папки', 'INVALID_PATH');
    }
    if (WINDOWS_ILLEGAL_CHAR_RE.test(seg)) {
      return fail('Имя файла содержит недопустимые символы', 'INVALID_PATH');
    }
    if (seg.endsWith('.') || seg.endsWith(' ')) {
      return fail('Имя файла не должно заканчиваться точкой или пробелом', 'INVALID_PATH');
    }
    if (WINDOWS_RESERVED_RE.test(seg)) {
      return fail('Зарезервированное имя файла запрещено', 'INVALID_PATH');
    }
    if (seg.startsWith(TEMP_PREFIX)) {
      return fail('Служебное имя файла запрещено', 'INVALID_PATH');
    }
  }

  return { ok: true, rel: segments.join('/'), segments };
}

function hasBlockedExtension(filename) {
  const cleaned = String(filename || '')
    .trim()
    .replace(/\/+$/, '');
  const base = path.basename(cleaned).replace(/[. ]+$/, '');
  const ext = path.extname(base).toLowerCase();
  if (!ext) return false;
  return BLOCKED_EXTENSIONS.has(ext);
}

function hasBlockedDirSegment(segments) {
  for (const seg of segments) {
    const ext = path.extname(String(seg || '').replace(/[. ]+$/, '')).toLowerCase();
    if (ext && MACOS_BUNDLE_EXTS.has(ext)) return ext;
  }
  return '';
}

function assertWritableExtension(relOrName) {
  if (hasBlockedExtension(relOrName)) {
    const base = path
      .basename(
        String(relOrName || '')
          .trim()
          .replace(/\/+$/, ''),
      )
      .replace(/[. ]+$/, '');
    const ext = path.extname(base).toLowerCase();
    return fail(`Запись файлов с расширением ${ext} запрещена`, 'BLOCKED_EXTENSION');
  }
  return { ok: true };
}

function isInsideRoot(realRoot, candidate) {
  const rel = path.relative(realRoot, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveSafeTarget(pluginId, rawPath, { allowEmpty = false, createRoot = false } = {}) {
  const norm = normalizeRelPath(rawPath, { allowEmpty });
  if (!norm.ok) return norm;

  let root;
  try {
    root = getDataRoot(pluginId);
  } catch (err) {
    return fail(err.message, 'INVALID_PATH');
  }

  if (createRoot) {
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  } else if (!fs.existsSync(root)) {
    return {
      ok: true,
      rootExists: false,
      root,
      realRoot: '',
      target: path.join(root, ...norm.segments),
      rel: norm.rel,
      segments: norm.segments,
    };
  }

  let rootLstat;
  try {
    rootLstat = fs.lstatSync(root);
  } catch (err) {
    return fail(`Не удалось открыть папку данных: ${err.message}`, 'IO_ERROR');
  }
  if (rootLstat.isSymbolicLink() || !rootLstat.isDirectory()) {
    return fail('Папка данных плагина повреждена (симлинк запрещён)', 'SECURITY_ERROR');
  }

  const realRoot = fs.realpathSync(root);
  let current = realRoot;
  let deepestExisting = realRoot;

  for (const seg of norm.segments) {
    current = path.join(current, seg);
    let stat = null;
    try {
      stat = fs.lstatSync(current);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        continue;
      }
      return fail(`Ошибка проверки пути: ${err.message}`, 'IO_ERROR');
    }
    if (stat.isSymbolicLink()) {
      logWarn('symlink blocked', { pluginId, rel: norm.rel });
      return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
    }
    const realCurrent = fs.realpathSync(current);
    if (!isInsideRoot(realRoot, realCurrent)) {
      logWarn('path escape blocked', { pluginId, rel: norm.rel });
      return fail('Доступ за пределы папки плагина запрещён', 'SECURITY_ERROR');
    }
    deepestExisting = realCurrent;
  }

  const target = path.join(realRoot, ...norm.segments);
  if (!isInsideRoot(realRoot, target) || !isInsideRoot(realRoot, deepestExisting)) {
    return fail('Доступ за пределы папки плагина запрещён', 'SECURITY_ERROR');
  }

  return {
    ok: true,
    rootExists: true,
    root,
    realRoot,
    target,
    rel: norm.rel,
    segments: norm.segments,
  };
}

function invalidateUsage(pluginId) {
  usageCache.delete(pluginId);
}

function scanUsageSync(pluginId) {
  let root;
  try {
    root = getDataRoot(pluginId);
  } catch {
    return { bytes: 0, files: 0 };
  }
  if (!fs.existsSync(root)) {
    const empty = { bytes: 0, files: 0, scannedAt: Date.now() };
    usageCache.set(pluginId, empty);
    return { bytes: 0, files: 0 };
  }

  let realRoot;
  try {
    const lst = fs.lstatSync(root);
    if (lst.isSymbolicLink() || !lst.isDirectory()) return { bytes: 0, files: 0 };
    realRoot = fs.realpathSync(root);
  } catch {
    return { bytes: 0, files: 0 };
  }

  let bytes = 0;
  let files = 0;
  const stack = [realRoot];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(TEMP_PREFIX)) continue;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          const st = fs.lstatSync(full);
          if (st.isSymbolicLink() || !st.isFile()) continue;
          bytes += st.size;
          files += 1;
        } catch {
          /* файл мог исчезнуть */
        }
      }
    }
  }

  usageCache.set(pluginId, { bytes, files, scannedAt: Date.now() });
  return { bytes, files };
}

function getUsageSync(pluginId, { force = false } = {}) {
  const cached = usageCache.get(pluginId);
  if (!force && cached && Date.now() - cached.scannedAt < USAGE_TTL_MS) {
    return { bytes: cached.bytes, files: cached.files };
  }
  return scanUsageSync(pluginId);
}

function bumpUsageCache(pluginId, deltaBytes, deltaFiles) {
  const cached = usageCache.get(pluginId);
  if (!cached) return;
  cached.bytes = Math.max(0, cached.bytes + deltaBytes);
  cached.files = Math.max(0, cached.files + deltaFiles);
  cached.scannedAt = Date.now();
}

function checkQuotaForWrite(pluginId, target, newBytes) {
  if (newBytes > LIMITS.filesMaxFileBytes) {
    const maxMb = Math.round(LIMITS.filesMaxFileBytes / 1024 / 1024);
    return fail(`Размер файла превышает лимит ${maxMb} МБ`, 'QUOTA_EXCEEDED');
  }

  let oldBytes = 0;
  let isNewFile = true;
  try {
    const st = fs.lstatSync(target);
    if (st.isSymbolicLink()) {
      return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
    }
    if (st.isDirectory()) {
      return fail('По этому пути находится папка', 'EISDIR');
    }
    oldBytes = st.size;
    isNewFile = false;
  } catch (err) {
    if (!err || err.code !== 'ENOENT') {
      return fail(`Ошибка доступа к файлу: ${err?.message || err}`, 'IO_ERROR');
    }
  }

  const deltaBytes = newBytes - oldBytes;
  const deltaFiles = isNewFile ? 1 : 0;
  let current = getUsageSync(pluginId);
  if (current.bytes + deltaBytes >= LIMITS.filesQuotaBytes * 0.9) {
    current = getUsageSync(pluginId, { force: true });
  }

  if (current.bytes + deltaBytes > LIMITS.filesQuotaBytes) {
    const maxMb = Math.round(LIMITS.filesQuotaBytes / 1024 / 1024);
    return fail(`Превышена квота файлов плагина (${maxMb} МБ)`, 'QUOTA_EXCEEDED');
  }
  if (current.files + deltaFiles > LIMITS.filesMaxEntries) {
    return fail(`Превышен лимит числа файлов (${LIMITS.filesMaxEntries})`, 'QUOTA_EXCEEDED');
  }

  return { ok: true, oldBytes, isNewFile, deltaBytes, deltaFiles };
}

function ensureSafeParentDirs(realRoot, segments) {
  const parentSegs = segments.slice(0, -1);
  const blockedDirExt = hasBlockedDirSegment(parentSegs);
  if (blockedDirExt) {
    return fail(`Создание папки с расширением ${blockedDirExt} запрещено`, 'BLOCKED_EXTENSION');
  }
  let current = realRoot;
  for (let i = 0; i < parentSegs.length; i += 1) {
    current = path.join(current, parentSegs[i]);
    let st = null;
    try {
      st = fs.lstatSync(current);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        try {
          fs.mkdirSync(current, { mode: 0o700 });
        } catch (mkErr) {
          return fail(`Не удалось создать папку (${ioErrCode(mkErr)})`, 'IO_ERROR');
        }
        continue;
      }
      return fail(`Не удалось создать папку (${ioErrCode(err)})`, 'IO_ERROR');
    }
    if (st.isSymbolicLink()) {
      return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
    }
    if (!st.isDirectory()) {
      return fail('Часть пути не является папкой', 'ENOTDIR');
    }
  }
  return { ok: true };
}

async function atomicWriteFile(target, buffer) {
  const dir = path.dirname(target);
  const tmp = path.join(dir, `${TEMP_PREFIX}${process.pid}-${crypto.randomUUID()}`);
  try {
    await fs.promises.writeFile(tmp, buffer, { mode: 0o600 });
    await fs.promises.rename(tmp, target);
  } catch (err) {
    try {
      await fs.promises.unlink(tmp);
    } catch {
      /* временный файл мог не создаться */
    }
    throw err;
  }
}

function isGzipMagic(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

async function maybeGunzip(buf, gzipOpt, maxBytes) {
  const want = gzipOpt === true || (gzipOpt === 'auto' && isGzipMagic(buf));
  if (!want) return buf;
  return gunzipAsync(buf, { maxOutputLength: maxBytes });
}

function toInputBuffer(rawData, encoding = 'utf8') {
  if (Buffer.isBuffer(rawData)) return rawData;
  if (rawData instanceof Uint8Array || ArrayBuffer.isView(rawData)) {
    return Buffer.from(rawData.buffer, rawData.byteOffset, rawData.byteLength);
  }
  if (rawData instanceof ArrayBuffer) {
    return Buffer.from(rawData);
  }
  if (typeof rawData === 'string') {
    const enc = encoding === 'base64' ? 'base64' : 'utf8';
    return Buffer.from(rawData, enc);
  }
  return null;
}

async function readRawFile(pluginId, rawPath, gzipOpt) {
  const resolved = resolveSafeTarget(pluginId, rawPath, { allowEmpty: false, createRoot: false });
  if (!resolved.ok) return resolved;
  if (!resolved.rootExists) return fail('Файл не найден', 'ENOENT');

  let st;
  try {
    st = await fs.promises.lstat(resolved.target);
  } catch (err) {
    if (err && err.code === 'ENOENT') return fail('Файл не найден', 'ENOENT');
    return fail(`Не удалось прочитать файл: ${err?.message || err}`, 'IO_ERROR');
  }
  if (st.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
  if (!st.isFile()) return fail('Указанный путь не является файлом', 'EISDIR');
  if (st.size > LIMITS.filesMaxIpcBytes) {
    return fail('Файл слишком большой для чтения целиком (используйте readRange)', 'TOO_LARGE');
  }

  let buf;
  try {
    buf = await fs.promises.readFile(resolved.target);
  } catch (err) {
    return fail(`Не удалось прочитать файл (${ioErrCode(err)})`, 'IO_ERROR');
  }
  try {
    buf = await maybeGunzip(buf, gzipOpt, LIMITS.filesMaxIpcBytes);
  } catch (err) {
    if (err && err.code === 'ERR_BUFFER_TOO_LARGE') {
      return fail('Распакованный файл превышает лимит IPC', 'TOO_LARGE');
    }
    return fail(`Не удалось распаковать gzip (${ioErrCode(err)})`, 'GZIP_ERROR');
  }
  if (buf.length > LIMITS.filesMaxIpcBytes) {
    return fail('Распакованный файл превышает лимит IPC', 'TOO_LARGE');
  }
  return { ok: true, buffer: buf, stat: st, resolved };
}

async function readText(pluginId, payload = {}) {
  const res = await readRawFile(pluginId, payload?.path, payload?.gzip);
  if (!res.ok) {
    if (res.code === 'ENOENT' && payload?.fallback !== undefined) {
      return { ok: true, result: payload.fallback };
    }
    return res;
  }
  return { ok: true, result: res.buffer.toString('utf8') };
}

async function readJson(pluginId, payload = {}) {
  const res = await readRawFile(pluginId, payload?.path, payload?.gzip);
  if (!res.ok) {
    if (res.code === 'ENOENT' && payload?.fallback !== undefined) {
      return { ok: true, result: payload.fallback };
    }
    return res;
  }
  try {
    return { ok: true, result: JSON.parse(res.buffer.toString('utf8')) };
  } catch {
    return fail('Файл не содержит корректный JSON', 'INVALID_JSON');
  }
}

async function readBytes(pluginId, payload = {}) {
  const res = await readRawFile(pluginId, payload?.path, payload?.gzip);
  if (!res.ok) return res;
  return { ok: true, result: new Uint8Array(res.buffer) };
}

async function readRange(pluginId, payload = {}) {
  const resolved = resolveSafeTarget(pluginId, payload?.path, {
    allowEmpty: false,
    createRoot: false,
  });
  if (!resolved.ok) return resolved;
  if (!resolved.rootExists) return fail('Файл не найден', 'ENOENT');

  let st;
  try {
    st = await fs.promises.lstat(resolved.target);
  } catch (err) {
    if (err && err.code === 'ENOENT') return fail('Файл не найден', 'ENOENT');
    return fail(`Не удалось прочитать файл: ${err?.message || err}`, 'IO_ERROR');
  }
  if (st.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
  if (!st.isFile()) return fail('Указанный путь не является файлом', 'EISDIR');

  const offset = Math.max(0, Math.floor(Number(payload?.offset) || 0));
  const requestedLen =
    payload?.length === undefined ? 65536 : Math.max(0, Math.floor(Number(payload.length) || 0));
  const length = Math.min(LIMITS.filesMaxRangeBytes, requestedLen);
  const encoding = ['bytes', 'utf8', 'base64'].includes(payload?.encoding)
    ? payload.encoding
    : 'bytes';

  if (offset >= st.size || length === 0) {
    return {
      ok: true,
      result: {
        data: encoding === 'bytes' ? new Uint8Array(0) : '',
        bytesRead: 0,
        offset,
        totalSize: st.size,
        eof: offset >= st.size,
      },
    };
  }

  const toRead = Math.min(length, st.size - offset);
  const buf = Buffer.allocUnsafe(toRead);
  let bytesRead = 0;
  try {
    const fh = await fs.promises.open(resolved.target, 'r');
    try {
      const out = await fh.read(buf, 0, toRead, offset);
      bytesRead = out.bytesRead;
    } finally {
      await fh.close();
    }
  } catch (err) {
    return fail(`Не удалось прочитать файл (${ioErrCode(err)})`, 'IO_ERROR');
  }

  const slice = buf.subarray(0, bytesRead);
  const data =
    encoding === 'bytes'
      ? new Uint8Array(slice)
      : encoding === 'base64'
        ? slice.toString('base64')
        : slice.toString('utf8');

  return {
    ok: true,
    result: {
      data,
      bytesRead,
      offset,
      totalSize: st.size,
      eof: offset + bytesRead >= st.size,
    },
  };
}

async function writeBuffer(pluginId, rawPath, rawBuf, { gzip = false } = {}) {
  return withPluginWriteLock(pluginId, async () => {
    const resolved = resolveSafeTarget(pluginId, rawPath, { allowEmpty: false, createRoot: true });
    if (!resolved.ok) return resolved;

    const extCheck = assertWritableExtension(resolved.rel);
    if (!extCheck.ok) return extCheck;

    const parentCheck = ensureSafeParentDirs(resolved.realRoot, resolved.segments);
    if (!parentCheck.ok) return parentCheck;

    let outBuf = rawBuf;
    if (gzip === true) {
      if (rawBuf.length > LIMITS.filesMaxIpcBytes) {
        return fail('Данные слишком велики для сжатия', 'TOO_LARGE');
      }
      outBuf = await gzipAsync(rawBuf);
    }

    const quota = checkQuotaForWrite(pluginId, resolved.target, outBuf.length);
    if (!quota.ok) return quota;

    try {
      await atomicWriteFile(resolved.target, outBuf);
      bumpUsageCache(pluginId, quota.deltaBytes, quota.deltaFiles);
      return { ok: true, result: { size: outBuf.length } };
    } catch (err) {
      invalidateUsage(pluginId);
      return fail(`Не удалось записать файл (${ioErrCode(err)})`, 'IO_ERROR');
    }
  });
}

async function writeText(pluginId, payload = {}) {
  if (typeof payload?.text !== 'string') {
    return fail('writeText: нужен параметр text (строка)', 'INVALID_INPUT');
  }
  const buf = Buffer.from(payload.text, 'utf8');
  if (buf.length > LIMITS.filesMaxIpcBytes) {
    return fail('Размер текста превышает лимит передачи', 'TOO_LARGE');
  }
  return writeBuffer(pluginId, payload?.path, buf, { gzip: payload?.gzip === true });
}

async function writeJson(pluginId, payload = {}) {
  let json;
  try {
    json = JSON.stringify(
      payload?.value === undefined ? null : payload.value,
      null,
      payload?.pretty ? 2 : 0,
    );
  } catch {
    return fail('writeJson: значение не сериализуется в JSON', 'INVALID_INPUT');
  }
  if (typeof json !== 'string') {
    return fail('writeJson: значение не сериализуется в JSON', 'INVALID_INPUT');
  }
  const buf = Buffer.from(json, 'utf8');
  if (buf.length > LIMITS.filesMaxIpcBytes) {
    return fail('Размер JSON превышает лимит передачи', 'TOO_LARGE');
  }
  return writeBuffer(pluginId, payload?.path, buf, { gzip: payload?.gzip === true });
}

async function writeBytes(pluginId, payload = {}) {
  const buf = toInputBuffer(payload?.data, payload?.encoding);
  if (!buf) {
    return fail(
      'writeBytes: нужны бинарные данные (Uint8Array, ArrayBuffer или строка)',
      'INVALID_INPUT',
    );
  }
  if (buf.length > LIMITS.filesMaxIpcBytes) {
    return fail('Размер данных превышает лимит передачи', 'TOO_LARGE');
  }
  return writeBuffer(pluginId, payload?.path, buf, { gzip: payload?.gzip === true });
}

async function appendBuffer(pluginId, rawPath, buf) {
  return withPluginWriteLock(pluginId, async () => {
    const resolved = resolveSafeTarget(pluginId, rawPath, { allowEmpty: false, createRoot: true });
    if (!resolved.ok) return resolved;

    const extCheck = assertWritableExtension(resolved.rel);
    if (!extCheck.ok) return extCheck;

    const parentCheck = ensureSafeParentDirs(resolved.realRoot, resolved.segments);
    if (!parentCheck.ok) return parentCheck;

    let existingSize = 0;
    let isNewFile = true;
    try {
      const st = fs.lstatSync(resolved.target);
      if (st.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
      if (st.isDirectory()) return fail('По этому пути находится папка', 'EISDIR');
      existingSize = st.size;
      isNewFile = false;
    } catch (err) {
      if (!err || err.code !== 'ENOENT') {
        return fail(`Ошибка доступа к файлу (${ioErrCode(err)})`, 'IO_ERROR');
      }
    }

    const nextFileSize = existingSize + buf.length;
    if (nextFileSize > LIMITS.filesMaxFileBytes) {
      const maxMb = Math.round(LIMITS.filesMaxFileBytes / 1024 / 1024);
      return fail(`Размер файла превышает лимит ${maxMb} МБ`, 'QUOTA_EXCEEDED');
    }

    const deltaFiles = isNewFile ? 1 : 0;
    let current = getUsageSync(pluginId);
    if (current.bytes + buf.length >= LIMITS.filesQuotaBytes * 0.9) {
      current = getUsageSync(pluginId, { force: true });
    }
    if (current.bytes + buf.length > LIMITS.filesQuotaBytes) {
      const maxMb = Math.round(LIMITS.filesQuotaBytes / 1024 / 1024);
      return fail(`Превышена квота файлов плагина (${maxMb} МБ)`, 'QUOTA_EXCEEDED');
    }
    if (current.files + deltaFiles > LIMITS.filesMaxEntries) {
      return fail(`Превышен лимит числа файлов (${LIMITS.filesMaxEntries})`, 'QUOTA_EXCEEDED');
    }

    try {
      await fs.promises.appendFile(resolved.target, buf, { mode: 0o600 });
      bumpUsageCache(pluginId, buf.length, deltaFiles);
      return { ok: true, size: nextFileSize };
    } catch (err) {
      invalidateUsage(pluginId);
      return fail(`Не удалось дописать файл (${ioErrCode(err)})`, 'IO_ERROR');
    }
  });
}

async function append(pluginId, payload = {}) {
  if (typeof payload?.text !== 'string') {
    return fail('append: нужен параметр text (строка)', 'INVALID_INPUT');
  }
  const buf = Buffer.from(payload.text, 'utf8');
  if (buf.length > LIMITS.filesMaxIpcBytes) {
    return fail('Размер данных превышает лимит передачи', 'TOO_LARGE');
  }
  const res = await appendBuffer(pluginId, payload?.path, buf);
  if (!res.ok) return res;
  return { ok: true, result: { size: res.size } };
}

async function exists(pluginId, payload = {}) {
  const resolved = resolveSafeTarget(pluginId, payload?.path, {
    allowEmpty: false,
    createRoot: false,
  });
  if (!resolved.ok) return resolved;
  if (!resolved.rootExists) return { ok: true, result: false };
  try {
    const st = await fs.promises.lstat(resolved.target);
    if (st.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
    return { ok: true, result: true };
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, result: false };
    return fail(`Ошибка проверки файла: ${err?.message || err}`, 'IO_ERROR');
  }
}

async function stat(pluginId, payload = {}) {
  const resolved = resolveSafeTarget(pluginId, payload?.path, {
    allowEmpty: false,
    createRoot: false,
  });
  if (!resolved.ok) return resolved;
  if (!resolved.rootExists) return { ok: true, result: null };
  try {
    const st = await fs.promises.lstat(resolved.target);
    if (st.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
    return {
      ok: true,
      result: {
        exists: true,
        isFile: st.isFile(),
        isDir: st.isDirectory(),
        size: st.isFile() ? st.size : 0,
        mtimeMs: st.mtimeMs,
        birthtimeMs: st.birthtimeMs,
      },
    };
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, result: null };
    return fail(`Ошибка чтения метаданных: ${err?.message || err}`, 'IO_ERROR');
  }
}

async function list(pluginId, payload = {}) {
  const dirArg = payload?.dir !== undefined ? payload.dir : payload?.path;
  const resolved = resolveSafeTarget(pluginId, dirArg || '', {
    allowEmpty: true,
    createRoot: false,
  });
  if (!resolved.ok) return resolved;
  if (!resolved.rootExists) return { ok: true, result: [] };

  let baseStat;
  try {
    baseStat = await fs.promises.lstat(resolved.target);
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, result: [] };
    return fail(`Не удалось прочитать папку: ${err?.message || err}`, 'IO_ERROR');
  }
  if (baseStat.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
  if (!baseStat.isDirectory()) return fail('Указанный путь не является папкой', 'ENOTDIR');

  const recursive = payload?.recursive === true;
  const prefix = typeof payload?.prefix === 'string' ? payload.prefix : '';
  const extFilter = typeof payload?.ext === 'string' ? payload.ext.trim().toLowerCase() : '';
  const maxItems = Math.min(MAX_LIST_ENTRIES, Math.max(1, Number(payload?.limit) || 500));

  const items = [];
  const stack = [{ abs: resolved.target, rel: resolved.rel }];

  while (stack.length > 0 && items.length < maxItems) {
    const cur = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(cur.abs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(TEMP_PREFIX)) continue;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(cur.abs, entry.name);
      const entryRel = cur.rel ? `${cur.rel}/${entry.name}` : entry.name;
      let st;
      try {
        st = await fs.promises.lstat(full);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      const isDir = st.isDirectory();
      const isFile = st.isFile();
      if (!isDir && !isFile) continue;

      if (isDir && recursive) {
        stack.push({ abs: full, rel: entryRel });
      }
      if (prefix && !entryRel.startsWith(prefix)) continue;
      if (extFilter && (!isFile || path.extname(entry.name).toLowerCase() !== extFilter)) continue;

      items.push({
        path: entryRel,
        name: entry.name,
        isFile,
        isDir,
        size: isFile ? st.size : 0,
        mtimeMs: st.mtimeMs,
      });
      if (items.length >= maxItems) break;
    }
  }

  items.sort((a, b) => a.path.localeCompare(b.path));
  return { ok: true, result: items };
}

function maxSubtreeDepthSync(dirPath, limitDepth) {
  let maxDepth = 0;
  const stack = [{ dir: dirPath, depth: 0 }];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur.depth > maxDepth) maxDepth = cur.depth;
    if (maxDepth > limitDepth) return maxDepth;
    let entries;
    try {
      entries = fs.readdirSync(cur.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push({ dir: path.join(cur.dir, entry.name), depth: cur.depth + 1 });
      } else if (cur.depth + 1 > maxDepth) {
        maxDepth = cur.depth + 1;
      }
    }
  }
  return maxDepth;
}

async function mkdir(pluginId, payload = {}) {
  return withPluginWriteLock(pluginId, async () => {
    const resolved = resolveSafeTarget(pluginId, payload?.path, {
      allowEmpty: false,
      createRoot: true,
    });
    if (!resolved.ok) return resolved;

    const blockedDirExt = hasBlockedDirSegment(resolved.segments);
    if (blockedDirExt) {
      return fail(`Создание папки с расширением ${blockedDirExt} запрещено`, 'BLOCKED_EXTENSION');
    }

    const parentCheck = ensureSafeParentDirs(resolved.realRoot, resolved.segments);
    if (!parentCheck.ok) return parentCheck;

    try {
      const st = fs.lstatSync(resolved.target);
      if (st.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
      if (!st.isDirectory()) return fail('По этому пути уже существует файл', 'EEXIST');
      return { ok: true, result: true };
    } catch (err) {
      if (!err || err.code !== 'ENOENT') {
        return fail(`Не удалось создать папку (${ioErrCode(err)})`, 'IO_ERROR');
      }
    }

    try {
      await fs.promises.mkdir(resolved.target, { mode: 0o700 });
      return { ok: true, result: true };
    } catch (err) {
      return fail(`Не удалось создать папку (${ioErrCode(err)})`, 'IO_ERROR');
    }
  });
}

async function move(pluginId, payload = {}) {
  return withPluginWriteLock(pluginId, async () => {
    const fromRes = resolveSafeTarget(pluginId, payload?.from, {
      allowEmpty: false,
      createRoot: false,
    });
    if (!fromRes.ok) return fromRes;
    if (!fromRes.rootExists) return fail('Исходный файл или папка не найдены', 'ENOENT');

    const toRes = resolveSafeTarget(pluginId, payload?.to, { allowEmpty: false, createRoot: true });
    if (!toRes.ok) return toRes;

    const toExtCheck = assertWritableExtension(toRes.rel);
    if (!toExtCheck.ok) return toExtCheck;

    if (fromRes.rel === toRes.rel) return { ok: true, result: true };
    if (toRes.rel.startsWith(`${fromRes.rel}/`)) {
      return fail('Нельзя переместить папку внутрь самой себя', 'INVALID_PATH');
    }

    let srcStat;
    try {
      srcStat = await fs.promises.lstat(fromRes.target);
    } catch (err) {
      if (err && err.code === 'ENOENT') return fail('Исходный файл или папка не найдены', 'ENOENT');
      return fail(`Ошибка чтения источника (${ioErrCode(err)})`, 'IO_ERROR');
    }
    if (srcStat.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');

    if (srcStat.isDirectory()) {
      const blockedDirExt = hasBlockedDirSegment(toRes.segments);
      if (blockedDirExt) {
        return fail(`Папка с расширением ${blockedDirExt} запрещена`, 'BLOCKED_EXTENSION');
      }
      const remaining = LIMITS.filesMaxDepth - toRes.segments.length;
      const depth = maxSubtreeDepthSync(fromRes.target, remaining);
      if (depth > remaining) {
        return fail(`Максимальная вложенность папок: ${LIMITS.filesMaxDepth}`, 'INVALID_PATH');
      }
    }

    const overwrite = payload?.overwrite === true;
    const isCaseInsensitiveFs = process.platform === 'win32' || process.platform === 'darwin';
    const caseFoldSame =
      isCaseInsensitiveFs && fromRes.rel.toLowerCase() === toRes.rel.toLowerCase();
    try {
      const dstStat = await fs.promises.lstat(toRes.target);
      if (dstStat.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
      const sameEntry =
        caseFoldSame ||
        (Boolean(srcStat.ino && dstStat.ino) &&
          srcStat.ino === dstStat.ino &&
          srcStat.dev === dstStat.dev);
      if (!sameEntry) {
        if (!overwrite) return fail('Файл или папка назначения уже существует', 'EEXIST');
        if (dstStat.isDirectory() && !srcStat.isDirectory()) {
          return fail('Нельзя перезаписать папку файлом', 'EISDIR');
        }
        if (!dstStat.isDirectory() && srcStat.isDirectory()) {
          return fail('Нельзя перезаписать файл папкой', 'ENOTDIR');
        }
        if (dstStat.isDirectory()) {
          await fs.promises.rm(toRes.target, { recursive: true, force: true });
        }
      }
    } catch (err) {
      if (!err || err.code !== 'ENOENT') {
        return fail(`Ошибка проверки назначения (${ioErrCode(err)})`, 'IO_ERROR');
      }
    }

    const parentCheck = ensureSafeParentDirs(toRes.realRoot, toRes.segments);
    if (!parentCheck.ok) return parentCheck;

    try {
      await fs.promises.rename(fromRes.target, toRes.target);
      invalidateUsage(pluginId);
      return { ok: true, result: true };
    } catch (err) {
      invalidateUsage(pluginId);
      return fail(`Не удалось переместить (${ioErrCode(err)})`, 'IO_ERROR');
    }
  });
}

async function copy(pluginId, payload = {}) {
  return withPluginWriteLock(pluginId, async () => {
    const fromRes = resolveSafeTarget(pluginId, payload?.from, {
      allowEmpty: false,
      createRoot: false,
    });
    if (!fromRes.ok) return fromRes;
    if (!fromRes.rootExists) return fail('Исходный файл не найден', 'ENOENT');

    const toRes = resolveSafeTarget(pluginId, payload?.to, { allowEmpty: false, createRoot: true });
    if (!toRes.ok) return toRes;

    const toExtCheck = assertWritableExtension(toRes.rel);
    if (!toExtCheck.ok) return toExtCheck;

    let srcStat;
    try {
      srcStat = await fs.promises.lstat(fromRes.target);
    } catch (err) {
      if (err && err.code === 'ENOENT') return fail('Исходный файл не найден', 'ENOENT');
      return fail(`Ошибка чтения источника (${ioErrCode(err)})`, 'IO_ERROR');
    }
    if (srcStat.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
    if (!srcStat.isFile()) return fail('Копировать можно только файлы', 'EISDIR');

    const overwrite = payload?.overwrite === true;
    if (!overwrite && fs.existsSync(toRes.target)) {
      return fail('Файл назначения уже существует', 'EEXIST');
    }

    const parentCheck = ensureSafeParentDirs(toRes.realRoot, toRes.segments);
    if (!parentCheck.ok) return parentCheck;

    const quota = checkQuotaForWrite(pluginId, toRes.target, srcStat.size);
    if (!quota.ok) return quota;

    const dir = path.dirname(toRes.target);
    const tmp = path.join(dir, `${TEMP_PREFIX}${process.pid}-${crypto.randomUUID()}`);
    try {
      await fs.promises.copyFile(fromRes.target, tmp);
      await fs.promises.rename(tmp, toRes.target);
      bumpUsageCache(pluginId, quota.deltaBytes, quota.deltaFiles);
      return { ok: true, result: { size: srcStat.size } };
    } catch (err) {
      try {
        await fs.promises.unlink(tmp);
      } catch {
        /* ignore */
      }
      invalidateUsage(pluginId);
      return fail(`Не удалось скопировать файл (${ioErrCode(err)})`, 'IO_ERROR');
    }
  });
}

async function remove(pluginId, payload = {}) {
  return withPluginWriteLock(pluginId, async () => {
    const resolved = resolveSafeTarget(pluginId, payload?.path, {
      allowEmpty: false,
      createRoot: false,
    });
    if (!resolved.ok) return resolved;
    if (!resolved.rootExists) return { ok: true, result: false };

    let st;
    try {
      st = await fs.promises.lstat(resolved.target);
    } catch (err) {
      if (err && err.code === 'ENOENT') return { ok: true, result: false };
      return fail(`Не удалось удалить (${ioErrCode(err)})`, 'IO_ERROR');
    }
    if (st.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');

    try {
      if (st.isDirectory()) {
        if (payload?.recursive !== true) {
          const children = await fs.promises.readdir(resolved.target);
          if (children.length > 0) {
            return fail('Папка не пуста (используйте recursive: true)', 'ENOTEMPTY');
          }
        }
        await fs.promises.rm(resolved.target, { recursive: true, force: true });
      } else {
        await fs.promises.unlink(resolved.target);
      }
      invalidateUsage(pluginId);
      return { ok: true, result: true };
    } catch (err) {
      invalidateUsage(pluginId);
      return fail(`Не удалось удалить (${ioErrCode(err)})`, 'IO_ERROR');
    }
  });
}

function clearPluginData(pluginId) {
  const prev = getUsageSync(pluginId, { force: true });
  let root;
  try {
    root = getDataRoot(pluginId);
  } catch (err) {
    return fail(err.message, 'INVALID_PATH');
  }
  if (!fs.existsSync(root)) {
    invalidateUsage(pluginId);
    return { ok: true, result: { removedFiles: 0, freedBytes: 0 } };
  }
  const removed = state.removePluginDataDir(pluginId);
  invalidateUsage(pluginId);
  if (!removed) {
    return fail('Не удалось очистить файлы плагина', 'IO_ERROR');
  }
  logInfo('plugin data cleared', { pluginId, files: prev.files, bytes: prev.bytes });
  return { ok: true, result: { removedFiles: prev.files, freedBytes: prev.bytes } };
}

async function clear(pluginId) {
  return withPluginWriteLock(pluginId, () => clearPluginData(pluginId));
}

async function usage(pluginId) {
  const current = getUsageSync(pluginId, { force: true });
  return {
    ok: true,
    result: {
      bytes: current.bytes,
      limit: LIMITS.filesQuotaBytes,
      files: current.files,
      filesLimit: LIMITS.filesMaxEntries,
    },
  };
}

function getByDotPath(obj, dotPath) {
  if (!obj || typeof obj !== 'object') return undefined;
  const parts = String(dotPath || '').split('.');
  let cur = obj;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function parseTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value);
    if (Number.isFinite(asNum)) return asNum;
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function recordMatches(item, rawLine, filter) {
  if (filter.match) {
    if (!item || typeof item !== 'object') return false;
    for (const [key, expected] of Object.entries(filter.match)) {
      if (getByDotPath(item, key) !== expected) return false;
    }
  }

  if (filter.sinceMs !== null || filter.untilMs !== null) {
    if (!item || typeof item !== 'object') return false;
    const rawTime = filter.timeField
      ? getByDotPath(item, filter.timeField)
      : (item.ts ?? item.timestamp ?? item.at ?? item.time);
    const ms = parseTimestamp(rawTime);
    if (ms === null) return false;
    if (filter.sinceMs !== null && ms < filter.sinceMs) return false;
    if (filter.untilMs !== null && ms > filter.untilMs) return false;
  }

  if (filter.searchLower) {
    if (Array.isArray(filter.searchFields) && filter.searchFields.length > 0) {
      if (!item || typeof item !== 'object') return false;
      const found = filter.searchFields.some((field) => {
        const val = getByDotPath(item, field);
        return (
          val !== undefined &&
          val !== null &&
          String(val).toLowerCase().includes(filter.searchLower)
        );
      });
      if (!found) return false;
    } else if (!rawLine.toLowerCase().includes(filter.searchLower)) {
      return false;
    }
  }

  return true;
}

function buildJsonlFilter(payload = {}) {
  const match =
    payload?.match && typeof payload.match === 'object' && !Array.isArray(payload.match)
      ? payload.match
      : null;
  const search = typeof payload?.search === 'string' ? payload.search.trim() : '';
  const searchLower = search ? search.toLowerCase() : '';
  const searchFields = Array.isArray(payload?.searchFields)
    ? payload.searchFields.filter((f) => typeof f === 'string' && f.trim()).slice(0, 20)
    : null;
  const timeField = typeof payload?.timeField === 'string' ? payload.timeField.trim() : '';
  const sinceMs =
    payload?.since !== undefined && payload?.since !== null ? parseTimestamp(payload.since) : null;
  const untilMs =
    payload?.until !== undefined && payload?.until !== null ? parseTimestamp(payload.until) : null;
  return { match, searchLower, searchFields, timeField, sinceMs, untilMs };
}

async function jsonlAppend(pluginId, payload = {}) {
  const hasList = Array.isArray(payload?.records);
  const items = hasList ? payload.records : payload?.record !== undefined ? [payload.record] : null;
  if (!items) {
    return fail('jsonl.append: укажите record или records[]', 'INVALID_INPUT');
  }
  if (items.length === 0) {
    return { ok: true, result: { appended: 0, size: 0 } };
  }
  if (items.length > MAX_JSONL_BATCH) {
    return fail(`jsonl.append: максимум ${MAX_JSONL_BATCH} записей за раз`, 'INVALID_INPUT');
  }

  const lines = [];
  for (let i = 0; i < items.length; i += 1) {
    let line;
    try {
      line = JSON.stringify(items[i]);
    } catch {
      return fail(`jsonl.append: запись #${i} не сериализуется в JSON`, 'INVALID_INPUT');
    }
    if (typeof line !== 'string') {
      return fail(`jsonl.append: запись #${i} не сериализуется в JSON`, 'INVALID_INPUT');
    }
    if (Buffer.byteLength(line, 'utf8') > MAX_JSONL_RECORD_BYTES) {
      return fail(`jsonl.append: запись #${i} превышает 4 МБ`, 'TOO_LARGE');
    }
    lines.push(line);
  }

  const buf = Buffer.from(`${lines.join('\n')}\n`, 'utf8');
  if (buf.length > LIMITS.filesMaxIpcBytes) {
    return fail('Размер пакета записей превышает лимит передачи', 'TOO_LARGE');
  }

  const res = await appendBuffer(pluginId, payload?.path, buf);
  if (!res.ok) return res;
  return { ok: true, result: { appended: lines.length, size: res.size } };
}

async function runJsonlScan(pluginId, payload = {}, { countOnly = false } = {}) {
  const resolved = resolveSafeTarget(pluginId, payload?.path, {
    allowEmpty: false,
    createRoot: false,
  });
  if (!resolved.ok) return resolved;

  const offset = Math.max(0, Math.floor(Number(payload?.offset) || 0));
  const limit = Math.min(
    MAX_JSONL_QUERY_LIMIT,
    Math.max(1, Math.floor(Number(payload?.limit) || 100)),
  );
  const reverse = payload?.reverse === true;
  const includeTotal = payload?.includeTotal !== false;
  const filter = buildJsonlFilter(payload);

  if (!resolved.rootExists) {
    return {
      ok: true,
      result: countOnly ? 0 : { items: [], total: 0, totalLines: 0, hasMore: false, nextOffset: 0 },
    };
  }

  let st;
  try {
    st = await fs.promises.lstat(resolved.target);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return {
        ok: true,
        result: countOnly
          ? 0
          : { items: [], total: 0, totalLines: 0, hasMore: false, nextOffset: 0 },
      };
    }
    return fail(`Не удалось прочитать журнал: ${err?.message || err}`, 'IO_ERROR');
  }
  if (st.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
  if (!st.isFile()) return fail('Указанный путь не является файлом', 'EISDIR');

  let totalLines = 0;
  let totalMatched = 0;
  const forwardItems = [];
  let forwardBytes = 0;
  const keepCap = reverse && !countOnly ? Math.min(offset + limit + 1, 50_000) : 0;
  const tailRing = keepCap > 0 ? new Array(keepCap) : null;
  let tailWriteIdx = 0;
  let tailCount = 0;
  let hasMoreForward = false;

  const stream = fs.createReadStream(resolved.target, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  try {
    for await (const rawLine of rl) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        /* повреждённые/недописанные строки пропускаем безопасно */
        continue;
      }
      totalLines += 1;
      if (!recordMatches(parsed, trimmed, filter)) continue;

      if (countOnly) {
        totalMatched += 1;
        continue;
      }

      if (reverse) {
        totalMatched += 1;
        if (tailRing) {
          tailRing[tailWriteIdx] = parsed;
          tailWriteIdx = (tailWriteIdx + 1) % keepCap;
          if (tailCount < keepCap) tailCount += 1;
        }
      } else {
        if (totalMatched >= offset && forwardItems.length < limit) {
          const lineBytes = Buffer.byteLength(trimmed, 'utf8') + 2;
          if (forwardItems.length > 0 && forwardBytes + lineBytes > LIMITS.filesMaxIpcBytes) {
            hasMoreForward = true;
            if (!includeTotal) {
              totalMatched += 1;
              break;
            }
          } else {
            forwardItems.push(parsed);
            forwardBytes += lineBytes;
          }
        } else if (totalMatched >= offset + forwardItems.length) {
          hasMoreForward = true;
          if (!includeTotal) {
            totalMatched += 1;
            break;
          }
        }
        totalMatched += 1;
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  if (countOnly) {
    return { ok: true, result: totalMatched };
  }

  if (reverse) {
    const items = [];
    let revBytes = 0;
    let truncatedByBytes = false;
    if (tailRing && offset < tailCount) {
      for (let pos = offset; pos < tailCount && items.length < limit; pos += 1) {
        const ringIdx = (tailWriteIdx - 1 - pos + keepCap * 2) % keepCap;
        const item = tailRing[ringIdx];
        const approxBytes = Buffer.byteLength(JSON.stringify(item), 'utf8') + 2;
        if (items.length > 0 && revBytes + approxBytes > LIMITS.filesMaxIpcBytes) {
          truncatedByBytes = true;
          break;
        }
        items.push(item);
        revBytes += approxBytes;
      }
    }
    const maxReadable = Math.min(totalMatched, keepCap);
    const hasMore = truncatedByBytes || offset + items.length < maxReadable;
    return {
      ok: true,
      result: {
        items,
        total: totalMatched,
        totalLines,
        hasMore,
        nextOffset: offset + items.length,
      },
    };
  }

  const hasMore = hasMoreForward || offset + forwardItems.length < totalMatched;
  return {
    ok: true,
    result: {
      items: forwardItems,
      total: totalMatched,
      totalLines,
      hasMore,
      nextOffset: offset + forwardItems.length,
    },
  };
}

function jsonlQuery(pluginId, payload = {}) {
  return runJsonlScan(pluginId, payload, { countOnly: false });
}

function jsonlCount(pluginId, payload = {}) {
  return runJsonlScan(pluginId, payload, { countOnly: true });
}

async function jsonlCompact(pluginId, payload = {}) {
  return withPluginWriteLock(pluginId, async () => {
    const resolved = resolveSafeTarget(pluginId, payload?.path, {
      allowEmpty: false,
      createRoot: false,
    });
    if (!resolved.ok) return resolved;

    const extCheck = assertWritableExtension(resolved.rel);
    if (!extCheck.ok) return extCheck;

    if (!resolved.rootExists || !fs.existsSync(resolved.target)) {
      return {
        ok: true,
        result: { beforeLines: 0, afterLines: 0, beforeBytes: 0, afterBytes: 0, removed: 0 },
      };
    }

    let st;
    try {
      st = await fs.promises.lstat(resolved.target);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return {
          ok: true,
          result: { beforeLines: 0, afterLines: 0, beforeBytes: 0, afterBytes: 0, removed: 0 },
        };
      }
      return fail(`Ошибка чтения журнала (${ioErrCode(err)})`, 'IO_ERROR');
    }
    if (st.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');
    if (!st.isFile()) return fail('Указанный путь не является файлом', 'EISDIR');

    const dropInvalid = payload?.dropInvalid !== false;
    const dedupeBy = typeof payload?.dedupeBy === 'string' ? payload.dedupeBy.trim() : '';
    const dedupeKeep = payload?.dedupeKeep === 'first' ? 'first' : 'last';
    const keepLast =
      payload?.keepLast !== undefined && payload?.keepLast !== null
        ? Math.max(0, Math.floor(Number(payload.keepLast) || 0))
        : null;
    const maxBytes =
      payload?.maxBytes !== undefined && payload?.maxBytes !== null
        ? Math.max(0, Math.floor(Number(payload.maxBytes) || 0))
        : null;

    let entries = [];
    let beforeLines = 0;

    const stream = fs.createReadStream(resolved.target, { encoding: 'utf8' });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    try {
      for await (const rawLine of rl) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;
        beforeLines += 1;
        try {
          const parsed = JSON.parse(trimmed);
          entries.push({ parsed, line: JSON.stringify(parsed) });
        } catch {
          if (!dropInvalid) {
            entries.push({ parsed: null, line: trimmed });
          }
        }
      }
    } finally {
      rl.close();
      stream.destroy();
    }

    if (dedupeBy) {
      const seen = new Set();
      if (dedupeKeep === 'first') {
        const next = [];
        for (const item of entries) {
          const keyVal = item.parsed ? getByDotPath(item.parsed, dedupeBy) : undefined;
          if (keyVal === undefined || keyVal === null) {
            next.push(item);
            continue;
          }
          const sig = typeof keyVal === 'object' ? JSON.stringify(keyVal) : String(keyVal);
          if (seen.has(sig)) continue;
          seen.add(sig);
          next.push(item);
        }
        entries = next;
      } else {
        const nextRev = [];
        for (let i = entries.length - 1; i >= 0; i -= 1) {
          const item = entries[i];
          const keyVal = item.parsed ? getByDotPath(item.parsed, dedupeBy) : undefined;
          if (keyVal === undefined || keyVal === null) {
            nextRev.push(item);
            continue;
          }
          const sig = typeof keyVal === 'object' ? JSON.stringify(keyVal) : String(keyVal);
          if (seen.has(sig)) continue;
          seen.add(sig);
          nextRev.push(item);
        }
        entries = nextRev.reverse();
      }
    }

    if (keepLast !== null && entries.length > keepLast) {
      entries = entries.slice(entries.length - keepLast);
    }

    if (maxBytes !== null) {
      let total = 0;
      const keptRev = [];
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        const lineBytes = Buffer.byteLength(entries[i].line, 'utf8') + 1;
        if (total + lineBytes > maxBytes) break;
        total += lineBytes;
        keptRev.push(entries[i]);
      }
      entries = keptRev.reverse();
    }

    const outText = entries.length ? `${entries.map((item) => item.line).join('\n')}\n` : '';
    const outBuf = Buffer.from(outText, 'utf8');

    const quota = checkQuotaForWrite(pluginId, resolved.target, outBuf.length);
    if (!quota.ok) return quota;

    try {
      await atomicWriteFile(resolved.target, outBuf);
      invalidateUsage(pluginId);
      return {
        ok: true,
        result: {
          beforeLines,
          afterLines: entries.length,
          beforeBytes: st.size,
          afterBytes: outBuf.length,
          removed: Math.max(0, beforeLines - entries.length),
        },
      };
    } catch (err) {
      invalidateUsage(pluginId);
      return fail(`Не удалось сжать журнал (${ioErrCode(err)})`, 'IO_ERROR');
    }
  });
}

function sanitizeDialogFilters(filters) {
  if (!Array.isArray(filters)) return undefined;
  const clean = [];
  for (const item of filters.slice(0, 10)) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 40) : 'Files';
    const exts = Array.isArray(item.extensions)
      ? item.extensions
          .map((e) =>
            String(e || '')
              .replace(/^\./, '')
              .trim()
              .toLowerCase(),
          )
          .filter((e) => /^[a-z0-9]{1,12}$/.test(e))
          .slice(0, 16)
      : [];
    if (exts.length) clean.push({ name: name || 'Files', extensions: exts });
  }
  return clean.length ? clean : undefined;
}

async function pickOpen(entry, payload = {}) {
  const { ctx } = require('../app-context');
  const { showOpenDialog } = require('../dialogs');
  const parent = ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined;

  const title =
    typeof payload?.title === 'string' && payload.title.trim()
      ? payload.title.trim().slice(0, 80)
      : 'Выберите файл';
  const multiple = payload?.multiple === true;
  const encoding = ['utf8', 'base64', 'bytes'].includes(payload?.encoding)
    ? payload.encoding
    : 'utf8';
  const filters = sanitizeDialogFilters(payload?.filters);

  try {
    const picked = await showOpenDialog(parent, {
      title,
      ...(filters ? { filters } : {}),
      properties: ['openFile', ...(multiple ? ['multiSelections'] : [])],
    });
    if (picked.canceled || !picked.filePaths?.length) {
      return { ok: true, result: null };
    }

    const chosenPaths = picked.filePaths.slice(0, multiple ? MAX_PICK_MULTIPLE : 1);
    let totalBytes = 0;
    const filesOut = [];

    for (const filePath of chosenPaths) {
      const st = await fs.promises.stat(filePath);
      if (!st.isFile()) return fail('Выбранный объект не является файлом', 'INVALID_INPUT');
      totalBytes += st.size;
      if (st.size > LIMITS.filesMaxPickBytes || totalBytes > LIMITS.filesMaxPickBytes) {
        const maxMb = Math.round(LIMITS.filesMaxPickBytes / 1024 / 1024);
        return fail(`Размер выбранных файлов превышает лимит ${maxMb} МБ`, 'TOO_LARGE');
      }
      const buf = await fs.promises.readFile(filePath);
      const name = path.basename(filePath);
      const ext = path.extname(name).toLowerCase();
      filesOut.push({
        name,
        size: buf.length,
        ext,
        data:
          encoding === 'bytes'
            ? new Uint8Array(buf)
            : encoding === 'base64'
              ? buf.toString('base64')
              : buf.toString('utf8'),
      });
    }

    logInfo('pickOpen completed', { id: entry.id, count: filesOut.length, bytes: totalBytes });
    return { ok: true, result: multiple ? filesOut : filesOut[0] };
  } catch (err) {
    return fail(`Не удалось открыть файл: ${err?.message || err}`, 'IO_ERROR');
  }
}

async function pickSave(entry, payload = {}) {
  const { ctx } = require('../app-context');
  const { showSaveDialog } = require('../dialogs');
  const parent = ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined;

  let buf = toInputBuffer(payload?.data, payload?.encoding);
  if (!buf) {
    return fail('pickSave: нужны данные (строка, Uint8Array или ArrayBuffer)', 'INVALID_INPUT');
  }
  if (payload?.gzip === true) {
    if (buf.length > LIMITS.filesMaxPickBytes) {
      return fail('Данные слишком велики для экспорта', 'TOO_LARGE');
    }
    buf = await gzipAsync(buf);
  }
  if (buf.length > LIMITS.filesMaxPickBytes) {
    const maxMb = Math.round(LIMITS.filesMaxPickBytes / 1024 / 1024);
    return fail(`Размер файла превышает лимит ${maxMb} МБ`, 'TOO_LARGE');
  }

  const title =
    typeof payload?.title === 'string' && payload.title.trim()
      ? payload.title.trim().slice(0, 80)
      : 'Сохранить файл';
  const rawSuggested =
    typeof payload?.suggestedName === 'string' ? path.basename(payload.suggestedName.trim()) : '';
  const cleanedSuggested = rawSuggested
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .slice(0, 120);
  const suggestedName =
    cleanedSuggested === '.' || cleanedSuggested === '..' ? '' : cleanedSuggested;
  const filters = sanitizeDialogFilters(payload?.filters);

  try {
    const picked = await showSaveDialog(parent, {
      title,
      ...(suggestedName ? { defaultPath: suggestedName } : {}),
      ...(filters ? { filters } : {}),
    });
    if (picked.canceled || !picked.filePath) {
      return { ok: true, result: { saved: false } };
    }

    const extCheck = assertWritableExtension(picked.filePath);
    if (!extCheck.ok) return extCheck;

    await atomicWriteFile(picked.filePath, buf);
    const name = path.basename(picked.filePath);
    logInfo('pickSave completed', { id: entry.id, name, bytes: buf.length });
    return { ok: true, result: { saved: true, name, size: buf.length } };
  } catch (err) {
    return fail(`Не удалось сохранить файл: ${err?.message || err}`, 'IO_ERROR');
  }
}

function ensurePluginDataDir(pluginId) {
  const root = getDataRoot(pluginId);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  return fs.realpathSync(root);
}

async function reveal(entry, payload = {}) {
  if (!shell) return fail('Проводник недоступен', 'UNAVAILABLE');
  const rawPath = typeof payload?.path === 'string' ? payload.path.trim() : '';
  if (!rawPath) {
    try {
      const realRoot = ensurePluginDataDir(entry.id);
      const errMsg = await shell.openPath(realRoot);
      if (errMsg) return fail(`Не удалось открыть папку: ${errMsg}`, 'IO_ERROR');
      logInfo('plugin data folder opened', { id: entry.id });
      return { ok: true, result: true };
    } catch (err) {
      return fail(`Не удалось открыть папку (${ioErrCode(err)})`, 'IO_ERROR');
    }
  }

  const resolved = resolveSafeTarget(entry.id, rawPath, { allowEmpty: false, createRoot: false });
  if (!resolved.ok) return resolved;
  if (!resolved.rootExists) return fail('Файл или папка не найдены', 'ENOENT');

  let st;
  try {
    st = await fs.promises.lstat(resolved.target);
  } catch (err) {
    if (err && err.code === 'ENOENT') return fail('Файл или папка не найдены', 'ENOENT');
    return fail(`Не удалось открыть путь (${ioErrCode(err)})`, 'IO_ERROR');
  }
  if (st.isSymbolicLink()) return fail('Символические ссылки запрещены', 'SECURITY_ERROR');

  if (st.isDirectory() && !hasBlockedDirSegment(resolved.segments)) {
    const errMsg = await shell.openPath(resolved.target);
    if (errMsg) return fail(`Не удалось открыть папку: ${errMsg}`, 'IO_ERROR');
  } else {
    shell.showItemInFolder(resolved.target);
  }
  return { ok: true, result: true };
}

module.exports = {
  BLOCKED_EXTENSIONS,
  normalizeRelPath,
  hasBlockedExtension,
  resolveSafeTarget,
  getUsageSync,
  clearPluginData,
  ensurePluginDataDir,
  readText,
  readJson,
  readBytes,
  readRange,
  writeText,
  writeJson,
  writeBytes,
  append,
  exists,
  stat,
  list,
  mkdir,
  move,
  copy,
  remove,
  clear,
  usage,
  jsonlAppend,
  jsonlQuery,
  jsonlCount,
  jsonlCompact,
  pickOpen,
  pickSave,
  reveal,
};
