'use strict';

const { ctx, setOctoCrabPromoOpen } = require('./app-context');
const { readState, writeState } = require('./store');
const { openExternal } = require('./links');
const logger = require('./logger');

/**
 * Анонс скорого выхода нового клиента Octo Crab.
 *
 * Показывается один раз при первом запуске (сразу после мастера настройки,
 * если тот ещё не был пройден), пока в состоянии нет отметки `octoCrabPromoSeen`.
 * Повторно открывается из баннера или строки в настройках, а также из палитры.
 *
 * В E2E-тестах автоматический показ отключён, чтобы не перекрывать интерфейс;
 * OCTO_CRAB_PROMO=1 включает его явно для проверки самого окна.
 */

const TELEGRAM_URL = 'https://t.me/tiktok_octo';
const FORCED = process.env.OCTO_CRAB_PROMO === '1';

function isAutoShowAllowed() {
  if (FORCED) return true;
  if (process.env.OCTO_E2E === '1') return false;
  return true;
}

function shouldShow() {
  if (FORCED) return true;
  if (!isAutoShowAllowed()) return false;
  return readState().octoCrabPromoSeen !== true;
}

/** Прочитать состояние до создания окна: не перекрываем мастер настройки. */
function sync() {
  const seen = readState().octoCrabPromoSeen === true;
  const open = shouldShow() && !ctx.welcome.open;
  ctx.octoCrabPromo = { open, seen };
}

function maybeShowAfterWelcome() {
  if (!ctx.octoCrabPromo?.seen && shouldShow() && !ctx.welcome?.open) {
    open();
  }
}

function markSeen() {
  if (ctx.octoCrabPromo.seen !== true) {
    writeState({ octoCrabPromoSeen: true });
    ctx.octoCrabPromo.seen = true;
  }
}

function open() {
  logger.info('octo-crab', 'promo opened');
  setOctoCrabPromoOpen(true);
}

function dismiss() {
  logger.info('octo-crab', 'promo dismissed');
  markSeen();
  setOctoCrabPromoOpen(false);
}

function openTelegram() {
  logger.info('octo-crab', 'telegram opened');
  markSeen();
  openExternal(TELEGRAM_URL);
  if (ctx.octoCrabPromo.open) {
    setOctoCrabPromoOpen(false);
  }
}

module.exports = {
  TELEGRAM_URL,
  sync,
  shouldShow,
  maybeShowAfterWelcome,
  open,
  dismiss,
  openTelegram,
};
