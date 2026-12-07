'use strict';

/**
 * Стикеры для чата TikTok.
 *
 * В веб-версии нет панели стикеров, поэтому работаем штатным путём сайта:
 * подкладываем картинку в скрытый input[type=file] чата и, если появляется
 * кнопка отправки, нажимаем её. Для собеседника это обычное фото, но
 * прозрачный PNG/GIF выглядит как стикер.
 *
 * Файлы лежат в userData/stickers, превью отдаёт собственная схема
 * octo-sticker:// — renderer не получает доступ к произвольным путям.
 *
 * Чат ищется в том webContents, который сейчас показывает переписку: это либо
 * основная лента (полная страница сообщений), либо отдельная панель «Чат
 * сбоку» (ctx.chatView).
 */

const { app, clipboard, nativeImage, net, protocol, shell } = require('electron');
const { showMessageBox, showOpenDialog } = require('./dialogs');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { ctx, pushState, toast } = require('./app-context');
const { isTikTokUrl } = require('./shared');
const logger = require('./logger');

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

let rootDir = '';
let items = [];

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
  return items.find((entry) => itemHash(entry) === hash) || null;
}

const SCHEME_PRIVILEGE = {
  scheme: SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: false,
    corsEnabled: false,
  },
};

function registerScheme() {
  protocol.registerSchemesAsPrivileged([SCHEME_PRIVILEGE]);
}

function indexPath() {
  return path.join(rootDir, INDEX_FILE);
}

function itemFile(item) {
  // У брошенного в чат файла путь уже готов: копировать его в стикеры незачем.
  if (item && typeof item.file === 'string') return item.file;
  return path.join(rootDir, `${item.id}${item.ext}`);
}

function thumbFile(item) {
  return path.join(rootDir, THUMB_DIR, `${item.id}.png`);
}

function publicItem(item) {
  return {
    id: item.id,
    name: item.name,
    ext: item.ext,
    size: item.size,
    addedAt: item.addedAt,
    pack: item.pack || '',
    favorite: Boolean(item.favorite),
    usedAt: Number(item.usedAt) || 0,
  };
}

function normalizeItem(raw) {
  const id = String(raw?.id || '');
  const ext = String(raw?.ext || '').toLowerCase();
  if (!ID_RE.test(id) || !MIME[ext]) return null;

  const file = path.join(rootDir, `${id}${ext}`);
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
    fs.mkdirSync(rootDir, { recursive: true });
    const serialized = items.map((item) => ({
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
  for (const item of items) {
    if (item.pack) set.add(item.pack);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru'));
}

function syncState() {
  ctx.stickers = { items: items.map(publicItem), packs: listPacks(), dir: rootDir };
  try {
    require('./chat-bridge').notifyAuxChanged?.();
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
  rootDir = path.join(app.getPath('userData'), DIR_NAME);
  try {
    fs.mkdirSync(path.join(rootDir, THUMB_DIR), { recursive: true });
  } catch {
    /* каталог недоступен — список будет пустым */
  }
  items = readIndex();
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

        const item = items.find((entry) => entry.id === id);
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
    fs.mkdirSync(path.join(rootDir, THUMB_DIR), { recursive: true });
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
    const destination = path.join(rootDir, `${id}${ext}`);
    fs.writeFileSync(destination, data);
    makeThumb(item, destination);
    items.unshift(item);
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

async function readResponseBuffer(res) {
  const contentLen = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(contentLen) && contentLen > MAX_BYTES) {
    throw new Error('too-big');
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error('too-big');
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || !value.byteLength) continue;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error('too-big');
    }
    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
  }
  return Buffer.concat(chunks, total);
}

async function addFromUrl(rawUrl, wc) {
  const allowLocal = process.env.OCTO_E2E === '1';
  if (!isSafeStickerUrl(rawUrl, allowLocal)) {
    toast('Не удалось сохранить стикер');
    return { ok: false, error: 'invalid-url' };
  }

  const fetcher =
    wc && !wc.isDestroyed() && wc.session && typeof wc.session.fetch === 'function'
      ? wc.session.fetch.bind(wc.session)
      : net.fetch.bind(net);

  let buf;
  let finalUrl = rawUrl;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetcher(rawUrl, { signal: controller.signal });
    if (!res || !res.ok) {
      toast('Не удалось скачать стикер');
      return { ok: false, error: `http-${res?.status || 0}` };
    }
    finalUrl = res.url || rawUrl;
    if (!isSafeStickerUrl(finalUrl, allowLocal)) {
      toast('Не удалось сохранить стикер');
      return { ok: false, error: 'unsafe-redirect' };
    }
    buf = await readResponseBuffer(res);
  } catch (err) {
    const code = err?.message === 'too-big' ? 'too-big' : 'fetch-failed';
    toast(code === 'too-big' ? 'Файл слишком большой для сохранения' : 'Не удалось скачать стикер');
    return { ok: false, error: code };
  } finally {
    clearTimeout(timeoutId);
  }

  const ext = detectImageExt(buf);
  if (!ext || !MIME[ext]) {
    toast('Можно сохранить только PNG, JPG, WebP или GIF');
    return { ok: false, error: 'not-image' };
  }

  const hash = hashBuffer(buf);
  const duplicate = findDuplicateByHash(hash);
  if (duplicate) {
    toast('Этот стикер уже есть в коллекции');
    return { ok: true, duplicate: true, id: duplicate.id };
  }

  let pack = '';
  let name = 'sticker';
  try {
    const parsed = new URL(finalUrl);
    const host = parsed.hostname.toLowerCase();
    if (TIKTOK_STICKER_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) {
      pack = 'TikTok';
    }
    const base = path.basename(parsed.pathname || '').replace(/\.[^.]+$/, '');
    if (base && /^[a-z0-9_.-]+$/i.test(base)) name = base.slice(0, 60);
  } catch {
    /* оставляем имя по умолчанию */
  }

  ensureDirs();
  const id = crypto.randomUUID();
  const item = {
    id,
    ext,
    name,
    size: buf.length,
    addedAt: Date.now(),
    pack,
    favorite: false,
    usedAt: 0,
    hash,
  };
  try {
    const destination = path.join(rootDir, `${id}${ext}`);
    fs.writeFileSync(destination, buf);
    makeThumb(item, destination);
  } catch (err) {
    logger.warn('stickers', 'save url write failed', err?.message);
    toast('Не удалось сохранить стикер');
    return { ok: false, error: 'write-failed' };
  }

  items.unshift(item);
  writeIndex();
  syncState();
  pushState();
  logger.info('stickers', 'saved from url', { ext, size: buf.length, pack });
  toast('Стикер сохранён в коллекцию');
  return { ok: true, id, pack };
}

function toggleFavorite(id) {
  const item = items.find((entry) => entry.id === id);
  if (!item) return false;
  item.favorite = !item.favorite;
  writeIndex();
  syncState();
  pushState();
  return true;
}

function remove(id) {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return;

  const [item] = items.splice(index, 1);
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
  if (!rootDir) return;
  shell.openPath(rootDir).then((error) => {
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

// Поиск по документу и открытым shadow root: чат TikTok и его кнопки вложения
// могут жить в web-компонентах, до которых document.querySelector не достаёт.
const DEEP_QUERY_EXPR = `
  const deepAll = (selector, root = document, out = []) => {
    if (!root || !root.querySelectorAll) return out;
    out.push(...root.querySelectorAll(selector));
    for (const element of root.querySelectorAll('*')) {
      if (element.shadowRoot) deepAll(selector, element.shadowRoot, out);
    }
    return out;
  };
  const deepFind = (selector, root = document) => {
    if (!root || !root.querySelector) return null;
    const direct = root.querySelector(selector);
    if (direct) return direct;
    for (const element of root.querySelectorAll('*')) {
      if (!element.shadowRoot) continue;
      const nested = deepFind(selector, element.shadowRoot);
      if (nested) return nested;
    }
    return null;
  };
  const isSearchField = (element) => {
    if (element.getAttribute('role') === 'searchbox') return true;
    const label = element.getAttribute('aria-label') || '';
    const placeholder = element.getAttribute('placeholder') || '';
    const type = element.getAttribute('type') || '';
    return /search|поиск/i.test(label + ' ' + placeholder + ' ' + type);
  };
  const isVisible = (element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0;
  };
  const isImageInput = (input) => {
    if (!input || input.disabled) return false;
    const accept = (input.getAttribute('accept') || '').toLowerCase();
    if (!accept || accept.includes('image') || accept.includes('*')) return true;
    // Некоторые сборки чата перечисляют расширения вместо MIME.
    return /(?:^|[,;\\s])\\.?(?:png|jpe?g|webp|gif)(?:[,;\\s]|$)/.test(accept);
  };
  const isTypingField = (element) => {
    if (!element || element.disabled) return false;
    const tag = element.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') {
      const type = (element.getAttribute('type') || 'text').toLowerCase();
      return type === 'text' || type === 'search';
    }
    // TikTok может ставить contenteditable="plaintext-only" или пустое
    // значение — старый селектор [contenteditable="true"] такое поле пропускал.
    return element.isContentEditable === true;
  };
  const COMPOSER_SELECTOR = [
    '[role="textbox"]',
    '[contenteditable]:not([contenteditable="false"])',
    'textarea',
    'input[type="text"]',
    'input:not([type])'
  ].join(',');
  const describe = (element) =>
    (element.getAttribute('aria-label') || '') +
    ' ' +
    (element.getAttribute('placeholder') || '') +
    ' ' +
    (element.getAttribute('data-e2e') || '') +
    ' ' +
    (typeof element.className === 'string' ? element.className : '');
  // На странице сообщений несколько редакторов: поиск в списке чатов и поле
  // сообщения. Ищем именно поле сообщения, а не первый элемент DOM.
  const findComposer = () => {
    const composers = deepAll(COMPOSER_SELECTOR).filter(
      (element) => isTypingField(element) && !isSearchField(element) && isVisible(element)
    );
    if (!composers.length) return null;
    const messageRe = /message|сообщен|chat|чат|отправ|reply|ответ/i;
    let preferred = null;
    for (const element of composers) {
      if (messageRe.test(describe(element))) preferred = element;
    }
    return preferred || composers[composers.length - 1];
  };
  const chatLikePage = () =>
    /(?:messages|inbox|chat)/i.test(location.pathname) ||
    /business\\./i.test(location.hostname);
  const hasVisibleSendButton = () =>
    deepAll('button, [role="button"]').some((element) => {
      if (!isVisible(element)) return false;
      const hint =
        (element.getAttribute('aria-label') || '') +
        ' ' +
        (element.getAttribute('data-e2e') || '') +
        ' ' +
        (typeof element.className === 'string' ? element.className : '') +
        ' ' +
        (element.textContent || '');
      return /send|отправ/i.test(hint);
    });
`;

const CHAT_READY_EXPR = `(() => {
  ${DEEP_QUERY_EXPR}
  const composer = findComposer();
  if (composer) {
    const aria = (composer.getAttribute('aria-label') || '').toLowerCase();
    if (/message|сообщен|chat|чат|отправ/.test(aria)) return true;
  }
  const chatLike = chatLikePage();
  // В Business Suite путь не всегда /messages, поэтому ориентируемся на
  // видимую кнопку отправки рядом с редактором.
  if (composer && chatLike && hasVisibleSendButton()) return true;
  if (!chatLike) return false;
  if (composer) return true;
  // Иногда поле сообщения — web component с закрытым shadow root, а поле
  // загрузки картинки остаётся в обычном DOM.
  return deepAll('input[type="file"]').some(isImageInput);
})()`;

const FIND_UPLOAD_BUTTON_EXPR = `(() => {
  ${DEEP_QUERY_EXPR}
  const composer = findComposer();
  const composerRect = composer ? composer.getBoundingClientRect() : null;
  const re = /(?:photo|image|picture|upload|attach|media|фото|изображ|вложен|прикреп|файл|добав)/i;
  const buttons = deepAll('button, [role="button"]').filter((element) => {
    if (!isVisible(element)) return false;
    const aria = element.getAttribute('aria-label') || '';
    const title = element.getAttribute('title') || '';
    const e2e = element.getAttribute('data-e2e') || '';
    const cls = typeof element.className === 'string' ? element.className : '';
    const text = (element.textContent || '').trim();
    return (
      re.test(aria) || re.test(title) || re.test(e2e) || re.test(cls) || re.test(text)
    );
  });
  if (!buttons.length) return null;
  if (!composerRect) return buttons[buttons.length - 1];

  return buttons
    .map((element) => {
      const rect = element.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - (composerRect.left + composerRect.width / 2);
      const dy = rect.top + rect.height / 2 - (composerRect.top + composerRect.height / 2);
      return { element, distance: dx * dx + dy * dy };
    })
    .sort((left, right) => left.distance - right.distance)[0].element;
})()`;

// «+» в чате TikTok открывает меню «Фото/Видео», и только потом — системный
// выбор файла. Кликаем пункт «Фото», пока перехват диалога ещё включён.
const FIND_PHOTO_MENU_ITEM_EXPR = `(() => {
  ${DEEP_QUERY_EXPR}
  const re = /(?:photo|image|picture|media|фото|изображ|медиа|картин)/i;
  const items = deepAll(
    'button, [role="menuitem"], [role="option"], [role="button"], li'
  ).filter((element) => {
    if (!isVisible(element)) return false;
    const hint =
      (element.getAttribute('aria-label') || '') +
      ' ' +
      (element.getAttribute('data-e2e') || '') +
      ' ' +
      (element.textContent || '');
    return re.test(hint);
  });
  return items[items.length - 1] || null;
})()`;

// Метка на элементе в iframe и поиск его абсолютной точки в главном окне.
// Нужна, чтобы нажать кнопку вложения доверенным Input.dispatchMouseEvent:
// без user activation сайт не открывает системный выбор файла.
const TARGET_ATTR = 'data-octo-sticker-target';

function markTargetExpr(expression, marker) {
  return `(() => {
    const element = ${expression};
    if (!element || !element.setAttribute) return null;
    document
      .querySelectorAll('[${TARGET_ATTR}]')
      .forEach((node) => node.removeAttribute('${TARGET_ATTR}'));
    element.setAttribute('${TARGET_ATTR}', ${JSON.stringify(marker)});
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`;
}

function markedPointExpr(marker) {
  return `(() => {
    const ATTR = ${JSON.stringify(TARGET_ATTR)};
    const VALUE = ${JSON.stringify(marker)};
    const findMarked = (root) => {
      if (!root || !root.querySelector) return null;
      const direct = root.querySelector('[' + ATTR + '="' + VALUE + '"]');
      if (direct) return direct;
      for (const element of root.querySelectorAll('*')) {
        if (!element.shadowRoot) continue;
        const nested = findMarked(element.shadowRoot);
        if (nested) return nested;
      }
      return null;
    };
    const find = (doc, offsetX, offsetY) => {
      if (!doc) return null;
      const marked = findMarked(doc);
      if (marked) {
        const rect = marked.getBoundingClientRect();
        marked.removeAttribute(ATTR);
        return { x: offsetX + rect.left + rect.width / 2, y: offsetY + rect.top + rect.height / 2 };
      }
      for (const frame of doc.querySelectorAll('iframe')) {
        try {
          const rect = frame.getBoundingClientRect();
          const nested = find(
            frame.contentDocument,
            offsetX + rect.left + frame.clientLeft,
            offsetY + rect.top + frame.clientTop
          );
          if (nested) return nested;
        } catch {
          /* чужой фрейм */
        }
      }
      return null;
    };
    return find(document, 0, 0);
  })()`;
}

/**
 * Видимые кнопки в строке поля сообщения. Нужны, когда кнопка вложения —
 * безликая иконка без aria-label и понятного класса: её можно найти только
 * по положению рядом с редактором.
 */
const COMPOSER_CONTROLS_EXPR = `(() => {
  ${DEEP_QUERY_EXPR}
  const composer = findComposer();
  if (!composer) return { point: null, controls: [] };
  const rect = composer.getBoundingClientRect();
  const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  const scope =
    composer.closest('form') ||
    composer.parentElement?.parentElement ||
    composer.parentElement ||
    document;
  const collect = (root) =>
    deepAll('button, [role="button"], [role="menuitem"], [tabindex]', root)
      .filter((element) => element !== composer && isVisible(element))
      .map((element) => {
        const box = element.getBoundingClientRect();
        return {
          tag: element.tagName,
          aria: element.getAttribute('aria-label') || '',
          title: element.getAttribute('title') || '',
          e2e: element.getAttribute('data-e2e') || '',
          cls: typeof element.className === 'string' ? element.className.slice(0, 80) : '',
          text: (element.textContent || '').trim().slice(0, 40),
          x: Math.round(box.left + box.width / 2),
          y: Math.round(box.top + box.height / 2),
          dx: Math.round(box.left + box.width / 2 - (rect.left + rect.width / 2)),
          dy: Math.round(box.top + box.height / 2 - (rect.top + rect.height / 2)),
          disabled: Boolean(element.disabled) || element.getAttribute('aria-disabled') === 'true',
        };
      })
      .filter((item) => Math.abs(item.dy) < 90 && Math.abs(item.dx) < 280);
  let controls = collect(scope);
  // Разметка Business Suite может держать панель кнопок вне контейнера поля.
  if (controls.length < 2) controls = collect(document);
  return { point, controls: controls.slice(0, 24) };
})()`;

const FIND_INPUT_EXPR = `(() => {
  ${DEEP_QUERY_EXPR}
  const inputs = deepAll('input[type="file"]').filter(isImageInput);
  if (!inputs.length) return null;

  const composer = findComposer();
  const scope =
    composer?.closest(
      '[data-e2e*="chat"], [data-e2e*="message"], [class*="Chat"], [class*="chat"], [class*="Message"], [class*="message"], form'
    ) ||
    (chatLikePage()
      ? deepFind('[data-e2e*="chat"], [data-e2e*="message"], [class*="Chat"], [class*="Message"]')
      : null);
  if (scope) {
    const scoped = inputs.filter((input) => scope.contains(input));
    if (scoped.length) return scoped[scoped.length - 1];
  }
  return inputs[inputs.length - 1];
})()`;

/** Штатная кнопка стикеров TikTok в поле сообщения. */
const FIND_STICKER_BUTTON_EXPR = `(() => {
  ${DEEP_QUERY_EXPR}
  const composer = findComposer();
  const composerRect = composer ? composer.getBoundingClientRect() : null;
  const re = /(?:sticker|стикер)/i;
  const buttons = deepAll('button, [role="button"]').filter((element) => {
    if (!isVisible(element)) return false;
    const hint =
      (element.getAttribute('aria-label') || '') +
      ' ' +
      (element.getAttribute('title') || '') +
      ' ' +
      (element.getAttribute('data-e2e') || '') +
      ' ' +
      (typeof element.className === 'string' ? element.className : '') +
      ' ' +
      (element.textContent || '');
    return re.test(hint);
  });
  if (!buttons.length) return null;
  if (!composerRect) return buttons[buttons.length - 1];
  return buttons
    .map((element) => {
      const rect = element.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - (composerRect.left + composerRect.width / 2);
      const dy = rect.top + rect.height / 2 - (composerRect.top + composerRect.height / 2);
      return { element, distance: dx * dx + dy * dy };
    })
    .sort((left, right) => left.distance - right.distance)[0].element;
})()`;

/** Если отдельной кнопки стикеров нет — открываем эмодзи, там обычно вкладка. */
const FIND_EMOJI_BUTTON_EXPR = `(() => {
  ${DEEP_QUERY_EXPR}
  const composer = findComposer();
  const composerRect = composer ? composer.getBoundingClientRect() : null;
  const re = /(?:emoji|emoticon|smile|смайл|эмодзи)/i;
  const buttons = deepAll('button, [role="button"]').filter((element) => {
    if (!isVisible(element)) return false;
    const hint =
      (element.getAttribute('aria-label') || '') +
      ' ' +
      (element.getAttribute('title') || '') +
      ' ' +
      (element.getAttribute('data-e2e') || '') +
      ' ' +
      (typeof element.className === 'string' ? element.className : '') +
      ' ' +
      (element.textContent || '');
    return re.test(hint);
  });
  if (!buttons.length) return null;
  if (!composerRect) return buttons[buttons.length - 1];
  return buttons
    .map((element) => {
      const rect = element.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - (composerRect.left + composerRect.width / 2);
      const dy = rect.top + rect.height / 2 - (composerRect.top + composerRect.height / 2);
      return { element, distance: dx * dx + dy * dy };
    })
    .sort((left, right) => left.distance - right.distance)[0].element;
})()`;

/** Вкладка «Стикеры» внутри панели эмодзи. */
const FIND_STICKER_TAB_EXPR = `(() => {
  ${DEEP_QUERY_EXPR}
  const re = /^(?:stickers?|стикеры?)$/i;
  return (
    deepAll('button, [role="tab"], [role="button"], [role="menuitem"]').find((element) => {
      if (!isVisible(element)) return false;
      const hint = (
        (element.getAttribute('aria-label') || '') +
        ' ' +
        (element.textContent || '')
      ).trim();
      return re.test(hint);
    }) || null
  );
})()`;

function framesOf(wc) {
  try {
    const main = wc.mainFrame;
    const list = Array.isArray(main.framesInSubtree)
      ? main.framesInSubtree
      : [main, ...(Array.isArray(main.frames) ? main.frames : [])];
    const mainOrigin = main.origin;
    return list.filter((frame) => {
      if (!frame || frame.isDestroyed?.()) return false;
      if (frame === main) return true;
      const url = frame.url || '';
      if (url.startsWith('about:')) return true;
      if (isTikTokUrl(url)) return true;
      return frame.origin === mainOrigin;
    });
  } catch {
    return [];
  }
}

/** Чат может жить в панели слева (ctx.chatView), а не в основной ленте. */
function targetWebContents() {
  if (ctx.chatOpen) {
    const chat = ctx.chatView?.webContents;
    if (chat && !chat.isDestroyed()) return chat;
  }
  const main = ctx.view?.webContents;
  return main && !main.isDestroyed() ? main : null;
}

async function evaluateFrame(frame, code, { timeout = 8000 } = {}) {
  if (!frame || frame.isDestroyed?.()) return null;
  try {
    return await withTimeout(frame.executeJavaScript(code, true), timeout, 'таймаут выполнения');
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker frame eval:', err.message);
    return null;
  }
}

/** Хост и путь без query: в ссылках TikTok бывают токены, их не логируем. */
function describeUrl(raw) {
  try {
    const url = new URL(raw || '');
    return `${url.host}${url.pathname}`.slice(0, 120);
  } catch {
    return '';
  }
}

function pageLabel(wc) {
  try {
    const url = new URL(wc.getURL());
    return `${url.host}${url.pathname}`.slice(0, 80);
  } catch {
    return '';
  }
}

/** Последняя попытка отправки — для диагностики, без URL-параметров и текста. */
function writeSendLog(entry) {
  if (!rootDir) return;
  try {
    fs.mkdirSync(rootDir, { recursive: true });
    fs.writeFileSync(
      path.join(rootDir, 'send.log'),
      JSON.stringify({ at: new Date().toISOString(), ...entry }, null, 2),
      'utf8',
    );
  } catch {
    /* каталог недоступен — диагностика не критична */
  }
}

/**
 * Ищет фрейм с открытым чатом. Все фреймы проверяются параллельно с коротким
 * таймаутом: на странице ленты их десятки, и последовательные ожидания по 4 с
 * превращались в минуту «ничего не происходит» с вечным тостом «подождите».
 */
async function findChatFrame(wc) {
  const frames = framesOf(wc);
  if (process.env.OCTO_DEBUG) {
    console.warn(
      '[octo] sticker frames:',
      frames.map((frame) => describeUrl(frame.url)).join(' | '),
    );
  }
  if (!frames.length) return null;

  const main = wc.mainFrame;
  const results = await Promise.all(
    frames.map(async (frame) => ({
      frame,
      ready: Boolean(
        await evaluateFrame(frame, CHAT_READY_EXPR, { timeout: frame === main ? 2500 : 1500 }),
      ),
    })),
  );

  const mainResult = results.find((entry) => entry.frame === main);
  if (mainResult?.ready) return main;
  return results.find((entry) => entry.ready)?.frame || null;
}

/**
 * Ищет input[type=file] через DOM-агент CDP. В отличие от querySelector он
 * видит и закрытые shadow root — Business Suite иногда прячет поле загрузки
 * именно там.
 */
async function attachWithDomTree(dbg, file) {
  try {
    await withTimeout(dbg.sendCommand('DOM.enable'), 2000, 'DOM.enable');
    const doc = await withTimeout(
      dbg.sendCommand('DOM.getDocument', { depth: -1, pierce: true }),
      5000,
      'дерево DOM',
    );

    const inputs = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeName === 'INPUT' && node.backendNodeId) {
        const attrs = {};
        const list = Array.isArray(node.attributes) ? node.attributes : [];
        for (let index = 0; index + 1 < list.length; index += 2) {
          attrs[list[index].toLowerCase()] = list[index + 1];
        }
        if (
          (attrs.type || '').toLowerCase() === 'file' &&
          !('disabled' in attrs) &&
          isImageAccept(attrs.accept)
        ) {
          inputs.push(node);
        }
      }
      for (const child of node.children || []) walk(child);
      for (const shadow of node.shadowRoots || []) walk(shadow);
      if (node.contentDocument) walk(node.contentDocument);
    };
    walk(doc?.root);
    if (!inputs.length) return null;

    const input = inputs[inputs.length - 1];
    await withTimeout(
      dbg.sendCommand('DOM.setFileInputFiles', {
        files: [file],
        backendNodeId: input.backendNodeId,
      }),
      4000,
      'прикрепление файла через DOM',
    );
    return { mode: 'input' };
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker dom input:', err.message);
    return null;
  }
}

function attachWithDebugger(wc, file) {
  const dbg = wc.debugger;
  if (!dbg) return Promise.resolve(null);

  let attachedHere = false;
  let objectId = '';

  return (async () => {
    try {
      if (!dbg.isAttached()) {
        dbg.attach('1.3');
        attachedHere = true;
      }
      const found = await withTimeout(
        dbg.sendCommand('Runtime.evaluate', {
          expression: FIND_INPUT_EXPR,
          objectGroup: 'octo-sticker',
          includeCommandLineAPI: false,
        }),
        3000,
        'поиск поля загрузки',
      );
      objectId = found?.result?.objectId || '';
      if (!objectId) {
        // Поле может быть в закрытом shadow root: querySelector его не видит.
        const fromDom = await attachWithDomTree(dbg, file);
        if (fromDom) return fromDom;
        return null;
      }

      await withTimeout(
        dbg.sendCommand('DOM.setFileInputFiles', { files: [file], objectId }),
        4000,
        'прикрепление файла',
      );
      return { mode: 'input' };
    } catch (err) {
      if (process.env.OCTO_DEBUG) console.warn('[octo] sticker debugger:', err.message);
      return null;
    } finally {
      try {
        if (objectId && !attachedHere) {
          dbg.sendCommand('Runtime.releaseObject', { objectId }).catch(() => {});
        }
      } catch {
        /* объект уже освобождён */
      }
      try {
        if (attachedHere) dbg.detach();
      } catch {
        /* debugger уже отключён */
      }
    }
  })();
}

/**
 * Запасной путь для чатов, которые создают input[type=file] только по клику
 * на кнопку фото. Перехватываем системный диалог выбора файла через CDP и
 * подставляем файл прямо в открывшийся input.
 */
async function attachWithFileChooser(wc, file, frame = wc.mainFrame, report = null) {
  const dbg = wc.debugger;
  if (!dbg) return null;

  let attachedHere = false;
  let backendNodeId = 0;

  const onMessage = (_event, method, params) => {
    if (method === 'Page.fileChooserOpened' && params?.backendNodeId) {
      backendNodeId = params.backendNodeId;
    }
  };

  try {
    if (!dbg.isAttached()) {
      dbg.attach('1.3');
      attachedHere = true;
    }
    await withTimeout(dbg.sendCommand('Page.enable'), 2000, 'Page.enable');
    await withTimeout(
      dbg.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }),
      2000,
      'перехват выбора файла',
    );
    dbg.on('message', onMessage);

    const evaluateValue = async (expression, timeout, label) => {
      if (frame && frame !== wc.mainFrame) {
        return await evaluateFrame(frame, expression, { timeout });
      }
      const result = await withTimeout(
        dbg.sendCommand('Runtime.evaluate', {
          expression,
          returnByValue: true,
          userGesture: true,
        }),
        timeout,
        label,
      );
      return result?.result?.value ?? null;
    };

    const waitForChooser = async (ms) => {
      const until = Date.now() + ms;
      while (Date.now() < until && !backendNodeId) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return Boolean(backendNodeId);
    };

    // Меню «Фото/Видео» может отрисоваться в главном документе, даже если
    // кнопка вложения находится в iframe Business Suite.
    const clickPhotoEverywhere = async () => {
      const candidates = [frame, wc.mainFrame, ...framesOf(wc)];
      const seen = new Set();
      for (const candidate of candidates) {
        if (!candidate || seen.has(candidate)) continue;
        seen.add(candidate);
        try {
          if (await clickExprTrusted(FIND_PHOTO_MENU_ITEM_EXPR, candidate, 'пункт «Фото»')) {
            return true;
          }
        } catch {
          /* фрейм уже ушёл */
        }
      }
      return false;
    };

    const info = await evaluateValue(COMPOSER_CONTROLS_EXPR, 2500, 'кнопки поля сообщения');
    if (report) {
      report.controls = (info?.controls || []).map((item) => ({
        tag: item.tag,
        aria: item.aria,
        title: item.title,
        e2e: item.e2e,
        cls: item.cls,
        text: item.text,
        dx: item.dx,
        dy: item.dy,
        disabled: item.disabled,
      }));
      writeSendLog(report);
    }

    // Кнопка вложения может появляться только при наведении на поле.
    if (frame === wc.mainFrame && info?.point) {
      try {
        await withTimeout(
          dbg.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: Math.round(info.point.x),
            y: Math.round(info.point.y),
          }),
          1500,
          'наведение на поле сообщения',
        );
        await new Promise((resolve) => setTimeout(resolve, 150));
      } catch {
        /* наведение не критично */
      }
    }

    const clickAt = async (x, y) => {
      for (const type of ['mousePressed', 'mouseReleased']) {
        await withTimeout(
          dbg.sendCommand('Input.dispatchMouseEvent', {
            type,
            x,
            y,
            button: 'left',
            clickCount: 1,
            buttons: type === 'mousePressed' ? 1 : 0,
          }),
          2000,
          'клик по кнопке вложения',
        );
      }
    };

    /**
     * Нажимает элемент доверенным кликом CDP. В iframe координаты находим,
     * помечая элемент и складывая смещения вложенных документов.
     */
    const clickExprTrusted = async (expression, targetFrame, label) => {
      const marker = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      let marked = null;
      try {
        marked = await evaluateFrame(targetFrame, markTargetExpr(expression, marker), {
          timeout: 2500,
        });
      } catch {
        marked = null;
      }
      if (!marked) return false;

      let point = targetFrame === wc.mainFrame ? marked : null;
      if (!point && targetFrame !== wc.mainFrame) {
        point = await evaluateFrame(wc.mainFrame, markedPointExpr(marker), { timeout: 2500 });
        if (process.env.OCTO_DEBUG) {
          console.warn('[octo] sticker frame point:', label, Boolean(point));
        }
      }
      try {
        if (point) {
          await clickAt(Math.round(point.x), Math.round(point.y));
          return true;
        }
        // Чужой фрейм: координаты не сложить, кликаем помеченный элемент.
        return Boolean(
          await evaluateFrame(
            targetFrame,
            `(() => {
              const element = document.querySelector('[${TARGET_ATTR}="${marker}"]');
              if (!element) return false;
              element.click();
              return true;
            })()`,
            { timeout: 2000 },
          ),
        );
      } finally {
        try {
          await evaluateFrame(
            targetFrame,
            `document.querySelectorAll('[${TARGET_ATTR}]').forEach((node) => node.removeAttribute('${TARGET_ATTR}'))`,
            { timeout: 1000 },
          );
        } catch {
          /* фрейм уже ушёл */
        }
      }
    };

    const pressEscape = async () => {
      try {
        for (const type of ['rawKeyDown', 'keyUp']) {
          await withTimeout(
            dbg.sendCommand('Input.dispatchKeyEvent', {
              type,
              key: 'Escape',
              code: 'Escape',
              windowsVirtualKeyCode: 27,
            }),
            1500,
            'Escape',
          );
        }
      } catch {
        /* меню могло закрыться само */
      }
    };

    let handled = false;
    const uploadClicked = await clickExprTrusted(FIND_UPLOAD_BUTTON_EXPR, frame, 'кнопка вложения');
    if (uploadClicked) {
      handled = await waitForChooser(900);
      if (!handled && (await clickPhotoEverywhere())) {
        handled = await waitForChooser(1500);
      }
    }

    // Безликая иконка вложения: пробуем видимые кнопки рядом с редактором.
    if (!handled && frame === wc.mainFrame) {
      const current = await evaluateValue(COMPOSER_CONTROLS_EXPR, 2500, 'кнопки поля сообщения');
      const list = Array.isArray(current?.controls) ? current.controls : [];
      const hintOf = (item) => `${item.aria} ${item.title} ${item.e2e} ${item.text} ${item.cls}`;
      const banned =
        /send|emoji|gif|sticker|voice|mic|call|video|gift|settings|отправ|смайл|стикер|голос|звон|настро/i;
      const preferred =
        /attach|upload|photo|image|media|файл|фото|изображ|вложен|прикреп|plus|add|добав|\+/i;
      const usable = list.filter((item) => !item.disabled && !banned.test(hintOf(item)));
      const matched = usable.filter((item) => preferred.test(hintOf(item)));
      const iconOnly = usable
        .filter((item) => !String(item.text || '').trim() && item.dx < 80)
        .sort((left, right) => Math.abs(left.dx) - Math.abs(right.dx));
      const candidates = [...matched, ...iconOnly].slice(0, 5);

      if (report) {
        report.candidates = candidates.map((item) => ({
          aria: item.aria,
          title: item.title,
          e2e: item.e2e,
          cls: item.cls,
          text: item.text,
          dx: item.dx,
          dy: item.dy,
        }));
        writeSendLog(report);
      }

      for (const candidate of candidates) {
        try {
          await clickAt(candidate.x, candidate.y);
          if (await waitForChooser(700)) {
            handled = true;
            break;
          }
          if (await clickPhotoEverywhere()) {
            if (await waitForChooser(1200)) {
              handled = true;
              break;
            }
          }
          await pressEscape();
        } catch (err) {
          if (process.env.OCTO_DEBUG) console.warn('[octo] sticker control click:', err.message);
        }
      }
    }

    if (!handled || !backendNodeId) return null;

    await withTimeout(
      dbg.sendCommand('DOM.setFileInputFiles', { files: [file], backendNodeId }),
      4000,
      'прикрепление файла',
    );
    return { mode: 'input' };
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker file chooser:', err.message);
    return null;
  } finally {
    try {
      dbg.removeListener('message', onMessage);
    } catch {
      /* debugger уже отключён */
    }
    try {
      // Без таймаута эта очистка могла висеть вечно, а вместе с ней и весь
      // send(): `sending` не сбрасывался, и каждый следующий клик отвечал
      // «подождите, предыдущий стикер ещё отправляется».
      await withTimeout(
        dbg.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }),
        1500,
        'снятие перехвата выбора файла',
      );
    } catch {
      /* домен уже недоступен */
    }
    try {
      if (attachedHere) dbg.detach();
    } catch {
      /* debugger уже отключён */
    }
  }
}

/**
 * Настоящий drag-and-drop через CDP: события получают isTrusted, поэтому
 * чаты, которые игнорируют синтетический drop из страницы, принимают файл.
 */
async function attachWithDrag(wc, frame, file) {
  const dbg = wc.debugger;
  if (!dbg || frame !== wc.mainFrame) return null;

  let attachedHere = false;
  try {
    if (!dbg.isAttached()) {
      dbg.attach('1.3');
      attachedHere = true;
    }
    const evaluated = await withTimeout(
      dbg.sendCommand('Runtime.evaluate', {
        expression: `(() => {
          ${DEEP_QUERY_EXPR}
          const composer = findComposer();
          if (!composer) return null;
          const rect = composer.getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })()`,
        returnByValue: true,
      }),
      3000,
      'позиция поля сообщения',
    );
    const point = evaluated?.result?.value;
    if (!point) return null;

    const data = {
      items: [{ mimeType: MIME[extensionOf(file)] || 'application/octet-stream', data: '' }],
      files: [file],
      dragOperationsMask: 1,
    };
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await withTimeout(
        dbg.sendCommand('Input.dispatchDragEvent', {
          type,
          x: Math.round(point.x),
          y: Math.round(point.y),
          data,
        }),
        3000,
        `перетаскивание ${type}`,
      );
    }
    return { mode: 'drag' };
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker drag:', err.message);
    return null;
  } finally {
    try {
      if (attachedHere) dbg.detach();
    } catch {
      /* debugger уже отключён */
    }
  }
}

/**
 * Доверенный клик по элементу из main-процесса. Работает и во вложенном
 * фрейме: элемент помечается, его абсолютная точка ищется в главном документе.
 */
async function dispatchTrustedClick(dbg, x, y) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await dbg.sendCommand('Input.dispatchMouseEvent', {
      type,
      x: Math.round(x),
      y: Math.round(y),
      button: 'left',
      clickCount: 1,
      buttons: type === 'mousePressed' ? 1 : 0,
    });
  }
}

async function trustedClickElement(wc, frame, expression) {
  const dbg = wc.debugger;
  if (!dbg || !frame) return false;

  let attachedHere = false;
  const marker = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  try {
    if (!dbg.isAttached()) {
      dbg.attach('1.3');
      attachedHere = true;
    }
    const marked = await evaluateFrame(frame, markTargetExpr(expression, marker), {
      timeout: 2500,
    });
    if (!marked) return false;

    const point =
      frame === wc.mainFrame
        ? marked
        : await evaluateFrame(wc.mainFrame, markedPointExpr(marker), { timeout: 2500 });
    if (!point) return false;
    await dispatchTrustedClick(dbg, point.x, point.y);
    return true;
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] trusted click:', err.message);
    return false;
  } finally {
    try {
      await evaluateFrame(
        frame,
        `document.querySelectorAll('[${TARGET_ATTR}]').forEach((node) => node.removeAttribute('${TARGET_ATTR}'))`,
        { timeout: 1000 },
      );
    } catch {
      /* фрейм уже ушёл */
    }
    try {
      if (attachedHere) dbg.detach();
    } catch {
      /* debugger уже отключён */
    }
  }
}

function fallbackScript(base64, mime, name) {
  return `(async () => {
  ${DEEP_QUERY_EXPR}
  const b64 = ${JSON.stringify(base64)};
  const mime = ${JSON.stringify(mime)};
  const name = ${JSON.stringify(name)};
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let index = 0; index < bin.length; index += 1) bytes[index] = bin.charCodeAt(index);
  const file = new File([bytes], name, { type: mime });
  const data = new DataTransfer();
  data.items.add(file);

  const inputs = deepAll('input[type="file"]').filter(isImageInput);
  const composer = findComposer();
  const scope =
    composer?.closest(
      '[data-e2e*="chat"], [data-e2e*="message"], [class*="Chat"], [class*="chat"], [class*="Message"], [class*="message"], form'
    ) || null;
  const scoped = scope ? inputs.filter((input) => scope.contains(input)) : [];
  const input = scoped[scoped.length - 1] || inputs[inputs.length - 1] || null;
  if (input) {
    try {
      input.files = data.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { mode: 'input' };
    } catch {
      /* некоторые браузерные поля запрещают подмену files — пробуем drop */
    }
  }

  const target =
    findComposer() ||
    deepFind('[data-e2e*="chat"]') ||
    document.body;
  if (!target) return { mode: 'none', reason: 'no-input' };

  target.focus();
  const rect = target.getBoundingClientRect();
  const options = {
    bubbles: true,
    cancelable: true,
    dataTransfer: data,
    clientX: rect.left + Math.min(20, Math.max(4, rect.width / 2)),
    clientY: rect.top + Math.min(20, Math.max(4, rect.height / 2)),
  };
  for (const type of ['dragenter', 'dragover', 'drop']) {
    target.dispatchEvent(new DragEvent(type, options));
  }
  const paste = new DataTransfer();
  paste.items.add(file);
  target.dispatchEvent(
    new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: paste }),
  );
  return { mode: 'drop' };
})()`;
}

const SNAPSHOT_HELPER = `
  const previewNodes = (root) => {
    if (!root) return [];
    return deepAll(
      'img[src^="blob:"], img[src^="data:"], [data-e2e*="preview"], [data-e2e*="attachment"], [class*="Preview"], [class*="Attachment"], [class*="Upload"]',
      root,
    ).filter((el) => {
      if (el.tagName === 'IMG' && (el.complete && el.naturalWidth > 0)) return true;
      return isVisible(el);
    });
  };
  const peerHeaderText = () => {
    const header = deepFind(
      '[data-e2e="chat-room-header"], [data-e2e*="user-name"], [data-e2e*="chat-name"], [class*="ChatHeader"], header h2, header h3',
    );
    return header ? (header.innerText || header.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120) : '';
  };
  const composerScope = (composer) => {
    if (!composer) return null;
    const preferred = composer.closest(
      '[data-e2e*="chat"], [data-e2e*="message"], [class*="Chat"], [class*="chat"], [class*="Message"], [class*="message"], form',
    );
    const hasSend = (root) =>
      root &&
      deepAll('button, [role="button"]', root).some((el) => {
        const aria = (el.getAttribute('aria-label') || '').trim().toLowerCase();
        const text = (el.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
        const cls = typeof el.className === 'string' ? el.className : '';
        const e2e = (el.getAttribute('data-e2e') || '').trim().toLowerCase();
        return (
          e2e.includes('message-send') ||
          e2e.includes('send-button') ||
          e2e === 'send' ||
          /StyledSendButton|SendButton|send-button/i.test(cls) ||
          /^(send|отправить)$/.test(text) ||
          aria === 'send' ||
          aria === 'send message' ||
          aria === 'отправить' ||
          aria === 'отправить сообщение'
        );
      });
    if (preferred && hasSend(preferred)) return preferred;
    let cur = preferred || composer.parentElement;
    while (cur && cur !== document.documentElement) {
      const otherComposers = deepAll(COMPOSER_SELECTOR, cur).filter(
        (node) => isTypingField(node) && !isSearchField(node) && isVisible(node),
      );
      if (otherComposers.length > 1) break;
      if (hasSend(cur)) return cur;
      cur = cur.parentElement;
    }
    return preferred || composer.parentElement || null;
  };
`;

function captureTargetScript(token) {
  return `(() => {
  ${DEEP_QUERY_EXPR}
  ${SNAPSHOT_HELPER}
  const composer = findComposer();
  const scope = composerScope(composer);
  window.__octoStickerTarget = { token: ${JSON.stringify(token)}, composer, scope };
  if (scope) scope.setAttribute('data-octo-sticker-scope', ${JSON.stringify(token)});
  return {
    token: ${JSON.stringify(token)},
    href: location.href,
    peerText: peerHeaderText(),
    initialPreviews: previewNodes(scope).length,
    hadComposer: Boolean(composer),
    hasScope: Boolean(scope),
  };
})()`;
}

function autoSendScript(snapshot = {}) {
  return `(async () => {
  ${DEEP_QUERY_EXPR}
  ${SNAPSHOT_HELPER}
  const snap = ${JSON.stringify(snapshot || {})};
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (element) => {
    if (!element || element.disabled) return false;
    if (element.getAttribute('aria-disabled') === 'true') return false;
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0;
  };
  const labels = new Set(['send', 'send message', 'отправить', 'отправить сообщение']);
  const isSendButton = (element) => {
    const aria = (element.getAttribute('aria-label') || '').trim().toLowerCase();
    const text = (element.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    const cls = typeof element.className === 'string' ? element.className : '';
    const e2e = (element.getAttribute('data-e2e') || '').trim().toLowerCase();
    return (
      e2e.includes('message-send') ||
      e2e.includes('send-button') ||
      e2e === 'send' ||
      /StyledSendButton|SendButton|send-button/i.test(cls) ||
      /^(send|отправить)$/.test(text) ||
      labels.has(aria)
    );
  };
  const currentScope = () => {
    const marked = snap.token
      ? deepFind('[data-octo-sticker-scope="' + snap.token + '"]')
      : null;
    if (marked && marked.isConnected) return marked;
    return composerScope(findComposer());
  };
  const cleanup = () => {
    if (window.__octoStickerTarget?.token === snap.token) delete window.__octoStickerTarget;
    if (!snap.token) return;
    deepAll('[data-octo-sticker-scope="' + snap.token + '"]').forEach((node) =>
      node.removeAttribute('data-octo-sticker-scope'),
    );
  };

  let sawPreview = false;
  try {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (snap.href && location.href !== snap.href) {
        return { clicked: false, reason: 'peer-changed' };
      }
      const nowPeer = peerHeaderText();
      if (snap.peerText && nowPeer && nowPeer !== snap.peerText) {
        return { clicked: false, reason: 'peer-changed' };
      }
      const savedTarget =
        window.__octoStickerTarget?.token === snap.token ? window.__octoStickerTarget : null;
      if (snap.hadComposer && savedTarget?.composer && !savedTarget.composer.isConnected) {
        return { clicked: false, reason: 'peer-changed' };
      }

      const scope = currentScope();
      const composer = savedTarget?.composer && savedTarget.composer.isConnected
        ? savedTarget.composer
        : findComposer();
      if (scope) {
        const previews = previewNodes(scope);
        const hasPreviewDom = previews.length > (Number(snap.initialPreviews) || 0);
        const composerDraft = composer
          ? (typeof composer.value === 'string' ? composer.value : composer.innerText || '').trim()
          : '';
        const accessibleInputs = deepAll('input[type="file"]', scope).filter(isImageInput);
        const hasInputFiles = accessibleInputs.some((input) => input.files && input.files.length > 0);
        const attachmentReady = composerDraft
          ? hasPreviewDom
          : hasPreviewDom || (accessibleInputs.length ? hasInputFiles : true);
        if (attachmentReady) {
          sawPreview = true;
          const send = deepAll('button, [role="button"]', scope).find(
            (btn) => isSendButton(btn) && visible(btn),
          );
          if (send) {
            send.click();
            await sleep(350);
            return { clicked: true };
          }
        }
      }
      await sleep(200);
    }
    return { clicked: false, reason: sawPreview ? 'no-send-button' : 'no-preview' };
  } finally {
    cleanup();
  }
})()`;
}

/**
 * TikTok отвечает на фото в DM ошибкой «Эта функция недоступна в стране или
 * регионе получателя». Ловим её, чтобы не писать «отправлено» зря.
 */
const REGION_ERROR_EXPR = `(() => {
  const text = document.body ? document.body.innerText || '' : '';
  return /недоступн[а-я]*\\s+в\\s+стране\\s+или\\s+регионе|not available in .*region|not available in your (?:country|region)/i.test(
    text
  );
})()`;

const SEND_TIMEOUT_MS = Number(process.env.OCTO_STICKER_SEND_TIMEOUT_MS) || 25_000;

let sending = false;
/** Тикет активной отправки: старый «зависший» вызов не должен мешать новому. */
let activeSend = 0;
let sendSeq = 0;

/**
 * Прикрепляет файл внутри конкретного фрейма. Основной путь — подменить files
 * у input[type=file] и отправить change; если поля нет, пробуем drop/paste в
 * поле сообщения. Работает и в iframe, и в shadow root.
 */
async function attachInFrame(frame, file, item) {
  try {
    const base64 = fs.readFileSync(file).toString('base64');
    const name = `sticker${item.ext}`;
    const result = await evaluateFrame(frame, fallbackScript(base64, MIME[item.ext], name), {
      timeout: 8000,
    });
    if (result && result.mode && result.mode !== 'none') return result;
    return null;
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker frame attach:', err.message);
    return null;
  }
}

async function runSend(item, wc, ticket, report) {
  const file = itemFile(item);
  if (!fs.existsSync(file)) {
    report.stage = 'no-file';
    toast('Файл картинки пропал — удалите его из панели');
    return { ok: false, error: 'no-file' };
  }

  // Не трогаем чужие input[type=file] (например, загрузку аватара):
  // отправляем только когда на странице есть поле сообщения. Business Suite
  // держит чат во вложенном фрейме, поэтому проверяем всё дерево.
  report.stage = 'find-chat';
  writeSendLog(report);
  const chatFrame = await findChatFrame(wc);
  if (!chatFrame) {
    report.stage = 'not-chat';
    toast(
      report.page
        ? `Чат не найден на странице ${report.page} — откройте диалог в «Сообщениях» TikTok`
        : 'Откройте диалог в «Сообщениях» TikTok и выберите собеседника',
    );
    return { ok: false, error: 'not-chat', page: report.page };
  }
  if (activeSend !== ticket) return { ok: false, error: 'timeout' };

  report.stage = 'chat-found';
  report.frame = describeUrl(chatFrame.url);
  writeSendLog(report);
  if (process.env.OCTO_DEBUG) {
    console.warn('[octo] sticker chat frame:', report.frame);
  }

  const targetSnapshot =
    (await evaluateFrame(chatFrame, captureTargetScript(`octo-${ticket}`), { timeout: 2000 })) ||
    {};
  if (activeSend !== ticket) return { ok: false, error: 'timeout' };

  let attached = null;
  if (chatFrame === wc.mainFrame) {
    report.stage = 'attach-input';
    writeSendLog(report);
    attached = await attachWithDebugger(wc, file);
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker attach input:', Boolean(attached));
    if (!attached && activeSend === ticket) {
      report.stage = 'attach-chooser';
      writeSendLog(report);
      attached = await attachWithFileChooser(wc, file, wc.mainFrame, report);
      if (process.env.OCTO_DEBUG) {
        console.warn('[octo] sticker attach file chooser:', Boolean(attached));
      }
    }
  }

  // Во фрейме сначала перехватываем системный диалог: если чат создаёт
  // input только по клику на фото, drop/paste ничего не докажет.
  if (!attached && activeSend === ticket && chatFrame !== wc.mainFrame) {
    report.stage = 'attach-chooser-frame';
    writeSendLog(report);
    attached = await attachWithFileChooser(wc, file, chatFrame, report);
    if (process.env.OCTO_DEBUG) {
      console.warn('[octo] sticker attach file chooser (frame):', Boolean(attached));
    }
  }
  if (!attached && activeSend === ticket) {
    report.stage = 'attach-drag';
    writeSendLog(report);
    attached = await attachWithDrag(wc, chatFrame, file);
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker attach drag:', Boolean(attached));
  }
  if (!attached && activeSend === ticket) {
    report.stage = 'attach-fallback';
    writeSendLog(report);
    attached = await attachInFrame(chatFrame, file, item);
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker attach fallback:', Boolean(attached));
  }

  if (activeSend !== ticket) return { ok: false, error: 'timeout' };

  if (!attached || attached.mode === 'none') {
    report.stage = 'no-target';
    toast('Чат открыт, но поле загрузки не найдено — откройте диалог заново');
    return { ok: false, error: attached?.reason || 'no-target' };
  }

  report.stage = 'attached';
  report.mode = attached.mode;
  writeSendLog(report);

  // Даём сайту создать превью и ищем кнопку отправки только в том же диалоге и контейнере.
  await new Promise((resolve) => setTimeout(resolve, 250));
  if (activeSend !== ticket) return { ok: false, error: 'timeout' };
  report.stage = 'autosend';
  writeSendLog(report);
  const sent = await evaluateFrame(chatFrame, autoSendScript(targetSnapshot), { timeout: 6000 });
  if (activeSend !== ticket) return { ok: false, error: 'timeout' };

  report.stage = 'done';
  report.sent = Boolean(sent?.clicked);
  report.autoSendReason = sent?.reason || '';

  // После отправки TikTok может ответить баннером «недоступно в регионе».
  let regionBlocked = false;
  if (sent?.clicked) {
    for (let attempt = 0; attempt < 4 && !regionBlocked; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      regionBlocked = Boolean(await evaluateFrame(chatFrame, REGION_ERROR_EXPR, { timeout: 2000 }));
    }
  }
  report.regionBlocked = regionBlocked;

  if (regionBlocked) {
    toast('Получатель не может получать фото в личных сообщениях — картинка не доставлена');
  } else if (sent?.clicked) {
    toast('Картинка отправлена');
  } else if (sent?.reason === 'peer-changed') {
    toast('Собеседник сменился — отправка стикера отменена');
  } else if (sent?.reason === 'no-preview') {
    toast('Сайт не принял картинку — отправка отменена');
  } else {
    toast('Картинка прикреплена — нажмите «Отправить» в чате');
  }

  pushState();
  const failed = regionBlocked || sent?.reason === 'peer-changed' || sent?.reason === 'no-preview';
  return {
    ok: !failed,
    error:
      sent?.reason === 'peer-changed' || sent?.reason === 'no-preview' ? sent.reason : undefined,
    mode: attached.mode,
    sent: Boolean(sent?.clicked),
    regionBlocked,
  };
}

/**
 * Открывает штатную панель стикеров/эмодзи TikTok. Свои PNG туда добавить
 * нельзя — это только родные стикеры сайта, зато они работают во всех
 * регионах, где доступны личные сообщения.
 */
async function openNativePanel() {
  if (sending) {
    toast('Подождите: предыдущая картинка ещё отправляется');
    return { ok: false, error: 'busy' };
  }
  const wc = targetWebContents();
  if (!wc) {
    toast('Страница TikTok ещё не готова');
    return { ok: false, error: 'no-page' };
  }

  const chatFrame = await findChatFrame(wc);
  if (!chatFrame) {
    toast('Откройте диалог в «Сообщениях» TikTok и выберите собеседника');
    return { ok: false, error: 'not-chat' };
  }

  let opened = await trustedClickElement(wc, chatFrame, FIND_STICKER_BUTTON_EXPR);
  if (!opened) opened = await trustedClickElement(wc, chatFrame, FIND_EMOJI_BUTTON_EXPR);
  if (!opened) {
    toast('Не удалось открыть стикеры TikTok');
    return { ok: false, error: 'no-button' };
  }

  await new Promise((resolve) => setTimeout(resolve, 350));
  for (const frame of [chatFrame, wc.mainFrame]) {
    if (await trustedClickElement(wc, frame, FIND_STICKER_TAB_EXPR)) break;
  }

  toast('Стикеры TikTok открыты — выберите стикер');
  return { ok: true };
}

async function send(id) {
  const item = items.find((entry) => entry.id === id);
  if (!item) {
    toast('Картинка не найдена');
    return { ok: false, error: 'not-found' };
  }
  return sendItem(item);
}

/** Файл с диска (например, брошенный в чат): без добавления в стикеры. */
async function sendFile(source) {
  const ext = extensionOf(source);
  if (!ext || !MIME[ext]) {
    toast('Можно отправить только PNG, JPG, WebP или GIF');
    return { ok: false, error: 'not-image' };
  }

  try {
    const stat = fs.statSync(source);
    if (!stat.isFile() || stat.size > MAX_BYTES) {
      toast('Файл слишком большой для отправки');
      return { ok: false, error: 'too-big' };
    }
  } catch {
    toast('Не удалось прочитать файл');
    return { ok: false, error: 'no-file' };
  }

  return sendItem({ id: 'dropped', ext, name: path.basename(source), file: source });
}

async function sendItem(item) {
  if (sending) {
    // Вторая отправка не начинается, пока первая держит debugger и поле
    // страницы: иначе вызовы отцепляют отладчик друг у друга и путают файлы.
    // Зависший runSend завершается по таймаутам своих шагов.
    toast('Подождите: предыдущая картинка ещё отправляется');
    return { ok: false, error: 'busy' };
  }

  const wc = targetWebContents();
  if (!wc) {
    toast('Страница TikTok ещё не готова');
    return { ok: false, error: 'no-page' };
  }

  const ticket = ++sendSeq;
  sending = true;
  activeSend = ticket;
  const report = {
    page: pageLabel(wc),
    target: ctx.chatOpen ? 'chat' : 'main',
    stage: 'start',
  };
  writeSendLog(report);
  toast('Отправляю картинку…');

  const watchdog = setTimeout(() => {
    if (activeSend !== ticket) return;
    // Не сбрасываем activeSend/sending: старый runSend всё ещё держит
    // debugger и поле страницы. Он завершится по своим таймаутам, и только
    // тогда новая отправка получит управление — иначе два вызова работают
    // с одной страницей одновременно и отцепляют отладчик друг у друга.
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker send watchdog fired');
    writeSendLog({ ...report, stage: 'watchdog' });
    toast('Картинка не отправлена: страница TikTok не ответила. Попробуйте ещё раз');
  }, SEND_TIMEOUT_MS);

  try {
    const result = await runSend(item, wc, ticket, report);
    writeSendLog({ ...report, result });
    if (result?.ok && result?.sent !== false && item.id && item.id !== 'dropped') {
      const stored = items.find((entry) => entry.id === item.id);
      if (stored) {
        stored.usedAt = Date.now();
        writeIndex();
        syncState();
        pushState();
      }
    }
    return result;
  } catch (err) {
    const message = String(err?.message || err);
    logger.warn('stickers', 'send failed', message);
    writeSendLog({ ...report, error: message });
    toast('Не удалось отправить картинку');
    return { ok: false, error: message };
  } finally {
    clearTimeout(watchdog);
    if (activeSend === ticket) {
      activeSend = 0;
      sending = false;
    }
  }
}

async function importFromArchiveEntries(entries = []) {
  if (!rootDir) init();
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
    fs.mkdirSync(path.join(rootDir, THUMB_DIR), { recursive: true });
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
    const file = path.join(rootDir, `${id}${ext}`);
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
      items.unshift(nextItem);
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

function sanitizeIdent(raw, maxLen = 40) {
  return String(raw || '')
    .replace(/[^a-zA-Z0-9_.:-]/g, '')
    .slice(0, maxLen);
}

function sanitizeKeyArray(list, cap = 24) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const clean = sanitizeIdent(item, 48);
    if (clean && !out.includes(clean)) {
      out.push(clean);
      if (out.length >= cap) break;
    }
  }
  return out;
}

function sanitizeShortText(raw, maxLen = 140) {
  return String(raw || '')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\d{7,}/g, '[id]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeNativeStickerSample(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    type: Math.round(Number(raw.type) || 0),
    subType: Math.round(Number(raw.subType) || 0),
    scene: sanitizeIdent(raw.scene, 48),
    stickerBizType: sanitizeIdent(raw.stickerBizType, 40),
    inActiveConv: Boolean(raw.inActiveConv),
    inStoreMap: Boolean(raw.inStoreMap),
    hasClientId: Boolean(raw.hasClientId),
    hasServerId: Boolean(raw.hasServerId),
    hasContentPb: Boolean(raw.hasContentPb),
    hasStickerCard: Boolean(raw.hasStickerCard),
    stickerCardKeys: sanitizeKeyArray(raw.stickerCardKeys, 16),
    contentPbKeys: sanitizeKeyArray(raw.contentPbKeys, 16),
    contentType: sanitizeIdent(raw.contentType, 16),
    contentKeys: sanitizeKeyArray(raw.contentKeys, 16),
    extKeys: sanitizeKeyArray(raw.extKeys, 16),
    hasFileInfo: Boolean(raw.hasFileInfo),
    hasUrl: Boolean(raw.hasUrl),
    urlHost: sanitizeIdent(raw.urlHost, 80),
    width: Math.max(0, Math.round(Number(raw.width) || 0)),
    height: Math.max(0, Math.round(Number(raw.height) || 0)),
    fromMe: Boolean(raw.fromMe),
  };
}

function sanitizeNativeStickerReport(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const stickerTypeCounts = {};
  if (src.stickerTypeCounts && typeof src.stickerTypeCounts === 'object') {
    for (const [k, v] of Object.entries(src.stickerTypeCounts).slice(0, 12)) {
      const cleanKey = sanitizeIdent(k, 16);
      const num = Math.max(0, Math.round(Number(v) || 0));
      if (cleanKey && num > 0) stickerTypeCounts[cleanKey] = num;
    }
  }
  const topMessageTypes = Array.isArray(src.topMessageTypes)
    ? src.topMessageTypes
        .filter((x) => x && typeof x === 'object')
        .slice(0, 12)
        .map((x) => ({
          type: Math.round(Number(x.type) || 0),
          count: Math.max(0, Math.round(Number(x.count) || 0)),
        }))
    : [];
  const samples = Array.isArray(src.samples)
    ? src.samples.slice(0, 6).map(sanitizeNativeStickerSample).filter(Boolean)
    : [];

  return {
    framesScanned: Math.max(0, Math.round(Number(src.framesScanned) || 0)),
    hasBytedIM: Boolean(src.hasBytedIM),
    bytedIMSource: sanitizeIdent(src.bytedIMSource || 'none', 32),
    hasStorePlugin: Boolean(src.hasStorePlugin),
    storeKeys: sanitizeKeyArray(src.storeKeys, 32),
    cmKeys: sanitizeKeyArray(src.cmKeys, 32),
    activeConvFound: Boolean(src.activeConvFound),
    activeConvSource: sanitizeIdent(src.activeConvSource || 'none', 32),
    hasActiveConvInstance: Boolean(src.hasActiveConvInstance),
    canForwardMessage: Boolean(src.canForwardMessage),
    canCreateMessage: Boolean(src.canCreateMessage),
    canSendMessage: Boolean(src.canSendMessage),
    storeMsgCount: Math.max(0, Math.round(Number(src.storeMsgCount) || 0)),
    mmMsgCount: Math.max(0, Math.round(Number(src.mmMsgCount) || 0)),
    totalMsgsScanned: Math.max(0, Math.round(Number(src.totalMsgsScanned) || 0)),
    stickerMsgTotal: Math.max(0, Math.round(Number(src.stickerMsgTotal) || 0)),
    uniqueStickers: Math.max(0, Math.round(Number(src.uniqueStickers) || 0)),
    stickerTypeCounts,
    topMessageTypes,
    bestCandidate: sanitizeNativeStickerSample(src.bestCandidate),
    samples,
    urlPath: sanitizeIdent(src.urlPath, 48),
  };
}

function sanitizeSendTestResult(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    ok: Boolean(src.ok),
    reason: sanitizeIdent(src.reason, 32),
    via: sanitizeIdent(src.via, 24),
    candidate: sanitizeNativeStickerSample(src.candidate),
    statusCode:
      src.statusCode != null && Number.isFinite(Number(src.statusCode))
        ? Number(src.statusCode)
        : null,
    statusMsg: sanitizeShortText(src.statusMsg, 140),
    checkCode:
      src.checkCode != null && Number.isFinite(Number(src.checkCode))
        ? Number(src.checkCode)
        : null,
    checkMsg: sanitizeShortText(src.checkMsg, 140),
    hasServerId: Boolean(src.hasServerId),
    flightStatus:
      src.flightStatus != null && Number.isFinite(Number(src.flightStatus))
        ? Number(src.flightStatus)
        : null,
    errorName: sanitizeIdent(src.errorName, 32),
    errorMsg: sanitizeShortText(src.errorMsg, 140),
  };
}

function collectChatCandidateWebContents() {
  const list = [];
  const candidates = ctx.chatOpen
    ? [ctx.chatView?.webContents, ctx.view?.webContents]
    : [ctx.view?.webContents, ctx.chatView?.webContents];
  const seen = new Set();
  for (const wc of candidates) {
    if (!wc || wc.isDestroyed() || seen.has(wc)) continue;
    seen.add(wc);
    list.push(wc);
  }
  return list;
}

async function evalEnhanceAcrossFrames(methodName, { userGesture = false, timeout = 5000 } = {}) {
  const expr = `window.__octoChatEnhance && typeof window.__octoChatEnhance.${methodName} === 'function' ? window.__octoChatEnhance.${methodName}() : null`;
  const entries = [];
  for (const wc of collectChatCandidateWebContents()) {
    const frames = framesOf(wc);
    const results = await Promise.all(
      frames.map(async (frame) => {
        if (!frame || frame.isDestroyed?.()) return null;
        try {
          const val = await withTimeout(
            frame.executeJavaScript(expr, userGesture),
            timeout,
            'таймаут стикеров',
          );
          return val && typeof val === 'object' ? { wc, frame, val } : null;
        } catch {
          return null;
        }
      }),
    );
    for (const item of results) {
      if (item) entries.push(item);
    }
  }
  return entries;
}

function scoreEnhanceReport(entry) {
  const d = entry?.val?.diag || entry?.val || {};
  let s = 0;
  if (entry?.val?.ok) s += 1000;
  if (d.activeConvFound) s += 200;
  if (d.hasBytedIM) s += 100;
  if (d.hasStorePlugin) s += 50;
  s += Math.min(50, Number(d.stickerMsgTotal) || 0);
  s += Math.min(20, Number(d.totalMsgsScanned) || 0) * 0.1;
  return s;
}

/**
 * Read-only диагностика нативных стикеров TikTok в живом BytedIM:
 * проверяет, какие сообщения-стикеры (`1805`, `5`, `15`) уже есть в памяти
 * открытой сессии и доступны ли методы `StorePlugin` / `BytedIM`.
 */
async function diagnoseNative() {
  const entries = await evalEnhanceAcrossFrames('diagnoseStickers');
  if (!entries.length) {
    toast('Откройте диалог в «Сообщениях» TikTok и выберите собеседника');
    return { ok: false, error: 'not-chat' };
  }
  entries.sort((a, b) => scoreEnhanceReport(b) - scoreEnhanceReport(a));
  const best = entries[0].val;
  const report = sanitizeNativeStickerReport({ ...best, framesScanned: entries.length });
  logger.info('stickers', 'diagnose native', report);
  try {
    clipboard.writeText(JSON.stringify(report, null, 2));
  } catch {
    /* буфер обмена недоступен */
  }
  if (report.stickerMsgTotal > 0) {
    toast(`Стикеры BytedIM: найдено ${report.stickerMsgTotal}. Отчёт скопирован`);
  } else {
    toast('Стикеры BytedIM: пока 0. Откройте чат со стикером; отчёт скопирован');
  }
  return { ok: true, report };
}

/**
 * Пилотный тест отправки ОДНОГО уже найденного в BytedIM нативного стикера
 * в текущий открытый чат после явного подтверждения пользователя.
 */
async function testSendNative() {
  const entries = await evalEnhanceAcrossFrames('previewNativeStickerTest');
  if (!entries.length) {
    toast('Откройте диалог в «Сообщениях» TikTok и выберите собеседника');
    return { ok: false, error: 'not-chat' };
  }
  entries.sort((a, b) => scoreEnhanceReport(b) - scoreEnhanceReport(a));
  const target = entries[0];
  const preview = target.val;
  const diag = sanitizeNativeStickerReport({ ...preview.diag, framesScanned: entries.length });

  if (!preview.ok) {
    if (preview.reason === 'no-stickers-found') {
      toast('В загруженных чатах нет стикеров TikTok — пролистайте чат со стикером');
      return { ok: false, error: 'no-stickers-found', diag };
    }
    toast('Откройте диалог в «Сообщениях» TikTok и выберите собеседника');
    return { ok: false, error: preview.reason || 'not-chat', diag };
  }

  const cand = sanitizeNativeStickerSample(preview.candidate);
  const typeLabel = String(cand?.type || 0);
  const bizLabel = cand?.stickerBizType || 'sticker';
  const viaLabel = preview.via === 'store-forward' ? 'forwardMessage' : 'createMessage';
  const parentWin = ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined;
  const confirm = await showMessageBox(parentWin, {
    type: 'question',
    title: 'Тест отправки стикера TikTok',
    message: 'Отправить один найденный стикер TikTok в текущий открытый диалог?',
    detail: `Тип ${typeLabel} (${bizLabel}), метод ${viaLabel}. Это проверка ответа сервера без сохранения. Результат скопируется в буфер обмена.`,
    buttons: ['Отправить тестовый стикер', 'Отмена'],
    defaultId: 1,
    cancelId: 1,
  });
  if (confirm.response !== 0) {
    return { ok: false, cancelled: true };
  }

  let rawResult = null;
  try {
    rawResult = await withTimeout(
      target.frame.executeJavaScript(
        "window.__octoChatEnhance && typeof window.__octoChatEnhance.testSendNativeSticker === 'function' ? window.__octoChatEnhance.testSendNativeSticker() : null",
        true,
      ),
      10000,
      'таймаут отправки теста',
    );
  } catch (err) {
    rawResult = { ok: false, reason: 'exec-error', errorName: err?.name, errorMsg: err?.message };
  }

  const result = sanitizeSendTestResult(rawResult);
  const report = { ...result, diag };
  logger.info('stickers', 'test send native', report);
  try {
    clipboard.writeText(JSON.stringify(report, null, 2));
  } catch {
    /* буфер обмена недоступен */
  }

  if (result.ok) {
    toast('Сервер принял нативный стикер! Результат скопирован в буфер');
  } else {
    const code =
      result.checkCode ?? result.statusCode ?? (result.errorName || result.reason || 'error');
    if (result.statusCode !== null || result.checkCode !== null) {
      toast(`Сервер отклонил стикер (${code}). Результат скопирован в буфер`);
    } else {
      toast(`Не удалось проверить отправку стикера (${code})`);
    }
  }
  return { ok: result.ok, report };
}

module.exports = {
  SCHEME_PRIVILEGE,
  registerScheme,
  init,
  addFromDialog,
  addFromFolder,
  addFromUrl,
  toggleFavorite,
  remove,
  openFolder,
  openNativePanel,
  diagnoseNative,
  testSendNative,
  send,
  sendFile,
  findChatFrame,
  detectImageExt,
  isSafeStickerUrl,
  importFromArchiveEntries,
  DEEP_QUERY_EXPR,
};
