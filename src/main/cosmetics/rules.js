'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isTikTokUrl } = require('../shared');

const PROMO_MARK = 'data-octo-promo';

const BRAND_MARK = 'data-octo-brand';

// Подписи кнопок, которые в десктоп-клиенте ведут в никуда.
const PROMO_LABELS = [
  'скачать приложение',
  'download app',
  'get app',
  'открыть приложение',
  'open app',
  'открыть в приложении',
  'open in app',
  'смотреть в приложении',
  'watch in app',
];

const PROMO_RUN_SRC = fs.readFileSync(path.join(__dirname, 'runtime', 'promo.js'), 'utf8');
const PROMO_JS = `(${PROMO_RUN_SRC})(${JSON.stringify(PROMO_MARK)}, ${JSON.stringify(PROMO_LABELS)})`;

const PROMO_CLEANUP_JS = `(() => {
  if (window.__octoPromo) {
    window.__octoPromo.stop();
    return;
  }
  document
    .querySelectorAll('[${PROMO_MARK}]')
    .forEach((el) => el.removeAttribute('${PROMO_MARK}'));
})()`;

/**
 * Логотип бренда вместо знака TikTok.
 *
 * Сайт рисует логотип инлайновым SVG в двух слотах: узком рельсе навигации
 * (26×28) и широкой шапке или развёрнутом рельсе (118×42). SVG прячем, а рядом
 * ставим свой PNG: в широком слоте — полный локап «tt-octo», в узком — только
 * знак приложения. Ширину слота читаем у ближайшего контейнера навигации, чтобы
 * переключаться вместе с разворотом рельса.
 *
 * Картинки уходят в страницу data: URI: CSP TikTok разрешает data: в img-src,
 * а file:// с https-страницы всё равно не загрузится.
 */
const BRAND_ASSETS = {
  full: path.join(__dirname, '../../renderer/assets/octo-logo-full.png'),
  mark: path.join(__dirname, '../../renderer/assets/octo-logo-mark.png'),
};

const brandDataUriCache = new Map();

function dataUri(file) {
  if (brandDataUriCache.has(file)) return brandDataUriCache.get(file);
  try {
    const uri = `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
    brandDataUriCache.set(file, uri);
    return uri;
  } catch {
    return '';
  }
}

// Уже свёрнутый рельс — 72 px, развёрнутый заметно шире.
const BRAND_WIDE_MIN = 140;

function brandScript() {
  const full = dataUri(BRAND_ASSETS.full);
  const mark = dataUri(BRAND_ASSETS.mark);
  if (!full || !mark) return '';

  return `(() => {
  const MARK = '${BRAND_MARK}';
  const IMG = 'data-octo-brand-img';
  const FULL = ${JSON.stringify(full)};
  const MARK_SRC = ${JSON.stringify(mark)};
  const WIDE_MIN = ${BRAND_WIDE_MIN};

  if (window.__octoBrand) {
    window.__octoBrand.scan();
    return 0;
  }

  const railOf = (anchor) =>
    anchor.closest('[class*="DivSideNavContainer"], [data-octo-md3-surface="sidenav"]');

  // Широкий слот — развёрнутый рельс; без рельса логотип стоит в шапке.
  function variantOf(anchor) {
    const rail = railOf(anchor);
    const width = rail ? rail.getBoundingClientRect().width : window.innerWidth;
    return width >= WIDE_MIN ? 'full' : 'mark';
  }

  // Тема сайта: у TikTok две палитры, и светлая не видна стеклянному знаку.
  function lightTheme() {
    const bg = getComputedStyle(document.body || document.documentElement).backgroundColor;
    const parts = (bg.match(/[\\d.]+/g) || []).map(Number);
    if (parts.length < 3) return false;
    const lum = 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2];
    return lum > 140;
  }

  function paint(anchor) {
    const variant = variantOf(anchor);
    anchor.querySelectorAll('svg').forEach((svg) => {
      if (svg.style.display !== 'none') svg.style.display = 'none';
    });

    let img = anchor.querySelector('img[' + IMG + ']');
    if (!img) {
      img = document.createElement('img');
      img.setAttribute(IMG, variant);
      img.alt = '';
      img.draggable = false;
      anchor.appendChild(img);
    }

    if (img.getAttribute(IMG) !== variant) {
      img.setAttribute(IMG, variant);
      img.removeAttribute('src');
    }
    if (!img.getAttribute('src')) img.src = variant === 'full' ? FULL : MARK_SRC;

    const height = variant === 'full' ? 42 : 28;
    const nextCss =
      'display:block;flex:none;width:auto;max-width:none;' +
      'height:' + height + 'px;pointer-events:none;-webkit-user-drag:none;' +
      // Новый светлый знак на светлой теме затемняем с сохранением лавандового оттенка.
      'filter:' + (lightTheme() ? 'brightness(0.54) contrast(1.38) saturate(1.15)' : 'none') + ';';
    if (img.dataset.octoBrandStyle !== nextCss) {
      img.dataset.octoBrandStyle = nextCss;
      img.style.cssText = nextCss;
    }
    if (anchor.getAttribute(MARK) !== variant) anchor.setAttribute(MARK, variant);
  }

  const observed = new WeakSet();
  const resizers = [];

  function observe(rail) {
    if (!rail || observed.has(rail) || typeof ResizeObserver === 'undefined') return;
    observed.add(rail);
    const observer = new ResizeObserver(schedule);
    observer.observe(rail);
    resizers.push(observer);
  }

  let timer = null;
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      scan();
    }, 120);
  };

  function scan() {
    const anchors = document.querySelectorAll('[data-e2e="tiktok-logo"]');
    anchors.forEach((anchor) => {
      paint(anchor);
      observe(railOf(anchor));
    });
    return anchors.length;
  }

  // Рельс и шапка пересоздаются при смене раскладки — ловим это сразу на мутации,
  // чтобы оригинальный SVG TikTok не успевал мигнуть до следующей отрисовки кадра.
  const isSelfBrandImg = (node) => node.nodeType === 1 && node.hasAttribute(IMG);

  const looksLikeBrand = (node) => {
    if (node.nodeType !== 1 || isSelfBrandImg(node)) return false;
    const tag = node.tagName;
    if (tag === 'VIDEO' || tag === 'SOURCE' || tag === 'CANVAS' || tag === 'IMG' || tag === 'TRACK') {
      return false;
    }
    if (
      node.matches(
        '[data-e2e="tiktok-logo"], [class*="DivSideNavContainer"], [class*="DivHeaderContainer"], [data-octo-md3-surface="sidenav"]',
      )
    ) {
      return true;
    }
    if (
      node.closest?.(
        '[data-e2e="recommend-list-item-container"], [class*="Comment"], [class*="Chat"]',
      )
    ) {
      return false;
    }
    return Boolean(node.querySelector && node.querySelector('[data-e2e="tiktok-logo"]'));
  };

  const observer = new MutationObserver((mutations) => {
    if (Date.now() < (Number(window.__octoSwipeUntil) || 0)) return;
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (looksLikeBrand(node)) {
          schedule();
          return;
        }
      }
      if (mutation.target && mutation.target.closest && mutation.target.closest('[data-e2e="tiktok-logo"]')) {
        const added = Array.from(mutation.addedNodes);
        const onlySelfAdded =
          mutation.removedNodes.length === 0 && added.length > 0 && added.every(isSelfBrandImg);
        if (!onlySelfAdded) {
          schedule();
          return;
        }
      }
    }
  });
  observer.observe(document.documentElement || document, { childList: true, subtree: true });

  window.__octoBrand = {
    scan,
    stop() {
      observer.disconnect();
      resizers.forEach((resizer) => resizer.disconnect());
      if (timer) clearTimeout(timer);
      if (timer) clearTimeout(timer);
      document.querySelectorAll('[data-e2e="tiktok-logo"]').forEach((anchor) => {
        anchor.querySelectorAll('img[' + IMG + ']').forEach((img) => img.remove());
        anchor.querySelectorAll('svg').forEach((svg) => {
          svg.style.display = '';
        });
        anchor.removeAttribute(MARK);
      });
      delete window.__octoBrand;
    },
  };

  scan();
  return 1;
})()`;
}

const BRAND_CLEANUP_JS = `(() => {
  if (window.__octoBrand) {
    window.__octoBrand.stop();
    return;
  }
  document.querySelectorAll('img[data-octo-brand-img]').forEach((img) => img.remove());
  document.querySelectorAll('[data-e2e="tiktok-logo"]').forEach((anchor) => {
    const svg = anchor.querySelector('svg');
    if (svg) svg.style.display = '';
    anchor.removeAttribute('${BRAND_MARK}');
  });
})()`;

const SCROLLBAR_CSS = fs.readFileSync(path.join(__dirname, 'css', 'scrollbar.css'), 'utf8');

const FONT_CSS_FILE = path.join(__dirname, '../../renderer/fonts.css');

const FONT_DIR = path.join(__dirname, '../../renderer/assets/fonts');

const FONT_STACK = `'Inter', 'Inter Variable', system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif`;

const SITE_FRAME_STYLE_ID = 'octo-frame-css';

const SHADOW_STYLE_ID = 'octo-shadow-css';

/**
 * Тот же Inter, что и в оболочке, но для страницы сайта.
 *
 * Шрифты вшиваются в CSS как data: URI (CSP TikTok их пропускает). Правило
 * должно накрывать все элементы, а не только body: TikTok задаёт
 * `font-family: TikTokFont/TikTokDisplayFont` на внутренних компонентах, и эти
 * объявления перебивают наследование от body — часть интерфейса (шапки, имена
 * в чатах) оставалась в фирменном шрифте, часть в Inter. Иконки на сайте —
 * SVG, поэтому исключаем только их; иконочных шрифтов на живой странице нет.
 */
function googleFontFaceCss() {
  try {
    const css = fs.readFileSync(FONT_CSS_FILE, 'utf8');
    // На сайте применяется только Inter (FONT_STACK); Onest используется только в оболочке.
    const interBlocks = css.match(/@font-face\s*\{[^}]*font-family\s*:\s*'Inter'[^}]*\}/g);
    const source = interBlocks && interBlocks.length ? interBlocks.join('\n') : css;
    return source.replace(/url\('assets\/fonts\/([^']+)'\)/g, (_match, name) => {
      const file = path.join(FONT_DIR, name);
      return `url('data:font/woff2;base64,${fs.readFileSync(file).toString('base64')}')`;
    });
  } catch {
    return '';
  }
}

const FONT_TAGS =
  'div, span, p, a, button, input, textarea, select, label, li, ul, ol, h1, h2, h3, h4, h5, h6, strong, em, b, i, small, time, header, footer, main, nav, section, article, aside, form, table, th, td, blockquote, figcaption, summary, details, pre, code';

function documentFontRule() {
  return `html, body, ${FONT_TAGS} { font-family: ${FONT_STACK} !important; }`;
}

function shadowFontRule() {
  return `:host, ${FONT_TAGS} { font-family: ${FONT_STACK} !important; }`;
}

function siteFontCss() {
  return `${googleFontFaceCss()}\n${documentFontRule()}`;
}

/**
 * CSS для подфреймов. `insertCSS` действует только на главный документ, а
 * Business Suite и часть экранов TikTok живут во вложенных фреймах. Там стиль
 * приходится ставить элементом <style>: CSP TikTok разрешает inline-стили.
 */
function frameInjectionScript(documentCss, shadowCss) {
  return `(() => {
  const DOC_CSS = ${JSON.stringify(documentCss || '')};
  const SHADOW_CSS = ${JSON.stringify(shadowCss || '')};
  const DOC_ID = ${JSON.stringify(SITE_FRAME_STYLE_ID)};
  const SHADOW_ID = ${JSON.stringify(SHADOW_STYLE_ID)};

  const install = (root, css, id) => {
    if (!root || !root.querySelector) return;
    let style = root.querySelector('style#' + id);
    if (!css) {
      if (style) style.remove();
      return;
    }
    const container = root.head || root;
    const firstPluginStyle = container.querySelector('style[id^="octo-plugin-"]');
    if (!style) {
      style = document.createElement('style');
      style.id = id;
      if (firstPluginStyle) container.insertBefore(style, firstPluginStyle);
      else container.appendChild(style);
    } else if (root.head) {
      if (firstPluginStyle) {
        if (style.nextElementSibling !== firstPluginStyle) {
          container.insertBefore(style, firstPluginStyle);
        }
      } else if (root.head.lastElementChild !== style) {
        root.head.appendChild(style);
      }
    }
    if (style.textContent !== css) style.textContent = css;
  };

  // Служебные скрытые/0x0 about:blank-фреймы (Garfish/IM-SDK песочницы на /messages)
  // не имеют видимого UI: не трогаем их <head> и Element.prototype.attachShadow.
  try {
    const fe = window.frameElement;
    if (fe) {
      const parentWin = fe.ownerDocument && fe.ownerDocument.defaultView;
      const fst = parentWin ? parentWin.getComputedStyle(fe) : getComputedStyle(fe);
      const fr = fe.getBoundingClientRect();
      const hiddenFrame = fst && (fst.display === 'none' || fst.visibility === 'hidden');
      const tinyAboutFrame = fr.width < 20 && fr.height < 20 && /^about:/i.test(location.href);
      if (hiddenFrame || tinyAboutFrame) {
        if (window.__octoFrameCssObserver) {
          window.__octoFrameCssObserver.disconnect();
          delete window.__octoFrameCssObserver;
        }
        install(document, '', DOC_ID);
        return;
      }
    }
  } catch {
    // Кросс-доменный iframe: доступа к frameElement нет, продолжаем инъекцию как обычно.
  }

  install(document, DOC_CSS, DOC_ID);

  // В подфреймах (Studio, Business Suite) SPA иногда пересоздаёт <head> или
  // дописывает новые теги стиля: следим, чтобы <style> не пропал при догрузке.
  if (window.__octoFrameCssObserver) {
    window.__octoFrameCssObserver.disconnect();
    delete window.__octoFrameCssObserver;
  }
  window.__octoFrameCssValue = DOC_CSS;
  if (DOC_CSS && document.head && typeof MutationObserver !== 'undefined') {
    const observer = new MutationObserver(() => {
      const targetCss = window.__octoFrameCssValue || '';
      if (!targetCss) return;
      const existing = document.querySelector('style#' + DOC_ID);
      if (!existing || existing.textContent !== targetCss || document.head.lastElementChild !== existing) {
        install(document, targetCss, DOC_ID);
      }
    });
    observer.observe(document.head, { childList: true });
    window.__octoFrameCssObserver = observer;
  }

  const prevShadowCss = window.__octoShadowCssValue;
  const hasShadowHook = Boolean(window.__octoShadowCssHook);
  window.__octoShadowCssValue = SHADOW_CSS;

  const syncShadowSheet = (css) => {
    if (typeof CSSStyleSheet !== 'function' || !('adoptedStyleSheets' in Document.prototype)) {
      return null;
    }
    try {
      let sheet = window.__octoShadowSheet || null;
      if (!sheet) {
        sheet = new CSSStyleSheet();
        window.__octoShadowSheet = sheet;
        sheet.replaceSync(css || '');
      } else if (prevShadowCss !== css) {
        sheet.replaceSync(css || '');
      }
      return sheet;
    } catch {
      return null;
    }
  };

  const shadowSheet = syncShadowSheet(SHADOW_CSS);

  const installShadow = (root, css) => {
    if (!root) return;
    const sheet = window.__octoShadowSheet || null;
    if (sheet && 'adoptedStyleSheets' in root) {
      try {
        const adopted = root.adoptedStyleSheets;
        if (Array.isArray(adopted) || (adopted && typeof adopted.length === 'number')) {
          const legacy = root.querySelector && root.querySelector('style#' + SHADOW_ID);
          if (legacy) legacy.remove();
          const has = Array.prototype.includes.call(adopted, sheet);
          if (css && !has) {
            root.adoptedStyleSheets = [...adopted, sheet];
          } else if (!css && has) {
            root.adoptedStyleSheets = Array.prototype.filter.call(adopted, (s) => s !== sheet);
          }
          return;
        }
      } catch {
        /* fallback на <style> в shadow root */
      }
    }
    install(root, css, SHADOW_ID);
  };

  if (!hasShadowHook || !shadowSheet || (!prevShadowCss && Boolean(SHADOW_CSS)) || (prevShadowCss !== SHADOW_CSS && !shadowSheet)) {
    const seen = new WeakSet();
    const walk = (root) => {
      if (!root || seen.has(root)) return;
      seen.add(root);
      let nodes;
      try {
        nodes = root.querySelectorAll('*');
      } catch {
        return;
      }
      for (const element of nodes) {
        if (!element.shadowRoot) continue;
        installShadow(element.shadowRoot, SHADOW_CSS);
        walk(element.shadowRoot);
      }
    };
    walk(document);
  }

  // Новые shadow root появляются после SPA-переходов и ленивой отрисовки.
  if (!hasShadowHook) {
    const original = Element.prototype.attachShadow;
    window.__octoShadowCssHook = { original };
    Element.prototype.attachShadow = function (init) {
      const root = original.call(this, init);
      try {
        installShadow(root, window.__octoShadowCssValue || '');
      } catch {
        /* закрытый shadow root */
      }
      return root;
    };
  }
  return true;
})()`;
}

function framesOf(wc) {
  try {
    const main = wc.mainFrame;
    const list = Array.isArray(main.framesInSubtree)
      ? main.framesInSubtree
      : [main, ...(Array.isArray(main.frames) ? main.frames : [])];
    const mainOrigin = main.origin;
    return list.filter((frame) => {
      if (!frame || frame === main || frame.isDestroyed?.()) return false;
      const url = frame.url || '';
      // В чужие https-фреймы (капча, платёжные виджеты, реклама) не лезем.
      if (url.startsWith('about:')) return true;
      if (isTikTokUrl(url)) return true;
      return frame.origin === mainOrigin;
    });
  } catch {
    return [];
  }
}

function resolveValue(value) {
  return typeof value === 'function' ? value() : value || '';
}

const NATIVE_NAV_MARK = 'data-octo-native-sidenav';

const NATIVE_NAV_FLUSH_MARK = 'data-octo-native-nav-flush';

const NATIVE_NAV_WIDE_MARK = 'data-octo-native-nav-wide';

const NATIVE_NAV_POS_MARK = 'data-octo-native-nav-pos';

const NATIVE_NAV_GRID_MARK = 'data-octo-native-nav-grid';

const NATIVE_NAV_CHAT_KEEP_INSET_MARK = 'data-octo-chat-keep-inset';

const ORPHAN_TIP_MARK = 'data-octo-orphaned-tip';

const NATIVE_NAV_HIDE_CSS = fs.readFileSync(
  path.join(__dirname, 'css', 'native-nav-hide.css'),
  'utf8',
);

const VIDEO_NO_SELECT_CSS = fs.readFileSync(
  path.join(__dirname, 'css', 'video-no-select.css'),
  'utf8',
);

const NATIVE_NAV_RUN_SRC = fs.readFileSync(
  path.join(__dirname, 'runtime', 'native-nav-hide.js'),
  'utf8',
);
const NATIVE_NAV_MARKS = {
  NATIVE_NAV_MARK,
  NATIVE_NAV_FLUSH_MARK,
  NATIVE_NAV_WIDE_MARK,
  NATIVE_NAV_POS_MARK,
  NATIVE_NAV_GRID_MARK,
  NATIVE_NAV_CHAT_KEEP_INSET_MARK,
  ORPHAN_TIP_MARK,
};
const NATIVE_NAV_HIDE_JS = `(${NATIVE_NAV_RUN_SRC})(${JSON.stringify(NATIVE_NAV_MARKS)})`;

const LOW_SPEC_PAGE_CSS = fs.readFileSync(path.join(__dirname, 'css', 'low-spec.css'), 'utf8');

/**
 * Тёмная тема сайта.
 *
 * TikTok хранит выбор темы в cookie, а провайдер styled-components в чате
 * (`web_dm`) читает `isDark` только при монтировании. Поэтому тему включаем
 * cookie до загрузки страницы, а не CSS поверх документа: тогда перекрашиваются
 * и сообщения, и панели эмодзи, и меню, и системные диалоги сайта.
 *
 * Значения повторяют то, что выставляет сам сайт при ручном выборе темы:
 * `theme_source` — выбранная тема, `theme_manual` — признак ручного выбора,
 * `theme` — тема текущей страницы. Cookie живут 300 дней, как и у TikTok.
 */
const SITE_URL = 'https://www.tiktok.com/';

const THEME_MAX_AGE = 300 * 24 * 60 * 60;

const THEME_COOKIES = [
  { name: 'tiktok_webapp_theme_manual', value: '1' },
  { name: 'tiktok_webapp_theme_source', value: 'dark' },
  { name: 'tiktok_webapp_theme', value: 'dark' },
];

// Доменную cookie получают все поддомены: Business Suite и служебные экраны
// TikTok живут не на www и иначе остаются светлыми.
const THEME_TARGETS = [
  { url: SITE_URL },
  { url: 'https://tiktok.com/' },
  { url: SITE_URL, domain: '.tiktok.com' },
];

async function removeThemeCookies(ses) {
  let cookies = [];
  try {
    cookies = await ses.cookies.get({});
  } catch {
    return;
  }

  const names = new Set(THEME_COOKIES.map((cookie) => cookie.name));
  await Promise.all(
    cookies
      .filter((cookie) => names.has(cookie.name))
      .map((cookie) => {
        const host = String(cookie.domain || 'www.tiktok.com').replace(/^\./, '');
        return ses.cookies
          .remove(`https://${host}${cookie.path || '/'}`, cookie.name)
          .catch(() => {});
      }),
  );
}

async function syncThemeCookies(ses, enabled) {
  if (!ses) return;
  if (!enabled) {
    await removeThemeCookies(ses);
    return;
  }

  const expirationDate = Math.floor(Date.now() / 1000) + THEME_MAX_AGE;
  await Promise.all(
    THEME_COOKIES.flatMap(({ name, value }) =>
      THEME_TARGETS.map((target) =>
        ses.cookies
          .set({
            ...target,
            name,
            value,
            expirationDate,
            secure: true,
            sameSite: 'lax',
          })
          .catch(() => {
            /* cookie jar может быть недоступен в тестовом профиле */
          }),
      ),
    ),
  );
}

/**
 * Правая колонка страницы видео.
 *
 * На десктопе TikTok всегда держит справа панель с вкладками «Комментарии» и
 * «Вам может понравиться», даже когда комментарии не нужны. Прячем её и
 * освобождаем место ролику; значок комментариев возвращает панель, а Esc,
 * повторный клик по значку или переход на другой ролик снова её убирают.
 * Скрываем только контейнер страницы видео, чтобы лента и чат не менялись.
 */
const COMMENTS_PANEL_MARK = 'data-octo-comments-panel';

const COMMENTS_PANEL_CSS = fs.readFileSync(
  path.join(__dirname, 'css', 'comments-panel.css'),
  'utf8',
);

const COMMENTS_PANEL_RUN_SRC = fs.readFileSync(
  path.join(__dirname, 'runtime', 'comments-panel.js'),
  'utf8',
);
const COMMENTS_PANEL_JS = `(${COMMENTS_PANEL_RUN_SRC})(${JSON.stringify(COMMENTS_PANEL_MARK)})`;

const COMMENTS_PANEL_CLEANUP_JS = `(() => {
  if (window.__octoCommentsPanel) {
    window.__octoCommentsPanel.stop();
    return;
  }
  if (document.documentElement) {
    document.documentElement.removeAttribute('${COMMENTS_PANEL_MARK}');
  }
})()`;

const RAINBOW_HUE_ATTR = 'data-octo-rainbow';

const RAINBOW_CLEANUP_JS = `(() => {
  if (window.__octoRainbow) {
    window.__octoRainbow.stop();
    return;
  }
  if (document.documentElement) {
    document.documentElement.removeAttribute('${RAINBOW_HUE_ATTR}');
    document.documentElement.style.removeProperty('--octo-hue');
  }
})()`;

module.exports = {
  PROMO_MARK,
  PROMO_JS,
  PROMO_CLEANUP_JS,
  brandScript,
  BRAND_CLEANUP_JS,
  SCROLLBAR_CSS,
  shadowFontRule,
  siteFontCss,
  frameInjectionScript,
  framesOf,
  resolveValue,
  NATIVE_NAV_HIDE_CSS,
  VIDEO_NO_SELECT_CSS,
  NATIVE_NAV_HIDE_JS,
  LOW_SPEC_PAGE_CSS,
  syncThemeCookies,
  COMMENTS_PANEL_CSS,
  COMMENTS_PANEL_JS,
  COMMENTS_PANEL_CLEANUP_JS,
  RAINBOW_HUE_ATTR,
  RAINBOW_CLEANUP_JS,
};
