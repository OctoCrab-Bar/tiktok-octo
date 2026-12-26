'use strict';

/* global requestAnimationFrame, cancelAnimationFrame, performance */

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
  pipTop: $('btnPipTop'),
  pipHideBar: $('btnPipHideBar'),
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
  btnSideNavOctoSettings: $('btnSideNavOctoSettings'),
  sideNavUnread: $('sideNavUnread'),
  tabstrip: $('tabstrip'),
  tabstripList: $('tabstripList'),
  btnTabCloseAll: $('btnTabCloseAll'),
  rowChatDock: $('rowChatDock'),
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
  rowPipOnTop: $('rowPipOnTop'),
  rowPipBarHidden: $('rowPipBarHidden'),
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
  rowUpscale: $('rowUpscale'),
  upscaleNote: $('upscaleNote'),
  videoDateValue: $('videoDateValue'),
  videoQualityValue: $('videoQualityValue'),
  videoHevcValue: $('videoHevcValue'),
  rowHardwareVideo: $('rowHardwareVideo'),
  rowReelVeil: $('rowReelVeil'),
  rowSmoothScroll: $('rowSmoothScroll'),
  hardwareVideoNote: $('hardwareVideoNote'),
  qrCard: $('qrCard'),
  qrCanvas: $('qrCanvas'),
  qrUrl: $('qrUrl'),
  regionSelect: $('regionSelect'),
  rowBypassRf: $('rowBypassRf'),
  rowBypassWarp: $('rowBypassWarp'),
  bypassUriInput: $('bypassUriInput'),
  btnBypassRfRefresh: $('btnBypassRfRefresh'),
  btnBypassWarpRotate: $('btnBypassWarpRotate'),
  btnBypassRefreshSub: $('btnBypassRefreshSub'),
  btnBypassDisable: $('btnBypassDisable'),
  bypassNodeRow: $('bypassNodeRow'),
  bypassNodeSelect: $('bypassNodeSelect'),
  bypassStatusCard: $('bypassStatusCard'),
  bypassStatusLine: $('bypassStatusLine'),
  bypassStatusMeta: $('bypassStatusMeta'),
  bypassProgressTrack: $('bypassProgressTrack'),
  bypassProgressFill: $('bypassProgressFill'),
  rowBypassRemoveEngine: $('rowBypassRemoveEngine'),
  bypassEngineVersion: $('bypassEngineVersion'),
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
  pipOnTop: true,
  pipBarHidden: false,
  pipBarPeeking: false,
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
    upscale: false,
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
  reelVeil: true,
  smoothScroll: true,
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
  if (
    (appDialog && !appDialog.hidden) ||
    state.palette ||
    state.welcome?.open ||
    state.octoCrabPromo?.open
  ) {
    return;
  }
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

// --- Отрисовка --------------------------------------------------------------

function prettyTitle(text) {
  const clean = (text || '')
    .replace(/\s*[|—–]\s*TikTok\s*$/i, '')
    .replace(/^TikTok\s*[-–—]\s*/i, '')
    .trim();
  if (!clean) return 'TikTok';
  return clean.length > 64 ? `${clean.slice(0, 63)}…` : clean;
}

function setSwitch(row, value) {
  if (!row) return;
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

/** Таймкод ролика: «1:05». */
function formatTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
