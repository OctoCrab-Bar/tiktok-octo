const isConvLike = (obj) => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const raw = obj.instance && typeof obj.instance === 'object' ? obj.instance : obj;
  return Boolean(
    raw.coreInfo ||
    raw.settingInfo ||
    [obj, raw].some(
      (c) =>
        c.conversationId ||
        c.conversation_id ||
        c.convId ||
        c.conv_id ||
        c.conversationShortId ||
        c.conversation_short_id ||
        (c.id &&
          (c.title ||
            c.lastMessage ||
            c.lastMsg ||
            c.lastShowMessage ||
            c.unreadCount !== undefined)),
    ),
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
    const arr = collectConversations(val);
    if (Array.isArray(arr) && arr.length && arr.some(isConvLike)) {
      for (const item of arr) {
        if (item && typeof item === 'object') out.push(item);
      }
      return;
    }
    if (!Array.isArray(val) && !(val instanceof Map) && depth < 1) {
      scanConvContainers(val, out, depth + 1, seen);
      if (out.length) return;
    }
  }
};

const readImConversations = (im, states) => {
  const out = [];
  const seen = new Set();
  const collect = (source) => {
    if (!source || seen.has(source)) return;
    seen.add(source);
    const arr = collectConversations(source);
    if (!Array.isArray(arr)) return;
    for (const item of arr) if (isConvLike(item) || item?.id || item?.instance?.id) out.push(item);
  };

  for (const st of states) {
    collect(st.conversationMap);
    collect(st.conversations);
    collect(st.conversationList);
  }
  if (im) {
    collect(im.conversationMap);
    for (const m of ['getConversationList', 'getAllConversations', 'getConversations']) {
      collect(safeCall(im, m));
    }
    const cm =
      safeCall(im, 'resolve', 'conversationManager') ||
      safeCall(im.__internal_ctx, 'resolve', 'conversationManager') ||
      im.__internal_ctx?.conversationManager;
    if (cm) {
      for (const m of [
        'getAll',
        'getConversationList',
        'getConversations',
        'getSortedConversationList',
        'getList',
      ]) {
        collect(safeCall(cm, m));
      }
      collect(cm.conversations);
      collect(safeCall(cm.conversations, 'getAll'));
      if (!out.length) scanConvContainers(cm.conversations, out);
      if (!out.length) scanConvContainers(cm, out);
    }
  }
  return indexChatModels(out);
};

const readActiveHeader = () => {
  const header = deepAll(
    '[data-e2e="dm-new-conversation-header"], [class*="ChatHeader" i], [class*="ConversationHeader" i], [class*="ThreadHeader" i], [class*="MessageHeader" i]',
  )[0];
  if (!header) return null;
  const nick = header.querySelector(
    '[data-e2e="chat-nickname"], [data-e2e="dm-new-chat-nickname"], [class*="Nickname" i], h2, h3, strong',
  );
  const handleEl = header.querySelector(
    '[data-e2e="chat-uniqueid"], [data-e2e="dm-new-chat-uniqueid"], [class*="UniqueId" i], [class*="Handle" i]',
  );
  const profileLink = header.querySelector('a[href*="/@"]');
  const hrefHandleMatch = profileLink
    ? /\/@([A-Za-z0-9._-]{2,64})/.exec(profileLink.getAttribute('href') || '')
    : null;
  const img = header.querySelector('img');
  const title = cleanDomText(nick).slice(0, 120);
  const handle =
    cleanDomText(handleEl).replace(/^@+/, '').trim().slice(0, 80) ||
    (hrefHandleMatch ? hrefHandleMatch[1] : '');
  const rawSrc = img?.currentSrc || img?.getAttribute('src') || img?.getAttribute('data-src') || '';
  const avatarUrl = core.isValidUrl(rawSrc) ? rawSrc : '';
  if (!title && !handle && !avatarUrl) return null;
  const hdrPeer = handle
    ? Array.from(knownProfiles.values()).find(
        (p) => p && String(p.uniqueId || '').toLowerCase() === handle.toLowerCase(),
      )?.uid || ''
    : '';
  return { peerUid: hdrPeer, title, handle, avatarUrl };
};

const isMessageLike = (obj) => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const raw = obj.instance && typeof obj.instance === 'object' ? obj.instance : obj;
  return Boolean(
    raw.serverId != null ||
    raw.clientId != null ||
    raw.messageId != null ||
    raw.statusContentPb ||
    raw.status_content_pb ||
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

const readImMessages = (im, states, activeConvId, selected, aliases) => {
  if (!activeConvId) return [];
  const rawList = [];
  const seenContainers = new Set();
  const scoped = new Set();
  const fullId = core.preferFullId(activeConvId, selected?.conversationId);
  const ids = new Set(
    [activeConvId, fullId, selected?.id].filter((id) => id && aliases.get(id) !== null),
  );
  const addScoped = (source) => {
    if (!source || typeof source !== 'object' || scoped.has(source)) return;
    scoped.add(source);
    unpackMessages(source, rawList, 0, seenContainers);
  };

  for (const storeState of states) {
    // В TikTok storeProxy messageMap бывает как Map<convId, {list}>, так и плоским Map<msgId, {instance}>.
    const map = storeState.messageMap;
    if (!map) continue;
    let linked = false;
    for (const key of ids) {
      const direct = typeof map.get === 'function' ? safeCall(map, 'get', key) : map[key];
      if (direct) linked = true;
      addScoped(direct);
    }
    if (!linked) unpackMessages(map, rawList, 0, seenContainers);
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
      for (const key of ids) addScoped(safeCall(mm, 'getList', key));
      // В getList могут оставаться только обычные сообщения. Проверяем историю
      // открытой переписки и по второму ключу, если первая обёртка пустая.
      for (const key of ids) {
        const before = rawList.length;
        addScoped(safeCall(mm, 'getMessages', key));
        if (rawList.length > before) break;
      }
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

  // ID можно наследовать только из коллекции конкретной переписки, до normalizeMessage.
  safeCall(window.__octoChatEnhance, 'observeHistory', fullId, [...scoped], ids);
  return rawList.filter((item) => {
    const raw = item?.instance && typeof item.instance === 'object' ? item.instance : item;
    const cid = String(
      core.preferFullId(
        raw?.conversationId || raw?.conversation_id || raw?.convId || raw?.conv_id,
        item?.conversationId || item?.conversation_id || item?.convId || item?.conv_id,
      ),
    ).trim();
    return !cid || ids.has(cid);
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
    if (link && /\/video\/\d+/i.test(link.href || '')) {
      kind = 'video';
      const m = (link.href || '').match(/\/video\/(\d+)/);
      video = {
        awemeId: m ? m[1] : '',
        url: link.href,
        coverUrl: core.isValidUrl(imgSrc) ? imgSrc : '',
        author: '',
        handle: '',
        desc: text,
      };
    } else if (core.isValidUrl(imgSrc) && !el.querySelector('[class*="Avatar" i] img')) {
      kind = img?.closest('.octo-dm-sticker-fallback, [class*="Sticker" i]') ? 'sticker' : 'image';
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
  if (/^\/(?:login|signup|passport|auth)/i.test(path)) return 'login';
  if (!convs.length) {
    const loginBtn = deepAll('[data-e2e="top-login-button"], [data-e2e="login-button"]')[0];
    if (loginBtn) return 'login';
    const hasRoot = Boolean(
      hasBytedIM ||
      deepAll(
        '[data-e2e="dm-new-conversation-list"], [class*="ConversationList" i], [class*="DivChatMain" i], [data-e2e="dm-new-message-list"], [data-e2e="dm-new-chat-bottom"], [data-e2e="message-input-area"]',
      )[0],
    );
    return hasRoot ? 'ready' : 'loading';
  }
  return 'ready';
};

const refreshProcessor = {
  process(e) {
    pingDirty(90);
    return Promise.resolve(e);
  },
};

const observeRefresh = (im) => {
  const mm =
    safeCall(im, 'resolve', 'messageManager') ||
    safeCall(im.__internal_ctx, 'resolve', 'messageManager') ||
    im.__internal_ctx?.messageManager;
  // Статус может прийти до первой строки в DOM и не попасть в историю.
  safeCall(window.__octoChatEnhance, 'observeChat', im, mm);
  if (typeof mm?.injectProcessor !== 'function') return;
  const previous = processorAttempts.get(mm);
  if (previous && (previous.attached || previous.count >= 3 || previous.retryAt > Date.now())) {
    return;
  }
  const count = (previous?.count || 0) + 1;
  const attempt = { count, retryAt: Date.now() + (count === 1 ? 500 : 3000), attached: false };
  processorAttempts.set(mm, attempt);
  try {
    attempt.attached = mm.injectProcessor(refreshProcessor) !== false;
  } catch {
    // Повторим при следующем снимке, когда SDK будет готов.
  }
};

const readSnapshot = () => {
  try {
    const im = findBytedIM();
    if (im) observeRefresh(im);

    const { storeState, states } = readStoreInfo(im);
    const selfUid = readSelfUid(
      im,
      [...states].find((st) => st.userId || st.selfUid),
    );
    if (selfUid) lastSelfUid = selfUid;
    const { list: imConvs, models, aliases } = readImConversations(im, states);
    const userLookup = extractUserLookup(im, states, models, selfUid);
    const domConvs = readDomConversations(selfUid, userLookup);
    cachedImConfirmed = Boolean(im && (imConvs.length > 0 || storeState));
    const merged = core.mergeConversations(imConvs, domConvs, [], selfUid, userLookup);
    const conversations = merged.map((c) => {
      const convCache = knownConvProfiles.get(c.id);
      const peerCache = c.peerUid
        ? userLookup.get(c.peerUid) || knownProfiles.get(c.peerUid)
        : null;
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
      const nextHandle = c.handle || convCache?.handle || peerCache?.uniqueId || '';
      if (c.id && (isUsefulProfileName(nextTitle, c.peerUid) || nextAvatar || nextHandle)) {
        const prev = knownConvProfiles.get(c.id) || {};
        knownConvProfiles.set(c.id, {
          title: isUsefulProfileName(nextTitle, c.peerUid) ? nextTitle : prev.title || '',
          handle: nextHandle || prev.handle || '',
          avatarUrl: nextAvatar || prev.avatarUrl || '',
        });
      }
      if (nextTitle !== c.title || nextAvatar !== c.avatarUrl || nextHandle !== c.handle) {
        return { ...c, title: nextTitle, avatarUrl: nextAvatar, handle: nextHandle };
      }
      return c;
    });

    const activeHeader = readActiveHeader();
    let activeConvId =
      (typeof storeState?.activeConversationId === 'string' && storeState.activeConversationId) ||
      '';
    if (!activeConvId) {
      const activeDom = conversations.find((c) => c.isActive);
      if (activeDom) activeConvId = activeDom.id;
    }
    if (!activeConvId && activeHeader) {
      const hdrHandle = String(activeHeader.handle || '').toLowerCase();
      const hdrTitle = String(activeHeader.title || '').toLowerCase();
      const byHeader = conversations.filter((c) =>
        hdrHandle
          ? String(c.handle || '').toLowerCase() === hdrHandle
          : hdrTitle && String(c.title || '').toLowerCase() === hdrTitle,
      );
      if (byHeader.length === 1) activeConvId = byHeader[0].id;
    }
    if (!activeConvId) {
      try {
        const params = new URLSearchParams(location.search || '');
        const qPeer = params.get('u') || params.get('uid') || params.get('conversationId') || '';
        if (qPeer) {
          const byUrl = conversations.find(
            (c) =>
              c.id === qPeer ||
              c.conversationId === qPeer ||
              c.peerUid === qPeer ||
              (c.handle && c.handle === qPeer),
          );
          if (byUrl) activeConvId = byUrl.id;
        }
      } catch {}
    }
    if (
      !activeConvId &&
      lastSelectedConvId &&
      Date.now() - lastSelectedAt < 15000 &&
      conversations.some((c) => c.id === lastSelectedConvId)
    ) {
      activeConvId = lastSelectedConvId;
    }

    if (aliases.get(activeConvId) === null) activeConvId = '';
    const selected = conversations.find(
      (c) => c.id === activeConvId || c.conversationId === activeConvId,
    );
    const imMsgs = readImMessages(im, states, activeConvId, selected, aliases)
      .map((m) => core.normalizeMessage(m, selfUid))
      .filter(Boolean);
    const domMsgs = readDomMessages(selfUid, activeConvId);

    const messages = core.sortMessagesChronologically(
      imMsgs.length && domMsgs.length ? [...imMsgs, ...domMsgs] : imMsgs.length ? imMsgs : domMsgs,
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
