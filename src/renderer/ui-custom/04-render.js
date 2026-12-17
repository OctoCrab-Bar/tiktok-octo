'use strict';

(() => {
  const U = window.__octoUiCustomInt;
  if (!U) return;

  function renderPreview(refs, meta, cfg) {
    if (!refs.previewBox || !refs.previewIcon || !refs.previewLabel) return;
    const box = refs.previewBox;
    U.core.applyVisualStyles(meta.id, box, cfg);

    if (refs.previewTargetName) {
      refs.previewTargetName.textContent = U.trLabel(meta.label);
    }

    if (refs.previewStateTabs) {
      for (const tab of refs.previewStateTabs.children) {
        const active = tab.dataset.previewState === U.previewState;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
      }
    }

    box.classList.toggle('is-preview-hover', U.previewState === 'hover');
    box.classList.toggle('is-on', U.previewState === 'active');

    refs.previewIcon.replaceChildren();
    refs.previewIcon.hidden = false;
    if (!meta.supportsIcon || cfg.iconType === 'none') {
      refs.previewIcon.hidden = true;
    } else if (cfg.iconType === 'preset' && cfg.iconValue) {
      const svg = U.core.buildSvgIcon(cfg.iconValue);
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
      const svg = U.core.buildSvgIcon('sparkle');
      if (svg) refs.previewIcon.append(svg);
    }
    if (cfg.iconSize > 0) {
      refs.previewIcon.style.setProperty('--octo-comp-icon-size', `${cfg.iconSize}px`);
    } else {
      refs.previewIcon.style.removeProperty('--octo-comp-icon-size');
    }

    const previewText = cfg.label || meta.defaultLabel || U.tr(meta.label);
    refs.previewLabel.textContent = previewText;
    box.classList.toggle('is-hidden-preview', cfg.hidden === true);
  }

  function renderEditor(customMap, topbarButtons, appState) {
    U.currentMap = customMap && typeof customMap === 'object' ? customMap : {};
    if (Array.isArray(topbarButtons)) U.currentTopbarButtons = topbarButtons;
    if (appState && typeof appState === 'object') U.currentAppState = appState;
    if (U.currentAppState && U.currentAppState.panel === false) return;

    U.bindEditor();
    const refs = U.editorRefs();
    if (!refs.select) return;

    U.readThemeDefaults();
    U.syncSubTabs(refs);
    U.syncHistoryButtons(refs);
    U.populatePageSelect(refs);
    U.populatePresetsCards(refs);
    U.populateTopbarActions(refs, U.currentAppState);
    U.renderTopbarManager(refs);
    U.populateComponentSelect(refs);

    const catalog = U.core.collectCatalog(false);
    const meta = catalog.byId.get(U.selectedId) || catalog.list[0];
    if (!meta) return;
    U.selectedId = meta.id;

    if (document.activeElement !== refs.pageSelect && refs.pageSelect) {
      refs.pageSelect.value = U.selectedPage;
    }
    if (document.activeElement !== refs.select) {
      refs.select.value = U.selectedId;
    }

    const cfg = U.currentMap[U.selectedId] || {};

    if (refs.chips) {
      const modifiedIds = Object.keys(U.currentMap);
      refs.chips.hidden = modifiedIds.length === 0;
      const chipsSig = `${U.currentAppState?.language || 'ru'}#${U.selectedId}#${modifiedIds
        .map((id) => `${id}:${catalog.byId.get(id)?.label || ''}`)
        .join('|')}`;
      if (refs.chips.dataset.chipsSig !== chipsSig) {
        refs.chips.dataset.chipsSig = chipsSig;
        refs.chips.replaceChildren(
          ...modifiedIds.map((id) => {
            const itemMeta = catalog.byId.get(id);
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = `comp-chip${id === U.selectedId ? ' is-active' : ''}`;
            chip.dataset.compChip = id;
            chip.dataset.i18nSkip = '1';
            chip.textContent = U.trLabel(itemMeta ? itemMeta.label : id);
            return chip;
          }),
        );
      }
    }

    renderPreview(refs, meta, cfg);

    if (refs.labelRow) refs.labelRow.hidden = !meta.supportsLabel;
    if (refs.labelInput && document.activeElement !== refs.labelInput) {
      refs.labelInput.value = cfg.label || '';
      refs.labelInput.placeholder = meta.defaultLabel
        ? U.tr(meta.defaultLabel)
        : U.tr('Своё название');
    }
    if (refs.tooltipInput && document.activeElement !== refs.tooltipInput) {
      refs.tooltipInput.value = cfg.tooltip || '';
      refs.tooltipInput.placeholder = meta.defaultTooltip
        ? U.tr(meta.defaultTooltip)
        : U.tr('По умолчанию');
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
      if (cfg.iconType && cfg.iconType === U.pendingIconType) U.pendingIconType = '';
      const iconType = U.pendingIconType || cfg.iconType || 'default';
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
          iconType === 'file' && cfg.iconValue ? cfg.iconValue : U.tr('Файл не выбран');
      }
    }

    if (refs.fgColor) refs.fgColor.value = cfg.fgColor || U.activeColorDefaults.fg;
    if (refs.fgHex && document.activeElement !== refs.fgHex) refs.fgHex.value = cfg.fgColor || '';
    if (refs.fgReset) refs.fgReset.disabled = !cfg.fgColor;

    if (refs.bgColor) refs.bgColor.value = cfg.bgColor || U.activeColorDefaults.bg;
    if (refs.bgHex && document.activeElement !== refs.bgHex) refs.bgHex.value = cfg.bgColor || '';
    if (refs.bgReset) refs.bgReset.disabled = !cfg.bgColor;

    if (refs.bgGradColor) refs.bgGradColor.value = cfg.bgGradientColor || U.activeColorDefaults.bg;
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
    U.paintSlider(refs.gradientAngle);
    if (refs.gradientAngleVal) refs.gradientAngleVal.textContent = `${gradAngle}°`;

    if (refs.borderColor) refs.borderColor.value = cfg.borderColor || U.activeColorDefaults.border;
    if (refs.borderHex && document.activeElement !== refs.borderHex) {
      refs.borderHex.value = cfg.borderColor || '';
    }
    if (refs.borderReset) refs.borderReset.disabled = !cfg.borderColor;

    if (refs.colorRoleTabs) {
      for (const tab of refs.colorRoleTabs.children) {
        const active = tab.dataset.compColorRole === U.activeCompColorRole;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
      }
    }

    const defaultForRole =
      U.activeCompColorRole === 'fgColor'
        ? U.activeColorDefaults.fg
        : U.activeCompColorRole === 'bgColor' || U.activeCompColorRole === 'bgGradientColor'
          ? U.activeColorDefaults.bg
          : U.activeColorDefaults.border;
    const activeRoleHex = cfg[U.activeCompColorRole] || defaultForRole;
    const activeHsl = U.hexToHsl(activeRoleHex);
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
    U.paintHslSliders(refs.colorHue, refs.colorSat, refs.colorLight, activeHsl);

    if (refs.colorSwatches) {
      const cs = getComputedStyle(document.documentElement);
      const swatchEntries = U.THEME_SWATCH_TOKENS.map((item) => ({
        item,
        hex: item.hex || U.cssColorToHex(cs.getPropertyValue(item.varName)) || '#8c84a9',
      }));
      const activeRoleHex = cfg[U.activeCompColorRole] || '';
      const swatchSig = `${U.currentAppState?.language || 'ru'}#${activeRoleHex}#${swatchEntries.map((e) => e.hex).join(',')}`;
      if (refs.colorSwatches.dataset.swatchSig !== swatchSig) {
        refs.colorSwatches.dataset.swatchSig = swatchSig;
        refs.colorSwatches.replaceChildren(
          ...swatchEntries.map(({ item, hex }) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `color-swatch-dot${hex === activeRoleHex ? ' is-selected' : ''}`;
            btn.dataset.swatchHex = hex;
            btn.title = `${U.tr(item.label)} (${hex})`;
            btn.setAttribute('aria-label', `${U.tr(item.label)} ${hex}`);
            btn.style.backgroundColor = hex;
            return btn;
          }),
        );
      }
    }

    if (cfg.fontPreset && cfg.fontPreset === U.pendingFontPreset) U.pendingFontPreset = '';
    const fontPreset = U.pendingFontPreset || cfg.fontPreset || 'inherit';
    if (refs.fontPreset && document.activeElement !== refs.fontPreset) {
      refs.fontPreset.value = fontPreset;
    }
    if (refs.fontNameRow) refs.fontNameRow.hidden = fontPreset !== 'custom-name';
    if (refs.fontFileRow) refs.fontFileRow.hidden = fontPreset !== 'custom-file';
    if (refs.fontNameInput && document.activeElement !== refs.fontNameInput) {
      refs.fontNameInput.value = cfg.fontFamily || '';
    }
    if (refs.fontFileName) {
      refs.fontFileName.textContent = cfg.fontFileName || U.tr('Файл не выбран');
    }

    if (refs.fontSize && document.activeElement !== refs.fontSize) {
      refs.fontSize.value = String(cfg.fontSize > 0 ? cfg.fontSize : 8);
    }
    U.paintSlider(refs.fontSize);
    if (refs.fontSizeValue) {
      refs.fontSizeValue.textContent = cfg.fontSize > 0 ? `${cfg.fontSize} px` : U.tr('Авто');
    }

    if (refs.borderWidth && document.activeElement !== refs.borderWidth) {
      refs.borderWidth.value = String(cfg.borderWidth > 0 ? cfg.borderWidth : 0);
    }
    U.paintSlider(refs.borderWidth);
    if (refs.borderWidthValue) {
      refs.borderWidthValue.textContent =
        cfg.borderWidth > 0 ? `${cfg.borderWidth} px` : U.tr('Авто');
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
    U.paintSlider(refs.backdropBlur);
    if (refs.backdropBlurValue) {
      refs.backdropBlurValue.textContent =
        cfg.backdropBlur > 0 ? `${cfg.backdropBlur} px` : U.tr('Выкл');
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
    U.paintSlider(refs.letterSpacing);
    if (refs.letterSpacingValue) {
      refs.letterSpacingValue.textContent = lsVal !== 0 ? `${lsVal} px` : U.tr('Авто');
    }

    if (refs.iconSizeRow) refs.iconSizeRow.hidden = !meta.supportsIcon;
    if (refs.iconSize && document.activeElement !== refs.iconSize) {
      refs.iconSize.value = String(cfg.iconSize > 0 ? cfg.iconSize : 9);
    }
    U.paintSlider(refs.iconSize);
    if (refs.iconSizeValue) {
      refs.iconSizeValue.textContent = cfg.iconSize > 0 ? `${cfg.iconSize} px` : U.tr('Авто');
    }

    if (refs.radius && document.activeElement !== refs.radius) {
      refs.radius.value = String(
        typeof cfg.radius === 'number' && cfg.radius >= 0 ? cfg.radius : -1,
      );
    }
    U.paintSlider(refs.radius);
    if (refs.radiusValue) {
      refs.radiusValue.textContent =
        typeof cfg.radius === 'number' && cfg.radius >= 0 ? `${cfg.radius} px` : U.tr('Авто');
    }

    if (refs.paddingX && document.activeElement !== refs.paddingX) {
      refs.paddingX.value = String(
        typeof cfg.paddingX === 'number' && cfg.paddingX >= 0 ? cfg.paddingX : -1,
      );
    }
    U.paintSlider(refs.paddingX);
    if (refs.paddingXValue) {
      refs.paddingXValue.textContent =
        typeof cfg.paddingX === 'number' && cfg.paddingX >= 0 ? `${cfg.paddingX} px` : U.tr('Авто');
    }

    if (refs.paddingY && document.activeElement !== refs.paddingY) {
      refs.paddingY.value = String(
        typeof cfg.paddingY === 'number' && cfg.paddingY >= 0 ? cfg.paddingY : -1,
      );
    }
    U.paintSlider(refs.paddingY);
    if (refs.paddingYValue) {
      refs.paddingYValue.textContent =
        typeof cfg.paddingY === 'number' && cfg.paddingY >= 0 ? `${cfg.paddingY} px` : U.tr('Авто');
    }

    if (refs.heightRow) refs.heightRow.hidden = !meta.supportsHeight;
    if (refs.height && document.activeElement !== refs.height) {
      refs.height.value = String(cfg.height > 0 ? cfg.height : 37);
    }
    U.paintSlider(refs.height);
    if (refs.heightValue) {
      refs.heightValue.textContent = cfg.height > 0 ? `${cfg.height} px` : U.tr('Авто');
    }

    const op = cfg.opacity || 100;
    if (refs.opacity && document.activeElement !== refs.opacity) {
      refs.opacity.value = String(op);
    }
    U.paintSlider(refs.opacity);
    if (refs.opacityValue) {
      refs.opacityValue.textContent = `${op} %`;
    }

    if (refs.resetBtn) refs.resetBtn.disabled = Object.keys(cfg).length === 0;
    if (refs.resetAllBtn) refs.resetAllBtn.disabled = Object.keys(U.currentMap).length === 0;
  }

  U.renderEditor = renderEditor;

  window.octoUiCustom = {
    ICON_PRESETS: U.core.ICON_PRESETS,
    colorHelpers: {
      normalizeHex: U.normalizeHexInput,
      hexToHsl: U.hexToHsl,
      hslToHex: U.hslToHex,
      paintSlider: U.paintSlider,
      paintHslSliders: U.paintHslSliders,
    },
    apply: U.core.applyAll,
    renderTopbarButtons: U.renderTopbarButtons,
    renderEditor,
    setTab: U.setSubTab,
    getPageTitle: U.core.getPageTitle,
    isPicking: () => U.pickerActive,
  };

  delete window.__octoUiCustomInt;
})();
