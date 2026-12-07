'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const logger = require('../logger');

/**
 * Локальный клиент Discord Rich Presence IPC (без сторонних зависимостей).
 *
 * Плагины работают в песочнице без доступа к сокетам, поэтому подключение к
 * локальному IPC-сокету Discord (`discord-ipc-0..9` / `\\.\pipe\discord-ipc-0..9`)
 * живёт здесь, в main-процессе, за разрешением `presence:discord`.
 *
 * Сетевые запросы в интернет не выполняются.
 */

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const MAX_FRAME_BYTES = 1024 * 1024;
const HANDSHAKE_TIMEOUT_MS = 4000;
const REQUEST_TIMEOUT_MS = 5000;

const CLIENT_ID_RE = /^\d{17,22}$/;
const ASSET_KEY_RE = /^[a-zA-Z0-9._-]{1,128}$/;
const ALLOWED_TYPES = new Set([0, 2, 3, 5]);

const slots = new Map();

function cleanText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const clipped = text.slice(0, maxLen).trim();
  if (!clipped) return '';
  // Discord RPC отклоняет строки короче 2 символов в details/state/assets.*_text.
  return clipped.length === 1 ? `${clipped} ` : clipped;
}

function cleanTimestamp(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  const seconds = num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
  return seconds > 0 ? seconds : null;
}

function cleanImage(raw) {
  if (typeof raw !== 'string') return '';
  const value = raw.trim();
  if (!value) return '';
  if (ASSET_KEY_RE.test(value)) return value;
  if (value.length > 512) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:') return parsed.href;
  } catch {
    /* некорректный URL */
  }
  return '';
}

function clipUtf8(str, maxBytes) {
  let out = '';
  let bytes = 0;
  for (const ch of str) {
    const len = Buffer.byteLength(ch, 'utf8');
    if (bytes + len > maxBytes) break;
    out += ch;
    bytes += len;
  }
  return out.trim();
}

function cleanButtons(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rawLabel = typeof item.label === 'string' ? item.label.replace(/\s+/g, ' ').trim() : '';
    const label = clipUtf8(rawLabel, 32);
    const urlRaw = typeof item.url === 'string' ? item.url.trim() : '';
    if (!label || !urlRaw || urlRaw.length > 512) continue;
    try {
      const parsed = new URL(urlRaw);
      if (parsed.protocol !== 'https:') continue;
      out.push({
        label,
        url: parsed.href,
      });
    } catch {
      /* невалидный URL кнопки */
    }
    if (out.length >= 2) break;
  }
  return out;
}

function sanitizeActivity(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : '';
  const validClientId = CLIENT_ID_RE.test(clientId) ? clientId : '';

  const typeNum = Number(input.type);
  const type = Number.isInteger(typeNum) && ALLOWED_TYPES.has(typeNum) ? typeNum : 3;

  const details = cleanText(input.details, 128);
  const state = cleanText(input.state, 128);
  const start = cleanTimestamp(input.startTimestamp);
  let end = cleanTimestamp(input.endTimestamp);
  if (start !== null && end !== null && end < start) end = null;

  const largeImage = cleanImage(input.largeImage ?? input.largeImageKey);
  const largeText = cleanText(input.largeImageText ?? input.largeText, 128);
  const smallImage = cleanImage(input.smallImage ?? input.smallImageKey);
  const smallText = cleanText(input.smallImageText ?? input.smallText, 128);
  const buttons = cleanButtons(input.buttons);

  const activity = { type };
  if (details) activity.details = details;
  if (state) activity.state = state;
  if (start !== null || end !== null) {
    activity.timestamps = {};
    if (start !== null) activity.timestamps.start = start;
    if (end !== null) activity.timestamps.end = end;
  }
  if (largeImage || smallImage || largeText || smallText) {
    activity.assets = {};
    if (largeImage) activity.assets.large_image = largeImage;
    if (largeText && largeImage) activity.assets.large_text = largeText;
    if (smallImage) activity.assets.small_image = smallImage;
    if (smallText && smallImage) activity.assets.small_text = smallText;
    if (!Object.keys(activity.assets).length) delete activity.assets;
  }
  if (buttons.length) activity.buttons = buttons;
  if (input.instance === true) activity.instance = true;

  return { clientId: validClientId, hasRawClientId: Boolean(clientId), activity };
}

function encodeFrame(op, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const packet = Buffer.allocUnsafe(8 + body.length);
  packet.writeUInt32LE(op >>> 0, 0);
  packet.writeUInt32LE(body.length >>> 0, 4);
  body.copy(packet, 8);
  return packet;
}

function candidateSocketPaths(overridePath = process.env.OCTO_DISCORD_IPC_PATH) {
  const override = typeof overridePath === 'string' ? overridePath.trim() : '';
  if (override) return [override];

  const paths = [];
  if (process.platform === 'win32') {
    for (let i = 0; i < 10; i += 1) {
      paths.push(`\\\\.\\pipe\\discord-ipc-${i}`);
    }
    return paths;
  }

  const dirs = [];
  const pushDir = (dir) => {
    if (!dir || typeof dir !== 'string') return;
    const clean = dir.trim();
    if (clean && !dirs.includes(clean)) dirs.push(clean);
  };

  const runtime = process.env.XDG_RUNTIME_DIR;
  if (runtime) {
    pushDir(runtime);
    pushDir(path.join(runtime, 'app', 'com.discordapp.Discord'));
    pushDir(path.join(runtime, 'app', 'com.discordapp.DiscordCanary'));
    pushDir(path.join(runtime, 'app', 'dev.vencord.Vesktop'));
    pushDir(path.join(runtime, 'app', 'org.equicord.Equibop'));
    pushDir(path.join(runtime, 'app', 'dev.vencord.Equibop'));
    pushDir(path.join(runtime, 'snap.discord'));
  }
  if (process.platform === 'linux' && typeof process.getuid === 'function') {
    const uidDir = `/run/user/${process.getuid()}`;
    pushDir(uidDir);
    pushDir(path.join(uidDir, 'app', 'com.discordapp.Discord'));
    pushDir(path.join(uidDir, 'app', 'com.discordapp.DiscordPTB'));
    pushDir(path.join(uidDir, 'app', 'com.discordapp.DiscordCanary'));
    pushDir(path.join(uidDir, 'app', 'dev.vencord.Vesktop'));
    pushDir(path.join(uidDir, 'app', 'org.equicord.Equibop'));
    pushDir(path.join(uidDir, 'app', 'dev.vencord.Equibop'));
    pushDir(path.join(uidDir, 'snap.discord'));
  }
  pushDir(process.env.TMPDIR);
  pushDir(process.env.TMP);
  pushDir(process.env.TEMP);
  pushDir(os.tmpdir());
  pushDir('/tmp');

  for (const dir of dirs) {
    for (let i = 0; i < 10; i += 1) {
      const full = path.join(dir, `discord-ipc-${i}`);
      if (!paths.includes(full)) paths.push(full);
    }
  }
  return paths;
}

function socketExists(targetPath) {
  if (process.platform === 'win32') return true;
  try {
    const stat = fs.lstatSync(targetPath);
    if (!stat.isSocket()) return false;
    if (
      !process.env.OCTO_DISCORD_IPC_PATH &&
      typeof process.getuid === 'function' &&
      stat.uid !== process.getuid()
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getSlot(pluginId) {
  let slot = slots.get(pluginId);
  if (!slot) {
    slot = {
      pluginId,
      generation: 0,
      socket: null,
      connectingSocket: null,
      connected: false,
      connecting: false,
      connectPromise: null,
      clientId: '',
      pipe: '',
      user: null,
      activity: null,
      lastError: '',
      lastUpdatedAt: 0,
      buffer: Buffer.alloc(0),
      pending: new Map(),
    };
    slots.set(pluginId, slot);
  }
  return slot;
}

function failPending(slot, message) {
  for (const [, waiter] of slot.pending) {
    clearTimeout(waiter.timer);
    waiter.reject(new Error(message));
  }
  slot.pending.clear();
}

function destroySocket(slot, reason = '') {
  slot.generation += 1;
  if (slot.connectingSocket) {
    try {
      slot.connectingSocket.removeAllListeners();
      slot.connectingSocket.on('error', () => {});
      slot.connectingSocket.destroy();
    } catch {
      /* ignore */
    }
    slot.connectingSocket = null;
  }
  if (slot.socket) {
    try {
      slot.socket.removeAllListeners();
      slot.socket.on('error', () => {});
      slot.socket.destroy();
    } catch {
      /* сокет уже закрыт */
    }
    slot.socket = null;
  }
  slot.connected = false;
  slot.connecting = false;
  slot.buffer = Buffer.alloc(0);
  if (reason) slot.lastError = reason;
  failPending(slot, reason || 'Соединение с Discord закрыто');
}

function tryConnectSocket(targetPath, clientId, { onSocket } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let buffer = Buffer.alloc(0);
    const socket = net.createConnection(targetPath);
    if (typeof onSocket === 'function') onSocket(socket);

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.removeAllListeners();
        socket.on('error', () => {});
        socket.destroy();
      } catch {
        /* ignore */
      }
      reject(err instanceof Error ? err : new Error(String(err || 'Discord IPC error')));
    };

    const timer = setTimeout(() => {
      fail(new Error('Таймаут рукопожатия Discord IPC'));
    }, HANDSHAKE_TIMEOUT_MS);

    socket.once('error', fail);
    socket.once('close', () => {
      if (!settled) fail(new Error('Discord закрыл IPC-сокет во время подключения'));
    });

    socket.on('data', (chunk) => {
      if (settled) return;
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 8) {
        const op = buffer.readUInt32LE(0);
        const len = buffer.readUInt32LE(4);
        if (len > MAX_FRAME_BYTES) {
          fail(new Error('Слишком большой кадр Discord IPC'));
          return;
        }
        if (buffer.length < 8 + len) return;
        const bodyBuf = buffer.subarray(8, 8 + len);
        buffer = buffer.subarray(8 + len);
        let msg = null;
        try {
          msg = JSON.parse(bodyBuf.toString('utf8'));
        } catch {
          fail(new Error('Некорректный JSON от Discord IPC'));
          return;
        }
        if (op === OP_CLOSE) {
          fail(new Error(msg?.message || 'Discord отклонил подключение'));
          return;
        }
        if (op === OP_FRAME && msg?.evt === 'ERROR') {
          const errMsg = msg?.data?.message || 'Ошибка Discord RPC';
          const error = new Error(errMsg);
          error.rpcCode = msg?.data?.code;
          fail(error);
          return;
        }
        if (op === OP_FRAME && msg?.cmd === 'DISPATCH' && msg?.evt === 'READY') {
          settled = true;
          clearTimeout(timer);
          socket.pause();
          socket.removeAllListeners();
          socket.on('error', () => {});
          const user = msg?.data?.user
            ? {
                id: String(msg.data.user.id || ''),
                username: String(msg.data.user.username || ''),
                globalName: String(msg.data.user.global_name || msg.data.user.username || ''),
              }
            : null;
          resolve({ socket, user, rest: buffer });
          return;
        }
      }
    });

    socket.once('connect', () => {
      try {
        socket.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: clientId }));
      } catch (err) {
        fail(err);
      }
    });
  });
}

function drainSocketBuffer(slot, socket) {
  while (slot.buffer.length >= 8) {
    const op = slot.buffer.readUInt32LE(0);
    const len = slot.buffer.readUInt32LE(4);
    if (len > MAX_FRAME_BYTES) {
      destroySocket(slot, 'Слишком большой кадр Discord IPC');
      return;
    }
    if (slot.buffer.length < 8 + len) return;
    const bodyBuf = slot.buffer.subarray(8, 8 + len);
    slot.buffer = slot.buffer.subarray(8 + len);

    let msg = null;
    try {
      msg = JSON.parse(bodyBuf.toString('utf8'));
    } catch {
      continue;
    }

    if (op === OP_PING) {
      try {
        socket.write(encodeFrame(OP_PONG, msg || {}));
      } catch {
        /* ignore */
      }
      continue;
    }
    if (op === OP_CLOSE) {
      destroySocket(slot, msg?.message || 'Discord закрыл соединение');
      return;
    }
    if (op === OP_FRAME && msg?.nonce && slot.pending.has(msg.nonce)) {
      const waiter = slot.pending.get(msg.nonce);
      slot.pending.delete(msg.nonce);
      clearTimeout(waiter.timer);
      if (msg.evt === 'ERROR') {
        waiter.reject(new Error(msg?.data?.message || 'Ошибка Discord RPC'));
      } else {
        waiter.resolve(msg.data || null);
      }
    }
  }
}

function attachSocketHandlers(slot, socket) {
  socket.removeAllListeners('error');
  socket.on('data', (chunk) => {
    slot.buffer = Buffer.concat([slot.buffer, chunk]);
    drainSocketBuffer(slot, socket);
  });

  socket.on('error', (err) => {
    logger.debug('plugin', 'Discord IPC socket error', {
      pluginId: slot.pluginId,
      error: err?.message,
    });
    destroySocket(slot, err?.message || 'Ошибка сокета Discord');
  });

  socket.on('close', () => {
    if (slot.socket === socket) {
      destroySocket(slot, slot.lastError || '');
    }
  });

  if (slot.buffer.length > 0) {
    drainSocketBuffer(slot, socket);
  }
  if (!socket.destroyed && slot.socket === socket) {
    socket.resume();
  }
}

async function ensureConnected(slot, clientId) {
  if (slot.connected && slot.socket && !slot.socket.destroyed && slot.clientId === clientId) {
    return { ok: true };
  }
  if (slot.connectPromise) {
    if (slot.clientId === clientId) return slot.connectPromise;
    destroySocket(slot, '');
    await slot.connectPromise.catch(() => {});
  }

  if (slot.socket && slot.clientId !== clientId) {
    destroySocket(slot, '');
  }

  const myGen = slot.generation;
  slot.connecting = true;
  slot.clientId = clientId;
  const connectTask = (async () => {
    const candidates = candidateSocketPaths().filter(socketExists);
    let lastErr = null;
    for (const candidate of candidates) {
      if (slot.generation !== myGen || slots.get(slot.pluginId) !== slot) {
        return { ok: false, errorCode: 'CANCELLED', error: 'Подключение отменено' };
      }
      try {
        const { socket, user, rest } = await tryConnectSocket(candidate, clientId, {
          onSocket: (sock) => {
            slot.connectingSocket = sock;
          },
        });
        if (slot.connectingSocket === socket) slot.connectingSocket = null;
        if (slot.generation !== myGen || slots.get(slot.pluginId) !== slot) {
          try {
            socket.removeAllListeners();
            socket.on('error', () => {});
            socket.destroy();
          } catch {
            /* ignore */
          }
          return { ok: false, errorCode: 'CANCELLED', error: 'Подключение отменено' };
        }
        slot.socket = socket;
        slot.buffer = rest;
        slot.connected = true;
        slot.connecting = false;
        slot.pipe = candidate;
        slot.user = user;
        slot.lastError = '';
        attachSocketHandlers(slot, socket);
        logger.info('plugin', 'Discord RPC connected', {
          pluginId: slot.pluginId,
          pipe: path.basename(candidate),
        });
        return { ok: true };
      } catch (err) {
        slot.connectingSocket = null;
        lastErr = err;
        // Неверный Client ID — нет смысла перебирать остальные сокеты.
        if (err?.rpcCode === 4000) break;
      }
    }

    if (slot.generation === myGen) {
      slot.connecting = false;
      slot.connected = false;
    }
    const isClientIdError = lastErr?.rpcCode === 4000;
    const errorCode = isClientIdError ? 'INVALID_CLIENT_ID' : 'DISCORD_NOT_RUNNING';
    const message = isClientIdError
      ? `Неверный Discord Application ID (${lastErr.message})`
      : candidates.length
        ? lastErr?.message || 'Не удалось подключиться к локальному Discord'
        : 'Локальный клиент Discord не найден — запустите десктопный Discord или Vesktop (веб-версия в браузере не создаёт IPC-сокет)';
    if (slot.generation === myGen) slot.lastError = message;
    return { ok: false, errorCode, error: message };
  })().finally(() => {
    if (slot.connectPromise === connectTask) slot.connectPromise = null;
  });

  slot.connectPromise = connectTask;
  return connectTask;
}

function sendFrameCommand(slot, cmd, args) {
  return new Promise((resolve, reject) => {
    if (!slot.connected || !slot.socket || slot.socket.destroyed) {
      reject(new Error('Нет активного подключения к Discord'));
      return;
    }
    const nonce = crypto.randomUUID();
    const timer = setTimeout(() => {
      slot.pending.delete(nonce);
      destroySocket(slot, 'Таймаут ответа Discord IPC');
      reject(new Error('Таймаут ответа Discord IPC'));
    }, REQUEST_TIMEOUT_MS);
    slot.pending.set(nonce, { resolve, reject, timer });

    try {
      slot.socket.write(encodeFrame(OP_FRAME, { cmd, args, nonce }));
    } catch (err) {
      clearTimeout(timer);
      slot.pending.delete(nonce);
      reject(err);
    }
  });
}

function statusSnapshot(slot) {
  return {
    connected: Boolean(slot?.connected),
    connecting: Boolean(slot?.connecting),
    clientId: slot?.clientId || '',
    pipe: slot?.pipe ? path.basename(slot.pipe) : '',
    user: slot?.user ? { ...slot.user } : null,
    lastError: slot?.lastError || '',
    lastUpdatedAt: slot?.lastUpdatedAt || 0,
    activity: slot?.activity ? JSON.parse(JSON.stringify(slot.activity)) : null,
  };
}

async function setActivity(pluginId, rawSpec) {
  const slot = getSlot(pluginId);
  const { clientId, hasRawClientId, activity } = sanitizeActivity(rawSpec);
  if (hasRawClientId && !clientId) {
    slot.lastError = 'Некорректный Discord Application ID (нужны 17–22 цифры)';
    return {
      ok: false,
      errorCode: 'INVALID_CLIENT_ID',
      error: slot.lastError,
      ...statusSnapshot(slot),
    };
  }
  const targetClientId = clientId || slot.clientId;
  if (!targetClientId) {
    slot.lastError = 'Укажите Discord Application ID (clientId)';
    return {
      ok: false,
      errorCode: 'MISSING_CLIENT_ID',
      error: slot.lastError,
      ...statusSnapshot(slot),
    };
  }

  const conn = await ensureConnected(slot, targetClientId);
  if (!conn.ok) {
    return {
      ok: false,
      errorCode: conn.errorCode,
      error: conn.error,
      ...statusSnapshot(slot),
    };
  }

  try {
    await sendFrameCommand(slot, 'SET_ACTIVITY', {
      pid: process.pid,
      activity,
    });
    slot.activity = activity;
    slot.lastError = '';
    slot.lastUpdatedAt = Date.now();
    return { ok: true, ...statusSnapshot(slot) };
  } catch (err) {
    slot.lastError = err?.message || 'Не удалось обновить статус Discord';
    logger.warn('plugin', 'Discord SET_ACTIVITY failed', {
      pluginId,
      error: slot.lastError,
    });
    return {
      ok: false,
      errorCode: 'RPC_ERROR',
      error: slot.lastError,
      ...statusSnapshot(slot),
    };
  }
}

async function clearActivity(pluginId) {
  const slot = slots.get(pluginId);
  if (!slot || !slot.connected) {
    if (slot) slot.activity = null;
    return { ok: true, ...statusSnapshot(slot) };
  }
  try {
    await sendFrameCommand(slot, 'SET_ACTIVITY', {
      pid: process.pid,
      activity: undefined,
    });
    slot.activity = null;
    slot.lastError = '';
    slot.lastUpdatedAt = Date.now();
    return { ok: true, ...statusSnapshot(slot) };
  } catch (err) {
    slot.lastError = err?.message || 'Не удалось очистить статус Discord';
    return {
      ok: false,
      errorCode: 'RPC_ERROR',
      error: slot.lastError,
      ...statusSnapshot(slot),
    };
  }
}

function disconnect(pluginId) {
  const slot = slots.get(pluginId);
  if (!slot) return { ok: true, connected: false };
  const sock = slot.socket;
  if (slot.connected && sock && !sock.destroyed) {
    slot.socket = null;
    try {
      sock.removeAllListeners();
      sock.on('error', () => {});
      sock.end(
        encodeFrame(OP_FRAME, {
          cmd: 'SET_ACTIVITY',
          args: { pid: process.pid, activity: undefined },
          nonce: crypto.randomUUID(),
        }),
      );
      const t = setTimeout(() => {
        try {
          if (!sock.destroyed) sock.destroy();
        } catch {
          /* ignore */
        }
      }, 150);
      if (typeof t.unref === 'function') t.unref();
    } catch {
      try {
        sock.destroy();
      } catch {
        /* ignore */
      }
    }
  }
  destroySocket(slot, '');
  slot.activity = null;
  slot.pipe = '';
  slot.user = null;
  return { ok: true, ...statusSnapshot(slot) };
}

function clearPlugin(pluginId) {
  const res = disconnect(pluginId);
  slots.delete(pluginId);
  return res;
}

function clearAll() {
  for (const id of [...slots.keys()]) {
    clearPlugin(id);
  }
}

function getStatus(pluginId) {
  return statusSnapshot(slots.get(pluginId) || null);
}

module.exports = {
  OP_HANDSHAKE,
  OP_FRAME,
  OP_CLOSE,
  OP_PING,
  OP_PONG,
  encodeFrame,
  candidateSocketPaths,
  sanitizeActivity,
  setActivity,
  clearActivity,
  disconnect,
  clearPlugin,
  clearAll,
  getStatus,
};
