'use strict';

const { app, ipcMain, globalShortcut, protocol } = require('electron');

// Тесты подменяют каталог профиля, чтобы не трогать реальную сессию и логин.
if (process.env.OCTO_USER_DATA) app.setPath('userData', process.env.OCTO_USER_DATA);
// Тесты не должны писать в настоящую папку «Загрузки».
if (process.env.OCTO_DOWNLOADS_DIR) app.setPath('downloads', process.env.OCTO_DOWNLOADS_DIR);

const logger = require('./logger');
logger.installGlobalErrorHandlers();

let earlyState = {};
try {
  earlyState = require('./store').readState() || {};
} catch {
  earlyState = {};
}

const isLowSpecStartup = earlyState.lowSpecMode === true;

/**
 * Аппаратный декодер на Linux — частая причина «звук идёт, картинка стоит»:
 * драйвер отдаёт звук, но перестаёт проводить кадры в композитор. Для клиента
 * ленты софт-декода 540p достаточно, поэтому по умолчанию выключаем
 * аппаратное декодирование на Linux. Вернуть можно OCTO_HW_VIDEO=1 или
 * переключателем в разделе «Плеер» (см. video-quality.js).
 */
if (process.platform === 'linux') {
  // Wayland ozone несовместим с Vulkan: GPU-процесс падает на старте
  // (child-process-gone launch-failed), и весь рендер/композитинг уходит
  // в программный путь — видео дергается при перелистывании. GL-on-Wayland
  // даёт живой GPU-процесс без аппаратного декодера видео.
  app.commandLine.appendSwitch('disable-vulkan');
  let hardwareVideo = process.env.OCTO_HW_VIDEO === '1';
  if (!hardwareVideo) {
    hardwareVideo = earlyState.hardwareVideo === true;
  }
  if (hardwareVideo) {
    // Без этих флагов Chromium на Linux часто не видит VA-API, а HEVC живёт
    // только в системном декодере. Флаги экспериментальные: включаются вместе
    // с настройкой и только после явного согласия пользователя.
    app.commandLine.appendSwitch(
      'enable-features',
      [
        'AcceleratedVideoDecodeLinuxGL',
        'VaapiVideoDecodeLinuxGL',
        'VaapiOnNvidiaGPUs',
        'VaapiIgnoreDriverChecks',
      ].join(','),
    );
  } else {
    app.commandLine.appendSwitch('disable-accelerated-video-decode');
    // На Linux софт-декодирование по умолчанию кладёт кадры в GPU-пул DMA-BUF/SharedImage,
    // из-за чего в сетках и модалках возможен возврат текстуры от предыдущего ролика.
    app.commandLine.appendSwitch('disable-gpu-memory-buffer-video-frames');
  }
}

// Фиксированный бюджет встроенного HTTP-кэша (128 МБ): видеопотоки отсекаются
// в web-cache.js через no-store, поэтому статика TikTok не вытесняется между запусками.
app.commandLine.appendSwitch('disk-cache-size', String(128 * 1024 * 1024));
app.commandLine.appendSwitch('js-flags', `--max-old-space-size=${isLowSpecStartup ? 768 : 1024}`);
app.commandLine.appendSwitch('renderer-process-limit', isLowSpecStartup ? '4' : '6');
const disabledFeatures = ['IsolateSandboxedIframes', 'BackForwardCache'];
if (isLowSpecStartup) disabledFeatures.push('SpareRendererForSitePerProcess');
app.commandLine.appendSwitch('disable-features', disabledFeatures.join(','));
// Фиксируем направление координат Chromium Views в LTR: оболочка приложения
// (левое меню, дроверы справа, контекстное меню) всегда позиционируется в
// физических координатах окна, а RTL-вёрстка арабского интерфейса задаётся через
// HTML dir="rtl". Без этого на ОС с RTL-локалью Chromium зеркалит X дочерних
// WebContentsView, перекрывая левое меню и оставляя пустую колонку справа.
app.commandLine.appendSwitch('force-ui-direction', 'ltr');

// При включённом обходе DPI/DoH или встроенном обходе (sing-box) отключаем QUIC/HTTP3,
// чтобы Chromium не пускал UDP-соединения в обход локального прокси-туннеля.
const bypassWanted =
  earlyState.dpiBypass === true ||
  earlyState.malwDns === true ||
  (typeof earlyState.dnsPreset === 'string' && earlyState.dnsPreset !== 'off') ||
  (earlyState.bypass && earlyState.bypass.mode && earlyState.bypass.mode !== 'off');
if (bypassWanted) app.commandLine.appendSwitch('disable-quic');

const { PRIVILEGED_SCHEMES } = require('./schemes');
const deepLinks = require('./deep-links');
const { externalHttpUrlFromArgv } = require('./deep-link-url');
const linkHandler = require('./link-handler');

function getLoadedModule(relPath) {
  try {
    return require.cache[require.resolve(relPath)]?.exports || null;
  } catch {
    return null;
  }
}

// Кастомные схемы (хосты плагинов, превью стикеров, медиа чата и оффлайн-плеер) должны быть
// объявлены одним вызовом до app.whenReady().
protocol.registerSchemesAsPrivileged(PRIVILEGED_SCHEMES);

const cliInstall = process.argv.includes('--install-appimage');
const cliUninstall = process.argv.includes('--uninstall-appimage');
const cliMode = cliInstall || cliUninstall;

if (!cliMode && !process.env.OCTO_E2E && linkHandler.dispatchEarlyFromArgv(process.argv)) {
  app.exit(0);
}

deepLinks.init();

function applyStartupActions(argv = process.argv, delayMs = 1200) {
  const args = Array.isArray(argv) ? argv : [];
  const run = (flag, command) => {
    if (!args.includes(flag)) return;
    setTimeout(() => {
      try {
        logger.info('app', 'startup action', { flag, command });
        require('./commands').handleCommand(command);
      } catch (err) {
        logger.warn('app', 'startup action failed', { flag, command, err: err?.message });
      }
    }, delayMs);
  };
  run('--pip', 'pip');
  run('--messages', 'chat');
  run('--mute', 'mute');
}

let mediaKeysFailed = false;
let safeModeNoticePending = false;

function registerMediaKeys() {
  if (process.env.OCTO_E2E) return;
  const { handleCommand } = require('./commands');
  const { isActive: mprisActive } = require('./mpris');
  const bind = (accelerator, command) => {
    try {
      if (globalShortcut.register(accelerator, () => handleCommand(command))) {
        logger.debug('shortcuts', 'media key registered', { accelerator, command });
        return;
      }
      mediaKeysFailed = true;
      logger.warn('shortcuts', 'media key is taken', { accelerator, command });
      console.warn('[octo] shortcut is taken:', accelerator);
    } catch (err) {
      // На Wayland глобальные клавиши могут требовать портал — не критично.
      mediaKeysFailed = true;
      logger.warn('shortcuts', 'media key failed', { accelerator, command, err: err?.message });
      console.warn('[octo] shortcut failed:', accelerator, err.message);
    }
  };
  bind('MediaPlayPause', 'togglePlayback');
  bind('MediaStop', 'pause');

  // MPRIS уже принимает next/previous по D-Bus. Если взять те же клавиши
  // глобально, на некоторых DE лента прыгала бы через видео.
  if (!mprisActive()) {
    bind('MediaNextTrack', 'feedNext');
    bind('MediaPreviousTrack', 'feedPrev');
  }
}

const gotLock = cliMode ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  logger.info('app', 'second instance exiting (lock held)');
  logger.flush();
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    logger.info('app', 'second-instance event');
    if (!deepLinks.queueFrom(argv)) {
      const extUrl = externalHttpUrlFromArgv(argv);
      if (extUrl && linkHandler.isAvailable()) {
        logger.info('links', 'forwarding external URL from second-instance', { url: extUrl });
        linkHandler.openInFallbackBrowser(extUrl);
        return;
      }
    }
    const { ctx } = require('./app-context');
    const existing = Boolean(ctx.win && !ctx.win.isDestroyed());
    if (existing) require('./tray').showWindow();
    else require('./window').createWindow();
    applyStartupActions(argv, existing ? 150 : 1200);
  });

  app.whenReady().then(async () => {
    logger.init();
    if (cliMode) {
      logger.info('app', 'app ready (cli)', {
        version: app.getVersion(),
        electron: process.versions.electron,
        platform: process.platform,
        arch: process.arch,
        cliInstall,
        cliUninstall,
      });
      const appimage = require('./appimage-install');
      const result = cliInstall ? appimage.install() : appimage.uninstall();
      if (result.ok) {
        logger.info('appimage', cliInstall ? 'installed' : 'uninstalled');
        console.log(
          `[octo] ${cliInstall ? 'installed' : 'uninstalled'}`,
          result.appImage || result.desktop || '',
        );
      } else {
        logger.error('appimage', 'integration failed', result.error);
        console.error('[octo] AppImage integration failed:', result.error);
      }
      logger.flush();
      app.quit();
      return;
    }

    const { ctx, pushState, setChromeHeight, toast } = require('./app-context');
    const { createWindow } = require('./window');
    const { installWebContentsGuards } = require('./hardening');
    const { initUpdates, initUpdateChannelState } = require('./updates');
    const appimage = require('./appimage-install');
    const ads = require('./ads');
    const tabs = require('./tabs');
    const region = require('./region');
    const bypassEngine = require('./bypass-engine');
    const welcome = require('./welcome');
    const cosmetics = require('./cosmetics');
    const stickers = require('./stickers');
    const chatBridge = require('./chat-bridge');
    const offlinePlayer = require('./offline-player');
    const i18n = require('./i18n');
    const session = require('./session');
    require('./ui-custom');
    const resilience = require('./resilience');
    const webCache = require('./web-cache');
    const videoQuality = require('./video-quality');

    logger.info('app', 'app ready', {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      packaged: app.isPackaged && !process.defaultApp,
      e2e: process.env.OCTO_E2E === '1',
      hwVideo: videoQuality.settingEnabled(),
    });

    resilience.init();
    webCache.init();
    initUpdateChannelState();
    safeModeNoticePending = resilience.isSafeMode();
    cosmetics.initThemeListener();
    app.setAppUserModelId('app.octo.tiktok');
    ctx.appimageInstalled = appimage.isInstalled();
    ads.sync();
    tabs.syncPrefs();
    i18n.sync();
    i18n.installIpc();
    region.sync();
    videoQuality.sync();
    region.installIpc();
    region.installLoginHandler();
    welcome.sync();
    bypassEngine.sync();

    const rebuildMenus = () => {
      require('./menu').buildAppMenu();
      require('./tray').refreshTrayMenu();
      require('./jump-list').install();
    };
    cosmetics.setOnChange(rebuildMenus);
    region.setOnChange(rebuildMenus);
    i18n.setOnChange(() => {
      rebuildMenus();
      session.applySpellChecker();
      require('./fullscreen-nav').syncLabels();
      if (cosmetics.isEnabled('feed-publish-date')) {
        cosmetics.applyRuleScript('feed-publish-date').catch(() => {});
      }
      const chatEnhancements = require('./chat-enhancements');
      chatEnhancements.apply(ctx.view?.webContents);
      chatEnhancements.apply(ctx.chatView?.webContents);
      getLoadedModule('./plugins')?.onLanguageChange?.();
    });

    // Встроенный обход (sing-box) и локальный обход DPI поднимаем параллельно показу окна,
    // а первую загрузку страницы страхует region.whenProxyReady() через setStartupTransport.
    if (bypassEngine.needsStartupRestore() || region.needsStartupDpi()) {
      const transportTask = (async () => {
        await bypassEngine.prepareOnStartup();
        await region.prepareDpi();
      })();
      region.setStartupTransport(transportTask);
      transportTask
        .then(() => {
          if (bypassEngine.isActive() || ctx.dpi.active) rebuildMenus();
        })
        .catch(() => {});
    }

    installWebContentsGuards();
    stickers.init();
    chatBridge.installProtocol();
    chatBridge.installIpc();
    require('./replies').installIpc();
    offlinePlayer.init();
    deepLinks.queueFrom(process.argv);

    // Регистрируем IPC-каналы до createWindow(), чтобы ранние события от renderer (octo:cmd, octo:ready) не терялись.
    const isMainWindowSender = (event) =>
      Boolean(ctx.win && !ctx.win.isDestroyed() && event?.sender === ctx.win.webContents);

    ipcMain.on('octo:cmd', (event, command, payload) => {
      if (!isMainWindowSender(event)) {
        logger.warn('ipc', 'ignored ipc from non-shell sender', { channel: 'octo:cmd' });
        return;
      }
      require('./commands').handleCommand(command, payload);
    });
    ipcMain.on('octo:ready', (event) => {
      if (!isMainWindowSender(event)) {
        logger.warn('ipc', 'ignored ipc from non-shell sender', { channel: 'octo:ready' });
        return;
      }
      logger.info('renderer', 'titlebar ready');
      pushState({ immediate: true });
      // Сообщаем один раз, что медиа-клавиши не достались (Wayland, заняты).
      if (mediaKeysFailed) {
        mediaKeysFailed = false;
        toast('Медиа-клавиши недоступны в этой среде');
      }
      if (safeModeNoticePending) {
        safeModeNoticePending = false;
        toast('Безопасный режим: плагины и свой код отключены');
      }
    });
    ipcMain.on('octo:chrome-height', (event, height) => {
      if (!isMainWindowSender(event)) {
        logger.warn('ipc', 'ignored ipc from non-shell sender', { channel: 'octo:chrome-height' });
        return;
      }
      setChromeHeight(height);
    });
    ipcMain.on('octo:find', (event, payload) => {
      if (!isMainWindowSender(event)) {
        logger.warn('ipc', 'ignored ipc from non-shell sender', { channel: 'octo:find' });
        return;
      }
      require('./find').handle(payload);
    });
    ipcMain.handle('octo:ai', (event, action, payload) => {
      if (!isMainWindowSender(event)) {
        logger.warn('ipc', 'ignored ipc from non-shell sender', { channel: 'octo:ai' });
        return { ok: false, error: 'Запрещённый источник IPC' };
      }
      return require('./ai-agent').handleIpc(action, payload);
    });
    ipcMain.on('octo:log', (event, entry) => {
      if (!isMainWindowSender(event)) {
        logger.warn('ipc', 'ignored ipc from non-shell sender', { channel: 'octo:log' });
        return;
      }
      if (!entry || typeof entry !== 'object') return;
      const level = String(entry.level || 'INFO').toUpperCase();
      const scope = `ui:${String(entry.scope || 'renderer').slice(0, 24)}`;
      const message = String(entry.message || '').slice(0, 500);
      if (!message) return;
      if (level === 'ERROR') logger.error(scope, message, entry.meta);
      else if (level === 'WARN') logger.warn(scope, message, entry.meta);
      else logger.info(scope, message, entry.meta);
    });

    createWindow();
    applyStartupActions(process.argv, 1200);
    deepLinks.setReady();

    // Пост-оконная инициализация: загружаем тяжёлые подсистемы после старта загрузки окна.
    const streaks = require('./streaks');
    const streakPets = require('./streak-pets');
    const badges = require('./badges');
    const { buildAppMenu } = require('./menu');
    const jumpList = require('./jump-list');
    const plugins = require('./plugins');
    const aiAgent = require('./ai-agent');
    const settingsTransfer = require('./settings-transfer');
    const privacy = require('./privacy');
    const { createTray, refreshTrayMenu, showWindow } = require('./tray');
    const autostart = require('./autostart');
    const { initMpris } = require('./mpris');

    streaks.init();
    streakPets.init();
    badges.init({
      onSynced: () => {
        if (cosmetics.isEnabled('user-badges')) {
          cosmetics.applyRuleScript('user-badges').catch(() => {});
          const chatWc = ctx.chatView?.webContents;
          if (chatWc && !chatWc.isDestroyed()) {
            cosmetics.applyRuleScript('user-badges', chatWc).catch(() => {});
          }
        }
      },
    });
    buildAppMenu();
    jumpList.install();
    plugins.init({ onChange: rebuildMenus, safeMode: resilience.isSafeMode() });
    aiAgent.sync();
    settingsTransfer.init({
      onChange: () => {
        rebuildMenus();
        session.applySpellChecker();
      },
    });
    privacy.init();

    ctx.trayActions = {
      mute: () => require('./commands').handleCommand('mute'),
      onTop: () => require('./commands').handleCommand('onTop'),
      pip: () => require('./commands').handleCommand('pip'),
      next: () => require('./commands').handleCommand('feedNext'),
      prev: () => require('./commands').handleCommand('feedPrev'),
      pipAuto: () => require('./commands').handleCommand('pipAuto'),
      pipAdaptive: () => require('./commands').handleCommand('pipAdaptive'),
      pipOnTop: () => require('./commands').handleCommand('pipOnTop'),
      pipBarToggle: () => require('./commands').handleCommand('pipBarToggle'),
      panel: () => require('./commands').handleCommand('panel'),
      home: () => require('./commands').handleCommand('home'),
      show: () => {
        if (!ctx.win || ctx.win.isDestroyed()) createWindow();
        else showWindow();
      },
      quit: () => {
        ctx.quitting = true;
        app.quit();
      },
    };
    createTray();
    refreshTrayMenu();

    try {
      ctx.autostart = autostart.isEnabled();
    } catch {
      ctx.autostart = false;
    }
    ctx.linkHandler = false;
    if (!process.env.OCTO_E2E) {
      linkHandler
        .isEnabledAsync()
        .then((enabled) => {
          const next = Boolean(enabled);
          if (ctx.linkHandler === next) return;
          ctx.linkHandler = next;
          pushState();
        })
        .catch(() => {});
    }

    initMpris();
    initUpdates();
    registerMediaKeys();

    app.on('activate', () => {
      logger.info('app', 'activate');
      if (!ctx.win || ctx.win.isDestroyed()) createWindow();
      else showWindow();
    });

    // После сбоя и перезапуска GPU-процесса активное видео может остаться с
    // пустой текстурой (чёрный экран): перерисовываем view и видеослой.
    app.on('child-process-gone', (_event, details) => {
      logger.error('app', 'child-process-gone', {
        type: details?.type,
        reason: details?.reason,
        exitCode: details?.exitCode,
        name: details?.name,
      });
      if (details?.type !== 'GPU') return;
      const wc = ctx.view?.webContents;
      if (wc && !wc.isDestroyed()) {
        try {
          wc.invalidate();
        } catch {
          /* view уже закрывается */
        }
      }
      setTimeout(() => require('./media').repaint(), 250);
    });
  });

  app.on('before-quit', () => {
    logger.info('app', 'before-quit');
    const appCtx = getLoadedModule('./app-context');
    if (appCtx?.ctx) appCtx.ctx.quitting = true;
    getLoadedModule('./web-cache')?.flushSync();
    logger.flush();
  });

  app.on('will-quit', () => {
    logger.info('app', 'will-quit');
    globalShortcut.unregisterAll();
    getLoadedModule('./badges')?.stopSync();
    getLoadedModule('./plugins')?.dispose();
    getLoadedModule('./mpris')?.stop();
    getLoadedModule('./gif')?.dispose();
    getLoadedModule('./attention')?.stop();
    getLoadedModule('./bypass-engine')?.stopProcess();
    getLoadedModule('./region')?.stopDpi();
    getLoadedModule('./web-cache')?.flushSync();
    getLoadedModule('./tray')?.destroyTray();
    logger.flush();
  });

  app.on('window-all-closed', () => {
    logger.info('app', 'window-all-closed', { platform: process.platform });
    if (process.platform !== 'darwin') app.quit();
  });
}
