'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, dialog } = require('electron');
const { ctx } = require('../app-context');
const downloads = require('../downloads');
const downloadName = require('../download-name');
const { authorFromUrl } = require('../shared');
const { isAllowedNetworkHost } = require('./manifest');
const { LIMITS } = require('./constants');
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
  let clean = downloadName.sanitize(base, 140);
  if (!clean) clean = `download-${downloadName.formatDate()}`;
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
      if (/^(?:cookie|host|content-length|transfer-encoding)$/i.test(key)) continue;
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

async function resolveTargetPath(payload, urlObj, response, mimeType) {
  const dlSettings = downloads.readSettings();
  const baseDir = app.getPath('downloads');
  const mimeExt = extFromMime(mimeType);
  const rawProvided = typeof payload?.filename === 'string' ? payload.filename.trim() : '';

  let suggestedPath = '';
  if (rawProvided) {
    const clean = sanitizeFilename(rawProvided, mimeExt);
    fs.mkdirSync(baseDir, { recursive: true });
    suggestedPath = downloads.uniquePath(path.join(baseDir, clean));
  } else if (dlSettings.auto) {
    const wc = ctx.view?.webContents;
    const pageUrl = wc && !wc.isDestroyed() ? wc.getURL() : '';
    const pageTitle = wc && !wc.isDestroyed() ? wc.getTitle() : '';
    const headerName = filenameFromHeaders(response.headers, urlObj, mimeType);
    const ext = (path.extname(headerName).slice(1) || mimeExt || 'mp4').toLowerCase();
    const { directory, file } = downloadName.buildPath({
      template: dlSettings.template,
      folderPerAuthor: dlSettings.folderPerAuthor,
      baseDir,
      info: {
        author: authorFromUrl(pageUrl),
        title: downloads.cleanTitle(pageTitle),
        ext,
        fallback: path.basename(headerName, path.extname(headerName)),
      },
    });
    fs.mkdirSync(directory, { recursive: true });
    suggestedPath = downloads.uniquePath(path.join(directory, file));
  } else {
    const headerName = filenameFromHeaders(response.headers, urlObj, mimeType);
    const clean = sanitizeFilename(headerName, mimeExt);
    fs.mkdirSync(baseDir, { recursive: true });
    suggestedPath = downloads.uniquePath(path.join(baseDir, clean));
  }

  const askDialog =
    payload?.saveAs === true || (payload?.saveAs !== false && !rawProvided && !dlSettings.auto);
  if (!askDialog) {
    return { cancelled: false, targetPath: suggestedPath };
  }

  const parent = ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined;
  const result = await dialog.showSaveDialog(parent, {
    title: 'Сохранить файл',
    defaultPath: suggestedPath,
  });
  if (result.canceled || !result.filePath) {
    return { cancelled: true, targetPath: '' };
  }
  return { cancelled: false, targetPath: result.filePath };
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
    return { ok: false, error: 'Нет разрешения downloads' };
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
    return { ok: false, error: initialPerm.error };
  }

  const isTikTok = initialPerm.isTikTok;
  const useSession = payload?.useSession !== undefined ? Boolean(payload.useSession) : isTikTok;
  const pageSession =
    ctx.view?.webContents && !ctx.view.webContents.isDestroyed()
      ? ctx.view.webContents.session
      : null;
  const activeSession = useSession && isTikTok && pageSession ? pageSession : getNetworkSession();
  const credentialsMode = useSession && isTikTok && pageSession ? 'include' : 'omit';
  const headers = buildHeaders(payload, isTikTok);

  const timeoutMs = Math.min(300_000, Math.max(2000, Number(payload?.timeoutMs) || 30_000));
  const controller = new AbortController();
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
    for (let hop = 0; hop <= 5; hop += 1) {
      response = await activeSession.fetch(currentUrl.toString(), {
        method: 'GET',
        headers,
        signal: controller.signal,
        cache: 'no-store',
        credentials: credentialsMode,
        redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc || hop === 5) {
          clearTimeout(idleTimer);
          return { ok: false, error: 'Слишком много редиректов', status: response.status };
        }
        let nextUrl;
        try {
          nextUrl = new URL(loc, currentUrl);
        } catch {
          clearTimeout(idleTimer);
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
          return { ok: false, error: 'Редирект увёл на неразрешённый хост' };
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }
    finalUrl = new URL(response.url || currentUrl.toString());
  } catch (err) {
    clearTimeout(idleTimer);
    logger.warn('plugin-dl', 'fetch failed', {
      id: entry.id,
      error: String(err?.message || err),
      url: logger.sanitizeUrl(urlObj.href),
    });
    return {
      ok: false,
      error: `Ошибка загрузки: ${err?.name === 'AbortError' ? 'таймаут' : err?.message || err}`,
    };
  }

  const mimeType = normalizeMime(response.headers.get('content-type'));
  const status = Number(response.status) || 0;

  if (status < 200 || status >= 300) {
    clearTimeout(idleTimer);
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

  const resolved = await resolveTargetPath(payload, finalUrl, response, mimeType);
  if (resolved.cancelled || !resolved.targetPath) {
    clearTimeout(idleTimer);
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

  const targetPath = resolved.targetPath;
  const partPath = `${targetPath}.octo.part`;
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

  const runStream = async () => {
    let writeStream = null;
    let receivedBytes = 0;
    let firstChunkChecked = false;
    let lastPercent = -1;
    let lastReportedBytes = 0;

    try {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      writeStream = fs.createWriteStream(partPath);

      const writeChunk = (buf) =>
        new Promise((resolve, reject) => {
          writeStream.once('error', reject);
          const ok = writeStream.write(buf);
          if (ok) {
            writeStream.removeListener('error', reject);
            resolve();
          } else {
            writeStream.once('drain', () => {
              writeStream.removeListener('error', reject);
              resolve();
            });
          }
        });

      const closeStream = () =>
        new Promise((resolve, reject) => {
          if (!writeStream) return resolve();
          writeStream.once('error', reject);
          writeStream.end(() => {
            writeStream.removeListener('error', reject);
            resolve();
          });
        });

      const inspectFirstChunk = (buf) => {
        if (firstChunkChecked || buf.length === 0) return null;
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
          const sniffErr = inspectFirstChunk(buf);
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
            throw new Error('Файл превышает допустимый размер (1 ГБ)');
          }
          await writeChunk(buf);

          const percent =
            totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0;
          if (
            totalBytes > 0 ? percent !== lastPercent : receivedBytes - lastReportedBytes >= 65536
          ) {
            lastPercent = percent;
            lastReportedBytes = receivedBytes;
            managed.update({ percent, receivedBytes, totalBytes });
          }
        }
      } else {
        const buf = Buffer.from(await response.arrayBuffer());
        const sniffErr = inspectFirstChunk(buf);
        if (sniffErr) throw new Error(sniffErr);
        if (buf.length > LIMITS.downloadStreamBytes) {
          throw new Error('Файл превышает допустимый размер (1 ГБ)');
        }
        receivedBytes = buf.length;
        await writeChunk(buf);
      }

      await closeStream();
      writeStream = null;
      moveFileSync(partPath, targetPath);
      managed.finish('completed', {
        path: targetPath,
        percent: 100,
        receivedBytes,
        totalBytes: totalBytes || receivedBytes,
      });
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
      managed.finish(finalState, {
        path: '',
        receivedBytes,
        error: errorMsg,
      });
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
      activeTasks.delete(managed.id);
    }
  };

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

  if (buf.length > LIMITS.downloadSaveBytes) {
    return { ok: false, error: 'Размер данных превышает лимит 128 МБ' };
  }

  const mimeExt = extFromMime(payload?.mimeType || '');
  const cleanName = sanitizeFilename(filenameRaw, mimeExt);
  const baseDir = app.getPath('downloads');
  fs.mkdirSync(baseDir, { recursive: true });
  let targetPath = downloads.uniquePath(path.join(baseDir, cleanName));

  if (payload?.saveAs === true) {
    const parent = ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined;
    const res = await dialog.showSaveDialog(parent, {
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
  }

  const partPath = `${targetPath}.octo.part`;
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
  startDownload,
  saveData,
  waitDownload,
};
