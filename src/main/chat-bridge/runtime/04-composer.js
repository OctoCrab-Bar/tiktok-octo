const selectConversation = (target = {}) => {
  const { id, domIndex, title } = target || {};
  const im = findBytedIM();
  const { storeState, storeObj } = readStoreInfo(im);
  const selfUid = readSelfUid(im, storeState) || lastSelfUid;
  if (selfUid) lastSelfUid = selfUid;

  const findDomNode = () => {
    let hit = null;
    if (Number.isInteger(domIndex) && domIndex >= 0) {
      hit = deepAll('[data-octo-bridge-idx="' + domIndex + '"]', document, true)[0] || null;
    }
    if (!hit && id) {
      try {
        hit =
          deepAll('[data-conversation-id="' + CSS.escape(String(id)) + '"]', document, true)[0] ||
          null;
      } catch {}
    }
    if (!hit && id) {
      const targetPeer = core.extractPeerUidFromConvId(id, selfUid);
      for (const cand of deepAll('[data-octo-bridge-idx]', document, true)) {
        const info = resolveRowFiberInfo(cand, knownProfiles);
        const candId = String(info?.id || info?.conversationId || '').trim();
        const candPeer = String(info?.peerUid || '').trim();
        if ((candId && candId === id) || (candPeer && targetPeer && candPeer === targetPeer)) {
          hit = cand;
          break;
        }
      }
    }
    if (!hit && title) {
      const lower = String(title).trim().toLowerCase();
      for (const cand of deepAll('[data-octo-bridge-idx]', document, true)) {
        if (cleanDomText(cand).toLowerCase().includes(lower)) {
          hit = cand;
          break;
        }
      }
    }
    return hit;
  };

  let node = findDomNode();
  if (!node) {
    try {
      readDomConversations(selfUid, knownProfiles);
      node = findDomNode();
    } catch {}
  }
  if (node) {
    try {
      node.scrollIntoView({ block: 'nearest' });
    } catch {}
    const rect = node.getBoundingClientRect?.() || { left: 0, top: 0, width: 0, height: 0 };
    const cx = Math.round(rect.left + Math.max(1, rect.width / 2));
    const cy = Math.round(rect.top + Math.max(1, rect.height / 2));
    const evInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: 0,
      buttons: 1,
      detail: 1,
      clientX: cx,
      clientY: cy,
    };
    const PointerCtor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
    for (const [Ctor, type] of [
      [PointerCtor, 'pointerdown'],
      [MouseEvent, 'mousedown'],
      [PointerCtor, 'pointerup'],
      [MouseEvent, 'mouseup'],
    ]) {
      try {
        node.dispatchEvent(new Ctor(type, evInit));
      } catch {}
    }
    try {
      if (typeof node.click === 'function') {
        node.click();
      } else {
        node.dispatchEvent(new MouseEvent('click', evInit));
      }
    } catch {}
    if (id) {
      lastSelectedConvId = String(id);
      lastSelectedAt = Date.now();
    }
    pingDirty(120);
    return { ok: true, mode: 'dom' };
  }

  for (const host of [storeState, storeObj]) {
    if (!host || !id) continue;
    for (const method of [
      'setActiveConversation',
      'setActiveConversationId',
      'selectConversation',
      'openConversation',
    ]) {
      if (typeof host[method] === 'function') {
        try {
          host[method](id);
          lastSelectedConvId = String(id);
          lastSelectedAt = Date.now();
          pingDirty(120);
          return { ok: true, mode: 'store' };
        } catch {}
      }
    }
  }
  return { ok: false, reason: 'not-found' };
};

const findComposer = () => {
  const candidates = deepAll(
    'textarea, input[type="text"], input:not([type]), [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]',
  );
  let best = null;
  let preferred = null;
  const msgRe = /message|сообщен|chat|чат|отправ|reply|ответ/i;
  for (const el of candidates) {
    if (!el || el.readOnly || el.disabled) continue;
    if (el.closest('[role="search"]')) continue;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') continue;
    const hint = (
      (el.getAttribute('aria-label') || '') +
      ' ' +
      (el.getAttribute('placeholder') || '') +
      ' ' +
      (el.getAttribute('data-e2e') || '')
    ).toLowerCase();
    if (hint.includes('search') || hint.includes('поиск')) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 12 && el.getClientRects().length === 0) continue;
    best = el;
    if (msgRe.test(hint)) preferred = el;
  }
  return preferred || best;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const normalizeComposerText = (str) =>
  String(str || '')
    .replace(/[\u200B\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const isRichEditor = (el) =>
  Boolean(
    el &&
    (el.classList?.contains('public-DraftEditor-content') ||
      el.hasAttribute('data-lexical-editor') ||
      el.hasAttribute('data-slate-editor') ||
      el.classList?.contains('ProseMirror') ||
      el.querySelector?.(
        '[data-contents="true"], [data-offset-key], [data-lexical-text], [data-slate-node]',
      )),
  );

const readComposerText = (field) => {
  if (!field) return '';
  if (field.tagName === 'TEXTAREA' || field.tagName === 'INPUT') {
    return String(field.value || '');
  }
  return String(field.textContent || '');
};

const hasInsertedText = (field, text) => {
  const actual = normalizeComposerText(readComposerText(field));
  const expected = normalizeComposerText(text);
  if (!actual || !expected) return false;
  if (actual.includes(expected)) return true;
  const lines = String(text || '')
    .split(/\r?\n/)
    .map(normalizeComposerText)
    .filter(Boolean);
  return lines.length > 1 && lines.every((line) => actual.includes(line));
};

const selectComposerContents = (field, rich) => {
  const sel = window.getSelection();
  if (!sel) return false;
  const range = document.createRange();
  if (rich) {
    const root = field.querySelector('[data-contents="true"]') || field;
    const textNodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let cur = walker.nextNode();
    while (cur) {
      if (cur.nodeValue && cur.nodeValue.length > 0) textNodes.push(cur);
      cur = walker.nextNode();
    }
    if (textNodes.length > 0) {
      const first = textNodes[0];
      const last = textNodes[textNodes.length - 1];
      range.setStart(first, 0);
      range.setEnd(last, last.nodeValue.length);
    } else {
      const leaf =
        root.querySelector(
          'span[data-offset-key], [data-offset-key] span, [data-lexical-text], [data-block="true"], p, div',
        ) || root;
      range.setStart(leaf, 0);
      range.collapse(true);
    }
  } else {
    range.selectNodeContents(field);
  }
  sel.removeAllRanges();
  sel.addRange(range);
  return true;
};

const isUsableSendButton = (el) => {
  if (!el || !el.isConnected) return false;
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
  if (
    el.closest(
      '[data-e2e="dm-new-message-list"], [class*="MessageList" i], [class*="MessageItem" i]',
    )
  ) {
    return false;
  }
  const st = getComputedStyle(el);
  if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};

const resolveClickableButton = (el) => {
  if (!el) return null;
  if (el.tagName === 'SVG' || el.namespaceURI === 'http://www.w3.org/2000/svg') {
    return el.closest('button, [role="button"]') || el;
  }
  return el;
};

const clickElement = (el) => {
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const init = {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: 1,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  };
  const PointerCtor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  for (const [Ctor, type] of [
    [PointerCtor, 'pointerdown'],
    [MouseEvent, 'mousedown'],
    [PointerCtor, 'pointerup'],
    [MouseEvent, 'mouseup'],
  ]) {
    try {
      el.dispatchEvent(new Ctor(type, init));
    } catch {}
  }
  if (typeof el.click === 'function') {
    el.click();
  } else {
    el.dispatchEvent(new MouseEvent('click', init));
  }
};

const findSendButton = (field) => {
  for (const el of deepAll(
    '[data-e2e="message-send-button"], [data-e2e="dm-new-send-button"], [data-e2e="chat-send-button"]',
  )) {
    const target = resolveClickableButton(el);
    if (isUsableSendButton(target)) return target;
  }

  const shareRe = /share|forward|поделит|пересл|repost/i;
  let scope = field?.parentElement || null;
  for (let depth = 0; depth < 5 && scope && scope !== document.body; depth += 1) {
    if (scope.querySelector('[data-e2e="dm-new-message-list"]')) break;
    const candidates = scope.querySelectorAll(
      '[data-e2e="message-send-button"], [data-e2e*="send" i], button[class*="Send" i], [role="button"][class*="Send" i], button[aria-label*="send" i], button[aria-label*="отправ" i], [role="button"][aria-label*="send" i], [role="button"][aria-label*="отправ" i], svg[data-e2e*="send" i]',
    );
    for (const cand of candidates) {
      if (cand === field || cand.contains(field)) continue;
      const meta =
        (cand.getAttribute('data-e2e') || '') +
        ' ' +
        (cand.getAttribute('aria-label') || '') +
        ' ' +
        (typeof cand.className === 'string' ? cand.className : '');
      if (shareRe.test(meta)) continue;
      const target = resolveClickableButton(cand);
      if (isUsableSendButton(target)) return target;
    }
    scope = scope.parentElement;
  }

  for (const el of deepAll('.StyledSendButton, button[class*="SendButton" i]')) {
    if (isUsableSendButton(el)) return el;
  }
  return null;
};

const dispatchEnter = (field) => {
  for (const type of ['keydown', 'keypress', 'keyup']) {
    field.dispatchEvent(
      new KeyboardEvent(type, {
        bubbles: true,
        cancelable: true,
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
      }),
    );
  }
};

const prepareComposer = async () => {
  const field = findComposer();
  if (!field) return { ok: false, reason: 'no-composer' };
  const tag = field.tagName;
  field.focus();
  if (tag === 'TEXTAREA' || tag === 'INPUT') {
    try {
      field.select?.();
    } catch {}
    return { ok: true, rich: false, input: true };
  }
  const rich = isRichEditor(field);
  selectComposerContents(field, rich);
  await sleep(16);
  return { ok: true, rich, input: false };
};

const submitComposer = async (rawText) => {
  const text = String(rawText || '').trim();
  const field = findComposer();
  if (!field) return { ok: false, reason: 'no-composer' };

  let sendBtn = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    sendBtn = findSendButton(field);
    if (sendBtn) break;
    await sleep(30);
  }

  if (sendBtn) {
    clickElement(sendBtn);
    let cleared = false;
    for (let wait = 0; wait < 6; wait += 1) {
      await sleep(40);
      if (!hasInsertedText(field, text) || !sendBtn.isConnected || sendBtn.disabled) {
        cleared = true;
        break;
      }
    }
    if (cleared) {
      pingDirty(160);
      return { ok: true, via: 'button', cleared: true };
    }
  }

  field.focus();
  dispatchEnter(field);
  for (let wait = 0; wait < 5; wait += 1) {
    await sleep(40);
    if (!hasInsertedText(field, text)) {
      pingDirty(160);
      return { ok: true, via: 'enter', cleared: true };
    }
  }

  const lateBtn = findSendButton(field);
  if (lateBtn && lateBtn !== sendBtn) {
    clickElement(lateBtn);
    for (let wait = 0; wait < 5; wait += 1) {
      await sleep(40);
      if (!hasInsertedText(field, text) || !lateBtn.isConnected || lateBtn.disabled) {
        pingDirty(160);
        return { ok: true, via: 'button-late', cleared: true };
      }
    }
  }

  pingDirty(160);
  return { ok: false, reason: 'submit-not-accepted', needsNativeSubmit: true };
};

const tryPasteInsert = (field, text) => {
  try {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const ev = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    field.dispatchEvent(ev);
    return ev.defaultPrevented;
  } catch {
    return false;
  }
};

const sendText = async (rawText) => {
  const text = String(rawText || '').trim();
  if (!text) return { ok: false, reason: 'empty' };
  const field = findComposer();
  if (!field) return { ok: false, reason: 'no-composer' };

  field.focus();
  const tag = field.tagName;
  if (tag === 'TEXTAREA' || tag === 'INPUT') {
    const proto = tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(field, text);
    else field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(25);
    return submitComposer(text);
  }

  const rich = isRichEditor(field);
  selectComposerContents(field, rich);
  await sleep(16);

  let inserted = false;
  if (rich) {
    // Draft.js / Lexical не допускают range.deleteContents() и прямую запись
    // textContent: это удаляет [data-contents]/[data-offset-key] и роняет редактор
    // с «Got unexpected null or undefined». Сначала пробуем paste (работает и без
    // фокуса WebContents), затем execCommand('insertText').
    tryPasteInsert(field, text);
    for (let wait = 0; wait < 3; wait += 1) {
      await sleep(25);
      if (hasInsertedText(field, text)) {
        inserted = true;
        break;
      }
    }
    if (!inserted) {
      field.focus();
      selectComposerContents(field, true);
      await sleep(16);
      try {
        document.execCommand('insertText', false, text);
      } catch {}
      for (let wait = 0; wait < 3; wait += 1) {
        await sleep(25);
        if (hasInsertedText(field, text)) {
          inserted = true;
          break;
        }
      }
    }
    if (!inserted) {
      return { ok: false, reason: 'insert-failed', needsNativeInsert: true, rich: true };
    }
  } else {
    try {
      document.execCommand('insertText', false, text);
    } catch {}
    inserted = hasInsertedText(field, text);
    if (!inserted) {
      tryPasteInsert(field, text);
      await sleep(25);
      inserted = hasInsertedText(field, text);
    }
    if (!inserted) {
      field.textContent = text;
      try {
        field.dispatchEvent(
          new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            data: text,
            inputType: 'insertText',
          }),
        );
      } catch {}
      field.dispatchEvent(
        new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }),
      );
      inserted = hasInsertedText(field, text);
    }
    if (!inserted) {
      return { ok: false, reason: 'insert-failed', needsNativeInsert: true, rich: false };
    }
  }

  return submitComposer(text);
};

const loadOlder = () => {
  const list = deepAll(
    '[data-e2e="dm-new-message-list"], [class*="MessageList" i], [class*="DivMessageList" i]',
  )[0];
  if (!list) return { ok: false };
  let scroller = list;
  if (scroller.scrollHeight <= scroller.clientHeight + 10) {
    const inner = Array.from(list.querySelectorAll('div')).find(
      (d) => d.scrollHeight > d.clientHeight + 20,
    );
    if (inner) scroller = inner;
  }
  scroller.scrollTop = 0;
  scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
  pingDirty(500);
  return { ok: true };
};

const observer = new MutationObserver(() => pingDirty(220));
if (document.body || document.documentElement) {
  observer.observe(document.body || document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

window.__octoChatBridge = {
  __token: TOKEN,
  readSnapshot,
  emitNow,
  selectConversation,
  sendText,
  prepareComposer,
  submitComposer,
  hasComposerText: (rawText) => hasInsertedText(findComposer(), rawText),
  loadOlder,
};

pingDirty(60);
return true;
