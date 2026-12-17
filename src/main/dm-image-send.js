'use strict';

/**
 * Отправка картинки в DM по веб-протоколу TikTok (private_image), реализация
 * по открытому проекту matrix-tiktok (pkg/libtiktok): upload_config →
 * ImageX Apply/Upload/Commit (cipher_v2) → POST /v1/message/send с
 * tt-ticket-guard (свежий P-256 + DPoP ES256). Движковый legacy picture_card
 * сервер отклоняет (check_code 2) — этот путь шлёт attachment-форму, которую
 * сервер принимает. Работает только из main-процесса: нужны куки сессии.
 */

const crypto = require('node:crypto');
const https = require('node:https');

const IM_AID = '1988';
const IM_HOST = 'im-api-sg.tiktok.com';
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36';

// ---------------------------------------------------------------------------
// CRC32 (IEEE)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32Hex(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------
// Protobuf: минимальный encoder/decoder
// ---------------------------------------------------------------------------

function encVarint(value) {
  let v = BigInt(value);
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}

function encTag(field, wireType) {
  return encVarint(BigInt(field) * 8n + BigInt(wireType));
}

function varField(field, value) {
  return Buffer.concat([encTag(field, 0), encVarint(value)]);
}

function bytesField(field, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  return Buffer.concat([encTag(field, 2), encVarint(buf.length), buf]);
}

function parseMessage(buf) {
  const fields = [];
  let pos = 0;
  const readVarint = () => {
    let value = 0n;
    let shift = 0n;
    while (pos < buf.length) {
      const b = buf[pos];
      pos += 1;
      value |= BigInt(b & 0x7f) << shift;
      shift += 7n;
      if (!(b & 0x80)) break;
    }
    return value;
  };
  while (pos < buf.length) {
    const tag = readVarint();
    const num = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (wire === 0) {
      fields.push({ num, wire, varint: readVarint() });
    } else if (wire === 2) {
      const len = Number(readVarint());
      fields.push({ num, wire, bytes: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wire === 1) {
      fields.push({ num, wire, bytes: buf.subarray(pos, pos + 8) });
      pos += 8;
    } else if (wire === 5) {
      fields.push({ num, wire, bytes: buf.subarray(pos, pos + 4) });
      pos += 4;
    } else {
      break;
    }
  }
  return fields;
}

function firstBytes(fields, num) {
  const f = fields.find((x) => x.num === num && x.bytes);
  return f ? f.bytes : null;
}

function allBytes(fields, num) {
  return fields.filter((x) => x.num === num && x.bytes).map((x) => x.bytes);
}

function firstVarint(fields, num) {
  const f = fields.find((x) => x.num === num && x.varint !== undefined);
  return f ? f.varint : null;
}

function strOf(buf) {
  return buf ? buf.toString('utf8') : '';
}

// ---------------------------------------------------------------------------
// Случайные идентификаторы и куки
// ---------------------------------------------------------------------------

function randomUploadId(length) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const buf = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[buf[i] % alphabet.length];
  return out;
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function httpRequest(url, { method = 'GET', headers = {}, body = null, timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, value) => {
      if (!settled) {
        settled = true;
        fn(value);
      }
    };
    let req;
    try {
      req = https.request(url, { method, headers, timeout: timeoutMs }, (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > 32 * 1024 * 1024) {
            done(reject, new Error('response-too-large'));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          done(resolve, {
            status: res.statusCode || 0,
            body: Buffer.concat(chunks),
            headers: res.headers,
          }),
        );
        res.on('error', (err) => done(reject, err));
      });
    } catch (err) {
      done(reject, err);
      return;
    }
    req.on('timeout', () => {
      done(reject, new Error('timeout'));
      req.destroy();
    });
    req.on('error', (err) => done(reject, err));
    if (body) req.write(body);
    req.end();
  });
}

async function httpGetFollow(url, headers, hops = 0) {
  const res = await httpRequest(url, { method: 'GET', headers, timeoutMs: 30000 });
  if (
    (res.status === 301 || res.status === 302 || res.status === 307 || res.status === 308) &&
    res.headers.location &&
    hops < 3
  ) {
    const next = new URL(res.headers.location, url).toString();
    return httpGetFollow(next, headers, hops + 1);
  }
  return res;
}

// ---------------------------------------------------------------------------
// wid из universal data страницы /messages (кэш 30 мин)
// ---------------------------------------------------------------------------

let widCache = { wid: '', at: 0 };

async function fetchWid(cookieHeader) {
  if (widCache.wid && Date.now() - widCache.at < 30 * 60 * 1000) return widCache.wid;
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (attempt > 1) {
      await new Promise((r) => setTimeout(r, 600 * 3 ** (attempt - 2)));
    }
    try {
      const res = await httpGetFollow('https://www.tiktok.com/messages', {
        Cookie: cookieHeader,
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      });
      if (res.status !== 200) throw new Error(`messages-page-${res.status}`);
      const html = res.body.toString('utf8');
      const match = html.match(
        /<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i,
      );
      if (!match) throw new Error('no-universal-data');
      const data = JSON.parse(match[1].trim());
      const wid = data?.__DEFAULT_SCOPE__?.['webapp.app-context']?.wid;
      if (typeof wid !== 'string' || !wid) throw new Error('no-wid');
      widCache = { wid, at: Date.now() };
      return wid;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('wid-unavailable');
}

function encodeTags(tags) {
  return tags.map(([key, value]) =>
    Buffer.concat([
      bytesField(1, key),
      value === null || value === undefined ? Buffer.alloc(0) : bytesField(2, value),
    ]),
  );
}

// IM Request-конверт (порт tca-js protocol/context.ts): seq, headers map,
// ответ Resp{1 cmd,2 seq,3 status,4 error,6 body{cmd:payload}}.
let imSeq = 10000;

function buildImRequest(cmd, bodyField, body, deviceId, userAgent) {
  const parts = [
    varField(1, cmd),
    varField(2, imSeq++),
    bytesField(3, '1.8.5'),
    bytesField(4, ''),
    varField(5, 3),
    varField(6, 0),
    bytesField(7, 'feffaa1:master'),
    bytesField(8, bytesField(bodyField, body)),
    bytesField(9, deviceId),
    bytesField(11, 'web'),
  ];
  for (const h of encodeTags([
    ['aid', IM_AID],
    ['app_name', 'tiktok_web'],
    ['channel', 'web'],
    ['device_platform', 'web_pc'],
    ['device_id', deviceId],
    ['user_is_login', 'true'],
    ['user_agent', userAgent],
  ])) {
    parts.push(bytesField(15, h));
  }
  parts.push(varField(18, 1));
  return Buffer.concat(parts);
}

function ticketGuardHeaders(guard, path) {
  const timestamp = Math.floor(Date.now() / 1000);
  const message = `ticket=${guard.ticket}&path=${path}&timestamp=${timestamp}`;
  const reqSign = crypto
    .sign('sha256', Buffer.from(message), crypto.createPrivateKey(guard.privateKey))
    .toString('base64');
  const jwk = crypto.createPublicKey(guard.publicKey).export({ format: 'jwk' });
  const pubPoint = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x || '', 'base64url'),
    Buffer.from(jwk.y || '', 'base64url'),
  ]).toString('base64');
  const clientData = {
    ts_sign: guard.tsSign,
    req_content: 'ticket,path,timestamp',
    req_sign: reqSign,
    timestamp,
  };
  return {
    'tt-ticket-guard-client-data': Buffer.from(JSON.stringify(clientData)).toString('base64'),
    'tt-ticket-guard-public-key': pubPoint,
    'tt-ticket-guard-version': '2',
    'tt-ticket-guard-web-version': '1',
    'tt-ticket-guard-iteration-version': '0',
  };
}

function shapeOf(buf) {
  try {
    return parseMessage(buf)
      .map((f) =>
        f.wire === 0 ? `${f.num}=v${f.varint}` : `${f.num}:len${f.bytes ? f.bytes.length : 0}`,
      )
      .join(' ')
      .slice(0, 220);
  } catch {
    return '';
  }
}

async function imCall({
  path,
  cmd,
  body,
  bodyField = cmd,
  deviceId,
  userAgent,
  cookieHeader,
  ticketGuard,
}) {
  const url = `https://${IM_HOST}${path}?aid=${IM_AID}&version_code=1.0.0&app_name=tiktok_web&device_platform=web_pc`;
  const headers = {
    Cookie: cookieHeader,
    'User-Agent': userAgent,
    Referer: 'https://www.tiktok.com/',
    Origin: 'https://www.tiktok.com',
    Accept: 'application/x-protobuf',
    'Content-Type': 'application/x-protobuf',
  };
  if (ticketGuard && path === '/v1/message/send') {
    Object.assign(headers, ticketGuardHeaders(ticketGuard, path));
  }
  const res = await httpRequest(url, {
    method: 'POST',
    headers,
    body: buildImRequest(cmd, bodyField, body, deviceId, userAgent),
  });
  const ctype = String(res.headers?.['content-type'] || '');
  if (/json/i.test(ctype)) {
    let gwStatus = null;
    try {
      gwStatus = JSON.parse(res.body.toString('utf8'))?.status_code ?? null;
    } catch {}
    return {
      status: -1,
      gatewayStatus: gwStatus,
      desc: `gateway-json-${gwStatus}`,
      body: Buffer.alloc(0),
      httpStatus: res.status,
      shape: '',
    };
  }
  if (res.status !== 200) {
    return {
      status: -1,
      gatewayStatus: null,
      desc: `http-${res.status}`,
      body: Buffer.alloc(0),
      httpStatus: res.status,
      shape: '',
    };
  }
  const fields = parseMessage(res.body);
  const status = Number(firstVarint(fields, 3) || 0);
  const desc = strOf(firstBytes(fields, 4));
  const respBody = firstBytes(fields, 6);
  let payload = Buffer.alloc(0);
  if (respBody) {
    const inner = parseMessage(respBody);
    payload = firstBytes(inner, cmd) || firstBytes(inner, bodyField) || Buffer.alloc(0);
  }
  return { status, desc, body: payload, httpStatus: res.status, shape: shapeOf(payload) };
}

// ---------------------------------------------------------------------------
// upload_config → ImageX Apply → Upload → Commit
// ---------------------------------------------------------------------------

function awsPercentEncode(s) {
  let out = '';
  for (const ch of String(s)) {
    if (/^[A-Za-z0-9\-_.~]$/.test(ch)) out += ch;
    else {
      for (const b of Buffer.from(ch, 'utf8')) {
        out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
      }
    }
  }
  return out;
}

function canonicalQuery(params) {
  return [...params]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${awsPercentEncode(v)}`)
    .join('&');
}

function sha256Hex(data) {
  return crypto
    .createHash('sha256')
    .update(data || Buffer.alloc(0))
    .digest('hex');
}

function buildMediaAuthorization({
  method,
  rawQuery,
  body,
  contentType,
  includeContentType,
  includeContentSha256,
  cfg,
}) {
  const now = new Date();
  const amzDate = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const dateScope = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body || Buffer.alloc(0));
  const headerLines = [`x-amz-date:${amzDate}`, `x-amz-security-token:${cfg.securityToken.trim()}`];
  const signedHeaders = ['x-amz-date', 'x-amz-security-token'];
  if (includeContentType) {
    headerLines.push(`content-type:${contentType}`);
    signedHeaders.push('content-type');
  }
  if (includeContentSha256) {
    headerLines.push(`x-amz-content-sha256:${payloadHash}`);
    signedHeaders.push('x-amz-content-sha256');
  }
  headerLines.sort();
  signedHeaders.sort();
  const canonicalRequest = [
    method,
    '/',
    rawQuery,
    headerLines.join('\n') + '\n',
    signedHeaders.join(';'),
    payloadHash,
  ].join('\n');
  const scope = `${dateScope}/cn-north-1/imagex/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(Buffer.from(canonicalRequest, 'utf8')),
  ].join('\n');
  const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
  let signingKey = hmac(Buffer.from(`AWS4${cfg.secretKey}`, 'utf8'), dateScope);
  signingKey = hmac(signingKey, 'cn-north-1');
  signingKey = hmac(signingKey, 'imagex');
  signingKey = hmac(signingKey, 'aws4_request');
  const signature = hmac(signingKey, stringToSign).toString('hex');
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders.join(';')}, Signature=${signature}`;
  return { amzDate, payloadHash, authorization };
}

function normalizedExtension(fileName, mime) {
  const m = String(fileName || '')
    .toLowerCase()
    .match(/(\.[a-z0-9]+)$/);
  if (m) return m[1];
  switch (mime) {
    case 'image/jpeg':
      return '.jpg';
    case 'image/png':
      return '.png';
    case 'image/gif':
      return '.gif';
    case 'image/webp':
      return '.webp';
    default:
      return '.bin';
  }
}

function normalizedFileName(fileName, mime) {
  const base = String(fileName || '')
    .split(/[\\/]/)
    .pop()
    .trim();
  if (!base || base === '.') return `image${normalizedExtension('', mime)}`;
  if (!/\.[a-z0-9]+$/i.test(base)) return base + normalizedExtension('', mime);
  return base;
}

async function fetchUploadConfig({ deviceId, userAgent, cookieHeader }) {
  const r = await imCall({
    path: '/v1/media/upload_config',
    cmd: 2059,
    body: Buffer.alloc(0),
    deviceId,
    userAgent,
    cookieHeader,
  });
  if (r.status !== 0) throw new Error(`upload-config-status-${r.status}`);
  const entries = allBytes(parseMessage(r.body), 1).map((entryBuf) => {
    const f = parseMessage(entryBuf);
    return {
      uploadKind: Number(firstVarint(f, 1) || 0),
      serviceId: strOf(firstBytes(f, 2)),
      host: strOf(firstBytes(f, 3)),
      accessKeyId: strOf(firstBytes(f, 6)),
      securityToken: strOf(firstBytes(f, 7)),
      secretKey: strOf(firstBytes(f, 8)),
    };
  });
  const cfg = entries.find(
    (e) =>
      e.serviceId &&
      e.host &&
      e.accessKeyId &&
      e.securityToken &&
      e.secretKey &&
      (e.uploadKind === 1 || e.host.includes('imagex-upload')),
  );
  if (!cfg) throw new Error('no-image-upload-config');
  return cfg;
}

async function applyImageUpload(cfg, { fileName, mime, size }) {
  const rawQuery = canonicalQuery([
    ['Action', 'ApplyImageUpload'],
    ['FileExtension', normalizedExtension(fileName, mime)],
    ['FileSize', String(size)],
    ['ServiceId', cfg.serviceId],
    ['Version', '2018-08-01'],
    ['s', randomUploadId(11)],
  ]);
  const { amzDate, authorization } = buildMediaAuthorization({
    method: 'GET',
    host: cfg.host,
    rawQuery,
    body: null,
    contentType: '',
    includeContentType: false,
    includeContentSha256: false,
    cfg,
  });
  const res = await httpRequest(`https://${cfg.host}/?${rawQuery}`, {
    method: 'GET',
    headers: {
      'User-Agent': DEFAULT_USER_AGENT,
      Accept: 'application/json',
      Authorization: authorization,
      'x-amz-date': amzDate,
      'x-amz-security-token': cfg.securityToken,
    },
  });
  if (res.status !== 200) throw new Error(`apply-http-${res.status}`);
  const json = JSON.parse(res.body.toString('utf8'));
  const err = json?.ResponseMetadata?.Error;
  if (err) throw new Error(`apply-error-${String(err.Code || 'unknown').slice(0, 40)}`);
  const ua = json?.Result?.UploadAddress;
  const si = ua?.StoreInfos?.[0];
  if (!ua || !si?.StoreUri || !si?.Auth || !ua?.UploadHosts?.[0] || !ua?.SessionKey) {
    throw new Error('apply-no-address');
  }
  return {
    storeUri: si.StoreUri,
    auth: si.Auth,
    uploadHost: ua.UploadHosts[0],
    sessionKey: ua.SessionKey,
  };
}

async function uploadImageBytes(applied, data, ownId) {
  const res = await httpRequest(`https://${applied.uploadHost}/upload/v1/${applied.storeUri}`, {
    method: 'POST',
    headers: {
      'User-Agent': DEFAULT_USER_AGENT,
      Authorization: applied.auth,
      'Content-CRC32': crc32Hex(data),
      ...(ownId ? { 'X-Storage-U': ownId } : {}),
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="undefined"',
    },
    body: data,
    timeoutMs: 60000,
  });
  if (res.status !== 200) throw new Error(`upload-http-${res.status}`);
  let json = null;
  try {
    json = JSON.parse(res.body.toString('utf8'));
  } catch {}
  if (json && typeof json.code === 'number' && json.code !== 2000) {
    throw new Error(`upload-code-${json.code}`);
  }
}

async function commitImageUpload(cfg, sessionKey, storeUri, fallback) {
  // Go-вариант (matrix-tiktok): commit с Encryption cipher_v2.
  // Plain-вариант (без Encryption) сервер режет на конверте (200001).
  const body = Buffer.from(
    JSON.stringify({
      SessionKey: sessionKey,
      Functions: [{ name: 'Encryption', input: { Config: { copies: 'cipher_v2' } } }],
    }),
    'utf8',
  );
  const rawQuery = canonicalQuery([
    ['Action', 'CommitImageUpload'],
    ['ServiceId', cfg.serviceId],
    ['Version', '2018-08-01'],
  ]);
  const { amzDate, payloadHash, authorization } = buildMediaAuthorization({
    method: 'POST',
    host: cfg.host,
    rawQuery,
    body,
    contentType: 'application/json',
    includeContentType: true,
    includeContentSha256: true,
    cfg,
  });
  const res = await httpRequest(`https://${cfg.host}/?${rawQuery}`, {
    method: 'POST',
    headers: {
      'User-Agent': DEFAULT_USER_AGENT,
      Accept: 'application/json',
      Authorization: authorization,
      'x-amz-date': amzDate,
      'x-amz-security-token': cfg.securityToken,
      'Content-Type': 'application/json',
      'x-amz-content-sha256': payloadHash,
    },
    body,
  });
  if (res.status !== 200) throw new Error(`commit-http-${res.status}`);
  const json = JSON.parse(res.body.toString('utf8'));
  const err = json?.ResponseMetadata?.Error;
  if (err) throw new Error(`commit-error-${String(err.Code || 'unknown').slice(0, 40)}`);
  const enc = json?.Result?.Results?.[0]?.Encryption;
  if (!enc?.Uri || !enc?.SecretKey) throw new Error('commit-no-encryption');
  const parseIntSafe = (v) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : 0;
  };
  const out = {
    uri: enc.Uri,
    pluginUri: '',
    decryptKey: enc.SecretKey,
    width: parseIntSafe(enc.Extra?.img_width) || fallback.width || 0,
    height: parseIntSafe(enc.Extra?.img_height) || fallback.height || 0,
    size: parseIntSafe(enc.Extra?.img_size) || fallback.size || 0,
  };
  const plugin = json?.Result?.PluginResult?.[0];
  if (plugin) {
    if (plugin.ImageWidth > 0) out.width = plugin.ImageWidth;
    if (plugin.ImageHeight > 0) out.height = plugin.ImageHeight;
    if (plugin.ImageSize > 0) out.size = plugin.ImageSize;
    if (typeof plugin.ImageUri === 'string') out.pluginUri = plugin.ImageUri;
  }
  return out;
}

// ---------------------------------------------------------------------------
// DPoP (ES256)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// SendMessage (private_image)
// ---------------------------------------------------------------------------

function buildSendBody({ image, conversationId, shortId, isGroup, clientMsgId }) {
  const uri = image.uri;
  const asset = Buffer.concat([
    bytesField(1, uri),
    bytesField(5, Buffer.concat([varField(1, image.width || 0), varField(2, image.height || 0)])),
    ...(image.decryptKey ? [bytesField(6, image.decryptKey)] : []),
    varField(7, 0),
  ]);
  const localized = (text) => bytesField(1, text);
  const displayTexts = Buffer.concat([
    bytesField(1, localized('You sent a 📷')),
    bytesField(2, localized('sent a 📷')),
    bytesField(3, localized('[Photo]')),
  ]);
  const props = encodeTags([
    ['image_width', String(image.width || 0)],
    ['image_height', String(image.height || 0)],
    ...(image.decryptKey ? [['decrypt_key', image.decryptKey]] : []),
    ['quote_preview', 'dm_cam_preview_photo'],
    ['sender_preview', 'sender_preview'],
  ]);
  const entry = Buffer.concat([bytesField(1, uri), ...props.map((p) => bytesField(2, p))]);
  const metadataList = bytesField(1, entry);
  const privateImage = Buffer.concat([
    bytesField(1, asset),
    bytesField(3, displayTexts),
    bytesField(200, metadataList),
  ]);
  const attachment = bytesField(4, privateImage);
  const fileInfo = Buffer.concat([
    varField(1, image.width || 0),
    varField(2, image.height || 0),
    varField(4, image.size || 0),
    bytesField(5, image.fileName),
  ]);
  const summary = Buffer.concat([
    varField(1, 1),
    bytesField(2, uri),
    ...(image.decryptKey ? [bytesField(3, image.decryptKey)] : []),
    bytesField(10, fileInfo),
  ]);

  const parts = [
    bytesField(1, conversationId),
    varField(2, isGroup ? 2 : 1),
    varField(3, BigInt(shortId || '0')),
    bytesField(4, Buffer.alloc(0)),
  ];
  for (const tag of encodeTags([
    ['s:mentioned_users', ''],
    ['s:client_message_id', clientMsgId],
  ])) {
    parts.push(bytesField(5, tag));
  }
  parts.push(
    varField(6, 1802),
    bytesField(7, 'deprecated'),
    bytesField(8, clientMsgId),
    bytesField(13, attachment),
    bytesField(14, 'private_image'),
    bytesField(17, summary),
  );
  return Buffer.concat(parts);
}

// Статус серверной проверки сообщения из ответа send (без значений):
// inner field3 и JSON check_message.status_code/raw_check_code.
function sendCheckInfo(body) {
  const info = { status: null, code: null, raw: null };
  try {
    if (!body || !body.length) return info;
    for (const outer of [6, 8]) {
      const payload = firstBytes(parseMessage(body), outer);
      if (!payload) continue;
      const inner = firstBytes(parseMessage(payload), 100);
      if (!inner) continue;
      const fields = parseMessage(inner);
      const f3 = firstVarint(fields, 3);
      info.status = f3 === null ? null : Number(f3);
      const f6 = firstBytes(fields, 6);
      if (f6) {
        try {
          const parsed = JSON.parse(f6.toString('utf8'));
          let check = parsed && typeof parsed === 'object' ? parsed : null;
          if (check && typeof check.check_message === 'string') {
            check = JSON.parse(check.check_message);
          } else if (check && check.check_message && typeof check.check_message === 'object') {
            check = check.check_message;
          }
          if (check && typeof check.status_code === 'number') {
            info.code = check.status_code;
            info.raw = typeof check.raw_check_code === 'number' ? check.raw_check_code : null;
          }
        } catch {}
      }
      return info;
    }
  } catch {}
  return info;
}

function extractServerMessageId(body) {
  if (!body || !body.length) return '';
  for (const outer of [6, 8]) {
    const payload = firstBytes(parseMessage(body), outer);
    if (!payload) continue;
    const inner = firstBytes(parseMessage(payload), 100);
    if (!inner) continue;
    const fields = parseMessage(inner);
    const asBytes = firstBytes(fields, 1);
    if (asBytes && asBytes.length) return asBytes.toString('utf8');
    const asVarint = firstVarint(fields, 1);
    if (asVarint) return asVarint.toString();
  }
  return '';
}

/**
 * Полный путь: wid → upload_config → Apply → Upload → Commit → Send.
 * Возвращает санитизированный результат (без URI/ключей/ID в логах — только
 * длины и коды).
 */
function dedupCookieHeader(header) {
  const seen = new Set();
  const parts = [];
  for (const part of String(header || '').split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const name = trimmed.split('=')[0].trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    parts.push(trimmed);
  }
  return parts.join('; ');
}

async function sendPrivateImage({
  data,
  mime,
  name,
  width,
  height,
  cookieHeader,
  conversationId,
  shortId,
  isGroup,
  ticketGuard,
  ownId,
}) {
  let stage = 'wid';
  try {
    if (!Buffer.isBuffer(data) || !data.length) {
      return { ok: false, reason: 'empty-data', stage, attempted: false };
    }
    if (!cookieHeader) return { ok: false, reason: 'no-cookies', stage, attempted: false };
    if (!conversationId) return { ok: false, reason: 'no-conversation', stage, attempted: false };
    if (!/^\d{1,20}$/.test(String(shortId || ''))) {
      return { ok: false, reason: 'no-short-id', stage, attempted: false };
    }
    cookieHeader = dedupCookieHeader(cookieHeader);

    const userAgent = DEFAULT_USER_AGENT;

    const deviceId = await fetchWid(cookieHeader);

    stage = 'upload-config';
    const cfg = await fetchUploadConfig({ deviceId, userAgent, cookieHeader });

    stage = 'apply';
    const applied = await applyImageUpload(cfg, { fileName: name, mime, size: data.length });

    stage = 'upload-bytes';
    await uploadImageBytes(applied, data, ownId);

    stage = 'commit';
    const committed = await commitImageUpload(cfg, applied.sessionKey, applied.storeUri, {
      width,
      height,
      size: data.length,
    });
    const image = {
      ...committed,
      // Размер в FileInfo — фактическая длина файла (ImageSize из commit может отличаться).
      size: data.length,
      fileName: normalizedFileName(name, mime),
    };

    stage = 'send';
    const clientMsgId = crypto.randomUUID();
    const sendBody = buildSendBody({
      image,
      conversationId,
      shortId: String(shortId),
      isGroup: Boolean(isGroup),
      clientMsgId,
    });
    const r = await imCall({
      path: '/v1/message/send',
      cmd: 100,
      body: sendBody,
      deviceId,
      userAgent,
      cookieHeader,
      ticketGuard,
    });
    const serverId = extractServerMessageId(r.body);
    const check = sendCheckInfo(r.body);
    const rejected = r.status !== 0 || check.status === 3 || check.code === 3;
    if (rejected) {
      return {
        ok: false,
        reason:
          r.gatewayStatus != null
            ? `gateway-${r.gatewayStatus}`
            : r.status !== 0
              ? `send-status-${r.status}`
              : 'send-rejected',
        stage,
        attempted: true,
        via: 'dm-private-image',
        httpStatus: r.httpStatus,
        respStatus: r.status,
        hasServerId: Boolean(serverId),
        checkStatus: check.status,
        checkCode: check.code,
        rawCheckCode: check.raw,
        uriLen: image.uri.length,
        decryptKeyLen: image.decryptKey.length,
      };
    }
    return {
      ok: true,
      via: 'dm-private-image',
      attempted: true,
      stage: 'done',
      hasServerId: Boolean(serverId),
      serverMessageIdLen: serverId ? serverId.length : 0,
      respStatus: r.status,
      checkStatus: check.status,
      checkCode: check.code,
      rawCheckCode: check.raw,
      width: image.width,
      height: image.height,
      size: image.size,
      uriLen: image.uri.length,
      decryptKeyLen: image.decryptKey.length,
    };
  } catch (err) {
    return {
      ok: false,
      reason: String(err?.message || err).slice(0, 80),
      stage,
      attempted: stage === 'send',
      via: 'dm-private-image',
      errorName: err?.name || '',
    };
  }
}

module.exports = { sendPrivateImage };
