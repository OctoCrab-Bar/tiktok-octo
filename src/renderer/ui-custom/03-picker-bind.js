'use strict';

(() => {
  const U = window.__octoUiCustomInt;
  if (!U) return;

  // --- Интерактивный выбор элемента кликом ----------------------------------

  function updatePickerHighlight(target) {
    const refs = U.editorRefs();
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
    const catalog = U.core.collectCatalog(false);
    const meta = catalog.byId.get(compId);
    const pageTitle = U.core.PAGE_LIST.find((p) => p.id === pageId)?.label || pageId;
    const text = meta ? `${U.tr(pageTitle)} → ${U.trLabel(meta.label)}` : compId;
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
    if (!U.pickerActive) return;
    const target = findPickableTarget(event.target);
    if (target === U.pickerHoveredEl) return;
    U.pickerHoveredEl = target;
    updatePickerHighlight(target);
  }

  function onPickerClick(event) {
    if (!U.pickerActive) return;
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
      U.cancelPendingInputTimers();
      U.selectedPage = pageId;
      U.selectedId = compId;
      U.compFilterQuery = '';
      if (U.activeSubTab === 'topbar' || U.activeSubTab === 'presets') {
        U.activeSubTab = 'element';
      }
      const refs = U.editorRefs();
      if (refs.searchInput) refs.searchInput.value = '';
      if (refs.pageSelect) refs.pageSelect.value = U.selectedPage;
      U.pendingIconType = '';
      U.pendingFontPreset = '';
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
    }
  }

  function onPickerKeyDown(event) {
    if (!U.pickerActive) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      stopPicker(true);
    }
  }

  function startPicker() {
    if (U.pickerActive) return;
    U.core.collectCatalog(true);
    U.pickerActive = true;
    U.pickerHoveredEl = null;
    window.octo?.cmd('uiPickerActive', true);

    const refs = U.editorRefs();
    const panel = U.$('panel');
    const minimizeByDefault =
      U.selectedPage === 'titlebar' ||
      U.selectedPage === 'sidenav' ||
      U.selectedPage === 'findbar' ||
      U.selectedPage === 'minibars';
    if (panel) panel.classList.toggle('is-picker-minimized', minimizeByDefault);
    if (refs.pickerBar) refs.pickerBar.hidden = false;
    if (refs.pickerTogglePanel && panel) {
      refs.pickerTogglePanel.textContent = panel.classList.contains('is-picker-minimized')
        ? U.tr('Показать панель')
        : U.tr('Скрыть панель');
    }
    if (refs.pickerStatus) {
      refs.pickerStatus.textContent = U.tr('Кликните на любой элемент · Alt+клик нажимает кнопку');
    }

    document.addEventListener('pointermove', onPickerPointerMove, true);
    document.addEventListener('click', onPickerClick, true);
    document.addEventListener('keydown', onPickerKeyDown, true);
  }

  function stopPicker(restorePanel = true) {
    if (!U.pickerActive) return;
    U.pickerActive = false;
    U.pickerHoveredEl = null;
    window.octo?.cmd('uiPickerActive', false);

    document.removeEventListener('pointermove', onPickerPointerMove, true);
    document.removeEventListener('click', onPickerClick, true);
    document.removeEventListener('keydown', onPickerKeyDown, true);

    const refs = U.editorRefs();
    if (refs.pickerBar) refs.pickerBar.hidden = true;
    if (refs.pickerHighlight) refs.pickerHighlight.hidden = true;
    if (restorePanel) U.$('panel')?.classList.remove('is-picker-minimized');
  }

  function bindEditor() {
    if (U.editorBound) return;
    const refs = U.editorRefs();
    if (!refs.select) return;
    U.editorBound = true;

    U.core.collectCatalog(true);
    U.populatePageSelect(refs);
    U.populateComponentSelect(refs);
    U.populateIconGrids(refs);
    U.populatePresetsCards(refs);
    U.populateTopbarActions(refs, U.currentAppState);

    // --- Под-вкладки, Undo/Redo, Copy/Paste стиля ---
    refs.subTabs?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-comp-tab]');
      if (!btn) return;
      U.setSubTab(btn.dataset.compTab);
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
      U.setSubTab(target.dataset.compTab);
      target.focus();
    });

    refs.undoBtn?.addEventListener('click', () => {
      if (!U.undoStack.length) return;
      U.cancelPendingInputTimers();
      U.redoStack.push(U.cloneMap(U.currentMap));
      const prev = U.undoStack.pop();
      U.currentMap = U.cloneMap(prev);
      window.octo?.cmd('uiCustomReplace', U.currentMap);
      U.syncHistoryButtons(refs);
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
    });

    refs.redoBtn?.addEventListener('click', () => {
      if (!U.redoStack.length) return;
      U.cancelPendingInputTimers();
      U.undoStack.push(U.cloneMap(U.currentMap));
      const next = U.redoStack.pop();
      U.currentMap = U.cloneMap(next);
      window.octo?.cmd('uiCustomReplace', U.currentMap);
      U.syncHistoryButtons(refs);
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
    });

    refs.copyStyleBtn?.addEventListener('click', () => {
      U.copiedStyle = U.extractStyleSnapshot(U.currentMap[U.selectedId]);
      U.syncHistoryButtons(refs);
    });

    refs.pasteStyleBtn?.addEventListener('click', () => {
      if (!U.copiedStyle || !U.selectedId) return;
      const merged = U.applyStyleToComponent(U.currentMap[U.selectedId], U.copiedStyle);
      const nextMap = U.cloneMap(U.currentMap);
      if (Object.keys(merged).length > 0) nextMap[U.selectedId] = merged;
      else delete nextMap[U.selectedId];
      U.replaceUiCustomMap(nextMap, 'paste');
    });

    refs.previewStateTabs?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-preview-state]');
      if (!btn) return;
      U.previewState = btn.dataset.previewState || 'normal';
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
    });

    // --- Конструктор кнопок верхней полосы ---
    refs.tbPresetsGrid?.addEventListener('click', (event) => {
      const card = event.target.closest('[data-tb-layout-preset]');
      if (!card) return;
      const preset = U.TOPBAR_LAYOUT_PRESETS.find((p) => p.id === card.dataset.tbLayoutPreset);
      if (!preset) return;
      const uiCustomPatch = {};
      if (Array.isArray(preset.hiddenBuiltins)) {
        for (const id of preset.hiddenBuiltins) {
          uiCustomPatch[id] = { hidden: true };
        }
      }
      U.resetTopbarDraft(refs);
      window.octo?.cmd('topbarButtonsReplace', {
        buttons: preset.buttons,
        resetBuiltinHidden: preset.resetBuiltinHidden === true,
        uiCustomPatch,
        toast: `${U.tr('Пресет полосы')}: ${U.tr(preset.title)}`,
      });
    });

    refs.tbBuiltinShowAll?.addEventListener('click', () => {
      const nextMap = U.cloneMap(U.currentMap);
      for (const item of U.TOPBAR_BUILTIN_ITEMS) {
        if (nextMap[item.id]?.hidden) {
          const copy = { ...nextMap[item.id] };
          delete copy.hidden;
          if (Object.keys(copy).length > 0) nextMap[item.id] = copy;
          else delete nextMap[item.id];
        }
      }
      U.replaceUiCustomMap(nextMap, 'show-all-builtins');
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
      const nextHidden = !(U.currentMap[id]?.hidden === true);
      U.sendPatch({ hidden: nextHidden }, id, 'tb-builtin');
    });

    refs.tbCustomList?.addEventListener('dragstart', (event) => {
      const row = event.target.closest('[data-tb-row-id]');
      if (!row) return;
      U.dragTopbarId = row.dataset.tbRowId || '';
      row.classList.add('is-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', U.dragTopbarId);
      }
    });

    refs.tbCustomList?.addEventListener('dragover', (event) => {
      const row = event.target.closest('[data-tb-row-id]');
      if (!row || !U.dragTopbarId || row.dataset.tbRowId === U.dragTopbarId) return;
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
      if (!U.dragTopbarId || !targetId || U.dragTopbarId === targetId) {
        U.dragTopbarId = '';
        return;
      }
      const ids = U.currentTopbarButtons.map((b) => b.id);
      const fromIdx = ids.indexOf(U.dragTopbarId);
      const toIdx = ids.indexOf(targetId);
      U.dragTopbarId = '';
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = ids.splice(fromIdx, 1);
      ids.splice(toIdx, 0, moved);
      window.octo?.cmd('topbarButtonsReorder', { ids });
    });

    refs.tbCustomList?.addEventListener('dragend', () => {
      U.dragTopbarId = '';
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
        if (U.editingTopbarId === id) U.resetTopbarDraft(refs);
        window.octo?.cmd('topbarButtonRemove', id);
      } else if (act === 'style') {
        U.cancelPendingInputTimers();
        U.selectedPage = 'titlebar';
        U.selectedId = `customBtn:${id}`;
        if (refs.pageSelect) refs.pageSelect.value = 'titlebar';
        U.activeSubTab = 'style';
        U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
      } else if (act === 'edit') {
        const entry = U.currentTopbarButtons.find((item) => item.id === id);
        if (!entry || entry.cmd === 'separator') return;
        U.editingTopbarId = id;
        if (refs.tbAction) refs.tbAction.value = entry.cmd;
        if (refs.tbUrl) refs.tbUrl.value = entry.cmd === 'openUrl' ? entry.payload || '' : '';
        if (refs.tbLabel) refs.tbLabel.value = entry.label || '';
        if (refs.tbTooltip) refs.tbTooltip.value = entry.tooltip || '';
        if (refs.tbBadge) refs.tbBadge.value = entry.badge || '';
        if (refs.tbAccentHex) refs.tbAccentHex.value = entry.accentColor || '';
        if (refs.tbAccentColor) {
          refs.tbAccentColor.value = entry.accentColor || U.activeColorDefaults.bg || '#8c84a9';
        }
        if (refs.tbAccentReset) refs.tbAccentReset.disabled = !entry.accentColor;
        if (refs.tbSlot) refs.tbSlot.value = entry.slot || 'extra';
        U.draftBtnIconType = entry.iconType || 'preset';
        U.draftBtnIconValue = entry.iconValue || 'sparkle';
        U.syncTopbarDraftForm(refs);
      }
    });

    refs.tbAccentColor?.addEventListener('input', () => {
      if (refs.tbAccentHex) refs.tbAccentHex.value = refs.tbAccentColor.value;
      if (refs.tbAccentReset) refs.tbAccentReset.disabled = false;
    });

    refs.tbAccentHex?.addEventListener('change', () => {
      const hex = U.normalizeHexInput(refs.tbAccentHex.value);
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
      if (refs.tbAccentColor) refs.tbAccentColor.value = U.activeColorDefaults.bg || '#8c84a9';
      refs.tbAccentReset.disabled = true;
    });

    refs.tbIconSearch?.addEventListener('input', () => {
      U.tbIconSearchQuery = refs.tbIconSearch.value;
      U.filterIconGrid(refs.tbIconGrid, U.tbIconSearchQuery, 'all');
    });

    refs.tbAction?.addEventListener('change', () => {
      const info = U.TOPBAR_ACTION_MAP.get(refs.tbAction.value);
      if (!U.editingTopbarId && info?.icon && U.draftBtnIconType === 'preset') {
        U.draftBtnIconValue = info.icon;
      }
      U.syncTopbarDraftForm(refs);
    });

    refs.tbIconType?.addEventListener('change', () => {
      U.draftBtnIconType = refs.tbIconType.value;
      if (U.draftBtnIconType === 'preset' && !U.draftBtnIconValue) U.draftBtnIconValue = 'sparkle';
      U.syncTopbarDraftForm(refs);
    });

    refs.tbIconGrid?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tb-icon-preset]');
      if (!btn) return;
      U.draftBtnIconType = 'preset';
      U.draftBtnIconValue = btn.dataset.tbIconPreset;
      U.syncTopbarDraftForm(refs);
    });

    refs.tbEmojiChips?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tb-emoji]');
      if (!btn) return;
      U.draftBtnIconType = 'emoji';
      U.draftBtnIconValue = btn.dataset.tbEmoji;
      U.syncTopbarDraftForm(refs);
    });

    refs.tbIconEmoji?.addEventListener('input', () => {
      U.draftBtnIconType = 'emoji';
      U.draftBtnIconValue = refs.tbIconEmoji.value.trim();
    });

    refs.tbIconPickBtn?.addEventListener('click', () => {
      U.draftBtnIconType = 'file';
      const targetId = U.editingTopbarId || U.draftBtnId;
      window.octo?.cmd('topbarButtonIconPick', { id: targetId });
      U.syncTopbarDraftForm(refs);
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
      const accentColor = U.normalizeHexInput(refs.tbAccentHex?.value || '');
      const slot = refs.tbSlot?.value || 'extra';
      const iconType = U.draftBtnIconType;
      const activeId = U.editingTopbarId || U.draftBtnId;
      const pending = U.currentAppState?.pendingTopbarIcon;
      let iconValue = U.draftBtnIconValue;
      if (iconType === 'emoji') iconValue = refs.tbIconEmoji?.value.trim() || U.draftBtnIconValue;
      else if (iconType === 'file') {
        iconValue =
          pending && pending.id === activeId ? pending.fileName : U.draftBtnIconValue || 'icon.png';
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

      if (U.editingTopbarId) {
        window.octo?.cmd('topbarButtonUpdate', { id: U.editingTopbarId, patch: payloadObj });
      } else {
        window.octo?.cmd('topbarButtonAdd', payloadObj);
      }
      U.resetTopbarDraft(refs);
    });

    refs.tbCancelEdit?.addEventListener('click', () => U.resetTopbarDraft(refs));
    refs.tbResetAll?.addEventListener('click', () => {
      U.resetTopbarDraft(refs);
      window.octo?.cmd('topbarButtonsReset');
    });

    // --- Выбор страницы, фильтрация и пипетка ---
    refs.pageSelect?.addEventListener('change', () => {
      U.selectedPage = refs.pageSelect.value || 'all';
      U.pendingIconType = '';
      U.pendingFontPreset = '';
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
    });

    refs.searchInput?.addEventListener('input', () => {
      U.compFilterQuery = refs.searchInput.value;
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
    });

    refs.filterModifiedOnly?.addEventListener('click', () => {
      U.compFilterModifiedOnly = !U.compFilterModifiedOnly;
      refs.filterModifiedOnly.classList.toggle('is-active', U.compFilterModifiedOnly);
      refs.filterModifiedOnly.setAttribute('aria-pressed', String(U.compFilterModifiedOnly));
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
    });

    refs.iconSearch?.addEventListener('input', () => {
      U.iconSearchQuery = refs.iconSearch.value;
      U.filterIconGrid(refs.iconPresetGrid, U.iconSearchQuery, U.iconCategoryFilter);
    });

    refs.iconCatChips?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-icon-cat]');
      if (!btn) return;
      U.iconCategoryFilter = btn.dataset.iconCat || 'all';
      for (const chip of refs.iconCatChips.children) {
        chip.classList.toggle('is-active', chip.dataset.iconCat === U.iconCategoryFilter);
      }
      U.filterIconGrid(refs.iconPresetGrid, U.iconSearchQuery, U.iconCategoryFilter);
    });

    refs.pickElementBtn?.addEventListener('click', startPicker);
    refs.pickerCancel?.addEventListener('click', () => stopPicker(true));
    refs.pickerTogglePanel?.addEventListener('click', () => {
      const panel = U.$('panel');
      if (!panel) return;
      panel.classList.toggle('is-picker-minimized');
      if (refs.pickerTogglePanel) {
        refs.pickerTogglePanel.textContent = panel.classList.contains('is-picker-minimized')
          ? U.tr('Показать панель')
          : U.tr('Скрыть панель');
      }
    });

    // --- Основной редактор выбранного элемента ---
    refs.select.addEventListener('change', () => {
      U.cancelPendingInputTimers();
      U.selectedId = refs.select.value;
      U.pendingIconType = '';
      U.pendingFontPreset = '';
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
    });

    refs.chips?.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-comp-chip]');
      if (!chip) return;
      const targetId = chip.dataset.compChip;
      const meta = U.core.collectCatalog(false).byId.get(targetId);
      if (meta && U.selectedPage !== 'all' && meta.page !== U.selectedPage) {
        U.selectedPage = meta.page;
        if (refs.pageSelect) refs.pageSelect.value = U.selectedPage;
      }
      U.cancelPendingInputTimers();
      U.selectedId = targetId;
      U.pendingIconType = '';
      U.pendingFontPreset = '';
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
    });

    const pushLabel = (targetId = U.selectedId, value = refs.labelInput.value) => {
      clearTimeout(U.labelTimer);
      U.labelTimer = null;
      U.sendPatch({ label: value }, targetId);
    };
    refs.labelInput?.addEventListener('input', () => {
      clearTimeout(U.labelTimer);
      const targetId = U.selectedId;
      const value = refs.labelInput.value;
      U.labelTimer = setTimeout(() => pushLabel(targetId, value), 140);
    });
    refs.labelInput?.addEventListener('change', () => pushLabel());

    const pushTooltip = (targetId = U.selectedId, value = refs.tooltipInput.value) => {
      clearTimeout(U.tipTimer);
      U.tipTimer = null;
      U.sendPatch({ tooltip: value }, targetId);
    };
    refs.tooltipInput?.addEventListener('input', () => {
      clearTimeout(U.tipTimer);
      const targetId = U.selectedId;
      const value = refs.tooltipInput.value;
      U.tipTimer = setTimeout(() => pushTooltip(targetId, value), 140);
    });
    refs.tooltipInput?.addEventListener('change', () => pushTooltip());

    refs.hiddenRow?.addEventListener('click', () => {
      const next = !(U.currentMap[U.selectedId]?.hidden === true);
      U.sendPatch({ hidden: next });
    });

    refs.iconType?.addEventListener('change', () => {
      const nextType = refs.iconType.value;
      U.pendingIconType = nextType === 'emoji' || nextType === 'file' ? nextType : '';
      if (nextType === 'preset') {
        const curVal =
          U.currentMap[U.selectedId]?.iconType === 'preset'
            ? U.currentMap[U.selectedId]?.iconValue
            : '';
        U.sendPatch({ iconType: 'preset', iconValue: curVal || U.core.ICON_PRESETS[0].id });
      } else if (nextType === 'file') {
        if (U.currentMap[U.selectedId]?.iconDataUrl) {
          U.sendPatch({ iconType: 'file' });
        } else {
          window.octo?.cmd('uiCustomIconPick', { id: U.selectedId });
        }
      } else if (nextType === 'emoji') {
        const curEmoji =
          U.currentMap[U.selectedId]?.iconType === 'emoji'
            ? U.currentMap[U.selectedId]?.iconValue || ''
            : '';
        if (curEmoji) U.sendPatch({ iconType: 'emoji', iconValue: curEmoji });
        else U.sendPatch({ iconType: 'default', iconValue: '' });
      } else {
        U.sendPatch({ iconType: nextType, iconValue: '' });
      }
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
    });

    refs.iconPresetGrid?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-icon-preset]');
      if (!btn) return;
      U.pendingIconType = '';
      U.sendPatch({ iconType: 'preset', iconValue: btn.dataset.iconPreset });
    });

    refs.iconEmojiInput?.addEventListener('input', () => {
      clearTimeout(U.emojiTimer);
      const targetId = U.selectedId;
      const val = refs.iconEmojiInput.value.trim();
      U.emojiTimer = setTimeout(() => {
        U.emojiTimer = null;
        if (val) U.pendingIconType = '';
        U.sendPatch({ iconType: val ? 'emoji' : 'default', iconValue: val }, targetId);
      }, 120);
    });

    refs.iconEmojiChips?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-emoji]');
      if (!btn) return;
      U.pendingIconType = '';
      refs.iconEmojiInput.value = btn.dataset.emoji;
      U.sendPatch({ iconType: 'emoji', iconValue: btn.dataset.emoji });
    });

    refs.iconPickBtn?.addEventListener('click', () => {
      window.octo?.cmd('uiCustomIconPick', { id: U.selectedId });
    });

    const bindColorField = (picker, hexInput, resetBtn, fieldKey) => {
      picker?.addEventListener('focus', () => {
        U.activeCompColorRole = fieldKey;
        U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
      });
      picker?.addEventListener('input', () => {
        const val = picker.value;
        U.activeCompColorRole = fieldKey;
        if (hexInput) hexInput.value = val;
        U.sendPatch({ [fieldKey]: val });
      });
      hexInput?.addEventListener('focus', () => {
        U.activeCompColorRole = fieldKey;
        U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
      });
      hexInput?.addEventListener('change', () => {
        const hex = U.normalizeHexInput(hexInput.value);
        U.activeCompColorRole = fieldKey;
        if (!hexInput.value.trim()) {
          U.sendPatch({ [fieldKey]: '' });
          return;
        }
        if (hex) {
          hexInput.value = hex;
          if (picker) picker.value = hex;
          U.sendPatch({ [fieldKey]: hex });
        }
      });
      resetBtn?.addEventListener('click', () => {
        U.sendPatch({ [fieldKey]: '' });
      });
    };

    bindColorField(refs.fgColor, refs.fgHex, refs.fgReset, 'fgColor');
    bindColorField(refs.bgColor, refs.bgHex, refs.bgReset, 'bgColor');
    bindColorField(refs.bgGradColor, refs.bgGradHex, refs.bgGradReset, 'bgGradientColor');
    bindColorField(refs.borderColor, refs.borderHex, refs.borderReset, 'borderColor');

    refs.gradientAngle?.addEventListener('input', () => {
      const angle = Number(refs.gradientAngle.value) || 0;
      U.paintSlider(refs.gradientAngle);
      if (refs.gradientAngleVal) refs.gradientAngleVal.textContent = `${angle}°`;
      U.sendPatch({ bgGradientAngle: angle }, U.selectedId, 'grad-angle');
    });

    refs.borderWidth?.addEventListener('input', () => {
      const val = Number(refs.borderWidth.value) || 0;
      U.paintSlider(refs.borderWidth);
      if (refs.borderWidthValue) {
        refs.borderWidthValue.textContent = val > 0 ? `${val} px` : U.tr('Авто');
      }
      U.sendPatch({ borderWidth: val }, U.selectedId, 'border-w');
    });

    refs.borderStyle?.addEventListener('change', () => {
      U.sendPatch({ borderStyle: refs.borderStyle.value }, U.selectedId);
    });

    refs.shadow?.addEventListener('change', () => {
      U.sendPatch({ shadow: refs.shadow.value }, U.selectedId);
    });

    refs.backdropBlur?.addEventListener('input', () => {
      const val = Number(refs.backdropBlur.value) || 0;
      U.paintSlider(refs.backdropBlur);
      if (refs.backdropBlurValue) {
        refs.backdropBlurValue.textContent = val > 0 ? `${val} px` : U.tr('Выкл');
      }
      U.sendPatch({ backdropBlur: val }, U.selectedId, 'blur');
    });

    refs.hoverEffect?.addEventListener('change', () => {
      U.sendPatch({ hoverEffect: refs.hoverEffect.value }, U.selectedId);
    });

    refs.colorRoleTabs?.addEventListener('click', (event) => {
      const tab = event.target.closest('[data-comp-color-role]');
      if (!tab) return;
      U.activeCompColorRole = tab.dataset.compColorRole;
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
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
      U.activeCompColorRole = target.dataset.compColorRole;
      U.renderEditor(U.currentMap, U.currentTopbarButtons, U.currentAppState);
      target.focus();
    });

    const pushHslColor = () => {
      const hsl = {
        h: Number(refs.colorHue?.value) || 0,
        s: Number(refs.colorSat?.value) || 0,
        l: Number(refs.colorLight?.value) || 0,
      };
      U.paintHslSliders(refs.colorHue, refs.colorSat, refs.colorLight, hsl);
      if (refs.colorHueVal) refs.colorHueVal.textContent = `${hsl.h}°`;
      if (refs.colorSatVal) refs.colorSatVal.textContent = `${hsl.s} %`;
      if (refs.colorLightVal) refs.colorLightVal.textContent = `${hsl.l} %`;
      const hex = U.hslToHex(hsl.h, hsl.s, hsl.l);
      U.sendPatch({ [U.activeCompColorRole]: hex });
    };

    refs.colorHue?.addEventListener('input', pushHslColor);
    refs.colorSat?.addEventListener('input', pushHslColor);
    refs.colorLight?.addEventListener('input', pushHslColor);

    refs.colorSwatches?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-swatch-hex]');
      if (!btn) return;
      const hex = btn.dataset.swatchHex;
      if (hex) U.sendPatch({ [U.activeCompColorRole]: hex });
    });

    refs.fontPreset?.addEventListener('change', () => {
      const preset = refs.fontPreset.value;
      U.pendingFontPreset = preset === 'custom-name' || preset === 'custom-file' ? preset : '';
      if (preset === 'custom-name') {
        refs.fontNameRow.hidden = false;
        refs.fontFileRow.hidden = true;
        refs.fontNameInput?.focus();
        const family = refs.fontNameInput?.value.trim();
        if (family) {
          U.pendingFontPreset = '';
          U.sendPatch({ fontPreset: 'custom-name', fontFamily: family });
        }
        return;
      }
      if (preset === 'custom-file') {
        refs.fontNameRow.hidden = true;
        refs.fontFileRow.hidden = false;
        if (U.currentMap[U.selectedId]?.fontDataBase64) {
          U.pendingFontPreset = '';
          U.sendPatch({ fontPreset: 'custom-file' });
        } else {
          window.octo?.cmd('uiCustomFontPick', { id: U.selectedId });
        }
        return;
      }
      U.sendPatch({ fontPreset: preset });
    });

    const applyFontName = () => {
      const family = refs.fontNameInput?.value.trim() || '';
      if (!family) return;
      U.pendingFontPreset = '';
      U.sendPatch({ fontPreset: 'custom-name', fontFamily: family });
    };
    refs.fontNameApply?.addEventListener('click', applyFontName);
    refs.fontNameInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        applyFontName();
      }
    });

    refs.fontPickBtn?.addEventListener('click', () => {
      window.octo?.cmd('uiCustomFontPick', { id: U.selectedId });
    });

    refs.fontSize?.addEventListener('input', () => {
      const val = Number(refs.fontSize.value);
      const next = val <= 8 ? 0 : val;
      U.paintSlider(refs.fontSize);
      refs.fontSizeValue.textContent = next > 0 ? `${next} px` : U.tr('Авто');
      U.sendPatch({ fontSize: next });
    });

    refs.fontWeight?.addEventListener('change', () => {
      U.sendPatch({ fontWeight: refs.fontWeight.value });
    });

    refs.textTransform?.addEventListener('change', () => {
      U.sendPatch({ textTransform: refs.textTransform.value });
    });

    refs.letterSpacing?.addEventListener('input', () => {
      const val = Number(refs.letterSpacing.value) || 0;
      U.paintSlider(refs.letterSpacing);
      if (refs.letterSpacingValue) {
        refs.letterSpacingValue.textContent = val !== 0 ? `${val} px` : U.tr('Авто');
      }
      U.sendPatch({ letterSpacing: val }, U.selectedId, 'letter-spacing');
    });

    refs.iconSize?.addEventListener('input', () => {
      const val = Number(refs.iconSize.value);
      const next = val <= 9 ? 0 : val;
      U.paintSlider(refs.iconSize);
      refs.iconSizeValue.textContent = next > 0 ? `${next} px` : U.tr('Авто');
      U.sendPatch({ iconSize: next }, U.selectedId, 'icon-size');
    });

    refs.radius?.addEventListener('input', () => {
      const val = Number(refs.radius.value);
      const next = val < 0 ? -1 : val;
      U.paintSlider(refs.radius);
      refs.radiusValue.textContent = next >= 0 ? `${next} px` : U.tr('Авто');
      U.sendPatch({ radius: next }, U.selectedId, 'radius');
    });

    refs.paddingX?.addEventListener('input', () => {
      const val = Number(refs.paddingX.value);
      const next = val < 0 ? -1 : val;
      U.paintSlider(refs.paddingX);
      if (refs.paddingXValue) {
        refs.paddingXValue.textContent = next >= 0 ? `${next} px` : U.tr('Авто');
      }
      U.sendPatch({ paddingX: next }, U.selectedId, 'pad-x');
    });

    refs.paddingY?.addEventListener('input', () => {
      const val = Number(refs.paddingY.value);
      const next = val < 0 ? -1 : val;
      U.paintSlider(refs.paddingY);
      if (refs.paddingYValue) {
        refs.paddingYValue.textContent = next >= 0 ? `${next} px` : U.tr('Авто');
      }
      U.sendPatch({ paddingY: next }, U.selectedId, 'pad-y');
    });

    refs.height?.addEventListener('input', () => {
      const val = Number(refs.height.value);
      const next = val < 38 ? 0 : val;
      U.paintSlider(refs.height);
      refs.heightValue.textContent = next > 0 ? `${next} px` : U.tr('Авто');
      U.sendPatch({ height: next }, U.selectedId, 'height');
    });

    refs.opacity?.addEventListener('input', () => {
      const val = Number(refs.opacity.value) || 100;
      U.paintSlider(refs.opacity);
      refs.opacityValue.textContent = `${val} %`;
      U.sendPatch({ opacity: val }, U.selectedId, 'opacity');
    });

    refs.stylePresetsGrid?.addEventListener('click', (event) => {
      const card = event.target.closest('[data-comp-style-preset]');
      if (!card || !U.selectedId) return;
      const preset = U.COMPONENT_STYLE_PRESETS.find((p) => p.id === card.dataset.compStylePreset);
      if (!preset) return;
      const merged = U.applyStyleToComponent(U.currentMap[U.selectedId], preset.style);
      const nextMap = U.cloneMap(U.currentMap);
      if (Object.keys(merged).length > 0) nextMap[U.selectedId] = merged;
      else delete nextMap[U.selectedId];
      U.replaceUiCustomMap(nextMap, 'style-preset');
    });

    refs.applyToTopbarBtn?.addEventListener('click', () => {
      const styleObj = U.extractStyleSnapshot(U.currentMap[U.selectedId]);
      const nextMap = U.cloneMap(U.currentMap);
      for (const item of U.TOPBAR_BUILTIN_ITEMS) {
        if (item.id === 'brand' || item.id === 'pagePill') continue;
        const merged = U.applyStyleToComponent(nextMap[item.id], styleObj);
        if (Object.keys(merged).length > 0) nextMap[item.id] = merged;
        else delete nextMap[item.id];
      }
      for (const btn of U.currentTopbarButtons) {
        if (btn.cmd === 'separator') continue;
        const compId = `customBtn:${btn.id}`;
        const merged = U.applyStyleToComponent(nextMap[compId], styleObj);
        if (Object.keys(merged).length > 0) nextMap[compId] = merged;
        else delete nextMap[compId];
      }
      U.replaceUiCustomMap(nextMap, 'batch-topbar');
    });

    refs.applyToPageBtn?.addEventListener('click', () => {
      const catalog = U.core.collectCatalog(false);
      const activeMeta = catalog.byId.get(U.selectedId);
      const targetPage = U.selectedPage !== 'all' ? U.selectedPage : activeMeta?.page || 'titlebar';
      const styleObj = U.extractStyleSnapshot(U.currentMap[U.selectedId]);
      const nextMap = U.cloneMap(U.currentMap);
      for (const item of catalog.list) {
        if (item.page !== targetPage || item.id === 'titlebar' || item.id === 'panel') continue;
        const merged = U.applyStyleToComponent(nextMap[item.id], styleObj);
        if (Object.keys(merged).length > 0) nextMap[item.id] = merged;
        else delete nextMap[item.id];
      }
      U.replaceUiCustomMap(nextMap, 'batch-page');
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
      U.cancelPendingInputTimers();
      U.pendingIconType = '';
      U.pendingFontPreset = '';
      U.pushUndoSnapshot('reset-one');
      window.octo?.cmd('uiCustomReset', U.selectedId);
    });

    refs.resetAllBtn?.addEventListener('click', () => {
      U.cancelPendingInputTimers();
      U.pendingIconType = '';
      U.pendingFontPreset = '';
      U.pushUndoSnapshot('reset-all');
      window.octo?.cmd('uiCustomReset', 'all');
    });
  }

  U.bindEditor = bindEditor;
})();
