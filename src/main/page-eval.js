'use strict';

const logger = require('./logger');

function isBenignEvalError(msg) {
  return /destroyed|disposed|navigation|aborted|frame was removed/i.test(String(msg || ''));
}

function logEvalFailure(err) {
  const msg = err?.message;
  logger.throttled(
    'page-eval-run',
    5000,
    isBenignEvalError(msg) ? 'DEBUG' : 'WARN',
    'page-eval',
    'evaluate failed',
    msg,
  );
}

/**
 * Выполнение наших скриптов в странице сайта.
 *
 * `wc.executeJavaScript` ждёт `did-stop-loading`, а лента TikTok может грузиться
 * бесконечно: вызовы висят, а Electron копит слушатели. `mainFrame.executeJavaScript`
 * выполняется сразу без ожидания конца загрузки и без подключения CDP-отладчика,
 * чтобы не провоцировать детекторы отладки на экранах входа и регистрации.
 */
async function evalInPage(wc, scripts, { userGesture = false } = {}) {
  if (!wc || wc.isDestroyed() || !scripts || scripts.length === 0) return;

  const target = wc.mainFrame || wc;
  if (!wc.isLoading()) {
    for (const script of scripts) {
      target.executeJavaScript(script, Boolean(userGesture)).catch((err) => {
        if (!wc.isDestroyed()) logEvalFailure(err);
      });
    }
    return;
  }

  let done = false;
  const runAll = Promise.all(
    scripts.map((script) =>
      wc.isDestroyed()
        ? Promise.resolve()
        : target.executeJavaScript(script, Boolean(userGesture)).catch((err) => {
            if (!wc.isDestroyed()) logEvalFailure(err);
          }),
    ),
  ).finally(() => {
    done = true;
  });

  await Promise.race([
    runAll,
    new Promise((resolve) =>
      setTimeout(() => {
        if (!done) {
          logger.throttled('page-eval-timeout', 5000, 'DEBUG', 'page-eval', 'evaluate timeout');
        }
        resolve();
      }, 1000).unref?.(),
    ),
  ]);
}

module.exports = { evalInPage };
