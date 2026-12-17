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
      : collectValues(im.plugin._plugins || im.plugin.plugins || im.plugin.map || im.plugin) || [];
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

// Контекст активного диалога для main-протокола отправки картинок
// (private_image): conversationId + short_id + тип. Значения нужны только
// main-процессу; в логи не печатаются.
const activeConversationContext = () => {
  try {
    refreshShadowHosts(true);
    findAndHookBytedIM(false, true);
    const im = state.foundIm;
    const info = discoverStoreAndActiveChat(im);
    const inst = info.activeConvInstance || info.convEntry?.instance || null;
    const core = inst?.coreInfo || inst?.core_info || {};
    const pick = (...vals) => {
      for (const v of vals) {
        if (v !== undefined && v !== null && v !== '') return v;
      }
      return null;
    };
    const conversationId = String(
      pick(
        inst?.conversationId,
        inst?.conversation_id,
        inst?.convId,
        inst?.conv_id,
        core.conversationId,
        core.conversation_id,
        core.convId,
        core.conv_id,
        inst?.id,
        info.activeConvId,
      ) || '',
    ).trim();
    const shortRaw = pick(
      inst?.conversationShortId,
      inst?.conversation_short_id,
      inst?.conversationShortID,
      inst?.shortId,
      inst?.short_id,
      core.conversationShortId,
      core.conversation_short_id,
      core.conversationShortID,
      core.shortId,
      core.short_id,
    );
    const shortId = /^\d{1,20}$/.test(String(shortRaw ?? '')) ? String(shortRaw) : '';
    const typeRaw = pick(
      inst?.conversationType,
      inst?.conversation_type,
      inst?.chatType,
      core.conversationType,
      core.conversation_type,
      core.chatType,
      core.type,
      inst?.type,
    );
    return {
      ok: Boolean(conversationId),
      conversationId,
      shortId,
      chatType: typeRaw,
      isGroup: Number(typeRaw) === 2 || /group/i.test(String(typeRaw || '')),
    };
  } catch {
    return { ok: false, conversationId: '', shortId: '', chatType: null, isGroup: false };
  }
};

// Контекст произвольного диалога по conversationId (для отправки из Octo-чата,
// когда движок активен на другом диалоге): запись ищем в conversationMap стора.
const conversationContextById = (targetId) => {
  try {
    const want = String(targetId || '').trim();
    if (!want) {
      return { ok: false, conversationId: '', shortId: '', chatType: null, isGroup: false };
    }
    refreshShadowHosts(true);
    findAndHookBytedIM(false, true);
    const im = state.foundIm;
    const info = discoverStoreAndActiveChat(im);
    const convMap = info.storeState?.conversationMap;
    let entry = null;
    try {
      entry = convMap?.get ? convMap.get(want) : null;
    } catch {}
    const inst = entry?.instance || entry || null;
    const fromCm = info.cm
      ? safeSyncRawCall(info.cm, 'getRaw', want) || safeSyncRawCall(info.cm, 'get', want)
      : null;
    const obj =
      inst && typeof inst === 'object' && Object.keys(inst).length
        ? inst
        : fromCm && typeof fromCm === 'object'
          ? fromCm
          : inst;
    const core = obj?.coreInfo || obj?.core_info || {};
    const pick = (...vals) => {
      for (const v of vals) {
        if (v !== undefined && v !== null && v !== '') return v;
      }
      return null;
    };
    const shortRaw = pick(
      obj?.conversationShortId,
      obj?.conversation_short_id,
      obj?.conversationShortID,
      obj?.shortId,
      obj?.short_id,
      entry?.conversationShortId,
      entry?.shortId,
      core.conversationShortId,
      core.conversation_short_id,
      core.conversationShortID,
      core.shortId,
      core.short_id,
    );
    const shortId = /^\d{1,20}$/.test(String(shortRaw ?? '')) ? String(shortRaw) : '';
    const typeRaw = pick(
      obj?.conversationType,
      obj?.conversation_type,
      obj?.chatType,
      obj?.type,
      core.conversationType,
      core.conversation_type,
      core.chatType,
      core.type,
    );
    return {
      ok: Boolean(want && shortId),
      conversationId: want,
      shortId,
      chatType: typeRaw ?? null,
      isGroup: Number(typeRaw) === 2 || /group/i.test(String(typeRaw || '')),
    };
  } catch {
    return {
      ok: false,
      conversationId: String(targetId || ''),
      shortId: '',
      chatType: null,
      isGroup: false,
    };
  }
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
    let inspected = 0;
    for (const m of walkMessages(container, new WeakSet())) {
      if (!m || typeof m !== 'object') continue;
      if (++inspected > 1500) break;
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

/**
 * Отправка официального стикера произвольным payload (не форвард готового
 * сообщения): строит type 1805 contentPb.sticker_card (или legacy type 5)
 * и шлёт через conversation-API движка. preview=true — только сборка,
 * без реальной отправки.
 */
const sendNativeStickerByCard = async (payload) => {
  const p = payload && typeof payload === 'object' ? payload : {};
  const url = typeof p.src === 'string' ? p.src : '';
  if (!url.startsWith('https://')) return { ok: false, reason: 'bad-url' };
  refreshShadowHosts(true);
  findAndHookBytedIM(false, true);
  const im = state.foundIm;
  const storeInfo = discoverStoreAndActiveChat(im);
  const uri = typeof p.uri === 'string' ? p.uri : '';
  const width = Number.isFinite(Number(p.width)) ? Number(p.width) : 0;
  const height = Number.isFinite(Number(p.height)) ? Number(p.height) : 0;
  const stickerType =
    Number.isFinite(Number(p.stickerType)) && Number(p.stickerType) > 0 ? Number(p.stickerType) : 1;
  const stickerId = p.stickerId != null ? String(p.stickerId) : '';

  // Форма карточки — в точности как мобильное приложение (StickerTemplate
  // path A): разреженные карточки сервер/мобильный клиент помечают
  // unsupported. Поля: sticker{image_id=uri приложения, url_list, resolution
  // всегда, fallback_icon_type:0}, preview_hint с пустыми текстами, fallback,
  // sticker_creator_user_info{-1}, полный req_base.extra. tenor_info клиент
  // никогда не ставит — не добавляем.
  const setId = p.setId != null && String(p.setId) !== '' ? String(p.setId) : '0';
  const creatorUid =
    p.creatorUid != null && String(p.creatorUid) !== '' ? String(p.creatorUid) : '0';
  const extra = {
    'a:sticker_set_id': setId,
    'a:sticker_creator_user_id': creatorUid,
    'a:sticker_type': String(stickerType),
    sender_preview: 'avatars_in_dm_notif_sender_side',
    receiver_preview: 'avatars_in_dm_notif_recipient_side',
    quote_preview: 'im_big_emoji_msg_hint',
  };
  if (stickerId) extra['a:sticker_id'] = stickerId;
  const scene =
    stickerType === 5
      ? 'avatar_sticker'
      : stickerType === 3 || stickerType === 4
        ? 'video_sticker'
        : 'sticker';
  const input = {
    type: 1805,
    content: '',
    contentPb: {
      sticker_card: {
        sticker: {
          image_id: uri,
          url_list: [url],
          resolution: {
            width: width > 0 ? width : 1,
            height: height > 0 ? height : 1,
          },
          fallback_icon_type: 0,
        },
        preview_hint: {
          sender_preview_text: { text: '' },
          receiver_preview_text: { text: '' },
          quote_preview_text: { text: '' },
        },
        fallback: { placeholder: { fallback_icon_type: 0 } },
        sticker_creator_user_info: {
          user_id: -1,
          nick_name: '',
          avatar_thumb: { fallback_icon_type: 0 },
        },
        req_base: { query_data: { resource_id: '', extra } },
      },
    },
    scene,
    ext: {},
    mentionedUsers: [],
  };
  let via = 'card-1805';

  if (p.preview === true) {
    return { ok: true, preview: true, via, type: input.type, scene: input.scene || '' };
  }

  const convApi = storeInfo.activeConvApi;
  const canConv =
    typeof convApi?.createMessage === 'function' && typeof convApi?.sendMessage === 'function';
  const canIm =
    Boolean(storeInfo.activeConvInstance) &&
    typeof im?.createMessage === 'function' &&
    typeof im?.sendMessage === 'function';
  if (!canConv && !canIm) return { ok: false, reason: 'no-send-api', via };

  try {
    let rawRes = null;
    if (canConv) {
      const msgObj = await convApi.createMessage(input);
      rawRes = await convApi.sendMessage(msgObj);
      via = `${via}/conv`;
    } else {
      const msgObj = await im.createMessage({
        conversation: storeInfo.activeConvInstance,
        ...input,
      });
      rawRes = await im.sendMessage({ message: msgObj });
      via = `${via}/im`;
    }
    const details =
      (rawRes?.value && typeof rawRes.value === 'object' ? rawRes.value : null) ||
      (rawRes?.details && typeof rawRes.details === 'object' ? rawRes.details : null) ||
      rawRes;
    const payloadRes =
      details?.payload && typeof details.payload === 'object' ? details.payload : null;
    const ext = payloadRes?.ext && typeof payloadRes.ext === 'object' ? payloadRes.ext : null;
    const ok = Boolean(
      rawRes?.success !== false &&
      details?.success !== false &&
      !rawRes?.error &&
      rawRes?.ok !== false,
    );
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
      ok: ok && checkCode !== 1,
      via,
      statusCode,
      checkCode,
      hasServerId: Boolean(payloadRes?.serverId),
      errorName: sanitizeKey(rawRes?.error?.name || details?.innerError?.name || ''),
    };
  } catch (err) {
    return {
      ok: false,
      reason: 'send-error',
      via,
      errorName: sanitizeKey(err?.name || 'Error'),
      errorMessage: sanitizeShortStatus(String(err?.message || err || '').slice(0, 160)),
    };
  }
};

/**
 * Отправка картинки как стикера (1805), а не picture_card: сервер отклоняет
 * веб-picture_card (check_code 2) при успешной загрузке, а sticker_card тот же
 * сервер принимает. Шаги: staging файла в движок (encrypt=false) ->
 * sendFileMessage() только ради загрузки в TOS (picture-карточка сервером
 * отклоняется и собеседнику невидима) -> fetchable URL через
 * uploadInfo.remoteURL или im.getImageResizeUrls -> sticker_card через
 * conversation-API. preview=true — только проверка доступности, без отправки.
 */
const sendNativeFileByApi = async (payload) => {
  const p = payload && typeof payload === 'object' ? payload : {};
  const mime = typeof p.mime === 'string' ? p.mime : '';
  const rawName = typeof p.name === 'string' ? p.name : 'image.png';
  const name = rawName.split(/[\\/]/).pop().slice(0, 120) || 'image.png';
  if (!/^image\//i.test(mime) && !/\.(png|jpe?g|webp|gif)$/i.test(name)) {
    return { ok: false, reason: 'bad-file', via: 'sticker-fallback' };
  }
  refreshShadowHosts(true);
  findAndHookBytedIM(false, true);
  const im = state.foundIm;
  const storeInfo = discoverStoreAndActiveChat(im);
  const candidates = [storeInfo.activeConvApi, storeInfo.convEntry?.api].filter(
    (o) => o && typeof o === 'object',
  );
  const withAdd = candidates.find((o) => typeof o.addFilesFromList === 'function') || null;
  const withSend = candidates.find((o) => typeof o.sendFileMessage === 'function') || null;
  const convApi = storeInfo.activeConvApi;
  const canConv =
    typeof convApi?.createMessage === 'function' && typeof convApi?.sendMessage === 'function';
  // getImageResizeUrls бандл вешает на плагинный инстанс, не на foundIm:
  // пробуем сам im, im.instance, активный инстанс и resolve('multimediaPlugin').
  const resizeOwner = (() => {
    const srcs = [im, im?.instance, storeInfo.activeConvInstance];
    try {
      srcs.push(im?.resolve?.('multimediaPlugin'));
    } catch {}
    try {
      srcs.push(im?.plugin?.multimediaPlugin);
    } catch {}
    return srcs.find((o) => typeof o?.getImageResizeUrls === 'function') || null;
  })();

  if (p.preview === true) {
    return {
      ok: true,
      preview: true,
      via: 'sticker-fallback',
      hasAddFiles: Boolean(withAdd),
      hasSendFileMessage: Boolean(withSend),
      hasGetResize: Boolean(resizeOwner),
      canConv,
      hasActive: Boolean(storeInfo.activeConvId),
    };
  }
  if (!withAdd || !withSend || !canConv) {
    return {
      ok: false,
      reason: 'no-file-api',
      via: 'sticker-fallback',
      hasAddFiles: Boolean(withAdd),
      hasSendFileMessage: Boolean(withSend),
      canConv,
    };
  }

  const httpsOf = (v) => (typeof v === 'string' && /^https:\/\//i.test(v) ? v : null);
  const extractHttps = (o, depth) => {
    if (!o || depth > 5) return null;
    const direct = httpsOf(o);
    if (direct) return direct;
    if (Array.isArray(o)) {
      for (const it of o) {
        const got = extractHttps(it, depth + 1);
        if (got) return got;
      }
      return null;
    }
    if (typeof o === 'object') {
      for (const k of ['url_list', 'urlList', 'urls', 'url', 'Url', 'remoteURL']) {
        const got = extractHttps(o[k], depth + 1);
        if (got) return got;
      }
      for (const v of Object.values(o)) {
        const got = extractHttps(v, depth + 1);
        if (got) return got;
      }
    }
    return null;
  };
  const uriOfInstance = (o) => {
    if (!o || typeof o !== 'object') return '';
    const lists = [o.mediaInfoList, o.media_info_list];
    for (const l of lists) {
      if (Array.isArray(l) && l[0]) {
        if (typeof l[0].uri === 'string' && l[0].uri) return l[0].uri;
        if (typeof l[0].id === 'string' && l[0].id) return l[0].id;
      }
    }
    const up = o.uploadInfo && typeof o.uploadInfo === 'object' ? o.uploadInfo : null;
    const inner = up?.uploadInfo && typeof up.uploadInfo === 'object' ? up.uploadInfo : null;
    const bup =
      o.baseUploadInfo?.uploadInfo && typeof o.baseUploadInfo.uploadInfo === 'object'
        ? o.baseUploadInfo.uploadInfo
        : null;
    return (
      (typeof inner?.uri === 'string' && inner.uri) ||
      (typeof up?.uri === 'string' && up.uri) ||
      (typeof bup?.uri === 'string' && bup.uri) ||
      ''
    );
  };
  const huntInstance = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 5) return null;
    if (uriOfInstance(o)) return o;
    if (Array.isArray(o)) {
      for (const it of o) {
        const got = huntInstance(it, depth + 1);
        if (got) return got;
      }
      return null;
    }
    for (const k of ['value', 'details', 'payload', 'data', 'message', 'instance']) {
      const got = huntInstance(o[k], depth + 1);
      if (got) return got;
    }
    return null;
  };

  let attempted = false;
  try {
    const bin = atob(String(p.base64 || ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], name, { type: mime });
    await withAdd.addFilesFromList([file]);
    attempted = true;
    const stagedOwner =
      [withAdd, withSend].find((o) => Array.isArray(o?.fileInfos) && o.fileInfos.length) || withAdd;
    const staged = Array.isArray(stagedOwner?.fileInfos) ? stagedOwner.fileInfos : [];
    const entry = staged[staged.length - 1] || null;
    const stagedW = Number(entry?.imagePreviewWidth) || 0;
    const stagedH = Number(entry?.imagePreviewHeight) || 0;
    if (entry) {
      try {
        entry.encrypt = true;
      } catch {}
    }
    const rawPic = await withSend.sendFileMessage();
    const picDetails =
      (rawPic?.value && typeof rawPic.value === 'object' ? rawPic.value : null) ||
      (rawPic?.details && typeof rawPic.details === 'object' ? rawPic.details : null) ||
      rawPic;
    const picStatusCode =
      picDetails?.statusCode != null && Number.isFinite(Number(picDetails.statusCode))
        ? Number(picDetails.statusCode)
        : null;

    let inst = huntInstance(rawPic, 0);
    if (!inst) {
      const mm = storeInfo?.storeState?.messageMap;
      if (mm) {
        let lastHit = null;
        for (const m of walkMessages(mm, new WeakSet())) {
          const raw = m?.instance && typeof m.instance === 'object' ? m.instance : m;
          if (raw && (raw.type === 1802 || raw.msgType === 1802) && uriOfInstance(raw)) {
            lastHit = raw;
          }
        }
        inst = lastHit;
      }
    }
    const uri = uriOfInstance(inst);
    const uriCands = [];
    const pushCand = (label, v) => {
      if (
        typeof v === 'string' &&
        v.length >= 20 &&
        v.length <= 200 &&
        !v.includes(' ') &&
        !uriCands.some((c) => c.val === v)
      ) {
        uriCands.push({ label, val: v });
      }
    };
    const scanObj = (o, prefix, depth, seen) => {
      if (!o || typeof o !== 'object' || depth > 4) return;
      if (!seen) seen = new WeakSet();
      if (seen.has(o)) return;
      seen.add(o);
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === 'string') pushCand(prefix + k, v);
        else if (v && typeof v === 'object' && !Array.isArray(v)) {
          scanObj(v, `${prefix}${k}.`, depth + 1, seen);
        }
      }
    };
    scanObj(inst?.uploadInfo, 'ui.', 0);
    scanObj(inst?.baseUploadInfo, 'bui.', 0);
    scanObj(entry, 'entry.', 0);
    if (uri) pushCand('uri', uri);
    uriCands.sort((a, b) => {
      const score = (c) => (/uri|encrypt|url|tos/i.test(c.label) ? 0 : 1);
      return score(a) - score(b);
    });
    const mi0 = Array.isArray(inst?.mediaInfoList) ? inst.mediaInfoList[0] : null;
    const ui0 = Array.isArray(mi0?.urlInfoList) ? mi0.urlInfoList[0] : null;
    const width = Number(ui0?.width) || stagedW || 240;
    const height = Number(ui0?.height) || stagedH || 240;
    const decryptKey = typeof mi0?.decryptKey === 'string' ? mi0.decryptKey : '';

    let url =
      httpsOf(inst?.baseUploadInfo?.uploadInfo?.remoteURL) ||
      httpsOf(inst?.baseUploadInfo?.remoteURL) ||
      httpsOf(inst?.baseUploadInfo?.uploadInfo?.extra?.remoteURL) ||
      httpsOf(inst?.uploadInfo?.remoteURL) ||
      httpsOf(inst?.uploadInfo?.uploadInfo?.extra?.remoteURL) ||
      httpsOf(inst?.uploadInfo?.uploadInfo?.remoteURL) ||
      null;
    let resizeErr = '';
    const withTimeout = (p, ms) =>
      Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
    if (!url && uri) {
      const cleanUri = uri.replace(/^https?:\/\//, '').replace(/^\//, '');
      const cdnHosts = [
        'p16-tiktok-dm-sticker-sign-sg.ibyteimg.com',
        'p19-tiktok-dm-sticker-sign-sg.ibyteimg.com',
      ];
      const cdnCands = [];
      if (uri.startsWith('https://')) cdnCands.push(uri);
      for (const h of cdnHosts) cdnCands.push(`https://${h}/${cleanUri}`);
      for (const cand of cdnCands) {
        try {
          const ctl = new AbortController();
          const cdnTimer = setTimeout(() => ctl.abort(), 4000);
          let resp;
          try {
            resp = await fetch(cand, { method: 'GET', credentials: 'omit', signal: ctl.signal });
          } finally {
            clearTimeout(cdnTimer);
          }
          const ctype = resp.headers.get('content-type') || '';
          try {
            resp.body?.cancel?.();
          } catch {}
          resizeErr += `;cdn:${resp.status}:${ctype.startsWith('image') ? 'img' : 'other'}`;
          if (resp.status === 200 && ctype.startsWith('image')) {
            url = cand;
            break;
          }
        } catch (e) {
          resizeErr += `;cdn-err:${e?.name || 'fetch'}`;
        }
      }
    }
    const fmtRaw = (name.split('.').pop() || 'png').toLowerCase();
    const fmt = fmtRaw === 'jpg' ? 'jpeg' : fmtRaw;
    if (!url && uriCands.length) {
      let svc2 = null;
      try {
        svc2 = im?.resolve?.('multimediaApi') || null;
      } catch {}
      if (svc2 && typeof svc2.GetMediaUrls === 'function') {
        const appId2 = svc2.ctx?.option?.appId ?? im?.ctx?.option?.appId ?? 0;
        for (const cand of uriCands.slice(0, 8)) {
          if (url) break;
          for (const enc of [false, true]) {
            if (url) break;
            try {
              const r = await withTimeout(
                svc2.GetMediaUrls({
                  sourceAppId: appId2,
                  mediaType: 1,
                  uri: cand.val,
                  encrypted: enc,
                  encryptedUri: enc ? cand.val : undefined,
                  imgOptions: [
                    { tplv: 'obj', format: fmt },
                    { tplv: 'resize', format: fmt, params: [String(width), String(height)] },
                  ],
                  videoOptions: [],
                  audioOptions: [],
                  fileOptions: [],
                }),
                8000,
              );
              url = extractHttps(r, 0);
              if (!url) resizeErr += `;gm[${cand.label}/${enc}]:empty`;
            } catch (e) {
              resizeErr += `;gm[${cand.label}/${enc}]:${sanitizeShortStatus(String(e?.message || e || '').slice(0, 60))}`;
            }
          }
        }
      }
    }
    if (!url && uri && resizeOwner) {
      try {
        let r;
        try {
          r = await withTimeout(
            resizeOwner.getImageResizeUrls({ uri, width, height, format: fmt }),
            8000,
          );
        } finally {
          // таймаут только защищает общий бюджет вызова
        }
        url = extractHttps(r, 0);
        if (!url) resizeErr = 'empty-result';
      } catch (err) {
        resizeErr +=
          ';wrap:' + sanitizeShortStatus(String(err?.message || err || '').slice(0, 120));
      }
    }
    if (!url && uri) {
      let svc = null;
      try {
        svc = im?.resolve?.('multimediaApi') || null;
      } catch {}
      if (svc && typeof svc.GetMediaUrls === 'function') {
        try {
          const appId = svc.ctx?.option?.appId ?? im?.ctx?.option?.appId ?? 0;
          const r = await withTimeout(
            svc.GetMediaUrls({
              sourceAppId: appId || 1988,
              mediaType: 1,
              uri,
              encrypted: false,
              imgOptions: [
                { tplv: 'obj', format: fmt },
                { tplv: 'resize', format: fmt, params: [String(width), String(height)] },
              ],
              videoOptions: [],
              audioOptions: [],
              fileOptions: [],
            }),
            8000,
          );
          url = extractHttps(r, 0);
          if (!url) resizeErr += ';raw-empty';
        } catch (err) {
          resizeErr +=
            ';raw:' + sanitizeShortStatus(String(err?.message || err || '').slice(0, 100));
        }
      }
    }
    if (!url || !uri) {
      return {
        ok: false,
        attempted,
        reason: 'no-media-url',
        via: 'sticker-fallback',
        pictureStatusCode: picStatusCode,
        hasUri: Boolean(uri),
        hasGetResize: Boolean(resizeOwner),
        resizeErr,
        size: bytes.length,
      };
    }

    const extra = {
      'a:sticker_set_id': '0',
      'a:sticker_creator_user_id': '0',
      'a:sticker_type': '1',
      sender_preview: 'avatars_in_dm_notif_sender_side',
      receiver_preview: 'avatars_in_dm_notif_recipient_side',
      quote_preview: 'im_big_emoji_msg_hint',
    };
    const input = {
      type: 1805,
      content: '',
      contentPb: {
        sticker_card: {
          sticker: {
            image_id: uri,
            url_list: [url],
            resolution: {
              width: width > 0 ? width : 1,
              height: height > 0 ? height : 1,
            },
            fallback_icon_type: 0,
            ...(decryptKey ? { decrypt_key: decryptKey } : {}),
          },
          preview_hint: {
            sender_preview_text: { text: '' },
            receiver_preview_text: { text: '' },
            quote_preview_text: { text: '' },
          },
          fallback: { placeholder: { fallback_icon_type: 0 } },
          sticker_creator_user_info: {
            user_id: -1,
            nick_name: '',
            avatar_thumb: { fallback_icon_type: 0 },
          },
          req_base: { query_data: { resource_id: '', extra } },
        },
      },
      scene: 'sticker',
      ext: {},
      mentionedUsers: [],
    };
    const msgObj = await convApi.createMessage(input);
    const rawRes = await convApi.sendMessage(msgObj);
    const details =
      (rawRes?.value && typeof rawRes.value === 'object' ? rawRes.value : null) ||
      (rawRes?.details && typeof rawRes.details === 'object' ? rawRes.details : null) ||
      rawRes;
    const payloadRes =
      details?.payload && typeof details.payload === 'object' ? details.payload : null;
    const ext = payloadRes?.ext && typeof payloadRes.ext === 'object' ? payloadRes.ext : null;
    const ok = Boolean(
      rawRes?.success !== false &&
      details?.success !== false &&
      !rawRes?.error &&
      rawRes?.ok !== false,
    );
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
      ok: ok && checkCode !== 1,
      attempted,
      via: 'sticker-fallback',
      statusCode,
      checkCode,
      hasServerId: Boolean(payloadRes?.serverId),
      pictureStatusCode: picStatusCode,
      size: bytes.length,
      errorName: sanitizeKey(rawRes?.error?.name || details?.innerError?.name || ''),
    };
  } catch (err) {
    return {
      ok: false,
      attempted,
      reason: 'send-error',
      via: 'sticker-fallback',
      errorName: sanitizeKey(err?.name || 'Error'),
      errorMessage: sanitizeShortStatus(String(err?.message || err || '').slice(0, 160)),
    };
  }
};

seedInitialStreaks(config?.initialStreaks);
seedInitialPets(config?.initialPets);

const SELF_MUTATION_GUARD =
  '[data-octo-streak], .octo-dm-sticker-fallback, #octo-chat-enhance-css, input, textarea, [contenteditable="true"], [role="textbox"], video, [class*="SeekBar" i], [class*="ProgressBar" i]';

const observer = new MutationObserver((mutations) => {
  let relevant = false;
  for (let i = 0; i < mutations.length; i += 1) {
    const m = mutations[i];
    const t = m.target;
    if (t && t.nodeType === 1 && t.closest?.(SELF_MUTATION_GUARD)) continue;
    if (m.type === 'attributes') {
      scheduleBadgeRender();
      continue;
    }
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
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributeFilter: [
      'data-conversation-id',
      'data-peer-uid',
      'data-conversation-type',
      'data-is-group',
    ],
  });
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

// Материал ticket-guard из IndexedDB secure-store страницы движка
// (порт tca-js READ_TICKET_GUARD_JS): ключи EC + расшифрованный ticket.
// Возвращаемые секреты вызывающий код в логи не пишет.
const readTicketGuardMaterial = async () => {
  try {
    const db = await new Promise((ok, ko) => {
      const r = indexedDB.open('secure-store');
      r.onsuccess = () => ok(r.result);
      r.onerror = ko;
    });
    if (!db.objectStoreNames.contains('cryptvalues')) return null;
    const get = (k) =>
      new Promise((resolve) => {
        const q = db.transaction('cryptvalues').objectStore('cryptvalues').get(k);
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => resolve(null);
      });
    const keysRaw = await get('security-sdk/s_sdk_crypt_sdk');
    const signRaw = await get('security-sdk/s_sdk_sign_data_key/tt_fetch');
    if (!keysRaw || !signRaw) return null;
    const keys = JSON.parse(JSON.parse(keysRaw).data);
    const signData = JSON.parse(JSON.parse(signRaw).data);
    if (
      !keys.ec_privateKey ||
      !keys.ec_publicKey ||
      !signData.ts_sign ||
      !signData.encrypt_ticket
    ) {
      return null;
    }
    const te = new TextEncoder();
    const base = await crypto.subtle.importKey(
      'raw',
      te.encode('tt-ticket-guard-iv'),
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    const aes = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: te.encode('secure-salt'), iterations: 1000, hash: 'SHA-256' },
      base,
      { name: 'AES-GCM', length: 128 },
      false,
      ['decrypt'],
    );
    const enc = Uint8Array.from(atob(signData.encrypt_ticket), (c) => c.charCodeAt(0));
    const ticket = new TextDecoder().decode(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: enc.slice(0, 12) }, aes, enc.slice(12)),
    );
    return {
      privateKey: keys.ec_privateKey,
      publicKey: keys.ec_publicKey,
      tsSign: signData.ts_sign,
      ticket,
    };
  } catch {
    return null;
  }
};

window.__octoChatEnhance = {
  observeHistory(id, sources, ids) {
    if (!id || !sources.length) return;
    // Новая страница может появиться, пока предыдущий обход уступил поток UI.
    const pending = state.historyScans.get(id);
    if (pending) {
      for (const source of sources) pending.sources.add(source);
      pending.ids = ids;
      return;
    }
    const thread = { id, ids, sources: new Set(sources) };
    state.historyScans.set(id, thread);
    thread.done = (async () => {
      try {
        while (thread.sources.size) {
          const batch = Array.from(thread.sources);
          thread.sources.clear();
          const scan = scanMessageManager(null, null, readSelfUid(), false, batch, {
            id,
            ids: thread.ids,
          });
          await runMessageScan(scan);
        }
      } finally {
        state.historyScans.delete(id);
        emitScanDiagSummary();
      }
    })().catch(recordError);
  },
  observeChat(im, mm) {
    if (state.foundIm === im && (!mm?.injectProcessor || state.processors.has(mm))) return;
    if (!im || isTelemetryObj(im) || (!mm && !getEventBus(im))) return;
    inspectBytedIM(im, 'chat-bridge', false, true);
    scheduleBadgeRender();
  },
  update(next, force = true) {
    if (next?.token) state.token = next.token;
    if (next?.css) state.css = next.css;
    if (next?.styleId) state.styleId = next.styleId;
    if (next?.signalPrefix) state.signalPrefix = next.signalPrefix;
    if (next?.labels) state.labels = next.labels;
    seedInitialStreaks(next?.initialStreaks);
    seedInitialPets(next?.initialPets);
    refresh(force !== false);
  },
  refresh: () => refresh(true),
  diagnoseStreaks,
  diagnosePets: () => ({ ...state.diag.pets, records: state.pets.size }),
  diagnoseStickers,
  previewNativeStickerTest,
  testSendNativeSticker,
  sendNativeStickerByCard,
  sendNativeFileByApi,
  readTicketGuardMaterial,
  activeConversationContext,
  conversationContextById,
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
