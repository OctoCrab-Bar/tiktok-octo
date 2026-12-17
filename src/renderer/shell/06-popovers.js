'use strict';

function renderFind() {
  const find = state.find || { open: false, text: '', matches: 0, active: 0 };
  el.findbar.hidden = !find.open || state.pip;

  if (find.open) {
    if (!findWasOpen) {
      el.findInput.value = find.text || '';
      el.findInput.focus();
      el.findInput.select();
    }
    const text = el.findInput.value.trim();
    el.findCount.textContent =
      text === '' ? '' : find.matches > 0 ? `${find.active}/${find.matches}` : 'Нет совпадений';
    el.findCount.classList.toggle('is-empty', text !== '' && find.matches === 0);
  } else if (findWasOpen) {
    el.findInput.value = '';
    el.findInput.blur();
  }

  findWasOpen = Boolean(find.open);
}

const progressCtrl = window.octoProgress?.attachLinear(el.progress, {
  mode: 'indeterminate',
  active: false,
  strokeWidth: 2.5,
  amplitude: 1.8,
  wavelength: 22,
  showTrack: true,
  showDot: true,
});
const downloadCtrl = window.octoProgress?.attachLinear(el.download, {
  mode: 'determinate',
  value: 0,
  active: false,
  strokeWidth: 2.5,
  amplitude: 1.8,
  wavelength: 22,
  showTrack: true,
  showDot: true,
});
const loadingRingCtrl = window.octoProgress?.attachCircular(
  el.loadingScreen?.querySelector('.loading-ring'),
  { strokeWidth: 4.5 },
);

function renderDownload() {
  const download = state.download;
  el.download.hidden = !download;
  document.body.classList.toggle('is-downloading', Boolean(download));
  if (!download) {
    downloadCtrl?.set({ active: false, value: 0 });
    return;
  }

  const percent = Math.max(0, Math.min(100, Number(download.percent) || 0));
  el.downloadFill.style.width = `${percent}%`;
  downloadCtrl?.set({
    mode: download.totalBytes > 0 ? 'determinate' : 'indeterminate',
    value: percent / 100,
    active: true,
  });
  el.download.title = `${download.name} — ${percent}%`;
}

function renderUnread() {
  const count = Number(state.unread) || 0;
  const label = count > 99 ? '99+' : String(count);
  el.unread.hidden = count <= 0;
  el.unread.textContent = label;
  el.unread.title = `Непрочитанных: ${count}`;
  el.pill.title = count > 0 ? `${count} непрочитанных` : '';
  if (el.sideNavUnread) {
    el.sideNavUnread.hidden = count <= 0;
    el.sideNavUnread.textContent = label;
  }
}

let cosmeticsSignature = '';
let regionSignature = '';
let dnsPresetSignature = '';
let bypassNodesSignature = '';
let pluginsSignature = '';

function renderPlugins(summary) {
  const plugins = summary || state.plugins || {};
  const items = Array.isArray(plugins.items) ? plugins.items : [];
  const updateCount = Number(plugins.updateCount) || 0;

  el.panelPluginsEmpty.hidden = items.length > 0;
  el.panelPluginsCount.textContent = items.length
    ? updateCount > 0
      ? `Плагинов: ${items.length} · обновлений: ${updateCount}`
      : `Плагинов: ${items.length}`
    : '';

  const signature = items
    .map(
      (item) =>
        `${item.id}:${item.version}:${item.enabled}:${item.update}:${item.dev}:${item.error}`,
    )
    .concat(
      (Array.isArray(plugins.rows) ? plugins.rows : []).map(
        (row) => `row:${row.id}:${row.label}:${row.badge || ''}:${row.pluginName}`,
      ),
    )
    .join('|');
  if (signature === pluginsSignature) return;
  pluginsSignature = signature;
  el.panelPlugins.replaceChildren();
  el.panelPluginActions.replaceChildren();

  for (const item of items) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `panel-row panel-row-plugin${item.error ? ' is-error' : ''}`;
    row.dataset.pluginToggle = item.id;
    row.setAttribute('role', 'switch');
    row.setAttribute('aria-checked', String(Boolean(item.enabled)));
    row.title = item.error || `${item.name} ${item.version || ''}`.trim();

    const label = document.createElement('span');
    label.className = 'panel-row-label';
    label.dataset.i18nSkip = '1';
    label.textContent = item.name;
    row.append(label);

    const badge = document.createElement('span');
    badge.className = 'panel-row-badge';
    if (item.error) {
      badge.textContent = 'ошибка';
      badge.classList.add('is-error');
    } else if (item.dev) {
      badge.textContent = 'dev';
    } else if (item.update) {
      badge.textContent = 'обновление';
      badge.classList.add('is-update');
    } else {
      badge.textContent = item.version || '';
    }
    row.append(badge);

    const toggle = document.createElement('span');
    toggle.className = 'switch';
    toggle.setAttribute('aria-hidden', 'true');
    row.append(toggle);

    el.panelPlugins.append(row);
  }

  for (const command of Array.isArray(plugins.rows) ? plugins.rows : []) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'panel-row panel-row-plugin';
    row.dataset.cmd = command.id;
    row.title = command.description || '';

    const label = document.createElement('span');
    label.className = 'panel-row-label';
    label.dataset.i18nSkip = '1';
    label.textContent = command.label;
    row.append(label);

    const badge = document.createElement('span');
    badge.className = 'panel-row-badge';
    badge.dataset.i18nSkip = '1';
    badge.textContent = command.badge
      ? `${command.badge} · ${command.pluginName}`
      : command.pluginName;
    row.append(badge);

    el.panelPluginActions.append(row);
  }
  decorateActionRows(el.panelPluginActions);
}

let stickersSignature = '';
let activeStickerTab = 'all';
let stickerSearchQuery = '';

function filterStickerItems(items) {
  let list = items;
  if (activeStickerTab === 'recent') {
    list = items
      .filter((item) => Number(item.usedAt) > 0)
      .sort((a, b) => (b.usedAt || 0) - (a.usedAt || 0))
      .slice(0, 24);
  } else if (activeStickerTab === 'favorites') {
    list = items.filter((item) => Boolean(item.favorite));
  } else if (activeStickerTab.startsWith('pack:')) {
    const packName = activeStickerTab.slice(5);
    list = items.filter((item) => item.pack === packName);
  }
  if (!stickerSearchQuery) return list;
  return list.filter((item) => {
    const name = String(item.name || '').toLowerCase();
    const pack = String(item.pack || '').toLowerCase();
    return name.includes(stickerSearchQuery) || pack.includes(stickerSearchQuery);
  });
}

function renderStickerTabs(packs) {
  const container = el.stickerPopoverTabs;
  if (!container) return;
  const defs = [
    { id: 'all', label: tr('Все'), custom: false },
    { id: 'recent', label: tr('Недавние'), custom: false },
    { id: 'favorites', label: tr('Избранные'), custom: false },
    ...packs.map((name) => ({ id: `pack:${name}`, label: name, custom: true })),
  ];
  container.replaceChildren();
  for (const def of defs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sticker-tab';
    btn.dataset.stickerTab = def.id;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(activeStickerTab === def.id));
    if (def.custom) btn.setAttribute('data-i18n-skip', '');
    btn.textContent = def.label;
    container.append(btn);
  }
}

function buildStickerIcon(kind, filled = false) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  if (kind === 'star') {
    p.setAttribute(
      'd',
      'M8 1.9l1.85 3.75 4.15.6-3 2.92.71 4.13L8 11.35 4.29 13.3 5 9.17l-3-2.92 4.15-.6z',
    );
    p.setAttribute('fill', filled ? 'currentColor' : 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '1.4');
    p.setAttribute('stroke-linejoin', 'round');
  } else {
    p.setAttribute('d', 'M4.5 4.5l7 7M11.5 4.5l-7 7');
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '1.7');
    p.setAttribute('stroke-linecap', 'round');
  }
  svg.appendChild(p);
  return svg;
}

function renderStickerPicker(summary) {
  const items = Array.isArray(summary?.items) ? summary.items : [];
  const packs = Array.isArray(summary?.packs) ? summary.packs : [];

  if (activeStickerTab.startsWith('pack:') && !packs.includes(activeStickerTab.slice(5))) {
    activeStickerTab = 'all';
  }
  if (el.stickerPopoverToolbar) {
    el.stickerPopoverToolbar.hidden = items.length === 0;
  }
  if (el.stickerPopoverSearch) {
    const showSearch = items.length >= 6;
    el.stickerPopoverSearch.hidden = !showSearch;
    if (!showSearch && stickerSearchQuery) {
      stickerSearchQuery = '';
      el.stickerPopoverSearch.value = '';
    }
  }

  const visibleItems = filterStickerItems(items);
  el.stickerPopoverCount.textContent = items.length ? String(items.length) : '';
  el.stickerPopoverEmpty.hidden = visibleItems.length > 0;
  el.stickerPopoverEmpty.classList.toggle('sticker-empty--filtered', items.length > 0);

  const signature = [
    state.language || 'ru',
    activeStickerTab,
    stickerSearchQuery,
    packs.join(','),
    visibleItems
      .map((item) => `${item.id}:${item.favorite ? 1 : 0}:${item.usedAt || 0}:${item.pack || ''}`)
      .join('|'),
  ].join('::');
  if (signature === stickersSignature) return;
  stickersSignature = signature;

  renderStickerTabs(packs);
  el.stickerPopoverGrid.replaceChildren();

  const favAddLabel = tr('Добавить в избранное');
  const favRemoveLabel = tr('Убрать из избранного');
  const removeLabel = tr('Удалить');
  const sendTpl = tr('Отправить «{0}»');

  for (const item of visibleItems) {
    const tile = document.createElement('div');
    tile.className = 'sticker-tile';

    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'sticker-send';
    send.dataset.stickerSend = item.id;
    const sendTitle = sendTpl.replace('{0}', item.name);
    send.title = sendTitle;
    send.setAttribute('aria-label', sendTitle);

    const image = document.createElement('img');
    image.src =
      item.url && item.src ? item.src : `octo-sticker://thumb/${encodeURIComponent(item.id)}`;
    image.alt = item.name;
    image.draggable = false;
    image.loading = 'lazy';
    image.addEventListener('error', () => {
      image.remove();
      const fallback = document.createElement('span');
      fallback.className = 'sticker-fallback';
      fallback.textContent = (item.name || '?').slice(0, 1).toUpperCase();
      send.append(fallback);
    });
    send.append(image);

    const fav = document.createElement('button');
    fav.type = 'button';
    fav.className = 'sticker-fav';
    fav.dataset.stickerFav = item.id;
    fav.setAttribute('aria-pressed', String(Boolean(item.favorite)));
    const favLabel = item.favorite ? favRemoveLabel : favAddLabel;
    fav.title = favLabel;
    fav.setAttribute('aria-label', favLabel);
    fav.appendChild(buildStickerIcon('star', Boolean(item.favorite)));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'sticker-remove';
    remove.dataset.stickerRemove = item.id;
    remove.title = removeLabel;
    remove.setAttribute('aria-label', removeLabel);
    remove.appendChild(buildStickerIcon('close'));

    tile.append(send, fav, remove);
    el.stickerPopoverGrid.append(tile);
  }
}

let activePluginsSignature = '';
let pluginToolbarSignature = '';
let pluginStatusWidgetSignature = '';

function renderPluginStatusWidgets(summary) {
  const container = el.pluginStatusWidgets;
  if (!container) return;
  const plugins = summary || state.plugins || {};
  const list =
    state.safeMode === true
      ? []
      : Array.isArray(plugins.statusWidgets)
        ? plugins.statusWidgets
        : [];
  const sig = list
    .map(
      (w) =>
        `${w.id}:${w.text}:${w.tooltip}:${w.iconType}:${w.iconValue}:${w.tone}:${w.progress ?? ''}`,
    )
    .join('|');
  if (sig === pluginStatusWidgetSignature) return;
  pluginStatusWidgetSignature = sig;
  container.replaceChildren();
  container.classList.toggle('is-group-empty', list.length === 0);

  for (const w of list) {
    const pill = document.createElement('button');
    pill.type = 'button';
    const toneClass =
      w.tone === 'accent' || w.tone === 'success' || w.tone === 'warning' || w.tone === 'error'
        ? ` is-${w.tone}`
        : '';
    pill.className = `plugin-status-pill${toneClass}`;
    pill.dataset.pluginStatusWidget = w.id;
    pill.title = w.tooltip || w.text || '';
    pill.setAttribute('aria-label', w.tooltip || w.text || '');
    pill.setAttribute('data-i18n-skip', '');

    if (w.iconType === 'preset' && window.octoUiCore?.buildSvgIcon) {
      const iconWrap = document.createElement('span');
      iconWrap.className = 'plugin-status-icon';
      const svg = window.octoUiCore.buildSvgIcon(w.iconValue || 'sparkle');
      if (svg) iconWrap.append(svg);
      pill.append(iconWrap);
    } else if (w.iconValue) {
      const iconWrap = document.createElement('span');
      iconWrap.className = 'plugin-status-icon';
      iconWrap.setAttribute('data-i18n-skip', '');
      iconWrap.textContent = w.iconValue;
      pill.append(iconWrap);
    }

    const textEl = document.createElement('span');
    textEl.className = 'plugin-status-text';
    textEl.setAttribute('data-i18n-skip', '');
    textEl.textContent = w.text || '';
    pill.append(textEl);

    if (typeof w.progress === 'number' && Number.isFinite(w.progress)) {
      const bar = document.createElement('span');
      bar.className = 'plugin-status-progress';
      bar.style.width = `${Math.max(0, Math.min(100, w.progress))}%`;
      pill.append(bar);
    }

    pill.addEventListener('click', (event) => {
      event.stopPropagation();
      api.cmd(w.id);
    });

    container.append(pill);
  }
}

function renderPluginToolbar(summary) {
  const container = el.pluginToolsGroup;
  if (!container) return;
  const plugins = summary || state.plugins || {};
  const list =
    state.safeMode === true
      ? []
      : Array.isArray(plugins.toolbarButtons)
        ? plugins.toolbarButtons
        : [];
  const sig = list
    .map(
      (btn) =>
        `${btn.id}:${btn.title}:${btn.iconType}:${btn.iconValue}:${btn.badge}:${btn.active ? 1 : 0}`,
    )
    .join('|');
  if (sig === pluginToolbarSignature) return;
  pluginToolbarSignature = sig;
  container.replaceChildren();
  container.classList.toggle('is-group-empty', list.length === 0);

  for (const btn of list) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `icon-btn plugin-tool-btn${btn.active ? ' is-on' : ''}`;
    button.dataset.pluginToolbarBtn = btn.id;
    button.title = btn.title;
    button.setAttribute('aria-label', btn.title);
    button.setAttribute('aria-pressed', String(Boolean(btn.active)));
    button.setAttribute('data-i18n-skip', '');

    if (btn.iconType === 'preset' && window.octoUiCore?.buildSvgIcon) {
      const svg = window.octoUiCore.buildSvgIcon(btn.iconValue || 'puzzle');
      if (svg) button.append(svg);
    } else if (btn.iconType === 'data' && btn.iconValue) {
      const img = document.createElement('img');
      img.className = 'plugin-tool-icon-img';
      img.src = btn.iconValue;
      img.alt = '';
      img.draggable = false;
      button.append(img);
    } else {
      const span = document.createElement('span');
      span.className = 'plugin-tool-icon-text';
      span.setAttribute('aria-hidden', 'true');
      span.setAttribute('data-i18n-skip', '');
      span.textContent = btn.iconValue || '•';
      button.append(span);
    }

    if (btn.badge) {
      const badge = document.createElement('span');
      badge.className = 'plugin-tool-badge';
      badge.setAttribute('data-i18n-skip', '');
      badge.textContent = btn.badge;
      button.append(badge);
    }

    button.addEventListener('click', (event) => {
      event.stopPropagation();
      api.cmd(btn.id);
    });

    container.append(button);
  }
}

/**
 * Быстрая боковая панель плагинов справа под кнопкой в шапке:
 * показывает установленные плагины (сначала включённые), их переключатели,
 * быстрые действия и единый баннер безопасного режима.
 */
function renderActivePlugins(summary) {
  const plugins = summary || state.plugins || {};
  const safeMode = state.safeMode === true;
  const rawItems = Array.isArray(plugins.items) ? plugins.items : [];
  const items = [
    ...rawItems.filter((item) => item.enabled),
    ...rawItems.filter((item) => !item.enabled),
  ];
  const enabledCount = rawItems.filter((item) => item.enabled).length;
  const rows = Array.isArray(plugins.rows) ? plugins.rows : [];
  const commands = Array.isArray(plugins.commands) ? plugins.commands : [];

  el.pluginsPopoverCount.textContent = enabledCount ? String(enabledCount) : '';
  el.pluginsPopoverEmpty.hidden = items.length > 0;

  const signature = `${safeMode ? 'safe' : 'ok'}#${items
    .map(
      (item) =>
        `${item.id}:${item.enabled ? 1 : 0}:${item.dev ? 1 : 0}:${item.version}:${item.error}:${item.icon ? item.icon.length : 0}`,
    )
    .join('|')}#${rows.map((row) => `${row.id}:${row.label}:${row.pluginId}`).join('|')}#${commands
    .map((command) => `${command.id}:${command.title}:${command.pluginId}`)
    .join('|')}`;
  if (signature === activePluginsSignature) return;
  activePluginsSignature = signature;
  el.pluginsPopoverList.replaceChildren();

  if (safeMode && items.length > 0) {
    const banner = document.createElement('div');
    banner.className = 'plugins-safe-banner';
    const text = document.createElement('p');
    text.className = 'plugins-safe-text';
    text.textContent = 'Безопасный режим: плагины и свой код отключены';
    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'plugins-safe-btn';
    exitBtn.dataset.safeModeExit = '1';
    exitBtn.textContent = 'Выйти из безопасного режима';
    banner.append(text, exitBtn);
    el.pluginsPopoverList.append(banner);
  }

  for (const item of items) {
    const card = document.createElement('section');
    card.className = `active-plugin${item.enabled ? '' : ' is-disabled'}`;

    const head = document.createElement('header');
    head.className = 'active-plugin-head';

    const icon = document.createElement('div');
    icon.className = 'active-plugin-icon';
    if (typeof item.icon === 'string' && item.icon.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.src = item.icon;
      img.alt = '';
      icon.append(img);
    } else {
      const label = String(item.name || item.id || '?').trim();
      icon.textContent = label.slice(0, 1) || '?';
      icon.dataset.i18nSkip = '1';
    }
    head.append(icon);

    const meta = document.createElement('div');
    meta.className = 'active-plugin-meta';

    const name = document.createElement('span');
    name.className = 'active-plugin-name';
    name.textContent = item.name;
    name.dataset.i18nSkip = '1';
    meta.append(name);

    const sub = document.createElement('div');
    sub.className = 'active-plugin-sub';
    if (item.error) {
      const errBadge = document.createElement('span');
      errBadge.className = 'active-plugin-badge is-error';
      errBadge.textContent = 'ошибка';
      sub.append(errBadge);
    } else if (item.dev) {
      const devBadge = document.createElement('span');
      devBadge.className = 'active-plugin-badge';
      devBadge.textContent = 'dev';
      devBadge.dataset.i18nSkip = '1';
      sub.append(devBadge);
    } else if (item.version) {
      const ver = document.createElement('span');
      ver.className = 'active-plugin-ver';
      ver.textContent = `v${item.version}`;
      ver.dataset.i18nSkip = '1';
      sub.append(ver);
    }
    meta.append(sub);
    head.append(meta);

    const toggle = document.createElement('span');
    toggle.className = 'switch switch--sm';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('tabindex', '0');
    toggle.setAttribute('aria-checked', String(item.enabled === true));
    toggle.setAttribute('aria-label', `Включить или выключить «${item.name}»`);
    toggle.dataset.quickPluginToggle = item.id;
    head.append(toggle);

    card.append(head);

    const actions =
      item.enabled && !safeMode
        ? [
            ...rows
              .filter((row) => row.pluginId === item.id)
              .map((row) => ({ id: row.id, label: row.label, description: row.description })),
            ...commands
              .filter((command) => command.pluginId === item.id)
              .map((command) => ({
                id: command.id,
                label: command.title,
                description: command.description,
              })),
          ]
        : [];

    if (actions.length > 0) {
      const actionList = document.createElement('div');
      actionList.className = 'active-plugin-actions';
      for (const action of actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'active-plugin-action';
        button.dataset.pluginAction = action.id;
        button.dataset.i18nSkip = '1';
        if (action.description) button.title = action.description;
        button.textContent = action.label;
        actionList.append(button);
      }
      card.append(actionList);
    }

    el.pluginsPopoverList.append(card);
  }
}

function renderCosmetics(list) {
  const items = Array.isArray(list) ? list : [];
  const signature = items
    .map((item) => `${item.id}:${item.experimental ? '1' : '0'}:${item.hint || ''}`)
    .join('|');

  if (signature !== cosmeticsSignature) {
    cosmeticsSignature = signature;
    el.panelCosmetics.replaceChildren();
    if (el.panelExperimental) el.panelExperimental.replaceChildren();

    for (const item of items) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'panel-row';
      row.dataset.cosmetic = item.id;
      row.setAttribute('role', 'switch');
      row.setAttribute('aria-checked', 'false');

      const label = document.createElement('span');
      label.className = 'panel-row-label';
      label.textContent = item.label;

      const toggle = document.createElement('span');
      toggle.className = 'switch';
      toggle.setAttribute('aria-hidden', 'true');

      if (item.hint) {
        row.classList.add('panel-row--hinted');
        const sub = document.createElement('span');
        sub.className = 'panel-row-sub';
        sub.textContent = item.hint;
        row.append(label, toggle, sub);
      } else {
        row.append(label, toggle);
      }
      const target =
        item.experimental && el.panelExperimental ? el.panelExperimental : el.panelCosmetics;
      target.append(row);
    }
  }

  for (const item of items) {
    const container =
      item.experimental && el.panelExperimental ? el.panelExperimental : el.panelCosmetics;
    const row = [...container.children].find((node) => node.dataset.cosmetic === item.id);
    if (row) row.setAttribute('aria-checked', String(Boolean(item.enabled)));
  }
}

let rainbowPresetsBuilt = false;

let downloadsSignature = '';

function downloadStatus(entry) {
  switch (entry.state) {
    case 'progressing':
      return entry.totalBytes > 0 ? `${entry.percent} %` : '…';
    case 'queued':
      return 'В очереди';
    case 'paused':
      return 'Пауза';
    case 'completed':
      return 'готово';
    case 'cancelled':
      return 'отменено';
    default:
      return 'ошибка';
  }
}

function renderDownloads(list) {
  const downloads = Array.isArray(list) ? list : [];
  el.downloadsEmpty.hidden = downloads.length > 0;

  const signature = `${state.language || 'ru'}#${downloads
    .map((entry) => `${entry.id}:${entry.state}:${entry.percent}`)
    .join('|')}`;
  if (signature === downloadsSignature) return;
  downloadsSignature = signature;

  el.panelDownloads.replaceChildren();

  for (const entry of downloads) {
    const row = document.createElement('div');
    row.className = 'download-row';

    const name = document.createElement('span');
    name.className = 'download-name';
    name.dataset.i18nSkip = '1';
    name.textContent = entry.name;
    name.title = entry.name;

    const meta = document.createElement('span');
    meta.className = 'download-meta';
    meta.textContent = downloadStatus(entry);

    row.append(name, meta);

    if (entry.state === 'progressing') {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'download-action';
      cancel.dataset.downloadCancel = entry.id;
      cancel.title = 'Отменить';
      cancel.setAttribute('aria-label', `Отменить загрузку ${entry.name}`);
      cancel.innerHTML =
        '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l8 8M14 6l-8 8"/></svg>';
      row.append(cancel);
    } else if (entry.state === 'completed') {
      const show = document.createElement('button');
      show.type = 'button';
      show.className = 'download-action';
      show.dataset.downloadShow = entry.id;
      show.title = 'Показать в папке';
      show.setAttribute('aria-label', `Показать ${entry.name} в папке`);
      show.innerHTML =
        '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.2h14M4.4 5.2h4l1.2 1.4h6a1.4 1.4 0 0 1 1.4 1.4v6.6a1.4 1.4 0 0 1-1.4 1.4H4.4A1.4 1.4 0 0 1 3 14.6V6.6a1.4 1.4 0 0 1 1.4-1.4z"/></svg>';
      row.append(show);
    }

    el.panelDownloads.append(row);
  }
}

let drawerBounceWasOpen = false;
let drawerBounceRaf = 0;

// Тот же отскок, что у мини-чата: easeOutBack c1=1.2, 340мс, старт от стенки.
function animateDrawerIn() {
  const pop = el.popover;
  if (!pop) return;
  if (drawerBounceRaf) cancelAnimationFrame(drawerBounceRaf);
  const reduced =
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement?.dataset.lowSpec === 'true';
  if (reduced) {
    pop.style.transform = '';
    return;
  }
  const DURATION_MS = 340;
  const C1 = 1.2;
  // Базовая CSS-анимация поповера перекрывает inline-трансформ — глушим её на время отскока.
  pop.style.animation = 'none';
  const start = performance.now();
  const apply = (t) => {
    const e = 1 + (C1 + 1) * Math.pow(t - 1, 3) + C1 * Math.pow(t - 1, 2);
    pop.style.transform = `translateX(${(1 - e) * 100}%)`;
  };
  apply(0);
  const step = (now) => {
    const t = Math.min(1, (now - start) / DURATION_MS);
    apply(t);
    if (t < 1) {
      drawerBounceRaf = requestAnimationFrame(step);
    } else {
      drawerBounceRaf = 0;
      pop.style.transform = '';
      // animation НЕ возвращаем: popover-in перезапустилась бы и дровер мигнул в конце.
      // Сброс inline-стилей — в renderPopovers, когда дровер закрыт.
    }
  };
  drawerBounceRaf = requestAnimationFrame(step);
}

function renderPopovers() {
  const active =
    state.popover === 'stickers' || state.popover === 'plugins' || state.popover === 'agent'
      ? state.popover
      : null;
  const hidden = !active || state.pip || state.chromeHidden;
  const isDrawer = active === 'plugins' || active === 'agent';

  el.popover.hidden = hidden;
  el.popover.classList.toggle('is-plugins-drawer', !hidden && isDrawer);
  const drawerOpen = !hidden && isDrawer;
  if (drawerOpen && !drawerBounceWasOpen) animateDrawerIn();
  if (!drawerOpen) {
    if (drawerBounceRaf) {
      cancelAnimationFrame(drawerBounceRaf);
      drawerBounceRaf = 0;
    }
    // Дровер закрыт (или видны стикеры): сбрасываем inline-стили скрыто/штатно,
    // чтобы следующая CSS-анимация поповера не перезапускалась в момент финиша отскока.
    el.popover.style.transform = '';
    el.popover.style.animation = '';
  }
  drawerBounceWasOpen = drawerOpen;
  el.popover.classList.toggle('is-agent-drawer', !hidden && active === 'agent');
  el.popover.classList.toggle(
    'is-wide',
    !hidden && active === 'agent' && Boolean(state.aiAgent?.wideDrawer),
  );
  el.stickerPopover.hidden = active !== 'stickers';
  el.pluginsPopover.hidden = active !== 'plugins';
  if (el.agentPopover) el.agentPopover.hidden = active !== 'agent';

  if (el.btnStickers) {
    el.btnStickers.classList.toggle('is-on', active === 'stickers');
    el.btnStickers.setAttribute('aria-pressed', String(active === 'stickers'));
  }
  el.btnPluginsActive.classList.toggle('is-on', active === 'plugins');
  el.btnPluginsActive.setAttribute('aria-pressed', String(active === 'plugins'));
  if (el.btnAgent) {
    el.btnAgent.classList.toggle('is-on', active === 'agent');
    el.btnAgent.setAttribute('aria-pressed', String(active === 'agent'));
  }
}
