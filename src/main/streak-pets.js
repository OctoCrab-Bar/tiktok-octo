'use strict';

/**
 * Хранилище состояния Серийчика, полученного из веб-сессии BytedIM.
 *
 * Работает параллельно с обычными огоньками (`streaks.js`) и не меняет их
 * данные. Сохраняет только служебные поля: статус, опыт, уровни, задания,
 * имя, версию и время события. Содержимое переписки не хранится.
 */

const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { app, ipcMain, session } = require('electron');

const { ctx } = require('./app-context');
const { PARTITION } = require('./shared');
const streaks = require('./streaks');
const { createStreakPetCodec } = require('./streak-pet-core');
const logger = require('./logger');

const {
  mergePetRecord,
  isInactivePet,
  normalizeVersion,
  petRecordFromApiValue,
  validatePetName,
  normalizeAccessoriesResponse,
  normalizeAccessoryTransform,
  buildUpdateOutfitBody,
  normalizeLevelInfo,
} = createStreakPetCodec();

const FILE_NAME = 'streak-pets.json';
const MAX_RECORDS = 300;

const records = new Map();
let ipcInstalled = false;
let initialized = false;
let lastSelfUid = '';

function filePath() {
  return path.join(app.getPath('userData'), FILE_NAME);
}

function recordKey(rec) {
  if (!rec?.conversationId) return '';
  return `conv:${rec.conversationId}`;
}

function normalizeOutfit(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const unlocked = raw.unlocked === true;
  const equipped = (Array.isArray(raw.equipped) ? raw.equipped : [])
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .map((n) => Math.trunc(n))
    .slice(0, 16);
  const tabs = Number.isFinite(Number(raw.tabs)) ? Math.max(0, Math.trunc(Number(raw.tabs))) : 0;
  if (!unlocked && !equipped.length && !tabs) return null;
  const out = { unlocked, equipped, tabs };
  if (Array.isArray(raw.items)) {
    const items = [];
    for (const item of raw.items) {
      const id = Number(item?.id);
      if (!Number.isFinite(id) || id <= 0) continue;
      items.push({
        id: Math.trunc(id),
        slot: Number(item?.slot) || 0,
        order: Number(item?.order) || 0,
        name: String(item?.name || '').slice(0, 48),
        transform: normalizeAccessoryTransform(item?.transform),
      });
      if (items.length >= 16) break;
    }
    if (items.length) out.items = items;
  }
  const max = Number(raw.max);
  if (Number.isFinite(max) && max > 0) out.max = Math.trunc(max);
  return out;
}

function normalizeStored(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const conversationId = String(raw.conversationId || '')
    .trim()
    .slice(0, 160);
  if (!conversationId) return null;
  const status = raw.status == null ? null : Number(raw.status);
  const substatus = raw.substatus == null ? null : Number(raw.substatus);
  const exp = raw.experiencePoints == null ? null : Number(raw.experiencePoints);
  if (status == null && substatus == null && exp == null && !raw.name && !raw.tasks?.length) {
    return null;
  }
  const thresholds = Array.isArray(raw.expForLevel)
    ? raw.expForLevel
        .map((n) => Number(n))
        .filter(Number.isFinite)
        .slice(0, 40)
    : [];
  const levelInfo = normalizeLevelInfo(raw.levelInfo);
  let level = 0;
  if (Number.isFinite(exp)) {
    if (levelInfo) {
      for (const entry of levelInfo.levels) {
        if (entry.experience <= exp) level = Math.max(level, entry.level);
      }
      if (!level) level = 1;
      level -= 1;
    } else {
      for (const t of thresholds) if (t <= exp) level += 1;
    }
  }
  const tasks = (Array.isArray(raw.tasks) ? raw.tasks : []).slice(0, 30).map((task) => ({
    taskId: task.taskId == null ? null : Number(task.taskId),
    description: String(task.description || '').slice(0, 200),
    rewardPoints: task.rewardPoints == null ? null : Number(task.rewardPoints),
    completed: task.completed == null ? null : Boolean(task.completed),
    type: task.type == null ? null : Number(task.type),
    order: task.order == null ? null : Number(task.order),
  }));
  return {
    conversationId,
    status: Number.isFinite(status) ? status : null,
    substatus: Number.isFinite(substatus) ? substatus : null,
    experiencePoints: Number.isFinite(exp) ? exp : null,
    expForLevel: thresholds,
    level: level + (Number.isFinite(exp) ? 1 : 0),
    name: String(raw.name || '').slice(0, 64),
    inviterUid: String(raw.inviterUid || '').slice(0, 64),
    hatchingTimestamp: Number(raw.hatchingTimestamp) || 0,
    tasks,
    serverDataVersion: normalizeVersion(raw.serverDataVersion),
    eventAt: Number(raw.eventAt) || 0,
    updatedAt: Number(raw.updatedAt) || Date.now(),
    source: String(raw.source || 'im').slice(0, 32),
    actions: (Array.isArray(raw.actions) ? raw.actions : []).filter(Number.isFinite).slice(0, 16),
    isRefresh: Boolean(raw.isRefresh),
    outfit: normalizeOutfit(raw.outfit),
    levelInfo,
  };
}

function readFromDisk() {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath(), 'utf8'));
    const list = Array.isArray(raw?.items) ? raw.items : [];
    if (raw?.selfUid) lastSelfUid = String(raw.selfUid);
    for (const item of list) {
      const rec = normalizeStored(item);
      if (!rec) continue;
      const key = recordKey(rec);
      if (key) records.set(key, rec);
    }
  } catch {
    /* файл ещё не создан или повреждён */
  }
}

function writeToDisk() {
  try {
    payloadToDisk(lastSelfUid);
  } catch {
    /* диск недоступен — работаем в памяти */
  }
}

function payloadToDisk(selfUid) {
  const items = Array.from(records.values());
  const target = filePath();
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, selfUid, items, savedAt: Date.now() }), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmp, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch {
    /* Windows не поддерживает chmod */
  }
}

function trimToLimit() {
  if (records.size <= MAX_RECORDS) return;
  const sorted = Array.from(records.entries()).sort(
    (a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0),
  );
  records.clear();
  for (const [key, value] of sorted.slice(0, MAX_RECORDS)) records.set(key, value);
}

function syncContext() {
  const items = Array.from(records.values()).sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
  );
  ctx.streakPets = {
    count: items.filter((p) => !isInactivePet(p)).length,
    items: items.slice(0, 200).map((rec) => ({ ...rec })),
  };
}

function notifyBridge() {
  try {
    require('./chat-bridge').notifyAuxChanged?.();
  } catch {
    /* мост ещё не готов */
  }
}

function applyIncoming(incoming) {
  if (!incoming) return false;
  const key = recordKey(incoming);
  if (!key) return false;
  const prev = records.get(key);
  const merged = mergePetRecord(prev, incoming);
  if (!merged) return false;
  if (JSON.stringify(merged) === JSON.stringify(prev || null)) return false;
  records.set(key, merged);
  return true;
}

function persistChanged() {
  trimToLimit();
  writeToDisk();
  syncContext();
  notifyBridge();
}

function mergePayload(payload) {
  if (!payload || !Array.isArray(payload.items)) return false;
  const selfUid = String(payload.selfUid || '');
  if (selfUid) lastSelfUid = selfUid;
  let changed = false;
  const touched = [];
  for (const raw of payload.items) {
    if (!raw || !raw.conversationId) continue;
    const incoming = normalizeStored(raw);
    if (!incoming) continue;
    if (applyIncoming(incoming)) {
      changed = true;
      touched.push(incoming.conversationId);
    }
  }
  if (changed) {
    persistChanged();
    logger.throttled('streak-pet-update', 5000, 'INFO', 'streak-pets', 'updated', {
      count: ctx.streakPets.count,
      total: records.size,
    });
    for (const conversationId of touched) queuePetRefresh(conversationId);
  }
  return changed;
}

// Полное состояние питомца веб-сессии не отдаёт (ни событиями, ни историей),
// но его возвращает мобильный GET /tiktok/v1/im/streaks/info при куках сессии
// и scene=pet_panel (проверено на живом профиле). Подписи устройства запрос
// не требует — достаточно кук tiktok.com из сессии Octo.
const PET_API_URL = 'https://api19-normal.tiktokv.com/tiktok/v1/im/streaks/info';
const PET_API_UA =
  'Dalvik/2.1.0 (Linux; U; Android 13; en_US; Pixel 7 Build/TQ2A.230505.002) com.zhiliaoapp.musically/2024600010';
const API_MIN_INTERVAL_MS = 30000;
const API_PERIOD_MS = 15 * 60 * 1000;
const lastApiFetch = new Map();
let apiSweeping = false;
let apiTimer = null;

async function buildCookieHeader() {
  try {
    const ses = session.fromPartition(require('./profiles').activePartition() || PARTITION);
    const list = await ses.cookies.get({});
    const relevant = list.filter(
      (c) => String(c.domain || '').includes('tiktok.com') && c.name && c.value,
    );
    if (!relevant.length) return '';
    return relevant.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return '';
  }
}

function fetchPetJson(url, cookieHeader) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    try {
      const req = https.get(
        url,
        {
          headers: { Cookie: cookieHeader, 'User-Agent': PET_API_UA, Accept: 'application/json' },
          timeout: 15000,
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            data += chunk;
            if (data.length > 512 * 1024) req.destroy();
          });
          res.on('end', () => {
            try {
              done(JSON.parse(data));
            } catch {
              done(null);
            }
          });
        },
      );
      req.on('timeout', () => req.destroy());
      req.on('error', () => done(null));
    } catch {
      done(null);
    }
  });
}

function targetFor(conversationId, peerUidHint) {
  const convId = String(conversationId || '').trim();
  if (!convId) return null;
  const parts = convId.split(':');
  let peer = String(peerUidHint || '').trim();
  if (!peer) {
    peer = parts.filter((part, i) => i >= 2 && part && part !== lastSelfUid).pop() || '';
  }
  return {
    conversationId: convId,
    peerUid: peer,
    conversationType: /^\d+$/.test(parts[1] || '') ? parts[1] : '1',
  };
}

function collectApiTargets() {
  const map = new Map();
  const add = (conversationId, peerUid) => {
    const target = targetFor(conversationId, peerUid);
    if (target && target.peerUid) map.set(`conv:${target.conversationId}`, target);
  };
  try {
    for (const rec of streaks.getSnapshot()) add(rec.conversationId, rec.peerUid);
  } catch {
    /* список серий ещё не готов */
  }
  for (const rec of records.values()) add(rec.conversationId, rec.peerUid);
  return Array.from(map.values());
}

async function fetchPetForTarget(target, cookieHeader) {
  const key = `conv:${target.conversationId}`;
  const prev = records.get(key);
  const params = new URLSearchParams({
    peer_user_id: target.peerUid,
    scene: 'pet_panel',
    conversation_id: target.conversationId,
    conversation_type: target.conversationType,
    server_data_version: prev?.serverDataVersion || '0',
    push_data_version: '0',
  });
  const json = await fetchPetJson(`${PET_API_URL}?${params.toString()}`, cookieHeader);
  lastApiFetch.set(key, Date.now());
  if (!json || json.status_code !== 0) return false;
  const incoming = petRecordFromApiValue(json.pet_value, {
    conversationId: target.conversationId,
    eventAt: Date.now(),
  });
  if (!incoming) return false;
  const normalized = normalizeStored(incoming);
  if (!normalized) return false;
  if (isInactivePet(normalized) && !prev) return false;
  return applyIncoming(normalized);
}

async function refreshAllPets() {
  if (apiSweeping) return false;
  apiSweeping = true;
  try {
    const cookieHeader = await buildCookieHeader();
    if (!cookieHeader) return false;
    let changed = false;
    for (const target of collectApiTargets()) {
      if (await fetchPetForTarget(target, cookieHeader)) changed = true;
    }
    if (changed) {
      persistChanged();
      logger.throttled('streak-pet-api', 5000, 'INFO', 'streak-pets', 'api sync', {
        count: ctx.streakPets.count,
        total: records.size,
      });
    }
    return changed;
  } catch {
    return false;
  } finally {
    apiSweeping = false;
  }
}

function queuePetRefresh(conversationId) {
  const key = `conv:${conversationId}`;
  if (Date.now() - (lastApiFetch.get(key) || 0) < API_MIN_INTERVAL_MS) return;
  const target = targetFor(conversationId, records.get(key)?.peerUid);
  if (!target || !target.peerUid) return;
  lastApiFetch.set(key, Date.now());
  (async () => {
    const cookieHeader = await buildCookieHeader();
    if (!cookieHeader) return;
    if (await fetchPetForTarget(target, cookieHeader)) {
      persistChanged();
      logger.throttled('streak-pet-api-one', 5000, 'INFO', 'streak-pets', 'api sync one', {
        count: ctx.streakPets.count,
        total: records.size,
      });
    }
  })().catch(() => {});
}

const PET_UPDATE_PATH = '/tiktok/v1/im/streaks/pet/update';

function postPetForm(formPath, params, cookieHeader) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    try {
      const body = new URLSearchParams(params).toString();
      const req = https.request(
        {
          hostname: 'api19-normal.tiktokv.com',
          path: formPath,
          method: 'POST',
          headers: {
            Cookie: cookieHeader,
            'User-Agent': PET_API_UA,
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
            'Content-Length': Buffer.byteLength(body),
          },
          timeout: 15000,
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            data += chunk;
            if (data.length > 512 * 1024) req.destroy();
          });
          res.on('end', () => {
            try {
              done(JSON.parse(data));
            } catch {
              done(null);
            }
          });
        },
      );
      req.on('timeout', () => req.destroy());
      req.on('error', () => done(null));
      req.end(body);
    } catch {
      done(null);
    }
  });
}

// Переименование питомца через POST /pet/update (как на Android, C06CE).
// Имя питомца намеренно не попадает в логи.
async function renamePet(conversationId, rawName) {
  const check = validatePetName(rawName);
  if (!check.ok) return { ok: false, error: check.error };
  const convId = String(conversationId || '').trim();
  if (!convId) return { ok: false, error: 'no-conversation' };
  const prev = records.get(`conv:${convId}`);
  const target = targetFor(convId, prev?.peerUid);
  if (!target || !target.peerUid) return { ok: false, error: 'no-peer' };
  const cookieHeader = await buildCookieHeader();
  if (!cookieHeader) return { ok: false, error: 'no-session' };
  const json = await postPetForm(
    PET_UPDATE_PATH,
    {
      peer_user_id: target.peerUid,
      pet_name: check.name,
      conversation_id: target.conversationId,
      conversation_type: target.conversationType,
    },
    cookieHeader,
  );
  if (!json || json.status_code !== 0) return { ok: false, error: 'server' };
  const incoming = petRecordFromApiValue(json.pet_value, {
    conversationId: target.conversationId,
    eventAt: Date.now(),
  });
  const normalized = incoming ? normalizeStored(incoming) : null;
  if (normalized && applyIncoming(normalized)) {
    lastApiFetch.set(`conv:${target.conversationId}`, Date.now());
    persistChanged();
  } else {
    queuePetRefresh(target.conversationId);
  }
  logger.throttled('streak-pet-rename', 5000, 'INFO', 'streak-pets', 'renamed');
  return { ok: true };
}

const PET_API_HOST = 'https://api19-normal.tiktokv.com';
const PET_ACCESSORIES_PATH = '/tiktok/v1/im/streaks/pet/accessories';
const PET_OUTFITS_PATH = '/tiktok/v1/im/streaks/pet/outfits';
const PET_INFO_UPDATE_PATH = '/tiktok/v1/im/streaks/pet/info/update';

// GET каталога гардероба (как fetchPetJson, но произвольный путь API).
async function getPetJson(formPath, params, cookieHeader) {
  const qs = new URLSearchParams(params).toString();
  return fetchPetJson(`${PET_API_HOST}${formPath}?${qs}`, cookieHeader);
}

function resolveTarget(conversationId) {
  const convId = String(conversationId || '').trim();
  if (!convId) return { error: 'no-conversation' };
  const prev = records.get(`conv:${convId}`);
  const target = targetFor(convId, prev?.peerUid);
  if (!target || !target.peerUid) return { error: 'no-peer' };
  return { convId, target };
}

// Каталог вещей и текущий наряд диалога для редактора гардероба.
async function getPetWardrobe(conversationId) {
  const resolved = resolveTarget(conversationId);
  if (resolved.error) return { ok: false, error: resolved.error };
  const { target } = resolved;
  const cookieHeader = await buildCookieHeader();
  if (!cookieHeader) return { ok: false, error: 'no-session' };
  const base = {
    conversation_id: target.conversationId,
    conversation_type: target.conversationType,
  };
  const [accJson, outfitsJson] = await Promise.all([
    getPetJson(PET_ACCESSORIES_PATH, { ...base, tabs: '1,2,3,4,5,6,7' }, cookieHeader),
    getPetJson(PET_OUTFITS_PATH, { ...base, list_scope: '0' }, cookieHeader),
  ]);
  if (!accJson || accJson.status_code !== 0) return { ok: false, error: 'server' };
  const tabs = normalizeAccessoriesResponse(accJson);
  let currentOutfit = null;
  const outfits = outfitsJson && Array.isArray(outfitsJson.outfits) ? outfitsJson.outfits : [];
  // Пустой наряд сервер отдаёт без equipped_accessories (только appearance_level).
  const first = outfits.find((o) => o && typeof o === 'object');
  if (first) {
    currentOutfit = {
      appearance_level: first.appearance_level ?? 0,
      equipped_accessories: Array.isArray(first.equipped_accessories)
        ? first.equipped_accessories
        : [],
    };
  }
  logger.throttled('streak-pet-wardrobe', 5000, 'INFO', 'streak-pets', 'wardrobe loaded', {
    tabs: tabs.length,
  });
  return { ok: true, tabs, currentOutfit };
}

// Смена наряда: info/update, сцена 3 (как Lynx-панель питомца).
async function setPetOutfit(conversationId, equipped, appearanceLevel) {
  const resolved = resolveTarget(conversationId);
  if (resolved.error) return { ok: false, error: resolved.error };
  const { target } = resolved;
  const cookieHeader = await buildCookieHeader();
  if (!cookieHeader) return { ok: false, error: 'no-session' };
  const outfitBody = buildUpdateOutfitBody(equipped, appearanceLevel);
  const json = await postPetForm(
    PET_INFO_UPDATE_PATH,
    {
      peer_user_id: target.peerUid,
      scene_id: '3',
      scene_request_body: outfitBody,
      conversation_id: target.conversationId,
      conversation_type: target.conversationType,
    },
    cookieHeader,
  );
  if (!json || json.status_code !== 0) return { ok: false, error: 'server' };
  const incoming = petRecordFromApiValue(json.pet_value, {
    conversationId: target.conversationId,
    eventAt: Date.now(),
  });
  const normalized = incoming ? normalizeStored(incoming) : null;
  if (normalized && applyIncoming(normalized)) {
    lastApiFetch.set(`conv:${target.conversationId}`, Date.now());
    persistChanged();
  } else {
    queuePetRefresh(target.conversationId);
  }
  logger.throttled('streak-pet-outfit', 5000, 'INFO', 'streak-pets', 'outfit updated');
  return { ok: true };
}

function installIpc() {
  if (ipcInstalled) return;
  ipcInstalled = true;
  ipcMain.on('octo:streak-pet-update', (event, payload) => {
    if (!streaks.isAuthorizedSender(event.sender)) return;
    mergePayload(payload);
  });
}

function init() {
  if (initialized) return;
  initialized = true;
  installIpc();
  readFromDisk();
  syncContext();
  const kick = setTimeout(() => {
    refreshAllPets();
  }, 8000);
  kick.unref?.();
  apiTimer = setInterval(() => {
    refreshAllPets();
  }, API_PERIOD_MS);
  apiTimer.unref?.();
  const taskTimer = setInterval(() => {
    for (const rec of records.values()) {
      if (rec.status === 2 && Array.isArray(rec.tasks) && rec.tasks.some((t) => !t.completed)) {
        queuePetRefresh(rec.conversationId);
      }
    }
  }, 60 * 1000);
  taskTimer.unref?.();
}

function getSnapshot() {
  return Array.from(records.values()).map((rec) => ({ ...rec }));
}

function getSelfUid() {
  return lastSelfUid;
}

module.exports = {
  init,
  getSnapshot,
  getSelfUid,
  mergePayload,
  normalizeStored,
  refreshAllPets,
  refreshPetInfo: (conversationId) => queuePetRefresh(conversationId),
  renamePet,
  getPetWardrobe,
  setPetOutfit,
};
