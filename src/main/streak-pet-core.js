'use strict';

/**
 * Чистый разбор состояния Серийчика без Electron и DOM.
 *
 * Структуры и номера полей взяты из TikTok Android 46.0.1:
 * StreakPetCommandMessage, StreakPetValue, StreakPetStatus и Tasks.
 * Модуль не имеет внешних зависимостей и может быть сериализован в
 * изолированный скрипт страницы чата.
 */
function createStreakPetCodec() {
  const textDecoder =
    typeof globalThis.TextDecoder === 'function' ? new globalThis.TextDecoder('utf-8') : null;
  const MAX_BYTES = 64 * 1024;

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
      if (typeof globalThis.atob === 'function') {
        try {
          let b64 = clean.replace(/-/g, '+').replace(/_/g, '/');
          while (b64.length % 4 !== 0) b64 += '=';
          const bin = globalThis.atob(b64);
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
          return out;
        } catch {
          return null;
        }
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

  const readSlice = (buf, state) => {
    const len = Number(readVarint(buf, state));
    if (len < 0 || state.pos + len > buf.length) throw new Error('truncated bytes');
    const slice = buf.subarray(state.pos, state.pos + len);
    state.pos += len;
    return slice;
  };

  const skipField = (buf, state, wire) => {
    if (wire === 0) readVarint(buf, state);
    else if (wire === 1) {
      state.pos += 8;
      if (state.pos > buf.length) throw new Error('truncated fixed64');
    } else if (wire === 2) readSlice(buf, state);
    else if (wire === 5) {
      state.pos += 4;
      if (state.pos > buf.length) throw new Error('truncated fixed32');
    } else throw new Error(`wire ${wire}`);
  };

  const asInt32 = (v) => Number(BigInt.asIntN(32, v));
  const asInt64Num = (v) => Number(BigInt.asIntN(64, v));
  const asInt64Str = (v) => BigInt.asIntN(64, v).toString();
  const normalizeTs = (raw) => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
  };

  // C1CA0: action_type = 1 (varint). Возвращает тип действия или null.
  const readActionInfo = (input) => {
    const buf = toBytes(input);
    if (!buf?.length || buf.length > MAX_BYTES) return null;
    const state = { pos: 0 };
    let actionType = 0;
    let found = false;
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        if (tag === 8) {
          actionType = asInt32(readVarint(buf, state));
          found = true;
        } else skipField(buf, state, tag & 7);
      }
    } catch {
      return null;
    }
    return found ? actionType : null;
  };

  // C1CA3: action_infos = 1 (повторяющееся C1CA0), data_version = 2 (string).
  const readActionDetail = (input) => {
    const buf = toBytes(input);
    if (!buf?.length || buf.length > MAX_BYTES) return null;
    const state = { pos: 0 };
    const out = { actions: [], dataVersion: '' };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        if (tag === 10) {
          const action = readActionInfo(readSlice(buf, state));
          if (action != null) out.actions.push(action);
        } else if (tag === 18) out.dataVersion = decodeUtf8(readSlice(buf, state));
        else skipField(buf, state, tag & 7);
      }
    } catch {
      return null;
    }
    return out.actions.length || out.dataVersion ? out : null;
  };

  // Обратное совместимое имя для вызывающих код.
  const readActionMessage = readActionDetail;

  // C2244461Ct2 / StreakPetTask: описание, награда, выполнение, тип, порядок, иконка, id.
  const readTask = (input) => {
    const buf = toBytes(input);
    if (!buf?.length || buf.length > MAX_BYTES) return null;
    const state = { pos: 0 };
    const task = {
      taskId: null,
      description: '',
      rewardPoints: null,
      completed: null,
      type: null,
      order: null,
      iconUrl: '',
    };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        if (tag === 10) task.description = decodeUtf8(readSlice(buf, state));
        else if (tag === 16) task.rewardPoints = asInt32(readVarint(buf, state));
        else if (tag === 24) task.completed = readVarint(buf, state) !== 0n;
        else if (tag === 32) task.type = asInt32(readVarint(buf, state));
        else if (tag === 40) task.order = asInt32(readVarint(buf, state));
        else if (tag === 50) task.iconUrl = decodeUtf8(readSlice(buf, state));
        else if (tag === 56) task.taskId = asInt32(readVarint(buf, state));
        else skipField(buf, state, tag & 7);
      }
      const found = task.taskId != null || task.description || task.rewardPoints != null;
      return found ? task : null;
    } catch {
      return null;
    }
  };

  // Map<Integer, Task>: ключ в поле 1 (tag 8), значение в поле 2 (tag 18).
  const readTaskEntry = (entry, tasks) => {
    const nested = { pos: 0 };
    let key = 0;
    let value = null;
    try {
      while (nested.pos < entry.length) {
        const inner = Number(readVarint(entry, nested));
        if (inner === 8) key = asInt32(readVarint(entry, nested));
        else if (inner === 18) value = readTask(readSlice(entry, nested));
        else skipField(entry, nested, inner & 7);
      }
    } catch {
      return;
    }
    if (value) tasks.push({ taskId: key || value.taskId, ...value });
  };

  const readTaskMap = (input) => {
    const buf = toBytes(input);
    if (!buf?.length || buf.length > MAX_BYTES) return [];
    const tasks = [];
    try {
      const peek = { pos: 0 };
      const first = Number(readVarint(buf, peek));
      if (first === 8 || first === 18) {
        // Одно содержимое MapEntry (обычный случай для поля 7).
        readTaskEntry(buf, tasks);
      } else {
        // Несколько обёрнутых записей (tag 10 или tag 58).
        const state = { pos: 0 };
        while (state.pos < buf.length) {
          const tag = Number(readVarint(buf, state));
          if (tag === 10 || tag === 58) readTaskEntry(readSlice(buf, state), tasks);
          else skipField(buf, state, tag & 7);
        }
      }
    } catch {
      return [];
    }
    return tasks;
  };

  // C2239531Cl5 / StreakPetValue. Поле 201 — версия данных.
  const readPetValue = (input) => {
    const buf = toBytes(input);
    if (!buf?.length || buf.length > MAX_BYTES) return null;
    const state = { pos: 0 };
    const value = {
      conversationId: '',
      status: null,
      substatus: null,
      inviterUid: '',
      hatchingTimestamp: 0,
      experiencePoints: null,
      expForLevel: [],
      name: '',
      nameSetterUid: '',
      tasks: [],
      serverDataVersion: '',
      feCommonData: '',
      feExtraData: '',
    };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        if (tag === 10) value.conversationId = decodeUtf8(readSlice(buf, state));
        else if (tag === 16) value.status = asInt32(readVarint(buf, state));
        else if (tag === 24) value.inviterUid = asInt64Str(readVarint(buf, state));
        else if (tag === 32) value.experiencePoints = asInt32(readVarint(buf, state));
        else if (tag === 40) value.expForLevel.push(asInt32(readVarint(buf, state)));
        else if (tag === 50) value.name = decodeUtf8(readSlice(buf, state));
        else if (tag === 72) value.nameSetterUid = asInt64Str(readVarint(buf, state));
        else if (tag === 58) value.tasks.push(...readTaskMap(readSlice(buf, state)));
        else if (tag === 80) value.hatchingTimestamp = asInt64Num(readVarint(buf, state));
        else if (tag === 88) value.substatus = asInt32(readVarint(buf, state));
        else if (tag === 66) value.inviterUid = decodeUtf8(readSlice(buf, state));
        else if (tag === 810) value.feCommonData = decodeUtf8(readSlice(buf, state));
        else if (tag === 818) value.feExtraData = decodeUtf8(readSlice(buf, state));
        else if (tag === 1610) value.serverDataVersion = decodeUtf8(readSlice(buf, state));
        else skipField(buf, state, tag & 7);
      }
      const meaningful =
        value.status != null ||
        value.substatus != null ||
        value.experiencePoints != null ||
        value.expForLevel.length ||
        value.name ||
        value.tasks.length ||
        value.serverDataVersion ||
        value.conversationId;
      return meaningful ? value : null;
    } catch {
      return null;
    }
  };

  // C1CA6 / StreakPetCommandMessage: cmd_type=1, pet_value=2, action_infos=3.
  const readCommand = (input) => {
    const buf = toBytes(input);
    if (!buf?.length || buf.length > MAX_BYTES) return null;
    const state = { pos: 0 };
    const cmd = { cmdType: null, petValue: null, actions: [], dataVersion: '' };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        if (tag === 8) cmd.cmdType = asInt32(readVarint(buf, state));
        else if (tag === 18) cmd.petValue = readPetValue(readSlice(buf, state));
        else if (tag === 26) {
          const detail = readActionDetail(readSlice(buf, state));
          if (detail) {
            cmd.actions.push(...detail.actions);
            cmd.dataVersion = detail.dataVersion;
          }
        } else skipField(buf, state, tag & 7);
      }
      return cmd.cmdType != null || cmd.petValue || cmd.actions.length || cmd.dataVersion
        ? cmd
        : null;
    } catch {
      return null;
    }
  };

  // Четыре упаковки, подтверждённые в Android:
  //   StatusMessage.value = C1CA6 (поле 1) или C1CA9/C2241941Coy (поле 201);
  //   C1CPY.streak_pet_message_content (поле 1) и content_pb (поле 201).
  const COMMAND_TAGS = [1, 201];
  const findCommand = (input) => {
    const buf = toBytes(input);
    if (!buf?.length || buf.length > MAX_BYTES) return null;
    const found = [];
    for (const tag of COMMAND_TAGS) {
      const target = tag === 1 ? 10 : 1610;
      const state = { pos: 0 };
      try {
        while (state.pos < buf.length) {
          const t = Number(readVarint(buf, state));
          if (t === target) {
            const slice = readSlice(buf, state);
            const cmd = readCommand(slice);
            if (cmd) found.push({ ...cmd, packaging: tag });
            const detail = readActionDetail(slice);
            if (detail) {
              found.push({
                ...detail,
                petValue: null,
                cmdType: null,
                packaging: `${tag}-actions`,
              });
            }
          } else skipField(buf, state, t & 7);
        }
      } catch {
        /* continue with the next known packaging */
      }
    }
    if (!found.length) return null;
    found.sort((a, b) => {
      const score = (c) =>
        Number(Boolean(c.petValue)) * 4 +
        Number(Boolean(c.cmdType)) * 2 +
        Number(Boolean(c.dataVersion));
      return score(b) - score(a);
    });
    return found[0];
  };

  // StatusMessage: type=1 (2001), value=3, version=4.
  const readStatusMessage = (input) => {
    const buf = toBytes(input);
    if (!buf?.length || buf.length > MAX_BYTES) return null;
    const state = { pos: 0 };
    const out = { type: null, value: null, version: '' };
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        if (tag === 8) out.type = asInt32(readVarint(buf, state));
        else if (tag === 26) out.value = readSlice(buf, state);
        else if (tag === 32) out.version = asInt64Str(readVarint(buf, state));
        else if (tag === 34) out.version = decodeUtf8(readSlice(buf, state));
        else skipField(buf, state, tag & 7);
      }
      return out.type != null && out.value ? out : null;
    } catch {
      return null;
    }
  };

  // MessageBody: conversation_id=1, message_type=6, create_time=10, content_pb=20.
  const decodeInboxMessage = (input) => {
    const buf = toBytes(input);
    if (!buf?.length || buf.length > MAX_BYTES) return null;
    const state = { pos: 0 };
    const msg = {};
    try {
      while (state.pos < buf.length) {
        const tag = Number(readVarint(buf, state));
        if (tag === 10) msg.conversation_id = decodeUtf8(readSlice(buf, state));
        else if (tag === 48) msg.message_type = asInt32(readVarint(buf, state));
        else if (tag === 80) msg.create_time = asInt64Num(readVarint(buf, state));
        else if (tag === 162) msg.content_pb = readSlice(buf, state);
        else skipField(buf, state, tag & 7);
      }
      return msg;
    } catch {
      return null;
    }
  };

  // Чем больше полей состояния, тем надёжнее запись. Используется как
  // дополнительный критерий при равной или отсутствующей версии.
  const rankPet = (pet) => {
    if (!pet) return 0;
    return (
      Number(pet.experiencePoints != null) * 4 +
      Number(Array.isArray(pet.expForLevel) && pet.expForLevel.length > 0) * 2 +
      Number(Boolean(pet.name)) * 2 +
      Number(Array.isArray(pet.tasks) && pet.tasks.length > 0) * 2 +
      Number(pet.status != null) +
      Number(pet.substatus != null)
    );
  };

  // Сравниваем версии как числа, чтобы "9" не оказалось меньше "10".
  const compareVersion = (a, b) => {
    const va = normalizeVersion(a);
    const vb = normalizeVersion(b);
    if (!va || !vb) return null;
    try {
      const ba = BigInt(va);
      const bb = BigInt(vb);
      return ba < bb ? -1 : ba > bb ? 1 : 0;
    } catch {
      return null;
    }
  };

  // Объединяем состояние питомца с учётом серверной версии. Действия без
  // состояния не заменяют уже известное состояние.
  const mergePetRecord = (prev, next) => {
    if (!next) return prev || null;
    if (!prev) return next;
    // Действие без состояния (например, RefreshStreakInfo) не должно стирать
    // уже известного питомца. Обновляем только служебные поля, чтобы поздние
    // устаревшие события отвергались по версии.
    if (rankPet(next) === 0 && rankPet(prev) > 0) {
      const cmp = compareVersion(next.serverDataVersion, prev.serverDataVersion);
      const refresh = {
        ...prev,
        serverDataVersion: cmp === 1 ? next.serverDataVersion : prev.serverDataVersion,
        eventAt: next.eventAt || prev.eventAt,
        actions: next.actions?.length ? next.actions : prev.actions,
        isRefresh: Boolean(next.isRefresh || prev.isRefresh),
        source: next.source || prev.source,
      };
      return refresh;
    }
    const cmp = compareVersion(next.serverDataVersion, prev.serverDataVersion);
    if (cmp != null && cmp < 0) return prev;
    if (cmp != null && cmp > 0) return next;
    if (cmp === 0) return rankPet(next) > rankPet(prev) ? next : prev;
    // Нет сопоставимых версий (например, запись из уведомления без версии):
    // устаревшее событие не применяем, а новое накладываем полями, чтобы
    // бедная запись не стирала уже известное состояние.
    if (next.eventAt && prev.eventAt && next.eventAt < prev.eventAt) return prev;
    const merged = { ...prev };
    if (next.status != null) merged.status = next.status;
    if (next.substatus != null) merged.substatus = next.substatus;
    if (next.name) merged.name = next.name;
    if (next.experiencePoints != null) merged.experiencePoints = next.experiencePoints;
    if (Array.isArray(next.expForLevel) && next.expForLevel.length) {
      merged.expForLevel = next.expForLevel;
    }
    if (Array.isArray(next.tasks) && next.tasks.length) merged.tasks = next.tasks;
    if (next.serverDataVersion) merged.serverDataVersion = next.serverDataVersion;
    if (next.inviterUid) merged.inviterUid = next.inviterUid;
    if (next.hatchingTimestamp) merged.hatchingTimestamp = next.hatchingTimestamp;
    if (next.outfit && typeof next.outfit === 'object') merged.outfit = next.outfit;
    if (next.levelInfo && Array.isArray(next.levelInfo.levels) && next.levelInfo.levels.length) {
      merged.levelInfo = next.levelInfo;
    }
    merged.level = levelFromPet(merged);
    merged.eventAt = Math.max(next.eventAt || 0, prev.eventAt || 0) || prev.eventAt || next.eventAt;
    merged.source = next.source || prev.source;
    merged.actions = next.actions?.length ? next.actions : prev.actions;
    merged.isRefresh = Boolean(next.isRefresh || prev.isRefresh);
    return merged;
  };

  // Питомец считается удалённым/неактивным по известным статусам.
  const isInactivePet = (pet) => {
    if (!pet) return true;
    return pet.status === 0 || pet.status === 3;
  };

  const levelFromPet = (pet) => {
    if (pet?.experiencePoints == null) return 0;
    const exp = Number(pet?.experiencePoints);
    if (!Number.isFinite(exp)) return 0;
    const levels = Array.isArray(pet?.levelInfo?.levels) ? pet.levelInfo.levels : [];
    if (levels.length) {
      let level = 1;
      for (const entry of levels) {
        const need = Number(entry?.experience);
        const lv = Number(entry?.level);
        if (Number.isFinite(need) && need <= exp && Number.isFinite(lv)) {
          level = Math.max(level, lv);
        }
      }
      return level;
    }
    const thresholds = Array.isArray(pet?.expForLevel) ? pet.expForLevel : [];
    let level = 0;
    for (const threshold of thresholds) {
      if (Number(threshold) <= exp) level += 1;
    }
    return level + 1;
  };

  const normalizeVersion = (raw) => {
    const v = String(raw ?? '').trim();
    return /^\d{1,19}$/.test(v) ? v.replace(/^0+(?=\d)/, '') : '';
  };

  const normalizeLevelInfo = (raw) => {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.levels)) return null;
    const byLevel = new Map();
    for (const entry of raw.levels) {
      const level = Math.trunc(Number(entry?.level));
      const experience = Number(entry?.experience);
      if (!Number.isFinite(level) || level < 1 || level > 99) continue;
      if (!Number.isFinite(experience) || experience < 0) continue;
      const resourceTypes = (Array.isArray(entry?.resourceTypes) ? entry.resourceTypes : [])
        .filter((t) => typeof t === 'string' && t)
        .map((t) => t.slice(0, 24))
        .slice(0, 4);
      byLevel.set(level, { level, experience: Math.trunc(experience), resourceTypes });
      if (byLevel.size >= 16) break;
    }
    if (!byLevel.size) return null;
    return { levels: [...byLevel.values()].sort((a, b) => a.level - b.level) };
  };

  const levelInfoFromApiValue = (pv) => {
    if (!pv || typeof pv !== 'object') return null;
    let common = null;
    if (typeof pv.fe_common_data === 'string') {
      try {
        common = JSON.parse(pv.fe_common_data);
      } catch {
        return null;
      }
    } else if (pv.fe_common_data && typeof pv.fe_common_data === 'object') {
      common = pv.fe_common_data;
    }
    const items = common?.level_info?.level_items;
    if (!Array.isArray(items)) return null;
    return normalizeLevelInfo({
      levels: items.map((it) => ({
        level: it?.level,
        experience: it?.experience,
        resourceTypes: (Array.isArray(it?.resource_items) ? it.resource_items : [])
          .map((r) => r?.resource_type)
          .filter((t) => typeof t === 'string' && t),
      })),
    });
  };

  const normalizePet = (value, meta = {}) => {
    if (!value || typeof value !== 'object') return null;
    const conversationId = String(meta.conversationId || value.conversationId || '')
      .trim()
      .slice(0, 160);
    const name = String(value.name || '').slice(0, 64);
    const status = Number(value.status);
    const exp = value.experiencePoints;
    // Версия состояния питомца (поле 201) авторитетнее версии конверта/действия.
    const version = String(value.serverDataVersion || meta.version || '')
      .trim()
      .slice(0, 64);
    const hasState =
      Number.isFinite(Number(exp)) ||
      value.status != null ||
      value.substatus != null ||
      value.tasks?.length ||
      name ||
      version;
    if (!hasState) return null;
    return {
      conversationId,
      status: Number.isFinite(status) ? status : null,
      substatus: value.substatus == null ? null : Number(value.substatus),
      experiencePoints: exp == null ? null : Number(exp),
      expForLevel: Array.isArray(value.expForLevel)
        ? value.expForLevel
            .map((n) => Number(n))
            .filter(Number.isFinite)
            .slice(0, 40)
        : [],
      level: levelFromPet(value),
      name,
      inviterUid: String(value.inviterUid || '').slice(0, 64),
      hatchingTimestamp: normalizeTs(value.hatchingTimestamp),
      tasks: (Array.isArray(value.tasks) ? value.tasks : []).slice(0, 30).map((task) => ({
        taskId: task.taskId == null ? null : Number(task.taskId),
        description: String(task.description || '').slice(0, 200),
        rewardPoints: task.rewardPoints == null ? null : Number(task.rewardPoints),
        completed: task.completed == null ? null : Boolean(task.completed),
        type: task.type == null ? null : Number(task.type),
        order: task.order == null ? null : Number(task.order),
        iconUrl: '',
      })),
      serverDataVersion: version,
      feCommonData: '',
      feExtraData: '',
      eventAt: normalizeTs(meta.eventAt),
      source: String(meta.source || 'im').slice(0, 32),
      actions: Array.isArray(meta.actions)
        ? meta.actions.filter((n) => Number.isFinite(n)).slice(0, 16)
        : [],
      isRefresh: Boolean(meta.isRefresh),
    };
  };

  // Из StatusMessage извлекаем полезную нагрузку только для подтипа 2001.
  const extractFromObject = (root, fallbackConvId = '', _sourceHint = '') => {
    if (!root || typeof root !== 'object') return null;
    const statusRaw =
      root.statusContentPb ||
      root.status_content_pb ||
      (root.isStatusMsg || Number(root.type) === 50000 ? root.contentPb || root.content_pb : null);
    const status = readStatusMessage(statusRaw);
    const type = Number(status?.type ?? root.statusSubType ?? root.status_sub_type) || 0;
    let payload = null;
    let cmd = null;
    if (status && type === 2001) {
      payload = status.value;
      cmd = findCommand(payload);
    } else {
      // Прямая команда 100002 и содержимое messages_pb содержат C1CA6 напрямую.
      payload = root.contentPb || root.content_pb;
      cmd = findCommand(payload);
    }
    if (!cmd) return null;
    const convId = String(
      root.conversation_id ||
        root.conversationId ||
        root.convId ||
        root.conv_id ||
        fallbackConvId ||
        '',
    ).trim();
    const pet = normalizePet(cmd.petValue, {
      conversationId: convId,
      eventAt: root.create_time || root.createTime || root.eventAt,
      source: _sourceHint,
      actions: cmd.actions,
      version: cmd.dataVersion,
      isRefresh: cmd.actions.includes(1),
    });
    if (!pet) return null;
    if (status && !Number.isFinite(pet.status)) pet.status = 0;
    return pet;
  };

  const PET_SCENE_STATUS = {
    streak_pet_invitation_v2: 1,
    streak_pet_ready: 2,
    streak_pet_rename: 2,
    streak_start_egg_hatched: 2,
  };

  const scenePetName = (content) => {
    let data = content;
    if (typeof data === 'string') {
      if (!data) return '';
      try {
        data = JSON.parse(data);
      } catch {
        return '';
      }
    }
    if (!data || typeof data !== 'object') return '';
    const templates = Array.isArray(data.template) ? data.template : [];
    for (const item of templates) {
      if (!item || typeof item !== 'object') continue;
      const fromExtra = item.extra?.streak_pet_name;
      if (typeof fromExtra === 'string' && fromExtra.trim()) return fromExtra.trim();
      if (typeof item.name === 'string' && item.name.trim()) return item.name.trim();
    }
    return '';
  };

  // Веб-клиент не получает protobuf-команды питомца (100002/2001): вместо них
  // сервер присылает обычные сообщения-уведомления с признаком scene. Из них
  // доступны только статус и имя питомца.
  const extractFromSceneMessage = (root, fallbackConvId = '', sourceHint = '') => {
    if (!root || typeof root !== 'object') return null;
    const inst = root.instance && typeof root.instance === 'object' ? root.instance : root;
    const scene = String(inst.scene || root.scene || '');
    if (!Object.prototype.hasOwnProperty.call(PET_SCENE_STATUS, scene)) return null;
    const convId = String(
      inst.conversation_id ||
        inst.conversationId ||
        root.conversation_id ||
        root.conversationId ||
        root.convId ||
        root.conv_id ||
        fallbackConvId ||
        '',
    ).trim();
    const name = scenePetName(inst.content ?? root.content);
    return normalizePet(
      { status: PET_SCENE_STATUS[scene], name },
      {
        conversationId: convId,
        eventAt: inst.create_time || inst.createTime || root.create_time || root.createTime,
        source: sourceHint || 'scene',
      },
    );
  };

  // Сводка по одежде из fe_common_data.outfit_info (JSON-строка).
  // Только служебные признаки: разблокирован ли гардероб, что надето, сколько вкладок.
  const outfitFromApiValue = (pv) => {
    if (!pv || typeof pv !== 'object' || typeof pv.fe_common_data !== 'string') return null;
    let common = null;
    try {
      common = JSON.parse(pv.fe_common_data);
    } catch {
      return null;
    }
    const info = common && typeof common === 'object' ? common.outfit_info : null;
    if (!info || typeof info !== 'object') return null;
    const unlocked = info.outfit_config?.unlocked === true;
    const equippedRaw = info.current_outfit?.equipped_accessories;
    const equipped = [];
    if (Array.isArray(equippedRaw)) {
      for (const item of equippedRaw) {
        const id = Number(item?.id);
        if (Number.isFinite(id) && id > 0) equipped.push(Math.trunc(id));
        if (equipped.length >= 16) break;
      }
    }
    const tabs = Array.isArray(info.outfit_accessory_tabs) ? info.outfit_accessory_tabs.length : 0;
    if (!unlocked && !equipped.length && !tabs) return null;
    const summary = { unlocked, equipped, tabs };
    const resources = new Map();
    const resourceRaw = info.current_outfit?.accessory_resources;
    if (Array.isArray(resourceRaw)) {
      for (const res of resourceRaw) {
        const rid = Number(res?.id);
        if (Number.isFinite(rid) && rid > 0 && Array.isArray(res.urls)) {
          resources.set(Math.trunc(rid), res.urls);
        }
      }
    }
    const items = [];
    if (Array.isArray(equippedRaw)) {
      for (const item of equippedRaw) {
        const id = Number(item?.id);
        if (!Number.isFinite(id) || id <= 0) continue;
        const urls = resources.get(Math.trunc(id)) || [];
        const panelUrl =
          urls.find((u) => typeof u === 'string' && u.includes('/panel/')) || urls[0] || '';
        items.push({
          id: Math.trunc(id),
          slot: Number(item?.slot) || 0,
          order: Number(item?.order) || 0,
          name: accessoryNameFromPath(panelUrl),
          transform: normalizeAccessoryTransform(item?.transform),
        });
        if (items.length >= 16) break;
      }
    }
    if (items.length) summary.items = items;
    const max = Number(info.outfit_config?.max_outfit_accessories);
    if (Number.isFinite(max) && max > 0) summary.max = Math.trunc(max);
    return summary;
  };

  // Имя питомца: до 20 символов. Возвращает код ошибки для интерфейса.
  const validatePetName = (raw) => {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name) return { ok: false, error: 'empty' };
    if ([...name].length > 20) return { ok: false, error: 'too-long' };
    if (/[\u0000-\u001F\u007F]/.test(name)) return { ok: false, error: 'invalid' };
    return { ok: true, name };
  };

  // Трансформ вещи в панельном формате: все числа — строки.
  const normalizeAccessoryTransform = (raw) => {
    const src = raw && typeof raw === 'object' ? raw : {};
    const pos = Array.isArray(src.position) ? src.position : [];
    const num = (v, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? String(n) : fallback;
    };
    return {
      position: [num(pos[0], '0'), num(pos[1], '0')],
      rotation: num(src.rotation, '0'),
      scale: num(src.scale, '1'),
    };
  };

  // Панель резолвит относительные пути вещей от этой базы
  // (getOutfitResourcePath: baseUrl + cdnOnlyResourceChannel + /outfit/ + path).
  // Публичные фронты CDN нашему региону бакет могут не отдавать — тогда
  // картинка просто не загрузится и плитка покажет подпись с именем вещи.
  const OUTFIT_CDN_BASE = 'https://sf-teko-source.tiktokcdn.com/obj/tiktok-im-cdn-resource/outfit/';
  const resolveOutfitAsset = (value) => {
    if (typeof value !== 'string') return '';
    const path = value.trim().slice(0, 300);
    if (!path || path.includes('..') || /[\u0000-\u0020\u007F]/.test(path)) return '';
    if (path.startsWith('https://')) return path;
    if (path.startsWith('items/')) return OUTFIT_CDN_BASE + path;
    return '';
  };
  // Человеческое имя вещи из имени файла: items/headwear/panel/chef2.png -> chef.
  const accessoryNameFromPath = (path) => {
    if (typeof path !== 'string') return '';
    const file = path.split('/').pop() || '';
    const name = file
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/\d+$/, '')
      .trim();
    return name.slice(0, 48);
  };

  // Одна вещь из каталога GET /pet/accessories в служебную запись.
  const normalizeAccessoryEntry = (entry) => {
    if (!entry || typeof entry !== 'object') return null;
    const id = Number(entry.id);
    if (!Number.isFinite(id) || id <= 0) return null;
    const slotRaw = Number(entry.default_slot ?? entry.slot);
    const slot = Number.isFinite(slotRaw) && slotRaw >= 1 && slotRaw <= 7 ? Math.trunc(slotRaw) : 0;
    const thumbnail = resolveOutfitAsset(entry.thumbnail);
    const rawUrls = entry.resource && Array.isArray(entry.resource.urls) ? entry.resource.urls : [];
    const urls = rawUrls.map(resolveOutfitAsset).filter(Boolean).slice(0, 4);
    return {
      id: Math.trunc(id),
      slot,
      name: accessoryNameFromPath(
        typeof entry.thumbnail === 'string' && entry.thumbnail ? entry.thumbnail : rawUrls[0],
      ),
      thumbnail,
      urls,
      transform: normalizeAccessoryTransform(entry.default_transform),
    };
  };

  // Ответ GET /pet/accessories (верхний уровень): массив групп
  // {accessories:[{tab, accessories:[...]}]} или карта по вкладкам
  // {accessories:{"1":{accessories:[...]}, ...}} / {"1":[...]}.
  const normalizeAccessoriesResponse = (body) => {
    const tabs = [];
    const raw = body && typeof body === 'object' ? body.accessories : null;
    let list = [];
    if (Array.isArray(raw)) {
      list = raw;
    } else if (raw && typeof raw === 'object') {
      list = Object.entries(raw).map(([key, val]) => {
        if (Array.isArray(val)) return { tab: Number(key), accessories: val };
        if (val && typeof val === 'object') {
          return { tab: Number(val.tab ?? key), accessories: val.accessories };
        }
        return { tab: Number(key), accessories: [] };
      });
    }
    for (const group of list) {
      const tab = Number(group?.tab);
      if (!Number.isFinite(tab)) continue;
      const items = [];
      const rawItems = Array.isArray(group?.accessories) ? group.accessories : [];
      for (const entry of rawItems) {
        const normalized = normalizeAccessoryEntry(entry);
        if (normalized) items.push(normalized);
        if (items.length >= 200) break;
      }
      if (items.length) tabs.push({ tab: Math.trunc(tab), items });
      if (tabs.length >= 16) break;
    }
    return tabs;
  };

  // Тело сцены 3 info/update: смена наряда целиком (как Lynx-панель).
  const buildUpdateOutfitBody = (equipped, appearanceLevel) => {
    const level = Number(appearanceLevel);
    const list = Array.isArray(equipped) ? equipped : [];
    const items = [];
    for (const item of list) {
      const id = Number(item?.id);
      if (!Number.isFinite(id) || id <= 0) continue;
      const slot = Number(item?.slot);
      items.push({
        id: Math.trunc(id),
        slot: Number.isFinite(slot) && slot > 0 ? Math.trunc(slot) : 0,
        order: items.length,
        transform: normalizeAccessoryTransform(item?.transform),
      });
      if (items.length >= 16) break;
    }
    return JSON.stringify({
      update_pet_outfit_request: {
        appearance_level: Number.isFinite(level) ? Math.trunc(level) : 0,
        equipped_accessories: items,
      },
    });
  };

  // pet_value из JSON-ответа GET /tiktok/v1/im/streaks/info (snake_case,
  // задания — карта). Приводим к обычной записи питомца.
  const petRecordFromApiValue = (pv, meta = {}) => {
    if (!pv || typeof pv !== 'object') return null;
    const rawTasks = pv.tasks;
    let taskList = [];
    if (Array.isArray(rawTasks)) taskList = rawTasks;
    else if (rawTasks && typeof rawTasks === 'object') taskList = Object.values(rawTasks);
    const pet = normalizePet(
      {
        conversationId: pv.conversation_id || pv.conversationId || meta.conversationId || '',
        status: pv.status,
        substatus: pv.substatus,
        inviterUid: pv.inviter_uid_str || pv.inviter_uid || pv.inviterUid || '',
        experiencePoints: pv.experience_points,
        expForLevel: pv.exp_for_level,
        name: pv.name || '',
        hatchingTimestamp: pv.hatching_timestamp,
        serverDataVersion: pv.server_data_version,
        tasks: taskList.map((t) => ({
          taskId: t.task_id ?? t.taskId,
          description: t.description || '',
          rewardPoints: t.reward_points ?? t.rewardPoints,
          completed: t.completed,
          type: t.type,
          order: t.order,
        })),
      },
      {
        conversationId: meta.conversationId || pv.conversation_id || '',
        eventAt: meta.eventAt,
        source: 'api',
      },
    );
    const outfit = outfitFromApiValue(pv);
    if (outfit && pet) pet.outfit = outfit;
    const levelInfo = levelInfoFromApiValue(pv);
    if (levelInfo && pet) {
      pet.levelInfo = levelInfo;
      pet.level = levelFromPet(pet);
    }
    return pet;
  };

  return {
    readTask,
    readTaskMap,
    readPetValue,
    readActionInfo,
    readActionDetail,
    readActionMessage,
    readStatusMessage,
    decodeInboxMessage,
    findCommand,
    rankPet,
    compareVersion,
    mergePetRecord,
    isInactivePet,
    levelFromPet,
    normalizePet,
    extractFromObject,
    extractFromSceneMessage,
    petRecordFromApiValue,
    outfitFromApiValue,
    normalizeLevelInfo,
    levelInfoFromApiValue,
    validatePetName,
    normalizeAccessoryTransform,
    normalizeAccessoryEntry,
    normalizeAccessoriesResponse,
    buildUpdateOutfitBody,
    normalizeVersion,
  };
}

const petCodec = createStreakPetCodec();

module.exports = {
  createStreakPetCodec,
  ...petCodec,
};
