'use strict';

const { app, nativeImage, protocol, shell } = require('electron');
const { showOpenDialog } = require('../dialogs');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ctx, pushState, toast } = require('../app-context');
const logger = require('../logger');
const { STICKER_SCHEME_PRIVILEGE: SCHEME_PRIVILEGE } = require('../schemes');

const storeCtx = {
  rootDir: null,
  items: [],
};

const SCHEME = 'octo-sticker';

const DIR_NAME = 'stickers';

const INDEX_FILE = 'stickers.json';

const THUMB_DIR = 'thumbs';

const MAX_BYTES = 8 * 1024 * 1024;

const THUMB_WIDTH = 160;

const ID_RE = /^[a-z0-9-]{1,64}$/;

const EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

const TIKTOK_STICKER_HOSTS = [
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'tiktokcdn-eu.com',
  'ttwstatic.com',
  'byteoversea.com',
  'ibytedtos.com',
  'tiktok.com',
];

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/** Определяет формат изображения по магическим байтам. */
function detectImageExt(buffer) {
  if (!buffer || buffer.length < 12) return '';
  const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return '.png';
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg';
  if (
    b[0] === 0x47 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x38 &&
    (b[4] === 0x37 || b[4] === 0x39) &&
    b[5] === 0x61
  ) {
    return '.gif';
  }
  if (
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  ) {
    return '.webp';
  }
  return '';
}

function isPrivateIpOrLocalHost(host) {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean) return true;
  if (
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal')
  ) {
    return true;
  }
  if (
    clean === '::1' ||
    clean === '::' ||
    clean.startsWith('fe80:') ||
    clean.startsWith('fc') ||
    clean.startsWith('fd')
  ) {
    return true;
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  if (a === 10 || a === 127 || a === 0 || a >= 224) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isSafeStickerUrl(rawUrl, allowLocal = false) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      allowLocal &&
      parsed.protocol === 'http:' &&
      (host === '127.0.0.1' || host === 'localhost')
    ) {
      return true;
    }
    if (parsed.protocol !== 'https:') return false;
    return !isPrivateIpOrLocalHost(host);
  } catch {
    return false;
  }
}

function hashBuffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function itemHash(item) {
  if (item.hash) return item.hash;
  try {
    const data = fs.readFileSync(itemFile(item));
    item.hash = hashBuffer(data);
    return item.hash;
  } catch {
    return '';
  }
}

function findDuplicateByHash(hash) {
  if (!hash) return null;
  return storeCtx.items.find((entry) => itemHash(entry) === hash) || null;
}

function registerScheme() {
  protocol.registerSchemesAsPrivileged([SCHEME_PRIVILEGE]);
}

function indexPath() {
  return path.join(storeCtx.rootDir, INDEX_FILE);
}

function itemFile(item) {
  // У брошенного в чат файла путь уже готов: копировать его в стикеры незачем.
  if (item && typeof item.file === 'string') return item.file;
  return path.join(storeCtx.rootDir, `${item.id}${item.ext}`);
}

function thumbFile(item) {
  return path.join(storeCtx.rootDir, THUMB_DIR, `${item.id}.png`);
}

function publicItem(item) {
  const base = {
    id: item.id,
    name: item.name,
    ext: item.ext,
    size: item.size,
    addedAt: item.addedAt,
    pack: item.pack || '',
    favorite: Boolean(item.favorite),
    usedAt: Number(item.usedAt) || 0,
  };
  if (item.url && typeof item.src === 'string' && item.src) {
    return {
      ...base,
      src: item.src,
      uri: item.uri || '',
      width: Number(item.width) || 240,
      height: Number(item.height) || 240,
      stickerType: Number(item.stickerType) || 1,
      url: true,
    };
  }
  return { ...base, src: `octo-sticker://full/${item.id}` };
}

function normalizeItem(raw) {
  const id = String(raw?.id || '');
  if (!ID_RE.test(id)) return null;
  if (raw?.url === true) {
    const src = String(raw?.src || '');
    if (!isSafeStickerUrl(src, process.env.OCTO_E2E === '1')) return null;
    return {
      id,
      ext: '',
      name: String(raw?.name || 'sticker').slice(0, 120),
      src,
      uri: String(raw?.uri || ''),
      width: Number(raw?.width) || 240,
      height: Number(raw?.height) || 240,
      stickerType: Number(raw?.stickerType) || 1,
      size: Number(raw?.size) || 0,
      addedAt: Number(raw?.addedAt) || Date.now(),
      pack: String(raw?.pack || '')
        .trim()
        .slice(0, 60),
      favorite: Boolean(raw?.favorite),
      usedAt: Number(raw?.usedAt) || 0,
      url: true,
    };
  }
  const ext = String(raw?.ext || '').toLowerCase();
  if (!MIME[ext]) return null;

  const file = path.join(storeCtx.rootDir, `${id}${ext}`);
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) return null;
    return {
      id,
      ext,
      name: String(raw?.name || id).slice(0, 120),
      size: stat.size,
      addedAt: Number(raw?.addedAt) || Date.now(),
      pack: String(raw?.pack || '')
        .trim()
        .slice(0, 60),
      favorite: Boolean(raw?.favorite),
      usedAt: Number(raw?.usedAt) || 0,
      hash: typeof raw?.hash === 'string' && /^[a-f0-9]{64}$/.test(raw.hash) ? raw.hash : '',
    };
  } catch {
    return null;
  }
}

function readIndex() {
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath(), 'utf8'));
    const list = Array.isArray(parsed?.items) ? parsed.items : [];
    return list.map(normalizeItem).filter(Boolean);
  } catch {
    return [];
  }
}

function writeIndex() {
  const tmp = `${indexPath()}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(storeCtx.rootDir, { recursive: true });
    const serialized = storeCtx.items.map((item) => ({
      ...publicItem(item),
      ...(item.hash ? { hash: item.hash } : {}),
    }));
    fs.writeFileSync(tmp, JSON.stringify({ version: 2, items: serialized }, null, 2), 'utf8');
    fs.renameSync(tmp, indexPath());
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* временный файл мог не создаться */
    }
    if (process.env.OCTO_DEBUG) console.warn('[octo] stickers index:', err.message);
  }
}

function listPacks() {
  const set = new Set();
  for (const item of storeCtx.items) {
    if (item.pack) set.add(item.pack);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru'));
}

function syncState() {
  ctx.stickers = {
    items: storeCtx.items.map(publicItem),
    packs: listPacks(),
    dir: storeCtx.rootDir,
  };
  try {
    require('../chat-bridge').notifyAuxChanged?.();
  } catch {
    /* мост чата ещё не инициализирован */
  }
}

function makeThumb(item, source) {
  try {
    const image = nativeImage.createFromPath(source);
    if (image.isEmpty()) return;
    const resized = image.resize({ width: THUMB_WIDTH, quality: 'good' });
    if (resized.isEmpty()) return;
    fs.writeFileSync(thumbFile(item), resized.toPNG());
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker thumb:', err.message);
  }
}

function init() {
  storeCtx.rootDir = path.join(app.getPath('userData'), DIR_NAME);
  try {
    fs.mkdirSync(path.join(storeCtx.rootDir, THUMB_DIR), { recursive: true });
  } catch {
    /* каталог недоступен — список будет пустым */
  }
  storeCtx.items = readIndex();
  syncState();
  installProtocol();
}

function installProtocol() {
  try {
    protocol.handle(SCHEME, (request) => {
      try {
        const url = new URL(request.url);
        const kind = url.hostname;
        const id = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
        if ((kind !== 'thumb' && kind !== 'full') || !ID_RE.test(id)) return notFound();

        const item = storeCtx.items.find((entry) => entry.id === id);
        if (!item) return notFound();

        let file = itemFile(item);
        let type = MIME[item.ext];
        if (kind === 'thumb') {
          const preview = thumbFile(item);
          if (fs.existsSync(preview)) {
            file = preview;
            type = 'image/png';
          }
        }

        const data = fs.readFileSync(file);
        return new Response(new Uint8Array(data), {
          status: 200,
          headers: {
            'content-type': type,
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
          },
        });
      } catch {
        return notFound();
      }
    });
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] stickers protocol:', err.message);
  }
}

function notFound() {
  return new Response(new Uint8Array(0), { status: 404 });
}

function extensionOf(file) {
  return path.extname(file).toLowerCase();
}

/** Совпадает ли accept с картинкой: MIME, `image/*` или список расширений. */
function isImageAccept(value) {
  const accept = String(value || '').toLowerCase();
  if (!accept || accept.includes('image') || accept.includes('*')) return true;
  return /(?:^|[,;\s])\.?(?:png|jpe?g|webp|gif)(?:[,;\s]|$)/.test(accept);
}

function ensureDirs() {
  try {
    fs.mkdirSync(path.join(storeCtx.rootDir, THUMB_DIR), { recursive: true });
  } catch {
    /* каталог недоступен */
  }
}

function importLocalFile(source, { pack = '', deduplicate = false } = {}) {
  const ext = extensionOf(source);
  if (!MIME[ext]) return { status: 'skipped' };

  try {
    const stat = fs.statSync(source);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_BYTES) {
      return { status: 'skipped' };
    }
    const data = fs.readFileSync(source);
    const hash = hashBuffer(data);
    if (deduplicate && findDuplicateByHash(hash)) {
      return { status: 'duplicate' };
    }

    const id = crypto.randomUUID();
    const item = {
      id,
      ext,
      name: path.basename(source, ext).slice(0, 120) || 'sticker',
      size: data.length,
      addedAt: Date.now(),
      pack: String(pack || '')
        .trim()
        .slice(0, 60),
      favorite: false,
      usedAt: 0,
      hash,
    };
    const destination = path.join(storeCtx.rootDir, `${id}${ext}`);
    fs.writeFileSync(destination, data);
    makeThumb(item, destination);
    storeCtx.items.unshift(item);
    return { status: 'added', item };
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker import:', err.message);
    return { status: 'skipped' };
  }
}

async function addFromDialog() {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  let result;
  try {
    result = await showOpenDialog(ctx.win, {
      title: 'Добавить картинки',
      buttonLabel: 'Добавить',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Изображения', extensions: EXTS.map((ext) => ext.slice(1)) },
        { name: 'Все файлы', extensions: ['*'] },
      ],
    });
  } catch (err) {
    toast(`Не удалось открыть выбор файлов: ${err.message}`);
    return;
  }
  if (result.canceled || !result.filePaths.length) return;

  ensureDirs();
  let added = 0;
  let skipped = 0;
  for (const source of result.filePaths) {
    const res = importLocalFile(source);
    if (res.status === 'added') added += 1;
    else skipped += 1;
  }

  if (added) {
    writeIndex();
    syncState();
    pushState();
    toast(
      skipped
        ? `Добавлено картинок: ${added}, пропущено: ${skipped}`
        : `Добавлено картинок: ${added}`,
    );
  } else {
    toast('Не удалось добавить картинки: нужен PNG, JPG, WebP или GIF до 8 МБ');
  }
}

async function addFromFolder() {
  if (!ctx.win || ctx.win.isDestroyed()) return { ok: false, error: 'no-window' };
  let result;
  try {
    result = await showOpenDialog(ctx.win, {
      title: 'Импорт пака стикеров',
      buttonLabel: 'Импортировать',
      properties: ['openDirectory'],
    });
  } catch (err) {
    toast(`Не удалось открыть выбор папки: ${err.message}`);
    return { ok: false, error: err.message };
  }
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };

  const dir = result.filePaths[0];
  const pack = path.basename(dir).trim().slice(0, 60) || 'Pack';
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    toast('Не удалось прочитать папку стикеров');
    return { ok: false, error: 'read-failed' };
  }

  ensureDirs();
  let added = 0;
  let duplicate = 0;
  let checked = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = extensionOf(entry.name);
    if (!MIME[ext]) continue;
    if (checked >= 200) break;
    checked += 1;
    const res = importLocalFile(path.join(dir, entry.name), { pack, deduplicate: true });
    if (res.status === 'added') added += 1;
    else if (res.status === 'duplicate') duplicate += 1;
  }

  if (added) {
    writeIndex();
    syncState();
    pushState();
    logger.info('stickers', 'imported pack', { pack, added, duplicate });
    toast(`Импортирован пак «${pack}»: ${added}`);
    return { ok: true, pack, added, duplicate };
  }
  if (duplicate > 0) {
    toast('Все стикеры из папки уже есть в коллекции');
    return { ok: true, pack, added: 0, duplicate };
  }
  toast('В папке нет подходящих картинок (PNG, JPG, WebP, GIF до 8 МБ)');
  return { ok: false, error: 'empty' };
}

async function addFromUrl(rawUrl, wc) {
  // Сохраняем стикер как стикер (URL + uri), а не файлом-картинкой:
  // файловая отправка сервером отклоняется, а sticker_card по URL
  // зарегистрированного медиа проходит проверку.
  void wc;
  const allowLocal = process.env.OCTO_E2E === '1';
  if (!isSafeStickerUrl(rawUrl, allowLocal)) {
    toast('Не удалось сохранить стикер');
    return { ok: false, error: 'invalid-url' };
  }
  const duplicate = storeCtx.items.find((entry) => entry.src === rawUrl);
  if (duplicate) {
    if (!duplicate.favorite) {
      duplicate.favorite = true;
      writeIndex();
      syncState();
      pushState();
    }
    toast('Этот стикер уже есть в коллекции');
    return { ok: true, duplicate: true, id: duplicate.id };
  }
  let pack = '';
  let name = 'sticker';
  let uri = '';
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (TIKTOK_STICKER_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) {
      pack = 'TikTok';
    }
    const base = path.basename(parsed.pathname || '').replace(/\.[^.]+$/, '');
    if (base && /^[a-z0-9_.-]+$/i.test(base)) name = base.split('~')[0].slice(0, 60) || 'sticker';
    uri = (parsed.pathname || '').replace(/^\//, '').split('~')[0];
  } catch {
    /* оставляем имя по умолчанию */
  }
  const id = crypto.randomUUID();
  const item = {
    id,
    name,
    src: rawUrl,
    uri,
    width: 240,
    height: 240,
    stickerType: 1,
    pack,
    addedAt: Date.now(),
    favorite: true,
    usedAt: 0,
    url: true,
  };
  storeCtx.items.unshift(item);
  writeIndex();
  syncState();
  pushState();
  logger.info('stickers', 'saved from url', { pack, hasUri: Boolean(uri) });
  toast('Стикер сохранён в коллекцию');
  return { ok: true, id, pack };
}

function toggleFavorite(id) {
  const item = storeCtx.items.find((entry) => entry.id === id);
  if (!item) return false;
  item.favorite = !item.favorite;
  writeIndex();
  syncState();
  pushState();
  return true;
}

function remove(id) {
  const index = storeCtx.items.findIndex((item) => item.id === id);
  if (index < 0) return;

  const [item] = storeCtx.items.splice(index, 1);
  try {
    fs.rmSync(itemFile(item), { force: true });
    fs.rmSync(thumbFile(item), { force: true });
  } catch {
    /* файл уже удалён вручную */
  }
  writeIndex();
  syncState();
  pushState();
  toast('Картинка удалена');
}

function openFolder() {
  if (!storeCtx.rootDir) return;
  shell.openPath(storeCtx.rootDir).then((error) => {
    if (error) toast('Не удалось открыть папку картинок');
  });
}

function withTimeout(promise, ms, label) {
  let timer = null;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(label)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function importFromArchiveEntries(entries = []) {
  if (!storeCtx.rootDir) init();
  const metaById = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || entry.name !== 'stickers/stickers.json' || !Buffer.isBuffer(entry.data)) continue;
    try {
      const parsed = JSON.parse(entry.data.toString('utf8'));
      for (const raw of Array.isArray(parsed?.items) ? parsed.items : []) {
        if (raw && typeof raw.id === 'string') metaById.set(raw.id, raw);
      }
    } catch {
      /* повреждённый индекс стикеров пропускаем */
    }
  }

  let added = 0;
  let skipped = 0;
  try {
    fs.mkdirSync(path.join(storeCtx.rootDir, THUMB_DIR), { recursive: true });
  } catch {
    return { added: 0, skipped: 0 };
  }

  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry.name !== 'string' || !Buffer.isBuffer(entry.data)) continue;
    if (!entry.name.startsWith('stickers/') || entry.name === 'stickers/stickers.json') continue;
    if (entry.name.includes('/thumbs/')) continue;
    if (entry.data.length === 0 || entry.data.length > MAX_BYTES) {
      skipped += 1;
      continue;
    }

    const ext = detectImageExt(entry.data);
    if (!ext || !MIME[ext]) {
      skipped += 1;
      continue;
    }

    const hash = hashBuffer(entry.data);
    if (findDuplicateByHash(hash)) {
      skipped += 1;
      continue;
    }

    const baseId = path.basename(entry.name, path.extname(entry.name));
    const meta = metaById.get(baseId) || {};
    const id = crypto.randomUUID();
    const file = path.join(storeCtx.rootDir, `${id}${ext}`);
    try {
      fs.writeFileSync(file, entry.data);
      const nextItem = {
        id,
        ext,
        name: String(meta.name || baseId || id).slice(0, 120),
        size: entry.data.length,
        addedAt: Number(meta.addedAt) || Date.now(),
        pack: String(meta.pack || '')
          .trim()
          .slice(0, 60),
        favorite: Boolean(meta.favorite),
        usedAt: Number(meta.usedAt) || 0,
        hash,
      };
      makeThumb(nextItem, file);
      storeCtx.items.unshift(nextItem);
      added += 1;
    } catch {
      skipped += 1;
    }
  }

  if (added > 0) {
    writeIndex();
    syncState();
    pushState();
  }
  return { added, skipped };
}

module.exports = {
  storeCtx,
  MAX_BYTES,
  MIME,
  detectImageExt,
  isSafeStickerUrl,
  registerScheme,
  itemFile,
  writeIndex,
  syncState,
  init,
  extensionOf,
  isImageAccept,
  addFromDialog,
  addFromFolder,
  addFromUrl,
  toggleFavorite,
  remove,
  openFolder,
  withTimeout,
  importFromArchiveEntries,
};
