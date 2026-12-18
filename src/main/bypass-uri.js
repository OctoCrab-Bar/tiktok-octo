'use strict';

const crypto = require('node:crypto');

/**
 * Парсер прокси-ссылок и подписок + генератор конфигурации sing-box (1.12+).
 *
 * Поддерживает форматы vless://, trojan://, ss://, hy2://, hysteria2://,
 * vmess://, tuic://, wg://, wireguard://, socks5://, http://, https://,
 * а также многострочные и base64-кодированные подписки и автовыбор узла (urltest).
 *
 * Модуль чистый (без Electron и сети), поэтому покрывается быстрыми unit-тестами.
 */

const AUTO_NODE_ID = '__auto__';
const MAX_SUBSCRIPTION_NODES = 120;
const MAX_MULTI_OUTBOUNDS = 24;
const VALID_UTLS_FINGERPRINTS = new Set([
  'chrome',
  'firefox',
  'edge',
  'safari',
  '360',
  'qq',
  'ios',
  'android',
  'random',
  'randomized',
]);
const VALID_VLESS_FLOWS = new Set(['xtls-rprx-vision', 'xtls-rprx-vision-udp443']);
const VALID_PACKET_ENCODINGS = new Set(['xudp', 'packetaddr']);
const SUPPORTED_SCHEMES = new Set([
  'vless:',
  'trojan:',
  'ss:',
  'hy2:',
  'hysteria2:',
  'vmess:',
  'tuic:',
  'wg:',
  'wireguard:',
  'socks:',
  'socks5:',
  'http:',
  'https:',
]);
const RESTRICTED_REGION_NAME_RE =
  /(?:🇷🇺|🇧🇾|🇮🇷|🇨🇳|🇰🇵|(?<![a-zа-яё])(?:russia|россия|moscow|москва|saint[- ]?petersburg|санкт[- ]?петербург|spb|novosibirsk|новосибирск|kazan|казань|ekaterinburg|екатеринбург|belarus|беларусь|minsk|минск)(?![a-zа-яё]))/iu;
const RESTRICTED_REGION_CODE_RE = /(?<![A-Za-z])(?:RU|RUS|BY)(?![A-Za-z])/;

function decodeSafe(value) {
  if (!value) return '';
  try {
    return decodeURIComponent(String(value));
  } catch {
    return String(value);
  }
}

function normalizeBase64Key(value) {
  return String(value || '')
    .trim()
    .replace(/ /g, '+');
}

function normalizeRealityPublicKey(value) {
  return String(value || '')
    .trim()
    .replace(/ /g, '+')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function decodeBase64Flexible(input) {
  const clean = String(input || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return null;
  const pad = (4 - (clean.length % 4)) % 4;
  try {
    return Buffer.from(`${clean}${'='.repeat(pad)}`, 'base64');
  } catch {
    return null;
  }
}

function parsePort(raw, fallback = 0) {
  const num = Number(raw);
  if (Number.isInteger(num) && num >= 1 && num <= 65535) return num;
  return fallback;
}

function isTruthyFlag(value) {
  const text = String(value || '')
    .trim()
    .toLowerCase();
  return text === '1' || text === 'true' || text === 'yes';
}

function splitCsv(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function makeNodeId(type, host, port, raw) {
  const hash = crypto
    .createHash('sha256')
    .update(`${type}|${host}|${port}|${raw}`)
    .digest('hex')
    .slice(0, 12);
  return `${type}-${hash}`;
}

function stripBrackets(host) {
  const text = String(host || '').trim();
  if (text.startsWith('[') && text.endsWith(']')) return text.slice(1, -1);
  return text;
}

function defaultName(type, host, port) {
  return `${type.toUpperCase()} ${host}:${port}`;
}

function parseTransport(params, rawType) {
  const type = String(rawType || params.get('type') || params.get('net') || 'tcp')
    .trim()
    .toLowerCase();
  if (!type || type === 'tcp' || type === 'raw' || type === 'none') {
    return { ok: true, value: null };
  }

  const path = params.get('path') || '';
  const host = params.get('host') || '';
  const serviceName = params.get('serviceName') || params.get('service_name') || '';

  if (type === 'ws' || type === 'websocket') {
    const transport = {
      type: 'ws',
      path: path || '/',
    };
    if (host) transport.headers = { Host: host };
    return { ok: true, value: transport };
  }

  if (type === 'grpc') {
    const name = serviceName || path.replace(/^\/+/, '');
    return {
      ok: true,
      value: {
        type: 'grpc',
        ...(name ? { service_name: name } : {}),
      },
    };
  }

  if (type === 'http' || type === 'h2') {
    const hosts = splitCsv(host);
    return {
      ok: true,
      value: {
        type: 'http',
        ...(hosts.length ? { host: hosts } : {}),
        ...(path ? { path } : {}),
      },
    };
  }

  if (type === 'httpupgrade') {
    return {
      ok: true,
      value: {
        type: 'httpupgrade',
        ...(host ? { host } : {}),
        path: path || '/',
      },
    };
  }

  return { ok: false, error: `Неподдерживаемый транспорт: ${type}` };
}

function sanitizeFingerprint(fp, fallback = '') {
  const clean = String(fp || '')
    .trim()
    .toLowerCase();
  return VALID_UTLS_FINGERPRINTS.has(clean) ? clean : fallback;
}

function parseTlsFromParams(params, host, { defaultEnabled = false } = {}) {
  const security = String(params.get('security') || '')
    .trim()
    .toLowerCase();
  const sni = (params.get('sni') || params.get('peer') || '').trim() || host;
  const fp = String(params.get('fp') || params.get('fingerprint') || '').trim();
  const alpn = splitCsv(params.get('alpn') || '');
  const insecure =
    isTruthyFlag(params.get('allowInsecure')) ||
    isTruthyFlag(params.get('insecure')) ||
    isTruthyFlag(params.get('allow_insecure'));

  if (security === 'reality') {
    const publicKey = normalizeRealityPublicKey(
      params.get('pbk') || params.get('public_key') || '',
    );
    if (!publicKey) return { ok: false, error: 'Reality: не указан публичный ключ (pbk)' };
    const decodedKey = decodeBase64Flexible(publicKey);
    if (!decodedKey || decodedKey.length !== 32) {
      return { ok: false, error: 'Reality: некорректный публичный ключ (pbk)' };
    }
    const rawShortId = String(params.get('sid') || params.get('short_id') || '').trim();
    let shortId = '';
    if (rawShortId) {
      if (!/^[0-9a-fA-F]{1,16}$/.test(rawShortId)) {
        return { ok: false, error: 'Reality: некорректный short_id (sid)' };
      }
      // sing-box требует чётную длину hex; нечётные короткие sid дополняем нулём как Xray.
      shortId = rawShortId.length % 2 === 1 ? `${rawShortId}0` : rawShortId;
    }
    const tls = {
      enabled: true,
      server_name: sni,
      utls: {
        enabled: true,
        fingerprint: sanitizeFingerprint(fp, 'chrome'),
      },
      reality: {
        enabled: true,
        public_key: publicKey,
        ...(shortId ? { short_id: shortId } : {}),
      },
    };
    return { ok: true, value: tls };
  }

  const tlsWanted =
    security === 'tls' || security === 'xtls' || (defaultEnabled && security !== 'none');
  if (!tlsWanted) return { ok: true, value: null };

  const safeFp = sanitizeFingerprint(fp, '');
  const tls = {
    enabled: true,
    server_name: sni,
    ...(insecure ? { insecure: true } : {}),
    ...(alpn.length ? { alpn } : {}),
    ...(safeFp ? { utls: { enabled: true, fingerprint: safeFp } } : {}),
  };
  return { ok: true, value: tls };
}

function parseVless(url, raw) {
  const uuid = decodeSafe(url.username).trim();
  const host = stripBrackets(url.hostname);
  const port = parsePort(url.port, 443);
  if (!uuid || /\s/.test(uuid) || !host || !port) {
    return { ok: false, error: 'VLESS: неверный адрес или UUID' };
  }

  const params = url.searchParams;
  const tls = parseTlsFromParams(params, host, { defaultEnabled: false });
  if (!tls.ok) return tls;
  const transport = parseTransport(params);
  if (!transport.ok) return transport;

  const rawFlow = String(params.get('flow') || '').trim();
  // xtls-rprx-vision в sing-box работает только поверх чистого TCP + TLS/Reality.
  const flow =
    !transport.value && tls.value?.enabled && VALID_VLESS_FLOWS.has(rawFlow) ? rawFlow : '';
  const rawPacketEncoding = String(
    params.get('packetEncoding') || params.get('packet_encoding') || 'xudp',
  )
    .trim()
    .toLowerCase();
  const packetEncoding = VALID_PACKET_ENCODINGS.has(rawPacketEncoding) ? rawPacketEncoding : 'xudp';

  const outbound = {
    type: 'vless',
    tag: 'proxy-out',
    server: host,
    server_port: port,
    uuid,
    ...(flow ? { flow } : {}),
    ...(packetEncoding ? { packet_encoding: packetEncoding } : {}),
    ...(tls.value ? { tls: tls.value } : {}),
    ...(transport.value ? { transport: transport.value } : {}),
  };

  const name = decodeSafe(url.hash.slice(1)).trim() || defaultName('vless', host, port);
  return {
    ok: true,
    node: {
      id: makeNodeId('vless', host, port, raw),
      type: 'vless',
      name,
      host,
      port,
      raw,
      outbound,
      endpoint: null,
    },
  };
}

function parseTrojan(url, raw) {
  const password = decodeSafe(url.username);
  const host = stripBrackets(url.hostname);
  const port = parsePort(url.port, 443);
  if (!password || !host || !port) return { ok: false, error: 'Trojan: неверный адрес или пароль' };

  const params = url.searchParams;
  const tls = parseTlsFromParams(params, host, { defaultEnabled: true });
  if (!tls.ok) return tls;
  const transport = parseTransport(params);
  if (!transport.ok) return transport;

  const outbound = {
    type: 'trojan',
    tag: 'proxy-out',
    server: host,
    server_port: port,
    password,
    ...(tls.value ? { tls: tls.value } : {}),
    ...(transport.value ? { transport: transport.value } : {}),
  };

  const name = decodeSafe(url.hash.slice(1)).trim() || defaultName('trojan', host, port);
  return {
    ok: true,
    node: {
      id: makeNodeId('trojan', host, port, raw),
      type: 'trojan',
      name,
      host,
      port,
      raw,
      outbound,
      endpoint: null,
    },
  };
}

function parseShadowsocks(raw) {
  const hashIndex = raw.indexOf('#');
  const name = hashIndex >= 0 ? decodeSafe(raw.slice(hashIndex + 1)).trim() : '';
  const withoutHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
  const body = withoutHash.slice('ss://'.length);
  if (!body) return { ok: false, error: 'Shadowsocks: пустая ссылка' };

  let method = '';
  let password = '';
  let host = '';
  let port = 0;

  const atIndex = body.lastIndexOf('@');
  if (atIndex > 0) {
    const userPart = body.slice(0, atIndex);
    const hostPart = body.slice(atIndex + 1).split(/[/?]/)[0];

    let decodedUser = decodeSafe(userPart);
    if (!decodedUser.includes(':')) {
      const b64 = decodeBase64Flexible(userPart);
      if (b64) decodedUser = b64.toString('utf8');
    }
    const colon = decodedUser.indexOf(':');
    if (colon <= 0) return { ok: false, error: 'Shadowsocks: неверный метод/пароль' };
    method = decodedUser.slice(0, colon).trim();
    password = decodedUser.slice(colon + 1);

    let parsedHost;
    try {
      parsedHost = new URL(`http://${hostPart}`);
    } catch {
      return { ok: false, error: 'Shadowsocks: неверный адрес сервера' };
    }
    host = stripBrackets(parsedHost.hostname);
    port = parsePort(parsedHost.port, 0);
  } else {
    // Старый формат: ss://base64(method:password@host:port)#name
    const b64 = decodeBase64Flexible(body.split('?')[0]);
    if (!b64) return { ok: false, error: 'Shadowsocks: неверный base64' };
    const decoded = b64.toString('utf8');
    const lastAt = decoded.lastIndexOf('@');
    if (lastAt <= 0) return { ok: false, error: 'Shadowsocks: неверный формат ссылки' };
    const cred = decoded.slice(0, lastAt);
    const hostPart = decoded.slice(lastAt + 1);
    const colon = cred.indexOf(':');
    if (colon <= 0) return { ok: false, error: 'Shadowsocks: неверный метод/пароль' };
    method = cred.slice(0, colon).trim();
    password = cred.slice(colon + 1);
    let parsedHost;
    try {
      parsedHost = new URL(`http://${hostPart}`);
    } catch {
      return { ok: false, error: 'Shadowsocks: неверный адрес сервера' };
    }
    host = stripBrackets(parsedHost.hostname);
    port = parsePort(parsedHost.port, 0);
  }

  if (!method || !host || !port) {
    return { ok: false, error: 'Shadowsocks: не хватает метода, адреса или порта' };
  }

  const outbound = {
    type: 'shadowsocks',
    tag: 'proxy-out',
    server: host,
    server_port: port,
    method,
    password,
  };

  return {
    ok: true,
    node: {
      id: makeNodeId('shadowsocks', host, port, raw),
      type: 'shadowsocks',
      name: name || defaultName('ss', host, port),
      host,
      port,
      raw,
      outbound,
      endpoint: null,
    },
  };
}

function parseHysteria2(url, raw) {
  const password = decodeSafe(url.username || url.password);
  const host = stripBrackets(url.hostname);
  const port = parsePort(url.port, 443);
  if (!password || !host || !port) {
    return { ok: false, error: 'Hysteria2: неверный адрес или пароль' };
  }

  const params = url.searchParams;
  const sni = (params.get('sni') || '').trim() || host;
  const insecure =
    isTruthyFlag(params.get('insecure')) || isTruthyFlag(params.get('allowInsecure'));
  const alpn = splitCsv(params.get('alpn') || '');
  const obfsType = String(params.get('obfs') || '')
    .trim()
    .toLowerCase();
  const obfsPassword = params.get('obfs-password') || params.get('obfs_password') || '';

  const outbound = {
    type: 'hysteria2',
    tag: 'proxy-out',
    server: host,
    server_port: port,
    password,
    ...(obfsType === 'salamander' && obfsPassword
      ? { obfs: { type: 'salamander', password: obfsPassword } }
      : {}),
    tls: {
      enabled: true,
      server_name: sni,
      ...(insecure ? { insecure: true } : {}),
      ...(alpn.length ? { alpn } : {}),
    },
  };

  const name = decodeSafe(url.hash.slice(1)).trim() || defaultName('hy2', host, port);
  return {
    ok: true,
    node: {
      id: makeNodeId('hysteria2', host, port, raw),
      type: 'hysteria2',
      name,
      host,
      port,
      raw,
      outbound,
      endpoint: null,
    },
  };
}

function parseVmess(raw) {
  const body = raw.slice('vmess://'.length).trim();
  const decoded = decodeBase64Flexible(body);
  if (!decoded) return { ok: false, error: 'VMess: неверный base64' };

  let data;
  try {
    data = JSON.parse(decoded.toString('utf8'));
  } catch {
    return { ok: false, error: 'VMess: повреждённый JSON' };
  }

  const host = stripBrackets(data?.add);
  const port = parsePort(data?.port, 0);
  const uuid = String(data?.id || '').trim();
  if (!host || !port || !uuid) {
    return { ok: false, error: 'VMess: не хватает адреса, порта или UUID' };
  }

  const params = new URLSearchParams();
  if (data.net) params.set('type', String(data.net));
  if (data.path) params.set('path', String(data.path));
  if (data.host) params.set('host', String(data.host));
  if (data.tls === 'tls' || data.tls === true) params.set('security', 'tls');
  if (data.sni) params.set('sni', String(data.sni));
  if (data.fp) params.set('fp', String(data.fp));
  if (data.alpn) params.set('alpn', String(data.alpn));
  if (data.allowInsecure || data.insecure) params.set('insecure', '1');

  const tls = parseTlsFromParams(params, host, { defaultEnabled: false });
  if (!tls.ok) return tls;
  const transport = parseTransport(params, data.net);
  if (!transport.ok) return transport;

  const outbound = {
    type: 'vmess',
    tag: 'proxy-out',
    server: host,
    server_port: port,
    uuid,
    security: String(data.scy || 'auto').trim() || 'auto',
    alter_id: Number.isFinite(Number(data.aid)) ? Number(data.aid) : 0,
    packet_encoding: 'xudp',
    ...(tls.value ? { tls: tls.value } : {}),
    ...(transport.value ? { transport: transport.value } : {}),
  };

  const name = String(data.ps || '').trim() || defaultName('vmess', host, port);
  return {
    ok: true,
    node: {
      id: makeNodeId('vmess', host, port, raw),
      type: 'vmess',
      name,
      host,
      port,
      raw,
      outbound,
      endpoint: null,
    },
  };
}

function parseTuic(url, raw) {
  const uuid = decodeSafe(url.username);
  const password = decodeSafe(url.password);
  const host = stripBrackets(url.hostname);
  const port = parsePort(url.port, 443);
  if (!uuid || !host || !port) return { ok: false, error: 'TUIC: неверный адрес или UUID' };

  const params = url.searchParams;
  const sni = (params.get('sni') || '').trim() || host;
  const alpn = splitCsv(params.get('alpn') || 'h3');
  const insecure =
    isTruthyFlag(params.get('allow_insecure')) || isTruthyFlag(params.get('insecure'));
  const cc = String(params.get('congestion_control') || 'bbr').trim();

  const outbound = {
    type: 'tuic',
    tag: 'proxy-out',
    server: host,
    server_port: port,
    uuid,
    ...(password ? { password } : {}),
    congestion_control: cc,
    tls: {
      enabled: true,
      server_name: sni,
      ...(alpn.length ? { alpn } : {}),
      ...(insecure ? { insecure: true } : {}),
    },
  };

  const name = decodeSafe(url.hash.slice(1)).trim() || defaultName('tuic', host, port);
  return {
    ok: true,
    node: {
      id: makeNodeId('tuic', host, port, raw),
      type: 'tuic',
      name,
      host,
      port,
      raw,
      outbound,
      endpoint: null,
    },
  };
}

function parseReservedParam(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (/^\d+(?:,\d+){2,3}$/.test(text)) {
    const nums = text.split(',').map((n) => Number(n));
    if (nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return nums.slice(0, 3);
  }
  const buf = decodeBase64Flexible(text);
  if (buf && buf.length >= 3) return [buf[0], buf[1], buf[2]];
  return null;
}

function normalizeWireGuardAddresses(rawList) {
  return splitCsv(rawList).map((entry) => {
    if (entry.includes('/')) return entry;
    return entry.includes(':') ? `${entry}/128` : `${entry}/32`;
  });
}

function parseWireGuard(url, raw) {
  const privateKey = normalizeBase64Key(decodeSafe(url.username));
  const host = stripBrackets(url.hostname);
  const port = parsePort(url.port, 51820);
  const params = url.searchParams;
  const publicKey = normalizeBase64Key(
    params.get('publickey') || params.get('public_key') || params.get('peer_public_key') || '',
  );
  const addresses = normalizeWireGuardAddresses(
    params.get('address') || params.get('ip') || '172.16.0.2/32',
  );
  if (!privateKey || !publicKey || !host || !port || !addresses.length) {
    return { ok: false, error: 'WireGuard: не хватает ключей, адреса или порта' };
  }

  const psk = normalizeBase64Key(params.get('presharedkey') || params.get('pre_shared_key') || '');
  const mtuRaw = Number(params.get('mtu'));
  const mtu = Number.isInteger(mtuRaw) && mtuRaw >= 1200 && mtuRaw <= 1500 ? mtuRaw : 1280;
  const reserved = parseReservedParam(params.get('reserved') || '');

  const endpoint = {
    type: 'wireguard',
    tag: 'proxy-out',
    system: false,
    mtu,
    address: addresses,
    private_key: privateKey,
    peers: [
      {
        address: host,
        port,
        public_key: publicKey,
        ...(psk ? { pre_shared_key: psk } : {}),
        allowed_ips: ['0.0.0.0/0', '::/0'],
        persistent_keepalive_interval: 25,
        ...(reserved ? { reserved } : {}),
      },
    ],
  };

  const name = decodeSafe(url.hash.slice(1)).trim() || defaultName('wg', host, port);
  return {
    ok: true,
    node: {
      id: makeNodeId('wireguard', host, port, raw),
      type: 'wireguard',
      name,
      host,
      port,
      raw,
      outbound: null,
      endpoint,
    },
  };
}

function parseSimpleProxy(url, raw) {
  const scheme = url.protocol.toLowerCase();
  const host = stripBrackets(url.hostname);
  const isSocks = scheme === 'socks:' || scheme === 'socks5:';
  const defaultPort = isSocks ? 1080 : scheme === 'https:' ? 443 : 8080;
  const port = parsePort(url.port, defaultPort);
  if (!host || !port) return { ok: false, error: 'Прокси: неверный адрес или порт' };

  const username = decodeSafe(url.username);
  const password = decodeSafe(url.password);

  const outbound = isSocks
    ? {
        type: 'socks',
        tag: 'proxy-out',
        server: host,
        server_port: port,
        version: '5',
        ...(username ? { username, password } : {}),
      }
    : {
        type: 'http',
        tag: 'proxy-out',
        server: host,
        server_port: port,
        ...(username ? { username, password } : {}),
        ...(scheme === 'https:' ? { tls: { enabled: true, server_name: host } } : {}),
      };

  const type = isSocks ? 'socks' : 'http';
  const name = decodeSafe(url.hash.slice(1)).trim() || defaultName(type, host, port);
  return {
    ok: true,
    node: {
      id: makeNodeId(type, host, port, raw),
      type,
      name,
      host,
      port,
      raw,
      outbound,
      endpoint: null,
    },
  };
}

function parseShareUri(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return { ok: false, error: 'Пустая ссылка' };

  const lower = raw.toLowerCase();
  if (lower.startsWith('ss://')) return parseShadowsocks(raw);
  if (lower.startsWith('vmess://')) return parseVmess(raw);

  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: 'Некорректный формат ссылки' };
  }

  const protocol = url.protocol.toLowerCase();
  if (!SUPPORTED_SCHEMES.has(protocol)) {
    return { ok: false, error: `Неподдерживаемый протокол: ${protocol}` };
  }

  switch (protocol) {
    case 'vless:':
      return parseVless(url, raw);
    case 'trojan:':
      return parseTrojan(url, raw);
    case 'hy2:':
    case 'hysteria2:':
      return parseHysteria2(url, raw);
    case 'tuic:':
      return parseTuic(url, raw);
    case 'wg:':
    case 'wireguard:':
      return parseWireGuard(url, raw);
    case 'socks:':
    case 'socks5:':
    case 'http:':
    case 'https:':
      return parseSimpleProxy(url, raw);
    default:
      return { ok: false, error: `Неподдерживаемый протокол: ${protocol}` };
  }
}

function isSubscriptionUrl(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text || /\s/.test(text)) return false;
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== 'https:' &&
    !(process.env.OCTO_E2E === '1' && parsed.protocol === 'http:')
  ) {
    return false;
  }
  // http(s):// с портом и логином/паролем или без пути считаем обычным прокси только если нет пути/query;
  // но в поле обхода https:// URL без логина трактуем как подписку.
  return Boolean(parsed.hostname) && !parsed.username && !parsed.password;
}

function extractLinesFromSubscription(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return [];

  const splitLines = (value) =>
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));

  const directLines = splitLines(text);
  const looksLikeUris = directLines.some((line) => /^[a-z][a-z0-9+.-]*:\/\//i.test(line));
  if (looksLikeUris) return directLines;

  // Большинство подписок V2Ray/Clash отдают список ссылок целиком в base64.
  const decoded = decodeBase64Flexible(text);
  if (decoded) {
    const decodedText = decoded.toString('utf8');
    const decodedLines = splitLines(decodedText);
    if (decodedLines.some((line) => /^[a-z][a-z0-9+.-]*:\/\//i.test(line))) {
      return decodedLines;
    }
  }

  return directLines;
}

function parseSubscriptionText(rawText, options = {}) {
  const { maxNodes = MAX_SUBSCRIPTION_NODES, dedupeHostPort = false } = options || {};
  const cap = Math.max(1, Number(maxNodes) || MAX_SUBSCRIPTION_NODES);
  const lines = extractLinesFromSubscription(rawText);
  if (!lines.length) {
    return { ok: false, nodes: [], skipped: 0, error: 'Не найдено ни одной ссылки' };
  }

  const nodes = [];
  const seen = new Set();
  const seenHostPort = dedupeHostPort ? new Set() : null;
  let skipped = 0;
  let lastError = '';

  for (const line of lines) {
    if (nodes.length >= cap) break;
    const parsed = parseShareUri(line);
    if (!parsed.ok) {
      skipped += 1;
      lastError = parsed.error || lastError;
      continue;
    }
    if (seen.has(parsed.node.id)) continue;
    if (seenHostPort) {
      const hpKey = `${String(parsed.node.host || '').toLowerCase()}:${Number(parsed.node.port) || 0}`;
      if (seenHostPort.has(hpKey)) continue;
      seenHostPort.add(hpKey);
    }
    seen.add(parsed.node.id);
    nodes.push(parsed.node);
  }

  if (!nodes.length) {
    return {
      ok: false,
      nodes: [],
      skipped,
      error: lastError || 'Нет поддерживаемых узлов (vless, trojan, ss, hy2, vmess, tuic, wg)',
    };
  }

  return { ok: true, nodes, skipped, error: '' };
}

/** Безопасное представление узла для интерфейса и логов — без секретов и ключей. */
function toPublicNode(node) {
  if (!node || typeof node !== 'object') return null;
  const pub = {
    id: String(node.id || ''),
    type: String(node.type || ''),
    name: String(node.name || ''),
    host: String(node.host || ''),
    port: Number(node.port) || 0,
  };
  if (typeof node.latencyMs === 'number' && Number.isFinite(node.latencyMs)) {
    pub.latencyMs = Math.round(node.latencyMs);
  }
  return pub;
}

/** Сборка узла Cloudflare WARP (WireGuard endpoint для sing-box 1.14+). */
function buildWarpNode(profile, endpoint) {
  const host = String(endpoint?.host || '162.159.192.1').trim();
  const port = parsePort(endpoint?.port, 2408);
  const addresses = [profile?.v4 || '172.16.0.2/32'];
  if (profile?.v6) addresses.push(profile.v6);

  const wgEndpoint = {
    type: 'wireguard',
    tag: 'proxy-out',
    system: false,
    mtu: 1280,
    address: addresses,
    private_key: String(profile?.privateKey || ''),
    peers: [
      {
        address: host,
        port,
        public_key: String(
          profile?.peerPublicKey || 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
        ),
        allowed_ips: ['0.0.0.0/0', '::/0'],
        persistent_keepalive_interval: 25,
        ...(Array.isArray(profile?.reserved) && profile.reserved.length === 3
          ? { reserved: profile.reserved }
          : {}),
      },
    ],
  };

  return {
    id: `warp-${host}-${port}`,
    type: 'warp',
    name: `Cloudflare WARP (${host}:${port})`,
    host,
    port,
    raw: '',
    outbound: null,
    endpoint: wgEndpoint,
  };
}

/**
 * Генерирует конфигурацию sing-box 1.12+ для выбранного узла.
 * Локальный mixed-прокси слушает строго 127.0.0.1 и перенаправляет весь
 * трафик сессии TikTok Octo через узел.
 *
 * Важно: правило `ip_is_private` нужно только для WireGuard-эндпоинта (L3).
 * Для VLESS/Trojan/SS/Hy2/VMess/TUIC его не ставим: иначе sing-box пытается
 * заранее резолвить каждый домен через 1.1.1.1 поверх прокси вместо того,
 * чтобы передать доменное имя удалённому серверу. Локальные адреса обходит
 * сам Electron через `proxyBypassRules: '<local>'`.
 */
function buildClashApiConfig(clashApiPort, clashApiSecret) {
  const port = parsePort(clashApiPort, 0);
  if (!port) return null;
  return {
    clash_api: {
      external_controller: `127.0.0.1:${port}`,
      ...(clashApiSecret ? { secret: String(clashApiSecret) } : {}),
    },
  };
}

function buildSingBoxConfig({
  node,
  listenPort,
  tlsFragment = false,
  clashApiPort = 0,
  clashApiSecret = '',
}) {
  if (!node || (!node.outbound && !node.endpoint)) {
    throw new Error('sing-box: не передан узел');
  }
  const port = parsePort(listenPort, 0);
  if (!port) throw new Error('sing-box: неверный локальный порт');

  const outbound = node.outbound ? JSON.parse(JSON.stringify(node.outbound)) : null;
  if (outbound && !outbound.connect_timeout) {
    outbound.connect_timeout = '6s';
  }
  if (outbound && tlsFragment && outbound.tls?.enabled && !outbound.tls?.reality?.enabled) {
    outbound.tls.record_fragment = true;
  }

  const endpoints = node.endpoint ? [JSON.parse(JSON.stringify(node.endpoint))] : [];
  const hasEndpoint = endpoints.length > 0;
  const outbounds = [];
  if (outbound) outbounds.push(outbound);
  outbounds.push({ type: 'direct', tag: 'direct' });

  const rules = [
    { action: 'sniff' },
    { protocol: 'dns', action: 'hijack-dns' },
    { network: 'udp', port: 443, action: 'reject' },
  ];
  if (hasEndpoint) rules.push({ ip_is_private: true, outbound: 'direct' });

  const experimental = buildClashApiConfig(clashApiPort, clashApiSecret);

  const config = {
    log: {
      level: 'warn',
      timestamp: false,
    },
    ...(experimental ? { experimental } : {}),
    dns: {
      servers: [
        {
          tag: 'dns-local',
          type: 'local',
        },
        {
          tag: 'dns-remote',
          type: 'https',
          server: '1.1.1.1',
          detour: 'proxy-out',
        },
      ],
      final: 'dns-remote',
      strategy: 'ipv4_only',
    },
    inbounds: [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: port,
      },
    ],
    outbounds,
    route: {
      rules,
      final: 'proxy-out',
      default_domain_resolver: 'dns-local',
    },
  };

  if (hasEndpoint) config.endpoints = endpoints;
  return config;
}

function isRealityNode(node) {
  return Boolean(node?.outbound?.tls?.reality?.enabled);
}

function isRestrictedRegionNode(node) {
  const name = String(node?.name || '');
  return RESTRICTED_REGION_NAME_RE.test(name) || RESTRICTED_REGION_CODE_RE.test(name);
}

function isCloudflareProxyIp(host) {
  const clean = String(host || '').trim();
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  if (a === 104 && b >= 16 && b <= 31) return true;
  if (a === 172 && b >= 64 && b <= 71) return true;
  if (a === 162 && (b === 158 || b === 159)) return true;
  if (a === 188 && b === 114 && c >= 96 && c <= 99) return true;
  if (a === 198 && b === 41 && c >= 128) return true;
  return false;
}

function isCloudflareProxyNode(node) {
  return Boolean(node && !isRealityNode(node) && isCloudflareProxyIp(node.host));
}

function providerKeyOf(node) {
  const host = String(node?.host || '')
    .trim()
    .toLowerCase();
  if (!host) return '';
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return host.split('.').slice(0, 3).join('.');
  }
  if (host.includes(':')) {
    return host.split(':').slice(0, 3).join(':');
  }
  const parts = host.split('.').filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join('.') : host;
}

function spreadByProvider(nodes) {
  if (nodes.length <= 2) return nodes.slice();
  const buckets = new Map();
  for (const node of nodes) {
    const key = providerKeyOf(node) || node.id || '';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(node);
  }
  const queues = [...buckets.values()];
  const spread = [];
  let round = 0;
  while (spread.length < nodes.length) {
    let added = false;
    for (const q of queues) {
      if (round < q.length) {
        spread.push(q[round]);
        added = true;
      }
    }
    if (!added) break;
    round += 1;
  }
  return spread;
}

function sortNodesByLatency(nodes) {
  const list = Array.isArray(nodes) ? nodes : [];
  return list
    .map((node, index) => ({ node, index }))
    .sort((a, b) => {
      const la =
        typeof a.node?.latencyMs === 'number' && Number.isFinite(a.node.latencyMs)
          ? a.node.latencyMs
          : 0;
      const lb =
        typeof b.node?.latencyMs === 'number' && Number.isFinite(b.node.latencyMs)
          ? b.node.latencyMs
          : 0;
      const ta = la > 0 ? 0 : la < 0 ? 2 : 1;
      const tb = lb > 0 ? 0 : lb < 0 ? 2 : 1;
      if (ta !== tb) return ta - tb;
      if (ta === 0 && la !== lb) return la - lb;
      return a.index - b.index;
    })
    .map((entry) => entry.node);
}

/**
 * Выбирает разнообразный срез уникальных (host:port) outbound-узлов для urltest:
 * приоритет у VLESS+Reality, затем прямые серверы, затем Cloudflare-реле;
 * при `preferDiverseProviders` чередует разные провайдеры/подсети.
 */
function selectDiverseNodes(
  nodes,
  {
    maxNodes = MAX_MULTI_OUTBOUNDS,
    offset = 0,
    excludeHostPorts = null,
    excludeRestricted = false,
    preferDiverseProviders = true,
  } = {},
) {
  const list = Array.isArray(nodes) ? nodes : [];
  const deduped = [];
  const seenHostPort = new Set();

  for (const node of list) {
    if (!node || !node.outbound || node.endpoint) continue;
    const key = `${String(node.host || '').toLowerCase()}:${Number(node.port) || 0}`;
    if (!node.host || !node.port || seenHostPort.has(key)) continue;
    seenHostPort.add(key);
    deduped.push(node);
  }
  if (!deduped.length) return [];

  let pool = deduped;
  if (excludeHostPorts && excludeHostPorts.size > 0) {
    const filtered = pool.filter(
      (n) => !excludeHostPorts.has(`${String(n.host || '').toLowerCase()}:${Number(n.port) || 0}`),
    );
    if (filtered.length > 0) pool = filtered;
  }

  if (excludeRestricted) {
    const nonRestricted = pool.filter((n) => !isRestrictedRegionNode(n));
    if (nonRestricted.length > 0) pool = nonRestricted;
  }

  const reality = [];
  const directOther = [];
  const cfRelay = [];
  for (const node of pool) {
    if (isRealityNode(node)) reality.push(node);
    else if (isCloudflareProxyNode(node)) cfRelay.push(node);
    else directOther.push(node);
  }
  const ordered = [
    ...(preferDiverseProviders ? spreadByProvider(reality) : reality),
    ...(preferDiverseProviders ? spreadByProvider(directOther) : directOther),
    ...(preferDiverseProviders ? spreadByProvider(cfRelay) : cfRelay),
  ];
  if (!ordered.length) return [];

  const limit = Math.max(1, Math.min(ordered.length, Number(maxNodes) || MAX_MULTI_OUTBOUNDS));
  const start = (((Number(offset) || 0) % ordered.length) + ordered.length) % ordered.length;
  const picked = [];
  for (let i = 0; i < limit; i += 1) {
    picked.push(ordered[(start + i) % ordered.length]);
  }
  return picked;
}

/**
 * Генерирует конфигурацию sing-box 1.12+ с нативным `urltest` для автоматического
 * подбора самого быстрого рабочего узла (используется и для 1-клик обхода РФ,
 * и для режима «Автовыбор» в пользовательских подписках).
 */
function buildMultiNodeSingBoxConfig({
  nodes,
  listenPort,
  testUrl = 'https://www.tiktok.com/favicon.ico',
  maxNodes = MAX_MULTI_OUTBOUNDS,
  offset = 0,
  excludeHostPorts = null,
  excludeRestricted = false,
  clashApiPort = 0,
  clashApiSecret = '',
  connectTimeout = '4s',
  interval = '10m',
  tolerance = 600,
  logLevel = 'debug',
} = {}) {
  const port = parsePort(listenPort, 0);
  if (!port) throw new Error('sing-box: неверный локальный порт');

  const selected = selectDiverseNodes(nodes, {
    maxNodes,
    offset,
    excludeHostPorts,
    excludeRestricted,
  });
  if (!selected.length) {
    throw new Error('sing-box: нет подходящих узлов для автовыбора');
  }

  if (selected.length === 1) {
    return {
      config: buildSingBoxConfig({
        node: selected[0],
        listenPort: port,
        clashApiPort,
        clashApiSecret,
      }),
      nodes: selected,
      tagMap: { 'proxy-out': selected[0] },
    };
  }

  const tagMap = {};
  const nodeTags = [];
  const taggedOutbounds = selected.map((node, index) => {
    const tag = `node-${index}`;
    nodeTags.push(tag);
    tagMap[tag] = node;
    const outbound = JSON.parse(JSON.stringify(node.outbound));
    outbound.tag = tag;
    if (!outbound.connect_timeout && connectTimeout) {
      outbound.connect_timeout = connectTimeout;
    }
    return outbound;
  });

  const urltestOutbound = {
    type: 'urltest',
    tag: 'proxy-out',
    outbounds: nodeTags,
    url: testUrl,
    interval,
    tolerance,
    interrupt_exist_connections: true,
  };

  const experimental = buildClashApiConfig(clashApiPort, clashApiSecret);

  const config = {
    log: {
      level: logLevel,
      timestamp: false,
    },
    ...(experimental ? { experimental } : {}),
    dns: {
      servers: [
        {
          tag: 'dns-local',
          type: 'local',
        },
        {
          tag: 'dns-remote',
          type: 'https',
          server: '1.1.1.1',
          detour: 'proxy-out',
        },
      ],
      final: 'dns-remote',
      strategy: 'ipv4_only',
    },
    inbounds: [
      {
        type: 'mixed',
        tag: 'mixed-in',
        listen: '127.0.0.1',
        listen_port: port,
      },
    ],
    outbounds: [urltestOutbound, ...taggedOutbounds, { type: 'direct', tag: 'direct' }],
    route: {
      rules: [
        { action: 'sniff' },
        { protocol: 'dns', action: 'hijack-dns' },
        { network: 'udp', port: 443, action: 'reject' },
      ],
      final: 'proxy-out',
      default_domain_resolver: 'dns-local',
    },
  };

  return { config, nodes: selected, tagMap };
}

module.exports = {
  AUTO_NODE_ID,
  SUPPORTED_SCHEMES,
  MAX_SUBSCRIPTION_NODES,
  MAX_MULTI_OUTBOUNDS,
  parseShareUri,
  parseSubscriptionText,
  isSubscriptionUrl,
  toPublicNode,
  isRealityNode,
  isRestrictedRegionNode,
  isCloudflareProxyNode,
  providerKeyOf,
  sortNodesByLatency,
  selectDiverseNodes,
  buildWarpNode,
  buildSingBoxConfig,
  buildMultiNodeSingBoxConfig,
  decodeBase64Flexible,
  parseReservedParam,
};
