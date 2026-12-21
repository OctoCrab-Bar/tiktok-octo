'use strict';

const crypto = require('node:crypto');
const { ipcMain, WebContentsView, webFrameMain, screen } = require('electron');
const {
  ctx,
  layout,
  layoutSoon,
  pushState,
  setPanelOpen,
  toast,
  chatWidthLimit,
  syncChatEngineViewport,
  syncBackgroundThrottling,
} = require('./app-context');
const { REGION_PRELOAD, CHAT_W, isTikTokUrl } = require('./shared');
const { readState, writeState } = require('./store');
const { openExternal } = require('./links');
const cosmetics = require('./cosmetics');
const autoTheme = require('./auto-theme');
const chatEnhancements = require('./chat-enhancements');
const chatBridge = require('./chat-bridge');
const chatUi = require('./chat-ui');
const { evalInPage } = require('./page-eval');
const logger = require('./logger');

/**
 * Чат в панели слева.
 *
 * TikTok открывает «Сообщения» отдельной страницей на всё окно. В десктоп-
 * клиенте удобнее наоборот: лента остаётся на месте и продолжает играть, а
 * переписка занимает узкую панель слева. Панель — это тот же сайт в отдельном
 * WebContentsView с общей сессией, поэтому логин, тема и стикеры уже на месте.
 *
 * Один клик по «Сообщениям» на сайте открывает панель, второй клик двойного
 * нажатия уводит на обычную страницу сообщений: сайт не патчим и не подменяем
 * его данные, только перехватываем сам клик по ссылке.
 */

const DEFAULT_CHAT_URL = 'https://www.tiktok.com/messages';
const MESSAGES_PATH = /^\/(?:messages|inbox|web[-_]?dm)(?:\/|$)/i;
const BUSINESS_CHAT_PATH = /^\/business-suite\/?(?:messages|inbox|chat)?(?:\/|$)/i;
const STUDIO_CHAT_PATH =
  /^\/(?:tiktokstudio|creator-center)\/(?:[^/?#]*\/)*(?:messages|inbox|chat)(?:\/|$)/i;
const BUSINESS_HOST = /^business\.tiktok\.com$/i;
const BUSINESS_SUB_CHAT_PATH = /^\/(?:$|messages|inbox|chat|i18n|creator)(?:\/|$)/i;
function idleDisposeDelayMs() {
  const override = Number(process.env.OCTO_CHAT_IDLE_DISPOSE_MS);
  if (Number.isFinite(override) && override > 0) return override;
  return ctx.lowSpecMode ? 3 * 60 * 1000 : 10 * 60 * 1000;
}

let idleDisposeTimer = null;
let prewarmInProgress = false;
let lastRequestedChatUrl = '';

function isHeadlessChatEngine() {
  return ctx.chatCustomUi !== false;
}

function extractTargetFromMessagesUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl);
    const uidCand = (
      parsed.searchParams.get('u') ||
      parsed.searchParams.get('uid') ||
      parsed.searchParams.get('to') ||
      ''
    ).trim();
    const uid = /^\d{5,24}$/.test(uidCand) ? uidCand : '';
    const secUidCand = (parsed.searchParams.get('sec_uid') || '').trim();
    const secUid = /^[A-Za-z0-9_-]{8,256}$/.test(secUidCand) ? secUidCand : '';
    const handleCand = (parsed.searchParams.get('user') || '').trim().replace(/^@+/, '');
    const handle = /^[A-Za-z0-9._-]{1,64}$/.test(handleCand) ? handleCand : '';
    const convCand = (
      parsed.searchParams.get('conv_id') ||
      parsed.searchParams.get('conversation_id') ||
      parsed.searchParams.get('cid') ||
      ''
    ).trim();
    if (!uid && !secUid && !handle && !convCand) return null;
    return { uid, secUid, handle, conversationId: convCand };
  } catch {
    return null;
  }
}

async function resolveProfileTargetFromPage(wc, hint) {
  if (!wc || wc.isDestroyed()) return null;
  const handle = String(hint?.handle || '')
    .trim()
    .replace(/^@+/, '');
  if (!handle || !/^[A-Za-z0-9._-]{1,64}$/.test(handle)) return null;
  try {
    const targetFrame = wc.mainFrame || wc;
    const expr = `(() => {
        const lower = ${JSON.stringify(handle.toLowerCase())};
        const btn = document.querySelector('[data-e2e="message-button"]');
        if (!btn) return null;
        const pickUser = (obj) => {
          if (!obj || typeof obj !== 'object') return null;
          const u = String(obj.uniqueId || obj.unique_id || '').trim();
          const id = String(obj.id || obj.uid || obj.userId || obj.user_id || '').trim();
          if (u && u.toLowerCase() === lower && /^\\d{5,24}$/.test(id)) {
            return {
              uid: id,
              secUid: String(obj.secUid || obj.sec_uid || '').trim(),
              nickname: String(obj.nickname || obj.nickName || '').trim().slice(0, 120),
              avatarUrl: String(obj.avatarThumb || obj.avatarMedium || '').trim().slice(0, 512),
            };
          }
          return null;
        };
        const walk = (root, maxVisits = 50, maxDepth = 4) => {
          if (!root || typeof root !== 'object') return null;
          const seen = new Set();
          const q = [{ o: root, d: 0 }];
          let visits = 0;
          while (q.length && visits < maxVisits) {
            const cur = q.shift();
            if (!cur.o || typeof cur.o !== 'object' || seen.has(cur.o)) continue;
            seen.add(cur.o);
            visits += 1;
            const hit = pickUser(cur.o);
            if (hit) return hit;
            if (cur.d >= maxDepth) continue;
            const keys = Object.keys(cur.o).slice(0, 24);
            for (const k of keys) {
              if (k === 'window' || k === 'document' || k === 'return') continue;
              let v;
              try { v = cur.o[k]; } catch { continue; }
              if (v && typeof v === 'object') q.push({ o: v, d: cur.d + 1 });
            }
          }
          return null;
        };
        let cur = btn;
        for (let up = 0; up < 4 && cur; up += 1) {
          for (const k of Object.getOwnPropertyNames(cur)) {
            if (k.startsWith('__reactProps$')) {
              const hit = walk(cur[k], 50, 4);
              if (hit) return hit;
            } else if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) {
              let f = cur[k];
              for (let s = 0; s < 14 && f; s += 1) {
                const hit = walk(f.memoizedProps, 45, 3);
                if (hit) return hit;
                f = f.return;
              }
            }
          }
          cur = cur.parentElement;
        }
        return null;
      })()`;
    let timer = null;
    const res = await Promise.race([
      targetFrame.executeJavaScript(expr, false).catch(() => null),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), 1500);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
    if (!res || !/^\d{5,24}$/.test(String(res.uid || ''))) return null;
    return {
      handle,
      uid: String(res.uid),
      secUid: /^[A-Za-z0-9_-]{8,256}$/.test(String(res.secUid || '')) ? String(res.secUid) : '',
      nickname: String(res.nickname || hint?.nickname || '').slice(0, 120),
      avatarUrl: /^https:\/\//i.test(String(res.avatarUrl || ''))
        ? String(res.avatarUrl).slice(0, 512)
        : String(hint?.avatarUrl || ''),
    };
  } catch {
    return null;
  }
}

function hasSpecificChatTarget(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (/^\/(?:messages|inbox|web[-_]?dm)\/[^/]+/i.test(parsed.pathname)) return true;
    const keys = ['u', 'to', 'user', 'uid', 'sec_uid', 'conv_id', 'conversation_id', 'cid'];
    return keys.some((k) => parsed.searchParams.has(k));
  } catch {
    return false;
  }
}

function wantsExplicitReload(rawUrl, currentUrl, target) {
  if (!rawUrl || !target || currentUrl === target) return false;
  try {
    const parsed = new URL(target);
    if (isLocalE2EUrl(parsed)) return true;
  } catch {
    /* ignore */
  }
  return hasSpecificChatTarget(target);
}

function clearIdleDispose() {
  if (idleDisposeTimer) {
    clearTimeout(idleDisposeTimer);
    idleDisposeTimer = null;
  }
}

function scheduleIdleDispose() {
  clearIdleDispose();
  idleDisposeTimer = setTimeout(() => {
    idleDisposeTimer = null;
    if (!ctx.chatOpen) {
      close({ focus: false, destroy: true, keepCache: true });
    }
  }, idleDisposeDelayMs());
  if (typeof idleDisposeTimer.unref === 'function') idleDisposeTimer.unref();
}

// Метка в console.log, по которой страница просит открыть панель. Токен
// защищает от случайных сообщений сайта и вложенных фреймов: подделать его
// из чужого фрейма нельзя, а эффект ограничен открытием панели.
const SIGNAL_PREFIX = 'OCTO_CHAT';
const signalToken = crypto.randomBytes(8).toString('hex');

// На странице сообщений прячем глобальную навигацию и шапку TikTok: в панели
// они съедают место, оставляя от списка переписок узкую полоску. Тёмную тему,
// шрифт, скроллбары и скрытие промо даёт общий косметический слой — его
// применяем к панели так же, как к основному окну (см. applyChatStyles).
const PANEL_CSS = `
  [class*="DivSideNavContainer"]:not(
    [data-octo-md3-chat-layout="sidebar"],
    [data-octo-md3-chat-layout="list"],
    [data-octo-md3-chat-layout="main"],
    [data-octo-md3-chat-layout="frame"],
    [data-e2e="chat-list-item"],
    [data-e2e="dm-new-conversation-list"],
    [data-e2e="dm-new-conversation-item"],
    [data-e2e="dm-new-message-list"],
    [data-e2e="dm-new-chat-bottom"],
    [data-e2e="dm-new-conversation-header"],
    [data-e2e="message-input-area"],
    [class*="SessionList" i],
    [class*="ConversationList" i],
    [class*="DivConversationList" i],
    [class*="ChatList" i],
    [class*="MessageList" i],
    [class*="InboxList" i],
    [class*="DivInboxList" i],
    [class*="DivChatMain" i],
    [class*="DivChatBox" i],
    [class*="IMProvider" i],
    [class*="ChatSideNavContainer" i],
    [class*="InboxSideNavContainer" i],
    [class*="MessageSideNavContainer" i],
    [class*="IMSideNavContainer" i],
    [data-octo-md3-chat-layout="sidebar"] *,
    [data-octo-md3-chat-layout="list"] *,
    [data-octo-md3-chat-layout="main"] *,
    [data-octo-md3-chat-layout="frame"] *,
    [class*="SessionList" i] *,
    [class*="ConversationList" i] *,
    [class*="ChatList" i] *,
    [class*="MessageList" i] *,
    [class*="InboxList" i] *,
    :has([data-octo-md3-chat-layout="sidebar"], [data-octo-md3-chat-layout="list"], [data-octo-md3-chat-layout="main"], [data-octo-md3-chat-layout="frame"], [data-e2e="chat-list-item"], [data-e2e="dm-new-conversation-list"], [data-e2e="dm-new-conversation-item"], [data-e2e="dm-new-message-list"], [data-e2e="dm-new-chat-bottom"], [data-e2e="dm-new-conversation-header"], [data-e2e="message-input-area"], [class*="SessionList" i], [class*="ConversationList" i], [class*="DivConversationList" i], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i], [class*="DivInboxList" i], [class*="DivChatMain" i], [class*="DivChatBox" i], [class*="IMProvider" i])
  ),
  [class*="DivHeaderContainer"]:not([class*="Chat" i]):not([class*="Message" i]):not([class*="Conversation" i]):not([data-octo-md3-chat-layout] *),
  [data-e2e="tiktok-logo"],
  body footer:not([class*="Chat" i]):not([class*="Message" i]):not([class*="Composer" i]),
  #app footer:not([class*="Chat" i]):not([class*="Message" i]):not([class*="Composer" i]),
  #root footer:not([class*="Chat" i]):not([class*="Message" i]):not([class*="Composer" i]),
  [class*="DivFooter" i]:not([class*="Chat" i]):not([class*="Message" i]),
  [class*="FooterContainer" i]:not([class*="Chat" i]):not([class*="Message" i]) {
    display: none !important;
  }
  [class*="DivBodyContainer"]:not([data-octo-md3-chat-clear]):not([data-octo-chat-keep-inset="1"]) {
    margin: 0 !important;
    padding: 0 !important;
  }
  html, body {
    min-width: 0 !important;
    overflow-x: hidden !important;
  }
`;

const attached = new WeakSet();

// Ширина панели: слишком узкая не помещает диалог, слишком широкая съедает ленту.
const MIN_WIDTH = 300;
const MAX_WIDTH = 980;

// Запас, чтобы у правого края диалога не оставалось обрезанной рамки.
const FIT_MARGIN = 8;
// Страница сообщений дорисовывается не мгновенно: меряем ещё раз чуть позже.
const FIT_DELAYS = [500, 1600];

/** Ширина и режим «док» живут в состоянии и переживают перезапуск. */
function syncPrefs() {
  const saved = readState();
  const width = Number(saved.chatWidth);
  ctx.chatWidth = Number.isFinite(width)
    ? Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)))
    : CHAT_W;
  ctx.chatDock = saved.chatDock !== false;
  ctx.chatCustomUi = true;
}

function setWidth(value, options = {}) {
  const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(Number(value) || CHAT_W)));
  // Пользователь выбрал ширину руками — до следующего открытия панели её не
  // трогаем, даже когда внутри страницы открывается другая переписка.
  manualWidth = true;
  cancelFit();
  if (width === ctx.chatWidth) return width;
  ctx.chatWidth = width;
  // Live-ресайз во время драга не пишем на диск каждый кадр — только в конце.
  if (!options.live) writeState({ chatWidth: width });
  layoutSoon();
  pushState();
  return width;
}

let widthDrag = null;

function clampChatWidthValue(value) {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(Number(value) || CHAT_W)));
}

function stopWidthDrag(persist = true) {
  if (!widthDrag) return;
  clearInterval(widthDrag.timer);
  const lastWidth = widthDrag.lastWidth;
  widthDrag = null;
  if (persist && Number.isFinite(lastWidth)) {
    try {
      writeState({ chatWidth: lastWidth });
    } catch {
      /* prefs недоступны */
    }
  }
}

/**
 * Драг ручки мини-чата ведёт main-процесс: курсор над соседними
 * WebContentsView не попадает в главный рендерер, поэтому поллим позицию
 * курсора сами и не теряем движение за пределами полоски ручки.
 */
function beginWidthDrag(payload = {}) {
  if (widthDrag) return true;
  let point;
  try {
    point = screen.getCursorScreenPoint();
  } catch {
    return false;
  }
  if (!point) return false;
  widthDrag = {
    startX: Number(point.x) || 0,
    startWidth: clampChatWidthValue(payload.startWidth || ctx.chatWidth),
    lastWidth: ctx.chatWidth,
    lastMoveAt: Date.now(),
    startedAt: Date.now(),
    timer: null,
  };
  widthDrag.timer = setInterval(() => {
    if (!widthDrag) return;
    if (!ctx.win || ctx.win.isDestroyed() || !ctx.chatOpen || ctx.chatFull) {
      stopWidthDrag(true);
      return;
    }
    let cursor;
    try {
      cursor = screen.getCursorScreenPoint();
    } catch {
      stopWidthDrag(true);
      return;
    }
    const now = Date.now();
    const width = clampChatWidthValue(
      widthDrag.startWidth + ((Number(cursor.x) || 0) - widthDrag.startX),
    );
    if (width !== widthDrag.lastWidth) {
      widthDrag.lastWidth = width;
      widthDrag.lastMoveAt = now;
      setWidth(width, { live: true });
      return;
    }
    // pointerup над чужой вьюхой сюда не придёт: отпускание без движения — стоп.
    if (now - widthDrag.lastMoveAt > 1500 || now - widthDrag.startedAt > 30000) stopWidthDrag(true);
  }, 33);
  return true;
}

function endWidthDrag(payload = {}) {
  const finalWidth = clampChatWidthValue(payload.width || widthDrag?.lastWidth || ctx.chatWidth);
  const wasDragging = Boolean(widthDrag);
  stopWidthDrag(false);
  if (finalWidth === ctx.chatWidth) {
    // Поллинг уже применил ширину без записи — фиксируем её на диск.
    try {
      writeState({ chatWidth: finalWidth });
    } catch {
      /* prefs недоступны */
    }
  } else {
    setWidth(finalWidth);
  }
  return wasDragging;
}

/**
 * Сколько ширины просит страница сообщений. Панель — тот же сайт, и его
 * список переписок с диалогом не всегда сжимаются до ширины панели: они
 * уезжают под горизонтальную прокрутку, поэтому аватарки и поле ввода
 * обрезаются. `scrollWidth` самой страницы этого не видит — прокрутка живёт
 * во внутреннем контейнере, поэтому ищем крупные горизонтальные скроллеры.
 */
const MEASURE_SCRIPT = `(() => {
  const view = window.innerWidth;
  const doc = document.documentElement;
  const body = document.body;
  let need = Math.max(
    view,
    doc ? doc.scrollWidth : 0,
    body ? body.scrollWidth : 0,
  );

  // Поле сообщения в сжатой колонке. Когда всё «помещается», но диалог
  // сдавлен до пары слов, прокрутки нет — расширяем по ширине поля.
  const COMFORT_FIELD = 360;
  let field = null;
  const fields = document.querySelectorAll(
    '[contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], textarea',
  );
  for (const item of fields) {
    const rect = item.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 12) continue;
    if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
    if (!field || rect.bottom > field.bottom) field = rect;
  }
  if (field && field.width < COMFORT_FIELD) {
    need = Math.max(need, field.left + COMFORT_FIELD);
  }

  // Двухколоночный веб-чат TikTok (/messages): ниже ~768px правая колонка треда
  // скрывается или сжимается до нуля. Если видны список и область диалога справа,
  // сразу запрашиваем комфортную ширину выше брейкпоинта.
  const convList = document.querySelector(
    '[data-e2e="dm-new-conversation-list"], [class*="DivConversationList" i], [class*="ConversationList" i], [class*="SessionList" i]',
  );
  const chatPane = document.querySelector(
    '[data-e2e="dm-new-message-list"], [class*="DivChatMain" i], [class*="DivMessageContainer" i], [class*="DivChatBox" i]',
  );
  if (convList && chatPane && convList !== chatPane && !convList.contains(chatPane)) {
    const lr = convList.getBoundingClientRect();
    const mr = chatPane.getBoundingClientRect();
    if (lr.width >= 180 && lr.height >= 200 && mr.left >= 180) {
      need = Math.max(need, Math.ceil(lr.right) + 440, 840);
    }
  }

  for (const box of document.querySelectorAll('div, main, section, aside, ul')) {
    if (box.clientWidth < 160 || box.clientHeight < 300) continue;
    if (box.scrollWidth <= box.clientWidth + 4) continue;
    const axis = getComputedStyle(box).overflowX;
    // Только настоящие скроллеры: у скрытых обрезок содержимое может быть
    // шире по своим причинам, и панель бы росла зря.
    if (axis !== 'auto' && axis !== 'scroll') continue;
    const rect = box.getBoundingClientRect();
    need = Math.max(need, rect.left + box.scrollWidth);
  }

  // Кнопки и поля, обрезанные правым краем панели. У страницы сообщений
  // раскладка может не помещаться и без прокрутки: тогда ни scrollWidth,
  // ни скроллеры об этом не сообщают, а кнопка отправки остаётся за краем.
  // Смотрим только элементы у самого края, а не скрытые меню далеко за кадром.
  for (const item of document.querySelectorAll(
    'button, input, textarea, [role="button"], [role="textbox"], [contenteditable="true"]',
  )) {
    if (item.closest('[aria-hidden="true"]')) continue;
    const rect = item.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 12) continue;
    if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
    if (rect.right <= view + 1) continue;
    if (rect.left > view + 320) continue;
    need = Math.max(need, Math.ceil(rect.right) + 4);
  }

  // Ноль — страница помещается, ширину трогать не нужно.
  return need > view ? Math.ceil(need) : 0;
})()`;

/**
 * Страница сообщений пересобирает раскладку по событию resize окна. Панель —
 * отдельный WebContentsView: её ширина меняется без участия окна, и раскладка
 * иногда остаётся от прежнего размера — список переписок и диалог уезжают под
 * горизонтальную прокрутку, пока пользователь не подёргает край окна. Повторяем
 * это событие изнутри страницы: для сайта это тот же путь, что и ручной resize.
 */
const RELAYOUT_SCRIPT = `(() => {
  window.dispatchEvent(new Event('resize'));
  if (window.visualViewport) {
    try {
      window.visualViewport.dispatchEvent(new Event('resize'));
    } catch {
      /* старый движок без visualViewport */
    }
  }
  return window.innerWidth;
})()`;

// Событие шлём пачкой: layout зовут несколько раз подряд (окно, панель, ручка).
const RELAYOUT_DELAY = 120;
const relayoutTimers = new WeakMap();

function relayoutNow(view) {
  const wc = view && view.webContents;
  if (!wc || wc.isDestroyed() || !ctx.chatOpen) return;
  evalInPage(wc, [RELAYOUT_SCRIPT]);
}

function relayout(view) {
  if (!view || !ctx.chatOpen || relayoutTimers.has(view)) return;
  const timer = setTimeout(() => {
    relayoutTimers.delete(view);
    relayoutNow(view);
  }, RELAYOUT_DELAY);
  relayoutTimers.set(view, timer);
}

// app-context зовёт это после смены границ панели: размер изменился, а страница
// об этом может не узнать, если окно не трогали.
ctx.chatRelayout = relayout;

// Поколение отменяет отложенный замер, если панель закрыли или потянули за
// полоску: ручная ширина важнее автоматической.
let fitGeneration = 0;
let fitTimers = [];
// Ширину выставили мышью: автоподбор молчит, пока панель не откроют заново.
let manualWidth = false;
// Компактная ширина кастомного чата до переключения в широкий веб-чат.
let savedCustomWidth = null;
// Последнее расширение автоподбором: если после него страница просит столько же
// сверх новой ширины, элемент едет вместе с краем (скрытое меню у правой
// границы), и расти дальше бессмысленно — только отнимаем место у ленты.
let lastGrowth = null;

function cancelFit() {
  fitGeneration += 1;
  for (const timer of fitTimers) clearTimeout(timer);
  fitTimers = [];
}

function measureFrame(frame) {
  try {
    return frame
      .executeJavaScript(MEASURE_SCRIPT, false)
      .then((value) => (Number.isFinite(value) ? Math.round(value) : 0))
      .catch(() => 0);
  } catch {
    return Promise.resolve(0);
  }
}

async function measureNeed(wc) {
  let maxNeed = await wc
    .executeJavaScript(MEASURE_SCRIPT, false)
    .then((value) => (Number.isFinite(value) ? Math.round(value) : 0))
    .catch(() => 0);

  let frames = [];
  try {
    frames = wc.mainFrame.framesInSubtree || [];
  } catch {
    frames = [];
  }
  const subframes = frames.filter((frame) => {
    if (!frame || frame === wc.mainFrame) return false;
    const url = frame.url || '';
    return url.startsWith('about:') || isTikTokUrl(url);
  });
  if (subframes.length) {
    const extra = await Promise.all(subframes.map(measureFrame));
    for (const value of extra) {
      if (value > maxNeed) maxNeed = value;
    }
  }
  return maxNeed;
}

/**
 * Подогнать панель под страницу сообщений: расширяемся до тех пор, пока
 * диалог влезает, но не больше MAX_WIDTH и не в ущерб ленте (в доке). Панель
 * только растёт — вручную выставленную широкую ширину замер не откатывает.
 */
function scheduleFit(view, { immediate = true } = {}) {
  cancelFit();
  if (manualWidth || ctx.chatCustomUi !== false) return;
  if (!view || view.webContents.isDestroyed()) return;
  const wc = view.webContents;
  const generation = fitGeneration;

  const run = async () => {
    if (generation !== fitGeneration || wc.isDestroyed() || !ctx.chatOpen) return;
    // Сначала просим страницу пересобрать раскладку под текущую ширину: иначе
    // замер увидит старую, слишком широкую раскладку и раздует панель зря.
    relayoutNow(view);
    await new Promise((resolve) => setTimeout(resolve, RELAYOUT_DELAY));
    if (generation !== fitGeneration || wc.isDestroyed() || !ctx.chatOpen) return;
    const need = await measureNeed(wc);
    if (!need || generation !== fitGeneration || wc.isDestroyed() || !ctx.chatOpen) return;

    const prev = lastGrowth && lastGrowth.generation === generation ? lastGrowth : null;
    if (prev && ctx.chatWidth === prev.to && need - prev.need >= prev.to - prev.from - 4) {
      // Расширение не помогло: возвращаем ширину до погони и больше не меряем.
      logger.debug('chat', 'scheduleFit rollback', { from: prev.from, to: prev.to, need });
      lastGrowth = null;
      cancelFit();
      ctx.chatWidth = prev.from;
      layoutSoon();
      pushState();
      return;
    }

    const limit = Math.min(MAX_WIDTH, chatWidthLimit());
    const next = Math.min(limit, need + FIT_MARGIN);
    if (next <= ctx.chatWidth) return;

    logger.debug('chat', 'scheduleFit resize', { from: ctx.chatWidth, to: next, need, limit });
    lastGrowth = { generation, from: ctx.chatWidth, to: next, need };
    ctx.chatWidth = next;
    layoutSoon();
    pushState();
  };

  fitTimers = FIT_DELAYS.map((delay) => setTimeout(run, delay));
  if (immediate) run();
}

function toggleDock() {
  ctx.chatDock = !ctx.chatDock;
  writeState({ chatDock: ctx.chatDock });
  layoutSoon();
  pushState();
  chatBridge.notifyAuxChanged();
  if (ctx.chatOpen && ctx.chatCustomUi === false) scheduleFit(ctx.chatView);
  toast(ctx.chatDock ? 'Чат поджимает ленту' : 'Чат поверх ленты');
}

function setCustomUi(_enabled) {
  const next = true;
  if (ctx.chatCustomUi === next) return;
  ctx.chatCustomUi = next;
  writeState({ chatCustomUi: next });
  logger.info('chat', 'setCustomUi', { customUi: next });
  if (ctx.chatOpen) {
    if (next) {
      cancelFit();
      if (!manualWidth && savedCustomWidth !== null && ctx.chatWidth > savedCustomWidth) {
        ctx.chatWidth = savedCustomWidth;
      }
      savedCustomWidth = null;
      chatUi.ensureView();
      if (ctx.chatView && !ctx.chatView.webContents.isDestroyed()) {
        chatBridge.apply(ctx.chatView.webContents);
        chatBridge.startPolling();
      }
      layout();
      chatUi.pushSnapshot(chatBridge.getSnapshot());
    } else {
      if (!manualWidth && ctx.chatWidth < 760) {
        savedCustomWidth = ctx.chatWidth;
      }
      chatBridge.stopPolling();
      chatUi.detach();
      // На реальном TikTok /messages при ширине < 768px правая колонка диалога
      // схлопывается/прячется; сразу даём комфортную ширину до снятия эмуляции 1040px,
      // чтобы веб-чат не проваливался через узкий мобильный брейкпоинт.
      const chatUrl =
        ctx.chatView && !ctx.chatView.webContents.isDestroyed()
          ? ctx.chatView.webContents.getURL() || ''
          : '';
      if (!manualWidth && isTikTokUrl(chatUrl)) {
        const limit = Math.min(MAX_WIDTH, chatWidthLimit());
        const targetW = Math.min(limit, 880);
        if (targetW > ctx.chatWidth) ctx.chatWidth = targetW;
      }
      // Сначала синхронно снимаем эмуляцию viewport (1040px) и применяем реальные
      // границы, и только потом запускаем замер и перестройку раскладки веб-чата.
      layout();
      relayoutNow(ctx.chatView);
      scheduleFit(ctx.chatView, { immediate: false });
      if (ctx.chatView && !ctx.chatView.webContents.isDestroyed()) {
        scheduleDomDiagnostic(ctx.chatView, 'chat');
      }
    }
  } else {
    layoutSoon();
  }
  pushState();
  chatBridge.notifyAuxChanged();
  if (ctx.chatOpen) {
    try {
      const focusWc = next ? ctx.customChatView?.webContents : ctx.chatView?.webContents;
      if (focusWc && !focusWc.isDestroyed()) focusWc.focus();
    } catch {
      /* view ещё не готов */
    }
  }
  toast(next ? 'Кастомный интерфейс чата включён' : 'Включён стандартный веб-чат TikTok');
}

function toggleCustomUi() {
  setCustomUi(ctx.chatCustomUi === false);
}

/** Файлы, брошенные на панель чата: отправляем как фото по одному. */
async function sendFiles(paths) {
  if (!ctx.chatOpen) {
    toast('Откройте чат, чтобы отправить файл');
    return;
  }
  const list = Array.isArray(paths) ? paths.filter((item) => typeof item === 'string') : [];
  if (!list.length) return;

  const stickers = require('./stickers');
  for (const file of list) {
    await stickers.sendFile(file);
  }
}

function chatAddress() {
  // Тесты подменяют адрес локальной страницей, чтобы не ходить в сеть.
  return process.env.OCTO_CHAT_URL || DEFAULT_CHAT_URL;
}

function isMessagesUrl(rawUrl) {
  if (!isTikTokUrl(rawUrl)) return false;
  try {
    return MESSAGES_PATH.test(new URL(rawUrl).pathname);
  } catch {
    return false;
  }
}

function isLocalE2EUrl(parsed) {
  if (process.env.OCTO_E2E !== '1' || !parsed) return false;
  const host = String(parsed.hostname || '').toLowerCase();
  return (
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    (host === '127.0.0.1' || host === 'localhost')
  );
}

function isBusinessSuiteUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (isLocalE2EUrl(parsed)) {
      return BUSINESS_CHAT_PATH.test(parsed.pathname);
    }
    if (!isTikTokUrl(rawUrl)) return false;
    return (
      BUSINESS_CHAT_PATH.test(parsed.pathname) ||
      (BUSINESS_HOST.test(parsed.hostname) && BUSINESS_SUB_CHAT_PATH.test(parsed.pathname))
    );
  } catch {
    return false;
  }
}

function isMessagesSubframeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (isLocalE2EUrl(parsed)) {
      return MESSAGES_PATH.test(parsed.pathname);
    }
    if (!isTikTokUrl(rawUrl)) return false;
    return MESSAGES_PATH.test(parsed.pathname);
  } catch {
    return false;
  }
}

const subframeWatchState = new WeakMap();

const SUBFRAME_HEALTH_SCRIPT = `(() => {
  const root = document.getElementById('app') || document.getElementById('root') || document.body;
  const rootChildren = root ? root.children.length : 0;
  const bodyLen = document.body ? document.body.innerHTML.length : 0;
  const textLen = document.body ? (document.body.innerText || '').trim().length : 0;
  const scripts = document.scripts ? document.scripts.length : 0;
  const hasChatDom = Boolean(
    document.querySelector(
      '[data-e2e="dm-new-conversation-list"], [data-e2e="chat-list-item"], [data-e2e="dm-new-message-list"], [class*="ConversationList" i], [class*="SessionList" i], [class*="DivChatMain" i], [class*="IMProvider" i]',
    ),
  );
  const hasLoginOrCaptcha = Boolean(
    document.querySelector(
      '#captcha_container, [class*="captcha" i], [data-e2e="login-button"], [data-e2e="top-login-button"]',
    ) || /^\\/(?:login|signup|passport|auth)/i.test(location.pathname || ''),
  );
  return {
    readyState: document.readyState,
    scripts,
    bodyLen,
    textLen,
    rootChildren,
    hasChatDom,
    hasLoginOrCaptcha,
  };
})()`;

const RELOAD_IFRAME_ATTR_SCRIPT = `(() => {
  const iframes = Array.from(document.querySelectorAll('iframe'));
  const target = iframes.find((f) => /\\/messages(?:[/?#]|$)/i.test(f.getAttribute('src') || ''));
  if (!target) return false;
  const src = target.getAttribute('src') || '';
  if (!src) return false;
  target.setAttribute('src', 'about:blank');
  setTimeout(() => {
    if (target.isConnected) target.setAttribute('src', src);
  }, 40);
  return true;
})()`;

function resetSubframeWatch(wc) {
  if (!wc) return;
  const st = subframeWatchState.get(wc);
  if (st?.timer) clearTimeout(st.timer);
  subframeWatchState.delete(wc);
}

function watchBusinessSubframe(wc, frame, scope = 'chat') {
  if (!wc || wc.isDestroyed() || !frame || frame.isDestroyed?.() || frame === wc.mainFrame) return;
  const mainUrl = wc.getURL();
  const frameUrl = frame.url || '';
  if (!isBusinessSuiteUrl(mainUrl) || !isMessagesSubframeUrl(frameUrl)) return;

  let st = subframeWatchState.get(wc);
  if (!st) {
    st = { timer: null, attempts: 0, fullReloadDone: false };
    subframeWatchState.set(wc, st);
  }
  if (st.timer) {
    clearTimeout(st.timer);
    st.timer = null;
  }

  const delay = process.env.OCTO_E2E === '1' ? 450 : 650;
  st.timer = setTimeout(async () => {
    if (!wc || wc.isDestroyed()) {
      resetSubframeWatch(wc);
      return;
    }
    st.timer = null;
    if (frame.isDestroyed?.()) return;

    let health = null;
    try {
      health = await frame.executeJavaScript(SUBFRAME_HEALTH_SCRIPT, false);
    } catch {
      health = null;
    }

    if (!wc || wc.isDestroyed()) return;

    logger.info(scope, 'business subframe health', {
      ...(health && typeof health === 'object' ? health : { evalFailed: true }),
      attempt: st.attempts,
      frame: logger.sanitizeUrl(frameUrl),
    });

    const isDead =
      !health ||
      (!health.hasChatDom &&
        !health.hasLoginOrCaptcha &&
        (health.bodyLen < 400 || (health.rootChildren === 0 && health.textLen === 0)));

    if (!isDead) {
      st.attempts = 0;
      if (scope === 'chat') chatBridge.apply(wc);
      return;
    }

    if (st.attempts < 1) {
      st.attempts += 1;
      logger.warn(scope, 'reloading blank business chat subframe', {
        attempt: st.attempts,
        ...(health && typeof health === 'object' ? health : {}),
      });
      let reloaded = false;
      if (!frame.isDestroyed?.()) {
        try {
          await frame.executeJavaScript('window.location.reload()', false);
          reloaded = true;
        } catch {
          reloaded = false;
        }
      }
      if (!reloaded && !wc.isDestroyed()) {
        await wc.mainFrame?.executeJavaScript(RELOAD_IFRAME_ATTR_SCRIPT, false).catch(() => false);
      }
      return;
    }

    if (!st.fullReloadDone && !wc.isDestroyed()) {
      st.fullReloadDone = true;
      logger.warn(scope, 'reloading business suite after blank subframe retries');
      wc.reloadIgnoringCache();
    }
  }, delay);
  if (typeof st.timer.unref === 'function') st.timer.unref();
}

function isChatPanelUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (isLocalE2EUrl(parsed)) {
      return MESSAGES_PATH.test(parsed.pathname) || BUSINESS_CHAT_PATH.test(parsed.pathname);
    }
    if (!isTikTokUrl(rawUrl)) return false;
    if (
      MESSAGES_PATH.test(parsed.pathname) ||
      BUSINESS_CHAT_PATH.test(parsed.pathname) ||
      STUDIO_CHAT_PATH.test(parsed.pathname)
    ) {
      return true;
    }
    return BUSINESS_HOST.test(parsed.hostname) && BUSINESS_SUB_CHAT_PATH.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isMainFrameEvent(event, isMainFrame) {
  return typeof event?.isMainFrame === 'boolean' ? event.isMainFrame : isMainFrame !== false;
}

// Двойной клик или боковое меню уводят на полноценную страницу сообщений:
// переходы на этот путь не перехватываем, а при переходе из полного /messages
// к пересланному видео или профилю запоминаем режим, чтобы возврат назад не
// выкидывал пользователя на главную и не открывал внутреннюю панель.
let pendingFull = null;
let fullMessagesMode = false;

const FULL_MESSAGES_DRILLDOWN_PATH =
  /^\/(?:@[^/]+(?:\/(?:video|photo)\/[^/]+)?\/?$|video\/|photo\/|t\/|v\/|embed\/|music\/|tag\/|discover\/|login|passport|verify)/i;

function isFullMessagesDrilldownUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  if (isChatPanelUrl(rawUrl)) return true;
  if (!isTikTokUrl(rawUrl)) return false;
  try {
    return FULL_MESSAGES_DRILLDOWN_PATH.test(new URL(rawUrl).pathname);
  } catch {
    return false;
  }
}

function fullNavigationAllowed(url) {
  if (!pendingFull || Date.now() > pendingFull.until) return false;
  if (isChatPanelUrl(url)) return true;
  try {
    return new URL(url).pathname === pendingFull.path;
  } catch {
    return false;
  }
}

/**
 * Отслеживает переходы основного окна, чтобы сохранять режим нативного /messages
 * при просмотре пересланных роликов/профилей и сбрасывать его при уходе в ленту.
 */
function noteMainNavigation(url, fromUrl) {
  if (isChatPanelUrl(url)) {
    fullMessagesMode = true;
    return;
  }
  if (isChatPanelUrl(fromUrl)) {
    if (isFullMessagesDrilldownUrl(url)) {
      fullMessagesMode = true;
      logger.debug('chat', 'fullMessagesMode preserved for drilldown', {
        url: logger.sanitizeUrl(url),
      });
    } else {
      fullMessagesMode = false;
      pendingFull = null;
    }
    return;
  }
  if (fullMessagesMode && !isFullMessagesDrilldownUrl(url)) {
    logger.debug('chat', 'fullMessagesMode cleared on main section navigation', {
      url: logger.sanitizeUrl(url),
    });
    fullMessagesMode = false;
    pendingFull = null;
  }
}

/**
 * Переход основной страницы на /messages. Возвращает true, если переход нужно
 * отменить: панель уже открыта. Сработает, даже если клик по ссылке успел
 * проскочить мимо нашего перехватчика в странице.
 *
 * `fromUrl` — страница, с которой уходим. Если она уже была страницей сообщений
 * (или Business Suite), это внутренний переход, его не трогаем.
 */
function interceptNavigation(url, fromUrl) {
  if (!isMessagesUrl(url)) return false;
  if (isChatPanelUrl(fromUrl)) {
    fullMessagesMode = true;
    return false;
  }
  if (ctx.htmlFullscreen || ctx.pipActive) {
    logger.debug('chat', 'interceptNavigation skipped (fullscreen/pip)', {
      url: logger.sanitizeUrl(url),
    });
    return false;
  }
  if (fullNavigationAllowed(url)) {
    fullMessagesMode = true;
    logger.debug('chat', 'interceptNavigation skipped (full allowed)', {
      url: logger.sanitizeUrl(url),
      from: logger.sanitizeUrl(fromUrl),
    });
    return false;
  }
  logger.info('chat', 'interceptNavigation -> open panel', {
    url: logger.sanitizeUrl(url),
    from: logger.sanitizeUrl(fromUrl),
  });
  open(url);
  return true;
}

function addressFor(rawUrl) {
  if (process.env.OCTO_CHAT_URL) return process.env.OCTO_CHAT_URL;
  return isMessagesUrl(rawUrl) ? rawUrl : chatAddress();
}

/**
 * Скрипт в странице перехватывает клик по ссылке «Сообщения» до роутера
 * сайта. Иначе React успевает сменить маршрут, и страница сообщений уже
 * занимает всё окно. detail > 1 — это второй клик двойного нажатия.
 */
function linkScript() {
  return `(() => {
  if (window.__octoChatLinks) return 0;
  // На самой странице сообщений и в Business Suite перехватывать нечего.
  if (
    /^\\/(?:messages|inbox|business-suite|tiktokstudio|creator-center|web[-_]?dm)(?:\\/|$)/i.test(
      location.pathname,
    ) ||
    /(^|\\.)business\\.tiktok\\.com$/i.test(location.hostname)
  ) {
    return 0;
  }
  const TOKEN = ${JSON.stringify(signalToken)};
  const onPage = () =>
    /^\\/(?:messages|inbox|business-suite|tiktokstudio|creator-center|web[-_]?dm)(?:\\/|$)/i.test(
      location.pathname,
    ) || /(^|\\.)business\\.tiktok\\.com$/i.test(location.hostname);
  const isMessages = (raw) => {
    try {
      const url = new URL(raw);
      return (
        /(^|\\.)tiktok\\.com$/i.test(url.hostname) &&
        /^\\/(?:messages|inbox|web[-_]?dm)(?:\\/|$)/i.test(url.pathname)
      );
    } catch {
      return false;
    }
  };
  const NAV_CONTAINER =
    'header, [role="banner"], nav, [role="navigation"], [id*="nav" i], [id*="header" i], [class*="SideNav" i], [class*="NavBar" i], [class*="TopNav" i], [class*="Header" i], aside';
  const IGNORE_SELECTOR =
    '[data-e2e="chat-list-item"], [data-e2e="message-input-area"], [class*="DivChatMain" i], [class*="ConversationList" i], [class*="SessionList" i]';
  const extractProfileUser = (msgBtn) => {
    try {
      const m = /^\\/@([A-Za-z0-9._-]{1,64})(?:\\/|$)/.exec(location.pathname || '');
      const handle = m ? m[1] : '';
      let uid = '';
      let secUid = '';
      let nickname = '';
      let avatarUrl = '';
      if (handle) {
        const lower = handle.toLowerCase();
        for (const id of ['__UNIVERSAL_DATA_FOR_REHYDRATION__', 'SIGI_STATE']) {
          const el = document.getElementById(id);
          if (!el || !el.textContent) continue;
          let parsed = null;
          try {
            parsed = JSON.parse(el.textContent);
          } catch {
            continue;
          }
          const scope = parsed?.__DEFAULT_SCOPE__;
          const appUser = scope?.['webapp.app-context']?.user;
          const selfUid = String(appUser?.uid || appUser?.id || '').trim();
          const cand =
            scope?.['webapp.user-detail']?.userInfo?.user ||
            parsed?.UserModule?.users?.[handle] ||
            parsed?.UserModule?.users?.[lower] ||
            null;
          if (!cand || typeof cand !== 'object') continue;
          const candHandle = String(cand.uniqueId || cand.unique_id || '').trim();
          if (!candHandle || candHandle.toLowerCase() !== lower) continue;
          const candUid = String(cand.id || cand.uid || cand.userId || '').trim();
          if (/^\\d{5,24}$/.test(candUid) && (!selfUid || candUid !== selfUid)) uid = candUid;
          const candSec = String(cand.secUid || cand.sec_uid || '').trim();
          if (/^[A-Za-z0-9_-]{8,256}$/.test(candSec)) secUid = candSec;
          nickname = String(cand.nickname || cand.nickName || '').trim().slice(0, 120);
          const ava = String(cand.avatarThumb || cand.avatarMedium || '').trim();
          if (/^https:\\/\\//i.test(ava)) avatarUrl = ava.slice(0, 512);
          break;
        }
      }
      if (!nickname) {
        const nickEl = document.querySelector('[data-e2e="user-subtitle"], [data-e2e="user-title"]');
        const t = (nickEl?.textContent || '').trim();
        if (t && t.toLowerCase() !== handle.toLowerCase()) nickname = t.slice(0, 120);
      }
      const attrUid = String(
        msgBtn?.getAttribute('data-uid') ||
          msgBtn?.getAttribute('data-user-id') ||
          msgBtn?.getAttribute('data-peer-uid') ||
          '',
      ).trim();
      if (!uid && /^\\d{5,24}$/.test(attrUid)) uid = attrUid;
      if (!handle && !uid) return null;
      return { handle, uid, secUid, nickname, avatarUrl };
    } catch {
      return null;
    }
  };
  const chatTargetOf = (target) => {
    if (!(target instanceof Element)) return null;
    if (target.closest(IGNORE_SELECTOR)) return null;
    const msgBtn = target.closest('[data-e2e="message-button"]');
    if (msgBtn) {
      const a2 = msgBtn.closest('a[href]');
      const h2 = a2 ? a2.href : '';
      const targetUser = extractProfileUser(msgBtn);
      if (isMessages(h2)) return { href: h2, targetUser };
      if (targetUser?.uid) {
        const qs = new URLSearchParams();
        qs.set('u', targetUser.uid);
        if (targetUser.secUid) qs.set('sec_uid', targetUser.secUid);
        return { href: 'https://www.tiktok.com/messages?' + qs.toString(), targetUser };
      }
      return { href: 'https://www.tiktok.com/messages', targetUser };
    }
    const href = hrefOf(target);
    return href ? { href, targetUser: null } : null;
  };
  const hrefOf = (target) => {
    if (!(target instanceof Element)) return null;
    if (target.closest(IGNORE_SELECTOR)) return null;
    let anchor = target.closest('a[href]');
    let href = anchor ? anchor.href : '';
    if (!isMessages(href)) {
      const explicitNav = target.closest(
        '#octo-messages, [data-e2e="nav-messages"], [data-e2e="nav-inbox"], [data-e2e*="nav"][data-e2e*="message" i], [data-e2e*="nav"][data-e2e*="inbox" i]',
      );
      if (explicitNav) {
        anchor = explicitNav.closest('a[href]');
        href = anchor ? anchor.href : '';
      } else {
        // Business Suite рисует разделы не ссылками: ищем пункт навигации по data-e2e.
        const item = target.closest('[data-e2e*="message" i], [data-e2e*="inbox" i]');
        const navItem = item && item.closest(NAV_CONTAINER) ? item : null;
        anchor = navItem ? navItem.closest('a[href]') : null;
        href = anchor ? anchor.href : '';
        if (!href && !navItem) {
          // Запасной путь для пункта меню без ссылки и e2e: подпись «Сообщения».
          const item2 = target.closest('a, button, [role="button"], [role="link"], [data-e2e]');
          if (!item2 || item2.matches('[data-e2e="message-button"]')) return null;
          if (!item2.closest(NAV_CONTAINER)) return null;
          const text = (item2.innerText || '').trim().toLowerCase();
          const aria = (
            item2.getAttribute('aria-label') ||
            item2.getAttribute('title') ||
            ''
          ).toLowerCase();
          const byText = /^(сообщения|messages|inbox|direct messages)(?=$|[^\\p{L}\\p{N}_])/iu.test(
            text,
          );
          const byAria = /(messages|сообщен|inbox|direct)/.test(aria);
          if (!byText && !byAria) return null;
        }
      }
      if (!isMessages(href)) href = 'https://www.tiktok.com/messages';
    }
    return href;
  };
  let pending = null;
  // Сайт может открыть своё окно сообщений раньше click — на pointerdown или
  // mousedown. Перехватываем и эти фазы, иначе поверх панели появляется его
  // собственный чат. preventDefault здесь не нужен: click должен состояться.
  const onPress = (event) => {
    if (
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if (onPage() || !chatTargetOf(event.target)) return;
    event.stopPropagation();
    event.stopImmediatePropagation();
  };
  const onClick = (event) => {
    if (
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if (onPage()) return;
    const hit = chatTargetOf(event.target);
    if (!hit) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const signal = (full) => {
      try {
        console.log(
          '${SIGNAL_PREFIX} ' +
            TOKEN +
            ' ' +
            JSON.stringify({ url: hit.href, full, targetUser: hit.targetUser || null }),
        );
      } catch {
        /* консоль могла быть подменена страницей */
      }
    };

    clearTimeout(pending);
    if (event.detail > 1) {
      // Второй клик: всё равно мини-панель Octo-чата, без отдельного окна.
      signal(false);
      pending = null;
      return;
    }

    // Панель перекроет саму ссылку, поэтому даём второму клику двойного
    // нажатия дойти до страницы, и только потом открываем панель.
    pending = setTimeout(() => {
      pending = null;
      signal(false);
    }, 280);
  };
  document.addEventListener('click', onClick, true);
  window.addEventListener('pointerdown', onPress, true);
  window.addEventListener('pointerup', onPress, true);
  window.addEventListener('mousedown', onPress, true);
  window.addEventListener('mouseup', onPress, true);
  window.addEventListener('click', onClick, true);
  window.__octoChatLinks = {
    stop() {
      clearTimeout(pending);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('pointerup', onPress, true);
      window.removeEventListener('mousedown', onPress, true);
      window.removeEventListener('mouseup', onPress, true);
      window.removeEventListener('click', onClick, true);
      delete window.__octoChatLinks;
    },
  };
  return 1;
})()`;
}

function injectLinks(wc, script) {
  if (!wc || wc.isDestroyed()) return;
  const run = (frame) => {
    try {
      frame.executeJavaScript(script, false).catch(() => {});
    } catch {
      /* фрейм уже ушёл */
    }
  };

  run(wc.mainFrame);

  let frames = [];
  try {
    frames = wc.mainFrame.framesInSubtree || [];
  } catch {
    frames = [];
  }
  for (const frame of frames) {
    if (!frame || frame === wc.mainFrame) continue;
    const url = frame.url || '';
    // В чужие фреймы (капча, платёжные виджеты) не лезем.
    if (!url.startsWith('about:') && !isTikTokUrl(url)) continue;
    run(frame);
  }
}

/** Слушаем страницу сайта, из которой открывают «Сообщения». */
function attach(wc) {
  if (!wc || wc.isDestroyed() || attached.has(wc)) return;
  attached.add(wc);

  wc.on('console-message', (event) => {
    const message = event && event.message;
    if (typeof message !== 'string') return;
    const prefix = `${SIGNAL_PREFIX} ${signalToken} `;
    if (!message.startsWith(prefix)) return;

    let payload;
    try {
      payload = JSON.parse(message.slice(prefix.length));
    } catch {
      return;
    }
    if (!payload || !isMessagesUrl(payload.url)) return;

    logger.info('chat', 'console signal received', {
      full: Boolean(payload.full),
      url: logger.sanitizeUrl(payload.url),
    });
    // Ссылки/кнопки со страницы (в т.ч. двойной клик) — всегда мини-панель
    // Octo-чата сбоку, а не отдельное окно и не встроенная страница TikTok.
    const hintUser =
      payload.targetUser && typeof payload.targetUser === 'object' ? payload.targetUser : null;
    open(payload.url, hintUser ? { targetUser: hintUser } : {});
    if (hintUser && hintUser.handle && !hintUser.uid) {
      resolveProfileTargetFromPage(wc, hintUser)
        .then((resolved) => {
          if (resolved?.uid) chatBridge.startNewChat(resolved).catch(() => {});
        })
        .catch(() => {});
    }
  });

  const inject = () => injectLinks(wc, linkScript());
  wc.on('dom-ready', inject);
  wc.on('did-frame-finish-load', inject);
  inject();
}

/**
 * Панель чата — часть приложения, а не отдельный браузер: применяем к ней тот
 * же косметический слой (тёмная тема, Inter, скроллбары, скрытие промо), что и
 * к ленте, плюс собственные правила компактной раскладки.
 */
const panelCssKeys = new WeakMap();
const appliedChatStyleKeys = new WeakMap();
const chatStyleTimers = new WeakMap();

const PANEL_FRAME_SCRIPT = `(() => {
  const CSS = ${JSON.stringify(PANEL_CSS)};
  const ID = 'octo-chat-panel-css';
  try {
    const fe = window.frameElement;
    if (fe) {
      const pWin = fe.ownerDocument && fe.ownerDocument.defaultView;
      const fst = pWin ? pWin.getComputedStyle(fe) : getComputedStyle(fe);
      const fr = fe.getBoundingClientRect();
      if (
        (fst && (fst.display === 'none' || fst.visibility === 'hidden')) ||
        (fr.width < 20 && fr.height < 20 && /^about:/i.test(location.href))
      ) {
        return false;
      }
    }
  } catch {
    /* кросс-доменный iframe */
  }
  const root = document.head || document.documentElement;
  if (!root) return false;
  let style = document.querySelector('style#' + ID);
  if (!style) {
    style = document.createElement('style');
    style.id = ID;
    root.appendChild(style);
  }
  if (style.textContent !== CSS) style.textContent = CSS;
  return true;
})()`;

function injectPanelFrameStyles(wc) {
  if (!wc || wc.isDestroyed()) return;
  let frames = [];
  try {
    frames = wc.mainFrame.framesInSubtree || [];
  } catch {
    frames = [];
  }
  for (const frame of frames) {
    if (!frame || frame === wc.mainFrame) continue;
    const url = frame.url || '';
    if (!url.startsWith('about:') && !isTikTokUrl(url)) continue;
    try {
      frame.executeJavaScript(PANEL_FRAME_SCRIPT, false).catch(() => {});
    } catch {
      /* фрейм уже ушёл */
    }
  }
}

const domDiagTimers = new WeakMap();

const MESSAGES_DOM_DIAG_SCRIPT = `(() => {
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left) };
  };
  const safeSrc = (raw) => {
    if (!raw) return 'empty';
    if (/^(?:about|blob):/i.test(raw)) return raw.split(/[?#]/)[0].slice(0, 32);
    try {
      return new URL(raw, location.href).origin;
    } catch {
      return 'invalid';
    }
  };
  const listEl = document.querySelector(
    '[class*="DivConversationList" i], [class*="SessionList" i], [class*="ConversationList" i], [class*="ChatList" i], [class*="MessageList" i], [class*="InboxList" i], [data-octo-md3-chat-layout="sidebar"], [data-octo-md3-chat-layout="list"]',
  );
  const mainEl = document.querySelector(
    '[class*="DivChatMain" i], [class*="DivMessageContainer" i], [class*="DivChatBox" i], [class*="ChatDetail" i], [class*="MessageDetail" i], [class*="ConversationDetail" i], [class*="ChatArea" i], [data-octo-md3-chat-layout="main"]',
  );
  const dmListEl = document.querySelector('[data-e2e="dm-new-conversation-list"]');
  const dmMsgEl = document.querySelector('[data-e2e="dm-new-message-list"]');
  const dmComposerEl = document.querySelector(
    '[data-e2e="dm-new-chat-bottom"], [data-e2e="message-input-area"]',
  );
  const allFrames = Array.from(document.querySelectorAll('iframe'));
  const frames = allFrames.filter((f) => {
    const r = f.getBoundingClientRect();
    return r.width >= 40 || r.height >= 40;
  }).length;
  return {
    innerW: window.innerWidth,
    innerH: window.innerHeight,
    scrollW: document.documentElement ? document.documentElement.scrollWidth : 0,
    chatItems: document.querySelectorAll('[data-e2e="chat-list-item"]').length,
    listItems: document.querySelectorAll('[role="list"] [role="listitem"], [role="listbox"] [role="option"]').length,
    listRect: rect(listEl),
    listDisplay: listEl ? getComputedStyle(listEl).display : '',
    mainRect: rect(mainEl),
    dmListRect: rect(dmListEl),
    dmMsgRect: rect(dmMsgEl),
    dmComposerRect: rect(dmComposerEl),
    hostLayout: document.querySelectorAll('[data-octo-md3-chat-layout="host"], [data-octo-md3-chat-layout="host-flush"]').length,
    frameLayout: document.querySelectorAll('[data-octo-md3-chat-layout="frame"]').length,
    hiddenLayout: document.querySelectorAll('[data-octo-md3-chat-layout="hidden"]').length,
    hiddenSidenav: document.querySelectorAll('[data-octo-md3-surface="sidenav"], [data-octo-native-sidenav="1"]').length,
    visibleFrames: frames,
    frames: allFrames.slice(0, 8).map((f) => {
      const r = f.getBoundingClientRect();
      const st = getComputedStyle(f);
      return {
        src: safeSrc(f.getAttribute('src') || ''),
        w: Math.round(r.width),
        h: Math.round(r.height),
        vis: st.display !== 'none' && st.visibility !== 'hidden',
      };
    }),
    infra: {
      idb: typeof indexedDB !== 'undefined',
      sw: 'SharedWorker' in window,
      ws: 'WebSocket' in window,
      bc: 'BroadcastChannel' in window,
      sa: typeof document.hasStorageAccess === 'function',
    },
  };
})()`;

/** Безопасная сводка геометрии /messages без текста и личных данных. */
function scheduleDomDiagnostic(wc, scope = 'chat') {
  if (!wc || wc.isDestroyed()) return;
  const prev = domDiagTimers.get(wc);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    domDiagTimers.delete(wc);
    if (!wc || wc.isDestroyed()) return;
    const target = wc.mainFrame || wc;
    target
      .executeJavaScript(MESSAGES_DOM_DIAG_SCRIPT, false)
      .then((info) => {
        if (info) logger.info(scope, 'messages DOM summary', info);
      })
      .catch(() => {});
  }, 1500);
  if (typeof timer.unref === 'function') timer.unref();
  domDiagTimers.set(wc, timer);
}

function applyChatStylesNow(wc) {
  if (!wc || wc.isDestroyed()) return;
  if (isHeadlessChatEngine()) {
    // В кастомном UI веб-движок полностью перекрыт: не инжектим косметику,
    // MutationObserver MD3-скина и авто-тему, чтобы убрать фризы на 1+ сек.
    chatEnhancements.apply(wc);
    return;
  }
  const styleKey = `${wc.getURL() || ''}\0${cosmetics.cssCacheKey?.() || ''}`;
  if (appliedChatStyleKeys.get(wc) === styleKey) {
    injectPanelFrameStyles(wc);
    cosmetics.injectFrameStyles(wc).catch(() => {});
    chatEnhancements.apply(wc);
    return;
  }
  appliedChatStyleKeys.set(wc, styleKey);

  if (!panelCssKeys.has(wc)) {
    wc.insertCSS(PANEL_CSS, { cssOrigin: 'user' })
      .then((key) => {
        if (wc.isDestroyed()) {
          wc.removeInsertedCSS(key).catch(() => {});
          return;
        }
        panelCssKeys.set(wc, key);
      })
      .catch((err) => {
        logger.debug('chat', 'insertCSS failed', err?.message);
      });
  }
  injectPanelFrameStyles(wc);
  cosmetics.apply(wc);
  chatEnhancements.apply(wc);
  autoTheme.sync(wc).catch(() => {});
}

function applyChatStyles(wc) {
  if (!wc || wc.isDestroyed()) return;
  const prevTimer = chatStyleTimers.get(wc);
  if (prevTimer) clearTimeout(prevTimer);
  const timer = setTimeout(() => {
    chatStyleTimers.delete(wc);
    applyChatStylesNow(wc);
  }, 40);
  if (typeof timer.unref === 'function') timer.unref();
  chatStyleTimers.set(wc, timer);
}

function ensureView({ hidden = false } = {}) {
  if (ctx.chatView && !ctx.chatView.webContents.isDestroyed()) {
    try {
      if (ctx.win && !ctx.win.isDestroyed()) {
        if (hidden) ctx.chatView.setVisible(false);
        const children = ctx.win.contentView.children || [];
        if (!children.includes(ctx.chatView)) {
          ctx.win.contentView.addChildView(ctx.chatView);
        }
        if (hidden) ctx.chatView.setVisible(false);
      }
    } catch {
      /* окно закрывается */
    }
    return ctx.chatView;
  }
  if (!ctx.win || ctx.win.isDestroyed() || !ctx.view || ctx.view.webContents.isDestroyed()) {
    logger.warn('chat', 'ensureView skipped (missing win or view)');
    return null;
  }

  logger.info('chat', 'creating chat WebContentsView', { hidden });
  const main = ctx.view.webContents;
  const view = new WebContentsView({
    webPreferences: {
      session: main.session,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      // Переписка не должна замирать, пока лента в фокусе.
      backgroundThrottling: false,
      // Тот же безобидный preload региона, что и у основного view.
      preload: REGION_PRELOAD,
    },
  });

  if (hidden) {
    try {
      view.setVisible(false);
    } catch {
      /* ignore */
    }
  }
  ctx.chatView = view;
  ctx.win.contentView.addChildView(view);
  if (hidden) {
    try {
      view.setVisible(false);
      view.setBounds({ x: 0, y: 0, width: 1040, height: 800 });
    } catch {
      /* ignore */
    }
  }
  view.setBackgroundColor(cosmetics.pageBackgroundColor());

  const wc = view.webContents;
  // Ленивый require: menu.js тянет commands.js -> chat.js, поэтому на этапе
  // загрузки модуля attachContextMenu ещё не экспортирован.
  require('./menu').attachContextMenu(wc);
  chatEnhancements.attach(wc);
  chatBridge.attach(wc);
  if (!isHeadlessChatEngine()) {
    // Тёмная тема включается до первой загрузки, иначе страница сообщений
    // успевает мигнуть белым.
    autoTheme.sync(wc).catch(() => {});
  }

  wc.on('dom-ready', () => {
    logger.debug('chat', 'dom-ready', { url: logger.sanitizeUrl(wc.getURL()) });
    if (ctx.chatCustomUi !== false && (ctx.chatOpen || chatBridge.isPrewarming())) {
      const b = view.getBounds();
      if (!ctx.chatOpen || b.width < 980) {
        syncChatEngineViewport(view, { emulate: true, height: b.height || 800, force: true });
      }
    }
    applyChatStyles(wc);
    chatBridge.apply(wc);
    require('./plugins').onChatReady(wc);
    if (!isHeadlessChatEngine()) {
      require('./player').applyChat();
      require('./replies')
        .apply(wc)
        .catch(() => {});
    }
  });
  wc.on('did-finish-load', () => {
    logger.info('chat', 'did-finish-load', { url: logger.sanitizeUrl(wc.getURL()) });
    applyChatStyles(wc);
    chatBridge.apply(wc);
    chatEnhancements.scheduleApply(wc, 1200);
    if (!isHeadlessChatEngine()) {
      require('./player').applyChat();
      require('./replies')
        .apply(wc)
        .catch(() => {});
      scheduleFit(view);
      if (isChatPanelUrl(wc.getURL())) scheduleDomDiagnostic(wc, 'chat');
    }
  });
  wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (code === -3) return;
    logger.error('chat', isMainFrame ? 'did-fail-load' : 'subframe did-fail-load', {
      code,
      description,
      url: logger.sanitizeUrl(url),
    });
  });
  // Промо и ленивые блоки дорисовываются позже — повторяем, как в ленте.
  wc.on('did-stop-loading', () => {
    if (!isHeadlessChatEngine()) {
      setTimeout(() => {
        if (!wc.isDestroyed() && !isHeadlessChatEngine()) cosmetics.apply(wc);
      }, 1200);
      scheduleFit(view);
    }
    chatEnhancements.scheduleApply(wc, 1200);
  });
  wc.on('did-frame-finish-load', (_event, isMainFrame, frameProcessId, frameRoutingId) => {
    if (!isMainFrame) {
      let frame = null;
      let frameUrl = '';
      try {
        frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
        frameUrl = frame?.url || '';
      } catch {
        frame = null;
        frameUrl = '';
      }
      const cleanFrame = logger.sanitizeUrl(frameUrl) || 'unknown';
      logger.throttled(
        `chat-subframe:${cleanFrame}`,
        2000,
        'DEBUG',
        'chat',
        'subframe finished load',
        { url: logger.sanitizeUrl(wc.getURL()), frame: cleanFrame },
      );
      if (!isHeadlessChatEngine()) {
        injectPanelFrameStyles(wc);
        cosmetics.injectFrameStyles(wc, frame ? { frame } : undefined).catch(() => {});
      }
      chatEnhancements.apply(wc);
      chatEnhancements.scheduleApply(wc, 1200);
      chatBridge.apply(wc);
      if (frame) watchBusinessSubframe(wc, frame, 'chat');
      try {
        if (frame) require('./plugins').onFrameReady(wc, frame);
      } catch {
        /* фрейм уже уничтожен */
      }
      if (!isHeadlessChatEngine()) {
        require('./player').applyChat();
        require('./replies')
          .apply(wc)
          .catch(() => {});
        if (ctx.chatView === view && ctx.chatOpen) scheduleFit(view, { immediate: false });
      }
    }
  });
  wc.on('did-frame-navigate', () => {
    if (!isHeadlessChatEngine()) {
      injectPanelFrameStyles(wc);
      cosmetics.injectFrameStyles(wc).catch(() => {});
    }
    chatEnhancements.apply(wc);
    chatEnhancements.scheduleApply(wc, 1200);
    chatBridge.apply(wc);
  });
  wc.on('did-start-navigation', (details) => {
    if (details?.isMainFrame && !details.isSameDocument) {
      logger.info('chat', 'did-start-navigation', { url: logger.sanitizeUrl(details.url) });
    }
  });
  wc.on('did-redirect-navigation', (details) => {
    if (details?.isMainFrame) {
      logger.info('chat', 'did-redirect-navigation', { url: logger.sanitizeUrl(details.url) });
    }
  });
  wc.on('did-navigate', (_event, url, httpResponseCode, httpStatusText) => {
    resetSubframeWatch(wc);
    appliedChatStyleKeys.delete(wc);
    panelCssKeys.delete(wc);
    cosmetics.resetFrameState(wc);
    chatEnhancements.resetFrameState(wc);
    if (ctx.chatCustomUi !== false && (ctx.chatOpen || chatBridge.isPrewarming())) {
      const b = view.getBounds();
      if (!ctx.chatOpen || b.width < 980) {
        syncChatEngineViewport(view, { emulate: true, height: b.height || 800, force: true });
      }
    }
    logger.info('chat', 'did-navigate', {
      url: logger.sanitizeUrl(url),
      status: httpResponseCode,
      statusText: httpStatusText,
    });
  });
  // Переписка открывается внутри той же страницы: после перехода раскладка
  // сообщений может стать шире, чем была у списка. Иначе правый край диалога
  // остаётся обрезанным до следующего открытия панели.
  wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (!isMainFrame) return;
    logger.info('chat', 'did-navigate-in-page', { url: logger.sanitizeUrl(url) });
    if (!isHeadlessChatEngine()) {
      cosmetics.injectFrameStyles(wc).catch(() => {});
    }
    chatEnhancements.apply(wc);
    chatEnhancements.scheduleApply(wc, 1200);
    chatBridge.apply(wc);
    if (!isHeadlessChatEngine()) {
      require('./replies')
        .apply(wc)
        .catch(() => {});
      if (isChatPanelUrl(url)) scheduleDomDiagnostic(wc, 'chat');
      // Ждём, пока доиграет переход: в момент анимации колонки ещё сдвинуты,
      // и замер поехавших кнопок расширил бы панель зря.
      if (ctx.chatView === view && ctx.chatOpen) scheduleFit(view, { immediate: false });
    }
  });

  // Фокус может быть в переписке — Esc всё равно должен закрывать панель.
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape') return;
    if (input.control || input.meta || input.shift || input.alt) return;
    event.preventDefault();
    close();
  });

  // Ссылки из переписки не должны уводить панель в ленту: внешние открываем
  // в браузере, внутренние TikTok — в основном окне, панель остаётся чатом.
  // Навигации вложенных iframe (Business Suite web_dm, капча, служебные фреймы)
  // пропускаем внутри самой панели, иначе /messages блокируется и уводит ленту.
  wc.on('will-navigate', (event, url, _isInPlace, isMainFrame) => {
    if (!isMainFrameEvent(event, isMainFrame)) return;
    if (isTikTokUrl(url)) {
      if (isChatPanelUrl(url)) {
        logger.info('chat', 'will-navigate allow in panel', { url: logger.sanitizeUrl(url) });
        return;
      }
      logger.info('chat', 'will-navigate forward to main view', { url: logger.sanitizeUrl(url) });
      event.preventDefault();
      const target = ctx.view && ctx.view.webContents;
      if (target && !target.isDestroyed()) target.loadURL(url).catch(() => {});
      return;
    }
    logger.info('chat', 'will-navigate external', { url: logger.sanitizeUrl(url) });
    event.preventDefault();
    openExternal(url);
  });
  wc.on('will-redirect', (event, url, _isInPlace, isMainFrame) => {
    if (!isMainFrameEvent(event, isMainFrame)) return;
    if (isTikTokUrl(url) || isChatPanelUrl(url) || /^about:blank$/i.test(url)) {
      logger.info('chat', 'will-redirect allow in panel', { url: logger.sanitizeUrl(url) });
      return;
    }
    logger.warn('chat', 'will-redirect external', { url: logger.sanitizeUrl(url) });
    event.preventDefault();
    openExternal(url);
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (isTikTokUrl(url)) {
      logger.info('chat', 'windowOpen forward to main view', { url: logger.sanitizeUrl(url) });
      const target = ctx.view && ctx.view.webContents;
      if (target && !target.isDestroyed()) target.loadURL(url);
    } else {
      logger.info('chat', 'windowOpen external', { url: logger.sanitizeUrl(url) });
      openExternal(url);
    }
    return { action: 'deny' };
  });
  wc.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 'warning') {
      logger.throttled(
        `chat-console:${String(event.message).slice(0, 60)}`,
        3000,
        event.level === 'error' ? 'ERROR' : 'WARN',
        'chat:console',
        event.message,
      );
    }
  });
  wc.on('render-process-gone', (_event, details) => {
    logger.error('chat', 'render-process-gone', {
      reason: details?.reason,
      exitCode: details?.exitCode,
    });
  });

  wc.on('destroyed', () => {
    resetSubframeWatch(wc);
    logger.info('chat', 'chatView destroyed');
    if (ctx.chatView === view) {
      ctx.chatView = null;
      ctx.chatOpen = false;
      lastRequestedChatUrl = '';
    }
  });

  return view;
}

async function hasAuthSessionCookie(ses) {
  if (!ses || typeof ses.cookies?.get !== 'function') return false;
  try {
    const cookies = await ses.cookies.get({ domain: 'tiktok.com' });
    return (
      Array.isArray(cookies) &&
      cookies.some((c) => {
        const name = String(c?.name || '');
        return (
          (name === 'sessionid' || name === 'sid_tt' || name === 'sessionid_ss') &&
          Boolean(c?.value)
        );
      })
    );
  } catch {
    return false;
  }
}

/**
 * Тихий фоновый прогрев чата после загрузки основной ленты: поднимает скрытые
 * chatView и customChatView, чтобы BytedIM и UI уже были готовы к первому клику.
 */
async function prewarm() {
  if (prewarmInProgress) return false;
  if (process.env.OCTO_E2E === '1' && process.env.OCTO_CHAT_PREWARM !== '1') return false;
  if (
    ctx.chatOpen ||
    ctx.chatView ||
    ctx.offline ||
    ctx.welcome?.open ||
    ctx.chatCustomUi === false ||
    !ctx.win ||
    ctx.win.isDestroyed() ||
    !ctx.view ||
    ctx.view.webContents.isDestroyed()
  ) {
    return false;
  }

  prewarmInProgress = true;
  try {
    if (process.env.OCTO_CHAT_PREWARM !== '1') {
      const authed = await hasAuthSessionCookie(ctx.view.webContents.session);
      if (!authed) {
        logger.debug('chat', 'prewarm skipped (no auth cookie)');
        return false;
      }
    }
    if (ctx.chatOpen || ctx.chatView || !ctx.win || ctx.win.isDestroyed()) return false;

    const view = ensureView({ hidden: true });
    if (!view) return false;

    view.setVisible(false);
    try {
      view.webContents.setAudioMuted(true);
    } catch {
      /* ignore */
    }

    chatUi.ensureView({ hidden: true });
    chatBridge.apply(view.webContents);
    chatBridge.startPrewarmPolling(25_000);
    syncBackgroundThrottling();

    const target = chatAddress();
    lastRequestedChatUrl = target;
    logger.info('chat', 'prewarming chat in background', {
      target: logger.sanitizeUrl(target),
    });
    view.webContents.loadURL(target).catch((err) => {
      logger.debug('chat', 'prewarm loadURL failed', err?.message);
    });
    return true;
  } finally {
    prewarmInProgress = false;
  }
}

/**
 * Открыть Octo-чат; url — страница сообщений, с которой пришёл клик.
 * options.full — полноэкранный Octo-чат на всю область контента (кнопка
 * «Сообщения» в левом меню); без него — мини-панель сбоку (правая верхняя
 * кнопка и ссылки со страницы TikTok).
 */
function open(url, options = {}) {
  if (!ctx.win || ctx.win.isDestroyed() || !ctx.view) {
    logger.warn('chat', 'open ignored (no win/view)');
    return false;
  }
  if (ctx.htmlFullscreen || ctx.pipActive) {
    logger.info('chat', 'open blocked (fullscreen/pip)', {
      fullscreen: ctx.htmlFullscreen,
      pip: ctx.pipActive,
    });
    return false;
  }
  if (ctx.panelOpen) setPanelOpen(false);

  clearIdleDispose();
  const view = ensureView();
  if (!view) return false;

  const wc = view.webContents;
  const target = addressFor(url);
  const currentUrl = wc.getURL();
  const loadingSameTarget = !currentUrl && wc.isLoading() && lastRequestedChatUrl === target;
  const alreadyOnChat = Boolean(
    loadingSameTarget || (currentUrl && (isChatPanelUrl(currentUrl) || currentUrl === target)),
  );
  const shouldLoadUrl = !alreadyOnChat || wantsExplicitReload(url, currentUrl, target);
  const wasOpen = ctx.chatOpen;
  fullMessagesMode = false;
  pendingFull = null;
  ctx.chatOpen = true;
  ctx.chatFull = Boolean(options && options.full);
  chatBridge.stopPrewarm();
  syncBackgroundThrottling();
  if (ctx.chatCustomUi !== false) {
    chatUi.ensureView();
    chatBridge.apply(wc);
    chatBridge.startPolling();
  }
  logger.info('chat', 'open panel', {
    target: logger.sanitizeUrl(target),
    current: logger.sanitizeUrl(currentUrl),
    wasOpen,
    reused: !shouldLoadUrl,
    width: ctx.chatWidth,
    dock: ctx.chatDock,
    full: ctx.chatFull,
    customUi: ctx.chatCustomUi !== false,
  });
  // Панель открыли заново — снова доверяем автоподбору, даже если ширину
  // в прошлый раз тянули мышью.
  if (!wasOpen) manualWidth = false;

  if (shouldLoadUrl) {
    lastRequestedChatUrl = target;
    wc.loadURL(target).catch((err) => {
      logger.warn('chat', 'loadURL failed', err?.message);
    });
  }

  const urlTarget = extractTargetFromMessagesUrl(url);
  const optTarget =
    options?.targetUser && typeof options.targetUser === 'object' ? options.targetUser : null;
  const rawTargetUser =
    optTarget || urlTarget
      ? {
          uid: optTarget?.uid || urlTarget?.uid || '',
          secUid: optTarget?.secUid || urlTarget?.secUid || '',
          handle: optTarget?.handle || urlTarget?.handle || '',
          nickname: optTarget?.nickname || '',
          avatarUrl: optTarget?.avatarUrl || '',
          conversationId: optTarget?.conversationId || urlTarget?.conversationId || '',
        }
      : null;
  if (rawTargetUser && ctx.chatCustomUi !== false) {
    const hasUrlUid = Boolean(urlTarget?.uid && shouldLoadUrl);
    chatBridge.setPendingNewChatTarget(rawTargetUser, { urlLoaded: hasUrlUid });
  }

  layout();
  pushState();
  if (ctx.chatCustomUi !== false) {
    chatUi.pushSnapshot(chatBridge.getSnapshot());
  }
  if (!wasOpen) {
    try {
      require('./plugins').onChatStatusChange?.();
    } catch {
      /* ignore */
    }
  }
  // Страница могла остаться с прошлого открытия: подгоняем панель под неё же.
  scheduleFit(view);
  try {
    const focusWc =
      ctx.chatCustomUi !== false &&
      ctx.customChatView &&
      !ctx.customChatView.webContents.isDestroyed()
        ? ctx.customChatView.webContents
        : wc;
    focusWc.focus();
  } catch {
    /* view ещё не готов */
  }
  return true;
}

/**
 * Полноэкранный Octo-чат на всю область контента (кнопка «Сообщения» слева).
 * Встроенную страницу TikTok /messages в главное окно больше не грузим:
 * поверх скрытого движка всегда наш кастомный интерфейс.
 */
function openFull(url) {
  logger.info('chat', 'openFull custom chat', { target: logger.sanitizeUrl(addressFor(url)) });
  return open(url, { full: true });
}

/** Левая кнопка «Сообщения»: повторный клик закрывает полный Octo-чат. */
function toggleFull(url) {
  if (ctx.chatOpen && ctx.chatFull) close();
  else open(url, { full: true });
}

/** Переключить режим уже открытого чата (мини <-> полный) без перезагрузки. */
function setFullMode(full) {
  if (!ctx.chatOpen) return false;
  const next = Boolean(full);
  if (Boolean(ctx.chatFull) === next) return true;
  ctx.chatFull = next;
  logger.info('chat', 'chat full mode changed', { full: next });
  layout();
  pushState();
  try {
    chatBridge.notifyAuxChanged();
  } catch {
    /* мост ещё не готов */
  }
  return true;
}

function close({ focus = true, destroy = false, keepCache = false } = {}) {
  const view = ctx.chatView;
  const wasOpen = ctx.chatOpen || (destroy && (Boolean(view) || Boolean(ctx.customChatView)));
  if (wasOpen) logger.info('chat', 'close panel', { focus, destroy, keepCache });
  cancelFit();
  clearIdleDispose();
  ctx.chatOpen = false;
  ctx.chatFull = false;
  chatBridge.stopPrewarm();
  chatBridge.stopPolling();
  syncBackgroundThrottling();

  if (view) {
    try {
      if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(view);
    } catch {
      /* окно уже закрывается */
    }
    if (destroy) {
      ctx.chatView = null;
      lastRequestedChatUrl = '';
      try {
        if (!view.webContents.isDestroyed()) view.webContents.close();
      } catch {
        /* webContents уже уничтожен */
      }
    }
  } else if (destroy) {
    ctx.chatView = null;
    lastRequestedChatUrl = '';
  }

  if (destroy) {
    chatUi.dispose();
    chatBridge.resetState({ keepCache });
  } else {
    chatUi.detach();
    chatBridge.clearMediaCache?.();
    if (view && !view.webContents.isDestroyed()) {
      scheduleIdleDispose();
    }
  }

  if (!wasOpen) return;

  layoutSoon();
  pushState();
  try {
    require('./plugins').onChatStatusChange?.();
  } catch {
    /* ignore */
  }
  if (focus && ctx.view && !ctx.view.webContents.isDestroyed()) {
    ctx.view.webContents.focus();
  }
}

function toggle(url) {
  if (ctx.chatOpen) close();
  else open(url);
}

function dispose() {
  close({ focus: false, destroy: true, keepCache: true });
}

function disposeIfClosed() {
  if (ctx.chatOpen || (!ctx.chatView && !ctx.customChatView)) return false;
  close({ focus: false, destroy: true, keepCache: true });
  return true;
}

function resetView() {
  close({ focus: false, destroy: true, keepCache: false });
  chatBridge.clearSnapshotCache(false);
  chatBridge.clearProfileCache();
  if (ctx.chatView) {
    try {
      if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(ctx.chatView);
      if (!ctx.chatView.webContents.isDestroyed()) ctx.chatView.webContents.close();
    } catch {
      /* уже уничтожено */
    }
    ctx.chatView = null;
    lastRequestedChatUrl = '';
  }
}

// Основной путь: preload страницы присылает адрес «Сообщений» синхронно со
// своего изолированного слушателя. Второй путь — console-сигнал страничного
// fallback-скрипта (см. attach); оба проверяют адрес.
ipcMain.on('octo:chat-open', (event, payload) => {
  if (!ctx.view || event.sender !== ctx.view.webContents) return;
  if (!payload || typeof payload.url !== 'string' || !isMessagesUrl(payload.url)) return;
  logger.info('chat', 'preload signal octo:chat-open', {
    full: Boolean(payload.full),
    url: logger.sanitizeUrl(payload.url),
  });
  // Со страницы — всегда мини-панель Octo-чата (см. console-сигнал выше).
  const hintUser =
    payload.targetUser && typeof payload.targetUser === 'object' ? payload.targetUser : null;
  open(payload.url, hintUser ? { targetUser: hintUser } : {});
  if (hintUser && hintUser.handle && !hintUser.uid) {
    resolveProfileTargetFromPage(ctx.view.webContents, hintUser)
      .then((resolved) => {
        if (resolved?.uid) chatBridge.startNewChat(resolved).catch(() => {});
      })
      .catch(() => {});
  }
});

function getPageRole(sender) {
  const chatView = ctx.chatView;
  return chatView && sender === chatView.webContents ? 'chat' : 'feed';
}

// Роль страницы: preload включает перетаскивание файлов только в панели чата,
// чтобы не ломать загрузку на самом сайте TikTok.
ipcMain.on('octo:page-role', (event) => {
  event.returnValue = getPageRole(event.sender);
});

// Файл бросили на панель чата — уходит тем же путём, что и стикер.
ipcMain.on('octo:chat-files', (event, payload) => {
  const chatView = ctx.chatView;
  if (!chatView || event.sender !== chatView.webContents) return;
  sendFiles(payload && Array.isArray(payload.paths) ? payload.paths : []);
});

syncPrefs();

module.exports = {
  attach,
  prewarm,
  open,
  openFull,
  toggleFull,
  setFullMode,
  close,
  toggle,
  dispose,
  disposeIfClosed,
  resetView,
  interceptNavigation,
  noteMainNavigation,
  getPageRole,
  isChatPanelUrl,
  setWidth,
  beginWidthDrag,
  endWidthDrag,
  toggleDock,
  setCustomUi,
  toggleCustomUi,
  sendFiles,
  syncPrefs,
  scheduleDomDiagnostic,
  watchBusinessSubframe,
  resetSubframeWatch,
};
