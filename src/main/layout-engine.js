'use strict';

const logger = require('./logger');
const {
  PLUGINS_DRAWER_W,
  AGENT_DRAWER_W,
  AGENT_DRAWER_WIDE_W,
  SIDENAV_W,
  SIDENAV_COLLAPSED_W,
  CHAT_HANDLE_W,
} = require('./shared');

function createLayoutEngine(ctx) {
  // Минимальная ширина ленты, которую чат оставляет при доке. Панель чата не
  // должна поджимать ленту до нечитаемой полоски.
  const CHAT_FEED_MIN = 320;

  /** Видно ли кастомное левое меню навигации в текущем режиме окна. */
  function isSideNavVisible() {
    return (
      !ctx.htmlFullscreen &&
      !ctx.ambient &&
      !ctx.pipActive &&
      !ctx.barOnly &&
      !ctx.offline &&
      !ctx.welcome.open
    );
  }

  let layoutTimer = null;
  let lastViewBounds = null;
  let viewBoundsAnim = null;
  let lastLayoutWindowSize = null;
  let chatOpenAnim = null;
  let prevCustomChatVisible = false;

  /** Фактическая ширина кастомного левого меню в DIP. */
  function sideNavWidth(knownWinWidth) {
    if (!isSideNavVisible()) return 0;
    const winWidth =
      knownWinWidth !== undefined
        ? knownWinWidth
        : ctx.win && !ctx.win.isDestroyed()
          ? ctx.win.getContentSize()[0]
          : 1280;
    const scale = ctx.uiScale || 1;
    const css = ctx.sideNavCollapsed || winWidth / scale < 1100 ? SIDENAV_COLLAPSED_W : SIDENAV_W;
    return Math.round(css * scale);
  }

  /** Фактическая ширина правой быстрой панели (плагинов или ИИ-агента) в DIP. */
  function pluginsDrawerWidth(knownWinWidth) {
    const isDrawer = ctx.popover === 'plugins' || ctx.popover === 'agent';
    if (
      !isDrawer ||
      ctx.htmlFullscreen ||
      ctx.ambient ||
      ctx.pipActive ||
      ctx.barOnly ||
      ctx.offline ||
      ctx.welcome.open ||
      ctx.paletteOpen ||
      ctx.panelOpen ||
      ctx.pluginsOpen ||
      ctx.pluginDialogOpen ||
      ctx.appDialogOpen ||
      ctx.octoCrabPromo.open
    ) {
      return 0;
    }
    const winWidth =
      knownWinWidth !== undefined
        ? knownWinWidth
        : ctx.win && !ctx.win.isDestroyed()
          ? ctx.win.getContentSize()[0]
          : 1280;
    const isWideAgent = ctx.popover === 'agent' && Boolean(ctx.aiAgent?.wideDrawer);
    const baseWidth =
      ctx.popover === 'agent'
        ? isWideAgent
          ? AGENT_DRAWER_WIDE_W
          : AGENT_DRAWER_W
        : PLUGINS_DRAWER_W;
    const maxRatio = isWideAgent ? 0.56 : 0.45;
    return Math.min(
      Math.round(baseWidth * (ctx.uiScale || 1)),
      Math.max(0, Math.round(winWidth * maxRatio)),
    );
  }

  /** Ширина, доступная сайту и док-панели чата. */
  function contentWidth() {
    if (!ctx.win || ctx.win.isDestroyed()) return 0;
    const [width] = ctx.win.getContentSize();
    return Math.max(0, width - sideNavWidth(width) - pluginsDrawerWidth(width));
  }

  /**
   * Предел ширины чата. В доке оставляем ленте минимум, поверх ленты — ничего:
   * перекрытой ленте место не нужно, и чат может занять всё окно.
   */
  function chatWidthLimit(available = contentWidth()) {
    const spare = ctx.chatDock === false || ctx.chatFull ? 0 : CHAT_FEED_MIN;
    return Math.max(200, available - spare);
  }

  let viewHidden = false;
  let lastViewVisible = null;
  const fullChatAudioSaved = new Map();
  const chatEmulationState = new WeakMap();

  /**
   * Держит десктопный viewport для скрытого движка `chatView` в режиме кастомного
   * чата, чтобы TikTok не прятал список переписок в узкой 420px-панели.
   */
  function syncChatEngineViewport(chat, { emulate = false, height = 900, force = false } = {}) {
    const wc = chat?.webContents;
    if (!wc || wc.isDestroyed()) return;
    const targetH = Math.max(900, Math.round(Number(height) || 900));
    const targetW = 1040;
    const prev = chatEmulationState.get(wc);
    if (emulate) {
      if (!force && prev && prev.emulate && prev.width === targetW && prev.height === targetH) {
        return;
      }
      try {
        if (typeof wc.enableDeviceEmulation === 'function') {
          wc.enableDeviceEmulation({
            screenPosition: 'desktop',
            screenSize: { width: targetW, height: targetH },
            viewPosition: { x: 0, y: 0 },
            deviceScaleFactor: 0,
            viewSize: { width: targetW, height: targetH },
            scale: 1,
          });
          chatEmulationState.set(wc, { emulate: true, width: targetW, height: targetH });
          logger.debug('chat', 'engine viewport emulation enabled', {
            width: targetW,
            height: targetH,
          });
        }
      } catch (err) {
        logger.warn('chat', 'enableDeviceEmulation failed', {
          err: String(err?.message || err).slice(0, 120),
        });
      }
    } else if (force || (prev && prev.emulate)) {
      try {
        if (typeof wc.disableDeviceEmulation === 'function') {
          wc.disableDeviceEmulation();
        }
        chatEmulationState.delete(wc);
        if (prev && prev.emulate) {
          logger.debug('chat', 'engine viewport emulation disabled');
        }
      } catch {
        /* webContents закрывается */
      }
    }
  }

  function getTabs() {
    try {
      return require('./tabs');
    } catch {
      return null;
    }
  }

  /** Активный view контента: вкладка (если открыта и выбрана) или основная лента. */
  function activeView() {
    const tabs = getTabs();
    if (tabs && !tabs.isFeedActive()) {
      const tabView = tabs.activeView();
      if (tabView) return tabView;
    }
    return ctx.view || null;
  }

  /** Активный webContents контента: вкладка или основная лента. */
  function activeContents() {
    const view = activeView();
    const wc = view?.webContents;
    return wc && !wc.isDestroyed() ? wc : null;
  }

  /** Показать view только когда нет оверлеев (настройки, палитра, мастер, экран ошибки). */
  function syncViewVisibility() {
    if (!ctx.view || typeof ctx.view.setVisible !== 'function') return;
    if (ctx.view.webContents && ctx.view.webContents.isDestroyed()) return;
    const tabs = getTabs();
    const activeTab = tabs ? tabs.activeTab() : null;
    const feedActive = !activeTab;
    const overlayHidden =
      ctx.paletteOpen ||
      ctx.panelOpen ||
      ctx.pluginsOpen ||
      ctx.pluginDialogOpen ||
      ctx.appDialogOpen ||
      ctx.barOnly ||
      ctx.welcome.open ||
      ctx.octoCrabPromo.open;
    // Полноэкранный Octo-чат занимает всю область контента: ленту и вкладки прячем.
    const chatFullHidden = Boolean(ctx.chatOpen && ctx.chatFull && ctx.chatCustomUi !== false);
    const visible = !ctx.offline && !ctx.viewLoading && !overlayHidden && !chatFullHidden;
    const feedVisible = feedActive && visible;
    const tabVisible = !feedActive && !overlayHidden && !chatFullHidden;
    if (lastViewVisible !== (feedActive ? feedVisible : tabVisible)) {
      lastViewVisible = feedActive ? feedVisible : tabVisible;
      logger.debug('view', 'visibility changed', {
        visible: lastViewVisible,
        feedActive,
        offline: ctx.offline,
        loading: ctx.viewLoading,
        panel: ctx.panelOpen,
        plugins: ctx.pluginsOpen,
        palette: ctx.paletteOpen,
        welcome: ctx.welcome.open,
        barOnly: ctx.barOnly,
      });
    }
    try {
      ctx.view.setVisible(feedVisible);
      if (tabs) {
        for (const tabView of tabs.allViews()) {
          if (!tabView || tabView.webContents?.isDestroyed()) continue;
          tabView.setVisible(tabVisible && tabView === activeTab?.view);
        }
      }
      // Полноэкранный чат: ленту и вкладку глушим (запоминая прежний mute), а не просто прячем.
      const audioTargets = [];
      if (ctx.view?.webContents && !ctx.view.webContents.isDestroyed()) {
        audioTargets.push(ctx.view.webContents);
      }
      if (activeTab?.view?.webContents && !activeTab.view.webContents.isDestroyed()) {
        audioTargets.push(activeTab.view.webContents);
      }
      if (chatFullHidden) {
        for (const wc of audioTargets) {
          if (!fullChatAudioSaved.has(wc)) {
            try {
              fullChatAudioSaved.set(wc, wc.isAudioMuted());
            } catch {
              fullChatAudioSaved.set(wc, false);
            }
          }
          try {
            wc.setAudioMuted(true);
          } catch {
            /* view уже закрывается */
          }
        }
      } else if (fullChatAudioSaved.size) {
        for (const [wc, wasMuted] of fullChatAudioSaved) {
          try {
            if (!wc.isDestroyed()) wc.setAudioMuted(Boolean(wasMuted));
          } catch {
            /* view уже закрывается */
          }
        }
        fullChatAudioSaved.clear();
      }
      const targetVisible = feedActive ? feedVisible : tabVisible;
      const targetView = feedActive ? ctx.view : activeTab?.view;
      if (targetVisible && viewHidden) {
        viewHidden = false;
        targetView?.webContents?.invalidate?.();
        try {
          require('./media').repaint();
        } catch {
          /* view ещё не готов */
        }
      } else if (!targetVisible) {
        viewHidden = true;
      }
    } catch {
      /* view уже закрывается */
    }
  }

  const VIEW_BOUNDS_ANIM_MS = 420;
  const VIEW_BOUNDS_ANIM_MIN_SHIFT = 80;

  function sameViewBounds(a, b) {
    return Boolean(
      a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height,
    );
  }

  function applyViewBounds(bounds) {
    if (!ctx.view || (ctx.view.webContents && ctx.view.webContents.isDestroyed())) return;
    try {
      ctx.view.setBounds(bounds);
    } catch {
      /* view уже закрывается */
    }
    let activeTabView = null;
    try {
      const tabs = getTabs();
      activeTabView = tabs && !tabs.isFeedActive() ? tabs.activeView() : null;
      if (activeTabView && !activeTabView.webContents.isDestroyed()) {
        activeTabView.setBounds(bounds);
      }
    } catch {
      /* view уже закрывается */
    }
    lastViewBounds = { win: ctx.win, view: ctx.view, activeTabView, ...bounds };
  }

  function contentBounds() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    try {
      const [width, height] = ctx.win.getContentSize();
      const top = ctx.htmlFullscreen || ctx.ambient ? 0 : ctx.chromeHeight;
      const sideW = sideNavWidth(width);
      const rightW = pluginsDrawerWidth(width);
      const available = Math.max(0, width - sideW - rightW);
      const overlayBlocked =
        ctx.htmlFullscreen ||
        ctx.ambient ||
        ctx.pipActive ||
        ctx.paletteOpen ||
        ctx.panelOpen ||
        ctx.pluginsOpen ||
        ctx.pluginDialogOpen ||
        ctx.appDialogOpen ||
        ctx.barOnly ||
        ctx.welcome.open ||
        ctx.octoCrabPromo.open;
      const useCustomChat = ctx.chatCustomUi !== false;
      const activeChatAlive = useCustomChat
        ? Boolean(ctx.customChatView && !ctx.customChatView.webContents?.isDestroyed())
        : Boolean(ctx.chatView && !ctx.chatView.webContents?.isDestroyed());
      const chatVisible = activeChatAlive && ctx.chatOpen && !overlayBlocked;
      const chatWidth = Math.min(ctx.chatWidth, chatWidthLimit(available));
      const chatFull = chatVisible && ctx.chatFull === true;
      const docked = chatVisible && !chatFull && ctx.chatDock !== false;
      const baseContentX = sideW + (docked ? chatWidth + CHAT_HANDLE_W : 0);
      const baseContentW = chatFull
        ? 0
        : Math.max(0, available - (docked ? chatWidth + CHAT_HANDLE_W : 0));
      const contentH = Math.max(0, height - top);
      const sb = ctx.pluginSidebar;
      const sbAlive = Boolean(sb && sb.view && !sb.view.webContents?.isDestroyed());
      const sbOverlayHidden =
        overlayBlocked ||
        (sb?.side !== 'left' && (ctx.popover === 'plugins' || ctx.popover === 'agent'));
      const sbVisible = sbAlive && !sbOverlayHidden && !chatFull;
      const sbWidth = sbVisible
        ? Math.min(sb.width, Math.max(220, Math.round(baseContentW * 0.45)))
        : 0;
      return {
        x: baseContentX + (sbVisible && sb.side === 'left' ? sbWidth : 0),
        y: top,
        width: Math.max(0, baseContentW - sbWidth),
        height: contentH,
      };
    } catch {
      return null;
    }
  }

  function stopViewBoundsAnim() {
    if (!viewBoundsAnim) return;
    const anim = viewBoundsAnim;
    viewBoundsAnim = null;
    if (anim.timer) clearInterval(anim.timer);
  }

  /** Плавно довезти плеер (ленту/вкладку) до новых границ вместо мгновенного прыжка. */
  function animateViewBounds(to) {
    if (!lastViewBounds) {
      applyViewBounds(to);
      return;
    }
    const from = {
      x: lastViewBounds.x,
      y: lastViewBounds.y,
      width: lastViewBounds.width,
      height: lastViewBounds.height,
    };
    stopViewBoundsAnim();
    const anim = { from, to: { ...to }, startedAt: Date.now(), timer: null };
    viewBoundsAnim = anim;
    const tick = () => {
      if (viewBoundsAnim !== anim) return;
      const t = Math.min(1, (Date.now() - anim.startedAt) / VIEW_BOUNDS_ANIM_MS);
      // Smootherstep: нулевая скорость на старте и финише — движение без рывка.
      const e = t * t * t * (t * (t * 6 - 15) + 10);
      applyViewBounds({
        x: Math.round(anim.from.x + (anim.to.x - anim.from.x) * e),
        y: Math.round(anim.from.y + (anim.to.y - anim.from.y) * e),
        width: Math.round(anim.from.width + (anim.to.width - anim.from.width) * e),
        height: Math.round(anim.from.height + (anim.to.height - anim.from.height) * e),
      });
      if (t >= 1) stopViewBoundsAnim();
    };
    anim.timer = setInterval(tick, 8);
    if (typeof anim.timer.unref === 'function') anim.timer.unref();
    tick();
  }

  const CHAT_OPEN_ANIM_MS = 340;

  function stopChatOpenAnim() {
    if (!chatOpenAnim) return;
    const anim = chatOpenAnim;
    chatOpenAnim = null;
    if (anim.timer) clearInterval(anim.timer);
  }

  function applyChatOpenBounds(bounds) {
    try {
      if (ctx.customChatView && !ctx.customChatView.webContents.isDestroyed()) {
        ctx.customChatView.setBounds(bounds);
      }
    } catch {
      /* view уже закрывается */
    }
    try {
      if (ctx.chatView && !ctx.chatView.webContents.isDestroyed()) {
        ctx.chatView.setBounds(bounds);
      }
    } catch {
      /* view уже закрывается */
    }
  }

  /** Мини-чат выскакивает от левой стенки (боковой навигации) и слегка отпружинивает у дока (easeOutBack). */
  function startChatOpenAnim(rect) {
    stopChatOpenAnim();
    const anim = {
      fromX: rect.x - rect.width,
      to: { ...rect },
      startedAt: Date.now(),
      timer: null,
    };
    chatOpenAnim = anim;
    logger.debug('chat', 'open animation start', {
      fromX: anim.fromX,
      toX: rect.x,
      width: rect.width,
    });
    const tick = () => {
      if (chatOpenAnim !== anim) return;
      const t = Math.min(1, (Date.now() - anim.startedAt) / CHAT_OPEN_ANIM_MS);
      // easeOutBack с мягким коэффициентом: небольшой перелёт за цель и возврат.
      const c1 = 1.2;
      const c3 = c1 + 1;
      const u = t - 1;
      const e = 1 + c3 * u * u * u + c1 * u * u;
      applyChatOpenBounds({
        ...anim.to,
        x: Math.round(anim.fromX + (anim.to.x - anim.fromX) * e),
      });
      if (t >= 1) {
        stopChatOpenAnim();
        logger.debug('chat', 'open animation done');
      }
    };
    anim.timer = setInterval(tick, 8);
    if (typeof anim.timer.unref === 'function') anim.timer.unref();
    tick();
  }

  /** Контент сайта занимает всё окно, кроме верхней полосы, левого меню и панели чата. */
  function layout() {
    if (!ctx.win || ctx.win.isDestroyed() || !ctx.view) return;
    const wc = ctx.view.webContents;
    if (wc && wc.isDestroyed()) return;
    try {
      const [width, height] = ctx.win.getContentSize();
      const top = ctx.htmlFullscreen || ctx.ambient ? 0 : ctx.chromeHeight;
      const sideW = sideNavWidth(width);
      const rightW = pluginsDrawerWidth(width);
      const available = Math.max(0, width - sideW - rightW);

      // Чат виден только в обычном окне; в PiP, полном экране и оверлеях он спрятан.
      const chat = ctx.chatView;
      const customChat = ctx.customChatView;
      const chatAlive = Boolean(chat && !chat.webContents.isDestroyed());
      const customChatAlive = Boolean(customChat && !customChat.webContents.isDestroyed());
      const useCustomChat = ctx.chatCustomUi !== false;
      const overlayBlocked =
        ctx.htmlFullscreen ||
        ctx.ambient ||
        ctx.pipActive ||
        ctx.paletteOpen ||
        ctx.panelOpen ||
        ctx.pluginsOpen ||
        ctx.pluginDialogOpen ||
        ctx.appDialogOpen ||
        ctx.barOnly ||
        ctx.welcome.open ||
        ctx.octoCrabPromo.open;
      const activeChatAlive = useCustomChat ? customChatAlive : chatAlive;
      const chatVisible = activeChatAlive && ctx.chatOpen && !overlayBlocked;
      const chatWidth = Math.min(ctx.chatWidth, chatWidthLimit(available));
      // Полный Octo-чат: на всю область контента, лента свёрнута в ширину 0.
      const chatFull = chatVisible && ctx.chatFull === true;
      // «Док» поджимает ленту; иначе панель лежит поверх неё, как раньше.
      const docked = chatVisible && !chatFull && ctx.chatDock !== false;

      const baseContentX = sideW + (docked ? chatWidth + CHAT_HANDLE_W : 0);
      const baseContentW = chatFull
        ? 0
        : Math.max(0, available - (docked ? chatWidth + CHAT_HANDLE_W : 0));
      const contentH = Math.max(0, height - top);

      const sb = ctx.pluginSidebar;
      const sbAlive = Boolean(sb && sb.view && !sb.view.webContents?.isDestroyed());
      const sbOverlayHidden =
        ctx.htmlFullscreen ||
        ctx.ambient ||
        ctx.pipActive ||
        ctx.paletteOpen ||
        ctx.panelOpen ||
        ctx.pluginsOpen ||
        ctx.pluginDialogOpen ||
        ctx.appDialogOpen ||
        ctx.barOnly ||
        ctx.welcome.open ||
        ctx.octoCrabPromo.open ||
        (sb?.side !== 'left' && (ctx.popover === 'plugins' || ctx.popover === 'agent'));
      const sbVisible = sbAlive && !sbOverlayHidden && !chatFull;
      let sbWidth = 0;
      if (sbAlive) {
        sb.view.setVisible(sbVisible);
        if (sbVisible) {
          sbWidth = Math.min(sb.width, Math.max(220, Math.round(baseContentW * 0.45)));
          const sbX = sb.side === 'left' ? baseContentX : baseContentX + baseContentW - sbWidth;
          sb.view.setBounds({
            x: sbX,
            y: top,
            width: sbWidth,
            height: contentH,
          });
        }
      }

      const nextViewBounds = {
        x: baseContentX + (sbVisible && sb.side === 'left' ? sbWidth : 0),
        y: top,
        width: Math.max(0, baseContentW - sbWidth),
        height: contentH,
      };
      const windowSizeKey = `${width}x${height}`;
      const windowResized = lastLayoutWindowSize !== null && lastLayoutWindowSize !== windowSizeKey;
      lastLayoutWindowSize = windowSizeKey;
      const prevViewVisible = lastViewVisible;
      syncViewVisibility();
      const becameVisible = prevViewVisible === false && lastViewVisible === true;

      const tabs = getTabs();
      const activeTabView = tabs && !tabs.isFeedActive() ? tabs.activeView() : null;
      const targetView = activeTabView || ctx.view;
      let actualBounds = null;
      try {
        actualBounds = typeof targetView?.getBounds === 'function' ? targetView.getBounds() : null;
      } catch {
        actualBounds = null;
      }
      const actualMismatch = Boolean(actualBounds && !sameViewBounds(actualBounds, nextViewBounds));
      const viewChanged =
        becameVisible ||
        !lastViewBounds ||
        lastViewBounds.win !== ctx.win ||
        lastViewBounds.view !== ctx.view ||
        lastViewBounds.activeTabView !== activeTabView ||
        !sameViewBounds(lastViewBounds, nextViewBounds) ||
        (!viewBoundsAnim && actualMismatch);
      if (viewChanged) {
        const sameWinView = Boolean(
          lastViewBounds &&
          lastViewBounds.win === ctx.win &&
          lastViewBounds.view === ctx.view &&
          lastViewBounds.activeTabView === activeTabView,
        );
        const shift = sameWinView
          ? Math.max(
              Math.abs(nextViewBounds.x - lastViewBounds.x),
              Math.abs(nextViewBounds.width - lastViewBounds.width),
            )
          : 0;
        const pureHorizontal =
          sameWinView &&
          nextViewBounds.y === lastViewBounds.y &&
          nextViewBounds.height === lastViewBounds.height;
        // Анимируем только крупные горизонтальные скачки (открытие/закрытие дока
        // чата и дровера плагинов). Мелкие шаги драга, ресайз окна и смену высоты
        // применяем сразу, чтобы не было отставания за курсором/окном.
        const animatable =
          sameWinView &&
          pureHorizontal &&
          !windowResized &&
          !chatFull &&
          nextViewBounds.width > 0 &&
          lastViewBounds.width > 0 &&
          shift >= VIEW_BOUNDS_ANIM_MIN_SHIFT;
        if (sameWinView && viewBoundsAnim && sameViewBounds(viewBoundsAnim.to, nextViewBounds)) {
          // Уже едем к этой цели — не перезапускаем анимацию.
        } else if (animatable) {
          animateViewBounds(nextViewBounds);
        } else {
          stopViewBoundsAnim();
          applyViewBounds(nextViewBounds);
          if (Math.abs((actualBounds?.x ?? nextViewBounds.x) - nextViewBounds.x) > 4) {
            logger.throttled('view-bounds', 250, 'DEBUG', 'view', 'bounds applied', nextViewBounds);
          }
        }
      }

      const chatRect = {
        x: sideW,
        y: top,
        width: chatFull ? available : chatWidth,
        height: Math.max(0, height - top),
      };

      if (chat && !chat.webContents.isDestroyed()) {
        const showEngine = chatVisible;
        chat.setVisible(showEngine);
        try {
          chat.webContents.setAudioMuted(Boolean(useCustomChat));
        } catch {
          /* webContents уже закрывается */
        }
        if (showEngine) {
          const previous = chat.getBounds();
          if (!(chatOpenAnim && sameViewBounds(chatOpenAnim.to, chatRect))) {
            chat.setBounds(chatRect);
          }
          const emulateViewport = Boolean(useCustomChat && chatRect.width < 980);
          syncChatEngineViewport(chat, {
            emulate: emulateViewport,
            height: chatRect.height,
          });
          // Размер поменялся без участия окна: страница сообщений может остаться
          // в старой раскладке, пока не дёрнуть край окна. Пусть пересоберёт сама.
          if (
            ctx.chatRelayout &&
            (previous.width !== chatRect.width || previous.height !== chatRect.height)
          ) {
            ctx.chatRelayout(chat);
          }
        } else {
          let prewarming = false;
          try {
            prewarming = Boolean(require('./chat-bridge').isPrewarming?.());
          } catch {
            prewarming = false;
          }
          if (!prewarming) {
            syncChatEngineViewport(chat, { emulate: false });
          }
        }
      }

      if (customChat && !customChat.webContents.isDestroyed()) {
        const customVisible = useCustomChat && chatVisible;
        customChat.setVisible(customVisible);
        if (customVisible && !prevCustomChatVisible && !chatFull) {
          startChatOpenAnim(chatRect);
        }
        if (!customVisible) {
          stopChatOpenAnim();
        }
        prevCustomChatVisible = customVisible;
        if (customVisible) {
          // Держим кастомный UI строго поверх веб-движка chatView, чтобы
          // веб-движок оставался с реальным viewport (innerW/innerH > 0), но был
          // полностью перекрыт нашим интерфейсом.
          if (chat && !chat.webContents.isDestroyed()) {
            const children = ctx.win.contentView.children || [];
            const chatIdx = children.indexOf(chat);
            const customIdx = children.indexOf(customChat);
            if (chatIdx >= 0 && customIdx >= 0 && customIdx < chatIdx) {
              ctx.win.contentView.addChildView(customChat);
              if (ctx.pluginPopover?.view && !ctx.pluginPopover.view.webContents?.isDestroyed()) {
                ctx.win.contentView.addChildView(ctx.pluginPopover.view);
              }
            }
          }
          if (!(chatOpenAnim && sameViewBounds(chatOpenAnim.to, chatRect))) {
            if (chatOpenAnim) stopChatOpenAnim();
            customChat.setBounds(chatRect);
          }
        }
      }

      const pop = ctx.pluginPopover;
      const popAlive = Boolean(pop && pop.view && !pop.view.webContents?.isDestroyed());
      if (popAlive) {
        const popVisible =
          !ctx.htmlFullscreen &&
          !ctx.ambient &&
          !ctx.pipActive &&
          !ctx.paletteOpen &&
          !ctx.panelOpen &&
          !ctx.pluginsOpen &&
          !ctx.pluginDialogOpen &&
          !ctx.appDialogOpen &&
          !ctx.barOnly &&
          !ctx.welcome.open &&
          !ctx.octoCrabPromo.open &&
          !ctx.popover;
        pop.view.setVisible(popVisible);
        if (popVisible) {
          const popW = Math.min(pop.width, Math.max(200, width - 16));
          const popH = Math.min(pop.height, Math.max(120, height - top - 16));
          let popX;
          if (Number.isFinite(pop.anchorX)) {
            popX = Math.round(pop.anchorX);
          } else if (pop.anchor === 'left') {
            popX = sideW + 8;
          } else if (pop.anchor === 'center') {
            popX = Math.round((width - popW) / 2);
          } else {
            popX = width - popW - 12;
          }
          popX = Math.min(Math.max(8, width - popW - 8), Math.max(8, popX));
          pop.view.setBounds({
            x: popX,
            y: top + 6,
            width: popW,
            height: popH,
          });
        }
      }
    } catch {
      /* окно или view уже закрываются */
    }
  }

  /**
   * После сдвига WebContentsView открывается полоса нашего renderer.
   * На Wayland композитор иногда оставляет её чёрной до следующей
   * инвалидации — просим окно перерисоваться, в том числе на следующем кадре.
   */
  function repaintWindow() {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const wc = ctx.win.webContents;
    if (!wc || wc.isDestroyed()) return;
    try {
      wc.invalidate();
    } catch {
      /* окно уже закрывается */
    }
  }

  function scheduleLayout(delayMs = 16) {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    if (layoutTimer) return;
    layoutTimer = setTimeout(() => {
      layoutTimer = null;
      layout();
    }, delayMs);
    if (typeof layoutTimer.unref === 'function') layoutTimer.unref();
  }

  function syncBackgroundThrottling() {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const hiddenOrMinimized = !ctx.win.isVisible() || ctx.win.isMinimized();
    const tabs = getTabs();
    const activeTabWc = tabs && !tabs.isFeedActive() ? tabs.activeContents() : null;
    const feedThrottled = Boolean(
      activeTabWc || (hiddenOrMinimized && !ctx.playing && !ctx.viewLoading),
    );
    if (ctx.view?.webContents && !ctx.view.webContents.isDestroyed()) {
      try {
        ctx.view.webContents.setBackgroundThrottling(feedThrottled);
      } catch {
        /* окно закрывается */
      }
    }
    if (ctx.chatView?.webContents && !ctx.chatView.webContents.isDestroyed()) {
      let chatPrewarming = false;
      try {
        chatPrewarming = Boolean(require('./chat-bridge').isPrewarming?.());
      } catch {
        chatPrewarming = false;
      }
      try {
        ctx.chatView.webContents.setBackgroundThrottling(
          Boolean(
            (!ctx.chatOpen && !chatPrewarming) ||
            (hiddenOrMinimized && !ctx.playing) ||
            (ctx.lowSpecMode && hiddenOrMinimized),
          ),
        );
      } catch {
        /* окно закрывается */
      }
    }
    if (tabs) {
      for (const tabWc of tabs.allWebContents()) {
        if (!tabWc || tabWc.isDestroyed()) continue;
        try {
          tabWc.setBackgroundThrottling(hiddenOrMinimized || tabWc !== activeTabWc);
        } catch {
          /* окно закрывается */
        }
      }
    }
    try {
      require('./plugins').setBackgroundThrottling(Boolean(ctx.lowSpecMode || hiddenOrMinimized));
    } catch {
      /* плагины ещё не инициализированы */
    }
  }

  function layoutSoon() {
    layout();
    repaintWindow();
    setTimeout(() => {
      layout();
      repaintWindow();
    }, 40);
  }

  return {
    isSideNavVisible,
    sideNavWidth,
    pluginsDrawerWidth,
    contentWidth,
    chatWidthLimit,
    syncChatEngineViewport,
    getTabs,
    activeView,
    activeContents,
    syncViewVisibility,
    contentBounds,
    startChatOpenAnim,
    stopChatOpenAnim,
    layout,
    repaintWindow,
    scheduleLayout,
    syncBackgroundThrottling,
    layoutSoon,
  };
}

module.exports = { createLayoutEngine };
