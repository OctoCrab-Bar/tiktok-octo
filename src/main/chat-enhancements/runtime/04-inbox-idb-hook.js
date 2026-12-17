const currentInbox = (sync) =>
  state.inboxSync === sync &&
  readSelfUid() === sync.selfUid &&
  (imUserId(state.foundIm) || sync.selfUid) === sync.selfUid;

const rememberInboxPet = (msg) => {
  if (!petCodec || !msg || typeof msg !== 'object') return;
  let pet = petCodec.extractFromObject(msg, '', 'inbox');
  if (!pet && typeof petCodec.extractFromSceneMessage === 'function') {
    pet = petCodec.extractFromSceneMessage(msg, '', 'inbox');
  }
  if (!pet || !pet.conversationId) return;
  const id = state.aliases.get(pet.conversationId) || pet.conversationId;
  if (!conversationMapKey(id)) return;
  state.diag.pets.inboxEvents += 1;
  const normalized = { ...pet, conversationId: id };
  const merged = petCodec.mergePetRecord(state.petPending.get(id), normalized);
  if (merged) state.petPending.set(id, merged);
};

const readInboxRange = async (sync, from, until = 0) => {
  const { selfUid, api, inboxType, Long } = sync;
  let cursor = Long.fromValue(`${from}000`);
  const pending = new Map();
  const live = state.diag.live;
  while (sync.pagesLeft > 0) {
    sync.pagesLeft -= 1;
    let timer;
    let response;
    try {
      response = await Promise.race([
        api.GetMessagesByUser({ cursor, limit: 50, inboxType }),
        new Promise((resolve) => {
          timer = setTimeout(resolve, 10000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (!currentInbox(sync)) return;
    const body = response?.body?.messages_per_user_body;
    if (Number(response?.status_code) !== 0 || !Array.isArray(body?.messages)) {
      throw Error('InboxUnavailable');
    }
    live.inboxPages += 1;
    for (const msg of body.messages) {
      if (!msg) continue;
      rememberInboxPet(msg, selfUid);
      const type = messageType(msg);
      if (type !== 100001 && type !== 50000) continue;
      const status = type === 50000 ? readStatus(msg) : undefined;
      if (status && status.subType !== 2000) continue;
      const rec = codec.extractStreakFromObject(msg, '', selfUid, 'inbox', status);
      if (!rec || (!rec.eventAt && !rec.statusVersion)) continue;
      const id = state.aliases.get(rec.conversationId) || rec.conversationId;
      if (
        !conversationMapKey(id) ||
        (!codec.extractPeerUid(id, selfUid) && !state.groupIds.has(id))
      ) {
        continue;
      }
      live.inboxCommands += 1;
      rec.conversationId = id;
      const merged = codec.mergeStreakRecord(pending.get(id), rec);
      if (merged) pending.set(id, merged);
    }
    // Веб-SDK оставляет messages_pb в бинарном виде, когда не может
    // разобрать содержимое. Читаем только служебные поля питомца.
    const pbList = body.messages_pb || body.messagesPb;
    if (petCodec && Array.isArray(pbList)) {
      for (const raw of pbList) {
        const decoded = petCodec.decodeInboxMessage(raw);
        if (!decoded) continue;
        rememberInboxPet(
          {
            type: decoded.message_type,
            contentPb: decoded.content_pb,
            conversationId: decoded.conversation_id,
            createTime: decoded.create_time,
          },
          selfUid,
        );
      }
    }
    if (!body.has_more) return pending;
    const next = body.next_cursor;
    if (!/^\d{1,19}$/.test(String(next)) || BigInt(String(next)) <= BigInt(String(cursor))) {
      throw Error('InboxCursor');
    }
    if (until && BigInt(String(next)) >= BigInt(until) * 1000n) return pending;
    cursor = next;
  }
  throw Error('InboxPageLimit');
};

const publishInbox = (pending, completedAt = 0) => {
  const batch = [];
  for (const [id, rec] of pending) {
    // Живой статус без сопоставимой версии или времени важнее истории.
    const prev = state.streaks.get(`conv:${id}`);
    if (
      prev?.source?.startsWith('live-') &&
      state.freshStreaks.has(prev) &&
      !(prev.statusVersion && rec.statusVersion) &&
      !(prev.eventAt && rec.eventAt)
    ) {
      continue;
    }
    if (ingestRecord(rec, false)) batch.push(rec);
  }
  if (completedAt) state.diag.live.inboxComplete = 1;
  emitStreaks(batch, null, completedAt);
  if (batch.length) scheduleBadgeRender();
};

// Веб-история не содержит команд питомца, но в свежих сообщениях чата лежат
// уведомления со scene. Для диалогов с огоньком без записи питомца смотрим
// первые страницы истории и берём имя/статус из таких уведомлений.
const skimPetScenes = async (sync) => {
  if (!petCodec || typeof petCodec.extractFromSceneMessage !== 'function') return;
  if (!sync?.api || typeof sync.api.GetMessagesByConversation !== 'function') return;
  if (typeof sync.Long?.fromString !== 'function') return;
  const im = state.foundIm;
  if (!im) return;
  let models = [];
  try {
    models = readConversationList(im, false, getMessageManager(im)).models || [];
  } catch {
    return;
  }
  const targets = [];
  for (const m of models) {
    const raw = m?.instance && typeof m.instance === 'object' ? m.instance : m;
    const id =
      conversationHint(m, raw?.id || m?.id || raw?.conversationId || m?.conversationId) || '';
    const canon = state.aliases.get(id) || id;
    if (!conversationMapKey(canon)) continue;
    if (!state.streaks.has(`conv:${canon}`)) continue;
    if (state.pets.has(canon)) continue;
    const shortId =
      raw?.shortId ??
      raw?.conversationShortId ??
      raw?.conversation_short_id ??
      m?.shortId ??
      m?.conversationShortId;
    if (shortId == null || String(shortId) === '') continue;
    const convType =
      Number(
        raw?.type ??
          raw?.conversationType ??
          m?.type ??
          (conversationMapKey(canon) ? canon.split(':')[1] : 1),
      ) || 1;
    targets.push({ fullId: canon, shortId: String(shortId), convType });
  }
  const items = [];
  for (const t of targets.slice(0, 24)) {
    if (!currentInbox(sync)) break;
    let anchor = '0';
    let done = false;
    for (let page = 0; page < 10 && !done; page += 1) {
      let resp;
      let timer;
      try {
        resp = await Promise.race([
          sync.api.GetMessagesByConversation({
            conversationId: t.fullId,
            conversationShortId: sync.Long.fromString(t.shortId),
            conversationType: t.convType,
            anchorIndex: sync.Long.fromString(anchor),
            direction: 1,
            limit: 50,
            inboxType: sync.inboxType,
          }),
          new Promise((resolve) => {
            timer = setTimeout(() => resolve(null), 8000);
          }),
        ]);
      } catch {
        break;
      } finally {
        clearTimeout(timer);
      }
      if (!resp || !currentInbox(sync)) break;
      const body = resp?.body?.messages_in_conversation_body || resp?.body || {};
      const list = Array.isArray(body.messages) ? body.messages : [];
      for (const msg of list) {
        const pet =
          petCodec.extractFromSceneMessage(msg, t.fullId, 'skim') ||
          petCodec.extractFromObject(msg, t.fullId, 'skim');
        if (!pet || !pet.conversationId) continue;
        state.diag.pets.eventsSeen += 1;
        state.diag.pets.sceneEvents += 1;
        const merged = ingestPet({ ...pet, conversationId: t.fullId }, 'skim');
        if (merged) {
          items.push(merged);
          if (merged.name) done = true;
        }
      }
      if (done) break;
      if (!body.has_more || body.next_cursor == null || String(body.next_cursor) === anchor) {
        break;
      }
      anchor = String(body.next_cursor);
    }
  }
  if (items.length && currentInbox(sync)) emitPets(items, { ...state.diag.pets });
};

const readInboxStreaks = async (sync) => {
  const startedAt = Date.now();
  const saved = config?.inboxSync;
  // Два суточных окна покрывают ACTIVE и SECONDARY_ACTIVE. При повторном
  // запуске оставляем небольшой нахлёст на задержку доставки команд.
  const last = saved?.selfUid === sync.selfUid && saved.at <= startedAt ? saved.at : 0;
  const from = Math.max(startedAt - 48 * 3600000, last - 5 * 60000);
  // Веб-клиент получает максимум 50 сообщений на страницу. Отделяем
  // последние часы, чтобы их показ не зависел от длинной истории за двое суток.
  const starts = [4, 12, 30].map((hours) => startedAt - hours * 3600000).filter((at) => at > from);
  starts.push(from);
  const ranges = [];
  const seen = new Set();
  let ready = 0;
  const reads = starts.map(async (start, index) => {
    const pending = await readInboxRange(sync, start, starts[index - 1]);
    if (!pending || !currentInbox(sync)) return;
    ranges[index] = pending;
    // Ответы приходят в любом порядке. Публикуем от новых к старым, чтобы
    // не показать уже завершённую серию, пока загружается её End.
    while (ranges[ready]) {
      const batch = ranges[ready++];
      for (const id of batch.keys()) {
        if (seen.has(id)) batch.delete(id);
        else seen.add(id);
      }
      publishInbox(batch, ready === starts.length ? startedAt : 0);
    }
  });
  const failure = (await Promise.allSettled(reads)).find((result) => result.status === 'rejected');
  if (state.petPending.size) {
    const items = [];
    for (const rec of state.petPending.values()) {
      const merged = ingestPet(rec, 'inbox');
      if (merged) items.push(merged);
    }
    state.petPending.clear();
    if (items.length) emitPets(items, { ...state.diag.pets });
  }
  if (!state.petSkimDone) {
    state.petSkimDone = true;
    await skimPetScenes(sync).catch(() => {});
  }
  if (failure) throw failure.reason;
};

const startInboxSync = (im, selfUid) => {
  if (!selfUid || !state.token || isHiddenUtilityFrame()) return;
  let sync = state.inboxSync;
  if (!sync || sync.selfUid !== selfUid) {
    clearTimeout(sync?.timer);
    sync = { selfUid, started: false, attempts: 0, timer: null, pagesLeft: 40 };
    state.inboxSync = sync;
    state.diag.live.inboxComplete = 0;
  }
  if (sync.started) return;
  const resolve = (key) =>
    safeSyncRawCall(im, 'resolve', key) || safeSyncRawCall(im.__internal_ctx, 'resolve', key);
  const api = resolve('coreApi') || im.api;
  const inboxType = safeSyncRawCall(resolve('inboxType') || im.inboxType, 'getDefaultInbox');
  const core = resolve('coreInstance') || im;
  const Long = inboxType != null && safeSyncRawCall(core, 'getUserCursor', inboxType)?.constructor;
  const retry = () => {
    if (sync.timer !== null || sync.attempts >= 3 || !sync.pagesLeft) return;
    sync.timer = setTimeout(() => {
      sync.timer = null;
      if (!currentInbox(sync)) return;
      sync.started = false;
      startInboxSync(state.foundIm, selfUid);
    }, [500, 1500, 4000][sync.attempts++]);
  };
  if (typeof api?.GetMessagesByUser !== 'function' || typeof Long?.fromValue !== 'function') {
    retry();
    return;
  }
  clearTimeout(sync.timer);
  sync.timer = null;
  Object.assign(sync, { started: true, api, inboxType, Long });
  readInboxStreaks(sync)
    .catch(() => {
      if (!currentInbox(sync)) return;
      state.diag.live.inboxErrors += 1;
      retry();
    })
    .finally(emitScanDiagSummary);
};

const streakProcessor = {
  process(e) {
    state.diag.live.liveProcessorCalls += 1;
    try {
      const conv = e?.conv;
      const cid = conversationHint(conv, conv?.instance?.id || conv?.id);
      if (
        e?.data &&
        !codec.isFakeStreak(e) &&
        inspectMessageObj(e.data, cid, readSelfUid(), 'live')
      ) {
        scheduleBadgeRender();
      }
      emitScanDiagSummary();
    } catch (err) {
      recordError(err);
    }
    return Promise.resolve(e);
  },
};

const observeMessages = (mm) => {
  const live = state.diag.live;
  let entry = state.processors.get(mm);
  live.liveProcessors = entry?.attached ? 1 : 0;
  if (typeof mm?.injectProcessor !== 'function') return;
  if (!entry) {
    entry = { attached: false, attempts: 0, timer: null };
    state.processors.set(mm, entry);
  }
  if (entry.attached || entry.timer !== null || entry.attempts >= 3) return;
  entry.attempts += 1;
  try {
    // Веб-SDK синхронно добавляет обработчик и возвращает undefined.
    entry.attached = mm.injectProcessor(streakProcessor) !== false;
  } catch {
    // Менеджер может появиться до готовности его обработчиков.
  }
  if (entry.attached) {
    live.liveProcessors = 1;
    const count = safeSyncRawCall(mm, 'getAllMessageCount');
    live.liveBufferMeasured = Number(Number.isSafeInteger(count) && count >= 0);
    live.liveBufferedAtAttach = live.liveBufferMeasured ? count : 0;
    return;
  }
  live.liveProcessorFailures += 1;
  if (entry.attempts < 3) {
    entry.timer = setTimeout(
      () => {
        entry.timer = null;
        if (getMessageManager(state.foundIm) !== mm) return;
        observeMessages(mm);
        emitScanDiagSummary();
      },
      entry.attempts === 1 ? 500 : 3000,
    );
  }
};

const isGroupConversation = (obj) =>
  Boolean(
    obj &&
    (obj.isGroup ||
      Number(
        obj.conversationType ?? obj.conversation_type ?? obj.coreInfo?.conversationType ?? obj.type,
      ) === 2),
  );

const readConversationList = (im, forDiag = false, mm = getMessageManager(im)) => {
  const candidates = [];
  for (const m of ['getConversationList', 'getAllConversations', 'getConversations']) {
    const arr = collectConversations(safeSyncRawCall(im, m));
    if (arr) candidates.push([`im.${m}`, arr]);
  }

  const resolveTargets = [im, im.__internal_ctx];
  let mgr = null;
  const stores = new Map();
  const seenStores = new Set();
  const collectStore = (cand) => {
    if (!cand || typeof cand !== 'object') return;
    for (const s of [cand.store, cand]) {
      if (!s || seenStores.has(s)) continue;
      seenStores.add(s);
      for (const st of [safeSyncRawCall(s, 'getState'), s.state]) {
        if (!st || typeof st !== 'object' || stores.has(st)) continue;
        if (
          isStoreStateLike(st) ||
          st.conversations ||
          st.conversationList ||
          st.messageListMap ||
          st.messageServerIdMap ||
          st.referenceMessageMap ||
          Object.keys(st).some((k) => /streak/i.test(k))
        ) {
          stores.set(st, s);
        }
      }
    }
  };
  for (const target of resolveTargets) {
    if (!target || typeof target.resolve !== 'function') continue;
    if (!mgr) {
      try {
        mgr = target.resolve('conversationManager') || null;
      } catch {}
    }
    for (const sName of ['storeProxy', 'storePlugin', 'StorePlugin']) {
      collectStore(safeSyncRawCall(target, 'resolve', sName));
    }
  }
  if (im.plugin) {
    const pList = Array.isArray(im.plugin)
      ? im.plugin
      : collectValues(im.plugin._plugins || im.plugin.plugins || im.plugin.map || im.plugin) || [];
    for (const p of pList.slice(0, 16)) collectStore(p);
  }
  if (!mgr && im.__internal_ctx?.conversationManager) {
    mgr = im.__internal_ctx.conversationManager;
  }
  for (const storeState of stores.keys()) {
    for (const [k, src] of [
      ['store.conversationMap', storeState.conversationMap],
      ['store.conversations', storeState.conversations],
      ['store.conversationList', storeState.conversationList],
    ]) {
      const arr = collectConversations(src);
      if (Array.isArray(arr) && arr.length) candidates.push([k, arr]);
    }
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
      const arr = collectConversations(safeSyncRawCall(mgr, m));
      if (arr) candidates.push([`cm.${m}`, arr]);
    }
    if (mgr.conversations) {
      if (forDiag) addObjectKeysToDiag(mgr.conversations, 'cmConvs', 180);
      scanSyncConvContainers(mgr.conversations, 'cmConvs', candidates, 0);
      const all = collectConversations(safeSyncRawCall(mgr.conversations, 'getAll'));
      if (all) candidates.push(['cmConvs.getAll', all]);
    }
    scanSyncConvContainers(mgr, 'cm', candidates, 0);
  }
  if (forDiag && mm) {
    addObjectKeysToDiag(mm, 'mm', 180);
  }
  candidates.push(['im.conversationMap', collectConversations(im.conversationMap)]);

  // Для истории нужен один ключ на чат. Сами статусы могут находиться
  // в разных объектах одного чата, в том числе в более позднем источнике.
  const items = [];
  let source = 'none';
  for (const [name, list] of candidates) {
    if (!Array.isArray(list) || !list.length || name === 'cmConvs.monitor') continue;
    for (const item of list) {
      if (!isConversationLike(item)) continue;
      if (source === 'none') source = name;
      items.push(item);
    }
  }
  const { list, models, aliases } = indexChatModels(items);
  registerAliases(aliases);
  for (const model of models) {
    if (!isGroupConversation(model) && !isGroupConversation(model.instance)) continue;
    const id = conversationHint(model, model.instance?.id || model.id);
    if (id) state.groupIds.add(state.aliases.get(id) || id);
  }
  return { source, list, models, mm, stores };
};

const inspectBytedIM = (im, sourceName, forDiag = false, force = false) => {
  if (!im || typeof im !== 'object') return;
  state.foundIm = im;
  state.diag.hasBytedIM = true;
  if (state.diag.bytedIMSource === 'none' || typeof im.getConversationList === 'function') {
    state.diag.bytedIMSource = sourceName;
  }
  const bus = getEventBus(im);
  const alreadyHooked = bus && state.subscriptions.has(bus);
  const now = Date.now();
  if (
    !forDiag &&
    !force &&
    alreadyHooked &&
    state.lastImInspectAt &&
    now - state.lastImInspectAt < 4000
  ) {
    if (state.imRetryTimer === null) {
      const waitMs = Math.max(250, 4050 - (now - state.lastImInspectAt));
      state.imRetryTimer = setTimeout(() => {
        state.imRetryTimer = null;
        if (state.foundIm) {
          inspectBytedIM(state.foundIm, state.diag.bytedIMSource || sourceName, false, true);
          scheduleBadgeRender();
        }
      }, waitMs);
    }
    return;
  }
  if (state.imRetryTimer !== null) {
    clearTimeout(state.imRetryTimer);
    state.imRetryTimer = null;
  }
  state.lastImInspectAt = now;

  if (forDiag) {
    addObjectKeysToDiag(im, 'im', 180);
    if (im.plugin) {
      for (const k of collectPluginKeys(im.plugin, 48)) {
        addDiagKey(state.diag.imKeys, `imPlugin.${k}`, 180);
      }
    }
    if (bus) inspectImEventNames(bus);
  }

  const uid = imUserId(im);
  if (uid) state.selfUid = uid;
  if (bus) subscribeImEvents(bus);
  else {
    state.diag.live.liveSubscriptions = 0;
    state.diag.live.liveMissingEvents = codec.liveEventNames;
  }
  const mm = getMessageManager(im);
  observeMessages(mm);

  let info;
  try {
    info = readConversationList(im, forDiag, mm);
  } catch (err) {
    recordError(err);
    info = { source: 'none', list: [], models: [], stores: new Map() };
  }
  const { source, list, models, stores } = info;
  if (!uid) {
    for (const store of stores.keys()) {
      if (store.userId || store.selfUid) {
        state.selfUid = String(store.userId || store.selfUid);
        break;
      }
    }
  }
  const selfUid = readSelfUid();
  startInboxSync(im, selfUid);

  const pluginItems = Array.isArray(im.plugin)
    ? im.plugin
    : collectValues(im.plugin?._plugins || im.plugin?.plugins || im.plugin?.map || im.plugin);
  const extraPluginObjs = [];
  for (const target of [im, im.__internal_ctx]) {
    if (!target || typeof target.resolve !== 'function') continue;
    for (const sName of [
      'streakPlugin',
      'StreakPlugin',
      'streakManager',
      'StreakManager',
      'streak',
    ]) {
      try {
        const svc = target.resolve(sName);
        if (svc && typeof svc === 'object') extraPluginObjs.push(svc);
      } catch {}
    }
  }
  const allPlugins = [
    ...(Array.isArray(pluginItems) ? pluginItems.slice(0, 16) : []),
    ...extraPluginObjs,
  ];
  if (allPlugins.length) {
    const pBatch = [];
    for (const p of allPlugins) {
      if (!p || typeof p !== 'object' || codec.isFakeStreak(p)) continue;
      for (const k of Object.keys(p).slice(0, 32)) {
        if (!/(?:streak|cache|store|map|state)/i.test(k) || codec.ignoreStreakKey(k)) continue;
        const v = p[k];
        if (!v || typeof v !== 'object') continue;
        scanKeyedStreakContainer(v, selfUid, 'im-plugin', pBatch, 160);
      }
    }
    if (pBatch.length) emitStreaks(pBatch);
  }

  try {
    // Пустой список означает отсутствие отдельной цепочки. Без списка это неизвестно.
    const cursors = [im.ctx?.option, im.__internal_ctx?.option, im.option].find((option) =>
      Array.isArray(option?.cursorTypes),
    )?.cursorTypes;
    state.diag.live.liveCursorTypesKnown = Number(cursors !== undefined);
    state.diag.live.liveStatusChain = Number(cursors?.includes(2) === true);
    if (source !== 'none') state.diag.convListSource = source;
    if (Array.isArray(list) && list.length) {
      state.diag.conversationCount = Math.max(state.diag.conversationCount, list.length);
      if (forDiag) {
        const sampleObj =
          list.find((x) => x && typeof x === 'object' && (x.coreInfo || x.instance?.coreInfo)) ||
          list.find((x) => x && typeof x === 'object');
        if (
          sampleObj &&
          (!state.diag.convSampleMeta ||
            !state.diag.convSampleMeta.hasId ||
            (!state.diag.convSampleMeta.hasCoreInfo &&
              (sampleObj.coreInfo || sampleObj.instance?.coreInfo)))
        ) {
          state.diag.convSampleMeta = describeSampleConv(sampleObj.instance || sampleObj);
        }
      }
      const batch = [];
      for (const conv of models) {
        const rec = inspectConversationObj(conv, selfUid, 'conv', forDiag);
        if (rec && ingestRecord(rec, false)) batch.push(rec);
      }
      if (batch.length) emitStreaks(batch);
    }
    const extraMsgSources = [];
    for (const [storeState, storeObj] of stores) {
      extraMsgSources.push(
        storeState.messageMap,
        storeState.messageListMap,
        storeState.messageServerIdMap,
        storeState.referenceMessageMap,
      );
      const sBatch = [];
      for (const k of Object.keys(storeState).slice(0, 48)) {
        if (!/(?:streak|biz|extra)/i.test(k) || codec.ignoreStreakKey(k)) continue;
        const v = storeState[k];
        if (!v || typeof v !== 'object') continue;
        scanKeyedStreakContainer(v, selfUid, 'store-state', sBatch, 160);
      }
      if (sBatch.length) emitStreaks(sBatch);
      if (typeof storeObj.subscribe !== 'function' || state.hookedStores.has(storeObj)) continue;
      state.hookedStores.add(storeObj);
      try {
        storeObj.subscribe(() => {
          if (state.storeRefreshTimer !== null) return;
          state.storeRefreshTimer = setTimeout(() => {
            state.storeRefreshTimer = null;
            if (state.foundIm) {
              inspectBytedIM(state.foundIm, state.diag.bytedIMSource || sourceName, false, false);
              scheduleBadgeRender();
            }
          }, 1200);
        });
      } catch {
        /* подписка на store недоступна */
      }
    }
    startMessageScan(mm, list, selfUid, forDiag, extraMsgSources);
  } catch (err) {
    recordError(err);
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

const scheduleInitialIdbRetry = (route) => {
  if (state.idbRetryTimer !== null) return;
  state.idbRetryTimer = setTimeout(() => {
    state.idbRetryTimer = null;
    if ((window.location.pathname || '') !== route) return;
    scanIndexedDbStreaks(false).catch(() => {});
  }, 1400);
};

const scanIndexedDbStreaks = async (force = false) => {
  if (state.idbScanning) return;
  const route = window.location.pathname || '';
  if (route !== state.lastIdbRoute) {
    state.lastIdbRoute = route;
    state.emptyIdbScans = 0;
    if (state.idbRetryTimer !== null) {
      clearTimeout(state.idbRetryTimer);
      state.idbRetryTimer = null;
    }
  }
  const needInitial = route !== state.idbInitialDoneRoute;
  if (!force && !needInitial && state.streaks.size > 0) return;
  if (!force && !needInitial && state.emptyIdbScans >= 2) return;
  const now = Date.now();
  const minGap = needInitial && state.emptyIdbScans > 0 ? 1200 : 15000;
  if (!force && (!needInitial || state.emptyIdbScans > 0) && now - state.lastIdbScanAt < minGap) {
    return;
  }
  if (typeof window.indexedDB === 'undefined' || typeof window.indexedDB.databases !== 'function') {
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
      /(?:imsdk|im[-_]?sdk|byted|tiktok|chat|inbox|message|conversation|web[-_]?dm|dm_|store|im_|sync-sdk|dexie)/i.test(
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
    if (!targetDbs.length) {
      state.emptyIdbScans += 1;
      if (state.emptyIdbScans >= 3) {
        state.idbInitialDoneRoute = route;
      } else {
        scheduleInitialIdbRetry(route);
      }
      return;
    }

    const selfUid = readSelfUid();
    const batch = [];
    let totalConvSeen = 0;

    for (const meta of targetDbs.slice(0, 8)) {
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
        const timer = setTimeout(finish, 2000);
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
                /(?:conv|session|dialog|thread|streak|im|msg|message|status|cmd|command|participant|cache|kv|data|default|store|item)/i.test(
                  n,
                ) &&
                !/(?:^|[_-])(?:log|logs|metric|metrics|tea|stats|statistic|statistics|telemetry|analytics|trace)(?:$|[_-])/i.test(
                  n,
                ),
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
                const maxRows = /(?:msg|message|status|cmd|command)/i.test(storeName) ? 1500 : 300;
                const cReq = tx.objectStore(storeName).openCursor(null, 'prev');
                cReq.onsuccess = (ce) => {
                  const cursor = ce.target?.result;
                  if (!cursor || count >= maxRows) return;
                  count += 1;
                  const rawVal = cursor.value;
                  const val =
                    rawVal &&
                    typeof rawVal === 'object' &&
                    rawVal.value &&
                    typeof rawVal.value === 'object'
                      ? rawVal.value
                      : rawVal;
                  if (
                    val &&
                    typeof val === 'object' &&
                    !codec.isFakeStreak(rawVal) &&
                    !codec.isFakeStreak(val)
                  ) {
                    const keyHint = conversationHint(
                      val,
                      conversationHint(rawVal, conversationMapKey(cursor.key)),
                    );
                    const unwrapped =
                      val.instance && typeof val.instance === 'object' ? val.instance : val;
                    const looksLikeMessage =
                      isMessageLike(unwrapped) &&
                      !unwrapped.coreInfo &&
                      !unwrapped.settingInfo &&
                      !codec.lastChatMessages(unwrapped).length;
                    if (looksLikeMessage) {
                      const rec = inspectMessageObj(val, keyHint, selfUid, 'idb');
                      if (rec) batch.push(rec);
                    } else if (isConversationLike(unwrapped)) {
                      totalConvSeen += 1;
                      const rec = inspectConversationObj(val, selfUid, 'idb', false, keyHint);
                      if (rec && ingestRecord(rec, false)) batch.push(rec);
                    } else {
                      const rec = codec.extractStreakFromObject(val, keyHint, selfUid, 'idb');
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
      state.idbInitialDoneRoute = route;
      state.emptyIdbScans = 0;
      if (state.idbRetryTimer !== null) {
        clearTimeout(state.idbRetryTimer);
        state.idbRetryTimer = null;
      }
    } else {
      state.emptyIdbScans += 1;
      if (state.emptyIdbScans >= 3) {
        state.idbInitialDoneRoute = route;
      } else {
        scheduleInitialIdbRetry(route);
      }
    }
    if (batch.length) {
      emitStreaks(batch);
      scheduleBadgeRender();
    }
  } catch {
    /* read-only IDB скан недоступен */
  } finally {
    state.idbScanning = false;
    if (state.idbInitialDoneRoute === route) emitScanDiagSummary();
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
    if (state.discoveryRetryTimer === null) {
      const waitMs = Math.max(200, 1250 - (now - state.lastDiscoveryAt));
      state.discoveryRetryTimer = setTimeout(() => {
        state.discoveryRetryTimer = null;
        findAndHookBytedIM(false, true);
        scheduleBadgeRender();
      }, waitMs);
    }
    return;
  }
  if (state.discoveryRetryTimer !== null) {
    clearTimeout(state.discoveryRetryTimer);
    state.discoveryRetryTimer = null;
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
        obj.conversationMap ||
        obj.__internal_ctx,
      )
    );
  };

  const isImFallback = (obj) =>
    obj &&
    typeof obj === 'object' &&
    !isTelemetryObj(obj) &&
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
      const qs = hook.queue?.lastRenderedState;
      if (qs && typeof qs === 'object') {
        if (isImLike(qs)) return qs;
        const fromQueue = walkObjectGraph(qs, pickIm, 20, 2);
        if (fromQueue) return fromQueue;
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
      const val = dep.context?._currentValue ?? dep.memoizedValue;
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
    while (queue.length && count < 500) {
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

  if (state.streaks.size === 0) {
    scanIndexedDbStreaks(false).catch(() => {});
  }
};
