'use strict';

(() => {
  const U = window.__octoUiCustomInt;
  if (!U) return;

  U.TOPBAR_LAYOUT_PRESETS = [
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

  U.COMPONENT_STYLE_PRESETS = [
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

  U.THEME_SWATCH_TOKENS = [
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
      subTabs: U.$('compSubTabs'),
      tabBadgeTopbar: U.$('compTabBadgeTopbar'),
      tabBadgeElement: U.$('compTabBadgeElement'),
      sharedHeader: U.$('compSharedHeader'),
      sharedFooter: U.$('compSharedFooter'),
      tabPanelTopbar: U.$('compTabTopbar'),
      tabPanelElement: U.$('compTabElement'),
      tabPanelStyle: U.$('compTabStyle'),
      tabPanelPresets: U.$('compTabPresets'),

      undoBtn: U.$('compUndoBtn'),
      redoBtn: U.$('compRedoBtn'),
      copyStyleBtn: U.$('compCopyStyleBtn'),
      pasteStyleBtn: U.$('compPasteStyleBtn'),
      pickElementBtn: U.$('compPickElementBtn'),

      pickerBar: U.$('compPickerBar'),
      pickerStatus: U.$('compPickerStatus'),
      pickerTogglePanel: U.$('compPickerTogglePanel'),
      pickerCancel: U.$('compPickerCancel'),
      pickerHighlight: U.$('compPickerHighlight'),
      pickerTag: U.$('compPickerTag'),

      tbPresetsGrid: U.$('topbarPresetsGrid'),
      tbBuiltinShowAll: U.$('topbarBuiltinShowAll'),
      tbBuiltinChips: U.$('topbarBuiltinChips'),
      tbAddSepBtn: U.$('topbarAddSepBtn'),
      tbCustomList: U.$('topbarCustomList'),
      tbCustomEmpty: U.$('topbarCustomEmpty'),
      tbAction: U.$('topbarBtnAction'),
      tbUrlRow: U.$('topbarBtnUrlRow'),
      tbUrl: U.$('topbarBtnUrl'),
      tbLabel: U.$('topbarBtnLabel'),
      tbTooltip: U.$('topbarBtnTooltip'),
      tbBadge: U.$('topbarBtnBadge'),
      tbAccentColor: U.$('topbarBtnAccentColor'),
      tbAccentHex: U.$('topbarBtnAccentHex'),
      tbAccentReset: U.$('topbarBtnAccentReset'),
      tbSlot: U.$('topbarBtnSlot'),
      tbIconType: U.$('topbarBtnIconType'),
      tbIconPresetWrap: U.$('topbarBtnIconPresetWrap'),
      tbIconSearch: U.$('topbarBtnIconSearch'),
      tbIconGrid: U.$('topbarBtnIconGrid'),
      tbIconEmojiWrap: U.$('topbarBtnIconEmojiWrap'),
      tbIconEmoji: U.$('topbarBtnIconEmoji'),
      tbEmojiChips: U.$('topbarBtnEmojiChips'),
      tbIconFileWrap: U.$('topbarBtnIconFileWrap'),
      tbIconFileName: U.$('topbarBtnIconFileName'),
      tbIconPickBtn: U.$('topbarBtnIconPickBtn'),
      tbSubmit: U.$('topbarBtnSubmit'),
      tbCancelEdit: U.$('topbarBtnCancelEdit'),
      tbResetAll: U.$('topbarBtnResetAll'),

      pageSelect: U.$('compPageSelect'),
      searchInput: U.$('compSearchInput'),
      filterModifiedOnly: U.$('compFilterModifiedOnly'),
      select: U.$('compSelect'),
      chips: U.$('compModifiedChips'),
      previewTargetName: U.$('compPreviewTargetName'),
      previewStateTabs: U.$('compPreviewStateTabs'),
      previewBox: U.$('compPreviewSample'),
      previewIcon: U.$('compPreviewIcon'),
      previewLabel: U.$('compPreviewLabel'),
      labelRow: U.$('compLabelRow'),
      labelInput: U.$('compLabelInput'),
      tooltipInput: U.$('compTooltipInput'),
      hiddenRow: U.$('compHiddenRow'),
      iconSection: U.$('compIconSection'),
      iconType: U.$('compIconType'),
      iconPresetWrap: U.$('compIconPresetWrap'),
      iconSearch: U.$('compIconSearch'),
      iconCatChips: U.$('compIconCatChips'),
      iconPresetGrid: U.$('compIconPresetGrid'),
      iconEmojiWrap: U.$('compIconEmojiWrap'),
      iconEmojiInput: U.$('compIconEmojiInput'),
      iconEmojiChips: U.$('compIconEmojiChips'),
      iconFileWrap: U.$('compIconFileWrap'),
      iconFileName: U.$('compIconFileName'),
      iconPickBtn: U.$('compIconPickBtn'),
      colorRoleTabs: U.$('compColorRoleTabs'),
      colorHue: U.$('compColorHue'),
      colorHueVal: U.$('compColorHueVal'),
      colorSat: U.$('compColorSat'),
      colorSatVal: U.$('compColorSatVal'),
      colorLight: U.$('compColorLight'),
      colorLightVal: U.$('compColorLightVal'),
      colorSwatches: U.$('compColorSwatches'),
      fgColor: U.$('compFgColor'),
      fgHex: U.$('compFgHex'),
      fgReset: U.$('compFgReset'),
      bgColor: U.$('compBgColor'),
      bgHex: U.$('compBgHex'),
      bgReset: U.$('compBgReset'),
      bgGradColor: U.$('compBgGradColor'),
      bgGradHex: U.$('compBgGradHex'),
      bgGradReset: U.$('compBgGradReset'),
      gradientAngleRow: U.$('compGradientAngleRow'),
      gradientAngle: U.$('compGradientAngle'),
      gradientAngleVal: U.$('compGradientAngleVal'),
      borderColor: U.$('compBorderColor'),
      borderHex: U.$('compBorderHex'),
      borderReset: U.$('compBorderReset'),
      borderWidth: U.$('compBorderWidth'),
      borderWidthValue: U.$('compBorderWidthValue'),
      borderStyle: U.$('compBorderStyle'),
      shadow: U.$('compShadow'),
      backdropBlur: U.$('compBackdropBlur'),
      backdropBlurValue: U.$('compBackdropBlurValue'),
      hoverEffect: U.$('compHoverEffect'),
      fontPreset: U.$('compFontPreset'),
      fontNameRow: U.$('compFontNameRow'),
      fontNameInput: U.$('compFontNameInput'),
      fontNameApply: U.$('compFontNameApply'),
      fontFileRow: U.$('compFontFileRow'),
      fontFileName: U.$('compFontFileName'),
      fontPickBtn: U.$('compFontPickBtn'),
      fontSize: U.$('compFontSize'),
      fontSizeValue: U.$('compFontSizeValue'),
      fontWeight: U.$('compFontWeight'),
      textTransform: U.$('compTextTransform'),
      letterSpacing: U.$('compLetterSpacing'),
      letterSpacingValue: U.$('compLetterSpacingValue'),
      iconSizeRow: U.$('compIconSizeRow'),
      iconSize: U.$('compIconSize'),
      iconSizeValue: U.$('compIconSizeValue'),
      radius: U.$('compRadius'),
      radiusValue: U.$('compRadiusValue'),
      paddingX: U.$('compPaddingX'),
      paddingXValue: U.$('compPaddingXValue'),
      paddingY: U.$('compPaddingY'),
      paddingYValue: U.$('compPaddingYValue'),
      heightRow: U.$('compHeightRow'),
      height: U.$('compHeight'),
      heightValue: U.$('compHeightValue'),
      opacity: U.$('compOpacity'),
      opacityValue: U.$('compOpacityValue'),

      stylePresetsGrid: U.$('compStylePresetsGrid'),
      applyToTopbarBtn: U.$('compApplyToTopbarBtn'),
      applyToPageBtn: U.$('compApplyToPageBtn'),
      exportPackBtn: U.$('compExportPackBtn'),
      importPackReplaceBtn: U.$('compImportPackReplaceBtn'),
      importPackMergeBtn: U.$('compImportPackMergeBtn'),

      resetBtn: U.$('compResetBtn'),
      resetAllBtn: U.$('compResetAllBtn'),
    };
  }

  U.labelTimer = null;

  U.tipTimer = null;

  U.emojiTimer = null;

  function cancelPendingInputTimers() {
    clearTimeout(U.labelTimer);
    clearTimeout(U.tipTimer);
    clearTimeout(U.emojiTimer);
    U.labelTimer = null;
    U.tipTimer = null;
    U.emojiTimer = null;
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
    if (
      groupKey &&
      groupKey === U.lastUndoGroup &&
      now - U.lastUndoAt < 450 &&
      U.undoStack.length > 0
    ) {
      U.lastUndoAt = now;
      return;
    }
    U.undoStack.push(U.cloneMap(U.currentMap));
    if (U.undoStack.length > 30) U.undoStack.shift();
    U.redoStack.length = 0;
    U.lastUndoAt = now;
    U.lastUndoGroup = groupKey;
    U.syncHistoryButtons(U.editorRefs());
  }

  function syncHistoryButtons(refs) {
    if (refs.undoBtn) refs.undoBtn.disabled = U.undoStack.length === 0;
    if (refs.redoBtn) refs.redoBtn.disabled = U.redoStack.length === 0;
    if (refs.pasteStyleBtn) refs.pasteStyleBtn.disabled = !U.copiedStyle;
  }

  function setSubTab(tabId) {
    const valid = new Set(['topbar', 'element', 'style', 'presets']);
    const next = valid.has(tabId) ? tabId : 'topbar';
    U.activeSubTab = next;
    U.syncSubTabs(U.editorRefs());
  }

  function syncSubTabs(refs) {
    if (refs.subTabs) {
      for (const btn of refs.subTabs.querySelectorAll('[data-comp-tab]')) {
        const active = btn.dataset.compTab === U.activeSubTab;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
        btn.tabIndex = active ? 0 : -1;
      }
    }
    if (refs.tabPanelTopbar) refs.tabPanelTopbar.hidden = U.activeSubTab !== 'topbar';
    if (refs.tabPanelElement) refs.tabPanelElement.hidden = U.activeSubTab !== 'element';
    if (refs.tabPanelStyle) refs.tabPanelStyle.hidden = U.activeSubTab !== 'style';
    if (refs.tabPanelPresets) refs.tabPanelPresets.hidden = U.activeSubTab !== 'presets';

    const showShared = U.activeSubTab !== 'topbar';
    if (refs.sharedHeader) refs.sharedHeader.hidden = !showShared;
    if (refs.sharedFooter) refs.sharedFooter.hidden = !showShared;

    if (refs.tabBadgeTopbar) {
      const n = U.currentTopbarButtons.length;
      refs.tabBadgeTopbar.hidden = n === 0;
      if (n > 0) refs.tabBadgeTopbar.textContent = String(n);
    }
    if (refs.tabBadgeElement) {
      const m = Object.keys(U.currentMap).length;
      refs.tabBadgeElement.hidden = m === 0;
      if (m > 0) refs.tabBadgeElement.textContent = String(m);
    }
  }

  function sendPatch(patch, targetId = U.selectedId, undoGroup = '') {
    if (!targetId) return;
    U.pushUndoSnapshot(undoGroup);
    const nextLocal = { ...(U.currentMap[targetId] || {}), ...patch };
    U.currentMap = { ...U.currentMap, [targetId]: nextLocal };
    window.octo?.cmd('uiCustomSet', { id: targetId, patch });
    U.syncHistoryButtons(U.editorRefs());
  }

  function replaceUiCustomMap(nextMap, undoGroup = '') {
    U.pushUndoSnapshot(undoGroup);
    U.currentMap = U.cloneMap(nextMap);
    window.octo?.cmd('uiCustomReplace', U.currentMap);
    U.syncHistoryButtons(U.editorRefs());
    U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
  }

  function extractStyleSnapshot(cfg) {
    const out = {};
    for (const key of U.STYLE_KEYS) {
      if (cfg && cfg[key] !== undefined && cfg[key] !== '' && cfg[key] !== null) {
        out[key] = cfg[key];
      }
    }
    return out;
  }

  function applyStyleToComponent(baseCfg, styleObj) {
    const next = { ...(baseCfg || {}) };
    for (const key of U.STYLE_KEYS) delete next[key];
    for (const key of U.STYLE_KEYS) {
      if (styleObj[key] !== undefined && styleObj[key] !== '' && styleObj[key] !== null) {
        next[key] = styleObj[key];
      }
    }
    return next;
  }

  U.colorProbeCtx = null;

  function cssColorToHex(raw) {
    const direct = U.normalizeHexInput(raw);
    if (direct) return direct;
    if (typeof raw !== 'string' || !raw.trim()) return '';
    if (!U.colorProbeCtx) {
      const c = document.createElement('canvas');
      c.width = 1;
      c.height = 1;
      U.colorProbeCtx = c.getContext('2d', { willReadFrequently: true });
    }
    if (!U.colorProbeCtx) return '';
    U.colorProbeCtx.clearRect(0, 0, 1, 1);
    U.colorProbeCtx.fillStyle = '#000000';
    U.colorProbeCtx.fillStyle = raw.trim();
    const normalized = U.colorProbeCtx.fillStyle;
    const hex = U.normalizeHexInput(normalized);
    if (hex) return hex;
    U.colorProbeCtx.fillRect(0, 0, 1, 1);
    const data = U.colorProbeCtx.getImageData(0, 0, 1, 1).data;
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
    const norm = U.normalizeHexInput(hex) || '#8c84a9';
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
    const hueHex = U.hslToHex(hsl.h, 100, 50);
    const satLow = U.hslToHex(hsl.h, 0, Math.min(82, Math.max(20, hsl.l)));
    const satHigh = U.hslToHex(hsl.h, 100, Math.min(72, Math.max(32, hsl.l)));
    const lightMid = U.hslToHex(hsl.h, hsl.s, 50);
    const currentHex = U.hslToHex(hsl.h, hsl.s, hsl.l);

    if (hueEl) {
      U.paintSlider(hueEl);
      hueEl.style.setProperty('--thumb-color', hueHex);
    }
    if (satEl) {
      U.paintSlider(satEl);
      satEl.style.setProperty('--sat-low', satLow);
      satEl.style.setProperty('--sat-high', satHigh);
      satEl.style.setProperty('--thumb-color', currentHex);
    }
    if (lightEl) {
      U.paintSlider(lightEl);
      lightEl.style.setProperty('--light-mid', lightMid);
      lightEl.style.setProperty('--thumb-color', currentHex);
    }
  }

  function readThemeDefaults() {
    const cs = getComputedStyle(document.documentElement);
    U.activeColorDefaults = {
      fg: U.cssColorToHex(cs.getPropertyValue('--md-on-surface')) || '#ddd2e0',
      bg: U.cssColorToHex(cs.getPropertyValue('--md-surface-container')) || '#2b263d',
      border: U.cssColorToHex(cs.getPropertyValue('--md-outline')) || '#8c84a9',
    };
  }

  function populatePageSelect(refs) {
    const lang = U.currentAppState?.language || 'ru';
    if (!refs.pageSelect) return;
    if (refs.pageSelect.dataset.lang === lang && refs.pageSelect.options.length > 0) return;
    refs.pageSelect.dataset.lang = lang;
    refs.pageSelect.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.dataset.i18nSkip = '1';
    allOpt.textContent = U.tr('Все страницы');
    refs.pageSelect.append(allOpt);
    for (const page of U.core.PAGE_LIST) {
      const opt = document.createElement('option');
      opt.value = page.id;
      opt.dataset.i18nSkip = '1';
      opt.textContent = U.tr(page.label);
      refs.pageSelect.append(opt);
    }
    refs.pageSelect.value = U.selectedPage;
  }

  function populateComponentSelect(refs) {
    if (!refs.select) return;
    const lang = U.currentAppState?.language || 'ru';
    const catalog = U.core.collectCatalog(false);
    const query = U.compFilterQuery.trim().toLowerCase();
    const pagesById = new Map(U.core.PAGE_LIST.map((p) => [p.id, U.tr(p.label)]));

    const items = catalog.list.filter((item) => {
      if (U.selectedPage !== 'all' && item.page !== U.selectedPage) return false;
      if (U.compFilterModifiedOnly && !U.currentMap[item.id]) return false;
      if (query) {
        const label = U.trLabel(item.label).toLowerCase();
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

    const modSig = U.compFilterModifiedOnly ? Object.keys(U.currentMap).sort().join(',') : 'all';
    const sig = `${lang}:${U.selectedPage}:${U.compFilterModifiedOnly ? 1 : 0}:${modSig}:${query}:${items.map((i) => i.id).join(',')}`;
    if (refs.select.dataset.listSig === sig) return;
    refs.select.dataset.listSig = sig;
    refs.select.replaceChildren();

    const grouped = new Map();
    for (const item of items) {
      const bucket = grouped.get(item.page) || [];
      bucket.push(item);
      grouped.set(item.page, bucket);
    }

    for (const page of U.core.PAGE_LIST) {
      const groupItems = grouped.get(page.id);
      if (!groupItems || !groupItems.length) continue;
      const optgroup = document.createElement('optgroup');
      optgroup.label = U.tr(page.label);
      for (const comp of groupItems) {
        const option = document.createElement('option');
        option.value = comp.id;
        option.dataset.i18nSkip = '1';
        option.textContent = U.trLabel(comp.label);
        optgroup.append(option);
      }
      refs.select.append(optgroup);
    }

    if (items.length && !items.some((item) => item.id === U.selectedId)) {
      U.selectedId = items[0].id;
    }
    if (U.selectedId && items.some((item) => item.id === U.selectedId)) {
      refs.select.value = U.selectedId;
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
        ...U.core.ICON_PRESETS.map((preset) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'comp-icon-btn';
          btn.dataset[attr] = preset.id;
          btn.dataset.iconCategory = preset.category || 'tools';
          btn.dataset.iconSearch = `${preset.id} ${preset.label} ${U.tr(preset.label)}`;
          btn.title = U.tr(preset.label);
          btn.setAttribute('aria-label', U.tr(preset.label));
          const svg = U.core.buildSvgIcon(preset.id);
          if (svg) btn.append(svg);
          return btn;
        }),
      );
    };

    const fillEmojiGrid = (grid, attr) => {
      if (!grid || grid.children.length) return;
      grid.replaceChildren(
        ...U.core.EMOJI_PRESETS.map((emoji) => {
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
    U.filterIconGrid(refs.iconPresetGrid, U.iconSearchQuery, U.iconCategoryFilter);
    U.filterIconGrid(refs.tbIconGrid, U.tbIconSearchQuery, 'all');
  }

  function populatePresetsCards(refs) {
    const lang = U.currentAppState?.language || 'ru';
    if (refs.tbPresetsGrid && refs.tbPresetsGrid.dataset.lang !== lang) {
      refs.tbPresetsGrid.dataset.lang = lang;
      refs.tbPresetsGrid.replaceChildren(
        ...U.TOPBAR_LAYOUT_PRESETS.map((preset) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'tb-preset-card';
          btn.dataset.tbLayoutPreset = preset.id;
          const title = document.createElement('span');
          title.className = 'tb-preset-title';
          title.textContent = U.tr(preset.title);
          const desc = document.createElement('span');
          desc.className = 'tb-preset-desc';
          desc.textContent = U.tr(preset.desc);
          btn.append(title, desc);
          return btn;
        }),
      );
    }

    if (refs.stylePresetsGrid && refs.stylePresetsGrid.dataset.lang !== lang) {
      refs.stylePresetsGrid.dataset.lang = lang;
      refs.stylePresetsGrid.replaceChildren(
        ...U.COMPONENT_STYLE_PRESETS.map((preset) => {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'comp-preset-card';
          card.dataset.compStylePreset = preset.id;
          const sample = document.createElement('span');
          sample.className = 'comp-preset-sample';
          sample.textContent = U.tr(preset.name);
          U.core.applyVisualStyles(`preset:${preset.id}`, sample, preset.style);
          const name = document.createElement('span');
          name.className = 'comp-preset-name';
          name.textContent = U.tr(preset.name);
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

    for (const group of U.TOPBAR_ACTION_GROUPS) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = U.tr(group.label);
      for (const item of group.items) {
        const opt = document.createElement('option');
        opt.value = item.cmd;
        opt.dataset.i18nSkip = '1';
        opt.textContent = U.tr(item.label);
        optgroup.append(opt);
      }
      refs.tbAction.append(optgroup);
    }

    if (pluginCmds.length) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = U.tr('Команды плагинов');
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
      refs.tbIconType.value = U.draftBtnIconType;
    }
    if (refs.tbIconPresetWrap) refs.tbIconPresetWrap.hidden = U.draftBtnIconType !== 'preset';
    if (refs.tbIconEmojiWrap) refs.tbIconEmojiWrap.hidden = U.draftBtnIconType !== 'emoji';
    if (refs.tbIconFileWrap) refs.tbIconFileWrap.hidden = U.draftBtnIconType !== 'file';

    if (refs.tbIconGrid) {
      for (const btn of refs.tbIconGrid.children) {
        btn.classList.toggle(
          'is-active',
          U.draftBtnIconType === 'preset' && btn.dataset.tbIconPreset === U.draftBtnIconValue,
        );
      }
    }
    if (refs.tbIconEmoji && document.activeElement !== refs.tbIconEmoji) {
      refs.tbIconEmoji.value = U.draftBtnIconType === 'emoji' ? U.draftBtnIconValue : '';
    }

    const activeId = U.editingTopbarId || U.draftBtnId;
    const pending = U.currentAppState?.pendingTopbarIcon;
    const existing = U.editingTopbarId
      ? U.currentTopbarButtons.find((item) => item.id === U.editingTopbarId)
      : null;
    if (refs.tbIconFileName) {
      const fileLabel =
        pending && pending.id === activeId
          ? pending.fileName
          : existing && existing.iconType === 'file'
            ? existing.iconValue
            : U.tr('Файл не выбран');
      refs.tbIconFileName.textContent = fileLabel;
    }

    if (refs.tbSubmit) {
      refs.tbSubmit.textContent = U.editingTopbarId
        ? U.tr('Сохранить кнопку')
        : U.tr('Добавить кнопку');
    }
    if (refs.tbCancelEdit) {
      refs.tbCancelEdit.hidden = !U.editingTopbarId;
    }
  }

  function resetTopbarDraft(refs) {
    U.editingTopbarId = '';
    U.draftBtnId = `tb_${Date.now().toString(36)}`;
    U.draftBtnIconType = 'preset';
    U.draftBtnIconValue = U.TOPBAR_ACTION_MAP.get(refs.tbAction?.value)?.icon || 'camera';
    if (refs.tbLabel) refs.tbLabel.value = '';
    if (refs.tbTooltip) refs.tbTooltip.value = '';
    if (refs.tbBadge) refs.tbBadge.value = '';
    if (refs.tbAccentHex) refs.tbAccentHex.value = '';
    if (refs.tbAccentColor) refs.tbAccentColor.value = U.activeColorDefaults.bg || '#8c84a9';
    if (refs.tbAccentReset) refs.tbAccentReset.disabled = true;
    if (refs.tbUrl) refs.tbUrl.value = '';
    if (refs.tbSlot) refs.tbSlot.value = 'extra';
    U.syncTopbarDraftForm(refs);
  }

  function renderTopbarManager(refs) {
    if (refs.tbBuiltinChips) {
      const builtinSig = `${U.currentAppState?.language || 'ru'}#${U.TOPBAR_BUILTIN_ITEMS.map(
        (item) => (U.currentMap[item.id]?.hidden === true ? '0' : '1'),
      ).join('')}`;
      if (refs.tbBuiltinChips.dataset.tbBuiltinSig !== builtinSig) {
        refs.tbBuiltinChips.dataset.tbBuiltinSig = builtinSig;
        refs.tbBuiltinChips.replaceChildren(
          ...U.TOPBAR_BUILTIN_ITEMS.map((item) => {
            const isHidden = U.currentMap[item.id]?.hidden === true;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `tb-builtin-chip${isHidden ? ' is-off' : ' is-on'}`;
            btn.dataset.tbToggleBuiltin = item.id;
            btn.setAttribute('aria-pressed', String(!isHidden));
            btn.textContent = U.tr(item.label);
            return btn;
          }),
        );
      }
    }

    if (refs.tbBuiltinShowAll) {
      const anyBuiltinHidden = U.TOPBAR_BUILTIN_ITEMS.some(
        (item) => U.currentMap[item.id]?.hidden === true,
      );
      refs.tbBuiltinShowAll.disabled = !anyBuiltinHidden;
    }

    if (refs.tbCustomList) {
      const customSig = `${U.currentAppState?.language || 'ru'}#${U.currentTopbarButtons.length}#${U.topbarButtonSignature(U.currentTopbarButtons, U.currentAppState)}`;
      if (refs.tbCustomList.dataset.tbCustomSig !== customSig) {
        refs.tbCustomList.dataset.tbCustomSig = customSig;
        refs.tbCustomList.replaceChildren(
          ...U.currentTopbarButtons.map((btn, index) => {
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
              const svg = U.core.buildSvgIcon(btn.iconValue || 'sparkle');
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
              ? U.tr('Разделитель')
              : btn.label || btn.tooltip || U.actionDisplayName(btn, U.currentAppState);
            const sub = document.createElement('span');
            sub.className = 'tb-custom-sub';
            const slotLabel = btn.slot || 'extra';
            const badgePart = btn.badge ? ` · [${btn.badge}]` : '';
            sub.textContent = isSep
              ? slotLabel
              : `${U.actionDisplayName(btn, U.currentAppState)}${badgePart}`;
            info.append(title, sub);

            const actions = document.createElement('div');
            actions.className = 'tb-custom-actions';

            const mkBtn = (text, act, titleText, disabled = false) => {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'tb-mini-btn';
              b.dataset.tbAct = act;
              b.dataset.tbId = btn.id;
              b.title = U.tr(titleText);
              b.setAttribute('aria-label', U.tr(titleText));
              b.textContent = text;
              b.disabled = disabled;
              return b;
            };

            actions.append(
              mkBtn('↑', 'up', 'Выше', index === 0),
              mkBtn('↓', 'down', 'Ниже', index === U.currentTopbarButtons.length - 1),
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

    if (refs.tbCustomEmpty) refs.tbCustomEmpty.hidden = U.currentTopbarButtons.length > 0;
    if (refs.tbResetAll) refs.tbResetAll.disabled = U.currentTopbarButtons.length === 0;
    U.syncTopbarDraftForm(refs);
  }

  U.editorRefs = editorRefs;
  U.cancelPendingInputTimers = cancelPendingInputTimers;
  U.cloneMap = cloneMap;
  U.pushUndoSnapshot = pushUndoSnapshot;
  U.syncHistoryButtons = syncHistoryButtons;
  U.setSubTab = setSubTab;
  U.syncSubTabs = syncSubTabs;
  U.sendPatch = sendPatch;
  U.replaceUiCustomMap = replaceUiCustomMap;
  U.extractStyleSnapshot = extractStyleSnapshot;
  U.applyStyleToComponent = applyStyleToComponent;
  U.cssColorToHex = cssColorToHex;
  U.normalizeHexInput = normalizeHexInput;
  U.hexToHsl = hexToHsl;
  U.hslToHex = hslToHex;
  U.paintSlider = paintSlider;
  U.paintHslSliders = paintHslSliders;
  U.readThemeDefaults = readThemeDefaults;
  U.populatePageSelect = populatePageSelect;
  U.populateComponentSelect = populateComponentSelect;
  U.filterIconGrid = filterIconGrid;
  U.populateIconGrids = populateIconGrids;
  U.populatePresetsCards = populatePresetsCards;
  U.populateTopbarActions = populateTopbarActions;
  U.syncTopbarDraftForm = syncTopbarDraftForm;
  U.resetTopbarDraft = resetTopbarDraft;
  U.renderTopbarManager = renderTopbarManager;
})();
