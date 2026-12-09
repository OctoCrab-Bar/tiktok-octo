'use strict';

/**
 * Наблюдатель и кэш огоньков (DM Streaks).
 *
 * Работает строго read-only: не делает сетевых запросов к приватному API
 * TikTok и не считает дни «от себя». Сохраняет только данные серий, которые
 * сервер TikTok сам передал в открытую веб-сессию.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app, clipboard, ipcMain } = require('electron');

const { ctx, pushState, toast } = require('./app-context');
const { isTikTokUrl } = require('./shared');
const {
  computeStreakStatus,
  extractPeerUid,
  extractStreakFromObject,
  sanitizeDiagnosticReport,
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

  const counter = Math.max(0, Math.round(Number(raw.counter) || 0));
  const level = Math.max(0, Math.round(Number(raw.level) || 0));
  const startedAt = Number(raw.startedAt) || 0;
  const restorableBefore = Number(raw.restorableBefore) || 0;
  const remainRestore = Math.max(0, Math.round(Number(raw.remainRestore) || 0));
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
    level,
    startedAt,
    restorableBefore,
    remainRestore,
    users,
    tzOffset,
    cmdType,
    active,
    source: String(raw.source || 'im').slice(0, 32),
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
    items: list.slice(0, 200),
  };
}

function syncContext() {
  ctx.streaks = buildStateSummary(lastSelfUid);
}

function readFromDisk() {
  records.clear();
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath(), 'utf8'));
    const list = Array.isArray(parsed?.items) ? parsed.items : [];
    for (const raw of list) {
      const rec = normalizeStoredRecord(raw);
      const key = recordKey(rec);
      if (key) records.set(key, rec);
    }
    trimToLimit();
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
      JSON.stringify({ version: 1, items: Array.from(records.values()) }, null, 2),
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
  for (const raw of rawList) {
    const candidate =
      raw && typeof raw === 'object' && ('counter' in raw || 'active' in raw)
        ? normalizeStoredRecord(raw, lastSelfUid)
        : extractStreakFromObject(raw, raw?.conversationId, lastSelfUid);
    const rec = normalizeStoredRecord(candidate, lastSelfUid);
    const key = recordKey(rec);
    if (!key) continue;

    const prev = records.get(key);
    if (prev && (prev.updatedAt || 0) > (rec.updatedAt || 0) && rec.cmdType !== 2) {
      continue;
    }
    if (
      !prev ||
      prev.counter !== rec.counter ||
      prev.level !== rec.level ||
      prev.active !== rec.active ||
      prev.cmdType !== rec.cmdType ||
      prev.peerUid !== rec.peerUid ||
      JSON.stringify(prev.users) !== JSON.stringify(rec.users)
    ) {
      changed = true;
    }
    records.set(key, rec);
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
  return Boolean(
    sender && (sender === ctx.view?.webContents || sender === ctx.chatView?.webContents),
  );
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
  if (ctx.chatOpen && ctx.chatView && !ctx.chatView.webContents.isDestroyed()) {
    return ctx.chatView.webContents;
  }
  const wc = ctx.view && !ctx.view.webContents.isDestroyed() ? ctx.view.webContents : null;
  if (!wc) return null;
  const { isChatPageUrl, hasChatSubframe } = require('./chat-enhancements');
  const url = wc.getURL() || '';
  if (isChatPageUrl(url) || hasChatSubframe(wc)) return wc;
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

  let frameReports = [];
  try {
    frameReports = await Promise.race([
      Promise.all(
        frames.map((frame) => frame.executeJavaScript(diagExpr, false).catch(() => null)),
      ),
      new Promise((resolve) => setTimeout(() => resolve([]), DIAG_TIMEOUT_MS).unref?.()),
    ]);
  } catch (err) {
    logger.warn('streaks', 'diagnose execute failed', err?.message);
  }

  const valid = (Array.isArray(frameReports) ? frameReports : []).filter(
    (r) => r && typeof r === 'object',
  );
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
  let lastError = '';
  let streakTipCount = 0;
  let livePacketsSeen = 0;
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
    livePacketsSeen += Math.max(0, Number(r.livePacketsSeen) || 0);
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
        if (!seenTipSigs.has(sig) && tipShapes.length < 8) {
          seenTipSigs.add(sig);
          tipShapes.push(s);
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

  const report = sanitizeDiagnosticReport({
    framesScanned: valid.length,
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
    lastError,
    imKeys: Array.from(imKeys),
    convKeys: Array.from(convKeys),
    convExtKeys: Array.from(convExtKeys),
    reactConvExtKeys: Array.from(reactConvExtKeys),
    statusSubTypes: Array.from(statusSubTypes),
    streakExtKeys: Array.from(extKeys),
    streakTipCount,
    livePacketsSeen,
    extractedCount,
    tipShapes,
    samples,
    cachedCount: records.size,
    activeCount: ctx.streaks?.count || 0,
  });

  logger.info('streaks', 'diagnose', report);
  try {
    clipboard.writeText(JSON.stringify(report, null, 2));
  } catch {
    /* буфер обмена недоступен */
  }

  const found = Math.max(report.activeCount, report.extractedCount);
  if (found > 0) {
    toast(`Огоньки: найдено ${found}. Отчёт скопирован в буфер`);
  } else {
    toast('Огоньки: сервер не передал данные серий. Отчёт скопирован в буфер');
  }
  return { ok: true, report };
}

module.exports = {
  init,
  getBridgeToken,
  getBridgeTokenForSender,
  getSnapshot,
  diagnose,
  mergePayload,
};
