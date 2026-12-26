import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BADGE_ASSET_PREFIX,
  BADGES_CONFIG_KEY,
  DEFAULT_BADGE_ROLES,
  LEGACY_BADGES_CACHE_KEY,
  MAX_BADGE_IMAGE_BYTES,
  SAFE_BADGE_FILENAME_RE,
  computeEtag,
  detectImageMime,
  encodeBase64Bytes,
} from '../src/badges-store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOT_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(BOT_DIR, '..');
const LOCAL_BADGES_PATH = path.join(REPO_ROOT, 'src', 'main', 'badges.json');
const LOCAL_ASSETS_DIR = path.join(REPO_ROOT, 'assets', 'badges');
const REMOTE_REPO = 'OctoCrab-Bar/tiktok-octo';
const REMOTE_BADGES_URL = `https://raw.githubusercontent.com/${REMOTE_REPO}/main/src/main/badges.json`;
const REMOTE_ASSETS_API = `https://api.github.com/repos/${REMOTE_REPO}/contents/assets/badges`;
const D1_DB_NAME = 'tiktok-octo-bot-db';
const SQL_PATH = '/tmp/octo-badges-d1-seed.sql';
const SQL_CHUNK_SIZE = 35_000;
const DRY_RUN = process.argv.includes('--dry-run');

function escapeSql(value) {
  return String(value).replace(/'/g, "''");
}

function buildUpsertSql(key, rawValue) {
  const k = escapeSql(key);
  const full = String(rawValue);
  if (full.length <= SQL_CHUNK_SIZE) {
    return [
      `INSERT INTO kv_store (k, v, expires_at) VALUES ('${k}', '${escapeSql(full)}', NULL) ON CONFLICT(k) DO UPDATE SET v = excluded.v, expires_at = NULL;`,
    ];
  }
  const statements = [];
  let offset = 0;
  let first = true;
  while (offset < full.length) {
    const chunk = escapeSql(full.slice(offset, offset + SQL_CHUNK_SIZE));
    offset += SQL_CHUNK_SIZE;
    if (first) {
      statements.push(
        `INSERT INTO kv_store (k, v, expires_at) VALUES ('${k}', '${chunk}', NULL) ON CONFLICT(k) DO UPDATE SET v = excluded.v, expires_at = NULL;`,
      );
      first = false;
    } else {
      statements.push(`UPDATE kv_store SET v = v || '${chunk}' WHERE k = '${k}';`);
    }
  }
  return statements;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'tiktok-octo-badge-migrator' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function fetchBytes(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'tiktok-octo-badge-migrator' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

function extractImageFilenames(config) {
  const names = new Set();
  for (const val of Object.values(config?.users || {})) {
    const list = Array.isArray(val) ? val : [val];
    for (const item of list) {
      if (!item || typeof item !== 'object' || typeof item.image !== 'string') continue;
      if (item.image.startsWith('assets/badges/')) {
        const name = item.image.slice('assets/badges/'.length).trim();
        if (SAFE_BADGE_FILENAME_RE.test(name) && !name.includes('..')) {
          names.add(name);
        }
      }
    }
  }
  return names;
}

async function main() {
  const localConfig = fs.existsSync(LOCAL_BADGES_PATH)
    ? JSON.parse(fs.readFileSync(LOCAL_BADGES_PATH, 'utf8'))
    : null;

  let remoteConfig = null;
  try {
    remoteConfig = await fetchJson(REMOTE_BADGES_URL);
  } catch (err) {
    console.warn(`Warning: failed to fetch remote badges.json (${err.message}); using local only.`);
  }

  const mergedRoles = {
    ...DEFAULT_BADGE_ROLES,
    ...(localConfig?.roles || {}),
    ...(remoteConfig?.roles || {}),
  };
  const mergedUsers = {
    ...(localConfig?.users || {}),
    ...(remoteConfig?.users || {}),
  };
  const mergedVersion = Math.max(
    3,
    Number(localConfig?.version) || 3,
    Number(remoteConfig?.version) || 3,
  );

  const publicConfig = {
    version: mergedVersion,
    roles: mergedRoles,
    users: mergedUsers,
  };
  const configEtag = await computeEtag(JSON.stringify(publicConfig));
  const configRecord = {
    ...publicConfig,
    updatedAt: Date.now(),
    etag: configEtag,
  };

  // Collect all badge image filenames from local dir, remote repo dir, and badges.json refs.
  const allFilenames = extractImageFilenames(publicConfig);
  const assetBytesMap = new Map();

  if (fs.existsSync(LOCAL_ASSETS_DIR)) {
    for (const name of fs.readdirSync(LOCAL_ASSETS_DIR)) {
      if (!SAFE_BADGE_FILENAME_RE.test(name) || name.includes('..')) continue;
      allFilenames.add(name);
      const buf = fs.readFileSync(path.join(LOCAL_ASSETS_DIR, name));
      assetBytesMap.set(name, new Uint8Array(buf));
    }
  }

  try {
    const remoteListing = await fetchJson(REMOTE_ASSETS_API);
    if (Array.isArray(remoteListing)) {
      for (const item of remoteListing) {
        if (item?.type === 'file' && SAFE_BADGE_FILENAME_RE.test(item.name || '')) {
          allFilenames.add(item.name);
        }
      }
    }
  } catch (err) {
    console.warn(`Warning: failed to list remote assets/badges (${err.message}).`);
  }

  for (const name of [...allFilenames].sort()) {
    if (assetBytesMap.has(name)) continue;
    const rawUrl = `https://raw.githubusercontent.com/${REMOTE_REPO}/main/assets/badges/${name}`;
    const bytes = await fetchBytes(rawUrl);
    assetBytesMap.set(name, bytes);
  }

  const sqlStatements = [
    'CREATE TABLE IF NOT EXISTS kv_store (k TEXT PRIMARY KEY, v TEXT, expires_at INTEGER);',
    ...buildUpsertSql(BADGES_CONFIG_KEY, JSON.stringify(configRecord)),
    `DELETE FROM kv_store WHERE k = '${escapeSql(LEGACY_BADGES_CACHE_KEY)}';`,
  ];

  const assetSummary = [];
  for (const name of [...allFilenames].sort()) {
    const bytes = assetBytesMap.get(name);
    if (!bytes || bytes.length === 0) {
      throw new Error(`Missing image bytes for ${name}`);
    }
    if (bytes.length > MAX_BADGE_IMAGE_BYTES) {
      throw new Error(`Image ${name} exceeds 256 KB limit (${bytes.length} bytes)`);
    }
    const mime = detectImageMime(bytes);
    if (!mime) {
      throw new Error(`Invalid image magic bytes for ${name}`);
    }
    const etag = await computeEtag(bytes);
    const record = {
      contentType: mime,
      base64: encodeBase64Bytes(bytes),
      size: bytes.length,
      etag,
      updatedAt: Date.now(),
    };
    sqlStatements.push(...buildUpsertSql(`${BADGE_ASSET_PREFIX}${name}`, JSON.stringify(record)));
    assetSummary.push(`${name} (${mime}, ${bytes.length} B)`);
  }

  // Verify no SQL statement exceeds D1's 100 KB limit.
  const maxStmtBytes = Math.max(...sqlStatements.map((s) => Buffer.byteLength(s, 'utf8')));
  if (maxStmtBytes > 90_000) {
    throw new Error(`Generated SQL statement too large: ${maxStmtBytes} bytes`);
  }

  fs.writeFileSync(SQL_PATH, `${sqlStatements.join('\n')}\n`, 'utf8');

  console.log(
    `Prepared ${Object.keys(mergedRoles).length} roles, ${Object.keys(mergedUsers).length} users, ${assetSummary.length} images.`,
  );
  console.log(`Users: ${Object.keys(mergedUsers).sort().join(', ')}`);
  console.log(`Images:\n  - ${assetSummary.join('\n  - ')}`);
  console.log(`SQL statements: ${sqlStatements.length}, max statement size: ${maxStmtBytes} bytes`);

  if (DRY_RUN) {
    console.log(`Dry run complete; SQL written to ${SQL_PATH}`);
    return;
  }

  try {
    execFileSync(
      'npx',
      ['wrangler', 'd1', 'execute', D1_DB_NAME, '--remote', '--yes', `--file=${SQL_PATH}`],
      {
        cwd: BOT_DIR,
        stdio: 'inherit',
      },
    );
    console.log('Migration to remote D1 completed successfully.');
  } finally {
    fs.rmSync(SQL_PATH, { force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
