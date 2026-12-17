'use strict';

/**
 * Наблюдатель и кэш огоньков (DM Streaks).
 *
 * Сохраняет серверные счётчики из веб-сессии BytedIM и время последней
 * полной проверки входящих команд. Не хранит содержимое сообщений.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app, clipboard, ipcMain } = require('electron');

const { ctx, pushState, toast } = require('./app-context');
const { isTikTokUrl } = require('./shared');
const {
  addTipShape,
  computeStreakStatus,
  extractPeerUid,
  extractStreakFromObject,
  mergeStreakRecord,
  nextStreakDeadline,
  normalizeStatusVersion,
  sameStreakRecord,
  sanitizeDiagnosticReport,
  summarizeHeader,
  summarizeLive,
} = require('./streak-core');
const logger = require('./logger');

const FILE_NAME = 'streaks.json';
const MAX_RECORDS = 500;
const DIAG_TIMEOUT_MS = 5000;

const bridgeToken = crypto.randomBytes(16).toString('hex');
const records = new Map();
let ipcInstalled = false;
let initialized = false;
let lastSelfUid = '';
let inboxSync = null;
let statusTimer;
let scanLogTimer;
let latestScan;

function filePath() {
  return path.join(app.getPath('userData'), FILE_NAME);
}

function recordKey(rec) {
  if (!rec) return '';
  if (rec.conversationId) return `conv:${rec.conversationId}`;
  if (rec.peerUid) return `peer:${rec.peerUid}`;
  return '';
}

function normalizeStoredRecord(raw, selfUid = '') {
  if (!raw || typeof raw !== 'object') return null;
  const conversationId = String(raw.conversationId || '')
    .trim()
    .slice(0, 160);
  const peerUid = String(raw.peerUid || extractPeerUid(conversationId, selfUid) || '')
    .trim()
    .slice(0, 64);
  if (!conversationId && !peerUid) return null;

  const counter = Number(raw.counter ?? 0);
  if (!Number.isSafeInteger(counter) || counter < 0 || counter > 50000) return null;
  const level = Math.max(0, Math.round(Number(raw.level) || 0));
  const startedAt = Number(raw.startedAt) || 0;
  const restorableBefore = Number(raw.restorableBefore) || 0;
  const remainRestore =
    raw.remainRestore == null ? null : Math.max(0, Math.trunc(Number(raw.remainRestore) || 0));
  const tzOffset = Number(raw.tzOffset) || 0;
  const cmdType = Math.round(Number(raw.cmdType) || 0);
  const active = Boolean(raw.active && cmdType !== 2 && counter > 0);
  if (!active && cmdType !== 2 && restorableBefore <= 0) return null;

  const users = Array.isArray(raw.users)
    ? raw.users
        .filter((u) => u && (u.uid != null || u.timestamp != null))
        .slice(0, 10)
        .map((u) => ({
          uid: String(u.uid || '').slice(0, 64),
          timestamp: Number(u.timestamp) || 0,
        }))
    : [];

  return {
    conversationId,
    peerUid,
    counter,
    ...(cmdType === 2 && !counter && raw.missingCounter ? { missingCounter: true } : {}),
    level,
    startedAt,
    activeStart: Number(raw.activeStart) || 0,
    activeBefore: Number(raw.activeBefore) || 0,
    endAt: Number(raw.endAt) || 0,
    restorableBefore,
    remainRestore,
    users,
    tzOffset,
    cmdType,
    active,
    source: String(raw.source || 'im').slice(0, 32),
    statusVersion: normalizeStatusVersion(raw.statusVersion),
    eventAt: Number(raw.eventAt) || 0,
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
}

function trimToLimit() {
  if (records.size <= MAX_RECORDS) return;
  const sorted = Array.from(records.entries()).sort(
    (a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0),
  );
  records.clear();
  for (const [k, v] of sorted.slice(0, MAX_RECORDS)) {
    records.set(k, v);
  }
}

function buildStateSummary(selfUid = lastSelfUid) {
  const list = [];
  let count = 0;
  let atRiskCount = 0;
  for (const rec of records.values()) {
    const status = computeStreakStatus(rec, selfUid);
    if (status.active) {
      count += 1;
      if (status.atRisk) atRiskCount += 1;
    }
    list.push({ ...rec, status });
  }
  list.sort(
    (a, b) => (b.counter || 0) - (a.counter || 0) || (b.updatedAt || 0) - (a.updatedAt || 0),
  );
  return {
    count,
    atRiskCount,
    items: list.filter(
      (item, index) => index < 200 || item.status.active || item.status.restorable,
    ),
  };
}

function syncContext() {
  ctx.streaks = buildStateSummary(lastSelfUid);
  clearTimeout(statusTimer);
  // Сроки меняются даже без входящего сообщения, в том числе после загрузки кэша.
  const now = Date.now();
  let next = Infinity;
  for (const r of records.values()) {
    next = Math.min(next, nextStreakDeadline(r, now));
  }
  if (Number.isFinite(next)) {
    statusTimer = setTimeout(
      () => {
        syncContext();
        pushState();
        require('./chat-bridge').notifyAuxChanged?.();
      },
      Math.min(next - now, 2147483647),
    );
    statusTimer.unref?.();
  }
}

function readFromDisk() {
  records.clear();
  inboxSync = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath(), 'utf8'));
    const list = Array.isArray(parsed?.items) ? parsed.items : [];
    for (const raw of list) {
      const rec = normalizeStoredRecord(raw);
      const key = recordKey(rec);
      if (key) records.set(key, rec);
    }
    trimToLimit();
    const sync = parsed?.inboxSync;
    if (
      records.size === list.length &&
      typeof sync?.selfUid === 'string' &&
      Number.isSafeInteger(sync.at) &&
      sync.at > 0 &&
      sync.at <= Date.now()
    ) {
      inboxSync = { selfUid: sync.selfUid, at: sync.at };
    }
  } catch {
    /* файла ещё нет или он повреждён */
  }
  syncContext();
}

function writeToDisk() {
  const target = filePath();
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      tmp,
      JSON.stringify({ version: 1, items: Array.from(records.values()), inboxSync }, null, 2),
      'utf8',
    );
    fs.renameSync(tmp, target);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* временный файл не создан */
    }
    logger.warn('streaks', 'write failed', err?.message);
  }
}

function mergePayload(payload) {
  if (payload && !Array.isArray(payload) && payload.diag && typeof payload.diag === 'object') {
    const clean = sanitizeDiagnosticReport({
      ...payload.diag,
      cachedCount: records.size,
      activeCount: ctx.streaks?.count || 0,
    });
    // Сохраняем последний снимок за интервал, в том числе после поздней загрузки чатов.
    latestScan = {
      hasBytedIM: clean.hasBytedIM,
      src: clean.bytedIMSource,
      convSrc: clean.convListSource,
      convs: clean.conversationCount,
      mmMsgs: clean.mmMsgCount,
      storage: { idb: clean.idbCount, stores: clean.idbStores.length, convs: clean.idbConvCount },
      tips: clean.streakTipCount,
      tipChats: clean.streakTipChats,
      live: summarizeLive([clean]),
      extracted: clean.extractedCount,
      fresh: clean.freshExtractedCount,
      stale: clean.staleRejected,
      active: clean.activeCount,
      schema: { subTypes: clean.statusSubTypes.length, extKeys: clean.streakExtKeys.length },
      web: { matchedRows: clean.matchedRows, ...clean.header },
      err: clean.lastError,
    };
    if (!scanLogTimer) {
      scanLogTimer = setTimeout(() => {
        scanLogTimer = null;
        logger.info('streaks', 'scan', latestScan);
      }, 1000);
      scanLogTimer.unref();
    }
  }
  const prevSelfUid = lastSelfUid;
  const selfUid =
    payload && !Array.isArray(payload) && typeof payload.selfUid === 'string'
      ? payload.selfUid.trim().slice(0, 64)
      : '';
  if (selfUid) lastSelfUid = selfUid;

  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.items)
      ? payload.items
      : payload && typeof payload === 'object'
        ? [payload]
        : [];

  let changed = false;
  if (lastSelfUid && lastSelfUid !== prevSelfUid && records.size > 0) {
    for (const [key, existing] of records.entries()) {
      const refreshed = normalizeStoredRecord(existing, lastSelfUid);
      if (refreshed && refreshed.peerUid !== existing.peerUid) {
        records.set(key, refreshed);
      }
    }
    changed = true;
  }
  for (const raw of rawList) {
    const candidate =
      raw && typeof raw === 'object' && ('counter' in raw || 'active' in raw)
        ? normalizeStoredRecord(raw, lastSelfUid)
        : extractStreakFromObject(raw, raw?.conversationId, lastSelfUid);
    const incoming = normalizeStoredRecord(candidate, lastSelfUid);
    const key = recordKey(incoming);
    if (!key) continue;

    // Страница получила пару ID после первого события. Переносим и локальную
    // запись до сравнения версий, даже если новый пакет окажется устаревшим.
    const short = raw?.previousConversationId;
    if (
      typeof short === 'string' &&
      short.length <= 160 &&
      !/^\d+:\d+:\d+:\d+$/.test(short) &&
      /^\d+:\d+:\d+:\d+$/.test(incoming.conversationId)
    ) {
      const prior = records.get(`conv:${short}`);
      if (prior) {
        const moved = normalizeStoredRecord(
          { ...prior, conversationId: incoming.conversationId },
          lastSelfUid,
        );
        const merged = mergeStreakRecord(records.get(key), moved);
        if (merged) records.set(key, merged);
        records.delete(`conv:${short}`);
        changed = true;
      }
    }
    const prev = records.get(key);
    const rec = mergeStreakRecord(prev, incoming);
    if (!rec) continue;
    if (!sameStreakRecord(prev, rec)) {
      changed = true;
      records.set(key, rec);
    }
  }

  // Позицию сохраняем вместе с данными только после получения всех страниц.
  const at = payload?.inboxSyncedAt;
  if (
    selfUid &&
    Number.isSafeInteger(at) &&
    at > 0 &&
    at <= Date.now() &&
    (inboxSync?.selfUid !== selfUid || at > inboxSync.at)
  ) {
    inboxSync = { selfUid, at };
    if (!changed) writeToDisk();
  }
  if (changed) {
    trimToLimit();
    writeToDisk();
    syncContext();
    pushState();
    try {
      require('./plugins').onStreaksChange?.(ctx.streaks);
    } catch {
      /* плагины ещё не инициализированы */
    }
    try {
      require('./chat-bridge').notifyAuxChanged?.();
    } catch {
      /* мост чата ещё не инициализирован */
    }
    logger.throttled('streak-update', 5000, 'INFO', 'streaks', 'updated', {
      count: ctx.streaks.count,
      atRisk: ctx.streaks.atRiskCount,
      total: records.size,
    });
  }
  return changed;
}

function isAuthorizedSender(sender) {
  if (!sender) return false;
  if (sender === ctx.view?.webContents || sender === ctx.chatView?.webContents) return true;
  try {
    const tabWcs = require('./tabs').allWebContents?.();
    if (Array.isArray(tabWcs) && tabWcs.includes(sender)) return true;
  } catch {
    /* tabs ещё не инициализирован */
  }
  return false;
}

function getBridgeTokenForSender(sender) {
  if (!isAuthorizedSender(sender)) return { token: '', e2e: false };
  return {
    token: bridgeToken,
    e2e: process.env.OCTO_E2E === '1',
  };
}

function installIpc() {
  if (ipcInstalled) return;
  ipcInstalled = true;

  ipcMain.on('octo:chat-bridge-token', (event) => {
    event.returnValue = getBridgeTokenForSender(event.sender);
  });

  ipcMain.on('octo:streak-update', (event, payload) => {
    if (!isAuthorizedSender(event.sender)) return;
    mergePayload(payload);
  });
}

function init() {
  if (!initialized) {
    initialized = true;
    installIpc();
  }
  readFromDisk();
}

function getBridgeToken() {
  return bridgeToken;
}

function getSnapshot() {
  return Array.from(records.values()).map((rec) => ({ ...rec }));
}

function resolveChatWebContents() {
  const { isChatPageUrl, hasChatSubframe } = require('./chat-enhancements');
  if (ctx.chatView && !ctx.chatView.webContents.isDestroyed()) {
    const chatWc = ctx.chatView.webContents;
    const chatUrl = chatWc.getURL() || '';
    if (ctx.chatOpen || isChatPageUrl(chatUrl) || hasChatSubframe(chatWc)) {
      return chatWc;
    }
  }
  const wc = ctx.view && !ctx.view.webContents.isDestroyed() ? ctx.view.webContents : null;
  if (wc) {
    const url = wc.getURL() || '';
    if (isChatPageUrl(url) || hasChatSubframe(wc)) return wc;
  }
  try {
    const tabWcs = require('./tabs').allWebContents?.() || [];
    for (const tabWc of tabWcs) {
      if (!tabWc || tabWc.isDestroyed()) continue;
      const url = tabWc.getURL() || '';
      if (isChatPageUrl(url) || hasChatSubframe(tabWc)) return tabWc;
    }
  } catch {
    /* tabs ещё не инициализирован */
  }
  return null;
}

function collectEligibleFrames(wc) {
  const main = wc.mainFrame;
  if (!main) return [];
  const mainOrigin = main.origin || '';
  let all = [main];
  try {
    if (Array.isArray(main.framesInSubtree) && main.framesInSubtree.length) {
      all = main.framesInSubtree;
    }
  } catch {
    all = [main];
  }
  const seen = new Set();
  const out = [];
  for (const frame of all) {
    if (!frame || seen.has(frame) || frame.isDestroyed?.()) continue;
    seen.add(frame);
    if (frame === main) {
      out.push(frame);
      continue;
    }
    const fUrl = frame.url || '';
    if (fUrl.startsWith('about:') || isTikTokUrl(fUrl) || frame.origin === mainOrigin) {
      out.push(frame);
    }
  }
  return out;
}

async function diagnose() {
  const wc = resolveChatWebContents();
  if (!wc) {
    toast('Откройте диалог в «Сообщениях» TikTok и выберите собеседника');
    return { ok: false, error: 'not-chat' };
  }

  const frames = collectEligibleFrames(wc);
  const diagExpr =
    'window.__octoChatEnhance && typeof window.__octoChatEnhance.diagnoseStreaks === "function" ? window.__octoChatEnhance.diagnoseStreaks() : null';

  // У всех фреймов общий срок, но медленный iframe не отменяет готовые ответы.
  const timeout = Symbol('timeout');
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve(timeout), DIAG_TIMEOUT_MS);
    timer.unref?.();
  });
  let framesFailed = 0;
  const frameReports = await Promise.all(
    frames.map(async (frame) => {
      try {
        return await Promise.race([frame.executeJavaScript(diagExpr, false), deadline]);
      } catch {
        framesFailed += 1;
        return null;
      }
    }),
  );
  clearTimeout(timer);
  const framesTimedOut = frameReports.filter((r) => r === timeout).length;
  const valid = frameReports.filter((r) => r && typeof r === 'object');
  const extKeys = new Set();
  const convKeys = new Set();
  const convExtKeys = new Set();
  const reactConvExtKeys = new Set();
  const imKeys = new Set();
  const idbNames = new Set();
  const idbStores = new Set();
  const mmMsgTypes = new Set();
  const lsKeys = new Set();
  const statusSubTypes = new Set();
  const tipShapes = [];
  const seenTipSigs = new Set();
  const samples = [];
  const seenSampleSigs = new Set();
  let hasBytedIM = false;
  let bytedIMSource = 'none';
  let convListSource = 'none';
  let convSampleMeta = null;
  let idbCount = 0;
  let idbConvCount = 0;
  let conversationCount = 0;
  let mmMsgCount = 0;
  let mmReportedCount = 0;
  let matchedRows = 0;
  let lastError = framesTimedOut ? 'FrameTimeout' : framesFailed ? 'FrameError' : '';
  if (!valid.length && !lastError) lastError = 'NoChatObserver';
  let streakTipCount = 0;
  let streakTipChats = 0;
  let extractedCount = 0;

  for (const r of valid) {
    if (r.hasBytedIM) hasBytedIM = true;
    if (bytedIMSource === 'none' && r.bytedIMSource && r.bytedIMSource !== 'none') {
      bytedIMSource = r.bytedIMSource;
    }
    if (convListSource === 'none' && r.convListSource && r.convListSource !== 'none') {
      convListSource = r.convListSource;
    }
    if (
      r.convSampleMeta &&
      typeof r.convSampleMeta === 'object' &&
      (!convSampleMeta || (!convSampleMeta.hasCoreInfo && r.convSampleMeta.hasCoreInfo))
    ) {
      convSampleMeta = r.convSampleMeta;
    }
    idbCount = Math.max(idbCount, Number(r.idbCount) || 0);
    if (Array.isArray(r.idbNames)) {
      for (const n of r.idbNames) idbNames.add(n);
    }
    if (Array.isArray(r.idbStores)) {
      for (const n of r.idbStores) idbStores.add(n);
    }
    idbConvCount = Math.max(idbConvCount, Number(r.idbConvCount) || 0);
    conversationCount = Math.max(conversationCount, Number(r.conversationCount) || 0);
    mmMsgCount = Math.max(mmMsgCount, Number(r.mmMsgCount) || 0);
    mmReportedCount = Math.max(mmReportedCount, Number(r.mmReportedCount) || 0);
    matchedRows += Math.max(0, Number(r.matchedRows) || 0);
    if (!lastError && typeof r.lastError === 'string' && r.lastError) {
      lastError = r.lastError;
    }
    extractedCount = Math.max(extractedCount, Number(r.extractedCount) || 0);
    streakTipCount += Math.max(0, Number(r.streakTipCount) || 0);
    streakTipChats = Math.max(streakTipChats, Number(r.streakTipChats) || 0);
    if (Array.isArray(r.streakExtKeys)) {
      for (const k of r.streakExtKeys) extKeys.add(k);
    }
    if (Array.isArray(r.imKeys)) {
      for (const k of r.imKeys) imKeys.add(k);
    }
    if (Array.isArray(r.convKeys)) {
      for (const k of r.convKeys) convKeys.add(k);
    }
    if (Array.isArray(r.convExtKeys)) {
      for (const k of r.convExtKeys) convExtKeys.add(k);
    }
    if (Array.isArray(r.reactConvExtKeys)) {
      for (const k of r.reactConvExtKeys) reactConvExtKeys.add(k);
    }
    if (Array.isArray(r.mmMsgTypes)) {
      for (const k of r.mmMsgTypes) mmMsgTypes.add(k);
    }
    if (Array.isArray(r.lsKeys)) {
      for (const k of r.lsKeys) lsKeys.add(k);
    }
    if (Array.isArray(r.statusSubTypes)) {
      for (const n of r.statusSubTypes) statusSubTypes.add(n);
    }
    if (Array.isArray(r.tipShapes)) {
      for (const s of r.tipShapes) {
        const sig = JSON.stringify(s);
        if (!seenTipSigs.has(sig)) {
          seenTipSigs.add(sig);
          addTipShape(tipShapes, s);
        }
      }
    }
    if (Array.isArray(r.samples)) {
      for (const s of r.samples) {
        const sig = `${s?.counter}:${s?.level}:${s?.active}:${s?.source}:${s?.usersCount}`;
        if (!seenSampleSigs.has(sig) && samples.length < 10) {
          seenSampleSigs.add(sig);
          samples.push(s);
        }
      }
    }
  }

  const rows = require('./chat-bridge').getSnapshot().conversations || [];
  const activeRows = rows.filter((c) => c.streak?.active);
  const report = sanitizeDiagnosticReport({
    framesScanned: valid.length,
    framesTimedOut,
    framesFailed,
    hasBytedIM,
    bytedIMSource,
    convListSource,
    convSampleMeta,
    idbCount,
    idbNames: Array.from(idbNames),
    idbStores: Array.from(idbStores),
    idbConvCount,
    conversationCount,
    mmMsgCount,
    mmReportedCount,
    mmMsgTypes: Array.from(mmMsgTypes),
    lsKeys: Array.from(lsKeys),
    matchedRows,
    header: summarizeHeader(valid),
    lastError,
    imKeys: Array.from(imKeys),
    convKeys: Array.from(convKeys),
    convExtKeys: Array.from(convExtKeys),
    reactConvExtKeys: Array.from(reactConvExtKeys),
    statusSubTypes: Array.from(statusSubTypes),
    streakExtKeys: Array.from(extKeys),
    streakTipCount,
    streakTipChats,
    ...summarizeLive(valid),
    extractedCount,
    freshExtractedCount: Math.max(0, ...valid.map((r) => Number(r.freshExtractedCount) || 0)),
    staleRejected: valid.reduce((n, r) => n + (Number(r.staleRejected) || 0), 0),
    idbPending: valid.some((r) => r.idbPending),
    mmPending: valid.some((r) => r.mmPending),
    matchedByConv: activeRows.filter((c) => c.streakMatch === 'conversation').length,
    matchedByPeer: activeRows.filter((c) => c.streakMatch === 'peer').length,
    unmatchedActive: (ctx.streaks?.count || 0) - activeRows.length,
    tipShapes,
    samples,
    cachedCount: records.size,
    activeCount: ctx.streaks?.count || 0,
  });

  logger.info('streaks', 'diagnose', report);
  let suffix = 'Отчёт скопирован в буфер';
  try {
    clipboard.writeText(JSON.stringify(report, null, 2));
  } catch {
    suffix = 'Не удалось скопировать отчёт';
  }

  // extractedCount включает и завершённые серии. Активные считаем после слияния.
  let result = 'веб-чат ещё не передал счётчики серий';
  if (report.activeCount) result = `активных серий — ${report.activeCount}`;
  else if (report.extractedCount || report.cachedCount) result = 'активные серии не подтверждены';
  else if (report.mmPending) result = 'проверка истории ещё идёт';
  else if (report.streakTipCount) result = 'есть уведомления о сериях, но нет текущих счётчиков';
  else if (!report.hasBytedIM || !report.conversationCount) result = 'данные чата ещё не загружены';
  const issue = /Timeout/.test(lastError) ? 'истекло время ожидания' : 'неполная проверка';
  const status = lastError ? (valid.length ? `${result}, ${issue}` : issue) : result;
  toast(`Огоньки: ${status}. ${suffix}`);
  return { ok: true, report };
}

module.exports = {
  init,
  getBridgeToken,
  getBridgeTokenForSender,
  getSnapshot,
  getInboxSync: () => inboxSync,
  diagnose,
  mergePayload,
  isAuthorizedSender,
};
