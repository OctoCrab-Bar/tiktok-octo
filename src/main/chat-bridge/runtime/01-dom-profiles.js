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
let lastSelfUid = '';
let lastSelectedConvId = '';
let lastSelectedAt = 0;

const isUsefulProfileName = (s, peerUid = '') => {
  const t = String(s || '').trim();
  return Boolean(
    t && t !== 'TikTok' && (!peerUid || t !== String(peerUid)) && !/^@?\d{5,}$/.test(t),
  );
};

const recordProfile = (map, uidHint, rawObj) => {
  if (!rawObj || typeof rawObj !== 'object') return;
  let obj = rawObj;
  for (let unwrap = 0; unwrap < 3; unwrap += 1) {
    const nextObj =
      obj.user ||
      obj.userInfo ||
      obj.user_info ||
      obj.profile ||
      obj.baseInfo ||
      obj.simpleUser ||
      obj.author ||
      obj.member ||
      obj.data ||
      null;
    if (nextObj && typeof nextObj === 'object' && nextObj !== obj) {
      obj = nextObj;
    } else {
      break;
    }
  }
  if (!obj || typeof obj !== 'object') return;
  const hint = String(uidHint || '').trim();
  const numericCand = [obj.uid, obj.userId, obj.user_id, hint, obj.id]
    .map((v) => String(v || '').trim())
    .find((v) => /^\d{5,24}$/.test(v));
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
  if (/^\d{5,24}$/.test(hint) && hint !== uid) {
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
const processorAttempts = new WeakMap();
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
