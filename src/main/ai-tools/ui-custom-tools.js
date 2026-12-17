'use strict';

const { TOOLBAR_ICON_PRESETS } = require('../ai-plugin-check');
const { ctx } = require('../app-context');
const { normalizeHex } = require('../md3-palettes');
const uiCustom = require('../ui-custom');
const logger = require('../logger');
const { runCmd } = require('./browser-tools');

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

module.exports = { resolveColorHex, execCustomizeUi };
