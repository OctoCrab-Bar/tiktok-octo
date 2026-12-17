'use strict';

/**
 * Улучшения страницы чата TikTok:
 * 1. Клиентский фоллбэк заглушек «Этот тип сообщений не поддерживается»,
 *    если сервер уже прислал URL стикера в данных сообщения.
 * 2. Огоньки (DM Streaks) из кэша, входящих команд BytedIM при запуске
 *    и дальнейших событий SDK. Счётчики приходят с сервера.
 */

const { ctx } = require('../app-context');
const { isTikTokUrl } = require('../shared');
const { createStreakCodec } = require('../streak-core');
const { createStreakPetCodec } = require('../streak-pet-core');
const { collectConversations } = require('../chat-bridge-core');
const { indexChatModels } = require('../chat-models');
const streaks = require('../streaks');
const streakPets = require('../streak-pets');
const i18n = require('../i18n');
const fs = require('node:fs');
const path = require('node:path');
const logger = require('../logger');

const SIGNAL_PREFIX = 'OCTO_CHAT_ENHANCE';
const STYLE_ID = 'octo-chat-enhance-css';
const attachedWcs = new WeakSet();
const injectedFrameKeys = new WeakMap();
const applyCoalesceTimers = new WeakMap();

const CHAT_ENHANCE_CSS = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const RUNTIME_PARTS = [
  '01-state.js',
  '02-stickers-fallback.js',
  '03-message-walk.js',
  '04-inbox-idb-hook.js',
  '05-streak-badges.js',
  '06-native-send-bridge.js',
].map((file) => fs.readFileSync(path.join(__dirname, 'runtime', file), 'utf8'));

const INSTALL_FN_SRC = `function installChatEnhancements(
  config,
  buildCodec,
  collectConversations,
  indexChatModels,
  buildPetCodec,
) {
${RUNTIME_PARTS.join('\n')}
}`;

const cssKeys = new WeakMap();
const applyTimers = new WeakMap();

const ENHANCE_CHAT_PATH = /^\/(?:business-suite|messages|inbox|web[-_]?dm)(?:\/|$)/i;
const ENHANCE_STUDIO_PATH =
  /^\/(?:tiktokstudio|creator-center)\/(?:[^?#]*\/)*(?:messages|inbox|chat)(?:\/|$)/i;

function isChatPageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  if (
    process.env.OCTO_E2E === '1' &&
    /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(rawUrl)
  ) {
    return true;
  }
  if (/^https:\/\/(?:[a-z0-9-]+\.)?business\.tiktok\.com(?:\/|$)/i.test(rawUrl)) {
    return true;
  }
  if (isTikTokUrl(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      if (ENHANCE_CHAT_PATH.test(parsed.pathname) || ENHANCE_STUDIO_PATH.test(parsed.pathname)) {
        return true;
      }
    } catch {
      /* некорректный URL */
    }
  }
  return false;
}

function hasChatSubframe(wc) {
  if (!wc || wc.isDestroyed()) return false;
  try {
    const main = wc.mainFrame;
    const frames = main?.framesInSubtree || [];
    for (const frame of frames) {
      if (!frame || frame === main || frame.isDestroyed?.()) continue;
      if (isChatPageUrl(frame.url || '')) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Слушаем сигналы из вложенных фреймов (Business Suite), куда preload не попадает.
 * Подпись токеном сессии защищает от посторонних скриптов на странице.
 */
function attach(wc) {
  if (!wc || wc.isDestroyed() || attachedWcs.has(wc)) return;
  attachedWcs.add(wc);

  wc.on('console-message', (event) => {
    const message = event && event.message;
    if (typeof message !== 'string' || message.length > 65536) return;
    const prefix = `${SIGNAL_PREFIX} ${streaks.getBridgeToken()} `;
    if (!message.startsWith(prefix)) return;

    let payload;
    try {
      payload = JSON.parse(message.slice(prefix.length));
    } catch {
      return;
    }
    if (!payload || typeof payload !== 'object') return;

    if (payload.type === 'streakUpdate' && payload.payload && typeof payload.payload === 'object') {
      streaks.mergePayload(payload.payload);
    }
  });
}

/**
 * Сериализуется в страницу чата (запускается в main world через frame.executeJavaScript).
 * Работает как в главном документе (/messages), так и во вложенных фреймах Business Suite.
 * Не использует Node и не ссылается на внешние переменные модуля.
 */
function buildChatEnhancementsPayload() {
  return {
    token: streaks.getBridgeToken(),
    css: CHAT_ENHANCE_CSS,
    styleId: STYLE_ID,
    signalPrefix: SIGNAL_PREFIX,
    initialStreaks: streaks.getSnapshot(),
    initialPets: streakPets.getSnapshot(),
    inboxSync: streaks.getInboxSync(),
    labels: {
      streakDays: i18n.t('Огонёк: {0} дн.'),
      restorable: i18n.t('Можно восстановить огонёк ({0} дн.)'),
      atRiskHint: i18n.t('Напишите сегодня, чтобы сохранить'),
    },
  };
}

function buildChatEnhancementsScript(payload = buildChatEnhancementsPayload()) {
  return `(${INSTALL_FN_SRC})(${JSON.stringify(payload)}, ${createStreakCodec.toString()}, ${collectConversations.toString()}, ${indexChatModels.toString()}, ${createStreakPetCodec.toString()})`;
}

function buildChatEnhancementsUpdateScript(payload) {
  return `(() => {
    const api = window.__octoChatEnhance;
    if (!api || typeof api.update !== 'function') return false;
    api.update(${JSON.stringify(payload)}, false);
    return true;
  })()`;
}

function resetFrameState(wc) {
  if (!wc) return;
  cssKeys.delete(wc);
  try {
    if (wc.mainFrame) injectedFrameKeys.delete(wc.mainFrame);
    for (const frame of wc.mainFrame?.framesInSubtree || []) {
      if (frame) injectedFrameKeys.delete(frame);
    }
  } catch {
    /* игнорируем */
  }
}

function applyCss(wc) {
  if (cssKeys.has(wc)) return;
  const prev = cssKeys.get(wc);
  wc.insertCSS(CHAT_ENHANCE_CSS, { cssOrigin: 'user' })
    .then((key) => {
      if (wc.isDestroyed()) {
        wc.removeInsertedCSS(key).catch(() => {});
        return;
      }
      cssKeys.set(wc, key);
      if (prev && prev !== key) wc.removeInsertedCSS(prev).catch(() => {});
    })
    .catch((err) => {
      logger.throttled(
        'chat-enhance-css',
        5000,
        'DEBUG',
        'chat-enhance',
        'insertCSS failed',
        err?.message,
      );
    });
}

function applyFrame(frame, payload, wc, isMain) {
  if (!frame || frame.isDestroyed?.()) return;
  const frameUrl = (isMain ? wc.getURL() : frame.url) || '';
  const frameKey = `${frameUrl}|${payload.token}|${payload.labels.streakDays}|${payload.labels.atRiskHint}`;
  const alreadyInjected = injectedFrameKeys.get(frame) === frameKey;
  const execScript = alreadyInjected
    ? buildChatEnhancementsUpdateScript(payload)
    : buildChatEnhancementsScript(payload);
  try {
    frame
      .executeJavaScript(execScript, false)
      .then((result) => {
        if (wc.isDestroyed() || frame.isDestroyed?.()) return;
        if (alreadyInjected && result === false) {
          injectedFrameKeys.delete(frame);
          const fallback = buildChatEnhancementsScript(payload);
          return frame.executeJavaScript(fallback, false).then(() => {
            if (!wc.isDestroyed() && !frame.isDestroyed?.()) {
              injectedFrameKeys.set(frame, frameKey);
            }
          });
        }
        injectedFrameKeys.set(frame, frameKey);
      })
      .catch((err) => {
        injectedFrameKeys.delete(frame);
        if (!wc.isDestroyed()) {
          if (isMain) logger.warn('chat-enhance', 'exec failed', err?.message);
          else {
            logger.throttled(
              'chat-enhance-frame-exec',
              5000,
              'WARN',
              'chat-enhance',
              'subframe exec failed',
              err?.message,
            );
          }
        }
      });
  } catch {
    /* фрейм уже ушёл */
  }
}

function runApplyNow(wc = ctx.chatView?.webContents) {
  if (!wc || wc.isDestroyed()) return;
  const url = wc.getURL() || '';
  if (!isChatPageUrl(url) && !hasChatSubframe(wc)) return;

  attach(wc);
  applyCss(wc);
  const payload = buildChatEnhancementsPayload();
  const target = wc.mainFrame || wc;
  applyFrame(target, payload, wc, true);

  let frames = [];
  let mainOrigin = '';
  try {
    mainOrigin = wc.mainFrame?.origin || '';
    frames = wc.mainFrame?.framesInSubtree || [];
  } catch {
    frames = [];
  }
  logger.throttled('chat-enhance-apply', 5000, 'DEBUG', 'chat-enhance', 'apply', {
    frames: frames.length,
    url: logger.sanitizeUrl(url),
  });
  for (const frame of frames) {
    if (!frame || frame === wc.mainFrame || frame.isDestroyed?.()) continue;
    const fUrl = frame.url || '';
    if (!fUrl.startsWith('about:') && !isTikTokUrl(fUrl) && frame.origin !== mainOrigin) {
      continue;
    }
    applyFrame(frame, payload, wc, false);
  }
}

function apply(wc = ctx.chatView?.webContents) {
  if (!wc || wc.isDestroyed()) return;
  if (applyCoalesceTimers.has(wc)) return;
  const timer = setTimeout(() => {
    applyCoalesceTimers.delete(wc);
    if (!wc.isDestroyed()) runApplyNow(wc);
  }, 35);
  if (typeof timer.unref === 'function') timer.unref();
  applyCoalesceTimers.set(wc, timer);
}

function scheduleApply(wc = ctx.chatView?.webContents, delayMs = 1500) {
  if (!wc || wc.isDestroyed()) return;
  const prev = applyTimers.get(wc);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    applyTimers.delete(wc);
    const pendingCoalesce = applyCoalesceTimers.get(wc);
    if (pendingCoalesce) {
      clearTimeout(pendingCoalesce);
      applyCoalesceTimers.delete(wc);
    }
    if (!wc.isDestroyed()) runApplyNow(wc);
  }, delayMs);
  if (typeof timer.unref === 'function') timer.unref();
  applyTimers.set(wc, timer);
}

module.exports = {
  attach,
  apply,
  scheduleApply,
  resetFrameState,
  isChatPageUrl,
  hasChatSubframe,
};
