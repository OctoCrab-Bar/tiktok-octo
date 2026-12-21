'use strict';

const { clipboard, nativeImage } = require('electron');
const { showMessageBox } = require('../dialogs');
const fs = require('node:fs');
const path = require('node:path');
const { ctx, pushState, toast } = require('../app-context');
const logger = require('../logger');
const {
  storeCtx,
  MAX_BYTES,
  MIME,
  itemFile,
  writeIndex,
  syncState,
  extensionOf,
  withTimeout,
} = require('./storage');
const {
  attachCtx,
  framesOf,
  targetWebContents,
  pageLabel,
  writeSendLog,
  SEND_TIMEOUT_MS,
  runSend,
} = require('./attach');

async function send(id) {
  const item = storeCtx.items.find((entry) => entry.id === id);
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

async function sendItemViaApi(item) {
  try {
    const file = itemFile(item);
    if (!file || !fs.existsSync(file)) return null;
    let buf = fs.readFileSync(file);
    if (!buf.length || buf.length > MAX_BYTES) return null;
    let mime = MIME[item.ext] || '';
    let name = `sticker${item.ext}`;
    // Движок принимает только png/jpeg: webp/gif и прочее конвертируем в png.
    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(mime)) {
      try {
        const img = nativeImage.createFromBuffer(buf);
        if (!img.isEmpty()) {
          buf = img.toPNG();
          mime = 'image/png';
          name = 'sticker.png';
        }
      } catch {}
    }
    const entries = await evalEnhanceAcrossFrames('sendNativeFileByApi', {
      arg: {
        base64: buf.toString('base64'),
        mime,
        name,
        preview: false,
      },
      timeout: 45000,
    });
    const vals = entries.map((e) => e.val).filter(Boolean);
    logger.info('stickers', 'file api result', {
      entries: entries.length,
      vals: vals.length,
      ok: vals[0]?.ok ?? null,
      reason: vals[0]?.reason || '',
      attempted: vals[0]?.attempted ?? null,
      via: vals[0]?.via || '',
    });
    if (!vals.length) return null;
    vals.sort((a, b) => (b.ok ? 2 : 0) - (a.ok ? 2 : 0));
    return vals[0];
  } catch (err) {
    logger.info('stickers', 'file api threw', { errorName: err?.name || '' });
    return null;
  }
}

async function sendItem(item) {
  if (attachCtx.sending) {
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

  const ticket = ++attachCtx.sendSeq;
  attachCtx.sending = true;
  attachCtx.activeSend = ticket;
  const report = {
    page: pageLabel(wc),
    target: ctx.chatOpen ? 'chat' : 'main',
    stage: 'start',
  };
  writeSendLog(report);
  toast('Отправляю картинку…');

  const watchdog = setTimeout(() => {
    if (attachCtx.activeSend !== ticket) return;
    // Не сбрасываем activeSend/sending: старый runSend всё ещё держит
    // debugger и поле страницы. Он завершится по своим таймаутам, и только
    // тогда новая отправка получит управление — иначе два вызова работают
    // с одной страницей одновременно и отцепляют отладчик друг у друга.
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker send watchdog fired');
    writeSendLog({ ...report, stage: 'watchdog' });
    toast('Картинка не отправлена: страница TikTok не ответила. Попробуйте ещё раз');
  }, SEND_TIMEOUT_MS);

  try {
    const apiResult = await sendItemViaApi(item);
    if (apiResult?.ok) {
      writeSendLog({
        ...report,
        stage: 'api-sent',
        via: apiResult.via || '',
        statusCode: apiResult.statusCode ?? null,
      });
      toast('Картинка отправлена');
      if (item.id && item.id !== 'dropped') {
        const stored = storeCtx.items.find((entry) => entry.id === item.id);
        if (stored) {
          stored.usedAt = Date.now();
          writeIndex();
          syncState();
          pushState();
        }
      }
      return { ok: true, mode: 'api', sent: true };
    }
    if (apiResult?.attempted) {
      logger.info('stickers', 'file api send failed', {
        reason: apiResult.reason || '',
        statusCode: apiResult.statusCode ?? null,
        errorName: apiResult.errorName || '',
        errorMessage: apiResult.errorMessage || '',
        via: apiResult.via || '',
        pictureStatusCode: apiResult.pictureStatusCode ?? null,
        hasUri: Boolean(apiResult.hasUri),
        hasGetResize: Boolean(apiResult.hasGetResize),
        resizeErr: apiResult.resizeErr || '',
      });
      writeSendLog({ ...report, stage: 'api-failed', reason: apiResult.reason || '' });
      toast('Не удалось отправить картинку');
      return { ok: false, error: apiResult.reason || 'send-failed', mode: 'api' };
    }
    if (apiResult) {
      logger.info('stickers', 'file api unavailable, DOM fallback', {
        reason: apiResult.reason || '',
        hasAddFiles: Boolean(apiResult.hasAddFiles),
        hasSendFileMessage: Boolean(apiResult.hasSendFileMessage),
      });
    }
    const result = await runSend(item, wc, ticket, report);
    writeSendLog({ ...report, result });
    if (result?.ok && result?.sent !== false && item.id && item.id !== 'dropped') {
      const stored = storeCtx.items.find((entry) => entry.id === item.id);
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
    if (attachCtx.activeSend === ticket) {
      attachCtx.activeSend = 0;
      attachCtx.sending = false;
    }
  }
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

async function evalEnhanceAcrossFrames(
  methodName,
  { userGesture = false, timeout = 5000, arg } = {},
) {
  const callArg = arg === undefined ? '' : JSON.stringify(arg);
  const expr = `window.__octoChatEnhance && typeof window.__octoChatEnhance.${methodName} === 'function' ? window.__octoChatEnhance.${methodName}(${callArg}) : null`;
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
  send,
  sendFile,
  diagnoseNative,
  testSendNative,
};
