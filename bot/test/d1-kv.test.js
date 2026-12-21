import test from 'node:test';
import assert from 'node:assert/strict';

import { createD1Kv, withBotStorage } from '../src/d1-kv.js';

function createMockD1() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...params) {
          args = params;
          return stmt;
        },
        async run() {
          if (/^CREATE TABLE/i.test(sql)) {
            return { success: true };
          }
          if (/^INSERT OR IGNORE INTO kv_store/i.test(sql)) {
            const [k, v] = args;
            if (!rows.has(k)) rows.set(k, { k, v, expires_at: null });
            return { success: true };
          }
          if (/^INSERT INTO kv_store/i.test(sql)) {
            if (/VALUES \(\?, NULL, NULL\)/i.test(sql)) {
              const [k] = args;
              rows.set(k, { k, v: null, expires_at: null });
            } else {
              const [k, v, expiresAt] = args;
              rows.set(k, { k, v, expires_at: expiresAt });
            }
            return { success: true };
          }
          throw new Error(`Unexpected SQL run: ${sql}`);
        },
        async first() {
          const [k] = args;
          return rows.get(k) || null;
        },
        async all() {
          if (/WHERE k >= \? AND k < \?/i.test(sql)) {
            const [pref, upper] = args;
            const results = Array.from(rows.values()).filter((r) => r.k >= pref && r.k < upper);
            return { results };
          }
          return { results: Array.from(rows.values()) };
        },
      };
      return stmt;
    },
  };
}

function createLegacyKv(initial = {}) {
  const map = new Map(Object.entries(initial));
  let putCalls = 0;
  return {
    get putCalls() {
      return putCalls;
    },
    async get(key, type) {
      const val = map.get(key);
      if (val === undefined) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put() {
      putCalls += 1;
      throw new Error('KV put() limit exceeded for the day.');
    },
    async delete(key) {
      map.delete(key);
    },
    async list({ prefix = '' } = {}) {
      const keys = Array.from(map.keys())
        .filter((k) => k.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys, list_complete: true };
    },
  };
}

test('createD1Kv writes only to D1, falls back to legacy KV, tombstones deletes, and handles TTL', async () => {
  const db = createMockD1();
  const legacy = createLegacyKv({
    'user:1': JSON.stringify({ id: '1', name: 'LegacyUser' }),
    'user:2': JSON.stringify({ id: '2', name: 'ToDelete' }),
    'other:1': 'skip',
  });
  const kv = createD1Kv(db, legacy);

  // put writes only to D1 (never calls legacy.put)
  await kv.put('user:3', JSON.stringify({ id: '3', name: 'NewUser' }));
  assert.equal(legacy.putCalls, 0);
  assert.deepEqual(await kv.get('user:3', 'json'), { id: '3', name: 'NewUser' });

  // get falls back to legacy KV and lazily backfills into D1
  const u1 = await kv.get('user:1', 'json');
  assert.equal(u1.name, 'LegacyUser');
  assert.equal(db.rows.get('user:1').v, JSON.stringify({ id: '1', name: 'LegacyUser' }));

  // delete tombstones the key so legacy does not resurrect in get or list
  await kv.delete('user:2');
  assert.equal(await kv.get('user:2', 'json'), null);

  // TTL expires cleanly
  await kv.put('user:exp', JSON.stringify({ temp: true }), { expirationTtl: 60 });
  assert.deepEqual(await kv.get('user:exp', 'json'), { temp: true });
  db.rows.get('user:exp').expires_at = Math.floor(Date.now() / 1000) - 5;
  assert.equal(await kv.get('user:exp', 'json'), null);

  // list merges D1 + legacy KV and excludes deleted/expired
  const listed = await kv.list({ prefix: 'user:' });
  assert.deepEqual(
    listed.keys.map((k) => k.name),
    ['user:1', 'user:3'],
  );

  // withBotStorage wraps env idempotently
  const wrapped = withBotStorage({ BOT_DB: db, BOT_KV: legacy });
  assert.equal(wrapped.BOT_KV.__isD1Hybrid, true);
  assert.equal(withBotStorage(wrapped), wrapped);
});
