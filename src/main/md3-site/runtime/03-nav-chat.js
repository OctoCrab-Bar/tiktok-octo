const findSidebars = () => {
  const result = new Set(
    Array.from(document.querySelectorAll('[class*="DivSideNavContainer"]')).filter(
      (el) =>
        !el.matches(CHAT_CONTAINER_GUARD_SELECTOR) &&
        !el.closest(CHAT_GUARD_SELECTOR) &&
        !el.querySelector(CHAT_CONTAINER_GUARD_SELECTOR),
    ),
  );
  const onChatPage = isMessagesTopPage() || isMessagesRoute();
  const navSelector = onChatPage
    ? FEED_NAV_ANCHOR_SELECTOR
    : '[data-e2e^="nav-"], a[href="/foryou"], a[href="/explore"], a[href="/following"], a[href="/friends"], a[href="/live"], a[href="/messages"], a[href="/upload"]';
  const navAnchors = Array.from(document.querySelectorAll(navSelector)).filter((el) => {
    if (
      isOctoEl(el) ||
      el.closest(
        '[' +
          SURFACE +
          '="drawer"], [role="dialog"], header, [role="banner"], ' +
          CHAT_GUARD_SELECTOR,
      )
    ) {
      return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.left <= 320;
  });

  if (navAnchors.length >= 3) {
    for (const anchor of navAnchors) {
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
          cur.matches(
            'main, [role="main"], .live-room-container, ' + CHAT_CONTAINER_GUARD_SELECTOR,
          ) ||
          cur.querySelector(
            'main, [role="main"], [data-e2e="live-room-content"], video, iframe[src*="business"], iframe[src*="messages"], ' +
              CHAT_CONTAINER_GUARD_SELECTOR,
          )
        ) {
          break;
        }
        const r = cur.getBoundingClientRect();
        if (r.width > 360) break;
        if (r.left <= 24 && r.width >= 48 && r.height >= 260) {
          const count = navAnchors.filter((a) => cur.contains(a)).length;
          if (count >= 3) picked = cur;
        }
        cur = cur.parentElement;
      }
      if (picked) {
        result.add(picked);
        break;
      }
    }
  }

  // Не снимаем пометку sidenav с уже скрытого по CSS меню (display: none даёт 0×0).
  for (const prev of document.querySelectorAll(
    '[' + SURFACE + '="sidenav"], [data-octo-native-sidenav="1"]',
  )) {
    if (result.has(prev)) continue;
    if (
      isOctoEl(prev) ||
      prev.matches(
        'main, [role="main"], .live-room-container, [' +
          SURFACE +
          '="drawer"], [role="dialog"], header, [role="banner"], ' +
          CHAT_CONTAINER_GUARD_SELECTOR,
      ) ||
      prev.closest(
        '[' +
          SURFACE +
          '="drawer"], [role="dialog"], header, [role="banner"], ' +
          CHAT_GUARD_SELECTOR,
      ) ||
      prev.querySelector(
        'main, [role="main"], [data-e2e="live-room-content"], video, iframe[src*="business"], iframe[src*="messages"], ' +
          CHAT_CONTAINER_GUARD_SELECTOR,
      )
    ) {
      continue;
    }
    const pr = prev.getBoundingClientRect();
    const prevHidden =
      prev.getAttribute('data-octo-native-sidenav') === '1' ||
      getComputedStyle(prev).display === 'none' ||
      (pr.width === 0 && pr.height === 0);
    if (!prevHidden) continue;
    const hiddenAnchors = Array.from(prev.querySelectorAll(navSelector)).filter(
      (el) =>
        !isOctoEl(el) &&
        !el.closest(
          '[' +
            SURFACE +
            '="drawer"], [role="dialog"], header, [role="banner"], ' +
            CHAT_GUARD_SELECTOR,
        ),
    );
    if (hiddenAnchors.length >= 3) {
      result.add(prev);
    }
  }

  document.querySelectorAll('[' + SURFACE + '="sidenav"]').forEach((el) => {
    if (!result.has(el)) delSurfaceAttr(el);
  });
  for (const el of result) {
    setSurfaceAttr(el, 'sidenav');
  }
  return Array.from(result);
};

const syncRailState = (sidebar) => {
  const sRect = sidebar.getBoundingClientRect();
  if (sRect.width > 0 && sRect.width < 120) {
    setAttrIfDiff(sidebar, 'data-octo-md3-rail', 'collapsed');
  } else {
    delAttrIfSet(sidebar, 'data-octo-md3-rail');
  }
  return sRect;
};

const isExplicitSearchItem = (item, itemClass, itemE2e, itemLabel) =>
  Boolean(item.closest('[data-e2e="search-box"], form[action*="/search"]')) ||
  /Search/i.test(itemClass) ||
  /search/i.test(itemE2e) ||
  /^(?:search|поиск)$/i.test(itemLabel);

const isExplicitToggleItem = (item, itemClass, itemE2e, itemLabel) => {
  const toggleHint = (
    item.getAttribute('aria-label') ||
    item.getAttribute('title') ||
    item.getAttribute('data-original-title') ||
    ''
  ).trim();
  return (
    !itemE2e.startsWith('nav-') &&
    (/^(?:expand|collapse)\s*sidebar$/i.test(itemLabel) ||
      /^(?:развернуть|свернуть)\s+боковую\s+панель$/i.test(itemLabel) ||
      /(?:развернуть|свернуть)\s+боковую|(?:expand|collapse)\s*side\s*bar/i.test(toggleHint) ||
      /(?:side[-_]?nav|sidebar)[-_]?(?:toggle|collapse|expand)|(?:toggle|collapse|expand)[-_]?(?:side[-_]?nav|sidebar)/i.test(
        itemClass + ' ' + itemE2e,
      ))
  );
};

const syncSidebarNav = () => {
  const sidebars = findSidebars();
  const nextLogos = new Set();
  for (const sidebar of sidebars) {
    if (
      sidebar.getAttribute('data-octo-native-sidenav') === '1' ||
      getComputedStyle(sidebar).display === 'none'
    ) {
      continue;
    }
    if (!observedRails.has(sidebar) && typeof ResizeObserver !== 'undefined') {
      observedRails.add(sidebar);
      if (!railObserver) {
        railObserver = new ResizeObserver((entries) => {
          let changedVisible = false;
          for (const entry of entries) {
            const sRect = syncRailState(entry.target);
            if (sRect.width > 0) changedVisible = true;
          }
          if (changedVisible) scheduleScan();
        });
      }
      railObserver.observe(sidebar);
    }
    syncRailState(sidebar);

    const firstNavAnchor =
      sidebar.querySelector('[data-e2e="nav-foryou"]') ||
      Array.from(sidebar.querySelectorAll('a[href="/foryou"], a[href="/"]')).find(
        (el) =>
          el.getAttribute('data-e2e') !== 'tiktok-logo' &&
          !el.querySelector('[data-e2e="tiktok-logo"]'),
      ) ||
      null;
    const firstNavTop = firstNavAnchor ? firstNavAnchor.getBoundingClientRect().top : Infinity;

    const nextSideSurfaces = new Map();
    const nextToggleAbs = new Set();
    const nextCreatorPos = new Map();
    const nextNavState = new Map();
    const nextPosState = new Map();
    const nextNavIcons = new Map();
    const headerSeeds = [];
    const items = sidebar.querySelectorAll('a, button, [role="button"]');
    const itemEntries = [];
    const explicitSearchRects = [];
    const groupItems = [];
    const creatorItems = [];
    const visualsToCheck = [];

    for (const item of items) {
      if (item.getAttribute('data-e2e') === 'tiktok-logo') {
        headerSeeds.push(item);
        continue;
      }
      if (item.querySelector('[data-e2e="tiktok-logo"]')) {
        nextLogos.add(item);
        headerSeeds.push(item);
        continue;
      }
      if (item.closest('[' + SURFACE + '="drawer"]')) {
        continue;
      }
      const outerItem = item.parentElement?.closest('a, button, [role="button"]');
      if (
        outerItem &&
        sidebar.contains(outerItem) &&
        outerItem.getAttribute('data-e2e') !== 'tiktok-logo'
      ) {
        continue;
      }

      const itemRect = item.getBoundingClientRect();
      const itemClass = typeof item.className === 'string' ? item.className : '';
      const itemE2e = item.getAttribute('data-e2e') || '';
      const itemLabel = (item.getAttribute('aria-label') || item.textContent || '').trim();
      const explicitSearch = isExplicitSearchItem(item, itemClass, itemE2e, itemLabel);
      if (explicitSearch && itemRect.height > 0) explicitSearchRects.push(itemRect);
      itemEntries.push({ item, itemRect, itemClass, itemE2e, itemLabel, explicitSearch });
    }

    for (const entry of itemEntries) {
      const { item, itemRect, itemClass, itemE2e, itemLabel, explicitSearch } = entry;
      const topControlAboveNav =
        !itemE2e.startsWith('nav-') &&
        firstNavTop < Infinity &&
        itemRect.height > 0 &&
        itemRect.bottom <= firstNavTop + 4;
      const hasSearchBelow =
        topControlAboveNav && explicitSearchRects.some((r) => r.top >= itemRect.bottom - 2);
      const isToggleItem =
        !explicitSearch &&
        (isExplicitToggleItem(item, itemClass, itemE2e, itemLabel) || hasSearchBelow);
      if (isToggleItem) {
        nextSideSurfaces.set(item, 'sidenav-toggle');
        headerSeeds.push(item);
        if (getComputedStyle(item).position === 'absolute') nextToggleAbs.add(item);
        continue;
      }

      const isSearchItem = explicitSearch || (item.tagName === 'BUTTON' && topControlAboveNav);
      if (isSearchItem) {
        if (!item.closest('[data-e2e="search-box"], form[action*="/search"]')) {
          nextSideSurfaces.set(item, 'sidenav-search');
        }
        continue;
      }

      const isNavControl =
        itemE2e.startsWith('nav-') ||
        Boolean(item.querySelector('[data-e2e^="nav-"]')) ||
        /^(?:profile|профиль)$/i.test(itemLabel);
      const hasAvatarImg = Array.from(item.querySelectorAll('img')).some((img) => {
        if (img.hasAttribute('data-octo-brand-img')) return false;
        const ir = img.getBoundingClientRect();
        return ir.width >= 16 && ir.width <= 64 && ir.height >= 16 && ir.height <= 64;
      });
      const isCreatorItem =
        !isNavControl &&
        (Boolean(item.closest('[class*="DivUserContainer"], [class*="DivAccountItem"]')) ||
          hasAvatarImg ||
          (item instanceof HTMLAnchorElement &&
            /^\/@[^/]+\/live/i.test(safeUrlPathname(item.href))));
      if (isCreatorItem) {
        if (itemRect.width > 0 && itemRect.height > 0) {
          nextSideSurfaces.set(item, 'sidenav-creator');
          creatorItems.push({ el: item, rect: itemRect });
        }
        continue;
      }

      const isFooterItem =
        Boolean(
          item.closest(
            '[class*="Coin" i], [class*="Recharge" i], [class*="Promote" i], [class*="Footer"]',
          ),
        ) ||
        /Coin|Recharge|Promote/i.test(itemClass) ||
        /coin|recharge|promote/i.test(itemE2e) ||
        (item instanceof HTMLAnchorElement && /\/(?:coin|recharge)/i.test(item.pathname || '')) ||
        (item.tagName === 'BUTTON' &&
          /TUXButton--primary/i.test(itemClass) &&
          !item.closest('[class*="Login" i]') &&
          !/login/i.test(itemE2e) &&
          itemRect.top > firstNavTop + 120);
      if (isFooterItem) {
        nextSideSurfaces.set(item, 'sidenav-footer');
        continue;
      }

      let active =
        item.getAttribute('aria-current') === 'page' ||
        item.getAttribute('aria-selected') === 'true' ||
        item.getAttribute('data-active') === 'true' ||
        Boolean(
          item.querySelector('[aria-current="page"], [aria-selected="true"], [data-active="true"]'),
        ) ||
        isTikTokRed(getComputedStyle(item).color) ||
        matchesRoute(item);

      if (!active) {
        const innerTargets = item.querySelectorAll('a, [data-e2e^="nav-"]');
        for (const target of innerTargets) {
          if (matchesRoute(target)) {
            active = true;
            break;
          }
        }
      }

      const itemKey =
        (active ? '1' : '0') +
        '|' +
        (item.getAttribute('class') || '') +
        '|' +
        (item.getAttribute('aria-current') || '');
      const visuals = item.querySelectorAll('svg, svg path, span');
      for (const node of visuals) {
        if (isTikTokRedAttr(node)) {
          nextNavIcons.set(node, 'active');
          active = true;
          continue;
        }
        const nodeKey =
          itemKey +
          '|' +
          (node.getAttribute('class') || '') +
          '|' +
          (node.getAttribute('fill') || '');
        if (node.getAttribute(ICON) === 'active' && node.dataset.octoMd3NavKey === nodeKey) {
          nextNavIcons.set(node, 'active');
          continue;
        }
        visualsToCheck.push({ node, item, nodeKey });
      }

      if (active) nextNavState.set(item, 'active');

      if (
        !item.closest('[' + SURFACE + '="drawer"], [class*="Login" i]') &&
        (isNavControl || !/Account|User|Login/i.test(itemClass)) &&
        !/login/i.test(itemE2e)
      ) {
        if (itemRect.width > 0 && itemRect.height > 0) {
          groupItems.push({ el: item, rect: itemRect });
        }
      }
    }

    // Batch-check only visuals whose key changed or aren't already active
    const resetForRead = [];
    for (const entry of visualsToCheck) {
      if (entry.node.hasAttribute(ICON)) {
        entry.node.removeAttribute(ICON);
        resetForRead.push(entry);
      }
    }
    for (const entry of visualsToCheck) {
      const style = getComputedStyle(entry.node);
      entry.node.dataset.octoMd3NavKey = entry.nodeKey;
      if (isTikTokRed(style.color) || isTikTokRed(style.fill)) {
        nextNavIcons.set(entry.node, 'active');
        nextNavState.set(entry.item, 'active');
      }
    }
    for (const entry of resetForRead) {
      if (nextNavIcons.has(entry.node)) entry.node.setAttribute(ICON, 'active');
    }

    if (creatorItems.length === 1) {
      nextCreatorPos.set(creatorItems[0].el, 'single');
    } else if (creatorItems.length > 1) {
      creatorItems.forEach((entry, idx) => {
        nextCreatorPos.set(
          entry.el,
          idx === 0 ? 'first' : idx === creatorItems.length - 1 ? 'last' : 'mid',
        );
      });
    }

    // Разделяем пункты сайдбара на непрерывные вертикальные группы (разрыв > 18px)
    const clusters = [];
    for (const entry of groupItems) {
      const lastCluster = clusters[clusters.length - 1];
      const prev = lastCluster?.[lastCluster.length - 1];
      if (prev && entry.rect.top - prev.rect.bottom <= 18) {
        lastCluster.push(entry);
      } else {
        clusters.push([entry]);
      }
    }
    const findNavSlot = (item, sidebarEl) => {
      let slot = item;
      let cur = item.parentElement;
      const ir = item.getBoundingClientRect();
      for (
        let depth = 0;
        depth < 5 && cur && cur !== sidebarEl && cur !== document.body;
        depth += 1
      ) {
        if (cur.matches('nav, ul, [class*="Scroll"]')) break;
        const hasSiblingControl = Array.from(
          cur.querySelectorAll('a, button, [role="button"]'),
        ).some((n) => n !== item && !item.contains(n) && !n.contains(item));
        if (hasSiblingControl) break;
        const cr = cur.getBoundingClientRect();
        if (cr.height > ir.height + 24) break;
        slot = cur;
        cur = cur.parentElement;
      }
      return slot;
    };

    const nextNavSlots = new Map();
    const nextNavSlotParents = new Set();
    for (const cluster of clusters) {
      if (cluster.length === 1) {
        const el = cluster[0].el;
        nextPosState.set(el, 'single');
        const slot = findNavSlot(el, sidebar);
        nextNavSlots.set(slot, slot === el ? 'self' : 'wrapper');
        if (slot.parentElement) nextNavSlotParents.add(slot.parentElement);
      } else {
        cluster.forEach((entry, idx) => {
          const role = idx === 0 ? 'first' : idx === cluster.length - 1 ? 'last' : 'mid';
          nextPosState.set(entry.el, role);
          const slot = findNavSlot(entry.el, sidebar);
          nextNavSlots.set(slot, slot === entry.el ? 'self' : 'wrapper');
          if (slot.parentElement) nextNavSlotParents.add(slot.parentElement);
        });
      }
    }

    for (const seed of headerSeeds) {
      let bestHeader = null;
      let cur = seed.parentElement;
      while (cur && cur !== sidebar) {
        if (
          (firstNavAnchor && cur.contains(firstNavAnchor)) ||
          cur.querySelector(
            '[data-e2e^="nav-"], [data-e2e="search-box"], [data-e2e="search-button"], [class*="Search"]',
          ) ||
          Array.from(nextSideSurfaces.entries()).some(
            ([el, role]) => role === 'sidenav-search' && cur.contains(el),
          )
        ) {
          break;
        }
        bestHeader = cur;
        cur = cur.parentElement;
      }
      if (bestHeader && bestHeader.getBoundingClientRect().height <= 120) {
        nextSideSurfaces.set(bestHeader, 'sidenav-header');
      }
    }

    // Diff-apply all sidebar attributes after reads
    sidebar
      .querySelectorAll(
        '[' +
          SURFACE +
          '="sidenav-search"], [' +
          SURFACE +
          '="sidenav-toggle"], [' +
          SURFACE +
          '="sidenav-header"], [' +
          SURFACE +
          '="sidenav-creator"], [' +
          SURFACE +
          '="sidenav-footer"]',
      )
      .forEach((el) => {
        if (!nextSideSurfaces.has(el)) delSurfaceAttr(el);
      });
    for (const [el, val] of nextSideSurfaces) setSurfaceAttr(el, val);

    sidebar.querySelectorAll('[data-octo-md3-toggle-abs]').forEach((el) => {
      if (!nextToggleAbs.has(el)) delAttrIfSet(el, 'data-octo-md3-toggle-abs');
    });
    for (const el of nextToggleAbs) setAttrIfDiff(el, 'data-octo-md3-toggle-abs', '1');

    sidebar.querySelectorAll('[data-octo-md3-creator-pos]').forEach((el) => {
      if (!nextCreatorPos.has(el)) delAttrIfSet(el, 'data-octo-md3-creator-pos');
    });
    for (const [el, val] of nextCreatorPos) setAttrIfDiff(el, 'data-octo-md3-creator-pos', val);

    sidebar.querySelectorAll('[' + NAV + ']').forEach((el) => {
      if (!nextNavState.has(el)) delAttrIfSet(el, NAV);
    });
    for (const [el, val] of nextNavState) setAttrIfDiff(el, NAV, val);

    sidebar.querySelectorAll('[' + POS + ']').forEach((el) => {
      if (!nextPosState.has(el)) delAttrIfSet(el, POS);
    });
    for (const [el, val] of nextPosState) setAttrIfDiff(el, POS, val);

    sidebar.querySelectorAll('[' + ICON + ']').forEach((el) => {
      if (!nextNavIcons.has(el)) delAttrIfSet(el, ICON);
    });
    for (const [el, val] of nextNavIcons) setAttrIfDiff(el, ICON, val);

    sidebar.querySelectorAll('[data-octo-md3-nav-slot]').forEach((el) => {
      if (!nextNavSlots.has(el)) delAttrIfSet(el, 'data-octo-md3-nav-slot');
    });
    for (const [slot, val] of nextNavSlots) setAttrIfDiff(slot, 'data-octo-md3-nav-slot', val);

    sidebar.querySelectorAll('[data-octo-md3-nav-slot-parent]').forEach((el) => {
      if (!nextNavSlotParents.has(el)) delAttrIfSet(el, 'data-octo-md3-nav-slot-parent');
    });
    for (const parent of nextNavSlotParents) {
      setAttrIfDiff(parent, 'data-octo-md3-nav-slot-parent', '1');
    }
  }

  document.querySelectorAll('[data-octo-md3-logo]').forEach((el) => {
    if (!nextLogos.has(el)) delAttrIfSet(el, 'data-octo-md3-logo');
  });
  for (const el of nextLogos) setAttrIfDiff(el, 'data-octo-md3-logo', '1');
};

const syncButtonGroups = (root) => {
  const btnSelector =
    ':scope > button:not([id^="octo-"]):not([class*="PlayOverlay"]):not([class*="VideoMask"]):not([class*="ClickArea"]):not([class*="ButtonActionItem"]):not([role="tab"]):not([role="menuitem"]):not([role="switch"]), :scope > a[role="button"]:not([id^="octo-"]):not([data-e2e="tiktok-logo"]):not([role="tab"]):not([role="menuitem"]), :scope > [class*="TUXButton"]:not([id^="octo-"])';
  const containers = new Set();
  root.querySelectorAll('button, a[role="button"], [class*="TUXButton"]').forEach((btn) => {
    if (
      isOctoEl(btn) ||
      isSkippedFeedEl(btn) ||
      isAvatarOrStoryTile(btn) ||
      btn.closest(
        '[class*="DivSideNavContainer"], [' +
          SURFACE +
          '="sidenav"], [' +
          SURFACE +
          '="drawer"], [class*="Player"], [class*="DivVideoWrapper"], [class*="SeekBar"], [class*="Control"], [class*="ActionBar"], [class*="DivActionItemContainer"], [class*="DivBottomCommentContainer"], [' +
          SCOPE_CINP +
          '], [' +
          SCOPE_CMT +
          '], [role="menu"], [role="listbox"], [class*="TUXPopover-content"], [role="dialog"] header, [role="dialog"] [class*="Header" i], [class*="TUXModal-content"] header, [class*="TUXModal-content"] [class*="Header" i]',
      ) ||
      btn.getAttribute(SURFACE) === 'player-more'
    ) {
      return;
    }
    if (btn.parentElement) containers.add(btn.parentElement);
  });

  const nextBtnGroup = new Map();
  const clearBtnGroup = [];
  for (const parent of containers) {
    if (isOctoEl(parent)) continue;
    const buttons = Array.from(parent.querySelectorAll(btnSelector)).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.height <= 64;
    });
    if (buttons.length < 2 || buttons.length > 6) {
      for (const el of buttons) {
        if (el.hasAttribute(BTN_GROUP)) clearBtnGroup.push(el);
      }
      continue;
    }

    const rects = buttons.map((el) => el.getBoundingClientRect());
    const horizontal = rects.every((r, i) => {
      if (i === 0) return true;
      const prev = rects[i - 1];
      const gap = r.left - prev.right;
      return Math.abs(r.top - prev.top) <= 8 && gap >= -2 && gap <= 18;
    });
    if (horizontal) {
      buttons.forEach((el, idx) => {
        nextBtnGroup.set(
          el,
          idx === 0 ? 'h-first' : idx === buttons.length - 1 ? 'h-last' : 'h-mid',
        );
      });
      continue;
    }

    const vertical = rects.every((r, i) => {
      if (i === 0) return true;
      const prev = rects[i - 1];
      const gap = r.top - prev.bottom;
      return Math.abs(r.left - prev.left) <= 8 && gap >= -2 && gap <= 16;
    });
    if (vertical) {
      buttons.forEach((el, idx) => {
        nextBtnGroup.set(
          el,
          idx === 0 ? 'v-first' : idx === buttons.length - 1 ? 'v-last' : 'v-mid',
        );
      });
    } else {
      for (const el of buttons) {
        if (el.hasAttribute(BTN_GROUP)) clearBtnGroup.push(el);
      }
    }
  }
  for (const el of clearBtnGroup) delAttrIfSet(el, BTN_GROUP);
  for (const [el, role] of nextBtnGroup) setAttrIfDiff(el, BTN_GROUP, role);
};

let lastLayoutFallbackAt = 0;
let layoutFallbackTimer = 0;
const clearChatClear = (el) => {
  if (!el) return;
  delAttrIfSet(el, CHAT_CLEAR);
  el.style.removeProperty('--octo-md-chat-clear');
  delete el.dataset.octoChatClearBase;
  delete el.dataset.octoChatClearDelta;
};

const syncMessagesLayout = () => {
  if (layoutFallbackTimer) {
    clearTimeout(layoutFallbackTimer);
    layoutFallbackTimer = 0;
  }
  if (!isMessagesTopPage()) {
    lastLayoutFallbackAt = 0;
    if (document.querySelector('[' + CHAT_LAYOUT + ']')) {
      document
        .querySelectorAll('[' + CHAT_LAYOUT + ']')
        .forEach((el) => delAttrIfSet(el, CHAT_LAYOUT));
    }
    if (document.querySelector('[' + CHAT_CLEAR + ']')) {
      document.querySelectorAll('[' + CHAT_CLEAR + ']').forEach(clearChatClear);
    }
    return;
  }

  const nextLayout = new Map();
  const isRtl = document.documentElement
    ? getComputedStyle(document.documentElement).direction === 'rtl'
    : false;
  const startEdge = (r, width) => (isRtl ? width - r.right : r.left);
  const mediaOrInputSelector =
    'iframe, img, video, canvas, input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"], button, a[href], [data-e2e="tiktok-logo"], [data-e2e^="nav-"]';
  const chatPaneSelector =
    '[class*="DivChatMain" i], [class*="DivMessageContainer" i], [class*="DivChatBox" i], [class*="ChatDetail" i], [class*="MessageDetail" i], [class*="ConversationDetail" i], [class*="ChatArea" i]';
  const isElVisible = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) <= 0.05) {
      return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const hasRealNav = (el) =>
    el.matches('[class*="DivSideNavContainer"], nav') &&
    Boolean(el.querySelector('[data-e2e^="nav-"], a[href]'));
  // Вложенный iframe (например, Business Suite, Studio или IM micro-app) проверяем
  // раньше всего остального, игнорируя невидимые/служебные 0x0 и мелкие виджеты.
  let workspace = null;
  const vw = window.innerWidth || document.documentElement?.clientWidth || 0;
  for (const frame of document.querySelectorAll('iframe')) {
    const src = frame.getAttribute('src') || '';
    const markedFrame = frame.getAttribute(CHAT_LAYOUT) === 'frame';
    if (!markedFrame && !isElVisible(frame)) continue;
    const r = frame.getBoundingClientRect();
    const isExplicitChatIframe =
      /(?:business-suite|business\.tiktok|web[-_]?dm|creator[-_]?center|tiktokstudio|seller|\/(?:messages|inbox|im)\b)/i.test(
        src,
      );
    const isLargeWorkspaceIframe =
      (!src ||
        /^about:(?:blank|srcdoc)$/i.test(src) ||
        /^blob:/i.test(src) ||
        /tiktok/i.test(src)) &&
      r.width >= Math.max(320, vw * 0.45) &&
      r.height >= 260 &&
      !frame.closest('header, [role="banner"], [role="dialog"]');
    const smallInsidePane = frame.closest(chatPaneSelector) && r.width < Math.max(320, vw * 0.45);
    if (smallInsidePane) continue;
    if (
      !markedFrame &&
      !(isExplicitChatIframe && r.width >= 200 && r.height >= 200) &&
      !isLargeWorkspaceIframe
    ) {
      continue;
    }
    workspace = frame;
    break;
  }

  const isEmptyPane = (el) => {
    if (!el || isOctoEl(el)) return false;
    if (el.matches('header, [role="banner"], [' + SURFACE + '="header"]')) return false;
    if (el.querySelector('iframe')) return false;
    if (
      hasRealNav(el) ||
      el.querySelector(
        '[class*="DivSideNavContainer"] [data-e2e^="nav-"], [class*="DivSideNavContainer"] a[href], nav a[href]',
      )
    ) {
      return false;
    }
    if (
      el.querySelector(
        '[data-e2e="chat-list-item"], [class*="DivConversationItem"], [class*="SessionList" i], [class*="ConversationList" i], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i], [role="button"], [role="link"]',
      )
    ) {
      return false;
    }
    if (el.querySelector(mediaOrInputSelector)) return false;
    return (el.textContent || '').trim().length === 0;
  };

  const hasVisibleSideNav = Array.from(
    document.querySelectorAll('[class*="DivSideNavContainer"]'),
  ).some((nav) => {
    if (
      nav.matches(CHAT_CONTAINER_GUARD_SELECTOR) ||
      nav.closest(CHAT_GUARD_SELECTOR) ||
      nav.querySelector(CHAT_CONTAINER_GUARD_SELECTOR)
    ) {
      return false;
    }
    const st = getComputedStyle(nav);
    if (st.display === 'none' || st.visibility === 'hidden') return false;
    const nr = nav.getBoundingClientRect();
    return (
      nr.width >= 48 &&
      nr.height >= 200 &&
      Boolean(nav.querySelector('[data-e2e^="nav-"], a[href]'))
    );
  });

  if (!workspace) {
    for (const candidate of document.querySelectorAll(
      '[class*="SessionList" i], [class*="ConversationList" i], [class*="DivConversationList" i], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i], [class*="DivInboxList" i]',
    )) {
      if (!isElVisible(candidate)) continue;
      if (candidate.clientWidth > 620 && candidate.querySelector('[class*="List" i]')) continue;
      if (
        candidate.querySelector(chatPaneSelector) &&
        candidate.querySelector(
          '[class*="ConversationList" i], [class*="SessionList" i], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i]',
        )
      ) {
        continue;
      }
      const r = candidate.getBoundingClientRect();
      const inManaged = Boolean(
        candidate.closest(
          '[' +
            CHAT_LAYOUT +
            '="host"], [' +
            CHAT_LAYOUT +
            '="host-flush"], [' +
            CHAT_LAYOUT +
            '="flush"]',
        ),
      );
      if (
        (r.left >= 180 || !hasVisibleSideNav || inManaged) &&
        r.width >= 200 &&
        r.height >= 240 &&
        (candidate.textContent || '').trim()
      ) {
        workspace = candidate;
        break;
      }
    }
  }

  if (!workspace) {
    const firstChatRow = document.querySelector('[data-e2e="chat-list-item"]');
    const fallbackRow =
      firstChatRow ||
      Array.from(
        document.querySelectorAll(
          '[role="list"] [role="listitem"], [role="listbox"] [role="option"]',
        ),
      ).find(
        (el) =>
          !el.closest(
            '[role="menu"], [role="dialog"], header, [role="banner"], [class*="DivSideNavContainer"], [' +
              SURFACE +
              '="sidenav"]',
          ) && isElVisible(el),
      );
    const listWrap = fallbackRow?.parentElement?.closest('div, ul, section, aside');
    if (listWrap && isElVisible(listWrap)) {
      const r = listWrap.getBoundingClientRect();
      if (r.width >= 200 && r.width <= 540 && r.height >= 200) workspace = listWrap;
    }
  }

  // Предыдущую эвристическую разметку переиспользуем только если она сама не является
  // пустой правой заглушкой диалога (💬) и всё ещё содержит список переписок.
  if (!workspace) {
    const sticky = document.querySelector(
      '[' + CHAT_LAYOUT + '="sidebar"], [' + CHAT_LAYOUT + '="list"]',
    );
    if (
      sticky &&
      sticky.isConnected &&
      sticky.clientHeight >= 200 &&
      !sticky.matches(chatPaneSelector) &&
      (sticky.textContent || '').trim()
    ) {
      workspace = sticky;
    }
  }

  const elapsedFallback = Date.now() - lastLayoutFallbackAt;
  if (!workspace && elapsedFallback < 250) {
    layoutFallbackTimer = setTimeout(syncMessagesLayout, Math.max(50, 250 - elapsedFallback));
  } else if (!workspace && elapsedFallback >= 250) {
    lastLayoutFallbackAt = Date.now();
    for (const candidate of document.querySelectorAll('div, section, aside, ul')) {
      if (
        !isElVisible(candidate) ||
        candidate.childElementCount < 2 ||
        candidate.clientWidth < 200 ||
        candidate.clientWidth > 520 ||
        candidate.clientHeight < 240 ||
        isOctoEl(candidate) ||
        candidate.matches(
          'header, [role="banner"], [class*="DivSideNavContainer"], [' +
            SURFACE +
            '="sidenav"], [role="dialog"], [role="menu"], ' +
            chatPaneSelector,
        ) ||
        candidate.closest(
          'header, [role="banner"], [class*="DivSideNavContainer"], [' +
            SURFACE +
            '="sidenav"], [role="dialog"], [role="menu"], ' +
            chatPaneSelector,
        )
      ) {
        continue;
      }
      const r = candidate.getBoundingClientRect();
      if (r.top < 0 || !(candidate.textContent || '').trim()) continue;
      const hasRightPane = Boolean(
        candidate.parentElement &&
        Array.from(candidate.parentElement.children).some((sib) => {
          if (sib === candidate || isOctoEl(sib) || !isElVisible(sib)) return false;
          if (sib.clientWidth < 200 || sib.clientHeight < 220) return false;
          const sr = sib.getBoundingClientRect();
          return sr.left >= r.right - 20;
        }),
      );
      if (hasRightPane) {
        workspace = candidate;
        break;
      }
      let rowCount = 0;
      for (const ch of candidate.children) {
        if (ch.clientWidth >= 180 && ch.clientHeight >= 36 && ch.clientHeight <= 140) rowCount += 1;
        if (rowCount >= 2) break;
      }
      if (rowCount >= 2) {
        workspace = candidate;
        break;
      }
    }
  }

  const hasFixedLeftRail = Array.from(document.querySelectorAll('div, nav, aside, section')).some(
    (el) => {
      if (
        isOctoEl(el) ||
        !isElVisible(el) ||
        el.matches(chatPaneSelector) ||
        el.closest('header, [role="banner"], [role="dialog"], [role="menu"]') ||
        el.querySelector(chatPaneSelector)
      ) {
        return false;
      }
      const st = getComputedStyle(el);
      if (st.position !== 'fixed' && st.position !== 'absolute') return false;
      const r = el.getBoundingClientRect();
      if (startEdge(r, vw) > 24 || r.width < 36 || r.width > 120 || r.height < 200) {
        return false;
      }
      if (el.querySelector('[data-e2e="chat-list-item"], [data-e2e="dm-new-conversation-item"]')) {
        return false;
      }
      return Boolean(el.querySelector('button, [role="button"], a[href], svg'));
    },
  );

  let columnRoot = null;
  let rightPane = null;
  let isFrame = false;

  if (workspace) {
    const wsRect = workspace.getBoundingClientRect();
    isFrame = workspace.tagName === 'IFRAME';
    columnRoot = workspace;
    if (!isFrame) {
      let probe = workspace;
      while (probe && probe !== document.body && probe !== document.documentElement) {
        const parent = probe.parentElement;
        if (!parent) break;
        const pr = probe.getBoundingClientRect();
        const sib = Array.from(parent.children).find((el) => {
          if (
            el === probe ||
            isOctoEl(el) ||
            el.getAttribute(CHAT_LAYOUT) === 'hidden' ||
            !isElVisible(el)
          ) {
            return false;
          }
          const sr = el.getBoundingClientRect();
          return sr.left >= pr.right - 24 && sr.width >= 200 && sr.height >= 200;
        });
        if (sib) {
          columnRoot = probe;
          rightPane = sib;
          break;
        }
        if (pr.width > 560) break;
        probe = parent;
      }
    }

    const rootTarget = isFrame ? workspace : columnRoot;
    const rootRect = rootTarget.getBoundingClientRect();
    const rootStyle = getComputedStyle(rootTarget);
    const rootOutOfFlow = rootStyle.position === 'fixed' || rootStyle.position === 'absolute';
    const alreadyManaged =
      workspace.getAttribute(CHAT_LAYOUT) === 'frame' ||
      Boolean(
        rootTarget.closest(
          '[' +
            CHAT_LAYOUT +
            '="host"], [' +
            CHAT_LAYOUT +
            '="host-flush"], [' +
            CHAT_LAYOUT +
            '="flush"], [' +
            CHAT_LAYOUT +
            '="sidebar"]',
        ),
      );
    let constrainedAncestor =
      !hasVisibleSideNav && !hasFixedLeftRail && !rootOutOfFlow && rootRect.left >= 12;
    if (!constrainedAncestor && !hasVisibleSideNav && !hasFixedLeftRail && !rootOutOfFlow) {
      let probe = rootTarget.parentElement;
      while (probe && probe !== document.body && probe !== document.documentElement) {
        const pr = probe.getBoundingClientRect();
        const pst = getComputedStyle(probe);
        if (
          pr.width < vw - 20 ||
          (pst.maxWidth && pst.maxWidth !== 'none') ||
          parseFloat(pst.marginLeft) >= 16 ||
          parseFloat(pst.marginRight) >= 16 ||
          parseFloat(pst.paddingLeft) >= 48 ||
          parseFloat(pst.paddingRight) >= 48
        ) {
          constrainedAncestor = true;
          break;
        }
        probe = probe.parentElement;
      }
    }

    if (
      isFrame ||
      Boolean(rightPane) ||
      rootRect.left >= 180 ||
      alreadyManaged ||
      constrainedAncestor
    ) {
      const ancestors = [];
      let anyHidden = false;
      let anyFlushed = false;
      let cur = rootTarget;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const parent = cur.parentElement;
        if (!parent) break;
        const cr = cur.getBoundingClientRect();
        const pr = parent.getBoundingClientRect();
        const hasHorizSibling = Array.from(parent.children).some((sibling) => {
          if (
            sibling === cur ||
            isOctoEl(sibling) ||
            nextLayout.get(sibling) === 'hidden' ||
            !isElVisible(sibling)
          ) {
            return false;
          }
          const sr = sibling.getBoundingClientRect();
          return (
            sr.width >= 160 &&
            sr.height >= 200 &&
            (sr.left >= cr.right - 24 || sr.right <= cr.left + 24)
          );
        });
        // Соседние пустые панели скрываем только при активном iframe (например Business Suite):
        // в обычном /messages загружающаяся или пустая левая колонка со списком не должна
        // получать display: none, иначе список переписок пропадает полностью.
        if (isFrame) {
          for (const sibling of parent.children) {
            if (sibling === cur || isOctoEl(sibling)) continue;
            const wasHidden = sibling.getAttribute(CHAT_LAYOUT) === 'hidden';
            if (!wasHidden) {
              const sr = sibling.getBoundingClientRect();
              const onLeft = sr.right <= wsRect.left + 20;
              const onRight = cur !== workspace && sr.left >= wsRect.right - 20;
              if (sr.width < 32 || sr.height < 200 || (!onLeft && !onRight)) continue;
            }
            if (isEmptyPane(sibling)) {
              nextLayout.set(sibling, 'hidden');
              anyHidden = true;
            }
          }
        }
        if (cur !== rootTarget && !(hasHorizSibling && cr.width < pr.width - 120)) {
          ancestors.push(cur);
        }
        cur = parent;
      }

      if (isFrame) {
        nextLayout.set(workspace, 'frame');
      } else {
        const colParent = columnRoot.parentElement;
        const colParentStyle = colParent ? getComputedStyle(colParent) : null;
        const rightPaneStyle = rightPane ? getComputedStyle(rightPane) : null;
        const inHorizFlex = Boolean(
          colParentStyle &&
          (colParentStyle.display === 'flex' || colParentStyle.display === 'inline-flex') &&
          !String(colParentStyle.flexDirection || '').startsWith('column') &&
          !rootOutOfFlow &&
          rightPaneStyle &&
          rightPaneStyle.position !== 'fixed' &&
          rightPaneStyle.position !== 'absolute',
        );
        let hasWiderChild = columnRoot.scrollWidth > 352;
        if (!hasWiderChild && inHorizFlex) {
          for (const child of columnRoot.querySelectorAll('div, section, aside, ul')) {
            if (!isElVisible(child)) continue;
            const cr = child.getBoundingClientRect();
            if (cr.width < 120 || cr.height < 120) continue;
            const overflows = isRtl
              ? cr.left < rootRect.right - 352
              : cr.right > rootRect.left + 352;
            if (overflows) {
              hasWiderChild = true;
              break;
            }
          }
        }
        if (
          inHorizFlex &&
          !hasWiderChild &&
          window.innerWidth >= 820 &&
          rootRect.width >= 240 &&
          rootRect.width < 460 &&
          rightPane
        ) {
          const wasSidebar = columnRoot.getAttribute(CHAT_LAYOUT) === 'sidebar';
          const needSidebar = rootRect.width < 348 || (wasSidebar && rootRect.width <= 350);
          nextLayout.set(columnRoot, needSidebar ? 'sidebar' : 'list');
          nextLayout.set(rightPane, 'main');
          if (columnRoot !== workspace) nextLayout.set(workspace, 'list');
        } else {
          nextLayout.set(columnRoot, 'list');
          if (columnRoot !== workspace) nextLayout.set(workspace, 'list');
          if (rightPane) nextLayout.set(rightPane, 'main');
        }
      }

      if (!hasVisibleSideNav && !hasFixedLeftRail && !rootOutOfFlow) {
        let node = rootTarget.parentElement;
        while (node && node !== document.body && node !== document.documentElement) {
          const prevLayout = node.getAttribute(CHAT_LAYOUT);
          if (prevLayout === 'flush' || prevLayout === 'host-flush') {
            nextLayout.set(node, 'flush');
            anyFlushed = true;
          } else {
            const st = getComputedStyle(node);
            if (
              parseFloat(st.marginLeft) >= 24 ||
              parseFloat(st.marginRight) >= 24 ||
              parseFloat(st.paddingLeft) >= 48 ||
              parseFloat(st.paddingRight) >= 48
            ) {
              nextLayout.set(node, 'flush');
              anyFlushed = true;
            }
          }
          node = node.parentElement;
        }
      }

      if (
        isFrame ||
        (!hasFixedLeftRail && !rootOutOfFlow && (anyHidden || anyFlushed || constrainedAncestor))
      ) {
        for (const el of ancestors) {
          nextLayout.set(el, nextLayout.get(el) === 'flush' ? 'host-flush' : 'host');
        }
      }
    }
  }

  document.querySelectorAll('[' + CHAT_LAYOUT + ']').forEach((el) => {
    if (!nextLayout.has(el)) delAttrIfSet(el, CHAT_LAYOUT);
  });
  for (const [el, val] of nextLayout) setAttrIfDiff(el, CHAT_LAYOUT, val);

  let clearedMain = null;
  if (!isFrame) {
    let listBox = columnRoot && !columnRoot.matches(chatPaneSelector) ? columnRoot : null;
    if (!listBox) {
      const listCand = document.querySelector(
        '[data-e2e="dm-new-conversation-list"], [class*="ConversationList" i], [class*="SessionList" i], [class*="DivConversationList" i], [class*="ChatList" i], [class*="InboxList" i]',
      );
      if (listCand && isElVisible(listCand)) {
        const lr = listCand.getBoundingClientRect();
        if (lr.width >= 180 && lr.width <= 480 && lr.height >= 200) listBox = listCand;
      }
    }
    if (listBox) {
      let mainBox =
        rightPane &&
        rightPane !== listBox &&
        !rightPane.contains(listBox) &&
        !listBox.contains(rightPane)
          ? rightPane
          : null;
      if (!mainBox) {
        const explicitMain = document.querySelector(
          '[' + CHAT_LAYOUT + '="main"], ' + chatPaneSelector,
        );
        if (
          explicitMain &&
          isElVisible(explicitMain) &&
          explicitMain !== listBox &&
          !explicitMain.contains(listBox) &&
          !listBox.contains(explicitMain)
        ) {
          mainBox = explicitMain;
        }
      }
      if (!mainBox) {
        const threadAnchor = document.querySelector(
          '[data-e2e="dm-new-message-list"], [data-e2e="message-input-area"]',
        );
        let cur = threadAnchor;
        let best = null;
        while (
          cur &&
          cur !== document.body &&
          cur !== document.documentElement &&
          cur.id !== 'app' &&
          cur.id !== 'root'
        ) {
          if (cur === listBox || cur.contains(listBox)) break;
          const cr = cur.getBoundingClientRect();
          if (cr.height >= 200 && cr.width >= 200) best = cur;
          cur = cur.parentElement;
        }
        if (best && !listBox.contains(best)) mainBox = best;
      }

      if (mainBox) {
        const listRect = listBox.getBoundingClientRect();
        let effectiveListEnd = isRtl ? listRect.left : listRect.right;
        for (const sub of listBox.querySelectorAll('div, section, aside, ul')) {
          if (!isElVisible(sub)) continue;
          const sr = sub.getBoundingClientRect();
          if (sr.width < 180 || sr.height < 200) continue;
          if (isRtl) {
            if (sr.left < effectiveListEnd && sr.left >= vw * 0.35) effectiveListEnd = sr.left;
          } else if (sr.right > effectiveListEnd && sr.right <= vw * 0.65) {
            effectiveListEnd = sr.right;
          }
        }

        const mainStyle = getComputedStyle(mainBox);
        const isPos = mainStyle.position === 'fixed' || mainStyle.position === 'absolute';
        const prevDelta = Number(mainBox.dataset.octoChatClearDelta) || 0;
        let baseInset = Number(mainBox.dataset.octoChatClearBase);
        if (!Number.isFinite(baseInset)) {
          if (isPos) {
            baseInset = parseFloat(isRtl ? mainStyle.right : mainStyle.left) || 0;
          } else {
            baseInset = parseFloat(isRtl ? mainStyle.marginRight : mainStyle.marginLeft) || 0;
          }
        }
        const mainRect = mainBox.getBoundingClientRect();
        const rawMainStart = isRtl ? mainRect.right + prevDelta : mainRect.left - prevDelta;
        const overlap = isRtl
          ? Math.ceil(rawMainStart - effectiveListEnd)
          : Math.ceil(effectiveListEnd - rawMainStart);
        const freeSpace = isRtl ? effectiveListEnd : vw - effectiveListEnd;

        if (overlap > 2 && overlap <= 520 && freeSpace >= 260) {
          mainBox.dataset.octoChatClearBase = String(baseInset);
          mainBox.dataset.octoChatClearDelta = String(overlap);
          mainBox.style.setProperty('--octo-md-chat-clear', baseInset + overlap + 'px');
          setAttrIfDiff(mainBox, CHAT_CLEAR, isPos ? 'pos' : '1');
          clearedMain = mainBox;
        }
      }
    }
  }

  document.querySelectorAll('[' + CHAT_CLEAR + ']').forEach((el) => {
    if (el !== clearedMain) clearChatClear(el);
  });
};

const MANAGED_SURFACES = new Set([
  'drawer',
  'drawer-segmented',
  'page',
  'field',
  'tab-bar',
  'profile-head',
  'chip',
  'chip-active',
  'chip-bar',
  'setting-nav',
  'setting-nav-item',
  'setting-nav-active',
  'setting-pane',
  'live-stage',
  'live-footer',
  'live-chat',
  'live-chat-pane',
  'live-chat-input',
  'comments',
  'comment-input',
  'header',
  'chat-active',
  'card',
  'dropzone',
  'chat-input',
  'chat-hover',
]);

const hasOwnLightPaint = (el) =>
  isLightColor(getComputedStyle(el).backgroundColor) ||
  isLightColor(getComputedStyle(el, '::before').backgroundColor) ||
  isLightColor(getComputedStyle(el, '::after').backgroundColor);

const hasLightPaint = (el, r) => {
  if (hasOwnLightPaint(el)) return true;
  if (el.childElementCount <= 6) {
    for (const ch of el.children) {
      if (
        isOctoEl(ch) ||
        ch.matches('img, video, canvas, svg, [class*="Avatar" i], [class*="Badge" i]')
      ) {
        continue;
      }
      if (ch.clientWidth >= r.width * 0.65 && ch.clientHeight >= r.height * 0.65) {
        if (hasOwnLightPaint(ch)) return true;
      }
    }
  }
  return false;
};

const isTransparentSingleChildWrapper = (el, r) =>
  el.children.length === 1 &&
  !hasOwnLightPaint(el) &&
  el.firstElementChild.matches('div, section, aside, li, button, [role="button"]') &&
  el.firstElementChild.clientWidth >= r.width * 0.65 &&
  el.firstElementChild.clientHeight >= r.height * 0.65;

const isSmallAvatarNode = (node) => {
  const av = node.closest('[class*="Avatar" i]');
  if (!av) return false;
  const r = av.getBoundingClientRect();
  const txt = (av.textContent || '').trim();
  return r.width <= 72 && r.height <= 72 && txt.length <= 4;
};

let zeroViewportPending = false;
let scrolling = false;
let lastScrollAt = 0;
let scrollScanTimer = null;
const INTERACTIVE_CONTROL_SELECTOR =
  'button, [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [role="progressbar"]';

const beginProbe = (els, fgEls = []) => {
  for (const el of els) {
    el.setAttribute(PROBE, '');
    delSurfaceAttr(el);
  }
  for (const el of fgEls) {
    el.setAttribute(PROBE, '');
    el.removeAttribute(FG);
  }
};

const endProbe = (els) => {
  if (!els.length) return;
  // Стиль пересчитывается при чтении: подложка уже вернулась, переходы ещё выключены.
  void getComputedStyle(els[0]).backgroundColor;
  for (const el of els) el.removeAttribute(PROBE);
};
