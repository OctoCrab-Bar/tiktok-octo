'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const zlib = require('node:zlib');
const { readZip } = require('./plugins/zip');
const dpiBypass = require('./dpi-bypass');
const { prepareDownloadSession } = require('./download-session');
const logger = require('./logger');

/**
 * Загрузчик и менеджер бинарника sing-box (GPL-3.0, SagerNet/sing-box).
 *
 * Используем ветку 1.12.12 (~14–16 МБ вместо 32 МБ в 1.14), чтобы движок
 * скачивался вдвое быстрее даже на медленных соединениях. Поддерживает
 * проверку SHA-256, чистую распаковку .tar.gz/.zip без внешних утилит и
 * немедленную отмену загрузки через AbortSignal.
 */

const SINGBOX_VERSION = '1.12.12';
const RELEASE_BASE_URL = `https://github.com/SagerNet/sing-box/releases/download/v${SINGBOX_VERSION}`;
// GitHub Releases в РФ часто недоступен напрямую; зеркала отдают тот же файл,
// а целостность в любом случае проверяется по закреплённому SHA-256.
const RELEASE_MIRRORS = ['https://ghproxy.net/', 'https://gh-proxy.com/'];
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 160 * 1024 * 1024;
const MAX_REDIRECTS = 6;
const STALL_TIMEOUT_MS = 30_000;
const PROGRESS_INTERVAL_MS = 180;

const RELEASE_ASSETS = {
  'linux-x64': {
    file: `sing-box-${SINGBOX_VERSION}-linux-amd64.tar.gz`,
    archive: 'tar.gz',
    binName: 'sing-box',
    size: 16491922,
    sha256: '7c103cb2f9a7dc54cb82962043596718ed27989a478d6405f0939a9b775f889f',
  },
  'linux-arm64': {
    file: `sing-box-${SINGBOX_VERSION}-linux-arm64.tar.gz`,
    archive: 'tar.gz',
    binName: 'sing-box',
    size: 14939474,
    sha256: 'fbdafe76b417ef96abea90d450859db9eb97f411abdf9be7cd7204695892c8f7',
  },
  'win32-x64': {
    file: `sing-box-${SINGBOX_VERSION}-windows-amd64.zip`,
    archive: 'zip',
    binName: 'sing-box.exe',
    size: 14030899,
    sha256: '352c69526b76cd199539c0e02b4042d1acc109cde3a0a671a40af4e24290faa4',
  },
  'win32-arm64': {
    file: `sing-box-${SINGBOX_VERSION}-windows-arm64.zip`,
    archive: 'zip',
    binName: 'sing-box.exe',
    size: 12498030,
    sha256: '3fdb79f710188e6db5025e8ef4abe778df215115b090d9d1dd0ffb592bb77dac',
  },
  'darwin-x64': {
    file: `sing-box-${SINGBOX_VERSION}-darwin-amd64.tar.gz`,
    archive: 'tar.gz',
    binName: 'sing-box',
    size: 13758881,
    sha256: 'd01ebfd7c1ad3ea559b89451a3643b662eb90ed4c78bca93bb4ddecdeb2bb01a',
  },
  'darwin-arm64': {
    file: `sing-box-${SINGBOX_VERSION}-darwin-arm64.tar.gz`,
    archive: 'tar.gz',
    binName: 'sing-box',
    size: 12758600,
    sha256: 'b85881fdb9a10fbe2bc0dedb6c36a03af9c31aec870654d0bb49bab2b8e1f58a',
  },
};

function currentAsset(platform = process.platform, arch = process.arch) {
  return RELEASE_ASSETS[`${platform}-${arch}`] || null;
}

function binaryName(platform = process.platform) {
  return platform === 'win32' ? 'sing-box.exe' : 'sing-box';
}

function releaseDownloadUrls(asset) {
  if (!asset?.file) return [];
  const official = `${RELEASE_BASE_URL}/${asset.file}`;
  return [official, ...RELEASE_MIRRORS.map((prefix) => `${prefix}${official}`)];
}

function managedPaths(userDataDir, platform = process.platform) {
  const dir = path.join(userDataDir, 'bin');
  return {
    dir,
    binPath: path.join(dir, binaryName(platform)),
    versionPath: path.join(dir, 'sing-box.version'),
  };
}

function isExecutableFile(filePath) {
  if (!filePath) return false;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function findInSystemPath(platform = process.platform) {
  if (process.env.OCTO_E2E === '1') return '';
  const rawPath = process.env.PATH || '';
  const name = binaryName(platform);
  for (const dir of rawPath.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    if (isExecutableFile(candidate)) return candidate;
  }
  return '';
}

function findExistingBinary(userDataDir) {
  const envBin = String(process.env.OCTO_SINGBOX_BIN || '').trim();
  if (envBin && isExecutableFile(envBin)) {
    return { path: envBin, source: 'env', version: SINGBOX_VERSION };
  }

  if (userDataDir) {
    const { binPath, versionPath } = managedPaths(userDataDir);
    if (isExecutableFile(binPath)) {
      let version = '';
      try {
        version = fs.readFileSync(versionPath, 'utf8').trim();
      } catch {
        version = '';
      }
      if (!version || version === SINGBOX_VERSION) {
        return { path: binPath, source: 'managed', version: version || SINGBOX_VERSION };
      }
    }
  }

  const systemBin = findInSystemPath();
  if (systemBin) {
    return { path: systemBin, source: 'system', version: 'system' };
  }

  return null;
}

function readTarString(buf, start, length) {
  const slice = buf.subarray(start, start + length);
  const zero = slice.indexOf(0);
  return (zero >= 0 ? slice.subarray(0, zero) : slice).toString('utf8');
}

function readTarOctal(buf, start, length) {
  const raw = readTarString(buf, start, length).trim();
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : -1;
}

/** Извлекает целевой бинарник из .tar.gz чистым Node.js без вызова tar. */
function extractFromTarGz(gzBuffer, targetBasename) {
  const tar = zlib.gunzipSync(gzBuffer, { maxOutputLength: MAX_UNPACKED_BYTES });
  let offset = 0;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    let empty = true;
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        empty = false;
        break;
      }
    }
    if (empty) break;

    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const fullName = prefix ? `${prefix}/${name}` : name;
    const typeFlag = header[156];
    const size = readTarOctal(header, 124, 12);
    if (size < 0 || size > MAX_UNPACKED_BYTES) {
      throw new Error('Архив tar повреждён');
    }

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) throw new Error('Архив tar обрезан');

    const isRegularFile = typeFlag === 0 || typeFlag === 0x30;
    if (isRegularFile && path.posix.basename(fullName) === targetBasename) {
      return Buffer.from(tar.subarray(dataStart, dataEnd));
    }

    const blocks = Math.ceil(size / 512);
    offset = dataStart + blocks * 512;
  }

  throw new Error(`Файл ${targetBasename} не найден в архиве`);
}

function extractFromZip(zipBuffer, targetBasename) {
  const files = readZip(zipBuffer, {
    entries: 64,
    entryBytes: MAX_UNPACKED_BYTES,
    totalBytes: MAX_UNPACKED_BYTES,
    ratio: 300,
  });
  for (const [entryName, content] of files.entries()) {
    if (path.posix.basename(entryName) === targetBasename) {
      return content;
    }
  }
  throw new Error(`Файл ${targetBasename} не найден в ZIP-архиве`);
}

function makeAbortError() {
  const err = new Error('Загрузка отменена');
  err.code = 'ABORT_ERR';
  return err;
}

function downloadBufferOnce(
  rawUrl,
  {
    onProgress,
    signal,
    redirects = 0,
    maxBytes = MAX_ARCHIVE_BYTES,
    fallbackTotal = 0,
    useDoh = false,
    connectHost = '',
    servername = '',
  } = {},
) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (err) {
      reject(err);
      return;
    }

    const isHttp = parsed.protocol === 'http:';
    if (isHttp && process.env.OCTO_E2E !== '1') {
      reject(new Error('Разрешена только загрузка по HTTPS'));
      return;
    }
    if (!isHttp && parsed.protocol !== 'https:') {
      reject(new Error('Неподдерживаемый протокол загрузки'));
      return;
    }

    const transport = isHttp ? http : https;
    const hostName = String(connectHost || parsed.hostname).replace(/^\[|\]$/g, '');
    const tlsServername = isHttp
      ? ''
      : String(servername || parsed.hostname).replace(/^\[|\]$/g, '');
    let settled = false;
    let req = null;

    const cleanup = () => {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (buf) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(buf);
    };

    const onAbort = () => {
      if (req) req.destroy(makeAbortError());
      fail(makeAbortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    req = transport.get(
      {
        hostname: hostName,
        port: parsed.port || (isHttp ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        headers: {
          Host: parsed.host,
          'User-Agent': 'TikTok-Octo/bypass-downloader',
          Accept: 'application/octet-stream',
        },
        timeout: STALL_TIMEOUT_MS,
        ...(tlsServername ? { servername: tlsServername } : {}),
      },
      (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location &&
          redirects < MAX_REDIRECTS
        ) {
          res.resume();
          cleanup();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          downloadBuffer(nextUrl, {
            onProgress,
            signal,
            redirects: redirects + 1,
            maxBytes,
            fallbackTotal,
            useDoh,
          }).then(succeed, (err) => {
            if (err && typeof err === 'object') err.fromRedirect = true;
            fail(err);
          });
          return;
        }

        if (res.statusCode !== 200) {
          res.resume();
          const httpErr = new Error(`Ошибка загрузки движка: HTTP ${res.statusCode}`);
          httpErr.httpStatus = res.statusCode;
          fail(httpErr);
          return;
        }

        const headerTotal = Number(res.headers['content-length']) || 0;
        const total = headerTotal || Number(fallbackTotal) || 0;
        if (headerTotal > maxBytes) {
          res.destroy();
          fail(new Error('Архив движка превышает допустимый размер'));
          return;
        }

        const chunks = [];
        let loaded = 0;
        const startedAt = Date.now();
        let lastSentAt = 0;

        if (typeof onProgress === 'function') {
          onProgress({ percent: 0, loaded: 0, total, speedBps: 0 });
        }

        res.on('data', (chunk) => {
          loaded += chunk.length;
          if (loaded > maxBytes) {
            res.destroy(new Error('Архив движка превышает допустимый размер'));
            return;
          }
          chunks.push(chunk);
          if (typeof onProgress === 'function') {
            const now = Date.now();
            if (now - lastSentAt >= PROGRESS_INTERVAL_MS || loaded === chunk.length) {
              lastSentAt = now;
              const elapsedSec = Math.max(0.2, (now - startedAt) / 1000);
              const speedBps = Math.round(loaded / elapsedSec);
              const effectiveTotal = total > 0 ? Math.max(total, loaded) : 0;
              const percent =
                effectiveTotal > 0 ? Math.min(99, Math.floor((loaded / effectiveTotal) * 100)) : 0;
              onProgress({ percent, loaded, total: effectiveTotal, speedBps });
            }
          }
        });

        res.on('end', () => {
          if (signal?.aborted) {
            fail(makeAbortError());
            return;
          }
          if (typeof onProgress === 'function') {
            const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
            onProgress({
              percent: 100,
              loaded,
              total: total || loaded,
              speedBps: Math.round(loaded / elapsedSec),
            });
          }
          succeed(Buffer.concat(chunks, loaded));
        });
        res.on('error', fail);
        res.on('aborted', () => fail(new Error('Загрузка движка прервалась')));
        res.on('close', () => {
          if (!res.complete) fail(new Error('Загрузка движка прервалась'));
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('Таймаут загрузки движка'));
    });
    req.on('error', fail);
  });
}

/**
 * Скачивает буфер по HTTPS через Node.js, а при сетевой ошибке повторяет запрос
 * по IP из DoH (с прежним SNI/Host): это обходит подмену DNS провайдером.
 */
async function downloadBuffer(rawUrl, options = {}) {
  const { useDoh = false, ...rest } = options || {};
  if (rest.signal?.aborted) throw makeAbortError();

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    throw err;
  }
  const isHttp = parsed.protocol === 'http:';
  if (isHttp && process.env.OCTO_E2E !== '1') {
    throw new Error('Разрешена только загрузка по HTTPS');
  }
  if (!isHttp && parsed.protocol !== 'https:') {
    throw new Error('Неподдерживаемый протокол загрузки');
  }

  try {
    return await downloadBufferOnce(rawUrl, { ...rest, useDoh });
  } catch (err) {
    if (!useDoh || rest.dohRetried || process.env.OCTO_E2E === '1') throw err;
    if (err?.code === 'ABORT_ERR' || err?.httpStatus || err?.fromRedirect) throw err;
    if (parsed.protocol !== 'https:') throw err;
    let resolvedIp = '';
    try {
      resolvedIp = await dpiBypass.resolveTargetHost(parsed.hostname);
    } catch {
      resolvedIp = '';
    }
    if (!resolvedIp || resolvedIp === parsed.hostname || dpiBypass.isPrivateHost(resolvedIp)) {
      throw err;
    }
    return downloadBufferOnce(rawUrl, {
      ...rest,
      useDoh,
      connectHost: resolvedIp,
      servername: parsed.hostname,
      dohRetried: true,
    });
  }
}

async function downloadBufferViaSession(
  ses,
  rawUrl,
  { onProgress, signal, maxBytes = MAX_ARCHIVE_BYTES, fallbackTotal = 0 } = {},
) {
  if (signal?.aborted) throw makeAbortError();
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    throw err;
  }
  const isHttp = parsed.protocol === 'http:';
  if (isHttp && process.env.OCTO_E2E !== '1') {
    throw new Error('Разрешена только загрузка по HTTPS');
  }
  if (!isHttp && parsed.protocol !== 'https:') {
    throw new Error('Неподдерживаемый протокол загрузки');
  }

  const controller = new AbortController();
  let timedOut = false;
  let stallTimer = null;
  const armStall = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, STALL_TIMEOUT_MS);
    stallTimer.unref?.();
  };
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  armStall();

  try {
    const res = await ses.fetch(rawUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'TikTok-Octo/bypass-downloader',
        Accept: 'application/octet-stream',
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
      const httpErr = new Error(`Ошибка загрузки движка: HTTP ${res.status}`);
      httpErr.httpStatus = res.status;
      throw httpErr;
    }

    const headerTotal = Number(res.headers.get('content-length')) || 0;
    const total = headerTotal || Number(fallbackTotal) || 0;
    if (headerTotal > maxBytes) {
      try {
        await res.body?.cancel?.();
      } catch {
        /* ignore */
      }
      throw new Error('Архив движка превышает допустимый размер');
    }

    const chunks = [];
    let loaded = 0;
    const startedAt = Date.now();
    let lastSentAt = 0;
    if (typeof onProgress === 'function') {
      onProgress({ percent: 0, loaded: 0, total, speedBps: 0 });
    }

    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer());
      loaded = buf.length;
      if (loaded > maxBytes) throw new Error('Архив движка превышает допустимый размер');
      chunks.push(buf);
    } else {
      const reader = res.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          armStall();
          if (!value) continue;
          const chunk = Buffer.from(value);
          loaded += chunk.length;
          if (loaded > maxBytes) {
            try {
              await reader.cancel();
            } catch {
              /* ignore */
            }
            throw new Error('Архив движка превышает допустимый размер');
          }
          chunks.push(chunk);
          if (typeof onProgress === 'function') {
            const now = Date.now();
            if (now - lastSentAt >= PROGRESS_INTERVAL_MS || loaded === chunk.length) {
              lastSentAt = now;
              const elapsedSec = Math.max(0.2, (now - startedAt) / 1000);
              const speedBps = Math.round(loaded / elapsedSec);
              const effectiveTotal = total > 0 ? Math.max(total, loaded) : 0;
              const percent =
                effectiveTotal > 0 ? Math.min(99, Math.floor((loaded / effectiveTotal) * 100)) : 0;
              onProgress({ percent, loaded, total: effectiveTotal, speedBps });
            }
          }
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          /* ignore */
        }
      }
    }

    if (signal?.aborted) throw makeAbortError();
    if (typeof onProgress === 'function') {
      const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
      onProgress({
        percent: 100,
        loaded,
        total: total || loaded,
        speedBps: Math.round(loaded / elapsedSec),
      });
    }
    return Buffer.concat(chunks, loaded);
  } catch (err) {
    if (signal?.aborted) throw makeAbortError();
    if (timedOut) throw new Error('Таймаут загрузки движка');
    throw err;
  } finally {
    clearTimeout(stallTimer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

let inflightDownload = null;
let inflightAbort = null;

function cancelDownload() {
  if (inflightAbort) {
    try {
      inflightAbort.abort();
    } catch {
      /* ignore */
    }
    inflightAbort = null;
  }
}

async function ensureBinary(userDataDir, { onProgress, proxy = '', urls = null } = {}) {
  const existing = findExistingBinary(userDataDir);
  if (existing) return existing;

  if (inflightDownload) return inflightDownload;

  const asset = currentAsset();
  if (!asset) {
    throw new Error(`Нет готового движка для ${process.platform}/${process.arch}`);
  }
  if (!userDataDir) {
    throw new Error('Не задан каталог профиля для установки движка');
  }

  const controller = new AbortController();
  inflightAbort = controller;

  inflightDownload = (async () => {
    const isE2e = process.env.OCTO_E2E === '1';
    const overrideUrl = isE2e ? String(process.env.OCTO_SINGBOX_DOWNLOAD_URL || '').trim() : '';
    const candidates =
      Array.isArray(urls) && urls.length
        ? urls.map((item) => String(item || '').trim()).filter(Boolean)
        : overrideUrl
          ? [overrideUrl]
          : releaseDownloadUrls(asset);
    const expectedHash = (isE2e && process.env.OCTO_SINGBOX_SHA256) || asset.sha256;
    const fallbackTotal = overrideUrl ? 0 : asset.size;

    logger.info('bypass', 'downloading sing-box binary', {
      version: SINGBOX_VERSION,
      platform: process.platform,
      arch: process.arch,
      sources: candidates.length,
      url: logger.sanitizeUrl(candidates[0] || ''),
    });

    const session = await prepareDownloadSession(proxy);
    const transports = [];
    if (session) transports.push({ type: 'electron', session });
    transports.push({ type: 'node' });

    let archiveBuf = null;
    let lastError = null;

    for (const transport of transports) {
      for (const url of candidates) {
        if (controller.signal.aborted) throw makeAbortError();
        try {
          const buf =
            transport.type === 'electron'
              ? await downloadBufferViaSession(transport.session, url, {
                  onProgress,
                  signal: controller.signal,
                  fallbackTotal,
                })
              : await downloadBuffer(url, {
                  onProgress,
                  signal: controller.signal,
                  fallbackTotal,
                  useDoh: !isE2e,
                });
          const actualHash = crypto.createHash('sha256').update(buf).digest('hex');
          if (actualHash !== expectedHash) {
            logger.error('bypass', 'sing-box SHA-256 mismatch', {
              url: logger.sanitizeUrl(url),
              expected: expectedHash.slice(0, 12),
              actual: actualHash.slice(0, 12),
            });
            lastError = new Error('Контрольная сумма SHA-256 движка не совпала');
            continue;
          }
          archiveBuf = buf;
          break;
        } catch (err) {
          if (err?.code === 'ABORT_ERR') throw err;
          lastError = err;
          logger.warn('bypass', 'sing-box download attempt failed', {
            transport: transport.type,
            url: logger.sanitizeUrl(url),
            err: err?.message,
          });
        }
      }
      if (archiveBuf) break;
    }

    if (!archiveBuf) {
      throw lastError || new Error('Не удалось скачать движок обхода');
    }

    const binBuf =
      asset.archive === 'zip'
        ? extractFromZip(archiveBuf, asset.binName)
        : extractFromTarGz(archiveBuf, asset.binName);

    const { dir, binPath, versionPath } = managedPaths(userDataDir);
    fs.mkdirSync(dir, { recursive: true });

    const tmpBin = `${binPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpBin, binBuf);
    if (process.platform !== 'win32') fs.chmodSync(tmpBin, 0o755);
    fs.renameSync(tmpBin, binPath);

    const tmpVer = `${versionPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpVer, `${SINGBOX_VERSION}\n`, 'utf8');
    fs.renameSync(tmpVer, versionPath);

    logger.info('bypass', 'sing-box installed', {
      version: SINGBOX_VERSION,
      bytes: binBuf.length,
    });
    return { path: binPath, source: 'managed', version: SINGBOX_VERSION };
  })().finally(() => {
    inflightDownload = null;
    if (inflightAbort === controller) inflightAbort = null;
  });

  return inflightDownload;
}

function removeManagedBinary(userDataDir) {
  if (!userDataDir) return false;
  const { binPath, versionPath } = managedPaths(userDataDir);
  let removed = false;
  for (const target of [binPath, versionPath]) {
    try {
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
        removed = true;
      }
    } catch {
      /* файл уже удалён или занят */
    }
  }
  if (removed) logger.info('bypass', 'managed sing-box binary removed');
  return removed;
}

module.exports = {
  SINGBOX_VERSION,
  RELEASE_ASSETS,
  currentAsset,
  managedPaths,
  findExistingBinary,
  ensureBinary,
  cancelDownload,
  removeManagedBinary,
  releaseDownloadUrls,
  downloadBuffer,
  extractFromTarGz,
  extractFromZip,
};
