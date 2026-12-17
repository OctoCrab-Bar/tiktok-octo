'use strict';

const crypto = require('node:crypto');
const { ipcMain } = require('electron');
const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const stickers = require('./stickers');
const logger = require('./logger');

/**
 * Быстрые ответы.
 *
 * Свои шаблоны живут в палитре команд. Выбор шаблона вставляет текст в поле
 * сообщения открытого диалога и не отправляет его: последнее слово за
 * пользователем. Вставка идёт страничным скриптом, потому что поле ввода
 * бывает и textarea, и contenteditable.
 */

const MAX_REPLIES = 20;
const MAX_LENGTH = 400;
const SLASH_TOKEN = crypto.randomBytes(16).toString('hex');
let ipcInstalled = false;

function isAuthorizedSlashSender(sender) {
  if (!sender) return false;
  if (sender === ctx.view?.webContents || sender === ctx.chatView?.webContents) return true;
  try {
    return Boolean(require('./tabs').isTabContents?.(sender));
  } catch {
    return false;
  }
}

function getSlashTokenForSender(sender) {
  return isAuthorizedSlashSender(sender) ? SLASH_TOKEN : '';
}

function installIpc() {
  if (ipcInstalled || !ipcMain || typeof ipcMain.on !== 'function') return;
  ipcInstalled = true;

  ipcMain.on('octo:slash-token', (event) => {
    event.returnValue = getSlashTokenForSender(event.sender);
  });

  ipcMain.handle('octo:plugin-chat-slash', async (event, req) => {
    if (!isAuthorizedSlashSender(event.sender)) {
      return { ok: false, error: 'Недопустимый отправитель' };
    }
    if (!req || typeof req !== 'object' || req.token !== SLASH_TOKEN) {
      return { ok: false, error: 'Неверный токен команды чата' };
    }
    try {
      return await require('./plugins').invokeChatSlash({
        pluginId: req.pluginId,
        commandId: req.commandId,
        command: req.command,
        args: req.args,
        text: req.text,
      });
    } catch (err) {
      return { ok: false, error: err?.message || 'Ошибка /slash-команды плагина' };
    }
  });
}

/** Разбирает строку шаблона вида «/привет Привет!» или берёт первое слово для /alias. */
function parseReplyTemplate(raw) {
  const clean = String(raw || '').trim();
  const explicit = clean.match(/^\/([^\s/:—–-]+)(?:\s*[:—–-]\s*|\s+)([\s\S]+)$/);
  if (explicit) {
    const slug = explicit[1].toLowerCase();
    return {
      slash: slug,
      alias: `/${explicit[1]}`,
      text: explicit[2].trim(),
      raw: clean,
    };
  }
  const firstWord = clean.match(/^[\p{L}\p{N}_-]+/u)?.[0]?.toLowerCase() || '';
  return {
    slash: firstWord,
    alias: firstWord ? `/${firstWord}` : '',
    text: clean,
    raw: clean,
  };
}

function readSettings() {
  const saved = readState().replies;
  if (!Array.isArray(saved)) return [];
  return saved
    .filter((item) => typeof item === 'string' && item.trim())
    .slice(0, MAX_REPLIES)
    .map((item) => item.trim().slice(0, MAX_LENGTH));
}

function sync() {
  ctx.replies = readSettings();
}

function set(text) {
  const list = String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_REPLIES)
    .map((line) => line.slice(0, MAX_LENGTH));

  writeState({ replies: list });
  sync();
  applyAll().catch(() => {});
  pushState();
  try {
    require('./chat-bridge').notifyAuxChanged?.();
  } catch {
    /* мост чата ещё не инициализирован */
  }
  logger.info('replies', 'set', { count: list.length });
  toast(list.length ? `Быстрых ответов: ${list.length}` : 'Быстрые ответы очищены');
}

function slashScript(entries, slashToken = '') {
  return `(() => {
    const INITIAL = ${JSON.stringify(entries)};
    let activeToken = ${JSON.stringify(slashToken)};
    if (window.__octoSlashReplies) {
      window.__octoSlashReplies.update(INITIAL, activeToken);
      return 0;
    }

    const MENU_ID = 'octo-slash-menu';
    let templates = Array.isArray(INITIAL) ? INITIAL : [];
    let activeIndex = 0;
    let openField = null;
    let visibleItems = [];
    let menuEl = null;
    let slashCallSeq = 0;

    const isSearchBox = (node) => {
      if (!node || node.nodeType !== 1) return false;
      if (node.type === 'search' || node.closest('[role="search"]')) return true;
      const hint = (
        (node.getAttribute('aria-label') || '') +
        ' ' +
        (node.getAttribute('placeholder') || '')
      ).toLowerCase();
      return hint.includes('search') || hint.includes('поиск');
    };

    const isComposer = (node) => {
      if (!node || node.nodeType !== 1 || node.readOnly || node.disabled) return false;
      if (node.closest('#octo-slash-menu')) return false;
      if (isSearchBox(node)) return false;
      if (node.tagName === 'TEXTAREA') return true;
      if (node.tagName === 'INPUT') {
        const type = String(node.type || 'text').toLowerCase();
        return type === 'text' || type === '';
      }
      return node.isContentEditable || node.getAttribute('role') === 'textbox';
    };

    const getFieldContext = (field) => {
      if (field.tagName === 'TEXTAREA' || field.tagName === 'INPUT') {
        const value = String(field.value || '');
        const pos = typeof field.selectionStart === 'number' ? field.selectionStart : value.length;
        return {
          mode: 'input',
          before: value.slice(0, pos),
          after: value.slice(pos),
        };
      }
      const full = String(field.textContent || '');
      let before = full;
      let after = '';
      try {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && sel.focusNode && field.contains(sel.focusNode)) {
          const range = document.createRange();
          range.selectNodeContents(field);
          range.setEnd(sel.focusNode, sel.focusOffset);
          before = range.toString();
          after = full.slice(before.length);
        }
      } catch {
        before = full;
        after = '';
      }
      return { mode: 'ce', before, after };
    };

    const matchSlashToken = (before) => {
      const m = String(before || '').match(/(?:^|\\s)\\/([^\\s/]{0,32})$/);
      if (!m) return null;
      return {
        query: m[1].toLowerCase(),
        start: before.length - m[1].length - 1,
      };
    };

    const filterTemplates = (query) => {
      if (!templates.length) return [];
      if (!query) return templates.slice(0, 8);
      const ranked = [];
      for (const item of templates) {
        const slash = String(item.slash || '');
        const text = String(item.text || '').toLowerCase();
        if (slash.startsWith(query)) ranked.push({ rank: 0, item });
        else if (slash.includes(query)) ranked.push({ rank: 1, item });
        else if (text.includes(query)) ranked.push({ rank: 2, item });
      }
      ranked.sort((left, right) => left.rank - right.rank);
      return ranked.slice(0, 8).map((entry) => entry.item);
    };

    const ensureMenu = () => {
      if (menuEl && menuEl.isConnected) return menuEl;
      menuEl = document.getElementById(MENU_ID);
      if (!menuEl) {
        menuEl = document.createElement('div');
        menuEl.id = MENU_ID;
        menuEl.setAttribute('role', 'listbox');
        menuEl.setAttribute('aria-label', 'Быстрые ответы');
        menuEl.style.cssText = [
          'position: fixed',
          'z-index: 2147483647',
          'min-width: 220px',
          'max-width: 360px',
          'max-height: 220px',
          'overflow-y: auto',
          'padding: 6px',
          'border-radius: 14px',
          'background: var(--octo-md-surface-container-high, #252030)',
          'color: var(--octo-md-on-surface, #f2ecf8)',
          'border: 1px solid color-mix(in srgb, var(--octo-md-outline-variant, #524a62) 55%, transparent)',
          'box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4)',
          'font: 500 13px/1.35 system-ui, -apple-system, sans-serif',
          'display: none',
        ].join(';');
        (document.body || document.documentElement).appendChild(menuEl);
      }
      return menuEl;
    };

    const closeMenu = () => {
      openField = null;
      visibleItems = [];
      activeIndex = 0;
      if (menuEl) {
        menuEl.style.display = 'none';
        menuEl.textContent = '';
      }
    };

    const positionMenu = (field) => {
      if (!menuEl) return;
      const rect = field.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const left = Math.max(8, Math.min(rect.left, vw - 240));
      menuEl.style.left = Math.round(left) + 'px';
      menuEl.style.top = '';
      menuEl.style.bottom = Math.max(12, Math.round((window.innerHeight || 720) - rect.top + 8)) + 'px';
    };

    const writeFieldText = (field, ctxInfo, nextText, caretOffset, insertedText) => {
      field.focus();
      if (ctxInfo.mode === 'input') {
        const proto =
          field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(field, nextText);
        else field.value = nextText;
        try {
          field.setSelectionRange(caretOffset, caretOffset);
        } catch {
          /* недоступно */
        }
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }

      const isRich = Boolean(
        field.classList?.contains('public-DraftEditor-content') ||
          field.hasAttribute('data-lexical-editor') ||
          field.hasAttribute('data-slate-editor') ||
          field.querySelector?.('[data-contents="true"], [data-offset-key], [data-lexical-text]'),
      );
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        if (isRich) {
          const root = field.querySelector('[data-contents="true"]') || field;
          const textNodes = [];
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let cur = walker.nextNode();
          while (cur) {
            if (cur.nodeValue && cur.nodeValue.length > 0) textNodes.push(cur);
            cur = walker.nextNode();
          }
          if (textNodes.length > 0) {
            range.setStart(textNodes[0], 0);
            range.setEnd(textNodes[textNodes.length - 1], textNodes[textNodes.length - 1].nodeValue.length);
          } else {
            const leaf =
              root.querySelector('span[data-offset-key], [data-offset-key] span, [data-lexical-text], [data-block="true"], p, div') ||
              root;
            range.setStart(leaf, 0);
            range.collapse(true);
          }
        } else {
          range.selectNodeContents(field);
        }
        sel.removeAllRanges();
        sel.addRange(range);
      }
      let ok = false;
      try {
        ok = document.execCommand('insertText', false, nextText);
      } catch {
        ok = false;
      }
      if (!ok) {
        try {
          const dt = new DataTransfer();
          dt.setData('text/plain', nextText);
          const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
          field.dispatchEvent(ev);
          ok = ev.defaultPrevented || (field.textContent || '').includes(nextText);
        } catch {
          ok = false;
        }
      }
      if (!ok && !isRich) {
        field.textContent = nextText;
        field.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            data: insertedText,
            inputType: 'insertText',
          }),
        );
      }
      if (sel && !isRich) {
        const endRange = document.createRange();
        endRange.selectNodeContents(field);
        endRange.collapse(false);
        sel.removeAllRanges();
        sel.addRange(endRange);
      }
      return true;
    };

    const runPluginSlash = (field, entry, token, ctxInfo) => {
      if (!activeToken) return;
      const callId = 'sc-' + (++slashCallSeq) + '-' + Date.now();
      let settled = false;
      let timer = null;
      const onRes = (ev) => {
        const d = ev && ev.detail;
        if (!d || d.token !== activeToken || d.callId !== callId) return;
        settled = true;
        if (timer) clearTimeout(timer);
        window.removeEventListener('__octo_slash_res', onRes, true);
        if (!field.isConnected || d.ok === false) return;
        if (typeof d.text === 'string') {
          const curCtx = getFieldContext(field);
          const nextText = ctxInfo.before.slice(0, token.start) + d.text + ctxInfo.after;
          const caret = token.start + d.text.length;
          writeFieldText(field, curCtx, nextText, caret, d.text);
        } else if (!d.keepInput) {
          const curCtx = getFieldContext(field);
          const nextText = ctxInfo.before.slice(0, token.start) + ctxInfo.after;
          writeFieldText(field, curCtx, nextText, token.start, '');
        }
      };
      timer = setTimeout(() => {
        if (!settled) window.removeEventListener('__octo_slash_res', onRes, true);
      }, 15000);
      window.addEventListener('__octo_slash_res', onRes, true);
      window.dispatchEvent(
        new CustomEvent('__octo_slash_run', {
          detail: {
            token: activeToken,
            callId,
            pluginId: entry.pluginId,
            commandId: entry.commandId,
            command: entry.slash,
            args: '',
            text: ctxInfo.before.slice(0, token.start) + ctxInfo.after,
          },
        }),
      );
    };

    const applyChoice = (field, entry) => {
      if (!field || !entry) return false;
      const ctxInfo = getFieldContext(field);
      const token = matchSlashToken(ctxInfo.before);
      if (!token) return false;
      if (entry.isPlugin) {
        runPluginSlash(field, entry, token, ctxInfo);
        return true;
      }
      const nextText = ctxInfo.before.slice(0, token.start) + entry.text + ctxInfo.after;
      const caretOffset = token.start + entry.text.length;
      return writeFieldText(field, ctxInfo, nextText, caretOffset, entry.text);
    };

    const renderMenu = (field, list) => {
      const box = ensureMenu();
      box.textContent = '';
      list.forEach((item, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'octo-slash-item';
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(index === activeIndex));
        btn.dataset.index = String(index);
        const isActive = index === activeIndex;
        btn.style.cssText = [
          'display: flex',
          'align-items: baseline',
          'gap: 8px',
          'width: 100%',
          'text-align: left',
          'padding: 7px 10px',
          'border: 0',
          'border-radius: 10px',
          'cursor: pointer',
          'background: ' + (isActive ? 'var(--octo-md-secondary-container, rgba(208,188,255,0.22))' : 'transparent'),
          'color: ' + (isActive ? 'var(--octo-md-on-secondary-container, #f2ecf8)' : 'inherit'),
          'font: inherit',
        ].join(';');

        if (item.alias) {
          const slugEl = document.createElement('span');
          slugEl.textContent = item.alias;
          slugEl.style.cssText = 'font-weight: 700; color: var(--octo-md-primary, #d0bcff); flex-shrink: 0;';
          btn.appendChild(slugEl);
        }
        const preview = document.createElement('span');
        preview.textContent = item.text;
        preview.style.cssText =
          'overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.9;';
        btn.appendChild(preview);

        btn.addEventListener('mousedown', (event) => {
          event.preventDefault();
          event.stopPropagation();
          applyChoice(field, item);
          closeMenu();
        });
        box.appendChild(btn);
      });
      positionMenu(field);
      box.style.display = 'block';
    };

    const refreshFromField = (field) => {
      if (!isComposer(field)) {
        closeMenu();
        return;
      }
      const ctxInfo = getFieldContext(field);
      const token = matchSlashToken(ctxInfo.before);
      if (!token) {
        closeMenu();
        return;
      }
      const list = filterTemplates(token.query);
      if (!list.length) {
        closeMenu();
        return;
      }
      openField = field;
      visibleItems = list;
      if (activeIndex >= visibleItems.length) activeIndex = 0;
      renderMenu(field, visibleItems);
    };

    const findEventTarget = (event) => {
      const target =
        (typeof event?.composedPath === 'function' && event.composedPath()[0]) || event?.target;
      if (target instanceof Element) {
        const editable = target.closest('textarea, input, [contenteditable="true"], [role="textbox"]');
        return editable || target;
      }
      return document.activeElement;
    };

    const onInput = (event) => {
      refreshFromField(findEventTarget(event));
    };

    const onKeyDown = (event) => {
      if (!openField || !visibleItems.length) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        activeIndex = (activeIndex + 1) % visibleItems.length;
        renderMenu(openField, visibleItems);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        activeIndex = (activeIndex - 1 + visibleItems.length) % visibleItems.length;
        renderMenu(openField, visibleItems);
      } else if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
        const chosen = visibleItems[activeIndex] || visibleItems[0];
        applyChoice(openField, chosen);
        closeMenu();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
      }
    };

    const onPointerDown = (event) => {
      if (!openField) return;
      const target = event?.target;
      if (target instanceof Element && (target.closest('#' + MENU_ID) || openField.contains(target))) {
        return;
      }
      closeMenu();
    };

    const onScrollOrResize = () => {
      if (openField && visibleItems.length) positionMenu(openField);
    };

    document.addEventListener('input', onInput, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onScrollOrResize, { passive: true });

    window.__octoSlashReplies = {
      update(nextEntries, nextToken) {
        templates = Array.isArray(nextEntries) ? nextEntries : [];
        if (typeof nextToken === 'string' && nextToken) activeToken = nextToken;
        if (openField) refreshFromField(openField);
      },
      stop() {
        closeMenu();
        document.removeEventListener('input', onInput, true);
        document.removeEventListener('keydown', onKeyDown, true);
        document.removeEventListener('pointerdown', onPointerDown, true);
        window.removeEventListener('resize', onScrollOrResize);
        if (menuEl) menuEl.remove();
        delete window.__octoSlashReplies;
      },
    };
    return 1;
  })()`;
}

function insertScript(text) {
  return `(() => {
    ${stickers.DEEP_QUERY_EXPR}
    const value = ${JSON.stringify(text)};
    const composer = findComposer();
    const candidates = deepAll(COMPOSER_SELECTOR).filter(
      (node) => isTypingField(node) && !isSearchField(node) && isVisible(node) && !node.readOnly,
    );
    const field =
      composer && !composer.readOnly && isVisible(composer)
        ? composer
        : candidates[candidates.length - 1] || null;
    if (!field) return false;

    field.focus();
    const tag = field.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      const proto = tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    const isRich = Boolean(
      field.classList?.contains('public-DraftEditor-content') ||
        field.hasAttribute('data-lexical-editor') ||
        field.hasAttribute('data-slate-editor') ||
        field.querySelector?.('[data-contents="true"], [data-offset-key], [data-lexical-text]'),
    );
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      if (isRich) {
        const root = field.querySelector('[data-contents="true"]') || field;
        const leaf =
          root.querySelector('span[data-offset-key], [data-offset-key] span, [data-lexical-text], [data-block="true"], p, div') ||
          root;
        range.selectNodeContents(leaf);
        range.collapse(false);
      } else {
        range.selectNodeContents(field);
        range.collapse(false);
      }
      selection.removeAllRanges();
      selection.addRange(range);
    }
    let inserted = false;
    try {
      inserted = document.execCommand('insertText', false, value);
    } catch (err) {
      inserted = false;
    }
    if (!inserted) {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', value);
        const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
        field.dispatchEvent(ev);
        inserted = ev.defaultPrevented || (field.textContent || '').includes(value);
      } catch {
        inserted = false;
      }
    }
    if (!inserted && !isRich) {
      field.textContent = (field.textContent || '') + value;
      field.dispatchEvent(
        new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }),
      );
    }
    return true;
  })()`;
}

async function apply(targetWc = null) {
  installIpc();
  const targets = [];
  const pushTarget = (wc) => {
    if (!wc || typeof wc.isDestroyed !== 'function' || wc.isDestroyed()) return;
    if (!targets.includes(wc)) targets.push(wc);
  };
  if (targetWc) pushTarget(targetWc);
  else {
    pushTarget(ctx.chatView?.webContents);
    const viewWc = ctx.view?.webContents;
    if (viewWc && !viewWc.isDestroyed()) {
      const viewUrl = typeof viewWc.getURL === 'function' ? viewWc.getURL() : '';
      if (process.env.OCTO_E2E === '1' || require('./chat').isChatPanelUrl(viewUrl)) {
        pushTarget(viewWc);
      }
    }
  }
  if (!targets.length) return;

  let pluginEntries = [];
  try {
    pluginEntries = (require('./plugins').getChatSlashCommands?.() || []).map((cmd) => ({
      slash: cmd.command.toLowerCase(),
      alias: `/${cmd.command}`,
      text: cmd.description ? `${cmd.title} — ${cmd.description}` : cmd.title,
      pluginId: cmd.pluginId,
      commandId: cmd.id,
      isPlugin: true,
    }));
  } catch {
    pluginEntries = [];
  }
  const parsed = [...ctx.replies.map(parseReplyTemplate), ...pluginEntries];
  const script = slashScript(parsed, SLASH_TOKEN);
  for (const wc of targets) {
    const frames = [];
    if (wc.mainFrame) frames.push(wc.mainFrame);
    try {
      const chatFrame = await stickers.findChatFrame(wc);
      if (chatFrame && !frames.includes(chatFrame)) frames.push(chatFrame);
    } catch {
      /* подфрейм чата недоступен */
    }
    if (!frames.length) {
      wc.executeJavaScript(script, false).catch(() => {});
      continue;
    }
    for (const frame of frames) {
      if (typeof frame.executeJavaScript === 'function') {
        frame.executeJavaScript(script, false).catch(() => {});
      }
    }
  }
}

async function applyAll() {
  await apply(ctx.chatView?.webContents || null);
  const viewWc = ctx.view?.webContents;
  if (viewWc && !viewWc.isDestroyed()) await apply(viewWc);
  try {
    for (const tabWc of require('./tabs').allWebContents()) {
      await apply(tabWc);
    }
  } catch {
    /* вкладки ещё не инициализированы */
  }
}

async function executeInsert(text) {
  if (
    ctx.chatOpen &&
    ctx.chatCustomUi !== false &&
    ctx.customChatView &&
    !ctx.customChatView.webContents.isDestroyed()
  ) {
    const ok = Boolean(require('./chat-ui').insertText(text));
    return { ok, missing: false };
  }
  const chatWc = ctx.chatOpen ? ctx.chatView?.webContents : null;
  const wc = chatWc && !chatWc.isDestroyed() ? chatWc : ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return { ok: false, missing: true };

  const chatFrame = await stickers.findChatFrame(wc);
  const frame = chatFrame || wc.mainFrame;
  let ok = false;
  try {
    if (frame && typeof frame.executeJavaScript === 'function') {
      ok = Boolean(await frame.executeJavaScript(insertScript(text), true));
    } else {
      ok = Boolean(await wc.executeJavaScript(insertScript(text), true));
    }
  } catch {
    ok = false;
  }
  return { ok, missing: false };
}

async function insertText(rawText) {
  const text = String(rawText ?? '').slice(0, 2000);
  if (!text) return false;
  const res = await executeInsert(text);
  return res.ok;
}

async function insert(index) {
  const raw = ctx.replies[Number(index)];
  if (typeof raw !== 'string') {
    toast('Быстрый ответ не найден');
    return false;
  }
  const text = parseReplyTemplate(raw).text;
  const res = await executeInsert(text);
  if (res.missing) {
    toast('Страница TikTok ещё не готова');
    return false;
  }
  if (res.ok) {
    toast('Ответ вставлен в поле сообщения');
  } else {
    toast('Откройте диалог в чате, чтобы вставить ответ');
  }
  return res.ok;
}

// preload страницы синхронно запрашивает токен слэш-команд при каждой загрузке
// документа (region-preload.js). Без зарегистрированного обработчика sendSync
// блокирует главный поток рендерера на 30 секунд.
installIpc();
sync();

module.exports = {
  installIpc,
  getSlashTokenForSender,
  sync,
  set,
  insert,
  insertText,
  apply,
  applyAll,
  parseReplyTemplate,
  slashScript,
};
