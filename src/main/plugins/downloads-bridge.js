'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const { ctx } = require('../app-context');
const { showOpenDialog, showSaveDialog } = require('../dialogs');
const downloads = require('../downloads');
const downloadName = require('../download-name');
const { authorFromUrl } = require('../shared');
const { isAllowedNetworkHost } = require('./manifest');
const { LIMITS } = require('./constants');
const { hasBlockedExtension } = require('./files-bridge');
const { assertPublicHostIp, stripCrossOriginHeaders } = require('./net-guard');
const {
  TIKTOK_MEDIA_HOST_RE,
  isLoopbackHost,
  isTikTokMediaUrl,
  normalizeMime,
  isGenericMime,
  detectSniffedMime,
  matchesExpectedMime,
  moveRefererToMarker,
} = require('./media-guard');
const logger = require('../logger');

const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const MIME_TO_EXT = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/webm': 'weba',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'text/vtt': 'vtt',
  'application/x-subrip': 'srt',
  'application/json': 'json',
  'text/plain': 'txt',
};

const activeTasks = new Map();
const pluginActiveControllers = new Map();
const pluginDirTokens = new Map();
const pluginDownloadSlots = new Map();
const MAX_CONCURRENT_PER_PLUGIN = 6;
const MAX_DIR_TOKENS_PER_PLUGIN = 16;

function acquireDownloadSlot(pluginId) {
  let state = pluginDownloadSlots.get(pluginId);
  if (!state) {
    state = { active: 0, waiters: [] };
    pluginDownloadSlots.set(pluginId, state);
  }
  if (state.active < MAX_CONCURRENT_PER_PLUGIN) {
    state.active += 1;
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    state.waiters.push(resolve);
  });
}

function releaseDownloadSlot(pluginId) {
  const state = pluginDownloadSlots.get(pluginId);
  if (!state) return;
  const next = state.waiters.shift();
  if (next) {
    next(true);
    return;
  }
  state.active = Math.max(0, state.active - 1);
  if (state.active === 0 && state.waiters.length === 0) {
    pluginDownloadSlots.delete(pluginId);
  }
}

function registerPluginController(pluginId, cancelFn) {
  let set = pluginActiveControllers.get(pluginId);
  if (!set) {
    set = new Set();
    pluginActiveControllers.set(pluginId, set);
  }
  set.add(cancelFn);
  return () => {
    set.delete(cancelFn);
    if (set.size === 0) pluginActiveControllers.delete(pluginId);
  };
}

function cancelPluginDownloads(pluginId) {
  const slotState = pluginDownloadSlots.get(pluginId);
  if (slotState && slotState.waiters.length) {
    const waiters = slotState.waiters.splice(0, slotState.waiters.length);
    for (const resolve of waiters) resolve(false);
    if (slotState.active === 0) pluginDownloadSlots.delete(pluginId);
  }
  const set = pluginActiveControllers.get(pluginId);
  if (set) {
    for (const cancelFn of [...set]) {
      try {
        cancelFn();
      } catch {
        /* ignore */
      }
    }
  }
}

function clearPluginDirs(pluginId) {
  pluginDirTokens.delete(pluginId);
}

function sanitizeSubdir(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\\/g, '/');
  if (!trimmed) return '';
  if (/^[A-Za-z]:/.test(trimmed)) return '';
  const parts = trimmed.split('/').filter(Boolean);
  const clean = [];
  for (const seg of parts) {
    if (seg === '.' || seg === '..') continue;
    let sanitized = downloadName.sanitize(seg, 60).replace(/[. ]+$/, '');
    if (!sanitized || sanitized === '.' || sanitized === '..') continue;
    if (WINDOWS_RESERVED_RE.test(sanitized)) sanitized = `_${sanitized}`;
    clean.push(sanitized);
    if (clean.length >= 5) break;
  }
  return clean.join(path.sep);
}

function resolveBaseDir(entry, dirToken) {
  const token = typeof dirToken === 'string' ? dirToken.trim() : '';
  if (!token) return { ok: true, baseDir: app.getPath('downloads'), hasToken: false };
  const map = pluginDirTokens.get(entry.id);
  const dir = map ? map.get(token) : '';
  if (!dir) {
    return { ok: false, error: 'Выбранная папка недоступна или доступ устарел' };
  }
  return { ok: true, baseDir: dir, hasToken: true };
}

function resolveDirectory(entry, { dirToken, subdir } = {}) {
  const base = resolveBaseDir(entry, dirToken);
  if (!base.ok) return base;
  let realBase = base.baseDir;
  try {
    if (fs.existsSync(base.baseDir)) {
      const baseStat = fs.lstatSync(base.baseDir);
      if (baseStat.isSymbolicLink() || !baseStat.isDirectory()) {
        return { ok: false, error: 'Базовая папка недоступна' };
      }
      realBase = fs.realpathSync(base.baseDir);
    }
  } catch {
    return { ok: false, error: 'Базовая папка недоступна' };
  }
  const sub = sanitizeSubdir(subdir);
  const targetDir = sub ? path.join(realBase, sub) : realBase;
  const rel = path.relative(realBase, targetDir);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return { ok: false, error: 'Недопустимая подпапка' };
  }
  if (sub) {
    let cur = realBase;
    for (const seg of sub.split(path.sep).filter(Boolean)) {
      cur = path.join(cur, seg);
      try {
        const st = fs.lstatSync(cur);
        if (st.isSymbolicLink()) {
          return { ok: false, error: 'Символические ссылки в подпапке запрещены' };
        }
        if (!st.isDirectory()) {
          return { ok: false, error: 'Подпапка совпадает с существующим файлом' };
        }
        const realCur = fs.realpathSync(cur);
        const curRel = path.relative(realBase, realCur);
        if (curRel.startsWith('..') || path.isAbsolute(curRel)) {
          return { ok: false, error: 'Недопустимая подпапка' };
        }
      } catch (err) {
        if (err && err.code === 'ENOENT') break;
        return { ok: false, error: 'Недопустимая подпапка' };
      }
    }
  }
  return {
    ok: true,
    dir: targetDir,
    baseDir: realBase,
    hasSubdir: Boolean(sub),
    hasToken: base.hasToken,
  };
}

async function pickDirectory(entry, payload, { hasPermissionFn } = {}) {
  if (hasPermissionFn && !hasPermissionFn(entry, 'downloads')) {
    return {
      ok: false,
      error: 'Нет разрешения downloads',
      code: 'PERMISSION_DENIED',
      permission: 'downloads',
    };
  }
  const parent = ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined;
  const title =
    typeof payload?.title === 'string' && payload.title.trim()
      ? payload.title.trim().slice(0, 80)
      : 'Выберите папку для сохранения';
  try {
    const picked = await showOpenDialog(parent, {
      title,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths?.length) {
      return { ok: true, result: null };
    }
    const chosen = path.resolve(picked.filePaths[0]);
    let map = pluginDirTokens.get(entry.id);
    if (!map) {
      map = new Map();
      pluginDirTokens.set(entry.id, map);
    }
    if (map.size >= MAX_DIR_TOKENS_PER_PLUGIN) {
      const oldestKey = map.keys().next().value;
      if (oldestKey) map.delete(oldestKey);
    }
    const token = crypto.randomUUID();
    map.set(token, chosen);
    logger.info('plugin-dl', 'directory picked', {
      id: entry.id,
      name: path.basename(chosen) || chosen,
    });
    return {
      ok: true,
      result: {
        token,
        name: path.basename(chosen) || chosen,
      },
    };
  } catch (err) {
    return { ok: false, error: `Не удалось выбрать папку: ${err.message}` };
  }
}

function exists(entry, payload, { hasPermissionFn } = {}) {
  if (hasPermissionFn && !hasPermissionFn(entry, 'downloads')) {
    return {
      ok: false,
      error: 'Нет разрешения downloads',
      code: 'PERMISSION_DENIED',
      permission: 'downloads',
    };
  }
  const rawName = typeof payload?.filename === 'string' ? payload.filename.trim() : '';
  if (!rawName) return { ok: false, error: 'Укажите имя файла (filename)' };
  const dirRes = resolveDirectory(entry, { dirToken: payload?.dirToken, subdir: payload?.subdir });
  if (!dirRes.ok) return { ok: false, error: dirRes.error };
  const clean = sanitizeFilename(rawName, '');
  const target = path.join(dirRes.dir, clean);
  try {
    const stat = fs.statSync(target);
    if (stat.isFile()) return { ok: true, result: { exists: true, size: stat.size } };
  } catch {
    /* файла нет */
  }
  return { ok: true, result: { exists: false, size: 0 } };
}

function extFromMime(mime) {
  return MIME_TO_EXT[normalizeMime(mime)] || '';
}

function filenameFromHeaders(headers, urlObj, mimeType) {
  const disp = headers?.get ? headers.get('content-disposition') || '' : '';
  if (disp) {
    const utfMatch = /filename\*=UTF-8''([^;\s]+)/i.exec(disp);
    if (utfMatch) {
      try {
        return decodeURIComponent(utfMatch[1]);
      } catch {
        /* ignore malformed encoding */
      }
    }
    const basicMatch = /filename="?([^";\n]+)"?/i.exec(disp);
    if (basicMatch) return basicMatch[1].trim();
  }
  try {
    const base = path.posix.basename(decodeURIComponent(urlObj.pathname || ''));
    if (base && base !== '/' && base !== '.') {
      const ext = path.extname(base);
      if (ext) return base;
      const mimeExt = extFromMime(mimeType);
      return mimeExt ? `${base}.${mimeExt}` : base;
    }
  } catch {
    /* ignore */
  }
  const mimeExt = extFromMime(mimeType) || 'bin';
  return `tiktok-${downloadName.formatDate()}.${mimeExt}`;
}

function sanitizeFilename(raw, fallbackExt = '') {
  const base = path.posix.basename(String(raw || '').replace(/\\/g, '/'));
  let clean = downloadName.sanitize(base, 140).replace(/[. ]+$/, '');
  if (!clean || clean === '.' || clean === '..') clean = `download-${downloadName.formatDate()}`;
  if (WINDOWS_RESERVED_RE.test(clean)) clean = `_${clean}`;
  const ext = path.extname(clean);
  if (!ext && fallbackExt) {
    clean = `${clean}.${fallbackExt.replace(/^\./, '')}`;
  }
  return clean;
}

function buildHeaders(payload, isTikTok) {
  const headers = {};
  if (payload?.headers && typeof payload.headers === 'object') {
    for (const [key, value] of Object.entries(payload.headers).slice(0, 30)) {
      if (typeof value !== 'string' || value.length > 2000) continue;
      if (/^(?:cookie|host|origin|content-length|transfer-encoding|x-octo-referer)$/i.test(key)) {
        continue;
      }
      if (/^referer$/i.test(key) && !/^https:\/\//i.test(value.trim())) continue;
      headers[key] = value;
    }
  }
  const hasReferer = Object.keys(headers).some((key) => key.toLowerCase() === 'referer');
  if (typeof payload?.referer === 'string' && /^https:\/\//i.test(payload.referer.trim())) {
    headers.Referer = payload.referer.trim().slice(0, 1000);
  } else if (isTikTok && !hasReferer) {
    headers.Referer = 'https://www.tiktok.com/';
  }
  if (!Object.keys(headers).some((key) => key.toLowerCase() === 'accept')) {
    headers.Accept = '*/*';
  }
  return moveRefererToMarker(headers);
}

function isUrlPermitted(
  entry,
  urlObj,
  { allowLocal, hasNetworkPerm, allowedHosts, hostAllowedFn },
) {
  if (isTikTokMediaUrl(urlObj, allowLocal)) return { ok: true, isTikTok: true };
  if (hasNetworkPerm) {
    if (
      urlObj.protocol !== 'https:' &&
      !(allowLocal && urlObj.protocol === 'http:' && isLoopbackHost(urlObj.hostname))
    ) {
      return { ok: false, error: 'Разрешён только https' };
    }
    const permitted = allowedHosts.length
      ? hostAllowedFn(urlObj.hostname, allowedHosts, allowLocal)
      : isAllowedNetworkHost(urlObj.hostname, { allowDevHosts: allowLocal });
    if (permitted) return { ok: true, isTikTok: false };
    return { ok: false, error: `Хост ${urlObj.hostname} не разрешён в манифесте` };
  }
  return { ok: false, error: 'Можно скачивать только файлы TikTok или разрешённых хостов' };
}

async function resolveTargetPath(payload, urlObj, response, mimeType, dirInfo) {
  const dlSettings = downloads.readSettings();
  const baseDir = dirInfo?.dir || app.getPath('downloads');
  const mimeExt = extFromMime(mimeType);
  const rawProvided = typeof payload?.filename === 'string' ? payload.filename.trim() : '';
  const conflictAction = ['uniquify', 'overwrite', 'skip'].includes(payload?.conflictAction)
    ? payload.conflictAction
    : 'uniquify';

  let exactPath = '';
  let suggestedPath = '';
  if (rawProvided) {
    const clean = sanitizeFilename(rawProvided, mimeExt);
    fs.mkdirSync(baseDir, { recursive: true });
    exactPath = path.join(baseDir, clean);
  } else if (dlSettings.auto) {
    const wc = ctx.view?.webContents;
    const pageUrl = wc && !wc.isDestroyed() ? wc.getURL() : '';
    const pageTitle = wc && !wc.isDestroyed() ? wc.getTitle() : '';
    const headerName = filenameFromHeaders(response.headers, urlObj, mimeType);
    const ext = (path.extname(headerName).slice(1) || mimeExt || 'mp4').toLowerCase();
    const { directory, file } = downloadName.buildPath({
      template: dlSettings.template,
      folderPerAuthor: dirInfo?.hasSubdir ? false : dlSettings.folderPerAuthor,
      baseDir,
      info: {
        author: authorFromUrl(pageUrl),
        title: downloads.cleanTitle(pageTitle),
        ext,
        fallback: path.basename(headerName, path.extname(headerName)),
      },
    });
    fs.mkdirSync(directory, { recursive: true });
    exactPath = path.join(directory, file);
  } else {
    const headerName = filenameFromHeaders(response.headers, urlObj, mimeType);
    const clean = sanitizeFilename(headerName, mimeExt);
    fs.mkdirSync(baseDir, { recursive: true });
    exactPath = path.join(baseDir, clean);
  }

  if (conflictAction === 'skip') {
    try {
      const stat = fs.statSync(exactPath);
      if (stat.isFile()) {
        return { skipped: true, cancelled: false, targetPath: exactPath, size: stat.size };
      }
    } catch {
      /* файла нет */
    }
  }

  suggestedPath = conflictAction === 'overwrite' ? exactPath : downloads.uniquePath(exactPath);

  const askDialog =
    payload?.saveAs === true ||
    (payload?.saveAs !== false && !rawProvided && !dlSettings.auto && !dirInfo?.hasToken);
  if (!askDialog) {
    return { skipped: false, cancelled: false, targetPath: suggestedPath };
  }

  const parent = ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined;
  const result = await showSaveDialog(parent, {
    title: 'Сохранить файл',
    defaultPath: suggestedPath,
  });
  if (result.canceled || !result.filePath) {
    return { skipped: false, cancelled: true, targetPath: '' };
  }
  return { skipped: false, cancelled: false, targetPath: result.filePath };
}

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    /* файл уже удалён */
  }
}

function moveFileSync(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
      return;
    }
    throw err;
  }
}

async function startDownload(
  entry,
  payload,
  { defaultWait = false, hasPermissionFn, hostAllowedFn, getNetworkSession },
) {
  if (!hasPermissionFn(entry, 'downloads')) {
    return {
      ok: false,
      error: 'Нет разрешения downloads',
      code: 'PERMISSION_DENIED',
      permission: 'downloads',
    };
  }

  const raw = typeof payload?.url === 'string' ? payload.url.trim() : '';
  let urlObj;
  try {
    urlObj = new URL(raw);
  } catch {
    return { ok: false, error: 'Некорректный URL' };
  }

  const allowLocal = Boolean(entry.record?.dev || process.env.OCTO_E2E === '1');
  const hasNetworkPerm = hasPermissionFn(entry, 'network');
  const allowedHosts = entry.record?.networkHosts?.length
    ? entry.record.networkHosts
    : entry.manifest.networkHosts || [];

  const initialPerm = isUrlPermitted(entry, urlObj, {
    allowLocal,
    hasNetworkPerm,
    allowedHosts,
    hostAllowedFn,
  });
  if (!initialPerm.ok) {
    return { ok: false, error: initialPerm.error, code: 'HOST_DENIED' };
  }

  const dirInfo = resolveDirectory(entry, {
    dirToken: payload?.dirToken,
    subdir: payload?.subdir,
  });
  if (!dirInfo.ok) {
    return { ok: false, error: dirInfo.error };
  }

  const conflictAction = ['uniquify', 'overwrite', 'skip'].includes(payload?.conflictAction)
    ? payload.conflictAction
    : 'uniquify';
  const rawProvided = typeof payload?.filename === 'string' ? payload.filename.trim() : '';
  if (conflictAction === 'skip' && rawProvided) {
    const hintMime = Array.isArray(payload?.expectedMime)
      ? payload.expectedMime[0]
      : payload?.expectedMime || '';
    const clean = sanitizeFilename(rawProvided, extFromMime(hintMime));
    const exactPath = path.join(dirInfo.dir, clean);
    try {
      const stat = fs.statSync(exactPath);
      if (stat.isFile()) {
        logger.debug('plugin-dl', 'skipped existing file before fetch', {
          id: entry.id,
          filename: path.basename(exactPath),
        });
        return {
          ok: true,
          result: {
            id: '',
            url: urlObj.href,
            filename: path.basename(exactPath),
            path: exactPath,
            state: 'skipped',
            skipped: true,
            status: 0,
            mimeType: '',
            totalBytes: stat.size,
            receivedBytes: stat.size,
          },
        };
      }
    } catch {
      /* файла ещё нет */
    }
  }

  const silent = payload?.silent === true;
  const acquired = await acquireDownloadSlot(entry.id);
  if (!acquired) {
    return { ok: false, error: 'Загрузка отменена (плагин выгружен)' };
  }
  let handedOffToStream = false;

  try {
    if (!entry.active || !hasPermissionFn(entry, 'downloads')) {
      return { ok: false, error: 'Загрузка отменена' };
    }
    const freshDirInfo = resolveDirectory(entry, {
      dirToken: payload?.dirToken,
      subdir: payload?.subdir,
    });
    if (!freshDirInfo.ok) {
      return { ok: false, error: freshDirInfo.error };
    }

    const pageSession =
      ctx.view?.webContents && !ctx.view.webContents.isDestroyed()
        ? ctx.view.webContents.session
        : null;

    const timeoutMs = Math.min(300_000, Math.max(2000, Number(payload?.timeoutMs) || 30_000));
    const controller = new AbortController();
    const unregisterFetchCancel = registerPluginController(entry.id, () => {
      controller.abort(new Error('Отменено'));
    });
    let idleTimer = null;
    const resetIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => controller.abort(new Error('Таймаут загрузки')), timeoutMs);
      if (typeof idleTimer.unref === 'function') idleTimer.unref();
    };
    resetIdle();

    let response = null;
    let finalUrl = urlObj;
    try {
      let currentUrl = urlObj;
      let currentPerm = initialPerm;
      let currentHeaders = buildHeaders(payload, currentPerm.isTikTok);
      for (let hop = 0; hop <= 5; hop += 1) {
        const ipCheck = await assertPublicHostIp(currentUrl.hostname, { allowLocal });
        if (!ipCheck.ok) {
          clearTimeout(idleTimer);
          unregisterFetchCancel();
          return {
            ok: false,
            error: ipCheck.error || 'Доступ к локальному адресу запрещён',
            code: 'HOST_DENIED',
          };
        }
        const hopIsTikTok = currentPerm.isTikTok;
        const hopUseSession =
          payload?.useSession !== undefined ? Boolean(payload.useSession) : hopIsTikTok;
        const hopSession =
          hopUseSession && hopIsTikTok && pageSession ? pageSession : getNetworkSession();
        const hopCreds = hopUseSession && hopIsTikTok && pageSession ? 'include' : 'omit';

        response = await hopSession.fetch(currentUrl.toString(), {
          method: 'GET',
          headers: currentHeaders,
          signal: controller.signal,
          cache: 'no-store',
          credentials: hopCreds,
          redirect: 'manual',
        });
        if (REDIRECT_STATUSES.has(response.status)) {
          const loc = response.headers.get('location');
          try {
            await response.body?.cancel();
          } catch {
            /* ignore */
          }
          if (!loc || hop === 5) {
            clearTimeout(idleTimer);
            unregisterFetchCancel();
            return { ok: false, error: 'Слишком много редиректов', status: response.status };
          }
          let nextUrl;
          try {
            nextUrl = new URL(loc, currentUrl);
          } catch {
            clearTimeout(idleTimer);
            unregisterFetchCancel();
            return { ok: false, error: 'Некорректный URL редиректа' };
          }
          const hopPerm = isUrlPermitted(entry, nextUrl, {
            allowLocal,
            hasNetworkPerm,
            allowedHosts,
            hostAllowedFn,
          });
          if (!hopPerm.ok) {
            clearTimeout(idleTimer);
            unregisterFetchCancel();
            return { ok: false, error: 'Редирект увёл на неразрешённый хост', code: 'HOST_DENIED' };
          }
          if (nextUrl.origin !== currentUrl.origin) {
            currentHeaders = stripCrossOriginHeaders(currentHeaders);
          }
          currentUrl = nextUrl;
          currentPerm = hopPerm;
          continue;
        }
        break;
      }
      finalUrl = new URL(response.url || currentUrl.toString());
      const finalPerm = isUrlPermitted(entry, finalUrl, {
        allowLocal,
        hasNetworkPerm,
        allowedHosts,
        hostAllowedFn,
      });
      if (!finalPerm.ok) {
        clearTimeout(idleTimer);
        unregisterFetchCancel();
        try {
          await response.body?.cancel();
        } catch {
          /* ignore */
        }
        return { ok: false, error: 'Редирект увёл на неразрешённый хост', code: 'HOST_DENIED' };
      }
      const finalIpCheck = await assertPublicHostIp(finalUrl.hostname, { allowLocal });
      if (!finalIpCheck.ok) {
        clearTimeout(idleTimer);
        unregisterFetchCancel();
        try {
          await response.body?.cancel();
        } catch {
          /* ignore */
        }
        return {
          ok: false,
          error: finalIpCheck.error || 'Доступ к локальному адресу запрещён',
          code: 'HOST_DENIED',
        };
      }
    } catch (err) {
      clearTimeout(idleTimer);
      unregisterFetchCancel();
      logger.warn('plugin-dl', 'fetch failed', {
        id: entry.id,
        error: String(err?.message || err),
        url: logger.sanitizeUrl(urlObj.href),
      });
      const isTimeout =
        err?.name === 'AbortError' && controller.signal?.reason?.message === 'Таймаут загрузки';
      return {
        ok: false,
        error: `Ошибка загрузки: ${isTimeout ? 'таймаут' : err?.message || err}`,
        ...(isTimeout ? { code: 'TIMEOUT' } : {}),
      };
    }

    const mimeType = normalizeMime(response.headers.get('content-type'));
    const status = Number(response.status) || 0;

    if (status < 200 || status >= 300) {
      clearTimeout(idleTimer);
      unregisterFetchCancel();
      try {
        await response.body?.cancel();
      } catch {
        /* ignore */
      }
      logger.warn('plugin-dl', 'http error response rejected', {
        id: entry.id,
        status,
        mimeType,
        url: logger.sanitizeUrl(finalUrl.href),
      });
      return {
        ok: false,
        error: `HTTP ${status}${mimeType ? ` (${mimeType})` : ''}`,
        status,
        mimeType,
      };
    }

    const expectedMime = payload?.expectedMime || null;
    if (expectedMime && !isGenericMime(mimeType) && !matchesExpectedMime(mimeType, expectedMime)) {
      clearTimeout(idleTimer);
      unregisterFetchCancel();
      try {
        await response.body?.cancel();
      } catch {
        /* ignore */
      }
      logger.warn('plugin-dl', 'unexpected mime rejected', {
        id: entry.id,
        status,
        mimeType,
        url: logger.sanitizeUrl(finalUrl.href),
      });
      return {
        ok: false,
        error: `Неожиданный MIME-тип: ${mimeType || 'неизвестен'}`,
        status,
        mimeType,
      };
    }

    clearTimeout(idleTimer);
    let resolved;
    try {
      resolved = await resolveTargetPath(payload, finalUrl, response, mimeType, freshDirInfo);
    } catch (err) {
      unregisterFetchCancel();
      try {
        await response.body?.cancel();
      } catch {
        /* ignore */
      }
      return { ok: false, error: `Не удалось подготовить путь сохранения: ${err.message}` };
    }
    if (resolved.skipped) {
      unregisterFetchCancel();
      try {
        await response.body?.cancel();
      } catch {
        /* ignore */
      }
      return {
        ok: true,
        result: {
          id: '',
          url: finalUrl.href,
          filename: path.basename(resolved.targetPath),
          path: resolved.targetPath,
          state: 'skipped',
          skipped: true,
          status,
          mimeType,
          totalBytes: resolved.size || 0,
          receivedBytes: resolved.size || 0,
        },
      };
    }
    if (resolved.cancelled || !resolved.targetPath) {
      unregisterFetchCancel();
      try {
        await response.body?.cancel();
      } catch {
        /* ignore */
      }
      return {
        ok: true,
        result: {
          id: '',
          url: finalUrl.href,
          filename: '',
          path: '',
          state: 'cancelled',
          status,
          mimeType,
          totalBytes: 0,
          receivedBytes: 0,
        },
      };
    }

    if (hasBlockedExtension(resolved.targetPath)) {
      unregisterFetchCancel();
      try {
        await response.body?.cancel();
      } catch {
        /* ignore */
      }
      const blockedExt = path
        .extname(resolved.targetPath.trim().replace(/[. ]+$/, ''))
        .toLowerCase();
      return {
        ok: false,
        error: `Сохранение файлов с расширением ${blockedExt} запрещено`,
        code: 'BLOCKED_EXTENSION',
      };
    }
    resetIdle();

    const targetPath = resolved.targetPath;
    const partPath = `${targetPath}.${crypto.randomUUID().slice(0, 8)}.octo.part`;
    const totalBytes = Number(response.headers.get('content-length')) || 0;
    const checkMagicBytes = payload?.checkMagicBytes !== false;

    let paused = false;
    let resumeWaiter = null;
    let cancelled = false;

    const dlCtrl = {
      pause() {
        paused = true;
      },
      resume() {
        paused = false;
        if (resumeWaiter) {
          const resolve = resumeWaiter;
          resumeWaiter = null;
          resolve();
        }
      },
      cancel() {
        cancelled = true;
        paused = false;
        if (resumeWaiter) {
          const resolve = resumeWaiter;
          resumeWaiter = null;
          resolve();
        }
        controller.abort(new Error('Отменено'));
      },
    };
    unregisterFetchCancel();
    const unregisterStreamCancel = registerPluginController(entry.id, () => dlCtrl.cancel());

    const managed = downloads.registerManaged(
      {
        name: path.basename(targetPath),
        percent: 0,
        state: 'progressing',
        path: targetPath,
        totalBytes,
        receivedBytes: 0,
        url: finalUrl.href,
        mimeType,
        status,
        pluginId: entry.id,
      },
      dlCtrl,
    );

    const maxStreamGb = Math.round(LIMITS.downloadStreamBytes / (1024 * 1024 * 1024));
    const runStream = async () => {
      let writeStream = null;
      let streamErr = null;
      let receivedBytes = 0;
      let firstChunkChecked = false;
      const sniffParts = [];
      let sniffBytes = 0;
      let lastPercent = -1;
      let lastReportedBytes = 0;
      let lastProgressAt = 0;

      try {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        writeStream = fs.createWriteStream(partPath);
        writeStream.on('error', (err) => {
          streamErr = err;
        });

        const writeChunk = (buf) =>
          new Promise((resolve, reject) => {
            if (streamErr) return reject(streamErr);
            const onErr = (err) => {
              writeStream.removeListener('drain', onDrain);
              reject(err);
            };
            const onDrain = () => {
              writeStream.removeListener('error', onErr);
              resolve();
            };
            writeStream.once('error', onErr);
            const ok = writeStream.write(buf);
            if (ok) {
              writeStream.removeListener('error', onErr);
              resolve();
            } else {
              writeStream.once('drain', onDrain);
            }
          });

        const closeStream = () =>
          new Promise((resolve, reject) => {
            if (!writeStream) return resolve();
            if (streamErr) return reject(streamErr);
            const onErr = (err) => reject(err);
            writeStream.once('error', onErr);
            writeStream.end(() => {
              writeStream.removeListener('error', onErr);
              if (streamErr) reject(streamErr);
              else resolve();
            });
          });

        const inspectHeadBuffer = (buf) => {
          if (firstChunkChecked || !buf || buf.length === 0) return null;
          firstChunkChecked = true;
          if (!checkMagicBytes) return null;
          const sniffed = detectSniffedMime(buf);
          if (
            (sniffed === 'text/html' || sniffed === 'application/xml') &&
            expectedMime &&
            !matchesExpectedMime(sniffed, expectedMime)
          ) {
            return `Сервер вернул ${sniffed} вместо ожидаемого ${Array.isArray(expectedMime) ? expectedMime.join(', ') : expectedMime}`;
          }
          if (expectedMime && isGenericMime(mimeType)) {
            if (sniffed && !matchesExpectedMime(sniffed, expectedMime)) {
              return `Неожиданный формат файла: ${sniffed}`;
            }
          }
          return null;
        };

        const feedSniff = (buf, flush = false) => {
          if (firstChunkChecked) return null;
          if (buf && buf.length > 0) {
            const need = Math.max(0, 128 - sniffBytes);
            if (need > 0) {
              const slice = buf.subarray(0, need);
              sniffParts.push(slice);
              sniffBytes += slice.length;
            }
          }
          if (sniffBytes >= 16 || (flush && sniffBytes > 0)) {
            return inspectHeadBuffer(Buffer.concat(sniffParts, sniffBytes));
          }
          return null;
        };

        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader();
          while (true) {
            if (paused && !cancelled) {
              clearTimeout(idleTimer);
              await new Promise((resolve) => {
                resumeWaiter = resolve;
              });
              resetIdle();
            }
            if (cancelled) throw new Error('Отменено');
            const { done, value } = await reader.read();
            if (done) break;
            resetIdle();
            const buf = Buffer.from(value);
            const sniffErr = feedSniff(buf, false);
            if (sniffErr) {
              try {
                await reader.cancel();
              } catch {
                /* ignore */
              }
              throw new Error(sniffErr);
            }
            receivedBytes += buf.length;
            if (receivedBytes > LIMITS.downloadStreamBytes) {
              try {
                await reader.cancel();
              } catch {
                /* ignore */
              }
              throw new Error(`Файл превышает допустимый размер (${maxStreamGb} ГБ)`);
            }
            await writeChunk(buf);

            const now = Date.now();
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0;
            if (
              now - lastProgressAt >= 150 &&
              (totalBytes > 0
                ? percent !== lastPercent
                : receivedBytes - lastReportedBytes >= 65536)
            ) {
              lastProgressAt = now;
              lastPercent = percent;
              lastReportedBytes = receivedBytes;
              managed.update({ percent, receivedBytes, totalBytes });
            }
          }
          const finalSniffErr = feedSniff(null, true);
          if (finalSniffErr) throw new Error(finalSniffErr);
        } else {
          const buf = Buffer.from(await response.arrayBuffer());
          const sniffErr = inspectHeadBuffer(buf);
          if (sniffErr) throw new Error(sniffErr);
          if (buf.length > LIMITS.downloadStreamBytes) {
            throw new Error(`Файл превышает допустимый размер (${maxStreamGb} ГБ)`);
          }
          receivedBytes = buf.length;
          await writeChunk(buf);
        }

        await closeStream();
        writeStream = null;
        moveFileSync(partPath, targetPath);
        managed.finish(
          'completed',
          {
            path: targetPath,
            percent: 100,
            receivedBytes,
            totalBytes: totalBytes || receivedBytes,
          },
          { silent },
        );
        logger.info('plugin-dl', 'completed', {
          id: entry.id,
          dlId: managed.id,
          bytes: receivedBytes,
          mimeType,
        });
        return {
          ok: true,
          result: {
            id: managed.id,
            url: finalUrl.href,
            filename: path.basename(targetPath),
            path: targetPath,
            state: 'completed',
            status,
            mimeType,
            totalBytes: totalBytes || receivedBytes,
            receivedBytes,
          },
        };
      } catch (err) {
        if (writeStream) {
          try {
            writeStream.destroy();
          } catch {
            /* ignore */
          }
        }
        safeUnlink(partPath);
        const finalState = cancelled ? 'cancelled' : 'failed';
        const errorMsg = cancelled
          ? 'Загрузка отменена'
          : String(err?.message || err || 'Ошибка загрузки');
        managed.finish(
          finalState,
          {
            path: '',
            receivedBytes,
            error: errorMsg,
          },
          { silent },
        );
        logger.warn('plugin-dl', finalState, {
          id: entry.id,
          dlId: managed.id,
          error: errorMsg,
        });
        if (finalState === 'cancelled') {
          return {
            ok: true,
            result: {
              id: managed.id,
              url: finalUrl.href,
              filename: path.basename(targetPath),
              path: '',
              state: 'cancelled',
              status,
              mimeType,
              totalBytes,
              receivedBytes,
            },
          };
        }
        return { ok: false, error: errorMsg, status, mimeType };
      } finally {
        clearTimeout(idleTimer);
        unregisterStreamCancel();
        activeTasks.delete(managed.id);
        releaseDownloadSlot(entry.id);
      }
    };

    handedOffToStream = true;
    const taskPromise = runStream();
    activeTasks.set(managed.id, taskPromise);

    const shouldWait = payload?.wait !== undefined ? Boolean(payload.wait) : Boolean(defaultWait);
    if (shouldWait) {
      return taskPromise;
    }

    return {
      ok: true,
      result: {
        id: managed.id,
        url: finalUrl.href,
        filename: path.basename(targetPath),
        path: targetPath,
        state: 'progressing',
        status,
        mimeType,
        totalBytes,
        receivedBytes: 0,
      },
    };
  } finally {
    if (!handedOffToStream) {
      releaseDownloadSlot(entry.id);
    }
  }
}

async function saveData(entry, payload) {
  const filenameRaw = typeof payload?.filename === 'string' ? payload.filename.trim() : '';
  if (!filenameRaw) {
    return { ok: false, error: 'Укажите имя файла (filename)' };
  }

  const rawData = payload?.data;
  let buf;
  if (Buffer.isBuffer(rawData)) {
    buf = rawData;
  } else if (rawData instanceof Uint8Array || ArrayBuffer.isView(rawData)) {
    buf = Buffer.from(rawData.buffer, rawData.byteOffset, rawData.byteLength);
  } else if (rawData instanceof ArrayBuffer) {
    buf = Buffer.from(rawData);
  } else if (typeof rawData === 'string') {
    const encoding = payload?.encoding === 'base64' ? 'base64' : 'utf8';
    buf = Buffer.from(rawData, encoding);
  } else {
    return { ok: false, error: 'Неподдерживаемый формат данных (нужна строка или Uint8Array)' };
  }

  const maxSaveMb = Math.round(LIMITS.downloadSaveBytes / 1024 / 1024);
  if (buf.length > LIMITS.downloadSaveBytes) {
    return { ok: false, error: `Размер данных превышает лимит ${maxSaveMb} МБ` };
  }

  const dirInfo = resolveDirectory(entry, {
    dirToken: payload?.dirToken,
    subdir: payload?.subdir,
  });
  if (!dirInfo.ok) {
    return { ok: false, error: dirInfo.error };
  }

  const conflictAction = ['uniquify', 'overwrite', 'skip'].includes(payload?.conflictAction)
    ? payload.conflictAction
    : 'uniquify';

  const mimeExt = extFromMime(payload?.mimeType || '');
  const cleanName = sanitizeFilename(filenameRaw, mimeExt);
  if (hasBlockedExtension(cleanName)) {
    const blockedExt = path.extname(cleanName.trim().replace(/[. ]+$/, '')).toLowerCase();
    return {
      ok: false,
      error: `Сохранение файлов с расширением ${blockedExt} запрещено`,
      code: 'BLOCKED_EXTENSION',
    };
  }
  const baseDir = dirInfo.dir;
  try {
    fs.mkdirSync(baseDir, { recursive: true });
  } catch (err) {
    return { ok: false, error: `Не удалось создать папку: ${err.message}` };
  }
  const exactPath = path.join(baseDir, cleanName);

  if (conflictAction === 'skip') {
    try {
      const stat = fs.statSync(exactPath);
      if (stat.isFile()) {
        return {
          ok: true,
          result: {
            id: '',
            filename: path.basename(exactPath),
            path: exactPath,
            totalBytes: stat.size,
            state: 'skipped',
            skipped: true,
          },
        };
      }
    } catch {
      /* файла нет */
    }
  }

  let targetPath = conflictAction === 'overwrite' ? exactPath : downloads.uniquePath(exactPath);

  if (payload?.saveAs === true) {
    const parent = ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined;
    const res = await showSaveDialog(parent, {
      title: 'Сохранить файл',
      defaultPath: targetPath,
    });
    if (res.canceled || !res.filePath) {
      return {
        ok: true,
        result: { id: '', filename: '', path: '', totalBytes: 0, state: 'cancelled' },
      };
    }
    targetPath = res.filePath;
    if (hasBlockedExtension(targetPath)) {
      const blockedExt = path.extname(targetPath.trim().replace(/[. ]+$/, '')).toLowerCase();
      return {
        ok: false,
        error: `Сохранение файлов с расширением ${blockedExt} запрещено`,
        code: 'BLOCKED_EXTENSION',
      };
    }
  }

  const partPath = `${targetPath}.${crypto.randomUUID().slice(0, 8)}.octo.part`;
  try {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(partPath, buf);
    moveFileSync(partPath, targetPath);
  } catch (err) {
    safeUnlink(partPath);
    return { ok: false, error: `Не удалось сохранить файл: ${err.message}` };
  }

  const managed = downloads.registerManaged({
    name: path.basename(targetPath),
    percent: 100,
    state: 'completed',
    path: targetPath,
    totalBytes: buf.length,
    receivedBytes: buf.length,
    mimeType: normalizeMime(payload?.mimeType || ''),
    pluginId: entry.id,
  });
  managed.finish(
    'completed',
    { path: targetPath, totalBytes: buf.length, receivedBytes: buf.length },
    { silent: payload?.silent === true },
  );

  logger.info('plugin-dl', 'saved data', {
    id: entry.id,
    dlId: managed.id,
    bytes: buf.length,
  });

  return {
    ok: true,
    result: {
      id: managed.id,
      filename: path.basename(targetPath),
      path: targetPath,
      totalBytes: buf.length,
      state: 'completed',
    },
  };
}

async function waitDownload(id, timeoutMs = 300_000) {
  const key = String(id || '');
  const existing = downloads.get(key);
  if (!existing && !activeTasks.has(key)) {
    return { ok: false, error: 'Загрузка не найдена' };
  }
  const active = activeTasks.get(key);
  if (active) {
    const limit = Math.min(600_000, Math.max(1000, Number(timeoutMs) || 300_000));
    let timer = null;
    try {
      const outcome = await Promise.race([
        active,
        new Promise((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('Таймаут ожидания загрузки')), limit);
        }),
      ]);
      return outcome;
    } catch (err) {
      return { ok: false, error: err?.message || 'Ошибка ожидания загрузки' };
    } finally {
      clearTimeout(timer);
    }
  }
  if (
    existing &&
    (existing.state === 'progressing' || existing.state === 'paused' || existing.state === 'queued')
  ) {
    const limit = Math.min(600_000, Math.max(1000, Number(timeoutMs) || 300_000));
    return new Promise((resolve) => {
      let off = () => {};
      const timer = setTimeout(() => {
        off();
        resolve({ ok: false, error: 'Таймаут ожидания загрузки' });
      }, limit);
      if (typeof timer.unref === 'function') timer.unref();
      off = downloads.onChange((item) => {
        if (item.id !== key) return;
        if (item.state === 'completed' || item.state === 'cancelled' || item.state === 'failed') {
          clearTimeout(timer);
          off();
          if (item.state === 'failed') {
            resolve({
              ok: false,
              error: item.error || 'Загрузка прервана',
              status: item.status,
              mimeType: item.mimeType,
            });
          } else {
            resolve({ ok: true, result: item });
          }
        }
      });
    });
  }
  if (existing.state === 'failed') {
    return {
      ok: false,
      error: existing.error || 'Загрузка прервана',
      status: existing.status,
      mimeType: existing.mimeType,
    };
  }
  return { ok: true, result: existing };
}

module.exports = {
  TIKTOK_MEDIA_HOST_RE,
  isLoopbackHost,
  isTikTokMediaUrl,
  detectSniffedMime,
  matchesExpectedMime,
  sanitizeSubdir,
  cancelPluginDownloads,
  clearPluginDirs,
  pickDirectory,
  exists,
  startDownload,
  saveData,
  waitDownload,
};
