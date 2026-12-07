'use strict';

(() => {
  const api = window.octoChat;
  if (!api) return;

  const $ = (id) => document.getElementById(id);

  const CURATED_EMOJIS = [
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

  const GROUP_WINDOW_MS = 180000;
  const LOADING_BANNER_DELAY_MS = 5000;
  const CHAR_WARN_THRESHOLD = 300;
  const CHAR_LIMIT = 4000;

  const el = {
    shell: $('chatShell'),
    unreadTotal: $('chatUnreadTotal'),
    btnRefresh: $('btnRefreshChat'),
    btnSwitchWeb: $('btnSwitchWeb'),
    btnDock: $('btnDockChat'),
    btnClose: $('btnCloseChat'),
    searchInput: $('chatSearchInput'),
    btnClearSearch: $('btnClearSearch'),
    filterBtns: Array.from(document.querySelectorAll('.chat-chip[data-filter]')),
    streakFilterCount: $('chatStreakFilterCount'),
    streakRiskDot: $('chatStreakRiskDot'),
    statusBanner: $('chatStatusBanner'),
    statusText: $('chatStatusText'),
    btnStatusRetry: $('btnStatusRetry'),
    btnStatusOpenWeb: $('btnStatusOpenWeb'),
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
    btnThreadWeb: $('btnThreadWeb'),
    btnThreadClose: $('btnThreadClose'),
    threadEmpty: $('chatThreadEmpty'),
    threadEmptyText: $('chatThreadEmptyText'),
    btnEmptyOpenWeb: $('btnEmptyOpenWeb'),
    messagesWrap: $('chatMessagesWrap'),
    messages: $('chatMessages'),
    btnLoadOlder: $('btnLoadOlder'),
    messagesStream: $('chatMessagesStream'),
    btnScrollBottom: $('btnScrollBottom'),
    trayDrawer: $('chatTrayDrawer'),
    trayTabs: Array.from(document.querySelectorAll('.chat-tray-tab[data-tray-tab]')),
    btnAddSticker: $('btnAddSticker'),
    trayPaneStickers: $('trayPaneStickers'),
    stickersGrid: $('chatStickersGrid'),
    stickersEmpty: $('chatStickersEmpty'),
    trayPaneEmojis: $('trayPaneEmojis'),
    emojiGrid: $('chatEmojiGrid'),
    trayPaneReplies: $('trayPaneReplies'),
    trayRepliesList: $('chatTrayRepliesList'),
    trayRepliesEmpty: $('chatTrayRepliesEmpty'),
    slashMenu: $('chatSlashMenu'),
    composerBar: $('chatComposerBar'),
    btnAttachPhoto: $('btnAttachPhoto'),
    btnToggleStickers: $('btnToggleStickers'),
    btnToggleSlash: $('btnToggleSlash'),
    input: $('chatInput'),
    charCount: $('chatCharCount'),
    btnSend: $('btnSendMsg'),
    dropOverlay: $('chatDropOverlay'),
    lightbox: $('chatLightbox'),
    lightboxImg: $('chatLightboxImg'),
    btnLightboxClose: $('btnLightboxClose'),
  };

  const state = {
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
    if (text === '__OCTO_PREVIEW_STICKER__') return tr('Стикер');
    if (text === '__OCTO_PREVIEW_VIDEO__') return tr('Видео');
    if (text === '__OCTO_PREVIEW_PHOTO__') return tr('Фото');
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
      const key = dateDayKey(ms);
      if (key === dateDayKey(now.getTime())) {
        const lang = window.octoI18n?.current?.().lang || 'ru';
        return d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
      }
      const yest = new Date(now.getTime() - 86400000);
      if (key === dateDayKey(yest.getTime())) {
        return tr('Вчера');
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
    const todayKey = dateDayKey(now.getTime());
    const yest = new Date(now.getTime() - 86400000);
    const yestKey = dateDayKey(yest.getTime());
    const key = dateDayKey(ms);
    if (key === todayKey) return tr('Сегодня');
    if (key === yestKey) return tr('Вчера');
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
    if (!streak.active && streak.restorableBefore > Date.now()) {
      tip = tr('Можно восстановить огонёк ({0} дн.)', streak.counter);
    } else if (streak.atRisk) {
      tip = tr(
        'Огонёк под угрозой — напишите сегодня ({0} ч)',
        Math.max(1, Math.round(streak.hoursLeft || 1)),
      );
    } else {
      tip = tr('Огонёк: {0} дн.', streak.counter);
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

  function makeAvatar(avatarUrl, title, targetImg, targetFallback) {
    const src = mediaSrc(avatarUrl);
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
    el.shell.classList.toggle('is-split', split);
    el.shell.classList.toggle('is-compact', !split);
    const hasActive = Boolean(state.snapshot.activeConvId);
    el.shell.classList.toggle(
      'has-thread',
      Boolean(!split && state.compactOpenThread && hasActive),
    );
  }

  function renderHeaderControls() {
    const snap = state.snapshot;
    const unread = Number(snap.unreadTotal) || 0;
    el.unreadTotal.hidden = unread <= 0;
    el.unreadTotal.textContent = unread > 99 ? '99+' : String(unread);

    const dockOn = snap.dock !== false;
    el.btnDock.setAttribute('aria-pressed', String(dockOn));
    const dockTitle = tr(dockOn ? 'Чат поджимает ленту' : 'Чат поверх ленты');
    el.btnDock.title = dockTitle;
    el.btnDock.setAttribute('aria-label', dockTitle);

    const convs = Array.isArray(snap.conversations) ? snap.conversations : [];
    const streakConvs = convs.filter(
      (c) => c.streak && (c.streak.active || c.streak.restorableBefore > Date.now()),
    );
    el.streakFilterCount.hidden = streakConvs.length <= 0;
    el.streakFilterCount.textContent = String(streakConvs.length);

    const hasRisk =
      Number(snap.streaks?.atRiskCount) > 0 || streakConvs.some((c) => c.streak?.atRisk);
    if (el.streakRiskDot) el.streakRiskDot.hidden = !hasRisk;
  }

  function clearLoadingBannerTimer() {
    if (state.loadingBannerTimer) {
      clearTimeout(state.loadingBannerTimer);
      state.loadingBannerTimer = null;
    }
  }

  function renderStatusBanner() {
    const st = state.snapshot.status;
    const convCount = Array.isArray(state.snapshot.conversations)
      ? state.snapshot.conversations.length
      : 0;
    const isInitialLoading = st === 'loading' && convCount === 0;

    if (el.skeletonList) {
      el.skeletonList.hidden = !isInitialLoading;
    }

    if (st === 'login') {
      clearLoadingBannerTimer();
      el.statusBanner.hidden = false;
      el.statusText.textContent = tr('Войдите в аккаунт TikTok, чтобы пользоваться чатом');
    } else if (st === 'captcha') {
      clearLoadingBannerTimer();
      el.statusBanner.hidden = false;
      el.statusText.textContent = tr('Пройдите проверку безопасности в веб-версии чата');
    } else if (isInitialLoading) {
      const elapsed = Date.now() - state.loadingSince;
      if (elapsed >= LOADING_BANNER_DELAY_MS) {
        clearLoadingBannerTimer();
        el.statusBanner.hidden = false;
        el.statusText.textContent = tr('Подключение к чату TikTok…');
      } else {
        el.statusBanner.hidden = true;
        if (!state.loadingBannerTimer) {
          state.loadingBannerTimer = setTimeout(() => {
            state.loadingBannerTimer = null;
            renderStatusBanner();
          }, LOADING_BANNER_DELAY_MS - elapsed);
        }
      }
    } else {
      clearLoadingBannerTimer();
      el.statusBanner.hidden = true;
    }
  }

  function filteredConversations() {
    const list = Array.isArray(state.snapshot.conversations) ? state.snapshot.conversations : [];
    const query = state.search.trim().toLowerCase();
    return list.filter((conv) => {
      if (state.filter === 'unread' && !(Number(conv.unreadCount) > 0)) return false;
      if (
        state.filter === 'streaks' &&
        (!conv.streak || (!conv.streak.active && !(conv.streak.restorableBefore > Date.now())))
      ) {
        return false;
      }
      if (query) {
        const hay =
          `${conv.title || ''} ${conv.handle || ''} ${formatSnippet(conv.lastText)}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  function renderConversationList() {
    const activeId = state.snapshot.activeConvId;
    const convSig = JSON.stringify([
      activeId,
      state.snapshot.status,
      state.filter,
      state.search,
      state.snapshot.conversations || [],
    ]);
    if (convSig === state.lastConvSig) return;
    state.lastConvSig = convSig;

    const items = filteredConversations();
    const isInitialLoading =
      state.snapshot.status === 'loading' && !(state.snapshot.conversations || []).length;

    el.list.replaceChildren();
    el.list.hidden = isInitialLoading;

    if (isInitialLoading) {
      el.listEmpty.hidden = true;
      return;
    }

    if (!items.length) {
      el.listEmpty.hidden = false;
      if (state.filter === 'streaks') {
        el.listEmpty.textContent = tr('Диалогов с огоньками пока нет');
      } else if (state.filter === 'unread') {
        el.listEmpty.textContent = tr('Непрочитанных диалогов нет');
      } else {
        el.listEmpty.textContent = tr('Переписки не найдены');
      }
      return;
    }
    el.listEmpty.hidden = true;

    const frag = document.createDocumentFragment();
    for (const conv of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-conv-item';
      btn.setAttribute('role', 'listitem');
      if (conv.id === activeId || conv.isActive) btn.classList.add('is-active');
      if (Number(conv.unreadCount) > 0) btn.classList.add('is-unread');

      const avatar = document.createElement('span');
      avatar.className = 'chat-avatar';
      const img = document.createElement('img');
      img.alt = '';
      const fallback = document.createElement('span');
      fallback.className = 'chat-avatar-fallback';
      fallback.setAttribute('data-i18n-skip', '');
      avatar.append(img, fallback);
      makeAvatar(conv.avatarUrl, conv.title, img, fallback);

      const body = document.createElement('span');
      body.className = 'chat-conv-body';

      const top = document.createElement('span');
      top.className = 'chat-conv-top';

      const nameWrap = document.createElement('span');
      nameWrap.className = 'chat-conv-name-wrap';

      const name = document.createElement('span');
      name.className = 'chat-conv-name';
      name.setAttribute('data-i18n-skip', '');
      name.textContent = conv.title || conv.handle || 'TikTok';
      nameWrap.appendChild(name);

      const badge = createStreakBadge(conv.streak);
      if (badge) nameWrap.appendChild(badge);

      const timeWrap = document.createElement('span');
      timeWrap.className = 'chat-conv-time-wrap';

      if (conv.isPinned) {
        const pin = document.createElement('span');
        pin.className = 'chat-conv-flag';
        pin.title = tr('Закреплён');
        pin.appendChild(createSvgIcon(['M12 3l5 5-4 4v3l-2-2-4 4-1-1 4-4-2-2h3l4-4-3-3']));
        timeWrap.appendChild(pin);
      }
      if (conv.isMuted) {
        const muted = document.createElement('span');
        muted.className = 'chat-conv-flag';
        muted.title = tr('Без звука');
        muted.appendChild(createSvgIcon(['M4 8.5h3l4-3.5v10l-4-3.5H4v-3Z', 'm14 8 3 4m0-4-3 4']));
        timeWrap.appendChild(muted);
      }

      const time = document.createElement('span');
      time.className = 'chat-conv-time';
      time.setAttribute('data-i18n-skip', '');
      time.textContent = formatConvTime(conv.lastTime, conv.timeLabel);
      timeWrap.appendChild(time);

      top.append(nameWrap, timeWrap);

      const bottom = document.createElement('span');
      bottom.className = 'chat-conv-bottom';

      const snippet = document.createElement('span');
      snippet.className = 'chat-conv-snippet';
      snippet.setAttribute('data-i18n-skip', '');
      snippet.textContent = formatSnippet(conv.lastText);
      bottom.appendChild(snippet);

      if (conv.unreadCount > 0) {
        const unread = document.createElement('span');
        unread.className = 'chat-conv-unread';
        unread.setAttribute('data-i18n-skip', '');
        unread.textContent = conv.unreadCount > 99 ? '99+' : String(conv.unreadCount);
        bottom.appendChild(unread);
      }

      body.append(top, bottom);
      btn.append(avatar, body);

      btn.addEventListener('click', () => {
        state.compactOpenThread = true;
        syncLayoutMode();
        Promise.resolve(
          api.selectConversation({
            id: conv.id,
            domIndex: conv.domIndex,
            title: conv.title,
          }),
        )
          .then((res) => {
            if (!res?.ok && !state.snapshot.activeConvId) {
              state.compactOpenThread = false;
              syncLayoutMode();
            }
          })
          .catch(() => {});
      });

      frag.appendChild(btn);
    }
    el.list.appendChild(frag);
  }

  function appendLinkedText(container, text) {
    const urlRe = /(https?:\/\/[^\s<>"']+)/gi;
    let last = 0;
    let match;
    while ((match = urlRe.exec(text)) !== null) {
      if (match.index > last) {
        container.appendChild(document.createTextNode(text.slice(last, match.index)));
      }
      const rawUrl = match[0];
      const link = document.createElement('a');
      link.href = rawUrl;
      link.textContent = rawUrl;
      link.addEventListener('click', (event) => {
        event.preventDefault();
        api.openUrl(rawUrl);
      });
      container.appendChild(link);
      last = match.index + rawUrl.length;
    }
    if (last < text.length) {
      container.appendChild(document.createTextNode(text.slice(last)));
    }
  }

  function openLightbox(src) {
    if (!src) return;
    el.lightboxImg.src = src;
    el.lightbox.hidden = false;
  }

  function closeLightbox() {
    el.lightbox.hidden = true;
    el.lightboxImg.removeAttribute('src');
  }

  function canGroupMessages(a, b) {
    if (!a || !b) return false;
    if (a.kind === 'system' || b.kind === 'system') return false;
    if (Boolean(a.isMine) !== Boolean(b.isMine)) return false;
    if (a.sender && b.sender && a.sender !== b.sender) return false;
    if (a.createdAt && b.createdAt) {
      if (dateDayKey(a.createdAt) !== dateDayKey(b.createdAt)) return false;
      if (Math.abs(b.createdAt - a.createdAt) > GROUP_WINDOW_MS) return false;
    }
    return true;
  }

  function copyToClipboard(text, btn) {
    const clean = String(text || '');
    if (!clean) return;
    const markCopied = () => {
      if (!btn) return;
      const prev = btn.textContent;
      btn.textContent = tr('Скопировано');
      setTimeout(() => {
        btn.textContent = prev;
      }, 1400);
    };
    if (window.navigator?.clipboard?.writeText) {
      window.navigator.clipboard
        .writeText(clean)
        .then(markCopied)
        .catch(() => {});
    }
  }

  function buildMessageNode(msg, groupPos, peerInfo) {
    if (msg.kind === 'system') {
      if (!msg.text) return null;
      const sys = document.createElement('div');
      sys.className = 'chat-sys-msg';
      sys.setAttribute('data-i18n-skip', '');
      sys.textContent = msg.text;
      return sys;
    }

    const row = document.createElement('div');
    row.className = 'chat-msg-row';
    if (msg.isMine) row.classList.add('is-mine');
    if (groupPos) row.classList.add(`is-grouped-${groupPos}`);

    const line = document.createElement('div');
    line.className = 'chat-msg-line';

    if (!msg.isMine) {
      const showAvatar = !groupPos || groupPos === 'bot';
      const ava = document.createElement('span');
      ava.className = 'chat-avatar chat-avatar--mini chat-msg-avatar';
      if (!showAvatar) {
        ava.classList.add('is-spacer');
        ava.setAttribute('aria-hidden', 'true');
      } else {
        const img = document.createElement('img');
        img.alt = '';
        const fallback = document.createElement('span');
        fallback.className = 'chat-avatar-fallback';
        fallback.setAttribute('data-i18n-skip', '');
        ava.append(img, fallback);
        makeAvatar(peerInfo?.avatarUrl || '', peerInfo?.title || 'T', img, fallback);
      }
      line.appendChild(ava);
    }

    const col = document.createElement('div');
    col.className = 'chat-msg-col';

    const bubbleWrap = document.createElement('div');
    bubbleWrap.className = 'chat-msg-bubble-wrap';

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    const timeText = formatTime(msg.createdAt, msg.timeLabel);
    if (timeText) bubble.title = timeText;

    if (msg.reply && (msg.reply.text || msg.reply.sender)) {
      const quote = document.createElement('div');
      quote.className = 'chat-reply-quote';
      if (msg.reply.sender) {
        const rs = document.createElement('span');
        rs.className = 'chat-reply-sender';
        rs.setAttribute('data-i18n-skip', '');
        rs.textContent = msg.reply.sender;
        quote.appendChild(rs);
      }
      const rt = document.createElement('span');
      rt.setAttribute('data-i18n-skip', '');
      rt.textContent = formatSnippet(msg.reply.text) || tr('Ответ на сообщение');
      quote.appendChild(rt);
      bubble.appendChild(quote);
    }

    let copyableText = '';
    let saveableMediaUrl = '';

    if (msg.kind === 'recalled') {
      bubble.classList.add('is-recalled');
      bubble.textContent = tr('Сообщение отозвано');
    } else if (msg.kind === 'sticker' && msg.mediaUrl) {
      bubble.classList.add('is-sticker');
      saveableMediaUrl = msg.mediaUrl;
      const wrap = document.createElement('div');
      wrap.className = 'chat-sticker-wrap';
      const img = document.createElement('img');
      img.className = 'chat-sticker-img';
      img.src = mediaSrc(msg.mediaUrl);
      img.alt = 'sticker';
      img.addEventListener('click', () => openLightbox(img.src));
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'chat-sticker-save';
      saveBtn.textContent = tr('Сохранить в стикеры');
      saveBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        api.saveStickerUrl(msg.mediaUrl);
      });
      wrap.append(img, saveBtn);
      bubble.appendChild(wrap);
    } else if (msg.kind === 'image' && msg.mediaUrl) {
      saveableMediaUrl = msg.mediaUrl;
      const img = document.createElement('img');
      img.className = 'chat-photo-img';
      img.src = mediaSrc(msg.mediaUrl);
      img.alt = '';
      img.addEventListener('click', () => openLightbox(img.src));
      bubble.appendChild(img);
      if (msg.text) {
        copyableText = msg.text;
        const cap = document.createElement('div');
        cap.className = 'chat-photo-caption';
        cap.setAttribute('data-i18n-skip', '');
        appendLinkedText(cap, msg.text);
        bubble.appendChild(cap);
      }
    } else if (msg.kind === 'video' && msg.video) {
      bubble.classList.add('is-sticker');
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'chat-video-card';
      const thumb = document.createElement('div');
      thumb.className = 'chat-video-thumb';
      if (msg.video.coverUrl) {
        const img = document.createElement('img');
        img.src = mediaSrc(msg.video.coverUrl);
        img.alt = '';
        thumb.appendChild(img);
      }
      const play = document.createElement('span');
      play.className = 'chat-video-play';
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 20 20');
      const poly = document.createElementNS(ns, 'path');
      poly.setAttribute('fill', 'currentColor');
      poly.setAttribute('d', 'M7 5.5v9l8-4.5-8-4.5Z');
      svg.appendChild(poly);
      play.appendChild(svg);
      thumb.appendChild(play);

      const info = document.createElement('div');
      info.className = 'chat-video-info';
      const author = document.createElement('span');
      author.className = 'chat-video-author';
      author.setAttribute('data-i18n-skip', '');
      author.textContent = msg.video.handle
        ? `@${msg.video.handle}`
        : msg.video.author || tr('Открыть видео');
      info.appendChild(author);
      if (msg.video.desc || msg.text) {
        const desc = document.createElement('span');
        desc.className = 'chat-video-desc';
        desc.setAttribute('data-i18n-skip', '');
        desc.textContent = msg.video.desc || msg.text;
        info.appendChild(desc);
      }
      card.append(thumb, info);
      card.addEventListener('click', () => {
        if (msg.video.url) api.openUrl(msg.video.url);
      });
      bubble.appendChild(card);
    } else if (msg.kind === 'unsupported') {
      const box = document.createElement('div');
      box.className = 'chat-unsupported';
      const p = document.createElement('span');
      p.textContent = tr('Этот тип сообщений не поддерживается в кастомном чате');
      const webBtn = document.createElement('button');
      webBtn.type = 'button';
      webBtn.className = 'chat-tonal-btn chat-tonal-btn--sm';
      webBtn.textContent = tr('Открыть веб-чат');
      webBtn.addEventListener('click', () => api.switchToWeb());
      box.append(p, webBtn);
      bubble.appendChild(box);
    } else {
      const textVal = msg.text || '';
      copyableText = textVal;
      if (!msg.reply && isEmojiOnlyText(textVal)) {
        bubble.classList.add('is-emoji-only');
      }
      const span = document.createElement('span');
      span.setAttribute('data-i18n-skip', '');
      appendLinkedText(span, textVal);
      bubble.appendChild(span);
    }

    bubbleWrap.appendChild(bubble);

    if (copyableText || (saveableMediaUrl && msg.kind === 'image')) {
      const actions = document.createElement('div');
      actions.className = 'chat-msg-actions';
      if (copyableText) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'chat-msg-act-btn';
        copyBtn.textContent = tr('Копировать');
        copyBtn.addEventListener('click', () => copyToClipboard(copyableText, copyBtn));
        actions.appendChild(copyBtn);
      }
      if (saveableMediaUrl && msg.kind === 'image') {
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'chat-msg-act-btn';
        saveBtn.textContent = tr('Сохранить в стикеры');
        saveBtn.addEventListener('click', () => api.saveStickerUrl(saveableMediaUrl));
        actions.appendChild(saveBtn);
      }
      bubbleWrap.appendChild(actions);
    }

    col.appendChild(bubbleWrap);

    if (Array.isArray(msg.reactions) && msg.reactions.length) {
      const reactRow = document.createElement('div');
      reactRow.className = 'chat-reactions';
      for (const r of msg.reactions) {
        const pill = document.createElement('span');
        pill.className = 'chat-reaction-pill';
        pill.setAttribute('data-i18n-skip', '');
        pill.textContent = r.count > 1 ? `${r.emoji} ${r.count}` : r.emoji;
        reactRow.appendChild(pill);
      }
      col.appendChild(reactRow);
    }

    if (timeText || msg.status === 'sending') {
      const meta = document.createElement('div');
      meta.className = 'chat-msg-meta';
      if (msg.status === 'sending') meta.classList.add('is-sending');
      meta.setAttribute('data-i18n-skip', '');
      meta.textContent =
        msg.status === 'sending' ? `${timeText ? `${timeText} · ` : ''}…` : timeText;
      col.appendChild(meta);
    }

    line.appendChild(col);
    row.appendChild(line);
    return row;
  }

  function renderThread() {
    const snap = state.snapshot;
    const activeId = snap.activeConvId;
    const activeConv = (snap.conversations || []).find((c) => c.id === activeId) || null;
    const header = snap.activeHeader || activeConv || null;
    const hasThread = Boolean(activeId || header);

    el.threadEmpty.hidden = hasThread;
    el.messagesWrap.hidden = !hasThread;
    el.composerBar.hidden = !hasThread;
    el.btnPeerProfile.hidden = !hasThread;
    el.threadStreakPill.hidden = true;
    if (el.threadStreakBanner) el.threadStreakBanner.hidden = true;

    if (!hasThread) {
      const emptySig = `empty:${state.snapshot.status}`;
      if (state.lastThreadSig === emptySig) return;
      state.lastThreadSig = emptySig;
      el.threadPeerName.textContent = tr('Сообщения');
      el.threadPeerHandle.hidden = true;
      el.threadStreakPill.replaceChildren();
      return;
    }

    const title = header?.title || activeConv?.title || 'TikTok';
    const handle = header?.handle || activeConv?.handle || '';
    const avatarUrl = header?.avatarUrl || activeConv?.avatarUrl || '';
    const streak = header?.streak || activeConv?.streak || null;

    // Удаляем оптимистичные сообщения, которые уже пришли из движка
    const engineMessages = Array.isArray(snap.messages) ? snap.messages : [];
    if (state.pendingMessages.length) {
      state.pendingMessages = state.pendingMessages.filter((pm) => {
        if (pm.conversationId !== activeId) return false;
        if (Date.now() - pm.createdAt > 15000) return false;
        return !engineMessages.some(
          (em) => em.isMine && em.kind === 'text' && em.text.trim() === pm.text.trim(),
        );
      });
    }

    const combined = [...engineMessages, ...state.pendingMessages];
    const threadSig = JSON.stringify([activeId, title, handle, avatarUrl, streak, combined]);
    if (threadSig === state.lastThreadSig) return;
    state.lastThreadSig = threadSig;

    el.threadPeerName.textContent = title;
    if (handle) {
      el.threadPeerHandle.hidden = false;
      el.threadPeerHandle.textContent = `@${handle}`;
    } else {
      el.threadPeerHandle.hidden = true;
    }
    makeAvatar(avatarUrl, title, el.threadAvatarImg, el.threadAvatarFallback);

    el.threadStreakPill.replaceChildren();
    const headerStreak = createStreakBadge(streak);
    if (headerStreak) {
      el.threadStreakPill.hidden = false;
      el.threadStreakPill.appendChild(headerStreak);
    }

    if (el.threadStreakBanner && streak && streak.active && streak.atRisk) {
      const hours = Math.max(1, Math.round(streak.hoursLeft || 1));
      el.threadStreakBannerText.textContent = tr(
        'Огонёк под угрозой — осталось {0} ч · напишите сегодня',
        hours,
      );
      el.threadStreakBanner.hidden = false;
    }

    const convChanged = state.lastConvId !== activeId;
    const scroller = el.messages;
    const nearBottom =
      convChanged || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 90;

    el.messagesStream.replaceChildren();
    const frag = document.createDocumentFragment();
    let prevDay = '';
    const peerInfo = { title, avatarUrl };

    for (let i = 0; i < combined.length; i += 1) {
      const msg = combined[i];
      const day = dateDayKey(msg.createdAt);
      if (day && day !== prevDay) {
        prevDay = day;
        const sep = document.createElement('div');
        sep.className = 'chat-date-sep';
        sep.textContent = formatDayLabel(msg.createdAt);
        frag.appendChild(sep);
      }

      const prevSame = i > 0 && canGroupMessages(combined[i - 1], msg);
      const nextSame = i + 1 < combined.length && canGroupMessages(msg, combined[i + 1]);
      let groupPos = '';
      if (prevSame && nextSame) {
        groupPos = 'mid';
      } else if (prevSame) {
        groupPos = 'bot';
      } else if (nextSame) {
        groupPos = 'top';
      }

      const node = buildMessageNode(msg, groupPos, peerInfo);
      if (node) frag.appendChild(node);
    }
    el.messagesStream.appendChild(frag);

    if (nearBottom || combined.length !== state.lastRenderedMsgCount) {
      if (nearBottom) {
        window.requestAnimationFrame(() => {
          scroller.scrollTop = scroller.scrollHeight;
          el.btnScrollBottom.hidden = true;
        });
      }
    }
    state.lastConvId = activeId;
    state.lastRenderedMsgCount = combined.length;
  }

  function insertAtCursor(snippet) {
    if (!snippet) return;
    const input = el.input;
    const start = Number.isInteger(input.selectionStart)
      ? input.selectionStart
      : input.value.length;
    const end = Number.isInteger(input.selectionEnd) ? input.selectionEnd : input.value.length;
    const before = input.value.slice(0, start);
    const after = input.value.slice(end);
    input.value = `${before}${snippet}${after}`;
    const pos = start + snippet.length;
    try {
      input.setSelectionRange(pos, pos);
    } catch {
      /* фокус не обязателен */
    }
    autoResizeInput();
    input.focus();
  }

  function renderStickersPane() {
    const list = Array.isArray(state.snapshot.stickers) ? state.snapshot.stickers : [];
    el.stickersGrid.replaceChildren();
    el.stickersEmpty.hidden = list.length > 0;
    const frag = document.createDocumentFragment();
    for (const st of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-sticker-tile';
      btn.title = st.name || '';
      const img = document.createElement('img');
      img.src = `octo-sticker://thumb/${encodeURIComponent(st.id)}`;
      img.alt = st.name || '';
      btn.appendChild(img);
      btn.addEventListener('click', () => {
        api.sendSticker(st.id);
        setTrayOpen(false);
      });
      frag.appendChild(btn);
    }
    el.stickersGrid.appendChild(frag);
  }

  function ensureEmojiGrid() {
    if (state.emojiGridBuilt || !el.emojiGrid) return;
    state.emojiGridBuilt = true;
    const frag = document.createDocumentFragment();
    for (const emoji of CURATED_EMOJIS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-emoji-btn';
      btn.setAttribute('data-i18n-skip', '');
      btn.textContent = emoji;
      btn.addEventListener('click', () => insertAtCursor(emoji));
      frag.appendChild(btn);
    }
    el.emojiGrid.appendChild(frag);
  }

  function renderRepliesPane() {
    const entries = buildSlashEntries('');
    el.trayRepliesList.replaceChildren();
    el.trayRepliesEmpty.hidden = entries.length > 0;
    const frag = document.createDocumentFragment();
    for (const item of entries) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-reply-tile';
      const alias = document.createElement('span');
      alias.className = 'chat-slash-alias';
      alias.setAttribute('data-i18n-skip', '');
      alias.textContent = item.alias || '/';
      const text = document.createElement('span');
      text.className = 'chat-slash-text';
      text.setAttribute('data-i18n-skip', '');
      text.textContent = item.text || '';
      btn.append(alias, text);
      btn.addEventListener('click', () => {
        setTrayOpen(false);
        applySlashItem(item);
      });
      frag.appendChild(btn);
    }
    el.trayRepliesList.appendChild(frag);
  }

  function renderTrayActiveTab() {
    const tab = state.trayTab;
    for (const btn of el.trayTabs) {
      const active = btn.dataset.trayTab === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    el.trayPaneStickers.hidden = tab !== 'stickers';
    el.trayPaneEmojis.hidden = tab !== 'emojis';
    el.trayPaneReplies.hidden = tab !== 'replies';
    el.btnAddSticker.hidden = tab !== 'stickers';

    if (tab === 'stickers') {
      renderStickersPane();
    } else if (tab === 'emojis') {
      ensureEmojiGrid();
    } else if (tab === 'replies') {
      renderRepliesPane();
    }
  }

  function setTrayOpen(open, tab = state.trayTab) {
    const nextOpen = Boolean(open);
    if (nextOpen && tab) state.trayTab = tab;
    state.trayOpen = nextOpen;
    el.trayDrawer.hidden = !state.trayOpen;
    el.btnToggleStickers.setAttribute(
      'aria-pressed',
      String(state.trayOpen && (state.trayTab === 'stickers' || state.trayTab === 'emojis')),
    );
    el.btnToggleSlash.setAttribute(
      'aria-pressed',
      String(state.slashOpen || (state.trayOpen && state.trayTab === 'replies')),
    );
    if (state.trayOpen) {
      setSlashOpen(false);
      renderTrayActiveTab();
    }
  }

  function buildSlashEntries(filterText = '') {
    const replies = Array.isArray(state.snapshot.replies) ? state.snapshot.replies : [];
    const commands = Array.isArray(state.snapshot.slashCommands)
      ? state.snapshot.slashCommands
      : [];
    const combined = [...replies, ...commands];
    const query = String(filterText || '')
      .trim()
      .toLowerCase();
    if (!query) return combined;
    return combined.filter(
      (item) =>
        (item.alias && item.alias.toLowerCase().includes(query)) ||
        (item.slash && item.slash.toLowerCase().includes(query)) ||
        (item.text && item.text.toLowerCase().includes(query)),
    );
  }

  function renderSlashMenu() {
    el.slashMenu.replaceChildren();
    if (!state.slashItems.length) {
      el.slashMenu.hidden = true;
      return;
    }
    el.slashMenu.hidden = false;
    const frag = document.createDocumentFragment();
    state.slashItems.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-slash-item';
      if (idx === state.slashIndex) btn.classList.add('is-selected');
      const alias = document.createElement('span');
      alias.className = 'chat-slash-alias';
      alias.setAttribute('data-i18n-skip', '');
      alias.textContent = item.alias || '/';
      const text = document.createElement('span');
      text.className = 'chat-slash-text';
      text.setAttribute('data-i18n-skip', '');
      text.textContent = item.text || '';
      btn.append(alias, text);
      btn.addEventListener('click', () => applySlashItem(item));
      frag.appendChild(btn);
    });
    el.slashMenu.appendChild(frag);
  }

  function setSlashOpen(open, filterText = '') {
    state.slashOpen = Boolean(open);
    el.btnToggleSlash.setAttribute(
      'aria-pressed',
      String(state.slashOpen || (state.trayOpen && state.trayTab === 'replies')),
    );
    if (!state.slashOpen) {
      el.slashMenu.hidden = true;
      state.slashItems = [];
      state.slashIndex = 0;
      return;
    }
    if (state.trayOpen) setTrayOpen(false);
    state.slashItems = buildSlashEntries(filterText);
    state.slashIndex = 0;
    renderSlashMenu();
  }

  async function applySlashItem(item) {
    if (!item) return;
    setSlashOpen(false);
    if (item.isPlugin) {
      const raw = el.input.value.trim();
      const args = raw.startsWith('/') ? raw.replace(/^\/\S+\s*/, '') : raw;
      const res = await api.runSlash({
        pluginId: item.pluginId,
        commandId: item.commandId,
        command: item.slash,
        args,
        text: raw,
      });
      if (res && typeof res.text === 'string' && res.text) {
        el.input.value = res.text;
        autoResizeInput();
      }
      el.input.focus();
      return;
    }
    el.input.value = item.text || '';
    autoResizeInput();
    el.input.focus();
  }

  function autoResizeInput() {
    el.input.style.height = 'auto';
    el.input.style.height = `${Math.min(120, Math.max(34, el.input.scrollHeight))}px`;
    const len = el.input.value.length;
    el.btnSend.disabled = !el.input.value.trim();
    if (el.charCount) {
      el.charCount.hidden = len < CHAR_WARN_THRESHOLD;
      if (len >= CHAR_WARN_THRESHOLD) {
        el.charCount.textContent = `${len}/${CHAR_LIMIT}`;
        el.charCount.classList.toggle('is-near-limit', len >= CHAR_LIMIT - 200);
      }
    }
  }

  async function handleSendText() {
    const text = el.input.value.trim();
    if (!text) return;

    if (text.startsWith('/') && Array.isArray(state.snapshot.slashCommands)) {
      const cmdMatch = text.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/);
      if (cmdMatch) {
        const slug = cmdMatch[1].toLowerCase();
        const pluginCmd = state.snapshot.slashCommands.find((c) => c.slash === slug);
        if (pluginCmd) {
          const res = await api.runSlash({
            pluginId: pluginCmd.pluginId,
            commandId: pluginCmd.commandId,
            command: slug,
            args: (cmdMatch[2] || '').trim(),
            text,
          });
          if (res && res.ok) {
            if (typeof res.text === 'string' && res.text) {
              el.input.value = res.text;
              autoResizeInput();
              return;
            }
            el.input.value = '';
            autoResizeInput();
            return;
          }
        }
      }
    }

    el.input.value = '';
    autoResizeInput();
    setSlashOpen(false);

    state.pendingMessages.push({
      id: `pending-${Date.now()}`,
      conversationId: state.snapshot.activeConvId,
      isMine: true,
      createdAt: Date.now(),
      timeLabel: '',
      kind: 'text',
      text,
      status: 'sending',
    });
    renderThread();

    await api.sendText(text);
  }

  function applySnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;
    const prevStatus = state.snapshot.status;
    state.snapshot = snapshot;
    if (snapshot.status === 'loading' && prevStatus !== 'loading') {
      state.loadingSince = Date.now();
    }
    syncLayoutMode();
    renderHeaderControls();
    renderStatusBanner();
    renderConversationList();
    renderThread();
    if (state.trayOpen) renderTrayActiveTab();
  }

  // Event listeners
  el.btnRefresh.addEventListener('click', () => {
    state.loadingSince = Date.now();
    api.refresh();
  });
  if (el.btnStatusRetry) {
    el.btnStatusRetry.addEventListener('click', () => {
      state.loadingSince = Date.now();
      renderStatusBanner();
      api.refresh();
    });
  }
  el.btnSwitchWeb.addEventListener('click', () => api.switchToWeb());
  el.btnStatusOpenWeb.addEventListener('click', () => api.switchToWeb());
  el.btnThreadWeb.addEventListener('click', () => api.switchToWeb());
  el.btnEmptyOpenWeb.addEventListener('click', () => api.switchToWeb());
  el.btnDock.addEventListener('click', () => api.toggleDock());
  el.btnClose.addEventListener('click', () => api.close());
  el.btnThreadClose.addEventListener('click', () => api.close());
  el.btnBack.addEventListener('click', () => {
    state.compactOpenThread = false;
    syncLayoutMode();
  });

  el.btnPeerProfile.addEventListener('click', () => {
    const conv = (state.snapshot.conversations || []).find(
      (c) => c.id === state.snapshot.activeConvId,
    );
    const handle = state.snapshot.activeHeader?.handle || conv?.handle || '';
    if (handle) api.openUrl(`https://www.tiktok.com/@${handle}`);
  });

  el.searchInput.addEventListener('input', () => {
    state.search = el.searchInput.value;
    el.btnClearSearch.hidden = !state.search;
    renderConversationList();
  });

  el.btnClearSearch.addEventListener('click', () => {
    el.searchInput.value = '';
    state.search = '';
    el.btnClearSearch.hidden = true;
    renderConversationList();
    el.searchInput.focus();
  });

  for (const chip of el.filterBtns) {
    chip.addEventListener('click', () => {
      state.filter = chip.dataset.filter || 'all';
      for (const other of el.filterBtns) {
        const active = other === chip;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', String(active));
      }
      renderConversationList();
    });
  }

  for (const tabBtn of el.trayTabs) {
    tabBtn.addEventListener('click', () => {
      state.trayTab = tabBtn.dataset.trayTab || 'stickers';
      renderTrayActiveTab();
    });
  }

  el.btnLoadOlder.addEventListener('click', () => api.loadOlder());

  el.messages.addEventListener('scroll', () => {
    const dist = el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight;
    el.btnScrollBottom.hidden = dist < 120;
  });

  el.btnScrollBottom.addEventListener('click', () => {
    el.messages.scrollTop = el.messages.scrollHeight;
    el.btnScrollBottom.hidden = true;
  });

  el.btnAttachPhoto.addEventListener('click', () => api.pickPhoto());
  el.btnToggleStickers.addEventListener('click', () => {
    const sameOpen = state.trayOpen && (state.trayTab === 'stickers' || state.trayTab === 'emojis');
    setTrayOpen(!sameOpen, 'stickers');
  });
  el.btnAddSticker.addEventListener('click', () => api.addSticker());
  el.btnToggleSlash.addEventListener('click', () => {
    const sameOpen = state.trayOpen && state.trayTab === 'replies';
    setTrayOpen(!sameOpen, 'replies');
  });

  el.input.addEventListener('input', () => {
    autoResizeInput();
    const val = el.input.value;
    if (val.startsWith('/') && !val.includes('\n')) {
      setSlashOpen(true, val.slice(1));
    } else if (state.slashOpen) {
      setSlashOpen(false);
    }
  });

  el.input.addEventListener('keydown', (event) => {
    if (state.slashOpen && state.slashItems.length) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        state.slashIndex = (state.slashIndex + 1) % state.slashItems.length;
        renderSlashMenu();
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        state.slashIndex =
          (state.slashIndex - 1 + state.slashItems.length) % state.slashItems.length;
        renderSlashMenu();
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        applySlashItem(state.slashItems[state.slashIndex]);
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSendText();
    }
  });

  el.btnSend.addEventListener('click', handleSendText);
  el.btnSend.disabled = true;

  el.btnLightboxClose.addEventListener('click', closeLightbox);
  el.lightbox.addEventListener('click', (event) => {
    if (event.target === el.lightbox) closeLightbox();
  });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const k = String(event.key || '').toLowerCase();
      if (k === 'f' || k === 'k') {
        event.preventDefault();
        state.compactOpenThread = false;
        syncLayoutMode();
        el.searchInput.focus();
        el.searchInput.select();
        return;
      }
    }
    if (event.key !== 'Escape') return;
    if (!el.lightbox.hidden) {
      event.preventDefault();
      closeLightbox();
      return;
    }
    if (state.trayOpen) {
      event.preventDefault();
      setTrayOpen(false);
      return;
    }
    if (state.slashOpen) {
      event.preventDefault();
      setSlashOpen(false);
      return;
    }
    if (state.search) {
      event.preventDefault();
      el.searchInput.value = '';
      state.search = '';
      el.btnClearSearch.hidden = true;
      renderConversationList();
      return;
    }
    api.close();
  });

  // Drag & drop image files
  document.addEventListener('dragenter', (event) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    state.dragDepth += 1;
    el.dropOverlay.hidden = false;
  });

  document.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
  });

  document.addEventListener('dragleave', () => {
    if (state.dragDepth > 0) state.dragDepth -= 1;
    if (state.dragDepth === 0) el.dropOverlay.hidden = true;
  });

  document.addEventListener('drop', (event) => {
    state.dragDepth = 0;
    el.dropOverlay.hidden = true;
    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.length) return;
    event.preventDefault();
    for (const file of files) {
      const filePath = api.getFilePath(file);
      if (filePath) api.sendFile(filePath);
    }
  });

  // Paste image from clipboard
  el.input.addEventListener('paste', (event) => {
    const items = Array.from(event.clipboardData?.items || []);
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        const filePath = file ? api.getFilePath(file) : '';
        if (filePath) {
          event.preventDefault();
          api.sendFile(filePath);
          return;
        }
      }
    }
  });

  window.addEventListener('resize', syncLayoutMode);

  api.onSnapshot(applySnapshot);
  api.onInsertText((text) => {
    if (typeof text !== 'string' || !text) return;
    const prev = el.input.value;
    el.input.value = prev ? `${prev}${prev.endsWith(' ') ? '' : ' '}${text}` : text;
    autoResizeInput();
    el.input.focus();
  });

  api.ready().then((initial) => {
    if (initial) applySnapshot(initial);
  });
})();
