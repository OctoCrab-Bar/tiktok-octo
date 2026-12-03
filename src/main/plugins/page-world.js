'use strict';

const crypto = require('node:crypto');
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
const PAGE_RUN_RESULT_BYTES = 256 * 1024;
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

  // Атрибуты: обработчики on* и атрибуты фреймов/скриптов/base/meta/link.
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
        return apply(original, this, [attr]);
      },
    });
  }
  for (const key of ['setNamedItem', 'setNamedItemNS']) {
    deny(window.NamedNodeMap?.prototype, key, 'NamedNodeMap');
  }
  const attrValueDesc = describe(Attr.prototype, 'value');
  if (attrValueDesc?.set) {
    lock(Attr.prototype, 'value', {
      get: attrValueDesc.get,
      set(next) {
        const owner = attrOwnerGet ? apply(attrOwnerGet, this, []) : this.ownerElement;
        const attrName = attrNameGet ? apply(attrNameGet, this, []) : this.name;
        if (riskyAttr(owner, attrName)) fail('Атрибут');
        return apply(attrValueDesc.set, this, [next]);
      },
    });
  }

  // Двусторонний мост «страница ↔ плагин» с проверкой секретного токена в preload.
  if (typeof bridgeToken === 'string' && bridgeToken && Number.isInteger(worldId)) {
    const CustomEv = window.CustomEvent;
    const dispatch = window.dispatchEvent.bind(window);
    const listeners = new Map();
    const bridge = Object.freeze({
      emit(channel, data) {
        const ch = String(channel || '').slice(0, 64);
        if (!ch) return false;
        let json = 'null';
        try {
          json = stringify(data === undefined ? null : data);
        } catch {
          throw new Error('octoBridge: данные не сериализуются в JSON');
        }
        if (json && json.length > 262144) {
          throw new Error('octoBridge: сообщение больше 256 КБ');
        }
        dispatch(
          new CustomEv('__octo_pb', {
            detail: { octoPb: true, worldId, token: bridgeToken, channel: ch, json },
          }),
        );
        return true;
      },
      postMessage(channel, data) {
        return bridge.emit(channel, data);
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
    });
    lock(globalThis, 'octoBridge', { value: bridge, writable: false });
    lock(globalThis, '__octoDeliverBridge', {
      writable: false,
      value(channel, data) {
        const set = listeners.get(String(channel || ''));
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
  let argsJson = 'undefined';
  if (args !== undefined) {
    try {
      argsJson = JSON.stringify(args);
    } catch {
      throw new Error('Аргументы page.run не сериализуются в JSON');
    }
    if (argsJson && argsJson.length > PAGE_RUN_RESULT_BYTES) {
      throw new Error('Аргументы page.run больше 256 КБ');
    }
  }
  const token = crypto.randomUUID();
  const key = JSON.stringify(token);
  const source = `(async () => {
    const assign = Object.assign;
    const stringify = JSON.stringify;
    const toStr = String;
    const reply = (fields) => assign({ octoPageRun: ${key} }, fields);
    if (globalThis[${JSON.stringify(READY_FLAG)}] !== true) return reply({ notReady: true });
    const __octoArgs = ${argsJson};
    let result;
    try {
      result = await (async (args) => {
        ${code}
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
  if (!worldTokens.has(worldId)) {
    worldTokens.set(worldId, crypto.randomUUID());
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
  verifyBridgeToken,
  pluginIdForWorld,
  prepareWorld,
  ensurePageWorld,
  wrapPageRun,
  unwrapPageRun,
  worldOrigin,
  hardenPageWorld,
};
