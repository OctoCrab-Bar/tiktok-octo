'use strict';

(() => {
  const C = window.__octoChatInt;
  if (!C) return;

  function renderHeaderControls() {
    const snap = C.state.snapshot;
    const unread = Number(snap.unreadTotal) || 0;
    C.el.unreadTotal.hidden = unread <= 0;
    C.el.unreadTotal.textContent = unread > 99 ? '99+' : String(unread);

    const dockOn = snap.dock !== false;
    // Полный Octo-чат: дока нет, вместо него кнопка закрытия (см. .is-full в CSS).
    C.el.btnDock.hidden = Boolean(snap.full);
    C.el.shell.classList.toggle('is-full', Boolean(snap.full));
    C.el.btnDock.setAttribute('aria-pressed', String(dockOn));
    const dockTitle = C.tr(dockOn ? 'Чат поджимает ленту' : 'Чат поверх ленты');
    C.el.btnDock.title = dockTitle;
    C.el.btnDock.setAttribute('aria-label', dockTitle);

    const convs = Array.isArray(snap.conversations) ? snap.conversations : [];
    const streakConvs = convs.filter(
      (c) => c.streak && (c.streak.active || c.streak.restorableBefore > Date.now()),
    );
    C.el.streakFilterCount.hidden = streakConvs.length <= 0;
    C.el.streakFilterCount.textContent = String(streakConvs.length);

    const hasRisk =
      Number(snap.streaks?.atRiskCount) > 0 || streakConvs.some((c) => c.streak?.atRisk);
    if (C.el.streakRiskDot) C.el.streakRiskDot.hidden = !hasRisk;
  }

  function clearLoadingBannerTimer() {
    if (C.state.loadingBannerTimer) {
      clearTimeout(C.state.loadingBannerTimer);
      C.state.loadingBannerTimer = null;
    }
  }

  function renderStatusBanner() {
    const st = C.state.snapshot.status;
    const convCount = Array.isArray(C.state.snapshot.conversations)
      ? C.state.snapshot.conversations.length
      : 0;
    const isInitialLoading = st === 'loading' && convCount === 0;
    const isSyncing = Boolean(C.state.snapshot.syncing) && convCount > 0;

    if (C.el.syncBar) {
      C.el.syncBar.hidden = !isSyncing;
    }

    if (C.el.skeletonList) {
      C.el.skeletonList.hidden = !isInitialLoading;
      if (isInitialLoading) C.attachChatLoadingRing(C.el.skeletonList);
    }

    if (st === 'login') {
      clearLoadingBannerTimer();
      C.el.statusBanner.hidden = false;
      C.el.statusText.textContent = C.tr('Войдите в аккаунт TikTok, чтобы пользоваться чатом');
    } else if (st === 'captcha') {
      clearLoadingBannerTimer();
      C.el.statusBanner.hidden = false;
      C.el.statusText.textContent = C.tr('Пройдите проверку безопасности в веб-версии чата');
    } else if (isInitialLoading) {
      const elapsed = Date.now() - C.state.loadingSince;
      if (elapsed >= C.LOADING_BANNER_DELAY_MS) {
        clearLoadingBannerTimer();
        C.el.statusBanner.hidden = false;
        C.el.statusText.textContent = C.tr('Подключение к чату TikTok…');
      } else {
        C.el.statusBanner.hidden = true;
        if (!C.state.loadingBannerTimer) {
          C.state.loadingBannerTimer = setTimeout(() => {
            C.state.loadingBannerTimer = null;
            C.renderStatusBanner();
          }, C.LOADING_BANNER_DELAY_MS - elapsed);
        }
      }
    } else {
      clearLoadingBannerTimer();
      C.el.statusBanner.hidden = true;
    }
  }

  function filteredConversations() {
    const list = Array.isArray(C.state.snapshot.conversations)
      ? C.state.snapshot.conversations
      : [];
    const query = C.state.search.trim().toLowerCase();
    return list.filter((conv) => {
      if (C.state.filter === 'unread' && !(Number(conv.unreadCount) > 0)) return false;
      if (
        C.state.filter === 'streaks' &&
        (!conv.streak || (!conv.streak.active && !(conv.streak.restorableBefore > Date.now())))
      ) {
        return false;
      }
      if (query) {
        const hay =
          `${conv.title || ''} ${conv.handle || ''} ${C.formatSnippet(conv.lastText)}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  function renderConversationList() {
    const activeId = C.state.snapshot.activeConvId;
    const convSig = JSON.stringify([
      activeId,
      C.state.snapshot.status,
      C.state.filter,
      C.state.search,
      C.state.snapshot.conversations || [],
    ]);
    if (convSig === C.state.lastConvSig) return;
    C.state.lastConvSig = convSig;

    const items = filteredConversations();
    const isInitialLoading =
      C.state.snapshot.status === 'loading' && !(C.state.snapshot.conversations || []).length;

    C.el.list.replaceChildren();
    C.el.list.hidden = isInitialLoading;

    if (isInitialLoading) {
      C.el.listEmpty.hidden = true;
      return;
    }

    if (!items.length) {
      C.el.listEmpty.hidden = false;
      if (C.state.filter === 'streaks') {
        C.el.listEmpty.textContent = C.tr('Диалогов с огоньками пока нет');
      } else if (C.state.filter === 'unread') {
        C.el.listEmpty.textContent = C.tr('Непрочитанных диалогов нет');
      } else {
        C.el.listEmpty.textContent = C.tr('Переписки не найдены');
      }
      return;
    }
    C.el.listEmpty.hidden = true;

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
      C.makeAvatar(conv.avatarUrl, conv.title, img, fallback);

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

      const badge = C.createStreakBadge(conv.streak);
      if (badge) nameWrap.appendChild(badge);

      const timeWrap = document.createElement('span');
      timeWrap.className = 'chat-conv-time-wrap';

      if (conv.isPinned) {
        const pin = document.createElement('span');
        pin.className = 'chat-conv-flag';
        pin.title = C.tr('Закреплён');
        pin.appendChild(C.createSvgIcon(['M12 3l5 5-4 4v3l-2-2-4 4-1-1 4-4-2-2h3l4-4-3-3']));
        timeWrap.appendChild(pin);
      }
      if (conv.isMuted) {
        const muted = document.createElement('span');
        muted.className = 'chat-conv-flag';
        muted.title = C.tr('Без звука');
        muted.appendChild(C.createSvgIcon(['M4 8.5h3l4-3.5v10l-4-3.5H4v-3Z', 'm14 8 3 4m0-4-3 4']));
        timeWrap.appendChild(muted);
      }

      const time = document.createElement('span');
      time.className = 'chat-conv-time';
      time.setAttribute('data-i18n-skip', '');
      time.textContent = C.formatConvTime(conv.lastTime, conv.timeLabel);
      timeWrap.appendChild(time);

      top.append(nameWrap, timeWrap);

      const bottom = document.createElement('span');
      bottom.className = 'chat-conv-bottom';

      const snippet = document.createElement('span');
      snippet.className = 'chat-conv-snippet';
      snippet.setAttribute('data-i18n-skip', '');
      snippet.textContent = C.formatSnippet(conv.lastText);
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
        C.state.compactOpenThread = true;
        C.syncLayoutMode();
        C.state.pendingConvId = conv.id;
        C.state.pendingSince = Date.now();
        C.renderThread();
        Promise.resolve(
          C.api.selectConversation({
            id: conv.id,
            domIndex: conv.domIndex,
            title: conv.title,
          }),
        )
          .then((res) => {
            if (!res?.ok && !C.state.snapshot.activeConvId && !C.state.snapshot.activeHeader) {
              C.state.compactOpenThread = false;
              C.state.pendingConvId = '';
              C.syncLayoutMode();
            }
          })
          .catch(() => {
            C.state.pendingConvId = '';
          });
      });

      frag.appendChild(btn);
    }
    C.el.list.appendChild(frag);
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
        C.api.openUrl(rawUrl);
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
    C.el.lightboxImg.src = src;
    C.el.lightbox.hidden = false;
  }

  function closeLightbox() {
    C.el.lightbox.hidden = true;
    C.el.lightboxImg.removeAttribute('src');
  }

  function canGroupMessages(a, b) {
    if (!a || !b) return false;
    if (a.kind === 'system' || b.kind === 'system') return false;
    if (Boolean(a.isMine) !== Boolean(b.isMine)) return false;
    if (a.sender && b.sender && a.sender !== b.sender) return false;
    if (a.createdAt && b.createdAt) {
      if (C.dateDayKey(a.createdAt) !== C.dateDayKey(b.createdAt)) return false;
      if (Math.abs(b.createdAt - a.createdAt) > C.GROUP_WINDOW_MS) return false;
    }
    return true;
  }

  function copyToClipboard(text, btn) {
    const clean = String(text || '');
    if (!clean) return;
    const markCopied = () => {
      if (!btn) return;
      const prev = btn.textContent;
      btn.textContent = C.tr('Скопировано');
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
        C.makeAvatar(peerInfo?.avatarUrl || '', peerInfo?.title || 'T', img, fallback);
      }
      line.appendChild(ava);
    }

    const col = document.createElement('div');
    col.className = 'chat-msg-col';

    const bubbleWrap = document.createElement('div');
    bubbleWrap.className = 'chat-msg-bubble-wrap';

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    const timeText = C.formatTime(msg.createdAt, msg.timeLabel);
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
      rt.textContent = C.formatSnippet(msg.reply.text) || C.tr('Ответ на сообщение');
      quote.appendChild(rt);
      bubble.appendChild(quote);
    }

    let copyableText = '';
    let saveableMediaUrl = '';

    if (msg.kind === 'recalled') {
      bubble.classList.add('is-recalled');
      bubble.textContent = C.tr('Сообщение отозвано');
    } else if (msg.kind === 'sticker' && msg.mediaUrl) {
      bubble.classList.add('is-sticker');
      saveableMediaUrl = msg.mediaUrl;
      const wrap = document.createElement('div');
      wrap.className = 'chat-sticker-wrap';
      const img = document.createElement('img');
      img.className = 'chat-sticker-img';
      img.src = C.mediaSrc(msg.mediaUrl);
      img.alt = 'sticker';
      img.addEventListener('click', () => openLightbox(img.src));
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'chat-sticker-save';
      saveBtn.textContent = C.tr('Сохранить в стикеры');
      saveBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        C.api.saveStickerUrl(msg.mediaUrl);
      });
      wrap.append(img, saveBtn);
      bubble.appendChild(wrap);
    } else if (msg.kind === 'image' && msg.mediaUrl) {
      saveableMediaUrl = msg.mediaUrl;
      const img = document.createElement('img');
      img.className = 'chat-photo-img';
      img.src = C.mediaSrc(msg.mediaUrl);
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
        img.src = C.mediaSrc(msg.video.coverUrl);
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
        : msg.video.author || C.tr('Открыть видео');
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
        if (msg.video.url) C.api.openUrl(msg.video.url);
      });
      bubble.appendChild(card);
    } else if (msg.kind === 'unsupported') {
      const box = document.createElement('div');
      box.className = 'chat-unsupported';
      const p = document.createElement('span');
      p.textContent = C.tr('Этот тип сообщений не поддерживается в кастомном чате');
      box.append(p);
      bubble.appendChild(box);
    } else {
      const textVal = msg.text || '';
      copyableText = textVal;
      if (!msg.reply && C.isEmojiOnlyText(textVal)) {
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
        copyBtn.textContent = C.tr('Копировать');
        copyBtn.addEventListener('click', () => copyToClipboard(copyableText, copyBtn));
        actions.appendChild(copyBtn);
      }
      if (saveableMediaUrl && msg.kind === 'image') {
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'chat-msg-act-btn';
        saveBtn.textContent = C.tr('Сохранить в стикеры');
        saveBtn.addEventListener('click', () => C.api.saveStickerUrl(saveableMediaUrl));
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
    const snap = C.state.snapshot;
    const activeId = snap.activeConvId;
    const activeConv = (snap.conversations || []).find((c) => c.id === activeId) || null;
    const header = snap.activeHeader || activeConv || null;
    const pendingNew = snap.pendingNewChat || null;
    const hasThread = Boolean(activeId || header);

    if (pendingNew && !hasThread) {
      const pTitle =
        pendingNew.nickname || (pendingNew.handle ? `@${pendingNew.handle}` : 'TikTok');
      const pendingNewKey = `new:${pendingNew.uid || ''}:${pendingNew.handle || ''}:${pTitle}`;
      C.el.threadEmpty.hidden = true;
      C.el.messagesWrap.hidden = false;
      C.el.composerBar.hidden = true;
      C.el.btnPeerProfile.hidden = !pendingNew.handle;
      C.el.threadPeerName.textContent = pTitle;
      if (pendingNew.handle) {
        C.el.threadPeerHandle.hidden = false;
        C.el.threadPeerHandle.textContent = `@${pendingNew.handle}`;
      } else {
        C.el.threadPeerHandle.hidden = true;
      }
      C.makeAvatar(
        pendingNew.avatarUrl || '',
        pTitle,
        C.el.threadAvatarImg,
        C.el.threadAvatarFallback,
      );
      C.el.threadStreakPill.hidden = true;
      C.el.threadStreakPill.replaceChildren();
      if (C.el.threadStreakBanner) C.el.threadStreakBanner.hidden = true;
      if (C.state.lastThreadSig !== pendingNewKey) {
        C.state.lastThreadSig = pendingNewKey;
        const loading = document.createElement('div');
        loading.className = 'chat-thread-loading';
        const ringHtml =
          '<div class="loading-screen" aria-hidden="true"><div class="loading-stage"><div class="loading-halo"></div><div class="loading-ring"></div><img class="loading-logo" src="assets/octo-logo-mark.png" alt="" width="60" height="60" draggable="false"></div></div>';
        loading.innerHTML = ringHtml;
        const label = document.createElement('span');
        label.textContent = C.tr('Открываем чат…');
        loading.appendChild(label);
        C.el.messagesStream.replaceChildren(loading);
        C.attachChatLoadingRing(loading);
      }
      return;
    }

    C.el.threadEmpty.hidden = hasThread;
    C.el.messagesWrap.hidden = !hasThread;
    C.el.composerBar.hidden = !hasThread;
    C.el.btnPeerProfile.hidden = !hasThread;

    if (
      C.state.pendingConvId &&
      C.state.pendingConvId !== activeId &&
      Date.now() - (C.state.pendingSince || 0) < 6000
    ) {
      const pendingConv =
        (snap.conversations || []).find((c) => c.id === C.state.pendingConvId) || null;
      C.el.threadEmpty.hidden = true;
      C.el.messagesWrap.hidden = false;
      C.el.composerBar.hidden = true;
      C.el.btnPeerProfile.hidden = !pendingConv;
      if (pendingConv) {
        const pTitle = pendingConv.title || pendingConv.handle || 'TikTok';
        C.el.threadPeerName.textContent = pTitle;
        if (pendingConv.handle) {
          C.el.threadPeerHandle.hidden = false;
          C.el.threadPeerHandle.textContent = `@${pendingConv.handle}`;
        } else {
          C.el.threadPeerHandle.hidden = true;
        }
        C.makeAvatar(
          pendingConv.avatarUrl || '',
          pTitle,
          C.el.threadAvatarImg,
          C.el.threadAvatarFallback,
        );
        C.el.threadStreakPill.replaceChildren();
        const pBadge = C.createStreakBadge(pendingConv.streak);
        if (pBadge) {
          C.el.threadStreakPill.appendChild(pBadge);
          C.el.threadStreakPill.hidden = false;
        } else {
          C.el.threadStreakPill.hidden = true;
        }
      }
      const pendingSig = `pending:${C.state.pendingConvId}`;
      if (C.state.lastThreadSig !== pendingSig) {
        C.state.lastThreadSig = pendingSig;
        const loading = document.createElement('div');
        loading.className = 'chat-thread-loading';
        loading.innerHTML =
          '<div class="loading-screen" aria-hidden="true"><div class="loading-stage"><div class="loading-halo"></div><div class="loading-ring"></div><img class="loading-logo" src="assets/octo-logo-mark.png" alt="" width="60" height="60" draggable="false"></div></div><span>Загрузка…</span>';
        C.el.messagesStream.replaceChildren(loading);
        C.attachChatLoadingRing(loading);
      }
      return;
    }
    if (
      C.state.pendingConvId &&
      (activeId === C.state.pendingConvId || Date.now() - (C.state.pendingSince || 0) >= 6000)
    ) {
      C.state.pendingConvId = '';
      C.state.pendingSince = 0;
    }

    if (!hasThread) {
      C.el.threadStreakPill.hidden = true;
      if (C.el.threadStreakBanner) C.el.threadStreakBanner.hidden = true;
      const emptySig = `empty:${C.state.snapshot.status}`;
      if (C.state.lastThreadSig === emptySig) return;
      C.state.lastThreadSig = emptySig;
      C.el.threadPeerName.textContent = C.tr('Сообщения');
      C.el.threadPeerHandle.hidden = true;
      C.el.threadStreakPill.replaceChildren();
      return;
    }

    const title = header?.title || activeConv?.title || 'TikTok';
    const handle = header?.handle || activeConv?.handle || '';
    const avatarUrl = header?.avatarUrl || activeConv?.avatarUrl || '';
    const streak = header?.streak || activeConv?.streak || null;

    // Удаляем оптимистичные сообщения, которые уже пришли из движка
    const engineMessages = Array.isArray(snap.messages) ? snap.messages : [];
    if (C.state.pendingMessages.length) {
      C.state.pendingMessages = C.state.pendingMessages.filter((pm) => {
        if (pm.conversationId !== activeId && !(activeId && !pm.conversationId)) return false;
        if (Date.now() - pm.createdAt > 15000) return false;
        return !engineMessages.some(
          (em) => em.isMine && em.kind === 'text' && em.text.trim() === pm.text.trim(),
        );
      });
    }

    const combined = [...engineMessages, ...C.state.pendingMessages];
    const threadSig = JSON.stringify([activeId, title, handle, avatarUrl, streak, combined]);
    if (threadSig === C.state.lastThreadSig) return;
    C.state.lastThreadSig = threadSig;

    C.el.threadPeerName.textContent = title;
    if (handle) {
      C.el.threadPeerHandle.hidden = false;
      C.el.threadPeerHandle.textContent = `@${handle}`;
    } else {
      C.el.threadPeerHandle.hidden = true;
    }
    C.makeAvatar(avatarUrl, title, C.el.threadAvatarImg, C.el.threadAvatarFallback);

    C.el.threadStreakPill.hidden = true;
    C.el.threadStreakPill.replaceChildren();
    const headerStreak = C.createStreakBadge(streak);
    if (headerStreak) {
      C.el.threadStreakPill.hidden = false;
      C.el.threadStreakPill.appendChild(headerStreak);
    }

    if (C.el.threadStreakBanner) C.el.threadStreakBanner.hidden = true;
    if (C.el.threadStreakBanner && streak && streak.active && streak.atRisk) {
      const hours = Math.max(1, Math.round(streak.hoursLeft || 1));
      C.el.threadStreakBannerText.textContent = C.tr(
        'Огонёк под угрозой — осталось {0} ч · напишите сегодня',
        hours,
      );
      C.el.threadStreakBanner.hidden = false;
    }

    const convChanged = C.state.lastConvId !== activeId;
    const scroller = C.el.messages;
    const nearBottom =
      convChanged || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 90;

    C.el.messagesStream.replaceChildren();
    const frag = document.createDocumentFragment();
    let prevDay = '';
    const peerInfo = { title, avatarUrl };

    for (let i = 0; i < combined.length; i += 1) {
      const msg = combined[i];
      const day = C.dateDayKey(msg.createdAt);
      if (day && day !== prevDay) {
        prevDay = day;
        const sep = document.createElement('div');
        sep.className = 'chat-date-sep';
        sep.textContent = C.formatDayLabel(msg.createdAt);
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
    C.el.messagesStream.appendChild(frag);

    if (nearBottom || combined.length !== C.state.lastRenderedMsgCount) {
      if (nearBottom) {
        window.requestAnimationFrame(() => {
          scroller.scrollTop = scroller.scrollHeight;
          C.el.btnScrollBottom.hidden = true;
        });
      }
    }
    C.state.lastConvId = activeId;
    C.state.lastRenderedMsgCount = combined.length;
  }

  C.renderHeaderControls = renderHeaderControls;
  C.renderStatusBanner = renderStatusBanner;
  C.renderConversationList = renderConversationList;
  C.closeLightbox = closeLightbox;
  C.renderThread = renderThread;
})();
