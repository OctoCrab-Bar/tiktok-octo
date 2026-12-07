'use strict';

const { keyFromInput, keyFromCode } = require('../key-input');

/**
 * Разбор сочетаний клавиш для плагинов.
 *
 * Плагины получают только внутриприложенческие сочетания: обрабатываются
 * через before-input-event, когда окно приложения активно. Глобальные
 * системные клавиши им недоступны.
 */

const KEY_RE =
  /^(?:[a-z0-9]|f(?:[1-9]|1[0-9]|2[0-4])|arrow(?:up|down|left|right)|enter|escape|esc|space|tab|backspace|delete|home|end|pageup|pagedown|insert|\[|\]|;|'|,|\.|\/|\\|`|-|=|\+)$/i;

const CMD_OR_CTRL = process.platform === 'darwin' ? 'meta' : 'control';

const ALIASES = {
  ctrl: 'control',
  control: 'control',
  cmd: 'meta',
  command: 'meta',
  cmdorctrl: CMD_OR_CTRL,
  commandorcontrol: CMD_OR_CTRL,
  meta: 'meta',
  super: 'meta',
  alt: 'alt',
  option: 'alt',
  shift: 'shift',
};

const RESERVED_SHORTCUTS = new Set([
  'control:c',
  'control:v',
  'control:x',
  'control:a',
  'control:z',
  'control:y',
  'control+shift:z',
  'alt:f4',
  'meta:q',
  'meta:w',
  'meta:c',
  'meta:v',
  'meta:x',
  'meta:a',
  'meta:z',
  'meta+shift:z',
]);

function shortcutSignature(acc) {
  const mods = [];
  if (acc.control) mods.push('control');
  if (acc.meta) mods.push('meta');
  if (acc.alt) mods.push('alt');
  if (acc.shift) mods.push('shift');
  return `${mods.join('+')}:${acc.key}`;
}

function normalizeAccelerator(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 80) return null;

  let rawKey = '';
  let modParts = [];
  if (/\+\s*\+$/.test(value)) {
    rawKey = '+';
    modParts = value
      .replace(/\+\s*\+$/, '')
      .split('+')
      .map((part) => part.trim().toLowerCase());
  } else {
    const parts = value.split('+').map((part) => part.trim().toLowerCase());
    if (!parts.length) return null;
    rawKey = parts.pop();
    modParts = parts;
  }

  if (!KEY_RE.test(rawKey)) return null;
  const key = rawKey === 'esc' ? 'escape' : rawKey;

  const result = { control: false, meta: false, alt: false, shift: false, key };
  for (const part of modParts) {
    const modifier = ALIASES[part];
    if (!modifier || result[modifier]) return null;
    result[modifier] = true;
  }
  // Без Ctrl/Cmd/Alt плагин перехватывал бы обычный ввод.
  if (!result.control && !result.meta && !result.alt) return null;
  if (RESERVED_SHORTCUTS.has(shortcutSignature(result))) return null;
  return result;
}

function matchesInput(accelerator, input) {
  if (!accelerator || !input || input.type !== 'keyDown' || input.isAutoRepeat) return false;
  if (
    Boolean(input.control) !== accelerator.control ||
    Boolean(input.meta) !== accelerator.meta ||
    Boolean(input.alt) !== accelerator.alt ||
    Boolean(input.shift) !== accelerator.shift
  ) {
    return false;
  }
  const expected = accelerator.key === 'space' ? ' ' : accelerator.key;
  const rawKey = keyFromInput(input).toLowerCase();
  const normalizedKey = rawKey === 'esc' ? 'escape' : rawKey;
  if (normalizedKey === expected) return true;
  if (input.shift && input.code) {
    const codeKey = keyFromCode(input.code).toLowerCase();
    if (codeKey === expected) return true;
  }
  return false;
}

module.exports = { normalizeAccelerator, matchesInput, KEY_RE };
