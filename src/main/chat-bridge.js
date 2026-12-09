'use strict';

/**
 * Мост между веб-движком TikTok Messages (`ctx.chatView`, включая вложенный
 * iframe Business Suite) и кастомным интерфейсом чата (`ctx.customChatView`).
 *
 * Также поднимает прокси-протокол `octo-chat-media://` для безопасной загрузки
 * медиа из CDN TikTok с cookies и Referer текущей сессии.
 */

const crypto = require('node:crypto');
const { ipcMain, net, protocol, session } = require('electron');
const { ctx } = require('./app-context');
const { isTikTokUrl, PARTITION } = require('./shared');
const { createChatBridgeCore, isAllowedMediaUrl } = require('./chat-bridge-core');
const logger = require('./logger');

const SCHEME = 'octo-chat-media';
const SCHEME_PRIVILEGE = {
  scheme: SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: false,
  },
};

const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
const MEDIA_CACHE_MAX = 120;
const MEDIA_CACHE_TTL_MS = 5 * 60 * 1000;
const MEDIA_CACHE_ITEM_MAX_BYTES = 256 * 1024;
const DIRTY_PREFIX = 'OCTO_CHAT_DIRTY';
const POLL_INTERVAL_MS = 1500;
const FRAME_EVAL_TIMEOUT_MS = 2500;

const bridgeToken = crypto.randomBytes(16).toString('hex');

let ipcInstalled = false;
let protocolInstalled = false;
const attachedWcs = new WeakSet();
const mediaCache = new Map();
const profileCache = new Map();
const PROFILE_CACHE_MAX = 1000;
let cachedBridgeScript = '';
let cachedBridgeScriptKey = '';

let pollTimer = null;
let dirtyDebounceTimer = null;
let pollInFlight = false;
let activeBridgeFrame = null;
let lastPushedSig = '';
let prevLoggedStatus = '';
let prevLoggedConvHas = false;
let prevLoggedHasIm = false;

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

function buildSnapshot() {
  const core = createChatBridgeCore(process.env.OCTO_E2E === '1');
  const streaksSummary = ctx.streaks || { count: 0, atRiskCount: 0, items: [] };
  const streakItems = Array.isArray(streaksSummary.items) ? streaksSummary.items : [];
  const rawMerged = core.mergeConversations(
    [],
    rawPageState.conversations,
    streakItems,
    rawPageState.selfUid,
  );

  let activeConvId = rawPageState.activeConvId || '';
  if (!activeConvId) {
    const activeConv = rawMerged.find((c) => c.isActive);
    if (activeConv) activeConvId = activeConv.id;
  }

  const hdr = rawPageState.activeHeader ? { ...rawPageState.activeHeader } : null;
  const mergedConvs = rawMerged.map((c) => {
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
    const repliesMod = require('./replies');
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
    slashCommands = (require('./plugins').getChatSlashCommands?.() || []).map((cmd) => ({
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
    mergedConvs.reduce((acc, item) => acc + (Number(item.unreadCount) || 0), 0);

  return {
    status: rawPageState.status || 'loading',
    selfUid: rawPageState.selfUid || '',
    activeConvId,
    activeHeader,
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
    cu: snap.customUi,
  });
  if (!force && sig === lastPushedSig) return;
  lastPushedSig = sig;
  try {
    const chatUi = require('./chat-ui');
    chatUi.pushSnapshot(snap);
  } catch {
    /* chat-ui ещё не инициализирован */
  }
}

function notifyAuxChanged() {
  if (!ctx.chatOpen || ctx.chatCustomUi === false) return;
  pushCurrentSnapshot(true);
}

function resetState() {
  activeBridgeFrame = null;
  lastPushedSig = '';
  prevLoggedStatus = '';
  prevLoggedConvHas = false;
  prevLoggedHasIm = false;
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
    conversations: Array.isArray(payload.conversations) ? payload.conversations.slice(0, 200) : [],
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
  const meta = {
    status: rawPageState.status,
    convCount: rawPageState.conversations.length,
    domCount: Number(payload.domCount) || 0,
    profileCount: Number(payload.profileCount) || 0,
    msgCount: rawPageState.messages.length,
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

    const deepAll = (selector, root = document, includeShadow = false) => {
      if (!root || typeof root.querySelectorAll !== 'function') return [];
      const out = [];
      const seen = new Set();
      try {
        for (const el of root.querySelectorAll(selector)) {
          seen.add(el);
          out.push(el);
        }
      } catch {}
      if (out.length && !includeShadow) return out;
      const walkShadow = (node) => {
        try {
          for (const el of node.querySelectorAll('*')) {
            if (!el.shadowRoot) continue;
            for (const hit of el.shadowRoot.querySelectorAll(selector)) {
              if (!seen.has(hit)) {
                seen.add(hit);
                out.push(hit);
              }
            }
            walkShadow(el.shadowRoot);
          }
        } catch {}
      };
      walkShadow(root);
      return out;
    };

    const getFiberEntries = (node) => {
      const out = [];
      if (!node || typeof node !== 'object') return out;
      try {
        for (const k of Object.getOwnPropertyNames(node)) {
          if (k.startsWith('__reactProps$')) out.push({ kind: 'props', val: node[k] });
          else if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) {
            out.push({ kind: 'fiber', val: node[k] });
          } else if (k.startsWith('__reactContainer$')) {
            const rf = node[k]?._internalRoot?.current || node[k]?.current;
            if (rf) out.push({ kind: 'fiber', val: rf });
          }
        }
      } catch {}
      return out;
    };

    const findReactNodes = (el, maxUp = 2) => {
      const out = [];
      let cur = el;
      for (let i = 0; i <= maxUp && cur; i += 1) {
        const entries = getFiberEntries(cur);
        if (entries.length) out.push({ node: cur, entries });
        cur = cur.parentElement;
      }
      return out;
    };

    const knownProfiles = new Map();
    const knownConvProfiles = new Map();
    let cachedFiberProfiles = new Map();
    let lastFiberProfileScanAt = 0;

    const isUsefulProfileName = (s, peerUid = '') => {
      const t = String(s || '').trim();
      return Boolean(t && t !== 'TikTok' && (!peerUid || t !== String(peerUid)) && !/^@?\\d{5,}$/.test(t));
    };

    const recordProfile = (map, uidHint, rawObj) => {
      if (!rawObj || typeof rawObj !== 'object') return;
      const obj =
        rawObj.user ||
        rawObj.userInfo ||
        rawObj.user_info ||
        rawObj.profile ||
        rawObj.baseInfo ||
        rawObj.simpleUser ||
        rawObj.author ||
        rawObj.member ||
        rawObj.data ||
        rawObj;
      if (!obj || typeof obj !== 'object') return;
      const hint = String(uidHint || '').trim();
      const numericCand = [obj.uid, obj.userId, obj.user_id, hint, obj.id]
        .map((v) => String(v || '').trim())
        .find((v) => /^\\d{5,24}$/.test(v));
      const uid =
        numericCand ||
        String(obj.uid || obj.userId || obj.user_id || obj.id || hint || obj.secUid || '').trim();
      if (!uid || uid.length > 64 || uid.includes(':')) return;
      const nickname =
        obj.nickname ||
        obj.nickName ||
        obj.nick_name ||
        obj.displayName ||
        obj.display_name ||
        obj.remarkName ||
        obj.remark_name ||
        obj.name ||
        '';
      const uniqueId =
        obj.uniqueId ||
        obj.unique_id ||
        obj.username ||
        obj.userName ||
        obj.user_name ||
        obj.handle ||
        '';
      const avatarThumb =
        core.pickFirstUrl(obj.avatarThumb) ||
        core.pickFirstUrl(obj.avatar_thumb) ||
        core.pickFirstUrl(obj.avatarMedium) ||
        core.pickFirstUrl(obj.avatar_medium) ||
        core.pickFirstUrl(obj.avatarLarger) ||
        core.pickFirstUrl(obj.avatar_larger) ||
        core.pickFirstUrl(obj.avatarUrl) ||
        core.pickFirstUrl(obj.avatar_url) ||
        core.pickFirstUrl(obj.avatar) ||
        core.pickFirstUrl(obj) ||
        '';
      if (!nickname && !uniqueId && !avatarThumb) return;

      const writeEntry = (key) => {
        if (!key || key.length > 64 || key.includes(':')) return;
        const prev = map.get(key) || {};
        const next = {
          uid: key,
          nickname: isUsefulProfileName(nickname)
            ? String(nickname).trim()
            : prev.nickname || (isUsefulProfileName(prev.nickname) ? prev.nickname : '') || '',
          uniqueId: String(uniqueId || prev.uniqueId || '').trim(),
          avatarThumb: avatarThumb || prev.avatarThumb || '',
        };
        map.set(key, next);
        if (knownProfiles.size > 600 && !knownProfiles.has(key)) {
          const firstKey = knownProfiles.keys().next().value;
          if (firstKey !== undefined) knownProfiles.delete(firstKey);
        }
        knownProfiles.set(key, next);
      };
      writeEntry(uid);
      if (/^\\d{5,24}$/.test(hint) && hint !== uid) {
        writeEntry(hint);
      }
    };

    const walkGraph = (root, visitor, maxVisits = 70, maxDepth = 4) => {
      if (!root || typeof root !== 'object') return null;
      const seen = new Set();
      const queue = [{ obj: root, depth: 0 }];
      let visits = 0;
      while (queue.length && visits < maxVisits) {
        const cur = queue.shift();
        const obj = cur.obj;
        if (!obj || typeof obj !== 'object' || seen.has(obj)) continue;
        seen.add(obj);
        visits += 1;
        let res = null;
        try {
          res = visitor(obj);
        } catch {
          res = null;
        }
        if (res) return res;
        if (cur.depth >= maxDepth) continue;
        try {
          const keys = Object.keys(obj);
          for (let i = 0; i < Math.min(keys.length, 32); i += 1) {
            const k = keys[i];
            if (
              k === 'window' ||
              k === 'self' ||
              k === 'document' ||
              k === 'parent' ||
              k === 'return'
            ) {
              continue;
            }
            let val;
            try {
              val = obj[k];
            } catch {
              continue;
            }
            if (val && typeof val === 'object') {
              queue.push({ obj: val, depth: cur.depth + 1 });
            }
          }
        } catch {}
      }
      return null;
    };

    const collectValues = (container) => {
      if (!container || typeof container !== 'object') return null;
      if (Array.isArray(container)) return container;
      if (typeof container.toArray === 'function') {
        try {
          const arr = container.toArray();
          if (Array.isArray(arr)) return arr;
        } catch {}
      }
      if (typeof container.values === 'function') {
        try {
          return Array.from(container.values());
        } catch {}
      }
      if (container instanceof Map) return Array.from(container.values());
      return Object.values(container);
    };

    const safeCall = (obj, method, ...args) => {
      if (!obj || typeof obj[method] !== 'function') return null;
      try {
        const res = obj[method](...args);
        if (res && typeof res.then === 'function') return null;
        return res;
      } catch {
        return null;
      }
    };

    const isTelemetryObj = (obj) =>
      Boolean(
        obj &&
          typeof obj === 'object' &&
          ('aggBuckets' in obj || 'sendBatch' in obj || 'reportEvent' in obj),
      );

    let cachedIm = null;
    let cachedImConfirmed = false;
    const hookedManagers = new WeakSet();
    let dirtyTimer = null;
    let lastDiscoveryAt = 0;

    const pingDirty = (delay = 140) => {
      if (dirtyTimer) clearTimeout(dirtyTimer);
      dirtyTimer = setTimeout(() => {
        dirtyTimer = null;
        try {
          console.debug(DIRTY_PREFIX + ' ' + TOKEN);
        } catch {}
      }, delay);
    };

    const isImObj = (obj) => {
      if (!obj || typeof obj !== 'object' || isTelemetryObj(obj)) return false;
      return (
        (typeof obj.getConversationList === 'function' || typeof obj.resolve === 'function') &&
        Boolean(
          obj.event?.subscribe ||
            obj.event?.on ||
            obj.on ||
            obj.ctx?.option ||
            obj.option?.userId ||
            obj.conversationMap ||
            obj.__internal_ctx,
        )
      );
    };

    const isImFallback = (obj) =>
      Boolean(
        obj &&
          typeof obj === 'object' &&
          !isTelemetryObj(obj) &&
          typeof obj.resolve === 'function' &&
          (obj.event?.subscribe || obj.event?.on || obj.on || obj.__internal_ctx),
      );

    const findBytedIM = () => {
      if (window.__octoMockBytedIM && typeof window.__octoMockBytedIM === 'object') {
        return window.__octoMockBytedIM;
      }
      const now = Date.now();
      if (
        cachedIm &&
        (isImObj(cachedIm) || isImFallback(cachedIm)) &&
        (cachedImConfirmed || (lastDiscoveryAt && now - lastDiscoveryAt < 2000))
      ) {
        return cachedIm;
      }
      if (lastDiscoveryAt && now - lastDiscoveryAt < 900) return cachedIm;
      lastDiscoveryAt = now;

      let fallbackIm = null;
      const pickIm = (o) => {
        if (!o || typeof o !== 'object') return null;
        if (isImObj(o)) return o;
        if (o.__internal_ctx && isImObj(o.__internal_ctx)) return o.__internal_ctx;
        if (!fallbackIm && isImFallback(o)) fallbackIm = o;
        return null;
      };

      const scanFiber = (fiber) => {
        if (!fiber || typeof fiber !== 'object') return null;
        const fromProps = walkGraph(fiber.memoizedProps, pickIm, 45, 3);
        if (fromProps) return fromProps;

        let hook = fiber.memoizedState;
        for (let i = 0; i < 24 && hook && typeof hook === 'object'; i += 1) {
          const hs = hook.memoizedState;
          if (hs && typeof hs === 'object') {
            const direct = pickIm(hs) || (hs.current ? pickIm(hs.current) : null);
            if (direct) return direct;
            const fromHook = walkGraph(hs, pickIm, 25, 2);
            if (fromHook) return fromHook;
          }
          hook = hook.next;
        }

        const ctxVal = fiber.type?._context?._currentValue;
        if (ctxVal && typeof ctxVal === 'object') {
          const hit = pickIm(ctxVal) || walkGraph(ctxVal, pickIm, 25, 2);
          if (hit) return hit;
        }
        let dep = fiber.dependencies?.firstContext;
        for (let i = 0; i < 12 && dep && typeof dep === 'object'; i += 1) {
          const val = dep.context?._currentValue;
          if (val && typeof val === 'object') {
            const hit = pickIm(val) || walkGraph(val, pickIm, 25, 2);
            if (hit) return hit;
          }
          dep = dep.next;
        }
        return null;
      };

      const searchFiberDown = (startFiber) => {
        const queue = [startFiber];
        const visited = new Set();
        let count = 0;
        while (queue.length && count < 500) {
          const cur = queue.shift();
          if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
          visited.add(cur);
          count += 1;
          const found = scanFiber(cur);
          if (found) return found;
          if (cur.child) queue.push(cur.child);
          if (cur.sibling) queue.push(cur.sibling);
        }
        return null;
      };

      const roots = [];
      const seenRoots = new Set();
      const addRoot = (el) => {
        if (el && !seenRoots.has(el)) {
          seenRoots.add(el);
          roots.push(el);
        }
      };
      for (const el of [
        document.querySelector('[data-e2e="dm-new-conversation-list"]'),
        document.querySelector('[data-e2e="dm-new-message-list"]'),
        document.querySelector('[data-e2e="dm-new-chat-bottom"]'),
        document.querySelector('[class*="ConversationList" i]'),
        document.querySelector('[class*="SessionList" i]'),
        document.querySelector('[class*="ChatList" i]'),
        document.querySelector('[class*="MessageList" i]'),
        document.querySelector('[class*="ChatDetail" i]'),
        document.querySelector('[class*="ChatMain" i]'),
        document.querySelector('[role="list"]'),
        document.getElementById('app'),
        document.getElementById('root'),
        document.querySelector('[id*="garfish" i]'),
        document.querySelector('[id*="business" i]'),
        document.querySelector('[id*="im" i]'),
      ]) {
        addRoot(el);
      }
      if (document.body) {
        const bodyChildren = document.body.children;
        for (let i = 0; i < Math.min(bodyChildren.length, 6); i += 1) {
          addRoot(bodyChildren[i]);
        }
        addRoot(document.body);
      }

      for (const root of roots) {
        for (const entry of getFiberEntries(root)) {
          if (entry.kind === 'props') {
            const hit = walkGraph(entry.val, pickIm, 65, 4);
            if (hit) {
              cachedIm = hit;
              return hit;
            }
            continue;
          }
          let fiber = entry.val;
          for (let step = 0; step < 30 && fiber; step += 1) {
            const hit = scanFiber(fiber);
            if (hit) {
              cachedIm = hit;
              return hit;
            }
            fiber = fiber.return;
          }
          if (entry.val) {
            const down = searchFiberDown(entry.val);
            if (down) {
              cachedIm = down;
              return down;
            }
          }
        }
      }

      if (fallbackIm) {
        cachedIm = fallbackIm;
        return fallbackIm;
      }
      return null;
    };

    const isStoreStateLike = (st) =>
      Boolean(
        st &&
          typeof st === 'object' &&
          (st.conversationMap ||
            st.messageMap ||
            st.activeConversationId !== undefined ||
            st.conversations),
      );

    const readStoreInfo = (im) => {
      let storeState = null;
      let storeObj = null;
      const tryStore = (cand) => {
        if (!cand || typeof cand !== 'object' || storeState) return;
        for (const s of [cand.store, cand]) {
          const st = safeCall(s, 'getState');
          if (isStoreStateLike(st)) {
            storeState = st;
            storeObj = s;
            return;
          }
        }
      };

      if (im) {
        for (const target of [im, im.__internal_ctx]) {
          if (!target || typeof target.resolve !== 'function') continue;
          for (const name of ['storeProxy', 'storePlugin', 'StorePlugin']) {
            try {
              tryStore(target.resolve(name));
            } catch {}
            if (storeState) break;
          }
          if (storeState) break;
        }
        if (!storeState && im.plugin) {
          const list = collectValues(im.plugin._plugins || im.plugin.plugins || im.plugin) || [];
          for (const p of list.slice(0, 16)) {
            tryStore(p);
            if (storeState) break;
          }
        }
      }

      if (!storeState) {
        const probes = [
          document.querySelector('[data-e2e="dm-new-message-list"]'),
          document.querySelector('[data-e2e="dm-new-conversation-list"]'),
          document.querySelector('[data-e2e="dm-new-chat-bottom"]'),
          document.getElementById('app'),
          document.getElementById('root'),
        ].filter(Boolean);
        for (const probe of probes) {
          if (storeState) break;
          for (const entry of getFiberEntries(probe)) {
            let fiber = entry.kind === 'fiber' ? entry.val : null;
            for (let step = 0; step < 26 && fiber && !storeState; step += 1) {
              walkGraph(
                fiber.memoizedProps,
                (o) => {
                  tryStore(o);
                  return storeState;
                },
                35,
                3,
              );
              fiber = fiber.return;
            }
          }
        }
      }

      return { storeState, storeObj };
    };

    const scanProfileContainer = (container, map, depth = 0, seen = new Set()) => {
      if (!container || typeof container !== 'object' || depth > 3 || seen.has(container)) return;
      seen.add(container);
      const hintForKey = (k, selfUidHint = '') => {
        const s = String(k || '').trim();
        if (/^\\d{6,24}$/.test(s)) return s;
        if (s.includes(':')) return core.extractPeerUidFromConvId(s, selfUidHint) || '';
        return s;
      };
      if (container instanceof Map || typeof container.entries === 'function') {
        try {
          let n = 0;
          for (const [k, v] of container.entries()) {
            if (n++ > 400) break;
            if (v && typeof v === 'object') {
              recordProfile(map, hintForKey(k), v);
              if (depth < 2 && (v instanceof Map || Array.isArray(v))) {
                scanProfileContainer(v, map, depth + 1, seen);
              }
            }
          }
        } catch {}
        return;
      }
      for (const [k, v] of Object.entries(container).slice(0, 400)) {
        if (!v || typeof v !== 'object') continue;
        recordProfile(map, hintForKey(k), v);
        if (
          depth < 2 &&
          (/(?:user|profile|member|contact|account|peer|participant|author|info|cache|entities|byId|byUid|map)/i.test(
            k,
          ) ||
            v instanceof Map)
        ) {
          scanProfileContainer(v, map, depth + 1, seen);
        }
      }
    };

    const isProfileDictLike = (val) => {
      if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
      if (val instanceof Map && val.size > 0) {
        let checked = 0;
        for (const [k, v] of val.entries()) {
          if (checked++ >= 4) break;
          if (/^\\d{6,24}$/.test(String(k || '')) && v && typeof v === 'object') return true;
          if (v && typeof v === 'object' && (v.nickname || v.nickName || v.uniqueId || v.unique_id)) {
            return true;
          }
        }
        return false;
      }
      const keys = Object.keys(val);
      if (!keys.length || keys.length > 500) return false;
      let uidKeys = 0;
      for (let i = 0; i < Math.min(keys.length, 6); i += 1) {
        const k = keys[i];
        const entry = val[k];
        if (!entry || typeof entry !== 'object') continue;
        if (/^\\d{6,24}$/.test(k)) uidKeys += 1;
        if (entry.nickname || entry.nickName || entry.uniqueId || entry.unique_id) return true;
      }
      return uidKeys >= 1;
    };

    const scanFiberProfiles = (im) => {
      const now = Date.now();
      if (now - lastFiberProfileScanAt < 3000) return cachedFiberProfiles;
      lastFiberProfileScanAt = now;
      const found = new Map();
      const probes = [
        deepAll('[data-e2e="dm-new-conversation-list"], [class*="SessionList" i], [class*="ConversationList" i]')[0],
        deepAll('[data-e2e="chat-list-item"], [data-e2e="dm-new-conversation-item"], [class*="SessionItem" i], [class*="ConversationItem" i]')[0],
        document.getElementById('app'),
        document.getElementById('root'),
        document.querySelector('[id*="garfish" i]'),
        document.querySelector('[id*="business" i]'),
        document.querySelector('[id*="im" i]'),
      ].filter(Boolean);

      const inspectObj = (root) => {
        if (!root || typeof root !== 'object') return;
        const states = [];
        const stDirect = safeCall(root, 'getState');
        if (stDirect && typeof stDirect === 'object') states.push(stDirect);
        const stStore = root.store ? safeCall(root.store, 'getState') : null;
        if (stStore && typeof stStore === 'object') states.push(stStore);
        for (const st of states) {
          for (const key of Object.keys(st).slice(0, 48)) {
            const val = st[key];
            if (!val || typeof val !== 'object') continue;
            if (
              /(?:user|profile|member|contact|account|peer|participant|author|info|cache|entities|byId|byUid)/i.test(
                key,
              ) ||
              isProfileDictLike(val)
            ) {
              scanProfileContainer(val, found, 0);
            }
          }
        }
        for (const key of Object.keys(root).slice(0, 32)) {
          const val = root[key];
          if (!val || typeof val !== 'object') continue;
          if (
            /(?:user|profile|member|contact|account|peer|participant|author|info|cache|entities|byId|byUid)/i.test(
              key,
            ) ||
            isProfileDictLike(val)
          ) {
            recordProfile(found, '', val);
            scanProfileContainer(val, found, 0);
          }
        }
      };

      if (im) {
        for (const target of [im, im.__internal_ctx]) {
          if (!target || typeof target.resolve !== 'function') continue;
          for (const name of ['userManager', 'profileManager', 'contactManager', 'userStore', 'userProxy']) {
            try {
              const resolved = target.resolve(name);
              if (resolved && typeof resolved === 'object') inspectObj(resolved);
            } catch {}
          }
        }
      }

      const inspectFiber = (fiber) => {
        if (!fiber || typeof fiber !== 'object') return;
        inspectObj(fiber.memoizedProps);
        let hook = fiber.memoizedState;
        for (let h = 0; h < 24 && hook; h += 1) {
          const ms = hook.memoizedState;
          if (ms && typeof ms === 'object') {
            inspectObj(ms);
            if (ms.current && typeof ms.current === 'object') inspectObj(ms.current);
          }
          const qState = hook.queue?.lastRenderedState;
          if (qState && typeof qState === 'object') inspectObj(qState);
          hook = hook.next;
        }
        const ctxVal = fiber.type?._context?._currentValue;
        if (ctxVal && typeof ctxVal === 'object') inspectObj(ctxVal);
        let dep = fiber.dependencies?.firstContext;
        for (let d = 0; d < 12 && dep; d += 1) {
          const depVal = dep.context?._currentValue ?? dep.memoizedValue;
          if (depVal && typeof depVal === 'object') inspectObj(depVal);
          dep = dep.next;
        }
      };

      for (const probe of probes) {
        for (const rn of findReactNodes(probe, 2)) {
          for (const entry of rn.entries) {
            if (entry.kind === 'props') inspectObj(entry.val);
            let fiber = entry.kind === 'fiber' ? entry.val : null;
            for (let step = 0; step < 32 && fiber; step += 1) {
              inspectFiber(fiber);
              fiber = fiber.return;
            }
          }
        }
      }

      const bfsRoots = [
        document.getElementById('app'),
        document.getElementById('root'),
        document.querySelector('[id*="garfish" i]'),
        document.querySelector('[id*="business" i]'),
        document.querySelector('[id*="im" i]'),
      ].filter(Boolean);
      if (document.body) {
        for (let i = 0; i < Math.min(document.body.children.length, 4); i += 1) {
          bfsRoots.push(document.body.children[i]);
        }
      }
      const seenBfs = new Set();
      let bfsCount = 0;
      for (const rootEl of bfsRoots) {
        if (bfsCount >= 800) break;
        for (const entry of getFiberEntries(rootEl)) {
          if (entry.kind !== 'fiber' || !entry.val) continue;
          const queue = [entry.val];
          while (queue.length && bfsCount < 800) {
            const cur = queue.shift();
            if (!cur || typeof cur !== 'object' || seenBfs.has(cur)) continue;
            seenBfs.add(cur);
            bfsCount += 1;
            inspectFiber(cur);
            if (cur.child) queue.push(cur.child);
            if (cur.sibling) queue.push(cur.sibling);
          }
        }
      }

      cachedFiberProfiles = found;
      return found;
    };

    const extractUserLookup = (im, storeState, imConvs = []) => {
      const map = new Map(knownProfiles);
      if (storeState && typeof storeState === 'object') {
        for (const key of Object.keys(storeState).slice(0, 48)) {
          const val = storeState[key];
          if (!val || typeof val !== 'object') continue;
          if (
            /(?:user|profile|member|contact|account|peer|participant|author|info|cache|entities|byId|byUid)/i.test(
              key,
            ) ||
            isProfileDictLike(val)
          ) {
            scanProfileContainer(val, map, 0);
          }
        }
      }
      for (const conv of Array.isArray(imConvs) ? imConvs : []) {
        if (!conv || typeof conv !== 'object') continue;
        for (const k of ['peerUser', 'toUser', 'otherUser', 'user', 'profile']) {
          if (conv[k] && typeof conv[k] === 'object') recordProfile(map, '', conv[k]);
        }
        for (const listKey of ['participants', 'members']) {
          const list = collectValues(conv[listKey]);
          if (Array.isArray(list)) {
            for (const item of list.slice(0, 12)) recordProfile(map, '', item);
          }
        }
      }
      for (const [uid, obj] of scanFiberProfiles(im).entries()) {
        recordProfile(map, uid, obj);
      }
      return map;
    };

    const readSelfUid = (im, storeState) => {
      const uid =
        im?.ctx?.option?.userId ||
        im?.option?.userId ||
        storeState?.userId ||
        storeState?.selfUid ||
        '';
      if (uid) return String(uid);
      try {
        const txt =
          document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent ||
          document.getElementById('SIGI_STATE')?.textContent ||
          '';
        const m = txt.match(/"uid":"(\\d+)"/);
        if (m) return m[1];
      } catch {}
      return '';
    };

    const cleanDomText = (node) => {
      if (!node) return '';
      try {
        const clone = node.cloneNode(true);
        clone
          .querySelectorAll(
            '.octo-streak-badge, .octo-badge, [data-octo-badge], .octo-dm-sticker-fallback',
          )
          .forEach((n) => n.remove());
        return (clone.textContent || '').trim();
      } catch {
        return (node.textContent || '').trim();
      }
    };

    const resolveRowFiberInfo = (el, userLookup) => {
      let fiberConv = null;
      let keyHintConvId = '';
      let keyHintPeerUid = '';
      const isConvCandidate = (o) =>
        o &&
        typeof o === 'object' &&
        (o.coreInfo ||
          o.conversationId ||
          o.conversation_id ||
          o.convId ||
          o.sessionId ||
          o.conversationShortId ||
          o.peerUid ||
          o.peerUserId ||
          o.toUserId ||
          o.to_user_id ||
          o.otherUserId ||
          o.other_user_id ||
          o.targetUserId ||
          (o.id && o.lastMessage));
      const checkKeyHint = (rawKey) => {
        if (typeof rawKey !== 'string') return;
        const k = rawKey.trim();
        if (!k) return;
        if (!keyHintConvId && /^\\d+:\\d+:\\d+:\\d+/.test(k)) keyHintConvId = k;
        else if (!keyHintPeerUid && /^\\d{6,24}$/.test(k)) keyHintPeerUid = k;
      };
      const tryHarvest = (root) => {
        if (!root || typeof root !== 'object') return;
        for (const k of ['user', 'profile', 'peer', 'targetUser', 'participant', 'toUser', 'otherUser', 'userInfo']) {
          if (root[k] && typeof root[k] === 'object') recordProfile(userLookup, '', root[k]);
        }
        walkGraph(
          root,
          (o) => {
            if (!fiberConv && isConvCandidate(o)) fiberConv = o;
            if (
              o &&
              typeof o === 'object' &&
              (o.nickname || o.nickName || o.uniqueId || o.unique_id || o.avatarThumb) &&
              (o.uid || o.userId || o.user_id)
            ) {
              recordProfile(userLookup, '', o);
            }
            return null;
          },
          35,
          3,
        );
      };

      const attrConv = el.getAttribute?.('data-conversation-id') || '';
      const attrPeer = el.getAttribute?.('data-peer-uid') || el.getAttribute?.('data-uid') || '';
      if (attrConv) keyHintConvId = attrConv;
      if (attrPeer) keyHintPeerUid = attrPeer;

      for (const rn of findReactNodes(el, 2)) {
        for (const entry of rn.entries) {
          if (entry.kind === 'props') {
            tryHarvest(entry.val);
          } else if (entry.kind === 'fiber') {
            let fiber = entry.val;
            for (let step = 0; step < 12 && fiber; step += 1) {
              checkKeyHint(fiber.key);
              tryHarvest(fiber.memoizedProps);
              let hook = fiber.memoizedState;
              for (let h = 0; h < 12 && hook; h += 1) {
                const ms = hook.memoizedState;
                if (ms && typeof ms === 'object') {
                  tryHarvest(ms);
                  if (ms.current && typeof ms.current === 'object') tryHarvest(ms.current);
                }
                hook = hook.next;
              }
              const convHasName = Boolean(
                fiberConv &&
                  (fiberConv.title ||
                    fiberConv.name ||
                    fiberConv.nickname ||
                    fiberConv.coreInfo?.name ||
                    fiberConv.coreInfo?.nickname),
              );
              if (fiberConv && convHasName) break;
              fiber = fiber.return;
            }
          }
        }
      }
      if (!fiberConv && (keyHintConvId || keyHintPeerUid)) {
        return { id: keyHintConvId, peerUid: keyHintPeerUid };
      }
      if (fiberConv && (keyHintConvId || keyHintPeerUid)) {
        return {
          ...fiberConv,
          id: fiberConv.id || fiberConv.conversationId || keyHintConvId,
          peerUid: fiberConv.peerUid || keyHintPeerUid,
        };
      }
      return fiberConv;
    };

    const readDomConversations = (selfUid, userLookup) => {
      const selectors = [
        '[data-e2e="chat-list-item"]',
        '[data-e2e="dm-new-conversation-item"]',
        '[class*="DivItemWrapper" i]',
        '[class*="ConversationItem" i]',
        '[class*="SessionItem" i]',
        '[class*="ContactItem" i]',
        '[class*="ChatItem" i]',
        '[class*="ListItem" i]',
      ];
      const filterCandidates = (list) => {
        const set = new Set(list);
        return list.filter((el) => {
          if (
            !el ||
            el.closest('[class*="octo-"]') ||
            el.closest('[role="menu"], [role="dialog"], [class*="DivSideNavContainer"]')
          ) {
            return false;
          }
          const rect = el.getBoundingClientRect?.();
          if (rect && (rect.width > 0 || rect.height > 0) && rect.height < 32) return false;
          for (const other of set) {
            if (other !== el && el.contains(other)) return false;
          }
          return true;
        });
      };

      let nodes = [];
      for (const sel of selectors) {
        const filtered = filterCandidates(deepAll(sel));
        if (filtered.length) {
          nodes = filtered;
          break;
        }
      }
      if (!nodes.length) {
        const listRoot = deepAll(
          '[data-e2e="dm-new-conversation-list"], [class*="ConversationList" i], [class*="SessionList" i], [class*="ChatList" i], [class*="InboxList" i]',
        )[0];
        if (listRoot) {
          const ariaRows = filterCandidates(
            Array.from(listRoot.querySelectorAll('[role="listitem"], [role="option"], [role="row"]')),
          );
          if (ariaRows.length) {
            nodes = ariaRows;
          } else {
            const structRows = Array.from(listRoot.querySelectorAll('div, li, a')).filter((el) => {
              if (el.closest('[class*="octo-"], [role="menu"], [role="dialog"]')) return false;
              const r = el.getBoundingClientRect?.();
              if (!r || r.width < 160 || r.height < 44 || r.height > 120) return false;
              const txt = (el.textContent || '').trim();
              return Boolean(el.querySelector('img')) || (txt.length > 0 && txt.length <= 240);
            });
            nodes = filterCandidates(structRows);
          }
        }
      }

      const out = [];
      for (let idx = 0; idx < Math.min(nodes.length, 150); idx += 1) {
        const el = nodes[idx];
        el.dataset.octoBridgeIdx = String(idx);

        const fiberConv = resolveRowFiberInfo(el, userLookup);

        const looksLikeTimeLabel = (s) => {
          const t = String(s || '').trim();
          if (!t || t.length > 24) return false;
          return /^(?:\\d{1,2}:\\d{2}(?:\\s*[AP]M)?|\\d{4}[./-]\\d{1,2}[./-]\\d{1,2}|\\d{1,2}[./-]\\d{1,2}(?:[./-]\\d{2,4})?|\\d+\\s*(?:с|м|мин|ч|д|нед|s|m|min|h|d|w)|вчера|сегодня|yesterday|today|今日|昨日|오늘|어제|пн|вт|ср|чт|пт|сб|вс|mon|tue|wed|thu|fri|sat|sun)$/i.test(
            t,
          );
        };
        const pickInnermost = (matches, pred) => {
          const arr = Array.from(matches || []);
          for (let i = arr.length - 1; i >= 0; i -= 1) {
            const node = arr[i];
            if (!pred || pred(node)) return node;
          }
          return null;
        };

        const timeSelector = '[data-e2e*="time" i], [class*="Time" i], time';
        const timeMatches = Array.from(el.querySelectorAll(timeSelector));
        const timeEl = pickInnermost(timeMatches, (n) => {
          if (n.querySelector(timeSelector)) return false;
          return looksLikeTimeLabel(cleanDomText(n));
        });
        const timeLabel = timeEl ? cleanDomText(timeEl) : '';

        const snippetSelector =
          '[data-e2e*="preview" i], [data-e2e*="extract" i], [class*="Extract" i], [class*="Preview" i], [class*="LastMsg" i]';
        const snippetMatches = Array.from(el.querySelectorAll(snippetSelector));
        const snippetEl =
          pickInnermost(
            snippetMatches,
            (n) => !n.querySelector(snippetSelector) && (!timeEl || !n.contains(timeEl)),
          ) ||
          pickInnermost(snippetMatches, (n) => !timeEl || !n.contains(timeEl)) ||
          pickInnermost(snippetMatches, () => true);

        const nameSelector =
          '[data-e2e="dm-new-conversation-nickname"], [data-e2e*="nickname" i], [class*="Nickname" i], [class*="UserName" i], [class*="Title" i], [class*="Name" i]';
        const nameMatches = Array.from(el.querySelectorAll(nameSelector));
        const nameEl =
          pickInnermost(
            nameMatches,
            (n) =>
              (!snippetEl || !n.contains(snippetEl)) && (!timeEl || !n.contains(timeEl)),
          ) || el.querySelector('strong, h3, h4');

        const badgeEl = el.querySelector(
          '[data-e2e*="unread" i], [class*="Unread" i], [class*="Badge" i]:not(.octo-streak-badge):not(.octo-badge):not([data-octo-badge])',
        );
        const imgEl = el.querySelector('[class*="Avatar" i] img[src], img[src]');
        let bgUrl = '';
        if (!imgEl) {
          const avNode = el.querySelector('[class*="Avatar" i]') || el;
          const bgRaw =
            avNode?.style?.backgroundImage ||
            (avNode ? getComputedStyle(avNode).backgroundImage : '');
          const bgMatch = /url\\(["']?([^"')]+)["']?\\)/i.exec(bgRaw || '');
          if (bgMatch) bgUrl = bgMatch[1];
        }

        const rawLines = cleanDomText(el)
          .split('\\n')
          .map((s) => s.trim())
          .filter(Boolean);
        const title = cleanDomText(nameEl) || rawLines[0] || '';
        let rawSnippet = '';
        if (snippetEl) {
          if (timeEl && snippetEl.contains(timeEl)) {
            try {
              const sClone = snippetEl.cloneNode(true);
              sClone.querySelectorAll(timeSelector).forEach((tNode) => tNode.remove());
              rawSnippet = cleanDomText(sClone);
            } catch {
              rawSnippet = cleanDomText(snippetEl);
            }
          } else {
            rawSnippet = cleanDomText(snippetEl);
          }
        }
        let lastText = rawSnippet || (rawLines.length > 1 ? rawLines[1] : '') || '';
        if (timeLabel && lastText.endsWith(timeLabel)) {
          lastText = lastText.slice(0, -timeLabel.length).trim();
        }
        const badgeNum = parseInt(cleanDomText(badgeEl), 10);
        const unreadCount = Number.isFinite(badgeNum) && badgeNum > 0 ? badgeNum : 0;
        const avatarUrl = imgEl?.currentSrc || imgEl?.getAttribute('src') || bgUrl || '';
        const ariaSelected = el.getAttribute('aria-selected') === 'true';
        const cls = String(el.className || '');
        const isActive =
          ariaSelected ||
          /(?:active|selected|current)/i.test(cls) ||
          Boolean(el.querySelector('[aria-selected="true"]'));

        const base = fiberConv ? core.normalizeConversation(fiberConv, selfUid, userLookup) : null;
        const validAvatar = core.isValidUrl(avatarUrl) ? avatarUrl : base?.avatarUrl || '';
        const resolvedConvId = base?.id || el.getAttribute('data-conversation-id') || '';
        const resolvedPeerUid = base?.peerUid || '';
        if (resolvedPeerUid && (isUsefulProfileName(title, resolvedPeerUid) || validAvatar)) {
          recordProfile(userLookup, resolvedPeerUid, {
            uid: resolvedPeerUid,
            nickname: isUsefulProfileName(title, resolvedPeerUid) ? title : '',
            avatarThumb: validAvatar,
          });
        }
        if (resolvedConvId && (isUsefulProfileName(title, resolvedPeerUid) || validAvatar)) {
          const prevConv = knownConvProfiles.get(resolvedConvId) || {};
          knownConvProfiles.set(resolvedConvId, {
            title: isUsefulProfileName(title, resolvedPeerUid) ? title : prevConv.title || '',
            avatarUrl: validAvatar || prevConv.avatarUrl || '',
          });
        }

        const domObj = core.normalizeConversation(
          {
            id: resolvedConvId,
            peerUid: resolvedPeerUid,
            title: isUsefulProfileName(title, resolvedPeerUid) ? title : base?.title || title || '',
            handle: base?.handle || '',
            avatarUrl: validAvatar,
            lastText: lastText || base?.lastText || '',
            lastTime: base?.lastTime || 0,
            timeLabel: timeLabel || base?.timeLabel || '',
            unreadCount: Math.max(unreadCount, base?.unreadCount || 0),
            isActive: isActive || Boolean(base?.isActive),
            isPinned: Boolean(base?.isPinned),
            isMuted: Boolean(base?.isMuted),
            isGroup: Boolean(base?.isGroup),
            domIndex: idx,
          },
          selfUid,
          userLookup,
        );
        if (domObj) out.push(domObj);
      }
      return out;
    };

    const isConvLike = (obj) => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
      const raw = obj.instance && typeof obj.instance === 'object' ? obj.instance : obj;
      return Boolean(
        raw.coreInfo ||
          raw.conversationId ||
          raw.conversation_id ||
          (raw.id && (raw.lastMessage || raw.unreadCount !== undefined)),
      );
    };

    const scanConvContainers = (root, out, depth = 0, seen = new Set()) => {
      if (!root || typeof root !== 'object' || depth > 1 || seen.has(root) || out.length) return;
      seen.add(root);
      for (const k of Object.keys(root).slice(0, 20)) {
        if (k === '__internal_ctx' || k === 'aggBuckets' || k === 'disposed') continue;
        let val;
        try {
          val = root[k];
        } catch {
          continue;
        }
        if (!val || typeof val !== 'object') continue;
        const arr = collectValues(val);
        if (Array.isArray(arr) && arr.length && arr.some(isConvLike)) {
          for (const item of arr) {
            const conv = item?.instance || item;
            if (conv && typeof conv === 'object') out.push(conv);
          }
          return;
        }
        if (!Array.isArray(val) && !(val instanceof Map) && depth < 1) {
          scanConvContainers(val, out, depth + 1, seen);
          if (out.length) return;
        }
      }
    };

    const readImConversations = (im, storeState) => {
      const out = [];
      const pushList = (arr) => {
        if (!Array.isArray(arr) || !arr.length) return false;
        if (!arr.some(isConvLike)) return false;
        for (const item of arr) {
          const conv = item?.instance || item;
          if (conv && typeof conv === 'object') out.push(conv);
        }
        return true;
      };

      for (const src of [
        storeState?.conversationMap,
        storeState?.conversations,
        storeState?.conversationList,
        im?.conversationMap,
      ]) {
        if (!src) continue;
        if (pushList(collectValues(src))) break;
      }

      if (!out.length && im) {
        for (const m of ['getConversationList', 'getAllConversations', 'getConversations']) {
          if (pushList(collectValues(safeCall(im, m)))) break;
        }
      }
      if (!out.length && im) {
        let cm = null;
        try {
          cm =
            im.resolve?.('conversationManager') ||
            im.__internal_ctx?.resolve?.('conversationManager') ||
            im.__internal_ctx?.conversationManager ||
            null;
        } catch {}
        if (cm) {
          for (const m of [
            'getAll',
            'getConversationList',
            'getSortedConversationList',
            'getList',
          ]) {
            if (pushList(collectValues(safeCall(cm, m)))) break;
          }
          if (!out.length && cm.conversations) {
            for (const m of ['getAll', 'values', 'toArray']) {
              if (pushList(collectValues(safeCall(cm.conversations, m)))) break;
            }
            if (!out.length) pushList(collectValues(cm.conversations));
            if (!out.length) scanConvContainers(cm.conversations, out);
          }
          if (!out.length) scanConvContainers(cm, out);
        }
      }
      return out;
    };

    const readActiveHeader = () => {
      const header = deepAll(
        '[data-e2e="dm-new-conversation-header"], [class*="ChatHeader" i], [class*="ConversationHeader" i]',
      )[0];
      if (!header) return null;
      const nick = header.querySelector(
        '[data-e2e="chat-nickname"], [class*="Nickname" i], h2, h3, strong',
      );
      const handleEl = header.querySelector(
        '[data-e2e="chat-uniqueid"], [class*="UniqueId" i], [class*="Handle" i]',
      );
      const img = header.querySelector('img[src]');
      const title = cleanDomText(nick).slice(0, 120);
      const handle = cleanDomText(handleEl).replace(/^@+/, '').trim().slice(0, 80);
      const rawSrc = img?.getAttribute('src') || '';
      const avatarUrl = core.isValidUrl(rawSrc) ? rawSrc : '';
      if (!title && !handle && !avatarUrl) return null;
      return { peerUid: '', title, handle, avatarUrl };
    };

    const isMessageLike = (obj) => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
      const raw = obj.instance && typeof obj.instance === 'object' ? obj.instance : obj;
      return Boolean(
        raw.serverId != null ||
          raw.clientId != null ||
          raw.messageId != null ||
          raw.contentPb ||
          (raw.type != null && raw.content !== undefined),
      );
    };

    const unpackMessages = (container, out, depth = 0, seen = new Set()) => {
      if (!container || typeof container !== 'object' || out.length >= 1200) return;
      if (isMessageLike(container)) {
        out.push(container);
        return;
      }
      if (seen.has(container) || depth > 5) return;
      seen.add(container);
      if (typeof container.toArray === 'function') {
        try {
          const arr = container.toArray();
          if (Array.isArray(arr)) {
            unpackMessages(arr, out, depth + 1, seen);
            return;
          }
        } catch {}
      }
      for (const k of ['itemMap', 'list', 'messages', 'data', 'map']) {
        let sub = null;
        try {
          sub = container[k];
        } catch {}
        if (sub && typeof sub === 'object') unpackMessages(sub, out, depth + 1, seen);
      }
      const vals = collectValues(container);
      if (!vals) return;
      for (const item of vals) {
        if (out.length >= 1200) break;
        if (item && typeof item === 'object') unpackMessages(item, out, depth + 1, seen);
      }
    };

    const readImMessages = (im, storeState, activeConvId) => {
      if (!activeConvId) return [];
      const rawList = [];
      const seenContainers = new Set();

      if (storeState?.messageMap) {
        // В TikTok storeProxy messageMap бывает как Map<convId, {list}>, так и плоским Map<msgId, {instance}>.
        const direct =
          activeConvId && typeof storeState.messageMap.get === 'function'
            ? storeState.messageMap.get(activeConvId)
            : activeConvId
              ? storeState.messageMap[activeConvId]
              : null;
        if (direct) {
          unpackMessages(direct, rawList, 0, seenContainers);
        } else {
          unpackMessages(storeState.messageMap, rawList, 0, seenContainers);
        }
      }

      if (im && activeConvId) {
        let mm = null;
        try {
          mm =
            im.resolve?.('messageManager') ||
            im.__internal_ctx?.resolve?.('messageManager') ||
            im.__internal_ctx?.messageManager ||
            null;
        } catch {}
        if (mm) {
          const byConv =
            safeCall(mm, 'getList', activeConvId) || safeCall(mm, 'getMessages', activeConvId);
          if (byConv) unpackMessages(byConv, rawList, 0, seenContainers);
          if (!rawList.length) {
            for (const root of [
              mm.messages,
              safeCall(mm, 'getRawMap'),
              safeCall(mm, 'getConversationMap'),
            ]) {
              if (root) unpackMessages(root, rawList, 0, seenContainers);
            }
          }
        }
      }

      if (!activeConvId) return rawList;
      return rawList.filter((item) => {
        const raw = item?.instance && typeof item.instance === 'object' ? item.instance : item;
        const cid = String(raw?.conversationId || raw?.conversation_id || raw?.convId || '').trim();
        return !cid || cid === activeConvId;
      });
    };

    const readDomMessages = (selfUid, activeConvId) => {
      const nodes = deepAll(
        '[data-e2e="dm-new-chat-item"], [data-e2e="chat-item"], [class*="DivMessageItem" i], [class*="MessageItem" i]',
      );
      const out = [];
      for (let i = 0; i < Math.min(nodes.length, 250); i += 1) {
        const el = nodes[i];
        let fiberMsg = null;
        for (const entry of getFiberEntries(el)) {
          fiberMsg = walkGraph(
            entry.kind === 'props' ? entry.val : entry.val?.memoizedProps,
            (o) => (isMessageLike(o) ? o : null),
            45,
            4,
          );
          if (fiberMsg) break;
        }

        if (fiberMsg) {
          const norm = core.normalizeMessage(fiberMsg, selfUid);
          if (norm) {
            if (!norm.conversationId && activeConvId) norm.conversationId = activeConvId;
            out.push(norm);
            continue;
          }
        }

        const cls = String(el.className || '');
        const style = getComputedStyle(el);
        const isMine =
          el.dataset.mine === 'true' ||
          /(?:self|mine|sender|outgoing|right)/i.test(cls) ||
          style.justifyContent === 'flex-end' ||
          style.alignSelf === 'flex-end';
        const link = el.querySelector('a[href*="tiktok.com"]');
        const img = el.querySelector('img[src]');
        const imgSrc = img?.getAttribute('src') || '';
        const text = cleanDomText(el);
        let kind = 'text';
        let mediaUrl = '';
        let video = null;
        if (link && /\\/video\\/\\d+/i.test(link.href || '')) {
          kind = 'video';
          const m = (link.href || '').match(/\\/video\\/(\\d+)/);
          video = {
            awemeId: m ? m[1] : '',
            url: link.href,
            coverUrl: core.isValidUrl(imgSrc) ? imgSrc : '',
            author: '',
            handle: '',
            desc: text,
          };
        } else if (core.isValidUrl(imgSrc) && !el.querySelector('[class*="Avatar" i] img')) {
          kind = img?.closest('.octo-dm-sticker-fallback, [class*="Sticker" i]')
            ? 'sticker'
            : 'image';
          mediaUrl = imgSrc;
        }
        const norm = core.normalizeMessage(
          {
            id: el.getAttribute('data-message-id') || 'dom-' + i,
            conversationId: activeConvId,
            isMine,
            kind,
            text,
            mediaUrl,
            video,
          },
          selfUid,
        );
        if (norm) out.push(norm);
      }
      return out;
    };

    const detectPageStatus = (convs, hasBytedIM) => {
      const hasCaptcha = Boolean(
        document.querySelector('#captcha_container, [class*="captcha" i], iframe[src*="captcha"]'),
      );
      if (hasCaptcha) return 'captcha';
      const path = location.pathname || '';
      if (/^\\/(?:login|signup|passport|auth)/i.test(path)) return 'login';
      if (!convs.length) {
        const loginBtn = deepAll('[data-e2e="top-login-button"], [data-e2e="login-button"]')[0];
        if (loginBtn) return 'login';
        const hasRoot = Boolean(
          hasBytedIM ||
            deepAll(
              '[data-e2e="dm-new-conversation-list"], [class*="ConversationList" i], [class*="DivChatMain" i], [data-e2e="dm-new-message-list"]',
            )[0],
        );
        return hasRoot ? 'ready' : 'loading';
      }
      return 'ready';
    };

    const readSnapshot = () => {
      try {
        const im = findBytedIM();
        if (im) {
          try {
            const mm =
              im.resolve?.('messageManager') ||
              im.__internal_ctx?.resolve?.('messageManager') ||
              im.__internal_ctx?.messageManager ||
              null;
            if (mm && typeof mm.injectProcessor === 'function' && !hookedManagers.has(mm)) {
              hookedManagers.add(mm);
              mm.injectProcessor({
                process(e) {
                  pingDirty(90);
                  return Promise.resolve(e);
                },
              });
            }
          } catch {}
        }

        const { storeState } = readStoreInfo(im);
        const selfUid = readSelfUid(im, storeState);
        const imConvs = readImConversations(im, storeState);
        const userLookup = extractUserLookup(im, storeState, imConvs);
        const domConvs = readDomConversations(selfUid, userLookup);
        cachedImConfirmed = Boolean(im && (imConvs.length > 0 || storeState));
        const merged = core.mergeConversations(imConvs, domConvs, [], selfUid, userLookup);
        const conversations = merged.map((c) => {
          const convCache = knownConvProfiles.get(c.id);
          const peerCache = c.peerUid ? userLookup.get(c.peerUid) || knownProfiles.get(c.peerUid) : null;
          const nextTitle = isUsefulProfileName(c.title, c.peerUid)
            ? c.title
            : (convCache?.title && isUsefulProfileName(convCache.title, c.peerUid)
                ? convCache.title
                : '') ||
              (peerCache?.nickname && isUsefulProfileName(peerCache.nickname, c.peerUid)
                ? peerCache.nickname
                : '') ||
              (peerCache?.uniqueId ? '@' + peerCache.uniqueId : '') ||
              c.title;
          const nextAvatar = c.avatarUrl || convCache?.avatarUrl || peerCache?.avatarThumb || '';
          const nextHandle = c.handle || peerCache?.uniqueId || '';
          if (c.id && (isUsefulProfileName(nextTitle, c.peerUid) || nextAvatar)) {
            const prev = knownConvProfiles.get(c.id) || {};
            knownConvProfiles.set(c.id, {
              title: isUsefulProfileName(nextTitle, c.peerUid) ? nextTitle : prev.title || '',
              avatarUrl: nextAvatar || prev.avatarUrl || '',
            });
          }
          if (nextTitle !== c.title || nextAvatar !== c.avatarUrl || nextHandle !== c.handle) {
            return { ...c, title: nextTitle, avatarUrl: nextAvatar, handle: nextHandle };
          }
          return c;
        });

        let activeConvId =
          (typeof storeState?.activeConversationId === 'string' && storeState.activeConversationId) ||
          '';
        if (!activeConvId) {
          const activeDom = conversations.find((c) => c.isActive);
          if (activeDom) activeConvId = activeDom.id;
        }

        const activeHeader = readActiveHeader();
        const imMsgs = readImMessages(im, storeState, activeConvId)
          .map((m) => core.normalizeMessage(m, selfUid))
          .filter(Boolean);
        const domMsgs = readDomMessages(selfUid, activeConvId);

        const messages = core.sortMessagesChronologically(
          imMsgs.length && domMsgs.length
            ? [...imMsgs, ...domMsgs]
            : imMsgs.length
              ? imMsgs
              : domMsgs,
        );

        const status = detectPageStatus(conversations, Boolean(im));
        const unreadTotal = conversations.reduce((sum, c) => sum + (Number(c.unreadCount) || 0), 0);
        return {
          status,
          hasBytedIM: Boolean(im),
          selfUid,
          activeConvId,
          activeHeader,
          conversations,
          messages,
          unreadTotal,
          domCount: domConvs.length,
          profileCount: userLookup.size,
        };
      } catch (err) {
        return { __error: String(err?.message || err).slice(0, 200) };
      }
    };

    const emitNow = () => {
      pingDirty(30);
    };

    const selectConversation = (target = {}) => {
      const { id, domIndex, title } = target || {};
      let node = null;
      if (Number.isInteger(domIndex) && domIndex >= 0) {
        node = document.querySelector('[data-octo-bridge-idx="' + domIndex + '"]');
      }
      if (!node && id) {
        try {
          node = document.querySelector('[data-conversation-id="' + CSS.escape(String(id)) + '"]');
        } catch {}
      }
      if (!node && id) {
        for (const cand of document.querySelectorAll('[data-octo-bridge-idx]')) {
          const info = resolveRowFiberInfo(cand, knownProfiles);
          const candId = String(info?.id || info?.conversationId || '').trim();
          const candPeer = String(info?.peerUid || '').trim();
          const targetPeer = core.extractPeerUidFromConvId(id, '');
          if ((candId && candId === id) || (candPeer && targetPeer && candPeer === targetPeer)) {
            node = cand;
            break;
          }
        }
      }
      if (!node && title) {
        const lower = String(title).trim().toLowerCase();
        for (const cand of document.querySelectorAll('[data-octo-bridge-idx]')) {
          if (cleanDomText(cand).toLowerCase().includes(lower)) {
            node = cand;
            break;
          }
        }
      }
      if (node) {
        try {
          node.scrollIntoView({ block: 'nearest' });
        } catch {}
        for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
          node.dispatchEvent(
            new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0 }),
          );
        }
        pingDirty(120);
        return { ok: true, mode: 'dom' };
      }

      const im = findBytedIM();
      const { storeState, storeObj } = readStoreInfo(im);
      for (const host of [storeState, storeObj]) {
        if (!host || !id) continue;
        for (const method of [
          'setActiveConversation',
          'setActiveConversationId',
          'selectConversation',
          'openConversation',
        ]) {
          if (typeof host[method] === 'function') {
            try {
              host[method](id);
              pingDirty(120);
              return { ok: true, mode: 'store' };
            } catch {}
          }
        }
      }
      return { ok: false, reason: 'not-found' };
    };

    const findComposer = () => {
      const candidates = deepAll(
        'textarea, input[type="text"], input:not([type]), [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]',
      );
      let best = null;
      let preferred = null;
      const msgRe = /message|сообщен|chat|чат|отправ|reply|ответ/i;
      for (const el of candidates) {
        if (!el || el.readOnly || el.disabled) continue;
        if (el.closest('[role="search"]')) continue;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') continue;
        const hint = (
          (el.getAttribute('aria-label') || '') +
          ' ' +
          (el.getAttribute('placeholder') || '') +
          ' ' +
          (el.getAttribute('data-e2e') || '')
        ).toLowerCase();
        if (hint.includes('search') || hint.includes('поиск')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 12 && el.getClientRects().length === 0) continue;
        best = el;
        if (msgRe.test(hint)) preferred = el;
      }
      return preferred || best;
    };

    const sendText = (rawText) => {
      const text = String(rawText || '').trim();
      if (!text) return { ok: false, reason: 'empty' };
      const field = findComposer();
      if (!field) return { ok: false, reason: 'no-composer' };

      field.focus();
      const tag = field.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT') {
        const proto =
          tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(field, text);
        else field.value = text;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(field);
          range.deleteContents();
          sel.removeAllRanges();
          sel.addRange(range);
        }
        let inserted = false;
        try {
          inserted = document.execCommand('insertText', false, text);
        } catch {
          inserted = false;
        }
        if (!inserted) {
          try {
            const dt = new DataTransfer();
            dt.setData('text/plain', text);
            field.dispatchEvent(
              new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }),
            );
            inserted = (field.textContent || '').includes(text);
          } catch {
            inserted = false;
          }
        }
        if (!inserted) {
          field.textContent = text;
          try {
            field.dispatchEvent(
              new InputEvent('beforeinput', {
                bubbles: true,
                cancelable: true,
                data: text,
                inputType: 'insertText',
              }),
            );
          } catch {}
          field.dispatchEvent(
            new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }),
          );
        }
      }

      setTimeout(() => {
        const sendBtn = deepAll(
          '[data-e2e="message-send-button"], [data-e2e*="send" i], .StyledSendButton, button[class*="Send" i]',
        ).find((btn) => !btn.disabled && btn.getAttribute('aria-disabled') !== 'true');
        if (sendBtn) {
          sendBtn.click();
        } else {
          for (const type of ['keydown', 'keypress', 'keyup']) {
            field.dispatchEvent(
              new KeyboardEvent(type, {
                bubbles: true,
                cancelable: true,
                key: 'Enter',
                code: 'Enter',
                keyCode: 13,
                which: 13,
              }),
            );
          }
        }
        pingDirty(160);
      }, 25);

      return { ok: true };
    };

    const loadOlder = () => {
      const list = deepAll(
        '[data-e2e="dm-new-message-list"], [class*="MessageList" i], [class*="DivMessageList" i]',
      )[0];
      if (!list) return { ok: false };
      let scroller = list;
      if (scroller.scrollHeight <= scroller.clientHeight + 10) {
        const inner = Array.from(list.querySelectorAll('div')).find(
          (d) => d.scrollHeight > d.clientHeight + 20,
        );
        if (inner) scroller = inner;
      }
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
      pingDirty(500);
      return { ok: true };
    };

    const observer = new MutationObserver(() => pingDirty(220));
    if (document.body || document.documentElement) {
      observer.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    window.__octoChatBridge = {
      __token: TOKEN,
      readSnapshot,
      emitNow,
      selectConversation,
      sendText,
      loadOlder,
    };

    pingDirty(60);
    return true;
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
}

async function pollFrames(wc = ctx.chatView?.webContents) {
  if (!wc || wc.isDestroyed()) return false;
  if (!ctx.chatOpen || ctx.chatCustomUi === false) return false;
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
      ctx.chatOpen &&
      ctx.chatCustomUi !== false &&
      !rawPageState.conversations.length &&
      rawPageState.status === 'loading' &&
      !dirtyDebounceTimer
    ) {
      schedulePoll(500);
    }
  }
}

function schedulePoll(delay = 140) {
  if (dirtyDebounceTimer) clearTimeout(dirtyDebounceTimer);
  dirtyDebounceTimer = setTimeout(() => {
    dirtyDebounceTimer = null;
    pollFrames().catch(() => {});
  }, delay);
  if (typeof dirtyDebounceTimer.unref === 'function') dirtyDebounceTimer.unref();
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    if (!ctx.chatOpen || ctx.chatCustomUi === false) {
      stopPolling();
      return;
    }
    pollFrames().catch(() => {});
  }, POLL_INTERVAL_MS);
  if (typeof pollTimer.unref === 'function') pollTimer.unref();
  schedulePoll(120);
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
  if (ctx.chatOpen && ctx.chatCustomUi !== false) {
    schedulePoll(160);
  }
}

function attach(wc) {
  installIpc();
  if (!wc || wc.isDestroyed() || attachedWcs.has(wc)) return;
  attachedWcs.add(wc);

  const dirtySignal = `${DIRTY_PREFIX} ${bridgeToken}`;
  wc.on('console-message', (event) => {
    const msg = event && event.message;
    if (msg === dirtySignal && ctx.chatOpen && ctx.chatCustomUi !== false) {
      schedulePoll(100);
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
    const stickers = require('./stickers');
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

async function callInBridgeFrame(expr) {
  const wc = ctx.chatView?.webContents;
  if (!wc || wc.isDestroyed()) return { ok: false, reason: 'no-chat-view' };
  const allowLocal = process.env.OCTO_E2E === '1';
  const script = getCachedBridgeScript(allowLocal);
  const candidates = await resolveTargetFrames(wc);

  for (const frame of candidates) {
    if (!frame || frame.isDestroyed?.()) continue;
    try {
      let res = await withTimeout(frame.executeJavaScript(expr, true), 2500);
      if (!res || (!res.ok && res.reason === undefined)) {
        await ensureInjectedInFrame(frame, script);
        res = await withTimeout(frame.executeJavaScript(expr, true), 2500);
      }
      if (res && res.ok) {
        activeBridgeFrame = frame;
        schedulePoll(140);
        setTimeout(() => pollFrames(wc).catch(() => {}), 600);
        return res;
      }
    } catch {
      /* пробуем следующий фрейм */
    }
  }
  return { ok: false, reason: 'bridge-unavailable' };
}

async function selectConversation(target) {
  const payload = {
    id: String(target?.id || ''),
    domIndex: Number.isInteger(target?.domIndex) ? target.domIndex : -1,
    title: String(target?.title || ''),
  };
  return callInBridgeFrame(
    `window.__octoChatBridge ? window.__octoChatBridge.selectConversation(${JSON.stringify(payload)}) : { ok: false }`,
  );
}

async function sendText(text) {
  const clean = String(text || '')
    .trim()
    .slice(0, 4000);
  if (!clean) return { ok: false, reason: 'empty' };
  return callInBridgeFrame(
    `window.__octoChatBridge ? window.__octoChatBridge.sendText(${JSON.stringify(clean)}) : { ok: false }`,
  );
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
  refresh,
  resetState,
  clearProfileCache,
  getSnapshot,
  notifyAuxChanged,
  selectConversation,
  sendText,
  loadOlder,
};
