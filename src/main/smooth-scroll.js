'use strict';

/**
 * Плавная rAF-анимация прокрутки вертикальной ленты TikTok с кривой easeOutQuart (~340 мс),
 * координируемая с `window.__octoIoDefer` и `window.__octoSwipeFreeze`.
 */

function smoothScrollToggleScript(enabled = true, lowSpec = false) {
  const useSmooth = enabled !== false;
  const useLowSpec = Boolean(lowSpec);
  return `window.__octoSmoothScrollEnabled = ${useSmooth};
    window.__octoSmoothScrollLowSpec = ${useLowSpec};
    if ((!window.__octoSmoothScrollEnabled || window.__octoSmoothScrollLowSpec) && window.__octoSmoothScroll && typeof window.__octoSmoothScroll.cancel === 'function') {
      window.__octoSmoothScroll.cancel();
    }`;
}

function smoothScrollScript(enabled = true, lowSpec = false) {
  return `(() => {
    ${smoothScrollToggleScript(enabled, lowSpec)}
    if (window.__octoSmoothScroll) return;

    const STYLE_ID = 'octo-smooth-scroll-css';
    if (document.getElementById && !document.getElementById(STYLE_ID)) {
      const styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      styleEl.textContent =
        '[data-octo-smooth-anim="1"]{scroll-snap-type:none !important;scroll-behavior:auto !important;}';
      const mount = document.head || document.documentElement;
      if (mount && typeof mount.appendChild === 'function') {
        mount.appendChild(styleEl);
      }
    }

    const BASE_DURATION_MS = 340;
    const MAX_DURATION_MS = 450;
    const WHEEL_STEP_COOLDOWN_MS = 110;
    const PAD_THRESHOLD = 36;
    const PAD_IDLE_MS = 140;
    const PAD_COOLDOWN_MS = 240;

    const FEED_CARD_SEL =
      '[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [id^="column-item-video-container"], article[data-scroll-index], [class*="DivItemContainerV2"]';
    const FEED_STRUCT_SEL =
      FEED_CARD_SEL +
      ', [class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [class*="xgplayer"], [class*="DivMediaCard"], [class*="DivColumnList"], [class*="DivRecommendList"], [class*="OneColumn"]';
    const NON_FEED_SEL =
      '[data-octo-md3-surface="comments"], [class*="DivComment"], [class*="CommentList"], [class*="CommentContainer"], [data-octo-md3-surface="sidenav"], [class*="DivSideNavContainer"], [data-octo-md3-surface="drawer"], [role="menu"], [role="listbox"], [data-octo-md3-surface="live-chat"], [class*="DivChatMain"], [class*="DivConversationList"], [data-e2e="user-post-item-list"], [data-e2e="explore-item-list"], [data-e2e="favorites-item-list"], [data-e2e="user-post-item"], [data-e2e="explore-item"], [data-e2e="search_top-item"], [data-e2e="favorites-item"], [data-e2e*="volume"], [data-cinema-playback-panel="volume"], [data-cinema-playback-control="volume"], [class*="VolumeControl"]';

    const motionReduce =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const isActive = () =>
      Boolean(
        window.__octoSmoothScrollEnabled !== false &&
          !window.__octoSmoothScrollLowSpec &&
          document.visibilityState !== 'hidden' &&
          !document.fullscreenElement &&
          !document.pictureInPictureElement &&
          !(motionReduce && motionReduce.matches),
      );

    const safeComputed = (el) => {
      if (!el || typeof getComputedStyle !== 'function') return null;
      try {
        return getComputedStyle(el);
      } catch {
        return null;
      }
    };

    const isEditableTarget = (t) => {
      if (!t) return false;
      const tag = t.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(t.isContentEditable);
    };

    const normalizeTarget = (target) =>
      target && target.nodeType === 3 ? target.parentElement : target;

    const isBlockedTarget = (rawTarget) => {
      const target = normalizeTarget(rawTarget);
      if (!target || typeof target.closest !== 'function') return false;
      if (isEditableTarget(target)) return true;
      if (target.closest(NON_FEED_SEL)) return true;
      const dlg = target.closest('[role="dialog"], [aria-modal="true"]');
      if (dlg) {
        const feedCards =
          typeof dlg.querySelectorAll === 'function'
            ? dlg.querySelectorAll('[data-e2e="recommend-list-item-container"]')
            : null;
        if (!feedCards || feedCards.length < 2) return true;
      }
      return false;
    };

    const isScrollableY = (el, minOverflow = 4) => {
      if (!el || el.nodeType !== 1) return false;
      const cs = safeComputed(el);
      const oy = cs && cs.overflowY;
      if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') return false;
      return (el.scrollHeight || 0) > (el.clientHeight || 0) + minOverflow;
    };

    const findFeedContext = (target) => {
      if (typeof document.querySelectorAll !== 'function') return null;
      const vh = window.innerHeight || 900;
      const rawCards = document.querySelectorAll(FEED_CARD_SEL);
      const cardRects = [];
      for (let i = 0; i < rawCards.length; i += 1) {
        const card = rawCards[i];
        if (!card || !card.isConnected || typeof card.getBoundingClientRect !== 'function') continue;
        const r = card.getBoundingClientRect();
        if (r && r.height >= vh * 0.5) {
          cardRects.push({ card, r });
        }
      }
      if (cardRects.length < 2) return null;
      cardRects.sort((a, b) => a.r.top - b.r.top);

      // Требуем вертикальную стопку карточек, а не многоколоночную сетку.
      let stackedPairs = 0;
      for (let i = 1; i < cardRects.length; i += 1) {
        if (cardRects[i].r.top - cardRects[i - 1].r.top >= vh * 0.45) {
          stackedPairs += 1;
        }
      }
      if (stackedPairs === 0) return null;

      const rootScroller =
        document.scrollingElement || document.documentElement || document.body;
      let scroller = null;
      let cur = cardRects[0].card.parentElement;
      while (cur && cur !== document.documentElement && cur !== document.body) {
        if ((cur.scrollHeight || 0) > (cur.clientHeight || 0) + 100 && isScrollableY(cur)) {
          scroller = cur;
          break;
        }
        cur = cur.parentElement;
      }
      if (!scroller && rootScroller && (rootScroller.scrollHeight || 0) > (rootScroller.clientHeight || 0) + 100) {
        scroller = rootScroller;
      }
      if (!scroller) return null;

      // Если указатель находится внутри более близкого скроллящегося блока (длинный текст и т.п.), не перехватываем его.
      const rawTarget = normalizeTarget(target);
      let tNode = rawTarget && rawTarget.nodeType === 1 ? rawTarget : null;
      while (tNode && tNode !== scroller && tNode !== document.body && tNode !== document.documentElement) {
        if (
          !(typeof tNode.matches === 'function' && tNode.matches(FEED_STRUCT_SEL)) &&
          (tNode.clientHeight || 0) >= 40 &&
          isScrollableY(tNode, 16)
        ) {
          return null;
        }
        tNode = tNode.parentElement;
      }

      const scRect =
        scroller === rootScroller
          ? { top: 0, height: window.innerHeight || scroller.clientHeight || vh }
          : scroller.getBoundingClientRect();
      const scCs = safeComputed(scroller);
      const scrollPaddingTop = parseFloat((scCs && scCs.scrollPaddingTop) || '0') || 0;
      const clientH = scroller.clientHeight || (scRect && scRect.height) || vh;
      const maxScroll = Math.max(0, (scroller.scrollHeight || 0) - clientH);
      const curScrollTop = scroller.scrollTop || 0;

      const cards = [];
      const targets = [];
      for (let i = 0; i < cardRects.length; i += 1) {
        const { card, r } = cardRects[i];
        const cs = safeComputed(card);
        const snapAlign = String((cs && cs.scrollSnapAlign) || '').trim();
        const scrollMarginTop = parseFloat((cs && cs.scrollMarginTop) || '0') || 0;
        let topInScroller = curScrollTop + (r.top - scRect.top);
        if (snapAlign.startsWith('center')) {
          topInScroller -= Math.max(0, (clientH - r.height) / 2);
        } else {
          topInScroller -= scrollPaddingTop + scrollMarginTop;
        }
        const clamped = Math.max(0, Math.min(maxScroll, Math.round(topInScroller)));
        cards.push(card);
        targets.push(clamped);
      }
      return { scroller, cards, targets };
    };

    const getNow = () => (window.performance ? window.performance.now() : Date.now());
    const easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);

    let anim = null;
    let lastWheelStepAt = 0;
    let lastWheelDir = 0;
    let padAccum = 0;
    let padDir = 0;
    let lastPadAt = 0;
    let padCooldownUntil = 0;

    const finishScrollerAttr = (scroller) => {
      if (scroller && typeof scroller.removeAttribute === 'function') {
        scroller.removeAttribute('data-octo-smooth-anim');
      }
    };

    const cancel = (flushDefer = true) => {
      if (!anim) return;
      if (anim.rafId && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(anim.rafId);
      }
      finishScrollerAttr(anim.scroller);
      anim = null;
      if (
        flushDefer &&
        window.__octoIoDefer &&
        typeof window.__octoIoDefer.endAnim === 'function'
      ) {
        window.__octoIoDefer.endAnim();
      }
    };

    const step = (ts) => {
      if (!anim) return;
      const cur = anim;
      if (!cur.scroller || !cur.scroller.isConnected || !isActive()) {
        cancel(true);
        return;
      }
      const now = typeof ts === 'number' && ts > 0 ? ts : getNow();
      if (!cur.startTime) cur.startTime = now - 6;
      const elapsed = Math.max(0, now - cur.startTime);
      const t = Math.min(1, elapsed / cur.duration);
      const nextTop = Math.round(cur.startTop + (cur.targetTop - cur.startTop) * easeOutQuart(t));
      cur.scroller.scrollTop = nextTop;

      if (t >= 1) {
        cur.scroller.scrollTop = cur.targetTop;
        finishScrollerAttr(cur.scroller);
        anim = null;
        if (window.__octoIoDefer && typeof window.__octoIoDefer.endAnim === 'function') {
          window.__octoIoDefer.endAnim();
        }
        return;
      }
      cur.rafId = window.requestAnimationFrame(step);
    };

    const animateTo = (scroller, targetCard, targetTop, dir, reason) => {
      const startTop = scroller.scrollTop || 0;
      const dist = Math.abs(targetTop - startTop);
      if (dist < 2) {
        scroller.scrollTop = targetTop;
        return;
      }
      window.__octoSwipeUntil = Math.max(Number(window.__octoSwipeUntil) || 0, Date.now() + 550);
      if (typeof window.__octoMarkSwipe === 'function') {
        window.__octoMarkSwipe(550);
      }
      if (window.__octoSwipeFreeze && typeof window.__octoSwipeFreeze.arm === 'function') {
        window.__octoSwipeFreeze.arm(reason, dir);
      }

      if (anim && anim.scroller && anim.scroller !== scroller) {
        cancel(false);
      } else if (anim && anim.rafId && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(anim.rafId);
      }

      const vh = scroller.clientHeight || window.innerHeight || 900;
      const cardsSpan = Math.max(1, dist / Math.max(300, vh));
      const duration = Math.min(
        MAX_DURATION_MS,
        Math.round(BASE_DURATION_MS * Math.min(1.32, 0.9 + 0.1 * cardsSpan)),
      );

      if (typeof scroller.setAttribute === 'function') {
        scroller.setAttribute('data-octo-smooth-anim', '1');
      }
      if (window.__octoIoDefer && typeof window.__octoIoDefer.beginAnim === 'function') {
        window.__octoIoDefer.beginAnim();
      }

      anim = {
        scroller,
        targetCard,
        startTop,
        targetTop,
        startTime: 0,
        duration,
        rafId: 0,
      };
      anim.rafId = window.requestAnimationFrame(step);
    };

    const stepCard = (dir, target, reason) => {
      const ctx = findFeedContext(target);
      if (!ctx) return false;
      const { scroller, cards, targets } = ctx;
      let baseIdx = -1;
      if (anim && anim.scroller === scroller && anim.targetCard) {
        baseIdx = cards.indexOf(anim.targetCard);
      }
      if (baseIdx < 0) {
        const curTop = scroller.scrollTop || 0;
        let bestDist = Infinity;
        for (let i = 0; i < targets.length; i += 1) {
          const d = Math.abs(targets[i] - curTop);
          if (d < bestDist) {
            bestDist = d;
            baseIdx = i;
          }
        }
      }
      if (baseIdx < 0) return false;

      const nextIdx = Math.max(0, Math.min(cards.length - 1, baseIdx + dir));
      if (nextIdx === baseIdx) {
        if (dir > 0 && baseIdx === cards.length - 1) return false;
        if (dir < 0 && baseIdx === 0 && (scroller.scrollTop || 0) <= targets[0] + 2) return false;
      }

      animateTo(scroller, cards[nextIdx], targets[nextIdx], dir, reason);
      return true;
    };

    const stopEvent = (e) => {
      e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      else if (typeof e.stopPropagation === 'function') e.stopPropagation();
    };

    const onWheel = (e) => {
      if (!isActive() || !e || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      let dy = Number(e.deltaY) || 0;
      const dx = Number(e.deltaX) || 0;
      if (e.deltaMode === 1) dy *= 40;
      else if (e.deltaMode === 2) dy *= window.innerHeight || 900;
      if (Math.abs(dy) < 1 || Math.abs(dx) > Math.abs(dy)) return;
      if (isBlockedTarget(e.target)) return;

      const dir = dy > 0 ? 1 : -1;
      const now = getNow();
      const isDiscrete = e.deltaMode !== 0 || Math.abs(dy) >= 28;

      if (isDiscrete) {
        if (anim && dir === lastWheelDir && now - lastWheelStepAt < WHEEL_STEP_COOLDOWN_MS) {
          stopEvent(e);
          return;
        }
        if (stepCard(dir, e.target, 'wheel')) {
          stopEvent(e);
          lastWheelStepAt = now;
          lastWheelDir = dir;
        }
        return;
      }

      const feedCtx = findFeedContext(e.target);
      if (!feedCtx) return;

      stopEvent(e);
      if (now < padCooldownUntil) return;

      if (now - lastPadAt > PAD_IDLE_MS || dir !== padDir) {
        padAccum = 0;
      }
      padDir = dir;
      lastPadAt = now;
      padAccum += dy;

      if (Math.abs(padAccum) >= PAD_THRESHOLD) {
        const swipeDir = padAccum > 0 ? 1 : -1;
        padAccum = 0;
        padCooldownUntil = now + PAD_COOLDOWN_MS;
        stepCard(swipeDir, e.target, 'wheel');
      }
    };

    const onKeyDown = (e) => {
      if (!isActive() || !e || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (
        e.key !== 'ArrowDown' &&
        e.key !== 'ArrowUp' &&
        e.key !== 'PageDown' &&
        e.key !== 'PageUp'
      ) {
        return;
      }
      if (isBlockedTarget(e.target)) return;
      const dir = e.key === 'ArrowUp' || e.key === 'PageUp' ? -1 : 1;
      if (stepCard(dir, e.target, 'key')) {
        stopEvent(e);
      }
    };

    const onInterrupt = () => {
      if (anim) cancel(true);
    };

    const hasPreloadInput = Boolean(window.__octoIoDefer && window.__octoIoDefer.hasPreloadInput);
    if (!hasPreloadInput) {
      window.addEventListener('wheel', onWheel, { capture: true, passive: false });
      document.addEventListener('keydown', onKeyDown, { capture: true });
    }
    document.addEventListener('pointerdown', onInterrupt, { capture: true, passive: true });
    window.addEventListener('touchstart', onInterrupt, { capture: true, passive: true });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden' && anim) cancel(true);
      },
      { passive: true },
    );

    window.__octoSmoothScroll = {
      cancel,
      handleWheel: onWheel,
      handleKeyDown: onKeyDown,
      isAnimating: () => Boolean(anim),
    };
  })();`;
}

module.exports = {
  smoothScrollScript,
  smoothScrollToggleScript,
};
