'use strict';

/**
 * Модальное окно анонса нового клиента Octo Crab.
 *
 * Разметка лежит в index.html (через shell-html/11-dialogs-welcome.html),
 * состояние приходит из main через octo:state.
 */
(() => {
  const api = window.octo;
  const $ = (id) => document.getElementById(id);

  const el = {
    root: $('octoCrabModal'),
    backdrop: $('octoCrabBackdrop'),
    close: $('octoCrabClose'),
    later: $('octoCrabLaterBtn'),
    telegram: $('octoCrabTelegramBtn'),
    handle: $('octoCrabHandleBtn'),
  };

  if (!el.root) return;

  let state = {};
  let wasOpen = false;
  let lastFocused = null;

  function visibleFocusables() {
    return [
      ...el.root.querySelectorAll('button, input, select, textarea, a[href], [tabindex]'),
    ].filter((node) => {
      if (node.disabled || node.tabIndex < 0) return false;
      if (node.hidden || node.closest('[hidden]')) return false;
      return node.offsetParent !== null || getComputedStyle(node).position === 'fixed';
    });
  }

  function render() {
    const open = Boolean(state.octoCrabPromo && state.octoCrabPromo.open);
    el.root.hidden = !open;

    if (!open) {
      if (
        wasOpen &&
        lastFocused &&
        lastFocused.isConnected &&
        typeof lastFocused.focus === 'function'
      ) {
        try {
          lastFocused.focus({ preventScroll: true });
        } catch {
          /* элемент уже недоступен */
        }
      }
      lastFocused = null;
      wasOpen = false;
      return;
    }

    if (!wasOpen) {
      lastFocused = document.activeElement;
      wasOpen = true;
      const target = el.telegram || el.close;
      target?.focus?.({ preventScroll: true });
    }
  }

  const dismiss = () => api.cmd('octoCrabPromoDismiss');
  const openTelegram = () => api.cmd('octoCrabPromoTelegram');

  el.backdrop?.addEventListener('click', dismiss);
  el.close?.addEventListener('click', dismiss);
  el.later?.addEventListener('click', dismiss);
  el.telegram?.addEventListener('click', openTelegram);
  el.handle?.addEventListener('click', openTelegram);

  document.addEventListener('keydown', (event) => {
    if (!wasOpen || el.root.hidden || event.key !== 'Tab') return;
    const focusables = visibleFocusables();
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!el.root.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  api.onState((next) => {
    // app-context присылает и частичные обновления (например, {toast}):
    // заменять состояние целиком нельзя, иначе модалка закроется на тосте.
    state = { ...state, ...next };
    render();
  });
  render();
})();
