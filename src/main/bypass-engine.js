'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const path = require('node:path');
const { app, safeStorage, session } = require('electron');
const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const bypassUri = require('./bypass-uri');
const warpClient = require('./warp-client');
const awgRelay = require('./awg-relay');
const singboxBinary = require('./singbox-binary');
const dpiBypass = require('./dpi-bypass');
const logger = require('./logger');

/**
 * Встроенный движок обхода блокировок и геобана РФ (sing-box).
 *
 * Три режима — только для трафика TikTok Octo (локальный SOCKS5 на 127.0.0.1,
 * остальная система не затрагивается):
 *   • 'rf'   — бесплатный обход РФ в один клик: подгружает свежие публичные
 *     узлы VLESS + Reality и через нативный urltest sing-box сам выбирает
 *     быстрый рабочий сервер, через который открывается TikTok.
 *   • 'warp' — бесплатный Cloudflare WARP через sing-box с AmneziaWG
 *     UDP junk-пакетами перед рукопожатием WireGuard и перебором узлов.
 *   • 'uri'  — свои ключи vless:// (Reality), trojan://, ss://, hy2://,
 *     vmess://, tuic://, wg:// или HTTPS-подписка (с автовыбором лучшего узла).
 *
 * Ключи, пароли и профиль WARP шифруются через safeStorage (если доступно),
 * конфиги пишутся с правами 0600, а секреты не попадают ни в логи, ни в
 * renderer, ни в экспорт настроек и резервные копии.
 */

const START_WAIT_MS = 6500;
const PROBE_TIMEOUT_MS = 4500;
const URLTEST_WARMUP_TIMEOUT_MS = 16_000;
const URLTEST_PROBE_URL = 'https://www.tiktok.com/favicon.ico';
const WARP_PROBE_URL = 'https://cp.cloudflare.com/generate_204';
const SUB_TIMEOUT_MS = 10_000;
const SUB_MAX_BYTES = 1024 * 1024;
const WARP_ROTATE_ATTEMPTS = 5;
const RF_POOL_BATCH_SIZE = 24;
const RF_POOL_MAX_BATCHES = 2;
const RF_POOL_CACHE_TTL_MS = 10 * 60_000;
const RF_POOL_SAVE_LIMIT = 48;

// Публичные списки VLESS + Reality сообщества igareck/vpn-configs-for-russia
// (обновляются ежечасно, доступны из РФ через cdn.jsdelivr.net без VPN):
// 1) узлы под белые списки мобильных операторов РФ;
// 2) прямые международные Reality-узлы для домашних сетей РФ и других стран.
const RF_POOL_FEEDS = [
  [
    'https://cdn.jsdelivr.net/gh/igareck/vpn-configs-for-russia@main/Vless-Reality-White-Lists-Rus-Mobile.txt',
    'https://raw.githubusercontent.com/igareck/vpn-configs-for-russia/main/Vless-Reality-White-Lists-Rus-Mobile.txt',
  ],
  [
    'https://cdn.jsdelivr.net/gh/igareck/vpn-configs-for-russia@main/BLACK_VLESS_RUS.txt',
    'https://raw.githubusercontent.com/igareck/vpn-configs-for-russia/main/BLACK_VLESS_RUS.txt',
  ],
];

const URLTEST_AVAILABLE_RE = /outbound(?:\s+|\/[^\[]+\[)(node-\d+)\]?\s+available:\s*(\d+)ms/i;

let child = null;
let activeRelay = null;
let activeToken = 0;
let queue = Promise.resolve();
let onBeforeActivate = null;
let onAfterChange = null;
let probeSeq = 0;
let cachedRfPool = { fetchedAt: 0, nodes: [] };

function userDataDir() {
  try {
    return app.getPath('userData');
  } catch {
    return '';
  }
}

function canEncrypt() {
  try {
    return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

function encryptSecrets(obj) {
  const json = JSON.stringify(obj || {});
  if (canEncrypt()) {
    try {
      return {
        secrets: safeStorage.encryptString(json).toString('base64'),
        secretsEncrypted: true,
      };
    } catch {
      /* fallback ниже */
    }
  }
  return { secrets: json, secretsEncrypted: false };
}

function decryptSecrets(saved) {
  if (!saved || typeof saved !== 'object' || !saved.secrets) {
    return { warpProfile: null, nodeRaws: {}, rfNodeRaws: [] };
  }
  let rawJson = '';
  if (saved.secretsEncrypted) {
    if (!canEncrypt()) return { warpProfile: null, nodeRaws: {}, rfNodeRaws: [] };
    try {
      rawJson = safeStorage.decryptString(Buffer.from(saved.secrets, 'base64'));
    } catch {
      return { warpProfile: null, nodeRaws: {}, rfNodeRaws: [] };
    }
  } else {
    rawJson = String(saved.secrets);
  }
  try {
    const parsed = JSON.parse(rawJson);
    return {
      warpProfile:
        parsed?.warpProfile && typeof parsed.warpProfile === 'object' ? parsed.warpProfile : null,
      nodeRaws:
        parsed?.nodeRaws && typeof parsed.nodeRaws === 'object' && !Array.isArray(parsed.nodeRaws)
          ? parsed.nodeRaws
          : {},
      rfNodeRaws: Array.isArray(parsed?.rfNodeRaws)
        ? parsed.rfNodeRaws.filter((line) => typeof line === 'string' && line.trim())
        : [],
    };
  } catch {
    return { warpProfile: null, nodeRaws: {}, rfNodeRaws: [] };
  }
}

function readSavedBypass() {
  const raw = readState().bypass;
  return raw && typeof raw === 'object' ? raw : {};
}

function persistBypass(patch, secretsObj = null) {
  const prev = readSavedBypass();
  const next = { ...prev, ...patch };
  if (secretsObj !== null) {
    const enc = encryptSecrets(secretsObj);
    next.secrets = enc.secrets;
    next.secretsEncrypted = enc.secretsEncrypted;
  }
  writeState({ bypass: next });
}

function allocatePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => {
        if (port) resolve(port);
        else reject(new Error('Не удалось выделить локальный порт'));
      });
    });
  });
}

function isTcpPortOpen(port, timeoutMs = 200) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}

function sanitizeStderr(raw) {
  return String(raw || '')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/[A-Za-z0-9+/=_-]{36,}/g, '<key>')
    .trim()
    .slice(-240);
}

function writeJsonFile(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {
      /* ignore */
    }
  }
  fs.renameSync(tmp, filePath);
  return filePath;
}

function killChild(proc) {
  if (!proc) return;
  try {
    proc.kill('SIGTERM');
  } catch {
    /* уже остановлен */
  }
  const timer = setTimeout(() => {
    try {
      if (!proc.killed && proc.exitCode === null) proc.kill('SIGKILL');
    } catch {
      /* уже остановлен */
    }
  }, 1500);
  timer.unref?.();
}

function closeActiveRelay() {
  if (!activeRelay) return;
  const relay = activeRelay;
  activeRelay = null;
  try {
    relay.close();
  } catch {
    /* ignore */
  }
}

function stopProcess({ clearState = false } = {}) {
  activeToken += 1;
  singboxBinary.cancelDownload();
  closeActiveRelay();
  const current = child;
  child = null;
  if (current) {
    logger.info('bypass', 'stopping bypass process');
    killChild(current);
  }
  if (clearState) {
    ctx.bypass.mode = 'off';
    ctx.bypass.status = 'idle';
    ctx.bypass.progress = 0;
    ctx.bypass.downloadLoaded = 0;
    ctx.bypass.downloadTotal = 0;
    ctx.bypass.downloadSpeedBps = 0;
    ctx.bypass.downloadingEngine = '';
    ctx.bypass.connectingStage = '';
    ctx.bypass.poolCount = 0;
    ctx.bypass.activeLatencyMs = 0;
    ctx.bypass.port = 0;
    ctx.bypass.activeLabel = '';
    ctx.bypass.error = '';
  }
}

async function spawnSingBox(
  binPath,
  config,
  { relay = null, logType = '', onUrltestAvailable = null } = {},
) {
  const listenPort = Number(config?.inbounds?.[0]?.listen_port) || 0;
  if (!listenPort) throw new Error('sing-box: неверный локальный порт');

  const configPath = writeJsonFile(path.join(userDataDir(), 'bypass', 'sing-box.json'), config);

  // Останавливаем прошлый экземпляр до запуска нового (но не трогаем переданный relay).
  activeToken += 1;
  if (activeRelay && activeRelay !== relay) closeActiveRelay();
  if (child) {
    killChild(child);
    child = null;
  }
  activeRelay = relay;
  const token = activeToken;

  const stderrLines = [];
  let lineBuffer = '';
  const proc = spawn(binPath, ['run', '-c', configPath], {
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  child = proc;

  let exited = false;
  let exitCode = null;
  let spawnErr = null;

  proc.stderr?.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    stderrLines.push(text);
    if (stderrLines.length > 24) stderrLines.shift();
    if (typeof onUrltestAvailable === 'function') {
      lineBuffer += text;
      const parts = lineBuffer.split(/\r?\n/);
      lineBuffer = parts.pop() || '';
      for (const line of parts) {
        const match = line.match(URLTEST_AVAILABLE_RE);
        if (match) {
          onUrltestAvailable({
            tag: match[1],
            ms: Number(match[2]) || 0,
            token,
          });
        }
      }
    }
  });

  proc.once('error', (err) => {
    spawnErr = err;
    exited = true;
    if (token === activeToken && child === proc) {
      child = null;
      closeActiveRelay();
      ctx.bypass.status = 'error';
      ctx.bypass.port = 0;
      ctx.bypass.error = 'Не удалось запустить движок обхода';
      pushState();
      onAfterChange?.();
    }
  });

  proc.once('exit', (code, signal) => {
    exited = true;
    exitCode = code;
    if (token === activeToken && child === proc) {
      child = null;
      closeActiveRelay();
      logger.warn('bypass', 'sing-box exited unexpectedly', {
        code,
        signal,
        stderr: sanitizeStderr(stderrLines.join(' ')),
      });
      if (ctx.bypass.status === 'active') {
        ctx.bypass.status = 'error';
        ctx.bypass.port = 0;
        ctx.bypass.error = 'Движок обхода неожиданно остановился';
        pushState();
        onAfterChange?.();
      }
    }
  });

  const deadline = Date.now() + START_WAIT_MS;
  while (Date.now() < deadline) {
    if (token !== activeToken) {
      killChild(proc);
      throw new Error('Запуск отменён');
    }
    if (spawnErr) throw spawnErr;
    if (exited) {
      const details = sanitizeStderr(stderrLines.join(' '));
      logger.error('bypass', 'sing-box failed on startup', { exitCode, stderr: details });
      throw new Error(
        details ? `Ошибка движка: ${details}` : `Движок завершился с кодом ${exitCode}`,
      );
    }
    if (await isTcpPortOpen(listenPort, 180)) {
      logger.info('bypass', 'sing-box listening', {
        port: listenPort,
        type: logType || 'sing-box',
      });
      return { port: listenPort, token };
    }
    await new Promise((resolve) => setTimeout(resolve, 90));
  }

  killChild(proc);
  if (token === activeToken) {
    child = null;
    closeActiveRelay();
  }
  throw new Error('Движок не открыл локальный порт вовремя');
}

/**
 * Проверка реального прохождения трафика через запущенный локальный SOCKS5.
 * В E2E-тестах сеть не трогаем, если явно не задан OCTO_BYPASS_PROBE_URL.
 */
async function probeTunnel(port, defaultUrl = WARP_PROBE_URL, timeoutMs = PROBE_TIMEOUT_MS) {
  const probeUrl =
    process.env.OCTO_E2E === '1'
      ? String(process.env.OCTO_BYPASS_PROBE_URL || '').trim()
      : defaultUrl;
  if (!probeUrl) return true;

  const partition = `octo-bypass-probe-${process.pid}-${++probeSeq}`;
  const ses = session.fromPartition(partition);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    await ses.setProxy({
      mode: 'fixed_servers',
      proxyRules: `socks5://127.0.0.1:${port}`,
      proxyBypassRules: '<local>',
    });
    const res = await ses.fetch(probeUrl, {
      signal: controller.signal,
      cache: 'no-store',
    });
    return res.status >= 200 && res.status < 400;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    try {
      ses.closeAllConnections();
    } catch {
      /* ignore */
    }
    try {
      await ses.clearStorageData();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Ждёт, пока нативный urltest sing-box завершит первичный прогон узлов и
 * начнёт пропускать запросы к TikTok. Первый probeTunnel будит ленивый urltest.
 */
async function waitForUrltestReady({ port, token, probeUrl = URLTEST_PROBE_URL }) {
  if (process.env.OCTO_E2E === '1' && !process.env.OCTO_BYPASS_PROBE_URL) {
    return true;
  }

  const deadline = Date.now() + URLTEST_WARMUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (token !== activeToken) return false;
    const remaining = deadline - Date.now();
    const ok = await probeTunnel(port, probeUrl, Math.min(5000, Math.max(1500, remaining)));
    if (ok) return true;
    if (token !== activeToken) return false;
    await new Promise((resolve) => setTimeout(resolve, 900));
  }
  return false;
}

function fetchSubscriptionOnce(
  targetUrl,
  { connectHost = '', servername = '', redirects = 0 } = {},
) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (err) {
      reject(err);
      return;
    }

    const isHttp = parsed.protocol === 'http:';
    const isE2e = process.env.OCTO_E2E === '1';
    if (isHttp && !isE2e) {
      reject(new Error('Подписка должна использовать HTTPS'));
      return;
    }
    if (!isHttp && parsed.protocol !== 'https:') {
      reject(new Error('Неподдерживаемый протокол подписки'));
      return;
    }
    if (!isE2e && dpiBypass.isPrivateHost(parsed.hostname)) {
      reject(new Error('Локальные адреса для подписки запрещены'));
      return;
    }

    const transport = isHttp ? http : https;
    const req = transport.get(
      {
        hostname: connectHost || parsed.hostname,
        port: parsed.port || (isHttp ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        timeout: SUB_TIMEOUT_MS,
        headers: {
          Host: parsed.host,
          'User-Agent': 'TikTok-Octo/1.0',
          Accept: 'text/plain, */*',
        },
        ...(!isHttp && servername ? { servername } : {}),
      },
      (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location &&
          redirects < 5
        ) {
          res.resume();
          const next = new URL(res.headers.location, parsed).toString();
          fetchSubscriptionOnce(next, { redirects: redirects + 1 }).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`Подписка недоступна: HTTP ${res.statusCode}`));
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > SUB_MAX_BYTES) {
            res.destroy(new Error('Ответ подписки слишком большой'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(chunks, size).toString('utf8')));
        res.on('error', reject);
      },
    );

    req.on('timeout', () => req.destroy(new Error('Таймаут загрузки подписки')));
    req.on('error', reject);
  });
}

async function fetchSubscriptionText(url) {
  try {
    return await fetchSubscriptionOnce(url);
  } catch (err) {
    if (process.env.OCTO_E2E === '1') throw err;
    const parsed = new URL(url);
    const resolvedIp = await dpiBypass.resolveTargetHost(parsed.hostname);
    if (resolvedIp && resolvedIp !== parsed.hostname && !dpiBypass.isPrivateHost(resolvedIp)) {
      return fetchSubscriptionOnce(url, {
        connectHost: resolvedIp,
        servername: parsed.hostname,
      });
    }
    throw err;
  }
}

async function fetchFeedMirrors(mirrors) {
  for (const url of mirrors) {
    try {
      const text = await fetchSubscriptionText(url);
      if (text && text.trim()) return text;
    } catch (err) {
      logger.warn('bypass', 'rf pool mirror failed', {
        url: logger.sanitizeUrl(url),
        err: err?.message,
      });
    }
  }
  return '';
}

function interleavePoolLists(lists) {
  const buckets = lists.map((items) => {
    const reality = [];
    const other = [];
    const seen = new Set();
    for (const node of items) {
      if (!node || !node.outbound || node.endpoint) continue;
      const key = `${String(node.host || '').toLowerCase()}:${Number(node.port) || 0}`;
      if (!node.host || !node.port || seen.has(key)) continue;
      seen.add(key);
      if (bypassUri.isRealityNode(node)) reality.push(node);
      else other.push(node);
    }
    return { reality, other };
  });

  const merged = [];
  const seenAll = new Set();
  const pushUnique = (node) => {
    const key = `${String(node.host || '').toLowerCase()}:${Number(node.port) || 0}`;
    if (seenAll.has(key)) return;
    seenAll.add(key);
    merged.push(node);
  };

  // Сначала чередуем Reality-узлы из обоих списков (мобильный белый список + прямые РФ),
  // затем остальные валидные узлы как резерв.
  for (const kind of ['reality', 'other']) {
    let maxLen = 0;
    for (const bucket of buckets) maxLen = Math.max(maxLen, bucket[kind].length);
    for (let i = 0; i < maxLen; i += 1) {
      for (const bucket of buckets) {
        if (i < bucket[kind].length) pushUnique(bucket[kind][i]);
      }
    }
  }
  return merged;
}

function parseRfRawList(rawLines) {
  const nodes = [];
  for (const raw of rawLines) {
    const parsed = bypassUri.parseShareUri(raw);
    if (parsed.ok && parsed.node.outbound && !parsed.node.endpoint) {
      nodes.push(parsed.node);
    }
  }
  return nodes;
}

async function fetchRfPoolNodes({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedRfPool.nodes.length > 0 &&
    now - cachedRfPool.fetchedAt < RF_POOL_CACHE_TTL_MS
  ) {
    return cachedRfPool.nodes;
  }

  const isE2e = process.env.OCTO_E2E === '1';
  const feeds =
    isE2e && process.env.OCTO_RF_POOL_URL
      ? [[process.env.OCTO_RF_POOL_URL]]
      : isE2e
        ? []
        : RF_POOL_FEEDS;

  const texts = await Promise.all(feeds.map((mirrors) => fetchFeedMirrors(mirrors)));
  const parsedLists = texts
    .filter(Boolean)
    .map((text) => bypassUri.parseSubscriptionText(text))
    .filter((res) => res.ok)
    .map((res) => res.nodes);

  const merged = interleavePoolLists(parsedLists);
  if (merged.length > 0) {
    cachedRfPool = { fetchedAt: now, nodes: merged };
    logger.info('bypass', 'rf pool fetched', {
      total: merged.length,
      reality: merged.filter(bypassUri.isRealityNode).length,
    });
  }
  return merged;
}

function refreshEngineStatus() {
  const sb = singboxBinary.findExistingBinary(userDataDir());
  ctx.bypass.engineInstalled = Boolean(sb);
  ctx.bypass.engineVersion = sb ? sb.version : '';
  return { singbox: sb };
}

function sync() {
  const saved = readSavedBypass();
  const mode =
    saved.mode === 'rf' || saved.mode === 'warp' || saved.mode === 'uri' ? saved.mode : 'off';
  const nodes = Array.isArray(saved.nodes)
    ? saved.nodes.map(bypassUri.toPublicNode).filter(Boolean)
    : [];
  const activeNodeId = typeof saved.activeNodeId === 'string' ? saved.activeNodeId : '';
  const epIdx = Number.isInteger(saved.warpEndpointIndex) ? saved.warpEndpointIndex : 0;
  const ep = warpClient.getEndpointCandidates(epIdx, 1)[0];

  ctx.bypass = {
    mode,
    status: 'idle',
    progress: 0,
    downloadLoaded: 0,
    downloadTotal: 0,
    downloadSpeedBps: 0,
    downloadingEngine: '',
    connectingStage: '',
    poolCount: 0,
    activeLatencyMs: 0,
    port: 0,
    engineInstalled: false,
    engineVersion: '',
    activeNodeId,
    activeLabel: '',
    warpEndpoint: ep ? `${ep.host}:${ep.port}` : '',
    subscriptionUrl: typeof saved.subscriptionUrl === 'string' ? saved.subscriptionUrl : '',
    nodes,
    error: '',
  };
  refreshEngineStatus();
}

async function ensureSingBoxWithProgress() {
  const { singbox: existing } = refreshEngineStatus();
  if (existing) return existing;

  ctx.bypass.status = 'downloading';
  ctx.bypass.downloadingEngine = 'sing-box';
  ctx.bypass.connectingStage = '';
  ctx.bypass.progress = 0;
  ctx.bypass.downloadLoaded = 0;
  ctx.bypass.downloadTotal = singboxBinary.currentAsset()?.size || 0;
  ctx.bypass.downloadSpeedBps = 0;
  ctx.bypass.error = '';
  pushState();

  const installed = await singboxBinary.ensureBinary(userDataDir(), {
    onProgress: ({ percent, loaded, total, speedBps }) => {
      ctx.bypass.progress = percent;
      ctx.bypass.downloadLoaded = loaded;
      ctx.bypass.downloadTotal = total;
      ctx.bypass.downloadSpeedBps = speedBps || 0;
      pushState();
    },
  });

  ctx.bypass.engineInstalled = true;
  ctx.bypass.engineVersion = installed.version;
  ctx.bypass.progress = 100;
  pushState();
  return installed;
}

function enqueue(fn) {
  queue = queue.then(fn, fn);
  return queue;
}

async function activateRfInternal({
  refresh = false,
  silent = false,
  skipDownload = false,
  preferCache = false,
  fromStartup = false,
} = {}) {
  const startToken = ++activeToken;
  const saved = readSavedBypass();
  const secrets = decryptSecrets(saved);

  ctx.bypass.mode = 'rf';
  ctx.bypass.activeLatencyMs = 0;
  ctx.bypass.error = '';
  pushState();

  let bin;
  if (skipDownload) {
    bin = refreshEngineStatus().singbox;
    if (!bin) {
      ctx.bypass.status = 'idle';
      ctx.bypass.error = 'Нажмите «Обход РФ», чтобы скачать движок';
      pushState();
      return false;
    }
  } else {
    bin = await ensureSingBoxWithProgress();
  }

  if (startToken !== activeToken) return false;

  ctx.bypass.mode = 'rf';
  ctx.bypass.status = 'connecting';
  ctx.bypass.downloadingEngine = '';
  ctx.bypass.connectingStage = 'fetch';
  ctx.bypass.poolCount = 0;
  ctx.bypass.activeLabel = 'VLESS Reality';
  ctx.bypass.error = '';
  pushState();

  let poolNodes = [];
  if (preferCache && secrets.rfNodeRaws.length > 0) {
    poolNodes = parseRfRawList(secrets.rfNodeRaws);
  }
  if (poolNodes.length === 0) {
    poolNodes = await fetchRfPoolNodes({ forceRefresh: refresh });
  }
  if (poolNodes.length === 0 && secrets.rfNodeRaws.length > 0) {
    poolNodes = parseRfRawList(secrets.rfNodeRaws);
  }
  if (startToken !== activeToken) return false;

  if (!poolNodes.length) {
    ctx.bypass.mode = 'off';
    ctx.bypass.status = 'error';
    ctx.bypass.connectingStage = '';
    ctx.bypass.port = 0;
    ctx.bypass.error =
      'Не удалось загрузить список узлов РФ — проверьте сеть или вставьте свой ключ';
    pushState();
    if (!silent) toast('Не удалось загрузить узлы РФ');
    return false;
  }

  const savedOffset = Number.isInteger(saved.rfBatchOffset) ? saved.rfBatchOffset : 0;
  const baseOffset = refresh ? (savedOffset + RF_POOL_BATCH_SIZE) % poolNodes.length : savedOffset;
  const maxBatches =
    process.env.OCTO_E2E === '1' && !process.env.OCTO_BYPASS_PROBE_URL
      ? 1
      : Math.min(
          RF_POOL_MAX_BATCHES,
          Math.max(1, Math.ceil(poolNodes.length / RF_POOL_BATCH_SIZE)),
        );

  let activePort = 0;
  let chosenOffset = baseOffset;
  let chosenPoolCount = 0;
  let bestLatencyMs = 0;
  let lastError = null;

  for (let attempt = 0; attempt < maxBatches; attempt += 1) {
    if (startToken !== activeToken && !child) return false;
    const offset = (baseOffset + attempt * RF_POOL_BATCH_SIZE) % poolNodes.length;
    try {
      const listenPort = await allocatePort();
      const built = bypassUri.buildMultiNodeSingBoxConfig({
        nodes: poolNodes,
        listenPort,
        testUrl: URLTEST_PROBE_URL,
        maxNodes: RF_POOL_BATCH_SIZE,
        offset,
      });

      ctx.bypass.connectingStage = 'probe';
      ctx.bypass.poolCount = built.nodes.length;
      pushState();

      let currentBestMs = 0;
      const started = await spawnSingBox(bin.path, built.config, {
        logType: 'rf-urltest',
        onUrltestAvailable: ({ ms, token }) => {
          if (token !== activeToken) return;
          if (!currentBestMs || (ms > 0 && ms < currentBestMs)) {
            currentBestMs = ms;
            bestLatencyMs = ms;
            if (ctx.bypass.status === 'active' && ctx.bypass.mode === 'rf') {
              ctx.bypass.activeLatencyMs = ms;
              pushState();
            }
          }
        },
      });

      const ready = await waitForUrltestReady({
        port: started.port,
        token: started.token,
        probeUrl: URLTEST_PROBE_URL,
      });
      if (ready && started.token === activeToken) {
        activePort = started.port;
        chosenOffset = offset;
        chosenPoolCount = built.nodes.length;
        bestLatencyMs = currentBestMs;
        break;
      }

      logger.warn('bypass', 'rf urltest batch had no reachable node, trying next slice', {
        attempt,
        offset,
        count: built.nodes.length,
      });
      if (started.token !== activeToken) return false;
      stopProcess();
    } catch (err) {
      lastError = err;
      logger.warn('bypass', 'rf urltest start failed', { attempt, err: err?.message });
      if (err?.message === 'Запуск отменён') return false;
      stopProcess();
    }
  }

  if (!activePort) {
    ctx.bypass.mode = 'off';
    ctx.bypass.status = 'error';
    ctx.bypass.connectingStage = '';
    ctx.bypass.port = 0;
    ctx.bypass.error =
      lastError?.message ||
      'Рабочий узел РФ не найден — попробуйте обновить узлы или вставьте свой ключ VLESS/Trojan';
    pushState();
    if (!silent) toast('Не удалось подобрать рабочий узел РФ');
    return false;
  }

  onBeforeActivate?.();

  ctx.bypass.mode = 'rf';
  ctx.bypass.status = 'active';
  ctx.bypass.progress = 100;
  ctx.bypass.connectingStage = '';
  ctx.bypass.poolCount = chosenPoolCount;
  ctx.bypass.activeLatencyMs = bestLatencyMs;
  ctx.bypass.port = activePort;
  ctx.bypass.activeLabel = 'VLESS Reality';
  ctx.bypass.error = '';

  const rfNodeRaws = poolNodes
    .slice(0, RF_POOL_SAVE_LIMIT)
    .map((item) => item.raw)
    .filter(Boolean);
  persistBypass(
    {
      mode: 'rf',
      rfBatchOffset: chosenOffset,
    },
    { ...secrets, rfNodeRaws },
  );

  if (!fromStartup) onAfterChange?.();
  pushState();
  if (!silent) {
    toast(refresh ? 'Узлы обхода РФ обновлены' : 'Встроенный обход РФ включён');
  }
  return true;
}

async function activateWarpInternal({
  rotate = false,
  silent = false,
  skipDownload = false,
  fromStartup = false,
} = {}) {
  const startToken = ++activeToken;
  const saved = readSavedBypass();
  const secrets = decryptSecrets(saved);
  let warpProfile = secrets.warpProfile;

  // Переключатель откликается сразу, ещё до окончания скачивания движка.
  ctx.bypass.mode = 'warp';
  ctx.bypass.activeLatencyMs = 0;
  ctx.bypass.error = '';
  pushState();

  let bin;
  if (skipDownload) {
    bin = refreshEngineStatus().singbox;
    if (!bin) {
      ctx.bypass.status = 'idle';
      ctx.bypass.error = 'Нажмите «Включить WARP», чтобы скачать движок';
      pushState();
      return false;
    }
  } else {
    bin = await ensureSingBoxWithProgress();
  }

  if (startToken !== activeToken) return false;

  ctx.bypass.mode = 'warp';
  ctx.bypass.status = 'connecting';
  ctx.bypass.downloadingEngine = '';
  ctx.bypass.connectingStage = '';
  ctx.bypass.error = '';
  pushState();

  if (!warpProfile?.privateKey) {
    warpProfile = await warpClient.registerWarp();
    if (startToken !== activeToken) return false;
    persistBypass({}, { ...secrets, warpProfile });
  }

  const savedIdx = Number.isInteger(saved.warpEndpointIndex) ? saved.warpEndpointIndex : 0;
  const startIdx = rotate ? savedIdx + 1 : savedIdx;
  const attempts =
    process.env.OCTO_E2E === '1' && !process.env.OCTO_BYPASS_PROBE_URL ? 1 : WARP_ROTATE_ATTEMPTS;
  const candidates = warpClient.getEndpointCandidates(startIdx, attempts);

  let chosen = null;
  let listenPort = 0;
  let lastError = null;

  for (const candidate of candidates) {
    if (startToken !== activeToken && !child) return false;
    ctx.bypass.warpEndpoint = `${candidate.host}:${candidate.port}`;
    ctx.bypass.activeLabel = `Cloudflare WARP (${candidate.host}:${candidate.port})`;
    pushState();

    let relay = null;
    try {
      // Локальный UDP-релей добавляет AmneziaWG junk-пакеты перед WireGuard handshake.
      relay = await awgRelay.startAwgRelay(candidate.host, candidate.port);
      const node = bypassUri.buildWarpNode(warpProfile, { host: relay.host, port: relay.port });
      const port = await allocatePort();
      const config = bypassUri.buildSingBoxConfig({ node, listenPort: port });
      const started = await spawnSingBox(bin.path, config, { relay, logType: 'warp' });
      const reachable = await probeTunnel(started.port, WARP_PROBE_URL);
      if (reachable) {
        chosen = candidate;
        listenPort = started.port;
        break;
      }
      logger.warn('bypass', 'WARP endpoint probe failed, rotating', {
        host: candidate.host,
        port: candidate.port,
      });
      stopProcess();
    } catch (err) {
      if (relay) relay.close();
      lastError = err;
      logger.warn('bypass', 'WARP endpoint start failed', {
        host: candidate.host,
        port: candidate.port,
        err: err?.message,
      });
      if (err?.message === 'Запуск отменён') return false;
      stopProcess();
    }
  }

  if (!chosen || !listenPort) {
    ctx.bypass.mode = 'off';
    ctx.bypass.status = 'error';
    ctx.bypass.port = 0;
    ctx.bypass.error =
      lastError?.message ||
      'Узлы Cloudflare WARP недоступны в вашей сети — попробуйте «Обход РФ» или ключ VLESS/Trojan';
    pushState();
    if (!silent) toast('Не удалось подключиться к Cloudflare WARP');
    return false;
  }

  onBeforeActivate?.();

  ctx.bypass.mode = 'warp';
  ctx.bypass.status = 'active';
  ctx.bypass.progress = 100;
  ctx.bypass.connectingStage = '';
  ctx.bypass.poolCount = 0;
  ctx.bypass.activeLatencyMs = 0;
  ctx.bypass.port = listenPort;
  ctx.bypass.warpEndpoint = `${chosen.host}:${chosen.port}`;
  ctx.bypass.activeLabel = `Cloudflare WARP (${chosen.host}:${chosen.port})`;
  ctx.bypass.error = '';

  persistBypass(
    {
      mode: 'warp',
      warpEndpointIndex: chosen.index,
    },
    { ...secrets, warpProfile },
  );

  if (!fromStartup) onAfterChange?.();
  pushState();
  if (!silent) {
    toast(rotate ? 'Узел Cloudflare WARP переключён' : 'Встроенный обход WARP включён');
  }
  return true;
}

function parseSavedNodes(nodes, nodeRaws) {
  const parsed = [];
  for (const item of Array.isArray(nodes) ? nodes : []) {
    const raw = nodeRaws?.[item.id];
    if (!raw) continue;
    const res = bypassUri.parseShareUri(raw);
    if (res.ok) parsed.push(res.node);
  }
  return parsed;
}

async function startUriNodeInternal({
  nodeId,
  nodes,
  nodeRaws,
  subscriptionUrl,
  silent = false,
  skipDownload = false,
  fromStartup = false,
} = {}) {
  const startToken = ++activeToken;
  const parsedNodes = parseSavedNodes(nodes, nodeRaws);
  const outboundNodes = parsedNodes.filter((n) => n.outbound && !n.endpoint);
  const useAuto = nodeId === bypassUri.AUTO_NODE_ID && outboundNodes.length >= 2;

  let targetParsed = null;
  if (!useAuto) {
    targetParsed = parsedNodes.find((item) => item.id === nodeId) || parsedNodes[0] || null;
    if (!targetParsed) {
      throw new Error('Конфигурация узла не найдена — вставьте ссылку заново');
    }
  }

  const resolvedNodeId = useAuto ? bypassUri.AUTO_NODE_ID : targetParsed.id;
  const initialLabel = useAuto ? '' : targetParsed.name;

  ctx.bypass.mode = 'uri';
  ctx.bypass.activeNodeId = resolvedNodeId;
  ctx.bypass.activeLabel = initialLabel;
  ctx.bypass.activeLatencyMs = 0;
  ctx.bypass.error = '';
  pushState();

  let bin;
  if (skipDownload) {
    bin = refreshEngineStatus().singbox;
    if (!bin) {
      ctx.bypass.status = 'idle';
      ctx.bypass.error = 'Нажмите «Подключить», чтобы скачать движок';
      pushState();
      return false;
    }
  } else {
    bin = await ensureSingBoxWithProgress();
  }

  if (startToken !== activeToken) return false;

  ctx.bypass.mode = 'uri';
  ctx.bypass.status = 'connecting';
  ctx.bypass.downloadingEngine = '';
  ctx.bypass.connectingStage = useAuto ? 'probe' : '';
  ctx.bypass.poolCount = useAuto ? Math.min(RF_POOL_BATCH_SIZE, outboundNodes.length) : 0;
  ctx.bypass.activeNodeId = resolvedNodeId;
  ctx.bypass.activeLabel = initialLabel;
  ctx.bypass.error = '';
  pushState();

  const listenPort = await allocatePort();
  let started;
  let winnerName = initialLabel;
  let winnerMs = 0;
  let poolCount = 0;

  if (useAuto) {
    const built = bypassUri.buildMultiNodeSingBoxConfig({
      nodes: outboundNodes,
      listenPort,
      testUrl: URLTEST_PROBE_URL,
      maxNodes: RF_POOL_BATCH_SIZE,
    });
    poolCount = built.nodes.length;
    ctx.bypass.poolCount = poolCount;
    pushState();

    started = await spawnSingBox(bin.path, built.config, {
      logType: 'uri-urltest',
      onUrltestAvailable: ({ tag, ms, token }) => {
        if (token !== activeToken) return;
        const matchedNode = built.tagMap[tag];
        if (!winnerMs || (ms > 0 && ms < winnerMs)) {
          winnerMs = ms;
          if (matchedNode?.name) winnerName = matchedNode.name;
          if (ctx.bypass.status === 'active' && ctx.bypass.mode === 'uri') {
            if (matchedNode?.name) ctx.bypass.activeLabel = matchedNode.name;
            ctx.bypass.activeLatencyMs = ms;
            pushState();
          }
        }
      },
    });
    // Будим urltest, но не падаем полностью — пользовательский ключ может иметь задержку.
    await waitForUrltestReady({
      port: started.port,
      token: started.token,
      probeUrl: URLTEST_PROBE_URL,
    });
    if (started.token !== activeToken) return false;
  } else {
    const config = bypassUri.buildSingBoxConfig({ node: targetParsed, listenPort });
    started = await spawnSingBox(bin.path, config, { logType: targetParsed.type });
  }

  onBeforeActivate?.();

  const publicNodes = parsedNodes.map(bypassUri.toPublicNode).filter(Boolean);
  ctx.bypass.mode = 'uri';
  ctx.bypass.status = 'active';
  ctx.bypass.progress = 100;
  ctx.bypass.connectingStage = '';
  ctx.bypass.poolCount = poolCount;
  ctx.bypass.activeLatencyMs = winnerMs;
  ctx.bypass.port = started.port;
  ctx.bypass.activeNodeId = resolvedNodeId;
  ctx.bypass.activeLabel = winnerName;
  ctx.bypass.nodes = publicNodes;
  ctx.bypass.subscriptionUrl = subscriptionUrl || '';
  ctx.bypass.error = '';

  const saved = readSavedBypass();
  const prevSecrets = decryptSecrets(saved);
  persistBypass(
    {
      mode: 'uri',
      activeNodeId: resolvedNodeId,
      subscriptionUrl: subscriptionUrl || '',
      nodes: publicNodes,
    },
    { ...prevSecrets, nodeRaws },
  );

  if (!fromStartup) onAfterChange?.();
  pushState();
  if (!silent) {
    toast(
      useAuto
        ? 'Встроенный обход включён (автовыбор узла)'
        : `Встроенный обход включён: ${targetParsed.name}`,
    );
  }
  return true;
}

function enableRf({ refresh = false } = {}) {
  if (!refresh && (ctx.bypass.status === 'downloading' || ctx.bypass.status === 'connecting')) {
    if (ctx.bypass.mode === 'rf') return Promise.resolve(false);
    stopProcess();
  }
  return enqueue(async () => {
    try {
      return await activateRfInternal({ refresh });
    } catch (err) {
      if (err?.code === 'ABORT_ERR') return false;
      logger.error('bypass', 'enableRf failed', err?.message);
      ctx.bypass.mode = 'off';
      ctx.bypass.status = 'error';
      ctx.bypass.downloadingEngine = '';
      ctx.bypass.connectingStage = '';
      ctx.bypass.port = 0;
      ctx.bypass.error = err?.message || 'Не удалось включить обход РФ';
      pushState();
      toast('Не удалось включить обход РФ');
      return false;
    }
  });
}

function enableWarp({ rotate = false } = {}) {
  if (!rotate && (ctx.bypass.status === 'downloading' || ctx.bypass.status === 'connecting')) {
    if (ctx.bypass.mode === 'warp') return Promise.resolve(false);
    stopProcess();
  }
  return enqueue(async () => {
    try {
      return await activateWarpInternal({ rotate });
    } catch (err) {
      if (err?.code === 'ABORT_ERR') return false;
      logger.error('bypass', 'enableWarp failed', err?.message);
      ctx.bypass.mode = 'off';
      ctx.bypass.status = 'error';
      ctx.bypass.downloadingEngine = '';
      ctx.bypass.connectingStage = '';
      ctx.bypass.port = 0;
      ctx.bypass.error = err?.message || 'Не удалось включить Cloudflare WARP';
      pushState();
      toast('Не удалось включить Cloudflare WARP');
      return false;
    }
  });
}

function applyInput(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) {
    toast('Вставьте ссылку vless://, trojan://, ss://, hy2:// или URL подписки');
    return Promise.resolve(false);
  }

  if (ctx.bypass.status === 'downloading' || ctx.bypass.status === 'connecting') {
    stopProcess();
  }

  return enqueue(async () => {
    try {
      let sourceText = text;
      let subscriptionUrl = '';

      if (bypassUri.isSubscriptionUrl(text)) {
        ctx.bypass.mode = 'uri';
        ctx.bypass.status = 'connecting';
        ctx.bypass.connectingStage = 'fetch';
        ctx.bypass.error = '';
        pushState();
        subscriptionUrl = text;
        logger.info('bypass', 'fetching subscription', { url: logger.sanitizeUrl(text) });
        sourceText = await fetchSubscriptionText(text);
      }

      const parsed = bypassUri.parseSubscriptionText(sourceText);
      if (!parsed.ok) {
        ctx.bypass.mode = 'off';
        ctx.bypass.status = 'error';
        ctx.bypass.connectingStage = '';
        ctx.bypass.error = parsed.error;
        pushState();
        toast(parsed.error);
        return false;
      }

      const nodeRaws = {};
      for (const node of parsed.nodes) nodeRaws[node.id] = node.raw;

      const outboundCount = parsed.nodes.filter((n) => n.outbound && !n.endpoint).length;
      const prevActive = ctx.bypass.activeNodeId;
      let nextNodeId;
      if (prevActive === bypassUri.AUTO_NODE_ID && outboundCount >= 2) {
        nextNodeId = bypassUri.AUTO_NODE_ID;
      } else if (parsed.nodes.some((n) => n.id === prevActive)) {
        nextNodeId = prevActive;
      } else {
        nextNodeId = outboundCount >= 2 ? bypassUri.AUTO_NODE_ID : parsed.nodes[0].id;
      }

      return await startUriNodeInternal({
        nodeId: nextNodeId,
        nodes: parsed.nodes,
        nodeRaws,
        subscriptionUrl,
      });
    } catch (err) {
      if (err?.code === 'ABORT_ERR') return false;
      logger.error('bypass', 'applyInput failed', err?.message);
      ctx.bypass.mode = 'off';
      ctx.bypass.status = 'error';
      ctx.bypass.downloadingEngine = '';
      ctx.bypass.connectingStage = '';
      ctx.bypass.port = 0;
      ctx.bypass.error = err?.message || 'Не удалось подключить ключ обхода';
      pushState();
      toast(ctx.bypass.error);
      return false;
    }
  });
}

function refreshSubscription() {
  const url = String(ctx.bypass.subscriptionUrl || readSavedBypass().subscriptionUrl || '').trim();
  if (!url) {
    toast('URL подписки не сохранён');
    return Promise.resolve(false);
  }
  return applyInput(url);
}

function selectNode(nodeId) {
  const id = String(nodeId || '').trim();
  if (!id) return Promise.resolve(false);

  if (ctx.bypass.status === 'downloading' || ctx.bypass.status === 'connecting') {
    stopProcess();
  }

  return enqueue(async () => {
    try {
      const saved = readSavedBypass();
      const secrets = decryptSecrets(saved);
      const nodes = Array.isArray(saved.nodes) ? saved.nodes : ctx.bypass.nodes;
      return await startUriNodeInternal({
        nodeId: id,
        nodes,
        nodeRaws: secrets.nodeRaws,
        subscriptionUrl: saved.subscriptionUrl || '',
      });
    } catch (err) {
      if (err?.code === 'ABORT_ERR') return false;
      logger.error('bypass', 'selectNode failed', err?.message);
      ctx.bypass.status = 'error';
      ctx.bypass.connectingStage = '';
      ctx.bypass.port = 0;
      ctx.bypass.error = err?.message || 'Не удалось переключить узел';
      pushState();
      toast(ctx.bypass.error);
      return false;
    }
  });
}

function disable({ silent = false } = {}) {
  // Прерываем активную загрузку/подключение немедленно, не дожидаясь очереди.
  const wasActive = ctx.bypass.mode !== 'off' || ctx.bypass.status !== 'idle' || Boolean(child);
  stopProcess({ clearState: true });
  persistBypass({ mode: 'off' });
  if (wasActive) onAfterChange?.();
  pushState();
  if (!silent && wasActive) toast('Встроенный обход выключен');
  return Promise.resolve(true);
}

/**
 * Сбросить активный встроенный обход синхронно (когда пользователь включил
 * свой прокси или локальный DPI-обход).
 */
function yieldToOtherTransport() {
  const wasOn = ctx.bypass.mode !== 'off' || ctx.bypass.status !== 'idle' || Boolean(child);
  stopProcess({ clearState: true });
  if (wasOn) {
    persistBypass({ mode: 'off' });
  }
}

function removeEngine() {
  const wasActive = isActive() || ctx.bypass.mode !== 'off' || ctx.bypass.status !== 'idle';
  stopProcess({ clearState: true });
  if (wasActive) persistBypass({ mode: 'off' });
  singboxBinary.removeManagedBinary(userDataDir());
  // Подчищаем устаревший бинарник Psiphon, если он остался от прошлых локальных сборок.
  const dir = userDataDir();
  if (dir) {
    for (const stale of ['psiphon-tunnel-core', 'psiphon-tunnel-core.exe', 'psiphon.version']) {
      try {
        const target = path.join(dir, 'bin', stale);
        if (fs.existsSync(target)) fs.unlinkSync(target);
      } catch {
        /* ignore */
      }
    }
  }
  refreshEngineStatus();
  if (wasActive) onAfterChange?.();
  pushState();
  toast('Движок обхода удалён');
  return Promise.resolve(true);
}

function needsStartupRestore() {
  const saved = readSavedBypass();
  if (saved.mode !== 'rf' && saved.mode !== 'warp' && saved.mode !== 'uri') return false;
  if (ctx.region.proxy) return false;
  return Boolean(refreshEngineStatus().singbox);
}

/** Восстановить встроенный обход на старте до загрузки страницы (без автоскачивания). */
async function prepareOnStartup() {
  sync();
  const saved = readSavedBypass();
  if (saved.mode !== 'rf' && saved.mode !== 'warp' && saved.mode !== 'uri') return false;
  if (ctx.region.proxy) return false;
  const engines = refreshEngineStatus();
  if (!engines.singbox) return false;

  try {
    if (saved.mode === 'rf') {
      return await activateRfInternal({
        refresh: false,
        silent: true,
        skipDownload: true,
        preferCache: true,
        fromStartup: true,
      });
    }
    if (saved.mode === 'warp') {
      const secrets = decryptSecrets(saved);
      if (!secrets.warpProfile?.privateKey) return false;
      return await activateWarpInternal({
        rotate: false,
        silent: true,
        skipDownload: true,
        fromStartup: true,
      });
    }
    const secrets = decryptSecrets(saved);
    const nodes = Array.isArray(saved.nodes) ? saved.nodes : [];
    if (!nodes.length) return false;
    return await startUriNodeInternal({
      nodeId: saved.activeNodeId || nodes[0].id,
      nodes,
      nodeRaws: secrets.nodeRaws,
      subscriptionUrl: saved.subscriptionUrl || '',
      silent: true,
      skipDownload: true,
      fromStartup: true,
    });
  } catch (err) {
    logger.error('bypass', 'startup restore failed', err?.message);
    stopProcess({ clearState: false });
    ctx.bypass.status = 'error';
    ctx.bypass.connectingStage = '';
    ctx.bypass.port = 0;
    ctx.bypass.error = err?.message || 'Не удалось запустить встроенный обход';
    return false;
  }
}

function isActive() {
  return Boolean(child && ctx.bypass.status === 'active' && ctx.bypass.port > 0);
}

function activeProxyRules() {
  return isActive() ? `socks5://127.0.0.1:${ctx.bypass.port}` : '';
}

function setHooks({ beforeActivate, afterChange } = {}) {
  onBeforeActivate = typeof beforeActivate === 'function' ? beforeActivate : null;
  onAfterChange = typeof afterChange === 'function' ? afterChange : null;
}

module.exports = {
  sync,
  needsStartupRestore,
  prepareOnStartup,
  enableRf,
  enableWarp,
  applyInput,
  refreshSubscription,
  selectNode,
  disable,
  yieldToOtherTransport,
  stopProcess,
  removeEngine,
  isActive,
  activeProxyRules,
  setHooks,
  refreshEngineStatus,
};
