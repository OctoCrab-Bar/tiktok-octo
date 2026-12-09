'use strict';

/**
 * Общее состояние окна и мост «main → полоса заголовка».
 *
 * Здесь нет зависимостей от окон, сессий и меню: остальные модули берут
 * отсюда ctx и вспомогательные функции, поэтому циклических require нет.
 */

const { app } = require('electron');
const logger = require('./logger');
const {
  TITLEBAR_H,
  MAX_CHROME_H,
  PLUGINS_DRAWER_W,
  AGENT_DRAWER_W,
  AGENT_DRAWER_WIDE_W,
  PANEL_W,
  SIDENAV_W,
  SIDENAV_COLLAPSED_W,
  CHAT_W,
  CHAT_HANDLE_W,
} = require('./shared');
const { COSMETIC_RULES } = require('./cosmetic-catalog');
const { listRegions } = require('./region-catalog');
const { APP_LANGUAGES, SITE_LANGUAGES, findAppLanguage } = require('./language-catalog');

const ctx = {
  /** @type {import('electron').BrowserWindow | null} */
  win: null,
  /** @type {import('electron').WebContentsView | null} */
  view: null,
  /** Панель чата слева: отдельный WebContentsView поверх ленты. */
  chatView: null,
  /** Кастомный клиентский UI чата поверх скрытого движка chatView. */
  customChatView: null,
  /** Открыта ли панель чата. */
  chatOpen: false,
  /** Использовать ли кастомный интерфейс чата вместо веб-страницы TikTok. */
  chatCustomUi: true,
  /** Открывать профили, поиск и Studio во вкладке, не теряя ленту. */
  feedTabs: true,
  /** Открывать также поиск и переходы из бокового меню во вкладке. */
  feedTabsNav: false,
  /** Сводка открытых мини-вкладок для интерфейса. */
  tabs: {
    activeId: 'feed',
    feedFrozen: false,
    feedUrl: '',
    feedTitle: 'Лента',
    enabled: true,
    navEnabled: false,
    items: [],
  },
  /**
   * Попросить страницу чата пересобрать раскладку: подставляет chat.js, чтобы
   * app-context не зависел от него напрямую.
   * @type {((view: import('electron').WebContentsView) => void) | null}
   */
  chatRelayout: null,
  /** Ширина панели чата: тянется за полоску между чатом и лентой. */
  chatWidth: CHAT_W,
  /** Чат поджимает ленту (иначе лежит поверх неё). */
  chatDock: true,
  /** Свёрнуто ли кастомное левое меню навигации до узкого рельса иконок. */
  sideNavCollapsed: false,
  /** Уведомления о новых сообщениях: тип по заголовку не определить, только счётчик. */
  notifications: {
    enabled: false,
    dnd: false,
    dndFrom: '23:00',
    dndTo: '08:00',
    quietFocused: true,
  },
  /** Быстрые ответы: строки-шаблоны для палитры и вставки в диалог. */
  replies: [],
  /** Библиотека: закладки с таймкодом и очередь «посмотреть позже». */
  library: { items: [], queue: [] },
  /** Настройки GIF-экспорта: длительность, fps и ширина. */
  gif: { duration: 3, fps: 10, width: 480 },
  /** Свой CSS/JS на страницу (расширенный режим). */
  customCode: { enabled: false, cssLength: 0, jsLength: 0 },
  /** Фильтры контента: правила и включённость. */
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
  /** Настройки имён файлов загрузок и лимит одновременных. */
  downloadNaming: {
    auto: false,
    template: '{author}-{date}-{title}',
    folderPerAuthor: false,
    limit: 2,
  },
  /** Сводка статистики просмотра за сегодня и неделю. */
  stats: {
    today: { minutes: 0, seconds: 0, videos: 0 },
    week: { minutes: 0, videos: 0 },
    topAuthors: [],
  },
  /** Focus mode: лимит просмотра, перерыв и затемнение ленты. */
  focus: { enabled: false, minutes: 25, breakMinutes: 5, phase: 'off', elapsed: 0, total: 1500 },
  /** Амбиентный режим: лента без звука и интерфейса на другом мониторе. */
  ambient: false,
  /** @type {import('electron').Tray | null} */
  tray: null,
  /** Действия трея подставляет main.js, чтобы tray.js не зависел от commands.js. */
  trayActions: null,
  quitting: false,
  htmlFullscreen: false,
  /** Высота нашего интерфейса над контентом: 44 или 44 + панель поиска. */
  chromeHeight: TITLEBAR_H,
  /** Высота полосы в CSS-пикселях: масштаб интерфейса пересчитывает её в DIP. */
  chromeHeightCss: TITLEBAR_H,
  /** Скрыта ли верхняя полоса пользователем. */
  topbarHidden: false,
  /** Масштаб собственного интерфейса; сайт масштабируется отдельно. */
  uiScale: 1,
  /** Шрифт собственного интерфейса (Onest по умолчанию). */
  uiFont: { preset: 'onest', family: '', fileName: '' },
  /** Покомпонентная кастомизация собственного интерфейса. */
  uiCustom: {},
  /** Пользовательские кнопки верхней полосы. */
  topbarButtons: [],
  /** Временный файл иконки для черновика кнопки верхней полосы. */
  pendingTopbarIcon: null,
  /** Открыта ли панель функций. */
  panelOpen: false,
  /** Есть ли непустой текст в активной строке поиска настроек (Esc сперва очищает её). */
  panelSearchActive: false,
  /** Активна пипетка выбора элемента в редакторе компонентов. */
  uiPickerActive: false,
  /** Открыто ли выпадающее меню кастомного select в интерфейсе. */
  selectMenuOpen: false,
  /** Открыт ли оверлей менеджера плагинов. */
  pluginsOpen: false,
  /** Открыт ли модальный диалог плагина (confirm/prompt/pick). */
  pluginDialogOpen: false,
  /** Открыт ли кастомный системный диалог приложения (showMessageBox). */
  appDialogOpen: false,
  /** Открыто ли быстрое меню плагина или встроенная боковая панель плагина. */
  pluginSidebar: null,
  pluginPopover: null,
  /** Какое быстрое меню открыто под полосой: стикеры или активные плагины. */
  popover: null,
  /** Открыта ли палитра команд (view на время скрывается). */
  paletteOpen: false,
  /** Мастер первого запуска: язык и прокси поверх скрытой ленты. */
  welcome: { open: false, done: false, mutedByUs: false, muteTouched: false },
  /** Результат поиска локального прокси для мастера. */
  proxyScan: { state: 'idle', items: [] },
  /** Локальный обход DPI: фрагментация TLS без прокси и VPN (см. dpi-bypass.js). */
  dpi: {
    enabled: false,
    active: false,
    port: 0,
    malwDns: false,
    dnsPreset: 'off',
    dnsCustomUrl: '',
  },
  /** Проверка соединения через прокси/DPI. */
  proxyTest: { state: 'idle', ms: 0, text: '' },
  /** Профили аккаунтов (изолированные сессии TikTok). */
  profiles: { active: 'default', list: [{ id: 'default', name: 'Основной' }] },
  /** Локальная история просмотров. */
  history: [],
  /** Заметки и теги к авторам. */
  creatorNotes: [],
  /** Цикл отрезка A–B текущего видео. */
  abLoop: { a: null, b: null, enabled: false },
  /** Режим темы оболочки: 'system' | 'dark'. */
  themeMode: 'dark',
  /** Тёмная ли сейчас оболочка (учитывает системную тему). */
  themeDark: true,
  /** Чисто чёрный AMOLED-фон поверх тёмной темы. */
  themeAmoled: false,
  /** Менять ли палитру оформления на случайную при каждом запуске. */
  themeRandomOnStart: false,
  /** Цветовая палитра MD3 Expressive (см. md3-palettes.js). */
  themePalette: 'octo-lavender',
  /** Пользовательские цвета палитры 'custom'. */
  themeCustom: { primary: '#8c84a9', secondary: '', tertiary: '', surface: '', text: '' },
  /** Настройки переливания цветов: диапазон оттенков и скорость. */
  themeRainbow: { hueFrom: 0, hueTo: 360, speed: 1 },
  /** Динамические токены для режима переливания цветов. */
  themeRainbowTokens: null,
  /** Настройки плеера, которых нет у сайта. */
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
  },
  /** Кеш настройки «закрывать в трей» — чтобы не читать диск на каждый pushState. */
  closeToTray: false,
  /** Последняя резервная копия состояния: показывается в панели. */
  backups: { latest: '', count: 0 },
  /** Локальные данные: размеры и удаление по пунктам. */
  privacy: { items: [], totalBytes: 0, updatedAt: 0 },
  /** Безопасный режим после двух падений подряд. */
  safeMode: false,
  /** Экономный режим и питание: влияет на фоновые скрипты. */
  eco: false,
  ecoOnBattery: true,
  onBattery: false,
  memoryGuard: true,
  /** Облегчённый режим для слабых ПК: отключает декоративную анимацию и фон. */
  lowSpecMode: false,
  /** Локальный дисковый кэш статических элементов TikTok Web. */
  webCache: true,
  /** Выбранный пользователем канал автообновлений ('stable' | 'dev'). */
  updateChannel: 'stable',
  /** Канал текущей запущенной сборки по её версии ('stable' | 'dev'). */
  buildChannel: 'stable',
  /** Страница не загрузилась: показываем свой экран вместо белого. */
  offline: false,
  /** Основной документ ещё грузится: показываем экран загрузки с логотипом. */
  viewLoading: false,
  /**
   * Состояние косметических правил для панели функций.
   * @type {Array<{ id: string, label: string, hint: string, enabled: boolean }>}
   */
  cosmetics: COSMETIC_RULES.map((rule) => ({
    id: rule.id,
    label: rule.label,
    hint: rule.hint || '',
    enabled: rule.default,
    experimental: Boolean(rule.experimental),
  })),
  pipActive: false,
  /** Автолистание ленты в режиме PiP. */
  pipAuto: true,
  /** Подстраивать окно PiP под экран и пропорции видео. */
  pipAdaptive: false,
  /** Играет ли сейчас видео (для кнопки play/pause в полосе PiP). */
  playing: false,
  unread: 0,
  /**
   * @type {{
   *   open: boolean,
   *   text: string,
   *   matches: number,
   *   active: number,
   *   requestId: number,
   * }}
   */
  find: { open: false, text: '', matches: 0, active: 0, requestId: 0 },
  /** @type {{ name: string, percent: number } | null} */
  download: null,
  /**
   * Очередь и история загрузок текущей сессии.
   * @type {Array<{
   *   id: string,
   *   name: string,
   *   percent: number,
   *   state: 'progressing' | 'completed' | 'cancelled' | 'failed',
   *   path: string,
   *   totalBytes: number,
   *   receivedBytes: number,
   * }>}
   */
  downloads: [],
  sleepTimerEnds: 0,
  sleepTimerMinutes: 0,
  /** Режим таймера сна: off, minutes, end (до конца ролика) или videos. */
  sleepTimerMode: 'off',
  /** Сколько видео выбрал пользователь в режиме «стоп после N видео». */
  sleepTimerVideos: 3,
  /** Сколько роликов ещё осталось до остановки. */
  sleepTimerVideosLeft: 0,
  /** Плавно гасить звук перед остановкой. */
  sleepTimerFade: false,
  /** Клавиатурная лента: J/K/L, пробел, цифры и «?». */
  feedKeys: true,
  /** Автопауза, если системного ввода нет N минут (0 — выключена). */
  idlePause: 0,
  /** Не давать экрану засыпать, пока идёт воспроизведение. */
  keepAwake: false,
  /** Состояние редактора горячих клавиш для панели. */
  keymapState: { profile: 'default', profiles: [], rows: [] },
  /** Субтитры по умолчанию и их оформление (см. captions.js). */
  subtitles: { enabled: false, size: 100, background: true, outline: true },
  /** Дата публикации текущего ролика, если сайт её показывает. */
  videoDate: '',
  /** Разрешение, битрейт и поддержка HEVC у текущего потока. */
  videoQuality: { width: 0, height: 0, bitrate: 0, hevc: false },
  /** Аппаратное декодирование на Linux: настройка и доступность переключателя. */
  hardwareVideo: { enabled: false, supported: process.platform === 'linux' },
  /** QR текущей страницы: матрица модулей, которую renderer рисует на canvas. */
  qr: null,
  /** Режим «только полоса»: сайт скрыт, остаётся компактный пульт. */
  barOnly: false,
  /** Настройки таймера сна для страничного скрипта плеера. */
  sleepPage: { endsAt: 0, stopAtEnd: false, videosLeft: null, fade: false },
  /** Список аудиовыходов, собранный в странице сайта. */
  audioDevices: [],
  /** Позиция и длительность ролика для полосы PiP. */
  pipTime: 0,
  pipDuration: 0,
  autostart: false,
  linkHandler: false,
  startInTray: false,
  /** Автоматически пролистывать рекламные ролики в ленте. */
  adsSkip: false,
  /** Пропускать рекламу и в режиме PiP. */
  adsInPip: true,
  /** Сколько рекламных роликов пропущено и когда. */
  adsSkipped: 0,
  adJournal: [],
  /** Подмена региона: пресет страны и адрес прокси (см. region.js). */
  region: { preset: 'off', proxy: '' },
  /** Язык интерфейса оболочки (см. i18n.js). */
  language: 'ru',
  /** Язык сайта TikTok: auto или id из SITE_LANGUAGES (см. region.js). */
  siteLanguage: 'auto',
  /** Результат проверки внешнего IP через текущий прокси. */
  regionCheck: { state: 'idle', text: 'Проверить' },
  /** Установлен ли AppImage в пользовательское меню приложений. */
  appimageInstalled: false,
  /** Стикеры пользователя: файлы лежат в userData, здесь только метаданные. */
  stickers: {
    items: [],
    packs: [],
    dir: '',
  },
  /** Кэш подтверждённых серверных огоньков чата. */
  streaks: {
    count: 0,
    atRiskCount: 0,
    items: [],
  },
  /** Сводка системы плагинов для панели, палитры и трея. */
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
    statusWidgets: [],
    hasOmniboxProviders: false,
    docsUrl: '',
    rulesUrl: '',
  },
  /** Сводка ИИ-агента «Окти» для интерфейса (без сырого API-ключа). */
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
  toastSeq: 0,
};

function sendToWindow(channel, payload) {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  const wc = ctx.win.webContents;
  // Окно может быть уже закрыто, а webContents — уничтожен: send() в этот
  // момент бросает «Object has been destroyed» и роняет main-процесс.
  if (!wc || wc.isDestroyed()) return;
  try {
    wc.send(channel, payload);
  } catch {
    /* гонка с закрытием окна */
  }
}

function toast(text) {
  let value = text;
  try {
    // Ленивый require: i18n сам зависит от app-context, поэтому на старте
    // модулей его здесь ещё нет.
    value = require('./i18n').t(text);
  } catch {
    /* язык ещё не готов — показываем исходную строку */
  }
  logger.info('toast', String(text || ''));
  sendToWindow('octo:state', { toast: { id: ++ctx.toastSeq, text: value } });
}

// Минимальная ширина ленты, которую чат оставляет при доке. Панель чата не
// должна поджимать ленту до нечитаемой полоски.
const CHAT_FEED_MIN = 320;

/** Видно ли кастомное левое меню навигации в текущем режиме окна. */
function isSideNavVisible() {
  return (
    !ctx.htmlFullscreen &&
    !ctx.ambient &&
    !ctx.pipActive &&
    !ctx.barOnly &&
    !ctx.offline &&
    !ctx.welcome.open
  );
}

let layoutTimer = null;
let lastViewBounds = null;
let shownWin = null;
let pendingStateDeferred = false;
let uiAssetsRevision = 1;
let sentUiAssetsRevision = 0;
let sentUiAssetsWin = null;
let sentUiFontRef = null;
let sentUiCustomRef = null;
let sentTopbarButtonsRef = null;

function bumpUiAssetsRevision() {
  uiAssetsRevision += 1;
}

function markWindowShown() {
  shownWin = ctx.win || null;
}

/** Фактическая ширина кастомного левого меню в DIP. */
function sideNavWidth(knownWinWidth) {
  if (!isSideNavVisible()) return 0;
  const winWidth =
    knownWinWidth !== undefined
      ? knownWinWidth
      : ctx.win && !ctx.win.isDestroyed()
        ? ctx.win.getContentSize()[0]
        : 1280;
  const scale = ctx.uiScale || 1;
  const css = ctx.sideNavCollapsed || winWidth / scale < 1100 ? SIDENAV_COLLAPSED_W : SIDENAV_W;
  return Math.round(css * scale);
}

/** Фактическая ширина правой быстрой панели (плагинов или ИИ-агента) в DIP. */
function pluginsDrawerWidth(knownWinWidth) {
  const isDrawer = ctx.popover === 'plugins' || ctx.popover === 'agent';
  if (
    !isDrawer ||
    ctx.htmlFullscreen ||
    ctx.ambient ||
    ctx.pipActive ||
    ctx.barOnly ||
    ctx.offline ||
    ctx.welcome.open ||
    ctx.paletteOpen ||
    ctx.panelOpen ||
    ctx.pluginsOpen ||
    ctx.pluginDialogOpen ||
    ctx.appDialogOpen
  ) {
    return 0;
  }
  const winWidth =
    knownWinWidth !== undefined
      ? knownWinWidth
      : ctx.win && !ctx.win.isDestroyed()
        ? ctx.win.getContentSize()[0]
        : 1280;
  const isWideAgent = ctx.popover === 'agent' && Boolean(ctx.aiAgent?.wideDrawer);
  const baseWidth =
    ctx.popover === 'agent'
      ? isWideAgent
        ? AGENT_DRAWER_WIDE_W
        : AGENT_DRAWER_W
      : PLUGINS_DRAWER_W;
  const maxRatio = isWideAgent ? 0.56 : 0.45;
  return Math.min(
    Math.round(baseWidth * (ctx.uiScale || 1)),
    Math.max(0, Math.round(winWidth * maxRatio)),
  );
}

/** Ширина, доступная сайту и док-панели чата. */
function contentWidth() {
  if (!ctx.win || ctx.win.isDestroyed()) return 0;
  const [width] = ctx.win.getContentSize();
  return Math.max(0, width - sideNavWidth(width) - pluginsDrawerWidth(width));
}

/**
 * Предел ширины чата. В доке оставляем ленте минимум, поверх ленты — ничего:
 * перекрытой ленте место не нужно, и чат может занять всё окно.
 */
function chatWidthLimit(available = contentWidth()) {
  const spare = ctx.chatDock === false ? 0 : CHAT_FEED_MIN;
  return Math.max(200, available - spare);
}

let viewHidden = false;
let lastViewVisible = null;
const chatEmulationState = new WeakMap();

/**
 * Держит десктопный viewport для скрытого движка `chatView` в режиме кастомного
 * чата, чтобы TikTok не прятал список переписок в узкой 420px-панели.
 */
function syncChatEngineViewport(chat, { emulate = false, height = 900, force = false } = {}) {
  const wc = chat?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const targetH = Math.max(900, Math.round(Number(height) || 900));
  const targetW = 1040;
  const prev = chatEmulationState.get(wc);
  if (emulate) {
    if (!force && prev && prev.emulate && prev.width === targetW && prev.height === targetH) {
      return;
    }
    try {
      if (typeof wc.enableDeviceEmulation === 'function') {
        wc.enableDeviceEmulation({
          screenPosition: 'desktop',
          screenSize: { width: targetW, height: targetH },
          viewPosition: { x: 0, y: 0 },
          deviceScaleFactor: 0,
          viewSize: { width: targetW, height: targetH },
          scale: 1,
        });
        chatEmulationState.set(wc, { emulate: true, width: targetW, height: targetH });
        logger.debug('chat', 'engine viewport emulation enabled', {
          width: targetW,
          height: targetH,
        });
      }
    } catch (err) {
      logger.warn('chat', 'enableDeviceEmulation failed', {
        err: String(err?.message || err).slice(0, 120),
      });
    }
  } else if (force || (prev && prev.emulate)) {
    try {
      if (typeof wc.disableDeviceEmulation === 'function') {
        wc.disableDeviceEmulation();
      }
      chatEmulationState.delete(wc);
      if (prev && prev.emulate) {
        logger.debug('chat', 'engine viewport emulation disabled');
      }
    } catch {
      /* webContents закрывается */
    }
  }
}

function getTabs() {
  try {
    return require('./tabs');
  } catch {
    return null;
  }
}

function getPanelWindow() {
  try {
    return require('./plugins/panel-window');
  } catch {
    return null;
  }
}

/** Активный view контента: вкладка (если открыта и выбрана) или основная лента. */
function activeView() {
  const tabs = getTabs();
  if (tabs && !tabs.isFeedActive()) {
    const tabView = tabs.activeView();
    if (tabView) return tabView;
  }
  return ctx.view || null;
}

/** Активный webContents контента: вкладка или основная лента. */
function activeContents() {
  const view = activeView();
  const wc = view?.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

/** Показать view только когда нет оверлеев (настройки, палитра, мастер, экран ошибки). */
function syncViewVisibility() {
  if (!ctx.view || typeof ctx.view.setVisible !== 'function') return;
  if (ctx.view.webContents && ctx.view.webContents.isDestroyed()) return;
  const tabs = getTabs();
  const activeTab = tabs ? tabs.activeTab() : null;
  const feedActive = !activeTab;
  const overlayHidden =
    ctx.paletteOpen ||
    ctx.panelOpen ||
    ctx.pluginsOpen ||
    ctx.pluginDialogOpen ||
    ctx.appDialogOpen ||
    ctx.barOnly ||
    ctx.welcome.open;
  const visible = !ctx.offline && !ctx.viewLoading && !overlayHidden;
  const feedVisible = feedActive && visible;
  const tabVisible = !feedActive && !overlayHidden;
  if (lastViewVisible !== (feedActive ? feedVisible : tabVisible)) {
    lastViewVisible = feedActive ? feedVisible : tabVisible;
    logger.debug('view', 'visibility changed', {
      visible: lastViewVisible,
      feedActive,
      offline: ctx.offline,
      loading: ctx.viewLoading,
      panel: ctx.panelOpen,
      plugins: ctx.pluginsOpen,
      palette: ctx.paletteOpen,
      welcome: ctx.welcome.open,
      barOnly: ctx.barOnly,
    });
  }
  try {
    ctx.view.setVisible(feedVisible);
    if (tabs) {
      for (const tabView of tabs.allViews()) {
        if (!tabView || tabView.webContents?.isDestroyed()) continue;
        tabView.setVisible(tabVisible && tabView === activeTab?.view);
      }
    }
    const targetVisible = feedActive ? feedVisible : tabVisible;
    const targetView = feedActive ? ctx.view : activeTab?.view;
    if (targetVisible && viewHidden) {
      viewHidden = false;
      targetView?.webContents?.invalidate?.();
      try {
        require('./media').repaint();
      } catch {
        /* view ещё не готов */
      }
    } else if (!targetVisible) {
      viewHidden = true;
    }
  } catch {
    /* view уже закрывается */
  }
}

/** Контент сайта занимает всё окно, кроме верхней полосы, левого меню и панели чата. */
function layout() {
  if (!ctx.win || ctx.win.isDestroyed() || !ctx.view) return;
  const wc = ctx.view.webContents;
  if (wc && wc.isDestroyed()) return;
  try {
    const [width, height] = ctx.win.getContentSize();
    const top = ctx.htmlFullscreen || ctx.ambient ? 0 : ctx.chromeHeight;
    const sideW = sideNavWidth(width);
    const rightW = pluginsDrawerWidth(width);
    const available = Math.max(0, width - sideW - rightW);

    // Чат виден только в обычном окне; в PiP, полном экране и оверлеях он спрятан.
    const chat = ctx.chatView;
    const customChat = ctx.customChatView;
    const chatAlive = Boolean(chat && !chat.webContents.isDestroyed());
    const customChatAlive = Boolean(customChat && !customChat.webContents.isDestroyed());
    const useCustomChat = ctx.chatCustomUi !== false;
    const overlayBlocked =
      ctx.htmlFullscreen ||
      ctx.ambient ||
      ctx.pipActive ||
      ctx.paletteOpen ||
      ctx.panelOpen ||
      ctx.pluginsOpen ||
      ctx.pluginDialogOpen ||
      ctx.appDialogOpen ||
      ctx.barOnly ||
      ctx.welcome.open;
    const activeChatAlive = useCustomChat ? customChatAlive : chatAlive;
    const chatVisible = activeChatAlive && ctx.chatOpen && !overlayBlocked;
    const chatWidth = Math.min(ctx.chatWidth, chatWidthLimit(available));
    // «Док» поджимает ленту; иначе панель лежит поверх неё, как раньше.
    const docked = chatVisible && ctx.chatDock !== false;

    const baseContentX = sideW + (docked ? chatWidth + CHAT_HANDLE_W : 0);
    const baseContentW = Math.max(0, available - (docked ? chatWidth + CHAT_HANDLE_W : 0));
    const contentH = Math.max(0, height - top);

    const sb = ctx.pluginSidebar;
    const sbAlive = Boolean(sb && sb.view && !sb.view.webContents?.isDestroyed());
    const sbOverlayHidden =
      ctx.htmlFullscreen ||
      ctx.ambient ||
      ctx.pipActive ||
      ctx.paletteOpen ||
      ctx.panelOpen ||
      ctx.pluginsOpen ||
      ctx.pluginDialogOpen ||
      ctx.appDialogOpen ||
      ctx.barOnly ||
      ctx.welcome.open ||
      (sb?.side !== 'left' && (ctx.popover === 'plugins' || ctx.popover === 'agent'));
    const sbVisible = sbAlive && !sbOverlayHidden;
    let sbWidth = 0;
    if (sbAlive) {
      sb.view.setVisible(sbVisible);
      if (sbVisible) {
        sbWidth = Math.min(sb.width, Math.max(220, Math.round(baseContentW * 0.45)));
        const sbX = sb.side === 'left' ? baseContentX : baseContentX + baseContentW - sbWidth;
        sb.view.setBounds({
          x: sbX,
          y: top,
          width: sbWidth,
          height: contentH,
        });
      }
    }

    const nextViewBounds = {
      x: baseContentX + (sbVisible && sb.side === 'left' ? sbWidth : 0),
      y: top,
      width: Math.max(0, baseContentW - sbWidth),
      height: contentH,
    };
    if (
      !lastViewBounds ||
      lastViewBounds.win !== ctx.win ||
      lastViewBounds.view !== ctx.view ||
      lastViewBounds.x !== nextViewBounds.x ||
      lastViewBounds.y !== nextViewBounds.y ||
      lastViewBounds.width !== nextViewBounds.width ||
      lastViewBounds.height !== nextViewBounds.height
    ) {
      ctx.view.setBounds(nextViewBounds);
      lastViewBounds = { win: ctx.win, view: ctx.view, ...nextViewBounds };
    }

    const tabs = getTabs();
    const activeTabView = tabs && !tabs.isFeedActive() ? tabs.activeView() : null;
    if (activeTabView && !activeTabView.webContents.isDestroyed()) {
      const prev = activeTabView.getBounds();
      if (
        prev.x !== nextViewBounds.x ||
        prev.y !== nextViewBounds.y ||
        prev.width !== nextViewBounds.width ||
        prev.height !== nextViewBounds.height
      ) {
        activeTabView.setBounds(nextViewBounds);
      }
    }

    syncViewVisibility();

    const chatRect = {
      x: sideW,
      y: top,
      width: chatWidth,
      height: Math.max(0, height - top),
    };

    if (chat && !chat.webContents.isDestroyed()) {
      const showEngine = chatVisible;
      chat.setVisible(showEngine);
      try {
        chat.webContents.setAudioMuted(Boolean(useCustomChat));
      } catch {
        /* webContents уже закрывается */
      }
      if (showEngine) {
        const previous = chat.getBounds();
        chat.setBounds(chatRect);
        const emulateViewport = Boolean(useCustomChat && chatRect.width < 980);
        syncChatEngineViewport(chat, {
          emulate: emulateViewport,
          height: chatRect.height,
        });
        // Размер поменялся без участия окна: страница сообщений может остаться
        // в старой раскладке, пока не дёрнуть край окна. Пусть пересоберёт сама.
        if (
          ctx.chatRelayout &&
          (previous.width !== chatRect.width || previous.height !== chatRect.height)
        ) {
          ctx.chatRelayout(chat);
        }
      } else {
        syncChatEngineViewport(chat, { emulate: false });
      }
    }

    if (customChat && !customChat.webContents.isDestroyed()) {
      const customVisible = useCustomChat && chatVisible;
      customChat.setVisible(customVisible);
      if (customVisible) {
        // Держим кастомный UI строго поверх веб-движка chatView, чтобы
        // веб-движок оставался с реальным viewport (innerW/innerH > 0), но был
        // полностью перекрыт нашим интерфейсом.
        if (chat && !chat.webContents.isDestroyed()) {
          const children = ctx.win.contentView.children || [];
          const chatIdx = children.indexOf(chat);
          const customIdx = children.indexOf(customChat);
          if (chatIdx >= 0 && customIdx >= 0 && customIdx < chatIdx) {
            ctx.win.contentView.addChildView(customChat);
            if (ctx.pluginPopover?.view && !ctx.pluginPopover.view.webContents?.isDestroyed()) {
              ctx.win.contentView.addChildView(ctx.pluginPopover.view);
            }
          }
        }
        customChat.setBounds(chatRect);
      }
    }

    const pop = ctx.pluginPopover;
    const popAlive = Boolean(pop && pop.view && !pop.view.webContents?.isDestroyed());
    if (popAlive) {
      const popVisible =
        !ctx.htmlFullscreen &&
        !ctx.ambient &&
        !ctx.pipActive &&
        !ctx.paletteOpen &&
        !ctx.panelOpen &&
        !ctx.pluginsOpen &&
        !ctx.pluginDialogOpen &&
        !ctx.appDialogOpen &&
        !ctx.barOnly &&
        !ctx.welcome.open &&
        !ctx.popover;
      pop.view.setVisible(popVisible);
      if (popVisible) {
        const popW = Math.min(pop.width, Math.max(200, width - 16));
        const popH = Math.min(pop.height, Math.max(120, height - top - 16));
        let popX;
        if (Number.isFinite(pop.anchorX)) {
          popX = Math.round(pop.anchorX);
        } else if (pop.anchor === 'left') {
          popX = sideW + 8;
        } else if (pop.anchor === 'center') {
          popX = Math.round((width - popW) / 2);
        } else {
          popX = width - popW - 12;
        }
        popX = Math.min(Math.max(8, width - popW - 8), Math.max(8, popX));
        pop.view.setBounds({
          x: popX,
          y: top + 6,
          width: popW,
          height: popH,
        });
      }
    }
  } catch {
    /* окно или view уже закрываются */
  }
}

/**
 * После сдвига WebContentsView открывается полоса нашего renderer.
 * На Wayland композитор иногда оставляет её чёрной до следующей
 * инвалидации — просим окно перерисоваться, в том числе на следующем кадре.
 */
function repaintWindow() {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  const wc = ctx.win.webContents;
  if (!wc || wc.isDestroyed()) return;
  try {
    wc.invalidate();
  } catch {
    /* окно уже закрывается */
  }
}

function scheduleLayout(delayMs = 16) {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  if (layoutTimer) return;
  layoutTimer = setTimeout(() => {
    layoutTimer = null;
    layout();
  }, delayMs);
  if (typeof layoutTimer.unref === 'function') layoutTimer.unref();
}

function syncBackgroundThrottling() {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  const hiddenOrMinimized = !ctx.win.isVisible() || ctx.win.isMinimized();
  const tabs = getTabs();
  const activeTabWc = tabs && !tabs.isFeedActive() ? tabs.activeContents() : null;
  const feedThrottled = Boolean(
    activeTabWc || (hiddenOrMinimized && !ctx.playing && !ctx.viewLoading),
  );
  if (ctx.view?.webContents && !ctx.view.webContents.isDestroyed()) {
    try {
      ctx.view.webContents.setBackgroundThrottling(feedThrottled);
    } catch {
      /* окно закрывается */
    }
  }
  if (ctx.chatView?.webContents && !ctx.chatView.webContents.isDestroyed()) {
    try {
      ctx.chatView.webContents.setBackgroundThrottling(
        Boolean((hiddenOrMinimized && !ctx.playing) || (ctx.lowSpecMode && hiddenOrMinimized)),
      );
    } catch {
      /* окно закрывается */
    }
  }
  if (tabs) {
    for (const tabWc of tabs.allWebContents()) {
      if (!tabWc || tabWc.isDestroyed()) continue;
      try {
        tabWc.setBackgroundThrottling(hiddenOrMinimized || tabWc !== activeTabWc);
      } catch {
        /* окно закрывается */
      }
    }
  }
  try {
    require('./plugins').setBackgroundThrottling(Boolean(ctx.lowSpecMode || hiddenOrMinimized));
  } catch {
    /* плагины ещё не инициализированы */
  }
}

function layoutSoon() {
  layout();
  repaintWindow();
  setTimeout(() => {
    layout();
    repaintWindow();
  }, 40);
}

/** Открыть/закрыть оверлей настроек поверх главного окна. */
function setPanelOpen(open) {
  const next = Boolean(open);
  if (next === ctx.panelOpen) return;
  ctx.panelOpen = next;
  logger.info('ui', 'panel toggle', { open: next });
  if (next) {
    getPanelWindow()?.closePopover?.();
    ctx.popover = null;
    ctx.pluginsOpen = false;
    if (!ctx.privacy.updatedAt) {
      try {
        require('./privacy')
          .refresh()
          .catch(() => {});
      } catch {
        /* модуль приватности ещё не загружен */
      }
    }
  } else {
    ctx.panelSearchActive = false;
  }
  layoutSoon();

  if (ctx.win && !ctx.win.isDestroyed()) {
    const wc = ctx.win.webContents;
    if (next && wc && !wc.isDestroyed()) wc.focus();
    else if (
      !next &&
      !ctx.pluginsOpen &&
      !ctx.paletteOpen &&
      !ctx.pluginDialogOpen &&
      !ctx.appDialogOpen &&
      !ctx.welcome.open &&
      !ctx.find.open
    ) {
      activeContents()?.focus();
    }
  }

  pushState();
}

/** Показать/скрыть модальный диалог плагина поверх основного окна. */
function setPluginDialogOpen(open) {
  const next = Boolean(open);
  if (next === ctx.pluginDialogOpen) return;
  ctx.pluginDialogOpen = next;
  syncViewVisibility();
  if (next && ctx.chatView && !ctx.chatView.webContents.isDestroyed()) {
    try {
      ctx.chatView.setVisible(false);
    } catch {
      /* view уже закрывается */
    }
  }
  if (next && ctx.customChatView && !ctx.customChatView.webContents.isDestroyed()) {
    try {
      ctx.customChatView.setVisible(false);
    } catch {
      /* view уже закрывается */
    }
  }
  if (!next) layout();
  repaintWindow();
  setTimeout(repaintWindow, 40);

  if (ctx.win && !ctx.win.isDestroyed()) {
    const wc = ctx.win.webContents;
    if (next && wc && !wc.isDestroyed()) wc.focus();
    else if (
      !next &&
      !ctx.panelOpen &&
      !ctx.pluginsOpen &&
      !ctx.paletteOpen &&
      !ctx.appDialogOpen &&
      !ctx.welcome.open &&
      !ctx.find.open
    ) {
      activeContents()?.focus();
    }
  }
}

/** Показать/скрыть модальный диалог приложения поверх основного окна. */
function setAppDialogOpen(open) {
  const next = Boolean(open);
  if (next === ctx.appDialogOpen) return;
  ctx.appDialogOpen = next;
  syncViewVisibility();
  if (next && ctx.chatView && !ctx.chatView.webContents.isDestroyed()) {
    try {
      ctx.chatView.setVisible(false);
    } catch {
      /* view уже закрывается */
    }
  }
  if (next && ctx.customChatView && !ctx.customChatView.webContents.isDestroyed()) {
    try {
      ctx.customChatView.setVisible(false);
    } catch {
      /* view уже закрывается */
    }
  }
  if (!next) layout();
  repaintWindow();
  setTimeout(repaintWindow, 40);

  if (ctx.win && !ctx.win.isDestroyed()) {
    const wc = ctx.win.webContents;
    if (next && wc && !wc.isDestroyed()) wc.focus();
    else if (
      !next &&
      !ctx.panelOpen &&
      !ctx.pluginsOpen &&
      !ctx.paletteOpen &&
      !ctx.pluginDialogOpen &&
      !ctx.welcome.open &&
      !ctx.find.open
    ) {
      activeContents()?.focus();
    }
  }
}

/** Открыть/закрыть оверлей менеджера плагинов поверх главного окна. */
function setPluginsOpen(open) {
  const next = Boolean(open);
  if (next === ctx.pluginsOpen) return;
  ctx.pluginsOpen = next;
  logger.info('ui', 'plugins overlay toggle', { open: next });
  if (next) {
    getPanelWindow()?.closePopover?.();
    ctx.popover = null;
    ctx.panelOpen = false;
  }
  layoutSoon();

  if (ctx.win && !ctx.win.isDestroyed()) {
    const wc = ctx.win.webContents;
    if (next && wc && !wc.isDestroyed()) wc.focus();
    else if (
      !next &&
      !ctx.panelOpen &&
      !ctx.paletteOpen &&
      !ctx.pluginDialogOpen &&
      !ctx.appDialogOpen &&
      !ctx.welcome.open &&
      !ctx.find.open
    ) {
      activeContents()?.focus();
    }
  }

  pushState();
}

/**
 * Открыть быстрое меню под полосой заголовка: «stickers», «plugins» или «agent».
 * Меню живёт в renderer, но состояние хранится здесь, чтобы Esc и команды
 * из меню/трея закрывали его так же, как настройки.
 */
function setPopover(id, { toggle = true } = {}) {
  const prev = ctx.popover;
  let next = id === 'stickers' || id === 'plugins' || id === 'agent' ? id : null;
  if (next === 'agent' && !ctx.aiAgent?.enabled) next = null;
  // Повторный клик по той же кнопке закрывает меню, а команда «добавить»
  // должна только открыть его, даже если оно уже открыто.
  if (toggle && next && next === prev) next = null;
  if (next === prev) return;
  ctx.popover = next;
  logger.info('ui', 'popover toggle', { popover: next });
  if (next) getPanelWindow()?.closePopover?.();

  let needLayout = prev === 'plugins' || next === 'plugins' || prev === 'agent' || next === 'agent';
  if (next && (ctx.panelOpen || ctx.pluginsOpen)) {
    ctx.panelOpen = false;
    ctx.pluginsOpen = false;
    needLayout = true;
  }
  if (needLayout) layoutSoon();

  pushState();
}

/** Синхронизировать состояние косметики для интерфейса. */
function setCosmeticsState(saved = {}) {
  ctx.cosmetics = COSMETIC_RULES.map((rule) => ({
    id: rule.id,
    label: rule.label,
    hint: rule.hint || '',
    enabled: saved[rule.id] === undefined ? rule.default : saved[rule.id] === true,
    experimental: Boolean(rule.experimental),
  }));
}

/** Сводка плагинов обновляется из plugins/index.js, чтобы не плодить циклы. */
function setPluginsState(summary) {
  if (!summary || typeof summary !== 'object') return;
  ctx.plugins = {
    ...ctx.plugins,
    ...summary,
    items: Array.isArray(summary.items)
      ? summary.items.map((item) => ({ ...item }))
      : ctx.plugins.items,
    rows: Array.isArray(summary.rows) ? summary.rows.map((row) => ({ ...row })) : ctx.plugins.rows,
    commands: Array.isArray(summary.commands)
      ? summary.commands.map((command) => ({ ...command }))
      : ctx.plugins.commands,
  };
}

/**
 * Палитра команд — модальное окно нашего интерфейса. На время показа
 * прячем WebContentsView, иначе он перекроет затемнение и карточку.
 */
function setPaletteOpen(open) {
  const next = Boolean(open);
  if (next === ctx.paletteOpen) return;
  ctx.paletteOpen = next;
  if (next) {
    getPanelWindow()?.closePopover?.();
    if (ctx.popover) ctx.popover = null;
  }
  logger.info('ui', 'palette toggle', { open: next });

  syncViewVisibility();

  // Палитра — модальное окно поверх всего: спрятать нужно и панель чата,
  // иначе она окажется выше затемнения. При закрытии layout вернёт её.
  if (next && ctx.chatView && !ctx.chatView.webContents.isDestroyed()) {
    try {
      ctx.chatView.setVisible(false);
    } catch {
      /* view уже закрывается */
    }
  }
  if (next && ctx.customChatView && !ctx.customChatView.webContents.isDestroyed()) {
    try {
      ctx.customChatView.setVisible(false);
    } catch {
      /* view уже закрывается */
    }
  }
  if (!next) layout();

  repaintWindow();
  setTimeout(repaintWindow, 40);

  if (ctx.win && !ctx.win.isDestroyed()) {
    const wc = ctx.win.webContents;
    if (next && wc && !wc.isDestroyed()) wc.focus();
    else if (!next) {
      activeContents()?.focus();
    }
  }

  pushState();
}

/**
 * Мастер первого запуска — модальный экран нашего интерфейса. Он тоже прячет
 * WebContentsView, иначе лента TikTok перекроет карточку.
 */
function setWelcomeOpen(open) {
  const next = Boolean(open);
  if (next === ctx.welcome.open) return;
  ctx.welcome.open = next;
  logger.info('ui', 'welcome toggle', { open: next });
  applyWelcomeAudio(next);

  layoutSoon();

  if (ctx.win && !ctx.win.isDestroyed()) {
    const wc = ctx.win.webContents;
    if (wc && !wc.isDestroyed()) wc.focus();
  }

  pushState();
}

/**
 * Звук ленты под мастером: view скрыт, но видео продолжает играть, а Electron
 * по умолчанию разрешает автозапуск со звуком. Глушим на время мастера и
 * возвращаем звук, только если пользователь не трогал его сам.
 */
function applyWelcomeAudio(open, wc = ctx.view?.webContents) {
  if (!wc || wc.isDestroyed()) return;
  try {
    if (open) {
      ctx.welcome.mutedByUs = !wc.isAudioMuted();
      if (ctx.welcome.mutedByUs) wc.setAudioMuted(true);
      ctx.welcome.muteTouched = false;
      return;
    }
    if (ctx.welcome.mutedByUs && !ctx.welcome.muteTouched) wc.setAudioMuted(false);
    ctx.welcome.mutedByUs = false;
    ctx.welcome.muteTouched = false;
  } catch {
    /* view уже закрывается */
  }
}

/** Настройка «закрывать в трей» меняется из панели и трея. */
function setCloseToTray(value) {
  ctx.closeToTray = Boolean(value);
}

/** Renderer сообщает фактическую высоту своего интерфейса (панель поиска). */
function clampUiScale(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 1;
  return Math.min(1.75, Math.max(0.75, Math.round(number * 100) / 100));
}

function scaledChromeHeight(css, scale = ctx.uiScale || 1) {
  if (css <= 0) return 0;
  return Math.min(MAX_CHROME_H, Math.max(Math.round(css * scale), 1));
}

/** Масштаб интерфейса: меняет только нашу полосу, панель и диалоги. */
function setUiScale(value) {
  const next = clampUiScale(value);
  if (next === ctx.uiScale) return ctx.uiScale;
  ctx.uiScale = next;
  logger.info('ui', 'ui scale changed', { uiScale: next });
  if (ctx.win && !ctx.win.isDestroyed()) {
    try {
      ctx.win.webContents.setZoomFactor(next);
    } catch {
      /* окно ещё не загрузилось */
    }
  }
  try {
    require('./chat-ui').syncZoom?.(next);
  } catch {
    /* модуль ещё не загружен */
  }
  const minCss = ctx.topbarHidden ? 0 : TITLEBAR_H;
  const css = Math.max(minCss, ctx.chromeHeightCss || minCss);
  ctx.chromeHeight = scaledChromeHeight(css, next);
  layoutSoon();
  pushState();
  return ctx.uiScale;
}

function restoreChromeHeight() {
  const minCss = ctx.topbarHidden ? 0 : TITLEBAR_H;
  const css = Math.max(minCss, ctx.chromeHeightCss || minCss);
  ctx.chromeHeight = scaledChromeHeight(css);
  return ctx.chromeHeight;
}

function setChromeHeight(px) {
  // В амбиентном режиме, PiP, «только полосе» и полноэкранном сайте высоту
  // задаёт режим. Запоздавший замер полосы из renderer'а иначе вернул бы
  // сдвиг ленты на 44 px прямо посреди амбиента.
  if (ctx.ambient || ctx.barOnly || ctx.pipActive || ctx.htmlFullscreen) return;
  const minCss = ctx.topbarHidden ? 0 : TITLEBAR_H;
  const raw = Number(px);
  const parsed = Number.isFinite(raw) ? Math.round(raw) : minCss;
  const css = Math.min(MAX_CHROME_H, Math.max(minCss, parsed));
  ctx.chromeHeightCss = css;
  const next = scaledChromeHeight(css);
  if (next === ctx.chromeHeight) return;
  ctx.chromeHeight = next;
  layoutSoon();
}

/**
 * Считаем доступность навигации по индексам, а не через
 * navigationHistory.canGoBack(): TikTok помечает записи истории как
 * "skippable" (history.replaceState в SPA-роутере), из-за чего встроенный
 * canGoBack() возвращает false при реально доступной предыдущей странице.
 */
function canGoBack(wc) {
  if (!wc || wc.isDestroyed()) return false;
  try {
    const history = wc.navigationHistory;
    return history.length() > 1 && history.getActiveIndex() > 0;
  } catch {
    return false;
  }
}

function canGoForward(wc) {
  if (!wc || wc.isDestroyed()) return false;
  try {
    const history = wc.navigationHistory;
    const index = history.getActiveIndex();
    return index >= 0 && index < history.length() - 1;
  } catch {
    return false;
  }
}

/**
 * Шаг по истории на явный индекс.
 *
 * navigationHistory.goBack()/goForward() у TikTok не работают: SPA-роутер
 * помечает записи как "skippable", и смещение -1 схлопывается в текущую же
 * запись (запрос просто игнорируется). goToIndex(index) при этом работает.
 */
function stepHistory(delta, targetWc) {
  const wc = targetWc && !targetWc.isDestroyed?.() ? targetWc : activeContents();
  if (!wc || wc.isDestroyed()) return;
  try {
    const history = wc.navigationHistory;
    const target = history.getActiveIndex() + delta;
    if (target < 0 || target >= history.length()) return;
    logger.info('nav', 'step history', { delta, target, len: history.length() });
    history.goToIndex(target);
  } catch (err) {
    logger.warn('nav', 'step history failed', err?.message);
  }
}

const STATIC_LANGUAGES = APP_LANGUAGES.map((language) => ({
  id: language.id,
  label: language.label,
}));
const STATIC_SITE_LANGUAGES = [
  { id: 'auto', label: 'Авто (как у сайта)' },
  ...SITE_LANGUAGES.map((language) => ({ id: language.id, label: language.label })),
];

function currentState({ includeStatic = true, includeUiAssets = true } = {}) {
  const tabs = getTabs();
  const wc = activeContents() || ctx.view?.webContents;
  const alive = Boolean(wc && !wc.isDestroyed());
  const tabsPayload = tabs ? tabs.getStatePayload() : ctx.tabs;
  const payload = {
    canGoBack: canGoBack(wc),
    canGoForward: canGoForward(wc),
    loading: alive && wc.isLoading(),
    title: (alive && wc.getTitle()) || 'TikTok',
    url: (alive && wc.getURL()) || '',
    muted: alive && wc.isAudioMuted(),
    onTop: !!ctx.win && !ctx.win.isDestroyed() && ctx.win.isAlwaysOnTop(),
    maximized: !!ctx.win && !ctx.win.isDestroyed() && ctx.win.isMaximized(),
    fullscreen: !!ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen(),
    chromeHidden: ctx.htmlFullscreen,
    topbarHidden: Boolean(ctx.topbarHidden),
    zoom: alive ? Math.round(wc.getZoomFactor() * 100) : 100,
    feedTabs: ctx.feedTabs !== false,
    feedTabsNav: Boolean(ctx.feedTabsNav),
    tabs: tabsPayload,
    pip: ctx.pipActive,
    pipAuto: ctx.pipAuto,
    pipAdaptive: ctx.pipAdaptive,
    playing: ctx.playing,
    unread: ctx.unread,
    panel: ctx.panelOpen,
    pluginsOpen: ctx.pluginsOpen,
    popover: ctx.popover,
    panelWidth: PANEL_W,
    sideNavCollapsed: Boolean(ctx.sideNavCollapsed),
    sideNavWidth: SIDENAV_W,
    sideNavCollapsedWidth: SIDENAV_COLLAPSED_W,
    uiScale: ctx.uiScale,
    pendingTopbarIcon: ctx.pendingTopbarIcon || null,
    // Ширина для полоски-ручки: фактическая, а не желаемая — в узком окне
    // чат упирается в предел и ручка должна стоять на его краю.
    chat: {
      open: ctx.chatOpen,
      width: Math.min(ctx.chatWidth, chatWidthLimit()),
      dock: ctx.chatDock,
      customUi: ctx.chatCustomUi !== false,
    },
    notifications: { ...ctx.notifications },
    downloadNaming: { ...ctx.downloadNaming },
    gif: { ...ctx.gif },
    customCode: { ...ctx.customCode },
    filters: {
      enabled: ctx.filters.enabled,
      keywords: ctx.filters.keywords.slice(),
      hashtags: ctx.filters.hashtags.slice(),
      authors: ctx.filters.authors.slice(),
      hideLive: Boolean(ctx.filters.hideLive),
      hidePhoto: Boolean(ctx.filters.hidePhoto),
      minDuration: Number(ctx.filters.minDuration) || 0,
      maxDuration: Number(ctx.filters.maxDuration) || 0,
    },
    replies: ctx.replies.slice(),
    library: {
      items: ctx.library.items.map((item) => ({ ...item })),
      queue: ctx.library.queue.slice(),
    },
    stats: {
      today: { ...ctx.stats.today },
      week: { ...ctx.stats.week },
      topAuthors: ctx.stats.topAuthors.map((author) => ({ ...author })),
    },
    focus: { ...ctx.focus },
    ambient: ctx.ambient,
    palette: ctx.paletteOpen,
    welcome: { open: ctx.welcome.open, done: ctx.welcome.done },
    dpi: { ...ctx.dpi },
    proxyTest: { ...ctx.proxyTest },
    profiles: {
      active: ctx.profiles.active,
      list: ctx.profiles.list.map((item) => ({ ...item })),
    },
    history: ctx.history.map((item) => ({ ...item })),
    creatorNotes: ctx.creatorNotes.map((item) => ({
      ...item,
      tags: Array.isArray(item.tags) ? item.tags.slice() : [],
    })),
    abLoop: { ...ctx.abLoop },
    themeMode: ctx.themeMode,
    themeDark: ctx.themeDark !== false,
    themeAmoled: Boolean(ctx.themeAmoled),
    themeRandomOnStart: Boolean(ctx.themeRandomOnStart),
    themePalette: ctx.themePalette,
    themeCustom: ctx.themeCustom,
    themeRainbow: ctx.themeRainbow,
    themeTokens: ctx.themeTokens || null,
    themeRainbowTokens: ctx.themeRainbowTokens || null,
    proxyScan: {
      state: ctx.proxyScan.state,
      items: ctx.proxyScan.items.map((item) => ({ ...item })),
    },
    player: { ...ctx.player },
    cosmetics: ctx.cosmetics,
    closeToTray: ctx.closeToTray,
    backups: { ...ctx.backups },
    privacy: {
      ...ctx.privacy,
      items: ctx.privacy.items.map((item) => ({ ...item })),
    },
    safeMode: ctx.safeMode,
    eco: ctx.eco,
    ecoOnBattery: ctx.ecoOnBattery,
    onBattery: ctx.onBattery,
    memoryGuard: ctx.memoryGuard,
    lowSpecMode: Boolean(ctx.lowSpecMode),
    webCache: ctx.webCache !== false,
    updateChannel: ctx.updateChannel === 'dev' ? 'dev' : 'stable',
    buildChannel: ctx.buildChannel === 'dev' ? 'dev' : 'stable',
    offline: ctx.offline,
    viewLoading: Boolean(ctx.viewLoading),
    version: app.getVersion(),
    find: { ...ctx.find },
    download: ctx.download ? { ...ctx.download } : null,
    downloads: ctx.downloads.map((entry) => ({ ...entry })),
    sleepTimerEnds: ctx.sleepTimerEnds,
    sleepTimerMinutes: ctx.sleepTimerMinutes,
    sleepTimerMode: ctx.sleepTimerMode,
    sleepTimerVideos: ctx.sleepTimerVideos,
    sleepTimerVideosLeft: ctx.sleepTimerVideosLeft,
    sleepTimerFade: ctx.sleepTimerFade,
    feedKeys: ctx.feedKeys !== false,
    idlePause: ctx.idlePause,
    keepAwake: ctx.keepAwake,
    keymap: {
      ...ctx.keymapState,
      profiles: ctx.keymapState.profiles.map((profile) => ({ ...profile })),
      rows: ctx.keymapState.rows.map((row) => ({ ...row })),
    },
    subtitles: { ...ctx.subtitles },
    videoDate: ctx.videoDate,
    videoQuality: { ...ctx.videoQuality },
    hardwareVideo: { ...ctx.hardwareVideo },
    qr: ctx.qr ? { url: ctx.qr.url, count: ctx.qr.count, rows: ctx.qr.rows.slice() } : null,
    barOnly: ctx.barOnly,
    audioDevices: ctx.audioDevices.map((device) => ({ ...device })),
    pipTime: ctx.pipTime,
    pipDuration: ctx.pipDuration,
    autostart: ctx.autostart,
    linkHandler: {
      available: process.platform === 'linux' && !process.env.FLATPAK_ID,
      enabled: ctx.linkHandler,
    },
    startInTray: ctx.startInTray,
    adsSkip: ctx.adsSkip,
    adsInPip: ctx.adsInPip,
    adsSkipped: ctx.adsSkipped,
    adJournal: ctx.adJournal.slice(),
    stickers: {
      items: ctx.stickers.items.map((item) => ({ ...item })),
      packs: Array.isArray(ctx.stickers.packs) ? ctx.stickers.packs.slice() : [],
      dir: ctx.stickers.dir,
    },
    streaks: {
      count: Number(ctx.streaks?.count) || 0,
      atRiskCount: Number(ctx.streaks?.atRiskCount) || 0,
      items: Array.isArray(ctx.streaks?.items)
        ? ctx.streaks.items.map((item) => ({ ...item }))
        : [],
    },
    region: { ...ctx.region },
    regionCheck: { ...ctx.regionCheck },
    language: ctx.language,
    siteLanguage: ctx.siteLanguage,
    plugins: {
      ...ctx.plugins,
      items: ctx.plugins.items.map((item) => ({ ...item })),
      rows: ctx.plugins.rows.map((row) => ({ ...row })),
      commands: ctx.plugins.commands.map((command) => ({ ...command })),
    },
    aiAgent: ctx.aiAgent ? { ...ctx.aiAgent } : null,
    appimage: {
      available: Boolean(process.env.APPIMAGE),
      installed: ctx.appimageInstalled,
    },
  };
  if (includeStatic) {
    payload.regions = listRegions(findAppLanguage(ctx.language).locale);
    payload.languages = STATIC_LANGUAGES;
    payload.siteLanguages = STATIC_SITE_LANGUAGES;
    payload.dnsPresets = require('./dpi-bypass').DNS_PRESETS.map((item) => ({
      id: item.id,
      label: item.label,
    }));
  }
  if (includeUiAssets) {
    payload.uiFont = require('./ui-font').toRendererPayload(ctx.uiFont);
    payload.uiCustom = require('./ui-custom').toRendererPayload(ctx.uiCustom);
    payload.topbarButtons = require('./ui-custom').toTopbarPayload(ctx.topbarButtons);
  }
  return payload;
}

let pushStateTimer = null;
let lastStaticCatalogKey = '';
let lastStaticCatalogWin = null;

function flushState({ forceStatic = false } = {}) {
  if (pushStateTimer) {
    clearTimeout(pushStateTimer);
    pushStateTimer = null;
  }
  if (!ctx.win || ctx.win.isDestroyed()) return;
  pendingStateDeferred = false;
  const staticKey = String(ctx.language || '');
  const includeStatic =
    forceStatic || lastStaticCatalogWin !== ctx.win || lastStaticCatalogKey !== staticKey;
  const includeUiAssets =
    forceStatic ||
    sentUiAssetsWin !== ctx.win ||
    sentUiAssetsRevision !== uiAssetsRevision ||
    sentUiFontRef !== ctx.uiFont ||
    sentUiCustomRef !== ctx.uiCustom ||
    sentTopbarButtonsRef !== ctx.topbarButtons;
  try {
    sendToWindow('octo:state', currentState({ includeStatic, includeUiAssets }));
    if (includeStatic) {
      lastStaticCatalogWin = ctx.win;
      lastStaticCatalogKey = staticKey;
    }
    if (includeUiAssets) {
      sentUiAssetsWin = ctx.win;
      sentUiAssetsRevision = uiAssetsRevision;
      sentUiFontRef = ctx.uiFont;
      sentUiCustomRef = ctx.uiCustom;
      sentTopbarButtonsRef = ctx.topbarButtons;
    }
    try {
      require('./plugins').onAppStateChange?.();
    } catch {
      /* plugins ещё не инициализирован */
    }
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] pushState failed:', err.message);
  }
}

function flushPendingState() {
  if (!pendingStateDeferred) return;
  if (!ctx.win || ctx.win.isDestroyed()) return;
  if (!ctx.win.isVisible() || ctx.win.isMinimized()) return;
  flushState();
}

function pushState(options) {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  if (options && options.immediate) {
    flushState({ forceStatic: true });
    return;
  }
  if (shownWin === ctx.win && (!ctx.win.isVisible() || ctx.win.isMinimized())) {
    pendingStateDeferred = true;
    return;
  }
  if (pushStateTimer) return;
  pushStateTimer = setTimeout(() => flushState(), 16);
  if (typeof pushStateTimer.unref === 'function') pushStateTimer.unref();
}

/** Бейдж непрочитанных на иконке приложения (macOS, Linux с Unity-лончером). */
function setUnread(count) {
  const next = Math.max(0, Number(count) || 0);
  if (next === ctx.unread) return;
  const previous = ctx.unread;
  ctx.unread = next;
  logger.info('notify', 'unread changed', { previous, next });
  try {
    app.setBadgeCount(next);
  } catch {
    /* платформа не поддерживает бейджи */
  }
  try {
    // Ленивый require: notifications сам зависит от app-context.
    require('./notifications').onUnread(previous, next);
  } catch {
    /* уведомления не критичны */
  }
  pushState();
}

module.exports = {
  ctx,
  sendToWindow,
  toast,
  layout,
  scheduleLayout,
  layoutSoon,
  bumpUiAssetsRevision,
  markWindowShown,
  flushPendingState,
  syncBackgroundThrottling,
  setChromeHeight,
  restoreChromeHeight,
  setPanelOpen,
  setPluginsOpen,
  setPluginDialogOpen,
  setAppDialogOpen,
  setPopover,
  setPaletteOpen,
  setWelcomeOpen,
  applyWelcomeAudio,
  setCosmeticsState,
  setPluginsState,
  setCloseToTray,
  setUiScale,
  clampUiScale,
  syncViewVisibility,
  syncChatEngineViewport,
  activeView,
  activeContents,
  contentWidth,
  chatWidthLimit,
  canGoBack,
  canGoForward,
  stepHistory,
  currentState,
  pushState,
  setUnread,
};
