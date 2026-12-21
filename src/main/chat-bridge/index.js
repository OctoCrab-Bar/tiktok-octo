'use strict';

/**
 * Мост между веб-движком TikTok Messages (`ctx.chatView`, включая вложенный
 * iframe Business Suite) и кастомным интерфейсом чата (`ctx.customChatView`).
 *
 * Также поднимает прокси-протокол `octo-chat-media://` для безопасной загрузки
 * медиа из CDN TikTok с cookies и Referer текущей сессии.
 */

const crypto = require('node:crypto');
const { app, ipcMain, net, protocol, session } = require('electron');
const { ctx } = require('../app-context');
const { isTikTokUrl, PARTITION } = require('../shared');
const {
  createChatBridgeCore,
  collectConversations,
  isAllowedMediaUrl,
} = require('../chat-bridge-core');
const { indexChatModels } = require('../chat-models');
const fs = require('node:fs');
const path = require('node:path');
const logger = require('../logger');

const BRIDGE_RUNTIME_SRC = [
  '01-dom-profiles.js',
  '02-im-discovery.js',
  '03-snapshot.js',
  '04-composer.js',
]
  .map((file) => fs.readFileSync(path.join(__dirname, 'runtime', file), 'utf8'))
  .join('\n');
const { CHAT_MEDIA_SCHEME_PRIVILEGE: SCHEME_PRIVILEGE } = require('../schemes');

const SCHEME = 'octo-chat-media';

const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
const MEDIA_CACHE_MAX = 120;
const MEDIA_CACHE_TTL_MS = 10 * 60 * 1000;
const MEDIA_CACHE_ITEM_MAX_BYTES = 256 * 1024;
const DIRTY_PREFIX = 'OCTO_CHAT_DIRTY';
const POLL_INTERVAL_MS = 1200;
const LOADING_POLL_MS = 220;
const FRAME_EVAL_TIMEOUT_MS = 2500;
const SNAPSHOT_CACHE_MAX_CONVS = 80;
const SNAPSHOT_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const bridgeToken = crypto.randomBytes(16).toString('hex');

let ipcInstalled = false;
let protocolInstalled = false;
const attachedWcs = new WeakSet();
const inflightInjects = new WeakMap();
const mediaCache = new Map();
const profileCache = new Map();
const PROFILE_CACHE_MAX = 1000;
let cachedBridgeScript = '';
let cachedBridgeScriptKey = '';

let pollTimer = null;
let dirtyDebounceTimer = null;
let prewarmStopTimer = null;
let prewarming = false;
let pollInFlight = false;
let activeBridgeFrame = null;
let lastPushedSig = '';
let prevLoggedStatus = '';
let prevLoggedConvHas = false;
let prevLoggedHasIm = false;
let pendingSelectTarget = null;
let pendingSelectAt = 0;
let pendingNewChatTarget = null;
let pendingNewChatAt = 0;
let pendingNewChatUrlTried = false;
let pendingNewChatUiTried = false;

const NEW_CHAT_PENDING_TTL_MS = 25000;

function normalizeTargetUser(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const uidRaw = String(raw.uid || raw.peerUid || raw.userId || '').trim();
  const uid = /^\d{5,24}$/.test(uidRaw) ? uidRaw : '';
  const secUidRaw = String(raw.secUid || raw.sec_uid || '').trim();
  const secUid = /^[A-Za-z0-9_-]{8,256}$/.test(secUidRaw) ? secUidRaw : '';
  const handleRaw = String(raw.handle || raw.uniqueId || raw.username || '')
    .trim()
    .replace(/^@+/, '');
  const handle = /^[A-Za-z0-9._-]{1,64}$/.test(handleRaw) ? handleRaw : '';
  const nickname = String(raw.nickname || raw.title || '')
    .trim()
    .slice(0, 120);
  const avatarRaw = String(raw.avatarUrl || '').trim();
  const avatarUrl =
    avatarRaw &&
    /^https:\/\//i.test(avatarRaw) &&
    isAllowedMediaUrl(avatarRaw, process.env.OCTO_E2E === '1')
      ? avatarRaw.slice(0, 512)
      : '';
  const conversationId = String(raw.conversationId || raw.id || '')
    .trim()
    .slice(0, 160);
  if (!uid && !secUid && !handle && !nickname && !conversationId) return null;
  return { uid, secUid, handle, nickname, avatarUrl, conversationId };
}

function targetMatchesActiveState(target, activeConvId, activeHeader, conversations) {
  if (!target) return false;
  const lowerHandle = target.handle ? target.handle.toLowerCase() : '';
  const activeConv = activeConvId
    ? conversations.find((c) => c.id === activeConvId || c.conversationId === activeConvId)
    : null;
  if (target.conversationId && activeConvId === target.conversationId) return true;
  if (target.uid) {
    if (activeConv?.peerUid && String(activeConv.peerUid) === target.uid) return true;
    if (activeHeader?.peerUid && String(activeHeader.peerUid) === target.uid) return true;
  }
  if (lowerHandle) {
    if (activeConv?.handle && String(activeConv.handle).toLowerCase() === lowerHandle) return true;
    if (activeHeader?.handle && String(activeHeader.handle).toLowerCase() === lowerHandle) {
      return true;
    }
  }
  return false;
}

function buildMessagesUrlForTarget(target) {
  const uid = target?.uid && /^\d{5,24}$/.test(target.uid) ? target.uid : '';
  if (!uid) return '';
  const params = new URLSearchParams();
  params.set('u', uid);
  if (target?.secUid && /^[A-Za-z0-9_-]{8,256}$/.test(target.secUid)) {
    params.set('sec_uid', target.secUid);
  }
  return `https://www.tiktok.com/messages?${params.toString()}`;
}

function setPendingNewChatTarget(raw, { urlLoaded = false } = {}) {
  const norm = normalizeTargetUser(raw);
  if (!norm) return null;
  pendingNewChatTarget = norm;
  pendingNewChatAt = Date.now();
  pendingNewChatUrlTried = Boolean(urlLoaded);
  pendingNewChatUiTried = false;
  logger.info('chat-bridge', 'pending new chat target set', {
    hasUid: Boolean(norm.uid),
    hasSecUid: Boolean(norm.secUid),
    hasHandle: Boolean(norm.handle),
    urlLoaded: pendingNewChatUrlTried,
  });
  pushCurrentSnapshot(true);
  return norm;
}

function clearPendingNewChatTarget() {
  if (!pendingNewChatTarget) return;
  pendingNewChatTarget = null;
  pendingNewChatAt = 0;
  pendingNewChatUrlTried = false;
  pendingNewChatUiTried = false;
  pushCurrentSnapshot(true);
}

let snapshotCacheProfileId = '';
let snapshotCacheLoaded = false;
let snapshotCacheData = null;
let snapshotSaveTimer = null;

let rawPageState = {
  status: 'loading',
  selfUid: '',
  activeConvId: '',
  activeHeader: null,
  conversations: [],
  messages: [],
  unreadTotal: 0,
  diag: { frames: 0, hasBytedIM: false },
  updatedAt: 0,
};

function withTimeout(promise, ms, onError) {
  let timer = null;
  let settled = false;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      if (!settled && typeof onError === 'function') onError(new Error('timeout'));
      resolve(null);
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([
    Promise.resolve(promise)
      .then((val) => {
        settled = true;
        return val;
      })
      .catch((err) => {
        settled = true;
        if (typeof onError === 'function') onError(err);
        return null;
      }),
    timeout,
  ]).finally(() => {
    settled = true;
    if (timer) clearTimeout(timer);
  });
}

function safeMediaHost(rawUrl) {
  try {
    return new URL(rawUrl).hostname || '';
  } catch {
    return '';
  }
}

function sniffRasterImageMime(bytes) {
  if (!bytes || bytes.length < 12) return '';
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1') return 'image/heic';
  }
  return '';
}

function installProtocol() {
  if (protocolInstalled) return;
  protocolInstalled = true;
  try {
    protocol.handle(SCHEME, async (request) => {
      try {
        const parsed = new URL(request.url);
        if (parsed.hostname !== 'img') {
          return new Response(new Uint8Array(0), { status: 404 });
        }
        const targetUrl = parsed.searchParams.get('u') || '';
        const allowLocal = process.env.OCTO_E2E === '1';
        if (!isAllowedMediaUrl(targetUrl, allowLocal)) {
          logger.throttled(
            'chat-media-403',
            5000,
            'WARN',
            'chat-bridge',
            'media proxy blocked host',
            {
              host: safeMediaHost(targetUrl),
            },
          );
          return new Response(new Uint8Array(0), { status: 403 });
        }

        const cached = mediaCache.get(targetUrl);
        if (cached && Date.now() - cached.ts < MEDIA_CACHE_TTL_MS) {
          mediaCache.delete(targetUrl);
          mediaCache.set(targetUrl, cached);
          return new Response(new Uint8Array(cached.arr), {
            status: 200,
            headers: {
              'content-type': cached.contentType,
              'cache-control': 'private, max-age=300',
              'x-content-type-options': 'nosniff',
            },
          });
        }
        if (cached) mediaCache.delete(targetUrl);

        const activeSession =
          ctx.chatView?.webContents?.session ||
          ctx.view?.webContents?.session ||
          session.fromPartition(PARTITION);
        const fetcher =
          activeSession && typeof activeSession.fetch === 'function'
            ? activeSession.fetch.bind(activeSession)
            : net.fetch.bind(net);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
          const res = await fetcher(targetUrl, {
            referrer: 'https://www.tiktok.com/',
            referrerPolicy: 'strict-origin-when-cross-origin',
            headers: {
              accept: 'image/avif,image/webp,image/apng,image/jpeg,image/png,*/*;q=0.8',
            },
            redirect: 'follow',
            signal: controller.signal,
          });
          if (!res || !res.ok) {
            logger.throttled(
              'chat-media-http',
              5000,
              'WARN',
              'chat-bridge',
              'media proxy http error',
              {
                status: res?.status || 502,
                host: safeMediaHost(targetUrl),
              },
            );
            return new Response(new Uint8Array(0), { status: res?.status || 502 });
          }
          const finalUrl = res.url || targetUrl;
          if (!isAllowedMediaUrl(finalUrl, allowLocal)) {
            logger.throttled(
              'chat-media-403',
              5000,
              'WARN',
              'chat-bridge',
              'media proxy redirect blocked',
              {
                host: safeMediaHost(finalUrl),
              },
            );
            return new Response(new Uint8Array(0), { status: 403 });
          }
          const rawContentType = String(res.headers?.get('content-type') || '')
            .split(';')[0]
            .trim()
            .toLowerCase();
          const canSniff =
            !rawContentType ||
            rawContentType === 'application/octet-stream' ||
            rawContentType === 'binary/octet-stream';
          if (
            rawContentType === 'image/svg+xml' ||
            (!rawContentType.startsWith('image/') && !canSniff)
          ) {
            logger.throttled(
              'chat-media-415',
              5000,
              'WARN',
              'chat-bridge',
              'media proxy unsupported mime',
              {
                mime: rawContentType || 'empty',
                host: safeMediaHost(finalUrl),
              },
            );
            return new Response(new Uint8Array(0), { status: 415 });
          }

          const arr = await res.arrayBuffer();
          if (arr.byteLength > MAX_MEDIA_BYTES) {
            return new Response(new Uint8Array(0), { status: 413 });
          }
          const bytes = new Uint8Array(arr);
          const contentType = rawContentType.startsWith('image/')
            ? rawContentType
            : sniffRasterImageMime(bytes);
          if (!contentType) {
            logger.throttled(
              'chat-media-415',
              5000,
              'WARN',
              'chat-bridge',
              'media proxy non-image payload',
              {
                mime: rawContentType || 'empty',
                host: safeMediaHost(finalUrl),
              },
            );
            return new Response(new Uint8Array(0), { status: 415 });
          }
          if (bytes.byteLength <= MEDIA_CACHE_ITEM_MAX_BYTES) {
            if (mediaCache.size >= MEDIA_CACHE_MAX) {
              const oldest = mediaCache.keys().next().value;
              if (oldest !== undefined) mediaCache.delete(oldest);
            }
            mediaCache.set(targetUrl, {
              arr: new Uint8Array(bytes),
              contentType,
              ts: Date.now(),
            });
          }
          return new Response(bytes, {
            status: 200,
            headers: {
              'content-type': contentType,
              'cache-control': 'private, max-age=300',
              'x-content-type-options': 'nosniff',
            },
          });
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        logger.throttled('chat-media-err', 5000, 'WARN', 'chat-bridge', 'media proxy failed', {
          err: String(err?.message || err).slice(0, 120),
        });
        return new Response(new Uint8Array(0), { status: 502 });
      }
    });
  } catch (err) {
    logger.warn('chat-bridge', 'protocol install failed', err?.message);
  }
}

function isGenericProfileTitle(title, peerUid = '') {
  const s = String(title || '').trim();
  return !s || s === 'TikTok' || (peerUid && s === String(peerUid)) || /^@?\d{5,}$/.test(s);
}

function writeProfileEntry(key, info) {
  if (!key) return;
  const prev = profileCache.get(key) || {};
  const next = {
    title: !isGenericProfileTitle(info.title, info.peerUid)
      ? String(info.title).trim().slice(0, 120)
      : prev.title || '',
    handle: String(info.handle || prev.handle || '')
      .replace(/^@+/, '')
      .trim()
      .slice(0, 80),
    avatarUrl: String(info.avatarUrl || prev.avatarUrl || '')
      .trim()
      .slice(0, 512),
  };
  if (!next.title && !next.handle && !next.avatarUrl) return;
  if (!profileCache.has(key) && profileCache.size >= PROFILE_CACHE_MAX) {
    const oldest = profileCache.keys().next().value;
    if (oldest !== undefined) profileCache.delete(oldest);
  }
  profileCache.set(key, next);
}

function rememberProfile(convId, peerUid, info) {
  if (!info || typeof info !== 'object') return;
  const normalized = {
    peerUid: String(peerUid || info.peerUid || '').trim(),
    title: String(info.title || '').trim(),
    handle: String(info.handle || '').trim(),
    avatarUrl: String(info.avatarUrl || '').trim(),
  };
  if (convId && !String(convId).startsWith('dom:')) {
    writeProfileEntry(`conv:${convId}`, normalized);
  }
  if (normalized.peerUid) {
    writeProfileEntry(`peer:${normalized.peerUid}`, normalized);
  }
}

function clearProfileCache() {
  profileCache.clear();
}

function activeProfileId() {
  try {
    const id = require('../profiles').activeProfile()?.id;
    return String(id || 'default').replace(/[^a-z0-9_-]/gi, '') || 'default';
  } catch {
    return 'default';
  }
}

function snapshotCachePath(profileId = activeProfileId()) {
  try {
    if (!app || typeof app.getPath !== 'function') return '';
    return path.join(app.getPath('userData'), `chat-cache-${profileId}.json`);
  } catch {
    return '';
  }
}

function sanitizeCachedConversation(conv) {
  if (!conv || typeof conv !== 'object' || !conv.id) return null;
  return {
    id: String(conv.id).slice(0, 160),
    conversationId: String(conv.conversationId || conv.id).slice(0, 160),
    peerUid: String(conv.peerUid || '').slice(0, 64),
    title: String(conv.title || '').slice(0, 120),
    handle: String(conv.handle || '').slice(0, 80),
    avatarUrl: String(conv.avatarUrl || '').slice(0, 512),
    lastText: String(conv.lastText || '').slice(0, 240),
    lastTime: Number(conv.lastTime) || 0,
    timeLabel: String(conv.timeLabel || '').slice(0, 40),
    unreadCount: Math.max(0, Math.round(Number(conv.unreadCount) || 0)),
    isPinned: Boolean(conv.isPinned),
    isMuted: Boolean(conv.isMuted),
    isActive: false,
    domIndex: -1,
  };
}

function loadSnapshotCache() {
  const pid = activeProfileId();
  if (snapshotCacheLoaded && snapshotCacheProfileId === pid) return snapshotCacheData;
  snapshotCacheProfileId = pid;
  snapshotCacheLoaded = true;
  snapshotCacheData = null;
  const file = snapshotCachePath(pid);
  if (!file) return null;
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.conversations)) return null;
    const savedAt = Number(parsed.savedAt) || 0;
    if (savedAt && Date.now() - savedAt > SNAPSHOT_CACHE_MAX_AGE_MS) return null;
    const conversations = parsed.conversations
      .map(sanitizeCachedConversation)
      .filter(Boolean)
      .slice(0, SNAPSHOT_CACHE_MAX_CONVS);
    if (!conversations.length) return null;
    snapshotCacheData = {
      selfUid: String(parsed.selfUid || '').slice(0, 64),
      unreadTotal: Math.max(0, Math.round(Number(parsed.unreadTotal) || 0)),
      conversations,
      savedAt,
    };
    for (const c of conversations) rememberProfile(c.id, c.peerUid, c);
  } catch {
    snapshotCacheData = null;
  }
  return snapshotCacheData;
}

function scheduleSaveSnapshotCache(selfUid, conversations, unreadTotal) {
  if (!Array.isArray(conversations) || !conversations.length) return;
  const pid = activeProfileId();
  const clean = conversations
    .map(sanitizeCachedConversation)
    .filter(Boolean)
    .slice(0, SNAPSHOT_CACHE_MAX_CONVS);
  if (!clean.length) return;
  const nextData = {
    version: 1,
    selfUid: String(selfUid || '').slice(0, 64),
    unreadTotal: Math.max(0, Math.round(Number(unreadTotal) || 0)),
    conversations: clean,
    savedAt: Date.now(),
  };
  snapshotCacheProfileId = pid;
  snapshotCacheLoaded = true;
  snapshotCacheData = nextData;

  if (snapshotSaveTimer) clearTimeout(snapshotSaveTimer);
  snapshotSaveTimer = setTimeout(() => {
    snapshotSaveTimer = null;
    const file = snapshotCachePath(pid);
    if (!file) return;
    try {
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(nextData), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch {
      /* кэш необязателен */
    }
  }, 1200);
  if (typeof snapshotSaveTimer.unref === 'function') snapshotSaveTimer.unref();
}

function clearSnapshotCache(removeFile = false) {
  if (snapshotSaveTimer) {
    clearTimeout(snapshotSaveTimer);
    snapshotSaveTimer = null;
  }
  const pid = snapshotCacheProfileId || activeProfileId();
  snapshotCacheLoaded = false;
  snapshotCacheData = null;
  snapshotCacheProfileId = '';
  if (removeFile) {
    const file = snapshotCachePath(pid);
    if (file) {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* файла нет */
      }
    }
  }
}

function buildSnapshot() {
  const core = createChatBridgeCore(process.env.OCTO_E2E === '1');
  const streaksSummary = ctx.streaks || { count: 0, atRiskCount: 0, items: [] };
  const streakItems = Array.isArray(streaksSummary.items) ? streaksSummary.items : [];

  const liveHasConvs = rawPageState.conversations.length > 0;
  const canUseDiskCache =
    !liveHasConvs &&
    rawPageState.status === 'loading' &&
    (process.env.OCTO_E2E !== '1' || process.env.OCTO_CHAT_DISK_CACHE === '1');
  const cachedSnap = canUseDiskCache ? loadSnapshotCache() : null;
  const usingCache = Boolean(cachedSnap && cachedSnap.conversations.length > 0);
  const sourceConvs = liveHasConvs
    ? rawPageState.conversations
    : usingCache
      ? cachedSnap.conversations
      : [];
  const effectiveSelfUid = rawPageState.selfUid || (usingCache ? cachedSnap.selfUid : '') || '';

  const rawMerged = core.mergeConversations(
    [],
    sourceConvs,
    streakItems,
    effectiveSelfUid,
    null,
    [],
  );

  let activeConvId = rawPageState.activeConvId || '';
  const selected = activeConvId
    ? rawMerged.find((c) => c.id === activeConvId || c.conversationId === activeConvId)
    : rawMerged.find((c) => c.isActive);
  if (selected) activeConvId = selected.id;

  const hdr = rawPageState.activeHeader ? { ...rawPageState.activeHeader } : null;
  const mergedConvs = core.visibleConversations(rawMerged, activeConvId).map((c) => {
    const cachedConv = c.id ? profileCache.get(`conv:${c.id}`) : null;
    const cachedPeer = c.peerUid ? profileCache.get(`peer:${c.peerUid}`) : null;
    const activeMatch = hdr && activeConvId && c.id === activeConvId ? hdr : null;
    const nextHandle =
      c.handle || activeMatch?.handle || cachedConv?.handle || cachedPeer?.handle || '';
    const nextAvatar =
      c.avatarUrl || activeMatch?.avatarUrl || cachedConv?.avatarUrl || cachedPeer?.avatarUrl || '';
    let nextTitle = c.title;
    if (isGenericProfileTitle(nextTitle, c.peerUid)) {
      const candidates = [
        activeMatch?.title,
        cachedConv?.title,
        cachedPeer?.title,
        nextHandle ? `@${nextHandle}` : '',
      ];
      const better = candidates.find((cand) => !isGenericProfileTitle(cand, c.peerUid));
      if (better) nextTitle = better;
    }
    if (nextTitle !== c.title || nextHandle !== c.handle || nextAvatar !== c.avatarUrl) {
      return { ...c, title: nextTitle, handle: nextHandle, avatarUrl: nextAvatar };
    }
    return c;
  });

  let parsedReplies = [];
  try {
    const repliesMod = require('../replies');
    if (typeof repliesMod.parseReplyTemplate === 'function') {
      parsedReplies = (Array.isArray(ctx.replies) ? ctx.replies : []).map(
        repliesMod.parseReplyTemplate,
      );
    }
  } catch {
    parsedReplies = [];
  }

  let slashCommands = [];
  try {
    slashCommands = (require('../plugins').getChatSlashCommands?.() || []).map((cmd) => ({
      slash: String(cmd.command || '').toLowerCase(),
      alias: `/${cmd.command}`,
      text: cmd.description ? `${cmd.title} — ${cmd.description}` : cmd.title,
      pluginId: cmd.pluginId,
      commandId: cmd.id,
      isPlugin: true,
    }));
  } catch {
    slashCommands = [];
  }

  let activeHeader = hdr;
  if (activeConvId) {
    const activeConv = mergedConvs.find((c) => c.id === activeConvId);
    if (activeConv) {
      activeHeader = {
        id: activeConv.id,
        peerUid: activeConv.peerUid || activeHeader?.peerUid || '',
        title: !isGenericProfileTitle(activeHeader?.title, activeConv.peerUid)
          ? activeHeader.title
          : activeConv.title,
        handle: activeHeader?.handle || activeConv.handle,
        avatarUrl: activeHeader?.avatarUrl || activeConv.avatarUrl,
        streak: activeConv.streak || null,
      };
    }
  }

  const unreadTotal =
    Number(rawPageState.unreadTotal) ||
    (usingCache ? Number(cachedSnap.unreadTotal) || 0 : 0) ||
    mergedConvs.reduce((acc, item) => acc + (Number(item.unreadCount) || 0), 0);

  const pendingActive =
    pendingNewChatTarget && Date.now() - pendingNewChatAt < NEW_CHAT_PENDING_TTL_MS
      ? pendingNewChatTarget
      : null;

  return {
    status: usingCache ? 'ready' : rawPageState.status || 'loading',
    syncing: usingCache || (rawPageState.status === 'loading' && mergedConvs.length > 0),
    selfUid: effectiveSelfUid,
    activeConvId,
    activeHeader,
    pendingNewChat: pendingActive ? { ...pendingActive } : null,
    conversations: mergedConvs,
    messages: Array.isArray(rawPageState.messages) ? rawPageState.messages : [],
    unreadTotal,
    streaks: {
      count: Number(streaksSummary.count) || 0,
      atRiskCount: Number(streaksSummary.atRiskCount) || 0,
    },
    stickers: Array.isArray(ctx.stickers?.items) ? ctx.stickers.items : [],
    replies: parsedReplies,
    slashCommands,
    dock: ctx.chatDock !== false,
    full: Boolean(ctx.chatFull),
    customUi: ctx.chatCustomUi !== false,
    diag: rawPageState.diag || { frames: 0, hasBytedIM: false },
    updatedAt: rawPageState.updatedAt || Date.now(),
  };
}

function getSnapshot() {
  return buildSnapshot();
}

function pushCurrentSnapshot(force = false) {
  const snap = buildSnapshot();
  const sig = JSON.stringify({
    s: snap.status,
    sy: Boolean(snap.syncing),
    a: snap.activeConvId,
    h: snap.activeHeader,
    c: snap.conversations,
    m: snap.messages,
    u: snap.unreadTotal,
    st: snap.streaks,
    sk: snap.stickers.map((x) => x.id),
    r: snap.replies.length,
    sl: snap.slashCommands.length,
    d: snap.dock,
    fu: snap.full,
    cu: snap.customUi,
  });
  if (!force && sig === lastPushedSig) return;
  lastPushedSig = sig;
  try {
    const chatUi = require('../chat-ui');
    chatUi.pushSnapshot(snap);
  } catch {
    /* chat-ui ещё не инициализирован */
  }
}

function notifyAuxChanged() {
  if (!ctx.chatOpen || ctx.chatCustomUi === false) return;
  pushCurrentSnapshot(true);
}

function clearMediaCache() {
  mediaCache.clear();
}

function resetState({ keepCache = false } = {}) {
  clearMediaCache();
  stopPrewarm();
  activeBridgeFrame = null;
  lastPushedSig = '';
  prevLoggedStatus = '';
  prevLoggedConvHas = false;
  prevLoggedHasIm = false;
  pendingSelectTarget = null;
  pendingSelectAt = 0;
  pendingNewChatTarget = null;
  pendingNewChatAt = 0;
  pendingNewChatUrlTried = false;
  pendingNewChatUiTried = false;
  if (!keepCache) {
    snapshotCacheLoaded = false;
    snapshotCacheData = null;
  }
  rawPageState = {
    status: 'loading',
    selfUid: '',
    activeConvId: '',
    activeHeader: null,
    conversations: [],
    messages: [],
    unreadTotal: 0,
    diag: { frames: 0, hasBytedIM: false },
    updatedAt: Date.now(),
  };
  pushCurrentSnapshot(true);
}

function acceptPayload(payload, frameCount = 1) {
  if (!payload || typeof payload !== 'object') return;
  rawPageState = {
    status: ['loading', 'login', 'captcha', 'ready'].includes(payload.status)
      ? payload.status
      : 'ready',
    selfUid: String(payload.selfUid || '').slice(0, 64),
    activeConvId: String(payload.activeConvId || '').slice(0, 160),
    activeHeader:
      payload.activeHeader && typeof payload.activeHeader === 'object'
        ? {
            peerUid: String(payload.activeHeader.peerUid || '').slice(0, 64),
            title: String(payload.activeHeader.title || '').slice(0, 120),
            handle: String(payload.activeHeader.handle || '').slice(0, 80),
            avatarUrl: String(payload.activeHeader.avatarUrl || '').slice(0, 512),
          }
        : null,
    // Ограничиваем список после привязки серий: статус может прийти позже списка.
    conversations: Array.isArray(payload.conversations) ? payload.conversations : [],
    messages: Array.isArray(payload.messages) ? payload.messages.slice(-300) : [],
    unreadTotal: Math.max(0, Math.round(Number(payload.unreadTotal) || 0)),
    diag: {
      frames: frameCount,
      hasBytedIM: Boolean(payload.hasBytedIM),
    },
    updatedAt: Date.now(),
  };

  const convHas = rawPageState.conversations.length > 0;
  for (const conv of rawPageState.conversations) {
    if (conv && typeof conv === 'object') rememberProfile(conv.id, conv.peerUid, conv);
  }
  if (rawPageState.activeHeader) {
    rememberProfile(
      rawPageState.activeConvId,
      rawPageState.activeHeader.peerUid,
      rawPageState.activeHeader,
    );
  }
  const hasIm = rawPageState.diag.hasBytedIM;
  if (convHas && (process.env.OCTO_E2E !== '1' || process.env.OCTO_CHAT_DISK_CACHE === '1')) {
    scheduleSaveSnapshotCache(
      rawPageState.selfUid,
      rawPageState.conversations,
      rawPageState.unreadTotal,
    );
  }
  if (prewarming && convHas && hasIm) {
    logger.info('chat-bridge', 'prewarm ready', {
      convCount: rawPageState.conversations.length,
    });
    stopPrewarm();
  }
  if (convHas && pendingSelectTarget && Date.now() - pendingSelectAt < 20000) {
    const queued = pendingSelectTarget;
    pendingSelectTarget = null;
    pendingSelectAt = 0;
    selectConversation(queued).catch(() => {});
  }
  if (pendingNewChatTarget) {
    if (Date.now() - pendingNewChatAt >= NEW_CHAT_PENDING_TTL_MS) {
      pendingNewChatTarget = null;
      pendingNewChatAt = 0;
      pendingNewChatUrlTried = false;
      pendingNewChatUiTried = false;
    } else if (
      targetMatchesActiveState(
        pendingNewChatTarget,
        rawPageState.activeConvId,
        rawPageState.activeHeader,
        rawPageState.conversations,
      )
    ) {
      pendingNewChatTarget = null;
      pendingNewChatAt = 0;
      pendingNewChatUrlTried = false;
      pendingNewChatUiTried = false;
    } else if (rawPageState.status === 'ready' && !pendingNewChatUiTried) {
      const queuedUser = pendingNewChatTarget;
      const allowReload = !pendingNewChatUrlTried;
      pendingNewChatUiTried = true;
      startNewChat(queuedUser, { allowReload, fromQueue: true }).catch(() => {});
    }
  }
  const meta = {
    status: rawPageState.status,
    convCount: rawPageState.conversations.length,
    domCount: Number(payload.domCount) || 0,
    profileCount: Number(payload.profileCount) || 0,
    msgCount: rawPageState.messages.length,
    streakCount: Number(ctx.streaks?.count) || 0,
    hasActive: Boolean(rawPageState.activeConvId),
    hasBytedIM: hasIm,
    frames: frameCount,
  };
  if (
    rawPageState.status !== prevLoggedStatus ||
    convHas !== prevLoggedConvHas ||
    hasIm !== prevLoggedHasIm
  ) {
    prevLoggedStatus = rawPageState.status;
    prevLoggedConvHas = convHas;
    prevLoggedHasIm = hasIm;
    logger.info('chat-bridge', 'snapshot state changed', meta);
  } else {
    logger.throttled('chat-bridge-snap', 4000, 'DEBUG', 'chat-bridge', 'snapshot', meta);
  }

  pushCurrentSnapshot(false);
}

function scoreFramePayload(payload) {
  if (!payload || typeof payload !== 'object') return -1;
  let score = 0;
  const convCount = Array.isArray(payload.conversations) ? payload.conversations.length : 0;
  const msgCount = Array.isArray(payload.messages) ? payload.messages.length : 0;
  if (convCount > 0) score += 1000 + Math.min(convCount, 200);
  if (msgCount > 0) score += 500 + Math.min(msgCount, 300);
  if (payload.hasBytedIM) score += 200;
  if (payload.activeConvId) score += 120;
  if (payload.status === 'ready') score += 50;
  if (payload.status === 'captcha') score += 40;
  if (payload.status === 'login') score += 20;
  return score;
}

function collectEligibleFrames(wc) {
  if (!wc || wc.isDestroyed()) return [];
  const main = wc.mainFrame;
  if (!main) return [];
  const allowLocal = process.env.OCTO_E2E === '1';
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
    if (
      fUrl.startsWith('about:') ||
      isTikTokUrl(fUrl) ||
      (allowLocal && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(fUrl)) ||
      (mainOrigin && frame.origin === mainOrigin)
    ) {
      out.push(frame);
    }
  }
  return out;
}

function getBridgeTokenForSender(sender) {
  const ok = Boolean(ctx.chatView && sender === ctx.chatView.webContents);
  return ok ? bridgeToken : '';
}

function installIpc() {
  if (ipcInstalled || !ipcMain || typeof ipcMain.on !== 'function') return;
  ipcInstalled = true;

  ipcMain.on('octo:custom-chat-bridge-token', (event) => {
    event.returnValue = getBridgeTokenForSender(event.sender);
  });

  ipcMain.on('octo:custom-chat-bridge-snapshot', (event, data) => {
    if (!ctx.chatView || event.sender !== ctx.chatView.webContents) return;
    if (!data || typeof data !== 'object' || data.token !== bridgeToken) return;
    const payload = data.payload;
    if (!payload || typeof payload !== 'object') return;
    // Не перезаписываем живой список из вложенного фрейма пустым снапшотом внешнего wrapper-а.
    if (
      rawPageState.conversations.length > 0 &&
      (!Array.isArray(payload.conversations) || payload.conversations.length === 0) &&
      !payload.hasBytedIM &&
      payload.status === 'loading'
    ) {
      return;
    }
    acceptPayload(payload, collectEligibleFrames(ctx.chatView.webContents).length);
  });
}

function buildPageBridgeScript(token, allowLocal) {
  return `(() => {
    const TOKEN = ${JSON.stringify(token)};
    const ALLOW_LOCAL = ${JSON.stringify(Boolean(allowLocal))};
    const DIRTY_PREFIX = ${JSON.stringify(DIRTY_PREFIX)};
    if (window.__octoChatBridge && window.__octoChatBridge.__token === TOKEN) {
      return true;
    }

    const core = (${createChatBridgeCore.toString()})(ALLOW_LOCAL);
    const collectConversations = ${collectConversations.toString()};
    const indexChatModels = ${indexChatModels.toString()};

${BRIDGE_RUNTIME_SRC}
  })()`;
}

function getCachedBridgeScript(allowLocal) {
  const key = `${bridgeToken}:${Boolean(allowLocal)}`;
  if (cachedBridgeScriptKey !== key || !cachedBridgeScript) {
    cachedBridgeScript = buildPageBridgeScript(bridgeToken, allowLocal);
    cachedBridgeScriptKey = key;
  }
  return cachedBridgeScript;
}

async function ensureInjectedInFrame(frame, script) {
  if (!frame || frame.isDestroyed?.()) return false;
  const existing = inflightInjects.get(frame);
  if (existing) return existing;
  const task = (async () => {
    let evalErr = null;
    const res = await withTimeout(
      frame.executeJavaScript(script, false),
      FRAME_EVAL_TIMEOUT_MS,
      (err) => {
        evalErr = err;
      },
    );
    if (evalErr) {
      logger.throttled('chat-bridge-eval-err', 5000, 'WARN', 'chat-bridge', 'inject eval failed', {
        err: String(evalErr?.message || evalErr).slice(0, 160),
        frame: logger.sanitizeUrl(frame.url || ''),
      });
      return false;
    }
    return Boolean(res);
  })();
  inflightInjects.set(frame, task);
  try {
    return await task;
  } finally {
    if (inflightInjects.get(frame) === task) inflightInjects.delete(frame);
  }
}

async function pollFrames(wc = ctx.chatView?.webContents) {
  if (!wc || wc.isDestroyed()) return false;
  if ((!ctx.chatOpen && !prewarming) || ctx.chatCustomUi === false) return false;
  if (pollInFlight) return false;
  pollInFlight = true;

  try {
    const frames = collectEligibleFrames(wc);
    if (!frames.length) return false;

    const allowLocal = process.env.OCTO_E2E === '1';
    const script = getCachedBridgeScript(allowLocal);

    const results = await Promise.all(
      frames.map(async (frame) => {
        if (!frame || frame.isDestroyed?.()) return null;
        let evalErr = null;
        let payload = await withTimeout(
          frame.executeJavaScript(
            'window.__octoChatBridge ? window.__octoChatBridge.readSnapshot() : null',
            false,
          ),
          FRAME_EVAL_TIMEOUT_MS,
          (err) => {
            evalErr = err;
          },
        );
        if (evalErr) {
          logger.throttled(
            'chat-bridge-eval-err',
            5000,
            'WARN',
            'chat-bridge',
            'poll eval failed',
            {
              err: String(evalErr?.message || evalErr).slice(0, 160),
              frame: logger.sanitizeUrl(frame.url || ''),
            },
          );
        }
        if (!payload && !evalErr) {
          const ok = await ensureInjectedInFrame(frame, script);
          if (ok && !frame.isDestroyed?.()) {
            let secondErr = null;
            payload = await withTimeout(
              frame.executeJavaScript(
                'window.__octoChatBridge ? window.__octoChatBridge.readSnapshot() : null',
                false,
              ),
              FRAME_EVAL_TIMEOUT_MS,
              (err) => {
                secondErr = err;
              },
            );
            if (secondErr) {
              logger.throttled(
                'chat-bridge-eval-err',
                5000,
                'WARN',
                'chat-bridge',
                'poll re-eval failed',
                {
                  err: String(secondErr?.message || secondErr).slice(0, 160),
                  frame: logger.sanitizeUrl(frame.url || ''),
                },
              );
            }
          }
        }
        if (payload && typeof payload === 'object' && payload.__error) {
          logger.throttled(
            'chat-bridge-snap-err',
            5000,
            'WARN',
            'chat-bridge',
            'readSnapshot error in frame',
            {
              err: String(payload.__error).slice(0, 160),
              frame: logger.sanitizeUrl(frame.url || ''),
            },
          );
          return null;
        }
        return payload && typeof payload === 'object' ? { frame, payload } : null;
      }),
    );

    let best = null;
    let bestScore = -1;
    for (const item of results) {
      if (!item) continue;
      const s = scoreFramePayload(item.payload);
      if (s > bestScore) {
        bestScore = s;
        best = item;
      }
    }

    if (best) {
      activeBridgeFrame = best.frame;
      acceptPayload(best.payload, frames.length);
      return true;
    }
    return false;
  } catch (err) {
    logger.throttled('chat-bridge-poll-err', 5000, 'WARN', 'chat-bridge', 'pollFrames failed', {
      err: String(err?.message || err).slice(0, 160),
    });
    return false;
  } finally {
    pollInFlight = false;
    if (
      (ctx.chatOpen || prewarming) &&
      ctx.chatCustomUi !== false &&
      !rawPageState.conversations.length &&
      rawPageState.status === 'loading' &&
      !dirtyDebounceTimer
    ) {
      schedulePoll(LOADING_POLL_MS);
    }
  }
}

function schedulePoll(delay = 90) {
  if (dirtyDebounceTimer) clearTimeout(dirtyDebounceTimer);
  dirtyDebounceTimer = setTimeout(() => {
    dirtyDebounceTimer = null;
    pollFrames().catch(() => {});
  }, delay);
  if (typeof dirtyDebounceTimer.unref === 'function') dirtyDebounceTimer.unref();
}

function startPolling() {
  stopPrewarm();
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    if (!ctx.chatOpen || ctx.chatCustomUi === false) {
      stopPolling();
      return;
    }
    pollFrames().catch(() => {});
  }, POLL_INTERVAL_MS);
  if (typeof pollTimer.unref === 'function') pollTimer.unref();
  schedulePoll(60);
}

function stopPrewarm() {
  const wasPrewarming = prewarming;
  prewarming = false;
  if (prewarmStopTimer) {
    clearTimeout(prewarmStopTimer);
    prewarmStopTimer = null;
  }
  if (!ctx.chatOpen) {
    stopPolling();
  }
  if (wasPrewarming) {
    try {
      require('../app-context').syncBackgroundThrottling?.();
    } catch {
      /* ignore */
    }
  }
}

function startPrewarmPolling(maxMs = 25_000) {
  if (ctx.chatOpen || ctx.chatCustomUi === false) return;
  prewarming = true;
  if (!pollTimer) {
    pollTimer = setInterval(() => {
      if ((!ctx.chatOpen && !prewarming) || ctx.chatCustomUi === false) {
        stopPolling();
        return;
      }
      pollFrames().catch(() => {});
    }, 650);
    if (typeof pollTimer.unref === 'function') pollTimer.unref();
  }
  if (prewarmStopTimer) clearTimeout(prewarmStopTimer);
  prewarmStopTimer = setTimeout(() => {
    prewarmStopTimer = null;
    stopPrewarm();
  }, maxMs);
  if (typeof prewarmStopTimer.unref === 'function') prewarmStopTimer.unref();
  schedulePoll(120);
}

function isPrewarming() {
  return prewarming;
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (dirtyDebounceTimer) {
    clearTimeout(dirtyDebounceTimer);
    dirtyDebounceTimer = null;
  }
}

function apply(wc) {
  if (!wc || wc.isDestroyed()) return;
  installIpc();
  const allowLocal = process.env.OCTO_E2E === '1';
  const script = getCachedBridgeScript(allowLocal);
  const frames = collectEligibleFrames(wc);
  for (const frame of frames) {
    ensureInjectedInFrame(frame, script).catch(() => {});
  }
  if ((ctx.chatOpen || prewarming) && ctx.chatCustomUi !== false) {
    schedulePoll(90);
  }
}

function attach(wc) {
  installIpc();
  if (!wc || wc.isDestroyed() || attachedWcs.has(wc)) return;
  attachedWcs.add(wc);

  const dirtySignal = `${DIRTY_PREFIX} ${bridgeToken}`;
  wc.on('console-message', (event) => {
    const msg = event && event.message;
    if (msg === dirtySignal && (ctx.chatOpen || prewarming) && ctx.chatCustomUi !== false) {
      schedulePoll(70);
    }
  });

  const inject = () => apply(wc);
  wc.on('dom-ready', inject);
  wc.on('did-finish-load', inject);
  wc.on('did-frame-finish-load', inject);
  wc.on('did-frame-navigate', inject);
  wc.on('did-navigate-in-page', inject);
}

async function resolveTargetFrames(wc) {
  const candidates = [];
  if (activeBridgeFrame && !activeBridgeFrame.isDestroyed?.()) {
    candidates.push(activeBridgeFrame);
  }
  try {
    const stickers = require('../stickers');
    const found = await stickers.findChatFrame(wc);
    if (found && !candidates.includes(found)) candidates.push(found);
  } catch {
    /* fallback на остальные фреймы */
  }
  for (const frame of collectEligibleFrames(wc)) {
    if (!candidates.includes(frame)) candidates.push(frame);
  }
  return candidates;
}

async function callInBridgeFrame(expr, timeoutMs = 2500) {
  const wc = ctx.chatView?.webContents;
  if (!wc || wc.isDestroyed()) return { ok: false, reason: 'no-chat-view' };
  const allowLocal = process.env.OCTO_E2E === '1';
  const script = getCachedBridgeScript(allowLocal);
  const candidates = await resolveTargetFrames(wc);
  let lastRes = null;

  for (const frame of candidates) {
    if (!frame || frame.isDestroyed?.()) continue;
    try {
      let res = await withTimeout(frame.executeJavaScript(expr, true), timeoutMs);
      if (!res || (!res.ok && res.reason === undefined)) {
        await ensureInjectedInFrame(frame, script);
        res = await withTimeout(frame.executeJavaScript(expr, true), timeoutMs);
      }
      if (res && res.ok) {
        activeBridgeFrame = frame;
        schedulePoll(60);
        setTimeout(() => pollFrames(wc).catch(() => {}), 180);
        setTimeout(() => pollFrames(wc).catch(() => {}), 450);
        return res;
      }
      if (res && res.reason) lastRes = res;
    } catch {
      /* пробуем следующий фрейм */
    }
  }
  return lastRes || { ok: false, reason: 'bridge-unavailable' };
}

async function selectConversation(target) {
  const payload = {
    id: String(target?.id || ''),
    domIndex: Number.isInteger(target?.domIndex) ? target.domIndex : -1,
    title: String(target?.title || ''),
  };
  pendingNewChatTarget = null;
  pendingNewChatAt = 0;
  pendingNewChatUrlTried = false;
  pendingNewChatUiTried = false;
  const res = await callInBridgeFrame(
    `window.__octoChatBridge ? window.__octoChatBridge.selectConversation(${JSON.stringify(payload)}) : { ok: false }`,
  );
  if (
    (!res || !res.ok) &&
    payload.id &&
    !rawPageState.conversations.length &&
    rawPageState.status !== 'login' &&
    rawPageState.status !== 'captcha'
  ) {
    pendingSelectTarget = payload;
    pendingSelectAt = Date.now();
    return { ok: true, queued: true };
  }
  return res;
}

async function searchNewChatUsers(query) {
  const clean = String(query || '')
    .trim()
    .replace(/^@+/, '')
    .slice(0, 64);
  if (rawPageState.status === 'login' || rawPageState.status === 'captcha') {
    return { ok: false, reason: rawPageState.status, users: [] };
  }
  const res = await callInBridgeFrame(
    `window.__octoChatBridge && window.__octoChatBridge.searchNewChatUsers ? window.__octoChatBridge.searchNewChatUsers(${JSON.stringify(clean)}) : { ok: false }`,
    5000,
  );
  if (!res || !res.ok) {
    return {
      ok: false,
      reason: res?.reason || 'bridge-unavailable',
      users: [],
    };
  }
  const users = Array.isArray(res.users)
    ? res.users.slice(0, 30).map((u) => ({
        uid: String(u?.uid || '').slice(0, 64),
        handle: String(u?.handle || '').slice(0, 64),
        nickname: String(u?.nickname || '').slice(0, 120),
        avatarUrl: String(u?.avatarUrl || '').slice(0, 512),
        domIndex: Number.isInteger(u?.domIndex) ? u.domIndex : -1,
        hasConversation: Boolean(u?.hasConversation),
        conversationId: String(u?.conversationId || '').slice(0, 160),
        source: u?.source === 'dom' ? 'dom' : 'cache',
      }))
    : [];
  return {
    ok: true,
    query: String(res.query || clean),
    nativeSupported: Boolean(res.nativeSupported),
    hasDialog: Boolean(res.hasDialog),
    users,
  };
}

async function startNewChat(target, options = {}) {
  const norm = normalizeTargetUser(target);
  if (!norm) return { ok: false, reason: 'invalid-target' };
  const payload = {
    uid: norm.uid,
    handle: norm.handle,
    nickname: norm.nickname,
    conversationId: norm.conversationId,
    domIndex: Number.isInteger(target?.domIndex) ? target.domIndex : -1,
  };
  if (!options?.fromQueue) {
    setPendingNewChatTarget(norm, { urlLoaded: options?.allowReload === false });
  }
  const res = await callInBridgeFrame(
    `window.__octoChatBridge && window.__octoChatBridge.startNewChat ? window.__octoChatBridge.startNewChat(${JSON.stringify(payload)}) : { ok: false }`,
    5000,
  );
  if (res && res.ok) {
    logger.info('chat-bridge', 'startNewChat ok', {
      mode: res.mode,
      hasUid: Boolean(norm.uid),
      hasHandle: Boolean(norm.handle),
    });
    if (res.mode === 'existing') clearPendingNewChatTarget();
    return res;
  }
  if (
    res?.reason === 'needs-url' &&
    options?.allowReload !== false &&
    norm.uid &&
    ctx.chatView &&
    !ctx.chatView.webContents.isDestroyed()
  ) {
    const targetUrl = buildMessagesUrlForTarget(norm);
    if (targetUrl) {
      pendingNewChatUrlTried = true;
      pendingNewChatUiTried = false;
      logger.info('chat-bridge', 'startNewChat fallback to messages url', {
        url: logger.sanitizeUrl(targetUrl),
      });
      ctx.chatView.webContents.loadURL(targetUrl).catch((err) => {
        logger.warn('chat-bridge', 'startNewChat loadURL failed', err?.message);
      });
      return { ok: true, mode: 'url' };
    }
  }
  if (!options?.fromQueue && (res?.reason === 'not-found' || res?.reason === 'needs-url')) {
    clearPendingNewChatTarget();
  }
  logger.warn('chat-bridge', 'startNewChat failed', {
    reason: res?.reason || 'bridge-unavailable',
    hasUid: Boolean(norm.uid),
    hasHandle: Boolean(norm.handle),
  });
  return { ok: false, reason: res?.reason || 'not-found', handle: norm.handle };
}

async function closeNewChat() {
  return callInBridgeFrame(
    'window.__octoChatBridge && window.__octoChatBridge.closeNewChat ? window.__octoChatBridge.closeNewChat() : { ok: false }',
    2000,
  );
}

function restoreCustomChatFocus() {
  if (
    ctx.chatOpen &&
    ctx.chatCustomUi !== false &&
    ctx.customChatView &&
    !ctx.customChatView.webContents.isDestroyed()
  ) {
    try {
      ctx.customChatView.webContents.focus();
    } catch {
      /* окно закрывается */
    }
  }
}

async function sendText(text) {
  const clean = String(text || '')
    .trim()
    .slice(0, 4000);
  if (!clean) return { ok: false, reason: 'empty' };

  const wc = ctx.chatView?.webContents;
  if (!wc || wc.isDestroyed()) return { ok: false, reason: 'no-chat-view' };
  const allowLocal = process.env.OCTO_E2E === '1';
  const script = getCachedBridgeScript(allowLocal);
  const candidates = await resolveTargetFrames(wc);
  let lastReason = 'bridge-unavailable';

  for (const frame of candidates) {
    if (!frame || frame.isDestroyed?.()) continue;
    try {
      const expr = `window.__octoChatBridge ? window.__octoChatBridge.sendText(${JSON.stringify(clean)}) : { ok: false }`;
      let res = await withTimeout(frame.executeJavaScript(expr, true), 3500);
      if (!res || (!res.ok && res.reason === undefined)) {
        await ensureInjectedInFrame(frame, script);
        res = await withTimeout(frame.executeJavaScript(expr, true), 3500);
      }

      const markSent = (via, cleared = true) => {
        activeBridgeFrame = frame;
        schedulePoll(140);
        setTimeout(() => pollFrames(wc).catch(() => {}), 600);
        logger.info('chat-bridge', 'sendText ok', { via, cleared, len: clean.length });
        return { ok: true, via, cleared };
      };

      const sendNativeReturn = async () => {
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
        wc.sendInputEvent({ type: 'char', keyCode: '\r' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
        await new Promise((r) => setTimeout(r, 160));
        const stillHasText = await withTimeout(
          frame.executeJavaScript(
            `window.__octoChatBridge ? window.__octoChatBridge.hasComposerText(${JSON.stringify(clean)}) : false`,
            false,
          ),
          1500,
        );
        return !stillHasText;
      };

      if (res && res.ok) {
        return markSent(res.via || 'bridge', res.cleared !== false);
      }

      let usedNativeInsert = false;
      if (res && res.needsNativeInsert && typeof wc.insertText === 'function') {
        usedNativeInsert = true;
        try {
          wc.focus();
          await withTimeout(
            frame.executeJavaScript(
              'window.__octoChatBridge ? window.__octoChatBridge.prepareComposer() : { ok: false }',
              true,
            ),
            1500,
          );
          await wc.insertText(clean);
          await new Promise((r) => setTimeout(r, 60));
          res = await withTimeout(
            frame.executeJavaScript(
              `window.__octoChatBridge ? window.__octoChatBridge.submitComposer(${JSON.stringify(clean)}) : { ok: false }`,
              true,
            ),
            2500,
          );
        } finally {
          restoreCustomChatFocus();
        }
        if (res && res.ok) {
          return markSent(`native-insert+${res.via || 'submit'}`, res.cleared !== false);
        }
      }

      if (res && res.needsNativeSubmit && typeof wc.sendInputEvent === 'function') {
        try {
          wc.focus();
          if (await sendNativeReturn()) {
            return markSent(usedNativeInsert ? 'native-insert+enter' : 'native-enter', true);
          }
          // Если редактор проигнорировал недоверенный execCommand/paste, DOM мог обновиться
          // без синхронизации состояния React/Draft.js — пробуем доверенную замену текста.
          if (!usedNativeInsert && typeof wc.insertText === 'function') {
            usedNativeInsert = true;
            await withTimeout(
              frame.executeJavaScript(
                'window.__octoChatBridge ? window.__octoChatBridge.prepareComposer() : { ok: false }',
                true,
              ),
              1500,
            );
            await wc.insertText(clean);
            await new Promise((r) => setTimeout(r, 80));
            const retryRes = await withTimeout(
              frame.executeJavaScript(
                `window.__octoChatBridge ? window.__octoChatBridge.submitComposer(${JSON.stringify(clean)}) : { ok: false }`,
                true,
              ),
              2500,
            );
            if (retryRes && retryRes.ok) {
              return markSent(
                `native-recovery+${retryRes.via || 'submit'}`,
                retryRes.cleared !== false,
              );
            }
            if (await sendNativeReturn()) {
              return markSent('native-recovery+enter', true);
            }
          }
        } finally {
          restoreCustomChatFocus();
        }
      }

      if (res && res.reason) lastReason = res.reason;
    } catch {
      /* пробуем следующий фрейм */
    }
  }

  logger.warn('chat-bridge', 'sendText failed', { reason: lastReason, len: clean.length });
  return { ok: false, reason: lastReason };
}

async function loadOlder() {
  return callInBridgeFrame(
    `window.__octoChatBridge ? window.__octoChatBridge.loadOlder() : { ok: false }`,
  );
}

async function refresh(options = {}) {
  const wc = ctx.chatView?.webContents;
  if (!wc || wc.isDestroyed()) return { ok: false };
  apply(wc);
  const ok = await pollFrames(wc);
  const shouldReload =
    options?.reload === true ||
    (!rawPageState.conversations.length && rawPageState.status === 'loading' && !wc.isLoading());
  if (shouldReload) {
    try {
      const currentUrl = wc.getURL();
      if (currentUrl && /^https?:\/\//i.test(currentUrl)) {
        logger.info('chat-bridge', 'reloading chat webContents on refresh');
        wc.reload();
      } else {
        const target = process.env.OCTO_CHAT_URL || 'https://www.tiktok.com/messages';
        logger.info('chat-bridge', 'loading chat URL on refresh');
        wc.loadURL(target).catch(() => {});
      }
    } catch {
      /* view закрывается */
    }
  }
  return { ok };
}

module.exports = {
  SCHEME,
  SCHEME_PRIVILEGE,
  installProtocol,
  installIpc,
  getBridgeTokenForSender,
  attach,
  apply,
  startPolling,
  stopPolling,
  startPrewarmPolling,
  stopPrewarm,
  isPrewarming,
  refresh,
  resetState,
  clearProfileCache,
  clearSnapshotCache,
  clearMediaCache,
  getSnapshot,
  notifyAuxChanged,
  selectConversation,
  searchNewChatUsers,
  startNewChat,
  closeNewChat,
  setPendingNewChatTarget,
  clearPendingNewChatTarget,
  sendText,
  loadOlder,
};
