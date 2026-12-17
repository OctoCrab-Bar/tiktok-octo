(() => {
  if (window.__octoMd3) {
    window.__octoMd3.stop();
    return;
  }
  if (document.documentElement) {
    document.documentElement.removeAttribute('data-octo-md3');
    document.documentElement.removeAttribute('data-octo-md3-amoled');
    document.documentElement.removeAttribute('data-octo-low-spec');
  }
  document
    .querySelectorAll('[data-octo-md3-accent]')
    .forEach((el) => el.removeAttribute('data-octo-md3-accent'));
  document
    .querySelectorAll('[data-octo-md3-nav]')
    .forEach((el) => el.removeAttribute('data-octo-md3-nav'));
  document
    .querySelectorAll('[data-octo-md3-pos]')
    .forEach((el) => el.removeAttribute('data-octo-md3-pos'));
  document
    .querySelectorAll('[data-octo-md3-btn]')
    .forEach((el) => el.removeAttribute('data-octo-md3-btn'));
  document
    .querySelectorAll('[data-octo-md3-icon]')
    .forEach((el) => el.removeAttribute('data-octo-md3-icon'));
  document
    .querySelectorAll('[data-octo-md3-action]')
    .forEach((el) => el.removeAttribute('data-octo-md3-action'));
  document
    .querySelectorAll('[data-octo-md3-surface]')
    .forEach((el) => el.removeAttribute('data-octo-md3-surface'));
  document
    .querySelectorAll('[data-octo-md3-fg]')
    .forEach((el) => el.removeAttribute('data-octo-md3-fg'));
  document
    .querySelectorAll('[data-octo-md3-rail]')
    .forEach((el) => el.removeAttribute('data-octo-md3-rail'));
  document
    .querySelectorAll('[data-octo-md3-logo]')
    .forEach((el) => el.removeAttribute('data-octo-md3-logo'));
  document
    .querySelectorAll('[data-octo-md3-toggle-abs]')
    .forEach((el) => el.removeAttribute('data-octo-md3-toggle-abs'));
  document
    .querySelectorAll('[data-octo-md3-nav-slot]')
    .forEach((el) => el.removeAttribute('data-octo-md3-nav-slot'));
  document
    .querySelectorAll('[data-octo-md3-nav-slot-parent]')
    .forEach((el) => el.removeAttribute('data-octo-md3-nav-slot-parent'));
  document
    .querySelectorAll('[data-octo-md3-creator-pos]')
    .forEach((el) => el.removeAttribute('data-octo-md3-creator-pos'));
  document
    .querySelectorAll('[data-octo-md3-tab-wrap]')
    .forEach((el) => el.removeAttribute('data-octo-md3-tab-wrap'));
  document
    .querySelectorAll('[data-octo-md3-tab-extra]')
    .forEach((el) => el.removeAttribute('data-octo-md3-tab-extra'));
  document
    .querySelectorAll('[data-octo-md3-card-overlay]')
    .forEach((el) => el.removeAttribute('data-octo-md3-card-overlay'));
  document
    .querySelectorAll('[data-octo-md3-chat-layout]')
    .forEach((el) => el.removeAttribute('data-octo-md3-chat-layout'));
  document.querySelectorAll('[data-octo-md3-chat-clear]').forEach((el) => {
    el.removeAttribute('data-octo-md3-chat-clear');
    el.style.removeProperty('--octo-md-chat-clear');
    delete el.dataset.octoChatClearBase;
    delete el.dataset.octoChatClearDelta;
  });
  document
    .querySelectorAll('[data-octo-md3-probe]')
    .forEach((el) => el.removeAttribute('data-octo-md3-probe'));
  document
    .querySelectorAll('[data-octo-md3-ripple]')
    .forEach((el) => el.removeAttribute('data-octo-md3-ripple'));
  for (const sc of [
    'data-octo-s-nav',
    'data-octo-s-drw',
    'data-octo-s-hdr',
    'data-octo-s-sbox',
    'data-octo-s-slst',
    'data-octo-s-tlst',
    'data-octo-s-tbar',
    'data-octo-s-cat',
    'data-octo-s-pri',
    'data-octo-s-ton',
    'data-octo-s-act',
    'data-octo-s-actb',
    'data-octo-s-fnav',
    'data-octo-s-ply',
    'data-octo-s-pctl',
    'data-octo-s-psek',
    'data-octo-s-pvol',
    'data-octo-s-cmt',
    'data-octo-s-cinp',
    'data-octo-s-lcht',
    'data-octo-s-lft',
    'data-octo-s-linp',
    'data-octo-s-citm',
    'data-octo-s-cact',
    'data-octo-s-chov',
    'data-octo-s-chin',
    'data-octo-s-dlg',
    'data-octo-s-pop',
    'data-octo-s-tip',
    'data-octo-s-fld',
    'data-octo-s-inpw',
    'data-octo-s-foot',
    'data-octo-s-snva',
    'data-octo-s-spn',
    'data-octo-s-sw',
    'data-octo-s-swof',
    'data-octo-s-bdg',
    'data-octo-s-scr',
    'data-octo-s-thm',
    'data-octo-s-pg',
    'data-octo-s-div',
    'data-octo-s-tab',
    'data-octo-s-tind',
    'data-octo-s-chip',
    'data-octo-s-tuxb',
    'data-octo-s-vcard',
    'data-octo-s-vwrap',
    'data-octo-s-icard',
    'data-octo-s-cmti',
    'data-octo-s-clst',
    'data-octo-s-cmn',
    'data-octo-s-cmnf',
    'data-octo-s-crow',
    'data-octo-s-cbub',
    'data-octo-s-msk',
    'data-octo-s-mitm',
    'data-octo-s-inpc',
    'data-octo-s-shdr',
    'data-octo-s-skel',
    'data-octo-s-swb',
    'data-octo-s-ph',
  ]) {
    document.querySelectorAll('[' + sc + ']').forEach((el) => el.removeAttribute(sc));
  }
  document.querySelectorAll('canvas.octo-md3-seek-canvas').forEach((el) => el.remove());
  document.querySelectorAll('.octo-md3-seek-markers').forEach((el) => el.remove());
  if (window.__octoSwipeFreeze && typeof window.__octoSwipeFreeze.clearAll === 'function') {
    window.__octoSwipeFreeze.clearAll();
  }
  document.querySelectorAll('[data-octo-swipe-freeze]').forEach((el) => el.remove());
  document
    .querySelectorAll('[data-octo-freeze-pos]')
    .forEach((el) => el.removeAttribute('data-octo-freeze-pos'));
  document
    .querySelectorAll('[data-octo-md3-blur-hide]')
    .forEach((el) => el.removeAttribute('data-octo-md3-blur-hide'));
  document
    .querySelectorAll('[data-octo-md3-seek-wave]')
    .forEach((el) => el.removeAttribute('data-octo-md3-seek-wave'));
  document
    .querySelectorAll('[data-octo-md3-seek-rel]')
    .forEach((el) => el.removeAttribute('data-octo-md3-seek-rel'));
  document
    .querySelectorAll('[data-octo-md3-seek-drag]')
    .forEach((el) => el.removeAttribute('data-octo-md3-seek-drag'));
})();
