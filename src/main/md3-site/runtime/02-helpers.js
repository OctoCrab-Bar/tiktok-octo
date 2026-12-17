const applyStaticScopeRule = (root, isEl, rule) => {
  const attr = rule[0];
  const sel = rule[1];
  const guard = rule[2];
  const valFn = rule[3];
  const matched = new Set();
  if (isEl && !isOctoEl(root) && root.matches(sel) && (!guard || guard(root))) {
    matched.add(root);
  }
  for (const el of root.querySelectorAll(sel)) {
    if (!isOctoEl(el) && (!guard || guard(el))) matched.add(el);
  }
  if (usedScopeAttrs.has(attr)) {
    for (const el of root.querySelectorAll('[' + attr + ']')) {
      if (!matched.has(el)) delAttrIfSet(el, attr);
    }
    if (isEl && root.hasAttribute(attr) && !matched.has(root)) {
      delAttrIfSet(root, attr);
    }
  }
  if (matched.size > 0) {
    usedScopeAttrs.add(attr);
    for (const el of matched) setAttrIfDiff(el, attr, valFn ? valFn(el) : '1');
  }
};
const syncSurfaceAndAccentScopes = (root, isEl) => {
  if (isEl && root.hasAttribute(SURFACE)) {
    const sc = SURFACE_SCOPE_MAP[root.getAttribute(SURFACE)];
    if (sc) {
      usedScopeAttrs.add(sc);
      setAttrIfDiff(root, sc, '1');
    }
  }
  for (const el of root.querySelectorAll('[' + SURFACE + ']')) {
    const sc = SURFACE_SCOPE_MAP[el.getAttribute(SURFACE)];
    if (sc) {
      usedScopeAttrs.add(sc);
      setAttrIfDiff(el, sc, '1');
    }
  }
  if (isEl && root.hasAttribute(ACCENT)) {
    const sc = ACCENT_SCOPE_MAP[root.getAttribute(ACCENT)];
    if (sc) {
      usedScopeAttrs.add(sc);
      setAttrIfDiff(root, sc, '1');
    }
  }
  for (const el of root.querySelectorAll('[' + ACCENT + ']')) {
    const sc = ACCENT_SCOPE_MAP[el.getAttribute(ACCENT)];
    if (sc) {
      usedScopeAttrs.add(sc);
      setAttrIfDiff(el, sc, '1');
    }
  }
};
const syncStaticSurfaces = (root, rules = STATIC_SCOPE_RULES) => {
  if (!root || !root.querySelectorAll) return;
  const isEl = root instanceof Element;
  for (let i = 0; i < rules.length; i += 1) {
    applyStaticScopeRule(root, isEl, rules[i]);
  }
  syncSurfaceAndAccentScopes(root, isEl);
};
const syncStaticSurfacesAsync = async (root, yieldFn = null, rules = STATIC_SCOPE_RULES) => {
  if (!root || !root.querySelectorAll) return;
  const isEl = root instanceof Element;
  for (let i = 0; i < rules.length; i += 1) {
    applyStaticScopeRule(root, isEl, rules[i]);
    if ((i & 7) === 7 && yieldFn) await yieldFn();
  }
  syncSurfaceAndAccentScopes(root, isEl);
};
const syncPostScopeDeps = (root) => syncStaticSurfaces(root, POST_STATIC_SCOPE_RULES);
const stampOverlayNode = (el) => {
  if (!(el instanceof Element) || isOctoEl(el)) return;
  if (
    el.matches(
      '[role="dialog"], [aria-modal="true"], [class*="TUXModal-content"], [class*="DivModalContainer"], [class*="DivDialogContainer"]',
    ) &&
    !isModalBackdropWrapper(el) &&
    !el.parentElement?.closest('[' + SCOPE_DLG + ']')
  ) {
    usedScopeAttrs.add(SCOPE_DLG);
    setAttrIfDiff(el, SCOPE_DLG, '1');
  }
  if (
    el.matches('[class*="DivModalMask"], [class*="TUXModal-backdrop"], [class*="DivOverlayMask"]')
  ) {
    usedScopeAttrs.add(SCOPE_MSK);
    setAttrIfDiff(el, SCOPE_MSK, '1');
  }
  if (
    el.matches(
      '[role="menu"], [role="listbox"], [class*="TUXPopover-content"], [class*="DivPopupContainer"], [class*="DivDropdown"], [class*="DivMenuContainer"]',
    ) &&
    !el.parentElement?.closest('[' + SCOPE_POP + ']')
  ) {
    usedScopeAttrs.add(SCOPE_POP);
    setAttrIfDiff(el, SCOPE_POP, '1');
  }
  if (
    el.matches('[role="tooltip"], [class*="TUXTooltip-tooltip"], [class*="TUXTooltip-content"]')
  ) {
    usedScopeAttrs.add(SCOPE_TIP);
    setAttrIfDiff(el, SCOPE_TIP, '1');
  }
};
const stampOverlayScopeImmediate = (el) => {
  if (!(el instanceof Element) || isOctoEl(el)) return;
  stampOverlayNode(el);
  if (el.children && el.children.length > 0 && el.children.length <= 12) {
    const nested = el.querySelectorAll(
      '[role="dialog"], [aria-modal="true"], [class*="TUXModal-content"], [class*="DivModalContainer"], [class*="DivDialogContainer"], [class*="DivModalMask"], [class*="TUXModal-backdrop"], [class*="DivOverlayMask"], [role="menu"], [role="listbox"], [class*="TUXPopover-content"], [class*="DivPopupContainer"], [class*="DivDropdown"], [class*="DivMenuContainer"], [role="tooltip"], [class*="TUXTooltip-tooltip"], [class*="TUXTooltip-content"]',
    );
    for (const child of nested) stampOverlayNode(child);
  }
};
const isOctoEl = (el) => {
  if (!el || typeof el.getAttribute !== 'function') return false;
  if ((el.getAttribute('id') || '').startsWith('octo-')) return true;
  if (el.hasAttribute('data-octo-streak')) return true;
  const cls = el.getAttribute('class') || '';
  return cls.includes('octo-streak-');
};
const safeUrlPathname = (raw) => {
  try {
    return new URL(raw, location.href).pathname || '';
  } catch {
    return '';
  }
};
const reportedScanErrors = new Set();
const runSafe = (label, fn, fallback = undefined) => {
  try {
    return fn();
  } catch (err) {
    if (!reportedScanErrors.has(label)) {
      reportedScanErrors.add(label);
      console.warn('[octo-md3]', label, err && err.message ? err.message : String(err));
    }
    return fallback;
  }
};
const isTikTokRedAttr = (el) => {
  const fill = (el.getAttribute('fill') || '').trim();
  const stroke = (el.getAttribute('stroke') || '').trim();
  const re = /^#(?:fe2c55|ff3b5c|ea284e)$/i;
  return re.test(fill) || re.test(stroke);
};

const isTikTokYellowAttr = (el) => {
  const fill = (el.getAttribute('fill') || '').trim();
  const stroke = (el.getAttribute('stroke') || '').trim();
  const re = /^#(?:face15|ffc800|ffb800|ffcc00|f5b800|f9c900|ffd400)$/i;
  return re.test(fill) || re.test(stroke);
};

const parseAlpha = (raw) => {
  if (raw === undefined || raw === null || raw === '') return 1;
  const s = String(raw).trim();
  const num = parseFloat(s);
  if (!Number.isFinite(num)) return 1;
  return Math.max(0, Math.min(1, s.endsWith('%') ? num / 100 : num));
};

const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));

const linearToByte = (c) => {
  const clamped = Math.max(0, Math.min(1, c));
  const srgb = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return clampByte(srgb * 255);
};

const oklabToRgb = (L, a, b, alpha) => {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return {
    r: linearToByte(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: linearToByte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: linearToByte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: alpha,
  };
};

const parseRgb = (value) => {
  const str = String(value || '').trim();
  if (!str || str === 'none' || str === 'transparent') return null;
  const m = str.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.%]+))?\s*\)$/i,
  );
  if (m) {
    const alpha = parseAlpha(m[4]);
    if (!alpha) return null;
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: alpha };
  }
  const m4 = str.match(/^rgba?\(\s*([\d.%]+)\s+([\d.%]+)\s+([\d.%]+)(?:\s*\/\s*([\d.%]+))?\s*\)$/i);
  if (m4) {
    const alpha = parseAlpha(m4[4]);
    if (!alpha) return null;
    const ch = (s) => (s.endsWith('%') ? (parseFloat(s) / 100) * 255 : parseFloat(s));
    return { r: ch(m4[1]), g: ch(m4[2]), b: ch(m4[3]), a: alpha };
  }
  const cs = str.match(
    /^color\(\s*srgb\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)(?:\s*\/\s*([\d.%]+))?\s*\)$/i,
  );
  if (cs) {
    const alpha = parseAlpha(cs[4]);
    if (!alpha) return null;
    return {
      r: clampByte(parseFloat(cs[1]) * 255),
      g: clampByte(parseFloat(cs[2]) * 255),
      b: clampByte(parseFloat(cs[3]) * 255),
      a: alpha,
    };
  }
  const lch = str.match(
    /^oklch\(\s*([\d.%]+)\s+([\d.%]+)\s+([-\d.]+(?:deg|rad|turn)?)(?:\s*\/\s*([\d.%]+))?\s*\)$/i,
  );
  if (lch) {
    const alpha = parseAlpha(lch[4]);
    if (!alpha) return null;
    const L = lch[1].endsWith('%') ? parseFloat(lch[1]) / 100 : parseFloat(lch[1]);
    const C = lch[2].endsWith('%') ? (parseFloat(lch[2]) / 100) * 0.4 : parseFloat(lch[2]);
    let hDeg = parseFloat(lch[3]);
    if (lch[3].endsWith('rad')) hDeg = (hDeg * 180) / Math.PI;
    else if (lch[3].endsWith('turn')) hDeg *= 360;
    const rad = (hDeg * Math.PI) / 180;
    return oklabToRgb(L, C * Math.cos(rad), C * Math.sin(rad), alpha);
  }
  const lab = str.match(
    /^oklab\(\s*([\d.%]+)\s+([-\d.%]+)\s+([-\d.%]+)(?:\s*\/\s*([\d.%]+))?\s*\)$/i,
  );
  if (lab) {
    const alpha = parseAlpha(lab[4]);
    if (!alpha) return null;
    const L = lab[1].endsWith('%') ? parseFloat(lab[1]) / 100 : parseFloat(lab[1]);
    const ab = (s) => (s.endsWith('%') ? (parseFloat(s) / 100) * 0.4 : parseFloat(s));
    return oklabToRgb(L, ab(lab[2]), ab(lab[3]), alpha);
  }
  return null;
};

const parseCssColor = (value) => {
  const rgb = parseRgb(value);
  if (rgb) return rgb;
  let clean = String(value || '')
    .trim()
    .replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    clean = clean
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  const n = parseInt(clean, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
};

const colorDist = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);

const isLightColor = (value) => {
  const c = typeof value === 'object' && value ? value : parseRgb(value);
  return Boolean(c && c.a >= 0.7 && c.r >= 200 && c.g >= 200 && c.b >= 200);
};

const isDarkColor = (value) => {
  const c = typeof value === 'object' && value ? value : parseRgb(value);
  return Boolean(c && c.a >= 0.5 && c.r <= 115 && c.g <= 115 && c.b <= 115);
};

const isNeutralDarkBg = (value) => {
  const c = typeof value === 'object' && value ? value : parseRgb(value);
  if (!c || c.a < 0.7 || c.r > 42 || c.g > 42 || c.b > 42) return false;
  return Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) <= 16;
};

const hasTikTokRedGradient = (value) => {
  if (!value || value === 'none') return false;
  return /(?:rgb\(\s*(?:254,\s*44,\s*85|255,\s*59,\s*92|255,\s*23,\s*100|234,\s*40,\s*78)|#(?:fe2c55|ff3b5c|ff1764|ea284e))/i.test(
    String(value),
  );
};

const isAuthContext = () => {
  if (/^\/(?:login|signup|register|passport|auth)(?:\/|$)/i.test(location.pathname || '')) {
    return true;
  }
  if (document.querySelector('video')) return false;
  return Boolean(
    document.querySelector(
      'a[href*="/signup"], a[href*="/login"], [class*="DivLogin" i], [class*="LoginContainer" i], [class*="AuthContainer" i], [class*="Passport" i]',
    ),
  );
};

const luminanceOf = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

const srgbChannel = (v) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};

const relLuminance = (c) =>
  0.2126 * srgbChannel(c.r) + 0.7152 * srgbChannel(c.g) + 0.0722 * srgbChannel(c.b);

const blendOver = (fg, bg) => {
  const a = fg.a >= 1 ? 1 : Math.max(0, fg.a);
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
};

const contrastRatioRgb = (fg, bg) => {
  const eff = fg.a < 1 ? blendOver(fg, bg) : fg;
  const l1 = relLuminance(eff);
  const l2 = relLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

const FEED_CARD_SEL =
  '[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [id^="column-item-video-container"], article[data-scroll-index], [class*="DivItemContainerV2"]';
const FEED_MUTATION_SCOPE =
  FEED_CARD_SEL +
  ', [data-e2e="user-post-item"], [data-e2e="browse-video"], [class*="DivBrowserModeContainer"] [class*="DivVideoContainer"], [class*="DivVideoInfo"], [class*="DivDescription"], [class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"]';
let currentSkippedCards = null;
const staleFeedCards = new WeakSet();
const observedFeedCards = new WeakSet();
const idlePreSkinCards = new Set();
const incompleteIdleCards = new Set();
let idlePreSkinTimer = null;
let idlePreSkinCallback = 0;
let cardVisObserver = null;

const cancelIdlePreSkin = () => {
  if (idlePreSkinTimer) {
    clearTimeout(idlePreSkinTimer);
    idlePreSkinTimer = null;
  }
  if (idlePreSkinCallback && typeof cancelIdleCallback === 'function') {
    cancelIdleCallback(idlePreSkinCallback);
    idlePreSkinCallback = 0;
  }
};

const flushIdlePreSkin = () => {
  idlePreSkinTimer = null;
  idlePreSkinCallback = 0;
  if (!idlePreSkinCards.size) return;
  if (scrolling || isOctoPipActive() || document.visibilityState === 'hidden') {
    scheduleIdlePreSkin(450);
    return;
  }
  let nextCard = null;
  for (const card of idlePreSkinCards) {
    idlePreSkinCards.delete(card);
    if (card && card.isConnected && (staleFeedCards.has(card) || !card.dataset.octoMd3CardDone)) {
      nextCard = card;
      break;
    }
  }
  if (nextCard) {
    staleFeedCards.delete(nextCard);
    runSafe('scanFragment:idle', () => scanFragment(nextCard, { idle: true }));
  }
  if (idlePreSkinCards.size) scheduleIdlePreSkin(280);
};

const scheduleIdlePreSkin = (delayMs = 550) => {
  if (!idlePreSkinCards.size || idlePreSkinTimer || idlePreSkinCallback) return;
  idlePreSkinTimer = setTimeout(() => {
    idlePreSkinTimer = null;
    if (typeof requestIdleCallback === 'function') {
      idlePreSkinCallback = requestIdleCallback(flushIdlePreSkin, { timeout: 1200 });
    } else {
      flushIdlePreSkin();
    }
  }, delayMs);
};

const isSkippedFeedEl = (el) => {
  if (!currentSkippedCards || currentSkippedCards.size === 0 || !(el instanceof Element)) {
    return false;
  }
  const card = el.closest(FEED_CARD_SEL);
  return Boolean(card && currentSkippedCards.has(card));
};

const blurCheckedNodes = new WeakSet();
const BLUR_SCOPE_SEL =
  FEED_CARD_SEL + ', [class*="DivMediaCard"], [class*="DivBrowserModeContainer"]';
const hideComputedBlurBackdrops = (scopeRoot) => {
  if (!scopeRoot || !scopeRoot.querySelectorAll) return;
  const inFeedScope = scopeRoot instanceof Element && scopeRoot.matches(BLUR_SCOPE_SEL);
  for (const el of scopeRoot.querySelectorAll('img, canvas, div')) {
    if (blurCheckedNodes.has(el)) continue;
    blurCheckedNodes.add(el);
    if (
      isOctoEl(el) ||
      el.id === 'octo-upscale' ||
      el.classList?.contains('octo-md3-seek-canvas') ||
      el.hasAttribute('data-octo-swipe-freeze') ||
      el.hasAttribute('data-octo-md3-blur-hide') ||
      el.matches('[class*="Avatar" i], [class*="Sticker" i], [class*="Emoji" i]')
    ) {
      continue;
    }
    if (!inFeedScope && !el.closest(BLUR_SCOPE_SEL)) continue;
    if (
      el.closest(
        '[role="dialog"], [role="menu"], [role="listbox"], [' + SURFACE + '="player-controls"]',
      )
    ) {
      continue;
    }
    if (el.tagName === 'DIV') {
      if (el.querySelector('video, button, [role="button"]') || (el.textContent || '').trim()) {
        continue;
      }
      const inlineFilter = el.style && el.style.filter;
      const inlineBgImg = el.style && el.style.backgroundImage;
      if (!inlineFilter && !inlineBgImg) {
        const r = el.getBoundingClientRect();
        if (r.width < 200 || r.height < 200) continue;
      }
    }
    const cs = getComputedStyle(el);
    if (cs && cs.filter && /blur\(/i.test(cs.filter)) {
      el.setAttribute('data-octo-md3-blur-hide', '1');
    }
  }
};

const ensureCardVisObserver = () => {
  if (cardVisObserver || typeof IntersectionObserver !== 'function') return cardVisObserver;
  cardVisObserver = new IntersectionObserver(
    (entries) => {
      const vh = window.innerHeight || 900;
      let queuedImmediate = false;
      let queuedIdle = false;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const card = entry.target;
        if (!(card instanceof Element) || !card.isConnected) continue;
        if (staleFeedCards.has(card) || !card.dataset.octoMd3CardDone) {
          const r = entry.boundingClientRect;
          if (r.bottom >= -160 && r.top <= vh + 160) {
            idlePreSkinCards.delete(card);
            staleFeedCards.delete(card);
            pendingFragments.add(card);
            queuedImmediate = true;
          } else {
            idlePreSkinCards.add(card);
            queuedIdle = true;
          }
        }
      }
      if (queuedImmediate) scheduleScan();
      if (queuedIdle) scheduleIdlePreSkin(180);
    },
    { rootMargin: '800px 0px', __octoNoDefer: true },
  );
  return cardVisObserver;
};

const observeFeedCard = (card) => {
  if (!(card instanceof Element) || observedFeedCards.has(card)) return;
  const obs = ensureCardVisObserver();
  if (!obs) return;
  observedFeedCards.add(card);
  obs.observe(card);
};

const collectSkippedFeedCards = (root, markAllStale = false) => {
  if (root !== document) return null;
  const cards = document.querySelectorAll(FEED_CARD_SEL);
  if (cards.length < 4) return null;
  const vh = window.innerHeight || 900;
  const topLimit = -vh * 1.1;
  const botLimit = vh * 2.1;
  const skipped = new Set();
  for (const card of cards) {
    const r = card.getBoundingClientRect();
    if (r.bottom < topLimit || r.top > botLimit) {
      skipped.add(card);
      if (markAllStale || !card.dataset.octoMd3CardDone) staleFeedCards.add(card);
      observeFeedCard(card);
    } else {
      staleFeedCards.delete(card);
    }
  }
  return skipped.size ? skipped : null;
};

const collectMediaRects = (root) => {
  const rects = [];
  for (const node of root.querySelectorAll(
    'video, [data-e2e="user-post-item"] img, [data-e2e="explore-item"] img, [data-e2e="search_top-item"] img, [data-e2e="favorites-item"] img, [class*="DivVideoCard"] img, [class*="DivExploreCard"] img, [class*="DivLiveCard"] img, [class*="DivBasicPlayerWrapper"] img, [class*="DivVideoWrapper"] img',
  )) {
    if (isOctoEl(node) || isSkippedFeedEl(node)) continue;
    const r = node.getBoundingClientRect();
    if (r.width >= 60 && r.height >= 60) rects.push({ node, rect: r });
  }
  return rects;
};

const MEDIA_UI_EXCLUDE =
  '[' +
  SURFACE +
  '="player-controls"], [' +
  SURFACE +
  '="comments"], [' +
  SURFACE +
  '="live-chat"], [' +
  SURFACE +
  '="drawer"], [role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], header, [' +
  SURFACE +
  '="header"], [' +
  SURFACE +
  '="sidenav"]';

const overlapsMedia = (el, mediaRects) => {
  if (!mediaRects || mediaRects.length === 0) return false;
  if (el.closest(MEDIA_UI_EXCLUDE)) return false;
  const er = el.getBoundingClientRect();
  if (er.width <= 0 || er.height <= 0) return false;
  for (const item of mediaRects) {
    if (item.node === el || el.contains(item.node)) continue;
    const mr = item.rect;
    if (
      er.right > mr.left + 1 &&
      er.left < mr.right - 1 &&
      er.bottom > mr.top + 1 &&
      er.top < mr.bottom - 1
    ) {
      return true;
    }
  }
  return false;
};

const plannedSurfaceBg = (kind) => {
  if (kind === 'chat-active') {
    return MODE === 'dark' ? { r: 86, g: 78, b: 112, a: 1 } : { r: 228, g: 219, b: 233, a: 1 };
  }
  if (
    kind === 'chat-hover' ||
    kind === 'chat-input' ||
    kind === 'live-chat-input' ||
    kind === 'comment-input' ||
    kind === 'field'
  ) {
    return MODE === 'dark' ? { r: 62, g: 56, b: 84, a: 1 } : { r: 226, g: 216, b: 232, a: 1 };
  }
  return MODE === 'dark'
    ? AMOLED
      ? { r: 8, g: 8, b: 10, a: 1 }
      : { r: 33, g: 29, b: 48, a: 1 }
    : { r: 239, g: 233, b: 243, a: 1 };
};

const effectiveBgInfo = (el, bgCache = null, mediaRects = null, nextSurface = null) => {
  if (bgCache && bgCache.has(el)) return bgCache.get(el);
  const layers = [];
  const walked = [];
  let cur = el;
  let base =
    MODE === 'dark'
      ? AMOLED
        ? { r: 0, g: 0, b: 0, a: 1 }
        : { r: 25, g: 22, b: 36, a: 1 }
      : { r: 246, g: 241, b: 248, a: 1 };
  let onMedia = false;
  let hadOpacity = false;
  while (cur && cur.nodeType === 1) {
    const planned = nextSurface ? nextSurface.get(cur) : null;
    if (planned === 'page') {
      // Подложка page делает фон элемента прозрачным; при замере (beginProbe)
      // там ещё видна исходная белая подложка сайта, поэтому пропускаем сам узел
      // и берём реальный фон родителя / body.
      cur =
        cur.parentElement || (cur.parentNode && cur.parentNode.host ? cur.parentNode.host : null);
      continue;
    }
    if (planned === 'video-stage') {
      base =
        MODE === 'dark'
          ? AMOLED
            ? { r: 0, g: 0, b: 0, a: 1 }
            : { r: 20, g: 18, b: 24, a: 1 }
          : { r: 230, g: 225, b: 235, a: 1 };
      break;
    }
    if (planned === 'live-stage') {
      base =
        MODE === 'dark'
          ? AMOLED
            ? { r: 0, g: 0, b: 0, a: 1 }
            : { r: 15, g: 13, b: 20, a: 1 }
          : { r: 246, g: 241, b: 248, a: 1 };
      break;
    }
    if (planned) {
      base = plannedSurfaceBg(planned);
      break;
    }
    if (cur !== el && bgCache && bgCache.has(cur)) {
      const cached = bgCache.get(cur);
      if (cached && !cached.onMedia) {
        base = cached.rgb;
        break;
      }
    }
    const cs = getComputedStyle(cur);
    const opRaw = parseFloat(cs.opacity);
    const op = Number.isFinite(opRaw) ? Math.max(0, Math.min(1, opRaw)) : 1;
    if (op < 0.99) hadOpacity = true;
    if (op < 1 && layers.length > 0) {
      for (const layer of layers) layer.a *= op;
    }
    const c = parseRgb(cs.backgroundColor);
    if (c && c.a * op > 0.02) {
      const effA = c.a * op;
      if (effA >= 0.96) {
        base = { r: c.r, g: c.g, b: c.b, a: 1 };
        if (bgCache && !hadOpacity) {
          bgCache.set(cur, {
            rgb: base,
            lum: relLuminance(base),
            lum255: luminanceOf(base),
            onMedia: false,
          });
        }
        break;
      }
      const layer = { r: c.r, g: c.g, b: c.b, a: effA };
      layers.push(layer);
      walked.push({ node: cur, layer, op });
    } else {
      walked.push({ node: cur, layer: null, op });
    }
    cur = cur.parentElement || (cur.parentNode && cur.parentNode.host ? cur.parentNode.host : null);
  }
  if (cur == null || cur.nodeType !== 1) {
    if (overlapsMedia(el, mediaRects)) {
      base = { r: 16, g: 16, b: 18, a: 1 };
      onMedia = true;
    }
  }
  if (bgCache && !onMedia && !hadOpacity && walked.length > 1) {
    let acc = base;
    for (let i = walked.length - 1; i >= 1; i -= 1) {
      const step = walked[i];
      if (step.layer) acc = blendOver(step.layer, acc);
      if (!bgCache.has(step.node)) {
        bgCache.set(step.node, {
          rgb: acc,
          lum: relLuminance(acc),
          lum255: luminanceOf(acc),
          onMedia: false,
        });
      }
    }
  }
  let rgb = base;
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    rgb = blendOver(layers[i], rgb);
  }
  const info = { rgb, lum: relLuminance(rgb), lum255: luminanceOf(rgb), onMedia };
  if (bgCache) bgCache.set(el, info);
  return info;
};

const isMessagesTopPage = () =>
  /^\/(?:messages|inbox|web[-_]?dm)(?:\/|$)|^\/(?:business-suite|tiktokstudio|creator-center)\/(?:[^/?#]*\/)*(?:messages|inbox|chat)(?:\/|$)|^\/business-suite\/?$/i.test(
    location.pathname || '',
  ) ||
  (/(^|\.)business\.tiktok\.com$/i.test(location.hostname || '') &&
    /^\/(?:$|messages|inbox|chat|i18n|creator)(?:\/|$)/i.test(location.pathname || ''));

const topPathIsMessages = () => {
  try {
    return Boolean(
      window.top &&
      window.top !== window &&
      /^\/(?:messages|inbox|business-suite|tiktokstudio|creator-center|web[-_]?dm)(?:\/|$)/i.test(
        window.top.location?.pathname || '',
      ),
    );
  } catch {
    return false;
  }
};

const isMessagesRoute = () =>
  isMessagesTopPage() ||
  topPathIsMessages() ||
  /^\/(?:business-suite|web[-_]?dm)(?:\/|$)/i.test(location.pathname || '') ||
  /^\/(?:tiktokstudio|creator-center)\/(?:[^/?#]*\/)*(?:messages|inbox|chat)(?:\/|$)/i.test(
    location.pathname || '',
  ) ||
  /business\.tiktok\.com/i.test(location.hostname || '') ||
  /\/(?:messages|inbox|business-suite)(?:\/|$)/i.test(document.referrer || '');

const isStudioUploadRoute = () =>
  /^\/(?:tiktokstudio|creator-center|upload)(?:\/|$)/i.test(location.pathname || '');

const isAvatarOrStoryTile = (el) => {
  if (!(el instanceof Element)) return false;
  if (
    el.matches(
      '[class*="Story" i], [data-e2e*="story" i], [class*="Avatar" i], [data-e2e*="avatar" i]',
    ) ||
    el.closest('[class*="Story" i], [data-e2e*="story" i]')
  ) {
    return true;
  }
  return Array.from(
    el.querySelectorAll('img, canvas, [class*="Avatar" i], [data-e2e*="avatar" i]'),
  ).some((media) => {
    if (media.matches('[class*="Avatar" i], [data-e2e*="avatar" i]')) return true;
    const r = media.getBoundingClientRect();
    return (
      r.width >= 20 ||
      r.height >= 20 ||
      Number(media.getAttribute('width')) >= 20 ||
      Number(media.getAttribute('height')) >= 20
    );
  });
};

const isUploadDropzone = (el, st = null) => {
  if (!(el instanceof Element) || isOctoEl(el)) return false;
  if (el.matches('body, html, #app, #root, main, [role="main"], header, nav')) return false;
  const cs = st || getComputedStyle(el);
  const borderStyle = [
    cs.borderTopStyle,
    cs.borderRightStyle,
    cs.borderBottomStyle,
    cs.borderLeftStyle,
  ].join(' ');
  const r = el.getBoundingClientRect();
  if (r.width < 180 || r.height < 100) return false;
  if (/(?:dashed|dotted)/i.test(borderStyle)) return true;
  if (isStudioUploadRoute() && el.querySelector('input[type="file"]')) {
    return r.width < window.innerWidth * 0.92 && r.height < window.innerHeight * 0.9;
  }
  return false;
};

const isInsetStudioCard = (el, r = null, st = null) => {
  if (!(el instanceof Element) || isOctoEl(el)) return false;
  if (el.matches('body, html, #app, #root, main, [role="main"]')) return false;
  const cs = st || getComputedStyle(el);
  const rect = r || el.getBoundingClientRect();
  if (isUploadDropzone(el, cs)) return true;
  if (rect.width >= window.innerWidth * 0.88 && rect.height >= window.innerHeight * 0.85) {
    return false;
  }
  const hasRadius = parseFloat(cs.borderTopLeftRadius) >= 6;
  const hasBorder =
    parseFloat(cs.borderTopWidth) >= 1 ||
    parseFloat(cs.borderRightWidth) >= 1 ||
    parseFloat(cs.borderBottomWidth) >= 1 ||
    parseFloat(cs.borderLeftWidth) >= 1;
  const hasShadow = Boolean(cs.boxShadow && cs.boxShadow !== 'none');
  return hasRadius || hasBorder || hasShadow || Boolean(el.querySelector('input[type="file"]'));
};

let msgCtxCache = { url: '', value: false, at: 0 };
const invalidateMsgContextCache = () => {
  msgCtxCache.at = 0;
};
const isMessagesContext = () => {
  if (isMessagesRoute()) return true;
  const href = location.href || '';
  const now = Date.now();
  if (msgCtxCache.url === href && now - msgCtxCache.at < 1500) {
    return msgCtxCache.value;
  }
  const value = Boolean(
    document.querySelector(
      '[data-e2e="chat-list-item"], [class*="SessionList" i], [class*="ConversationList" i], [class*="DivConversationList"], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i], [class*="DivChatMain"], [class*="DivChatBox"], [class*="IMProvider" i], [data-e2e="message-input-area"]',
    ),
  );
  msgCtxCache = { url: href, value, at: now };
  return value;
};

// Фирменный розово-красный TikTok (#fe2c55, #ff3b5c, #ea284e и приглушённый)
const isTikTokRed = (value) => {
  const c = parseRgb(value);
  if (!c || c.a < 0.15) return false;
  if (c.r >= 200 && c.g <= 105 && c.b >= 35 && c.b <= 145) return true;
  return c.r >= 95 && c.r >= c.g * 1.65 && c.r > c.b * 1.15 && c.g <= 115 && c.b <= 140;
};

// Фирменный жёлто-золотой TikTok (#face15, #ffc800, #ffb800 — «Избранное», репосты)
const isTikTokYellow = (value) => {
  const c = parseRgb(value);
  if (!c || c.a < 0.25) return false;
  return c.r >= 200 && c.g >= 145 && c.g <= 235 && c.b <= 95 && c.r - c.b >= 110;
};

// Фирменный бирюзовый / тиловый TikTok (#25f4ee, #20d5ec, приглушённый трек свитча)
const isTikTokCyan = (value) => {
  const c = parseRgb(value);
  return Boolean(
    c && c.a >= 0.35 && c.g >= 55 && c.b >= 55 && c.r <= c.g * 0.68 && Math.abs(c.g - c.b) <= 75,
  );
};

const isLiveRoute = () =>
  /^\/live(?:\/|$)/i.test(location.pathname || '') ||
  /^\/@[^/]+\/live(?:\/|$)/i.test(location.pathname || '');

const NAV_ROUTES = {
  'nav-foryou': (p) => p === '/' || p.startsWith('/foryou'),
  'nav-explore': (p) => p.startsWith('/explore'),
  'nav-following': (p) => p.startsWith('/following'),
  'nav-friends': (p) => p.startsWith('/friends'),
  'nav-live': (p) => p === '/live' || p.startsWith('/live/') || /^\/@[^/]+\/live(?:\/|$)/.test(p),
  'nav-messages': (p) => p.startsWith('/messages'),
  'nav-upload': (p) => p.startsWith('/upload'),
  'nav-profile': (p) => p.startsWith('/@') && !/^\/@[^/]+\/live(?:\/|$)/.test(p),
};

const PATH_ROUTE_KEY = {
  '/': 'nav-foryou',
  '/foryou': 'nav-foryou',
  '/explore': 'nav-explore',
  '/following': 'nav-following',
  '/friends': 'nav-friends',
  '/live': 'nav-live',
  '/messages': 'nav-messages',
  '/upload': 'nav-upload',
};

const matchesRoute = (item) => {
  const current = location.pathname.replace(/\/+$/, '') || '/';
  const e2e = item.getAttribute('data-e2e');
  if (e2e && NAV_ROUTES[e2e] && NAV_ROUTES[e2e](current)) return true;
  if (!(item instanceof HTMLAnchorElement)) return false;
  const rawPath = safeUrlPathname(item.href);
  if (!rawPath) return false;
  const href = rawPath.replace(/\/+$/, '') || '/';
  if (href === current) return true;
  const routeKey = PATH_ROUTE_KEY[href];
  return Boolean(routeKey && NAV_ROUTES[routeKey] && NAV_ROUTES[routeKey](current));
};

const observedRails = new WeakSet();
let railObserver = null;

const CHAT_PANE_LAYOUT_SELECTOR =
  '[' +
  CHAT_LAYOUT +
  '="sidebar"], [' +
  CHAT_LAYOUT +
  '="list"], [' +
  CHAT_LAYOUT +
  '="main"], [' +
  CHAT_LAYOUT +
  '="frame"]';

const CHAT_GUARD_SELECTOR =
  CHAT_PANE_LAYOUT_SELECTOR +
  ', [data-e2e="chat-list-item"], [data-e2e="message-input-area"], [class*="SessionList" i], [class*="ConversationList" i], [class*="DivConversationList" i], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i], [class*="DivInboxList" i], [class*="ChatSideNavContainer" i], [class*="InboxSideNavContainer" i], [class*="MessageSideNavContainer" i], [class*="IMSideNavContainer" i]';

const CHAT_CONTAINER_GUARD_SELECTOR =
  CHAT_GUARD_SELECTOR +
  ', [class*="DivChatMain" i], [class*="DivChatBox" i], [class*="ChatArea" i], [class*="IMProvider" i]';

const FEED_NAV_ANCHOR_SELECTOR =
  '[data-e2e="nav-foryou"], [data-e2e="nav-explore"], [data-e2e="nav-following"], [data-e2e="nav-friends"], a[href="/foryou"], a[href="/explore"], a[href="/following"], a[href="/friends"]';
