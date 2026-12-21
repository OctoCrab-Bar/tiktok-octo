/**
 * Durable Object комнаты совместного просмотра Octo Watch Party.
 *
 * Хранит метаданные комнаты и маршрутизирует WebSocket-сессии ведущего и зрителей.
 */

const ALLOWED_REACTIONS = new Set(['🔥', '😂', '❤️', '😮', '👏', '💀', '✨', '🎉']);
const MAX_CHAT_LEN = 200;
const MAX_NAME_LEN = 32;
const CHAT_RATE_LIMIT_MS = 800;

function sanitizeName(raw) {
  const clean = String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LEN);
  return clean || 'Участник';
}

function sanitizeText(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHAT_LEN);
}

function isAllowedTikTokUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:') {
      const h = parsed.hostname.toLowerCase();
      return h === 'tiktok.com' || h.endsWith('.tiktok.com');
    }
    if (parsed.protocol === 'http:') {
      const h = parsed.hostname.toLowerCase();
      return h === '127.0.0.1' || h === 'localhost';
    }
    return false;
  } catch {
    return false;
  }
}

export class WatchPartyRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.roomCode = '';
    this.hostSecret = '';
    this.createdBy = '';
    this.createdAt = 0;
    this.latestState = null;
    this.sessions = new Map();
    this.seq = 0;
  }

  async ensureLoaded() {
    if (this.hostSecret || !this.state?.storage) return;
    const saved = await this.state.storage.get('meta');
    if (saved && typeof saved === 'object') {
      this.roomCode = saved.roomCode || '';
      this.hostSecret = saved.hostSecret || '';
      this.createdBy = saved.createdBy || '';
      this.createdAt = Number(saved.createdAt) || 0;
    }
  }

  participantList() {
    return Array.from(this.sessions.values()).map((s) => ({
      id: s.id,
      name: s.name,
      handle: s.handle,
      role: s.role,
    }));
  }

  broadcast(payload, exceptSocket = null) {
    const raw = JSON.stringify(payload);
    for (const [sock] of this.sessions.entries()) {
      if (exceptSocket && sock === exceptSocket) continue;
      try {
        sock.send(raw);
      } catch {
        /* сокет закрыт */
      }
    }
  }

  closeAll(reason = 'Ведущий закрыл комнату.') {
    this.broadcast({ type: 'closed', reason });
    for (const sock of Array.from(this.sessions.keys())) {
      try {
        sock.close(1000, reason);
      } catch {
        /* ignore */
      }
      this.sessions.delete(sock);
    }
  }

  async fetch(request) {
    await this.ensureLoaded();
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname.endsWith('/init')) {
      const body = await request.json().catch(() => ({}));
      this.roomCode = String(body.roomCode || '');
      this.hostSecret = String(body.hostSecret || '');
      this.createdBy = String(body.createdBy || '');
      this.createdAt = Number(body.createdAt) || Date.now();
      this.latestState = null;
      if (this.state?.storage) {
        await this.state.storage.put('meta', {
          roomCode: this.roomCode,
          hostSecret: this.hostSecret,
          createdBy: this.createdBy,
          createdAt: this.createdAt,
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const upgrade = request.headers.get('Upgrade') || '';
    if (upgrade.toLowerCase() !== 'websocket') {
      return new Response('Upgrade Required', { status: 426 });
    }

    if (!this.hostSecret) {
      return new Response('Комната не найдена', { status: 404 });
    }

    const role = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
    if (role === 'host') {
      const secret = url.searchParams.get('secret') || '';
      if (!secret || secret !== this.hostSecret) {
        return new Response('Forbidden', { status: 403 });
      }
    }

    const name = sanitizeName(url.searchParams.get('name'));
    const handle = String(url.searchParams.get('handle') || '')
      .trim()
      .replace(/^@+/, '')
      .toLowerCase()
      .slice(0, 64);

    // eslint-disable-next-line no-undef
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.attachSocket(server, { role, name, handle });
    return new Response(null, { status: 101, webSocket: client });
  }

  attachSocket(server, { role, name, handle }) {
    if (typeof server.accept === 'function') server.accept();
    this.seq += 1;
    const session = {
      id: String(this.seq),
      role,
      name,
      handle,
      lastChatAt: 0,
    };
    this.sessions.set(server, session);

    try {
      server.send(
        JSON.stringify({
          type: 'room',
          participants: this.participantList(),
          state: this.latestState,
        }),
      );
    } catch {
      /* ignore */
    }
    this.broadcast({ type: 'participants', participants: this.participantList() }, server);

    server.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event?.data || ''));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'state' && session.role === 'host') {
        if (!isAllowedTikTokUrl(msg.url)) return;
        this.latestState = {
          url: String(msg.url).trim(),
          time: Math.max(0, Number(msg.time) || 0),
          paused: Boolean(msg.paused),
          rate: Number(msg.rate) || 1,
          updatedAt: Number(msg.updatedAt) || Date.now(),
        };
        this.broadcast({ type: 'state', ...this.latestState }, server);
      } else if (msg.type === 'chat') {
        const now = Date.now();
        if (now - session.lastChatAt < CHAT_RATE_LIMIT_MS) return;
        const text = sanitizeText(msg.text);
        if (!text) return;
        session.lastChatAt = now;
        this.broadcast({
          type: 'chat',
          id: `${now}-${session.id}`,
          sender: session.name,
          handle: session.handle,
          text,
          ts: now,
        });
      } else if (msg.type === 'reaction') {
        if (!ALLOWED_REACTIONS.has(msg.emoji)) return;
        this.broadcast({
          type: 'reaction',
          emoji: msg.emoji,
          sender: session.name,
        });
      } else if (msg.type === 'close' && session.role === 'host') {
        this.closeAll('Ведущий закрыл комнату.');
      }
    });

    server.addEventListener('close', () => {
      const removed = this.sessions.get(server);
      this.sessions.delete(server);
      if (removed?.role === 'host') {
        this.closeAll('Ведущий покинул комнату.');
      } else {
        this.broadcast({ type: 'participants', participants: this.participantList() });
      }
    });
  }
}
