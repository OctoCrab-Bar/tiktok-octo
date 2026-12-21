'use strict';

const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const { evalInPage } = require('./page-eval');
const i18n = require('./i18n');
const logger = require('./logger');

/**
 * Фильтры контента.
 *
 * Смотрим только видимый DOM активного ролика: описание, хэштеги и ссылки на
 * автора. Совпадение с ключевым словом, хэштегом или автором — и лента
 * перелистывается дальше, как при пропуске рекламы. Никаких запросов к API и
 * скрытых данных сайта.
 */

const MARK = 'data-octo-filter-skip';
const MAX_ITEMS = 80;

function cleanList(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => item.trim().slice(0, 80))
    .slice(0, MAX_ITEMS);
}

function cleanDuration(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(3600, Math.round(num));
}

function readSettings() {
  const saved = readState().filters;
  const value = saved && typeof saved === 'object' ? saved : {};
  return {
    enabled: value.enabled === true,
    keywords: cleanList(value.keywords),
    hashtags: cleanList(value.hashtags),
    authors: cleanList(value.authors),
    hideLive: value.hideLive === true,
    hidePhoto: value.hidePhoto === true,
    minDuration: cleanDuration(value.minDuration),
    maxDuration: cleanDuration(value.maxDuration),
  };
}

function syncState() {
  const settings = readSettings();
  ctx.filters = {
    enabled: settings.enabled,
    keywords: settings.keywords.slice(),
    hashtags: settings.hashtags.slice(),
    authors: settings.authors.slice(),
    hideLive: settings.hideLive,
    hidePhoto: settings.hidePhoto,
    minDuration: settings.minDuration,
    maxDuration: settings.maxDuration,
  };
  return settings;
}

function save(patch) {
  writeState({ filters: { ...readSettings(), ...patch } });
  syncState();
}

function pageConfig(settings) {
  return {
    enabled: settings.enabled,
    keywords: settings.keywords.map((item) => item.toLowerCase()),
    hashtags: settings.hashtags.map((item) => item.replace(/^#+/, '').toLowerCase()),
    authors: settings.authors.map((item) => item.replace(/^@+/, '').toLowerCase()),
    hideLive: settings.hideLive === true,
    hidePhoto: settings.hidePhoto === true,
    minDuration: cleanDuration(settings.minDuration),
    maxDuration: cleanDuration(settings.maxDuration),
    notice: i18n.t('Скрыто по фильтру'),
    labels: {
      live: i18n.t('Прямой эфир'),
      photo: i18n.t('Фото-карусель'),
      short: settings.minDuration > 0 ? i18n.t('Короче {0} с', settings.minDuration) : '',
      long: settings.maxDuration > 0 ? i18n.t('Длиннее {0} с', settings.maxDuration) : '',
    },
  };
}

function pageScript(config) {
  return `(() => {
    const CONFIG = ${JSON.stringify(config)};
    if (window.__octoFilters) {
      window.__octoFilters.update(CONFIG);
      return 0;
    }

    const NOTICE_ID = 'octo-filter-notice';
    const ITEM_SELECTOR = [
      '[data-e2e="recommend-list-item-container"]',
      '[data-e2e="feed-item"]',
      '[data-e2e="browse-video"]',
      '[data-e2e="live-card"]',
      '[id^="column-item-video-container"]',
      'article[data-scroll-index]',
      '[class*="DivItemContainerV2"]',
      '[class*="DivLiveCard"]',
      'article',
    ].join(', ');
    let current = CONFIG;
    let running = true;
    let timer = null;
    let lastAt = 0;
    const tried = new WeakMap();

    const visible = (el) => {
      if (!el || !el.isConnected) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) return false;
      const style = getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
    };

    const pickActive = (${require('./media').ACTIVE_VIDEO_FN_SRC});
    const cardFor = (node) => {
      if (!node) return null;
      let fallback = node.parentElement || node;
      let cur = node;
      for (
        let depth = 0;
        depth < 12 && cur && cur !== document.body && cur !== document.documentElement;
        depth += 1
      ) {
        if (typeof cur.matches === 'function' && cur.matches(ITEM_SELECTOR)) return cur;
        if (cur !== node && typeof cur.querySelectorAll === 'function') {
          if (cur.querySelectorAll('video').length > 1) break;
        }
        const rect = cur.getBoundingClientRect ? cur.getBoundingClientRect() : null;
        if (rect && rect.width >= 120 && rect.height >= 120) fallback = cur;
        cur = cur.parentElement;
      }
      return fallback;
    };
    const visibleArea = (el) => {
      const rect = el.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const w = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
      const h = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
      return w * h;
    };

    const pickActiveCard = () => {
      let best = null;
      let bestArea = 0;
      for (const el of document.querySelectorAll(ITEM_SELECTOR)) {
        if (!visible(el)) continue;
        const area = visibleArea(el);
        if (area >= 6400 && area > bestArea) {
          bestArea = area;
          best = el;
        }
      }
      return best ? { el: best, area: bestArea } : null;
    };

    const activeItem = () => {
      const video = pickActive(document.querySelectorAll('video'), false);
      const card = pickActiveCard();
      if (video) {
        const videoItem = cardFor(video);
        if (card && !card.el.contains(video) && card.area > Math.max(10000, visibleArea(video) * 2)) {
          return { item: card.el, video: card.el.querySelector('video') || null };
        }
        return videoItem ? { item: videoItem, video } : null;
      }
      return card ? { item: card.el, video: null } : null;
    };

    const isWordChar = (char) => Boolean(char) && /[\\p{L}\\p{N}_]/u.test(char);

    const hasTag = (text, tag) => {
      const needle = '#' + tag;
      let from = 0;
      for (;;) {
        const index = text.indexOf(needle, from);
        if (index < 0) return false;
        // #кот не должен совпадать с #котики.
        if (!isWordChar(text.charAt(index + needle.length))) return true;
        from = index + 1;
      }
    };

    const hasAuthor = (links, author) => {
      const needle = '/@' + author;
      let from = 0;
      for (;;) {
        const index = links.indexOf(needle, from);
        if (index < 0) return false;
        const after = links.charAt(index + needle.length);
        // @bob не должен совпадать с @bobby или @bob_martin.
        if (!after || !/[\\p{L}\\p{N}_.-]/u.test(after)) return true;
        from = index + 1;
      }
    };

    const LIVE_SELECTOR = [
      '[data-e2e="live-tag"]',
      '[data-e2e="live-badge"]',
      '[data-e2e="feed-live"]',
      '[data-e2e="live-card"]',
      '[data-e2e="live-player"]',
      '[data-e2e="live-room-link"]',
      '[class*="LiveTag"]',
      '[class*="LiveBadge"]',
      '[class*="DivLiveCard"]',
      '[class*="LiveCard"]',
      '[class*="LiveRoom"]',
    ].join(', ');
    const LIVE_TEXT_RE =
      /(?:^|[^A-Za-zА-Яа-яЁё0-9])(?:LIVE(?:\\s+NOW)?|ЭФИР|В\\s+ЭФИРЕ|ПРЯМОЙ\\s+ЭФИР)(?:[^A-Za-zА-Яа-яЁё0-9]|$)/i;

    const isLiveItem = (item) => {
      if (!item) return false;
      const root = cardFor(item) || item;
      if (root.matches(LIVE_SELECTOR) || root.querySelector(LIVE_SELECTOR)) return true;
      for (const link of root.querySelectorAll('a[href]')) {
        const href = link.getAttribute('href') || '';
        if (/\\/(?:live)(?:[/?#]|$)/i.test(href)) return true;
      }
      for (const badge of root.querySelectorAll(
        '[data-e2e*="live" i], [class*="Live" i], [class*="Badge" i], [class*="Tag" i], [aria-label*="live" i], [aria-label*="эфир" i]',
      )) {
        const text = [badge.getAttribute('aria-label') || '', badge.textContent || '']
          .join(' ')
          .replace(/\\s+/g, ' ')
          .trim();
        if (text && text.length <= 80 && LIVE_TEXT_RE.test(text)) return true;
      }
      return false;
    };

    const PHOTO_SELECTOR = [
      'a[href*="/photo/"]',
      '[data-e2e="photo-mode"]',
      '[data-e2e="photo-carousel"]',
      '[data-e2e="browse-photo"]',
      '[data-e2e="swiper-container"]',
      '[class*="PhotoMode"]',
      '[class*="PhotoCarousel"]',
      '[class*="ImageSlider"]',
      '[class*="SwiperSlide"]',
      '.swiper-pagination',
    ].join(', ');

    const isPhotoItem = (item, video) => {
      if (!item) return false;
      if (item.matches(PHOTO_SELECTOR) || item.querySelector(PHOTO_SELECTOR)) return true;
      if (!video && item.querySelectorAll('img').length >= 2) {
        return Boolean(
          item.querySelector('[class*="Slide"], [class*="Carousel"], [class*="Swiper"], [role="tablist"]'),
        );
      }
      return false;
    };

    const parseClock = (raw) => {
      const parts = String(raw || '').trim().split(':').map(Number);
      if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
        return 0;
      }
      let total = 0;
      for (const part of parts) total = total * 60 + part;
      return total;
    };

    const readDuration = (item, video) => {
      if (video && Number.isFinite(video.duration) && video.duration > 0) {
        return video.duration;
      }
      if (!item) return 0;
      for (const node of item.querySelectorAll('[class*="Time"], [data-e2e*="time"]')) {
        const match = (node.textContent || '').match(
          /^\\s*(?:\\d{1,2}:)?\\d{1,2}:\\d{2}\\s*\\/\\s*((?:\\d{1,2}:)?\\d{1,2}:\\d{2})\\s*$/,
        );
        if (match) {
          const total = parseClock(match[1]);
          if (total > 0) return total;
        }
      }
      return 0;
    };

    const matches = (item, video, rawText = '') => {
      if (!item) return null;
      const live = isLiveItem(item);
      if (current.hideLive && live) return current.labels?.live || 'LIVE';
      if (current.hidePhoto && isPhotoItem(item, video)) {
        return current.labels?.photo || 'Photo';
      }
      if ((current.minDuration > 0 || current.maxDuration > 0) && !live) {
        const dur = readDuration(item, video);
        if (dur > 0) {
          if (current.minDuration > 0 && dur < current.minDuration) {
            return current.labels?.short || '< ' + current.minDuration + 's';
          }
          if (current.maxDuration > 0 && dur > current.maxDuration) {
            return current.labels?.long || '> ' + current.maxDuration + 's';
          }
        }
      }
      const text = rawText.toLowerCase().slice(0, 3000);
      for (const keyword of current.keywords) {
        if (keyword && text.includes(keyword)) return keyword;
      }
      for (const tag of current.hashtags) {
        if (tag && hasTag(text, tag)) return '#' + tag;
      }
      if (current.authors.length) {
        const links = [...item.querySelectorAll('a[href]')]
          .map((link) => (link.getAttribute('href') || '').toLowerCase())
          .join(' ');
        for (const author of current.authors) {
          if (author && hasAuthor(links, author)) return '@' + author;
        }
      }
      return null;
    };

    const advance = () => {
      const selectors = [
        '[data-e2e="feed-navigation-next"]',
        '[data-e2e="arrow-down"]',
        '[data-e2e="feed-arrow-down"]',
        'button[class*="ArrowDown"]',
      ];
      for (const selector of selectors) {
        for (const button of document.querySelectorAll(selector)) {
          if (visible(button) && !button.disabled) {
            button.click();
            return true;
          }
        }
      }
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
      return false;
    };

    const notice = (rule) => {
      if (!document.documentElement) return;
      let node = document.getElementById(NOTICE_ID);
      if (!node) {
        node = document.createElement('div');
        node.id = NOTICE_ID;
        node.setAttribute('role', 'status');
        const set = (name, value) => node.style.setProperty(name, value, 'important');
        set('position', 'fixed');
        set('top', '24px');
        set('left', '50%');
        set('transform', 'translate(-50%, 0)');
        set('z-index', '2147483647');
        set('padding', '10px 18px');
        set('border-radius', '999px');
        set('background', 'rgba(24, 24, 27, 0.92)');
        set('color', '#ffffff');
        set('font', '500 14px/1.2 system-ui, -apple-system, sans-serif');
        set('pointer-events', 'none');
      }
      document.documentElement.appendChild(node);
      node.textContent = current.notice + ' · ' + rule;
      clearTimeout(node.__octoTimer);
      node.__octoTimer = setTimeout(() => node.remove(), 1200);
    };

    const collectText = (root, limit = 3200) => {
      if (!root) return '';
      const parts = [];
      let len = 0;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node && len < limit) {
        const parentTag = node.parentElement?.tagName;
        if (parentTag !== 'SCRIPT' && parentTag !== 'STYLE' && parentTag !== 'NOSCRIPT') {
          const chunk = (node.nodeValue || '').trim();
          if (chunk) {
            parts.push(chunk);
            len += chunk.length + 1;
          }
        }
        node = walker.nextNode();
      }
      return parts.join(' ');
    };

    let scrollingUntil = 0;
    let settleTimer = null;
    const onSwipe = () => {
      scrollingUntil = Date.now() + 420;
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = null;
        tick();
      }, 600);
    };

    const tick = () => {
      if (!running || !current.enabled || document.visibilityState === 'hidden') return;
      if (Date.now() < Math.max(scrollingUntil, Number(window.__octoSwipeUntil) || 0)) return;
      const now = Date.now();
      if (now - lastAt < 1200) return;

      const active = activeItem();
      if (!active || !active.item) return;
      const { item, video } = active;
      const rawText = collectText(item);
      const dur = readDuration(item, video);
      const sig = rawText.slice(0, 200) + '|' + (dur > 0 ? Math.round(dur) : 'na');
      if (tried.get(item) === sig) return;
      const rule = matches(item, video, rawText);
      if (!rule) return;

      lastAt = now;
      tried.set(item, sig);
      item.setAttribute('${MARK}', '');
      advance();
      notice(rule);
    };

    function start() {
      running = true;
      window.addEventListener('scroll', onSwipe, { passive: true, capture: true });
      window.addEventListener('wheel', onSwipe, { passive: true, capture: true });
      if (timer) clearInterval(timer);
      timer = setInterval(tick, 1500);
      tick();
    }

    function stop() {
      running = false;
      window.removeEventListener('scroll', onSwipe, { capture: true });
      window.removeEventListener('wheel', onSwipe, { capture: true });
      if (timer) clearInterval(timer);
      timer = null;
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = null;
      const node = document.getElementById(NOTICE_ID);
      if (node) node.remove();
      document.querySelectorAll('[${MARK}]').forEach((el) => el.removeAttribute('${MARK}'));
      delete window.__octoFilters;
    }

    window.__octoFilters = {
      start,
      stop,
      tick,
      update(configuration) {
        current = { ...current, ...configuration };
        lastAt = 0;
        if (!current.enabled) stop();
        else tick();
      },
    };
    start();
    return 1;
  })()`;
}

const CLEANUP_SCRIPT = `(() => {
  if (window.__octoFilters) window.__octoFilters.stop();
  document.querySelectorAll('[${MARK}]').forEach((el) => el.removeAttribute('${MARK}'));
})()`;

function apply() {
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const settings = readSettings();
  evalInPage(wc, [settings.enabled ? pageScript(pageConfig(settings)) : CLEANUP_SCRIPT]);
}

function parser(text, prefix = '') {
  return String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (prefix ? line.replace(new RegExp(`^${prefix}`), '') : line).trim())
    .filter(Boolean)
    .slice(0, MAX_ITEMS);
}

/** Списки и опции типов контента сохраняются частично или целиком без затирания соседних полей. */
function setLists(payload = {}) {
  const prev = readSettings();
  const next = { ...prev };
  if ('keywords' in payload) next.keywords = parser(payload.keywords);
  if ('hashtags' in payload) next.hashtags = parser(payload.hashtags, '#');
  if ('authors' in payload) next.authors = parser(payload.authors, '@');
  let enableForTypeRule = false;
  if ('hideLive' in payload) {
    next.hideLive = payload.hideLive === true;
    if (next.hideLive) enableForTypeRule = true;
  }
  if ('hidePhoto' in payload) {
    next.hidePhoto = payload.hidePhoto === true;
    if (next.hidePhoto) enableForTypeRule = true;
  }
  if ('minDuration' in payload) {
    next.minDuration = cleanDuration(payload.minDuration);
    if (next.minDuration > 0) enableForTypeRule = true;
  }
  if ('maxDuration' in payload) {
    next.maxDuration = cleanDuration(payload.maxDuration);
    if (next.maxDuration > 0) enableForTypeRule = true;
  }
  // Отдельные переключатели типов/длительности должны работать сразу, даже
  // если общий тумблер фильтров ещё не был включён вручную.
  if (enableForTypeRule) next.enabled = true;
  writeState({ filters: next });
  syncState();
  logger.info('filters', 'update', {
    keywords: ctx.filters.keywords.length,
    hashtags: ctx.filters.hashtags.length,
    authors: ctx.filters.authors.length,
    hideLive: ctx.filters.hideLive,
    hidePhoto: ctx.filters.hidePhoto,
    minDuration: ctx.filters.minDuration,
    maxDuration: ctx.filters.maxDuration,
  });
  apply();
  pushState();
}

function setEnabled(value) {
  save({ enabled: Boolean(value) });
  apply();
  pushState();
  const filters = ctx.filters;
  const total =
    filters.keywords.length +
    filters.hashtags.length +
    filters.authors.length +
    (filters.hideLive ? 1 : 0) +
    (filters.hidePhoto ? 1 : 0) +
    (filters.minDuration > 0 ? 1 : 0) +
    (filters.maxDuration > 0 ? 1 : 0);
  logger.info('filters', 'toggle', { enabled: filters.enabled, rules: total });
  toast(
    filters.enabled
      ? total
        ? `Фильтры включены: правил ${total}`
        : 'Фильтры включены, но правил пока нет'
      : 'Фильтры выключены',
  );
  return ctx.filters.enabled;
}

function toggle() {
  return setEnabled(!readSettings().enabled);
}

syncState();

module.exports = { sync: syncState, apply, setEnabled, toggle, setLists, cleanDuration };
