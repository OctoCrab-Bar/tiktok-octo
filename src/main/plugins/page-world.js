'use strict';

const crypto = require('node:crypto');
const acorn = require('acorn');
const { ipcMain } = require('electron');
const { PROTOCOL } = require('./constants');

/**
 * Изолированный мир страницы, где выполняются скрипты плагинов
 * (octo.page.run, getMediaInfo, watch).
 *
 * Граница проводится в самом Chromium:
 *
 *  1. Миру выдаётся своя CSP через webFrame.setIsolatedWorldInfo
 *     (это умеет только preload страницы, см. region-preload.js). Она
 *     запрещает fetch/XHR/WebSocket/sendBeacon/EventSource и import() с чужих
 *     адресов, а без 'unsafe-eval' — eval, Function и constructor.constructor.
 *     Картинки, медиа и шрифты разрешены с origin страницы ('self'), data: и blob:.
 *  2. Перед первым скриптом в документе в мир ставятся замки
 *     (hardenPageWorld): cookie и хранилища сайта, iframe/object/script/base/
 *     meta/link, window.open и атрибуты on*. DOM, innerHTML и стили свободны.
 *  3. Признак готовности мира ставится только если CSP действительно
 *     работает (проба fetch('data:') отклонена), а обёртка page.run
 *     (wrapPageRun) проверяет его в том же вызове. Если политика не применилась
 *     (preload не ответил), скрипт плагина не выполняется вовсе.
 */

const PAGE_WORLD_CSP = [
  "default-src 'none'",
  // Без 'unsafe-eval': eval, Function и [].constructor.constructor падают.
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const READY_FLAG = '__octoPageWorldReady';
const PAGE_RUN_RESULT_BYTES = 8 * 1024 * 1024;
const ACK_TIMEOUT_MS = 3000;
const STARTUP_ACK_TIMEOUT_MS = 8000;

/**
 * Замки внутри мира плагина. Функция сериализуется в мир, поэтому не должна
 * ссылаться ни на что снаружи. Каждый замок в своём try: если Chromium
 * переименует свойство, остальные всё равно встанут.
 */
function hardenPageWorld(bridgeToken, worldId) {
  const { Document, Element, Attr } = window;
  const apply = Reflect.apply;
  const define = Object.defineProperty;
  const describe = Object.getOwnPropertyDescriptor;
  const stringify = JSON.stringify;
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
  const origInnerHtmlDesc = describe(Element.prototype, 'innerHTML');
  const origOuterHtmlDesc = describe(Element.prototype, 'outerHTML');
  const origInsertAdjHtml = Element.prototype.insertAdjacentHTML;
  const origCreateFrag = window.Range?.prototype?.createContextualFragment;
  const origShadowInnerDesc = window.ShadowRoot
    ? describe(window.ShadowRoot.prototype, 'innerHTML')
    : null;
  const origNodeValueDesc = describe(window.Node?.prototype, 'nodeValue');
  const origTextContentDesc = describe(window.Node?.prototype, 'textContent');
  const origRemoveAttr = Element.prototype.removeAttribute;
  const origRemoveChild = window.Node?.prototype?.removeChild;
  const origChildNodesGet = describe(window.Node?.prototype, 'childNodes')?.get;
  const origAttrsGet = describe(Element.prototype, 'attributes')?.get;
  const origTplContentGet = describe(window.HTMLTemplateElement?.prototype, 'content')?.get;
  const attrValueDesc = describe(Attr.prototype, 'value');
  const jsProtoRe = /^\s*(?:javascript|vbscript):/i;
  const uriAttrs = new Set(['href', 'src', 'xlink:href', 'action', 'formaction']);

  const sanitizeSubtree = (root) => {
    if (!root) return;
    const list = origChildNodesGet ? Array.from(apply(origChildNodesGet, root, [])) : [];
    for (const child of list) {
      if (!child || child.nodeType !== 1) continue;
      const local = elLocalNameGet ? apply(elLocalNameGet, child, []) : child.localName;
      if (isBlockedTag(local)) {
        if (origRemoveChild) apply(origRemoveChild, root, [child]);
        continue;
      }
      const attrs = origAttrsGet ? Array.from(apply(origAttrsGet, child, [])) : [];
      for (const attr of attrs) {
        const rawName = attrNameGet ? apply(attrNameGet, attr, []) : attr.name;
        const attrName = lower(rawName);
        const attrLocal = attrName.split(':').pop();
        if (attrLocal.startsWith('on')) {
          apply(origRemoveAttr, child, [rawName]);
          continue;
        }
        if (uriAttrs.has(attrName) || uriAttrs.has(attrLocal)) {
          const val = attrValueDesc?.get
            ? String(apply(attrValueDesc.get, attr, []))
            : String(attr.value || '');
          if (jsProtoRe.test(val)) {
            apply(origRemoveAttr, child, [rawName]);
          }
        }
      }
      if (lower(local) === 'template' && origTplContentGet) {
        sanitizeSubtree(apply(origTplContentGet, child, []));
      }
      sanitizeSubtree(child);
    }
  };

  const sanitizeHtml = (rawHtml) => {
    if (!origInnerHtmlDesc?.set || !origInnerHtmlDesc?.get || !origTplContentGet) {
      return String(rawHtml ?? '');
    }
    const tpl = apply(createElement, document, ['template']);
    apply(origInnerHtmlDesc.set, tpl, [String(rawHtml ?? '')]);
    sanitizeSubtree(apply(origTplContentGet, tpl, []));
    return apply(origInnerHtmlDesc.get, tpl, []);
  };

  if (origInnerHtmlDesc?.set && origInnerHtmlDesc?.get) {
    lock(Element.prototype, 'innerHTML', {
      get: origInnerHtmlDesc.get,
      set(html) {
        return apply(origInnerHtmlDesc.set, this, [sanitizeHtml(html)]);
      },
    });
  }
  if (origOuterHtmlDesc?.set && origOuterHtmlDesc?.get) {
    lock(Element.prototype, 'outerHTML', {
      get: origOuterHtmlDesc.get,
      set(html) {
        return apply(origOuterHtmlDesc.set, this, [sanitizeHtml(html)]);
      },
    });
  }
  if (typeof origInsertAdjHtml === 'function') {
    lock(Element.prototype, 'insertAdjacentHTML', {
      writable: false,
      value: function guardedInsertAdjacentHTML(position, html) {
        return apply(origInsertAdjHtml, this, [position, sanitizeHtml(html)]);
      },
    });
  }
  if (typeof origCreateFrag === 'function') {
    lock(window.Range.prototype, 'createContextualFragment', {
      writable: false,
      value: function guardedCreateContextualFragment(html) {
        return apply(origCreateFrag, this, [sanitizeHtml(html)]);
      },
    });
  }
  if (origShadowInnerDesc?.set && origShadowInnerDesc?.get) {
    lock(window.ShadowRoot.prototype, 'innerHTML', {
      get: origShadowInnerDesc.get,
      set(html) {
        return apply(origShadowInnerDesc.set, this, [sanitizeHtml(html)]);
      },
    });
  }
  deny(Element.prototype, 'setHTMLUnsafe', 'setHTMLUnsafe');
  deny(window.ShadowRoot?.prototype, 'setHTMLUnsafe', 'setHTMLUnsafe');
  deny(Document, 'parseHTMLUnsafe', 'parseHTMLUnsafe');
  deny(Document.prototype, 'write', 'document.write');
  deny(Document.prototype, 'writeln', 'document.writeln');

  for (const ctor of ['HTMLAnchorElement', 'HTMLAreaElement']) {
    const desc = describe(window[ctor]?.prototype, 'href');
    if (desc?.set && desc?.get) {
      lock(window[ctor].prototype, 'href', {
        get: desc.get,
        set(next) {
          if (jsProtoRe.test(String(next ?? ''))) fail('javascript: URL');
          return apply(desc.set, this, [next]);
        },
      });
    }
  }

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

  // Атрибуты: обработчики on*, javascript: и атрибуты фреймов/скриптов/base/meta/link.
  const riskyAttr = (element, name) => {
    const attr = lower(name).split(':').pop();
    return attr.startsWith('on') || (isFrameLike(element) && attr !== 'class' && attr !== 'id');
  };
  const riskyAttrValue = (name, val) => {
    const full = lower(name);
    const local = full.split(':').pop();
    return (uriAttrs.has(full) || uriAttrs.has(local)) && jsProtoRe.test(String(val ?? ''));
  };
  for (const key of ['setAttribute', 'setAttributeNS', 'toggleAttribute']) {
    const original = Element.prototype[key];
    if (typeof original !== 'function') continue;
    lock(Element.prototype, key, {
      writable: false,
      value: function guardedAttribute(...args) {
        const nameIndex = key === 'setAttributeNS' ? 1 : 0;
        const valIndex = key === 'setAttributeNS' ? 2 : 1;
        const attrName = String(args[nameIndex]);
        if (riskyAttr(this, attrName)) fail(`Атрибут ${lower(attrName)}`);
        if (key !== 'toggleAttribute' && riskyAttrValue(attrName, args[valIndex])) {
          fail('javascript: URL');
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
        const attrVal =
          attr instanceof Attr && attrValueDesc?.get
            ? String(apply(attrValueDesc.get, attr, []))
            : String(attr?.value || '');
        if (riskyAttrValue(attrName, attrVal)) fail('javascript: URL');
        return apply(original, this, [attr]);
      },
    });
  }
  for (const key of ['setNamedItem', 'setNamedItemNS']) {
    deny(window.NamedNodeMap?.prototype, key, 'NamedNodeMap');
  }
  if (attrValueDesc?.set) {
    lock(Attr.prototype, 'value', {
      get: attrValueDesc.get,
      set(next) {
        const owner = attrOwnerGet ? apply(attrOwnerGet, this, []) : this.ownerElement;
        const attrName = attrNameGet ? apply(attrNameGet, this, []) : this.name;
        if (riskyAttr(owner, attrName) || riskyAttrValue(attrName, next)) fail('Атрибут');
        return apply(attrValueDesc.set, this, [next]);
      },
    });
  }
  const guardNodeText = (desc) => {
    if (!desc?.set || !desc?.get) return null;
    return {
      get: desc.get,
      set(next) {
        if (this instanceof Attr) {
          const owner = attrOwnerGet ? apply(attrOwnerGet, this, []) : this.ownerElement;
          const attrName = attrNameGet ? apply(attrNameGet, this, []) : this.name;
          if (riskyAttr(owner, attrName) || riskyAttrValue(attrName, next)) fail('Атрибут');
        } else if (window.HTMLScriptElement && this instanceof window.HTMLScriptElement) {
          fail('script');
        }
        return apply(desc.set, this, [next]);
      },
    };
  };
  const nodeValLocked = guardNodeText(origNodeValueDesc);
  if (nodeValLocked) lock(window.Node?.prototype, 'nodeValue', nodeValLocked);
  const textContentLocked = guardNodeText(origTextContentDesc);
  if (textContentLocked) lock(window.Node?.prototype, 'textContent', textContentLocked);

  lock(globalThis, '__octoSafeStringify', {
    writable: false,
    value: (val) => stringify(val),
  });

  // Двусторонний мост «страница ↔ плагин» с проверкой секретного токена в preload.
  if (typeof bridgeToken === 'string' && bridgeToken && Number.isInteger(worldId)) {
    const CustomEv = window.CustomEvent;
    const dispatch = window.dispatchEvent.bind(window);
    const listeners = new Map();
    const rpcHandlers = new Map();
    const pendingRpc = new Map();
    const cleanupHandlers = [];
    let rpcSeq = 0;
    const MAX_BRIDGE_BYTES = 8 * 1024 * 1024;
    const emitRaw = (channel, data) => {
      const ch = String(channel || '').slice(0, 64);
      if (!ch) return false;
      let json = 'null';
      try {
        json = stringify(data === undefined ? null : data);
      } catch {
        throw new Error('octoBridge: данные не сериализуются в JSON');
      }
      if (json && json.length > MAX_BRIDGE_BYTES) {
        throw new Error('octoBridge: сообщение больше 8 МБ');
      }
      dispatch(
        new CustomEv('__octo_pb', {
          detail: { octoPb: true, worldId, token: bridgeToken, channel: ch, json },
        }),
      );
      return true;
    };
    const bridge = Object.freeze({
      emit(channel, data) {
        return emitRaw(channel, data);
      },
      postMessage(channel, data) {
        return emitRaw(channel, data);
      },
      on(channel, handler) {
        const ch = String(channel || '').slice(0, 64);
        if (!ch || typeof handler !== 'function') return () => {};
        let set = listeners.get(ch);
        if (!set) {
          set = new Set();
          listeners.set(ch, set);
        }
        set.add(handler);
        return () => set.delete(handler);
      },
      handle(method, handler) {
        const name = String(method || '').slice(0, 80);
        if (!name || typeof handler !== 'function') return () => {};
        rpcHandlers.set(name, handler);
        return () => {
          if (rpcHandlers.get(name) === handler) rpcHandlers.delete(name);
        };
      },
      invoke(method, data, options) {
        const name = String(method || '').slice(0, 80);
        if (!name) return Promise.reject(new Error('octoBridge.invoke: нужен method'));
        const timeoutMs = Math.min(
          60_000,
          Math.max(500, Number(options && options.timeoutMs) || 15_000),
        );
        const rpcId = `pb-${++rpcSeq}-${Date.now().toString(36)}`;
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pendingRpc.delete(rpcId);
            reject(new Error(`octoBridge.invoke(${name}): таймаут`));
          }, timeoutMs);
          pendingRpc.set(rpcId, { resolve, reject, timer });
          try {
            emitRaw('__octo_rpc_req', { rpcId, method: name, data });
          } catch (err) {
            clearTimeout(timer);
            pendingRpc.delete(rpcId);
            reject(err);
          }
        });
      },
      onCleanup(fn) {
        if (typeof fn !== 'function') return () => {};
        cleanupHandlers.push(fn);
        return () => {
          const idx = cleanupHandlers.indexOf(fn);
          if (idx >= 0) cleanupHandlers.splice(idx, 1);
        };
      },
    });
    lock(globalThis, 'octoBridge', { value: bridge, writable: false });
    lock(globalThis, '__octoRunCleanup', {
      writable: false,
      value() {
        const list = cleanupHandlers.splice(0);
        for (const fn of list) {
          try {
            fn();
          } catch {
            /* ошибка cleanup */
          }
        }
        listeners.clear();
        rpcHandlers.clear();
        for (const waiter of pendingRpc.values()) {
          clearTimeout(waiter.timer);
          try {
            waiter.reject(new Error('Плагин выгружен'));
          } catch {
            /* ignore */
          }
        }
        pendingRpc.clear();
      },
    });
    lock(globalThis, '__octoDeliverBridge', {
      writable: false,
      value(channel, data) {
        const ch = String(channel || '');
        if (ch === '__octo_rpc_res' && data && typeof data === 'object' && data.rpcId) {
          const waiter = pendingRpc.get(data.rpcId);
          if (waiter) {
            pendingRpc.delete(data.rpcId);
            clearTimeout(waiter.timer);
            if (data.ok) waiter.resolve(data.result);
            else waiter.reject(new Error(String(data.error || 'RPC error')));
          }
          return;
        }
        if (ch === '__octo_rpc_req' && data && typeof data === 'object' && data.rpcId) {
          const fn = rpcHandlers.get(String(data.method || ''));
          if (!fn) {
            try {
              emitRaw('__octo_rpc_res', {
                rpcId: data.rpcId,
                ok: false,
                error: `Метод не зарегистрирован на странице: ${String(data.method || '')}`,
              });
            } catch {}
            return;
          }
          Promise.resolve()
            .then(() => fn(data.data))
            .then(
              (result) => {
                try {
                  emitRaw('__octo_rpc_res', { rpcId: data.rpcId, ok: true, result });
                } catch (err) {
                  try {
                    emitRaw('__octo_rpc_res', {
                      rpcId: data.rpcId,
                      ok: false,
                      error: String((err && err.message) || err),
                    });
                  } catch {}
                }
              },
              (err) => {
                try {
                  emitRaw('__octo_rpc_res', {
                    rpcId: data.rpcId,
                    ok: false,
                    error: String((err && err.message) || err),
                  });
                } catch {}
              },
            );
          return;
        }
        const set = listeners.get(ch);
        if (!set) return;
        for (const fn of [...set]) {
          try {
            fn(data);
          } catch {
            /* ошибка обработчика в странице */
          }
        }
      },
    });
  }
}

/**
 * Код проверки мира: 'ready' или 'no-policy', если CSP мира не действует.
 * Проба — fetch('data:'): сети не трогает, а connect-src 'none' её запрещает.
 * eval для пробы не годится: V8 решает о нём при создании контекста мира.
 */
function ensureScript(worldId) {
  const flag = JSON.stringify(READY_FLAG);
  const bridgeToken = worldTokens.get(worldId) || '';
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
    (${hardenPageWorld.toString()})(${JSON.stringify(bridgeToken)}, ${Number(worldId) || 0});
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
function wrapPageRun(code, args) {
  const srcCode = typeof code === 'string' ? code : '';
  try {
    acorn.parse(`async (args) => {\n${srcCode}\n}`, { ecmaVersion: 2024 });
  } catch (err) {
    throw new Error(`Синтаксическая ошибка page.run: ${err?.message || 'некорректный код'}`);
  }
  let argsJson = 'undefined';
  if (args !== undefined) {
    try {
      argsJson = JSON.stringify(args);
    } catch {
      throw new Error('Аргументы page.run не сериализуются в JSON');
    }
    if (argsJson && Buffer.byteLength(argsJson, 'utf8') > PAGE_RUN_RESULT_BYTES) {
      throw new Error('Аргументы page.run больше 8 МБ');
    }
  }
  const token = crypto.randomUUID();
  const key = JSON.stringify(token);
  const source = `(async () => {
    const assign = Object.assign;
    const stringify =
      typeof globalThis.__octoSafeStringify === 'function'
        ? globalThis.__octoSafeStringify
        : JSON.stringify;
    const toStr = String;
    const reply = (fields) => assign({ octoPageRun: ${key} }, fields);
    if (globalThis[${JSON.stringify(READY_FLAG)}] !== true) return reply({ notReady: true });
    const __octoArgs = ${argsJson};
    let result;
    try {
      result = await (async (args) => {
        ${srcCode}
      })(__octoArgs);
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
      return reply({ error: 'Результат page.run больше 8 МБ' });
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
  const result = value.result === undefined ? null : value.result;
  if (result !== null) {
    try {
      const serialized = JSON.stringify(result);
      if (serialized && Buffer.byteLength(serialized, 'utf8') > PAGE_RUN_RESULT_BYTES) {
        return { error: 'Результат page.run больше 8 МБ' };
      }
    } catch {
      return { error: 'Результат page.run не сериализуется в JSON' };
    }
  }
  return { result };
}

function worldOrigin(pluginId) {
  return `${PROTOCOL}://${pluginId}`;
}

// worldId → id плагина. id миров не переиспользуются (host.js worldIdFor),
// поэтому записи не удаляются: политика для старого id никому не мешает.
const worlds = new Map();
// worldId → секретный токен двустороннего моста (виден только preload и main).
const worldTokens = new Map();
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
    bridgeToken: worldTokens.get(worldId) || '',
  };
}

function isTrustedPageSender(sender) {
  if (!sender || sender.isDestroyed?.()) return false;
  try {
    const url = String(sender.getURL?.() || '');
    if (url.startsWith(`${PROTOCOL}://`) || url.startsWith('file:')) return false;
  } catch {
    return false;
  }
  return true;
}

const watchedSenders = new WeakSet();

function trackSenderCleanup(sender, processId) {
  if (!sender || watchedSenders.has(sender) || !Number.isInteger(processId)) return;
  watchedSenders.add(sender);
  const drop = () => {
    configured.delete(processId);
  };
  sender.once?.('destroyed', drop);
  sender.once?.('render-process-gone', drop);
}

function markConfigured(processId, worldIds, sender = null) {
  if (!Number.isInteger(processId)) return;
  const set = configured.get(processId) || new Set();
  for (const id of worldIds) set.add(id);
  configured.set(processId, set);
  while (configured.size > 64) {
    const oldest = configured.keys().next().value;
    if (oldest === undefined) break;
    configured.delete(oldest);
  }
  if (sender) trackSenderCleanup(sender, processId);
}

function getBootstrapWorlds(event) {
  if (!event || !isTrustedPageSender(event.sender)) return [];
  const list = [...worlds.keys()].map(worldInfo);
  markConfigured(
    event.processId,
    list.map((item) => item.worldId),
    event.sender,
  );
  return list;
}

function listen() {
  if (listening) return;
  listening = true;
  // preload страницы при каждой загрузке документа сразу выдаёт CSP всем
  // известным мирам — до того, как в них что-то выполнится.
  ipcMain.on('octo:plugin-worlds', (event) => {
    event.returnValue = getBootstrapWorlds(event);
  });
  ipcMain.on('octo:plugin-world-ready', (event, token, ok) => {
    const waiter = pending.get(token);
    if (!waiter || waiter.sender !== event.sender) return;
    pending.delete(token);
    waiter.cleanup();
    if (ok === true) markConfigured(event.processId, [waiter.worldId], event.sender);
    waiter.resolve(ok === true);
  });
  ipcMain.on('octo:plugin-worlds-ready', (event, worldIds) => {
    if (!isTrustedPageSender(event.sender) || !Array.isArray(worldIds)) return;
    const ready = new Set(worldIds.filter((id) => Number.isInteger(id)));
    if (!ready.size) return;
    markConfigured(event.processId, [...ready], event.sender);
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
  if (!worldTokens.has(worldId)) {
    worldTokens.set(worldId, crypto.randomUUID());
  }
}

function unregisterWorld(worldId) {
  const id = Number(worldId);
  worlds.delete(id);
  worldTokens.delete(id);
  for (const set of configured.values()) {
    set.delete(id);
  }
}

function verifyBridgeToken(worldId, token) {
  const expected = worldTokens.get(Number(worldId));
  return Boolean(expected && typeof token === 'string' && token === expected);
}

function pluginIdForWorld(worldId) {
  return worlds.get(Number(worldId)) || '';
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
  const run = () => wc.executeJavaScriptInIsolatedWorld(worldId, [{ code: ensureScript(worldId) }]);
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
  unregisterWorld,
  verifyBridgeToken,
  pluginIdForWorld,
  prepareWorld,
  ensurePageWorld,
  wrapPageRun,
  unwrapPageRun,
  worldOrigin,
  hardenPageWorld,
  getBootstrapWorlds,
};
