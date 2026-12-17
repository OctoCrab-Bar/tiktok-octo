'use strict';

const { clipboard, nativeImage, session } = require('electron');
const { showMessageBox } = require('../dialogs');
const https = require('node:https');
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');
const { ctx, pushState, toast } = require('../app-context');
const { PARTITION } = require('../shared');
const logger = require('../logger');
const dmImageSend = require('../dm-image-send');
const {
  storeCtx,
  MAX_BYTES,
  MIME,
  isSafeStickerUrl,
  itemFile,
  writeIndex,
  syncState,
  extensionOf,
  withTimeout,
} = require('./storage');
const {
  attachCtx,
  framesOf,
  targetWebContents,
  pageLabel,
  writeSendLog,
  SEND_TIMEOUT_MS,
  runSend,
} = require('./attach');

/**
 * Официальные DM-стикеры TikTok: в веб-версии панели стикеров нет (панель
 * эмодзи — только unicode-рекомендации), но мобильные маршруты
 * /tiktok/v1/im/sticker/* (найдены в dex приложения: stickers, suggestion,
 * popular) отвечают main-процессу Octo при куках сессии — тем же путём,
 * что и pet API Серийчика (подписи устройства не требуют). Из страницы
 * движка эти запросы не ходят: куки tiktokv.com там не отправляются.
 */
const STICKER_API_HOST = 'https://api19-normal.tiktokv.com';

const STICKER_API_UA =
  'Dalvik/2.1.0 (Linux; U; Android 13; en_US; Pixel 7 Build/TQ2A.230505.002) com.zhiliaoapp.musically/2024600010';

async function buildStickerCookieHeader() {
  try {
    const ses = session.fromPartition(require('../profiles').activePartition() || PARTITION);
    const list = await ses.cookies.get({});
    const relevant = list.filter(
      (c) => String(c.domain || '').includes('tiktok.com') && c.name && c.value,
    );
    if (!relevant.length) return '';
    return relevant.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return '';
  }
}

async function fetchStickerRaw(url, cookieHeader, options = {}, hops = 0) {
  const single = () =>
    new Promise((resolve) => {
      let settled = false;
      const done = (value) => {
        if (!settled) {
          settled = true;
          resolve(value);
        }
      };
      try {
        const body = options.body ? Buffer.from(options.body) : null;
        const headers = {
          Cookie: cookieHeader,
          'User-Agent': STICKER_API_UA,
          Accept: 'application/json, application/octet-stream',
          ...(options.headers || {}),
        };
        if (body) {
          headers['Content-Type'] = options.contentType || 'application/json';
          headers['Content-Length'] = body.length;
        }
        const req = https.request(
          url,
          { method: options.method || 'GET', headers, timeout: 8000 },
          (res) => {
            const chunks = [];
            let total = 0;
            res.on('data', (chunk) => {
              total += chunk.length;
              if (total > 2 * 1024 * 1024) {
                done(null);
                req.destroy();
                return;
              }
              chunks.push(chunk);
            });
            res.on('error', () => done(null));
            res.on('end', () => {
              let buf = Buffer.concat(chunks);
              if ((res.headers['content-encoding'] || '').includes('gzip') && buf.length) {
                try {
                  buf = zlib.gunzipSync(buf);
                } catch {
                  /* оставляем как есть */
                }
              }
              done({ buf, status: res.statusCode || 0, location: res.headers.location || '' });
            });
          },
        );
        req.on('timeout', () => {
          done(null);
          req.destroy();
        });
        req.on('error', () => done(null));
        if (body) req.write(body);
        req.end();
      } catch {
        done(null);
      }
    });

  const first = await single();
  if (
    first &&
    (first.status === 301 ||
      first.status === 302 ||
      first.status === 307 ||
      first.status === 308) &&
    first.location &&
    hops < 3
  ) {
    let next = '';
    try {
      next = new URL(first.location, url).toString();
    } catch {
      return first;
    }
    try {
      const from = new URL(url);
      const to = new URL(next);
      logger.info('stickers', 'official api redirect', {
        from: `${from.host}${from.pathname}`,
        to: `${to.host}${to.pathname}`,
        status: first.status,
      });
    } catch {
      /* только диагностика */
    }
    const keepBody = first.status === 307 || first.status === 308;
    return fetchStickerRaw(
      next,
      cookieHeader,
      keepBody ? options : { ...options, method: 'GET', body: undefined },
      hops + 1,
    );
  }
  return first;
}

function stickerUrlOf(item) {
  const pick = (obj) => {
    if (!obj || typeof obj !== 'object') return '';
    const list = obj.url_list || obj.urlList;
    if (Array.isArray(list) && typeof list[0] === 'string') return list[0];
    return '';
  };
  return (
    pick(item?.image) ||
    pick(item) ||
    pick(item?.static_url) ||
    pick(item?.animate_url) ||
    pick(item?.thumbnail) ||
    pick(item?.base?.image) ||
    pick(item?.base?.thumbnail) ||
    (typeof item?.url === 'string' ? item.url : '')
  );
}

function collectStickerItems(json) {
  let found = null;
  const visit = (node, depth) => {
    if (found || !node || typeof node !== 'object' || depth > 4) return;
    if (Array.isArray(node)) {
      if (node.length && node.every((entry) => entry && typeof entry === 'object')) {
        found = node;
      }
      return;
    }
    for (const key of ['stickers', 'emoticon_data', 'data', 'result']) {
      if (node[key]) visit(node[key], depth + 1);
      if (found) return;
    }
  };
  visit(json, 0);
  return found || [];
}

/** Подписанные URL картинок из бинарного protobuf-ответа suggestion. */
function extractStickerUrls(buf) {
  const text = buf.toString('latin1');
  const pattern = /https:\/\/[A-Za-z0-9._~:/?#@!$&'*+,;=%-]+/g;
  const seen = new Set();
  const out = [];
  for (const match of text.matchAll(pattern)) {
    const src = match[0].replace(/[*.,;]+$/, '');
    let host = '';
    try {
      host = new URL(src).host.split(':')[0];
    } catch {
      continue;
    }
    const hostOk = (suffix) => host === suffix || host.endsWith('.' + suffix);
    if (!hostOk('ibyteimg.com') && !hostOk('tiktokcdn.com') && !hostOk('tiktokv.com')) continue;
    if (seen.has(src) || !isSafeStickerUrl(src)) continue;
    seen.add(src);
    out.push(src);
    if (out.length >= 60) break;
  }
  return out;
}

// CityHash64 (v1) + hash_uid приложения: CityHash64(utf8(uid)) % (2^63-1).
// Порт верифицированной реализации из jadx-исследования typing_recommendation
// (LX/0rZh.LIZ → LX/0Cmo.LIZJ; константы k0/k1/k2/kMul стандартные).
const CH_MUL = 0x9ddfea08eb382d69n;

const CH_MASK = (1n << 64n) - 1n;

const CH_MOD = 9223372036854775807n;

function chU(x) {
  return x & CH_MASK;
}

function chRotr(x, k) {
  const kk = BigInt(k);
  return chU((x >> kk) | (x << (64n - kk)));
}

function chH16(u, v, mul) {
  let a = chU((u ^ v) * mul);
  a ^= a >> 47n;
  let b = chU((v ^ a) * mul);
  b ^= b >> 47n;
  return chU(b * mul);
}

function chWeak(buf, off, aSeed, bSeed) {
  const w = buf.readBigUInt64LE(off);
  const x = buf.readBigUInt64LE(off + 8);
  const y = buf.readBigUInt64LE(off + 16);
  const z = buf.readBigUInt64LE(off + 24);
  const a = chU(aSeed + w);
  const bb = chU(x + a + y);
  return [chU(bb + z), chU(chRotr(chU(bSeed + a + z), 21) + chRotr(bb, 44) + a)];
}

function cityHash64(buf) {
  const K0 = 0xc3a5c85c97cb3127n;
  const K1 = 0xb492b66fbe98f273n;
  const K2 = 0x9ae16a3b2f90404fn;
  const len = buf.length;
  let result = K2;
  if (len <= 32) {
    if (len <= 16) {
      if (len >= 8) {
        const mul = chU(BigInt(len * 2) + K2);
        const a = chU(buf.readBigUInt64LE(0) + K2);
        const bb = buf.readBigUInt64LE(len - 8);
        const c = chU(chRotr(bb, 37) * mul + a);
        const d = chU((chRotr(a, 25) + bb) * mul);
        const e = chU((c ^ d) * mul);
        const f = chU((e ^ (e >> 47n) ^ d) * mul);
        result = chU((f ^ (f >> 47n)) * mul);
      } else if (len >= 4) {
        const mul = chU(BigInt(len * 2) + K2);
        const a32 = BigInt(buf.readUInt32LE(len - 4));
        const t = chU((((BigInt(buf.readUInt32LE(0)) << 3n) + BigInt(len)) ^ a32) * mul);
        const u = chU((a32 ^ (t ^ (t >> 47n))) * mul);
        result = chU((u ^ (u >> 47n)) * mul);
      } else if (len > 0) {
        const t =
          chU((BigInt(len) + BigInt((buf[len - 1] & 255) << 2)) * K0) ^
          chU((BigInt(buf[0] & 255) + BigInt((buf[len >> 1] & 255) << 8)) * K2);
        result = chU(K2 * (t ^ (t >> 47n)));
      }
    } else {
      const mul = chU(BigInt(len * 2) + K2);
      const a = chU(buf.readBigUInt64LE(0) * K1);
      const b = buf.readBigUInt64LE(8);
      const c = chU(buf.readBigUInt64LE(len - 8) * mul);
      const d = chU(
        chRotr(chU(a + b), 43) + chRotr(c, 30) + chU(buf.readBigUInt64LE(len - 16) * K2),
      );
      const e = chU(a + chRotr(chU(b + K2), 18) + c);
      const f = chU((d ^ e) * mul);
      const g = chU((f ^ (f >> 47n) ^ e) * mul);
      result = chU((g ^ (g >> 47n)) * mul);
    }
  } else if (len <= 64) {
    const mul = chU(BigInt(len * 2) + K2);
    const rev = (x) => {
      const b = Buffer.alloc(8);
      b.writeBigUInt64LE(chU(x), 0);
      return b.readBigUInt64BE(0);
    };
    const s0 = chU(buf.readBigUInt64LE(0) * K2);
    const s1 = buf.readBigUInt64LE(8);
    const s2 = buf.readBigUInt64LE(len - 24);
    const s3 = buf.readBigUInt64LE(len - 32);
    const s4 = chU(buf.readBigUInt64LE(16) * K2);
    const s5 = chU(buf.readBigUInt64LE(24) * 9n);
    const s6 = buf.readBigUInt64LE(len - 8);
    const s7 = chU(buf.readBigUInt64LE(len - 16) * mul);
    const t = chU(s0 + s6);
    const u = chU(chRotr(t, 43) + chU((chRotr(s1, 30) + s2) * 9n));
    const v = chU(chU(t ^ s3) + s5 + 1n);
    const w = chU(rev(chU((u + v) * mul)) + s7);
    const x = chU(s4 + s5);
    const y = chU(chRotr(x, 42) + s2);
    const z = chU(x + s2);
    const inner = chU(chU((y + z) * mul) + chU((rev(chU((v + w) * mul)) + s6) * mul));
    const w2 = chU(chU(z + rev(inner) + s1) * mul + s3 + s7);
    const h = (w2 >> 47n) ^ w2;
    result = chU(h * mul + y);
  } else {
    const v = buf.readBigUInt64LE(len - 40);
    let w = chU(buf.readBigUInt64LE(len - 16) + buf.readBigUInt64LE(len - 56));
    let x = chH16(
      chU(buf.readBigUInt64LE(len - 48) + BigInt(len)),
      buf.readBigUInt64LE(len - 24),
      CH_MUL,
    );
    let y = chWeak(buf, len - 64, BigInt(len), x);
    let z = chWeak(buf, len - 32, chU(w + K1), v);
    let a = chU(v * K1 + buf.readBigUInt64LE(0));
    let i2 = (len - 1) & ~63;
    let i = 0;
    let j = 0n;
    while (true) {
      const b1 = chU(chRotr(chU(a + w + y[0] + buf.readBigUInt64LE(i + 8)), 37) * K1);
      const b2 = chU(chRotr(chU(w + y[1] + buf.readBigUInt64LE(i + 48)), 42) * K1);
      j = z[1] ^ b1;
      w = chU(b2 + y[0] + buf.readBigUInt64LE(i + 40));
      a = chU(chRotr(chU(x + z[0]), 33) * K1);
      y = chWeak(buf, i, chU(y[1] * K1), chU(z[0] + j));
      z = chWeak(buf, i + 32, chU(a + z[1]), chU(w + buf.readBigUInt64LE(i + 16)));
      i += 64;
      i2 -= 64;
      if (i2 === 0) break;
      x = j;
    }
    const x2 = chH16(y[0], z[0], CH_MUL);
    const h = w ^ (w >> 47n);
    result = chH16(chU(x2 + chU(h * K1) + j), chU(chH16(y[1], z[1], CH_MUL) + a), CH_MUL);
  }
  return result;
}

function hashUidOf(uid) {
  if (!uid) return '';
  return (cityHash64(Buffer.from(String(uid), 'utf8')) % CH_MOD).toString();
}

async function searchOfficialStickers(query) {
  const q = String(query || '')
    .trim()
    .slice(0, 80);
  if (!q) return { ok: false, error: 'empty-query', stickers: [], query: q };
  const cookieHeader = await buildStickerCookieHeader();
  if (!cookieHeader) return { ok: false, error: 'no-session', stickers: [], query: q };
  const enc = encodeURIComponent(q);
  // DESKTOP-ONLY: текстовый поиск стикеров DM — typing_recommendation
  // (raw_keyword + is_search; suggestion/ — подбор похожих по sticker_id,
  // не поиск по слову). Штатный путь приложения: сегмент tiktok/v2/ +
  // заголовок x-use-ppe и контекст q42 (чат/регион/сеть/версия/язык).
  // Проба с персонализацией активного диалога из снапшота бриджа
  // (uid/convId в логи не попадают — только флаги наличия контекста).
  let peerUid = '';
  let convId = '';
  let selfUid = '';
  try {
    const snap = require('../chat-bridge').getSnapshot();
    peerUid = String(snap?.activeHeader?.peerUid || '');
    convId = String(snap?.activeConvId || '');
    selfUid = String(snap?.selfUid || '');
  } catch {
    /* без контекста диалога */
  }
  logger.info('stickers', 'official api ctx', {
    hasToUser: Boolean(peerUid),
    hasConv: Boolean(convId),
  });
  const baseParams = `raw_keyword=${enc}&is_search=true&count=30&chat_type=private&input_language=ru&region=ru&network_type=wifi&client_version=2024600010&in_house_tenor=false`;
  const ctxParams = `${baseParams}${peerUid ? `&to_userid=${encodeURIComponent(peerUid)}` : ''}${convId ? `&conversation_id=${encodeURIComponent(convId)}` : ''}`;
  // Полный контекст приложения (jadx-q42): hash_uid/to_userid — CityHash64 % 2^63-1,
  // in_house_tenor=true, scene=chat, device-параметры im-CommonParamInterceptor.
  const hashSelf = hashUidOf(selfUid);
  const hashPeer = hashUidOf(peerUid);
  const fullParams =
    `raw_keyword=${enc}&is_search=true&count=30&chat_type=private&region=ru&network_type=wifi` +
    `&client_version=2024600010&in_house_tenor=true&scene=chat&sa_sticker_ab_version=0` +
    `&device_type=${encodeURIComponent('Google Pixel 7')}&device_platform=${encodeURIComponent('Android 13')}` +
    `&os_language=ru&os_type=Android` +
    `${hashSelf ? `&hash_uid=${hashSelf}` : ''}${hashPeer ? `&to_userid=${hashPeer}` : ''}`;
  // Рабочий контекст (подтверждено живой пробой «cat»: сервер отдал 92 стикера
  // только когда все три AB-поля присутствуют пустыми JSON-объектами; без них —
  // пустой успех code0 без ключа stickers). Точный состав AB-json из приложения
  // не нужен: сервер принимает пустые объекты при полном наборе остальных
  // полей (raw_keyword/is_search/chat_type/input_language/region/network/
  // client_version + to_userid/conversation_id открытого диалога).
  const abParams = `&sticker_ab_json=${encodeURIComponent('{}')}&ab_field_overrides=${encodeURIComponent('{}')}&effect_ab_json=${encodeURIComponent('{}')}`;
  const candidates = [
    {
      tag: 'typing-full',
      headers: { 'x-use-ppe': '1' },
      url: `${STICKER_API_HOST}/tiktok/v2/im/typing_recommendation/?${fullParams}${abParams}`,
    },
    {
      tag: 'typing-ab',
      headers: { 'x-use-ppe': '1' },
      url: `${STICKER_API_HOST}/tiktok/v2/im/typing_recommendation/?${ctxParams}${abParams}`,
    },
  ];
  for (const candidate of candidates) {
    const candidatePath = candidate.url
      .split('?')[0]
      .replace('https://api19-normal.tiktokv.com', '');
    const label = `${candidate.method || 'GET'} ${candidatePath}#${candidate.tag || ''}`;
    const res = await fetchStickerRaw(candidate.url, cookieHeader, candidate);
    if (!res || !res.buf || !res.buf.length) {
      logger.info('stickers', 'official api probe', {
        path: label,
        code: 'empty',
        http: res?.status ?? null,
        count: 0,
        keys: '',
      });
      continue;
    }
    const buf = res.buf;
    let json = null;
    try {
      json = JSON.parse(buf.toString('utf8'));
    } catch {
      json = null;
    }
    if (!json || typeof json !== 'object') {
      // Бинарный protobuf-ответ (suggestion): подписанные URL картинок
      // лежат в payload открытым текстом между служебными полями.
      const urls = extractStickerUrls(buf);
      logger.info('stickers', 'official api probe', {
        path: label,
        code: 'binary',
        http: res.status,
        count: urls.length,
        len: buf.length,
      });
      if (res.status < 200 || res.status >= 300) continue;
      if (urls.length) {
        return {
          ok: true,
          stickers: urls.map((src) => ({ src, alt: '' })),
          query: q,
          querySet: true,
        };
      }
      continue;
    }
    const raw = collectStickerItems(json);
    logger.info('stickers', 'official api probe', {
      path: label,
      code: json.status_code ?? null,
      http: res.status,
      count: raw.length,
      keys: Object.keys(json).slice(0, 8).join(','),
      hit:
        typeof json.hit_sticker_cache === 'string'
          ? json.hit_sticker_cache.slice(0, 30)
          : (json.hit_sticker_cache ?? null),
      extraKeys:
        json.extra && typeof json.extra === 'object'
          ? Object.keys(json.extra).slice(0, 6).join(',')
          : '',
      effects: Array.isArray(json.effects) ? json.effects.length : null,
    });
    if (res.status < 200 || res.status >= 300) continue;
    if (json.status_code !== undefined && json.status_code !== null && json.status_code !== 0) {
      continue;
    }
    if (!raw.length) continue;
    const bySrc = new Map();
    for (const item of raw) {
      const src = stickerUrlOf(item);
      if (!src.startsWith('https://') || !isSafeStickerUrl(src)) continue;
      if (bySrc.has(src)) continue;
      const altRaw = [item?.base?.title, item?.title, item?.name].find(
        (v) => typeof v === 'string' && v,
      );
      const alt = altRaw ? altRaw.slice(0, 80) : '';
      const base = item?.base && typeof item.base === 'object' ? item.base : {};
      const imgObj =
        base.image && typeof base.image === 'object'
          ? base.image
          : item?.image && typeof item.image === 'object'
            ? item.image
            : {};
      bySrc.set(src, {
        src,
        alt,
        uri: typeof imgObj.uri === 'string' ? imgObj.uri : '',
        width: Number(imgObj.width) > 0 ? Number(imgObj.width) : 0,
        height: Number(imgObj.height) > 0 ? Number(imgObj.height) : 0,
        stickerType: Number(base.sticker_type) > 0 ? Number(base.sticker_type) : 0,
        stickerId: base.id != null ? String(base.id) : '',
        setId: item?.set_id != null ? String(item.set_id) : '',
        creatorUid:
          item?.sticker_creator_info?.user_id != null
            ? String(item.sticker_creator_info.user_id)
            : item?.creator_uid != null
              ? String(item.creator_uid)
              : '',
      });
      if (bySrc.size >= 60) break;
    }
    if (bySrc.size) {
      return { ok: true, stickers: [...bySrc.values()], query: q, querySet: true };
    }
  }
  return { ok: false, error: 'unavailable', stickers: [], query: q };
}

/**
 * Отправка официального стикера: payload — объект результата поиска
 * ({src,uri,width,height,stickerType,stickerId}) или просто URL.
 * Шлёт движок (sendNativeStickerByCard): type 1805/legacy-5 через
 * conversation-API скрытой страницы чата.
 */
async function sendOfficialSticker(input) {
  const p =
    typeof input === 'string' ? { src: input } : input && typeof input === 'object' ? input : {};
  const src = String(p.src || p.url || '');
  if (!src.startsWith('https://') || !isSafeStickerUrl(src)) {
    return { ok: false, error: 'bad-url' };
  }
  if (attachCtx.sending) return { ok: false, error: 'busy' };
  attachCtx.sending = true;
  try {
    const payload = {
      src,
      uri: typeof p.uri === 'string' ? p.uri : '',
      width: Number(p.width) > 0 ? Number(p.width) : 0,
      height: Number(p.height) > 0 ? Number(p.height) : 0,
      stickerType: Number(p.stickerType) > 0 ? Number(p.stickerType) : 0,
      stickerId: p.stickerId != null ? String(p.stickerId) : '',
      setId: p.setId != null ? String(p.setId) : '',
      creatorUid: p.creatorUid != null ? String(p.creatorUid) : '',
      preview: p.preview === true,
    };
    const entries = await evalEnhanceAcrossFrames('sendNativeStickerByCard', {
      arg: payload,
      timeout: 10000,
    });
    const vals = entries.map((e) => e.val).filter(Boolean);
    if (!vals.length) return { ok: false, error: 'not-chat' };
    vals.sort((a, b) => (b.ok ? 2 : b.preview ? 1 : 0) - (a.ok ? 2 : a.preview ? 1 : 0));
    const best = vals[0];
    if (best.preview) return { ok: true, preview: true, via: best.via || '' };
    if (best.ok) {
      logger.info('stickers', 'official send ok', { via: best.via || '' });
      return { ok: true };
    }
    logger.info('stickers', 'official send failed', {
      via: best.via || '',
      reason: best.reason || '',
      statusCode: best.statusCode ?? null,
      errorName: best.errorName || '',
      errorMessage: best.errorMessage || '',
    });
    return { ok: false, error: best.reason || 'send-failed' };
  } finally {
    attachCtx.sending = false;
  }
}

async function send(id) {
  const item = storeCtx.items.find((entry) => entry.id === id);
  if (!item) {
    toast('Картинка не найдена');
    return { ok: false, error: 'not-found' };
  }
  if (item.src) {
    return sendOfficialSticker({
      src: item.src,
      uri: item.uri || '',
      width: item.width || 240,
      height: item.height || 240,
      stickerType: item.stickerType || 1,
    });
  }
  return sendItem(item);
}

/** Файл с диска (например, брошенный в чат): без добавления в стикеры. */
async function sendFile(source) {
  const ext = extensionOf(source);
  if (!ext || !MIME[ext]) {
    toast('Можно отправить только PNG, JPG, WebP или GIF');
    return { ok: false, error: 'not-image' };
  }

  try {
    const stat = fs.statSync(source);
    if (!stat.isFile() || stat.size > MAX_BYTES) {
      toast('Файл слишком большой для отправки');
      return { ok: false, error: 'too-big' };
    }
  } catch {
    toast('Не удалось прочитать файл');
    return { ok: false, error: 'no-file' };
  }

  return sendItem({ id: 'dropped', ext, name: path.basename(source), file: source });
}

/**
 * Отправка картинки через conversation-API движка (addFilesFromList +
 * sendFileMessage): в новом веб-DM нет ни кнопки вложения, ни file-input,
 * ни рабочего drag&drop — DOM-путь ниже остаётся фолбэком для старого UI.
 * Возвращает null, если API недоступно (тогда работает DOM-путь), либо
 * результат попытки; attempted=true означает, что отправка уже случилась
 * или вызвана и повторять через DOM нельзя (риск дубля).
 */
/**
 * Картинка через веб-протокол TikTok (private_image, dm-image-send): форма,
 * которую сервер принимает, в отличие от legacy picture_card движка.
 * Контекст диалога (conversationId + short_id) берём из активного инстанса
 * движка; без него возвращаем null — тогда работает engine-путь ниже.
 * attempted=true означает, что дошли до стадии send: DOM/engine повторять
 * нельзя (риск дубля и бесполезной загрузки).
 */
async function sendItemViaDmProtocol(buf, mime, name) {
  try {
    const cookieHeader = await buildStickerCookieHeader();
    if (!cookieHeader) return null;
    let engineCtx = null;
    try {
      const entries = await evalEnhanceAcrossFrames('activeConversationContext', { timeout: 8000 });
      engineCtx = entries.map((e) => e.val).find((v) => v && v.conversationId) || null;
    } catch {}
    let snapConvId = '';
    let snapIsGroup = false;
    let snapSelfUid = '';
    try {
      const snap = require('../chat-bridge').getSnapshot();
      snapSelfUid = snap.selfUid || '';
      snapConvId = snap.activeConvId || snap.activeHeader?.id || '';
      const conv = (snap.conversations || []).find((c) => c.id === snapConvId);
      if (conv) snapIsGroup = Boolean(conv.isGroup);
    } catch {}
    // Цель отправки — диалог, открытый в Octo (snapshot), а не активный в движке:
    // движок может быть активен на другом диалоге (compact-список его не переключает).
    let conversationId = '';
    let shortId = '';
    let usedById = false;
    if (snapConvId && engineCtx?.conversationId !== snapConvId) {
      try {
        const entries = await evalEnhanceAcrossFrames('conversationContextById', {
          arg: snapConvId,
          timeout: 8000,
        });
        const byId = entries.map((e) => e.val).find((v) => v && v.shortId) || null;
        if (byId) {
          conversationId = byId.conversationId || snapConvId;
          shortId = byId.shortId || '';
          usedById = true;
        }
      } catch {}
    }
    if (!conversationId) {
      conversationId = engineCtx?.conversationId || snapConvId;
      shortId = engineCtx?.shortId || '';
    }
    logger.info('stickers', 'dm image ctx', {
      sameConv: Boolean(snapConvId && engineCtx?.conversationId === snapConvId),
      usedById,
      hasShortId: Boolean(shortId),
      hasSnapConv: Boolean(snapConvId),
      convLen: conversationId.length,
      shortLen: String(shortId).length,
    });
    if (!conversationId || !shortId) return null;
    let width = 0;
    let height = 0;
    try {
      const size = nativeImage.createFromBuffer(buf).getSize();
      width = size.width || 0;
      height = size.height || 0;
    } catch {}
    let ticketGuard = null;
    try {
      const gEntries = await evalEnhanceAcrossFrames('readTicketGuardMaterial', { timeout: 12000 });
      ticketGuard = gEntries.map((e) => e.val).find((v) => v && v.privateKey && v.ticket) || null;
    } catch {}
    logger.info('stickers', 'dm ticket guard', {
      hasGuard: Boolean(ticketGuard),
      hasOwnId: Boolean(snapSelfUid),
    });
    const result = await dmImageSend.sendPrivateImage({
      data: buf,
      mime,
      name,
      width,
      height,
      cookieHeader,
      conversationId,
      shortId,
      isGroup: Boolean(engineCtx?.isGroup || snapIsGroup),
      ticketGuard,
      ownId: snapSelfUid,
    });
    logger.info('stickers', 'dm image send result', {
      ok: result.ok,
      stage: result.stage || '',
      reason: result.reason || '',
      via: result.via || '',
      attempted: result.attempted ?? null,
      httpStatus: result.httpStatus ?? null,
      hasServerId: Boolean(result.hasServerId),
      checkStatus: result.checkStatus ?? null,
      checkCode: result.checkCode ?? null,
      rawCheckCode: result.rawCheckCode ?? null,
      respStatus: result.respStatus ?? null,
    });
    return result;
  } catch (err) {
    logger.info('stickers', 'dm image send threw', { errorName: err?.name || '' });
    return null;
  }
}

async function sendItemViaApi(item) {
  try {
    const file = itemFile(item);
    if (!file || !fs.existsSync(file)) return null;
    let buf = fs.readFileSync(file);
    if (!buf.length || buf.length > MAX_BYTES) return null;
    let mime = MIME[item.ext] || '';
    let name = `sticker${item.ext}`;
    // Движок принимает только png/jpeg: webp/gif и прочее конвертируем в png.
    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(mime)) {
      try {
        const img = nativeImage.createFromBuffer(buf);
        if (!img.isEmpty()) {
          buf = img.toPNG();
          mime = 'image/png';
          name = 'sticker.png';
        }
      } catch {}
    }
    const dmResult = await sendItemViaDmProtocol(buf, mime, name);
    if (dmResult?.ok) return dmResult;
    if (dmResult?.attempted) return dmResult;
    const entries = await evalEnhanceAcrossFrames('sendNativeFileByApi', {
      arg: {
        base64: buf.toString('base64'),
        mime,
        name,
        preview: false,
      },
      timeout: 45000,
    });
    const vals = entries.map((e) => e.val).filter(Boolean);
    logger.info('stickers', 'file api result', {
      entries: entries.length,
      vals: vals.length,
      ok: vals[0]?.ok ?? null,
      reason: vals[0]?.reason || '',
      attempted: vals[0]?.attempted ?? null,
      via: vals[0]?.via || '',
    });
    if (!vals.length) return null;
    vals.sort((a, b) => (b.ok ? 2 : 0) - (a.ok ? 2 : 0));
    return vals[0];
  } catch (err) {
    logger.info('stickers', 'file api threw', { errorName: err?.name || '' });
    return null;
  }
}

async function sendItem(item) {
  if (attachCtx.sending) {
    // Вторая отправка не начинается, пока первая держит debugger и поле
    // страницы: иначе вызовы отцепляют отладчик друг у друга и путают файлы.
    // Зависший runSend завершается по таймаутам своих шагов.
    toast('Подождите: предыдущая картинка ещё отправляется');
    return { ok: false, error: 'busy' };
  }

  const wc = targetWebContents();
  if (!wc) {
    toast('Страница TikTok ещё не готова');
    return { ok: false, error: 'no-page' };
  }

  const ticket = ++attachCtx.sendSeq;
  attachCtx.sending = true;
  attachCtx.activeSend = ticket;
  const report = {
    page: pageLabel(wc),
    target: ctx.chatOpen ? 'chat' : 'main',
    stage: 'start',
  };
  writeSendLog(report);
  toast('Отправляю картинку…');

  const watchdog = setTimeout(() => {
    if (attachCtx.activeSend !== ticket) return;
    // Не сбрасываем activeSend/sending: старый runSend всё ещё держит
    // debugger и поле страницы. Он завершится по своим таймаутам, и только
    // тогда новая отправка получит управление — иначе два вызова работают
    // с одной страницей одновременно и отцепляют отладчик друг у друга.
    if (process.env.OCTO_DEBUG) console.warn('[octo] sticker send watchdog fired');
    writeSendLog({ ...report, stage: 'watchdog' });
    toast('Картинка не отправлена: страница TikTok не ответила. Попробуйте ещё раз');
  }, SEND_TIMEOUT_MS);

  try {
    const apiResult = await sendItemViaApi(item);
    if (apiResult?.ok) {
      writeSendLog({
        ...report,
        stage: 'api-sent',
        via: apiResult.via || '',
        statusCode: apiResult.statusCode ?? null,
      });
      toast('Картинка отправлена');
      if (item.id && item.id !== 'dropped') {
        const stored = storeCtx.items.find((entry) => entry.id === item.id);
        if (stored) {
          stored.usedAt = Date.now();
          writeIndex();
          syncState();
          pushState();
        }
      }
      return { ok: true, mode: 'api', sent: true };
    }
    if (apiResult?.attempted) {
      logger.info('stickers', 'file api send failed', {
        reason: apiResult.reason || '',
        statusCode: apiResult.statusCode ?? null,
        errorName: apiResult.errorName || '',
        errorMessage: apiResult.errorMessage || '',
        via: apiResult.via || '',
        pictureStatusCode: apiResult.pictureStatusCode ?? null,
        hasUri: Boolean(apiResult.hasUri),
        hasGetResize: Boolean(apiResult.hasGetResize),
        resizeErr: apiResult.resizeErr || '',
      });
      writeSendLog({ ...report, stage: 'api-failed', reason: apiResult.reason || '' });
      toast('Не удалось отправить картинку');
      return { ok: false, error: apiResult.reason || 'send-failed', mode: 'api' };
    }
    if (apiResult) {
      logger.info('stickers', 'file api unavailable, DOM fallback', {
        reason: apiResult.reason || '',
        hasAddFiles: Boolean(apiResult.hasAddFiles),
        hasSendFileMessage: Boolean(apiResult.hasSendFileMessage),
      });
    }
    const result = await runSend(item, wc, ticket, report);
    writeSendLog({ ...report, result });
    if (result?.ok && result?.sent !== false && item.id && item.id !== 'dropped') {
      const stored = storeCtx.items.find((entry) => entry.id === item.id);
      if (stored) {
        stored.usedAt = Date.now();
        writeIndex();
        syncState();
        pushState();
      }
    }
    return result;
  } catch (err) {
    const message = String(err?.message || err);
    logger.warn('stickers', 'send failed', message);
    writeSendLog({ ...report, error: message });
    toast('Не удалось отправить картинку');
    return { ok: false, error: message };
  } finally {
    clearTimeout(watchdog);
    if (attachCtx.activeSend === ticket) {
      attachCtx.activeSend = 0;
      attachCtx.sending = false;
    }
  }
}

function sanitizeIdent(raw, maxLen = 40) {
  return String(raw || '')
    .replace(/[^a-zA-Z0-9_.:-]/g, '')
    .slice(0, maxLen);
}

function sanitizeKeyArray(list, cap = 24) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const clean = sanitizeIdent(item, 48);
    if (clean && !out.includes(clean)) {
      out.push(clean);
      if (out.length >= cap) break;
    }
  }
  return out;
}

function sanitizeShortText(raw, maxLen = 140) {
  return String(raw || '')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\d{7,}/g, '[id]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeNativeStickerSample(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    type: Math.round(Number(raw.type) || 0),
    subType: Math.round(Number(raw.subType) || 0),
    scene: sanitizeIdent(raw.scene, 48),
    stickerBizType: sanitizeIdent(raw.stickerBizType, 40),
    inActiveConv: Boolean(raw.inActiveConv),
    inStoreMap: Boolean(raw.inStoreMap),
    hasClientId: Boolean(raw.hasClientId),
    hasServerId: Boolean(raw.hasServerId),
    hasContentPb: Boolean(raw.hasContentPb),
    hasStickerCard: Boolean(raw.hasStickerCard),
    stickerCardKeys: sanitizeKeyArray(raw.stickerCardKeys, 16),
    contentPbKeys: sanitizeKeyArray(raw.contentPbKeys, 16),
    contentType: sanitizeIdent(raw.contentType, 16),
    contentKeys: sanitizeKeyArray(raw.contentKeys, 16),
    extKeys: sanitizeKeyArray(raw.extKeys, 16),
    hasFileInfo: Boolean(raw.hasFileInfo),
    hasUrl: Boolean(raw.hasUrl),
    urlHost: sanitizeIdent(raw.urlHost, 80),
    width: Math.max(0, Math.round(Number(raw.width) || 0)),
    height: Math.max(0, Math.round(Number(raw.height) || 0)),
    fromMe: Boolean(raw.fromMe),
  };
}

function sanitizeNativeStickerReport(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const stickerTypeCounts = {};
  if (src.stickerTypeCounts && typeof src.stickerTypeCounts === 'object') {
    for (const [k, v] of Object.entries(src.stickerTypeCounts).slice(0, 12)) {
      const cleanKey = sanitizeIdent(k, 16);
      const num = Math.max(0, Math.round(Number(v) || 0));
      if (cleanKey && num > 0) stickerTypeCounts[cleanKey] = num;
    }
  }
  const topMessageTypes = Array.isArray(src.topMessageTypes)
    ? src.topMessageTypes
        .filter((x) => x && typeof x === 'object')
        .slice(0, 12)
        .map((x) => ({
          type: Math.round(Number(x.type) || 0),
          count: Math.max(0, Math.round(Number(x.count) || 0)),
        }))
    : [];
  const samples = Array.isArray(src.samples)
    ? src.samples.slice(0, 6).map(sanitizeNativeStickerSample).filter(Boolean)
    : [];

  return {
    framesScanned: Math.max(0, Math.round(Number(src.framesScanned) || 0)),
    hasBytedIM: Boolean(src.hasBytedIM),
    bytedIMSource: sanitizeIdent(src.bytedIMSource || 'none', 32),
    hasStorePlugin: Boolean(src.hasStorePlugin),
    storeKeys: sanitizeKeyArray(src.storeKeys, 32),
    cmKeys: sanitizeKeyArray(src.cmKeys, 32),
    activeConvFound: Boolean(src.activeConvFound),
    activeConvSource: sanitizeIdent(src.activeConvSource || 'none', 32),
    hasActiveConvInstance: Boolean(src.hasActiveConvInstance),
    canForwardMessage: Boolean(src.canForwardMessage),
    canCreateMessage: Boolean(src.canCreateMessage),
    canSendMessage: Boolean(src.canSendMessage),
    storeMsgCount: Math.max(0, Math.round(Number(src.storeMsgCount) || 0)),
    mmMsgCount: Math.max(0, Math.round(Number(src.mmMsgCount) || 0)),
    totalMsgsScanned: Math.max(0, Math.round(Number(src.totalMsgsScanned) || 0)),
    stickerMsgTotal: Math.max(0, Math.round(Number(src.stickerMsgTotal) || 0)),
    uniqueStickers: Math.max(0, Math.round(Number(src.uniqueStickers) || 0)),
    stickerTypeCounts,
    topMessageTypes,
    bestCandidate: sanitizeNativeStickerSample(src.bestCandidate),
    samples,
    urlPath: sanitizeIdent(src.urlPath, 48),
  };
}

function sanitizeSendTestResult(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    ok: Boolean(src.ok),
    reason: sanitizeIdent(src.reason, 32),
    via: sanitizeIdent(src.via, 24),
    candidate: sanitizeNativeStickerSample(src.candidate),
    statusCode:
      src.statusCode != null && Number.isFinite(Number(src.statusCode))
        ? Number(src.statusCode)
        : null,
    statusMsg: sanitizeShortText(src.statusMsg, 140),
    checkCode:
      src.checkCode != null && Number.isFinite(Number(src.checkCode))
        ? Number(src.checkCode)
        : null,
    checkMsg: sanitizeShortText(src.checkMsg, 140),
    hasServerId: Boolean(src.hasServerId),
    flightStatus:
      src.flightStatus != null && Number.isFinite(Number(src.flightStatus))
        ? Number(src.flightStatus)
        : null,
    errorName: sanitizeIdent(src.errorName, 32),
    errorMsg: sanitizeShortText(src.errorMsg, 140),
  };
}

function collectChatCandidateWebContents() {
  const list = [];
  const candidates = ctx.chatOpen
    ? [ctx.chatView?.webContents, ctx.view?.webContents]
    : [ctx.view?.webContents, ctx.chatView?.webContents];
  const seen = new Set();
  for (const wc of candidates) {
    if (!wc || wc.isDestroyed() || seen.has(wc)) continue;
    seen.add(wc);
    list.push(wc);
  }
  return list;
}

async function evalEnhanceAcrossFrames(
  methodName,
  { userGesture = false, timeout = 5000, arg } = {},
) {
  const callArg = arg === undefined ? '' : JSON.stringify(arg);
  const expr = `window.__octoChatEnhance && typeof window.__octoChatEnhance.${methodName} === 'function' ? window.__octoChatEnhance.${methodName}(${callArg}) : null`;
  const entries = [];
  for (const wc of collectChatCandidateWebContents()) {
    const frames = framesOf(wc);
    const results = await Promise.all(
      frames.map(async (frame) => {
        if (!frame || frame.isDestroyed?.()) return null;
        try {
          const val = await withTimeout(
            frame.executeJavaScript(expr, userGesture),
            timeout,
            'таймаут стикеров',
          );
          return val && typeof val === 'object' ? { wc, frame, val } : null;
        } catch {
          return null;
        }
      }),
    );
    for (const item of results) {
      if (item) entries.push(item);
    }
  }
  return entries;
}

function scoreEnhanceReport(entry) {
  const d = entry?.val?.diag || entry?.val || {};
  let s = 0;
  if (entry?.val?.ok) s += 1000;
  if (d.activeConvFound) s += 200;
  if (d.hasBytedIM) s += 100;
  if (d.hasStorePlugin) s += 50;
  s += Math.min(50, Number(d.stickerMsgTotal) || 0);
  s += Math.min(20, Number(d.totalMsgsScanned) || 0) * 0.1;
  return s;
}

/**
 * Read-only диагностика нативных стикеров TikTok в живом BytedIM:
 * проверяет, какие сообщения-стикеры (`1805`, `5`, `15`) уже есть в памяти
 * открытой сессии и доступны ли методы `StorePlugin` / `BytedIM`.
 */
async function diagnoseNative() {
  const entries = await evalEnhanceAcrossFrames('diagnoseStickers');
  if (!entries.length) {
    toast('Откройте диалог в «Сообщениях» TikTok и выберите собеседника');
    return { ok: false, error: 'not-chat' };
  }
  entries.sort((a, b) => scoreEnhanceReport(b) - scoreEnhanceReport(a));
  const best = entries[0].val;
  const report = sanitizeNativeStickerReport({ ...best, framesScanned: entries.length });
  logger.info('stickers', 'diagnose native', report);
  try {
    clipboard.writeText(JSON.stringify(report, null, 2));
  } catch {
    /* буфер обмена недоступен */
  }
  if (report.stickerMsgTotal > 0) {
    toast(`Стикеры BytedIM: найдено ${report.stickerMsgTotal}. Отчёт скопирован`);
  } else {
    toast('Стикеры BytedIM: пока 0. Откройте чат со стикером; отчёт скопирован');
  }
  return { ok: true, report };
}

/**
 * Пилотный тест отправки ОДНОГО уже найденного в BytedIM нативного стикера
 * в текущий открытый чат после явного подтверждения пользователя.
 */
async function testSendNative() {
  const entries = await evalEnhanceAcrossFrames('previewNativeStickerTest');
  if (!entries.length) {
    toast('Откройте диалог в «Сообщениях» TikTok и выберите собеседника');
    return { ok: false, error: 'not-chat' };
  }
  entries.sort((a, b) => scoreEnhanceReport(b) - scoreEnhanceReport(a));
  const target = entries[0];
  const preview = target.val;
  const diag = sanitizeNativeStickerReport({ ...preview.diag, framesScanned: entries.length });

  if (!preview.ok) {
    if (preview.reason === 'no-stickers-found') {
      toast('В загруженных чатах нет стикеров TikTok — пролистайте чат со стикером');
      return { ok: false, error: 'no-stickers-found', diag };
    }
    toast('Откройте диалог в «Сообщениях» TikTok и выберите собеседника');
    return { ok: false, error: preview.reason || 'not-chat', diag };
  }

  const cand = sanitizeNativeStickerSample(preview.candidate);
  const typeLabel = String(cand?.type || 0);
  const bizLabel = cand?.stickerBizType || 'sticker';
  const viaLabel = preview.via === 'store-forward' ? 'forwardMessage' : 'createMessage';
  const parentWin = ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined;
  const confirm = await showMessageBox(parentWin, {
    type: 'question',
    title: 'Тест отправки стикера TikTok',
    message: 'Отправить один найденный стикер TikTok в текущий открытый диалог?',
    detail: `Тип ${typeLabel} (${bizLabel}), метод ${viaLabel}. Это проверка ответа сервера без сохранения. Результат скопируется в буфер обмена.`,
    buttons: ['Отправить тестовый стикер', 'Отмена'],
    defaultId: 1,
    cancelId: 1,
  });
  if (confirm.response !== 0) {
    return { ok: false, cancelled: true };
  }

  let rawResult = null;
  try {
    rawResult = await withTimeout(
      target.frame.executeJavaScript(
        "window.__octoChatEnhance && typeof window.__octoChatEnhance.testSendNativeSticker === 'function' ? window.__octoChatEnhance.testSendNativeSticker() : null",
        true,
      ),
      10000,
      'таймаут отправки теста',
    );
  } catch (err) {
    rawResult = { ok: false, reason: 'exec-error', errorName: err?.name, errorMsg: err?.message };
  }

  const result = sanitizeSendTestResult(rawResult);
  const report = { ...result, diag };
  logger.info('stickers', 'test send native', report);
  try {
    clipboard.writeText(JSON.stringify(report, null, 2));
  } catch {
    /* буфер обмена недоступен */
  }

  if (result.ok) {
    toast('Сервер принял нативный стикер! Результат скопирован в буфер');
  } else {
    const code =
      result.checkCode ?? result.statusCode ?? (result.errorName || result.reason || 'error');
    if (result.statusCode !== null || result.checkCode !== null) {
      toast(`Сервер отклонил стикер (${code}). Результат скопирован в буфер`);
    } else {
      toast(`Не удалось проверить отправку стикера (${code})`);
    }
  }
  return { ok: result.ok, report };
}

module.exports = {
  searchOfficialStickers,
  sendOfficialSticker,
  send,
  sendFile,
  diagnoseNative,
  testSendNative,
};
