'use strict';

const crypto = require('node:crypto');
const { app } = require('electron');
const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState, writeStateDeferred } = require('./store');
const { isTikTokUrl, authorFromUrl } = require('./shared');

/**
 * Локальная история просмотров (Watch History).
 *
 * Записывает только адреса просмотренных роликов TikTok, их автора и
 * заголовок страницы. Хранится локально в octo-state.json.
 */

const MAX_ITEMS = 300;
const FLUSH_DEBOUNCE_MS = process.env.OCTO_E2E ? 150 : 2500;

let items = [];
let dirty = false;
let flushTimer = null;

function cleanTitle(raw) {
  return String(raw || '')
    .replace(/\s*[|—–]\s*TikTok\s*$/i, '')
    .replace(/^TikTok\s*[-–—]\s*/i, '')
    .trim()
    .slice(0, 160);
}

function isVideoUrl(rawUrl) {
  return isTikTokUrl(rawUrl) && /\/(?:video|photo)\/\d+/.test(rawUrl);
}

function readSettings() {
  const saved = readState().watchHistory;
  const list = Array.isArray(saved) ? saved : [];
  return list
    .filter((entry) => entry && typeof entry.url === 'string' && isVideoUrl(entry.url))
    .slice(0, MAX_ITEMS)
    .map((entry) => ({
      id: typeof entry.id === 'string' ? entry.id : crypto.randomUUID(),
      url: entry.url,
      author: typeof entry.author === 'string' ? entry.author : authorFromUrl(entry.url),
      title: typeof entry.title === 'string' ? entry.title.slice(0, 160) : '',
      watchedAt: Number(entry.watchedAt) || Date.now(),
    }));
}

function flush() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!dirty) return;
  dirty = false;
  writeState({ watchHistory: items });
}

function scheduleFlush() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  dirty = false;
  writeStateDeferred({ watchHistory: items }, FLUSH_DEBOUNCE_MS);
}

function sync() {
  items = readSettings();
  dirty = false;
  ctx.history = items.map((entry) => ({ ...entry }));
}

function save({ immediate = false, push = true } = {}) {
  dirty = true;
  if (immediate) flush();
  else scheduleFlush();
  ctx.history = items.map((entry) => ({ ...entry }));
  if (push) pushState();
}

function noteVideo(rawUrl, rawTitle, { push = true } = {}) {
  const url = typeof rawUrl === 'string' ? rawUrl : ctx.view?.webContents?.getURL() || '';
  if (!isVideoUrl(url)) return;

  const title = cleanTitle(rawTitle || ctx.view?.webContents?.getTitle() || '');
  const author = authorFromUrl(url);
  const existingIndex = items.findIndex((entry) => entry.url === url);

  if (existingIndex === 0) {
    items[0].watchedAt = Date.now();
    if (title && !items[0].title) items[0].title = title;
    save({ push });
    return;
  }

  let entry;
  if (existingIndex > 0) {
    [entry] = items.splice(existingIndex, 1);
    entry.watchedAt = Date.now();
    if (title) entry.title = title;
  } else {
    entry = {
      id: crypto.randomUUID(),
      url,
      author,
      title,
      watchedAt: Date.now(),
    };
  }

  items.unshift(entry);
  if (items.length > MAX_ITEMS) items.length = MAX_ITEMS;
  save({ push });
}

function updateTitle(rawUrl, rawTitle) {
  if (!isVideoUrl(rawUrl)) return;
  const title = cleanTitle(rawTitle);
  if (!title) return;
  const target = items.find((entry) => entry.url === rawUrl);
  if (!target || target.title === title) return;
  target.title = title;
  save();
}

function open(id, { inTab = false } = {}) {
  const target = items.find((entry) => entry.id === id);
  if (!target) return false;
  if (inTab) {
    require('./tabs').open(target.url, { title: target.title || target.author || '' });
    return true;
  }
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return false;
  wc.loadURL(target.url).catch(() => {});
  return true;
}

function remove(id) {
  const next = items.filter((entry) => entry.id !== id);
  if (next.length === items.length) return false;
  items = next;
  save({ immediate: true });
  return true;
}

function clear() {
  if (items.length === 0) return;
  items = [];
  save({ immediate: true });
  toast('История просмотров очищена');
}

if (app && typeof app.on === 'function') {
  app.on('before-quit', flush);
  app.on('will-quit', flush);
}

sync();

module.exports = { sync, noteVideo, updateTitle, open, remove, clear, flush };
