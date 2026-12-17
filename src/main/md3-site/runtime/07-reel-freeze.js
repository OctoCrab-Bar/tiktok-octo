/* eslint-disable-next-line no-unused-vars */
function installReelFreeze(hideComputedBlurBackdrops) {
  if (!window.__octoSwipeFreeze) {
    const FREEZE_CARD_SEL =
      '[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [data-e2e="browse-video"], [id^="column-item-video-container"], article[data-scroll-index], [class*="DivItemContainerV2"], [class*="DivMediaCard"], [class*="DivBrowserModeContainer"] [class*="DivVideoContainer"], [class*="DivVideoCardContainer"], article';
    const FREEZE_STAGE_SEL =
      '[data-e2e="browse-video"], [class*="DivBrowserModeContainer"] [class*="DivVideoContainer"], [class*="DivBrowserModeContainer"], [class*="DivVideoDetailContainer"]';
    const FREEZE_GRID_LIST_SEL =
      '[data-e2e="user-post-item-list"], [data-e2e="explore-item-list"], [data-e2e="favorites-item-list"]';
    const FREEZE_GRID_ITEM_SEL =
      '[data-e2e="user-post-item"], [data-e2e="explore-item"], [data-e2e="search_top-item"], [data-e2e="favorites-item"], [class*="DivExploreCard"]';
    const FREEZE_SAFE_WRAP_SEL =
      '[class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [data-e2e="feed-video"]';
    const FREEZE_NON_FEED_SEL =
      '[data-octo-md3-surface="comments"], [class*="DivComment"], [class*="CommentList"], [data-octo-md3-surface="sidenav"], [class*="DivSideNavContainer"], [data-octo-md3-surface="drawer"], [role="menu"], [role="listbox"], [data-octo-md3-surface="live-chat"], [class*="DivChatMain"], [class*="DivConversationList"]';
    const FREEZE_NAV_BTN_SEL =
      '[data-e2e="arrow-down"], [data-e2e="arrow-up"], [data-e2e="feed-navigation-next"], [data-e2e="feed-navigation-prev"], button[data-e2e="arrow-right"], button[data-e2e="arrow-left"], [class*="ButtonBasicButtonContainer"][aria-label*="next" i], [class*="ButtonBasicButtonContainer"][aria-label*="prev" i]';
    const freezeLog = (window.__octoFreezeLog = window.__octoFreezeLog || []);
    const createFreezeCanvas = (id) => {
      const canvas = document.createElement('canvas');
      canvas.id = id;
      canvas.setAttribute('data-octo-swipe-freeze', '1');
      canvas.width = 1;
      canvas.height = 1;
      return canvas;
    };
    const slots = [0, 1].map((idx) => ({
      idx,
      canvas: createFreezeCanvas('octo-swipe-freeze-' + idx),
      active: null,
    }));
    const inSlot = {
      idx: 'in',
      canvas: createFreezeCanvas('octo-swipe-freeze-in'),
      active: null,
    };
    let lastDiagAt = -Infinity;
    const safeComputed = (el) => {
      if (!el || typeof getComputedStyle !== 'function') return null;
      try {
        return getComputedStyle(el);
      } catch {
        return null;
      }
    };
    const isVisibleColor = (bg) => {
      if (!bg || bg === 'transparent' || bg === 'none') return false;
      const m = /^rgba?\(([^)]+)\)$/i.exec(String(bg).trim());
      if (!m) return true;
      const parts = m[1].split(/[,\s/]+/).filter(Boolean);
      if (parts.length < 4) return true;
      const alpha = parseFloat(parts[3]);
      return Number.isNaN(alpha) || alpha > 0.05;
    };
    const isElShown = (cs) => {
      if (!cs) return true;
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      const op = parseFloat(cs.opacity);
      return Number.isNaN(op) || op > 0.05;
    };
    const isFreezeNonFeedTarget = (target) => {
      if (!target || typeof target.closest !== 'function') return false;
      if (target.closest(FREEZE_NON_FEED_SEL)) return true;
      const dlg = target.closest('[role="dialog"], [aria-modal="true"]');
      if (!dlg) return false;
      if (typeof dlg.matches === 'function' && dlg.matches('[class*="DivBrowserModeContainer"]')) {
        return false;
      }
      if (
        typeof dlg.querySelector === 'function' &&
        dlg.querySelector('[class*="DivBrowserModeContainer"], [data-e2e="browse-video"], video')
      ) {
        return false;
      }
      return true;
    };
    const freezeEnvBlocked = () =>
      !window.__octoMd3 ||
      document.visibilityState === 'hidden' ||
      Boolean(document.pictureInPictureElement);
    const clearPosHost = (active) => {
      if (active && active.posHost && typeof active.posHost.removeAttribute === 'function') {
        active.posHost.removeAttribute('data-octo-freeze-pos');
      }
      if (active) active.posHost = null;
    };
    const clearSlot = (slot) => {
      if (!slot) return;
      const active = slot.active;
      if (active) {
        if (active.clearTimer) clearTimeout(active.clearTimer);
        if (active.stillHereTimer) clearTimeout(active.stillHereTimer);
        if (active.vfcFallbackTimer) clearTimeout(active.vfcFallbackTimer);
        if (active.observer && typeof active.observer.disconnect === 'function') {
          active.observer.disconnect();
        }
        if (active.video && typeof active.video.removeEventListener === 'function') {
          if (active.onEmptied) {
            active.video.removeEventListener('emptied', active.onEmptied);
            active.video.removeEventListener('abort', active.onEmptied);
          }
          if (active.onPauseOrWait) {
            active.video.removeEventListener('pause', active.onPauseOrWait);
            active.video.removeEventListener('waiting', active.onPauseOrWait);
            active.video.removeEventListener('stalled', active.onPauseOrWait);
          }
        }
        if (active.card && typeof active.card.removeEventListener === 'function') {
          if (active.onPlaying) {
            active.card.removeEventListener('playing', active.onPlaying, true);
            active.card.removeEventListener('loadeddata', active.onPlaying, true);
            active.card.removeEventListener('timeupdate', active.onPlaying, true);
          }
          if (active.onStagePointerDown) {
            active.card.removeEventListener('pointerdown', active.onStagePointerDown, true);
          }
          if (active.onInReady) {
            active.card.removeEventListener('loadeddata', active.onInReady, true);
            active.card.removeEventListener('playing', active.onInReady, true);
            active.card.removeEventListener('timeupdate', active.onInReady, true);
          }
          if (active.onInPointerDown) {
            active.card.removeEventListener('pointerdown', active.onInPointerDown, true);
          }
        }
        clearPosHost(active);
      }
      if (slot.canvas.parentNode) {
        slot.canvas.parentNode.removeChild(slot.canvas);
      }
      slot.canvas.width = 1;
      slot.canvas.height = 1;
      slot.active = null;
    };
    const clearInSlot = () => clearSlot(inSlot);
    const clearAll = () => {
      for (const slot of slots) clearSlot(slot);
      clearInSlot();
    };
    window.__octoSwipeFreeze = {
      clearAll,
      arm: (reason, dir) => armFreeze(reason || 'smooth', dir || 1, false),
    };
    const isGridThumbVideo = (video, vr) => {
      if (!video || typeof video.closest !== 'function') return false;
      if (video.closest(FREEZE_GRID_LIST_SEL) || video.closest(FREEZE_GRID_ITEM_SEL)) return true;
      if (video.closest('a[href], [class*="DivVideoCard"]')) {
        const vh = window.innerHeight || 900;
        const vw = window.innerWidth || 1280;
        if (vr && vr.height < vh * 0.45 && vr.width < vw * 0.45) return true;
      }
      return false;
    };
    const findFreezeCard = (video, vr) => {
      if (!video || typeof video.closest !== 'function') return null;
      if (isGridThumbVideo(video, vr)) return null;
      const direct = video.closest(FREEZE_CARD_SEL);
      if (direct) {
        if (
          direct.tagName !== 'ARTICLE' ||
          direct.hasAttribute('data-e2e') ||
          direct.hasAttribute('data-scroll-index') ||
          typeof direct.querySelectorAll !== 'function' ||
          direct.querySelectorAll('article').length <= 1
        ) {
          return direct;
        }
      }
      const vh = window.innerHeight || 900;
      let cur = video.parentElement;
      for (
        let depth = 0;
        depth < 10 && cur && cur !== document.body && cur !== document.documentElement;
        depth += 1
      ) {
        const r =
          typeof cur.getBoundingClientRect === 'function' ? cur.getBoundingClientRect() : null;
        if (r && r.width >= 260 && r.height >= vh * 0.55 && r.height <= vh * 1.25) {
          const p = cur.parentElement;
          if (p && p.children && p.children.length >= 2) {
            const pcs = safeComputed(p);
            const scrollable =
              (pcs &&
                (pcs.overflowY === 'scroll' ||
                  pcs.overflowY === 'auto' ||
                  (pcs.scrollSnapType && pcs.scrollSnapType !== 'none'))) ||
              (p.scrollHeight && p.scrollHeight > vh * 1.5);
            if (scrollable) return cur;
          }
        }
        cur = cur.parentElement;
      }
      return direct || video.closest(FREEZE_STAGE_SEL) || null;
    };
    const pickFreezeVideo = () => {
      const vh = window.innerHeight || 900;
      const videos = document.querySelectorAll('video');
      let best = null;
      let bestCard = null;
      let bestScore = 0;
      for (const v of videos) {
        if (!v || !v.isConnected) continue;
        const vr = typeof v.getBoundingClientRect === 'function' ? v.getBoundingClientRect() : null;
        if (!vr || vr.width < 80 || vr.height < 80) continue;
        const card = findFreezeCard(v, vr);
        if (!card) continue;
        const overlap = Math.min(vr.bottom, vh) - Math.max(vr.top, 0);
        if (overlap < Math.min(vr.height, vh) * 0.25) continue;
        const score = overlap + (!v.paused ? 100 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = v;
          bestCard = card;
        }
      }
      return best && bestCard ? { video: best, card: bestCard } : null;
    };
    const drawSnapshot = (canvas, mediaEl, mr, wr, bgColor) => {
      const maxDim = 360;
      const scale = Math.min(1, maxDim / Math.max(wr.width, wr.height, 1));
      const cw = Math.max(1, Math.round(wr.width * scale));
      const ch = Math.max(1, Math.round(wr.height * scale));
      canvas.width = cw;
      canvas.height = ch;
      let ctx = null;
      try {
        ctx = canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');
      } catch {
        ctx = null;
      }
      if (!ctx) return;
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, cw, ch);
      if (!mediaEl || !mr) return;
      const isImg = mediaEl.tagName === 'IMG';
      const iw = isImg ? mediaEl.naturalWidth : mediaEl.videoWidth;
      const ih = isImg ? mediaEl.naturalHeight : mediaEl.videoHeight;
      const ready = isImg
        ? Boolean(mediaEl.complete) && iw > 0 && ih > 0
        : mediaEl.readyState >= 2 && iw > 0 && ih > 0;
      if (!ready) return;
      const vx = (mr.left - wr.left) * scale;
      const vy = (mr.top - wr.top) * scale;
      const vw = Math.max(1, mr.width * scale);
      const vh = Math.max(1, mr.height * scale);
      const csMedia = safeComputed(mediaEl);
      const fit = (csMedia && csMedia.objectFit) || 'contain';
      let dx = vx;
      let dy = vy;
      let dw = vw;
      let dh = vh;
      if (fit === 'fill') {
        dw = vw;
        dh = vh;
      } else if (fit === 'cover') {
        const s = Math.max(vw / iw, vh / ih);
        dw = iw * s;
        dh = ih * s;
        dx = vx + (vw - dw) / 2;
        dy = vy + (vh - dh) / 2;
      } else if (fit === 'none') {
        dw = iw * scale;
        dh = ih * scale;
        dx = vx + (vw - dw) / 2;
        dy = vy + (vh - dh) / 2;
      } else if (fit === 'scale-down') {
        const s = Math.min(vw / iw, vh / ih, scale);
        dw = iw * s;
        dh = ih * s;
        dx = vx + (vw - dw) / 2;
        dy = vy + (vh - dh) / 2;
      } else {
        const s = Math.min(vw / iw, vh / ih);
        dw = iw * s;
        dh = ih * s;
        dx = vx + (vw - dw) / 2;
        dy = vy + (vh - dh) / 2;
      }
      try {
        if (typeof ctx.save === 'function') ctx.save();
        if (
          typeof ctx.beginPath === 'function' &&
          typeof ctx.rect === 'function' &&
          typeof ctx.clip === 'function'
        ) {
          ctx.beginPath();
          ctx.rect(vx, vy, vw, vh);
          ctx.clip();
        }
        ctx.drawImage(mediaEl, dx, dy, dw, dh);
        if (typeof ctx.restore === 'function') ctx.restore();
      } catch {
        if (typeof ctx.restore === 'function') {
          try {
            ctx.restore();
          } catch {
            /* ignore */
          }
        }
      }
    };
    const findSizedWrap = (mediaEl, card, mr) => {
      const minW = Math.max(80, mr ? mr.width * 0.75 : 80);
      const minH = Math.max(80, mr ? mr.height * 0.75 : 80);
      let fallback = null;
      let cur = mediaEl && mediaEl.parentElement;
      while (cur && cur !== card && cur !== document.body && cur !== document.documentElement) {
        const r =
          typeof cur.getBoundingClientRect === 'function' ? cur.getBoundingClientRect() : null;
        if (r && r.width >= minW && r.height >= minH) {
          const isXg =
            typeof cur.matches === 'function' &&
            cur.matches('[class*="xgplayer"], xg-video-container');
          const isNamed = typeof cur.matches === 'function' && cur.matches(FREEZE_SAFE_WRAP_SEL);
          if (isNamed && !isXg) return { wrap: cur, wr: r };
          if (
            !fallback &&
            !isXg &&
            (!mr || (r.width <= mr.width * 1.35 && r.height <= mr.height * 1.35))
          ) {
            fallback = { wrap: cur, wr: r };
          }
        }
        cur = cur.parentElement;
      }
      if (fallback) return fallback;
      return { wrap: null, wr: mr };
    };
    const resolveCardVisualStyle = (card, wrap, xgHost, wrapParent, ar, wr, mediaEl) => {
      const styleChain = [];
      for (const el of [wrap, xgHost, wrapParent]) {
        if (el && el !== card && !styleChain.includes(el)) styleChain.push(el);
      }
      let anc = mediaEl && mediaEl.parentElement;
      for (
        let i = 0;
        i < 5 && anc && anc !== card && anc !== document.body && anc !== document.documentElement;
        i += 1
      ) {
        if (!styleChain.includes(anc)) styleChain.push(anc);
        anc = anc.parentElement;
      }
      let bgColor = '';
      let borderRadius = '';
      let boxShadow = '';
      for (const el of styleChain) {
        const cs = safeComputed(el);
        if (!cs) continue;
        if (!bgColor && isVisibleColor(cs.backgroundColor)) bgColor = cs.backgroundColor;
        if (!borderRadius && cs.borderRadius && cs.borderRadius !== '0px') {
          borderRadius = cs.borderRadius;
        }
        if (!boxShadow && cs.boxShadow && cs.boxShadow !== 'none') boxShadow = cs.boxShadow;
      }
      if (!bgColor) {
        const rootCs = safeComputed(document.documentElement);
        const tok =
          rootCs && typeof rootCs.getPropertyValue === 'function'
            ? rootCs.getPropertyValue('--octo-md-surface-dim').trim()
            : '';
        bgColor = tok || '#13101d';
      }
      if (!borderRadius) {
        const hasMd3 =
          document.documentElement &&
          typeof document.documentElement.hasAttribute === 'function' &&
          document.documentElement.hasAttribute('data-octo-md3');
        borderRadius = hasMd3 ? '16px' : '0px';
      }
      const csCard = safeComputed(card);
      const left =
        wr.left -
        ar.left -
        (parseFloat((csCard && csCard.borderLeftWidth) || '0') || 0) +
        (card.scrollLeft || 0);
      const top =
        wr.top -
        ar.top -
        (parseFloat((csCard && csCard.borderTopWidth) || '0') || 0) +
        (card.scrollTop || 0);
      return { bgColor, borderRadius, boxShadow, left, top };
    };
    const isNodeUsableAsHost = (el, active, requireSizeMatch) => {
      if (!el || !el.isConnected) return false;
      if (
        active.card &&
        el !== active.card &&
        typeof active.card.contains === 'function' &&
        !active.card.contains(el)
      ) {
        return false;
      }
      const cs = safeComputed(el);
      if (!isElShown(cs)) return false;
      if (!requireSizeMatch) return true;
      const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
      if (!r) return false;
      return (
        r.width >= active.width * 0.85 &&
        r.width <= active.width * 1.15 &&
        r.height >= active.height * 0.85 &&
        r.height <= active.height * 1.15
      );
    };
    const applyHostPlacement = (slot, host, isCardHost) => {
      const active = slot.active;
      if (active.posHost && active.posHost !== host) clearPosHost(active);
      const hostCs = safeComputed(host);
      if (hostCs && hostCs.position === 'static' && typeof host.setAttribute === 'function') {
        host.setAttribute('data-octo-freeze-pos', '1');
        active.posHost = host;
      }
      const geoCss = isCardHost
        ? 'left:' +
          active.left +
          'px;top:' +
          active.top +
          'px;width:' +
          active.width +
          'px;height:' +
          active.height +
          'px;box-shadow:' +
          (active.boxShadow || 'none') +
          ';'
        : 'left:0;top:0;width:100%;height:100%;box-shadow:none;';
      slot.canvas.style.cssText =
        'position:absolute;pointer-events:none;z-index:1;display:block;opacity:1;visibility:visible;margin:0;padding:0;border:0;box-sizing:border-box;background-color:' +
        active.bgColor +
        ';border-radius:' +
        active.borderRadius +
        ';' +
        geoCss;
      let inserted = false;
      if (!isCardHost && typeof host.insertBefore === 'function') {
        const targetChild = active.xgHost || active.video;
        if (targetChild) {
          let anchor = targetChild;
          while (anchor && anchor.parentNode && anchor.parentNode !== host) {
            anchor = anchor.parentNode;
          }
          if (anchor && anchor.parentNode === host && anchor !== slot.canvas) {
            const refNode = anchor.nextSibling || null;
            if (slot.canvas.parentNode !== host || slot.canvas.previousSibling !== anchor) {
              host.insertBefore(slot.canvas, refNode);
            }
            inserted = true;
          }
        }
      }
      if (!inserted && slot.canvas.parentNode !== host) {
        if (typeof host.prepend === 'function') {
          host.prepend(slot.canvas);
        } else if (typeof host.insertBefore === 'function') {
          host.insertBefore(slot.canvas, host.firstChild || null);
        } else if (typeof host.appendChild === 'function') {
          host.appendChild(slot.canvas);
        }
      }
      active.host = host;
      active.mounted = true;
    };
    const resolveSafeWrap = (active) => {
      const w = active.wrap;
      if (!w) return null;
      if (
        active.xgHost &&
        (w === active.xgHost ||
          (typeof active.xgHost.contains === 'function' && active.xgHost.contains(w)))
      ) {
        return null;
      }
      if (
        active.vidParent &&
        w === active.vidParent &&
        !(typeof w.matches === 'function' && w.matches(FREEZE_SAFE_WRAP_SEL))
      ) {
        return null;
      }
      return w;
    };
    const getIoDefer = () =>
      window.__octoIoDefer && typeof window.__octoIoDefer.onBeforeFlush === 'function'
        ? window.__octoIoDefer
        : null;
    const ensureSlotSnapshot = (slot) => {
      const active = slot && slot.active;
      if (!active || active.snapshotReady) return;
      active.snapshotReady = true;
      let mr = active.snapshotVr;
      let wr = active.snapshotWr;
      if (
        active.video &&
        active.video.isConnected &&
        active.video.readyState >= 2 &&
        typeof active.video.getBoundingClientRect === 'function'
      ) {
        const liveVr = active.video.getBoundingClientRect();
        const liveWr =
          active.wrap &&
          active.wrap.isConnected &&
          typeof active.wrap.getBoundingClientRect === 'function'
            ? active.wrap.getBoundingClientRect()
            : liveVr;
        if (
          liveVr &&
          liveVr.width >= 40 &&
          liveVr.height >= 40 &&
          liveWr &&
          liveWr.width >= 40 &&
          liveWr.height >= 40
        ) {
          mr = liveVr;
          wr = liveWr;
        }
      }
      drawSnapshot(slot.canvas, active.video, mr, wr, active.bgColor);
    };
    const ensureInSnapshot = () => {
      const active = inSlot.active;
      if (!active || active.snapshotReady) return;
      active.snapshotReady = true;
      let ir = active.snapshotImgRect;
      let wr = active.snapshotWr;
      if (
        active.coverImg &&
        active.coverImg.isConnected &&
        typeof active.coverImg.getBoundingClientRect === 'function'
      ) {
        const liveIr = active.coverImg.getBoundingClientRect();
        const liveWr =
          active.wrap &&
          active.wrap.isConnected &&
          typeof active.wrap.getBoundingClientRect === 'function'
            ? active.wrap.getBoundingClientRect()
            : liveIr;
        if (
          liveIr &&
          liveIr.width >= 40 &&
          liveIr.height >= 40 &&
          liveWr &&
          liveWr.width >= 40 &&
          liveWr.height >= 40
        ) {
          ir = liveIr;
          wr = liveWr;
        }
      }
      drawSnapshot(inSlot.canvas, active.coverImg, ir, wr, active.bgColor);
    };
    let attachedBeforeFlush = false;
    const ensureBeforeFlushHook = () => {
      if (attachedBeforeFlush) return;
      const ioDefer = getIoDefer();
      if (!ioDefer) return;
      attachedBeforeFlush = true;
      ioDefer.onBeforeFlush(() => {
        const vh = window.innerHeight || 900;
        for (const s of slots) {
          const act = s.active;
          if (!act || act.mounted || act.snapshotReady || !act.card || !act.card.isConnected) {
            continue;
          }
          const cr =
            typeof act.card.getBoundingClientRect === 'function'
              ? act.card.getBoundingClientRect()
              : null;
          if (cr && cr.bottom > 8 && cr.top < vh - 8) {
            ensureSlotSnapshot(s);
          }
        }
        const inAct = inSlot.active;
        if (inAct && !inAct.mounted && inAct.card && inAct.card.isConnected) {
          if (typeof hideComputedBlurBackdrops === 'function') {
            hideComputedBlurBackdrops(inAct.card);
          }
          if (!inAct.snapshotReady) ensureInSnapshot();
        }
      });
    };
    const mountSlot = (slot, reason) => {
      const active = slot.active;
      if (!active || !active.card || !active.card.isConnected) {
        clearSlot(slot);
        return;
      }
      ensureSlotSnapshot(slot);
      const safeWrap = resolveSafeWrap(active);
      const candidates = [safeWrap, active.wrapParent];
      const seen = [];
      let host = null;
      for (const c of candidates) {
        if (!c || c === active.card || seen.includes(c)) continue;
        seen.push(c);
        if (isNodeUsableAsHost(c, active, true)) {
          host = c;
          break;
        }
      }
      if (!host) host = active.card;
      const isCardHost = host === active.card;
      applyHostPlacement(slot, host, isCardHost);
      if (active.isInPlaceStage) {
        scheduleSlotTimeout(slot, active, 650);
      }
      freezeLog.push({
        reason,
        slot: slot.idx,
        toCard: isCardHost,
        t: Math.round(performance.now()),
      });
      if (freezeLog.length > 20) freezeLog.shift();
    };
    const isVideoMissing = (active, forceLayoutCheck) => {
      const v = active.video;
      if (!v || !v.isConnected || v.readyState === 0 || Boolean(v.hidden)) return true;
      const attrSrc = typeof v.getAttribute === 'function' ? v.getAttribute('src') : '';
      const curSrc = v.currentSrc || attrSrc || '';
      const hasSrc =
        Boolean(curSrc) ||
        (typeof v.querySelector === 'function' && Boolean(v.querySelector('source')));
      if (!hasSrc) return true;
      if (
        curSrc &&
        active.origSrc &&
        curSrc !== active.origSrc &&
        (v.readyState < 2 || !(v.videoWidth > 0))
      ) {
        return true;
      }
      if (active.wrap && !active.wrap.isConnected) return true;
      if (!forceLayoutCheck) return false;
      for (const node of [v, active.vidParent, active.xgHost, active.wrap, active.wrapParent]) {
        if (node && node.isConnected && !isElShown(safeComputed(node))) return true;
      }
      const vr = typeof v.getBoundingClientRect === 'function' ? v.getBoundingClientRect() : null;
      if (!vr || vr.width < 40 || vr.height < 40) return true;
      return false;
    };
    const checkSlot = (slot, forceLayoutCheck, reason) => {
      const active = slot && slot.active;
      if (!active) return;
      if (!active.card || !active.card.isConnected) {
        clearSlot(slot);
        return;
      }
      if (active.mounted) {
        if (!slot.canvas.isConnected || !active.host || !active.host.isConnected) {
          mountSlot(slot, reason || 'rehost');
          return;
        }
        if (
          forceLayoutCheck &&
          active.host !== active.card &&
          !isNodeUsableAsHost(active.host, active, true)
        ) {
          mountSlot(slot, reason || 'promote');
        }
        return;
      }
      if (!isVideoMissing(active, forceLayoutCheck)) return;
      mountSlot(slot, reason || 'unmount');
    };
    const scheduleSlotTimeout = (slot, activeRef, ms) => {
      if (!slot.active || slot.active !== activeRef) return;
      if (activeRef.clearTimer) clearTimeout(activeRef.clearTimer);
      activeRef.clearTimer = setTimeout(() => {
        if (slot.active === activeRef) clearSlot(slot);
      }, ms);
    };
    const findAdjacentCard = (card, ar, dirHint) => {
      if (!card || !card.parentElement) return null;
      const directSib =
        dirHint > 0 ? card.nextElementSibling : dirHint < 0 ? card.previousElementSibling : null;
      let step = directSib;
      for (let i = 0; i < 2 && step; i += 1) {
        if (step !== card) {
          const matched =
            (typeof step.matches === 'function' && step.matches(FREEZE_CARD_SEL)) ||
            (typeof step.querySelector === 'function' && Boolean(step.querySelector('video, img')));
          if (matched) return step;
        }
        step =
          dirHint > 0 ? step.nextElementSibling : dirHint < 0 ? step.previousElementSibling : null;
      }
      const children = card.parentElement.children;
      if (!children || !children.length) return null;
      let best = null;
      let bestDist = Infinity;
      for (let i = 0; i < children.length; i += 1) {
        const ch = children[i];
        if (!ch || ch === card) continue;
        const r =
          typeof ch.getBoundingClientRect === 'function' ? ch.getBoundingClientRect() : null;
        if (!r || r.height < 80) continue;
        if (dirHint >= 0 && r.top > ar.top + ar.height * 0.3) {
          const dist = r.top - ar.top;
          if (dist < bestDist) {
            bestDist = dist;
            best = ch;
          }
        } else if (dirHint < 0 && r.top < ar.top - ar.height * 0.3) {
          const dist = ar.top - r.top;
          if (dist < bestDist) {
            bestDist = dist;
            best = ch;
          }
        }
      }
      return best;
    };
    const pickIncomingCoverImg = (incomingCard) => {
      if (!incomingCard || typeof incomingCard.querySelectorAll !== 'function') return null;
      let best = null;
      let bestArea = 0;
      for (const img of incomingCard.querySelectorAll('img')) {
        if (!img || !img.isConnected) continue;
        if (typeof img.hasAttribute === 'function' && img.hasAttribute('data-octo-md3-blur-hide')) {
          continue;
        }
        if (
          typeof img.matches === 'function' &&
          img.matches(
            '[class*="Avatar" i], [class*="Sticker" i], [class*="Emoji" i], [class*="Blur" i]',
          )
        ) {
          continue;
        }
        const cs = safeComputed(img);
        if (!isElShown(cs)) continue;
        if (cs && cs.filter && /blur\(/i.test(cs.filter)) continue;
        if (!img.complete || !(img.naturalWidth > 0) || !(img.naturalHeight > 0)) continue;
        const ir =
          typeof img.getBoundingClientRect === 'function' ? img.getBoundingClientRect() : null;
        if (!ir || ir.width < 120 || ir.height < 120) continue;
        const area = ir.width * ir.height;
        if (area > bestArea) {
          bestArea = area;
          best = img;
        }
      }
      return best;
    };
    const armIncomingFreeze = (outgoingCard, outgoingAr, dirHint, reason, now) => {
      const incomingCard = findAdjacentCard(outgoingCard, outgoingAr, dirHint);
      if (!incomingCard || !incomingCard.isConnected) return;
      if (
        inSlot.active &&
        inSlot.active.card === incomingCard &&
        now - inSlot.active.armedAt < 500
      ) {
        scheduleSlotTimeout(inSlot, inSlot.active, 900);
        return;
      }
      clearInSlot();
      const ioDefer = getIoDefer();
      if (!ioDefer && typeof hideComputedBlurBackdrops === 'function') {
        hideComputedBlurBackdrops(incomingCard);
      }
      const existingVid =
        typeof incomingCard.querySelector === 'function'
          ? incomingCard.querySelector('video')
          : null;
      if (
        existingVid &&
        existingVid.readyState >= 2 &&
        existingVid.videoWidth > 0 &&
        !existingVid.paused &&
        isElShown(safeComputed(existingVid))
      ) {
        return;
      }
      const coverImg = pickIncomingCoverImg(incomingCard);
      if (!coverImg) return;
      const imgRect =
        typeof coverImg.getBoundingClientRect === 'function'
          ? coverImg.getBoundingClientRect()
          : null;
      if (!imgRect || imgRect.width < 80 || imgRect.height < 80) return;
      const found = findSizedWrap(coverImg, incomingCard, imgRect);
      const inWrap = found.wrap;
      const inWr = found.wr;
      const inAr =
        typeof incomingCard.getBoundingClientRect === 'function'
          ? incomingCard.getBoundingClientRect()
          : null;
      if (!inAr || !inWr || inWr.width < 80 || inWr.height < 80) return;

      const xgHost =
        inWrap && typeof inWrap.closest === 'function'
          ? inWrap.closest('[class*="xgplayer"]')
          : null;
      const wrapParent =
        inWrap && inWrap.parentElement && inWrap.parentElement !== incomingCard
          ? inWrap.parentElement
          : null;
      const vis = resolveCardVisualStyle(
        incomingCard,
        inWrap,
        xgHost,
        wrapParent,
        inAr,
        inWr,
        coverImg || existingVid,
      );
      const snapshotDeferred = Boolean(ioDefer);
      if (!snapshotDeferred) {
        drawSnapshot(inSlot.canvas, coverImg, imgRect, inWr, vis.bgColor);
      }

      const inActive = {
        card: incomingCard,
        coverImg,
        video: existingVid,
        vidParent: null,
        xgHost,
        wrap: inWrap,
        wrapParent,
        host: null,
        posHost: null,
        mounted: false,
        snapshotReady: !snapshotDeferred,
        snapshotImgRect: imgRect,
        snapshotWr: inWr,
        armedAt: now,
        clearTimer: 0,
        vfcFallbackTimer: 0,
        observer: null,
        onInReady: null,
        onInPointerDown: null,
        left: vis.left,
        top: vis.top,
        width: inWr.width,
        height: inWr.height,
        borderRadius: vis.borderRadius,
        boxShadow: vis.boxShadow,
        bgColor: vis.bgColor,
      };
      inSlot.active = inActive;

      const checkIncomingMount = (mutReason) => {
        const cur = inSlot.active;
        if (!cur || cur !== inActive) return;
        if (!incomingCard.isConnected) {
          clearInSlot();
          return;
        }
        const v =
          typeof incomingCard.querySelector === 'function'
            ? incomingCard.querySelector('video')
            : null;
        if (cur.mounted) {
          if (!inSlot.canvas.isConnected || !cur.host || !cur.host.isConnected) {
            const host = isNodeUsableAsHost(cur.wrap, cur, true) ? cur.wrap : incomingCard;
            applyHostPlacement(inSlot, host, host === incomingCard);
          }
          return;
        }
        if (v && v.readyState >= 2 && v.videoWidth > 0 && !v.paused && isElShown(safeComputed(v))) {
          clearInSlot();
          return;
        }
        const coverGone = cur.coverImg
          ? !cur.coverImg.isConnected || !isElShown(safeComputed(cur.coverImg))
          : false;
        const blankVideoAppeared = Boolean(
          v && v.isConnected && (v.readyState < 2 || !(v.videoWidth > 0)),
        );
        if (!coverGone && !blankVideoAppeared) return;

        let host = incomingCard;
        const safeInWrap = resolveSafeWrap(cur);
        for (const c of [safeInWrap, cur.wrapParent]) {
          if (c && c !== incomingCard && isNodeUsableAsHost(c, cur, true)) {
            host = c;
            break;
          }
        }
        if (typeof hideComputedBlurBackdrops === 'function') {
          hideComputedBlurBackdrops(incomingCard);
        }
        ensureInSnapshot();
        applyHostPlacement(inSlot, host, host === incomingCard);
        scheduleSlotTimeout(inSlot, inActive, 550);
        freezeLog.push({
          reason: mutReason || reason + '-in',
          slot: 'in',
          toCard: host === incomingCard,
          t: Math.round(performance.now()),
        });
        if (freezeLog.length > 20) freezeLog.shift();
      };

      inActive.onInPointerDown = () => {
        if (inSlot.active === inActive) clearInSlot();
      };
      inActive.onInReady = (e) => {
        const cur = inSlot.active;
        if (!cur || cur !== inActive) return;
        const t = e && e.target;
        if (!t || t.tagName !== 'VIDEO' || t.readyState < 2 || !(t.videoWidth > 0)) return;
        if (!cur.mounted) {
          clearInSlot();
          return;
        }
        const finishClear = () => {
          if (inSlot.active === inActive) clearInSlot();
        };
        if (typeof t.requestVideoFrameCallback === 'function') {
          if (inActive.vfcFallbackTimer) clearTimeout(inActive.vfcFallbackTimer);
          inActive.vfcFallbackTimer = setTimeout(finishClear, 100);
          try {
            t.requestVideoFrameCallback(finishClear);
          } catch {
            finishClear();
          }
        } else if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(finishClear);
        } else {
          finishClear();
        }
      };
      if (typeof incomingCard.addEventListener === 'function') {
        incomingCard.addEventListener('loadeddata', inActive.onInReady, {
          capture: true,
          passive: true,
        });
        incomingCard.addEventListener('playing', inActive.onInReady, {
          capture: true,
          passive: true,
        });
        incomingCard.addEventListener('timeupdate', inActive.onInReady, {
          capture: true,
          passive: true,
        });
        incomingCard.addEventListener('pointerdown', inActive.onInPointerDown, {
          capture: true,
          passive: true,
        });
      }
      if (typeof MutationObserver === 'function') {
        const moIn = new MutationObserver(() => checkIncomingMount('in-mut'));
        moIn.observe(incomingCard, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['style', 'class', 'hidden', 'src'],
        });
        inActive.observer = moIn;
      }
      scheduleSlotTimeout(inSlot, inActive, 900);
      checkIncomingMount('in-arm');
    };
    const shortClassSample = (el) => {
      if (!el || typeof el.className !== 'string') return '';
      return el.className.trim().split(/\s+/).slice(0, 2).join(' ').slice(0, 48);
    };
    const emitSwipeDiag = (stage, reason, extra = {}) => {
      const now = performance.now();
      if (now - lastDiagAt < 15000) return;
      lastDiagAt = now;
      const {
        card = null,
        wrap = null,
        wr = null,
        slotRef = null,
        inPlace = false,
        vids = null,
      } = extra;
      setTimeout(() => {
        try {
          let opaqueAnc = 0;
          let anc =
            wrap || (slotRef && slotRef.active && slotRef.active.host)
              ? (wrap || slotRef.active.host).parentElement
              : null;
          while (anc && anc !== document.body && anc !== document.documentElement) {
            const cs = safeComputed(anc);
            if (cs && isVisibleColor(cs.backgroundColor)) opaqueAnc += 1;
            anc = anc.parentElement;
          }
          const blurHits =
            card && typeof card.querySelectorAll === 'function'
              ? card.querySelectorAll('[data-octo-md3-blur-hide="1"]').length
              : 0;
          const list =
            vids ||
            (typeof document.querySelectorAll === 'function'
              ? document.querySelectorAll('video')
              : []);
          let maxVh = 0;
          for (let i = 0; i < list.length; i += 1) {
            const r =
              typeof list[i]?.getBoundingClientRect === 'function'
                ? list[i].getBoundingClientRect()
                : null;
            if (r && r.height > maxVh) maxVh = Math.round(r.height);
          }
          const hostEl = slotRef && slotRef.active && slotRef.active.host;
          const ioDefer = getIoDefer();
          console.warn(
            '[octo-swipe-diag]',
            JSON.stringify({
              stage,
              reason,
              veil: window.__octoReelVeilEnabled !== false,
              fs: Boolean(document.fullscreenElement),
              vCount: list.length || 0,
              vH: maxVh,
              wr: wr ? [Math.round(wr.width), Math.round(wr.height)] : null,
              host: hostEl ? hostEl.tagName : '',
              cardTag: (card && card.tagName) || '',
              cardE2e:
                (card &&
                  typeof card.getAttribute === 'function' &&
                  card.getAttribute('data-e2e')) ||
                '',
              cardCls: shortClassSample(card),
              wrapCls: shortClassSample(wrap),
              inPlace: Boolean(inPlace),
              blurHits,
              opaqueAnc,
              ioDef: ioDefer && typeof ioDefer.stats === 'function' ? ioDefer.stats() : null,
              log: freezeLog.slice(-4),
            }),
          );
        } catch {
          /* ignore */
        }
      }, 380);
    };
    const armFreeze = (reason, dirHint = 1, immediate = false) => {
      if (freezeEnvBlocked()) {
        emitSwipeDiag('blocked', reason);
        return;
      }
      const picked = pickFreezeVideo();
      if (!picked) {
        const allVids = document.querySelectorAll('video');
        emitSwipeDiag(allVids.length ? 'no-card' : 'no-video', reason, { vids: allVids });
        return;
      }
      const { video, card } = picked;
      const now = performance.now();
      for (const s of slots) {
        if (s.active && (s.active.video === video || s.active.card === card)) {
          const age = now - s.active.armedAt;
          if (age < 500) {
            const remainingCap = Math.max(0, 1200 - age);
            scheduleSlotTimeout(s, s.active, Math.min(750, remainingCap));
            if (immediate && !s.active.mounted && !s.active.deferActive) {
              mountSlot(s, reason + '-imm');
            } else if (dirHint && dirHint !== s.active.dirHint && !s.active.isInPlaceStage) {
              s.active.dirHint = dirHint;
              const ar2 =
                typeof card.getBoundingClientRect === 'function'
                  ? card.getBoundingClientRect()
                  : null;
              if (ar2) armIncomingFreeze(card, ar2, dirHint, reason, now);
            }
            return;
          }
          clearSlot(s);
          break;
        }
      }
      let targetSlot = slots.find((s) => !s.active);
      if (!targetSlot) {
        targetSlot = slots[0].active.armedAt <= slots[1].active.armedAt ? slots[0] : slots[1];
        clearSlot(targetSlot);
      }
      const vr =
        typeof video.getBoundingClientRect === 'function' ? video.getBoundingClientRect() : null;
      const ar =
        typeof card.getBoundingClientRect === 'function' ? card.getBoundingClientRect() : null;
      if (!vr || !ar || vr.width < 80 || vr.height < 80) {
        emitSwipeDiag('small-wrap', reason, { card, wr: vr });
        return;
      }
      const { wrap, wr } = findSizedWrap(video, card, vr);
      if (!wr || wr.width < 80 || wr.height < 80) {
        emitSwipeDiag('small-wrap', reason, { card, wrap, wr });
        return;
      }
      ensureBeforeFlushHook();
      const ioDefer = getIoDefer();
      const xgHost =
        typeof video.closest === 'function' ? video.closest('[class*="xgplayer"]') : null;
      const vidParent =
        video.parentElement && video.parentElement !== card ? video.parentElement : null;
      const wrapParent =
        wrap && wrap.parentElement && wrap.parentElement !== card ? wrap.parentElement : null;

      const origSrc =
        video.currentSrc ||
        (typeof video.getAttribute === 'function' && video.getAttribute('src')) ||
        '';
      const adjacentCard = findAdjacentCard(card, ar, dirHint);
      const isInPlaceStage =
        !adjacentCard && typeof card.matches === 'function' && card.matches(FREEZE_STAGE_SEL);
      const deferActive = Boolean(ioDefer) && !isInPlaceStage;
      const vis = resolveCardVisualStyle(card, wrap, xgHost, wrapParent, ar, wr, video);
      if (!deferActive) {
        drawSnapshot(targetSlot.canvas, video, vr, wr, vis.bgColor);
      }

      const active = {
        card,
        video,
        vidParent,
        xgHost,
        wrap,
        wrapParent,
        host: null,
        posHost: null,
        mounted: false,
        dirHint,
        deferActive,
        snapshotReady: !deferActive,
        snapshotVr: vr,
        snapshotWr: wr,
        armedAt: now,
        startCardTop: ar.top,
        origSrc,
        isInPlaceStage,
        clearTimer: 0,
        stillHereTimer: 0,
        vfcFallbackTimer: 0,
        observer: null,
        onEmptied: null,
        onPauseOrWait: null,
        onPlaying: null,
        onStagePointerDown: null,
        onInReady: null,
        onInPointerDown: null,
        left: vis.left,
        top: vis.top,
        width: wr.width,
        height: wr.height,
        borderRadius: vis.borderRadius,
        boxShadow: vis.boxShadow,
        bgColor: vis.bgColor,
      };
      targetSlot.active = active;
      active.onEmptied = () => checkSlot(targetSlot, false, 'media-empty');
      active.onPauseOrWait = () => {
        const cur = targetSlot.active;
        if (!cur || cur !== active || cur.mounted || !card.isConnected) return;
        if (cur.deferActive && !isVideoMissing(cur, false)) return;
        const cr =
          typeof card.getBoundingClientRect === 'function' ? card.getBoundingClientRect() : null;
        if (cr && Math.abs(cr.top - active.startCardTop) >= 4) {
          mountSlot(targetSlot, 'media-pause-move');
        }
      };
      if (typeof video.addEventListener === 'function') {
        video.addEventListener('emptied', active.onEmptied, { passive: true });
        video.addEventListener('abort', active.onEmptied, { passive: true });
        video.addEventListener('pause', active.onPauseOrWait, { passive: true });
        video.addEventListener('waiting', active.onPauseOrWait, { passive: true });
        video.addEventListener('stalled', active.onPauseOrWait, { passive: true });
      }
      active.onPlaying = (e) => {
        const cur = targetSlot.active;
        if (!cur || cur !== active || !cur.mounted) return;
        const t = e && e.target;
        if (!t || t.tagName !== 'VIDEO' || t.readyState < 2 || !(t.videoWidth > 0)) return;
        if (active.isInPlaceStage) {
          const tSrc =
            t.currentSrc || (typeof t.getAttribute === 'function' && t.getAttribute('src')) || '';
          if (t === active.video && (!active.origSrc || tSrc === active.origSrc)) return;
        } else {
          const cr =
            typeof card.getBoundingClientRect === 'function' ? card.getBoundingClientRect() : null;
          if (cr && Math.abs(cr.top) >= (window.innerHeight || 900) * 0.4) return;
        }
        const finishClear = () => {
          if (targetSlot.active === active) clearSlot(targetSlot);
        };
        if (typeof t.requestVideoFrameCallback === 'function') {
          if (active.vfcFallbackTimer) clearTimeout(active.vfcFallbackTimer);
          active.vfcFallbackTimer = setTimeout(finishClear, 100);
          try {
            t.requestVideoFrameCallback(finishClear);
          } catch {
            finishClear();
          }
        } else if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(finishClear);
        } else {
          finishClear();
        }
      };
      active.onStagePointerDown = () => {
        if (targetSlot.active === active && active.mounted) clearSlot(targetSlot);
      };
      if (typeof card.addEventListener === 'function') {
        card.addEventListener('playing', active.onPlaying, { capture: true, passive: true });
        card.addEventListener('pointerdown', active.onStagePointerDown, {
          capture: true,
          passive: true,
        });
        if (isInPlaceStage) {
          card.addEventListener('loadeddata', active.onPlaying, { capture: true, passive: true });
          card.addEventListener('timeupdate', active.onPlaying, { capture: true, passive: true });
        }
      }
      if (typeof MutationObserver === 'function') {
        const chainEls = [video, vidParent, xgHost, wrap, wrapParent].filter(Boolean);
        const mo = new MutationObserver((records) => {
          if (!targetSlot.active) return;
          let forceLayoutCheck = false;
          for (const m of records) {
            if (!m || m.target === targetSlot.canvas) continue;
            if (m.type === 'attributes') {
              const mt = m.target;
              if (
                chainEls.includes(mt) ||
                (targetSlot.active.host &&
                  (mt === targetSlot.active.host ||
                    (typeof mt.contains === 'function' && mt.contains(targetSlot.active.host)))) ||
                (mt && typeof mt.contains === 'function' && chainEls.some((el) => mt.contains(el)))
              ) {
                forceLayoutCheck = true;
                break;
              }
            }
          }
          checkSlot(targetSlot, forceLayoutCheck, reason + '-mut');
        });
        mo.observe(card, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['style', 'class', 'hidden', 'src'],
        });
        active.observer = mo;
      }
      scheduleSlotTimeout(targetSlot, active, 750);
      if (immediate && !deferActive) {
        mountSlot(targetSlot, reason + '-imm');
        active.stillHereTimer = setTimeout(() => {
          if (targetSlot.active !== active || !active.mounted || active.isInPlaceStage) return;
          if (!active.card || !active.card.isConnected) return;
          const cr =
            typeof active.card.getBoundingClientRect === 'function'
              ? active.card.getBoundingClientRect()
              : null;
          const stationary = cr && Math.abs(cr.top - active.startCardTop) < 8;
          if (stationary && !isVideoMissing(active, true) && !active.video.paused) {
            clearSlot(targetSlot);
          }
        }, 180);
      } else {
        checkSlot(targetSlot, false, reason + '-arm');
      }
      if (adjacentCard) {
        armIncomingFreeze(card, ar, dirHint, reason, now);
      }
      emitSwipeDiag('ok', reason, { card, wrap, wr, slotRef: targetSlot, inPlace: isInPlaceStage });
    };

    const isEditableTarget = (t) => {
      if (!t) return false;
      const tag = t.tagName;
      return (
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(t.isContentEditable)
      );
    };
    window.addEventListener(
      'wheel',
      (e) => {
        const dy = Number(e && e.deltaY) || 0;
        if (Math.abs(dy) < 4) return;
        if (isFreezeNonFeedTarget(e.target)) return;
        armFreeze('wheel', dy >= 0 ? 1 : -1, Math.abs(dy) >= 16);
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'keydown',
      (e) => {
        if (!e || e.ctrlKey || e.metaKey || e.altKey) return;
        if (
          e.key !== 'ArrowDown' &&
          e.key !== 'ArrowUp' &&
          e.key !== 'PageDown' &&
          e.key !== 'PageUp'
        ) {
          return;
        }
        if (isEditableTarget(e.target) || isFreezeNonFeedTarget(e.target)) return;
        armFreeze('key', e.key === 'ArrowUp' || e.key === 'PageUp' ? -1 : 1, true);
      },
      { capture: true, passive: true },
    );
    window.addEventListener(
      'touchstart',
      (e) => {
        if (isFreezeNonFeedTarget(e && e.target)) return;
        armFreeze('touch', 0, false);
      },
      { capture: true, passive: true },
    );
    document.addEventListener(
      'click',
      (e) => {
        const t = e && e.target;
        const btn = t && typeof t.closest === 'function' ? t.closest(FREEZE_NAV_BTN_SEL) : null;
        if (!btn) return;
        const up =
          typeof btn.matches === 'function' &&
          btn.matches('[data-e2e="arrow-up"], [data-e2e="feed-navigation-prev"]');
        armFreeze('nav-btn', up ? -1 : 1, true);
      },
      { capture: true, passive: true },
    );
    window.addEventListener(
      'scroll',
      (e) => {
        for (const s of slots) {
          if (
            s.active &&
            !s.active.deferActive &&
            !s.active.mounted &&
            s.active.card &&
            s.active.card.isConnected
          ) {
            const cr =
              typeof s.active.card.getBoundingClientRect === 'function'
                ? s.active.card.getBoundingClientRect()
                : null;
            if (cr && Math.abs(cr.top - s.active.startCardTop) >= 8) {
              mountSlot(s, 'scroll-move');
            }
          }
        }
        const now = performance.now();
        for (const s of slots) {
          if (s.active && now - s.active.armedAt < 500) return;
        }
        if (isFreezeNonFeedTarget(e && e.target)) return;
        armFreeze('scroll', 0, false);
      },
      { capture: true, passive: true },
    );
  }
}
