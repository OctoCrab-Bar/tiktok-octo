'use strict';

const crypto = require('node:crypto');
const dgram = require('node:dgram');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { test, expect, _electron: electron } = require('@playwright/test');

const bypassUri = require('../src/main/bypass-uri');
const warpClient = require('../src/main/warp-client');
const awgRelay = require('../src/main/awg-relay');
const singboxBinary = require('../src/main/singbox-binary');
const dpiBypass = require('../src/main/dpi-bypass');
const { createZip } = require('../src/main/plugins/zip');

function makeTarGz(entryName, contentBuf) {
  const header = Buffer.alloc(512, 0);
  header.write(entryName, 0, Math.min(100, entryName.length), 'utf8');
  header.write('0000755\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  header.write(`${contentBuf.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
  header.write('00000000000\0', 136, 12, 'ascii');
  header.fill(0x20, 148, 156);
  header[156] = 0x30;
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');

  const padLen = (512 - (contentBuf.length % 512)) % 512;
  const tar = Buffer.concat([header, contentBuf, Buffer.alloc(padLen, 0), Buffer.alloc(1024, 0)]);
  return zlib.gzipSync(tar);
}

function createMockSingBoxScript(dir) {
  const scriptPath = path.join(dir, 'mock-sing-box.sh');
  const jsPath = path.join(dir, 'mock-sing-box.js');
  fs.writeFileSync(
    jsPath,
    `'use strict';
const fs = require('node:fs');
const net = require('node:net');
const args = process.argv.slice(2);
const idx = args.indexOf('-c');
if (idx < 0 || !args[idx + 1]) process.exit(2);
const cfg = JSON.parse(fs.readFileSync(args[idx + 1], 'utf8'));
const inbound = Array.isArray(cfg.inbounds) ? cfg.inbounds[0] : null;
if (!inbound || inbound.listen !== '127.0.0.1' || !inbound.listen_port) process.exit(3);
const srv = net.createServer((sock) => sock.on('error', () => sock.destroy()));
srv.listen(inbound.listen_port, '127.0.0.1', () => {
  if (Array.isArray(cfg.outbounds) && cfg.outbounds[0]?.type === 'urltest') {
    process.stderr.write('DEBUG[0001] outbound/urltest[proxy-out]: outbound node-0 available: 145ms\\n');
  }
});
const stop = () => { srv.close(() => process.exit(0)); setTimeout(() => process.exit(0), 200); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
`,
    'utf8',
  );
  fs.writeFileSync(scriptPath, `#!/usr/bin/env sh\nexec "${process.execPath}" "${jsPath}" "$@"\n`, {
    mode: 0o755,
  });
  return scriptPath;
}

async function waitForWindow(app, predicate) {
  let page = app.windows().find(predicate);
  for (let attempt = 0; attempt < 60 && !page; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    page = app.windows().find(predicate);
  }
  return page;
}

function readState(userData) {
  try {
    return JSON.parse(fs.readFileSync(path.join(userData, 'octo-state.json'), 'utf8'));
  } catch {
    return {};
  }
}

test('bypass-uri: разбор протоколов, валидация Reality, urltest и схема sing-box 1.12+', () => {
  const keys = warpClient.generateWireGuardKeyPair();
  expect(Buffer.from(keys.privateKey, 'base64')).toHaveLength(32);
  expect(Buffer.from(keys.publicKey, 'base64')).toHaveLength(32);

  const vless = bypassUri.parseShareUri(
    `vless://b831381d-6324-4d53-ad4f-8cda48b30811@1.2.3.4:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=unknown_fp&pbk=${keys.publicKey}&sid=a1b#DE%20Reality`,
  );
  expect(vless.ok).toBe(true);
  expect(vless.node.name).toBe('DE Reality');
  expect(vless.node.outbound.tls.reality.enabled).toBe(true);
  expect(vless.node.outbound.tls.reality.public_key.endsWith('=')).toBe(false);
  expect(vless.node.outbound.tls.reality.short_id).toBe('a1b0');
  expect(vless.node.outbound.tls.utls.fingerprint).toBe('chrome');

  // Битый pbk или невалидный sid отклоняются, а flow сбрасывается на не-TCP транспорте.
  expect(
    bypassUri.parseShareUri(
      'vless://b831381d-6324-4d53-ad4f-8cda48b30811@1.2.3.4:443?security=reality&pbk=shortkey',
    ).ok,
  ).toBe(false);
  expect(
    bypassUri.parseShareUri(
      `vless://b831381d-6324-4d53-ad4f-8cda48b30811@1.2.3.4:443?security=reality&pbk=${keys.publicKey}&sid=zzzz`,
    ).ok,
  ).toBe(false);
  const vlessWs = bypassUri.parseShareUri(
    'vless://b831381d-6324-4d53-ad4f-8cda48b30811@9.8.7.6:443?security=tls&type=ws&flow=xtls-rprx-vision#WS',
  );
  expect(vlessWs.ok).toBe(true);
  expect(vlessWs.node.outbound.flow).toBeUndefined();

  const trojan = bypassUri.parseShareUri(
    'trojan://pw123@example.com:443?sni=cdn.example.com&type=ws&path=%2Ftr&host=cdn.example.com#TR-WS',
  );
  expect(trojan.ok).toBe(true);
  expect(trojan.node.outbound.transport).toEqual({
    type: 'ws',
    path: '/tr',
    headers: { Host: 'cdn.example.com' },
  });

  const ssSip002 = bypassUri.parseShareUri(
    `ss://${Buffer.from('aes-256-gcm:pass123').toString('base64')}@2.3.4.5:8388#SS1`,
  );
  expect(ssSip002.ok).toBe(true);
  expect(ssSip002.node.outbound.method).toBe('aes-256-gcm');

  const ssLegacy = bypassUri.parseShareUri(
    `ss://${Buffer.from('chacha20-ietf-poly1305:pw@2.3.4.5:8388').toString('base64')}#SS2`,
  );
  expect(ssLegacy.ok).toBe(true);
  expect(ssLegacy.node.outbound.server_port).toBe(8388);

  const hy2 = bypassUri.parseShareUri(
    'hy2://secret@hy.example.com:443?sni=hy.example.com&obfs=salamander&obfs-password=obfspw#HY2',
  );
  expect(hy2.ok).toBe(true);
  expect(hy2.node.outbound.obfs).toEqual({ type: 'salamander', password: 'obfspw' });

  const vmess = bypassUri.parseShareUri(
    `vmess://${Buffer.from(
      JSON.stringify({
        add: 'vm.example.com',
        port: '443',
        id: 'b831381d-6324-4d53-ad4f-8cda48b30811',
        aid: '0',
        scy: 'auto',
        net: 'grpc',
        path: 'svc',
        tls: 'tls',
        sni: 'vm.example.com',
        ps: 'VM-gRPC',
      }),
    ).toString('base64')}`,
  );
  expect(vmess.ok).toBe(true);
  expect(vmess.node.outbound.transport).toEqual({ type: 'grpc', service_name: 'svc' });

  const tuic = bypassUri.parseShareUri(
    'tuic://b831381d-6324-4d53-ad4f-8cda48b30811:pw@tuic.example.com:443?sni=tuic.example.com&congestion_control=bbr#TUIC',
  );
  expect(tuic.ok).toBe(true);
  expect(tuic.node.outbound.congestion_control).toBe('bbr');

  // WireGuard: буквальный '+' в query-параметре не теряется при разборе URLSearchParams.
  const wg = bypassUri.parseShareUri(
    `wg://${encodeURIComponent(keys.privateKey)}@1.2.3.4:51820?publickey=${warpClient.WARP_PEER_PUBLIC_KEY}&address=10.0.0.2/32&reserved=12,34,56#WG`,
  );
  expect(wg.ok).toBe(true);
  expect(wg.node.endpoint.peers[0].public_key).toBe(warpClient.WARP_PEER_PUBLIC_KEY);
  expect(wg.node.endpoint.peers[0].reserved).toEqual([12, 34, 56]);

  // Base64-подписка.
  const subPayload = Buffer.from(
    `${vless.node.raw}\n${trojan.node.raw}\ninvalid://line\n`,
  ).toString('base64');
  const sub = bypassUri.parseSubscriptionText(subPayload);
  expect(sub.ok).toBe(true);
  expect(sub.nodes).toHaveLength(2);
  expect(sub.skipped).toBe(1);

  // Публичное представление узла не содержит секретов.
  const pub = bypassUri.toPublicNode(vless.node);
  expect(pub).toEqual({
    id: vless.node.id,
    type: 'vless',
    name: 'DE Reality',
    host: '1.2.3.4',
    port: 443,
  });

  // Для VLESS/Trojan правило ip_is_private не добавляется (чтобы DNS резолвился на сервере).
  const vlessCfg = bypassUri.buildSingBoxConfig({ node: vless.node, listenPort: 23455 });
  expect(vlessCfg.route.rules.some((r) => r.ip_is_private)).toBe(false);
  expect(
    vlessCfg.route.rules.some(
      (r) => r.network === 'udp' && r.port === 443 && r.action === 'reject',
    ),
  ).toBe(true);

  // Определение нежелательных стран выхода (RU/BY), Cloudflare-реле и сортировка по пингу.
  expect(bypassUri.isRestrictedRegionNode({ name: '🇷🇺 Russia, Moscow' })).toBe(true);
  expect(bypassUri.isRestrictedRegionNode({ name: 'RU Россия 1' })).toBe(true);
  expect(bypassUri.isRestrictedRegionNode({ name: '🇧🇾 Belarus' })).toBe(true);
  expect(bypassUri.isRestrictedRegionNode({ name: 'RF-Reality-1' })).toBe(false);
  expect(bypassUri.isRestrictedRegionNode({ name: 'DE Reality' })).toBe(false);
  expect(bypassUri.isRestrictedRegionNode({ name: 'Fast server by Alex' })).toBe(false);

  const cfNode = bypassUri.parseShareUri(
    'vless://b831381d-6324-4d53-ad4f-8cda48b30811@104.16.7.70:443?security=tls&type=ws#CF',
  ).node;
  const cfReality = bypassUri.parseShareUri(
    `vless://b831381d-6324-4d53-ad4f-8cda48b30811@104.16.7.70:443?security=reality&pbk=${keys.publicKey}#CF-R`,
  ).node;
  expect(bypassUri.isCloudflareProxyNode(cfNode)).toBe(true);
  expect(bypassUri.isCloudflareProxyNode(cfReality)).toBe(false);
  expect(bypassUri.isCloudflareProxyNode(vless.node)).toBe(false);

  // Дедупликация host:port в parseSubscriptionText до лимита maxNodes.
  const dedupSub = bypassUri.parseSubscriptionText(
    [
      `vless://aaaaaaaa-6324-4d53-ad4f-8cda48b30811@1.2.3.4:443?security=tls#Dup1`,
      `vless://bbbbbbbb-6324-4d53-ad4f-8cda48b30811@1.2.3.4:443?security=tls#Dup2`,
      `vless://cccccccc-6324-4d53-ad4f-8cda48b30811@5.6.7.8:443?security=tls#Unique2`,
    ].join('\n'),
    { maxNodes: 2, dedupeHostPort: true },
  );
  expect(dedupSub.ok).toBe(true);
  expect(dedupSub.nodes).toHaveLength(2);
  expect(dedupSub.nodes.map((n) => n.name)).toEqual(['Dup1', 'Unique2']);

  // Сортировка по задержке: положительные по возрастанию -> непроверенные -> недоступные (-1).
  const sortedByPing = bypassUri.sortNodesByLatency([
    { id: 'dead', latencyMs: -1 },
    { id: 'untested-a' },
    { id: 'slow', latencyMs: 180 },
    { id: 'untested-b', latencyMs: 0 },
    { id: 'fast', latencyMs: 35 },
  ]);
  expect(sortedByPing.map((n) => n.id)).toEqual([
    'fast',
    'slow',
    'untested-a',
    'untested-b',
    'dead',
  ]);
  expect(bypassUri.toPublicNode({ ...vless.node, latencyMs: 42.6 }).latencyMs).toBe(43);

  // Мульти-узловой urltest: дедупликация по host:port, приоритет Reality, diversity, clash_api и фильтр RU.
  const dupVless = bypassUri.parseShareUri(
    `vless://aaaaaaaa-6324-4d53-ad4f-8cda48b30811@1.2.3.4:443?security=reality&pbk=${keys.publicKey}#Dup`,
  );
  const ruVless = bypassUri.parseShareUri(
    `vless://dddddddd-6324-4d53-ad4f-8cda48b30811@9.9.9.9:443?security=reality&pbk=${keys.publicKey}#RU%20Россия%201`,
  );
  const nlHop1 = bypassUri.parseShareUri(
    `vless://eeeeeeee-6324-4d53-ad4f-8cda48b30811@a1.hopnode.icu:443?security=reality&pbk=${keys.publicKey}#NL1`,
  );
  const nlHop2 = bypassUri.parseShareUri(
    `vless://ffffffff-6324-4d53-ad4f-8cda48b30811@a2.hopnode.icu:443?security=reality&pbk=${keys.publicKey}#NL2`,
  );
  const multi = bypassUri.buildMultiNodeSingBoxConfig({
    nodes: [
      cfNode,
      trojan.node,
      ruVless.node,
      nlHop1.node,
      nlHop2.node,
      vless.node,
      dupVless.node,
      wg.node,
    ],
    listenPort: 23457,
    excludeRestricted: true,
    excludeHostPorts: new Set(['a2.hopnode.icu:443']),
    clashApiPort: 23458,
    clashApiSecret: 'sec123',
  });
  expect(multi.nodes.some((n) => n.id === ruVless.node.id)).toBe(false);
  expect(multi.nodes.some((n) => n.id === nlHop2.node.id)).toBe(false);
  expect(multi.nodes.map((n) => n.id)).toEqual([
    nlHop1.node.id,
    vless.node.id,
    trojan.node.id,
    cfNode.id,
  ]);
  expect(multi.config.outbounds[0].type).toBe('urltest');
  expect(multi.config.outbounds[0].tag).toBe('proxy-out');
  expect(multi.config.outbounds[0].interval).toBe('10m');
  expect(multi.config.outbounds[0].tolerance).toBe(600);
  expect(multi.config.outbounds[0].interrupt_exist_connections).toBe(true);
  expect(multi.config.outbounds[0].outbounds).toEqual(['node-0', 'node-1', 'node-2', 'node-3']);
  expect(multi.config.experimental?.clash_api).toEqual({
    external_controller: '127.0.0.1:23458',
    secret: 'sec123',
  });
  expect(
    multi.config.route.rules.some(
      (r) => r.network === 'udp' && r.port === 443 && r.action === 'reject',
    ),
  ).toBe(true);
  expect(multi.config.route.rules.some((r) => r.ip_is_private)).toBe(false);
  expect(multi.tagMap['node-0'].name).toBe('NL1');

  // Схема sing-box 1.12+ для WARP (WireGuard в endpoints[], ip_is_private, ipv4_only DNS).
  const warpNode = bypassUri.buildWarpNode(
    {
      privateKey: keys.privateKey,
      peerPublicKey: warpClient.WARP_PEER_PUBLIC_KEY,
      v4: '172.16.0.2/32',
      v6: '2606:4700:110::2/128',
      reserved: [1, 2, 3],
    },
    { host: '188.114.96.3', port: 894 },
  );
  const cfg = bypassUri.buildSingBoxConfig({ node: warpNode, listenPort: 23456 });
  expect(cfg.inbounds[0]).toEqual({
    type: 'mixed',
    tag: 'mixed-in',
    listen: '127.0.0.1',
    listen_port: 23456,
  });
  expect(cfg.endpoints[0].type).toBe('wireguard');
  expect(cfg.endpoints[0].peers[0].reserved).toEqual([1, 2, 3]);
  expect(cfg.dns.servers.every((s) => typeof s.type === 'string')).toBe(true);
  expect(cfg.dns.strategy).toBe('ipv4_only');
  expect(cfg.route.default_domain_resolver).toBe('dns-local');
  expect(cfg.route.rules.some((r) => r.ip_is_private)).toBe(true);
});

test('awg-relay: шлёт junk-пакеты перед WireGuard handshake и пробрасывает ответы', async () => {
  const received = [];
  const target = dgram.createSocket('udp4');
  await new Promise((resolve) => target.bind(0, '127.0.0.1', resolve));
  const targetPort = target.address().port;

  target.on('message', (msg, rinfo) => {
    received.push(Buffer.from(msg));
    if (msg.length === 148 && msg[0] === 0x01) {
      target.send(Buffer.from('wg-reply'), rinfo.port, rinfo.address);
    }
  });

  const relay = await awgRelay.startAwgRelay('127.0.0.1', targetPort, { junkCount: 4 });
  const client = dgram.createSocket('udp4');

  try {
    const replyPromise = new Promise((resolve) => {
      client.once('message', (msg) => resolve(msg.toString('utf8')));
    });

    const handshake = Buffer.alloc(148, 0xaa);
    handshake[0] = 0x01;
    client.send(handshake, relay.port, '127.0.0.1');

    expect(await replyPromise).toBe('wg-reply');
    expect(received).toHaveLength(5);
    // Первые 4 пакета — случайный мусор с типом > 4, 5-й — сам WireGuard handshake.
    for (let i = 0; i < 4; i += 1) {
      expect(received[i].length).toBeGreaterThanOrEqual(40);
      expect(received[i][0]).toBeGreaterThan(4);
    }
    expect(received[4].equals(handshake)).toBe(true);
  } finally {
    relay.close();
    client.close();
    target.close();
  }
});

test('singbox-binary: проверка SHA-256, отмена загрузки и распаковка tar.gz / zip', async () => {
  const payload = Buffer.from('#!/bin/sh\necho ok\n', 'utf8');
  const tarGz = makeTarGz('sing-box-1.12.12-linux-amd64/sing-box', payload);
  expect(singboxBinary.extractFromTarGz(tarGz, 'sing-box').equals(payload)).toBe(true);

  const zipBuf = createZip([
    { name: 'sing-box-1.12.12-windows-amd64/sing-box.exe', data: payload },
  ]);
  expect(singboxBinary.extractFromZip(zipBuf, 'sing-box.exe').equals(payload)).toBe(true);

  const goodHash = crypto.createHash('sha256').update(tarGz).digest('hex');
  const server = http.createServer((req, res) => {
    if (req.url === '/slow') {
      res.writeHead(200, { 'content-length': String(10 * 1024 * 1024) });
      res.write(Buffer.alloc(1024, 1));
      return;
    }
    res.writeHead(200, { 'content-length': String(tarGz.length) });
    res.end(tarGz);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-sb-dl-'));

  const prevE2e = process.env.OCTO_E2E;
  const prevUrl = process.env.OCTO_SINGBOX_DOWNLOAD_URL;
  const prevHash = process.env.OCTO_SINGBOX_SHA256;
  const prevBin = process.env.OCTO_SINGBOX_BIN;
  process.env.OCTO_E2E = '1';
  delete process.env.OCTO_SINGBOX_BIN;

  try {
    // Отмена во время медленной загрузки.
    process.env.OCTO_SINGBOX_DOWNLOAD_URL = `http://127.0.0.1:${port}/slow`;
    process.env.OCTO_SINGBOX_SHA256 = goodHash;
    const dlPromise = singboxBinary.ensureBinary(tmpDir);
    setTimeout(() => singboxBinary.cancelDownload(), 50);
    await expect(dlPromise).rejects.toThrow(/отменена/);

    // Несовпадение SHA-256 отклоняется до записи бинарника.
    process.env.OCTO_SINGBOX_DOWNLOAD_URL = `http://127.0.0.1:${port}/sing-box.tar.gz`;
    process.env.OCTO_SINGBOX_SHA256 = '0'.repeat(64);
    await expect(singboxBinary.ensureBinary(tmpDir)).rejects.toThrow(/SHA-256/);
    expect(singboxBinary.findExistingBinary(tmpDir)).toBeNull();

    // Совпадение SHA-256 устанавливает бинарник в userData/bin/ с событиями прогресса.
    process.env.OCTO_SINGBOX_SHA256 = goodHash;
    const progressEvents = [];
    const installed = await singboxBinary.ensureBinary(tmpDir, {
      onProgress: (ev) => progressEvents.push(ev),
    });
    expect(installed.source).toBe('managed');
    expect(progressEvents.length).toBeGreaterThan(0);
    expect(progressEvents[progressEvents.length - 1].percent).toBe(100);
    expect(fs.readFileSync(installed.path).equals(payload)).toBe(true);

    expect(singboxBinary.removeManagedBinary(tmpDir)).toBe(true);
    expect(singboxBinary.findExistingBinary(tmpDir)).toBeNull();
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevE2e !== undefined) process.env.OCTO_E2E = prevE2e;
    else delete process.env.OCTO_E2E;
    if (prevUrl !== undefined) process.env.OCTO_SINGBOX_DOWNLOAD_URL = prevUrl;
    else delete process.env.OCTO_SINGBOX_DOWNLOAD_URL;
    if (prevHash !== undefined) process.env.OCTO_SINGBOX_SHA256 = prevHash;
    else delete process.env.OCTO_SINGBOX_SHA256;
    if (prevBin !== undefined) process.env.OCTO_SINGBOX_BIN = prevBin;
    else delete process.env.OCTO_SINGBOX_BIN;
  }
});

test('singbox-binary: резервные зеркала, обрыв загрузки и загрузка через Electron-сессию', async () => {
  const urls = singboxBinary.releaseDownloadUrls(singboxBinary.currentAsset());
  expect(urls[0]).toBe(
    `https://github.com/SagerNet/sing-box/releases/download/v${singboxBinary.SINGBOX_VERSION}/${singboxBinary.currentAsset().file}`,
  );
  expect(urls.length).toBeGreaterThan(1);
  expect(urls.slice(1).every((url) => url.includes('https://github.com/'))).toBe(true);

  const payload = Buffer.from('#!/bin/sh\necho fallback\n', 'utf8');
  const tarGz = makeTarGz('sing-box-1.12.12-linux-amd64/sing-box', payload);
  const goodHash = crypto.createHash('sha256').update(tarGz).digest('hex');
  const wrongBuf = Buffer.from('not a sing-box archive');
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url === '/404') {
      res.writeHead(404);
      res.end('no');
      return;
    }
    if (req.url === '/wrong') {
      res.writeHead(200, { 'content-length': String(wrongBuf.length) });
      res.end(wrongBuf);
      return;
    }
    if (req.url === '/good') {
      res.writeHead(200, { 'content-length': String(tarGz.length) });
      res.end(tarGz);
      return;
    }
    if (req.url === '/cut') {
      res.writeHead(200, { 'content-length': '100000' });
      res.write(Buffer.alloc(100));
      setTimeout(() => res.socket.destroy(), 30);
      return;
    }
    res.writeHead(500);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-sb-fallback-'));

  const prevE2e = process.env.OCTO_E2E;
  const prevUrl = process.env.OCTO_SINGBOX_DOWNLOAD_URL;
  const prevHash = process.env.OCTO_SINGBOX_SHA256;
  const prevBin = process.env.OCTO_SINGBOX_BIN;
  process.env.OCTO_E2E = '1';
  delete process.env.OCTO_SINGBOX_DOWNLOAD_URL;
  delete process.env.OCTO_SINGBOX_BIN;
  process.env.OCTO_SINGBOX_SHA256 = goodHash;

  let app;
  try {
    await expect(singboxBinary.downloadBuffer(`${base}/cut`)).rejects.toThrow(
      /прервалась|aborted|ECONNRESET/,
    );

    const installed = await singboxBinary.ensureBinary(tmpDir, {
      urls: [`${base}/404`, `${base}/wrong`, `${base}/good`, `${base}/never`],
    });
    expect(installed.source).toBe('managed');
    expect(fs.readFileSync(installed.path).equals(payload)).toBe(true);
    expect(hits).toEqual(['/cut', '/404', '/wrong', '/good']);

    // В Electron загрузка идёт через сессию Chromium (системный прокси/VPN),
    // а при ошибке первого источника переключается на резервный.
    const userData = path.join(tmpDir, 'profile');
    fs.mkdirSync(userData, { recursive: true });
    const appEnv = {
      ...process.env,
      OCTO_E2E: '1',
      OCTO_USER_DATA: userData,
      OCTO_HOME_URL: 'about:blank',
      OCTO_SINGBOX_SHA256: goodHash,
    };
    delete appEnv.OCTO_SINGBOX_BIN;
    delete appEnv.OCTO_SINGBOX_DOWNLOAD_URL;
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: appEnv,
    });
    await app.firstWindow();
    const result = await app.evaluate(
      async (_electron, params) => {
        const moduleApi = process.getBuiltinModule('module');
        const binary = moduleApi.createRequire(params.modulePath)(params.modulePath);
        const events = [];
        const installedResult = await binary.ensureBinary(params.profileDir, {
          urls: params.urls,
          onProgress: (event) => events.push(event),
        });
        return { installed: installedResult, lastEvent: events[events.length - 1] || null };
      },
      {
        modulePath: path.join(__dirname, '..', 'src', 'main', 'singbox-binary.js'),
        profileDir: path.join(tmpDir, 'electron-profile'),
        urls: [`${base}/404`, `${base}/good`],
      },
    );
    expect(result.installed.source).toBe('managed');
    expect(result.lastEvent?.percent).toBe(100);
    expect(fs.readFileSync(result.installed.path).equals(payload)).toBe(true);
  } finally {
    await app?.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevE2e !== undefined) process.env.OCTO_E2E = prevE2e;
    else delete process.env.OCTO_E2E;
    if (prevUrl !== undefined) process.env.OCTO_SINGBOX_DOWNLOAD_URL = prevUrl;
    else delete process.env.OCTO_SINGBOX_DOWNLOAD_URL;
    if (prevHash !== undefined) process.env.OCTO_SINGBOX_SHA256 = prevHash;
    else delete process.env.OCTO_SINGBOX_SHA256;
    if (prevBin !== undefined) process.env.OCTO_SINGBOX_BIN = prevBin;
    else delete process.env.OCTO_SINGBOX_BIN;
  }
});

test('dpi-bypass: покрывает инфраструктурные домены TikTok и не режет TLS при splitEnabled=false', async () => {
  expect(dpiBypass.isTikTokDomain('www.tiktok.com')).toBe(true);
  expect(dpiBypass.isTikTokDomain('api16-normal-c-useast1a.tiktokv.com')).toBe(true);
  expect(dpiBypass.isTikTokDomain('v16-webapp.tiktokcdn-eu.com')).toBe(true);
  expect(dpiBypass.isTikTokDomain('sf16.ttwstatic.com')).toBe(true);
  expect(dpiBypass.isTikTokDomain('evil-tiktok.com')).toBe(false);
  expect(dpiBypass.isTikTokDomain('accounts.google.com')).toBe(false);

  const chunks = [];
  const echo = net.createServer((sock) => {
    sock.on('data', (data) => {
      chunks.push(data.length);
      sock.write(data);
    });
  });
  await new Promise((resolve) => echo.listen(0, '127.0.0.1', resolve));
  const echoPort = echo.address().port;

  const prevE2e = process.env.OCTO_E2E;
  process.env.OCTO_E2E = '1';
  dpiBypass.setSplitEnabled(false);
  const proxyPort = await dpiBypass.start();

  try {
    const client = net.connect(proxyPort, '127.0.0.1');
    await new Promise((resolve) => client.once('connect', resolve));
    client.write(`CONNECT 127.0.0.1:${echoPort} HTTP/1.1\r\nHost: 127.0.0.1:${echoPort}\r\n\r\n`);
    await new Promise((resolve) => {
      let buf = '';
      const onData = (c) => {
        buf += c.toString('latin1');
        if (buf.includes('\r\n\r\n')) {
          client.off('data', onData);
          resolve();
        }
      };
      client.on('data', onData);
    });

    const payload = Buffer.concat([
      Buffer.from([0x16, 0x03, 0x01, 0x00, 0x40]),
      Buffer.alloc(64, 9),
    ]);
    client.write(payload);
    const echoed = await new Promise((resolve) => {
      let buf = Buffer.alloc(0);
      client.on('data', (c) => {
        buf = Buffer.concat([buf, c]);
        if (buf.length >= payload.length) resolve(buf);
      });
    });
    expect(echoed.subarray(0, payload.length).equals(payload)).toBe(true);
    // Без DPI-фрагментации (режим SNI-прокси) ClientHello уходит целиком одним пакетом.
    expect(chunks).toEqual([payload.length]);
    client.destroy();
  } finally {
    dpiBypass.setSplitEnabled(true);
    dpiBypass.stop();
    echo.close();
    if (prevE2e !== undefined) process.env.OCTO_E2E = prevE2e;
    else delete process.env.OCTO_E2E;
  }
});

test('встроенный обход в Electron: РФ VLESS Reality, WARP, подписка с автовыбором и восстановление при старте', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-bypass-e2e-'));
  const userData = path.join(tmpRoot, 'profile');
  fs.mkdirSync(userData, { recursive: true });
  const mockBin = createMockSingBoxScript(tmpRoot);

  const keys = warpClient.generateWireGuardKeyPair();
  const clientIdB64 = Buffer.from([17, 42, 99]).toString('base64');
  const rfNode1 = `vless://b831381d-6324-4d53-ad4f-8cda48b30811@10.20.30.40:443?security=reality&sni=www.microsoft.com&fp=chrome&pbk=${keys.publicKey}&sid=ab12#RF-Reality-1`;
  const rfNode2 = `vless://c931381d-6324-4d53-ad4f-8cda48b30822@10.20.30.41:443?security=reality&sni=www.apple.com&fp=chrome&pbk=${keys.publicKey}&sid=cd34#RF-Reality-2`;
  const vlessUri =
    'vless://b831381d-6324-4d53-ad4f-8cda48b30811@1.2.3.4:443?security=tls&sni=node1.test#Node-One';
  const trojanUri = 'trojan://supersecretpw@5.6.7.8:443?sni=node2.test#Node-Two';
  const subBody = Buffer.from(`${vlessUri}\n${trojanUri}\n`).toString('base64');

  let warpRegCount = 0;
  let rfPoolHits = 0;
  const mockServer = http.createServer((req, res) => {
    if (req.url === '/warp/reg' && req.method === 'POST') {
      warpRegCount += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          config: {
            client_id: clientIdB64,
            interface: { addresses: { v4: '172.16.0.2', v6: '2606:4700:110::2' } },
            peers: [{ public_key: warpClient.WARP_PEER_PUBLIC_KEY }],
          },
        }),
      );
      return;
    }
    if (req.url === '/rf-pool') {
      rfPoolHits += 1;
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(`${rfNode1}\n${rfNode2}\n`);
      return;
    }
    if (req.url === '/sub') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(subBody);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockServer.address().port;

  let app;
  const launchEnv = {
    ...process.env,
    OCTO_E2E: '1',
    OCTO_USER_DATA: userData,
    OCTO_HOME_URL: 'about:blank',
    OCTO_SINGBOX_BIN: mockBin,
    OCTO_RF_POOL_URL: `http://127.0.0.1:${mockPort}/rf-pool`,
    OCTO_WARP_API_URL: `http://127.0.0.1:${mockPort}/warp/reg`,
  };

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: launchEnv,
    });
    await app.firstWindow();
    const page = await waitForWindow(app, (w) => w.url().startsWith('file://'));
    expect(page).toBeTruthy();

    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(() => window.octo.cmd('panel'));
    await expect(page.locator('#panel')).toBeVisible();
    await page.click('[data-cat-head="region"]');
    await expect(page.locator('#rowBypassRf')).toBeVisible();
    await expect(page.locator('#rowBypassWarp')).toBeVisible();

    // 0. Включаем бесплатный обход РФ (VLESS Reality + urltest).
    await page.click('#rowBypassRf');
    await expect(page.locator('#rowBypassRf')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#bypassStatusLine')).toContainText('VLESS Reality');
    await expect(page.locator('#btnBypassRfRefresh')).toBeVisible();
    expect(rfPoolHits).toBeGreaterThanOrEqual(1);
    const rfProxy = await app.evaluate(({ session }) =>
      session.fromPartition('persist:octo-tiktok').resolveProxy('https://www.tiktok.com/'),
    );
    expect(rfProxy).toMatch(/SOCKS5 127\.0\.0\.1:\d+/);

    // 1. Переключаемся на Cloudflare WARP.
    await page.click('#rowBypassWarp');
    await expect(page.locator('#rowBypassWarp')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#rowBypassRf')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#bypassStatusLine')).toContainText('Cloudflare WARP');
    expect(warpRegCount).toBe(1);

    const warpProxy = await app.evaluate(({ session }) =>
      session.fromPartition('persist:octo-tiktok').resolveProxy('https://www.tiktok.com/'),
    );
    expect(warpProxy).toMatch(/SOCKS5 127\.0\.0\.1:\d+/);

    // 2. Смена узла WARP продвигает индекс эндпоинта.
    const idxBefore = readState(userData).bypass?.warpEndpointIndex;
    await page.click('#btnBypassWarpRotate');
    await expect.poll(() => readState(userData).bypass?.warpEndpointIndex).toBe(idxBefore + 1);

    // 3. Импорт подписки с двумя узлами: по умолчанию включается Автовыбор (urltest).
    await page.fill('#bypassUriInput', `http://127.0.0.1:${mockPort}/sub`);
    await page.click('[data-cmd="bypassApplyInput"]');
    await expect(page.locator('#bypassNodeRow')).toBeVisible();
    await expect(page.locator('#bypassNodeSelect')).toHaveValue('__auto__');
    await expect(page.locator('#bypassStatusLine')).toContainText('Автовыбор');
    // Поле ввода очистилось, а секреты не утекли в текст UI.
    await expect(page.locator('#bypassUriInput')).toHaveValue('');
    await expect(page.locator('#bypassStatusLine')).not.toContainText('b831381d');

    // Ручной выбор второго узла в списке.
    const secondNodeId = await page
      .locator('#bypassNodeSelect option')
      .nth(2)
      .getAttribute('value');
    await page.selectOption('#bypassNodeSelect', secondNodeId);
    await expect(page.locator('#bypassStatusLine')).toContainText('Node-Two');

    // 4. Перезапуск восстанавливает активный узел встроенного обхода до загрузки ленты.
    await app.close();
    app = null;

    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: launchEnv,
    });
    await app.firstWindow();
    const restarted = await waitForWindow(app, (w) => w.url().startsWith('file://'));
    expect(restarted).toBeTruthy();
    await restarted.waitForLoadState('domcontentloaded');
    await expect
      .poll(() =>
        app.evaluate(({ session }) =>
          session.fromPartition('persist:octo-tiktok').resolveProxy('https://www.tiktok.com/'),
        ),
      )
      .toMatch(/SOCKS5 127\.0\.0\.1:\d+/);

    // 5. Ручной прокси вытесняет встроенный обход.
    await restarted.evaluate(() => window.octo.cmd('regionProxyApply', 'socks5://127.0.0.1:1080'));
    await expect.poll(() => readState(userData).bypass?.mode).toBe('off');
  } finally {
    await app?.close();
    mockServer.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('подписка обхода сортирует серверы по наименьшему пингу и показывает задержку в MD3-списке', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-bypass-ping-e2e-'));
  const userData = path.join(tmpRoot, 'profile');
  fs.mkdirSync(userData, { recursive: true });

  const scriptPath = path.join(tmpRoot, 'mock-sing-box-ping.sh');
  const jsPath = path.join(tmpRoot, 'mock-sing-box-ping.js');
  fs.writeFileSync(
    jsPath,
    `'use strict';
const fs = require('node:fs');
const net = require('node:net');
const args = process.argv.slice(2);
const idx = args.indexOf('-c');
if (idx < 0 || !args[idx + 1]) process.exit(2);
const cfg = JSON.parse(fs.readFileSync(args[idx + 1], 'utf8'));
const inbound = Array.isArray(cfg.inbounds) ? cfg.inbounds[0] : null;
if (!inbound || inbound.listen !== '127.0.0.1' || !inbound.listen_port) process.exit(3);
const srv = net.createServer((sock) => sock.on('error', () => sock.destroy()));
srv.listen(inbound.listen_port, '127.0.0.1', () => {
  if (Array.isArray(cfg.outbounds) && cfg.outbounds[0]?.type === 'urltest') {
    process.stderr.write('DEBUG[0001] outbound/urltest[proxy-out]: outbound node-0 available: 210ms\\n');
    process.stderr.write('DEBUG[0002] outbound/urltest[proxy-out]: outbound node-1 available: 42ms\\n');
  }
});
const stop = () => { srv.close(() => process.exit(0)); setTimeout(() => process.exit(0), 200); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
`,
    'utf8',
  );
  fs.writeFileSync(scriptPath, `#!/usr/bin/env sh\nexec "${process.execPath}" "${jsPath}" "$@"\n`, {
    mode: 0o755,
  });

  const slowUri =
    'vless://b831381d-6324-4d53-ad4f-8cda48b30811@1.2.3.4:443?security=tls&sni=slow.test#Slow-NL';
  const fastUri = 'trojan://supersecretpw@5.6.7.8:443?sni=fast.test#Fast-NL';
  const ruUri =
    'vless://c931381d-6324-4d53-ad4f-8cda48b30822@9.9.9.9:443?security=tls&sni=ru.test#RU%20Россия%201';
  const subBody = Buffer.from(`${slowUri}\n${fastUri}\n${ruUri}\n`).toString('base64');

  const mockServer = http.createServer((req, res) => {
    if (req.url === '/sub') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(subBody);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockServer.address().port;

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_SINGBOX_BIN: scriptPath,
      },
    });
    await app.firstWindow();
    const page = await waitForWindow(app, (w) => w.url().startsWith('file://'));
    expect(page).toBeTruthy();

    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(() => window.octo.cmd('panel'));
    await expect(page.locator('#panel')).toBeVisible();
    await page.click('[data-cat-head="region"]');

    await page.fill('#bypassUriInput', `http://127.0.0.1:${mockPort}/sub`);
    await page.click('[data-cmd="bypassApplyInput"]');
    await expect(page.locator('#bypassNodeRow')).toBeVisible();

    await expect
      .poll(() =>
        page.locator('#bypassNodeSelect option').evaluateAll((opts) =>
          opts.map((opt) => ({
            value: opt.value,
            text: opt.textContent.trim(),
            meta: opt.dataset.meta || '',
          })),
        ),
      )
      .toEqual([
        { value: '__auto__', text: 'Автовыбор (лучший узел)', meta: '' },
        { value: expect.any(String), text: 'Fast-NL', meta: '42 мс' },
        { value: expect.any(String), text: 'Slow-NL', meta: '210 мс' },
        { value: expect.any(String), text: 'RU Россия 1', meta: '' },
      ]);

    // Российский узел не должен попадать в urltest Автовыбора, но доступен вручную в списке.
    const sbConfig = JSON.parse(
      fs.readFileSync(path.join(userData, 'bypass', 'sing-box.json'), 'utf8'),
    );
    const outServers = sbConfig.outbounds
      .filter((o) => o.tag?.startsWith('node-'))
      .map((o) => o.server);
    expect(outServers).not.toContain('9.9.9.9');
    expect(outServers).toEqual(['1.2.3.4', '5.6.7.8']);

    // Открываем MD3-меню и проверяем порядок пунктов и бейджи пинга.
    await page.click('.octo-select-trigger[data-for="bypassNodeSelect"]');
    const menuItems = await page.locator('#octoSelectMenu .octo-select-opt').evaluateAll((btns) =>
      btns.map((btn) => ({
        label: btn.querySelector('.octo-select-opt-label')?.textContent.trim() || '',
        meta: btn.querySelector('.octo-select-opt-meta')?.textContent.trim() || '',
      })),
    );
    expect(menuItems).toEqual([
      { label: 'Автовыбор (лучший узел)', meta: '' },
      { label: 'Fast-NL', meta: '42 мс' },
      { label: 'Slow-NL', meta: '210 мс' },
      { label: 'RU Россия 1', meta: '' },
    ]);
  } finally {
    await app?.close();
    mockServer.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('bypass-uri: разбор sing-box JSON, Clash YAML, ошибок xhttp/HTML/happ://', () => {
  const keys = warpClient.generateWireGuardKeyPair();
  const uuid = 'b831381d-6324-4d53-ad4f-8cda48b30811';

  // Явные ошибки для happ://, xhttp/splithttp и HTML-ответа.
  const happCrypt = bypassUri.parseShareUri('happ://crypt/AbCdEf123');
  expect(happCrypt.ok).toBe(false);
  expect(happCrypt.error).toContain('happ://crypt');

  const happPlain = bypassUri.parseShareUri('happ://routing/onadd/abc');
  expect(happPlain.ok).toBe(false);
  expect(happPlain.error).toContain('happ://');

  expect(bypassUri.unwrapHappSubscriptionUrl('happ://add/https://sub.example.com/token')).toBe(
    'https://sub.example.com/token',
  );
  expect(bypassUri.unwrapHappSubscriptionUrl('happ://crypt/https://sub.example.com/token')).toBe(
    '',
  );

  const xhttpNode = bypassUri.parseShareUri(
    `vless://${uuid}@1.2.3.4:443?security=tls&type=xhttp&path=%2Fxh#XHTTP`,
  );
  expect(xhttpNode.ok).toBe(false);
  expect(xhttpNode.error).toContain('xhttp/splithttp');

  const htmlSub = bypassUri.parseSubscriptionText('<!DOCTYPE html><html><body>Login</body></html>');
  expect(htmlSub.ok).toBe(false);
  expect(htmlSub.error).toContain('HTML');

  // sing-box JSON (outbounds + endpoints + пропуск служебных outbound + UTF-8 BOM).
  const sbJson = `\uFEFF${JSON.stringify({
    outbounds: [
      { type: 'direct', tag: 'direct' },
      { type: 'selector', tag: 'select', outbounds: ['DE-JSON'] },
      {
        type: 'vless',
        tag: 'DE-JSON',
        server: 'de.example.com',
        server_port: 443,
        uuid,
        flow: 'xtls-rprx-vision',
        tls: {
          enabled: true,
          server_name: 'www.microsoft.com',
          utls: { enabled: true, fingerprint: 'firefox' },
          reality: { enabled: true, public_key: keys.publicKey, short_id: '0123' },
        },
      },
      {
        type: 'hysteria2',
        tag: 'FI-HY2',
        server: 'fi.example.com',
        server_port: 8443,
        password: 'pw:1',
        obfs: { type: 'salamander', password: 'obfs' },
        tls: { enabled: true, server_name: 'fi.example.com', alpn: ['h3'] },
      },
      {
        type: 'shadowsocks',
        tag: 'NL-SS',
        server: '2001:db8::1',
        server_port: 8388,
        method: 'aes-256-gcm',
        password: 'p:w@ss',
      },
      {
        type: 'vmess',
        tag: 'US-VM',
        server: 'us.example.com',
        server_port: 443,
        uuid,
        alter_id: 0,
        security: 'auto',
        tls: { enabled: true, server_name: 'us.example.com' },
        transport: { type: 'ws', path: '/ws', headers: { Host: 'cdn.example.com' } },
      },
    ],
    endpoints: [
      {
        type: 'wireguard',
        tag: 'WG-EP',
        address: ['10.0.0.2/32'],
        private_key: keys.privateKey,
        mtu: 1280,
        peers: [
          {
            address: '1.2.3.4',
            port: 51820,
            public_key: warpClient.WARP_PEER_PUBLIC_KEY,
            reserved: [1, 2, 3],
          },
        ],
      },
    ],
  })}`;
  const sbSub = bypassUri.parseSubscriptionText(sbJson);
  expect(sbSub.ok).toBe(true);
  expect(sbSub.nodes.map((n) => n.name)).toEqual(['DE-JSON', 'FI-HY2', 'NL-SS', 'US-VM', 'WG-EP']);
  expect(sbSub.nodes[0].outbound.tls.reality.short_id).toBe('0123');
  expect(sbSub.nodes[0].outbound.tls.utls.fingerprint).toBe('firefox');
  expect(sbSub.nodes[1].outbound.obfs).toEqual({ type: 'salamander', password: 'obfs' });
  expect(sbSub.nodes[2].host).toBe('2001:db8::1');
  expect(sbSub.nodes[2].outbound.password).toBe('p:w@ss');
  expect(sbSub.nodes[3].outbound.transport).toEqual({
    type: 'ws',
    path: '/ws',
    headers: { Host: 'cdn.example.com' },
  });
  expect(sbSub.nodes[4].endpoint.peers[0].reserved).toEqual([1, 2, 3]);
  // Каждый узел должен повторно разбираться из node.raw (как делает parseSavedNodes).
  for (const n of sbSub.nodes) expect(bypassUri.parseShareUri(n.raw).ok).toBe(true);

  // base64-кодированный sing-box JSON с одним xhttp-узлом должен вернуть понятную ошибку.
  const xhttpJsonB64 = Buffer.from(
    JSON.stringify({
      outbounds: [
        {
          type: 'vless',
          tag: 'Only-XHTTP',
          server: 'xh.example.com',
          server_port: 443,
          uuid,
          tls: { enabled: true, server_name: 'xh.example.com' },
          transport: { type: 'xhttp', path: '/xh' },
        },
      ],
    }),
  ).toString('base64');
  const xhttpJsonSub = bypassUri.parseSubscriptionText(xhttpJsonB64);
  expect(xhttpJsonSub.ok).toBe(false);
  expect(xhttpJsonSub.error).toContain('xhttp/splithttp');

  // Clash/Mihomo YAML (block-style с ведущим нулём в short-id, alpn без доп. отступа + flow-style).
  const clashYaml = [
    'mixed-port: 7890',
    'proxies:',
    '  - name: "DE #1 Reality"',
    '    type: vless',
    '    server: de.clash.test',
    '    port: 443',
    `    uuid: ${uuid}`,
    '    network: tcp',
    '    tls: true',
    '    servername: www.microsoft.com',
    '    client-fingerprint: chrome',
    '    flow: xtls-rprx-vision',
    '    reality-opts:',
    `      public-key: ${keys.publicKey}`,
    '      short-id: 0123',
    '  - name: FI WS',
    '    type: trojan',
    '    server: fi.clash.test',
    '    port: 443',
    '    password: pw123',
    '    network: ws',
    '    ws-opts:',
    '      path: /t',
    '      headers:',
    '        Host: cdn.clash.test',
    '    alpn:',
    '    - h2',
    '    - http/1.1',
    `  - { name: 'NL Flow', type: ss, server: nl.clash.test, port: 8388, cipher: aes-256-gcm, password: 'sec' }`,
    'proxy-groups:',
    '  - name: Auto',
    '    type: url-test',
  ].join('\n');
  const clashSub = bypassUri.parseSubscriptionText(clashYaml);
  expect(clashSub.ok).toBe(true);
  expect(clashSub.nodes.map((n) => n.name)).toEqual(['DE #1 Reality', 'FI WS', 'NL Flow']);
  expect(clashSub.nodes[0].outbound.tls.reality.short_id).toBe('0123');
  expect(clashSub.nodes[1].outbound.tls.alpn).toEqual(['h2', 'http/1.1']);
  expect(clashSub.nodes[1].outbound.transport).toEqual({
    type: 'ws',
    path: '/t',
    headers: { Host: 'cdn.clash.test' },
  });
  expect(clashSub.nodes[2].outbound.method).toBe('aes-256-gcm');
  for (const n of clashSub.nodes) expect(bypassUri.parseShareUri(n.raw).ok).toBe(true);
});

test('подписка обхода повторяет запрос с fallback User-Agent и распаковывает happ://add/', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-bypass-ua-e2e-'));
  const userData = path.join(tmpRoot, 'profile');
  fs.mkdirSync(userData, { recursive: true });

  const scriptPath = path.join(tmpRoot, 'mock-sing-box-ua.sh');
  const jsPath = path.join(tmpRoot, 'mock-sing-box-ua.js');
  fs.writeFileSync(
    jsPath,
    `'use strict';
const fs = require('node:fs');
const net = require('node:net');
const args = process.argv.slice(2);
const idx = args.indexOf('-c');
if (idx < 0 || !args[idx + 1]) process.exit(2);
const cfg = JSON.parse(fs.readFileSync(args[idx + 1], 'utf8'));
const inbound = Array.isArray(cfg.inbounds) ? cfg.inbounds[0] : null;
if (!inbound || inbound.listen !== '127.0.0.1' || !inbound.listen_port) process.exit(3);
const srv = net.createServer((sock) => sock.on('error', () => sock.destroy()));
srv.listen(inbound.listen_port, '127.0.0.1');
const stop = () => { srv.close(() => process.exit(0)); setTimeout(() => process.exit(0), 200); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
`,
    'utf8',
  );
  fs.writeFileSync(scriptPath, `#!/usr/bin/env sh\nexec "${process.execPath}" "${jsPath}" "$@"\n`, {
    mode: 0o755,
  });

  const seenUas = [];
  const mockServer = http.createServer((req, res) => {
    if (req.url === '/happ-sub') {
      const ua = String(req.headers['user-agent'] || '');
      seenUas.push(ua);
      if (ua.startsWith('TikTok-Octo/')) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<!DOCTYPE html><html><body>Use VPN client</body></html>');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          outbounds: [
            {
              type: 'vless',
              tag: 'Happ-NL',
              server: '1.2.3.4',
              server_port: 443,
              uuid: 'b831381d-6324-4d53-ad4f-8cda48b30811',
              tls: { enabled: true, server_name: 'happ.test' },
            },
          ],
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockServer.address().port;

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        OCTO_SINGBOX_BIN: scriptPath,
      },
    });
    await app.firstWindow();
    const page = await waitForWindow(app, (w) => w.url().startsWith('file://'));
    expect(page).toBeTruthy();

    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(() => window.octo.cmd('panel'));
    await expect(page.locator('#panel')).toBeVisible();
    await page.click('[data-cat-head="region"]');

    await page.fill('#bypassUriInput', `happ://add/http://127.0.0.1:${mockPort}/happ-sub`);
    await page.click('[data-cmd="bypassApplyInput"]');
    await expect(page.locator('#bypassStatusLine')).toContainText('Happ-NL');
    expect(seenUas[0]).toMatch(/^TikTok-Octo\//);
    expect(seenUas[1]).toMatch(/^sing-box\//);
    expect(readState(userData).bypass?.subscriptionUrl).toBe(
      `http://127.0.0.1:${mockPort}/happ-sub`,
    );
  } finally {
    await app?.close();
    mockServer.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
