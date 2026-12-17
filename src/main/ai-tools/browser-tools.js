'use strict';

const { clipboard } = require('electron');
const { ctx, activeContents } = require('../app-context');
const { defaultStore: aiStore } = require('../ai-store');
const { isTikTokUrl } = require('../shared');
const { COSMETIC_RULES } = require('../cosmetic-catalog');
const { listPalettes } = require('../md3-palettes');
const { listRegions } = require('../region-catalog');
const { APP_LANGUAGES, SITE_LANGUAGES } = require('../language-catalog');
const player = require('../player');
const tabs = require('../tabs');
const logger = require('../logger');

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
  return require('../commands').handleCommand(command, payload);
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

module.exports = {
  runCmd,
  probeCurrentVideo,
  getAppContext,
  execTikTokSearch,
  execTikTokNavigate,
  execManageTabs,
  execControlPlayer,
  execTikTokInteract,
  execAppActions,
};
