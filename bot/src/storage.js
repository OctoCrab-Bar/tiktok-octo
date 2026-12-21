const VALID_OS = ['windows', 'linux', 'macos'];

export const OS_LABELS = {
  windows: 'Windows',
  linux: 'Linux',
  macos: 'macOS',
};

export async function bindTelegramUsername(kv, username, userId) {
  if (!username || !userId) return;
  await kv.put(`tg_user:${String(username).replace(/^@+/, '').toLowerCase()}`, String(userId));
}

export async function unbindTelegramUsername(kv, username) {
  if (!username) return;
  await kv.delete(`tg_user:${String(username).replace(/^@+/, '').toLowerCase()}`);
}

export async function findUserIdByTelegramUsername(kv, username) {
  if (!username) return null;
  const clean = String(username).trim().replace(/^@+/, '').toLowerCase();
  if (!clean) return null;
  return kv.get(`tg_user:${clean}`);
}

export async function getUser(kv, userId, tgUser = null) {
  const key = `user:${userId}`;
  const existing = await kv.get(key, 'json');
  const now = Date.now();

  if (existing) {
    let changed = false;
    let prevUsername = existing.username;
    if (tgUser) {
      const nextUsername =
        tgUser.username !== undefined ? tgUser.username || null : existing.username;
      if (tgUser.username !== undefined && existing.username !== nextUsername) {
        existing.username = nextUsername;
        changed = true;
      }
      if (tgUser.first_name && existing.firstName !== tgUser.first_name) {
        existing.firstName = tgUser.first_name;
        changed = true;
      }
    }
    if (changed) {
      if (prevUsername && prevUsername !== existing.username) {
        await unbindTelegramUsername(kv, prevUsername);
      }
      if (existing.username) {
        await bindTelegramUsername(kv, existing.username, existing.id);
      }
      existing.updatedAt = now;
      await kv.put(key, JSON.stringify(existing));
    }
    return existing;
  }

  const created = {
    id: String(userId),
    username: tgUser?.username || null,
    firstName: tgUser?.first_name || 'Пользователь',
    badge: 'Пользователь',
    tiktok: null,
    notifyOs: [],
    state: null,
    activeTicketId: null,
    replyTargetTicketId: null,
    orderIds: [],
    draftOrder: null,
    createdAt: now,
    updatedAt: now,
  };
  await kv.put(key, JSON.stringify(created));
  if (created.username) {
    await bindTelegramUsername(kv, created.username, created.id);
  }
  return created;
}

export async function saveUser(kv, user) {
  user.updatedAt = Date.now();
  await kv.put(`user:${user.id}`, JSON.stringify(user));
  if (user.username) {
    await bindTelegramUsername(kv, user.username, user.id);
  }
  return user;
}

function normalizeTikTokKey(handle) {
  return String(handle || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export async function bindTikTokHandleOwner(kv, handle, userId) {
  const clean = normalizeTikTokKey(handle);
  if (!clean || !userId) return;
  await kv.put(`tt_owner:${clean}`, String(userId));
}

export async function unbindTikTokHandleOwner(kv, handle, expectedUserId = null) {
  const clean = normalizeTikTokKey(handle);
  if (!clean) return;
  const key = `tt_owner:${clean}`;
  if (expectedUserId !== null && expectedUserId !== undefined) {
    const current = await kv.get(key);
    if (!current || String(current) !== String(expectedUserId)) return;
  }
  await kv.delete(key);
}

export async function findUserIdByTikTokHandle(kv, handle) {
  const clean = normalizeTikTokKey(handle);
  if (!clean) return null;
  const ownerId = await kv.get(`tt_owner:${clean}`);
  if (!ownerId) return null;
  const owner = await kv.get(`user:${ownerId}`, 'json');
  if (!owner?.tiktok?.verified || normalizeTikTokKey(owner.tiktok.handle) !== clean) {
    return null;
  }
  return String(ownerId);
}

export async function toggleNotifyOs(kv, user, os) {
  if (!VALID_OS.includes(os)) return user;
  const current = new Set(Array.isArray(user.notifyOs) ? user.notifyOs : []);
  if (current.has(os)) {
    current.delete(os);
    await kv.delete(`notify:${os}:${user.id}`);
  } else {
    current.add(os);
    await kv.put(`notify:${os}:${user.id}`, '1');
  }
  user.notifyOs = VALID_OS.filter((item) => current.has(item));
  return saveUser(kv, user);
}

export async function listSubscribersForOs(kv, os) {
  const prefix = `notify:${os}:`;
  const ids = [];
  let cursor;
  do {
    const res = await kv.list({ prefix, cursor });
    for (const k of res.keys) {
      ids.push(k.name.slice(prefix.length));
    }
    cursor = res.list_complete ? undefined : res.cursor;
  } while (cursor);
  return ids;
}

export async function listAllUserIds(kv) {
  const prefix = 'user:';
  const ids = [];
  let cursor;
  do {
    const res = await kv.list({ prefix, cursor });
    for (const k of res.keys) {
      ids.push(k.name.slice(prefix.length));
    }
    cursor = res.list_complete ? undefined : res.cursor;
  } while (cursor);
  return ids;
}

export async function nextTicketId(kv) {
  const raw = await kv.get('meta:ticket_seq');
  const next = (Number.parseInt(raw || '0', 10) || 0) + 1;
  await kv.put('meta:ticket_seq', String(next));
  return next;
}

export async function createTicket(kv, user, textPreview) {
  const id = await nextTicketId(kv);
  const now = Date.now();
  const ticket = {
    id,
    userId: String(user.id),
    username: user.username || null,
    firstName: user.firstName || 'Пользователь',
    status: 'open',
    preview: textPreview || '[медиа]',
    assignedTo: null,
    messagesCount: 1,
    createdAt: now,
    updatedAt: now,
    closedAt: null,
  };
  await kv.put(`ticket:${id}`, JSON.stringify(ticket));
  return ticket;
}

export async function getTicket(kv, ticketId) {
  return kv.get(`ticket:${ticketId}`, 'json');
}

export async function saveTicket(kv, ticket) {
  ticket.updatedAt = Date.now();
  await kv.put(`ticket:${ticket.id}`, JSON.stringify(ticket));
  return ticket;
}

export async function listOpenTickets(kv, options = 15) {
  const opts = typeof options === 'number' ? { limit: options } : options || {};
  const { limit = 50, filter = 'all', assigneeId = null } = opts;

  const keys = [];
  let cursor;
  do {
    const res = await kv.list({ prefix: 'ticket:', cursor });
    keys.push(...res.keys.map((k) => k.name));
    cursor = res.list_complete ? undefined : res.cursor;
  } while (cursor);

  const tickets = await Promise.all(keys.map((k) => kv.get(k, 'json')));
  return tickets
    .filter((t) => {
      if (!t || t.status !== 'open') return false;
      if (filter === 'unassigned') return !t.assignedTo?.userId;
      if (filter === 'mine' && assigneeId)
        return String(t.assignedTo?.userId) === String(assigneeId);
      return true;
    })
    .sort((a, b) => b.id - a.id)
    .slice(0, limit);
}

export async function bindAdminMessage(kv, messageId, ticketId, chatId = null) {
  if (!messageId) return;
  const ttl = { expirationTtl: 60 * 60 * 24 * 30 };
  const writes = [kv.put(`admin_msg:${messageId}`, String(ticketId), ttl)];
  if (chatId !== null && chatId !== undefined) {
    writes.push(kv.put(`admin_msg:${chatId}:${messageId}`, String(ticketId), ttl));
  }
  await Promise.all(writes);
}

export async function getTicketIdByAdminMessage(kv, messageId, chatId = null) {
  if (!messageId) return null;
  if (chatId !== null && chatId !== undefined) {
    const scoped = await kv.get(`admin_msg:${chatId}:${messageId}`);
    if (scoped) return Number.parseInt(scoped, 10);
  }
  const val = await kv.get(`admin_msg:${messageId}`);
  return val ? Number.parseInt(val, 10) : null;
}

export async function saveVerifyRequest(kv, req) {
  if (!req?.userId) return null;
  const next = {
    ...req,
    userId: String(req.userId),
    updatedAt: Date.now(),
  };
  await kv.put(`verify_req:${next.userId}`, JSON.stringify(next));
  return next;
}

export async function getVerifyRequest(kv, userId) {
  if (!userId) return null;
  return kv.get(`verify_req:${userId}`, 'json');
}

export async function deleteVerifyRequest(kv, userId) {
  if (!userId) return;
  await kv.delete(`verify_req:${userId}`);
}

export async function listPendingVerifyRequests(kv, limit = 20) {
  const keys = [];
  let cursor;
  do {
    const res = await kv.list({ prefix: 'verify_req:', cursor });
    keys.push(...res.keys.map((k) => k.name));
    cursor = res.list_complete ? undefined : res.cursor;
  } while (cursor);

  const items = await Promise.all(keys.map((k) => kv.get(k, 'json')));
  return items
    .filter(Boolean)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, limit);
}

export async function listAllKeys(kv, prefix) {
  const names = [];
  let cursor;
  do {
    const res = await kv.list({ prefix, cursor });
    for (const k of res.keys) names.push(k.name);
    cursor = res.list_complete ? undefined : res.cursor;
  } while (cursor);
  return names;
}

export async function getStats(kv) {
  const [users, winSubs, linSubs, macSubs, ticketSeq, verifyKeys, orderKeys, orderSeq, starsTotal] =
    await Promise.all([
      listAllUserIds(kv),
      listSubscribersForOs(kv, 'windows'),
      listSubscribersForOs(kv, 'linux'),
      listSubscribersForOs(kv, 'macos'),
      kv.get('meta:ticket_seq'),
      listAllKeys(kv, 'verify_req:'),
      listAllKeys(kv, 'order:'),
      kv.get('meta:order_seq'),
      kv.get('meta:stars_total'),
    ]);

  let pendingOrders = 0;
  if (orderKeys.length > 0) {
    const orders = await Promise.all(orderKeys.map((k) => kv.get(k, 'json')));
    pendingOrders = orders.filter((o) => o && o.status === 'pending_review').length;
  }

  return {
    totalUsers: users.length,
    totalTickets: Number.parseInt(ticketSeq || '0', 10) || 0,
    pendingVerifications: verifyKeys.length,
    pendingOrders,
    totalOrders: Number.parseInt(orderSeq || '0', 10) || 0,
    totalStars: Number.parseInt(starsTotal || '0', 10) || 0,
    subscribers: {
      windows: winSubs.length,
      linux: linSubs.length,
      macos: macSubs.length,
    },
  };
}
