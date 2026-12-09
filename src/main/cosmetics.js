'use strict';

/**
 * Косметический слой.
 *
 * Мы не трогаем трафик и не подменяем поведение сайта: только прячем
 * бесполезные в десктоп-клиенте промо-блоки и приводим мелочи (скроллбары,
 * лишние разделы навигации) к виду приложения.
 *
 * Правила применяются поверх документа сайта как user-origin CSS, поэтому
 * перебивают стили TikTok без !important на каждый селектор. Текстовые промо
 * нельзя выбрать CSS'ом — их помечает маленький скрипт в контексте страницы,
 * а прячет уже наше правило по атрибуту.
 */

const fs = require('node:fs');
const path = require('node:path');

const { BrowserWindow, ipcMain, nativeTheme } = require('electron');
const { ctx, setCosmeticsState, pushState } = require('./app-context');
const { readState, writeState } = require('./store');
const { COSMETIC_RULES } = require('./cosmetic-catalog');
const { evalInPage } = require('./page-eval');
const { isTikTokUrl } = require('./shared');
const autoTheme = require('./auto-theme');
const badges = require('./badges');
const videoDate = require('./video-date');
const i18n = require('./i18n');
const md3Site = require('./md3-site');
const logger = require('./logger');
const { EMOJI_SCRIPT } = require('./tiktok-emoji');
const {
  getPaletteTokens,
  getIridescentCssTokens,
  listPalettes,
  RAINBOW_PRESETS,
  normalizeHex,
  normalizePaletteId,
  normalizeCustomTheme,
  normalizeRainbowConfig,
} = require('./md3-palettes');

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

const PROMO_JS = `(() => {
  const MARK = '${PROMO_MARK}';
  const LABELS = new Set(${JSON.stringify(PROMO_LABELS)});
  const norm = (value) => (value || '')
    .replace(/\\u00a0/g, ' ')
    .replace(/\\s+/g, ' ')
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
  const scheduleScan = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      scan();
    }, 400);
  };

  // Промо дорисовывается лениво: следим за сайдбаром целиком, а по body —
  // только за узлами, похожими на баннер (иначе скан на каждое видео).
  const looksLikePromo = (node) => {
    if (node.nodeType !== 1 || node.childElementCount > 40) return false;
    const cls = node.getAttribute('class') || '';
    if (/promo|banner|download|sidenav|sidebar/i.test(cls)) return true;
    return /скачать|download|get app|open app|открыть в приложении|open in app|watch in app/i.test(
      node.textContent || '',
    );
  };

  if (document.body) {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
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
      if (timer) clearTimeout(timer);
      document.querySelectorAll('[' + MARK + ']').forEach((el) => el.removeAttribute(MARK));
      delete window.__octoPromo;
    },
  };

  scan();
  return 1;
})()`;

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
  full: path.join(__dirname, '../renderer/assets/octo-logo-full.png'),
  mark: path.join(__dirname, '../renderer/assets/octo-logo-mark.png'),
};

function dataUri(file) {
  try {
    return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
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

const SCROLLBAR_CSS = `
  * {
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.26) transparent;
  }
  ::-webkit-scrollbar {
    width: 10px;
    height: 10px;
  }
  ::-webkit-scrollbar-track {
    background: transparent;
  }
  ::-webkit-scrollbar-thumb {
    border: 2px solid transparent;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.24);
    background-clip: content-box;
  }
  ::-webkit-scrollbar-thumb:hover {
    background: rgba(255, 255, 255, 0.36);
    background-clip: content-box;
  }
  ::-webkit-scrollbar-corner {
    background: transparent;
  }
`;

const FONT_CSS_FILE = path.join(__dirname, '../renderer/fonts.css');
const FONT_DIR = path.join(__dirname, '../renderer/assets/fonts');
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

function documentFontRule() {
  return `html, body, body :not(svg):not(svg *) { font-family: ${FONT_STACK} !important; }
input, textarea, select { font-family: ${FONT_STACK} !important; }`;
}

function shadowFontRule() {
  return `:host, :host *:not(svg):not(svg *) { font-family: ${FONT_STACK} !important; }
input, textarea, select { font-family: ${FONT_STACK} !important; }`;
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

  if (!hasShadowHook || prevShadowCss !== SHADOW_CSS) {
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
        install(element.shadowRoot, SHADOW_CSS, SHADOW_ID);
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
        install(root, window.__octoShadowCssValue || '', SHADOW_ID);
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

// Нативное левое меню TikTok скрываем полностью — его заменяет собственное
// боковое меню приложения. DOM-элементы остаются в странице, чтобы SPA-переходы
// и определение профиля продолжали работать. Помимо самого меню убираем его
// обёртки, пустые левые распорки, мёртвые колонки grid и левые отступы ленты.
const CHAT_PANE_LAYOUT_CSS =
  '[data-octo-md3-chat-layout="sidebar"], [data-octo-md3-chat-layout="list"], [data-octo-md3-chat-layout="main"], [data-octo-md3-chat-layout="frame"]';

const NATIVE_NAV_CHAT_GUARD_CSS = `${CHAT_PANE_LAYOUT_CSS}, [data-e2e="chat-list-item"], [data-e2e="message-input-area"], [class*="SessionList" i], [class*="ConversationList" i], [class*="DivConversationList" i], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i], [class*="DivInboxList" i]`;

const NATIVE_NAV_HIDE_CSS = `
  :is(
    [class*="DivSideNavContainer"],
    [class*="SideNavContainer"],
    [class*="DivSideNavPlaceholder"],
    [class*="SideNavPlaceholder"]
  ):not(
    ${NATIVE_NAV_CHAT_GUARD_CSS},
    [class*="DivChatMain" i],
    [class*="DivChatBox" i],
    [class*="IMProvider" i],
    [class*="ChatSideNavContainer" i],
    [class*="InboxSideNavContainer" i],
    [class*="MessageSideNavContainer" i],
    [class*="IMSideNavContainer" i],
    [data-octo-md3-chat-layout="sidebar"] *,
    [data-octo-md3-chat-layout="list"] *,
    [data-octo-md3-chat-layout="main"] *,
    [data-octo-md3-chat-layout="frame"] *,
    [class*="SessionList" i] *,
    [class*="ConversationList" i] *,
    [class*="ChatList" i] *,
    [class*="MessageList" i] *,
    [class*="InboxList" i] *,
    :has(${NATIVE_NAV_CHAT_GUARD_CSS}, [class*="DivChatMain" i], [class*="DivChatBox" i], [class*="IMProvider" i])
  ),
  [data-octo-md3-surface="sidenav"],
  [${NATIVE_NAV_MARK}="1"] {
    display: none !important;
  }
  :is(
    [class*="DivBodyContainer"],
    [class*="DivLayoutContainer"],
    [class*="DivMainContainer"]
  ):not([data-octo-md3-chat-clear]):not([${NATIVE_NAV_CHAT_KEEP_INSET_MARK}="1"]),
  [${NATIVE_NAV_FLUSH_MARK}="1"] {
    margin-inline-start: 0 !important;
    padding-inline-start: 0 !important;
  }
  [${NATIVE_NAV_WIDE_MARK}="block"] {
    width: 100% !important;
    max-width: none !important;
  }
  [${NATIVE_NAV_WIDE_MARK}="flex"] {
    flex: 1 1 0% !important;
    min-width: 0 !important;
    width: auto !important;
    max-width: none !important;
  }
  [${NATIVE_NAV_POS_MARK}="1"] {
    inset-inline-start: 0 !important;
  }
  [${NATIVE_NAV_GRID_MARK}="parent"] {
    grid-template-columns: minmax(0, 1fr) !important;
  }
  [${NATIVE_NAV_GRID_MARK}="child"] {
    grid-column: 1 / -1 !important;
  }
  [${ORPHAN_TIP_MARK}="1"] {
    visibility: hidden !important;
    opacity: 0 !important;
    pointer-events: none !important;
  }
`;

// Видеоплеер и его кликабельные подложки не должны выделяться синим при
// двойном клике, случайном перетаскивании или Ctrl+A. Текстовые блоки
// рядом (описание, автор, комментарии, поля ввода) остаются выделяемыми.
const VIDEO_NO_SELECT_CSS = `
  video,
  xg-video-container,
  [class*="DivBasicPlayerWrapper"],
  [class*="DivVideoWrapper"],
  [class*="DivPlayerContainer"],
  [class*="DivVideoPlayer"],
  [class*="PlayerWrapper"],
  [class*="xgplayer"],
  [class*="PlayOverlay"],
  [class*="VideoMask"],
  [class*="ClickArea"],
  [class*="DivLivePlayer"],
  [class*="LivePlayer"],
  [data-octo-md3-surface="video-stage"],
  [data-octo-md3-surface="player-controls"],
  [data-octo-md3-surface="player-controls-wrap"],
  [data-octo-md3-surface="player-seekbar"],
  [class*="DivVideoControlBottom"],
  [class*="DivPlayerControls"],
  [class*="DivBottomControls"],
  [class*="DivMediaControl"],
  [class*="DivControlBottom"],
  :where(div:not([id="app"]):not([id="root"]):has(> video)) {
    user-select: none !important;
    -webkit-user-select: none !important;
  }

  video,
  [class*="DivBasicPlayerWrapper"] img,
  [class*="DivVideoWrapper"] img,
  [data-octo-md3-surface="video-stage"] img,
  :where(div:not([id="app"]):not([id="root"]):has(> video)) > img {
    -webkit-user-drag: none !important;
  }

  video::selection,
  [class*="DivBasicPlayerWrapper"]::selection,
  [class*="DivVideoWrapper"]::selection,
  [class*="xgplayer"]::selection,
  [class*="PlayOverlay"]::selection,
  [class*="VideoMask"]::selection,
  [class*="ClickArea"]::selection,
  [data-octo-md3-surface="video-stage"]::selection {
    background: transparent !important;
    background-color: transparent !important;
  }

  :is(
    input,
    textarea,
    [contenteditable=""],
    [contenteditable="true"],
    [contenteditable="plaintext-only"],
    [data-e2e="video-desc"],
    [data-e2e="browse-video-desc"],
    [data-e2e="video-author-uniqueid"],
    [data-e2e="browse-username"],
    [data-e2e="browse-music"],
    [data-e2e*="comment-level"],
    [class*="DivVideoInfo"],
    [class*="DivDescription"],
    [class*="DivCommentList"],
    [class*="DivCommentItem"]
  ):not(button):not([role="button"]),
  :is(
    [data-e2e="video-desc"],
    [data-e2e="browse-video-desc"],
    [data-e2e="video-author-uniqueid"],
    [data-e2e="browse-username"],
    [data-e2e="browse-music"],
    [data-e2e*="comment-level"],
    [class*="DivVideoInfo"],
    [class*="DivDescription"],
    [class*="DivCommentList"],
    [class*="DivCommentItem"]
  ) :where(span, p, a, strong, div, h1, h2, h3, h4):not(button):not([role="button"]):not([class*="Button" i]) {
    user-select: text !important;
    -webkit-user-select: text !important;
  }
`;

const NATIVE_NAV_HIDE_JS = `(() => {
  const MARK = '${NATIVE_NAV_MARK}';
  const FLUSH = '${NATIVE_NAV_FLUSH_MARK}';
  const WIDE = '${NATIVE_NAV_WIDE_MARK}';
  const POS = '${NATIVE_NAV_POS_MARK}';
  const GRID = '${NATIVE_NAV_GRID_MARK}';
  const KEEP_CHAT_INSET = '${NATIVE_NAV_CHAT_KEEP_INSET_MARK}';
  const ORPHAN_TIP = '${ORPHAN_TIP_MARK}';
  // Сам чат: список переписок, поле ввода, обёртки IM. Внутри них пункты ленты
  // не ищем — это ссылки в сообщениях, а не меню.
  const CHAT_CONTENT_GUARD =
    '[data-e2e="chat-list-item"], [data-e2e="message-input-area"], [class*="SessionList" i], [class*="ConversationList" i], [class*="DivConversationList" i], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i], [class*="DivInboxList" i], [class*="ChatSideNavContainer" i], [class*="InboxSideNavContainer" i], [class*="MessageSideNavContainer" i], [class*="IMSideNavContainer" i]';
  // Колонки, размеченные MD3 (sidebar/list/main/frame), — только раскладка: TikTok
  // кладёт рельс меню в одну обёртку со списком переписок, и эта обёртка получает
  // chat-layout="sidebar". Такие колонки не прячем целиком (CHAT_CONTAINER_GUARD),
  // но рельс внутри них — прячем, поэтому для closest() их не учитываем.
  const CHAT_GUARD =
    '[data-octo-md3-chat-layout="sidebar"], [data-octo-md3-chat-layout="list"], [data-octo-md3-chat-layout="main"], [data-octo-md3-chat-layout="frame"], ' +
    CHAT_CONTENT_GUARD;
  const CHAT_CONTAINER_GUARD =
    CHAT_GUARD +
    ', [class*="DivChatMain" i], [class*="DivChatBox" i], [class*="ChatArea" i], [class*="IMProvider" i]';
  const FEED_ONLY_ANCHORS =
    '[data-e2e="nav-foryou"], [data-e2e="nav-explore"], [data-e2e="nav-following"], [data-e2e="nav-friends"], a[href="/foryou"], a[href="/explore"], a[href="/following"], a[href="/friends"]';
  const isChatRoute = () =>
    /^\\/(?:messages|inbox|business-suite|tiktokstudio|creator-center)(?:\\/|$)/i.test(
      location.pathname,
    ) || /(^|\\.)business\\.tiktok\\.com$/i.test(location.hostname);
  const CONTENT_GUARD =
    'main, [role="main"], [id^="main-content-"], header, [role="banner"], .live-room-container, [data-e2e="live-room-content"], video, iframe';
  const ROOT_SELECTOR =
    'main:not([id^="octo-"]), [role="main"]:not([id^="octo-"]), [id^="main-content-"], [class*="DivMainContainer"], [class*="DivFeedContainer"], [class*="DivRecommendList"], [class*="OneColumn"], [class*="DivColumnContainer"], .live-room-container, [data-e2e="live-room-content"]';
  const FALLBACK_ITEM_SELECTOR =
    '[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [class*="DivItemContainerV2"], [class*="DivBasicPlayerWrapper"]';
  const CARD_GRID_GUARD =
    '[data-e2e="user-post-item"], [data-e2e="user-post-item-list"], [data-e2e="favorites-item"], [data-e2e="favorites-item-list"], [data-e2e="explore-item"], [data-e2e="explore-item-list"], [data-e2e="search_top-item"], [data-e2e="search-card-desc"], [class*="DivItemContainer"], [class*="DivVideoFeed"], [class*="DivVideoCard"], [class*="DivExploreCard"], [class*="DivLiveCard"]';
  const MAIN_SHELL_CANDIDATE =
    'main, [role="main"], [id^="main-content-"], [class*="DivMainContainer"], [class*="DivBodyContainer"], [class*="DivLayoutContainer"], [class*="DivFeedContainer"], [class*="DivRecommendList"], [class*="OneColumn"], .live-room-container, [data-e2e="live-room-content"]';

  let scanning = false;
  let lastScanAt = 0;
  let dirtyWhileHidden = false;

  const setAttr = (el, name, val) => {
    if (el.getAttribute(name) !== val) el.setAttribute(name, val);
  };

  const delAttr = (el, name) => {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  };

  const isOctoEl = (el) =>
    Boolean(
      el &&
        typeof el.getAttribute === 'function' &&
        (el.getAttribute('id') || '').startsWith('octo-'),
    );

  const clearFlushAttrs = () => {
    for (const attr of [FLUSH, WIDE, POS, GRID]) {
      document.querySelectorAll('[' + attr + ']').forEach((el) => delAttr(el, attr));
    }
  };

  const isVisibleBox = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  };

  const EXPLICIT_NAV_SELECTOR =
    '[class*="DivSideNavContainer"], [class*="SideNavContainer"], [class*="DivSideNavPlaceholder"], [class*="SideNavPlaceholder"]';

  const isEmptySpacer = (el) => {
    if (!el || el.nodeType !== 1 || isOctoEl(el)) return false;
    if (
      el.matches(
        'header, [role="banner"], [role="dialog"], [aria-modal="true"], ' +
          CONTENT_GUARD +
          ', ' +
          CHAT_GUARD,
      ) ||
      el.querySelector(
        'header, [role="banner"], [role="dialog"], [aria-modal="true"], ' +
          CONTENT_GUARD +
          ', ' +
          CHAT_GUARD,
      )
    ) {
      return false;
    }
    if ((el.textContent || '').trim().length > 0) {
      const elHidden = getComputedStyle(el).display === 'none';
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        if (node.nodeValue && node.nodeValue.trim().length > 0) {
          const parent = node.parentElement;
          if (parent) {
            if (elHidden) {
              const nav = parent.closest(EXPLICIT_NAV_SELECTOR);
              if (!nav || !el.contains(nav)) return false;
            } else if (isVisibleBox(parent)) {
              return false;
            }
          }
        }
        node = walker.nextNode();
      }
    }
    for (const child of el.querySelectorAll(
      'video, iframe, canvas, img, svg, input, textarea, select, [contenteditable="true"], button, a[href]',
    )) {
      if (isVisibleBox(child)) return false;
    }
    return true;
  };

  const CARD_CHILD_SELECTOR =
    ':scope > [data-e2e="user-post-item"], :scope > [data-e2e="favorites-item"], :scope > [data-e2e="explore-item"], :scope > [data-e2e="search_top-item"], :scope > [class*="DivItemContainer"]';
  const isCardGridOrItem = (el, parent) =>
    el.matches(CARD_GRID_GUARD) ||
    Boolean(el.querySelector(CARD_CHILD_SELECTOR)) ||
    Boolean(parent && (parent.matches(CARD_GRID_GUARD) || parent.querySelector(CARD_CHILD_SELECTOR)));

  const hasVisibleSideSibling = (el, parent, isRtl, side) => {
    if (!parent) return false;
    const er = el.getBoundingClientRect();
    for (const sib of parent.children) {
      if (sib === el || isOctoEl(sib) || sib.getAttribute(MARK) === '1') continue;
      if (!isVisibleBox(sib) || isEmptySpacer(sib)) continue;
      const sr = sib.getBoundingClientRect();
      if (side === 'start') {
        const onStart = isRtl ? sr.left >= er.right - 20 : sr.right <= er.left + 20;
        if (onStart) return true;
      } else {
        const onEnd = isRtl ? sr.right <= er.left + 20 : sr.left >= er.right - 20;
        if (onEnd) return true;
      }
    }
    return false;
  };

  const GUARD_SELF_SELECTOR =
    '[role="dialog"], [aria-modal="true"], ' + CONTENT_GUARD + ', ' + CHAT_CONTAINER_GUARD;
  const GUARD_ANCESTOR_SELECTOR =
    '[role="dialog"], [aria-modal="true"], header, [role="banner"], ' + CHAT_CONTENT_GUARD;
  const GUARD_INNER_SELECTOR =
    GUARD_SELF_SELECTOR + ', iframe[src*="business"], iframe[src*="messages"]';

  const isGuardedNav = (el) =>
    !el ||
    el.nodeType !== 1 ||
    isOctoEl(el) ||
    el.matches(GUARD_SELF_SELECTOR) ||
    Boolean(el.closest(GUARD_ANCESTOR_SELECTOR)) ||
    Boolean(el.querySelector(GUARD_INNER_SELECTOR));

  const countAnchorsIn = (container, selector) =>
    Array.from(container.querySelectorAll(selector)).filter(
      (el, _idx, all) =>
        !all.some((other) => other !== el && other.contains(el)) &&
        !el.closest('[role="dialog"], [aria-modal="true"], header, [role="banner"], ' + CHAT_CONTENT_GUARD),
    ).length;

  const hasNonNavContent = (wrapper, innerNavs) => {
    const insideInnerNav = (node) => innerNavs.some((nav) => nav.contains(node));
    const walker = document.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (node.nodeValue && node.nodeValue.trim().length > 0) {
        const parent = node.parentElement;
        if (parent && !insideInnerNav(parent) && getComputedStyle(parent).display !== 'none') {
          return true;
        }
      }
      node = walker.nextNode();
    }
    for (const child of wrapper.querySelectorAll(
      'video, iframe, canvas, img, svg, input, textarea, select, [contenteditable="true"], button, a[href]',
    )) {
      if (!insideInnerNav(child) && getComputedStyle(child).display !== 'none') {
        return true;
      }
    }
    return false;
  };

  const scan = () => {
    if (scanning) return;
    if (!document.documentElement) return;
    scanning = true;
    lastScanAt = Date.now();
    try {
      const vw = window.innerWidth || document.documentElement?.clientWidth || 0;
      const isRtl =
        getComputedStyle(document.documentElement).direction === 'rtl' ||
        (document.body && getComputedStyle(document.body).direction === 'rtl');
      const startEdge = (r) => (isRtl ? vw - r.right : r.left);
      const chatRoute = isChatRoute();
      const activeMarked = new Set();

      const anchorSelector = chatRoute
        ? FEED_ONLY_ANCHORS
        : '[data-e2e^="nav-"], a[href="/foryou"], a[href="/explore"], a[href="/following"], a[href="/friends"], a[href="/live"], a[href="/upload"]';
      const minAnchors = chatRoute ? 3 : 2;
      const anchors = Array.from(document.querySelectorAll(anchorSelector)).filter((el, _idx, all) => {
        if (all.some((other) => other !== el && other.contains(el))) return false;
        if (el.closest(CHAT_CONTENT_GUARD)) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && startEdge(r) <= 320;
      });

      if (anchors.length >= minAnchors) {
        for (const anchor of anchors) {
          if (anchor.closest('[role="dialog"], [aria-modal="true"], header, [role="banner"]')) {
            continue;
          }
          let cur = anchor.parentElement;
          let picked = null;
          while (
            cur &&
            cur !== document.body &&
            cur !== document.documentElement &&
            cur.id !== 'app' &&
            cur.id !== 'root'
          ) {
            if (
              cur.matches(CONTENT_GUARD + ', ' + CHAT_CONTAINER_GUARD) ||
              cur.querySelector(
                CONTENT_GUARD +
                  ', iframe[src*="business"], iframe[src*="messages"], ' +
                  CHAT_CONTAINER_GUARD,
              )
            ) {
              break;
            }
            const rect = cur.getBoundingClientRect();
            if (rect.width > 360) break;
            if (startEdge(rect) <= 24 && rect.width >= 40 && rect.height >= 260) {
              let count = 0;
              for (const a of anchors) {
                if (cur.contains(a)) count += 1;
              }
              if (count >= minAnchors) picked = cur;
            }
            cur = cur.parentElement;
          }
          if (picked) {
            setAttr(picked, MARK, '1');
            activeMarked.add(picked);
          }
        }
      }

      // Уже скрытое по MARK="1" меню и его обёртки имеют размер 0×0, поэтому на
      // повторных сканах (чат трансляций, смена видео) сохраняем пометку без
      // проверки видимых размеров, пока внутри остаются якоря меню и нет чата/контента.
      const explicitHiddenNavs = Array.from(
        document.querySelectorAll(EXPLICIT_NAV_SELECTOR + ', [' + MARK + '="1"]'),
      ).filter((el) => !isGuardedNav(el));

      for (const prev of document.querySelectorAll('[' + MARK + '="1"]')) {
        if (activeMarked.has(prev) || isGuardedNav(prev)) continue;
        const innerNavs = explicitHiddenNavs.filter(
          (cand) =>
            cand !== prev &&
            prev.contains(cand) &&
            (activeMarked.has(cand) ||
              cand.matches(EXPLICIT_NAV_SELECTOR) ||
              countAnchorsIn(cand, anchorSelector) >= minAnchors),
        );
        if (innerNavs.length > 0) {
          if (!hasNonNavContent(prev, innerNavs)) activeMarked.add(prev);
          continue;
        }
        if (
          prev.matches(EXPLICIT_NAV_SELECTOR) ||
          countAnchorsIn(prev, anchorSelector) >= minAnchors ||
          (!chatRoute && isEmptySpacer(prev))
        ) {
          activeMarked.add(prev);
        }
      }

      // Скрываем обёртки уже спрятанного по CSS сайдбара (иначе пустой контейнер
      // шириной 240 px оставляет полосу фона слева от ленты).
      for (const nav of document.querySelectorAll(
        EXPLICIT_NAV_SELECTOR + ', [data-octo-md3-surface="sidenav"], [' + MARK + '="1"]',
      )) {
        if (isGuardedNav(nav)) continue;
        const isExplicitNav =
          activeMarked.has(nav) ||
          nav.matches(EXPLICIT_NAV_SELECTOR + ', [data-octo-md3-surface="sidenav"]');
        if (!isExplicitNav && !isEmptySpacer(nav)) continue;
        let cur = nav.parentElement;
        while (
          cur &&
          cur !== document.body &&
          cur !== document.documentElement &&
          cur.id !== 'app' &&
          cur.id !== 'root'
        ) {
          const rect = cur.getBoundingClientRect();
          if (rect.width > 360) break;
          if (rect.width >= 40 && rect.height >= 240 && startEdge(rect) <= 24 && isEmptySpacer(cur)) {
            setAttr(cur, MARK, '1');
            activeMarked.add(cur);
            cur = cur.parentElement;
          } else {
            break;
          }
        }
      }

      if (chatRoute) {
        document.querySelectorAll('[' + MARK + ']').forEach((node) => {
          if (!activeMarked.has(node)) delAttr(node, MARK);
        });
        clearFlushAttrs();
        const hasFixedChatPanel = Array.from(
          document.querySelectorAll('div, nav, aside, section'),
        ).some((el) => {
          if (isOctoEl(el) || el.getAttribute(MARK) === '1' || !isVisibleBox(el)) return false;
          if (el.closest('header, [role="banner"], [role="dialog"], [role="menu"]')) return false;
          const st = getComputedStyle(el);
          if (st.position !== 'fixed' && st.position !== 'absolute') return false;
          const r = el.getBoundingClientRect();
          if (startEdge(r) > 120 || r.width < 36 || r.width > 460 || r.height < 200) return false;
          return !el.matches('[class*="DivChatMain" i], [class*="ChatArea" i]');
        });
        document
          .querySelectorAll(
            '[class*="DivBodyContainer"], [class*="DivLayoutContainer"], [class*="DivMainContainer"]',
          )
          .forEach((node) => {
            if (hasFixedChatPanel) setAttr(node, KEEP_CHAT_INSET, '1');
            else delAttr(node, KEEP_CHAT_INSET);
          });
        return;
      }
      document
        .querySelectorAll('[' + KEEP_CHAT_INSET + ']')
        .forEach((node) => delAttr(node, KEEP_CHAT_INSET));

      let contentRoots = Array.from(document.querySelectorAll(ROOT_SELECTOR)).filter((el) => {
        if (
          isOctoEl(el) ||
          el.closest(
            '[role="dialog"], [aria-modal="true"], [role="menu"], [role="tooltip"], ' +
              CHAT_CONTAINER_GUARD,
          ) ||
          el.matches(CHAT_CONTAINER_GUARD)
        ) {
          return false;
        }
        const r = el.getBoundingClientRect();
        return r.width >= 200 && r.height >= 200;
      });
      if (!contentRoots.length) {
        contentRoots = Array.from(document.querySelectorAll(FALLBACK_ITEM_SELECTOR)).filter((el) => {
          if (
            isOctoEl(el) ||
            el.closest(
              '[role="dialog"], [aria-modal="true"], [role="menu"], [role="tooltip"], ' +
                CHAT_CONTAINER_GUARD,
            ) ||
            el.matches(CHAT_CONTAINER_GUARD)
          ) {
            return false;
          }
          const r = el.getBoundingClientRect();
          return r.width >= 200 && r.height >= 200;
        });
      }

      const activeFlush = new Set();
      const activeWide = new Set();
      const activePos = new Set();
      const activeGrid = new Set();

      for (const rootEl of contentRoots) {
        let el = rootEl;
        while (el && el !== document.body && el !== document.documentElement) {
          if (
            isOctoEl(el) ||
            el.matches('[role="dialog"], [aria-modal="true"], [role="menu"], [role="tooltip"]')
          ) {
            break;
          }
          const er = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          const parent = el.parentElement;
          const pst = parent ? getComputedStyle(parent) : null;
          const pr = parent ? parent.getBoundingClientRect() : null;

          const startDist = isRtl ? vw - er.right : er.left;
          const endDist = isRtl ? er.left : vw - er.right;
          const parentStartDist = pr ? (isRtl ? pr.right - er.right : er.left - pr.left) : startDist;
          const parentEndDist = pr ? (isRtl ? er.left - pr.left : pr.right - er.right) : endDist;

          const startMargin = parseFloat(isRtl ? st.marginRight : st.marginLeft) || 0;
          const endMargin = parseFloat(isRtl ? st.marginLeft : st.marginRight) || 0;
          const startPad = parseFloat(isRtl ? st.paddingRight : st.paddingLeft) || 0;
          const endPad = parseFloat(isRtl ? st.paddingLeft : st.paddingRight) || 0;

          if (parent && parent !== document.documentElement && startDist >= 40) {
            for (const sib of parent.children) {
              if (sib === el || isOctoEl(sib)) continue;
              if (sib.getAttribute(MARK) === '1') {
                if (isEmptySpacer(sib)) activeMarked.add(sib);
                continue;
              }
              const sr = sib.getBoundingClientRect();
              const sibStart = isRtl ? vw - sr.right : sr.left;
              const sibEnd = isRtl ? vw - sr.left : sr.right;
              if (
                sibStart <= 24 &&
                sibEnd <= startDist + 24 &&
                sr.width >= 40 &&
                sr.width <= 360 &&
                sr.height >= 240 &&
                isEmptySpacer(sib)
              ) {
                setAttr(sib, MARK, '1');
                activeMarked.add(sib);
              }
            }
          }

          const isCardLayout = isCardGridOrItem(el, parent);
          const hasStartSib = hasVisibleSideSibling(el, parent, isRtl, 'start');
          const hasEndSib = hasVisibleSideSibling(el, parent, isRtl, 'end');
          const parentStartPad = pst ? parseFloat(isRtl ? pst.paddingRight : pst.paddingLeft) || 0 : 0;
          const inParentStartDist = parentStartDist - parentStartPad;
          const isMainShellEl =
            el.matches(MAIN_SHELL_CANDIDATE) || Boolean(el.querySelector(MAIN_SHELL_CANDIDATE));

          if (
            parent &&
            pst &&
            pst.display === 'grid' &&
            !isCardLayout &&
            !hasStartSib &&
            !hasEndSib &&
            inParentStartDist >= 40
          ) {
            const tracks = pst.gridTemplateColumns.trim().split(/\\s+/);
            if (tracks.length === 2) {
              const firstTrack = parseFloat(isRtl ? tracks[tracks.length - 1] : tracks[0]) || 0;
              const secondTrack = parseFloat(isRtl ? tracks[0] : tracks[1]) || 0;
              if (
                firstTrack >= 40 &&
                firstTrack <= 360 &&
                (isMainShellEl || secondTrack >= Math.max(firstTrack + 40, 320))
              ) {
                const hasLeftContent = Array.from(parent.children).some((sib) => {
                  if (sib === el || isOctoEl(sib) || sib.getAttribute(MARK) === '1') {
                    return false;
                  }
                  if (!isVisibleBox(sib) || isEmptySpacer(sib)) return false;
                  const sr = sib.getBoundingClientRect();
                  const sibStartInParent =
                    (isRtl ? pr.right - sr.right : sr.left - pr.left) - parentStartPad;
                  return sibStartInParent <= firstTrack - 8;
                });
                if (!hasLeftContent) {
                  setAttr(parent, GRID, 'parent');
                  setAttr(el, GRID, 'child');
                  activeGrid.add(parent);
                  activeGrid.add(el);
                }
              }
            }
          }

          const wasFlushed = el.getAttribute(FLUSH) === '1';
          const wasWide = el.hasAttribute(WIDE);
          const wasPos = el.getAttribute(POS) === '1';
          const asymMargin = startMargin >= 48 && startMargin - endMargin >= 36;
          const asymPad = startPad >= 48 && startPad - endPad >= 36;
          const rightPinned =
            parentStartDist >= 48 &&
            parentEndDist <= 48 &&
            !hasStartSib &&
            !hasEndSib;

          if (!isCardLayout && (wasFlushed || asymMargin || asymPad || rightPinned)) {
            setAttr(el, FLUSH, '1');
            activeFlush.add(el);
            const isNarrow = pr && er.width < pr.width - 48;
            if (!hasStartSib && !hasEndSib && (wasWide || rightPinned || isNarrow)) {
              const wideMode =
                pst && pst.display.includes('flex') && !pst.flexDirection.startsWith('column')
                  ? 'flex'
                  : 'block';
              setAttr(el, WIDE, wideMode);
              activeWide.add(el);
            }
          }

          const posStart = parseFloat(isRtl ? st.right : st.left);
          if (
            !isCardLayout &&
            (wasPos ||
              ((st.position === 'relative' || st.position === 'absolute') &&
                Number.isFinite(posStart) &&
                posStart >= 48 &&
                startDist >= 48 &&
                endDist <= 48))
          ) {
            setAttr(el, POS, '1');
            activePos.add(el);
          }

          if (
            parent &&
            el.getAttribute(GRID) === 'child' &&
            parent.getAttribute(GRID) === 'parent' &&
            !isCardLayout &&
            !hasStartSib &&
            !hasEndSib &&
            isMainShellEl
          ) {
            activeGrid.add(el);
            activeGrid.add(parent);
          }

          el = parent;
        }
      }

      document.querySelectorAll('[' + MARK + ']').forEach((node) => {
        if (!activeMarked.has(node)) delAttr(node, MARK);
      });
      document.querySelectorAll('[' + FLUSH + ']').forEach((node) => {
        if (!activeFlush.has(node)) delAttr(node, FLUSH);
      });
      document.querySelectorAll('[' + WIDE + ']').forEach((node) => {
        if (!activeWide.has(node)) delAttr(node, WIDE);
      });
      document.querySelectorAll('[' + POS + ']').forEach((node) => {
        if (!activePos.has(node)) delAttr(node, POS);
      });
      document.querySelectorAll('[' + GRID + ']').forEach((node) => {
        if (!activeGrid.has(node)) delAttr(node, GRID);
      });

      // Портальные тултипы/поповеры TikTok («Предложения Киберпонедельника…»),
      // привязанные к скрытому левому сайдбару (rect = 0,0), улетают в левый верхний
      // угол поверх страницы. Прячем их через visibility/opacity, сохраняя координаты
      // для повторной проверки, если поповер позже переедет к видимому элементу.
      const hasHiddenNav = Boolean(
        document.querySelector(
          '[' + MARK + '="1"], [data-octo-md3-surface="sidenav"], [class*="DivSideNavContainer"]',
        ),
      );
      const tips = document.querySelectorAll(
        '[role="tooltip"], [class*="TUXTooltip-tooltip"], [class*="TUXTooltip-content"], [class*="TUXPopover-content"], [data-floating-ui-portal] > *',
      );
      for (const tip of tips) {
        if (
          isOctoEl(tip) ||
          tip.closest('[id^="octo-"], [role="dialog"], [aria-modal="true"]')
        ) {
          continue;
        }
        const tr = tip.getBoundingClientRect();
        let linkedToHidden = false;
        if (tip.id) {
          const safeId =
            typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
              ? CSS.escape(tip.id)
              : tip.id.replace(/[^a-zA-Z0-9_-]/g, '');
          const ref = safeId ? document.querySelector('[aria-describedby~="' + safeId + '"]') : null;
          if (ref) {
            const rr = ref.getBoundingClientRect();
            if (
              ref.closest('[' + MARK + '="1"], [data-octo-md3-surface="sidenav"], [class*="DivSideNavContainer"]') ||
              (rr.width === 0 && rr.height === 0)
            ) {
              linkedToHidden = true;
            }
          }
        }
        const pinnedCorner =
          hasHiddenNav &&
          tr.width > 0 &&
          tr.height > 0 &&
          tr.width < vw * 0.65 &&
          startEdge(tr) <= 24 &&
          tr.top <= 24;
        if (linkedToHidden || pinnedCorner) setAttr(tip, ORPHAN_TIP, '1');
        else delAttr(tip, ORPHAN_TIP);
      }
    } finally {
      scanning = false;
    }
  };

  if (!window.__octoNativeNavHide) {
    const IGNORE_MUTATION_SCOPE =
      '[class*="SeekBar"], [class*="ProgressBar"], [role="slider"], [data-octo-md3-surface="player-seekbar"], [data-octo-md3-surface="player-controls"], [class*="DivVideoControlBottom"], [class*="DivPlayerControls"], [class*="DivBottomControls"], [class*="DivMediaControl"], [class*="DivControlBottom"], [class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [class*="xgplayer"], [class*="DivBrowserModeContainer"], [class*="DivVideoDetailContainer"], [class*="Loading" i], [class*="Spinner" i], [data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [class*="DivItemContainerV2"], [class*="DivCommentList"]';
    const FEED_ADDED_IGNORE =
      'article[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [class*="DivItemContainerV2"], [class*="DivCommentItemContainer"]';
    const LAYOUT_ATTR_TARGET =
      '[' +
      MARK +
      '], [' +
      FLUSH +
      '], [' +
      WIDE +
      '], [' +
      POS +
      '], [' +
      GRID +
      '], [data-octo-md3-surface="sidenav"], [class*="SideNav"], [class*="Sidebar"], [class*="Layout"], [class*="MainContainer"], [class*="BodyContainer"], [role="tooltip"], [class*="TUXTooltip"], [class*="TUXPopover"], [data-floating-ui-portal]';
    const SKIP_ADDED_TAGS = new Set(['SVG', 'PATH', 'VIDEO', 'IMG', 'CANVAS']);
    let timer = null;
    const isUiOccluded = () =>
      document.visibilityState === 'hidden' ||
      Boolean(document.fullscreenElement) ||
      Boolean(document.documentElement?.hasAttribute('data-octo-pip'));
    const schedule = () => {
      if (isUiOccluded()) {
        dirtyWhileHidden = true;
        return;
      }
      if (timer || scanning) return;
      const elapsed = Date.now() - lastScanAt;
      const delay = elapsed < 400 ? Math.max(180, 400 - elapsed) : 180;
      timer = setTimeout(() => {
        timer = null;
        if (isUiOccluded()) {
          dirtyWhileHidden = true;
          return;
        }
        scan();
      }, delay);
    };
    const root = document.documentElement || document.body;
    if (root) {
      const obs = new MutationObserver((mutations) => {
        if (scanning) return;
        for (const m of mutations) {
          const t = m.target;
          if (t instanceof Element) {
            if (isOctoEl(t) || t.closest(IGNORE_MUTATION_SCOPE)) continue;
          }
          if (m.type === 'childList' && m.addedNodes.length) {
            for (const node of m.addedNodes) {
              if (
                node.nodeType === 1 &&
                !isOctoEl(node) &&
                !SKIP_ADDED_TAGS.has(node.tagName) &&
                !node.matches?.(FEED_ADDED_IGNORE) &&
                !(
                  node.querySelector &&
                  node.querySelector(FEED_ADDED_IGNORE) &&
                  !node.matches?.('nav, aside, [class*="SideNav"], [class*="Sidebar"]') &&
                  !node.querySelector('nav, aside, [class*="SideNav"], [class*="Sidebar"]')
                )
              ) {
                schedule();
                return;
              }
            }
            continue;
          }
          if (m.type === 'attributes' && t instanceof Element) {
            if (m.attributeName === 'data-octo-md3-chat-layout') {
              schedule();
              return;
            }
            if (
              t === document.documentElement ||
              t === document.body ||
              t.id === 'app' ||
              t.id === 'root' ||
              t.parentElement?.id === 'app' ||
              t.parentElement?.id === 'root' ||
              t.matches(LAYOUT_ATTR_TARGET)
            ) {
              schedule();
              return;
            }
          }
        }
      });
      obs.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'data-octo-md3-chat-layout'],
      });
    }
    const onOccludeResume = () => {
      if (!isUiOccluded() && dirtyWhileHidden) {
        dirtyWhileHidden = false;
        schedule();
      }
    };
    document.addEventListener('visibilitychange', onOccludeResume);
    document.addEventListener('fullscreenchange', onOccludeResume, true);
    document.addEventListener('octo-pip-change', onOccludeResume);
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('popstate', schedule, { passive: true });
    window.__octoNativeNavHide = { scan };
  }
  scan();
  return 1;
})()`;

let cachedDocKey = '';
let cachedDocCss = '';
let cachedShadowKey = '';
let cachedShadowCss = '';

const LOW_SPEC_PAGE_CSS = `
[data-octo-low-spec="1"] .octo-user-badge *,
[data-octo-low-spec="1"] .octo-badge-svg * {
  animation: none !important;
  transition: none !important;
}
[data-octo-low-spec="1"] #octo-badge-modal,
[data-octo-low-spec="1"] #octo-fs-nav button {
  backdrop-filter: none !important;
}
`;

function cssCacheKey() {
  const bits = RULES.map((rule) => (isEnabled(rule.id) ? '1' : '0')).join('');
  return `${bits}|${getThemePalette()}|${isEffectiveAmoled() ? '1' : '0'}|${lowSpec ? '1' : '0'}|${JSON.stringify(getThemeCustom())}`;
}

function enabledCss() {
  const key = cssCacheKey();
  if (key === cachedDocKey) return cachedDocCss;
  const rulesCss = RULES.filter((rule) => isEnabled(rule.id))
    .map((rule) => resolveValue(rule.css))
    .filter(Boolean);
  if (lowSpec) rulesCss.push(LOW_SPEC_PAGE_CSS);
  cachedDocKey = key;
  cachedDocCss = [NATIVE_NAV_HIDE_CSS, VIDEO_NO_SELECT_CSS, ...rulesCss].join('\n');
  return cachedDocCss;
}

function enabledShadowCss() {
  const key = cssCacheKey();
  if (key === cachedShadowKey) return cachedShadowCss;
  const parts = [VIDEO_NO_SELECT_CSS];
  if (isEnabled('modern-font')) parts.push(shadowFontRule());
  if (isEnabled('md3-design')) {
    parts.push(
      md3Site.shadowCss(
        isEnabled('dark-theme'),
        getThemePalette(),
        getThemeCustom(),
        isEffectiveAmoled(),
        isEnabled('rainbow-theme'),
      ),
    );
  }
  cachedShadowKey = key;
  cachedShadowCss = parts.join('\n');
  return cachedShadowCss;
}

/**
 * Досылает стили во вложенные фреймы и во все открытые shadow root.
 * Основной документ уже получает CSS через insertCSS, поэтому ему передаём
 * только правило для shadow root.
 */
function resetFrameState(wc) {
  if (!wc) return;
  const state = insertionState.get(wc);
  if (!state) return;
  state.mainShadowKey = '';
  state.frameKeys?.clear();
}

async function injectFrameStyles(
  wc = ctx.view?.webContents,
  { frame = null, forceMain = false } = {},
) {
  if (!wc || wc.isDestroyed()) return;

  const state = stateOf(wc);
  const shadowCss = enabledShadowCss();
  const baseKey = cssCacheKey();
  const useRainbow = isEnabled('rainbow-theme') && !lowSpec;

  if (frame) {
    if (frame.isDestroyed?.() || frame === wc.mainFrame) return;
    const fId = `${frame.processId}:${frame.routingId}`;
    const fUrl = frame.url || '';
    const fKey = `${fUrl}\0${baseKey}`;
    if (state.frameKeys.get(fId) === fKey) return;
    const documentCss = enabledCss();
    const frameMd3Script = isEnabled('md3-design')
      ? md3Site.syncScript(isEnabled('dark-theme'), isEffectiveAmoled(), lowSpec)
      : md3Site.CLEANUP_JS;
    const frameRainbowScript = useRainbow ? rainbowScript() : RAINBOW_CLEANUP_JS;
    await frame
      .executeJavaScript(frameInjectionScript(documentCss, shadowCss), false)
      .catch(() => false);
    await frame.executeJavaScript(frameMd3Script, false).catch(() => false);
    await frame.executeJavaScript(frameRainbowScript, false).catch(() => false);
    await frame.executeJavaScript(EMOJI_SCRIPT, false).catch(() => false);
    state.frameKeys.set(fId, fKey);
    return;
  }

  if (forceMain || state.mainShadowKey !== baseKey) {
    try {
      await wc.mainFrame.executeJavaScript(frameInjectionScript('', shadowCss), false);
      state.mainShadowKey = baseKey;
    } catch {
      /* документ сменился во время инъекции */
    }
  }

  const frames = framesOf(wc);
  if (!frames.length) {
    state.frameKeys.clear();
    return;
  }

  const aliveIds = new Set();
  const pendingFrames = [];
  for (const subframe of frames) {
    const fId = `${subframe.processId}:${subframe.routingId}`;
    aliveIds.add(fId);
    const fKey = `${subframe.url || ''}\0${baseKey}`;
    if (state.frameKeys.get(fId) !== fKey) {
      pendingFrames.push({ subframe, fId, fKey });
    }
  }
  for (const existingId of Array.from(state.frameKeys.keys())) {
    if (!aliveIds.has(existingId)) state.frameKeys.delete(existingId);
  }
  if (!pendingFrames.length) return;

  const documentCss = enabledCss();
  const frameMd3Script = isEnabled('md3-design')
    ? md3Site.syncScript(isEnabled('dark-theme'), isEffectiveAmoled(), lowSpec)
    : md3Site.CLEANUP_JS;
  const frameRainbowScript = useRainbow ? rainbowScript() : RAINBOW_CLEANUP_JS;

  await Promise.all(
    pendingFrames.map(async ({ subframe, fId, fKey }) => {
      await subframe
        .executeJavaScript(frameInjectionScript(documentCss, shadowCss), false)
        .catch(() => false);
      await subframe.executeJavaScript(frameMd3Script, false).catch(() => false);
      await subframe.executeJavaScript(frameRainbowScript, false).catch(() => false);
      await subframe.executeJavaScript(EMOJI_SCRIPT, false).catch(() => false);
      state.frameKeys.set(fId, fKey);
    }),
  );
}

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
 * Ставит тему до первого рендера сайта: при старте окна и после сброса
 * данных TikTok, который стирает cookie.
 */
async function prepareTheme(ses) {
  const dark = isEnabled('dark-theme');
  await syncThemeCookies(ses, dark);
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

const COMMENTS_PANEL_CSS = `
  [class*="DivVideoDetailContainer"] [class*="DivVideoListTabBarWrapper"] {
    display: none !important;
  }
  html[${COMMENTS_PANEL_MARK}="open"]
    [class*="DivVideoDetailContainer"]
    [class*="DivVideoListTabBarWrapper"] {
    display: flex !important;
  }
`;

const COMMENTS_PANEL_JS = `(() => {
  const MARK = '${COMMENTS_PANEL_MARK}';
  if (window.__octoCommentsPanel) return 0;

  const isOpen = () => document.documentElement?.getAttribute(MARK) === 'open';
  const open = () => document.documentElement?.setAttribute(MARK, 'open');
  const close = () => document.documentElement?.removeAttribute(MARK);

  // Вкладка «Комментарии» отрисована, только когда сайт показывает список.
  const commentsVisible = () => Boolean(document.querySelector('[class*="DivCommentListContainer"]'));

  const onClick = (event) => {
    const target =
      event.target instanceof Element ? event.target.closest('[data-e2e="comment-icon"]') : null;
    if (!target) return;
    // Первый клик открывает панель, повторный по уже открытым комментариям —
    // закрывает. Если сайт успел переключиться на «Вам может понравиться»,
    // клик по значку возвращает вкладку комментариев и панель не прячет.
    if (isOpen() && commentsVisible()) {
      close();
      return;
    }
    open();
  };

  const onKeyDown = (event) => {
    if (event.key !== 'Escape' || !isOpen()) return;
    const target = event.target;
    const editing =
      target instanceof Element &&
      Boolean(target.closest('input, textarea, [contenteditable=""], [contenteditable="true"]'));
    if (editing) return;
    close();
  };

  // SPA меняет ролик без перезагрузки: новая страница снова начинается
  // со скрытой панелью, иначе она оставалась бы открытой с прошлого раза.
  const closeOnNavigate = () => close();
  const originalHistory = {};
  const wrapHistory = (name) => {
    const original = history[name];
    if (typeof original !== 'function') return;
    originalHistory[name] = original;
    history[name] = function wrappedHistory(...args) {
      const before = location.href;
      const result = original.apply(this, args);
      if (location.href !== before) close();
      return result;
    };
  };
  wrapHistory('pushState');
  wrapHistory('replaceState');

  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('popstate', closeOnNavigate);

  window.__octoCommentsPanel = {
    stop() {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('popstate', closeOnNavigate);
      for (const [name, original] of Object.entries(originalHistory)) {
        if (typeof original === 'function') history[name] = original;
      }
      close();
      delete window.__octoCommentsPanel;
    },
  };

  close();
  return 1;
})()`;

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

function rainbowScript(config = getThemeRainbow()) {
  const cfg = normalizeRainbowConfig(config);
  return `(() => {
  const ATTR = '${RAINBOW_HUE_ATTR}';
  const BASE_DEG_PER_MS = 0.024;
  const INITIAL_CFG = ${JSON.stringify(cfg)};
  if (!document.documentElement) return 0;

  if (window.__octoRainbow) {
    window.__octoRainbow.update(INITIAL_CFG);
    return 0;
  }

  let cfg = INITIAL_CFG;
  const mq =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  const computeHue = (reduced) => {
    const from = Number(cfg.hueFrom) || 0;
    const to = Number(cfg.hueTo) ?? 360;
    const speed = Math.min(4, Math.max(0.2, Number(cfg.speed) || 1));
    const isFull = Math.abs(to - from) >= 360;
    const span = isFull ? 360 : ((to - from) % 360 + 360) % 360;
    if (reduced) {
      return ((from + (isFull ? 260 : span / 2)) % 360).toFixed(2);
    }
    if (!isFull && span === 0) {
      return (((from % 360) + 360) % 360).toFixed(2);
    }
    const degPerMs = BASE_DEG_PER_MS * speed;
    if (isFull) {
      return ((Date.now() * degPerMs) % 360).toFixed(2);
    }
    const periodMs = (2 * Math.max(span, 30)) / degPerMs;
    const phase = (Date.now() % periodMs) / periodMs;
    const wave = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
    return ((from + span * wave) % 360).toFixed(2);
  };

  const stepMsForSpeed = () => {
    const speed = Math.min(4, Math.max(0.2, Number(cfg.speed) || 1));
    return Math.round(Math.min(260, Math.max(100, 160 / Math.sqrt(speed))));
  };

  let lastHue = '';
  let scrolling = false;
  let scrollTimer = null;
  const paint = () => {
    if (!document.documentElement || scrolling) return;
    const hue = computeHue(Boolean(mq && mq.matches));
    if (hue !== lastHue) {
      lastHue = hue;
      document.documentElement.style.setProperty('--octo-hue', hue);
    }
    if (document.documentElement.getAttribute(ATTR) !== 'true') {
      document.documentElement.setAttribute(ATTR, 'true');
    }
  };

  let timer = null;
  const isRainbowPaused = () =>
    document.visibilityState === 'hidden' ||
    Boolean(document.fullscreenElement) ||
    Boolean(document.documentElement?.hasAttribute('data-octo-pip'));
  const sync = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    paint();
    if (isRainbowPaused()) return;
    if (mq && mq.matches) return;
    timer = setInterval(paint, stepMsForSpeed());
  };

  const onVisibility = () => sync();
  const onMotion = () => sync();
  const onScroll = () => {
    scrolling = true;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrolling = false;
      paint();
    }, 220);
  };

  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('fullscreenchange', onVisibility, true);
  document.addEventListener('octo-pip-change', onVisibility);
  window.addEventListener('scroll', onScroll, { passive: true, capture: true });
  if (mq && typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onMotion);
  }

  window.__octoRainbow = {
    sync,
    update(nextCfg) {
      if (nextCfg && typeof nextCfg === 'object') cfg = nextCfg;
      sync();
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      clearTimeout(scrollTimer);
      scrolling = false;
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onVisibility, true);
      document.removeEventListener('octo-pip-change', onVisibility);
      window.removeEventListener('scroll', onScroll, { capture: true });
      if (mq && typeof mq.removeEventListener === 'function') {
        mq.removeEventListener('change', onMotion);
      }
      if (document.documentElement) {
        document.documentElement.removeAttribute(ATTR);
        document.documentElement.style.removeProperty('--octo-hue');
      }
      delete window.__octoRainbow;
    },
  };

  sync();
  return 1;
})()`;
}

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

const IMPLEMENTATIONS = {
  'octo-brand': {
    css: '[data-octo-brand] svg { display: none !important; }',
    js: brandScript(),
    cleanupJs: BRAND_CLEANUP_JS,
  },
  'md3-design': {
    css: () =>
      md3Site.siteCss(
        isEnabled('dark-theme'),
        getThemePalette(),
        getThemeCustom(),
        isEffectiveAmoled(),
        isEnabled('rainbow-theme'),
      ),
    js: () => md3Site.syncScript(isEnabled('dark-theme'), isEffectiveAmoled(), lowSpec),
    cleanupJs: md3Site.CLEANUP_JS,
  },
  'rainbow-theme': {
    js: () => (lowSpec ? RAINBOW_CLEANUP_JS : rainbowScript()),
    cleanupJs: RAINBOW_CLEANUP_JS,
  },
  'modern-font': { css: siteFontCss() },
  'hide-app-promo': {
    css: `[${PROMO_MARK}] { display: none !important; }`,
    js: PROMO_JS,
    cleanupJs: PROMO_CLEANUP_JS,
  },
  'dark-scrollbars': { css: SCROLLBAR_CSS },
  // data-e2e у TikTok стабильнее хешированных классов.
  'hide-live-nav': { css: 'h2:has([data-e2e="nav-live"]) { display: none !important; }' },
  'hide-drama-nav': { css: 'h2:has([data-e2e="nav-short-drama"]) { display: none !important; }' },
  'comments-panel': {
    css: COMMENTS_PANEL_CSS,
    js: COMMENTS_PANEL_JS,
    cleanupJs: COMMENTS_PANEL_CLEANUP_JS,
  },
  'user-badges': {
    css: badges.BADGES_CSS,
    js: () => badges.badgesScript(),
    cleanupJs: badges.BADGES_CLEANUP_JS,
  },
  'feed-publish-date': {
    css: videoDate.FEED_DATE_CSS,
    js: () => videoDate.feedDateScript(i18n.currentLanguage()),
    cleanupJs: videoDate.FEED_DATE_CLEANUP_JS,
  },
  'hide-metrics': {
    css:
      [
        '[data-e2e="like-count"]',
        '[data-e2e="browse-like-count"]',
        '[data-e2e="comment-count"]',
        '[data-e2e="browse-comment-count"]',
        '[data-e2e="share-count"]',
        '[data-e2e="browse-share-count"]',
        '[data-e2e="undefined-count"]',
        '[data-e2e="collect-count"]',
        '[data-e2e="favorite-count"]',
        '[data-e2e="video-views"]',
        '[data-e2e="comment-like-count"]',
        '[data-e2e="search-card-like-container"]',
        '[data-e2e="live-viewer-count"]',
        '[data-e2e="live-like-count"]',
        '[data-e2e="followers-count"]',
        '[data-e2e="following-count"]',
        '[data-e2e="likes-count"]',
        '[data-e2e="followers"]',
        '[data-e2e="following"]',
        '[data-e2e="likes"]',
        '[class*="StrongVideoCount"]',
        '[class*="DivNumber"]:has([data-e2e="followers-count"], [data-e2e="following-count"], [data-e2e="likes-count"])',
      ].join(',\n') + ' {\n  display: none !important;\n}',
  },
};

/**
 * @type {Array<{
 *   id: string,
 *   label: string,
 *   default: boolean,
 *   css?: string,
 *   js?: string,
 *   cleanupJs?: string,
 * }>}
 */
const RULES = COSMETIC_RULES.map((rule) => ({ ...rule, ...(IMPLEMENTATIONS[rule.id] || {}) }));

/**
 * Вставленный CSS живёт отдельно для каждого webContents: у основного окна и
 * панели чата свои ключи. removeInsertedCSS со старым ключом после навигации
 * просто отклоняется, это нормально.
 */
const insertionState = new WeakMap();

function stateOf(wc) {
  let state = insertionState.get(wc);
  if (!state) {
    state = { generation: 0, keys: [], mainShadowKey: '', frameKeys: new Map() };
    insertionState.set(wc, state);
  }
  return state;
}

const scheduleTimers = new WeakMap();
const activeScheduleTimers = new Set();
let scriptTimer = null;
let onChange = null;
let eco = false;
let lowSpec = false;
let cachedState = null;

function readCachedState() {
  if (!cachedState) {
    try {
      cachedState = readState();
    } catch {
      return {};
    }
  }
  return cachedState;
}

function invalidateCache() {
  cachedState = null;
  cachedDocKey = '';
  cachedShadowKey = '';
}

function settings() {
  const value = readCachedState().cosmetics;
  return value && typeof value === 'object' ? value : {};
}

function normalizeThemeMode(mode) {
  return mode === 'system' ? 'system' : 'dark';
}

function getThemeMode() {
  return normalizeThemeMode(readCachedState().themeMode);
}

/** Тёмная ли сейчас оболочка приложения. Сайт TikTok может быть светлым отдельно. */
function isThemeDark() {
  return getThemeMode() === 'system' ? Boolean(nativeTheme?.shouldUseDarkColors) : true;
}

function getThemePalette() {
  return normalizePaletteId(readCachedState().themePalette);
}

function getThemeCustom() {
  return normalizeCustomTheme(readCachedState().themeCustom);
}

function getThemeAmoled() {
  return readCachedState().themeAmoled === true;
}

function getThemeRandomOnStart() {
  return readCachedState().themeRandomOnStart === true;
}

function pickRandomPaletteId(currentPalette, random = Math.random) {
  const palettes = listPalettes();
  if (!palettes.length) return 'octo-lavender';
  const pool = palettes.filter((item) => item.id !== currentPalette);
  const candidates = pool.length ? pool : palettes;
  const idx = Math.min(
    candidates.length - 1,
    Math.max(0, Math.floor(random() * candidates.length)),
  );
  return candidates[idx].id;
}

function getThemeRainbow() {
  return normalizeRainbowConfig(readCachedState().themeRainbow);
}

function isEffectiveAmoled() {
  return isEnabled('dark-theme') && getThemeAmoled();
}

function getThemePayload() {
  const dark = isThemeDark();
  const amoled = dark && getThemeAmoled();
  const palette = getThemePalette();
  const custom = getThemeCustom();
  const rainbow = isEnabled('rainbow-theme');
  const rainbowConfig = getThemeRainbow();
  return {
    dark,
    amoled,
    palette,
    custom,
    rainbow,
    rainbowConfig,
    rainbowTokens: rainbow ? getIridescentCssTokens(dark, { amoled }) : null,
    tokens: getPaletteTokens(palette, dark, custom, { amoled }),
  };
}

function pageBackgroundColor(payload = getThemePayload()) {
  if (isEnabled('md3-design')) {
    return normalizeHex(payload?.tokens?.surface, payload?.dark ? '#181424' : '#f6f1f8');
  }
  return payload?.dark ? '#000000' : '#ffffff';
}

function tabViews() {
  try {
    return require('./tabs').allViews();
  } catch {
    return [];
  }
}

function tabWebContents() {
  try {
    return require('./tabs').allWebContents();
  } catch {
    return [];
  }
}

function syncThemeContext() {
  const payload = getThemePayload();
  ctx.themeDark = payload.dark;
  ctx.themeTokens = payload.tokens;
  ctx.themeRainbowTokens = payload.rainbowTokens;
  const bg = pageBackgroundColor(payload);
  try {
    if (
      ctx.view &&
      typeof ctx.view.setBackgroundColor === 'function' &&
      !ctx.view.webContents?.isDestroyed()
    ) {
      ctx.view.setBackgroundColor(bg);
    }
    if (
      ctx.chatView &&
      typeof ctx.chatView.setBackgroundColor === 'function' &&
      !ctx.chatView.webContents?.isDestroyed()
    ) {
      ctx.chatView.setBackgroundColor(bg);
    }
    for (const tabView of tabViews()) {
      if (
        tabView &&
        typeof tabView.setBackgroundColor === 'function' &&
        !tabView.webContents?.isDestroyed()
      ) {
        tabView.setBackgroundColor(bg);
      }
    }
  } catch {
    /* тестовая среда */
  }
  return payload;
}

function broadcastTheme() {
  const payload = syncThemeContext();
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win || win.isDestroyed()) continue;
      const wc = win.webContents;
      if (!wc || wc.isDestroyed()) continue;
      try {
        wc.send('octo:theme-changed', payload);
      } catch {
        /* окно закрывается */
      }
    }
    require('./context-menu').syncTheme?.(payload);
    require('./chat-ui').syncTheme?.(payload);
  } catch {
    /* тестовая среда */
  }
  try {
    require('./plugins').onThemeChange({ mode: getThemeMode(), ...payload });
  } catch {
    /* модуль плагинов ещё не инициализирован */
  }
}

function effectiveSettings() {
  return { ...settings() };
}

function isEnabled(id) {
  const rule = RULES.find((candidate) => candidate.id === id);
  if (!rule) return false;
  const saved = settings()[id];
  return saved === undefined ? rule.default : saved === true;
}

/** Дымовой тест и отладка могут подменить состояние без записи на диск. */
function setOnChange(callback) {
  onChange = callback;
}

const applyQueues = new WeakMap();

function apply(wc = ctx.view?.webContents) {
  if (!wc || wc.isDestroyed()) return Promise.resolve();
  // Быстрые переключения и dom-ready не должны вставлять CSS параллельно:
  // иначе ключ от первой вставки теряется и правило не снять до перезагрузки.
  const previous = applyQueues.get(wc) || Promise.resolve();
  const next = previous.then(() => applyNow(wc)).catch(() => {});
  applyQueues.set(wc, next);
  return next;
}

async function applyNow(wc) {
  if (!wc || wc.isDestroyed()) return;

  const state = stateOf(wc);
  const currentGeneration = ++state.generation;
  const previous = state.keys;
  state.keys = [];
  state.mainShadowKey = '';

  const css = enabledCss();

  if (css.trim()) {
    try {
      const key = await wc.insertCSS(css, { cssOrigin: 'user' });
      if (currentGeneration === state.generation) state.keys.push(key);
      else wc.removeInsertedCSS(key).catch(() => {});
    } catch (err) {
      logger.throttled(
        'cosmetics-insert-css',
        5000,
        'DEBUG',
        'cosmetics',
        'insertCSS failed',
        err?.message,
      );
    }
  }
  await Promise.all(previous.map((key) => wc.removeInsertedCSS(key).catch(() => {})));
  if (currentGeneration !== state.generation) return;

  await runScripts(wc);
  injectFrameStyles(wc).catch((err) => {
    logger.throttled(
      'cosmetics-frame-css',
      5000,
      'DEBUG',
      'cosmetics',
      'injectFrameStyles failed',
      err?.message,
    );
  });
}

const scriptRunning = new WeakSet();
const scriptPending = new WeakSet();

async function runScripts(wc = ctx.view?.webContents) {
  if (!wc || wc.isDestroyed()) return;
  if (scriptRunning.has(wc)) {
    scriptPending.add(wc);
    return;
  }

  const enabled = RULES.filter((rule) => isEnabled(rule.id));
  // Всегда включено, независимо от скина и переключателей косметики.
  const scripts = [EMOJI_SCRIPT, NATIVE_NAV_HIDE_JS];

  for (const rule of RULES) {
    const js = resolveValue(rule.js);
    if (!js) continue;
    if (enabled.includes(rule)) scripts.push(js);
    else {
      const cleanup = resolveValue(rule.cleanupJs);
      if (cleanup) scripts.push(cleanup);
    }
  }

  if (!scripts.length) return;

  scriptRunning.add(wc);
  try {
    await evalInPage(wc, scripts);
  } finally {
    scriptRunning.delete(wc);
    if (scriptPending.has(wc)) {
      scriptPending.delete(wc);
      runScripts(wc).catch(() => {});
    }
  }
}

const SCRIPT_GLOBALS = [
  { id: 'octo-brand', global: '__octoBrand', method: 'scan', light: false },
  { id: 'md3-design', global: '__octoMd3', method: 'refresh', light: true },
  { id: 'rainbow-theme', global: '__octoRainbow', method: 'sync', light: false },
  { id: 'hide-app-promo', global: '__octoPromo', method: 'scan', light: false },
  { id: 'comments-panel', global: '__octoCommentsPanel', method: '', light: false },
  // user-badges и feed-publish-date сами слушают DOM/медиа в странице —
  // не гоняем их полные сканы через IPC на каждый media-started-playing.
  { id: 'user-badges', global: '__octoBadges', method: 'scan', light: false },
  { id: 'feed-publish-date', global: '__octoVideoDate', method: 'scan', light: false },
];

async function rescanScripts(wc = ctx.view?.webContents, { light = false } = {}) {
  if (!wc || wc.isDestroyed()) return;
  if (scriptRunning.has(wc)) {
    scriptPending.add(wc);
    return;
  }

  const required = ['__octoNativeNavHide', '__octoEmoji'];
  const calls = light ? [] : ['window.__octoNativeNavHide.scan?.()'];
  const forbidden = [];

  for (const entry of SCRIPT_GLOBALS) {
    const active =
      entry.id === 'rainbow-theme' ? isEnabled(entry.id) && !lowSpec : isEnabled(entry.id);
    if (active) {
      required.push(entry.global);
      if (entry.method && (!light || entry.light)) {
        calls.push(`window.${entry.global}.${entry.method}?.()`);
      }
    } else {
      forbidden.push(entry.global);
    }
  }

  const md3Check = isEnabled('md3-design')
    ? `window.__octoMd3.mode !== ${JSON.stringify(isEnabled('dark-theme') ? 'dark' : 'light')} || Boolean(window.__octoMd3.amoled) !== ${isEffectiveAmoled()} || Boolean(window.__octoMd3.lowSpec) !== ${lowSpec}`
    : '';

  const checkScript = `(() => {
    if (${required.map((g) => `!window.${g}`).join(' || ')}) return false;
    ${md3Check ? `if (${md3Check}) return false;` : ''}
    if (${forbidden.length ? forbidden.map((g) => `window.${g}`).join(' || ') : 'false'}) return false;
    ${calls.join(';\n    ')};
    return true;
  })()`;

  let ok = false;
  try {
    const target = wc.mainFrame || wc;
    ok = Boolean(await target.executeJavaScript(checkScript, false));
  } catch {
    ok = false;
  }
  if (!ok) {
    logger.debug('cosmetics', 'rescan miss -> full runScripts');
    await runScripts(wc);
  }
}

/** Точечный перезапуск скрипта одного правила (без повторного прогона всего MD3). */
async function applyRuleScript(ruleId, wc = ctx.view?.webContents) {
  if (!wc || wc.isDestroyed()) return;
  const rule = RULES.find((candidate) => candidate.id === ruleId);
  if (!rule) return;
  const active = ruleId === 'rainbow-theme' ? isEnabled(ruleId) && !lowSpec : isEnabled(ruleId);
  const code = active ? resolveValue(rule.js) : resolveValue(rule.cleanupJs);
  if (!code) return;
  await evalInPage(wc, [code]);
}

function scheduleScripts(delay = 500) {
  clearTimeout(scriptTimer);
  if (eco || lowSpec) return;
  scriptTimer = setTimeout(() => {
    runScripts();
    injectFrameStyles().catch(() => {});
  }, delay);
}

function clearScheduledTimers() {
  for (const id of activeScheduleTimers) clearTimeout(id);
  activeScheduleTimers.clear();
}

/** Экономный режим на батарее: декоративные скрипты не пересканируют DOM. */
function setEco(value) {
  const next = Boolean(value);
  if (eco === next) return;
  eco = next;
  if (eco) {
    clearScheduledTimers();
    clearTimeout(scriptTimer);
  } else if (!lowSpec) {
    scheduleScripts(0);
  }
}

function setLowSpec(value) {
  const next = Boolean(value);
  if (lowSpec === next) return;
  lowSpec = next;
  cachedDocKey = '';
  cachedShadowKey = '';
  if (lowSpec) {
    clearScheduledTimers();
    clearTimeout(scriptTimer);
  }
  const viewWc = ctx.view?.webContents;
  if (viewWc && !viewWc.isDestroyed()) {
    resetFrameState(viewWc);
    apply(viewWc);
  }
  const chatWc = ctx.chatView?.webContents;
  if (chatWc && !chatWc.isDestroyed()) {
    resetFrameState(chatWc);
    apply(chatWc);
  }
  for (const tabWc of tabWebContents()) {
    if (!tabWc || tabWc.isDestroyed()) continue;
    resetFrameState(tabWc);
    apply(tabWc);
  }
}

/** SPA-переходы и поздние баннеры: пересканировать DOM без перевставки CSS ленты. */
function schedule(delay = 300, wc = ctx.view?.webContents, { force = false, light = false } = {}) {
  if (!wc || wc.isDestroyed()) return;
  const previous = scheduleTimers.get(wc);
  if (previous) {
    clearTimeout(previous);
    activeScheduleTimers.delete(previous);
  }
  const id = setTimeout(() => {
    activeScheduleTimers.delete(id);
    if (scheduleTimers.get(wc) === id) scheduleTimers.delete(wc);
    if (wc.isDestroyed()) return;
    if (force || (!eco && !lowSpec)) rescanScripts(wc, { light }).catch(() => {});
    if (!light) injectFrameStyles(wc).catch(() => {});
  }, delay);
  scheduleTimers.set(wc, id);
  activeScheduleTimers.add(id);
}

function applyThemeMode(mode) {
  const nextMode = normalizeThemeMode(mode);
  try {
    nativeTheme.themeSource = nextMode;
  } catch {
    /* в раннем тесте nativeTheme может быть недоступен */
  }

  ctx.themeMode = nextMode;
  writeState({ themeMode: nextMode });
  invalidateCache();
  broadcastTheme();
  logger.info('cosmetics', 'applyThemeMode', {
    mode: nextMode,
    dark: Boolean(ctx.themeDark),
  });
  pushState();
  if (onChange) onChange();
  return nextMode;
}

function applyThemePalette(paletteId) {
  const nextPalette = normalizePaletteId(paletteId);
  ctx.themePalette = nextPalette;
  writeState({ themePalette: nextPalette });
  invalidateCache();
  syncThemeContext();
  apply();
  const chatWc = ctx.chatView?.webContents;
  if (chatWc && !chatWc.isDestroyed()) apply(chatWc);
  for (const tabWc of tabWebContents()) apply(tabWc);
  pushState();
  broadcastTheme();
  if (onChange) onChange();
  return nextPalette;
}

function applyThemeAmoled(enabled) {
  const nextAmoled = Boolean(enabled);
  ctx.themeAmoled = nextAmoled;
  writeState({ themeAmoled: nextAmoled });
  invalidateCache();
  syncThemeContext();
  apply();
  const chatWc = ctx.chatView?.webContents;
  if (chatWc && !chatWc.isDestroyed()) apply(chatWc);
  for (const tabWc of tabWebContents()) apply(tabWc);
  pushState();
  broadcastTheme();
  if (onChange) onChange();
  return nextAmoled;
}

function applyThemeRandomOnStart(enabled) {
  const next = Boolean(enabled);
  ctx.themeRandomOnStart = next;
  writeState({ themeRandomOnStart: next });
  invalidateCache();
  pushState();
  if (onChange) onChange();
  return next;
}

function applyThemeCustom(customRaw, { activate = true } = {}) {
  const nextCustom = normalizeCustomTheme(customRaw);
  const nextPalette = activate ? 'custom' : getThemePalette();
  ctx.themeCustom = nextCustom;
  ctx.themePalette = nextPalette;
  writeState({ themeCustom: nextCustom, themePalette: nextPalette });
  invalidateCache();
  syncThemeContext();
  apply();
  const chatWc = ctx.chatView?.webContents;
  if (chatWc && !chatWc.isDestroyed()) apply(chatWc);
  for (const tabWc of tabWebContents()) apply(tabWc);
  pushState();
  broadcastTheme();
  if (onChange) onChange();
  return nextCustom;
}

function applyThemeRainbow(patch) {
  const current = getThemeRainbow();
  const nextRainbow = normalizeRainbowConfig({ ...current, ...(patch || {}) });
  ctx.themeRainbow = nextRainbow;
  writeState({ themeRainbow: nextRainbow });
  invalidateCache();
  syncThemeContext();
  if (isEnabled('rainbow-theme')) {
    applyRuleScript('rainbow-theme').catch(() => {});
    injectFrameStyles().catch(() => {});
    const chatWc = ctx.chatView?.webContents;
    if (chatWc && !chatWc.isDestroyed()) {
      applyRuleScript('rainbow-theme', chatWc).catch(() => {});
      injectFrameStyles(chatWc).catch(() => {});
    }
    for (const tabWc of tabWebContents()) {
      if (!tabWc || tabWc.isDestroyed()) continue;
      applyRuleScript('rainbow-theme', tabWc).catch(() => {});
      injectFrameStyles(tabWc).catch(() => {});
    }
  }
  pushState();
  broadcastTheme();
  if (onChange) onChange();
  return nextRainbow;
}

function initThemeListener() {
  try {
    invalidateCache();
    nativeTheme.themeSource = getThemeMode();
    setCosmeticsState(effectiveSettings());
    syncThemeContext();
    nativeTheme.on('updated', () => {
      if (getThemeMode() !== 'system') return;
      applyThemeMode('system');
    });
  } catch {
    /* тестовая среда */
  }
}

function toggle(id) {
  const rule = RULES.find((candidate) => candidate.id === id);
  if (!rule) return false;

  if (id === 'dark-theme') {
    // Переключатель «Тёмная тема везде» относится к сайту TikTok и панели чата,
    // но не меняет тему оболочки приложения.
    const nextDark = !isEnabled('dark-theme');
    writeState({ cosmetics: { ...settings(), 'dark-theme': nextDark } });
    invalidateCache();
    setCosmeticsState(effectiveSettings());
    apply();
    const chatWc = ctx.chatView?.webContents;
    if (chatWc && !chatWc.isDestroyed()) apply(chatWc);
    const tabsWc = tabWebContents();
    for (const tabWc of tabsWc) apply(tabWc);

    autoTheme.setMd3Enabled(isEnabled('md3-design'));
    const views = [ctx.view?.webContents, chatWc, ...tabsWc].filter(
      (wc) => wc && !wc.isDestroyed(),
    );
    for (const wc of views) autoTheme.setEnabled(wc, nextDark).catch(() => {});
    const ses = ctx.view?.webContents?.session || ctx.chatView?.webContents?.session;
    syncThemeCookies(ses, nextDark).finally(() => {
      for (const wc of views) {
        if (!wc.isDestroyed()) wc.reload();
      }
    });

    pushState();
    if (onChange) onChange();
    return nextDark;
  }

  const next = !isEnabled(id);
  logger.info('cosmetics', 'toggle', { id, enabled: next });
  writeState({ cosmetics: { ...settings(), [id]: next } });
  invalidateCache();
  setCosmeticsState(effectiveSettings());
  if (id === 'rainbow-theme') syncThemeContext();
  if (id === 'md3-design') autoTheme.setMd3Enabled(next);
  apply();
  const chatWc = ctx.chatView?.webContents;
  if (chatWc && !chatWc.isDestroyed()) apply(chatWc);
  const tabsWc = tabWebContents();
  for (const tabWc of tabsWc) apply(tabWc);
  if (id === 'md3-design') {
    for (const wc of [ctx.view?.webContents, chatWc, ...tabsWc]) {
      if (wc && !wc.isDestroyed()) autoTheme.sync(wc).catch(() => {});
    }
  }

  if (id === 'rainbow-theme' || id === 'hide-live-nav' || id === 'hide-drama-nav') {
    pushState();
    if (id === 'rainbow-theme') broadcastTheme();
  }

  if (onChange) onChange();
  return next;
}

function menuItems() {
  return RULES.filter((rule) => !rule.experimental).map((rule) => ({
    label: rule.label,
    type: 'checkbox',
    checked: isEnabled(rule.id),
    click: () => toggle(rule.id),
  }));
}

// Интерфейс получает актуальные галочки сразу при старте.
ctx.themeMode = getThemeMode();
ctx.themeAmoled = getThemeAmoled();
ctx.themeRandomOnStart = getThemeRandomOnStart();
if (ctx.themeRandomOnStart) {
  const nextPalette = pickRandomPaletteId(getThemePalette());
  writeState({ themePalette: nextPalette });
  invalidateCache();
  ctx.themePalette = nextPalette;
} else {
  ctx.themePalette = getThemePalette();
}
ctx.themeCustom = getThemeCustom();
ctx.themeRainbow = getThemeRainbow();
setCosmeticsState(effectiveSettings());
autoTheme.setMd3Enabled(isEnabled('md3-design'));
syncThemeContext();

try {
  ipcMain?.on('octo:theme', (event) => {
    event.returnValue = getThemePayload();
  });
  ipcMain?.on('octo:theme-palettes', (event) => {
    event.returnValue = listPalettes();
  });
  ipcMain?.on('octo:rainbow-presets', (event) => {
    event.returnValue = RAINBOW_PRESETS;
  });
} catch {
  /* тестовая среда без Electron IPC */
}

module.exports = {
  RULES,
  apply,
  applyRuleScript,
  schedule,
  scheduleScripts,
  injectFrameStyles,
  prepareTheme,
  applyThemeMode,
  applyThemeAmoled,
  applyThemeRandomOnStart,
  applyThemePalette,
  applyThemeCustom,
  applyThemeRainbow,
  getThemeAmoled,
  getThemeRandomOnStart,
  getThemePalette,
  getThemeCustom,
  getThemeRainbow,
  getThemePayload,
  pageBackgroundColor,
  pickRandomPaletteId,
  initThemeListener,
  toggle,
  isEnabled,
  setEco,
  setLowSpec,
  invalidateCache,
  resetFrameState,
  cssCacheKey,
  menuItems,
  setOnChange,
};
