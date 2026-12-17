'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const zlib = require('node:zlib');
const { readZip } = require('./plugins/zip');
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

function downloadBuffer(
  rawUrl,
  { onProgress, signal, redirects = 0, maxBytes = MAX_ARCHIVE_BYTES, fallbackTotal = 0 } = {},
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
      parsed,
      {
        headers: {
          'User-Agent': 'TikTok-Octo/bypass-downloader',
          Accept: 'application/octet-stream',
        },
        timeout: STALL_TIMEOUT_MS,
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
          }).then(succeed, fail);
          return;
        }

        if (res.statusCode !== 200) {
          res.resume();
          fail(new Error(`Ошибка загрузки движка: HTTP ${res.statusCode}`));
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
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('Таймаут загрузки движка'));
    });
    req.on('error', fail);
  });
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

async function ensureBinary(userDataDir, { onProgress } = {}) {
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
    const url =
      (isE2e && process.env.OCTO_SINGBOX_DOWNLOAD_URL) || `${RELEASE_BASE_URL}/${asset.file}`;
    const expectedHash = (isE2e && process.env.OCTO_SINGBOX_SHA256) || asset.sha256;

    logger.info('bypass', 'downloading sing-box binary', {
      version: SINGBOX_VERSION,
      platform: process.platform,
      arch: process.arch,
      url: logger.sanitizeUrl(url),
    });

    const archiveBuf = await downloadBuffer(url, {
      onProgress,
      signal: controller.signal,
      fallbackTotal: isE2e && process.env.OCTO_SINGBOX_DOWNLOAD_URL ? 0 : asset.size,
    });
    const actualHash = crypto.createHash('sha256').update(archiveBuf).digest('hex');
    if (actualHash !== expectedHash) {
      logger.error('bypass', 'sing-box SHA-256 mismatch', {
        expected: expectedHash.slice(0, 12),
        actual: actualHash.slice(0, 12),
      });
      throw new Error('Контрольная сумма SHA-256 движка не совпала');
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
  downloadBuffer,
  extractFromTarGz,
  extractFromZip,
};
