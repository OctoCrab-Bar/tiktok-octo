'use strict';

// Unicode-приближения публичных текстовых кодов TikTok, без загрузки картинок.
// Локализованные имена добавляем только по подтверждённым примерам: неизвестный
// текст в скобках не должен превращаться в случайный эмодзи.
const EMOJI = Object.freeze({
  smile: '🙂',
  happy: '😊',
  angry: '😠',
  cry: '😢',
  embarrassed: '😳',
  surprised: '😮',
  wronged: '🥺',
  shout: '😫',
  flushed: '😳',
  yummy: '😋',
  complacent: '😏',
  drool: '🤤',
  scream: '😱',
  weep: '😭',
  speechless: '😶',
  funnyface: '😜',
  laughwithtears: '😂',
  wicked: '😈',
  facewithrollingeyes: '🙄',
  sulk: '😒',
  thinking: '🤔',
  lovely: '🥰',
  greedy: '🤑',
  wow: '😲',
  joyful: '😄',
  hehe: '🤭',
  slap: '🤦',
  tears: '😥',
  stun: '😵',
  cute: '🥰',
  blink: '😉',
  disdain: '😒',
  astonish: '😲',
  rage: '😡',
  cool: '😎',
  excited: '🤩',
  proud: '😌',
  smileface: '☺️',
  evil: '😈',
  angel: '😇',
  laugh: '😆',
  pride: '😏',
  nap: '😴',
  loveface: '😍',
  awkward: '😅',
  shock: '😱',
  'глаза-сердечки': '😍',
});

function isTrustedEmojiUrl(rawUrl, allowLocal = false) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  const allowedHosts = [
    'tiktokcdn.com',
    'tiktokcdn-us.com',
    'tiktokcdn-eu.com',
    'ttwstatic.com',
    'tiktok.com',
    'byteoversea.com',
    'ibytedtos.com',
  ];
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      allowLocal &&
      parsed.protocol === 'http:' &&
      (host === '127.0.0.1' || host === 'localhost')
    ) {
      return true;
    }
    if (parsed.protocol !== 'https:') return false;
    return allowedHosts.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

function parseOfficialEmojiCatalog(rawJson, allowLocal = false, checkUrl = null) {
  const catalog = Object.create(null);
  if (!rawJson) return catalog;
  const validate =
    typeof checkUrl === 'function'
      ? checkUrl
      : typeof isTrustedEmojiUrl === 'function'
        ? isTrustedEmojiUrl
        : () => false;
  try {
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    const map = parsed && typeof parsed === 'object' ? parsed.idToUrl : null;
    if (!map || typeof map !== 'object') return catalog;
    for (const [rawKey, rawUrl] of Object.entries(map)) {
      if (!validate(rawUrl, allowLocal)) continue;
      const clean = String(rawKey)
        .replace(/^\[|\]$/g, '')
        .trim()
        .toLowerCase();
      if (clean) catalog[clean] = rawUrl;
    }
  } catch {
    /* повреждённый кэш каталога игнорируем */
  }
  return catalog;
}

function replaceEmojiCodes(text, emoji = EMOJI) {
  return text.replace(/\[([^\[\]\r\n]+)\]/gu, (code, name) => {
    const key = name.toLowerCase();
    return Object.prototype.hasOwnProperty.call(emoji, key) ? emoji[key] : code;
  });
}

// Сериализуется в страницу, не использует Node или внешнее состояние.
function installEmoji(emoji, replace, parseCatalog, isTrustedUrl) {
  if (window.__octoEmoji) return;
  const excluded =
    'head, script, style, noscript, template, textarea, input, select, option, ' +
    'pre, code, svg, math, [contenteditable], [role="textbox"], [data-octo-emoji]';
  const pending = new Set();
  const domCatalog = Object.create(null);
  let timer = null;
  let cachedRaw = null;
  let cachedCatalog = Object.create(null);

  const allowLocal = () => {
    try {
      const h = window.location?.hostname || '';
      return h === '127.0.0.1' || h === 'localhost';
    } catch {
      return false;
    }
  };

  let catalogCheckedAt = 0;
  function getCatalog(force = false) {
    const now = Date.now();
    if (!force && now - catalogCheckedAt < 5000) return cachedCatalog;
    catalogCheckedAt = now;
    try {
      const raw = window.localStorage
        ? window.localStorage.getItem('tt_official_emoji_catalog_v1')
        : null;
      const local = allowLocal();
      if (raw !== cachedRaw) {
        cachedRaw = raw;
        cachedCatalog = parseCatalog(raw, local, isTrustedUrl);
      }
    } catch {
      /* localStorage недоступен на about:blank / data: */
    }
    return cachedCatalog;
  }

  window.addEventListener('storage', (event) => {
    if (!event.key || event.key === 'tt_official_emoji_catalog_v1') {
      catalogCheckedAt = 0;
    }
  });

  function learnDomEmojis(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const local = allowLocal();
    try {
      const imgs = root.querySelectorAll('img[alt*="["]:not(.octo-tt-emoji)');
      for (const img of imgs) {
        const alt = (img.getAttribute('alt') || '').trim();
        const match = /^\[([^\[\]\r\n]+)\]$/u.exec(alt);
        if (!match) continue;
        const src = img.currentSrc || img.getAttribute('src') || '';
        if (!isTrustedUrl(src, local)) continue;
        const key = match[1].toLowerCase();
        if (!domCatalog[key]) domCatalog[key] = src;
      }
    } catch {
      /* игнорируем ошибки чтения DOM */
    }
  }

  function lookupOfficialUrl(key, catalog) {
    if (Object.prototype.hasOwnProperty.call(catalog, key)) return catalog[key];
    if (Object.prototype.hasOwnProperty.call(domCatalog, key)) return domCatalog[key];
    return '';
  }

  function isReactMultiChild(parent) {
    if (!parent || !parent.childNodes || parent.childNodes.length <= 1) return false;
    try {
      for (const k of Object.keys(parent)) {
        if (k.startsWith('__reactFiber$') || k.startsWith('__reactProps$')) return true;
      }
    } catch {
      /* игнорируем ошибки чтения свойств */
    }
    return false;
  }

  function replaceNode(node) {
    if (!node.data.includes('[') || !node.parentNode || node.parentElement?.closest(excluded)) {
      return;
    }
    const catalog = getCatalog();
    const re = /\[([^\[\]\r\n]+)\]/gu;
    let hasImage = false;
    let match;
    while ((match = re.exec(node.data))) {
      const key = match[1].toLowerCase();
      if (lookupOfficialUrl(key, catalog)) {
        hasImage = true;
        break;
      }
    }
    if (!hasImage || isReactMultiChild(node.parentNode)) {
      const next = replace(node.data, emoji);
      // Не пересоздаём элементы: обработчики, ссылки и разметка остаются на месте.
      if (next !== node.data) node.data = next;
      return;
    }

    const frag = document.createDocumentFragment();
    let lastIndex = 0;
    re.lastIndex = 0;
    while ((match = re.exec(node.data))) {
      if (match.index > lastIndex) {
        frag.appendChild(document.createTextNode(node.data.slice(lastIndex, match.index)));
      }
      const code = match[0];
      const key = match[1].toLowerCase();
      const unicode = Object.prototype.hasOwnProperty.call(emoji, key) ? emoji[key] : code;
      const url = lookupOfficialUrl(key, catalog);
      if (url) {
        const img = document.createElement('img');
        img.className = 'octo-tt-emoji';
        img.setAttribute('data-octo-emoji', '1');
        img.src = url;
        img.alt = unicode;
        img.title = code;
        img.draggable = false;
        img.style.cssText =
          'display:inline-block!important;width:1.25em!important;height:1.25em!important;' +
          'min-width:0!important;min-height:0!important;max-width:1.5em!important;max-height:1.5em!important;' +
          'vertical-align:-0.22em!important;object-fit:contain!important;margin:0 0.05em!important;flex:none!important';
        img.addEventListener(
          'error',
          () => {
            if (img.parentNode) img.replaceWith(document.createTextNode(unicode));
          },
          { once: true },
        );
        frag.appendChild(img);
      } else {
        frag.appendChild(document.createTextNode(unicode));
      }
      lastIndex = re.lastIndex;
    }
    if (lastIndex < node.data.length) {
      frag.appendChild(document.createTextNode(node.data.slice(lastIndex)));
    }
    node.parentNode.replaceChild(frag, node);
  }

  function scan(root) {
    if (!root.isConnected) return;
    if (root.nodeType === 3) {
      replaceNode(root);
      return;
    }
    if (root.nodeType !== 1 || root.closest(excluded)) return;
    learnDomEmojis(root);
    if (!root.textContent || !root.textContent.includes('[')) return;
    const textNodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === 1) {
          return node.matches(excluded) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    for (const textNode of textNodes) replaceNode(textNode);
  }

  let scrolling = false;
  let scrollTimer = null;
  const isSwiping = () => scrolling || Date.now() < (Number(window.__octoSwipeUntil) || 0);
  const onScroll = () => {
    scrolling = true;
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrolling = false;
      scrollTimer = null;
      if (pending.size && timer === null) timer = setTimeout(flush, 60);
    }, 380);
  };
  window.addEventListener('scroll', onScroll, { passive: true, capture: true });
  window.addEventListener('wheel', onScroll, { passive: true, capture: true });

  function flush() {
    timer = null;
    if (isSwiping()) {
      if (Date.now() < (Number(window.__octoSwipeUntil) || 0) && !scrollTimer) onScroll();
      return;
    }
    getCatalog(false);
    const rawRoots = [...pending];
    pending.clear();
    const rootSet = new Set(rawRoots);
    for (const root of rawRoots) {
      let p = root.parentElement;
      let shadowed = false;
      while (p) {
        if (rootSet.has(p)) {
          shadowed = true;
          break;
        }
        p = p.parentElement;
      }
      if (!shadowed) scan(root);
    }
  }

  const SKIP_TAGS = new Set([
    'VIDEO',
    'AUDIO',
    'SOURCE',
    'IMG',
    'SVG',
    'PATH',
    'G',
    'CANVAS',
    'SCRIPT',
    'STYLE',
    'LINK',
    'META',
    'IFRAME',
  ]);

  const observer = new MutationObserver((mutations) => {
    if (isSwiping()) {
      for (let i = 0; i < mutations.length && pending.size < 24; i += 1) {
        const t = mutations[i].target;
        const el = t && t.nodeType === 3 ? t.parentElement : t;
        if (el && el.nodeType === 1 && !SKIP_TAGS.has(el.tagName)) pending.add(el);
      }
      if (!scrollTimer) onScroll();
      return;
    }
    for (const mutation of mutations) {
      if (mutation.type === 'characterData') {
        const parent = mutation.target.parentElement;
        if (
          parent &&
          (parent.tagName === 'TIME' ||
            parent.tagName === 'INPUT' ||
            parent.tagName === 'TEXTAREA' ||
            parent.isContentEditable)
        ) {
          continue;
        }
        if (mutation.target.data.includes('[')) pending.add(mutation.target);
      } else {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === 3) {
            if (node.data.includes('[')) pending.add(node);
          } else if (node.nodeType === 1) {
            if (SKIP_TAGS.has(node.tagName)) continue;
            if (node.matches && node.matches(excluded)) continue;
            if (node.childElementCount > 6) {
              pending.add(node);
            } else if (node.textContent && node.textContent.includes('[')) {
              pending.add(node);
            }
          }
        }
      }
    }
    if (pending.size && timer === null && !scrolling) timer = setTimeout(flush, 320);
  });
  // Наблюдаем документ, чтобы пережить замену body и SPA-переходы.
  observer.observe(document, { childList: true, characterData: true, subtree: true });
  window.__octoEmoji = { observer };
  if (document.documentElement) scan(document.documentElement);
}

const EMOJI_SCRIPT = `(${installEmoji.toString()})(${JSON.stringify(EMOJI)}, ${replaceEmojiCodes.toString()}, ${parseOfficialEmojiCatalog.toString()}, ${isTrustedEmojiUrl.toString()})`;

module.exports = {
  EMOJI,
  replaceEmojiCodes,
  parseOfficialEmojiCatalog,
  isTrustedEmojiUrl,
  EMOJI_SCRIPT,
};
