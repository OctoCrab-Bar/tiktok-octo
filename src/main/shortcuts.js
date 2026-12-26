'use strict';

const { ctx, setPopover } = require('./app-context');
const { handleCommand } = require('./commands');
const plugins = require('./plugins');
const keymap = require('./keymap');
const fullscreenNav = require('./fullscreen-nav');
const logger = require('./logger');

/**
 * Горячие клавиши.
 *
 * Сочетания берутся из keymap.js, поэтому пользователь может переназначить
 * любую команду. Обрабатываем через before-input-event на обоих webContents
 * (полоса заголовка и сайт), поэтому шорткаты работают независимо от фокуса.
 * Меню намеренно не задаёт ускорители — иначе действия срабатывали бы дважды.
 */

/** Старые сочетания в запасе: не занимают список команд, но работают. */
const ALIASES = {
  F5: 'reload',
  'Ctrl+,': 'panel',
  'Ctrl+G': 'findNext',
  'Ctrl+Shift+G': 'findPrev',
  // Ctrl и «+» даёт Shift+= на большинстве раскладок.
  'Ctrl+Shift+=': 'zoomIn',
  'Ctrl+Shift+-': 'zoomOut',
};

function handleShortcut(event, input) {
  if (input.type !== 'keyDown' || !ctx.view) return;
  // Редактор клавиш ждёт любое сочетание: все клавиши идут напрямую в renderer.
  if (ctx.keymapCapturing) return undefined;
  const run = (fn) => {
    event.preventDefault();
    fn();
  };

  // Esc — не команда редактора: он закрывает то, что открыто сверху.
  if (input.key === 'Escape') {
    // Пипетка компонентов сама обрабатывает Esc в renderer.
    if (ctx.uiPickerActive) {
      return undefined;
    }
    // Выпадающий список select сам закрывается по Esc без закрытия панели.
    if (ctx.selectMenuOpen) {
      return undefined;
    }
    // Амбиентный режим и перерыв Focus выходят по Esc первыми.
    if (ctx.ambient) return run(() => handleCommand('ambientExit'));
    if (ctx.focus && ctx.focus.phase === 'break') {
      return run(() => handleCommand('focusExit'));
    }
    // HTML-fullscreen важнее PiP: сначала вернуть полосу PiP, потом выходить.
    if (ctx.htmlFullscreen) {
      return run(() => {
        fullscreenNav.cancelSwitch();
        const wc = ctx.view?.webContents;
        if (wc && !wc.isDestroyed()) {
          wc.executeJavaScript(
            'document.exitFullscreen && document.exitFullscreen().catch(() => {})',
            false,
          ).catch(() => {});
        }
      });
    }
    if (require('./context-menu').isOpen()) return run(() => require('./context-menu').close());
    if (ctx.appDialogOpen) return run(() => require('./dialogs').cancelActive());
    if (ctx.pluginDialogOpen) return run(() => plugins.cancelDialog());
    if (ctx.octoCrabPromo?.open) return run(() => handleCommand('octoCrabPromoDismiss'));
    if (ctx.paletteOpen) return run(() => handleCommand('palette'));
    if (ctx.find.open) return run(() => handleCommand('findClose'));
    if (require('./plugins/panel-window').isPopoverOpen()) {
      return run(() => require('./plugins/panel-window').closePopover());
    }
    if (ctx.popover) return run(() => setPopover(null));
    if (ctx.pluginsOpen && ctx.pluginsUrlBarOpen) return undefined;
    if (ctx.pluginsOpen) return run(() => handleCommand('pluginsClose'));
    if (ctx.panelOpen && ctx.panelSearchActive) return undefined;
    if (ctx.panelOpen) return run(() => handleCommand('panel'));
    if (ctx.chatOpen) return run(() => handleCommand('chat'));
    if (ctx.barOnly) return run(() => handleCommand('barExit'));
    if (ctx.pipActive) return run(() => handleCommand('pipClose'));
    if (ctx.win?.isFullScreen()) return run(() => handleCommand('fullscreen'));
    return undefined;
  }

  // Палитра сама обрабатывает стрелки и Enter; из глобальных оставляем
  // только её закрытие/переключение.
  if (ctx.paletteOpen) {
    if (keymap.commandFor(keymap.acceleratorOf(input)) === 'palette') {
      return run(() => handleCommand('palette'));
    }
    return undefined;
  }

  // Модальные диалоги и мастер первого запуска не должны пропускать глобальные хоткеи.
  if (ctx.welcome?.open || ctx.appDialogOpen || ctx.pluginDialogOpen || ctx.octoCrabPromo?.open) {
    return undefined;
  }

  const accelerator = keymap.acceleratorOf(input);
  const command = keymap.commandFor(accelerator) || ALIASES[accelerator];

  if (command) {
    if (
      command === 'tabClose' &&
      process.platform === 'darwin' &&
      !require('./tabs').isTabActive()
    ) {
      return undefined;
    }
    logger.debug('shortcut', 'triggered', { accelerator, command });
    return run(() => handleCommand(command));
  }

  if (plugins.handleShortcut(input)) {
    logger.debug('shortcut', 'plugin handled', { key: input.key });
    event.preventDefault();
  }
  return undefined;
}

module.exports = { handleShortcut };
