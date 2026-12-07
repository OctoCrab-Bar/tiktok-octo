'use strict';

/**
 * Менеджер плагинов.
 *
 * Renderer не решает, что и как устанавливать: он рисует состояние из main и
 * отправляет действия. Диалоги подтверждения, скачивание, проверки и запись
 * файлов остаются в main-процессе, поэтому интерфейс нельзя «обойти» из DevTools.
 */

(() => {
  const api = window.octoPlugins;
  const $ = (id) => document.getElementById(id);

  const el = {
    panel: $('pluginsPanel'),
    body: $('pluginsPanel')?.querySelector('.plugins-body'),
    content: $('pluginsContent'),
    version: $('pluginsVersion'),
    btnClose: $('btnPluginsClose'),
    btnFolder: $('btnFolder'),
    btnInstallUrl: $('btnInstallUrl'),
    urlBar: $('pluginsUrlBar'),
    urlInput: $('pluginsUrlInput'),
    btnInstallUrlSubmit: $('btnInstallUrlSubmit'),
    btnInstallUrlCancel: $('btnInstallUrlCancel'),
    toast: $('pluginsToast'),
    sidebarTitle: $('pluginsSidebarTitle'),
    btnReloadDev: $('btnReloadDev'),
    btnRefreshLibrary: $('btnRefreshLibrary'),
    installedList: $('installedList'),
    installedEmpty: $('installedEmpty'),
    badgeInstalled: $('badgeInstalled'),
    badgeLibraryUpdates: $('badgeLibraryUpdates'),
    libraryToolbar: $('pluginsLibraryToolbar'),
    librarySearch: $('pluginsLibrarySearch'),
    btnUpdateAll: $('btnUpdateAll'),
    libraryList: $('pluginsLibraryList'),
    librarySidebarEmpty: $('pluginsLibrarySidebarEmpty'),
    pluginDetail: $('pluginDetail'),
    libraryDetail: $('pluginsLibraryDetail'),
    settingsView: $('pluginsSettingsView'),
    dropOverlay: $('pluginsDropOverlay'),
    libraryStateStage: $('pluginsLibraryStateStage'),
    libraryStateTitle: $('pluginsLibraryStateTitle'),
    libraryStateDesc: $('pluginsLibraryStateDesc'),
    btnRetryLibrary: $('btnRetryLibrary'),
    telegramPanel: $('telegramPanel'),
  };

  let state = {
    version: '',
    settings: {},
    catalog: {
      status: 'idle',
      updatedAt: '',
      fetchedAt: 0,
      error: '',
      warnings: [],
      sources: [],
      plugins: [],
    },
    installed: [],
    updates: [],
    busy: null,
    info: {},
  };
  let info = {};
  let activeCategory = 'installed';
  let selectedId = null;
  let selectedLibraryId = null;
  let libraryQuery = '';
  let activeDetailTab = 'overview';
  let toastTimer = null;
  let rendered = false;
  let dirtyWhileHidden = false;
  let shouldResetDetailScroll = false;
  const logBuffers = new Map();
  const logFilters = new Map();

  // --- Мелкие DOM-помощники ---------------------------------------------------

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function makeButton(label, className, action, payload = {}, extra = {}) {
    const button = node('button', className);
    button.type = 'button';
    if (extra.icon) button.append(svgIcon(extra.icon));
    button.append(node('span', '', label));
    if (action) button.dataset.act = action;
    if (payload.id) button.dataset.id = payload.id;
    if (payload.url) button.dataset.url = payload.url;
    if (extra.disabled) button.disabled = true;
    if (extra.title) button.title = extra.title;
    return button;
  }

  function activeLocale() {
    const loc =
      (window.octoI18n && typeof window.octoI18n.locale === 'function'
        ? window.octoI18n.locale()
        : '') ||
      document.documentElement?.lang ||
      'ru';
    return String(loc || 'ru');
  }

  function translateText(text) {
    return window.octoI18n && typeof window.octoI18n.translate === 'function'
      ? window.octoI18n.translate(text)
      : text;
  }

  function normalizeHexColor(raw, fallback = '#8c84a9') {
    const val = String(raw || '').trim();
    if (/^#[0-9a-f]{6}$/i.test(val)) return val.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(val)) {
      return `#${val[1]}${val[1]}${val[2]}${val[2]}${val[3]}${val[3]}`.toLowerCase();
    }
    if (/^#[0-9a-f]{4}$/i.test(val)) {
      return `#${val[1]}${val[1]}${val[2]}${val[2]}${val[3]}${val[3]}`.toLowerCase();
    }
    if (/^#[0-9a-f]{8}$/i.test(val)) return val.slice(0, 7).toLowerCase();
    return fallback;
  }

  function formatDate(value) {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return '';
    try {
      return new Intl.DateTimeFormat(activeLocale(), {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date);
    } catch {
      return date.toLocaleString();
    }
  }

  function formatBytes(value) {
    const bytes = Math.max(0, Number(value) || 0);
    if (!bytes) return '—';
    if (bytes < 1024) return `${bytes} Б`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  }

  function svgIcon(kind) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const addPath = (d) => {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      svg.append(p);
    };
    if (kind === 'download') {
      addPath('M10 3.5v8');
      addPath('m6.8 8.4 3.2 3.2 3.2-3.2');
      addPath('M4 14.5v1a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-1');
    } else if (kind === 'update') {
      addPath('M10 14.5v-8');
      addPath('m6.8 9.6 3.2-3.2 3.2 3.2');
      addPath('M4 5.5v-1A1.5 1.5 0 0 1 5.5 3h9A1.5 1.5 0 0 1 16 4.5v1');
    } else if (kind === 'reload') {
      addPath('M16.2 10a6.2 6.2 0 1 1-1.8-4.4L16.2 7.2');
      addPath('M16.2 3.8v3.4h-3.4');
    } else if (kind === 'trash') {
      addPath('M4.5 5.8h11');
      addPath('M8 5.8V4.2a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.6');
      addPath('m6 5.8.6 9.5a1.2 1.2 0 0 0 1.2 1.1h4.4a1.2 1.2 0 0 0 1.2-1.1l.6-9.5');
    } else if (kind === 'preview') {
      addPath('M2.6 10s2.8-4.5 7.4-4.5S17.4 10 17.4 10s-2.8 4.5-7.4 4.5S2.6 10 2.6 10Z');
      addPath('M10 11.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Z');
    } else if (kind === 'arrow-left') {
      addPath('M15 10H5');
      addPath('m9 6-4 4 4 4');
    } else {
      addPath('m5.2 10.2 3.2 3.2 6.4-6.4');
    }
    return svg;
  }

  function showToast(text, error = false) {
    if (!el.toast) return;
    el.toast.textContent = text;
    el.toast.classList.toggle('toast--error', Boolean(error));
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 3000);
  }

  const READ_ONLY_ACTIONS = new Set([
    'refreshCatalog',
    'logs',
    'openDocs',
    'openRules',
    'openFolder',
    'openTelegram',
    'openHomepage',
    'openDevTools',
    'openPluginDataFolder',
    'copyAiGuide',
  ]);

  async function run(action, payload = {}) {
    if (state.busy && !READ_ONLY_ACTIONS.has(action)) {
      showToast('Дождитесь окончания текущей операции');
      return { ok: false };
    }
    try {
      const result = await api.action(action, payload);
      if (!result || result.ok !== true) {
        if (!result?.cancelled && !result?.canceled) {
          showToast(result?.error || 'Не удалось выполнить действие', true);
        }
      }
      return result || { ok: false };
    } catch (err) {
      showToast(err.message, true);
      return { ok: false, error: err.message };
    }
  }

  // --- Общие элементы интерфейса ----------------------------------------------

  function isRenderableIconUrl(value) {
    if (typeof value !== 'string') return false;
    const url = value.trim();
    return (
      url.startsWith('data:image/') ||
      url.startsWith('https://') ||
      /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):/.test(url)
    );
  }

  function pluginIcon(item, className = 'plugin-detail-icon') {
    const icon = node('div', className);
    const name = String(item.name || item.id || '?').trim();
    const fallbackLetter = name.slice(0, 1) || '?';
    if (isRenderableIconUrl(item.icon)) {
      const image = document.createElement('img');
      image.src = item.icon.trim();
      image.alt = '';
      image.addEventListener('error', () => {
        icon.textContent = fallbackLetter;
        icon.dataset.i18nSkip = '1';
      });
      icon.append(image);
      return icon;
    }
    icon.textContent = fallbackLetter;
    icon.dataset.i18nSkip = '1';
    return icon;
  }

  function pill(text, kind = '', skipI18n = false) {
    const badge = node('span', `pill${kind ? ` pill--${kind}` : ''}`, text);
    if (skipI18n) badge.dataset.i18nSkip = '1';
    return badge;
  }

  function permissionChips(permissions, container) {
    const list = Array.isArray(permissions) ? permissions : [];
    if (!list.length) {
      container.append(node('span', 'chip', 'без дополнительных разрешений'));
      return;
    }
    for (const permission of list) {
      container.append(node('span', `chip chip--${permission.risk}`, permission.label));
    }
  }

  function sourcePill(record) {
    if (record.dev) return pill('разработка', 'warn');
    if (record.source === 'registry') return pill('каталог');
    if (record.source === 'url') return pill('ссылка');
    return pill('файл');
  }

  function statusKind(record) {
    if (record.lastError) return 'error';
    if (record.active) return 'active';
    if (record.enabled) return 'stopped';
    return 'off';
  }

  function statusPill(record) {
    if (record.active) return pill('работает', 'ok');
    if (record.enabled) return pill('остановлен', 'warn');
    return pill('выключен');
  }

  function createSwitch({ checked, ariaLabel, disabled = false }) {
    const toggle = node('span', 'switch switch--sm');
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('tabindex', disabled ? '-1' : '0');
    toggle.setAttribute('aria-checked', String(Boolean(checked)));
    if (ariaLabel) toggle.setAttribute('aria-label', ariaLabel);
    if (disabled) toggle.setAttribute('aria-disabled', 'true');
    return toggle;
  }

  // --- Список плагинов слева --------------------------------------------------

  function sidebarRow(record) {
    const selected = record.id === selectedId;
    const row = node('div', `plugin-row${selected ? ' is-selected' : ''}`);
    row.dataset.pluginId = record.id;

    const btn = node('button', 'plugin-row-btn');
    btn.type = 'button';
    btn.dataset.selectPlugin = record.id;
    btn.setAttribute('aria-current', selected ? 'true' : 'false');

    btn.append(pluginIcon(record, 'plugin-row-icon'));

    const textWrap = node('span', 'plugin-row-text');
    const nameEl = node('span', 'plugin-row-name', record.name);
    nameEl.dataset.i18nSkip = '1';
    textWrap.append(nameEl);

    const sub = node('span', 'plugin-row-sub');
    sub.append(node('span', `status-dot status-dot--${statusKind(record)}`));
    const ver = node('span', '', `v${record.version}`);
    ver.dataset.i18nSkip = '1';
    sub.append(ver);
    if (record.dev) {
      sub.append(node('span', 'plugin-row-tag', 'dev'));
    } else if (record.cosmetic) {
      sub.append(node('span', 'plugin-row-tag', 'косметика'));
    }
    textWrap.append(sub);
    btn.append(textWrap);

    const toggle = createSwitch({
      checked: record.enabled === true,
      ariaLabel: `Включить или выключить «${record.name}»`,
      disabled: Boolean(state.busy),
    });
    toggle.dataset.act = 'enable';
    toggle.dataset.id = record.id;

    row.append(btn, toggle);
    return row;
  }

  // --- Вкладки деталей выбранного плагина -------------------------------------

  function addPermissionsDetail(container, record) {
    const block = node('div', 'detail-block');
    const head = node('div', 'detail-block-head');
    head.append(node('h4', '', 'Разрешения'));
    if (record.hasPermissionOverrides) {
      head.append(
        makeButton(
          'Сбросить по умолчанию',
          'ghost perm-reset',
          'resetPermissions',
          { id: record.id },
          { disabled: Boolean(state.busy) },
        ),
      );
    }
    block.append(head);

    const list = node('div', 'permission-list');
    const items = Array.isArray(record.allPermissions) ? record.allPermissions : [];
    for (const permission of items) {
      const row = node('div', `permission-toggle-row${permission.enabled ? ' is-enabled' : ''}`);
      row.dataset.permRow = '';
      row.dataset.id = record.id;
      row.dataset.perm = permission.id;

      const infoWrap = node('div', 'permission-toggle-info');
      const titleRow = node('div', 'permission-toggle-head');
      titleRow.append(
        node(
          'span',
          `chip${permission.enabled ? ` chip--${permission.risk}` : ''}`,
          permission.label,
        ),
      );
      if (permission.requested) {
        titleRow.append(pill('из манифеста'));
      }
      infoWrap.append(titleRow);
      infoWrap.append(node('span', 'permission-text', permission.description));

      const toggle = createSwitch({
        checked: permission.enabled === true,
        ariaLabel: permission.label,
      });
      toggle.dataset.permToggle = '';
      toggle.dataset.id = record.id;
      toggle.dataset.perm = permission.id;

      row.append(infoWrap, toggle);
      list.append(row);
    }
    block.append(list);
    block.append(
      node(
        'p',
        'permission-baseline',
        'Базовые возможности (интерфейс, хранилище, уведомления) доступны всегда.',
      ),
    );
    container.append(block);
  }

  function formatLogEntry(item) {
    const time = item.at ? new Date(item.at).toLocaleTimeString(activeLocale()) : '--:--:--';
    const level = item.level && item.level !== 'log' ? `[${item.level}] ` : '';
    const msg = item.message ?? item.text ?? '';
    return `[${time}] ${level}${msg}`.trim();
  }

  function logsText(logs, filterLevel = 'all') {
    const items = Array.isArray(logs) ? logs : [];
    const filtered =
      filterLevel && filterLevel !== 'all'
        ? items.filter((item) => (item.level || 'log') === filterLevel)
        : items;
    if (!filtered.length) return translateText('Логов пока нет');
    return filtered.map(formatLogEntry).join('\n');
  }

  function syncLogBuffer(id, logs) {
    if (Array.isArray(logs)) {
      logBuffers.set(id, logs.slice(-200));
    }
    return logBuffers.get(id) || [];
  }

  function appendLogEntry(id, entry) {
    if (!id || !entry) return;
    const prev = logBuffers.get(id) || [];
    const next = [...prev, entry].slice(-200);
    logBuffers.set(id, next);
    if (el.panel && !el.panel.hidden) {
      updateLogs(id, next);
    }
  }

  function updateLogs(id, logs) {
    const list = logs !== undefined ? syncLogBuffer(id, logs) : logBuffers.get(id) || [];
    const filterLevel = logFilters.get(id) || 'all';
    for (const pre of document.querySelectorAll('pre[data-plugin-logs]')) {
      if (pre.dataset.pluginLogs !== id) continue;
      const nearBottom = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 28;
      pre.textContent = logsText(list, filterLevel);
      if (nearBottom) pre.scrollTop = pre.scrollHeight;
    }
  }

  function addLogsDetail(container, record) {
    const block = node('div', 'detail-block detail-block--logs');
    const head = node('div', 'detail-block-head');
    head.append(node('h4', '', 'Логи'));

    const toolbar = node('div', 'logs-toolbar');
    const filter = node('select', 'select panel-select logs-filter-select');
    filter.setAttribute('aria-label', 'Фильтр логов');
    filter.dataset.logFilter = record.id;
    const currentFilter = logFilters.get(record.id) || 'all';
    for (const [val, label] of [
      ['all', 'Все'],
      ['log', 'Log'],
      ['warn', 'Warn'],
      ['error', 'Error'],
    ]) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      opt.selected = val === currentFilter;
      filter.append(opt);
    }

    const refresh = makeButton('Обновить', 'ghost', 'logs', { id: record.id });
    refresh.classList.add('log-refresh');
    const copyBtn = makeButton('Копировать', 'ghost setting-mini-btn', 'copyLogs', {
      id: record.id,
    });
    const clearBtn = makeButton('Очистить', 'ghost setting-mini-btn', 'clearLogs', {
      id: record.id,
    });
    toolbar.append(filter, refresh, copyBtn, clearBtn);
    head.append(toolbar);
    block.append(head);

    const list = syncLogBuffer(record.id, record.logs);
    const pre = node('pre', 'plugin-logs', logsText(list, currentFilter));
    pre.dataset.pluginLogs = record.id;
    pre.dataset.i18nSkip = '1';
    block.append(pre);
    container.append(block);
  }

  function addHistoryDetail(container, record) {
    const history = Array.isArray(record.history) ? record.history : [];
    if (!history.length) return;
    const block = node('div', 'detail-block');
    block.append(node('h4', '', 'История версий'));
    for (const item of history) {
      const row = node('div', 'version-row');
      const text = node('div', 'version-text');
      const ver = node('strong', '', `v${item.version}`);
      ver.dataset.i18nSkip = '1';
      text.append(ver);
      if (item.installedAt) {
        const metaEl = node('small', '', formatDate(item.installedAt));
        metaEl.dataset.i18nSkip = '1';
        text.append(metaEl);
      }
      row.append(text);
      const button = makeButton('Откатить', 'ghost setting-mini-btn', 'rollback', {
        id: record.id,
      });
      button.dataset.version = item.version;
      row.append(button);
      block.append(row);
    }
    container.append(block);
  }

  function addScreenshotsDetail(container, record) {
    const shots = (Array.isArray(record.screenshots) ? record.screenshots : []).filter(
      isRenderableIconUrl,
    );
    if (!shots.length) return;
    const block = node('div', 'detail-block');
    block.append(node('h4', '', 'Скриншоты'));
    const row = node('div', 'catalog-shots');
    for (const src of shots.slice(0, 4)) {
      const image = document.createElement('img');
      image.src = src;
      image.alt = '';
      image.loading = 'lazy';
      row.append(image);
    }
    block.append(row);
    container.append(block);
  }

  function matchesShowIf(setting, valuesMap) {
    const cond = setting.showIf;
    if (!cond || !cond.key) return true;
    const current = valuesMap[cond.key];
    if (Object.hasOwn(cond, 'equals')) return current === cond.equals;
    if (Object.hasOwn(cond, 'notEquals')) return current !== cond.notEquals;
    return true;
  }

  function addSettingsDetail(container, record) {
    if (!record.settings?.length) return;
    const block = node('div', 'detail-block');
    const headRow = node('div', 'detail-block-head');
    headRow.append(node('h4', '', 'Настройки'));
    headRow.append(
      makeButton('Сбросить', 'ghost setting-mini-btn', 'resetPluginSettings', { id: record.id }),
    );
    block.append(headRow);

    const valuesMap = Object.fromEntries(record.settings.map((s) => [s.key, s.value]));
    const fields = node('div', 'settings-fields');
    for (const setting of record.settings) {
      if (!matchesShowIf(setting, valuesMap)) continue;

      if (setting.type === 'section') {
        const sec = node('div', 'setting-section-block');
        const secTitle = node('h5', 'setting-section-title', setting.title);
        secTitle.dataset.i18nSkip = '1';
        sec.append(secTitle);
        if (setting.description) {
          const secDesc = node('small', 'setting-desc', setting.description);
          secDesc.dataset.i18nSkip = '1';
          sec.append(secDesc);
        }
        fields.append(sec);
        continue;
      }

      const row = node('div', 'setting-control');
      const head = node('div', 'setting-label-wrap');
      const labelEl = node('label', '', setting.title);
      labelEl.dataset.i18nSkip = '1';
      head.append(labelEl);
      if (setting.description) {
        const descEl = node('small', 'setting-desc', setting.description);
        descEl.dataset.i18nSkip = '1';
        head.append(descEl);
      }
      row.append(head);
      const common = {
        'data-setting': '',
        'data-id': record.id,
        'data-key': setting.key,
        'data-type': setting.type,
      };

      if (setting.type === 'boolean') {
        const toggle = createSwitch({
          checked: setting.value === true,
          ariaLabel: setting.title,
        });
        toggle.dataset.settingToggle = '';
        toggle.dataset.id = record.id;
        toggle.dataset.key = setting.key;
        row.append(toggle);
      } else if (setting.type === 'select') {
        const select = node('select', 'select');
        for (const key of Object.keys(common)) select.setAttribute(key, common[key]);
        for (const option of setting.options || []) {
          const item = document.createElement('option');
          item.value = option.value;
          item.textContent = option.label;
          item.selected = option.value === setting.value;
          select.append(item);
        }
        row.append(select);
      } else if (setting.type === 'range') {
        const wrap = node('div', 'setting-range-wrap');
        const input = document.createElement('input');
        input.type = 'range';
        input.min = String(setting.min ?? 0);
        input.max = String(setting.max ?? 100);
        input.step = String(setting.step ?? 1);
        const val = setting.value ?? setting.default ?? 0;
        input.value = String(val);
        for (const key of Object.keys(common)) input.setAttribute(key, common[key]);
        const unit = setting.unit ? ` ${setting.unit}` : '';
        const badge = node('span', 'setting-range-value', `${val}${unit}`);
        badge.dataset.rangeValue = `${record.id}:${setting.key}`;
        badge.dataset.unit = unit;
        badge.dataset.i18nSkip = '1';
        wrap.append(input, badge);
        row.append(wrap);
      } else if (setting.type === 'tags') {
        row.classList.add('setting-control--stack');
        const wrap = node('div', 'setting-tags-wrap');
        const tags = Array.isArray(setting.value) ? setting.value : [];
        const chips = node('div', 'setting-tags-chips');
        tags.forEach((tag, idx) => {
          const chip = node('span', 'setting-tag-chip');
          const txt = node('span', '', tag);
          txt.dataset.i18nSkip = '1';
          const rm = node('button', 'setting-tag-remove', '×');
          rm.type = 'button';
          rm.setAttribute('aria-label', 'Удалить');
          rm.dataset.act = 'tagRemove';
          rm.dataset.id = record.id;
          rm.dataset.key = setting.key;
          rm.dataset.index = String(idx);
          chip.append(txt, rm);
          chips.append(chip);
        });
        wrap.append(chips);

        const maxItems = Number(setting.maxItems) || 50;
        if (tags.length < maxItems) {
          const inputRow = node('div', 'setting-tags-input-row');
          const input = document.createElement('input');
          input.className = 'text-input';
          input.type = 'text';
          input.maxLength = 64;
          input.placeholder = setting.placeholder || 'Добавить значение…';
          input.dataset.tagInput = setting.key;
          input.dataset.id = record.id;
          const addBtn = makeButton('Добавить', 'ghost setting-mini-btn', 'tagAdd', {
            id: record.id,
          });
          addBtn.dataset.key = setting.key;
          inputRow.append(input, addBtn);
          wrap.append(inputRow);
        }
        row.append(wrap);
      } else if (setting.type === 'number') {
        const input = document.createElement('input');
        input.className = 'text-input';
        input.type = 'number';
        input.min = String(setting.min);
        input.max = String(setting.max);
        input.step = String(setting.step);
        input.value = String(setting.value);
        for (const key of Object.keys(common)) input.setAttribute(key, common[key]);
        row.append(input);
      } else if (setting.type === 'color') {
        const input = document.createElement('input');
        input.type = 'color';
        input.value = normalizeHexColor(setting.value || setting.default, '#8c84a9');
        for (const key of Object.keys(common)) input.setAttribute(key, common[key]);
        row.append(input);
      } else if (setting.type === 'textarea') {
        row.classList.add('setting-control--stack');
        const textarea = document.createElement('textarea');
        textarea.className = 'text-area';
        textarea.rows = 3;
        textarea.maxLength = setting.maxLength || 4000;
        if (setting.placeholder) textarea.placeholder = setting.placeholder;
        textarea.value = String(setting.value ?? '');
        for (const key of Object.keys(common)) textarea.setAttribute(key, common[key]);
        row.append(textarea);
      } else if (setting.type === 'secret') {
        row.classList.add('setting-control--stack');
        const wrap = node('div', 'setting-secret-wrap');
        const input = document.createElement('input');
        input.className = 'text-input';
        input.type = 'password';
        input.autocomplete = 'off';
        input.maxLength = setting.maxLength || 4096;
        input.placeholder = setting.hasValue
          ? 'Сохранено (введите новое значение)'
          : setting.placeholder || 'Введите значение…';
        input.dataset.secretInput = setting.key;
        input.dataset.id = record.id;
        const saveBtn = makeButton('Сохранить', 'ghost setting-mini-btn', 'secretSave', {
          id: record.id,
        });
        saveBtn.dataset.key = setting.key;
        wrap.append(input, saveBtn);
        if (setting.hasValue) {
          const clearBtn = makeButton('Очистить', 'ghost setting-mini-btn', 'secretClear', {
            id: record.id,
          });
          clearBtn.dataset.key = setting.key;
          wrap.append(clearBtn);
        }
        row.append(wrap);
      } else if (setting.type === 'action') {
        const btn = makeButton(
          setting.buttonLabel || setting.title,
          'ghost setting-mini-btn',
          'settingAction',
          {
            id: record.id,
          },
        );
        btn.dataset.key = setting.key;
        row.append(btn);
      } else {
        const input = document.createElement('input');
        input.className = 'text-input';
        input.type = 'text';
        input.maxLength = setting.maxLength || 1000;
        if (setting.placeholder) input.placeholder = setting.placeholder;
        input.value = String(setting.value ?? '');
        for (const key of Object.keys(common)) input.setAttribute(key, common[key]);
        row.append(input);
      }

      fields.append(row);
    }

    block.append(fields);
    container.append(block);
  }

  function addInfoRow(grid, text, skipValue = false, label = '') {
    const item = node('div', 'plugin-info-item');
    if (label) {
      item.append(node('span', 'plugin-info-label', label));
      const val = node('span', 'plugin-info-value', text);
      if (skipValue) val.dataset.i18nSkip = '1';
      item.append(val);
    } else {
      const single = node('span', 'plugin-info-single', text);
      if (skipValue) single.dataset.i18nSkip = '1';
      item.append(single);
    }
    grid.append(item);
  }

  function addOverviewDetail(container, record) {
    const descEl = node('p', 'plugin-detail-desc', record.description || 'Без описания.');
    if (record.description) descEl.dataset.i18nSkip = '1';
    container.append(descEl);

    addScreenshotsDetail(container, record);

    const permBlock = node('div', 'detail-block');
    const permHead = node('div', 'detail-block-head');
    permHead.append(node('h4', '', 'Разрешения'));
    const jumpBtn = node('button', 'ghost perm-reset', 'Настроить разрешения');
    jumpBtn.type = 'button';
    jumpBtn.dataset.jumpTab = 'permissions';
    permHead.append(jumpBtn);
    permBlock.append(permHead);

    const chips = node('div', 'chips');
    permissionChips(record.permissions, chips);
    permBlock.append(chips);
    container.append(permBlock);

    const aboutBlock = node('div', 'detail-block');
    aboutBlock.append(node('h4', '', 'О плагине'));
    const grid = node('div', 'plugin-info-grid');
    addInfoRow(grid, record.sourceLabel || record.source || 'файл', false, 'Источник');
    if (record.dev && record.devDir) {
      addInfoRow(grid, record.devDir, true, 'Папка');
    }
    if (record.updateSourceLabel) {
      addInfoRow(grid, record.updateSourceLabel, true, 'Обновления');
    }
    addInfoRow(grid, record.license || 'UNLICENSED', true, 'Лицензия');
    addInfoRow(grid, record.minAppVersion || '0.0.0', true, 'Минимальная версия');
    if (record.secretsCount) {
      addInfoRow(grid, `Секретов сохранено: ${record.secretsCount}`);
    }
    if (record.networkHosts?.length) {
      addInfoRow(grid, record.networkHosts.join(', '), true, 'Сетевые хосты');
    }
    if (record.installedAt) {
      addInfoRow(grid, formatDate(record.installedAt), true, 'Установлен');
    }
    const resources = record.resources;
    if (resources) {
      const fmtSize = (value) => {
        const bytes = Number(value) || 0;
        if (bytes >= 1024 * 1024) {
          const mb = bytes / 1024 / 1024;
          return `${mb >= 10 || Number.isInteger(mb) ? Math.round(mb) : mb.toFixed(1)} МБ`;
        }
        return `${Math.round(bytes / 1024)} КБ`;
      };
      addInfoRow(
        grid,
        `Хранилище: ${fmtSize(resources.storageBytes)} из ${fmtSize(resources.storageLimit)}`,
      );
      if (resources.hasFilesAccess || resources.filesCount > 0 || resources.filesBytes > 0) {
        addInfoRow(
          grid,
          `Файлы плагина: ${fmtSize(resources.filesBytes)} из ${fmtSize(resources.filesLimit)} (файлов: ${resources.filesCount})`,
        );
      }
      addInfoRow(grid, `Команды: ${resources.commands} из ${resources.commandsLimit}`);
      addInfoRow(grid, `Строки панели: ${resources.rows} из ${resources.rowsLimit}`);
      addInfoRow(
        grid,
        `Скрипт страницы: таймаут ${Math.round((resources.scriptTimeoutMs || 0) / 1000)} с`,
      );
    }
    if (record.updatedAt) {
      addInfoRow(grid, formatDate(record.updatedAt), true, 'Обновлён');
    }
    aboutBlock.append(grid);

    if (!record.dev) {
      const autoRow = node('div', 'plugins-settings-row');
      const autoInfo = node('div', 'plugins-settings-row-info');
      autoInfo.append(node('strong', '', 'Автообновление'));
      autoRow.append(autoInfo);
      const controls = node('div', 'logs-toolbar');
      const autoSwitch = createSwitch({
        checked: record.autoUpdate !== false,
        ariaLabel: 'Автообновление',
      });
      autoSwitch.dataset.act = 'pluginAutoUpdate';
      autoSwitch.dataset.id = record.id;
      controls.append(autoSwitch);
      if (record.hasUpdateSource) {
        controls.append(
          makeButton('Проверить обновления', 'ghost setting-mini-btn', 'checkPluginUpdate', {
            id: record.id,
          }),
        );
      }
      autoRow.append(controls);
      aboutBlock.append(autoRow);
    }

    if (
      record.homepage ||
      record.sourceCode ||
      resources?.hasFilesAccess ||
      resources?.filesCount > 0
    ) {
      const links = node('div', 'plugin-info-links');
      if (resources?.hasFilesAccess || resources?.filesCount > 0 || resources?.filesBytes > 0) {
        links.append(
          makeButton('Открыть папку файлов', 'ghost setting-mini-btn', 'openPluginDataFolder', {
            id: record.id,
          }),
        );
        if (resources.filesCount > 0 || resources.filesBytes > 0) {
          links.append(
            makeButton('Очистить файлы', 'ghost setting-mini-btn', 'clearPluginFiles', {
              id: record.id,
            }),
          );
        }
      }
      if (record.homepage) {
        links.append(
          makeButton('Сайт', 'ghost setting-mini-btn', 'home', { url: record.homepage }),
        );
      }
      if (record.sourceCode) {
        links.append(
          makeButton('Исходники', 'ghost setting-mini-btn', 'home', { url: record.sourceCode }),
        );
      }
      aboutBlock.append(links);
    }
    container.append(aboutBlock);

    addHistoryDetail(container, record);
  }

  function renderDetail(record) {
    if (!el.pluginDetail) return;
    if (!record) {
      el.pluginDetail.hidden = true;
      el.pluginDetail.replaceChildren();
      return;
    }
    el.pluginDetail.hidden = false;

    const prevBody = el.pluginDetail.querySelector('.plugin-detail-body');
    const prevScroll = prevBody && !shouldResetDetailScroll ? prevBody.scrollTop : 0;
    shouldResetDetailScroll = false;

    const head = node('header', 'plugin-detail-head');
    head.append(pluginIcon(record, 'plugin-detail-icon'));

    const titleWrap = node('div', 'plugin-detail-title-wrap');
    const titleRow = node('div', 'plugin-detail-title-row');
    const title = node('h2', 'plugin-detail-title', record.name);
    title.dataset.i18nSkip = '1';
    titleRow.append(title);
    titleRow.append(pill(`v${record.version}`, '', true));
    titleRow.append(sourcePill(record));
    if (record.cosmetic) titleRow.append(pill('косметика', 'ok'));
    titleRow.append(statusPill(record));
    titleWrap.append(titleRow);

    const authorLine = node('p', 'plugin-detail-author');
    const authorSpan = node('span', '', record.author?.name || 'неизвестный автор');
    if (record.author?.name) authorSpan.dataset.i18nSkip = '1';
    const licenseSpan = node('span', '', record.license || 'UNLICENSED');
    licenseSpan.dataset.i18nSkip = '1';
    authorLine.append(authorSpan, ' · ', licenseSpan);
    titleWrap.append(authorLine);
    head.append(titleWrap);

    const actions = node('div', 'plugin-detail-actions');
    if (record.update) {
      actions.append(
        makeButton(
          `Обновить до v${record.update.version}`,
          'primary',
          'update',
          { id: record.id },
          {
            icon: 'update',
            disabled: Boolean(state.busy) || record.update.incompatible,
            title: record.update.incompatible
              ? `Нужен TikTok Octo ${record.update.minAppVersion} или новее`
              : '',
          },
        ),
      );
    }
    if (record.cosmetic && !record.enabled) {
      actions.append(
        makeButton(
          'Превью',
          'ghost',
          'preview',
          { id: record.id },
          { icon: 'preview', disabled: Boolean(state.busy) },
        ),
      );
    }
    const canDevTools = record.dev || state.settings?.developerMode === true;
    if (record.enabled) {
      if (canDevTools && record.active) {
        actions.append(
          makeButton(
            'DevTools',
            'ghost',
            'devtools',
            { id: record.id },
            { disabled: Boolean(state.busy) },
          ),
        );
        for (const win of record.openWindows || []) {
          const btn = makeButton(
            `DevTools: ${win.id}`,
            'ghost',
            'devtools',
            { id: record.id },
            { disabled: Boolean(state.busy) },
          );
          btn.dataset.windowId = win.id;
          actions.append(btn);
        }
      }
      actions.append(
        makeButton(
          'Перезагрузить',
          'ghost',
          'reload',
          { id: record.id },
          { icon: 'reload', disabled: Boolean(state.busy) },
        ),
      );
    }
    if (record.dev) {
      actions.append(
        makeButton(
          'Собрать .octoplugin',
          'ghost',
          'packDev',
          { id: record.id },
          { disabled: Boolean(state.busy) },
        ),
      );
    }
    actions.append(
      makeButton(
        record.dev ? 'Удалить нельзя' : 'Удалить',
        record.dev ? 'ghost' : 'danger',
        record.dev ? '' : 'remove',
        { id: record.id },
        {
          icon: record.dev ? '' : 'trash',
          disabled: record.dev || Boolean(state.busy),
          title: record.dev ? 'Папка разработки' : '',
        },
      ),
    );
    head.append(actions);

    const fragments = [head];
    if (record.lastError) {
      fragments.push(node('div', 'card-banner', record.lastError));
    }
    if (record.update) {
      const updBanner = node('div', 'card-banner card-banner--info');
      const updTitle = node('strong', '', `Доступно обновление до v${record.update.version}`);
      updBanner.append(updTitle);
      if (record.update.incompatible) {
        updBanner.append(
          ' · ',
          node('span', '', `Нужен TikTok Octo ${record.update.minAppVersion} или новее`),
        );
      } else if (record.update.changelog) {
        const note = node('p', 'card-banner-note', record.update.changelog);
        note.dataset.i18nSkip = '1';
        updBanner.append(note);
      }
      fragments.push(updBanner);
    }

    const allPerms = Array.isArray(record.allPermissions) ? record.allPermissions : [];
    const enabledPermsCount = allPerms.filter((item) => item.enabled).length;
    const tabsSpec = [{ id: 'overview', label: 'Обзор' }];
    if (record.settings?.length) {
      tabsSpec.push({ id: 'settings', label: 'Настройки' });
    }
    tabsSpec.push({
      id: 'permissions',
      label: 'Разрешения',
      count: `${enabledPermsCount}/${allPerms.length}`,
    });
    tabsSpec.push({ id: 'logs', label: 'Логи' });

    if (!tabsSpec.some((tab) => tab.id === activeDetailTab)) {
      activeDetailTab = 'overview';
    }

    const tabsBar = node('div', 'plugin-tabs');
    tabsBar.setAttribute('role', 'tablist');
    tabsBar.setAttribute('aria-label', 'Вкладки плагина');
    for (const tab of tabsSpec) {
      const btn = node('button', 'plugin-tab');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.dataset.detailTab = tab.id;
      const isSelected = tab.id === activeDetailTab;
      btn.setAttribute('aria-selected', String(isSelected));
      if (isSelected) btn.classList.add('is-active');
      btn.append(node('span', '', tab.label));
      if (tab.count) {
        const count = node('span', 'plugin-tab-count', tab.count);
        count.dataset.i18nSkip = '1';
        btn.append(count);
      }
      tabsBar.append(btn);
    }
    fragments.push(tabsBar);

    const body = node('div', 'plugin-detail-body');
    body.setAttribute('role', 'tabpanel');
    if (activeDetailTab === 'permissions') {
      addPermissionsDetail(body, record);
    } else if (activeDetailTab === 'settings') {
      addSettingsDetail(body, record);
    } else if (activeDetailTab === 'logs') {
      addLogsDetail(body, record);
    } else {
      addOverviewDetail(body, record);
    }
    fragments.push(body);

    el.pluginDetail.replaceChildren(...fragments);
    body.scrollTop = prevScroll;
  }

  // --- Библиотека плагинов ----------------------------------------------------

  function filteredLibraryItems() {
    const items = Array.isArray(state.catalog?.plugins) ? state.catalog.plugins : [];
    const query = libraryQuery.trim().toLowerCase();
    if (!query) return items;
    return items.filter((item) => {
      const hay = [
        item.name,
        item.id,
        item.description,
        item.author?.name,
        ...(item.categories || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(query);
    });
  }

  function libraryRow(item) {
    const selected = item.id === selectedLibraryId;
    const row = node('div', `plugin-row${selected ? ' is-selected' : ''}`);
    row.dataset.libraryId = item.id;

    const btn = node('button', 'plugin-row-btn');
    btn.type = 'button';
    btn.dataset.selectLibrary = item.id;
    btn.setAttribute('aria-current', selected ? 'true' : 'false');
    btn.append(pluginIcon(item, 'plugin-row-icon'));

    const textWrap = node('span', 'plugin-row-text');
    const nameEl = node('span', 'plugin-row-name', item.name);
    nameEl.dataset.i18nSkip = '1';
    textWrap.append(nameEl);

    const sub = node('span', 'plugin-row-sub');
    const ver = node('span', '', `v${item.version}`);
    ver.dataset.i18nSkip = '1';
    sub.append(ver);
    if (item.update) {
      sub.append(node('span', 'plugin-row-tag plugin-row-tag--update', 'обновление'));
    } else if (item.installedVersion) {
      sub.append(node('span', 'plugin-row-tag', 'установлен'));
    } else if (item.author?.name) {
      const authorTag = node('span', 'plugin-row-tag', item.author.name);
      authorTag.dataset.i18nSkip = '1';
      sub.append(authorTag);
    }
    textWrap.append(sub);
    btn.append(textWrap);
    row.append(btn);

    const isItemBusy =
      state.busy && state.busy.id === item.id && ['install', 'update'].includes(state.busy.scope);

    if (item.update) {
      const act = node('button', 'library-row-action library-row-action--update');
      act.type = 'button';
      act.dataset.act = 'libUpdate';
      act.dataset.id = item.id;
      act.title = `Обновить до v${item.update.version}`;
      act.setAttribute('aria-label', `Обновить «${item.name}» до ${item.update.version}`);
      act.disabled = Boolean(state.busy) || item.update.incompatible;
      act.append(svgIcon('update'));
      row.append(act);
    } else if (!item.installedVersion) {
      const act = node('button', 'library-row-action');
      act.type = 'button';
      act.dataset.act = 'libInstall';
      act.dataset.id = item.id;
      act.title = item.compatible ? 'Установить' : `Нужен TikTok Octo ${item.minAppVersion}`;
      act.setAttribute('aria-label', `Установить «${item.name}»`);
      act.disabled = Boolean(state.busy) || !item.compatible || isItemBusy;
      act.append(svgIcon('download'));
      row.append(act);
    } else {
      const done = node('span', 'library-row-installed');
      done.title = 'Установлен';
      done.setAttribute('aria-label', 'Установлен');
      done.append(svgIcon('check'));
      row.append(done);
    }

    return row;
  }

  function renderLibraryDetail(item) {
    if (!el.libraryDetail) return;
    if (!item) {
      el.libraryDetail.hidden = true;
      el.libraryDetail.replaceChildren();
      return;
    }
    el.libraryDetail.hidden = false;

    const prevBody = el.libraryDetail.querySelector('.plugin-detail-body');
    const prevScroll = prevBody && !shouldResetDetailScroll ? prevBody.scrollTop : 0;
    shouldResetDetailScroll = false;

    const head = node('header', 'plugin-detail-head');
    head.append(pluginIcon(item, 'plugin-detail-icon'));

    const titleWrap = node('div', 'plugin-detail-title-wrap');
    const titleRow = node('div', 'plugin-detail-title-row');
    const title = node('h2', 'plugin-detail-title', item.name);
    title.dataset.i18nSkip = '1';
    titleRow.append(title);
    titleRow.append(pill(`v${item.version}`, '', true));
    if (item.update) {
      titleRow.append(pill('обновление', 'warn'));
    } else if (item.installedVersion) {
      titleRow.append(pill('установлен', 'ok'));
    }
    if (!item.compatible) {
      titleRow.append(pill('несовместим', 'error'));
    }
    titleWrap.append(titleRow);

    const authorLine = node('p', 'plugin-detail-author');
    const authorSpan = node('span', '', item.author?.name || 'неизвестный автор');
    if (item.author?.name) authorSpan.dataset.i18nSkip = '1';
    const licenseSpan = node('span', '', item.license || 'UNLICENSED');
    licenseSpan.dataset.i18nSkip = '1';
    const sizeSpan = node('span', '', formatBytes(item.size));
    sizeSpan.dataset.i18nSkip = '1';
    authorLine.append(authorSpan, ' · ', licenseSpan, ' · ', sizeSpan);
    titleWrap.append(authorLine);
    head.append(titleWrap);

    const actions = node('div', 'plugin-detail-actions');
    if (item.update) {
      actions.append(
        makeButton(
          `Обновить до v${item.update.version}`,
          'primary',
          'libUpdate',
          { id: item.id },
          {
            icon: 'update',
            disabled: Boolean(state.busy) || item.update.incompatible,
            title: item.update.incompatible
              ? `Нужен TikTok Octo ${item.update.minAppVersion} или новее`
              : '',
          },
        ),
      );
    } else if (!item.installedVersion) {
      actions.append(
        makeButton(
          'Установить',
          'primary',
          'libInstall',
          { id: item.id },
          {
            icon: 'download',
            disabled: Boolean(state.busy) || !item.compatible,
            title: item.compatible ? '' : `Нужен TikTok Octo ${item.minAppVersion} или новее`,
          },
        ),
      );
    } else {
      actions.append(
        makeButton(
          'Открыть в установленных',
          'ghost',
          'openInstalled',
          { id: item.id },
          { icon: 'arrow-left' },
        ),
      );
    }
    head.append(actions);

    const fragments = [head];
    if (!item.compatible) {
      fragments.push(
        node(
          'div',
          'card-banner',
          `Для этого плагина нужен TikTok Octo ${item.minAppVersion} или новее.`,
        ),
      );
    } else if (item.update) {
      const infoBanner = node('div', 'card-banner card-banner--info');
      infoBanner.append(
        node(
          'span',
          '',
          `Установлена версия v${item.installedVersion}. Доступна v${item.update.version}.`,
        ),
      );
      fragments.push(infoBanner);
    }

    const body = node('div', 'plugin-detail-body');
    const desc = node('p', 'plugin-detail-desc', item.description || 'Без описания.');
    if (item.description) desc.dataset.i18nSkip = '1';
    body.append(desc);

    if (item.changelog) {
      const changeBlock = node('div', 'detail-block');
      changeBlock.append(node('h4', '', 'Что нового'));
      const changeText = node('p', 'plugin-detail-desc', item.changelog);
      changeText.dataset.i18nSkip = '1';
      changeBlock.append(changeText);
      body.append(changeBlock);
    }

    const permBlock = node('div', 'detail-block');
    permBlock.append(node('h4', '', 'Разрешения'));
    const chips = node('div', 'chips');
    permissionChips(item.permissions, chips);
    permBlock.append(chips);
    body.append(permBlock);

    const aboutBlock = node('div', 'detail-block');
    aboutBlock.append(node('h4', '', 'О плагине'));
    const grid = node('div', 'plugin-info-grid');
    addInfoRow(grid, item.id, true, 'Идентификатор');
    addInfoRow(grid, item.license || 'UNLICENSED', true, 'Лицензия');
    addInfoRow(grid, item.minAppVersion || '0.0.0', true, 'Минимальная версия');
    addInfoRow(grid, formatBytes(item.size), false, 'Размер');
    if (item.publishedAt) {
      addInfoRow(grid, formatDate(item.publishedAt), true, 'Опубликован');
    }
    if (item.networkHosts?.length) {
      addInfoRow(grid, item.networkHosts.join(', '), true, 'Сетевые хосты');
    }
    aboutBlock.append(grid);

    if (item.homepage || item.sourceCode) {
      const links = node('div', 'plugin-info-links');
      if (item.homepage) {
        links.append(makeButton('Сайт', 'ghost setting-mini-btn', 'home', { url: item.homepage }));
      }
      if (item.sourceCode) {
        links.append(
          makeButton('Исходники', 'ghost setting-mini-btn', 'home', { url: item.sourceCode }),
        );
      }
      aboutBlock.append(links);
    }
    body.append(aboutBlock);
    fragments.push(body);

    el.libraryDetail.replaceChildren(...fragments);
    body.scrollTop = prevScroll;
  }

  function renderLibraryStage(filteredItems) {
    if (!el.libraryStateStage) return;
    const cat = state.catalog || {};
    const hasItems = filteredItems.length > 0;
    if (hasItems) {
      el.libraryStateStage.hidden = true;
      return;
    }
    el.libraryStateStage.hidden = false;
    const isLoading = cat.status === 'loading' || cat.status === 'idle';
    const isError = cat.status === 'error';
    if (el.libraryStateTitle) {
      if (isLoading) el.libraryStateTitle.textContent = 'Библиотека плагинов';
      else if (isError) el.libraryStateTitle.textContent = 'Не удалось загрузить библиотеку';
      else if (libraryQuery.trim()) el.libraryStateTitle.textContent = 'Ничего не найдено';
      else el.libraryStateTitle.textContent = 'Библиотека плагинов пуста';
    }
    if (el.libraryStateDesc) {
      if (isLoading) {
        el.libraryStateDesc.textContent = 'Загружаем список плагинов с GitHub…';
      } else if (isError) {
        el.libraryStateDesc.textContent =
          cat.error || 'Проверьте подключение к сети и попробуйте снова.';
      } else if (libraryQuery.trim()) {
        el.libraryStateDesc.textContent = 'Попробуйте изменить запрос поиска.';
      } else {
        el.libraryStateDesc.textContent = 'На сервере пока нет доступных плагинов.';
      }
    }
    if (el.btnRetryLibrary) {
      el.btnRetryLibrary.hidden = isLoading || Boolean(libraryQuery.trim());
    }
  }

  function renderLibrary() {
    const items = filteredLibraryItems();
    if (!items.some((item) => item.id === selectedLibraryId)) {
      selectedLibraryId = items[0]?.id || null;
    }

    const prevScroll = el.libraryList ? el.libraryList.scrollTop : 0;
    if (el.libraryList) {
      el.libraryList.replaceChildren(...items.map(libraryRow));
      el.libraryList.scrollTop = prevScroll;
    }

    if (el.librarySidebarEmpty) {
      const loading = state.catalog?.status === 'loading' || state.catalog?.status === 'idle';
      el.librarySidebarEmpty.hidden = items.length > 0 || loading;
    }

    const updatesCount = (state.updates || []).filter((item) => !item.incompatible).length;
    if (el.btnUpdateAll) {
      el.btnUpdateAll.hidden = updatesCount === 0;
      el.btnUpdateAll.disabled = Boolean(state.busy);
      el.btnUpdateAll.textContent =
        updatesCount > 0 ? `Обновить всё (${updatesCount})` : 'Обновить всё';
    }

    const selectedItem = items.find((item) => item.id === selectedLibraryId) || null;
    renderLibraryDetail(selectedItem);
    renderLibraryStage(items);
  }

  function renderSettingsView() {
    if (!el.settingsView) return;
    const cfg = state.settings || {};

    const updBlock = node('div', 'detail-block');
    const updHead = node('div', 'detail-block-head');
    updHead.append(node('h4', '', 'Обновления'));
    updHead.append(
      makeButton(
        'Проверить обновления',
        'ghost setting-mini-btn',
        'checkUpdates',
        {},
        {
          disabled: Boolean(state.busy),
        },
      ),
    );
    updBlock.append(updHead);

    const updFields = node('div', 'settings-fields');

    const autoRow = node('div', 'setting-control');
    const autoInfo = node('div', 'setting-label-wrap');
    autoInfo.append(
      node('label', '', 'Автообновление плагинов'),
      node(
        'small',
        'setting-desc',
        'Безопасные обновления без расширения прав устанавливаются автоматически',
      ),
    );
    const autoSwitch = createSwitch({
      checked: cfg.autoUpdate !== false,
      ariaLabel: 'Автообновление плагинов',
    });
    autoSwitch.dataset.act = 'toggleAppSetting';
    autoSwitch.dataset.key = 'autoUpdate';
    autoRow.append(autoInfo, autoSwitch);
    updFields.append(autoRow);

    const intervalRow = node('div', 'setting-control');
    const intervalInfo = node('div', 'setting-label-wrap');
    intervalInfo.append(node('label', '', 'Период проверки'));
    const intervalSelect = node('select', 'select panel-select');
    intervalSelect.setAttribute('aria-label', 'Период проверки');
    intervalSelect.dataset.appSelect = 'updateIntervalHours';
    const currentInterval = Number(cfg.updateIntervalHours ?? 6);
    for (const [val, label] of [
      [0, 'Вручную'],
      [1, 'Каждый час'],
      [6, 'Каждые 6 часов'],
      [24, 'Раз в сутки'],
    ]) {
      const opt = document.createElement('option');
      opt.value = String(val);
      opt.textContent = label;
      opt.selected = currentInterval === val;
      intervalSelect.append(opt);
    }
    intervalRow.append(intervalInfo, intervalSelect);
    updFields.append(intervalRow);

    const regRow = node('div', 'setting-control setting-control--stack');
    const regInfo = node('div', 'setting-label-wrap');
    regInfo.append(
      node('label', '', 'Дополнительные каталоги (до 3)'),
      node('small', 'setting-desc', 'Сторонние JSON-каталоги по HTTPS'),
    );
    regRow.append(regInfo);

    const regUrls = Array.isArray(cfg.registryUrls) ? cfg.registryUrls : [];
    if (regUrls.length) {
      const list = node('div', 'plugins-path-list');
      for (const url of regUrls) {
        const item = node('div', 'plugins-path-item');
        const txt = node('span', 'plugins-path-text', url);
        txt.dataset.i18nSkip = '1';
        const rm = makeButton('Удалить', 'ghost setting-mini-btn', 'removeRegistryUrl');
        rm.dataset.url = url;
        item.append(txt, rm);
        list.append(item);
      }
      regRow.append(list);
    }
    if (regUrls.length < 3) {
      const addRow = node('div', 'plugins-inline-add');
      const input = document.createElement('input');
      input.type = 'url';
      input.className = 'text-input';
      input.id = 'addRegistryUrlInput';
      input.placeholder = 'https://example.com/registry.json';
      const addBtn = makeButton('Добавить', 'ghost setting-mini-btn', 'addRegistryUrl');
      addRow.append(input, addBtn);
      regRow.append(addRow);
    }
    updFields.append(regRow);
    updBlock.append(updFields);

    const devBlock = node('div', 'detail-block');
    const devHead = node('div', 'detail-block-head');
    const devTitleWrap = node('div', 'setting-label-wrap');
    devTitleWrap.append(
      node('h4', '', 'Режим разработчика'),
      node('small', 'setting-desc', 'DevTools для всех плагинов и локальные папки разработки'),
    );
    const devSwitch = createSwitch({
      checked: cfg.developerMode === true,
      ariaLabel: 'Режим разработчика',
    });
    devSwitch.dataset.act = 'toggleAppSetting';
    devSwitch.dataset.key = 'developerMode';
    devHead.append(devTitleWrap, devSwitch);
    devBlock.append(devHead);

    const devFields = node('div', 'settings-fields');
    const devDirs = Array.isArray(cfg.devDirs) ? cfg.devDirs : [];
    if (devDirs.length) {
      const dirsRow = node('div', 'setting-control setting-control--stack');
      const dirsList = node('div', 'plugins-path-list');
      for (const dir of devDirs) {
        const item = node('div', 'plugins-path-item');
        const txt = node('span', 'plugins-path-text', dir);
        txt.dataset.i18nSkip = '1';
        const rm = makeButton('Отключить', 'ghost setting-mini-btn', 'removeDevFolder');
        rm.dataset.dir = dir;
        item.append(txt, rm);
        dirsList.append(item);
      }
      dirsRow.append(dirsList);
      devFields.append(dirsRow);
    }

    const createRow = node('div', 'setting-control setting-control--stack');
    const nameRow = node('div', 'plugins-inline-add');
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'text-input';
    nameInput.id = 'newPluginNameInput';
    nameInput.placeholder = 'Название нового плагина';
    nameRow.append(
      nameInput,
      makeButton('Создать плагин', 'ghost setting-mini-btn', 'createPluginTemplate'),
    );
    createRow.append(nameRow);
    devFields.append(createRow);
    devBlock.append(devFields);

    const devActions = node('div', 'plugins-settings-actions');
    devActions.append(
      makeButton('Подключить папку', 'plugins-btn plugins-btn--tonal', 'addDevFolder'),
      makeButton('Скопировать API для AI', 'plugins-btn plugins-btn--outlined', 'copyAiGuide'),
    );
    devBlock.append(devActions);

    el.settingsView.replaceChildren(updBlock, devBlock);
    window.octoEnhanceSelects?.(el.settingsView);
  }

  function switchCategory(nextCat) {
    const target =
      nextCat === 'library' ? 'library' : nextCat === 'settings' ? 'settings' : 'installed';
    if (activeCategory === target) return;
    activeCategory = target;
    shouldResetDetailScroll = true;
    render();
    if (target === 'library' && (!state.catalog?.status || state.catalog.status === 'idle')) {
      run('refreshCatalog', { silent: true, force: false });
    }
  }

  // --- Общая отрисовка --------------------------------------------------------

  function renderInstalled() {
    const records = state.installed || [];
    if (!records.some((record) => record.id === selectedId)) {
      selectedId = records[0]?.id || null;
      shouldResetDetailScroll = true;
    }

    const prevListScroll = el.installedList ? el.installedList.scrollTop : 0;
    if (el.installedList) {
      el.installedList.replaceChildren(...records.map(sidebarRow));
      el.installedList.scrollTop = prevListScroll;
    }

    const selectedRecord = records.find((record) => record.id === selectedId) || null;
    if (activeCategory === 'installed') {
      if (el.installedEmpty) el.installedEmpty.hidden = records.length > 0;
      if (el.telegramPanel) el.telegramPanel.hidden = records.length > 0;
      renderDetail(selectedRecord);
    } else {
      if (el.installedEmpty) el.installedEmpty.hidden = true;
      if (el.telegramPanel) el.telegramPanel.hidden = true;
      renderDetail(null);
    }
  }

  function captureActiveField() {
    const active = document.activeElement;
    if (!active || !el.panel || !el.panel.contains(active)) return null;
    if (!(active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return null;
    let selector = '';
    if (active.id) selector = `#${window.CSS.escape(active.id)}`;
    else if (active.dataset.tagInput && active.dataset.id) {
      selector = `[data-tag-input="${window.CSS.escape(active.dataset.tagInput)}"][data-id="${window.CSS.escape(active.dataset.id)}"]`;
    } else if (active.dataset.secretInput && active.dataset.id) {
      selector = `[data-secret-input="${window.CSS.escape(active.dataset.secretInput)}"][data-id="${window.CSS.escape(active.dataset.id)}"]`;
    } else if (active.hasAttribute('data-setting') && active.dataset.id && active.dataset.key) {
      selector = `[data-setting][data-id="${window.CSS.escape(active.dataset.id)}"][data-key="${window.CSS.escape(active.dataset.key)}"]`;
    }
    if (!selector) return null;
    return {
      selector,
      value: active.value,
      selStart: typeof active.selectionStart === 'number' ? active.selectionStart : null,
      selEnd: typeof active.selectionEnd === 'number' ? active.selectionEnd : null,
    };
  }

  function restoreActiveField(snapshot) {
    if (!snapshot || !el.panel) return;
    const next = el.panel.querySelector(snapshot.selector);
    if (!next || next.disabled) return;
    if (next.value !== snapshot.value) next.value = snapshot.value;
    next.focus({ preventScroll: true });
    if (
      snapshot.selStart !== null &&
      snapshot.selEnd !== null &&
      typeof next.setSelectionRange === 'function'
    ) {
      try {
        next.setSelectionRange(snapshot.selStart, snapshot.selEnd);
      } catch {
        /* input type (number/range/color) не поддерживает selectionRange */
      }
    }
  }

  function render() {
    if (el.version) {
      el.version.textContent = `v${state.version || '—'}`;
    }
    if (el.panel && el.panel.hidden) {
      dirtyWhileHidden = true;
      return;
    }
    const activeField = captureActiveField();
    dirtyWhileHidden = false;
    rendered = true;
    const dir = state.info?.pluginDir || info.pluginDir || '';
    if (el.btnFolder) {
      el.btnFolder.title = dir ? `Папка плагинов: ${dir}` : 'Папка плагинов';
    }

    const records = state.installed || [];
    const updatesCount = (state.updates || []).filter((item) => !item.incompatible).length;
    if (el.badgeInstalled) {
      el.badgeInstalled.hidden = records.length === 0;
      el.badgeInstalled.textContent = String(records.length);
    }
    if (el.badgeLibraryUpdates) {
      el.badgeLibraryUpdates.hidden = updatesCount === 0;
      el.badgeLibraryUpdates.textContent = String(updatesCount);
    }

    const isLibrary = activeCategory === 'library';
    const isSettings = activeCategory === 'settings';
    for (const chip of el.panel?.querySelectorAll('[data-manager-cat]') || []) {
      const active = chip.dataset.managerCat === activeCategory;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-selected', String(active));
    }

    if (el.body) el.body.classList.toggle('plugins-body--single', isSettings);
    if (el.sidebarTitle) {
      el.sidebarTitle.textContent = isLibrary ? 'Библиотека плагинов' : 'Установленные';
    }
    if (el.btnReloadDev) el.btnReloadDev.hidden = isLibrary || isSettings;
    if (el.btnRefreshLibrary) {
      el.btnRefreshLibrary.hidden = !isLibrary;
      el.btnRefreshLibrary.classList.toggle('is-spinning', state.catalog?.status === 'loading');
      el.btnRefreshLibrary.disabled = state.catalog?.status === 'loading';
    }
    if (el.libraryToolbar) el.libraryToolbar.hidden = !isLibrary;
    if (el.installedList) el.installedList.hidden = isLibrary || isSettings;
    if (el.libraryList) el.libraryList.hidden = !isLibrary;
    if (!isLibrary && el.librarySidebarEmpty) el.librarySidebarEmpty.hidden = true;
    if (!isLibrary && el.libraryDetail) el.libraryDetail.hidden = true;
    if (!isLibrary && el.libraryStateStage) el.libraryStateStage.hidden = true;
    if (el.settingsView) el.settingsView.hidden = !isSettings;

    renderInstalled();
    if (isLibrary) renderLibrary();
    if (isSettings) renderSettingsView();
    restoreActiveField(activeField);
  }

  // --- События ----------------------------------------------------------------

  el.panel?.addEventListener('click', async (event) => {
    const catBtn = event.target.closest('[data-manager-cat]');
    if (catBtn) {
      switchCategory(catBtn.dataset.managerCat || 'installed');
      return;
    }

    const selectBtn = event.target.closest('[data-select-plugin]');
    if (selectBtn) {
      const nextId = selectBtn.dataset.selectPlugin || '';
      if (nextId && nextId !== selectedId) {
        selectedId = nextId;
        shouldResetDetailScroll = true;
        render();
      }
      return;
    }

    const selectLibBtn = event.target.closest('[data-select-library]');
    if (selectLibBtn) {
      const nextId = selectLibBtn.dataset.selectLibrary || '';
      if (nextId && nextId !== selectedLibraryId) {
        selectedLibraryId = nextId;
        shouldResetDetailScroll = true;
        render();
      }
      return;
    }

    const detailTab = event.target.closest('[data-detail-tab], [data-jump-tab]');
    if (detailTab) {
      const nextTab = detailTab.dataset.detailTab || detailTab.dataset.jumpTab || 'overview';
      if (nextTab !== activeDetailTab) {
        activeDetailTab = nextTab;
        shouldResetDetailScroll = true;
        render();
      }
      return;
    }

    const action = event.target.closest('[data-act]');
    if (action) {
      if (action.getAttribute('aria-disabled') === 'true' || action.disabled) return;
      const id = action.dataset.id || '';
      const kind = action.dataset.act;

      if (kind === 'remove') run('remove', { id });
      else if (kind === 'reload') run('reload', { id });
      else if (kind === 'update' || kind === 'libUpdate') run('update', { id });
      else if (kind === 'libInstall') run('install', { id });
      else if (kind === 'openInstalled') {
        selectedId = id;
        switchCategory('installed');
      } else if (kind === 'devtools') {
        run('openDevTools', { id, windowId: action.dataset.windowId || '' });
      } else if (kind === 'packDev') {
        run('packDevPlugin', { id });
      } else if (kind === 'resetPluginSettings') {
        run('resetPluginSettings', { id });
      } else if (kind === 'pluginAutoUpdate') {
        run('autoUpdate', { id, value: action.getAttribute('aria-checked') !== 'true' });
      } else if (kind === 'checkPluginUpdate') {
        run('checkPluginUpdate', { id });
      } else if (kind === 'copyLogs') {
        const list =
          logBuffers.get(id) || (state.installed || []).find((r) => r.id === id)?.logs || [];
        const text = logsText(list, logFilters.get(id) || 'all');
        window.navigator?.clipboard?.writeText(text).then(
          () => showToast('Логи скопированы'),
          () => showToast('Не удалось скопировать логи', true),
        );
      } else if (kind === 'clearLogs') {
        const res = await run('clearLogs', { id });
        if (res?.ok) updateLogs(id, []);
      } else if (kind === 'openPluginDataFolder') {
        run('openPluginDataFolder', { id });
      } else if (kind === 'clearPluginFiles') {
        run('clearPluginFiles', { id });
      } else if (kind === 'tagAdd' || kind === 'tagRemove') {
        const key = action.dataset.key || '';
        const rec = (state.installed || []).find((r) => r.id === id);
        const def = rec?.settings?.find((s) => s.key === key);
        const cur = Array.isArray(def?.value) ? [...def.value] : [];
        let input = null;
        if (kind === 'tagAdd') {
          const wrap = action.closest('.setting-tags-wrap');
          input = wrap?.querySelector('[data-tag-input]');
          const val = input ? input.value.trim() : '';
          if (!val) return;
          if (!cur.includes(val)) cur.push(val);
        } else {
          const idx = Number(action.dataset.index);
          if (Number.isInteger(idx) && idx >= 0 && idx < cur.length) cur.splice(idx, 1);
        }
        const res = await run('pluginSettings', { id, key, value: cur });
        if (res?.ok && input) input.value = '';
      } else if (kind === 'toggleAppSetting') {
        const key = action.dataset.key || '';
        const nextVal = action.getAttribute('aria-checked') !== 'true';
        run('setSettings', { patch: { [key]: nextVal } });
      } else if (kind === 'checkUpdates') {
        run('checkUpdates');
      } else if (kind === 'addRegistryUrl') {
        const input = $('addRegistryUrlInput');
        const nextUrl = input ? input.value.trim() : '';
        if (!nextUrl) {
          showToast('Укажите HTTPS-ссылку на каталог', true);
          return;
        }
        const urls = [...(state.settings?.registryUrls || [])];
        if (!urls.includes(nextUrl)) urls.push(nextUrl);
        const res = await run('setSettings', { patch: { registryUrls: urls } });
        if (res?.ok && input) input.value = '';
      } else if (kind === 'removeRegistryUrl') {
        const targetUrl = action.dataset.url || '';
        const urls = (state.settings?.registryUrls || []).filter((item) => item !== targetUrl);
        run('setSettings', { patch: { registryUrls: urls } });
      } else if (kind === 'addDevFolder') {
        run('addDevFolder');
      } else if (kind === 'removeDevFolder') {
        run('removeDevFolder', { dir: action.dataset.dir || '' });
      } else if (kind === 'createPluginTemplate') {
        const nameInput = $('newPluginNameInput');
        const name = nameInput ? nameInput.value.trim() : '';
        const res = await run('createPluginTemplate', { name });
        if (res?.ok && nameInput) nameInput.value = '';
      } else if (kind === 'copyAiGuide') {
        run('copyAiGuide');
      } else if (kind === 'preview') run('preview', { id });
      else if (kind === 'rollback') {
        run('rollback', { id, version: action.dataset.version || '' });
      } else if (kind === 'logs') {
        const result = await run('logs', { id });
        if (result?.logs) updateLogs(id, result.logs);
      } else if (kind === 'settingAction') {
        run('pluginSettingAction', { id, key: action.dataset.key || '' });
      } else if (kind === 'secretSave') {
        const wrap = action.closest('.setting-secret-wrap');
        const input = wrap?.querySelector('[data-secret-input]');
        const value = input ? input.value : '';
        if (!value) {
          showToast('Введите значение секрета', true);
          return;
        }
        const res = await run('pluginSettings', { id, key: action.dataset.key || '', value });
        if (res?.ok && input) input.value = '';
      } else if (kind === 'secretClear') {
        run('pluginSettings', { id, key: action.dataset.key || '', value: '' });
      } else if (kind === 'resetPermissions') {
        run('resetPermissions', { id });
      } else if (kind === 'home') {
        run('openHomepage', { url: action.dataset.url || '' });
      } else if (kind === 'enable') {
        run('toggle', { id, enabled: action.getAttribute('aria-checked') !== 'true' });
      }
      return;
    }

    const permRow = event.target.closest('[data-perm-row]');
    if (permRow) {
      const toggle = permRow.querySelector('[data-perm-toggle]');
      if (!toggle || toggle.getAttribute('aria-disabled') === 'true') return;
      const enabled = toggle.getAttribute('aria-checked') !== 'true';
      run('pluginPermission', {
        id: permRow.dataset.id || '',
        permission: permRow.dataset.perm || '',
        enabled,
      });
      return;
    }

    const settingToggle = event.target.closest('[data-setting-toggle]');
    if (settingToggle) {
      if (settingToggle.getAttribute('aria-disabled') === 'true') return;
      const value = settingToggle.getAttribute('aria-checked') !== 'true';
      run('pluginSettings', {
        id: settingToggle.dataset.id,
        key: settingToggle.dataset.key,
        value,
      });
    }
  });

  el.panel?.addEventListener('input', (event) => {
    const control = event.target.closest('[data-setting][data-type="range"]');
    if (!control) return;
    const key = `${control.dataset.id}:${control.dataset.key}`;
    const badge = el.panel?.querySelector(`[data-range-value="${window.CSS.escape(key)}"]`);
    if (badge) {
      badge.textContent = `${control.value}${badge.dataset.unit || ''}`;
    }
  });

  el.panel?.addEventListener('change', (event) => {
    const logFilter = event.target.closest('[data-log-filter]');
    if (logFilter) {
      const id = logFilter.dataset.logFilter || '';
      logFilters.set(id, logFilter.value || 'all');
      updateLogs(id);
      return;
    }

    const appSelect = event.target.closest('[data-app-select]');
    if (appSelect) {
      const key = appSelect.dataset.appSelect || '';
      run('setSettings', { patch: { [key]: Number(appSelect.value) } });
      return;
    }

    const control = event.target.closest('[data-setting]');
    if (!control) return;
    const type = control.dataset.type;
    let value = control.value;
    if (type === 'number' || type === 'range') value = Number(value);
    run('pluginSettings', {
      id: control.dataset.id,
      key: control.dataset.key,
      value,
    });
  });

  el.panel?.addEventListener('click', (event) => {
    if (event.target === el.panel) api.action('close').catch(() => {});
  });
  el.btnClose?.addEventListener('click', () => api.action('close').catch(() => {}));

  function openUrlBar() {
    if (!el.urlBar) return;
    el.urlBar.hidden = false;
    api.action('urlBarOpen', { open: true }).catch(() => {});
    el.urlInput?.focus();
    el.urlInput?.select();
  }

  function closeUrlBar() {
    if (!el.urlBar) return;
    el.urlBar.hidden = true;
    api.action('urlBarOpen', { open: false }).catch(() => {});
  }

  async function submitUrlInstall() {
    const raw = el.urlInput ? el.urlInput.value.trim() : '';
    if (!raw) {
      showToast('Введите ссылку или owner/repo', true);
      return;
    }
    const res = await run('installUrl', { url: raw });
    if (res?.ok && el.urlInput) {
      el.urlInput.value = '';
      closeUrlBar();
    }
  }

  el.btnInstallUrl?.addEventListener('click', () => {
    if (el.urlBar?.hidden) openUrlBar();
    else closeUrlBar();
  });
  el.btnInstallUrlCancel?.addEventListener('click', closeUrlBar);
  el.btnInstallUrlSubmit?.addEventListener('click', submitUrlInstall);
  el.urlInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitUrlInstall();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeUrlBar();
    }
  });

  el.panel?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches?.('[data-tag-input]')) {
      event.preventDefault();
      const row = event.target.closest('.setting-tags-input-row');
      row?.querySelector('[data-act="tagAdd"]')?.click();
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      const toggle = event.target.closest?.('.switch[role="switch"]');
      if (toggle) {
        event.preventDefault();
        toggle.click();
      }
    }
  });

  let dragDepth = 0;
  function resetDragOverlay() {
    dragDepth = 0;
    if (el.dropOverlay) el.dropOverlay.hidden = true;
  }
  window.addEventListener('dragend', resetDragOverlay);
  window.addEventListener('blur', resetDragOverlay);
  function hasPluginFiles(dt) {
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    return Array.from(dt.types || []).includes('Files');
  }
  el.panel?.addEventListener('dragenter', (event) => {
    if (!hasPluginFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepth += 1;
    if (el.dropOverlay) el.dropOverlay.hidden = false;
  });
  el.panel?.addEventListener('dragover', (event) => {
    if (!hasPluginFiles(event.dataTransfer)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  el.panel?.addEventListener('dragleave', (event) => {
    if (dragDepth <= 0) return;
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 && el.dropOverlay) el.dropOverlay.hidden = true;
  });
  el.panel?.addEventListener('drop', (event) => {
    dragDepth = 0;
    if (el.dropOverlay) el.dropOverlay.hidden = true;
    const files = event.dataTransfer?.files;
    if (!files || !files.length) return;
    event.preventDefault();
    const file = files[0];
    const filePath =
      (typeof api.getFilePath === 'function' ? api.getFilePath(file) : '') || file.path || '';
    const lower = (file.name || filePath).toLowerCase();
    if (!lower.endsWith('.octoplugin') && !lower.endsWith('.zip')) {
      showToast('Нужен файл .octoplugin или .zip', true);
      return;
    }
    if (!filePath) {
      showToast('Не удалось определить путь к файлу', true);
      return;
    }
    run('installFilePath', { path: filePath });
  });

  $('btnTelegram')?.addEventListener('click', () => run('openTelegram'));
  $('btnTelegramEmpty')?.addEventListener('click', () => run('openTelegram'));
  $('btnOpenLibraryEmpty')?.addEventListener('click', () => switchCategory('library'));
  $('btnInstallFile')?.addEventListener('click', () => run('installFile'));
  $('btnInstallFileInline')?.addEventListener('click', () => run('installFile'));
  $('btnDocs')?.addEventListener('click', () => run('openDocs'));
  $('btnRules')?.addEventListener('click', () => run('openRules'));
  $('btnFolder')?.addEventListener('click', () => run('openFolder'));
  $('btnReloadDev')?.addEventListener('click', () => run('reloadDev'));
  $('btnRefreshLibrary')?.addEventListener('click', () =>
    run('refreshCatalog', { silent: false, force: true }),
  );
  $('btnRetryLibrary')?.addEventListener('click', () =>
    run('refreshCatalog', { silent: false, force: true }),
  );
  $('btnUpdateAll')?.addEventListener('click', () => run('updateAll'));
  el.librarySearch?.addEventListener('input', (event) => {
    libraryQuery = event.target.value || '';
    if (activeCategory === 'library') renderLibrary();
  });

  api.onLog?.((payload) => {
    const id = payload?.id;
    const entry = payload?.log || payload?.entry;
    if (id && entry) appendLogEntry(id, entry);
  });

  api.onState((next) => {
    if (!next) return;
    state = next;
    if (next.info) info = next.info;
    const activeIds = new Set((state.installed || []).map((r) => r.id));
    for (const id of [...logBuffers.keys()]) {
      if (!activeIds.has(id)) logBuffers.delete(id);
    }
    for (const id of [...logFilters.keys()]) {
      if (!activeIds.has(id)) logFilters.delete(id);
    }
    render();
  });

  (async function init() {
    try {
      const result = await api.ready();
      if (result?.ok) {
        state = result.state || state;
        info = result.info || state.info || {};
        render();
      }
    } catch (err) {
      showToast(`Не удалось открыть менеджер: ${err.message}`, true);
    }
  })();

  // Рисуем пустое состояние до первого ответа, чтобы оверлей не мигал.
  if (!rendered && el.panel && !el.panel.hidden) render();
  if (el.panel && typeof window.MutationObserver === 'function') {
    const visibilityObserver = new window.MutationObserver(() => {
      if (el.panel.hidden) {
        resetDragOverlay();
        if (el.urlBar && !el.urlBar.hidden) closeUrlBar();
      } else if (dirtyWhileHidden || !rendered) {
        render();
      }
    });
    visibilityObserver.observe(el.panel, { attributes: true, attributeFilter: ['hidden'] });
  }
})();
