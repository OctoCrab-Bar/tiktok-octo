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
    (obj.coreInfo || obj.settingInfo || obj.bizExt || codec.lastChatMessages(obj).length),
  );

const isConversationLike = (obj) => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const raw = obj.instance && typeof obj.instance === 'object' ? obj.instance : obj;
  return Boolean(
    conversationHint(
      obj,
      raw.id ||
        obj.id ||
        raw.conversationShortId ||
        raw.conversation_short_id ||
        obj.conversationShortId ||
        obj.conversation_short_id,
    ) || isRichConversationLike(raw),
  );
};

const { messageType, hasStatus, readStatus, conversationHint, conversationMapKey } = codec;

const recordTipShape = (msg, kind = 'tip', status = readStatus(msg)) => {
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
    type: messageType(msg),
    subType: Math.round(Number(msg.subType ?? msg.messageType ?? 0) || 0),
    statusSubType: status.subType,
    isStatusMsg: hasStatus(msg),
    scene: sanitizeKey(String(msg.scene || '')),
    jsonScene,
    extKeys,
    jsonKeys,
  };
  const sig = JSON.stringify(shape);
  if (state.diag.seenTipSigs.has(sig)) return;
  state.diag.seenTipSigs.add(sig);
  codec.addTipShape(state.diag.tipShapes, shape);
};

const isStreakRelatedMessage = (msg) => {
  if (!msg || typeof msg !== 'object') return false;
  if (codec.hasStreakFields(msg)) return true;
  const content = msg.contentPb || msg.content_pb;
  if (content && codec.hasStreakFields(content)) return true;
  if (typeof msg.scene === 'string' && /streak/i.test(msg.scene)) return true;
  if (typeof msg.content === 'string' && /streak/i.test(msg.content)) return true;
  for (const dict of [msg.ext, msg.bizExt]) {
    if (typeof dict === 'string' && /streak/i.test(dict)) return true;
    if (!dict || typeof dict !== 'object') continue;
    for (const k of readDictKeys(dict)) {
      if (/streak/i.test(k)) return true;
    }
  }
  return false;
};

const hasMessageStatus = (raw) =>
  hasStatus(raw) || messageType(raw) === 100001 || isStreakRelatedMessage(raw);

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

const inspectConversationObj = (
  rawConv,
  selfUid,
  source = 'conv',
  forDiag = false,
  fallback = '',
) => {
  if (!rawConv || typeof rawConv !== 'object' || codec.isFakeStreak(rawConv)) return null;
  const conv =
    rawConv.instance && typeof rawConv.instance === 'object' ? rawConv.instance : rawConv;
  if (codec.isFakeStreak(conv)) return null;
  const convId = conversationHint(
    rawConv,
    fallback ||
      conv.id ||
      rawConv.id ||
      conv.conversationShortId ||
      conv.conversation_short_id ||
      rawConv.conversationShortId ||
      rawConv.conversation_short_id,
  );
  if (forDiag) {
    const dicts = collectConvExtDicts(conv);
    if (source === 'row-fiber' || source === 'header-fiber') {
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
    for (const lastMsg of codec.lastChatMessages(conv)) {
      if (
        hasStatus(lastMsg) ||
        messageType(lastMsg) === 100001 ||
        isStreakRelatedMessage(lastMsg)
      ) {
        const status = readStatus(lastMsg);
        if (status.subType) state.diag.statusSubTypes.add(status.subType);
        recordTipShape(lastMsg, 'last-msg', status);
      }
    }
  }
  const fromConv = codec.extractStreakFromObject(rawConv, convId, selfUid, source);
  if (fromConv) return fromConv;
  if (conv.plugin && typeof conv.plugin === 'object') {
    return codec.extractStreakFromObject(conv.plugin, convId, selfUid, `${source}-plugin`);
  }
  return null;
};

const getEventBus = (im) => {
  if (im.event?.subscribe || im.event?.on) return im.event;
  for (const target of [im, im.__internal_ctx]) {
    const bus = safeSyncRawCall(target, 'resolve', 'eventBus');
    if (bus?.subscribe || bus?.on) return bus;
  }
  return typeof im.on === 'function' ? im : null;
};

const subscribeImEvents = (bus) => {
  let entry = state.subscriptions.get(bus);
  if (!entry) {
    entry = { missing: new Set(codec.liveEventNames), attempts: 0, timer: null };
    state.subscriptions.set(bus, entry);
  }
  if (entry.missing.size && entry.timer === null && entry.attempts < 3) {
    entry.attempts += 1;
    const subscribe = typeof bus.subscribe === 'function' ? bus.subscribe : bus.on;
    for (const name of entry.missing) {
      try {
        const handler = (first, second) => handleLivePayload(name, first, second);
        if (subscribe.call(bus, name, handler) !== false) entry.missing.delete(name);
      } catch {
        /* Ранний отказ одного события не мешает остальным подпискам. */
      }
    }
    if (entry.missing.size && entry.attempts < 3) {
      entry.timer = setTimeout(
        () => {
          entry.timer = null;
          if (!state.foundIm || getEventBus(state.foundIm) !== bus) return;
          subscribeImEvents(bus);
          emitScanDiagSummary();
        },
        entry.attempts === 1 ? 500 : 3000,
      );
    }
  }
  state.diag.live.liveSubscriptions = codec.liveEventNames.length - entry.missing.size;
  state.diag.live.liveMissingEvents = Array.from(entry.missing);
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

const collectEntries = (obj) => {
  if (!obj) return null;
  if (Array.isArray(obj)) return obj.map((v) => ['', v]);
  if (obj instanceof Map || (typeof obj.entries === 'function' && typeof obj.get === 'function')) {
    try {
      return Array.from(obj.entries()).map(([k, v]) => [String(k ?? ''), v]);
    } catch {
      return null;
    }
  }
  if (typeof obj === 'object') return Object.entries(obj);
  return null;
};

const scanKeyedStreakContainer = (container, selfUid, source, batch, limit = 160) => {
  const seen = new WeakSet();
  const scan = (items, hint, depth) => {
    if (
      !items ||
      typeof items !== 'object' ||
      depth > 6 ||
      seen.has(items) ||
      ArrayBuffer.isView(items) ||
      codec.isFakeStreak(items)
    ) {
      return;
    }
    seen.add(items);
    const entries =
      items instanceof Map || Array.isArray(items) ? items.entries() : collectEntries(items);
    for (const [key, item] of entries || []) {
      if (limit-- <= 0) return;
      if (
        !item ||
        typeof item !== 'object' ||
        ArrayBuffer.isView(item) ||
        codec.isFakeStreak(item) ||
        (typeof key === 'string' && codec.ignoreStreakKey(key))
      ) {
        continue;
      }
      const raw = item.instance && typeof item.instance === 'object' ? item.instance : item;
      const keyStr = String(key).trim();
      const cid = conversationHint(item, conversationMapKey(keyStr) || hint);
      if (Array.isArray(raw) || raw instanceof Map) {
        scan(raw, cid, depth + 1);
        continue;
      }
      const rec = codec.extractStreakFromObject(
        item,
        cid || state.aliases.get(keyStr),
        selfUid,
        source,
      );
      if (rec && ingestRecord(rec, false)) batch.push(rec);
    }
  };
  scan(container, '', 0);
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

const safeSyncRawCall = (obj, methodName, ...args) => {
  if (!obj || typeof obj[methodName] !== 'function') return null;
  try {
    const res = obj[methodName](...args);
    if (res == null || typeof res.then === 'function') return null;
    return res;
  } catch {
    return null;
  }
};

const isMessageLike = (obj) => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const raw = obj.instance && typeof obj.instance === 'object' ? obj.instance : obj;
  return Boolean(
    raw.type != null ||
    raw.message_type != null ||
    raw.messageType != null ||
    raw.isStatusMsg !== undefined ||
    raw.serverId != null ||
    raw.clientId != null ||
    raw.messageId != null ||
    hasStatus(raw) ||
    codec.hasStreakFields(raw) ||
    ((raw.ext || raw.bizExt) && isStreakRelatedMessage(raw)) ||
    (obj !== raw && hasMessageStatus(obj)) ||
    raw.contentPb ||
    raw.content_pb,
  );
};

// Обходим коллекции лениво, чтобы отдавать управление странице даже внутри длинного списка.
function* walkMessages(val, seen, cidMap = null, convIdHint = '', depth = 0) {
  if (!val || typeof val !== 'object' || codec.isFakeStreak(val)) return;
  convIdHint = conversationHint(val, convIdHint);
  if (isMessageLike(val)) {
    // Обёртка SDK может нести собственную версию или расширение статуса.
    if (cidMap && convIdHint && !conversationMapKey(cidMap.get(val))) cidMap.set(val, convIdHint);
    if (seen.has(val)) {
      yield null;
      return;
    }
    seen.add(val);
    yield val;
    return;
  }
  if (seen.has(val) || depth > 6 || ArrayBuffer.isView(val)) return;
  seen.add(val);
  if (Array.isArray(val)) {
    for (const item of val) yield* walkMessages(item, seen, cidMap, convIdHint, depth + 1);
    return;
  }
  if (typeof val.toArray === 'function') {
    try {
      const arr = val.toArray();
      if (arr && typeof arr.then !== 'function') {
        yield* walkMessages(arr, seen, cidMap, convIdHint, depth + 1);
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
      yield* walkMessages(subVal, seen, cidMap, convIdHint, depth + 1);
    }
  }
  if (typeof val.values === 'function' && typeof val.get !== 'function') {
    const values = safeSyncRawCall(val, 'values');
    if (values?.[Symbol.iterator]) {
      for (const item of values) yield* walkMessages(item, seen, cidMap, convIdHint, depth + 1);
      return;
    }
  }
  const entries = val instanceof Map ? val.entries() : collectEntries(val) || [];
  for (const [key, item] of entries) {
    if (item && typeof item === 'object') {
      const nextCid = conversationMapKey(key) || state.aliases.get(String(key)) || convIdHint;
      yield* walkMessages(item, seen, cidMap, nextCid, depth + 1);
    }
  }
}

const inspectMessageObj = (rawMsg, convIdHint, selfUid, origin = 'live', thread = null) => {
  if (!rawMsg || typeof rawMsg !== 'object' || codec.isFakeStreak(rawMsg)) return null;
  const explicitId = conversationHint(rawMsg);
  if (thread && explicitId && !thread.ids.has(explicitId)) return null;
  if (origin === 'live') state.diag.live.liveMessagesSeen += 1;
  const msg = rawMsg.instance && typeof rawMsg.instance === 'object' ? rawMsg.instance : rawMsg;
  const type = messageType(msg);
  const isStatus = hasStatus(msg);
  if (origin === 'live' && isStatus) state.diag.live.liveStatusMessages += 1;
  const status = readStatus(msg);
  if (status.subType) state.diag.statusSubTypes.add(status.subType);
  if (origin === 'mm' && state.diag.mmMsgTypes.size < 32) {
    const clampEnum = (v) => {
      const n = Math.round(Number(v) || 0);
      return Math.abs(n) <= 9999999 ? n : 0;
    };
    const t = clampEnum(type);
    const st = clampEnum(msg.subType ?? msg.messageType ?? 0);
    const sst = clampEnum(status.subType);
    const sc = sanitizeKey(String(msg.scene || ''));
    const tag = `${t}:${st}:${sst}${isStatus ? ':S' : ''}${sc ? `:${sc}` : ''}`;
    state.diag.mmMsgTypes.add(tag);
  }
  const convId = conversationHint(rawMsg, convIdHint);
  // Команды Серийчика (100002) и статусы подтипа 2001 разбираются отдельно
  // и не попадают в обработчик обычных огоньков.
  if (petCodec && (type === 100002 || (isStatus && status.subType === 2001))) {
    const pet = petCodec.extractFromObject(rawMsg, convId, origin);
    if (pet) {
      state.diag.pets.eventsSeen += 1;
      if (origin === 'live') state.diag.pets.liveEvents += 1;
      if (type === 100002) state.diag.pets.cmdMessages += 1;
      if (isStatus && status.subType === 2001) state.diag.pets.status2001 += 1;
      if (pet.experiencePoints != null) state.diag.pets.withPetValue += 1;
      else state.diag.pets.actionsOnly += 1;
      const merged = ingestPet(pet, origin);
      if (merged) emitPets([merged], { ...state.diag.pets });
      return null;
    }
  }
  // Уведомления питомца приходят обычными сообщениями со scene: веб не
  // получает полные команды 100002/2001, но имя и статус доступны здесь.
  if (petCodec && typeof petCodec.extractFromSceneMessage === 'function') {
    const scenePet = petCodec.extractFromSceneMessage(rawMsg, convId, origin);
    if (scenePet) {
      state.diag.pets.eventsSeen += 1;
      state.diag.pets.sceneEvents += 1;
      if (origin === 'live') state.diag.pets.liveEvents += 1;
      const merged = ingestPet(scenePet, origin);
      if (merged) emitPets([merged], { ...state.diag.pets });
    }
  }
  const streakRelated = isStreakRelatedMessage(msg) || (msg !== rawMsg && hasMessageStatus(rawMsg));
  let source;
  if (type === 100001 || (isStatus && status.subType === 2000)) {
    if (origin === 'live') state.diag.live.livePacketsSeen += 1;
    recordTipShape(msg, `${origin}-${type === 100001 ? 'cmd' : 'status-2000'}`, status);
    source = `${origin}-status`;
  } else if (streakRelated || isStatus) {
    if (streakRelated && !state.seenTips.has(msg)) {
      state.seenTips.add(msg);
      state.diag.streakTipCount += 1;
    }
    if (streakRelated && convId) state.diag.streakTipChats.add(convId);
    recordTipShape(msg, isStatus ? `${origin}-status` : `${origin}-tip`, status);
    source = `${origin}-msg`;
  } else if (msg.contentPb || msg.content_pb) {
    source = `${origin}-pb`;
    recordTipShape(msg, source, status);
  } else {
    return null;
  }
  const rec = codec.extractStreakFromObject(
    rawMsg,
    convId,
    selfUid,
    source,
    rawMsg === msg && isStatus ? status : undefined,
  );
  if (thread && rec?.conversationId && !thread.ids.has(rec.conversationId)) return null;
  if (!rec || !ingestRecord(rec, origin === 'live')) return null;
  if (origin === 'live') state.diag.live.liveRecordsAccepted += 1;
  return rec;
};

// У SDK встречаются (payload, sender) и (event, payload). Не обходим граф
// отправителя или содержимое сообщений как коллекцию других сообщений.
function* liveItems(value, seen, hint = '', depth = 0) {
  if (
    !value ||
    typeof value !== 'object' ||
    depth > 8 ||
    seen.has(value) ||
    ArrayBuffer.isView(value) ||
    codec.isFakeStreak(value)
  ) {
    return;
  }
  seen.add(value);
  const cid = conversationHint(value, hint);
  if (Array.isArray(value) || value instanceof Map) {
    for (const [key, item] of value.entries()) {
      const keyId =
        value instanceof Map && (conversationMapKey(key) || state.aliases.get(String(key)));
      yield* liveItems(item, seen, keyId || cid, depth + 1);
    }
    return;
  }
  const raw = value.instance && typeof value.instance === 'object' ? value.instance : value;
  if (codec.isFakeStreak(raw)) return;
  const conversation = isRichConversationLike(raw) || isRichConversationLike(value);
  const wrappedStatus =
    raw !== value &&
    (hasMessageStatus(value) ||
      value.statusVersion != null ||
      value.status_version != null ||
      value.eventAt != null);
  // type и ext встречаются также в аргументе события и на обёртке списка.
  // Внутрь самих сообщений не спускаемся, в частности не читаем их текст как пакет.
  if (
    conversation ||
    hasMessageStatus(raw) ||
    wrappedStatus ||
    raw.contentPb ||
    raw.content_pb ||
    raw.serverId != null ||
    raw.messageId != null ||
    raw.clientId != null ||
    (messageType(raw) && (cid || raw.content != null))
  ) {
    if (raw !== value && !wrappedStatus && seen.has(raw)) return;
    seen.add(raw);
    yield { item: value, cid, conversation };
    return;
  }
  if (raw !== value) yield* liveItems(raw, seen, cid, depth + 1);
  for (const key of ['data', 'payload', 'detail', 'message', 'messages', 'list', 'items', 'msg']) {
    yield* liveItems(value[key], seen, cid, depth + 1);
  }
}

const handleLivePayload = (eventName, first, second) => {
  state.diag.live.liveEventsSeen += 1;
  if (eventName === 'receive-new-message') state.diag.live.liveIncomingEvents += 1;
  let hit = false;
  try {
    const uid = readSelfUid();
    const seen = new WeakSet();
    for (const arg of [first, second]) {
      for (const { item, cid, conversation } of liveItems(arg, seen)) {
        if (!conversation && isMessageLike(item)) {
          if (inspectMessageObj(item, cid, uid, 'live')) hit = true;
        } else {
          if (petCodec) {
            const pet = petCodec.extractFromObject(item, cid, 'event');
            if (pet) {
              state.diag.pets.eventsSeen += 1;
              state.diag.pets.liveEvents += 1;
              const merged = ingestPet(pet, 'live');
              if (merged) {
                emitPets([merged], { ...state.diag.pets });
                hit = true;
              }
              continue;
            }
          }
          const record = codec.extractStreakFromObject(item, cid, uid, 'event');
          if (record && ingestRecord(record, true)) {
            state.diag.live.liveRecordsAccepted += 1;
            hit = true;
          }
        }
      }
    }
  } catch (err) {
    recordError(err);
  }
  if (hit) scheduleBadgeRender();
  emitScanDiagSummary();
};

function* scanMessageManager(mm, convList, selfUid, forDiag, extraMsgSources, thread = null) {
  if ((!mm || typeof mm !== 'object') && !extraMsgSources.length) return;
  if (forDiag && mm && typeof mm === 'object') {
    const reported = safeSyncRawCall(mm, 'getAllMessageCount');
    if (typeof reported === 'number' && Number.isFinite(reported)) {
      state.diag.mmReportedCount = Math.max(state.diag.mmReportedCount, Math.round(reported));
    }
    if (mm.messages && typeof mm.messages === 'object') {
      addObjectKeysToDiag(mm.messages, 'mmMsgs', 180, 12);
    }
  }
  const msgs = [];
  const seenContainers = new WeakSet();
  const cidMap = new WeakMap();
  const roots = [...extraMsgSources];
  if (mm && typeof mm === 'object') {
    roots.push(
      mm.messages,
      safeSyncRawCall(mm, 'getRawMap'),
      safeSyncRawCall(mm, 'getConversationMap'),
    );
  }
  function* collect(root, cid = '') {
    for (const msg of walkMessages(root, seenContainers, cidMap, cid)) {
      if (msg) msgs.push(msg);
      yield;
    }
  }
  for (const root of roots) yield* collect(root, thread?.id);
  if (mm && Array.isArray(convList) && typeof mm.getList === 'function') {
    for (const rawC of convList) {
      yield;
      const c = rawC?.instance && typeof rawC.instance === 'object' ? rawC.instance : rawC;
      const nav = rawC.navigationId || c?.id || rawC.id;
      const cid = conversationHint(rawC, conversationMapKey(c?.id) || nav);
      if (!cid) continue;
      for (const key of new Set([cid, nav].filter(Boolean))) {
        if (state.aliases.get(key) === null) continue;
        const listRes = safeSyncRawCall(mm, 'getList', key);
        if (listRes) yield* collect(listRes, cid);
      }
    }
  }
  const batch = [];
  for (const msg of msgs) {
    yield;
    const cid = cidMap.get(msg) || '';
    if (thread && !thread.ids.has(cid)) continue;
    if (!state.seenMsgRefs.has(msg)) {
      state.seenMsgRefs.add(msg);
      state.diag.mmMsgCount += 1;
    } else if (!forDiag && !hasMessageStatus(msg) && !hasMessageStatus(msg.instance || msg)) {
      continue;
    }
    const rec = inspectMessageObj(msg, cid, selfUid, 'mm', thread);
    if (rec) batch.push(rec);
  }
  if (batch.length) {
    emitStreaks(batch);
    scheduleBadgeRender();
  }
}

const runMessageScan = async (scan) => {
  let until = performance.now() + 6;
  for (const item of scan) {
    void item;
    if (performance.now() < until) continue;
    await new Promise((resolve) => setTimeout(resolve, 0));
    until = performance.now() + 6;
  }
};

const startMessageScan = (mm, list, selfUid, forDiag, sources) => {
  if (state.messageScan) {
    state.rescanMessages = true;
    return;
  }
  const scan = scanMessageManager(mm, list, selfUid, forDiag, sources);
  state.messageScan = runMessageScan(scan)
    .catch(recordError)
    .finally(() => {
      state.messageScan = null;
      emitScanDiagSummary();
      if (state.rescanMessages && state.foundIm) {
        state.rescanMessages = false;
        inspectBytedIM(state.foundIm, state.diag.bytedIMSource, false, true);
      }
    });
};

const scanSyncConvContainers = (root, prefix, out, depth = 0) => {
  if (!root || typeof root !== 'object' || depth > 2) return;
  const direct = collectConversations(root);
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
    const arr = collectConversations(val);
    if (Array.isArray(arr) && arr.length) {
      out.push([`${prefix}.${k}`, arr]);
    }
    if (!Array.isArray(val) && !(val instanceof Map) && depth < 1) {
      scanSyncConvContainers(val, `${prefix}.${k}`, out, depth + 1);
    }
  }
};

const getMessageManager = (im) =>
  safeSyncRawCall(im, 'resolve', 'messageManager') ||
  safeSyncRawCall(im?.__internal_ctx, 'resolve', 'messageManager') ||
  im?.__internal_ctx?.messageManager;

// В истории отдельных чатов команды огоньков могут отсутствовать. Читаем
// общую ленту отдельным курсором, не пропуская её через процессоры SDK.
const imUserId = (im) =>
  String(im?.ctx?.option?.userId || im?.__internal_ctx?.option?.userId || im?.option?.userId || '');
