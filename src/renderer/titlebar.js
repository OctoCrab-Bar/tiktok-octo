'use strict';

/**
 * Логика собственного интерфейса. Никакого доступа к сети и Node —
 * только команды окна через мост window.octo из preload.
 */

const api = window.octo;
const $ = (id) => document.getElementById(id);

for (const type of ['dragover', 'drop']) {
  document.addEventListener(type, (event) => {
    event.preventDefault();
  });
}

window.addEventListener('error', (event) => {
  api?.log?.('ERROR', 'window', event.message || 'Renderer error', {
    file: event.filename ? event.filename.split('/').pop() : '',
    line: event.lineno || 0,
  });
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event?.reason;
  api?.log?.(
    'ERROR',
    'promise',
    reason instanceof Error ? reason.message : String(reason || 'Rejected'),
  );
});
// Для строк, которые собираются из нескольких частей: DOM-наблюдатель
// переводит готовый текст, но не умеет переводить его фрагменты.
const tr = (text) => (window.octoI18n ? window.octoI18n.translate(text) : text);

const el = {
  chrome: $('chrome'),
  titlebar: $('titlebar'),
  baronly: $('baronly'),
  barTitle: $('barTitle'),
  barPrev: $('btnBarPrev'),
  barPlay: $('btnBarPlay'),
  barNext: $('btnBarNext'),
  barPip: $('btnBarPip'),
  barExit: $('btnBarExit'),
  barMute: $('btnBarMute'),
  barVolume: $('barVolume'),
  barVolumeValue: $('barVolumeValue'),
  pipbar: $('pipbar'),
  pipTitle: $('pipTitle'),
  pipPrev: $('btnPipPrev'),
  pipPlay: $('btnPipPlay'),
  pipNext: $('btnPipNext'),
  pipAuto: $('btnPipAuto'),
  pipAdaptive: $('btnPipAdaptive'),
  pipClose: $('btnPipClose'),
  pipSeek: $('pipSeek'),
  pipTime: $('pipTime'),
  pipRewind: $('btnPipRewind'),
  back: $('btnBack'),
  forward: $('btnForward'),
  reload: $('btnReload'),
  home: $('btnHome'),
  pip: $('btnPip'),
  mute: $('btnMute'),
  top: $('btnTop'),
  min: $('btnMin'),
  max: $('btnMax'),
  close: $('btnClose'),
  pill: $('pagePill'),
  title: $('pageTitle'),
  unread: $('unreadBadge'),
  progress: $('progress'),
  findbar: $('findbar'),
  findInput: $('findInput'),
  findCount: $('findCount'),
  findPrev: $('btnFindPrev'),
  findNext: $('btnFindNext'),
  findClose: $('btnFindClose'),
  download: $('download'),
  downloadFill: $('downloadFill'),
  panel: $('panel'),
  pluginsPanel: $('pluginsPanel'),
  btnPanel: $('btnPanel'),
  btnStickers: $('btnStickers'),
  btnPluginsActive: $('btnPluginsActive'),
  pluginStatusWidgets: $('pluginStatusWidgets'),
  pluginToolsGroup: $('pluginToolsGroup'),
  chat: $('btnChat'),
  btnAgent: $('btnAgent'),
  btnAgentAvatar: $('btnAgentAvatar'),
  btnAgentDot: $('btnAgentDot'),
  agentPopover: $('agentPopover'),
  agentHeadAvatarWrap: $('agentHeadAvatarWrap'),
  agentHeadAvatar: $('agentHeadAvatar'),
  agentHeadStatus: $('agentHeadStatus'),
  btnAgentModelQuick: $('btnAgentModelQuick'),
  agentHeadModel: $('agentHeadModel'),
  agentModelDropdown: $('agentModelDropdown'),
  agentModelDropdownList: $('agentModelDropdownList'),
  btnAgentQuickRefreshModels: $('btnAgentQuickRefreshModels'),
  btnAgentThreads: $('btnAgentThreads'),
  btnAgentNew: $('btnAgentNew'),
  btnAgentExpand: $('btnAgentExpand'),
  btnAgentSettings: $('btnAgentSettings'),
  btnAgentClear: $('btnAgentClear'),
  btnAgentPopoverClose: $('btnAgentPopoverClose'),
  agentDrawerSheet: $('agentDrawerSheet'),
  agentTabThreads: $('agentTabThreads'),
  agentTabMemory: $('agentTabMemory'),
  agentSheetThreadsPane: $('agentSheetThreadsPane'),
  agentSheetMemoryPane: $('agentSheetMemoryPane'),
  agentThreadsList: $('agentThreadsList'),
  agentMemoryInput: $('agentMemoryInput'),
  btnAgentMemoryAdd: $('btnAgentMemoryAdd'),
  agentMemoriesList: $('agentMemoriesList'),
  agentSetupBanner: $('agentSetupBanner'),
  btnAgentQuickSetup: $('btnAgentQuickSetup'),
  agentBody: $('agentBody'),
  agentEmpty: $('agentEmpty'),
  agentEmptyAvatar: $('agentEmptyAvatar'),
  agentPromptChips: $('agentPromptChips'),
  agentMessages: $('agentMessages'),
  agentSlashMenu: $('agentSlashMenu'),
  agentEditBanner: $('agentEditBanner'),
  btnAgentEditCancel: $('btnAgentEditCancel'),
  agentAttachStrip: $('agentAttachStrip'),
  agentImageFile: $('agentImageFile'),
  btnAgentAttachFrame: $('btnAgentAttachFrame'),
  btnAgentAttachImage: $('btnAgentAttachImage'),
  agentInput: $('agentInput'),
  btnAgentSend: $('btnAgentSend'),
  chatResize: $('chatResize'),
  sideNav: $('appSideNav'),
  sideNavList: $('appSideNavList'),
  sideNavIndicator: $('appSideNavIndicator'),
  sideNavFoot: $('appSideNavFoot'),
  btnSideNavToggle: $('btnSideNavToggle'),
  sideNavSearch: $('sideNavSearch'),
  btnSideNavSearch: $('btnSideNavSearch'),
  btnSideNavSearchClear: $('btnSideNavSearchClear'),
  sideNavUnread: $('sideNavUnread'),
  tabstrip: $('tabstrip'),
  tabstripList: $('tabstripList'),
  btnTabCloseAll: $('btnTabCloseAll'),
  rowChatDock: $('rowChatDock'),
  rowChatCustomUi: $('rowChatCustomUi'),
  rowTopbarHidden: $('rowTopbarHidden'),
  rowFeedTabs: $('rowFeedTabs'),
  rowNotify: $('rowNotify'),
  rowNotifyQuiet: $('rowNotifyQuiet'),
  rowNotifyDnd: $('rowNotifyDnd'),
  notifyFrom: $('notifyFrom'),
  notifyTo: $('notifyTo'),
  repliesInput: $('repliesInput'),
  librarySearch: $('librarySearch'),
  libraryTagsBar: $('libraryTagsBar'),
  libraryList: $('libraryList'),
  libraryEmpty: $('libraryEmpty'),
  statsToday: $('statsToday'),
  statsTodayVideos: $('statsTodayVideos'),
  statsWeek: $('statsWeek'),
  statsWeekVideos: $('statsWeekVideos'),
  statsAuthors: $('statsAuthors'),
  statsEmpty: $('statsEmpty'),
  rowFocus: $('rowFocus'),
  focusMinutes: $('focusMinutes'),
  focusBreak: $('focusBreak'),
  rowLibraryAuto: $('rowLibraryAuto'),
  rowFilters: $('rowFilters'),
  rowFilterHideLive: $('rowFilterHideLive'),
  rowFilterHidePhoto: $('rowFilterHidePhoto'),
  filterMinDuration: $('filterMinDuration'),
  filterMaxDuration: $('filterMaxDuration'),
  filterKeywords: $('filterKeywords'),
  filterHashtags: $('filterHashtags'),
  filterAuthors: $('filterAuthors'),
  rowAdsPip: $('rowAdsPip'),
  adsCount: $('adsCount'),
  adsJournal: $('adsJournal'),
  rowDownloadAuto: $('rowDownloadAuto'),
  rowDownloadFolder: $('rowDownloadFolder'),
  downloadTemplate: $('downloadTemplate'),
  downloadLimit: $('downloadLimit'),
  gifDuration: $('gifDuration'),
  gifFps: $('gifFps'),
  gifWidth: $('gifWidth'),
  rowCustom: $('rowCustom'),
  customCss: $('customCss'),
  customJs: $('customJs'),
  popover: $('popover'),
  stickerPopover: $('stickerPopover'),
  stickerPopoverToolbar: $('stickerPopoverToolbar'),
  stickerPopoverTabs: $('stickerPopoverTabs'),
  stickerPopoverSearch: $('stickerPopoverSearch'),
  stickerPopoverGrid: $('stickerPopoverGrid'),
  stickerPopoverEmpty: $('stickerPopoverEmpty'),
  stickerPopoverCount: $('stickerPopoverCount'),
  btnStickerAdd: $('btnStickerAdd'),
  btnStickerAddPack: $('btnStickerAddPack'),
  btnStickerFolder: $('btnStickerFolder'),
  btnNativeStickers: $('btnNativeStickers'),
  btnStickerPopoverClose: $('btnStickerPopoverClose'),
  pluginsPopover: $('pluginsPopover'),
  pluginsPopoverList: $('pluginsPopoverList'),
  pluginsPopoverEmpty: $('pluginsPopoverEmpty'),
  pluginsPopoverCount: $('pluginsPopoverCount'),
  btnPluginsManager: $('btnPluginsManager'),
  btnPluginsQuickInstall: $('btnPluginsQuickInstall'),
  btnPluginsPopoverClose: $('btnPluginsPopoverClose'),
  btnPanelClose: $('btnPanelClose'),
  panelHeadTitle: $('panelHeadTitle'),
  panelVersion: $('panelVersion'),
  panelSearchBar: $('panelSearchBar'),
  panelSearch: $('panelSearch'),
  panelSearchClear: $('btnPanelSearchClear'),
  panelNoResults: $('panelNoResults'),
  panelBody: $('panelBody'),
  panelZoom: $('panelZoom'),
  uiScaleRange: $('uiScaleRange'),
  uiScaleValue: $('uiScaleValue'),
  videoZoomRange: $('videoZoomRange'),
  backupLatest: $('backupLatest'),
  privacySize: $('privacySize'),
  privacyList: $('privacyList'),
  loadingScreen: $('loadingScreen'),
  offlineScreen: $('offlineScreen'),
  rowSafeMode: $('rowSafeMode'),
  safeModeNote: $('safeModeNote'),
  rowMemoryGuard: $('rowMemoryGuard'),
  rowEco: $('rowEco'),
  ecoNote: $('ecoNote'),
  rowLowSpec: $('rowLowSpec'),
  rowWebCache: $('rowWebCache'),
  uiFontSelect: $('uiFontSelect'),
  uiFontCustomNameRow: $('uiFontCustomNameRow'),
  uiFontNameInput: $('uiFontNameInput'),
  uiFontNameApply: $('uiFontNameApply'),
  uiFontCustomFileRow: $('uiFontCustomFileRow'),
  uiFontFileName: $('uiFontFileName'),
  uiFontPickFile: $('uiFontPickFile'),
  rowBackupRestore: $('rowBackupRestore'),
  panelCosmetics: $('panelCosmetics'),
  panelExperimental: $('panelExperimental'),
  rainbowSettingsBox: $('rainbowSettingsBox'),
  rainbowRangeBadge: $('rainbowRangeBadge'),
  rainbowGradientBar: $('rainbowGradientBar'),
  rainbowPresets: $('rainbowPresets'),
  rainbowHueFrom: $('rainbowHueFrom'),
  rainbowHueFromVal: $('rainbowHueFromVal'),
  rainbowHueTo: $('rainbowHueTo'),
  rainbowHueToVal: $('rainbowHueToVal'),
  rainbowSpeed: $('rainbowSpeed'),
  rainbowSpeedVal: $('rainbowSpeedVal'),
  rowAiAgent: $('rowAiAgent'),
  agentSettingsBox: $('agentSettingsBox'),
  agentProviderSelect: $('agentProviderSelect'),
  agentProtocolBox: $('agentProtocolBox'),
  agentProtocolSelect: $('agentProtocolSelect'),
  agentBaseUrlInput: $('agentBaseUrlInput'),
  agentApiKeyInput: $('agentApiKeyInput'),
  agentKeyBadge: $('agentKeyBadge'),
  btnAgentKeySave: $('btnAgentKeySave'),
  btnAgentKeyClear: $('btnAgentKeyClear'),
  agentModelInput: $('agentModelInput'),
  agentModelList: $('agentModelList'),
  agentModelChips: $('agentModelChips'),
  btnAgentModelApply: $('btnAgentModelApply'),
  btnAgentFetchModels: $('btnAgentFetchModels'),
  agentModelsStatus: $('agentModelsStatus'),
  rowAiConfirm: $('rowAiConfirm'),
  rowAiAutoFix: $('rowAiAutoFix'),
  agentCustomInstructions: $('agentCustomInstructions'),
  btnAgentInstructionsSave: $('btnAgentInstructionsSave'),
  agentMemoryCount: $('agentMemoryCount'),
  btnAgentMemoryClearSettings: $('btnAgentMemoryClearSettings'),
  rowAiProxy: $('rowAiProxy'),
  btnAgentTest: $('btnAgentTest'),
  btnAgentOpenFromSettings: $('btnAgentOpenFromSettings'),
  agentTestStatus: $('agentTestStatus'),
  panelDownloads: $('panelDownloads'),
  downloadsEmpty: $('downloadsEmpty'),
  panelPlugins: $('panelPlugins'),
  panelPluginActions: $('panelPluginActions'),
  panelPluginsEmpty: $('panelPluginsEmpty'),
  panelPluginsCount: $('panelPluginsCount'),
  sleepLabel: $('sleepLabel'),
  rowMute: $('rowMute'),
  volumeRange: $('volumeRange'),
  volumeValue: $('volumeValue'),
  eqSelect: $('eqSelect'),
  rowMono: $('rowMono'),
  rowNormalize: $('rowNormalize'),
  audioSinkSelect: $('audioSinkSelect'),
  rowSleepEnd: $('rowSleepEnd'),
  rowSleepFade: $('rowSleepFade'),
  sleepVideosLabel: $('sleepVideosLabel'),
  sleepVideosValue: $('sleepVideosValue'),
  rowPip: $('rowPip'),
  rowPipAuto: $('rowPipAuto'),
  rowPipAdaptive: $('rowPipAdaptive'),
  rowOnTop: $('rowOnTop'),
  rowTray: $('rowTray'),
  rowAutostart: $('rowAutostart'),
  rowStartTray: $('rowStartTray'),
  rowStartMuted: $('rowStartMuted'),
  rowStickySpeed: $('rowStickySpeed'),
  abLoopValue: $('abLoopValue'),
  rowLoop: $('rowLoop'),
  rowPauseBlur: $('rowPauseBlur'),
  rowAdSkip: $('rowAdSkip'),
  rowFeedKeys: $('rowFeedKeys'),
  rowKeepAwake: $('rowKeepAwake'),
  idlePauseSelect: $('idlePauseSelect'),
  keymapProfile: $('keymapProfile'),
  keymapRows: $('keymapRows'),
  rowCaptions: $('rowCaptions'),
  rowCaptionBg: $('rowCaptionBg'),
  rowCaptionOutline: $('rowCaptionOutline'),
  captionSizeRange: $('captionSizeRange'),
  captionSizeValue: $('captionSizeValue'),
  brightnessRange: $('brightnessRange'),
  brightnessValue: $('brightnessValue'),
  contrastRange: $('contrastRange'),
  contrastValue: $('contrastValue'),
  sharpnessRange: $('sharpnessRange'),
  sharpnessValue: $('sharpnessValue'),
  warmthRange: $('warmthRange'),
  warmthValue: $('warmthValue'),
  videoDateValue: $('videoDateValue'),
  videoQualityValue: $('videoQualityValue'),
  videoHevcValue: $('videoHevcValue'),
  rowHardwareVideo: $('rowHardwareVideo'),
  hardwareVideoNote: $('hardwareVideoNote'),
  qrCard: $('qrCard'),
  qrCanvas: $('qrCanvas'),
  qrUrl: $('qrUrl'),
  regionSelect: $('regionSelect'),
  regionProxy: $('regionProxy'),
  regionProxyState: $('regionProxyState'),
  rowDpiBypass: $('rowDpiBypass'),
  dnsPresetSelect: $('dnsPresetSelect'),
  dnsCustomBox: $('dnsCustomBox'),
  dnsCustomInput: $('dnsCustomInput'),
  regionIpValue: $('regionIpValue'),
  regionIpResult: $('regionIpResult'),
  regionPingValue: $('regionPingValue'),
  regionPingResult: $('regionPingResult'),
  themeModeSelect: $('themeModeSelect'),
  rowThemeAmoled: $('rowThemeAmoled'),
  rowThemeRandomOnStart: $('rowThemeRandomOnStart'),
  themePaletteGrid: $('themePaletteGrid'),
  themePaletteActiveName: $('themePaletteActiveName'),
  themeCustomBox: $('themeCustomBox'),
  themeCustomTrigger: $('themeCustomTrigger'),
  themeCustomSummary: $('themeCustomSummary'),
  themeCustomWheel1: $('themeCustomWheel1'),
  themeCustomWheel2: $('themeCustomWheel2'),
  themeCustomWheel3: $('themeCustomWheel3'),
  themeCustomRoleTabs: $('themeCustomRoleTabs'),
  themeCustomHue: $('themeCustomHue'),
  themeCustomHueVal: $('themeCustomHueVal'),
  themeCustomSat: $('themeCustomSat'),
  themeCustomSatVal: $('themeCustomSatVal'),
  themeCustomLight: $('themeCustomLight'),
  themeCustomLightVal: $('themeCustomLightVal'),
  themeCustomSwatches: $('themeCustomSwatches'),
  themeCustomPrimary: $('themeCustomPrimary'),
  themeCustomPrimaryHex: $('themeCustomPrimaryHex'),
  themeCustomSecondary: $('themeCustomSecondary'),
  themeCustomSecondaryHex: $('themeCustomSecondaryHex'),
  themeCustomSecondaryReset: $('themeCustomSecondaryReset'),
  themeCustomTertiary: $('themeCustomTertiary'),
  themeCustomTertiaryHex: $('themeCustomTertiaryHex'),
  themeCustomTertiaryReset: $('themeCustomTertiaryReset'),
  themeCustomSurface: $('themeCustomSurface'),
  themeCustomSurfaceHex: $('themeCustomSurfaceHex'),
  themeCustomSurfaceReset: $('themeCustomSurfaceReset'),
  themeCustomText: $('themeCustomText'),
  themeCustomTextHex: $('themeCustomTextHex'),
  themeCustomTextReset: $('themeCustomTextReset'),
  btnThemeCustomAuto: $('btnThemeCustomAuto'),
  btnOpenComponentsCat: $('btnOpenComponentsCat'),
  btnOpenTopbarSettings: $('btnOpenTopbarSettings'),
  profileSelect: $('profileSelect'),
  profileNewName: $('profileNewName'),
  btnProfileAdd: $('btnProfileAdd'),
  btnProfileDelete: $('btnProfileDelete'),
  historySearch: $('historySearch'),
  historyList: $('historyList'),
  historyEmpty: $('historyEmpty'),
  creatorAuthor: $('creatorAuthor'),
  creatorTags: $('creatorTags'),
  creatorNote: $('creatorNote'),
  btnCreatorSave: $('btnCreatorSave'),
  creatorNotesList: $('creatorNotesList'),
  appLanguageSelect: $('appLanguageSelect'),
  siteLanguageSelect: $('siteLanguageSelect'),
  updateChannelSelect: $('updateChannelSelect'),
  updateChannelNote: $('updateChannelNote'),
  rowInstallApp: $('rowInstallApp'),
  installAppLabel: $('installAppLabel'),
  rowLinkHandler: $('rowLinkHandler'),
  linkHandlerNote: $('linkHandlerNote'),
  palette: $('palette'),
  paletteInput: $('paletteInput'),
  paletteList: $('paletteList'),
};

const state = {
  title: 'TikTok',
  url: '',
  loading: false,
  muted: false,
  onTop: false,
  pip: false,
  pipAuto: true,
  pipAdaptive: false,
  playing: false,
  maximized: false,
  canGoBack: false,
  canGoForward: false,
  chromeHidden: false,
  topbarHidden: false,
  unread: 0,
  zoom: 100,
  feedTabs: true,
  feedTabsNav: false,
  tabs: {
    activeId: 'feed',
    auto: true,
    enabled: true,
    feedFrozen: false,
    feedUrl: '',
    feedTitle: 'Лента',
    items: [],
  },
  find: { open: false, text: '', matches: 0, active: 0 },
  download: null,
  panel: false,
  pluginsOpen: false,
  popover: null,
  panelWidth: 300,
  sideNavCollapsed: false,
  sideNavWidth: 240,
  sideNavCollapsedWidth: 72,
  palette: false,
  player: {
    speed: 1,
    volume: 1,
    startMuted: false,
    loop: false,
    pauseOnBlur: false,
    sinkId: '',
    equalizer: 'off',
    mono: false,
    normalize: false,
    brightness: 100,
    contrast: 100,
    warmth: 0,
    sharpness: 0,
    fit: 'auto',
  },
  cosmetics: [],
  themeAmoled: false,
  themeRandomOnStart: false,
  lowSpecMode: false,
  updateChannel: 'stable',
  buildChannel: 'stable',
  themeRainbow: { hueFrom: 0, hueTo: 360, speed: 1 },
  closeToTray: false,
  autostart: false,
  startInTray: false,
  adsSkip: false,
  stickers: { items: [], packs: [], dir: '' },
  region: { preset: 'off', proxy: '' },
  regionCheck: { state: 'idle', text: 'Проверить' },
  regions: [],
  dnsPresets: [],
  language: 'ru',
  siteLanguage: 'auto',
  languages: [],
  siteLanguages: [],
  appimage: { available: false, installed: false },
  linkHandler: { available: false, enabled: false },
  downloads: [],
  sleepTimerEnds: 0,
  sleepTimerMinutes: 0,
  sleepTimerMode: 'off',
  sleepTimerVideos: 3,
  sleepTimerVideosLeft: 0,
  sleepTimerFade: false,
  audioDevices: [],
  pipTime: 0,
  pipDuration: 0,
  feedKeys: true,
  idlePause: 0,
  keepAwake: false,
  keymap: { profile: 'default', profiles: [], rows: [] },
  subtitles: { enabled: false, size: 100, background: true, outline: true },
  videoDate: '',
  videoQuality: { width: 0, height: 0, bitrate: 0, hevc: false },
  hardwareVideo: { enabled: false, supported: false },
  qr: null,
  barOnly: false,
  chat: { open: false, width: 420, dock: true },
  notifications: {
    enabled: false,
    dnd: false,
    dndFrom: '23:00',
    dndTo: '08:00',
    quietFocused: true,
  },
  replies: [],
  library: { items: [], queue: [] },
  history: [],
  creatorNotes: [],
  stats: {
    today: { minutes: 0, seconds: 0, videos: 0 },
    week: { minutes: 0, videos: 0 },
    topAuthors: [],
  },
  focus: { enabled: false, minutes: 25, breakMinutes: 5, phase: 'off', elapsed: 0, total: 1500 },
  ambient: false,
  filters: {
    enabled: false,
    keywords: [],
    hashtags: [],
    authors: [],
    hideLive: false,
    hidePhoto: false,
    minDuration: 0,
    maxDuration: 0,
  },
  adsInPip: true,
  adsSkipped: 0,
  adJournal: [],
  downloadNaming: {
    auto: false,
    template: '{author}-{date}-{title}',
    folderPerAuthor: false,
    limit: 2,
  },
  gif: { duration: 3, fps: 10, width: 480 },
  customCode: { enabled: false, cssLength: 0, jsLength: 0 },
  version: '',
  plugins: {
    managerOpen: false,
    installedCount: 0,
    enabledCount: 0,
    updateCount: 0,
    errorCount: 0,
    items: [],
    rows: [],
    commands: [],
    toolbarButtons: [],
  },
  aiAgent: {
    enabled: false,
    mood: 'normal',
    busy: false,
    provider: 'openai',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    confirmActions: true,
    useAppProxy: false,
    requiresKey: true,
    hasApiKey: false,
    apiKeyMask: '',
    lastError: '',
    testStatus: { state: 'idle', text: '' },
    modelsStatus: { state: 'idle', text: '' },
    models: [],
    presets: [],
    messages: [],
  },
};

let toastText = '';
let toastTimer = null;
let findWasOpen = false;

// Раздел, открытый как подстраница настроек, и текущий поисковый запрос.
const PANEL_GROUPS = [
  { title: 'Просмотр', cats: ['page', 'picture', 'filters', 'ads'] },
  { title: 'Плеер и звук', cats: ['playback', 'player', 'gif'] },
  { title: 'Управление', cats: ['keys', 'focus'] },
  { title: 'Общение', cats: ['notify', 'replies'] },
  { title: 'Библиотека', cats: ['library', 'stats', 'downloads'] },
  { title: 'Внешний вид', cats: ['cosmetics', 'components', 'custom'] },
  {
    title: 'Система',
    cats: ['region', 'language', 'plugins', 'data', 'privacy', 'app', 'experimental'],
  },
];
const panelGroupNodes = [];
let panelCategory = 'page';
let panelQuery = '';
/** Тела разделов перенесены из списка навигации в правую колонку. */
const settingsBodies = new Map();
let settingsContent = null;
let panelWasOpen = false;
let pluginsPanelWasOpen = false;
let panelLastFocused = null;
let pluginsLastFocused = null;

function getVisibleFocusables(root) {
  if (!root) return [];
  return [...root.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')].filter(
    (node) => {
      if (node.disabled || node.tabIndex < 0) return false;
      if (node.hidden || node.closest('[hidden]')) return false;
      return node.offsetParent !== null || getComputedStyle(node).position === 'fixed';
    },
  );
}

function trapModalTab(event, root) {
  const focusables = getVisibleFocusables(root);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!root.contains(document.activeElement)) {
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
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const appDialog = document.getElementById('appDialog');
  if ((appDialog && !appDialog.hidden) || state.palette || state.welcome?.open) return;
  const pluginDialog = document.getElementById('pluginDialog');
  if (pluginDialog && !pluginDialog.hidden) {
    trapModalTab(event, pluginDialog.querySelector('.plugin-dialog-card') || pluginDialog);
    return;
  }
  if (state.pluginsOpen && el.pluginsPanel && !el.pluginsPanel.hidden) {
    trapModalTab(event, el.pluginsPanel);
    return;
  }
  if (state.panel && el.panel && !el.panel.hidden) {
    trapModalTab(event, el.panel);
  }
});

buildPanelNav();
buildSettingsLayout();

// --- Действия ---------------------------------------------------------------

const actions = [
  [el.back, 'back'],
  [el.forward, 'forward'],
  [el.reload, 'reload'],
  [el.home, 'home'],
  [el.btnStickers, 'stickerPanel'],
  [el.btnPluginsActive, 'pluginsActive'],
  [el.chat, 'chat'],
  [el.btnAgent, 'aiAgentDrawer'],
  [el.pip, 'pip'],
  [el.barPrev, 'feedPrev'],
  [el.barPlay, 'togglePlayback'],
  [el.barNext, 'feedNext'],
  [el.barPip, 'barPip'],
  [el.barExit, 'barExit'],
  [el.barMute, 'mute'],
  [el.pipPrev, 'feedPrev'],
  [el.pipPlay, 'togglePlayback'],
  [el.pipNext, 'feedNext'],
  [el.pipAuto, 'pipAuto'],
  [el.pipAdaptive, 'pipAdaptive'],
  [el.pipRewind, 'pipRewind'],
  [el.pipClose, 'pipClose'],
  [el.mute, 'mute'],
  [el.top, 'onTop'],
  [el.min, 'minimize'],
  [el.max, 'maximize'],
  [el.close, 'close'],
];

for (const [node, command] of actions) {
  node.addEventListener('click', (event) => {
    event.stopPropagation();
    api.cmd(command);
  });
}

el.findPrev.addEventListener('click', () => api.find('prev'));
el.findNext.addEventListener('click', () => api.find('next'));
el.findClose.addEventListener('click', () => api.find('close'));

el.btnPanel.addEventListener('click', (event) => {
  event.stopPropagation();
  api.cmd('panel');
});
el.btnPanelClose.addEventListener('click', () => api.cmd('panel'));

let lastPanelSearchActive = false;
function syncPanelSearchActive() {
  const active = Boolean(
    el.panelSearch && el.panelSearch.value && document.activeElement === el.panelSearch,
  );
  if (active === lastPanelSearchActive) return;
  lastPanelSearchActive = active;
  api.cmd('panelSearchActive', active);
}

el.panelSearch.addEventListener('input', () => {
  applyPanelFilter();
  syncPanelSearchActive();
});
el.panelSearch.addEventListener('focus', syncPanelSearchActive);
el.panelSearch.addEventListener('blur', syncPanelSearchActive);
el.panelSearch.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !el.panelSearch.value) return;
  event.preventDefault();
  event.stopPropagation();
  clearPanelSearch();
  applyPanelFilter();
});
el.panelSearchClear.addEventListener('click', () => {
  clearPanelSearch();
  applyPanelFilter();
  el.panelSearch.focus();
});

// Строки панели: действия, переключатели и закрытие по клику на фон-подложку.
el.panel.addEventListener('click', (event) => {
  if (event.target === el.panel) {
    api.cmd('panel');
    return;
  }

  const catHead = event.target.closest('[data-cat-head]');
  if (catHead) {
    openPanelCategory(catHead.dataset.catHead);
    return;
  }

  const sleep = event.target.closest('[data-sleep]');
  if (sleep) {
    api.cmd('sleepTimer', Number(sleep.dataset.sleep));
    return;
  }

  const sleepVideos = event.target.closest('[data-sleep-videos]');
  if (sleepVideos) {
    const raw = sleepVideos.dataset.sleepVideos;
    const preset = Math.min(50, Math.max(1, Number(state.sleepTimerVideos) || 3));
    const value = raw === 'start' ? preset : preset + Number(raw);
    api.cmd('sleepVideos', Math.min(50, Math.max(1, value)));
    return;
  }

  const cancelDownload = event.target.closest('[data-download-cancel]');
  if (cancelDownload) {
    api.cmd('downloadCancel', cancelDownload.dataset.downloadCancel);
    return;
  }

  const showDownload = event.target.closest('[data-download-show]');
  if (showDownload) {
    api.cmd('downloadShow', showDownload.dataset.downloadShow);
    return;
  }

  const speed = event.target.closest('[data-player-speed]');
  if (speed) {
    api.cmd('playerSpeed', Number(speed.dataset.playerSpeed));
    return;
  }

  const fit = event.target.closest('[data-picture-fit]');
  if (fit) {
    api.cmd('pictureFit', fit.dataset.pictureFit);
    return;
  }

  const playerToggle = event.target.closest('[data-player-toggle]');
  if (playerToggle) {
    api.cmd('playerToggle', playerToggle.dataset.playerToggle);
    return;
  }

  const cosmetic = event.target.closest('[data-cosmetic]');
  if (cosmetic) {
    api.cmd('cosmetic', cosmetic.dataset.cosmetic);
    return;
  }

  const pluginToggle = event.target.closest('[data-plugin-toggle]');
  if (pluginToggle) {
    api.cmd('pluginToggle', pluginToggle.dataset.pluginToggle);
    return;
  }

  const row = event.target.closest('[data-cmd]');
  if (!row) return;
  if (row.dataset.cmd === 'sleepMode') {
    api.cmd('sleepMode', state.sleepTimerMode === 'end' ? 'off' : 'end');
    return;
  }
  if (row.dataset.cmd === 'themeAmoled') {
    api.cmd('themeAmoled', !state.themeAmoled);
    return;
  }
  if (row.dataset.cmd === 'themeRandomOnStart') {
    api.cmd('themeRandomOnStart', !state.themeRandomOnStart);
    return;
  }
  if (row.dataset.cmd === 'repliesSave') {
    api.cmd('repliesSet', el.repliesInput.value);
    return;
  }
  if (row.dataset.cmd === 'libraryExport') {
    api.cmd('libraryExport', row.dataset.export || 'json');
    return;
  }
  if (row.dataset.cmd === 'privacyDelete') {
    api.cmd('privacyDelete', { id: row.dataset.id });
    return;
  }
  if (row.dataset.cmd === 'customCodeApply') {
    api.cmd('customCodeSet', { css: el.customCss.value, js: el.customJs.value });
    return;
  }
  if (row.dataset.cmd === 'regionProxyApply') {
    api.cmd('regionProxyApply', el.regionProxy.value.trim());
    return;
  }
  if (row.dataset.cmd === 'dnsCustomApply') {
    api.cmd('dnsCustomApply', el.dnsCustomInput.value.trim());
    return;
  }
  api.cmd(row.dataset.cmd);
});

// Быстрые меню под полосой: стикеры и действия активных плагинов.
el.stickerPopover.addEventListener('click', (event) => {
  if (event.target.closest('[data-sticker-empty-add]')) {
    api.cmd('stickerAdd');
    return;
  }

  if (event.target.closest('[data-sticker-empty-pack]')) {
    api.cmd('stickerAddPack');
    return;
  }

  const tab = event.target.closest('[data-sticker-tab]');
  if (tab) {
    activeStickerTab = tab.dataset.stickerTab || 'all';
    renderStickerPicker(state.stickers);
    return;
  }

  const stickerSend = event.target.closest('[data-sticker-send]');
  if (stickerSend) {
    api.cmd('stickerSend', stickerSend.dataset.stickerSend);
    return;
  }

  const stickerFav = event.target.closest('[data-sticker-fav]');
  if (stickerFav) {
    api.cmd('stickerFavorite', stickerFav.dataset.stickerFav);
    return;
  }

  const stickerRemove = event.target.closest('[data-sticker-remove]');
  if (stickerRemove) api.cmd('stickerRemove', stickerRemove.dataset.stickerRemove);
});

el.stickerPopoverSearch?.addEventListener('input', () => {
  stickerSearchQuery = (el.stickerPopoverSearch.value || '').trim().toLowerCase();
  renderStickerPicker(state.stickers);
});

el.pluginsPopover.addEventListener('click', (event) => {
  const safeExit = event.target.closest('[data-safe-mode-exit]');
  if (safeExit) {
    api.cmd('safeModeExit');
    return;
  }
  const toggle = event.target.closest('[data-quick-plugin-toggle]');
  if (toggle) {
    api.cmd('pluginToggle', toggle.dataset.quickPluginToggle);
    return;
  }
  const action = event.target.closest('[data-plugin-action]');
  if (action) api.cmd(action.dataset.pluginAction);
});
el.pluginsPopover.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const toggle = event.target.closest('[data-quick-plugin-toggle]');
  if (!toggle) return;
  event.preventDefault();
  toggle.click();
});

el.btnStickerAdd.addEventListener('click', () => api.cmd('stickerAdd'));
el.btnStickerAddPack?.addEventListener('click', () => api.cmd('stickerAddPack'));
el.btnStickerFolder.addEventListener('click', () => api.cmd('stickerFolder'));
el.btnNativeStickers.addEventListener('click', () => api.cmd('nativeStickers'));
el.btnStickerPopoverClose.addEventListener('click', () => api.cmd('stickerPanel'));
el.btnPluginsManager.addEventListener('click', () => api.cmd('plugins'));
el.btnPluginsQuickInstall?.addEventListener('click', () => api.cmd('pluginInstallFile'));
el.btnPluginsPopoverClose.addEventListener('click', () => api.cmd('pluginsActive'));

let agentPendingImages = [];
let agentEditingMsgId = '';
let agentSheetTab = 'threads';
let agentSlashMatches = [];
let agentSlashIdx = 0;

const AGENT_SLASH_COMMANDS = [
  { cmd: '/shot', desc: 'Прикрепить кадр экрана и спросить Окти' },
  { cmd: '/video', desc: 'Разобрать текущее видео и комментарии' },
  { cmd: '/stats', desc: 'Показать статистику просмотров' },
  { cmd: '/plugin', desc: 'Написать новый UI-плагин' },
  { cmd: '/memory', desc: 'Показать, что Окти помнит обо мне' },
  { cmd: '/new', desc: 'Начать новый диалог' },
  { cmd: '/clear', desc: 'Очистить текущий диалог' },
];

function renderAgentAttachStrip() {
  if (!el.agentAttachStrip) return;
  el.agentAttachStrip.hidden = agentPendingImages.length === 0;
  el.agentAttachStrip.replaceChildren(
    ...agentPendingImages.map((img, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'agent-attach-item';
      const preview = document.createElement('img');
      preview.src = img.dataUrl;
      preview.alt = '';
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'agent-attach-remove';
      rm.dataset.agentRemoveAttach = String(idx);
      rm.title = tr('Убрать');
      rm.setAttribute('aria-label', tr('Убрать'));
      rm.textContent = '×';
      wrap.append(preview, rm);
      return wrap;
    }),
  );
}

function setAgentEditState(msgId, text = '') {
  agentEditingMsgId = msgId || '';
  if (el.agentEditBanner) el.agentEditBanner.hidden = !agentEditingMsgId;
  if (agentEditingMsgId && el.agentInput) {
    el.agentInput.value = text;
    el.agentInput.style.height = 'auto';
    el.agentInput.style.height = `${Math.min(112, el.agentInput.scrollHeight)}px`;
    el.agentInput.focus();
  }
}

function addAgentImageDataUrl(dataUrl, mimeType = 'image/jpeg') {
  if (!dataUrl || typeof dataUrl !== 'string') return;
  if (agentPendingImages.length >= 3) {
    agentPendingImages.shift();
  }
  agentPendingImages.push({ dataUrl, mimeType });
  renderAgentAttachStrip();
}

function readBlobAsCompressedImage(file) {
  return new Promise((resolve) => {
    if (!file || !/^image\/(png|jpeg|jpg|webp)$/i.test(file.type || '')) {
      resolve(null);
      return;
    }
    const ReaderCtor = window.FileReader;
    const ImageCtor = window.Image;
    if (typeof ReaderCtor !== 'function') {
      resolve(null);
      return;
    }
    const reader = new ReaderCtor();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      if (!rawUrl.startsWith('data:image/')) {
        resolve(null);
        return;
      }
      if (typeof ImageCtor !== 'function') {
        resolve({ dataUrl: rawUrl, mimeType: file.type || 'image/png' });
        return;
      }
      const img = new ImageCtor();
      img.onerror = () => resolve({ dataUrl: rawUrl, mimeType: file.type || 'image/png' });
      img.onload = () => {
        try {
          const maxSide = 1280;
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxSide || h > maxSide) {
            const ratio = Math.min(maxSide / w, maxSide / h);
            w = Math.max(1, Math.round(w * ratio));
            h = Math.max(1, Math.round(h * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx2d = canvas.getContext('2d');
          if (!ctx2d) {
            resolve({ dataUrl: rawUrl, mimeType: file.type || 'image/png' });
            return;
          }
          ctx2d.drawImage(img, 0, 0, w, h);
          const outUrl = canvas.toDataURL('image/jpeg', 0.82);
          resolve({ dataUrl: outUrl, mimeType: 'image/jpeg' });
        } catch {
          resolve({ dataUrl: rawUrl, mimeType: file.type || 'image/png' });
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

async function attachAgentFiles(fileList) {
  const files = [...(fileList || [])].filter((f) =>
    /^image\/(png|jpeg|jpg|webp)$/i.test(f?.type || ''),
  );
  for (const file of files.slice(0, 3)) {
    const encoded = await readBlobAsCompressedImage(file);
    if (encoded) addAgentImageDataUrl(encoded.dataUrl, encoded.mimeType);
  }
}

function hideAgentSlashMenu() {
  agentSlashMatches = [];
  agentSlashIdx = 0;
  if (el.agentSlashMenu) el.agentSlashMenu.hidden = true;
}

function updateAgentSlashMenu() {
  if (!el.agentSlashMenu || !el.agentInput) return;
  const val = el.agentInput.value || '';
  if (!val.startsWith('/') || /\s/.test(val)) {
    hideAgentSlashMenu();
    return;
  }
  const needle = val.toLowerCase();
  agentSlashMatches = AGENT_SLASH_COMMANDS.filter((item) => item.cmd.startsWith(needle));
  if (!agentSlashMatches.length) {
    hideAgentSlashMenu();
    return;
  }
  agentSlashIdx = Math.max(0, Math.min(agentSlashIdx, agentSlashMatches.length - 1));
  el.agentSlashMenu.hidden = false;
  el.agentSlashMenu.replaceChildren(
    ...agentSlashMatches.map((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'agent-slash-item';
      if (idx === agentSlashIdx) btn.classList.add('is-selected');
      btn.dataset.agentSlashCmd = item.cmd;
      btn.setAttribute('role', 'option');
      const cmdSpan = document.createElement('span');
      cmdSpan.className = 'agent-slash-cmd';
      cmdSpan.dataset.i18nSkip = '1';
      cmdSpan.textContent = item.cmd;
      const descSpan = document.createElement('span');
      descSpan.className = 'agent-slash-desc';
      descSpan.textContent = tr(item.desc);
      btn.append(cmdSpan, descSpan);
      return btn;
    }),
  );
}

function applySlashSelection(cmd) {
  if (!el.agentInput || !cmd) return;
  hideAgentSlashMenu();
  if (
    cmd === '/new' ||
    cmd === '/clear' ||
    cmd === '/stats' ||
    cmd === '/video' ||
    cmd === '/memory'
  ) {
    el.agentInput.value = cmd;
    sendAgentPromptFromInput();
    return;
  }
  el.agentInput.value = `${cmd} `;
  el.agentInput.focus();
}

function setAgentDropdownState(which) {
  const showModel = which === 'model';
  const showSheet = which === 'sheet';
  if (el.agentModelDropdown) el.agentModelDropdown.hidden = !showModel;
  if (el.btnAgentModelQuick) el.btnAgentModelQuick.setAttribute('aria-expanded', String(showModel));
  if (el.agentDrawerSheet) el.agentDrawerSheet.hidden = !showSheet;
  if (el.btnAgentThreads) el.btnAgentThreads.setAttribute('aria-expanded', String(showSheet));
}

function switchAgentSheetTab(tab) {
  agentSheetTab = tab === 'memory' ? 'memory' : 'threads';
  el.agentTabThreads?.classList.toggle('is-active', agentSheetTab === 'threads');
  el.agentTabThreads?.setAttribute('aria-selected', String(agentSheetTab === 'threads'));
  el.agentTabMemory?.classList.toggle('is-active', agentSheetTab === 'memory');
  el.agentTabMemory?.setAttribute('aria-selected', String(agentSheetTab === 'memory'));
  if (el.agentSheetThreadsPane) el.agentSheetThreadsPane.hidden = agentSheetTab !== 'threads';
  if (el.agentSheetMemoryPane) el.agentSheetMemoryPane.hidden = agentSheetTab !== 'memory';
}

async function sendAgentPromptFromInput() {
  const raw = (el.agentInput?.value || '').trim();
  hideAgentSlashMenu();
  setAgentDropdownState(null);

  if (agentEditingMsgId) {
    if (!raw) return;
    const editId = agentEditingMsgId;
    setAgentEditState('');
    el.agentInput.value = '';
    el.agentInput.style.height = '';
    api.aiAgent?.action('editMessage', { id: editId, text: raw });
    return;
  }

  if (raw === '/new') {
    el.agentInput.value = '';
    el.agentInput.style.height = '';
    api.aiAgent?.action('newThread');
    return;
  }
  if (raw === '/clear') {
    el.agentInput.value = '';
    el.agentInput.style.height = '';
    api.aiAgent?.action('clearChat');
    return;
  }

  let text = raw;
  const images = agentPendingImages.map((img) => ({
    mimeType: img.mimeType,
    dataUrl: img.dataUrl,
  }));

  if (/^\/shot(?:\s|$)/i.test(raw)) {
    const rest = raw.replace(/^\/shot\s*/i, '').trim();
    text = rest || tr('Посмотри на этот экран и опиши, что на нём');
    const shot = await api.aiAgent?.action('captureFrame', { mode: 'viewport' });
    if (shot?.ok && shot.dataUrl) {
      images.push({ mimeType: shot.mimeType || 'image/jpeg', dataUrl: shot.dataUrl });
    }
  } else if (/^\/video(?:\s|$)/i.test(raw)) {
    const rest = raw.replace(/^\/video\s*/i, '').trim();
    text = rest || tr('Разбери текущее видео: автор, описание, музыка и главные комментарии');
  } else if (/^\/stats(?:\s|$)/i.test(raw)) {
    text = tr('Покажи мою статистику просмотров за сегодня и за неделю');
  } else if (/^\/memory(?:\s|$)/i.test(raw)) {
    text = tr('Покажи, что ты помнишь обо мне в своей памяти');
  } else if (/^\/plugin(?:\s|$)/i.test(raw)) {
    const rest = raw.replace(/^\/plugin\s*/i, '').trim();
    text = rest
      ? `${tr('Напиши и запусти UI-плагин')}: ${rest}`
      : tr('Помоги придумать и создать полезный UI-плагин для TikTok Octo');
  }

  if (!text && !images.length) return;
  el.agentInput.value = '';
  el.agentInput.style.height = '';
  agentPendingImages = [];
  renderAgentAttachStrip();
  api.aiAgent?.action('send', images.length ? { text, images } : { text });
}

el.btnAgentPopoverClose?.addEventListener('click', () => {
  setAgentDropdownState(null);
  api.cmd('aiAgentDrawer');
});
el.btnAgentSettings?.addEventListener('click', () => api.cmd('aiAgentPanel'));
el.btnAgentQuickSetup?.addEventListener('click', () => api.cmd('aiAgentPanel'));
el.btnAgentClear?.addEventListener('click', () => {
  setAgentEditState('');
  api.aiAgent?.action('clearChat');
});
el.btnAgentNew?.addEventListener('click', () => {
  setAgentEditState('');
  setAgentDropdownState(null);
  api.aiAgent?.action('newThread');
});
el.btnAgentExpand?.addEventListener('click', () => {
  api.aiAgent?.action('config', { wideDrawer: !state.aiAgent?.wideDrawer });
});
el.btnAgentModelQuick?.addEventListener('click', () => {
  const isOpen = el.agentModelDropdown && !el.agentModelDropdown.hidden;
  setAgentDropdownState(isOpen ? null : 'model');
});
el.btnAgentQuickRefreshModels?.addEventListener('click', () => {
  api.aiAgent?.action('fetchModels');
});
el.agentModelDropdownList?.addEventListener('click', (event) => {
  const opt = event.target.closest('[data-agent-quick-model]');
  if (!opt) return;
  api.aiAgent?.action('config', { model: opt.dataset.agentQuickModel });
  setAgentDropdownState(null);
});
el.btnAgentThreads?.addEventListener('click', () => {
  const isOpen = el.agentDrawerSheet && !el.agentDrawerSheet.hidden;
  setAgentDropdownState(isOpen ? null : 'sheet');
});
el.agentTabThreads?.addEventListener('click', () => switchAgentSheetTab('threads'));
el.agentTabMemory?.addEventListener('click', () => switchAgentSheetTab('memory'));
el.agentThreadsList?.addEventListener('click', (event) => {
  const delBtn = event.target.closest('[data-agent-delete-thread]');
  if (delBtn) {
    api.aiAgent?.action('deleteThread', { id: delBtn.dataset.agentDeleteThread });
    return;
  }
  const pickBtn = event.target.closest('[data-agent-switch-thread]');
  if (pickBtn) {
    setAgentEditState('');
    api.aiAgent?.action('switchThread', { id: pickBtn.dataset.agentSwitchThread });
    setAgentDropdownState(null);
  }
});
function submitAgentManualMemory() {
  const val = (el.agentMemoryInput?.value || '').trim();
  if (!val) return;
  el.agentMemoryInput.value = '';
  api.aiAgent?.action('saveMemory', { text: val, category: 'general' });
}
el.btnAgentMemoryAdd?.addEventListener('click', submitAgentManualMemory);
el.agentMemoryInput?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    submitAgentManualMemory();
  }
});
el.agentMemoriesList?.addEventListener('click', (event) => {
  const delBtn = event.target.closest('[data-agent-delete-memory]');
  if (delBtn) {
    api.aiAgent?.action('deleteMemory', { id: delBtn.dataset.agentDeleteMemory });
  }
});
el.btnAgentEditCancel?.addEventListener('click', () => {
  setAgentEditState('');
  if (el.agentInput) {
    el.agentInput.value = '';
    el.agentInput.style.height = '';
  }
});
el.btnAgentAttachFrame?.addEventListener('click', async () => {
  if (state.aiAgent?.busy) return;
  const shot = await api.aiAgent?.action('captureFrame', { mode: 'viewport' });
  if (shot?.ok && shot.dataUrl) {
    addAgentImageDataUrl(shot.dataUrl, shot.mimeType || 'image/jpeg');
    el.agentInput?.focus();
  }
});
el.btnAgentAttachImage?.addEventListener('click', () => {
  if (state.aiAgent?.busy) return;
  el.agentImageFile?.click();
});
el.agentImageFile?.addEventListener('change', async () => {
  if (el.agentImageFile?.files?.length) {
    await attachAgentFiles(el.agentImageFile.files);
    el.agentImageFile.value = '';
  }
});
el.agentAttachStrip?.addEventListener('click', (event) => {
  const rm = event.target.closest('[data-agent-remove-attach]');
  if (!rm) return;
  const idx = Number(rm.dataset.agentRemoveAttach);
  if (Number.isInteger(idx) && idx >= 0 && idx < agentPendingImages.length) {
    agentPendingImages.splice(idx, 1);
    renderAgentAttachStrip();
  }
});
el.agentInput?.addEventListener('paste', (event) => {
  const items = [...(event.clipboardData?.items || [])];
  const imgFiles = items
    .filter((it) => it.kind === 'file' && /^image\//i.test(it.type || ''))
    .map((it) => it.getAsFile())
    .filter(Boolean);
  if (imgFiles.length) {
    event.preventDefault();
    attachAgentFiles(imgFiles);
  }
});
el.agentPopover?.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types?.includes('Files')) {
    event.preventDefault();
    el.agentPopover.classList.add('is-drop-target');
  }
});
el.agentPopover?.addEventListener('dragleave', (event) => {
  if (event.target === el.agentPopover) {
    el.agentPopover.classList.remove('is-drop-target');
  }
});
el.agentPopover?.addEventListener('drop', (event) => {
  el.agentPopover.classList.remove('is-drop-target');
  const files = event.dataTransfer?.files;
  if (files?.length) {
    event.preventDefault();
    attachAgentFiles(files);
  }
});
el.agentSlashMenu?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-agent-slash-cmd]');
  if (btn) applySlashSelection(btn.dataset.agentSlashCmd);
});
el.btnAgentOpenFromSettings?.addEventListener('click', () => api.cmd('aiAgentDrawer'));

el.btnAgentSend?.addEventListener('click', () => {
  if (state.aiAgent?.busy) api.aiAgent?.action('stop');
  else sendAgentPromptFromInput();
});

el.agentInput?.addEventListener('input', () => {
  el.agentInput.style.height = 'auto';
  el.agentInput.style.height = `${Math.min(112, el.agentInput.scrollHeight)}px`;
  updateAgentSlashMenu();
});

el.agentInput?.addEventListener('keydown', (event) => {
  if (agentSlashMatches.length && el.agentSlashMenu && !el.agentSlashMenu.hidden) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      agentSlashIdx = (agentSlashIdx + 1) % agentSlashMatches.length;
      updateAgentSlashMenu();
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      agentSlashIdx = (agentSlashIdx - 1 + agentSlashMatches.length) % agentSlashMatches.length;
      updateAgentSlashMenu();
      return;
    }
    if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
      event.preventDefault();
      applySlashSelection(agentSlashMatches[agentSlashIdx]?.cmd);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      hideAgentSlashMenu();
      return;
    }
  }
  if (event.key === 'Escape' && agentEditingMsgId) {
    event.preventDefault();
    setAgentEditState('');
    el.agentInput.value = '';
    el.agentInput.style.height = '';
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    if (!state.aiAgent?.busy) sendAgentPromptFromInput();
  }
});

el.agentPromptChips?.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-agent-prompt]');
  if (!chip || state.aiAgent?.busy) return;
  const promptText =
    state.language && state.language !== 'ru' ? chip.textContent.trim() : chip.dataset.agentPrompt;
  api.aiAgent?.action('send', { text: promptText });
});

el.agentMessages?.addEventListener('click', (event) => {
  const confirmBtn = event.target.closest('[data-agent-confirm]');
  if (confirmBtn) {
    api.aiAgent?.action('confirm', { id: confirmBtn.dataset.agentConfirm });
    return;
  }
  const rejectBtn = event.target.closest('[data-agent-reject]');
  if (rejectBtn) {
    api.aiAgent?.action('reject', { id: rejectBtn.dataset.agentReject });
    return;
  }
  const fixBtn = event.target.closest('[data-agent-fix-plugin]');
  if (fixBtn && !state.aiAgent?.busy) {
    api.aiAgent?.action('fixPlugin', {
      id: fixBtn.dataset.agentFixPlugin,
      error: fixBtn.dataset.agentFixError || '',
    });
    return;
  }
  const copyCodeBtn = event.target.closest('[data-agent-copy-code]');
  if (copyCodeBtn) {
    const pre = copyCodeBtn.closest('.agent-code-wrap')?.querySelector('code');
    if (pre && window.navigator?.clipboard?.writeText) {
      window.navigator.clipboard.writeText(pre.textContent || '').catch(() => {});
      const prev = copyCodeBtn.textContent;
      copyCodeBtn.textContent = tr('Скопировано');
      setTimeout(() => {
        copyCodeBtn.textContent = prev;
      }, 1200);
    }
    return;
  }
  const copyMsgBtn = event.target.closest('[data-agent-copy-msg]');
  if (copyMsgBtn) {
    const id = copyMsgBtn.dataset.agentCopyMsg;
    const msg = (state.aiAgent?.messages || []).find((m) => m.id === id);
    if (msg?.text && window.navigator?.clipboard?.writeText) {
      window.navigator.clipboard.writeText(msg.text).catch(() => {});
      const prev = copyMsgBtn.textContent;
      copyMsgBtn.textContent = tr('Скопировано');
      setTimeout(() => {
        copyMsgBtn.textContent = prev;
      }, 1200);
    }
    return;
  }
  const regenBtn = event.target.closest('[data-agent-regen-msg]');
  if (regenBtn && !state.aiAgent?.busy) {
    api.aiAgent?.action('regenerate', { id: regenBtn.dataset.agentRegenMsg });
    return;
  }
  const editBtn = event.target.closest('[data-agent-edit-msg]');
  if (editBtn && !state.aiAgent?.busy) {
    const id = editBtn.dataset.agentEditMsg;
    const msg = (state.aiAgent?.messages || []).find((m) => m.id === id);
    if (msg) setAgentEditState(id, msg.text || '');
    return;
  }
  const codeToggle = event.target.closest('[data-agent-toggle-code]');
  if (codeToggle) {
    const card = codeToggle.closest('.agent-confirm-card');
    const pre = card?.querySelector('.agent-confirm-code');
    if (pre) {
      const nextHidden = !pre.hidden;
      pre.hidden = nextHidden;
      codeToggle.textContent = nextHidden ? tr('Показать код плагина') : tr('Скрыть код');
    }
  }
});

el.btnAgentInstructionsSave?.addEventListener('click', () => {
  api.aiAgent?.action('config', {
    customInstructions: (el.agentCustomInstructions?.value || '').trim(),
  });
});
el.btnAgentMemoryClearSettings?.addEventListener('click', () => {
  api.aiAgent?.action('clearMemories');
});

el.agentProviderSelect?.addEventListener('change', () => {
  api.aiAgent?.action('config', { provider: el.agentProviderSelect.value });
});
el.agentProtocolSelect?.addEventListener('change', () => {
  api.aiAgent?.action('config', { protocol: el.agentProtocolSelect.value });
});
el.agentBaseUrlInput?.addEventListener('change', () => {
  api.aiAgent?.action('config', { baseUrl: el.agentBaseUrlInput.value.trim() });
});
el.agentBaseUrlInput?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  api.aiAgent?.action('config', { baseUrl: el.agentBaseUrlInput.value.trim() });
});

function saveAgentApiKeyFromInput() {
  const val = (el.agentApiKeyInput?.value || '').trim();
  if (!val) return;
  api.aiAgent?.action('setApiKey', { apiKey: val });
  el.agentApiKeyInput.value = '';
}

el.btnAgentKeySave?.addEventListener('click', saveAgentApiKeyFromInput);
el.agentApiKeyInput?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  saveAgentApiKeyFromInput();
});
el.btnAgentKeyClear?.addEventListener('click', () => api.aiAgent?.action('clearApiKey'));

function applyAgentModelFromInput() {
  const model = (el.agentModelInput?.value || '').trim();
  if (!model) return;
  api.aiAgent?.action('config', { model });
}

el.btnAgentModelApply?.addEventListener('click', applyAgentModelFromInput);
el.agentModelInput?.addEventListener('change', applyAgentModelFromInput);
el.agentModelInput?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  applyAgentModelFromInput();
});
el.agentModelChips?.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-agent-model]');
  if (!chip) return;
  api.aiAgent?.action('config', { model: chip.dataset.agentModel });
});
el.btnAgentFetchModels?.addEventListener('click', () => api.aiAgent?.action('fetchModels'));
el.btnAgentTest?.addEventListener('click', () => api.aiAgent?.action('testConnection'));

// Громкость: ползунок живёт в панели и меняет громкость аудио/видео сайта.
// Выше 100 % громкость усиляет Web Audio-цепочка в странице (см. player.js).
function bindVolumeRange(range, paint) {
  let timer = null;
  let lastSentAt = 0;
  let pendingPercent = null;
  const readPercent = () => Math.min(200, Math.max(0, Math.round(Number(range.value) || 0)));
  const flush = (percent) => {
    clearTimeout(timer);
    timer = null;
    pendingPercent = null;
    lastSentAt = Date.now();
    api.cmd('playerVolume', percent / 100);
  };
  range.addEventListener('input', () => {
    const percent = readPercent();
    paint(percent);
    const now = Date.now();
    if (now - lastSentAt >= 40) {
      flush(percent);
      return;
    }
    pendingPercent = percent;
    if (!timer) {
      timer = setTimeout(
        () => {
          if (pendingPercent !== null) flush(pendingPercent);
        },
        Math.max(1, 40 - (now - lastSentAt)),
      );
    }
  });
  range.addEventListener('change', () => {
    const percent = readPercent();
    paint(percent);
    flush(percent);
  });
}

bindVolumeRange(el.volumeRange, paintVolume);

// Эквалайзер и аудиовыход: селекты применяются сразу.
el.eqSelect.addEventListener('change', () => api.cmd('playerEqualizer', el.eqSelect.value));
el.audioSinkSelect.addEventListener('change', () =>
  api.cmd('playerSink', el.audioSinkSelect.value),
);

// Громкость в режиме «только полоса»: тот же playerVolume.
bindVolumeRange(el.barVolume, paintBarVolume);

// Картинка: яркость, контраст, резкость, тёплый оттенок и размер субтитров.
const pictureTimers = {};
for (const key of ['brightness', 'contrast', 'sharpness', 'warmth']) {
  const range = el[`${key}Range`];
  const value = el[`${key}Value`];
  range.addEventListener('input', () => {
    const number = Number(range.value) || 0;
    paintRange(range, value, number);
    clearTimeout(pictureTimers[key]);
    pictureTimers[key] = setTimeout(() => {
      api.cmd('picture', { [key]: number });
    }, 60);
  });
}

let captionTimer = null;
el.captionSizeRange.addEventListener('input', () => {
  const number = Number(el.captionSizeRange.value) || 100;
  paintRange(el.captionSizeRange, el.captionSizeValue, number);
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => {
    api.cmd('captionSize', number);
  }, 60);
});

// Питание и простой.
el.idlePauseSelect.addEventListener('change', () =>
  api.cmd('idlePause', Number(el.idlePauseSelect.value) || 0),
);

// Фильтры контента: списки правил сохраняются целиком при любом изменении.
const saveFilters = () =>
  api.cmd('filtersSet', {
    keywords: el.filterKeywords.value,
    hashtags: el.filterHashtags.value,
    authors: el.filterAuthors.value,
  });

el.filterKeywords.addEventListener('change', saveFilters);
el.filterHashtags.addEventListener('change', saveFilters);
el.filterAuthors.addEventListener('change', saveFilters);
el.rowFilterHideLive.addEventListener('click', () =>
  api.cmd('filtersSet', { hideLive: !(state.filters?.hideLive === true) }),
);
el.rowFilterHidePhoto.addEventListener('click', () =>
  api.cmd('filtersSet', { hidePhoto: !(state.filters?.hidePhoto === true) }),
);
el.filterMinDuration.addEventListener('change', () =>
  api.cmd('filtersSet', { minDuration: Number(el.filterMinDuration.value) || 0 }),
);
el.filterMaxDuration.addEventListener('change', () =>
  api.cmd('filtersSet', { maxDuration: Number(el.filterMaxDuration.value) || 0 }),
);

// Загрузки: шаблон имени и лимит одновременных.
el.downloadTemplate.addEventListener('change', () =>
  api.cmd('downloadTemplate', el.downloadTemplate.value),
);
el.downloadLimit.addEventListener('change', () =>
  api.cmd('downloadLimit', Number(el.downloadLimit.value) || 2),
);

// GIF: параметры сохраняются сразу.
el.gifDuration.addEventListener('change', () =>
  api.cmd('gifDuration', Number(el.gifDuration.value)),
);
el.gifFps.addEventListener('change', () => api.cmd('gifFps', Number(el.gifFps.value)));
el.gifWidth.addEventListener('change', () => api.cmd('gifWidth', Number(el.gifWidth.value)));

// Focus mode: длительность просмотра и перерыва.
el.focusMinutes.addEventListener('change', () =>
  api.cmd('focusMinutes', Number(el.focusMinutes.value) || 25),
);
el.focusBreak.addEventListener('change', () =>
  api.cmd('focusBreak', Number(el.focusBreak.value) || 5),
);

// Уведомления: расписание «не беспокоить».
el.notifyFrom.addEventListener('change', () => api.cmd('notifyFrom', el.notifyFrom.value));
el.notifyTo.addEventListener('change', () => api.cmd('notifyTo', el.notifyTo.value));

// Библиотека: поиск по сохранённому, теги, заметки и оффлайн-плеер.
let activeLibraryTag = '';

el.librarySearch.addEventListener('input', () => renderLibrary());

el.libraryTagsBar?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-library-tag]');
  if (!btn) return;
  const nextTag = btn.dataset.libraryTag || '';
  activeLibraryTag = activeLibraryTag === nextTag ? '' : nextTag;
  renderLibrary();
});

el.libraryList.addEventListener('click', (event) => {
  const tagBtn = event.target.closest('[data-library-tag-filter]');
  if (tagBtn) {
    const nextTag = tagBtn.dataset.libraryTagFilter || '';
    activeLibraryTag = activeLibraryTag === nextTag ? '' : nextTag;
    renderLibrary();
    return;
  }
  const item = event.target.closest('.library-item');
  if (!item) return;
  const id = item.dataset.id;
  if (event.target.closest('[data-library-offline]')) api.cmd('libraryOpenOffline', id);
  else if (event.target.closest('[data-library-open]')) api.cmd('libraryOpen', id);
  else if (event.target.closest('[data-library-remove]')) api.cmd('libraryRemove', id);
  else if (event.target.closest('[data-library-queue]')) api.cmd('libraryQueue', id);
});

el.libraryList.addEventListener('change', (event) => {
  const note = event.target.closest('[data-library-note]');
  if (note) {
    const item = note.closest('.library-item');
    if (item) api.cmd('libraryNote', { id: item.dataset.id, note: note.value });
    return;
  }
  const tagsInput = event.target.closest('[data-library-tags]');
  if (tagsInput) {
    const item = tagsInput.closest('.library-item');
    if (item) api.cmd('libraryTags', { id: item.dataset.id, tags: tagsInput.value });
  }
});

el.historySearch.addEventListener('input', () => renderHistory());

el.historyList.addEventListener('click', (event) => {
  const item = event.target.closest('.library-item');
  if (!item) return;
  const id = item.dataset.id;
  if (event.target.closest('[data-history-open]')) api.cmd('historyOpen', id);
  else if (event.target.closest('[data-history-remove]')) api.cmd('historyRemove', id);
});

el.btnCreatorSave.addEventListener('click', () => {
  api.cmd('creatorNoteSet', {
    author: el.creatorAuthor.value,
    tags: el.creatorTags.value,
    note: el.creatorNote.value,
  });
  el.creatorNote.value = '';
  el.creatorTags.value = '';
});

el.creatorNotesList.addEventListener('click', (event) => {
  const item = event.target.closest('.library-item');
  if (!item) return;
  const author = item.dataset.author;
  if (event.target.closest('[data-creator-open]')) api.cmd('creatorNoteOpen', author);
  else if (event.target.closest('[data-creator-remove]')) api.cmd('creatorNoteRemove', author);
});

el.themeModeSelect.addEventListener('change', () => {
  api.cmd('themeMode', el.themeModeSelect.value);
});

el.themePaletteGrid?.addEventListener('click', (event) => {
  const swatch = event.target.closest('[data-theme-palette]');
  if (swatch) api.cmd('themePalette', swatch.dataset.themePalette);
});

el.themePaletteGrid?.addEventListener('keydown', (event) => {
  const radios = [...el.themePaletteGrid.querySelectorAll('[data-theme-palette]')];
  if (!radios.length) return;
  const cur = Math.max(0, radios.indexOf(document.activeElement));
  const isRtl = document.documentElement.dir === 'rtl';
  let next = cur;
  if (event.key === 'ArrowRight') next += isRtl ? -1 : 1;
  else if (event.key === 'ArrowLeft') next += isRtl ? 1 : -1;
  else if (event.key === 'ArrowDown') next += 1;
  else if (event.key === 'ArrowUp') next -= 1;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = radios.length - 1;
  else return;
  event.preventDefault();
  const idx = (next + radios.length) % radios.length;
  const target = radios[idx];
  if (!target) return;
  radios.forEach((btn, i) => {
    btn.tabIndex = i === idx ? 0 : -1;
  });
  target.focus();
  api.cmd('themePalette', target.dataset.themePalette);
});

el.themeCustomTrigger?.addEventListener('click', () => {
  api.cmd('themePalette', 'custom');
});

el.btnOpenComponentsCat?.addEventListener('click', () => {
  openPanelCategory('components');
  window.octoUiCustom?.setTab?.('element');
});

el.btnOpenTopbarSettings?.addEventListener('click', () => {
  openPanelCategory('components');
  window.octoUiCustom?.setTab?.('topbar');
  const sel = document.getElementById('topbarBtnAction');
  if (window.octoFocusSelect) window.octoFocusSelect(sel);
  else sel?.focus();
});

let activeThemeColorRole = 'primary';

const CUSTOM_ACCENT_SWATCHES = [
  '#8c84a9',
  '#e91e63',
  '#ff5722',
  '#ffb300',
  '#4caf50',
  '#00bfa5',
  '#00b0ff',
  '#3f51b5',
  '#9c27b0',
  '#78909c',
];

function currentCustomThemeDraft() {
  const saved = state.themeCustom || {};
  return {
    primary: saved.primary || '#8c84a9',
    secondary: saved.secondary || '',
    tertiary: saved.tertiary || '',
    surface: saved.surface || '',
    text: saved.text || '',
  };
}

function pushCustomThemePatch(fieldKey, val) {
  const next = { ...currentCustomThemeDraft(), [fieldKey]: val };
  state.themeCustom = next;
  state.themePalette = 'custom';
  api.cmd('themeCustom', next);
}

function syncCustomThemePaintControls(isDark) {
  const helpers = window.octoUiCustom?.colorHelpers;
  if (!helpers) return;
  const custom = currentCustomThemeDraft();
  const fallbacks = {
    primary: '#8c84a9',
    secondary: custom.primary,
    tertiary: custom.primary,
    surface: isDark ? '#191624' : '#f6f1f8',
    text: isDark ? '#ddd2e0' : '#282338',
  };
  if (el.themeCustomRoleTabs) {
    for (const tab of el.themeCustomRoleTabs.children) {
      const active = tab.dataset.colorRole === activeThemeColorRole;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
  }
  const activeHex = custom[activeThemeColorRole] || fallbacks[activeThemeColorRole] || '#8c84a9';
  const hsl = helpers.hexToHsl(activeHex);
  if (el.themeCustomHue && document.activeElement !== el.themeCustomHue) {
    el.themeCustomHue.value = String(hsl.h);
  }
  if (el.themeCustomSat && document.activeElement !== el.themeCustomSat) {
    el.themeCustomSat.value = String(hsl.s);
  }
  if (el.themeCustomLight && document.activeElement !== el.themeCustomLight) {
    el.themeCustomLight.value = String(hsl.l);
  }
  if (el.themeCustomHueVal) el.themeCustomHueVal.textContent = `${hsl.h}°`;
  if (el.themeCustomSatVal) el.themeCustomSatVal.textContent = `${hsl.s} %`;
  if (el.themeCustomLightVal) el.themeCustomLightVal.textContent = `${hsl.l} %`;
  helpers.paintHslSliders(el.themeCustomHue, el.themeCustomSat, el.themeCustomLight, hsl);

  if (el.themeCustomSwatches) {
    if (el.themeCustomSwatches.dataset.swatchSig !== activeHex) {
      el.themeCustomSwatches.dataset.swatchSig = activeHex;
      el.themeCustomSwatches.replaceChildren(
        ...CUSTOM_ACCENT_SWATCHES.map((hex) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `color-swatch-dot${hex === activeHex ? ' is-selected' : ''}`;
          btn.dataset.themeSwatchHex = hex;
          btn.title = hex;
          btn.setAttribute('aria-label', hex);
          btn.style.backgroundColor = hex;
          return btn;
        }),
      );
    }
  }
}

el.themeCustomRoleTabs?.addEventListener('click', (event) => {
  const tab = event.target.closest('[data-color-role]');
  if (!tab) return;
  activeThemeColorRole = tab.dataset.colorRole;
  syncCustomThemePaintControls(state.themeDark !== false);
});

el.themeCustomRoleTabs?.addEventListener('keydown', (event) => {
  const tabs = [...el.themeCustomRoleTabs.querySelectorAll('[data-color-role]')];
  if (!tabs.length) return;
  const cur = Math.max(0, tabs.indexOf(document.activeElement));
  const isRtl = document.documentElement.dir === 'rtl';
  let next = cur;
  if (event.key === 'ArrowRight') next += isRtl ? -1 : 1;
  else if (event.key === 'ArrowLeft') next += isRtl ? 1 : -1;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = tabs.length - 1;
  else return;
  event.preventDefault();
  const idx = (next + tabs.length) % tabs.length;
  const target = tabs[idx];
  if (!target) return;
  activeThemeColorRole = target.dataset.colorRole;
  syncCustomThemePaintControls(state.themeDark !== false);
  target.focus();
});

let themeHslTimer = null;
function handleThemeHslInput() {
  const helpers = window.octoUiCustom?.colorHelpers;
  if (!helpers) return;
  const hsl = {
    h: Number(el.themeCustomHue?.value) || 0,
    s: Number(el.themeCustomSat?.value) || 0,
    l: Number(el.themeCustomLight?.value) || 50,
  };
  helpers.paintHslSliders(el.themeCustomHue, el.themeCustomSat, el.themeCustomLight, hsl);
  if (el.themeCustomHueVal) el.themeCustomHueVal.textContent = `${hsl.h}°`;
  if (el.themeCustomSatVal) el.themeCustomSatVal.textContent = `${hsl.s} %`;
  if (el.themeCustomLightVal) el.themeCustomLightVal.textContent = `${hsl.l} %`;
  const hex = helpers.hslToHex(hsl.h, hsl.s, hsl.l);
  clearTimeout(themeHslTimer);
  themeHslTimer = setTimeout(() => pushCustomThemePatch(activeThemeColorRole, hex), 30);
}

let rainbowInputTimer = null;
function currentRainbowDraft() {
  const saved = state.themeRainbow || {};
  return {
    hueFrom: Number.isFinite(Number(saved.hueFrom)) ? Number(saved.hueFrom) : 0,
    hueTo: Number.isFinite(Number(saved.hueTo)) ? Number(saved.hueTo) : 360,
    speed: Number.isFinite(Number(saved.speed)) ? Number(saved.speed) : 1,
  };
}

function paintRainbowPreview(cfg) {
  const from = Math.round(Number(cfg.hueFrom) || 0);
  const to = Math.round(cfg.hueTo === undefined ? 360 : Number(cfg.hueTo));
  const speed = Math.min(4, Math.max(0.2, Number(cfg.speed) || 1));
  const isFull = Math.abs(to - from) >= 360;
  const span = isFull ? 360 : (((to - from) % 360) + 360) % 360;

  if (el.rainbowRangeBadge) {
    el.rainbowRangeBadge.textContent = `${from}° – ${to}° · ${speed.toFixed(1)}×`;
  }
  if (el.rainbowHueFromVal) el.rainbowHueFromVal.textContent = `${from}°`;
  if (el.rainbowHueToVal) el.rainbowHueToVal.textContent = `${to}°`;
  if (el.rainbowSpeedVal) el.rainbowSpeedVal.textContent = `${speed.toFixed(1)}×`;

  const paintHueSlider = (slider, hueVal) => {
    if (!slider) return;
    slider.style.setProperty('--slider-pct', `${((hueVal / 360) * 100).toFixed(2)}%`);
    slider.style.setProperty('--thumb-color', `hsl(${hueVal % 360} 90% 56%)`);
  };
  paintHueSlider(el.rainbowHueFrom, from);
  paintHueSlider(el.rainbowHueTo, to);
  if (el.rainbowSpeed) {
    const pct = ((speed - 0.2) / (4 - 0.2)) * 100;
    el.rainbowSpeed.style.setProperty(
      '--slider-pct',
      `${Math.min(100, Math.max(0, pct)).toFixed(2)}%`,
    );
  }

  if (el.rainbowGradientBar) {
    const stops = [];
    const count = isFull ? 6 : 4;
    for (let i = 0; i <= count; i += 1) {
      const h = (from + (span * i) / count) % 360;
      stops.push(`hsl(${h.toFixed(0)} 88% 58%)`);
    }
    el.rainbowGradientBar.style.background = `linear-gradient(90deg, ${stops.join(', ')})`;
  }

  if (el.rainbowPresets) {
    for (const btn of el.rainbowPresets.children) {
      const match = Number(btn.dataset.hueFrom) === from && Number(btn.dataset.hueTo) === to;
      btn.classList.toggle('is-active', match);
      btn.setAttribute('aria-pressed', String(match));
    }
  }
}

function handleRainbowSliderInput() {
  const next = {
    hueFrom: Math.round(Number(el.rainbowHueFrom?.value) || 0),
    hueTo: Math.round(Number(el.rainbowHueTo?.value ?? 360)),
    speed: Math.round((Number(el.rainbowSpeed?.value) || 1) * 10) / 10,
  };
  state.themeRainbow = next;
  paintRainbowPreview(next);
  clearTimeout(rainbowInputTimer);
  rainbowInputTimer = setTimeout(() => api.cmd('themeRainbow', next), 30);
}

el.rainbowHueFrom?.addEventListener('input', handleRainbowSliderInput);
el.rainbowHueTo?.addEventListener('input', handleRainbowSliderInput);
el.rainbowSpeed?.addEventListener('input', handleRainbowSliderInput);

el.rainbowPresets?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-rainbow-preset]');
  if (!btn) return;
  const next = {
    ...currentRainbowDraft(),
    hueFrom: Number(btn.dataset.hueFrom) || 0,
    hueTo: Number(btn.dataset.hueTo ?? 360),
  };
  state.themeRainbow = next;
  if (el.rainbowHueFrom) el.rainbowHueFrom.value = String(next.hueFrom);
  if (el.rainbowHueTo) el.rainbowHueTo.value = String(next.hueTo);
  paintRainbowPreview(next);
  api.cmd('themeRainbow', next);
});

el.themeCustomHue?.addEventListener('input', handleThemeHslInput);
el.themeCustomSat?.addEventListener('input', handleThemeHslInput);
el.themeCustomLight?.addEventListener('input', handleThemeHslInput);

el.themeCustomSwatches?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-theme-swatch-hex]');
  if (!btn) return;
  pushCustomThemePatch(activeThemeColorRole, btn.dataset.themeSwatchHex);
});

function bindCustomThemeColor(picker, hexInput, resetBtn, fieldKey, required = false) {
  let timer = null;
  const selectRole = () => {
    if (activeThemeColorRole !== fieldKey) {
      activeThemeColorRole = fieldKey;
      syncCustomThemePaintControls(state.themeDark !== false);
    }
  };
  picker?.addEventListener('focus', selectRole);
  picker?.addEventListener('input', () => {
    selectRole();
    const val = picker.value;
    if (hexInput) hexInput.value = val;
    clearTimeout(timer);
    timer = setTimeout(() => pushCustomThemePatch(fieldKey, val), 40);
  });
  hexInput?.addEventListener('focus', selectRole);
  hexInput?.addEventListener('change', () => {
    selectRole();
    const raw = hexInput.value.trim();
    if (!raw && !required) {
      pushCustomThemePatch(fieldKey, '');
      return;
    }
    const hex = window.octoUiCustom?.colorHelpers?.normalizeHex(raw) || '';
    if (hex) {
      hexInput.value = hex;
      if (picker) picker.value = hex;
      pushCustomThemePatch(fieldKey, hex);
    } else {
      hexInput.value = currentCustomThemeDraft()[fieldKey] || '';
    }
  });
  resetBtn?.addEventListener('click', () => {
    if (hexInput) hexInput.value = '';
    pushCustomThemePatch(fieldKey, '');
  });
}

bindCustomThemeColor(el.themeCustomPrimary, el.themeCustomPrimaryHex, null, 'primary', true);
bindCustomThemeColor(
  el.themeCustomSecondary,
  el.themeCustomSecondaryHex,
  el.themeCustomSecondaryReset,
  'secondary',
);
bindCustomThemeColor(
  el.themeCustomTertiary,
  el.themeCustomTertiaryHex,
  el.themeCustomTertiaryReset,
  'tertiary',
);
bindCustomThemeColor(
  el.themeCustomSurface,
  el.themeCustomSurfaceHex,
  el.themeCustomSurfaceReset,
  'surface',
);
bindCustomThemeColor(el.themeCustomText, el.themeCustomTextHex, el.themeCustomTextReset, 'text');

el.btnThemeCustomAuto?.addEventListener('click', () => {
  const next = {
    primary: currentCustomThemeDraft().primary || '#8c84a9',
    secondary: '',
    tertiary: '',
    surface: '',
    text: '',
  };
  state.themeCustom = next;
  state.themePalette = 'custom';
  api.cmd('themeCustom', next);
});

el.profileSelect.addEventListener('change', () => {
  api.cmd('profileSwitch', el.profileSelect.value);
});

el.btnProfileAdd.addEventListener('click', () => {
  api.cmd('profileCreate', el.profileNewName.value);
  el.profileNewName.value = '';
});

el.btnProfileDelete.addEventListener('click', () => {
  const active = state.profiles?.active;
  if (active && active !== 'default') api.cmd('profileDelete', active);
});

// Ширина чата: тянем полоску между чатом и лентой, двойной клик — сброс.
let chatDrag = null;

function isSideNavCompact() {
  return Boolean(state.sideNavCollapsed) || (window.innerWidth || 1280) < 1100;
}

function sideNavLeftOffset() {
  if (!el.sideNav || el.sideNav.hidden) return 0;
  return isSideNavCompact()
    ? Number(state.sideNavCollapsedWidth) || 72
    : Number(state.sideNavWidth) || 240;
}

function chatLeftOffset() {
  return sideNavLeftOffset();
}

function clampChatWidth(value) {
  const dockSpare = state.chat?.dock === false ? 0 : 320;
  const avail = Math.max(300, (window.innerWidth || 1280) - sideNavLeftOffset() - dockSpare);
  return Math.min(980, avail, Math.max(300, Math.round(Number(value) || 420)));
}

let pendingSideNavSearchFocus = false;

if (el.btnSideNavToggle) {
  el.btnSideNavToggle.addEventListener('click', () => api.cmd('sideNavToggle'));
}

if (el.sideNavList) {
  el.sideNavList.addEventListener('click', (event) => {
    const item = event.target.closest('[data-sidenav]');
    if (!item) return;
    const key = item.dataset.sidenav;
    const inTab =
      (event.ctrlKey || event.metaKey || event.shiftKey) &&
      key !== 'settings' &&
      key !== 'messages';
    api.cmd('sideNav', inTab ? { key, inTab: true } : key);
  });
  el.sideNavList.addEventListener('auxclick', (event) => {
    if (event.button !== 1) return;
    const item = event.target.closest('[data-sidenav]');
    if (!item) return;
    const key = item.dataset.sidenav;
    if (key === 'settings' || key === 'messages') return;
    event.preventDefault();
    api.cmd('sideNav', { key, inTab: true });
  });
}

if (el.sideNavFoot) {
  el.sideNavFoot.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-sidenav-quick]');
    if (!btn) return;
    api.cmd(btn.dataset.sidenavQuick);
  });
}

if (el.sideNavSearch) {
  el.sideNavSearch.addEventListener('input', () => {
    if (el.btnSideNavSearchClear) {
      el.btnSideNavSearchClear.hidden = !el.sideNavSearch.value;
    }
  });
  el.sideNavSearch.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const query = el.sideNavSearch.value.trim();
    if (!query) return;
    const inTab = event.shiftKey || event.ctrlKey || event.metaKey;
    api.cmd('sideNavSearch', inTab ? { query, inTab: true } : query);
  });
}

if (el.btnSideNavSearchClear) {
  el.btnSideNavSearchClear.addEventListener('click', () => {
    if (!el.sideNavSearch) return;
    el.sideNavSearch.value = '';
    el.btnSideNavSearchClear.hidden = true;
    el.sideNavSearch.focus();
  });
}

if (el.btnSideNavSearch) {
  el.btnSideNavSearch.addEventListener('click', () => {
    if (isSideNavCompact()) {
      if (state.sideNavCollapsed) {
        pendingSideNavSearchFocus = true;
        api.cmd('sideNavToggle');
      } else {
        api.cmd('palette');
      }
      return;
    }
    const query = el.sideNavSearch?.value.trim() || '';
    if (query) api.cmd('sideNavSearch', query);
    else el.sideNavSearch?.focus();
  });
}

el.chatResize.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  const width = clampChatWidth(state.chat?.width || 420);
  chatDrag = { startX: event.clientX, startWidth: width, width, timer: null };
  document.body.classList.add('is-resizing-chat');
  try {
    el.chatResize.setPointerCapture(event.pointerId);
  } catch {
    /* синтетическое событие без захвата */
  }
});

el.chatResize.addEventListener('dblclick', () => api.cmd('chatResize', 420));

el.chatResize.addEventListener('keydown', (event) => {
  const step = 24;
  const current = clampChatWidth(state.chat?.width || 420);
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    api.cmd('chatResize', clampChatWidth(current - step));
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    api.cmd('chatResize', clampChatWidth(current + step));
  } else if (event.key === 'Home') {
    event.preventDefault();
    api.cmd('chatResize', 420);
  }
});

window.addEventListener('pointermove', (event) => {
  if (!chatDrag) return;
  chatDrag.width = clampChatWidth(chatDrag.startWidth + (event.clientX - chatDrag.startX));
  el.chatResize.style.left = `${chatLeftOffset() + chatDrag.width}px`;
  clearTimeout(chatDrag.timer);
  chatDrag.timer = setTimeout(() => api.cmd('chatResize', chatDrag.width), 40);
});

const endChatDrag = () => {
  if (!chatDrag) return;
  clearTimeout(chatDrag.timer);
  api.cmd('chatResize', chatDrag.width);
  chatDrag = null;
  document.body.classList.remove('is-resizing-chat');
};

window.addEventListener('pointerup', endChatDrag);
window.addEventListener('pointercancel', endChatDrag);

// Редактор горячих клавиш: клик по строке — ждём сочетание.
let capturing = null;
let keymapSignature = '';
let keymapProfileSignature = '';

el.keymapProfile.addEventListener('change', () => api.cmd('keymapProfile', el.keymapProfile.value));

el.keymapRows.addEventListener('click', (event) => {
  const row = event.target.closest('[data-keymap]');
  if (!row) return;
  capturing = row.dataset.keymap;
  api.cmd('keymapCapturing', true);
  renderKeymap();
});

// Раскладка: на русской event.key кириллический, поэтому для нелатинских
// символов берём физический code. Латинскую букву оставляем по key — на
// AZERTY и Dvorak пользователь назначает символ, а не позицию клавиши.
const KEY_BY_CODE = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
};

function keyFromCode(code) {
  if (typeof code !== 'string' || !code) return '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  return KEY_BY_CODE[code] || '';
}

function shortcutFromEvent(event) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return null;
  const named = {
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ' ': 'Space',
    Spacebar: 'Space',
    Escape: 'Esc',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Tab: 'Tab',
    Enter: 'Enter',
  };
  let key = named[event.key];
  if (!key) key = /^[\x20-\x7e]$/.test(event.key) ? event.key : keyFromCode(event.code);
  if (key === '+') key = '=';
  if (key.length === 1) key = key.toUpperCase();
  if (!key || key.length > 10) return null;

  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  return [...parts, key].join('+');
}

// Пока ждём сочетание, перехватываем клавиши до остального интерфейса.
window.addEventListener(
  'keydown',
  (event) => {
    if (!capturing) return;
    event.preventDefault();
    event.stopPropagation();

    const id = capturing;
    if (event.key === 'Escape') {
      capturing = null;
      api.cmd('keymapCapturing', false);
      renderKeymap();
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      capturing = null;
      api.cmd('keymapCapturing', false);
      api.cmd('keymapSet', { id, keys: '' });
      return;
    }

    const keys = shortcutFromEvent(event);
    if (!keys) return;
    capturing = null;
    api.cmd('keymapCapturing', false);
    api.cmd('keymapSet', { id, keys });
  },
  true,
);

// Перемотка в PiP: пока тянем ползунок и сразу после перемотки не перебиваем
// его значением из main, иначе он прыгает назад до ответа страницы.
let pipSeeking = false;
let pipSeekHold = 0;

function pipSeekSeconds() {
  const duration = Number(state.pipDuration) || 0;
  return (Math.min(1000, Math.max(0, Number(el.pipSeek.value) || 0)) / 1000) * duration;
}

el.pipSeek.addEventListener('input', () => {
  pipSeeking = true;
  const fraction = Math.min(1, Math.max(0, (Number(el.pipSeek.value) || 0) / 1000));
  el.pipSeek.style.setProperty('--progress', `${(fraction * 100).toFixed(1)}%`);
  el.pipTime.textContent = `${formatTime(pipSeekSeconds())} / ${formatTime(
    Number(state.pipDuration) || 0,
  )}`;
});

const commitPipSeek = () => {
  if (!pipSeeking) return;
  pipSeeking = false;
  pipSeekHold = Date.now() + 500;
  api.cmd('pipSeek', pipSeekSeconds());
};

el.pipSeek.addEventListener('change', commitPipSeek);
el.pipSeek.addEventListener('pointerup', commitPipSeek);

// Язык: интерфейс перерисовывается сразу, язык сайта — после перезагрузки.
el.appLanguageSelect.addEventListener('change', () =>
  api.cmd('language', el.appLanguageSelect.value),
);
el.siteLanguageSelect.addEventListener('change', () =>
  api.cmd('siteLanguage', el.siteLanguageSelect.value),
);
el.updateChannelSelect?.addEventListener('change', () =>
  api.cmd('updateChannel', el.updateChannelSelect.value),
);

// Раздельные ползунки масштаба: интерфейса (после отпускания) и видео (сайта).
let uiScaleDragging = false;
let videoZoomDragging = false;
let videoZoomTimer = null;

el.uiScaleRange.addEventListener('pointerdown', () => {
  uiScaleDragging = true;
});
for (const ev of ['pointerup', 'pointercancel', 'blur']) {
  el.uiScaleRange.addEventListener(ev, () => {
    uiScaleDragging = false;
  });
}
el.uiScaleRange.addEventListener('input', () => {
  const percent = Math.min(175, Math.max(75, Math.round(Number(el.uiScaleRange.value) || 100)));
  paintRange(el.uiScaleRange, el.uiScaleValue, percent);
});
el.uiScaleRange.addEventListener('change', () => {
  uiScaleDragging = false;
  const percent = Math.min(175, Math.max(75, Math.round(Number(el.uiScaleRange.value) || 100)));
  paintRange(el.uiScaleRange, el.uiScaleValue, percent);
  api.cmd('uiScale', percent / 100);
});
el.uiScaleValue.addEventListener('click', () => {
  api.cmd('uiScale', 1);
});

el.videoZoomRange.addEventListener('pointerdown', () => {
  videoZoomDragging = true;
});
for (const ev of ['pointerup', 'pointercancel', 'blur']) {
  el.videoZoomRange.addEventListener(ev, () => {
    videoZoomDragging = false;
  });
}
el.videoZoomRange.addEventListener('input', () => {
  const percent = Math.min(300, Math.max(50, Math.round(Number(el.videoZoomRange.value) || 100)));
  paintRange(el.videoZoomRange, el.panelZoom, percent);
  clearTimeout(videoZoomTimer);
  videoZoomTimer = setTimeout(() => {
    videoZoomTimer = null;
    api.cmd('zoomSet', percent / 100);
  }, 60);
});
el.videoZoomRange.addEventListener('change', () => {
  videoZoomDragging = false;
  clearTimeout(videoZoomTimer);
  videoZoomTimer = null;
  const percent = Math.min(300, Math.max(50, Math.round(Number(el.videoZoomRange.value) || 100)));
  paintRange(el.videoZoomRange, el.panelZoom, percent);
  api.cmd('zoomSet', percent / 100);
});

let pendingFontPreset = '';

function applyCustomFontName() {
  const family = (el.uiFontNameInput.value || '').trim();
  if (!family) return;
  pendingFontPreset = '';
  api.cmd('uiFont', { preset: 'custom-name', family });
}

el.uiFontSelect.addEventListener('change', () => {
  const preset = el.uiFontSelect.value;
  if (preset === 'custom-name' || preset === 'custom-file') {
    pendingFontPreset = preset;
    renderUiFont();
    if (preset === 'custom-name') el.uiFontNameInput.focus();
    return;
  }
  pendingFontPreset = '';
  api.cmd('uiFont', { preset });
});

el.uiFontNameApply.addEventListener('click', applyCustomFontName);
el.uiFontNameInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  applyCustomFontName();
});

el.uiFontPickFile.addEventListener('click', () => {
  pendingFontPreset = '';
  api.cmd('uiFontPick');
});

// Регион: выбор страны применяется сразу, прокси — по кнопке или Enter.
el.regionSelect.addEventListener('change', () => api.cmd('region', el.regionSelect.value));
el.regionProxy.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  api.cmd('regionProxyApply', el.regionProxy.value.trim());
});
el.dnsPresetSelect?.addEventListener('change', () =>
  api.cmd('dnsPreset', el.dnsPresetSelect.value),
);
el.dnsCustomInput?.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  api.cmd('dnsCustomApply', el.dnsCustomInput.value.trim());
});
api.onPanelCategory((id) => {
  if (!id) return;
  openPanelCategory(id);
});

// Палитра команд.
el.paletteInput.addEventListener('input', () => {
  paletteIndex = 0;
  filterPalette();
});

el.palette.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const focusables = [...el.palette.querySelectorAll('button, input, [tabindex]')].filter(
    (node) => node.tabIndex >= 0 && node.offsetParent !== null,
  );
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

el.paletteInput.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    movePalette(1);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    movePalette(-1);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    activatePalette(paletteIndex, { inTab: event.shiftKey });
  }
});

el.paletteList.addEventListener('click', (event) => {
  const item = event.target.closest('[data-index]');
  if (item) activatePalette(Number(item.dataset.index), { inTab: event.shiftKey });
});

if (el.tabstripList) {
  el.tabstripList.addEventListener('click', (event) => {
    const closeBtn = event.target.closest('[data-tab-close]');
    if (closeBtn) {
      event.stopPropagation();
      api.cmd('tabClose', closeBtn.dataset.tabClose);
      return;
    }
    const tab = event.target.closest('[data-tab-id]');
    if (tab) api.cmd('tabSwitch', tab.dataset.tabId);
  });
  el.tabstripList.addEventListener('auxclick', (event) => {
    if (event.button !== 1) return;
    const tab = event.target.closest('[data-tab-id]');
    if (!tab || tab.dataset.tabId === 'feed') return;
    event.preventDefault();
    api.cmd('tabClose', tab.dataset.tabId);
  });
  el.tabstripList.addEventListener('keydown', (event) => {
    const tab = event.target.closest('[data-tab-id]');
    if (!tab) return;
    if (event.key === 'Enter' || event.key === ' ') {
      if (event.target.closest('[data-tab-close]')) return;
      event.preventDefault();
      api.cmd('tabSwitch', tab.dataset.tabId);
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const list = [...el.tabstripList.querySelectorAll('[data-tab-id]')];
      if (!list.length) return;
      const cur = Math.max(0, list.indexOf(tab));
      const step = event.key === 'ArrowRight' ? 1 : -1;
      const next = list[(cur + step + list.length) % list.length];
      if (next) {
        event.preventDefault();
        next.focus();
      }
    }
  });
}

if (el.btnTabCloseAll) {
  el.btnTabCloseAll.addEventListener('click', () => api.cmd('tabCloseAll'));
}

el.findInput.addEventListener('input', () => api.find('query', el.findInput.value));
el.findInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    api.find(event.shiftKey ? 'prev' : 'next');
  }
});

// Двойной клик по пустому месту полосы — развернуть/восстановить.
el.titlebar.addEventListener('dblclick', (event) => {
  if (event.target.closest('button')) return;
  api.cmd('maximize');
});

// Средняя кнопка мыши по «Назад» — как в браузерах, ничего не делает,
// поэтому просто гасим автоскролл-жесты внутри полосы.
el.titlebar.addEventListener('mousedown', (event) => {
  if (event.button === 1) event.preventDefault();
});

// --- Высота интерфейса ------------------------------------------------------

let lastChromeHeight = -1;

function syncChromeHeight() {
  const height = Math.round(el.chrome.getBoundingClientRect().height);
  if (height === lastChromeHeight) return;
  lastChromeHeight = height;
  // Панель функций начинается там же, где и контент сайта.
  document.documentElement.style.setProperty('--chrome-h', `${height}px`);
  // Панель поиска меняет высоту — main должен сдвинуть WebContentsView.
  api.setChromeHeight(height);
}

if ('ResizeObserver' in window) {
  new ResizeObserver(syncChromeHeight).observe(el.chrome);
}

// --- Отрисовка --------------------------------------------------------------

function prettyTitle(text) {
  const clean = (text || '')
    .replace(/\s*[|—–]\s*TikTok\s*$/i, '')
    .replace(/^TikTok\s*[-–—]\s*/i, '')
    .trim();
  if (!clean) return 'TikTok';
  return clean.length > 64 ? `${clean.slice(0, 63)}…` : clean;
}

function renderFind() {
  const find = state.find || { open: false, text: '', matches: 0, active: 0 };
  el.findbar.hidden = !find.open || state.pip;

  if (find.open) {
    if (!findWasOpen) {
      el.findInput.value = find.text || '';
      el.findInput.focus();
      el.findInput.select();
    }
    const text = el.findInput.value.trim();
    el.findCount.textContent =
      text === '' ? '' : find.matches > 0 ? `${find.active}/${find.matches}` : 'Нет совпадений';
    el.findCount.classList.toggle('is-empty', text !== '' && find.matches === 0);
  } else if (findWasOpen) {
    el.findInput.value = '';
    el.findInput.blur();
  }

  findWasOpen = Boolean(find.open);
}

const progressCtrl = window.octoProgress?.attachLinear(el.progress, {
  mode: 'indeterminate',
  active: false,
  strokeWidth: 2.5,
  amplitude: 1.5,
  wavelength: 22,
  showTrack: true,
  showDot: true,
});
const downloadCtrl = window.octoProgress?.attachLinear(el.download, {
  mode: 'determinate',
  value: 0,
  active: false,
  strokeWidth: 2.5,
  amplitude: 1.5,
  wavelength: 22,
  showTrack: true,
  showDot: true,
});
const loadingRingCtrl = window.octoProgress?.attachCircular(
  el.loadingScreen?.querySelector('.loading-ring'),
  { strokeWidth: 4.5 },
);

function renderDownload() {
  const download = state.download;
  el.download.hidden = !download;
  document.body.classList.toggle('is-downloading', Boolean(download));
  if (!download) {
    downloadCtrl?.set({ active: false, value: 0 });
    return;
  }

  const percent = Math.max(0, Math.min(100, Number(download.percent) || 0));
  el.downloadFill.style.width = `${percent}%`;
  downloadCtrl?.set({
    mode: download.totalBytes > 0 ? 'determinate' : 'indeterminate',
    value: percent / 100,
    active: true,
  });
  el.download.title = `${download.name} — ${percent}%`;
}

function renderUnread() {
  const count = Number(state.unread) || 0;
  const label = count > 99 ? '99+' : String(count);
  el.unread.hidden = count <= 0;
  el.unread.textContent = label;
  el.unread.title = `Непрочитанных: ${count}`;
  el.pill.title = count > 0 ? `${count} непрочитанных` : '';
  if (el.sideNavUnread) {
    el.sideNavUnread.hidden = count <= 0;
    el.sideNavUnread.textContent = label;
  }
}

function setSwitch(row, value) {
  row.setAttribute('aria-checked', String(Boolean(value)));
}

function paintVolume(percent) {
  const value = Math.min(200, Math.max(0, Math.round(Number(percent) || 0)));
  // Ползунок идёт до 200 %, заливка трека — в долях от всей шкалы.
  el.volumeRange.style.setProperty('--volume', `${value / 2}%`);
  el.volumeValue.textContent = `${value} %`;
}

function paintBarVolume(percent) {
  const value = Math.min(200, Math.max(0, Math.round(Number(percent) || 0)));
  el.barVolume.style.setProperty('--volume', `${value / 2}%`);
  el.barVolumeValue.textContent = `${value} %`;
}

/** Заливка ползунка для произвольного диапазона (яркость, контраст и т. п.). */
function paintRange(range, valueNode, value) {
  const min = Number(range.min) || 0;
  const max = Number(range.max) || 100;
  const number = Math.min(max, Math.max(min, Math.round(Number(value) || 0)));
  range.style.setProperty('--volume', `${((number - min) / (max - min)) * 100}%`);
  valueNode.textContent = `${number} %`;
}

let cosmeticsSignature = '';
let regionSignature = '';
let dnsPresetSignature = '';
let pluginsSignature = '';

function renderPlugins(summary) {
  const plugins = summary || state.plugins || {};
  const items = Array.isArray(plugins.items) ? plugins.items : [];
  const updateCount = Number(plugins.updateCount) || 0;

  el.panelPluginsEmpty.hidden = items.length > 0;
  el.panelPluginsCount.textContent = items.length
    ? updateCount > 0
      ? `Плагинов: ${items.length} · обновлений: ${updateCount}`
      : `Плагинов: ${items.length}`
    : '';

  const signature = items
    .map(
      (item) =>
        `${item.id}:${item.version}:${item.enabled}:${item.update}:${item.dev}:${item.error}`,
    )
    .concat(
      (Array.isArray(plugins.rows) ? plugins.rows : []).map(
        (row) => `row:${row.id}:${row.label}:${row.badge || ''}:${row.pluginName}`,
      ),
    )
    .join('|');
  if (signature === pluginsSignature) return;
  pluginsSignature = signature;
  el.panelPlugins.replaceChildren();
  el.panelPluginActions.replaceChildren();

  for (const item of items) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `panel-row panel-row-plugin${item.error ? ' is-error' : ''}`;
    row.dataset.pluginToggle = item.id;
    row.setAttribute('role', 'switch');
    row.setAttribute('aria-checked', String(Boolean(item.enabled)));
    row.title = item.error || `${item.name} ${item.version || ''}`.trim();

    const label = document.createElement('span');
    label.className = 'panel-row-label';
    label.dataset.i18nSkip = '1';
    label.textContent = item.name;
    row.append(label);

    const badge = document.createElement('span');
    badge.className = 'panel-row-badge';
    if (item.error) {
      badge.textContent = 'ошибка';
      badge.classList.add('is-error');
    } else if (item.dev) {
      badge.textContent = 'dev';
    } else if (item.update) {
      badge.textContent = 'обновление';
      badge.classList.add('is-update');
    } else {
      badge.textContent = item.version || '';
    }
    row.append(badge);

    const toggle = document.createElement('span');
    toggle.className = 'switch';
    toggle.setAttribute('aria-hidden', 'true');
    row.append(toggle);

    el.panelPlugins.append(row);
  }

  for (const command of Array.isArray(plugins.rows) ? plugins.rows : []) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'panel-row panel-row-plugin';
    row.dataset.cmd = command.id;
    row.title = command.description || '';

    const label = document.createElement('span');
    label.className = 'panel-row-label';
    label.dataset.i18nSkip = '1';
    label.textContent = command.label;
    row.append(label);

    const badge = document.createElement('span');
    badge.className = 'panel-row-badge';
    badge.dataset.i18nSkip = '1';
    badge.textContent = command.badge
      ? `${command.badge} · ${command.pluginName}`
      : command.pluginName;
    row.append(badge);

    el.panelPluginActions.append(row);
  }
  decorateActionRows(el.panelPluginActions);
}

let stickersSignature = '';
let activeStickerTab = 'all';
let stickerSearchQuery = '';

function filterStickerItems(items) {
  let list = items;
  if (activeStickerTab === 'recent') {
    list = items
      .filter((item) => Number(item.usedAt) > 0)
      .sort((a, b) => (b.usedAt || 0) - (a.usedAt || 0))
      .slice(0, 24);
  } else if (activeStickerTab === 'favorites') {
    list = items.filter((item) => Boolean(item.favorite));
  } else if (activeStickerTab.startsWith('pack:')) {
    const packName = activeStickerTab.slice(5);
    list = items.filter((item) => item.pack === packName);
  }
  if (!stickerSearchQuery) return list;
  return list.filter((item) => {
    const name = String(item.name || '').toLowerCase();
    const pack = String(item.pack || '').toLowerCase();
    return name.includes(stickerSearchQuery) || pack.includes(stickerSearchQuery);
  });
}

function renderStickerTabs(packs) {
  const container = el.stickerPopoverTabs;
  if (!container) return;
  const defs = [
    { id: 'all', label: tr('Все'), custom: false },
    { id: 'recent', label: tr('Недавние'), custom: false },
    { id: 'favorites', label: tr('Избранные'), custom: false },
    ...packs.map((name) => ({ id: `pack:${name}`, label: name, custom: true })),
  ];
  container.replaceChildren();
  for (const def of defs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sticker-tab';
    btn.dataset.stickerTab = def.id;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(activeStickerTab === def.id));
    if (def.custom) btn.setAttribute('data-i18n-skip', '');
    btn.textContent = def.label;
    container.append(btn);
  }
}

function buildStickerIcon(kind, filled = false) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  if (kind === 'star') {
    p.setAttribute(
      'd',
      'M8 1.9l1.85 3.75 4.15.6-3 2.92.71 4.13L8 11.35 4.29 13.3 5 9.17l-3-2.92 4.15-.6z',
    );
    p.setAttribute('fill', filled ? 'currentColor' : 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '1.4');
    p.setAttribute('stroke-linejoin', 'round');
  } else {
    p.setAttribute('d', 'M4.5 4.5l7 7M11.5 4.5l-7 7');
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '1.7');
    p.setAttribute('stroke-linecap', 'round');
  }
  svg.appendChild(p);
  return svg;
}

function renderStickerPicker(summary) {
  const items = Array.isArray(summary?.items) ? summary.items : [];
  const packs = Array.isArray(summary?.packs) ? summary.packs : [];

  if (activeStickerTab.startsWith('pack:') && !packs.includes(activeStickerTab.slice(5))) {
    activeStickerTab = 'all';
  }
  if (el.stickerPopoverToolbar) {
    el.stickerPopoverToolbar.hidden = items.length === 0;
  }
  if (el.stickerPopoverSearch) {
    const showSearch = items.length >= 6;
    el.stickerPopoverSearch.hidden = !showSearch;
    if (!showSearch && stickerSearchQuery) {
      stickerSearchQuery = '';
      el.stickerPopoverSearch.value = '';
    }
  }

  const visibleItems = filterStickerItems(items);
  el.stickerPopoverCount.textContent = items.length ? String(items.length) : '';
  el.stickerPopoverEmpty.hidden = visibleItems.length > 0;
  el.stickerPopoverEmpty.classList.toggle('sticker-empty--filtered', items.length > 0);

  const signature = [
    state.language || 'ru',
    activeStickerTab,
    stickerSearchQuery,
    packs.join(','),
    visibleItems
      .map((item) => `${item.id}:${item.favorite ? 1 : 0}:${item.usedAt || 0}:${item.pack || ''}`)
      .join('|'),
  ].join('::');
  if (signature === stickersSignature) return;
  stickersSignature = signature;

  renderStickerTabs(packs);
  el.stickerPopoverGrid.replaceChildren();

  const favAddLabel = tr('Добавить в избранное');
  const favRemoveLabel = tr('Убрать из избранного');
  const removeLabel = tr('Удалить');
  const sendTpl = tr('Отправить «{0}»');

  for (const item of visibleItems) {
    const tile = document.createElement('div');
    tile.className = 'sticker-tile';

    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'sticker-send';
    send.dataset.stickerSend = item.id;
    const sendTitle = sendTpl.replace('{0}', item.name);
    send.title = sendTitle;
    send.setAttribute('aria-label', sendTitle);

    const image = document.createElement('img');
    image.src = `octo-sticker://thumb/${encodeURIComponent(item.id)}`;
    image.alt = item.name;
    image.draggable = false;
    image.loading = 'lazy';
    image.addEventListener('error', () => {
      image.remove();
      const fallback = document.createElement('span');
      fallback.className = 'sticker-fallback';
      fallback.textContent = (item.name || '?').slice(0, 1).toUpperCase();
      send.append(fallback);
    });
    send.append(image);

    const fav = document.createElement('button');
    fav.type = 'button';
    fav.className = 'sticker-fav';
    fav.dataset.stickerFav = item.id;
    fav.setAttribute('aria-pressed', String(Boolean(item.favorite)));
    const favLabel = item.favorite ? favRemoveLabel : favAddLabel;
    fav.title = favLabel;
    fav.setAttribute('aria-label', favLabel);
    fav.appendChild(buildStickerIcon('star', Boolean(item.favorite)));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'sticker-remove';
    remove.dataset.stickerRemove = item.id;
    remove.title = removeLabel;
    remove.setAttribute('aria-label', removeLabel);
    remove.appendChild(buildStickerIcon('close'));

    tile.append(send, fav, remove);
    el.stickerPopoverGrid.append(tile);
  }
}

let activePluginsSignature = '';
let pluginToolbarSignature = '';
let pluginStatusWidgetSignature = '';

function renderPluginStatusWidgets(summary) {
  const container = el.pluginStatusWidgets;
  if (!container) return;
  const plugins = summary || state.plugins || {};
  const list =
    state.safeMode === true
      ? []
      : Array.isArray(plugins.statusWidgets)
        ? plugins.statusWidgets
        : [];
  const sig = list
    .map(
      (w) =>
        `${w.id}:${w.text}:${w.tooltip}:${w.iconType}:${w.iconValue}:${w.tone}:${w.progress ?? ''}`,
    )
    .join('|');
  if (sig === pluginStatusWidgetSignature) return;
  pluginStatusWidgetSignature = sig;
  container.replaceChildren();
  container.classList.toggle('is-group-empty', list.length === 0);

  for (const w of list) {
    const pill = document.createElement('button');
    pill.type = 'button';
    const toneClass =
      w.tone === 'accent' || w.tone === 'success' || w.tone === 'warning' || w.tone === 'error'
        ? ` is-${w.tone}`
        : '';
    pill.className = `plugin-status-pill${toneClass}`;
    pill.dataset.pluginStatusWidget = w.id;
    pill.title = w.tooltip || w.text || '';
    pill.setAttribute('aria-label', w.tooltip || w.text || '');
    pill.setAttribute('data-i18n-skip', '');

    if (w.iconType === 'preset' && window.octoUiCore?.buildSvgIcon) {
      const iconWrap = document.createElement('span');
      iconWrap.className = 'plugin-status-icon';
      const svg = window.octoUiCore.buildSvgIcon(w.iconValue || 'sparkle');
      if (svg) iconWrap.append(svg);
      pill.append(iconWrap);
    } else if (w.iconValue) {
      const iconWrap = document.createElement('span');
      iconWrap.className = 'plugin-status-icon';
      iconWrap.setAttribute('data-i18n-skip', '');
      iconWrap.textContent = w.iconValue;
      pill.append(iconWrap);
    }

    const textEl = document.createElement('span');
    textEl.className = 'plugin-status-text';
    textEl.setAttribute('data-i18n-skip', '');
    textEl.textContent = w.text || '';
    pill.append(textEl);

    if (typeof w.progress === 'number' && Number.isFinite(w.progress)) {
      const bar = document.createElement('span');
      bar.className = 'plugin-status-progress';
      bar.style.width = `${Math.max(0, Math.min(100, w.progress))}%`;
      pill.append(bar);
    }

    pill.addEventListener('click', (event) => {
      event.stopPropagation();
      api.cmd(w.id);
    });

    container.append(pill);
  }
}

function renderPluginToolbar(summary) {
  const container = el.pluginToolsGroup;
  if (!container) return;
  const plugins = summary || state.plugins || {};
  const list =
    state.safeMode === true
      ? []
      : Array.isArray(plugins.toolbarButtons)
        ? plugins.toolbarButtons
        : [];
  const sig = list
    .map(
      (btn) =>
        `${btn.id}:${btn.title}:${btn.iconType}:${btn.iconValue}:${btn.badge}:${btn.active ? 1 : 0}`,
    )
    .join('|');
  if (sig === pluginToolbarSignature) return;
  pluginToolbarSignature = sig;
  container.replaceChildren();
  container.classList.toggle('is-group-empty', list.length === 0);

  for (const btn of list) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `icon-btn plugin-tool-btn${btn.active ? ' is-on' : ''}`;
    button.dataset.pluginToolbarBtn = btn.id;
    button.title = btn.title;
    button.setAttribute('aria-label', btn.title);
    button.setAttribute('aria-pressed', String(Boolean(btn.active)));
    button.setAttribute('data-i18n-skip', '');

    if (btn.iconType === 'preset' && window.octoUiCore?.buildSvgIcon) {
      const svg = window.octoUiCore.buildSvgIcon(btn.iconValue || 'puzzle');
      if (svg) button.append(svg);
    } else if (btn.iconType === 'data' && btn.iconValue) {
      const img = document.createElement('img');
      img.className = 'plugin-tool-icon-img';
      img.src = btn.iconValue;
      img.alt = '';
      img.draggable = false;
      button.append(img);
    } else {
      const span = document.createElement('span');
      span.className = 'plugin-tool-icon-text';
      span.setAttribute('aria-hidden', 'true');
      span.setAttribute('data-i18n-skip', '');
      span.textContent = btn.iconValue || '•';
      button.append(span);
    }

    if (btn.badge) {
      const badge = document.createElement('span');
      badge.className = 'plugin-tool-badge';
      badge.setAttribute('data-i18n-skip', '');
      badge.textContent = btn.badge;
      button.append(badge);
    }

    button.addEventListener('click', (event) => {
      event.stopPropagation();
      api.cmd(btn.id);
    });

    container.append(button);
  }
}

/**
 * Быстрая боковая панель плагинов справа под кнопкой в шапке:
 * показывает установленные плагины (сначала включённые), их переключатели,
 * быстрые действия и единый баннер безопасного режима.
 */
function renderActivePlugins(summary) {
  const plugins = summary || state.plugins || {};
  const safeMode = state.safeMode === true;
  const rawItems = Array.isArray(plugins.items) ? plugins.items : [];
  const items = [
    ...rawItems.filter((item) => item.enabled),
    ...rawItems.filter((item) => !item.enabled),
  ];
  const enabledCount = rawItems.filter((item) => item.enabled).length;
  const rows = Array.isArray(plugins.rows) ? plugins.rows : [];
  const commands = Array.isArray(plugins.commands) ? plugins.commands : [];

  el.pluginsPopoverCount.textContent = enabledCount ? String(enabledCount) : '';
  el.pluginsPopoverEmpty.hidden = items.length > 0;

  const signature = `${safeMode ? 'safe' : 'ok'}#${items
    .map(
      (item) =>
        `${item.id}:${item.enabled ? 1 : 0}:${item.dev ? 1 : 0}:${item.version}:${item.error}:${item.icon ? item.icon.length : 0}`,
    )
    .join('|')}#${rows.map((row) => `${row.id}:${row.label}:${row.pluginId}`).join('|')}#${commands
    .map((command) => `${command.id}:${command.title}:${command.pluginId}`)
    .join('|')}`;
  if (signature === activePluginsSignature) return;
  activePluginsSignature = signature;
  el.pluginsPopoverList.replaceChildren();

  if (safeMode && items.length > 0) {
    const banner = document.createElement('div');
    banner.className = 'plugins-safe-banner';
    const text = document.createElement('p');
    text.className = 'plugins-safe-text';
    text.textContent = 'Безопасный режим: плагины и свой код отключены';
    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'plugins-safe-btn';
    exitBtn.dataset.safeModeExit = '1';
    exitBtn.textContent = 'Выйти из безопасного режима';
    banner.append(text, exitBtn);
    el.pluginsPopoverList.append(banner);
  }

  for (const item of items) {
    const card = document.createElement('section');
    card.className = `active-plugin${item.enabled ? '' : ' is-disabled'}`;

    const head = document.createElement('header');
    head.className = 'active-plugin-head';

    const icon = document.createElement('div');
    icon.className = 'active-plugin-icon';
    if (typeof item.icon === 'string' && item.icon.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.src = item.icon;
      img.alt = '';
      icon.append(img);
    } else {
      const label = String(item.name || item.id || '?').trim();
      icon.textContent = label.slice(0, 1) || '?';
      icon.dataset.i18nSkip = '1';
    }
    head.append(icon);

    const meta = document.createElement('div');
    meta.className = 'active-plugin-meta';

    const name = document.createElement('span');
    name.className = 'active-plugin-name';
    name.textContent = item.name;
    name.dataset.i18nSkip = '1';
    meta.append(name);

    const sub = document.createElement('div');
    sub.className = 'active-plugin-sub';
    if (item.error) {
      const errBadge = document.createElement('span');
      errBadge.className = 'active-plugin-badge is-error';
      errBadge.textContent = 'ошибка';
      sub.append(errBadge);
    } else if (item.dev) {
      const devBadge = document.createElement('span');
      devBadge.className = 'active-plugin-badge';
      devBadge.textContent = 'dev';
      devBadge.dataset.i18nSkip = '1';
      sub.append(devBadge);
    } else if (item.version) {
      const ver = document.createElement('span');
      ver.className = 'active-plugin-ver';
      ver.textContent = `v${item.version}`;
      ver.dataset.i18nSkip = '1';
      sub.append(ver);
    }
    meta.append(sub);
    head.append(meta);

    const toggle = document.createElement('span');
    toggle.className = 'switch switch--sm';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('tabindex', '0');
    toggle.setAttribute('aria-checked', String(item.enabled === true));
    toggle.setAttribute('aria-label', `Включить или выключить «${item.name}»`);
    toggle.dataset.quickPluginToggle = item.id;
    head.append(toggle);

    card.append(head);

    const actions =
      item.enabled && !safeMode
        ? [
            ...rows
              .filter((row) => row.pluginId === item.id)
              .map((row) => ({ id: row.id, label: row.label, description: row.description })),
            ...commands
              .filter((command) => command.pluginId === item.id)
              .map((command) => ({
                id: command.id,
                label: command.title,
                description: command.description,
              })),
          ]
        : [];

    if (actions.length > 0) {
      const actionList = document.createElement('div');
      actionList.className = 'active-plugin-actions';
      for (const action of actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'active-plugin-action';
        button.dataset.pluginAction = action.id;
        button.dataset.i18nSkip = '1';
        if (action.description) button.title = action.description;
        button.textContent = action.label;
        actionList.append(button);
      }
      card.append(actionList);
    }

    el.pluginsPopoverList.append(card);
  }
}

function renderCosmetics(list) {
  const items = Array.isArray(list) ? list : [];
  const signature = items
    .map((item) => `${item.id}:${item.experimental ? '1' : '0'}:${item.hint || ''}`)
    .join('|');

  if (signature !== cosmeticsSignature) {
    cosmeticsSignature = signature;
    el.panelCosmetics.replaceChildren();
    if (el.panelExperimental) el.panelExperimental.replaceChildren();

    for (const item of items) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'panel-row';
      row.dataset.cosmetic = item.id;
      row.setAttribute('role', 'switch');
      row.setAttribute('aria-checked', 'false');

      const label = document.createElement('span');
      label.className = 'panel-row-label';
      label.textContent = item.label;

      const toggle = document.createElement('span');
      toggle.className = 'switch';
      toggle.setAttribute('aria-hidden', 'true');

      if (item.hint) {
        row.classList.add('panel-row--hinted');
        const sub = document.createElement('span');
        sub.className = 'panel-row-sub';
        sub.textContent = item.hint;
        row.append(label, toggle, sub);
      } else {
        row.append(label, toggle);
      }
      const target =
        item.experimental && el.panelExperimental ? el.panelExperimental : el.panelCosmetics;
      target.append(row);
    }
  }

  for (const item of items) {
    const container =
      item.experimental && el.panelExperimental ? el.panelExperimental : el.panelCosmetics;
    const row = [...container.children].find((node) => node.dataset.cosmetic === item.id);
    if (row) row.setAttribute('aria-checked', String(Boolean(item.enabled)));
  }
}

let rainbowPresetsBuilt = false;

function renderRainbowSettings() {
  if (!el.rainbowSettingsBox) return;
  const rainbowRule = Array.isArray(state.cosmetics)
    ? state.cosmetics.find((item) => item.id === 'rainbow-theme')
    : null;
  const enabled = Boolean(rainbowRule && rainbowRule.enabled);
  el.rainbowSettingsBox.hidden = !enabled;

  if (!rainbowPresetsBuilt && el.rainbowPresets) {
    rainbowPresetsBuilt = true;
    const presets = Array.isArray(api.rainbowPresets) ? api.rainbowPresets : [];
    el.rainbowPresets.replaceChildren(
      ...presets.map((preset) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rainbow-preset-chip';
        btn.dataset.rainbowPreset = preset.id;
        btn.dataset.hueFrom = String(preset.hueFrom);
        btn.dataset.hueTo = String(preset.hueTo);
        btn.setAttribute('aria-pressed', 'false');
        btn.textContent = preset.label;
        return btn;
      }),
    );
  }

  const cfg = currentRainbowDraft();
  if (el.rainbowHueFrom && document.activeElement !== el.rainbowHueFrom) {
    el.rainbowHueFrom.value = String(cfg.hueFrom);
  }
  if (el.rainbowHueTo && document.activeElement !== el.rainbowHueTo) {
    el.rainbowHueTo.value = String(cfg.hueTo);
  }
  if (el.rainbowSpeed && document.activeElement !== el.rainbowSpeed) {
    el.rainbowSpeed.value = String(cfg.speed);
  }
  paintRainbowPreview(cfg);
}

const AGENT_MOOD_SPRITES = {
  normal: 'assets/octi-normal.png',
  writing: 'assets/octi-writing.png',
  error: 'assets/octi-error.png',
};

let agentProviderSig = '';
let agentModelsSig = '';
let agentQuickModelsSig = '';
let agentThreadsSig = '';
let agentMemoriesSig = '';
let agentMessagesSig = '';
let agentLastMoodSprite = '';
let agentStreamCache = { threadId: '', messageId: '', text: '' };

function agentSpriteFor(mood) {
  return AGENT_MOOD_SPRITES[mood] || AGENT_MOOD_SPRITES.normal;
}

function formatAgentTelemetry(msg) {
  const parts = [];
  if (msg.durationMs > 0) {
    const secs = msg.durationMs / 1000;
    const fmt = secs < 0.1 ? '<0.1' : secs < 10 ? secs.toFixed(1) : String(Math.round(secs));
    parts.push(`${fmt} ${tr('с')}`);
  }
  const tokens = Number(msg.usage?.totalTokens || 0);
  if (tokens > 0) {
    parts.push(`${tokens} ${tr('ток.')}`);
  }
  return parts.join(' · ');
}

api.aiAgent?.onStream?.((ev) => {
  if (!ev || !ev.messageId) return;
  agentStreamCache = ev.streaming
    ? {
        threadId: ev.threadId || '',
        messageId: ev.messageId,
        text: ev.text || '',
      }
    : { threadId: '', messageId: '', text: '' };
  if (
    state.aiAgent?.activeThreadId &&
    ev.threadId &&
    ev.threadId !== state.aiAgent.activeThreadId
  ) {
    return;
  }
  let msgEl = null;
  if (el.agentMessages) {
    for (const child of el.agentMessages.children) {
      if (child.dataset?.agentMsgId === ev.messageId) {
        msgEl = child;
        break;
      }
    }
  }
  const bubble = msgEl?.querySelector('.agent-msg-bubble');
  if (!bubble) return;
  const body = el.agentBody;
  const nearBottom = body ? body.scrollHeight - body.scrollTop - body.clientHeight < 72 : false;
  if (ev.text) {
    bubble.dataset.i18nSkip = '1';
    renderAgentMarkdown(bubble, ev.text);
  } else {
    bubble.textContent = tr('Думает…');
  }
  if (body && nearBottom) {
    body.scrollTop = body.scrollHeight;
  }
});

function buildAgentConfirmCard(card, busy = false) {
  const box = document.createElement('div');
  box.className = 'agent-confirm-card';

  const title = document.createElement('div');
  title.className = 'agent-confirm-title';
  title.textContent = card.title || 'Подтвердите действие';
  box.append(title);

  if (card.summary) {
    const sum = document.createElement('div');
    sum.className = 'agent-confirm-summary';
    sum.dataset.i18nSkip = '1';
    sum.textContent = card.summary;
    box.append(sum);
  }

  if (card.detail) {
    const det = document.createElement('div');
    det.className = 'agent-confirm-detail';
    det.dataset.i18nSkip = '1';
    det.textContent = card.detail;
    box.append(det);
  }

  if (Array.isArray(card.permissions) && card.permissions.length) {
    const perms = document.createElement('div');
    perms.className = 'agent-confirm-perms';
    for (const perm of card.permissions) {
      const chip = document.createElement('span');
      chip.className = 'agent-confirm-perm';
      chip.dataset.i18nSkip = '1';
      chip.textContent = perm.label || perm.id || String(perm);
      perms.append(chip);
    }
    box.append(perms);
  }

  if (Array.isArray(card.files) && card.files.length) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'agent-confirm-code-toggle';
    toggle.dataset.agentToggleCode = '1';
    toggle.textContent = 'Показать код плагина';

    const pre = document.createElement('pre');
    pre.className = 'agent-confirm-code';
    pre.dataset.i18nSkip = '1';
    pre.hidden = true;
    pre.textContent = card.files.map((f) => `// === ${f.path} ===\n${f.content}`).join('\n\n');
    box.append(toggle, pre);
  }

  if (card.status === 'pending') {
    const actionsRow = document.createElement('div');
    actionsRow.className = 'agent-confirm-actions';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'agent-confirm-btn agent-confirm-btn--primary';
    okBtn.dataset.agentConfirm = card.id;
    okBtn.textContent = 'Подтвердить';
    okBtn.disabled = Boolean(busy);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'agent-confirm-btn agent-confirm-btn--secondary';
    cancelBtn.dataset.agentReject = card.id;
    cancelBtn.textContent = 'Отменить';
    cancelBtn.disabled = Boolean(busy);

    actionsRow.append(okBtn, cancelBtn);
    box.append(actionsRow);
  } else {
    const status = document.createElement('div');
    status.className = 'agent-confirm-status';
    if (card.status === 'error') {
      status.classList.add('is-error');
      status.dataset.i18nSkip = '1';
      status.textContent = card.error || 'Ошибка';
    } else if (card.status === 'rejected') {
      status.classList.add('is-muted');
      status.textContent = tr('Отменено');
    } else if (card.status === 'expired') {
      status.classList.add('is-muted');
      status.textContent = tr('Устарело после перезапуска');
    } else if (card.status === 'running') {
      status.textContent = tr('Применяю…');
    } else {
      status.textContent = tr('Выполнено');
    }
    box.append(status);
    if (card.status === 'error' && card.fixPluginId) {
      const fixRow = document.createElement('div');
      fixRow.className = 'agent-confirm-actions';
      const fixBtn = document.createElement('button');
      fixBtn.type = 'button';
      fixBtn.className = 'agent-confirm-btn agent-confirm-btn--primary';
      fixBtn.dataset.agentFixPlugin = card.fixPluginId;
      fixBtn.dataset.agentFixError = card.error || '';
      fixBtn.textContent = 'Починить через Окти';
      fixBtn.disabled = Boolean(busy);
      fixRow.append(fixBtn);
      box.append(fixRow);
    }
  }

  return box;
}

function appendFormattedInline(parent, text) {
  const src = String(text || '');
  let plain = '';
  const flushPlain = () => {
    if (!plain) return;
    parent.appendChild(document.createTextNode(plain));
    plain = '';
  };

  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '`') {
      const closeIdx = src.indexOf('`', i + 1);
      if (closeIdx > i + 1) {
        flushPlain();
        const code = document.createElement('code');
        code.className = 'agent-inline-code';
        code.textContent = src.slice(i + 1, closeIdx);
        parent.appendChild(code);
        i = closeIdx + 1;
        continue;
      }
    }

    if (ch === '[') {
      const rest = src.slice(i);
      const linkMatch = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/.exec(rest);
      if (linkMatch) {
        flushPlain();
        const label = linkMatch[1].trim();
        const url = linkMatch[2].trim();
        plain += label === url ? url : `${label} (${url})`;
        i += linkMatch[0].length;
        continue;
      }
    }

    if (src.startsWith('**', i) || src.startsWith('__', i)) {
      const marker = src.slice(i, i + 2);
      const closeIdx = src.indexOf(marker, i + 2);
      if (closeIdx > i + 2 && src[i + 2] !== ' ') {
        flushPlain();
        const strong = document.createElement('strong');
        appendFormattedInline(strong, src.slice(i + 2, closeIdx));
        parent.appendChild(strong);
        i = closeIdx + 2;
        continue;
      }
    }

    if (ch === '*' && src[i + 1] && src[i + 1] !== '*' && !/\s/.test(src[i + 1])) {
      const prevChar = i > 0 ? src[i - 1] : '';
      if (!prevChar || !/[0-9a-zA-Zа-яА-ЯёЁ]/.test(prevChar)) {
        const closeIdx = src.indexOf('*', i + 1);
        if (closeIdx > i + 1 && !/\s/.test(src[closeIdx - 1])) {
          flushPlain();
          const em = document.createElement('em');
          appendFormattedInline(em, src.slice(i + 1, closeIdx));
          parent.appendChild(em);
          i = closeIdx + 1;
          continue;
        }
      }
    }

    plain += ch;
    i += 1;
  }
  flushPlain();
}

function stripUnsafeControlChars(value) {
  let out = '';
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 32 || code === 9 || code === 10) {
      out += text[i];
    }
  }
  return out;
}

function splitMdTableCells(row) {
  return String(row || '')
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isMdTableSep(line) {
  const clean = String(line || '').trim();
  if (!clean.includes('|')) return false;
  const cells = splitMdTableCells(clean);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function renderAgentMarkdown(container, rawText) {
  const clean = stripUnsafeControlChars(String(rawText || '').replace(/\r\n?/g, '\n')).trim();
  container.textContent = '';
  if (!clean) return;
  container.classList.add('is-rich');

  const lines = clean.split('\n');
  let inCode = false;
  let codeLang = '';
  let codeLines = [];
  let paraLines = [];
  let quoteLines = [];
  let listEl = null;
  let listTag = '';

  const flushPara = () => {
    if (!paraLines.length) return;
    const p = document.createElement('p');
    p.className = 'agent-msg-p';
    paraLines.forEach((line, idx) => {
      if (idx > 0) p.appendChild(document.createElement('br'));
      appendFormattedInline(p, line);
    });
    container.appendChild(p);
    paraLines = [];
  };

  const flushQuote = () => {
    if (!quoteLines.length) return;
    const bq = document.createElement('blockquote');
    bq.className = 'agent-msg-quote';
    quoteLines.forEach((line, idx) => {
      if (idx > 0) bq.appendChild(document.createElement('br'));
      appendFormattedInline(bq, line);
    });
    container.appendChild(bq);
    quoteLines = [];
  };

  const flushList = () => {
    if (!listEl) return;
    container.appendChild(listEl);
    listEl = null;
    listTag = '';
  };

  const flushCode = () => {
    if (!codeLines.length) return;
    const wrap = document.createElement('div');
    wrap.className = 'agent-code-wrap';

    const head = document.createElement('div');
    head.className = 'agent-code-head';
    const langEl = document.createElement('span');
    langEl.className = 'agent-code-lang';
    langEl.dataset.i18nSkip = '1';
    langEl.textContent = codeLang || 'code';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'agent-code-copy';
    copyBtn.dataset.agentCopyCode = '1';
    copyBtn.textContent = tr('Копировать');
    head.append(langEl, copyBtn);

    const pre = document.createElement('pre');
    pre.className = 'agent-msg-code';
    const code = document.createElement('code');
    code.textContent = codeLines.join('\n');
    pre.appendChild(code);

    wrap.append(head, pre);
    container.appendChild(wrap);
    codeLines = [];
    codeLang = '';
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      if (!inCode) {
        flushPara();
        flushQuote();
        flushList();
        inCode = true;
        codeLang = trimmed.slice(3).trim().slice(0, 24);
        codeLines = [];
      } else {
        flushCode();
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    if (!trimmed) {
      flushPara();
      flushQuote();
      flushList();
      continue;
    }
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      flushPara();
      flushQuote();
      flushList();
      continue;
    }

    // Markdown-таблица: заголовок + строка разделителей | --- | --- |
    if (trimmed.includes('|') && i + 1 < lines.length && isMdTableSep(lines[i + 1])) {
      flushPara();
      flushQuote();
      flushList();
      const headers = splitMdTableCells(trimmed);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().includes('|')) {
        rows.push(splitMdTableCells(lines[j]));
        j += 1;
      }
      const wrap = document.createElement('div');
      wrap.className = 'agent-msg-table-wrap';
      const table = document.createElement('table');
      table.className = 'agent-msg-table';
      const thead = document.createElement('thead');
      const htr = document.createElement('tr');
      for (const h of headers) {
        const th = document.createElement('th');
        appendFormattedInline(th, h);
        htr.appendChild(th);
      }
      thead.appendChild(htr);
      table.appendChild(thead);
      const tbody = document.createElement('tbody');
      for (const r of rows) {
        const trEl = document.createElement('tr');
        for (let c = 0; c < headers.length; c += 1) {
          const td = document.createElement('td');
          appendFormattedInline(td, r[c] || '');
          trEl.appendChild(td);
        }
        tbody.appendChild(trEl);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      container.appendChild(wrap);
      i = j - 1;
      continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      flushPara();
      flushList();
      quoteLines.push(quoteMatch[1]);
      continue;
    }
    flushQuote();

    const heading = /^#{1,4}\s+(.+)$/.exec(trimmed);
    if (heading) {
      flushPara();
      flushList();
      const p = document.createElement('p');
      p.className = 'agent-msg-p agent-msg-heading';
      const strong = document.createElement('strong');
      appendFormattedInline(strong, heading[1]);
      p.appendChild(strong);
      container.appendChild(p);
      continue;
    }

    const ulMatch = /^\s*[-*•]\s+(.+)$/.exec(line);
    if (ulMatch) {
      flushPara();
      if (listTag !== 'ul') {
        flushList();
        listEl = document.createElement('ul');
        listEl.className = 'agent-msg-list';
        listTag = 'ul';
      }
      const li = document.createElement('li');
      appendFormattedInline(li, ulMatch[1]);
      listEl.appendChild(li);
      continue;
    }

    const olMatch = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (olMatch) {
      flushPara();
      if (listTag !== 'ol') {
        flushList();
        listEl = document.createElement('ol');
        listEl.className = 'agent-msg-list';
        listTag = 'ol';
      }
      const li = document.createElement('li');
      appendFormattedInline(li, olMatch[1]);
      listEl.appendChild(li);
      continue;
    }

    flushList();
    paraLines.push(line);
  }

  if (inCode) flushCode();
  flushPara();
  flushQuote();
  flushList();

  if (!container.childNodes.length) {
    container.textContent = clean;
  }
}

function renderAiAgent() {
  const agent = state.aiAgent || {};
  const enabled = Boolean(agent.enabled);
  if (el.btnAgent) el.btnAgent.hidden = !enabled;

  const mood =
    agent.mood === 'writing' || agent.busy
      ? 'writing'
      : agent.mood === 'error'
        ? 'error'
        : 'normal';
  const sprite = agentSpriteFor(mood);
  if (sprite !== agentLastMoodSprite) {
    agentLastMoodSprite = sprite;
    if (el.btnAgentAvatar) el.btnAgentAvatar.src = sprite;
    if (el.agentHeadAvatar) el.agentHeadAvatar.src = sprite;
  }
  if (el.btnAgent) el.btnAgent.dataset.mood = mood;
  if (el.agentHeadAvatarWrap) el.agentHeadAvatarWrap.dataset.mood = mood;
  if (el.agentHeadStatus) {
    el.agentHeadStatus.dataset.mood = mood;
    el.agentHeadStatus.textContent =
      mood === 'writing' ? tr('Пишет…') : mood === 'error' ? tr('Ошибка') : tr('Готова помочь');
  }

  if (el.btnAgentExpand) {
    const wide = Boolean(agent.wideDrawer);
    el.btnAgentExpand.classList.toggle('is-on', wide);
    el.btnAgentExpand.setAttribute('aria-pressed', String(wide));
  }

  const presetObj = Array.isArray(agent.presets)
    ? agent.presets.find((p) => p.id === agent.provider)
    : null;
  if (el.agentHeadModel) {
    const pName = presetObj
      ? presetObj.id === 'custom'
        ? tr(presetObj.label)
        : presetObj.label
      : agent.provider || '';
    el.agentHeadModel.textContent = [pName, agent.model].filter(Boolean).join(' · ');
  }

  // Выпадающий список быстрого выбора модели в шапке Окти.
  const models = Array.isArray(agent.models) ? agent.models : [];
  const quickModelsSig = `${models.join('|')}#${agent.model || ''}`;
  if (el.agentModelDropdownList && quickModelsSig !== agentQuickModelsSig) {
    agentQuickModelsSig = quickModelsSig;
    const allModels =
      agent.model && !models.includes(agent.model) ? [agent.model, ...models] : models;
    if (allModels.length) {
      el.agentModelDropdownList.replaceChildren(
        ...allModels.slice(0, 40).map((id) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'agent-model-opt';
          if (id === agent.model) btn.classList.add('is-active');
          btn.dataset.agentQuickModel = id;
          btn.dataset.i18nSkip = '1';
          btn.textContent = id;
          return btn;
        }),
      );
    } else {
      const empty = document.createElement('div');
      empty.className = 'agent-sheet-empty';
      empty.textContent = tr('Нажмите «Обновить», чтобы загрузить модели');
      el.agentModelDropdownList.replaceChildren(empty);
    }
  }

  // Список сохранённых диалогов в шторке.
  const threads = Array.isArray(agent.threads) ? agent.threads : [];
  const tSig = threads
    .map((t) => `${t.id}:${t.title}:${t.messageCount}:${t.active ? 1 : 0}`)
    .join('|');
  if (el.agentThreadsList && tSig !== agentThreadsSig) {
    agentThreadsSig = tSig;
    el.agentThreadsList.replaceChildren(
      ...threads.map((t) => {
        const row = document.createElement('div');
        row.className = 'agent-thread-row';
        if (t.active) row.classList.add('is-active');

        const pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'agent-thread-pick';
        pick.dataset.agentSwitchThread = t.id;

        const titleSpan = document.createElement('span');
        titleSpan.className = 'agent-thread-title';
        if (t.title !== 'Новый диалог') titleSpan.dataset.i18nSkip = '1';
        titleSpan.textContent = t.title === 'Новый диалог' ? tr('Новый диалог') : t.title;

        const metaSpan = document.createElement('span');
        metaSpan.className = 'agent-thread-meta';
        metaSpan.dataset.i18nSkip = '1';
        metaSpan.textContent = String(t.messageCount || 0);

        pick.append(titleSpan, metaSpan);
        row.append(pick);

        if (threads.length > 1 || t.messageCount > 0) {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'agent-row-del';
          del.dataset.agentDeleteThread = t.id;
          del.title = tr('Удалить');
          del.setAttribute('aria-label', tr('Удалить'));
          del.textContent = '×';
          row.append(del);
        }
        return row;
      }),
    );
  }

  // Список долговременной памяти в шторке.
  const memories = Array.isArray(agent.memories) ? agent.memories : [];
  const memSig = memories.map((m) => `${m.id}:${m.text}`).join('|');
  if (el.agentMemoriesList && memSig !== agentMemoriesSig) {
    agentMemoriesSig = memSig;
    if (memories.length) {
      el.agentMemoriesList.replaceChildren(
        ...memories.map((m) => {
          const row = document.createElement('div');
          row.className = 'agent-memory-row';
          const textEl = document.createElement('span');
          textEl.className = 'agent-memory-text';
          textEl.dataset.i18nSkip = '1';
          textEl.textContent = m.text;
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'agent-row-del';
          del.dataset.agentDeleteMemory = m.id;
          del.title = tr('Удалить');
          del.setAttribute('aria-label', tr('Удалить'));
          del.textContent = '×';
          row.append(textEl, del);
          return row;
        }),
      );
    } else {
      const empty = document.createElement('div');
      empty.className = 'agent-sheet-empty';
      empty.textContent = tr(
        'Память пока пуста. Попросите Окти что-нибудь запомнить или добавьте заметку выше.',
      );
      el.agentMemoriesList.replaceChildren(empty);
    }
  }

  if (el.agentSetupBanner) {
    el.agentSetupBanner.hidden = !(agent.requiresKey && !agent.hasApiKey);
  }

  if (el.btnAgentSend) {
    const busy = Boolean(agent.busy);
    el.btnAgentSend.classList.toggle('is-busy', busy);
    const label = busy ? tr('Остановить') : tr('Отправить');
    el.btnAgentSend.title = label;
    el.btnAgentSend.setAttribute('aria-label', label);
  }

  const list = Array.isArray(agent.messages) ? agent.messages : [];
  if (el.agentEmpty && el.agentMessages) {
    el.agentEmpty.hidden = list.length > 0;
    el.agentMessages.hidden = list.length === 0;

    const sig = `${agent.activeThreadId || ''}#${list
      .map((m) => {
        const stepSig = (m.steps || [])
          .map((s) => (typeof s === 'string' ? s : `${s.label}:${s.status}:${s.durationMs || 0}`))
          .join(',');
        return `${m.id}:${(m.text || '').length}:${stepSig}:${m.error || ''}:${m.durationMs || 0}:${
          m.usage?.totalTokens || 0
        }:${(m.images || []).length}:${
          m.confirmation
            ? `${m.confirmation.status}:${m.confirmation.summary || ''}:${m.confirmation.error || ''}:${m.confirmation.fixPluginId || ''}`
            : ''
        }:${agent.busy ? 1 : 0}`;
      })
      .join('|')}`;
    if (sig !== agentMessagesSig) {
      agentMessagesSig = sig;
      el.agentMessages.replaceChildren(
        ...list.map((msg, idx) => {
          const item = document.createElement('div');
          item.className = `agent-msg agent-msg--${msg.role === 'user' ? 'user' : 'assistant'}`;
          item.dataset.agentMsgId = msg.id || '';
          if (msg.error) item.classList.add('agent-msg--error');

          if (msg.role === 'user') {
            const bubble = document.createElement('div');
            bubble.className = 'agent-msg-bubble';
            bubble.dataset.i18nSkip = '1';
            if (Array.isArray(msg.images) && msg.images.length) {
              const imgRow = document.createElement('div');
              imgRow.className = 'agent-msg-images';
              for (const img of msg.images) {
                if (!img?.dataUrl) continue;
                const im = document.createElement('img');
                im.className = 'agent-msg-thumb';
                im.src = img.dataUrl;
                im.alt = '';
                imgRow.append(im);
              }
              bubble.append(imgRow);
            }
            const txt = document.createElement('span');
            txt.textContent = msg.text || '';
            bubble.append(txt);
            item.append(bubble);

            if (!agent.busy && msg.id) {
              const foot = document.createElement('div');
              foot.className = 'agent-msg-foot';
              const editBtn = document.createElement('button');
              editBtn.type = 'button';
              editBtn.className = 'agent-msg-act';
              editBtn.dataset.agentEditMsg = msg.id;
              editBtn.textContent = tr('Изменить');
              foot.append(editBtn);
              item.append(foot);
            }
            return item;
          }

          if (Array.isArray(msg.steps) && msg.steps.length) {
            const stepsRow = document.createElement('div');
            stepsRow.className = 'agent-msg-steps';
            for (const stepItem of msg.steps) {
              const labelText = typeof stepItem === 'string' ? stepItem : stepItem?.label || '';
              if (!labelText) continue;
              const status = typeof stepItem === 'string' ? 'done' : stepItem?.status || 'done';
              const chip = document.createElement('span');
              chip.className = `agent-step-chip is-${status}`;
              chip.dataset.i18nSkip = '1';
              chip.textContent = labelText;
              const tipParts = [];
              if (stepItem?.detail) tipParts.push(stepItem.detail);
              if (stepItem?.durationMs > 0) tipParts.push(`${stepItem.durationMs} ms`);
              if (tipParts.length) chip.title = tipParts.join(' · ');
              stepsRow.append(chip);
            }
            item.append(stepsRow);
          }

          const isLast = idx === list.length - 1;
          const row = document.createElement('div');
          row.className = 'agent-msg-assistant-row';

          const avatar = document.createElement('img');
          avatar.className = 'agent-msg-avatar';
          avatar.alt = '';
          const msgMood = msg.error ? 'error' : isLast && agent.busy ? 'writing' : 'normal';
          avatar.src = agentSpriteFor(msgMood);

          const bubble = document.createElement('div');
          bubble.className = 'agent-msg-bubble';
          const effectiveText =
            msg.text ||
            (isLast && agent.busy && agentStreamCache.messageId === msg.id && agentStreamCache.text
              ? agentStreamCache.text
              : '');
          if (effectiveText) {
            bubble.dataset.i18nSkip = '1';
            renderAgentMarkdown(bubble, effectiveText);
          } else {
            bubble.textContent = tr('Думает…');
          }
          row.append(avatar, bubble);
          item.append(row);

          if (msg.confirmation) {
            item.append(buildAgentConfirmCard(msg.confirmation, Boolean(agent.busy)));
          }

          if (!(isLast && agent.busy) && msg.text) {
            const foot = document.createElement('div');
            foot.className = 'agent-msg-foot';

            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'agent-msg-act';
            copyBtn.dataset.agentCopyMsg = msg.id || '';
            copyBtn.textContent = tr('Копировать');
            foot.append(copyBtn);

            if (!agent.busy && msg.id) {
              const regenBtn = document.createElement('button');
              regenBtn.type = 'button';
              regenBtn.className = 'agent-msg-act';
              regenBtn.dataset.agentRegenMsg = msg.id;
              regenBtn.textContent = tr('Повторить');
              foot.append(regenBtn);
            }

            const telemetry = formatAgentTelemetry(msg);
            if (telemetry) {
              const meta = document.createElement('span');
              meta.className = 'agent-msg-telemetry';
              meta.dataset.i18nSkip = '1';
              meta.textContent = telemetry;
              foot.append(meta);
            }
            item.append(foot);
          }
          return item;
        }),
      );
      if (el.agentBody) {
        el.agentBody.scrollTop = el.agentBody.scrollHeight;
      }
    }
  }
}

function renderAiAgentSettings() {
  const agent = state.aiAgent || {};
  const enabled = Boolean(agent.enabled);
  setSwitch(el.rowAiAgent, enabled);
  if (el.agentSettingsBox) el.agentSettingsBox.hidden = !enabled;

  const presets = Array.isArray(agent.presets) ? agent.presets : [];
  const pSig = `${presets.map((p) => p.id).join('|')}#${agent.provider || 'openai'}`;
  if (el.agentProviderSelect && pSig !== agentProviderSig) {
    agentProviderSig = pSig;
    el.agentProviderSelect.replaceChildren(
      ...presets.map((preset) => {
        const opt = document.createElement('option');
        opt.value = preset.id;
        opt.textContent = preset.id === 'custom' ? tr(preset.label) : preset.label;
        if (preset.id !== 'custom') opt.dataset.i18nSkip = '1';
        opt.selected = preset.id === agent.provider;
        return opt;
      }),
    );
    el.agentProviderSelect.value = agent.provider || 'openai';
  }

  if (el.agentProtocolBox) el.agentProtocolBox.hidden = agent.provider !== 'custom';
  if (el.agentProtocolSelect && document.activeElement !== el.agentProtocolSelect) {
    el.agentProtocolSelect.value = agent.protocol || 'openai';
  }

  if (
    el.agentBaseUrlInput &&
    document.activeElement !== el.agentBaseUrlInput &&
    el.agentBaseUrlInput.value !== (agent.baseUrl || '')
  ) {
    el.agentBaseUrlInput.value = agent.baseUrl || '';
  }

  if (el.agentKeyBadge) {
    el.agentKeyBadge.textContent = agent.hasApiKey ? agent.apiKeyMask || '••••' : tr('Не задан');
  }

  if (
    el.agentModelInput &&
    document.activeElement !== el.agentModelInput &&
    el.agentModelInput.value !== (agent.model || '')
  ) {
    el.agentModelInput.value = agent.model || '';
  }

  const models = Array.isArray(agent.models) ? agent.models : [];
  const mSig = `${models.join('|')}#${agent.model || ''}`;
  if (mSig !== agentModelsSig) {
    agentModelsSig = mSig;
    if (el.agentModelList) {
      el.agentModelList.replaceChildren(
        ...models.map((id) => {
          const opt = document.createElement('option');
          opt.value = id;
          return opt;
        }),
      );
    }
    if (el.agentModelChips) {
      el.agentModelChips.replaceChildren(
        ...models.slice(0, 6).map((id) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'rainbow-preset-chip';
          btn.dataset.agentModel = id;
          btn.dataset.i18nSkip = '1';
          btn.classList.toggle('is-active', id === agent.model);
          btn.textContent = id;
          return btn;
        }),
      );
    }
  }

  if (el.agentModelsStatus) {
    const ms = agent.modelsStatus || { state: 'idle', text: '' };
    el.agentModelsStatus.textContent = ms.text || '';
    el.agentModelsStatus.classList.toggle('is-error', ms.state === 'error');
  }

  setSwitch(el.rowAiConfirm, agent.confirmActions !== false);
  setSwitch(el.rowAiAutoFix, agent.autoFixPlugins !== false);
  setSwitch(el.rowAiProxy, Boolean(agent.useAppProxy));

  if (
    el.agentCustomInstructions &&
    document.activeElement !== el.agentCustomInstructions &&
    el.agentCustomInstructions.value !== (agent.customInstructions || '')
  ) {
    el.agentCustomInstructions.value = agent.customInstructions || '';
  }
  if (el.agentMemoryCount) {
    el.agentMemoryCount.textContent = String((agent.memories || []).length);
  }

  if (el.agentTestStatus) {
    const ts = agent.testStatus || { state: 'idle', text: '' };
    const show = ts.state !== 'idle' && Boolean(ts.text);
    el.agentTestStatus.hidden = !show;
    el.agentTestStatus.textContent = show ? ts.text : '';
    el.agentTestStatus.classList.toggle('is-error', ts.state === 'error');
  }
}

let downloadsSignature = '';

function downloadStatus(entry) {
  switch (entry.state) {
    case 'progressing':
      return entry.totalBytes > 0 ? `${entry.percent} %` : '…';
    case 'queued':
      return 'В очереди';
    case 'paused':
      return 'Пауза';
    case 'completed':
      return 'готово';
    case 'cancelled':
      return 'отменено';
    default:
      return 'ошибка';
  }
}

function renderDownloads(list) {
  const downloads = Array.isArray(list) ? list : [];
  el.downloadsEmpty.hidden = downloads.length > 0;

  const signature = `${state.language || 'ru'}#${downloads
    .map((entry) => `${entry.id}:${entry.state}:${entry.percent}`)
    .join('|')}`;
  if (signature === downloadsSignature) return;
  downloadsSignature = signature;

  el.panelDownloads.replaceChildren();

  for (const entry of downloads) {
    const row = document.createElement('div');
    row.className = 'download-row';

    const name = document.createElement('span');
    name.className = 'download-name';
    name.dataset.i18nSkip = '1';
    name.textContent = entry.name;
    name.title = entry.name;

    const meta = document.createElement('span');
    meta.className = 'download-meta';
    meta.textContent = downloadStatus(entry);

    row.append(name, meta);

    if (entry.state === 'progressing') {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'download-action';
      cancel.dataset.downloadCancel = entry.id;
      cancel.title = 'Отменить';
      cancel.setAttribute('aria-label', `Отменить загрузку ${entry.name}`);
      cancel.innerHTML =
        '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l8 8M14 6l-8 8"/></svg>';
      row.append(cancel);
    } else if (entry.state === 'completed') {
      const show = document.createElement('button');
      show.type = 'button';
      show.className = 'download-action';
      show.dataset.downloadShow = entry.id;
      show.title = 'Показать в папке';
      show.setAttribute('aria-label', `Показать ${entry.name} в папке`);
      show.innerHTML =
        '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.2h14M4.4 5.2h4l1.2 1.4h6a1.4 1.4 0 0 1 1.4 1.4v6.6a1.4 1.4 0 0 1-1.4 1.4H4.4A1.4 1.4 0 0 1 3 14.6V6.6a1.4 1.4 0 0 1 1.4-1.4z"/></svg>';
      row.append(show);
    }

    el.panelDownloads.append(row);
  }
}

/** Раскладывает разделы по смысловым группам, сохраняя сами разделы в DOM. */
function buildPanelNav() {
  if (!el.panelBody) return;
  const cats = new Map(
    [...el.panelBody.querySelectorAll('.panel-cat')].map((cat) => [cat.dataset.cat, cat]),
  );

  for (const group of PANEL_GROUPS) {
    const label = document.createElement('p');
    label.className = 'panel-group';
    label.textContent = group.title;
    el.panelBody.append(label);

    const members = [];
    for (const id of group.cats) {
      const cat = cats.get(id);
      if (!cat) continue;
      members.push(cat);
      el.panelBody.append(cat);
    }
    panelGroupNodes.push({ label, cats: members });
  }
}

function decorateActionRows(root) {
  if (!root) return;
  for (const row of root.querySelectorAll(
    'button.panel-row:not([role="switch"]):not(.panel-row--static)',
  )) {
    row.classList.add('panel-row--action');
    if (row.querySelector('.panel-row-action')) continue;
    const arrow = document.createElement('span');
    arrow.className = 'panel-row-action';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.innerHTML =
      '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m7.5 5 5 5-5 5"/></svg>';
    row.append(arrow);
  }
}

/**
 * Двухколоночная раскладка настроек: слева — список разделов, справа — тело
 * выбранного раздела (или все подходящие при поиске).
 */
function buildSettingsLayout() {
  if (!el.panelBody) return;

  const nav = document.createElement('nav');
  nav.className = 'settings-nav';
  nav.id = 'settingsNav';
  nav.setAttribute('aria-label', tr('Настройки'));

  const navIndicator = document.createElement('div');
  navIndicator.className = 'settings-nav-indicator';
  navIndicator.id = 'settingsNavIndicator';
  navIndicator.setAttribute('aria-hidden', 'true');
  nav.append(navIndicator);

  const content = document.createElement('div');
  content.className = 'settings-content';
  content.id = 'settingsContent';

  for (const node of [...el.panelBody.children]) {
    if (node.classList.contains('panel-group') || node.classList.contains('panel-cat')) {
      nav.append(node);
    }
  }

  el.panelBody.append(nav, content);
  if (el.panelNoResults) content.append(el.panelNoResults);

  for (const cat of nav.querySelectorAll('.panel-cat')) {
    const body = cat.querySelector('.panel-cat-body');
    if (!body) continue;
    const titleEl = cat.querySelector('.panel-cat-title');
    const title = (window.octoI18n?.source?.(titleEl) || titleEl?.textContent || '').trim();
    const head = cat.querySelector('[data-cat-head]');
    if (head && title && !head.title) head.title = title;
    body.dataset.settingsTitle = title;
    body.hidden = true;
    settingsBodies.set(cat.dataset.cat, body);
    decorateActionRows(body);
    content.append(body);
  }

  settingsContent = content;
  panelCategory = nav.querySelector('.panel-cat')?.dataset.cat || 'page';
  window.addEventListener('resize', () => {
    renderSideNav();
    syncSettingsNavIndicator();
    syncSideNavIndicator();
  });
}

/** Перемещает скользящую капсулу навигации к активному пункту списка. */
function moveNavIndicator(nav, indicator, activeHead, hidden) {
  if (!nav || !indicator) return;
  if (hidden || !activeHead || activeHead.offsetHeight <= 0) {
    nav.classList.remove('has-indicator');
    indicator.style.opacity = '0';
    return;
  }

  let top = 0;
  let node = activeHead;
  while (node && node !== nav) {
    top += node.offsetTop;
    node = node.offsetParent;
  }

  const prevTop = Number(indicator.dataset.top);
  const dist = Number.isFinite(prevTop) ? Math.abs(top - prevTop) : 0;
  const dur = Math.round(Math.min(460, Math.max(240, 210 + dist * 0.34)));

  const wasVisible = indicator.style.opacity === '1' && nav.classList.contains('has-indicator');
  if (!wasVisible) {
    indicator.style.transition = 'none';
  }
  nav.classList.add('has-indicator');
  indicator.dataset.top = String(top);
  indicator.style.setProperty('--ind-dur', `${dur}ms`);
  indicator.style.height = `${activeHead.offsetHeight}px`;
  indicator.style.transform = `translateY(${top}px)`;
  if (!wasVisible) {
    void indicator.offsetWidth;
    indicator.style.transition = '';
  }
  indicator.style.opacity = '1';
}

/** Перемещает скользящую капсулу навигации к текущему выбранному разделу настроек. */
function syncSettingsNavIndicator() {
  const nav = $('settingsNav');
  const indicator = $('settingsNavIndicator');
  const activeHead = nav?.querySelector('.panel-cat.is-current .panel-cat-head') || null;
  moveNavIndicator(nav, indicator, activeHead, el.panel.hidden || Boolean(panelQuery));
}

/** Определяет активный пункт кастомного левого меню по текущему URL и состоянию. */
function activeSideNavKey() {
  if (state.panel) return 'settings';

  let pathname = '/';
  try {
    pathname = state.url ? new window.URL(state.url).pathname.replace(/\/+$/, '') || '/' : '/';
  } catch {
    pathname = '/';
  }

  if (pathname === '/' || pathname.startsWith('/foryou')) return 'foryou';
  if (pathname.startsWith('/explore')) return 'explore';
  if (pathname.startsWith('/following')) return 'following';
  if (pathname.startsWith('/friends')) return 'friends';
  if (
    pathname.startsWith('/short-drama') ||
    pathname.startsWith('/miniseries') ||
    pathname.startsWith('/drama')
  ) {
    return 'short-drama';
  }
  if (
    pathname === '/live' ||
    pathname.startsWith('/live/') ||
    /^\/@[^/]+\/live(?:\/|$)/.test(pathname)
  ) {
    return 'live';
  }
  if (
    pathname.startsWith('/messages') ||
    pathname.startsWith('/inbox') ||
    /^\/business-suite\/(?:messages|inbox|chat)(?:\/|$)/i.test(pathname)
  ) {
    return 'messages';
  }
  if (
    pathname.startsWith('/upload') ||
    pathname.startsWith('/creator-center') ||
    pathname.startsWith('/tiktokstudio')
  ) {
    return 'upload';
  }
  if (pathname.startsWith('/@') || pathname.startsWith('/profile')) return 'profile';
  if (
    pathname.startsWith('/search') ||
    /^\/(?:login|signup|register|passport|auth|verify|setting)(?:\/|$)/i.test(pathname)
  ) {
    return null;
  }
  return 'foryou';
}

/** Перемещает скользящую капсулу в кастомном левом меню. */
function syncSideNavIndicator() {
  if (!el.sideNav || !el.sideNavList || !el.sideNavIndicator) return;
  const activeHead = el.sideNavList.querySelector('.app-sidenav-item.is-current') || null;
  moveNavIndicator(el.sideNavList, el.sideNavIndicator, activeHead, el.sideNav.hidden);
}

let lastSideNavIndicatorKey = '';

/** Синхронизирует состояние кастомного левого меню. */
function renderSideNav() {
  if (!el.sideNav) return;
  const hidden = Boolean(
    state.pip ||
    state.barOnly ||
    state.ambient ||
    state.chromeHidden ||
    state.offline ||
    state.welcome?.open,
  );
  el.sideNav.hidden = hidden;

  const collapsed = isSideNavCompact();
  el.sideNav.classList.toggle('is-collapsed', collapsed);
  if (el.btnSideNavToggle) {
    el.btnSideNavToggle.setAttribute('aria-expanded', String(!collapsed));
    const toggleLabel = collapsed ? 'Развернуть меню' : 'Свернуть меню';
    el.btnSideNavToggle.title = toggleLabel;
    el.btnSideNavToggle.setAttribute('aria-label', toggleLabel);
  }

  if (pendingSideNavSearchFocus && !collapsed && !hidden) {
    pendingSideNavSearchFocus = false;
    window.requestAnimationFrame(() => el.sideNavSearch?.focus());
  }

  const cosmetics = Array.isArray(state.cosmetics) ? state.cosmetics : [];
  const hideLive = Boolean(cosmetics.find((item) => item.id === 'hide-live-nav')?.enabled);
  const hideDrama = Boolean(cosmetics.find((item) => item.id === 'hide-drama-nav')?.enabled);

  const activeKey = activeSideNavKey();
  if (el.sideNavList) {
    for (const item of el.sideNavList.querySelectorAll('[data-sidenav]')) {
      const key = item.dataset.sidenav;
      if (key === 'live') item.hidden = hideLive;
      else if (key === 'short-drama') item.hidden = hideDrama;
      const current = !item.hidden && key === activeKey;
      item.classList.toggle('is-current', current);
      if (current) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
  }

  const indicatorKey = `${hidden ? 1 : 0}|${collapsed ? 1 : 0}|${hideLive ? 1 : 0}|${hideDrama ? 1 : 0}|${activeKey || ''}`;
  if (!hidden && indicatorKey !== lastSideNavIndicatorKey) {
    lastSideNavIndicatorKey = indicatorKey;
    window.requestAnimationFrame(syncSideNavIndicator);
  } else if (hidden) {
    lastSideNavIndicatorKey = '';
  }
}

let lastTabstripKey = '';
let lastTabstripVisible = false;

function tabIconSvg(kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('tabstrip-icon');

  const addPath = (d) => {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  };
  const addCircle = (cx, cy, r) => {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', String(cy));
    c.setAttribute('r', String(r));
    svg.append(c);
  };

  if (kind === 'profile') {
    addCircle(10, 6.8, 2.8);
    addPath('M4.5 16.5c.7-2.6 2.9-4 5.5-4s4.8 1.4 5.5 4');
  } else if (kind === 'search') {
    addCircle(8.8, 8.8, 4.6);
    addPath('m12.3 12.3 4.2 4.2');
  } else if (kind === 'studio') {
    addPath(
      'M3.5 5.5h13a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 14V7a1.5 1.5 0 0 1 1.5-1.5Z',
    );
    addPath('m8.5 8.2 4 2.3-4 2.3V8.2Z');
  } else {
    addCircle(10, 10, 6.5);
    addPath('M3.8 10h12.4M10 3.5a9.5 9.5 0 0 1 0 13M10 3.5a9.5 9.5 0 0 0 0 13');
  }
  return svg;
}

function renderTabs() {
  if (!el.tabstrip || !el.tabstripList) return;
  const tabsState = state.tabs || {};
  const items = Array.isArray(tabsState.items) ? tabsState.items : [];
  const visible =
    items.length > 0 && !state.pip && !state.barOnly && !state.ambient && !state.chromeHidden;

  el.tabstrip.hidden = !visible;
  if (el.btnTabCloseAll) el.btnTabCloseAll.hidden = !visible || items.length < 2;

  if (!visible) {
    if (lastTabstripVisible) {
      lastTabstripVisible = false;
      lastTabstripKey = '';
      el.tabstripList.replaceChildren();
      syncChromeHeight();
    }
    return;
  }

  const activeId = tabsState.activeId || 'feed';
  const renderKey = `${activeId}|${items.map((item) => `${item.id}:${item.title}:${item.kind}:${item.loading ? 1 : 0}`).join('|')}`;
  if (renderKey !== lastTabstripKey) {
    lastTabstripKey = renderKey;
    el.tabstripList.replaceChildren();

    const feedBtn = document.createElement('button');
    feedBtn.type = 'button';
    feedBtn.className = `tabstrip-item${activeId === 'feed' ? ' is-active' : ' is-frozen'}`;
    feedBtn.dataset.tabId = 'feed';
    feedBtn.setAttribute('role', 'tab');
    feedBtn.setAttribute('aria-selected', String(activeId === 'feed'));

    const dot = document.createElement('span');
    dot.className = 'tabstrip-dot';
    dot.setAttribute('aria-hidden', 'true');
    feedBtn.append(dot);

    const feedLabel = document.createElement('span');
    feedLabel.className = 'tabstrip-label';
    feedLabel.textContent = tr('Лента');
    feedBtn.append(feedLabel);
    el.tabstripList.append(feedBtn);

    for (const tab of items) {
      const isActive = tab.id === activeId;
      const pill = document.createElement('div');
      pill.className = `tabstrip-item tabstrip-item--closable${isActive ? ' is-active' : ''}`;
      pill.dataset.tabId = tab.id;
      pill.setAttribute('role', 'tab');
      pill.setAttribute('tabindex', '0');
      pill.setAttribute('aria-selected', String(isActive));
      pill.title = tab.url || tab.title || '';

      pill.append(tabIconSvg(tab.kind));

      const label = document.createElement('span');
      label.className = 'tabstrip-label';
      label.setAttribute('data-i18n-skip', '');
      label.textContent = tab.title || 'TikTok';
      pill.append(label);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'tabstrip-close';
      closeBtn.dataset.tabClose = tab.id;
      closeBtn.title = tr('Закрыть вкладку');
      closeBtn.setAttribute('aria-label', tr('Закрыть вкладку'));

      const ns = 'http://www.w3.org/2000/svg';
      const xSvg = document.createElementNS(ns, 'svg');
      xSvg.setAttribute('viewBox', '0 0 20 20');
      xSvg.setAttribute('fill', 'none');
      xSvg.setAttribute('stroke', 'currentColor');
      xSvg.setAttribute('stroke-width', '1.9');
      xSvg.setAttribute('stroke-linecap', 'round');
      xSvg.setAttribute('aria-hidden', 'true');
      const xPath = document.createElementNS(ns, 'path');
      xPath.setAttribute('d', 'M6.4 6.4l7.2 7.2M13.6 6.4l-7.2 7.2');
      xSvg.append(xPath);
      closeBtn.append(xSvg);

      pill.append(closeBtn);
      el.tabstripList.append(pill);
    }
  }

  if (!lastTabstripVisible) {
    lastTabstripVisible = true;
    syncChromeHeight();
  }
}

function normalizeSearch(text) {
  return (text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Сбрасывает поиск, чтобы команда «открыть раздел» не упиралась в фильтр. */
function clearPanelSearch() {
  if (!panelQuery && !el.panelSearch.value) {
    syncPanelSearchActive();
    return;
  }
  panelQuery = '';
  el.panelSearch.value = '';
  el.panelSearchClear.hidden = true;
  syncPanelSearchActive();
}

/**
 * Показывает выбранный раздел в правой колонке, а при поиске — все подходящие
 * категории и строки. В поиске участвуют названия, подсказки и строки настроек.
 */
function applyPanelFilter() {
  const query = normalizeSearch(el.panelSearch.value);
  panelQuery = query;
  el.panelSearchClear.hidden = !query;

  const settingsNav = $('settingsNav');
  if (settingsNav) settingsNav.setAttribute('aria-label', tr('Настройки'));

  el.panel.dataset.view = query ? 'search' : 'settings';

  const cats = [...el.panel.querySelectorAll('.settings-nav .panel-cat')];
  if (!query && !settingsBodies.has(panelCategory)) {
    panelCategory = cats[0]?.dataset.cat || null;
  }

  let visible = 0;
  for (const cat of cats) {
    const id = cat.dataset.cat;
    const body = settingsBodies.get(id);
    const titleText = cat.querySelector('.panel-cat-title')?.textContent || '';
    const title = normalizeSearch(titleText);
    const titleMatch = Boolean(query) && title.includes(query);
    const noteText = normalizeSearch(
      [...(body?.querySelectorAll('.panel-note, .panel-empty') || [])]
        .filter((hint) => !hint.hasAttribute('hidden'))
        .map((hint) => hint.textContent)
        .join(' '),
    );
    const noteMatch = Boolean(query) && noteText.includes(query);
    let rowMatch = false;

    if (body) {
      body.dataset.settingsTitle = titleText;
      for (const row of body.querySelectorAll('.panel-row, .download-row, .panel-field')) {
        const hiddenRow = row.hasAttribute('hidden');
        const label = normalizeSearch(row.textContent);
        const match = !query || titleMatch || noteMatch || (!hiddenRow && label.includes(query));
        row.classList.toggle('is-filtered', !match);
        if (match && !hiddenRow) rowMatch = true;
      }

      for (const hint of body.querySelectorAll('.panel-note, .panel-empty')) {
        hint.classList.toggle('is-filtered', Boolean(query) && !titleMatch && !noteMatch);
        if (!query) hint.classList.remove('is-filtered');
      }

      const subheads = [...body.querySelectorAll('.panel-subhead')];
      for (const sub of subheads) {
        if (!query) {
          sub.classList.remove('is-filtered');
          continue;
        }
        let hasVisibleAfter = false;
        let sibling = sub.nextElementSibling;
        while (sibling && !sibling.classList.contains('panel-subhead')) {
          if (
            !sibling.hidden &&
            !sibling.classList.contains('is-filtered') &&
            (sibling.classList.contains('panel-row') ||
              sibling.classList.contains('panel-field') ||
              sibling.classList.contains('panel-list') ||
              sibling.classList.contains('download-list') ||
              sibling.classList.contains('keymap-list'))
          ) {
            hasVisibleAfter = true;
            break;
          }
          sibling = sibling.nextElementSibling;
        }
        sub.classList.toggle('is-filtered', !hasVisibleAfter);
      }
    }

    const catMatch = !query || titleMatch || noteMatch || rowMatch;
    const active = !query && id === panelCategory;
    const expanded = query ? catMatch : active;
    cat.classList.toggle('is-filtered', Boolean(query) && !catMatch);
    cat.classList.toggle('is-current', active);
    const head = cat.querySelector('[data-cat-head]');
    if (head) {
      if (active) head.setAttribute('aria-current', 'true');
      else head.removeAttribute('aria-current');
      head.setAttribute('aria-expanded', String(expanded));
    }

    if (body) {
      body.hidden = !expanded;
      if (catMatch && query) visible += 1;
    }
  }

  for (const group of panelGroupNodes) {
    group.label.hidden = !group.cats.some((cat) => !cat.classList.contains('is-filtered'));
  }

  el.panelNoResults.hidden = !(query && visible === 0);
  syncSettingsNavIndicator();
}

/** Переключает правую колонку на выбранный раздел настроек. */
function openPanelCategory(id) {
  if (!id) return;
  const cat = el.panel.querySelector(`.panel-cat[data-cat="${id}"]`);
  if (!cat) return;

  api?.log?.('INFO', 'settings', 'category', { id });
  if (typeof window.octoCloseSelectMenu === 'function') window.octoCloseSelectMenu();
  if (capturing) {
    capturing = null;
    api.cmd('keymapCapturing', false);
  }
  panelCategory = id;
  clearPanelSearch();
  applyPanelFilter();
  if (settingsContent) settingsContent.scrollTop = 0;
}

function formatRemaining(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Таймкод ролика: «1:05». */
function formatTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function renderSleep() {
  const ends = Number(state.sleepTimerEnds) || 0;
  const mode = state.sleepTimerMode || 'off';
  const active = mode === 'minutes' && ends > Date.now();
  el.sleepLabel.textContent = active
    ? `Таймер сна · ${formatRemaining(ends - Date.now())}`
    : 'Таймер сна';

  const minutes = active ? Number(state.sleepTimerMinutes) || 0 : 0;
  for (const button of el.panel.querySelectorAll('[data-sleep]')) {
    const value = Number(button.dataset.sleep);
    const selected = value !== 0 && value === minutes;
    button.classList.toggle('is-on', selected);
    button.setAttribute('aria-pressed', String(selected));
  }

  setSwitch(el.rowSleepEnd, mode === 'end');
  setSwitch(el.rowSleepFade, Boolean(state.sleepTimerFade));

  const total = Math.max(1, Number(state.sleepTimerVideos) || 3);
  const left = mode === 'videos' ? Math.max(0, Number(state.sleepTimerVideosLeft) || 0) : 0;
  el.sleepVideosLabel.textContent =
    mode === 'videos' ? `Стоп после видео · осталось ${left}` : 'Стоп после видео';
  el.sleepVideosValue.textContent = String(mode === 'videos' ? left : total);
  el.sleepVideosValue.classList.toggle('is-on', mode === 'videos');
}

/** Прогресс и таймкод в полосе PiP. */
function renderPipProgress() {
  if (!state.pip) pipSeeking = false;
  if (pipSeeking || Date.now() < pipSeekHold) return;

  const duration = Math.max(0, Number(state.pipDuration) || 0);
  const time = Math.max(0, Number(state.pipTime) || 0);
  const fraction = duration > 0 ? Math.min(1, time / duration) : 0;

  el.pipSeek.value = String(Math.round(fraction * 1000));
  el.pipSeek.style.setProperty('--progress', `${(fraction * 100).toFixed(1)}%`);
  el.pipTime.textContent = duration > 0 ? `${formatTime(time)} / ${formatTime(duration)}` : '—';
}

// --- Палитра команд ---------------------------------------------------------

let paletteWasOpen = false;
let paletteIndex = 0;
let paletteFiltered = [];

function paletteItems() {
  const items = [
    { label: 'Главная', cmd: 'home' },
    { label: 'Назад', cmd: 'back' },
    { label: 'Вперёд', cmd: 'forward' },
    { label: 'Обновить', cmd: 'reload', hint: 'Ctrl R' },
    { label: 'Обновить без кэша', cmd: 'hardReload', hint: 'Ctrl Shift R' },
    { label: 'Поиск по странице', cmd: 'find', hint: 'Ctrl F' },
    {
      label: tr(
        state.feedTabs !== false
          ? 'Выключить вкладки для профилей и поиска'
          : 'Включить вкладки для профилей и поиска',
      ),
      cmd: 'feedTabsToggle',
    },
    { label: 'Настройки', cmd: 'panel', hint: 'Ctrl ,' },
    { label: 'Чат сбоку', cmd: 'chat', hint: 'Ctrl Shift C' },
    { label: 'Картинки в чат', cmd: 'stickerPanel' },
    { label: 'Добавить картинки…', cmd: 'stickerAdd' },
    { label: 'Импорт папки как пак…', cmd: 'stickerAddPack' },
    { label: 'Папка картинок', cmd: 'stickerFolder' },
    { label: 'Стикеры TikTok', cmd: 'nativeStickers' },
    { label: 'Диагностика огоньков чата', cmd: 'streakDiagnose' },
    { label: 'Диагностика стикеров TikTok', cmd: 'stickerDiagnose' },
    { label: 'Тест отправки стикера TikTok', cmd: 'stickerTestSend' },
    { label: 'Менеджер плагинов', cmd: 'plugins', hint: 'Ctrl Shift E' },
    { label: 'Активные плагины', cmd: 'pluginsActive' },
    { label: 'Установить плагин из файла', cmd: 'pluginInstallFile' },
    { label: 'Документация по плагинам', cmd: 'pluginDocs' },
    { label: 'Правила публикации плагинов', cmd: 'pluginRules' },
    { label: 'Папка плагинов', cmd: 'pluginFolder' },
    { label: 'Регион и прокси', cmd: 'regionPanel' },
    { label: 'Обход DPI (экспериментально)', cmd: 'dpiToggle' },
    { label: 'DNS (DoH) для обхода', cmd: 'experimentalPanel' },
    { label: 'Окти (ИИ-агент)', cmd: 'aiAgentDrawer', hint: 'Ctrl Shift A' },
    { label: 'Настройки ИИ-агента «Окти»', cmd: 'aiAgentPanel' },
    { label: 'Мастер настройки', cmd: 'welcomeOpen' },
    { label: 'Язык', cmd: 'languagePanel' },
    { label: 'Снимок кадра', cmd: 'screenshot', hint: 'Ctrl Shift S' },
    { label: 'Снимок с аннотацией', cmd: 'screenshotAnnotate' },
    { label: 'Открыть в браузере', cmd: 'openInBrowser', hint: 'Ctrl Shift U' },
    { label: 'QR-код видео', cmd: 'qrVideo' },
    { label: 'Экспорт GIF', cmd: 'gifExport' },
    {
      label: tr((state.focus || {}).enabled ? 'Выключить фокус-режим' : 'Включить фокус-режим'),
      cmd: 'focusToggle',
    },
    { label: 'Амбиентный режим', cmd: 'ambientToggle' },
    { label: 'Экспорт архива (ZIP)', cmd: 'archiveExport' },
    { label: 'Импорт архива (ZIP, слияние)', cmd: 'archiveImport' },
    { label: 'Сохранить ролик в библиотеку', cmd: 'libraryAdd' },
    { label: 'Добавить в «Посмотреть позже»', cmd: 'libraryQueueAdd' },
    { label: 'Библиотека', cmd: 'libraryPanel' },
    { label: 'Статистика просмотра', cmd: 'statsPanel' },
    { label: 'Режим «только полоса»', cmd: 'barOnly' },
    { label: 'Выйти из режима «только полоса»', cmd: 'barExit' },
    { label: 'Кадр как на сайте', cmd: 'pictureFit', payload: 'auto' },
    { label: 'Вписать кадр', cmd: 'pictureFit', payload: 'contain' },
    { label: 'Заполнить окно', cmd: 'pictureFit', payload: 'cover' },
    { label: 'Улучшить картинку', cmd: 'pictureEnhance' },
    { label: 'Сбросить картинку', cmd: 'pictureReset' },
    {
      label: tr(
        state.subtitles?.enabled
          ? 'Выключить субтитры по умолчанию'
          : 'Включить субтитры по умолчанию',
      ),
      cmd: 'captionToggle',
    },
    { label: 'Клавиши и сочетания', cmd: 'keysPanel' },
    {
      label: tr(state.feedKeys ? 'Выключить клавиатурную ленту' : 'Включить клавиатурную ленту'),
      cmd: 'feedKeys',
    },
    { label: 'Звук вкл/выкл', cmd: 'mute', hint: 'Ctrl Shift M' },
    { label: 'Картинка в картинке', cmd: 'pip', hint: 'Ctrl Shift P' },
    { label: 'Следующее видео', cmd: 'feedNext', hint: 'Ctrl Shift →' },
    { label: 'Предыдущее видео', cmd: 'feedPrev', hint: 'Ctrl Shift ←' },
    { label: 'Автолистание в PiP', cmd: 'pipAuto' },
    { label: 'Адаптивный PiP', cmd: 'pipAdaptive' },
    { label: 'Выйти из PiP', cmd: 'pipClose', hint: 'Esc' },
    { label: 'Поверх всех окон', cmd: 'onTop', hint: 'Ctrl Shift O' },
    {
      label: tr(state.topbarHidden ? 'Показать верхнюю полосу' : 'Скрыть верхнюю полосу'),
      cmd: 'topbarToggle',
      hint: 'F9',
    },
    { label: 'Полный экран', cmd: 'fullscreen', hint: 'F11' },
    { label: 'Инструменты разработчика', cmd: 'devtools', hint: 'Ctrl Shift I' },
    { label: 'Папка загрузок', cmd: 'openDownloads' },
    { label: 'Скопировать диагностику', cmd: 'diagnosticsCopy' },
    { label: 'Сохранить логи…', cmd: 'logsSave' },
    { label: 'Открыть папку логов', cmd: 'logsFolder' },
    { label: 'Очистить логи', cmd: 'logsClear' },
    {
      label: tr(
        state.lowSpecMode ? 'Выключить режим для слабых ПК' : 'Включить режим для слабых ПК',
      ),
      cmd: 'lowSpecMode',
    },
    {
      label: tr(
        state.webCache !== false
          ? 'Выключить кэш элементов TikTok'
          : 'Включить кэш элементов TikTok',
      ),
      cmd: 'webCache',
    },
    { label: 'Очистить кэш элементов TikTok', cmd: 'webCacheClear' },
    {
      label: tr(
        state.updateChannel === 'dev' ? 'Канал обновлений: Стабильный' : 'Канал обновлений: Dev',
      ),
      cmd: 'updateChannel',
      payload: state.updateChannel === 'dev' ? 'stable' : 'dev',
    },
    { label: 'Проверить обновления', cmd: 'checkUpdates' },
    { label: 'О программе', cmd: 'about' },
    { label: 'Подписки', cmd: 'openUrl', payload: 'https://www.tiktok.com/following' },
    { label: 'Интересное', cmd: 'openUrl', payload: 'https://www.tiktok.com/explore' },
    { label: 'Выход', cmd: 'quit' },
  ];

  for (const rule of state.cosmetics) {
    items.push({
      label: tr(rule.enabled ? `Отключить «${tr(rule.label)}»` : `Включить «${tr(rule.label)}»`),
      cmd: 'cosmetic',
      payload: rule.id,
    });
  }

  for (const minutes of [15, 30, 60]) {
    items.push({ label: `Таймер сна: ${minutes} мин`, cmd: 'sleepTimer', payload: minutes });
  }
  items.push({ label: 'Таймер сна: до конца ролика', cmd: 'sleepMode', payload: 'end' });
  items.push({ label: 'Таймер сна: выключить', cmd: 'sleepTimer', payload: 0 });
  items.push({ label: 'Плавное затухание', cmd: 'sleepFade' });

  for (const speed of [0.5, 1, 1.5, 2]) {
    items.push({ label: `Скорость ${speed}×`, cmd: 'playerSpeed', payload: speed });
  }

  items.push(
    { label: 'Эквалайзер: речь', cmd: 'playerEqualizer', payload: 'speech' },
    { label: 'Эквалайзер: музыка', cmd: 'playerEqualizer', payload: 'music' },
    { label: 'Эквалайзер: выключить', cmd: 'playerEqualizer', payload: 'off' },
    { label: 'Моно для одного наушника', cmd: 'playerToggle', payload: 'mono' },
    { label: 'Выравнивание громкости', cmd: 'playerToggle', payload: 'normalize' },
    { label: 'Обновить аудиовыходы', cmd: 'audioDevices' },
  );

  items.push(
    { label: 'Запускать без звука', cmd: 'playerToggle', payload: 'startMuted' },
    { label: 'Повторять видео', cmd: 'playerToggle', payload: 'loop' },
    { label: 'Пауза в фоне', cmd: 'playerToggle', payload: 'pauseOnBlur' },
    {
      label: tr(state.adsSkip ? 'Выключить пропуск рекламы' : 'Включить пропуск рекламы'),
      cmd: 'adsSkip',
    },
  );

  items.push(
    {
      label: tr(state.notifications?.enabled ? 'Выключить уведомления' : 'Включить уведомления'),
      cmd: 'notifyToggle',
    },
    {
      label: tr(state.chat?.dock !== false ? 'Чат поверх ленты' : 'Чат поджимает ленту'),
      cmd: 'chatDock',
    },
    {
      label: tr(
        state.chat?.customUi !== false
          ? 'Переключить чат на веб-версию TikTok'
          : 'Включить кастомный интерфейс чата',
      ),
      cmd: 'chatCustomUi',
    },
  );

  for (const [index, text] of (Array.isArray(state.replies) ? state.replies : []).entries()) {
    const short = text.length > 48 ? `${text.slice(0, 47)}…` : text;
    items.push({ label: tr(`Быстрый ответ: ${short}`), cmd: 'replyInsert', payload: index });
  }

  if (state.region && state.region.proxy) {
    items.push({ label: 'Сбросить прокси', cmd: 'regionProxyClear' });
  }

  items.push(
    { label: 'Покадрово: −1 кадр', cmd: 'framePrev' },
    { label: 'Покадрово: +1 кадр', cmd: 'frameNext' },
    { label: 'Цикл A–B: поставить точку A', cmd: 'abLoopA' },
    { label: 'Цикл A–B: поставить точку B', cmd: 'abLoopB' },
    { label: 'Цикл A–B: сбросить', cmd: 'abLoopClear' },
    { label: 'Проверить внешний IP', cmd: 'regionCheckIp' },
    { label: 'Проверить связь с TikTok', cmd: 'regionTestProxy' },
    { label: 'Тема: как в системе', cmd: 'themeMode', payload: 'system' },
    { label: 'Тема: тёмная', cmd: 'themeMode', payload: 'dark' },
    {
      label: tr(state.themeAmoled ? 'AMOLED-режим: выключить' : 'AMOLED-режим: включить'),
      cmd: 'themeAmoled',
      payload: !state.themeAmoled,
    },
    {
      label: tr(
        state.themeRandomOnStart
          ? 'Новая тема при каждом запуске: выключить'
          : 'Новая тема при каждом запуске: включить',
      ),
      cmd: 'themeRandomOnStart',
      payload: !state.themeRandomOnStart,
    },
    ...(Array.isArray(api.themePalettes)
      ? api.themePalettes.map((palette) => ({
          label: `${tr('Палитра')}: ${tr(palette.label)}`,
          cmd: 'themePalette',
          payload: palette.id,
        }))
      : []),
    {
      label: `${tr('Палитра')}: ${tr('Свой цвет')}`,
      cmd: 'themePalette',
      payload: 'custom',
    },
    { label: 'Сбросить данные сайта…', cmd: 'regionResetData' },
  );

  for (const profile of state.profiles?.list || []) {
    if (profile.id === state.profiles?.active) continue;
    items.push({
      label: tr(`Переключить профиль: ${profile.name}`),
      cmd: 'profileSwitch',
      payload: profile.id,
    });
  }

  if (state.appimage && state.appimage.available) {
    items.push({
      label: state.appimage.installed
        ? 'Удалить из меню приложений'
        : 'Установить в меню приложений',
      cmd: 'appimageInstall',
    });
  }

  const plugins = state.plugins || {};
  for (const item of Array.isArray(plugins.items) ? plugins.items : []) {
    items.push({
      label: tr(
        item.enabled ? `Выключить плагин «${item.name}»` : `Включить плагин «${item.name}»`,
      ),
      cmd: 'pluginToggle',
      payload: item.id,
    });
  }
  for (const command of Array.isArray(plugins.commands) ? plugins.commands : []) {
    items.push({
      label: `${command.title} · ${command.pluginName}`,
      cmd: command.id,
    });
  }
  for (const row of Array.isArray(plugins.rows) ? plugins.rows : []) {
    items.push({
      label: `${row.label} · ${row.pluginName}`,
      cmd: row.id,
    });
  }

  const openTabs = Array.isArray(state.tabs?.items) ? state.tabs.items : [];
  if (openTabs.length > 0) {
    if (state.tabs?.activeId && state.tabs.activeId !== 'feed') {
      items.push({ label: 'Вернуться к ленте', cmd: 'tabReturnFeed' });
      items.push({ label: 'Закрыть вкладку', cmd: 'tabClose', hint: 'Ctrl W' });
    }
    items.push({ label: 'Закрыть все вкладки', cmd: 'tabCloseAll' });
  }

  return items;
}

function shortOmniboxText(value, max = 56) {
  const text = String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function omniboxHandleAction(handle) {
  const clean = String(handle || '')
    .trim()
    .replace(/^@+/, '');
  const profileUrl = `https://www.tiktok.com/@${clean}`;
  return [
    {
      label: tr('Открыть профиль @{0}').replace('{0}', clean),
      cmd: 'openUrl',
      payload: profileUrl,
      tabCmd: 'tabOpen',
      tabPayload: { url: profileUrl, title: `@${clean}` },
      badge: tr('Профиль'),
      dataLabel: true,
    },
    {
      label: tr('Открыть @{0} во вкладке').replace('{0}', clean),
      cmd: 'tabOpen',
      payload: { url: profileUrl, title: `@${clean}` },
      badge: tr('Вкладка'),
      dataLabel: true,
    },
  ];
}

function omniboxSearchActions(searchText) {
  const clean = shortOmniboxText(searchText, 48);
  return [
    {
      label: tr('Искать в TikTok: «{0}»').replace('{0}', clean),
      cmd: 'sideNavSearch',
      payload: searchText,
      tabCmd: 'sideNavSearch',
      tabPayload: { query: searchText, inTab: true },
      badge: tr('Поиск'),
      dataLabel: true,
    },
    {
      label: tr('Искать «{0}» во вкладке').replace('{0}', clean),
      cmd: 'sideNavSearch',
      payload: { query: searchText, inTab: true },
      badge: tr('Вкладка'),
      dataLabel: true,
    },
  ];
}

function omniboxTabRows(openTabs, query = '') {
  const rows = [];
  if (state.tabs?.activeId && state.tabs.activeId !== 'feed') {
    const feedLabel = tr('Лента');
    if (!query || feedLabel.toLowerCase().includes(query) || 'лента'.includes(query)) {
      rows.push({
        label: feedLabel,
        sublabel: state.tabs.feedUrl || '',
        badge: tr('Вкладка'),
        cmd: 'tabReturnFeed',
        dataLabel: Boolean(state.tabs.feedUrl),
      });
    }
  }
  for (const tab of openTabs) {
    const title = tab.title || tab.url || '';
    const haystack = `${title} ${tab.url || ''}`.toLowerCase();
    if (!query || haystack.includes(query)) {
      rows.push({
        label: title,
        sublabel: tab.url || '',
        badge: tr('Вкладка'),
        cmd: 'tabSwitch',
        payload: tab.id,
        dataLabel: true,
      });
    }
  }
  return rows;
}

function omniboxItems(rawQuery) {
  const trimmed = String(rawQuery || '').trim();
  const query = trimmed.toLowerCase();
  const commands = paletteItems();
  const openTabs = Array.isArray(state.tabs?.items) ? state.tabs.items : [];

  if (!trimmed) {
    return [...omniboxTabRows(openTabs), ...commands];
  }

  if (trimmed.startsWith('>')) {
    const cmdQuery = trimmed.slice(1).trim().toLowerCase();
    if (!cmdQuery) return commands;
    return commands.filter((item) => {
      const raw = item.label.toLowerCase();
      const translated = tr(item.label).toLowerCase();
      return translated.includes(cmdQuery) || raw.includes(cmdQuery);
    });
  }

  if (trimmed.startsWith('?')) {
    const searchText = trimmed.slice(1).trim();
    return searchText ? omniboxSearchActions(searchText) : [];
  }

  const results = [];

  const handleMatch = /^@([a-zA-Z0-9._]{1,64})$/.exec(trimmed);
  if (handleMatch) {
    results.push(...omniboxHandleAction(handleMatch[1]));
  }

  if (/^https?:\/\/(?:[^/]+\.)?tiktok\.com\//i.test(trimmed)) {
    results.push(
      {
        label: trimmed,
        badge: tr('Ссылка'),
        cmd: 'openUrl',
        payload: trimmed,
        tabCmd: 'tabOpen',
        tabPayload: { url: trimmed },
        dataLabel: true,
      },
      {
        label: tr('Открыть во вкладке'),
        sublabel: trimmed,
        badge: tr('Вкладка'),
        cmd: 'tabOpen',
        payload: { url: trimmed },
        dataLabel: true,
      },
    );
  }

  results.push(...omniboxTabRows(openTabs, query));

  for (const item of commands) {
    const raw = item.label.toLowerCase();
    const translated = tr(item.label).toLowerCase();
    if (translated.includes(query) || raw.includes(query)) {
      results.push(item);
    }
  }

  const notes = Array.isArray(state.creatorNotes) ? state.creatorNotes : [];
  let noteHits = 0;
  for (const entry of notes) {
    const tagsText = Array.isArray(entry.tags) ? entry.tags.map((tag) => `#${tag}`).join(' ') : '';
    const haystack = `${entry.author || ''} ${entry.note || ''} ${tagsText}`.toLowerCase();
    if (!haystack.includes(query)) continue;
    results.push({
      label: entry.author,
      sublabel: [tagsText, shortOmniboxText(entry.note, 64)].filter(Boolean).join(' · '),
      badge: tr('Автор'),
      cmd: 'creatorNoteOpen',
      payload: entry.author,
      tabCmd: 'creatorNoteOpen',
      tabPayload: { author: entry.author, inTab: true },
      dataLabel: true,
    });
    noteHits += 1;
    if (noteHits >= 6) break;
  }

  const bookmarks = Array.isArray(state.library?.items) ? state.library.items : [];
  const seenUrls = new Set();
  let bookmarkHits = 0;
  for (const item of bookmarks) {
    const tags = Array.isArray(item.tags) ? item.tags : [];
    const haystack =
      `${item.title || ''} ${item.author || ''} ${item.note || ''} ${tags.join(' ')} ${item.url || ''}`.toLowerCase();
    if (!haystack.includes(query)) continue;
    if (item.url) seenUrls.add(item.url);
    const authorText = item.author
      ? item.author.startsWith('@')
        ? item.author
        : `@${item.author}`
      : '';
    const timeText = item.time > 0 ? formatTime(item.time) : '';
    const tagsText = tags.length ? tags.map((tag) => `#${tag}`).join(' ') : '';
    results.push({
      label: item.title || authorText || item.url,
      sublabel: [authorText, timeText, tagsText, shortOmniboxText(item.note, 48)]
        .filter(Boolean)
        .join(' · '),
      badge: tr('Закладка'),
      cmd: 'libraryOpen',
      payload: item.id,
      tabCmd: 'libraryOpen',
      tabPayload: { id: item.id, inTab: true },
      dataLabel: true,
    });
    bookmarkHits += 1;
    if (bookmarkHits >= 6) break;
  }

  const historyItems = Array.isArray(state.history) ? state.history : [];
  let historyHits = 0;
  for (const entry of historyItems) {
    if (entry.url && seenUrls.has(entry.url)) continue;
    const haystack = `${entry.title || ''} ${entry.author || ''} ${entry.url || ''}`.toLowerCase();
    if (!haystack.includes(query)) continue;
    const authorText = entry.author
      ? entry.author.startsWith('@')
        ? entry.author
        : `@${entry.author}`
      : '';
    results.push({
      label: entry.title || authorText || entry.url,
      sublabel: authorText,
      badge: tr('История'),
      cmd: 'historyOpen',
      payload: entry.id,
      tabCmd: 'historyOpen',
      tabPayload: { id: entry.id, inTab: true },
      dataLabel: true,
    });
    historyHits += 1;
    if (historyHits >= 6) break;
  }

  if (results.length === 0 && trimmed.length >= 2 && !trimmed.startsWith('@')) {
    results.push(...omniboxSearchActions(trimmed));
  }

  return results;
}

let pluginOmniboxItems = [];
let pluginOmniboxQueryText = '';
let pluginOmniboxSeq = 0;
let pluginOmniboxTimer = null;

function mergePluginOmniboxItems(items, rawQuery) {
  const trimmed = String(rawQuery || '').trim();
  if (!trimmed || !pluginOmniboxItems.length || trimmed !== pluginOmniboxQueryText) return items;
  const pluginRows = pluginOmniboxItems.map((entry) => ({
    label: String(entry.label || ''),
    sublabel: entry.sublabel ? String(entry.sublabel) : undefined,
    badge: entry.badge ? String(entry.badge) : tr('Плагин'),
    hint: entry.hint ? String(entry.hint) : undefined,
    cmd: 'pluginOmniboxSelect',
    payload: {
      pluginId: entry.pluginId,
      providerId: entry.providerId,
      itemId: entry.id,
    },
    dataLabel: true,
  }));
  return [...pluginRows, ...items];
}

function schedulePluginOmniboxQuery(rawQuery) {
  clearTimeout(pluginOmniboxTimer);
  const trimmed = String(rawQuery || '').trim();
  if (!trimmed || !state.plugins?.hasOmniboxProviders || state.safeMode === true) {
    pluginOmniboxItems = [];
    pluginOmniboxQueryText = '';
    return;
  }
  const seq = ++pluginOmniboxSeq;
  pluginOmniboxTimer = setTimeout(async () => {
    try {
      const res = await window.octoPlugins?.action?.('omniboxQuery', { query: trimmed });
      if (seq !== pluginOmniboxSeq || !state.palette) return;
      if (String(el.paletteInput?.value || '').trim() !== trimmed) return;
      pluginOmniboxQueryText = trimmed;
      pluginOmniboxItems = Array.isArray(res?.items) ? res.items : [];
      paletteFiltered = mergePluginOmniboxItems(
        omniboxItems(el.paletteInput.value),
        el.paletteInput.value,
      );
      if (paletteIndex >= paletteFiltered.length) {
        paletteIndex = Math.max(0, paletteFiltered.length - 1);
      }
      renderPaletteList();
    } catch {
      /* провайдер омнибокса не ответил */
    }
  }, 80);
}

function renderPaletteList() {
  el.paletteList.replaceChildren();

  if (!paletteFiltered.length) {
    el.paletteInput.removeAttribute('aria-activedescendant');
    const empty = document.createElement('div');
    empty.className = 'palette-empty';
    empty.textContent = 'Ничего не найдено';
    el.paletteList.append(empty);
    return;
  }

  paletteFiltered.forEach((item, index) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.id = `paletteOpt-${index}`;
    row.className = `palette-item${index === paletteIndex ? ' is-active' : ''}`;
    row.dataset.index = String(index);
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(index === paletteIndex));

    if (item.sublabel || item.badge) {
      const main = document.createElement('span');
      main.className = 'palette-item-main';

      const title = document.createElement('span');
      title.className = 'palette-item-title';
      if (item.dataLabel) title.setAttribute('data-i18n-skip', '');
      title.textContent = item.label;
      main.append(title);

      if (item.sublabel) {
        const sub = document.createElement('span');
        sub.className = 'palette-item-sub';
        sub.setAttribute('data-i18n-skip', '');
        sub.textContent = item.sublabel;
        main.append(sub);
      }

      row.append(main);

      const meta = document.createElement('span');
      meta.className = 'palette-item-meta';
      if (item.badge) {
        const badge = document.createElement('span');
        badge.className = 'palette-badge';
        badge.textContent = item.badge;
        meta.append(badge);
      }
      if (item.hint) {
        const kbd = document.createElement('kbd');
        kbd.textContent = item.hint;
        meta.append(kbd);
      }
      row.append(meta);
    } else {
      const label = document.createElement('span');
      label.textContent = item.label;
      row.append(label);

      if (item.hint) {
        const kbd = document.createElement('kbd');
        kbd.textContent = item.hint;
        row.append(kbd);
      }
    }

    el.paletteList.append(row);
  });

  const active = el.paletteList.children[paletteIndex];
  if (active && active.id) {
    el.paletteInput.setAttribute('aria-activedescendant', active.id);
  } else {
    el.paletteInput.removeAttribute('aria-activedescendant');
  }
  if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
}

function filterPalette() {
  const raw = el.paletteInput.value;
  paletteFiltered = mergePluginOmniboxItems(omniboxItems(raw), raw);

  if (paletteIndex >= paletteFiltered.length) {
    paletteIndex = Math.max(0, paletteFiltered.length - 1);
  }
  renderPaletteList();
  schedulePluginOmniboxQuery(raw);
}

function movePalette(delta) {
  if (!paletteFiltered.length) return;
  paletteIndex = (paletteIndex + delta + paletteFiltered.length) % paletteFiltered.length;
  renderPaletteList();
}

function activatePalette(index, { inTab = false } = {}) {
  const item = paletteFiltered[index];
  if (!item) return;
  api.cmd('palette');
  if (item.cmd === 'pluginOmniboxSelect') {
    window.octoPlugins
      ?.action?.('omniboxSelect', { ...(item.payload || {}), inTab })
      .catch(() => {});
    return;
  }
  if (inTab && item.tabCmd) {
    api.cmd(item.tabCmd, item.tabPayload);
    return;
  }
  if (inTab && item.cmd === 'openUrl' && typeof item.payload === 'string') {
    api.cmd('openUrl', { url: item.payload, inTab: true });
    return;
  }
  api.cmd(item.cmd, item.payload);
}

function renderPalette() {
  el.palette.hidden = !state.palette;
  el.paletteInput.setAttribute('aria-expanded', String(Boolean(state.palette)));

  if (state.palette && !paletteWasOpen) {
    el.paletteInput.value = '';
    paletteIndex = 0;
    filterPalette();
    el.paletteInput.focus();
  } else if (!state.palette && paletteWasOpen) {
    el.paletteInput.removeAttribute('aria-activedescendant');
    el.paletteInput.blur();
  }

  paletteWasOpen = Boolean(state.palette);
}

function renderPlayer() {
  const player = state.player || { speed: 1 };
  for (const button of el.panel.querySelectorAll('[data-player-speed]')) {
    const value = Number(button.dataset.playerSpeed);
    const active = Math.abs(value - Number(player.speed || 1)) < 0.001;
    button.classList.toggle('is-on', active);
    button.setAttribute('aria-pressed', String(active));
  }

  // Пока пользователь тянет ползунок, не перебиваем его значениями из main.
  if (document.activeElement !== el.volumeRange) {
    const volume = player.volume === undefined ? 1 : Number(player.volume);
    const percent = Math.round(Math.min(2, Math.max(0, volume || 0)) * 100);
    el.volumeRange.value = String(percent);
    paintVolume(percent);
  }

  if (document.activeElement !== el.eqSelect) {
    el.eqSelect.value = player.equalizer || 'off';
  }

  setSwitch(el.rowStartMuted, player.startMuted);
  setSwitch(el.rowStickySpeed, player.stickySpeed !== false);
  setSwitch(el.rowLoop, player.loop);
  const ab = state.abLoop || {};
  if (ab.enabled && ab.a !== null && ab.b !== null) {
    el.abLoopValue.textContent = `${formatTime(ab.a)} – ${formatTime(ab.b)}`;
  } else if (ab.a !== null) {
    el.abLoopValue.textContent = `A: ${formatTime(ab.a)}`;
  } else if (ab.b !== null) {
    el.abLoopValue.textContent = `B: ${formatTime(ab.b)}`;
  } else {
    el.abLoopValue.textContent = 'Выкл';
  }
  setSwitch(el.rowPauseBlur, player.pauseOnBlur);
  setSwitch(el.rowMono, player.mono);
  setSwitch(el.rowNormalize, player.normalize);
  setSwitch(el.rowKeepAwake, state.keepAwake);
  el.idlePauseSelect.value = String(Number(state.idlePause) || 0);
  renderAudioSinks(player);

  const hardware = state.hardwareVideo || { enabled: false, supported: false };
  el.rowHardwareVideo.hidden = !hardware.supported;
  el.hardwareVideoNote.hidden = !hardware.supported;
  setSwitch(el.rowHardwareVideo, hardware.enabled);

  const quality = state.videoQuality || {};
  const width = Math.max(0, Number(quality.width) || 0);
  const height = Math.max(0, Number(quality.height) || 0);
  const bitrate = Math.max(0, Number(quality.bitrate) || 0);
  if (!width || !height) {
    el.videoQualityValue.textContent = '—';
  } else if (bitrate > 0) {
    const mbps = (bitrate / 1000).toFixed(1).replace('.', ',');
    el.videoQualityValue.textContent = `${width}×${height} · ~${mbps} ${tr('Мбит/с')}`;
  } else {
    el.videoQualityValue.textContent = `${width}×${height}`;
  }
  el.videoHevcValue.textContent = quality.hevc ? tr('поддерживается') : tr('не поддерживается');
}

let sinkSignature = '';

/** Список аудиовыходов приходит из страницы: в main нет mediaDevices. */
function renderAudioSinks(player) {
  const devices = Array.isArray(state.audioDevices) ? state.audioDevices : [];
  const selected = typeof player.sinkId === 'string' ? player.sinkId : '';
  const signature = `${state.language || 'ru'}#${selected}#${devices.map((device) => `${device.id}:${device.label}`).join('|')}`;
  if (signature === sinkSignature) return;
  sinkSignature = signature;

  const label = (index) => tr('Выход {0}').replace('{0}', String(index + 1));
  const options = [{ id: '', label: 'Системный вывод', skip: false }];
  devices.forEach((device, index) => {
    options.push({ id: device.id, label: device.label || label(index), skip: true });
  });
  // Выбранного устройства может уже не быть в системе — не подменяем его чужим.
  if (selected && !options.some((item) => item.id === selected)) {
    options.push({ id: selected, label: 'Выбранное устройство', skip: false });
  }

  el.audioSinkSelect.replaceChildren(
    ...options.map((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      option.selected = item.id === selected;
      if (item.skip) option.dataset.i18nSkip = '1';
      return option;
    }),
  );
  el.audioSinkSelect.value = selected;
}

/** Редактор горячих клавиш: профили, строки команд и подсветка конфликтов. */
function renderKeymap() {
  const keymap = state.keymap || { profile: 'default', profiles: [], rows: [] };
  const profiles = Array.isArray(keymap.profiles) ? keymap.profiles : [];
  const rows = Array.isArray(keymap.rows) ? keymap.rows : [];

  const profileSignature = `${keymap.profile}#${profiles
    .map((profile) => `${profile.id}:${profile.label}`)
    .join('|')}`;
  if (profileSignature !== keymapProfileSignature) {
    keymapProfileSignature = profileSignature;
    el.keymapProfile.replaceChildren(
      ...profiles.map((profile) => {
        const option = document.createElement('option');
        option.value = profile.id;
        option.textContent = profile.label;
        option.selected = profile.id === keymap.profile;
        return option;
      }),
    );
    el.keymapProfile.value = keymap.profile;
  }

  setSwitch(el.rowFeedKeys, state.feedKeys !== false);

  const signature = `${capturing || ''}#${rows.map((row) => `${row.id}:${row.keys}`).join('|')}`;
  if (signature === keymapSignature) return;
  keymapSignature = signature;

  const counts = new Map();
  for (const row of rows) {
    if (!row.keys) continue;
    counts.set(row.keys, (counts.get(row.keys) || 0) + 1);
  }

  el.keymapRows.replaceChildren(
    ...rows.map((row) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'keymap-row';
      button.dataset.keymap = row.id;
      button.classList.toggle('is-capturing', capturing === row.id);
      button.classList.toggle('is-conflict', Boolean(row.keys) && (counts.get(row.keys) || 0) > 1);

      const label = document.createElement('span');
      label.className = 'keymap-label';
      label.textContent = row.label;

      const key = document.createElement('kbd');
      key.className = 'keymap-key';
      key.textContent = capturing === row.id ? 'Нажмите сочетание…' : row.keys || 'Не назначено';

      button.append(label, key);
      return button;
    }),
  );
}

/** Картинка и субтитры: ползунки, «вписать/заполнить» и тумблеры. */
function renderPicture() {
  const player = state.player || {};
  const subtitles = state.subtitles || {};

  if (document.activeElement !== el.brightnessRange) {
    el.brightnessRange.value = String(Math.round(player.brightness ?? 100));
  }
  paintRange(el.brightnessRange, el.brightnessValue, Number(el.brightnessRange.value));

  if (document.activeElement !== el.contrastRange) {
    el.contrastRange.value = String(Math.round(player.contrast ?? 100));
  }
  paintRange(el.contrastRange, el.contrastValue, Number(el.contrastRange.value));

  if (document.activeElement !== el.sharpnessRange) {
    el.sharpnessRange.value = String(Math.round(player.sharpness ?? 0));
  }
  paintRange(el.sharpnessRange, el.sharpnessValue, Number(el.sharpnessRange.value));

  if (document.activeElement !== el.warmthRange) {
    el.warmthRange.value = String(Math.round(player.warmth ?? 0));
  }
  paintRange(el.warmthRange, el.warmthValue, Number(el.warmthRange.value));

  if (document.activeElement !== el.captionSizeRange) {
    el.captionSizeRange.value = String(Math.round(subtitles.size ?? 100));
  }
  paintRange(el.captionSizeRange, el.captionSizeValue, Number(el.captionSizeRange.value));

  const fit = player.fit === 'contain' || player.fit === 'cover' ? player.fit : 'auto';
  for (const button of el.panel.querySelectorAll('[data-picture-fit]')) {
    const active = button.dataset.pictureFit === fit;
    button.classList.toggle('is-on', active);
    button.setAttribute('aria-pressed', String(active));
  }

  setSwitch(el.rowCaptions, subtitles.enabled);
  setSwitch(el.rowCaptionBg, subtitles.background !== false);
  setSwitch(el.rowCaptionOutline, subtitles.outline !== false);

  el.videoDateValue.textContent = state.videoDate || '—';
}

let qrSignature = '';

/** QR рисуем на canvas: CSP не нужно расширять ради картинки из data:. */
function renderQr() {
  const qr = state.qr;
  el.qrCard.hidden = !qr;
  if (!qr) {
    qrSignature = '';
    return;
  }

  el.qrUrl.textContent = qr.url;
  const signature = `${qr.url}#${qr.count}`;
  if (signature === qrSignature) return;
  qrSignature = signature;

  const canvas = el.qrCanvas;
  const context = canvas.getContext('2d');
  if (!context) return;

  const size = canvas.width;
  const cell = size / qr.count;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#000000';
  for (let y = 0; y < qr.count; y += 1) {
    const row = qr.rows[y] || '';
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== '1') continue;
      context.fillRect(
        Math.floor(x * cell),
        Math.floor(y * cell),
        Math.ceil(cell),
        Math.ceil(cell),
      );
    }
  }
}

/** Компактный пульт: без сайта и видео, только управление. */
function renderBar() {
  const bar = Boolean(state.barOnly);
  document.body.classList.toggle('is-bar', bar);
  el.baronly.hidden = !bar;
  if (!bar) return;

  const baseTitle = prettyTitle(state.title);
  el.barTitle.textContent =
    toastText ||
    (window.octoUiCustom
      ? window.octoUiCustom.getPageTitle('baronly', baseTitle, state.uiCustom)
      : baseTitle);
  el.barTitle.classList.toggle('is-toast', Boolean(toastText));
  el.barPlay.classList.toggle('is-playing', Boolean(state.playing));
  el.barPlay.title = state.playing ? 'Пауза' : 'Играть';
  el.barPlay.setAttribute('aria-label', state.playing ? 'Пауза' : 'Играть');
  el.barMute.classList.toggle('is-on', Boolean(state.muted));
  el.barMute.setAttribute('aria-pressed', String(Boolean(state.muted)));

  if (document.activeElement !== el.barVolume) {
    const percent = Math.round(Math.min(2, Math.max(0, Number(state.player?.volume ?? 1))) * 100);
    el.barVolume.value = String(percent);
    paintBarVolume(percent);
  }
}

/** Полоска ширины чата: видна только когда чат открыт и не в PiP/полосе. */
function renderChatHandle() {
  const chat = state.chat || {};
  const visible = Boolean(chat.open) && !state.pip && !state.barOnly && !state.chromeHidden;
  el.chatResize.hidden = !visible;
  if (!visible) return;
  if (chatDrag) return; // во время перетаскивания позицией управляет pointermove
  el.chatResize.style.left = `${chatLeftOffset() + clampChatWidth(chat.width || 420)}px`;
}

function renderNotifications() {
  const settings = state.notifications || {};
  setSwitch(el.rowNotify, settings.enabled);
  setSwitch(el.rowNotifyQuiet, settings.quietFocused !== false);
  setSwitch(el.rowNotifyDnd, settings.dnd);

  if (document.activeElement !== el.notifyFrom) {
    el.notifyFrom.value = settings.dndFrom || '23:00';
  }
  if (document.activeElement !== el.notifyTo) {
    el.notifyTo.value = settings.dndTo || '08:00';
  }
}

function renderReplies() {
  const replies = Array.isArray(state.replies) ? state.replies : [];
  if (document.activeElement === el.repliesInput) return;
  const text = replies.join('\n');
  if (el.repliesInput.value !== text) el.repliesInput.value = text;
}

let librarySignature = '';
let statsSignature = '';

function tagColorIndex(tag) {
  let hash = 0;
  const text = String(tag || '').toLowerCase();
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return hash % 6;
}

function createLibraryItem(item, inQueue) {
  const wrapper = document.createElement('div');
  wrapper.className = 'library-item';
  wrapper.dataset.id = item.id;

  const head = document.createElement('div');
  head.className = 'library-head';

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'library-open';
  open.dataset.libraryOpen = '1';
  open.dataset.i18nSkip = '1';
  open.textContent = item.title || item.url;

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'library-remove';
  remove.dataset.libraryRemove = '1';
  remove.title = 'Удалить';
  remove.setAttribute('aria-label', 'Удалить');
  remove.textContent = '×';

  head.append(open, remove);

  const meta = document.createElement('div');
  meta.className = 'library-meta';
  meta.dataset.i18nSkip = '1';
  meta.textContent = [item.author ? `@${item.author}` : '', formatTime(item.time)]
    .filter(Boolean)
    .join(' · ');

  const itemTags = Array.isArray(item.tags) ? item.tags : [];
  let tagsRow = null;
  if (itemTags.length) {
    tagsRow = document.createElement('div');
    tagsRow.className = 'library-item-tags';
    tagsRow.append(
      ...itemTags.map((tag) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `library-tag library-tag--c${tagColorIndex(tag)}${
          activeLibraryTag === tag.toLowerCase() ? ' is-active' : ''
        }`;
        chip.dataset.libraryTagFilter = tag.toLowerCase();
        chip.dataset.i18nSkip = '1';
        chip.textContent = `#${tag}`;
        return chip;
      }),
    );
  }

  const note = document.createElement('input');
  note.type = 'text';
  note.className = 'library-note';
  note.dataset.libraryNote = '1';
  note.placeholder = 'Заметка';
  note.setAttribute('aria-label', 'Заметка');
  note.value = item.note || '';

  const tagsInput = document.createElement('input');
  tagsInput.type = 'text';
  tagsInput.className = 'library-note library-tags-input';
  tagsInput.dataset.libraryTags = '1';
  tagsInput.placeholder = 'Теги через запятую';
  tagsInput.setAttribute('aria-label', 'Теги через запятую');
  tagsInput.value = itemTags.join(', ');

  const actions = document.createElement('div');
  actions.className = 'library-actions';

  const queue = document.createElement('button');
  queue.type = 'button';
  queue.className = `library-chip${inQueue ? ' is-on' : ''}`;
  queue.dataset.libraryQueue = '1';
  queue.textContent = inQueue ? 'Из очереди' : 'В очередь';
  queue.setAttribute('aria-pressed', String(inQueue));
  actions.append(queue);

  if (item.hasLocalFile) {
    const offline = document.createElement('button');
    offline.type = 'button';
    offline.className = 'library-chip library-chip--offline';
    offline.dataset.libraryOffline = '1';
    offline.textContent = 'Оффлайн';
    actions.append(offline);
  }

  wrapper.append(head, meta);
  if (tagsRow) wrapper.append(tagsRow);
  wrapper.append(note, tagsInput, actions);
  return wrapper;
}

function renderLibraryTagsBar(items) {
  if (!el.libraryTagsBar) return;
  const counts = new Map();
  for (const item of items) {
    for (const tag of Array.isArray(item.tags) ? item.tags : []) {
      const key = tag.toLowerCase();
      const prev = counts.get(key) || { key, label: tag, count: 0 };
      prev.count += 1;
      counts.set(key, prev);
    }
  }
  if (activeLibraryTag && !counts.has(activeLibraryTag)) {
    activeLibraryTag = '';
  }
  if (counts.size === 0) {
    el.libraryTagsBar.hidden = true;
    el.libraryTagsBar.replaceChildren();
    return;
  }
  el.libraryTagsBar.hidden = false;
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = `library-tag${activeLibraryTag ? '' : ' is-active'}`;
  allBtn.dataset.libraryTag = '';
  allBtn.textContent = 'Все';

  const sorted = [...counts.values()].sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  el.libraryTagsBar.replaceChildren(
    allBtn,
    ...sorted.map((entry) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `library-tag library-tag--c${tagColorIndex(entry.label)}${
        activeLibraryTag === entry.key ? ' is-active' : ''
      }`;
      btn.dataset.libraryTag = entry.key;
      btn.dataset.i18nSkip = '1';
      btn.textContent = `#${entry.label} · ${entry.count}`;
      return btn;
    }),
  );
}

function renderLibrary() {
  const library = state.library || { items: [], queue: [] };
  const items = Array.isArray(library.items) ? library.items : [];
  const queue = new Set(Array.isArray(library.queue) ? library.queue : []);
  const query = el.librarySearch.value.trim().toLowerCase();

  renderLibraryTagsBar(items);

  const visible = items.filter((item) => {
    const tags = Array.isArray(item.tags) ? item.tags : [];
    if (activeLibraryTag && !tags.some((t) => t.toLowerCase() === activeLibraryTag)) {
      return false;
    }
    if (!query) return true;
    return `${item.title} ${item.author} ${item.note} ${tags.join(' ')}`
      .toLowerCase()
      .includes(query);
  });

  el.libraryEmpty.hidden = visible.length > 0;
  el.libraryEmpty.textContent = items.length
    ? 'Ничего не найдено'
    : 'Пока пусто: сохраните ролик кнопкой выше.';

  const signature = `${state.language || 'ru'}#${activeLibraryTag}#${query}#${visible
    .map(
      (item) =>
        `${item.id}:${item.note}:${(item.tags || []).join(',')}:${item.title}:${
          item.hasLocalFile ? 1 : 0
        }:${queue.has(item.id) ? 1 : 0}`,
    )
    .join('|')}`;
  if (signature === librarySignature) return;
  librarySignature = signature;

  el.libraryList.replaceChildren(
    ...visible.map((item) => createLibraryItem(item, queue.has(item.id))),
  );
}

let historySignature = '';
let creatorNotesSignature = '';
let profilesSignature = '';

function renderProfiles() {
  const profiles = state.profiles || { active: 'default', list: [] };
  const list = Array.isArray(profiles.list) ? profiles.list : [];
  const signature = `${profiles.active}#${list.map((p) => `${p.id}:${p.name}`).join('|')}`;
  el.btnProfileDelete.disabled = !profiles.active || profiles.active === 'default';
  if (signature === profilesSignature) return;
  profilesSignature = signature;

  el.profileSelect.replaceChildren(
    ...list.map((item) => {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.name;
      if (item.id !== 'default') opt.dataset.i18nSkip = '1';
      opt.selected = item.id === profiles.active;
      return opt;
    }),
  );
  el.profileSelect.value = profiles.active || 'default';
}

function renderHistory() {
  const list = Array.isArray(state.history) ? state.history : [];
  const query = el.historySearch.value.trim().toLowerCase();
  const visible = list
    .filter((item) => {
      if (!query) return true;
      return `${item.title} ${item.author}`.toLowerCase().includes(query);
    })
    .slice(0, 60);

  el.historyEmpty.hidden = visible.length > 0;
  el.historyEmpty.textContent = list.length
    ? 'Ничего не найдено'
    : 'История просмотров пока пуста.';

  const signature = `${state.language || 'ru'}#${query}#${visible.map((item) => `${item.id}:${item.title}`).join('|')}`;
  if (signature === historySignature) return;
  historySignature = signature;

  el.historyList.replaceChildren(
    ...visible.map((item) => {
      const row = document.createElement('div');
      row.className = 'library-item';
      row.dataset.id = item.id;

      const head = document.createElement('div');
      head.className = 'library-head';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'library-open';
      openBtn.dataset.historyOpen = '1';
      openBtn.dataset.i18nSkip = '1';
      openBtn.textContent = item.title || item.author || item.url;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'library-remove';
      removeBtn.dataset.historyRemove = '1';
      removeBtn.setAttribute('aria-label', tr('Удалить'));
      removeBtn.textContent = '×';

      head.append(openBtn, removeBtn);

      if (item.author) {
        const meta = document.createElement('div');
        meta.className = 'library-meta';
        meta.dataset.i18nSkip = '1';
        meta.textContent = `@${item.author}`;
        row.append(head, meta);
      } else {
        row.append(head);
      }
      return row;
    }),
  );
}

function renderCreatorNotes() {
  const list = Array.isArray(state.creatorNotes) ? state.creatorNotes : [];
  const signature = `${state.language || 'ru'}#${list
    .map((item) => `${item.author}:${item.note}:${(item.tags || []).join(',')}`)
    .join('|')}`;
  if (signature === creatorNotesSignature) return;
  creatorNotesSignature = signature;

  el.creatorNotesList.replaceChildren(
    ...list.map((item) => {
      const row = document.createElement('div');
      row.className = 'library-item';
      row.dataset.author = item.author;

      const head = document.createElement('div');
      head.className = 'library-head';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'library-open';
      openBtn.dataset.creatorOpen = '1';
      openBtn.dataset.i18nSkip = '1';
      openBtn.textContent = item.author;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'library-remove';
      removeBtn.dataset.creatorRemove = '1';
      removeBtn.setAttribute('aria-label', tr('Удалить'));
      removeBtn.textContent = '×';

      head.append(openBtn, removeBtn);
      row.append(head);

      const details = [
        ...(Array.isArray(item.tags) && item.tags.length
          ? [item.tags.map((t) => `#${t}`).join(' ')]
          : []),
        ...(item.note ? [item.note] : []),
      ].join(' · ');
      if (details) {
        const meta = document.createElement('div');
        meta.className = 'library-meta';
        meta.dataset.i18nSkip = '1';
        meta.textContent = details;
        row.append(meta);
      }
      return row;
    }),
  );
}

function renderStats() {
  const stats = state.stats || {};
  const today = stats.today || { minutes: 0, videos: 0 };
  const week = stats.week || { minutes: 0, videos: 0 };
  const authors = Array.isArray(stats.topAuthors) ? stats.topAuthors : [];

  el.statsToday.textContent = String(Number(today.minutes) || 0);
  el.statsTodayVideos.textContent = String(Number(today.videos) || 0);
  el.statsWeek.textContent = String(Number(week.minutes) || 0);
  el.statsWeekVideos.textContent = String(Number(week.videos) || 0);

  const signature = authors.map((author) => `${author.name}:${author.videos}`).join('|');
  el.statsEmpty.hidden = authors.length > 0;
  if (signature === statsSignature) return;
  statsSignature = signature;

  el.statsAuthors.replaceChildren(
    ...authors.map((author) => {
      const row = document.createElement('div');
      row.className = 'library-item';

      const head = document.createElement('div');
      head.className = 'library-head';

      const name = document.createElement('span');
      name.className = 'library-open';
      name.dataset.i18nSkip = '1';
      name.textContent = `@${author.name}`;

      const count = document.createElement('span');
      count.className = 'library-chip';
      count.dataset.i18nSkip = '1';
      count.textContent = String(author.videos);

      head.append(name, count);
      row.append(head);
      return row;
    }),
  );
}

let adsSignature = '';

/** Фильтры, пропуск рекламы и настройки загрузок. */
function renderFiltersSettings() {
  const filters = state.filters || {};
  setSwitch(el.rowFilters, filters.enabled === true);
  setSwitch(el.rowFilterHideLive, filters.hideLive === true);
  setSwitch(el.rowFilterHidePhoto, filters.hidePhoto === true);

  if (document.activeElement !== el.filterMinDuration) {
    el.filterMinDuration.value = String(Number(filters.minDuration) || 0);
  }
  if (document.activeElement !== el.filterMaxDuration) {
    el.filterMaxDuration.value = String(Number(filters.maxDuration) || 0);
  }

  const fill = (field, list) => {
    if (document.activeElement === field) return;
    const text = (Array.isArray(list) ? list : []).join('\n');
    if (field.value !== text) field.value = text;
  };
  fill(el.filterKeywords, filters.keywords);
  fill(el.filterHashtags, filters.hashtags);
  fill(el.filterAuthors, filters.authors);

  setSwitch(el.rowAdsPip, state.adsInPip !== false);
  el.adsCount.textContent = String(Number(state.adsSkipped) || 0);

  const journal = Array.isArray(state.adJournal) ? state.adJournal : [];
  const signature = journal.join('|');
  if (signature !== adsSignature) {
    adsSignature = signature;
    el.adsJournal.replaceChildren(
      ...journal.map((at) => {
        const date = new Date(Number(at) || Date.now());
        const item = document.createElement('span');
        item.className = 'ad-journal-item';
        item.textContent = `${String(date.getHours()).padStart(2, '0')}:${String(
          date.getMinutes(),
        ).padStart(2, '0')}`;
        item.title = date.toLocaleString();
        return item;
      }),
    );
  }

  const naming = state.downloadNaming || {};
  setSwitch(el.rowDownloadAuto, naming.auto === true);
  setSwitch(el.rowDownloadFolder, naming.folderPerAuthor === true);
  if (document.activeElement !== el.downloadTemplate) {
    el.downloadTemplate.value = naming.template || '{author}-{date}-{title}';
  }
  if (document.activeElement !== el.downloadLimit) {
    el.downloadLimit.value = String(Number(naming.limit) || 2);
  }

  const gif = state.gif || {};
  if (document.activeElement !== el.gifDuration) {
    el.gifDuration.value = String(Number(gif.duration) || 3);
  }
  if (document.activeElement !== el.gifFps) {
    el.gifFps.value = String(Number(gif.fps) || 10);
  }
  if (document.activeElement !== el.gifWidth) {
    el.gifWidth.value = String(Number(gif.width) || 480);
  }
}

let languageSignature = '';
let siteLanguageSignature = '';

function fillLanguageSelect(select, items, selected, native) {
  select.replaceChildren(
    ...(Array.isArray(items) ? items : []).map((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      option.selected = item.id === selected;
      // Названия языков принято показывать на самом языке, не переводим.
      if (native || item.id !== 'auto') option.dataset.i18nSkip = '1';
      return option;
    }),
  );
  select.value = selected;
}

function renderLanguages() {
  const languages = Array.isArray(state.languages) ? state.languages : [];
  const siteLanguages = Array.isArray(state.siteLanguages) ? state.siteLanguages : [];
  const selected = state.language || 'ru';
  const selectedSite = state.siteLanguage || 'auto';

  const signature = `${selected}#${languages.map((item) => `${item.id}:${item.label}`).join('|')}`;
  if (signature !== languageSignature) {
    languageSignature = signature;
    fillLanguageSelect(el.appLanguageSelect, languages, selected, true);
  }

  const siteSignature = `${selectedSite}#${siteLanguages
    .map((item) => `${item.id}:${item.label}`)
    .join('|')}`;
  if (siteSignature !== siteLanguageSignature) {
    siteLanguageSignature = siteSignature;
    fillLanguageSelect(el.siteLanguageSelect, siteLanguages, selectedSite, false);
  }
}

let loadedFontKey = '';
let loadedFontFace = null;
const ONEST_STACK = "'Onest', var(--ui-font-fallback)";
const GOOGLE_SANS_STACK =
  "'Google Sans', 'Google Sans Flex', 'Google Sans Medium', var(--ui-font-fallback)";
let lastAppliedUiFontKey = '';

function applyUiFontCss(font) {
  const preset = (font && font.preset) || 'onest';
  const cacheKey =
    preset === 'custom-name'
      ? `name:${font?.family || ''}`
      : preset === 'custom-file'
        ? `file:${font?.fileName || ''}:${font?.dataBase64 ? font.dataBase64.length : 0}:${font?.dataBase64 ? font.dataBase64.slice(0, 32) : ''}`
        : preset;
  if (cacheKey === lastAppliedUiFontKey) return;
  const root = document.documentElement.style;

  if (preset === 'google-sans-medium') {
    lastAppliedUiFontKey = cacheKey;
    root.setProperty('--ui-font', GOOGLE_SANS_STACK);
    return;
  }
  if (preset === 'inter') {
    lastAppliedUiFontKey = cacheKey;
    root.setProperty('--ui-font', 'var(--ui-font-fallback)');
    return;
  }
  if (preset === 'system') {
    lastAppliedUiFontKey = cacheKey;
    root.setProperty(
      '--ui-font',
      "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    );
    return;
  }
  if (preset === 'custom-name' && font.family) {
    lastAppliedUiFontKey = cacheKey;
    root.setProperty('--ui-font', `'${font.family}', var(--ui-font-fallback)`);
    return;
  }
  if (preset === 'custom-file' && font.dataBase64) {
    const key = `${font.fileName || ''}:${font.dataBase64.length}:${font.dataBase64.slice(0, 32)}`;
    if (key === loadedFontKey) {
      lastAppliedUiFontKey = cacheKey;
      root.setProperty('--ui-font', "'OctoCustomFont', var(--ui-font-fallback)");
      return;
    }
    try {
      const bin = window.atob(font.dataBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const face = new window.FontFace('OctoCustomFont', bytes);
      lastAppliedUiFontKey = cacheKey;
      face
        .load()
        .then((ready) => {
          if (loadedFontFace) document.fonts.delete(loadedFontFace);
          document.fonts.add(ready);
          loadedFontFace = ready;
          loadedFontKey = key;
          root.setProperty('--ui-font', "'OctoCustomFont', var(--ui-font-fallback)");
        })
        .catch(() => {
          lastAppliedUiFontKey = '';
          root.setProperty('--ui-font', ONEST_STACK);
        });
    } catch {
      /* некорректные данные шрифта — остаётся шрифт по умолчанию */
    }
    return;
  }

  lastAppliedUiFontKey = cacheKey;
  root.setProperty('--ui-font', ONEST_STACK);
}

function renderUiFont() {
  const font = state.uiFont || { preset: 'onest', family: '', fileName: '' };
  applyUiFontCss(font);
  const effectivePreset = pendingFontPreset || font.preset || 'onest';

  if (document.activeElement !== el.uiFontSelect) {
    el.uiFontSelect.value = effectivePreset;
  }
  el.uiFontCustomNameRow.hidden = effectivePreset !== 'custom-name';
  el.uiFontCustomFileRow.hidden = effectivePreset !== 'custom-file';

  if (document.activeElement !== el.uiFontNameInput && font.family) {
    el.uiFontNameInput.value = font.family;
  }
  el.uiFontFileName.textContent = font.fileName || tr('Файл не выбран');
}

function renderLoadingScreen() {
  if (!el.loadingScreen) return;
  const chatOffset =
    state.chat?.open && state.chat?.dock !== false ? clampChatWidth(state.chat.width) + 6 : 0;
  el.loadingScreen.style.setProperty('--loading-left', `${sideNavLeftOffset() + chatOffset}px`);
  el.loadingScreen.hidden =
    state.viewLoading !== true ||
    state.offline === true ||
    Boolean(state.welcome?.open) ||
    Boolean(state.ambient) ||
    Boolean(state.pip) ||
    Boolean(state.barOnly);
  if (!el.loadingScreen.hidden) loadingRingCtrl?.refresh();
}

function renderResilience() {
  const safeMode = state.safeMode === true;
  el.rowSafeMode.hidden = !safeMode;
  el.safeModeNote.hidden = !safeMode;
  setSwitch(el.rowMemoryGuard, state.memoryGuard !== false);
  setSwitch(el.rowEco, state.ecoOnBattery !== false);
  setSwitch(el.rowLowSpec, Boolean(state.lowSpecMode));
  setSwitch(el.rowWebCache, state.webCache !== false);

  renderUiFont();

  const parts = [];
  parts.push(tr(state.onBattery === true ? 'Питание: батарея' : 'Питание: сеть'));
  if (state.eco === true) parts.push(tr('экономный режим включён'));
  el.ecoNote.textContent = parts.join(' · ');
}

function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} Б`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} КБ`;
  return `${(value / 1024 / 1024).toFixed(1)} МБ`;
}

let privacySignature = '';

function renderPrivacy(privacy) {
  const items = Array.isArray(privacy.items) ? privacy.items : [];
  const signature = `${state.language || 'ru'}#${items
    .map((item) => `${item.id}:${item.bytes}:${item.detail}:${item.deletable}`)
    .join('|')}`;
  el.privacySize.textContent = formatSize(privacy.totalBytes || 0);

  if (signature === privacySignature) return;
  privacySignature = signature;

  el.privacyList.replaceChildren(
    ...items.map((item) => {
      const row = document.createElement('div');
      row.className = 'panel-row panel-row--static privacy-row';

      const main = document.createElement('span');
      main.className = 'privacy-main';
      const label = document.createElement('span');
      label.className = 'panel-row-label';
      label.textContent = item.label;
      const detail = document.createElement('span');
      detail.className = 'privacy-detail';
      detail.textContent = item.detail || '';
      main.append(label, detail);
      row.append(main);

      const size = document.createElement('span');
      size.className = 'panel-value';
      size.textContent = formatSize(item.bytes);
      row.append(size);

      if (item.deletable) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'panel-mini privacy-delete';
        button.dataset.cmd = 'privacyDelete';
        button.dataset.id = item.id;
        button.textContent = 'Удалить';
        button.setAttribute('aria-label', `${tr('Удалить')}: ${tr(item.label)}`);
        row.append(button);
      }
      return row;
    }),
  );
}

function renderBackups(backups) {
  const date = backups.latest ? new Date(backups.latest) : null;
  el.backupLatest.textContent =
    date && !Number.isNaN(date.getTime())
      ? date.toLocaleDateString(state.language || 'ru', { day: '2-digit', month: '2-digit' })
      : '—';
  el.rowBackupRestore.disabled = !(Number(backups.count) > 0);
}

function renderRegion() {
  const region = state.region || { preset: 'off', proxy: '' };
  const regions = Array.isArray(state.regions) ? state.regions : [];
  const signature = `${regions.map((item) => `${item.id}:${item.label}`).join('|')}#${region.preset}`;

  if (signature !== regionSignature) {
    regionSignature = signature;
    el.regionSelect.replaceChildren(
      ...regions.map((item) => {
        const option = document.createElement('option');
        option.value = item.id;
        option.textContent = item.label;
        if (item.id !== 'off') option.dataset.i18nSkip = '1';
        option.selected = item.id === region.preset;
        return option;
      }),
    );
    el.regionSelect.value = region.preset;
  }

  // Не перебиваем ввод, пока пользователь печатает адрес прокси.
  if (document.activeElement !== el.regionProxy && el.regionProxy.value !== region.proxy) {
    el.regionProxy.value = region.proxy;
  }

  const dpiOn = Boolean(state.dpi && state.dpi.enabled);
  const dnsPreset = (state.dpi && state.dpi.dnsPreset) || (state.dpi?.malwDns ? 'malw' : 'off');
  const dnsCustomUrl = (state.dpi && state.dpi.dnsCustomUrl) || '';
  const dnsOn = dnsPreset !== 'off' && (dnsPreset !== 'custom' || Boolean(dnsCustomUrl));
  setSwitch(el.rowDpiBypass, dpiOn);

  const dnsPresets = Array.isArray(state.dnsPresets) ? state.dnsPresets : [];
  const dnsSig = `${dnsPresets.map((item) => `${item.id}:${item.label}`).join('|')}#${dnsPreset}`;
  if (el.dnsPresetSelect && dnsSig !== dnsPresetSignature) {
    dnsPresetSignature = dnsSig;
    el.dnsPresetSelect.replaceChildren(
      ...dnsPresets.map((item) => {
        const option = document.createElement('option');
        option.value = item.id;
        option.textContent = item.label;
        if (item.id !== 'off' && item.id !== 'malw' && item.id !== 'custom') {
          option.dataset.i18nSkip = '1';
        }
        option.selected = item.id === dnsPreset;
        return option;
      }),
    );
    el.dnsPresetSelect.value = dnsPreset;
  }
  if (el.dnsCustomBox) el.dnsCustomBox.hidden = dnsPreset !== 'custom';
  if (
    el.dnsCustomInput &&
    document.activeElement !== el.dnsCustomInput &&
    el.dnsCustomInput.value !== dnsCustomUrl
  ) {
    el.dnsCustomInput.value = dnsCustomUrl;
  }

  el.regionProxyState.textContent =
    dpiOn && dnsOn
      ? 'Обход DPI и DoH включены — прокси не используется.'
      : dpiOn
        ? 'Обход DPI включён — прокси не используется.'
        : dnsOn
          ? 'DoH для обхода включён — прокси не используется.'
          : region.proxy
            ? 'Прокси включён — сайт видит IP прокси.'
            : 'Прокси не задан — сайт видит ваш IP.';

  const check = state.regionCheck || { state: 'idle', text: 'Проверить' };
  const checkLabel =
    check.state === 'loading'
      ? 'Проверяю…'
      : check.state === 'done'
        ? 'Готово'
        : check.state === 'error'
          ? 'Ошибка'
          : 'Проверить';
  el.regionIpValue.textContent = checkLabel;
  el.regionIpValue.classList.toggle('is-error', check.state === 'error');
  el.regionIpValue.classList.toggle('is-loading', check.state === 'loading');

  const hasResult = check.state === 'done' || check.state === 'error';
  el.regionIpResult.hidden = !hasResult;
  el.regionIpResult.textContent = hasResult ? check.text : '';
  el.regionIpResult.classList.toggle('is-error', check.state === 'error');

  const ping = state.proxyTest || { state: 'idle', text: 'Проверить' };
  const pingLabel =
    ping.state === 'loading'
      ? 'Проверяю…'
      : ping.state === 'done'
        ? `${ping.ms} мс`
        : ping.state === 'error'
          ? 'Ошибка'
          : 'Проверить';
  el.regionPingValue.textContent = pingLabel;
  el.regionPingValue.classList.toggle('is-error', ping.state === 'error');
  el.regionPingValue.classList.toggle('is-loading', ping.state === 'loading');
  const hasPingResult = ping.state === 'done' || ping.state === 'error';
  el.regionPingResult.hidden = !hasPingResult;
  el.regionPingResult.textContent = hasPingResult ? ping.text : '';
  el.regionPingResult.classList.toggle('is-error', ping.state === 'error');
}

function renderPopovers() {
  const active =
    state.popover === 'stickers' || state.popover === 'plugins' || state.popover === 'agent'
      ? state.popover
      : null;
  const hidden = !active || state.pip || state.chromeHidden;
  const isDrawer = active === 'plugins' || active === 'agent';

  el.popover.hidden = hidden;
  el.popover.classList.toggle('is-plugins-drawer', !hidden && isDrawer);
  el.popover.classList.toggle('is-agent-drawer', !hidden && active === 'agent');
  el.popover.classList.toggle(
    'is-wide',
    !hidden && active === 'agent' && Boolean(state.aiAgent?.wideDrawer),
  );
  el.stickerPopover.hidden = active !== 'stickers';
  el.pluginsPopover.hidden = active !== 'plugins';
  if (el.agentPopover) el.agentPopover.hidden = active !== 'agent';

  el.btnStickers.classList.toggle('is-on', active === 'stickers');
  el.btnStickers.setAttribute('aria-pressed', String(active === 'stickers'));
  el.btnPluginsActive.classList.toggle('is-on', active === 'plugins');
  el.btnPluginsActive.setAttribute('aria-pressed', String(active === 'plugins'));
  if (el.btnAgent) {
    el.btnAgent.classList.toggle('is-on', active === 'agent');
    el.btnAgent.setAttribute('aria-pressed', String(active === 'agent'));
  }
}

let paletteGridSignature = '';

function renderThemePalettes(isDark) {
  if (!el.themePaletteGrid) return;
  const list = Array.isArray(api.themePalettes) ? api.themePalettes : [];
  const activeId = state.themePalette || 'octo-lavender';
  const modeKey = isDark ? 'dark' : 'light';
  const signature = `${modeKey}#${list.map((p) => p.id).join('|')}`;

  if (signature !== paletteGridSignature) {
    paletteGridSignature = signature;
    el.themePaletteGrid.replaceChildren(
      ...list.map((palette) => {
        const scheme = palette[modeKey] || palette.dark || {};
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'theme-swatch';
        button.dataset.themePalette = palette.id;
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-checked', String(palette.id === activeId));
        button.title = palette.label;

        const wheel = document.createElement('span');
        wheel.className = 'theme-swatch-wheel';
        wheel.setAttribute('aria-hidden', 'true');

        const c1 = document.createElement('span');
        c1.className = 'theme-swatch-c1';
        c1.style.backgroundColor = scheme.primary || '#8c84a9';

        const c2 = document.createElement('span');
        c2.className = 'theme-swatch-c2';
        c2.style.backgroundColor = scheme.primaryContainer || '#3e3854';

        const c3 = document.createElement('span');
        c3.className = 'theme-swatch-c3';
        c3.style.backgroundColor = scheme.tertiary || '#ddd2e0';

        const check = document.createElement('span');
        check.className = 'theme-swatch-check';
        check.innerHTML =
          '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 10.5 3.6 3.6 7.4-7.8"/></svg>';

        wheel.append(c1, c2, c3, check);

        const name = document.createElement('span');
        name.className = 'theme-swatch-name';
        name.textContent = palette.label;

        button.append(wheel, name);
        return button;
      }),
    );
  }

  let activeLabel = '';
  let hasSelectedRadio = false;
  for (const button of el.themePaletteGrid.children) {
    const isSelected = button.dataset.themePalette === activeId;
    if (isSelected) hasSelectedRadio = true;
    button.setAttribute('aria-checked', String(isSelected));
    button.tabIndex = isSelected ? 0 : -1;
    if (isSelected) {
      const palette = list.find((p) => p.id === activeId);
      activeLabel = palette ? palette.label : '';
    }
  }
  if (!hasSelectedRadio && el.themePaletteGrid.firstElementChild) {
    el.themePaletteGrid.firstElementChild.tabIndex = 0;
  }
  const isCustom = activeId === 'custom';
  if (isCustom) activeLabel = 'Свой цвет';
  if (el.themePaletteActiveName) el.themePaletteActiveName.textContent = activeLabel;

  const custom = state.themeCustom || {};
  const primaryHex = custom.primary || '#8c84a9';
  if (el.themeCustomTrigger) {
    el.themeCustomTrigger.setAttribute('aria-pressed', String(isCustom));
    el.themeCustomTrigger.classList.toggle('is-active', isCustom);
  }
  if (el.themeCustomWheel1) el.themeCustomWheel1.style.backgroundColor = primaryHex;
  if (el.themeCustomWheel2) {
    el.themeCustomWheel2.style.backgroundColor = custom.secondary || custom.surface || primaryHex;
  }
  if (el.themeCustomWheel3) {
    el.themeCustomWheel3.style.backgroundColor = custom.tertiary || custom.text || primaryHex;
  }
  if (el.themeCustomSummary) {
    const parts = [primaryHex];
    if (custom.secondary) parts.push(custom.secondary);
    if (custom.tertiary) parts.push(custom.tertiary);
    if (custom.surface) parts.push(custom.surface);
    if (custom.text) parts.push(custom.text);
    el.themeCustomSummary.textContent = parts.join(' · ');
  }
  if (el.themeCustomPrimary && document.activeElement !== el.themeCustomPrimary) {
    el.themeCustomPrimary.value = primaryHex;
  }
  if (el.themeCustomPrimaryHex && document.activeElement !== el.themeCustomPrimaryHex) {
    el.themeCustomPrimaryHex.value = primaryHex;
  }
  const syncOptColor = (picker, hexInput, resetBtn, val, fallback) => {
    if (picker && document.activeElement !== picker) picker.value = val || fallback;
    if (hexInput && document.activeElement !== hexInput) hexInput.value = val || '';
    if (resetBtn) resetBtn.disabled = !val;
  };
  syncOptColor(
    el.themeCustomSecondary,
    el.themeCustomSecondaryHex,
    el.themeCustomSecondaryReset,
    custom.secondary,
    primaryHex,
  );
  syncOptColor(
    el.themeCustomTertiary,
    el.themeCustomTertiaryHex,
    el.themeCustomTertiaryReset,
    custom.tertiary,
    primaryHex,
  );
  syncOptColor(
    el.themeCustomSurface,
    el.themeCustomSurfaceHex,
    el.themeCustomSurfaceReset,
    custom.surface,
    isDark ? '#191624' : '#f6f1f8',
  );
  syncOptColor(
    el.themeCustomText,
    el.themeCustomTextHex,
    el.themeCustomTextReset,
    custom.text,
    isDark ? '#ddd2e0' : '#282338',
  );
  syncCustomThemePaintControls(isDark);
}

let panelInitialized = false;
let panelFilterDirty = true;
let lastPanelBodySig = '';
let panelIdleTimer = null;

function panelStateSignature() {
  return JSON.stringify([
    state.zoom,
    state.backups,
    state.privacy,
    state.safeMode,
    state.eco,
    state.ecoOnBattery,
    state.onBattery,
    state.memoryGuard,
    state.lowSpecMode,
    state.webCache,
    state.updateChannel,
    state.buildChannel,
    state.offline,
    state.muted,
    state.pip,
    state.pipAuto,
    state.pipAdaptive,
    state.onTop,
    state.closeToTray,
    state.autostart,
    state.startInTray,
    state.adsSkip,
    state.adsInPip,
    state.adsSkipped,
    state.adJournal,
    state.chat?.dock,
    state.chat?.customUi,
    state.topbarHidden,
    state.feedTabs,
    state.tabs?.auto,
    state.library,
    state.customCode,
    state.focus,
    state.appimage,
    state.linkHandler,
    state.cosmetics,
    state.themeMode,
    state.themeDark,
    state.themeAmoled,
    state.themeRandomOnStart,
    state.themePalette,
    state.themeCustom,
    state.themeRainbow,
    state.profiles,
    state.plugins,
    state.downloads,
    state.downloadNaming,
    state.sleepTimerEnds,
    state.sleepTimerMinutes,
    state.sleepTimerMode,
    state.sleepTimerVideos,
    state.sleepTimerVideosLeft,
    state.sleepTimerFade,
    state.player,
    state.keymap,
    state.subtitles,
    state.videoDate,
    state.videoQuality,
    state.hardwareVideo,
    state.qr,
    state.notifications,
    state.replies,
    state.history,
    state.creatorNotes,
    state.stats,
    state.filters,
    state.region,
    state.regionCheck,
    state.regions?.length,
    state.regions?.[1]?.label,
    state.dnsPresets?.length,
    state.dpi,
    state.language,
    state.siteLanguage,
    state.languages?.length,
    state.siteLanguages?.length,
    state.audioDevices,
    state.feedKeys,
    state.idlePause,
    state.keepAwake,
    state.barOnly,
    state.uiScale,
    state.uiFont,
    state.gif,
    state.abLoop,
    state.streaks,
    state.aiAgent
      ? {
          enabled: state.aiAgent.enabled,
          provider: state.aiAgent.provider,
          protocol: state.aiAgent.protocol,
          baseUrl: state.aiAgent.baseUrl,
          model: state.aiAgent.model,
          confirmActions: state.aiAgent.confirmActions,
          useAppProxy: state.aiAgent.useAppProxy,
          hasApiKey: state.aiAgent.hasApiKey,
          apiKeyMask: state.aiAgent.apiKeyMask,
          testStatus: state.aiAgent.testStatus,
          modelsStatus: state.aiAgent.modelsStatus,
          modelsCount: state.aiAgent.models?.length,
        }
      : null,
  ]);
}

function renderPanelBody(open, justClosed) {
  const uiScalePercent = Math.min(
    175,
    Math.max(75, Math.round((Number(state.uiScale) || 1) * 100)),
  );
  if (!uiScaleDragging) {
    el.uiScaleRange.value = String(uiScalePercent);
    paintRange(el.uiScaleRange, el.uiScaleValue, uiScalePercent);
  }

  const zoomPercent = Math.min(300, Math.max(50, Math.round(Number(state.zoom) || 100)));
  if (!videoZoomDragging) {
    el.videoZoomRange.value = String(zoomPercent);
    paintRange(el.videoZoomRange, el.panelZoom, zoomPercent);
  }

  renderBackups(state.backups || {});
  renderPrivacy(state.privacy || {});
  renderResilience();

  setSwitch(el.rowMute, !state.muted);
  setSwitch(el.rowPip, state.pip);
  setSwitch(el.rowPipAuto, state.pipAuto);
  setSwitch(el.rowPipAdaptive, state.pipAdaptive);
  setSwitch(el.rowOnTop, state.onTop);
  setSwitch(el.rowTray, state.closeToTray);
  setSwitch(el.rowAutostart, state.autostart);
  setSwitch(el.rowStartTray, state.startInTray);
  setSwitch(el.rowAdSkip, state.adsSkip);
  setSwitch(el.rowFeedTabs, state.feedTabs !== false && state.tabs?.auto !== false);
  setSwitch(el.rowChatDock, (state.chat || {}).dock !== false);
  setSwitch(el.rowChatCustomUi, (state.chat || {}).customUi !== false);
  setSwitch(el.rowTopbarHidden, Boolean(state.topbarHidden));
  setSwitch(el.rowLibraryAuto, (state.library || {}).auto === true);

  setSwitch(el.rowCustom, (state.customCode || {}).enabled === true);

  const focus = state.focus || {};
  setSwitch(el.rowFocus, focus.enabled === true);
  if (document.activeElement !== el.focusMinutes) {
    el.focusMinutes.value = String(Number(focus.minutes) || 25);
  }
  if (document.activeElement !== el.focusBreak) {
    el.focusBreak.value = String(Number(focus.breakMinutes) || 5);
  }

  const appimage = state.appimage || { available: false, installed: false };
  el.rowInstallApp.hidden = !appimage.available;
  el.installAppLabel.textContent = appimage.installed
    ? 'Удалить из меню приложений'
    : 'Установить в приложения';

  const linkHandler = state.linkHandler || { available: false, enabled: false };
  el.rowLinkHandler.hidden = !linkHandler.available;
  el.linkHandlerNote.hidden = !linkHandler.available;
  setSwitch(el.rowLinkHandler, linkHandler.enabled);

  renderCosmetics(state.cosmetics);
  renderRainbowSettings();
  renderAiAgentSettings();
  renderThemePalettes(state.themeDark !== false);
  setSwitch(el.rowThemeAmoled, Boolean(state.themeAmoled));
  setSwitch(el.rowThemeRandomOnStart, Boolean(state.themeRandomOnStart));
  if (document.activeElement !== el.themeModeSelect && state.themeMode) {
    el.themeModeSelect.value = state.themeMode;
  }
  if (el.updateChannelSelect) {
    const channel = state.updateChannel === 'dev' ? 'dev' : 'stable';
    if (document.activeElement !== el.updateChannelSelect) {
      el.updateChannelSelect.value = channel;
    }
    if (el.updateChannelNote) {
      el.updateChannelNote.hidden = channel !== 'dev';
    }
  }
  if (el.updateChannelSelect) {
    const channel = state.updateChannel === 'dev' ? 'dev' : 'stable';
    if (document.activeElement !== el.updateChannelSelect) {
      el.updateChannelSelect.value = channel;
    }
    if (el.updateChannelNote) {
      el.updateChannelNote.hidden = channel !== 'dev';
    }
  }
  renderProfiles();
  renderPlugins(state.plugins);
  renderDownloads(state.downloads);
  renderSleep();
  renderPlayer();
  renderKeymap();
  renderPicture();
  renderQr();
  renderNotifications();
  renderReplies();
  renderLibrary();
  renderHistory();
  renderCreatorNotes();
  renderStats();
  renderFiltersSettings();
  renderRegion();
  renderLanguages();
  if (open || !panelInitialized || justClosed) {
    panelInitialized = true;
    if (open || panelFilterDirty || justClosed) {
      panelFilterDirty = false;
      applyPanelFilter();
    }
  } else {
    panelFilterDirty = true;
  }
}

function renderPanel() {
  const open = Boolean(state.panel);
  const justClosed = !open && panelWasOpen;
  const justOpening = open && !panelWasOpen;
  el.panel.hidden = !open;
  el.btnPanel.classList.toggle('is-on', open);
  el.btnPanel.setAttribute('aria-pressed', String(open));

  // Закрытые настройки не хранят прошлый поиск и прокрутку: при следующем
  // открытии пользователь видит чистый первый раздел.
  if (justClosed) {
    if (typeof window.octoCloseSelectMenu === 'function') window.octoCloseSelectMenu();
    clearPanelSearch();
    panelCategory = $('settingsNav')?.querySelector('.panel-cat')?.dataset.cat || 'page';
    if (settingsContent) settingsContent.scrollTop = 0;
    const nav = $('settingsNav');
    if (nav) nav.scrollTop = 0;
    panelFilterDirty = true;
  }

  // Настройки закрыли во время захвата сочетания — отпускаем Esc обратно.
  if (!open && capturing) {
    capturing = null;
    api.cmd('keymapCapturing', false);
  }

  if (open && !panelWasOpen) {
    panelLastFocused = document.activeElement;
    if (!el.panel.contains(panelLastFocused)) {
      el.panelSearch.focus({ preventScroll: true });
    }
  }
  if (
    justClosed &&
    panelLastFocused &&
    panelLastFocused.isConnected &&
    typeof panelLastFocused.focus === 'function' &&
    !state.pluginsOpen &&
    !state.palette &&
    !state.welcome?.open
  ) {
    try {
      panelLastFocused.focus({ preventScroll: true });
    } catch {
      /* элемент уже недоступен */
    }
    panelLastFocused = null;
  } else if (!open) {
    panelLastFocused = null;
  }
  panelWasOpen = open;

  const verText = `v${state.version || '—'} · Electron ${api.ui.electron}`;
  if (el.panelVersion.textContent !== verText) {
    el.panelVersion.textContent = verText;
  }

  const sig = panelStateSignature();
  if (!open) {
    if (panelIdleTimer) {
      clearTimeout(panelIdleTimer);
      panelIdleTimer = null;
    }
    if (!panelInitialized || sig !== lastPanelBodySig || justClosed) {
      lastPanelBodySig = sig;
      renderPanelBody(false, justClosed);
    }
    return;
  }

  window.requestAnimationFrame(syncSettingsNavIndicator);
  if (sig !== lastPanelBodySig || !panelInitialized || justOpening || panelFilterDirty) {
    lastPanelBodySig = sig;
    renderPanelBody(true, justClosed);
  }
}

function renderPluginsPanel() {
  if (!el.pluginsPanel) return;
  const open = Boolean(state.pluginsOpen);
  el.pluginsPanel.hidden = !open;
  if (!open) {
    if (typeof window.octoCloseSelectMenu === 'function') window.octoCloseSelectMenu();
    const content = $('pluginsContent');
    if (content) content.scrollTop = 0;
    if (
      pluginsPanelWasOpen &&
      pluginsLastFocused &&
      pluginsLastFocused.isConnected &&
      typeof pluginsLastFocused.focus === 'function' &&
      !state.panel &&
      !state.palette &&
      !state.welcome?.open
    ) {
      try {
        pluginsLastFocused.focus({ preventScroll: true });
      } catch {
        /* элемент уже недоступен */
      }
    }
    pluginsLastFocused = null;
  } else if (!pluginsPanelWasOpen) {
    pluginsLastFocused = document.activeElement;
    if (!el.pluginsPanel.contains(pluginsLastFocused)) {
      const firstFocus = el.pluginsPanel.querySelector(
        '.plugin-row.is-selected .plugin-row-btn, .plugin-row-btn, [data-detail-tab], #btnInstallFile',
      );
      firstFocus?.focus({ preventScroll: true });
    }
  }
  pluginsPanelWasOpen = open;
}

function renderToastUi() {
  const pageTitleText = prettyTitle(state.title);
  const titleText =
    toastText ||
    (window.octoUiCustom
      ? window.octoUiCustom.getPageTitle('pagePill', pageTitleText, state.uiCustom)
      : pageTitleText);
  if (el.title.textContent !== titleText) el.title.textContent = titleText;

  el.pill.classList.toggle('is-loading', state.loading && !toastText);
  el.pill.classList.toggle('is-toast', Boolean(toastText));
  el.progress.classList.toggle('is-loading', state.loading);
  progressCtrl?.set({ active: Boolean(state.loading) && !state.download });

  const pipTitleText =
    toastText ||
    (window.octoUiCustom
      ? window.octoUiCustom.getPageTitle('pipbar', pageTitleText, state.uiCustom)
      : pageTitleText);
  if (el.pipTitle.textContent !== pipTitleText) el.pipTitle.textContent = pipTitleText;
  el.pipTitle.classList.toggle('is-toast', Boolean(toastText));
}

function render() {
  const lowSpec = Boolean(state.lowSpecMode);
  document.documentElement.dataset.lowSpec = lowSpec ? 'true' : 'false';
  applyUiFontCss(state.uiFont || { preset: 'onest', family: '', fileName: '' });

  const isDark = state.themeDark !== false;
  const isAmoled = isDark && Boolean(state.themeAmoled);
  const rainbowRule = Array.isArray(state.cosmetics)
    ? state.cosmetics.find((item) => item.id === 'rainbow-theme')
    : null;
  const isRainbow = Boolean(rainbowRule && rainbowRule.enabled);
  const activePaletteId = state.themePalette || 'octo-lavender';
  const paletteObj = Array.isArray(api.themePalettes)
    ? api.themePalettes.find((item) => item.id === activePaletteId)
    : null;
  const tokens = paletteObj
    ? isDark
      ? isAmoled
        ? paletteObj.amoled || paletteObj.dark
        : paletteObj.dark
      : paletteObj.light
    : state.themeTokens;
  if (window.octoTheme && tokens) {
    window.octoTheme.apply({
      dark: isDark,
      amoled: isAmoled,
      lowSpec,
      palette: activePaletteId,
      rainbow: isRainbow,
      rainbowConfig: currentRainbowDraft(),
      rainbowTokens: state.themeRainbowTokens || null,
      tokens,
    });
  } else {
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    document.documentElement.dataset.amoled = isAmoled ? 'true' : 'false';
    document.documentElement.dataset.rainbow = isRainbow ? 'true' : 'false';
  }

  el.back.disabled = !state.canGoBack;
  el.forward.disabled = !state.canGoForward;

  el.pip.classList.toggle('is-on', Boolean(state.pip));
  el.pip.setAttribute('aria-pressed', String(Boolean(state.pip)));
  const chatOpen = Boolean(state.chat && state.chat.open);
  el.chat.classList.toggle('is-on', chatOpen);
  el.chat.setAttribute('aria-pressed', String(chatOpen));
  el.mute.classList.toggle('is-on', state.muted);
  el.mute.setAttribute('aria-pressed', String(state.muted));
  el.top.classList.toggle('is-on', state.onTop);
  el.top.setAttribute('aria-pressed', String(state.onTop));

  renderToastUi();

  document.body.classList.toggle('is-muted', state.muted);
  document.body.classList.toggle('is-maximized', state.maximized);
  document.body.classList.toggle('is-ambient', Boolean(state.ambient));

  // Режим PiP: обычная полоса уступает место компактному мини-плееру.
  const pip = Boolean(state.pip);
  document.body.classList.toggle('is-pip', pip);
  el.titlebar.hidden = pip || Boolean(state.topbarHidden);
  el.pipbar.hidden = !pip;
  el.titlebar.classList.toggle('is-hidden', state.chromeHidden && !pip);
  el.pipPlay.classList.toggle('is-playing', Boolean(state.playing));
  el.pipPlay.title = state.playing ? 'Пауза' : 'Играть';
  el.pipPlay.setAttribute('aria-label', state.playing ? 'Пауза' : 'Играть');
  el.pipAuto.classList.toggle('is-on', Boolean(state.pipAuto));
  el.pipAuto.setAttribute('aria-pressed', String(Boolean(state.pipAuto)));
  el.pipAdaptive.classList.toggle('is-on', Boolean(state.pipAdaptive));
  el.pipAdaptive.setAttribute('aria-pressed', String(Boolean(state.pipAdaptive)));
  renderPipProgress();
  renderBar();
  renderTabs();
  renderSideNav();
  renderChatHandle();

  el.max.title = state.maximized ? 'Восстановить' : 'Развернуть';
  el.max.setAttribute('aria-label', state.maximized ? 'Восстановить' : 'Развернуть');

  renderUnread();
  renderFind();
  renderDownload();
  el.offlineScreen.hidden = state.offline !== true;
  renderLoadingScreen();
  renderPanel();
  renderPluginsPanel();
  renderPopovers();
  renderAiAgent();
  renderStickerPicker(state.stickers);
  renderActivePlugins(state.plugins);
  renderPluginStatusWidgets(state.plugins);
  renderPluginToolbar(state.plugins);
  renderPalette();
  window.octoUiCustom?.renderTopbarButtons?.(state.topbarButtons, state.uiCustom, state);
  window.octoUiCustom?.apply(state.uiCustom);
  if (state.panel) {
    window.octoUiCustom?.renderEditor(state.uiCustom, state.topbarButtons, state);
  }
  syncSleepTimerLoop();
}

function showToast(text) {
  toastText = text;
  renderToastUi();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastText = '';
    renderToastUi();
  }, 1900);
}

function apply(next) {
  const { toast, pipStatus, ...rest } = next;
  Object.assign(state, rest);
  if (toast) {
    showToast(toast.text);
    return;
  }
  if (pipStatus) {
    Object.assign(state, pipStatus);
    el.pipPlay.classList.toggle('is-playing', Boolean(state.playing));
    el.pipPlay.title = state.playing ? 'Пауза' : 'Играть';
    el.pipPlay.setAttribute('aria-label', state.playing ? 'Пауза' : 'Играть');
    renderPipProgress();
    return;
  }
  render();
}

// Обратный отсчёт таймера сна: тикаем только когда панель открыта и таймер активен.
let sleepUiTimer = null;

function syncSleepTimerLoop() {
  const needed = Boolean(state.panel && Number(state.sleepTimerEnds) > 0);
  if (needed && !sleepUiTimer) {
    sleepUiTimer = setInterval(() => {
      if (state.panel && Number(state.sleepTimerEnds) > 0) renderSleep();
      else syncSleepTimerLoop();
    }, 1000);
  } else if (!needed && sleepUiTimer) {
    clearInterval(sleepUiTimer);
    sleepUiTimer = null;
  }
}

// Свой CSS/JS в pushState не ездит: забираем один раз при запуске.
const storedCustomCode = api.customCode ? api.customCode() : null;
if (storedCustomCode) {
  el.customCss.value = storedCustomCode.css || '';
  el.customJs.value = storedCustomCode.js || '';
}

api.onState(apply);
api.onI18n?.(() => {
  if (state.panel) applyPanelFilter();
});
api.onUiCustom?.((nextCustom) => {
  if (!nextCustom || typeof nextCustom !== 'object') return;
  state.uiCustom = nextCustom;
  window.octoUiCustom?.apply(state.uiCustom);
  if (state.panel) {
    window.octoUiCustom?.renderEditor(state.uiCustom, state.topbarButtons, state);
  }
});

api.ready();
render();
syncChromeHeight();

(() => {
  const root = document.getElementById('pluginDialog');
  if (!root || !api.onPluginDialog) return;

  const backdrop = document.getElementById('pluginDialogBackdrop');
  const sourceEl = document.getElementById('pluginDialogSource');
  const titleEl = document.getElementById('pluginDialogTitle');
  const messageEl = document.getElementById('pluginDialogMessage');
  const inputEl = document.getElementById('pluginDialogInput');
  const listEl = document.getElementById('pluginDialogList');
  const cancelBtn = document.getElementById('pluginDialogCancel');
  const confirmBtn = document.getElementById('pluginDialogConfirm');

  let current = null;
  let filtered = [];
  let activeIndex = 0;
  let lastFocused = null;

  function restoreFocus() {
    if (lastFocused && lastFocused.isConnected && typeof lastFocused.focus === 'function') {
      try {
        lastFocused.focus({ preventScroll: true });
      } catch {
        /* элемент уже недоступен */
      }
    }
    lastFocused = null;
  }

  function closeDialog(cancelled, value = null) {
    if (!current) return;
    const token = current.token;
    current = null;
    root.hidden = true;
    inputEl.value = '';
    listEl.replaceChildren();
    restoreFocus();
    api.replyPluginDialog({ token, cancelled, value });
  }

  function renderPickList() {
    listEl.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'palette-empty';
      empty.textContent = 'Ничего не найдено';
      listEl.append(empty);
      return;
    }
    filtered.forEach((item, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `palette-item${index === activeIndex ? ' is-active' : ''}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(index === activeIndex));
      btn.dataset.value = item.value;

      const label = document.createElement('span');
      label.textContent = item.label;
      btn.append(label);

      if (item.description) {
        const meta = document.createElement('span');
        meta.className = 'plugin-dialog-item-meta';
        meta.textContent = item.description;
        btn.append(meta);
      }

      btn.addEventListener('click', () => closeDialog(false, item.value));
      listEl.append(btn);
    });
  }

  function filterPick() {
    if (!current || current.kind !== 'pick') return;
    const query = inputEl.value.trim().toLowerCase();
    filtered = query
      ? current.items.filter(
          (item) =>
            item.label.toLowerCase().includes(query) ||
            item.description.toLowerCase().includes(query),
        )
      : current.items;
    activeIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1));
    renderPickList();
  }

  api.onPluginDialog((payload) => {
    if (!payload || typeof payload !== 'object') return;
    if (payload.action === 'close') {
      current = null;
      root.hidden = true;
      restoreFocus();
      return;
    }
    if (payload.action !== 'open') return;

    if (!current) lastFocused = document.activeElement;
    current = payload;
    if (payload.pluginName) sourceEl.setAttribute('data-i18n-skip', '');
    else sourceEl.removeAttribute('data-i18n-skip');
    sourceEl.textContent = payload.pluginName || tr('Плагин');
    titleEl.textContent = payload.title || '';
    messageEl.textContent = payload.message || '';
    messageEl.hidden = !payload.message;

    if (payload.kind === 'confirm') {
      inputEl.hidden = true;
      listEl.hidden = true;
      confirmBtn.hidden = false;
      confirmBtn.textContent = payload.confirmText || 'Подтвердить';
      cancelBtn.textContent = payload.cancelText || 'Отмена';
      root.hidden = false;
      confirmBtn.focus();
    } else if (payload.kind === 'prompt') {
      listEl.hidden = true;
      inputEl.hidden = false;
      inputEl.placeholder = payload.placeholder || '';
      inputEl.value = payload.defaultValue || '';
      confirmBtn.hidden = false;
      confirmBtn.textContent = payload.confirmText || 'Готово';
      cancelBtn.textContent = payload.cancelText || 'Отмена';
      root.hidden = false;
      inputEl.focus();
      inputEl.select();
    } else if (payload.kind === 'pick') {
      inputEl.hidden = false;
      inputEl.placeholder = payload.placeholder || 'Поиск…';
      inputEl.value = '';
      listEl.hidden = false;
      confirmBtn.hidden = true;
      cancelBtn.textContent = 'Отмена';
      filtered = Array.isArray(payload.items) ? payload.items : [];
      activeIndex = 0;
      renderPickList();
      root.hidden = false;
      inputEl.focus();
    }
  });

  backdrop.addEventListener('click', () => closeDialog(true));
  cancelBtn.addEventListener('click', () => closeDialog(true));
  confirmBtn.addEventListener('click', () => {
    if (!current) return;
    if (current.kind === 'confirm') closeDialog(false, true);
    else if (current.kind === 'prompt') closeDialog(false, inputEl.value);
  });

  inputEl.addEventListener('input', () => {
    if (current?.kind === 'pick') filterPick();
  });

  inputEl.addEventListener('keydown', (event) => {
    if (!current) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeDialog(true);
      return;
    }
    if (current.kind === 'prompt' && event.key === 'Enter') {
      event.preventDefault();
      closeDialog(false, inputEl.value);
      return;
    }
    if (current.kind === 'pick') {
      if (event.key === 'ArrowDown' && filtered.length) {
        event.preventDefault();
        activeIndex = (activeIndex + 1) % filtered.length;
        renderPickList();
      } else if (event.key === 'ArrowUp' && filtered.length) {
        event.preventDefault();
        activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
        renderPickList();
      } else if (event.key === 'Enter' && filtered[activeIndex]) {
        event.preventDefault();
        closeDialog(false, filtered[activeIndex].value);
      }
    }
  });
})();

/** Мягкий тактильный отклик MD3 Expressive из точки нажатия. */
(() => {
  const RIPPLE_SELECTOR =
    '.icon-btn, .settings-btn, .panel-cat-head, .app-sidenav-item, .app-sidenav-toggle, ' +
    '.settings-content button.panel-row, .stepper-btn, .timer-btn, .speed-btn, .panel-close, ' +
    '.plugins-btn, .primary, .ghost, .danger, .plugins-nav-link';
  const motionReduce =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || motionReduce?.matches) return;
      const target =
        event.target && typeof event.target.closest === 'function'
          ? event.target.closest(RIPPLE_SELECTOR)
          : null;
      if (!target || target.disabled) return;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const rx = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
      const ry = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
      const diameter = Math.ceil(Math.hypot(rect.width, rect.height) * 2);
      target.style.setProperty('--octo-rx', `${rx.toFixed(1)}px`);
      target.style.setProperty('--octo-ry', `${ry.toFixed(1)}px`);
      target.style.setProperty('--octo-rd', `${diameter}px`);
      target.classList.remove('is-rippling');
      void target.offsetWidth;
      target.classList.add('is-rippling');
      clearTimeout(target._octoRippleTimer);
      target._octoRippleTimer = setTimeout(() => {
        target.classList.remove('is-rippling');
      }, 460);
    },
    { passive: true },
  );
})();
