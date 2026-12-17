const syncSurfacesNow = async (root, precomputedMediaRects = null, yieldFn = null) => {
  if (window.innerWidth < 1 || window.innerHeight < 1) {
    zeroViewportPending = true;
    return;
  }
  zeroViewportPending = false;
  if (root === document) findSidebars();
  const nextSurface = new Map();
  const nextFg = new Map();
  const lumCache = new WeakMap();
  const mediaRects = precomputedMediaRects || collectMediaRects(root);
  const hasPlannedAncestor = (el, value, includeSelf = false) => {
    let cur = includeSelf ? el : el.parentElement;
    while (cur && cur.nodeType === 1) {
      const planned = nextSurface.get(cur);
      if (planned === value) return true;
      if (!planned && cur.getAttribute(SURFACE) === value && !MANAGED_SURFACES.has(value)) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  // Выдвижные шторки («Ещё», «Уведомления») помечаем первыми, чтобы вкладки и чипы внутри знали про drawer.
  const DRAWER_CHAT_GUARD =
    CHAT_GUARD_SELECTOR +
    ', [data-e2e="dm-new-conversation-list"], [data-e2e="dm-new-conversation-item"], [class*="DivConversationItem" i], [class*="ConversationItem" i], [class*="SessionItem" i], [class*="ChatItem" i]';
  const DRAWER_CHAT_INNER =
    '[data-e2e="chat-list-item"], [data-e2e="dm-new-conversation-item"], [data-e2e="dm-new-conversation-list"], [class*="ConversationList" i], [class*="SessionList" i], [class*="DivConversationList" i], [class*="ChatList" i], [class*="InboxList" i], [class*="DivConversationItem" i], [class*="ConversationItem" i], [class*="SessionItem" i]';
  const onMsgTop = isMessagesTopPage();
  const drawerCandidates = root.querySelectorAll(
    '[class*="DivSideNavContainer"] div, [class*="DivSideNavContainer"] section, [' +
      SURFACE +
      '="sidenav"] div, [' +
      SURFACE +
      '="sidenav"] section, body > div',
  );
  for (let dri = 0; dri < drawerCandidates.length; dri += 1) {
    const el = drawerCandidates[dri];
    if ((dri & 15) === 15 && yieldFn) await yieldFn();
    if (
      isOctoEl(el) ||
      el.matches(
        '[class*="DivSideNavContainer"], [' +
          SURFACE +
          '="sidenav"], [data-e2e="search-transfer-list"], [role="tooltip"], ' +
          DRAWER_CHAT_GUARD,
      ) ||
      el.closest(CHAT_GUARD_SELECTOR) ||
      el.querySelector(
        '[' +
          SURFACE +
          '="sidenav"], [data-e2e="tiktok-logo"], [data-e2e="search-box"], [data-e2e="nav-foryou"], [data-e2e="nav-explore"], a[href="/live"], ' +
          DRAWER_CHAT_INNER,
      )
    ) {
      continue;
    }
    if (hasPlannedAncestor(el, 'drawer')) continue;
    const rect = el.getBoundingClientRect();
    if (
      rect.left > 340 ||
      rect.width < 200 ||
      rect.width > 480 ||
      rect.height < 260 ||
      rect.height > window.innerHeight
    ) {
      continue;
    }
    const style = getComputedStyle(el);
    if (
      (style.position === 'fixed' || style.position === 'absolute') &&
      el.querySelector('a, button, [role="button"], [role="menuitem"]')
    ) {
      if (onMsgTop && !el.matches('[role="menu"], [role="dialog"]')) {
        let listRows = 0;
        for (const cand of el.querySelectorAll('div, li, a, [role="listitem"], [role="option"]')) {
          const cr = cand.getBoundingClientRect();
          if (
            cr.width >= 160 &&
            cr.height >= 40 &&
            cr.height <= 140 &&
            (cand.querySelector('img') || (cand.textContent || '').trim())
          ) {
            listRows += 1;
            if (listRows >= 3) break;
          }
        }
        if (listRows >= 3) continue;
      }
      nextSurface.set(el, 'drawer');
    }
  }

  if (yieldFn) await yieldFn();
  const msgCtx = isMessagesContext();
  const authCtx = isAuthContext();
  const prevPageNodes =
    MODE === 'dark'
      ? Array.from(root.querySelectorAll('[' + SURFACE + '="page"]')).filter(
          (el) => !isSkippedFeedEl(el),
        )
      : [];
  const prevPageSet = new Set(prevPageNodes);
  const pageProbed = msgCtx || authCtx ? prevPageNodes : [];
  beginProbe(pageProbed, []);
  try {
    const pageContainers = root.querySelectorAll(
      '#app > div, #root > div, #root > div > div, main > div, [role="main"] > div, [id^="main-content-"] > div, [id^="main-content-"] > div > div',
    );
    for (const el of pageContainers) {
      if (
        isOctoEl(el) ||
        el.matches(INTERACTIVE_CONTROL_SELECTOR) ||
        el.matches(
          '[role="dialog"], [role="menu"], [role="tooltip"], [class*="DivSideNavContainer"], [' +
            SURFACE +
            '="sidenav"], [' +
            SURFACE +
            '="live-chat"], [' +
            SURFACE +
            '="video-stage"], [data-e2e="live-room-content"], [class*="DivHeaderContainer"], [class*="DivMainContainer"], [class*="DivBodyContainer"], [class*="DivLayoutContainer"], video, iframe',
        ) ||
        el.closest('[role="dialog"], [role="menu"], [' + SURFACE + '="sidenav"]') ||
        hasPlannedAncestor(el, 'live-chat', true)
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width >= window.innerWidth * 0.45 && rect.height >= window.innerHeight * 0.45) {
        const st = getComputedStyle(el);
        if (isUploadDropzone(el, st)) {
          nextSurface.set(el, 'dropzone');
          continue;
        }
        if (isStudioUploadRoute() && isInsetStudioCard(el, rect, st)) {
          if (MODE === 'dark' || isLightColor(st.backgroundColor)) {
            nextSurface.set(el, 'card');
          }
          continue;
        }
        const alreadyPage = prevPageSet.has(el);
        if (alreadyPage && !msgCtx && !authCtx) {
          if (
            el.querySelector(
              ':scope > video, :scope > [class*="DivBasicPlayerWrapper"], [class*="DivBrowserModeContainer"], [class*="BrowserMode"]',
            )
          ) {
            continue;
          }
          nextSurface.set(el, 'page');
          continue;
        }
        const bg = st.backgroundColor;
        const isLight = MODE === 'dark' && msgCtx && isLightColor(bg);
        const isAuthDark = MODE === 'dark' && !AMOLED && authCtx && isNeutralDarkBg(bg);
        if (
          !isLight &&
          !isAuthDark &&
          el.querySelector(
            ':scope > video, :scope > [class*="DivBasicPlayerWrapper"], [class*="DivBrowserModeContainer"], [class*="BrowserMode"]',
          )
        ) {
          continue;
        }
        if (
          alreadyPage ||
          isAuthDark ||
          (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent')
        ) {
          nextSurface.set(el, 'page');
          setSurfaceAttr(el, 'page');
        }
      }
    }
    if (msgCtx) {
      for (const el of pageProbed) {
        if (!nextSurface.has(el)) setSurfaceAttr(el, 'page');
      }
    }
  } finally {
    endProbe(pageProbed);
  }

  if (yieldFn) await yieldFn();
  if (MODE === 'dark' && !AMOLED && authCtx) {
    const authCardProbed = Array.from(root.querySelectorAll('[' + SURFACE + '="card"]')).filter(
      (el) => !isSkippedFeedEl(el),
    );
    beginProbe(authCardProbed, []);
    try {
      for (const card of root.querySelectorAll('div, section, form')) {
        if (
          isOctoEl(card) ||
          nextSurface.has(card) ||
          card.matches(
            'button, [role="button"], input, textarea, [role="dialog"], [role="menu"], [role="tooltip"], footer, [class*="DivFooter" i], [class*="FooterContainer" i], [class*="DivSideNavContainer"], [' +
              SURFACE +
              '="sidenav"], [class*="DivBodyContainer"], [class*="DivLayoutContainer"], [class*="DivMainContainer"]',
          ) ||
          card.closest('[role="dialog"], [role="menu"], [' + SURFACE + '="sidenav"]') ||
          hasPlannedAncestor(card, 'card') ||
          card.querySelector('video, iframe')
        ) {
          continue;
        }
        const cr = card.getBoundingClientRect();
        if (
          cr.width < 220 ||
          cr.width > 640 ||
          cr.height < 140 ||
          cr.height >= window.innerHeight * 0.92
        ) {
          continue;
        }
        if (
          !card.querySelector(
            'button, [role="button"], input, a[href*="/signup"], a[href*="/login"]',
          )
        ) {
          continue;
        }
        if (isNeutralDarkBg(getComputedStyle(card).backgroundColor)) {
          nextSurface.set(card, 'card');
          setSurfaceAttr(card, 'card');
        }
      }
      if (msgCtx) {
        for (const c of authCardProbed) {
          if (!nextSurface.has(c)) setSurfaceAttr(c, 'card');
        }
      }
    } finally {
      endProbe(authCardProbed);
    }
  }

  if (yieldFn) await yieldFn();
  // Нормализуем текстовые поля (логин, 2FA, формы): только одна внешняя рамка без «скобок» по краям.
  for (const field of root.querySelectorAll(
    'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="hidden"]):not([data-e2e="search-user-input"]):not([class*="Search"]), textarea',
  )) {
    if (
      isOctoEl(field) ||
      field.closest(
        '[data-e2e="search-box"], form[action*="/search"], [class*="DivSearchBar"], [data-e2e="comment-input"], [class*="DivCommentInput"], [data-e2e="message-input-area"], [class*="DivMessageInput"], [class*="DivChatInput"]',
      )
    ) {
      continue;
    }
    const fr = field.getBoundingClientRect();
    if (fr.width < 60 || fr.height < 16) continue;
    let wrap = field.parentElement;
    let chosen = null;
    for (let depth = 0; depth < 3 && wrap && wrap !== document.body; depth += 1) {
      if (
        isOctoEl(wrap) ||
        wrap.matches('[role="dialog"], [aria-modal="true"], form') ||
        wrap.querySelector('h1, h2, h3, h4, p')
      ) {
        break;
      }
      const wr = wrap.getBoundingClientRect();
      if (wr.width >= fr.width && wr.height >= fr.height && wr.height <= 72) {
        const inputsInside = wrap.querySelectorAll(
          'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea',
        ).length;
        if (inputsInside === 1) chosen = wrap;
      } else if (wr.height > 72) {
        break;
      }
      wrap = wrap.parentElement;
    }
    if (chosen) nextSurface.set(chosen, 'field');
  }

  if (yieldFn) await yieldFn();
  // Полосы вкладок («Видео | Репосты | Избранное»): убираем чёрную подложку и разводим перекрытие с кнопкой плейлиста.
  const nextTabWraps = new Set();
  const nextTabExtras = new Set();
  for (const tablist of root.querySelectorAll('[role="tablist"], [class*="DivVideoFeedTab"]')) {
    if (
      isOctoEl(tablist) ||
      hasPlannedAncestor(tablist, 'drawer') ||
      tablist.closest('[role="dialog"], [class*="DivSideNavContainer"]')
    ) {
      continue;
    }
    if (
      /^\/@/.test(location.pathname || '') ||
      Boolean(
        tablist.querySelector(
          '[data-e2e="videos-tab"], [data-e2e="liked-tab"], [data-e2e="repost-tab"]',
        ),
      )
    ) {
      const isValidRowScope = (node) => {
        if (
          !node ||
          node === document.body ||
          node.matches('main, [role="main"], [id^="main-content-"], #app, #root, body')
        ) {
          return false;
        }
        if (node.querySelector('[data-e2e="user-post-item"], [data-e2e="explore-item"], video')) {
          return false;
        }
        const nr = node.getBoundingClientRect();
        return nr.height > 0 && nr.height <= 180;
      };
      const tabRow = tablist.parentElement;
      const outerRow = tabRow?.parentElement;
      const extraScope = isValidRowScope(outerRow)
        ? outerRow
        : isValidRowScope(tabRow)
          ? tabRow
          : null;
      const visibleTabs = Array.from(
        tablist.querySelectorAll('[role="tab"], [data-e2e$="-tab"]'),
      ).filter((tab) => {
        const tr = tab.getBoundingClientRect();
        return tr.width > 0 && tr.height > 0;
      });
      if (extraScope && visibleTabs.length > 0) {
        const sortControls = [];
        for (const cand of extraScope.querySelectorAll(
          '[class*="Sort" i], [role="radiogroup"], div, section',
        )) {
          if (
            isOctoEl(cand) ||
            cand === extraScope ||
            tablist.contains(cand) ||
            cand.contains(tablist)
          ) {
            continue;
          }
          const r = cand.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0 || r.height > 56) continue;
          const isSortMatch = cand.matches('[class*="Sort" i], [role="radiogroup"]');
          const directBtns = Array.from(cand.children).filter((c) =>
            c.matches('button, [role="radio"], [role="button"]'),
          );
          if (!isSortMatch && (directBtns.length < 2 || directBtns.length > 4)) continue;
          if (!sortControls.some((prev) => prev.contains(cand) || cand.contains(prev))) {
            sortControls.push(cand);
          }
        }
        const overlapTargets = [...visibleTabs, ...sortControls];
        const rectsOverlap = (a, b) => {
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          return ox >= 2 && oy >= 4;
        };
        const resolveExtraChild = (node) => {
          let extra = node;
          while (
            extra.parentElement &&
            extra.parentElement !== extraScope &&
            extra.parentElement !== document.body &&
            !extra.parentElement.contains(tablist) &&
            !sortControls.some((sc) => extra.parentElement.contains(sc) && !sc.contains(node))
          ) {
            extra = extra.parentElement;
          }
          return extra;
        };
        for (const cand of extraScope.querySelectorAll(
          '[class*="Playlist" i], [data-e2e*="playlist" i], a, button, [role="button"]',
        )) {
          if (
            isOctoEl(cand) ||
            cand.closest('[role="tablist"], [data-e2e$="-tab"]') ||
            cand.contains(tablist) ||
            visibleTabs.some((t) => t === cand || t.contains(cand))
          ) {
            continue;
          }
          const cr = cand.getBoundingClientRect();
          if (cr.width < 20 || cr.height < 16) continue;
          const extra = resolveExtraChild(cand);
          const isPlaylistCta =
            cand.matches('[class*="Playlist" i], [data-e2e*="playlist" i]') ||
            extra.matches('[class*="Playlist" i], [data-e2e*="playlist" i]') ||
            /плейлист|playlist/i.test(cand.textContent || '');
          const inSortCtrl = sortControls.some((sc) => sc === cand || sc.contains(cand));
          if (inSortCtrl && !isPlaylistCta) continue;
          if (isPlaylistCta && cand.getAttribute(ACCENT) !== 'primary-text') {
            const cst = getComputedStyle(cand);
            const firstInk = cand.querySelector('span, svg');
            const ist = firstInk ? getComputedStyle(firstInk) : null;
            if (
              !isTikTokRed(cst.backgroundColor) &&
              (isTikTokRed(cst.color) || (ist && isTikTokRed(ist.color)))
            ) {
              setAccentAttr(cand, 'primary-text');
            }
          }
          const wrapHost = extra.parentElement;
          if (!isValidRowScope(wrapHost)) continue;
          const overlaps = overlapTargets.some((t) => {
            if (t.contains(cand) || cand.contains(t)) return false;
            return rectsOverlap(cr, t.getBoundingClientRect());
          });
          const shouldMove =
            extra.getAttribute('data-octo-md3-tab-extra') === '1' ||
            (isPlaylistCta &&
              (getComputedStyle(extra).position === 'absolute' ||
                getComputedStyle(cand).position === 'absolute')) ||
            overlaps;
          if (shouldMove) {
            nextTabWraps.add(wrapHost);
            nextTabExtras.add(extra);
            for (const sc of sortControls) {
              const sortExtra = resolveExtraChild(sc);
              if (sortExtra.parentElement !== wrapHost) continue;
              if (
                sortExtra.getAttribute('data-octo-md3-tab-extra') === '1' ||
                getComputedStyle(sortExtra).position === 'absolute'
              ) {
                nextTabExtras.add(sortExtra);
              }
            }
          }
        }
      }
    }
    let bar = null;
    let cur = tablist;
    for (let depth = 0; depth < 3 && cur && cur !== document.body; depth += 1) {
      if (cur.matches('main, [role="main"], [id^="main-content-"]')) break;
      if (cur.querySelector('[data-e2e="user-post-item"], [data-e2e="explore-item"], video')) break;
      const r = cur.getBoundingClientRect();
      if (r.width >= 320 && r.height >= 28 && r.height <= 96) {
        const bg = getComputedStyle(cur).backgroundColor;
        if ((bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') || cur === tablist) {
          bar = cur;
        }
      } else if (r.height > 96) {
        break;
      }
      cur = cur.parentElement;
    }
    if (bar && bar !== tablist) {
      nextSurface.set(bar, 'tab-bar');
    } else {
      const tb = tablist.getBoundingClientRect();
      const tbg = getComputedStyle(tablist).backgroundColor;
      if (
        tb.width >= 320 &&
        tb.height >= 28 &&
        tb.height <= 96 &&
        tbg &&
        tbg !== 'rgba(0, 0, 0, 0)' &&
        tbg !== 'transparent'
      ) {
        nextSurface.set(tablist, 'tab-bar');
      }
    }
  }

  if (yieldFn) await yieldFn();
  // Шапка профиля: скругляем и выравниваем подложку карточки без резких прямоугольных краёв.
  for (const anchor of root.querySelectorAll('[data-e2e="user-avatar"], [data-e2e="user-title"]')) {
    let cur = anchor.parentElement;
    let head = null;
    for (let depth = 0; depth < 4 && cur && cur !== document.body; depth += 1) {
      if (cur.matches('main, [role="main"], [id^="main-content-"]')) break;
      if (cur.querySelector('[role="tablist"], [data-e2e="user-post-item"], video')) break;
      const r = cur.getBoundingClientRect();
      const bg = getComputedStyle(cur).backgroundColor;
      if (
        r.width >= 360 &&
        r.height >= 80 &&
        r.height <= 340 &&
        bg &&
        bg !== 'rgba(0, 0, 0, 0)' &&
        bg !== 'transparent'
      ) {
        head = cur;
      }
      cur = cur.parentElement;
    }
    if (head) nextSurface.set(head, 'profile-head');
  }

  if (yieldFn) await yieldFn();
  // Горизонтальные ряды чипов фильтров («Смотреть», «Мини-сериалы», «Уведомления»).
  const ACTION_BTN_SEL =
    '[class*="ButtonActionItem"], [' +
    SCOPE_ACT +
    '], [' +
    SCOPE_ACTB +
    '], [' +
    SCOPE_PRI +
    '], [' +
    SCOPE_TON +
    '], [data-e2e*="like"], [data-e2e*="comment"], [data-e2e*="favorite"], [data-e2e*="share"], [data-e2e*="repost"], [data-e2e*="collect"], [data-e2e*="bookmark"], [data-e2e="undefined-icon"], [data-e2e*="follow"]';
  const ACTION_DESC_SEL =
    '[data-e2e*="like"], [data-e2e*="comment"], [data-e2e*="favorite"], [data-e2e*="share"], [data-e2e*="repost"], [data-e2e*="collect"], [data-e2e*="bookmark"], [data-e2e="undefined-icon"], [data-e2e*="count"], [data-e2e*="follow"]';
  const isActionOrReactionBtn = (el) =>
    el.matches(ACTION_BTN_SEL) || Boolean(el.querySelector(ACTION_DESC_SEL));
  const hasChipWordLabel = (el) => {
    const txt = (el.innerText || el.textContent || '').trim();
    return txt.length >= 2 && !/^[\d.,\s]+[kKmMbBкКмМ]?$/.test(txt);
  };
  const rowParentCounts = new Map();
  const chipBtns = root.querySelectorAll('button, a, [role="tab"], [role="button"]');
  for (let cbi = 0; cbi < chipBtns.length; cbi += 1) {
    const btn = chipBtns[cbi];
    if ((cbi & 63) === 63 && yieldFn) await yieldFn();
    if (
      isOctoEl(btn) ||
      isSkippedFeedEl(btn) ||
      !btn.parentElement ||
      isAvatarOrStoryTile(btn) ||
      isActionOrReactionBtn(btn) ||
      btn.closest('[class*="Player"], [class*="DivVideoWrapper"], [class*="DivBottomControls"]')
    ) {
      continue;
    }
    const inDrawer = hasPlannedAncestor(btn, 'drawer');
    if (
      !inDrawer &&
      btn.closest(
        '[' +
          SCOPE_CMT +
          '], [' +
          SURFACE +
          '="comments"], [role="dialog"], [aria-modal="true"], [class*="DivVideoDetailContainer"], [class*="DivBrowserModeContainer"], [class*="DivContentContainer"], [class*="DivMainContent"], [class*="DivActionItemContainer"], [class*="ActionBar"]',
      )
    ) {
      continue;
    }
    if (!inDrawer && btn.closest('[class*="DivSideNavContainer"], [' + SURFACE + '="sidenav"]')) {
      continue;
    }
    if (!inDrawer && btn.closest('header, [role="banner"], [class*="DivHeaderContainer"]')) {
      continue;
    }
    rowParentCounts.set(btn.parentElement, (rowParentCounts.get(btn.parentElement) || 0) + 1);
  }
  for (const [parent, count] of rowParentCounts) {
    if (count < 3) continue;
    const inDrawer = hasPlannedAncestor(parent, 'drawer', true);
    if (
      !inDrawer &&
      parent.closest(
        '[' + SCOPE_CMT + '], [' + SURFACE + '="comments"], [role="dialog"], [aria-modal="true"]',
      )
    ) {
      continue;
    }
    if (
      parent.matches(
        '[class*="Action"], [class*="Controls"], [class*="Sort" i], [role="radiogroup"]',
      ) ||
      (!inDrawer &&
        parent.matches(
          '[role="tablist"], [class*="DivVideoFeedTab"], [class*="DivTabList"], [class*="TUXTabBar"]',
        ))
    ) {
      continue;
    }
    const btnsWithRect = [];
    for (const el of parent.children) {
      if (!el.matches('button, a, [role="tab"], [role="button"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 24 && r.width <= 320 && r.height >= 20 && r.height <= 44) {
        btnsWithRect.push({ el, rect: r });
      }
    }
    if (btnsWithRect.length < 3) continue;
    const btns = btnsWithRect.map((entry) => entry.el);
    if (
      btns.some(isAvatarOrStoryTile) ||
      btns.some(isActionOrReactionBtn) ||
      btns.filter(hasChipWordLabel).length < 2
    ) {
      continue;
    }
    const rects = btnsWithRect.map((entry) => entry.rect);
    const sameRowCount = rects.filter((r) => Math.abs(r.top - rects[0].top) <= 6).length;
    const parentStyle = getComputedStyle(parent);
    const hasSharedRow = rects.some((a, i) =>
      rects.some((b, j) => i !== j && Math.abs(a.top - b.top) <= 6),
    );
    const isWrappingChipRow =
      inDrawer &&
      parentStyle.flexDirection !== 'column' &&
      (hasSharedRow || parentStyle.flexWrap === 'wrap');
    if (!inDrawer && sameRowCount < 3) continue;
    if (inDrawer && !isWrappingChipRow) continue;
    nextSurface.set(parent, 'chip-bar');
    for (const el of btns) {
      const st = getComputedStyle(el);
      const active =
        el.getAttribute('aria-selected') === 'true' ||
        el.getAttribute('aria-pressed') === 'true' ||
        el.getAttribute('data-active') === 'true' ||
        /(Active|Selected|is-active)/i.test(el.className || '') ||
        (MODE === 'dark' && isLightColor(st.backgroundColor)) ||
        (MODE === 'light' && isDarkColor(st.backgroundColor));
      nextSurface.set(el, active ? 'chip-active' : 'chip');
    }
  }

  if (yieldFn) await yieldFn();
  // Соединённые пары/тройки кнопок внутри шторок («Ещё», «Уведомления»).
  for (const [drawer, val] of nextSurface) {
    if (val !== 'drawer') continue;
    for (const el of drawer.querySelectorAll('div, section, nav')) {
      if (
        nextSurface.get(el) === 'chip-bar' ||
        el.matches('[role="tablist"]') ||
        el.querySelector('a, h1, h2, h3, h4, p')
      ) {
        continue;
      }
      const directButtons = Array.from(el.children).filter((c) => c.tagName === 'BUTTON');
      if (directButtons.length < 2 || directButtons.length > 3) continue;
      if (
        directButtons.some(
          (b) => nextSurface.get(b) === 'chip' || nextSurface.get(b) === 'chip-active',
        )
      ) {
        continue;
      }
      nextSurface.set(el, 'drawer-segmented');
    }
  }

  if (yieldFn) await yieldFn();
  // Страница /setting: левая панель разделов и правая карточка настроек.
  if (/^\/setting/i.test(location.pathname || '')) {
    const settingCandidates = Array.from(root.querySelectorAll('div, aside, nav, section')).filter(
      (el) => {
        if (
          isOctoEl(el) ||
          hasPlannedAncestor(el, 'drawer', true) ||
          el.closest(
            '[class*="DivSideNavContainer"], [' + SURFACE + '="sidenav"], header, [role="banner"]',
          )
        ) {
          return false;
        }
        const r = el.getBoundingClientRect();
        if (r.height < 260) return false;
        const c = parseRgb(getComputedStyle(el).backgroundColor);
        return Boolean(
          c && c.a >= 0.7 && (MODE === 'dark' ? c.r <= 65 && c.g <= 65 && c.b <= 65 : c.r >= 225),
        );
      },
    );
    let navCol = null;
    let paneCol = null;
    for (const el of settingCandidates) {
      const r = el.getBoundingClientRect();
      const items = el.querySelectorAll(
        ':scope > a, :scope > button, :scope > [role="tab"], :scope > [role="button"], :scope > div, :scope > ul > li',
      );
      if (
        !navCol &&
        r.width >= 180 &&
        r.width <= 380 &&
        items.length >= 4 &&
        !el.querySelector('[role="switch"]')
      ) {
        navCol = el;
      } else if (
        !paneCol &&
        r.width >= 380 &&
        el.querySelectorAll('h1, h2, h3, [role="switch"], button').length >= 2
      ) {
        paneCol = el;
      }
    }
    if (navCol) {
      nextSurface.set(navCol, 'setting-nav');
      const rows = Array.from(
        navCol.querySelectorAll(
          ':scope > a, :scope > button, :scope > [role="tab"], :scope > [role="button"], :scope > ul > li, :scope > div',
        ),
      ).filter((row) => {
        const rr = row.getBoundingClientRect();
        return rr.height >= 28 && rr.height <= 72;
      });
      for (const row of rows) {
        const rs = getComputedStyle(row);
        const active =
          row.getAttribute('aria-selected') === 'true' ||
          row.getAttribute('aria-current') === 'page' ||
          row.getAttribute('data-active') === 'true' ||
          /(Active|Selected)/i.test(row.className || '') ||
          isTikTokRed(rs.color) ||
          Array.from(row.querySelectorAll('span, div, p')).some((n) =>
            isTikTokRed(getComputedStyle(n).color),
          );
        nextSurface.set(row, active ? 'setting-nav-active' : 'setting-nav-item');
      }
    }
    if (paneCol) nextSurface.set(paneCol, 'setting-pane');
  }

  if (yieldFn) await yieldFn();
  // Страница трансляций (/live, /@user/live, .live-room-container): сцена, донатная плашка и правый чат.
  const liveRoom = root.querySelector('.live-room-container');
  const liveContent = root.querySelector('[data-e2e="live-room-content"]');
  if (liveRoom || liveContent || isLiveRoute()) {
    const roomScope = liveRoom || liveContent?.parentElement || root;
    const stageAnchor =
      liveContent || roomScope.querySelector('[class*="DivLiveContainer"], [class*="Player"]');
    if (
      stageAnchor &&
      stageAnchor !== document.body &&
      !stageAnchor.matches('[data-e2e="live-room-content"]')
    ) {
      nextSurface.set(stageAnchor, 'live-stage');
    }

    const stageHost = liveContent || stageAnchor;
    if (stageHost) {
      const sr = stageHost.getBoundingClientRect();
      for (const box of stageHost.querySelectorAll('div, section, footer')) {
        if (isOctoEl(box) || box.querySelector('video')) continue;
        const br = box.getBoundingClientRect();
        if (
          br.width >= sr.width * 0.55 &&
          br.height >= 36 &&
          br.height <= 140 &&
          br.bottom >= sr.bottom - 24 &&
          box.querySelector('button, [role="button"]')
        ) {
          const rawBg = getComputedStyle(box).backgroundColor;
          const bg = parseRgb(rawBg);
          if (bg && bg.a >= 0.45 && (bg.r <= 95 || isLightColor(rawBg))) {
            nextSurface.set(box, 'live-footer');
          }
        }
      }
    }

    const chatCandidates = Array.from(
      (liveRoom || document).querySelectorAll('aside, section, div'),
    ).filter((el) => {
      if (
        isOctoEl(el) ||
        el.matches(
          '[class*="DivSideNavContainer"], [' +
            SURFACE +
            '="sidenav"], [role="dialog"], [role="menu"], [data-e2e="live-room-content"]',
        ) ||
        hasPlannedAncestor(el, 'drawer') ||
        el.closest(
          '[' +
            SURFACE +
            '="sidenav"], [role="dialog"], [role="menu"], [data-e2e="live-room-content"]',
        ) ||
        el.querySelector('[data-e2e="live-room-content"], video')
      ) {
        return false;
      }
      const r = el.getBoundingClientRect();
      if (
        r.left < window.innerWidth * 0.45 ||
        r.width < 250 ||
        r.width > 540 ||
        r.height < window.innerHeight * 0.45
      ) {
        return false;
      }
      if (liveRoom && el.parentElement === liveRoom) return true;
      if (liveContent) {
        const lr = liveContent.getBoundingClientRect();
        if (r.left >= lr.right - 24) return true;
      }
      return Boolean(
        el.querySelector(
          '[data-e2e*="chat" i], [class*="Chat" i], [contenteditable="true"], [contenteditable="plaintext-only"], textarea, input[placeholder]',
        ),
      );
    });

    let liveChat = null;
    for (const el of chatCandidates) {
      if (!liveChat || el.contains(liveChat)) {
        if (el.getBoundingClientRect().width <= 540) liveChat = el;
      }
    }
    if (liveChat) {
      nextSurface.set(liveChat, 'live-chat');
      const chatInputs = [];
      for (const field of liveChat.querySelectorAll(
        '[contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], textarea, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])',
      )) {
        if (isOctoEl(field)) continue;
        const fr = field.getBoundingClientRect();
        if (fr.width < 80 || fr.height < 14) continue;
        const wrap =
          field.closest(
            '[class*="Input" i], [class*="Editor" i], [class*="Composer" i], [class*="bg-BGInput" i], form',
          ) || field.parentElement;
        if (
          wrap &&
          wrap !== liveChat &&
          !isOctoEl(wrap) &&
          wrap.getBoundingClientRect().height <= 120
        ) {
          nextSurface.set(wrap, 'live-chat-input');
          chatInputs.push(wrap);
        }
      }
      const cr = liveChat.getBoundingClientRect();
      for (const pane of liveChat.querySelectorAll('div, section, header, footer')) {
        if (
          isOctoEl(pane) ||
          pane.matches('button, [role="button"], input, textarea, [contenteditable]') ||
          nextSurface.get(pane) === 'live-chat-input' ||
          chatInputs.some((inp) => inp.contains(pane))
        ) {
          continue;
        }
        const pr = pane.getBoundingClientRect();
        if (pr.width < cr.width * 0.72 || pr.height < 36) continue;
        const alreadyPane = pane.getAttribute(SURFACE) === 'live-chat-pane';
        const bg = getComputedStyle(pane).backgroundColor;
        if (alreadyPane || (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent')) {
          nextSurface.set(pane, 'live-chat-pane');
        }
      }
    }
  }

  if (yieldFn) await yieldFn();
  // Комментарии справа: поднимаемся от маркеров комментариев вместо полного обхода всех div.
  const commentCandidates = new Set(root.querySelectorAll('aside, section'));
  for (const anchor of root.querySelectorAll('[data-e2e*="comment"], [class*="Comment"]')) {
    let cur = anchor;
    for (let depth = 0; depth < 6 && cur && cur !== root && cur !== document.body; depth += 1) {
      if (commentCandidates.has(cur)) break;
      if (
        cur.id === 'app' ||
        cur.id === 'root' ||
        cur.matches('main, [role="main"], [id^="main-content-"]')
      ) {
        break;
      }
      commentCandidates.add(cur);
      cur = cur.parentElement;
    }
  }
  const matchedComments = [];
  for (const el of commentCandidates) {
    if (
      isOctoEl(el) ||
      el.matches(
        '[class*="DivSideNavContainer"], [' +
          SURFACE +
          '="sidenav"], [role="dialog"], [role="menu"]',
      ) ||
      nextSurface.get(el) === 'live-chat' ||
      hasPlannedAncestor(el, 'comments') ||
      hasPlannedAncestor(el, 'live-chat')
    ) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (
      rect.left >= window.innerWidth * 0.45 &&
      rect.width >= 260 &&
      rect.width <= 560 &&
      rect.height >= window.innerHeight * 0.55 &&
      el.querySelector('[data-e2e*="comment"], [class*="Comment"]')
    ) {
      matchedComments.push(el);
    }
  }
  const matchedCommentSet = new Set(matchedComments);
  for (const el of matchedComments) {
    let hasMatchedAncestor = false;
    let p = el.parentElement;
    while (p) {
      if (matchedCommentSet.has(p)) {
        hasMatchedAncestor = true;
        break;
      }
      p = p.parentElement;
    }
    if (hasMatchedAncestor) continue;
    nextSurface.set(el, 'comments');
    const editable = el.querySelector('[contenteditable="true"], textarea');
    let inputWrap = editable?.closest('[data-e2e="comment-input"], [class*="DivCommentInput"]');
    if (!inputWrap) {
      const fallbackWrap = editable?.closest('[class*="InputContainer"], [class*="InputWrapper"]');
      if (fallbackWrap && !fallbackWrap.querySelector('[data-e2e="comment-post"]')) {
        inputWrap = fallbackWrap;
      }
    }
    if (inputWrap && inputWrap !== el && inputWrap.getBoundingClientRect().height <= 120) {
      nextSurface.set(inputWrap, 'comment-input');
    }
  }

  if (yieldFn) await yieldFn();
  if (MODE === 'dark') {
    const headerProbed = Array.from(root.querySelectorAll('[' + SURFACE + '="header"]')).filter(
      (el) => !isSkippedFeedEl(el),
    );
    beginProbe(headerProbed, []);
    try {
      const topBars = root.querySelectorAll(
        msgCtx
          ? 'header, nav, [role="banner"], [class*="Header" i], [class*="TopBar" i], [class*="NavBar" i], div, section'
          : 'body > div, #app > div, #app > div > div, #root > div, #root > div > div, #root header, header, nav, [class*="Header" i], [class*="TopBar" i], [class*="NavBar" i]',
      );
      const topLimit = msgCtx ? 140 : 20;
      const foundHeaders = [];
      for (const el of topBars) {
        if (
          isOctoEl(el) ||
          el.closest(OVERLAY_ANCESTOR_SEL) ||
          el.closest(VIDEO_CARD_ANCESTOR_SEL) ||
          el.closest(PANEL_ANCESTOR_SEL)
        ) {
          continue;
        }
        if (
          msgCtx &&
          (el.matches(
            '[data-e2e="chat-list-item"], [data-e2e="dm-new-conversation-item"], [role="listitem"], [role="option"], [class*="ConversationItem" i], [class*="ChatItem" i], [class*="SessionItem" i], [class*="ContactItem" i], [' +
              SCOPE_CROW +
              ']',
          ) ||
            el.closest(
              '[class*="SessionList" i], [class*="ConversationList" i], [class*="ChatList" i], [class*="InboxList" i], [' +
                SCOPE_CLST +
                ']',
            ))
        ) {
          continue;
        }
        if (!msgCtx && hasPlannedAncestor(el, 'header')) continue;
        const rect = el.getBoundingClientRect();
        if (
          rect.top >= -4 &&
          rect.top <= topLimit &&
          rect.height >= 32 &&
          rect.height <= 140 &&
          rect.width >= window.innerWidth * 0.45
        ) {
          const c = parseRgb(getComputedStyle(el).backgroundColor);
          if (c && c.a >= 0.7 && c.r >= 200 && c.g >= 200 && c.b >= 200) {
            nextSurface.set(el, 'header');
            foundHeaders.push(el);
          }
        }
      }
      for (const el of foundHeaders) setSurfaceAttr(el, 'header');
    } finally {
      endProbe(headerProbed);
    }
  }

  if (yieldFn) await yieldFn();
  if (MODE === 'dark' && msgCtx) {
    const msgProbed = Array.from(
      root.querySelectorAll(
        '[' +
          SURFACE +
          '="card"], [' +
          SURFACE +
          '="chat-active"], [' +
          SURFACE +
          '="chat-hover"], [' +
          SURFACE +
          '="page"]',
      ),
    ).filter((el) => !isSkippedFeedEl(el) && !nextSurface.has(el));
    beginProbe(msgProbed, []);
    try {
      const chatRows = root.querySelectorAll(
        '[data-e2e="chat-list-item"], [data-e2e="dm-new-conversation-item"], [role="listitem"], [role="option"], [class*="ConversationItem" i], [class*="ChatItem" i], [class*="SessionItem" i], [class*="ContactItem" i], [class*="ListItem" i], [class*="SessionList" i] > div, [class*="SessionList" i] li, [class*="ConversationList" i] > div, [class*="ConversationList" i] li, [class*="ChatList" i] > div, [class*="ChatList" i] li, [class*="InboxList" i] > div, [class*="InboxList" i] li',
      );
      const rowProbes = [];
      for (const row of chatRows) {
        if (isOctoEl(row) || row.hasAttribute(PROBE)) continue;
        row.setAttribute(PROBE, '');
        rowProbes.push(row);
      }
      try {
        for (const row of chatRows) {
          if (isOctoEl(row)) continue;
          const r = row.getBoundingClientRect();
          if (r.width < 44 || r.height < 36 || r.height > 150) continue;
          if (isTransparentSingleChildWrapper(row, r)) continue;
          if (hasLightPaint(row, r)) {
            const sv = row.matches(':hover') ? 'chat-hover' : 'chat-active';
            nextSurface.set(row, sv);
            setSurfaceAttr(row, sv);
          }
        }
      } finally {
        endProbe(rowProbes);
      }

      const msgPanels = root.querySelectorAll(
        'div, section, aside, nav, ul, li, button, [role="button"]',
      );
      for (const panel of msgPanels) {
        if (
          isOctoEl(panel) ||
          nextSurface.has(panel) ||
          panel.matches(
            'input, textarea, [contenteditable], img, video, svg, [class*="Bubble" i], [class*="MessageContent" i], [class*="Avatar" i], [class*="Badge" i]',
          ) ||
          panel.closest('[role="dialog"], [role="menu"], [role="tooltip"]') ||
          hasPlannedAncestor(panel, 'chat-active') ||
          hasPlannedAncestor(panel, 'chat-hover') ||
          hasPlannedAncestor(panel, 'header')
        ) {
          continue;
        }
        const r = panel.getBoundingClientRect();
        if (r.width < 44 || r.height < 36) {
          continue;
        }
        if (isTransparentSingleChildWrapper(panel, r)) continue;
        if (hasLightPaint(panel, r)) {
          const st = getComputedStyle(panel);
          const listRow = isListRow(panel, r);
          const isControl = panel.matches(INTERACTIVE_CONTROL_SELECTOR);
          if (isControl && !listRow) continue;
          if (isUploadDropzone(panel, st)) {
            nextSurface.set(panel, 'dropzone');
            setSurfaceAttr(panel, 'dropzone');
          } else if (isStudioUploadRoute() && isInsetStudioCard(panel, r, st)) {
            nextSurface.set(panel, 'card');
            setSurfaceAttr(panel, 'card');
          } else if (
            !isControl &&
            r.height >= window.innerHeight * 0.45 &&
            r.width >= window.innerWidth * 0.45
          ) {
            nextSurface.set(panel, 'page');
            setSurfaceAttr(panel, 'page');
          } else if (listRow) {
            const sv = panel.matches(':hover') ? 'chat-hover' : 'chat-active';
            nextSurface.set(panel, sv);
            setSurfaceAttr(panel, sv);
          } else if (r.width >= 64 || r.height >= 120) {
            nextSurface.set(panel, 'card');
            setSurfaceAttr(panel, 'card');
          }
        }
      }

      for (const field of root.querySelectorAll(
        '[contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], textarea',
      )) {
        if (isOctoEl(field) || field.closest('[data-e2e="search-box"], form[action*="/search"]')) {
          continue;
        }
        const fr = field.getBoundingClientRect();
        if (fr.width < 80 || fr.height < 16) continue;
        const wrap =
          field.closest(
            '[data-e2e="message-input-area"], [class*="Input" i], [class*="Editor" i], [class*="Composer" i], form',
          ) || field.parentElement;
        if (wrap && !isOctoEl(wrap) && wrap.getBoundingClientRect().height <= 180) {
          if (!nextSurface.has(wrap)) nextSurface.set(wrap, 'chat-input');
        }
      }
    } finally {
      endProbe(msgProbed);
    }
  }

  if (yieldFn) await yieldFn();
  if (!LOW_SPEC) {
    const fgCandidates = root.querySelectorAll(
      'span, p, div, a, strong, em, b, i, small, label, time, button, h1, h2, h3, h4, h5, h6, li, td, th, input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"]',
    );
    const FG_SKIP_ANCESTOR =
      'button:disabled, [role="button"][aria-disabled="true"]:not([class*="Player"] *), [' +
      ACCENT +
      '="primary"], [' +
      ACCENT +
      '="tonal"], [' +
      ACCENT +
      '="badge"], [' +
      ACCENT +
      '="primary-text"], [' +
      ACCENT +
      '="switch"], [' +
      ACCENT +
      '="switch-off"], [data-e2e="inbox-badge"], [data-octo-streak], [role="tooltip"], [class*="Sticker" i], [class*="DivSideNavContainer"], [' +
      SURFACE +
      '="sidenav"]';
    const fgBatch = [];
    const flushFgBatch = () => {
      if (!fgBatch.length) return;
      const batchProbedFg = fgBatch.filter((n) => n.hasAttribute(FG));
      beginProbe([], batchProbedFg);
      try {
        for (let bi = 0; bi < fgBatch.length; bi += 1) {
          const node = fgBatch[bi];
          const style = getComputedStyle(node);
          const fgColor = parseRgb(style.color);
          const bgInfo = effectiveBgInfo(node, lumCache, mediaRects, nextSurface);
          if (
            !fgColor ||
            fgColor.a < 0.45 ||
            contrastRatioRgb(fgColor, bgInfo.rgb) < 2.8 ||
            (MODE === 'dark' && isDarkColor(fgColor) && bgInfo.lum255 < 105)
          ) {
            const fgVal =
              bgInfo.lum < 0.22
                ? bgInfo.onMedia && MODE === 'light'
                  ? 'const-white'
                  : 'on-surface'
                : MODE === 'light'
                  ? 'on-surface'
                  : 'inverse';
            nextFg.set(node, fgVal);
            setAttrIfDiff(node, FG, fgVal);
          }
        }
      } finally {
        endProbe(batchProbedFg);
        fgBatch.length = 0;
      }
    };
    for (let fgi = 0; fgi < fgCandidates.length; fgi += 1) {
      const node = fgCandidates[fgi];
      if (
        isOctoEl(node) ||
        isSkippedFeedEl(node) ||
        isCaptionNoiseEl(node) ||
        checkedFgNodes.has(node)
      ) {
        continue;
      }
      const tag = node.tagName;
      const ce = tag === 'INPUT' || tag === 'TEXTAREA' ? '' : node.getAttribute('contenteditable');
      const isField =
        tag === 'INPUT' || tag === 'TEXTAREA' || ce === 'true' || ce === 'plaintext-only';
      if (!isField) {
        let hasDirectText = false;
        for (const child of node.childNodes) {
          if (child.nodeType === 3 && child.textContent.trim()) {
            hasDirectText = true;
            break;
          }
        }
        if (!hasDirectText) continue;
      }
      checkedFgNodes.add(node);
      if (
        hasPlannedAncestor(node, 'chat-active', true) ||
        hasPlannedAncestor(node, 'chat-hover', true) ||
        isSmallAvatarNode(node) ||
        node.disabled === true ||
        node.tagName === 'VIDEO' ||
        node.tagName === 'IMG' ||
        node.tagName === 'SVG' ||
        (node.getAttribute('role') === 'button' &&
          node.getAttribute('aria-disabled') === 'true' &&
          !node.closest('[class*="Player"]')) ||
        node.closest(FG_SKIP_ANCESTOR)
      ) {
        continue;
      }
      fgBatch.push(node);
      if (fgBatch.length >= 32) {
        flushFgBatch();
        if (yieldFn) await yieldFn();
      }
    }
    flushFgBatch();
  }

  // TikTok Studio / Загрузка: защищаем карточку и пунктирную зону dropzone от прозрачного page.
  if (isStudioUploadRoute()) {
    for (const el of root.querySelectorAll('div, section, label')) {
      if (isOctoEl(el) || nextSurface.has(el)) continue;
      const st = getComputedStyle(el);
      if (isUploadDropzone(el, st)) {
        nextSurface.set(el, 'dropzone');
        let card = el.parentElement;
        for (let depth = 0; depth < 3 && card && card !== document.body; depth += 1) {
          if (card.matches('#app, #root, main, [role="main"]')) break;
          const cr = card.getBoundingClientRect();
          const cs = getComputedStyle(card);
          if (
            cr.width >= 260 &&
            cr.height >= 180 &&
            (cr.width < window.innerWidth * 0.9 || cr.height < window.innerHeight * 0.88) &&
            isInsetStudioCard(card, cr, cs)
          ) {
            if (MODE === 'dark' || isLightColor(cs.backgroundColor)) {
              nextSurface.set(card, 'card');
            }
            break;
          }
          card = card.parentElement;
        }
      }
    }
    for (const inp of root.querySelectorAll('input[type="file"]')) {
      let cur = inp.parentElement;
      let drop = null;
      for (let depth = 0; depth < 5 && cur && cur !== document.body; depth += 1) {
        if (cur.matches('#app, #root, main, [role="main"], body')) break;
        const r = cur.getBoundingClientRect();
        const cs = getComputedStyle(cur);
        if (
          r.width >= 200 &&
          r.height >= 120 &&
          r.width < window.innerWidth * 0.92 &&
          r.height < window.innerHeight * 0.9
        ) {
          if (
            isUploadDropzone(cur, cs) ||
            /upload|drop/i.test(
              String(cur.className || '') + ' ' + String(cur.getAttribute('data-e2e') || ''),
            )
          ) {
            drop = cur;
            if (isUploadDropzone(cur, cs)) break;
          }
        }
        cur = cur.parentElement;
      }
      if (drop && !nextSurface.has(drop)) nextSurface.set(drop, 'dropzone');
    }
  }

  // Верхняя полоса-обёртка над превью с бейджем («Закреплено») на карточках видео — прозрачная.
  const nextCardOverlayClears = new Set();
  for (const card of root.querySelectorAll(
    '[data-e2e="user-post-item"], [data-e2e="favorites-item"], [data-e2e="explore-item"]',
  )) {
    if (isOctoEl(card) || isSkippedFeedEl(card)) continue;
    const cr = card.getBoundingClientRect();
    if (cr.width < 80 || cr.height < 80) continue;
    for (const band of card.querySelectorAll('div, header')) {
      if (isOctoEl(band) || band === card) continue;
      const br = band.getBoundingClientRect();
      if (
        br.height < 16 ||
        br.height > 56 ||
        br.width < cr.width * 0.6 ||
        br.top > cr.top + 32 ||
        !band.querySelector('[data-e2e*="badge" i], [class*="Badge" i], [class*="Pin" i], span')
      ) {
        continue;
      }
      const bg = parseRgb(getComputedStyle(band).backgroundColor);
      if (bg && bg.a > 0.05) nextCardOverlayClears.add(band);
    }
  }

  if (yieldFn) await yieldFn();
  root.querySelectorAll('[data-octo-md3-tab-wrap]').forEach((el) => {
    if (!nextTabWraps.has(el)) delAttrIfSet(el, 'data-octo-md3-tab-wrap');
  });
  for (const el of nextTabWraps) setAttrIfDiff(el, 'data-octo-md3-tab-wrap', '1');
  root.querySelectorAll('[data-octo-md3-tab-extra]').forEach((el) => {
    if (!nextTabExtras.has(el)) delAttrIfSet(el, 'data-octo-md3-tab-extra');
  });
  for (const el of nextTabExtras) setAttrIfDiff(el, 'data-octo-md3-tab-extra', '1');
  root.querySelectorAll('[data-octo-md3-card-overlay]').forEach((el) => {
    if (!nextCardOverlayClears.has(el)) delAttrIfSet(el, 'data-octo-md3-card-overlay');
  });
  for (const el of nextCardOverlayClears) setAttrIfDiff(el, 'data-octo-md3-card-overlay', 'clear');

  root.querySelectorAll('[' + SURFACE + ']').forEach((el) => {
    if (isSkippedFeedEl(el)) return;
    const cur = el.getAttribute(SURFACE);
    if (MANAGED_SURFACES.has(cur) && !nextSurface.has(el)) {
      delSurfaceAttr(el);
    }
  });
  for (const [el, val] of nextSurface) setSurfaceAttr(el, val);

  root.querySelectorAll('[' + FG + ']').forEach((el) => {
    if (isSkippedFeedEl(el) || (!LOW_SPEC && checkedFgNodes.has(el))) return;
    if (!nextFg.has(el)) delAttrIfSet(el, FG);
  });
  for (const [el, val] of nextFg) setAttrIfDiff(el, FG, val);
};

const syncSurfaces = (root, mediaRects = null, yieldFn = null) => {
  if (!yieldFn) {
    syncSurfacesNow(root, mediaRects, null);
    if (MODE === 'dark' && isMessagesContext()) syncChatHover();
    return;
  }
  return syncSurfacesNow(root, mediaRects, yieldFn).then(() => {
    if (MODE === 'dark' && isMessagesContext()) syncChatHover();
  });
};

// Строка списка сообщений: светлая подложка высотой со строку, у которой есть
// соседи той же высоты. Выбранная строка — капсула, строка под курсором — hover.
const isListRow = (el, r) => {
  if (r.width < 44 || r.height < 36 || r.height > 150) return false;
  const checkSiblings = (item, itemRect, container) => {
    if (!container) return false;
    let similar = 0;
    for (const sibling of container.children) {
      if (sibling === item || sibling.tagName !== item.tagName) continue;
      const sr = sibling.getBoundingClientRect();
      if (
        Math.abs(sr.height - itemRect.height) <= 12 &&
        Math.abs(sr.width - itemRect.width) <= 24
      ) {
        similar += 1;
        if (similar >= 2) return true;
      }
    }
    return false;
  };
  const parent = el.parentElement;
  if (!parent) return false;
  if (checkSiblings(el, r, parent)) return true;
  if (parent.children.length === 1 && parent.parentElement) {
    const pr = parent.getBoundingClientRect();
    if (Math.abs(pr.height - r.height) <= 16 && Math.abs(pr.width - r.width) <= 24) {
      return checkSiblings(parent, pr, parent.parentElement);
    }
  }
  return false;
};

// Наведение не меняет DOM, поэтому сканирование его не видит: светлый :hover
// сайта оставался белым, а текст строки уже был светлым. Проверяем только
// цепочку элементов под курсором.
let hoverFrame = 0;
let hoverRetryTimer = null;
let lastHoverTarget = null;
let lastVolHoverScanAt = 0;

const collectHoverRoots = () => {
  const roots = [document];
  if (typeof collectShadowRoots === 'function') {
    for (const sr of collectShadowRoots(document)) roots.push(sr);
  }
  return roots;
};

const syncChatHover = () => {
  hoverFrame = 0;
  if (MODE !== 'dark' || !isMessagesContext()) return;
  const hoverRoots = collectHoverRoots();
  for (const scopeRoot of hoverRoots) {
    for (const el of scopeRoot.querySelectorAll('[' + SURFACE + '="chat-hover"]')) {
      if (!el.matches(':hover')) {
        delSurfaceAttr(el);
        const r = el.getBoundingClientRect();
        if (hasLightPaint(el, r)) {
          setSurfaceAttr(el, 'chat-active');
        }
      }
    }
  }
  let chain = [];
  for (let i = hoverRoots.length - 1; i >= 1; i -= 1) {
    const srChain = Array.from(hoverRoots[i].querySelectorAll(':hover')).reverse();
    if (srChain.length) {
      chain = srChain;
      break;
    }
  }
  if (!chain.length) {
    chain = Array.from(document.querySelectorAll(':hover')).reverse();
  }
  if (!chain.length) return;
  const candidates = [];
  for (const el of chain) {
    if (el === document.body || el === document.documentElement) break;
    const surf = el.getAttribute(SURFACE);
    if (surf && surf !== 'chat-hover') {
      if (
        surf === 'header' ||
        surf === 'page' ||
        surf === 'card' ||
        surf === 'live-chat' ||
        surf === 'sidenav' ||
        surf === 'chat-active'
      ) {
        break;
      }
    }
    if (!isOctoEl(el)) candidates.push(el);
  }
  if (!candidates.length) return;
  const existingHover = candidates.find((el) => el.getAttribute(SURFACE) === 'chat-hover');
  if (existingHover && !existingHover.hasAttribute(PROBE)) {
    return;
  }
  const toProbe = [];
  const hadHover = [];
  for (const el of candidates) {
    if (el.getAttribute(SURFACE) === 'chat-hover') {
      hadHover.push(el);
      delSurfaceAttr(el);
      el.setAttribute(PROBE, '');
      toProbe.push(el);
    }
  }
  let ownRow = null;
  let childRow = null;
  for (const el of candidates) {
    if (el.clientHeight < 36 || el.clientHeight > 150 || el.clientWidth < 44) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 44 || r.height < 36 || r.height > 150) continue;
    if (isTransparentSingleChildWrapper(el, r)) continue;
    if (hasOwnLightPaint(el)) {
      ownRow = el;
    } else if (hasLightPaint(el, r)) {
      childRow = el;
    }
  }
  const row = ownRow || childRow;
  for (const scopeRoot of hoverRoots) {
    for (const el of scopeRoot.querySelectorAll('[' + SURFACE + '="chat-hover"]')) {
      if (el !== row) delSurfaceAttr(el);
    }
  }
  if (row) {
    setSurfaceAttr(row, 'chat-hover');
  } else {
    for (const el of hadHover) delSurfaceAttr(el);
  }
  if (toProbe.length) endProbe(toProbe);
};

const onPointerMove = (event) => {
  if (event?.type === 'pointermove' && (MODE !== 'dark' || !isMessagesContext())) return;
  const hitTarget =
    (typeof event?.composedPath === 'function' && event.composedPath()[0]) || event?.target;
  if (event?.type === 'pointerover' && hitTarget instanceof Element) {
    const player = hitTarget.closest(
      '[class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [data-e2e="feed-video"]',
    );
    if (player && !player.dataset.octoHoverScanned) {
      player.dataset.octoHoverScanned = '1';
      if (!player.dataset.octoMd3CardDone && !player.closest('[data-octo-md3-card-done]')) {
        pendingFragments.add(player);
        scheduleScan();
      }
    } else if (
      hitTarget.closest(
        '[' +
          SURFACE +
          '="player-controls"], [data-e2e="anchoring-playback-chrome"], [data-e2e*="volume" i], [data-cinema-playback-control="volume"], [class*="Volume" i], [class*="VoiceControl" i], [class*="Sound" i]',
      )
    ) {
      const now = Date.now();
      if (now - lastVolHoverScanAt > 900) {
        const volScope =
          hitTarget.closest(PLAYER_MUTATION_SCOPE) || hitTarget.closest(FEED_MUTATION_SCOPE);
        const alreadyStyled =
          volScope &&
          Boolean(volScope.querySelector('[' + SURFACE + '="player-volume-slider"]')) &&
          Boolean(volScope.querySelector('[' + SURFACE + '="player-controls"]'));
        if (volScope && !alreadyStyled) {
          lastVolHoverScanAt = now;
          pendingFragments.add(volScope);
          scheduleScan();
        }
      }
    }
  }
  if (MODE !== 'dark') return;
  if (event?.type === 'pointermove' && hitTarget === lastHoverTarget) return;
  if (!isMessagesContext()) return;
  if (hitTarget instanceof Element) lastHoverTarget = hitTarget;
  if (!hoverFrame) hoverFrame = requestAnimationFrame(syncChatHover);
  if (event?.type === 'pointerover') {
    clearTimeout(hoverRetryTimer);
    hoverRetryTimer = setTimeout(() => {
      hoverRetryTimer = null;
      syncChatHover();
    }, 120);
  }
};

const syncSwitchChildren = (sw, swRect, accentWrites) => {
  const descendants = [];
  for (const child of sw.children) {
    if (isOctoEl(child) || child.matches('input, svg') || child.closest('svg')) continue;
    descendants.push({ el: child, depth: 1 });
    for (const grand of child.children) {
      if (isOctoEl(grand) || grand.matches('input, svg') || grand.closest('svg')) continue;
      descendants.push({ el: grand, depth: 2 });
    }
  }
  const thumbs = new Set();
  let firstThumb = null;
  for (const { el: d } of descendants) {
    const isSemanticThumb =
      d.matches(
        '[class*="Thumb" i], [class*="Knob" i], [class*="Dot" i], [class*="Handle" i], [class*="Circle" i]',
      ) && !d.matches('[class*="Track" i]');
    const cr = d.getBoundingClientRect();
    const isGeomKnob =
      d.children.length === 0 &&
      cr.width >= 6 &&
      cr.height >= 6 &&
      cr.width < swRect.width * 0.68 &&
      cr.height <= swRect.height + 4 &&
      Math.abs(cr.width - cr.height) <= Math.max(6, cr.height * 0.45);
    if (isSemanticThumb || isGeomKnob) {
      thumbs.add(d);
      if (!firstThumb) firstThumb = d;
      accentWrites.set.set(d, 'switch-thumb');
    }
  }
  for (const { el: d, depth } of descendants) {
    if (depth !== 1 || thumbs.has(d)) continue;
    const cr = d.getBoundingClientRect();
    const fullSpan = cr.width >= swRect.width * 0.72 && cr.height >= swRect.height * 0.72;
    let wrapsThumb = false;
    for (const t of thumbs) {
      if (d.contains(t)) {
        wrapsThumb = true;
        break;
      }
    }
    if (fullSpan || wrapsThumb) {
      accentWrites.set.set(d, 'switch-track');
    }
  }
  return firstThumb;
};

const classify = (el, accentWrites) => {
  if (!(el instanceof Element) || isOctoEl(el)) return;
  const existing = el.getAttribute(ACCENT);

  // Собственный текст элемента (без потомков). Трек переключателя текста не
  // содержит, а пункты меню скорости («0.75x», «1.25x»…) — содержат.
  let ownText = '';
  for (const child of el.childNodes) {
    if (child.nodeType === 3) ownText += child.textContent;
  }
  ownText = ownText.trim();
  // Пункты и кнопка скорости TikTok красятся сайтом на :hover и у выбранного
  // значения. Акцент для них «залипал»: пометка switch/badge ставилась по
  // красному фону под курсором и больше не снималась, и в меню подсвечивалось
  // сразу несколько скоростей. Подсветку выбранной скорости оставляем сайту.
  if (/^\d+(?:[.,]\d+)?\s*[x×]$/i.test(ownText)) {
    if (existing) accentWrites.del.add(el);
    return;
  }

  if (
    existing === 'badge' ||
    existing === 'progress' ||
    existing === 'switch-thumb' ||
    existing === 'switch-track'
  ) {
    return;
  }
  if (existing === 'primary') {
    if (
      el.getAttribute('aria-pressed') === 'true' ||
      /(Following|Followed|Secondary|Outline)/i.test(el.className || '') ||
      el.closest(
        '[class*="DivSideNavContainer"], [' +
          SURFACE +
          '="sidenav"], [class*="DivCommentItemContainer"], [class*="DivReplyItem"]',
      )
    ) {
      accentWrites.del.add(el);
    }
    return;
  }
  if (existing === 'tonal') {
    if (MODE !== 'dark' || el.hasAttribute(SCOPE_PRI)) accentWrites.del.add(el);
    return;
  }
  if (el.parentElement?.closest('[' + ACCENT + '="switch"], [' + ACCENT + '="switch-off"]')) {
    return;
  }
  if (
    el.closest(
      '[role="slider"], [' +
        SURFACE +
        '="player-volume-slider"], [class*="VolumeControl" i], [class*="VoiceControl" i], [class*="VolumeSlider" i]',
    )
  ) {
    if (existing === 'switch' || existing === 'switch-off') accentWrites.del.add(el);
    return;
  }

  const isSwitchMatch = el.matches('[role="switch"], [class*="Switch"], [class*="Toggle"]');
  const inAutoScroll = !isSwitchMatch && Boolean(el.closest('[class*="AutoScroll"]'));
  const inPlayerCtrl =
    !isSwitchMatch &&
    Boolean(
      el.closest(
        '[class*="Control"], [class*="Bottom"], [class*="Player"], [' +
          SURFACE +
          '="player-controls"]',
      ),
    );

  if (isSwitchMatch || ((inAutoScroll || inPlayerCtrl) && el.children.length <= 2)) {
    const elRect = el.getBoundingClientRect();
    const isPillSize =
      elRect.width >= 24 && elRect.width <= 64 && elRect.height >= 12 && elRect.height <= 32;
    const isSwitchControl = isSwitchMatch || (inAutoScroll && isPillSize && !ownText);
    const isPillInPlayer = !isSwitchControl && inPlayerCtrl && isPillSize && !ownText;
    if (
      !isSwitchControl &&
      !isPillInPlayer &&
      (existing === 'switch' || existing === 'switch-off')
    ) {
      // Устаревшая пометка с текстового пункта (см. выше) — снимаем.
      accentWrites.del.add(el);
      return;
    }

    if (isSwitchControl || isPillInPlayer) {
      if (!isSwitchMatch && !existing) {
        const ownBg = parseRgb(getComputedStyle(el).backgroundColor);
        if (!ownBg || ownBg.a <= 0.05) return;
      }
      const thumb = syncSwitchChildren(el, elRect, accentWrites);
      const checkedHost = el.closest('[aria-checked], [data-checked]');
      const checkbox = el.matches('input[type="checkbox"]')
        ? el
        : el.querySelector('input[type="checkbox"]') ||
          el
            .closest('[class*="AutoScroll"], [class*="Switch"], [class*="Toggle"]')
            ?.querySelector('input[type="checkbox"]');
      let checkedAttr =
        el.getAttribute('aria-checked') ??
        el.getAttribute('data-checked') ??
        checkedHost?.getAttribute('aria-checked') ??
        checkedHost?.getAttribute('data-checked') ??
        null;
      if (checkedAttr === null && checkbox) {
        checkedAttr = checkbox.checked ? 'true' : 'false';
      }
      if (existing === 'switch' || existing === 'switch-off') {
        const prev = el.dataset.octoMd3Checked ?? null;
        if (checkedAttr !== null && checkedAttr !== prev) {
          el.dataset.octoMd3Checked = checkedAttr;
          accentWrites.set.set(el, checkedAttr === 'true' ? 'switch' : 'switch-off');
        } else if (checkedAttr === null && thumb) {
          const thumbRect = thumb.getBoundingClientRect();
          const thumbRight =
            thumbRect.width > 0 &&
            thumbRect.width < elRect.width * 0.68 &&
            thumbRect.left + thumbRect.width / 2 > elRect.left + elRect.width / 2 + 2;
          const nextAccent = thumbRight ? 'switch' : 'switch-off';
          if (existing !== nextAccent) accentWrites.set.set(el, nextAccent);
        }
        return;
      }
      const bg = getComputedStyle(el).backgroundColor;
      const parsed = parseRgb(bg);
      const red = isTikTokRed(bg);
      const cyan = isTikTokCyan(bg);
      const thumbRect = thumb ? thumb.getBoundingClientRect() : null;
      const looksLikeTrack = Boolean(
        parsed &&
        (el.children.length === 0 ||
          (thumbRect && thumbRect.width > 0 && thumbRect.width < elRect.width * 0.68)),
      );
      if (
        !red &&
        !cyan &&
        checkedAttr === null &&
        !el.matches('[role="switch"]') &&
        !(inAutoScroll && looksLikeTrack)
      ) {
        return;
      }
      let thumbRight = false;
      if (checkedAttr === null && !red && !cyan && thumbRect) {
        if (thumbRect.width > 0 && thumbRect.width < elRect.width * 0.68) {
          thumbRight = thumbRect.left + thumbRect.width / 2 > elRect.left + elRect.width / 2 + 2;
        }
      }
      const on =
        checkedAttr === 'true' ||
        thumbRight ||
        Boolean(
          parsed && ((cyan && parsed.g >= 175 && parsed.a >= 0.7) || (red && parsed.a >= 0.5)),
        );
      if (checkedAttr !== null) el.dataset.octoMd3Checked = checkedAttr;
      accentWrites.set.set(el, on ? 'switch' : 'switch-off');
      return;
    }
  }

  if (existing) return;
  const st = getComputedStyle(el);
  const bg = st.backgroundColor;
  const red = isTikTokRed(bg) || hasTikTokRedGradient(st.backgroundImage);
  const cyan = isTikTokCyan(bg);
  if (!red && !cyan) {
    const darkAuthBtn =
      MODE === 'dark' &&
      !AMOLED &&
      isAuthContext() &&
      el.matches('button, [role="button"]') &&
      isNeutralDarkBg(bg);
    if ((MODE === 'dark' && isLightColor(bg)) || darkAuthBtn) {
      const isCtrl = el.matches('button, [role="button"]');
      const rect = el.getBoundingClientRect();
      const isMsgCompactBtn =
        !isCtrl &&
        isMessagesContext() &&
        ((el.matches('a') && rect.width <= 120 && rect.height <= 64) ||
          (rect.width >= 24 &&
            rect.width <= 56 &&
            rect.height >= 24 &&
            rect.height <= 56 &&
            Boolean(el.querySelector('svg')) &&
            !el.querySelector('img, video, canvas') &&
            !(el.innerText || '').trim()));
      if (
        (isCtrl || isMsgCompactBtn) &&
        !el.hasAttribute(SCOPE_PRI) &&
        !isAvatarOrStoryTile(el) &&
        !el.matches(':disabled, [aria-disabled="true"]') &&
        !el.closest(
          '[class*="DivSideNavContainer"], [' +
            SURFACE +
            '="sidenav"], [' +
            SURFACE +
            '="drawer"], [class*="Player"], [class*="DivVideoWrapper"]',
        ) &&
        !el.matches(
          '[class*="PlayOverlay"], [class*="VideoMask"], [class*="ClickArea"], [class*="ButtonActionItem"], [data-e2e="search-button"], [data-e2e="comment-post"], [data-e2e="feed-navigation-next"], [data-e2e="feed-navigation-prev"], [data-e2e="arrow-down"], [data-e2e="arrow-up"]',
        )
      ) {
        accentWrites.set.set(el, 'tonal');
      }
    }
    return;
  }

  if (
    el.closest(
      '[class*="DivSideNavContainer"], [' +
        SURFACE +
        '="sidenav"], [class*="DivCommentItemContainer"], [class*="DivReplyItem"]',
    ) &&
    el.matches('a, button, [role="button"]')
  ) {
    return;
  }
  if (isAvatarOrStoryTile(el)) return;
  if (
    el.matches('button, [role="button"], a') &&
    !el.matches(':disabled, [aria-disabled="true"]')
  ) {
    accentWrites.set.set(el, 'primary');
    return;
  }
  const rect = el.getBoundingClientRect();
  if (
    el.closest('[' + SURFACE + '="live-chat"]') &&
    red &&
    rect.width >= 20 &&
    rect.width <= 80 &&
    rect.height >= 20 &&
    rect.height <= 80 &&
    !el.matches(':disabled, [aria-disabled="true"]')
  ) {
    accentWrites.set.set(el, 'primary');
    return;
  }
  if (rect.height >= 2 && rect.height <= 10 && rect.width >= 2) {
    accentWrites.set.set(el, 'progress');
    return;
  }
  if (rect.width > 0 && rect.width <= 48 && rect.height > 0 && rect.height <= 32) {
    accentWrites.set.set(el, 'badge');
  }
};

const iconTonePrefix = (bgInfo) => {
  if (bgInfo.lum < 0.22) {
    return bgInfo.onMedia && MODE === 'light' ? 'const-' : '';
  }
  return MODE === 'light' ? '' : 'inverse-';
};

const isLowContrastPaint = (value, bgInfo, strictPlayer = false) => {
  const c = parseRgb(value);
  if (!c) return false;
  if (c.a < 0.5) return true;
  if (strictPlayer && c.a < 0.85) return true;
  if (contrastRatioRgb(c, bgInfo.rgb) < 2.8) return true;
  if (strictPlayer) {
    return bgInfo.lum < 0.22 ? luminanceOf(c) < 155 : luminanceOf(c) > 120;
  }
  return false;
};

const HDR_ANCESTOR_SELECTOR =
  'header, [role="banner"], [class*="DivHeaderContainer"], [class*="DivHeaderWrapper"], [class*="NavHeader"], [class*="BusinessHeader"], [class*="LayoutHeader"], [class*="TopBar"], [class*="NavBar"], [class*="HeaderBar"], [' +
  SURFACE +
  '="header"]';

const isTopHeaderSvg = (svg, r = svg.getBoundingClientRect()) =>
  Boolean(svg.closest(HDR_ANCESTOR_SELECTOR)) ||
  (r.top >= -4 &&
    r.top <= (isMessagesContext() ? 130 : 110) &&
    r.bottom <= (isMessagesContext() ? 165 : 145) &&
    r.width <= 320 &&
    r.height <= 64 &&
    !svg.closest(
      isMessagesContext()
        ? '[class*="Video"], [class*="Player"]'
        : 'main, [role="main"], [class*="Video"], [class*="Player"]',
    ));

const checkSvgContrast = (svg, iconWrites, bgCache, mediaRects, strictPlayer = false) => {
  if (!(svg instanceof Element) || isOctoEl(svg)) return;
  const inPlayerCtrl =
    strictPlayer ||
    Boolean(
      svg.closest(
        'button, [role="button"], [' +
          SURFACE +
          '="player-controls"], [class*="DivVideoControlBottom"], [class*="DivPlayerControls"], [class*="DivBottomControls"], [class*="DivMediaControl"], [class*="DivControlBottom"]',
      ),
    );
  if (
    svg.closest(
      '[' +
        ACTION +
        '="active"], [' +
        ACCENT +
        '="switch"], [' +
        ACCENT +
        '="switch-off"], [' +
        ACCENT +
        '="primary"], [' +
        ACCENT +
        '="tonal"], [' +
        ACCENT +
        '="badge"], [data-octo-streak], [role="tooltip"], [data-octo-md3-logo="1"], [data-octo-brand], [class*="Avatar" i], [class*="Emoji" i], [class*="Sticker" i], [class*="Lottie" i], [class*="DivSideNavContainer"], [' +
        SURFACE +
        '="sidenav"]',
    ) ||
    (!inPlayerCtrl && svg.closest('[class*="Animation" i]')) ||
    (svg.closest('[data-e2e="tiktok-logo"]') && !isTopHeaderSvg(svg))
  ) {
    return;
  }
  if (svg.getAttribute(ICON) === 'active' || svg.querySelector('[' + ICON + '="active"]')) return;
  const bgInfo = effectiveBgInfo(svg, bgCache, mediaRects);
  const prefix = iconTonePrefix(bgInfo);
  const st = getComputedStyle(svg);
  const svgBadFill =
    st.fill !== 'none' &&
    !isTikTokRed(st.fill) &&
    !isTikTokYellow(st.fill) &&
    !isTikTokCyan(st.fill) &&
    isLowContrastPaint(st.fill, bgInfo, strictPlayer);
  if (svgBadFill) {
    iconWrites.set(svg, prefix + 'fill');
  } else if (
    !isTikTokRed(st.color) &&
    !isTikTokYellow(st.color) &&
    !isTikTokCyan(st.color) &&
    isLowContrastPaint(st.color, bgInfo, strictPlayer)
  ) {
    iconWrites.set(svg, prefix ? prefix.slice(0, -1) : 'on-surface');
  }
  const checkShape = (p) => {
    if (p.getAttribute(ICON) === 'active') return;
    const ps = getComputedStyle(p);
    const badFill =
      ps.fill !== 'none' &&
      !isTikTokRed(ps.fill) &&
      !isTikTokYellow(ps.fill) &&
      !isTikTokCyan(ps.fill) &&
      isLowContrastPaint(ps.fill, bgInfo, strictPlayer);
    const badStroke =
      ps.stroke !== 'none' &&
      !isTikTokRed(ps.stroke) &&
      !isTikTokYellow(ps.stroke) &&
      !isTikTokCyan(ps.stroke) &&
      isLowContrastPaint(ps.stroke, bgInfo, strictPlayer);
    if (badFill && badStroke) {
      iconWrites.set(p, prefix + 'fill-stroke');
    } else if (badFill) {
      iconWrites.set(p, prefix + 'fill');
    } else if (badStroke) {
      iconWrites.set(p, prefix + 'stroke');
    }
  };
  for (const p of svg.querySelectorAll(
    'g, path, circle, rect, line, polyline, polygon, ellipse, use, text, tspan',
  )) {
    checkShape(p);
    if (p.tagName && p.tagName.toLowerCase() === 'use') {
      const ref = (p.getAttribute('href') || p.getAttribute('xlink:href') || '').trim();
      if (ref.startsWith('#') && ref.length > 1) {
        const rootNode = svg.getRootNode();
        const target =
          (rootNode && typeof rootNode.getElementById === 'function'
            ? rootNode.getElementById(ref.slice(1))
            : null) || document.getElementById(ref.slice(1));
        if (target) {
          if (
            target.matches('g, path, circle, rect, line, polyline, polygon, ellipse, text, tspan')
          ) {
            checkShape(target);
          }
          for (const tp of target.querySelectorAll(
            'g, path, circle, rect, line, polyline, polygon, ellipse, text, tspan',
          )) {
            checkShape(tp);
          }
        }
      }
    }
  }
};
