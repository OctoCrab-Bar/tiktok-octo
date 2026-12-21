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

  if (type === 'xhttp' || type === 'splithttp') {
    return {
      ok: false,
      error:
        'Транспорт xhttp/splithttp не поддерживается встроенным sing-box — выберите узел TCP/Reality, WS или gRPC',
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
  if (lower.startsWith('happ://crypt')) {
    return {
      ok: false,
      error:
        'Зашифрованная ссылка happ://crypt не поддерживается — вставьте обычную HTTPS-ссылку подписки или ключ vless://',
    };
  }
  if (lower.startsWith('happ://')) {
    return {
      ok: false,
      error:
        'Ссылка happ:// не поддерживается напрямую — вставьте HTTPS-ссылку подписки или ключ vless://',
    };
  }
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

/**
 * Распаковывает незашифрованную обёртку happ://add/<https-url>, если внутри
 * валидный URL подписки (иначе возвращает пустую строку).
 */
function unwrapHappSubscriptionUrl(rawInput) {
  const text = String(rawInput || '').trim();
  if (!/^happ:\/\/add\//i.test(text)) return '';
  const inner = text.slice('happ://add/'.length).trim();
  const decoded = isSubscriptionUrl(inner) ? inner : decodeSafe(inner).trim();
  return isSubscriptionUrl(decoded) ? decoded : '';
}

function formatUriHost(host) {
  const clean = stripBrackets(host);
  if (!clean) return '';
  return clean.includes(':') ? `[${clean}]` : clean;
}

function isHtmlPayload(text) {
  const head = String(text || '')
    .trimStart()
    .slice(0, 512);
  return /^(?:<!doctype\s+html\b|<html[\s>])/i.test(head);
}

const SKIP_STRUCTURED_TYPES = new Set([
  'direct',
  'block',
  'dns',
  'selector',
  'urltest',
  'none',
  'reject',
  'compatible',
  'load-balance',
  'fallback',
  'relay',
]);

function normalizeStructuredType(rawType) {
  const t = String(rawType || '')
    .trim()
    .toLowerCase();
  if (t === 'ss') return 'shadowsocks';
  if (t === 'hy2') return 'hysteria2';
  if (t === 'wg') return 'wireguard';
  if (t === 'socks5') return 'socks';
  return t;
}

function appendQueryFromTls(params, tls) {
  if (!tls || typeof tls !== 'object') return;
  const sni = String(tls.server_name || tls.sni || tls.servername || '').trim();
  const fp = String(tls.utls?.fingerprint || tls.fingerprint || tls.fp || '').trim();
  const alpn = Array.isArray(tls.alpn)
    ? tls.alpn.map((item) => String(item).trim()).filter(Boolean)
    : splitCsv(tls.alpn || '');
  const insecure = Boolean(tls.insecure || tls.allow_insecure || tls.skip_cert_verify);
  const reality = tls.reality && typeof tls.reality === 'object' ? tls.reality : null;
  if (reality && reality.enabled !== false && reality.public_key) {
    params.set('security', 'reality');
    params.set('pbk', String(reality.public_key).trim());
    if (reality.short_id) params.set('sid', String(reality.short_id).trim());
  } else if (tls.enabled) {
    params.set('security', 'tls');
  } else {
    return;
  }
  if (sni) params.set('sni', sni);
  if (fp) params.set('fp', fp);
  if (alpn.length) params.set('alpn', alpn.join(','));
  if (insecure) params.set('insecure', '1');
}

function appendQueryFromTransport(params, transport) {
  if (!transport || typeof transport !== 'object') return;
  const type = String(transport.type || '')
    .trim()
    .toLowerCase();
  if (!type || type === 'tcp' || type === 'raw' || type === 'none') return;
  params.set('type', type);
  if (transport.path) params.set('path', String(transport.path));
  const rawHost =
    transport.headers?.Host ||
    transport.headers?.host ||
    (Array.isArray(transport.host) ? transport.host.join(',') : transport.host) ||
    '';
  if (rawHost) params.set('host', String(rawHost));
  const serviceName = transport.service_name || transport.serviceName || '';
  if (serviceName) params.set('serviceName', String(serviceName));
}

function buildShareUriFromEntry(entry) {
  if (!entry || typeof entry !== 'object') return '';
  const type = normalizeStructuredType(entry.type);
  if (!type || SKIP_STRUCTURED_TYPES.has(type)) return '';

  const name = String(entry.tag || entry.name || '').trim();
  const hash = name ? `#${encodeURIComponent(name)}` : '';
  const server = formatUriHost(entry.server || entry.host || '');
  const port = parsePort(entry.server_port ?? entry.port, 0);

  if (type === 'vless') {
    const uuid = String(entry.uuid || '').trim();
    if (!uuid || !server || !port) return '';
    const params = new URLSearchParams();
    if (entry.flow) params.set('flow', String(entry.flow).trim());
    if (entry.packet_encoding) params.set('packetEncoding', String(entry.packet_encoding).trim());
    appendQueryFromTls(params, entry.tls);
    appendQueryFromTransport(params, entry.transport);
    const qs = params.toString();
    return `vless://${encodeURIComponent(uuid)}@${server}:${port}${qs ? `?${qs}` : ''}${hash}`;
  }

  if (type === 'trojan') {
    const password = String(entry.password || '');
    if (!password || !server || !port) return '';
    const params = new URLSearchParams();
    appendQueryFromTls(params, entry.tls);
    appendQueryFromTransport(params, entry.transport);
    const qs = params.toString();
    return `trojan://${encodeURIComponent(password)}@${server}:${port}${qs ? `?${qs}` : ''}${hash}`;
  }

  if (type === 'shadowsocks') {
    const method = String(entry.method || '').trim();
    const password = String(entry.password ?? '');
    if (!method || !server || !port) return '';
    const userInfo = Buffer.from(`${method}:${password}`, 'utf8').toString('base64url');
    return `ss://${userInfo}@${server}:${port}${hash}`;
  }

  if (type === 'hysteria2') {
    const password = String(entry.password || '');
    if (!password || !server || !port) return '';
    const params = new URLSearchParams();
    const tls = entry.tls && typeof entry.tls === 'object' ? entry.tls : null;
    if (tls?.server_name) params.set('sni', String(tls.server_name).trim());
    if (tls?.insecure) params.set('insecure', '1');
    if (Array.isArray(tls?.alpn) && tls.alpn.length) params.set('alpn', tls.alpn.join(','));
    if (entry.obfs?.type && entry.obfs?.password) {
      params.set('obfs', String(entry.obfs.type).trim().toLowerCase());
      params.set('obfs-password', String(entry.obfs.password));
    }
    const qs = params.toString();
    return `hy2://${encodeURIComponent(password)}@${server}:${port}${qs ? `?${qs}` : ''}${hash}`;
  }

  if (type === 'vmess') {
    const uuid = String(entry.uuid || '').trim();
    if (!uuid || !server || !port) return '';
    const transport = entry.transport && typeof entry.transport === 'object' ? entry.transport : {};
    const tls = entry.tls && typeof entry.tls === 'object' ? entry.tls : {};
    const net = String(transport.type || '').trim();
    const vmessHost =
      transport.headers?.Host ||
      transport.headers?.host ||
      (Array.isArray(transport.host) ? transport.host.join(',') : transport.host) ||
      '';
    const payload = {
      v: '2',
      ps: name,
      add: stripBrackets(entry.server || entry.host || ''),
      port: String(port),
      id: uuid,
      aid: String(Number.isFinite(Number(entry.alter_id)) ? Number(entry.alter_id) : 0),
      scy: String(entry.security || 'auto').trim() || 'auto',
      net,
      path: String(transport.service_name || transport.serviceName || transport.path || ''),
      host: String(vmessHost),
      tls: tls.enabled ? 'tls' : '',
      ...(tls.server_name ? { sni: String(tls.server_name).trim() } : {}),
      ...(tls.utls?.fingerprint ? { fp: String(tls.utls.fingerprint).trim() } : {}),
      ...(Array.isArray(tls.alpn) && tls.alpn.length ? { alpn: tls.alpn.join(',') } : {}),
      ...(tls.insecure ? { insecure: '1' } : {}),
    };
    return `vmess://${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}`;
  }

  if (type === 'tuic') {
    const uuid = String(entry.uuid || '').trim();
    if (!uuid || !server || !port) return '';
    const password = String(entry.password || '');
    const params = new URLSearchParams();
    const tls = entry.tls && typeof entry.tls === 'object' ? entry.tls : null;
    if (tls?.server_name) params.set('sni', String(tls.server_name).trim());
    if (tls?.insecure) params.set('insecure', '1');
    if (Array.isArray(tls?.alpn) && tls.alpn.length) params.set('alpn', tls.alpn.join(','));
    if (entry.congestion_control) {
      params.set('congestion_control', String(entry.congestion_control).trim());
    }
    const auth = password
      ? `${encodeURIComponent(uuid)}:${encodeURIComponent(password)}`
      : encodeURIComponent(uuid);
    const qs = params.toString();
    return `tuic://${auth}@${server}:${port}${qs ? `?${qs}` : ''}${hash}`;
  }

  if (type === 'wireguard') {
    const peer = Array.isArray(entry.peers) && entry.peers[0] ? entry.peers[0] : null;
    const wgHost = formatUriHost(peer?.address || peer?.server || entry.server || '');
    const wgPort = parsePort(
      peer?.port ?? peer?.server_port ?? entry.server_port ?? entry.port,
      51820,
    );
    const privateKey = String(entry.private_key || '').trim();
    const publicKey = String(peer?.public_key || entry.peer_public_key || '').trim();
    if (!privateKey || !publicKey || !wgHost || !wgPort) return '';
    const params = new URLSearchParams();
    params.set('publickey', publicKey);
    const addrRaw = entry.address ?? entry.local_address;
    const addrList = Array.isArray(addrRaw) ? addrRaw.join(',') : String(addrRaw || '');
    if (addrList) params.set('address', addrList);
    const psk = String(peer?.pre_shared_key || entry.pre_shared_key || '').trim();
    if (psk) params.set('presharedkey', psk);
    if (entry.mtu) params.set('mtu', String(entry.mtu));
    const reserved = peer?.reserved ?? entry.reserved;
    if (Array.isArray(reserved) && reserved.length >= 3) {
      params.set('reserved', reserved.slice(0, 3).join(','));
    } else if (typeof reserved === 'string' && reserved.trim()) {
      params.set('reserved', reserved.trim());
    }
    return `wg://${encodeURIComponent(privateKey)}@${wgHost}:${wgPort}?${params.toString()}${hash}`;
  }

  if (type === 'socks' || type === 'http') {
    if (!server || !port) return '';
    const scheme = type === 'socks' ? 'socks5' : entry.tls?.enabled ? 'https' : 'http';
    const username = String(entry.username || '');
    const password = String(entry.password || '');
    const auth = username
      ? `${encodeURIComponent(username)}${password ? `:${encodeURIComponent(password)}` : ''}@`
      : '';
    return `${scheme}://${auth}${server}:${port}${hash}`;
  }

  return '';
}

function extractLinesFromSingBoxJson(text, maxItems) {
  const trimmed = String(text || '').trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
  let data;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return null;
  }

  const entries = [];
  const collect = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj.outbounds)) entries.push(...obj.outbounds);
    if (Array.isArray(obj.endpoints)) entries.push(...obj.endpoints);
    if (
      !Array.isArray(obj.outbounds) &&
      !Array.isArray(obj.endpoints) &&
      typeof obj.type === 'string'
    ) {
      entries.push(obj);
    }
  };
  if (Array.isArray(data)) {
    for (const item of data) collect(item);
  } else {
    collect(data);
  }
  if (!entries.length) return null;

  const limit = Math.max(maxItems * 4, 500);
  const lines = [];
  for (const entry of entries) {
    if (lines.length >= limit) break;
    const uri = buildShareUriFromEntry(entry);
    if (uri) lines.push(uri);
  }
  return lines.length ? lines : null;
}

function stripYamlComment(line) {
  let quote = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && quote === '"') {
        i += 1;
      } else if (ch === quote) {
        if (quote === "'" && line[i + 1] === "'") i += 1;
        else quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trimEnd();
    }
  }
  return line;
}

function parseYamlScalar(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === 'true' || s === 'True' || s === 'TRUE') return true;
  if (s === 'false' || s === 'False' || s === 'FALSE') return false;
  if (s === 'null' || s === 'Null' || s === 'NULL' || s === '~') return null;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)) return Number(s);
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function parseYamlFlow(text) {
  let pos = 0;
  const len = text.length;
  const skipWs = () => {
    while (pos < len && /\s/.test(text[pos])) pos += 1;
  };
  const readQuoted = (q) => {
    pos += 1;
    let out = '';
    while (pos < len) {
      const ch = text[pos];
      if (q === '"' && ch === '\\' && pos + 1 < len) {
        const next = text[pos + 1];
        if (next === 'n') out += '\n';
        else if (next === 't') out += '\t';
        else if (next === 'r') out += '\r';
        else out += next;
        pos += 2;
        continue;
      }
      if (ch === q) {
        if (q === "'" && text[pos + 1] === "'") {
          out += "'";
          pos += 2;
          continue;
        }
        pos += 1;
        return out;
      }
      out += ch;
      pos += 1;
    }
    return out;
  };
  const readBare = (stopChars) => {
    const start = pos;
    while (pos < len && !stopChars.includes(text[pos])) pos += 1;
    return text.slice(start, pos).trim();
  };
  const parseValue = (stopChars, depth) => {
    if (depth > 8) return null;
    skipWs();
    if (pos >= len) return '';
    const ch = text[pos];
    if (ch === '{') return parseMap(depth + 1);
    if (ch === '[') return parseSeq(depth + 1);
    if (ch === '"' || ch === "'") return readQuoted(ch);
    return parseYamlScalar(readBare(stopChars));
  };
  const parseMap = (depth) => {
    pos += 1; // '{'
    const obj = {};
    while (pos < len) {
      skipWs();
      if (pos >= len || text[pos] === '}') {
        if (text[pos] === '}') pos += 1;
        break;
      }
      let key;
      if (text[pos] === '"' || text[pos] === "'") key = readQuoted(text[pos]);
      else key = readBare(':,}');
      skipWs();
      if (text[pos] !== ':') break;
      pos += 1;
      const val = parseValue(',}', depth);
      if (key) obj[key] = val;
      skipWs();
      if (text[pos] === ',') pos += 1;
    }
    return obj;
  };
  const parseSeq = (depth) => {
    pos += 1; // '['
    const arr = [];
    while (pos < len) {
      skipWs();
      if (pos >= len || text[pos] === ']') {
        if (text[pos] === ']') pos += 1;
        break;
      }
      arr.push(parseValue(',]', depth));
      skipWs();
      if (text[pos] === ',') pos += 1;
    }
    return arr;
  };
  skipWs();
  if (text[pos] === '{') return parseMap(0);
  if (text[pos] === '[') return parseSeq(0);
  return parseYamlScalar(text);
}

function splitYamlKeyValue(content) {
  let quote = '';
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) {
        if (quote === "'" && content[i + 1] === "'") i += 1;
        else quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ':' && (i + 1 === content.length || /\s/.test(content[i + 1]))) {
      const rawKey = content.slice(0, i).trim();
      const key =
        (rawKey.startsWith('"') && rawKey.endsWith('"')) ||
        (rawKey.startsWith("'") && rawKey.endsWith("'"))
          ? String(parseYamlScalar(rawKey))
          : rawKey;
      const rest = content.slice(i + 1).trim();
      return { key, rest };
    }
  }
  return null;
}

function parseYamlValueInline(rest) {
  const clean = String(rest || '').trim();
  if (clean.startsWith('{') || clean.startsWith('[')) return parseYamlFlow(clean);
  return parseYamlScalar(clean);
}

function normalizeClashProxy(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = normalizeStructuredType(raw.type);
  if (!type || SKIP_STRUCTURED_TYPES.has(type)) return null;

  const port = parsePort(raw.port, 0) || parsePort(String(raw.ports || '').split(/[-,]/)[0], 0);
  const netRaw = String(raw.network || raw.net || '')
    .trim()
    .toLowerCase();
  let transport = null;
  if (netRaw === 'ws' || netRaw === 'websocket') {
    const opts = raw['ws-opts'] && typeof raw['ws-opts'] === 'object' ? raw['ws-opts'] : {};
    const headers = opts.headers || raw['ws-headers'] || {};
    transport = {
      type: 'ws',
      path: opts.path || raw.path || '/',
      ...(headers && typeof headers === 'object' ? { headers } : {}),
    };
  } else if (netRaw === 'grpc') {
    const opts = raw['grpc-opts'] && typeof raw['grpc-opts'] === 'object' ? raw['grpc-opts'] : {};
    transport = {
      type: 'grpc',
      service_name: opts['grpc-service-name'] || raw['grpc-service-name'] || '',
    };
  } else if (netRaw === 'http' || netRaw === 'h2') {
    const opts =
      (raw['http-opts'] && typeof raw['http-opts'] === 'object' && raw['http-opts']) ||
      (raw['h2-opts'] && typeof raw['h2-opts'] === 'object' && raw['h2-opts']) ||
      {};
    const pathVal = Array.isArray(opts.path) ? opts.path[0] : opts.path;
    const hostVal = opts.headers?.Host || opts.headers?.host || opts.host || '';
    transport = {
      type: 'http',
      ...(hostVal ? { host: hostVal } : {}),
      ...(pathVal ? { path: String(pathVal) } : {}),
    };
  } else if (netRaw === 'httpupgrade' || netRaw === 'xhttp' || netRaw === 'splithttp') {
    transport = { type: netRaw, path: raw.path || '' };
  }

  const realityOpts =
    raw['reality-opts'] && typeof raw['reality-opts'] === 'object' ? raw['reality-opts'] : null;
  const sni = String(raw.servername || raw.sni || raw.peer || '').trim();
  const fp = String(raw['client-fingerprint'] || raw.fp || '').trim();
  const alpn = Array.isArray(raw.alpn)
    ? raw.alpn.map((item) => String(item).trim()).filter(Boolean)
    : splitCsv(raw.alpn || '');
  const insecure = Boolean(raw['skip-cert-verify'] || raw.insecure);
  const tlsEnabled =
    Boolean(raw.tls) ||
    Boolean(realityOpts?.['public-key']) ||
    type === 'trojan' ||
    type === 'hysteria2' ||
    type === 'tuic';
  const tls = tlsEnabled
    ? {
        enabled: true,
        ...(sni ? { server_name: sni } : {}),
        ...(insecure ? { insecure: true } : {}),
        ...(alpn.length ? { alpn } : {}),
        ...(fp ? { utls: { enabled: true, fingerprint: fp } } : {}),
        ...(realityOpts?.['public-key']
          ? {
              reality: {
                enabled: true,
                public_key: String(realityOpts['public-key']).trim(),
                ...(realityOpts['short-id'] != null
                  ? { short_id: String(realityOpts['short-id']).trim() }
                  : {}),
              },
            }
          : {}),
      }
    : null;

  const obfsPassword = raw['obfs-password'] || raw['obfs-opts']?.password || '';
  const obfsType = typeof raw.obfs === 'string' ? raw.obfs : raw['obfs-opts']?.mode || '';
  const wgAddr = [raw.ip, raw.ipv6].filter(Boolean).join(',');

  return {
    type,
    tag: String(raw.name || '').trim(),
    server: raw.server || '',
    server_port: port,
    uuid: raw.uuid || '',
    password: raw.password || '',
    method: raw.cipher || raw.method || '',
    security: raw.cipher || raw.security || 'auto',
    alter_id: raw.alterId ?? raw.alter_id ?? 0,
    flow: raw.flow || '',
    packet_encoding: raw['packet-encoding'] || raw.packet_encoding || '',
    congestion_control: raw['congestion-controller'] || raw.congestion_control || '',
    username: raw.username || '',
    private_key: raw['private-key'] || raw.private_key || '',
    peer_public_key: raw['public-key'] || raw.public_key || '',
    pre_shared_key: raw['pre-shared-key'] || raw.pre_shared_key || '',
    address: wgAddr || raw.address || '',
    reserved: raw.reserved,
    mtu: raw.mtu,
    ...(obfsType && obfsPassword ? { obfs: { type: obfsType, password: obfsPassword } } : {}),
    ...(tls ? { tls } : {}),
    ...(transport ? { transport } : {}),
  };
}

function extractLinesFromClashYaml(text, maxItems) {
  if (!/^proxies\s*:/m.test(text)) return null;
  const rawLines = text.split(/\r?\n/);
  if (rawLines.length > 20000) return null;

  let startIdx = -1;
  for (let i = 0; i < rawLines.length; i += 1) {
    if (/^proxies\s*:\s*(?:#.*)?$/.test(rawLines[i])) {
      startIdx = i + 1;
      break;
    }
  }
  if (startIdx < 0) return null;

  const limit = Math.max(maxItems * 4, 500);
  const proxies = [];
  let itemIndent = -1;
  let current = null;
  // Стек вложенных мап/массивов внутри текущего узла: { indent, target, key }
  let stack = [];

  const flushCurrent = () => {
    if (current && proxies.length < limit) proxies.push(current);
    current = null;
    stack = [];
  };

  for (let i = startIdx; i < rawLines.length; i += 1) {
    const cleaned = stripYamlComment(rawLines[i]);
    if (!cleaned.trim()) continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    const content = cleaned.trim();

    if (indent === 0 && !content.startsWith('-')) break;

    if (content.startsWith('- ') || content === '-') {
      if (itemIndent < 0) itemIndent = indent;
      if (indent === itemIndent) {
        flushCurrent();
        if (proxies.length >= limit) break;
        const afterDash = content === '-' ? '' : content.slice(2).trim();
        if (afterDash.startsWith('{')) {
          const parsed = parseYamlFlow(afterDash);
          if (parsed && typeof parsed === 'object') proxies.push(parsed);
          continue;
        }
        current = {};
        stack = [{ keyIndent: indent, target: current }];
        if (afterDash) {
          const kv = splitYamlKeyValue(afterDash);
          if (kv) {
            if (!kv.rest) {
              const child = {};
              current[kv.key] = child;
              stack.push({ keyIndent: indent, target: child, parent: current, key: kv.key });
            } else {
              current[kv.key] = parseYamlValueInline(kv.rest);
            }
          }
        }
        continue;
      }

      // Вложенный элемент списка (например, alpn: \n - h2 или reserved: \n - 1).
      if (current && stack.length > 1) {
        while (stack.length > 1 && indent < stack[stack.length - 1].keyIndent) stack.pop();
        const top = stack[stack.length - 1];
        if (!Array.isArray(top.target) && top.parent && top.key) {
          const arr = [];
          top.parent[top.key] = arr;
          top.target = arr;
        }
        if (Array.isArray(top.target)) {
          const itemVal = content === '-' ? '' : parseYamlValueInline(content.slice(2));
          top.target.push(itemVal);
        }
      }
      continue;
    }

    if (!current) continue;
    while (stack.length > 1 && indent <= stack[stack.length - 1].keyIndent) stack.pop();
    const top = stack[stack.length - 1];
    if (!top || Array.isArray(top.target)) continue;

    const kv = splitYamlKeyValue(content);
    if (!kv) continue;
    if (!kv.rest) {
      const child = {};
      top.target[kv.key] = child;
      stack.push({ keyIndent: indent, target: child, parent: top.target, key: kv.key });
    } else {
      top.target[kv.key] = parseYamlValueInline(kv.rest);
    }
  }
  flushCurrent();

  const lines = [];
  for (const proxy of proxies) {
    if (lines.length >= limit) break;
    const normalized = normalizeClashProxy(proxy);
    const uri = normalized ? buildShareUriFromEntry(normalized) : '';
    if (uri) lines.push(uri);
  }
  return lines.length ? lines : null;
}

function extractLinesFromSubscription(rawText, maxItems = MAX_SUBSCRIPTION_NODES) {
  const text = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .trim();
  if (!text) return [];

  const splitLines = (value) =>
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));

  const directLines = splitLines(text);
  const looksLikeUris = directLines.some((line) => /^[a-z][a-z0-9+.-]*:\/\//i.test(line));
  if (looksLikeUris) return directLines;

  const fromJson = extractLinesFromSingBoxJson(text, maxItems);
  if (fromJson) return fromJson;

  const fromYaml = extractLinesFromClashYaml(text, maxItems);
  if (fromYaml) return fromYaml;

  // Большинство подписок V2Ray/Clash отдают список ссылок целиком в base64.
  const decoded = decodeBase64Flexible(text);
  if (decoded) {
    const decodedText = decoded
      .toString('utf8')
      .replace(/^\uFEFF/, '')
      .trim();
    const decodedLines = splitLines(decodedText);
    if (decodedLines.some((line) => /^[a-z][a-z0-9+.-]*:\/\//i.test(line))) {
      return decodedLines;
    }
    const decodedJson = extractLinesFromSingBoxJson(decodedText, maxItems);
    if (decodedJson) return decodedJson;
    const decodedYaml = extractLinesFromClashYaml(decodedText, maxItems);
    if (decodedYaml) return decodedYaml;
  }

  return directLines;
}

function parseSubscriptionText(rawText, options = {}) {
  const { maxNodes = MAX_SUBSCRIPTION_NODES, dedupeHostPort = false } = options || {};
  const cap = Math.max(1, Number(maxNodes) || MAX_SUBSCRIPTION_NODES);
  const cleanText = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .trim();
  if (isHtmlPayload(cleanText)) {
    return {
      ok: false,
      nodes: [],
      skipped: 0,
      error: 'Сервер подписки вернул HTML-страницу вместо списка узлов',
    };
  }
  const lines = extractLinesFromSubscription(cleanText, cap);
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
  unwrapHappSubscriptionUrl,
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
