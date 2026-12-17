function runCommentsPanel(COMMENTS_PANEL_MARK) {
  const MARK = COMMENTS_PANEL_MARK;
  if (window.__octoCommentsPanel) return 0;

  const isOpen = () => document.documentElement?.getAttribute(MARK) === 'open';
  const open = () => document.documentElement?.setAttribute(MARK, 'open');
  const close = () => document.documentElement?.removeAttribute(MARK);

  // Вкладка «Комментарии» отрисована, только когда сайт показывает список.
  const commentsVisible = () =>
    Boolean(document.querySelector('[class*="DivCommentListContainer"]'));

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
}
