const nestedConversation = (o) =>
  o.conversation || o.conv || o.session || o.chat || o.activeConversation || o.currentConversation;

const resolveItemIdentity = (el) => {
  const convAttr = el.getAttribute('data-conversation-id') || '';
  const peerAttr = el.getAttribute('data-peer-uid') || '';
  const fromRow = (cid, uid, group) => {
    const conversationId = convAttr || String(cid || '');
    const key = state.aliases.get(conversationId) || conversationId;
    return {
      conversationId,
      peerUid: peerAttr || String(uid || ''),
      isGroup: Boolean(
        group ||
        state.groupIds.has(key) ||
        el.dataset.isGroup === 'true' ||
        el.dataset.conversationType === '2',
      ),
    };
  };
  if (convAttr && (conversationMapKey(convAttr) || state.aliases.has(convAttr))) return fromRow();

  const checkObj = (o) => {
    if (!o || typeof o !== 'object') return null;
    const nested = nestedConversation(o);
    const conv = nested || o;
    const raw = conv.instance || conv;
    const cid = conversationHint(
      o,
      conversationHint(
        nested,
        (nested && (raw.id || nested.id)) ||
          raw.conversationShortId ||
          raw.conversation_short_id ||
          conversationMapKey(raw.id),
      ),
    );
    if (convAttr && cid && convAttr !== cid) return null;
    const uid =
      raw.peerUid ||
      conv.peerUid ||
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
    if (peerAttr && uid && peerAttr !== String(uid)) return null;
    if (cid || uid) {
      return fromRow(cid, uid, isGroupConversation(conv) || isGroupConversation(raw));
    }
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
  return fromRow();
};

const lookupStreak = ({ conversationId, peerUid, isGroup }, peerCounts) => {
  const alias = state.aliases.get(conversationId);
  if (alias === null) return null;
  conversationId = alias || conversationId;
  if (conversationId && state.streaks.has(`conv:${conversationId}`)) {
    return state.streaks.get(`conv:${conversationId}`);
  }
  const uid = codec.extractPeerUid(conversationId, readSelfUid()) || peerUid;
  if (isGroup || !uid || peerCounts.get(uid) > 1) return null;
  let found = null;
  for (const rec of state.streaks.values()) {
    if (state.groupIds.has(rec.conversationId)) continue;
    if ((rec.peerUid || codec.extractPeerUid(rec.conversationId, readSelfUid())) !== uid) {
      continue;
    }
    if (found || (conversationMapKey(conversationId) && conversationMapKey(rec.conversationId))) {
      return null;
    }
    found = rec;
  }
  return found;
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
  if (!status.active && !status.restorable) {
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
    existing.classList.contains('octo-streak-badge--risk') === Boolean(status.atRisk) &&
    existing.classList.contains('octo-streak-badge--restorable') === status.restorable
  ) {
    return true;
  }

  const badge = existing || document.createElement('span');
  badge.className = 'octo-streak-badge';
  if (status.atRisk) badge.classList.add('octo-streak-badge--risk');
  if (status.restorable) badge.classList.add('octo-streak-badge--restorable');
  badge.dataset.counter = cntStr;
  badge.setAttribute('data-octo-streak', '1');
  badge.setAttribute('data-level', lvlStr);
  let title = formatDays(status.counter);
  if (status.restorable) title = state.labels.restorable.replace('{0}', cntStr);
  else if (status.atRisk && state.labels.atRiskHint) title += ` · ${state.labels.atRiskHint}`;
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
    (isRichConversationLike(o) || codec.hasStreakFields(o) || (o.ext && typeof o.ext === 'object')),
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

// Заголовок переиспользуется при переключении диалогов, даже с одинаковыми именами.
// Берём только его собственные данные и props компонентов с явной привязкой к чату.
const inspectHeader = (header, selfUid, forDiag) => {
  const target =
    header.querySelector(
      '[data-e2e="dm-new-chat-nickname"], [data-e2e="chat-nickname"], [class*="Nickname" i], [class*="Name" i], [class*="Title" i]',
    ) || header;
  const id = resolveItemIdentity(header);
  const inspect = (props, local) => {
    if (!props || typeof props !== 'object') return null;
    const conv = nestedConversation(props);
    const cid = conversationHint(props, conversationHint(conv, conv?.instance?.id || conv?.id));
    if (!cid && !local) return null;
    if (
      cid &&
      id.conversationId &&
      cid !== id.conversationId &&
      Boolean(conversationMapKey(cid)) === Boolean(conversationMapKey(id.conversationId))
    ) {
      return null;
    }
    const hint = conversationHint({ conversationId: cid }, id.conversationId);
    if (!hint) return null;
    if (conversationMapKey(hint) || !id.conversationId) id.conversationId = hint;
    for (const obj of [props, conv]) {
      if (!obj || !(isRichOrStreakConvLike(obj.instance || obj) || obj.plugin)) continue;
      const rec = inspectConversationObj(obj, selfUid, 'header-fiber', forDiag, hint);
      if (rec && rec.conversationId === hint) return rec;
    }
    return null;
  };
  for (const node of new Set([header, target])) {
    for (const entry of getFiberEntries(node)) {
      if (entry.kind === 'props') {
        const rec = inspect(entry.val, true);
        if (rec) return { target, id, rec };
      } else {
        let fiber = entry.val;
        for (let i = 0; fiber && i < 10; i += 1, fiber = fiber.return) {
          const rec = inspect(fiber.memoizedProps, i === 0);
          if (rec) return { target, id, rec };
        }
      }
    }
  }
  return { target, id, rec: null };
};

const isNonChatSideNav = (el) => {
  const sideNav = el.closest('[class*="DivSideNavContainer"]');
  if (!sideNav) return false;
  if (
    sideNav.matches(
      '[data-octo-md3-chat-layout], [class*="ChatSideNavContainer" i], [class*="InboxSideNavContainer" i], [class*="MessageSideNavContainer" i], [class*="IMSideNavContainer" i]',
    )
  ) {
    return false;
  }
  return !sideNav.querySelector(
    '[data-e2e="chat-list-item"], [data-e2e="dm-new-conversation-list"], [data-e2e="dm-new-conversation-item"], [class*="ConversationList" i], [class*="SessionList" i], [class*="ChatList" i], [class*="InboxList" i]',
  );
};

const renderStreakBadges = (forDiag = false) => {
  let matchedCount = 0;
  const seenRows = new Set();
  const rowSelector = [
    '[data-e2e="dm-new-conversation-item"]',
    '[data-e2e="chat-list-item"]',
    '[class*="DivItemWrapper" i]',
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
    (row) => !row.closest('[role="menu"], [role="dialog"]') && !isNonChatSideNav(row),
  );

  const selfUid = readSelfUid();
  const rowBatch = [];
  const header = deepAll(
    '[data-e2e="dm-new-conversation-header"], [data-e2e="chat-room-header"], [class*="ChatHeader" i], [class*="ConversationHeader" i], [class*="ThreadHeader" i], [class*="MessageHeader" i]',
  )[0];
  const thread = header && inspectHeader(header, selfUid, forDiag);
  if (thread?.rec && ingestRecord(thread.rec, false)) rowBatch.push(thread.rec);
  const pendingRows = [];
  const peerCounts = new Map();
  const processRow = (row) => {
    if (seenRows.has(row)) return;
    seenRows.add(row);
    // Виртуализированный список переиспользует узел даже при том же имени.
    const id = resolveItemIdentity(row);
    const attrId = state.aliases.get(id.conversationId) || id.conversationId;
    const identity = `${attrId}|${id.peerUid}|${id.isGroup}`;
    if (forDiag || state.scannedRowFibers.get(row) !== identity) {
      state.scannedRowFibers.set(row, identity);
      const rowConv = extractRowConversationObj(row);
      if (rowConv) {
        const rec = inspectConversationObj(rowConv, selfUid, 'row-fiber', forDiag, attrId);
        if (
          rec &&
          (!conversationMapKey(attrId) || rec.conversationId === attrId) &&
          ingestRecord(rec, false)
        ) {
          rowBatch.push(rec);
        }
      }
    }
    const target =
      row.querySelector(
        '[data-e2e="dm-new-conversation-nickname"], [data-e2e="chat-nickname"], [class*="Nickname" i], [class*="Name" i], [class*="Title" i]',
      ) || row;
    const uid = codec.extractPeerUid(attrId, selfUid) || id.peerUid;
    if (uid && !id.isGroup) peerCounts.set(uid, (peerCounts.get(uid) || 0) + 1);
    pendingRows.push({ target, id });
  };

  for (const row of rows) processRow(row);

  // Структурный фоллбэк нужен только если ни один селектор строк не сработал.
  if (rows.length === 0 && matchedCount === 0 && state.streaks.size > 0) {
    const paneLimitX = Math.max(460, window.innerWidth * 0.55);
    const candidates = deepAll('div, li, a').filter((el) => {
      if (seenRows.has(el) || !isVisible(el)) return false;
      if (el.closest('[role="menu"], [role="dialog"], header') || isNonChatSideNav(el)) {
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

  for (const { target, id } of pendingRows) {
    if (applyStreakBadge(target, lookupStreak(id, peerCounts))) matchedCount += 1;
  }
  if (rowBatch.length) emitStreaks(rowBatch);
  state.diag.header = {
    found: Boolean(thread),
    identified: Boolean(thread?.id.conversationId || thread?.id.peerUid),
    hasRecord: Boolean(thread?.rec),
    badge: Boolean(thread && applyStreakBadge(thread.target, lookupStreak(thread.id, peerCounts))),
  };
  state.diag.matchedRows = matchedCount;
  emitScanDiagSummary();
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
  scanIndexedDbStreaks(false).catch(() => {});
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
  if (state.messageScan || state.historyScans.size) {
    const scans = Promise.all([
      state.messageScan,
      ...Array.from(state.historyScans.values(), (t) => t.done),
    ]);
    let timer;
    try {
      await Promise.race([
        scans,
        new Promise((resolve) => {
          timer = setTimeout(resolve, 1000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  scanLocalStorageStreaks(readSelfUid());
  renderStreakBadges(true);
  // Возвращаем готовый снимок, пока IndexedDB обновляется в фоне.
  scanIndexedDbStreaks(false).catch(recordError);
  const idbCount = state.diag.idbCount;

  const samples = [];
  const records = uniqueStreaks();
  for (const rec of records) {
    if (samples.length >= 10) break;
    samples.push({
      counter: rec.counter,
      level: rec.level,
      active: codec.computeStreakStatus(rec, readSelfUid()).active,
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
    header: state.diag.header,
    lastError: state.diag.lastError,
    imKeys: Array.from(state.diag.imKeys),
    convKeys: Array.from(state.diag.convKeys),
    convExtKeys: Array.from(state.diag.convExtKeys),
    reactConvExtKeys: Array.from(state.diag.reactConvExtKeys),
    statusSubTypes: Array.from(state.diag.statusSubTypes),
    streakExtKeys: Array.from(state.diag.streakExtKeys),
    streakTipCount: state.diag.streakTipCount,
    streakTipChats: state.diag.streakTipChats.size,
    ...state.diag.live,
    extractedCount: records.size,
    freshExtractedCount: freshCount(records),
    staleRejected: state.diag.staleRejected,
    mmPending: Boolean(state.messageScan || state.historyScans.size),
    idbPending: state.idbScanning,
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
