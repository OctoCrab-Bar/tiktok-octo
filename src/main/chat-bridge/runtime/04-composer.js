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

const NEW_CHAT_BTN_SELECTORS = [
  '[data-e2e="dm-new-chat-button"]',
  '[data-e2e="new-chat-button"]',
  '[data-e2e="new-message-button"]',
  '[data-e2e="dm-new-message-button"]',
  '[data-e2e="compose-button"]',
  '[data-e2e="create-chat-button"]',
  'button[data-e2e*="new-chat" i]',
  'button[data-e2e*="new-message" i]',
  'button[data-e2e*="compose" i]',
  '[role="button"][data-e2e*="new-chat" i]',
  '[role="button"][data-e2e*="new-message" i]',
  '[role="button"][data-e2e*="compose" i]',
].join(', ');

const NEW_CHAT_DIALOG_SELECTORS = [
  '[role="dialog"]',
  '[aria-modal="true"]',
  '[data-e2e*="new-chat-modal" i]',
  '[data-e2e*="new-message-modal" i]',
  '[class*="NewChat" i]',
  '[class*="NewMessage" i]',
  '[class*="CreateConversation" i]',
  '[class*="CreateChat" i]',
  '[class*="SearchUserModal" i]',
].join(', ');

const NEW_CHAT_ROW_SELECTORS = [
  '[data-e2e*="search-user" i]',
  '[data-e2e*="user-item" i]',
  '[data-e2e*="contact-item" i]',
  '[data-e2e*="friend-item" i]',
  '[data-e2e*="share-user" i]',
  '[role="option"]',
  '[role="listitem"]',
  '[class*="SearchUser" i]',
  '[class*="UserItem" i]',
  '[class*="ContactItem" i]',
  '[class*="FriendItem" i]',
  '[class*="ShareUser" i]',
].join(', ');

const NEW_CHAT_CONFIRM_RE =
  /^(chat|start chat|next|send|message|create|done|далее|начать чат|чат|написать|отправить|создать|готово)$/i;
const NEW_CHAT_BTN_LABEL_RE =
  /(?:new\s*(?:chat|message)|start\s*(?:a\s*)?chat|compose|create\s*(?:chat|conversation)|нов(?:ый|ое)\s*(?:чат|сообщен)|начать\s*чат|написать\s*сообщен)/i;
const NEW_CHAT_IGNORE_RE = /(?:send|отправ|close|закры|cancel|отмен|delete|удал|search|поиск)/i;

let didMutateSidebarSearch = false;
let lastMutatedSearchInput = null;
let lastNewChatQuery = '';

const isVisibleElement = (el) => {
  if (!el || !el.isConnected) return false;
  try {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 8 && rect.height >= 8;
  } catch {
    return false;
  }
};

const isInComposerOrThread = (el) =>
  Boolean(
    el &&
    el.closest(
      '[data-e2e="dm-new-message-list"], [data-e2e="dm-new-chat-bottom"], [data-e2e="dm-new-conversation-header"], [data-e2e="message-input-area"], [class*="MessageList" i]',
    ),
  );

const findNewChatButton = () => {
  for (const el of deepAll(NEW_CHAT_BTN_SELECTORS, document, true)) {
    const target = resolveClickableButton(el);
    if (!target || target.disabled || !isVisibleElement(target) || isInComposerOrThread(target)) {
      continue;
    }
    return target;
  }
  const candidates = deepAll('button, [role="button"], a', document, true);
  for (const el of candidates) {
    if (!isVisibleElement(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') {
      continue;
    }
    if (isInComposerOrThread(el)) continue;
    if (el.closest('[role="dialog"], [aria-modal="true"]')) continue;
    if (el.closest('[data-e2e="dm-new-conversation-item"], [data-e2e="chat-list-item"]')) {
      continue;
    }
    const meta = [
      el.getAttribute('aria-label') || '',
      el.getAttribute('title') || '',
      el.getAttribute('data-e2e') || '',
      cleanDomText(el),
    ]
      .join(' ')
      .trim();
    if (!meta || NEW_CHAT_IGNORE_RE.test(meta)) continue;
    if (NEW_CHAT_BTN_LABEL_RE.test(meta)) return el;
  }
  return null;
};

const findNewChatDialog = () => {
  const dialogs = deepAll(NEW_CHAT_DIALOG_SELECTORS, document, true);
  for (const el of dialogs) {
    if (!isVisibleElement(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 100) continue;
    const hasSearch = Boolean(
      el.querySelector('input[type="search"], input[type="text"], input:not([type])'),
    );
    const hasRows = Boolean(el.querySelector(NEW_CHAT_ROW_SELECTORS + ', a[href*="/@"]'));
    if (hasSearch || hasRows) return el;
  }
  return null;
};

const findUserSearchInput = (dialog) => {
  if (dialog) {
    const inside = deepAll(
      'input[type="search"], input[type="text"], input:not([type])',
      dialog,
      true,
    );
    for (const el of inside) {
      if (!el.disabled && !el.readOnly && isVisibleElement(el)) return el;
    }
  }
  const sidebarInputs = deepAll(
    'input[type="search"], [role="search"] input, [data-e2e*="search" i] input, input[placeholder*="search" i], input[placeholder*="поиск" i], input[placeholder*="найти" i], input[aria-label*="search" i], input[aria-label*="поиск" i]',
    document,
    true,
  );
  for (const el of sidebarInputs) {
    if (el.disabled || el.readOnly || !isVisibleElement(el) || isInComposerOrThread(el)) continue;
    return el;
  }
  return null;
};

const setNativeInputValue = (input, value) => {
  if (!input) return false;
  const next = String(value || '');
  try {
    input.focus();
  } catch {}
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter) setter.call(input, next);
  else input.value = next;
  try {
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent('keyup', { bubbles: true, key: next ? 'a' : 'Backspace' }),
    );
  } catch {}
  return true;
};

const normalizeNewChatHandle = (raw) => {
  const s = String(raw || '')
    .trim()
    .replace(/^@+/, '');
  return /^[A-Za-z0-9._-]{1,64}$/.test(s) ? s : '';
};

const readKnownConversationsIndex = (selfUid) => {
  const im = findBytedIM();
  const { states } = readStoreInfo(im);
  const { list: imConvs, models } = readImConversations(im, states);
  const userLookup = extractUserLookup(im, states, models, selfUid);
  const domConvs = readDomConversations(selfUid, userLookup);
  const merged = core.mergeConversations(imConvs, domConvs, [], selfUid, userLookup);
  return { merged, userLookup };
};

const matchExistingConversation = (convs, uid, handle) => {
  const cleanUid = String(uid || '').trim();
  const lowerHandle = String(handle || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  return (
    convs.find(
      (c) =>
        (cleanUid && c.peerUid && String(c.peerUid) === cleanUid) ||
        (lowerHandle && c.handle && String(c.handle).toLowerCase() === lowerHandle),
    ) || null
  );
};

const extractCandidateFromNode = (el, domIndex, selfUid) => {
  if (!el || !isVisibleElement(el)) return null;
  let uid = String(
    el.getAttribute?.('data-uid') ||
      el.getAttribute?.('data-peer-uid') ||
      el.getAttribute?.('data-user-id') ||
      '',
  ).trim();
  let nickname = '';
  let handle = '';
  let avatarUrl = '';

  const anchor = el.matches?.('a[href*="/@"]') ? el : el.querySelector?.('a[href*="/@"]');
  if (anchor) {
    const m = /\/@([A-Za-z0-9._-]{1,64})/.exec(anchor.getAttribute('href') || '');
    if (m) handle = m[1];
  }

  for (const rn of findReactNodes(el, 2)) {
    for (const entry of rn.entries) {
      const root = entry.kind === 'props' ? entry.val : entry.val?.memoizedProps;
      if (!root || typeof root !== 'object') continue;
      const found = walkGraph(
        root,
        (o) => {
          if (!o || typeof o !== 'object') return null;
          const id = String(o.uid || o.userId || o.user_id || '').trim();
          const u = String(o.uniqueId || o.unique_id || o.username || o.userName || '').trim();
          const n = String(o.nickname || o.nickName || o.nick_name || o.displayName || '').trim();
          if (id && (u || n)) return o;
          if (u && n) return o;
          return null;
        },
        36,
        3,
      );
      if (found) {
        if (!uid) uid = String(found.uid || found.userId || found.user_id || '').trim();
        if (!handle) {
          handle = normalizeNewChatHandle(
            found.uniqueId || found.unique_id || found.username || found.userName || found.handle,
          );
        }
        if (!nickname) {
          nickname = String(
            found.nickname || found.nickName || found.nick_name || found.displayName || '',
          ).trim();
        }
        if (!avatarUrl) {
          avatarUrl =
            core.pickFirstUrl(found.avatarThumb) ||
            core.pickFirstUrl(found.avatar_thumb) ||
            core.pickFirstUrl(found.avatarMedium) ||
            core.pickFirstUrl(found.avatarUrl) ||
            core.pickFirstUrl(found.avatar) ||
            '';
        }
        break;
      }
    }
    if (uid && (handle || nickname)) break;
  }

  if (!handle) {
    const handleEl = el.querySelector?.(
      '[data-e2e*="uniqueid" i], [class*="UniqueId" i], [class*="Handle" i], [class*="UserName" i]',
    );
    if (handleEl) handle = normalizeNewChatHandle(cleanDomText(handleEl));
  }
  if (!nickname) {
    const nickEl = el.querySelector?.(
      '[data-e2e*="nickname" i], [class*="Nickname" i], [class*="DisplayName" i], [class*="Name" i], strong',
    );
    if (nickEl) nickname = cleanDomText(nickEl).slice(0, 120);
  }
  if (!handle || !nickname) {
    const lines = cleanDomText(el)
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const line of lines) {
      if (!handle && line.startsWith('@')) {
        handle = normalizeNewChatHandle(line);
      } else if (!nickname && !line.startsWith('@') && line.length <= 80) {
        nickname = line;
      }
    }
    if (!handle && lines.length === 1 && /^[A-Za-z0-9._-]{2,32}$/.test(lines[0])) {
      handle = normalizeNewChatHandle(lines[0]);
    }
  }
  if (!avatarUrl) {
    const img = el.querySelector?.('img');
    const src = img?.currentSrc || img?.getAttribute('src') || img?.getAttribute('data-src') || '';
    if (core.isValidUrl(src)) avatarUrl = src;
  }
  if (selfUid && uid && uid === String(selfUid)) return null;
  if (!uid && !handle && !nickname) return null;
  if (!uid && !handle) {
    if (
      NEW_CHAT_CONFIRM_RE.test(nickname) ||
      NEW_CHAT_IGNORE_RE.test(nickname) ||
      /^[×✕✖+−\-–—•·]+$/.test(nickname) ||
      nickname.length < 2
    ) {
      return null;
    }
  }
  if (el.setAttribute) {
    try {
      el.setAttribute('data-octo-newchat-idx', String(domIndex));
    } catch {}
  }
  return {
    uid: /^\d{5,24}$/.test(uid) ? uid : '',
    handle,
    nickname: nickname || (handle ? '@' + handle : ''),
    avatarUrl,
    domIndex,
    source: 'dom',
  };
};

const clearNewChatMarks = () => {
  for (const el of deepAll('[data-octo-newchat-idx]', document, true)) {
    try {
      el.removeAttribute('data-octo-newchat-idx');
    } catch {}
  }
};

const collectNewChatDomUsers = (dialog, searchInput, selfUid) => {
  clearNewChatMarks();
  const scope =
    dialog ||
    deepAll(
      '[role="listbox"], [data-e2e*="search-result" i], [class*="SearchResult" i], [class*="UserList" i], [class*="FriendList" i], [class*="ContactList" i]',
      document,
      true,
    ).find((el) => isVisibleElement(el) && !isInComposerOrThread(el)) ||
    null;

  let nodes = [];
  if (scope) {
    nodes = deepAll(NEW_CHAT_ROW_SELECTORS, scope, true);
    if (!nodes.length) {
      nodes = deepAll('a[href*="/@"], button, [tabindex="0"]', scope, true);
    }
  } else if (searchInput && lastNewChatQuery) {
    const listWrap = searchInput.closest('[class*="Sidebar" i], [class*="Left" i], aside') || null;
    if (listWrap) {
      nodes = deepAll(NEW_CHAT_ROW_SELECTORS, listWrap, true);
    }
  }

  const out = [];
  let idx = 0;
  for (const el of nodes) {
    if (idx >= 40) break;
    if (
      !el ||
      !isVisibleElement(el) ||
      isInComposerOrThread(el) ||
      el.closest('header, [role="search"]') ||
      el.matches?.('input, textarea, [data-e2e*="close" i]')
    ) {
      continue;
    }
    if (
      !dialog &&
      el.matches?.('[data-e2e="dm-new-conversation-item"], [data-e2e="chat-list-item"]')
    ) {
      continue;
    }
    const cand = extractCandidateFromNode(el, idx, selfUid);
    if (!cand) continue;
    out.push(cand);
    idx += 1;
  }
  return out;
};

const mergeNewChatUsers = (domUsers, profileMap, existingConvs, query, selfUid) => {
  const cleanQ = String(query || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  const byKey = new Map();
  const add = (raw) => {
    if (!raw) return;
    const uid = /^\d{5,24}$/.test(String(raw.uid || '')) ? String(raw.uid) : '';
    const handle = normalizeNewChatHandle(raw.handle);
    if (selfUid && uid && uid === String(selfUid)) return;
    const nickname = String(raw.nickname || '')
      .trim()
      .slice(0, 120);
    if (!uid && !handle && !nickname) return;
    const key = uid
      ? `uid:${uid}`
      : handle
        ? `h:${handle.toLowerCase()}`
        : `n:${nickname.toLowerCase()}`;
    const existing = matchExistingConversation(existingConvs, uid, handle);
    const prev = byKey.get(key);
    const next = {
      uid: uid || prev?.uid || '',
      handle: handle || prev?.handle || '',
      nickname:
        (isUsefulProfileName(nickname, uid) ? nickname : '') ||
        prev?.nickname ||
        (handle ? '@' + handle : '') ||
        nickname,
      avatarUrl: raw.avatarUrl || prev?.avatarUrl || '',
      domIndex:
        Number.isInteger(raw.domIndex) && raw.domIndex >= 0
          ? raw.domIndex
          : Number.isInteger(prev?.domIndex)
            ? prev.domIndex
            : -1,
      hasConversation: Boolean(existing || prev?.hasConversation),
      conversationId: existing?.id || prev?.conversationId || '',
      source: raw.source === 'dom' || prev?.source === 'dom' ? 'dom' : 'cache',
    };
    byKey.set(key, next);
  };

  for (const u of domUsers) add(u);
  for (const [k, p] of profileMap.entries()) {
    if (!p || typeof p !== 'object') continue;
    const uid = /^\d{5,24}$/.test(String(p.uid || k || '')) ? String(p.uid || k) : '';
    const handle = normalizeNewChatHandle(p.uniqueId);
    const nickname = String(p.nickname || '').trim();
    if (!uid && !handle) continue;
    if (cleanQ) {
      const hay = `${nickname} ${handle} ${uid}`.toLowerCase();
      if (!hay.includes(cleanQ)) continue;
    }
    add({
      uid,
      handle,
      nickname,
      avatarUrl: p.avatarThumb || '',
      domIndex: -1,
      source: 'cache',
    });
  }

  return Array.from(byKey.values()).slice(0, 30);
};

const findNewChatConfirmButton = (dialog) => {
  if (!dialog) return null;
  const buttons = deepAll('button, [role="button"]', dialog, true);
  for (const btn of buttons) {
    if (!isVisibleElement(btn) || btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
      continue;
    }
    const label = cleanDomText(btn).trim();
    const aria = (btn.getAttribute('aria-label') || '').trim();
    if (NEW_CHAT_CONFIRM_RE.test(label) || NEW_CHAT_CONFIRM_RE.test(aria)) {
      return btn;
    }
  }
  return null;
};

const searchNewChatUsers = async (rawQuery = '') => {
  const query = String(rawQuery || '')
    .trim()
    .replace(/^@+/, '')
    .slice(0, 64);
  lastNewChatQuery = query;
  const im = findBytedIM();
  const { storeState } = readStoreInfo(im);
  const selfUid = readSelfUid(im, storeState) || lastSelfUid;
  if (selfUid) lastSelfUid = selfUid;

  let dialog = findNewChatDialog();
  const newChatBtn = dialog ? null : findNewChatButton();
  if (!dialog && newChatBtn) {
    clickElement(newChatBtn);
    for (let i = 0; i < 6; i += 1) {
      await sleep(100);
      dialog = findNewChatDialog();
      if (dialog) break;
    }
  }

  const searchInput = findUserSearchInput(dialog);
  if (searchInput && (query || searchInput === lastMutatedSearchInput)) {
    const current = String(searchInput.value || '').trim();
    if (current !== query) {
      if (!dialog) {
        didMutateSidebarSearch = true;
        lastMutatedSearchInput = searchInput;
      }
      setNativeInputValue(searchInput, query);
      await sleep(query ? 360 : 120);
    }
  }

  let domUsers = collectNewChatDomUsers(dialog, searchInput, selfUid);
  if (query && searchInput && !domUsers.length) {
    for (let wait = 0; wait < 4; wait += 1) {
      await sleep(150);
      dialog = findNewChatDialog() || dialog;
      domUsers = collectNewChatDomUsers(dialog, searchInput, selfUid);
      if (domUsers.length) break;
    }
  }

  const { merged: existingConvs, userLookup } = readKnownConversationsIndex(selfUid);
  const combinedProfiles = new Map(knownProfiles);
  for (const [k, v] of userLookup.entries()) combinedProfiles.set(k, v);
  const users = mergeNewChatUsers(domUsers, combinedProfiles, existingConvs, query, selfUid);

  return {
    ok: true,
    query,
    nativeSupported: Boolean(dialog || newChatBtn || searchInput),
    hasDialog: Boolean(dialog),
    users,
  };
};

const startNewChat = async (target = {}) => {
  const uid = /^\d{5,24}$/.test(String(target?.uid || '').trim()) ? String(target.uid).trim() : '';
  const handle = normalizeNewChatHandle(target?.handle);
  const nickname = String(target?.nickname || target?.title || '').trim();
  const domIndex = Number.isInteger(target?.domIndex) ? target.domIndex : -1;
  const requestedConvId = String(target?.conversationId || '').trim();

  const im = findBytedIM();
  const { storeState } = readStoreInfo(im);
  const selfUid = readSelfUid(im, storeState) || lastSelfUid;
  if (selfUid) lastSelfUid = selfUid;

  const { merged: existingConvs } = readKnownConversationsIndex(selfUid);
  const existing =
    (requestedConvId && existingConvs.find((c) => c.id === requestedConvId)) ||
    matchExistingConversation(existingConvs, uid, handle);
  if (existing) {
    const sel = selectConversation({
      id: existing.id,
      domIndex: existing.domIndex,
      title: existing.title,
    });
    if (sel && sel.ok) return { ok: true, mode: 'existing', conversationId: existing.id };
  }

  const findTargetNode = () => {
    if (domIndex >= 0) {
      const byIdx = deepAll(`[data-octo-newchat-idx="${domIndex}"]`, document, true)[0];
      if (byIdx && isVisibleElement(byIdx)) return byIdx;
    }
    const lowerHandle = handle.toLowerCase();
    const lowerNick = nickname.toLowerCase();
    const dialog = findNewChatDialog();
    const searchInput = findUserSearchInput(dialog);
    const list = collectNewChatDomUsers(dialog, searchInput, selfUid);
    const hit = list.find(
      (cand) =>
        (uid && cand.uid === uid) ||
        (lowerHandle && cand.handle && cand.handle.toLowerCase() === lowerHandle) ||
        (lowerNick && cand.nickname && cand.nickname.toLowerCase() === lowerNick),
    );
    if (hit && hit.domIndex >= 0) {
      return deepAll(`[data-octo-newchat-idx="${hit.domIndex}"]`, document, true)[0] || null;
    }
    return null;
  };

  let node = findTargetNode();
  let dialog = findNewChatDialog();
  if (!node) {
    const query = handle || nickname || uid;
    if (!dialog) {
      const newChatBtn = findNewChatButton();
      if (newChatBtn) {
        clickElement(newChatBtn);
        for (let i = 0; i < 6; i += 1) {
          await sleep(100);
          dialog = findNewChatDialog();
          if (dialog) break;
        }
      }
    }
    const searchInput = findUserSearchInput(dialog);
    if (searchInput && query) {
      lastNewChatQuery = query;
      if (!dialog) {
        didMutateSidebarSearch = true;
        lastMutatedSearchInput = searchInput;
      }
      setNativeInputValue(searchInput, query);
      for (let wait = 0; wait < 6; wait += 1) {
        await sleep(150);
        node = findTargetNode();
        if (node) break;
      }
    }
  }

  if (node) {
    try {
      node.scrollIntoView({ block: 'nearest' });
    } catch {}
    clickElement(node);
    await sleep(140);
    const afterDialog = findNewChatDialog();
    if (afterDialog) {
      const confirmBtn = findNewChatConfirmButton(afterDialog);
      if (confirmBtn) {
        clickElement(confirmBtn);
        await sleep(140);
      }
    }
    clearNewChatMarks();
    didMutateSidebarSearch = false;
    lastMutatedSearchInput = null;
    lastNewChatQuery = '';
    pingDirty(100);
    return { ok: true, mode: 'native-ui' };
  }

  if (uid) {
    return { ok: false, reason: 'needs-url', uid, handle };
  }
  return { ok: false, reason: 'not-found', handle };
};

const closeNewChat = () => {
  clearNewChatMarks();
  lastNewChatQuery = '';
  const dialog = findNewChatDialog();
  if (dialog) {
    const closeBtn = deepAll(
      '[data-e2e*="close" i], button[aria-label*="close" i], button[aria-label*="закры" i]',
      dialog,
      true,
    ).find((el) => isVisibleElement(el));
    if (closeBtn) {
      clickElement(closeBtn);
    } else {
      try {
        dialog.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Escape',
            code: 'Escape',
            keyCode: 27,
            bubbles: true,
          }),
        );
      } catch {}
    }
  }
  if (didMutateSidebarSearch && lastMutatedSearchInput && lastMutatedSearchInput.isConnected) {
    setNativeInputValue(lastMutatedSearchInput, '');
  }
  didMutateSidebarSearch = false;
  lastMutatedSearchInput = null;
  pingDirty(120);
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
  searchNewChatUsers,
  startNewChat,
  closeNewChat,
  sendText,
  prepareComposer,
  submitComposer,
  hasComposerText: (rawText) => hasInsertedText(findComposer(), rawText),
  loadOlder,
};

pingDirty(60);
return true;
