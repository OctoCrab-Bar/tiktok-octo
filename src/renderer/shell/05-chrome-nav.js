'use strict';

// --- Действия ---------------------------------------------------------------

const actions = [
  [el.back, 'back'],
  [el.forward, 'forward'],
  [el.reload, 'reload'],
  [el.home, 'home'],
  [el.btnPluginsActive, 'pluginsActive'],
  [el.chat, 'chat'],
  [el.btnAgent, 'aiAgentDrawer'],
  [el.pip, 'pip'],
  [el.barPrev, 'feedPrev'],
  [el.barPlay, 'togglePlayback'],
  [el.barNext, 'feedNext'],
  [el.barPip, 'barPip'],
  [el.barExit, 'barExit'],
  [el.barMute, 'mute'],
  [el.pipPrev, 'feedPrev'],
  [el.pipPlay, 'togglePlayback'],
  [el.pipNext, 'feedNext'],
  [el.pipAuto, 'pipAuto'],
  [el.pipAdaptive, 'pipAdaptive'],
  [el.pipTop, 'pipOnTop'],
  [el.pipHideBar, 'pipBarToggle'],
  [el.pipRewind, 'pipRewind'],
  [el.pipClose, 'pipClose'],
  [el.mute, 'mute'],
  [el.top, 'onTop'],
  [el.min, 'minimize'],
  [el.max, 'maximize'],
  [el.close, 'close'],
];

for (const [node, command] of actions) {
  if (!node) continue;
  node.addEventListener('click', (event) => {
    event.stopPropagation();
    api.cmd(command);
  });
}

el.pipbar.addEventListener('dblclick', (event) => {
  if (event.target.closest('button, input, a, .pip-scrub')) return;
  event.stopPropagation();
  api.cmd('pipClose');
});

el.findPrev.addEventListener('click', () => api.find('prev'));
el.findNext.addEventListener('click', () => api.find('next'));
el.findClose.addEventListener('click', () => api.find('close'));

el.btnPanel.addEventListener('click', (event) => {
  event.stopPropagation();
  api.cmd('panel');
});
el.btnPanelClose.addEventListener('click', () => api.cmd('panel'));

let lastPanelSearchActive = false;
function syncPanelSearchActive() {
  const active = Boolean(
    el.panelSearch && el.panelSearch.value && document.activeElement === el.panelSearch,
  );
  if (active === lastPanelSearchActive) return;
  lastPanelSearchActive = active;
  api.cmd('panelSearchActive', active);
}

el.panelSearch.addEventListener('input', () => {
  applyPanelFilter();
  syncPanelSearchActive();
});
el.panelSearch.addEventListener('focus', syncPanelSearchActive);
el.panelSearch.addEventListener('blur', syncPanelSearchActive);
el.panelSearch.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !el.panelSearch.value) return;
  event.preventDefault();
  event.stopPropagation();
  clearPanelSearch();
  applyPanelFilter();
});
el.panelSearchClear.addEventListener('click', () => {
  clearPanelSearch();
  applyPanelFilter();
  el.panelSearch.focus();
});

// Строки панели: действия, переключатели и закрытие по клику на фон-подложку.
el.panel.addEventListener('click', (event) => {
  if (event.target === el.panel) {
    api.cmd('panel');
    return;
  }

  const catHead = event.target.closest('[data-cat-head]');
  if (catHead) {
    openPanelCategory(catHead.dataset.catHead);
    return;
  }

  const sleep = event.target.closest('[data-sleep]');
  if (sleep) {
    api.cmd('sleepTimer', Number(sleep.dataset.sleep));
    return;
  }

  const sleepVideos = event.target.closest('[data-sleep-videos]');
  if (sleepVideos) {
    const raw = sleepVideos.dataset.sleepVideos;
    const preset = Math.min(50, Math.max(1, Number(state.sleepTimerVideos) || 3));
    const value = raw === 'start' ? preset : preset + Number(raw);
    api.cmd('sleepVideos', Math.min(50, Math.max(1, value)));
    return;
  }

  const cancelDownload = event.target.closest('[data-download-cancel]');
  if (cancelDownload) {
    api.cmd('downloadCancel', cancelDownload.dataset.downloadCancel);
    return;
  }

  const showDownload = event.target.closest('[data-download-show]');
  if (showDownload) {
    api.cmd('downloadShow', showDownload.dataset.downloadShow);
    return;
  }

  const speed = event.target.closest('[data-player-speed]');
  if (speed) {
    api.cmd('playerSpeed', Number(speed.dataset.playerSpeed));
    return;
  }

  const fit = event.target.closest('[data-picture-fit]');
  if (fit) {
    api.cmd('pictureFit', fit.dataset.pictureFit);
    return;
  }

  const playerToggle = event.target.closest('[data-player-toggle]');
  if (playerToggle) {
    api.cmd('playerToggle', playerToggle.dataset.playerToggle);
    return;
  }

  const cosmetic = event.target.closest('[data-cosmetic]');
  if (cosmetic) {
    api.cmd('cosmetic', cosmetic.dataset.cosmetic);
    return;
  }

  const pluginToggle = event.target.closest('[data-plugin-toggle]');
  if (pluginToggle) {
    api.cmd('pluginToggle', pluginToggle.dataset.pluginToggle);
    return;
  }

  const row = event.target.closest('[data-cmd]');
  if (!row) return;
  if (row.dataset.cmd === 'sleepMode') {
    api.cmd('sleepMode', state.sleepTimerMode === 'end' ? 'off' : 'end');
    return;
  }
  if (row.dataset.cmd === 'themeAmoled') {
    api.cmd('themeAmoled', !state.themeAmoled);
    return;
  }
  if (row.dataset.cmd === 'themeRandomOnStart') {
    api.cmd('themeRandomOnStart', !state.themeRandomOnStart);
    return;
  }
  if (row.dataset.cmd === 'repliesSave') {
    api.cmd('repliesSet', el.repliesInput.value);
    return;
  }
  if (row.dataset.cmd === 'libraryExport') {
    api.cmd('libraryExport', row.dataset.export || 'json');
    return;
  }
  if (row.dataset.cmd === 'privacyDelete') {
    api.cmd('privacyDelete', { id: row.dataset.id });
    return;
  }
  if (row.dataset.cmd === 'customCodeApply') {
    api.cmd('customCodeSet', { css: el.customCss.value, js: el.customJs.value });
    return;
  }
  if (row.dataset.cmd === 'regionProxyApply') {
    api.cmd('regionProxyApply', el.regionProxy.value.trim());
    return;
  }
  if (row.dataset.cmd === 'bypassApplyInput') {
    const raw = el.bypassUriInput ? el.bypassUriInput.value.trim() : '';
    api.cmd('bypassApplyInput', raw);
    if (el.bypassUriInput && raw) el.bypassUriInput.value = '';
    return;
  }
  if (row.dataset.cmd === 'dnsCustomApply') {
    api.cmd('dnsCustomApply', el.dnsCustomInput.value.trim());
    return;
  }
  api.cmd(row.dataset.cmd);
});

el.offlineScreen?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-cmd]');
  if (!btn) return;
  api.cmd(btn.dataset.cmd);
});

// Быстрые меню под полосой: стикеры и действия активных плагинов.
el.stickerPopover.addEventListener('click', (event) => {
  if (event.target.closest('[data-sticker-empty-add]')) {
    api.cmd('stickerAdd');
    return;
  }

  if (event.target.closest('[data-sticker-empty-pack]')) {
    api.cmd('stickerAddPack');
    return;
  }

  const tab = event.target.closest('[data-sticker-tab]');
  if (tab) {
    activeStickerTab = tab.dataset.stickerTab || 'all';
    renderStickerPicker(state.stickers);
    return;
  }

  const stickerSend = event.target.closest('[data-sticker-send]');
  if (stickerSend) {
    api.cmd('stickerSend', stickerSend.dataset.stickerSend);
    return;
  }

  const stickerFav = event.target.closest('[data-sticker-fav]');
  if (stickerFav) {
    api.cmd('stickerFavorite', stickerFav.dataset.stickerFav);
    return;
  }

  const stickerRemove = event.target.closest('[data-sticker-remove]');
  if (stickerRemove) api.cmd('stickerRemove', stickerRemove.dataset.stickerRemove);
});

el.stickerPopoverSearch?.addEventListener('input', () => {
  stickerSearchQuery = (el.stickerPopoverSearch.value || '').trim().toLowerCase();
  renderStickerPicker(state.stickers);
});

el.pluginsPopover.addEventListener('click', (event) => {
  const safeExit = event.target.closest('[data-safe-mode-exit]');
  if (safeExit) {
    api.cmd('safeModeExit');
    return;
  }
  const toggle = event.target.closest('[data-quick-plugin-toggle]');
  if (toggle) {
    api.cmd('pluginToggle', toggle.dataset.quickPluginToggle);
    return;
  }
  const action = event.target.closest('[data-plugin-action]');
  if (action) api.cmd(action.dataset.pluginAction);
});
el.pluginsPopover.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const toggle = event.target.closest('[data-quick-plugin-toggle]');
  if (!toggle) return;
  event.preventDefault();
  toggle.click();
});

el.btnStickerAdd.addEventListener('click', () => api.cmd('stickerAdd'));
el.btnStickerAddPack?.addEventListener('click', () => api.cmd('stickerAddPack'));
el.btnStickerFolder.addEventListener('click', () => api.cmd('stickerFolder'));
el.btnNativeStickers.addEventListener('click', () => api.cmd('nativeStickers'));
el.btnStickerPopoverClose.addEventListener('click', () => api.cmd('stickerPanel'));
el.btnPluginsManager.addEventListener('click', () => api.cmd('plugins'));
el.btnPluginsQuickInstall?.addEventListener('click', () => api.cmd('pluginInstallFile'));
el.btnPluginsPopoverClose.addEventListener('click', () => api.cmd('pluginsActive'));

// Громкость: ползунок живёт в панели и меняет громкость аудио/видео сайта.
// Выше 100 % громкость усиляет Web Audio-цепочка в странице (см. player.js).
function bindVolumeRange(range, paint) {
  let timer = null;
  let lastSentAt = 0;
  let pendingPercent = null;
  const readPercent = () => Math.min(200, Math.max(0, Math.round(Number(range.value) || 0)));
  const flush = (percent) => {
    clearTimeout(timer);
    timer = null;
    pendingPercent = null;
    lastSentAt = Date.now();
    api.cmd('playerVolume', percent / 100);
  };
  range.addEventListener('input', () => {
    const percent = readPercent();
    paint(percent);
    const now = Date.now();
    if (now - lastSentAt >= 40) {
      flush(percent);
      return;
    }
    pendingPercent = percent;
    if (!timer) {
      timer = setTimeout(
        () => {
          if (pendingPercent !== null) flush(pendingPercent);
        },
        Math.max(1, 40 - (now - lastSentAt)),
      );
    }
  });
  range.addEventListener('change', () => {
    const percent = readPercent();
    paint(percent);
    flush(percent);
  });
}

bindVolumeRange(el.volumeRange, paintVolume);

// Эквалайзер и аудиовыход: селекты применяются сразу.
el.eqSelect.addEventListener('change', () => api.cmd('playerEqualizer', el.eqSelect.value));
el.audioSinkSelect.addEventListener('change', () =>
  api.cmd('playerSink', el.audioSinkSelect.value),
);

// Громкость в режиме «только полоса»: тот же playerVolume.
bindVolumeRange(el.barVolume, paintBarVolume);

// Картинка: яркость, контраст, резкость, тёплый оттенок и размер субтитров.
const pictureTimers = {};
for (const key of ['brightness', 'contrast', 'sharpness', 'warmth']) {
  const range = el[`${key}Range`];
  const value = el[`${key}Value`];
  range.addEventListener('input', () => {
    const number = Number(range.value) || 0;
    paintRange(range, value, number);
    clearTimeout(pictureTimers[key]);
    pictureTimers[key] = setTimeout(() => {
      api.cmd('picture', { [key]: number });
    }, 60);
  });
}

let captionTimer = null;
el.captionSizeRange.addEventListener('input', () => {
  const number = Number(el.captionSizeRange.value) || 100;
  paintRange(el.captionSizeRange, el.captionSizeValue, number);
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => {
    api.cmd('captionSize', number);
  }, 60);
});

// Питание и простой.
el.idlePauseSelect.addEventListener('change', () =>
  api.cmd('idlePause', Number(el.idlePauseSelect.value) || 0),
);

// Фильтры контента: списки правил сохраняются целиком при любом изменении.
const saveFilters = () =>
  api.cmd('filtersSet', {
    keywords: el.filterKeywords.value,
    hashtags: el.filterHashtags.value,
    authors: el.filterAuthors.value,
  });

el.filterKeywords.addEventListener('change', saveFilters);
el.filterHashtags.addEventListener('change', saveFilters);
el.filterAuthors.addEventListener('change', saveFilters);
el.rowFilterHideLive.addEventListener('click', () =>
  api.cmd('filtersSet', { hideLive: !(state.filters?.hideLive === true) }),
);
el.rowFilterHidePhoto.addEventListener('click', () =>
  api.cmd('filtersSet', { hidePhoto: !(state.filters?.hidePhoto === true) }),
);
el.filterMinDuration.addEventListener('change', () =>
  api.cmd('filtersSet', { minDuration: Number(el.filterMinDuration.value) || 0 }),
);
el.filterMaxDuration.addEventListener('change', () =>
  api.cmd('filtersSet', { maxDuration: Number(el.filterMaxDuration.value) || 0 }),
);

// Загрузки: шаблон имени и лимит одновременных.
el.downloadTemplate.addEventListener('change', () =>
  api.cmd('downloadTemplate', el.downloadTemplate.value),
);
el.downloadLimit.addEventListener('change', () =>
  api.cmd('downloadLimit', Number(el.downloadLimit.value) || 2),
);

// GIF: параметры сохраняются сразу.
el.gifDuration.addEventListener('change', () =>
  api.cmd('gifDuration', Number(el.gifDuration.value)),
);
el.gifFps.addEventListener('change', () => api.cmd('gifFps', Number(el.gifFps.value)));
el.gifWidth.addEventListener('change', () => api.cmd('gifWidth', Number(el.gifWidth.value)));

// Focus mode: длительность просмотра и перерыва.
el.focusMinutes.addEventListener('change', () =>
  api.cmd('focusMinutes', Number(el.focusMinutes.value) || 25),
);
el.focusBreak.addEventListener('change', () =>
  api.cmd('focusBreak', Number(el.focusBreak.value) || 5),
);

// Уведомления: расписание «не беспокоить».
el.notifyFrom.addEventListener('change', () => api.cmd('notifyFrom', el.notifyFrom.value));
el.notifyTo.addEventListener('change', () => api.cmd('notifyTo', el.notifyTo.value));

// Библиотека: поиск по сохранённому, теги, заметки и оффлайн-плеер.
let activeLibraryTag = '';

el.librarySearch.addEventListener('input', () => renderLibrary());

el.libraryTagsBar?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-library-tag]');
  if (!btn) return;
  const nextTag = btn.dataset.libraryTag || '';
  activeLibraryTag = activeLibraryTag === nextTag ? '' : nextTag;
  renderLibrary();
});

el.libraryList.addEventListener('click', (event) => {
  const tagBtn = event.target.closest('[data-library-tag-filter]');
  if (tagBtn) {
    const nextTag = tagBtn.dataset.libraryTagFilter || '';
    activeLibraryTag = activeLibraryTag === nextTag ? '' : nextTag;
    renderLibrary();
    return;
  }
  const item = event.target.closest('.library-item');
  if (!item) return;
  const id = item.dataset.id;
  if (event.target.closest('[data-library-offline]')) api.cmd('libraryOpenOffline', id);
  else if (event.target.closest('[data-library-open]')) api.cmd('libraryOpen', id);
  else if (event.target.closest('[data-library-remove]')) api.cmd('libraryRemove', id);
  else if (event.target.closest('[data-library-queue]')) api.cmd('libraryQueue', id);
});

el.libraryList.addEventListener('change', (event) => {
  const note = event.target.closest('[data-library-note]');
  if (note) {
    const item = note.closest('.library-item');
    if (item) api.cmd('libraryNote', { id: item.dataset.id, note: note.value });
    return;
  }
  const tagsInput = event.target.closest('[data-library-tags]');
  if (tagsInput) {
    const item = tagsInput.closest('.library-item');
    if (item) api.cmd('libraryTags', { id: item.dataset.id, tags: tagsInput.value });
  }
});

el.historySearch.addEventListener('input', () => renderHistory());

el.historyList.addEventListener('click', (event) => {
  const item = event.target.closest('.library-item');
  if (!item) return;
  const id = item.dataset.id;
  if (event.target.closest('[data-history-open]')) api.cmd('historyOpen', id);
  else if (event.target.closest('[data-history-remove]')) api.cmd('historyRemove', id);
});

el.btnCreatorSave.addEventListener('click', () => {
  api.cmd('creatorNoteSet', {
    author: el.creatorAuthor.value,
    tags: el.creatorTags.value,
    note: el.creatorNote.value,
  });
  el.creatorNote.value = '';
  el.creatorTags.value = '';
});

el.creatorNotesList.addEventListener('click', (event) => {
  const item = event.target.closest('.library-item');
  if (!item) return;
  const author = item.dataset.author;
  if (event.target.closest('[data-creator-open]')) api.cmd('creatorNoteOpen', author);
  else if (event.target.closest('[data-creator-remove]')) api.cmd('creatorNoteRemove', author);
});

el.profileSelect.addEventListener('change', () => {
  api.cmd('profileSwitch', el.profileSelect.value);
});

el.btnProfileAdd.addEventListener('click', () => {
  api.cmd('profileCreate', el.profileNewName.value);
  el.profileNewName.value = '';
});

el.btnProfileDelete.addEventListener('click', () => {
  const active = state.profiles?.active;
  if (active && active !== 'default') api.cmd('profileDelete', active);
});

// Ширина чата: тянем полоску между чатом и лентой, двойной клик — сброс.
let chatDrag = null;

function isSideNavCompact() {
  return Boolean(state.sideNavCollapsed) || (window.innerWidth || 1280) < 1100;
}

function sideNavLeftOffset() {
  if (!el.sideNav || el.sideNav.hidden) return 0;
  return isSideNavCompact()
    ? Number(state.sideNavCollapsedWidth) || 72
    : Number(state.sideNavWidth) || 240;
}

function chatLeftOffset() {
  return sideNavLeftOffset();
}

function clampChatWidth(value) {
  const dockSpare = state.chat?.dock === false ? 0 : 320;
  const avail = Math.max(300, (window.innerWidth || 1280) - sideNavLeftOffset() - dockSpare);
  return Math.min(980, avail, Math.max(300, Math.round(Number(value) || 420)));
}

let pendingSideNavSearchFocus = false;

if (el.btnSideNavToggle) {
  el.btnSideNavToggle.addEventListener('click', () => api.cmd('sideNavToggle'));
}

if (el.sideNavList) {
  el.sideNavList.addEventListener('click', (event) => {
    const item = event.target.closest('[data-sidenav]');
    if (!item) return;
    const key = item.dataset.sidenav;
    const inTab = (event.ctrlKey || event.metaKey || event.shiftKey) && key !== 'messages';
    api.cmd('sideNav', inTab ? { key, inTab: true } : key);
  });
  el.sideNavList.addEventListener('auxclick', (event) => {
    if (event.button !== 1) return;
    const item = event.target.closest('[data-sidenav]');
    if (!item) return;
    const key = item.dataset.sidenav;
    if (key === 'messages') return;
    event.preventDefault();
    api.cmd('sideNav', { key, inTab: true });
  });
}

if (el.sideNavFoot) {
  el.sideNavFoot.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-sidenav-quick]');
    if (!btn) return;
    api.cmd(btn.dataset.sidenavQuick);
  });
}

if (el.sideNavSearch) {
  el.sideNavSearch.addEventListener('input', () => {
    if (el.btnSideNavSearchClear) {
      el.btnSideNavSearchClear.hidden = !el.sideNavSearch.value;
    }
  });
  el.sideNavSearch.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const query = el.sideNavSearch.value.trim();
    if (!query) return;
    const inTab = event.shiftKey || event.ctrlKey || event.metaKey;
    api.cmd('sideNavSearch', inTab ? { query, inTab: true } : query);
  });
}

if (el.btnSideNavSearchClear) {
  el.btnSideNavSearchClear.addEventListener('click', () => {
    if (!el.sideNavSearch) return;
    el.sideNavSearch.value = '';
    el.btnSideNavSearchClear.hidden = true;
    el.sideNavSearch.focus();
  });
}

if (el.btnSideNavSearch) {
  el.btnSideNavSearch.addEventListener('click', () => {
    if (isSideNavCompact()) {
      if (state.sideNavCollapsed) {
        pendingSideNavSearchFocus = true;
        api.cmd('sideNavToggle');
      } else {
        api.cmd('palette');
      }
      return;
    }
    const query = el.sideNavSearch?.value.trim() || '';
    if (query) api.cmd('sideNavSearch', query);
    else el.sideNavSearch?.focus();
  });
}

el.chatResize.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  const width = clampChatWidth(state.chat?.width || 420);
  chatDrag = { startX: event.clientX, startWidth: width, width, timer: null };
  api.cmd('chatResizeStart', { startWidth: width });
  document.body.classList.add('is-resizing-chat');
  try {
    el.chatResize.setPointerCapture(event.pointerId);
  } catch {
    /* синтетическое событие без захвата */
  }
});

el.chatResize.addEventListener('dblclick', () => api.cmd('chatResize', 420));

el.chatResize.addEventListener('keydown', (event) => {
  const step = 24;
  const current = clampChatWidth(state.chat?.width || 420);
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    api.cmd('chatResize', clampChatWidth(current - step));
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    api.cmd('chatResize', clampChatWidth(current + step));
  } else if (event.key === 'Home') {
    event.preventDefault();
    api.cmd('chatResize', 420);
  }
});

window.addEventListener('pointermove', (event) => {
  if (!chatDrag) return;
  chatDrag.width = clampChatWidth(chatDrag.startWidth + (event.clientX - chatDrag.startX));
  el.chatResize.style.left = `${chatLeftOffset() + chatDrag.width}px`;
  clearTimeout(chatDrag.timer);
  chatDrag.timer = setTimeout(() => api.cmd('chatResize', chatDrag.width), 40);
});

const endChatDrag = () => {
  if (!chatDrag) return;
  clearTimeout(chatDrag.timer);
  api.cmd('chatResizeEnd', { width: chatDrag.width });
  chatDrag = null;
  document.body.classList.remove('is-resizing-chat');
};

window.addEventListener('pointerup', endChatDrag);
window.addEventListener('pointercancel', endChatDrag);

// Редактор горячих клавиш: клик по строке — ждём сочетание.
let capturing = null;
let keymapSignature = '';
let keymapProfileSignature = '';

el.keymapProfile.addEventListener('change', () => api.cmd('keymapProfile', el.keymapProfile.value));

el.keymapRows.addEventListener('click', (event) => {
  const row = event.target.closest('[data-keymap]');
  if (!row) return;
  capturing = row.dataset.keymap;
  api.cmd('keymapCapturing', true);
  renderKeymap();
});

// Раскладка: на русской event.key кириллический, поэтому для нелатинских
// символов берём физический code. Латинскую букву оставляем по key — на
// AZERTY и Dvorak пользователь назначает символ, а не позицию клавиши.
const KEY_BY_CODE = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
};

function keyFromCode(code) {
  if (typeof code !== 'string' || !code) return '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  return KEY_BY_CODE[code] || '';
}

function shortcutFromEvent(event) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return null;
  const named = {
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ' ': 'Space',
    Spacebar: 'Space',
    Escape: 'Esc',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Tab: 'Tab',
    Enter: 'Enter',
  };
  let key = named[event.key];
  if (!key) key = /^[\x20-\x7e]$/.test(event.key) ? event.key : keyFromCode(event.code);
  if (key === '+') key = '=';
  if (key.length === 1) key = key.toUpperCase();
  if (!key || key.length > 10) return null;

  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  return [...parts, key].join('+');
}

// Пока ждём сочетание, перехватываем клавиши до остального интерфейса.
window.addEventListener(
  'keydown',
  (event) => {
    if (!capturing) return;
    event.preventDefault();
    event.stopPropagation();

    const id = capturing;
    if (event.key === 'Escape') {
      capturing = null;
      api.cmd('keymapCapturing', false);
      renderKeymap();
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      capturing = null;
      api.cmd('keymapCapturing', false);
      api.cmd('keymapSet', { id, keys: '' });
      return;
    }

    const keys = shortcutFromEvent(event);
    if (!keys) return;
    capturing = null;
    api.cmd('keymapCapturing', false);
    api.cmd('keymapSet', { id, keys });
  },
  true,
);

// Перемотка в PiP: пока тянем ползунок и сразу после перемотки не перебиваем
// его значением из main, иначе он прыгает назад до ответа страницы.
let pipSeeking = false;
let pipSeekHold = 0;

function pipSeekSeconds() {
  const duration = Number(state.pipDuration) || 0;
  return (Math.min(1000, Math.max(0, Number(el.pipSeek.value) || 0)) / 1000) * duration;
}

el.pipSeek.addEventListener('input', () => {
  pipSeeking = true;
  const fraction = Math.min(1, Math.max(0, (Number(el.pipSeek.value) || 0) / 1000));
  el.pipSeek.style.setProperty('--progress', `${(fraction * 100).toFixed(1)}%`);
  el.pipTime.textContent = `${formatTime(pipSeekSeconds())} / ${formatTime(
    Number(state.pipDuration) || 0,
  )}`;
});

const commitPipSeek = () => {
  if (!pipSeeking) return;
  pipSeeking = false;
  pipSeekHold = Date.now() + 500;
  api.cmd('pipSeek', pipSeekSeconds());
};

el.pipSeek.addEventListener('change', commitPipSeek);
el.pipSeek.addEventListener('pointerup', commitPipSeek);

// Язык: интерфейс перерисовывается сразу, язык сайта — после перезагрузки.
el.appLanguageSelect.addEventListener('change', () =>
  api.cmd('language', el.appLanguageSelect.value),
);
el.siteLanguageSelect.addEventListener('change', () =>
  api.cmd('siteLanguage', el.siteLanguageSelect.value),
);
el.updateChannelSelect?.addEventListener('change', () =>
  api.cmd('updateChannel', el.updateChannelSelect.value),
);

// Раздельные ползунки масштаба: интерфейса (после отпускания) и видео (сайта).
let uiScaleDragging = false;
let videoZoomDragging = false;
let videoZoomTimer = null;

el.uiScaleRange.addEventListener('pointerdown', () => {
  uiScaleDragging = true;
});
for (const ev of ['pointerup', 'pointercancel', 'blur']) {
  el.uiScaleRange.addEventListener(ev, () => {
    uiScaleDragging = false;
  });
}
el.uiScaleRange.addEventListener('input', () => {
  const percent = Math.min(175, Math.max(75, Math.round(Number(el.uiScaleRange.value) || 100)));
  paintRange(el.uiScaleRange, el.uiScaleValue, percent);
});
el.uiScaleRange.addEventListener('change', () => {
  uiScaleDragging = false;
  const percent = Math.min(175, Math.max(75, Math.round(Number(el.uiScaleRange.value) || 100)));
  paintRange(el.uiScaleRange, el.uiScaleValue, percent);
  api.cmd('uiScale', percent / 100);
});
el.uiScaleValue.addEventListener('click', () => {
  api.cmd('uiScale', 1);
});

el.videoZoomRange.addEventListener('pointerdown', () => {
  videoZoomDragging = true;
});
for (const ev of ['pointerup', 'pointercancel', 'blur']) {
  el.videoZoomRange.addEventListener(ev, () => {
    videoZoomDragging = false;
  });
}
el.videoZoomRange.addEventListener('input', () => {
  const percent = Math.min(300, Math.max(50, Math.round(Number(el.videoZoomRange.value) || 100)));
  paintRange(el.videoZoomRange, el.panelZoom, percent);
  clearTimeout(videoZoomTimer);
  videoZoomTimer = setTimeout(() => {
    videoZoomTimer = null;
    api.cmd('zoomSet', percent / 100);
  }, 60);
});
el.videoZoomRange.addEventListener('change', () => {
  videoZoomDragging = false;
  clearTimeout(videoZoomTimer);
  videoZoomTimer = null;
  const percent = Math.min(300, Math.max(50, Math.round(Number(el.videoZoomRange.value) || 100)));
  paintRange(el.videoZoomRange, el.panelZoom, percent);
  api.cmd('zoomSet', percent / 100);
});

let pendingFontPreset = '';

function applyCustomFontName() {
  const family = (el.uiFontNameInput.value || '').trim();
  if (!family) return;
  pendingFontPreset = '';
  api.cmd('uiFont', { preset: 'custom-name', family });
}

el.uiFontSelect.addEventListener('change', () => {
  const preset = el.uiFontSelect.value;
  if (preset === 'custom-name' || preset === 'custom-file') {
    pendingFontPreset = preset;
    renderUiFont();
    if (preset === 'custom-name') el.uiFontNameInput.focus();
    return;
  }
  pendingFontPreset = '';
  api.cmd('uiFont', { preset });
});

el.uiFontNameApply.addEventListener('click', applyCustomFontName);
el.uiFontNameInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  applyCustomFontName();
});

el.uiFontPickFile.addEventListener('click', () => {
  pendingFontPreset = '';
  api.cmd('uiFontPick');
});

// Регион: выбор страны применяется сразу, прокси — по кнопке или Enter.
el.regionSelect.addEventListener('change', () => api.cmd('region', el.regionSelect.value));
el.regionProxy.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  api.cmd('regionProxyApply', el.regionProxy.value.trim());
});
el.bypassUriInput?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const raw = el.bypassUriInput.value.trim();
  api.cmd('bypassApplyInput', raw);
  if (raw) el.bypassUriInput.value = '';
});
el.bypassNodeSelect?.addEventListener('change', () => {
  if (el.bypassNodeSelect.value) api.cmd('bypassSelectNode', el.bypassNodeSelect.value);
});
el.dnsPresetSelect?.addEventListener('change', () =>
  api.cmd('dnsPreset', el.dnsPresetSelect.value),
);
el.dnsCustomInput?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  api.cmd('dnsCustomApply', el.dnsCustomInput.value.trim());
});
api.onPanelCategory((id) => {
  if (!id) return;
  openPanelCategory(id);
});

// Палитра команд.
el.paletteInput.addEventListener('input', () => {
  paletteIndex = 0;
  filterPalette();
});

el.palette.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const focusables = [...el.palette.querySelectorAll('button, input, [tabindex]')].filter(
    (node) => node.tabIndex >= 0 && node.offsetParent !== null,
  );
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

el.paletteInput.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    movePalette(1);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    movePalette(-1);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    activatePalette(paletteIndex, { inTab: event.shiftKey });
  }
});

el.paletteList.addEventListener('click', (event) => {
  const item = event.target.closest('[data-index]');
  if (item) activatePalette(Number(item.dataset.index), { inTab: event.shiftKey });
});

if (el.tabstripList) {
  el.tabstripList.addEventListener('click', (event) => {
    const closeBtn = event.target.closest('[data-tab-close]');
    if (closeBtn) {
      event.stopPropagation();
      api.cmd('tabClose', closeBtn.dataset.tabClose);
      return;
    }
    const tab = event.target.closest('[data-tab-id]');
    if (tab) api.cmd('tabSwitch', tab.dataset.tabId);
  });
  el.tabstripList.addEventListener('auxclick', (event) => {
    if (event.button !== 1) return;
    const tab = event.target.closest('[data-tab-id]');
    if (!tab || tab.dataset.tabId === 'feed') return;
    event.preventDefault();
    api.cmd('tabClose', tab.dataset.tabId);
  });
  el.tabstripList.addEventListener('keydown', (event) => {
    const tab = event.target.closest('[data-tab-id]');
    if (!tab) return;
    if (event.key === 'Enter' || event.key === ' ') {
      if (event.target.closest('[data-tab-close]')) return;
      event.preventDefault();
      api.cmd('tabSwitch', tab.dataset.tabId);
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const list = [...el.tabstripList.querySelectorAll('[data-tab-id]')];
      if (!list.length) return;
      const cur = Math.max(0, list.indexOf(tab));
      const step = event.key === 'ArrowRight' ? 1 : -1;
      const next = list[(cur + step + list.length) % list.length];
      if (next) {
        event.preventDefault();
        next.focus();
      }
    }
  });
}

if (el.btnTabCloseAll) {
  el.btnTabCloseAll.addEventListener('click', () => api.cmd('tabCloseAll'));
}

el.findInput.addEventListener('input', () => api.find('query', el.findInput.value));
el.findInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    api.find(event.shiftKey ? 'prev' : 'next');
  }
});

// Двойной клик по пустому месту полосы — развернуть/восстановить.
el.titlebar.addEventListener('dblclick', (event) => {
  if (event.target.closest('button')) return;
  api.cmd('maximize');
});

// Средняя кнопка мыши по «Назад» — как в браузерах, ничего не делает,
// поэтому просто гасим автоскролл-жесты внутри полосы.
el.titlebar.addEventListener('mousedown', (event) => {
  if (event.button === 1) event.preventDefault();
});

// --- Высота интерфейса ------------------------------------------------------

let lastChromeHeight = -1;

function syncChromeHeight() {
  const height = Math.round(el.chrome.getBoundingClientRect().height);
  if (height === lastChromeHeight) return;
  lastChromeHeight = height;
  // Панель функций начинается там же, где и контент сайта.
  document.documentElement.style.setProperty('--chrome-h', `${height}px`);
  // Панель поиска меняет высоту — main должен сдвинуть WebContentsView.
  api.setChromeHeight(height);
}

if ('ResizeObserver' in window) {
  new ResizeObserver(syncChromeHeight).observe(el.chrome);
}

/** Раскладывает разделы по смысловым группам, сохраняя сами разделы в DOM. */
function buildPanelNav() {
  if (!el.panelBody) return;
  const cats = new Map(
    [...el.panelBody.querySelectorAll('.panel-cat')].map((cat) => [cat.dataset.cat, cat]),
  );

  for (const group of PANEL_GROUPS) {
    const label = document.createElement('p');
    label.className = 'panel-group';
    label.textContent = group.title;
    el.panelBody.append(label);

    const members = [];
    for (const id of group.cats) {
      const cat = cats.get(id);
      if (!cat) continue;
      members.push(cat);
      el.panelBody.append(cat);
    }
    panelGroupNodes.push({ label, cats: members });
  }
}

function decorateActionRows(root) {
  if (!root) return;
  for (const row of root.querySelectorAll(
    'button.panel-row:not([role="switch"]):not(.panel-row--static)',
  )) {
    row.classList.add('panel-row--action');
    if (row.querySelector('.panel-row-action')) continue;
    const arrow = document.createElement('span');
    arrow.className = 'panel-row-action';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.innerHTML =
      '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m7.5 5 5 5-5 5"/></svg>';
    row.append(arrow);
  }
}

/**
 * Двухколоночная раскладка настроек: слева — список разделов, справа — тело
 * выбранного раздела (или все подходящие при поиске).
 */
function buildSettingsLayout() {
  if (!el.panelBody) return;

  const nav = document.createElement('nav');
  nav.className = 'settings-nav';
  nav.id = 'settingsNav';
  nav.setAttribute('aria-label', tr('Настройки'));

  const navIndicator = document.createElement('div');
  navIndicator.className = 'settings-nav-indicator';
  navIndicator.id = 'settingsNavIndicator';
  navIndicator.setAttribute('aria-hidden', 'true');
  nav.append(navIndicator);

  const content = document.createElement('div');
  content.className = 'settings-content';
  content.id = 'settingsContent';

  for (const node of [...el.panelBody.children]) {
    if (node.classList.contains('panel-group') || node.classList.contains('panel-cat')) {
      nav.append(node);
    }
  }

  el.panelBody.append(nav, content);
  const octoCrabBanner = $('settingsOctoCrabBanner');
  if (octoCrabBanner) content.append(octoCrabBanner);
  if (el.panelNoResults) content.append(el.panelNoResults);

  for (const cat of nav.querySelectorAll('.panel-cat')) {
    const body = cat.querySelector('.panel-cat-body');
    if (!body) continue;
    const titleEl = cat.querySelector('.panel-cat-title');
    const title = (window.octoI18n?.source?.(titleEl) || titleEl?.textContent || '').trim();
    const head = cat.querySelector('[data-cat-head]');
    if (head && title && !head.title) head.title = title;
    body.dataset.settingsTitle = title;
    body.hidden = true;
    settingsBodies.set(cat.dataset.cat, body);
    decorateActionRows(body);
    content.append(body);
  }

  settingsContent = content;
  panelCategory = nav.querySelector('.panel-cat')?.dataset.cat || 'page';
  window.addEventListener('resize', () => {
    renderSideNav();
    syncSettingsNavIndicator();
    syncSideNavIndicator();
  });
}

/** Перемещает скользящую капсулу навигации к активному пункту списка. */
function moveNavIndicator(nav, indicator, activeHead, hidden) {
  if (!nav || !indicator) return;
  if (hidden || !activeHead || activeHead.offsetHeight <= 0) {
    nav.classList.remove('has-indicator');
    indicator.style.opacity = '0';
    return;
  }

  let top = 0;
  let node = activeHead;
  while (node && node !== nav) {
    top += node.offsetTop;
    node = node.offsetParent;
  }

  const prevTop = Number(indicator.dataset.top);
  const dist = Number.isFinite(prevTop) ? Math.abs(top - prevTop) : 0;
  const dur = Math.round(Math.min(460, Math.max(240, 210 + dist * 0.34)));

  const wasVisible = indicator.style.opacity === '1' && nav.classList.contains('has-indicator');
  if (!wasVisible) {
    indicator.style.transition = 'none';
  }
  nav.classList.add('has-indicator');
  indicator.dataset.top = String(top);
  indicator.style.setProperty('--ind-dur', `${dur}ms`);
  indicator.style.height = `${activeHead.offsetHeight}px`;
  indicator.style.transform = `translateY(${top}px)`;
  if (!wasVisible) {
    void indicator.offsetWidth;
    indicator.style.transition = '';
  }
  indicator.style.opacity = '1';
}

/** Перемещает скользящую капсулу навигации к текущему выбранному разделу настроек. */
function syncSettingsNavIndicator() {
  const nav = $('settingsNav');
  const indicator = $('settingsNavIndicator');
  const activeHead = nav?.querySelector('.panel-cat.is-current .panel-cat-head') || null;
  moveNavIndicator(nav, indicator, activeHead, el.panel.hidden || Boolean(panelQuery));
}

/** Определяет активный пункт кастомного левого меню по текущему URL и состоянию. */
function activeSideNavKey() {
  // Полный Octo-чат не меняет URL ленты: подсвечиваем пункт «Сообщения».
  if (state.chat?.open && state.chat?.full) return 'messages';

  let pathname = '/';
  try {
    pathname = state.url ? new window.URL(state.url).pathname.replace(/\/+$/, '') || '/' : '/';
  } catch {
    pathname = '/';
  }

  if (pathname === '/' || pathname.startsWith('/foryou')) return 'foryou';
  if (pathname.startsWith('/explore')) return 'explore';
  if (pathname.startsWith('/following')) return 'following';
  if (pathname.startsWith('/friends')) return 'friends';
  if (
    pathname.startsWith('/short-drama') ||
    pathname.startsWith('/miniseries') ||
    pathname.startsWith('/drama')
  ) {
    return 'short-drama';
  }
  if (
    pathname === '/live' ||
    pathname.startsWith('/live/') ||
    /^\/@[^/]+\/live(?:\/|$)/.test(pathname)
  ) {
    return 'live';
  }
  if (
    pathname.startsWith('/messages') ||
    pathname.startsWith('/inbox') ||
    /^\/business-suite\/(?:messages|inbox|chat)(?:\/|$)/i.test(pathname)
  ) {
    return 'messages';
  }
  if (
    pathname.startsWith('/upload') ||
    pathname.startsWith('/creator-center') ||
    pathname.startsWith('/tiktokstudio')
  ) {
    return 'upload';
  }
  if (pathname.startsWith('/@') || pathname.startsWith('/profile')) return 'profile';
  if (/^\/setting(?:\/|$)/i.test(pathname)) return 'settings';
  if (
    pathname.startsWith('/search') ||
    /^\/(?:login|signup|register|passport|auth|verify)(?:\/|$)/i.test(pathname)
  ) {
    return null;
  }
  return 'foryou';
}

/** Перемещает скользящую капсулу в кастомном левом меню. */
function syncSideNavIndicator() {
  if (!el.sideNav || !el.sideNavList || !el.sideNavIndicator) return;
  const activeHead = el.sideNavList.querySelector('.app-sidenav-item.is-current') || null;
  moveNavIndicator(el.sideNavList, el.sideNavIndicator, activeHead, el.sideNav.hidden);
}

let lastSideNavIndicatorKey = '';

/** Синхронизирует состояние кастомного левого меню. */
function renderSideNav() {
  if (!el.sideNav) return;
  const hidden = Boolean(
    state.pip ||
    state.barOnly ||
    state.ambient ||
    state.chromeHidden ||
    state.offline ||
    state.welcome?.open,
  );
  el.sideNav.hidden = hidden;

  const collapsed = isSideNavCompact();
  el.sideNav.classList.toggle('is-collapsed', collapsed);
  if (el.btnSideNavToggle) {
    el.btnSideNavToggle.setAttribute('aria-expanded', String(!collapsed));
    const toggleLabel = collapsed ? 'Развернуть меню' : 'Свернуть меню';
    el.btnSideNavToggle.title = toggleLabel;
    el.btnSideNavToggle.setAttribute('aria-label', toggleLabel);
  }

  if (pendingSideNavSearchFocus && !collapsed && !hidden) {
    pendingSideNavSearchFocus = false;
    window.requestAnimationFrame(() => el.sideNavSearch?.focus());
  }

  if (el.btnSideNavOctoSettings) {
    el.btnSideNavOctoSettings.hidden = !state.topbarHidden;
  }

  const cosmetics = Array.isArray(state.cosmetics) ? state.cosmetics : [];
  const hideLive = Boolean(cosmetics.find((item) => item.id === 'hide-live-nav')?.enabled);
  const hideDrama = Boolean(cosmetics.find((item) => item.id === 'hide-drama-nav')?.enabled);

  const activeKey = activeSideNavKey();
  if (el.sideNavList) {
    for (const item of el.sideNavList.querySelectorAll('[data-sidenav]')) {
      const key = item.dataset.sidenav;
      if (key === 'live') item.hidden = hideLive;
      else if (key === 'short-drama') item.hidden = hideDrama;
      const current = !item.hidden && key === activeKey;
      item.classList.toggle('is-current', current);
      if (current) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
  }

  const indicatorKey = `${hidden ? 1 : 0}|${collapsed ? 1 : 0}|${hideLive ? 1 : 0}|${hideDrama ? 1 : 0}|${activeKey || ''}`;
  if (!hidden && indicatorKey !== lastSideNavIndicatorKey) {
    lastSideNavIndicatorKey = indicatorKey;
    window.requestAnimationFrame(syncSideNavIndicator);
  } else if (hidden) {
    lastSideNavIndicatorKey = '';
  }
}

let lastTabstripKey = '';
let lastTabstripVisible = false;

function tabIconSvg(kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('tabstrip-icon');

  const addPath = (d) => {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  };
  const addCircle = (cx, cy, r) => {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', String(cy));
    c.setAttribute('r', String(r));
    svg.append(c);
  };

  if (kind === 'profile') {
    addCircle(10, 6.8, 2.8);
    addPath('M4.5 16.5c.7-2.6 2.9-4 5.5-4s4.8 1.4 5.5 4');
  } else if (kind === 'search') {
    addCircle(8.8, 8.8, 4.6);
    addPath('m12.3 12.3 4.2 4.2');
  } else if (kind === 'studio') {
    addPath(
      'M3.5 5.5h13a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 14V7a1.5 1.5 0 0 1 1.5-1.5Z',
    );
    addPath('m8.5 8.2 4 2.3-4 2.3V8.2Z');
  } else {
    addCircle(10, 10, 6.5);
    addPath('M3.8 10h12.4M10 3.5a9.5 9.5 0 0 1 0 13M10 3.5a9.5 9.5 0 0 0 0 13');
  }
  return svg;
}

function renderTabs() {
  if (!el.tabstrip || !el.tabstripList) return;
  const tabsState = state.tabs || {};
  const items = Array.isArray(tabsState.items) ? tabsState.items : [];
  const visible =
    items.length > 0 && !state.pip && !state.barOnly && !state.ambient && !state.chromeHidden;

  el.tabstrip.hidden = !visible;
  if (el.btnTabCloseAll) el.btnTabCloseAll.hidden = !visible || items.length < 2;

  if (!visible) {
    if (lastTabstripVisible) {
      lastTabstripVisible = false;
      lastTabstripKey = '';
      el.tabstripList.replaceChildren();
      syncChromeHeight();
    }
    return;
  }

  const activeId = tabsState.activeId || 'feed';
  const renderKey = `${activeId}|${items.map((item) => `${item.id}:${item.title}:${item.kind}:${item.loading ? 1 : 0}`).join('|')}`;
  if (renderKey !== lastTabstripKey) {
    lastTabstripKey = renderKey;
    el.tabstripList.replaceChildren();

    const feedBtn = document.createElement('button');
    feedBtn.type = 'button';
    feedBtn.className = `tabstrip-item${activeId === 'feed' ? ' is-active' : ' is-frozen'}`;
    feedBtn.dataset.tabId = 'feed';
    feedBtn.setAttribute('role', 'tab');
    feedBtn.setAttribute('aria-selected', String(activeId === 'feed'));

    const dot = document.createElement('span');
    dot.className = 'tabstrip-dot';
    dot.setAttribute('aria-hidden', 'true');
    feedBtn.append(dot);

    const feedLabel = document.createElement('span');
    feedLabel.className = 'tabstrip-label';
    feedLabel.textContent = tr('Лента');
    feedBtn.append(feedLabel);
    el.tabstripList.append(feedBtn);

    for (const tab of items) {
      const isActive = tab.id === activeId;
      const pill = document.createElement('div');
      pill.className = `tabstrip-item tabstrip-item--closable${isActive ? ' is-active' : ''}`;
      pill.dataset.tabId = tab.id;
      pill.setAttribute('role', 'tab');
      pill.setAttribute('tabindex', '0');
      pill.setAttribute('aria-selected', String(isActive));
      pill.title = tab.url || tab.title || '';

      pill.append(tabIconSvg(tab.kind));

      const label = document.createElement('span');
      label.className = 'tabstrip-label';
      label.setAttribute('data-i18n-skip', '');
      label.textContent = tab.title || 'TikTok';
      pill.append(label);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'tabstrip-close';
      closeBtn.dataset.tabClose = tab.id;
      closeBtn.title = tr('Закрыть вкладку');
      closeBtn.setAttribute('aria-label', tr('Закрыть вкладку'));

      const ns = 'http://www.w3.org/2000/svg';
      const xSvg = document.createElementNS(ns, 'svg');
      xSvg.setAttribute('viewBox', '0 0 20 20');
      xSvg.setAttribute('fill', 'none');
      xSvg.setAttribute('stroke', 'currentColor');
      xSvg.setAttribute('stroke-width', '1.9');
      xSvg.setAttribute('stroke-linecap', 'round');
      xSvg.setAttribute('aria-hidden', 'true');
      const xPath = document.createElementNS(ns, 'path');
      xPath.setAttribute('d', 'M6.4 6.4l7.2 7.2M13.6 6.4l-7.2 7.2');
      xSvg.append(xPath);
      closeBtn.append(xSvg);

      pill.append(closeBtn);
      el.tabstripList.append(pill);
    }
  }

  if (!lastTabstripVisible) {
    lastTabstripVisible = true;
    syncChromeHeight();
  }
}

function normalizeSearch(text) {
  return (text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Сбрасывает поиск, чтобы команда «открыть раздел» не упиралась в фильтр. */
function clearPanelSearch() {
  if (!panelQuery && !el.panelSearch.value) {
    syncPanelSearchActive();
    return;
  }
  panelQuery = '';
  el.panelSearch.value = '';
  el.panelSearchClear.hidden = true;
  syncPanelSearchActive();
}

/**
 * Показывает выбранный раздел в правой колонке, а при поиске — все подходящие
 * категории и строки. В поиске участвуют названия, подсказки и строки настроек.
 */
function applyPanelFilter() {
  const query = normalizeSearch(el.panelSearch.value);
  panelQuery = query;
  el.panelSearchClear.hidden = !query;

  const settingsNav = $('settingsNav');
  if (settingsNav) settingsNav.setAttribute('aria-label', tr('Настройки'));

  el.panel.dataset.view = query ? 'search' : 'settings';

  const cats = [...el.panel.querySelectorAll('.settings-nav .panel-cat')];
  if (!query && !settingsBodies.has(panelCategory)) {
    panelCategory = cats[0]?.dataset.cat || null;
  }

  let visible = 0;
  for (const cat of cats) {
    const id = cat.dataset.cat;
    const body = settingsBodies.get(id);
    const titleText = cat.querySelector('.panel-cat-title')?.textContent || '';
    const title = normalizeSearch(titleText);
    const titleMatch = Boolean(query) && title.includes(query);
    const noteText = normalizeSearch(
      [...(body?.querySelectorAll('.panel-note, .panel-empty') || [])]
        .filter((hint) => !hint.hasAttribute('hidden'))
        .map((hint) => hint.textContent)
        .join(' '),
    );
    const noteMatch = Boolean(query) && noteText.includes(query);
    let rowMatch = false;

    if (body) {
      body.dataset.settingsTitle = titleText;
      for (const row of body.querySelectorAll('.panel-row, .download-row, .panel-field')) {
        const hiddenRow = row.hasAttribute('hidden');
        const label = normalizeSearch(row.textContent);
        const match = !query || titleMatch || noteMatch || (!hiddenRow && label.includes(query));
        row.classList.toggle('is-filtered', !match);
        if (match && !hiddenRow) rowMatch = true;
      }

      for (const hint of body.querySelectorAll('.panel-note, .panel-empty')) {
        hint.classList.toggle('is-filtered', Boolean(query) && !titleMatch && !noteMatch);
        if (!query) hint.classList.remove('is-filtered');
      }

      const subheads = [...body.querySelectorAll('.panel-subhead')];
      for (const sub of subheads) {
        if (!query) {
          sub.classList.remove('is-filtered');
          continue;
        }
        let hasVisibleAfter = false;
        let sibling = sub.nextElementSibling;
        while (sibling && !sibling.classList.contains('panel-subhead')) {
          if (
            !sibling.hidden &&
            !sibling.classList.contains('is-filtered') &&
            (sibling.classList.contains('panel-row') ||
              sibling.classList.contains('panel-field') ||
              sibling.classList.contains('panel-list') ||
              sibling.classList.contains('download-list') ||
              sibling.classList.contains('keymap-list'))
          ) {
            hasVisibleAfter = true;
            break;
          }
          sibling = sibling.nextElementSibling;
        }
        sub.classList.toggle('is-filtered', !hasVisibleAfter);
      }
    }

    const catMatch = !query || titleMatch || noteMatch || rowMatch;
    const active = !query && id === panelCategory;
    const expanded = query ? catMatch : active;
    cat.classList.toggle('is-filtered', Boolean(query) && !catMatch);
    cat.classList.toggle('is-current', active);
    const head = cat.querySelector('[data-cat-head]');
    if (head) {
      if (active) head.setAttribute('aria-current', 'true');
      else head.removeAttribute('aria-current');
      head.setAttribute('aria-expanded', String(expanded));
    }

    if (body) {
      body.hidden = !expanded;
      if (catMatch && query) visible += 1;
    }
  }

  for (const group of panelGroupNodes) {
    group.label.hidden = !group.cats.some((cat) => !cat.classList.contains('is-filtered'));
  }

  el.panelNoResults.hidden = !(query && visible === 0);
  syncSettingsNavIndicator();
}

/** Переключает правую колонку на выбранный раздел настроек. */
function openPanelCategory(id) {
  if (!id) return;
  const cat = el.panel.querySelector(`.panel-cat[data-cat="${id}"]`);
  if (!cat) return;

  api?.log?.('INFO', 'settings', 'category', { id });
  if (typeof window.octoCloseSelectMenu === 'function') window.octoCloseSelectMenu();
  if (capturing) {
    capturing = null;
    api.cmd('keymapCapturing', false);
  }
  panelCategory = id;
  clearPanelSearch();
  applyPanelFilter();
  if (settingsContent) settingsContent.scrollTop = 0;
  if (id === 'region' && Array.isArray(state?.bypass?.nodes) && state.bypass.nodes.length > 0) {
    api.cmd('bypassPingNodes');
  }
}

function formatRemaining(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
