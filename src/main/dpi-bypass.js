'use strict';

const dns = require('node:dns');
const https = require('node:https');
const net = require('node:net');
const logger = require('./logger');

/**
 * Локальный обход DPI без прокси и VPN (в духе Zapret / GoodbyeDPI / ByeDPI).
 *
 * Два уровня защиты от блокировок и замедления (включая ТСПУ):
 *   1. DoH (DNS-over-HTTPS) напрямую по IP (1.1.1.1 / 8.8.8.8 / 9.9.9.9) —
 *      обходит подмену и блокировку системного DNS провайдера.
 *   2. Разбиение TLS-записи ClientHello (TLS Record Splitting) + TCP-фрагментация
 *      прямо внутри имени хоста (SNI): и запись TLS, и TCP-пакеты разрезаются
 *      внутри домена (например, «www.tik» | «tok.com»). Для TLS-сервера это
 *      стандартная фрагментация записи по RFC 5246/8446, а DPI не видит SNI
 *      целиком ни в одной записи, ни в одном сегменте.
 *
 * Ограничения, о которых честно сказано в интерфейсе:
 *   • не помогает, если сам IP-адрес сервера заблокирован на маршрутизаторе;
 *   • не меняет внешний IP (ограничения самого TikTok по стране IP снимает
 *     только прокси или VPN);
 *   • работает только для HTTPS (CONNECT на 443).
 */

const HANDSHAKE_LIMIT = 16 * 1024;
const CONNECT_TIMEOUT_MS = 10_000;
const IDLE_TIMEOUT_MS = Number(process.env.OCTO_DPI_IDLE_MS) || 5 * 60_000;
const DOH_TIMEOUT_MS = 2500;
const DOH_CACHE_MAX = 256;
const TLS_HANDSHAKE = 0x16;
const TLS_CLIENT_HELLO = 0x01;
const FRAGMENT_DELAY_MS = 1;
// Запасное разбиение, если SNI не найден (например, ECH или неполный буфер).
const FALLBACK_SIZES = [2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];

const DOH_ENDPOINTS = [
  (host) => `https://1.1.1.1/dns-query?name=${encodeURIComponent(host)}&type=A`,
  (host) => `https://8.8.8.8/resolve?name=${encodeURIComponent(host)}&type=A`,
  (host) => `https://9.9.9.9:5053/dns-query?name=${encodeURIComponent(host)}&type=A`,
];

let server = null;
let port = 0;
const sockets = new Set();
const dnsCache = new Map();

function track(socket) {
  sockets.add(socket);
  socket.once('close', () => sockets.delete(socket));
}

function stripHost(raw) {
  let text = String(raw || '').trim();
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);
  return text.replace(/\.+$/, '').toLowerCase();
}

function parseIpv4Part(part) {
  if (!part) return null;
  if (/^0x[0-9a-f]+$/i.test(part)) return Number.parseInt(part.slice(2), 16);
  if (/^0[0-7]+$/.test(part)) return Number.parseInt(part.slice(1), 8);
  if (/^(?:0|[1-9][0-9]*)$/.test(part)) return Number.parseInt(part, 10);
  return null;
}

function parseIpv4ToUint32(host) {
  if (!host || host.startsWith('.') || host.endsWith('.') || host.includes('..')) return null;
  const rawParts = host.split('.');
  if (rawParts.length < 1 || rawParts.length > 4) return null;
  const parts = [];
  for (const rawPart of rawParts) {
    const val = parseIpv4Part(rawPart);
    if (val === null || !Number.isFinite(val) || val < 0) return null;
    parts.push(val);
  }
  if (parts.length === 1) {
    return parts[0] <= 0xffffffff ? parts[0] >>> 0 : null;
  }
  if (parts.length === 2) {
    if (parts[0] > 255 || parts[1] > 0xffffff) return null;
    return ((parts[0] << 24) | parts[1]) >>> 0;
  }
  if (parts.length === 3) {
    if (parts[0] > 255 || parts[1] > 255 || parts[2] > 0xffff) return null;
    return ((parts[0] << 24) | (parts[1] << 16) | parts[2]) >>> 0;
  }
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function ipv4BytesFromUint32(val) {
  return [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
}

function isPrivateIpv4Bytes(a, b, c) {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function parseDottedIpv4Bytes(segment) {
  const parts = segment.split('.');
  if (parts.length !== 4) return null;
  const bytes = [];
  for (const part of parts) {
    if (!/^(?:0|[1-9][0-9]*)$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    bytes.push(num);
  }
  return bytes;
}

function parseIpv6Groups(host) {
  if (!host || !host.includes(':')) return null;
  const halves = host.split('::');
  if (halves.length > 2) return null;

  const parseSide = (side, allowIpv4Tail) => {
    if (!side) return [];
    const tokens = side.split(':');
    const out = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (!token) return null;
      if (token.includes('.')) {
        if (!allowIpv4Tail || i !== tokens.length - 1) return null;
        const bytes = parseDottedIpv4Bytes(token);
        if (!bytes) return null;
        out.push((bytes[0] << 8) | bytes[1], (bytes[2] << 8) | bytes[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
        out.push(Number.parseInt(token, 16));
      }
    }
    return out;
  };

  const hasDoubleColon = halves.length === 2;
  const left = parseSide(halves[0], !hasDoubleColon);
  const right = hasDoubleColon ? parseSide(halves[1], true) : [];
  if (!left || !right) return null;

  if (hasDoubleColon) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return [...left, ...new Array(missing).fill(0), ...right];
  }
  return left.length === 8 ? left : null;
}

function isPrivateIpv6Groups(g) {
  if (g.every((v) => v === 0)) return true; // ::
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0 &&
    g[6] === 0 &&
    g[7] === 1
  ) {
    return true; // ::1
  }
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d), IPv4-translated (::ffff:0:a.b.c.d)
  if (
    (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) ||
    (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) ||
    (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0)
  ) {
    return isPrivateIpv4Bytes(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
  }
  // NAT64 (64:ff9b::/96 и 64:ff9b:1::/48)
  if (g[0] === 0x0064 && g[1] === 0xff9b) {
    if (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return isPrivateIpv4Bytes(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff);
    }
    if (g[2] === 0x0001) return true;
  }
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32
  if (g[0] === 0x2002) {
    return isPrivateIpv4Bytes(g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff);
  }
  return false;
}

function canonicalizeIp(host) {
  const clean = stripHost(host);
  if (!clean) return '';
  const v4 = parseIpv4ToUint32(clean);
  if (v4 !== null) {
    const [a, b, c, d] = ipv4BytesFromUint32(v4);
    return `${a}.${b}.${c}.${d}`;
  }
  const v6 = parseIpv6Groups(clean);
  if (v6) {
    if (
      v6[0] === 0 &&
      v6[1] === 0 &&
      v6[2] === 0 &&
      v6[3] === 0 &&
      v6[4] === 0 &&
      v6[5] === 0xffff
    ) {
      const a = v6[6] >> 8;
      const b = v6[6] & 0xff;
      const c = v6[7] >> 8;
      const d = v6[7] & 0xff;
      return `::ffff:${a}.${b}.${c}.${d}`;
    }
    return v6.map((group) => group.toString(16)).join(':');
  }
  return '';
}

/** В обычной жизни пропускаем только HTTPS и не-локальные IP; в тестах нужен свой порт. */
function isPrivateHost(host) {
  const clean = stripHost(host);
  if (
    !clean ||
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean === 'local' ||
    clean.endsWith('.local')
  ) {
    return true;
  }
  const v4 = parseIpv4ToUint32(clean);
  if (v4 !== null) {
    const [a, b, c, d] = ipv4BytesFromUint32(v4);
    return isPrivateIpv4Bytes(a, b, c, d);
  }
  const v6 = parseIpv6Groups(clean);
  if (v6) return isPrivateIpv6Groups(v6);
  return false;
}

function allowedTarget(host, targetPort) {
  if (process.env.OCTO_E2E === '1') return true;
  return targetPort === 443 && !isPrivateHost(host);
}

/**
 * Находит точные смещения имени хоста (SNI, extension 0x0000) внутри буфера
 * TLS-записи ClientHello. При неполном или нестандартном пакете возвращает null.
 */
function findClientHelloSni(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 43) return null;
  if (buf[0] !== TLS_HANDSHAKE || buf[5] !== TLS_CLIENT_HELLO) return null;

  const recordLen = buf.readUInt16BE(3);
  const recordEnd = Math.min(buf.length, 5 + recordLen);

  // Пропускаем заголовок handshake (4), версию (2) и ClientRandom (32).
  let pos = 5 + 4 + 2 + 32;
  if (pos >= recordEnd) return null;

  // Session ID (1-byte len)
  const sidLen = buf[pos];
  pos += 1 + sidLen;
  if (pos + 2 > recordEnd) return null;

  // Cipher Suites (2-byte len)
  const csLen = buf.readUInt16BE(pos);
  pos += 2 + csLen;
  if (pos + 1 > recordEnd) return null;

  // Compression Methods (1-byte len)
  const cmLen = buf[pos];
  pos += 1 + cmLen;
  if (pos + 2 > recordEnd) return null;

  // Extensions (2-byte total len)
  const extLen = buf.readUInt16BE(pos);
  pos += 2;
  const extEnd = Math.min(recordEnd, pos + extLen);

  while (pos + 4 <= extEnd) {
    const type = buf.readUInt16BE(pos);
    const len = buf.readUInt16BE(pos + 2);
    pos += 4;
    if (pos + len > extEnd) break;

    if (type === 0x0000 && len >= 5) {
      const nameType = buf[pos + 2];
      const nameLen = buf.readUInt16BE(pos + 3);
      const start = pos + 5;
      const end = start + nameLen;
      if (nameType === 0x00 && nameLen > 0 && end <= pos + len) {
        return { start, end };
      }
    }
    pos += len;
  }

  return null;
}

function makeTlsRecord(verHi, verLo, payload) {
  const header = Buffer.allocUnsafe(5);
  header[0] = TLS_HANDSHAKE;
  header[1] = verHi;
  header[2] = verLo;
  header.writeUInt16BE(payload.length, 3);
  return Buffer.concat([header, payload]);
}

function sliceBytes(buf) {
  const pieces = [];
  let offset = 0;
  let index = 0;
  while (offset < buf.length) {
    const size = index < FALLBACK_SIZES.length ? FALLBACK_SIZES[index] : 128;
    const end = Math.min(buf.length, offset + size);
    pieces.push(buf.subarray(offset, end));
    offset = end;
    index += 1;
  }
  return pieces;
}

/**
 * Разбивает TLS-запись ClientHello на несколько валидных TLS-записей прямо
 * внутри SNI-имени, чтобы ни одна запись и ни один TCP-пакет не содержали
 * домен целиком.
 */
function buildTlsPieces(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 5 || buf[0] !== TLS_HANDSHAKE) {
    return [buf];
  }

  const recordLen = buf.readUInt16BE(3);
  if (recordLen === 0 || 5 + recordLen > buf.length) {
    return sliceBytes(buf);
  }

  const sni = findClientHelloSni(buf);
  if (!sni || sni.end - sni.start < 4) {
    return sliceBytes(buf);
  }

  const verHi = buf[1];
  const verLo = buf[2];
  const payload = buf.subarray(5, 5 + recordLen);
  const trailing = buf.subarray(5 + recordLen);

  const pStart = sni.start - 5;
  const pEnd = sni.end - 5;
  const span = pEnd - pStart;
  const cut1 = pStart + Math.max(1, Math.min(2, Math.floor(span / 3)));
  const cut2 = Math.max(cut1 + 1, pStart + Math.floor((span * 2) / 3));

  const records = [];
  let prev = 0;
  for (const cut of [cut1, cut2]) {
    if (cut > prev && cut < payload.length) {
      records.push(makeTlsRecord(verHi, verLo, payload.subarray(prev, cut)));
      prev = cut;
    }
  }
  records.push(makeTlsRecord(verHi, verLo, payload.subarray(prev)));
  if (trailing.length) records.push(trailing);
  return records;
}

function writePieces(socket, pieces) {
  let index = 0;

  return new Promise((resolve) => {
    const step = () => {
      if (socket.destroyed || index >= pieces.length) {
        resolve();
        return;
      }

      const piece = pieces[index];
      index += 1;
      if (!piece || !piece.length) {
        step();
        return;
      }

      socket.write(piece, () => {
        if (index >= pieces.length) resolve();
        else setTimeout(step, FRAGMENT_DELAY_MS);
      });
    };

    step();
  });
}

function fetchDohJson(url) {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      {
        headers: { accept: 'application/dns-json' },
        timeout: DOH_TIMEOUT_MS,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(null);
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size <= 32 * 1024) chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const answers = Array.isArray(json.Answer) ? json.Answer : [];
            const record = answers.find(
              (item) =>
                (item.type === 1 || item.type === 28) && net.isIP(String(item.data || '')) !== 0,
            );
            if (!record) {
              resolve(null);
              return;
            }
            const canonical = canonicalizeIp(record.data) || String(record.data).trim();
            const ttl = Math.min(300, Math.max(30, Number(record.TTL) || 60));
            resolve({ ip: canonical, expiresAt: Date.now() + ttl * 1000 });
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

/**
 * Резолвит хост через DoH напрямую по IP, чтобы обойти подмену DNS провайдера.
 * При неудаче или в E2E-тестах возвращает исходный хост для системного DNS.
 */
async function resolveTargetHost(host) {
  const clean = stripHost(host);
  const directIp = canonicalizeIp(clean);
  if (!clean || directIp || isPrivateHost(clean)) return directIp || clean;
  if (process.env.OCTO_E2E === '1' && !process.env.OCTO_DOH_URL) return clean;

  const key = clean;
  const cached = dnsCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.ip;
  if (cached) dnsCache.delete(key);

  const customUrl = process.env.OCTO_DOH_URL;
  const urls = customUrl
    ? [`${customUrl}?name=${encodeURIComponent(key)}&type=A`]
    : DOH_ENDPOINTS.map((build) => build(key));

  for (const url of urls) {
    const resolved = await fetchDohJson(url);
    if (resolved) {
      if (isPrivateHost(resolved.ip)) return resolved.ip;
      if (dnsCache.size >= DOH_CACHE_MAX) {
        const oldest = dnsCache.keys().next().value;
        if (oldest) dnsCache.delete(oldest);
      }
      dnsCache.set(key, resolved);
      return resolved.ip;
    }
  }

  return clean;
}

async function lookupPublicIp(host, lookup = dns.promises.lookup) {
  try {
    const results = await lookup(host, { all: true });
    if (!Array.isArray(results) || !results.length) return { ok: false, blocked: false };
    for (const entry of results) {
      if (isPrivateHost(entry.address)) return { ok: false, blocked: true };
    }
    const ipv4 = results.find((entry) => entry.family === 4);
    const chosen = ipv4 || results[0];
    const ip = canonicalizeIp(chosen.address) || chosen.address;
    if (isPrivateHost(ip)) return { ok: false, blocked: true };
    return { ok: true, ip };
  } catch {
    return { ok: false, blocked: false };
  }
}

function deny(client, status, reason) {
  try {
    client.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
  } catch {
    /* клиент уже закрылся */
  }
}

async function openTunnel(client, host, targetPort, rest) {
  let connectHost = await resolveTargetHost(host);
  if (client.destroyed) return;

  const allowLocal = process.env.OCTO_E2E === '1' && !process.env.OCTO_DOH_URL;
  if (!allowLocal) {
    if (isPrivateHost(connectHost)) {
      logger.warn('dpi', 'blocked private resolved target', { host });
      deny(client, 403, 'Forbidden');
      return;
    }
    if (!canonicalizeIp(connectHost)) {
      const dnsResult = await lookupPublicIp(connectHost);
      if (client.destroyed) return;
      if (!dnsResult.ok) {
        if (dnsResult.blocked) {
          logger.warn('dpi', 'blocked private DNS target', { host });
          deny(client, 403, 'Forbidden');
        } else {
          logger.warn('dpi', 'DNS lookup failed', { host });
          deny(client, 502, 'Bad Gateway');
        }
        return;
      }
      connectHost = dnsResult.ip;
    }
  } else {
    connectHost = canonicalizeIp(connectHost) || connectHost;
  }

  const connectOpts = { host: connectHost, port: targetPort };

  const upstream = net.connect(connectOpts);
  track(upstream);
  let established = false;

  upstream.setTimeout(CONNECT_TIMEOUT_MS, () => {
    if (!established) upstream.destroy();
  });

  upstream.once('connect', () => {
    established = true;
    // Простаивающий туннель закрываем сами: без обработчика IDLE_TIMEOUT_MS
    // оставался только connect-таймаут с проверкой established, и сокеты
    // висели до закрытия со стороны браузера.
    upstream.setTimeout(IDLE_TIMEOUT_MS, () => upstream.destroy());
    upstream.setNoDelay(true);
    client.setTimeout(IDLE_TIMEOUT_MS, () => client.destroy());
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');

    let handledFirst = false;
    let fragmenting = false;
    let tlsBuffer = Buffer.alloc(0);
    let expectedRecordBytes = 0;
    const pendingAfterTls = [];

    const flushTls = () => {
      const data = tlsBuffer;
      tlsBuffer = Buffer.alloc(0);
      handledFirst = true;
      fragmenting = true;
      client.pause();
      const pieces = buildTlsPieces(data);
      void writePieces(upstream, pieces).then(() => {
        fragmenting = false;
        if (client.destroyed || upstream.destroyed) return;
        let ok = true;
        while (pendingAfterTls.length && !upstream.destroyed) {
          const nextChunk = pendingAfterTls.shift();
          if (nextChunk && nextChunk.length && !upstream.write(nextChunk)) ok = false;
        }
        if (ok && !client.destroyed && !upstream.destroyed) client.resume();
      });
    };

    const forward = (chunk) => {
      if (upstream.destroyed || !chunk.length) return;

      // Собираем первый TLS-пакет целиком, чтобы найти точный SNI и разрезать
      // ClientHello сразу и на уровне TLS-записей, и на уровне TCP-сегментов.
      if (!handledFirst) {
        if (!tlsBuffer.length && chunk[0] !== TLS_HANDSHAKE) {
          handledFirst = true;
          if (!upstream.write(chunk)) client.pause();
          return;
        }

        tlsBuffer = tlsBuffer.length ? Buffer.concat([tlsBuffer, chunk]) : chunk;
        if (!expectedRecordBytes && tlsBuffer.length >= 5) {
          expectedRecordBytes = 5 + tlsBuffer.readUInt16BE(3);
        }

        if (
          (expectedRecordBytes > 0 && tlsBuffer.length >= expectedRecordBytes) ||
          tlsBuffer.length >= HANDSHAKE_LIMIT
        ) {
          flushTls();
        }
        return;
      }

      if (fragmenting) {
        pendingAfterTls.push(chunk);
        client.pause();
        return;
      }

      if (!upstream.write(chunk)) client.pause();
    };

    upstream.on('drain', () => {
      if (!fragmenting && !client.destroyed) client.resume();
    });

    if (rest.length) forward(rest);
    client.on('data', forward);
    if (!fragmenting) client.resume();
    upstream.on('data', (chunk) => {
      if (client.destroyed) return;
      if (!client.write(chunk)) upstream.pause();
    });
    client.on('drain', () => {
      if (!upstream.destroyed) upstream.resume();
    });
  });

  upstream.once('error', (err) => {
    logger.throttled('dpi-upstream-err', 3000, 'WARN', 'dpi', 'upstream error', {
      host,
      port: targetPort,
      established,
      err: err?.message,
    });
    if (!established) deny(client, 502, 'Bad Gateway');
    else client.destroy();
  });

  client.once('error', () => upstream.destroy());
  upstream.once('close', () => client.destroy());
  client.once('close', () => upstream.destroy());
}

function handleConnection(client) {
  track(client);
  client.on('error', () => client.destroy());
  client.setNoDelay(true);
  client.setTimeout(CONNECT_TIMEOUT_MS, () => client.destroy());

  let buffer = Buffer.alloc(0);

  const onData = (chunk) => {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;

    if (buffer.length > HANDSHAKE_LIMIT) {
      client.off('data', onData);
      deny(client, 431, 'Request Header Fields Too Large');
      return;
    }

    const end = buffer.indexOf('\r\n\r\n');
    if (end < 0) return;

    client.off('data', onData);
    client.setTimeout(0);
    // Пока открывается туннель, байты копятся в потоке, а не теряются.
    client.pause();

    const head = buffer.subarray(0, end).toString('latin1');
    const rest = buffer.subarray(end + 4);
    const requestLine = head.split('\r\n')[0] || '';
    const parts = requestLine.split(' ');

    if (parts[0]?.toUpperCase() !== 'CONNECT' || parts.length < 3) {
      deny(client, 405, 'Method Not Allowed');
      return;
    }

    const target = parts[1];
    let rawHost = '';
    let portStr = '';
    if (target.startsWith('[')) {
      const close = target.indexOf(']');
      if (close <= 1 || target[close + 1] !== ':') {
        deny(client, 400, 'Bad Request');
        return;
      }
      rawHost = target.slice(1, close);
      portStr = target.slice(close + 2);
    } else {
      const colon = target.lastIndexOf(':');
      if (colon <= 0 || target.indexOf(':') !== colon) {
        deny(client, 400, 'Bad Request');
        return;
      }
      rawHost = target.slice(0, colon);
      portStr = target.slice(colon + 1);
    }

    const host = stripHost(rawHost);
    const targetPort = Number(portStr);
    if (!host || !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      deny(client, 400, 'Bad Request');
      return;
    }

    if (!allowedTarget(host, targetPort)) {
      deny(client, 403, 'Forbidden');
      return;
    }

    void openTunnel(client, host, targetPort, rest);
  };

  client.on('data', onData);
}

function connectServer() {
  const next = net.createServer(handleConnection);
  next.on('error', (err) => {
    logger.error('dpi', 'proxy server error', err?.message);
    if (process.env.OCTO_DEBUG) console.warn('[octo] dpi proxy server error');
  });

  return new Promise((resolve, reject) => {
    const onError = (err) => {
      next.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      next.off('error', onError);
      resolve(next);
    };

    next.once('error', onError);
    next.once('listening', onListening);
    next.listen(0, '127.0.0.1');
  });
}

async function start() {
  if (server) return port;
  server = await connectServer();
  port = server.address().port;
  logger.info('dpi', 'started', { port });
  return port;
}

function stop() {
  if (!server) return;
  logger.info('dpi', 'stopping', { port });
  const current = server;
  server = null;
  port = 0;

  try {
    current.close();
  } catch {
    /* сервер уже закрыт */
  }

  for (const socket of sockets) socket.destroy();
  sockets.clear();
  dnsCache.clear();
}

function activeRules() {
  return port ? `https=127.0.0.1:${port}` : '';
}

function isActive() {
  return Boolean(server);
}

module.exports = {
  start,
  stop,
  activeRules,
  isActive,
  isPrivateHost,
  allowedTarget,
  findClientHelloSni,
  buildTlsPieces,
  canonicalizeIp,
  isPrivateHost,
  allowedTarget,
  resolveTargetHost,
  lookupPublicIp,
};
