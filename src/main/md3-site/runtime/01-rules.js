const ATTR = 'data-octo-md3';
const AMOLED_ATTR = 'data-octo-md3-amoled';
const ACCENT = 'data-octo-md3-accent';
const NAV = 'data-octo-md3-nav';
const POS = 'data-octo-md3-pos';
const BTN_GROUP = 'data-octo-md3-btn';
const ICON = 'data-octo-md3-icon';
const ACTION = 'data-octo-md3-action';
const SURFACE = 'data-octo-md3-surface';
const FG = 'data-octo-md3-fg';
const CHAT_LAYOUT = 'data-octo-md3-chat-layout';
const CHAT_CLEAR = 'data-octo-md3-chat-clear';
const PROBE = 'data-octo-md3-probe';
const SCOPE_NAV = 'data-octo-s-nav';
const SCOPE_DRW = 'data-octo-s-drw';
const SCOPE_HDR = 'data-octo-s-hdr';
const SCOPE_SBOX = 'data-octo-s-sbox';
const SCOPE_SLST = 'data-octo-s-slst';
const SCOPE_TLST = 'data-octo-s-tlst';
const SCOPE_TBAR = 'data-octo-s-tbar';
const SCOPE_CAT = 'data-octo-s-cat';
const SCOPE_PRI = 'data-octo-s-pri';
const SCOPE_TON = 'data-octo-s-ton';
const SCOPE_ACT = 'data-octo-s-act';
const SCOPE_ACTB = 'data-octo-s-actb';
const SCOPE_FNAV = 'data-octo-s-fnav';
const SCOPE_PLY = 'data-octo-s-ply';
const SCOPE_PCTL = 'data-octo-s-pctl';
const SCOPE_PSEK = 'data-octo-s-psek';
const SCOPE_PVOL = 'data-octo-s-pvol';
const SCOPE_CMT = 'data-octo-s-cmt';
const SCOPE_CINP = 'data-octo-s-cinp';
const SCOPE_LCHT = 'data-octo-s-lcht';
const SCOPE_LFT = 'data-octo-s-lft';
const SCOPE_LINP = 'data-octo-s-linp';
const SCOPE_CITM = 'data-octo-s-citm';
const SCOPE_CACT = 'data-octo-s-cact';
const SCOPE_CHOV = 'data-octo-s-chov';
const SCOPE_CHIN = 'data-octo-s-chin';
const SCOPE_DLG = 'data-octo-s-dlg';
const SCOPE_POP = 'data-octo-s-pop';
const SCOPE_TIP = 'data-octo-s-tip';
const SCOPE_FLD = 'data-octo-s-fld';
const SCOPE_INPW = 'data-octo-s-inpw';
const SCOPE_FOOT = 'data-octo-s-foot';
const SCOPE_SNVA = 'data-octo-s-snva';
const SCOPE_SPN = 'data-octo-s-spn';
const SCOPE_SW = 'data-octo-s-sw';
const SCOPE_SWOF = 'data-octo-s-swof';
const SCOPE_BDG = 'data-octo-s-bdg';
const SCOPE_SCR = 'data-octo-s-scr';
const SCOPE_THM = 'data-octo-s-thm';
const SCOPE_PG = 'data-octo-s-pg';
const SCOPE_DIV = 'data-octo-s-div';
const SCOPE_TAB = 'data-octo-s-tab';
const SCOPE_TIND = 'data-octo-s-tind';
const SCOPE_CHIP = 'data-octo-s-chip';
const SCOPE_TUXB = 'data-octo-s-tuxb';
const SCOPE_VCARD = 'data-octo-s-vcard';
const SCOPE_VWRAP = 'data-octo-s-vwrap';
const SCOPE_ICARD = 'data-octo-s-icard';
const SCOPE_CMTI = 'data-octo-s-cmti';
const SCOPE_CLST = 'data-octo-s-clst';
const SCOPE_CMN = 'data-octo-s-cmn';
const SCOPE_CMNF = 'data-octo-s-cmnf';
const SCOPE_CROW = 'data-octo-s-crow';
const SCOPE_CBUB = 'data-octo-s-cbub';
const SCOPE_MSK = 'data-octo-s-msk';
const SCOPE_MITM = 'data-octo-s-mitm';
const SCOPE_INPC = 'data-octo-s-inpc';
const SCOPE_SHDR = 'data-octo-s-shdr';
const SCOPE_SKEL = 'data-octo-s-skel';
const SCOPE_SWB = 'data-octo-s-swb';
const SCOPE_PH = 'data-octo-s-ph';
const ALL_SCOPES = [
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
];
const SURFACE_SCOPE_MAP = {
  sidenav: SCOPE_NAV,
  drawer: SCOPE_DRW,
  header: SCOPE_HDR,
  'sidenav-search': SCOPE_SBOX,
  'sidenav-creator': SCOPE_SCR,
  'tab-bar': SCOPE_TBAR,
  'player-controls': SCOPE_PCTL,
  'player-seekbar': SCOPE_PSEK,
  'player-volume-slider': SCOPE_PVOL,
  'player-more': SCOPE_FNAV,
  comments: SCOPE_CMT,
  'comment-input': SCOPE_CINP,
  'live-chat': SCOPE_LCHT,
  'live-footer': SCOPE_LFT,
  'live-chat-input': SCOPE_LINP,
  card: SCOPE_CITM,
  'chat-active': SCOPE_CACT,
  'chat-hover': SCOPE_CHOV,
  'chat-input': SCOPE_CHIN,
  field: SCOPE_FLD,
  'setting-nav-active': SCOPE_SNVA,
  'setting-pane': SCOPE_SPN,
};
const ACCENT_SCOPE_MAP = {
  primary: SCOPE_PRI,
  tonal: SCOPE_TON,
  switch: SCOPE_SW,
  'switch-off': SCOPE_SWOF,
  badge: SCOPE_BDG,
};

const usedScopeAttrs = new Set();
const setAttrIfDiff = (el, name, value) => {
  if (name.startsWith('data-octo-s-')) usedScopeAttrs.add(name);
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
};
const delAttrIfSet = (el, name) => {
  if (el.hasAttribute(name)) el.removeAttribute(name);
};
const setSurfaceAttr = (el, val) => {
  const prev = el.getAttribute(SURFACE);
  if (prev !== val) {
    el.setAttribute(SURFACE, val);
    const prevSc = prev && SURFACE_SCOPE_MAP[prev];
    const nextSc = val && SURFACE_SCOPE_MAP[val];
    if (prevSc && prevSc !== nextSc) delAttrIfSet(el, prevSc);
    if (nextSc) setAttrIfDiff(el, nextSc, '1');
  } else {
    const nextSc = val && SURFACE_SCOPE_MAP[val];
    if (nextSc) setAttrIfDiff(el, nextSc, '1');
  }
};
const delSurfaceAttr = (el) => {
  const prev = el.getAttribute(SURFACE);
  if (prev !== null) {
    el.removeAttribute(SURFACE);
    const prevSc = SURFACE_SCOPE_MAP[prev];
    if (prevSc) delAttrIfSet(el, prevSc);
  }
};
const setAccentAttr = (el, val) => {
  const prev = el.getAttribute(ACCENT);
  if (prev !== val) {
    el.setAttribute(ACCENT, val);
    const prevSc = prev && ACCENT_SCOPE_MAP[prev];
    const nextSc = val && ACCENT_SCOPE_MAP[val];
    if (prevSc && prevSc !== nextSc) delAttrIfSet(el, prevSc);
    if (nextSc) setAttrIfDiff(el, nextSc, '1');
  } else {
    const nextSc = val && ACCENT_SCOPE_MAP[val];
    if (nextSc) setAttrIfDiff(el, nextSc, '1');
  }
};
const delAccentAttr = (el) => {
  const prev = el.getAttribute(ACCENT);
  if (prev !== null) {
    el.removeAttribute(ACCENT);
    const prevSc = ACCENT_SCOPE_MAP[prev];
    if (prevSc) delAttrIfSet(el, prevSc);
  }
};
let checkedFgNodes = new WeakSet();
let checkedSvgNodes = new WeakSet();
let checkedReactionCtrls = new WeakSet();
const REACTION_CTRL_CLOSEST_SEL =
  'button, [role="button"], [data-e2e*="like"], [data-e2e*="favorite"], [data-e2e="undefined-icon"], [data-e2e*="collect"], [data-e2e*="bookmark"], [data-e2e*="repost"], [class*="ButtonActionItem"]';
const invalidateMemoNode = (node) => {
  if (!(node instanceof Element)) return;
  checkedFgNodes.delete(node);
  checkedSvgNodes.delete(node);
  checkedReactionCtrls.delete(node);
  const svg = node.closest ? node.closest('svg') : null;
  if (svg) checkedSvgNodes.delete(svg);
  const ctrl = node.closest ? node.closest('button, [role="button"]') : null;
  if (ctrl) {
    checkedReactionCtrls.delete(ctrl);
    checkedFgNodes.delete(ctrl);
  }
  const rxCtrl = node.closest ? node.closest(REACTION_CTRL_CLOSEST_SEL) : null;
  if (rxCtrl && rxCtrl !== ctrl) {
    checkedReactionCtrls.delete(rxCtrl);
    checkedFgNodes.delete(rxCtrl);
  }
};
const invalidateReactionTree = (root) => {
  if (!(root instanceof Element)) return;
  invalidateMemoNode(root);
  for (const el of root.querySelectorAll('svg')) checkedSvgNodes.delete(el);
  for (const el of root.querySelectorAll(REACTION_CTRL_CLOSEST_SEL)) {
    checkedReactionCtrls.delete(el);
    checkedFgNodes.delete(el);
  }
};
const VIDEO_CARD_ANCESTOR_SEL =
  '[data-e2e="user-post-item"], [data-e2e="favorites-item"], [data-e2e="explore-item"], [data-e2e="search_top-item"], [class*="DivItemContainer"], [class*="DivVideoCard"], [class*="DivExploreCard"], [class*="DivLiveCard"]';
const OVERLAY_ANCESTOR_SEL =
  '[role="dialog"], [aria-modal="true"], [class*="TUXModal-content"], [class*="DivModalContainer"], [class*="DivDialogContainer"], [role="menu"], [role="listbox"], [class*="TUXPopover-content"], [class*="DivPopupContainer"], [class*="DivDropdown"], [class*="DivMenuContainer"], [' +
  SURFACE +
  '="drawer"]';
const PANEL_ANCESTOR_SEL =
  '[class*="DivSideNavContainer"], [' +
  SURFACE +
  '="sidenav"], [class*="DivCommentContainer"], [class*="DivCommentListContainer"], [class*="DivCommentSidebar"], [class*="DivCommentDrawer"], [' +
  SURFACE +
  '="comments"], [' +
  SURFACE +
  '="live-chat"], [class*="Player"], [class*="DivVideoWrapper"], [class*="DivBasicPlayerWrapper"]';
const isModalBackdropWrapper = (el) => {
  if (
    !(el instanceof Element) ||
    el.matches('[class*="TUXModal-content"], [class*="DivDialogContainer"]')
  ) {
    return false;
  }
  if (!el.querySelector('[class*="TUXModal-content"], [class*="DivDialogContainer"]')) {
    return false;
  }
  const r = el.getBoundingClientRect();
  return r.width >= window.innerWidth * 0.9 && r.height >= window.innerHeight * 0.9;
};
const CHAT_LIST_DESC_SEL =
  '[' +
  CHAT_LAYOUT +
  '="sidebar"], [' +
  CHAT_LAYOUT +
  '="list"], [class*="DivConversationList" i], [class*="ConversationList" i], [class*="SessionList" i], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i], [data-e2e="chat-list-item"]';
const STATIC_SCOPE_RULES = [
  [
    SCOPE_PG,
    '[class*="DivBodyContainer"], [class*="DivLayoutContainer"], [class*="DivMainContainer"], [class*="DivBrowserModeContainer"], [class*="DivPageContainer"], [class*="DivFeedContainer"], [class*="DivFeedWrapper"], [class*="DivFeedLayout"], [class*="OneColumn"], [class*="DivColumnContainer"], [class*="DivRecommendList"], [class*="DivColumnListContainer"], [class*="DivItemContainerV2"], [class*="DivBlurBackground"], [class*="DivVideoBlur"], [class*="PlayerBlur"], [class*="DivExploreContainer"], [class*="DivLiveContainer"], [class*="DivProfileLayout"]',
    null,
    (el) => (el.matches('[class*="DivMainContainer"]') ? 'main' : '1'),
  ],
  [SCOPE_DIV, '[class*="DivDivider"], [class*="SplitLine"]', null],
  [SCOPE_NAV, '[class*="DivSideNavContainer"], [' + SURFACE + '="sidenav"]', null],
  [SCOPE_THM, '[class*="ThemeProvider"]', null],
  [
    SCOPE_PLY,
    '[class*="Player"], [class*="DivVideoWrapper"], [class*="DivBasicPlayerWrapper"]',
    null,
  ],
  [
    SCOPE_HDR,
    'header:not([id^="octo-"]), [role="banner"]:not([id^="octo-"]), [class*="DivHeaderContainer"], [class*="DivHeaderWrapper"], [class*="NavHeader"]:not([id^="octo-"]), [class*="BusinessHeader"]:not([id^="octo-"]), [class*="LayoutHeader"]:not([id^="octo-"]), [class*="TopBar"]:not([id^="octo-"]), [class*="NavBar"]:not([id^="octo-"]), [class*="HeaderBar"]:not([id^="octo-"]), [' +
      SURFACE +
      '="header"]',
    (el) =>
      !el.closest(OVERLAY_ANCESTOR_SEL) &&
      !el.closest(VIDEO_CARD_ANCESTOR_SEL) &&
      !el.closest(PANEL_ANCESTOR_SEL) &&
      !el.parentElement?.closest('[' + SCOPE_HDR + ']'),
  ],
  [
    SCOPE_SBOX,
    '[data-e2e="search-box"], form[action*="/search"], [class*="DivSearchBar"], [class*="DivSearchFormContainer"] form, [' +
      SCOPE_NAV +
      '] button[class*="Search"], [' +
      SURFACE +
      '="sidenav-search"]',
    null,
  ],
  [
    SCOPE_SLST,
    '[data-e2e="search-transfer-list"], [class*="DivSearchSuggestion"], [class*="DivSearchHistory"]',
    (el) => !el.parentElement?.closest('[' + SCOPE_SLST + ']'),
  ],
  [
    SCOPE_TLST,
    '[role="tablist"], [class*="DivVideoFeedTab"], [class*="DivTabList"], [class*="TUXTabBar"], [class*="DivNavTab"], [class*="DivTabBarWrapper"], [class*="DivTabMenuContainer"], [class*="DivTabMenu"]',
    null,
  ],
  [SCOPE_TAB, '[class*="DivTabItem"], [class*="TUXTabBarItem"], [class*="StyledTab"]', null],
  [
    SCOPE_TIND,
    '[class*="DivBottomLine"], [class*="TabIndicator"], [class*="TUXTabBar-indicator"], [class*="TabLine"], [class*="ActiveLine"]',
    null,
  ],
  [
    SCOPE_CAT,
    '[class*="DivCategory"], [class*="DivCategoryList" i], [class*="DivTagList"], [class*="DivChannel"], [class*="DivFilter"]',
    null,
  ],
  [SCOPE_CHIP, '[class*="FilterChip"]', null],
  [SCOPE_TUXB, '[class*="TUXButton"]:not([id^="octo-"])', null],
  [
    SCOPE_PRI,
    '[class*="TUXButton--primary"]:not([id^="octo-"]), [class*="Button--primary"]:not([id^="octo-"]), [class*="PrimaryButton"]:not([id^="octo-"]), [class*="StyledPrimary"]:not([id^="octo-"]), [data-e2e="top-login-button"], [data-e2e="post-btn"], [data-e2e="publish-btn"], button[data-e2e*="follow"]:not([data-e2e^="nav-"]):not([data-e2e*="following" i]):not([data-e2e*="follower" i]):not([aria-pressed="true"]):not([class*="Following" i]):not([class*="Followed" i]):not([class*="Secondary"]):not([class*="Outline"]), [class*="FollowButton"]:not([aria-pressed="true"]):not([class*="Following" i]):not([class*="Followed" i]), :is(button, a[role="button"], [role="button"])[class*="StyledFollow"]:not([aria-pressed="true"]):not([class*="Following" i]):not([class*="Followed" i]), [' +
      ACCENT +
      '="primary"], button[type="submit"]:not([data-e2e="search-button"]):not([data-e2e="comment-post"]):not([data-e2e="comment-at-icon"]):not([data-e2e="comment-emoji-icon"]):not([class*="TUXButton--secondary"]):not([class*="TUXButton--outline"]):not([class*="Secondary"]):not([class*="Outline"]):not(:disabled):not([aria-disabled="true"]):not([id^="octo-"])',
    (el) =>
      !isAvatarOrStoryTile(el) &&
      !el.closest(
        '[data-e2e="comment-input"], [class*="DivCommentInput"], [class*="DivBottomCommentContainer"], [' +
          SCOPE_CINP +
          ']',
      ) &&
      (!el.closest('[' + SCOPE_NAV + ']') ||
        el.matches(
          '[data-e2e="top-login-button"], [data-e2e="post-btn"], [data-e2e="publish-btn"]',
        )),
  ],
  [
    SCOPE_TON,
    '[class*="TUXButton--secondary"]:not([id^="octo-"]), [class*="TUXButton--outline"]:not([id^="octo-"]), [class*="Button--secondary"]:not([id^="octo-"]), [class*="SecondaryButton"]:not([id^="octo-"]), [class*="OutlinedButton"]:not([id^="octo-"]), [class*="semi-button"]:not([class*="semi-button-primary"]):not([class*="semi-button-danger"]):not([id^="octo-"]), [class*="arco-btn"]:not([class*="arco-btn-primary"]):not([class*="arco-btn-danger"]):not([id^="octo-"]), [' +
      ACCENT +
      '="tonal"], [data-e2e="upload-icon"], a[href*="/upload"][class*="Upload"], [data-e2e="edit-profile-button"], [data-e2e="message-button"], :is(button, [role="button"])[data-e2e*="follow"]:not([data-e2e*="following" i]):not([data-e2e*="follower" i]):is([aria-pressed="true"], [class*="Following"], [class*="Followed"], [class*="Secondary"])',
    (el) =>
      !isAvatarOrStoryTile(el) &&
      !el.closest(
        '[data-e2e="comment-input"], [class*="DivCommentInput"], [class*="DivBottomCommentContainer"], [' +
          SCOPE_CINP +
          ']',
      ) &&
      (!el.closest('[' + SCOPE_NAV + ']') ||
        el.matches(
          '[data-e2e="upload-icon"], a[href*="/upload"][class*="Upload"], [data-e2e="edit-profile-button"], [data-e2e="message-button"], :is(button, [role="button"])[data-e2e*="follow"]:not([data-e2e*="following" i]):not([data-e2e*="follower" i])',
        )),
  ],
  [
    SCOPE_ACT,
    '[class*="ButtonActionItem"], [data-e2e*="like-icon"], [data-e2e*="favorite-icon"], [data-e2e="undefined-icon"], [data-e2e*="collect-icon"], [data-e2e*="bookmark-icon"], [data-e2e*="repost-icon"]',
    null,
  ],
  [
    SCOPE_ACTB,
    '[class*="ButtonActionItem"], [class*="DivActionItemContainer"] button:not([data-e2e*="more"]):not([data-e2e*="follow"]), [class*="ActionBar"] button:not([data-e2e*="more"]):not([data-e2e*="follow"])',
    null,
  ],
  [
    SCOPE_FNAV,
    '[data-e2e="feed-navigation-next"], [data-e2e="feed-navigation-prev"], [data-e2e="arrow-down"], [data-e2e="arrow-up"], [class*="DivFeedNavigation"] button, [' +
      SURFACE +
      '="player-more"]',
    null,
  ],
  [
    SCOPE_PSEK,
    '[' +
      SURFACE +
      '="player-seekbar"], [class*="DivSeekBar"], [class*="DivProgressBar"], [class*="SeekBar"]',
    null,
  ],
  [
    SCOPE_PVOL,
    '[' +
      SURFACE +
      '="player-volume-slider"], [role="slider"][aria-orientation="vertical"], [class*="DivVolumeControl"], [class*="DivVoiceControl"], [class*="VolumeSlider" i], [class*="SoundSlider" i]',
    null,
  ],
  [
    SCOPE_VCARD,
    '[class*="DivItemContainer"], [class*="DivVideoCard"], [class*="DivExploreCard"], [class*="DivLiveCard"]',
    null,
  ],
  [
    SCOPE_VWRAP,
    '[data-e2e="feed-video"] [class*="DivVideoWrapper"], [class*="DivBasicPlayerWrapper"]',
    null,
  ],
  [
    SCOPE_ICARD,
    '[class*="DivUserCard"], [class*="DivMusicCard"], [class*="DivChallengeCard"], [class*="TUXCard"]:not([class*="wrapper"]):not([class*="Wrapper"]), [class*="DivInfoCard"]',
    (el) => {
      if (el.closest(VIDEO_CARD_ANCESTOR_SEL)) return false;
      if (el.closest('[class*="Story" i], [data-e2e*="story" i]')) return false;
      if (
        el.closest(
          '[role="menu"], [role="listbox"], [class*="TUXPopover-content"], [class*="DivMenuContainer"]',
        )
      ) {
        return false;
      }
      if (el.parentElement?.closest('[' + SCOPE_ICARD + ']')) return false;
      const r = el.getBoundingClientRect();
      if (
        r.width > 0 &&
        r.width <= 120 &&
        el.querySelector('[class*="Avatar" i], [data-e2e*="avatar" i], img')
      ) {
        return false;
      }
      return true;
    },
  ],
  [
    SCOPE_CMT,
    '[class*="DivVideoDetailContainer"] [class*="DivVideoListTabBarWrapper"], [class*="DivContentContainer"][class*="Comment"], [class*="DivCommentContainer"], [class*="DivCommentListContainer"], [class*="DivCommentSidebar"], [class*="DivCommentDrawer"], [' +
      SURFACE +
      '="comments"]',
    (el) => !el.parentElement?.closest('[' + SCOPE_CMT + '], [' + SURFACE + '="comments"]'),
  ],
  [
    SCOPE_CINP,
    '[class*="DivCommentInput"], [data-e2e="comment-input"], [' + SURFACE + '="comment-input"]',
    (el) =>
      el.matches('[data-e2e="comment-input"]') ||
      !el.querySelector('[data-e2e="comment-input"], [data-e2e="comment-post"]'),
  ],
  [SCOPE_CMTI, '[class*="DivCommentItemContainer"], [class*="DivReplyItem"]', null],
  [
    SCOPE_CLST,
    '[class*="DivConversationList"], [class*="DivChatList"], [class*="DivInboxList"], [class*="SessionList"], [class*="ConversationList"], [class*="ChatList"]',
    (el) => !el.parentElement?.closest('[' + SCOPE_CLST + ']'),
  ],
  [
    SCOPE_CMN,
    '[class*="DivChatMain"], [class*="DivMessageContainer"], [class*="DivChatBox"], [class*="ChatDetail"], [class*="MessageDetail"], [class*="ConversationDetail"], [class*="ChatArea"]',
    null,
  ],
  [
    SCOPE_CMNF,
    '[class*="DivChatMain"], [class*="DivMessageContainer"], [class*="DivChatBox"], [class*="ChatDetail"], [class*="MessageDetail"], [class*="ConversationDetail"], [class*="ChatArea"]',
    (el) => !el.querySelector(CHAT_LIST_DESC_SEL),
  ],
  [
    SCOPE_CROW,
    '[data-e2e="chat-list-item"], [class*="DivConversationItem"], [class*="DivChatItem"], [class*="SessionItem"], [class*="ContactItem"], [class*="ConversationItem"], [class*="ChatItem"]',
    null,
  ],
  [
    SCOPE_CITM,
    '[data-e2e="chat-list-item"], [class*="DivConversationItem"], [class*="DivChatItem"], [class*="SessionItem"], [class*="ContactItem"], [class*="ConversationItem"], [class*="ChatItem"], [class*="DivConversationList"], [class*="DivChatList"], [class*="DivInboxList"], [class*="MessageList"], [class*="SessionList"], [class*="ConversationList"], [class*="ChatList"], [' +
      SURFACE +
      '="card"]',
    null,
  ],
  [
    SCOPE_CACT,
    '[data-e2e="chat-list-item"][aria-selected="true"], [class*="DivConversationItem"]:is([aria-selected="true"], [aria-current="true"], [data-selected="true"], [data-active="true"], [class*="-Active"], [class*="--active"], [class*="IsActive"], [class*="Selected"], [class*="selected"]), [class*="DivChatItem"]:is([aria-selected="true"], [aria-current="true"], [data-selected="true"], [data-active="true"], [class*="-Active"], [class*="--active"], [class*="IsActive"], [class*="Selected"], [class*="selected"]), [class*="SessionItem"]:is([aria-selected="true"], [aria-current="true"], [data-selected="true"], [data-active="true"], [class*="-Active"], [class*="--active"], [class*="IsActive"], [class*="Selected"], [class*="selected"], [class*="active"]), [class*="ContactItem"]:is([aria-selected="true"], [aria-current="true"], [data-selected="true"], [data-active="true"], [class*="-Active"], [class*="--active"], [class*="IsActive"], [class*="Selected"], [class*="selected"], [class*="active"]), [class*="ConversationItem"]:is([aria-selected="true"], [aria-current="true"], [data-selected="true"], [data-active="true"], [class*="-Active"], [class*="--active"], [class*="IsActive"], [class*="Selected"], [class*="selected"], [class*="active"]), [class*="ChatItem"]:is([aria-selected="true"], [aria-current="true"], [data-selected="true"], [data-active="true"], [class*="-Active"], [class*="--active"], [class*="IsActive"], [class*="Selected"], [class*="selected"], [class*="active"]), [' +
      SURFACE +
      '="chat-active"]',
    null,
  ],
  [SCOPE_CBUB, '[class*="DivMessageContent"], [class*="DivChatBubble"]', null],
  [
    SCOPE_CHIN,
    '[data-e2e="message-input-area"], [class*="DivMessageInput"], [class*="DivChatInput"], [class*="MessageEditor"], [class*="ChatEditor"], [' +
      SURFACE +
      '="chat-input"]',
    null,
  ],
  [SCOPE_PH, '[class*="placeholder" i]:not(input):not(textarea)', null],
  [
    SCOPE_DLG,
    '[role="dialog"]:not([id^="octo-"]), [aria-modal="true"]:not([id^="octo-"]), [class*="TUXModal-content"]:not([id^="octo-"]), [class*="DivModalContainer"]:not([id^="octo-"]), [class*="DivDialogContainer"]:not([id^="octo-"])',
    (el) => !isModalBackdropWrapper(el) && !el.parentElement?.closest('[' + SCOPE_DLG + ']'),
  ],
  [
    SCOPE_MSK,
    '[class*="DivModalMask"], [class*="TUXModal-backdrop"], [class*="DivOverlayMask"]',
    null,
  ],
  [
    SCOPE_POP,
    '[role="menu"]:not([id^="octo-"]), [role="listbox"]:not([id^="octo-"]), [class*="TUXPopover-content"]:not([id^="octo-"]), [class*="DivPopupContainer"]:not([id^="octo-"]), [class*="DivDropdown"]:not([id^="octo-"]), [class*="DivMenuContainer"]:not([id^="octo-"])',
    (el) => !el.parentElement?.closest('[' + SCOPE_POP + ']'),
  ],
  [SCOPE_MITM, '[class*="DivMenuItem"], [class*="TUXMenu-item"]', null],
  [
    SCOPE_TIP,
    '[role="tooltip"]:not([id^="octo-"]), [class*="TUXTooltip-tooltip"]:not([id^="octo-"]), [class*="TUXTooltip-content"]:not([id^="octo-"])',
    null,
  ],
  [
    SCOPE_INPW,
    '[data-e2e="search-box"], form[action*="/search"], [data-e2e="comment-input"], [data-e2e="message-input-area"], [class*="DivCommentInput"], [class*="DivMessageInput"], [class*="DivChatInput"], [class*="TUXTextInputCore"], [class*="DivInputWrapper"]',
    null,
  ],
  [
    SCOPE_INPC,
    '[class*="TUXTextInputCore"], [class*="DivInputWrapper"]',
    (el) =>
      !el.closest(
        '[data-e2e="search-box"], form[action*="/search"], [class*="DivSearchBar"], [data-e2e="comment-input"], [class*="DivCommentInput"], [data-e2e="message-input-area"], [class*="DivMessageInput"], [class*="DivChatInput"], [' +
          SURFACE +
          '="field"], [' +
          SURFACE +
          '="live-chat-input"]',
      ) && !el.parentElement?.closest('[' + SCOPE_INPC + ']'),
  ],
  [
    SCOPE_SHDR,
    '[class*="DivShareLayoutHeader" i], [class*="ShareLayoutHeader" i], [class*="DivUserLayout" i] > [class*="Header" i]',
    null,
  ],
  [
    SCOPE_SKEL,
    '[class*="DivPlaceholder" i], [class*="Skeleton" i], [class*="CoverPlaceholder" i]',
    null,
  ],
  [
    SCOPE_FOOT,
    'footer:not([id^="octo-"]):not([class*="Live" i]):not([' +
      SURFACE +
      '="live-footer"]), [class*="DivFooter" i]:not([id^="octo-"]):not([class*="Live" i]), [class*="FooterContainer" i]:not([id^="octo-"]):not([class*="Live" i])',
    (el) =>
      !el.closest(OVERLAY_ANCESTOR_SEL) &&
      !el.closest(VIDEO_CARD_ANCESTOR_SEL) &&
      !el.closest(PANEL_ANCESTOR_SEL) &&
      !el.closest('[' + SCOPE_LCHT + ']') &&
      !el.parentElement?.closest('[' + SCOPE_FOOT + ']'),
  ],
  [
    SCOPE_SWB,
    '[class*="TUXSwitch"]:not([class*="Thumb"]):not([class*="Dot"]), [class*="DivSwitch"]',
    null,
  ],
  [
    SCOPE_SW,
    '[role="switch"][aria-checked="true"], [class*="TUXSwitch"][aria-checked="true"], [class*="TUXSwitch"][data-checked="true"], [' +
      ACCENT +
      '="switch"]',
    null,
  ],
  [
    SCOPE_BDG,
    '[data-e2e="inbox-badge"], [class*="TUXBadge"]:not([class*="wrapper"]):not([class*="Wrapper"]), [class*="DivBadge"], [' +
      ACCENT +
      '="badge"]',
    (el) => !isAvatarOrStoryTile(el),
  ],
];
const FEED_SCOPE_ATTRS = new Set([
  SCOPE_PG,
  SCOPE_SBOX,
  SCOPE_DIV,
  SCOPE_PLY,
  SCOPE_TUXB,
  SCOPE_PRI,
  SCOPE_TON,
  SCOPE_ACT,
  SCOPE_ACTB,
  SCOPE_FNAV,
  SCOPE_PSEK,
  SCOPE_PVOL,
  SCOPE_VCARD,
  SCOPE_VWRAP,
  SCOPE_CMT,
  SCOPE_CINP,
  SCOPE_CMTI,
  SCOPE_POP,
  SCOPE_MITM,
  SCOPE_TIP,
  SCOPE_INPW,
  SCOPE_INPC,
  SCOPE_SKEL,
  SCOPE_SWB,
  SCOPE_SW,
  SCOPE_BDG,
  SCOPE_PH,
]);
const FEED_STATIC_SCOPE_RULES = STATIC_SCOPE_RULES.filter((r) => FEED_SCOPE_ATTRS.has(r[0]));
const POST_SCOPE_DEPS_ATTRS = new Set([SCOPE_SBOX, SCOPE_FOOT, SCOPE_CMT, SCOPE_CMNF]);
const POST_STATIC_SCOPE_RULES = STATIC_SCOPE_RULES.filter((r) => POST_SCOPE_DEPS_ATTRS.has(r[0]));
