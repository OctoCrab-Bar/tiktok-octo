'use strict';

/**
 * Чистая логика разбора и расчёта огоньков (DM Streaks) без Electron/DOM.
 *
 * `createStreakCodec()` не ссылается на внешние модули, поэтому может как
 * использоваться напрямую в main-процессе и unit-тестах, так и сериализоваться
 * в страницу чата (`chat-enhancements.js`) без дублирования кода.
 */

function createStreakCodec() {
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
          const bin = globalThis.atob(clean);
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
      streakCounter: 0,
      streakTimezone: '',
      restorableBefore: 0,
      remainRestoreCnt: 0,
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

  const buildRecord = (sv, cmdType, fallbackConvId, source, selfUid) => {
    if (!sv || typeof sv !== 'object') return null;
    const conversationId = String(
      sv.conversation_id || sv.conversationId || fallbackConvId || '',
    ).trim();
    const counter = Math.max(
      0,
      Number(
        sv.streak_counter ?? sv.streakCounter ?? sv.counter ?? sv.streak_days ?? sv.streakDays,
      ) || 0,
    );
    const level = Math.max(0, Number(sv.streak_level ?? sv.streakLevel ?? sv.level) || 0);
    const startedAt = Number(sv.streak_start ?? sv.streakStart ?? sv.startedAt) || 0;
    const restorableBefore = Number(sv.restorable_before ?? sv.restorableBefore) || 0;
    const remainRestore = Math.max(
      0,
      Number(sv.remain_restore_cnt ?? sv.remainRestoreCnt ?? sv.remainRestore) || 0,
    );
    const tzOffset =
      Number(sv.streak_timezone_offset ?? sv.streakTimezoneOffset ?? sv.tzOffset) || 0;
    const users = normalizeUsersList(sv.users);
    const cmd = Number(cmdType) || 0;
    const active = cmd !== 2 && counter > 0;
    const peerUid = String(sv.peerUid || extractPeerUid(conversationId, selfUid) || '').trim();

    if (!conversationId && !peerUid) return null;
    if (!active && cmd !== 2 && restorableBefore <= 0) return null;

    return {
      conversationId,
      peerUid,
      counter,
      level,
      startedAt,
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

  const dictEntries = (dict) => {
    if (!dict || typeof dict !== 'object') return [];
    if (typeof dict.entries === 'function' && typeof dict.get === 'function') {
      try {
        return Array.from(dict.entries());
      } catch {
        return [];
      }
    }
    return Object.entries(dict);
  };

  const dictToPlain = (dict) => {
    if (!dict || typeof dict !== 'object') return null;
    if (typeof dict.entries === 'function' && typeof dict.get === 'function') {
      const plain = {};
      for (const [k, v] of dictEntries(dict)) {
        if (typeof k === 'string') plain[k] = v;
      }
      return plain;
    }
    return dict;
  };

  const extractFromExtDict = (dict, fallbackConvId, source, selfUid) => {
    const plain = dictToPlain(dict);
    if (!plain || typeof plain !== 'object') return null;
    const keys = Object.keys(plain).filter((k) => /streak/i.test(k));
    if (!keys.length) return null;

    for (const k of keys) {
      const raw = plain[k];
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const rec = extractStreakFromObject(raw, fallbackConvId, selfUid, source);
        if (rec) return rec;
      } else if (typeof raw === 'string' && raw.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(raw);
          const rec = extractStreakFromObject(parsed, fallbackConvId, selfUid, source);
          if (rec) return rec;
        } catch {
          /* не JSON */
        }
      }
    }

    let counter = 0;
    let level = 0;
    let startedAt = 0;
    let restorableBefore = 0;
    let remainRestore = 0;
    let tzOffset = 0;

    for (const k of keys) {
      const low = k.toLowerCase();
      const val = Number(plain[k]);
      if (!Number.isFinite(val)) continue;
      if (
        low.includes('counter') ||
        low.includes('days') ||
        low === 'streak' ||
        low.endsWith(':streak')
      ) {
        counter = Math.max(counter, Math.round(val));
      } else if (low.includes('level')) {
        level = Math.max(level, Math.round(val));
      } else if (low.includes('start')) {
        startedAt = val;
      } else if (low.includes('restorable')) {
        restorableBefore = val;
      } else if (low.includes('remain_restore')) {
        remainRestore = Math.max(0, Math.round(val));
      } else if (low.includes('timezone_offset')) {
        tzOffset = Math.round(val);
      }
    }

    if (counter <= 0 && restorableBefore <= 0) return null;
    return buildRecord(
      {
        conversationId: fallbackConvId,
        streakCounter: counter,
        streakLevel: level,
        streakStart: startedAt,
        restorableBefore,
        remainRestoreCnt: remainRestore,
        streakTimezoneOffset: tzOffset,
      },
      1,
      fallbackConvId,
      source || 'conv-ext',
      selfUid,
    );
  };

  const extractStreakFromObject = (obj, fallbackConvId = '', selfUid = '', sourceHint = '') => {
    if (!obj || typeof obj !== 'object') return null;
    const convId = String(
      obj.conversationId || obj.conversation_id || obj.id || fallbackConvId || '',
    ).trim();

    // 1. Декодированный StreakStatusValue или raw statusContentPb.value.
    const rawStatusValue = obj.statusContentPb?.value || obj.statusValue?.streak_message_content;
    if (obj.statusValue?.streakCommandMessage?.streak_cmd) {
      const cmd = obj.statusValue.streakCommandMessage.streak_cmd;
      const sv = cmd.streak_value || cmd.streakValue;
      const rec = buildRecord(
        sv,
        cmd.cmd_type ?? cmd.cmdType,
        convId,
        sourceHint || 'status',
        selfUid,
      );
      if (rec) return rec;
    }
    if (rawStatusValue) {
      if (obj.statusValue?.streak_message_content) {
        const mc = decodeStreakMessageContent(obj.statusValue.streak_message_content);
        if (mc?.streakCmd) {
          const rec = buildRecord(
            mc.streakCmd.streakValue,
            mc.streakCmd.cmdType,
            convId,
            sourceHint || 'status-mc',
            selfUid,
          );
          if (rec) return rec;
        }
      }
      const svDecoded = decodeStreakStatusValue(rawStatusValue);
      if (svDecoded?.streakCmd) {
        const rec = buildRecord(
          svDecoded.streakCmd.streakValue,
          svDecoded.streakCmd.cmdType,
          convId,
          sourceHint || 'status-pb',
          selfUid,
        );
        if (rec) return rec;
      }
    }

    // 2. MsgTypeStreakCommandMessage / StreakMessageContent / StreakCommandMessage.
    const contentPb = obj.contentPb || obj.content_pb;
    if (contentPb && typeof contentPb === 'object') {
      const cmd = contentPb.streak_cmd || contentPb.streakCmd || contentPb;
      const sv = cmd.streak_value || cmd.streakValue;
      if (sv) {
        const rec = buildRecord(
          sv,
          cmd.cmd_type ?? cmd.cmdType,
          convId,
          sourceHint || 'cmd-pb',
          selfUid,
        );
        if (rec) return rec;
      }
    }

    if (obj.streak_cmd || obj.streakCmd) {
      const cmd = obj.streak_cmd || obj.streakCmd;
      const sv = cmd.streak_value || cmd.streakValue;
      const rec = buildRecord(
        sv,
        cmd.cmd_type ?? cmd.cmdType,
        convId,
        sourceHint || 'streak-cmd',
        selfUid,
      );
      if (rec) return rec;
    }

    if (obj.streak_value || obj.streakValue) {
      const sv = obj.streak_value || obj.streakValue;
      const rec = buildRecord(
        sv,
        obj.cmd_type ?? obj.cmdType,
        convId,
        sourceHint || 'streak-value',
        selfUid,
      );
      if (rec) return rec;
    }

    if (
      obj.streak_counter != null ||
      obj.streakCounter != null ||
      obj.streak_days != null ||
      obj.streakDays != null ||
      (obj.counter != null && obj.level != null)
    ) {
      const rec = buildRecord(
        obj,
        obj.cmd_type ?? obj.cmdType,
        convId,
        sourceHint || 'obj',
        selfUid,
      );
      if (rec) return rec;
    }

    // 3. Вложенные объекты streak / data.
    for (const nested of [obj.streak_info, obj.streakInfo, obj.streak, obj.data]) {
      if (nested && typeof nested === 'object') {
        const rec = extractStreakFromObject(nested, convId, selfUid, sourceHint || 'nested');
        if (rec) return rec;
      }
    }

    // 4. Строковый контент сообщения (JSON).
    if (typeof obj.content === 'string' && /streak/i.test(obj.content)) {
      try {
        const parsed = JSON.parse(obj.content);
        const rec = extractStreakFromObject(parsed, convId, selfUid, sourceHint || 'json-content');
        if (rec) return rec;
      } catch {
        /* не JSON */
      }
    }

    // 5. Словарь ext и persistent extra (coreInfo/settingInfo/conv/message).
    for (const candidate of [
      obj.coreInfo?.ext,
      obj.coreInfo?.innerExt,
      obj.coreInfo?.bizCorePersistentExtra,
      obj.coreInfo?._rawBizCorePersistentExtra,
      obj.settingInfo?.ext,
      obj.settingInfo?.innerExt,
      obj.settingInfo?.bizSettingPersistentExtra,
      obj.settingInfo?._rawBizSettingPersistentExtra,
      obj.ext,
      obj.bizExt,
      obj,
    ]) {
      if (
        typeof candidate === 'string' &&
        candidate.trim().startsWith('{') &&
        /streak/i.test(candidate)
      ) {
        try {
          const parsed = JSON.parse(candidate);
          const rec = extractStreakFromObject(
            parsed,
            convId,
            selfUid,
            sourceHint || 'persistent-extra',
          );
          if (rec) return rec;
        } catch {
          /* не JSON */
        }
      } else if (candidate && typeof candidate === 'object') {
        const rec = extractFromExtDict(candidate, convId, sourceHint || 'ext', selfUid);
        if (rec) return rec;
      }
    }

    if (Array.isArray(obj.plugin)) {
      for (const p of obj.plugin.slice(0, 16)) {
        if (!p || typeof p !== 'object') continue;
        for (const sub of [p.streak_info, p.streakInfo, p.streak, p.state, p.data, p]) {
          if (!sub || typeof sub !== 'object') continue;
          if (
            sub.streak_counter != null ||
            sub.streakCounter != null ||
            sub.streak_days != null ||
            sub.streakDays != null
          ) {
            const rec = buildRecord(
              sub,
              sub.cmd_type ?? sub.cmdType ?? 3,
              convId,
              sourceHint || 'plugin',
              selfUid,
            );
            if (rec) return rec;
          }
        }
        for (const dict of [p.ext, p.bizExt, p.innerExt, p]) {
          if (dict && typeof dict === 'object') {
            const rec = extractFromExtDict(dict, convId, sourceHint || 'plugin-ext', selfUid);
            if (rec) return rec;
          }
        }
      }
    }

    // 6. Последнее сообщение диалога, если передан сам объект conversation.
    const lastMsg = obj.lastMessage || obj.last_message;
    if (lastMsg && typeof lastMsg === 'object') {
      const rec = extractStreakFromObject(lastMsg, convId, selfUid, sourceHint || 'last-msg');
      if (rec) return rec;
    }

    return null;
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
    const active = Boolean(record.active && record.cmdType !== 2 && counter > 0);
    const restorableMs = normalizeTsMs(record.restorableBefore);
    const restorable = restorableMs > nowMs && ((Number(record.remainRestore) || 0) > 0 || !active);
    const atRisk = Boolean(
      active && users.length > 0 && !bothSentToday && (selfStr ? !selfSentToday : true),
    );

    return {
      active,
      counter,
      level,
      tier,
      bothSentToday,
      selfSentToday,
      peerSentToday,
      atRisk,
      restorable,
    };
  };

  return {
    decodeStreakUser,
    decodeStreakValue,
    decodeStreakCommandMessage,
    decodeStreakMessageContent,
    decodeStreakStatusValue,
    extractPeerUid,
    extractStreakFromObject,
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
    livePacketsSeen: Math.max(0, Number(src.livePacketsSeen) || 0),
    extractedCount: Math.max(0, Number(src.extractedCount) || 0),
    cachedCount: Math.max(0, Number(src.cachedCount) || 0),
    activeCount: Math.max(0, Number(src.activeCount) || 0),
    tipShapes,
    samples,
  };
}

module.exports = {
  createStreakCodec,
  sanitizeDiagnosticReport,
  ...codec,
};
