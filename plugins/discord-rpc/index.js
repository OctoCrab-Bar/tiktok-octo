'use strict';

/**
 * Discord Rich Presence для TikTok Octo.
 *
 * Локальный статус «Смотрит TikTok» через octo.discord (IPC без интернета),
 * переключатель приватности (скрывать или показывать автора и название),
 * 3 уровня приватности, авто-статусы по разделам и состоянию плеера,
 * 10 готовых пресетов + пользовательский шаблон, таймкод и счётчик видео.
 */

const WINDOW_ID = 'discord-rpc-center';
const PANEL_ROW_ID = 'discord-rpc-row';
const TOOLBAR_BTN_ID = 'discord-rpc-toolbar';
const SYNC_DEBOUNCE_MS = 260;
const HEARTBEAT_MS = 12000;
const DEFAULT_CLIENT_ID = '1579098868203917384';
const CLIENT_ID_RE = /^\d{17,22}$/;
const RU_DEFAULT_DETAILS = 'Смотрит TikTok · {section}';
const RU_DEFAULT_STATE = 'Роликов за сессию: {count} · {state}';
const LOCALE_CODES = ['ru', 'en'];

let localeDictionaries = { ru: {}, en: {} };
let activeLocaleCode = 'ru';
let activeMessages = null;

function formatMessage(raw, params) {
  let out = String(raw ?? '');
  if (!params || typeof params !== 'object') return out;
  out = out.replace(/\{([a-zA-Z0-9._-]+)\}/g, (full, name) =>
    Object.prototype.hasOwnProperty.call(params, name) && params[name] !== undefined
      ? String(params[name])
      : full,
  );
  return out;
}

function t(key, paramsOrFallback, maybeFallback) {
  const k = String(key ?? '');
  const hasParams = paramsOrFallback && typeof paramsOrFallback === 'object';
  const params = hasParams ? paramsOrFallback : null;
  if (activeMessages && Object.prototype.hasOwnProperty.call(activeMessages, k)) {
    return formatMessage(activeMessages[k], params);
  }
  return octo.i18n.t(key, paramsOrFallback, maybeFallback);
}

async function readLocaleDictionary(code) {
  try {
    const raw = await octo.assets.read(`locales/${code}.json`, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function loadLocaleDictionaries() {
  const [ru, en] = await Promise.all(LOCALE_CODES.map((code) => readLocaleDictionary(code)));
  localeDictionaries = { ru, en };
}

function resolveLanguageCode(rawSettings) {
  let values = rawSettings;
  if (!values || typeof values !== 'object') {
    try {
      values = octo.settings.get() || {};
    } catch {
      values = {};
    }
  }
  if (values.language === 'ru' || values.language === 'en') return values.language;
  const appLocale = String(octo.i18n.locale() || 'ru').toLowerCase();
  return appLocale.startsWith('ru') ? 'ru' : 'en';
}

function refreshLanguage(rawSettings) {
  activeLocaleCode = resolveLanguageCode(rawSettings);
  const dict = localeDictionaries[activeLocaleCode];
  activeMessages = dict && Object.keys(dict).length ? dict : null;
  return activeLocaleCode;
}

const ACTIVITY_TYPE_CODES = {
  watching: 3,
  playing: 0,
  listening: 2,
};

const PRESETS = {
  watching: {
    label: 'Смотрит TikTok',
    details: 'Смотрит TikTok',
    state: 'В TikTok Octo',
  },
  browsing: {
    label: 'Листает ленту',
    details: 'Листает ленту TikTok',
    state: 'Ищет интересные ролики',
  },
  chilling: {
    label: 'Залипает в ленте',
    details: 'Залипает в TikTok',
    state: 'Режим отдыха',
  },
  music: {
    label: 'Слушает треки в TikTok',
    details: 'Слушает треки в TikTok',
    state: 'Ловит новые звуки и ремиксы',
  },
  hunting: {
    label: 'Ищет мемы и тренды',
    details: 'Ищет мемы и тренды',
    state: 'Лента свежих видео',
  },
  night: {
    label: 'Ночной скроллинг',
    details: 'Ночной скроллинг TikTok',
    state: 'Ещё один ролик и спать',
  },
  creating: {
    label: 'Собирает идеи для монтажа',
    details: 'Ищет идеи и референсы',
    state: 'Вдохновляется в TikTok',
  },
  friends: {
    label: 'Кидает видео друзьям',
    details: 'Делится роликами с друзьями',
    state: 'Отбирает лучшее из ленты',
  },
  marathon: {
    label: 'Марафон рекомендаций',
    details: 'Марафон рекомендаций',
    state: 'Глубоко в ленте TikTok',
  },
  afk: {
    label: 'Перерыв (TikTok на фоне)',
    details: 'Отойду на минутку',
    state: 'TikTok Octo на фоне',
  },
};

const PRESET_CYCLE = ['auto', ...Object.keys(PRESETS), 'custom'];

let settingsState = null;
let sessionStartSec = Math.floor(Date.now() / 1000);
let sessionVideoCount = 0;
const seenVideos = new Set();

let currentUrl = '';
let currentTitle = '';
let currentMedia = null;
let currentPlayback = null;
let currentAppState = null;
let lastDiscordStatus = {
  connected: false,
  connecting: false,
  clientId: '',
  pipe: '',
  user: null,
  lastError: '',
  lastUpdatedAt: 0,
  activity: null,
};
let lastSentSignature = '';
let lastSentAt = 0;
let lastPreview = null;

let syncTimer = null;
let heartbeatTimer = null;
let syncing = false;
let syncQueued = false;
let deactivated = false;
let manuallyCleared = false;
let windowHandlersBound = false;

let unsubPlayback = null;
let unsubVideo = null;
let unsubI18n = null;

function customTemplate(raw, ruDefault, key) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value || value === ruDefault) return t(key).slice(0, 128);
  return value.slice(0, 128);
}

function readSettings(raw) {
  const v = raw && typeof raw === 'object' ? raw : {};
  const rawClientId = typeof v.client_id === 'string' ? v.client_id.trim() : '';
  return {
    enabled: v.enabled !== false,
    language: ['auto', 'ru', 'en'].includes(v.language) ? v.language : 'auto',
    clientId: rawClientId || DEFAULT_CLIENT_ID,
    hideMediaDetails: v.hide_media_details !== false,
    privacyLevel: ['standard', 'strict', 'ghost'].includes(v.privacy_level)
      ? v.privacy_level
      : 'standard',
    showButtons: v.show_buttons === true,
    statusMode: PRESET_CYCLE.includes(v.status_mode) ? v.status_mode : 'auto',
    customDetails: customTemplate(
      v.custom_details,
      RU_DEFAULT_DETAILS,
      'Смотрит TikTok · {section}',
    ),
    customState: customTemplate(
      v.custom_state,
      RU_DEFAULT_STATE,
      'Роликов за сессию: {count} · {state}',
    ),
    activityType: ['watching', 'playing', 'listening'].includes(v.activity_type)
      ? v.activity_type
      : 'watching',
    timestampMode: ['video', 'session', 'none'].includes(v.timestamp_mode)
      ? v.timestamp_mode
      : 'video',
    showPauseStatus: v.show_pause_status !== false,
    showPipStatus: v.show_pip_status !== false,
    showFullscreenStatus: v.show_fullscreen_status !== false,
    showChatStatus: v.show_chat_status !== false,
    showSpeedMute: v.show_speed_mute !== false,
    showSessionCounter: v.show_session_counter !== false,
    idleMode: ['keep', 'away', 'clear'].includes(v.idle_mode) ? v.idle_mode : 'keep',
    largeImage: typeof v.large_image === 'string' ? v.large_image.trim().slice(0, 512) : '',
    smallImage: typeof v.small_image === 'string' ? v.small_image.trim().slice(0, 512) : '',
    useVideoPoster: v.use_video_poster === true,
  };
}

function cleanLine(text, max = 128) {
  if (typeof text !== 'string') return '';
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > max ? `${cleaned.slice(0, max - 1).trimEnd()}…` : cleaned;
}

function safeHttpsUrl(raw) {
  if (typeof raw !== 'string') return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:') return parsed.href;
  } catch {
    /* ignore */
  }
  return '';
}

function safeDecode(value) {
  try {
    return decodeURIComponent(String(value || ''));
  } catch {
    return String(value || '');
  }
}

function parseSection(urlStr, chatOpen) {
  let pathname = '/';
  let searchParams = null;
  let origin = 'https://www.tiktok.com';
  try {
    const parsed = new URL(urlStr || 'https://www.tiktok.com/');
    pathname = parsed.pathname || '/';
    searchParams = parsed.searchParams;
    origin = parsed.origin || origin;
  } catch {
    /* keep defaults */
  }

  const lower = pathname.toLowerCase();
  if (lower.startsWith('/messages')) {
    return {
      kind: 'messages',
      label: t('Личные сообщения'),
      handle: '',
      query: '',
      origin,
    };
  }
  if (chatOpen) {
    return { kind: 'chat', label: t('Боковой чат'), handle: '', query: '', origin };
  }
  if (lower.startsWith('/upload') || lower.startsWith('/tiktokstudio')) {
    return { kind: 'studio', label: 'TikTok Studio', handle: '', query: '', origin };
  }
  if (lower.startsWith('/following')) {
    return { kind: 'following', label: t('Подписки'), handle: '', query: '', origin };
  }
  if (lower.startsWith('/friends')) {
    return { kind: 'friends', label: t('Друзья'), handle: '', query: '', origin };
  }
  if (lower.startsWith('/explore')) {
    return { kind: 'explore', label: t('Обзор'), handle: '', query: '', origin };
  }
  if (lower.startsWith('/search')) {
    const query = cleanLine(searchParams?.get('q') || '', 64);
    return { kind: 'search', label: t('Поиск'), handle: '', query, origin };
  }
  if (lower.startsWith('/music/')) {
    const rawSlug = safeDecode(pathname.slice('/music/'.length).split('/')[0] || '')
      .replace(/-\d+$/, '')
      .replace(/-/g, ' ');
    return {
      kind: 'music',
      label: t('Звук'),
      handle: '',
      query: cleanLine(rawSlug, 64),
      origin,
    };
  }
  if (lower.startsWith('/tag/')) {
    const tag = safeDecode(pathname.slice('/tag/'.length).split('/')[0] || '');
    return {
      kind: 'tag',
      label: t('Хештег'),
      handle: '',
      query: cleanLine(tag, 48),
      origin,
    };
  }
  if (lower.startsWith('/login')) {
    return { kind: 'login', label: t('Авторизация'), handle: '', query: '', origin };
  }

  const liveUserMatch = /^\/@([^/]+)\/live/i.exec(pathname);
  if (liveUserMatch) {
    return {
      kind: 'live',
      label: t('Прямой эфир'),
      handle: `@${safeDecode(liveUserMatch[1])}`,
      query: '',
      origin,
    };
  }
  if (lower === '/live' || lower.startsWith('/live/')) {
    return { kind: 'live', label: t('Прямой эфир'), handle: '', query: '', origin };
  }

  const photoMatch = /^\/@([^/]+)\/photo\/(\d+)/i.exec(pathname);
  if (photoMatch) {
    return {
      kind: 'photo',
      label: t('Фотопост'),
      handle: `@${safeDecode(photoMatch[1])}`,
      query: '',
      origin,
    };
  }

  const videoMatch = /^\/@([^/]+)\/video\/(\d+)/i.exec(pathname);
  if (videoMatch) {
    return {
      kind: 'video',
      label: t('Видео'),
      handle: `@${safeDecode(videoMatch[1])}`,
      query: '',
      origin,
    };
  }

  const profileMatch = /^\/@([^/?#]+)/i.exec(pathname);
  if (profileMatch) {
    return {
      kind: 'profile',
      label: t('Профиль'),
      handle: `@${safeDecode(profileMatch[1])}`,
      query: '',
      origin,
    };
  }

  if (lower === '/' || lower.startsWith('/foryou')) {
    return { kind: 'foryou', label: t('Рекомендации'), handle: '', query: '', origin };
  }
  return { kind: 'feed', label: t('Лента TikTok'), handle: '', query: '', origin };
}

function trackWatchedVideo(media, urlStr) {
  const key =
    (media && media.videoId) ||
    (media && media.author && media.description
      ? `${media.author}:${media.description.slice(0, 60)}`
      : '');
  if (key && !seenVideos.has(key)) {
    seenVideos.add(key);
    sessionVideoCount += 1;
    return;
  }
  const match = /\/(?:video|photo)\/(\d{15,22})/.exec(String(urlStr || ''));
  if (match && !seenVideos.has(match[1])) {
    seenVideos.add(match[1]);
    sessionVideoCount += 1;
  }
}

function formatTemplate(template, vars) {
  return cleanLine(
    String(template || '').replace(/\{(author|title|music|section|count|speed|state)\}/g, (_, k) =>
      vars[k] !== undefined ? String(vars[k]) : '',
    ),
    128,
  );
}

function buildActivitySpec() {
  const s = settingsState || readSettings({});
  const appState = currentAppState || {};
  const media = currentMedia || {};
  const pb = currentPlayback || {};
  const urlStr = currentUrl || appState.pageUrl || '';

  const playing =
    pb.playing !== undefined
      ? Boolean(pb.playing)
      : media.video
        ? Boolean(media.video.playing)
        : appState.playing !== false;
  const muted = Boolean(pb.muted ?? media.video?.muted);
  const speed = Number(pb.speed ?? media.video?.playbackRate ?? 1) || 1;
  const pip = Boolean(appState.pip || pb.pip);
  const fullscreen = Boolean(appState.fullscreen);
  const focused = appState.focused !== false;
  const chatOpen = Boolean(appState.chatOpen);

  const section = parseSection(urlStr, s.showChatStatus && chatOpen);
  const privateMedia = s.hideMediaDetails || s.privacyLevel !== 'standard';
  const strict = s.privacyLevel === 'strict';
  const ghost = s.privacyLevel === 'ghost';

  if (!s.enabled) {
    return {
      hidden: true,
      reason: 'disabled',
      preview: {
        modeLabel: t('Отключено'),
        details: t('Статус отключён'),
        state: t('Включите плагин или тумблер выше'),
        privacyTag: privateMedia ? t('Приватно') : t('Открыто'),
      },
      activity: null,
    };
  }

  if (!focused && s.idleMode === 'clear') {
    return {
      hidden: true,
      reason: 'idle-clear',
      preview: {
        modeLabel: t('Скрыт (окно не в фокусе)'),
        details: t('Статус скрыт в Discord'),
        state: t('Окно TikTok Octo неактивно'),
        privacyTag: privateMedia ? t('Приватно') : t('Открыто'),
      },
      activity: null,
    };
  }

  const type = ACTIVITY_TYPE_CODES[s.activityType] ?? 3;
  const nowSec = Math.floor(Date.now() / 1000);

  // Максимальный уровень приватности: только сам факт нахождения в TikTok Octo.
  if (ghost) {
    const activity = {
      clientId: s.clientId,
      type,
      details: t('В TikTok Octo'),
      state: t('Приватный режим'),
      ...(s.timestampMode === 'session' ? { startTimestamp: sessionStartSec } : {}),
      ...(s.largeImage ? { largeImage: s.largeImage, largeImageText: 'TikTok Octo' } : {}),
      ...(s.smallImage ? { smallImage: s.smallImage } : {}),
    };
    return {
      hidden: false,
      activity,
      preview: {
        modeLabel: t('Максимальная приватность'),
        details: activity.details,
        state: activity.state,
        privacyTag: t('Максимум приватности'),
      },
    };
  }

  // Вычисляем человекочитаемые модификаторы плеера.
  const playbackTags = [];
  if (s.showPauseStatus && !playing) playbackTags.push(t('На паузе'));
  if (s.showPipStatus && pip) playbackTags.push(t('Мини-плеер (PiP)'));
  if (s.showFullscreenStatus && fullscreen) playbackTags.push(t('Полный экран'));
  if (s.showSpeedMute) {
    if (Math.abs(speed - 1) >= 0.05) playbackTags.push(`${speed.toFixed(speed % 1 ? 1 : 0)}×`);
    if (muted) playbackTags.push(t('без звука'));
  }
  const stateWord = !playing ? t('На паузе') : pip ? 'PiP' : t('Смотрит');

  const rawAuthor = cleanLine(media.author || section.handle || '', 48);
  const rawDesc = cleanLine(media.description || '', 96);
  const rawMusic = cleanLine(media.music || '', 64);

  let details = t('Смотрит TikTok');
  const stateParts = [];

  if (!focused && s.idleMode === 'away') {
    details = t('Отошёл • TikTok на фоне');
    stateParts.push(t('Окно неактивно'));
  } else if (s.statusMode === 'custom') {
    const vars = {
      author: privateMedia ? t('автор скрыт') : rawAuthor || 'TikTok',
      title: privateMedia ? 'TikTok' : rawDesc || t('Смотрит ролик'),
      music: privateMedia ? t('звук TikTok') : rawMusic || t('оригинальный звук'),
      section: strict ? 'TikTok' : section.label,
      count: sessionVideoCount,
      speed: `${speed.toFixed(speed % 1 ? 1 : 0)}×`,
      state: stateWord,
    };
    details = formatTemplate(s.customDetails, vars) || t('Смотрит TikTok');
    const customLine = formatTemplate(s.customState, vars);
    if (customLine) stateParts.push(customLine);
  } else if (s.statusMode !== 'auto' && PRESETS[s.statusMode]) {
    const preset = PRESETS[s.statusMode];
    details = t(preset.details);
    if (!privateMedia && rawAuthor && s.statusMode !== 'afk') {
      stateParts.push(rawAuthor);
    } else {
      stateParts.push(t(preset.state));
    }
    if (playbackTags.length && s.statusMode !== 'afk') {
      stateParts.push(playbackTags[0]);
    }
  } else if (strict) {
    // Строгий режим приватности: без раздела, поиска, профилей и чата.
    details = t('Смотрит TikTok');
    if (playbackTags.length) stateParts.push(playbackTags.join(' · '));
    else stateParts.push(t('Приватный просмотр'));
  } else {
    // Авто-режим с учётом раздела и переключателя приватности.
    switch (section.kind) {
      case 'messages':
      case 'chat':
        details = t('В личных сообщениях');
        stateParts.push(
          section.kind === 'chat' ? t('Боковой чат TikTok') : t('Переписка в TikTok'),
        );
        break;
      case 'studio':
        details = t('В TikTok Studio');
        stateParts.push(t('Готовит публикацию'));
        break;
      case 'live':
        details =
          !privateMedia && (section.handle || rawAuthor)
            ? t('Эфир: {author}', { author: section.handle || rawAuthor })
            : t('Смотрит прямой эфир');
        stateParts.push(t('Прямая трансляция в TikTok'));
        break;
      case 'profile':
        details =
          !privateMedia && section.handle
            ? t('Профиль {handle}', { handle: section.handle })
            : t('Смотрит профиль в TikTok');
        stateParts.push(!privateMedia ? t('Изучает публикации автора') : t('Автор скрыт'));
        break;
      case 'search':
        details =
          !privateMedia && section.query
            ? t('Поиск: {query}', { query: section.query })
            : t('Ищет в TikTok');
        stateParts.push(t('Поиск роликов'));
        break;
      case 'music':
        details =
          !privateMedia && (section.query || rawMusic)
            ? t('Звук: {sound}', { sound: section.query || rawMusic })
            : t('Слушает звук в TikTok');
        stateParts.push(t('Подборка клипов'));
        break;
      case 'tag':
        details =
          !privateMedia && section.query
            ? t('Тег #{tag}', { tag: section.query })
            : t('Смотрит хештег');
        stateParts.push(t('Тематическая подборка'));
        break;
      case 'login':
        details = t('Вход в TikTok');
        stateParts.push(t('Экран авторизации'));
        break;
      case 'photo':
        if (!privateMedia && (rawDesc || rawAuthor)) {
          details = rawDesc || t('Фотопост {author}', { author: rawAuthor });
          if (rawAuthor) stateParts.push(rawAuthor);
        } else {
          details = t('Листает фотопост в TikTok');
          stateParts.push(t('Фотогалерея'));
        }
        break;
      case 'following':
        if (!privateMedia && (rawDesc || rawAuthor)) {
          details = rawDesc || t('Смотрит {author}', { author: rawAuthor });
          stateParts.push(rawAuthor ? `${rawAuthor} · ${t('Подписки')}` : t('Подписки'));
        } else {
          details = t('Смотрит TikTok');
          stateParts.push(t('Лента подписок'));
        }
        break;
      case 'friends':
        if (!privateMedia && (rawDesc || rawAuthor)) {
          details = rawDesc || t('Смотрит {author}', { author: rawAuthor });
          stateParts.push(rawAuthor ? `${rawAuthor} · ${t('Друзья')}` : t('Видео друзей'));
        } else {
          details = t('Смотрит видео друзей');
          stateParts.push(t('Лента друзей'));
        }
        break;
      case 'explore':
        if (!privateMedia && (rawDesc || rawAuthor)) {
          details = rawDesc || t('Смотрит {author}', { author: rawAuthor });
          stateParts.push(rawAuthor ? `${rawAuthor} · ${t('Обзор')}` : t('Обзор'));
        } else {
          details = t('Изучает «Обзор»');
          stateParts.push(t('Популярное в TikTok'));
        }
        break;
      default:
        // Рекомендации / просмотр ролика — главный кейс «Смотрит TikTok»!
        if (!privateMedia && (rawDesc || rawAuthor)) {
          details = rawDesc || t('Смотрит {author}', { author: rawAuthor });
          if (rawAuthor) stateParts.push(rawAuthor);
          else if (rawMusic) stateParts.push(`♪ ${rawMusic}`);
          else stateParts.push(section.label);
        } else {
          details = t('Смотрит TikTok');
          stateParts.push(section.label);
        }
        break;
    }

    if (playbackTags.length) {
      stateParts.push(playbackTags.join(' · '));
    }
  }

  if (
    s.showSessionCounter &&
    sessionVideoCount > 0 &&
    !strict &&
    s.statusMode !== 'custom' &&
    !(!focused && s.idleMode === 'away')
  ) {
    stateParts.push(t('Ролик #{count}', { count: sessionVideoCount }));
  }

  const state = cleanLine(stateParts.filter(Boolean).join(' · '), 128);

  // Таймкод текущего ролика или время сессии.
  let startTimestamp;
  let endTimestamp;
  const videoDuration = Number(media.video?.duration || 0);
  const videoTime = Number(media.video?.time || 0);
  if (
    s.timestampMode === 'video' &&
    playing &&
    !strict &&
    videoDuration >= 3 &&
    videoDuration <= 3600 &&
    videoTime >= 0 &&
    videoTime <= videoDuration
  ) {
    startTimestamp = Math.max(1, nowSec - Math.floor(videoTime));
    endTimestamp = Math.max(startTimestamp + 1, nowSec + Math.ceil(videoDuration - videoTime));
  } else if (s.timestampMode === 'video' || s.timestampMode === 'session') {
    startTimestamp = sessionStartSec;
  }

  // Картинки и кнопки.
  let largeImage = s.largeImage;
  let largeImageText = 'TikTok Octo';
  if (!privateMedia && s.useVideoPoster && safeHttpsUrl(media.poster)) {
    largeImage = safeHttpsUrl(media.poster);
    largeImageText = rawAuthor ? `TikTok • ${rawAuthor}` : 'TikTok Octo';
  }
  const smallImage = s.smallImage;
  const smallImageText = !playing ? t('На паузе') : pip ? 'PiP' : t('Смотрит');

  const buttons = [];
  if (!privateMedia && s.showButtons) {
    const shareUrl = safeHttpsUrl(media.videoUrl || urlStr);
    if (shareUrl && /^https:\/\/(?:www\.|m\.)?tiktok\.com\//i.test(shareUrl)) {
      buttons.push({
        label: section.kind === 'profile' ? t('Открыть профиль') : t('Открыть в TikTok'),
        url: shareUrl,
      });
    }
  }

  const activity = {
    clientId: s.clientId,
    type,
    details,
    ...(state ? { state } : {}),
    ...(startTimestamp ? { startTimestamp } : {}),
    ...(endTimestamp ? { endTimestamp } : {}),
    ...(largeImage ? { largeImage, largeImageText } : {}),
    ...(smallImage ? { smallImage, smallImageText } : {}),
    ...(buttons.length ? { buttons } : {}),
  };

  const modeLabel =
    s.statusMode === 'auto'
      ? t('Авто ({section})', { section: section.label })
      : s.statusMode === 'custom'
        ? t('Свой шаблон')
        : PRESETS[s.statusMode]
          ? t(PRESETS[s.statusMode].label)
          : t('Смотрит TikTok');

  return {
    hidden: false,
    activity,
    preview: {
      modeLabel,
      details: activity.details,
      state: activity.state || '',
      privacyTag: strict
        ? t('Строгая приватность')
        : privateMedia
          ? t('Автор и название скрыты')
          : t('Автор и название видны'),
      hasTimer: Boolean(startTimestamp),
      hasVideoProgress: Boolean(endTimestamp),
      buttonLabel: buttons[0]?.label || '',
    },
  };
}

function activitySignature(spec) {
  if (!spec || spec.hidden) return 'HIDDEN';
  const a = spec.activity || {};
  // Для видео-прогресса допускаем дрейф +-3 с без лишнего спама IPC.
  const roundedEnd = a.endTimestamp ? Math.round(a.endTimestamp / 3) * 3 : 0;
  return JSON.stringify({
    clientId: a.clientId,
    type: a.type,
    details: a.details,
    state: a.state || '',
    hasEnd: Boolean(a.endTimestamp),
    endBucket: roundedEnd,
    start: a.endTimestamp ? 0 : a.startTimestamp || 0,
    largeImage: a.largeImage || '',
    smallImage: a.smallImage || '',
    buttons: a.buttons || [],
  });
}

async function refreshContext() {
  try {
    currentAppState = await octo.app.getState();
    if (currentAppState?.pageUrl && !currentUrl) {
      currentUrl = currentAppState.pageUrl;
    }
  } catch {
    /* ignore */
  }
  if (octo.permissions.has('playback')) {
    try {
      currentPlayback = await octo.playback.status();
    } catch {
      /* ignore */
    }
  }
  if (octo.permissions.has('page:script')) {
    try {
      const info = await octo.page.getMediaInfo();
      if (info && typeof info === 'object') {
        currentMedia = info;
        if (info.url) currentUrl = info.url;
        if (info.title) currentTitle = info.title;
        trackWatchedVideo(info, currentUrl);
      }
    } catch {
      /* страница ещё грузится или about:blank */
    }
  }
}

async function pushUiIndicators() {
  const s = settingsState || readSettings({});
  const privacyBadge = !s.enabled
    ? t('Выкл')
    : !CLIENT_ID_RE.test(s.clientId)
      ? t('Нужен ID')
      : s.privacyLevel === 'ghost'
        ? t('Скрыт')
        : s.hideMediaDetails || s.privacyLevel === 'strict'
          ? t('Приватно')
          : t('Открыто');

  const statusText = !s.enabled
    ? t('Выключено')
    : lastDiscordStatus.connected
      ? t('Подключено ({pipe})', { pipe: lastDiscordStatus.pipe || 'IPC' })
      : lastDiscordStatus.lastError || t('Ожидание Discord…');

  await octo.ui
    .updatePanelRow(PANEL_ROW_ID, {
      description: `${lastPreview?.details || t('Смотрит TikTok')} · ${statusText}`,
      badge: privacyBadge,
    })
    .catch(() => {});

  if (octo.permissions.has('ui:window')) {
    await octo.ui.toolbar
      .update(TOOLBAR_BTN_ID, {
        badge: s.enabled && lastDiscordStatus.connected ? 'ON' : '',
        active: Boolean(s.enabled && lastDiscordStatus.connected),
        title: `Discord Rich Presence — ${lastPreview?.details || t('Смотрит TikTok')}`,
      })
      .catch(() => {});
  }
}

async function broadcastToCenter() {
  if (!octo.permissions.has('ui:window')) return;
  try {
    const isOpen = await octo.ui.window.isOpen(WINDOW_ID);
    if (!isOpen) return;
    await octo.ui.window.postMessage(WINDOW_ID, buildSnapshot());
  } catch {
    /* окно закрыто */
  }
}

function buildSnapshot() {
  const rawSettings = octo.settings.get();
  refreshLanguage(rawSettings);
  const s = readSettings(rawSettings);
  return {
    settings: rawSettings,
    parsed: s,
    locale: activeLocaleCode,
    messages: activeMessages ? { ...activeMessages } : null,
    presets: Object.entries(PRESETS).map(([id, item]) => ({
      id,
      label: t(item.label),
      details: t(item.details),
      state: t(item.state),
    })),
    preview: lastPreview || buildActivitySpec().preview,
    discord: lastDiscordStatus,
    stats: {
      sessionStartSec,
      sessionVideoCount,
      hasDiscordPermission: octo.permissions.has('presence:discord'),
      hasPagePermission: octo.permissions.has('page:script'),
      hasPlaybackPermission: octo.permissions.has('playback'),
    },
  };
}

async function syncNow(force = false) {
  if (deactivated) return;
  if (force) manuallyCleared = false;
  if (syncing) {
    syncQueued = true;
    return;
  }
  syncing = true;
  try {
    await refreshContext();
    const built = buildActivitySpec();
    lastPreview = built.preview;

    if (!octo.permissions.has('presence:discord')) {
      lastDiscordStatus = {
        ...lastDiscordStatus,
        connected: false,
        lastError: t('Отключено разрешение presence:discord'),
      };
      await pushUiIndicators();
      await broadcastToCenter();
      return;
    }

    if (manuallyCleared && !force) {
      await pushUiIndicators();
      await broadcastToCenter();
      return;
    }

    if (built.hidden) {
      if (lastSentSignature !== 'HIDDEN' || force) {
        const res = await octo.discord.clearActivity().catch((err) => ({
          ok: false,
          connected: false,
          lastError: err?.message || t('Ошибка Discord RPC'),
        }));
        lastDiscordStatus = res;
        lastSentSignature = 'HIDDEN';
        lastSentAt = Date.now();
      }
      await pushUiIndicators();
      await broadcastToCenter();
      return;
    }

    const s = settingsState || readSettings({});
    if (!CLIENT_ID_RE.test(s.clientId)) {
      lastDiscordStatus = {
        ...(await octo.discord.status().catch(() => lastDiscordStatus)),
        connected: false,
        lastError: t('Укажите Discord Application ID (17–22 цифры)'),
      };
      lastSentSignature = '';
      await pushUiIndicators();
      await broadcastToCenter();
      return;
    }

    const sig = activitySignature(built);
    const stale = Date.now() - lastSentAt >= 30000;
    if (force || sig !== lastSentSignature || !lastDiscordStatus.connected || stale) {
      const res = await octo.discord.setActivity(built.activity).catch((err) => ({
        ok: false,
        connected: false,
        lastError: err?.message || t('Ошибка Discord RPC'),
      }));
      lastDiscordStatus = res;
      if (res && res.ok !== false && res.connected) {
        lastSentSignature = sig;
        lastSentAt = Date.now();
      } else {
        lastSentSignature = '';
      }
    }

    await pushUiIndicators();
    await broadcastToCenter();
  } finally {
    syncing = false;
    if (syncQueued && !deactivated) {
      syncQueued = false;
      scheduleSync(80);
    }
  }
}

function scheduleSync(delay = SYNC_DEBOUNCE_MS) {
  if (deactivated) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    syncNow(false);
  }, delay);
}

async function togglePrivacy() {
  const cur = settingsState?.hideMediaDetails !== false;
  const next = !cur;
  await octo.settings.set('hide_media_details', next);
  settingsState = readSettings(octo.settings.get());
  await syncNow(true);
  await octo.notify(
    next ? t('Приватность: автор и название скрыты') : t('Приватность: автор и название видны'),
  );
}

async function openCenterWindow() {
  if (!octo.permissions.has('ui:window')) {
    await octo.notify(t('Нет разрешения ui:window для окна центра статусов'));
    return;
  }
  await octo.ui.window.open({
    id: WINDOW_ID,
    title: t('Discord Rich Presence — Центр статусов'),
    file: 'panel.html',
    width: 560,
    height: 700,
    minWidth: 440,
    minHeight: 540,
    resizable: true,
  });
}

function bindLiveWatchers() {
  if (unsubPlayback) {
    unsubPlayback();
    unsubPlayback = null;
  }
  if (unsubVideo) {
    unsubVideo();
    unsubVideo = null;
  }
  if (octo.permissions.has('playback')) {
    unsubPlayback = octo.playback.onChange((snapshot) => {
      currentPlayback = snapshot || currentPlayback;
      if (snapshot?.url) currentUrl = snapshot.url;
      scheduleSync(160);
    });
  }
  if (octo.permissions.has('page:script')) {
    unsubVideo = octo.page.onVideoChange((info) => {
      if (info && typeof info === 'object') {
        currentMedia = info;
        if (info.url) currentUrl = info.url;
        if (info.title) currentTitle = info.title;
        trackWatchedVideo(info, currentUrl);
      }
      scheduleSync(180);
    });
  }
}

async function ensureUiControls() {
  await octo.ui.panelRow({
    id: PANEL_ROW_ID,
    label: 'Discord Rich Presence',
    description: t('Смотрит TikTok · настройка статуса и приватности'),
    badge: settingsState?.hideMediaDetails !== false ? t('Приватно') : t('Открыто'),
    run: () => openCenterWindow(),
  });

  if (octo.permissions.has('ui:window')) {
    await octo.ui.toolbar
      .add({
        id: TOOLBAR_BTN_ID,
        title: t('Discord Rich Presence — центр статусов'),
        icon: 'icon.svg',
        badge: '',
        active: false,
        run: () => openCenterWindow(),
      })
      .catch(() => {});
  }
}

function ensureWindowHandlers() {
  if (windowHandlersBound || !octo.permissions.has('ui:window')) return;
  windowHandlersBound = true;
  octo.ui.window.handle('getSnapshot', () => buildSnapshot());
  octo.ui.window.handle('applyAction', async (action) => {
    const act = action && typeof action === 'object' ? action : {};
    if (act.type === 'setSetting' && typeof act.key === 'string') {
      const prevLocale = activeLocaleCode;
      await octo.settings.set(act.key, act.value);
      const values = octo.settings.get();
      refreshLanguage(values);
      settingsState = readSettings(values);
      if (activeLocaleCode !== prevLocale) await applyLanguageChange();
      else await syncNow(true);
      return buildSnapshot();
    }
    if (act.type === 'setMany' && act.values && typeof act.values === 'object') {
      const prevLocale = activeLocaleCode;
      for (const [k, val] of Object.entries(act.values)) {
        await octo.settings.set(k, val);
      }
      const values = octo.settings.get();
      refreshLanguage(values);
      settingsState = readSettings(values);
      if (activeLocaleCode !== prevLocale) await applyLanguageChange();
      else await syncNow(true);
      return buildSnapshot();
    }
    if (act.type === 'reconnect') {
      if (octo.permissions.has('presence:discord')) {
        await octo.discord.disconnect().catch(() => {});
      }
      await syncNow(true);
      return buildSnapshot();
    }
    if (act.type === 'clear') {
      manuallyCleared = true;
      if (octo.permissions.has('presence:discord')) {
        lastDiscordStatus = await octo.discord.clearActivity().catch(() => lastDiscordStatus);
      }
      lastSentSignature = 'HIDDEN';
      await pushUiIndicators();
      return buildSnapshot();
    }
    if (act.type === 'resetCounter') {
      seenVideos.clear();
      sessionVideoCount = 0;
      sessionStartSec = Math.floor(Date.now() / 1000);
      await syncNow(true);
      return buildSnapshot();
    }
    if (act.type === 'requestDiscordPerm') {
      await octo.permissions.request(
        'presence:discord',
        t('Нужно для передачи статуса активности локальному клиенту Discord.'),
      );
      await syncNow(true);
      return buildSnapshot();
    }
    return buildSnapshot();
  });
}

async function registerCommands() {
  await octo.commands.add({
    id: 'open-center',
    title: t('Discord RPC: Открыть центр статусов'),
    description: t('Живое превью карточки Discord, приватность и все пресеты статусов.'),
    run: () => openCenterWindow(),
  });

  await octo.commands.add({
    id: 'toggle-privacy',
    title: t('Discord RPC: Переключить приватность (автор / название)'),
    description: t('Скрывает или показывает автора и описание ролика в Discord.'),
    run: () => togglePrivacy(),
  });

  await octo.commands.add({
    id: 'toggle-enabled',
    title: t('Discord RPC: Включить / выключить статус'),
    run: async () => {
      const next = !(settingsState?.enabled !== false);
      await octo.settings.set('enabled', next);
      settingsState = readSettings(octo.settings.get());
      await syncNow(true);
      await octo.notify(next ? t('Статус в Discord включён') : t('Статус в Discord выключен'));
    },
  });

  await octo.commands.add({
    id: 'cycle-status',
    title: t('Discord RPC: Переключить режим статуса'),
    description: t('Перебирает доступные статусы («Смотрит TikTok», «Ночной скроллинг» и т. д.).'),
    run: async () => {
      const cur = settingsState?.statusMode || 'auto';
      const idx = PRESET_CYCLE.indexOf(cur);
      const next = PRESET_CYCLE[(idx + 1) % PRESET_CYCLE.length];
      await octo.settings.set('status_mode', next);
      settingsState = readSettings(octo.settings.get());
      await syncNow(true);
      const label =
        next === 'auto'
          ? t('Авто')
          : next === 'custom'
            ? t('Свой шаблон')
            : PRESETS[next]
              ? t(PRESETS[next].label)
              : next;
      await octo.notify(t('Статус: {label}', { label }));
    },
  });

  await octo.commands.add({
    id: 'reconnect',
    title: t('Discord RPC: Переподключиться к Discord'),
    run: async () => {
      if (octo.permissions.has('presence:discord')) {
        await octo.discord.disconnect().catch(() => {});
      }
      await syncNow(true);
      await octo.notify(
        lastDiscordStatus.connected
          ? t('Подключено к Discord')
          : lastDiscordStatus.lastError || t('Discord не обнаружен'),
      );
    },
  });
}

async function applyLanguageChange() {
  const values = octo.settings.get();
  refreshLanguage(values);
  settingsState = readSettings(values);
  lastPreview = buildActivitySpec().preview;
  await registerCommands();
  await ensureUiControls();
  if (octo.permissions.has('ui:window')) {
    await octo.ui.window
      .update(WINDOW_ID, { title: t('Discord Rich Presence — Центр статусов') })
      .catch(() => {});
  }
  await syncNow(true);
  await broadcastToCenter();
}

octo.onActivate(async () => {
  deactivated = false;
  manuallyCleared = false;
  windowHandlersBound = false;
  sessionStartSec = Math.floor(Date.now() / 1000);
  await loadLocaleDictionaries();
  const values = octo.settings.get();
  refreshLanguage(values);
  settingsState = readSettings(values);
  lastPreview = buildActivitySpec().preview;

  await registerCommands();
  ensureWindowHandlers();

  await ensureUiControls();
  bindLiveWatchers();
  if (!unsubI18n) {
    unsubI18n = octo.i18n.onChange(() => {
      applyLanguageChange().catch(() => {});
    });
  }

  heartbeatTimer = setInterval(() => {
    syncNow(false);
  }, HEARTBEAT_MS);

  scheduleSync(120);
});

octo.onPageReady((info) => {
  if (info?.url) currentUrl = info.url;
  if (info?.title) currentTitle = info.title;
  scheduleSync(200);
});

octo.onPageNavigate((info) => {
  if (info?.url) currentUrl = info.url;
  if (info?.title) currentTitle = info.title;
  scheduleSync(180);
});

octo.onSettingsChange((values) => {
  manuallyCleared = false;
  const prevLocale = activeLocaleCode;
  refreshLanguage(values);
  settingsState = readSettings(values);
  if (activeLocaleCode !== prevLocale) applyLanguageChange().catch(() => {});
  else scheduleSync(120);
});

octo.onSettingAction((key) => {
  if (key === 'open_center') {
    openCenterWindow().catch(() => {});
  }
});

octo.permissions.onChange(() => {
  ensureWindowHandlers();
  ensureUiControls().catch(() => {});
  bindLiveWatchers();
  scheduleSync(120);
});

octo.onDeactivate(async () => {
  deactivated = true;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (unsubPlayback) {
    unsubPlayback();
    unsubPlayback = null;
  }
  if (unsubVideo) {
    unsubVideo();
    unsubVideo = null;
  }
  if (unsubI18n) {
    unsubI18n();
    unsubI18n = null;
  }
  if (octo.permissions.has('presence:discord')) {
    await octo.discord.disconnect().catch(() => {});
  }
  await octo.ui.removePanelRow(PANEL_ROW_ID).catch(() => {});
  await octo.ui.toolbar.remove(TOOLBAR_BTN_ID).catch(() => {});
});
