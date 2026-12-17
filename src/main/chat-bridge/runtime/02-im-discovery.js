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
  if (lastDiscoveryAt && now - lastDiscoveryAt < (cachedIm ? 900 : 250)) return cachedIm;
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
      st.conversations ||
      st.conversationList),
  );

const readStoreInfo = (im) => {
  let storeState = null;
  let storeObj = null;
  const states = new Set();
  const seen = new Set();
  const tryStore = (cand) => {
    if (!cand || typeof cand !== 'object') return;
    for (const s of [cand.store, cand]) {
      if (!s || seen.has(s)) continue;
      seen.add(s);
      for (const st of [safeCall(s, 'getState'), s.state]) {
        if (!isStoreStateLike(st) || states.has(st)) continue;
        states.add(st);
        if (!storeState || (!storeState.activeConversationId && st.activeConversationId)) {
          storeState = st;
          storeObj = s;
        }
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
      }
    }
    if (im.plugin) {
      const list =
        collectValues(im.plugin._plugins || im.plugin.plugins || im.plugin.map || im.plugin) || [];
      for (const p of list.slice(0, 16)) {
        tryStore(p);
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

  return { storeState, storeObj, states };
};

const scanProfileContainer = (container, map, depth = 0, seen = new Set(), selfUidHint = '') => {
  if (!container || typeof container !== 'object' || depth > 3 || seen.has(container)) return;
  seen.add(container);
  const hintForKey = (k) => {
    const s = String(k || '').trim();
    if (/^\d{6,24}$/.test(s)) return s;
    if (s.includes(':')) return core.extractPeerUidFromConvId(s, selfUidHint || lastSelfUid) || '';
    return s;
  };
  if (container instanceof Map || typeof container.entries === 'function') {
    try {
      let n = 0;
      for (const [k, v] of container.entries()) {
        if (n++ > 400) break;
        if (v && typeof v === 'object') {
          recordProfile(map, hintForKey(k), v);
          if (
            depth < 2 &&
            (v instanceof Map || Array.isArray(v) || /^\d{6,24}$/.test(String(k || '')))
          ) {
            scanProfileContainer(v, map, depth + 1, seen, selfUidHint);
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
        /^\d{6,24}$/.test(k) ||
        v instanceof Map)
    ) {
      scanProfileContainer(v, map, depth + 1, seen, selfUidHint);
    }
  }
};

const isProfileDictLike = (val) => {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  if (val instanceof Map && val.size > 0) {
    let checked = 0;
    for (const [k, v] of val.entries()) {
      if (checked++ >= 4) break;
      if (/^\d{6,24}$/.test(String(k || '')) && v && typeof v === 'object') return true;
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
    if (/^\d{6,24}$/.test(k)) uidKeys += 1;
    if (entry.nickname || entry.nickName || entry.uniqueId || entry.unique_id) return true;
  }
  return uidKeys >= 1;
};

const scanFiberProfiles = (im, selfUid = '') => {
  const now = Date.now();
  if (now - lastFiberProfileScanAt < 3000) return cachedFiberProfiles;
  lastFiberProfileScanAt = now;
  const found = new Map();
  const probes = [
    deepAll(
      '[data-e2e="dm-new-conversation-list"], [class*="SessionList" i], [class*="ConversationList" i]',
    )[0],
    deepAll(
      '[data-e2e="chat-list-item"], [data-e2e="dm-new-conversation-item"], [class*="SessionItem" i], [class*="ConversationItem" i]',
    )[0],
    deepAll('[class*="DivChatMain" i], [class*="DivChatBox" i], [class*="IMProvider" i]')[0],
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
          scanProfileContainer(val, found, 0, new Set(), selfUid);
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
        scanProfileContainer(val, found, 0, new Set(), selfUid);
      }
    }
  };

  if (im) {
    for (const target of [im, im.__internal_ctx]) {
      if (!target || typeof target.resolve !== 'function') continue;
      for (const name of [
        'userManager',
        'profileManager',
        'contactManager',
        'userStore',
        'userProxy',
      ]) {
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
    deepAll(
      '[data-e2e="dm-new-conversation-list"], [class*="SessionList" i], [class*="ConversationList" i]',
    )[0],
    deepAll('[class*="DivChatMain" i], [class*="DivChatBox" i], [class*="IMProvider" i]')[0],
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
    if (bfsCount >= 1500) break;
    for (const entry of getFiberEntries(rootEl)) {
      if (entry.kind !== 'fiber' || !entry.val) continue;
      const queue = [entry.val];
      while (queue.length && bfsCount < 1500) {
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

const extractUserLookup = (im, states, imConvs = [], selfUid = '') => {
  const map = new Map(knownProfiles);
  for (const storeState of states) {
    for (const key of Object.keys(storeState).slice(0, 48)) {
      const val = storeState[key];
      if (!val || typeof val !== 'object') continue;
      if (
        /(?:user|profile|member|contact|account|peer|participant|author|info|cache|entities|byId|byUid)/i.test(
          key,
        ) ||
        isProfileDictLike(val)
      ) {
        scanProfileContainer(val, map, 0, new Set(), selfUid);
      }
    }
  }
  for (const item of Array.isArray(imConvs) ? imConvs : []) {
    const conv = item?.instance || item;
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
  for (const [uid, obj] of scanFiberProfiles(im, selfUid).entries()) {
    recordProfile(map, uid, obj);
  }
  return map;
};

const readSelfUid = (im, storeState) => {
  const uid =
    im?.ctx?.option?.userId ||
    im?.__internal_ctx?.option?.userId ||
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
    const m = txt.match(/"uid":"(\d+)"/);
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
    if (/^\d+:\d+:\d+:\d+$/.test(k)) keyHintConvId = core.preferFullId(keyHintConvId, k);
    else if (!keyHintPeerUid && /^\d{6,24}$/.test(k)) keyHintPeerUid = k;
  };
  const tryHarvest = (root) => {
    if (!root || typeof root !== 'object') return;
    for (const k of [
      'user',
      'profile',
      'peer',
      'targetUser',
      'participant',
      'toUser',
      'otherUser',
      'userInfo',
    ]) {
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
      conversationId: core.preferFullId(
        fiberConv.conversationId ||
          fiberConv.conversation_id ||
          fiberConv.convId ||
          fiberConv.conv_id,
        keyHintConvId,
      ),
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
      if (!el || el.closest('[class*="octo-"]') || el.closest('[role="menu"], [role="dialog"]')) {
        return false;
      }
      const sideNav = el.closest('[class*="DivSideNavContainer"]');
      if (
        sideNav &&
        !sideNav.matches(
          '[data-octo-md3-chat-layout], [class*="ChatSideNavContainer" i], [class*="InboxSideNavContainer" i], [class*="MessageSideNavContainer" i], [class*="IMSideNavContainer" i]',
        ) &&
        !sideNav.querySelector(
          '[data-e2e="chat-list-item"], [data-e2e="dm-new-conversation-list"], [data-e2e="dm-new-conversation-item"], [class*="ConversationList" i], [class*="SessionList" i], [class*="ChatList" i], [class*="InboxList" i]',
        )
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

  for (const stale of deepAll('[data-octo-bridge-idx]', document, true)) {
    try {
      delete stale.dataset.octoBridgeIdx;
    } catch {}
  }

  const out = [];
  for (let idx = 0; idx < Math.min(nodes.length, 150); idx += 1) {
    const el = nodes[idx];
    el.dataset.octoBridgeIdx = String(idx);

    const fiberConv = resolveRowFiberInfo(el, userLookup);

    const looksLikeTimeLabel = (s) => {
      const t = String(s || '').trim();
      if (!t || t.length > 24) return false;
      return /^(?:\d{1,2}:\d{2}(?:\s*[AP]M)?|\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?|\d+\s*(?:с|м|мин|ч|д|нед|s|m|min|h|d|w)|вчера|сегодня|yesterday|today|今日|昨日|오늘|어제|пн|вт|ср|чт|пт|сб|вс|mon|tue|wed|thu|fri|sat|sun)$/i.test(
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
        (n) => (!snippetEl || !n.contains(snippetEl)) && (!timeEl || !n.contains(timeEl)),
      ) || el.querySelector('strong, h3, h4');

    const badgeEl = el.querySelector(
      '[data-e2e*="unread" i], [class*="Unread" i], [class*="Badge" i]:not(.octo-streak-badge):not(.octo-badge):not([data-octo-badge])',
    );
    const imgEl = el.querySelector('[class*="Avatar" i] img, img');
    let bgUrl = '';
    if (!imgEl) {
      const avNode = el.querySelector('[class*="Avatar" i]') || el;
      const bgRaw =
        avNode?.style?.backgroundImage || (avNode ? getComputedStyle(avNode).backgroundImage : '');
      const bgMatch = /url\(["']?([^"')]+)["']?\)/i.exec(bgRaw || '');
      if (bgMatch) bgUrl = bgMatch[1];
    }
    const profileLink = el.querySelector('a[href*="/@"]');
    const hrefHandleMatch = profileLink
      ? /\/@([A-Za-z0-9._-]{2,64})/.exec(profileLink.getAttribute('href') || '')
      : null;
    const domHandleEl = el.querySelector(
      '[data-e2e*="uniqueid" i], [class*="UniqueId" i], [class*="Handle" i]',
    );
    const domHandle =
      (hrefHandleMatch && hrefHandleMatch[1]) ||
      cleanDomText(domHandleEl).replace(/^@+/, '').trim().slice(0, 80) ||
      '';

    const rawLines = cleanDomText(el)
      .split('\n')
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
    const srcsetFirst = String(imgEl?.getAttribute('srcset') || '')
      .split(',')[0]
      .trim()
      .split(/\s+/)[0];
    const avatarUrl =
      imgEl?.currentSrc ||
      imgEl?.getAttribute('src') ||
      imgEl?.getAttribute('data-src') ||
      srcsetFirst ||
      bgUrl ||
      '';
    const ariaSelected = el.getAttribute('aria-selected') === 'true';
    const cls = String(el.className || '');
    const isActive =
      ariaSelected ||
      /(?:active|selected|current)/i.test(cls) ||
      Boolean(el.querySelector('[aria-selected="true"]'));

    const base = fiberConv ? core.normalizeConversation(fiberConv, selfUid, userLookup) : null;
    const validAvatar = core.isValidUrl(avatarUrl) ? avatarUrl : base?.avatarUrl || '';
    const resolvedConvId = base?.id || el.getAttribute('data-conversation-id') || '';
    const resolvedPeerUid = base?.peerUid || el.getAttribute('data-peer-uid') || '';
    const resolvedHandle = base?.handle || domHandle || '';
    if (
      resolvedPeerUid &&
      (isUsefulProfileName(title, resolvedPeerUid) || validAvatar || resolvedHandle)
    ) {
      recordProfile(userLookup, resolvedPeerUid, {
        uid: resolvedPeerUid,
        nickname: isUsefulProfileName(title, resolvedPeerUid) ? title : '',
        uniqueId: resolvedHandle,
        avatarThumb: validAvatar,
      });
    }
    if (
      resolvedConvId &&
      (isUsefulProfileName(title, resolvedPeerUid) || validAvatar || resolvedHandle)
    ) {
      const prevConv = knownConvProfiles.get(resolvedConvId) || {};
      knownConvProfiles.set(resolvedConvId, {
        title: isUsefulProfileName(title, resolvedPeerUid) ? title : prevConv.title || '',
        handle: resolvedHandle || prevConv.handle || '',
        avatarUrl: validAvatar || prevConv.avatarUrl || '',
      });
    }

    const domObj = core.normalizeConversation(
      {
        id: resolvedConvId,
        conversationId: core.preferFullId(
          base?.conversationId,
          el.getAttribute('data-conversation-id'),
        ),
        peerUid: resolvedPeerUid,
        title: isUsefulProfileName(title, resolvedPeerUid) ? title : base?.title || title || '',
        handle: resolvedHandle,
        avatarUrl: validAvatar,
        lastText: lastText || base?.lastText || '',
        lastTime: base?.lastTime || 0,
        timeLabel: timeLabel || base?.timeLabel || '',
        unreadCount: Math.max(unreadCount, base?.unreadCount || 0),
        isActive: isActive || Boolean(base?.isActive),
        isPinned: Boolean(base?.isPinned),
        isMuted: Boolean(base?.isMuted),
        isGroup: Boolean(
          base?.isGroup || el.dataset.isGroup === 'true' || el.dataset.conversationType === '2',
        ),
        domIndex: idx,
      },
      selfUid,
      userLookup,
    );
    if (domObj) out.push(domObj);
  }
  return out;
};
