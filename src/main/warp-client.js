'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const dpiBypass = require('./dpi-bypass');
const logger = require('./logger');

/**
 * Клиент бесплатной регистрации Cloudflare WARP и пул узлов для обхода в РФ.
 *
 * Ключи WireGuard (Curve25519 / X25519) генерируются локально средствами
 * Node.js crypto. При регистрации через api.cloudflareclient.com используется
 * резервный DoH-резолв на случай подмены DNS провайдером.
 */

const WARP_PEER_PUBLIC_KEY = 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=';
const WARP_API_PATHS = ['/v0a2483/reg', '/v0a2158/reg'];
const WARP_CLIENT_VERSION = 'a-6.30-3596';
const WARP_REGISTER_TIMEOUT_MS = 9000;

/**
 * Разнообразный пул anycast-узлов Cloudflare WARP по разным подсетям и портам.
 * В РФ часть провайдеров режет стандартный порт 2408 или подсеть 162.159.192.x,
 * поэтому альтернативные порты (854, 894, 908, 1074, 2371, 4500, 7559 и др.)
 * и подсети 188.114.96–99.x / 162.159.193–195.x дают заметно выше шанс успеха.
 */
const WARP_ENDPOINTS = [
  { host: '162.159.192.1', port: 2408 },
  { host: '188.114.96.3', port: 894 },
  { host: '162.159.193.10', port: 4500 },
  { host: '188.114.97.7', port: 908 },
  { host: '162.159.195.1', port: 1701 },
  { host: '188.114.98.2', port: 1074 },
  { host: '188.114.99.4', port: 2371 },
  { host: '162.159.192.8', port: 854 },
  { host: '188.114.96.1', port: 500 },
  { host: '162.159.193.5', port: 3138 },
  { host: '188.114.97.2', port: 4198 },
  { host: '162.159.195.6', port: 7559 },
  { host: '188.114.98.6', port: 8854 },
  { host: '162.159.192.4', port: 939 },
  { host: '188.114.99.9', port: 2408 },
];

/** Генерация пары ключей WireGuard (raw 32-byte X25519 в base64). */
function generateWireGuardKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const privDer = privateKey.export({ type: 'pkcs8', format: 'der' });
  const pubDer = publicKey.export({ type: 'spki', format: 'der' });
  const rawPriv = privDer.subarray(privDer.length - 32);
  const rawPub = pubDer.subarray(pubDer.length - 32);
  return {
    privateKey: rawPriv.toString('base64'),
    publicKey: rawPub.toString('base64'),
  };
}

/** Извлечь 3 байта WireGuard reserved из base64 client_id Cloudflare WARP. */
function decodeWarpReserved(clientId) {
  const clean = String(clientId || '').trim();
  if (!clean) return [0, 0, 0];
  try {
    const buf = Buffer.from(clean, 'base64');
    if (buf.length >= 3) return [buf[0], buf[1], buf[2]];
  } catch {
    /* вернём нулевой reserved */
  }
  return [0, 0, 0];
}

function normalizeCidr(ip, isV6) {
  const text = String(ip || '').trim();
  if (!text) return '';
  if (text.includes('/')) return text;
  return isV6 ? `${text}/128` : `${text}/32`;
}

function postJson(targetUrl, bodyText, { connectHost = '', servername = '', timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (err) {
      reject(err);
      return;
    }

    const isHttp = parsed.protocol === 'http:';
    if (isHttp && process.env.OCTO_E2E !== '1') {
      reject(new Error('WARP API требует HTTPS'));
      return;
    }

    const transport = isHttp ? http : https;
    const req = transport.request(
      {
        hostname: connectHost || parsed.hostname,
        port: parsed.port || (isHttp ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        timeout: timeoutMs || WARP_REGISTER_TIMEOUT_MS,
        headers: {
          Host: parsed.host,
          'Content-Type': 'application/json; charset=UTF-8',
          'Content-Length': Buffer.byteLength(bodyText),
          'CF-Client-Version': WARP_CLIENT_VERSION,
          'User-Agent': 'okhttp/3.12.1',
          Accept: 'application/json',
        },
        ...(!isHttp && servername ? { servername } : {}),
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size <= 256 * 1024) chunks.push(chunk);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`WARP API HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error('WARP API вернул некорректный JSON'));
          }
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('Таймаут регистрации WARP'));
    });
    req.on('error', reject);
    req.write(bodyText);
    req.end();
  });
}

function parseWarpResponse(json, keys) {
  const cfg = json?.config || {};
  const iface = cfg.interface || {};
  const addrs = iface.addresses || {};
  const peer = Array.isArray(cfg.peers) ? cfg.peers[0] : null;
  const clientId = String(cfg.client_id || '').trim();
  const v4 = normalizeCidr(addrs.v4 || '172.16.0.2', false);
  const v6 = normalizeCidr(addrs.v6 || '', true);
  const peerPublicKey = String(peer?.public_key || WARP_PEER_PUBLIC_KEY).trim();

  if (!v4 || !keys.privateKey) {
    throw new Error('WARP API не вернул параметры интерфейса');
  }

  return {
    privateKey: keys.privateKey,
    publicKey: keys.publicKey,
    peerPublicKey,
    v4,
    v6,
    clientId,
    reserved: decodeWarpReserved(clientId),
    createdAt: Date.now(),
  };
}

/**
 * Зарегистрировать новый бесплатный аккаунт Cloudflare WARP.
 * При неудаче прямого HTTPS пробует резолв через DoH (обход DNS-подмены).
 */
async function registerWarp({ apiBaseUrl, timeoutMs = WARP_REGISTER_TIMEOUT_MS } = {}) {
  const keys = generateWireGuardKeyPair();
  const bodyText = JSON.stringify({
    key: keys.publicKey,
    install_id: '',
    fcm_token: '',
    tos: new Date().toISOString(),
    model: 'PC',
    type: 'Android',
    locale: 'en_US',
  });

  const override = String(apiBaseUrl || process.env.OCTO_WARP_API_URL || '').trim();
  const targets = override
    ? [override]
    : WARP_API_PATHS.map((suffix) => `https://api.cloudflareclient.com${suffix}`);

  let lastError = null;

  for (const target of targets) {
    try {
      const json = await postJson(target, bodyText, { timeoutMs });
      const profile = parseWarpResponse(json, keys);
      logger.info('bypass', 'WARP registered', { hasV6: Boolean(profile.v6) });
      return profile;
    } catch (err) {
      lastError = err;
      logger.warn('bypass', 'WARP direct registration attempt failed', {
        err: err?.message,
      });
    }

    // Если системный DNS подменил api.cloudflareclient.com — пробуем через DoH напрямую по IP.
    if (!override && process.env.OCTO_E2E !== '1') {
      try {
        const parsed = new URL(target);
        const resolvedIp = await dpiBypass.resolveTargetHost(parsed.hostname);
        if (resolvedIp && resolvedIp !== parsed.hostname && !dpiBypass.isPrivateHost(resolvedIp)) {
          const json = await postJson(target, bodyText, {
            connectHost: resolvedIp,
            servername: parsed.hostname,
            timeoutMs,
          });
          const profile = parseWarpResponse(json, keys);
          logger.info('bypass', 'WARP registered via DoH fallback', { hasV6: Boolean(profile.v6) });
          return profile;
        }
      } catch (err) {
        lastError = err;
        logger.warn('bypass', 'WARP DoH registration attempt failed', {
          err: err?.message,
        });
      }
    }
  }

  throw lastError || new Error('Не удалось зарегистрировать Cloudflare WARP');
}

/** Список узлов WARP начиная с индекса startIndex (циклический перебор). */
function getEndpointCandidates(startIndex = 0, limit = WARP_ENDPOINTS.length) {
  const total = WARP_ENDPOINTS.length;
  const base = (((Number(startIndex) || 0) % total) + total) % total;
  const count = Math.min(total, Math.max(1, Number(limit) || total));
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const idx = (base + i) % total;
    out.push({ index: idx, ...WARP_ENDPOINTS[idx] });
  }
  return out;
}

module.exports = {
  WARP_PEER_PUBLIC_KEY,
  WARP_ENDPOINTS,
  generateWireGuardKeyPair,
  decodeWarpReserved,
  registerWarp,
  getEndpointCandidates,
};
