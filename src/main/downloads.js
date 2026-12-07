'use strict';

const { app, shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const { authorFromUrl } = require('./shared');
const { buildPath } = require('./download-name');
const logger = require('./logger');

/**
 * Менеджер загрузок.
 *
 * Сайт умеет только «сохранить файл» через системный диалог. Мы добавляем
 * очередь: лимит одновременных, паузу/продолжить, прогресс, отмену и
 * «показать в папке». Имя файла можно собирать по шаблону
 * `{author}-{date}-{title}` с транслитерацией и папкой автора.
 */

const DEFAULTS = {
  auto: false,
  template: '{author}-{date}-{title}',
  folderPerAuthor: false,
  limit: 2,
};

let sequence = 0;
let settings = { ...DEFAULTS };
/** @type {Map<string, Electron.DownloadItem>} */
const items = new Map();
/** Загрузки, приостановленные лимитом (не пользователем). */
const queued = [];
/** Целевые пути текущей сессии: файла может ещё не быть, а имя уже занято. */
const usedPaths = new Set();
/** Внешние управляемые загрузки (например, из плагинов через stream fetch). */
const managedControllers = new Map();
/** Подписчики на изменения списка загрузок. */
const listeners = new Set();

function serializeEntry(entry) {
  return {
    id: entry.id,
    name: entry.name,
    filename: entry.name,
    percent: Number(entry.percent) || 0,
    state: entry.state,
    path: entry.path || '',
    totalBytes: Number(entry.totalBytes) || 0,
    receivedBytes: Number(entry.receivedBytes) || 0,
    url: entry.url || '',
    mimeType: entry.mimeType || '',
    status: Number(entry.status) || 0,
    error: entry.error || '',
    pluginId: entry.pluginId || '',
  };
}

function emitChange(entry) {
  if (!entry || listeners.size === 0) return;
  const payload = serializeEntry(entry);
  for (const listener of [...listeners]) {
    try {
      listener(payload);
    } catch {
      /* ошибка подписчика не ломает менеджер загрузок */
    }
  }
}

function onChange(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function list() {
  return ctx.downloads.map(serializeEntry);
}

function get(id) {
  const entry = entryOf(id);
  return entry ? serializeEntry(entry) : null;
}

/**
 * Свободный путь: `clip.mp4` → `clip (1).mp4`. Без этого два ролика с
 * одинаковым шаблонным именем (например, `{author}-{date}`) молча затирали
 * друг друга: setSavePath открывает файл поверх существующего.
 */
function uniquePath(target) {
  const ext = path.extname(target);
  const base = ext ? target.slice(0, -ext.length) : target;
  let candidate = target;
  for (
    let index = 1;
    index < 1000 && (usedPaths.has(candidate) || fs.existsSync(candidate));
    index += 1
  ) {
    candidate = `${base} (${index})${ext}`;
  }
  usedPaths.add(candidate);
  return candidate;
}

function cleanTitle(raw) {
  return String(raw || '')
    .replace(/\s*[|—–]\s*TikTok\s*$/i, '')
    .replace(/^TikTok\s*[-–—]\s*/i, '')
    .trim();
}

function readSettings() {
  const saved = readState().downloadNaming;
  const value = saved && typeof saved === 'object' ? saved : {};
  return {
    auto: value.auto === true,
    template:
      typeof value.template === 'string' && value.template.trim()
        ? value.template.slice(0, 160)
        : DEFAULTS.template,
    folderPerAuthor: value.folderPerAuthor === true,
    limit: Math.min(5, Math.max(1, Math.round(Number(value.limit) || DEFAULTS.limit))),
  };
}

function sync() {
  settings = readSettings();
  ctx.downloadNaming = { ...settings };
}

function save(patch) {
  writeState({ downloadNaming: { ...readSettings(), ...patch } });
  sync();
  pushState();
}

function setAuto(value) {
  save({ auto: value === true });
}

function setTemplate(value) {
  save({ template: String(value || '').slice(0, 160) || DEFAULTS.template });
}

function toggleFolder() {
  save({ folderPerAuthor: !settings.folderPerAuthor });
}

function setLimit(value) {
  save({ limit: Math.min(5, Math.max(1, Math.round(Number(value) || DEFAULTS.limit))) });
  releaseQueue();
}

function activeSummary() {
  const active = ctx.downloads.find((entry) => entry.state === 'progressing');
  return active ? { name: active.name, percent: active.percent } : null;
}

function refresh() {
  ctx.download = activeSummary();
  pushState();
  updateTaskbarProgress();
  try {
    // Окно менеджера живёт отдельно и получает тот же список.
    require('./downloads-window').push();
  } catch {
    /* окно менеджера ещё не открывали */
  }
}

/** Прогресс на иконке: Windows taskbar и Linux Unity/лончер. */
function updateTaskbarProgress() {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  const active = ctx.downloads.filter((entry) => entry.state === 'progressing');
  let value = -1;
  if (active.length) {
    const total = active.reduce((sum, entry) => sum + (Number(entry.totalBytes) || 0), 0);
    const received = active.reduce((sum, entry) => sum + (Number(entry.receivedBytes) || 0), 0);
    value =
      total > 0
        ? Math.min(1, Math.max(0, received / total))
        : Math.min(1, Math.max(0, (Number(active[0].percent) || 0) / 100));
  }
  try {
    ctx.win.setProgressBar(value);
  } catch {
    /* платформа не поддерживает индикатор */
  }
}

function patch(id, changes) {
  const entry = ctx.downloads.find((candidate) => candidate.id === id);
  if (!entry) return;
  Object.assign(entry, changes);
  refresh();
  emitChange(entry);
}

function entryOf(id) {
  return ctx.downloads.find((candidate) => candidate.id === id);
}

/** Освободилось место — продолжаем первую загрузку из очереди. */
function releaseQueue() {
  while (queued.length) {
    const active = ctx.downloads.filter((entry) => entry.state === 'progressing').length;
    if (active >= settings.limit) return;

    const id = queued.shift();
    const item = items.get(id);
    const entry = entryOf(id);
    if (!item || !entry) continue;
    try {
      item.resume();
      patch(id, { state: 'progressing' });
    } catch {
      /* загрузка уже завершилась */
    }
  }
}

/** Путь по шаблону: без диалога, с папкой автора и расширением оригинала. */
function autoPath(item, entry, original, source) {
  // Загрузку мог открыть и чат сбоку: берём название/адрес того webContents,
  // который её начал, иначе имя получит заголовок ленты и пустого автора.
  const wc = source && !source.isDestroyed() ? source : ctx.view?.webContents;
  const url = wc && !wc.isDestroyed() ? wc.getURL() : '';
  const ext = path.extname(original).slice(1);
  const { directory, file } = buildPath({
    template: settings.template,
    folderPerAuthor: settings.folderPerAuthor,
    baseDir: app.getPath('downloads'),
    info: {
      author: authorFromUrl(url),
      title: cleanTitle(wc && !wc.isDestroyed() ? wc.getTitle() : ''),
      ext,
      fallback: path.basename(original, path.extname(original)),
    },
  });

  try {
    fs.mkdirSync(directory, { recursive: true });
    const target = uniquePath(path.join(directory, file));
    entry.targetPath = target;
    item.setSavePath(target);
    entry.name = path.basename(target);
    return true;
  } catch {
    return false;
  }
}

function handle(item, source) {
  const id = `dl-${(sequence += 1)}`;
  const original = item.getFilename();
  items.set(id, item);

  const wc = source && !source.isDestroyed() ? source : ctx.view?.webContents;
  const sourceUrl = process.env.OCTO_LIBRARY_URL || (wc && !wc.isDestroyed() ? wc.getURL() : '');
  const entry = {
    id,
    name: original,
    percent: 0,
    state: 'progressing',
    path: '',
    sourceUrl,
    totalBytes: item.getTotalBytes(),
    receivedBytes: 0,
  };
  ctx.downloads.push(entry);
  logger.info('downloads', 'started', {
    id,
    ext: path.extname(original),
    totalBytes: entry.totalBytes,
    auto: settings.auto,
  });

  const activeCount = ctx.downloads.filter((candidate) => candidate.state === 'progressing').length;
  const overLimit = activeCount > settings.limit;

  const autoSaved = settings.auto && autoPath(item, entry, original, source);
  if (!autoSaved) {
    item.setSaveDialogOptions({
      title: 'Сохранить файл',
      defaultPath: path.join(app.getPath('downloads'), entry.name),
    });
  }

  refresh();
  emitChange(entry);

  if (overLimit) {
    try {
      item.pause();
      entry.state = 'queued';
      queued.push(id);
      refresh();
    } catch {
      /* без паузы загрузка просто идёт дальше */
    }
  }

  let lastPercent = -1;
  let lastReceived = 0;
  item.on('updated', (_event, state) => {
    if (state !== 'progressing') return;
    const total = item.getTotalBytes();
    const received = item.getReceivedBytes();
    const percent = total > 0 ? Math.round((received / total) * 100) : 0;
    if (total > 0 ? percent === lastPercent : received - lastReceived < 65536) return;
    lastPercent = percent;
    lastReceived = received;
    const patchEntry = { percent, totalBytes: total, receivedBytes: received };
    if (entry.state === 'progressing') patchEntry.state = 'progressing';
    patch(id, patchEntry);
  });

  item.once('done', (_event, state) => {
    const finalState =
      state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'failed';
    logger.info('downloads', 'done', {
      id,
      state: finalState,
      receivedBytes: item.getReceivedBytes(),
      totalBytes: item.getTotalBytes(),
    });
    const savedPath = item.getSavePath() || '';
    patch(id, {
      state: finalState,
      path: savedPath,
      ...(finalState === 'completed' ? { percent: 100 } : {}),
    });
    if (finalState === 'completed' && savedPath) {
      try {
        require('./library').attachLocalFile(entry.sourceUrl || entry.url, savedPath);
      } catch {
        /* library ещё не загружен */
      }
    }
    items.delete(id);
    if (finalState !== 'completed' && entry.targetPath && !fs.existsSync(entry.targetPath)) {
      usedPaths.delete(entry.targetPath);
    }

    const index = queued.indexOf(id);
    if (index !== -1) queued.splice(index, 1);
    releaseQueue();

    if (finalState === 'completed') toast('Загрузка завершена');
    else if (finalState === 'cancelled') toast('Загрузка отменена');
    else toast('Загрузка прервана');
  });
}

function registerManaged(initial = {}, controller = null) {
  const id = `dl-${(sequence += 1)}`;
  const entry = {
    id,
    name: String(initial.name || 'download'),
    percent: Number(initial.percent) || 0,
    state: initial.state || 'progressing',
    path: initial.path || '',
    sourceUrl: initial.sourceUrl || '',
    totalBytes: Number(initial.totalBytes) || 0,
    receivedBytes: Number(initial.receivedBytes) || 0,
    url: initial.url || '',
    mimeType: initial.mimeType || '',
    status: Number(initial.status) || 0,
    error: initial.error || '',
    pluginId: initial.pluginId || '',
  };
  if (entry.path) usedPaths.add(entry.path);
  ctx.downloads.push(entry);
  if (
    controller &&
    (entry.state === 'progressing' || entry.state === 'paused' || entry.state === 'queued')
  ) {
    managedControllers.set(id, controller);
  }
  refresh();
  emitChange(entry);

  return {
    id,
    update(changes = {}) {
      patch(id, changes);
    },
    finish(finalState, changes = {}, { silent = false } = {}) {
      managedControllers.delete(id);
      const prevPath = entry.path;
      const next = {
        ...changes,
        state: finalState,
        ...(finalState === 'completed' ? { percent: 100 } : {}),
      };
      patch(id, next);
      if (finalState === 'completed' && entry.path) {
        try {
          require('./library').attachLocalFile(entry.sourceUrl || entry.url, entry.path);
        } catch {
          /* library ещё не загружен */
        }
      }
      const releasePath = entry.path || prevPath;
      if (finalState !== 'completed' && releasePath && !fs.existsSync(releasePath)) {
        usedPaths.delete(releasePath);
      }
      if (!silent) {
        if (finalState === 'completed') toast('Загрузка завершена');
        else if (finalState === 'cancelled') toast('Загрузка отменена');
        else toast('Загрузка прервана');
      }
    },
  };
}

function cancel(id) {
  const item = items.get(id);
  if (!item) {
    const ctrl = managedControllers.get(id);
    if (ctrl && typeof ctrl.cancel === 'function') {
      try {
        ctrl.cancel();
      } catch {
        /* уже завершилась */
      }
    }
    return;
  }
  const index = queued.indexOf(id);
  if (index !== -1) queued.splice(index, 1);
  try {
    item.cancel();
  } catch {
    /* уже завершилась */
  }
}

function pause(id) {
  const item = items.get(id);
  const entry = entryOf(id);
  if (!item) {
    const ctrl = managedControllers.get(id);
    if (ctrl && typeof ctrl.pause === 'function' && entry && entry.state === 'progressing') {
      try {
        ctrl.pause();
        patch(id, { state: 'paused' });
      } catch {
        /* уже завершилась */
      }
    }
    return;
  }
  if (!entry || entry.state !== 'progressing') return;
  try {
    item.pause();
    patch(id, { state: 'paused' });
    releaseQueue();
  } catch {
    /* загрузка уже завершилась */
  }
}

function resume(id) {
  const item = items.get(id);
  const entry = entryOf(id);
  if (!item) {
    const ctrl = managedControllers.get(id);
    if (ctrl && typeof ctrl.resume === 'function' && entry && entry.state === 'paused') {
      try {
        ctrl.resume();
        patch(id, { state: 'progressing' });
      } catch {
        /* уже завершилась */
      }
    }
    return;
  }
  if (!entry || (entry.state !== 'paused' && entry.state !== 'queued')) return;
  const active = ctx.downloads.filter((candidate) => candidate.state === 'progressing').length;
  if (active >= settings.limit) {
    if (!queued.includes(id)) queued.push(id);
    if (entry.state !== 'queued') patch(id, { state: 'queued' });
    return;
  }
  const index = queued.indexOf(id);
  if (index !== -1) queued.splice(index, 1);
  try {
    item.resume();
    patch(id, { state: 'progressing' });
  } catch {
    /* загрузка уже завершилась */
  }
}

function showInFolder(id) {
  const filePath = entryOf(id)?.path || items.get(id)?.getSavePath?.();
  if (filePath) shell.showItemInFolder(filePath);
}

/** Извлечь аудиодорожку из завершённого видео через системный ffmpeg. */
function extractAudio(id) {
  const filePath = entryOf(id)?.path || items.get(id)?.getSavePath?.();
  if (!filePath || !fs.existsSync(filePath)) {
    toast('Файл загрузки не найден на диске');
    return;
  }

  const dir = path.dirname(filePath);
  const stem = path.basename(filePath, path.extname(filePath));
  const outMp3 = uniquePath(path.join(dir, `${stem}.mp3`));

  toast('Извлекаю аудио…');
  execFile(
    'ffmpeg',
    ['-y', '-i', filePath, '-vn', '-acodec', 'libmp3lame', '-q:a', '2', outMp3],
    { timeout: 60_000 },
    (err) => {
      if (!err) {
        toast(`Аудио сохранено: ${path.basename(outMp3)}`);
        shell.showItemInFolder(outMp3);
        return;
      }
      if (!fs.existsSync(outMp3)) usedPaths.delete(outMp3);
      if (err.code === 'ENOENT') {
        toast('ffmpeg не найден — установите ffmpeg для извлечения аудио');
        return;
      }
      // Если нет кодека libmp3lame, пробуем копировать поток в m4a.
      const outM4a = uniquePath(path.join(dir, `${stem}.m4a`));
      execFile(
        'ffmpeg',
        ['-y', '-i', filePath, '-vn', '-c:a', 'copy', outM4a],
        { timeout: 60_000 },
        (fallbackErr) => {
          if (fallbackErr) {
            if (!fs.existsSync(outM4a)) usedPaths.delete(outM4a);
            toast('Не удалось извлечь аудио из этого файла');
            return;
          }
          toast(`Аудио сохранено: ${path.basename(outM4a)}`);
          shell.showItemInFolder(outM4a);
        },
      );
    },
  );
}

/** Убирает из списка всё, что уже не качается. Активные не трогаем. */
function clearFinished() {
  const finished = ctx.downloads.filter(
    (entry) =>
      entry.state !== 'progressing' && entry.state !== 'paused' && entry.state !== 'queued',
  );
  for (const entry of finished) {
    items.delete(entry.id);
    managedControllers.delete(entry.id);
  }
  ctx.downloads = ctx.downloads.filter(
    (entry) =>
      entry.state === 'progressing' || entry.state === 'paused' || entry.state === 'queued',
  );
  refresh();
}

sync();

module.exports = {
  handle,
  registerManaged,
  cancel,
  pause,
  resume,
  showInFolder,
  extractAudio,
  clearFinished,
  setAuto,
  setTemplate,
  toggleFolder,
  setLimit,
  sync,
  list,
  get,
  onChange,
  uniquePath,
  cleanTitle,
  readSettings,
};
