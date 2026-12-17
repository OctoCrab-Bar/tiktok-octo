'use strict';

/**
 * Извлечение и форматирование даты публикации ролика TikTok.
 *
 * В ленте рекомендаций TikTok часто не выводит дату в DOM, но её можно
 * получить локально без сетевых запросов: из `createTime` в состоянии карточки
 * или из старших 32 бит 64-битного Snowflake ID видео (`BigInt(id) >> 32n`).
 */

const MIN_TIMESTAMP_SEC = 1451606400; // 2016-01-01T00:00:00Z
const DATE_CLASS = 'octo-video-date';
const DATE_MARK = 'data-octo-video-date';
const DATE_TS_ATTR = 'data-octo-video-ts';
const DATE_LOCALE_ATTR = 'data-octo-video-locale';

function maxTimestampSec(nowMs = Date.now()) {
  return Math.floor(nowMs / 1000) + 86400;
}

function timestampFromSnowflake(raw, nowMs = Date.now()) {
  if (raw === null || raw === undefined) return 0;
  const text = String(raw).trim();
  if (!/^\d{18,20}$/.test(text)) return 0;
  try {
    const sec = Number(BigInt(text) >> 32n);
    if (!Number.isFinite(sec)) return 0;
    if (sec < MIN_TIMESTAMP_SEC || sec > maxTimestampSec(nowMs)) return 0;
    return sec;
  } catch {
    return 0;
  }
}

function normalizeUnixSeconds(raw, nowMs = Date.now()) {
  if (raw === null || raw === undefined || raw === '') return 0;
  if (typeof raw === 'boolean') return 0;
  let num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (num > 1e12) num = Math.floor(num / 1000);
  else num = Math.floor(num);
  if (num < MIN_TIMESTAMP_SEC || num > maxTimestampSec(nowMs)) return 0;
  return num;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function fallbackIsoDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatFeedDate(timestampSec, locale = 'ru', nowMs = Date.now()) {
  const ts = normalizeUnixSeconds(timestampSec, nowMs);
  if (!ts) return '';
  const date = new Date(ts * 1000);
  const now = new Date(nowMs);
  const diffSec = Math.max(0, Math.floor((nowMs - ts * 1000) / 1000));
  const loc = typeof locale === 'string' && locale ? locale : 'ru';

  try {
    if (diffSec < 7 * 86400 && typeof Intl !== 'undefined' && Intl.RelativeTimeFormat) {
      const rtf = new Intl.RelativeTimeFormat(loc, { numeric: 'auto', style: 'short' });
      if (diffSec < 5) return rtf.format(0, 'second');
      if (diffSec < 60) return rtf.format(-diffSec, 'second');
      if (diffSec < 3600) return rtf.format(-Math.floor(diffSec / 60), 'minute');
      if (diffSec < 86400) return rtf.format(-Math.floor(diffSec / 3600), 'hour');
      return rtf.format(-Math.floor(diffSec / 86400), 'day');
    }
    if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
      if (date.getFullYear() === now.getFullYear()) {
        return new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short' }).format(date);
      }
      return new Intl.DateTimeFormat(loc, {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(date);
    }
  } catch {
    /* фолбэк при некорректной локали */
  }
  return fallbackIsoDate(date);
}

function formatFullDate(timestampSec, locale = 'ru') {
  const ts = normalizeUnixSeconds(timestampSec);
  if (!ts) return '';
  const date = new Date(ts * 1000);
  const loc = typeof locale === 'string' && locale ? locale : 'ru';
  try {
    if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
      return new Intl.DateTimeFormat(loc, {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(date);
    }
  } catch {
    /* фолбэк при некорректной локали */
  }
  return `${fallbackIsoDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Самодостаточная функция для внедрения в контекст страницы (без замыканий Node).
 * Ищет Unix-время публикации ролика в карточке или на странице.
 */
const EXTRACT_TIMESTAMP_FN_SRC = `function (scope, allowLocationFallback, extraNode) {
  const MIN_SEC = ${MIN_TIMESTAMP_SEC};
  const maxSec = Math.floor(Date.now() / 1000) + 86400;
  const win = typeof window !== 'undefined' ? window : null;

  const normSec = (raw) => {
    if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return 0;
    let num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return 0;
    num = num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
    return num >= MIN_SEC && num <= maxSec ? num : 0;
  };

  const fromSnowflake = (raw) => {
    if (raw === null || raw === undefined) return 0;
    const text = String(raw).trim();
    if (!/^\\d{18,20}$/.test(text)) return 0;
    try {
      const sec = Number(BigInt(text) >> 32n);
      return Number.isFinite(sec) && sec >= MIN_SEC && sec <= maxSec ? sec : 0;
    } catch {
      return 0;
    }
  };

  // 1. Быстрые DOM-проверки до обхода React Fiber.
  const domRoots = [];
  if (extraNode) domRoots.push(extraNode);
  if (scope && scope !== extraNode) domRoots.push(scope);

  for (const root of domRoots) {
    if (!root) continue;
    const xgDirect = [];
    if (root.id && root.id.includes('xgwrapper')) xgDirect.push(root);
    if (root.closest) {
      const upXg = root.closest('[id*="xgwrapper"]');
      if (upXg && !xgDirect.includes(upXg)) xgDirect.push(upXg);
    }
    if (root.querySelectorAll) {
      root.querySelectorAll('[id*="xgwrapper"]').forEach((n) => {
        if (!xgDirect.includes(n)) xgDirect.push(n);
      });
    }
    for (const node of xgDirect) {
      const m = /(\\d{18,20})/.exec(node.id || '');
      if (m) {
        const ts = fromSnowflake(m[1]);
        if (ts) return ts;
      }
    }

    const attrNodes = [root];
    if (root.querySelectorAll) {
      root
        .querySelectorAll('[data-video-id], [data-item-id], [data-aweme-id], [data-xgplayerid]')
        .forEach((n) => attrNodes.push(n));
    }
    for (const node of attrNodes) {
      if (!node.getAttribute) continue;
      for (const attr of ['data-video-id', 'data-item-id', 'data-aweme-id', 'data-xgplayerid']) {
        const ts = fromSnowflake(node.getAttribute(attr));
        if (ts) return ts;
      }
    }

    const idNodes = [root];
    if (root.querySelectorAll) {
      root.querySelectorAll('video, [id*="video"]').forEach((n) => idNodes.push(n));
    }
    for (const node of idNodes) {
      const id = typeof node.id === 'string' ? node.id : '';
      if (!id || /user|avatar|profile/i.test(id)) continue;
      const m = /(?:^|[-_:])(\\d{18,20})(?:$|[-_:])/.exec(id);
      if (m) {
        const ts = fromSnowflake(m[1]);
        if (ts) return ts;
      }
    }

    const videoNodes = [];
    if (root.tagName === 'VIDEO') videoNodes.push(root);
    if (root.querySelectorAll) {
      root.querySelectorAll('video').forEach((n) => {
        if (!videoNodes.includes(n)) videoNodes.push(n);
      });
    }
    for (const vid of videoNodes) {
      for (const rawUrl of [vid.currentSrc, vid.src]) {
        if (!rawUrl || rawUrl.startsWith('blob:') || rawUrl.startsWith('data:')) continue;
        try {
          const parsed = new URL(rawUrl, typeof location !== 'undefined' ? location.href : 'https://www.tiktok.com/');
          for (const param of ['item_id', 'aweme_id', 'group_id']) {
            const ts = fromSnowflake(parsed.searchParams.get(param));
            if (ts) return ts;
          }
        } catch {}
      }
    }

    if (root.querySelectorAll) {
      const links = root.querySelectorAll('a[href*="/video/"], a[href*="/photo/"], a[href*="item_id="]');
      for (const link of links) {
        const href = link.getAttribute('href') || '';
        const m = /\\/(?:video|photo)\\/(\\d{18,20})|[?&]item_id=(\\d{18,20})/.exec(href);
        if (m) {
          const ts = fromSnowflake(m[1] || m[2]);
          if (ts) return ts;
        }
      }
    }
  }

  if (extraNode && extraNode.nodeType === 1) {
    let up = extraNode;
    for (let step = 0; step < 8 && up && up.nodeType === 1; step += 1) {
      if (typeof up.id === 'string' && up.id && !/user|avatar|profile/i.test(up.id)) {
        const m = /(?:^|[-_:])(\\d{18,20})(?:$|[-_:])/.exec(up.id);
        if (m) {
          const ts = fromSnowflake(m[1]);
          if (ts) return ts;
        }
      }
      if (up.attributes) {
        for (let i = 0; i < up.attributes.length; i += 1) {
          const attr = up.attributes[i];
          if (!attr || !attr.name || !attr.name.startsWith('data-')) continue;
          if (/user|author|uid|sec|web|session|trace|log/i.test(attr.name)) continue;
          const ts = fromSnowflake(attr.value);
          if (ts) return ts;
        }
      }
      up = up.parentElement;
    }
  }

  // 2. Бюджетный обход React 18 Fiber (props, useContext dependencies, hooks, class state).
  const SKIP_KEYS = new Set([
    'author',
    'authorInfo',
    'authorStats',
    'user',
    'userInfo',
    'creator',
    'music',
    'musicInfo',
    'sound',
    'sticker',
    'stickers',
    'stickersOnItem',
    'challenges',
    'textExtra',
    'comments',
    'commentList',
    'reply',
    'children',
    'ref',
    'style',
  ]);
  const PRIORITY_KEYS = [
    'item',
    'itemStruct',
    'itemInfo',
    'videoData',
    'currentItem',
    'activeItem',
    'feedItem',
    'aweme',
    'awemeInfo',
    'awemeDetail',
    'videoInfo',
    'videoItem',
    'detail',
    'data',
    'value',
    'post',
    'media',
    'video',
    'curItem',
    'currentVideo',
    'activeVideo',
    'cardData',
    'meta',
    'metadata',
    'info',
    'state',
    'context',
    'ctx',
    'feedData',
    'playerData',
    'playInfo',
    'model',
  ];
  const PRIORITY_SET = new Set(PRIORITY_KEYS);
  const LIST_KEYS = ['itemList', 'items', 'awemeList', 'videoList', 'feedList'];
  const INDEX_KEYS = [
    'activeIndex',
    'currentIndex',
    'playIndex',
    'focusIndex',
    'selectedIndex',
    'index',
    'curIndex',
  ];
  const SPECIAL_SKIP = new Set([...SKIP_KEYS, ...PRIORITY_SET, ...LIST_KEYS, ...INDEX_KEYS]);
  const VIDEO_ITEM_HINTS = [
    'video',
    'author',
    'desc',
    'stats',
    'statsV2',
    'music',
    'duetEnabled',
    'stitchEnabled',
    'imagePost',
    'awemeType',
    'aweme_type',
    'itemCommentStatus',
    'playAddr',
    'downloadAddr',
  ];

  let budget = 160;
  const inspectObject = (obj, depth, seen) => {
    if (!obj || typeof obj !== 'object') return 0;
    try {
      if (
        Array.isArray(obj) ||
        obj.nodeType ||
        obj.$$typeof ||
        (win && obj === win) ||
        typeof obj === 'function'
      ) {
        return 0;
      }
      if (seen.has(obj)) return 0;
      if (budget <= 0) return 0;
      budget -= 1;
      seen.add(obj);

      if (
        obj.isLive === true ||
        (obj.roomId && !obj.video && !obj.createTime && !obj.create_time)
      ) {
        return 0;
      }
      if (obj.cid && obj.text && !obj.video) return 0;
      if (
        (obj.uniqueId || obj.secUid || obj.avatarThumb || obj.playUrl) &&
        !obj.video &&
        !obj.aweme_id &&
        !obj.awemeId &&
        !obj.itemId &&
        !obj.createTime &&
        !obj.create_time
      ) {
        return 0;
      }

      if (!(obj.secUid && !obj.video && !obj.aweme_id && !obj.awemeId)) {
        for (const tsKey of [
          'createTime',
          'create_time',
          'publishTime',
          'publish_time',
          'createTimestamp',
        ]) {
          const ct = normSec(obj[tsKey]);
          if (ct) return ct;
        }
      }

      for (const idKey of [
        'videoId',
        'video_id',
        'awemeId',
        'aweme_id',
        'itemId',
        'item_id',
        'groupId',
        'group_id',
        'activeItemId',
        'currentItemId',
        'playingItemId',
      ]) {
        const sf = fromSnowflake(obj[idKey]);
        if (sf) return sf;
      }

      if (obj.id !== undefined && VIDEO_ITEM_HINTS.some((hint) => obj[hint] !== undefined)) {
        const sf = fromSnowflake(obj.id);
        if (sf) return sf;
      }

      if (depth >= 2 || budget <= 0) return 0;

      // O(1) поиск активного ролика в списке по индексу без перебора массива.
      let listArr = null;
      for (const lKey of LIST_KEYS) {
        const val = obj[lKey];
        if (Array.isArray(val) && val.length > 0) {
          listArr = val;
          break;
        }
      }
      if (listArr) {
        for (const iKey of INDEX_KEYS) {
          const idx = obj[iKey];
          if (Number.isInteger(idx) && idx >= 0 && idx < listArr.length) {
            const ts = inspectObject(listArr[idx], depth + 1, seen);
            if (ts) return ts;
            break;
          }
        }
      }

      for (const pKey of PRIORITY_KEYS) {
        if (budget <= 0) break;
        let child = null;
        try {
          child = obj[pKey];
        } catch {
          child = null;
        }
        if (child && typeof child === 'object') {
          const ts = inspectObject(child, depth + 1, seen);
          if (ts) return ts;
        }
      }

      if (depth === 0 && budget > 0) {
        let keys = [];
        try {
          keys = Object.keys(obj);
        } catch {
          keys = [];
        }
        let extraChecked = 0;
        for (const key of keys) {
          if (extraChecked >= 10 || budget <= 0) break;
          if (SPECIAL_SKIP.has(key) || key.startsWith('_') || key.startsWith('$')) continue;
          extraChecked += 1;
          let child = null;
          try {
            child = obj[key];
          } catch {
            child = null;
          }
          if (child && typeof child === 'object') {
            const ts = inspectObject(child, 1, seen);
            if (ts) return ts;
          }
        }
      }
    } catch {
      return 0;
    }

    return 0;
  };

  const hasReactKey = (el) => {
    if (!el) return false;
    try {
      const ks = Object.keys(el);
      for (const k of ks) {
        if (
          k.startsWith('__reactFiber$') ||
          k.startsWith('__reactProps$') ||
          k.startsWith('__reactInternalInstance$')
        ) {
          return true;
        }
      }
    } catch {}
    return false;
  };

  const findReactHost = (el, maxUp) => {
    let cur = el;
    for (let i = 0; i <= maxUp && cur; i += 1) {
      if (hasReactKey(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  };

  const walkNodeFiber = (node, seen, visitedFibers) => {
    if (budget <= 0 || !node) return 0;
    let keys = [];
    try {
      keys = Object.keys(node);
    } catch {
      keys = [];
    }
    for (const key of keys) {
      if (budget <= 0) break;
      if (key.startsWith('__reactProps$')) {
        let props = null;
        try {
          props = node[key];
        } catch {
          props = null;
        }
        const ts = inspectObject(props, 0, seen);
        if (ts) return ts;
      } else if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
        let fiber = null;
        try {
          fiber = node[key];
        } catch {
          fiber = null;
        }
        for (let step = 0; step < 45 && fiber && budget > 0 && !visitedFibers.has(fiber); step += 1) {
          visitedFibers.add(fiber);
          const tsProps = inspectObject(fiber.memoizedProps, 0, seen);
          if (tsProps) return tsProps;

          if (fiber.pendingProps && fiber.pendingProps !== fiber.memoizedProps) {
            const tsPending = inspectObject(fiber.pendingProps, 0, seen);
            if (tsPending) return tsPending;
          }

          let dep = null;
          try {
            dep = fiber.dependencies && fiber.dependencies.firstContext;
          } catch {
            dep = null;
          }
          for (let c = 0; c < 8 && dep && typeof dep === 'object' && budget > 0; c += 1) {
            try {
              const ctxObj = dep.context;
              if (ctxObj && typeof ctxObj === 'object' && '_currentValue' in ctxObj) {
                const tsCtx = inspectObject(ctxObj._currentValue, 0, seen);
                if (tsCtx) return tsCtx;
              }
              dep = dep.next;
            } catch {
              break;
            }
          }

          let hook = null;
          try {
            hook = fiber.memoizedState;
          } catch {
            hook = null;
          }
          for (let h = 0; h < 10 && hook && typeof hook === 'object' && budget > 0; h += 1) {
            try {
              const hookVal = hook.memoizedState;
              if (hookVal && typeof hookVal === 'object') {
                let tsHook = 0;
                if (Array.isArray(hookVal)) {
                  if (hookVal.length === 2 && hookVal[0] && typeof hookVal[0] === 'object') {
                    tsHook = inspectObject(hookVal[0], 0, seen);
                  }
                } else {
                  tsHook = inspectObject(hookVal, 0, seen);
                  if (!tsHook && hookVal.current) tsHook = inspectObject(hookVal.current, 0, seen);
                  if (!tsHook && hookVal.value) tsHook = inspectObject(hookVal.value, 0, seen);
                }
                if (tsHook) return tsHook;
              }
              hook = hook.next;
            } catch {
              break;
            }
          }

          try {
            const stNode = fiber.stateNode;
            if (stNode && typeof stNode === 'object' && !stNode.nodeType) {
              const tsClass =
                inspectObject(stNode.props, 0, seen) || inspectObject(stNode.state, 0, seen);
              if (tsClass) return tsClass;
            }
          } catch {}

          fiber = fiber.return;
        }
      }
    }
    return 0;
  };

  const seenObjects = new Set();
  const visitedFibers = new Set();
  const probes = [];
  const addProbe = (n) => {
    if (n && !probes.includes(n)) probes.push(n);
  };

  const videoProbe =
    extraNode && extraNode.tagName === 'VIDEO'
      ? extraNode
      : scope && scope.querySelector
        ? scope.querySelector('video')
        : null;
  addProbe(findReactHost(videoProbe, 6));

  if (scope && scope.querySelector) {
    addProbe(
      findReactHost(
        scope.querySelector(
          '[data-e2e="like-icon"], [data-e2e="comment-icon"], [data-e2e="share-icon"], [data-e2e="browse-like-icon"]',
        ),
        4,
      ),
    );
  }
  addProbe(findReactHost(extraNode, 4));
  if (scope && scope.querySelector) {
    addProbe(
      findReactHost(
        scope.querySelector(
          '[data-e2e="cinema-creator-identity"], [data-e2e="video-author-uniqueid"], [data-e2e="browse-username"]',
        ),
        4,
      ),
    );
    addProbe(
      findReactHost(
        scope.querySelector('[data-e2e="anchoring-description-layer"], [data-e2e="video-desc"]'),
        4,
      ),
    );
  }
  addProbe(findReactHost(scope, 2));

  for (const node of probes) {
    if (budget <= 0) break;
    const ts = walkNodeFiber(node, seenObjects, visitedFibers);
    if (ts) return ts;
  }

  // 3. URL страницы, SSR-состояние и последние записи ресурсов.
  if (allowLocationFallback) {
    const pathMatch =
      typeof location !== 'undefined'
        ? /\\/(?:video|photo)\\/(\\d{18,20})/.exec(location.pathname || '')
        : null;
    const urlId = pathMatch ? pathMatch[1] : '';
    const rehydration =
      win &&
      win.__UNIVERSAL_DATA_FOR_REHYDRATION__ &&
      win.__UNIVERSAL_DATA_FOR_REHYDRATION__.__DEFAULT_SCOPE__ &&
      win.__UNIVERSAL_DATA_FOR_REHYDRATION__.__DEFAULT_SCOPE__['webapp.video-detail'];
    const struct = rehydration && rehydration.itemInfo && rehydration.itemInfo.itemStruct;
    if (struct) {
      const ts = normSec(struct.createTime);
      if (ts) return ts;
    }
    if (urlId) {
      const sigiItem =
        win && win.SIGI_STATE && win.SIGI_STATE.ItemModule && win.SIGI_STATE.ItemModule[urlId];
      if (sigiItem) {
        const ts = normSec(sigiItem.createTime);
        if (ts) return ts;
      }
      const ts = fromSnowflake(urlId);
      if (ts) return ts;
    }

    try {
      if (typeof performance !== 'undefined' && performance.getEntriesByType) {
        const entries = performance.getEntriesByType('resource');
        const stop = Math.max(0, entries.length - 30);
        for (let i = entries.length - 1; i >= stop; i -= 1) {
          const name = entries[i] && entries[i].name;
          if (!name) continue;
          const m = /[?&](?:item_id|itemId|aweme_id)=(\\d{18,20})/.exec(name);
          if (m) {
            const ts = fromSnowflake(m[1]);
            if (ts) return ts;
          }
        }
      }
    } catch {}
  }

  return 0;
}`;

const FEED_DATE_CSS = `
  span.${DATE_CLASS}[${DATE_MARK}] {
    display: inline-flex !important;
    align-items: center !important;
    flex: 0 0 auto !important;
    vertical-align: baseline !important;
    margin-inline-start: 6px !important;
    font-size: clamp(11px, 0.86em, 14px) !important;
    font-weight: 400 !important;
    line-height: 1.2 !important;
    color: var(--octo-video-date-color, inherit) !important;
    opacity: 0.72 !important;
    white-space: nowrap !important;
    unicode-bidi: isolate !important;
    pointer-events: auto !important;
    cursor: default !important;
    user-select: text !important;
    -webkit-user-select: text !important;
    text-decoration: none !important;
    text-shadow: inherit !important;
  }
  span.${DATE_CLASS}[${DATE_MARK}]::before {
    content: '\\00b7' !important;
    margin-inline-end: 6px !important;
    opacity: 0.85 !important;
  }
`;

function feedDateScript(locale = 'ru') {
  const safeLocale = typeof locale === 'string' && locale ? locale : 'ru';
  return `(() => {
    const CLS = '${DATE_CLASS}';
    const MARK = '${DATE_MARK}';
    const TS_ATTR = '${DATE_TS_ATTR}';
    const LOCALE_ATTR = '${DATE_LOCALE_ATTR}';
    let currentLocale = ${JSON.stringify(safeLocale)};

    if (window.__octoVideoDate) {
      window.__octoVideoDate.update(currentLocale);
      return 0;
    }

    const extractTimestamp = (${EXTRACT_TIMESTAMP_FN_SRC});

    const isChatOrStudioRoute = () =>
      /^\\/(?:messages|inbox|business-suite|tiktokstudio|creator-center)(?:\\/|$)/i.test(
        location.pathname,
      ) || /(^|\\.)business\\.tiktok\\.com$/i.test(location.hostname);

    const CARD_SELECTOR =
      '[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [data-e2e="browse-video"], article, [class*="DivItemContainerV2"], [class*="DivVideoDetailContainer"]';
    const AUTHOR_PRIMARY_SELECTOR =
      '[data-e2e="video-author-uniqueid"], [data-e2e="video-author-nickname"], [data-e2e="feed-author-uniqueid"], [data-e2e="author-unique-id"], [data-e2e="video-creator-uniqueid"], [data-e2e="browse-username"], [data-e2e="cinema-creator-identity"]';
    const LIVE_SELECTOR =
      '[data-e2e="live-card"], .live-room-container, [data-e2e="live-room-content"]';
    const PRIMARY_EXCLUDED = 'nav, [data-e2e="nav-profile"], [data-e2e*="comment"], [class*="Comment"]';
    const LINK_EXCLUDED =
      'nav, [data-e2e="nav-profile"], [data-e2e*="comment"], [class*="Comment"], [data-e2e="video-desc"], [data-e2e="browse-video-desc"]';

    const pad2 = (value) => String(value).padStart(2, '0');
    const fallbackIsoDate = (date) =>
      date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());

    const rtfCache = new Map();
    const dtfShortCache = new Map();
    const dtfYearCache = new Map();
    const dtfFullCache = new Map();

    const getCachedFormatter = (cache, key, factory) => {
      let fmt = cache.get(key);
      if (!fmt) {
        fmt = factory();
        cache.set(key, fmt);
      }
      return fmt;
    };

    const formatFeedDate = (ts, loc) => {
      const nowMs = Date.now();
      const date = new Date(ts * 1000);
      const now = new Date(nowMs);
      const diffSec = Math.max(0, Math.floor((nowMs - ts * 1000) / 1000));
      try {
        if (diffSec < 7 * 86400 && typeof Intl !== 'undefined' && Intl.RelativeTimeFormat) {
          const rtf = getCachedFormatter(
            rtfCache,
            loc,
            () => new Intl.RelativeTimeFormat(loc, { numeric: 'auto', style: 'short' }),
          );
          if (diffSec < 5) return rtf.format(0, 'second');
          if (diffSec < 60) return rtf.format(-diffSec, 'second');
          if (diffSec < 3600) return rtf.format(-Math.floor(diffSec / 60), 'minute');
          if (diffSec < 86400) return rtf.format(-Math.floor(diffSec / 3600), 'hour');
          return rtf.format(-Math.floor(diffSec / 86400), 'day');
        }
        if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
          if (date.getFullYear() === now.getFullYear()) {
            return getCachedFormatter(
              dtfShortCache,
              loc,
              () => new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short' }),
            ).format(date);
          }
          return getCachedFormatter(
            dtfYearCache,
            loc,
            () =>
              new Intl.DateTimeFormat(loc, {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
              }),
          ).format(date);
        }
      } catch {}
      return fallbackIsoDate(date);
    };

    const formatFullDate = (ts, loc) => {
      const date = new Date(ts * 1000);
      try {
        if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
          return getCachedFormatter(
            dtfFullCache,
            loc,
            () =>
              new Intl.DateTimeFormat(loc, {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              }),
          ).format(date);
        }
      } catch {}
      return fallbackIsoDate(date) + ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes());
    };

    const hasNativeDate = (card) => {
      const nativeNodes = card.querySelectorAll(
        '[data-e2e="browse-video-date"], [data-e2e*="publish-date"]',
      );
      for (const node of nativeNodes) {
        if (node.matches('.' + CLS) || node.closest('[data-e2e*="comment"], [class*="Comment"]')) {
          continue;
        }
        if ((node.textContent || '').trim()) return true;
      }
      const nicknames = card.querySelectorAll('[data-e2e="browser-nickname"]');
      for (const nick of nicknames) {
        if (nick.closest('[data-e2e*="comment"], [class*="Comment"]')) continue;
        const clone = nick.cloneNode(true);
        clone.querySelectorAll('.' + CLS).forEach((el) => el.remove());
        if (/·[^·]*\\d/.test(clone.textContent || '')) return true;
      }
      return false;
    };

    const collectTextSkippingDates = (node, parts) => {
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) {
          parts.push(child.nodeValue || '');
        } else if (child.nodeType === 1 && !child.classList?.contains(CLS)) {
          collectTextSkippingDates(child, parts);
        }
      }
    };

    const textWithoutDate = (el) => {
      if (!el) return '';
      if (!el.querySelector('.' + CLS)) return (el.textContent || '').trim();
      const parts = [];
      collectTextSkippingDates(el, parts);
      return parts.join('').trim();
    };

    const isElementVisible = (el) => {
      if (!el || !el.isConnected) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const st = getComputedStyle(el);
      return st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0';
    };

    const pickCleanTextWrapper = (el, expectedText) => {
      const candidates = el.querySelectorAll('a, span, p, h1, h2, h3, h4, div');
      for (const child of candidates) {
        if (child.querySelector('img, video, canvas, button, [role="button"]')) continue;
        if (textWithoutDate(child) === expectedText) return child;
      }
      return el;
    };

    const findFollowButton = (scope) => {
      const direct = scope.querySelectorAll(
        'button[data-e2e*="follow"]:not([data-e2e^="nav-"]), [class*="FollowButton"], [class*="StyledFollow"]',
      );
      for (const btn of direct) {
        if (btn.closest('nav, [data-e2e*="comment"], [class*="Comment"], [role="dialog"], [aria-modal="true"]')) {
          continue;
        }
        if (isElementVisible(btn)) return btn;
      }
      const allButtons = scope.querySelectorAll('button, [role="button"]');
      for (const btn of allButtons) {
        if (btn.closest('nav, [data-e2e*="comment"], [class*="Comment"], [role="dialog"], [aria-modal="true"]')) {
          continue;
        }
        if (!isElementVisible(btn)) continue;
        const txt = (btn.textContent || '').trim();
        if (/^(?:подписаться|вы подписаны|follow|following)$/i.test(txt)) return btn;
      }
      return null;
    };

    const refineAuthorAnchor = (el) => {
      if (!el) return null;
      if (!el.querySelector('button, [role="button"], img, video, canvas')) return el;

      const innerPrimary = el.querySelectorAll(
        '[data-e2e="video-author-uniqueid"], [data-e2e="video-author-nickname"], [data-e2e="browse-username"]',
      );
      for (const node of innerPrimary) {
        if (node.querySelector('button, [role="button"]')) continue;
        const txt = textWithoutDate(node);
        if (txt && txt.length <= 64) return node;
      }

      const innerLinks = el.querySelectorAll('a[href*="/@"]');
      for (const link of innerLinks) {
        if (link.querySelector('button, [role="button"]')) continue;
        const txt = textWithoutDate(link);
        if (txt && txt.length <= 64) return link;
      }

      const innerTextNodes = el.querySelectorAll('a, span, p, h1, h2, h3, h4, div');
      for (const node of innerTextNodes) {
        if (node.querySelector('img, video, canvas, button, [role="button"]')) continue;
        if (!isElementVisible(node)) continue;
        const txt = textWithoutDate(node);
        if (txt && txt.length <= 64 && !/^[·•|,\\s]+$/.test(txt)) return node;
      }

      return el;
    };

    const findAuthorElement = (card) => {
      const primary = card.querySelectorAll(AUTHOR_PRIMARY_SELECTOR);
      for (const el of primary) {
        if (el.closest(PRIMARY_EXCLUDED)) continue;
        if (textWithoutDate(el)) return refineAuthorAnchor(el);
      }

      const links = card.querySelectorAll('a[href^="/@"], a[href*="tiktok.com/@"]');
      for (const link of links) {
        if (link.closest(LINK_EXCLUDED)) continue;
        const text = textWithoutDate(link);
        if (!text || text.length > 64) continue;
        return refineAuthorAnchor(link);
      }

      const fallback = card.querySelectorAll('[data-e2e*="creator"], [data-e2e*="author"]');
      for (const el of fallback) {
        if (el.closest(LINK_EXCLUDED)) continue;
        if (
          el.matches(
            '[data-e2e*="avatar"], [data-e2e*="follow"], [data-e2e*="desc"], [data-e2e*="comment"], [data-e2e*="count"], [data-e2e*="stats"], button, [role="button"]',
          ) ||
          el.closest('button, [role="button"]')
        ) {
          continue;
        }
        if (el.querySelector('img, video, canvas') && !el.querySelector('span, p, h3, h4')) {
          continue;
        }
        const text = textWithoutDate(el);
        if (text && text.length <= 64) return refineAuthorAnchor(el);
      }

      const followBtn = findFollowButton(card);
      if (followBtn) {
        let row = followBtn.parentElement;
        for (let up = 0; up < 2 && row && card.contains(row) && row !== card; up += 1) {
          const rowRect = row.getBoundingClientRect();
          if (rowRect.height > 64) break;
          for (const child of row.children) {
            if (child === followBtn || child.contains(followBtn)) break;
            if (child.matches('button, [role="button"]') || child.querySelector('button, [role="button"]')) {
              continue;
            }
            if (!isElementVisible(child)) continue;
            const text = textWithoutDate(child);
            if (!text || text.length > 64 || /^[·•|,\\s]+$/.test(text)) continue;
            if (!child.querySelector('img, video, canvas')) return refineAuthorAnchor(child);
            const wrapper = pickCleanTextWrapper(child, text);
            if (!wrapper.querySelector('img, video, canvas')) return refineAuthorAnchor(wrapper);
          }
          row = row.parentElement;
        }
      }
      return null;
    };

    const findCinemaStage = (video) => {
      let cur = video ? video.parentElement : null;
      for (let depth = 0; depth < 24 && cur && cur !== document.documentElement; depth += 1) {
        if (cur.matches('nav, header, aside')) break;
        const authorEl = findAuthorElement(cur);
        if (authorEl && isElementVisible(authorEl)) {
          return { stage: cur, authorEl };
        }
        cur = cur.parentElement;
      }
      return null;
    };

    const pickActiveVideo = () => {
      let best = null;
      let bestScore = -1;
      const vids = document.getElementsByTagName('video');
      for (let i = 0; i < vids.length; i += 1) {
        const video = vids[i];
        if (!video.isConnected) continue;
        const rect = video.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const isVisNode = (el) => {
          if (typeof el.checkVisibility === 'function') {
            try {
              if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
                return false;
              }
            } catch {
              /* fallback */
            }
          }
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden') return false;
          const op = parseFloat(st.opacity);
          return Number.isNaN(op) || op > 0.01;
        };
        let shown = isVisNode(video);
        if (!shown) {
          const st = getComputedStyle(video);
          const p = video.parentElement;
          if (st.display !== 'none' && st.visibility !== 'hidden' && p && p.children) {
            for (let j = 0; j < p.children.length; j += 1) {
              const ch = p.children[j];
              if (
                ch !== video &&
                String(ch.tagName || '').toUpperCase() === 'TT-VOD-SR-WRAP' &&
                isVisNode(ch)
              ) {
                const srR = ch.getBoundingClientRect();
                if (srR.width > 40 && srR.height > 40) {
                  shown = true;
                  break;
                }
              }
            }
          }
        }
        if (!shown) continue;
        const area = rect.width * rect.height;
        const playingBoost = !video.paused && !video.ended ? 1e9 : 0;
        const score = playingBoost + area;
        if (score > bestScore) {
          bestScore = score;
          best = video;
        }
      }
      return best;
    };

    const findInlineHost = (el) => {
      let cur = el;
      for (let depth = 0; depth < 4; depth += 1) {
        const children = Array.from(cur.children).filter(
          (c) => !c.classList?.contains('octo-user-badge') && !c.classList?.contains(CLS),
        );
        if (children.length !== 1) break;
        const only = children[0];
        if (only.querySelector('img, video, canvas')) break;
        if (!textWithoutDate(only)) break;
        cur = only;
      }
      return cur;
    };

    const isHorizontalFlex = (parent) => {
      if (!parent) return false;
      const st = getComputedStyle(parent);
      return (
        (st.display === 'flex' || st.display === 'inline-flex') &&
        (st.flexDirection === 'row' || st.flexDirection === 'row-reverse') &&
        !/^space-/.test(st.justifyContent || '')
      );
    };

    const placeBadge = (card, authorEl, badge) => {
      let authorLink = authorEl.closest('a[href*="/@"]');
      if (authorLink && (!card.contains(authorLink) || authorLink.querySelector('video, [data-e2e*="desc"]'))) {
        authorLink = null;
      }
      const anchor = authorLink || authorEl;
      const anchorStyle = getComputedStyle(anchor);
      const anchorParent = anchor.parentElement;

      if (
        anchorParent &&
        card.contains(anchorParent) &&
        anchorStyle.position !== 'absolute' &&
        anchorStyle.position !== 'fixed' &&
        isHorizontalFlex(anchorParent)
      ) {
        if (badge.previousElementSibling !== anchor || badge.parentElement !== anchorParent) {
          anchor.insertAdjacentElement('afterend', badge);
        }
        return;
      }

      if (
        authorLink &&
        authorEl !== authorLink &&
        getComputedStyle(authorEl).overflow === 'hidden' &&
        authorEl.parentElement &&
        card.contains(authorEl.parentElement) &&
        isHorizontalFlex(authorEl.parentElement)
      ) {
        if (
          badge.previousElementSibling !== authorEl ||
          badge.parentElement !== authorEl.parentElement
        ) {
          authorEl.insertAdjacentElement('afterend', badge);
        }
        return;
      }

      const host = findInlineHost(authorEl);
      if (badge.parentElement !== host || host.lastElementChild !== badge) {
        host.appendChild(badge);
      }
    };

    const removeCardDates = (card) => {
      card.querySelectorAll('.' + CLS).forEach((el) => el.remove());
    };

    const upsertBadge = (scope, authorEl, ts) => {
      const existing = [...scope.querySelectorAll('.' + CLS)];
      let badge = existing[0] || null;
      for (let i = 1; i < existing.length; i += 1) existing[i].remove();

      if (
        badge &&
        badge.getAttribute(TS_ATTR) === String(ts) &&
        badge.getAttribute(LOCALE_ATTR) === currentLocale &&
        Date.now() - (badge.__octoFmtAt || 0) < 30_000
      ) {
        if (badge.__octoAuthorEl === authorEl && badge.isConnected && scope.contains(badge)) {
          return;
        }
        placeBadge(scope, authorEl, badge);
        badge.__octoAuthorEl = authorEl;
        return;
      }

      if (!badge) {
        badge = document.createElement('span');
        badge.className = CLS;
        badge.setAttribute(MARK, '1');
        badge.addEventListener(
          'click',
          (event) => {
            event.preventDefault();
            event.stopPropagation();
          },
          true,
        );
      }

      const shortText = formatFeedDate(ts, currentLocale);
      const fullText = formatFullDate(ts, currentLocale);
      badge.__octoFmtAt = Date.now();
      if (badge.getAttribute(TS_ATTR) !== String(ts)) {
        badge.setAttribute(TS_ATTR, String(ts));
      }
      if (badge.getAttribute(LOCALE_ATTR) !== currentLocale) {
        badge.setAttribute(LOCALE_ATTR, currentLocale);
      }
      if (badge.title !== fullText) badge.title = fullText;
      if (badge.textContent !== shortText) badge.textContent = shortText;

      const authorColor = getComputedStyle(authorEl).color;
      if (
        authorColor &&
        authorColor !== 'rgba(0, 0, 0, 0)' &&
        authorColor !== 'transparent' &&
        badge.__octoColor !== authorColor
      ) {
        badge.__octoColor = authorColor;
        badge.style.setProperty('--octo-video-date-color', authorColor);
      }

      placeBadge(scope, authorEl, badge);
      badge.__octoAuthorEl = authorEl;
    };

    let scanCache = new WeakMap();
    let lastStats = { cinemaStage: false, authorTag: '', authorE2e: '', tsFound: false, scanMs: 0 };

    const buildContainerSig = (container, authorEl, extraProbe) => {
      const xg =
        container.id && container.id.includes('xgwrapper')
          ? container.id
          : container.querySelector('[id*="xgwrapper"]')?.id || '';
      const vid =
        extraProbe && extraProbe.tagName === 'VIDEO'
          ? extraProbe
          : container.querySelector('video');
      const vSrc = vid ? vid.currentSrc || vid.src || '' : '';
      const aText = authorEl ? textWithoutDate(authorEl) : '';
      return currentLocale + '|' + aText + '|' + xg + '|' + vSrc;
    };

    const resolveCachedTimestamp = (container, allowLocation, authorEl, extraProbe) => {
      const sig = buildContainerSig(container, authorEl, extraProbe);
      const cached = scanCache.get(container);
      const now = Date.now();
      if (cached && cached.sig === sig && (cached.ts > 0 || now - cached.at < 2500)) {
        return cached.ts;
      }
      let ts = extractTimestamp(container, allowLocation, extraProbe);
      if (!ts && extraProbe !== authorEl) {
        ts = extractTimestamp(container, allowLocation, authorEl);
      }
      scanCache.set(container, { sig, ts, at: now });
      return ts;
    };

    const scan = () => {
      if (isChatOrStudioRoute()) {
        document.querySelectorAll('.' + CLS).forEach((el) => el.remove());
        return;
      }

      const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      const nextStats = { cinemaStage: false, authorTag: '', authorE2e: '', tsFound: false, scanMs: 0 };

      try {
        const matched = [...document.querySelectorAll(CARD_SELECTOR)];
        const matchedSet = new Set(matched);
        const cards = matched.filter((card) => {
          let parent = card.parentElement;
          while (parent) {
            if (matchedSet.has(parent)) return false;
            parent = parent.parentElement;
          }
          return true;
        });

        for (const card of cards) {
          if (card.matches(LIVE_SELECTOR) || card.querySelector(LIVE_SELECTOR)) {
            removeCardDates(card);
            continue;
          }
          if (hasNativeDate(card)) {
            removeCardDates(card);
            continue;
          }

          const authorEl = findAuthorElement(card);
          if (!authorEl) {
            removeCardDates(card);
            continue;
          }

          nextStats.authorTag = authorEl.tagName || '';
          nextStats.authorE2e = authorEl.getAttribute ? authorEl.getAttribute('data-e2e') || '' : '';

          const allowLocation = card.matches('[data-e2e="browse-video"]');
          const cardVideo = card.querySelector('video');
          const ts = resolveCachedTimestamp(card, allowLocation, authorEl, cardVideo || authorEl);
          if (!ts) {
            removeCardDates(card);
            continue;
          }

          nextStats.tsFound = true;
          upsertBadge(card, authorEl, ts);
        }

        // Cinema / полноэкранная сцена: поднимаемся от <video> до общего предка с автором.
        // Если все <video> на странице уже внутри обработанных карточек ленты, пропускаем layout-опрос.
        const handledCards = cards.filter((card) => Boolean(card.querySelector('.' + CLS)));
        const allVids = document.getElementsByTagName('video');
        let hasUnhandledVideo = false;
        for (let i = 0; i < allVids.length; i += 1) {
          const v = allVids[i];
          if (!handledCards.some((card) => card.contains(v))) {
            hasUnhandledVideo = true;
            break;
          }
        }
        const activeVideo = hasUnhandledVideo ? pickActiveVideo() : null;
        const activeInHandledCard =
          activeVideo && handledCards.some((card) => card.contains(activeVideo));
        if (activeVideo && !activeInHandledCard) {
          const cinema = findCinemaStage(activeVideo);
          if (cinema) {
            nextStats.cinemaStage = true;
            const { stage, authorEl: stageAuthor } = cinema;
            nextStats.authorTag = stageAuthor.tagName || '';
            nextStats.authorE2e = stageAuthor.getAttribute
              ? stageAuthor.getAttribute('data-e2e') || ''
              : '';
            const existingInStage = stage.querySelector('.' + CLS);
            const handledByCard =
              existingInStage && cards.some((card) => card.contains(existingInStage));
            if (!handledByCard) {
              const isLiveStage =
                stage.matches(LIVE_SELECTOR) || Boolean(activeVideo.closest(LIVE_SELECTOR));
              if (isLiveStage || hasNativeDate(stage)) {
                if (existingInStage) existingInStage.remove();
              } else {
                const ts = resolveCachedTimestamp(stage, true, stageAuthor, activeVideo);
                if (ts > 0) {
                  nextStats.tsFound = true;
                  upsertBadge(stage, stageAuthor, ts);
                } else if (existingInStage) {
                  existingInStage.remove();
                }
              }
            }
          }
        }
      } catch {}

      const t1 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      nextStats.scanMs = Math.round((t1 - t0) * 100) / 100;
      lastStats = nextStats;
    };

    let timer = null;
    let dirtyWhileHidden = false;
    let scrolling = false;
    let scrollTimer = null;
    let dirtyWhileScrolling = false;
    const isScanPaused = () =>
      document.visibilityState === 'hidden' ||
      Boolean(document.fullscreenElement) ||
      Boolean(document.documentElement?.hasAttribute('data-octo-pip'));
    const isSwiping = () => scrolling || Date.now() < (Number(window.__octoSwipeUntil) || 0);
    const schedule = () => {
      if (isScanPaused()) {
        dirtyWhileHidden = true;
        return;
      }
      if (isSwiping()) {
        dirtyWhileScrolling = true;
        if (Date.now() < (Number(window.__octoSwipeUntil) || 0) && !scrollTimer) onScroll();
        return;
      }
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        if (isScanPaused()) {
          dirtyWhileHidden = true;
          return;
        }
        if (isSwiping()) {
          dirtyWhileScrolling = true;
          if (Date.now() < (Number(window.__octoSwipeUntil) || 0) && !scrollTimer) onScroll();
          return;
        }
        dirtyWhileHidden = false;
        scan();
      }, 400);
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

    const onVisibility = () => {
      if (!isScanPaused() && dirtyWhileHidden) schedule();
    };
    let lastMediaPath = location.pathname;
    const invalidateCacheForTarget = (target) => {
      if (!(target instanceof Element)) return false;
      const targetCard = target.closest(CARD_SELECTOR);
      if (targetCard) {
        scanCache.delete(targetCard);
        return true;
      }
      // Cinema-сцена без <article>: кэш висит на общем предке <video> и автора.
      let cur = target;
      let cleared = false;
      for (let depth = 0; depth < 14 && cur && cur !== document.documentElement; depth += 1) {
        if (scanCache.has(cur)) {
          scanCache.delete(cur);
          cleared = true;
        }
        cur = cur.parentElement;
      }
      return cleared;
    };
    const findCachedContainerForTarget = (target) => {
      if (!(target instanceof Element)) return null;
      const targetCard = target.closest(CARD_SELECTOR);
      if (targetCard) return targetCard;
      let cur = target;
      for (let depth = 0; depth < 14 && cur && cur !== document.documentElement; depth += 1) {
        if (scanCache.has(cur)) return cur;
        cur = cur.parentElement;
      }
      return null;
    };
    const onMediaEvent = (event) => {
      if (isSwiping()) {
        dirtyWhileScrolling = true;
        if (!scrollTimer) onScroll();
        return;
      }
      const pathname = location.pathname;
      const target = event?.target;
      const evType = event?.type || '';
      if (pathname !== lastMediaPath) {
        lastMediaPath = pathname;
        if (!invalidateCacheForTarget(target)) {
          scanCache = new WeakMap();
        }
        schedule();
        return;
      }
      if (target instanceof HTMLVideoElement) {
        const vSrc = target.currentSrc || target.src || '';
        const container = findCachedContainerForTarget(target);
        const cached = container ? scanCache.get(container) : null;
        // Повтор (loop) или продолжение после буферизации того же самого ролика:
        // источник не изменился, дата уже показана — не сбрасываем кэш и не гоняем Fiber-скан.
        if (
          vSrc &&
          cached &&
          cached.ts > 0 &&
          cached.sig.endsWith('|' + vSrc) &&
          container.querySelector('.' + CLS)
        ) {
          return;
        }
        if (evType === 'emptied' || (evType === 'play' && (!vSrc || !cached || !(cached.ts > 0)))) {
          invalidateCacheForTarget(target);
        }
      } else if (evType === 'emptied' || evType === 'play') {
        invalidateCacheForTarget(target);
      }
      schedule();
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onVisibility, true);
    document.addEventListener('octo-pip-change', onVisibility);
    document.addEventListener('play', onMediaEvent, true);
    document.addEventListener('emptied', onMediaEvent, true);
    document.addEventListener('loadedmetadata', onMediaEvent, true);
    document.addEventListener('durationchange', onMediaEvent, true);

    const IGNORE_MUTATION_SCOPE =
      '[data-octo-md3-surface="player-controls"], [data-octo-md3-surface="player-seekbar"], [class*="SeekBar"], [class*="ProgressBar"], [class*="DivCommentList"], [class*="DivCommentItemContainer"], [class*="DivReplyItem"], [data-e2e="comment-list"], [data-e2e="comment-item"], xg-loading, xg-poster, xg-start, xg-replay, xg-error, xg-buffering, [class*="Loading" i], [class*="Spinner" i], [class*="Buffering" i], xg-text-track, [class*="TextTrack" i], [class*="CaptionContainer" i], [class*="CaptionText" i], [class*="DivCaption" i], [class*="SpanCaption" i], [class*="DivSubtitle" i], [class*="SpanSubtitle" i], [class*="SubtitleContainer" i], [class*="SubtitleText" i], [class*="captions" i], [data-e2e*="caption" i], [data-e2e*="subtitle" i]:not([data-e2e="user-subtitle"])';
    const observer = new MutationObserver((mutations) => {
      if (isSwiping()) {
        dirtyWhileScrolling = true;
        if (!scrollTimer) onScroll();
        return;
      }
      for (const m of mutations) {
        if (
          m.target instanceof Element &&
          (m.target.id?.startsWith('octo-') || m.target.closest(IGNORE_MUTATION_SCOPE))
        ) {
          continue;
        }
        if (m.addedNodes && m.addedNodes.length) {
          for (const node of m.addedNodes) {
            if (
              node.nodeType === 1 &&
              !node.id?.startsWith('octo-') &&
              !node.classList?.contains(CLS) &&
              !node.classList?.contains('octo-user-badge') &&
              node.tagName !== 'SVG' &&
              node.tagName !== 'IMG' &&
              node.tagName !== 'PATH' &&
              node.tagName !== 'VIDEO' &&
              node.tagName !== 'SOURCE' &&
              node.tagName !== 'TRACK' &&
              node.tagName !== 'CANVAS' &&
              !node.matches?.(IGNORE_MUTATION_SCOPE)
            ) {
              schedule();
              return;
            }
          }
        }
      }
    });
    const observeRoot = document.body || document.documentElement;
    if (observeRoot) observer.observe(observeRoot, { childList: true, subtree: true });

    const refreshInterval = setInterval(() => {
      if (!isScanPaused()) scan();
    }, 60_000);

    window.__octoVideoDate = {
      scan,
      debug() {
        return {
          locale: currentLocale,
          badges: document.querySelectorAll('.' + CLS).length,
          videos: document.querySelectorAll('video').length,
          cards: document.querySelectorAll(CARD_SELECTOR).length,
          ...lastStats,
        };
      },
      update(nextLocale) {
        if (typeof nextLocale === 'string' && nextLocale) currentLocale = nextLocale;
        scan();
      },
      stop() {
        observer.disconnect();
        window.removeEventListener('scroll', onScroll, { capture: true });
        window.removeEventListener('wheel', onScroll, { capture: true });
        if (scrollTimer) clearTimeout(scrollTimer);
        document.removeEventListener('visibilitychange', onVisibility);
        document.removeEventListener('fullscreenchange', onVisibility, true);
        document.removeEventListener('octo-pip-change', onVisibility);
        document.removeEventListener('play', onMediaEvent, true);
        document.removeEventListener('emptied', onMediaEvent, true);
        document.removeEventListener('loadedmetadata', onMediaEvent, true);
        document.removeEventListener('durationchange', onMediaEvent, true);
        if (timer) clearTimeout(timer);
        clearInterval(refreshInterval);
        document.querySelectorAll('.' + CLS).forEach((el) => el.remove());
        delete window.__octoVideoDate;
      },
    };

    scan();
    return 1;
  })()`;
}

const FEED_DATE_CLEANUP_JS = `(() => {
  if (window.__octoVideoDate) {
    window.__octoVideoDate.stop();
    return;
  }
  document.querySelectorAll('.${DATE_CLASS}').forEach((el) => el.remove());
})()`;

module.exports = {
  MIN_TIMESTAMP_SEC,
  DATE_CLASS,
  DATE_MARK,
  timestampFromSnowflake,
  normalizeUnixSeconds,
  formatFeedDate,
  formatFullDate,
  EXTRACT_TIMESTAMP_FN_SRC,
  FEED_DATE_CSS,
  feedDateScript,
  FEED_DATE_CLEANUP_JS,
};
