'use strict';

const { BrowserWindow } = require('electron');
const crypto = require('node:crypto');
const path = require('node:path');
const { ctx, setPluginDialogOpen } = require('../../app-context');
const { isCompatible } = require('../manifest');
const { registerWorld, unregisterWorld } = require('../page-world');
const { verifyInstalled, manifestFor } = require('../installer');
const { LIMITS } = require('../constants');
const state = require('../state');
const downloads = require('../../downloads');
const { matchesInput } = require('../accelerator');
const downloadsBridge = require('../downloads-bridge');
const pageNetwork = require('../page-network');
const panelWindow = require('../panel-window');
const atmosphere = require('../atmosphere');
const discordRpc = require('../discord-rpc');
const hardening = require('../../hardening');
const logger = require('../../logger');
const {
  hctx,
  hostWindows,
  loadingPlugins,
  unloadingPlugins,
  pendingEvents,
  CONTAINER_URL,
  usedWorldIds,
  SPA_POLL_DELAY_MS,
  pendingAiToolCalls,
  pendingOmniboxQueries,
  serviceRegistry,
  pendingServiceCalls,
  pendingDeepLinks,
  pendingSlashCalls,
  pluginHostUrl,
  extractPluginIdFromUrl,
  worldIdFor,
  notifyChange,
  saveRuntime,
  setError,
  pushLog,
  send,
  getTabsModule,
  getAllPageWebContents,
  resolveTargetWebContents,
  tabIdForWebContents,
  effectivePermissions,
  hasPermission,
  hostForbidden,
  buildAppStateSnapshot,
  loadPluginLocaleBundle,
  getStreaksSummary,
} = require('./context');
const { getSharedPluginSession, createSession } = require('./protocol');
const {
  normalizeCssTargets,
  safeFrameStyleId,
  framesOf,
  frameCssScript,
  removeCss,
  hasCommittedPage,
  reapplyCssForWc,
  reapplyCss,
  removeAllOverlays,
  syncWatchTimer,
  pollWatchersFor,
  syncPageNetworkActive,
  hasAnyVideoWatchers,
  pollAllVideoWatchers,
  syncVideoWatchTimer,
  runPageCleanup,
  applyContentScripts,
} = require('./page-bridge');
const {
  clearAlarms,
  abortActiveStreams,
  abortActiveAiStreams,
  closeActiveSockets,
  closeLocalServers,
} = require('./network');

let sharedHostReady = null;

let sharedUnresponsiveTimer = null;

let spaWatchersTimer = null;

let videoPollDebounceTimer = null;

let downloadsUnsub = null;

let resourceUnsub = null;

let nextDialogToken = 1;

let lastTabsSig = '';

let lastAppStateSig = '';

function requestDeactivate(entry) {
  if (!entry.frame || entry.frame.isDestroyed() || !entry.ready) return Promise.resolve();
  const token = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingEvents.delete(token);
      resolve();
    }, 800);
    pendingEvents.set(token, {
      frame: entry.frame,
      resolve: () => {
        clearTimeout(timer);
        pendingEvents.delete(token);
        resolve();
      },
    });
    send(entry, 'deactivate', { token });
  });
}

async function load(record) {
  if (!hctx.initialized) return false;
  ensureSubscriptions();
  const prevLoad = loadingPlugins.get(record.id);
  const task = (async () => {
    if (prevLoad) await prevLoad.catch(() => {});
    return performLoad(record);
  })();
  loadingPlugins.set(record.id, task);
  try {
    return await task;
  } finally {
    if (loadingPlugins.get(record.id) === task) loadingPlugins.delete(record.id);
  }
}

async function performLoad(record) {
  if (!hctx.initialized) return false;
  if (unloadingPlugins.has(record.id)) await unloadingPlugins.get(record.id);
  if (hostWindows.has(record.id)) await unload(record.id);
  if (hostWindows.size >= LIMITS.maxPlugins) {
    if (hctx.onError) hctx.onError(record.id, 'Слишком много одновременно запущенных плагинов');
    return false;
  }

  const manifest = manifestFor(record);
  if (!manifest) {
    if (hctx.onError) hctx.onError(record.id, 'Манифест плагина не читается');
    return false;
  }
  if (!isCompatible(manifest, require('electron').app.getVersion())) {
    if (hctx.onError) {
      hctx.onError(record.id, `Нужен TikTok Octo ${manifest.minAppVersion} или новее`);
    }
    return false;
  }

  const integrity = verifyInstalled(record);
  if (!integrity.ok) {
    if (hctx.onError) hctx.onError(record.id, integrity.error);
    return false;
  }

  if (!record.dev) {
    record.storage = state.readPluginStorage(record.id, record.storage);
  } else {
    record.storage =
      record.storage && typeof record.storage === 'object' ? { ...record.storage } : {};
  }

  const entry = {
    id: record.id,
    record,
    manifest,
    permissionSnapshot: new Set(
      Array.isArray(record.permissions) ? record.permissions : manifest.permissions || [],
    ),
    win: null,
    wc: null,
    frame: null,
    session: null,
    active: false,
    deactivating: false,
    ready: false,
    error: '',
    worldId: worldIdFor(record.id),
    commands: new Map(),
    panelRows: new Map(),
    contextItems: new Map(),
    shortcuts: new Map(),
    toolbarButtons: new Map(),
    statusWidgets: new Map(),
    sockets: new Map(),
    localServers: new Map(),
    chatSlashCommands: new Map(),
    omniboxProviders: new Map(),
    seekMarkers: [],
    services: new Set(),
    cssBlocks: [],
    cssKeysByWc: new WeakMap(),
    namedCss: new Map(),
    injectedContentScripts: new WeakMap(),
    atmosphereSpec: null,
    watchers: new Map(),
    watchingVideo: false,
    lastVideoSig: '',
    resourceSince: Date.now(),
    lastPlaybackSig: '',
    activeStreams: new Map(),
    activeAiStreams: new Map(),
    overlays: new Set(),
    alarms: new Map(),
    aiTools: new Map(),
    aiCalls: [],
    calls: [],
    notifyCalls: [],
    networkCalls: [],
    sessionCalls: [],
    captureCalls: [],
    pageMessageCalls: [],
    pageCalls: [],
    downloadCalls: [],
    fileCalls: [],
    fileDialogCalls: [],
    systemCalls: [],
    cssCalls: [],
    wsSends: [],
    wsRecvCalls: [],
    localHttpReqs: [],
    busCalls: [],
    serviceCalls: [],
    logs: [],
    saveTimer: null,
    storageDirty: false,
    secretsCleared: false,
    dirtySecrets: new Map(),
    lastErrorDirty: false,
    unloading: null,
    cancelPendingPageReady: null,
    readyFallbackTimer: null,
    unresponsiveTimer: null,
  };
  registerWorld(entry.worldId, record.id);

  try {
    createSession(record.id, manifest, entry);
    await ensureSharedHostWindow();
  } catch (err) {
    unregisterWorld?.(entry.worldId);
    usedWorldIds.delete(entry.worldId);
    if (hctx.onError) hctx.onError(record.id, `Не удалось запустить плагин: ${err.message}`);
    return false;
  }

  entry.win = hctx.sharedHostWin;
  entry.wc = hctx.sharedHostWin.webContents;
  hostWindows.set(record.id, entry);

  try {
    await mountPluginFrame(record.id);
  } catch (err) {
    if (hostWindows.get(record.id) !== entry || entry.deactivating) return false;
    setError(entry, `Не удалось загрузить плагин: ${err.message}`);
    await unload(record.id).catch(() => {});
    notifyChange();
    return false;
  }

  if (!entry.ready && !entry.error && !entry.deactivating) {
    entry.readyFallbackTimer = setTimeout(() => {
      entry.readyFallbackTimer = null;
      if (
        hostWindows.get(record.id) === entry &&
        !entry.ready &&
        !entry.error &&
        !entry.deactivating
      ) {
        logger.warn('plugin', 'ready fallback triggered', { id: record.id });
        markReady(entry);
      }
    }, 2000);
    if (typeof entry.readyFallbackTimer.unref === 'function') entry.readyFallbackTimer.unref();
  }

  return true;
}

function destroySharedHostWindow() {
  if (sharedUnresponsiveTimer) {
    clearTimeout(sharedUnresponsiveTimer);
    sharedUnresponsiveTimer = null;
  }
  const win = hctx.sharedHostWin;
  hctx.sharedHostWin = null;
  sharedHostReady = null;
  if (win && !win.isDestroyed()) {
    try {
      win.destroy();
    } catch {
      /* окно закрывается */
    }
  }
}

async function ensureSharedHostWindow() {
  if (hctx.sharedHostWin && !hctx.sharedHostWin.isDestroyed()) {
    if (sharedHostReady) await sharedHostReady;
    return hctx.sharedHostWin;
  }
  const ses = getSharedPluginSession();
  const win = new BrowserWindow({
    show: false,
    width: 420,
    height: 300,
    skipTaskbar: true,
    focusable: false,
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, '../../plugin-host-preload.js'),
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: true,
      webviewTag: false,
      spellcheck: false,
      backgroundThrottling: Boolean(hctx.currentPluginThrottled),
    },
  });
  hctx.sharedHostWin = win;
  const wc = win.webContents;
  hardening.registerPluginHost(wc);
  win.removeMenu();
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event, url, _isInPlace, isMainFrame) => {
    const isMain =
      typeof event?.isMainFrame === 'boolean' ? event.isMainFrame : isMainFrame !== false;
    const targetId = extractPluginIdFromUrl(url || '');
    if (!isMain && targetId && url === pluginHostUrl(targetId)) return;
    event.preventDefault();
  });
  wc.on('will-redirect', (event) => event.preventDefault());
  wc.on('will-attach-webview', (event) => event.preventDefault());
  wc.on('will-prevent-unload', (event) => event.preventDefault());

  wc.on('console-message', (event) => {
    const id = extractPluginIdFromUrl(event.sourceId || '');
    const entry = id ? hostWindows.get(id) : null;
    if (!entry) return;
    const message = String(event.message || '').slice(0, 1200);
    pushLog(entry, event.level ?? 'log', message);
    if (process.env.OCTO_DEBUG) {
      console.log(`[plugin:${entry.id}:${event.level}]`, message.slice(0, 500));
    }
  });

  wc.on('preload-error', (_event, preloadPath, error) => {
    for (const activeEntry of hostWindows.values()) {
      setError(activeEntry, `Ошибка preload: ${error?.message || preloadPath}`);
    }
    notifyChange();
  });

  wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (code === -3) return;
    const id = extractPluginIdFromUrl(url || '');
    const entry = id ? hostWindows.get(id) : null;
    if (entry) {
      setError(entry, `Не удалось загрузить ${url}: ${description} (${code})`);
      notifyChange();
    } else if (isMainFrame) {
      for (const activeEntry of hostWindows.values()) {
        setError(activeEntry, `Не удалось загрузить хост плагинов: ${description} (${code})`);
      }
      notifyChange();
    }
  });

  wc.on('render-process-gone', (_event, details) => {
    const crashedIds = [...hostWindows.keys()];
    for (const activeEntry of hostWindows.values()) {
      setError(activeEntry, `Процесс плагина завершился: ${details.reason}`, { crash: true });
    }
    if (hctx.sharedHostWin === win) {
      hctx.sharedHostWin = null;
      sharedHostReady = null;
    }
    for (const crashedId of crashedIds) {
      unload(crashedId).catch(() => {});
    }
    notifyChange();
  });

  wc.on('unresponsive', () => {
    for (const activeEntry of hostWindows.values()) {
      setError(activeEntry, 'Плагин не отвечает');
    }
    notifyChange();
    if (sharedUnresponsiveTimer) clearTimeout(sharedUnresponsiveTimer);
    sharedUnresponsiveTimer = setTimeout(() => {
      sharedUnresponsiveTimer = null;
      if (hctx.sharedHostWin && !hctx.sharedHostWin.isDestroyed()) {
        for (const activeEntry of hostWindows.values()) {
          setError(activeEntry, 'Плагин завис и был остановлен', { crash: true });
        }
        const hungIds = [...hostWindows.keys()];
        destroySharedHostWindow();
        Promise.all(hungIds.map((hungId) => unload(hungId).catch(() => {}))).then(() =>
          notifyChange(),
        );
      }
    }, 5000);
    if (typeof sharedUnresponsiveTimer.unref === 'function') sharedUnresponsiveTimer.unref();
  });

  wc.on('responsive', () => {
    if (sharedUnresponsiveTimer) {
      clearTimeout(sharedUnresponsiveTimer);
      sharedUnresponsiveTimer = null;
    }
  });

  win.on('closed', () => {
    if (hctx.sharedHostWin === win) {
      hctx.sharedHostWin = null;
      sharedHostReady = null;
    }
    notifyChange();
  });

  sharedHostReady = win.loadURL(CONTAINER_URL);
  try {
    await sharedHostReady;
  } catch (err) {
    if (hctx.sharedHostWin === win) destroySharedHostWindow();
    throw err;
  }
  return win;
}

async function mountPluginFrame(id) {
  const win = await ensureSharedHostWindow();
  if (!win || win.isDestroyed()) throw new Error('Shared plugin host destroyed');
  const url = pluginHostUrl(id);
  const res = await win.webContents.executeJavaScript(`
    new Promise((resolve) => {
      const id = ${JSON.stringify(id)};
      const prev = document.querySelector('iframe[data-octo-plugin="' + id + '"]');
      if (prev) prev.remove();
      const frame = document.createElement('iframe');
      frame.setAttribute('data-octo-plugin', id);
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.addEventListener('load', () => resolve({ ok: true }), { once: true });
      frame.addEventListener('error', () => resolve({ ok: false, error: 'frame load error' }), { once: true });
      frame.src = ${JSON.stringify(url)};
      document.body.appendChild(frame);
    })
  `);
  if (!res || !res.ok) {
    throw new Error(res?.error || 'Не удалось загрузить фрейм плагина');
  }
}

async function unmountPluginFrame(id) {
  if (!hctx.sharedHostWin || hctx.sharedHostWin.isDestroyed()) return;
  try {
    await hctx.sharedHostWin.webContents.executeJavaScript(
      `(() => { const el = document.querySelector('iframe[data-octo-plugin="' + ${JSON.stringify(id)} + '"]'); if (el) el.remove(); })()`,
    );
  } catch {
    /* окно закрывается */
  }
}

async function performUnload(id) {
  const entry = hostWindows.get(id);
  if (!entry) {
    downloadsBridge.cancelPluginDownloads?.(id);
    downloadsBridge.clearPluginDirs(id);
    panelWindow.closeAll(id);
    atmosphere.clear(id);
    discordRpc.clearPlugin(id);
    return;
  }
  if (entry.unloading) {
    await entry.unloading;
    return;
  }

  const task = (async () => {
    entry.active = false;
    entry.deactivating = true;
    if (entry.readyFallbackTimer) {
      clearTimeout(entry.readyFallbackTimer);
      entry.readyFallbackTimer = null;
    }
    if (entry.unresponsiveTimer) {
      clearTimeout(entry.unresponsiveTimer);
      entry.unresponsiveTimer = null;
    }
    if (entry.cancelPendingPageReady) {
      const cancel = entry.cancelPendingPageReady;
      entry.cancelPendingPageReady = null;
      cancel();
    }
    entry.watchers.clear();
    entry.watchingVideo = false;
    entry.toolbarButtons.clear();
    entry.statusWidgets.clear();
    clearAlarms(entry);
    abortActiveStreams(entry);
    abortActiveAiStreams(entry);
    closeActiveSockets(entry);
    closeLocalServers(entry);
    if (entry.chatSlashCommands?.size) {
      entry.chatSlashCommands.clear();
      try {
        require('../../replies')
          .applyAll?.()
          .catch(() => {});
      } catch {
        /* ignore */
      }
    }
    for (const [rpcId, waiter] of pendingSlashCalls.entries()) {
      if (waiter.entry === entry) {
        clearTimeout(waiter.timer);
        pendingSlashCalls.delete(rpcId);
        waiter.resolve({ ok: false, error: 'Плагин выгружен' });
      }
    }
    entry.omniboxProviders.clear();
    if (entry.seekMarkers.length) {
      entry.seekMarkers = [];
      try {
        require('../../library').syncSeekMarkers?.();
      } catch {
        /* ignore */
      }
    }
    for (const svcName of entry.services) {
      if (serviceRegistry.get(svcName)?.pluginId === id) serviceRegistry.delete(svcName);
    }
    entry.services.clear();
    for (const [reqId, waiter] of pendingOmniboxQueries.entries()) {
      if (waiter.entry === entry) {
        clearTimeout(waiter.timer);
        pendingOmniboxQueries.delete(reqId);
        waiter.resolve([]);
      }
    }
    for (const [rpcId, waiter] of pendingServiceCalls.entries()) {
      if (waiter.providerEntry === entry || waiter.callerId === id) {
        clearTimeout(waiter.timer);
        pendingServiceCalls.delete(rpcId);
        waiter.reject(new Error('Плагин выгружен'));
      }
    }
    entry.aiTools.clear();
    for (const [rpcId, waiter] of pendingAiToolCalls.entries()) {
      if (waiter.entry === entry) {
        clearTimeout(waiter.timer);
        pendingAiToolCalls.delete(rpcId);
        waiter.resolve({ ok: false, error: 'Плагин выгружен' });
      }
    }
    downloadsBridge.cancelPluginDownloads?.(id);
    downloadsBridge.clearPluginDirs(id);
    syncWatchTimer();
    syncVideoWatchTimer();
    panelWindow.closeAll(id);
    try {
      if (hctx.activeDialog && hctx.activeDialog.pluginId === id) {
        cancelDialog();
      }
      await requestDeactivate(entry);
    } finally {
      if (hostWindows.get(id) === entry) {
        hostWindows.delete(id);
      }
      if (entry.saveTimer) {
        clearTimeout(entry.saveTimer);
        entry.saveTimer = null;
      }
      if (!entry.record.dev) saveRuntime(entry);
      entry.atmosphereSpec = null;
      atmosphere.clear(id);
      discordRpc.clearPlugin(id);
      removeAllOverlays(entry);
      syncPageNetworkActive();
      await runPageCleanup(entry);
      await removeCss(entry);
      await unmountPluginFrame(id);
      entry.frame = null;
      entry.win = null;
      entry.wc = null;
      if (hostWindows.size === 0) {
        destroySharedHostWindow();
        if (hctx.sharedSession) {
          await hctx.sharedSession.clearStorageData().catch(() => {});
        }
      }
      unregisterWorld?.(entry.worldId);
      usedWorldIds.delete(entry.worldId);
      notifyChange(true);
    }
  })();

  entry.unloading = task;
  await task;
}

async function unload(id) {
  const pending = unloadingPlugins.get(id);
  if (pending) return pending;
  const task = performUnload(id).finally(() => {
    if (unloadingPlugins.get(id) === task) unloadingPlugins.delete(id);
  });
  unloadingPlugins.set(id, task);
  return task;
}

async function unloadAll() {
  cancelDialog();
  if (hctx.watchTimer) {
    clearInterval(hctx.watchTimer);
    hctx.watchTimer = null;
  }
  if (hctx.videoWatchTimer) {
    clearInterval(hctx.videoWatchTimer);
    hctx.videoWatchTimer = null;
  }
  if (spaWatchersTimer) {
    clearTimeout(spaWatchersTimer);
    spaWatchersTimer = null;
  }
  if (videoPollDebounceTimer) {
    clearTimeout(videoPollDebounceTimer);
    videoPollDebounceTimer = null;
  }
  if (downloadsUnsub) {
    downloadsUnsub();
    downloadsUnsub = null;
  }
  if (resourceUnsub) {
    resourceUnsub();
    resourceUnsub = null;
  }
  await Promise.all([...hostWindows.keys()].map((id) => unload(id)));
  atmosphere.clearAll();
  discordRpc.clearAll();
  syncPageNetworkActive();
  notifyChange(true);
}

function cancelDialog() {
  if (!hctx.activeDialog) return;
  const current = hctx.activeDialog;
  hctx.activeDialog = null;
  clearTimeout(current.timer);
  setPluginDialogOpen(false);
  if (ctx.win && !ctx.win.isDestroyed()) {
    try {
      ctx.win.webContents.send('octo:plugin-dialog', { action: 'close', token: current.token });
    } catch {
      /* окно закрывается */
    }
  }
  current.resolve(current.kind === 'confirm' ? false : null);
}

function openPluginDialog(entry, kind, spec) {
  if (!ctx.win || ctx.win.isDestroyed()) {
    return Promise.resolve(hostForbidden('Окно приложения недоступно'));
  }
  if (hctx.activeDialog) {
    return Promise.resolve(hostForbidden('Другой диалог плагина уже открыт'));
  }

  const token = `dlg-${nextDialogToken++}`;
  return new Promise((resolve) => {
    const finish = (value) => {
      if (!hctx.activeDialog || hctx.activeDialog.token !== token) return;
      clearTimeout(hctx.activeDialog.timer);
      hctx.activeDialog = null;
      setPluginDialogOpen(false);
      resolve({ ok: true, result: value });
    };
    const timer = setTimeout(() => {
      if (hctx.activeDialog && hctx.activeDialog.token === token) cancelDialog();
    }, 120_000);
    if (typeof timer.unref === 'function') timer.unref();
    hctx.activeDialog = {
      token,
      pluginId: entry.id,
      kind,
      timer,
      resolve: (val) => resolve({ ok: true, result: val }),
      finish,
    };
    setPluginDialogOpen(true);
    try {
      ctx.win.webContents.send('octo:plugin-dialog', {
        action: 'open',
        token,
        kind,
        pluginName: entry.manifest.name,
        ...spec,
      });
    } catch (err) {
      clearTimeout(timer);
      hctx.activeDialog = null;
      setPluginDialogOpen(false);
      resolve(hostForbidden(`Не удалось открыть диалог: ${err.message}`));
    }
  });
}

function markReady(entry) {
  if (entry.ready || entry.error || entry.deactivating) return;
  if (entry.readyFallbackTimer) {
    clearTimeout(entry.readyFallbackTimer);
    entry.readyFallbackTimer = null;
  }
  entry.ready = true;
  entry.active = true;
  syncPageNetworkActive();
  logger.info('plugin', 'host ready', {
    id: entry.id,
    commands: entry.commands.size,
    rows: entry.panelRows.size,
  });
  send(entry, 'activate');
  flushDeepLinks(entry);
  notifyChange();

  const wc = resolveTargetWebContents('active');
  if (!hasCommittedPage(wc)) return;

  const announce = () => {
    if (entry.cancelPendingPageReady) {
      const cancel = entry.cancelPendingPageReady;
      entry.cancelPendingPageReady = null;
      cancel();
    }
    if (entry.error || !entry.active || !hasCommittedPage(wc)) return;
    reapplyCss(entry);
    for (const pageWc of getAllPageWebContents()) {
      applyContentScripts(entry, 'page', pageWc).catch(() => {});
    }
    const chatWc = ctx.chatView?.webContents;
    if (hasCommittedPage(chatWc)) {
      applyContentScripts(entry, 'chat', chatWc).catch(() => {});
    }
    send(entry, 'page-ready', {
      url: wc.getURL(),
      title: wc.getTitle(),
      tabId: tabIdForWebContents(wc),
    });
  };

  if (!wc.isLoading()) {
    announce();
    return;
  }

  // Плагин мог загрузиться уже после dom-ready, когда страница ещё
  // догружается. Ждём did-stop-loading: иначе onPageReady терялся и,
  // например, hello-плагин не ставил свой маркер.
  const onStop = () => announce();
  entry.cancelPendingPageReady = () => {
    if (!wc.isDestroyed()) wc.removeListener('did-stop-loading', onStop);
  };
  wc.once('did-stop-loading', onStop);
}

function queryOmnibox(rawQuery) {
  const q = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (!q) return Promise.resolve([]);
  const firstToken = q.split(/\s+/)[0].toLowerCase();
  const tasks = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active || !entry.omniboxProviders?.size) continue;
    for (const prov of entry.omniboxProviders.values()) {
      if (prov.prefix && firstToken !== prov.prefix.toLowerCase()) continue;
      const cleanQuery = prov.prefix ? q.slice(firstToken.length).trim() : q;
      const reqId = `omni-${crypto.randomUUID()}`;
      tasks.push(
        new Promise((resolve) => {
          const timer = setTimeout(() => {
            if (!pendingOmniboxQueries.has(reqId)) return;
            pendingOmniboxQueries.delete(reqId);
            resolve([]);
          }, 1200);
          if (typeof timer.unref === 'function') timer.unref();
          pendingOmniboxQueries.set(reqId, {
            entry,
            pluginId: entry.id,
            providerId: prov.id,
            pluginName: entry.manifest.name,
            timer,
            resolve,
          });
          send(entry, 'omnibox-query', {
            reqId,
            providerId: prov.id,
            query: cleanQuery,
            rawQuery: q,
          });
        }),
      );
    }
  }
  if (!tasks.length) return Promise.resolve([]);
  return Promise.all(tasks).then((groups) => groups.flat().slice(0, 24));
}

function selectOmnibox(pluginId, providerId, itemId, meta = {}) {
  const entry = hostWindows.get(pluginId);
  if (!entry || !entry.active || !entry.omniboxProviders?.has(providerId)) return false;
  send(entry, 'omnibox-select', {
    providerId,
    itemId: String(itemId || ''),
    inTab: Boolean(meta?.inTab),
  });
  return true;
}

function getSeekMarkers() {
  const out = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active || !hasPermission(entry, 'playback') || !entry.seekMarkers?.length) continue;
    for (const marker of entry.seekMarkers) out.push({ ...marker });
  }
  return out;
}

function flushDeepLinks(entry) {
  if (!entry || !entry.active) return;
  const queue = pendingDeepLinks.get(entry.id);
  if (!queue || !queue.length) return;
  pendingDeepLinks.delete(entry.id);
  const cutoff = Date.now() - 30_000;
  for (const item of queue) {
    if (item.queuedAt < cutoff) continue;
    send(entry, 'deep-link', item.payload);
  }
}

function dispatchDeepLink(parsed) {
  if (!parsed || !parsed.pluginId) return false;
  const payload = {
    path: parsed.path || '/',
    query: parsed.query || {},
    hash: parsed.hash || '',
    url: parsed.rawUrl || '',
  };
  const entry = hostWindows.get(parsed.pluginId);
  if (entry && entry.active && entry.ready) {
    send(entry, 'deep-link', payload);
    return true;
  }
  const hasKnownRecord = Boolean(entry) || Boolean(state.get(parsed.pluginId));
  if (!hasKnownRecord) return false;
  const q = pendingDeepLinks.get(parsed.pluginId) || [];
  q.push({ queuedAt: Date.now(), payload });
  if (q.length > 8) q.shift();
  pendingDeepLinks.set(parsed.pluginId, q);
  return true;
}

function onLanguageChange() {
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    const bundle = loadPluginLocaleBundle(entry);
    send(entry, 'i18n-change', bundle);
    panelWindow.broadcastI18n(entry.id, bundle);
  }
}

function onChatStatusChange() {
  const payload = {
    open: Boolean(ctx.chatOpen),
    dock: ctx.chatDock || 'right',
    unread: Number(ctx.unread || 0),
    repliesCount: Array.isArray(ctx.replies) ? ctx.replies.length : 0,
  };
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'chat-status', payload);
  }
}

function onStreaksChange(snapshot) {
  const safe = snapshot || getStreaksSummary();
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'streaks-change', safe);
  }
}

function getChatSlashCommands() {
  const out = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active || !entry.chatSlashCommands?.size) continue;
    for (const cmd of entry.chatSlashCommands.values()) {
      out.push({
        pluginId: entry.id,
        pluginName: entry.manifest.name,
        id: cmd.id,
        command: cmd.command,
        title: cmd.title,
        description: cmd.description,
      });
    }
  }
  return out;
}

function invokeChatSlash(req) {
  const pluginId = String(req?.pluginId || '');
  const commandId = String(req?.commandId || '');
  const entry = hostWindows.get(pluginId);
  const cmd = entry && entry.active ? entry.chatSlashCommands?.get(commandId) : null;
  if (!entry || !cmd) {
    return Promise.resolve({ ok: false, error: 'Команда чата не найдена' });
  }
  const rpcId = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingSlashCalls.delete(rpcId);
      resolve({ ok: false, error: 'Таймаут /slash-команды плагина' });
    }, 15_000);
    if (typeof timer.unref === 'function') timer.unref();
    pendingSlashCalls.set(rpcId, { entry, resolve, timer });
    send(entry, 'chat-slash-run', {
      rpcId,
      commandId,
      command: cmd.command,
      args: String(req?.args || '').slice(0, 512),
      text: String(req?.text || '').slice(0, 4000),
    });
  });
}

function getAiTools() {
  const out = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active || !hasPermission(entry, 'ai') || !entry.aiTools?.size) continue;
    for (const tool of entry.aiTools.values()) {
      out.push({
        name: tool.fullName,
        description: `[Плагин «${tool.pluginName}»] ${tool.description}`,
        parameters: tool.parameters,
      });
    }
  }
  return out;
}

function invokeAiTool(fullName, args) {
  let targetEntry = null;
  let targetTool = null;
  for (const entry of hostWindows.values()) {
    if (!entry.active || !hasPermission(entry, 'ai') || !entry.aiTools?.size) continue;
    for (const tool of entry.aiTools.values()) {
      if (tool.fullName === fullName) {
        targetEntry = entry;
        targetTool = tool;
        break;
      }
    }
    if (targetTool) break;
  }
  if (!targetEntry || !targetTool) {
    return Promise.resolve({ ok: false, error: 'Инструмент плагина недоступен' });
  }
  const rpcId = `ai-${crypto.randomUUID()}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!pendingAiToolCalls.has(rpcId)) return;
      pendingAiToolCalls.delete(rpcId);
      resolve({ ok: false, error: 'Таймаут выполнения инструмента плагина' });
    }, 30_000);
    if (typeof timer.unref === 'function') timer.unref();
    pendingAiToolCalls.set(rpcId, { entry: targetEntry, resolve, timer });
    send(targetEntry, 'ai-tool-call', {
      rpcId,
      name: targetTool.name,
      args: args && typeof args === 'object' ? args : {},
    });
  });
}

function updateSettings(record) {
  const entry = hostWindows.get(record.id);
  if (!entry) return;
  entry.record.settings = { ...(record.settings || {}) };
  send(entry, 'settings-changed', { settings: { ...entry.record.settings } });
  panelWindow.broadcastSettings(record.id, { ...entry.record.settings });
}

async function updatePermissions(record) {
  const entry = hostWindows.get(record.id);
  if (!entry) return;
  const prev = entry.permissionSnapshot || new Set();
  const hadCss = prev.has('page:css');
  const hadScript = prev.has('page:script');
  const hadUiWindow = prev.has('ui:window');
  const hadAtmosphere = prev.has('ui:atmosphere');
  const hadDiscord = prev.has('presence:discord');
  const hadNetwork = prev.has('network');
  const hadAi = prev.has('ai');
  const hadOverlay = prev.has('overlay');
  const hadDownloads = prev.has('downloads');
  entry.record.permissions = [...(record.permissions || [])];
  entry.record.permissionOverrides = { ...(record.permissionOverrides || {}) };
  entry.permissionSnapshot = new Set(effectivePermissions(entry));
  send(entry, 'permissions-changed', { permissions: [...entry.record.permissions] });
  const nowCss = hasPermission(entry, 'page:css');
  const nowScript = hasPermission(entry, 'page:script');
  const nowUiWindow = hasPermission(entry, 'ui:window');
  const nowAtmosphere = hasPermission(entry, 'ui:atmosphere');
  const nowDiscord = hasPermission(entry, 'presence:discord');
  const nowNetwork = hasPermission(entry, 'network');
  const nowPlayback = hasPermission(entry, 'playback');
  const nowAi = hasPermission(entry, 'ai');
  const nowOverlay = hasPermission(entry, 'overlay');
  const nowDownloads = hasPermission(entry, 'downloads');
  if (!nowCss && (hadCss || entry.cssBlocks.length || entry.namedCss.size)) {
    await removeCss(entry);
  } else if (!hadCss && nowCss) {
    await reapplyCss(entry);
  }
  if (!nowScript && (hadScript || entry.watchers.size || entry.watchingVideo)) {
    entry.watchers.clear();
    entry.watchingVideo = false;
    entry.lastVideoSig = '';
    syncWatchTimer();
    syncVideoWatchTimer();
    runPageCleanup(entry).catch(() => {});
  } else if ((!hadCss && nowCss) || (!hadScript && nowScript)) {
    for (const wc of getAllPageWebContents()) {
      if (hasCommittedPage(wc)) applyContentScripts(entry, 'page', wc).catch(() => {});
    }
    const chatWc = ctx.chatView?.webContents;
    if (hasCommittedPage(chatWc)) applyContentScripts(entry, 'chat', chatWc).catch(() => {});
  }
  if (
    !nowUiWindow &&
    (hadUiWindow ||
      entry.toolbarButtons.size ||
      entry.statusWidgets.size ||
      panelWindow.list(entry.id).length ||
      panelWindow.isOpen(entry.id, '__sidebar') ||
      panelWindow.isOpen(entry.id, '__popover'))
  ) {
    entry.toolbarButtons.clear();
    entry.statusWidgets.clear();
    panelWindow.closeAll(entry.id);
  }
  if (!nowPlayback && entry.seekMarkers.length) {
    entry.seekMarkers = [];
    try {
      require('../../library').syncSeekMarkers?.();
    } catch {
      /* ignore */
    }
  }
  if (!nowAtmosphere && hadAtmosphere) {
    atmosphere.clear(record.id);
  } else if (!hadAtmosphere && nowAtmosphere && entry.atmosphereSpec) {
    atmosphere.set(record.id, entry.atmosphereSpec);
  }
  if (!nowDiscord && hadDiscord) {
    discordRpc.clearPlugin(record.id);
  }
  if (!nowNetwork && hadNetwork) {
    abortActiveStreams(entry);
    closeActiveSockets(entry);
    closeLocalServers(entry);
  }
  if (!nowAi && hadAi) {
    abortActiveAiStreams(entry);
    entry.aiTools.clear();
    for (const [rpcId, waiter] of pendingAiToolCalls.entries()) {
      if (waiter.entry === entry) {
        clearTimeout(waiter.timer);
        pendingAiToolCalls.delete(rpcId);
        waiter.resolve({ ok: false, error: 'Разрешение ai отозвано' });
      }
    }
  }
  if (!nowOverlay && (hadOverlay || entry.overlays.size)) {
    removeAllOverlays(entry);
  }
  if (!nowDownloads && hadDownloads) {
    downloadsBridge.cancelPluginDownloads?.(record.id);
    downloadsBridge.clearPluginDirs(record.id);
  }
  syncPageNetworkActive();
  notifyChange();
}

function updateSecrets(id, secrets) {
  const entry = hostWindows.get(id);
  if (!entry) return;
  entry.record.secrets = { ...(secrets || {}) };
  entry.secretsCleared = false;
  entry.dirtySecrets.clear();
}

function sendSettingAction(id, key) {
  const entry = hostWindows.get(id);
  if (!entry || !entry.active) return false;
  send(entry, 'setting-action', { key });
  return true;
}

function openDevTools(id, { allowAll = false } = {}) {
  const entry = hostWindows.get(id);
  if (
    !entry ||
    (!entry.record?.dev && !allowAll) ||
    !hctx.sharedHostWin ||
    hctx.sharedHostWin.isDestroyed()
  ) {
    return false;
  }
  hctx.sharedHostWin.webContents.openDevTools({ mode: 'detach' });
  return true;
}

function onThemeChange(payload) {
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'theme-changed', payload);
  }
  panelWindow.broadcastTheme(payload);
  atmosphere.onThemeChange(payload);
}

function scheduleVideoWatchPoll(delayMs = SPA_POLL_DELAY_MS) {
  if (!hasAnyVideoWatchers()) return;
  if (videoPollDebounceTimer) clearTimeout(videoPollDebounceTimer);
  videoPollDebounceTimer = setTimeout(() => {
    videoPollDebounceTimer = null;
    if (hasAnyVideoWatchers()) pollAllVideoWatchers().catch(() => {});
  }, delayMs);
  if (typeof videoPollDebounceTimer.unref === 'function') videoPollDebounceTimer.unref();
}

function scheduleSpaWatchersPoll(delayMs = SPA_POLL_DELAY_MS) {
  if (spaWatchersTimer) clearTimeout(spaWatchersTimer);
  spaWatchersTimer = setTimeout(() => {
    spaWatchersTimer = null;
    for (const entry of hostWindows.values()) {
      if (entry.active && entry.watchers.size > 0) pollWatchersFor(entry).catch(() => {});
    }
  }, delayMs);
  if (typeof spaWatchersTimer.unref === 'function') spaWatchersTimer.unref();
}

function onPlaybackChange({ skipVideoPoll = false, deferVideoPoll = false } = {}) {
  const wc = resolveTargetWebContents('active');
  const snapshot = {
    playing: Boolean(ctx.playing),
    muted: Boolean(wc && !wc.isDestroyed() && wc.isAudioMuted()),
    volume: Number(ctx.player?.volume ?? 1),
    speed: Number(ctx.player?.speed ?? 1),
    url: wc && !wc.isDestroyed() ? wc.getURL() : '',
  };
  const sig = JSON.stringify(snapshot);
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    if (!hasPermission(entry, 'playback')) continue;
    if (entry.lastPlaybackSig === sig) continue;
    entry.lastPlaybackSig = sig;
    send(entry, 'playback-changed', snapshot);
  }
  if (!skipVideoPoll && hasAnyVideoWatchers()) {
    if (deferVideoPoll) scheduleVideoWatchPoll(SPA_POLL_DELAY_MS);
    else pollAllVideoWatchers().catch(() => {});
  }
}

function onPageReady(info, targetWc) {
  const wc = targetWc && !targetWc.isDestroyed() ? targetWc : ctx.view?.webContents;
  const tabId = info?.tabId || tabIdForWebContents(wc) || 'feed';
  const payload = { ...(info || {}), tabId };
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    if (entry.cancelPendingPageReady && wc === ctx.view?.webContents) {
      const cancel = entry.cancelPendingPageReady;
      entry.cancelPendingPageReady = null;
      cancel();
    }
    if (wc) entry.injectedContentScripts.delete(wc);
    reapplyCssForWc(entry, wc, 'page').catch(() => {});
    applyContentScripts(entry, 'page', wc).catch(() => {});
    send(entry, 'page-ready', payload);
    if (entry.watchers.size > 0) pollWatchersFor(entry).catch(() => {});
  }
  if (hasAnyVideoWatchers()) pollAllVideoWatchers().catch(() => {});
  atmosphere.applyToView(wc);
  onAppStateChange();
}

async function onChatReady(wc = ctx.chatView?.webContents) {
  if (!hasCommittedPage(wc)) return;
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    entry.injectedContentScripts.delete(wc);
    await reapplyCssForWc(entry, wc, 'chat');
    applyContentScripts(entry, 'chat', wc).catch(() => {});
  }
  atmosphere.applyToChat(wc);
}

function onFrameReady(wc, frame) {
  if (!wc || wc.isDestroyed() || !frame || frame.isDestroyed?.()) return;
  const tabs = getTabsModule();
  const isPage = wc === ctx.view?.webContents || Boolean(tabs?.isTabContents?.(wc));
  const target = isPage ? 'page' : wc === ctx.chatView?.webContents ? 'chat' : '';
  if (!target) return;
  if (!framesOf(wc).includes(frame)) return;
  for (const entry of hostWindows.values()) {
    if (!entry.active || !hasPermission(entry, 'page:css')) continue;
    for (const [id, item] of entry.namedCss.entries()) {
      if (item.scopedWc && item.scopedWc !== wc) continue;
      const targets = normalizeCssTargets(item.targets);
      if (!targets.includes(target) || !targets.includes('frames')) continue;
      const script = frameCssScript(safeFrameStyleId(entry.id, id), item.css);
      frame.executeJavaScript(script, false).catch(() => {});
    }
  }
}

function onPageNavigate(info, targetWc) {
  const wc = targetWc && !targetWc.isDestroyed() ? targetWc : resolveTargetWebContents('active');
  const tabId = info?.tabId || tabIdForWebContents(wc) || 'feed';
  const payload = { ...(info || {}), tabId };
  const isSpa = Boolean(info?.spa);
  let hasWatchers = false;
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    if (isSpa && wc) {
      applyContentScripts(entry, 'page', wc, { isSpa: true }).catch(() => {});
    }
    send(entry, 'page-navigate', payload);
    if (entry.watchers.size > 0) {
      hasWatchers = true;
      if (!isSpa) pollWatchersFor(entry).catch(() => {});
    }
  }
  if (isSpa) {
    // При быстром листании ленты даём анимации скролла и первым кадрам видео
    // устояться, схлопывая опросы DOM/Fiber от свайпа и media-started-playing.
    if (hasWatchers) scheduleSpaWatchersPoll(SPA_POLL_DELAY_MS);
    if (hasAnyVideoWatchers()) scheduleVideoWatchPoll(SPA_POLL_DELAY_MS);
  } else if (hasAnyVideoWatchers()) {
    pollAllVideoWatchers().catch(() => {});
  }
  onAppStateChange();
}

function onTabsChange() {
  if (!hctx.initialized || hostWindows.size === 0) return;
  const tabs = getTabsModule();
  if (!tabs) return;
  const pub = tabs.getPublicState();
  const sig = JSON.stringify(pub);
  if (sig !== lastTabsSig) {
    lastTabsSig = sig;
    for (const entry of hostWindows.values()) {
      if (!entry.active) continue;
      send(entry, 'tabs-changed', pub);
    }
  }
  onAppStateChange();
}

function onAppStateChange() {
  if (!hctx.initialized || hostWindows.size === 0) return;
  const snapshot = buildAppStateSnapshot();
  const sig = JSON.stringify(snapshot);
  if (sig === lastAppStateSig) return;
  lastAppStateSig = sig;
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    send(entry, 'app-state-changed', snapshot);
  }
}

function runCommand(commandId, payload) {
  const match = /^plugin:([a-z0-9.-]+):(row:|toolbar:|widget:)?([a-zA-Z0-9._-]+)$/.exec(
    String(commandId || ''),
  );
  if (!match) return false;

  const entry = hostWindows.get(match[1]);
  if (!entry || !entry.active) return false;

  if (match[2] === 'row:') {
    if (!entry.panelRows.has(match[3])) return false;
    send(entry, 'panel-row', { id: match[3] });
    return true;
  }

  if (match[2] === 'toolbar:') {
    if (!entry.toolbarButtons.has(match[3])) return false;
    send(entry, 'toolbar', { id: match[3] });
    return true;
  }

  if (match[2] === 'widget:') {
    if (!entry.statusWidgets.has(match[3])) return false;
    send(entry, 'widget-click', { id: match[3] });
    return true;
  }

  if (!entry.commands.has(match[3])) return false;
  send(entry, 'command', { id: match[3], payload });
  return true;
}

function handleShortcut(input) {
  for (const entry of hostWindows.values()) {
    if (!entry.active || !hasPermission(entry, 'shortcuts')) continue;
    for (const shortcut of entry.shortcuts.values()) {
      if (!matchesInput(shortcut.parsed, input)) continue;
      send(entry, 'shortcut', { id: shortcut.id });
      return true;
    }
  }
  return false;
}

function contextMenuItems(context) {
  const safeContext = {
    linkURL: String(context?.linkURL || '').slice(0, 1000),
    selectionText: String(context?.selectionText || '').slice(0, 1000),
    isEditable: context?.isEditable === true,
    mediaType: String(context?.mediaType || '').slice(0, 40),
    srcURL: String(context?.srcURL || '').slice(0, 1000),
    pageURL: String(context?.pageURL || '').slice(0, 1000),
  };

  const items = [];
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    for (const item of entry.contextItems.values()) {
      if (items.length >= 12) return items;
      items.push({
        label: `${item.title} · ${entry.manifest.name}`,
        click: () => send(entry, 'context-menu', { id: item.id, context: safeContext }),
      });
    }
  }
  return items;
}

function getLogs(id, limit = 60) {
  const entry = hostWindows.get(id);
  const logs = entry ? entry.logs : state.get(id)?.lastLogs || [];
  return logs.slice(-Math.max(1, Math.min(120, limit))).map((item) => ({ ...item }));
}

function summaryRows() {
  const rows = [];
  const commands = [];
  const toolbarButtons = [];
  const statusWidgets = [];
  let hasOmniboxProviders = false;
  for (const entry of hostWindows.values()) {
    if (!entry.active) continue;
    if (entry.omniboxProviders?.size) hasOmniboxProviders = true;
    for (const row of entry.panelRows.values()) {
      rows.push({
        id: `plugin:${entry.id}:row:${row.id}`,
        label: row.label,
        description: row.description,
        badge: row.badge || '',
        pluginId: entry.id,
        pluginName: entry.manifest.name,
      });
    }
    for (const command of entry.commands.values()) {
      commands.push({
        id: `plugin:${entry.id}:${command.id}`,
        title: command.title,
        description: command.description,
        pluginId: entry.id,
        pluginName: entry.manifest.name,
      });
    }
    if (hasPermission(entry, 'ui:window')) {
      for (const btn of entry.toolbarButtons.values()) {
        toolbarButtons.push({
          id: `plugin:${entry.id}:toolbar:${btn.id}`,
          title: btn.title,
          iconType: btn.iconType,
          iconValue: btn.iconValue,
          badge: btn.badge || '',
          active: Boolean(btn.active),
          pluginId: entry.id,
          pluginName: entry.manifest.name,
        });
      }
      for (const w of entry.statusWidgets.values()) {
        statusWidgets.push({
          id: `plugin:${entry.id}:widget:${w.id}`,
          text: w.text,
          tooltip: w.tooltip,
          iconType: w.iconType,
          iconValue: w.iconValue,
          tone: w.tone,
          ...(typeof w.progress === 'number' ? { progress: w.progress } : {}),
          pluginId: entry.id,
          pluginName: entry.manifest.name,
        });
      }
    }
  }
  return { rows, commands, toolbarButtons, statusWidgets, hasOmniboxProviders };
}

function ensureSubscriptions() {
  if (!downloadsUnsub) {
    downloadsUnsub = downloads.onChange((item) => {
      for (const entry of hostWindows.values()) {
        if (!entry.active || !hasPermission(entry, 'downloads')) continue;
        send(entry, 'downloads-changed', { item });
      }
    });
  }
  if (!resourceUnsub) {
    resourceUnsub = pageNetwork.onResourceEvent((ses, item) => {
      const wc = ctx.view?.webContents;
      if (!wc || wc.isDestroyed() || wc.session !== ses) return;
      for (const entry of hostWindows.values()) {
        if (!entry.active || !hasPermission(entry, 'page:network')) continue;
        if (item.timestamp < (entry.resourceSince || 0)) continue;
        send(entry, 'page-resource', { item });
      }
    });
  }
}

module.exports = {
  load,
  unload,
  unloadAll,
  cancelDialog,
  openPluginDialog,
  markReady,
  queryOmnibox,
  selectOmnibox,
  getSeekMarkers,
  dispatchDeepLink,
  onLanguageChange,
  onChatStatusChange,
  onStreaksChange,
  getChatSlashCommands,
  invokeChatSlash,
  getAiTools,
  invokeAiTool,
  updateSettings,
  updatePermissions,
  updateSecrets,
  sendSettingAction,
  openDevTools,
  onThemeChange,
  onPlaybackChange,
  onPageReady,
  onChatReady,
  onFrameReady,
  onPageNavigate,
  onTabsChange,
  onAppStateChange,
  runCommand,
  handleShortcut,
  contextMenuItems,
  getLogs,
  summaryRows,
  ensureSubscriptions,
};
