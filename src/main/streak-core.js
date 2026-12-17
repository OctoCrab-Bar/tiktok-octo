'use strict';

/**
 * Чистая логика разбора и расчёта огоньков (DM Streaks) без Electron/DOM.
 *
 * `createStreakCodec()` не ссылается на внешние модули, поэтому может как
 * использоваться напрямую в main-процессе и unit-тестах, так и сериализоваться
 * в страницу чата (`chat-enhancements.js`) без дублирования кода.
 */

function createStreakCodec() {
  // Имена из перечисления EventBus веб-SDK. Этот же список ограничивает диагностику.
  const liveEventNames = [
    'receive-streak-command-message',
    'receive-status-message',
    'receive-command-message',
    'receive-new-update-ext-message',
    'receive-new-message',
    'receive-self-message',
    'conversation-change',
  ];
  const textDecoder =
    typeof globalThis.TextDecoder === 'function' ? new globalThis.TextDecoder('utf-8') : null;

  const decodeUtf8 = (bytes) => {
    if (!bytes || !bytes.length) return '';
    if (textDecoder) {
      try {
        return textDecoder.decode(bytes);
      } catch {
        return '';
      }
    }
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
    return out;
  };

  const toBytes = (input) => {
    if (!input) return null;
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) {
      return new Uint8Array(input);
    }
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    if (Array.isArray(input)) return Uint8Array.from(input);
    if (typeof input === 'string') {
      const clean = input.trim();
      if (!clean) return null;
      try {
        if (typeof globalThis.atob === 'function') {
          let b64 = clean.replace(/-/g, '+').replace(/_/g, '/');
          while (b64.length % 4 !== 0) b64 += '=';
          const bin = globalThis.atob(b64);
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
          return out;
        }
      } catch {
        return null;
      }
    }
    return null;
  };

  const readVarint = (buf, state) => {
    let result = 0n;
    let shift = 0n;
    while (state.pos < buf.length) {
      const b = buf[state.pos];
      state.pos += 1;
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7n;
      if (shift > 70n) throw new Error('varint overflow');
    }
    throw new Error('truncated varint');
  };

  const skipField = (buf, state, wireType) => {
    if (wireType === 0) {
      readVarint(buf, state);
      return;
    }
    if (wireType === 1) {
      state.pos += 8;
      if (state.pos > buf.length) throw new Error('truncated fixed64');
      return;
    }
    if (wireType === 2) {
      const len = Number(readVarint(buf, state));
      if (len < 0 || state.pos + len > buf.length) throw new Error('truncated bytes');
      state.pos += len;
      return;
    }
    if (wireType === 5) {
      state.pos += 4;
      if (state.pos > buf.length) throw new Error('truncated fixed32');
      return;
    }
    throw new Error(`unsupported wireType ${wireType}`);
  };

  const readSlice = (buf, state) => {
    const len = Number(readVarint(buf, state));
    if (len < 0 || state.pos + len > buf.length) throw new Error('truncated length-delimited');
    const slice = buf.subarray(state.pos, state.pos + len);
    state.pos += len;
    return slice;
  };

  const asInt32 = (v) => Number(BigInt.asIntN(32, v));
  const asInt64Num = (v) => Number(BigInt.asIntN(64, v));
  const asInt64Str = (v) => BigInt.asIntN(64, v).toString();

  const normalizeTsMs = (raw) => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
  };

  const nextStreakDeadline = (record, now = Date.now()) => {
    let next = Infinity;
    for (const time of [
      record.activeStart,
      record.activeBefore,
      record.endAt,
      record.restorableBefore,
    ]) {
      const ms = normalizeTsMs(time);
      if (ms > now) next = Math.min(next, ms);
    }
    return next;
  };

  const decodeStreakUser = (input) => {
    const buf = toBytes(input);
    if (!buf || !buf.length) return null;
    const out = { uid: '', timestamp: 0 };
    const state = { pos: 0 };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        const field = tag >>> 3;
        const wire = tag & 7;
        if (field === 1 && wire === 0) out.uid = asInt64Str(readVarint(buf, state));
        else if (field === 2 && wire === 0) out.timestamp = asInt64Num(readVarint(buf, state));
        else skipField(buf, state, wire);
      }
      return out.uid || out.timestamp ? out : null;
    } catch {
      return null;
    }
  };

  const decodeStreakValue = (input) => {
    const buf = toBytes(input);
    if (!buf || !buf.length) return null;
    const out = {
      users: [],
      streakStart: 0,
      // End может содержать только сведения о восстановлении, без поля 3.
      streakCounter: null,
      streakTimezone: '',
      restorableBefore: 0,
      remainRestoreCnt: null,
      streakLevel: 0,
      streakStartOriginal: 0,
      streakTimezoneOffset: 0,
      totalRestoreCntThisWindow: 0,
      conversationType: 0,
      conversationId: '',
    };
    const state = { pos: 0 };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        const field = tag >>> 3;
        const wire = tag & 7;
        if (field === 1 && wire === 2) {
          const user = decodeStreakUser(readSlice(buf, state));
          if (user) out.users.push(user);
        } else if (field === 2 && wire === 0) out.streakStart = asInt64Num(readVarint(buf, state));
        else if (field === 3 && wire === 0) out.streakCounter = asInt32(readVarint(buf, state));
        else if (field === 4 && wire === 2) out.streakTimezone = decodeUtf8(readSlice(buf, state));
        else if (field === 5 && wire === 0) {
          out.restorableBefore = asInt64Num(readVarint(buf, state));
        } else if (field === 6 && wire === 0) {
          out.remainRestoreCnt = asInt32(readVarint(buf, state));
        } else if (field === 7 && wire === 0) {
          out.streakLevel = asInt32(readVarint(buf, state));
        } else if (field === 8 && wire === 0) {
          out.streakStartOriginal = asInt64Num(readVarint(buf, state));
        } else if (field === 9 && wire === 0) {
          out.streakTimezoneOffset = asInt32(readVarint(buf, state));
        } else if (field === 10 && wire === 0) {
          out.totalRestoreCntThisWindow = asInt32(readVarint(buf, state));
        } else if (field === 11 && wire === 0) {
          out.activeBefore = asInt64Num(readVarint(buf, state));
        } else if (field === 12 && wire === 0) {
          out.endAt = asInt64Num(readVarint(buf, state));
        } else if (field === 14 && wire === 0) {
          out.activeStart = asInt64Num(readVarint(buf, state));
        } else if (field === 100 && wire === 0) {
          out.conversationType = asInt32(readVarint(buf, state));
        } else if (field === 101 && wire === 2) {
          out.conversationId = decodeUtf8(readSlice(buf, state));
        } else {
          skipField(buf, state, wire);
        }
      }
      return out;
    } catch {
      return null;
    }
  };

  const decodeStreakCommandMessage = (input) => {
    const buf = toBytes(input);
    if (!buf || !buf.length) return null;
    const out = { cmdType: 0, streakValue: null, streakAction: 0 };
    const state = { pos: 0 };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        const field = tag >>> 3;
        const wire = tag & 7;
        if (field === 1 && wire === 0) out.cmdType = asInt32(readVarint(buf, state));
        else if (field === 2 && wire === 2) {
          out.streakValue = decodeStreakValue(readSlice(buf, state));
        } else if (field === 3 && wire === 0) out.streakAction = asInt32(readVarint(buf, state));
        else skipField(buf, state, wire);
      }
      return out.streakValue || out.cmdType ? out : null;
    } catch {
      return null;
    }
  };

  const decodeStreakMessageContent = (input) => {
    const buf = toBytes(input);
    if (!buf || !buf.length) return null;
    const out = { streakCmd: null };
    const state = { pos: 0 };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        const field = tag >>> 3;
        const wire = tag & 7;
        if (field === 200 && wire === 2) {
          out.streakCmd = decodeStreakCommandMessage(readSlice(buf, state));
        } else {
          skipField(buf, state, wire);
        }
      }
      return out.streakCmd ? out : null;
    } catch {
      return null;
    }
  };

  const decodeStreakStatusValue = (input) => {
    const buf = toBytes(input);
    if (!buf || !buf.length) return null;
    const out = { streakMessageContent: null, streakCmd: null, scene: '', createTime: 0 };
    const state = { pos: 0 };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        const field = tag >>> 3;
        const wire = tag & 7;
        if (field === 1 && wire === 2) {
          out.streakMessageContent = decodeStreakMessageContent(readSlice(buf, state));
          out.streakCmd = out.streakMessageContent ? out.streakMessageContent.streakCmd : null;
        } else if (field === 2 && wire === 2) out.scene = decodeUtf8(readSlice(buf, state));
        else if (field === 3 && wire === 0) out.createTime = asInt64Num(readVarint(buf, state));
        else skipField(buf, state, wire);
      }
      return out.streakCmd || out.scene ? out : null;
    } catch {
      return null;
    }
  };

  // StatusMessage.version — int64. В JSON сохраняем без потери точности.
  const normalizeStatusVersion = (raw) => {
    const value = String(raw ?? '');
    return /^[1-9]\d{0,18}$/.test(value) ? value : '';
  };

  const decodeStatusMessage = (input) => {
    const buf = toBytes(input);
    if (!buf?.length) return null;
    const state = { pos: 0 };
    const out = { type: null, value: null, version: '' };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        if (tag === 8) out.type = asInt32(readVarint(buf, state));
        else if (tag === 26) out.value = readSlice(buf, state);
        else if (tag === 32) out.version = asInt64Str(readVarint(buf, state));
        else skipField(buf, state, tag & 7);
      }
      return out.type != null && out.value ? out : null;
    } catch {
      return null;
    }
  };

  const isStaleStreak = (prev, next) => {
    if (!prev) return false;
    const a = normalizeStatusVersion(prev.statusVersion);
    const b = normalizeStatusVersion(next.statusVersion);
    if (a && b && a !== b) return BigInt(b) < BigInt(a);
    if (a && a === b && (prev.cmdType === 2) !== (next.cmdType === 2)) return prev.cmdType === 2;
    // Время повторного сканирования не определяет порядок серверных событий.
    if (prev.eventAt && next.eventAt) {
      if (prev.eventAt !== next.eventAt) return prev.eventAt > next.eventAt;
      return prev.cmdType === 2 && next.active;
    }
    if (a && !b && !next.eventAt) return true;
    if (prev.eventAt && !next.eventAt && !b) return true;
    if (b || next.eventAt) return false;
    return (prev.updatedAt || 0) > (next.updatedAt || 0);
  };

  // Один статус SDK может отдать и с версией, и без неё. Сохраняем верхнюю
  // границу версии, иначе последующий старый End затрёт актуальную серию.
  const mergeStreakRecord = (prev, next) => {
    if (
      !next ||
      conflictingIds(prev?.conversationId, next.conversationId) ||
      (prev?.peerUid && next.peerUid && prev.peerUid !== next.peerUid) ||
      isStaleStreak(prev, next)
    ) {
      return null;
    }
    if (!prev) return next;
    const merged = { ...next };
    if (!merged.statusVersion && prev.statusVersion) merged.statusVersion = prev.statusVersion;
    if (!merged.peerUid && prev.peerUid) merged.peerUid = prev.peerUid;
    if (
      prev.conversationId &&
      (!merged.conversationId || conversationMapKey(prev.conversationId))
    ) {
      merged.conversationId = prev.conversationId;
    }
    // У одной команды бывают полная и сокращённая формы. В частности,
    // короткий End без StreakValue не сообщает нулевое число дней.
    const sameEvent =
      prev.statusVersion && next.statusVersion
        ? prev.statusVersion === next.statusVersion
        : prev.eventAt && prev.eventAt === next.eventAt;
    const sameEnd = sameEvent && prev.cmdType === 2 && next.cmdType === 2;
    if (sameEnd && next.missingCounter && !prev.missingCounter) {
      merged.counter = prev.counter;
      delete merged.missingCounter;
    }
    const undated = !next.statusVersion && !next.eventAt && !prev.statusVersion && !prev.eventAt;
    // В сокращённой копии активность вычисляется из счётчика. Она не должна
    // отменять явный active: false того же обновления.
    const sameUpdate =
      sameEvent && prev.cmdType !== 2 && next.cmdType !== 2 && prev.counter === next.counter;
    if (sameUpdate && prev.active === false) merged.active = false;
    const sameState = prev.counter === merged.counter && prev.active === merged.active;
    if (sameUpdate || (sameEnd && prev.missingCounter) || ((sameEvent || undated) && sameState)) {
      if (!merged.cmdType && prev.cmdType) merged.cmdType = prev.cmdType;
      for (const key of [
        'eventAt',
        'startedAt',
        'activeStart',
        'activeBefore',
        'endAt',
        'restorableBefore',
        'level',
        'tzOffset',
      ]) {
        if (!merged[key] && prev[key]) merged[key] = prev[key];
      }
      if (merged.remainRestore == null && prev.remainRestore != null) {
        merged.remainRestore = prev.remainRestore;
      }
      if (!merged.users?.length && prev.users?.length) merged.users = prev.users;
    }
    return merged;
  };

  // Один статус может прийти через историю, процессор и событие SDK. Источник
  // и время чтения различаются даже у полностью совпадающих данных серии.
  const recordFields = [
    'conversationId',
    'peerUid',
    'counter',
    'level',
    'cmdType',
    'active',
    'startedAt',
    'activeStart',
    'activeBefore',
    'endAt',
    'restorableBefore',
    'remainRestore',
    'tzOffset',
  ];
  const sameStreakRecord = (a, b) =>
    Boolean(
      a &&
      b &&
      recordFields.every((key) => a[key] === b[key]) &&
      (a.statusVersion || '') === (b.statusVersion || '') &&
      (a.eventAt || 0) === (b.eventAt || 0) &&
      Boolean(a.missingCounter) === Boolean(b.missingCounter) &&
      JSON.stringify(a.users) === JSON.stringify(b.users),
    );

  const messageType = (msg) => Number(msg.type ?? msg.message_type ?? msg.messageType) || 0;

  const hasStatus = (msg) =>
    Boolean(
      messageType(msg) === 50000 ||
      msg.isStatusMsg ||
      msg.statusContentPb ||
      msg.status_content_pb ||
      msg.statusValue ||
      msg.status_value ||
      msg.statusSubType ||
      msg.status_sub_type,
    );

  const readStatus = (msg) => {
    const raw =
      msg.statusContentPb ||
      msg.status_content_pb ||
      (hasStatus(msg) && (msg.contentPb || msg.content_pb));
    const envelope = decodeStatusMessage(raw) || raw;
    const declared = Number(msg.statusSubType ?? msg.status_sub_type) || 0;
    const subType = Number(envelope?.type) || declared;
    return { envelope, subType, declared };
  };

  const extractPeerUid = (conversationId, selfUid = '') => {
    const id = String(conversationId || '').trim();
    if (!id) return '';
    const parts = id.split(':');
    if (parts.length < 4) return '';
    const a = parts[2];
    const b = parts[3];
    if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) return '';
    const self = String(selfUid || '').trim();
    if (!self) return '';
    if (a === self && b !== self) return b;
    if (b === self && a !== self) return a;
    return '';
  };

  const normalizeUsersList = (rawUsers) => {
    if (!Array.isArray(rawUsers)) return [];
    const list = [];
    for (const u of rawUsers) {
      if (!u || typeof u !== 'object') continue;
      const uid = u.uid != null ? String(u.uid) : '';
      const timestamp = Number(u.timestamp) || 0;
      if (uid) list.push({ uid, timestamp });
    }
    return list;
  };

  // В одном событии могут встретиться короткий ID, полный ID и ID самого сообщения.
  const conversationMapKey = (key) =>
    typeof key === 'string' && /^\d+:\d+:\d+:\d+$/.test(key) ? key : '';
  const conflictingIds = (a, b) =>
    Boolean(a && b && a !== b && Boolean(conversationMapKey(a)) === Boolean(conversationMapKey(b)));
  const conversationRef = (value) => {
    if (!value) return '';
    const refs = [value.conversationId, value.conversation_id, value.convId, value.conv_id];
    return refs.find(conversationMapKey) || refs.find(Boolean) || '';
  };
  const conversationHint = (value, fallback = '') => {
    const inner = conversationRef(value?.instance);
    const outer = conversationRef(value);
    return String(
      conversationMapKey(inner) ||
        conversationMapKey(outer) ||
        conversationMapKey(fallback) ||
        inner ||
        outer ||
        fallback ||
        '',
    ).trim();
  };

  const conflictsWithConversation = (value, id) => {
    if (!id || !value) return false;
    return [value.conversationId, value.conversation_id, value.convId, value.conv_id].some(
      (ref) => ref && conflictingIds(String(ref).trim(), id),
    );
  };

  const isCounter = (v) =>
    (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v))) &&
    Number.isSafeInteger(Number(v)) &&
    Number(v) >= 0 &&
    Number(v) <= 50000;

  const lastChatMessages = (obj) => {
    const messages = [obj.lastMessage, obj.last_message, obj.lastMsg, obj.lastShowMessage];
    return messages.filter(
      (msg, i) => msg && typeof msg === 'object' && msg !== obj && messages.indexOf(msg) === i,
    );
  };

  const ignoreStreakKey = (key) => /streak[_-]?(?:pet|badge|cnt)|current[_-]?streak/i.test(key);

  // Android использует один формат события и для записей, помеченных fake_write.
  const isFakeStreak = (obj) => {
    if (!obj || typeof obj !== 'object') return false;
    return (
      obj.source === 'fake_write' ||
      obj.event === 'im_psp_fake_streak_written' ||
      [obj.is_fake_data, obj.isFakeData, obj.is_test_data, obj.isTestData].some(
        (flag) => flag === true || flag === 1 || flag === '1' || flag === 'true',
      )
    );
  };

  const invalidStreak = (obj) => {
    if (!obj || typeof obj !== 'object') return false;
    const subtype = Number(obj.statusSubType ?? obj.status_sub_type) || 0;
    return (
      isFakeStreak(obj) ||
      messageType(obj) === 100002 ||
      /streak[_-]?pet/i.test(obj.scene || '') ||
      (subtype !== 0 && subtype !== 2000)
    );
  };

  const buildRecord = (sv, cmdType, fallbackConvId, source, selfUid) => {
    if (sv == null && Number(cmdType) === 2) sv = {};
    if (!sv || typeof sv !== 'object' || invalidStreak(sv) || invalidStreak(sv.instance)) {
      return null;
    }
    const conversationId = conversationHint(sv, fallbackConvId);
    if (
      conflictingIds(conversationId, fallbackConvId) ||
      conflictsWithConversation(sv, conversationId) ||
      conflictsWithConversation(sv.instance, conversationId)
    ) {
      return null;
    }
    const rawCounter =
      sv.streak_counter ??
      sv.streakCounter ??
      sv.streak_count ??
      sv.streakCount ??
      sv.streak_num ??
      sv.streakNum ??
      sv.counter ??
      sv.streak_days ??
      sv.streakDays ??
      sv.streak_day ??
      sv.streakDay;
    if (rawCounter != null && !isCounter(rawCounter)) return null;
    const counter = Number(rawCounter ?? 0);
    const level = Math.max(0, Number(sv.streak_level ?? sv.streakLevel ?? sv.level) || 0);
    const startedAt = Number(sv.streak_start ?? sv.streakStart ?? sv.startedAt) || 0;
    const restorableBefore =
      Number(sv.restorable_before ?? sv.restorableBefore ?? sv.restoreAvailableTime) || 0;
    // Нулевой остаток запрещает восстановление. Старые сообщения могут передавать только срок.
    const remaining = sv.remain_restore_cnt ?? sv.remainRestoreCnt ?? sv.remainRestore;
    const remainRestore =
      remaining == null ? null : Math.max(0, Math.trunc(Number(remaining) || 0));
    const tzOffset =
      Number(sv.streak_timezone_offset ?? sv.streakTimezoneOffset ?? sv.tzOffset) || 0;
    const users = normalizeUsersList(sv.users ?? sv.userStreak);
    const cmd = Number(cmdType ?? sv.cmdType ?? sv.cmd_type) || 0;
    const active = cmd !== 2 && counter > 0 && sv.active !== false;
    const peer = extractPeerUid(conversationId, selfUid);
    const peerUid = String(sv.peerUid || peer || '').trim();

    if (peer && peerUid !== peer) return null;
    if (!conversationId && !peerUid) return null;
    if (counter === 0 && cmd !== 2 && restorableBefore <= 0) return null;

    return {
      conversationId,
      peerUid,
      counter,
      ...(cmd === 2 && rawCounter == null ? { missingCounter: true } : {}),
      level,
      startedAt,
      activeStart: normalizeTsMs(sv.activeStart ?? sv.active_start),
      activeBefore: normalizeTsMs(sv.activeBefore ?? sv.active_before),
      endAt: normalizeTsMs(sv.endAt ?? sv.end_at),
      restorableBefore,
      remainRestore,
      users,
      tzOffset,
      cmdType: cmd,
      active,
      source: String(source || 'im').slice(0, 32),
      updatedAt: Date.now(),
    };
  };

  const dictToPlain = (dict) => {
    if (typeof dict.entries === 'function' && typeof dict.get === 'function') {
      const plain = Object.create(null);
      try {
        for (const [k, v] of dict.entries()) {
          if (typeof k === 'string') plain[k] = v;
        }
      } catch {
        return null;
      }
      return plain;
    }
    return dict;
  };

  const isBinaryLike = (val) =>
    Boolean(
      val &&
      (val instanceof Uint8Array ||
        (typeof ArrayBuffer !== 'undefined' && val instanceof ArrayBuffer) ||
        ArrayBuffer.isView(val)),
    );

  const isPlausibleBase64 = (val) => {
    if (typeof val !== 'string') return false;
    const clean = val.trim();
    return clean.length >= 8 && !/^\d+$/.test(clean) && /^[A-Za-z0-9+/=_-]+$/.test(clean);
  };

  const isPlausibleStreakValue = (sv) => {
    if (!sv || typeof sv !== 'object') return false;
    const cnt = Number(sv.streakCounter) || 0;
    const lvl = Number(sv.streakLevel) || 0;
    const start = Number(sv.streakStart) || 0;
    const rest = Number(sv.restorableBefore) || 0;
    if (cnt < 0 || cnt > 50000 || lvl < 0 || lvl > 10000) return false;
    const hasAnchor =
      (Array.isArray(sv.users) && sv.users.length > 0) ||
      (start > 1e8 && start < 4e9) ||
      start > 1e11 ||
      (rest > 1e8 && rest < 4e9) ||
      rest > 1e11 ||
      (typeof sv.conversationId === 'string' && sv.conversationId.includes(':'));
    return hasAnchor && (cnt > 0 || rest > 0);
  };

  const decodeRawStreakPb = (
    raw,
    convId,
    cmdTypeHint,
    sourcePrefix,
    selfUid,
    isCommand = false,
  ) => {
    // Только у 100001 тип известен заранее. Короткая команда End не содержит StreakValue.
    if (isCommand) {
      const cmd = decodeStreakCommandMessage(raw);
      if (cmd && cmd.cmdType >= 1 && cmd.cmdType <= 4) {
        return buildRecord(cmd.streakValue, cmd.cmdType, convId, `${sourcePrefix}-cmd`, selfUid);
      }
    }
    if (!isBinaryLike(raw) && !isPlausibleBase64(raw)) return null;
    const mc = decodeStreakMessageContent(raw);
    if (mc?.streakCmd) {
      const rec = buildRecord(
        mc.streakCmd.streakValue,
        mc.streakCmd.cmdType,
        convId,
        `${sourcePrefix}-mc`,
        selfUid,
      );
      if (rec) return rec;
    }
    const statusDecoded = decodeStreakStatusValue(raw);
    if (statusDecoded?.streakCmd) {
      if (invalidStreak(statusDecoded)) return null;
      const rec = buildRecord(
        statusDecoded.streakCmd.streakValue,
        statusDecoded.streakCmd.cmdType,
        convId,
        `${sourcePrefix}-status`,
        selfUid,
      );
      if (rec) rec.eventAt = eventTime(statusDecoded);
      return rec;
    }
    const cmdDecoded = decodeStreakCommandMessage(raw);
    if (cmdDecoded?.streakValue && isPlausibleStreakValue(cmdDecoded.streakValue)) {
      const rec = buildRecord(
        cmdDecoded.streakValue,
        cmdDecoded.cmdType,
        convId,
        `${sourcePrefix}-cmd`,
        selfUid,
      );
      if (rec) return rec;
    }
    const valDecoded = decodeStreakValue(raw);
    if (isPlausibleStreakValue(valDecoded)) {
      const rec = buildRecord(valDecoded, cmdTypeHint, convId, `${sourcePrefix}-val`, selfUid);
      if (rec) return rec;
    }
    return null;
  };

  const parseStreakObject = (raw) => {
    if (typeof raw !== 'string') return raw;
    if (!raw.trimStart().startsWith('{') || !/streak/i.test(raw)) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };

  // s:streak_counter и аналогичные поля ext описывают тот же StreakValue.
  // Сохраняем словарь целиком, чтобы не терять cmdType, даты, версию и участников.
  const extFields = {
    streakcounter: 'streakCounter',
    streakcount: 'streakCount',
    streaknum: 'streakNum',
    streakdays: 'streakDays',
    streakday: 'streakDay',
    streaklevel: 'streakLevel',
    streakstart: 'streakStart',
    streaktimezoneoffset: 'streakTimezoneOffset',
    streakrestorablebefore: 'restorableBefore',
    streakremainrestorecnt: 'remainRestoreCnt',
    streakactivestart: 'activeStart',
    streakactivebefore: 'activeBefore',
    streakendat: 'endAt',
    streakcmdtype: 'cmdType',
    streakstatusversion: 'statusVersion',
  };
  const extBranches = {
    streakcmd: 'streak-cmd',
    streakvalue: 'streak-value',
    streakdata: 'nested',
    streakinfo: 'nested',
    streakstatus: 'status',
    streakstatusvalue: 'status',
    streakcommandmessage: 'streak-cmd',
    streakmessagecontent: 'status',
    streak: 'nested',
  };
  // Геттеров прототипа SDK нет в Object.keys().
  const sdkBranches = [
    'streakStatus',
    'streak_status',
    'streakStatusValue',
    'streak_status_value',
    'streakMessageContent',
    'streak_message_content',
    'streakCommandMessage',
    'streak_command_message',
    'streakCmd',
    'streak_cmd',
    'streakValue',
    'streak_value',
    'streakData',
    'streak_data',
    'streakInfo',
    'streak_info',
    'streak',
  ];
  const extFieldName = (key) =>
    key
      .slice(Math.max(key.lastIndexOf(':'), key.lastIndexOf('.')) + 1)
      .toLowerCase()
      .replace(/[_-]/g, '');

  const normalizeExt = (obj, keys) => {
    let result = obj;
    for (const key of keys) {
      const normalized = extFieldName(key);
      if (!Object.hasOwn(extFields, normalized)) continue;
      const field = extFields[normalized];
      if (!(field in result)) {
        // У моделей SDK версия и даты могут быть геттерами прототипа.
        if (result === obj) result = Object.create(obj);
        result[field] = obj[key];
      }
    }
    return result;
  };

  const hasStreakCounter = (obj) =>
    obj.streak_counter != null ||
    obj.streakCounter != null ||
    obj.streak_count != null ||
    obj.streakCount != null ||
    obj.streak_days != null ||
    obj.streakDays != null ||
    obj.streak_day != null ||
    obj.streakDay != null ||
    obj.streak_num != null ||
    obj.streakNum != null;

  const hasStreakFields = (obj) =>
    Boolean(
      obj.streak_cmd ||
      obj.streakCmd ||
      obj.streak_value ||
      obj.streakValue ||
      obj.streakCommandMessage ||
      obj.streak_command_message ||
      obj.streakData ||
      obj.streak_data ||
      obj.streakMessageContent ||
      obj.streak_message_content ||
      obj.streakStatus ||
      obj.streak_status ||
      obj.streakStatusValue ||
      obj.streak_status_value ||
      obj.streak_info ||
      obj.streakInfo ||
      obj.streak ||
      hasStreakCounter(obj),
    );

  const eventTime = (obj) =>
    normalizeTsMs(obj?.eventAt) ||
    normalizeTsMs(obj?.createdAt) ||
    normalizeTsMs(obj?.create_time) ||
    normalizeTsMs(obj?.createTime) ||
    normalizeTsMs(obj?.timestamp);

  // У одного и того же события бывает несколько дополняющих друг друга форм.
  // При совпадении версии End важнее активной копии, даже если он короче.
  const latestRecord = (a, b) => {
    if (!a || !b) return a || b;
    if (isStaleStreak(a, b)) return mergeStreakRecord(b, a) || a;
    return mergeStreakRecord(a, b) || a;
  };

  const extractStreakFromObject = (
    root,
    fallbackConvId = '',
    selfUid = '',
    sourceHint = '',
    status,
  ) => {
    const path = new WeakSet();
    // Версию нельзя переносить на другую команду до сравнения всех версий.
    let versioned = null;
    let unversioned = null;
    const accept = (rec, meta) => {
      if (!rec) return;
      if (meta.inactive) rec.active = false;
      rec.eventAt = rec.eventAt || meta.time || 0;
      const version = rec.statusVersion || meta.version;
      if (version) {
        rec.statusVersion = version;
        versioned = latestRecord(versioned, rec);
      } else {
        unversioned = latestRecord(unversioned, rec);
      }
    };

    const visit = (input, parent, kind, depth) => {
      if (
        !input ||
        typeof input !== 'object' ||
        depth > 12 ||
        path.has(input) ||
        isBinaryLike(input) ||
        Array.isArray(input)
      ) {
        return;
      }
      const dict = dictToPlain(input);
      if (!dict) return;
      const keys = Object.keys(dict).filter((key) => /streak/i.test(key) && !ignoreStreakKey(key));
      const obj = normalizeExt(dict, keys);
      if (invalidStreak(obj) || invalidStreak(obj.instance)) return;
      const messages = lastChatMessages(obj);
      const chat = obj.coreInfo || obj.settingInfo || messages.length || Array.isArray(obj.plugin);
      // У сообщения id относится к самому сообщению. У диалога это может быть
      // полный ключ, даже если instance содержит только короткий ID навигации.
      const chatId = chat ? String(obj.id || '').trim() : conversationMapKey(obj.id);
      const id = conversationMapKey(chatId) || conversationHint(obj, parent.id) || chatId;
      if (
        conflictingIds(id, parent.id) ||
        conflictsWithConversation(obj, id) ||
        conflictsWithConversation(obj.instance, id)
      ) {
        return;
      }
      const isCommand = messageType(obj) === 100001;
      const prepared = depth === 0 && status;
      const primary =
        (prepared?.envelope || prepared?.subType || prepared?.declared || hasStatus(obj)) &&
        (prepared || readStatus(obj));
      if (
        (primary?.declared && primary.declared !== 2000) ||
        (primary?.subType && primary.subType !== 2000)
      ) {
        return;
      }
      // Общий объект SDK может встречаться у разных версий. Отсекаем только
      // циклы на текущем пути, не блокируя чтение из соседней обёртки.
      path.add(input);

      const version =
        normalizeStatusVersion(obj.statusVersion ?? obj.status_version) || parent.version;
      const time = (!chat && eventTime(obj)) || parent.time;
      const cmd = obj.cmd_type ?? obj.cmdType;
      const hasValue = obj.streak_value != null || obj.streakValue != null;
      const inactive =
        (kind === 'streak-value' && parent.inactive) ||
        ((kind === 'streak-cmd' || isCommand || hasValue) && obj.active === false);
      const meta = { id, version, time, cmd, inactive };
      const child = (raw, name, context = meta) => {
        if (raw) visit(parseStreakObject(raw), context, name, depth + 1);
      };
      const source = sourceHint || kind;
      const shortEnd =
        (kind === 'streak-cmd' || kind === 'status' || isCommand) &&
        Number(cmd) === 2 &&
        !hasValue &&
        !obj.streak_cmd &&
        !obj.streakCmd;
      if (kind === 'streak-value' || hasStreakCounter(obj) || shortEnd) {
        const cmdType = kind === 'streak-value' ? (parent.cmd ?? cmd) : cmd;
        accept(buildRecord(obj, cmdType, id, source, selfUid), meta);
      }

      // У Android StreakData поле streak само по себе не подтверждает серию.
      if (isCounter(obj.streak)) {
        const type = Number(cmd ?? 3);
        if (
          Array.isArray(obj.users ?? obj.userStreak) ||
          (type === 2 && (obj.convId || obj.conv_id))
        ) {
          const rec = buildRecord(
            { ...dict, streakCounter: obj.streak },
            type,
            id,
            sourceHint || 'streak-data',
            selfUid,
          );
          if (
            rec &&
            (type === 2 ||
              (rec.activeStart &&
                rec.activeStart <= rec.activeBefore &&
                rec.activeBefore < rec.endAt))
          ) {
            rec.statusVersion = normalizeStatusVersion(obj.version);
            accept(rec, meta);
          }
        }
      }

      // До обработки SDK в content_pb лежит весь StatusMessage, после — его части.
      if (primary) {
        const readValue = (raw, context, typed) => {
          if (!raw) return;
          const decoded = decodeStreakStatusValue(raw);
          if (decoded) child(decoded, 'status', context);
          else if (isBinaryLike(raw) || typeof raw === 'string' || Array.isArray(raw)) {
            if (!typed) {
              accept(
                decodeRawStreakPb(raw, context.id, cmd, sourceHint || 'status-pb', selfUid),
                context,
              );
            }
          } else child(raw, 'status', context);
        };
        const envelopes = new Set(
          [
            obj.statusContentPb,
            obj.status_content_pb,
            !isCommand && obj.contentPb,
            !isCommand && obj.content_pb,
          ].filter(Boolean),
        );
        if (!envelopes.size && primary.envelope) envelopes.add(primary.envelope);
        const first = envelopes.values().next().value;
        const values = new Set([obj.statusValue, obj.status_value]);
        // statusValue — отделённое SDK значение первого конверта. Чужой
        // конверт исключает и это значение, но не соседние источники статуса.
        let valueContext = first ? null : meta;
        for (const raw of envelopes) {
          const envelope =
            raw === first ? primary.envelope || raw : decodeStatusMessage(raw) || raw;
          // Если SDK вернул то же значение по ссылке, учитываем его только
          // с версией конверта, даже когда у обёртки другая statusVersion.
          const value = envelope.value || envelope;
          values.delete(value);
          if (
            invalidStreak(envelope) ||
            conflictsWithConversation(envelope, id) ||
            conflictsWithConversation(envelope.instance, id) ||
            (Number(envelope.type) && Number(envelope.type) !== 2000)
          ) {
            continue;
          }
          const context = {
            ...meta,
            id: conversationHint(envelope, id),
            version: normalizeStatusVersion(envelope.version) || version,
            time: eventTime(envelope) || time,
          };
          if (raw === first) valueContext = { ...context, version: version || context.version };
          readValue(value, context, envelope.type);
        }
        if (valueContext) {
          for (const raw of values) readValue(raw, valueContext, primary.subType);
        }
      }
      if (isCommand || (!primary && !messageType(obj))) {
        for (const contentPb of new Set([obj.contentPb, obj.content_pb])) {
          if (!contentPb) continue;
          if (
            typeof contentPb === 'string' ||
            isBinaryLike(contentPb) ||
            Array.isArray(contentPb)
          ) {
            accept(
              decodeRawStreakPb(
                Array.isArray(contentPb) ? toBytes(contentPb) : contentPb,
                id,
                cmd,
                sourceHint || 'cmd-pb',
                selfUid,
                isCommand,
              ),
              meta,
            );
          } else if (isCommand || hasStreakFields(contentPb)) child(contentPb, 'streak-cmd');
        }
      }
      // У обычных сообщений content — пользовательский текст.
      if (isCommand || hasStatus(obj)) child(obj.content, 'json-content');

      // У имён с префиксом и без него могут быть разные версии. Обходим
      // обе ветви, но не повторяем одно значение одного поля в этой обёртке.
      const seen = new Map();
      for (const key of new Set([...sdkBranches, ...keys])) {
        const raw = obj[key];
        if (raw == null) continue;
        const field = extFieldName(key);
        const branch = extBranches[field];
        if (branch && seen.get(raw) === branch) continue;
        if (branch) seen.set(raw, branch);
        if (isBinaryLike(raw) || isPlausibleBase64(raw)) {
          accept(decodeRawStreakPb(raw, id, cmd, sourceHint || 'ext-pb', selfUid), meta);
        } else if (field === 'streakmessagecontent' && Array.isArray(raw)) {
          child(decodeStreakMessageContent(raw), 'status');
        } else if (branch) {
          child(raw, branch);
        } else if (/[:.]/.test(key) && !Object.hasOwn(extFields, field)) {
          child(raw, 'ext');
        }
      }
      if (typeof obj.data === 'object') child(obj.data, 'nested');
      if (kind === 'plugin') child(obj.state, 'plugin-state');
      if (Array.isArray(obj.plugin)) {
        for (const plugin of obj.plugin.slice(0, 16)) child(plugin, 'plugin');
      }
      for (const raw of [
        obj.ext,
        obj.bizExt,
        obj.innerExt,
        obj.bizCorePersistentExtra,
        obj._rawBizCorePersistentExtra,
        obj.bizSettingPersistentExtra,
        obj._rawBizSettingPersistentExtra,
      ]) {
        child(raw, 'ext');
      }
      for (const raw of [obj.coreInfo, obj.settingInfo, obj.instance]) child(raw, 'wrapper');

      // Последнее сообщение — самостоятельное событие, общим остаётся только ID.
      for (const msg of messages) child(msg, 'last-msg', { id });
      path.delete(input);
    };

    visit(root, { id: String(fallbackConvId || '').trim() }, 'obj', 0);
    return latestRecord(unversioned, versioned);
  };

  const addTipShape = (shapes, shape) => {
    const rank = (s) => (/-pb$/.test(s?.kind) ? 0 : 1);
    shapes.push(shape);
    shapes.sort((a, b) => rank(b) - rank(a));
    if (shapes.length > 8) shapes.pop();
  };

  const resolveStreakTier = (rawLevel, rawCounter) => {
    const lvl = Math.max(0, Math.round(Number(rawLevel) || 0));
    const cnt = Math.max(0, Math.round(Number(rawCounter) || 0));
    // TikTok в StreakValue.streak_level передаёт пороговые дни (3, 10, 30, 100, 200)
    // либо номер уровня 1..5; при отсутствии уровня определяем ступень по счётчику дней.
    if (lvl >= 200) return 5;
    if (lvl >= 100) return 4;
    if (lvl >= 30) return 3;
    if (lvl >= 10) return 2;
    if (lvl === 3 && cnt > 0 && cnt < 10) return 1;
    if (lvl >= 1 && lvl <= 5) return lvl;
    if (cnt >= 200) return 5;
    if (cnt >= 100) return 4;
    if (cnt >= 30) return 3;
    if (cnt >= 10) return 2;
    return cnt > 0 ? 1 : 0;
  };

  const computeStreakStatus = (record, selfUid = '', nowMs = Date.now()) => {
    if (!record || typeof record !== 'object') {
      return {
        active: false,
        counter: 0,
        level: 0,
        tier: 0,
        bothSentToday: false,
        selfSentToday: false,
        peerSentToday: false,
        atRisk: false,
        restorable: false,
      };
    }

    const rawOffset = Number(record.tzOffset) || 0;
    let offsetMs = 0;
    if (rawOffset !== 0) {
      if (Math.abs(rawOffset) <= 24) offsetMs = rawOffset * 3600000;
      else if (Math.abs(rawOffset) <= 1440) offsetMs = rawOffset * 60000;
      else offsetMs = rawOffset * 1000;
    }

    const dayKey = (tsMs) => Math.floor((tsMs + offsetMs) / 86400000);
    const today = dayKey(nowMs);
    const selfStr = String(selfUid || '').trim();
    const users = Array.isArray(record.users) ? record.users : [];

    let selfSentToday = false;
    let peerSentToday = false;
    let todaySenders = 0;

    for (const u of users) {
      const tsMs = normalizeTsMs(u?.timestamp);
      if (!tsMs || dayKey(tsMs) !== today) continue;
      todaySenders += 1;
      const uidStr = String(u?.uid || '').trim();
      if (selfStr) {
        if (uidStr === selfStr) selfSentToday = true;
        else if (uidStr) peerSentToday = true;
      }
    }

    const bothSentToday = selfStr
      ? selfSentToday && peerSentToday
      : users.length >= 2 && todaySenders >= 2;
    const counter = Math.max(0, Number(record.counter) || 0);
    const level = Math.max(0, Number(record.level) || 0);
    const tier = resolveStreakTier(level, counter);
    const endMs = normalizeTsMs(record.endAt);
    const beforeMs = normalizeTsMs(record.activeBefore);
    const startMs = normalizeTsMs(record.activeStart);
    const active = Boolean(
      record.active &&
      record.cmdType !== 2 &&
      counter > 0 &&
      nowMs >= startMs &&
      (!endMs || nowMs < endMs),
    );
    const restorableMs = normalizeTsMs(record.restorableBefore);
    const ended = record.cmdType === 2 || (endMs > 0 && nowMs >= endMs);
    const restorable =
      ended &&
      counter > 0 &&
      restorableMs > nowMs &&
      (record.remainRestore == null || Number(record.remainRestore) > 0);
    const atRisk =
      endMs && beforeMs
        ? active && nowMs >= beforeMs
        : Boolean(
            active && users.length > 0 && !bothSentToday && (selfStr ? !selfSentToday : true),
          );
    const nextMidnightMs = (today + 1) * 86400000 - offsetMs;
    const hoursLeft = atRisk
      ? Math.max(1, Math.ceil(((endMs || nextMidnightMs) - nowMs) / 3600000))
      : 0;

    return {
      active,
      counter,
      level,
      tier,
      bothSentToday,
      selfSentToday,
      peerSentToday,
      atRisk,
      hoursLeft,
      restorable,
    };
  };

  return {
    liveEventNames,
    decodeStreakUser,
    decodeStreakValue,
    decodeStreakCommandMessage,
    decodeStreakMessageContent,
    decodeStreakStatusValue,
    messageType,
    lastChatMessages,
    ignoreStreakKey,
    isFakeStreak,
    hasStatus,
    readStatus,
    normalizeStatusVersion,
    isStaleStreak,
    mergeStreakRecord,
    sameStreakRecord,
    nextStreakDeadline,
    extractPeerUid,
    conversationHint,
    conversationMapKey,
    hasStreakFields,
    extractStreakFromObject,
    addTipShape,
    resolveStreakTier,
    computeStreakStatus,
  };
}

const codec = createStreakCodec();

function sanitizeSchemaIdentifier(raw) {
  if (typeof raw !== 'string') return '';
  const masked = raw.trim().replace(/\d{4,}/g, '#');
  return /^[a-zA-Z0-9_.:#[\]-]{1,48}$/.test(masked) ? masked : '';
}

function sanitizeKeyList(arr, limit) {
  if (!Array.isArray(arr)) return [];
  return Array.from(new Set(arr.map(sanitizeSchemaIdentifier).filter(Boolean))).slice(0, limit);
}

function sanitizeMmMsgTypeTag(raw) {
  if (typeof raw !== 'string') return '';
  const parts = raw.trim().split(':');
  if (parts.length < 3 || parts.length > 5) return '';
  const nums = [];
  for (let i = 0; i < 3; i += 1) {
    if (!/^-?\d{1,7}$/.test(parts[i])) return '';
    nums.push(parts[i]);
  }
  const rest = [];
  for (let i = 3; i < parts.length; i += 1) {
    if (i === 3 && parts[i] === 'S') {
      rest.push('S');
    } else {
      const cleanScene = sanitizeSchemaIdentifier(parts[i]);
      if (!cleanScene) return '';
      rest.push(cleanScene);
    }
  }
  return [...nums, ...rest].join(':');
}

const liveCounters = [
  'liveSubscriptions',
  'liveEventsSeen',
  'liveIncomingEvents',
  'liveProcessors',
  'liveProcessorFailures',
  'liveProcessorCalls',
  'liveBufferedAtAttach',
  'liveBufferMeasured',
  'liveStatusMessages',
  'liveCursorTypesKnown',
  'liveStatusChain',
  'liveMessagesSeen',
  'livePacketsSeen',
  'liveRecordsAccepted',
  'inboxPages',
  'inboxCommands',
  'inboxComplete',
  'inboxErrors',
];

function summarizeLive(reports) {
  const summary = Object.fromEntries(
    liveCounters.map((key) => [
      key,
      reports.reduce((total, r) => {
        const count = Number(r[key]);
        return Number.isSafeInteger(count) && count > 0 ? total + count : total;
      }, 0),
    ]),
  );
  summary.liveMissingEvents = codec.liveEventNames.filter((name) =>
    reports.some((r) => Array.isArray(r.liveMissingEvents) && r.liveMissingEvents.includes(name)),
  );
  return summary;
}

function summarizeHeader(reports) {
  return Object.fromEntries(
    ['found', 'identified', 'hasRecord', 'badge'].map((key) => [
      key,
      reports.some((r) => r.header?.[key] === true),
    ]),
  );
}

/**
 * Очищает отчёт диагностики от любых персональных данных (UID, ID диалогов,
 * текстов и имён): оставляет только счётчики, флаги и имена ключей.
 */
function sanitizeDiagnosticReport(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const extKeys = Array.isArray(src.streakExtKeys)
    ? Array.from(
        new Set(
          src.streakExtKeys
            .filter((k) => typeof k === 'string' && /streak/i.test(k))
            .map(sanitizeSchemaIdentifier)
            .filter(Boolean),
        ),
      ).slice(0, 30)
    : [];

  const convKeys = sanitizeKeyList(src.convKeys, 64);
  const convExtKeys = sanitizeKeyList(src.convExtKeys, 64);
  const reactConvExtKeys = sanitizeKeyList(src.reactConvExtKeys, 48);
  const imKeys = sanitizeKeyList(src.imKeys, 180);
  const idbNames = sanitizeKeyList(src.idbNames, 12);
  const idbStores = sanitizeKeyList(src.idbStores, 24);
  const mmMsgTypes = Array.isArray(src.mmMsgTypes)
    ? Array.from(new Set(src.mmMsgTypes.map(sanitizeMmMsgTypeTag).filter(Boolean))).slice(0, 32)
    : [];
  const lsKeys = sanitizeKeyList(src.lsKeys, 24);
  const convListSource = sanitizeSchemaIdentifier(String(src.convListSource || 'none')) || 'none';
  const convSampleMeta =
    src.convSampleMeta && typeof src.convSampleMeta === 'object'
      ? {
          ctor: sanitizeSchemaIdentifier(String(src.convSampleMeta.ctor || '')),
          protoKeys: sanitizeKeyList(src.convSampleMeta.protoKeys, 32),
          coreProtoKeys: sanitizeKeyList(src.convSampleMeta.coreProtoKeys, 32),
          settingProtoKeys: sanitizeKeyList(src.convSampleMeta.settingProtoKeys, 32),
          pluginKeys: sanitizeKeyList(src.convSampleMeta.pluginKeys, 48),
          hasId: Boolean(src.convSampleMeta.hasId),
          hasCoreInfo: Boolean(src.convSampleMeta.hasCoreInfo),
          extType: sanitizeSchemaIdentifier(String(src.convSampleMeta.extType || '')),
          zeroType: sanitizeSchemaIdentifier(String(src.convSampleMeta.zeroType || '')),
        }
      : null;
  const statusSubTypes = Array.isArray(src.statusSubTypes)
    ? Array.from(
        new Set(src.statusSubTypes.map((n) => Math.round(Number(n))).filter(Number.isFinite)),
      ).slice(0, 20)
    : [];
  const tipShapes = Array.isArray(src.tipShapes)
    ? src.tipShapes
        .filter((item) => item && typeof item === 'object')
        .slice(0, 8)
        .map((item) => ({
          kind: sanitizeSchemaIdentifier(String(item.kind || '')) || 'unknown',
          type: Math.round(Number(item.type) || 0),
          subType: Math.round(Number(item.subType) || 0),
          statusSubType: Math.round(Number(item.statusSubType) || 0),
          isStatusMsg: Boolean(item.isStatusMsg),
          scene: sanitizeSchemaIdentifier(String(item.scene || '')),
          jsonScene: sanitizeSchemaIdentifier(String(item.jsonScene || '')),
          extKeys: sanitizeKeyList(item.extKeys, 16),
          jsonKeys: sanitizeKeyList(item.jsonKeys, 40),
        }))
    : [];

  const samples = Array.isArray(src.samples)
    ? src.samples.slice(0, 10).map((item) => ({
        convHash: '***',
        counter: Math.max(0, Number(item?.counter) || 0),
        level: Math.max(0, Number(item?.level) || 0),
        active: Boolean(item?.active),
        source: String(item?.source || 'unknown').slice(0, 24),
        usersCount: Math.max(0, Number(item?.usersCount) || 0),
      }))
    : [];

  return {
    framesScanned: Math.max(0, Number(src.framesScanned) || 0),
    framesTimedOut: Math.max(0, Number(src.framesTimedOut) || 0),
    framesFailed: Math.max(0, Number(src.framesFailed) || 0),
    hasBytedIM: Boolean(src.hasBytedIM),
    bytedIMSource: String(src.bytedIMSource || 'none').slice(0, 32),
    convListSource,
    convSampleMeta,
    idbCount: Math.max(0, Number(src.idbCount) || 0),
    idbNames,
    idbStores,
    idbConvCount: Math.max(0, Number(src.idbConvCount) || 0),
    conversationCount: Math.max(0, Number(src.conversationCount) || 0),
    mmMsgCount: Math.max(0, Number(src.mmMsgCount) || 0),
    mmReportedCount: Math.max(0, Number(src.mmReportedCount) || 0),
    mmMsgTypes,
    lsKeys,
    matchedRows: Math.max(0, Number(src.matchedRows) || 0),
    header: summarizeHeader([src]),
    lastError: String(src.lastError || '')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 32),
    imKeys,
    convKeys,
    convExtKeys,
    reactConvExtKeys,
    statusSubTypes,
    streakExtKeys: extKeys,
    streakTipCount: Math.max(0, Number(src.streakTipCount) || 0),
    streakTipChats: Math.max(0, Number(src.streakTipChats) || 0),
    ...summarizeLive([src]),
    extractedCount: Math.max(0, Number(src.extractedCount) || 0),
    freshExtractedCount: Math.max(0, Number(src.freshExtractedCount) || 0),
    staleRejected: Math.max(0, Number(src.staleRejected) || 0),
    idbPending: Boolean(src.idbPending),
    mmPending: Boolean(src.mmPending),
    matchedByConv: Math.max(0, Number(src.matchedByConv) || 0),
    matchedByPeer: Math.max(0, Number(src.matchedByPeer) || 0),
    unmatchedActive: Math.max(0, Number(src.unmatchedActive) || 0),
    cachedCount: Math.max(0, Number(src.cachedCount) || 0),
    activeCount: Math.max(0, Number(src.activeCount) || 0),
    tipShapes,
    samples,
  };
}

module.exports = {
  createStreakCodec,
  summarizeHeader,
  summarizeLive,
  sanitizeDiagnosticReport,
  ...codec,
};
