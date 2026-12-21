'use strict';

(() => {
  const C = window.__octoChatInt;
  if (!C) return;

  function insertAtCursor(snippet) {
    if (!snippet) return;
    const input = C.el.input;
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
    const all = (Array.isArray(C.state.snapshot.stickers) ? C.state.snapshot.stickers : []).filter(
      (st) => st && st.src,
    );
    const q = C.state.stickerQuery.trim().toLowerCase();
    const list = q
      ? all.filter((st) =>
          String(st.name || '')
            .toLowerCase()
            .includes(q),
        )
      : all;
    C.el.stickersGrid.replaceChildren();
    C.el.stickersEmpty.hidden = list.length > 0;
    C.el.stickersEmpty.textContent = q
      ? 'В вашей коллекции ничего не нашлось'
      : 'Нет сохранённых стикеров — сохраняйте стикеры из чата';
    const frag = document.createDocumentFragment();
    for (const st of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-sticker-tile';
      btn.title = st.name || '';
      const img = document.createElement('img');
      img.src = st.src;
      img.alt = st.name || '';
      btn.appendChild(img);
      btn.addEventListener('click', () => {
        C.api.sendSticker(st.id);
        setTrayOpen(false);
      });
      frag.appendChild(btn);
    }
    C.el.stickersGrid.appendChild(frag);
  }

  function ensureEmojiGrid() {
    if (C.state.emojiGridBuilt || !C.el.emojiGrid) return;
    C.state.emojiGridBuilt = true;
    const frag = document.createDocumentFragment();
    for (const emoji of C.CURATED_EMOJIS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-emoji-btn';
      btn.setAttribute('data-i18n-skip', '');
      btn.textContent = emoji;
      btn.addEventListener('click', () => insertAtCursor(emoji));
      frag.appendChild(btn);
    }
    C.el.emojiGrid.appendChild(frag);
  }

  function renderRepliesPane() {
    const entries = buildSlashEntries('');
    C.el.trayRepliesList.replaceChildren();
    C.el.trayRepliesEmpty.hidden = entries.length > 0;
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
    C.el.trayRepliesList.appendChild(frag);
  }

  function renderTrayActiveTab() {
    const tab = C.state.trayTab;
    for (const btn of C.el.trayTabs) {
      const active = btn.dataset.trayTab === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    C.el.trayPaneStickers.hidden = tab !== 'stickers';
    C.el.trayPaneEmojis.hidden = tab !== 'emojis';
    C.el.trayPaneReplies.hidden = tab !== 'replies';

    if (tab === 'stickers') {
      renderStickersPane();
    } else if (tab === 'emojis') {
      ensureEmojiGrid();
    } else if (tab === 'replies') {
      renderRepliesPane();
    }
  }

  function setTrayOpen(open, tab = C.state.trayTab) {
    const nextOpen = Boolean(open);
    if (nextOpen && tab) C.state.trayTab = tab;
    C.state.trayOpen = nextOpen;
    C.el.trayDrawer.hidden = !C.state.trayOpen;
    C.el.btnToggleStickers.setAttribute(
      'aria-pressed',
      String(C.state.trayOpen && (C.state.trayTab === 'stickers' || C.state.trayTab === 'emojis')),
    );
    C.el.btnToggleSlash?.setAttribute(
      'aria-pressed',
      String(C.state.slashOpen || (C.state.trayOpen && C.state.trayTab === 'replies')),
    );
    if (C.state.trayOpen) {
      setSlashOpen(false);
      renderTrayActiveTab();
    }
  }

  function buildSlashEntries(filterText = '') {
    const replies = Array.isArray(C.state.snapshot.replies) ? C.state.snapshot.replies : [];
    const commands = Array.isArray(C.state.snapshot.slashCommands)
      ? C.state.snapshot.slashCommands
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
    C.el.slashMenu.replaceChildren();
    if (!C.state.slashItems.length) {
      C.el.slashMenu.hidden = true;
      return;
    }
    C.el.slashMenu.hidden = false;
    const frag = document.createDocumentFragment();
    C.state.slashItems.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-slash-item';
      if (idx === C.state.slashIndex) btn.classList.add('is-selected');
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
    C.el.slashMenu.appendChild(frag);
  }

  function setSlashOpen(open, filterText = '') {
    C.state.slashOpen = Boolean(open);
    C.el.btnToggleSlash?.setAttribute(
      'aria-pressed',
      String(C.state.slashOpen || (C.state.trayOpen && C.state.trayTab === 'replies')),
    );
    if (!C.state.slashOpen) {
      C.el.slashMenu.hidden = true;
      C.state.slashItems = [];
      C.state.slashIndex = 0;
      return;
    }
    if (C.state.trayOpen) setTrayOpen(false);
    C.state.slashItems = buildSlashEntries(filterText);
    C.state.slashIndex = 0;
    renderSlashMenu();
  }

  async function applySlashItem(item) {
    if (!item) return;
    setSlashOpen(false);
    if (item.isPlugin) {
      const raw = C.el.input.value.trim();
      const args = raw.startsWith('/') ? raw.replace(/^\/\S+\s*/, '') : raw;
      const res = await C.api.runSlash({
        pluginId: item.pluginId,
        commandId: item.commandId,
        command: item.slash,
        args,
        text: raw,
      });
      if (res && typeof res.text === 'string' && res.text) {
        C.el.input.value = res.text;
        autoResizeInput();
      }
      C.el.input.focus();
      return;
    }
    C.el.input.value = item.text || '';
    autoResizeInput();
    C.el.input.focus();
  }

  function autoResizeInput() {
    C.el.input.style.height = 'auto';
    C.el.input.style.height = `${Math.min(120, Math.max(34, C.el.input.scrollHeight))}px`;
    const len = C.el.input.value.length;
    C.el.btnSend.disabled = !C.el.input.value.trim();
    if (C.el.charCount) {
      C.el.charCount.hidden = len < C.CHAR_WARN_THRESHOLD;
      if (len >= C.CHAR_WARN_THRESHOLD) {
        C.el.charCount.textContent = `${len}/${C.CHAR_LIMIT}`;
        C.el.charCount.classList.toggle('is-near-limit', len >= C.CHAR_LIMIT - 200);
      }
    }
  }

  async function handleSendText() {
    const text = C.el.input.value.trim();
    if (!text) return;

    if (text.startsWith('/') && Array.isArray(C.state.snapshot.slashCommands)) {
      const cmdMatch = text.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/);
      if (cmdMatch) {
        const slug = cmdMatch[1].toLowerCase();
        const pluginCmd = C.state.snapshot.slashCommands.find((c) => c.slash === slug);
        if (pluginCmd) {
          const res = await C.api.runSlash({
            pluginId: pluginCmd.pluginId,
            commandId: pluginCmd.commandId,
            command: slug,
            args: (cmdMatch[2] || '').trim(),
            text,
          });
          if (res && res.ok) {
            if (typeof res.text === 'string' && res.text) {
              C.el.input.value = res.text;
              autoResizeInput();
              return;
            }
            C.el.input.value = '';
            autoResizeInput();
            return;
          }
        }
      }
    }

    C.el.input.value = '';
    autoResizeInput();
    setSlashOpen(false);

    const pendingId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    C.state.pendingMessages.push({
      id: pendingId,
      conversationId: C.state.snapshot.activeConvId,
      isMine: true,
      createdAt: Date.now(),
      timeLabel: '',
      kind: 'text',
      text,
      status: 'sending',
    });
    C.renderThread();

    const res = await C.api.sendText(text);
    if (!res || !res.ok) {
      C.state.pendingMessages = C.state.pendingMessages.filter((pm) => pm.id !== pendingId);
      if (!C.el.input.value.trim()) {
        C.el.input.value = text;
        autoResizeInput();
      }
      C.renderThread();
    }
  }

  function normalizeHandleQuery(raw) {
    const clean = String(raw || '')
      .trim()
      .replace(/^@+/, '');
    return /^[A-Za-z0-9._-]{2,24}$/.test(clean) ? clean : '';
  }

  function newChatErrorText(reason) {
    if (reason === 'login') return C.tr('Войдите в аккаунт TikTok, чтобы пользоваться чатом');
    if (reason === 'captcha') return C.tr('Пройдите проверку безопасности в веб-версии чата');
    if (reason === 'not-found' || reason === 'needs-url') {
      return C.tr('Не удалось открыть диалог. Возможно, пользователь ограничил сообщения.');
    }
    return C.tr('Поиск пользователей сейчас недоступен');
  }

  function renderNewChatPanel() {
    if (!C.el.newChatPanel) return;
    const open = Boolean(C.state.newChatOpen);
    C.el.newChatPanel.hidden = !open;
    C.el.btnNewChat?.setAttribute('aria-pressed', String(open));
    C.el.btnNewChat?.classList.toggle('is-active', open);
    C.el.shell?.classList.toggle('is-new-chat', open);
    if (!open) return;

    const query = String(C.state.newChatQuery || '').trim();
    const handle = normalizeHandleQuery(query);
    if (C.el.btnClearNewChat) C.el.btnClearNewChat.hidden = !query;

    const users = Array.isArray(C.state.newChatUsers) ? C.state.newChatUsers : [];
    const results = C.el.newChatResults;
    if (results) {
      results.replaceChildren();
      const frag = document.createDocumentFragment();
      for (const user of users) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chat-new-item';
        btn.setAttribute('role', 'listitem');

        const avatar = document.createElement('span');
        avatar.className = 'chat-avatar';
        const img = document.createElement('img');
        img.alt = '';
        const fallback = document.createElement('span');
        fallback.className = 'chat-avatar-fallback';
        fallback.setAttribute('data-i18n-skip', '');
        avatar.append(img, fallback);
        const title = user.nickname || (user.handle ? `@${user.handle}` : 'TikTok');
        C.makeAvatar(user.avatarUrl || '', title, img, fallback);

        const body = document.createElement('span');
        body.className = 'chat-new-item-body';
        const name = document.createElement('span');
        name.className = 'chat-new-item-name';
        name.setAttribute('data-i18n-skip', '');
        name.textContent = title;
        body.appendChild(name);
        if (user.handle) {
          const sub = document.createElement('span');
          sub.className = 'chat-new-item-handle';
          sub.setAttribute('data-i18n-skip', '');
          sub.textContent = `@${user.handle}`;
          body.appendChild(sub);
        }

        const pill = document.createElement('span');
        pill.className = 'chat-new-item-pill';
        if (user.hasConversation) pill.classList.add('is-existing');
        pill.textContent = C.tr(user.hasConversation ? 'Открыть' : 'Начать');

        btn.append(avatar, body, pill);
        btn.addEventListener('click', () => startNewChatWithUser(user));
        frag.appendChild(btn);
      }
      results.appendChild(frag);
    }

    const status = C.el.newChatStatus;
    if (status) {
      let text = '';
      if (C.state.newChatLoading) {
        text = C.tr('Поиск пользователей…');
      } else if (C.state.newChatError) {
        text = newChatErrorText(C.state.newChatError);
      } else if (!users.length && query) {
        text = C.tr('Пользователи не найдены');
      } else if (!users.length) {
        text = C.tr('Введите @username или имя пользователя');
      }
      status.hidden = !text;
      status.textContent = text;
    }

    const hasExactHandle =
      Boolean(handle) &&
      users.some((u) => String(u.handle || '').toLowerCase() === handle.toLowerCase());
    if (C.el.newChatDirectActions) {
      C.el.newChatDirectActions.hidden = !handle || hasExactHandle;
      if (handle && !hasExactHandle) {
        if (C.el.btnNewChatByHandleText) {
          C.el.btnNewChatByHandleText.textContent = C.tr('Начать чат с @{0}', handle);
        }
        if (C.el.btnNewChatOpenProfileText) {
          C.el.btnNewChatOpenProfileText.textContent = C.tr('Открыть профиль @{0}', handle);
        }
      }
    }
  }

  function runNewChatSearch(immediate = false) {
    clearTimeout(C.state.newChatSearchTimer);
    if (!C.state.newChatOpen || typeof C.api.searchNewChatUsers !== 'function') return;
    const query = String(C.state.newChatQuery || '').trim();
    const run = () => {
      const seq = ++C.state.newChatSeq;
      C.state.newChatLoading = true;
      C.state.newChatError = '';
      renderNewChatPanel();
      Promise.resolve(C.api.searchNewChatUsers(query))
        .then((res) => {
          if (seq !== C.state.newChatSeq || !C.state.newChatOpen) return;
          C.state.newChatLoading = false;
          if (!res || !res.ok) {
            C.state.newChatUsers = [];
            C.state.newChatError = res?.reason || 'error';
          } else {
            C.state.newChatUsers = Array.isArray(res.users) ? res.users : [];
            C.state.newChatError = '';
          }
          renderNewChatPanel();
        })
        .catch(() => {
          if (seq !== C.state.newChatSeq || !C.state.newChatOpen) return;
          C.state.newChatLoading = false;
          C.state.newChatUsers = [];
          C.state.newChatError = 'error';
          renderNewChatPanel();
        });
    };
    if (immediate) run();
    else C.state.newChatSearchTimer = setTimeout(run, 260);
  }

  function openNewChat() {
    if (!C.el.newChatPanel) return;
    if (C.state.newChatOpen) {
      C.el.newChatInput?.focus();
      return;
    }
    C.state.compactOpenThread = false;
    C.state.newChatOpen = true;
    C.state.newChatError = '';
    C.syncLayoutMode();
    renderNewChatPanel();
    C.el.newChatInput?.focus();
    runNewChatSearch(true);
  }

  function closeNewChat(syncBridge = true) {
    if (!C.state.newChatOpen) return;
    clearTimeout(C.state.newChatSearchTimer);
    C.state.newChatSeq += 1;
    C.state.newChatOpen = false;
    C.state.newChatLoading = false;
    C.state.newChatError = '';
    renderNewChatPanel();
    C.state.lastConvSig = '';
    C.renderStatusBanner();
    C.renderConversationList();
    if (syncBridge && typeof C.api.closeNewChat === 'function') {
      C.api.closeNewChat().catch?.(() => {});
    }
  }

  async function startNewChatWithUser(user) {
    if (!user || typeof C.api.startNewChat !== 'function') return;
    C.state.newChatLoading = true;
    C.state.newChatError = '';
    renderNewChatPanel();
    try {
      const res = await C.api.startNewChat({
        uid: user.uid || '',
        handle: user.handle || '',
        nickname: user.nickname || '',
        conversationId: user.conversationId || '',
        domIndex: Number.isInteger(user.domIndex) ? user.domIndex : -1,
      });
      C.state.newChatLoading = false;
      if (res && res.ok) {
        C.state.compactOpenThread = true;
        closeNewChat(false);
        C.syncLayoutMode();
        C.renderThread();
        return;
      }
      C.state.newChatError = res?.reason || 'not-found';
      renderNewChatPanel();
    } catch {
      C.state.newChatLoading = false;
      C.state.newChatError = 'error';
      renderNewChatPanel();
    }
  }

  function applySnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;
    const prevStatus = C.state.snapshot.status;
    C.state.snapshot = snapshot;
    if (snapshot.status === 'loading' && prevStatus !== 'loading') {
      C.state.loadingSince = Date.now();
    }
    const pendingKey = snapshot.pendingNewChat
      ? `${snapshot.pendingNewChat.uid || ''}:${snapshot.pendingNewChat.handle || ''}`
      : '';
    if (pendingKey && pendingKey !== C.state.lastPendingNewChatKey) {
      C.state.compactOpenThread = true;
      if (C.state.newChatOpen) closeNewChat(false);
    }
    C.state.lastPendingNewChatKey = pendingKey;
    C.syncLayoutMode();
    C.renderHeaderControls();
    C.renderStatusBanner();
    C.renderConversationList();
    C.renderThread();
    if (C.state.trayOpen) renderTrayActiveTab();
  }

  // Event listeners

  C.el.btnRefresh.addEventListener('click', () => {
    C.state.loadingSince = Date.now();
    C.api.refresh();
  });

  C.el.btnNewChat?.addEventListener('click', () => {
    if (C.state.newChatOpen) closeNewChat(true);
    else openNewChat();
  });

  C.el.btnEmptyNewChat?.addEventListener('click', () => {
    openNewChat();
  });

  C.el.btnCloseNewChat?.addEventListener('click', () => {
    closeNewChat(true);
  });

  C.el.newChatInput?.addEventListener('input', () => {
    C.state.newChatQuery = C.el.newChatInput.value;
    renderNewChatPanel();
    runNewChatSearch(false);
  });

  C.el.newChatInput?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    const first = C.state.newChatUsers[0];
    if (first) {
      event.preventDefault();
      startNewChatWithUser(first);
      return;
    }
    const handle = normalizeHandleQuery(C.state.newChatQuery);
    if (handle) {
      event.preventDefault();
      startNewChatWithUser({ handle, nickname: `@${handle}` });
    }
  });

  C.el.btnClearNewChat?.addEventListener('click', () => {
    if (C.el.newChatInput) C.el.newChatInput.value = '';
    C.state.newChatQuery = '';
    renderNewChatPanel();
    runNewChatSearch(true);
    C.el.newChatInput?.focus();
  });

  C.el.btnNewChatByHandle?.addEventListener('click', () => {
    const handle = normalizeHandleQuery(C.state.newChatQuery);
    if (handle) startNewChatWithUser({ handle, nickname: `@${handle}` });
  });

  C.el.btnNewChatOpenProfile?.addEventListener('click', () => {
    const handle = normalizeHandleQuery(C.state.newChatQuery);
    if (!handle) return;
    closeNewChat(true);
    C.api.openUrl(`https://www.tiktok.com/@${handle}`);
  });

  if (C.el.btnStatusRetry) {
    C.el.btnStatusRetry.addEventListener('click', () => {
      C.state.loadingSince = Date.now();
      C.renderStatusBanner();
      C.api.refresh();
    });
  }

  C.el.btnDock.addEventListener('click', () => C.api.toggleDock());

  if (C.el.edgeResize) {
    let edgeDrag = null;
    C.el.edgeResize.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      const startWidth = C.el.shell.getBoundingClientRect().width;
      edgeDrag = { startX: event.clientX, startWidth, width: Math.round(startWidth), timer: null };
      C.el.edgeResize.classList.add('is-dragging');
      try {
        C.el.edgeResize.setPointerCapture(event.pointerId);
      } catch {}
      C.api.resizeStart?.({ startWidth });
    });
    C.el.edgeResize.addEventListener('dblclick', () => {
      C.api.resizeEnd?.({ width: 420 });
    });
    window.addEventListener('pointermove', (event) => {
      if (!edgeDrag) return;
      edgeDrag.width = Math.round(
        Math.min(980, Math.max(300, edgeDrag.startWidth + (event.clientX - edgeDrag.startX))),
      );
      clearTimeout(edgeDrag.timer);
      edgeDrag.timer = setTimeout(() => C.api.resizeTo?.({ width: edgeDrag.width }), 40);
    });
    const endEdgeDrag = () => {
      if (!edgeDrag) return;
      clearTimeout(edgeDrag.timer);
      C.el.edgeResize.classList.remove('is-dragging');
      C.api.resizeEnd?.({ width: edgeDrag.width });
      edgeDrag = null;
    };
    window.addEventListener('pointerup', endEdgeDrag);
    window.addEventListener('pointercancel', endEdgeDrag);
  }

  C.el.btnClose.addEventListener('click', () => C.api.close());

  C.el.btnThreadClose.addEventListener('click', () => C.api.close());

  C.el.btnBack.addEventListener('click', () => {
    C.state.compactOpenThread = false;
    C.syncLayoutMode();
  });

  C.el.btnPeerProfile.addEventListener('click', () => {
    const conv = (C.state.snapshot.conversations || []).find(
      (c) => c.id === C.state.snapshot.activeConvId,
    );
    const handle =
      C.state.snapshot.activeHeader?.handle ||
      conv?.handle ||
      C.state.snapshot.pendingNewChat?.handle ||
      '';
    if (handle) C.api.openUrl(`https://www.tiktok.com/@${handle}`);
  });

  C.el.searchInput.addEventListener('input', () => {
    C.state.search = C.el.searchInput.value;
    C.el.btnClearSearch.hidden = !C.state.search;
    C.renderConversationList();
  });

  C.el.btnClearSearch.addEventListener('click', () => {
    C.el.searchInput.value = '';
    C.state.search = '';
    C.el.btnClearSearch.hidden = true;
    C.renderConversationList();
    C.el.searchInput.focus();
  });

  for (const chip of C.el.filterBtns) {
    chip.addEventListener('click', () => {
      C.state.filter = chip.dataset.filter || 'all';
      for (const other of C.el.filterBtns) {
        const active = other === chip;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-selected', String(active));
      }
      C.renderConversationList();
    });
  }

  for (const tabBtn of C.el.trayTabs) {
    tabBtn.addEventListener('click', () => {
      C.state.trayTab = tabBtn.dataset.trayTab || 'stickers';
      renderTrayActiveTab();
    });
  }

  C.el.btnLoadOlder.addEventListener('click', () => C.api.loadOlder());

  C.el.messages.addEventListener('scroll', () => {
    const dist = C.el.messages.scrollHeight - C.el.messages.scrollTop - C.el.messages.clientHeight;
    C.el.btnScrollBottom.hidden = dist < 120;
  });

  C.el.btnScrollBottom.addEventListener('click', () => {
    C.el.messages.scrollTop = C.el.messages.scrollHeight;
    C.el.btnScrollBottom.hidden = true;
  });

  C.el.btnToggleStickers.addEventListener('click', () => {
    const sameOpen =
      C.state.trayOpen && (C.state.trayTab === 'stickers' || C.state.trayTab === 'emojis');
    setTrayOpen(!sameOpen, 'stickers');
  });

  C.el.stickerSearch?.addEventListener('input', () => {
    const q = C.el.stickerSearch.value.trim();
    if (q === C.state.stickerQuery) return;
    C.state.stickerQuery = q;
    renderStickersPane();
  });

  C.el.input.addEventListener('input', () => {
    autoResizeInput();
    const val = C.el.input.value;
    if (val.startsWith('/') && !val.includes('\n')) {
      setSlashOpen(true, val.slice(1));
    } else if (C.state.slashOpen) {
      setSlashOpen(false);
    }
  });

  C.el.input.addEventListener('keydown', (event) => {
    if (C.state.slashOpen && C.state.slashItems.length) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        C.state.slashIndex = (C.state.slashIndex + 1) % C.state.slashItems.length;
        renderSlashMenu();
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        C.state.slashIndex =
          (C.state.slashIndex - 1 + C.state.slashItems.length) % C.state.slashItems.length;
        renderSlashMenu();
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        applySlashItem(C.state.slashItems[C.state.slashIndex]);
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSendText();
    }
  });

  C.el.btnSend.addEventListener('click', handleSendText);

  C.el.btnSend.disabled = true;

  C.el.btnLightboxClose.addEventListener('click', C.closeLightbox);

  C.el.lightbox.addEventListener('click', (event) => {
    if (event.target === C.el.lightbox) C.closeLightbox();
  });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const k = String(event.key || '').toLowerCase();
      if (k === 'f' || k === 'k') {
        event.preventDefault();
        C.state.compactOpenThread = false;
        C.syncLayoutMode();
        const targetInput = C.state.newChatOpen ? C.el.newChatInput : C.el.searchInput;
        targetInput?.focus();
        targetInput?.select();
        return;
      }
    }
    if (event.key !== 'Escape') return;
    if (!C.el.lightbox.hidden) {
      event.preventDefault();
      C.closeLightbox();
      return;
    }
    if (C.state.newChatOpen) {
      event.preventDefault();
      closeNewChat(true);
      return;
    }
    if (C.state.trayOpen) {
      event.preventDefault();
      setTrayOpen(false);
      return;
    }
    if (C.state.slashOpen) {
      event.preventDefault();
      setSlashOpen(false);
      return;
    }
    if (C.state.search) {
      event.preventDefault();
      C.el.searchInput.value = '';
      C.state.search = '';
      C.el.btnClearSearch.hidden = true;
      C.renderConversationList();
      return;
    }
    C.api.close();
  });

  window.addEventListener('resize', C.syncLayoutMode);

  C.api.onSnapshot(applySnapshot);

  C.api.onInsertText((text) => {
    if (typeof text !== 'string' || !text) return;
    const prev = C.el.input.value;
    C.el.input.value = prev ? `${prev}${prev.endsWith(' ') ? '' : ' '}${text}` : text;
    autoResizeInput();
    C.el.input.focus();
  });

  C.api.ready().then((initial) => {
    if (initial) applySnapshot(initial);
  });

  delete window.__octoChatInt;
})();
