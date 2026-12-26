function runNativeNavHide(MARKS) {
  const {
    NATIVE_NAV_MARK,
    NATIVE_NAV_FLUSH_MARK,
    NATIVE_NAV_WIDE_MARK,
    NATIVE_NAV_POS_MARK,
    NATIVE_NAV_GRID_MARK,
    NATIVE_NAV_CHAT_KEEP_INSET_MARK,
    ORPHAN_TIP_MARK,
  } = MARKS;
  const MARK = NATIVE_NAV_MARK;
  const FLUSH = NATIVE_NAV_FLUSH_MARK;
  const WIDE = NATIVE_NAV_WIDE_MARK;
  const POS = NATIVE_NAV_POS_MARK;
  const GRID = NATIVE_NAV_GRID_MARK;
  const KEEP_CHAT_INSET = NATIVE_NAV_CHAT_KEEP_INSET_MARK;
  const ORPHAN_TIP = ORPHAN_TIP_MARK;
  // Сам чат: список переписок, поле ввода, обёртки IM. Внутри них пункты ленты
  // не ищем — это ссылки в сообщениях, а не меню.
  const CHAT_CONTENT_GUARD =
    '[data-e2e="chat-list-item"], [data-e2e="message-input-area"], [class*="SessionList" i], [class*="ConversationList" i], [class*="DivConversationList" i], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i], [class*="DivInboxList" i], [class*="ChatSideNavContainer" i], [class*="InboxSideNavContainer" i], [class*="MessageSideNavContainer" i], [class*="IMSideNavContainer" i]';
  // Колонки, размеченные MD3 (sidebar/list/main/frame), — только раскладка: TikTok
  // кладёт рельс меню в одну обёртку со списком переписок, и эта обёртка получает
  // chat-layout="sidebar". Такие колонки не прячем целиком (CHAT_CONTAINER_GUARD),
  // но рельс внутри них — прячем, поэтому для closest() их не учитываем.
  const CHAT_GUARD =
    '[data-octo-md3-chat-layout="sidebar"], [data-octo-md3-chat-layout="list"], [data-octo-md3-chat-layout="main"], [data-octo-md3-chat-layout="frame"], ' +
    CHAT_CONTENT_GUARD;
  const CHAT_CONTAINER_GUARD =
    CHAT_GUARD +
    ', [class*="DivChatMain" i], [class*="DivChatBox" i], [class*="ChatArea" i], [class*="IMProvider" i]';
  const FEED_ONLY_ANCHORS =
    '[data-e2e="nav-foryou"], [data-e2e="nav-explore"], [data-e2e="nav-following"], [data-e2e="nav-friends"], a[href="/foryou"], a[href="/explore"], a[href="/following"], a[href="/friends"]';
  const isChatRoute = () =>
    /^\/(?:messages|inbox|business-suite|tiktokstudio|creator-center)(?:\/|$)/i.test(
      location.pathname,
    ) || /(^|\.)business\.tiktok\.com$/i.test(location.hostname);
  const CONTENT_GUARD =
    'main, [role="main"], [id^="main-content-"], header, [role="banner"], .live-room-container, [data-e2e="live-room-content"], video, iframe';
  const ROOT_SELECTOR =
    'main:not([id^="octo-"]), [role="main"]:not([id^="octo-"]), [id^="main-content-"], [class*="DivMainContainer"], [class*="DivFeedContainer"], [class*="DivRecommendList"], [class*="OneColumn"], [class*="DivColumnContainer"], .live-room-container, [data-e2e="live-room-content"]';
  const FALLBACK_ITEM_SELECTOR =
    '[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [class*="DivItemContainerV2"], [class*="DivBasicPlayerWrapper"]';
  const CARD_GRID_GUARD =
    '[data-e2e="user-post-item"], [data-e2e="user-post-item-list"], [data-e2e="favorites-item"], [data-e2e="favorites-item-list"], [data-e2e="explore-item"], [data-e2e="explore-item-list"], [data-e2e="search_top-item"], [data-e2e="search-card-desc"], [class*="DivItemContainer"], [class*="DivVideoFeed"], [class*="DivVideoCard"], [class*="DivExploreCard"], [class*="DivLiveCard"]';
  const MAIN_SHELL_CANDIDATE =
    'main, [role="main"], [id^="main-content-"], [class*="DivMainContainer"], [class*="DivBodyContainer"], [class*="DivLayoutContainer"], [class*="DivFeedContainer"], [class*="DivRecommendList"], [class*="OneColumn"], .live-room-container, [data-e2e="live-room-content"]';

  let scanning = false;
  let lastScanAt = 0;
  let dirtyWhileHidden = false;

  let layoutChanged = false;

  const setAttr = (el, name, val) => {
    if (el.getAttribute(name) !== val) {
      el.setAttribute(name, val);
      if (name !== ORPHAN_TIP) layoutChanged = true;
    }
  };

  const delAttr = (el, name) => {
    if (el.hasAttribute(name)) {
      el.removeAttribute(name);
      if (name !== ORPHAN_TIP) layoutChanged = true;
    }
  };

  const isOctoEl = (el) =>
    Boolean(
      el &&
      typeof el.getAttribute === 'function' &&
      (el.getAttribute('id') || '').startsWith('octo-'),
    );

  const clearFlushAttrs = () => {
    for (const attr of [FLUSH, WIDE, POS, GRID]) {
      document.querySelectorAll('[' + attr + ']').forEach((el) => delAttr(el, attr));
    }
  };

  const isVisibleBox = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };

  const EXPLICIT_NAV_SELECTOR =
    '[class*="DivSideNavContainer"], [class*="SideNavContainer"], [class*="DivSideNavPlaceholder"], [class*="SideNavPlaceholder"]';

  const isEmptySpacer = (el) => {
    if (!el || el.nodeType !== 1 || isOctoEl(el)) return false;
    if (
      el.matches(
        'header, [role="banner"], [role="dialog"], [aria-modal="true"], ' +
          CONTENT_GUARD +
          ', ' +
          CHAT_GUARD,
      ) ||
      el.querySelector(
        'header, [role="banner"], [role="dialog"], [aria-modal="true"], ' +
          CONTENT_GUARD +
          ', ' +
          CHAT_GUARD,
      )
    ) {
      return false;
    }
    if ((el.textContent || '').trim().length > 0) {
      const elHidden = getComputedStyle(el).display === 'none';
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        if (node.nodeValue && node.nodeValue.trim().length > 0) {
          const parent = node.parentElement;
          if (parent) {
            if (elHidden) {
              const nav = parent.closest(EXPLICIT_NAV_SELECTOR);
              if (!nav || !el.contains(nav)) return false;
            } else if (isVisibleBox(parent)) {
              return false;
            }
          }
        }
        node = walker.nextNode();
      }
    }
    for (const child of el.querySelectorAll(
      'video, iframe, canvas, img, svg, input, textarea, select, [contenteditable="true"], button, a[href]',
    )) {
      if (isVisibleBox(child)) return false;
    }
    return true;
  };

  const CARD_CHILD_SELECTOR =
    ':scope > [data-e2e="user-post-item"], :scope > [data-e2e="favorites-item"], :scope > [data-e2e="explore-item"], :scope > [data-e2e="search_top-item"], :scope > [class*="DivItemContainer"]';
  const isCardGridOrItem = (el, parent) =>
    el.matches(CARD_GRID_GUARD) ||
    Boolean(el.querySelector(CARD_CHILD_SELECTOR)) ||
    Boolean(
      parent && (parent.matches(CARD_GRID_GUARD) || parent.querySelector(CARD_CHILD_SELECTOR)),
    );

  const hasVisibleSideSibling = (el, parent, isRtl, side) => {
    if (!parent) return false;
    const er = el.getBoundingClientRect();
    for (const sib of parent.children) {
      if (sib === el || isOctoEl(sib) || sib.getAttribute(MARK) === '1') continue;
      if (!isVisibleBox(sib) || isEmptySpacer(sib)) continue;
      const sr = sib.getBoundingClientRect();
      if (side === 'start') {
        const onStart = isRtl ? sr.left >= er.right - 20 : sr.right <= er.left + 20;
        if (onStart) return true;
      } else {
        const onEnd = isRtl ? sr.right <= er.left + 20 : sr.left >= er.right - 20;
        if (onEnd) return true;
      }
    }
    return false;
  };

  const GUARD_SELF_SELECTOR =
    '[role="dialog"], [aria-modal="true"], ' + CONTENT_GUARD + ', ' + CHAT_CONTAINER_GUARD;
  const GUARD_ANCESTOR_SELECTOR =
    '[role="dialog"], [aria-modal="true"], header, [role="banner"], ' + CHAT_CONTENT_GUARD;
  const GUARD_INNER_SELECTOR =
    GUARD_SELF_SELECTOR + ', iframe[src*="business"], iframe[src*="messages"]';

  const isGuardedNav = (el) =>
    !el ||
    el.nodeType !== 1 ||
    isOctoEl(el) ||
    el.matches(GUARD_SELF_SELECTOR) ||
    Boolean(el.closest(GUARD_ANCESTOR_SELECTOR)) ||
    Boolean(el.querySelector(GUARD_INNER_SELECTOR));

  const countAnchorsIn = (container, selector) =>
    Array.from(container.querySelectorAll(selector)).filter(
      (el, _idx, all) =>
        !all.some((other) => other !== el && other.contains(el)) &&
        !el.closest(
          '[role="dialog"], [aria-modal="true"], header, [role="banner"], ' + CHAT_CONTENT_GUARD,
        ),
    ).length;

  const hasNonNavContent = (wrapper, innerNavs) => {
    const insideInnerNav = (node) => innerNavs.some((nav) => nav.contains(node));
    const walker = document.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (node.nodeValue && node.nodeValue.trim().length > 0) {
        const parent = node.parentElement;
        if (parent && !insideInnerNav(parent) && getComputedStyle(parent).display !== 'none') {
          return true;
        }
      }
      node = walker.nextNode();
    }
    for (const child of wrapper.querySelectorAll(
      'video, iframe, canvas, img, svg, input, textarea, select, [contenteditable="true"], button, a[href]',
    )) {
      if (!insideInnerNav(child) && getComputedStyle(child).display !== 'none') {
        return true;
      }
    }
    return false;
  };

  const scan = (pass = 0) => {
    const depth = typeof pass === 'number' ? pass : 0;
    if (scanning) return;
    if (!document.documentElement) return;
    scanning = true;
    layoutChanged = false;
    lastScanAt = Date.now();
    try {
      const vw = window.innerWidth || document.documentElement?.clientWidth || 0;
      const isRtl =
        getComputedStyle(document.documentElement).direction === 'rtl' ||
        (document.body && getComputedStyle(document.body).direction === 'rtl');
      const startEdge = (r) => (isRtl ? vw - r.right : r.left);
      const chatRoute = isChatRoute();
      const activeMarked = new Set();

      const anchorSelector = chatRoute
        ? FEED_ONLY_ANCHORS
        : '[data-e2e^="nav-"], a[href="/foryou"], a[href="/explore"], a[href="/following"], a[href="/friends"], a[href="/live"], a[href="/upload"]';
      const minAnchors = chatRoute ? 3 : 2;
      const anchors = Array.from(document.querySelectorAll(anchorSelector)).filter(
        (el, _idx, all) => {
          if (all.some((other) => other !== el && other.contains(el))) return false;
          if (el.closest(CHAT_CONTENT_GUARD)) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && startEdge(r) <= 320;
        },
      );

      if (anchors.length >= minAnchors) {
        for (const anchor of anchors) {
          if (anchor.closest('[role="dialog"], [aria-modal="true"], header, [role="banner"]')) {
            continue;
          }
          let cur = anchor.parentElement;
          let picked = null;
          while (
            cur &&
            cur !== document.body &&
            cur !== document.documentElement &&
            cur.id !== 'app' &&
            cur.id !== 'root'
          ) {
            if (
              cur.matches(CONTENT_GUARD + ', ' + CHAT_CONTAINER_GUARD) ||
              cur.querySelector(
                CONTENT_GUARD +
                  ', iframe[src*="business"], iframe[src*="messages"], ' +
                  CHAT_CONTAINER_GUARD,
              )
            ) {
              break;
            }
            const rect = cur.getBoundingClientRect();
            if (rect.width > 360) break;
            if (startEdge(rect) <= 24 && rect.width >= 40 && rect.height >= 260) {
              let count = 0;
              for (const a of anchors) {
                if (cur.contains(a)) count += 1;
              }
              if (count >= minAnchors) picked = cur;
            }
            cur = cur.parentElement;
          }
          if (picked) {
            setAttr(picked, MARK, '1');
            activeMarked.add(picked);
          }
        }
      }

      // Уже скрытое по MARK="1" меню и его обёртки имеют размер 0×0, поэтому на
      // повторных сканах (чат трансляций, смена видео) сохраняем пометку без
      // проверки видимых размеров, пока внутри остаются якоря меню и нет чата/контента.
      const explicitHiddenNavs = Array.from(
        document.querySelectorAll(EXPLICIT_NAV_SELECTOR + ', [' + MARK + '="1"]'),
      ).filter((el) => !isGuardedNav(el));

      for (const prev of document.querySelectorAll('[' + MARK + '="1"]')) {
        if (activeMarked.has(prev) || isGuardedNav(prev)) continue;
        const innerNavs = explicitHiddenNavs.filter(
          (cand) =>
            cand !== prev &&
            prev.contains(cand) &&
            (activeMarked.has(cand) ||
              cand.matches(EXPLICIT_NAV_SELECTOR) ||
              countAnchorsIn(cand, anchorSelector) >= minAnchors),
        );
        if (innerNavs.length > 0) {
          if (!hasNonNavContent(prev, innerNavs)) activeMarked.add(prev);
          continue;
        }
        if (
          prev.matches(EXPLICIT_NAV_SELECTOR) ||
          countAnchorsIn(prev, anchorSelector) >= minAnchors ||
          (!chatRoute && isEmptySpacer(prev))
        ) {
          activeMarked.add(prev);
        }
      }

      // Скрываем обёртки уже спрятанного по CSS сайдбара (иначе пустой контейнер
      // шириной 240 px оставляет полосу фона слева от ленты).
      for (const nav of document.querySelectorAll(
        EXPLICIT_NAV_SELECTOR + ', [data-octo-md3-surface="sidenav"], [' + MARK + '="1"]',
      )) {
        if (isGuardedNav(nav)) continue;
        const isExplicitNav =
          activeMarked.has(nav) ||
          nav.matches(EXPLICIT_NAV_SELECTOR + ', [data-octo-md3-surface="sidenav"]');
        if (!isExplicitNav && !isEmptySpacer(nav)) continue;
        let cur = nav.parentElement;
        while (
          cur &&
          cur !== document.body &&
          cur !== document.documentElement &&
          cur.id !== 'app' &&
          cur.id !== 'root'
        ) {
          const rect = cur.getBoundingClientRect();
          if (rect.width > 360) break;
          if (
            rect.width >= 40 &&
            rect.height >= 240 &&
            startEdge(rect) <= 24 &&
            isEmptySpacer(cur)
          ) {
            setAttr(cur, MARK, '1');
            activeMarked.add(cur);
            cur = cur.parentElement;
          } else {
            break;
          }
        }
      }

      if (chatRoute) {
        document.querySelectorAll('[' + MARK + ']').forEach((node) => {
          if (!activeMarked.has(node)) delAttr(node, MARK);
        });
        clearFlushAttrs();
        const hasFixedChatPanel = Array.from(
          document.querySelectorAll('div, nav, aside, section'),
        ).some((el) => {
          if (isOctoEl(el) || el.getAttribute(MARK) === '1' || !isVisibleBox(el)) return false;
          if (el.closest('header, [role="banner"], [role="dialog"], [role="menu"]')) return false;
          const st = getComputedStyle(el);
          if (st.position !== 'fixed' && st.position !== 'absolute') return false;
          const r = el.getBoundingClientRect();
          if (startEdge(r) > 120 || r.width < 36 || r.width > 460 || r.height < 200) return false;
          return !el.matches('[class*="DivChatMain" i], [class*="ChatArea" i]');
        });
        document
          .querySelectorAll(
            '[class*="DivBodyContainer"], [class*="DivLayoutContainer"], [class*="DivMainContainer"]',
          )
          .forEach((node) => {
            if (hasFixedChatPanel) setAttr(node, KEEP_CHAT_INSET, '1');
            else delAttr(node, KEEP_CHAT_INSET);
          });
        return;
      }
      document
        .querySelectorAll('[' + KEEP_CHAT_INSET + ']')
        .forEach((node) => delAttr(node, KEEP_CHAT_INSET));

      let contentRoots = Array.from(document.querySelectorAll(ROOT_SELECTOR)).filter((el) => {
        if (
          isOctoEl(el) ||
          el.closest(
            '[role="dialog"], [aria-modal="true"], [role="menu"], [role="tooltip"], ' +
              CHAT_CONTAINER_GUARD,
          ) ||
          el.matches(CHAT_CONTAINER_GUARD)
        ) {
          return false;
        }
        const r = el.getBoundingClientRect();
        return r.width >= 200 && r.height >= 200;
      });
      if (!contentRoots.length) {
        contentRoots = Array.from(document.querySelectorAll(FALLBACK_ITEM_SELECTOR)).filter(
          (el) => {
            if (
              isOctoEl(el) ||
              el.closest(
                '[role="dialog"], [aria-modal="true"], [role="menu"], [role="tooltip"], ' +
                  CHAT_CONTAINER_GUARD,
              ) ||
              el.matches(CHAT_CONTAINER_GUARD)
            ) {
              return false;
            }
            const r = el.getBoundingClientRect();
            return r.width >= 200 && r.height >= 200;
          },
        );
      }

      const activeFlush = new Set();
      const activeWide = new Set();
      const activePos = new Set();
      const activeGrid = new Set();
      const pendingWrites = [];

      for (const rootEl of contentRoots) {
        let el = rootEl;
        while (el && el !== document.body && el !== document.documentElement) {
          if (
            isOctoEl(el) ||
            el.matches('[role="dialog"], [aria-modal="true"], [role="menu"], [role="tooltip"]')
          ) {
            break;
          }
          const er = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          const parent = el.parentElement;
          const pst = parent ? getComputedStyle(parent) : null;
          const pr = parent ? parent.getBoundingClientRect() : null;

          const startDist = isRtl ? vw - er.right : er.left;
          const endDist = isRtl ? er.left : vw - er.right;
          const parentStartDist = pr
            ? isRtl
              ? pr.right - er.right
              : er.left - pr.left
            : startDist;
          const parentEndDist = pr ? (isRtl ? er.left - pr.left : pr.right - er.right) : endDist;

          const startMargin = parseFloat(isRtl ? st.marginRight : st.marginLeft) || 0;
          const endMargin = parseFloat(isRtl ? st.marginLeft : st.marginRight) || 0;
          const startPad = parseFloat(isRtl ? st.paddingRight : st.paddingLeft) || 0;
          const endPad = parseFloat(isRtl ? st.paddingLeft : st.paddingRight) || 0;

          if (parent && parent !== document.documentElement && startDist >= 40) {
            for (const sib of parent.children) {
              if (sib === el || isOctoEl(sib)) continue;
              if (sib.getAttribute(MARK) === '1' || activeMarked.has(sib)) {
                if (isEmptySpacer(sib)) activeMarked.add(sib);
                continue;
              }
              const sr = sib.getBoundingClientRect();
              const sibStart = isRtl ? vw - sr.right : sr.left;
              const sibEnd = isRtl ? vw - sr.left : sr.right;
              if (
                sibStart <= 24 &&
                sibEnd <= startDist + 24 &&
                sr.width >= 40 &&
                sr.width <= 360 &&
                sr.height >= 240 &&
                isEmptySpacer(sib)
              ) {
                pendingWrites.push([sib, MARK, '1']);
                activeMarked.add(sib);
              }
            }
          }

          const isCardLayout = isCardGridOrItem(el, parent);
          const hasStartSib = hasVisibleSideSibling(el, parent, isRtl, 'start');
          const hasEndSib = hasVisibleSideSibling(el, parent, isRtl, 'end');
          const parentStartPad = pst
            ? parseFloat(isRtl ? pst.paddingRight : pst.paddingLeft) || 0
            : 0;
          const inParentStartDist = parentStartDist - parentStartPad;
          const isMainShellEl =
            el.matches(MAIN_SHELL_CANDIDATE) || Boolean(el.querySelector(MAIN_SHELL_CANDIDATE));

          if (
            parent &&
            pst &&
            pst.display === 'grid' &&
            !isCardLayout &&
            !hasStartSib &&
            !hasEndSib &&
            inParentStartDist >= 40
          ) {
            const tracks = pst.gridTemplateColumns.trim().split(/\s+/);
            if (tracks.length === 2) {
              const firstTrack = parseFloat(isRtl ? tracks[tracks.length - 1] : tracks[0]) || 0;
              const secondTrack = parseFloat(isRtl ? tracks[0] : tracks[1]) || 0;
              if (
                firstTrack >= 40 &&
                firstTrack <= 360 &&
                (isMainShellEl || secondTrack >= Math.max(firstTrack + 40, 320))
              ) {
                const hasLeftContent = Array.from(parent.children).some((sib) => {
                  if (
                    sib === el ||
                    isOctoEl(sib) ||
                    sib.getAttribute(MARK) === '1' ||
                    activeMarked.has(sib)
                  ) {
                    return false;
                  }
                  if (!isVisibleBox(sib) || isEmptySpacer(sib)) return false;
                  const sr = sib.getBoundingClientRect();
                  const sibStartInParent =
                    (isRtl ? pr.right - sr.right : sr.left - pr.left) - parentStartPad;
                  return sibStartInParent <= firstTrack - 8;
                });
                if (!hasLeftContent) {
                  pendingWrites.push([parent, GRID, 'parent']);
                  pendingWrites.push([el, GRID, 'child']);
                  activeGrid.add(parent);
                  activeGrid.add(el);
                }
              }
            }
          }

          const wasFlushed = el.getAttribute(FLUSH) === '1';
          const wasWide = el.hasAttribute(WIDE);
          const wasPos = el.getAttribute(POS) === '1';
          const asymMargin = startMargin >= 48 && startMargin - endMargin >= 36;
          const asymPad = startPad >= 48 && startPad - endPad >= 36;
          const rightPinned =
            parentStartDist >= 48 && parentEndDist <= 48 && !hasStartSib && !hasEndSib;

          if (!isCardLayout && (wasFlushed || asymMargin || asymPad || rightPinned)) {
            pendingWrites.push([el, FLUSH, '1']);
            activeFlush.add(el);
            const isNarrow = pr && er.width < pr.width - 48;
            if (!hasStartSib && !hasEndSib && (wasWide || rightPinned || isNarrow)) {
              const wideMode =
                pst && pst.display.includes('flex') && !pst.flexDirection.startsWith('column')
                  ? 'flex'
                  : 'block';
              pendingWrites.push([el, WIDE, wideMode]);
              activeWide.add(el);
            }
          }

          const posStart = parseFloat(isRtl ? st.right : st.left);
          if (
            !isCardLayout &&
            (wasPos ||
              ((st.position === 'relative' || st.position === 'absolute') &&
                Number.isFinite(posStart) &&
                posStart >= 48 &&
                startDist >= 48 &&
                endDist <= 48))
          ) {
            pendingWrites.push([el, POS, '1']);
            activePos.add(el);
          }

          if (
            parent &&
            el.getAttribute(GRID) === 'child' &&
            parent.getAttribute(GRID) === 'parent' &&
            !isCardLayout &&
            !hasStartSib &&
            !hasEndSib &&
            isMainShellEl
          ) {
            activeGrid.add(el);
            activeGrid.add(parent);
          }

          el = parent;
        }
      }

      for (let i = 0; i < pendingWrites.length; i += 1) {
        const w = pendingWrites[i];
        setAttr(w[0], w[1], w[2]);
      }

      document.querySelectorAll('[' + MARK + ']').forEach((node) => {
        if (!activeMarked.has(node)) delAttr(node, MARK);
      });
      document.querySelectorAll('[' + FLUSH + ']').forEach((node) => {
        if (!activeFlush.has(node)) delAttr(node, FLUSH);
      });
      document.querySelectorAll('[' + WIDE + ']').forEach((node) => {
        if (!activeWide.has(node)) delAttr(node, WIDE);
      });
      document.querySelectorAll('[' + POS + ']').forEach((node) => {
        if (!activePos.has(node)) delAttr(node, POS);
      });
      document.querySelectorAll('[' + GRID + ']').forEach((node) => {
        if (!activeGrid.has(node)) delAttr(node, GRID);
      });

      // Портальные тултипы/поповеры TikTok («Предложения Киберпонедельника…»),
      // привязанные к скрытому левому сайдбару (rect = 0,0), улетают в левый верхний
      // угол поверх страницы. Прячем их через visibility/opacity, сохраняя координаты
      // для повторной проверки, если поповер позже переедет к видимому элементу.
      const hasHiddenNav = Boolean(
        document.querySelector(
          '[' + MARK + '="1"], [data-octo-md3-surface="sidenav"], [class*="DivSideNavContainer"]',
        ),
      );
      const tips = document.querySelectorAll(
        '[role="tooltip"], [class*="TUXTooltip-tooltip"], [class*="TUXTooltip-content"], [class*="TUXPopover-content"], [data-floating-ui-portal] > *',
      );
      for (const tip of tips) {
        if (isOctoEl(tip) || tip.closest('[id^="octo-"], [role="dialog"], [aria-modal="true"]')) {
          continue;
        }
        const tr = tip.getBoundingClientRect();
        let linkedToHidden = false;
        if (tip.id) {
          const safeId =
            typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
              ? CSS.escape(tip.id)
              : tip.id.replace(/[^a-zA-Z0-9_-]/g, '');
          const ref = safeId
            ? document.querySelector('[aria-describedby~="' + safeId + '"]')
            : null;
          if (ref) {
            const rr = ref.getBoundingClientRect();
            if (
              ref.closest(
                '[' +
                  MARK +
                  '="1"], [data-octo-md3-surface="sidenav"], [class*="DivSideNavContainer"]',
              ) ||
              (rr.width === 0 && rr.height === 0)
            ) {
              linkedToHidden = true;
            }
          }
        }
        const pinnedCorner =
          hasHiddenNav &&
          tr.width > 0 &&
          tr.height > 0 &&
          tr.width < vw * 0.65 &&
          startEdge(tr) <= 24 &&
          tr.top <= 24;
        if (linkedToHidden || pinnedCorner) setAttr(tip, ORPHAN_TIP, '1');
        else delAttr(tip, ORPHAN_TIP);
      }
    } finally {
      scanning = false;
    }
    if (layoutChanged && depth < 2) scan(depth + 1);
  };

  if (!window.__octoNativeNavHide) {
    const IGNORE_MUTATION_SCOPE =
      '[class*="SeekBar"], [class*="ProgressBar"], [role="slider"], [data-octo-md3-surface="player-seekbar"], [data-octo-md3-surface="player-controls"], [class*="DivVideoControlBottom"], [class*="DivPlayerControls"], [class*="DivBottomControls"], [class*="DivMediaControl"], [class*="DivControlBottom"], [class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [class*="xgplayer"], [class*="DivBrowserModeContainer"], [class*="DivVideoDetailContainer"], [class*="Loading" i], [class*="Spinner" i], [data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [class*="DivItemContainerV2"], [class*="DivCommentList"]';
    const FEED_ADDED_IGNORE =
      'article[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [class*="DivItemContainerV2"], [class*="DivCommentItemContainer"]';
    const LAYOUT_ATTR_TARGET =
      '[' +
      MARK +
      '], [' +
      FLUSH +
      '], [' +
      WIDE +
      '], [' +
      POS +
      '], [' +
      GRID +
      '], [data-octo-md3-surface="sidenav"], [class*="SideNav"], [class*="Sidebar"], [class*="Layout"], [class*="MainContainer"], [class*="BodyContainer"], [role="tooltip"], [class*="TUXTooltip"], [class*="TUXPopover"], [data-floating-ui-portal]';
    const SKIP_ADDED_TAGS = new Set(['SVG', 'PATH', 'VIDEO', 'IMG', 'CANVAS']);
    let timer = null;
    let scrolling = false;
    let scrollTimer = null;
    let dirtyWhileScrolling = false;
    const isUiOccluded = () =>
      document.visibilityState === 'hidden' ||
      Boolean(document.fullscreenElement) ||
      Boolean(document.documentElement?.hasAttribute('data-octo-pip'));
    const isSwiping = () => scrolling || Date.now() < (Number(window.__octoSwipeUntil) || 0);
    const schedule = () => {
      if (isUiOccluded()) {
        dirtyWhileHidden = true;
        return;
      }
      if (isSwiping()) {
        dirtyWhileScrolling = true;
        if (Date.now() < (Number(window.__octoSwipeUntil) || 0) && !scrollTimer) onScroll();
        return;
      }
      if (timer || scanning) return;
      const missingNavHide =
        !isChatRoute() &&
        !document.querySelector('[' + MARK + '="1"], [data-octo-md3-surface="sidenav"]') &&
        Boolean(document.querySelector('[data-e2e^="nav-"]'));
      const elapsed = Date.now() - lastScanAt;
      const delay = missingNavHide ? 0 : elapsed < 400 ? Math.max(180, 400 - elapsed) : 180;
      timer = setTimeout(() => {
        timer = null;
        if (isUiOccluded()) {
          dirtyWhileHidden = true;
          return;
        }
        if (isSwiping()) {
          dirtyWhileScrolling = true;
          if (Date.now() < (Number(window.__octoSwipeUntil) || 0) && !scrollTimer) onScroll();
          return;
        }
        scan();
      }, delay);
    };
    const onScroll = () => {
      scrolling = true;
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        scrolling = false;
        scrollTimer = null;
        if (dirtyWhileScrolling) {
          dirtyWhileScrolling = false;
          schedule();
        }
      }, 380);
    };
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('wheel', onScroll, { passive: true, capture: true });
    const root = document.documentElement || document.body;
    if (root) {
      const obs = new MutationObserver((mutations) => {
        if (scanning) return;
        if (isSwiping()) {
          dirtyWhileScrolling = true;
          if (!scrollTimer) onScroll();
          return;
        }
        for (const m of mutations) {
          const t = m.target;
          if (t instanceof Element) {
            if (isOctoEl(t) || t.closest(IGNORE_MUTATION_SCOPE)) continue;
          }
          if (m.type === 'childList' && m.addedNodes.length) {
            for (const node of m.addedNodes) {
              if (
                node.nodeType === 1 &&
                !isOctoEl(node) &&
                !SKIP_ADDED_TAGS.has(node.tagName) &&
                !node.matches?.(FEED_ADDED_IGNORE) &&
                !(
                  node.querySelector &&
                  node.querySelector(FEED_ADDED_IGNORE) &&
                  !node.matches?.(
                    'nav, aside, [class*="SideNav"], [class*="Sidebar"], [data-e2e^="nav-"]',
                  ) &&
                  !node.querySelector(
                    'nav, aside, [class*="SideNav"], [class*="Sidebar"], [data-e2e^="nav-"]',
                  )
                )
              ) {
                schedule();
                return;
              }
            }
            continue;
          }
          if (m.type === 'attributes' && t instanceof Element) {
            if (m.attributeName === 'data-octo-md3-chat-layout') {
              schedule();
              return;
            }
            if (
              t === document.documentElement ||
              t === document.body ||
              t.id === 'app' ||
              t.id === 'root' ||
              t.parentElement?.id === 'app' ||
              t.parentElement?.id === 'root' ||
              t.matches(LAYOUT_ATTR_TARGET)
            ) {
              schedule();
              return;
            }
          }
        }
      });
      obs.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'data-octo-md3-chat-layout'],
      });
    }
    const onOccludeResume = () => {
      if (!isUiOccluded() && dirtyWhileHidden) {
        dirtyWhileHidden = false;
        schedule();
      }
    };
    document.addEventListener('visibilitychange', onOccludeResume);
    document.addEventListener('fullscreenchange', onOccludeResume, true);
    document.addEventListener('octo-pip-change', onOccludeResume);
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('popstate', schedule, { passive: true });
    window.__octoNativeNavHide = { scan };
  }
  scan();
  return 1;
}
