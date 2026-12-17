/* eslint-disable-next-line no-unused-vars */
function installReelVeil() {
  if (!window.__octoReelVeil) {
    window.__octoReelVeil = true;
    const veil = document.createElement('div');
    veil.id = 'octo-reel-veil';
    veil.style.cssText =
      'position:fixed;inset:0;pointer-events:none;opacity:0;z-index:999999;background:#000;will-change:opacity;contain:strict;';
    const attachVeil = () => {
      const host = document.body || document.documentElement;
      if (!host || typeof host.appendChild !== 'function') return false;
      host.appendChild(veil);
      return veil.isConnected;
    };
    attachVeil();
    let veilAt = -Infinity;
    const veilLog = (window.__octoVeilLog = window.__octoVeilLog || []);
    const VEIL_CARD_SEL =
      'article[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [class*="DivItemContainerV2"]';
    const NON_FEED_SEL =
      '[data-octo-md3-surface="comments"], [class*="DivComment"], [class*="CommentList"], [data-octo-md3-surface="sidenav"], [class*="DivSideNavContainer"], [data-octo-md3-surface="drawer"], [role="dialog"]:not([class*="DivBrowserModeContainer"]), [aria-modal="true"]:not([class*="DivBrowserModeContainer"]), [role="menu"], [role="listbox"], [data-octo-md3-surface="live-chat"], [class*="DivChatMain"], [class*="DivConversationList"]';
    const NAV_BTN_SEL =
      '[data-e2e="arrow-down"], [data-e2e="arrow-up"], [data-e2e="feed-navigation-next"], [data-e2e="feed-navigation-prev"]';
    const isNonFeedTarget = (target) => {
      if (!target || typeof target.closest !== 'function') return false;
      return Boolean(target.closest(NON_FEED_SEL));
    };
    const pickVeilVideo = () => {
      const vh = window.innerHeight || 900;
      const videos = document.querySelectorAll('video');
      let fallback = null;
      for (let i = 0; i < videos.length; i += 1) {
        const v = videos[i];
        if (!v || typeof v.getBoundingClientRect !== 'function') continue;
        const r = v.getBoundingClientRect();
        if (r.height <= 140 || r.bottom <= 0 || r.top >= vh) continue;
        if (!v.paused && v.readyState >= 2) return v;
        if (!fallback) fallback = v;
      }
      return fallback;
    };
    const veilGuardsOk = () => {
      if (window.__octoReelVeilEnabled === false) return false;
      if (!window.__octoMd3) return false;
      if (!veil.isConnected && !attachVeil()) return false;
      if (document.visibilityState !== 'visible') return false;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return false;
      }
      if (typeof document.querySelector === 'function') {
        const modal = document.querySelector(
          '[role="dialog"]:not([class*="DivBrowserModeContainer"]), [aria-modal="true"]:not([class*="DivBrowserModeContainer"])',
        );
        if (modal && modal.id !== 'octo-reel-veil') {
          const mr = modal.getBoundingClientRect();
          if (mr.width > 0 && mr.height > 0) return false;
        }
      }
      return true;
    };
    const veilCanFire = (now = performance.now()) =>
      window.__octoReelVeilEnabled !== false &&
      Boolean(window.__octoMd3) &&
      document.visibilityState === 'visible' &&
      now - veilAt > 420;
    const fireVeil = (src, nowArg) => {
      if (!veilGuardsOk()) return;
      const now = typeof nowArg === 'number' ? nowArg : performance.now();
      if (now - veilAt <= 420) return;
      veilAt = now;
      window.__octoSwipeUntil = Math.max(Number(window.__octoSwipeUntil) || 0, Date.now() + 420);
      if (window.__octoSwipePerf?.poke) window.__octoSwipePerf.poke(420);
      veilLog.push({ src: src || 'unknown', t: Math.round(now) });
      if (veilLog.length > 40) veilLog.shift();
      veil.getAnimations().forEach((animation) => animation.cancel());
      // Быстрая атака закрывает стартовый рывок декодера, затем короткий hold и плавный fade-out.
      veil.animate(
        [
          { opacity: 0, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
          { opacity: 1, offset: 0.24 },
          { opacity: 1, offset: 0.48, easing: 'cubic-bezier(0.37, 0, 0.63, 1)' },
          { opacity: 0 },
        ],
        { duration: 300, easing: 'linear' },
      );
    };
    const isCenteredCard = (card, vh) => {
      if (!card || typeof card.getBoundingClientRect !== 'function') return false;
      const cr = card.getBoundingClientRect();
      return cr.height > vh * 0.5 && cr.top < vh * 0.35 && cr.bottom > vh * 0.65;
    };
    const veilActiveCentered = () => {
      const vh = window.innerHeight || 900;
      const v = pickVeilVideo();
      if (v) {
        const r = v.getBoundingClientRect();
        if (r.height > vh * 0.35 && r.top < vh * 0.45 && r.bottom > vh * 0.55) {
          return true;
        }
        const card = typeof v.closest === 'function' ? v.closest(VEIL_CARD_SEL) : null;
        if (isCenteredCard(card, vh)) return true;
      }
      if (typeof document.querySelector === 'function') {
        const cards = document.querySelectorAll(VEIL_CARD_SEL);
        for (let i = 0; i < cards.length; i += 1) {
          if (cards[i]?.tagName !== 'VIDEO' && isCenteredCard(cards[i], vh)) return true;
        }
      }
      return false;
    };
    let wheelAccum = 0;
    let wheelAccumAt = -Infinity;
    // Триггер в момент переключения: намерение скролла, а не появление нового видео.
    window.addEventListener(
      'wheel',
      (e) => {
        const now = performance.now();
        if (!veilCanFire(now)) return;
        if (isNonFeedTarget(e && e.target)) return;
        const dy = Number(e && e.deltaY) || 0;
        if (!dy) return;
        if (now - wheelAccumAt > 180 || (wheelAccum !== 0 && dy > 0 !== wheelAccum > 0)) {
          wheelAccum = 0;
        }
        wheelAccum += dy;
        wheelAccumAt = now;
        if (Math.abs(wheelAccum) < 36) return;
        wheelAccum = 0;
        if (veilActiveCentered()) fireVeil('wheel', now);
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'scroll',
      (e) => {
        const now = performance.now();
        if (!veilCanFire(now)) return;
        if (isNonFeedTarget(e && e.target)) return;
        if (veilActiveCentered()) fireVeil('scroll', now);
      },
      { capture: true, passive: true },
    );
    let veilTouchY = null;
    document.addEventListener(
      'touchstart',
      (e) => {
        veilTouchY = e.touches && e.touches[0] ? e.touches[0].clientY : null;
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'touchmove',
      (e) => {
        const now = performance.now();
        if (!veilCanFire(now)) return;
        if (isNonFeedTarget(e && e.target)) return;
        if (veilTouchY === null || !e.touches || !e.touches[0]) return;
        const dy = e.touches[0].clientY - veilTouchY;
        if (Math.abs(dy) > 40) {
          if (veilActiveCentered()) fireVeil('touch', now);
          veilTouchY = e.touches[0].clientY;
        }
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'keydown',
      (e) => {
        const k = e.key;
        if (k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'PageDown' && k !== 'PageUp') {
          return;
        }
        const now = performance.now();
        if (!veilCanFire(now)) return;
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
          return;
        }
        if (veilActiveCentered()) fireVeil('key', now);
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'click',
      (e) => {
        const now = performance.now();
        if (!veilCanFire(now)) return;
        const t = e && e.target;
        const btn = t && typeof t.closest === 'function' ? t.closest(NAV_BTN_SEL) : null;
        if (btn && veilActiveCentered()) fireVeil('nav-btn', now);
      },
      { capture: true, passive: true },
    );
    // TikTok also emits ended before replaying the same video. Automatic
    // navigation still reaches the scroll handler; a replay needs no veil.
  }
}
