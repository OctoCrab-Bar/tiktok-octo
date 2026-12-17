'use strict';

const { ctx, pushState } = require('./app-context');
const { readState, writeState } = require('./store');
const { evalInPage } = require('./page-eval');

/**
 * Пропуск рекламы в ленте.
 *
 * Сайт не отдаёт признак «это реклама» в удобном виде, поэтому ищем метку
 * («Реклама», «Sponsored», data-e2e-атрибуты) в видимой части страницы и
 * перелистываем ленту на следующее видео. Всё выполняется в контексте
 * страницы, трафик и запросы не трогаем.
 *
 * По умолчанию выключено: автопрокрутка меняет поведение ленты, поэтому
 * решение остаётся за пользователем.
 */

const MARK = 'data-octo-ad-skip';

const PAGE_SCRIPT = `(() => {
  const MARK = '${MARK}';
  const instanceId = Math.random().toString(36).slice(2) + Date.now().toString(36);
  if (window.__octoAds) {
    window.__octoAds.start();
    return 0;
  }

  const LABELS = [
    'Реклама',
    'реклама',
    'Спонсор',
    'спонсор',
    'Промо',
    'промо',
    'Sponsored',
    'sponsored',
    'Promoted',
    'promoted',
    'Advertisement',
  ];

  const SKIP_TEXT = /^(?:пропустить(?: рекламу)?|skip(?: ad)?)(?:\\s*[›>»])?$/i;

  const NOTICE_ID = 'octo-ad-notice';
  const NOTICE_TEXT = 'Реклама пропущена';
  const noticed = new WeakSet();
  let noticeTimer = null;
  let noticeHideTimer = null;

  /** Короткая плашка поверх страницы (и поверх сцены PiP). */
  function showNotice() {
    if (!document.documentElement) return;

    let node = document.getElementById(NOTICE_ID);
    if (!node) {
      node = document.createElement('div');
      node.id = NOTICE_ID;
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      const set = (name, value) => node.style.setProperty(name, value, 'important');
      set('position', 'fixed');
      set('top', '24px');
      set('left', '50%');
      set('transform', 'translate(-50%, -8px)');
      set('z-index', '2147483647');
      set('padding', '10px 18px');
      set('border-radius', '999px');
      set('background', 'rgba(24, 24, 27, 0.92)');
      set('color', '#ffffff');
      set(
        'font',
        '500 14px/1.2 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif',
      );
      set('letter-spacing', '0.01em');
      set('white-space', 'nowrap');
      set('box-shadow', '0 8px 24px rgba(0, 0, 0, 0.35)');
      set('opacity', '0');
      set('pointer-events', 'none');
      set('transition', 'opacity 0.16s ease, transform 0.16s ease');
    }

    // Сцена PiP создаётся позже с тем же z-index — переносим плашку в конец,
    // чтобы она оказалась выше неё.
    document.documentElement.appendChild(node);
    node.textContent = NOTICE_TEXT;

    clearTimeout(noticeTimer);
    clearTimeout(noticeHideTimer);

    requestAnimationFrame(() => {
      node.style.setProperty('opacity', '1', 'important');
      node.style.setProperty('transform', 'translate(-50%, 0)', 'important');
    });

    noticeTimer = setTimeout(() => {
      node.style.setProperty('opacity', '0', 'important');
      node.style.setProperty('transform', 'translate(-50%, -8px)', 'important');
      noticeHideTimer = setTimeout(() => node.remove(), 240);
    }, 1100);
  }

  // Явные маркеры сайта: им можно доверять без дополнительных проверок.
  const AD_SELECTOR = [
    '[data-e2e="ad-label"]',
    '[data-e2e*="ad-label"]',
    '[data-e2e*="sponsored"]',
    '[data-e2e="video-ad-label"]',
    '[data-e2e="ad-badge"]',
    '[class*="AdLabel"]',
    '[class*="Sponsored"]',
  ].join(',');

  let running = true;
  let timer = null;
  let lastSkip = 0;
  let skipped = 0;
  let lastCleanItem = null;
  let lastCleanSig = '';
  let lastCleanAt = 0;
  const attempts = new WeakMap();

  const isVisible = (el) => {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) {
      return false;
    }
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  };

  /** Контейнер ленты, в котором лежит метка. */
  function feedItem(node) {
    let el = node;
    for (let depth = 0; depth < 14 && el; depth += 1) {
      if (
        el.matches &&
        el.matches(
          '[data-e2e="recommend-list-item-container"], [data-e2e="browse-video"], [data-e2e="feed-item"], article',
        )
      ) {
        return el;
      }
      el = el.parentElement;
    }

    // Запасной вариант: ближайший предок с крупным видимым видео.
    el = node.parentElement;
    for (let depth = 0; depth < 8 && el; depth += 1) {
      const video = el.querySelector && el.querySelector('video');
      if (video) {
        const rect = video.getBoundingClientRect();
        if (rect.width >= 240 && rect.height >= 240) return el;
      }
      el = el.parentElement;
    }

    return null;
  }

  function fromSelector() {
    for (const el of document.querySelectorAll(AD_SELECTOR)) {
      if (!el.hasAttribute(MARK) && isVisible(el)) return el;
    }
    return null;
  }

  // Один XPath на все подписи: полный обход DOM 11 раз подряд слишком дорог.
  const TEXT_XPATH =
    './/*[self::span or self::div or self::p][' +
    LABELS.map((label) => 'normalize-space(.)="' + label + '"').join(' or ') +
    ']';

  /**
   * Текстовая метка: берём только короткие видимые элементы внутри ленты,
   * иначе «реклама» в комментарии или описании тоже считалась бы роликом.
   */
  function activeItemRoot() {
    for (const video of document.querySelectorAll('video')) {
      if (!isVisible(video)) continue;
      const item = feedItem(video);
      if (item) return item;
    }
    return document.querySelector('main, [role="main"], [id^="main-content-"]') || document;
  }

  function fromText() {
    const root = activeItemRoot();
    const vid = root && root.querySelector ? root.querySelector('video') : null;
    const sig = String(location.href || '') + '|' + String(vid?.currentSrc || vid?.getAttribute?.('src') || '');
    const now = Date.now();
    // Не гоняем тяжёлый XPath normalize-space(.) каждые 1,2 с по тому же ролику,
    // который уже проверен и не оказался рекламой.
    if (root && root === lastCleanItem && sig === lastCleanSig && now - lastCleanAt < 6000) {
      return null;
    }
    let snapshot;
    try {
      snapshot = document.evaluate(
        TEXT_XPATH,
        root,
        null,
        XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
        null,
      );
    } catch (err) {
      return null;
    }

    for (let index = 0; index < snapshot.snapshotLength; index += 1) {
      const el = snapshot.snapshotItem(index);
      if (!el || el.hasAttribute(MARK) || !isVisible(el)) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width > 260 || rect.height > 64) continue;
      if (!feedItem(el)) continue;
      lastCleanItem = null;
      lastCleanSig = '';
      return el;
    }
    if (root && root !== document) {
      lastCleanItem = root;
      lastCleanSig = sig;
      lastCleanAt = now;
    }
    return null;
  }

  function scrollerFor(node) {
    let el = node.parentElement;
    while (el && el !== document.body && el !== document.documentElement) {
      const style = getComputedStyle(el);
      if (/(auto|scroll|overlay)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 40) {
        return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  function nextButton() {
    const selectors = [
      '[data-e2e="feed-navigation-next"]',
      '[data-e2e="arrow-down"]',
      '[data-e2e="feed-arrow-down"]',
      'button[class*="ArrowDown"]',
    ];

    for (const selector of selectors) {
      for (const el of document.querySelectorAll(selector)) {
        if (isVisible(el) && !el.disabled) return el;
      }
    }
    return null;
  }

  function skip(marker, attempt) {
    const item = feedItem(marker) || marker;

    // Первая попытка: кнопка «Пропустить» внутри ролика или стрелка ленты.
    if (attempt === 0) {
      for (const button of item.querySelectorAll('button, [role="button"]')) {
        if (!isVisible(button)) continue;
        const text = (button.innerText || '').replace(/\\s+/g, ' ').trim();
        if (SKIP_TEXT.test(text)) {
          button.click();
          return true;
        }
      }

      const next = nextButton();
      if (next) {
        next.click();
        return true;
      }
    }

    // Вторая попытка: сайт сам обрабатывает ArrowDown в ленте.
    if (attempt <= 1) {
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowDown',
          code: 'ArrowDown',
          keyCode: 40,
          which: 40,
          bubbles: true,
          cancelable: true,
        }),
      );
      return true;
    }

    // Последняя попытка: прокручиваем контейнер ленты на один экран.
    const scroller = scrollerFor(item);
    if (scroller) {
      const step = Math.max(scroller.clientHeight, item.getBoundingClientRect().height);
      if (step > 0) {
        scroller.scrollBy({ top: step, behavior: 'smooth' });
        return true;
      }
    }

    window.scrollBy({
      top: Math.max(innerHeight, item.getBoundingClientRect().height),
      behavior: 'smooth',
    });
    return true;
  }

  let scrollingUntil = 0;
  const onSwipe = () => {
    scrollingUntil = Date.now() + 420;
  };

  function tick() {
    if (!running || document.visibilityState === 'hidden') return;
    if (Date.now() < Math.max(scrollingUntil, Number(window.__octoSwipeUntil) || 0)) return;

    const marker = fromSelector() || fromText();
    if (!marker) return;

    const tried = attempts.get(marker) || 0;
    if (tried >= 3) {
      marker.setAttribute(MARK, '');
      return;
    }

    // Не дёргаем ленту чаще раза в 1,2 с: smooth-скролл ещё в пути.
    const now = Date.now();
    if (now - lastSkip < 1200) return;

    lastSkip = now;
    attempts.set(marker, tried + 1);

    let acted = false;
    try {
      acted = skip(marker, tried);
    } catch (err) {
      /* лента перерисовалась между поиском и кликом */
    }

    if (acted && !noticed.has(marker)) {
      noticed.add(marker);
      skipped += 1;
      showNotice();
    }
  }

  function start() {
    running = true;
    window.addEventListener('scroll', onSwipe, { passive: true, capture: true });
    window.addEventListener('wheel', onSwipe, { passive: true, capture: true });
    if (timer) clearInterval(timer);
    timer = setInterval(tick, 1200);
    tick();
  }

  function stop() {
    running = false;
    window.removeEventListener('scroll', onSwipe, { capture: true });
    window.removeEventListener('wheel', onSwipe, { capture: true });
    if (timer) clearInterval(timer);
    timer = null;
    if (noticeTimer) clearTimeout(noticeTimer);
    if (noticeHideTimer) clearTimeout(noticeHideTimer);
    noticeTimer = null;
    noticeHideTimer = null;
    const notice = document.getElementById(NOTICE_ID);
    if (notice) notice.remove();
    document.querySelectorAll('[' + MARK + ']').forEach((el) => el.removeAttribute(MARK));
    delete window.__octoAds;
  }

  window.__octoAds = { start, stop, tick, stats: () => ({ instanceId, skipped }) };
  start();
  return 1;
})()`;

const CLEANUP_SCRIPT = `(() => {
  if (window.__octoAds) {
    window.__octoAds.stop();
    return;
  }
  document.querySelectorAll('[${MARK}]').forEach((el) => el.removeAttribute('${MARK}'));
})()`;

const POLL_MS = Number(process.env.OCTO_ADS_POLL_MS) || 3000;
const JOURNAL_MAX = 20;

let pollTimer = null;
let lastPageCount = 0;
let lastInstanceId = '';
let everEnabled = false;

function readSettings() {
  const saved = readState();
  const journal = Array.isArray(saved.adJournal)
    ? saved.adJournal.map(Number).filter(Number.isFinite).slice(0, JOURNAL_MAX)
    : [];
  return {
    enabled: saved.adsSkip === true,
    inPip: saved.adsInPip !== false,
    skipped: Math.max(0, Number(saved.adsSkipped) || 0),
    journal,
  };
}

/** Читает настройки с диска и синхронизирует состояние для интерфейса. */
function sync() {
  const settings = readSettings();
  ctx.adsSkip = settings.enabled;
  if (settings.enabled) everEnabled = true;
  ctx.adsInPip = settings.inPip;
  ctx.adsSkipped = settings.skipped;
  ctx.adJournal = settings.journal;
}

function isEnabled() {
  return ctx.adsSkip === true;
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => {
      setTimeout(() => resolve(null), ms);
    }),
  ]);
}

/** Счётчик живёт в страничном скрипте; после перезагрузки он начинается с нуля. */
async function poll() {
  if (!isEnabled()) return;
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed() || wc.isLoading()) return;

  try {
    const stats = await withTimeout(
      wc.executeJavaScript(
        `(() => (window.__octoAds && window.__octoAds.stats ? window.__octoAds.stats() : null))()`,
        false,
      ),
      1200,
    );
    if (!stats || typeof stats.skipped !== 'number') return;

    if (
      (stats.instanceId && stats.instanceId !== lastInstanceId) ||
      stats.skipped < lastPageCount
    ) {
      lastPageCount = 0;
      lastInstanceId = stats.instanceId || '';
    }
    const delta = stats.skipped - lastPageCount;
    if (delta <= 0) return;

    lastPageCount = stats.skipped;
    ctx.adsSkipped += delta;
    const now = Date.now();
    for (let index = 0; index < delta; index += 1) ctx.adJournal.unshift(now);
    ctx.adJournal = ctx.adJournal.slice(0, JOURNAL_MAX);
    writeState({ adsSkipped: ctx.adsSkipped, adJournal: ctx.adJournal });
    pushState();
  } catch {
    /* страница ещё грузится */
  }
}

function startPoll() {
  if (pollTimer) return;
  pollTimer = setInterval(poll, POLL_MS);
  if (typeof pollTimer.unref === 'function') pollTimer.unref();
}

function stopPoll() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  lastPageCount = 0;
  lastInstanceId = '';
}

function apply() {
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return;

  const active = isEnabled() && (ctx.adsInPip || !ctx.pipActive);
  if (active) everEnabled = true;
  if (active || everEnabled) {
    evalInPage(wc, [active ? PAGE_SCRIPT : CLEANUP_SCRIPT]);
  }
  if (active) startPoll();
  else stopPoll();
}

/** PiP без пропуска рекламы: снимаем страничный скрипт, счётчик сохраняем. */
function suspend() {
  const wc = ctx.view?.webContents;
  if (wc && !wc.isDestroyed()) evalInPage(wc, [CLEANUP_SCRIPT]);
  stopPoll();
}

function setEnabled(value) {
  ctx.adsSkip = Boolean(value);
  writeState({ adsSkip: ctx.adsSkip });
  apply();
  pushState();
  return ctx.adsSkip;
}

function toggle() {
  setEnabled(!isEnabled());
  return isEnabled();
}

function setInPip(value) {
  ctx.adsInPip = Boolean(value);
  writeState({ adsInPip: ctx.adsInPip });
  if (ctx.pipActive) apply();
  pushState();
}

function resetCounter() {
  ctx.adsSkipped = 0;
  ctx.adJournal = [];
  writeState({ adsSkipped: 0, adJournal: [] });
  pushState();
}

sync();

module.exports = {
  isEnabled,
  sync,
  apply,
  suspend,
  setEnabled,
  toggle,
  setInPip,
  resetCounter,
};
