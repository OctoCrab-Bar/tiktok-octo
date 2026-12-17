'use strict';

const fs = require('node:fs');
const http2 = require('node:http2');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Локальный обход DPI: включение, настоящий CONNECT-туннель, фрагментация
 * первого TLS-куска и выключение.
 *
 * Сеть не нужна: целимся в локальный echo-сервер. Проверка обхода DPI по
 * настоящему TikTok невозможна — блокировки в тестовой среде нет.
 */

async function waitForWindow(app, predicate) {
  let page = app.windows().find(predicate);
  for (let attempt = 0; attempt < 60 && !page; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    page = app.windows().find(predicate);
  }
  return page;
}

function waitForFileWindow(app) {
  return waitForWindow(app, (candidate) => candidate.url().startsWith('file://'));
}

function readState(userData) {
  try {
    return JSON.parse(fs.readFileSync(path.join(userData, 'octo-state.json'), 'utf8'));
  } catch {
    return {};
  }
}

function startEcho() {
  return new Promise((resolve) => {
    const chunks = [];
    const server = net.createServer((socket) => {
      socket.on('data', (data) => {
        chunks.push(data.length);
        socket.write(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, chunks }));
  });
}

function readUntil(socket, marker) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => {
      socket.off('data', onData);
      reject(new Error('ответ прокси не пришёл'));
    }, 5000);
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.includes(marker)) {
        clearTimeout(timer);
        socket.off('data', onData);
        resolve(buffer.toString('latin1'));
      }
    };
    socket.on('data', onData);
  });
}

function readBytes(socket, size) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => {
      socket.off('data', onData);
      reject(new Error('данные не вернулись'));
    }, 5000);
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length >= size) {
        clearTimeout(timer);
        socket.off('data', onData);
        resolve(buffer);
      }
    };
    socket.on('data', onData);
  });
}

function connect(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

test('обход DPI: туннель, фрагментация и выключение', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-dpi-'));
  const echo = await startEcho();
  let app;
  let client;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();
    const page = await waitForFileWindow(app);
    expect(page, 'окно с полосой заголовка не появилось').toBeTruthy();

    // Включаем обход: сервер поднимается на случайном порту 127.0.0.1.
    await page.evaluate(() => window.octo.cmd('dpiToggle'));
    await expect.poll(() => readState(userData).dpiBypass).toBe(true);

    const resolved = await app.evaluate(({ session }) =>
      session.fromPartition('persist:octo-tiktok').resolveProxy('https://www.tiktok.com/'),
    );
    const match = /PROXY (127\.0\.0\.1:\d+)/.exec(resolved);
    expect(match, `Chromium не использует локальный обход: ${resolved}`).toBeTruthy();
    const proxyPort = Number(match[1].split(':')[1]);

    // CONNECT до локального сервера и фрагментированный первый пакет.
    client = await connect(proxyPort);
    client.write(`CONNECT 127.0.0.1:${echo.port} HTTP/1.1\r\nHost: 127.0.0.1:${echo.port}\r\n\r\n`);
    const head = await readUntil(client, '\r\n\r\n');
    expect(head).toContain('200');

    const payload = Buffer.concat([
      Buffer.from([0x16, 0x03, 0x01, 0x00, 0x64]),
      Buffer.alloc(295, 7),
    ]);
    client.write(payload);
    const echoed = await readBytes(client, payload.length);
    expect(echoed.subarray(0, payload.length).equals(payload)).toBe(true);

    // Первый TLS-кусок пришёл на сервер несколькими пакетами, а не целиком.
    expect(echo.chunks.length).toBeGreaterThan(1);

    // Выключение: Chromium снова ходит напрямую, порт закрыт.
    await page.evaluate(() => window.octo.cmd('dpiToggle'));
    await expect.poll(() => readState(userData).dpiBypass).toBe(false);
    const direct = await app.evaluate(({ session }) =>
      session.fromPartition('persist:octo-tiktok').resolveProxy('https://www.tiktok.com/'),
    );
    expect(direct).toBe('DIRECT');

    client.destroy();
    client = null;
    await expect(connect(proxyPort)).rejects.toThrow();
  } finally {
    client?.destroy();
    echo.server.close();
    await app?.close();
  }
});

test('обход DPI вытесняет адрес прокси и наоборот', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-dpi-switch-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();
    const page = await waitForFileWindow(app);
    expect(page, 'окно с полосой заголовка не появилось').toBeTruthy();

    // Сначала свой прокси.
    await page.evaluate(() => window.octo.cmd('regionProxyApply', 'socks5://127.0.0.1:1080'));
    await expect.poll(() => readState(userData).region?.proxy).toBe('socks5://127.0.0.1:1080');

    // Включение обхода убирает адрес: два способа не смешиваются.
    await page.evaluate(() => window.octo.cmd('dpiToggle'));
    await expect.poll(() => readState(userData).dpiBypass).toBe(true);
    expect(readState(userData).region?.proxy).toBe('');

    // Переключатель в панели отражает состояние.
    await page.click('#btnPanel');
    await page.click('[data-cat-head="region"]');
    await expect(page.locator('#rowDpiBypass')).toHaveAttribute('aria-checked', 'true');

    // Обратно: адрес прокси выключает обход.
    await page.evaluate(() => window.octo.cmd('regionProxyApply', 'socks5://127.0.0.1:1080'));
    await expect.poll(() => readState(userData).dpiBypass).toBe(false);
    expect(readState(userData).region?.proxy).toBe('socks5://127.0.0.1:1080');
    await expect(page.locator('#rowDpiBypass')).toHaveAttribute('aria-checked', 'false');
  } finally {
    await app?.close();
  }
});

test('обход DPI закрывает простаивающий туннель', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-dpi-idle-'));
  const echo = await startEcho();
  let app;
  let client;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
        // Секунды в тесте не ждём: продовый таймаут — 5 минут.
        OCTO_DPI_IDLE_MS: '400',
      },
    });

    await app.firstWindow();
    const page = await waitForFileWindow(app);
    expect(page, 'окно с полосой заголовка не появилось').toBeTruthy();

    await page.evaluate(() => window.octo.cmd('dpiToggle'));
    await expect.poll(() => readState(userData).dpiBypass).toBe(true);

    const resolved = await app.evaluate(({ session }) =>
      session.fromPartition('persist:octo-tiktok').resolveProxy('https://www.tiktok.com/'),
    );
    const match = /PROXY (127\.0\.0\.1:\d+)/.exec(resolved);
    expect(match, `Chromium не использует локальный обход: ${resolved}`).toBeTruthy();
    const proxyPort = Number(match[1].split(':')[1]);

    client = await connect(proxyPort);
    client.write(`CONNECT 127.0.0.1:${echo.port} HTTP/1.1\r\nHost: 127.0.0.1:${echo.port}\r\n\r\n`);
    expect(await readUntil(client, '\r\n\r\n')).toContain('200');

    // Ничего не отправляем: туннель должен закрыться сам по idle-таймауту.
    const closed = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 5000);
      client.once('close', () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    expect(closed).toBe(true);
  } finally {
    client?.destroy();
    echo.server.close();
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('сохранённый обход DPI применяется до первой загрузки', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-dpi-start-'));
  fs.writeFileSync(path.join(userData, 'octo-state.json'), JSON.stringify({ dpiBypass: true }));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();
    // prepareDpi() поднимает сервер до createView(), а сессия получает
    // proxyRules до первого loadURL.
    await expect
      .poll(() =>
        app.evaluate(({ session }) =>
          session.fromPartition('persist:octo-tiktok').resolveProxy('https://www.tiktok.com/'),
        ),
      )
      .toMatch(/PROXY 127\.0\.0\.1:\d+/);
    expect(readState(userData).dpiBypass).toBe(true);
  } finally {
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

function buildFakeClientHello(hostname) {
  const hostBytes = Buffer.from(hostname, 'ascii');
  const sniEntry = Buffer.alloc(3 + hostBytes.length);
  sniEntry[0] = 0x00;
  sniEntry.writeUInt16BE(hostBytes.length, 1);
  hostBytes.copy(sniEntry, 3);

  const sniList = Buffer.alloc(2 + sniEntry.length);
  sniList.writeUInt16BE(sniEntry.length, 0);
  sniEntry.copy(sniList, 2);

  const sniExt = Buffer.alloc(4 + sniList.length);
  sniExt.writeUInt16BE(0x0000, 0);
  sniExt.writeUInt16BE(sniList.length, 2);
  sniList.copy(sniExt, 4);

  const otherExt = Buffer.from([0x00, 0x17, 0x00, 0x00]);
  const exts = Buffer.concat([otherExt, sniExt]);
  const extBlock = Buffer.alloc(2 + exts.length);
  extBlock.writeUInt16BE(exts.length, 0);
  exts.copy(extBlock, 2);

  const body = Buffer.concat([
    Buffer.from([0x03, 0x03]),
    Buffer.alloc(32, 0xaa),
    Buffer.from([0x00]),
    Buffer.from([0x00, 0x02, 0x13, 0x01]),
    Buffer.from([0x01, 0x00]),
    extBlock,
  ]);

  const hs = Buffer.alloc(4 + body.length);
  hs[0] = 0x01;
  hs[1] = (body.length >> 16) & 0xff;
  hs[2] = (body.length >> 8) & 0xff;
  hs[3] = body.length & 0xff;
  body.copy(hs, 4);

  const rec = Buffer.alloc(5 + hs.length);
  rec[0] = 0x16;
  rec[1] = 0x03;
  rec[2] = 0x01;
  rec.writeUInt16BE(hs.length, 3);
  hs.copy(rec, 5);
  return rec;
}

test('разбиение TLS ClientHello режет запись внутри SNI', () => {
  const { findClientHelloSni, buildTlsPieces } = require('../src/main/dpi-bypass');

  const hello = buildFakeClientHello('www.tiktok.com');
  const sni = findClientHelloSni(hello);
  expect(sni).not.toBeNull();
  expect(hello.subarray(sni.start, sni.end).toString('ascii')).toBe('www.tiktok.com');

  const pieces = buildTlsPieces(hello);
  expect(pieces.length).toBeGreaterThan(2);

  let reassembledPayload = Buffer.alloc(0);
  for (const piece of pieces) {
    expect(piece[0]).toBe(0x16);
    expect(piece.subarray(1, 3)).toEqual(Buffer.from([0x03, 0x01]));
    const len = piece.readUInt16BE(3);
    expect(piece.length).toBe(5 + len);
    expect(piece.toString('ascii')).not.toContain('tiktok.com');
    reassembledPayload = Buffer.concat([reassembledPayload, piece.subarray(5)]);
  }
  expect(reassembledPayload).toEqual(hello.subarray(5));
});

test('разбиение TLS без SNI сохраняет целостность данных', () => {
  const { findClientHelloSni, buildTlsPieces } = require('../src/main/dpi-bypass');

  const raw = Buffer.concat([Buffer.from([0x16, 0x03, 0x01, 0x00, 0x40]), Buffer.alloc(64, 0x55)]);
  expect(findClientHelloSni(raw)).toBeNull();

  const pieces = buildTlsPieces(raw);
  expect(pieces.length).toBeGreaterThan(1);
  expect(Buffer.concat(pieces)).toEqual(raw);
});

test('isPrivateHost блокирует альтернативные IPv4/IPv6-нотации и пропускает внешние хосты', () => {
  const { isPrivateHost } = require('../src/main/dpi-bypass');

  for (const blocked of [
    '127.0.0.1',
    '127.1',
    '0x7f000001',
    '2130706433',
    '0177.0.0.1',
    'localhost.',
    '::1',
    '0:0:0:0:0:0:0:1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '169.254.169.254',
    '10.0.0.1',
  ]) {
    expect(isPrivateHost(blocked), blocked).toBe(true);
  }

  for (const allowed of ['1.1.1.1', '8.8.8.8', 'www.tiktok.com']) {
    expect(isPrivateHost(allowed), allowed).toBe(false);
  }
});

test('обход DPI переживает обрыв клиентского сокета до завершения CONNECT', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-dpi-abort-'));
  const echo = await startEcho();
  let app;
  let aborted;
  let client;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();
    const page = await waitForFileWindow(app);
    await page.evaluate(() => window.octo.cmd('dpiToggle'));
    await expect.poll(() => readState(userData).dpiBypass).toBe(true);

    const resolved = await app.evaluate(({ session }) =>
      session.fromPartition('persist:octo-tiktok').resolveProxy('https://www.tiktok.com/'),
    );
    const proxyPort = Number(/PROXY 127\.0\.0\.1:(\d+)/.exec(resolved)[1]);

    aborted = await connect(proxyPort);
    aborted.write('CONNECT 127.0.0.1:');
    aborted.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100));

    client = await connect(proxyPort);
    client.write(`CONNECT 127.0.0.1:${echo.port} HTTP/1.1\r\nHost: 127.0.0.1:${echo.port}\r\n\r\n`);
    expect(await readUntil(client, '\r\n\r\n')).toContain('200');
  } finally {
    aborted?.destroy();
    client?.destroy();
    echo.server.close();
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('обход DPI блокирует нестандартные локальные IP и приватный результат DNS/DoH', async () => {
  const dns = require('node:dns');
  const dpi = require('../src/main/dpi-bypass');
  const { canonicalizeIp, isPrivateHost, allowedTarget, lookupPublicIp, start, stop } = dpi;

  const privateInputs = [
    'localhost',
    'localhost.',
    'sub.localhost.',
    '127.0.0.1',
    '127.0.0.1.',
    '127.1',
    '127.0.1',
    '2130706433',
    '0x7f000001',
    '0177.0.0.1',
    '017700000001',
    '0',
    '0.0.0.0',
    '10.0.0.1',
    '172.16.5.4',
    '192.168.1.1',
    '169.254.169.254',
    '::1',
    '[::1]',
    '[::ffff:127.0.0.1]',
    '::ffff:7f00:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '0:0:0:0:0:ffff:7f00:1',
    'fe80::1%eth0',
    'fc00::1',
    'fd12:3456::1',
  ];
  for (const host of privateInputs) {
    expect(isPrivateHost(host), `ожидалась блокировка: ${host}`).toBe(true);
    expect(allowedTarget(host, 443), `allowedTarget должен запрещать: ${host}`).toBe(false);
  }

  expect(canonicalizeIp('0x01010101')).toBe('1.1.1.1');
  expect(isPrivateHost('1.1.1.1')).toBe(false);
  expect(allowedTarget('www.tiktok.com', 443)).toBe(true);

  const blockedDns = await lookupPublicIp('rebind.example', async () => [
    { address: '::ffff:127.0.0.1', family: 6 },
  ]);
  expect(blockedDns).toEqual({ ok: false, blocked: true });

  const publicDns = await lookupPublicIp('example.com', async () => [
    { address: '93.184.216.34', family: 4 },
  ]);
  expect(publicDns).toEqual({ ok: true, ip: '93.184.216.34' });

  // Реальный туннель в обычном режиме (без OCTO_E2E) отклоняет локальные формы и DNS на 127.0.0.1.
  const prevE2e = process.env.OCTO_E2E;
  const prevDoh = process.env.OCTO_DOH_URL;
  const origLookup = dns.promises.lookup;
  delete process.env.OCTO_E2E;
  process.env.OCTO_DOH_URL = 'https://127.0.0.1:1/dns-query';
  let proxyPort = 0;
  try {
    proxyPort = await start();
    for (const target of [
      '[::ffff:127.0.0.1]:443',
      '[::ffff:7f00:1]:443',
      '[0:0:0:0:0:ffff:127.0.0.1]:443',
      'localhost.:443',
      '127.1:443',
      '0x7f000001:443',
    ]) {
      const sock = await connect(proxyPort);
      sock.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
      const resp = await readUntil(sock, '\r\n\r\n');
      sock.destroy();
      expect(resp, `туннель не заблокировал ${target}`).toContain('403 Forbidden');
    }

    // Симулируем DNS-ответ 127.0.0.1 для доменного имени: соединение отклоняется до net.connect.
    dns.promises.lookup = async () => [{ address: '127.0.0.1', family: 4 }];
    const sock = await connect(proxyPort);
    sock.write('CONNECT rebind.test:443 HTTP/1.1\r\nHost: rebind.test:443\r\n\r\n');
    const resp = await readUntil(sock, '\r\n\r\n');
    sock.destroy();
    expect(resp).toContain('403 Forbidden');
  } finally {
    dns.promises.lookup = origLookup;
    stop();
    if (prevE2e !== undefined) process.env.OCTO_E2E = prevE2e;
    if (prevDoh !== undefined) process.env.OCTO_DOH_URL = prevDoh;
    else delete process.env.OCTO_DOH_URL;
  }
});

function buildMockDnsResponse(queryBuf, ipBytes, rcode = 0) {
  const header = Buffer.alloc(12);
  queryBuf.copy(header, 0, 0, 2);
  header.writeUInt16BE(0x8180 | (rcode & 0x0f), 2);
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(ipBytes ? 1 : 0, 6);

  const question = queryBuf.subarray(12);
  if (!ipBytes) return Buffer.concat([header, question]);

  const answer = Buffer.from([
    0xc0,
    0x0c,
    0x00,
    0x01,
    0x00,
    0x01,
    0x00,
    0x00,
    0x00,
    0x3c,
    0x00,
    0x04,
    ...ipBytes,
  ]);
  return Buffer.concat([header, question, answer]);
}

function readDnsQname(queryBuf) {
  const labels = [];
  let offset = 12;
  while (offset < queryBuf.length && queryBuf[offset] !== 0) {
    const len = queryBuf[offset];
    labels.push(queryBuf.subarray(offset + 1, offset + 1 + len).toString('ascii'));
    offset += 1 + len;
  }
  return labels.join('.');
}

test('RFC 8484 DoH (dns.malw.link) резолвит домены TikTok, отбрасывает 0.0.0.0 и не трогает сторонние домены', async () => {
  const dpi = require('../src/main/dpi-bypass');
  const { buildDnsQuery, parseDnsARecord, parseDohUrl, resolveTargetHost, setDnsConfig } = dpi;

  const sampleQuery = buildDnsQuery('www.tiktok.com');
  expect(sampleQuery).toBeInstanceOf(Buffer);
  expect(readDnsQname(sampleQuery)).toBe('www.tiktok.com');

  const validResp = buildMockDnsResponse(sampleQuery, [48, 102, 233, 174]);
  expect(parseDnsARecord(validResp)?.ip).toBe('48.102.233.174');

  const zeroResp = buildMockDnsResponse(sampleQuery, [0, 0, 0, 0]);
  expect(parseDnsARecord(zeroResp)).toBeNull();

  const errResp = buildMockDnsResponse(sampleQuery, [48, 102, 233, 174], 3);
  expect(parseDnsARecord(errResp)).toBeNull();

  expect(parseDohUrl('https://dns.example.com/dns-query')).toEqual({
    ok: true,
    url: 'https://dns.example.com/dns-query',
  });
  expect(parseDohUrl('ftp://dns.example.com/dns-query').ok).toBe(false);
  expect(parseDohUrl('https://user:pass@dns.example.com/dns-query').ok).toBe(false);

  const seenDomains = [];
  const h2Server = http2.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const qname = readDnsQname(body);
      seenDomains.push(qname);
      const ip = qname === 'www.tiktok.com' ? [48, 102, 233, 174] : [0, 0, 0, 0];
      const payload = buildMockDnsResponse(body, ip);
      res.writeHead(200, { 'content-type': 'application/dns-message' });
      res.end(payload);
    });
  });

  await new Promise((resolve) => h2Server.listen(0, '127.0.0.1', resolve));
  const h2Port = h2Server.address().port;
  const prevE2e = process.env.OCTO_E2E;
  const prevMalwUrl = process.env.OCTO_MALW_DOH_URL;
  process.env.OCTO_E2E = '1';
  process.env.OCTO_MALW_DOH_URL = `http://127.0.0.1:${h2Port}/dns-query`;

  try {
    setDnsConfig({ preset: 'malw', customUrl: '' });
    expect(await resolveTargetHost('www.tiktok.com')).toBe('48.102.233.174');
    // 0.0.0.0 игнорируется: в E2E без OCTO_DOH_URL идёт откат на исходное имя.
    expect(await resolveTargetHost('ads.tiktok.com')).toBe('ads.tiktok.com');
    // Сторонние домены в dns.malw.link не уходят.
    expect(await resolveTargetHost('accounts.google.com')).toBe('accounts.google.com');
    expect(seenDomains).toEqual(['www.tiktok.com', 'ads.tiktok.com']);
  } finally {
    setDnsConfig({ preset: 'off', customUrl: '' });
    h2Server.closeAllConnections?.();
    await new Promise((resolve) => h2Server.close(resolve));
    if (prevE2e !== undefined) process.env.OCTO_E2E = prevE2e;
    else delete process.env.OCTO_E2E;
    if (prevMalwUrl !== undefined) process.env.OCTO_MALW_DOH_URL = prevMalwUrl;
    else delete process.env.OCTO_MALW_DOH_URL;
  }
});

test('экспериментальный выбор DNS (DoH) переключается, принимает свой URL и восстанавливается при старте', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-malw-dns-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();
    const page = await waitForFileWindow(app);
    expect(page, 'окно с полосой заголовка не появилось').toBeTruthy();

    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(() => window.octo.cmd('panel'));
    await expect(page.locator('#panel')).toBeVisible();
    await page.click('[data-cat-head="experimental"]');
    await expect(page.locator('#dnsPresetSelect')).toHaveValue('off');
    await expect(page.locator('#dnsCustomBox')).toBeHidden();

    // Выбор dns.malw.link поднимает локальный туннель, не трогая флаг dpiBypass.
    await page.selectOption('#dnsPresetSelect', 'malw');
    await expect.poll(() => readState(userData).dnsPreset).toBe('malw');
    expect(readState(userData).malwDns).toBe(true);
    expect(readState(userData).dpiBypass).toBe(false);

    await expect
      .poll(() =>
        app.evaluate(({ session }) =>
          session.fromPartition('persist:octo-tiktok').resolveProxy('https://www.tiktok.com/'),
        ),
      )
      .toMatch(/PROXY 127\.0\.0\.1:\d+/);

    // Переключение на другой DNS (Comss.one) обновляет состояние без перезапуска.
    await page.selectOption('#dnsPresetSelect', 'comss');
    await expect.poll(() => readState(userData).dnsPreset).toBe('comss');
    expect(readState(userData).malwDns).toBe(false);

    // Выбор «Свой DoH…» открывает поле, отбрасывает кривой URL и сохраняет валидный HTTPS.
    await page.selectOption('#dnsPresetSelect', 'custom');
    await expect(page.locator('#dnsCustomBox')).toBeVisible();
    await page.fill('#dnsCustomInput', 'ftp://invalid.example');
    await page.click('[data-cmd="dnsCustomApply"]');
    expect(readState(userData).dnsCustomUrl || '').toBe('');

    await page.fill('#dnsCustomInput', 'https://dns.example.test/dns-query');
    await page.click('[data-cmd="dnsCustomApply"]');
    await expect
      .poll(() => readState(userData).dnsCustomUrl)
      .toBe('https://dns.example.test/dns-query');
    expect(readState(userData).dnsPreset).toBe('custom');

    // Свой прокси вытесняет экспериментальный DoH.
    await page.evaluate(() => window.octo.cmd('regionProxyApply', 'socks5://127.0.0.1:1080'));
    await expect.poll(() => readState(userData).dnsPreset).toBe('off');
    await expect(page.locator('#dnsPresetSelect')).toHaveValue('off');

    // Повторное включение пресета убирает прокси и сохраняется после перезапуска.
    await page.selectOption('#dnsPresetSelect', 'quad9');
    await expect.poll(() => readState(userData).dnsPreset).toBe('quad9');
    expect(readState(userData).region?.proxy).toBe('');

    await app.close();
    app = null;

    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });
    await app.firstWindow();
    await expect
      .poll(() =>
        app.evaluate(({ session }) =>
          session.fromPartition('persist:octo-tiktok').resolveProxy('https://www.tiktok.com/'),
        ),
      )
      .toMatch(/PROXY 127\.0\.0\.1:\d+/);
    expect(readState(userData).dnsPreset).toBe('quad9');
  } finally {
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
