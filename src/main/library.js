'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app, dialog } = require('electron');
const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const { isTikTokUrl, authorFromUrl } = require('./shared');
const player = require('./player');
const logger = require('./logger');

/**
 * Библиотека: закладки с таймкодом и заметкой, очередь «посмотреть позже»,
 * поиск и экспорт. Всё хранится локально в состоянии приложения, никаких
 * запросов к TikTok.
 */

const MAX_ITEMS = 500;
const MAX_TAGS = 10;
const LOCAL_VIDEO_EXT = /\.(mp4|webm|mov|mkv|m4v)$/i;

let items = [];
let queue = [];
let auto = false;
let pendingSeek = null;
let currentId = null;
let pollTimer = null;
let lastEnded = null;
/** После openItem() ждём коммита адреса, а не сравниваем его сразу. */
let awaitingUrl = null;
let checking = false;

function cleanTitle(raw) {
  return String(raw || '')
    .replace(/\s*[|—–]\s*TikTok\s*$/i, '')
    .replace(/^TikTok\s*[-–—]\s*/i, '')
    .trim()
    .slice(0, 160);
}

function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const seen = new Set();
  const result = [];
  for (const tag of list) {
    const clean = String(tag || '')
      .trim()
      .replace(/^#+/, '')
      .slice(0, 32);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= MAX_TAGS) break;
  }
  return result;
}

function readSettings() {
  const saved = readState().library;
  const value = saved && typeof saved === 'object' ? saved : {};
  const savedItems = Array.isArray(value.items) ? value.items : [];
  const savedQueue = Array.isArray(value.queue) ? value.queue : [];

  const clean = savedItems
    .filter((item) => item && typeof item.url === 'string' && isTikTokUrl(item.url))
    .slice(0, MAX_ITEMS)
    .map((item) => ({
      id: typeof item.id === 'string' ? item.id : crypto.randomUUID(),
      url: item.url,
      author: typeof item.author === 'string' ? item.author : '',
      title: typeof item.title === 'string' ? item.title : '',
      time: Math.max(0, Number(item.time) || 0),
      note: typeof item.note === 'string' ? item.note.slice(0, 500) : '',
      tags: normalizeTags(item.tags),
      localPath: typeof item.localPath === 'string' ? item.localPath.trim().slice(0, 1024) : '',
      savedAt: Number(item.savedAt) || Date.now(),
    }));

  const ids = new Set(clean.map((item) => item.id));
  return {
    items: clean,
    queue: savedQueue.filter((id) => typeof id === 'string' && ids.has(id)),
    auto: value.auto === true,
  };
}

function hasUsableLocalFile(filePath) {
  if (!filePath || typeof filePath !== 'string' || !LOCAL_VIDEO_EXT.test(filePath)) return false;
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function publicState() {
  return {
    items: items.map((item) => ({
      id: item.id,
      url: item.url,
      author: item.author,
      title: item.title,
      time: item.time,
      note: item.note,
      tags: Array.isArray(item.tags) ? item.tags.slice() : [],
      hasLocalFile: hasUsableLocalFile(item.localPath),
      savedAt: item.savedAt,
    })),
    queue: queue.slice(),
    auto,
  };
}

function snapshot() {
  return publicState();
}

function videoIdFromUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const match = rawUrl.match(/\/(?:video|photo)\/(\d+)/i);
  return match ? match[1] : '';
}

function normalizePageKey(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.origin}${pathname}`;
  } catch {
    return '';
  }
}

/** Данные о закладках и метках плагинов для отрисовки на волне прогресса. */
function buildSeekMarkers(list = items) {
  const markers = [];
  for (const item of Array.isArray(list) ? list : []) {
    const time = Math.max(0, Math.round(Number(item?.time) || 0));
    if (time <= 0 || typeof item?.url !== 'string') continue;
    const pageKey = normalizePageKey(item.url);
    const videoId = videoIdFromUrl(item.url);
    if (!pageKey && !videoId) continue;
    markers.push({
      id: item.id || '',
      time,
      note: typeof item.note === 'string' ? item.note : '',
      title: typeof item.title === 'string' ? item.title : '',
      pageKey,
      videoId,
    });
  }
  try {
    const pluginMarkers = require('./plugins').getSeekMarkers?.();
    if (Array.isArray(pluginMarkers)) {
      for (const pm of pluginMarkers) {
        const time = Math.max(0, Math.round(Number(pm?.time) || 0));
        const endTime = Number(pm?.endTime) > time ? Math.round(Number(pm.endTime)) : undefined;
        if (time === 0 && !endTime) continue;
        const url = typeof pm?.url === 'string' ? pm.url : '';
        const pageKey = url ? normalizePageKey(url) : '';
        const videoId =
          typeof pm?.videoId === 'string' && pm.videoId
            ? pm.videoId
            : url
              ? videoIdFromUrl(url)
              : '*';
        markers.push({
          id: String(pm?.id || ''),
          time,
          ...(endTime ? { endTime } : {}),
          note: typeof pm?.label === 'string' ? pm.label : '',
          title: typeof pm?.pluginName === 'string' ? pm.pluginName : '',
          color: typeof pm?.color === 'string' ? pm.color : '',
          pageKey,
          videoId,
          source: 'plugin',
        });
      }
    }
  } catch {
    /* plugins ещё не загружен */
  }
  markers.sort((left, right) => left.time - right.time);
  return markers.slice(0, 260);
}

const syncedSeekMarkersByWc = new WeakMap();

function resetSeekMarkerCache(wc) {
  if (wc) syncedSeekMarkersByWc.delete(wc);
}

/** Передать список закладок с таймкодами во вкладки и основной view для меток на seekbar. */
function syncSeekMarkers(targetWc = null, { spa = false } = {}) {
  const targets = [];
  const pushTarget = (wc) => {
    if (!wc || typeof wc.isDestroyed !== 'function' || wc.isDestroyed()) return;
    if (typeof wc.executeJavaScript !== 'function') return;
    if (!targets.includes(wc)) targets.push(wc);
  };

  if (targetWc) {
    pushTarget(targetWc);
  } else {
    pushTarget(ctx.view?.webContents);
    try {
      const tabs = require('./tabs');
      if (typeof tabs.allWebContents === 'function') {
        for (const wc of tabs.allWebContents()) pushTarget(wc);
      }
    } catch {
      /* tabs ещё не инициализирован */
    }
  }

  if (!targets.length) return;
  const markers = buildSeekMarkers();
  const payload = JSON.stringify(markers);
  const empty = markers.length === 0;
  let script = '';
  for (const wc of targets) {
    const url = typeof wc.getURL === 'function' ? wc.getURL() : '';
    if (url && !/^https?:/i.test(url)) continue;
    const prev = syncedSeekMarkersByWc.get(wc);
    // Если закладок с таймкодами нет и в странице их тоже не было (или уже очищены),
    // не гоняем executeJavaScript и перерисовку seekbar на каждый свайп.
    if (empty && (!prev || prev === '[]')) {
      syncedSeekMarkersByWc.set(wc, '[]');
      continue;
    }
    if (!spa && prev === payload && empty) continue;
    if (!script) {
      script = `(() => {
    window.__octoSeekBookmarks = ${payload};
    if (window.__octoMd3 && typeof window.__octoMd3.refreshSeekMarkers === 'function') {
      window.__octoMd3.refreshSeekMarkers();
    }
  })();`;
    }
    syncedSeekMarkersByWc.set(wc, payload);
    wc.executeJavaScript(script, true).catch(() => {});
  }
}

function sync() {
  const saved = readSettings();
  items = saved.items;
  queue = saved.queue;
  auto = saved.auto === true;
  ctx.library = publicState();
  syncSeekMarkers();
}

function save() {
  writeState({ library: { items, queue, auto } });
  ctx.library = publicState();
  pushState();
  syncSeekMarkers();
}

function currentVideo() {
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return null;
  // Тесты подменяют адрес, чтобы не открывать настоящий TikTok.
  const url = process.env.OCTO_LIBRARY_URL || wc.getURL();
  if (!isTikTokUrl(url)) return null;
  return { url, author: authorFromUrl(url), title: cleanTitle(wc.getTitle()) };
}

function matchesBookmarkUrl(itemUrl, targetUrl) {
  if (!itemUrl || !targetUrl) return false;
  if (samePage(itemUrl, targetUrl)) return true;
  const itemId = videoIdFromUrl(itemUrl);
  const targetId = videoIdFromUrl(targetUrl);
  return Boolean(itemId && targetId && itemId === targetId);
}

function findCompletedLocalFile(targetUrl) {
  if (!targetUrl) return '';
  for (const entry of ctx.downloads || []) {
    if (!entry || entry.state !== 'completed' || !hasUsableLocalFile(entry.path)) continue;
    if (
      matchesBookmarkUrl(targetUrl, entry.sourceUrl) ||
      matchesBookmarkUrl(targetUrl, entry.url)
    ) {
      return entry.path;
    }
  }
  return '';
}

async function addCurrent({ queue: toQueue = false } = {}) {
  const video = currentVideo();
  if (!video) {
    toast('Откройте ролик TikTok, чтобы сохранить его');
    return null;
  }

  const info = await player.status();
  const time = info ? Math.max(0, Math.round(Number(info.time) || 0)) : 0;
  const existing = items.find((item) => item.url === video.url && Math.abs(item.time - time) < 2);
  if (existing) {
    toast('Этот ролик с этой секунды уже сохранён');
    return existing;
  }

  const item = {
    id: crypto.randomUUID(),
    url: video.url,
    author: video.author,
    title: video.title,
    time,
    note: '',
    tags: [],
    localPath: findCompletedLocalFile(video.url),
    savedAt: Date.now(),
  };
  items.unshift(item);
  items = items.slice(0, MAX_ITEMS);
  if (toQueue) queue.unshift(item.id);
  save();
  toast(toQueue ? 'Добавлено в «Посмотреть позже»' : 'Ролик сохранён в библиотеку');
  return item;
}

function addItem({
  url,
  author = '',
  title = '',
  time = 0,
  note = '',
  tags = [],
  localPath = '',
  queue: toQueue = false,
  silent = false,
} = {}) {
  const cleanUrl = typeof url === 'string' ? url.trim() : '';
  if (!isTikTokUrl(cleanUrl)) return null;
  const cleanSec = Math.max(0, Math.round(Number(time) || 0));
  const existing = items.find(
    (item) => item.url === cleanUrl && Math.abs(item.time - cleanSec) < 2,
  );
  if (existing) {
    if (toQueue && !queue.includes(existing.id)) {
      queue.unshift(existing.id);
      save();
    }
    return existing;
  }

  const item = {
    id: crypto.randomUUID(),
    url: cleanUrl,
    author:
      typeof author === 'string' && author.trim()
        ? author.trim().slice(0, 80)
        : authorFromUrl(cleanUrl),
    title: cleanTitle(title),
    time: cleanSec,
    note: typeof note === 'string' ? note.slice(0, 500) : '',
    tags: normalizeTags(tags),
    localPath: hasUsableLocalFile(localPath) ? localPath : findCompletedLocalFile(cleanUrl),
    savedAt: Date.now(),
  };
  items.unshift(item);
  items = items.slice(0, MAX_ITEMS);
  if (toQueue) queue.unshift(item.id);
  save();
  if (!silent) {
    toast(toQueue ? 'Добавлено в «Посмотреть позже»' : 'Ролик сохранён в библиотеку');
  }
  return item;
}

function remove(id) {
  const next = items.filter((item) => item.id !== id);
  if (next.length === items.length) return;
  items = next;
  queue = queue.filter((entry) => entry !== id);
  if (currentId === id) stopAuto();
  save();
}

function setNote(id, note) {
  const item = items.find((entry) => entry.id === id);
  if (!item) return;
  item.note = String(note || '').slice(0, 500);
  save();
}

function setTags(id, rawTags) {
  const item = items.find((entry) => entry.id === id);
  if (!item) return false;
  item.tags = normalizeTags(rawTags);
  logger.info('library', 'setTags', { id, count: item.tags.length });
  save();
  return true;
}

function attachLocalFile(sourceUrl, filePath) {
  if (!sourceUrl || !hasUsableLocalFile(filePath)) return 0;
  let updated = 0;
  for (const item of items) {
    if (matchesBookmarkUrl(item.url, sourceUrl)) {
      item.localPath = filePath;
      updated += 1;
    }
  }
  if (updated > 0) {
    logger.info('library', 'attachLocalFile', { count: updated });
    save();
  }
  return updated;
}

function linkLocalFile(id, filePath) {
  const item = items.find((entry) => entry.id === id);
  if (!item || !hasUsableLocalFile(filePath)) return false;
  item.localPath = filePath;
  logger.info('library', 'linkLocalFile', { id });
  save();
  return true;
}

function getItem(id) {
  const item = items.find((entry) => entry.id === id);
  return item ? { ...item, tags: Array.isArray(item.tags) ? item.tags.slice() : [] } : null;
}

function toggleQueue(id) {
  if (!items.some((item) => item.id === id)) return;
  queue = queue.includes(id) ? queue.filter((entry) => entry !== id) : [id, ...queue];
  save();
  toast(queue.includes(id) ? 'Добавлено в очередь' : 'Убрано из очереди');
}

function clearQueue() {
  if (!queue.length) return;
  queue = [];
  stopAuto();
  save();
  toast('Очередь очищена');
}

/** Автопереход: пока играет запись из очереди, следим за концом ролика. */
function stopAuto() {
  currentId = null;
  lastEnded = null;
  awaitingUrl = null;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

/** TikTok добавляет к адресу query/hash — сравниваем саму страницу. */
function samePage(current, saved) {
  try {
    const left = new URL(current);
    const right = new URL(saved);
    return left.origin === right.origin && left.pathname === right.pathname;
  } catch {
    return current === saved;
  }
}

function advanceQueue() {
  const index = queue.indexOf(currentId);
  if (index === -1) {
    stopAuto();
    return false;
  }
  const next = queue[index + 1];
  if (!next) {
    stopAuto();
    toast('Очередь закончилась');
    return false;
  }
  return openItem(next);
}

async function checkQueue() {
  if (checking) return;
  checking = true;
  try {
    if (!auto || !currentId) return;
    const wc = ctx.view?.webContents;
    const item = items.find((entry) => entry.id === currentId);
    if (!wc || wc.isDestroyed() || !item) {
      stopAuto();
      return;
    }

    if (!samePage(wc.getURL(), item.url)) {
      // Страница ещё грузится после openItem(): адрес коммитится позже тика,
      // а TikTok может добавить query. В это время старую страницу не читаем,
      // иначе счётчик ended старого ролика станет базой для нового.
      if (awaitingUrl && Date.now() < awaitingUrl.until) return;
      stopAuto();
      return;
    }
    awaitingUrl = null;

    const info = await player.status();
    if (currentId !== item.id) return;
    if (!info) return;
    if (lastEnded === null) {
      lastEnded = Number(info.ended) || 0;
      return;
    }
    if (Number(info.ended) > lastEnded) {
      lastEnded = Number(info.ended);
      advanceQueue();
    }
  } finally {
    checking = false;
  }
}

function startAuto() {
  if (!auto || !currentId || pollTimer) return;
  lastEnded = null;
  pollTimer = setInterval(checkQueue, 1200);
  if (typeof pollTimer.unref === 'function') pollTimer.unref();
}

function toggleAuto() {
  auto = !auto;
  save();
  if (!auto) {
    stopAuto();
    toast('Автопереход выключен');
    return;
  }

  // Если сейчас играет ролик из очереди, подхватываем его без перезагрузки.
  const wc = ctx.view?.webContents;
  const url = wc && !wc.isDestroyed() ? wc.getURL() : '';
  const current = queue
    .map((id) => items.find((item) => item.id === id))
    .find((item) => item && samePage(item.url, url));
  currentId = current ? current.id : null;
  startAuto();
  toast('Автопереход по очереди включён');
}

/** Открыть сохранённый ролик и вернуться на его секунду. */
function openItem(id, { inTab = false } = {}) {
  const item = items.find((entry) => entry.id === id);
  if (!item) return false;
  if (inTab) {
    require('./tabs').open(item.url, {
      title: item.title || item.author || '',
      seekTo: item.time > 0 ? item.time : 0,
    });
    return true;
  }
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return false;

  pendingSeek = { url: item.url, time: item.time };
  currentId = item.id;
  lastEnded = null;
  awaitingUrl = { url: item.url, until: Date.now() + 20_000 };
  startAuto();
  wc.loadURL(item.url)
    .then(() => {
      setTimeout(() => {
        if (!pendingSeek || pendingSeek.url !== item.url) return;
        pendingSeek = null;
        if (item.time > 0) player.seekTo(item.time);
      }, 1200);
    })
    .catch(() => {
      pendingSeek = null;
    });
  return true;
}

/** Первая запись очереди — кнопка «посмотреть позже» в панели. */
function openNext() {
  const id = queue[0];
  if (!id) {
    toast('Очередь пуста');
    return false;
  }
  return openItem(id);
}

function stamp(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function formatDate(value) {
  const date = new Date(Number(value) || Date.now());
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function buildMarkdown(list) {
  const lines = ['# TikTok Octo — библиотека', ''];
  if (!list.length) lines.push('Пока пусто.');
  for (const item of list) {
    const title = item.title || item.url;
    lines.push(`- [${title}](${item.url})`);
    lines.push(
      `  ${item.author ? `@${item.author} · ` : ''}${stamp(item.time)} · ${formatDate(item.savedAt)}`,
    );
    if (Array.isArray(item.tags) && item.tags.length) {
      lines.push(`  Теги: ${item.tags.map((tag) => `#${tag}`).join(' ')}`);
    }
    if (item.note) lines.push(`  > ${item.note.replace(/\n/g, '\n  > ')}`);
  }
  lines.push('');
  return lines.join('\n');
}

function buildJson(list) {
  return `${JSON.stringify(
    {
      app: 'TikTok Octo',
      exportedAt: new Date().toISOString(),
      items: list.map((item) => ({ ...item })),
      queue: queue.slice(),
    },
    null,
    2,
  )}\n`;
}

/** Экспорт в файл: тесты пишут в OCTO_EXPORT_DIR, люди — через диалог. */
async function exportLibrary(format) {
  const id = format === 'md' || format === 'json' ? format : 'json';
  const content = id === 'md' ? buildMarkdown(items) : buildJson(items);
  const name = `tiktok-octo-library.${id}`;

  try {
    if (process.env.OCTO_EXPORT_DIR) {
      fs.mkdirSync(process.env.OCTO_EXPORT_DIR, { recursive: true });
      const file = path.join(process.env.OCTO_EXPORT_DIR, name);
      fs.writeFileSync(file, content, 'utf8');
      toast(`Библиотека экспортирована: ${name}`);
      return file;
    }

    const result = await dialog.showSaveDialog(ctx.win, {
      title: 'Экспорт библиотеки',
      defaultPath: path.join(app.getPath('downloads'), name),
      filters: [{ name: id === 'json' ? 'JSON' : 'Markdown', extensions: [id] }],
    });
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, content, 'utf8');
    toast('Библиотека экспортирована');
    return result.filePath;
  } catch (err) {
    toast(`Не удалось экспортировать: ${err.message}`);
    return null;
  }
}

sync();

module.exports = {
  sync,
  snapshot,
  buildMarkdown,
  buildJson,
  addCurrent,
  addItem,
  remove,
  setNote,
  setTags,
  normalizeTags,
  attachLocalFile,
  linkLocalFile,
  getItem,
  toggleQueue,
  clearQueue,
  openItem,
  openNext,
  toggleAuto,
  exportLibrary,
  videoIdFromUrl,
  normalizePageKey,
  buildSeekMarkers,
  syncSeekMarkers,
  resetSeekMarkerCache,
};
