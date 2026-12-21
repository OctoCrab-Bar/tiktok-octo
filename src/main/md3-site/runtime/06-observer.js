const REACTION_CONTROL_SELECTOR = [
  '[data-e2e*="like-icon"]',
  '[data-e2e*="favorite-icon"]',
  '[data-e2e="undefined-icon"]',
  '[data-e2e*="collect-icon"]',
  '[data-e2e*="bookmark-icon"]',
  '[data-e2e*="repost-icon"]',
  '[data-e2e="comment-like-icon"]',
  '[class*="ButtonActionItem"]',
  '[class*="DivActionItemContainer"] button:not([data-e2e*="more"]):not([data-e2e*="follow"])',
  '[class*="ActionBar"] button:not([data-e2e*="more"]):not([data-e2e*="follow"])',
  '[class*="DivComment"] [data-e2e*="like"]',
  '[class*="DivComment"] [class*="Like" i]',
].join(', ');

const REACTION_INCLUDE_E2E =
  '[data-e2e*="like"], [data-e2e*="favorite"], [data-e2e="undefined-icon"], [data-e2e*="collect"], [data-e2e*="bookmark"], [data-e2e*="repost"]';
const REACTION_EXCLUDE_E2E =
  '[data-e2e*="comment-icon"], [data-e2e*="share-icon"], [data-e2e*="more"], [data-e2e*="follow"], [data-e2e*="arrow"], [data-e2e*="feed-navigation"]';

const syncActionIcons = (root, strictSvgs = null, bgCache = new WeakMap(), mediaRects = null) => {
  if (!document.documentElement) return;
  const rootStyle = getComputedStyle(document.documentElement);
  const primaryRgb = parseCssColor(rootStyle.getPropertyValue('--octo-md-primary'));
  const onSurfaceRgb = parseCssColor(rootStyle.getPropertyValue('--octo-md-on-surface'));
  const onSurfaceVarRgb = parseCssColor(rootStyle.getPropertyValue('--octo-md-on-surface-variant'));
  const primaryChroma =
    primaryRgb &&
    Math.max(primaryRgb.r, primaryRgb.g, primaryRgb.b) -
      Math.min(primaryRgb.r, primaryRgb.g, primaryRgb.b) >=
      20;
  const canMatchPrimary = Boolean(
    primaryRgb &&
    primaryChroma &&
    colorDist(primaryRgb, { r: 255, g: 255, b: 255 }) > 45 &&
    colorDist(primaryRgb, { r: 22, g: 24, b: 35 }) > 45 &&
    (!onSurfaceRgb || colorDist(primaryRgb, onSurfaceRgb) > 36) &&
    (!onSurfaceVarRgb || colorDist(primaryRgb, onSurfaceVarRgb) > 24),
  );
  const isPrimaryPaint = (value) => {
    if (!canMatchPrimary) return false;
    const c = parseRgb(value);
    return Boolean(c && c.a >= 0.45 && colorDist(c, primaryRgb) <= 10);
  };
  const isActivePaint = (value) =>
    isTikTokRed(value) || isTikTokYellow(value) || isPrimaryPaint(value);
  const isActiveAttr = (el) => isTikTokRedAttr(el) || isTikTokYellowAttr(el);

  const isRootEl = root instanceof Element;
  const candidates = [];
  if (isRootEl && root.matches(REACTION_CONTROL_SELECTOR)) candidates.push(root);
  for (const el of root.querySelectorAll(REACTION_CONTROL_SELECTOR)) candidates.push(el);
  const controls = new Set();
  for (const el of candidates) {
    if (
      isOctoEl(el) ||
      isSkippedFeedEl(el) ||
      el.closest('[class*="DivSideNavContainer"], [' + SURFACE + '="sidenav"]')
    ) {
      continue;
    }
    const ctrl = el.closest('button, [role="button"]') || el;
    if (
      isOctoEl(ctrl) ||
      isSkippedFeedEl(ctrl) ||
      ctrl.matches('[' + SURFACE + '="player-more"]') ||
      ctrl.closest('[' + SURFACE + '="player-more"]')
    ) {
      continue;
    }
    if (
      ctrl.matches(REACTION_EXCLUDE_E2E) ||
      (ctrl.querySelector(REACTION_EXCLUDE_E2E) && !ctrl.querySelector(REACTION_INCLUDE_E2E))
    ) {
      continue;
    }
    controls.add(ctrl);
  }

  const entries = [];
  const toProbe = [];
  const PROBE_SURFACE_ANC =
    '[' +
    SURFACE +
    '="comments"], [' +
    SURFACE +
    '="player-controls"], [' +
    SURFACE +
    '="drawer"], [role="dialog"], [aria-modal="true"]';
  const skippedReactionCtrls = new Set();
  for (const ctrl of controls) {
    if (checkedReactionCtrls.has(ctrl)) {
      skippedReactionCtrls.add(ctrl);
      continue;
    }
    const ctrlRect = ctrl.getBoundingClientRect();
    if (ctrlRect.width <= 0 && ctrlRect.height <= 0) continue;
    const svgs = ctrl.matches('svg') ? [ctrl] : Array.from(ctrl.querySelectorAll('svg'));
    const shapes = [];
    const extraPaintNodes = [];
    for (const svg of svgs) {
      for (const s of svg.querySelectorAll(
        'path, circle, rect, line, polyline, polygon, ellipse',
      )) {
        shapes.push(s);
      }
      for (const s of svg.querySelectorAll('g, use, text, tspan')) {
        extraPaintNodes.push(s);
      }
    }
    let circleEl = null;
    const midNodes = [];
    for (const svg of svgs) {
      let cur = svg.parentElement;
      while (cur && cur !== ctrl && cur !== document.body) {
        if (!midNodes.includes(cur)) midNodes.push(cur);
        if (!circleEl && !cur.querySelector('strong, [data-e2e*="count"]')) {
          const r = cur.getBoundingClientRect();
          if (
            r.width >= 26 &&
            r.width <= 72 &&
            r.height >= 26 &&
            r.height <= 72 &&
            Math.abs(r.width - r.height) <= 12
          ) {
            circleEl = cur;
          }
        }
        cur = cur.parentElement;
      }
    }
    const pressedHost =
      ctrl.getAttribute('aria-pressed') === 'true' ||
      ctrl.getAttribute('aria-checked') === 'true' ||
      ctrl.getAttribute('data-active') === 'true' ||
      Boolean(
        ctrl.querySelector('[aria-pressed="true"], [aria-checked="true"], [data-active="true"]'),
      );
    const nodes = [ctrl, ...midNodes, ...svgs, ...shapes];
    for (const node of nodes) {
      if (node.getAttribute(ACCENT) === 'primary-text') delAccentAttr(node);
    }
    const paintNodes = extraPaintNodes.length ? nodes.concat(extraPaintNodes) : nodes;
    const attrActive = pressedHost || paintNodes.some(isActiveAttr);
    entries.push({ ctrl, circleEl, svgs, shapes, nodes, paintNodes, attrActive });
    if (!attrActive || circleEl) {
      const inProbedSurface =
        Boolean(ctrl.closest(PROBE_SURFACE_ANC)) ||
        (isRootEl && (root === ctrl || root.matches(ACTION_BAR_CONTAINER)));
      for (const node of nodes) {
        if (inProbedSurface || node.hasAttribute(ICON) || node.hasAttribute(ACTION)) {
          toProbe.push(node);
        }
      }
    }
  }

  const probeReset = [];
  for (const node of toProbe) {
    const prevIcon = node.getAttribute(ICON);
    const prevAction = node.getAttribute(ACTION);
    if (prevIcon !== null || prevAction !== null) {
      probeReset.push({ node, prevIcon, prevAction });
      if (prevIcon !== null) node.removeAttribute(ICON);
      if (prevAction !== null) node.removeAttribute(ACTION);
    }
    node.setAttribute(PROBE, '');
  }

  const nextActiveCircles = new Set();
  const nextActiveIcons = new Set();
  try {
    for (const entry of entries) {
      let active = entry.attrActive;
      if (!active) {
        for (const node of entry.paintNodes) {
          const st = getComputedStyle(node);
          if (isActivePaint(st.color) || isActivePaint(st.fill) || isActivePaint(st.stroke)) {
            active = true;
            break;
          }
        }
      }
      checkedReactionCtrls.add(entry.ctrl);
      if (!active) continue;
      let hasCircleBg = false;
      if (entry.circleEl) {
        const cs = getComputedStyle(entry.circleEl);
        const bg = parseRgb(cs.backgroundColor);
        const radius = parseFloat(cs.borderTopLeftRadius) || 0;
        hasCircleBg = Boolean(bg && bg.a >= 0.03 && radius >= 12);
      }
      if (hasCircleBg) {
        nextActiveCircles.add(entry.circleEl);
      } else if (entry.svgs.length > 0) {
        for (const svg of entry.svgs) nextActiveIcons.add(svg);
        for (const s of entry.shapes) nextActiveIcons.add(s);
      } else {
        nextActiveIcons.add(entry.ctrl);
      }
    }
  } finally {
    for (const item of probeReset) {
      if (item.prevIcon !== null) item.node.setAttribute(ICON, item.prevIcon);
      if (item.prevAction !== null) item.node.setAttribute(ACTION, item.prevAction);
    }
    endProbe(toProbe);
  }

  const isInsideSkippedReaction = (el) => {
    if (skippedReactionCtrls.size === 0) return false;
    const c = el.closest
      ? el.closest('button, [role="button"]') || el.closest(REACTION_CTRL_CLOSEST_SEL) || el
      : el;
    return skippedReactionCtrls.has(c);
  };

  const activeCircles = [];
  if (isRootEl && root.getAttribute(ACTION) === 'active') activeCircles.push(root);
  root.querySelectorAll('[' + ACTION + '="active"]').forEach((el) => activeCircles.push(el));
  for (const el of activeCircles) {
    if (isSkippedFeedEl(el) || isInsideSkippedReaction(el)) continue;
    if (!nextActiveCircles.has(el)) delAttrIfSet(el, ACTION);
  }
  for (const el of nextActiveCircles) setAttrIfDiff(el, ACTION, 'active');

  const activeIcons = [];
  if (isRootEl && root.getAttribute(ICON) === 'active') activeIcons.push(root);
  root.querySelectorAll('[' + ICON + '="active"]').forEach((el) => activeIcons.push(el));
  for (const el of activeIcons) {
    if (isSkippedFeedEl(el) || isInsideSkippedReaction(el)) continue;
    if (
      !el.closest('[class*="DivSideNavContainer"], [' + SURFACE + '="sidenav"]') &&
      !nextActiveIcons.has(el)
    ) {
      delAttrIfSet(el, ICON);
    }
  }
  for (const el of nextActiveIcons) setAttrIfDiff(el, ICON, 'active');

  if (LOW_SPEC) return;

  const iconCandidates = [];
  if (isRootEl && root.hasAttribute(ICON)) iconCandidates.push(root);
  for (const el of root.querySelectorAll('[' + ICON + ']')) iconCandidates.push(el);
  const probedIcons = iconCandidates.filter((el) => {
    if (
      isSkippedFeedEl(el) ||
      el.getAttribute(ICON) === 'active' ||
      el.closest('[class*="DivSideNavContainer"], [' + SURFACE + '="sidenav"]')
    ) {
      return false;
    }
    const hostSvg = el.closest ? el.closest('svg') : null;
    return !checkedSvgNodes.has(hostSvg || el);
  });
  for (const el of probedIcons) {
    el.setAttribute(PROBE, '');
    el.removeAttribute(ICON);
  }
  const nextContrastIcons = new Map();
  try {
    if (strictSvgs) {
      for (const svg of strictSvgs) {
        if (!svg.isConnected || isOctoEl(svg) || isSkippedFeedEl(svg) || checkedSvgNodes.has(svg)) {
          continue;
        }
        if (svg.closest('defs, symbol')) continue;
        checkedSvgNodes.add(svg);
        checkSvgContrast(svg, nextContrastIcons, bgCache, mediaRects, true);
      }
    }
    const SVG_QUICK_SKIP =
      '[data-octo-streak], [role="tooltip"], [data-octo-md3-logo="1"], [data-octo-brand], [class*="Avatar" i], [class*="Emoji" i], [class*="Sticker" i], [class*="Lottie" i], [class*="DivSideNavContainer"], [' +
      SURFACE +
      '="sidenav"]';
    const svgCandidates = [];
    if (isRootEl && root.matches('svg')) svgCandidates.push(root);
    for (const svg of root.querySelectorAll('svg')) svgCandidates.push(svg);
    for (const svg of svgCandidates) {
      if (
        isOctoEl(svg) ||
        isSkippedFeedEl(svg) ||
        checkedSvgNodes.has(svg) ||
        (strictSvgs && strictSvgs.has(svg))
      ) {
        continue;
      }
      if (svg.closest(SVG_QUICK_SKIP)) continue;
      const r = svg.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const inHdr = isTopHeaderSvg(svg, r);
      if (inHdr ? r.width > 320 || r.height > 64 : r.width > 72 || r.height > 72) {
        continue;
      }
      checkedSvgNodes.add(svg);
      checkSvgContrast(svg, nextContrastIcons, bgCache, mediaRects, false);
    }
    for (const el of probedIcons) {
      if (!nextContrastIcons.has(el)) delAttrIfSet(el, ICON);
    }
    for (const [el, val] of nextContrastIcons) {
      if (el.getAttribute(ICON) !== 'active') setAttrIfDiff(el, ICON, val);
    }
  } finally {
    endProbe(probedIcons);
  }
};

const knownShadowHosts = new Set();
const pendingShadowSubtrees = new Set();
let shadowScanAt = 0;
let shadowDirty = true;

if (!Element.prototype.__octoMd3ShadowHooked) {
  const origAttachShadow = Element.prototype.attachShadow;
  if (typeof origAttachShadow === 'function') {
    Element.prototype.attachShadow = function (init) {
      const sr = origAttachShadow.call(this, init);
      try {
        if (sr && window.__octoMd3 && typeof window.__octoMd3.registerShadowHost === 'function') {
          window.__octoMd3.registerShadowHost(this);
        }
      } catch {
        /* ignore */
      }
      return sr;
    };
    Object.defineProperty(Element.prototype, '__octoMd3ShadowHooked', {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false,
    });
  }
}

const collectShadowSubtree = (root, out = []) => {
  if (!root || !root.querySelectorAll) return out;
  if (root instanceof Element && root.shadowRoot) {
    knownShadowHosts.add(root);
    out.push(root.shadowRoot);
    collectShadowSubtree(root.shadowRoot, out);
  }
  for (const el of root.querySelectorAll('*')) {
    if (el.shadowRoot) {
      knownShadowHosts.add(el);
      out.push(el.shadowRoot);
      collectShadowSubtree(el.shadowRoot, out);
    }
  }
  return out;
};

const collectShadowRoots = (root, out = []) => {
  if (!root || !root.querySelectorAll) return out;
  if (root === document) {
    const now = Date.now();
    if (shadowDirty || shadowScanAt === 0) {
      shadowDirty = false;
      shadowScanAt = now;
      pendingShadowSubtrees.clear();
      knownShadowHosts.clear();
      return collectShadowSubtree(document, out);
    }
    if (pendingShadowSubtrees.size > 0) {
      const batch = Array.from(pendingShadowSubtrees).filter((sub) => sub && sub.isConnected);
      pendingShadowSubtrees.clear();
      for (let i = 0; i < batch.length; i += 1) {
        const sub = batch[i];
        let nested = false;
        for (let j = 0; j < batch.length; j += 1) {
          if (i !== j && batch[j].contains(sub)) {
            nested = true;
            break;
          }
        }
        if (!nested) collectShadowSubtree(sub, []);
      }
    }
    for (const host of Array.from(knownShadowHosts)) {
      if (!host.isConnected || !host.shadowRoot) {
        knownShadowHosts.delete(host);
        continue;
      }
      out.push(host.shadowRoot);
      collectShadowSubtree(host.shadowRoot, out);
    }
    return out;
  }
  return collectShadowSubtree(root, out);
};

const observedShadows = new WeakSet();
let observerOpts = null;
let lastScanAt = 0;

const CLASSIFY_SELECTOR =
  'button, [role="button"], [role="switch"], [class*="Switch"], [class*="Toggle"], [class*="AutoScroll"] div, [class*="DivPlayerControls"] > div, [class*="DivBottomControls"] > div, [' +
  SURFACE +
  '="player-controls"] div, [class*="Progress"], [class*="SeekBar"] div, [class*="Badge" i], [class*="Unread" i], sup, a[href*="/signup"], a[href*="/login"], a[href*="/register"], [' +
  SURFACE +
  '="comments"] a, [class*="DivComment"] a, [' +
  SURFACE +
  '="live-chat"] [data-e2e], [' +
  SURFACE +
  '="live-chat"] [class*="Like" i], [' +
  SURFACE +
  '="live-chat"] [class*="Heart" i]';

const CAPTION_NOISE_SCOPE =
  'xg-text-track, [class*="TextTrack" i], [class*="CaptionContainer" i], [class*="CaptionText" i], [class*="DivCaption" i], [class*="SpanCaption" i], [class*="DivSubtitle" i], [class*="SpanSubtitle" i], [class*="SubtitleContainer" i], [class*="SubtitleText" i], [class*="captions" i], [data-e2e*="caption" i], [data-e2e*="subtitle" i]:not([data-e2e="user-subtitle"])';
const isCaptionNoiseEl = (el) =>
  Boolean(
    el instanceof Element &&
    !el.matches('button, [role="button"], [role="dialog"], [aria-modal="true"]') &&
    !el.closest('button, [role="button"], [role="dialog"], [aria-modal="true"]') &&
    (el.matches(CAPTION_NOISE_SCOPE) || el.closest(CAPTION_NOISE_SCOPE)),
  );

const isCardFarOffscreen = (el) => {
  if (!(el instanceof Element) || !el.matches(FEED_CARD_SEL)) return false;
  const cards = document.querySelectorAll(FEED_CARD_SEL);
  if (cards.length < 4) return false;
  const vh = window.innerHeight || 900;
  const r = el.getBoundingClientRect();
  return r.bottom < -vh * 1.1 || r.top > vh * 2.1;
};

const scanFragment = (frag, { idle = false } = {}) => {
  if (!frag || !frag.isConnected || !frag.querySelectorAll) return;
  if (isCardFarOffscreen(frag)) {
    staleFeedCards.add(frag);
    observeFeedCard(frag);
    return;
  }
  const isCardOrPlayer =
    (frag instanceof Element && frag.matches(FEED_MUTATION_SCOPE)) ||
    Boolean(
      frag.querySelector(
        'video, [class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [class*="DivVideoControlBottom"], [class*="SeekBar"], [data-e2e*="volume" i]',
      ),
    );
  runSafe('syncStaticSurfaces:frag', () =>
    syncStaticSurfaces(frag, isCardOrPlayer ? FEED_STATIC_SCOPE_RULES : STATIC_SCOPE_RULES),
  );
  const bgCache = new WeakMap();
  const mediaRects = collectMediaRects(frag);
  if (isCardOrPlayer) {
    hideComputedBlurBackdrops(frag);
    runSafe('syncSurfaces:frag', () => syncSurfaces(frag, mediaRects));
    runSafe('syncButtonGroups:frag', () => syncButtonGroups(frag));
    const strictSvgs = runSafe(
      'syncPlayerControls:frag',
      () => syncPlayerControls(frag, bgCache, mediaRects),
      null,
    );
    runSafe('syncActionIcons:frag', () => syncActionIcons(frag, strictSvgs, bgCache, mediaRects));
    const accentWrites = { set: new Map(), del: new Set() };
    if (frag instanceof Element && frag.matches(CLASSIFY_SELECTOR)) classify(frag, accentWrites);
    for (const el of frag.querySelectorAll(CLASSIFY_SELECTOR)) classify(el, accentWrites);
    for (const el of accentWrites.del) delAccentAttr(el);
    for (const [el, val] of accentWrites.set) setAccentAttr(el, val);
    if (frag instanceof Element) {
      // При фоновой предзагрузке вне экрана карточка может ещё не иметь
      // смонтированного/видимого seekbar или нижней панели — не фиксируем
      // её как готовую, чтобы при появлении на экране сразу оформить плеер.
      const incompleteIdleCard =
        idle &&
        frag.matches(FEED_CARD_SEL) &&
        Boolean(frag.querySelector('video')) &&
        (!frag.querySelector('[' + SURFACE + '="player-controls"]') ||
          !frag.querySelector('[' + SURFACE + '="player-seekbar"]'));
      if (incompleteIdleCard) {
        staleFeedCards.add(frag);
        incompleteIdleCards.add(frag);
      } else {
        frag.dataset.octoMd3CardDone = '1';
        staleFeedCards.delete(frag);
        incompleteIdleCards.delete(frag);
      }
      if (frag.matches(FEED_CARD_SEL)) observeFeedCard(frag);
    }
    return;
  }
  if (!LOW_SPEC) {
    for (const node of frag.querySelectorAll(
      'span, p, div, a, strong, em, b, i, small, label, time, button, h1, h2, h3, h4, h5, h6, li',
    )) {
      if (isOctoEl(node) || isCaptionNoiseEl(node) || checkedFgNodes.has(node)) continue;
      let hasDirectText = false;
      for (const child of node.childNodes) {
        if (child.nodeType === 3 && child.textContent.trim()) {
          hasDirectText = true;
          break;
        }
      }
      if (!hasDirectText) continue;
      checkedFgNodes.add(node);
      if (
        isSmallAvatarNode(node) ||
        node.closest(
          'button:disabled, [role="button"][aria-disabled="true"], [' +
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
            '="switch-off"], [data-octo-streak], [data-e2e="inbox-badge"], [role="tooltip"], [class*="Sticker" i]',
        )
      ) {
        continue;
      }
      const style = getComputedStyle(node);
      const fgColor = parseRgb(style.color);
      const bgInfo = effectiveBgInfo(node, bgCache, mediaRects, null);
      if (
        !fgColor ||
        fgColor.a < 0.45 ||
        contrastRatioRgb(fgColor, bgInfo.rgb) < 2.8 ||
        (MODE === 'dark' && isDarkColor(fgColor) && bgInfo.lum255 < 105)
      ) {
        setAttrIfDiff(
          node,
          FG,
          bgInfo.lum < 0.22
            ? bgInfo.onMedia && MODE === 'light'
              ? 'const-white'
              : 'on-surface'
            : MODE === 'light'
              ? 'on-surface'
              : 'inverse',
        );
      }
    }
  }
  syncActionIcons(frag, null, bgCache, mediaRects);
  const accentWrites = { set: new Map(), del: new Set() };
  if (frag instanceof Element && frag.matches(CLASSIFY_SELECTOR)) classify(frag, accentWrites);
  for (const el of frag.querySelectorAll(CLASSIFY_SELECTOR)) classify(el, accentWrites);
  for (const el of accentWrites.del) delAccentAttr(el);
  for (const [el, val] of accentWrites.set) setAccentAttr(el, val);
};

const scanInternal = async (root = document, { markOffscreenStale = false } = {}) => {
  if (!root || !root.querySelectorAll) return;

  const prevSkipped = currentSkippedCards;
  currentSkippedCards =
    root === document ? collectSkippedFeedCards(document, markOffscreenStale) : null;
  try {
    const sliceBudget = LOW_SPEC ? 5 : 8;
    let sliceDeadline = performance.now() + sliceBudget;
    let __susp = 0;
    const yieldIfNeeded = async () => {
      if (performance.now() < sliceDeadline) return;
      const __suspT0 = performance.now();
      await new Promise((resolve) => {
        if (
          document.visibilityState === 'hidden' ||
          window.innerWidth < 1 ||
          window.innerHeight < 1
        ) {
          setTimeout(resolve, 16);
        } else {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(fallback);
            resolve();
          };
          const fallback = setTimeout(finish, 120);
          requestAnimationFrame(finish);
        }
      });
      __susp += performance.now() - __suspT0;
      sliceDeadline = performance.now() + sliceBudget;
    };
    const runSafeAsync = async (label, fn) => {
      try {
        await fn();
      } catch (err) {
        // как runSafe: ошибка стадии не прерывает скан
      }
    };
    const __stageTimes = (window.__octoMd3StageTimes = {});
    const __stageMax = (window.__octoMd3StageMax = window.__octoMd3StageMax || {});
    const __scanT0 = performance.now();
    let __stageT = __scanT0;
    let __suspAtCp = 0;
    const __cp = (name) => {
      const now = performance.now();
      const ms = Math.max(0, Math.round(now - __stageT - (__susp - __suspAtCp)));
      __stageTimes[name] = (__stageTimes[name] || 0) + ms;
      if (!__stageMax[name] || ms > __stageMax[name]) __stageMax[name] = ms;
      __stageT = now;
      __suspAtCp = __susp;
    };
    // Красные текстовые ссылки в модалках и на экранах входа/регистрации перекрашиваем в primary
    const redTextScopes = Array.from(root.querySelectorAll('[role="dialog"], [aria-modal="true"]'));
    const extraAuthLinks = Array.from(
      root.querySelectorAll(
        'a[href*="/signup"], a[href*="/login"], a[href*="/register"], [class*="SignUp" i], [class*="Signup" i], [class*="Register" i], [class*="Login" i] :where(a, button, span), [class*="Auth" i] :where(a, button, span), [class*="Passport" i] :where(a, button, span)',
      ),
    );
    if (redTextScopes.length || extraAuthLinks.length) {
      runSafe('scanRedText', () => {
        const probeNodes = [];
        for (const dialog of redTextScopes) {
          if (isOctoEl(dialog)) continue;
          dialog.setAttribute(PROBE, '');
          probeNodes.push(dialog);
        }
        for (const node of extraAuthLinks) {
          if (isOctoEl(node) || node.closest('[role="dialog"], [aria-modal="true"]')) continue;
          node.setAttribute(PROBE, '');
          probeNodes.push(node);
        }
        try {
          const checkRedText = (node) => {
            if (isOctoEl(node) || node.matches('button:disabled, [aria-disabled="true"]')) {
              return;
            }
            const isReactionNode = Boolean(
              node.closest(
                ACTION_BAR_CONTAINER +
                  ', ' +
                  REACTION_INCLUDE_E2E +
                  ', [class*="ButtonActionItem"], [class*="DivComment"] [class*="Like" i]',
              ) ||
              (node.matches('button, [role="button"]') && node.querySelector(REACTION_INCLUDE_E2E)),
            );
            if (isReactionNode) {
              if (node.getAttribute(ACCENT) === 'primary-text') delAccentAttr(node);
              return;
            }
            if (
              node.closest(
                '[data-octo-streak], [data-e2e="inbox-badge"], [class*="Avatar" i], [class*="Emoji" i], [class*="Sticker" i]',
              ) ||
              node.getAttribute(ACCENT) === 'primary-text' ||
              node.getAttribute(ACCENT) === 'primary'
            ) {
              return;
            }
            const tc = (node.textContent || '').trim();
            if (!tc || tc.length > 64) return;
            const st = getComputedStyle(node);
            if (isTikTokRed(st.color) && !isTikTokRed(st.backgroundColor)) {
              setAttrIfDiff(node, ACCENT, 'primary-text');
            }
          };
          for (const dialog of redTextScopes) {
            if (isOctoEl(dialog)) continue;
            for (const node of dialog.querySelectorAll('button, a, span, p, div')) {
              checkRedText(node);
            }
          }
          for (const node of extraAuthLinks) checkRedText(node);
        } finally {
          endProbe(probeNodes);
        }
      });
    }
    __cp('redText');

    await yieldIfNeeded();
    if (root === document) {
      runSafe('syncMessagesLayout', () => syncMessagesLayout());
    }
    __cp('syncMessagesLayout');
    const shadowRoots =
      root === document
        ? runSafe('collectShadowRoots', () => collectShadowRoots(document), [])
        : [];
    const curState = window.__octoMd3;
    if (curState && curState.domObserver && observerOpts) {
      for (const sr of shadowRoots) {
        if (!observedShadows.has(sr)) {
          observedShadows.add(sr);
          curState.domObserver.observe(sr, observerOpts);
        }
      }
    }
    const allRoots = root === document ? [document, ...shadowRoots] : [root];
    const bgCache = new WeakMap();
    const mediaRects = runSafe('collectMediaRects', () => collectMediaRects(root), []);
    __cp('collect');
    for (const scopeRoot of allRoots) {
      await runSafeAsync('syncStaticSurfaces', () =>
        syncStaticSurfacesAsync(scopeRoot, yieldIfNeeded),
      );
      __cp('staticSurfaces');
      await yieldIfNeeded();
      await runSafeAsync('syncSurfaces', () =>
        syncSurfaces(scopeRoot, scopeRoot === root ? mediaRects : null, yieldIfNeeded),
      );
      __cp('surfaces');
    }
    __cp('surfacesLoop');
    await yieldIfNeeded();
    if (root === document) {
      runSafe('syncSidebarNav', () => syncSidebarNav());
    }
    __cp('sidebarNav');
    for (const scopeRoot of allRoots) {
      runSafe('syncButtonGroups', () => syncButtonGroups(scopeRoot));
      await yieldIfNeeded();
      const strictSvgs = runSafe(
        'syncPlayerControls',
        () => syncPlayerControls(scopeRoot, bgCache, mediaRects),
        null,
      );
      await yieldIfNeeded();
      runSafe('syncActionIcons', () => syncActionIcons(scopeRoot, strictSvgs, bgCache, mediaRects));
    }
    __cp('buttonsPlayerIcons');
    const accentWrites = { set: new Map(), del: new Set() };
    for (const scopeRoot of allRoots) {
      let classifyEls = null;
      runSafe('classify:collect', () => {
        classifyEls = scopeRoot.querySelectorAll(CLASSIFY_SELECTOR);
      });
      if (!classifyEls) continue;
      for (let ci = 0; ci < classifyEls.length; ci += 1) {
        if (!isSkippedFeedEl(classifyEls[ci])) {
          try {
            classify(classifyEls[ci], accentWrites);
          } catch (err) {
            // как раньше под runSafe: одна битая нода не должна прерывать скан
          }
        }
        if ((ci & 63) === 63) await yieldIfNeeded();
      }
    }
    __cp('classify');
    await yieldIfNeeded();
    if (isMessagesContext()) {
      runSafe('scanMessages', () => {
        if (MODE === 'dark') {
          for (const el of root.querySelectorAll(
            'a, div[tabindex], span[tabindex], div[class*="btn" i], div[class*="button" i], span[class*="btn" i], span[class*="button" i], [class*="Header" i] :where(div, span, a), header :where(div, span, a), [class*="ChatDetail" i] :where(div, span, a), [class*="ChatMain" i] :where(div, span, a), [class*="ChatArea" i] :where(div, span, a)',
          )) {
            if (
              isOctoEl(el) ||
              el.hasAttribute(ACCENT) ||
              el.hasAttribute(SCOPE_PRI) ||
              accentWrites.set.has(el) ||
              el.matches(':disabled, [aria-disabled="true"], [role="listitem"]') ||
              el.children.length > 4 ||
              el.closest(
                '[class*="DivSideNavContainer"], [' +
                  SURFACE +
                  '="sidenav"], [' +
                  SURFACE +
                  '="drawer"], [role="dialog"], [role="tooltip"], [class*="Avatar" i], [class*="Badge" i], [class*="Bubble" i], [class*="MessageContent" i], [' +
                  SURFACE +
                  '="chat-active"], [' +
                  SURFACE +
                  '="chat-hover"], [' +
                  SURFACE +
                  '="chat-input"], [contenteditable], input, textarea, [data-e2e="chat-list-item"], [class*="ConversationItem" i], [class*="SessionItem" i], [class*="ChatItem" i], [role="listitem"]',
              )
            ) {
              continue;
            }
            const r = el.getBoundingClientRect();
            if (r.width < 48 || r.width > 360 || r.height < 24 || r.height > 52) continue;
            const txt = (el.textContent || '').trim();
            if (!txt || txt.length > 48) continue;
            const st = getComputedStyle(el);
            const clickable =
              el.matches(
                'a, button, [role="button"], [tabindex], [class*="btn" i], [class*="button" i]',
              ) || st.cursor === 'pointer';
            if (clickable && isLightColor(st.backgroundColor)) {
              accentWrites.set.set(el, 'tonal');
            }
          }
        }
        const hdrProbes = Array.from(root.querySelectorAll(HDR_ANCESTOR_SELECTOR)).filter(
          (h) => !isOctoEl(h),
        );
        const hdrCand = [];
        const listScope =
          root.querySelector('[' + CHAT_LAYOUT + '="sidebar"], [' + CHAT_LAYOUT + '="list"]') ||
          root;
        for (const h of hdrProbes) {
          for (const el of h.querySelectorAll('span, div, b, strong, a')) {
            if (el.children.length > 2 || isOctoEl(el) || el.hasAttribute(ACCENT)) continue;
            const tc = (el.textContent || '').trim();
            if ((tc.length > 0 && tc.length <= 6) || el.querySelector('svg')) hdrCand.push(el);
          }
        }
        if (hdrCand.length) {
          for (const h of hdrProbes) h.setAttribute(PROBE, '');
          for (const el of hdrCand) el.setAttribute(PROBE, '');
          try {
            for (const el of hdrCand) classify(el, accentWrites);
          } finally {
            endProbe(hdrProbes.concat(hdrCand));
          }
        }
        for (const el of listScope.querySelectorAll('span, div, b, strong')) {
          if (
            el.children.length > 0 ||
            isOctoEl(el) ||
            el.hasAttribute(ACCENT) ||
            el.matches('[class*="Emoji" i], [class*="Sticker" i], [class*="Avatar" i]')
          ) {
            continue;
          }
          const tc = (el.textContent || '').trim();
          if (tc.length >= 1 && tc.length <= 4) classify(el, accentWrites);
        }
      });
    }
    __cp('scanMessages');

    await yieldIfNeeded();
    for (const el of accentWrites.del) delAccentAttr(el);
    for (const [el, val] of accentWrites.set) setAccentAttr(el, val);
    __cp('accentApply');
    for (const scopeRoot of allRoots) {
      await yieldIfNeeded();
      runSafe('syncStaticSurfaces:post', () => syncPostScopeDeps(scopeRoot));
    }
    __cp('postSurfaces');
    await yieldIfNeeded();
    if (
      root === document &&
      !zeroViewportPending &&
      window.innerWidth > 0 &&
      window.innerHeight > 0
    ) {
      for (const card of document.querySelectorAll(FEED_CARD_SEL)) {
        if (!currentSkippedCards || !currentSkippedCards.has(card)) {
          card.dataset.octoMd3CardDone = '1';
          staleFeedCards.delete(card);
        }
      }
    }
    __cp('feedMark');
    __stageTimes.__total = Math.round(performance.now() - __scanT0);
  } finally {
    currentSkippedCards = prevSkipped;
  }
};

let scanRunning = false;
let scanQueuedArgs = null;
const scan = async (root = document, opts) => {
  if (scanRunning) {
    scanQueuedArgs = [root, opts];
    return;
  }
  scanRunning = true;
  try {
    await scanInternal(root, opts);
  } catch (err) {
    // стадии scan обёрнуты в runSafe; сюда попадаем только при сбое вне стадий
  }
  scanRunning = false;
  if (scanQueuedArgs) {
    const queued = scanQueuedArgs;
    scanQueuedArgs = null;
    return scan(queued[0], queued[1]);
  }
};

let dirtyWhileHidden = false;
let dirtyWhileScrolling = false;
let fullScanPending = false;
let urgentScanPending = false;
let lastAppliedThemeKey = '';
const pendingFragments = new Set();

const isVideoPlaying = () => {
  const vids = document.getElementsByTagName('video');
  for (let i = 0; i < vids.length; i += 1) {
    const v = vids[i];
    if (!v.paused && !v.ended && v.readyState >= 2) return true;
  }
  return false;
};

const apply = () => {
  if (window.__octoMd3) {
    MODE = window.__octoMd3.mode;
    AMOLED = Boolean(window.__octoMd3.amoled);
    LOW_SPEC = Boolean(window.__octoMd3.lowSpec);
    if (typeof window.__octoMd3.ensureObservers === 'function') {
      window.__octoMd3.ensureObservers();
    }
  }
  const nextThemeKey = MODE + ':' + (AMOLED ? '1' : '0');
  const themeChanged = Boolean(lastAppliedThemeKey && lastAppliedThemeKey !== nextThemeKey);
  lastAppliedThemeKey = nextThemeKey;
  fullScanPending = false;
  urgentScanPending = false;
  dirtyWhileScrolling = false;
  pendingFragments.clear();
  pendingReactionFragments.clear();
  if (reactionTimer) {
    clearTimeout(reactionTimer);
    reactionTimer = null;
  }
  checkedFgNodes = new WeakSet();
  checkedSvgNodes = new WeakSet();
  checkedReactionCtrls = new WeakSet();
  cancelIdlePreSkin();
  idlePreSkinCards.clear();
  incompleteIdleCards.clear();
  seekThemeCache = null;
  invalidateMsgContextCache();
  const curMode = MODE;
  const curAmoled = AMOLED;
  const root = document.documentElement;
  if (root && root.getAttribute(ATTR) !== curMode) {
    root.setAttribute(ATTR, curMode);
  }
  if (root) {
    if (curAmoled) setAttrIfDiff(root, AMOLED_ATTR, 'true');
    else delAttrIfSet(root, AMOLED_ATTR);
    if (LOW_SPEC) setAttrIfDiff(root, 'data-octo-low-spec', '1');
    else delAttrIfSet(root, 'data-octo-low-spec');
  }
  lastScanAt = Date.now();
  scan(document, { markOffscreenStale: themeChanged });
  if (document.visibilityState === 'hidden') {
    dirtyWhileHidden = true;
  }
  if (activeSeekbars.size) scheduleSeekLoop(true);
};

const refresh = () => {
  if (window.__octoMd3 && typeof window.__octoMd3.ensureObservers === 'function') {
    window.__octoMd3.ensureObservers();
  }
  if (scrolling || isOctoPipActive()) {
    dirtyWhileHidden = true;
    return;
  }
  if (zeroViewportPending && window.innerWidth > 0 && window.innerHeight > 0) {
    zeroViewportPending = false;
    scheduleScan(true);
    return;
  }
  const vh = window.innerHeight || 900;
  let queued = false;
  for (const card of document.querySelectorAll(FEED_CARD_SEL)) {
    if (card.dataset.octoMd3CardDone && !staleFeedCards.has(card)) continue;
    const r = card.getBoundingClientRect();
    if (r.bottom >= -120 && r.top <= vh + 120) {
      pendingFragments.add(card);
      queued = true;
    }
  }
  if (!queued) {
    const vids = document.getElementsByTagName('video');
    for (let i = 0; i < vids.length; i += 1) {
      const v = vids[i];
      const scope =
        v.closest(FEED_CARD_SEL) ||
        v.closest('[class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"]');
      if (!scope || scope.dataset.octoMd3CardDone) continue;
      const r = v.getBoundingClientRect();
      if (r.width < 120 || r.height < 120 || r.bottom < 0 || r.top > vh) continue;
      pendingFragments.add(scope);
      queued = true;
    }
  }
  if (queued || pendingFragments.size > 0 || fullScanPending || dirtyWhileHidden) {
    dirtyWhileHidden = false;
    scheduleScan();
  }
};

if (window.__octoMd3) {
  window.__octoMd3.mode = MODE;
  window.__octoMd3.amoled = AMOLED;
  window.__octoMd3.lowSpec = LOW_SPEC;
  if (typeof window.__octoMd3.apply === 'function') window.__octoMd3.apply();
  else apply();
  return 0;
}

let timer = null;
let sliceRaf = 0;
const runScan = () => {
  if (scrolling || isOctoPipActive()) {
    dirtyWhileHidden = true;
    if (scrolling && !isOctoPipActive()) scheduleScan();
    return;
  }
  dirtyWhileHidden = document.visibilityState === 'hidden';
  lastScanAt = Date.now();
  if (fullScanPending) {
    fullScanPending = false;
    urgentScanPending = false;
    pendingFragments.clear();
    scan(document);
    return;
  }
  if (pendingFragments.size === 0) {
    urgentScanPending = false;
    return;
  }
  urgentScanPending = false;
  const rawList = Array.from(pendingFragments).filter((frag) => frag && frag.isConnected);
  pendingFragments.clear();
  const list = rawList.filter((frag, idx) => {
    for (let j = 0; j < rawList.length; j += 1) {
      if (j !== idx && rawList[j].contains(frag)) return false;
    }
    return true;
  });
  const MAX_FRAGS_PER_TICK = LOW_SPEC ? 12 : 24;
  const batch = list.length > MAX_FRAGS_PER_TICK ? list.slice(0, MAX_FRAGS_PER_TICK) : list;
  for (let i = MAX_FRAGS_PER_TICK; i < list.length; i += 1) {
    pendingFragments.add(list[i]);
  }
  // Time-slice: батч не должен блокировать кадр на переходе ролика —
  // обрабатываем фрагменты в пределах бюджета кадра, остаток — следующим rAF.
  const SLICE_BUDGET_MS = LOW_SPEC ? 5 : 8;
  const sliceStart = performance.now();
  let processed = 0;
  let sliced = false;
  for (const frag of batch) {
    runSafe('scanFragment', () => scanFragment(frag));
    processed += 1;
    if (processed < batch.length && performance.now() - sliceStart >= SLICE_BUDGET_MS) {
      for (let i = processed; i < batch.length; i += 1) {
        pendingFragments.add(batch[i]);
      }
      sliced = true;
      break;
    }
  }
  if (!sliced && isMessagesTopPage()) {
    runSafe('syncMessagesLayout', () => syncMessagesLayout());
  }
  if (
    pendingFragments.size > 0 &&
    sliced &&
    !sliceRaf &&
    document.visibilityState !== 'hidden' &&
    window.innerWidth >= 1 &&
    window.innerHeight >= 1
  ) {
    sliceRaf = requestAnimationFrame(() => {
      sliceRaf = 0;
      runScan();
    });
  } else if (pendingFragments.size > 0) {
    scheduleScan();
  }
};
const scheduleScan = (forceImmediate = false) => {
  if (isOctoPipActive() && !forceImmediate) {
    dirtyWhileHidden = true;
    return;
  }
  if (forceImmediate) {
    shadowDirty = true;
    fullScanPending = true;
    urgentScanPending = false;
    pendingFragments.clear();
    clearTimeout(timer);
    timer = null;
    runScan();
    return;
  }
  if (timer) return;
  const hidden = document.visibilityState === 'hidden';
  const inFullscreen = Boolean(document.fullscreenElement);
  const now = Date.now();
  const playingSteady =
    fullScanPending &&
    !urgentScanPending &&
    !hidden &&
    !inFullscreen &&
    !isMessagesContext() &&
    now - lastScrollAt > 1500 &&
    isVideoPlaying();
  const elapsed = now - lastScanAt;
  let minGap;
  let minDelay;
  if (hidden || inFullscreen) {
    minGap = 2400;
    minDelay = 1200;
  } else if (playingSteady) {
    minGap = LOW_SPEC ? 4500 : 2400;
    minDelay = LOW_SPEC ? 1000 : 600;
  } else if (!fullScanPending && pendingFragments.size > 0) {
    minGap = LOW_SPEC ? 1200 : 500;
    minDelay = LOW_SPEC ? 400 : 180;
  } else {
    const recentScroll = now - lastScrollAt <= 1500;
    minGap = LOW_SPEC ? 3000 : recentScroll ? 2000 : 800;
    minDelay = LOW_SPEC ? 1000 : recentScroll ? 600 : 220;
  }
  const delay = elapsed < minGap ? Math.max(minDelay, minGap - elapsed) : minDelay;
  timer = setTimeout(() => {
    timer = null;
    runScan();
  }, delay);
};

const swipePerf = (() => {
  const statePerf = {
    until: 0,
    rafId: 0,
    lastTs: 0,
    maxFrameMs: 0,
    scrollMaxFrameMs: 0,
    jankFrames: 0,
    longTasks: 0,
    worstLoaf: null,
    lastWarnAt: 0,
    samples: [],
  };
  let longTaskObs = null;
  let loafObs = null;
  if (typeof PerformanceObserver === 'function') {
    try {
      loafObs = new PerformanceObserver((list) => {
        if (Date.now() > statePerf.until + 80) return;
        const entries = list.getEntries ? list.getEntries() : [];
        for (let i = 0; i < entries.length; i += 1) {
          const entry = entries[i];
          const dur = Math.round(entry?.duration || 0);
          if (dur >= 50) statePerf.longTasks += 1;
          if (!statePerf.worstLoaf || dur > statePerf.worstLoaf.dur) {
            const rawScripts = Array.isArray(entry?.scripts) ? entry.scripts : [];
            const topScripts = rawScripts
              .slice()
              .sort((a, b) => (b?.duration || 0) - (a?.duration || 0))
              .slice(0, 3)
              .map((s) => {
                const rawUrl = String(s?.sourceURL || '');
                const shortUrl = rawUrl
                  ? rawUrl.split('?')[0].split('/').slice(-1)[0].slice(0, 48)
                  : 'inline';
                return {
                  inv: s?.invokerType || '',
                  invoker: String(s?.invoker || '').slice(0, 60),
                  fn: String(s?.sourceFunctionName || '').slice(0, 40),
                  url: shortUrl,
                  dur: Math.round(s?.duration || 0),
                  fsl: Math.round(s?.forcedStyleAndLayoutDuration || 0),
                };
              });
            const start = Number(entry?.startTime) || 0;
            const renderStart = Number(entry?.renderStart) || 0;
            const styleStart = Number(entry?.styleAndLayoutStart) || 0;
            statePerf.worstLoaf = {
              dur,
              block: Math.round(entry?.blockingDuration || 0),
              js: renderStart > start ? Math.round(renderStart - start) : 0,
              style:
                styleStart > start
                  ? Math.max(0, Math.round(start + (entry?.duration || 0) - styleStart))
                  : 0,
              scripts: topScripts,
            };
          }
        }
      });
      loafObs.observe({ type: 'long-animation-frame', buffered: false });
    } catch {
      loafObs = null;
    }
    if (!loafObs) {
      try {
        longTaskObs = new PerformanceObserver((list) => {
          if (Date.now() > statePerf.until + 80) return;
          const entries = list.getEntries ? list.getEntries() : [];
          for (let i = 0; i < entries.length; i += 1) {
            if ((entries[i]?.duration || 0) >= 50) statePerf.longTasks += 1;
          }
        });
        longTaskObs.observe({ entryTypes: ['longtask'] });
      } catch {
        longTaskObs = null;
      }
    }
  }
  const step = (ts) => {
    if (statePerf.lastTs) {
      const dt = ts - statePerf.lastTs;
      const roundedDt = Math.round(dt);
      if (roundedDt > statePerf.maxFrameMs) statePerf.maxFrameMs = roundedDt;
      const ioDef = window.__octoIoDefer;
      if (ioDef && typeof ioDef.isDeferring === 'function' && ioDef.isDeferring()) {
        if (roundedDt > statePerf.scrollMaxFrameMs) statePerf.scrollMaxFrameMs = roundedDt;
      }
      if (dt >= 34) statePerf.jankFrames += 1;
    }
    statePerf.lastTs = ts;
    if (Date.now() < statePerf.until) {
      statePerf.rafId = requestAnimationFrame(step);
      return;
    }
    statePerf.rafId = 0;
    const sample = {
      maxFrameMs: statePerf.maxFrameMs,
      scrollMaxFrameMs: statePerf.scrollMaxFrameMs,
      jankFrames: statePerf.jankFrames,
      longTasks: statePerf.longTasks,
      loaf: statePerf.worstLoaf,
      at: Date.now(),
    };
    statePerf.samples.push(sample);
    if (statePerf.samples.length > 12) statePerf.samples.shift();
    if (sample.maxFrameMs >= 55 && sample.at - statePerf.lastWarnAt > 8000) {
      statePerf.lastWarnAt = sample.at;
      try {
        console.warn('[octo-swipe-perf]', JSON.stringify(sample));
      } catch {}
    }
  };
  return {
    poke(delayMs) {
      const now = Date.now();
      statePerf.until = Math.max(statePerf.until, now + delayMs + 80);
      if (!statePerf.rafId) {
        statePerf.lastTs = 0;
        statePerf.maxFrameMs = 0;
        statePerf.scrollMaxFrameMs = 0;
        statePerf.jankFrames = 0;
        statePerf.longTasks = 0;
        statePerf.worstLoaf = null;
        statePerf.rafId = requestAnimationFrame(step);
      }
    },
    get samples() {
      return statePerf.samples;
    },
    stop() {
      if (statePerf.rafId) cancelAnimationFrame(statePerf.rafId);
      statePerf.rafId = 0;
      if (loafObs) loafObs.disconnect();
      if (longTaskObs) longTaskObs.disconnect();
    },
  };
})();
window.__octoSwipePerf = swipePerf;

let postScrollIdleId = 0;
let postScrollTimer = 0;
const cancelPostScrollFlush = () => {
  if (postScrollIdleId && typeof cancelIdleCallback === 'function') {
    cancelIdleCallback(postScrollIdleId);
    postScrollIdleId = 0;
  }
  if (postScrollTimer) {
    clearTimeout(postScrollTimer);
    postScrollTimer = 0;
  }
};
const flushAfterScroll = () => {
  postScrollIdleId = 0;
  postScrollTimer = 0;
  if (scrolling || document.visibilityState === 'hidden' || isOctoPipActive()) return;
  const vh = window.innerHeight || 900;
  let promoted = false;
  if (idlePreSkinCards.size || incompleteIdleCards.size) {
    for (const pool of [idlePreSkinCards, incompleteIdleCards]) {
      for (const card of Array.from(pool)) {
        if (!card || !card.isConnected || card.dataset.octoMd3CardDone) {
          pool.delete(card);
          continue;
        }
        const r = card.getBoundingClientRect();
        if (r.bottom >= -160 && r.top <= vh + 160) {
          idlePreSkinCards.delete(card);
          incompleteIdleCards.delete(card);
          staleFeedCards.delete(card);
          pendingFragments.add(card);
          promoted = true;
        }
      }
    }
  }
  if (dirtyWhileScrolling) {
    dirtyWhileScrolling = false;
    const cards = document.querySelectorAll(FEED_CARD_SEL);
    for (let i = 0; i < cards.length; i += 1) {
      const card = cards[i];
      const done = Boolean(card.dataset.octoMd3CardDone) && !staleFeedCards.has(card);
      let needsStageReskin = false;
      if (done) {
        const vid = card.querySelector('video');
        if (
          vid &&
          !vid.closest(
            '[' +
              SURFACE +
              '="video-stage"], [class*="DivBasicPlayerWrapper"], [class*="xgplayer"]',
          )
        ) {
          needsStageReskin = true;
        }
      }
      if (done && !needsStageReskin) continue;
      const r = card.getBoundingClientRect();
      if (r.bottom >= -160 && r.top <= vh + 160) {
        staleFeedCards.delete(card);
        pendingFragments.add(card);
        promoted = true;
      }
    }
  }
  if (promoted) scheduleScan();
  if (dirtyWhileHidden) {
    dirtyWhileHidden = false;
    scheduleScan();
  }
};

const markSwipeActivity = (delayMs = 550) => {
  scrolling = true;
  lastScrollAt = Date.now();
  window.__octoSwipeUntil = Math.max(Number(window.__octoSwipeUntil) || 0, lastScrollAt + delayMs);
  swipePerf.poke(delayMs);
  cancelPostScrollFlush();
  clearTimeout(scrollScanTimer);
  scrollScanTimer = setTimeout(() => {
    scrolling = false;
    if (
      idlePreSkinCards.size ||
      incompleteIdleCards.size ||
      dirtyWhileScrolling ||
      dirtyWhileHidden
    ) {
      if (typeof requestIdleCallback === 'function') {
        postScrollIdleId = requestIdleCallback(flushAfterScroll, { timeout: 250 });
      } else {
        postScrollTimer = setTimeout(flushAfterScroll, 16);
      }
    }
  }, delayMs);
};
window.__octoMarkSwipe = markSwipeActivity;
const onScroll = () => markSwipeActivity(550);
const onWheelSwipe = (e) => {
  if (Math.abs(e.deltaY) >= 10) markSwipeActivity(550);
};
const onKeySwipe = (e) => {
  const k = e.key;
  if (k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'PageDown' && k !== 'PageUp') return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  markSwipeActivity(550);
};

const onVisibility = () => {
  if (document.visibilityState !== 'hidden' && !isOctoPipActive()) {
    if (dirtyWhileHidden) {
      dirtyWhileHidden = false;
      scheduleScan(true);
    }
    scheduleSeekLoop(true, true);
  }
};
const onFullscreenOrPipChange = () => {
  if (isOctoPipActive()) {
    if (seekRafId) {
      cancelAnimationFrame(seekRafId);
      seekRafId = 0;
    }
    if (seekDelayTimer) {
      clearTimeout(seekDelayTimer);
      seekDelayTimer = 0;
    }
    return;
  }
  if (document.visibilityState !== 'hidden' && dirtyWhileHidden && !document.fullscreenElement) {
    dirtyWhileHidden = false;
    scheduleScan(true);
  }
  if (activeSeekbars.size) scheduleSeekLoop(true, true);
};
let lastPopPath = safeUrlPathname(location.href);
const isFeedVideoPath = (p) =>
  p === '/' ||
  /^\/(?:foryou|following|friends)(?:\/|$)/i.test(p) ||
  /^\/@[^/]+\/(?:video|photo)\/\d+/i.test(p);
const onPopState = () => {
  const prevPath = lastPopPath;
  const nextPath = safeUrlPathname(location.href);
  lastPopPath = nextPath;
  if (isFeedVideoPath(prevPath) && isFeedVideoPath(nextPath)) {
    markSwipeActivity(550);
    refresh();
    return;
  }
  invalidateMsgContextCache();
  scheduleScan(true);
};
const onViewportResize = () => {
  if (window.innerWidth > 0 && window.innerHeight > 0) {
    scheduleSeekLoop(true, true);
  }
  if (!zeroViewportPending || window.innerWidth < 1 || window.innerHeight < 1) return;
  zeroViewportPending = false;
  scheduleScan(true);
};
const RIPPLE = 'data-octo-md3-ripple';
const motionReduce =
  typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
const RIPPLE_TARGET_SELECTOR =
  'button, [role="button"], [role="tab"], [' +
  SURFACE +
  '="sidenav"] a, [' +
  SURFACE +
  '="drawer"] a, [' +
  SURFACE +
  '="chip"], [' +
  SURFACE +
  '="chip-active"]';

const onPointerDown = (event) => {
  if (event.button !== 0 || LOW_SPEC || motionReduce?.matches) return;
  if (document.documentElement?.hasAttribute('data-octo-rainbow')) return;
  const raw = event.target;
  if (!(raw instanceof Element)) return;
  if (
    raw.closest(
      '#octo-badge-modal, .octo-user-badge, video, input, textarea, select, [contenteditable], [role="switch"], [role="slider"], [' +
        ACCENT +
        '="switch"], [' +
        ACCENT +
        '="switch-off"], [' +
        SURFACE +
        '="player-volume-slider"], [' +
        SURFACE +
        '="player-volume-thumb"]',
    )
  ) {
    return;
  }
  const target = raw.closest(RIPPLE_TARGET_SELECTOR);
  if (!target || isOctoEl(target) || target.disabled) return;
  if (target.getAttribute('aria-disabled') === 'true') return;
  if (target.matches('[data-e2e="tiktok-logo"], [data-octo-md3-logo="1"]')) return;
  const rect = target.getBoundingClientRect();
  if (!rect.width || !rect.height || rect.width > 480 || rect.height > 160) return;
  const pos = getComputedStyle(target).position;
  const attrVal = pos === 'static' ? 'rel' : '1';
  const rx = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
  const ry = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
  const diameter = Math.ceil(Math.hypot(rect.width, rect.height) * 2);
  target.style.setProperty('--octo-rx', rx.toFixed(1) + 'px');
  target.style.setProperty('--octo-ry', ry.toFixed(1) + 'px');
  target.style.setProperty('--octo-rd', diameter + 'px');
  if (target.hasAttribute(RIPPLE)) {
    target.removeAttribute(RIPPLE);
    requestAnimationFrame(() => {
      if (target.isConnected) target.setAttribute(RIPPLE, attrVal);
    });
  } else {
    target.setAttribute(RIPPLE, attrVal);
  }
  clearTimeout(target._octoSiteRippleTimer);
  target._octoSiteRippleTimer = setTimeout(() => {
    target.removeAttribute(RIPPLE);
  }, 460);
};

const onClick = (event) => {
  const raw = event && event.target;
  if (raw instanceof Element) {
    if (
      raw.closest(
        '[data-e2e="arrow-down"], [data-e2e="arrow-up"], [data-e2e="feed-navigation-next"], [data-e2e="feed-navigation-prev"]',
      )
    ) {
      markSwipeActivity(550);
    } else if (!raw.closest(REACTION_EXCLUDE_E2E)) {
      const rxEl = raw.closest(REACTION_INCLUDE_E2E + ', [class*="ButtonActionItem"]');
      const rxBtn = !rxEl ? raw.closest('button, [role="button"]') : null;
      const rxScope =
        (rxEl && resolveActionScope(rxEl)) ||
        (rxBtn && rxBtn.querySelector(REACTION_INCLUDE_E2E) ? rxBtn : null);
      if (
        rxScope &&
        !isOctoEl(rxScope) &&
        !rxScope.closest('[class*="DivSideNavContainer"], [' + SURFACE + '="sidenav"]')
      ) {
        scheduleReactionScan(rxScope);
      }
    }
  }
  if (MODE === 'dark' && isMessagesContext()) scheduleScan();
};

const state = {
  mode: MODE,
  amoled: AMOLED,
  lowSpec: LOW_SPEC,
  attrObserver: null,
  domObserver: null,
  apply,
  refresh,
  registerShadowHost(host) {
    if (host instanceof Element && host.shadowRoot) {
      knownShadowHosts.add(host);
      if (state.domObserver && observerOpts && !observedShadows.has(host.shadowRoot)) {
        observedShadows.add(host.shadowRoot);
        state.domObserver.observe(host.shadowRoot, observerOpts);
      }
      fullScanPending = true;
      scheduleScan();
    }
  },
  refreshSeekMarkers() {
    for (const sb of activeSeekbars) {
      const meta = seekbarState.get(sb);
      if (meta) {
        meta.lastMarkersKey = '';
        meta.dirty = true;
      }
    }
    if (activeSeekbars.size) scheduleSeekLoop(true);
  },
  stop() {
    if (timer) clearTimeout(timer);
    if (scrollScanTimer) clearTimeout(scrollScanTimer);
    cancelPostScrollFlush();
    window.removeEventListener('popstate', onPopState);
    window.removeEventListener('resize', onViewportResize);
    window.removeEventListener('scroll', onScroll, { capture: true });
    window.removeEventListener('wheel', onWheelSwipe, { capture: true });
    document.removeEventListener('keydown', onKeySwipe, { capture: true });
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('fullscreenchange', onFullscreenOrPipChange, true);
    document.removeEventListener('octo-pip-change', onFullscreenOrPipChange);
    document.removeEventListener('pointerover', onPointerMove, true);
    document.removeEventListener('pointermove', onPointerMove, true);
    document.removeEventListener('pointerout', onPointerMove, true);
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('click', onClick, true);
    if (hoverFrame) cancelAnimationFrame(hoverFrame);
    if (hoverRetryTimer) clearTimeout(hoverRetryTimer);
    if (layoutFallbackTimer) clearTimeout(layoutFallbackTimer);
    stopSeekbars();
    if (cardVisObserver) {
      cardVisObserver.disconnect();
      cardVisObserver = null;
    }
    cancelIdlePreSkin();
    idlePreSkinCards.clear();
    incompleteIdleCards.clear();
    document.querySelectorAll('[data-octo-md3-card-done]').forEach((el) => {
      delete el.dataset.octoMd3CardDone;
    });
    if (railObserver) railObserver.disconnect();
    if (state.attrObserver) state.attrObserver.disconnect();
    if (state.domObserver) state.domObserver.disconnect();
    pendingShadowSubtrees.clear();
    if (document.documentElement) {
      document.documentElement.removeAttribute(ATTR);
      document.documentElement.removeAttribute(AMOLED_ATTR);
      document.documentElement.removeAttribute('data-octo-low-spec');
    }
    for (const scopeRoot of [document, ...collectShadowRoots(document)]) {
      scopeRoot.querySelectorAll('[' + ACCENT + ']').forEach((el) => el.removeAttribute(ACCENT));
      scopeRoot.querySelectorAll('[' + NAV + ']').forEach((el) => el.removeAttribute(NAV));
      scopeRoot.querySelectorAll('[' + POS + ']').forEach((el) => el.removeAttribute(POS));
      scopeRoot
        .querySelectorAll('[' + BTN_GROUP + ']')
        .forEach((el) => el.removeAttribute(BTN_GROUP));
      scopeRoot.querySelectorAll('[' + ICON + ']').forEach((el) => el.removeAttribute(ICON));
      scopeRoot.querySelectorAll('[' + ACTION + ']').forEach((el) => el.removeAttribute(ACTION));
      scopeRoot.querySelectorAll('[' + SURFACE + ']').forEach((el) => el.removeAttribute(SURFACE));
      scopeRoot.querySelectorAll('[' + PROBE + ']').forEach((el) => el.removeAttribute(PROBE));
      scopeRoot.querySelectorAll('[' + FG + ']').forEach((el) => el.removeAttribute(FG));
      scopeRoot.querySelectorAll('[' + RIPPLE + ']').forEach((el) => el.removeAttribute(RIPPLE));
      for (const sc of ALL_SCOPES) {
        scopeRoot.querySelectorAll('[' + sc + ']').forEach((el) => el.removeAttribute(sc));
      }
    }
    document
      .querySelectorAll('[data-octo-md3-rail]')
      .forEach((el) => el.removeAttribute('data-octo-md3-rail'));
    document
      .querySelectorAll('[data-octo-md3-logo]')
      .forEach((el) => el.removeAttribute('data-octo-md3-logo'));
    document
      .querySelectorAll('[data-octo-md3-toggle-abs]')
      .forEach((el) => el.removeAttribute('data-octo-md3-toggle-abs'));
    document
      .querySelectorAll('[data-octo-md3-nav-slot]')
      .forEach((el) => el.removeAttribute('data-octo-md3-nav-slot'));
    document
      .querySelectorAll('[data-octo-md3-nav-slot-parent]')
      .forEach((el) => el.removeAttribute('data-octo-md3-nav-slot-parent'));
    document
      .querySelectorAll('[data-octo-md3-creator-pos]')
      .forEach((el) => el.removeAttribute('data-octo-md3-creator-pos'));
    document
      .querySelectorAll('[data-octo-md3-tab-wrap]')
      .forEach((el) => el.removeAttribute('data-octo-md3-tab-wrap'));
    document
      .querySelectorAll('[data-octo-md3-tab-extra]')
      .forEach((el) => el.removeAttribute('data-octo-md3-tab-extra'));
    document
      .querySelectorAll('[data-octo-md3-card-overlay]')
      .forEach((el) => el.removeAttribute('data-octo-md3-card-overlay'));
    document
      .querySelectorAll('[' + CHAT_LAYOUT + ']')
      .forEach((el) => el.removeAttribute(CHAT_LAYOUT));
    document.querySelectorAll('[' + CHAT_CLEAR + ']').forEach(clearChatClear);
    const veilEl = document.getElementById('octo-reel-veil');
    if (veilEl) {
      veilEl.getAnimations().forEach((animation) => animation.cancel());
      veilEl.style.opacity = '0';
    }
    if (window.__octoSwipeFreeze && typeof window.__octoSwipeFreeze.clearAll === 'function') {
      window.__octoSwipeFreeze.clearAll();
    }
    document.querySelectorAll('[data-octo-swipe-freeze]').forEach((el) => el.remove());
    document
      .querySelectorAll('[data-octo-freeze-pos]')
      .forEach((el) => el.removeAttribute('data-octo-freeze-pos'));
    document
      .querySelectorAll('[data-octo-md3-blur-hide]')
      .forEach((el) => el.removeAttribute('data-octo-md3-blur-hide'));
    swipePerf.stop();
    delete window.__octoSwipePerf;
    delete window.__octoSwipeUntil;
    delete window.__octoMarkSwipe;
    delete window.__octoMd3;
  },
};

window.addEventListener('popstate', onPopState);
window.addEventListener('resize', onViewportResize, { passive: true });
window.addEventListener('scroll', onScroll, { passive: true, capture: true });
window.addEventListener('wheel', onWheelSwipe, { passive: true, capture: true });
document.addEventListener('keydown', onKeySwipe, { passive: true, capture: true });
document.addEventListener('visibilitychange', onVisibility);
document.addEventListener('fullscreenchange', onFullscreenOrPipChange, true);
document.addEventListener('octo-pip-change', onFullscreenOrPipChange);
document.addEventListener('pointerover', onPointerMove, { capture: true, passive: true });
document.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
document.addEventListener('pointerout', onPointerMove, { capture: true, passive: true });
document.addEventListener('pointerdown', onPointerDown, true);
document.addEventListener('click', onClick, true);

const CLASS_TARGET_SELECTOR =
  'button, a, [role="button"], [role="tab"], [role="switch"], [role="dialog"], [class*="Switch"], [class*="Toggle"], [class*="TabItem"], [class*="DivSideNavContainer"], [' +
  SURFACE +
  '="sidenav"], [' +
  SURFACE +
  '="drawer"], [data-e2e="dm-new-conversation-item"], [role="option"], [class*="ConversationItem" i], [class*="ChatItem" i], [class*="SessionItem" i]';

const ACTION_TARGET_SELECTOR =
  '[class*="ButtonActionItem"], [class*="ButtonActionItem"] *, [class*="DivActionItemContainer"] *, [class*="ActionBar"] *, [data-e2e*="like"], [data-e2e*="like"] *, [data-e2e*="favorite"], [data-e2e*="favorite"] *, [data-e2e="undefined-icon"], [data-e2e="undefined-icon"] *, [data-e2e*="collect"], [data-e2e*="collect"] *, [data-e2e*="bookmark"], [data-e2e*="bookmark"] *, [data-e2e*="repost"], [data-e2e*="repost"] *, [class*="DivComment"] [class*="Like" i], [class*="DivComment"] [class*="Like" i] *';

const PLAYER_MUTATION_SCOPE =
  '[' +
  SURFACE +
  '="player-controls"], [data-e2e="anchoring-playback-chrome"], [data-e2e*="volume" i], [data-cinema-playback-control="volume"], [class*="DivVideoControlBottom"], [class*="DivPlayerControls"], [class*="DivBottomControls"], [class*="DivMediaControl"], [class*="DivControlBottom"]';
const PLAYER_WRAPPER_SCOPE =
  '[class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [class*="xgplayer"], [data-e2e="feed-video"]';
const PLAYER_NOISE_SEL =
  'xg-loading, xg-poster, xg-start, xg-enter, xg-error, xg-replay, xg-prompt, xg-mini-progress, xg-buffering, [class*="Loading" i], [class*="Spinner" i], [class*="Buffering" i], [class*="Poster" i], [class*="PlayOverlay" i], [class*="VideoMask" i], [class*="ClickArea" i]';
const PLAYER_STATE_KEEP_SEL =
  '[role="switch"], [role="dialog"], [role="menu"], [role="listbox"], [role="option"], [class*="Switch"], [class*="Toggle"], [data-e2e*="volume" i], [data-cinema-playback-panel="volume"], [data-cinema-playback-control="volume"]';
const SEEKBAR_SCOPE =
  '[class*="SeekBar"], [class*="ProgressBar"], [role="slider"], [' + SURFACE + '="player-seekbar"]';

const SCOPED_CONTENT_CONTAINER =
  '[' + SURFACE + '="live-chat"], [' + SURFACE + '="comments"], [class*="DivCommentList"]';
const ACTION_BAR_CONTAINER = '[class*="DivActionItemContainer"], [class*="ActionBar"]';
const STYLE_MD3_RE = /\b(?:color|background|fill|stroke|display)\b/i;
const SCOPED_INPUT_GUARD =
  '[' +
  SURFACE +
  '="live-chat-input"], [' +
  SURFACE +
  '="comment-input"], [contenteditable], textarea, input';
const isActionMutationTarget = (el) => {
  if (!(el instanceof Element)) return false;
  if (el.matches(ACTION_TARGET_SELECTOR) || el.matches(ACTION_BAR_CONTAINER)) return true;
  if (el.matches('button, [role="button"]') && el.querySelector(REACTION_INCLUDE_E2E)) {
    return true;
  }
  return false;
};
const resolveActionScope = (el) => {
  if (!(el instanceof Element)) return null;
  const direct =
    el.closest(ACTION_BAR_CONTAINER) ||
    el.closest('[class*="ButtonActionItem"]')?.parentElement ||
    null;
  if (direct) return direct;
  const ctrl = el.closest('button, [role="button"]');
  if (
    ctrl &&
    (ctrl.matches(REACTION_CONTROL_SELECTOR) || ctrl.querySelector(REACTION_INCLUDE_E2E))
  ) {
    return ctrl;
  }
  const e2eHost = el.closest(REACTION_INCLUDE_E2E);
  if (e2eHost && !e2eHost.matches(FEED_CARD_SEL + ', main, body, section')) {
    return e2eHost;
  }
  return null;
};
const pendingReactionFragments = new Set();
let reactionTimer = null;
let lastReactionScanAt = 0;
const runReactionScan = () => {
  if (isOctoPipActive() || scrolling) {
    for (const el of pendingReactionFragments) {
      if (el && el.isConnected) pendingFragments.add(el);
    }
    pendingReactionFragments.clear();
    dirtyWhileScrolling = true;
    return;
  }
  const list = Array.from(pendingReactionFragments).filter((el) => el && el.isConnected);
  pendingReactionFragments.clear();
  if (!list.length) return;
  lastReactionScanAt = Date.now();
  const dedup = list.filter(
    (frag, idx) => !list.some((other, j) => j !== idx && other.contains(frag)),
  );
  for (const frag of dedup) {
    invalidateReactionTree(frag);
    runSafe('syncActionIcons:reaction', () => {
      const bgCache = new WeakMap();
      syncActionIcons(frag, null, bgCache, collectMediaRects(frag));
    });
  }
};
const scheduleReactionScan = (frag) => {
  if (!(frag instanceof Element) || !frag.isConnected) return;
  invalidateReactionTree(frag);
  pendingReactionFragments.add(frag);
  if (reactionTimer) return;
  const minGap = LOW_SPEC ? 160 : 60;
  const minDelay = LOW_SPEC ? 80 : 35;
  const elapsed = Date.now() - lastReactionScanAt;
  const delay = elapsed < minGap ? Math.max(minDelay, minGap - elapsed) : minDelay;
  reactionTimer = setTimeout(() => {
    reactionTimer = null;
    runReactionScan();
  }, delay);
};

const IGNORED_HEAD_TAGS = new Set([
  'HEAD',
  'LINK',
  'META',
  'SCRIPT',
  'STYLE',
  'TITLE',
  'NOSCRIPT',
  'BASE',
]);

state.ensureObservers = () => {
  const root = document.documentElement;
  if (!root || typeof MutationObserver === 'undefined') return;
  if (!state.attrObserver) {
    state.attrObserver = new MutationObserver(() => {
      seekThemeCache = null;
      const current = document.documentElement;
      if (current && current.getAttribute(ATTR) !== state.mode) {
        current.setAttribute(ATTR, state.mode);
      }
    });
    state.attrObserver.observe(root, { attributes: true, attributeFilter: [ATTR] });
  }
  if (!state.domObserver) {
    state.domObserver = new MutationObserver((mutations) => {
      if (isOctoPipActive()) {
        dirtyWhileHidden = true;
        return;
      }
      if (scrolling || Date.now() < (Number(window.__octoSwipeUntil) || 0)) {
        for (let i = 0; i < mutations.length; i += 1) {
          const added = mutations[i].addedNodes;
          if (!added || !added.length) continue;
          for (let j = 0; j < added.length; j += 1) {
            const n = added[j];
            if (
              n.nodeType === 1 &&
              (n.getAttribute?.('role') === 'dialog' || n.getAttribute?.('aria-modal') === 'true')
            ) {
              urgentScanPending = true;
              fullScanPending = true;
              scheduleScan();
              return;
            }
          }
        }
        dirtyWhileScrolling = true;
        return;
      }
      const fsEl = document.fullscreenElement;
      let shouldSchedule = false;
      const msgAttrCtx = isMessagesContext();
      for (const mutation of mutations) {
        const t = mutation.target;
        if (fsEl && t instanceof Node && !fsEl.contains(t)) {
          dirtyWhileHidden = true;
          continue;
        }
        if (t instanceof Element) {
          if (IGNORED_HEAD_TAGS.has(t.tagName) || t.closest('head')) {
            continue;
          }
          if (
            isOctoEl(t) ||
            isCaptionNoiseEl(t) ||
            t.closest(
              '#octo-badge-modal, .octo-user-badge, [data-octo-streak], .octo-dm-sticker-fallback, .octo-md3-seek-markers, .octo-md3-seek-marker',
            )
          ) {
            continue;
          }
          if (mutation.type === 'attributes') {
            if (t.matches(PLAYER_NOISE_SEL) || t.closest(PLAYER_NOISE_SEL)) {
              continue;
            }
            const isAction = isActionMutationTarget(t);
            if (isAction || t.matches(ACTION_BAR_CONTAINER)) {
              invalidateReactionTree(t);
            } else {
              invalidateMemoNode(t);
            }
            const inSidenav = Boolean(
              t.closest('[class*="DivSideNavContainer"], [' + SURFACE + '="sidenav"]'),
            );
            const inNavOrPlayer = Boolean(inSidenav || t.closest(PLAYER_MUTATION_SCOPE));
            if (mutation.attributeName === 'fill' || mutation.attributeName === 'stroke') {
              if (!msgAttrCtx && !isAction && !inNavOrPlayer) {
                continue;
              }
              if (!msgAttrCtx && isAction && !inSidenav) {
                const actionScope = resolveActionScope(t);
                if (actionScope) {
                  scheduleReactionScan(actionScope);
                  continue;
                }
              }
              fullScanPending = true;
              shouldSchedule = true;
              continue;
            }
            if (mutation.attributeName === 'style') {
              if (t.closest(SEEKBAR_SCOPE)) continue;
              const inPlayer = Boolean(t.closest(PLAYER_MUTATION_SCOPE));
              if (!msgAttrCtx && !isAction && !inPlayer) continue;
              if (!msgAttrCtx) {
                const rawStyle = t.getAttribute('style');
                if (rawStyle && !STYLE_MD3_RE.test(rawStyle)) continue;
                if (isAction && !inSidenav) {
                  const actionScope = resolveActionScope(t);
                  if (actionScope) {
                    scheduleReactionScan(actionScope);
                    continue;
                  }
                }
              }
            } else if (mutation.attributeName === 'class') {
              const playerBar = t.closest(PLAYER_MUTATION_SCOPE);
              if (
                !msgAttrCtx &&
                !t.matches(CLASS_TARGET_SELECTOR) &&
                !isAction &&
                !playerBar &&
                !t.closest(
                  '[class*="DivVideoInfo"], [class*="DivDescription"], [data-e2e="video-desc"]',
                )
              ) {
                continue;
              }
              if (
                !msgAttrCtx &&
                !isAction &&
                (playerBar || t.closest(PLAYER_WRAPPER_SCOPE)) &&
                !t.matches(PLAYER_STATE_KEEP_SEL) &&
                !t.closest(
                  '[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [data-e2e*="volume" i], [data-cinema-playback-panel="volume"]',
                ) &&
                (Boolean(t.closest('[' + SURFACE + '="player-controls"]')) ||
                  t.closest(FEED_CARD_SEL)?.dataset.octoMd3CardDone === '1' ||
                  t.closest(PLAYER_WRAPPER_SCOPE)?.dataset.octoMd3CardDone === '1')
              ) {
                continue;
              }
              if (!msgAttrCtx && isAction && !inSidenav) {
                const actionScope = resolveActionScope(t);
                if (actionScope) {
                  scheduleReactionScan(actionScope);
                  continue;
                }
              }
            } else if (!msgAttrCtx && mutation.attributeName === 'data-e2e' && !isAction) {
              continue;
            } else if (
              !msgAttrCtx &&
              (mutation.attributeName === 'data-liked' ||
                mutation.attributeName === 'data-state') &&
              !isAction &&
              !t.matches(CLASS_TARGET_SELECTOR)
            ) {
              continue;
            } else if (!msgAttrCtx && isAction && !inSidenav) {
              const actionScope = resolveActionScope(t);
              if (actionScope) {
                scheduleReactionScan(actionScope);
                continue;
              }
            }
            if (
              !msgAttrCtx &&
              !t.closest(
                '[class*="DivSideNavContainer"], [' +
                  SURFACE +
                  '="sidenav"], [role="dialog"], [aria-modal="true"]',
              )
            ) {
              const feedAttrScope =
                t.closest(PLAYER_MUTATION_SCOPE) ||
                t.closest(FEED_MUTATION_SCOPE) ||
                (t.matches(CLASS_TARGET_SELECTOR) ? t.parentElement || t : null);
              if (feedAttrScope) {
                pendingFragments.add(feedAttrScope);
                shouldSchedule = true;
                continue;
              }
            }
            fullScanPending = true;
            shouldSchedule = true;
            continue;
          }
        }
        if (mutation.addedNodes.length > 0 || mutation.removedNodes.length > 0) {
          const hostEl = t instanceof Element ? t : null;
          if (hostEl && (isCaptionNoiseEl(hostEl) || hostEl.closest(PLAYER_NOISE_SEL))) continue;
          const inTimerOrSeek = Boolean(hostEl && hostEl.closest(SEEKBAR_SCOPE + ', time'));
          const inPlayerWrapper = Boolean(hostEl && hostEl.closest(PLAYER_WRAPPER_SCOPE));
          const inOverlayOrAction = Boolean(
            hostEl &&
            hostEl.closest(
              ACTION_BAR_CONTAINER +
                ', ' +
                REACTION_INCLUDE_E2E +
                ', [class*="ButtonActionItem"], [role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"]',
            ),
          );
          const scopedHost =
            hostEl &&
            !hostEl.closest(SCOPED_INPUT_GUARD) &&
            hostEl.closest(SCOPED_CONTENT_CONTAINER);
          const actionBarHost =
            hostEl && !hostEl.closest(SCOPED_INPUT_GUARD) && hostEl.closest(ACTION_BAR_CONTAINER);
          const reactionScope =
            hostEl &&
            !hostEl.closest(SCOPED_INPUT_GUARD) &&
            !hostEl.closest('[class*="DivSideNavContainer"], [' + SURFACE + '="sidenav"]')
              ? resolveActionScope(hostEl)
              : null;
          if (mutation.addedNodes.length === 0) {
            if (reactionScope) scheduleReactionScan(reactionScope);
            continue;
          }
          const feedHost =
            !msgAttrCtx &&
            hostEl &&
            !hostEl.closest(SCOPED_INPUT_GUARD) &&
            !hostEl.closest(
              '[role="dialog"], [aria-modal="true"], [class*="DivSideNavContainer"], [' +
                SURFACE +
                '="sidenav"]',
            )
              ? hostEl.closest(FEED_MUTATION_SCOPE)
              : null;
          for (const n of mutation.addedNodes) {
            if (
              n.nodeType === 1 &&
              !isOctoEl(n) &&
              !isCaptionNoiseEl(n) &&
              !n.matches?.(PLAYER_NOISE_SEL) &&
              !IGNORED_HEAD_TAGS.has(n.tagName) &&
              n.tagName !== 'VIDEO' &&
              n.tagName !== 'SOURCE' &&
              n.tagName !== 'TRACK' &&
              n.tagName !== 'CANVAS' &&
              !(
                inPlayerWrapper &&
                !inOverlayOrAction &&
                (n.tagName === 'IMG' || n.tagName === 'SVG' || n.tagName === 'PATH')
              ) &&
              !n.classList?.contains('octo-user-badge') &&
              !n.hasAttribute?.('data-octo-streak') &&
              !n.classList?.contains('octo-dm-sticker-fallback') &&
              !n.classList?.contains('octo-md3-seek-markers') &&
              !n.classList?.contains('octo-md3-seek-marker')
            ) {
              if (inTimerOrSeek && !n.matches('[role="slider"], button, [role="button"]')) {
                continue;
              }
              if (n.shadowRoot) {
                knownShadowHosts.add(n);
              } else if (n.tagName && n.tagName.includes('-')) {
                if (pendingShadowSubtrees.size < 32) {
                  pendingShadowSubtrees.add(n);
                }
              }
              if (
                (!feedHost && !actionBarHost && !scopedHost && !n.matches(FEED_MUTATION_SCOPE)) ||
                n.matches(
                  '[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [role="tooltip"]',
                )
              ) {
                stampOverlayScopeImmediate(n);
              }
              if (reactionScope) {
                scheduleReactionScan(reactionScope);
              } else if (hostEl) {
                invalidateMemoNode(hostEl);
              }
              const isDialog = n.matches('[role="dialog"], [aria-modal="true"]');
              if (isDialog) {
                urgentScanPending = true;
                fullScanPending = true;
              } else if (
                n.matches(
                  '[role="tooltip"], [class*="TUXTooltip-tooltip"], [class*="TUXTooltip-content"]',
                )
              ) {
                pendingFragments.add(n);
              } else if (actionBarHost) {
                pendingFragments.add(actionBarHost);
              } else if (reactionScope) {
                pendingFragments.add(reactionScope);
              } else if (scopedHost) {
                pendingFragments.add(n);
              } else if (!msgAttrCtx && n.matches(FEED_MUTATION_SCOPE)) {
                pendingFragments.add(n);
              } else if (feedHost) {
                pendingFragments.add(feedHost);
              } else if (!msgAttrCtx && n.querySelector && n.querySelector(FEED_CARD_SEL)) {
                const cards = n.querySelectorAll(FEED_CARD_SEL);
                for (const card of cards) pendingFragments.add(card);
                if (!cards.length) continue;
              } else {
                fullScanPending = true;
              }
              shouldSchedule = true;
              if (fullScanPending) break;
            } else if (
              n.nodeType === 3 &&
              !inTimerOrSeek &&
              n.textContent &&
              n.textContent.trim() &&
              !/^\d{1,2}:\d{2}/.test(n.textContent.trim())
            ) {
              if (reactionScope) {
                scheduleReactionScan(reactionScope);
              } else if (actionBarHost) {
                pendingFragments.add(actionBarHost);
                shouldSchedule = true;
              } else if (scopedHost && hostEl) {
                pendingFragments.add(hostEl);
                shouldSchedule = true;
              } else if (feedHost) {
                pendingFragments.add(feedHost);
                shouldSchedule = true;
              } else {
                fullScanPending = true;
                shouldSchedule = true;
              }
              if (fullScanPending) break;
            }
          }
        }
        if (shouldSchedule && fullScanPending) break;
      }
      if (fullScanPending) invalidateMsgContextCache();
      if (shouldSchedule) scheduleScan();
    });
    observerOpts = {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        'aria-current',
        'aria-selected',
        'aria-checked',
        'aria-pressed',
        'data-checked',
        'data-active',
        'data-selected',
        'data-state',
        'data-liked',
        'data-e2e',
        'class',
        'style',
        'fill',
        'stroke',
      ],
    };
    state.domObserver.observe(root, observerOpts);
  }
};

state.ensureObservers();
window.__octoMd3 = state;
apply();
