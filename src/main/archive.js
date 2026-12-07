'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { app, dialog } = require('electron');
const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const { createZip, readZip } = require('./plugins/zip');
const { showOpenDialog, showMessageBox } = require('./dialogs');
const library = require('./library');
const creatorNotes = require('./creator-notes');
const history = require('./history');
const stats = require('./stats');
const replies = require('./replies');
const stickers = require('./stickers');
const settingsTransfer = require('./settings-transfer');
const { stripRegionCredentials } = require('./proxy-url');
const { isTikTokUrl, authorFromUrl } = require('./shared');
const i18n = require('./i18n');
const logger = require('./logger');

/**
 * «Мой архив»: экспорт и импорт (в режиме слияния) закладок, заметок,
 * истории, статистики, настроек и стикеров одним ZIP.
 */

const SETTINGS_KEYS = [
  'player',
  'cosmetics',
  'filters',
  'feedTabs',
  'region',
  'language',
  'siteLanguage',
  'keymap',
  'attention',
  'replies',
  'notifications',
  'subtitles',
  'focus',
  'feedKeys',
  'zoomFactor',
  'alwaysOnTop',
  'closeToTray',
  'startInTray',
  'lastUrl',
  'chatWidth',
  'chatDock',
  'chatCustomUi',
];

const STICKER_MAX_BYTES = 8 * 1024 * 1024;
const STICKERS_TOTAL_BYTES = 18 * 1024 * 1024;
const ARCHIVE_MAX_BYTES = 64 * 1024 * 1024;

const README = `TikTok Octo — мой архив

library.json / library.md  — закладки с таймкодом, тегами, заметками и очередь
creator-notes.json         — заметки и теги к авторам
history.json               — локальная история просмотров
stats.json                 — статистика просмотра по дням
settings.json              — настройки приложения (только локальные)
stickers/                  — свои картинки для чата

Архив создан приложением TikTok Octo. Неофициальный клиент, не связан с TikTok Ltd.
`;

function dateStamp() {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}`;
}

function settingsSlice(state) {
  const result = {};
  for (const key of SETTINGS_KEYS) {
    if (state[key] === undefined) continue;
    // «Мой архив» тоже не должен содержать пароль прокси.
    result[key] = key === 'region' ? stripRegionCredentials(state[key]) : state[key];
  }
  return result;
}

function stickerEntries(dir) {
  if (!dir) return [];
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }

  const entries = [];
  let total = 0;
  for (const name of names) {
    if (!/\.(png|jpe?g|webp|gif|json)$/i.test(name)) continue;
    try {
      const file = path.join(dir, name);
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > STICKER_MAX_BYTES) continue;
      if (total + stat.size > STICKERS_TOTAL_BYTES) break;
      total += stat.size;
      entries.push({ name: `stickers/${name}`, data: fs.readFileSync(file) });
    } catch {
      /* файл пропал между чтением каталога и чтением файла */
    }
  }
  return entries;
}

function buildEntries() {
  const state = readState();
  const snapshot = library.snapshot();
  const exportItems = snapshot.items.map((item) => {
    const clean = { ...item };
    delete clean.hasLocalFile;
    delete clean.localPath;
    return clean;
  });

  return [
    { name: 'README.txt', data: README },
    {
      name: 'library.json',
      data: `${JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          items: exportItems,
          queue: snapshot.queue,
          auto: snapshot.auto,
        },
        null,
        2,
      )}\n`,
    },
    { name: 'library.md', data: library.buildMarkdown(exportItems) },
    {
      name: 'creator-notes.json',
      data: `${JSON.stringify(state.creatorNotes || {}, null, 2)}\n`,
    },
    {
      name: 'history.json',
      data: `${JSON.stringify(Array.isArray(state.watchHistory) ? state.watchHistory : [], null, 2)}\n`,
    },
    {
      name: 'stats.json',
      data: `${JSON.stringify(state.stats || { days: {} }, null, 2)}\n`,
    },
    {
      name: 'settings.json',
      data: `${JSON.stringify(settingsSlice(state), null, 2)}\n`,
    },
    ...stickerEntries(ctx.stickers?.dir),
  ];
}

async function exportArchive() {
  let zip;
  try {
    zip = createZip(buildEntries());
  } catch (err) {
    toast(`Не удалось собрать архив: ${err.message}`);
    return null;
  }

  const name = `tiktok-octo-archive-${dateStamp()}.zip`;

  try {
    if (process.env.OCTO_ARCHIVE_DIR) {
      fs.mkdirSync(process.env.OCTO_ARCHIVE_DIR, { recursive: true });
      const file = path.join(process.env.OCTO_ARCHIVE_DIR, name);
      fs.writeFileSync(file, zip);
      toast(`Архив готов: ${name}`);
      return file;
    }

    const result = await dialog.showSaveDialog(ctx.win, {
      title: 'Экспорт архива',
      defaultPath: path.join(app.getPath('downloads'), name),
      filters: [{ name: 'ZIP', extensions: ['zip'] }],
    });
    if (result.canceled || !result.filePath) return null;
    fs.writeFileSync(result.filePath, zip);
    toast('Архив сохранён');
    return result.filePath;
  } catch (err) {
    toast(`Не удалось сохранить архив: ${err.message}`);
    return null;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function unionTags(left, right) {
  return library.normalizeTags([
    ...(Array.isArray(left) ? left : []),
    ...(Array.isArray(right) ? right : []),
  ]);
}

function mergeLibrarySection(currentState, importedLib) {
  const curLib = isPlainObject(currentState.library) ? currentState.library : {};
  const mergedItems = Array.isArray(curLib.items) ? curLib.items.map((item) => ({ ...item })) : [];
  const existingQueue = Array.isArray(curLib.queue) ? curLib.queue.slice() : [];
  let bookmarksAdded = 0;

  const findMatch = (cand) => {
    const candKey = library.normalizePageKey(cand.url);
    const candTime = Math.max(0, Math.round(Number(cand.time) || 0));
    return mergedItems.find((item) => {
      if (cand.id && item.id === cand.id) return true;
      return (
        library.normalizePageKey(item.url) === candKey &&
        Math.abs((Number(item.time) || 0) - candTime) < 2
      );
    });
  };

  for (const raw of Array.isArray(importedLib?.items) ? importedLib.items : []) {
    if (!raw || typeof raw.url !== 'string' || !isTikTokUrl(raw.url)) continue;
    const match = findMatch(raw);
    if (match) {
      match.tags = unionTags(match.tags, raw.tags);
      if (!match.note && typeof raw.note === 'string' && raw.note.trim()) {
        match.note = raw.note.trim().slice(0, 500);
      }
      continue;
    }
    if (mergedItems.length >= 500) continue;
    mergedItems.push({
      id: typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID(),
      url: raw.url,
      author: typeof raw.author === 'string' && raw.author ? raw.author : authorFromUrl(raw.url),
      title: typeof raw.title === 'string' ? raw.title.slice(0, 160) : '',
      time: Math.max(0, Math.round(Number(raw.time) || 0)),
      note: typeof raw.note === 'string' ? raw.note.slice(0, 500) : '',
      tags: library.normalizeTags(raw.tags),
      localPath: '',
      savedAt: Number(raw.savedAt) || Date.now(),
    });
    bookmarksAdded += 1;
  }

  const validIds = new Set(mergedItems.map((item) => item.id));
  const mergedQueue = existingQueue.filter((id) => validIds.has(id));
  for (const id of Array.isArray(importedLib?.queue) ? importedLib.queue : []) {
    if (typeof id === 'string' && validIds.has(id) && !mergedQueue.includes(id)) {
      mergedQueue.push(id);
    }
  }

  return {
    library: {
      items: mergedItems,
      queue: mergedQueue,
      auto: typeof curLib.auto === 'boolean' ? curLib.auto : importedLib?.auto === true,
    },
    bookmarksAdded,
  };
}

function mergeCreatorNotesSection(currentState, importedNotes) {
  const curNotes = isPlainObject(currentState.creatorNotes) ? { ...currentState.creatorNotes } : {};
  let notesAdded = 0;

  for (const [rawAuthor, val] of Object.entries(
    isPlainObject(importedNotes) ? importedNotes : {},
  )) {
    const author = creatorNotes.normalizeAuthor(rawAuthor);
    if (!author || !isPlainObject(val)) continue;
    const incomingNote = typeof val.note === 'string' ? val.note.trim().slice(0, 500) : '';
    const incomingTags = unionTags(val.tags, []);
    if (!incomingNote && incomingTags.length === 0) continue;

    if (curNotes[author]) {
      curNotes[author] = {
        ...curNotes[author],
        tags: unionTags(curNotes[author].tags, incomingTags),
        note: curNotes[author].note || incomingNote,
        updatedAt: Math.max(Number(curNotes[author].updatedAt) || 0, Number(val.updatedAt) || 0),
      };
    } else if (Object.keys(curNotes).length < 500) {
      curNotes[author] = {
        author,
        note: incomingNote,
        tags: incomingTags,
        updatedAt: Number(val.updatedAt) || Date.now(),
      };
      notesAdded += 1;
    }
  }

  return { creatorNotes: curNotes, notesAdded };
}

function mergeHistorySection(currentState, importedHistory) {
  const merged = Array.isArray(currentState.watchHistory)
    ? currentState.watchHistory.map((item) => ({ ...item }))
    : [];
  const seen = new Set(merged.map((item) => library.normalizePageKey(item.url)).filter(Boolean));
  let historyAdded = 0;

  for (const entry of Array.isArray(importedHistory) ? importedHistory : []) {
    if (!entry || typeof entry.url !== 'string' || !isTikTokUrl(entry.url)) continue;
    const key = library.normalizePageKey(entry.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push({
      id: typeof entry.id === 'string' && entry.id ? entry.id : crypto.randomUUID(),
      url: entry.url,
      author: typeof entry.author === 'string' ? entry.author : authorFromUrl(entry.url),
      title: typeof entry.title === 'string' ? entry.title.slice(0, 160) : '',
      watchedAt: Number(entry.watchedAt) || Date.now(),
    });
    historyAdded += 1;
  }

  merged.sort((left, right) => (Number(right.watchedAt) || 0) - (Number(left.watchedAt) || 0));
  return { watchHistory: merged.slice(0, 300), historyAdded };
}

function mergeStatsSection(currentState, importedStats) {
  const curDays = isPlainObject(currentState.stats?.days) ? { ...currentState.stats.days } : {};
  const srcDays = isPlainObject(importedStats?.days) ? importedStats.days : {};

  for (const [day, val] of Object.entries(srcDays)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !isPlainObject(val)) continue;
    const prev = isPlainObject(curDays[day]) ? curDays[day] : { ms: 0, videos: 0, authors: {} };
    const authors = isPlainObject(prev.authors) ? { ...prev.authors } : {};
    if (isPlainObject(val.authors)) {
      for (const [name, count] of Object.entries(val.authors)) {
        if (!name || !Number.isFinite(Number(count))) continue;
        authors[name] = Math.max(Number(authors[name]) || 0, Math.round(Number(count)));
      }
    }
    curDays[day] = {
      ms: Math.max(Number(prev.ms) || 0, Number(val.ms) || 0),
      videos: Math.max(Number(prev.videos) || 0, Number(val.videos) || 0),
      authors,
    };
  }

  return { days: curDays };
}

/** Сливает данные из архива поверх текущего состояния без затирания существующих записей. */
function mergeArchiveData(currentState = {}, archiveData = {}) {
  const patch = {};
  let bookmarksAdded = 0;
  let notesAdded = 0;
  let historyAdded = 0;

  if (archiveData.library) {
    const res = mergeLibrarySection(currentState, archiveData.library);
    patch.library = res.library;
    bookmarksAdded = res.bookmarksAdded;
  }
  if (archiveData.creatorNotes) {
    const res = mergeCreatorNotesSection(currentState, archiveData.creatorNotes);
    patch.creatorNotes = res.creatorNotes;
    notesAdded = res.notesAdded;
  }
  if (archiveData.history) {
    const res = mergeHistorySection(currentState, archiveData.history);
    patch.watchHistory = res.watchHistory;
    historyAdded = res.historyAdded;
  }
  if (archiveData.stats) {
    patch.stats = mergeStatsSection(currentState, archiveData.stats);
  }
  if (isPlainObject(archiveData.settings)) {
    const cleaned = settingsTransfer.cleanSettings(archiveData.settings);
    for (const [key, val] of Object.entries(cleaned)) {
      if (key === 'replies' && Array.isArray(val)) {
        const curReplies = Array.isArray(currentState.replies) ? currentState.replies.slice() : [];
        for (const tpl of val) {
          if (typeof tpl === 'string' && tpl.trim() && !curReplies.includes(tpl.trim())) {
            curReplies.push(tpl.trim());
          }
        }
        patch.replies = curReplies.slice(0, 20);
        continue;
      }
      const existing = currentState[key];
      if (isPlainObject(val) && isPlainObject(existing)) {
        patch[key] = { ...val, ...existing };
      } else if (existing === undefined) {
        patch[key] = val;
      }
    }
  }

  return {
    patch,
    stats: { bookmarksAdded, notesAdded, historyAdded },
  };
}

function parseJsonEntry(filesMap, name) {
  const buf = filesMap.get(name);
  if (!Buffer.isBuffer(buf)) return null;
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    return null;
  }
}

async function importArchive(payload = {}) {
  let file = '';
  if (process.env.OCTO_E2E && typeof payload.path === 'string') file = payload.path;

  if (!file) {
    const result = await showOpenDialog(ctx.win, {
      title: 'Импорт архива',
      filters: [{ name: 'ZIP', extensions: ['zip'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
    file = result.filePaths[0];
  }

  let filesMap;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > ARCHIVE_MAX_BYTES) {
      throw new Error('Архив слишком большой');
    }
    const buf = fs.readFileSync(file);
    filesMap = readZip(buf, {
      entries: 600,
      entryBytes: 16 * 1024 * 1024,
      totalBytes: ARCHIVE_MAX_BYTES,
    });
  } catch (err) {
    const msg = i18n.t('Не удалось прочитать архив: {0}', err.message);
    toast(msg);
    return { ok: false, error: err.message };
  }

  const archiveData = {
    library: parseJsonEntry(filesMap, 'library.json'),
    creatorNotes: parseJsonEntry(filesMap, 'creator-notes.json'),
    history: parseJsonEntry(filesMap, 'history.json'),
    stats: parseJsonEntry(filesMap, 'stats.json'),
    settings: parseJsonEntry(filesMap, 'settings.json'),
  };
  const stickerFiles = [];
  for (const [name, data] of filesMap.entries()) {
    if (name.startsWith('stickers/') && Buffer.isBuffer(data)) {
      stickerFiles.push({ name, data });
    }
  }

  const hasRecognized =
    Boolean(archiveData.library) ||
    Boolean(archiveData.creatorNotes) ||
    Boolean(archiveData.history) ||
    Boolean(archiveData.stats) ||
    Boolean(archiveData.settings) ||
    stickerFiles.length > 0;
  if (!hasRecognized) {
    toast('Это не архив TikTok Octo');
    return { ok: false, error: 'Это не архив TikTok Octo' };
  }

  if (process.env.OCTO_E2E !== '1') {
    const answer = await showMessageBox(ctx.win, {
      type: 'question',
      title: i18n.t('Импорт архива'),
      message: i18n.t('Объединить данные из архива с текущими?'),
      detail: i18n.t(
        'Недостающие закладки, заметки, стикеры и настройки будут добавлены поверх текущих. Cookies, переписка и пароли не импортируются.',
      ),
      buttons: [i18n.t('Объединить'), i18n.t('Отмена')],
      defaultId: 0,
      cancelId: 1,
    });
    if (answer.response !== 0) return { ok: false, canceled: true };
  }

  settingsTransfer.createBackup('before-import', { silent: true });
  const merged = mergeArchiveData(readState(), archiveData);
  if (Object.keys(merged.patch).length > 0) writeState(merged.patch);

  const stickerResult = await stickers.importFromArchiveEntries(stickerFiles);
  library.sync();
  creatorNotes.sync();
  history.sync();
  replies.sync();
  stats.sync();
  settingsTransfer.refreshLive();
  pushState();

  const summary = {
    bookmarksAdded: merged.stats.bookmarksAdded,
    notesAdded: merged.stats.notesAdded,
    historyAdded: merged.stats.historyAdded,
    stickersAdded: stickerResult.added,
  };
  logger.info('archive', 'import merged', summary);
  toast(
    i18n.t(
      'Архив объединён: закладок +{0}, заметок +{1}, стикеров +{2}',
      summary.bookmarksAdded,
      summary.notesAdded,
      summary.stickersAdded,
    ),
  );
  return { ok: true, ...summary };
}

module.exports = { exportArchive, importArchive, mergeArchiveData };
