/**
 * Гибридный адаптер KV поверх Cloudflare D1 с фолбэком чтения из BOT_KV.
 *
 * Записи идут только в D1 (100 000 бесплатных строк в сутки вместо 1 000 KV put/день),
 * а существующие ключи из BOT_KV прозрачно подтягиваются при чтении и переливаются в D1.
 */

const SCHEMA_SQL =
  'CREATE TABLE IF NOT EXISTS kv_store (k TEXT PRIMARY KEY, v TEXT, expires_at INTEGER)';

let schemaReadyPromise = null;
let schemaReadyDb = null;

function ensureSchema(db) {
  if (!db) return Promise.resolve();
  if (schemaReadyPromise && schemaReadyDb === db) return schemaReadyPromise;
  schemaReadyDb = db;
  schemaReadyPromise = Promise.resolve(db.prepare(SCHEMA_SQL).run()).catch(() => {});
  return schemaReadyPromise;
}

function prefixUpperBound(prefix) {
  if (!prefix) return '';
  const last = prefix.charCodeAt(prefix.length - 1);
  return `${prefix.slice(0, -1)}${String.fromCharCode(last + 1)}`;
}

function parseJsonSafe(raw) {
  if (raw === null || raw === undefined) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function createD1Kv(db, legacyKv = null) {
  if (!db) return legacyKv;

  return {
    __isD1Hybrid: true,

    async get(key, type) {
      const k = String(key);
      await ensureSchema(db);
      const nowSec = Math.floor(Date.now() / 1000);
      const row = await db
        .prepare('SELECT v, expires_at FROM kv_store WHERE k = ?')
        .bind(k)
        .first()
        .catch(() => null);

      if (row) {
        if (row.v === null || row.v === undefined) return null;
        if (
          row.expires_at !== null &&
          row.expires_at !== undefined &&
          Number(row.expires_at) <= nowSec
        ) {
          return null;
        }
        return type === 'json' ? parseJsonSafe(row.v) : row.v;
      }

      if (!legacyKv) return null;
      let legacyRaw = null;
      try {
        legacyRaw = await legacyKv.get(k);
      } catch {
        return null;
      }
      if (legacyRaw === null || legacyRaw === undefined) return null;

      await db
        .prepare('INSERT OR IGNORE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
        .bind(k, String(legacyRaw))
        .run()
        .catch(() => {});

      return type === 'json' ? parseJsonSafe(legacyRaw) : legacyRaw;
    },

    async put(key, value, options = {}) {
      const k = String(key);
      await ensureSchema(db);
      const ttl = Number(options?.expirationTtl);
      const expiresAt =
        Number.isFinite(ttl) && ttl > 0 ? Math.floor(Date.now() / 1000) + Math.floor(ttl) : null;
      await db
        .prepare(
          'INSERT INTO kv_store (k, v, expires_at) VALUES (?, ?, ?) ' +
            'ON CONFLICT(k) DO UPDATE SET v = excluded.v, expires_at = excluded.expires_at',
        )
        .bind(k, String(value), expiresAt)
        .run();
    },

    async delete(key) {
      const k = String(key);
      await ensureSchema(db);
      await db
        .prepare(
          'INSERT INTO kv_store (k, v, expires_at) VALUES (?, NULL, NULL) ' +
            'ON CONFLICT(k) DO UPDATE SET v = NULL, expires_at = NULL',
        )
        .bind(k)
        .run();
    },

    async list({ prefix = '', limit = 1000 } = {}) {
      const pref = String(prefix || '');
      const cap = Math.max(1, Number(limit) || 1000);
      await ensureSchema(db);
      const nowSec = Math.floor(Date.now() / 1000);

      let result;
      if (pref) {
        const upper = prefixUpperBound(pref);
        result = await db
          .prepare('SELECT k, v, expires_at FROM kv_store WHERE k >= ? AND k < ?')
          .bind(pref, upper)
          .all();
      } else {
        result = await db.prepare('SELECT k, v, expires_at FROM kv_store').all();
      }

      const liveKeys = new Set();
      const blockedKeys = new Set();
      for (const row of result?.results || []) {
        const k = String(row.k);
        const expired =
          row.expires_at !== null &&
          row.expires_at !== undefined &&
          Number(row.expires_at) <= nowSec;
        if (row.v === null || row.v === undefined || expired) {
          blockedKeys.add(k);
        } else {
          liveKeys.add(k);
        }
      }

      if (legacyKv && typeof legacyKv.list === 'function') {
        try {
          let cursor;
          do {
            const res = await legacyKv.list(cursor ? { prefix: pref, cursor } : { prefix: pref });
            for (const entry of res?.keys || []) {
              const name = String(entry?.name || '');
              if (name && !blockedKeys.has(name)) {
                liveKeys.add(name);
              }
            }
            cursor = res?.list_complete ? undefined : res?.cursor;
          } while (cursor && liveKeys.size < cap * 2);
        } catch {
          /* legacy KV недоступен или исчерпан */
        }
      }

      const sorted = Array.from(liveKeys).sort().slice(0, cap);
      return {
        keys: sorted.map((name) => ({ name })),
        list_complete: true,
      };
    },
  };
}

export function withBotStorage(env) {
  if (!env || !env.BOT_DB || env.BOT_KV?.__isD1Hybrid) return env;
  return {
    ...env,
    BOT_KV: createD1Kv(env.BOT_DB, env.BOT_KV || null),
  };
}
