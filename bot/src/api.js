import {
  getCosmeticsSnapshot,
  getEffectiveUserCosmetics,
  getSubscriptionAccountPayload,
  isUserSubscriber,
  normalizeHandle,
  redeemClientLinkCode,
  resolveClientByToken,
  revokeClientToken,
  updateUserCosmetics,
} from './subscription.js';

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function bearerTokenFromRequest(request) {
  const auth = request.headers.get('Authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}

function randomRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  let out = '';
  for (let i = 0; i < arr.length; i += 1) {
    out += alphabet[arr[i] % alphabet.length];
  }
  return out;
}

function randomSecret() {
  const arr = new Uint8Array(16);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function handleApiRequest(request, env) {
  try {
    return await routeApiRequest(request, env);
  } catch (err) {
    console.error('API error:', err);
    return jsonResponse({ error: 'Internal Server Error' }, 500);
  }
}

async function routeApiRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === 'GET' && path === '/api/cosmetics.json') {
    const snap = await getCosmeticsSnapshot(env.BOT_KV);
    const ifNoneMatch = request.headers.get('If-None-Match');
    if (ifNoneMatch && snap.etag && ifNoneMatch === snap.etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: snap.etag,
          'Cache-Control': 'public, max-age=60',
        },
      });
    }
    return jsonResponse(
      { version: snap.version || 1, updatedAt: snap.updatedAt || 0, users: snap.users || {} },
      200,
      {
        ETag: snap.etag || '"v1"',
        'Cache-Control': 'public, max-age=60',
      },
    );
  }

  if (request.method === 'POST' && path === '/api/link/redeem') {
    const body = await request.json().catch(() => null);
    const res = await redeemClientLinkCode(env.BOT_KV, body?.code, body?.handle);
    if (!res.ok) return jsonResponse({ error: res.error }, res.status || 400);
    return jsonResponse({
      ok: true,
      token: res.token,
      account: res.account,
      cosmetics: res.cosmetics,
    });
  }

  if (request.method === 'POST' && path === '/api/link/revoke') {
    const token = bearerTokenFromRequest(request);
    if (token) await revokeClientToken(env.BOT_KV, token);
    return jsonResponse({ ok: true });
  }

  if (request.method === 'GET' && path === '/api/me') {
    const token = bearerTokenFromRequest(request);
    const resolved = await resolveClientByToken(env.BOT_KV, token);
    if (!resolved) return jsonResponse({ error: 'Unauthorized' }, 401);
    return jsonResponse({
      account: getSubscriptionAccountPayload(resolved.user),
      cosmetics: getEffectiveUserCosmetics(resolved.user),
    });
  }

  if (request.method === 'POST' && path === '/api/me/cosmetics') {
    const token = bearerTokenFromRequest(request);
    const resolved = await resolveClientByToken(env.BOT_KV, token);
    if (!resolved) return jsonResponse({ error: 'Unauthorized' }, 401);

    const body = await request.json().catch(() => null);
    const clientHandle = normalizeHandle(body?.handle || '');
    if (!resolved.handle || !clientHandle || clientHandle !== resolved.handle) {
      return jsonResponse(
        {
          error: resolved.handle
            ? `Подписка привязана к @${resolved.handle}. Войдите в этот аккаунт в клиенте.`
            : 'Сначала подтвердите свой TikTok-аккаунт в боте.',
        },
        403,
      );
    }
    const res = await updateUserCosmetics(env.BOT_KV, resolved.user, body?.cosmetics || body || {});
    if (!res.ok) return jsonResponse({ error: res.error }, res.status || 400);
    return jsonResponse({ ok: true, cosmetics: res.cosmetics });
  }

  if (request.method === 'POST' && path === '/api/watch-party/rooms') {
    const token = bearerTokenFromRequest(request);
    const resolved = await resolveClientByToken(env.BOT_KV, token);
    if (!resolved) return jsonResponse({ error: 'Unauthorized' }, 401);
    if (!isUserSubscriber(resolved.user)) {
      return jsonResponse(
        { error: 'Создание комнаты доступно только с активной подпиской TikTok Octo.' },
        403,
      );
    }
    const body = await request.json().catch(() => null);
    const clientHandle = normalizeHandle(body?.handle || '');
    if (!resolved.handle || !clientHandle || clientHandle !== resolved.handle) {
      return jsonResponse(
        {
          error: resolved.handle
            ? `Подписка привязана к @${resolved.handle}. Войдите в этот аккаунт в клиенте.`
            : 'Сначала подтвердите свой TikTok-аккаунт в боте.',
        },
        403,
      );
    }
    if (!env.WATCH_PARTY_ROOMS) {
      return jsonResponse({ error: 'Watch Party не настроен на сервере.' }, 503);
    }

    const roomCode = randomRoomCode();
    const hostSecret = randomSecret();
    const id = env.WATCH_PARTY_ROOMS.idFromName(roomCode);
    const stub = env.WATCH_PARTY_ROOMS.get(id);
    const initRes = await stub.fetch('https://watch-party/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomCode,
        hostSecret,
        createdBy: resolved.user.id,
        createdAt: Date.now(),
      }),
    });
    if (!initRes.ok) {
      return jsonResponse({ error: 'Не удалось инициализировать комнату.' }, 500);
    }
    return jsonResponse({ ok: true, roomCode, hostSecret });
  }

  const wsMatch = path.match(/^\/api\/watch-party\/rooms\/([A-Za-z0-9]{4,12})\/ws$/);
  if (request.method === 'GET' && wsMatch) {
    if (!env.WATCH_PARTY_ROOMS) {
      return new Response('Watch Party unavailable', { status: 503 });
    }
    const roomCode = wsMatch[1].toUpperCase();
    const id = env.WATCH_PARTY_ROOMS.idFromName(roomCode);
    const stub = env.WATCH_PARTY_ROOMS.get(id);
    return stub.fetch(request);
  }

  return jsonResponse({ error: 'Not Found' }, 404);
}
