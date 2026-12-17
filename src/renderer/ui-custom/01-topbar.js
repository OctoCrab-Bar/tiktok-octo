'use strict';

(() => {
  const core = window.octoUiCore;
  if (!core) return;

  const U = (window.__octoUiCustomInt = {});
  U.core = core;

  U.$ = (id) => document.getElementById(id);

  U.tr = U.core.tr;

  U.trLabel = (text) => (U.core.translateLabel ? U.core.translateLabel(text) : U.tr(text));

  U.TOPBAR_BUILTIN_ITEMS = [
    { id: 'brand', label: 'Логотип' },
    { id: 'btnBack', label: 'Назад' },
    { id: 'btnForward', label: 'Вперёд' },
    { id: 'btnReload', label: 'Обновить' },
    { id: 'btnHome', label: 'Главная' },
    { id: 'pagePill', label: 'Пилюля страницы' },
    { id: 'btnPip', label: 'PiP' },
    { id: 'btnMute', label: 'Звук' },
    { id: 'btnTop', label: 'Поверх окон' },
    { id: 'btnStickers', label: 'Стикеры' },
    { id: 'btnPluginsActive', label: 'Активные плагины' },
    { id: 'btnChat', label: 'Чат сбоку' },
    { id: 'btnAgent', label: 'Окти' },
    { id: 'btnPanel', label: 'Настройки' },
    { id: 'btnMin', label: 'Свернуть' },
    { id: 'btnMax', label: 'Развернуть' },
    { id: 'btnClose', label: 'Закрыть' },
  ];

  U.TOPBAR_ACTION_GROUPS = [
    {
      label: 'Навигация и окно',
      items: [
        { cmd: 'home', label: 'Главная', icon: 'home' },
        { cmd: 'back', label: 'Назад', icon: 'arrow-left' },
        { cmd: 'forward', label: 'Вперёд', icon: 'arrow-right' },
        { cmd: 'reload', label: 'Обновить', icon: 'refresh' },
        { cmd: 'hardReload', label: 'Обновить без кэша', icon: 'refresh' },
        { cmd: 'find', label: 'Поиск по странице', icon: 'search' },
        { cmd: 'palette', label: 'Палитра команд', icon: 'bolt' },
        { cmd: 'onTop', label: 'Поверх всех окон', icon: 'pin' },
        { cmd: 'topbarToggle', label: 'Скрыть / показать полосу', icon: 'sliders' },
        { cmd: 'fullscreen', label: 'Полный экран', icon: 'maximize' },
        { cmd: 'zoomIn', label: 'Увеличить масштаб', icon: 'plus' },
        { cmd: 'zoomOut', label: 'Уменьшить масштаб', icon: 'minus' },
        { cmd: 'zoomReset', label: 'Сбросить масштаб', icon: 'refresh' },
        { cmd: 'downloadManager', label: 'Менеджер загрузок', icon: 'download' },
        { cmd: 'openDownloads', label: 'Папка загрузок', icon: 'folder' },
        { cmd: 'openInBrowser', label: 'Открыть в браузере', icon: 'globe' },
        { cmd: 'barOnly', label: 'Режим «только полоса»', icon: 'sliders' },
        { cmd: 'devtools', label: 'Инструменты разработчика', icon: 'code' },
        { cmd: 'openUrl', label: 'Открыть раздел / ссылку TikTok…', icon: 'link' },
      ],
    },
    {
      label: 'Вкладки',
      items: [
        { cmd: 'tabReturnFeed', label: 'Вернуться в ленту', icon: 'home' },
        { cmd: 'tabPrev', label: 'Предыдущая вкладка', icon: 'arrow-left' },
        { cmd: 'tabNext', label: 'Следующая вкладка', icon: 'arrow-right' },
        { cmd: 'tabClose', label: 'Закрыть вкладку', icon: 'x' },
        { cmd: 'tabCloseAll', label: 'Закрыть все вкладки', icon: 'trash' },
        { cmd: 'feedTabsToggle', label: 'Вкладки «Не терять ленту»', icon: 'layers' },
      ],
    },
    {
      label: 'Плеер и видео',
      items: [
        { cmd: 'togglePlayback', label: 'Играть / пауза', icon: 'play' },
        { cmd: 'feedPrev', label: 'Предыдущее видео', icon: 'skip-back' },
        { cmd: 'feedNext', label: 'Следующее видео', icon: 'skip-next' },
        { cmd: 'framePrev', label: 'Кадр назад', icon: 'skip-back' },
        { cmd: 'frameNext', label: 'Кадр вперёд', icon: 'skip-next' },
        { cmd: 'abLoopA', label: 'Точка A повтора', icon: 'pin' },
        { cmd: 'abLoopB', label: 'Точка B повтора', icon: 'pin' },
        { cmd: 'abLoopClear', label: 'Сбросить повтор A-B', icon: 'x' },
        { cmd: 'mute', label: 'Звук вкл/выкл', icon: 'volume' },
        { cmd: 'pip', label: 'Картинка в картинке', icon: 'video' },
        { cmd: 'pictureEnhance', label: 'Улучшить картинку', icon: 'sparkle' },
        { cmd: 'pictureReset', label: 'Сбросить картинку', icon: 'refresh' },
        { cmd: 'captionToggle', label: 'Субтитры вкл/выкл', icon: 'message' },
        { cmd: 'screenshot', label: 'Снимок кадра', icon: 'camera' },
        { cmd: 'screenshotAnnotate', label: 'Снимок с аннотацией', icon: 'brush' },
        { cmd: 'qrVideo', label: 'QR-код видео', icon: 'qr' },
        { cmd: 'gifExport', label: 'Экспорт GIF', icon: 'scissors' },
        { cmd: 'ambientToggle', label: 'Амбиентный режим', icon: 'moon' },
      ],
    },
    {
      label: 'Библиотека, фокус и инструменты',
      items: [
        { cmd: 'libraryAdd', label: 'Сохранить в библиотеку', icon: 'bookmark' },
        { cmd: 'libraryQueueAdd', label: 'В «Посмотреть позже»', icon: 'clock' },
        { cmd: 'libraryPanel', label: 'Библиотека', icon: 'bookmark' },
        { cmd: 'statsPanel', label: 'Статистика просмотра', icon: 'star' },
        { cmd: 'focusToggle', label: 'Фокус-режим', icon: 'eye' },
        { cmd: 'sideNavToggle', label: 'Свернуть / развернуть меню слева', icon: 'sliders' },
        { cmd: 'chat', label: 'Чат сбоку', icon: 'message' },
        { cmd: 'aiAgentDrawer', label: 'ИИ-агент «Окти»', icon: 'bot' },
        { cmd: 'stickerPanel', label: 'Картинки в чат', icon: 'smile' },
        { cmd: 'streakDiagnose', label: 'Диагностика огоньков', icon: 'flame' },
        { cmd: 'notifyDnd', label: 'Не беспокоить', icon: 'bell' },
        { cmd: 'filtersToggle', label: 'Фильтры ленты', icon: 'filter' },
        { cmd: 'adsSkip', label: 'Пропуск рекламы', icon: 'shield' },
        { cmd: 'themeRainbow', label: 'Радужный перелив', icon: 'wand' },
        { cmd: 'themeAmoled', label: 'AMOLED-режим', icon: 'moon' },
        { cmd: 'pluginsActive', label: 'Активные плагины', icon: 'puzzle' },
        { cmd: 'plugins', label: 'Менеджер плагинов', icon: 'puzzle' },
        { cmd: 'keysPanel', label: 'Клавиши и сочетания', icon: 'bolt' },
        { cmd: 'regionPanel', label: 'Регион и прокси', icon: 'compass' },
        { cmd: 'languagePanel', label: 'Язык', icon: 'globe' },
        { cmd: 'experimentalPanel', label: 'Экспериментальные функции', icon: 'terminal' },
        { cmd: 'diagnosticsCopy', label: 'Скопировать диагностику', icon: 'copy' },
        { cmd: 'panel', label: 'Настройки', icon: 'settings' },
        { cmd: 'checkUpdates', label: 'Проверить обновления', icon: 'download' },
      ],
    },
  ];

  U.TOPBAR_ACTION_MAP = new Map(
    U.TOPBAR_ACTION_GROUPS.flatMap((group) => group.items.map((item) => [item.cmd, item])),
  );

  const SLOT_TARGETS = {
    nav: 'navGroup',
    actions: 'actionsGroup',
    tools: 'toolsGroup',
    extra: 'customToolsGroup',
  };

  function isCommandActive(cmd, appState) {
    if (!appState) return false;
    switch (cmd) {
      case 'pip':
        return Boolean(appState.pip);
      case 'mute':
        return Boolean(appState.muted);
      case 'onTop':
        return Boolean(appState.onTop);
      case 'chat':
        return Boolean(appState.chat?.open);
      case 'panel':
        return Boolean(appState.panel);
      case 'plugins':
        return Boolean(appState.pluginsOpen);
      case 'focusToggle':
        return Boolean(appState.focus?.enabled);
      case 'ambientToggle':
        return Boolean(appState.ambient);
      case 'captionToggle':
        return Boolean(appState.subtitles?.enabled);
      case 'stickerPanel':
        return appState.popover === 'stickers';
      case 'pluginsActive':
        return appState.popover === 'plugins';
      case 'aiAgentDrawer':
        return appState.popover === 'agent';
      case 'find':
        return Boolean(appState.find?.open);
      case 'notifyDnd':
        return Boolean(appState.notify?.dnd);
      case 'filtersToggle':
        return Boolean(appState.filters?.enabled);
      case 'adsSkip':
        return Boolean(appState.ads?.skip);
      case 'themeRainbow':
        return Boolean(appState.themeRainbow);
      case 'themeAmoled':
        return Boolean(appState.themeAmoled);
      case 'feedTabsToggle':
        return Boolean(appState.feedTabs);
      default:
        return false;
    }
  }

  function actionDisplayName(btn, appState) {
    if (btn.cmd === 'separator') return U.tr('Разделитель');
    if (btn.cmd === 'openUrl') return btn.payload || U.tr('Ссылка');
    const known = U.TOPBAR_ACTION_MAP.get(btn.cmd);
    if (known) return U.tr(known.label);
    const pluginCmd = appState?.plugins?.commands?.find((item) => item.id === btn.cmd);
    if (pluginCmd) return `${pluginCmd.title} · ${pluginCmd.pluginName}`;
    return btn.cmd;
  }

  U.lastTopbarSig = null;

  function topbarButtonSignature(buttons, appState) {
    if (!buttons.length) return '';
    return buttons
      .map(
        (btn) =>
          `${btn.id}|${btn.cmd}|${btn.payload || ''}|${btn.slot || ''}|${btn.label || ''}|${btn.tooltip || ''}|${btn.badge || ''}|${btn.accentColor || ''}|${U.actionDisplayName(btn, appState)}|${btn.iconType || ''}|${btn.iconValue || ''}|${btn.iconDataUrl ? btn.iconDataUrl.length : 0}`,
      )
      .join('\n');
  }

  function renderTopbarButtons(buttons, customMap, appState) {
    const list = Array.isArray(buttons) ? buttons : [];
    const sig = U.topbarButtonSignature(list, appState);
    if (sig === U.lastTopbarSig) {
      for (const btn of list) {
        if (btn.cmd === 'separator') continue;
        const esc = window.CSS && window.CSS.escape ? window.CSS.escape(btn.id) : btn.id;
        const el = document.querySelector(`[data-custom-btn-id="${esc}"]`);
        if (!el) continue;
        const active = isCommandActive(btn.cmd, appState);
        el.classList.toggle('is-on', active);
        el.setAttribute('aria-pressed', String(active));
      }
      return;
    }
    U.lastTopbarSig = sig;

    for (const containerId of Object.values(SLOT_TARGETS)) {
      const container = U.$(containerId);
      if (!container) continue;
      for (const node of Array.from(container.querySelectorAll('[data-custom-btn-id]'))) {
        node.remove();
      }
    }

    for (const btn of list) {
      const containerId = SLOT_TARGETS[btn.slot] || SLOT_TARGETS.extra;
      const container = U.$(containerId);
      if (!container) continue;

      if (btn.cmd === 'separator') {
        const sep = document.createElement('span');
        sep.className = 'octo-topbar-sep';
        sep.dataset.customBtnId = btn.id;
        sep.setAttribute('aria-hidden', 'true');
        container.append(sep);
        continue;
      }

      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'icon-btn octo-custom-topbar-btn';
      el.dataset.customBtnId = btn.id;
      el.dataset.uiCompId = `customBtn:${btn.id}`;
      el.dataset.uiPageId = 'titlebar';
      const defaultTip = btn.tooltip || btn.label || U.actionDisplayName(btn, appState);
      el.dataset.customBtnLabel = btn.label || defaultTip;
      if (btn.tooltip || btn.label) el.setAttribute('data-octo-custom-tooltip', '1');
      el.title = defaultTip;
      el.setAttribute('aria-label', defaultTip);

      if (btn.accentColor) {
        el.classList.add('has-tb-accent');
        el.style.setProperty('--octo-tb-accent', btn.accentColor);
      }

      const active = isCommandActive(btn.cmd, appState);
      el.classList.toggle('is-on', active);
      el.setAttribute('aria-pressed', String(active));

      if (btn.iconType === 'preset') {
        const svg = U.core.buildSvgIcon(btn.iconValue || 'sparkle');
        if (svg) el.append(svg);
      } else if (btn.iconType === 'emoji' && btn.iconValue) {
        const emoji = document.createElement('span');
        emoji.className = 'octo-custom-icon octo-custom-icon--emoji octo-btn-native-emoji';
        emoji.setAttribute('aria-hidden', 'true');
        emoji.setAttribute('data-i18n-skip', '');
        emoji.textContent = btn.iconValue;
        el.append(emoji);
      } else if (btn.iconType === 'file' && btn.iconDataUrl) {
        const img = document.createElement('img');
        img.className = 'octo-custom-icon octo-custom-icon--img';
        img.src = btn.iconDataUrl;
        img.alt = '';
        img.draggable = false;
        el.append(img);
      }

      if (btn.label) {
        const span = document.createElement('span');
        span.className = 'octo-custom-label';
        span.setAttribute('data-i18n-skip', '');
        span.dataset.customBtnDefault = btn.label;
        span.textContent = btn.label;
        el.append(span);
        el.classList.add('has-comp-label');
      }

      if (btn.badge) {
        const badge = document.createElement('span');
        badge.className = 'octo-tb-badge';
        badge.setAttribute('data-i18n-skip', '');
        badge.textContent = btn.badge;
        el.append(badge);
      }

      el.addEventListener('click', (event) => {
        event.stopPropagation();
        window.octo?.cmd(btn.cmd, btn.payload);
      });

      container.append(el);
    }

    U.core.syncTopbarGroupVisibility();
    // Переиндексируем каталог, чтобы свои кнопки сразу были в редакторе.
    U.core.collectCatalog(true);
  }

  // --- Редактор в настройках -------------------------------------------------

  U.activeSubTab = 'topbar';

  U.previewState = 'normal';

  U.compFilterModifiedOnly = false;

  U.iconSearchQuery = '';

  U.iconCategoryFilter = 'all';

  U.tbIconSearchQuery = '';

  U.copiedStyle = null;

  U.undoStack = [];

  U.redoStack = [];

  U.lastUndoAt = 0;

  U.lastUndoGroup = '';

  U.dragTopbarId = '';

  U.selectedPage = 'all';

  U.selectedId = 'brand';

  U.compFilterQuery = '';

  U.currentMap = {};

  U.currentTopbarButtons = [];

  U.currentAppState = null;

  U.editorBound = false;

  U.pendingIconType = '';

  U.pendingFontPreset = '';

  U.activeCompColorRole = 'fgColor';

  U.activeColorDefaults = { fg: '#ddd2e0', bg: '#2b263d', border: '#8c84a9' };

  // Состояние конструктора кнопок верхней полосы

  U.editingTopbarId = '';

  U.draftBtnId = `tb_${Date.now().toString(36)}`;

  U.draftBtnIconType = 'preset';

  U.draftBtnIconValue = 'camera';

  // Состояние пипетки выбора элемента кликом

  U.pickerActive = false;

  U.pickerHoveredEl = null;

  U.STYLE_KEYS = [
    'fgColor',
    'bgColor',
    'bgGradientColor',
    'bgGradientAngle',
    'borderColor',
    'borderWidth',
    'borderStyle',
    'shadow',
    'backdropBlur',
    'hoverEffect',
    'fontPreset',
    'fontFamily',
    'fontWeight',
    'textTransform',
    'letterSpacing',
    'fontSize',
    'iconSize',
    'radius',
    'paddingX',
    'paddingY',
    'opacity',
  ];

  U.actionDisplayName = actionDisplayName;
  U.topbarButtonSignature = topbarButtonSignature;
  U.renderTopbarButtons = renderTopbarButtons;
})();
