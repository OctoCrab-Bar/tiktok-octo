'use strict';

(() => {
  const api = window.octoChat;
  if (!api) return;

  const C = (window.__octoChatInt = {});
  C.api = api;

  const $ = (id) => document.getElementById(id);

  C.CURATED_EMOJIS = [
    '😂',
    '😍',
    '🔥',
    '❤️',
    '😭',
    '🥺',
    '😊',
    '🥰',
    '😎',
    '🤔',
    '😮',
    '😱',
    '😏',
    '🙄',
    '😅',
    '😆',
    '😉',
    '😜',
    '🤩',
    '😴',
    '🤯',
    '😤',
    '😡',
    '😢',
    '🤭',
    '🤗',
    '🤝',
    '👍',
    '👎',
    '👏',
    '🙌',
    '🙏',
    '💀',
    '✨',
    '🎉',
    '💯',
    '⚡',
    '🌟',
    '🫶',
    '👀',
  ];

  C.GROUP_WINDOW_MS = 180000;

  C.LOADING_BANNER_DELAY_MS = 5000;

  C.CHAR_WARN_THRESHOLD = 300;

  C.CHAR_LIMIT = 4000;

  C.el = {
    shell: $('chatShell'),
    unreadTotal: $('chatUnreadTotal'),
    btnRefresh: $('btnRefreshChat'),
    btnSwitchWeb: $('btnSwitchWeb'),
    btnDock: $('btnDockChat'),
    edgeResize: $('chatEdgeResize'),
    btnClose: $('btnCloseChat'),
    searchInput: $('chatSearchInput'),
    btnClearSearch: $('btnClearSearch'),
    filterBtns: Array.from(document.querySelectorAll('.chat-chip[data-filter]')),
    streakFilterCount: $('chatStreakFilterCount'),
    streakRiskDot: $('chatStreakRiskDot'),
    syncBar: $('chatSyncBar'),
    statusBanner: $('chatStatusBanner'),
    statusText: $('chatStatusText'),
    btnStatusRetry: $('btnStatusRetry'),
    skeletonList: $('chatSkeletonList'),
    list: $('chatList'),
    listEmpty: $('chatListEmpty'),
    btnBack: $('btnBackToList'),
    btnPeerProfile: $('btnPeerProfile'),
    threadAvatarImg: $('threadAvatarImg'),
    threadAvatarFallback: $('threadAvatarFallback'),
    threadPeerName: $('threadPeerName'),
    threadPeerHandle: $('threadPeerHandle'),
    threadStreakPill: $('threadStreakPill'),
    threadStreakBanner: $('threadStreakBanner'),
    threadStreakBannerText: $('threadStreakBannerText'),
    threadPetCard: $('threadPetCard'),
    threadPetAvatar: $('threadPetAvatar'),
    threadPetName: $('threadPetName'),
    threadPetStatus: $('threadPetStatus'),
    threadPetLevel: $('threadPetLevel'),
    threadPetStreak: $('threadPetStreak'),
    threadPetProgress: $('threadPetProgress'),
    threadPetProgressFill: $('threadPetProgressFill'),
    threadPetExpLeft: $('threadPetExpLeft'),
    threadPetTasks: $('threadPetTasks'),
    threadPetRenameBtn: $('threadPetRenameBtn'),
    threadPetRenameRow: $('threadPetRenameRow'),
    threadPetRenameInput: $('threadPetRenameInput'),
    threadPetRenameOk: $('threadPetRenameOk'),
    threadPetRenameCancel: $('threadPetRenameCancel'),
    threadPetRenameError: $('threadPetRenameError'),
    threadPetOutfit: $('threadPetOutfit'),
    threadPetWardrobeBtn: $('threadPetWardrobeBtn'),
    threadPetWardrobe: $('threadPetWardrobe'),
    threadPetWardrobeTabs: $('threadPetWardrobeTabs'),
    threadPetWardrobeGrid: $('threadPetWardrobeGrid'),
    threadPetWardrobeSave: $('threadPetWardrobeSave'),
    threadPetWardrobeClose: $('threadPetWardrobeClose'),
    threadPetWardrobeError: $('threadPetWardrobeError'),
    threadPetStage: $('threadPetStage'),
    threadPetWardrobePreview: $('threadPetWardrobePreview'),
    threadPetWidget: $('threadPetWidget'),
    threadPetWidgetStage: $('threadPetWidgetStage'),
    threadPetWidgetEmoji: $('threadPetWidgetEmoji'),
    threadPetScrim: $('threadPetScrim'),
    threadPetSheet: $('threadPetSheet'),
    threadPetSheetHome: $('threadPetSheetHome'),
    threadPetSheetClose: $('threadPetSheetClose'),
    threadPetMapBtn: $('threadPetMapBtn'),
    threadPetMap: $('threadPetMap'),
    btnThreadWeb: $('btnThreadWeb'),
    btnThreadClose: $('btnThreadClose'),
    threadEmpty: $('chatThreadEmpty'),
    threadEmptyText: $('chatThreadEmptyText'),
    messagesWrap: $('chatMessagesWrap'),
    messages: $('chatMessages'),
    btnLoadOlder: $('btnLoadOlder'),
    messagesStream: $('chatMessagesStream'),
    btnScrollBottom: $('btnScrollBottom'),
    trayDrawer: $('chatTrayDrawer'),
    trayTabs: Array.from(document.querySelectorAll('.chat-tray-tab[data-tray-tab]')),
    trayPaneStickers: $('trayPaneStickers'),
    stickersGrid: $('chatStickersGrid'),
    stickersEmpty: $('chatStickersEmpty'),
    stickerSearch: $('chatStickerSearch'),
    officialGrid: $('chatOfficialGrid'),
    officialLabel: $('chatOfficialLabel'),
    officialEmpty: $('chatOfficialEmpty'),
    trayPaneEmojis: $('trayPaneEmojis'),
    emojiGrid: $('chatEmojiGrid'),
    trayPaneReplies: $('trayPaneReplies'),
    trayRepliesList: $('chatTrayRepliesList'),
    trayRepliesEmpty: $('chatTrayRepliesEmpty'),
    slashMenu: $('chatSlashMenu'),
    composerBar: $('chatComposerBar'),
    btnToggleStickers: $('btnToggleStickers'),
    input: $('chatInput'),
    charCount: $('chatCharCount'),
    btnSend: $('btnSendMsg'),
    lightbox: $('chatLightbox'),
    lightboxImg: $('chatLightboxImg'),
    btnLightboxClose: $('btnLightboxClose'),
  };

  // Кольцо стартовой анимации Octo: тот же attachCircular, что в shell/06-popovers.js.

  function attachChatLoadingRing(root) {
    const ring =
      root && typeof root.querySelector === 'function' ? root.querySelector('.loading-ring') : null;
    if (ring) window.octoProgress?.attachCircular(ring, { strokeWidth: 4.5 });
  }

  C.state = {
    snapshot: {
      status: 'loading',
      selfUid: '',
      activeConvId: '',
      activeHeader: null,
      conversations: [],
      messages: [],
      unreadTotal: 0,
      streaks: { count: 0, atRiskCount: 0 },
      stickers: [],
      replies: [],
      slashCommands: [],
      dock: true,
      customUi: true,
    },
    filter: 'all',
    search: '',
    compactOpenThread: false,
    trayOpen: false,
    trayTab: 'stickers',
    slashOpen: false,
    slashIndex: 0,
    slashItems: [],
    pendingMessages: [],
    lastConvId: '',
    lastRenderedMsgCount: 0,
    lastConvSig: '',
    lastThreadSig: '',
    dragDepth: 0,
    loadingSince: Date.now(),
    loadingBannerTimer: null,
    emojiGridBuilt: false,
    stickerQuery: '',
    stickerSearchTimer: null,
    officialStickers: [],
    officialStickersFor: '',
    officialStickersLoadingFor: '',
    officialStickersError: '',
  };

  function tr(key, ...args) {
    const fn = window.octoI18n && window.octoI18n.translate;
    let out = typeof fn === 'function' ? fn(key) : key;
    if (args.length) {
      out = String(out).replace(/\{(\d+)\}/g, (_m, idx) =>
        args[Number(idx)] !== undefined ? String(args[Number(idx)]) : '',
      );
    }
    return out;
  }

  function mediaSrc(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
    const trimmed = rawUrl.trim();
    if (
      trimmed.startsWith('octo-sticker://') ||
      trimmed.startsWith('octo-chat-media://') ||
      trimmed.startsWith('data:')
    ) {
      return trimmed;
    }
    try {
      const parsed = new window.URL(trimmed);
      if (
        parsed.protocol === 'https:' ||
        (parsed.protocol === 'http:' &&
          (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'))
      ) {
        return `octo-chat-media://img?u=${encodeURIComponent(trimmed)}`;
      }
    } catch {
      return '';
    }
    return '';
  }

  function formatSnippet(text) {
    if (text === '__OCTO_PREVIEW_STICKER__') return C.tr('Стикер');
    if (text === '__OCTO_PREVIEW_VIDEO__') return C.tr('Видео');
    if (text === '__OCTO_PREVIEW_PHOTO__') return C.tr('Фото');
    return text || '';
  }

  function formatTime(ms, fallbackLabel = '') {
    if (fallbackLabel) return fallbackLabel;
    if (!ms) return '';
    try {
      const d = new Date(ms);
      if (Number.isNaN(d.getTime())) return '';
      const lang = window.octoI18n?.current?.().lang || 'ru';
      return d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function formatConvTime(ms, fallbackLabel = '') {
    if (fallbackLabel) return fallbackLabel;
    if (!ms) return '';
    try {
      const d = new Date(ms);
      if (Number.isNaN(d.getTime())) return '';
      const now = new Date();
      const key = C.dateDayKey(ms);
      if (key === C.dateDayKey(now.getTime())) {
        const lang = window.octoI18n?.current?.().lang || 'ru';
        return d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
      }
      const yest = new Date(now.getTime() - 86400000);
      if (key === C.dateDayKey(yest.getTime())) {
        return C.tr('Вчера');
      }
      const lang = window.octoI18n?.current?.().lang || 'ru';
      if (d.getFullYear() === now.getFullYear()) {
        return d.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
      }
      return d.toLocaleDateString(lang, { day: '2-digit', month: '2-digit', year: 'numeric' });
    } catch {
      return '';
    }
  }

  function dateDayKey(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  }

  function formatDayLabel(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const todayKey = C.dateDayKey(now.getTime());
    const yest = new Date(now.getTime() - 86400000);
    const yestKey = C.dateDayKey(yest.getTime());
    const key = C.dateDayKey(ms);
    if (key === todayKey) return C.tr('Сегодня');
    if (key === yestKey) return C.tr('Вчера');
    try {
      const lang = window.octoI18n?.current?.().lang || 'ru';
      return d.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
    } catch {
      return d.toLocaleDateString();
    }
  }

  function isEmojiOnlyText(text) {
    const clean = String(text || '').trim();
    if (!clean || clean.length > 16) return false;
    if (/[a-zA-Z0-9а-яА-ЯёЁ]/.test(clean)) return false;
    try {
      return /^(?:\p{Extended_Pictographic}|\u200D|\uFE0F|\s){1,16}$/u.test(clean);
    } catch {
      return false;
    }
  }

  function createSvgIcon(paths, viewBox = '0 0 20 20') {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  function createFlameSvg() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    const outer = document.createElementNS(ns, 'path');
    outer.setAttribute('class', 'flame-outer');
    outer.setAttribute(
      'd',
      'M8.4 1.2c.4 2.1-.6 3.5-1.7 4.7-.9 1-1.6 2-1.5 3.3.1 1.6 1.3 2.8 2.8 2.8 1.7 0 3-1.4 3-3.2 0-1.5-.8-2.8-1.9-3.9 1.9.7 3.7 2.6 3.7 5.2 0 2.9-2.2 5.1-5 5.1s-5-2.1-5-4.9c0-2.1 1.1-3.7 2.4-5.1 1.2-1.3 2.6-2.5 3.2-4z',
    );
    const inner = document.createElementNS(ns, 'path');
    inner.setAttribute('class', 'flame-inner');
    inner.setAttribute(
      'd',
      'M8.1 7.1c.9.9 1.5 1.8 1.5 2.9 0 1.2-.9 2.2-2 2.2s-2-.9-2-2.1c0-.9.5-1.7 1.3-2.5.4-.4.8-.9 1.2-1.5z',
    );
    svg.append(outer, inner);
    return svg;
  }

  function createStreakBadge(streak) {
    if (!streak || (!streak.active && !(streak.restorableBefore > Date.now()))) return null;
    const badge = document.createElement('span');
    badge.className = 'chat-streak-badge';
    badge.dataset.level = String(Math.max(1, Math.min(5, Number(streak.level) || 1)));
    if (streak.atRisk) badge.classList.add('is-risk');

    let tip;
    if (!streak.active) {
      badge.classList.add('is-restorable');
      tip = C.tr('Можно восстановить огонёк ({0} дн.)', streak.counter);
    } else if (streak.atRisk) {
      tip = C.tr(
        'Огонёк под угрозой — напишите сегодня ({0} ч)',
        Math.max(1, Math.round(streak.hoursLeft || 1)),
      );
    } else {
      tip = C.tr('Огонёк: {0} дн.', streak.counter);
    }
    badge.title = tip;
    badge.setAttribute('aria-label', tip);

    badge.appendChild(createFlameSvg());
    const num = document.createElement('span');
    num.setAttribute('data-i18n-skip', '');
    num.textContent = String(streak.counter);
    badge.appendChild(num);
    return badge;
  }

  const PET_STATUS_LABELS = {
    0: 'Не активирован',
    1: 'Приглашение отправлено',
    2: 'Активен',
  };

  function petStatusLabel(pet) {
    if (pet.status === 1) return C.tr(PET_STATUS_LABELS[1]);
    if (pet.status === 2) {
      if (pet.substatus === 1) return C.tr('Инкубация');
      if (pet.substatus === 2) return C.tr('Вылупление');
      return C.tr(PET_STATUS_LABELS[2]);
    }
    return C.tr(PET_STATUS_LABELS[0]);
  }

  function selectPet(snap, activeConv) {
    if (!snap || !activeConv) return null;
    const direct = activeConv.pet || snap.activeHeader?.pet || null;
    if (direct) return direct;
    const items = Array.isArray(snap.pets?.items) ? snap.pets.items : [];
    const ids = new Set(
      [activeConv.conversationId, activeConv.id, snap.activeConvId].filter(Boolean),
    );
    return items.find((pet) => pet && ids.has(pet.conversationId)) || null;
  }

  C.petRenameConvId = '';

  C.petRenamePending = false;

  C.currentPet = null;

  C.PET_SLOT_NAMES = {
    1: 'Голова',
    2: 'Руки',
    3: 'Одежда',
    4: 'Фон',
    5: 'События',
    6: 'Лицо',
    7: 'Реквизит',
  };

  C.PET_SLOT_EMOJI = { 1: '🧢', 2: '🧤', 3: '👕', 4: '🖼', 5: '🎉', 6: '🥽', 7: '🎒' };

  C.wardrobeConvId = '';

  C.wardrobePending = false;

  C.wardrobeTabs = [];

  C.wardrobeCatalog = new Map();

  C.wardrobeDraft = new Map();

  C.wardrobeActiveTab = 0;

  C.wardrobeLevel = 0;

  function petRenameErrorText(code) {
    if (code === 'empty') return C.tr('Имя не может быть пустым');
    if (code === 'too-long') return C.tr('Максимум 20 символов');
    if (code === 'invalid') return C.tr('Недопустимые символы в имени');
    if (code === 'no-session') return C.tr('Нет активной сессии TikTok');
    if (code === 'no-peer' || code === 'no-conversation') {
      return C.tr('Не удалось определить диалог');
    }
    return C.tr('Не удалось переименовать. Попробуйте ещё раз.');
  }

  function closePetRename() {
    C.petRenameConvId = '';
    C.petRenamePending = false;
    if (C.el.threadPetRenameRow) C.el.threadPetRenameRow.hidden = true;
    if (C.el.threadPetRenameError) C.el.threadPetRenameError.hidden = true;
    if (C.el.threadPetRenameBtn) {
      C.el.threadPetRenameBtn.disabled = false;
      C.el.threadPetRenameBtn.classList.remove('is-active');
      C.el.threadPetRenameBtn.setAttribute('aria-pressed', 'false');
    }
  }

  function openPetRename() {
    if (!C.currentPet || C.currentPet.status !== 2) return;
    if (C.petRenameConvId && C.petRenameConvId === C.currentPet.conversationId) {
      closePetRename();
      return;
    }
    if (!C.wardrobePending && C.wardrobeConvId) C.closeWardrobe?.();
    if (C.petMapConvId) {
      C.petMapConvId = '';
      if (C.el.threadPetMap) C.el.threadPetMap.hidden = true;
      C.syncPetActionButtons?.();
    }
    C.petRenameConvId = C.currentPet.conversationId || '';
    if (C.el.threadPetRenameInput) {
      C.el.threadPetRenameInput.value = String(C.currentPet.name || '');
    }
    if (C.el.threadPetRenameError) C.el.threadPetRenameError.hidden = true;
    if (C.el.threadPetRenameRow) C.el.threadPetRenameRow.hidden = false;
    if (C.el.threadPetRenameBtn) {
      C.el.threadPetRenameBtn.classList.add('is-active');
      C.el.threadPetRenameBtn.setAttribute('aria-pressed', 'true');
    }
    if (C.el.threadPetRenameInput) {
      C.el.threadPetRenameInput.focus();
      C.el.threadPetRenameInput.select();
    }
  }

  C.attachChatLoadingRing = attachChatLoadingRing;
  C.tr = tr;
  C.mediaSrc = mediaSrc;
  C.formatSnippet = formatSnippet;
  C.formatTime = formatTime;
  C.formatConvTime = formatConvTime;
  C.dateDayKey = dateDayKey;
  C.formatDayLabel = formatDayLabel;
  C.isEmojiOnlyText = isEmojiOnlyText;
  C.createSvgIcon = createSvgIcon;
  C.createStreakBadge = createStreakBadge;
  C.petStatusLabel = petStatusLabel;
  C.selectPet = selectPet;
  C.petRenameErrorText = petRenameErrorText;
  C.closePetRename = closePetRename;
  C.openPetRename = openPetRename;
})();
