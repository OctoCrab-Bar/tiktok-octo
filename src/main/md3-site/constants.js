'use strict';

const MD3_ATTR = 'data-octo-md3';
const AMOLED_ATTR = 'data-octo-md3-amoled';
const RAINBOW_ATTR = 'data-octo-rainbow';
const ACCENT_ATTR = 'data-octo-md3-accent';
const NAV_ATTR = 'data-octo-md3-nav';
const POS_ATTR = 'data-octo-md3-pos';
const BTN_GROUP_ATTR = 'data-octo-md3-btn';
const ICON_ATTR = 'data-octo-md3-icon';
const ACTION_ATTR = 'data-octo-md3-action';
const SURFACE_ATTR = 'data-octo-md3-surface';
const FG_ATTR = 'data-octo-md3-fg';
const CHAT_LAYOUT_ATTR = 'data-octo-md3-chat-layout';
const CHAT_CLEAR_ATTR = 'data-octo-md3-chat-clear';
const PROBE_ATTR = 'data-octo-md3-probe';
const RIPPLE_ATTR = 'data-octo-md3-ripple';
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

const ALL_SCOPE_ATTRS = [
  SCOPE_NAV,
  SCOPE_DRW,
  SCOPE_HDR,
  SCOPE_SBOX,
  SCOPE_SLST,
  SCOPE_TLST,
  SCOPE_TBAR,
  SCOPE_CAT,
  SCOPE_PRI,
  SCOPE_TON,
  SCOPE_ACT,
  SCOPE_ACTB,
  SCOPE_FNAV,
  SCOPE_PLY,
  SCOPE_PCTL,
  SCOPE_PSEK,
  SCOPE_PVOL,
  SCOPE_CMT,
  SCOPE_CINP,
  SCOPE_LCHT,
  SCOPE_LFT,
  SCOPE_LINP,
  SCOPE_CITM,
  SCOPE_CACT,
  SCOPE_CHOV,
  SCOPE_CHIN,
  SCOPE_DLG,
  SCOPE_POP,
  SCOPE_TIP,
  SCOPE_FLD,
  SCOPE_INPW,
  SCOPE_FOOT,
  SCOPE_SNVA,
  SCOPE_SPN,
  SCOPE_SW,
  SCOPE_SWOF,
  SCOPE_BDG,
  SCOPE_SCR,
  SCOPE_THM,
  SCOPE_PG,
  SCOPE_DIV,
  SCOPE_TAB,
  SCOPE_TIND,
  SCOPE_CHIP,
  SCOPE_TUXB,
  SCOPE_VCARD,
  SCOPE_VWRAP,
  SCOPE_ICARD,
  SCOPE_CMTI,
  SCOPE_CLST,
  SCOPE_CMN,
  SCOPE_CMNF,
  SCOPE_CROW,
  SCOPE_CBUB,
  SCOPE_MSK,
  SCOPE_MITM,
  SCOPE_INPC,
  SCOPE_SHDR,
  SCOPE_SKEL,
  SCOPE_SWB,
  SCOPE_PH,
];

module.exports = {
  MD3_ATTR,
  AMOLED_ATTR,
  RAINBOW_ATTR,
  ACCENT_ATTR,
  NAV_ATTR,
  POS_ATTR,
  BTN_GROUP_ATTR,
  ICON_ATTR,
  ACTION_ATTR,
  SURFACE_ATTR,
  FG_ATTR,
  CHAT_LAYOUT_ATTR,
  CHAT_CLEAR_ATTR,
  PROBE_ATTR,
  RIPPLE_ATTR,
  SCOPE_NAV,
  SCOPE_DRW,
  SCOPE_HDR,
  SCOPE_SBOX,
  SCOPE_SLST,
  SCOPE_TLST,
  SCOPE_TBAR,
  SCOPE_CAT,
  SCOPE_PRI,
  SCOPE_TON,
  SCOPE_ACT,
  SCOPE_ACTB,
  SCOPE_FNAV,
  SCOPE_PLY,
  SCOPE_PCTL,
  SCOPE_PSEK,
  SCOPE_PVOL,
  SCOPE_CMT,
  SCOPE_CINP,
  SCOPE_LCHT,
  SCOPE_LFT,
  SCOPE_LINP,
  SCOPE_CITM,
  SCOPE_CACT,
  SCOPE_CHOV,
  SCOPE_CHIN,
  SCOPE_DLG,
  SCOPE_POP,
  SCOPE_TIP,
  SCOPE_FLD,
  SCOPE_INPW,
  SCOPE_FOOT,
  SCOPE_SNVA,
  SCOPE_SPN,
  SCOPE_SW,
  SCOPE_SWOF,
  SCOPE_BDG,
  SCOPE_SCR,
  SCOPE_THM,
  SCOPE_PG,
  SCOPE_DIV,
  SCOPE_TAB,
  SCOPE_TIND,
  SCOPE_CHIP,
  SCOPE_TUXB,
  SCOPE_VCARD,
  SCOPE_VWRAP,
  SCOPE_ICARD,
  SCOPE_CMTI,
  SCOPE_CLST,
  SCOPE_CMN,
  SCOPE_CMNF,
  SCOPE_CROW,
  SCOPE_CBUB,
  SCOPE_MSK,
  SCOPE_MITM,
  SCOPE_INPC,
  SCOPE_SHDR,
  SCOPE_SKEL,
  SCOPE_SWB,
  SCOPE_PH,
  ALL_SCOPE_ATTRS,
};
