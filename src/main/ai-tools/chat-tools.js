'use strict';

const { ctx } = require('../app-context');
const { isTikTokUrl } = require('../shared');
const stickers = require('../stickers');
const logger = require('../logger');
const { runCmd, probeCurrentVideo } = require('./browser-tools');

function getChatWebContents() {
  if (ctx.chatView && !ctx.chatView.webContents.isDestroyed()) return ctx.chatView.webContents;
  const viewWc = ctx.view?.webContents;
  if (viewWc && !viewWc.isDestroyed()) {
    const u = viewWc.getURL() || '';
    if (/\/(?:messages|inbox)/i.test(u) || process.env.OCTO_E2E === '1') return viewWc;
  }
  return null;
}

async function ensureChatOpen() {
  if (!ctx.chatOpen && !getChatWebContents()) {
    runCmd('chat');
  }
  for (let i = 0; i < 20; i += 1) {
    const wc = getChatWebContents();
    if (wc && !wc.isDestroyed()) {
      const frame = await stickers.findChatFrame(wc).catch(() => null);
      if (frame || process.env.OCTO_E2E === '1') {
        return { wc, frame: frame || wc.mainFrame };
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const wc = getChatWebContents();
  return wc ? { wc, frame: wc.mainFrame } : null;
}

async function selectConversationByRecipient(frame, recipient) {
  const clean = String(recipient || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
  if (!clean) return { selected: true, skipped: true };

  const script = `(async () => {
    const target = ${JSON.stringify(clean)};
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const norm = (s) => String(s || '').toLowerCase().replace(/^@+/, '').replace(/\\s+/g, ' ').trim();
    const matchNode = () => {
      const nodes = document.querySelectorAll(
        '[data-e2e="chat-list-item"], [class*="ConversationItem"], [class*="DivItemWrapper"], [class*="ChatItem"], li, a, [role="listitem"], [role="button"]'
      );
      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        if (rect.width < 40 || rect.height < 20 || rect.width > window.innerWidth * 0.95) continue;
        const txt = norm(el.innerText || el.textContent);
        const aria = norm(el.getAttribute('aria-label'));
        const href = norm(el.getAttribute('href') || '');
        if (!txt && !aria && !href) continue;
        if (txt.includes(target) || aria.includes(target) || href.includes(target)) {
          return el;
        }
      }
      return null;
    };
    let found = matchNode();
    if (!found) {
      const search = document.querySelector('input[type="search"], input[placeholder*="earch" i], input[placeholder*="оиск" i]');
      if (search) {
        search.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(search, target);
        else search.value = target;
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(500);
        found = matchNode();
      }
    }
    if (!found) return { selected: false };
    found.click();
    await sleep(350);
    return { selected: true };
  })()`;

  try {
    const res = await frame.executeJavaScript(script, true);
    return res || { selected: false };
  } catch {
    return { selected: false };
  }
}

async function sendTextInFrame(frame, text) {
  const script = `(async () => {
    const text = ${JSON.stringify(text)};
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const isVisible = (el) => {
      if (!el || !el.isConnected) return false;
      const r = el.getBoundingClientRect();
      return r.width > 10 && r.height > 10;
    };
    const isSearch = (el) =>
      el.type === 'search' ||
      Boolean(el.closest('[role="search"]')) ||
      /search|поиск/i.test((el.getAttribute('placeholder') || '') + ' ' + (el.getAttribute('aria-label') || ''));

    const findField = () => {
      const sels = [
        '[data-e2e="message-input-area"] [contenteditable="true"]',
        '[data-e2e="chat-input"] [contenteditable="true"]',
        '[contenteditable="true"][role="textbox"]',
        '[contenteditable="true"]',
        'textarea',
        'input[type="text"]',
      ];
      for (const s of sels) {
        const list = [...document.querySelectorAll(s)].filter((n) => isVisible(n) && !isSearch(n) && !n.readOnly);
        if (list.length) return list[list.length - 1];
      }
      return null;
    };

    const field = findField();
    if (!field) return { ok: false, error: 'Не найдено поле ввода сообщения в открытом чате' };
    field.focus();

    if (field.tagName === 'TEXTAREA' || field.tagName === 'INPUT') {
      const proto = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(field, text);
      else field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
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
      if (isRich) {
        try {
          const dt = new DataTransfer();
          dt.setData('text/plain', text);
          const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
          field.dispatchEvent(ev);
          await sleep(30);
          ok = ev.defaultPrevented || (field.textContent || '').includes(text);
        } catch {}
      }
      if (!ok) {
        try {
          ok = document.execCommand('insertText', false, text);
        } catch {}
      }
      if (!ok && !isRich) {
        field.textContent = text;
        field.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
      }
    }

    await sleep(120);

    const buttons = [...document.querySelectorAll('button, [role="button"]')].filter((b) => {
      if (!isVisible(b) || b.disabled || b.getAttribute('aria-disabled') === 'true') return false;
      const aria = (b.getAttribute('aria-label') || '').toLowerCase();
      const txt = (b.textContent || '').trim().toLowerCase();
      const e2e = (b.getAttribute('data-e2e') || '').toLowerCase();
      const cls = typeof b.className === 'string' ? b.className : '';
      return (
        e2e.includes('message-send') ||
        e2e.includes('send-button') ||
        e2e === 'send' ||
        /SendButton|send-button/i.test(cls) ||
        /^(send|отправить)$/.test(txt) ||
        aria === 'send' ||
        aria === 'send message' ||
        aria === 'отправить' ||
        aria === 'отправить сообщение'
      );
    });
    if (buttons.length) {
      buttons[buttons.length - 1].click();
      return { ok: true, via: 'button' };
    }

    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    return { ok: true, via: 'enter' };
  })()`;

  return frame.executeJavaScript(script, true);
}

async function execChatAction(args = {}, options = {}) {
  const action = String(args.action || '').trim();
  const confirmActions = options.confirmActions !== false;
  const bypassConfirm = options.bypassConfirm === true;

  if (action === 'open_panel') {
    if (!ctx.chatOpen) runCmd('chat');
    return { ok: true, chatOpen: true };
  }
  if (action === 'close_panel') {
    if (ctx.chatOpen) runCmd('chat');
    return { ok: true, chatOpen: false };
  }

  if (action === 'send_message' || action === 'share_current_video' || action === 'send_sticker') {
    const recipient = typeof args.recipient === 'string' ? args.recipient.trim() : '';
    let text = typeof args.text === 'string' ? args.text.trim() : '';
    let stickerTarget = null;

    if (action === 'share_current_video') {
      const info = await probeCurrentVideo();
      const link = info?.videoUrl || info?.url || '';
      if (!link || !isTikTokUrl(link)) {
        return { ok: false, error: 'Не удалось получить ссылку на текущее видео TikTok' };
      }
      text = text ? `${text}\n${link}` : link;
    }

    if (action === 'send_sticker') {
      const list = ctx.stickers?.items || [];
      if (!list.length) return { ok: false, error: 'В коллекции пока нет стикеров' };
      const q = String(args.stickerId || args.query || '')
        .trim()
        .toLowerCase();
      stickerTarget =
        (q && list.find((s) => s.id === q || (s.name || '').toLowerCase().includes(q))) || list[0];
    }

    if ((action === 'send_message' || action === 'share_current_video') && !text) {
      return { ok: false, error: 'Укажите текст сообщения' };
    }

    if (confirmActions && !bypassConfirm) {
      return {
        requiresConfirmation: true,
        kind: 'chat_send',
        title:
          action === 'send_sticker'
            ? 'Отправить стикер в чат'
            : action === 'share_current_video'
              ? 'Поделиться видео в чате'
              : 'Отправить сообщение в чат',
        summary: recipient ? `Получатель: ${recipient}` : 'В текущий открытый диалог чата',
        detail:
          action === 'send_sticker' ? `Стикер: ${stickerTarget.name || stickerTarget.id}` : text,
        actionArgs: {
          ...args,
          action,
          recipient,
          text,
          stickerId: stickerTarget?.id || args.stickerId,
        },
      };
    }

    const target = await ensureChatOpen();
    if (!target) {
      return { ok: false, error: 'Не удалось открыть панель чата TikTok' };
    }

    if (recipient) {
      const picked = await selectConversationByRecipient(target.frame, recipient);
      if (!picked?.selected) {
        return {
          ok: false,
          error: `Не удалось найти переписку с «${recipient}». Откройте нужный диалог в чате сбоку и повторите.`,
        };
      }
    }

    if (action === 'send_sticker') {
      const sent = await stickers.send(stickerTarget.id);
      if (!sent?.ok) return { ok: false, error: sent?.error || 'Не удалось отправить стикер' };
      logger.info('ai-tools', 'chat sticker sent', { hasRecipient: Boolean(recipient) });
      return { ok: true, action, stickerId: stickerTarget.id };
    }

    const sent = await sendTextInFrame(target.frame, text);
    if (!sent?.ok) {
      return { ok: false, error: sent?.error || 'Не удалось отправить сообщение в чат' };
    }
    logger.info('ai-tools', 'chat message sent', {
      hasRecipient: Boolean(recipient),
      via: sent.via,
    });
    return { ok: true, action, recipient: recipient || 'active-dialog' };
  }

  return { ok: false, error: `Неизвестное действие чата: ${action}` };
}

module.exports = { execChatAction };
