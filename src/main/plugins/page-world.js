'use strict';

const crypto = require('node:crypto');
const { ipcMain } = require('electron');
const { PROTOCOL } = require('./constants');

/**
 * Изолированный мир страницы, где выполняются скрипты плагинов
 * (octo.page.run, getMediaInfo, watch).
 *
 * Статическая проверка scanPageScript ловит только очевидное: `const f = fetch`
 * или `[].constructor.constructor` она не видит. Поэтому граница проводится в
 * самом Chromium:
 *
 *  1. Миру выдаётся своя строгая CSP через webFrame.setIsolatedWorldInfo
 *     (это умеет только preload страницы, см. region-preload.js). Она
 *     запрещает fetch/XHR/WebSocket/sendBeacon/EventSource, картинки, шрифты,
 *     скрипты и import() с чужих адресов, а без 'unsafe-eval' — eval, Function
 *     и constructor.constructor.
 *  2. Перед первым скриптом в документе в мир ставятся замки
 *     (hardenPageWorld): cookie и хранилища сайта, парсеры HTML, iframe/object/
 *     script/base/meta, window.open. Это прототипы именно этого мира: сайт и
 *     другие плагины их не видят.
 *  3. Признак готовности мира ставится только если CSP действительно
 *     работает (проба fetch('data:') отклонена), а обёртка page.run
 *     (wrapPageRun) проверяет его в том же вызове. Если политика не применилась (preload не ответил),
 *     скрипт плагина не выполняется вовсе.
 *
 * CSP выдаётся до первого кода в мире: preload берёт список миров при каждой
 * загрузке документа (octo:plugin-worlds), а для мира, появившегося позже,
 * main просит об этом отдельно и ждёт ответа (prepareWorld). Порядок важен:
 * fetch и картинки Chromium проверяет в момент запроса, а запрет eval V8
 * фиксирует при создании контекста мира.
 *
 * Чего это не закрывает (честно описано в docs/plugins/README.md): загрузки,
 * которые Chromium приписывает самой странице — url() в стилях, <audio>/<video>,
 * переход уже существующих фреймов, — подчиняются CSP сайта, а не нашей.
 */

const PAGE_WORLD_CSP = [
  "default-src 'none'",
  // Без 'unsafe-eval': eval, Function и [].constructor.constructor падают.
  "script-src 'none'",
  // Стили, которые скрипт вешает на элементы, и безопасный <style> оставляем: их
  // используют плагины, а внешние адреса в CSS и <link> режутся замками в мире.
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const READY_FLAG = '__octoPageWorldReady';
const PAGE_RUN_RESULT_BYTES = 256 * 1024;
const ACK_TIMEOUT_MS = 3000;
const STARTUP_ACK_TIMEOUT_MS = 8000;

/**
 * Замки внутри мира плагина. Функция сериализуется в мир, поэтому не должна
 * ссылаться ни на что снаружи. Каждый замок в своём try: если Chromium
 * переименует свойство, остальные всё равно встанут.
 */
function hardenPageWorld() {
  const { Document, Element, Attr, Node } = window;
  const apply = Reflect.apply;
  const define = Object.defineProperty;
  const describe = Object.getOwnPropertyDescriptor;
  const lower = (value) => String(value).toLowerCase();
  const fail = (what) => {
    throw new Error(`${what} недоступно скриптам плагинов`);
  };
  const lock = (target, key, descriptor) => {
    try {
      if (target) define(target, key, { configurable: false, enumerable: false, ...descriptor });
    } catch {
      /* свойства нет в этой версии Chromium */
    }
  };
  const lockSetter = (target, key, what) => {
    const original = target && describe(target, key);
    if (!original || !original.get) return;
    lock(target, key, {
      get: original.get,
      set() {
        fail(what);
      },
    });
  };
  const deny = (target, key, what) =>
    lock(target, key, {
      value() {
        fail(what);
      },
      writable: false,
    });

  // Cookie и хранилища сайта.
  lock(Document.prototype, 'cookie', { get: () => '', set: () => {} });
  for (const key of ['localStorage', 'sessionStorage', 'indexedDB', 'cookieStore', 'caches']) {
    lock(window, key, {
      get() {
        fail(key);
      },
    });
  }

  // Новые окна и вложенные документы: через них уходят мимо CSP мира.
  deny(window, 'open', 'window.open');
  const frameTags = ['iframe', 'frame', 'frameset', 'object', 'embed', 'portal', 'fencedframe'];
  const blockedTags = new Set([...frameTags, 'script', 'base', 'meta', 'link']);
  const elLocalNameGet = describe(Element.prototype, 'localName')?.get;
  const attrNameGet = describe(Attr.prototype, 'name')?.get;
  const attrOwnerGet = describe(Attr.prototype, 'ownerElement')?.get;
  const isBlockedTag = (name) => blockedTags.has(lower(name).split(':').pop());
  const isFrameLike = (element) => {
    try {
      if (!element) return false;
      const local = elLocalNameGet ? apply(elLocalNameGet, element, []) : element.localName;
      return blockedTags.has(lower(local));
    } catch {
      return false;
    }
  };
  const isStyleElement = (node) => {
    try {
      return Boolean(node) && lower(node.localName) === 'style';
    } catch {
      return false;
    }
  };
  const isStyleAttr = (attr) => {
    try {
      return Boolean(attr) && lower(attr.name).split(':').pop() === 'style';
    } catch {
      return false;
    }
  };
  const nodeText = (node) => {
    if (node == null) return '';
    if (typeof node === 'string') return node;
    return typeof node.textContent === 'string' ? node.textContent : '';
  };
  const decodeCss = (text) =>
    String(text)
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(
        /\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\n\r\f])?|(\r\n|[\n\r\f])|([\s\S]))/g,
        (_m, hex, newline, ch) => {
          if (hex) {
            const code = parseInt(hex, 16);
            return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
              ? String.fromCodePoint(code)
              : '\uFFFD';
          }
          return newline ? '' : ch;
        },
      );
  const isRemoteCssUrl = (raw) => {
    const val = String(raw || '')
      .replace(/[\t\n\r]/g, '')
      .replace(/^[\u0000-\u0020]+/, '')
      .replace(/\\/g, '/');
    if (val.startsWith('//')) return true;
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(val);
    return Boolean(scheme) && !['data', 'blob'].includes(scheme[1].toLowerCase());
  };
  const checkCssSafe = (rawText) => {
    if (rawText == null) return;
    const raw = String(rawText);
    const decoded = decodeCss(raw);
    for (const candidate of [raw, decoded]) {
      if (/@import\b/i.test(candidate)) fail('@import в стилях');
      if (/\bexpression\s*\(/i.test(candidate)) fail('expression() в стилях');
      if (/\bbehavior\s*:/i.test(candidate)) fail('behavior: в стилях');
      if (/javascript\s*:/i.test(candidate)) fail('javascript: в стилях');
      const urlRe = /(?:^|[^\w-])(?:url|src)\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))/gi;
      let match;
      while ((match = urlRe.exec(candidate)) !== null) {
        if (isRemoteCssUrl(match[1] ?? match[2] ?? match[3] ?? '')) {
          fail('Внешние url() в стилях');
        }
      }
      const setRe = /(?:-webkit-)?image-set\s*\(/gi;
      while ((match = setRe.exec(candidate)) !== null) {
        let depth = 1;
        let end = setRe.lastIndex;
        while (end < candidate.length && depth > 0) {
          if (candidate[end] === '(') depth += 1;
          else if (candidate[end] === ')') depth -= 1;
          end += 1;
        }
        const body = candidate.slice(setRe.lastIndex, end);
        const strRe = /"([^"]*)"|'([^']*)'/g;
        let item;
        while ((item = strRe.exec(body)) !== null) {
          if (isRemoteCssUrl(item[1] ?? item[2] ?? '')) fail('Внешние image-set() в стилях');
        }
      }
    }
  };
  const combinedStyleText = (parent, targetNode, replacement) => {
    let text = '';
    for (const child of parent.childNodes) {
      text += child === targetNode ? replacement : nodeText(child);
    }
    return text;
  };
  for (const ctor of ['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement']) {
    const proto = window[ctor]?.prototype;
    lock(proto, 'contentWindow', { get: () => null });
    lock(proto, 'contentDocument', { get: () => null });
  }
  for (const ctor of ['HTMLObjectElement', 'HTMLEmbedElement', 'HTMLIFrameElement']) {
    deny(window[ctor]?.prototype, 'getSVGDocument', 'Вложенный документ');
  }
  lockSetter(window.HTMLIFrameElement?.prototype, 'src', 'iframe');
  lockSetter(window.HTMLIFrameElement?.prototype, 'srcdoc', 'iframe');
  lockSetter(window.HTMLFrameElement?.prototype, 'src', 'frame');
  lockSetter(window.HTMLObjectElement?.prototype, 'data', 'object');
  lockSetter(window.HTMLEmbedElement?.prototype, 'src', 'embed');
  lockSetter(window.HTMLScriptElement?.prototype, 'src', 'script');
  lockSetter(window.HTMLScriptElement?.prototype, 'text', 'script');
  lockSetter(window.HTMLBaseElement?.prototype, 'href', 'base');
  lockSetter(window.HTMLLinkElement?.prototype, 'href', 'link');

  const createElement = Document.prototype.createElement;
  lock(Document.prototype, 'createElement', {
    writable: false,
    value: function createElementGuarded(name, ...rest) {
      const tag = String(name);
      if (isBlockedTag(tag)) fail(`<${tag.toLowerCase()}>`);
      return apply(createElement, this, [tag, ...rest]);
    },
  });
  const createElementNS = Document.prototype.createElementNS;
  lock(Document.prototype, 'createElementNS', {
    writable: false,
    value: function createElementNSGuarded(ns, name, ...rest) {
      const tag = String(name);
      const namespace = ns === null || ns === undefined ? ns : String(ns);
      if (isBlockedTag(tag)) fail(`<${tag.toLowerCase()}>`);
      return apply(createElementNS, this, [namespace, tag, ...rest]);
    },
  });

  // Атрибуты: обработчики on*, внешние адреса в style и атрибуты фреймов/скриптов/base/meta/link.
  const riskyAttr = (element, name) => {
    const attr = lower(name).split(':').pop();
    return attr.startsWith('on') || (isFrameLike(element) && attr !== 'class' && attr !== 'id');
  };
  for (const key of ['setAttribute', 'setAttributeNS', 'toggleAttribute']) {
    const original = Element.prototype[key];
    if (typeof original !== 'function') continue;
    lock(Element.prototype, key, {
      writable: false,
      value: function guardedAttribute(...args) {
        const nameIndex = key === 'setAttributeNS' ? 1 : 0;
        const attrName = String(args[nameIndex]);
        if (riskyAttr(this, attrName)) fail(`Атрибут ${lower(attrName)}`);
        const attr = lower(attrName).split(':').pop();
        if (attr === 'style' && key !== 'toggleAttribute') {
          checkCssSafe(key === 'setAttributeNS' ? args[2] : args[1]);
        }
        const nextArgs = args.slice();
        nextArgs[nameIndex] = attrName;
        if (key === 'setAttributeNS' && nextArgs[0] !== null && nextArgs[0] !== undefined) {
          nextArgs[0] = String(nextArgs[0]);
        }
        return apply(original, this, nextArgs);
      },
    });
  }
  for (const key of ['setAttributeNode', 'setAttributeNodeNS']) {
    const original = Element.prototype[key];
    if (typeof original !== 'function') continue;
    lock(Element.prototype, key, {
      writable: false,
      value: function guardedAttributeNode(attr) {
        const attrName =
          attr instanceof Attr && attrNameGet
            ? String(apply(attrNameGet, attr, []))
            : String(attr?.name || '');
        if (riskyAttr(this, attrName)) fail('Атрибут');
        if (isStyleAttr(attr)) checkCssSafe(attr.value);
        return apply(original, this, [attr]);
      },
    });
  }
  for (const key of ['setNamedItem', 'setNamedItemNS']) {
    deny(window.NamedNodeMap?.prototype, key, 'NamedNodeMap');
  }
  for (const key of ['value', 'nodeValue', 'textContent']) {
    const proto = key === 'value' ? Attr.prototype : Node.prototype;
    const original = describe(proto, key);
    if (!original || !original.set) continue;
    lock(proto, key, {
      get: original.get,
      set(next) {
        if (this instanceof Attr) {
          const owner = attrOwnerGet ? apply(attrOwnerGet, this, []) : this.ownerElement;
          const attrName = attrNameGet ? apply(attrNameGet, this, []) : this.name;
          if (riskyAttr(owner, attrName)) fail('Атрибут');
          if (isStyleAttr(this)) checkCssSafe(next);
        }
        if (key !== 'value') {
          if (isStyleElement(this)) checkCssSafe(next);
          if (this.parentElement && isStyleElement(this.parentElement)) {
            checkCssSafe(combinedStyleText(this.parentElement, this, String(next ?? '')));
          }
        }
        return apply(original.set, this, [next]);
      },
    });
  }
  for (const key of ['innerText', 'outerText']) {
    const original = describe(window.HTMLElement?.prototype || {}, key);
    if (!original || !original.set) continue;
    lock(window.HTMLElement.prototype, key, {
      get: original.get,
      set(next) {
        if (isStyleElement(this)) checkCssSafe(next);
        return apply(original.set, this, [next]);
      },
    });
  }
  if (window.CharacterData?.prototype) {
    const dataDesc = describe(window.CharacterData.prototype, 'data');
    if (dataDesc?.set) {
      lock(window.CharacterData.prototype, 'data', {
        get: dataDesc.get,
        set(next) {
          if (this.parentElement && isStyleElement(this.parentElement)) {
            checkCssSafe(combinedStyleText(this.parentElement, this, String(next ?? '')));
          }
          return apply(dataDesc.set, this, [next]);
        },
      });
    }
    for (const method of ['appendData', 'insertData', 'replaceData']) {
      const orig = window.CharacterData.prototype[method];
      if (typeof orig !== 'function') continue;
      lock(window.CharacterData.prototype, method, {
        writable: false,
        value: function guardedCharData(...args) {
          if (this.parentElement && isStyleElement(this.parentElement)) {
            const cur = String(this.data || '');
            let nextText = cur;
            if (method === 'appendData') nextText = cur + String(args[0] ?? '');
            else if (method === 'insertData') {
              const off = Number(args[0]) || 0;
              nextText = cur.slice(0, off) + String(args[1] ?? '') + cur.slice(off);
            } else {
              const off = Number(args[0]) || 0;
              const cnt = Number(args[1]) || 0;
              nextText = cur.slice(0, off) + String(args[2] ?? '') + cur.slice(off + cnt);
            }
            checkCssSafe(combinedStyleText(this.parentElement, this, nextText));
          }
          return apply(orig, this, args);
        },
      });
    }
  }
  for (const key of ['appendChild', 'insertBefore', 'replaceChild']) {
    const orig = Node.prototype[key];
    if (typeof orig !== 'function') continue;
    lock(Node.prototype, key, {
      writable: false,
      value: function guardedNodeInsert(node, ...rest) {
        if (isStyleElement(this)) {
          const added = nodeText(node);
          checkCssSafe(added);
          checkCssSafe(String(this.textContent || '') + added);
        }
        return apply(orig, this, [node, ...rest]);
      },
    });
  }
  for (const key of ['append', 'prepend', 'replaceChildren']) {
    const orig = Element.prototype[key];
    if (typeof orig !== 'function') continue;
    lock(Element.prototype, key, {
      writable: false,
      value: function guardedElementInsert(...nodes) {
        if (isStyleElement(this)) {
          const added = nodes.map(nodeText).join('');
          checkCssSafe(added);
          const base = key === 'replaceChildren' ? '' : String(this.textContent || '');
          const next = key === 'prepend' ? added + base : base + added;
          checkCssSafe(next);
        }
        return apply(orig, this, nodes);
      },
    });
  }

  // Встроенные стили (el.style) и CSSStyleSheet / CSSRule: те же запреты на внешние url().
  // Свойства вроде el.style.backgroundImage в Chromium идут через interceptor на экземпляре,
  // а не через дескрипторы прототипа, поэтому оборачиваем сам getter `.style` в Proxy.
  const wrappedStyles = new WeakMap();
  const wrapStyleDeclaration = (style) => {
    if (!style || typeof style !== 'object') return style;
    const cached = wrappedStyles.get(style);
    if (cached) return cached;
    const proxy = new Proxy(style, {
      get(target, prop) {
        if (prop === 'setProperty') {
          return (name, value, priority) => {
            checkCssSafe(value);
            checkCssSafe(`${name}:${value}`);
            return target.setProperty(name, value, priority);
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
      set(target, prop, value) {
        if (typeof prop === 'string') checkCssSafe(value);
        target[prop] = value;
        return true;
      },
    });
    wrappedStyles.set(style, proxy);
    return proxy;
  };
  for (const ctor of ['HTMLElement', 'SVGElement', 'MathMLElement', 'CSSStyleRule']) {
    const proto = window[ctor]?.prototype;
    const desc = describe(proto || {}, 'style');
    if (!desc?.get) continue;
    lock(proto, 'style', {
      get() {
        return wrapStyleDeclaration(apply(desc.get, this, []));
      },
      ...(desc.set ? { set: desc.set } : {}),
    });
  }
  if (window.CSSStyleDeclaration?.prototype) {
    const cssProto = window.CSSStyleDeclaration.prototype;
    const cssTextDesc = describe(cssProto, 'cssText');
    if (cssTextDesc?.set) {
      lock(cssProto, 'cssText', {
        get: cssTextDesc.get,
        set(next) {
          checkCssSafe(next);
          return apply(cssTextDesc.set, this, [next]);
        },
      });
    }
    const setProp = cssProto.setProperty;
    if (typeof setProp === 'function') {
      lock(cssProto, 'setProperty', {
        writable: false,
        value: function guardedSetProperty(prop, value, priority) {
          checkCssSafe(value);
          checkCssSafe(`${prop}:${value}`);
          return apply(setProp, this, [prop, value, priority]);
        },
      });
    }
  }
  if (window.CSSStyleSheet?.prototype) {
    const sheetProto = window.CSSStyleSheet.prototype;
    for (const method of ['insertRule', 'replace', 'replaceSync']) {
      const orig = sheetProto[method];
      if (typeof orig !== 'function') continue;
      lock(sheetProto, method, {
        writable: false,
        value: function guardedSheet(cssText, ...rest) {
          checkCssSafe(cssText);
          return apply(orig, this, [cssText, ...rest]);
        },
      });
    }
    if (typeof sheetProto.addRule === 'function') {
      const origAdd = sheetProto.addRule;
      lock(sheetProto, 'addRule', {
        writable: false,
        value: function guardedAddRule(selector, style, ...rest) {
          checkCssSafe(`${selector || ''}{${style || ''}}`);
          return apply(origAdd, this, [selector, style, ...rest]);
        },
      });
    }
  }
  if (window.CSSRule?.prototype) {
    const ruleText = describe(window.CSSRule.prototype, 'cssText');
    if (ruleText?.set) {
      lock(window.CSSRule.prototype, 'cssText', {
        get: ruleText.get,
        set(next) {
          checkCssSafe(next);
          return apply(ruleText.set, this, [next]);
        },
      });
    }
  }
  if (window.CSS && typeof window.CSS.registerProperty === 'function') {
    const origReg = window.CSS.registerProperty;
    lock(window.CSS, 'registerProperty', {
      writable: false,
      value: function guardedRegisterProperty(def) {
        if (def && typeof def === 'object' && def.initialValue != null) {
          checkCssSafe(def.initialValue);
        }
        return apply(origReg, this, [def]);
      },
    });
  }

  // Парсеры HTML: через них в DOM попадают те же iframe, script и on*.
  const html = 'Вставка HTML';
  for (const proto of [Element.prototype, window.ShadowRoot?.prototype]) {
    lockSetter(proto, 'innerHTML', html);
    deny(proto, 'setHTMLUnsafe', html);
  }
  lockSetter(Element.prototype, 'outerHTML', html);
  deny(Element.prototype, 'insertAdjacentHTML', html);
  deny(Document.prototype, 'write', html);
  deny(Document.prototype, 'writeln', html);
  deny(Document.prototype, 'execCommand', html);
  deny(window.Document, 'parseHTMLUnsafe', html);
  deny(window.DOMParser?.prototype, 'parseFromString', html);
  deny(window.Range?.prototype, 'createContextualFragment', html);
  deny(window.XSLTProcessor?.prototype, 'transformToFragment', html);
  deny(window.XSLTProcessor?.prototype, 'transformToDocument', html);
}

/**
 * Код проверки мира: 'ready' или 'no-policy', если CSP мира не действует.
 * Проба — fetch('data:'): сети не трогает, а connect-src 'none' её запрещает.
 * eval для пробы не годится: V8 решает о нём при создании контекста мира.
 */
function ensureScript() {
  const flag = JSON.stringify(READY_FLAG);
  return `(async () => {
    if (globalThis[${flag}] === true) return 'ready';
    try {
      await fetch('data:,octo');
      return 'no-policy';
    } catch {
      /* connect-src 'none': CSP мира действует */
    }
    try {
      new Function('return 1')();
      return 'eval-allowed';
    } catch {
      /* script-src 'none': eval тоже заблокирован */
    }
    if (globalThis[${flag}] === true) return 'ready';
    (${hardenPageWorld.toString()})();
    Object.defineProperty(globalThis, ${flag}, {
      value: true,
      configurable: false,
      writable: false,
      enumerable: false,
    });
    return 'ready';
  })()`;
}

/**
 * Обёртка скрипта page.run. Ошибки и признак «мир не готов» возвращаются
 * объектом с одноразовым токеном: Electron заменяет текст любого исключения из
 * мира на общее «Script failed to execute», а токен не даёт коду плагина
 * подделать ответ. Без готового мира код плагина не выполняется вовсе.
 */
function wrapPageRun(code) {
  const token = crypto.randomUUID();
  const key = JSON.stringify(token);
  const source = `(async () => {
    const assign = Object.assign;
    const stringify = JSON.stringify;
    const toStr = String;
    const reply = (fields) => assign({ octoPageRun: ${key} }, fields);
    if (globalThis[${JSON.stringify(READY_FLAG)}] !== true) return reply({ notReady: true });
    let result;
    try {
      result = await (() => {
        ${code}
      })();
    } catch (error) {
      return reply({ error: toStr((error && error.message) || error) });
    }
    if (result === undefined) return reply({ result: null });
    let json;
    try {
      json = stringify(result);
    } catch {
      return reply({ error: 'Результат page.run не сериализуется в JSON' });
    }
    if (json && json.length > ${PAGE_RUN_RESULT_BYTES}) {
      return reply({ error: 'Результат page.run больше 256 КБ' });
    }
    return reply({ result });
  })()`;
  return { token, source };
}

/** Разбирает ответ обёртки: { notReady } | { error } | { result }. */
function unwrapPageRun(value, token) {
  if (!value || typeof value !== 'object' || value.octoPageRun !== token) {
    return { error: 'Некорректный ответ скрипта страницы' };
  }
  if (value.notReady === true) return { notReady: true };
  if (typeof value.error === 'string') return { error: value.error.slice(0, 500) };
  return { result: value.result === undefined ? null : value.result };
}

function worldOrigin(pluginId) {
  return `${PROTOCOL}://${pluginId}`;
}

// worldId → id плагина. id миров не переиспользуются (host.js worldIdFor),
// поэтому записи не удаляются: политика для старого id никому не мешает.
const worlds = new Map();
// processId рендерера → id миров, которым там уже выдана CSP. Политика живёт
// в процессе, а не в документе, поэтому навигация её не сбрасывает.
const configured = new Map();
const pending = new Map();
let listening = false;

function worldInfo(worldId) {
  const pluginId = worlds.get(worldId);
  return {
    worldId,
    origin: worldOrigin(pluginId),
    name: `octo-plugin ${pluginId}`,
    csp: PAGE_WORLD_CSP,
  };
}

function markConfigured(processId, worldIds) {
  if (!Number.isInteger(processId)) return;
  const set = configured.get(processId) || new Set();
  for (const id of worldIds) set.add(id);
  configured.set(processId, set);
}

function listen() {
  if (listening) return;
  listening = true;
  // preload страницы при каждой загрузке документа сразу выдаёт CSP всем
  // известным мирам — до того, как в них что-то выполнится.
  ipcMain.on('octo:plugin-worlds', (event) => {
    const list = [...worlds.keys()].map(worldInfo);
    event.returnValue = list;
    markConfigured(
      event.processId,
      list.map((item) => item.worldId),
    );
  });
  ipcMain.on('octo:plugin-world-ready', (event, token, ok) => {
    const waiter = pending.get(token);
    if (!waiter || waiter.sender !== event.sender) return;
    pending.delete(token);
    waiter.cleanup();
    if (ok === true) markConfigured(event.processId, [waiter.worldId]);
    waiter.resolve(ok === true);
  });
  ipcMain.on('octo:plugin-worlds-ready', (event, worldIds) => {
    if (!Array.isArray(worldIds)) return;
    const ready = new Set(worldIds.filter((id) => Number.isInteger(id)));
    if (!ready.size) return;
    markConfigured(event.processId, [...ready]);
    for (const [token, waiter] of pending.entries()) {
      if (waiter.sender === event.sender && ready.has(waiter.worldId)) {
        pending.delete(token);
        waiter.cleanup();
        waiter.resolve(true);
      }
    }
  });
}

// preload страницы спрашивает список миров синхронно при каждой загрузке
// документа, даже когда плагинов нет. sendSync без обработчика навсегда
// подвесит рендерер, поэтому обработчики ставятся сразу при загрузке модуля
// (main.js → plugins → host → page-world), а не при первом плагине.
if (ipcMain) listen();

/** Мир плагина появился: следующие документы получат его CSP из preload. */
function registerWorld(worldId, pluginId) {
  listen();
  worlds.set(worldId, pluginId);
}

/** Просит preload страницы выдать миру CSP и ждёт ответа. */
function requestWorldPolicy(wc, worldId) {
  listen();
  return new Promise((resolve) => {
    let initializing = false;
    try {
      initializing = !wc.getURL() || wc.isLoading();
    } catch {
      initializing = false;
    }
    const timeoutMs = initializing ? STARTUP_ACK_TIMEOUT_MS : ACK_TIMEOUT_MS;
    const token = crypto.randomUUID();
    let onDomReady = null;
    const cleanup = () => {
      clearTimeout(timer);
      if (onDomReady && wc && !wc.isDestroyed()) {
        wc.removeListener('dom-ready', onDomReady);
      }
      onDomReady = null;
    };
    const timer = setTimeout(() => {
      pending.delete(token);
      cleanup();
      resolve(false);
    }, timeoutMs);
    pending.set(token, { sender: wc, worldId, resolve, cleanup });
    if (initializing && wc && !wc.isDestroyed()) {
      onDomReady = () => {
        onDomReady = null;
        if (!pending.has(token) || wc.isDestroyed()) return;
        try {
          wc.send('octo:plugin-world', { token, ...worldInfo(worldId) });
        } catch {
          /* страница уже закрывается */
        }
      };
      wc.once('dom-ready', onDomReady);
    }
    try {
      wc.send('octo:plugin-world', { token, ...worldInfo(worldId) });
    } catch {
      pending.delete(token);
      cleanup();
      resolve(false);
    }
  });
}

function processIdOf(wc) {
  try {
    return wc.mainFrame?.processId;
  } catch {
    return undefined;
  }
}

/**
 * Выдаёт CSP миру в текущем процессе страницы, если ещё не выдана. Вызывать
 * до любого кода в мире: так CSP действует и на eval с первого же вызова.
 */
async function prepareWorld(wc, worldId) {
  if (!worlds.has(worldId)) return false;
  if (configured.get(processIdOf(wc))?.has(worldId)) return true;
  return requestWorldPolicy(wc, worldId);
}

/**
 * Готовит мир плагина в текущем документе страницы. true — CSP действует и
 * замки стоят; false — выполнять код плагина нельзя.
 */
async function ensurePageWorld(wc, worldId) {
  const run = () => wc.executeJavaScriptInIsolatedWorld(worldId, [{ code: ensureScript() }]);
  try {
    if (!(await prepareWorld(wc, worldId))) return false;
    const status = await run();
    if (status === 'ready') return true;
    if (status === 'eval-allowed') return false;
    // Процесс сменился без нашего ведома: выдаём политику заново.
    configured.delete(processIdOf(wc));
    if (!(await requestWorldPolicy(wc, worldId))) return false;
    return (await run()) === 'ready';
  } catch {
    return false;
  }
}

module.exports = {
  PAGE_WORLD_CSP,
  READY_FLAG,
  registerWorld,
  prepareWorld,
  ensurePageWorld,
  wrapPageRun,
  unwrapPageRun,
  worldOrigin,
  hardenPageWorld,
};
