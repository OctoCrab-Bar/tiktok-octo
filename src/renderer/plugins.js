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
    content: $('pluginsContent'),
    version: $('pluginsVersion'),
    btnClose: $('btnPluginsClose'),
    btnFolder: $('btnFolder'),
    toast: $('pluginsToast'),
    installedList: $('installedList'),
    installedEmpty: $('installedEmpty'),
    badgeInstalled: $('badgeInstalled'),
    pluginDetail: $('pluginDetail'),
    telegramPanel: $('telegramPanel'),
  };

  let state = {
    version: '',
    settings: {},
    installed: [],
    busy: null,
    info: {},
  };
  let info = {};
  let selectedId = null;
  let activeDetailTab = 'overview';
  let toastTimer = null;
  let rendered = false;
  let shouldResetDetailScroll = false;

  // --- Мелкие DOM-помощники ---------------------------------------------------

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function makeButton(label, className, action, payload = {}, extra = {}) {
    const button = node('button', className, label);
    button.type = 'button';
    if (action) button.dataset.act = action;
    if (payload.id) button.dataset.id = payload.id;
    if (payload.url) button.dataset.url = payload.url;
    if (extra.disabled) button.disabled = true;
    if (extra.title) button.title = extra.title;
    return button;
  }

  function formatDate(value) {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeStyle: 'short' }).format(
        date,
      );
    } catch {
      return date.toLocaleString();
    }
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

  async function run(action, payload = {}) {
    if (state.busy) {
      showToast('Дождитесь окончания текущей операции');
      return { ok: false };
    }
    try {
      const result = await api.action(action, payload);
      if (!result || result.ok !== true) {
        if (!result?.cancelled) showToast(result?.error || 'Не удалось выполнить действие', true);
      }
      return result || { ok: false };
    } catch (err) {
      showToast(err.message, true);
      return { ok: false, error: err.message };
    }
  }

  // --- Общие элементы интерфейса ----------------------------------------------

  function pluginIcon(item, className = 'plugin-detail-icon') {
    const icon = node('div', className);
    if (typeof item.icon === 'string' && item.icon.startsWith('data:image/')) {
      const image = document.createElement('img');
      image.src = item.icon;
      image.alt = '';
      icon.append(image);
      return icon;
    }
    const name = String(item.name || item.id || '?').trim();
    icon.textContent = name.slice(0, 1) || '?';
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

  function logsText(logs) {
    const items = Array.isArray(logs) ? logs : [];
    if (!items.length) return 'Логов пока нет';
    return items
      .map((item) => {
        const time = item.at ? new Date(item.at).toLocaleTimeString('ru-RU') : '--:--:--';
        return `[${time}] ${item.message || ''}`;
      })
      .join('\n');
  }

  function updateLogs(id, logs) {
    for (const pre of document.querySelectorAll('pre[data-plugin-logs]')) {
      if (pre.dataset.pluginLogs !== id) continue;
      pre.textContent = logsText(logs);
    }
  }

  function addLogsDetail(container, record) {
    const block = node('div', 'detail-block detail-block--logs');
    const head = node('div', 'detail-block-head');
    head.append(node('h4', '', 'Логи'));
    const refresh = makeButton('Обновить', 'ghost', 'logs', { id: record.id });
    refresh.classList.add('log-refresh');
    head.append(refresh);
    block.append(head);

    const pre = node('pre', 'plugin-logs', logsText(record.logs));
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
    const shots = Array.isArray(record.screenshots) ? record.screenshots : [];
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

  function addSettingsDetail(container, record) {
    if (!record.settings?.length) return;
    const block = node('div', 'detail-block');
    block.append(node('h4', '', 'Настройки'));
    const fields = node('div', 'settings-fields');
    for (const setting of record.settings) {
      const row = node('div', 'setting-control');
      const head = node('div', 'setting-label-wrap');
      head.append(node('label', '', setting.title));
      if (setting.description) {
        head.append(node('small', 'setting-desc', setting.description));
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
        input.value = String(setting.value || setting.default || '#8c84a9');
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
    container.append(node('p', 'plugin-detail-desc', record.description || 'Без описания.'));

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
    addInfoRow(grid, `Источник: ${record.sourceLabel || record.source || 'файл'}`);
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
      const kb = (value) => `${Math.round((Number(value) || 0) / 1024)} КБ`;
      addInfoRow(grid, `Хранилище: ${kb(resources.storageBytes)} из ${kb(resources.storageLimit)}`);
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

    if (record.homepage || record.sourceCode) {
      const links = node('div', 'plugin-info-links');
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
    if (record.cosmetic && !record.enabled) {
      actions.append(
        makeButton(
          'Превью',
          'ghost',
          'preview',
          { id: record.id },
          { disabled: Boolean(state.busy) },
        ),
      );
    }
    if (record.enabled) {
      if (record.dev && record.active) {
        actions.append(
          makeButton(
            'DevTools',
            'ghost',
            'devtools',
            { id: record.id },
            { disabled: Boolean(state.busy) },
          ),
        );
      }
      actions.append(
        makeButton(
          'Перезагрузить',
          'ghost',
          'reload',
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

    if (el.installedEmpty) el.installedEmpty.hidden = records.length > 0;
    if (el.badgeInstalled) {
      el.badgeInstalled.hidden = records.length === 0;
      el.badgeInstalled.textContent = String(records.length);
    }
    if (el.telegramPanel) el.telegramPanel.hidden = records.length > 0;

    const selectedRecord = records.find((record) => record.id === selectedId) || null;
    renderDetail(selectedRecord);
  }

  function render() {
    rendered = true;
    if (el.version) {
      el.version.textContent = `v${state.version || '—'}`;
    }
    const dir = state.info?.pluginDir || info.pluginDir || '';
    if (el.btnFolder) {
      el.btnFolder.title = dir ? `Папка плагинов: ${dir}` : 'Папка плагинов';
    }
    renderInstalled();
  }

  // --- События ----------------------------------------------------------------

  el.panel?.addEventListener('click', async (event) => {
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
      const id = action.dataset.id || '';
      const kind = action.dataset.act;

      if (kind === 'remove') run('remove', { id });
      else if (kind === 'reload') run('reload', { id });
      else if (kind === 'devtools') run('openDevTools', { id });
      else if (kind === 'preview') run('preview', { id });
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
      if (!toggle) return;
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
      const value = settingToggle.getAttribute('aria-checked') !== 'true';
      run('pluginSettings', {
        id: settingToggle.dataset.id,
        key: settingToggle.dataset.key,
        value,
      });
    }
  });

  el.panel?.addEventListener('change', (event) => {
    const control = event.target.closest('[data-setting]');
    if (!control) return;
    const type = control.dataset.type;
    let value = control.value;
    if (type === 'number') value = Number(value);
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

  $('btnTelegram')?.addEventListener('click', () => run('openTelegram'));
  $('btnTelegramEmpty')?.addEventListener('click', () => run('openTelegram'));
  $('btnInstallFile')?.addEventListener('click', () => run('installFile'));
  $('btnInstallFileInline')?.addEventListener('click', () => run('installFile'));
  $('btnDocs')?.addEventListener('click', () => run('openDocs'));
  $('btnRules')?.addEventListener('click', () => run('openRules'));
  $('btnFolder')?.addEventListener('click', () => run('openFolder'));
  $('btnReloadDev')?.addEventListener('click', () => run('reloadDev'));

  el.panel?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      const toggle = event.target.closest?.('.switch[role="switch"]');
      if (toggle) {
        event.preventDefault();
        toggle.click();
      }
    }
  });

  api.onState((next) => {
    if (!next) return;
    state = next;
    if (next.info) info = next.info;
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
  if (!rendered) render();
})();
