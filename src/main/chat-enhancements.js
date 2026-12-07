'use strict';

/**
 * Улучшения страницы чата TikTok:
 * 1. Клиентский фоллбэк заглушек «Этот тип сообщений не поддерживается»,
 *    если сервер уже прислал URL стикера в данных сообщения.
 * 2. Read-only наблюдатель огоньков (DM Streaks) в живом BytedIM и локальном
 *    кэше без дополнительных сетевых запросов и без фейкового подсчёта.
 */

const { ctx } = require('./app-context');
const { isTikTokUrl } = require('./shared');
const { createStreakCodec } = require('./streak-core');
const streaks = require('./streaks');
const i18n = require('./i18n');
const logger = require('./logger');

const SIGNAL_PREFIX = 'OCTO_CHAT_ENHANCE';
const STYLE_ID = 'octo-chat-enhance-css';
const attachedWcs = new WeakSet();
const injectedFrameKeys = new WeakMap();
const applyCoalesceTimers = new WeakMap();

const CHAT_ENHANCE_CSS = `
  .octo-dm-sticker-fallback {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 48px;
    min-height: 48px;
    max-width: 148px;
    max-height: 148px;
    border-radius: 8px;
    overflow: visible;
  }
  .octo-dm-sticker-fallback img {
    display: block;
    max-width: 140px;
    max-height: 140px;
    width: auto;
    height: auto;
    object-fit: contain;
    border-radius: 8px;
  }

  .octo-streak-badge {
    --octo-streak-1: var(--social-streak-02-1, #f7e2d4);
    --octo-streak-2: var(--social-streak-02-2, #ff8c38);
    --octo-streak-3: var(--social-streak-02-3, #ff5e3b);
    display: inline-flex;
    align-items: center;
    gap: 3px;
    margin-inline-start: 6px;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    font-size: 14px;
    font-weight: 700;
    line-height: 1.2;
    white-space: nowrap;
    flex-shrink: 0;
    color: var(--octo-streak-3);
  }
  .octo-streak-badge[data-level="1"] {
    --octo-streak-1: var(--social-streak-01-1, #f7f0d4);
    --octo-streak-2: var(--social-streak-01-2, #ffd338);
    --octo-streak-3: var(--social-streak-01-3, #ba9407);
  }
  .octo-streak-badge[data-level="2"] {
    --octo-streak-1: var(--social-streak-02-1, #f7e2d4);
    --octo-streak-2: var(--social-streak-02-2, #ff8c38);
    --octo-streak-3: var(--social-streak-02-3, #ff5e3b);
  }
  .octo-streak-badge[data-level="3"] {
    --octo-streak-1: var(--social-streak-03-1, #ffd1d9);
    --octo-streak-2: var(--social-streak-03-2, #ff6288);
    --octo-streak-3: var(--social-streak-03-3, #d50f32);
  }
  .octo-streak-badge[data-level="4"] {
    --octo-streak-1: var(--social-streak-04-1, #fdcbec);
    --octo-streak-2: var(--social-streak-04-2, #f262c1);
    --octo-streak-3: var(--social-streak-04-3, #d9218f);
  }
  .octo-streak-badge[data-level="5"] {
    --octo-streak-1: var(--social-streak-05-1, #eacaf2);
    --octo-streak-2: var(--social-streak-05-2, #e558f1);
    --octo-streak-3: var(--social-streak-05-3, #af10fa);
  }
  html:is([data-octo-md3="dark"], [data-theme="dark"], [data-tux-color-scheme="dark"]) .octo-streak-badge,
  body:is([data-theme="dark"], [data-tux-color-scheme="dark"]) .octo-streak-badge,
  [data-tux-color-scheme="dark"] .octo-streak-badge,
  [data-theme="dark"] .octo-streak-badge {
    color: var(--octo-streak-2);
  }
  .octo-streak-fire {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    font-size: 16px;
    line-height: 1;
    flex-shrink: 0;
  }
  .octo-streak-fire-svg {
    display: block;
    width: 16px;
    height: 16px;
    overflow: visible;
  }
  .octo-streak-flame-outer {
    fill: var(--octo-streak-3);
  }
  .octo-streak-flame-mid {
    fill: var(--octo-streak-2);
  }
  .octo-streak-flame-core {
    fill: var(--octo-streak-1);
  }
  .octo-streak-count {
    font-size: 14px;
    font-weight: 700;
    line-height: 1.2;
  }
  .octo-streak-badge--risk {
    text-decoration: underline dotted currentColor;
    text-underline-offset: 2px;
  }
`;

const cssKeys = new WeakMap();
const applyTimers = new WeakMap();

const ENHANCE_CHAT_PATH = /^\/(?:business-suite|messages|inbox|web[-_]?dm)(?:\/|$)/i;
const ENHANCE_STUDIO_PATH =
  /^\/(?:tiktokstudio|creator-center)\/(?:[^?#]*\/)*(?:messages|inbox|chat)(?:\/|$)/i;

function isChatPageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  if (
    process.env.OCTO_E2E === '1' &&
    /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(rawUrl)
  ) {
    return true;
  }
  if (/^https:\/\/(?:[a-z0-9-]+\.)?business\.tiktok\.com(?:\/|$)/i.test(rawUrl)) {
    return true;
  }
  if (isTikTokUrl(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      if (ENHANCE_CHAT_PATH.test(parsed.pathname) || ENHANCE_STUDIO_PATH.test(parsed.pathname)) {
        return true;
      }
    } catch {
      /* некорректный URL */
    }
  }
  return false;
}

function hasChatSubframe(wc) {
  if (!wc || wc.isDestroyed()) return false;
  try {
    const main = wc.mainFrame;
    const frames = main?.framesInSubtree || [];
    for (const frame of frames) {
      if (!frame || frame === main || frame.isDestroyed?.()) continue;
      if (isChatPageUrl(frame.url || '')) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Слушаем сигналы из вложенных фреймов (Business Suite), куда preload не попадает.
 * Подпись токеном сессии защищает от посторонних скриптов на странице.
 */
function attach(wc) {
  if (!wc || wc.isDestroyed() || attachedWcs.has(wc)) return;
  attachedWcs.add(wc);

  wc.on('console-message', (event) => {
    const message = event && event.message;
    if (typeof message !== 'string' || message.length > 65536) return;
    const prefix = `${SIGNAL_PREFIX} ${streaks.getBridgeToken()} `;
    if (!message.startsWith(prefix)) return;

    let payload;
    try {
      payload = JSON.parse(message.slice(prefix.length));
    } catch {
      return;
    }
    if (!payload || typeof payload !== 'object') return;

    if (payload.type === 'streakUpdate' && payload.payload && typeof payload.payload === 'object') {
      streaks.mergePayload(payload.payload);
    }
  });
}

/**
 * Сериализуется в страницу чата (запускается в main world через frame.executeJavaScript).
 * Работает как в главном документе (/messages), так и во вложенных фреймах Business Suite.
 * Не использует Node и не ссылается на внешние переменные модуля.
 */
function installChatEnhancements(config, buildCodec) {
  if (window.__octoChatEnhance && typeof window.__octoChatEnhance.update === 'function') {
    window.__octoChatEnhance.update(config);
    return;
  }

  const codec = buildCodec();
  const state = {
    token: config?.token || '',
    css: config?.css || '',
    styleId: config?.styleId || 'octo-chat-enhance-css',
    signalPrefix: config?.signalPrefix || 'OCTO_CHAT_ENHANCE',
    labels: config?.labels || {},
    selfUid: '',
    streaks: new Map(),
    hookedIms: new WeakSet(),
    hookedManagers: new WeakSet(),
    seenMsgRefs: new WeakSet(),
    diag: {
      hasBytedIM: false,
      bytedIMSource: 'none',
      convListSource: 'none',
      convSampleMeta: null,
      idbCount: 0,
      idbNames: new Set(),
      idbStores: new Set(),
      idbConvCount: 0,
      conversationCount: 0,
      mmMsgCount: 0,
      mmReportedCount: 0,
      mmMsgTypes: new Set(),
      lsKeys: new Set(),
      matchedRows: 0,
      lastError: '',
      imKeys: new Set(),
      convKeys: new Set(),
      convExtKeys: new Set(),
      reactConvExtKeys: new Set(),
      statusSubTypes: new Set(),
      streakExtKeys: new Set(),
      streakTipCount: 0,
      livePacketsSeen: 0,
      extractedCount: 0,
      tipShapes: [],
      seenTipSigs: new Set(),
    },
    foundIm: null,
    rowIdCache: new WeakMap(),
    shadowHosts: new Set(),
    lastShadowScanAt: 0,
    lastDiscoveryAt: 0,
    lastImInspectAt: 0,
    lastStickerScanAt: 0,
    lastIdbScanAt: 0,
    emptyIdbScans: 0,
    lastIdbRoute: '',
    lastLsScanAt: 0,
    idbScanning: false,
    scrolling: false,
    scrollTimer: null,
    badgeTimer: null,
    dirtyTimer: null,
  };

  const isSubframe = (() => {
    try {
      return window !== window.top;
    } catch {
      return true;
    }
  })();

  const isHiddenUtilityFrame = () => {
    try {
      const fe = window.frameElement;
      if (!fe) return false;
      const pWin = fe.ownerDocument && fe.ownerDocument.defaultView;
      const fst = pWin ? pWin.getComputedStyle(fe) : getComputedStyle(fe);
      const fr = fe.getBoundingClientRect();
      return (
        Boolean(fst && (fst.display === 'none' || fst.visibility === 'hidden')) ||
        (fr.width < 20 && fr.height < 20 && /^about:/i.test(window.location.href))
      );
    } catch {
      return false;
    }
  };

  const ensureStyle = (targetRoot = null) => {
    if (!state.css || !state.styleId || isHiddenUtilityFrame()) return;
    const isShadow =
      targetRoot &&
      typeof window.ShadowRoot === 'function' &&
      targetRoot instanceof window.ShadowRoot;
    const root = isShadow ? targetRoot : document.head || document.documentElement;
    if (!root) return;
    let style = root.querySelector(`style#${state.styleId}`);
    if (!style) {
      style = document.createElement('style');
      style.id = state.styleId;
      style.textContent = state.css;
      root.appendChild(style);
    } else if (style.textContent !== state.css) {
      style.textContent = state.css;
    }
  };

  const emitConsoleSignal = (obj) => {
    if (!state.token || !state.signalPrefix) return;
    try {
      console.log(`${state.signalPrefix} ${state.token} ${JSON.stringify(obj)}`);
    } catch {
      /* игнорируем ошибки сериализации */
    }
  };

  const refreshShadowHosts = (force = false) => {
    for (const host of state.shadowHosts) {
      if (!host.isConnected || !host.shadowRoot) state.shadowHosts.delete(host);
    }
    if (!force && state.lastShadowScanAt) return;
    state.lastShadowScanAt = Date.now();
    const candidates = document.querySelectorAll('*');
    for (let i = 0; i < candidates.length; i += 1) {
      if (candidates[i].shadowRoot) state.shadowHosts.add(candidates[i]);
    }
  };

  const deepAll = (selector, root = document, out = []) => {
    if (!root || !root.querySelectorAll) return out;
    out.push(...root.querySelectorAll(selector));
    if (root === document && state.shadowHosts.size > 0) {
      const seen = new Set();
      const walkShadow = (sr) => {
        if (!sr || seen.has(sr)) return;
        seen.add(sr);
        out.push(...sr.querySelectorAll(selector));
      };
      for (const host of state.shadowHosts) {
        if (host.isConnected && host.shadowRoot) walkShadow(host.shadowRoot);
      }
    }
    return out;
  };

  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) !== 0;
  };

  const isLocalOrigin = () => {
    try {
      const h = window.location?.hostname || '';
      return h === '127.0.0.1' || h === 'localhost';
    } catch {
      return false;
    }
  };

  const isValidMediaUrl = (raw) => {
    if (typeof raw !== 'string' || !raw.trim()) return false;
    try {
      const parsed = new URL(raw, window.location.href);
      if (parsed.protocol === 'https:') return true;
      if (
        isLocalOrigin() &&
        parsed.protocol === 'http:' &&
        (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
      ) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const formatDays = (n) => {
    const tpl = state.labels.streakDays || 'Огонёк: {0} дн.';
    return tpl.replace('{0}', String(n));
  };

  const seedInitialStreaks = (list) => {
    if (!Array.isArray(list)) return;
    for (const rec of list) {
      if (!rec || typeof rec !== 'object') continue;
      if (rec.conversationId) state.streaks.set(`conv:${rec.conversationId}`, rec);
      if (rec.peerUid) state.streaks.set(`peer:${rec.peerUid}`, rec);
    }
  };

  const readSelfUid = () => {
    if (state.selfUid) return state.selfUid;
    try {
      const uid =
        window.__UNIVERSAL_DATA_FOR_REHYDRATION__?.__DEFAULT_SCOPE__?.['webapp.app-context']?.user
          ?.uid;
      if (uid) state.selfUid = String(uid);
    } catch {
      /* гидрация недоступна */
    }
    return state.selfUid;
  };

  const emitStreaks = (items) => {
    if (!items.length || !state.token) return;
    const payload = { selfUid: readSelfUid(), items };
    if (isSubframe) {
      emitConsoleSignal({ type: 'streakUpdate', payload });
      return;
    }
    try {
      window.dispatchEvent(
        new window.CustomEvent('__octo_streak', {
          detail: {
            octoStreak: true,
            token: state.token,
            payload,
          },
        }),
      );
    } catch {
      /* игнорируем ошибки сериализации */
    }
  };

  const ingestRecord = (rec, notify = true) => {
    if (!rec || typeof rec !== 'object') return false;
    if (rec.conversationId) state.streaks.set(`conv:${rec.conversationId}`, rec);
    if (rec.peerUid) state.streaks.set(`peer:${rec.peerUid}`, rec);
    state.diag.extractedCount = Math.max(state.diag.extractedCount, state.streaks.size);
    if (notify) emitStreaks([rec]);
    return true;
  };

  const findReactNodes = (el, maxUp = 6) => {
    const nodes = [];
    let cur = el;
    for (let i = 0; i <= maxUp && cur; i += 1) {
      nodes.push(cur);
      cur = cur.parentElement;
    }
    return nodes;
  };

  const getFiberEntries = (node) => {
    if (!node) return [];
    const out = [];
    try {
      for (const k of Object.keys(node)) {
        if (k.startsWith('__reactProps$')) out.push({ kind: 'props', val: node[k] });
        else if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) {
          out.push({ kind: 'fiber', val: node[k] });
        } else if (k.startsWith('__reactContainer$')) {
          const rootFiber = node[k]?.current || node[k];
          if (rootFiber) out.push({ kind: 'fiber', val: rootFiber });
        }
      }
    } catch {
      /* недоступные свойства */
    }
    return out;
  };

  const walkObjectGraph = (root, visitor, maxVisits = 90, maxDepth = 5) => {
    if (!root || typeof root !== 'object') return null;
    const seen = new Set();
    const queue = [{ obj: root, depth: 0 }];
    let visits = 0;
    while (queue.length && visits < maxVisits) {
      const { obj, depth } = queue.shift();
      if (!obj || typeof obj !== 'object' || seen.has(obj)) continue;
      seen.add(obj);
      visits += 1;
      const hit = visitor(obj);
      if (hit) return hit;
      if (depth >= maxDepth) continue;
      try {
        if (Array.isArray(obj)) {
          for (let i = 0; i < Math.min(obj.length, 16); i += 1) {
            if (obj[i] && typeof obj[i] === 'object') queue.push({ obj: obj[i], depth: depth + 1 });
          }
        } else {
          const keys = Object.keys(obj);
          for (let i = 0; i < Math.min(keys.length, 32); i += 1) {
            const k = keys[i];
            if (
              k === 'return' ||
              k === 'child' ||
              k === 'sibling' ||
              k === 'alternate' ||
              k === '_owner' ||
              k === 'stateNode'
            ) {
              continue;
            }
            const val = obj[k];
            if (val && typeof val === 'object') queue.push({ obj: val, depth: depth + 1 });
          }
        }
      } catch {
        /* геттер бросил ошибку */
      }
    }
    return null;
  };

  // --- Модуль A: фоллбэк заглушек неподдерживаемых стикеров ----------------
  const UNSUPPORTED_RE =
    /message type isn['’]t supported|тип сообщений не поддерживается|не поддерживается.*приложени|download tiktok app to view|откройте приложение tiktok/i;

  const parseJsonDict = (raw) => {
    if (raw && typeof raw === 'object') return raw;
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed.startsWith('{')) return null;
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  };

  const pickStickerUrlFromObj = (obj) => {
    if (!obj || typeof obj !== 'object') return '';
    const parsedContent = parseJsonDict(obj.content);
    const candidates = [
      obj.sticker_card?.sticker?.url_list?.[0],
      obj.sticker_card?.url?.url_list?.[0],
      obj.contentPb?.sticker_card?.sticker?.url_list?.[0],
      obj.contentPb?.sticker_card?.url?.url_list?.[0],
      parsedContent?.sticker_card?.sticker?.url_list?.[0],
      parsedContent?.sticker?.url_list?.[0],
      obj.sticker?.url_list?.[0],
    ];
    const msgType = Number(obj.type ?? obj.message_type ?? obj.messageType);
    if (msgType === 5 || msgType === 15 || msgType === 1805 || msgType === 10002) {
      candidates.push(
        parsedContent?.url?.url_list?.[0],
        obj.url?.url_list?.[0],
        obj.contentPb?.url?.url_list?.[0],
      );
    }
    for (const u of candidates) {
      if (isValidMediaUrl(u)) return u;
    }
    return '';
  };

  const extractStickerUrlFromMessage = (el) => {
    for (const node of findReactNodes(el, 5)) {
      for (const entry of getFiberEntries(node)) {
        if (entry.kind === 'props') {
          const hit = walkObjectGraph(entry.val, pickStickerUrlFromObj, 80, 5);
          if (hit) return hit;
        } else {
          let fiber = entry.val;
          for (let step = 0; step < 18 && fiber; step += 1) {
            const hit =
              walkObjectGraph(fiber.memoizedProps, pickStickerUrlFromObj, 60, 4) ||
              walkObjectGraph(fiber.memoizedState, pickStickerUrlFromObj, 40, 3);
            if (hit) return hit;
            fiber = fiber.return;
          }
        }
      }
    }
    return '';
  };

  const recoverUnsupportedStickers = (force = false) => {
    const now = Date.now();
    if (!force && state.lastStickerScanAt && now - state.lastStickerScanAt < 500) return;
    state.lastStickerScanAt = now;
    const msgScope = deepAll(
      '[data-e2e="dm-new-message-list"], [class*="DivMessageList" i], [class*="MessageList" i], [class*="ChatDetail" i], [class*="ChatMain" i], [class*="ChatArea" i], [class*="ChatBox" i]',
    )[0];
    const scope = msgScope || document.body;
    if (!scope) return;
    const selector =
      msgScope || scope.childElementCount <= 80
        ? '[data-e2e="dm-new-chat-item"], [class*="Unavailable" i], [class*="NotSupport" i], p, span, div'
        : '[data-e2e="dm-new-chat-item"], [class*="Unavailable" i], [class*="NotSupport" i]';
    const candidates = scope.querySelectorAll(selector);
    for (const el of candidates) {
      if (el.dataset.octoStickerChecked || el.closest('.octo-dm-sticker-fallback')) continue;
      if (el.childElementCount > 3 || !el.firstChild) continue;
      if (
        el.closest(
          'input, textarea, [contenteditable], [role="textbox"], [data-e2e="dm-new-conversation-list"], [class*="ConversationList" i], [class*="SessionList" i], [class*="DivSideNavContainer"], nav',
        )
      ) {
        continue;
      }
      const text = (el.textContent || '').trim();
      if (!text || text.length > 220 || !UNSUPPORTED_RE.test(text)) continue;

      // Если внутри есть дочерний элемент с тем же текстом — обрабатываем самый внутренний.
      const deeper = Array.from(el.children).some((c) => UNSUPPORTED_RE.test(c.textContent || ''));
      if (deeper) continue;

      el.dataset.octoStickerChecked = '1';
      const url = extractStickerUrlFromMessage(el);
      if (!url) continue;

      const snapshot = el.textContent;
      const box = document.createElement('div');
      box.className = 'octo-dm-sticker-fallback';
      const img = document.createElement('img');
      img.src = url;
      img.alt = 'sticker';
      img.draggable = false;
      img.addEventListener(
        'error',
        () => {
          if (box.isConnected) {
            el.textContent = snapshot;
          }
        },
        { once: true },
      );
      box.appendChild(img);
      el.replaceChildren(box);
    }
  };

  // --- Модуль D: Read-only наблюдатель огоньков (BytedIM) ------------------
  const sanitizeKey = (raw) => {
    if (typeof raw !== 'string') return '';
    const masked = raw.trim().replace(/\d{4,}/g, '#');
    return /^[a-zA-Z0-9_.:#[\]-]{1,48}$/.test(masked) ? masked : '';
  };

  const addDiagKey = (set, rawKey, limit = 48) => {
    if (set.size >= limit) return;
    const clean = sanitizeKey(rawKey);
    if (clean) set.add(clean);
  };

  const collectJsonKeys = (val, prefix = '', out = [], depth = 0) => {
    if (!val || typeof val !== 'object' || depth > 4 || out.length >= 40) return out;
    if (Array.isArray(val)) {
      if (val.length && val[0] && typeof val[0] === 'object') {
        collectJsonKeys(val[0], prefix ? `${prefix}[]` : '[]', out, depth + 1);
      }
      return out;
    }
    for (const k of Object.keys(val).slice(0, 16)) {
      const clean = sanitizeKey(k);
      if (!clean) continue;
      const full = prefix ? `${prefix}.${clean}` : clean;
      if (!out.includes(full)) out.push(full);
      const child = val[k];
      if (child && typeof child === 'object' && depth < 4) {
        collectJsonKeys(child, full, out, depth + 1);
      }
      if (out.length >= 40) break;
    }
    return out;
  };

  const readDictKeys = (dict) => {
    if (!dict || typeof dict !== 'object') return [];
    if (typeof dict.keys === 'function' && typeof dict.get === 'function') {
      try {
        return Array.from(dict.keys()).filter((k) => typeof k === 'string');
      } catch {
        return [];
      }
    }
    return Object.keys(dict);
  };

  const collectProtoAndOwnKeys = (obj, maxLevels = 3, limit = 32) => {
    if (!obj || typeof obj !== 'object') return [];
    const out = [];
    const seen = new Set();
    const pushKey = (k) => {
      if (out.length >= limit || k === 'constructor') return;
      const clean = sanitizeKey(k);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    };
    try {
      for (const k of Object.getOwnPropertyNames(obj)) pushKey(k);
      let proto = Object.getPrototypeOf(obj);
      for (let lvl = 0; lvl < maxLevels && proto && proto !== Object.prototype; lvl += 1) {
        for (const k of Object.getOwnPropertyNames(proto)) pushKey(k);
        proto = Object.getPrototypeOf(proto);
      }
    } catch {
      /* прототип недоступен */
    }
    return out;
  };

  const collectPluginKeys = (pluginHost, limit = 48) => {
    if (!pluginHost || typeof pluginHost !== 'object') return [];
    const out = [];
    const seen = new Set();
    const push = (val) => {
      const clean = sanitizeKey(val);
      if (clean && !seen.has(clean) && out.length < limit) {
        seen.add(clean);
        out.push(clean);
      }
    };
    const scanContainer = (c) => {
      if (!c || typeof c !== 'object') return;
      if (Array.isArray(c)) {
        for (let i = 0; i < Math.min(c.length, 12) && out.length < limit; i += 1) {
          const item = c[i];
          if (!item || typeof item !== 'object') continue;
          const ctor = sanitizeKey(
            String(item.name || item.key || item.scene || item.constructor?.name || ''),
          );
          push(`p${i}:${ctor || 'obj'}`);
          for (const pk of collectProtoAndOwnKeys(item, 2, 10)) {
            if (pk !== 'constructor') push(`p${i}.${pk}`);
          }
        }
        return;
      }
      for (const k of readDictKeys(c)) push(k);
    };
    scanContainer(pluginHost);
    scanContainer(pluginHost._plugins || pluginHost.plugins || pluginHost.map);
    return out;
  };

  const describeSampleConv = (item) => {
    if (!item || typeof item !== 'object') return null;
    const extObj =
      item.coreInfo?.ext ||
      item.coreInfo?.innerExt ||
      item.settingInfo?.ext ||
      item.ext ||
      item.bizExt;
    let extType = 'none';
    if (extObj && typeof extObj === 'object') {
      extType = typeof extObj.get === 'function' ? 'Map' : 'object';
    }
    return {
      ctor: sanitizeKey(String(item.constructor?.name || '')),
      protoKeys: collectProtoAndOwnKeys(item, 3, 32),
      coreProtoKeys: collectProtoAndOwnKeys(item.coreInfo, 2, 32),
      settingProtoKeys: collectProtoAndOwnKeys(item.settingInfo, 2, 32),
      pluginKeys: collectPluginKeys(item.plugin, 48),
      hasId: Boolean(item.id || item.conversationId || item.conversation_id),
      hasCoreInfo: Boolean(item.coreInfo),
      extType,
      zeroType: item[0] != null ? sanitizeKey(typeof item[0]) : 'none',
    };
  };

  const isRichConversationLike = (obj) =>
    Boolean(
      obj &&
      typeof obj === 'object' &&
      (obj.coreInfo || obj.settingInfo || obj.bizExt || obj.lastMessage),
    );

  const isConversationLike = (obj) =>
    Boolean(
      obj &&
      typeof obj === 'object' &&
      (obj.id ||
        obj.conversationId ||
        obj.conversation_id ||
        obj.coreInfo ||
        obj.settingInfo ||
        obj.lastMessage),
    );

  const recordTipShape = (msg, kind = 'tip') => {
    if (!msg || typeof msg !== 'object') return;
    const extKeys = [];
    if (msg.ext && typeof msg.ext === 'object') {
      for (const k of readDictKeys(msg.ext).slice(0, 16)) {
        const clean = sanitizeKey(k);
        if (clean) extKeys.push(clean);
      }
    }
    const jsonKeys = [];
    let jsonScene = '';
    if (typeof msg.content === 'string') {
      const trimmed = msg.content.trim();
      if (trimmed.startsWith('{')) {
        try {
          const parsed = JSON.parse(trimmed);
          collectJsonKeys(parsed, '', jsonKeys, 0);
          jsonScene = sanitizeKey(
            String(
              parsed?.scene ||
                parsed?.biz_scene ||
                parsed?.bizScene ||
                parsed?.template_key ||
                parsed?.key ||
                '',
            ),
          );
        } catch {
          /* не JSON */
        }
      }
    }
    const shape = {
      kind,
      type: Math.round(Number(msg.type) || 0),
      subType: Math.round(Number(msg.subType ?? msg.messageType ?? 0) || 0),
      statusSubType: Math.round(Number(msg.statusSubType) || 0),
      isStatusMsg: Boolean(msg.isStatusMsg),
      scene: sanitizeKey(String(msg.scene || '')),
      jsonScene,
      extKeys,
      jsonKeys,
    };
    const sig = JSON.stringify(shape);
    if (state.diag.seenTipSigs.has(sig)) return;
    state.diag.seenTipSigs.add(sig);
    if (state.diag.tipShapes.length < 8) state.diag.tipShapes.push(shape);
  };

  const isStreakRelatedMessage = (msg) => {
    if (!msg || typeof msg !== 'object') return false;
    if (typeof msg.scene === 'string' && /streak/i.test(msg.scene)) return true;
    if (typeof msg.content === 'string' && /streak/i.test(msg.content)) return true;
    if (msg.ext && typeof msg.ext === 'object') {
      for (const k of readDictKeys(msg.ext)) {
        if (/streak/i.test(k)) return true;
      }
    }
    return false;
  };

  const inspectDictsForStreakDiag = (dicts, diagSet, limit = 64) => {
    for (const dict of dicts) {
      let target = dict;
      if (typeof target === 'string' && target.trim().startsWith('{')) {
        try {
          target = JSON.parse(target);
        } catch {
          target = null;
        }
      }
      if (!target || typeof target !== 'object') continue;
      for (const k of readDictKeys(target)) {
        addDiagKey(diagSet, k, limit);
        if (/streak/i.test(k)) state.diag.streakExtKeys.add(String(k).slice(0, 64));
      }
    }
  };

  const collectConvExtDicts = (conv) => {
    const dicts = [
      conv.coreInfo?.ext,
      conv.coreInfo?.innerExt,
      conv.coreInfo?.bizCorePersistentExtra,
      conv.coreInfo?._rawBizCorePersistentExtra,
      conv.settingInfo?.ext,
      conv.settingInfo?.innerExt,
      conv.settingInfo?.bizSettingPersistentExtra,
      conv.settingInfo?._rawBizSettingPersistentExtra,
      conv.ext,
      conv.bizExt,
    ];
    if (Array.isArray(conv.firstPageParticipant)) {
      for (const p of conv.firstPageParticipant.slice(0, 4)) {
        if (p && typeof p === 'object') {
          if (p.ext) dicts.push(p.ext);
          if (p.bizExt) dicts.push(p.bizExt);
        }
      }
    }
    return dicts;
  };

  const inspectConversationObj = (conv, selfUid, source = 'conv', forDiag = false) => {
    if (!conv || typeof conv !== 'object') return null;
    const convId = String(conv.id || conv.conversationId || conv.conversation_id || '').trim();
    if (forDiag) {
      const dicts = collectConvExtDicts(conv);
      if (source === 'row-fiber') {
        inspectDictsForStreakDiag(dicts, state.diag.reactConvExtKeys, 48);
      } else {
        for (const k of collectProtoAndOwnKeys(conv, 1, 64)) {
          addDiagKey(state.diag.convKeys, k, 64);
        }
        for (const subPrefix of ['coreInfo', 'settingInfo', 'plugin']) {
          const sub = conv[subPrefix];
          if (sub && typeof sub === 'object') {
            for (const k of collectProtoAndOwnKeys(sub, 1, 24)) {
              if (k !== 'ext') addDiagKey(state.diag.convKeys, `${subPrefix}.${k}`, 64);
            }
          }
        }
        inspectDictsForStreakDiag(dicts, state.diag.convExtKeys, 64);
      }
      const lastMsg = conv.lastMessage || conv.last_message;
      if (lastMsg && typeof lastMsg === 'object') {
        if (lastMsg.isStatusMsg) {
          state.diag.statusSubTypes.add(Math.round(Number(lastMsg.statusSubType) || 0));
        }
        if (lastMsg.isStatusMsg || lastMsg.type === 100001 || isStreakRelatedMessage(lastMsg)) {
          recordTipShape(lastMsg, 'last-msg');
        }
      }
    }
    const fromConv = codec.extractStreakFromObject(conv, convId, selfUid, source);
    if (fromConv) return fromConv;
    if (conv.plugin && typeof conv.plugin === 'object') {
      return codec.extractStreakFromObject(conv.plugin, convId, selfUid, `${source}-plugin`);
    }
    return null;
  };

  const subscribeImEvent = (im, eventName, handler) => {
    const ev = im.event;
    if (ev && typeof ev.subscribe === 'function') {
      ev.subscribe(eventName, handler);
      return;
    }
    if (ev && typeof ev.on === 'function') {
      ev.on(eventName, (...args) => handler(null, ...args));
      return;
    }
    if (typeof im.on === 'function') {
      im.on(eventName, (...args) => handler(null, ...args));
    }
  };

  const collectValues = (obj) => {
    if (!obj) return null;
    if (Array.isArray(obj)) return obj;
    if (obj instanceof Map || typeof obj.values === 'function') {
      try {
        return Array.from(obj.values());
      } catch {
        return null;
      }
    }
    if (typeof obj === 'object') return Object.values(obj);
    return null;
  };

  const addObjectKeysToDiag = (obj, prefix, limit = 180, keyCap = 32) => {
    if (!obj || typeof obj !== 'object') return;
    for (const k of collectProtoAndOwnKeys(obj, 2, keyCap)) {
      addDiagKey(state.diag.imKeys, prefix ? `${prefix}.${k}` : k, limit);
    }
  };

  const inspectImEventNames = (ev) => {
    if (!ev || typeof ev !== 'object') return;
    addObjectKeysToDiag(ev, 'imEvent', 180);
    for (const container of [ev._events, ev.events, ev.handlers, ev.listeners, ev.map]) {
      if (!container || typeof container !== 'object') continue;
      for (const k of readDictKeys(container).slice(0, 24)) {
        addDiagKey(state.diag.imKeys, `ev:${k}`, 180);
      }
    }
  };

  const safeSyncCall = (obj, methodName, ...args) => {
    if (!obj || typeof obj[methodName] !== 'function') return null;
    try {
      const res = obj[methodName](...args);
      if (!res || typeof res.then === 'function') return null;
      return collectValues(res);
    } catch {
      return null;
    }
  };

  const safeSyncRawCall = (obj, methodName, ...args) => {
    if (!obj || typeof obj[methodName] !== 'function') return null;
    try {
      const res = obj[methodName](...args);
      if (!res || typeof res.then === 'function') return null;
      return res;
    } catch {
      return null;
    }
  };

  const isMessageLike = (obj) =>
    Boolean(
      obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      (obj.type != null ||
        obj.messageType != null ||
        obj.isStatusMsg !== undefined ||
        obj.serverId != null ||
        obj.clientId != null ||
        obj.statusContentPb ||
        obj.contentPb),
    );

  const unpackMsgContainer = (val, outMsgs, depth = 0, seen = new Set()) => {
    if (!val || typeof val !== 'object' || outMsgs.length >= 1500) return;
    if (isMessageLike(val)) {
      outMsgs.push(val);
      return;
    }
    if (seen.has(val) || depth > 6) return;
    seen.add(val);
    if (typeof val.toArray === 'function') {
      try {
        const arr = val.toArray();
        if (arr && typeof arr.then !== 'function') {
          unpackMsgContainer(arr, outMsgs, depth + 1, seen);
          return;
        }
      } catch {}
    }
    for (const subKey of ['itemMap', 'list', 'messages', 'data', 'map']) {
      let subVal;
      try {
        subVal = val[subKey];
      } catch {
        subVal = null;
      }
      if (subVal && typeof subVal === 'object') {
        unpackMsgContainer(subVal, outMsgs, depth + 1, seen);
      }
    }
    const vals = collectValues(val);
    if (!vals) return;
    for (const item of vals) {
      if (outMsgs.length >= 1500) break;
      if (item && typeof item === 'object') {
        unpackMsgContainer(item, outMsgs, depth + 1, seen);
      }
    }
  };

  const inspectMessageObj = (msg, convIdHint, selfUid, origin = 'live') => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.isStatusMsg) {
      state.diag.statusSubTypes.add(Math.round(Number(msg.statusSubType) || 0));
    }
    if (origin === 'mm' && state.diag.mmMsgTypes.size < 32) {
      const clampEnum = (v) => {
        const n = Math.round(Number(v) || 0);
        return Math.abs(n) <= 9999999 ? n : 0;
      };
      const t = clampEnum(msg.type);
      const st = clampEnum(msg.subType ?? msg.messageType ?? 0);
      const sst = clampEnum(msg.statusSubType);
      const sc = sanitizeKey(String(msg.scene || ''));
      const tag = `${t}:${st}:${sst}${msg.isStatusMsg ? ':S' : ''}${sc ? `:${sc}` : ''}`;
      state.diag.mmMsgTypes.add(tag);
    }
    const convId = String(msg.conversationId || msg.conversation_id || convIdHint || '');
    const streakRelated = isStreakRelatedMessage(msg);
    const hasStreakExt =
      msg.ext &&
      typeof msg.ext === 'object' &&
      readDictKeys(msg.ext).some((k) => /streak/i.test(k));
    if (msg.type === 100001 || (msg.isStatusMsg && msg.statusSubType === 2000)) {
      if (origin === 'live') state.diag.livePacketsSeen += 1;
      recordTipShape(msg, origin === 'live' ? 'status-2000' : 'mm-status-2000');
      const rec = codec.extractStreakFromObject(
        msg,
        convId,
        selfUid,
        origin === 'live' ? 'live-msg' : 'mm-status',
      );
      if (rec) return ingestRecord(rec, origin === 'live');
    } else if (streakRelated || msg.isStatusMsg || hasStreakExt) {
      if (streakRelated) state.diag.streakTipCount += 1;
      recordTipShape(msg, msg.isStatusMsg ? `${origin}-status` : `${origin}-tip`);
      const rec = codec.extractStreakFromObject(msg, convId, selfUid, `${origin}-msg`);
      if (rec) return ingestRecord(rec, origin === 'live');
    } else if (msg.statusContentPb || msg.contentPb?.streak_cmd || msg.contentPb?.streakCmd) {
      recordTipShape(msg, `${origin}-pb`);
      const rec = codec.extractStreakFromObject(msg, convId, selfUid, `${origin}-pb`);
      if (rec) return ingestRecord(rec, origin === 'live');
    }
    return false;
  };

  const scanMessageManager = (mm, convList, selfUid, forDiag = false) => {
    if (!mm || typeof mm !== 'object') return;
    if (forDiag) {
      const reported = safeSyncRawCall(mm, 'getAllMessageCount');
      if (typeof reported === 'number' && Number.isFinite(reported)) {
        state.diag.mmReportedCount = Math.max(state.diag.mmReportedCount, Math.round(reported));
      }
      if (mm.messages && typeof mm.messages === 'object') {
        addObjectKeysToDiag(mm.messages, 'mmMsgs', 180, 12);
      }
    }
    const msgs = [];
    const seenContainers = new Set();
    for (const root of [
      mm.messages,
      safeSyncRawCall(mm, 'getRawMap'),
      safeSyncRawCall(mm, 'getConversationMap'),
    ]) {
      if (root) unpackMsgContainer(root, msgs, 0, seenContainers);
    }
    if (Array.isArray(convList) && typeof mm.getList === 'function') {
      for (let i = 0; i < Math.min(convList.length, 60) && msgs.length < 1500; i += 1) {
        const c = convList[i];
        const cid = c?.id || c?.conversationId || c?.conversation_id;
        if (!cid) continue;
        const listRes = safeSyncRawCall(mm, 'getList', cid);
        if (listRes) unpackMsgContainer(listRes, msgs, 0, seenContainers);
      }
    }
    const batch = [];
    for (const msg of msgs) {
      if (!msg || typeof msg !== 'object' || state.seenMsgRefs.has(msg)) continue;
      state.seenMsgRefs.add(msg);
      state.diag.mmMsgCount += 1;
      const prevCount = state.streaks.size;
      if (inspectMessageObj(msg, '', selfUid, 'mm') && state.streaks.size >= prevCount) {
        const cid = String(msg.conversationId || msg.conversation_id || '').trim();
        const rec = cid ? state.streaks.get(`conv:${cid}`) : null;
        if (rec) batch.push(rec);
      }
    }
    if (batch.length) emitStreaks(batch);
  };

  const scanSyncConvContainers = (root, prefix, out, depth = 0) => {
    if (!root || typeof root !== 'object' || depth > 2) return;
    const direct = collectValues(root);
    if (Array.isArray(direct) && direct.length) {
      out.push([prefix, direct]);
    }
    if (depth >= 2) return;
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
      if (Array.isArray(arr) && arr.length) {
        out.push([`${prefix}.${k}`, arr]);
      }
      if (!Array.isArray(val) && !(val instanceof Map) && depth < 1) {
        scanSyncConvContainers(val, `${prefix}.${k}`, out, depth + 1);
      }
    }
  };

  const readConversationList = (im, forDiag = false) => {
    const candidates = [];
    for (const m of ['getConversationList', 'getAllConversations', 'getConversations']) {
      const arr = safeSyncCall(im, m);
      if (arr) candidates.push([`im.${m}`, arr]);
    }

    const resolveTargets = [im, im.__internal_ctx];
    let mgr = null;
    let mm = null;
    for (const target of resolveTargets) {
      if (!target || typeof target.resolve !== 'function') continue;
      if (!mgr) {
        try {
          mgr = target.resolve('conversationManager') || null;
        } catch {}
      }
      if (!mm) {
        try {
          mm = target.resolve('messageManager') || null;
        } catch {}
      }
    }
    if (!mgr && im.__internal_ctx?.conversationManager) {
      mgr = im.__internal_ctx.conversationManager;
    }
    if (forDiag && im.__internal_ctx) {
      addObjectKeysToDiag(im.__internal_ctx, 'ctx', 180);
    }
    if (mgr) {
      if (forDiag) addObjectKeysToDiag(mgr, 'cm', 180);
      for (const m of [
        'getAll',
        'getConversationList',
        'getConversations',
        'getSortedConversationList',
        'getList',
      ]) {
        const arr = safeSyncCall(mgr, m);
        if (arr) candidates.push([`cm.${m}`, arr]);
      }
      if (mgr.conversations) {
        if (forDiag) addObjectKeysToDiag(mgr.conversations, 'cmConvs', 180);
        for (const m of ['getAll', 'values', 'toArray']) {
          const arr = safeSyncCall(mgr.conversations, m);
          if (arr) candidates.push([`cmConvs.${m}`, arr]);
        }
        scanSyncConvContainers(mgr.conversations, 'cmConvs', candidates, 0);
      }
      scanSyncConvContainers(mgr, 'cm', candidates, 0);
    }
    if (forDiag && mm) {
      addObjectKeysToDiag(mm, 'mm', 180);
    }
    candidates.push(['im.conversationMap', collectValues(im.conversationMap)]);

    let fallback = null;
    let fallbackSource = 'none';
    for (const [source, list] of candidates) {
      if (!Array.isArray(list) || !list.length) continue;
      if (list.some(isConversationLike)) {
        return { source, list, mm };
      }
      if (!fallback) {
        fallback = list;
        fallbackSource = source;
      }
    }
    return fallback
      ? { source: fallbackSource, list: fallback, mm }
      : { source: 'none', list: null, mm };
  };

  const inspectBytedIM = (im, sourceName, forDiag = false, force = false) => {
    if (!im || typeof im !== 'object') return;
    state.foundIm = im;
    state.diag.hasBytedIM = true;
    if (state.diag.bytedIMSource === 'none' || typeof im.getConversationList === 'function') {
      state.diag.bytedIMSource = sourceName;
    }
    const alreadyHooked = state.hookedIms.has(im);
    const now = Date.now();
    if (
      !forDiag &&
      !force &&
      alreadyHooked &&
      state.lastImInspectAt &&
      now - state.lastImInspectAt < 4000
    ) {
      return;
    }
    state.lastImInspectAt = now;

    if (forDiag) {
      addObjectKeysToDiag(im, 'im', 180);
      if (im.plugin) {
        for (const k of collectPluginKeys(im.plugin, 48)) {
          addDiagKey(state.diag.imKeys, `imPlugin.${k}`, 180);
        }
      }
      if (im.event) inspectImEventNames(im.event);
    }

    const uid = im.ctx?.option?.userId || im.option?.userId || '';
    if (uid) state.selfUid = String(uid);
    const selfUid = readSelfUid();

    if (Array.isArray(im.plugin)) {
      const pBatch = [];
      for (const p of im.plugin.slice(0, 12)) {
        if (!p || typeof p !== 'object') continue;
        for (const k of Object.keys(p).slice(0, 24)) {
          if (!/(?:streak|pet|cache|store|map|state)/i.test(k)) continue;
          const v = p[k];
          if (!v || typeof v !== 'object') continue;
          const items = collectValues(v);
          if (!Array.isArray(items)) continue;
          for (const item of items.slice(0, 100)) {
            if (!item || typeof item !== 'object') continue;
            const rec = codec.extractStreakFromObject(
              item,
              item.conversationId || item.id,
              selfUid,
              'im-plugin',
            );
            if (rec && ingestRecord(rec, false)) pBatch.push(rec);
          }
        }
      }
      if (pBatch.length) emitStreaks(pBatch);
    }

    if (!alreadyHooked) {
      state.hookedIms.add(im);
      try {
        subscribeImEvent(im, 'receive-streak-command-message', (_sender, msg) => {
          state.diag.livePacketsSeen += 1;
          const rec = codec.extractStreakFromObject(
            msg,
            msg?.conversationId,
            readSelfUid(),
            'event',
          );
          if (rec) {
            ingestRecord(rec, true);
            scheduleBadgeRender();
          }
        });
      } catch {
        /* подписка недоступна */
      }

      try {
        const mmHook = im.resolve?.('messageManager');
        if (
          mmHook &&
          typeof mmHook.injectProcessor === 'function' &&
          !state.hookedManagers.has(mmHook)
        ) {
          state.hookedManagers.add(mmHook);
          mmHook.injectProcessor({
            process(e) {
              try {
                const msg = e?.data;
                if (msg) {
                  state.seenMsgRefs.add(msg);
                  if (inspectMessageObj(msg, e?.conv?.id, readSelfUid(), 'live')) {
                    scheduleBadgeRender();
                  }
                }
              } catch {
                /* read-only наблюдатель никогда не должен ломать пайплайн сайта */
              }
              return Promise.resolve(e);
            },
          });
        }
      } catch {
        /* MessageManager недоступен */
      }
    }

    try {
      const { source, list, mm } = readConversationList(im, forDiag);
      if (source !== 'none') state.diag.convListSource = source;
      if (Array.isArray(list) && list.length) {
        state.diag.conversationCount = Math.max(state.diag.conversationCount, list.length);
        if (forDiag) {
          const sampleObj =
            list.find((x) => x && typeof x === 'object' && x.coreInfo) ||
            list.find((x) => x && typeof x === 'object');
          if (
            sampleObj &&
            (!state.diag.convSampleMeta ||
              !state.diag.convSampleMeta.hasId ||
              (!state.diag.convSampleMeta.hasCoreInfo && sampleObj.coreInfo))
          ) {
            state.diag.convSampleMeta = describeSampleConv(sampleObj);
          }
        }
        const batch = [];
        for (const conv of list) {
          const rec = inspectConversationObj(conv, selfUid, 'conv', forDiag);
          if (rec && ingestRecord(rec, false)) batch.push(rec);
        }
        if (batch.length) emitStreaks(batch);
      }
      if (mm) scanMessageManager(mm, list, selfUid, forDiag);
    } catch {
      /* список диалогов ещё не готов */
    }
  };

  const scanLocalStorageStreaks = (selfUid) => {
    state.lastLsScanAt = Date.now();
    try {
      const ls = window.localStorage;
      if (!ls || typeof ls.length !== 'number') return;
      const batch = [];
      for (let i = 0; i < Math.min(ls.length, 200); i += 1) {
        const key = ls.key(i);
        if (!key || !/(?:streak|imsdk|byted|conv|pet|dm_)/i.test(key)) continue;
        addDiagKey(state.diag.lsKeys, key, 24);
        const raw = ls.getItem(key);
        if (!raw || raw.length > 65536 || (!raw.startsWith('{') && !raw.startsWith('['))) continue;
        if (!/streak/i.test(raw)) continue;
        try {
          const parsed = JSON.parse(raw);
          const items = Array.isArray(parsed) ? parsed.slice(0, 50) : [parsed];
          for (const item of items) {
            const rec = codec.extractStreakFromObject(item, item?.conversationId, selfUid, 'ls');
            if (rec && ingestRecord(rec, false)) batch.push(rec);
          }
        } catch {}
      }
      if (batch.length) emitStreaks(batch);
    } catch {
      /* localStorage недоступен */
    }
  };

  const scanIndexedDbStreaks = async (force = false) => {
    if (state.idbScanning) return;
    if (!force && state.diag.conversationCount > 0) return;
    const route = window.location.pathname || '';
    if (route !== state.lastIdbRoute) {
      state.lastIdbRoute = route;
      state.emptyIdbScans = 0;
    }
    if (!force && state.emptyIdbScans >= 2) return;
    const now = Date.now();
    if (!force && now - state.lastIdbScanAt < 15000) return;
    if (
      typeof window.indexedDB === 'undefined' ||
      typeof window.indexedDB.databases !== 'function'
    ) {
      return;
    }

    state.idbScanning = true;
    state.lastIdbScanAt = now;
    try {
      const dbs = await Promise.race([
        window.indexedDB.databases(),
        new Promise((resolve) => setTimeout(() => resolve([]), 1200)),
      ]);
      const allDbs = Array.isArray(dbs) ? dbs : [];
      state.diag.idbCount = allDbs.length;
      for (const meta of allDbs.slice(0, 12)) {
        addDiagKey(state.diag.idbNames, String(meta?.name || ''), 12);
      }
      const imDbs = allDbs.filter((d) =>
        /(?:imsdk|byted|tiktok|chat|inbox|message|web[-_]?dm|store|im_|sync-sdk)/i.test(
          String(d?.name || ''),
        ),
      );
      const otherDbs = allDbs.filter(
        (d) =>
          !imDbs.includes(d) &&
          !/(?:cdn-failover|web_ml_model|live-recs-db|idv-sdk|sw_storage)/i.test(
            String(d?.name || ''),
          ),
      );
      const targetDbs = [...imDbs, ...otherDbs];
      if (!targetDbs.length) return;

      const selfUid = readSelfUid();
      const batch = [];
      let totalConvSeen = 0;

      for (const meta of targetDbs.slice(0, 4)) {
        const dbName = String(meta?.name || '');
        if (!dbName) continue;
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          const timer = setTimeout(finish, 1500);
          try {
            const req = window.indexedDB.open(dbName);
            req.onupgradeneeded = (ev) => {
              try {
                ev.target?.transaction?.abort?.();
              } catch {}
            };
            req.onerror = () => {
              clearTimeout(timer);
              finish();
            };
            req.onsuccess = () => {
              const db = req.result;
              const allStoreNames = Array.from(db.objectStoreNames || []);
              for (const sn of allStoreNames) {
                addDiagKey(state.diag.idbStores, `${dbName}:${sn}`, 24);
              }
              const storeNames = allStoreNames.filter(
                (n) =>
                  /(?:conv|session|dialog|thread|streak|im|msg|cache|kv|data|default)/i.test(n) &&
                  !/(?:log|metric|tea|stat)/i.test(n),
              );
              if (!storeNames.length) {
                try {
                  db.close();
                } catch {}
                clearTimeout(timer);
                finish();
                return;
              }
              try {
                const tx = db.transaction(storeNames, 'readonly');
                tx.oncomplete = () => {
                  try {
                    db.close();
                  } catch {}
                  clearTimeout(timer);
                  finish();
                };
                tx.onerror = tx.onabort = () => {
                  try {
                    db.close();
                  } catch {}
                  clearTimeout(timer);
                  finish();
                };
                for (const storeName of storeNames) {
                  let count = 0;
                  const cReq = tx.objectStore(storeName).openCursor();
                  cReq.onsuccess = (ce) => {
                    const cursor = ce.target?.result;
                    if (!cursor || count >= 150) return;
                    count += 1;
                    const val = cursor.value;
                    if (val && typeof val === 'object') {
                      if (isConversationLike(val)) {
                        totalConvSeen += 1;
                        const rec = inspectConversationObj(val, selfUid, 'idb');
                        if (rec && ingestRecord(rec, false)) batch.push(rec);
                      } else {
                        const rec = codec.extractStreakFromObject(
                          val,
                          val?.conversationId,
                          selfUid,
                          'idb',
                        );
                        if (rec && ingestRecord(rec, false)) batch.push(rec);
                      }
                    }
                    cursor.continue();
                  };
                }
              } catch {
                try {
                  db.close();
                } catch {}
                clearTimeout(timer);
                finish();
              }
            };
          } catch {
            clearTimeout(timer);
            finish();
          }
        });
      }

      state.diag.idbConvCount = Math.max(state.diag.idbConvCount, totalConvSeen);
      if (batch.length > 0 || totalConvSeen > 0) {
        state.emptyIdbScans = 0;
      } else {
        state.emptyIdbScans += 1;
      }
      if (batch.length) emitStreaks(batch);
    } catch {
      /* read-only IDB скан недоступен */
    } finally {
      state.idbScanning = false;
    }
  };

  const isTelemetryObj = (obj) =>
    Boolean(
      obj &&
      typeof obj === 'object' &&
      (typeof obj.emitMetrics === 'function' ||
        typeof obj.emitCounter === 'function' ||
        'aggBuckets' in obj),
    );

  const findAndHookBytedIM = (forDiag = false, force = false) => {
    const now = Date.now();
    if (!state.lastLsScanAt || now - state.lastLsScanAt >= 20000) {
      scanLocalStorageStreaks(readSelfUid());
    }
    if (window.__octoMockBytedIM && typeof window.__octoMockBytedIM === 'object') {
      inspectBytedIM(window.__octoMockBytedIM, 'mock', forDiag, force);
      return;
    }
    if (
      state.foundIm &&
      !isTelemetryObj(state.foundIm) &&
      (typeof state.foundIm.getConversationList === 'function' ||
        (typeof state.foundIm.resolve === 'function' && state.diag.conversationCount > 0))
    ) {
      inspectBytedIM(state.foundIm, state.diag.bytedIMSource || 'cached', forDiag, force);
      return;
    }
    if (!forDiag && !force && state.lastDiscoveryAt && now - state.lastDiscoveryAt < 1200) {
      return;
    }
    state.lastDiscoveryAt = now;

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
      const children = document.body.children;
      for (let i = 0; i < Math.min(children.length, 6); i += 1) {
        addRoot(children[i]);
      }
      addRoot(document.body);
    }

    const isImLike = (obj) => {
      if (!obj || typeof obj !== 'object' || isTelemetryObj(obj)) return false;
      return (
        (typeof obj.getConversationList === 'function' || typeof obj.resolve === 'function') &&
        Boolean(
          obj.event?.subscribe ||
          obj.event?.on ||
          obj.on ||
          obj.ctx?.option ||
          obj.option?.userId ||
          obj.conversationMap,
        )
      );
    };

    const isImFallback = (obj) =>
      obj &&
      typeof obj === 'object' &&
      typeof obj.resolve === 'function' &&
      Boolean(obj.event?.subscribe || obj.event?.on || obj.on || obj.__internal_ctx);

    let fallbackIm = null;
    let fallbackSource = '';
    const pickIm = (o) => {
      if (!o || typeof o !== 'object') return null;
      if (isImLike(o)) return o;
      if (o.__internal_ctx && isImLike(o.__internal_ctx)) return o.__internal_ctx;
      if (!fallbackIm && isImFallback(o)) {
        fallbackIm = o;
        fallbackSource = 'fallback';
      }
      return null;
    };

    const scanFiberForIm = (fiber) => {
      if (!fiber || typeof fiber !== 'object') return null;
      const fromProps = walkObjectGraph(fiber.memoizedProps, pickIm, 50, 3);
      if (fromProps) return fromProps;

      // React 18 хранит хуки связным списком hook.next — обходим до 24 хуков явно.
      let hook = fiber.memoizedState;
      for (let i = 0; i < 24 && hook && typeof hook === 'object'; i += 1) {
        const hs = hook.memoizedState;
        if (hs && typeof hs === 'object') {
          if (isImLike(hs)) return hs;
          if (hs.current && isImLike(hs.current)) return hs.current;
          const fromHook = walkObjectGraph(hs, pickIm, 25, 2);
          if (fromHook) return fromHook;
        }
        hook = hook.next;
      }

      // React Context Provider / Consumer / Dependencies.
      const ctxVal = fiber.type?._context?._currentValue;
      if (ctxVal && typeof ctxVal === 'object') {
        const fromCtx = isImLike(ctxVal) ? ctxVal : walkObjectGraph(ctxVal, pickIm, 25, 2);
        if (fromCtx) return fromCtx;
      }
      let dep = fiber.dependencies?.firstContext;
      for (let i = 0; i < 12 && dep && typeof dep === 'object'; i += 1) {
        const val = dep.context?._currentValue;
        if (val && typeof val === 'object') {
          const fromDep = isImLike(val) ? val : walkObjectGraph(val, pickIm, 25, 2);
          if (fromDep) return fromDep;
        }
        dep = dep.next;
      }
      return null;
    };

    const searchFiberDown = (startFiber) => {
      const queue = [startFiber];
      const visited = new Set();
      let count = 0;
      while (queue.length && count < 250) {
        const cur = queue.shift();
        if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
        visited.add(cur);
        count += 1;
        const found = scanFiberForIm(cur);
        if (found) return found;
        if (cur.child) queue.push(cur.child);
        if (cur.sibling) queue.push(cur.sibling);
      }
      return null;
    };

    for (const root of roots) {
      for (const entry of getFiberEntries(root)) {
        const startFiber = entry.kind === 'fiber' ? entry.val : null;
        if (!startFiber && entry.kind === 'props') {
          const found = walkObjectGraph(entry.val, pickIm, 70, 4);
          if (found) {
            inspectBytedIM(found, 'react-props', forDiag, force);
            return;
          }
          continue;
        }
        let fiber = startFiber;
        for (let step = 0; step < 30 && fiber; step += 1) {
          const found = scanFiberForIm(fiber);
          if (found) {
            inspectBytedIM(found, 'react-fiber', forDiag, force);
            return;
          }
          fiber = fiber.return;
        }
        if (startFiber) {
          const downFound = searchFiberDown(startFiber);
          if (downFound) {
            inspectBytedIM(downFound, 'react-fiber-tree', forDiag, force);
            return;
          }
        }
      }
    }

    try {
      const keys = Object.getOwnPropertyNames(window).filter((k) =>
        /byted|imsdk|imclient|garfish/i.test(k),
      );
      for (let i = 0; i < Math.min(keys.length, 15); i += 1) {
        let val;
        try {
          val = window[keys[i]];
        } catch {
          continue;
        }
        if (!val || typeof val !== 'object') continue;
        if (isImLike(val)) {
          inspectBytedIM(val, 'window-global', forDiag, force);
          return;
        }
        const hit = walkObjectGraph(val, pickIm, 20, 2);
        if (hit) {
          inspectBytedIM(hit, 'window-global', forDiag, force);
          return;
        }
      }
    } catch {
      /* доступ к window ограничен */
    }

    if (state.foundIm) {
      inspectBytedIM(state.foundIm, state.diag.bytedIMSource || 'cached', forDiag, force);
      return;
    }

    if (fallbackIm) {
      inspectBytedIM(fallbackIm, fallbackSource || 'react-fallback', forDiag, force);
    }

    if (state.diag.conversationCount === 0) {
      scanIndexedDbStreaks(false).catch(() => {});
    }
  };

  const resolveItemIdentity = (el) => {
    const convAttr = el.getAttribute('data-conversation-id') || '';
    const peerAttr = el.getAttribute('data-peer-uid') || '';
    if (convAttr || peerAttr) return { conversationId: convAttr, peerUid: peerAttr };

    const checkObj = (o) => {
      if (!o || typeof o !== 'object') return null;
      const cid =
        o.conversationId ||
        o.conversation_id ||
        o.convId ||
        o.conversationShortId ||
        o.conversation?.id ||
        o.conversation?.conversationId ||
        o.conv?.id ||
        o.session?.id ||
        o.session?.conversationId ||
        o.chat?.conversationId ||
        '';
      const uid =
        o.peerUid ||
        o.peerUserId ||
        o.toUserId ||
        o.to_user_id ||
        o.otherUserId ||
        o.other_user_id ||
        o.targetUserId ||
        o.user?.uid ||
        o.user?.userId ||
        o.participant?.uid ||
        '';
      if (cid || uid) return { conversationId: String(cid || ''), peerUid: String(uid || '') };
      return null;
    };

    for (const node of findReactNodes(el, 2)) {
      for (const entry of getFiberEntries(node)) {
        if (entry.kind === 'props') {
          const hit = walkObjectGraph(entry.val, checkObj, 40, 3);
          if (hit) return hit;
        } else if (entry.val) {
          let fiber = entry.val;
          for (let step = 0; step < 12 && fiber; step += 1) {
            const hit = walkObjectGraph(fiber.memoizedProps, checkObj, 40, 3);
            if (hit) return hit;
            let hook = fiber.memoizedState;
            for (let hi = 0; hi < 12 && hook && typeof hook === 'object'; hi += 1) {
              if (hook.memoizedState && typeof hook.memoizedState === 'object') {
                const hookHit = walkObjectGraph(hook.memoizedState, checkObj, 24, 2);
                if (hookHit) return hookHit;
              }
              hook = hook.next;
            }
            fiber = fiber.return;
          }
        }
      }
    }
    return { conversationId: '', peerUid: '' };
  };

  const lookupStreak = ({ conversationId, peerUid }) => {
    if (conversationId && state.streaks.has(`conv:${conversationId}`)) {
      return state.streaks.get(`conv:${conversationId}`);
    }
    if (peerUid && state.streaks.has(`peer:${peerUid}`)) {
      return state.streaks.get(`peer:${peerUid}`);
    }
    if (conversationId) {
      const derivedPeer = codec.extractPeerUid(conversationId, readSelfUid());
      if (derivedPeer && state.streaks.has(`peer:${derivedPeer}`)) {
        return state.streaks.get(`peer:${derivedPeer}`);
      }
    }
    return null;
  };

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const createFlameSvg = () => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'octo-streak-fire-svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const layers = [
      [
        'octo-streak-flame-outer',
        'M12.6 2C16.6 5.6 19.2 9.4 19.2 13.8C19.2 18.2 16.1 21.6 12 21.6C7.9 21.6 4.8 18.2 4.8 14C4.8 11.1 6.1 8.9 7.6 7.4C7.4 8.9 8 10 9 10.5C8.5 7.4 9.9 4.3 12.6 2Z',
      ],
      [
        'octo-streak-flame-mid',
        'M12.5 5.4C15.6 8.3 17.5 11.4 17.5 14.5C17.5 17.8 15.1 20.2 12 20.2C8.9 20.2 6.5 17.8 6.5 14.5C6.5 12.3 7.5 10.5 8.8 9.2C8.9 10.4 9.5 11.3 10.3 11.7C9.9 9.5 10.8 7.1 12.5 5.4Z',
      ],
      [
        'octo-streak-flame-core',
        'M12.1 11.8C14 13.4 14.9 15 14.9 16.8C14.9 18.6 13.6 19.9 12 19.9C10.4 19.9 9.1 18.6 9.1 16.8C9.1 15.1 10.1 13.4 12.1 11.8Z',
      ],
    ];
    for (const [cls, d] of layers) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('class', cls);
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  };

  const applyStreakBadge = (hostEl, rec) => {
    const existing = hostEl.querySelector(':scope > .octo-streak-badge');
    const status = codec.computeStreakStatus(rec, readSelfUid(), Date.now());
    if (!status.active || status.counter <= 0) {
      if (existing) existing.remove();
      return;
    }

    const tier = status.tier || codec.resolveStreakTier(status.level, status.counter) || 1;
    const lvlStr = String(tier);
    const cntStr = String(status.counter);
    let fireEl = existing ? existing.querySelector(':scope > .octo-streak-fire') : null;
    let countEl = existing ? existing.querySelector(':scope > .octo-streak-count') : null;
    const hasSvg = Boolean(fireEl && fireEl.querySelector(':scope > .octo-streak-fire-svg'));
    if (
      existing &&
      hasSvg &&
      existing.dataset.counter === cntStr &&
      existing.getAttribute('data-level') === lvlStr &&
      existing.classList.contains('octo-streak-badge--risk') === Boolean(status.atRisk)
    ) {
      return true;
    }

    const badge = existing || document.createElement('span');
    badge.className = status.atRisk
      ? 'octo-streak-badge octo-streak-badge--risk'
      : 'octo-streak-badge';
    badge.dataset.counter = cntStr;
    badge.setAttribute('data-octo-streak', '1');
    badge.setAttribute('data-level', lvlStr);
    const title =
      status.atRisk && state.labels.atRiskHint
        ? `${formatDays(status.counter)} · ${state.labels.atRiskHint}`
        : formatDays(status.counter);
    badge.title = title;
    badge.setAttribute('aria-label', title);

    if (!fireEl || !countEl || !hasSvg) {
      fireEl = document.createElement('span');
      fireEl.className = 'octo-streak-fire';
      fireEl.setAttribute('aria-hidden', 'true');
      fireEl.appendChild(createFlameSvg());
      countEl = document.createElement('span');
      countEl.className = 'octo-streak-count';
      badge.replaceChildren(fireEl, countEl);
    }
    if (countEl.textContent !== cntStr) countEl.textContent = cntStr;
    if (!existing) hostEl.appendChild(badge);
    ensureStyle(hostEl.getRootNode());
    return true;
  };

  const isRichOrStreakConvLike = (o) =>
    Boolean(
      o &&
      typeof o === 'object' &&
      (isRichConversationLike(o) ||
        o.streakInfo ||
        o.streak_info ||
        o.streakCounter != null ||
        o.streakDays != null ||
        (o.ext && typeof o.ext === 'object')),
    );

  const scanFiberEntriesForConv = (el, matcher) => {
    const check = (o) => (matcher(o) ? o : null);
    for (const node of findReactNodes(el, 2)) {
      for (const entry of getFiberEntries(node)) {
        if (entry.kind === 'props') {
          const hit = walkObjectGraph(entry.val, check, 40, 4);
          if (hit) return hit;
        } else if (entry.val) {
          let fiber = entry.val;
          for (let step = 0; step < 10 && fiber; step += 1) {
            const hit = walkObjectGraph(fiber.memoizedProps, check, 40, 4);
            if (hit) return hit;
            let hook = fiber.memoizedState;
            for (let hi = 0; hi < 12 && hook && typeof hook === 'object'; hi += 1) {
              if (hook.memoizedState && typeof hook.memoizedState === 'object') {
                const hookHit = walkObjectGraph(hook.memoizedState, check, 24, 3);
                if (hookHit) return hookHit;
              }
              hook = hook.next;
            }
            fiber = fiber.return;
          }
        }
      }
    }
    return null;
  };

  const extractRowConversationObj = (el) =>
    scanFiberEntriesForConv(el, isRichOrStreakConvLike) ||
    scanFiberEntriesForConv(el, isConversationLike);

  const getNickSnap = (el, target) => {
    const convAttr = el.getAttribute('data-conversation-id') || '';
    const peerAttr = el.getAttribute('data-peer-uid') || '';
    const badge = target.querySelector(':scope > .octo-streak-badge');
    const full = target.textContent || '';
    const nick = badge
      ? full.slice(0, Math.max(0, full.length - (badge.textContent || '').length))
      : full;
    return `${convAttr}|${peerAttr}|${nick}`;
  };

  const resolveCachedIdentity = (el, target) => {
    const snap = getNickSnap(el, target);
    const cached = state.rowIdCache.get(el);
    if (cached && cached.snap === snap && (cached.id.conversationId || cached.id.peerUid)) {
      return cached.id;
    }
    const id = resolveItemIdentity(el);
    if (id.conversationId || id.peerUid) {
      state.rowIdCache.set(el, { snap, id });
    }
    return id;
  };

  const renderStreakBadges = (forDiag = false) => {
    if (!forDiag && state.streaks.size === 0) {
      state.diag.matchedRows = 0;
      return;
    }
    let matchedCount = 0;
    const seenRows = new Set();
    const rowSelector = [
      '[data-e2e="dm-new-conversation-item"]',
      '[data-e2e="chat-list-item"]',
      '[class*="ConversationItem" i]',
      '[class*="SessionItem" i]',
      '[class*="ContactItem" i]',
      '[class*="ChatItem" i]',
      '[class*="ListItem" i]',
      '[class*="ThreadItem" i]',
      '[class*="InboxItem" i]',
      '[class*="DialogItem" i]',
      '[role="listitem"]',
      '[role="option"]',
      '[role="row"]',
    ].join(', ');
    const rows = deepAll(rowSelector).filter(
      (row) => !row.closest('[role="menu"], [role="dialog"], [class*="DivSideNavContainer"]'),
    );

    const selfUid = readSelfUid();
    const rowBatch = [];
    const processRow = (row) => {
      if (seenRows.has(row)) return false;
      seenRows.add(row);
      if (forDiag) {
        const rowConv = extractRowConversationObj(row);
        if (rowConv) {
          const recFromRow = inspectConversationObj(rowConv, selfUid, 'row-fiber', true);
          if (recFromRow && ingestRecord(recFromRow, false)) rowBatch.push(recFromRow);
        }
      }
      if (!state.streaks.size) return false;
      const target =
        row.querySelector(
          '[data-e2e="dm-new-conversation-nickname"], [data-e2e="chat-nickname"], [class*="Nickname" i], [class*="Name" i], [class*="Title" i]',
        ) || row;
      const id = resolveCachedIdentity(row, target);
      const rec = lookupStreak(id);
      if (applyStreakBadge(target, rec)) {
        matchedCount += 1;
        return true;
      }
      return false;
    };

    for (const row of rows) processRow(row);
    if (rowBatch.length) emitStreaks(rowBatch);

    // Структурный фоллбэк нужен только если ни один селектор строк не сработал.
    if (rows.length === 0 && matchedCount === 0 && state.streaks.size > 0) {
      const paneLimitX = Math.max(460, window.innerWidth * 0.55);
      const candidates = deepAll('div, li, a').filter((el) => {
        if (seenRows.has(el) || !isVisible(el)) return false;
        if (el.closest('[role="menu"], [role="dialog"], [class*="DivSideNavContainer"], header')) {
          return false;
        }
        const r = el.getBoundingClientRect();
        if (
          r.height < 44 ||
          r.height > 120 ||
          r.width < 160 ||
          r.width > 480 ||
          r.left > paneLimitX
        ) {
          return false;
        }
        const txt = (el.textContent || '').trim();
        return Boolean(el.querySelector('img')) || (txt.length > 0 && txt.length <= 240);
      });
      for (let i = 0; i < Math.min(candidates.length, 40); i += 1) {
        const el = candidates[i];
        const hasChildCand = candidates.some((other) => other !== el && el.contains(other));
        if (!hasChildCand) processRow(el);
      }
    }

    const header = deepAll(
      '[data-e2e="dm-new-conversation-header"], [class*="ChatHeader" i], [class*="ConversationHeader" i], [class*="ThreadHeader" i], [class*="MessageHeader" i]',
    )[0];
    if (header) {
      const target =
        header.querySelector(
          '[data-e2e="dm-new-chat-nickname"], [data-e2e="chat-nickname"], [class*="Nickname" i], [class*="Name" i], [class*="Title" i]',
        ) || header;
      const id = resolveCachedIdentity(header, target);
      const rec = lookupStreak(id);
      if (applyStreakBadge(target, rec)) matchedCount += 1;
    }
    state.diag.matchedRows = matchedCount;
  };

  const recordError = (err) => {
    if (!state.diag.lastError) {
      state.diag.lastError = String(err?.name || 'Error')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 32);
    }
  };

  const refresh = (force = false) => {
    const hiddenUtility = isHiddenUtilityFrame();
    if (!hiddenUtility) {
      refreshShadowHosts(force);
      try {
        ensureStyle();
      } catch (err) {
        recordError(err);
      }
      try {
        recoverUnsupportedStickers(force);
      } catch (err) {
        recordError(err);
      }
    }
    try {
      findAndHookBytedIM(false, force);
    } catch (err) {
      recordError(err);
    }
    if (!hiddenUtility) {
      try {
        renderStreakBadges(false);
      } catch (err) {
        recordError(err);
      }
    }
  };

  const scheduleBadgeRender = () => {
    if (state.badgeTimer !== null) return;
    state.badgeTimer = setTimeout(() => {
      state.badgeTimer = null;
      if (isHiddenUtilityFrame()) return;
      try {
        renderStreakBadges(false);
      } catch (err) {
        recordError(err);
      }
    }, 120);
  };

  const scheduleRefresh = () => {
    if (state.dirtyTimer !== null) return;
    state.dirtyTimer = setTimeout(() => {
      state.dirtyTimer = null;
      if (state.scrolling) {
        scheduleRefresh();
        return;
      }
      refresh(false);
    }, 380);
  };

  const diagnoseStreaks = async () => {
    refreshShadowHosts(true);
    findAndHookBytedIM(true, true);
    scanLocalStorageStreaks(readSelfUid());
    await scanIndexedDbStreaks(true);
    renderStreakBadges(true);
    const idbCount = state.diag.idbCount;

    const samples = [];
    const seenRecKeys = new Set();
    for (const rec of state.streaks.values()) {
      if (samples.length >= 10) break;
      const key = rec.conversationId || rec.peerUid;
      if (key && seenRecKeys.has(key)) continue;
      if (key) seenRecKeys.add(key);
      samples.push({
        counter: rec.counter,
        level: rec.level,
        active: rec.active,
        source: rec.source,
        usersCount: Array.isArray(rec.users) ? rec.users.length : 0,
      });
    }

    return {
      hasBytedIM: state.diag.hasBytedIM,
      bytedIMSource: state.diag.bytedIMSource,
      convListSource: state.diag.convListSource,
      convSampleMeta: state.diag.convSampleMeta,
      idbCount,
      idbNames: Array.from(state.diag.idbNames),
      idbStores: Array.from(state.diag.idbStores),
      idbConvCount: state.diag.idbConvCount,
      conversationCount: state.diag.conversationCount,
      mmMsgCount: state.diag.mmMsgCount,
      mmReportedCount: state.diag.mmReportedCount,
      mmMsgTypes: Array.from(state.diag.mmMsgTypes),
      lsKeys: Array.from(state.diag.lsKeys),
      matchedRows: state.diag.matchedRows,
      lastError: state.diag.lastError,
      imKeys: Array.from(state.diag.imKeys),
      convKeys: Array.from(state.diag.convKeys),
      convExtKeys: Array.from(state.diag.convExtKeys),
      reactConvExtKeys: Array.from(state.diag.reactConvExtKeys),
      statusSubTypes: Array.from(state.diag.statusSubTypes),
      streakExtKeys: Array.from(state.diag.streakExtKeys),
      streakTipCount: state.diag.streakTipCount,
      livePacketsSeen: state.diag.livePacketsSeen,
      extractedCount: state.streaks.size,
      tipShapes: state.diag.tipShapes.slice(),
      samples,
    };
  };

  let latestStickerCandidates = [];

  const isStoreStateLike = (obj) =>
    Boolean(
      obj &&
      typeof obj === 'object' &&
      (obj.conversationMap || obj.messageMap || typeof obj.activeConversationId === 'string'),
    );

  const safeUrlHost = (rawUrl) => {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      return new URL(rawUrl, window.location.href).hostname.slice(0, 80);
    } catch {
      return '';
    }
  };

  const sanitizeShortStatus = (raw) =>
    String(raw || '')
      .replace(/https?:\/\/\S+/gi, '[url]')
      .replace(/\d{7,}/g, '[id]')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 140);

  const pickSafeKeys = (obj, cap = 24) => {
    if (!obj || typeof obj !== 'object') return [];
    const out = [];
    for (const k of readDictKeys(obj).slice(0, cap)) {
      const clean = sanitizeKey(k);
      if (clean && !out.includes(clean)) out.push(clean);
    }
    return out;
  };

  const discoverStoreAndActiveChat = (im) => {
    let storePlugin = null;
    let storeState = null;
    let activeConvApi = null;
    let activeConvId = '';
    let activeConvSource = 'none';

    const tryStoreObj = (cand, src) => {
      if (!cand || typeof cand !== 'object') return;
      for (const store of [cand.store, cand]) {
        const st = safeSyncRawCall(store, 'getState');
        if (isStoreStateLike(st)) {
          if (!storePlugin) storePlugin = cand;
          if (!storeState) storeState = st;
          if (
            !activeConvId &&
            typeof st.activeConversationId === 'string' &&
            st.activeConversationId
          ) {
            activeConvId = st.activeConversationId;
            activeConvSource = src;
          }
          return;
        }
      }
    };

    for (const target of [im, im?.__internal_ctx]) {
      if (!target || typeof target.resolve !== 'function') continue;
      for (const name of ['storePlugin', 'StorePlugin', 'storeProxy']) {
        try {
          tryStoreObj(target.resolve(name), `resolve.${name}`);
        } catch {
          /* сервис не зарегистрирован */
        }
      }
    }

    if (im?.plugin) {
      const pluginItems = Array.isArray(im.plugin)
        ? im.plugin
        : collectValues(im.plugin._plugins || im.plugin.plugins || im.plugin.map || im.plugin) ||
          [];
      for (const p of pluginItems.slice(0, 16)) {
        tryStoreObj(p, 'im.plugin');
      }
    }

    const fiberRoots = [
      document.querySelector('[data-e2e="dm-new-message-list"]'),
      document.querySelector('[data-e2e="dm-new-chat-bottom"]'),
      document.querySelector('[data-e2e="dm-new-conversation-header"]'),
      document.querySelector('[data-e2e="dm-new-chat-item"]'),
      document.querySelector('[data-e2e="chat-item"]'),
      document.querySelector('[class*="MessageList" i]'),
      document.querySelector('[class*="ChatMain" i]'),
      document.getElementById('app'),
      document.getElementById('root'),
    ];
    for (const el of fiberRoots) {
      if (storeState && activeConvId && activeConvApi) break;
      if (!el) continue;
      for (const node of findReactNodes(el, 6)) {
        for (const entry of getFiberEntries(node)) {
          const visit = (o) => {
            if (!o || typeof o !== 'object') return false;
            tryStoreObj(o, 'react-store');
            if (!activeConvApi && typeof o.forwardMessage === 'function') {
              activeConvApi = o;
              if (!activeConvId && typeof o.instance?.id === 'string' && o.instance.id) {
                activeConvId = o.instance.id;
                activeConvSource = 'react-conv-api';
              }
            }
            if (
              !activeConvId &&
              typeof o.activeConversationId === 'string' &&
              o.activeConversationId
            ) {
              activeConvId = o.activeConversationId;
              activeConvSource = 'react-active-id';
            }
            return Boolean(storeState && activeConvId && activeConvApi);
          };
          if (entry.kind === 'props') {
            walkObjectGraph(entry.val, visit, 50, 3);
          } else {
            let fiber = entry.val;
            for (let step = 0; step < 28 && fiber; step += 1) {
              walkObjectGraph(fiber.memoizedProps, visit, 45, 3);
              walkObjectGraph(fiber.memoizedState, visit, 35, 3);
              if (storeState && activeConvId && activeConvApi) break;
              fiber = fiber.return;
            }
          }
        }
      }
    }

    let cm = null;
    for (const target of [im, im?.__internal_ctx]) {
      if (!target || typeof target.resolve !== 'function') continue;
      try {
        cm = target.resolve('conversationManager') || null;
        if (cm) break;
      } catch {
        /* conversationManager не найден */
      }
    }
    if (!cm && im?.__internal_ctx?.conversationManager) {
      cm = im.__internal_ctx.conversationManager;
    }

    if (!activeConvId && cm && typeof cm === 'object') {
      for (const key of Object.keys(cm).slice(0, 48)) {
        if (!/^_?activeConv/i.test(key)) continue;
        const val = cm[key];
        if (typeof val === 'string' && val) {
          activeConvId = val;
          activeConvSource = `cm.${key}`;
          break;
        }
        if (val && typeof val === 'object' && typeof val.id === 'string' && val.id) {
          activeConvId = val.id;
          activeConvSource = `cm.${key}.id`;
          break;
        }
      }
    }

    const convEntry =
      activeConvId && storeState?.conversationMap?.get
        ? storeState.conversationMap.get(activeConvId)
        : null;
    if (!activeConvApi && convEntry?.api) activeConvApi = convEntry.api;
    const activeConvInstance =
      activeConvApi?.instance ||
      convEntry?.instance ||
      (activeConvId ? safeSyncRawCall(cm, 'getRaw', activeConvId) : null) ||
      (activeConvId ? safeSyncRawCall(cm, 'get', activeConvId) : null) ||
      null;

    return {
      storePlugin,
      storeState,
      convEntry,
      activeConvId,
      activeConvSource,
      activeConvApi,
      activeConvInstance,
      cm,
      cmKeys: cm ? collectProtoAndOwnKeys(cm, 2, 32) : [],
      storeKeys: storeState ? pickSafeKeys(storeState, 32) : [],
    };
  };

  const STICKER_MSG_TYPES = new Set([5, 15, 1805, 10002]);

  const extractStickerCandidate = (item, inStoreMap, activeConvId) => {
    if (!item || typeof item !== 'object') return null;
    const raw = item.instance && typeof item.instance === 'object' ? item.instance : item;
    const msgType = Math.round(Number(raw.type ?? item.type ?? raw.messageType ?? 0) || 0);
    const parsedContent = parseJsonDict(raw.content) || parseJsonDict(item.content);
    const stickerCard =
      raw.contentPb?.sticker_card ||
      item.contentPb?.sticker_card ||
      parsedContent?.sticker_card ||
      raw.sticker_card ||
      null;
    const hasStickerPayload = Boolean(
      stickerCard || parsedContent?.sticker || raw.sticker || item.sticker,
    );
    if (!STICKER_MSG_TYPES.has(msgType) && !hasStickerPayload) return null;
    if (raw.isRecalled || item.isRecalled) return null;

    const url = pickStickerUrlFromObj(raw) || pickStickerUrlFromObj(item);
    const resolution = stickerCard?.sticker?.resolution || parsedContent?.resolution || null;
    const width = Math.max(
      0,
      Math.round(Number(resolution?.width ?? parsedContent?.width ?? raw.width ?? 0) || 0),
    );
    const height = Math.max(
      0,
      Math.round(Number(resolution?.height ?? parsedContent?.height ?? raw.height ?? 0) || 0),
    );
    const stickerBizType = sanitizeKey(
      String(stickerCard?.sticker_biz_type || parsedContent?.sticker_biz_type || ''),
    );
    const clientId = String(raw.clientId || item.clientId || '').trim();
    const convId = String(
      raw.conversationId || raw.conversation_id || item.conversationId || '',
    ).trim();
    const inActiveConv = Boolean(activeConvId && convId && convId === activeConvId);
    const hasFileInfo = Boolean(raw.fileInfo || item.fileInfo);
    const fromMe = Boolean(
      raw.isFromMe ?? item.isFromMe ?? (state.selfUid && raw.sender === state.selfUid),
    );

    let score = 1;
    if (msgType === 1805 && stickerCard && url) score = 4;
    else if (msgType === 1805 && url) score = 3;
    else if (msgType === 5 && url) score = 2;
    if (inStoreMap) score += 0.5;
    if (!hasFileInfo) score += 0.2;
    if (!raw.isFailed && !item.isFailed) score += 0.1;

    return {
      wrapper: item,
      raw,
      inStoreMap,
      inActiveConv,
      type: msgType,
      subType: Math.round(Number(raw.subType ?? raw.messageType ?? 0) || 0),
      scene: sanitizeKey(String(raw.scene || '')),
      stickerBizType,
      clientId,
      convId,
      url,
      width,
      height,
      hasFileInfo,
      fromMe,
      score,
      sig: `${msgType}:${url || clientId}`,
      summary: {
        type: msgType,
        subType: Math.round(Number(raw.subType ?? raw.messageType ?? 0) || 0),
        scene: sanitizeKey(String(raw.scene || '')),
        stickerBizType,
        inActiveConv,
        inStoreMap,
        hasClientId: Boolean(clientId),
        hasServerId: Boolean(raw.serverId || item.serverId),
        hasContentPb: Boolean(raw.contentPb || item.contentPb),
        hasStickerCard: Boolean(stickerCard),
        stickerCardKeys: stickerCard ? pickSafeKeys(stickerCard, 16) : [],
        contentPbKeys: raw.contentPb ? pickSafeKeys(raw.contentPb, 16) : [],
        contentType: sanitizeKey(typeof raw.content),
        contentKeys: parsedContent ? pickSafeKeys(parsedContent, 16) : [],
        extKeys: pickSafeKeys(raw.ext, 16),
        hasFileInfo,
        hasUrl: Boolean(url),
        urlHost: safeUrlHost(url),
        width,
        height,
        fromMe,
      },
    };
  };

  const collectNativeStickerCandidates = (im, storeInfo) => {
    const seenObjs = new WeakSet();
    const msgEntries = [];
    let storeMsgCount = 0;
    let mmMsgCount = 0;

    const pushBatch = (container, inStoreMap, tag) => {
      if (!container) return;
      const tmp = [];
      unpackMsgContainer(container, tmp, 0, new Set());
      for (const m of tmp) {
        if (!m || typeof m !== 'object') continue;
        if (tag === 'store') storeMsgCount += 1;
        else if (tag === 'mm') mmMsgCount += 1;
        const raw = m.instance && typeof m.instance === 'object' ? m.instance : m;
        if (seenObjs.has(raw) && !inStoreMap) continue;
        seenObjs.add(raw);
        msgEntries.push({ item: m, inStoreMap });
      }
    };

    if (storeInfo?.storeState?.messageMap) {
      pushBatch(storeInfo.storeState.messageMap, true, 'store');
    }
    if (im) {
      const { list: convList, mm } = readConversationList(im, false);
      if (mm) {
        for (const root of [
          mm.messages,
          safeSyncRawCall(mm, 'getRawMap'),
          safeSyncRawCall(mm, 'getConversationMap'),
        ]) {
          pushBatch(root, false, 'mm');
        }
        if (Array.isArray(convList) && typeof mm.getList === 'function') {
          for (let i = 0; i < Math.min(convList.length, 60) && msgEntries.length < 2000; i += 1) {
            const cid =
              convList[i]?.id || convList[i]?.conversationId || convList[i]?.conversation_id;
            if (cid) pushBatch(safeSyncRawCall(mm, 'getList', cid), false, 'mm');
          }
        }
      }
    }

    const msgDomNodes = deepAll('[data-e2e="dm-new-chat-item"]');
    for (let i = 0; i < Math.min(msgDomNodes.length, 60); i += 1) {
      for (const entry of getFiberEntries(msgDomNodes[i])) {
        const grab = (o) => {
          if (isMessageLike(o) && !seenObjs.has(o)) {
            seenObjs.add(o);
            msgEntries.push({ item: o, inStoreMap: false });
          }
          return false;
        };
        if (entry.kind === 'props') walkObjectGraph(entry.val, grab, 35, 3);
        else {
          let fiber = entry.val;
          for (let s = 0; s < 10 && fiber; s += 1) {
            walkObjectGraph(fiber.memoizedProps, grab, 30, 3);
            fiber = fiber.return;
          }
        }
      }
    }

    const typeCounts = {};
    const stickerTypeCounts = {};
    const bySig = new Map();
    for (const entry of msgEntries) {
      const raw =
        entry.item.instance && typeof entry.item.instance === 'object'
          ? entry.item.instance
          : entry.item;
      const tKey = String(Math.round(Number(raw.type ?? entry.item.type ?? 0) || 0));
      typeCounts[tKey] = (typeCounts[tKey] || 0) + 1;

      const cand = extractStickerCandidate(
        entry.item,
        entry.inStoreMap,
        storeInfo?.activeConvId || '',
      );
      if (!cand) continue;
      const sk = String(cand.type);
      stickerTypeCounts[sk] = (stickerTypeCounts[sk] || 0) + 1;

      const prev = bySig.get(cand.sig);
      if (!prev || cand.score > prev.score) {
        bySig.set(cand.sig, cand);
      }
    }

    const candidates = Array.from(bySig.values()).sort((a, b) => b.score - a.score);
    latestStickerCandidates = candidates.slice(0, 50);

    const topMessageTypes = Object.entries(typeCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([type, count]) => ({ type: Number(type) || 0, count }));

    return {
      storeMsgCount,
      mmMsgCount,
      totalMsgsScanned: msgEntries.length,
      stickerMsgTotal: Object.values(stickerTypeCounts).reduce((a, b) => a + b, 0),
      uniqueStickers: candidates.length,
      stickerTypeCounts,
      topMessageTypes,
      candidates,
      samples: candidates.slice(0, 6).map((c) => c.summary),
    };
  };

  const diagnoseStickers = () => {
    refreshShadowHosts(true);
    findAndHookBytedIM(false, true);
    const im = state.foundIm;
    const storeInfo = discoverStoreAndActiveChat(im);
    const collected = collectNativeStickerCandidates(im, storeInfo);
    const activeConvFound = Boolean(
      storeInfo.activeConvInstance || storeInfo.activeConvApi || storeInfo.activeConvId,
    );
    return {
      hasBytedIM: Boolean(im),
      bytedIMSource: state.diag.bytedIMSource || 'none',
      hasStorePlugin: Boolean(storeInfo.storePlugin || storeInfo.storeState),
      storeKeys: storeInfo.storeKeys,
      cmKeys: storeInfo.cmKeys,
      activeConvFound,
      activeConvSource: storeInfo.activeConvSource,
      hasActiveConvInstance: Boolean(storeInfo.activeConvInstance),
      canForwardMessage: typeof storeInfo.activeConvApi?.forwardMessage === 'function',
      canCreateMessage: typeof im?.createMessage === 'function',
      canSendMessage: typeof im?.sendMessage === 'function',
      storeMsgCount: collected.storeMsgCount,
      mmMsgCount: collected.mmMsgCount,
      totalMsgsScanned: collected.totalMsgsScanned,
      stickerMsgTotal: collected.stickerMsgTotal,
      uniqueStickers: collected.uniqueStickers,
      stickerTypeCounts: collected.stickerTypeCounts,
      topMessageTypes: collected.topMessageTypes,
      bestCandidate: collected.samples[0] || null,
      samples: collected.samples,
      urlPath: sanitizeKey((window.location.pathname || '').slice(0, 48)),
    };
  };

  const previewNativeStickerTest = () => {
    const diag = diagnoseStickers();
    if (!diag.hasBytedIM) {
      return { ok: false, reason: 'no-im', diag };
    }
    if (
      !diag.activeConvFound ||
      (!diag.canForwardMessage &&
        !(diag.hasActiveConvInstance && diag.canCreateMessage && diag.canSendMessage))
    ) {
      return { ok: false, reason: 'no-active-conv', diag };
    }
    if (!latestStickerCandidates.length) {
      return { ok: false, reason: 'no-stickers-found', diag };
    }
    const best = latestStickerCandidates[0];
    const via =
      best.inStoreMap && best.clientId && diag.canForwardMessage && !best.hasFileInfo
        ? 'store-forward'
        : 'im-create-send';
    return {
      ok: true,
      via,
      totalFound: latestStickerCandidates.length,
      candidate: best.summary,
      diag,
    };
  };

  const testSendNativeSticker = async () => {
    refreshShadowHosts(true);
    findAndHookBytedIM(false, true);
    const im = state.foundIm;
    const storeInfo = discoverStoreAndActiveChat(im);
    const collected = collectNativeStickerCandidates(im, storeInfo);
    const best = collected.candidates[0];
    if (!im) return { ok: false, reason: 'no-im' };
    if (!best) return { ok: false, reason: 'no-stickers-found' };

    const canForward =
      best.inStoreMap &&
      best.clientId &&
      typeof storeInfo.activeConvApi?.forwardMessage === 'function' &&
      !best.hasFileInfo;
    const canCreate =
      Boolean(storeInfo.activeConvInstance) &&
      typeof im.createMessage === 'function' &&
      typeof im.sendMessage === 'function';

    if (!canForward && !canCreate) {
      return { ok: false, reason: 'no-send-api', candidate: best.summary };
    }

    const via = canForward ? 'store-forward' : 'im-create-send';
    try {
      let rawRes = null;
      let ok = false;
      if (canForward) {
        rawRes = await storeInfo.activeConvApi.forwardMessage(best.clientId);
        ok = Boolean(rawRes?.ok && rawRes?.value?.success !== false);
      } else {
        const raw = best.raw;
        const msgObj = await im.createMessage({
          conversation: storeInfo.activeConvInstance,
          type: raw.type,
          content: raw.content,
          ext: raw.ext,
          mentionedUsers: raw.mentionedUsers,
          contentPb: raw.contentPb,
          scene: raw.scene,
          bizPersistentExtra: raw.bizPersistentExtra,
          bizTransientExtra: raw.bizTransientExtra,
        });
        rawRes = await im.sendMessage({ message: msgObj });
        ok = Boolean(rawRes?.success);
      }

      const details =
        (rawRes?.value && typeof rawRes.value === 'object' ? rawRes.value : null) ||
        (rawRes?.details && typeof rawRes.details === 'object' ? rawRes.details : null) ||
        rawRes;
      const payload =
        details?.payload && typeof details.payload === 'object' ? details.payload : null;
      const ext = payload?.ext && typeof payload.ext === 'object' ? payload.ext : null;
      const statusCode =
        details?.statusCode != null && Number.isFinite(Number(details.statusCode))
          ? Number(details.statusCode)
          : null;
      const checkCodeRaw =
        ext?.['s:send_response_check_code'] ?? details?.checkMsg?.status_code ?? null;
      const checkCode =
        checkCodeRaw != null && checkCodeRaw !== '' && Number.isFinite(Number(checkCodeRaw))
          ? Number(checkCodeRaw)
          : null;

      return {
        ok,
        via,
        candidate: best.summary,
        statusCode,
        statusMsg: sanitizeShortStatus(details?.statusMsg || rawRes?.error?.message || ''),
        checkCode,
        checkMsg: sanitizeShortStatus(
          ext?.['s:send_response_check_message'] || details?.checkMsg?.status_msg || '',
        ),
        hasServerId: Boolean(payload?.serverId),
        flightStatus:
          payload?.flightStatus != null && Number.isFinite(Number(payload.flightStatus))
            ? Number(payload.flightStatus)
            : null,
        errorName: sanitizeKey(rawRes?.error?.name || details?.innerError?.name || ''),
        errorMsg: sanitizeShortStatus(
          details?.innerError?.message || (ok ? '' : rawRes?.error?.message || ''),
        ),
      };
    } catch (err) {
      return {
        ok: false,
        via,
        candidate: best.summary,
        statusCode: null,
        statusMsg: '',
        checkCode: null,
        checkMsg: '',
        hasServerId: false,
        flightStatus: null,
        errorName: sanitizeKey(err?.name || 'Error'),
        errorMsg: sanitizeShortStatus(err?.message || ''),
      };
    }
  };

  seedInitialStreaks(config?.initialStreaks);

  const SELF_MUTATION_GUARD =
    '[data-octo-streak], .octo-dm-sticker-fallback, #octo-chat-enhance-css, input, textarea, [contenteditable="true"], [role="textbox"], video, [class*="SeekBar" i], [class*="ProgressBar" i]';

  const observer = new MutationObserver((mutations) => {
    let relevant = false;
    for (let i = 0; i < mutations.length; i += 1) {
      const m = mutations[i];
      const t = m.target;
      if (t && t.nodeType === 1 && t.closest?.(SELF_MUTATION_GUARD)) continue;
      for (let j = 0; j < m.addedNodes.length; j += 1) {
        const n = m.addedNodes[j];
        if (n.nodeType === 1) {
          if (
            n.hasAttribute?.('data-octo-streak') ||
            n.classList?.contains('octo-dm-sticker-fallback') ||
            n.id === state.styleId
          ) {
            continue;
          }
          if (n.shadowRoot) state.shadowHosts.add(n);
          relevant = true;
          break;
        }
        if (n.nodeType === 3 && UNSUPPORTED_RE.test(n.textContent || '')) {
          relevant = true;
          break;
        }
      }
      if (relevant) break;
    }
    if (relevant) scheduleRefresh();
  });
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  window.addEventListener(
    'scroll',
    () => {
      state.scrolling = true;
      if (state.scrollTimer !== null) clearTimeout(state.scrollTimer);
      state.scrollTimer = setTimeout(() => {
        state.scrolling = false;
        state.scrollTimer = null;
      }, 200);
    },
    { passive: true, capture: true },
  );

  window.__octoChatEnhance = {
    update(next, force = true) {
      if (next?.token) state.token = next.token;
      if (next?.css) state.css = next.css;
      if (next?.styleId) state.styleId = next.styleId;
      if (next?.signalPrefix) state.signalPrefix = next.signalPrefix;
      if (next?.labels) state.labels = next.labels;
      seedInitialStreaks(next?.initialStreaks);
      refresh(force !== false);
    },
    refresh: () => refresh(true),
    diagnoseStreaks,
    diagnoseStickers,
    previewNativeStickerTest,
    testSendNativeSticker,
    // Для отладки/тестирования локальной симуляции входящего пакета.
    _ingestRaw(obj) {
      const rec = codec.extractStreakFromObject(obj, obj?.conversationId, readSelfUid(), 'test');
      if (rec) {
        ingestRecord(rec, true);
        renderStreakBadges(false);
      }
      return rec;
    },
  };

  refresh(true);
}

function buildChatEnhancementsPayload() {
  return {
    token: streaks.getBridgeToken(),
    css: CHAT_ENHANCE_CSS,
    styleId: STYLE_ID,
    signalPrefix: SIGNAL_PREFIX,
    initialStreaks: streaks.getSnapshot(),
    labels: {
      streakDays: i18n.t('Огонёк: {0} дн.'),
      atRiskHint: i18n.t('Напишите сегодня, чтобы сохранить'),
    },
  };
}

function buildChatEnhancementsScript(payload = buildChatEnhancementsPayload()) {
  return `(${installChatEnhancements.toString()})(${JSON.stringify(payload)}, ${createStreakCodec.toString()})`;
}

function buildChatEnhancementsUpdateScript(payload) {
  return `(() => {
    const api = window.__octoChatEnhance;
    if (!api || typeof api.update !== 'function') return false;
    api.update(${JSON.stringify(payload)}, false);
    return true;
  })()`;
}

function resetFrameState(wc) {
  if (!wc) return;
  cssKeys.delete(wc);
  try {
    if (wc.mainFrame) injectedFrameKeys.delete(wc.mainFrame);
    for (const frame of wc.mainFrame?.framesInSubtree || []) {
      if (frame) injectedFrameKeys.delete(frame);
    }
  } catch {
    /* игнорируем */
  }
}

function applyCss(wc) {
  if (cssKeys.has(wc)) return;
  const prev = cssKeys.get(wc);
  wc.insertCSS(CHAT_ENHANCE_CSS, { cssOrigin: 'user' })
    .then((key) => {
      if (wc.isDestroyed()) {
        wc.removeInsertedCSS(key).catch(() => {});
        return;
      }
      cssKeys.set(wc, key);
      if (prev && prev !== key) wc.removeInsertedCSS(prev).catch(() => {});
    })
    .catch((err) => {
      logger.throttled(
        'chat-enhance-css',
        5000,
        'DEBUG',
        'chat-enhance',
        'insertCSS failed',
        err?.message,
      );
    });
}

function applyFrame(frame, payload, wc, isMain) {
  if (!frame || frame.isDestroyed?.()) return;
  const frameUrl = (isMain ? wc.getURL() : frame.url) || '';
  const frameKey = `${frameUrl}|${payload.token}|${payload.labels.streakDays}|${payload.labels.atRiskHint}`;
  const alreadyInjected = injectedFrameKeys.get(frame) === frameKey;
  const execScript = alreadyInjected
    ? buildChatEnhancementsUpdateScript(payload)
    : buildChatEnhancementsScript(payload);
  try {
    frame
      .executeJavaScript(execScript, false)
      .then((result) => {
        if (wc.isDestroyed() || frame.isDestroyed?.()) return;
        if (alreadyInjected && result === false) {
          injectedFrameKeys.delete(frame);
          const fallback = buildChatEnhancementsScript(payload);
          return frame.executeJavaScript(fallback, false).then(() => {
            if (!wc.isDestroyed() && !frame.isDestroyed?.()) {
              injectedFrameKeys.set(frame, frameKey);
            }
          });
        }
        injectedFrameKeys.set(frame, frameKey);
      })
      .catch((err) => {
        injectedFrameKeys.delete(frame);
        if (!wc.isDestroyed()) {
          if (isMain) logger.warn('chat-enhance', 'exec failed', err?.message);
          else {
            logger.throttled(
              'chat-enhance-frame-exec',
              5000,
              'WARN',
              'chat-enhance',
              'subframe exec failed',
              err?.message,
            );
          }
        }
      });
  } catch {
    /* фрейм уже ушёл */
  }
}

function runApplyNow(wc = ctx.chatView?.webContents) {
  if (!wc || wc.isDestroyed()) return;
  const url = wc.getURL() || '';
  if (!isChatPageUrl(url) && !hasChatSubframe(wc)) return;

  attach(wc);
  applyCss(wc);
  const payload = buildChatEnhancementsPayload();
  const target = wc.mainFrame || wc;
  applyFrame(target, payload, wc, true);

  let frames = [];
  let mainOrigin = '';
  try {
    mainOrigin = wc.mainFrame?.origin || '';
    frames = wc.mainFrame?.framesInSubtree || [];
  } catch {
    frames = [];
  }
  logger.throttled('chat-enhance-apply', 5000, 'DEBUG', 'chat-enhance', 'apply', {
    frames: frames.length,
    url: logger.sanitizeUrl(url),
  });
  for (const frame of frames) {
    if (!frame || frame === wc.mainFrame || frame.isDestroyed?.()) continue;
    const fUrl = frame.url || '';
    if (!fUrl.startsWith('about:') && !isTikTokUrl(fUrl) && frame.origin !== mainOrigin) {
      continue;
    }
    applyFrame(frame, payload, wc, false);
  }
}

function apply(wc = ctx.chatView?.webContents) {
  if (!wc || wc.isDestroyed()) return;
  if (applyCoalesceTimers.has(wc)) return;
  const timer = setTimeout(() => {
    applyCoalesceTimers.delete(wc);
    if (!wc.isDestroyed()) runApplyNow(wc);
  }, 35);
  if (typeof timer.unref === 'function') timer.unref();
  applyCoalesceTimers.set(wc, timer);
}

function scheduleApply(wc = ctx.chatView?.webContents, delayMs = 1500) {
  if (!wc || wc.isDestroyed()) return;
  const prev = applyTimers.get(wc);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    applyTimers.delete(wc);
    const pendingCoalesce = applyCoalesceTimers.get(wc);
    if (pendingCoalesce) {
      clearTimeout(pendingCoalesce);
      applyCoalesceTimers.delete(wc);
    }
    if (!wc.isDestroyed()) runApplyNow(wc);
  }, delayMs);
  if (typeof timer.unref === 'function') timer.unref();
  applyTimers.set(wc, timer);
}

module.exports = {
  attach,
  apply,
  scheduleApply,
  resetFrameState,
  isChatPageUrl,
  hasChatSubframe,
};
