if (window.__octoChatEnhance && typeof window.__octoChatEnhance.update === 'function') {
  window.__octoChatEnhance.update(config);
  return;
}

const codec = buildCodec();
const petCodec = typeof buildPetCodec === 'function' ? buildPetCodec() : null;
const state = {
  token: config?.token || '',
  css: config?.css || '',
  styleId: config?.styleId || 'octo-chat-enhance-css',
  signalPrefix: config?.signalPrefix || 'OCTO_CHAT_ENHANCE',
  labels: config?.labels || {},
  selfUid: '',
  streaks: new Map(),
  pets: new Map(),
  petPending: new Map(),
  petSkimDone: false,
  aliases: new Map(),
  groupIds: new Set(),
  freshStreaks: new WeakSet(),
  subscriptions: new WeakMap(),
  processors: new WeakMap(),
  hookedStores: new WeakSet(),
  seenMsgRefs: new WeakSet(),
  seenTips: new WeakSet(),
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
    streakTipChats: new Set(),
    live: {
      liveSubscriptions: 0,
      liveMissingEvents: [],
      liveEventsSeen: 0,
      liveIncomingEvents: 0,
      liveProcessors: 0,
      liveProcessorFailures: 0,
      liveProcessorCalls: 0,
      liveBufferedAtAttach: 0,
      liveBufferMeasured: 0,
      liveStatusMessages: 0,
      liveCursorTypesKnown: 0,
      liveStatusChain: 0,
      liveMessagesSeen: 0,
      livePacketsSeen: 0,
      liveRecordsAccepted: 0,
      inboxPages: 0,
      inboxCommands: 0,
      inboxComplete: 0,
      inboxErrors: 0,
    },
    pets: {
      eventsSeen: 0,
      liveEvents: 0,
      inboxEvents: 0,
      recordsAccepted: 0,
      cmdMessages: 0,
      status2001: 0,
      withPetValue: 0,
      actionsOnly: 0,
      sceneEvents: 0,
      staleRejected: 0,
    },
    staleRejected: 0,
    tipShapes: [],
    seenTipSigs: new Set(),
  },
  foundIm: null,
  scannedRowFibers: new WeakMap(),
  shadowHosts: new Set(),
  lastShadowScanAt: 0,
  lastDiscoveryAt: 0,
  lastImInspectAt: 0,
  imRetryTimer: null,
  discoveryRetryTimer: null,
  lastStickerScanAt: 0,
  lastIdbScanAt: 0,
  emptyIdbScans: 0,
  lastIdbRoute: '',
  idbInitialDoneRoute: '',
  lastScanDiagSig: '',
  messageScan: null,
  inboxSync: null,
  historyScans: new Map(),
  rescanMessages: false,
  lastLsScanAt: 0,
  idbScanning: false,
  idbRetryTimer: null,
  scrolling: false,
  scrollTimer: null,
  storeRefreshTimer: null,
  badgeTimer: null,
  deadlineTimer: null,
  nextDeadline: Infinity,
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
  for (const rec of list) ingestRecord(rec, false, true);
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

const emitStreaks = (items, diag = null, inboxSyncedAt = 0) => {
  if ((!items.length && !diag && !inboxSyncedAt) || !state.token) return;
  const payload = { selfUid: readSelfUid(), items };
  if (diag) payload.diag = diag;
  if (inboxSyncedAt) payload.inboxSyncedAt = inboxSyncedAt;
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

const seedInitialPets = (list) => {
  if (!petCodec || !Array.isArray(list)) return;
  for (const rec of list) ingestPet(rec, 'cache');
  if (state.pets.size) flushPets();
};

// Серийчик хранится по тому же каноническому ID диалога, что и огоньки.
const ingestPet = (rec, origin = 'live') => {
  if (!petCodec || !rec || !rec.conversationId) return null;
  const id = state.aliases.get(rec.conversationId) || rec.conversationId;
  const stored = {
    ...rec,
    conversationId: id,
    source: String(rec.source || origin).slice(0, 32),
  };
  const prev = state.pets.get(id);
  const merged = petCodec.mergePetRecord(prev, stored);
  if (!merged) return null;
  if (prev && JSON.stringify(prev) === JSON.stringify(merged)) return prev;
  state.pets.set(id, merged);
  if (origin === 'live') state.diag.pets.recordsAccepted += 1;
  return merged;
};

const emitPets = (items, diag = null) => {
  if (!state.token || (!items.length && !diag)) return;
  const payload = { selfUid: readSelfUid() || '', items };
  if (diag) payload.diag = diag;
  if (isSubframe) {
    emitConsoleSignal({ type: 'petUpdate', payload });
    return;
  }
  try {
    window.dispatchEvent(
      new window.CustomEvent('__octo_pet', {
        detail: { octoPet: true, token: state.token, payload },
      }),
    );
  } catch {
    /* игнорируем ошибки сериализации */
  }
};

const flushPets = (diag = null) => {
  const items = Array.from(state.pets.values()).map((rec) => ({ ...rec }));
  emitPets(items, diag || { ...state.diag.pets });
};

// Запись с известным ID хранится только по диалогу. У одного собеседника
// могут быть разные диалоги, поэтому поиск по нему выполняется отдельно.
const uniqueStreaks = () => new Set(state.streaks.values());
const scheduleDeadline = (record) => {
  const next = codec.nextStreakDeadline(record);
  if (next >= state.nextDeadline) return;
  state.nextDeadline = next;
  clearTimeout(state.deadlineTimer);
  state.deadlineTimer = setTimeout(
    () => {
      state.nextDeadline = Infinity;
      scheduleBadgeRender();
      for (const r of uniqueStreaks()) scheduleDeadline(r);
    },
    Math.min(next - Date.now(), 2147483647),
  );
};
const freshCount = (records) => Array.from(records).filter((r) => state.freshStreaks.has(r)).length;

const emitScanDiagSummary = () => {
  if (!state.token || isHiddenUtilityFrame()) return;
  const summary = {
    hasBytedIM: state.diag.hasBytedIM,
    bytedIMSource: state.diag.bytedIMSource,
    convListSource: state.diag.convListSource,
    conversationCount: state.diag.conversationCount,
    mmMsgCount: state.diag.mmMsgCount,
    idbCount: state.diag.idbCount,
    idbStores: Array.from(state.diag.idbStores).slice(0, 12),
    idbConvCount: state.diag.idbConvCount,
    streakTipCount: state.diag.streakTipCount,
    streakTipChats: state.diag.streakTipChats.size,
    header: state.diag.header,
    matchedRows: state.diag.matchedRows,
    ...state.diag.live,
    extractedCount: uniqueStreaks().size,
    freshExtractedCount: freshCount(uniqueStreaks()),
    staleRejected: state.diag.staleRejected,
    idbPending: state.idbScanning,
    statusSubTypes: Array.from(state.diag.statusSubTypes).slice(0, 12),
    streakExtKeys: Array.from(state.diag.streakExtKeys).slice(0, 12),
    lastError: state.diag.lastError,
  };
  const sig = JSON.stringify(summary);
  if (sig === state.lastScanDiagSig) return;
  state.lastScanDiagSig = sig;
  emitStreaks([], summary);
};

const ingestRecord = (rec, notify = true, initial = false) => {
  if (!rec || typeof rec !== 'object') return false;
  const full = state.aliases.get(rec.conversationId);
  if (full === null || (!rec.conversationId && !rec.peerUid)) return false;
  if (full) {
    rec.conversationId = full;
    rec.peerUid ||= codec.extractPeerUid(full, readSelfUid());
  }
  const key = rec.conversationId ? `conv:${rec.conversationId}` : `peer:${rec.peerUid}`;
  const prev = state.streaks.get(key);
  const merged = codec.mergeStreakRecord(prev, rec);
  if (!merged) {
    if (!initial) state.diag.staleRejected += 1;
    return false;
  }
  if (codec.sameStreakRecord(prev, merged)) {
    if (!initial) state.freshStreaks.add(prev);
    return false;
  }
  // Пакет и локальные индексы должны получить одну версию записи.
  Object.assign(rec, merged);
  if (!merged.missingCounter) delete rec.missingCounter;
  if (!initial || (prev && state.freshStreaks.has(prev))) state.freshStreaks.add(rec);
  state.streaks.set(key, rec);
  scheduleDeadline(rec);
  if (notify) emitStreaks([rec]);
  return true;
};

const registerAliases = (aliases) => {
  const changes = [];
  for (const [short, full] of aliases) {
    const known = state.aliases.get(short);
    if (known === full) continue;
    if (known !== undefined || !full) {
      state.aliases.set(short, null);
      continue;
    }
    state.aliases.set(short, full);
    // Событие или запись с диска могли прийти до загрузки карты диалогов.
    const prior = state.streaks.get(`conv:${short}`);
    if (!prior) continue;
    state.streaks.delete(`conv:${short}`);
    ingestRecord({ ...prior }, false, !state.freshStreaks.has(prior));
    const current = state.streaks.get(`conv:${full}`);
    if (current) changes.push({ ...current, previousConversationId: short });
  }
  if (changes.length) emitStreaks(changes);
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
        const rootFiber = node[k]?._internalRoot?.current || node[k]?.current || node[k];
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
