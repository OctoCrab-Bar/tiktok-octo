function runPromoHide(PROMO_MARK, PROMO_LABELS) {
  const MARK = PROMO_MARK;
  const LABELS = new Set(PROMO_LABELS);
  const norm = (value) =>
    (value || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  if (window.__octoPromo) {
    window.__octoPromo.scan();
    return 0;
  }

  const observers = [];
  const observedSidebars = new WeakSet();

  function observeSidebar() {
    const sidebar = document.querySelector('[class*="DivSideNavContainer"]');
    if (!sidebar || observedSidebars.has(sidebar)) return;
    const observer = new MutationObserver((mutations) => {
      if (mutations.some((mutation) => mutation.addedNodes.length > 0)) scheduleScan();
    });
    observer.observe(sidebar, { childList: true, subtree: true });
    observedSidebars.add(sidebar);
    observers.push(observer);
  }

  function scan() {
    observeSidebar();
    const nodes = document.querySelectorAll(
      'a, button, [role="button"], [class*="item__"], [class*="Item"]',
    );
    let hidden = 0;

    for (const node of nodes) {
      if (node.hasAttribute(MARK)) continue;
      // Сначала проверяем textContent (не вызывает reflow), и только точные
      // кандидаты перепроверяем через innerText.
      const tc = norm(node.textContent);
      if (!tc || tc.length > 120 || !LABELS.has(tc)) continue;
      const text = norm(node.innerText);
      if (!text || text.length > 40 || !LABELS.has(text)) continue;
      if (node.closest('[role="dialog"], [aria-modal="true"]')) continue;

      // Поднимаемся, пока текст остаётся тем же: прячем всю плашку, а не букву.
      // Но не заходим в навигацию TikTok: в свёрнутом сайдбаре единственный
      // текст может быть именно промо, и мы случайно спрячем весь рельс.
      const looksLikeNav = (element) =>
        element instanceof Element &&
        (element.matches(
          'nav, aside, [class*="SideNav"], [class*="Sidebar"], [class*="side-nav"]',
        ) ||
          element.querySelector('[data-e2e^="nav-"]'));

      let target = node;
      while (target.parentElement && norm(target.parentElement.innerText) === text) {
        const parent = target.parentElement;
        if (looksLikeNav(parent)) break;

        const rect = parent.getBoundingClientRect();
        if (rect.width > 420 || rect.height > 120) break;

        target = parent;
      }

      if (looksLikeNav(target)) continue;

      // Плавающий баннер «открыть в приложении» прячем целиком, но только
      // если это действительно компактный баннер, а не фиксированный сайдбар.
      let fixed = target;
      for (let depth = 0; depth < 6 && fixed; depth += 1) {
        if (getComputedStyle(fixed).position === 'fixed') break;
        fixed = fixed.parentElement;
      }
      if (fixed && getComputedStyle(fixed).position === 'fixed') {
        const fixedRect = fixed.getBoundingClientRect();
        if (
          !looksLikeNav(fixed) &&
          fixedRect.width <= 520 &&
          fixedRect.height <= 220 &&
          norm(fixed.innerText).length < 200
        ) {
          target = fixed;
        }
      }

      if (target.closest('[role="dialog"], [aria-modal="true"]')) continue;

      target.setAttribute(MARK, '');
      hidden += 1;
      if (hidden >= 4) break;
    }

    return hidden;
  }

  let timer = null;
  let scrollingUntil = 0;
  const isSwiping = () =>
    Date.now() < Math.max(scrollingUntil, Number(window.__octoSwipeUntil) || 0);
  const onSwipe = () => {
    scrollingUntil = Date.now() + 380;
  };
  window.addEventListener('scroll', onSwipe, { passive: true, capture: true });
  window.addEventListener('wheel', onSwipe, { passive: true, capture: true });
  const scheduleScan = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (isSwiping()) {
        scheduleScan();
        return;
      }
      scan();
    }, 800);
  };

  // Промо дорисовывается лениво: следим за сайдбаром целиком, а по body —
  // только за узлами, похожими на баннер (иначе скан на каждое видео).
  const looksLikePromo = (node) => {
    if (node.nodeType !== 1 || node.childElementCount > 40) return false;
    const tag = node.tagName;
    if (tag === 'VIDEO' || tag === 'SOURCE' || tag === 'CANVAS' || tag === 'SVG' || tag === 'IMG') {
      return false;
    }
    const cls = node.getAttribute('class') || '';
    if (/promo|banner|download|sidenav|sidebar/i.test(cls)) return true;
    return /скачать|download|get app|open app|открыть в приложении|open in app|watch in app/i.test(
      node.textContent || '',
    );
  };

  if (document.body) {
    const observer = new MutationObserver((mutations) => {
      if (isSwiping()) return;
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== 1) continue;
          const tag = node.tagName;
          if (
            tag === 'VIDEO' ||
            tag === 'SOURCE' ||
            tag === 'CANVAS' ||
            tag === 'SVG' ||
            tag === 'IMG'
          ) {
            continue;
          }
          if (node.closest?.('[data-e2e="recommend-list-item-container"], [class*="Comment"]')) {
            continue;
          }
          if (looksLikePromo(node)) {
            scheduleScan();
            return;
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    observers.push(observer);
  }

  window.__octoPromo = {
    scan,
    stop() {
      observers.forEach((observer) => observer.disconnect());
      window.removeEventListener('scroll', onSwipe, { capture: true });
      window.removeEventListener('wheel', onSwipe, { capture: true });
      if (timer) clearTimeout(timer);
      document.querySelectorAll('[' + MARK + ']').forEach((el) => el.removeAttribute(MARK));
      delete window.__octoPromo;
    },
  };

  scan();
  return 1;
}
