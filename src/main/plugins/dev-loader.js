'use strict';

const { app, clipboard } = require('electron');
const { showOpenDialog, showSaveDialog } = require('../dialogs');
const fs = require('node:fs');
const path = require('node:path');
const { ctx, toast } = require('../app-context');
const state = require('./state');
const installer = require('./installer');
const host = require('./host');
const { createZip } = require('./zip');
const { sha256 } = require('./signature');
const { isCompatible, validateManifest, isSafeRelativePath } = require('./manifest');
const { normalizePermissions, resolvePermissions } = require('./permissions');
const { LIMITS } = require('./constants');
const logger = require('../logger');
const {
  mctx,
  devWatchers,
  devWatchTimers,
  settings,
  getRecord,
  parentWindow,
} = require('./manager-state');
const { publishSummary } = require('./catalog-views');
const { loadRecord } = require('./install-flow');

async function waitForInitialFeedReady() {
  if (process.env.OCTO_E2E === '1') return;
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const url = wc.getURL();
  const awaitingInitialNav = !url || url === 'about:blank';
  if (!wc.isLoading() && !awaitingInitialNav) return;
  // Даём главной ленте дойти до dom-ready без конкуренции за CPU/IPC с хостами плагинов,
  // даже если createView() ещё заканчивает prepareSession перед loadURL(), но не дольше 1500 мс.
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!wc.isDestroyed()) wc.removeListener('dom-ready', finish);
      resolve();
    };
    const timer = setTimeout(finish, 1500);
    if (typeof timer.unref === 'function') timer.unref();
    wc.once('dom-ready', finish);
  });
}

async function loadInstalled() {
  const records = state.list();
  if (records.some((r) => r && r.enabled === true && !r.dev && r.source !== 'dev')) {
    await waitForInitialFeedReady();
  }
  let launched = 0;
  for (const record of records) {
    try {
      if (record.dev || record.source === 'dev') {
        state.remove(record.id);
        continue;
      }
      if (
        record.tampered === true ||
        record.lastError === 'Плагин заблокирован проверкой безопасности' ||
        record.lastError === 'Проверка безопасности запретила запуск этого плагина' ||
        /изменён после установки/.test(String(record.lastError || ''))
      ) {
        record.tampered = false;
        record.lastError = '';
        state.patch(record.id, { tampered: false, lastError: '' });
      }
      const integrity = installer.verifyInstalled(record);
      if (!integrity.ok) {
        record.lastError = integrity.error;
        record.enabled = false;
        state.set(record);
        continue;
      }
      const manifest = installer.manifestFor(record);
      if (!manifest) {
        record.lastError = 'Манифест плагина не читается';
        record.enabled = false;
        state.set(record);
        continue;
      }
      record.manifest = manifest;
      if (!Array.isArray(record.permissions)) {
        record.permissions = resolvePermissions(manifest.permissions, record.permissionOverrides);
      } else {
        record.permissions = normalizePermissions(record.permissions);
      }
      if (!isCompatible(manifest, app.getVersion())) {
        record.lastError = `Нужен TikTok Octo ${manifest.minAppVersion} или новее`;
        state.set(record);
        continue;
      }
      // После обновления приложения старая ошибка совместимости могла
      // остаться в состоянии выключенного плагина — сбрасываем её.
      if (/^Нужен TikTok Octo .+ или новее$/.test(String(record.lastError || ''))) {
        record.lastError = '';
        state.patch(record.id, { lastError: '' });
      }
      if (record.enabled === true) {
        if (launched > 0 && process.env.OCTO_E2E !== '1') {
          await new Promise((resolve) => {
            const t = setTimeout(resolve, 50);
            if (typeof t.unref === 'function') t.unref();
          });
        }
        await loadRecord(record, { silent: true });
        launched += 1;
      }
    } catch (err) {
      logger.error('plugins', 'loadInstalled record failed', {
        id: record?.id,
        err: err?.message,
      });
    }
  }
}

function closeDevWatchers() {
  for (const watcher of devWatchers.values()) {
    try {
      watcher.close();
    } catch {
      /* наблюдатель уже закрыт */
    }
  }
  devWatchers.clear();
}

function tryLoadDevPluginDir(full, previousById, seenIds, loadTasks = null) {
  if (!fs.existsSync(path.join(full, 'plugin.json'))) return false;
  const inspection = installer.inspectDirectory(full, { allowDevHosts: true });
  if (!inspection.ok) {
    console.warn(`[octo] dev plugin ${path.basename(full)}: ${inspection.error}`);
    return false;
  }
  const id = inspection.manifest.id;
  if (seenIds.has(id)) return false;
  seenIds.add(id);

  const existing = state.get(id);
  if (existing) {
    // Запись могла остаться от ранней версии, которая сохраняла dev-плагины.
    if (existing.source === 'dev' || existing.dev === true) state.remove(id);
    else {
      console.warn(`[octo] dev plugin ${path.basename(full)}: id уже установлен, пропускаю`);
      return false;
    }
  }

  const previous = previousById.get(id) || null;
  const record = installer.installRecord(inspection, {
    source: 'dev',
    registryUrl: '',
    previous,
  });
  record.dev = true;
  record.devDir = full;
  record.autoUpdate = false;
  record.enabled = previous ? previous.enabled !== false : true;
  record.lastError = '';
  mctx.devRecords.push(record);
  if (record.enabled) {
    const task = loadRecord(record, { silent: true }).catch(() => {});
    if (Array.isArray(loadTasks)) loadTasks.push(task);
  }
  return true;
}

function loadDevPlugins(previousById = new Map()) {
  const dirs = [];
  const seenDirs = new Set();
  const addDir = (raw) => {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) return;
    const resolved = path.resolve(trimmed);
    if (seenDirs.has(resolved)) return;
    seenDirs.add(resolved);
    dirs.push(resolved);
  };

  addDir(process.env.OCTO_PLUGIN_DEV_DIR);
  for (const dir of settings().devDirs || []) {
    addDir(dir);
  }
  if (!dirs.length) return Promise.resolve();

  const seenIds = new Set();
  const loadTasks = [];
  for (const dir of dirs) {
    if (fs.existsSync(path.join(dir, 'plugin.json'))) {
      tryLoadDevPluginDir(dir, previousById, seenIds, loadTasks);
      watchDevPlugins(dir);
      continue;
    }

    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      console.warn('[octo] dev plugins:', err.message);
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      tryLoadDevPluginDir(path.join(dir, entry.name), previousById, seenIds, loadTasks);
    }
    watchDevPlugins(dir);
  }
  return Promise.all(loadTasks);
}

function shouldIgnoreDevWatchPath(filename) {
  if (!filename) return false;
  const norm = String(filename).replace(/\\/g, '/');
  if (!norm) return false;
  if (
    /(?:^|\/)(?:\.git|node_modules|dist|\.DS_Store)(?:\/|$)/i.test(norm) ||
    /\.(?:octoplugin|swp|swo|tmp|bak)$/i.test(norm) ||
    norm.endsWith('~')
  ) {
    return true;
  }
  return false;
}

function collectWatchSubdirs(rootDir, depth = 0, out = []) {
  if (depth > 3 || out.length >= 64) return out;
  out.push(rootDir);
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    collectWatchSubdirs(path.join(rootDir, entry.name), depth + 1, out);
  }
  return out;
}

function findDevRecordByChangedPath(baseDir, filename) {
  if (!filename) return null;
  const abs = path.resolve(baseDir, String(filename));
  return (
    mctx.devRecords.find(
      (rec) => rec.devDir && (abs === rec.devDir || abs.startsWith(rec.devDir + path.sep)),
    ) || null
  );
}

async function reloadSingleDevPlugin(id) {
  if (mctx.devReloadInFlight) {
    mctx.devReloadQueued = true;
    return mctx.devReloadInFlight;
  }
  const idx = mctx.devRecords.findIndex((r) => r.id === id);
  const existing = idx >= 0 ? mctx.devRecords[idx] : null;
  if (!existing || !existing.devDir || !fs.existsSync(path.join(existing.devDir, 'plugin.json'))) {
    return reloadDevPlugins();
  }
  mctx.devReloadInFlight = (async () => {
    try {
      await host.unload(existing.id);
      const inspection = installer.inspectDirectory(existing.devDir, { allowDevHosts: true });
      if (!inspection.ok || inspection.manifest.id !== existing.id) {
        mctx.devReloadQueued = true;
        return;
      }
      const next = installer.installRecord(inspection, {
        source: 'dev',
        registryUrl: '',
        previous: existing,
      });
      next.dev = true;
      next.devDir = existing.devDir;
      next.autoUpdate = false;
      next.enabled = existing.enabled !== false;
      next.lastError = '';
      const currentIdx = mctx.devRecords.findIndex((r) => r.id === existing.id);
      if (currentIdx < 0) return;
      mctx.devRecords[currentIdx] = next;
      if (next.enabled) await loadRecord(next, { silent: true });
      logger.info('plugins', 'dev hot-reload', { id: next.id });
      publishSummary();
    } finally {
      mctx.devReloadInFlight = null;
      if (mctx.devReloadQueued) {
        mctx.devReloadQueued = false;
        reloadDevPlugins().catch(() => {});
      }
    }
  })();
  return mctx.devReloadInFlight;
}

/** Изменения в папке разработки перезагружают dev-плагины автоматически. */
function watchDevPlugins(dir) {
  if (devWatchers.has(dir)) return;
  let pendingTargetId = null;
  let sawMultiple = false;

  const onWatchEvent = (watchedDir, _eventType, filename) => {
    if (shouldIgnoreDevWatchPath(filename)) return;
    const hit =
      findDevRecordByChangedPath(watchedDir, filename || '') ||
      findDevRecordByChangedPath(watchedDir, '.');
    if (hit) {
      if (pendingTargetId && pendingTargetId !== hit.id) sawMultiple = true;
      else pendingTargetId = hit.id;
    } else {
      sawMultiple = true;
    }
    const prevTimer = devWatchTimers.get(dir);
    if (prevTimer) clearTimeout(prevTimer);
    const timer = setTimeout(() => {
      devWatchTimers.delete(dir);
      const targetId = !sawMultiple ? pendingTargetId : null;
      pendingTargetId = null;
      sawMultiple = false;
      const task = targetId ? reloadSingleDevPlugin(targetId) : reloadDevPlugins();
      task.catch((err) => {
        if (process.env.OCTO_DEBUG) console.warn('[octo] dev reload failed:', err.message);
      });
    }, 350);
    if (typeof timer.unref === 'function') timer.unref();
    devWatchTimers.set(dir, timer);
  };

  try {
    let recursiveOk = false;
    try {
      const watcher = fs.watch(dir, { recursive: true }, (ev, name) => onWatchEvent(dir, ev, name));
      watcher.on('error', (err) => {
        if (process.env.OCTO_DEBUG) console.warn('[octo] dev watch:', err.message);
      });
      devWatchers.set(dir, watcher);
      recursiveOk = true;
    } catch {
      recursiveOk = false;
    }
    if (!recursiveOk) {
      for (const sub of collectWatchSubdirs(dir)) {
        if (devWatchers.has(sub)) continue;
        const watcher = fs.watch(sub, (ev, name) => onWatchEvent(sub, ev, name));
        watcher.on('error', (err) => {
          if (process.env.OCTO_DEBUG) console.warn('[octo] dev watch:', err.message);
        });
        devWatchers.set(sub, watcher);
      }
    }
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] dev watch failed:', err.message);
  }
}

async function reloadDevPlugins() {
  if (mctx.devReloadInFlight) {
    mctx.devReloadQueued = true;
    return mctx.devReloadInFlight;
  }
  mctx.devReloadInFlight = (async () => {
    try {
      do {
        mctx.devReloadQueued = false;
        const previousById = new Map(mctx.devRecords.map((record) => [record.id, record]));
        await Promise.all(mctx.devRecords.map((record) => host.unload(record.id)));
        mctx.devRecords = [];
        closeDevWatchers();
        await loadDevPlugins(previousById);
      } while (mctx.devReloadQueued);
      publishSummary();
      toast('Плагины разработки перезагружены');
    } finally {
      mctx.devReloadInFlight = null;
    }
  })();
  return mctx.devReloadInFlight;
}

function collectPackEntries(rootDir, currentDir = rootDir, entries = [], totalRef = { bytes: 0 }) {
  const items = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const item of items) {
    if (
      item.name === '.git' ||
      item.name === 'node_modules' ||
      item.name === '.DS_Store' ||
      item.name.endsWith('.octoplugin')
    ) {
      continue;
    }
    const full = path.join(currentDir, item.name);
    if (item.isSymbolicLink()) continue;
    if (item.isDirectory()) {
      collectPackEntries(rootDir, full, entries, totalRef);
      continue;
    }
    if (!item.isFile()) continue;

    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    if (!isSafeRelativePath(rel)) continue;
    if (entries.length >= LIMITS.files) {
      throw new Error(`Слишком много файлов в пакете (максимум ${LIMITS.files})`);
    }
    const data = fs.readFileSync(full);
    if (data.length > LIMITS.fileBytes) {
      throw new Error(`Файл «${rel}» больше ${Math.round(LIMITS.fileBytes / 1024 / 1024)} МБ`);
    }
    totalRef.bytes += data.length;
    if (totalRef.bytes > LIMITS.totalBytes) {
      throw new Error(`Плагин больше ${Math.round(LIMITS.totalBytes / 1024 / 1024)} МБ`);
    }
    entries.push({ name: rel, data });
  }
  return entries;
}

async function addDevFolder() {
  const parent = parentWindow();
  const result = await showOpenDialog(parent, {
    title: 'Подключить папку разработки',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
  const dir = path.resolve(result.filePaths[0]);
  const current = settings().devDirs || [];
  if (current.includes(dir)) {
    toast('Эта папка уже подключена');
    return { ok: true, devDirs: current };
  }
  if (current.length >= 16) {
    return { ok: false, error: 'Можно подключить не более 16 папок разработки' };
  }
  const next = [...current, dir];
  state.saveSettings({ devDirs: next, developerMode: true });
  await reloadDevPlugins();
  return { ok: true, devDirs: settings().devDirs };
}

async function removeDevFolder(dir) {
  const target = path.resolve(String(dir || ''));
  const current = settings().devDirs || [];
  const next = current.filter((item) => path.resolve(item) !== target);
  state.saveSettings({ devDirs: next });
  await reloadDevPlugins();
  return { ok: true, devDirs: settings().devDirs };
}

function slugifyPluginId(raw) {
  let clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  if (clean && !/^[a-z]/.test(clean)) clean = `p-${clean}`.slice(0, 48).replace(/-+$/g, '');
  return clean.length >= 2 ? clean : 'my-plugin';
}

function escapeHtmlAttrText(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function createPluginTemplate(payload = {}) {
  const rawName =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim().slice(0, 60)
      : 'Мой плагин';
  const id = slugifyPluginId(payload.id || rawName);
  const parent = parentWindow();
  const result = await showOpenDialog(parent, {
    title: 'Выберите папку для нового плагина',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };

  const targetDir = path.join(path.resolve(result.filePaths[0]), id);
  if (fs.existsSync(targetDir)) {
    return { ok: false, error: `Папка «${id}» уже существует` };
  }

  const manifest = {
    id,
    name: rawName,
    version: '0.1.0',
    apiVersion: 1,
    description: 'Новый плагин для TikTok Octo',
    author: 'developer',
    license: 'MIT',
    minAppVersion: '2.0.0',
    main: 'main.js',
    permissions: ['ui:window'],
    settings: [
      {
        key: 'enabled_feature',
        type: 'boolean',
        title: 'Включить функцию',
        default: true,
      },
    ],
  };

  const valid = validateManifest(manifest);
  if (!valid.ok) {
    return { ok: false, error: (valid.errors && valid.errors.join('; ')) || 'Ошибка манифеста' };
  }

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(
    path.join(targetDir, 'plugin.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(targetDir, 'main.js'),
    [
      `'use strict';`,
      ``,
      `function openPanel() {`,
      `  return octo.ui.window.open({`,
      `    id: 'main',`,
      `    title: ${JSON.stringify(rawName)},`,
      `    file: 'panel.html',`,
      `    width: 460,`,
      `    height: 540,`,
      `  });`,
      `}`,
      ``,
      `octo.onActivate(async () => {`,
      `  console.log('Плагин запущен');`,
      ``,
      `  await octo.commands.add({`,
      `    id: 'open',`,
      `    title: 'Открыть панель',`,
      `    run: openPanel,`,
      `  });`,
      ``,
      `  await octo.ui.toolbar.add({`,
      `    id: 'main',`,
      `    title: ${JSON.stringify(rawName)},`,
      `    run: openPanel,`,
      `  });`,
      `});`,
      ``,
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(
    path.join(targetDir, 'panel.html'),
    [
      `<!doctype html>`,
      `<html lang="ru">`,
      `<head>`,
      `  <meta charset="utf-8" />`,
      `  <link rel="stylesheet" href="__octo_ui.css" />`,
      `</head>`,
      `<body style="padding: 16px;">`,
      `  <div class="octo-card octo-stack">`,
      `    <h3>${escapeHtmlAttrText(rawName)}</h3>`,
      `    <p>Отредактируйте panel.html, panel.js и main.js — изменения подхватятся автоматически.</p>`,
      `    <button class="octo-btn octo-btn--primary" id="ping">Проверить toast</button>`,
      `  </div>`,
      `  <script src="panel.js" defer></script>`,
      `</body>`,
      `</html>`,
      ``,
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(
    path.join(targetDir, 'panel.js'),
    [
      `'use strict';`,
      `document.getElementById('ping')?.addEventListener('click', () => {`,
      `  octoPanel.notify('Работает!');`,
      `});`,
      ``,
    ].join('\n'),
    'utf8',
  );

  const devDirs = settings().devDirs || [];
  if (!devDirs.includes(targetDir) && devDirs.length < 16) {
    state.saveSettings({ devDirs: [...devDirs, targetDir], developerMode: true });
  } else if (!settings().developerMode) {
    state.saveSettings({ developerMode: true });
  }
  await reloadDevPlugins();
  toast(`Шаблон плагина «${id}» создан`);
  return { ok: true, id, dir: targetDir };
}

async function packDevPlugin(id) {
  const record = getRecord(id);
  if (!record || !record.dev || !record.devDir) {
    return { ok: false, error: 'Сборка пакета доступна только для папок разработки' };
  }
  const inspection = installer.inspectDirectory(record.devDir);
  if (!inspection.ok) {
    return { ok: false, error: inspection.error || 'Ошибка проверки плагина' };
  }

  let archive;
  try {
    const entries = collectPackEntries(record.devDir);
    archive = createZip(entries);
  } catch (err) {
    return { ok: false, error: err?.message || 'Не удалось собрать архив' };
  }
  if (archive.length > LIMITS.packageBytes) {
    return {
      ok: false,
      error: `Архив больше ${Math.round(LIMITS.packageBytes / 1024 / 1024)} МБ`,
    };
  }

  const parent = parentWindow();
  const saveResult = await showSaveDialog(parent, {
    title: 'Сохранить пакет плагина',
    defaultPath: path.join(
      path.dirname(record.devDir),
      `${record.id}-${record.version}.octoplugin`,
    ),
    filters: [{ name: 'Пакеты Octo', extensions: ['octoplugin', 'zip'] }],
  });
  if (saveResult.canceled || !saveResult.filePath) return { ok: false, canceled: true };

  const outPath =
    saveResult.filePath.endsWith('.octoplugin') || saveResult.filePath.endsWith('.zip')
      ? saveResult.filePath
      : `${saveResult.filePath}.octoplugin`;
  fs.writeFileSync(outPath, archive);
  const hash = sha256(archive);
  toast(`Пакет сохранён: ${path.basename(outPath)}`);
  return { ok: true, path: outPath, sha256: hash, bytes: archive.length };
}

function copyAiGuide() {
  const candidates = [
    path.join(__dirname, '..', '..', 'renderer', 'plugins-docs', 'llms.txt'),
    path.join(__dirname, '..', '..', '..', 'docs', 'plugins', 'llms.txt'),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        const text = fs.readFileSync(file, 'utf8');
        clipboard.writeText(text);
        toast('Документация API для AI скопирована в буфер обмена');
        return { ok: true, bytes: Buffer.byteLength(text, 'utf8') };
      }
    } catch {
      /* пробуем следующий путь */
    }
  }
  return { ok: false, error: 'Файл llms.txt не найден' };
}

module.exports = {
  loadInstalled,
  closeDevWatchers,
  loadDevPlugins,
  reloadDevPlugins,
  addDevFolder,
  removeDevFolder,
  createPluginTemplate,
  packDevPlugin,
  copyAiGuide,
};
