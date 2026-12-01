'use strict';

const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const stickers = require('./stickers');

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
  pushState();
  toast(list.length ? `Быстрых ответов: ${list.length}` : 'Быстрые ответы очищены');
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

    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(field);
      range.collapse(false);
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
      field.textContent = (field.textContent || '') + value;
      field.dispatchEvent(
        new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }),
      );
    }
    return true;
  })()`;
}

async function insert(index) {
  const text = ctx.replies[Number(index)];
  if (typeof text !== 'string') {
    toast('Быстрый ответ не найден');
    return false;
  }

  const chatWc = ctx.chatOpen ? ctx.chatView?.webContents : null;
  const wc = chatWc && !chatWc.isDestroyed() ? chatWc : ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) {
    toast('Страница TikTok ещё не готова');
    return false;
  }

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

  if (ok) {
    toast('Ответ вставлен в поле сообщения');
  } else {
    toast('Откройте диалог в чате, чтобы вставить ответ');
  }
  return ok;
}

sync();

module.exports = { sync, set, insert };
