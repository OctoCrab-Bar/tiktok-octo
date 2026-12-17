'use strict';

/* global requestAnimationFrame, localStorage */

(() => {
  const C = window.__octoChatInt;
  if (!C) return;

  async function submitPetRename() {
    if (C.petRenamePending || !C.currentPet) return;
    const name = String(C.el.threadPetRenameInput?.value || '').trim();
    const showError = (code) => {
      if (!C.el.threadPetRenameError) return;
      C.el.threadPetRenameError.textContent = C.petRenameErrorText(code);
      C.el.threadPetRenameError.hidden = false;
    };
    if (!name) {
      showError('empty');
      return;
    }
    if ([...name].length > 20) {
      showError('too-long');
      return;
    }
    C.petRenamePending = true;
    if (C.el.threadPetRenameInput) C.el.threadPetRenameInput.disabled = true;
    if (C.el.threadPetRenameOk) C.el.threadPetRenameOk.disabled = true;
    if (C.el.threadPetRenameCancel) C.el.threadPetRenameCancel.disabled = true;
    try {
      const res = await C.api.renamePet(C.currentPet.conversationId, name);
      if (res?.ok) {
        C.closePetRename();
        C.api.refresh?.();
      } else {
        showError(res?.error);
      }
    } catch {
      showError('');
    } finally {
      C.petRenamePending = false;
      if (C.el.threadPetRenameInput) C.el.threadPetRenameInput.disabled = false;
      if (C.el.threadPetRenameOk) C.el.threadPetRenameOk.disabled = false;
      if (C.el.threadPetRenameCancel) C.el.threadPetRenameCancel.disabled = false;
      if (C.el.threadPetRenameBtn) C.el.threadPetRenameBtn.disabled = false;
    }
  }

  function syncPetActionButtons() {
    const convId = C.currentPet?.conversationId || '';
    const renameOn = Boolean(convId && C.petRenameConvId === convId);
    const wardrobeOn = Boolean(convId && C.wardrobeConvId === convId);
    const mapOn = Boolean(convId && C.petMapConvId === convId);
    if (C.el.threadPetCard) {
      C.el.threadPetCard.classList.toggle('is-wardrobe-open', wardrobeOn);
    }
    if (C.el.threadPetRenameBtn) {
      C.el.threadPetRenameBtn.classList.toggle('is-active', renameOn);
      C.el.threadPetRenameBtn.setAttribute('aria-pressed', String(renameOn));
    }
    if (C.el.threadPetWardrobeBtn) {
      C.el.threadPetWardrobeBtn.classList.toggle('is-active', wardrobeOn);
      C.el.threadPetWardrobeBtn.setAttribute('aria-pressed', String(wardrobeOn));
    }
    if (C.el.threadPetMapBtn) {
      C.el.threadPetMapBtn.classList.toggle('is-active', mapOn);
      C.el.threadPetMapBtn.setAttribute('aria-pressed', String(mapOn));
    }
  }

  function closeWardrobe() {
    C.wardrobeConvId = '';
    C.wardrobePending = false;
    C.wardrobeTabs = [];
    C.wardrobeCatalog = new Map();
    C.wardrobeDraft = new Map();
    C.wardrobeActiveTab = 0;
    if (C.el.threadPetWardrobe) C.el.threadPetWardrobe.hidden = true;
    if (C.el.threadPetWardrobeError) C.el.threadPetWardrobeError.hidden = true;
    if (C.el.threadPetWardrobeSave) C.el.threadPetWardrobeSave.disabled = false;
    if (C.el.threadPetWardrobeClose) C.el.threadPetWardrobeClose.disabled = false;
    if (C.el.threadPetWardrobeBtn) C.el.threadPetWardrobeBtn.disabled = false;
    if (C.el.threadPetWardrobePreview) C.el.threadPetWardrobePreview.hidden = true;
    syncPetActionButtons();
  }

  function showWardrobeError(code) {
    if (!C.el.threadPetWardrobeError) return;
    C.el.threadPetWardrobeError.textContent = C.petRenameErrorText(
      code === 'network' ? 'network' : code,
    );
    C.el.threadPetWardrobeError.hidden = false;
  }

  // --- Сцена питомца (Spine) ---

  const petSpineAssetsPromises = new Map();

  const petStages = new WeakMap();

  function loadPetSpineAssets(level) {
    const numeric = Number(level);
    const lv = Number.isInteger(numeric) && numeric >= 1 && numeric <= 9 ? numeric : 1;
    if (!petSpineAssetsPromises.has(lv)) {
      petSpineAssetsPromises.set(
        lv,
        (async () => {
          if (!window.OctoPetSpine || typeof C.api.getPetSpineAssets !== 'function') return null;
          try {
            const res = await C.api.getPetSpineAssets(lv);
            return res && res.json && res.atlasText && res.pngDataUrl ? res : null;
          } catch {
            return null;
          }
        })(),
      );
    }
    return petSpineAssetsPromises.get(lv);
  }

  async function ensurePetStage(containerEl, level, items, stageOpts) {
    if (!containerEl || !window.OctoPetSpine) return null;
    const numeric = Number(level);
    const lv = Number.isInteger(numeric) && numeric >= 1 && numeric <= 9 ? numeric : 1;
    const assets = await loadPetSpineAssets(lv);
    if (!assets) return null;
    const existing = petStages.get(containerEl);
    if (existing && existing.level === lv && existing.stage) {
      if (typeof existing.stage.setItems === 'function') existing.stage.setItems(items);
      return existing.stage;
    }
    if (existing && existing.stage && typeof existing.stage.destroy === 'function') {
      try {
        existing.stage.destroy();
      } catch {
        /* старая сцена уже уничтожена */
      }
    }
    let stage = null;
    try {
      stage = window.OctoPetSpine.createStage(containerEl, assets, { items, ...(stageOpts || {}) });
    } catch {
      return null;
    }
    if (stage) petStages.set(containerEl, { level: lv, stage });
    return stage || null;
  }

  function petStageItemsFromOutfit(pet) {
    const items = Array.isArray(pet?.outfit?.items) ? pet.outfit.items : [];
    return items
      .filter((it) => it && it.name && typeof it.name === 'string')
      .map((it) => ({
        id: it.id,
        slot: it.slot,
        transform: it.transform,
        src: `pet-items/${it.name}.png`,
      }));
  }

  function petStageItemsFromDraft() {
    return Array.from(C.wardrobeDraft.values())
      .filter((it) => it && it.name)
      .map((it) => ({
        id: it.id,
        slot: it.slot,
        transform: it.transform,
        src: `pet-items/${it.name}.png`,
      }));
  }

  function petPreviewStageOpts() {
    return {
      interactive: true,
      onTransform: (id, tr) => {
        const e = C.wardrobeDraft && C.wardrobeDraft.get ? C.wardrobeDraft.get(id) : null;
        if (e) e.transform = tr;
      },
    };
  }

  function refreshWardrobePreview() {
    const box = C.el.threadPetWardrobePreview;
    if (!box) return;
    const convId = C.wardrobeConvId;
    void ensurePetStage(
      box,
      Number(C.currentPet?.level) || 1,
      petStageItemsFromDraft(),
      petPreviewStageOpts(),
    ).then((stage) => {
      if (stage && convId && C.wardrobeConvId === convId) box.hidden = false;
    });
  }

  function renderWardrobe() {
    if (!C.el.threadPetWardrobeTabs || !C.el.threadPetWardrobeGrid) return;
    C.el.threadPetWardrobeTabs.replaceChildren();
    for (const group of C.wardrobeTabs) {
      const tabBtn = document.createElement('button');
      tabBtn.type = 'button';
      tabBtn.className = 'chat-pet-wardrobe-tab';
      if (group.tab === C.wardrobeActiveTab) tabBtn.classList.add('is-active');
      tabBtn.textContent = C.PET_SLOT_NAMES[group.tab] || `Слот ${group.tab}`;
      tabBtn.addEventListener('click', () => {
        C.wardrobeActiveTab = group.tab;
        renderWardrobe();
      });
      C.el.threadPetWardrobeTabs.appendChild(tabBtn);
    }
    const grid = C.el.threadPetWardrobeGrid;
    grid.replaceChildren();
    const group = C.wardrobeTabs.find((g) => g.tab === C.wardrobeActiveTab);
    const catalogItems = group ? group.items : [];
    const slotToTab = new Map();
    for (const g of C.wardrobeTabs) {
      for (const it of g.items || []) {
        if (!slotToTab.has(it.slot)) slotToTab.set(it.slot, g.tab);
      }
    }
    const extraItems = Array.from(C.wardrobeDraft.values()).filter(
      (item) => !C.wardrobeCatalog.has(item.id) && slotToTab.get(item.slot) === C.wardrobeActiveTab,
    );
    for (const entry of [...extraItems, ...catalogItems]) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'chat-pet-wardrobe-tile';
      if (C.wardrobeDraft.has(entry.id)) tile.classList.add('is-on');
      const emoji = document.createElement('span');
      emoji.className = 'chat-pet-wardrobe-emoji';
      emoji.textContent = C.PET_SLOT_EMOJI[entry.slot || C.wardrobeActiveTab] || '🎽';
      tile.appendChild(emoji);
      const chain = [];
      if (entry.name) chain.push(`pet-items/${entry.name}.png`);
      if (entry.thumbnail) chain.push(entry.thumbnail);
      if (Array.isArray(entry.urls) && entry.urls[0]) chain.push(entry.urls[0]);
      if (chain.length) {
        const img = document.createElement('img');
        img.alt = '';
        img.loading = 'lazy';
        let step = 0;
        img.addEventListener('load', () => tile.classList.add('has-img'));
        img.addEventListener('error', () => {
          step += 1;
          if (step < chain.length) img.src = chain[step];
          else img.remove();
        });
        img.src = chain[0];
        tile.appendChild(img);
      }
      const label = document.createElement('span');
      label.className = 'chat-pet-wardrobe-id';
      label.setAttribute('data-i18n-skip', '');
      label.textContent = entry.name ? `${entry.name} #${entry.id}` : `#${entry.id}`;
      tile.appendChild(label);
      tile.addEventListener('click', () => {
        if (C.wardrobePending) return;
        if (C.wardrobeDraft.has(entry.id)) {
          C.wardrobeDraft.delete(entry.id);
        } else {
          C.wardrobeDraft.set(entry.id, {
            id: entry.id,
            slot: entry.slot || C.wardrobeActiveTab,
            transform: entry.transform || { position: ['0', '0'], rotation: '0', scale: '1' },
            name: entry.name || '',
            thumbnail: entry.thumbnail || '',
            urls: entry.urls || [],
          });
        }
        renderWardrobe();
      });
      grid.appendChild(tile);
    }
    if (!catalogItems.length && !extraItems.length) {
      const empty = document.createElement('div');
      empty.className = 'chat-pet-wardrobe-empty';
      empty.textContent = C.wardrobeTabs.length
        ? C.tr('В этой вкладке пока пусто')
        : C.tr('Гардероб пока закрыт — откроется по мере роста питомца.');
      grid.appendChild(empty);
    }
    if (C.el.threadPetWardrobePreview && !C.el.threadPetWardrobePreview.hidden) {
      void ensurePetStage(
        C.el.threadPetWardrobePreview,
        Number(C.currentPet?.level) || 1,
        petStageItemsFromDraft(),
        petPreviewStageOpts(),
      );
    }
  }

  async function openWardrobe() {
    if (C.wardrobePending || !C.currentPet || C.currentPet.status !== 2) return;
    const convId = C.currentPet.conversationId || '';
    if (!convId || typeof C.api.getPetWardrobe !== 'function') return;
    if (C.wardrobeConvId && C.wardrobeConvId === convId) {
      closeWardrobe();
      return;
    }
    if (!C.petRenamePending && C.petRenameConvId) C.closePetRename?.();
    if (C.petMapConvId) {
      C.petMapConvId = '';
      if (C.el.threadPetMap) C.el.threadPetMap.hidden = true;
    }
    C.wardrobeConvId = convId;
    syncPetActionButtons();
    if (C.el.threadPetWardrobe) C.el.threadPetWardrobe.hidden = false;
    if (C.el.threadPetWardrobeError) C.el.threadPetWardrobeError.hidden = true;
    if (C.el.threadPetWardrobeTabs) C.el.threadPetWardrobeTabs.replaceChildren();
    if (C.el.threadPetWardrobeGrid) {
      C.el.threadPetWardrobeGrid.replaceChildren();
      const loading = document.createElement('div');
      loading.className = 'chat-pet-wardrobe-empty';
      loading.textContent = C.tr('Загрузка гардероба…');
      C.el.threadPetWardrobeGrid.appendChild(loading);
    }
    C.wardrobePending = true;
    try {
      const res = await C.api.getPetWardrobe(convId);
      if (C.wardrobeConvId !== convId) return;
      if (C.currentPet && C.currentPet.conversationId !== convId) {
        C.closeWardrobe();
        return;
      }
      if (!res?.ok) {
        showWardrobeError(res?.error);
        return;
      }
      C.wardrobeTabs = Array.isArray(res.tabs) ? res.tabs : [];
      C.wardrobeCatalog = new Map();
      for (const group of C.wardrobeTabs) {
        for (const item of group.items || []) C.wardrobeCatalog.set(item.id, item);
      }
      C.wardrobeDraft = new Map();
      const outfit =
        res.currentOutfit && typeof res.currentOutfit === 'object' ? res.currentOutfit : null;
      C.wardrobeLevel = Number(outfit?.appearance_level) || 0;
      const equipped = Array.isArray(outfit?.equipped_accessories)
        ? outfit.equipped_accessories
        : [];
      for (const item of equipped) {
        const id = Number(item?.id);
        if (!Number.isFinite(id) || id <= 0) continue;
        const catalog = C.wardrobeCatalog.get(Math.trunc(id));
        C.wardrobeDraft.set(Math.trunc(id), {
          id: Math.trunc(id),
          slot: Number(item?.slot) || catalog?.slot || 0,
          transform: item?.transform ||
            catalog?.transform || { position: ['0', '0'], rotation: '0', scale: '1' },
          thumbnail: catalog?.thumbnail || '',
          urls: catalog?.urls || [],
          name: catalog?.name || '',
        });
      }
      const firstEquipped = C.wardrobeDraft.values().next().value;
      const firstSlotToTab = new Map();
      for (const g of C.wardrobeTabs) {
        for (const it of g.items || []) {
          if (!firstSlotToTab.has(it.slot)) firstSlotToTab.set(it.slot, g.tab);
        }
      }
      C.wardrobeActiveTab = firstSlotToTab.get(firstEquipped?.slot) || C.wardrobeTabs[0]?.tab || 1;
      renderWardrobe();
      refreshWardrobePreview();
    } catch {
      if (C.wardrobeConvId === convId) showWardrobeError('');
    } finally {
      C.wardrobePending = false;
      if (C.el.threadPetWardrobeBtn) C.el.threadPetWardrobeBtn.disabled = false;
    }
  }

  async function saveWardrobe() {
    if (C.wardrobePending || !C.wardrobeConvId || typeof C.api.setPetOutfit !== 'function') return;
    C.wardrobePending = true;
    if (C.el.threadPetWardrobeSave) C.el.threadPetWardrobeSave.disabled = true;
    if (C.el.threadPetWardrobeClose) C.el.threadPetWardrobeClose.disabled = true;
    try {
      const equipped = Array.from(C.wardrobeDraft.values()).map((item) => ({
        id: item.id,
        slot: item.slot,
        transform: item.transform,
      }));
      const res = await C.api.setPetOutfit(C.wardrobeConvId, equipped, C.wardrobeLevel);
      if (res?.ok) {
        C.closeWardrobe();
        C.api.refresh?.();
      } else {
        showWardrobeError(res?.error);
      }
    } catch {
      showWardrobeError('');
    } finally {
      C.wardrobePending = false;
      if (C.el.threadPetWardrobeSave) C.el.threadPetWardrobeSave.disabled = false;
      if (C.el.threadPetWardrobeClose) C.el.threadPetWardrobeClose.disabled = false;
      if (C.el.threadPetWardrobeBtn) C.el.threadPetWardrobeBtn.disabled = false;
    }
  }

  const PET_TASK_LABELS = {
    'send 1 message to each other': 'Отправьте друг другу 1 сообщение',
    'each share 2 posts to the chat': 'Отправьте в чат 2 публикации',
    'send 10 messages to each other': 'Отправьте друг другу 10 сообщений',
  };

  function petTaskLabel(task) {
    const raw = String(task?.description || '').trim();
    if (!raw) return '';
    const key = raw.toLowerCase().replace(/\s+/g, ' ');
    if (PET_TASK_LABELS[key]) return PET_TASK_LABELS[key];
    if (/share|post/.test(key)) return 'Поделитесь публикацией в чате';
    if (/comment/.test(key)) return 'Оставьте комментарий';
    if (/message/.test(key)) return 'Отправьте сообщения друг другу';
    if (/like/.test(key)) return 'Поставьте лайк';
    return raw.slice(0, 80);
  }

  C.petMapConvId = '';

  C.currentPetStreak = null;

  const PET_REWARD_LABELS = {
    appearance: 'Внешность',
    pet_moves: 'Новые движения',
    outfits: 'Гардероб',
    sticker: 'Стикер',
  };

  function petPointsWord(n) {
    const m10 = n % 10;
    const m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return 'очко';
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return 'очка';
    return 'очков';
  }

  function petLevelOf(pet) {
    const exp = Number(pet?.experiencePoints);
    const levels = Array.isArray(pet?.levelInfo?.levels) ? pet.levelInfo.levels : [];
    if (levels.length && Number.isFinite(exp)) {
      let lv = 1;
      for (const e of levels) {
        if (Number(e.experience) <= exp) lv = Math.max(lv, Number(e.level) || 1);
      }
      return lv;
    }
    return Number.isFinite(pet?.level) && pet.level > 0 ? Math.max(1, pet.level) : 0;
  }

  function renderPetMap(pet) {
    const box = C.el.threadPetMap;
    if (!box) return;
    const levels = Array.isArray(pet?.levelInfo?.levels) ? pet.levelInfo.levels : [];
    const open = Boolean(
      pet && C.petMapConvId && C.petMapConvId === pet.conversationId && levels.length,
    );
    box.hidden = !open;
    if (!open) return;
    const cur = petLevelOf(pet);
    const exp = Number(pet.experiencePoints);
    box.replaceChildren();
    const title = document.createElement('div');
    title.className = 'chat-pet-map-title';
    title.textContent = C.tr('Карта прогресса');
    box.appendChild(title);
    const row = document.createElement('div');
    row.className = 'chat-pet-map-row';
    for (const e of levels) {
      const lvl = Number(e.level) || 0;
      const done = lvl < cur;
      const isCur = lvl === cur;
      const node = document.createElement('div');
      node.className = `chat-pet-map-node${done ? ' is-done' : isCur ? ' is-current' : ' is-locked'}`;
      const img = document.createElement('img');
      img.className = 'chat-pet-map-icon';
      img.alt = '';
      img.loading = 'lazy';
      img.src = `pet-assets/levelmap/ic_map_lv${lvl}_${lvl <= cur ? 'color' : 'grey'}.png`;
      img.addEventListener('error', () => {
        const span = document.createElement('span');
        span.className = 'chat-pet-map-emoji';
        span.textContent = done || isCur ? '⭐' : '🔒';
        img.replaceWith(span);
      });
      const lab = document.createElement('span');
      lab.setAttribute('data-i18n-skip', '');
      lab.textContent = `${C.tr('Ур. {0}', lvl)}${done ? ' ✓' : isCur ? '' : ' 🔒'}`;
      const rew = document.createElement('span');
      rew.className = 'chat-pet-map-reward';
      rew.setAttribute('data-i18n-skip', '');
      rew.textContent = (Array.isArray(e.resourceTypes) ? e.resourceTypes : [])
        .map((t) => PET_REWARD_LABELS[t] || t)
        .join(' · ');
      node.append(img, lab, rew);
      if (isCur && Number.isFinite(exp)) {
        const nxt = levels.find((x) => Number(x.level) === lvl + 1);
        const sub = document.createElement('span');
        sub.className = 'chat-pet-map-exp';
        sub.setAttribute('data-i18n-skip', '');
        sub.textContent = nxt ? `${exp}/${nxt.experience}` : `${exp}`;
        node.appendChild(sub);
      }
      row.appendChild(node);
    }
    box.appendChild(row);
  }

  C.petCardHomeParent = null;

  C.petCardHomeNext = null;

  C.petSheetOpen = false;

  C.petSheetCloseTimer = 0;

  function rememberPetCardHome() {
    const card = C.el.threadPetCard;
    if (!card || C.petCardHomeParent) return;
    C.petCardHomeParent = card.parentNode;
    C.petCardHomeNext = card.nextSibling;
  }

  function openPetSheet() {
    const card = C.el.threadPetCard;
    const sheet = C.el.threadPetSheet;
    const home = C.el.threadPetSheetHome;
    if (!card || !sheet || !home) return;
    if (C.petSheetCloseTimer) {
      clearTimeout(C.petSheetCloseTimer);
      C.petSheetCloseTimer = 0;
    }
    if (C.petSheetOpen) {
      sheet.classList.add('is-open');
      if (C.el.threadPetScrim) C.el.threadPetScrim.classList.add('is-open');
      return;
    }
    rememberPetCardHome();
    home.appendChild(card);
    card.classList.remove('is-compact');
    if (C.el.threadPetScrim) C.el.threadPetScrim.hidden = false;
    sheet.hidden = false;
    C.petSheetOpen = true;
    const addOpen = () => {
      sheet.classList.add('is-open');
      if (C.el.threadPetScrim) C.el.threadPetScrim.classList.add('is-open');
    };
    requestAnimationFrame(() => {
      requestAnimationFrame(addOpen);
    });
    setTimeout(addOpen, 80);
    try {
      C.api.refreshPetInfo?.(C.currentPet?.conversationId);
    } catch {}
  }

  function closePetSheet() {
    const card = C.el.threadPetCard;
    if (!card || !C.petSheetOpen) return;
    C.closeWardrobe();
    if (!C.petRenamePending) C.closePetRename?.();
    C.petMapConvId = '';
    if (C.el.threadPetMap) C.el.threadPetMap.hidden = true;
    syncPetActionButtons();
    if (C.el.threadPetSheet) C.el.threadPetSheet.classList.remove('is-open');
    if (C.el.threadPetScrim) C.el.threadPetScrim.classList.remove('is-open');
    if (C.petSheetCloseTimer) clearTimeout(C.petSheetCloseTimer);
    C.petSheetCloseTimer = setTimeout(() => {
      C.petSheetCloseTimer = 0;
      if (C.petCardHomeParent) {
        if (C.petCardHomeNext && C.petCardHomeNext.parentNode === C.petCardHomeParent) {
          C.petCardHomeParent.insertBefore(card, C.petCardHomeNext);
        } else {
          C.petCardHomeParent.appendChild(card);
        }
      }
      card.classList.add('is-compact');
      if (C.el.threadPetScrim) C.el.threadPetScrim.hidden = true;
      if (C.el.threadPetSheet) C.el.threadPetSheet.hidden = true;
      C.petSheetOpen = false;
    }, 360);
  }

  function togglePetSheet() {
    if (!C.currentPet) return;
    if (C.petSheetOpen) closePetSheet();
    else openPetSheet();
  }

  function applyPetWidgetPosition() {
    const w = C.el.threadPetWidget;
    if (!w) return;
    const parent = w.offsetParent || w.parentNode;
    const pw = parent ? parent.clientWidth : 0;
    const ph = parent ? parent.clientHeight : 0;
    let x = pw ? pw - 88 : 12;
    let y = 64;
    try {
      const saved = JSON.parse(localStorage.getItem('octo:pet-widget-pos') || 'null');
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        x = saved.x;
        y = saved.y;
      }
    } catch {}
    if (pw && ph) {
      x = Math.max(4, Math.min(x, Math.max(4, pw - 84)));
      y = Math.max(4, Math.min(y, Math.max(4, ph - 84)));
    }
    w.style.left = `${x}px`;
    w.style.top = `${y}px`;
    w.dataset.positioned = '1';
  }

  function initPetWidget() {
    const w = C.el.threadPetWidget;
    if (!w || w.dataset.bound) return;
    w.dataset.bound = '1';
    let drag = null;
    w.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const rect = w.getBoundingClientRect();
      drag = { x0: e.clientX, y0: e.clientY, left0: rect.left, top0: rect.top, moved: false };
      try {
        w.setPointerCapture(e.pointerId);
      } catch {}
    });
    w.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x0;
      const dy = e.clientY - drag.y0;
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      drag.moved = true;
      w.classList.add('is-dragging');
      const parent = w.offsetParent || w.parentNode;
      const pw = parent ? parent.clientWidth : 0;
      const ph = parent ? parent.clientHeight : 0;
      const prect = parent ? parent.getBoundingClientRect() : { left: 0, top: 0 };
      let nx = drag.left0 + dx - prect.left;
      let ny = drag.top0 + dy - prect.top;
      if (pw && ph) {
        nx = Math.max(4, Math.min(nx, Math.max(4, pw - 84)));
        ny = Math.max(4, Math.min(ny, Math.max(4, ph - 84)));
      }
      w.style.left = `${nx}px`;
      w.style.top = `${ny}px`;
      w.dataset.positioned = '1';
    });
    const finish = () => {
      if (!drag) return;
      const wasDrag = drag.moved;
      drag = null;
      w.classList.remove('is-dragging');
      if (wasDrag) {
        try {
          localStorage.setItem(
            'octo:pet-widget-pos',
            JSON.stringify({
              x: parseFloat(w.style.left) || 12,
              y: parseFloat(w.style.top) || 64,
            }),
          );
        } catch {}
      } else if (C.petSheetOpen) {
        closePetSheet();
      } else {
        openPetSheet();
      }
    };
    w.addEventListener('pointerup', finish);
    w.addEventListener('pointercancel', finish);
    C.el.threadPetScrim?.addEventListener('click', () => closePetSheet());
    C.el.threadPetSheetClose?.addEventListener('click', () => closePetSheet());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && C.petSheetOpen) closePetSheet();
    });
  }

  initPetWidget();

  function renderPetCard(pet, streak) {
    const card = C.el.threadPetCard;
    if (!card) return;
    if (!pet) {
      C.currentPet = null;
      if (!C.petRenamePending) C.closePetRename();
      if (!C.wardrobePending) C.closeWardrobe();
      if (C.el.threadPetWidget) C.el.threadPetWidget.hidden = true;
      if (C.el.threadStreakPill) {
        C.el.threadStreakPill.classList.remove('is-interactive');
        C.el.threadStreakPill.removeAttribute('title');
      }
      closePetSheet();
      card.hidden = true;
      return;
    }
    C.currentPet = pet;
    C.currentPetStreak = streak || null;
    if (C.el.threadStreakPill) {
      C.el.threadStreakPill.classList.add('is-interactive');
      C.el.threadStreakPill.title = C.tr('Открыть Серийчика');
    }
    card.hidden = false;
    const active = pet.status === 2;
    const egg = active && pet.substatus === 1;
    C.el.threadPetAvatar.textContent = egg ? '🥚' : active ? '🐣' : '🫧';
    if (C.el.threadPetStage) {
      const showStage = active && !egg;
      if (showStage) {
        const petConvId = pet.conversationId;
        void ensurePetStage(
          C.el.threadPetStage,
          Number(pet.level) || 1,
          petStageItemsFromOutfit(pet),
        ).then((stage) => {
          if (!stage) return;
          if (
            C.currentPet &&
            C.currentPet.conversationId === petConvId &&
            C.currentPet.status === 2 &&
            C.currentPet.substatus !== 1
          ) {
            C.el.threadPetStage.hidden = false;
            C.el.threadPetAvatar.hidden = true;
          }
        });
      } else {
        C.el.threadPetStage.hidden = true;
        C.el.threadPetAvatar.hidden = false;
      }
    }
    if (C.el.threadPetWidget) {
      C.el.threadPetWidget.hidden = false;
      if (!C.el.threadPetWidget.dataset.positioned) applyPetWidgetPosition();
      if (active && !egg) {
        if (C.el.threadPetWidgetEmoji) C.el.threadPetWidgetEmoji.hidden = true;
        if (C.el.threadPetWidgetStage) C.el.threadPetWidgetStage.hidden = false;
        void ensurePetStage(
          C.el.threadPetWidgetStage,
          Number(pet.level) || 1,
          petStageItemsFromOutfit(pet),
        );
      } else {
        if (C.el.threadPetWidgetStage) C.el.threadPetWidgetStage.hidden = true;
        if (C.el.threadPetWidgetEmoji) {
          C.el.threadPetWidgetEmoji.hidden = false;
          C.el.threadPetWidgetEmoji.textContent = egg ? '🥚' : '🫧';
        }
      }
    }
    C.el.threadPetName.textContent = String(pet.name || '').trim() || C.tr('Серийчик');
    C.el.threadPetStatus.textContent = C.petStatusLabel(pet);
    C.el.threadPetLevel.textContent = petLevelOf(pet) > 0 ? C.tr('Ур. {0}', petLevelOf(pet)) : '';
    card.dataset.status = String(pet.status ?? 0);

    if (C.el.threadPetRenameBtn) {
      C.el.threadPetRenameBtn.hidden = pet.status !== 2;
      C.el.threadPetRenameBtn.disabled = C.petRenamePending;
    }
    if (C.el.threadPetWardrobeBtn) {
      C.el.threadPetWardrobeBtn.hidden = pet.status !== 2;
      C.el.threadPetWardrobeBtn.disabled = C.wardrobePending;
    }
    if (C.wardrobeConvId && C.wardrobeConvId !== pet.conversationId) {
      C.closeWardrobe();
    }
    if (C.petRenameConvId && C.petRenameConvId !== pet.conversationId) {
      C.petRenameConvId = '';
    }
    const editing = Boolean(C.petRenameConvId && C.petRenameConvId === pet.conversationId);
    if (C.el.threadPetRenameRow) C.el.threadPetRenameRow.hidden = !editing;
    if (!editing && C.el.threadPetRenameError) C.el.threadPetRenameError.hidden = true;

    if (C.el.threadPetStreak) {
      C.el.threadPetStreak.replaceChildren();
      const streakBadge = streak ? C.createStreakBadge(streak) : null;
      if (streakBadge) {
        C.el.threadPetStreak.appendChild(streakBadge);
        C.el.threadPetStreak.hidden = false;
      } else {
        C.el.threadPetStreak.hidden = true;
      }
    }
    if (C.petMapConvId && C.petMapConvId !== pet.conversationId) C.petMapConvId = '';

    const petLevels = Array.isArray(pet.levelInfo?.levels) ? pet.levelInfo.levels : [];
    const exp = Number(pet.experiencePoints);
    let prev = 0;
    let next = null;
    let nextLevel = 0;
    if (petLevels.length && Number.isFinite(exp)) {
      const sorted = [...petLevels].sort((a, b) => Number(a.experience) - Number(b.experience));
      for (const entry of sorted) {
        if (Number(entry.experience) <= exp) {
          prev = Number(entry.experience);
        } else {
          next = Number(entry.experience);
          nextLevel = Number(entry.level) || 0;
          break;
        }
      }
    } else {
      const thresholds = Array.isArray(pet.expForLevel) ? pet.expForLevel : [];
      next = thresholds.find((t) => Number(t) > exp);
      prev = thresholds.filter((t) => Number(t) <= exp).pop() || 0;
    }
    if (Number.isFinite(exp) && Number.isFinite(next) && next > 0) {
      const pct = Math.max(0, Math.min(100, Math.round(((exp - prev) / (next - prev)) * 100)));
      C.el.threadPetProgress.hidden = false;
      C.el.threadPetProgressFill.style.width = `${pct}%`;
      C.el.threadPetProgress.title = C.tr('Опыт: {0} / {1}', exp, next);
      if (C.el.threadPetExpLeft) {
        const need = next - exp;
        C.el.threadPetExpLeft.textContent = C.tr(
          'Не хватает {0} {1} до уровня {2}',
          need,
          petPointsWord(need),
          nextLevel || petLevelOf(pet) + 1,
        );
        C.el.threadPetExpLeft.hidden = false;
      }
    } else {
      C.el.threadPetProgress.hidden = true;
      if (C.el.threadPetExpLeft) C.el.threadPetExpLeft.hidden = true;
    }
    if (C.el.threadPetMapBtn) C.el.threadPetMapBtn.hidden = !petLevels.length;
    renderPetMap(pet);

    const tasks = (Array.isArray(pet.tasks) ? pet.tasks : [])
      .slice()
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
      .slice(0, 4);
    if (tasks.length) {
      C.el.threadPetTasks.replaceChildren();
      for (const task of tasks) {
        const row = document.createElement('div');
        row.className = 'chat-pet-task';
        if (task.completed) row.classList.add('is-done');
        const label = document.createElement('span');
        label.setAttribute('data-i18n-skip', '');
        label.textContent = petTaskLabel(task).slice(0, 80);
        const reward = document.createElement('span');
        reward.setAttribute('data-i18n-skip', '');
        reward.textContent = task.completed
          ? '✓'
          : Number.isFinite(task.rewardPoints)
            ? `+${task.rewardPoints}`
            : '';
        row.append(label, reward);
        C.el.threadPetTasks.appendChild(row);
      }
      C.el.threadPetTasks.hidden = false;
    } else {
      C.el.threadPetTasks.replaceChildren();
      C.el.threadPetTasks.hidden = true;
    }

    if (C.el.threadPetOutfit) {
      const outfit = pet.outfit && typeof pet.outfit === 'object' ? pet.outfit : null;
      const equippedCount = Array.isArray(outfit?.equipped) ? outfit.equipped.length : 0;
      if (outfit?.unlocked && equippedCount > 0) {
        C.el.threadPetOutfit.textContent = C.tr('Одежда: надето вещей — {0}.', equippedCount);
        C.el.threadPetOutfit.hidden = false;
      } else if (outfit?.unlocked) {
        C.el.threadPetOutfit.textContent = C.tr('Гардероб открыт.');
        C.el.threadPetOutfit.hidden = false;
      } else {
        C.el.threadPetOutfit.textContent = '';
        C.el.threadPetOutfit.hidden = true;
      }
      C.el.threadPetOutfit.classList.toggle('is-interactive', Boolean(outfit?.unlocked && active));
    }
    syncPetActionButtons();
  }

  function makeAvatar(avatarUrl, title, targetImg, targetFallback) {
    const src = C.mediaSrc(avatarUrl);
    const letter = (
      String(title || 'T')
        .replace(/^@/, '')
        .trim()[0] || 'T'
    ).toUpperCase();
    targetFallback.textContent = letter;
    if (src) {
      targetImg.src = src;
      targetImg.hidden = false;
      targetFallback.hidden = true;
      targetImg.onerror = () => {
        targetImg.hidden = true;
        targetFallback.hidden = false;
      };
    } else {
      targetImg.removeAttribute('src');
      targetImg.hidden = true;
      targetFallback.hidden = false;
    }
  }

  function syncLayoutMode() {
    const split = window.innerWidth >= 560;
    C.el.shell.classList.toggle('is-split', split);
    C.el.shell.classList.toggle('is-compact', !split);
    const hasActive = Boolean(C.state.snapshot.activeConvId || C.state.snapshot.activeHeader);
    C.el.shell.classList.toggle(
      'has-thread',
      Boolean(!split && C.state.compactOpenThread && hasActive),
    );
  }

  C.submitPetRename = submitPetRename;
  C.closeWardrobe = closeWardrobe;
  C.openWardrobe = openWardrobe;
  C.saveWardrobe = saveWardrobe;
  C.syncPetActionButtons = syncPetActionButtons;
  C.openPetSheet = openPetSheet;
  C.closePetSheet = closePetSheet;
  C.togglePetSheet = togglePetSheet;
  C.renderPetCard = renderPetCard;
  C.makeAvatar = makeAvatar;
  C.syncLayoutMode = syncLayoutMode;
})();
