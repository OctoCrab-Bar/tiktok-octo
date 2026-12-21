'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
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
const { prepareDownloadSession } = require('./download-session');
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
const URLTEST_WARMUP_TIMEOUT_MS = 10_000;
const URLTEST_PROBE_URL = 'https://www.tiktok.com/favicon.ico';
const TIKTOK_ORIGIN_PROBE_URL = 'https://www.tiktok.com/robots.txt';
const GEO_TRACE_URL = 'https://www.cloudflare.com/cdn-cgi/trace';
const WARP_PROBE_URL = 'https://cp.cloudflare.com/generate_204';
const SUB_TIMEOUT_MS = 10_000;
const SUB_MAX_BYTES = 1024 * 1024;
const WARP_ROTATE_ATTEMPTS = 5;
const RF_POOL_BATCH_SIZE = 24;
const RF_POOL_MAX_BATCHES = 3;
const RF_POOL_CACHE_TTL_MS = 10 * 60_000;
const RF_POOL_SAVE_LIMIT = 72;
const RF_POOL_PARSE_LIMIT = 600;
const BAD_NODE_TTL_MS = 15 * 60_000;
const WATCHDOG_INTERVAL_MS = 45_000;
const STALL_WINDOW_MS = 12_000;
const STALL_THRESHOLD = 4;
const RECOVERY_COOLDOWN_MS = 20_000;
const NODE_PING_TIMEOUT_MS = 2500;
const NODE_PING_CONCURRENCY = 8;
const NODE_PING_COOLDOWN_MS = 3 * 60_000;
const STALL_ERROR_CODES = new Set([
  'net::ERR_PROXY_CONNECTION_FAILED',
  'net::ERR_SOCKS_CONNECTION_FAILED',
  'net::ERR_TUNNEL_CONNECTION_FAILED',
  'net::ERR_TIMED_OUT',
  'net::ERR_CONNECTION_TIMED_OUT',
  'net::ERR_CONNECTION_RESET',
  'net::ERR_CONNECTION_CLOSED',
  'net::ERR_EMPTY_RESPONSE',
  'net::ERR_HTTP2_PROTOCOL_ERROR',
]);

// Публичные списки VLESS + Reality сообщества igareck/vpn-configs-for-russia
// (обновляются ежечасно, доступны из РФ через cdn.jsdelivr.net без VPN):
// 1) узлы под белые списки мобильных операторов РФ;
// 2) прямые международные Reality-узлы для домашних сетей РФ и других стран;
// 3) мобильный пул BLACK_VLESS_RUS_mobile как резервный источник.
const RF_RAW_BASE = 'https://raw.githubusercontent.com/igareck/vpn-configs-for-russia/main/';
const RF_CDN_BASE = 'https://cdn.jsdelivr.net/gh/igareck/vpn-configs-for-russia@main/';
const RF_POOL_FEEDS = [
  [
    `${RF_CDN_BASE}Vless-Reality-White-Lists-Rus-Mobile.txt`,
    `https://ghproxy.net/${RF_RAW_BASE}Vless-Reality-White-Lists-Rus-Mobile.txt`,
    `https://gh-proxy.com/${RF_RAW_BASE}Vless-Reality-White-Lists-Rus-Mobile.txt`,
    `${RF_RAW_BASE}Vless-Reality-White-Lists-Rus-Mobile.txt`,
  ],
  [
    `${RF_CDN_BASE}BLACK_VLESS_RUS.txt`,
    `https://ghproxy.net/${RF_RAW_BASE}BLACK_VLESS_RUS.txt`,
    `https://gh-proxy.com/${RF_RAW_BASE}BLACK_VLESS_RUS.txt`,
    `${RF_RAW_BASE}BLACK_VLESS_RUS.txt`,
  ],
  [
    `${RF_CDN_BASE}BLACK_VLESS_RUS_mobile.txt`,
    `https://ghproxy.net/${RF_RAW_BASE}BLACK_VLESS_RUS_mobile.txt`,
    `https://gh-proxy.com/${RF_RAW_BASE}BLACK_VLESS_RUS_mobile.txt`,
    `${RF_RAW_BASE}BLACK_VLESS_RUS_mobile.txt`,
  ],
];

const URLTEST_AVAILABLE_RE = /outbound(?:\s+|\/[^\[]+\[)(node-\d+)\]?\s+available:\s*(\d+)ms/i;

let child = null;
let activeRelay = null;
let activeClashApi = null;
let activeToken = 0;
let currentOpId = 0;
let queue = Promise.resolve();
let onBeforeActivate = null;
let onAfterChange = null;
let onConnectionsReset = null;
let probeSeq = 0;
let cachedRfPool = { fetchedAt: 0, nodes: [] };
const badHostPorts = new Map();
const nodeLatencyMap = new Map();
let watchdogTimer = null;
let watchdogFails = 0;
let recovering = false;
let lastRecoveryAt = 0;
let stallTimestamps = [];
let pingSweepSeq = 0;
let lastPingSweepAt = 0;
let latencyPushTimer = null;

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

function stopWatchdog() {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
  watchdogFails = 0;
  stallTimestamps = [];
}

function stopProcess({ clearState = false, cancelOp = clearState } = {}) {
  if (cancelOp) currentOpId += 1;
  activeToken += 1;
  stopWatchdog();
  activeClashApi = null;
  if (latencyPushTimer) {
    clearTimeout(latencyPushTimer);
    latencyPushTimer = null;
  }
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
  { relay = null, logType = '', clashApi = null, onUrltestAvailable = null } = {},
) {
  const listenPort = Number(config?.inbounds?.[0]?.listen_port) || 0;
  if (!listenPort) throw new Error('sing-box: неверный локальный порт');

  const configPath = writeJsonFile(path.join(userDataDir(), 'bypass', 'sing-box.json'), config);

  // Останавливаем прошлый экземпляр до запуска нового (но не трогаем переданный relay).
  activeToken += 1;
  stopWatchdog();
  if (activeRelay && activeRelay !== relay) closeActiveRelay();
  if (child) {
    killChild(child);
    child = null;
  }
  activeRelay = relay;
  const token = activeToken;
  activeClashApi = clashApi ? { ...clashApi, token } : null;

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
      activeClashApi = null;
      stopWatchdog();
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
      activeClashApi = null;
      stopWatchdog();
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
    activeClashApi = null;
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

async function probeExitCountry(port, timeoutMs = 3500) {
  const customUrl =
    process.env.OCTO_E2E === '1' ? String(process.env.OCTO_BYPASS_GEO_URL || '').trim() : '';
  if (process.env.OCTO_E2E === '1' && !customUrl) {
    return { country: '', ip: '' };
  }
  const traceUrl = customUrl || GEO_TRACE_URL;
  const partition = `octo-bypass-geo-${process.pid}-${++probeSeq}`;
  const ses = session.fromPartition(partition);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    await ses.setProxy({
      mode: 'fixed_servers',
      proxyRules: `socks5://127.0.0.1:${port}`,
      proxyBypassRules: '<local>',
    });
    const res = await ses.fetch(traceUrl, {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return { country: '', ip: '' };
    const text = await res.text();
    const map = {};
    for (const line of String(text || '').split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0) map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    return {
      country: String(map.loc || '')
        .trim()
        .toUpperCase(),
      ip: String(map.ip || '').trim(),
    };
  } catch {
    return { country: '', ip: '' };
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

function hostPortKey(node) {
  if (!node) return '';
  const host = String(node.host || '')
    .trim()
    .toLowerCase();
  const port = Number(node.port) || 0;
  return host && port ? `${host}:${port}` : '';
}

function markHostPortBad(key, ttlMs = BAD_NODE_TTL_MS) {
  if (!key) return;
  badHostPorts.set(key, Date.now() + ttlMs);
}

function getBadHostPortsSet() {
  const now = Date.now();
  const active = new Set();
  for (const [key, expiresAt] of badHostPorts.entries()) {
    if (expiresAt <= now) badHostPorts.delete(key);
    else active.add(key);
  }
  return active;
}

function clashApiRequest(method, apiPath, { timeoutMs = 2000 } = {}) {
  const api = activeClashApi;
  if (!api || !api.port || api.token !== activeToken) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: api.port,
        path: apiPath,
        method,
        timeout: timeoutMs,
        headers: api.secret ? { Authorization: `Bearer ${api.secret}` } : {},
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size <= 256 * 1024) chunks.push(chunk);
        });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            resolve(null);
            return;
          }
          const raw = Buffer.concat(chunks).toString('utf8').trim();
          if (!raw) {
            resolve(true);
            return;
          }
          try {
            resolve(JSON.parse(raw));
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
    req.end();
  });
}

async function queryClashNowAndDelays() {
  const data = await clashApiRequest('GET', '/proxies', { timeoutMs: 1800 });
  if (!data || typeof data !== 'object' || !data.proxies) return null;
  const group = data.proxies['proxy-out'];
  const now = typeof group?.now === 'string' ? group.now : '';
  const delays = {};
  for (const [tag, info] of Object.entries(data.proxies)) {
    if (!tag.startsWith('node-')) continue;
    const hist = Array.isArray(info?.history) ? info.history : [];
    const last = hist.length > 0 ? hist[hist.length - 1] : null;
    const delay = Number(last?.delay);
    if (Number.isFinite(delay) && delay > 0) {
      delays[tag] = Math.round(delay);
    }
  }
  return { now, delays };
}

async function triggerClashGroupDelay(url = URLTEST_PROBE_URL, timeoutMs = 4000) {
  const qs = `url=${encodeURIComponent(url)}&timeout=${Math.max(1000, Number(timeoutMs) || 4000)}`;
  return clashApiRequest('GET', `/group/proxy-out/delay?${qs}`, {
    timeoutMs: timeoutMs + 1000,
  });
}

function closeClashConnections() {
  return clashApiRequest('DELETE', '/connections', { timeoutMs: 1500 });
}

const SUBSCRIPTION_USER_AGENTS = ['TikTok-Octo/1.0', 'sing-box/1.12.0', 'v2rayN/7.0'];
const UA_RETRY_STATUS_CODES = new Set([400, 403, 406, 415]);

function fetchSubscriptionOnce(
  targetUrl,
  { connectHost = '', servername = '', redirects = 0, userAgent = '' } = {},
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
          'User-Agent': userAgent || SUBSCRIPTION_USER_AGENTS[0],
          Accept: 'text/plain, application/json, */*',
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
          fetchSubscriptionOnce(next, { redirects: redirects + 1, userAgent }).then(
            resolve,
            reject,
          );
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          const httpErr = new Error(`Подписка недоступна: HTTP ${res.statusCode}`);
          httpErr.statusCode = res.statusCode;
          reject(httpErr);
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

async function fetchSubscriptionViaSession(targetUrl, { userAgent = '' } = {}) {
  if (process.env.OCTO_E2E === '1') return null;
  const ses = await prepareDownloadSession(ctx.region.proxy);
  if (!ses) return null;

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch (err) {
    throw err;
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Подписка должна использовать HTTPS');
  }
  if (dpiBypass.isPrivateHost(parsed.hostname)) {
    throw new Error('Локальные адреса для подписки запрещены');
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, SUB_TIMEOUT_MS);
  timer.unref?.();

  try {
    const res = await ses.fetch(targetUrl, {
      method: 'GET',
      headers: {
        'User-Agent': userAgent || SUBSCRIPTION_USER_AGENTS[0],
        Accept: 'text/plain, application/json, */*',
      },
      signal: controller.signal,
      redirect: 'follow',
      cache: 'no-store',
    });
    if (!res.ok) {
      try {
        await res.body?.cancel?.();
      } catch {
        /* ignore */
      }
      const httpErr = new Error(`Подписка недоступна: HTTP ${res.status}`);
      httpErr.statusCode = res.status;
      throw httpErr;
    }
    if (!res.body) {
      const text = await res.text();
      if (Buffer.byteLength(text, 'utf8') > SUB_MAX_BYTES) {
        throw new Error('Ответ подписки слишком большой');
      }
      return text;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        const chunk = Buffer.from(value);
        size += chunk.length;
        if (size > SUB_MAX_BYTES) {
          try {
            await reader.cancel();
          } catch {
            /* ignore */
          }
          throw new Error('Ответ подписки слишком большой');
        }
        chunks.push(chunk);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
    return Buffer.concat(chunks, size).toString('utf8');
  } catch (err) {
    if (timedOut) throw new Error('Таймаут загрузки подписки');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSubscriptionText(url, { userAgent = '' } = {}) {
  if (process.env.OCTO_E2E !== '1') {
    try {
      const viaSession = await fetchSubscriptionViaSession(url, { userAgent });
      if (viaSession !== null) return viaSession;
    } catch (err) {
      if (err?.statusCode) throw err;
      logger.warn('bypass', 'subscription fetch via system proxy failed', {
        url: logger.sanitizeUrl(url),
        err: err?.message,
      });
    }
  }
  try {
    return await fetchSubscriptionOnce(url, { userAgent });
  } catch (err) {
    if (process.env.OCTO_E2E === '1') throw err;
    if (err?.statusCode) throw err;
    const parsed = new URL(url);
    const resolvedIp = await dpiBypass.resolveTargetHost(parsed.hostname);
    if (resolvedIp && resolvedIp !== parsed.hostname && !dpiBypass.isPrivateHost(resolvedIp)) {
      return fetchSubscriptionOnce(url, {
        connectHost: resolvedIp,
        servername: parsed.hostname,
        userAgent,
      });
    }
    throw err;
  }
}

async function fetchAndParseSubscription(url) {
  let lastParsed = null;
  let lastFetchErr = null;
  for (let i = 0; i < SUBSCRIPTION_USER_AGENTS.length; i += 1) {
    const ua = SUBSCRIPTION_USER_AGENTS[i];
    try {
      const sourceText = await fetchSubscriptionText(url, { userAgent: ua });
      const parsed = bypassUri.parseSubscriptionText(sourceText);
      if (parsed.ok) {
        if (i > 0) {
          logger.info('bypass', 'subscription fetched with fallback UA', {
            url: logger.sanitizeUrl(url),
            ua,
            nodes: parsed.nodes.length,
          });
        }
        return parsed;
      }
      lastParsed = parsed;
      logger.warn('bypass', 'subscription parse failed for UA', {
        url: logger.sanitizeUrl(url),
        ua,
        err: parsed.error,
      });
    } catch (err) {
      if (!UA_RETRY_STATUS_CODES.has(Number(err?.statusCode))) throw err;
      lastFetchErr = err;
      logger.warn('bypass', 'subscription rejected UA', {
        url: logger.sanitizeUrl(url),
        ua,
        statusCode: err.statusCode,
      });
    }
  }
  if (lastParsed) return lastParsed;
  throw lastFetchErr || new Error('Подписка недоступна');
}

async function fetchFeedMirrors(mirrors) {
  for (const url of mirrors) {
    try {
      const text = await fetchSubscriptionText(url);
      if (!text || !text.trim()) continue;
      const probe = bypassUri.parseSubscriptionText(text, {
        maxNodes: 1,
        dedupeHostPort: true,
      });
      if (probe.ok) return text;
      logger.warn('bypass', 'rf pool mirror returned no nodes', {
        url: logger.sanitizeUrl(url),
        err: probe.error,
      });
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
    const directOther = [];
    const cfRelay = [];
    const seen = new Set();
    for (const node of items) {
      if (!node || !node.outbound || node.endpoint) continue;
      if (bypassUri.isRestrictedRegionNode(node)) continue;
      const key = `${String(node.host || '').toLowerCase()}:${Number(node.port) || 0}`;
      if (!node.host || !node.port || seen.has(key)) continue;
      seen.add(key);
      if (bypassUri.isRealityNode(node)) reality.push(node);
      else if (bypassUri.isCloudflareProxyNode(node)) cfRelay.push(node);
      else directOther.push(node);
    }
    return { reality, directOther, cfRelay };
  });

  const merged = [];
  const seenAll = new Set();
  const pushUnique = (node) => {
    const key = `${String(node.host || '').toLowerCase()}:${Number(node.port) || 0}`;
    if (seenAll.has(key)) return;
    seenAll.add(key);
    merged.push(node);
  };

  // Сначала чередуем Reality-узлы из всех списков, затем прямые узлы и Cloudflare-реле.
  // Российские и белорусские узлы исключаются заранее, а затем selectDiverseNodes
  // дополнительно распределяет узлы по разным провайдерам.
  for (const kind of ['reality', 'directOther', 'cfRelay']) {
    const tierNodes = [];
    let maxLen = 0;
    for (const bucket of buckets) maxLen = Math.max(maxLen, bucket[kind].length);
    for (let i = 0; i < maxLen; i += 1) {
      for (const bucket of buckets) {
        if (i < bucket[kind].length) tierNodes.push(bucket[kind][i]);
      }
    }
    const diverseTier = bypassUri.selectDiverseNodes(tierNodes, {
      maxNodes: Math.max(1, tierNodes.length),
      preferDiverseProviders: true,
    });
    for (const node of diverseTier) pushUnique(node);
  }
  return merged;
}

function parseRfRawList(rawLines) {
  const nodes = [];
  for (const raw of rawLines) {
    const parsed = bypassUri.parseShareUri(raw);
    if (
      parsed.ok &&
      parsed.node.outbound &&
      !parsed.node.endpoint &&
      !bypassUri.isRestrictedRegionNode(parsed.node)
    ) {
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
    .map((text) =>
      bypassUri.parseSubscriptionText(text, {
        maxNodes: RF_POOL_PARSE_LIMIT,
        dedupeHostPort: true,
      }),
    )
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

function applyNodeLatenciesAndSort(nodes) {
  const enriched = (Array.isArray(nodes) ? nodes : []).map((node) => {
    if (!node || typeof node !== 'object') return node;
    const entry = nodeLatencyMap.get(node.id);
    if (entry && typeof entry.ms === 'number' && Number.isFinite(entry.ms)) {
      return { ...node, latencyMs: entry.ms };
    }
    return node;
  });
  return bypassUri.sortNodesByLatency(enriched);
}

function scheduleLatencyStatePush(persist = false) {
  if (latencyPushTimer) {
    clearTimeout(latencyPushTimer);
    latencyPushTimer = null;
  }
  const run = () => {
    latencyPushTimer = null;
    if (!Array.isArray(ctx.bypass.nodes) || !ctx.bypass.nodes.length) return;
    const sorted = applyNodeLatenciesAndSort(ctx.bypass.nodes)
      .map(bypassUri.toPublicNode)
      .filter(Boolean);
    ctx.bypass.nodes = sorted;
    if (persist) {
      persistBypass({ nodes: sorted });
    }
    pushState();
  };
  if (persist) {
    run();
    return;
  }
  latencyPushTimer = setTimeout(run, 120);
  latencyPushTimer.unref?.();
}

function probeTcpLatency(host, port, timeoutMs = NODE_PING_TIMEOUT_MS) {
  const cleanHost = String(host || '').trim();
  const cleanPort = Number(port) || 0;
  if (!cleanHost || cleanPort < 1 || cleanPort > 65535) return Promise.resolve(-1);
  if (process.env.OCTO_E2E !== '1' && dpiBypass.isPrivateHost(cleanHost)) {
    return Promise.resolve(-1);
  }
  return new Promise((resolve) => {
    const start = Date.now();
    const sock = net.createConnection({ host: cleanHost, port: cleanPort });
    let done = false;
    const finish = (ms) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(ms);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(Math.max(1, Date.now() - start)));
    sock.once('timeout', () => finish(-1));
    sock.once('error', () => finish(-1));
  });
}

async function probeSubscriptionNodesLatency(nodes, { force = false } = {}) {
  if (process.env.OCTO_E2E === '1' && process.env.OCTO_BYPASS_PING_NODES !== '1') {
    return;
  }
  const list = Array.isArray(nodes) ? nodes.filter((n) => n && n.id && n.host && n.port) : [];
  if (!list.length) return;

  const now = Date.now();
  const hasUntested = list.some((n) => {
    const cached = nodeLatencyMap.get(n.id);
    return !cached && !Number.isFinite(n.latencyMs);
  });
  if (!force && !hasUntested && now - lastPingSweepAt < NODE_PING_COOLDOWN_MS) {
    return;
  }

  const seq = ++pingSweepSeq;
  lastPingSweepAt = now;
  let idx = 0;
  let completed = 0;

  const worker = async () => {
    while (idx < list.length) {
      if (seq !== pingSweepSeq) return;
      const node = list[idx];
      idx += 1;
      const cached = nodeLatencyMap.get(node.id);
      if (
        !force &&
        cached &&
        cached.source === 'urltest' &&
        cached.ms > 0 &&
        Date.now() - cached.measuredAt < 120_000
      ) {
        continue;
      }
      const ms = await probeTcpLatency(node.host, node.port);
      if (seq !== pingSweepSeq) return;
      nodeLatencyMap.set(node.id, { ms, measuredAt: Date.now(), source: 'tcp' });
      completed += 1;
      if (completed % 6 === 0) scheduleLatencyStatePush(false);
    }
  };

  const workers = Array.from({ length: Math.min(NODE_PING_CONCURRENCY, list.length) }, () =>
    worker(),
  );
  await Promise.all(workers);
  if (seq === pingSweepSeq) {
    scheduleLatencyStatePush(true);
  }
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
  const rawNodes = Array.isArray(saved.nodes)
    ? saved.nodes.map(bypassUri.toPublicNode).filter(Boolean)
    : [];
  for (const n of rawNodes) {
    if (typeof n.latencyMs === 'number' && Number.isFinite(n.latencyMs)) {
      nodeLatencyMap.set(n.id, { ms: n.latencyMs, measuredAt: Date.now(), source: 'saved' });
    }
  }
  const nodes = bypassUri.sortNodesByLatency(rawNodes);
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
    proxy: ctx.region.proxy,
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

async function tryRfBatchPool(poolNodes, { opId, binPath, baseOffset = 0, maxBatches = 1 } = {}) {
  let lastError = null;
  let lastOffset = baseOffset;

  for (let attempt = 0; attempt < maxBatches; attempt += 1) {
    if (opId !== currentOpId) return { ok: false, cancelled: true, lastError };
    const offset = (baseOffset + attempt * RF_POOL_BATCH_SIZE) % poolNodes.length;
    lastOffset = offset;
    try {
      const listenPort = await allocatePort();
      const clashApiPort = await allocatePort();
      const clashApiSecret = crypto.randomBytes(16).toString('hex');
      if (opId !== currentOpId) return { ok: false, cancelled: true, lastError };

      const built = bypassUri.buildMultiNodeSingBoxConfig({
        nodes: poolNodes,
        listenPort,
        testUrl: URLTEST_PROBE_URL,
        maxNodes: RF_POOL_BATCH_SIZE,
        offset,
        excludeHostPorts: getBadHostPortsSet(),
        excludeRestricted: true,
        clashApiPort,
        clashApiSecret,
      });

      ctx.bypass.connectingStage = 'probe';
      ctx.bypass.poolCount = built.nodes.length;
      pushState();

      let currentBestMs = 0;
      const started = await spawnSingBox(binPath, built.config, {
        logType: 'rf-urltest',
        clashApi: { port: clashApiPort, secret: clashApiSecret, tagMap: built.tagMap },
        onUrltestAvailable: ({ ms, token }) => {
          if (token !== activeToken) return;
          if (!currentBestMs || (ms > 0 && ms < currentBestMs)) {
            currentBestMs = ms;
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
      if (opId !== currentOpId || started.token !== activeToken) {
        return { ok: false, cancelled: true, lastError };
      }

      if (ready) {
        const isOfflineE2e =
          process.env.OCTO_E2E === '1' &&
          !process.env.OCTO_BYPASS_PROBE_URL &&
          !process.env.OCTO_BYPASS_GEO_URL;
        let geo = { country: '', ip: '' };
        let winnerNode = null;

        if (!isOfflineE2e) {
          const clashInfo = await queryClashNowAndDelays();
          if (opId !== currentOpId || started.token !== activeToken) {
            return { ok: false, cancelled: true, lastError };
          }
          if (clashInfo?.now && built.tagMap[clashInfo.now]) {
            winnerNode = built.tagMap[clashInfo.now];
            const d = clashInfo.delays?.[clashInfo.now];
            if (d > 0) currentBestMs = d;
          }

          const [geoRes, originOk] = await Promise.all([
            probeExitCountry(started.port),
            probeTunnel(started.port, TIKTOK_ORIGIN_PROBE_URL, 4000),
          ]);
          if (opId !== currentOpId || started.token !== activeToken) {
            return { ok: false, cancelled: true, lastError };
          }
          geo = geoRes;

          if (geo.country === 'RU' || geo.country === 'BY') {
            logger.warn('bypass', 'rf exit ip is in restricted country, rejecting batch', {
              country: geo.country,
            });
            if (winnerNode) markHostPortBad(hostPortKey(winnerNode));
            stopProcess({ clearState: false, cancelOp: false });
            continue;
          }

          if (!originOk) {
            logger.warn('bypass', 'rf batch failed tiktok origin check, rotating');
            if (winnerNode) markHostPortBad(hostPortKey(winnerNode));
            stopProcess({ clearState: false, cancelOp: false });
            continue;
          }
        }

        return {
          ok: true,
          port: started.port,
          token: started.token,
          offset,
          poolCount: built.nodes.length,
          bestLatencyMs: currentBestMs,
          country: geo.country || '',
          winnerNode,
        };
      }

      logger.warn('bypass', 'rf urltest batch had no reachable node, trying next slice', {
        attempt,
        offset,
        count: built.nodes.length,
      });
      stopProcess({ clearState: false, cancelOp: false });
    } catch (err) {
      lastError = err;
      logger.warn('bypass', 'rf urltest start failed', { attempt, err: err?.message });
      if (err?.message === 'Запуск отменён' || opId !== currentOpId) {
        return { ok: false, cancelled: true, lastError };
      }
      stopProcess({ clearState: false, cancelOp: false });
    }
  }

  return { ok: false, cancelled: false, lastError, lastOffset };
}

async function activateRfInternal({
  refresh = false,
  silent = false,
  skipDownload = false,
  preferCache = false,
  fromStartup = false,
} = {}) {
  const opId = ++currentOpId;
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

  if (opId !== currentOpId) return false;

  ctx.bypass.mode = 'rf';
  ctx.bypass.status = 'connecting';
  ctx.bypass.downloadingEngine = '';
  ctx.bypass.connectingStage = 'fetch';
  ctx.bypass.poolCount = 0;
  ctx.bypass.activeLabel = 'VLESS Reality';
  ctx.bypass.error = '';
  pushState();

  let usedCache = false;
  let poolNodes = [];
  if (preferCache && secrets.rfNodeRaws.length > 0) {
    poolNodes = parseRfRawList(secrets.rfNodeRaws);
    usedCache = poolNodes.length > 0;
  }
  if (poolNodes.length === 0) {
    poolNodes = await fetchRfPoolNodes({ forceRefresh: refresh });
    usedCache = false;
  }
  if (poolNodes.length === 0 && secrets.rfNodeRaws.length > 0) {
    poolNodes = parseRfRawList(secrets.rfNodeRaws);
    usedCache = poolNodes.length > 0;
  }
  if (opId !== currentOpId) return false;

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

  const calcMaxBatches = (list) =>
    process.env.OCTO_E2E === '1' && !process.env.OCTO_BYPASS_PROBE_URL
      ? 1
      : Math.min(RF_POOL_MAX_BATCHES, Math.max(1, Math.ceil(list.length / RF_POOL_BATCH_SIZE)));

  const savedOffset = Number.isInteger(saved.rfBatchOffset) ? saved.rfBatchOffset : 0;
  const baseOffset = refresh ? (savedOffset + RF_POOL_BATCH_SIZE) % poolNodes.length : savedOffset;

  let outcome = await tryRfBatchPool(poolNodes, {
    opId,
    binPath: bin.path,
    baseOffset,
    maxBatches: calcMaxBatches(poolNodes),
  });
  if (outcome.cancelled || opId !== currentOpId) return false;

  if (!outcome.ok && usedCache) {
    ctx.bypass.connectingStage = 'fetch';
    pushState();
    const freshNodes = await fetchRfPoolNodes({ forceRefresh: true });
    if (opId !== currentOpId) return false;
    if (freshNodes.length > 0) {
      poolNodes = freshNodes;
      outcome = await tryRfBatchPool(poolNodes, {
        opId,
        binPath: bin.path,
        baseOffset: 0,
        maxBatches: calcMaxBatches(poolNodes),
      });
      if (outcome.cancelled || opId !== currentOpId) return false;
    }
  }

  if (!outcome.ok) {
    ctx.bypass.mode = 'off';
    ctx.bypass.status = 'error';
    ctx.bypass.connectingStage = '';
    ctx.bypass.port = 0;
    ctx.bypass.error =
      outcome.lastError?.message ||
      'Рабочий узел РФ не найден — попробуйте обновить узлы или вставьте свой ключ VLESS/Trojan';
    pushState();
    if (!silent) toast('Не удалось подобрать рабочий узел РФ');
    return false;
  }

  onBeforeActivate?.();

  const countryLabel = outcome.country ? `VLESS Reality (${outcome.country})` : 'VLESS Reality';
  ctx.bypass.mode = 'rf';
  ctx.bypass.status = 'active';
  ctx.bypass.progress = 100;
  ctx.bypass.connectingStage = '';
  ctx.bypass.poolCount = outcome.poolCount;
  ctx.bypass.activeLatencyMs = outcome.bestLatencyMs;
  ctx.bypass.port = outcome.port;
  ctx.bypass.activeLabel = countryLabel;
  ctx.bypass.error = '';

  const rawSet = [];
  const seenRaw = new Set();
  const pushRaw = (raw) => {
    if (typeof raw !== 'string' || !raw.trim() || seenRaw.has(raw)) return;
    seenRaw.add(raw);
    rawSet.push(raw);
  };
  if (outcome.winnerNode?.raw) pushRaw(outcome.winnerNode.raw);
  for (const item of poolNodes) {
    if (rawSet.length >= RF_POOL_SAVE_LIMIT) break;
    pushRaw(item.raw);
  }
  persistBypass(
    {
      mode: 'rf',
      rfBatchOffset: outcome.offset,
    },
    { ...secrets, rfNodeRaws: rawSet },
  );

  startWatchdog(outcome.token);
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
  const opId = ++currentOpId;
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

  if (opId !== currentOpId) return false;

  ctx.bypass.mode = 'warp';
  ctx.bypass.status = 'connecting';
  ctx.bypass.downloadingEngine = '';
  ctx.bypass.connectingStage = '';
  ctx.bypass.error = '';
  pushState();

  if (!warpProfile?.privateKey) {
    warpProfile = await warpClient.registerWarp();
    if (opId !== currentOpId) return false;
    persistBypass({}, { ...secrets, warpProfile });
  }

  const savedIdx = Number.isInteger(saved.warpEndpointIndex) ? saved.warpEndpointIndex : 0;
  const startIdx = rotate ? savedIdx + 1 : savedIdx;
  const attempts =
    process.env.OCTO_E2E === '1' && !process.env.OCTO_BYPASS_PROBE_URL ? 1 : WARP_ROTATE_ATTEMPTS;
  const candidates = warpClient.getEndpointCandidates(startIdx, attempts);

  let chosen = null;
  let listenPort = 0;
  let startedToken = 0;
  let lastError = null;

  for (const candidate of candidates) {
    if (opId !== currentOpId) return false;
    ctx.bypass.warpEndpoint = `${candidate.host}:${candidate.port}`;
    ctx.bypass.activeLabel = `Cloudflare WARP (${candidate.host}:${candidate.port})`;
    pushState();

    let relay = null;
    try {
      // Локальный UDP-релей добавляет AmneziaWG junk-пакеты перед WireGuard handshake.
      relay = await awgRelay.startAwgRelay(candidate.host, candidate.port);
      if (opId !== currentOpId) {
        relay.close();
        return false;
      }
      const node = bypassUri.buildWarpNode(warpProfile, { host: relay.host, port: relay.port });
      const port = await allocatePort();
      const config = bypassUri.buildSingBoxConfig({ node, listenPort: port });
      const started = await spawnSingBox(bin.path, config, { relay, logType: 'warp' });
      const reachable = await probeTunnel(started.port, WARP_PROBE_URL);
      if (opId !== currentOpId || started.token !== activeToken) return false;
      if (reachable) {
        chosen = candidate;
        listenPort = started.port;
        startedToken = started.token;
        break;
      }
      logger.warn('bypass', 'WARP endpoint probe failed, rotating', {
        host: candidate.host,
        port: candidate.port,
      });
      stopProcess({ clearState: false, cancelOp: false });
    } catch (err) {
      if (relay) relay.close();
      lastError = err;
      logger.warn('bypass', 'WARP endpoint start failed', {
        host: candidate.host,
        port: candidate.port,
        err: err?.message,
      });
      if (err?.message === 'Запуск отменён' || opId !== currentOpId) return false;
      stopProcess({ clearState: false, cancelOp: false });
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

  startWatchdog(startedToken);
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
  forcePing = false,
} = {}) {
  const opId = ++currentOpId;
  const parsedNodes = parseSavedNodes(nodes, nodeRaws);
  const outboundNodes = parsedNodes.filter((n) => n.outbound && !n.endpoint);
  const sortedOutboundNodes = applyNodeLatenciesAndSort(outboundNodes);
  const useAuto = nodeId === bypassUri.AUTO_NODE_ID && sortedOutboundNodes.length >= 2;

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

  if (opId !== currentOpId) return false;

  ctx.bypass.mode = 'uri';
  ctx.bypass.status = 'connecting';
  ctx.bypass.downloadingEngine = '';
  ctx.bypass.connectingStage = useAuto ? 'probe' : '';
  ctx.bypass.poolCount = useAuto ? Math.min(RF_POOL_BATCH_SIZE, sortedOutboundNodes.length) : 0;
  ctx.bypass.activeNodeId = resolvedNodeId;
  ctx.bypass.activeLabel = initialLabel;
  ctx.bypass.error = '';
  pushState();

  const listenPort = await allocatePort();
  if (opId !== currentOpId) return false;

  let started;
  let winnerName = initialLabel;
  let winnerMs = 0;
  let poolCount = 0;

  if (useAuto) {
    const clashApiPort = await allocatePort();
    const clashApiSecret = crypto.randomBytes(16).toString('hex');
    if (opId !== currentOpId) return false;

    const built = bypassUri.buildMultiNodeSingBoxConfig({
      nodes: sortedOutboundNodes,
      listenPort,
      testUrl: URLTEST_PROBE_URL,
      maxNodes: RF_POOL_BATCH_SIZE,
      excludeRestricted: true,
      clashApiPort,
      clashApiSecret,
    });
    poolCount = built.nodes.length;
    ctx.bypass.poolCount = poolCount;
    pushState();

    started = await spawnSingBox(bin.path, built.config, {
      logType: 'uri-urltest',
      clashApi: { port: clashApiPort, secret: clashApiSecret, tagMap: built.tagMap },
      onUrltestAvailable: ({ tag, ms, token }) => {
        if (token !== activeToken) return;
        const matchedNode = built.tagMap[tag];
        if (matchedNode?.id && ms > 0) {
          nodeLatencyMap.set(matchedNode.id, { ms, measuredAt: Date.now(), source: 'urltest' });
          scheduleLatencyStatePush(false);
        }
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
    if (opId !== currentOpId || started.token !== activeToken) return false;

    if (process.env.OCTO_E2E !== '1' || process.env.OCTO_BYPASS_PROBE_URL) {
      const clashInfo = await queryClashNowAndDelays();
      if (opId !== currentOpId || started.token !== activeToken) return false;
      if (clashInfo?.delays) {
        const nowTs = Date.now();
        for (const [tag, delay] of Object.entries(clashInfo.delays)) {
          const matched = built.tagMap[tag];
          if (matched?.id && delay > 0) {
            nodeLatencyMap.set(matched.id, { ms: delay, measuredAt: nowTs, source: 'urltest' });
          }
        }
      }
      if (clashInfo?.now && built.tagMap[clashInfo.now]) {
        const activeNode = built.tagMap[clashInfo.now];
        if (activeNode.name) winnerName = activeNode.name;
        const activeDelay = clashInfo.delays?.[clashInfo.now];
        if (activeDelay > 0) winnerMs = activeDelay;
      }
    }
  } else {
    const config = bypassUri.buildSingBoxConfig({ node: targetParsed, listenPort });
    started = await spawnSingBox(bin.path, config, { logType: targetParsed.type });
  }

  onBeforeActivate?.();

  const publicNodes = applyNodeLatenciesAndSort(parsedNodes)
    .map(bypassUri.toPublicNode)
    .filter(Boolean);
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

  if (useAuto) startWatchdog(started.token);
  if (!fromStartup) onAfterChange?.();
  pushState();
  if (!silent) {
    toast(
      useAuto
        ? 'Встроенный обход включён (автовыбор узла)'
        : `Встроенный обход включён: ${targetParsed.name}`,
    );
  }
  if (publicNodes.length > 0) {
    probeSubscriptionNodesLatency(publicNodes, { force: forcePing }).catch(() => {});
  }
  return true;
}

function enableRf({ refresh = false, silent = false } = {}) {
  if (!refresh && (ctx.bypass.status === 'downloading' || ctx.bypass.status === 'connecting')) {
    if (ctx.bypass.mode === 'rf') return Promise.resolve(false);
    stopProcess();
  }
  return enqueue(async () => {
    try {
      return await activateRfInternal({ refresh, silent });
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
      if (!silent) toast('Не удалось включить обход РФ');
      return false;
    }
  });
}

function enableWarp({ rotate = false, silent = false } = {}) {
  if (!rotate && (ctx.bypass.status === 'downloading' || ctx.bypass.status === 'connecting')) {
    if (ctx.bypass.mode === 'warp') return Promise.resolve(false);
    stopProcess();
  }
  return enqueue(async () => {
    try {
      return await activateWarpInternal({ rotate, silent });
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
      if (!silent) toast('Не удалось включить Cloudflare WARP');
      return false;
    }
  });
}

function applyInput(rawInput) {
  const rawText = String(rawInput || '').trim();
  if (!rawText) {
    toast('Вставьте ссылку vless://, trojan://, ss://, hy2:// или URL подписки');
    return Promise.resolve(false);
  }
  const text = bypassUri.unwrapHappSubscriptionUrl(rawText) || rawText;

  if (ctx.bypass.status === 'downloading' || ctx.bypass.status === 'connecting') {
    stopProcess();
  }

  return enqueue(async () => {
    try {
      let subscriptionUrl = '';
      let parsed;

      if (bypassUri.isSubscriptionUrl(text)) {
        ctx.bypass.mode = 'uri';
        ctx.bypass.status = 'connecting';
        ctx.bypass.connectingStage = 'fetch';
        ctx.bypass.error = '';
        pushState();
        subscriptionUrl = text;
        logger.info('bypass', 'fetching subscription', { url: logger.sanitizeUrl(text) });
        parsed = await fetchAndParseSubscription(text);
      } else {
        parsed = bypassUri.parseSubscriptionText(text);
      }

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
        forcePing: true,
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

function startWatchdog(token) {
  stopWatchdog();
  if (process.env.OCTO_E2E === '1' && process.env.OCTO_BYPASS_WATCHDOG !== '1') return;
  watchdogTimer = setInterval(() => {
    checkActiveTunnelHealth({ expectedToken: token, fromStall: false }).catch(() => {});
  }, WATCHDOG_INTERVAL_MS);
  watchdogTimer.unref?.();
}

function reportNetworkStall(errorCode) {
  if (!isActive() || recovering) return;
  if (!STALL_ERROR_CODES.has(String(errorCode || ''))) return;
  const now = Date.now();
  stallTimestamps = stallTimestamps.filter((ts) => now - ts <= STALL_WINDOW_MS);
  stallTimestamps.push(now);
  if (stallTimestamps.length < STALL_THRESHOLD) return;
  if (now - lastRecoveryAt < RECOVERY_COOLDOWN_MS) return;
  stallTimestamps = [];
  checkActiveTunnelHealth({ expectedToken: activeToken, fromStall: true }).catch(() => {});
}

async function checkActiveTunnelHealth({ expectedToken, fromStall = false } = {}) {
  if (recovering) return false;
  if (!isActive() || expectedToken !== activeToken) return false;

  const ok = await probeTunnel(ctx.bypass.port, URLTEST_PROBE_URL, 4000);
  if (!isActive() || expectedToken !== activeToken) return false;
  if (ok) {
    watchdogFails = 0;
    return true;
  }

  watchdogFails += 1;
  if (!fromStall && watchdogFails < 2) {
    return false;
  }

  recovering = true;
  lastRecoveryAt = Date.now();
  watchdogFails = 0;
  const mode = ctx.bypass.mode;

  try {
    logger.warn('bypass', 'active tunnel stalled, triggering recovery', { mode, fromStall });

    if (mode === 'rf') {
      const api = activeClashApi;
      const before = await queryClashNowAndDelays();
      if (before?.now && api?.tagMap?.[before.now]) {
        markHostPortBad(hostPortKey(api.tagMap[before.now]));
      }
      await triggerClashGroupDelay(URLTEST_PROBE_URL, 4000);
      await closeClashConnections();
      onConnectionsReset?.();

      if (isActive() && expectedToken === activeToken) {
        const [recheckOk, geo] = await Promise.all([
          probeTunnel(ctx.bypass.port, URLTEST_PROBE_URL, 4000),
          probeExitCountry(ctx.bypass.port, 3500),
        ]);
        if (recheckOk && geo.country !== 'RU' && geo.country !== 'BY') {
          const after = await queryClashNowAndDelays();
          const newDelay = after?.now ? after.delays?.[after.now] : 0;
          if (newDelay > 0) ctx.bypass.activeLatencyMs = newDelay;
          if (geo.country) ctx.bypass.activeLabel = `VLESS Reality (${geo.country})`;
          pushState();
          logger.info('bypass', 'rf tunnel recovered in-place', { country: geo.country });
          return true;
        }
      }

      const rotated = await enableRf({ refresh: true, silent: true });
      if (rotated) toast('Узел обхода переключён из-за обрыва');
      return rotated;
    }

    if (mode === 'uri' && ctx.bypass.activeNodeId === bypassUri.AUTO_NODE_ID) {
      await triggerClashGroupDelay(URLTEST_PROBE_URL, 4000);
      await closeClashConnections();
      onConnectionsReset?.();
      const after = await queryClashNowAndDelays();
      const api = activeClashApi;
      if (after?.delays && api?.tagMap) {
        const nowTs = Date.now();
        for (const [tag, delay] of Object.entries(after.delays)) {
          const matched = api.tagMap[tag];
          if (matched?.id && delay > 0) {
            nodeLatencyMap.set(matched.id, { ms: delay, measuredAt: nowTs, source: 'urltest' });
          }
        }
      }
      if (after?.now && api?.tagMap?.[after.now]) {
        const activeNode = api.tagMap[after.now];
        if (activeNode.name) ctx.bypass.activeLabel = activeNode.name;
        const activeDelay = after.delays?.[after.now];
        if (activeDelay > 0) ctx.bypass.activeLatencyMs = activeDelay;
      }
      scheduleLatencyStatePush(false);
      pushState();
      return true;
    }

    if (mode === 'warp') {
      const rotated = await enableWarp({ rotate: true, silent: true });
      if (rotated) toast('Узел обхода переключён из-за обрыва');
      return rotated;
    }

    return false;
  } finally {
    recovering = false;
  }
}

function pingNodes({ force = false } = {}) {
  const nodes = Array.isArray(ctx.bypass.nodes) ? ctx.bypass.nodes : [];
  if (!nodes.length) return Promise.resolve();
  return probeSubscriptionNodesLatency(nodes, { force }).catch(() => {});
}

function isActive() {
  return Boolean(child && ctx.bypass.status === 'active' && ctx.bypass.port > 0);
}

function activeProxyRules() {
  return isActive() ? `socks5://127.0.0.1:${ctx.bypass.port}` : '';
}

function setHooks({ beforeActivate, afterChange, onConnectionsReset: onReset } = {}) {
  onBeforeActivate = typeof beforeActivate === 'function' ? beforeActivate : null;
  onAfterChange = typeof afterChange === 'function' ? afterChange : null;
  onConnectionsReset = typeof onReset === 'function' ? onReset : null;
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
  pingNodes,
  reportNetworkStall,
  disable,
  yieldToOtherTransport,
  stopProcess,
  removeEngine,
  isActive,
  activeProxyRules,
  setHooks,
  refreshEngineStatus,
};
