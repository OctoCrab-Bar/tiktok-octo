'use strict';

/**
 * Редактор компонентов, конструктор кнопок верхней полосы и интерактивный
 * выбор элементов кликом. Работает в песочнице renderer поверх window.octoUiCore.
 */
(() => {
  const core = window.octoUiCore;
  if (!core) return;

  const $ = (id) => document.getElementById(id);
  const tr = core.tr;
  const trLabel = (text) => (core.translateLabel ? core.translateLabel(text) : tr(text));

  const TOPBAR_BUILTIN_ITEMS = [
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

  const TOPBAR_ACTION_GROUPS = [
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

  const TOPBAR_ACTION_MAP = new Map(
    TOPBAR_ACTION_GROUPS.flatMap((group) => group.items.map((item) => [item.cmd, item])),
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
    if (btn.cmd === 'separator') return tr('Разделитель');
    if (btn.cmd === 'openUrl') return btn.payload || tr('Ссылка');
    const known = TOPBAR_ACTION_MAP.get(btn.cmd);
    if (known) return tr(known.label);
    const pluginCmd = appState?.plugins?.commands?.find((item) => item.id === btn.cmd);
    if (pluginCmd) return `${pluginCmd.title} · ${pluginCmd.pluginName}`;
    return btn.cmd;
  }

  let lastTopbarSig = null;

  function topbarButtonSignature(buttons, appState) {
    if (!buttons.length) return '';
    return buttons
      .map(
        (btn) =>
          `${btn.id}|${btn.cmd}|${btn.payload || ''}|${btn.slot || ''}|${btn.label || ''}|${btn.tooltip || ''}|${btn.badge || ''}|${btn.accentColor || ''}|${actionDisplayName(btn, appState)}|${btn.iconType || ''}|${btn.iconValue || ''}|${btn.iconDataUrl ? btn.iconDataUrl.length : 0}`,
      )
      .join('\n');
  }

  function renderTopbarButtons(buttons, customMap, appState) {
    const list = Array.isArray(buttons) ? buttons : [];
    const sig = topbarButtonSignature(list, appState);
    if (sig === lastTopbarSig) {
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
    lastTopbarSig = sig;

    for (const containerId of Object.values(SLOT_TARGETS)) {
      const container = $(containerId);
      if (!container) continue;
      for (const node of Array.from(container.querySelectorAll('[data-custom-btn-id]'))) {
        node.remove();
      }
    }

    for (const btn of list) {
      const containerId = SLOT_TARGETS[btn.slot] || SLOT_TARGETS.extra;
      const container = $(containerId);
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
      const defaultTip = btn.tooltip || btn.label || actionDisplayName(btn, appState);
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
        const svg = core.buildSvgIcon(btn.iconValue || 'sparkle');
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

    core.syncTopbarGroupVisibility();
    // Переиндексируем каталог, чтобы свои кнопки сразу были в редакторе.
    core.collectCatalog(true);
  }

  // --- Редактор в настройках -------------------------------------------------

  let activeSubTab = 'topbar';
  let previewState = 'normal';
  let compFilterModifiedOnly = false;
  let iconSearchQuery = '';
  let iconCategoryFilter = 'all';
  let tbIconSearchQuery = '';
  let copiedStyle = null;
  const undoStack = [];
  const redoStack = [];
  let lastUndoAt = 0;
  let lastUndoGroup = '';
  let dragTopbarId = '';

  let selectedPage = 'all';
  let selectedId = 'brand';
  let compFilterQuery = '';
  let currentMap = {};
  let currentTopbarButtons = [];
  let currentAppState = null;
  let editorBound = false;
  let pendingIconType = '';
  let pendingFontPreset = '';
  let activeCompColorRole = 'fgColor';
  let activeColorDefaults = { fg: '#ddd2e0', bg: '#2b263d', border: '#8c84a9' };

  // Состояние конструктора кнопок верхней полосы
  let editingTopbarId = '';
  let draftBtnId = `tb_${Date.now().toString(36)}`;
  let draftBtnIconType = 'preset';
  let draftBtnIconValue = 'camera';

  // Состояние пипетки выбора элемента кликом
  let pickerActive = false;
  let pickerHoveredEl = null;

  const STYLE_KEYS = [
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

  const TOPBAR_LAYOUT_PRESETS = [
    {
      id: 'standard',
      title: 'Стандартная',
      desc: 'Все встроенные кнопки без лишних добавлений',
      resetBuiltinHidden: true,
      buttons: [],
    },
    {
      id: 'minimal',
      title: 'Минимализм',
      desc: 'Только навигация, звук, настройки и управление окном',
      resetBuiltinHidden: true,
      hiddenBuiltins: ['btnHome', 'btnTop', 'btnStickers', 'btnPluginsActive', 'btnChat', 'btnPip'],
      buttons: [],
    },
    {
      id: 'studio',
      title: 'Медиа-студия',
      desc: 'Быстрый кадр, GIF, субтитры и улучшение картинки',
      resetBuiltinHidden: true,
      buttons: [
        { id: 'preset_sep_studio', cmd: 'separator', slot: 'extra' },
        {
          id: 'preset_shot',
          cmd: 'screenshot',
          slot: 'extra',
          iconType: 'preset',
          iconValue: 'camera',
          label: 'Кадр',
        },
        {
          id: 'preset_gif',
          cmd: 'gifExport',
          slot: 'extra',
          iconType: 'preset',
          iconValue: 'scissors',
          label: 'GIF',
        },
        {
          id: 'preset_enhance',
          cmd: 'pictureEnhance',
          slot: 'extra',
          iconType: 'preset',
          iconValue: 'wand',
        },
        {
          id: 'preset_subs',
          cmd: 'captionToggle',
          slot: 'extra',
          iconType: 'preset',
          iconValue: 'message',
        },
      ],
    },
    {
      id: 'focus',
      title: 'Фокус',
      desc: 'Фокус-режим, библиотека, отложенные и «Без звука»',
      resetBuiltinHidden: true,
      hiddenBuiltins: ['btnStickers', 'btnPluginsActive'],
      buttons: [
        {
          id: 'preset_focus',
          cmd: 'focusToggle',
          slot: 'extra',
          iconType: 'preset',
          iconValue: 'eye',
          label: 'Фокус',
        },
        {
          id: 'preset_lib',
          cmd: 'libraryPanel',
          slot: 'extra',
          iconType: 'preset',
          iconValue: 'bookmark',
        },
        {
          id: 'preset_later',
          cmd: 'libraryQueueAdd',
          slot: 'extra',
          iconType: 'preset',
          iconValue: 'clock',
        },
      ],
    },
  ];

  const COMPONENT_STYLE_PRESETS = [
    {
      id: 'glass',
      name: 'Стекло',
      style: {
        fgColor: '#ffffff',
        bgColor: '#262335',
        borderColor: '#7c7399',
        borderWidth: 1,
        borderStyle: 'solid',
        backdropBlur: 12,
        shadow: 'soft',
        radius: 14,
        hoverEffect: 'lift',
      },
    },
    {
      id: 'neon',
      name: 'Неон',
      style: {
        fgColor: '#e0f7ff',
        bgColor: '#13162b',
        bgGradientColor: '#1f1238',
        bgGradientAngle: 135,
        borderColor: '#00e5ff',
        borderWidth: 1,
        borderStyle: 'solid',
        shadow: 'glow',
        radius: 14,
        hoverEffect: 'glow',
      },
    },
    {
      id: 'sunset',
      name: 'Закат',
      style: {
        fgColor: '#fff5f0',
        bgColor: '#e91e63',
        bgGradientColor: '#ff7043',
        bgGradientAngle: 135,
        borderColor: '',
        shadow: 'soft',
        radius: 16,
        hoverEffect: 'scale',
      },
    },
    {
      id: 'soft-md3',
      name: 'Мягкий MD3',
      style: {
        fgColor: '#e8def8',
        bgColor: '#4a4458',
        borderColor: '#938f99',
        borderWidth: 1,
        borderStyle: 'solid',
        radius: 18,
        hoverEffect: 'lift',
      },
    },
    {
      id: 'contrast',
      name: 'Контрастный',
      style: {
        fgColor: '#0f0f12',
        bgColor: '#f5f5f7',
        borderColor: '#d0d0d8',
        borderWidth: 1,
        borderStyle: 'solid',
        fontWeight: '600',
        radius: 12,
        hoverEffect: 'scale',
      },
    },
    {
      id: 'compact',
      name: 'Компактный',
      style: {
        fontSize: 11,
        paddingX: 8,
        paddingY: 3,
        radius: 8,
        letterSpacing: 0.5,
      },
    },
    {
      id: 'dashed',
      name: 'Пунктир',
      style: {
        fgColor: '#d8b4fe',
        bgColor: '#1e1b29',
        borderColor: '#a855f7',
        borderWidth: 2,
        borderStyle: 'dashed',
        radius: 12,
        hoverEffect: 'pulse',
      },
    },
    {
      id: 'cyber-lime',
      name: 'Кибер-лайм',
      style: {
        fgColor: '#d9ff66',
        bgColor: '#101812',
        borderColor: '#84cc16',
        borderWidth: 1,
        borderStyle: 'solid',
        shadow: 'glow',
        textTransform: 'uppercase',
        letterSpacing: 1,
        radius: 10,
        hoverEffect: 'glow',
      },
    },
  ];

  const THEME_SWATCH_TOKENS = [
    { varName: '--md-primary', label: 'Основной' },
    { varName: '--md-on-primary', label: 'На основном' },
    { varName: '--md-primary-container', label: 'Контейнер' },
    { varName: '--md-secondary', label: 'Доп.' },
    { varName: '--md-tertiary', label: 'Третичный' },
    { varName: '--md-surface', label: 'Фон' },
    { varName: '--md-surface-container-high', label: 'Карточка' },
    { varName: '--md-on-surface', label: 'Текст' },
    { hex: '#ffffff', label: 'Белый' },
    { hex: '#000000', label: 'Чёрный' },
  ];

  function editorRefs() {
    return {
      subTabs: $('compSubTabs'),
      tabBadgeTopbar: $('compTabBadgeTopbar'),
      tabBadgeElement: $('compTabBadgeElement'),
      sharedHeader: $('compSharedHeader'),
      sharedFooter: $('compSharedFooter'),
      tabPanelTopbar: $('compTabTopbar'),
      tabPanelElement: $('compTabElement'),
      tabPanelStyle: $('compTabStyle'),
      tabPanelPresets: $('compTabPresets'),

      undoBtn: $('compUndoBtn'),
      redoBtn: $('compRedoBtn'),
      copyStyleBtn: $('compCopyStyleBtn'),
      pasteStyleBtn: $('compPasteStyleBtn'),
      pickElementBtn: $('compPickElementBtn'),

      pickerBar: $('compPickerBar'),
      pickerStatus: $('compPickerStatus'),
      pickerTogglePanel: $('compPickerTogglePanel'),
      pickerCancel: $('compPickerCancel'),
      pickerHighlight: $('compPickerHighlight'),
      pickerTag: $('compPickerTag'),

      tbPresetsGrid: $('topbarPresetsGrid'),
      tbBuiltinShowAll: $('topbarBuiltinShowAll'),
      tbBuiltinChips: $('topbarBuiltinChips'),
      tbAddSepBtn: $('topbarAddSepBtn'),
      tbCustomList: $('topbarCustomList'),
      tbCustomEmpty: $('topbarCustomEmpty'),
      tbAction: $('topbarBtnAction'),
      tbUrlRow: $('topbarBtnUrlRow'),
      tbUrl: $('topbarBtnUrl'),
      tbLabel: $('topbarBtnLabel'),
      tbTooltip: $('topbarBtnTooltip'),
      tbBadge: $('topbarBtnBadge'),
      tbAccentColor: $('topbarBtnAccentColor'),
      tbAccentHex: $('topbarBtnAccentHex'),
      tbAccentReset: $('topbarBtnAccentReset'),
      tbSlot: $('topbarBtnSlot'),
      tbIconType: $('topbarBtnIconType'),
      tbIconPresetWrap: $('topbarBtnIconPresetWrap'),
      tbIconSearch: $('topbarBtnIconSearch'),
      tbIconGrid: $('topbarBtnIconGrid'),
      tbIconEmojiWrap: $('topbarBtnIconEmojiWrap'),
      tbIconEmoji: $('topbarBtnIconEmoji'),
      tbEmojiChips: $('topbarBtnEmojiChips'),
      tbIconFileWrap: $('topbarBtnIconFileWrap'),
      tbIconFileName: $('topbarBtnIconFileName'),
      tbIconPickBtn: $('topbarBtnIconPickBtn'),
      tbSubmit: $('topbarBtnSubmit'),
      tbCancelEdit: $('topbarBtnCancelEdit'),
      tbResetAll: $('topbarBtnResetAll'),

      pageSelect: $('compPageSelect'),
      searchInput: $('compSearchInput'),
      filterModifiedOnly: $('compFilterModifiedOnly'),
      select: $('compSelect'),
      chips: $('compModifiedChips'),
      previewTargetName: $('compPreviewTargetName'),
      previewStateTabs: $('compPreviewStateTabs'),
      previewBox: $('compPreviewSample'),
      previewIcon: $('compPreviewIcon'),
      previewLabel: $('compPreviewLabel'),
      labelRow: $('compLabelRow'),
      labelInput: $('compLabelInput'),
      tooltipInput: $('compTooltipInput'),
      hiddenRow: $('compHiddenRow'),
      iconSection: $('compIconSection'),
      iconType: $('compIconType'),
      iconPresetWrap: $('compIconPresetWrap'),
      iconSearch: $('compIconSearch'),
      iconCatChips: $('compIconCatChips'),
      iconPresetGrid: $('compIconPresetGrid'),
      iconEmojiWrap: $('compIconEmojiWrap'),
      iconEmojiInput: $('compIconEmojiInput'),
      iconEmojiChips: $('compIconEmojiChips'),
      iconFileWrap: $('compIconFileWrap'),
      iconFileName: $('compIconFileName'),
      iconPickBtn: $('compIconPickBtn'),
      colorRoleTabs: $('compColorRoleTabs'),
      colorHue: $('compColorHue'),
      colorHueVal: $('compColorHueVal'),
      colorSat: $('compColorSat'),
      colorSatVal: $('compColorSatVal'),
      colorLight: $('compColorLight'),
      colorLightVal: $('compColorLightVal'),
      colorSwatches: $('compColorSwatches'),
      fgColor: $('compFgColor'),
      fgHex: $('compFgHex'),
      fgReset: $('compFgReset'),
      bgColor: $('compBgColor'),
      bgHex: $('compBgHex'),
      bgReset: $('compBgReset'),
      bgGradColor: $('compBgGradColor'),
      bgGradHex: $('compBgGradHex'),
      bgGradReset: $('compBgGradReset'),
      gradientAngleRow: $('compGradientAngleRow'),
      gradientAngle: $('compGradientAngle'),
      gradientAngleVal: $('compGradientAngleVal'),
      borderColor: $('compBorderColor'),
      borderHex: $('compBorderHex'),
      borderReset: $('compBorderReset'),
      borderWidth: $('compBorderWidth'),
      borderWidthValue: $('compBorderWidthValue'),
      borderStyle: $('compBorderStyle'),
      shadow: $('compShadow'),
      backdropBlur: $('compBackdropBlur'),
      backdropBlurValue: $('compBackdropBlurValue'),
      hoverEffect: $('compHoverEffect'),
      fontPreset: $('compFontPreset'),
      fontNameRow: $('compFontNameRow'),
      fontNameInput: $('compFontNameInput'),
      fontNameApply: $('compFontNameApply'),
      fontFileRow: $('compFontFileRow'),
      fontFileName: $('compFontFileName'),
      fontPickBtn: $('compFontPickBtn'),
      fontSize: $('compFontSize'),
      fontSizeValue: $('compFontSizeValue'),
      fontWeight: $('compFontWeight'),
      textTransform: $('compTextTransform'),
      letterSpacing: $('compLetterSpacing'),
      letterSpacingValue: $('compLetterSpacingValue'),
      iconSizeRow: $('compIconSizeRow'),
      iconSize: $('compIconSize'),
      iconSizeValue: $('compIconSizeValue'),
      radius: $('compRadius'),
      radiusValue: $('compRadiusValue'),
      paddingX: $('compPaddingX'),
      paddingXValue: $('compPaddingXValue'),
      paddingY: $('compPaddingY'),
      paddingYValue: $('compPaddingYValue'),
      heightRow: $('compHeightRow'),
      height: $('compHeight'),
      heightValue: $('compHeightValue'),
      opacity: $('compOpacity'),
      opacityValue: $('compOpacityValue'),

      stylePresetsGrid: $('compStylePresetsGrid'),
      applyToTopbarBtn: $('compApplyToTopbarBtn'),
      applyToPageBtn: $('compApplyToPageBtn'),
      exportPackBtn: $('compExportPackBtn'),
      importPackReplaceBtn: $('compImportPackReplaceBtn'),
      importPackMergeBtn: $('compImportPackMergeBtn'),

      resetBtn: $('compResetBtn'),
      resetAllBtn: $('compResetAllBtn'),
    };
  }

  let labelTimer = null;
  let tipTimer = null;
  let emojiTimer = null;

  function cancelPendingInputTimers() {
    clearTimeout(labelTimer);
    clearTimeout(tipTimer);
    clearTimeout(emojiTimer);
    labelTimer = null;
    tipTimer = null;
    emojiTimer = null;
  }

  function cloneMap(map) {
    const copy = {};
    for (const [k, v] of Object.entries(map || {})) {
      if (v && typeof v === 'object') copy[k] = { ...v };
    }
    return copy;
  }

  function pushUndoSnapshot(groupKey = '') {
    const now = Date.now();
    if (groupKey && groupKey === lastUndoGroup && now - lastUndoAt < 450 && undoStack.length > 0) {
      lastUndoAt = now;
      return;
    }
    undoStack.push(cloneMap(currentMap));
    if (undoStack.length > 30) undoStack.shift();
    redoStack.length = 0;
    lastUndoAt = now;
    lastUndoGroup = groupKey;
    syncHistoryButtons(editorRefs());
  }

  function syncHistoryButtons(refs) {
    if (refs.undoBtn) refs.undoBtn.disabled = undoStack.length === 0;
    if (refs.redoBtn) refs.redoBtn.disabled = redoStack.length === 0;
    if (refs.pasteStyleBtn) refs.pasteStyleBtn.disabled = !copiedStyle;
  }

  function setSubTab(tabId) {
    const valid = new Set(['topbar', 'element', 'style', 'presets']);
    const next = valid.has(tabId) ? tabId : 'topbar';
    activeSubTab = next;
    syncSubTabs(editorRefs());
  }

  function syncSubTabs(refs) {
    if (refs.subTabs) {
      for (const btn of refs.subTabs.querySelectorAll('[data-comp-tab]')) {
        const active = btn.dataset.compTab === activeSubTab;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
        btn.tabIndex = active ? 0 : -1;
      }
    }
    if (refs.tabPanelTopbar) refs.tabPanelTopbar.hidden = activeSubTab !== 'topbar';
    if (refs.tabPanelElement) refs.tabPanelElement.hidden = activeSubTab !== 'element';
    if (refs.tabPanelStyle) refs.tabPanelStyle.hidden = activeSubTab !== 'style';
    if (refs.tabPanelPresets) refs.tabPanelPresets.hidden = activeSubTab !== 'presets';

    const showShared = activeSubTab !== 'topbar';
    if (refs.sharedHeader) refs.sharedHeader.hidden = !showShared;
    if (refs.sharedFooter) refs.sharedFooter.hidden = !showShared;

    if (refs.tabBadgeTopbar) {
      const n = currentTopbarButtons.length;
      refs.tabBadgeTopbar.hidden = n === 0;
      if (n > 0) refs.tabBadgeTopbar.textContent = String(n);
    }
    if (refs.tabBadgeElement) {
      const m = Object.keys(currentMap).length;
      refs.tabBadgeElement.hidden = m === 0;
      if (m > 0) refs.tabBadgeElement.textContent = String(m);
    }
  }

  function sendPatch(patch, targetId = selectedId, undoGroup = '') {
    if (!targetId) return;
    pushUndoSnapshot(undoGroup);
    const nextLocal = { ...(currentMap[targetId] || {}), ...patch };
    currentMap = { ...currentMap, [targetId]: nextLocal };
    window.octo?.cmd('uiCustomSet', { id: targetId, patch });
    syncHistoryButtons(editorRefs());
  }

  function replaceUiCustomMap(nextMap, undoGroup = '') {
    pushUndoSnapshot(undoGroup);
    currentMap = cloneMap(nextMap);
    window.octo?.cmd('uiCustomReplace', currentMap);
    syncHistoryButtons(editorRefs());
    renderEditor(currentMap, currentTopbarButtons, currentAppState);
  }

  function extractStyleSnapshot(cfg) {
    const out = {};
    for (const key of STYLE_KEYS) {
      if (cfg && cfg[key] !== undefined && cfg[key] !== '' && cfg[key] !== null) {
        out[key] = cfg[key];
      }
    }
    return out;
  }

  function applyStyleToComponent(baseCfg, styleObj) {
    const next = { ...(baseCfg || {}) };
    for (const key of STYLE_KEYS) delete next[key];
    for (const key of STYLE_KEYS) {
      if (styleObj[key] !== undefined && styleObj[key] !== '' && styleObj[key] !== null) {
        next[key] = styleObj[key];
      }
    }
    return next;
  }

  let colorProbeCtx = null;

  function cssColorToHex(raw) {
    const direct = normalizeHexInput(raw);
    if (direct) return direct;
    if (typeof raw !== 'string' || !raw.trim()) return '';
    if (!colorProbeCtx) {
      const c = document.createElement('canvas');
      c.width = 1;
      c.height = 1;
      colorProbeCtx = c.getContext('2d', { willReadFrequently: true });
    }
    if (!colorProbeCtx) return '';
    colorProbeCtx.clearRect(0, 0, 1, 1);
    colorProbeCtx.fillStyle = '#000000';
    colorProbeCtx.fillStyle = raw.trim();
    const normalized = colorProbeCtx.fillStyle;
    const hex = normalizeHexInput(normalized);
    if (hex) return hex;
    colorProbeCtx.fillRect(0, 0, 1, 1);
    const data = colorProbeCtx.getImageData(0, 0, 1, 1).data;
    const hexByte = (n) => n.toString(16).padStart(2, '0');
    return `#${hexByte(data[0])}${hexByte(data[1])}${hexByte(data[2])}`;
  }

  function normalizeHexInput(raw) {
    if (typeof raw !== 'string') return '';
    let clean = raw.trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(clean)) {
      clean = clean
        .split('')
        .map((c) => c + c)
        .join('');
    }
    return /^[0-9a-f]{6}$/i.test(clean) ? `#${clean.toLowerCase()}` : '';
  }

  function hexToHsl(hex) {
    const norm = normalizeHexInput(hex) || '#8c84a9';
    const num = parseInt(norm.slice(1), 16);
    const r = ((num >> 16) & 255) / 255;
    const g = ((num >> 8) & 255) / 255;
    const b = (num & 255) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l: Math.round(l * 100) };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return {
      h: Math.round((h * 60 + 360) % 360),
      s: Math.round(s * 100),
      l: Math.round(l * 100),
    };
  }

  function hslToHex(hVal, sVal, lVal) {
    const h = ((Number(hVal) % 360) + 360) % 360;
    const s = Math.min(100, Math.max(0, Number(sVal) || 0)) / 100;
    const l = Math.min(100, Math.max(0, Number(lVal) || 0)) / 100;
    const a = s * Math.min(l, 1 - l);
    const channel = (n) => {
      const k = (n + h / 30) % 12;
      const c = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
      return Math.round(255 * c)
        .toString(16)
        .padStart(2, '0');
    };
    return `#${channel(0)}${channel(8)}${channel(4)}`;
  }

  function paintSlider(rangeEl) {
    if (!rangeEl) return;
    const min = Number(rangeEl.min) || 0;
    const max = Number(rangeEl.max) || 100;
    const val = Number(rangeEl.value);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    rangeEl.style.setProperty('--slider-pct', `${Math.min(100, Math.max(0, pct)).toFixed(2)}%`);
  }

  function paintHslSliders(hueEl, satEl, lightEl, hsl) {
    if (!hsl) return;
    const hueHex = hslToHex(hsl.h, 100, 50);
    const satLow = hslToHex(hsl.h, 0, Math.min(82, Math.max(20, hsl.l)));
    const satHigh = hslToHex(hsl.h, 100, Math.min(72, Math.max(32, hsl.l)));
    const lightMid = hslToHex(hsl.h, hsl.s, 50);
    const currentHex = hslToHex(hsl.h, hsl.s, hsl.l);

    if (hueEl) {
      paintSlider(hueEl);
      hueEl.style.setProperty('--thumb-color', hueHex);
    }
    if (satEl) {
      paintSlider(satEl);
      satEl.style.setProperty('--sat-low', satLow);
      satEl.style.setProperty('--sat-high', satHigh);
      satEl.style.setProperty('--thumb-color', currentHex);
    }
    if (lightEl) {
      paintSlider(lightEl);
      lightEl.style.setProperty('--light-mid', lightMid);
      lightEl.style.setProperty('--thumb-color', currentHex);
    }
  }

  function readThemeDefaults() {
    const cs = getComputedStyle(document.documentElement);
    activeColorDefaults = {
      fg: cssColorToHex(cs.getPropertyValue('--md-on-surface')) || '#ddd2e0',
      bg: cssColorToHex(cs.getPropertyValue('--md-surface-container')) || '#2b263d',
      border: cssColorToHex(cs.getPropertyValue('--md-outline')) || '#8c84a9',
    };
  }

  function populatePageSelect(refs) {
    const lang = currentAppState?.language || 'ru';
    if (!refs.pageSelect) return;
    if (refs.pageSelect.dataset.lang === lang && refs.pageSelect.options.length > 0) return;
    refs.pageSelect.dataset.lang = lang;
    refs.pageSelect.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.dataset.i18nSkip = '1';
    allOpt.textContent = tr('Все страницы');
    refs.pageSelect.append(allOpt);
    for (const page of core.PAGE_LIST) {
      const opt = document.createElement('option');
      opt.value = page.id;
      opt.dataset.i18nSkip = '1';
      opt.textContent = tr(page.label);
      refs.pageSelect.append(opt);
    }
    refs.pageSelect.value = selectedPage;
  }

  function populateComponentSelect(refs) {
    if (!refs.select) return;
    const lang = currentAppState?.language || 'ru';
    const catalog = core.collectCatalog(false);
    const query = compFilterQuery.trim().toLowerCase();
    const pagesById = new Map(core.PAGE_LIST.map((p) => [p.id, tr(p.label)]));

    const items = catalog.list.filter((item) => {
      if (selectedPage !== 'all' && item.page !== selectedPage) return false;
      if (compFilterModifiedOnly && !currentMap[item.id]) return false;
      if (query) {
        const label = trLabel(item.label).toLowerCase();
        const pageName = (pagesById.get(item.page) || '').toLowerCase();
        if (
          !label.includes(query) &&
          !pageName.includes(query) &&
          !item.id.toLowerCase().includes(query)
        ) {
          return false;
        }
      }
      return true;
    });

    const modSig = compFilterModifiedOnly ? Object.keys(currentMap).sort().join(',') : 'all';
    const sig = `${lang}:${selectedPage}:${compFilterModifiedOnly ? 1 : 0}:${modSig}:${query}:${items.map((i) => i.id).join(',')}`;
    if (refs.select.dataset.listSig === sig) return;
    refs.select.dataset.listSig = sig;
    refs.select.replaceChildren();

    const grouped = new Map();
    for (const item of items) {
      const bucket = grouped.get(item.page) || [];
      bucket.push(item);
      grouped.set(item.page, bucket);
    }

    for (const page of core.PAGE_LIST) {
      const groupItems = grouped.get(page.id);
      if (!groupItems || !groupItems.length) continue;
      const optgroup = document.createElement('optgroup');
      optgroup.label = tr(page.label);
      for (const comp of groupItems) {
        const option = document.createElement('option');
        option.value = comp.id;
        option.dataset.i18nSkip = '1';
        option.textContent = trLabel(comp.label);
        optgroup.append(option);
      }
      refs.select.append(optgroup);
    }

    if (items.length && !items.some((item) => item.id === selectedId)) {
      selectedId = items[0].id;
    }
    if (selectedId && items.some((item) => item.id === selectedId)) {
      refs.select.value = selectedId;
    }
  }

  function filterIconGrid(grid, query, category = 'all') {
    if (!grid) return;
    const q = String(query || '')
      .trim()
      .toLowerCase();
    for (const btn of grid.children) {
      const catOk = category === 'all' || btn.dataset.iconCategory === category;
      const text = `${btn.dataset.iconSearch || ''}`.toLowerCase();
      const qOk = !q || text.includes(q);
      btn.hidden = !(catOk && qOk);
    }
  }

  function populateIconGrids(refs) {
    const fillPresetGrid = (grid, attr) => {
      if (!grid || grid.children.length) return;
      grid.replaceChildren(
        ...core.ICON_PRESETS.map((preset) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'comp-icon-btn';
          btn.dataset[attr] = preset.id;
          btn.dataset.iconCategory = preset.category || 'tools';
          btn.dataset.iconSearch = `${preset.id} ${preset.label} ${tr(preset.label)}`;
          btn.title = tr(preset.label);
          btn.setAttribute('aria-label', tr(preset.label));
          const svg = core.buildSvgIcon(preset.id);
          if (svg) btn.append(svg);
          return btn;
        }),
      );
    };

    const fillEmojiGrid = (grid, attr) => {
      if (!grid || grid.children.length) return;
      grid.replaceChildren(
        ...core.EMOJI_PRESETS.map((emoji) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'comp-emoji-chip';
          btn.dataset[attr] = emoji;
          btn.setAttribute('data-i18n-skip', '');
          btn.textContent = emoji;
          return btn;
        }),
      );
    };

    fillPresetGrid(refs.iconPresetGrid, 'iconPreset');
    fillEmojiGrid(refs.iconEmojiChips, 'emoji');
    fillPresetGrid(refs.tbIconGrid, 'tbIconPreset');
    fillEmojiGrid(refs.tbEmojiChips, 'tbEmoji');
    filterIconGrid(refs.iconPresetGrid, iconSearchQuery, iconCategoryFilter);
    filterIconGrid(refs.tbIconGrid, tbIconSearchQuery, 'all');
  }

  function populatePresetsCards(refs) {
    const lang = currentAppState?.language || 'ru';
    if (refs.tbPresetsGrid && refs.tbPresetsGrid.dataset.lang !== lang) {
      refs.tbPresetsGrid.dataset.lang = lang;
      refs.tbPresetsGrid.replaceChildren(
        ...TOPBAR_LAYOUT_PRESETS.map((preset) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'tb-preset-card';
          btn.dataset.tbLayoutPreset = preset.id;
          const title = document.createElement('span');
          title.className = 'tb-preset-title';
          title.textContent = tr(preset.title);
          const desc = document.createElement('span');
          desc.className = 'tb-preset-desc';
          desc.textContent = tr(preset.desc);
          btn.append(title, desc);
          return btn;
        }),
      );
    }

    if (refs.stylePresetsGrid && refs.stylePresetsGrid.dataset.lang !== lang) {
      refs.stylePresetsGrid.dataset.lang = lang;
      refs.stylePresetsGrid.replaceChildren(
        ...COMPONENT_STYLE_PRESETS.map((preset) => {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'comp-preset-card';
          card.dataset.compStylePreset = preset.id;
          const sample = document.createElement('span');
          sample.className = 'comp-preset-sample';
          sample.textContent = tr(preset.name);
          core.applyVisualStyles(`preset:${preset.id}`, sample, preset.style);
          const name = document.createElement('span');
          name.className = 'comp-preset-name';
          name.textContent = tr(preset.name);
          card.append(sample, name);
          return card;
        }),
      );
    }
  }

  function populateTopbarActions(refs, appState) {
    if (!refs.tbAction) return;
    const lang = appState?.language || 'ru';
    const pluginCmds = Array.isArray(appState?.plugins?.commands) ? appState.plugins.commands : [];
    const sig = `${lang}#${pluginCmds.map((c) => `${c.id}:${c.title}`).join('|')}`;
    if (refs.tbAction.dataset.actionSig === sig && refs.tbAction.options.length > 0) return;
    refs.tbAction.dataset.actionSig = sig;
    const prev = refs.tbAction.value;
    refs.tbAction.replaceChildren();

    for (const group of TOPBAR_ACTION_GROUPS) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = tr(group.label);
      for (const item of group.items) {
        const opt = document.createElement('option');
        opt.value = item.cmd;
        opt.dataset.i18nSkip = '1';
        opt.textContent = tr(item.label);
        optgroup.append(opt);
      }
      refs.tbAction.append(optgroup);
    }

    if (pluginCmds.length) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = tr('Команды плагинов');
      for (const cmd of pluginCmds) {
        const opt = document.createElement('option');
        opt.value = cmd.id;
        opt.dataset.i18nSkip = '1';
        opt.textContent = `${cmd.title} · ${cmd.pluginName}`;
        optgroup.append(opt);
      }
      refs.tbAction.append(optgroup);
    }

    refs.tbAction.value = prev || 'screenshot';
  }

  function syncTopbarDraftForm(refs) {
    if (!refs.tbAction) return;
    const cmd = refs.tbAction.value;
    if (refs.tbUrlRow) refs.tbUrlRow.hidden = cmd !== 'openUrl';
    if (refs.tbIconType && document.activeElement !== refs.tbIconType) {
      refs.tbIconType.value = draftBtnIconType;
    }
    if (refs.tbIconPresetWrap) refs.tbIconPresetWrap.hidden = draftBtnIconType !== 'preset';
    if (refs.tbIconEmojiWrap) refs.tbIconEmojiWrap.hidden = draftBtnIconType !== 'emoji';
    if (refs.tbIconFileWrap) refs.tbIconFileWrap.hidden = draftBtnIconType !== 'file';

    if (refs.tbIconGrid) {
      for (const btn of refs.tbIconGrid.children) {
        btn.classList.toggle(
          'is-active',
          draftBtnIconType === 'preset' && btn.dataset.tbIconPreset === draftBtnIconValue,
        );
      }
    }
    if (refs.tbIconEmoji && document.activeElement !== refs.tbIconEmoji) {
      refs.tbIconEmoji.value = draftBtnIconType === 'emoji' ? draftBtnIconValue : '';
    }

    const activeId = editingTopbarId || draftBtnId;
    const pending = currentAppState?.pendingTopbarIcon;
    const existing = editingTopbarId
      ? currentTopbarButtons.find((item) => item.id === editingTopbarId)
      : null;
    if (refs.tbIconFileName) {
      const fileLabel =
        pending && pending.id === activeId
          ? pending.fileName
          : existing && existing.iconType === 'file'
            ? existing.iconValue
            : tr('Файл не выбран');
      refs.tbIconFileName.textContent = fileLabel;
    }

    if (refs.tbSubmit) {
      refs.tbSubmit.textContent = editingTopbarId ? tr('Сохранить кнопку') : tr('Добавить кнопку');
    }
    if (refs.tbCancelEdit) {
      refs.tbCancelEdit.hidden = !editingTopbarId;
    }
  }

  function resetTopbarDraft(refs) {
    editingTopbarId = '';
    draftBtnId = `tb_${Date.now().toString(36)}`;
    draftBtnIconType = 'preset';
    draftBtnIconValue = TOPBAR_ACTION_MAP.get(refs.tbAction?.value)?.icon || 'camera';
    if (refs.tbLabel) refs.tbLabel.value = '';
    if (refs.tbTooltip) refs.tbTooltip.value = '';
    if (refs.tbBadge) refs.tbBadge.value = '';
    if (refs.tbAccentHex) refs.tbAccentHex.value = '';
    if (refs.tbAccentColor) refs.tbAccentColor.value = activeColorDefaults.bg || '#8c84a9';
    if (refs.tbAccentReset) refs.tbAccentReset.disabled = true;
    if (refs.tbUrl) refs.tbUrl.value = '';
    if (refs.tbSlot) refs.tbSlot.value = 'extra';
    syncTopbarDraftForm(refs);
  }

  function renderTopbarManager(refs) {
    if (refs.tbBuiltinChips) {
      const builtinSig = `${currentAppState?.language || 'ru'}#${TOPBAR_BUILTIN_ITEMS.map((item) =>
        currentMap[item.id]?.hidden === true ? '0' : '1',
      ).join('')}`;
      if (refs.tbBuiltinChips.dataset.tbBuiltinSig !== builtinSig) {
        refs.tbBuiltinChips.dataset.tbBuiltinSig = builtinSig;
        refs.tbBuiltinChips.replaceChildren(
          ...TOPBAR_BUILTIN_ITEMS.map((item) => {
            const isHidden = currentMap[item.id]?.hidden === true;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `tb-builtin-chip${isHidden ? ' is-off' : ' is-on'}`;
            btn.dataset.tbToggleBuiltin = item.id;
            btn.setAttribute('aria-pressed', String(!isHidden));
            btn.textContent = tr(item.label);
            return btn;
          }),
        );
      }
    }

    if (refs.tbBuiltinShowAll) {
      const anyBuiltinHidden = TOPBAR_BUILTIN_ITEMS.some(
        (item) => currentMap[item.id]?.hidden === true,
      );
      refs.tbBuiltinShowAll.disabled = !anyBuiltinHidden;
    }

    if (refs.tbCustomList) {
      const customSig = `${currentAppState?.language || 'ru'}#${currentTopbarButtons.length}#${topbarButtonSignature(currentTopbarButtons, currentAppState)}`;
      if (refs.tbCustomList.dataset.tbCustomSig !== customSig) {
        refs.tbCustomList.dataset.tbCustomSig = customSig;
        refs.tbCustomList.replaceChildren(
          ...currentTopbarButtons.map((btn, index) => {
            const isSep = btn.cmd === 'separator';
            const row = document.createElement('div');
            row.className = `tb-custom-row${isSep ? ' tb-custom-row--sep' : ''}`;
            row.dataset.tbRowId = btn.id;
            row.draggable = true;

            const iconWrap = document.createElement('span');
            iconWrap.className = 'tb-custom-ico';
            if (isSep) {
              iconWrap.textContent = '│';
            } else if (btn.iconType === 'preset') {
              const svg = core.buildSvgIcon(btn.iconValue || 'sparkle');
              if (svg) iconWrap.append(svg);
            } else if (btn.iconType === 'emoji') {
              iconWrap.textContent = btn.iconValue || '✨';
            } else if (btn.iconType === 'file' && btn.iconDataUrl) {
              const img = document.createElement('img');
              img.src = btn.iconDataUrl;
              img.alt = '';
              iconWrap.append(img);
            } else {
              iconWrap.textContent = '•';
            }
            if (btn.accentColor && !isSep) {
              iconWrap.style.background = btn.accentColor;
              iconWrap.style.color = '#ffffff';
            }

            const info = document.createElement('div');
            info.className = 'tb-custom-info';
            const title = document.createElement('span');
            title.className = 'tb-custom-title';
            title.textContent = isSep
              ? tr('Разделитель')
              : btn.label || btn.tooltip || actionDisplayName(btn, currentAppState);
            const sub = document.createElement('span');
            sub.className = 'tb-custom-sub';
            const slotLabel = btn.slot || 'extra';
            const badgePart = btn.badge ? ` · [${btn.badge}]` : '';
            sub.textContent = isSep
              ? slotLabel
              : `${actionDisplayName(btn, currentAppState)}${badgePart}`;
            info.append(title, sub);

            const actions = document.createElement('div');
            actions.className = 'tb-custom-actions';

            const mkBtn = (text, act, titleText, disabled = false) => {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'tb-mini-btn';
              b.dataset.tbAct = act;
              b.dataset.tbId = btn.id;
              b.title = tr(titleText);
              b.setAttribute('aria-label', tr(titleText));
              b.textContent = text;
              b.disabled = disabled;
              return b;
            };

            actions.append(
              mkBtn('↑', 'up', 'Выше', index === 0),
              mkBtn('↓', 'down', 'Ниже', index === currentTopbarButtons.length - 1),
            );
            if (!isSep) {
              actions.append(mkBtn('✎', 'edit', 'Изменить'), mkBtn('🎨', 'style', 'Оформление'));
            }
            actions.append(mkBtn('✕', 'remove', 'Удалить'));

            row.append(iconWrap, info, actions);
            return row;
          }),
        );
      }
    }

    if (refs.tbCustomEmpty) refs.tbCustomEmpty.hidden = currentTopbarButtons.length > 0;
    if (refs.tbResetAll) refs.tbResetAll.disabled = currentTopbarButtons.length === 0;
    syncTopbarDraftForm(refs);
  }

  // --- Интерактивный выбор элемента кликом ----------------------------------

  function updatePickerHighlight(target) {
    const refs = editorRefs();
    if (!refs.pickerHighlight || !refs.pickerTag) return;
    if (!target) {
      refs.pickerHighlight.hidden = true;
      return;
    }
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      refs.pickerHighlight.hidden = true;
      return;
    }
    refs.pickerHighlight.hidden = false;
    refs.pickerHighlight.style.left = `${Math.round(rect.left)}px`;
    refs.pickerHighlight.style.top = `${Math.round(rect.top)}px`;
    refs.pickerHighlight.style.width = `${Math.round(rect.width)}px`;
    refs.pickerHighlight.style.height = `${Math.round(rect.height)}px`;

    const compId = target.dataset.uiCompId || '';
    const pageId = target.dataset.uiPageId || '';
    const catalog = core.collectCatalog(false);
    const meta = catalog.byId.get(compId);
    const pageTitle = core.PAGE_LIST.find((p) => p.id === pageId)?.label || pageId;
    const text = meta ? `${tr(pageTitle)} → ${trLabel(meta.label)}` : compId;
    refs.pickerTag.textContent = text;
    refs.pickerTag.classList.toggle('is-below', rect.top < 32);
    if (refs.pickerStatus) refs.pickerStatus.textContent = text;
  }

  function findPickableTarget(rawTarget) {
    if (!rawTarget || rawTarget.nodeType !== 1) return null;
    if (rawTarget.closest('#compPickerBar, #compPickerHighlight')) return null;

    // Если кликнули по кастомному триггеру <select>, сопоставляем со скрытым <select>.
    const selectWrap = rawTarget.closest('.octo-select');
    if (selectWrap) {
      const nativeSelect = selectWrap.querySelector('select[data-ui-comp-id]');
      if (nativeSelect) return nativeSelect;
    }

    const hit = rawTarget.closest('[data-ui-comp-id]');
    if (!hit) return null;
    return hit;
  }

  function onPickerPointerMove(event) {
    if (!pickerActive) return;
    const target = findPickableTarget(event.target);
    if (target === pickerHoveredEl) return;
    pickerHoveredEl = target;
    updatePickerHighlight(target);
  }

  function onPickerClick(event) {
    if (!pickerActive) return;
    if (event.target.closest('#compPickerBar')) return;
    if (event.altKey) return;

    const target = findPickableTarget(event.target);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();

    const compId = target.dataset.uiCompId;
    const pageId = target.dataset.uiPageId || 'all';
    stopPicker(true);
    if (compId) {
      cancelPendingInputTimers();
      selectedPage = pageId;
      selectedId = compId;
      compFilterQuery = '';
      if (activeSubTab === 'topbar' || activeSubTab === 'presets') {
        activeSubTab = 'element';
      }
      const refs = editorRefs();
      if (refs.searchInput) refs.searchInput.value = '';
      if (refs.pageSelect) refs.pageSelect.value = selectedPage;
      pendingIconType = '';
      pendingFontPreset = '';
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    }
  }

  function onPickerKeyDown(event) {
    if (!pickerActive) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      stopPicker(true);
    }
  }

  function startPicker() {
    if (pickerActive) return;
    core.collectCatalog(true);
    pickerActive = true;
    pickerHoveredEl = null;
    window.octo?.cmd('uiPickerActive', true);

    const refs = editorRefs();
    const panel = $('panel');
    const minimizeByDefault =
      selectedPage === 'titlebar' ||
      selectedPage === 'sidenav' ||
      selectedPage === 'findbar' ||
      selectedPage === 'minibars';
    if (panel) panel.classList.toggle('is-picker-minimized', minimizeByDefault);
    if (refs.pickerBar) refs.pickerBar.hidden = false;
    if (refs.pickerTogglePanel && panel) {
      refs.pickerTogglePanel.textContent = panel.classList.contains('is-picker-minimized')
        ? tr('Показать панель')
        : tr('Скрыть панель');
    }
    if (refs.pickerStatus) {
      refs.pickerStatus.textContent = tr('Кликните на любой элемент · Alt+клик нажимает кнопку');
    }

    document.addEventListener('pointermove', onPickerPointerMove, true);
    document.addEventListener('click', onPickerClick, true);
    document.addEventListener('keydown', onPickerKeyDown, true);
  }

  function stopPicker(restorePanel = true) {
    if (!pickerActive) return;
    pickerActive = false;
    pickerHoveredEl = null;
    window.octo?.cmd('uiPickerActive', false);

    document.removeEventListener('pointermove', onPickerPointerMove, true);
    document.removeEventListener('click', onPickerClick, true);
    document.removeEventListener('keydown', onPickerKeyDown, true);

    const refs = editorRefs();
    if (refs.pickerBar) refs.pickerBar.hidden = true;
    if (refs.pickerHighlight) refs.pickerHighlight.hidden = true;
    if (restorePanel) $('panel')?.classList.remove('is-picker-minimized');
  }

  function bindEditor() {
    if (editorBound) return;
    const refs = editorRefs();
    if (!refs.select) return;
    editorBound = true;

    core.collectCatalog(true);
    populatePageSelect(refs);
    populateComponentSelect(refs);
    populateIconGrids(refs);
    populatePresetsCards(refs);
    populateTopbarActions(refs, currentAppState);

    // --- Под-вкладки, Undo/Redo, Copy/Paste стиля ---
    refs.subTabs?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-comp-tab]');
      if (!btn) return;
      setSubTab(btn.dataset.compTab);
    });

    refs.subTabs?.addEventListener('keydown', (event) => {
      const tabs = [...refs.subTabs.querySelectorAll('[data-comp-tab]')];
      if (!tabs.length) return;
      const cur = Math.max(0, tabs.indexOf(document.activeElement));
      const isRtl = document.documentElement.dir === 'rtl';
      let next = cur;
      if (event.key === 'ArrowRight') next += isRtl ? -1 : 1;
      else if (event.key === 'ArrowLeft') next += isRtl ? 1 : -1;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      if (!target) return;
      setSubTab(target.dataset.compTab);
      target.focus();
    });

    refs.undoBtn?.addEventListener('click', () => {
      if (!undoStack.length) return;
      cancelPendingInputTimers();
      redoStack.push(cloneMap(currentMap));
      const prev = undoStack.pop();
      currentMap = cloneMap(prev);
      window.octo?.cmd('uiCustomReplace', currentMap);
      syncHistoryButtons(refs);
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    });

    refs.redoBtn?.addEventListener('click', () => {
      if (!redoStack.length) return;
      cancelPendingInputTimers();
      undoStack.push(cloneMap(currentMap));
      const next = redoStack.pop();
      currentMap = cloneMap(next);
      window.octo?.cmd('uiCustomReplace', currentMap);
      syncHistoryButtons(refs);
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    });

    refs.copyStyleBtn?.addEventListener('click', () => {
      copiedStyle = extractStyleSnapshot(currentMap[selectedId]);
      syncHistoryButtons(refs);
    });

    refs.pasteStyleBtn?.addEventListener('click', () => {
      if (!copiedStyle || !selectedId) return;
      const merged = applyStyleToComponent(currentMap[selectedId], copiedStyle);
      const nextMap = cloneMap(currentMap);
      if (Object.keys(merged).length > 0) nextMap[selectedId] = merged;
      else delete nextMap[selectedId];
      replaceUiCustomMap(nextMap, 'paste');
    });

    refs.previewStateTabs?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-preview-state]');
      if (!btn) return;
      previewState = btn.dataset.previewState || 'normal';
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    });

    // --- Конструктор кнопок верхней полосы ---
    refs.tbPresetsGrid?.addEventListener('click', (event) => {
      const card = event.target.closest('[data-tb-layout-preset]');
      if (!card) return;
      const preset = TOPBAR_LAYOUT_PRESETS.find((p) => p.id === card.dataset.tbLayoutPreset);
      if (!preset) return;
      const uiCustomPatch = {};
      if (Array.isArray(preset.hiddenBuiltins)) {
        for (const id of preset.hiddenBuiltins) {
          uiCustomPatch[id] = { hidden: true };
        }
      }
      resetTopbarDraft(refs);
      window.octo?.cmd('topbarButtonsReplace', {
        buttons: preset.buttons,
        resetBuiltinHidden: preset.resetBuiltinHidden === true,
        uiCustomPatch,
        toast: `${tr('Пресет полосы')}: ${tr(preset.title)}`,
      });
    });

    refs.tbBuiltinShowAll?.addEventListener('click', () => {
      const nextMap = cloneMap(currentMap);
      for (const item of TOPBAR_BUILTIN_ITEMS) {
        if (nextMap[item.id]?.hidden) {
          const copy = { ...nextMap[item.id] };
          delete copy.hidden;
          if (Object.keys(copy).length > 0) nextMap[item.id] = copy;
          else delete nextMap[item.id];
        }
      }
      replaceUiCustomMap(nextMap, 'show-all-builtins');
    });

    refs.tbAddSepBtn?.addEventListener('click', () => {
      const slot = refs.tbSlot?.value || 'extra';
      window.octo?.cmd('topbarButtonAdd', {
        id: `sep_${Date.now().toString(36)}`,
        cmd: 'separator',
        slot,
      });
    });

    refs.tbBuiltinChips?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tb-toggle-builtin]');
      if (!btn) return;
      const id = btn.dataset.tbToggleBuiltin;
      const nextHidden = !(currentMap[id]?.hidden === true);
      sendPatch({ hidden: nextHidden }, id, 'tb-builtin');
    });

    refs.tbCustomList?.addEventListener('dragstart', (event) => {
      const row = event.target.closest('[data-tb-row-id]');
      if (!row) return;
      dragTopbarId = row.dataset.tbRowId || '';
      row.classList.add('is-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', dragTopbarId);
      }
    });

    refs.tbCustomList?.addEventListener('dragover', (event) => {
      const row = event.target.closest('[data-tb-row-id]');
      if (!row || !dragTopbarId || row.dataset.tbRowId === dragTopbarId) return;
      event.preventDefault();
      for (const node of refs.tbCustomList.children) node.classList.remove('is-drag-over');
      row.classList.add('is-drag-over');
    });

    refs.tbCustomList?.addEventListener('dragleave', (event) => {
      const row = event.target.closest('[data-tb-row-id]');
      row?.classList.remove('is-drag-over');
    });

    refs.tbCustomList?.addEventListener('drop', (event) => {
      event.preventDefault();
      const targetRow = event.target.closest('[data-tb-row-id]');
      for (const node of refs.tbCustomList.children) {
        node.classList.remove('is-drag-over', 'is-dragging');
      }
      const targetId = targetRow?.dataset.tbRowId || '';
      if (!dragTopbarId || !targetId || dragTopbarId === targetId) {
        dragTopbarId = '';
        return;
      }
      const ids = currentTopbarButtons.map((b) => b.id);
      const fromIdx = ids.indexOf(dragTopbarId);
      const toIdx = ids.indexOf(targetId);
      dragTopbarId = '';
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = ids.splice(fromIdx, 1);
      ids.splice(toIdx, 0, moved);
      window.octo?.cmd('topbarButtonsReorder', { ids });
    });

    refs.tbCustomList?.addEventListener('dragend', () => {
      dragTopbarId = '';
      for (const node of refs.tbCustomList.children) {
        node.classList.remove('is-drag-over', 'is-dragging');
      }
    });

    refs.tbCustomList?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tb-act]');
      if (!btn) return;
      const act = btn.dataset.tbAct;
      const id = btn.dataset.tbId;
      if (!id) return;
      if (act === 'up') window.octo?.cmd('topbarButtonMove', { id, dir: -1 });
      else if (act === 'down') window.octo?.cmd('topbarButtonMove', { id, dir: 1 });
      else if (act === 'remove') {
        if (editingTopbarId === id) resetTopbarDraft(refs);
        window.octo?.cmd('topbarButtonRemove', id);
      } else if (act === 'style') {
        cancelPendingInputTimers();
        selectedPage = 'titlebar';
        selectedId = `customBtn:${id}`;
        if (refs.pageSelect) refs.pageSelect.value = 'titlebar';
        activeSubTab = 'style';
        renderEditor(currentMap, currentTopbarButtons, currentAppState);
      } else if (act === 'edit') {
        const entry = currentTopbarButtons.find((item) => item.id === id);
        if (!entry || entry.cmd === 'separator') return;
        editingTopbarId = id;
        if (refs.tbAction) refs.tbAction.value = entry.cmd;
        if (refs.tbUrl) refs.tbUrl.value = entry.cmd === 'openUrl' ? entry.payload || '' : '';
        if (refs.tbLabel) refs.tbLabel.value = entry.label || '';
        if (refs.tbTooltip) refs.tbTooltip.value = entry.tooltip || '';
        if (refs.tbBadge) refs.tbBadge.value = entry.badge || '';
        if (refs.tbAccentHex) refs.tbAccentHex.value = entry.accentColor || '';
        if (refs.tbAccentColor) {
          refs.tbAccentColor.value = entry.accentColor || activeColorDefaults.bg || '#8c84a9';
        }
        if (refs.tbAccentReset) refs.tbAccentReset.disabled = !entry.accentColor;
        if (refs.tbSlot) refs.tbSlot.value = entry.slot || 'extra';
        draftBtnIconType = entry.iconType || 'preset';
        draftBtnIconValue = entry.iconValue || 'sparkle';
        syncTopbarDraftForm(refs);
      }
    });

    refs.tbAccentColor?.addEventListener('input', () => {
      if (refs.tbAccentHex) refs.tbAccentHex.value = refs.tbAccentColor.value;
      if (refs.tbAccentReset) refs.tbAccentReset.disabled = false;
    });

    refs.tbAccentHex?.addEventListener('change', () => {
      const hex = normalizeHexInput(refs.tbAccentHex.value);
      if (hex) {
        refs.tbAccentHex.value = hex;
        if (refs.tbAccentColor) refs.tbAccentColor.value = hex;
        if (refs.tbAccentReset) refs.tbAccentReset.disabled = false;
      } else if (!refs.tbAccentHex.value.trim()) {
        if (refs.tbAccentReset) refs.tbAccentReset.disabled = true;
      }
    });

    refs.tbAccentReset?.addEventListener('click', () => {
      if (refs.tbAccentHex) refs.tbAccentHex.value = '';
      if (refs.tbAccentColor) refs.tbAccentColor.value = activeColorDefaults.bg || '#8c84a9';
      refs.tbAccentReset.disabled = true;
    });

    refs.tbIconSearch?.addEventListener('input', () => {
      tbIconSearchQuery = refs.tbIconSearch.value;
      filterIconGrid(refs.tbIconGrid, tbIconSearchQuery, 'all');
    });

    refs.tbAction?.addEventListener('change', () => {
      const info = TOPBAR_ACTION_MAP.get(refs.tbAction.value);
      if (!editingTopbarId && info?.icon && draftBtnIconType === 'preset') {
        draftBtnIconValue = info.icon;
      }
      syncTopbarDraftForm(refs);
    });

    refs.tbIconType?.addEventListener('change', () => {
      draftBtnIconType = refs.tbIconType.value;
      if (draftBtnIconType === 'preset' && !draftBtnIconValue) draftBtnIconValue = 'sparkle';
      syncTopbarDraftForm(refs);
    });

    refs.tbIconGrid?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tb-icon-preset]');
      if (!btn) return;
      draftBtnIconType = 'preset';
      draftBtnIconValue = btn.dataset.tbIconPreset;
      syncTopbarDraftForm(refs);
    });

    refs.tbEmojiChips?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tb-emoji]');
      if (!btn) return;
      draftBtnIconType = 'emoji';
      draftBtnIconValue = btn.dataset.tbEmoji;
      syncTopbarDraftForm(refs);
    });

    refs.tbIconEmoji?.addEventListener('input', () => {
      draftBtnIconType = 'emoji';
      draftBtnIconValue = refs.tbIconEmoji.value.trim();
    });

    refs.tbIconPickBtn?.addEventListener('click', () => {
      draftBtnIconType = 'file';
      const targetId = editingTopbarId || draftBtnId;
      window.octo?.cmd('topbarButtonIconPick', { id: targetId });
      syncTopbarDraftForm(refs);
    });

    refs.tbSubmit?.addEventListener('click', () => {
      const cmd = refs.tbAction?.value || 'screenshot';
      const urlVal = refs.tbUrl?.value.trim() || '';
      if (cmd === 'openUrl' && !urlVal) {
        refs.tbUrl?.focus();
        return;
      }
      const label = refs.tbLabel?.value.trim() || '';
      const tooltip = refs.tbTooltip?.value.trim() || '';
      const badge = refs.tbBadge?.value.trim() || '';
      const accentColor = normalizeHexInput(refs.tbAccentHex?.value || '');
      const slot = refs.tbSlot?.value || 'extra';
      const iconType = draftBtnIconType;
      const activeId = editingTopbarId || draftBtnId;
      const pending = currentAppState?.pendingTopbarIcon;
      let iconValue = draftBtnIconValue;
      if (iconType === 'emoji') iconValue = refs.tbIconEmoji?.value.trim() || draftBtnIconValue;
      else if (iconType === 'file') {
        iconValue =
          pending && pending.id === activeId ? pending.fileName : draftBtnIconValue || 'icon.png';
      }

      const payloadObj = {
        id: activeId,
        cmd,
        payload: cmd === 'openUrl' ? urlVal : undefined,
        label,
        tooltip,
        badge,
        accentColor,
        slot,
        iconType,
        iconValue,
      };

      if (editingTopbarId) {
        window.octo?.cmd('topbarButtonUpdate', { id: editingTopbarId, patch: payloadObj });
      } else {
        window.octo?.cmd('topbarButtonAdd', payloadObj);
      }
      resetTopbarDraft(refs);
    });

    refs.tbCancelEdit?.addEventListener('click', () => resetTopbarDraft(refs));
    refs.tbResetAll?.addEventListener('click', () => {
      resetTopbarDraft(refs);
      window.octo?.cmd('topbarButtonsReset');
    });

    // --- Выбор страницы, фильтрация и пипетка ---
    refs.pageSelect?.addEventListener('change', () => {
      selectedPage = refs.pageSelect.value || 'all';
      pendingIconType = '';
      pendingFontPreset = '';
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    });

    refs.searchInput?.addEventListener('input', () => {
      compFilterQuery = refs.searchInput.value;
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    });

    refs.filterModifiedOnly?.addEventListener('click', () => {
      compFilterModifiedOnly = !compFilterModifiedOnly;
      refs.filterModifiedOnly.classList.toggle('is-active', compFilterModifiedOnly);
      refs.filterModifiedOnly.setAttribute('aria-pressed', String(compFilterModifiedOnly));
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    });

    refs.iconSearch?.addEventListener('input', () => {
      iconSearchQuery = refs.iconSearch.value;
      filterIconGrid(refs.iconPresetGrid, iconSearchQuery, iconCategoryFilter);
    });

    refs.iconCatChips?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-icon-cat]');
      if (!btn) return;
      iconCategoryFilter = btn.dataset.iconCat || 'all';
      for (const chip of refs.iconCatChips.children) {
        chip.classList.toggle('is-active', chip.dataset.iconCat === iconCategoryFilter);
      }
      filterIconGrid(refs.iconPresetGrid, iconSearchQuery, iconCategoryFilter);
    });

    refs.pickElementBtn?.addEventListener('click', startPicker);
    refs.pickerCancel?.addEventListener('click', () => stopPicker(true));
    refs.pickerTogglePanel?.addEventListener('click', () => {
      const panel = $('panel');
      if (!panel) return;
      panel.classList.toggle('is-picker-minimized');
      if (refs.pickerTogglePanel) {
        refs.pickerTogglePanel.textContent = panel.classList.contains('is-picker-minimized')
          ? tr('Показать панель')
          : tr('Скрыть панель');
      }
    });

    // --- Основной редактор выбранного элемента ---
    refs.select.addEventListener('change', () => {
      cancelPendingInputTimers();
      selectedId = refs.select.value;
      pendingIconType = '';
      pendingFontPreset = '';
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    });

    refs.chips?.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-comp-chip]');
      if (!chip) return;
      const targetId = chip.dataset.compChip;
      const meta = core.collectCatalog(false).byId.get(targetId);
      if (meta && selectedPage !== 'all' && meta.page !== selectedPage) {
        selectedPage = meta.page;
        if (refs.pageSelect) refs.pageSelect.value = selectedPage;
      }
      cancelPendingInputTimers();
      selectedId = targetId;
      pendingIconType = '';
      pendingFontPreset = '';
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    });

    const pushLabel = (targetId = selectedId, value = refs.labelInput.value) => {
      clearTimeout(labelTimer);
      labelTimer = null;
      sendPatch({ label: value }, targetId);
    };
    refs.labelInput?.addEventListener('input', () => {
      clearTimeout(labelTimer);
      const targetId = selectedId;
      const value = refs.labelInput.value;
      labelTimer = setTimeout(() => pushLabel(targetId, value), 140);
    });
    refs.labelInput?.addEventListener('change', () => pushLabel());

    const pushTooltip = (targetId = selectedId, value = refs.tooltipInput.value) => {
      clearTimeout(tipTimer);
      tipTimer = null;
      sendPatch({ tooltip: value }, targetId);
    };
    refs.tooltipInput?.addEventListener('input', () => {
      clearTimeout(tipTimer);
      const targetId = selectedId;
      const value = refs.tooltipInput.value;
      tipTimer = setTimeout(() => pushTooltip(targetId, value), 140);
    });
    refs.tooltipInput?.addEventListener('change', () => pushTooltip());

    refs.hiddenRow?.addEventListener('click', () => {
      const next = !(currentMap[selectedId]?.hidden === true);
      sendPatch({ hidden: next });
    });

    refs.iconType?.addEventListener('change', () => {
      const nextType = refs.iconType.value;
      pendingIconType = nextType === 'emoji' || nextType === 'file' ? nextType : '';
      if (nextType === 'preset') {
        const curVal =
          currentMap[selectedId]?.iconType === 'preset' ? currentMap[selectedId]?.iconValue : '';
        sendPatch({ iconType: 'preset', iconValue: curVal || core.ICON_PRESETS[0].id });
      } else if (nextType === 'file') {
        if (currentMap[selectedId]?.iconDataUrl) {
          sendPatch({ iconType: 'file' });
        } else {
          window.octo?.cmd('uiCustomIconPick', { id: selectedId });
        }
      } else if (nextType === 'emoji') {
        const curEmoji =
          currentMap[selectedId]?.iconType === 'emoji'
            ? currentMap[selectedId]?.iconValue || ''
            : '';
        if (curEmoji) sendPatch({ iconType: 'emoji', iconValue: curEmoji });
        else sendPatch({ iconType: 'default', iconValue: '' });
      } else {
        sendPatch({ iconType: nextType, iconValue: '' });
      }
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    });

    refs.iconPresetGrid?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-icon-preset]');
      if (!btn) return;
      pendingIconType = '';
      sendPatch({ iconType: 'preset', iconValue: btn.dataset.iconPreset });
    });

    refs.iconEmojiInput?.addEventListener('input', () => {
      clearTimeout(emojiTimer);
      const targetId = selectedId;
      const val = refs.iconEmojiInput.value.trim();
      emojiTimer = setTimeout(() => {
        emojiTimer = null;
        if (val) pendingIconType = '';
        sendPatch({ iconType: val ? 'emoji' : 'default', iconValue: val }, targetId);
      }, 120);
    });

    refs.iconEmojiChips?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-emoji]');
      if (!btn) return;
      pendingIconType = '';
      refs.iconEmojiInput.value = btn.dataset.emoji;
      sendPatch({ iconType: 'emoji', iconValue: btn.dataset.emoji });
    });

    refs.iconPickBtn?.addEventListener('click', () => {
      window.octo?.cmd('uiCustomIconPick', { id: selectedId });
    });

    const bindColorField = (picker, hexInput, resetBtn, fieldKey) => {
      picker?.addEventListener('focus', () => {
        activeCompColorRole = fieldKey;
        renderEditor(currentMap, currentTopbarButtons, currentAppState);
      });
      picker?.addEventListener('input', () => {
        const val = picker.value;
        activeCompColorRole = fieldKey;
        if (hexInput) hexInput.value = val;
        sendPatch({ [fieldKey]: val });
      });
      hexInput?.addEventListener('focus', () => {
        activeCompColorRole = fieldKey;
        renderEditor(currentMap, currentTopbarButtons, currentAppState);
      });
      hexInput?.addEventListener('change', () => {
        const hex = normalizeHexInput(hexInput.value);
        activeCompColorRole = fieldKey;
        if (!hexInput.value.trim()) {
          sendPatch({ [fieldKey]: '' });
          return;
        }
        if (hex) {
          hexInput.value = hex;
          if (picker) picker.value = hex;
          sendPatch({ [fieldKey]: hex });
        }
      });
      resetBtn?.addEventListener('click', () => {
        sendPatch({ [fieldKey]: '' });
      });
    };

    bindColorField(refs.fgColor, refs.fgHex, refs.fgReset, 'fgColor');
    bindColorField(refs.bgColor, refs.bgHex, refs.bgReset, 'bgColor');
    bindColorField(refs.bgGradColor, refs.bgGradHex, refs.bgGradReset, 'bgGradientColor');
    bindColorField(refs.borderColor, refs.borderHex, refs.borderReset, 'borderColor');

    refs.gradientAngle?.addEventListener('input', () => {
      const angle = Number(refs.gradientAngle.value) || 0;
      paintSlider(refs.gradientAngle);
      if (refs.gradientAngleVal) refs.gradientAngleVal.textContent = `${angle}°`;
      sendPatch({ bgGradientAngle: angle }, selectedId, 'grad-angle');
    });

    refs.borderWidth?.addEventListener('input', () => {
      const val = Number(refs.borderWidth.value) || 0;
      paintSlider(refs.borderWidth);
      if (refs.borderWidthValue) {
        refs.borderWidthValue.textContent = val > 0 ? `${val} px` : tr('Авто');
      }
      sendPatch({ borderWidth: val }, selectedId, 'border-w');
    });

    refs.borderStyle?.addEventListener('change', () => {
      sendPatch({ borderStyle: refs.borderStyle.value }, selectedId);
    });

    refs.shadow?.addEventListener('change', () => {
      sendPatch({ shadow: refs.shadow.value }, selectedId);
    });

    refs.backdropBlur?.addEventListener('input', () => {
      const val = Number(refs.backdropBlur.value) || 0;
      paintSlider(refs.backdropBlur);
      if (refs.backdropBlurValue) {
        refs.backdropBlurValue.textContent = val > 0 ? `${val} px` : tr('Выкл');
      }
      sendPatch({ backdropBlur: val }, selectedId, 'blur');
    });

    refs.hoverEffect?.addEventListener('change', () => {
      sendPatch({ hoverEffect: refs.hoverEffect.value }, selectedId);
    });

    refs.colorRoleTabs?.addEventListener('click', (event) => {
      const tab = event.target.closest('[data-comp-color-role]');
      if (!tab) return;
      activeCompColorRole = tab.dataset.compColorRole;
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
    });
    refs.colorRoleTabs?.addEventListener('keydown', (event) => {
      const tabs = [...refs.colorRoleTabs.querySelectorAll('[data-comp-color-role]')];
      if (!tabs.length) return;
      const cur = Math.max(0, tabs.indexOf(document.activeElement));
      const isRtl = document.documentElement.dir === 'rtl';
      let next = cur;
      if (event.key === 'ArrowRight') next += isRtl ? -1 : 1;
      else if (event.key === 'ArrowLeft') next += isRtl ? 1 : -1;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      const idx = (next + tabs.length) % tabs.length;
      const target = tabs[idx];
      if (!target) return;
      activeCompColorRole = target.dataset.compColorRole;
      renderEditor(currentMap, currentTopbarButtons, currentAppState);
      target.focus();
    });

    const pushHslColor = () => {
      const hsl = {
        h: Number(refs.colorHue?.value) || 0,
        s: Number(refs.colorSat?.value) || 0,
        l: Number(refs.colorLight?.value) || 0,
      };
      paintHslSliders(refs.colorHue, refs.colorSat, refs.colorLight, hsl);
      if (refs.colorHueVal) refs.colorHueVal.textContent = `${hsl.h}°`;
      if (refs.colorSatVal) refs.colorSatVal.textContent = `${hsl.s} %`;
      if (refs.colorLightVal) refs.colorLightVal.textContent = `${hsl.l} %`;
      const hex = hslToHex(hsl.h, hsl.s, hsl.l);
      sendPatch({ [activeCompColorRole]: hex });
    };

    refs.colorHue?.addEventListener('input', pushHslColor);
    refs.colorSat?.addEventListener('input', pushHslColor);
    refs.colorLight?.addEventListener('input', pushHslColor);

    refs.colorSwatches?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-swatch-hex]');
      if (!btn) return;
      const hex = btn.dataset.swatchHex;
      if (hex) sendPatch({ [activeCompColorRole]: hex });
    });

    refs.fontPreset?.addEventListener('change', () => {
      const preset = refs.fontPreset.value;
      pendingFontPreset = preset === 'custom-name' || preset === 'custom-file' ? preset : '';
      if (preset === 'custom-name') {
        refs.fontNameRow.hidden = false;
        refs.fontFileRow.hidden = true;
        refs.fontNameInput?.focus();
        const family = refs.fontNameInput?.value.trim();
        if (family) {
          pendingFontPreset = '';
          sendPatch({ fontPreset: 'custom-name', fontFamily: family });
        }
        return;
      }
      if (preset === 'custom-file') {
        refs.fontNameRow.hidden = true;
        refs.fontFileRow.hidden = false;
        if (currentMap[selectedId]?.fontDataBase64) {
          pendingFontPreset = '';
          sendPatch({ fontPreset: 'custom-file' });
        } else {
          window.octo?.cmd('uiCustomFontPick', { id: selectedId });
        }
        return;
      }
      sendPatch({ fontPreset: preset });
    });

    const applyFontName = () => {
      const family = refs.fontNameInput?.value.trim() || '';
      if (!family) return;
      pendingFontPreset = '';
      sendPatch({ fontPreset: 'custom-name', fontFamily: family });
    };
    refs.fontNameApply?.addEventListener('click', applyFontName);
    refs.fontNameInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        applyFontName();
      }
    });

    refs.fontPickBtn?.addEventListener('click', () => {
      window.octo?.cmd('uiCustomFontPick', { id: selectedId });
    });

    refs.fontSize?.addEventListener('input', () => {
      const val = Number(refs.fontSize.value);
      const next = val <= 8 ? 0 : val;
      paintSlider(refs.fontSize);
      refs.fontSizeValue.textContent = next > 0 ? `${next} px` : tr('Авто');
      sendPatch({ fontSize: next });
    });

    refs.fontWeight?.addEventListener('change', () => {
      sendPatch({ fontWeight: refs.fontWeight.value });
    });

    refs.textTransform?.addEventListener('change', () => {
      sendPatch({ textTransform: refs.textTransform.value });
    });

    refs.letterSpacing?.addEventListener('input', () => {
      const val = Number(refs.letterSpacing.value) || 0;
      paintSlider(refs.letterSpacing);
      if (refs.letterSpacingValue) {
        refs.letterSpacingValue.textContent = val !== 0 ? `${val} px` : tr('Авто');
      }
      sendPatch({ letterSpacing: val }, selectedId, 'letter-spacing');
    });

    refs.iconSize?.addEventListener('input', () => {
      const val = Number(refs.iconSize.value);
      const next = val <= 9 ? 0 : val;
      paintSlider(refs.iconSize);
      refs.iconSizeValue.textContent = next > 0 ? `${next} px` : tr('Авто');
      sendPatch({ iconSize: next }, selectedId, 'icon-size');
    });

    refs.radius?.addEventListener('input', () => {
      const val = Number(refs.radius.value);
      const next = val < 0 ? -1 : val;
      paintSlider(refs.radius);
      refs.radiusValue.textContent = next >= 0 ? `${next} px` : tr('Авто');
      sendPatch({ radius: next }, selectedId, 'radius');
    });

    refs.paddingX?.addEventListener('input', () => {
      const val = Number(refs.paddingX.value);
      const next = val < 0 ? -1 : val;
      paintSlider(refs.paddingX);
      if (refs.paddingXValue) {
        refs.paddingXValue.textContent = next >= 0 ? `${next} px` : tr('Авто');
      }
      sendPatch({ paddingX: next }, selectedId, 'pad-x');
    });

    refs.paddingY?.addEventListener('input', () => {
      const val = Number(refs.paddingY.value);
      const next = val < 0 ? -1 : val;
      paintSlider(refs.paddingY);
      if (refs.paddingYValue) {
        refs.paddingYValue.textContent = next >= 0 ? `${next} px` : tr('Авто');
      }
      sendPatch({ paddingY: next }, selectedId, 'pad-y');
    });

    refs.height?.addEventListener('input', () => {
      const val = Number(refs.height.value);
      const next = val < 38 ? 0 : val;
      paintSlider(refs.height);
      refs.heightValue.textContent = next > 0 ? `${next} px` : tr('Авто');
      sendPatch({ height: next }, selectedId, 'height');
    });

    refs.opacity?.addEventListener('input', () => {
      const val = Number(refs.opacity.value) || 100;
      paintSlider(refs.opacity);
      refs.opacityValue.textContent = `${val} %`;
      sendPatch({ opacity: val }, selectedId, 'opacity');
    });

    refs.stylePresetsGrid?.addEventListener('click', (event) => {
      const card = event.target.closest('[data-comp-style-preset]');
      if (!card || !selectedId) return;
      const preset = COMPONENT_STYLE_PRESETS.find((p) => p.id === card.dataset.compStylePreset);
      if (!preset) return;
      const merged = applyStyleToComponent(currentMap[selectedId], preset.style);
      const nextMap = cloneMap(currentMap);
      if (Object.keys(merged).length > 0) nextMap[selectedId] = merged;
      else delete nextMap[selectedId];
      replaceUiCustomMap(nextMap, 'style-preset');
    });

    refs.applyToTopbarBtn?.addEventListener('click', () => {
      const styleObj = extractStyleSnapshot(currentMap[selectedId]);
      const nextMap = cloneMap(currentMap);
      for (const item of TOPBAR_BUILTIN_ITEMS) {
        if (item.id === 'brand' || item.id === 'pagePill') continue;
        const merged = applyStyleToComponent(nextMap[item.id], styleObj);
        if (Object.keys(merged).length > 0) nextMap[item.id] = merged;
        else delete nextMap[item.id];
      }
      for (const btn of currentTopbarButtons) {
        if (btn.cmd === 'separator') continue;
        const compId = `customBtn:${btn.id}`;
        const merged = applyStyleToComponent(nextMap[compId], styleObj);
        if (Object.keys(merged).length > 0) nextMap[compId] = merged;
        else delete nextMap[compId];
      }
      replaceUiCustomMap(nextMap, 'batch-topbar');
    });

    refs.applyToPageBtn?.addEventListener('click', () => {
      const catalog = core.collectCatalog(false);
      const activeMeta = catalog.byId.get(selectedId);
      const targetPage = selectedPage !== 'all' ? selectedPage : activeMeta?.page || 'titlebar';
      const styleObj = extractStyleSnapshot(currentMap[selectedId]);
      const nextMap = cloneMap(currentMap);
      for (const item of catalog.list) {
        if (item.page !== targetPage || item.id === 'titlebar' || item.id === 'panel') continue;
        const merged = applyStyleToComponent(nextMap[item.id], styleObj);
        if (Object.keys(merged).length > 0) nextMap[item.id] = merged;
        else delete nextMap[item.id];
      }
      replaceUiCustomMap(nextMap, 'batch-page');
    });

    refs.exportPackBtn?.addEventListener('click', () => {
      window.octo?.cmd('uiCustomPackExport');
    });

    refs.importPackReplaceBtn?.addEventListener('click', () => {
      window.octo?.cmd('uiCustomPackImport', { mode: 'replace' });
    });

    refs.importPackMergeBtn?.addEventListener('click', () => {
      window.octo?.cmd('uiCustomPackImport', { mode: 'merge' });
    });

    refs.resetBtn?.addEventListener('click', () => {
      cancelPendingInputTimers();
      pendingIconType = '';
      pendingFontPreset = '';
      pushUndoSnapshot('reset-one');
      window.octo?.cmd('uiCustomReset', selectedId);
    });

    refs.resetAllBtn?.addEventListener('click', () => {
      cancelPendingInputTimers();
      pendingIconType = '';
      pendingFontPreset = '';
      pushUndoSnapshot('reset-all');
      window.octo?.cmd('uiCustomReset', 'all');
    });
  }

  function renderPreview(refs, meta, cfg) {
    if (!refs.previewBox || !refs.previewIcon || !refs.previewLabel) return;
    const box = refs.previewBox;
    core.applyVisualStyles(meta.id, box, cfg);

    if (refs.previewTargetName) {
      refs.previewTargetName.textContent = trLabel(meta.label);
    }

    if (refs.previewStateTabs) {
      for (const tab of refs.previewStateTabs.children) {
        const active = tab.dataset.previewState === previewState;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
      }
    }

    box.classList.toggle('is-preview-hover', previewState === 'hover');
    box.classList.toggle('is-on', previewState === 'active');

    refs.previewIcon.replaceChildren();
    refs.previewIcon.hidden = false;
    if (!meta.supportsIcon || cfg.iconType === 'none') {
      refs.previewIcon.hidden = true;
    } else if (cfg.iconType === 'preset' && cfg.iconValue) {
      const svg = core.buildSvgIcon(cfg.iconValue);
      if (svg) refs.previewIcon.append(svg);
      else refs.previewIcon.textContent = '◆';
    } else if (cfg.iconType === 'emoji' && cfg.iconValue) {
      refs.previewIcon.textContent = cfg.iconValue;
    } else if (cfg.iconType === 'file' && cfg.iconDataUrl) {
      const img = document.createElement('img');
      img.src = cfg.iconDataUrl;
      img.alt = '';
      img.draggable = false;
      refs.previewIcon.append(img);
    } else {
      const svg = core.buildSvgIcon('sparkle');
      if (svg) refs.previewIcon.append(svg);
    }
    if (cfg.iconSize > 0) {
      refs.previewIcon.style.setProperty('--octo-comp-icon-size', `${cfg.iconSize}px`);
    } else {
      refs.previewIcon.style.removeProperty('--octo-comp-icon-size');
    }

    const previewText = cfg.label || meta.defaultLabel || tr(meta.label);
    refs.previewLabel.textContent = previewText;
    box.classList.toggle('is-hidden-preview', cfg.hidden === true);
  }

  function renderEditor(customMap, topbarButtons, appState) {
    currentMap = customMap && typeof customMap === 'object' ? customMap : {};
    if (Array.isArray(topbarButtons)) currentTopbarButtons = topbarButtons;
    if (appState && typeof appState === 'object') currentAppState = appState;
    if (currentAppState && currentAppState.panel === false) return;

    bindEditor();
    const refs = editorRefs();
    if (!refs.select) return;

    readThemeDefaults();
    syncSubTabs(refs);
    syncHistoryButtons(refs);
    populatePageSelect(refs);
    populatePresetsCards(refs);
    populateTopbarActions(refs, currentAppState);
    renderTopbarManager(refs);
    populateComponentSelect(refs);

    const catalog = core.collectCatalog(false);
    const meta = catalog.byId.get(selectedId) || catalog.list[0];
    if (!meta) return;
    selectedId = meta.id;

    if (document.activeElement !== refs.pageSelect && refs.pageSelect) {
      refs.pageSelect.value = selectedPage;
    }
    if (document.activeElement !== refs.select) {
      refs.select.value = selectedId;
    }

    const cfg = currentMap[selectedId] || {};

    if (refs.chips) {
      const modifiedIds = Object.keys(currentMap);
      refs.chips.hidden = modifiedIds.length === 0;
      const chipsSig = `${currentAppState?.language || 'ru'}#${selectedId}#${modifiedIds
        .map((id) => `${id}:${catalog.byId.get(id)?.label || ''}`)
        .join('|')}`;
      if (refs.chips.dataset.chipsSig !== chipsSig) {
        refs.chips.dataset.chipsSig = chipsSig;
        refs.chips.replaceChildren(
          ...modifiedIds.map((id) => {
            const itemMeta = catalog.byId.get(id);
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = `comp-chip${id === selectedId ? ' is-active' : ''}`;
            chip.dataset.compChip = id;
            chip.dataset.i18nSkip = '1';
            chip.textContent = trLabel(itemMeta ? itemMeta.label : id);
            return chip;
          }),
        );
      }
    }

    renderPreview(refs, meta, cfg);

    if (refs.labelRow) refs.labelRow.hidden = !meta.supportsLabel;
    if (refs.labelInput && document.activeElement !== refs.labelInput) {
      refs.labelInput.value = cfg.label || '';
      refs.labelInput.placeholder = meta.defaultLabel ? tr(meta.defaultLabel) : tr('Своё название');
    }
    if (refs.tooltipInput && document.activeElement !== refs.tooltipInput) {
      refs.tooltipInput.value = cfg.tooltip || '';
      refs.tooltipInput.placeholder = meta.defaultTooltip
        ? tr(meta.defaultTooltip)
        : tr('По умолчанию');
    }

    if (refs.hiddenRow) {
      const canHide =
        meta.id !== 'titlebar' &&
        meta.id !== 'panel' &&
        meta.id !== 'win:downloads:winbar' &&
        meta.id !== 'win:annotator:winbar' &&
        meta.id !== 'win:update:card';
      refs.hiddenRow.hidden = !canHide;
      const hidden = cfg.hidden === true;
      refs.hiddenRow.classList.toggle('is-on', hidden);
      refs.hiddenRow.setAttribute('aria-checked', String(hidden));
    }

    if (refs.iconSection) refs.iconSection.hidden = !meta.supportsIcon;
    if (meta.supportsIcon) {
      if (cfg.iconType && cfg.iconType === pendingIconType) pendingIconType = '';
      const iconType = pendingIconType || cfg.iconType || 'default';
      if (refs.iconType && document.activeElement !== refs.iconType) {
        refs.iconType.value = iconType;
      }
      if (refs.iconPresetWrap) refs.iconPresetWrap.hidden = iconType !== 'preset';
      if (refs.iconEmojiWrap) refs.iconEmojiWrap.hidden = iconType !== 'emoji';
      if (refs.iconFileWrap) refs.iconFileWrap.hidden = iconType !== 'file';

      if (refs.iconPresetGrid) {
        for (const btn of refs.iconPresetGrid.children) {
          btn.classList.toggle(
            'is-active',
            iconType === 'preset' && btn.dataset.iconPreset === cfg.iconValue,
          );
        }
      }
      if (refs.iconEmojiInput && document.activeElement !== refs.iconEmojiInput) {
        refs.iconEmojiInput.value = iconType === 'emoji' ? cfg.iconValue || '' : '';
      }
      if (refs.iconFileName) {
        refs.iconFileName.textContent =
          iconType === 'file' && cfg.iconValue ? cfg.iconValue : tr('Файл не выбран');
      }
    }

    if (refs.fgColor) refs.fgColor.value = cfg.fgColor || activeColorDefaults.fg;
    if (refs.fgHex && document.activeElement !== refs.fgHex) refs.fgHex.value = cfg.fgColor || '';
    if (refs.fgReset) refs.fgReset.disabled = !cfg.fgColor;

    if (refs.bgColor) refs.bgColor.value = cfg.bgColor || activeColorDefaults.bg;
    if (refs.bgHex && document.activeElement !== refs.bgHex) refs.bgHex.value = cfg.bgColor || '';
    if (refs.bgReset) refs.bgReset.disabled = !cfg.bgColor;

    if (refs.bgGradColor) refs.bgGradColor.value = cfg.bgGradientColor || activeColorDefaults.bg;
    if (refs.bgGradHex && document.activeElement !== refs.bgGradHex) {
      refs.bgGradHex.value = cfg.bgGradientColor || '';
    }
    if (refs.bgGradReset) refs.bgGradReset.disabled = !cfg.bgGradientColor;

    const gradAngle = Number.isFinite(Number(cfg.bgGradientAngle))
      ? Number(cfg.bgGradientAngle)
      : 135;
    if (refs.gradientAngle && document.activeElement !== refs.gradientAngle) {
      refs.gradientAngle.value = String(gradAngle);
    }
    paintSlider(refs.gradientAngle);
    if (refs.gradientAngleVal) refs.gradientAngleVal.textContent = `${gradAngle}°`;

    if (refs.borderColor) refs.borderColor.value = cfg.borderColor || activeColorDefaults.border;
    if (refs.borderHex && document.activeElement !== refs.borderHex) {
      refs.borderHex.value = cfg.borderColor || '';
    }
    if (refs.borderReset) refs.borderReset.disabled = !cfg.borderColor;

    if (refs.colorRoleTabs) {
      for (const tab of refs.colorRoleTabs.children) {
        const active = tab.dataset.compColorRole === activeCompColorRole;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
      }
    }

    const defaultForRole =
      activeCompColorRole === 'fgColor'
        ? activeColorDefaults.fg
        : activeCompColorRole === 'bgColor' || activeCompColorRole === 'bgGradientColor'
          ? activeColorDefaults.bg
          : activeColorDefaults.border;
    const activeRoleHex = cfg[activeCompColorRole] || defaultForRole;
    const activeHsl = hexToHsl(activeRoleHex);
    if (refs.colorHue && document.activeElement !== refs.colorHue) {
      refs.colorHue.value = String(activeHsl.h);
    }
    if (refs.colorSat && document.activeElement !== refs.colorSat) {
      refs.colorSat.value = String(activeHsl.s);
    }
    if (refs.colorLight && document.activeElement !== refs.colorLight) {
      refs.colorLight.value = String(activeHsl.l);
    }
    if (refs.colorHueVal) refs.colorHueVal.textContent = `${activeHsl.h}°`;
    if (refs.colorSatVal) refs.colorSatVal.textContent = `${activeHsl.s} %`;
    if (refs.colorLightVal) refs.colorLightVal.textContent = `${activeHsl.l} %`;
    paintHslSliders(refs.colorHue, refs.colorSat, refs.colorLight, activeHsl);

    if (refs.colorSwatches) {
      const cs = getComputedStyle(document.documentElement);
      const swatchEntries = THEME_SWATCH_TOKENS.map((item) => ({
        item,
        hex: item.hex || cssColorToHex(cs.getPropertyValue(item.varName)) || '#8c84a9',
      }));
      const activeRoleHex = cfg[activeCompColorRole] || '';
      const swatchSig = `${currentAppState?.language || 'ru'}#${activeRoleHex}#${swatchEntries.map((e) => e.hex).join(',')}`;
      if (refs.colorSwatches.dataset.swatchSig !== swatchSig) {
        refs.colorSwatches.dataset.swatchSig = swatchSig;
        refs.colorSwatches.replaceChildren(
          ...swatchEntries.map(({ item, hex }) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `color-swatch-dot${hex === activeRoleHex ? ' is-selected' : ''}`;
            btn.dataset.swatchHex = hex;
            btn.title = `${tr(item.label)} (${hex})`;
            btn.setAttribute('aria-label', `${tr(item.label)} ${hex}`);
            btn.style.backgroundColor = hex;
            return btn;
          }),
        );
      }
    }

    if (cfg.fontPreset && cfg.fontPreset === pendingFontPreset) pendingFontPreset = '';
    const fontPreset = pendingFontPreset || cfg.fontPreset || 'inherit';
    if (refs.fontPreset && document.activeElement !== refs.fontPreset) {
      refs.fontPreset.value = fontPreset;
    }
    if (refs.fontNameRow) refs.fontNameRow.hidden = fontPreset !== 'custom-name';
    if (refs.fontFileRow) refs.fontFileRow.hidden = fontPreset !== 'custom-file';
    if (refs.fontNameInput && document.activeElement !== refs.fontNameInput) {
      refs.fontNameInput.value = cfg.fontFamily || '';
    }
    if (refs.fontFileName) {
      refs.fontFileName.textContent = cfg.fontFileName || tr('Файл не выбран');
    }

    if (refs.fontSize && document.activeElement !== refs.fontSize) {
      refs.fontSize.value = String(cfg.fontSize > 0 ? cfg.fontSize : 8);
    }
    paintSlider(refs.fontSize);
    if (refs.fontSizeValue) {
      refs.fontSizeValue.textContent = cfg.fontSize > 0 ? `${cfg.fontSize} px` : tr('Авто');
    }

    if (refs.borderWidth && document.activeElement !== refs.borderWidth) {
      refs.borderWidth.value = String(cfg.borderWidth > 0 ? cfg.borderWidth : 0);
    }
    paintSlider(refs.borderWidth);
    if (refs.borderWidthValue) {
      refs.borderWidthValue.textContent =
        cfg.borderWidth > 0 ? `${cfg.borderWidth} px` : tr('Авто');
    }

    if (refs.borderStyle && document.activeElement !== refs.borderStyle) {
      refs.borderStyle.value = cfg.borderStyle || '';
    }

    if (refs.shadow && document.activeElement !== refs.shadow) {
      refs.shadow.value = cfg.shadow || '';
    }

    if (refs.backdropBlur && document.activeElement !== refs.backdropBlur) {
      refs.backdropBlur.value = String(cfg.backdropBlur > 0 ? cfg.backdropBlur : 0);
    }
    paintSlider(refs.backdropBlur);
    if (refs.backdropBlurValue) {
      refs.backdropBlurValue.textContent =
        cfg.backdropBlur > 0 ? `${cfg.backdropBlur} px` : tr('Выкл');
    }

    if (refs.hoverEffect && document.activeElement !== refs.hoverEffect) {
      refs.hoverEffect.value = cfg.hoverEffect || '';
    }

    if (refs.fontWeight && document.activeElement !== refs.fontWeight) {
      refs.fontWeight.value = cfg.fontWeight || '';
    }

    if (refs.textTransform && document.activeElement !== refs.textTransform) {
      refs.textTransform.value = cfg.textTransform || '';
    }

    const lsVal = typeof cfg.letterSpacing === 'number' ? cfg.letterSpacing : 0;
    if (refs.letterSpacing && document.activeElement !== refs.letterSpacing) {
      refs.letterSpacing.value = String(lsVal);
    }
    paintSlider(refs.letterSpacing);
    if (refs.letterSpacingValue) {
      refs.letterSpacingValue.textContent = lsVal !== 0 ? `${lsVal} px` : tr('Авто');
    }

    if (refs.iconSizeRow) refs.iconSizeRow.hidden = !meta.supportsIcon;
    if (refs.iconSize && document.activeElement !== refs.iconSize) {
      refs.iconSize.value = String(cfg.iconSize > 0 ? cfg.iconSize : 9);
    }
    paintSlider(refs.iconSize);
    if (refs.iconSizeValue) {
      refs.iconSizeValue.textContent = cfg.iconSize > 0 ? `${cfg.iconSize} px` : tr('Авто');
    }

    if (refs.radius && document.activeElement !== refs.radius) {
      refs.radius.value = String(
        typeof cfg.radius === 'number' && cfg.radius >= 0 ? cfg.radius : -1,
      );
    }
    paintSlider(refs.radius);
    if (refs.radiusValue) {
      refs.radiusValue.textContent =
        typeof cfg.radius === 'number' && cfg.radius >= 0 ? `${cfg.radius} px` : tr('Авто');
    }

    if (refs.paddingX && document.activeElement !== refs.paddingX) {
      refs.paddingX.value = String(
        typeof cfg.paddingX === 'number' && cfg.paddingX >= 0 ? cfg.paddingX : -1,
      );
    }
    paintSlider(refs.paddingX);
    if (refs.paddingXValue) {
      refs.paddingXValue.textContent =
        typeof cfg.paddingX === 'number' && cfg.paddingX >= 0 ? `${cfg.paddingX} px` : tr('Авто');
    }

    if (refs.paddingY && document.activeElement !== refs.paddingY) {
      refs.paddingY.value = String(
        typeof cfg.paddingY === 'number' && cfg.paddingY >= 0 ? cfg.paddingY : -1,
      );
    }
    paintSlider(refs.paddingY);
    if (refs.paddingYValue) {
      refs.paddingYValue.textContent =
        typeof cfg.paddingY === 'number' && cfg.paddingY >= 0 ? `${cfg.paddingY} px` : tr('Авто');
    }

    if (refs.heightRow) refs.heightRow.hidden = !meta.supportsHeight;
    if (refs.height && document.activeElement !== refs.height) {
      refs.height.value = String(cfg.height > 0 ? cfg.height : 37);
    }
    paintSlider(refs.height);
    if (refs.heightValue) {
      refs.heightValue.textContent = cfg.height > 0 ? `${cfg.height} px` : tr('Авто');
    }

    const op = cfg.opacity || 100;
    if (refs.opacity && document.activeElement !== refs.opacity) {
      refs.opacity.value = String(op);
    }
    paintSlider(refs.opacity);
    if (refs.opacityValue) {
      refs.opacityValue.textContent = `${op} %`;
    }

    if (refs.resetBtn) refs.resetBtn.disabled = Object.keys(cfg).length === 0;
    if (refs.resetAllBtn) refs.resetAllBtn.disabled = Object.keys(currentMap).length === 0;
  }

  window.octoUiCustom = {
    ICON_PRESETS: core.ICON_PRESETS,
    colorHelpers: {
      normalizeHex: normalizeHexInput,
      hexToHsl,
      hslToHex,
      paintSlider,
      paintHslSliders,
    },
    apply: core.applyAll,
    renderTopbarButtons,
    renderEditor,
    setTab: setSubTab,
    getPageTitle: core.getPageTitle,
    isPicking: () => pickerActive,
  };
})();
