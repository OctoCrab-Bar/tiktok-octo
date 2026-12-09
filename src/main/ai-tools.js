'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app, clipboard } = require('electron');
const {
  TOOLBAR_ICON_PRESETS,
  normalizePluginId,
  validateJsSyntax,
  validatePluginStatic,
} = require('./ai-plugin-check');
const { ctx, activeContents } = require('./app-context');
const { readState } = require('./store');
const { defaultStore: aiStore } = require('./ai-store');
const { isTikTokUrl } = require('./shared');
const { COSMETIC_RULES } = require('./cosmetic-catalog');
const { listPalettes, normalizePaletteId, normalizeHex } = require('./md3-palettes');
const { listRegions } = require('./region-catalog');
const { APP_LANGUAGES, SITE_LANGUAGES } = require('./language-catalog');
const downloads = require('./downloads');
const downloadName = require('./download-name');
const library = require('./library');
const creatorNotes = require('./creator-notes');
const filters = require('./filters');
const player = require('./player');
const stickers = require('./stickers');
const tabs = require('./tabs');
const uiCustom = require('./ui-custom');
const plugins = require('./plugins');
const pluginsHost = require('./plugins/host');
const pluginsState = require('./plugins/state');
const pluginsRegistry = require('./plugins/registry');
const pluginsInstaller = require('./plugins/installer');
const { createZip } = require('./plugins/zip');
const pageNetwork = require('./plugins/page-network');
const { isTikTokMediaUrl, normalizeMime, detectSniffedMime } = require('./plugins/media-guard');
const logger = require('./logger');

/**
 * Набор инструментов (function calling) для ИИ-агента «Окти».
 *
 * Позволяет агенту читать состояние клиента, управлять лентой, поиском,
 * плеером, вкладками, лайками/избранным/подписками/комментариями и настройками,
 * скачивать ролики, работать с чатом, собирать и экспортировать сборки, а также
 * писать, проверять и устанавливать плагины.
 */

const MAX_PLUGIN_DOCS_CHARS = 24000;
const REGISTRY_FILE = path.join(__dirname, '..', '..', 'plugins', 'registry.json');
const PACKAGES_DIR = path.join(__dirname, '..', '..', 'plugins', 'packages');

const PLUGIN_UI_BEST_PRACTICES = [
  '# ВАЖНО ДЛЯ ОКИ / ИИ: точные правила Plugin 2.0 и частые ошибки',
  '- НЕ пиши плагин, если нужно поменять цвет, текст, иконку, шрифт или скрыть кнопку самого интерфейса TikTok Octo (Настройки, шапка, меню) — используй инструмент `customize_ui`. `page:css` действует ТОЛЬКО на tiktok.com!',
  '- В `permissions[]` НЕ включай встроенные базовые API (`"ui"`, `"storage"`, `"notify"`). Указывай только нужные права, например `["ui:window"]` или `["page:css"]`.',
  `- Пресеты иконок toolbar (\`TOOLBAR_ICON_PRESETS\`): ${[...TOOLBAR_ICON_PRESETS].join(', ')} (ИЛИ короткий эмодзи 1-2 символа вроде \`"🧮"\`, НЕ выдумывай имена вроде \`"calculate"\`).`,
  '- В `octo.ui.toolbar.add`, `octo.commands.add`, `octo.ui.panelRow`, `octo.ui.contextMenu.add`, `octo.shortcuts.add` колбэк называется `run`, НЕ `onClick`.',
  '- Событие смены темы называется `octo.onThemeChange(fn)` (НЕ `octo.onTheme`).',
  '- В `contentScripts` путь к скрипту задаётся полем `file: "content.js"` (НЕ `js`).',
  '- В `panel.html` подключай `<link rel="stylesheet" href="__octo_ui.css" />` и внешний `<script src="panel.js"></script>`. Запрещены inline `<script>` и `onclick=`.',
  '',
  '## Рецепт 1: Отдельное окно + кнопка в верхней полосе (`permissions: ["ui:window"]`)',
  '```js',
  "const WIN = { id: 'tool', title: 'Калькулятор', file: 'panel.html', width: 320, height: 440 };",
  'octo.onActivate(() => {',
  '  octo.ui.toolbar.add({',
  "    id: 'tool-btn',",
  "    title: 'Калькулятор',",
  "    icon: '🧮',",
  '    run: () => octo.ui.window.open(WIN),',
  '  });',
  '});',
  '```',
  '',
  '## Рецепт 2: Стилизация сайта tiktok.com (`permissions: ["page:css"]`)',
  '```js',
  "const STYLE_ID = 'custom-page-style';",
  'octo.onActivate(() => {',
  "  octo.page.setCSS(STYLE_ID, 'video { border-radius: 16px; }', { targets: ['page'] });",
  '});',
  'octo.onDeactivate(() => { octo.page.removeCSS(STYLE_ID); });',
  '```',
  '',
  '## Рецепт 3: Скрипт на странице TikTok (`permissions: ["page:script"]`)',
  '`plugin.json`: `"contentScripts": [{ "id": "cs", "file": "content.js", "matches": ["https://www.tiktok.com/*"], "target": "page" }]`',
  'В `content.js` используй `octoBridge.onCleanup(fn)` и `document`.',
  '',
].join('\n');

const VIDEO_PROBE_SCRIPT = `(() => {
  const pickActive = (list) => {
    const arr = [...list].filter((v) => v && v.isConnected);
    const visible = arr.filter((v) => {
      const r = v.getBoundingClientRect();
      return r.width > 60 && r.height > 60 && r.bottom > 0 && r.right > 0;
    });
    const pool = visible.length ? visible : arr;
    pool.sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return br.width * br.height - ar.width * ar.height;
    });
    return pool.find((v) => !v.paused) || pool[0] || null;
  };
  const video = pickActive(document.querySelectorAll('video'));
  const card = video ? video.closest('[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], article') || document : document;
  const pickText = (selectors) => {
    for (const sel of selectors) {
      const el = card.querySelector(sel) || document.querySelector(sel);
      const t = el ? (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() : '';
      if (t) return t;
    }
    return '';
  };
  let author = '';
  const authorLink = card.querySelector('a[href^="/@"]');
  if (authorLink) {
    const m = /^\\/@([^/?#]+)/.exec(authorLink.getAttribute('href') || '');
    if (m) author = '@' + decodeURIComponent(m[1]);
  }
  if (!author) {
    const m = /^\\/@([^/?#]+)/.exec(location.pathname || '');
    if (m) author = '@' + decodeURIComponent(m[1]);
  }
  const authorName = pickText(['[data-e2e="browse-nickname"]', '[data-e2e="video-author-nickname"]']).slice(0, 120);
  const description = pickText(['[data-e2e="browse-video-desc"]', '[data-e2e="video-desc"]', 'h1']).slice(0, 500);
  const music = pickText(['[data-e2e="browse-music"]', '[data-e2e="video-music"]', 'a[href*="/music/"]']).slice(0, 160);
  const hashtags = [...card.querySelectorAll('a[href*="/tag/"]')]
    .map((n) => String(n.textContent || '').replace(/\\s+/g, '').trim())
    .filter(Boolean)
    .slice(0, 15);
  let videoId = '';
  let videoUrl = '';
  const link = card.querySelector('a[href*="/video/"], a[href*="/photo/"]');
  if (link) {
    const href = link.getAttribute('href') || '';
    const m = /\\/(?:video|photo)\\/(\\d{15,22})/.exec(href);
    if (m) videoId = m[1];
    try { videoUrl = new URL(href, location.origin).href; } catch {}
  }
  if (!videoId) {
    const m = /\\/(?:video|photo)\\/(\\d{15,22})/.exec(location.pathname || '');
    if (m) videoId = m[1];
  }
  if (!videoId && video) {
    const wrap = video.closest('[id*="xgwrapper"]');
    const m = wrap ? /(\\d{15,22})/.exec(wrap.id || '') : null;
    if (m) videoId = m[1];
  }
  if (!videoUrl) {
    videoUrl = videoId && author ? location.origin + '/' + author + '/video/' + videoId : location.href;
  }

  const sources = [];
  if (video) {
    const cands = [video.currentSrc, video.getAttribute('src')];
    for (const s of video.querySelectorAll('source')) cands.push(s.src || s.getAttribute('src'));
    for (const c of cands) {
      if (typeof c === 'string' && /^https?:/i.test(c.trim()) && !sources.includes(c.trim())) {
        sources.push(c.trim());
      }
    }
  }
  const hydrationUrls = [];
  try {
    const scope = window.__UNIVERSAL_DATA_FOR_REHYDRATION__?.__DEFAULT_SCOPE__;
    const itemStruct =
      scope?.['webapp.video-detail']?.itemInfo?.itemStruct ||
      scope?.['webapp.reflow.video.detail']?.itemInfo?.itemStruct;
    const addr = itemStruct?.video?.playAddr || itemStruct?.video?.downloadAddr || '';
    if (typeof addr === 'string' && /^https?:/i.test(addr) && (!videoId || String(itemStruct?.id || '') === videoId)) {
      hydrationUrls.push(addr);
    }
    const bitrates = Array.isArray(itemStruct?.video?.bitrateInfo) ? itemStruct.video.bitrateInfo : [];
    for (const b of bitrates) {
      const list = b?.PlayAddr?.UrlList || [];
      for (const u of list) {
        if (typeof u === 'string' && /^https?:/i.test(u) && (!videoId || String(itemStruct?.id || '') === videoId)) {
          hydrationUrls.push(u);
        }
      }
    }
  } catch {}

  return {
    url: location.href,
    title: String(document.title || ''),
    author,
    authorName,
    description,
    music,
    hashtags,
    videoId,
    videoUrl,
    sources,
    hydrationUrls,
    video: video
      ? {
          playing: !video.paused && !video.ended,
          paused: Boolean(video.paused),
          muted: Boolean(video.muted),
          volume: Number(video.volume) || 0,
          playbackRate: Number(video.playbackRate) || 1,
          currentTime: Number(video.currentTime) || 0,
          duration: Number.isFinite(video.duration) ? video.duration : 0,
        }
      : null,
  };
})()`;

function runCmd(command, payload) {
  return require('./commands').handleCommand(command, payload);
}

async function probeCurrentVideo() {
  const wc =
    activeContents() ||
    (ctx.view && !ctx.view.webContents.isDestroyed() ? ctx.view.webContents : null);
  if (!wc || wc.isDestroyed()) return null;
  try {
    const info = await (wc.mainFrame || wc).executeJavaScript(VIDEO_PROBE_SCRIPT, false);
    return info && typeof info === 'object' ? info : null;
  } catch {
    return null;
  }
}

function readPluginDocsText() {
  const candidates = [
    path.join(__dirname, '..', 'renderer', 'plugins-docs', 'llms.txt'),
    path.join(__dirname, '..', '..', 'docs', 'plugins', 'llms.txt'),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        const ref = fs.readFileSync(file, 'utf8');
        return `${PLUGIN_UI_BEST_PRACTICES}\n${ref}`.slice(0, MAX_PLUGIN_DOCS_CHARS);
      }
    } catch {
      /* пробуем следующий путь */
    }
  }
  return PLUGIN_UI_BEST_PRACTICES;
}

async function getAppContext() {
  const videoInfo = await probeCurrentVideo();
  const wc = activeContents();
  const currentUrl = wc && !wc.isDestroyed() ? wc.getURL() : '';
  const currentTitle = wc && !wc.isDestroyed() ? wc.getTitle() : '';

  return {
    ok: true,
    page: {
      url: videoInfo?.url || currentUrl,
      title: videoInfo?.title || currentTitle,
      video: videoInfo
        ? {
            author: videoInfo.author,
            authorName: videoInfo.authorName,
            description: videoInfo.description,
            music: videoInfo.music,
            hashtags: videoInfo.hashtags,
            videoId: videoInfo.videoId,
            videoUrl: videoInfo.videoUrl,
            state: videoInfo.video,
          }
        : null,
    },
    tabs: {
      activeId: ctx.tabs?.activeId || 'feed',
      feedTabsEnabled: Boolean(ctx.tabs?.enabled),
      items: (ctx.tabs?.items || []).map((t) => ({
        id: t.id,
        title: t.title,
        url: t.url,
      })),
    },
    chat: {
      open: Boolean(ctx.chatOpen),
      dock: ctx.chatDock !== false,
      customUi: ctx.chatCustomUi !== false,
    },
    settings: {
      language: ctx.language,
      siteLanguage: ctx.siteLanguage,
      uiScale: ctx.uiScale,
      themeMode: ctx.themeMode,
      themeAmoled: Boolean(ctx.themeAmoled),
      themePalette: ctx.themePalette,
      themeRandomOnStart: Boolean(ctx.themeRandomOnStart),
      cosmetics: Object.fromEntries((ctx.cosmetics || []).map((c) => [c.id, Boolean(c.enabled)])),
      player: { ...ctx.player },
      subtitles: { ...ctx.subtitles },
      feedKeys: ctx.feedKeys !== false,
      idlePause: ctx.idlePause,
      keepAwake: Boolean(ctx.keepAwake),
      adsSkip: Boolean(ctx.adsSkip),
      adsInPip: Boolean(ctx.adsInPip),
      focus: { ...ctx.focus },
      sleepTimer: {
        mode: ctx.sleepTimerMode,
        minutes: ctx.sleepTimerMinutes,
        videos: ctx.sleepTimerVideos,
        fade: ctx.sleepTimerFade,
      },
      filters: { ...ctx.filters },
      region: { preset: ctx.region?.preset || 'off' },
      dpiEnabled: Boolean(ctx.dpi?.enabled),
      sideNavCollapsed: Boolean(ctx.sideNavCollapsed),
      topbarHidden: Boolean(ctx.topbarHidden),
      alwaysOnTop: Boolean(ctx.win && !ctx.win.isDestroyed() && ctx.win.isAlwaysOnTop()),
      closeToTray: Boolean(ctx.closeToTray),
      lowSpecMode: Boolean(ctx.lowSpecMode),
      uiCustomCount: Object.keys(ctx.uiCustom || {}).length,
      customizedComponents: Object.keys(ctx.uiCustom || {}).slice(0, 20),
      topbarButtonsCount: Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons.length : 0,
      uiFont: ctx.uiFont ? { ...ctx.uiFont } : { preset: 'onest', family: '' },
      themeCustom: ctx.themeCustom ? { ...ctx.themeCustom } : null,
    },
    catalogs: {
      palettes: listPalettes().map((p) => p.id),
      cosmeticIds: COSMETIC_RULES.map((r) => r.id),
      languages: APP_LANGUAGES.map((l) => l.id),
      siteLanguages: SITE_LANGUAGES.map((l) => l.id),
      regions: listRegions('ru').map((r) => r.id),
    },
    plugins: (ctx.plugins?.items || []).map((p) => ({
      id: p.id,
      name: p.name,
      version: p.version,
      enabled: Boolean(p.enabled),
      source: p.source,
      lastError: p.lastError || '',
    })),
    stickers: (ctx.stickers?.items || []).slice(0, 40).map((s) => ({
      id: s.id,
      name: s.name || s.id,
      pack: s.pack || '',
    })),
    downloadsCount: Array.isArray(ctx.downloads) ? ctx.downloads.length : 0,
    libraryCount: Array.isArray(ctx.library?.items) ? ctx.library.items.length : 0,
    stats: ctx.stats || null,
    memoriesCount: aiStore.listMemories().length,
  };
}

async function execTikTokSearch(args = {}) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) return { ok: false, error: 'Укажите поисковый запрос (query)' };
  const inTab = args.inTab === true;
  runCmd('sideNavSearch', { query, inTab });
  logger.info('ai-tools', 'tiktok search executed', { inTab, length: query.length });
  return { ok: true, query, inTab };
}

async function execTikTokNavigate(args = {}) {
  const action = String(args.action || 'section').trim();
  const wc =
    activeContents() ||
    (ctx.view && !ctx.view.webContents.isDestroyed() ? ctx.view.webContents : null);

  if (action === 'back') {
    runCmd('back');
    return { ok: true, action: 'back' };
  }
  if (action === 'forward') {
    runCmd('forward');
    return { ok: true, action: 'forward' };
  }
  if (action === 'reload') {
    runCmd('reload');
    return { ok: true, action: 'reload' };
  }
  if (action === 'home') {
    runCmd('home');
    return { ok: true, action: 'home' };
  }
  if (action === 'section') {
    const key = String(args.target || 'foryou').trim();
    const allowed = new Set([
      'foryou',
      'explore',
      'following',
      'friends',
      'live',
      'upload',
      'profile',
      'messages',
    ]);
    if (!allowed.has(key)) {
      return { ok: false, error: `Неизвестный раздел: ${key}` };
    }
    if (key === 'messages') {
      if (!ctx.chatOpen) runCmd('chat');
      return { ok: true, action: 'messages' };
    }
    runCmd('sideNav', key);
    return { ok: true, action: 'section', target: key };
  }
  if (action === 'user') {
    const raw = String(args.username || args.target || '')
      .trim()
      .replace(/^@+/, '');
    if (!/^[a-zA-Z0-9._]{1,64}$/.test(raw)) {
      return { ok: false, error: 'Некорректное имя пользователя TikTok' };
    }
    const url = `https://www.tiktok.com/@${raw}`;
    if (args.inTab) {
      tabs.open(url, { title: `@${raw}` });
    } else if (wc && !wc.isDestroyed()) {
      if (tabs.isTabActive()) tabs.activate('feed', { focus: false });
      wc.loadURL(url).catch(() => {});
    }
    return { ok: true, action: 'user', url };
  }
  if (action === 'url') {
    const url = String(args.url || args.target || '').trim();
    if (!isTikTokUrl(url)) {
      return { ok: false, error: 'Разрешены только https-ссылки внутри tiktok.com' };
    }
    if (args.inTab) {
      tabs.open(url);
    } else if (wc && !wc.isDestroyed()) {
      if (tabs.isTabActive()) tabs.activate('feed', { focus: false });
      wc.loadURL(url).catch(() => {});
    }
    return { ok: true, action: 'url', url };
  }
  return { ok: false, error: `Неизвестное действие навигации: ${action}` };
}

async function execManageTabs(args = {}) {
  const action = String(args.action || 'list').trim();
  if (action === 'list') {
    return { ok: true, activeId: ctx.tabs?.activeId || 'feed', tabs: ctx.tabs?.items || [] };
  }
  if (action === 'open') {
    const url = String(args.url || '').trim();
    if (!isTikTokUrl(url)) {
      return { ok: false, error: 'Вкладки открывают только адреса tiktok.com' };
    }
    runCmd('tabOpen', { url, title: typeof args.title === 'string' ? args.title : '' });
    return { ok: true, action: 'open', url };
  }
  if (action === 'switch') {
    const tabId = String(args.tabId || '').trim();
    if (!tabId) return { ok: false, error: 'Укажите tabId' };
    runCmd('tabSwitch', tabId);
    return { ok: true, action: 'switch', tabId };
  }
  if (action === 'close') {
    runCmd('tabClose', typeof args.tabId === 'string' ? args.tabId : undefined);
    return { ok: true, action: 'close' };
  }
  if (action === 'return_feed') {
    runCmd('tabReturnFeed');
    return { ok: true, action: 'return_feed' };
  }
  if (action === 'close_all') {
    runCmd('tabCloseAll');
    return { ok: true, action: 'close_all' };
  }
  return { ok: false, error: `Неизвестное действие с вкладками: ${action}` };
}

async function execControlPlayer(args = {}) {
  const action = String(args.action || '').trim();
  switch (action) {
    case 'next':
      runCmd('feedNext');
      return { ok: true, action };
    case 'prev':
      runCmd('feedPrev');
      return { ok: true, action };
    case 'play_pause':
      runCmd('togglePlayback');
      return { ok: true, action };
    case 'pause':
      runCmd('pause');
      return { ok: true, action };
    case 'mute':
      if (!ctx.muted) runCmd('mute');
      return { ok: true, action, muted: true };
    case 'unmute':
      if (ctx.muted) runCmd('mute');
      return { ok: true, action, muted: false };
    case 'set_volume': {
      const vol = Math.min(200, Math.max(0, Math.round(Number(args.value))));
      if (!Number.isFinite(vol)) return { ok: false, error: 'Укажите громкость 0..200' };
      runCmd('playerVolume', vol);
      return { ok: true, action, volume: vol };
    }
    case 'set_speed': {
      const speed = Math.min(3, Math.max(0.5, Number(args.value)));
      if (!Number.isFinite(speed)) return { ok: false, error: 'Укажите скорость 0.5..3' };
      runCmd('playerSpeed', speed);
      return { ok: true, action, speed };
    }
    case 'seek': {
      const sec = Number(args.value);
      if (!Number.isFinite(sec)) return { ok: false, error: 'Укажите позицию в секундах' };
      runCmd('pipSeek', sec);
      return { ok: true, action, seconds: sec };
    }
    case 'rewind': {
      const delta = Number(args.value);
      if (!Number.isFinite(delta)) return { ok: false, error: 'Укажите сдвиг в секундах' };
      player.nudge(delta);
      return { ok: true, action, delta };
    }
    case 'step_frame_prev':
      runCmd('framePrev');
      return { ok: true, action };
    case 'step_frame_next':
      runCmd('frameNext');
      return { ok: true, action };
    case 'ab_loop_a':
      runCmd('abLoopA');
      return { ok: true, action };
    case 'ab_loop_b':
      runCmd('abLoopB');
      return { ok: true, action };
    case 'ab_loop_clear':
      runCmd('abLoopClear');
      return { ok: true, action };
    case 'picture_enhance':
      runCmd('pictureEnhance');
      return { ok: true, action };
    case 'picture_reset':
      runCmd('pictureReset');
      return { ok: true, action };
    case 'bar_only':
      runCmd('barOnly');
      return { ok: true, action };
    case 'ambient_mode':
      runCmd('ambientToggle');
      return { ok: true, action };
    case 'fullscreen':
      runCmd('fullscreen');
      return { ok: true, action };
    case 'set_loop':
      if (Boolean(args.value) !== Boolean(ctx.player?.loop)) runCmd('playerToggle', 'loop');
      return { ok: true, action, loop: Boolean(args.value) };
    case 'toggle_pip':
      runCmd('pip');
      return { ok: true, action };
    case 'set_fit': {
      const fit = ['auto', 'contain', 'cover'].includes(args.value) ? args.value : 'auto';
      runCmd('pictureFit', fit);
      return { ok: true, action, fit };
    }
    case 'set_equalizer': {
      const eq = String(args.value || 'off').trim();
      runCmd('playerEqualizer', eq);
      return { ok: true, action, equalizer: eq };
    }
    case 'toggle_subtitles':
      runCmd('captionToggle');
      return { ok: true, action };
    case 'screenshot':
      runCmd('screenshot');
      return { ok: true, action };
    case 'export_gif':
      runCmd('gifExport');
      return { ok: true, action };
    default:
      return { ok: false, error: `Неизвестная команда плеера: ${action}` };
  }
}

function getActivePageWebContents() {
  return (
    activeContents() ||
    (ctx.view && !ctx.view.webContents.isDestroyed() ? ctx.view.webContents : null)
  );
}

function isInteractablePage(wc) {
  if (!wc || wc.isDestroyed()) return false;
  const url = wc.getURL() || '';
  if (isTikTokUrl(url)) return true;
  return process.env.OCTO_E2E === '1' && Boolean(url && url !== 'about:blank');
}

async function execTikTokInteract(args = {}, options = {}) {
  const action = String(args.action || '').trim();
  const confirmActions = options.confirmActions !== false;
  const bypassConfirm = options.bypassConfirm === true;
  const wc = getActivePageWebContents();

  if (action === 'copy_link') {
    const info = await probeCurrentVideo();
    const url = info?.videoUrl || info?.url || (wc && !wc.isDestroyed() ? wc.getURL() : '');
    if (!url || url === 'about:blank') {
      return { ok: false, error: 'Сейчас не открыта ссылка или видео TikTok' };
    }
    clipboard.writeText(url);
    return { ok: true, action, url };
  }

  if (action === 'open_author') {
    const info = await probeCurrentVideo();
    const author = String(info?.author || '')
      .trim()
      .replace(/^@+/, '');
    if (!author) {
      return { ok: false, error: 'Не удалось определить автора текущего видео' };
    }
    return execTikTokNavigate({ action: 'user', username: author, inTab: args.inTab === true });
  }

  if (!isInteractablePage(wc)) {
    return { ok: false, error: 'Откройте страницу TikTok, чтобы выполнить это действие' };
  }

  if (action === 'post_comment') {
    const commentText = typeof args.text === 'string' ? args.text.trim() : '';
    if (!commentText) return { ok: false, error: 'Укажите текст комментария (text)' };
    if (confirmActions && !bypassConfirm) {
      const info = await probeCurrentVideo();
      return {
        requiresConfirmation: true,
        kind: 'tiktok_comment',
        title: 'Оставить комментарий под видео',
        summary: info?.author ? `Видео ${info.author}` : 'Текущее видео TikTok',
        detail: commentText,
        actionArgs: { ...args, action: 'post_comment', text: commentText },
      };
    }
  }

  if (
    action === 'like' ||
    action === 'unlike' ||
    action === 'toggle_like' ||
    action === 'favorite' ||
    action === 'unfavorite' ||
    action === 'follow' ||
    action === 'unfollow'
  ) {
    const script = `((actionName) => {
      const pickCard = () => {
        const videos = [...document.querySelectorAll('video')].filter((v) => v && v.isConnected);
        const visible = videos.filter((v) => {
          const r = v.getBoundingClientRect();
          return r.width > 40 && r.height > 40 && r.bottom > 0 && r.right > 0;
        });
        const pool = visible.length ? visible : videos;
        pool.sort((a, b) => {
          const ar = a.getBoundingClientRect();
          const br = b.getBoundingClientRect();
          return br.width * br.height - ar.width * ar.height;
        });
        const active = pool.find((v) => !v.paused) || pool[0] || null;
        if (!active) return document;
        return (
          active.closest('[data-e2e="recommend-list-item-container"], [data-e2e="feed-item"], [data-e2e="search_video-item"], article') ||
          document
        );
      };
      const card = pickCard();
      const findClickable = (selectors) => {
        for (const scope of [card, document]) {
          for (const sel of selectors) {
            const el = scope.querySelector(sel);
            if (!el) continue;
            const clickable = el.closest('button, [role="button"]') || el;
            if (clickable) return { target: el, button: clickable };
          }
        }
        return null;
      };
      const isRgbMatch = (val, targets) => {
        const clean = String(val || '').replace(/\\s+/g, '').toLowerCase();
        return targets.some((t) => clean.includes(t));
      };
      const detectActive = (pair, mode) => {
        const { target, button } = pair;
        const pressed = button.getAttribute('aria-pressed') || target.getAttribute('aria-pressed');
        if (pressed === 'true') return true;
        if (pressed === 'false') return false;
        if (button.dataset?.liked === 'true' || target.dataset?.liked === 'true') return true;
        if (button.dataset?.active === 'true' || button.classList.contains('active') || button.classList.contains('liked')) {
          return true;
        }
        const label = ((button.getAttribute('aria-label') || '') + ' ' + (target.getAttribute('aria-label') || '') + ' ' + (button.textContent || '')).toLowerCase();
        if (mode === 'follow') {
          if (/\\b(following|friends|requested)\\b|подписан|вы подписаны|друзья/.test(label)) return true;
          if (/\\bfollow\\b|подписаться/.test(label)) return false;
          return false;
        }
        if (mode === 'like') {
          if (/unlike|remove like|убрать лайк|удалить.*нравится/.test(label)) return true;
          const nodes = [target, button, ...button.querySelectorAll('svg, path')];
          return nodes.some((n) => {
            const cs = getComputedStyle(n);
            const fill = n.getAttribute?.('fill') || cs.fill || '';
            const color = cs.color || '';
            return (
              isRgbMatch(fill, ['254,44,85', '255,59,92', '#fe2c55', '#ff3b5c']) ||
              isRgbMatch(color, ['254,44,85', '255,59,92'])
            );
          });
        }
        if (mode === 'favorite') {
          if (/unbookmark|remove.*favorite|убрать из избран|удалить из избран/.test(label)) return true;
          const nodes = [target, button, ...button.querySelectorAll('svg, path')];
          return nodes.some((n) => {
            const cs = getComputedStyle(n);
            const fill = n.getAttribute?.('fill') || cs.fill || '';
            return isRgbMatch(fill, ['250,206,21', '255,196,0', '#face15']);
          });
        }
        return false;
      };

      let mode = 'like';
      let selectors = [];
      if (actionName === 'like' || actionName === 'unlike' || actionName === 'toggle_like') {
        mode = 'like';
        selectors = [
          '[data-e2e="like-icon"]',
          '[data-e2e="browse-like-icon"]',
          'button[aria-label*="like" i]',
          'button[aria-label*="нравится" i]',
          '[role="button"][aria-label*="like" i]',
          '[role="button"][aria-label*="нравится" i]',
        ];
      } else if (actionName === 'favorite' || actionName === 'unfavorite') {
        mode = 'favorite';
        selectors = [
          '[data-e2e="bookmark-icon"]',
          '[data-e2e="browse-bookmark-icon"]',
          '[data-e2e="collect-icon"]',
          '[data-e2e="undefined-icon"]',
          'button[aria-label*="favorite" i]',
          'button[aria-label*="bookmark" i]',
          'button[aria-label*="избран" i]',
        ];
      } else {
        mode = 'follow';
        selectors = [
          '[data-e2e="feed-follow"]',
          '[data-e2e="browse-follow"]',
          '[data-e2e="follow-button"]',
          'button[aria-label*="follow" i]',
          'button[aria-label*="подпис" i]',
        ];
      }

      const pair = findClickable(selectors);
      if (!pair) {
        return { ok: false, error: 'Не удалось найти нужную кнопку на текущей странице TikTok' };
      }
      const before = detectActive(pair, mode);
      const wantOn =
        actionName === 'like' || actionName === 'favorite' || actionName === 'follow';
      const wantOff =
        actionName === 'unlike' || actionName === 'unfavorite' || actionName === 'unfollow';
      if (wantOn && before) {
        return { ok: true, action: actionName, active: true, unchanged: true };
      }
      if (wantOff && !before) {
        return { ok: true, action: actionName, active: false, unchanged: true };
      }
      try {
        pair.button.scrollIntoView({ block: 'center', inline: 'nearest' });
      } catch {}
      pair.button.click();
      return {
        ok: true,
        action: actionName,
        clicked: true,
        previousActive: before,
        expectedActive: wantOn ? true : wantOff ? false : !before,
      };
    })(${JSON.stringify(action)})`;

    const res = await wc.executeJavaScript(script, true);
    logger.info('ai-tools', 'tiktok interact', { action, ok: Boolean(res?.ok) });
    return res || { ok: false, error: 'Не удалось выполнить действие на странице' };
  }

  if (action === 'open_comments' || action === 'read_comments') {
    const limit = Math.min(30, Math.max(1, Math.round(Number(args.limit) || 12)));
    const readScript = `((maxItems, autoOpen) => {
      const readList = () => {
        const nodes = [...document.querySelectorAll('[data-e2e="comment-level-1"], [data-e2e="comment-item"], [class*="CommentItem" i]')];
        return nodes.slice(0, maxItems).map((node) => {
          const authorEl = node.querySelector('[data-e2e="comment-username-1"], a[href^="/@"], [class*="UserName" i]');
          const textEl = node.querySelector('[data-e2e="comment-level-1-text"], [data-e2e="comment-text"], p');
          const likesEl = node.querySelector('[data-e2e="comment-like-count"]');
          return {
            author: (authorEl?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
            text: (textEl?.textContent || node.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 240),
            likes: (likesEl?.textContent || '').trim().slice(0, 24),
          };
        }).filter((c) => c.text);
      };
      const existing = readList();
      if (existing.length > 0 && !autoOpenOnly) {
        return { ok: true, opened: true, comments: existing };
      }
      if (autoOpen) {
        const btn =
          document.querySelector('[data-e2e="comment-icon"], [data-e2e="browse-comment-icon"], button[aria-label*="comment" i], button[aria-label*="коммент" i]');
        const clickable = btn ? btn.closest('button, [role="button"]') || btn : null;
        if (clickable) {
          clickable.click();
          return { ok: true, clickedOpen: true, comments: existing };
        }
      }
      return { ok: existing.length > 0, comments: existing };
    })`;

    const runOpen = action === 'open_comments';
    const first = await wc.executeJavaScript(
      `(() => { const autoOpenOnly = ${runOpen}; return (${readScript})(${limit}, true); })()`,
      true,
    );
    if (runOpen) {
      return first?.clickedOpen || first?.opened
        ? { ok: true, action: 'open_comments', commentsCount: first.comments?.length || 0 }
        : { ok: false, error: 'Не найдена кнопка комментариев на этой странице' };
    }
    if (first?.comments?.length) {
      return { ok: true, action: 'read_comments', comments: first.comments };
    }
    if (first?.clickedOpen) {
      await new Promise((r) => setTimeout(r, 700));
      const second = await wc.executeJavaScript(
        `(() => { const autoOpenOnly = false; return (${readScript})(${limit}, false); })()`,
        true,
      );
      return {
        ok: true,
        action: 'read_comments',
        comments: second?.comments || [],
      };
    }
    return { ok: true, action: 'read_comments', comments: [] };
  }

  if (action === 'post_comment') {
    const commentText = typeof args.text === 'string' ? args.text.trim() : '';
    const script = `((value) => {
      const input = document.querySelector(
        '[data-e2e="comment-input"] [contenteditable="true"], [contenteditable="true"][aria-label*="comment" i], [contenteditable="true"][aria-label*="коммент" i], [data-e2e="comment-input"] textarea, [data-e2e="comment-input"] input'
      );
      if (!input) return { ok: false, error: 'Не найдено поле ввода комментария. Сначала откройте комментарии к ролику.' };
      input.focus();
      if (input.isContentEditable) {
        try {
          document.execCommand('selectAll', false, null);
          document.execCommand('insertText', false, value);
        } catch {
          input.textContent = value;
        }
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
      } else {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const postBtn = document.querySelector('[data-e2e="comment-post"], button[aria-label*="post" i], button[aria-label*="отправ" i]');
      if (postBtn && !postBtn.disabled) {
        postBtn.click();
        return { ok: true, via: 'button' };
      }
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      return { ok: true, via: 'enter' };
    })(${JSON.stringify(commentText)})`;
    const res = await wc.executeJavaScript(script, true);
    logger.info('ai-tools', 'tiktok comment post', { ok: Boolean(res?.ok) });
    return res || { ok: false, error: 'Не удалось отправить комментарий' };
  }

  if (action === 'read_page') {
    const res = await wc.executeJavaScript(
      `(() => {
        const heading = (document.querySelector('h1, h2')?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 140);
        const cards = [...document.querySelectorAll('[data-e2e="recommend-list-item-container"], [data-e2e="user-post-item"], [data-e2e="search_top-item"], article')]
          .slice(0, 8)
          .map((card) => {
            const link = card.querySelector('a[href*="/video/"], a[href*="/photo/"], a[href^="/@"]');
            const author = card.querySelector('a[href^="/@"]');
            const desc = card.querySelector('[data-e2e="video-desc"], [data-e2e="browse-video-desc"], p');
            return {
              author: (author?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
              text: (desc?.textContent || card.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 180),
              href: link ? link.getAttribute('href') || '' : '',
            };
          })
          .filter((item) => item.author || item.text);
        return {
          ok: true,
          url: location.href,
          title: document.title,
          heading,
          cards,
        };
      })()`,
      true,
    );
    return res || { ok: false, error: 'Не удалось прочитать содержимое страницы' };
  }

  if (action === 'read_feed_items') {
    const maxItems = Math.max(1, Math.min(15, Number(args.limit) || 10));
    const res = await wc.executeJavaScript(
      `((limit) => {
        const nodes = [...document.querySelectorAll(
          '[data-e2e="recommend-list-item-container"], [data-e2e="user-post-item"], [data-e2e="search_top-item"], [data-e2e="search_video-item"], [data-e2e="explore-item"], article'
        )];
        const seen = new Set();
        const items = [];
        for (const el of nodes) {
          if (items.length >= limit) break;
          const link = el.querySelector('a[href*="/video/"], a[href*="/photo/"]') || el.querySelector('a[href^="/@"]');
          const href = link ? link.href || link.getAttribute('href') || '' : '';
          const authorEl = el.querySelector('[data-e2e="video-author-uniqueid"], [data-e2e="search-card-user-unique-id"], a[href^="/@"]');
          const descEl = el.querySelector('[data-e2e="video-desc"], [data-e2e="browse-video-desc"], [data-e2e="search-card-desc"], [data-e2e="user-post-item-desc"], p');
          const viewsEl = el.querySelector('[data-e2e="video-views"], strong[data-e2e="like-count"]');
          const author = (authorEl?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
          const desc = (descEl?.textContent || el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 220);
          const stats = (viewsEl?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
          const key = href || (author + ':' + desc.slice(0, 40));
          if (!key || seen.has(key)) continue;
          seen.add(key);
          items.push({ index: items.length + 1, author, desc, stats, url: href });
        }
        return { ok: true, action: 'read_feed_items', url: location.href, count: items.length, items };
      })(${maxItems})`,
      true,
    );
    return res || { ok: false, error: 'Не удалось прочитать список роликов со страницы' };
  }

  if (action === 'read_subtitles') {
    const res = await wc.executeJavaScript(
      `(() => {
        const captions = [];
        const domNodes = document.querySelectorAll(
          '[class*="Caption" i], [data-e2e*="caption" i], [class*="Subtitle" i], .octo-subtitles-text'
        );
        for (const node of domNodes) {
          const text = (node.textContent || '').replace(/\\s+/g, ' ').trim();
          if (text && text.length <= 500 && !captions.includes(text)) captions.push(text);
        }
        const tracks = [];
        for (const video of document.querySelectorAll('video')) {
          for (const track of video.textTracks || []) {
            const active = [...(track.activeCues || [])].map((c) => String(c.text || '').trim()).filter(Boolean);
            const all = [...(track.cues || [])].slice(0, 40).map((c) => String(c.text || '').trim()).filter(Boolean);
            if (active.length || all.length) {
              tracks.push({ label: track.label || track.language || 'track', active, cues: all });
            }
          }
        }
        return { ok: true, action: 'read_subtitles', visibleText: captions.slice(0, 12), tracks };
      })()`,
      true,
    );
    return res || { ok: false, error: 'Не удалось прочитать субтитры' };
  }

  return { ok: false, error: `Неизвестное действие на странице: ${action}` };
}

async function execAppActions(args = {}) {
  const action = String(args.action || '').trim();
  switch (action) {
    case 'open_downloads':
      runCmd('downloadManager');
      return { ok: true, action };
    case 'open_downloads_folder':
      runCmd('openDownloads');
      return { ok: true, action };
    case 'open_library':
      runCmd('libraryPanel');
      return { ok: true, action };
    case 'open_stats':
      runCmd('statsPanel');
      return { ok: true, action };
    case 'open_plugins':
      if (!ctx.pluginsOpen) runCmd('plugins');
      return { ok: true, action };
    case 'open_settings':
      if (!ctx.panelOpen) runCmd('panel');
      return { ok: true, action };
    case 'copy_diagnostics':
      runCmd('diagnosticsCopy');
      return { ok: true, action };
    default:
      return { ok: false, error: `Неизвестное действие приложения: ${action}` };
  }
}

function readCatalogPlugins() {
  const byId = new Map();

  try {
    if (fs.existsSync(REGISTRY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
      for (const item of parsed?.plugins || []) {
        if (!item || !item.id) continue;
        const releases = Array.isArray(item.releases) ? item.releases : [];
        const latest = releases[0] || {};
        byId.set(item.id, {
          id: item.id,
          name: item.name || item.id,
          description: item.description || '',
          version: latest.version || '1.0.0',
          permissions: Array.isArray(latest.permissions) ? latest.permissions : [],
          networkHosts: Array.isArray(latest.networkHosts) ? latest.networkHosts : [],
          sha256: latest.sha256 || '',
          download: latest.download || '',
          category: item.category || '',
        });
      }
    }
  } catch {
    /* локальный реестр опционален */
  }

  const cached = pluginsRegistry.getCache();
  for (const item of cached?.plugins || []) {
    if (!item || !item.id) continue;
    const rel = item.latest || (Array.isArray(item.releases) ? item.releases[0] : {}) || {};
    byId.set(item.id, {
      id: item.id,
      name: item.name || item.id,
      description: item.description || '',
      version: rel.version || byId.get(item.id)?.version || '1.0.0',
      permissions: Array.isArray(rel.permissions) ? rel.permissions : [],
      networkHosts: Array.isArray(rel.networkHosts) ? rel.networkHosts : [],
      sha256: rel.sha256 || '',
      download: rel.download || '',
      category: item.category || byId.get(item.id)?.category || '',
    });
  }

  const installedIds = new Set((ctx.plugins?.items || []).map((p) => p.id));
  const enabledIds = new Set((ctx.plugins?.items || []).filter((p) => p.enabled).map((p) => p.id));

  return [...byId.values()].map((entry) => {
    const exactLocal = path.join(PACKAGES_DIR, `${entry.id}-${entry.version}.octoplugin`);
    let localFile = fs.existsSync(exactLocal) ? exactLocal : '';
    if (!localFile && fs.existsSync(PACKAGES_DIR)) {
      try {
        const match = fs
          .readdirSync(PACKAGES_DIR)
          .find((name) => name.startsWith(`${entry.id}-`) && name.endsWith('.octoplugin'));
        if (match) localFile = path.join(PACKAGES_DIR, match);
      } catch {
        /* без локальных пакетов */
      }
    }
    return {
      ...entry,
      installed: installedIds.has(entry.id),
      enabled: enabledIds.has(entry.id),
      localFile,
    };
  });
}

async function resolveCatalogPackageBuffer(entry) {
  if (entry.localFile && fs.existsSync(entry.localFile)) {
    const buf = fs.readFileSync(entry.localFile);
    if (entry.sha256) {
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      if (actual !== entry.sha256.toLowerCase()) {
        throw new Error(`Контрольная сумма локального пакета ${entry.id} не совпадает с каталогом`);
      }
    }
    return buf;
  }
  if (entry.download) {
    const { buffer } = await pluginsInstaller.downloadPackage({
      version: entry.version,
      download: entry.download,
      sha256: entry.sha256,
    });
    return buffer;
  }
  throw new Error(`Пакет плагина ${entry.id} недоступен для загрузки`);
}

function collectPluginFilesForZip(rootDir, currentDir = rootDir, entries = [], ref = { bytes: 0 }) {
  const list = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const item of list) {
    if (item.name === 'node_modules' || item.name === '.git' || item.name.startsWith('.DS_')) {
      continue;
    }
    const full = path.join(currentDir, item.name);
    if (item.isDirectory()) {
      collectPluginFilesForZip(rootDir, full, entries, ref);
      continue;
    }
    if (!item.isFile()) continue;
    const data = fs.readFileSync(full);
    ref.bytes += data.length;
    if (ref.bytes > 8 * 1024 * 1024 || entries.length >= 200) {
      throw new Error('Размер плагина превышает допустимый предел для экспорта');
    }
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    entries.push({ name: rel, data });
  }
  return entries;
}

function packInstalledPluginBuffer(pluginId) {
  const rec = (ctx.plugins?.items || []).find((p) => p.id === pluginId);
  if (!rec) throw new Error(`Плагин "${pluginId}" не установлен`);
  const dir =
    rec.devDir && fs.existsSync(rec.devDir) ? rec.devDir : pluginsState.pluginDir(pluginId);
  if (!dir || !fs.existsSync(dir)) {
    throw new Error(`Папка плагина "${pluginId}" не найдена`);
  }
  const entries = collectPluginFilesForZip(dir);
  const version = rec.version || '1.0.0';
  return {
    id: pluginId,
    name: rec.name || pluginId,
    version,
    filename: `${pluginId}-${version}.octoplugin`,
    buffer: createZip(entries),
  };
}

function writeBufferToDownloads(filename, buf, mimeType) {
  const dlDir = app.getPath('downloads');
  fs.mkdirSync(dlDir, { recursive: true });
  const targetPath = downloads.uniquePath(path.join(dlDir, filename));
  const tmpPath = `${targetPath}.tmp`;
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, targetPath);

  const managed = downloads.registerManaged(
    {
      name: path.basename(targetPath),
      path: targetPath,
      sourceUrl: '',
      url: '',
      mimeType: mimeType || 'application/octet-stream',
      state: 'progressing',
    },
    { cancel: () => {} },
  );
  managed.finish('completed', {
    path: targetPath,
    name: path.basename(targetPath),
    totalBytes: buf.length,
    receivedBytes: buf.length,
    mimeType: mimeType || 'application/octet-stream',
    status: 200,
  });
  return targetPath;
}

function sanitizeBundleSlug(name) {
  const clean = String(name || 'custom')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9а-яё._-]+/gi, '-')
    .replace(/^-+|-+$/g, '');
  return (clean || 'custom').slice(0, 40);
}

async function execBundleTools(args = {}, options = {}) {
  const action = String(args.action || '').trim();
  const confirmActions = options.confirmActions !== false;
  const bypassConfirm = options.bypassConfirm === true;

  if (action === 'list_catalog') {
    const catalog = readCatalogPlugins().map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      version: item.version,
      permissions: item.permissions,
      installed: item.installed,
      enabled: item.enabled,
      localReady: Boolean(item.localFile),
    }));
    const installed = (ctx.plugins?.items || []).map((p) => ({
      id: p.id,
      name: p.name,
      version: p.version,
      enabled: Boolean(p.enabled),
      source: p.source,
    }));
    return {
      ok: true,
      catalog,
      installed,
      palettes: listPalettes().map((p) => p.id),
      cosmeticIds: COSMETIC_RULES.map((r) => r.id),
    };
  }

  if (action === 'install_from_catalog') {
    const pluginId = String(args.id || args.pluginId || '').trim();
    if (!pluginId) return { ok: false, error: 'Укажите id плагина из каталога' };
    const entry = readCatalogPlugins().find((c) => c.id === pluginId);
    if (!entry) return { ok: false, error: `Плагин "${pluginId}" не найден в каталоге` };
    let buffer;
    try {
      buffer = await resolveCatalogPackageBuffer(entry);
    } catch (err) {
      return { ok: false, error: err?.message || 'Не удалось получить пакет плагина' };
    }
    const inspected = plugins.inspectArchiveBuffer(buffer, {
      source: 'catalog',
      ...(entry.signature ? { signature: entry.signature } : {}),
    });
    if (!inspected.ok) {
      return { ok: false, error: `Пакет не прошёл проверку: ${inspected.error}` };
    }
    const enable = args.enable !== false;
    if (confirmActions && !bypassConfirm) {
      return {
        requiresConfirmation: true,
        kind: 'plugin_install',
        source: 'catalog',
        title: `Установить плагин «${inspected.preview.name}» из каталога`,
        summary: `${inspected.preview.name} v${inspected.preview.version} (${inspected.preview.id})`,
        detail: inspected.preview.description || entry.description || '',
        permissions: inspected.preview.permissions || [],
        hosts: inspected.preview.networkHosts || [],
        files: [],
        bufferBase64: buffer.toString('base64'),
        enable,
      };
    }
    const res = await plugins.installFromBuffer(buffer, {
      source: 'catalog',
      auto: true,
      enable,
      ...(entry.signature ? { signature: entry.signature } : {}),
    });
    if (!res?.ok) return { ok: false, error: res?.error || 'Не удалось установить плагин' };
    logger.info('ai-tools', 'catalog plugin installed', { id: pluginId });
    return { ok: true, plugin: res.record };
  }

  if (action === 'export_plugin_package') {
    const pluginId = String(args.id || args.pluginId || '').trim();
    if (!pluginId) return { ok: false, error: 'Укажите id установленного плагина' };
    try {
      const packed = packInstalledPluginBuffer(pluginId);
      const savedPath = writeBufferToDownloads(
        packed.filename,
        packed.buffer,
        'application/octet-stream',
      );
      logger.info('ai-tools', 'plugin package exported', {
        id: pluginId,
        bytes: packed.buffer.length,
      });
      return {
        ok: true,
        id: pluginId,
        filename: path.basename(savedPath),
        path: savedPath,
        bytes: packed.buffer.length,
      };
    } catch (err) {
      return { ok: false, error: err?.message || 'Не удалось экспортировать пакет плагина' };
    }
  }

  if (action === 'apply_bundle') {
    const bundleName = String(args.name || 'Пользовательская сборка').trim();
    const settingsPatch = args.settings && typeof args.settings === 'object' ? args.settings : null;
    const enableList = Array.isArray(args.enablePlugins) ? args.enablePlugins.map(String) : [];
    const disableList = Array.isArray(args.disablePlugins) ? args.disablePlugins.map(String) : [];
    const catalogIds = Array.isArray(args.catalogPlugins) ? args.catalogPlugins.map(String) : [];

    const catalog = readCatalogPlugins();
    const installedIds = new Set((ctx.plugins?.items || []).map((p) => p.id));
    const missingCatalog = catalogIds.filter((id) => !installedIds.has(id));

    if (missingCatalog.length > 0 && confirmActions && !bypassConfirm) {
      const permSet = new Set();
      const hostSet = new Set();
      for (const id of missingCatalog) {
        const entry = catalog.find((c) => c.id === id);
        if (!entry) {
          return { ok: false, error: `Плагин "${id}" из сборки не найден в каталоге` };
        }
        (entry.permissions || []).forEach((p) => permSet.add(p));
        (entry.networkHosts || []).forEach((h) => hostSet.add(h));
      }
      return {
        requiresConfirmation: true,
        kind: 'bundle_apply',
        title: `Применить сборку «${bundleName}»`,
        summary: `Будут установлены из каталога: ${missingCatalog.join(', ')}`,
        detail: settingsPatch ? 'Также будут применены настройки темы, оформления и плеера.' : '',
        permissions: [...permSet],
        hosts: [...hostSet],
        files: [],
        actionArgs: args,
      };
    }

    const installedCatalog = [];
    for (const id of catalogIds) {
      if (!installedIds.has(id)) {
        const entry = catalog.find((c) => c.id === id);
        if (!entry) {
          return { ok: false, error: `Плагин "${id}" не найден в каталоге` };
        }
        const buf = await resolveCatalogPackageBuffer(entry);
        const ins = await plugins.installFromBuffer(buf, {
          source: 'catalog',
          auto: true,
          enable: true,
        });
        if (!ins?.ok) return { ok: false, error: ins?.error || `Ошибка установки ${id}` };
        installedCatalog.push(id);
      } else {
        await plugins.setEnabled(id, true);
      }
    }

    for (const id of enableList) {
      await plugins.setEnabled(id, true);
    }
    for (const id of disableList) {
      await plugins.setEnabled(id, false);
    }

    let settingsResult = null;
    if (settingsPatch) {
      settingsResult = await execConfigureSettings(settingsPatch);
    }

    let exported = null;
    if (args.exportToDownloads === true) {
      exported = await execBundleTools({
        action: 'export_bundle',
        name: bundleName,
        includePlugins: [
          ...new Set([
            ...catalogIds,
            ...enableList,
            ...(ctx.plugins?.items || []).filter((p) => p.enabled).map((p) => p.id),
          ]),
        ],
      });
    }

    logger.info('ai-tools', 'bundle applied', {
      installedCount: installedCatalog.length,
      hasSettings: Boolean(settingsResult),
      exported: Boolean(exported?.ok),
    });

    return {
      ok: true,
      name: bundleName,
      installedCatalog,
      enabledPlugins: [...new Set([...catalogIds, ...enableList])],
      disabledPlugins: disableList,
      settingsApplied: settingsResult?.applied || [],
      exported: exported?.ok ? exported : null,
    };
  }

  if (action === 'export_bundle') {
    const bundleName = String(args.name || 'TikTok Octo Bundle').trim();
    const ctxSnap = await getAppContext();
    const allItems = ctx.plugins?.items || [];
    const targetIds = Array.isArray(args.includePlugins)
      ? [...new Set(args.includePlugins.map(String))]
      : allItems.filter((p) => p.enabled).map((p) => p.id);

    const entries = [];
    const bundledPlugins = [];
    for (const id of targetIds) {
      const rec = allItems.find((p) => p.id === id);
      if (!rec) continue;
      try {
        const packed = packInstalledPluginBuffer(id);
        const relPkg = `plugins/${packed.filename}`;
        entries.push({ name: relPkg, data: packed.buffer });
        bundledPlugins.push({
          id: packed.id,
          name: packed.name,
          version: packed.version,
          enabled: Boolean(rec.enabled),
          file: relPkg,
        });
      } catch {
        /* пропускаем плагин, если его каталог недоступен */
      }
    }

    const bundleManifest = {
      schema: 1,
      name: bundleName,
      exportedAt: new Date().toISOString(),
      settings: ctxSnap.settings,
      plugins: bundledPlugins,
    };
    const readme = [
      `Сборка TikTok Octo: ${bundleName}`,
      `Экспортировано: ${bundleManifest.exportedAt}`,
      '',
      `Включено плагинов: ${bundledPlugins.length}`,
      ...bundledPlugins.map((p) => `- ${p.name} (${p.id} v${p.version}) -> ${p.file}`),
      '',
      'Файлы .octoplugin из папки plugins/ можно установить в менеджере плагинов («Установить из файла»).',
    ].join('\n');

    entries.push({
      name: 'bundle.json',
      data: Buffer.from(JSON.stringify(bundleManifest, null, 2), 'utf8'),
    });
    entries.push({ name: 'README.txt', data: Buffer.from(readme, 'utf8') });

    const archiveBuf = createZip(entries);
    const filename = `tiktok-octo-bundle-${sanitizeBundleSlug(bundleName)}.zip`;
    const savedPath = writeBufferToDownloads(filename, archiveBuf, 'application/zip');
    logger.info('ai-tools', 'bundle exported', {
      pluginCount: bundledPlugins.length,
      bytes: archiveBuf.length,
    });
    return {
      ok: true,
      name: bundleName,
      filename: path.basename(savedPath),
      path: savedPath,
      pluginCount: bundledPlugins.length,
      plugins: bundledPlugins.map((p) => p.id),
    };
  }

  return { ok: false, error: `Неизвестное действие со сборкой: ${action}` };
}

const COLOR_ALIASES = {
  желтый: '#FFD600',
  жёлтый: '#FFD600',
  yellow: '#FFD600',
  золотой: '#FFD700',
  gold: '#FFD700',
  красный: '#FF4D4F',
  red: '#FF4D4F',
  оранжевый: '#FF9100',
  orange: '#FF9100',
  зеленый: '#4CAF50',
  зелёный: '#4CAF50',
  green: '#4CAF50',
  лаймовый: '#C6FF00',
  lime: '#C6FF00',
  бирюзовый: '#1DE9B6',
  teal: '#1DE9B6',
  голубой: '#00E5FF',
  cyan: '#00E5FF',
  синий: '#2979FF',
  blue: '#2979FF',
  фиолетовый: '#B388FF',
  purple: '#B388FF',
  violet: '#B388FF',
  розовый: '#FF66B2',
  pink: '#FF66B2',
  белый: '#FFFFFF',
  white: '#FFFFFF',
  черный: '#000000',
  чёрный: '#000000',
  black: '#000000',
  серый: '#9E9E9E',
  gray: '#9E9E9E',
  grey: '#9E9E9E',
};

function resolveColorHex(raw) {
  if (raw === undefined || raw === null) return undefined;
  const clean = String(raw).trim();
  if (!clean || /^(?:reset|default|none|сброс|обычный|по умолчанию)$/i.test(clean)) {
    return '';
  }
  const hex = normalizeHex(clean, '');
  if (hex) return hex;
  const mapped = COLOR_ALIASES[clean.toLowerCase()];
  if (mapped) return mapped;
  return null;
}

const COMPONENT_ALIASES = {
  настройки: 'btnPanel',
  'кнопка настроек': 'btnPanel',
  settings: 'btnPanel',
  'settings button': 'btnPanel',
  'окно настроек': 'panel',
  'панель настроек': 'panel',
  'settings panel': 'panel',
  шапка: 'titlebar',
  'верхняя полоса': 'titlebar',
  'верхняя строка': 'titlebar',
  topbar: 'titlebar',
  titlebar: 'titlebar',
  логотип: 'brand',
  бренд: 'brand',
  logo: 'brand',
  brand: 'brand',
  назад: 'btnBack',
  back: 'btnBack',
  вперед: 'btnForward',
  вперёд: 'btnForward',
  forward: 'btnForward',
  обновить: 'btnReload',
  reload: 'btnReload',
  главная: 'btnHome',
  home: 'btnHome',
  пилюля: 'pagePill',
  pip: 'btnPip',
  звук: 'btnMute',
  mute: 'btnMute',
  'поверх окон': 'btnTop',
  стикеры: 'btnStickers',
  stickers: 'btnStickers',
  плагины: 'btnPluginsActive',
  'активные плагины': 'btnPluginsActive',
  'менеджер плагинов': 'pluginsPanel',
  'окно плагинов': 'pluginsPanel',
  чат: 'btnChat',
  сообщения: 'btnChat',
  chat: 'btnChat',
  окти: 'btnAgent',
  агент: 'btnAgent',
  octi: 'btnAgent',
  свернуть: 'btnMin',
  развернуть: 'btnMax',
  закрыть: 'btnClose',
  палитра: 'palette',
  поиск: 'findbar',
};

async function getLiveUiCatalog() {
  const winWc = ctx.win && !ctx.win.isDestroyed() ? ctx.win.webContents : null;
  if (winWc && !winWc.isDestroyed()) {
    try {
      const liveList = await winWc.executeJavaScript(
        `(() => {
          const cat = window.octoUiCore?.collectCatalog?.();
          if (!cat || !Array.isArray(cat.list)) return null;
          return cat.list.map((c) => ({
            id: c.id,
            page: c.page || '',
            label: c.label || c.id,
            defaultLabel: c.defaultLabel || '',
            supportsLabel: Boolean(c.supportsLabel),
            supportsIcon: Boolean(c.supportsIcon),
            supportsHeight: Boolean(c.supportsHeight),
          }));
        })()`,
      );
      if (Array.isArray(liveList) && liveList.length) return liveList;
    } catch {
      /* откат к базовому списку компонентов */
    }
  }
  return uiCustom.listComponents().map((c) => ({ ...c, page: c.group || 'app' }));
}

function resolveComponentId(rawId, catalog) {
  const raw = String(rawId || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (COMPONENT_ALIASES[lower]) return COMPONENT_ALIASES[lower];

  const exact = catalog.find((c) => c.id === raw);
  if (exact) return exact.id;
  if (uiCustom.COMPONENT_MAP.has(raw)) return raw;

  const ciExact = catalog.find((c) => c.id.toLowerCase() === lower);
  if (ciExact) return ciExact.id;

  const labelHit = catalog.find(
    (c) =>
      String(c.label || '')
        .toLowerCase()
        .includes(lower) ||
      String(c.defaultLabel || '')
        .toLowerCase()
        .includes(lower),
  );
  if (labelHit) return labelHit.id;

  return uiCustom.isValidComponentId(raw) ? raw : '';
}

async function execCustomizeUi(args = {}) {
  const action = String(args.action || '').trim();

  if (action === 'list_components') {
    const catalog = await getLiveUiCatalog();
    const query = String(args.query || '')
      .trim()
      .toLowerCase();
    const pageFilter = String(args.page || '')
      .trim()
      .toLowerCase();
    const currentCustom = ctx.uiCustom || {};
    const filtered = catalog
      .filter((item) => {
        if (
          pageFilter &&
          !String(item.page || '')
            .toLowerCase()
            .includes(pageFilter)
        ) {
          return false;
        }
        if (!query) return true;
        return (
          item.id.toLowerCase().includes(query) ||
          String(item.label || '')
            .toLowerCase()
            .includes(query) ||
          String(item.defaultLabel || '')
            .toLowerCase()
            .includes(query)
        );
      })
      .slice(0, 40)
      .map((item) => ({
        ...item,
        custom: currentCustom[item.id] || null,
      }));
    return {
      ok: true,
      total: catalog.length,
      items: filtered,
      customizedIds: Object.keys(currentCustom),
      iconPresets: [...TOOLBAR_ICON_PRESETS],
    };
  }

  if (action === 'set_component') {
    const catalog = await getLiveUiCatalog();
    const resolvedId = resolveComponentId(args.id || args.component || args.target, catalog);
    if (!resolvedId) {
      return {
        ok: false,
        error:
          'Не удалось определить ID компонента. Вызовите customize_ui(action="list_components"), чтобы увидеть список ID.',
      };
    }

    const patch = {};
    for (const colorKey of ['fgColor', 'bgColor', 'borderColor']) {
      if (args[colorKey] !== undefined) {
        const hex = resolveColorHex(args[colorKey]);
        if (hex === null) {
          return {
            ok: false,
            error: `Некорректный цвет для ${colorKey}: "${args[colorKey]}". Укажите hex (#FFD600) или название цвета (например, «жёлтый»).`,
          };
        }
        patch[colorKey] = hex;
      }
    }

    for (const strKey of [
      'label',
      'tooltip',
      'iconType',
      'iconValue',
      'fontPreset',
      'fontFamily',
      'fontWeight',
    ]) {
      if (typeof args[strKey] === 'string') patch[strKey] = args[strKey];
    }
    for (const numKey of ['fontSize', 'iconSize', 'radius', 'opacity', 'height']) {
      if (args[numKey] !== undefined && Number.isFinite(Number(args[numKey]))) {
        patch[numKey] = Number(args[numKey]);
      }
    }
    if (typeof args.hidden === 'boolean') patch.hidden = args.hidden;

    if (!Object.keys(patch).length) {
      return { ok: false, error: 'Укажите хотя бы один параметр оформления компонента' };
    }

    runCmd('uiCustomSet', { id: resolvedId, patch });
    logger.info('ai-tools', 'ui custom component set', { id: resolvedId });
    return { ok: true, id: resolvedId, config: ctx.uiCustom?.[resolvedId] || null };
  }

  if (action === 'reset_component') {
    const raw = String(args.id || args.target || 'all').trim();
    let targetId = 'all';
    if (raw && raw.toLowerCase() !== 'all') {
      const catalog = await getLiveUiCatalog();
      targetId = resolveComponentId(raw, catalog);
      if (!targetId) return { ok: false, error: `Компонент "${raw}" не найден` };
    }
    runCmd('uiCustomReset', targetId);
    logger.info('ai-tools', 'ui custom reset', { id: targetId });
    return { ok: true, id: targetId };
  }

  if (action === 'list_topbar_buttons') {
    return { ok: true, buttons: Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons : [] };
  }

  if (action === 'add_topbar_button') {
    const cmd = String(args.cmd || '').trim();
    if (!/^[a-zA-Z0-9:._-]{1,80}$/.test(cmd)) {
      return {
        ok: false,
        error: 'Укажите корректную команду cmd (например panel, openUrl, plugins, pip, screenshot)',
      };
    }
    runCmd('topbarButtonAdd', {
      id: typeof args.id === 'string' ? args.id : '',
      cmd,
      slot: typeof args.slot === 'string' ? args.slot : 'extra',
      label: typeof args.label === 'string' ? args.label : '',
      tooltip: typeof args.tooltip === 'string' ? args.tooltip : '',
      iconType: typeof args.iconType === 'string' ? args.iconType : 'preset',
      iconValue: typeof args.iconValue === 'string' ? args.iconValue : 'sparkle',
      payload: args.payload,
    });
    return { ok: true, buttons: Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons : [] };
  }

  if (action === 'update_topbar_button') {
    const btnId = String(args.id || '').trim();
    if (!btnId) return { ok: false, error: 'Укажите id кнопки верхней полосы' };
    const patch = {};
    for (const k of ['cmd', 'slot', 'label', 'tooltip', 'iconType', 'iconValue', 'payload']) {
      if (args[k] !== undefined) patch[k] = args[k];
    }
    runCmd('topbarButtonUpdate', { id: btnId, patch });
    return {
      ok: true,
      id: btnId,
      buttons: Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons : [],
    };
  }

  if (action === 'remove_topbar_button') {
    const btnId = String(args.id || '').trim();
    if (!btnId) return { ok: false, error: 'Укажите id кнопки верхней полосы' };
    runCmd('topbarButtonRemove', btnId);
    return {
      ok: true,
      id: btnId,
      buttons: Array.isArray(ctx.topbarButtons) ? ctx.topbarButtons : [],
    };
  }

  if (action === 'set_custom_theme') {
    const themePayload = {};
    for (const key of ['primary', 'secondary', 'tertiary', 'surface', 'text']) {
      if (args[key] !== undefined) {
        const hex = resolveColorHex(args[key]);
        if (hex === null) {
          return { ok: false, error: `Некорректный цвет для ${key}: "${args[key]}"` };
        }
        if (hex) themePayload[key] = hex;
      }
    }
    if (!Object.keys(themePayload).length) {
      return {
        ok: false,
        error: 'Укажите хотя бы один цвет (primary, secondary, tertiary, surface, text)',
      };
    }
    runCmd('themeCustom', themePayload);
    return { ok: true, themeCustom: ctx.themeCustom || null };
  }

  if (action === 'set_rainbow_theme') {
    if (typeof args.enabled === 'boolean') {
      const cur = ctx.cosmetics.find((c) => c.id === 'rainbow-theme')?.enabled;
      if (Boolean(cur) !== args.enabled) runCmd('cosmetic', 'rainbow-theme');
    }
    const patch = {};
    for (const key of ['hueFrom', 'hueTo', 'speed']) {
      if (args[key] !== undefined && Number.isFinite(Number(args[key]))) {
        patch[key] = Number(args[key]);
      }
    }
    if (Object.keys(patch).length) runCmd('themeRainbow', patch);
    return {
      ok: true,
      enabled: Boolean(ctx.cosmetics.find((c) => c.id === 'rainbow-theme')?.enabled),
      rainbow: ctx.themeRainbow || null,
    };
  }

  if (action === 'set_ui_font') {
    const preset =
      typeof args.preset === 'string' && args.preset.trim() ? args.preset.trim() : 'custom-name';
    const family = typeof args.family === 'string' ? args.family.trim() : '';
    runCmd('uiFont', { preset, family });
    return { ok: true, uiFont: ctx.uiFont || null };
  }

  return { ok: false, error: `Неизвестное действие customize_ui: ${action}` };
}

async function execConfigureSettings(args = {}) {
  const patch = args && typeof args === 'object' ? args : {};
  const applied = [];

  if (patch.themeMode === 'system' || patch.themeMode === 'dark') {
    runCmd('themeMode', patch.themeMode);
    applied.push(`themeMode=${patch.themeMode}`);
  }
  if (typeof patch.themeAmoled === 'boolean') {
    runCmd('themeAmoled', patch.themeAmoled);
    applied.push(`themeAmoled=${patch.themeAmoled}`);
  }
  if (typeof patch.themeRandomOnStart === 'boolean') {
    runCmd('themeRandomOnStart', patch.themeRandomOnStart);
    applied.push(`themeRandomOnStart=${patch.themeRandomOnStart}`);
  }
  if (typeof patch.themePalette === 'string' && patch.themePalette.trim()) {
    const palId = normalizePaletteId(patch.themePalette.trim());
    runCmd('themePalette', palId);
    applied.push(`themePalette=${palId}`);
  }
  if (patch.cosmetics && typeof patch.cosmetics === 'object') {
    const validIds = new Set(COSMETIC_RULES.map((r) => r.id));
    for (const [ruleId, want] of Object.entries(patch.cosmetics)) {
      if (!validIds.has(ruleId) || typeof want !== 'boolean') continue;
      const cur = ctx.cosmetics.find((c) => c.id === ruleId)?.enabled;
      if (Boolean(cur) !== want) {
        runCmd('cosmetic', ruleId);
        applied.push(`cosmetic:${ruleId}=${want}`);
      }
    }
  }
  if (typeof patch.language === 'string' && APP_LANGUAGES.some((l) => l.id === patch.language)) {
    runCmd('language', patch.language);
    applied.push(`language=${patch.language}`);
  }
  if (
    typeof patch.siteLanguage === 'string' &&
    (patch.siteLanguage === 'auto' || SITE_LANGUAGES.some((l) => l.id === patch.siteLanguage))
  ) {
    runCmd('siteLanguage', patch.siteLanguage);
    applied.push(`siteLanguage=${patch.siteLanguage}`);
  }
  if (typeof patch.uiScale === 'number' && Number.isFinite(patch.uiScale)) {
    const clamped = Math.min(1.35, Math.max(0.8, Number(patch.uiScale)));
    runCmd('uiScale', clamped);
    applied.push(`uiScale=${clamped}`);
  }

  for (const key of ['startMuted', 'loop', 'pauseOnBlur']) {
    if (typeof patch[key] === 'boolean' && Boolean(ctx.player?.[key]) !== patch[key]) {
      runCmd('playerToggle', key);
      applied.push(`player.${key}=${patch[key]}`);
    }
  }
  if (typeof patch.feedKeys === 'boolean' && Boolean(ctx.feedKeys) !== patch.feedKeys) {
    runCmd('feedKeys');
    applied.push(`feedKeys=${patch.feedKeys}`);
  }
  if (typeof patch.idlePause === 'number' && Number.isFinite(patch.idlePause)) {
    runCmd('idlePause', Math.max(0, Math.round(patch.idlePause)));
    applied.push(`idlePause=${patch.idlePause}`);
  }
  if (typeof patch.keepAwake === 'boolean' && Boolean(ctx.keepAwake) !== patch.keepAwake) {
    runCmd('keepAwake');
    applied.push(`keepAwake=${patch.keepAwake}`);
  }
  if (typeof patch.adsSkip === 'boolean' && Boolean(ctx.adsSkip) !== patch.adsSkip) {
    runCmd('adsSkip');
    applied.push(`adsSkip=${patch.adsSkip}`);
  }
  if (typeof patch.adsPip === 'boolean' && Boolean(ctx.adsInPip) !== patch.adsPip) {
    runCmd('adsPip');
    applied.push(`adsPip=${patch.adsPip}`);
  }
  if (typeof patch.focusMinutes === 'number' && Number.isFinite(patch.focusMinutes)) {
    runCmd('focusMinutes', patch.focusMinutes);
    applied.push(`focusMinutes=${patch.focusMinutes}`);
  }
  if (typeof patch.focusBreak === 'number' && Number.isFinite(patch.focusBreak)) {
    runCmd('focusBreak', patch.focusBreak);
    applied.push(`focusBreak=${patch.focusBreak}`);
  }
  if (
    typeof patch.focusEnabled === 'boolean' &&
    Boolean(ctx.focus?.enabled) !== patch.focusEnabled
  ) {
    runCmd(patch.focusEnabled ? 'focusToggle' : 'focusExit');
    applied.push(`focusEnabled=${patch.focusEnabled}`);
  }
  if (typeof patch.sleepMinutes === 'number' && Number.isFinite(patch.sleepMinutes)) {
    runCmd('sleepTimer', Math.max(0, Math.round(patch.sleepMinutes)));
    applied.push(`sleepMinutes=${patch.sleepMinutes}`);
  }
  if (typeof patch.sleepVideos === 'number' && Number.isFinite(patch.sleepVideos)) {
    runCmd('sleepVideos', Math.max(1, Math.round(patch.sleepVideos)));
    applied.push(`sleepVideos=${patch.sleepVideos}`);
  }
  if (typeof patch.sleepFade === 'boolean' && Boolean(ctx.sleepTimerFade) !== patch.sleepFade) {
    runCmd('sleepFade');
    applied.push(`sleepFade=${patch.sleepFade}`);
  }
  if (
    typeof patch.filtersEnabled === 'boolean' &&
    Boolean(ctx.filters?.enabled) !== patch.filtersEnabled
  ) {
    runCmd('filtersToggle');
    applied.push(`filtersEnabled=${patch.filtersEnabled}`);
  }
  if (
    patch.filterKeywords !== undefined ||
    patch.filterHashtags !== undefined ||
    patch.filterAuthors !== undefined ||
    typeof patch.hideLive === 'boolean' ||
    typeof patch.hidePhoto === 'boolean' ||
    typeof patch.minDuration === 'number' ||
    typeof patch.maxDuration === 'number'
  ) {
    const nextFilters = {
      keywords: Array.isArray(patch.filterKeywords) ? patch.filterKeywords : ctx.filters?.keywords,
      hashtags: Array.isArray(patch.filterHashtags) ? patch.filterHashtags : ctx.filters?.hashtags,
      authors: Array.isArray(patch.filterAuthors) ? patch.filterAuthors : ctx.filters?.authors,
      hideLive: typeof patch.hideLive === 'boolean' ? patch.hideLive : ctx.filters?.hideLive,
      hidePhoto: typeof patch.hidePhoto === 'boolean' ? patch.hidePhoto : ctx.filters?.hidePhoto,
      minDuration:
        typeof patch.minDuration === 'number' ? patch.minDuration : ctx.filters?.minDuration,
      maxDuration:
        typeof patch.maxDuration === 'number' ? patch.maxDuration : ctx.filters?.maxDuration,
    };
    filters.setLists(nextFilters);
    applied.push('filters');
  }

  if (
    typeof patch.sideNavCollapsed === 'boolean' &&
    Boolean(ctx.sideNavCollapsed) !== patch.sideNavCollapsed
  ) {
    runCmd('sideNavToggle');
    applied.push(`sideNavCollapsed=${patch.sideNavCollapsed}`);
  }
  if (typeof patch.topbarHidden === 'boolean' && Boolean(ctx.topbarHidden) !== patch.topbarHidden) {
    runCmd('topbarToggle');
    applied.push(`topbarHidden=${patch.topbarHidden}`);
  }
  if (typeof patch.alwaysOnTop === 'boolean') {
    const curTop = Boolean(ctx.win && !ctx.win.isDestroyed() && ctx.win.isAlwaysOnTop());
    if (curTop !== patch.alwaysOnTop) {
      runCmd('onTop');
      applied.push(`alwaysOnTop=${patch.alwaysOnTop}`);
    }
  }
  if (typeof patch.closeToTray === 'boolean' && Boolean(ctx.closeToTray) !== patch.closeToTray) {
    runCmd('closeToTray');
    applied.push(`closeToTray=${patch.closeToTray}`);
  }
  if (typeof patch.lowSpecMode === 'boolean' && Boolean(ctx.lowSpecMode) !== patch.lowSpecMode) {
    runCmd('lowSpecMode');
    applied.push(`lowSpecMode=${patch.lowSpecMode}`);
  }
  if (typeof patch.feedTabs === 'boolean' && Boolean(ctx.tabs?.enabled) !== patch.feedTabs) {
    runCmd('feedTabsToggle', patch.feedTabs);
    applied.push(`feedTabs=${patch.feedTabs}`);
  }
  if (typeof patch.dpiBypass === 'boolean' && Boolean(ctx.dpi?.enabled) !== patch.dpiBypass) {
    runCmd('dpiToggle');
    applied.push(`dpiBypass=${patch.dpiBypass}`);
  }
  if (typeof patch.regionPreset === 'string' && patch.regionPreset.trim()) {
    runCmd('region', patch.regionPreset.trim());
    applied.push(`regionPreset=${patch.regionPreset.trim()}`);
  }
  const picPatch = {};
  for (const key of ['brightness', 'contrast', 'warmth', 'sharpness']) {
    if (typeof patch[key] === 'number' && Number.isFinite(patch[key])) {
      picPatch[key] = patch[key];
    }
  }
  if (Object.keys(picPatch).length) {
    runCmd('picture', picPatch);
    applied.push('picture');
  }
  if (typeof patch.subtitleSize === 'number' && Number.isFinite(patch.subtitleSize)) {
    runCmd('captionSize', Math.min(200, Math.max(50, Math.round(patch.subtitleSize))));
    applied.push(`subtitleSize=${patch.subtitleSize}`);
  }
  if (
    typeof patch.subtitleBackground === 'boolean' &&
    Boolean(ctx.subtitles?.background) !== patch.subtitleBackground
  ) {
    runCmd('captionBackground');
    applied.push(`subtitleBackground=${patch.subtitleBackground}`);
  }
  if (
    typeof patch.subtitleOutline === 'boolean' &&
    Boolean(ctx.subtitles?.outline) !== patch.subtitleOutline
  ) {
    runCmd('captionOutline');
    applied.push(`subtitleOutline=${patch.subtitleOutline}`);
  }
  if (typeof patch.chatDock === 'boolean' && Boolean(ctx.chatDock !== false) !== patch.chatDock) {
    runCmd('chatDock');
    applied.push(`chatDock=${patch.chatDock}`);
  }
  if (
    typeof patch.chatCustomUi === 'boolean' &&
    Boolean(ctx.chatCustomUi !== false) !== patch.chatCustomUi
  ) {
    runCmd('chatCustomUi');
    applied.push(`chatCustomUi=${patch.chatCustomUi}`);
  }

  if (!applied.length) {
    return {
      ok: true,
      applied: [],
      note: 'Параметры уже имели запрошенные значения или не были указаны.',
    };
  }
  logger.info('ai-tools', 'settings configured', { applied });
  return { ok: true, applied };
}

async function execDownloadCurrentVideo(args = {}) {
  const wc =
    activeContents() ||
    (ctx.view && !ctx.view.webContents.isDestroyed() ? ctx.view.webContents : null);
  if (!wc || wc.isDestroyed()) return { ok: false, error: 'Страница TikTok не открыта' };

  const info = await probeCurrentVideo();
  if (!info) return { ok: false, error: 'Не удалось прочитать текущий ролик со страницы' };

  const allowLocal = process.env.OCTO_E2E === '1';
  const candidates = [];
  const pushCand = (u) => {
    if (typeof u !== 'string' || !u.trim()) return;
    if (!candidates.includes(u.trim())) candidates.push(u.trim());
  };
  for (const u of info.sources || []) pushCand(u);
  for (const u of info.hydrationUrls || []) pushCand(u);

  const networkResources = pageNetwork
    .getResources(wc.session, { kind: 'video', limit: 35 })
    .sort((a, b) => (Number(b.contentLength) || 0) - (Number(a.contentLength) || 0));
  if (info.videoId) {
    for (const r of networkResources) {
      if (r.url.includes(info.videoId)) pushCand(r.url);
    }
  }
  for (const r of networkResources) pushCand(r.url);

  const validUrl = candidates.find((u) => isTikTokMediaUrl(u, allowLocal));
  if (!validUrl) {
    return {
      ok: false,
      error:
        'Не найден прямой видеопоток для скачивания. Пролистайте или воспроизведите ролик пару секунд и попробуйте снова.',
    };
  }

  const dlSettings = downloads.readSettings();
  const { directory, file } = downloadName.buildPath({
    template: dlSettings.template,
    folderPerAuthor: dlSettings.folderPerAuthor,
    baseDir: app.getPath('downloads'),
    info: {
      author: info.author || 'tiktok',
      title: info.description || info.title || info.videoId || 'video',
      ext: 'mp4',
      fallback: info.videoId || 'tiktok-video',
    },
  });

  fs.mkdirSync(directory, { recursive: true });
  const targetPath = downloads.uniquePath(path.join(directory, file));
  const controller = new AbortController();
  const managed = downloads.registerManaged(
    {
      name: path.basename(targetPath),
      path: targetPath,
      sourceUrl: info.videoUrl || info.url || validUrl,
      url: validUrl,
      mimeType: 'video/mp4',
      state: 'progressing',
    },
    { cancel: () => controller.abort(new Error('cancelled')) },
  );

  try {
    let currentUrl = new URL(validUrl);
    let response = null;
    for (let hop = 0; hop <= 5; hop += 1) {
      response = await wc.session.fetch(currentUrl.toString(), {
        method: 'GET',
        headers: { Referer: 'https://www.tiktok.com/' },
        credentials: 'include',
        redirect: 'manual',
        signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc || hop === 5) throw new Error('Слишком много редиректов');
        const nextUrl = new URL(loc, currentUrl);
        if (!isTikTokMediaUrl(nextUrl, allowLocal)) {
          throw new Error('Редирект увёл за пределы CDN TikTok');
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    if (!response || !response.ok) {
      throw new Error(`HTTP ${response?.status || 0}`);
    }

    const totalBytes = Number(response.headers.get('content-length')) || 0;
    const reader = response.body?.getReader ? response.body.getReader() : null;
    const tmpPath = `${targetPath}.part`;
    let receivedBytes = 0;
    let checkedMagic = false;
    const stream = fs.createWriteStream(tmpPath);

    try {
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value);
          if (!checkedMagic && buf.length > 0) {
            checkedMagic = true;
            const sniffed = detectSniffedMime(buf);
            if (sniffed === 'text/html' || sniffed === 'application/xml') {
              throw new Error('Сервер вернул страницу вместо видео');
            }
          }
          receivedBytes += buf.length;
          stream.write(buf);
          const percent =
            totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0;
          managed.update({
            receivedBytes,
            totalBytes: totalBytes || receivedBytes,
            percent,
          });
        }
      } else {
        const buf = Buffer.from(await response.arrayBuffer());
        const sniffed = detectSniffedMime(buf);
        if (sniffed === 'text/html' || sniffed === 'application/xml') {
          throw new Error('Сервер вернул страницу вместо видео');
        }
        receivedBytes = buf.length;
        stream.write(buf);
      }
      await new Promise((resolve, reject) => {
        stream.on('finish', resolve);
        stream.on('error', reject);
        stream.end();
      });
      fs.renameSync(tmpPath, targetPath);
    } catch (err) {
      try {
        stream.destroy();
      } catch {
        /* закрываем поток */
      }
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        /* уборка временного файла */
      }
      throw err;
    }

    const mimeType = normalizeMime(response.headers.get('content-type')) || 'video/mp4';
    managed.finish('completed', {
      path: targetPath,
      name: path.basename(targetPath),
      totalBytes: receivedBytes,
      receivedBytes,
      mimeType,
      status: response.status,
    });
    logger.info('ai-tools', 'video downloaded', {
      filename: path.basename(targetPath),
      bytes: receivedBytes,
    });
    if (args.audioOnly === true) {
      downloads.extractAudio(managed.id);
    }
    return {
      ok: true,
      id: managed.id,
      filename: path.basename(targetPath),
      path: targetPath,
      bytes: receivedBytes,
      audioRequested: args.audioOnly === true,
    };
  } catch (err) {
    const aborted = controller.signal.aborted;
    managed.finish(aborted ? 'cancelled' : 'failed', { error: err?.message || 'Ошибка загрузки' });
    return { ok: false, error: `Не удалось скачать видео: ${err?.message || 'ошибка сети'}` };
  }
}

async function execLibraryAndNotes(args = {}) {
  const action = String(args.action || '').trim();
  if (action === 'add_current') {
    await library.addCurrent({ queue: false });
    return { ok: true, action };
  }
  if (action === 'add_queue') {
    await library.addCurrent({ queue: true });
    return { ok: true, action };
  }
  if (action === 'list_library') {
    const snap = library.snapshot();
    return {
      ok: true,
      items: (snap.items || []).slice(0, 30),
      queue: (snap.queue || []).slice(0, 30),
    };
  }
  if (action === 'list_history') {
    return { ok: true, items: (ctx.history || []).slice(0, 30) };
  }
  if (action === 'set_creator_note') {
    const author = String(args.author || '').trim();
    const note = String(args.note || '').trim();
    if (!author) return { ok: false, error: 'Укажите автора (@username)' };
    creatorNotes.set(author, { note });
    return { ok: true, author, action };
  }
  if (action === 'open_library_item') {
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, error: 'Укажите id записи библиотеки' };
    library.openItem(id, { inTab: args.inTab === true });
    return { ok: true, id };
  }
  if (action === 'search_library') {
    const q = String(args.query || args.author || '')
      .trim()
      .toLowerCase();
    const tag = String(args.tag || '')
      .trim()
      .toLowerCase();
    const snap = library.snapshot();
    const all = [...(snap.items || []), ...(snap.queue || [])];
    const filtered = all.filter((item) => {
      if (tag) {
        const tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t).toLowerCase()) : [];
        if (!tags.includes(tag)) return false;
      }
      if (!q) return true;
      const hay = [
        item.title || '',
        item.author || '',
        item.note || '',
        item.url || '',
        ...(Array.isArray(item.tags) ? item.tags : []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
    return { ok: true, count: filtered.length, items: filtered.slice(0, 25) };
  }
  if (action === 'list_creator_notes') {
    const raw = ctx.creatorNotes || readState().creatorNotes || {};
    const notes = Object.entries(raw)
      .slice(0, 50)
      .map(([author, val]) => ({
        author,
        note: typeof val === 'string' ? val : String(val?.note || ''),
      }))
      .filter((item) => item.note);
    return { ok: true, count: notes.length, notes };
  }
  return { ok: false, error: `Неизвестное действие библиотеки: ${action}` };
}

/**
 * Снимает кадр текущей страницы или области <video> для мультимодального анализа
 * (используется как инструментом inspect_visual, так и кнопкой «Кадр» в чате Окти).
 */
async function captureCurrentFrame({ mode = 'viewport', maxWidth = 1280, quality = 82 } = {}) {
  const wc =
    activeContents() ||
    (ctx.view && !ctx.view.webContents.isDestroyed() ? ctx.view.webContents : null);
  if (!wc || wc.isDestroyed()) {
    return { ok: false, error: 'Активная страница TikTok не открыта' };
  }

  let cropRect = null;
  if (mode === 'video') {
    try {
      const rect = await (wc.mainFrame || wc).executeJavaScript(
        `(() => {
          const vids = [...document.querySelectorAll('video')].filter((v) => {
            const r = v.getBoundingClientRect();
            return r.width >= 120 && r.height >= 120 && r.bottom > 0 && r.top < window.innerHeight;
          });
          const best = vids.find((v) => !v.paused && v.readyState >= 2) || vids[0];
          if (!best) return null;
          const r = best.getBoundingClientRect();
          const x = Math.max(0, Math.round(r.left));
          const y = Math.max(0, Math.round(r.top));
          const width = Math.round(Math.min(window.innerWidth - x, r.width));
          const height = Math.round(Math.min(window.innerHeight - y, r.height));
          if (width < 120 || height < 120) return null;
          return { x, y, width, height };
        })()`,
        false,
      );
      if (rect && rect.width >= 120 && rect.height >= 120) {
        cropRect = rect;
      }
    } catch {
      cropRect = null;
    }
  }

  try {
    let image = cropRect ? await wc.capturePage(cropRect) : await wc.capturePage();
    if (!image || image.isEmpty()) {
      image = await wc.capturePage();
    }
    if (!image || image.isEmpty()) {
      return { ok: false, error: 'Не удалось захватить кадр экрана' };
    }
    const size = image.getSize();
    if (size.width > maxWidth && maxWidth > 0) {
      image = image.resize({ width: maxWidth, quality: 'good' });
    }
    const finalSize = image.getSize();
    const jpegBuf = image.toJPEG(Math.max(40, Math.min(95, Number(quality) || 82)));
    const base64 = jpegBuf.toString('base64');
    return {
      ok: true,
      mode: cropRect ? 'video' : 'viewport',
      width: finalSize.width,
      height: finalSize.height,
      bytes: jpegBuf.length,
      url: wc.getURL(),
      title: wc.getTitle(),
      mimeType: 'image/jpeg',
      base64,
      dataUrl: `data:image/jpeg;base64,${base64}`,
    };
  } catch (err) {
    logger.warn('ai-tools', 'captureCurrentFrame failed', { error: err?.message });
    return { ok: false, error: `Ошибка захвата экрана: ${err?.message || 'недоступно'}` };
  }
}

async function execInspectVisual(args = {}) {
  const target = String(args.target || 'viewport').trim();
  const mode = target === 'video_frame' || target === 'video' ? 'video' : 'viewport';
  const shot = await captureCurrentFrame({ mode, maxWidth: 1200, quality: 80 });
  if (!shot.ok) return shot;
  logger.info('ai-tools', 'visual frame inspected', {
    mode: shot.mode,
    width: shot.width,
    height: shot.height,
    bytes: shot.bytes,
  });
  return {
    ok: true,
    mode: shot.mode,
    width: shot.width,
    height: shot.height,
    url: shot.url,
    title: shot.title,
    note: 'Изображение кадра приложено в следующем сообщении для визуального анализа.',
    _attachImage: {
      mimeType: shot.mimeType,
      base64: shot.base64,
    },
  };
}

function execAgentMemory(args = {}) {
  const action = String(args.action || 'list').trim();
  if (action === 'list') {
    const memories = aiStore.listMemories();
    return { ok: true, count: memories.length, memories };
  }
  if (action === 'save') {
    const res = aiStore.saveMemory(args.text, args.category || 'general');
    if (res.ok) logger.info('ai-tools', 'memory saved', { category: res.memory?.category });
    return res;
  }
  if (action === 'delete') {
    const res = aiStore.deleteMemory(args.id || args.query || args.text);
    if (res.ok) logger.info('ai-tools', 'memory deleted');
    return res;
  }
  if (action === 'clear') {
    const res = aiStore.clearMemories();
    logger.info('ai-tools', 'memories cleared', { count: res.removedCount });
    return res;
  }
  return { ok: false, error: `Неизвестное действие памяти: ${action}` };
}

function execWatchStatsAndDownloads(args = {}) {
  const action = String(args.action || '').trim();
  if (action === 'get_stats') {
    const summary = ctx.stats || {
      today: { minutes: 0, seconds: 0, videos: 0 },
      week: { minutes: 0, videos: 0 },
      topAuthors: [],
    };
    const savedDays = readState().stats?.days || {};
    const recentDays = Object.keys(savedDays)
      .sort()
      .slice(-14)
      .map((day) => ({
        date: day,
        minutes: Math.round((Number(savedDays[day]?.ms) || 0) / 60000),
        videos: Number(savedDays[day]?.videos) || 0,
      }));
    return { ok: true, summary, recentDays };
  }
  if (action === 'list_downloads') {
    const items = downloads.list().slice(0, 30);
    return { ok: true, count: items.length, items };
  }
  if (
    action === 'open_download' ||
    action === 'pause_download' ||
    action === 'resume_download' ||
    action === 'cancel_download'
  ) {
    const items = downloads.list();
    const id = String(args.id || '').trim();
    const q = String(args.query || '')
      .trim()
      .toLowerCase();
    const entry =
      (id && items.find((d) => d.id === id)) ||
      (q &&
        items.find((d) =>
          String(d.name || '')
            .toLowerCase()
            .includes(q),
        )) ||
      (!id && !q ? items[0] : null);
    if (!entry) return { ok: false, error: 'Загрузка не найдена в списке' };
    if (action === 'open_download') {
      downloads.showInFolder(entry.id);
      return { ok: true, action, id: entry.id, name: entry.name };
    }
    if (action === 'pause_download') {
      downloads.pause(entry.id);
      return { ok: true, action, id: entry.id, name: entry.name };
    }
    if (action === 'resume_download') {
      downloads.resume(entry.id);
      return { ok: true, action, id: entry.id, name: entry.name };
    }
    downloads.cancel(entry.id);
    return { ok: true, action, id: entry.id, name: entry.name };
  }
  if (action === 'clear_finished_downloads') {
    downloads.clearFinished();
    return { ok: true, action };
  }
  return { ok: false, error: `Неизвестное действие статистики/загрузок: ${action}` };
}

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
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(field);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      let ok = false;
      try {
        ok = document.execCommand('insertText', false, text);
      } catch {}
      if (!ok) {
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

function coerceJsonObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return { ...value };
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value.trim());
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function detectRuntimeLogError(logs, sinceTime = 0) {
  for (let i = (logs || []).length - 1; i >= 0; i -= 1) {
    const item = logs[i];
    if (!item || typeof item.message !== 'string') continue;
    const itemTs = item.at ? Date.parse(item.at) : 0;
    if (sinceTime > 0 && Number.isFinite(itemTs) && itemTs > 0 && itemTs < sinceTime) {
      continue;
    }
    if (
      item.level === 'error' ||
      /^(?:[A-Z]\w*Error|Error|SyntaxError|TypeError|ReferenceError):|Нет разрешения |некорректный id|отклонён/i.test(
        item.message,
      )
    ) {
      return item.message;
    }
  }
  return '';
}

async function verifyInstalledPluginRuntime(pluginId, { timeoutMs = 1800, startedAt = 0 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let entry = pluginsHost.getHost(pluginId);

  while (Date.now() < deadline) {
    entry = pluginsHost.getHost(pluginId);
    if (entry?.error) break;
    if (entry?.ready && entry?.active) {
      await new Promise((r) => setTimeout(r, 180));
      entry = pluginsHost.getHost(pluginId) || entry;
      break;
    }
    await new Promise((r) => setTimeout(r, 80));
  }

  const rawLogs = pluginsHost.getLogs(pluginId, 20);
  const logErr = detectRuntimeLogError(rawLogs, startedAt);
  const lastError = String(entry?.error || entry?.record?.lastError || logErr || '').trim();
  const active = Boolean(entry?.active);
  const ready = Boolean(entry?.ready);
  return {
    ok: !lastError && active,
    ready,
    active,
    lastError,
    toolbarButtons: entry?.toolbarButtons?.size || 0,
    commands: entry?.commands?.size || 0,
    panelRows: entry?.panelRows?.size || 0,
    logs: rawLogs.slice(-15).map((l) => l.message),
  };
}

function bumpPatchVersion(rawVersion) {
  const match = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(String(rawVersion || '').trim());
  if (!match) return '1.0.1';
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}${match[4] || ''}`;
}

async function execPluginTools(args = {}, options = {}) {
  const action = String(args.action || '').trim();
  const confirmActions = options.confirmActions !== false;
  const bypassConfirm = options.bypassConfirm === true;

  if (action === 'get_docs') {
    return { ok: true, docs: readPluginDocsText() };
  }
  if (action === 'list') {
    return {
      ok: true,
      plugins: (plugins.getState?.()?.installed || ctx.plugins?.items || []).map((p) => ({
        id: p.id,
        name: p.name,
        version: p.version,
        enabled: Boolean(p.enabled),
        source: p.source || '',
        lastError: p.lastError || p.error || '',
        permissions: (p.permissions || []).map((perm) => perm.id || perm),
        settings: (p.settings || []).map((s) => ({ key: s.key, type: s.type, value: s.value })),
      })),
    };
  }
  if (action === 'read_files') {
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, error: 'Укажите id плагина' };
    return plugins.readPluginFiles(id);
  }
  if (action === 'diagnose') {
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, error: 'Укажите id плагина' };
    const fullList = plugins.getState?.()?.installed || ctx.plugins?.items || [];
    const rec = fullList.find((p) => p.id === id);
    if (!rec) return { ok: false, error: `Плагин "${id}" не найден` };
    const entry = pluginsHost.getHost(id);
    const logs = pluginsHost.getLogs(id, 30);
    return {
      ok: true,
      plugin: {
        id: rec.id,
        name: rec.name,
        version: rec.version,
        enabled: Boolean(rec.enabled),
        source: rec.source || '',
        permissions: (rec.permissions || []).map((perm) => perm.id || perm),
      },
      active: Boolean(entry?.active),
      ready: Boolean(entry?.ready),
      lastError: String(
        entry?.error || rec.lastError || rec.error || detectRuntimeLogError(logs, 0) || '',
      ),
      toolbarButtons: entry?.toolbarButtons?.size || 0,
      commands: entry?.commands?.size || 0,
      panelRows: entry?.panelRows?.size || 0,
      logs,
    };
  }
  if (action === 'create_or_update') {
    const rawManifest = coerceJsonObject(args.manifest);
    const rawFiles = coerceJsonObject(args.files);
    if (!rawManifest) return { ok: false, error: 'Укажите объект manifest (plugin.json)' };
    if (!rawFiles || !Object.keys(rawFiles).length) {
      return { ok: false, error: 'Укажите объект files с кодом плагина (например, index.js)' };
    }

    const normalizedId = normalizePluginId(rawManifest.id || rawManifest.name);
    const existing = (ctx.plugins?.items || []).find((p) => p.id === normalizedId);
    if (existing && args.updateExisting !== true) {
      const existingName = String(existing.name || '')
        .trim()
        .toLowerCase();
      const wantedName = String(rawManifest.name || '')
        .trim()
        .toLowerCase();
      const sameFamily =
        existingName &&
        wantedName &&
        (existingName.includes(wantedName) || wantedName.includes(existingName));
      if (!sameFamily) {
        return {
          ok: false,
          error:
            `Плагин с id "${normalizedId}" («${existing.name}») уже установлен. ` +
            `Не перезаписывайте чужой плагин: придумайте новый уникальный id (например "ai.<имя>"), ` +
            `либо передайте updateExisting: true, если действительно обновляете именно «${existing.name}».`,
        };
      }
    }

    const manifest = {
      apiVersion: 1,
      minAppVersion: '2.0.0',
      version: '1.0.0',
      license: 'MIT',
      author: { name: 'Octi AI' },
      main: 'index.js',
      ...rawManifest,
      id: normalizedId,
    };
    if (existing && manifest.version === existing.version) {
      manifest.version = bumpPatchVersion(existing.version);
    }

    const filesMap = {};
    for (const [rawPath, rawContent] of Object.entries(rawFiles)) {
      const cleanPath = String(rawPath || '')
        .replace(/^\/+/, '')
        .replace(/\\/g, '/');
      if (!cleanPath || cleanPath === 'plugin.json') continue;
      filesMap[cleanPath] = String(rawContent ?? '');
    }
    filesMap['plugin.json'] = JSON.stringify(manifest, null, 2);

    const syntaxCheck = validateJsSyntax(filesMap, manifest.module === true);
    if (!syntaxCheck.ok) return syntaxCheck;

    const staticCheck = validatePluginStatic(manifest, filesMap);
    if (!staticCheck.ok) return staticCheck;

    const entries = Object.entries(filesMap).map(([name, text]) => ({
      name,
      data: Buffer.from(text, 'utf8'),
    }));
    let archiveBuffer;
    try {
      archiveBuffer = createZip(entries);
    } catch (err) {
      return { ok: false, error: `Ошибка сборки пакета плагина: ${err.message}` };
    }

    const inspected = plugins.inspectArchiveBuffer(archiveBuffer, { source: 'ai' });
    if (!inspected.ok) {
      return { ok: false, error: `Манифест/пакет не прошёл проверку: ${inspected.error}` };
    }

    const enable = args.enable !== false;
    if (confirmActions && !bypassConfirm) {
      return {
        requiresConfirmation: true,
        kind: 'plugin_install',
        title: inspected.update
          ? `Обновить плагин «${inspected.preview.name}»`
          : `Установить плагин «${inspected.preview.name}»`,
        summary: `${inspected.preview.name} v${inspected.preview.version} (${inspected.preview.id})`,
        detail: inspected.preview.description || '',
        permissions: inspected.preview.permissions || [],
        hosts: inspected.preview.networkHosts || [],
        files: Object.entries(filesMap).map(([filePath, content]) => ({
          path: filePath,
          content: content.slice(0, 6000),
          truncated: content.length > 6000,
        })),
        bufferBase64: archiveBuffer.toString('base64'),
        enable,
      };
    }

    const startedAt = Date.now();
    const res = await plugins.installFromBuffer(archiveBuffer, {
      source: 'ai',
      auto: true,
      enable,
    });
    if (!res?.ok) return { ok: false, error: res?.error || 'Не удалось установить плагин' };

    let runtime = null;
    if (res.record?.enabled) {
      runtime = await verifyInstalledPluginRuntime(res.record.id, { startedAt });
    }
    logger.info('ai-tools', 'plugin installed by agent', {
      id: res.record.id,
      version: res.record.version,
      enabled: res.record.enabled,
      runtimeError: runtime?.lastError || '',
    });
    if (runtime && runtime.lastError) {
      return {
        ok: false,
        error: `Плагин «${res.record.name}» установлен, но возникла ошибка запуска: ${runtime.lastError}`,
        plugin: res.record,
        runtime,
        autoFixHint:
          'Исправь ошибку через plugin_tools(action="patch_file") или create_or_update с updateExisting: true и проверь снова.',
      };
    }
    return { ok: true, plugin: res.record, runtime };
  }

  if (action === 'patch_file') {
    const id = String(args.id || '').trim();
    const targetFile = String(args.file || '')
      .replace(/^\/+/, '')
      .replace(/\\/g, '/')
      .trim();
    if (!id) return { ok: false, error: 'Укажите id плагина для точечной правки' };
    if (!targetFile) return { ok: false, error: 'Укажите относительный путь файла (file)' };

    const readRes = plugins.readPluginFiles(id);
    if (!readRes?.ok || !readRes.files) {
      return { ok: false, error: readRes?.error || `Не удалось прочитать файлы плагина "${id}"` };
    }
    const existingFiles = { ...readRes.files };
    let manifestObj = null;
    try {
      manifestObj = JSON.parse(existingFiles['plugin.json'] || '{}');
    } catch {
      return { ok: false, error: 'Некорректный plugin.json у существующего плагина' };
    }
    delete existingFiles['plugin.json'];

    if (typeof args.content === 'string') {
      if (targetFile === 'plugin.json') {
        try {
          manifestObj = JSON.parse(args.content);
        } catch (err) {
          return { ok: false, error: `Некорректный JSON в plugin.json: ${err.message}` };
        }
      } else {
        existingFiles[targetFile] = args.content;
      }
    } else if (Array.isArray(args.edits) && args.edits.length) {
      const currentText =
        targetFile === 'plugin.json'
          ? JSON.stringify(manifestObj, null, 2)
          : existingFiles[targetFile];
      if (typeof currentText !== 'string') {
        return {
          ok: false,
          error: `Файл "${targetFile}" не найден в плагине "${id}". Доступны: ${Object.keys(
            existingFiles,
          ).join(', ')}`,
        };
      }
      let patched = currentText;
      for (let i = 0; i < args.edits.length; i += 1) {
        const edit = args.edits[i];
        const find = typeof edit?.find === 'string' ? edit.find : '';
        const replace = typeof edit?.replace === 'string' ? edit.replace : '';
        if (!find) {
          return { ok: false, error: `Правка #${i + 1}: пустое поле find` };
        }
        if (!patched.includes(find)) {
          return {
            ok: false,
            error: `Правка #${i + 1}: фрагмент не найден в "${targetFile}". Прочитай файл через read_files и укажи точный фрагмент.`,
          };
        }
        patched = patched.replace(find, () => replace);
      }
      if (targetFile === 'plugin.json') {
        try {
          manifestObj = JSON.parse(patched);
        } catch (err) {
          return { ok: false, error: `После правки plugin.json стал невалидным: ${err.message}` };
        }
      } else {
        existingFiles[targetFile] = patched;
      }
    } else {
      return {
        ok: false,
        error:
          'Для patch_file передайте массив edits ([{find, replace}]) или новое содержимое content',
      };
    }

    const manifestPatch = coerceJsonObject(args.manifestPatch);
    if (manifestPatch) {
      manifestObj = { ...manifestObj, ...manifestPatch };
    }
    manifestObj.id = id;

    return execPluginTools(
      {
        action: 'create_or_update',
        updateExisting: true,
        manifest: manifestObj,
        files: existingFiles,
        enable: args.enable !== false,
      },
      options,
    );
  }

  if (action === 'trigger_action') {
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, error: 'Укажите id плагина' };
    const entry = pluginsHost.getHost(id);
    if (!entry || !entry.active) {
      return { ok: false, error: `Плагин "${id}" не активен или не установлен` };
    }
    const buttonId = String(args.buttonId || '').trim();
    const commandName = String(args.command || '').trim();
    if (commandName) {
      const ran = pluginsHost.runCommand(`plugin:${id}:${commandName}`);
      return ran
        ? { ok: true, id, command: commandName }
        : { ok: false, error: `Команда "${commandName}" не найдена у плагина "${id}"` };
    }
    const buttons = [...(entry.toolbarButtons?.values?.() || [])];
    const targetBtn = buttonId ? buttons.find((b) => b.id === buttonId) : buttons[0];
    if (!targetBtn) {
      return {
        ok: false,
        error: `У плагина "${id}" нет кнопок в верхней полосе`,
        commands: [...(entry.commands?.keys?.() || [])],
      };
    }
    const ran = pluginsHost.runCommand(`plugin:${id}:toolbar:${targetBtn.id}`);
    return ran
      ? { ok: true, id, buttonId: targetBtn.id, title: targetBtn.title }
      : { ok: false, error: `Не удалось запустить кнопку "${targetBtn.id}" плагина "${id}"` };
  }

  if (action === 'manage') {
    const op = String(args.op || '').trim();
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, error: 'Укажите id плагина' };
    if (op === 'enable') return plugins.setEnabled(id, true);
    if (op === 'disable') return plugins.setEnabled(id, false);
    if (op === 'toggle') return plugins.toggle(id);
    if (op === 'set_setting') {
      return plugins.savePluginSetting(id, String(args.settingKey || ''), args.settingValue);
    }
    if (op === 'remove') {
      if (confirmActions && !bypassConfirm) {
        return {
          requiresConfirmation: true,
          kind: 'plugin_remove',
          title: 'Удалить плагин',
          summary: `Удалить плагин ${id}?`,
          detail: 'Файлы и данные плагина будут удалены.',
          actionArgs: { ...args, action: 'manage', op: 'remove', id },
        };
      }
      return plugins.remove(id, { auto: true });
    }
    return { ok: false, error: `Неизвестная операция с плагином: ${op}` };
  }

  return { ok: false, error: `Неизвестное действие plugin_tools: ${action}` };
}

const TOOL_DEFINITIONS = [
  {
    name: 'get_app_context',
    description:
      'Получить текущее состояние TikTok Octo: открытую страницу и видео (автор, описание, id, громкость, скорость), вкладки, чат, настройки, темы, косметику, установленные плагины и стикеры.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'tiktok_interact',
    description:
      'Взаимодействовать со страницей TikTok: поставить/убрать лайк (like, unlike, toggle_like), добавить/убрать избранное (favorite, unfavorite), подписаться/отписаться (follow, unfollow), открыть или прочитать комментарии (open_comments, read_comments), оставить комментарий (post_comment), скопировать ссылку на видео (copy_link), открыть профиль автора (open_author), прочитать элементы страницы (read_page), список роликов ленты/поиска/профиля (read_feed_items) и видимые субтитры (read_subtitles).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'like',
            'unlike',
            'toggle_like',
            'favorite',
            'unfavorite',
            'follow',
            'unfollow',
            'open_comments',
            'read_comments',
            'post_comment',
            'copy_link',
            'open_author',
            'read_page',
            'read_feed_items',
            'read_subtitles',
          ],
        },
        text: { type: 'string', description: 'Текст комментария для post_comment' },
        limit: {
          type: 'number',
          description: 'Сколько комментариев или роликов прочитать (1..30)',
        },
        inTab: { type: 'boolean', description: 'Открыть профиль автора в новой вкладке' },
      },
      required: ['action'],
    },
  },
  {
    name: 'tiktok_search',
    description: 'Выполнить поиск в TikTok по запросу (в текущей ленте или в новой вкладке).',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Поисковый запрос' },
        inTab: { type: 'boolean', description: 'Открыть поиск в новой мини-вкладке' },
      },
      required: ['query'],
    },
  },
  {
    name: 'tiktok_navigate',
    description:
      'Перейти в раздел TikTok (foryou, explore, following, friends, live, upload, profile, messages), на профиль пользователя (@username), по URL tiktok.com или назад/вперёд/обновить/домой.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['section', 'user', 'url', 'back', 'forward', 'reload', 'home'],
        },
        target: { type: 'string', description: 'Раздел или цель перехода' },
        username: { type: 'string', description: 'Ник TikTok без или с @ для action=user' },
        url: {
          type: 'string',
          description: 'URL внутри https://www.tiktok.com/... для action=url',
        },
        inTab: { type: 'boolean', description: 'Открыть в новой мини-вкладке' },
      },
      required: ['action'],
    },
  },
  {
    name: 'manage_tabs',
    description:
      'Управление мини-вкладками TikTok Octo: список, открыть, переключить, закрыть, вернуться в ленту.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'open', 'switch', 'close', 'return_feed', 'close_all'],
        },
        url: { type: 'string' },
        title: { type: 'string' },
        tabId: { type: 'string' },
      },
      required: ['action'],
    },
  },
  {
    name: 'control_player',
    description:
      'Управление плеером и лентой: следующее/предыдущее видео, пауза/плей, звук, громкость (0..200), скорость (0.5..3), перемотка (seek, rewind в секундах +/-), покадровый шаг, A-B цикл, улучшение/масштаб картинки, мини-строка, подсветка, весь экран, эквалайзер, повтор, PiP, субтитры, скриншот, GIF.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'next',
            'prev',
            'play_pause',
            'pause',
            'mute',
            'unmute',
            'set_volume',
            'set_speed',
            'seek',
            'rewind',
            'step_frame_prev',
            'step_frame_next',
            'ab_loop_a',
            'ab_loop_b',
            'ab_loop_clear',
            'picture_enhance',
            'picture_reset',
            'bar_only',
            'ambient_mode',
            'fullscreen',
            'set_loop',
            'toggle_pip',
            'set_fit',
            'set_equalizer',
            'toggle_subtitles',
            'screenshot',
            'export_gif',
          ],
        },
        value: {
          description:
            'Число или строковое значение для set_volume, set_speed, seek, rewind (+/- сек), set_loop, set_fit, set_equalizer',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'configure_settings',
    description:
      'Изменить настройки TikTok Octo: тему, AMOLED, палитру, косметические правила, язык интерфейса/сайта, масштаб, авто-пропуск рекламы, фокус-режим, таймер сна, фильтры, боковую панель, обход DPI, регион.',
    parameters: {
      type: 'object',
      properties: {
        themeMode: { type: 'string', enum: ['system', 'dark'] },
        themeAmoled: { type: 'boolean' },
        themePalette: { type: 'string' },
        themeRandomOnStart: { type: 'boolean' },
        cosmetics: {
          type: 'object',
          description: 'Карта ruleId -> boolean для косметических переключателей',
        },
        language: { type: 'string' },
        siteLanguage: { type: 'string' },
        uiScale: { type: 'number' },
        startMuted: { type: 'boolean' },
        loop: { type: 'boolean' },
        pauseOnBlur: { type: 'boolean' },
        feedKeys: { type: 'boolean' },
        idlePause: { type: 'number' },
        keepAwake: { type: 'boolean' },
        adsSkip: { type: 'boolean' },
        adsPip: { type: 'boolean' },
        focusEnabled: { type: 'boolean' },
        focusMinutes: { type: 'number' },
        focusBreak: { type: 'number' },
        sleepMinutes: { type: 'number' },
        sleepVideos: { type: 'number' },
        sleepFade: { type: 'boolean' },
        filtersEnabled: { type: 'boolean' },
        filterKeywords: { type: 'array', items: { type: 'string' } },
        filterHashtags: { type: 'array', items: { type: 'string' } },
        filterAuthors: { type: 'array', items: { type: 'string' } },
        hideLive: { type: 'boolean' },
        hidePhoto: { type: 'boolean' },
        sideNavCollapsed: { type: 'boolean' },
        topbarHidden: { type: 'boolean' },
        alwaysOnTop: { type: 'boolean' },
        closeToTray: { type: 'boolean' },
        lowSpecMode: { type: 'boolean' },
        feedTabs: { type: 'boolean' },
        dpiBypass: { type: 'boolean' },
        regionPreset: { type: 'string' },
        brightness: { type: 'number' },
        contrast: { type: 'number' },
        warmth: { type: 'number' },
        sharpness: { type: 'number' },
        subtitleSize: { type: 'number' },
        subtitleBackground: { type: 'boolean' },
        subtitleOutline: { type: 'boolean' },
        chatDock: { type: 'boolean' },
        chatCustomUi: { type: 'boolean' },
      },
    },
  },
  {
    name: 'customize_ui',
    description:
      'Покомпонентный редактор интерфейса самого приложения TikTok Octo (НЕ плагин!): список компонентов оболочки (list_components), изменение текста, цвета шрифта/фона/рамки, иконки, шрифта, размера и скрытия кнопок/панелей оболочки (set_component — например btnPanel для «Настройки», titlebar, brand, btnChat), сброс оформления (reset_component), свои кнопки в верхней полосе (list_topbar_buttons, add_topbar_button, update_topbar_button, remove_topbar_button), своя палитра цветов приложения (set_custom_theme), радужный перелив (set_rainbow_theme) и шрифт оболочки (set_ui_font).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'list_components',
            'set_component',
            'reset_component',
            'list_topbar_buttons',
            'add_topbar_button',
            'update_topbar_button',
            'remove_topbar_button',
            'set_custom_theme',
            'set_rainbow_theme',
            'set_ui_font',
          ],
        },
        query: { type: 'string', description: 'Поиск компонента для list_components' },
        page: { type: 'string', description: 'Фильтр страницы для list_components' },
        id: {
          type: 'string',
          description:
            'ID или имя компонента (btnPanel, titlebar, brand, "Настройки" и т. д.) либо id кнопки',
        },
        fgColor: {
          type: 'string',
          description:
            'Цвет текста/иконки (hex #FFD600 или название: жёлтый, красный и др., пусто/reset — сброс)',
        },
        bgColor: { type: 'string', description: 'Цвет фона компонента (hex или название цвета)' },
        borderColor: { type: 'string', description: 'Цвет рамки компонента' },
        label: { type: 'string', description: 'Текст/подпись компонента или своей кнопки' },
        tooltip: { type: 'string', description: 'Всплывающая подсказка' },
        iconType: { type: 'string', enum: ['default', 'preset', 'emoji', 'none'] },
        iconValue: { type: 'string' },
        fontPreset: {
          type: 'string',
          enum: [
            'inherit',
            'onest',
            'google-sans-medium',
            'inter',
            'system',
            'mono',
            'custom-name',
          ],
        },
        fontFamily: { type: 'string' },
        fontSize: { type: 'number' },
        fontWeight: { type: 'string', enum: ['', '400', '500', '600', '700'] },
        iconSize: { type: 'number' },
        radius: { type: 'number' },
        opacity: { type: 'number' },
        height: { type: 'number' },
        hidden: { type: 'boolean' },
        cmd: {
          type: 'string',
          description: 'Команда для add_topbar_button / update_topbar_button',
        },
        slot: { type: 'string', enum: ['nav', 'actions', 'tools', 'extra'] },
        payload: { description: 'Аргумент команды (например URL для openUrl)' },
        primary: { type: 'string' },
        secondary: { type: 'string' },
        tertiary: { type: 'string' },
        surface: { type: 'string' },
        text: { type: 'string' },
        enabled: { type: 'boolean', description: 'Включить/выключить радужное переливание' },
        hueFrom: { type: 'number' },
        hueTo: { type: 'number' },
        speed: { type: 'number' },
        preset: {
          type: 'string',
          enum: ['onest', 'google-sans-medium', 'inter', 'system', 'custom-name'],
        },
        family: { type: 'string', description: 'Название системного шрифта' },
      },
      required: ['action'],
    },
  },
  {
    name: 'download_current_video',
    description:
      'Скачать текущее видео TikTok в папку «Загрузки» (с учётом шаблона имён клиента). При audioOnly=true дополнительно извлечёт аудио.',
    parameters: {
      type: 'object',
      properties: {
        audioOnly: {
          type: 'boolean',
          description: 'Извлечь также MP3/M4A аудиодорожку через ffmpeg',
        },
      },
    },
  },
  {
    name: 'library_and_notes',
    description:
      'Добавить текущий ролик в библиотеку или «Посмотреть позже», прочитать библиотеку/историю или сохранить заметку об авторе.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'add_current',
            'add_queue',
            'list_library',
            'search_library',
            'list_history',
            'set_creator_note',
            'list_creator_notes',
            'open_library_item',
          ],
        },
        author: { type: 'string' },
        note: { type: 'string' },
        query: { type: 'string', description: 'Поиск по закладкам и заметкам для search_library' },
        tag: { type: 'string', description: 'Фильтр по тегу для search_library' },
        id: { type: 'string' },
        inTab: { type: 'boolean' },
      },
      required: ['action'],
    },
  },
  {
    name: 'inspect_visual',
    description:
      'Сделать и визуально посмотреть снимок текущей страницы TikTok или кадра видео (зрение Окти). Используй, когда пользователь спрашивает «что на экране / на видео», просит прочитать текст с картинки, оценить стиль/вёрстку или разобрать визуальную деталь.',
    parameters: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          enum: ['viewport', 'video_frame'],
          description: 'viewport — вся открытая страница, video_frame — кадр активного видео',
        },
      },
    },
  },
  {
    name: 'agent_memory',
    description:
      'Долговременная память Окти между диалогами и перезапусками: прочитать заметки (list), запомнить факт или предпочтение пользователя (save), удалить конкретную запись (delete) или очистить память (clear).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'save', 'delete', 'clear'],
        },
        text: { type: 'string', description: 'Краткий факт или предпочтение пользователя' },
        category: {
          type: 'string',
          description: 'Категория: style, interests, authors, workflow, general',
        },
        id: { type: 'string', description: 'ID записи памяти для delete' },
        query: { type: 'string', description: 'Фрагмент текста записи памяти для delete' },
      },
      required: ['action'],
    },
  },
  {
    name: 'watch_stats_and_downloads',
    description:
      'Статистика просмотров TikTok Octo (сколько времени и роликов сегодня/за неделю/по дням, топ авторов — get_stats) и управление списком загрузок (list_downloads, open_download, pause_download, resume_download, cancel_download, clear_finished_downloads).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'get_stats',
            'list_downloads',
            'open_download',
            'pause_download',
            'resume_download',
            'cancel_download',
            'clear_finished_downloads',
          ],
        },
        id: { type: 'string', description: 'ID загрузки' },
        query: { type: 'string', description: 'Часть имени файла для поиска загрузки' },
      },
      required: ['action'],
    },
  },
  {
    name: 'chat_action',
    description:
      'Работа с чатом TikTok: открыть/закрыть боковой чат, отправить текстовое сообщение, поделиться текущим видео или отправить стикер.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'open_panel',
            'close_panel',
            'send_message',
            'share_current_video',
            'send_sticker',
          ],
        },
        recipient: {
          type: 'string',
          description: 'Необязательно: ник или имя собеседника для поиска переписки',
        },
        text: { type: 'string', description: 'Текст сообщения или подпись к видео' },
        stickerId: { type: 'string', description: 'ID стикера' },
        query: { type: 'string', description: 'Поиск стикера по имени' },
      },
      required: ['action'],
    },
  },
  {
    name: 'app_actions',
    description:
      'Открыть разделы и окна TikTok Octo: менеджер загрузок, папку «Загрузки», библиотеку, статистику, менеджер плагинов, панель настроек или скопировать диагностику.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'open_downloads',
            'open_downloads_folder',
            'open_library',
            'open_stats',
            'open_plugins',
            'open_settings',
            'copy_diagnostics',
          ],
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'bundle_tools',
    description:
      'Сборки и каталог плагинов: получить список официальных плагинов каталога, палитр и косметики (list_catalog), установить плагин из каталога (install_from_catalog), собрать и применить готовую сборку из настроек и плагинов (apply_bundle), экспортировать один плагин в .octoplugin (export_plugin_package) или всю сборку в .zip (export_bundle) в папку «Загрузки».',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'list_catalog',
            'install_from_catalog',
            'apply_bundle',
            'export_plugin_package',
            'export_bundle',
          ],
        },
        id: { type: 'string', description: 'ID плагина' },
        name: { type: 'string', description: 'Название сборки' },
        enable: { type: 'boolean' },
        settings: {
          type: 'object',
          description: 'Объект настроек для apply_bundle (поля как в configure_settings)',
        },
        catalogPlugins: {
          type: 'array',
          items: { type: 'string' },
          description: 'ID официальных плагинов из каталога для установки и включения в сборку',
        },
        enablePlugins: {
          type: 'array',
          items: { type: 'string' },
          description: 'ID уже установленных плагинов, которые нужно включить',
        },
        disablePlugins: {
          type: 'array',
          items: { type: 'string' },
          description: 'ID плагинов, которые нужно выключить',
        },
        includePlugins: {
          type: 'array',
          items: { type: 'string' },
          description: 'Какие плагины включить в ZIP-архив при export_bundle',
        },
        exportToDownloads: {
          type: 'boolean',
          description: 'Также сохранить ZIP-архив сборки в папку «Загрузки» после apply_bundle',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'plugin_tools',
    description:
      'Работа с системой плагинов TikTok Octo (Plugin 2.0): получить документацию API (get_docs), список установленных плагинов (list), прочитать код плагина (read_files), проверить логи/статус выполнения (diagnose), создать или обновить плагин целиком (create_or_update), точечно пропатчить один файл существующего плагина без перезаписи остальных (patch_file), запустить кнопку/команду активного плагина (trigger_action), включить/выключить/удалить/изменить настройки (manage).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'get_docs',
            'list',
            'read_files',
            'diagnose',
            'create_or_update',
            'patch_file',
            'trigger_action',
            'manage',
          ],
        },
        id: { type: 'string', description: 'ID плагина' },
        updateExisting: {
          type: 'boolean',
          description: 'Обязательно true при обновлении уже существующего плагина по его id',
        },
        manifest: {
          type: 'object',
          description:
            'Содержимое plugin.json для create_or_update (id, name, version, description, main, permissions, contentScripts, settings и т.д.)',
        },
        files: {
          type: 'object',
          description:
            'Карта путь -> исходный код файлов плагина для create_or_update (например {"index.js": "...", "content.js": "..."})',
        },
        file: {
          type: 'string',
          description: 'Относительный путь файла плагина для patch_file (например "panel.js")',
        },
        edits: {
          type: 'array',
          description: 'Список точечных замен [{find, replace}] для patch_file',
          items: {
            type: 'object',
            properties: {
              find: { type: 'string' },
              replace: { type: 'string' },
            },
            required: ['find', 'replace'],
          },
        },
        content: {
          type: 'string',
          description: 'Полное новое содержимое одного файла для patch_file (альтернатива edits)',
        },
        manifestPatch: {
          type: 'object',
          description: 'Необязательные поля для обновления plugin.json при patch_file',
        },
        buttonId: { type: 'string', description: 'ID кнопки полосы плагина для trigger_action' },
        command: { type: 'string', description: 'ID команды плагина для trigger_action' },
        enable: {
          type: 'boolean',
          description: 'Включить плагин сразу после установки (по умолчанию true)',
        },
        op: {
          type: 'string',
          enum: ['enable', 'disable', 'toggle', 'set_setting', 'remove'],
          description: 'Операция для action=manage',
        },
        settingKey: { type: 'string' },
        settingValue: {},
      },
      required: ['action'],
    },
  },
];

function isToolParallelSafe(name, args = {}) {
  if (name === 'get_app_context') return true;
  if (name === 'manage_tabs' && args?.action === 'list') return true;
  if (
    name === 'watch_stats_and_downloads' &&
    (args?.action === 'get_stats' || args?.action === 'list_downloads')
  ) {
    return true;
  }
  if (name === 'agent_memory' && args?.action === 'list') return true;
  if (
    name === 'library_and_notes' &&
    (args?.action === 'list_library' ||
      args?.action === 'search_library' ||
      args?.action === 'list_history' ||
      args?.action === 'list_creator_notes')
  ) {
    return true;
  }
  if (name === 'bundle_tools' && args?.action === 'list_catalog') return true;
  if (
    name === 'plugin_tools' &&
    (args?.action === 'get_docs' ||
      args?.action === 'list' ||
      args?.action === 'read_files' ||
      args?.action === 'diagnose')
  ) {
    return true;
  }
  return false;
}

const MAX_TOOL_RESULT_JSON_CHARS = 28_000;

function sanitizeToolResultForLlm(result) {
  if (!result || typeof result !== 'object') return JSON.stringify(result ?? {});
  let clean = result;
  if ('_attachImage' in result) {
    clean = { ...result };
    delete clean._attachImage;
  }
  const serialized = JSON.stringify(clean);
  if (serialized.length <= MAX_TOOL_RESULT_JSON_CHARS) return serialized;
  return JSON.stringify({
    ok: Boolean(clean.ok),
    truncated: true,
    preview: serialized.slice(0, MAX_TOOL_RESULT_JSON_CHARS - 200),
    note: 'Ответ инструмента усечён из-за большого объёма.',
  });
}

async function executeTool(name, args = {}, options = {}) {
  switch (name) {
    case 'get_app_context':
      return getAppContext();
    case 'tiktok_interact':
      return execTikTokInteract(args, options);
    case 'tiktok_search':
      return execTikTokSearch(args);
    case 'tiktok_navigate':
      return execTikTokNavigate(args);
    case 'manage_tabs':
      return execManageTabs(args);
    case 'control_player':
      return execControlPlayer(args);
    case 'configure_settings':
      return execConfigureSettings(args);
    case 'customize_ui':
      return execCustomizeUi(args);
    case 'download_current_video':
      return execDownloadCurrentVideo(args);
    case 'library_and_notes':
      return execLibraryAndNotes(args);
    case 'inspect_visual':
      return execInspectVisual(args);
    case 'agent_memory':
      return execAgentMemory(args);
    case 'watch_stats_and_downloads':
      return execWatchStatsAndDownloads(args);
    case 'chat_action':
      return execChatAction(args, options);
    case 'app_actions':
      return execAppActions(args);
    case 'bundle_tools':
      return execBundleTools(args, options);
    case 'plugin_tools':
      return execPluginTools(args, options);
    default:
      return { ok: false, error: `Неизвестный инструмент: ${name}` };
  }
}

async function executeConfirmation(item) {
  if (!item || typeof item !== 'object') {
    return { ok: false, error: 'Запрос подтверждения не найден' };
  }
  if (item.kind === 'plugin_install') {
    const buf = Buffer.from(String(item.bufferBase64 || ''), 'base64');
    if (!buf.length) return { ok: false, error: 'Пакет плагина пуст' };
    const res = await plugins.installFromBuffer(buf, {
      source: item.source || 'ai',
      auto: true,
      enable: item.enable !== false,
    });
    return res;
  }
  if (item.kind === 'bundle_apply') {
    return execBundleTools(item.actionArgs || {}, { confirmActions: false, bypassConfirm: true });
  }
  if (item.kind === 'tiktok_comment') {
    return execTikTokInteract(item.actionArgs || {}, {
      confirmActions: false,
      bypassConfirm: true,
    });
  }
  if (item.kind === 'plugin_remove') {
    return execPluginTools(item.actionArgs || {}, { confirmActions: false, bypassConfirm: true });
  }
  if (item.kind === 'chat_send') {
    return execChatAction(item.actionArgs || {}, { confirmActions: false, bypassConfirm: true });
  }
  return { ok: false, error: 'Неизвестный тип подтверждения' };
}

module.exports = {
  TOOL_DEFINITIONS,
  executeTool,
  executeConfirmation,
  verifyInstalledPluginRuntime,
  captureCurrentFrame,
  isToolParallelSafe,
  sanitizeToolResultForLlm,
  resolveColorHex,
  probeCurrentVideo,
  normalizePluginId,
  validateJsSyntax,
  validatePluginStatic,
};
