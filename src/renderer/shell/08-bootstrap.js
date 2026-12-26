'use strict';

function panelStateSignature() {
  return JSON.stringify([
    state.zoom,
    state.backups,
    state.privacy,
    state.safeMode,
    state.eco,
    state.ecoOnBattery,
    state.onBattery,
    state.memoryGuard,
    state.lowSpecMode,
    state.reelVeil,
    state.smoothScroll,
    state.webCache,
    state.updateChannel,
    state.buildChannel,
    state.offline,
    state.muted,
    state.pip,
    state.pipAuto,
    state.pipAdaptive,
    state.pipOnTop,
    state.pipBarHidden,
    state.onTop,
    state.closeToTray,
    state.autostart,
    state.startInTray,
    state.adsSkip,
    state.adsInPip,
    state.adsSkipped,
    state.adJournal,
    state.chat?.dock,
    state.chat?.customUi,
    state.topbarHidden,
    state.feedTabs,
    state.tabs?.auto,
    state.library,
    state.customCode,
    state.focus,
    state.appimage,
    state.linkHandler,
    state.cosmetics,
    state.themeMode,
    state.themeDark,
    state.themeAmoled,
    state.themeRandomOnStart,
    state.themePalette,
    state.themeCustom,
    state.themeRainbow,
    state.profiles,
    state.plugins,
    state.downloads,
    state.downloadNaming,
    state.sleepTimerEnds,
    state.sleepTimerMinutes,
    state.sleepTimerMode,
    state.sleepTimerVideos,
    state.sleepTimerVideosLeft,
    state.sleepTimerFade,
    state.player,
    state.keymap,
    state.subtitles,
    state.videoDate,
    state.videoQuality,
    state.hardwareVideo,
    state.upscaleStatus,
    state.qr,
    state.notifications,
    state.replies,
    state.history,
    state.creatorNotes,
    state.stats,
    state.filters,
    state.region,
    state.regionCheck,
    state.regions?.length,
    state.regions?.[1]?.label,
    state.dnsPresets?.length,
    state.dpi,
    state.bypass,
    state.language,
    state.siteLanguage,
    state.languages?.length,
    state.siteLanguages?.length,
    state.audioDevices,
    state.feedKeys,
    state.idlePause,
    state.keepAwake,
    state.barOnly,
    state.uiScale,
    state.uiFont,
    state.gif,
    state.abLoop,
    state.streaks,
    state.aiAgent
      ? {
          enabled: state.aiAgent.enabled,
          provider: state.aiAgent.provider,
          protocol: state.aiAgent.protocol,
          baseUrl: state.aiAgent.baseUrl,
          model: state.aiAgent.model,
          confirmActions: state.aiAgent.confirmActions,
          useAppProxy: state.aiAgent.useAppProxy,
          hasApiKey: state.aiAgent.hasApiKey,
          apiKeyMask: state.aiAgent.apiKeyMask,
          testStatus: state.aiAgent.testStatus,
          modelsStatus: state.aiAgent.modelsStatus,
          modelsCount: state.aiAgent.models?.length,
        }
      : null,
  ]);
}

function renderPanelBody(open, justClosed) {
  const uiScalePercent = Math.min(
    175,
    Math.max(75, Math.round((Number(state.uiScale) || 1) * 100)),
  );
  if (!uiScaleDragging) {
    el.uiScaleRange.value = String(uiScalePercent);
    paintRange(el.uiScaleRange, el.uiScaleValue, uiScalePercent);
  }

  const zoomPercent = Math.min(300, Math.max(50, Math.round(Number(state.zoom) || 100)));
  if (!videoZoomDragging) {
    el.videoZoomRange.value = String(zoomPercent);
    paintRange(el.videoZoomRange, el.panelZoom, zoomPercent);
  }

  renderBackups(state.backups || {});
  renderPrivacy(state.privacy || {});
  renderResilience();

  setSwitch(el.rowMute, !state.muted);
  setSwitch(el.rowPip, state.pip);
  setSwitch(el.rowPipAuto, state.pipAuto);
  setSwitch(el.rowPipAdaptive, state.pipAdaptive);
  setSwitch(el.rowPipOnTop, state.pipOnTop !== false);
  setSwitch(el.rowPipBarHidden, Boolean(state.pipBarHidden));
  setSwitch(el.rowOnTop, state.onTop);
  setSwitch(el.rowTray, state.closeToTray);
  setSwitch(el.rowAutostart, state.autostart);
  setSwitch(el.rowStartTray, state.startInTray);
  setSwitch(el.rowAdSkip, state.adsSkip);
  setSwitch(el.rowFeedTabs, state.feedTabs !== false && state.tabs?.auto !== false);
  setSwitch(el.rowChatDock, (state.chat || {}).dock !== false);
  setSwitch(el.rowTopbarHidden, Boolean(state.topbarHidden));
  setSwitch(el.rowLibraryAuto, (state.library || {}).auto === true);

  setSwitch(el.rowCustom, (state.customCode || {}).enabled === true);

  const focus = state.focus || {};
  setSwitch(el.rowFocus, focus.enabled === true);
  if (document.activeElement !== el.focusMinutes) {
    el.focusMinutes.value = String(Number(focus.minutes) || 25);
  }
  if (document.activeElement !== el.focusBreak) {
    el.focusBreak.value = String(Number(focus.breakMinutes) || 5);
  }

  const appimage = state.appimage || { available: false, installed: false };
  el.rowInstallApp.hidden = !appimage.available;
  el.installAppLabel.textContent = appimage.installed
    ? 'Удалить из меню приложений'
    : 'Установить в приложения';

  const linkHandler = state.linkHandler || { available: false, enabled: false };
  el.rowLinkHandler.hidden = !linkHandler.available;
  el.linkHandlerNote.hidden = !linkHandler.available;
  setSwitch(el.rowLinkHandler, linkHandler.enabled);

  renderCosmetics(state.cosmetics);
  renderRainbowSettings();
  renderAiAgentSettings();
  renderThemePalettes(state.themeDark !== false);
  setSwitch(el.rowThemeAmoled, Boolean(state.themeAmoled));
  setSwitch(el.rowThemeRandomOnStart, Boolean(state.themeRandomOnStart));
  if (document.activeElement !== el.themeModeSelect && state.themeMode) {
    el.themeModeSelect.value = state.themeMode;
  }
  if (el.updateChannelSelect) {
    const channel = state.updateChannel === 'dev' ? 'dev' : 'stable';
    if (document.activeElement !== el.updateChannelSelect) {
      el.updateChannelSelect.value = channel;
    }
    if (el.updateChannelNote) {
      el.updateChannelNote.hidden = channel !== 'dev';
    }
  }
  renderProfiles();
  renderPlugins(state.plugins);
  renderDownloads(state.downloads);
  renderSleep();
  renderPlayer();
  renderKeymap();
  renderPicture();
  renderQr();
  renderNotifications();
  renderReplies();
  renderLibrary();
  renderHistory();
  renderCreatorNotes();
  renderStats();
  renderFiltersSettings();
  renderRegion();
  renderLanguages();
  if (open || !panelInitialized || justClosed) {
    panelInitialized = true;
    if (open || panelFilterDirty || justClosed) {
      panelFilterDirty = false;
      applyPanelFilter();
    }
  } else {
    panelFilterDirty = true;
  }
}

function renderPanel() {
  const open = Boolean(state.panel);
  const justClosed = !open && panelWasOpen;
  const justOpening = open && !panelWasOpen;
  el.panel.hidden = !open;
  el.btnPanel.classList.toggle('is-on', open);
  el.btnPanel.setAttribute('aria-pressed', String(open));

  // Закрытые настройки не хранят прошлый поиск и прокрутку: при следующем
  // открытии пользователь видит чистый первый раздел.
  if (justClosed) {
    if (typeof window.octoCloseSelectMenu === 'function') window.octoCloseSelectMenu();
    clearPanelSearch();
    panelCategory = $('settingsNav')?.querySelector('.panel-cat')?.dataset.cat || 'page';
    if (settingsContent) settingsContent.scrollTop = 0;
    const nav = $('settingsNav');
    if (nav) nav.scrollTop = 0;
    panelFilterDirty = true;
  }

  // Настройки закрыли во время захвата сочетания — отпускаем Esc обратно.
  if (!open && capturing) {
    capturing = null;
    api.cmd('keymapCapturing', false);
  }

  if (open && !panelWasOpen) {
    panelLastFocused = document.activeElement;
    if (!el.panel.contains(panelLastFocused)) {
      el.panelSearch.focus({ preventScroll: true });
    }
  }
  if (
    justClosed &&
    panelLastFocused &&
    panelLastFocused.isConnected &&
    typeof panelLastFocused.focus === 'function' &&
    !state.pluginsOpen &&
    !state.palette &&
    !state.welcome?.open &&
    !state.octoCrabPromo?.open
  ) {
    try {
      panelLastFocused.focus({ preventScroll: true });
    } catch {
      /* элемент уже недоступен */
    }
    panelLastFocused = null;
  } else if (!open) {
    panelLastFocused = null;
  }
  panelWasOpen = open;

  const verText = `v${state.version || '—'} · Electron ${api.ui.electron}`;
  if (el.panelVersion.textContent !== verText) {
    el.panelVersion.textContent = verText;
  }

  if (!open) {
    if (!panelInitialized || justClosed) {
      if (panelIdleTimer) {
        clearTimeout(panelIdleTimer);
        panelIdleTimer = null;
      }
      lastPanelBodySig = panelStateSignature();
      renderPanelBody(false, justClosed);
      return;
    }
    // Панель скрыта: не блокируем свайп синхронной перерисовкой 75 полей,
    // но с мягким дебаунсом синхронизируем DOM, если настройки реально изменились.
    if (!panelIdleTimer) {
      panelIdleTimer = setTimeout(() => {
        panelIdleTimer = null;
        if (state.panel) return;
        const sig = panelStateSignature();
        if (sig !== lastPanelBodySig) {
          lastPanelBodySig = sig;
          renderPanelBody(false, false);
        }
      }, 140);
    }
    return;
  }

  if (panelIdleTimer) {
    clearTimeout(panelIdleTimer);
    panelIdleTimer = null;
  }

  const sig = panelStateSignature();
  window.requestAnimationFrame(syncSettingsNavIndicator);
  if (sig !== lastPanelBodySig || !panelInitialized || justOpening || panelFilterDirty) {
    lastPanelBodySig = sig;
    renderPanelBody(true, justClosed);
  }
}

function renderPluginsPanel() {
  if (!el.pluginsPanel) return;
  const open = Boolean(state.pluginsOpen);
  el.pluginsPanel.hidden = !open;
  if (!open) {
    if (typeof window.octoCloseSelectMenu === 'function') window.octoCloseSelectMenu();
    const content = $('pluginsContent');
    if (content) content.scrollTop = 0;
    if (
      pluginsPanelWasOpen &&
      pluginsLastFocused &&
      pluginsLastFocused.isConnected &&
      typeof pluginsLastFocused.focus === 'function' &&
      !state.panel &&
      !state.palette &&
      !state.welcome?.open &&
      !state.octoCrabPromo?.open
    ) {
      try {
        pluginsLastFocused.focus({ preventScroll: true });
      } catch {
        /* элемент уже недоступен */
      }
    }
    pluginsLastFocused = null;
  } else if (!pluginsPanelWasOpen) {
    pluginsLastFocused = document.activeElement;
    if (!el.pluginsPanel.contains(pluginsLastFocused)) {
      const firstFocus = el.pluginsPanel.querySelector(
        '.plugin-row.is-selected .plugin-row-btn, .plugin-row-btn, [data-detail-tab], #btnInstallFile',
      );
      firstFocus?.focus({ preventScroll: true });
    }
  }
  pluginsPanelWasOpen = open;
}

function renderToastUi() {
  const pageTitleText = prettyTitle(state.title);
  const titleText =
    toastText ||
    (window.octoUiCustom
      ? window.octoUiCustom.getPageTitle('pagePill', pageTitleText, state.uiCustom)
      : pageTitleText);
  if (el.title.textContent !== titleText) el.title.textContent = titleText;

  const showLoading = Boolean(state.loading);
  el.pill.classList.toggle('is-loading', showLoading && !toastText);
  el.pill.classList.toggle('is-toast', Boolean(toastText));
  el.progress.classList.toggle('is-loading', showLoading);
  progressCtrl?.set({ active: showLoading && !state.download });

  const pipTitleText =
    toastText ||
    (window.octoUiCustom
      ? window.octoUiCustom.getPageTitle('pipbar', pageTitleText, state.uiCustom)
      : pageTitleText);
  if (el.pipTitle.textContent !== pipTitleText) el.pipTitle.textContent = pipTitleText;
  el.pipTitle.classList.toggle('is-toast', Boolean(toastText));
}

function render() {
  const lowSpec = Boolean(state.lowSpecMode);
  const nextLowSpec = lowSpec ? 'true' : 'false';
  if (document.documentElement.dataset.lowSpec !== nextLowSpec) {
    document.documentElement.dataset.lowSpec = nextLowSpec;
  }
  applyUiFontCss(state.uiFont || { preset: 'onest', family: '', fileName: '' });

  const isDark = state.themeDark !== false;
  const isAmoled = isDark && Boolean(state.themeAmoled);
  const rainbowRule = Array.isArray(state.cosmetics)
    ? state.cosmetics.find((item) => item.id === 'rainbow-theme')
    : null;
  const isRainbow = Boolean(rainbowRule && rainbowRule.enabled);
  const activePaletteId = state.themePalette || 'octo-lavender';
  const paletteObj = Array.isArray(api.themePalettes)
    ? api.themePalettes.find((item) => item.id === activePaletteId)
    : null;
  const tokens = paletteObj
    ? isDark
      ? isAmoled
        ? paletteObj.amoled || paletteObj.dark
        : paletteObj.dark
      : paletteObj.light
    : state.themeTokens;
  if (window.octoTheme && tokens) {
    window.octoTheme.apply({
      dark: isDark,
      amoled: isAmoled,
      lowSpec,
      palette: activePaletteId,
      rainbow: isRainbow,
      rainbowConfig: currentRainbowDraft(),
      rainbowTokens: state.themeRainbowTokens || null,
      tokens,
    });
  } else {
    const nextTheme = isDark ? 'dark' : 'light';
    const nextAmoled = isAmoled ? 'true' : 'false';
    const nextRainbow = isRainbow ? 'true' : 'false';
    if (document.documentElement.dataset.theme !== nextTheme) {
      document.documentElement.dataset.theme = nextTheme;
    }
    if (document.documentElement.dataset.amoled !== nextAmoled) {
      document.documentElement.dataset.amoled = nextAmoled;
    }
    if (document.documentElement.dataset.rainbow !== nextRainbow) {
      document.documentElement.dataset.rainbow = nextRainbow;
    }
  }

  el.back.disabled = !state.canGoBack;
  el.forward.disabled = !state.canGoForward;

  el.pip.classList.toggle('is-on', Boolean(state.pip));
  el.pip.setAttribute('aria-pressed', String(Boolean(state.pip)));
  const chatOpen = Boolean(state.chat && state.chat.open);
  el.chat.classList.toggle('is-on', chatOpen);
  el.chat.setAttribute('aria-pressed', String(chatOpen));
  el.mute.classList.toggle('is-on', state.muted);
  el.mute.setAttribute('aria-pressed', String(state.muted));
  el.top.classList.toggle('is-on', state.onTop);
  el.top.setAttribute('aria-pressed', String(state.onTop));

  renderToastUi();

  document.body.classList.toggle('is-muted', state.muted);
  document.body.classList.toggle('is-maximized', state.maximized);
  document.body.classList.toggle('is-ambient', Boolean(state.ambient));

  // Режим PiP: обычная полоса уступает место компактному мини-плееру.
  const pip = Boolean(state.pip);
  const pipBarVisible = pip && (!state.pipBarHidden || Boolean(state.pipBarPeeking));
  document.body.classList.toggle('is-pip', pip);
  document.body.classList.toggle('is-pip-bar-hidden', pip && !pipBarVisible);
  document.body.classList.toggle(
    'is-pip-peeking',
    pip && Boolean(state.pipBarHidden) && Boolean(state.pipBarPeeking),
  );
  el.titlebar.hidden = pip || Boolean(state.topbarHidden);
  el.pipbar.hidden = !pipBarVisible;
  el.titlebar.classList.toggle('is-hidden', state.chromeHidden && !pip);
  el.pipPlay.classList.toggle('is-playing', Boolean(state.playing));
  el.pipPlay.title = state.playing ? 'Пауза' : 'Играть';
  el.pipPlay.setAttribute('aria-label', state.playing ? 'Пауза' : 'Играть');
  el.pipAuto.classList.toggle('is-on', Boolean(state.pipAuto));
  el.pipAuto.setAttribute('aria-pressed', String(Boolean(state.pipAuto)));
  el.pipAdaptive.classList.toggle('is-on', Boolean(state.pipAdaptive));
  el.pipAdaptive.setAttribute('aria-pressed', String(Boolean(state.pipAdaptive)));
  if (el.pipTop) {
    const pipOnTop = state.pipOnTop !== false;
    el.pipTop.classList.toggle('is-on', pipOnTop);
    el.pipTop.setAttribute('aria-pressed', String(pipOnTop));
  }
  if (el.pipHideBar) {
    const barHidden = Boolean(state.pipBarHidden);
    el.pipHideBar.classList.toggle('is-on', barHidden);
    el.pipHideBar.setAttribute('aria-pressed', String(barHidden));
    el.pipHideBar.title = barHidden ? 'Показать полосу PiP (F9)' : 'Скрыть полосу PiP (F9)';
    el.pipHideBar.setAttribute(
      'aria-label',
      barHidden ? 'Показать полосу PiP' : 'Скрыть полосу PiP',
    );
  }
  renderPipProgress();
  renderBar();
  renderTabs();
  renderSideNav();
  renderChatHandle();

  el.max.title = state.maximized ? 'Восстановить' : 'Развернуть';
  el.max.setAttribute('aria-label', state.maximized ? 'Восстановить' : 'Развернуть');

  renderUnread();
  renderFind();
  renderDownload();
  el.offlineScreen.hidden = state.offline !== true;
  renderLoadingScreen();
  renderPanel();
  renderPluginsPanel();
  renderPopovers();
  renderAiAgent();
  renderStickerPicker(state.stickers);
  renderActivePlugins(state.plugins);
  renderPluginStatusWidgets(state.plugins);
  renderPluginToolbar(state.plugins);
  renderPalette();
  window.octoUiCustom?.renderTopbarButtons?.(state.topbarButtons, state.uiCustom, state);
  window.octoUiCustom?.apply(state.uiCustom);
  if (state.panel) {
    window.octoUiCustom?.renderEditor(state.uiCustom, state.topbarButtons, state);
  }
  syncSleepTimerLoop();
}

function showToast(text) {
  toastText = text;
  renderToastUi();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastText = '';
    renderToastUi();
  }, 1900);
}

function apply(next) {
  const { toast, pipStatus, ...rest } = next;
  Object.assign(state, rest);
  if (toast) {
    showToast(toast.text);
    return;
  }
  if (pipStatus) {
    Object.assign(state, pipStatus);
    el.pipPlay.classList.toggle('is-playing', Boolean(state.playing));
    el.pipPlay.title = state.playing ? 'Пауза' : 'Играть';
    el.pipPlay.setAttribute('aria-label', state.playing ? 'Пауза' : 'Играть');
    renderPipProgress();
    return;
  }
  render();
}

// Обратный отсчёт таймера сна: тикаем только когда панель открыта и таймер активен.
let sleepUiTimer = null;

function syncSleepTimerLoop() {
  const needed = Boolean(state.panel && Number(state.sleepTimerEnds) > 0);
  if (needed && !sleepUiTimer) {
    sleepUiTimer = setInterval(() => {
      if (state.panel && Number(state.sleepTimerEnds) > 0) renderSleep();
      else syncSleepTimerLoop();
    }, 1000);
  } else if (!needed && sleepUiTimer) {
    clearInterval(sleepUiTimer);
    sleepUiTimer = null;
  }
}

buildPanelNav();
buildSettingsLayout();

// Свой CSS/JS в pushState не ездит: забираем один раз при запуске.
const storedCustomCode = api.customCode ? api.customCode() : null;
if (storedCustomCode) {
  el.customCss.value = storedCustomCode.css || '';
  el.customJs.value = storedCustomCode.js || '';
}

api.onState(apply);
api.onI18n?.(() => {
  if (state.panel) applyPanelFilter();
});
api.onUiCustom?.((nextCustom) => {
  if (!nextCustom || typeof nextCustom !== 'object') return;
  state.uiCustom = nextCustom;
  window.octoUiCustom?.apply(state.uiCustom);
  if (state.panel) {
    window.octoUiCustom?.renderEditor(state.uiCustom, state.topbarButtons, state);
  }
});

api.ready();
render();
syncChromeHeight();

(() => {
  const root = document.getElementById('pluginDialog');
  if (!root || !api.onPluginDialog) return;

  const backdrop = document.getElementById('pluginDialogBackdrop');
  const sourceEl = document.getElementById('pluginDialogSource');
  const titleEl = document.getElementById('pluginDialogTitle');
  const messageEl = document.getElementById('pluginDialogMessage');
  const inputEl = document.getElementById('pluginDialogInput');
  const listEl = document.getElementById('pluginDialogList');
  const cancelBtn = document.getElementById('pluginDialogCancel');
  const confirmBtn = document.getElementById('pluginDialogConfirm');

  let current = null;
  let filtered = [];
  let activeIndex = 0;
  let lastFocused = null;

  function restoreFocus() {
    if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === 'function') {
      try {
        lastFocused.focus({ preventScroll: true });
      } catch {
        /* элемент уже недоступен */
      }
    }
    lastFocused = null;
  }

  function closeDialog(cancelled, value = null) {
    if (!current) return;
    const token = current.token;
    current = null;
    root.hidden = true;
    inputEl.value = '';
    listEl.replaceChildren();
    restoreFocus();
    api.replyPluginDialog({ token, cancelled, value });
  }

  function renderPickList() {
    listEl.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'palette-empty';
      empty.textContent = 'Ничего не найдено';
      listEl.append(empty);
      return;
    }
    filtered.forEach((item, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `palette-item${index === activeIndex ? ' is-active' : ''}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(index === activeIndex));
      btn.dataset.value = item.value;

      const label = document.createElement('span');
      label.textContent = item.label;
      btn.append(label);

      if (item.description) {
        const meta = document.createElement('span');
        meta.className = 'plugin-dialog-item-meta';
        meta.textContent = item.description;
        btn.append(meta);
      }

      btn.addEventListener('click', () => closeDialog(false, item.value));
      listEl.append(btn);
    });
  }

  function filterPick() {
    if (!current || current.kind !== 'pick') return;
    const query = inputEl.value.trim().toLowerCase();
    filtered = query
      ? current.items.filter(
          (item) =>
            item.label.toLowerCase().includes(query) ||
            item.description.toLowerCase().includes(query),
        )
      : current.items;
    activeIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1));
    renderPickList();
  }

  api.onPluginDialog((payload) => {
    if (!payload || typeof payload !== 'object') return;
    if (payload.action === 'close') {
      current = null;
      root.hidden = true;
      restoreFocus();
      return;
    }
    if (payload.action !== 'open') return;

    if (!current) lastFocused = document.activeElement;
    current = payload;
    if (payload.pluginName) sourceEl.setAttribute('data-i18n-skip', '');
    else sourceEl.removeAttribute('data-i18n-skip');
    sourceEl.textContent = payload.pluginName || tr('Плагин');
    titleEl.textContent = payload.title || '';
    messageEl.textContent = payload.message || '';
    messageEl.hidden = !payload.message;

    if (payload.kind === 'confirm') {
      inputEl.hidden = true;
      listEl.hidden = true;
      confirmBtn.hidden = false;
      confirmBtn.textContent = payload.confirmText || 'Подтвердить';
      cancelBtn.textContent = payload.cancelText || 'Отмена';
      root.hidden = false;
      confirmBtn.focus();
    } else if (payload.kind === 'prompt') {
      listEl.hidden = true;
      inputEl.hidden = false;
      inputEl.placeholder = payload.placeholder || '';
      inputEl.value = payload.defaultValue || '';
      confirmBtn.hidden = false;
      confirmBtn.textContent = payload.confirmText || 'Готово';
      cancelBtn.textContent = payload.cancelText || 'Отмена';
      root.hidden = false;
      inputEl.focus();
      inputEl.select();
    } else if (payload.kind === 'pick') {
      inputEl.hidden = false;
      inputEl.placeholder = payload.placeholder || 'Поиск…';
      inputEl.value = '';
      listEl.hidden = false;
      confirmBtn.hidden = true;
      cancelBtn.textContent = 'Отмена';
      filtered = Array.isArray(payload.items) ? payload.items : [];
      activeIndex = 0;
      renderPickList();
      root.hidden = false;
      inputEl.focus();
    }
  });

  backdrop.addEventListener('click', () => closeDialog(true));
  cancelBtn.addEventListener('click', () => closeDialog(true));
  confirmBtn.addEventListener('click', () => {
    if (!current) return;
    if (current.kind === 'confirm') closeDialog(false, true);
    else if (current.kind === 'prompt') closeDialog(false, inputEl.value);
  });

  inputEl.addEventListener('input', () => {
    if (current?.kind === 'pick') filterPick();
  });

  inputEl.addEventListener('keydown', (event) => {
    if (!current) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeDialog(true);
      return;
    }
    if (current.kind === 'prompt' && event.key === 'Enter') {
      event.preventDefault();
      closeDialog(false, inputEl.value);
      return;
    }
    if (current.kind === 'pick') {
      if (event.key === 'ArrowDown' && filtered.length) {
        event.preventDefault();
        activeIndex = (activeIndex + 1) % filtered.length;
        renderPickList();
      } else if (event.key === 'ArrowUp' && filtered.length) {
        event.preventDefault();
        activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
        renderPickList();
      } else if (event.key === 'Enter' && filtered[activeIndex]) {
        event.preventDefault();
        closeDialog(false, filtered[activeIndex].value);
      }
    }
  });
})();

/** Мягкий тактильный отклик MD3 Expressive из точки нажатия. */
(() => {
  const RIPPLE_SELECTOR =
    '.icon-btn, .settings-btn, .panel-cat-head, .app-sidenav-item, .app-sidenav-toggle, ' +
    '.settings-content button.panel-row, .stepper-btn, .timer-btn, .speed-btn, .panel-close, ' +
    '.plugins-btn, .primary, .ghost, .danger, .plugins-nav-link';
  const motionReduce =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || motionReduce?.matches) return;
      const target =
        event.target && typeof event.target.closest === 'function'
          ? event.target.closest(RIPPLE_SELECTOR)
          : null;
      if (!target || target.disabled) return;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const rx = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
      const ry = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
      const diameter = Math.ceil(Math.hypot(rect.width, rect.height) * 2);
      target.style.setProperty('--octo-rx', `${rx.toFixed(1)}px`);
      target.style.setProperty('--octo-ry', `${ry.toFixed(1)}px`);
      target.style.setProperty('--octo-rd', `${diameter}px`);
      target.classList.remove('is-rippling');
      void target.offsetWidth;
      target.classList.add('is-rippling');
      clearTimeout(target._octoRippleTimer);
      target._octoRippleTimer = setTimeout(() => {
        target.classList.remove('is-rippling');
      }, 460);
    },
    { passive: true },
  );
})();
