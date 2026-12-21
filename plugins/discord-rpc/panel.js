'use strict';

(function () {
  const $ = (id) => document.getElementById(id);

  let localeMessages = null;
  let pluginLocale = '';

  function formatMessage(raw, params) {
    let out = String(raw ?? '');
    if (!params || typeof params !== 'object') return out;
    return out.replace(/\{([a-zA-Z0-9._-]+)\}/g, (full, name) =>
      Object.prototype.hasOwnProperty.call(params, name) && params[name] !== undefined
        ? String(params[name])
        : full,
    );
  }

  function t(key, params) {
    const k = String(key ?? '');
    if (localeMessages && Object.prototype.hasOwnProperty.call(localeMessages, k)) {
      return formatMessage(localeMessages[k], params);
    }
    return window.octoPanel.i18n.t(key, params);
  }

  const els = {
    connDot: $('connDot'),
    connText: $('connText'),
    masterEnabled: $('masterEnabled'),
    languageSelect: $('languageSelect'),
    previewVerb: $('previewVerb'),
    previewPrivacyBadge: $('previewPrivacyBadge'),
    previewModeLabel: $('previewModeLabel'),
    previewDetails: $('previewDetails'),
    previewState: $('previewState'),
    previewTimer: $('previewTimer'),
    previewBtn: $('previewBtn'),
    btnReconnect: $('btnReconnect'),
    btnClear: $('btnClear'),
    btnResetCounter: $('btnResetCounter'),
    videoCount: $('videoCount'),
    permWarning: $('permWarning'),
    btnGrantPerm: $('btnGrantPerm'),
    hideMediaToggle: $('hideMediaToggle'),
    privacyLevel: $('privacyLevel'),
    presetGrid: $('presetGrid'),
    customBox: $('customBox'),
    customDetails: $('customDetails'),
    customState: $('customState'),
    timestampMode: $('timestampMode'),
    idleMode: $('idleMode'),
    clientIdInput: $('clientIdInput'),
    btnSaveClientId: $('btnSaveClientId'),
  };

  let snapshot = null;
  let customTimer = null;

  function applyStaticI18n() {
    const root = document.documentElement;
    const locale = pluginLocale || window.octoPanel.i18n.locale();
    const dir = window.octoPanel.i18n.dir();
    if (locale) root.lang = locale;
    if (dir) root.dir = dir;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      el.setAttribute('title', t(el.getAttribute('data-i18n-title')));
    });
  }

  function verbLabel(type) {
    if (type === 'playing') return t('ИГРАЕТ В');
    if (type === 'listening') return t('СЛУШАЕТ');
    return t('СМОТРИТ');
  }

  async function act(type, extra = {}) {
    try {
      const next = await octoPanel.invoke('applyAction', { type, ...extra });
      if (next) render(next);
    } catch (err) {
      octoPanel.notify(err?.message || t('Не удалось обновить статус')).catch(() => {});
    }
  }

  function renderPresets(currentMode, presets) {
    const items = [
      { id: 'auto', label: t('Авто') },
      ...(presets || []),
      { id: 'custom', label: t('Свой статус') },
    ];
    els.presetGrid.textContent = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `rpc-chip${item.id === currentMode ? ' is-active' : ''}`;
      btn.textContent = item.label;
      btn.dataset.mode = item.id;
      btn.addEventListener('click', () =>
        act('setSetting', { key: 'status_mode', value: item.id }),
      );
      els.presetGrid.appendChild(btn);
    }
  }

  function render(data) {
    if (!data) return;
    snapshot = data;
    const s = data.parsed || {};
    const d = data.discord || {};
    const p = data.preview || {};
    const stats = data.stats || {};
    const nextLocale = String(data.locale || '');
    const nextMessages = data.messages && typeof data.messages === 'object' ? data.messages : null;
    const localeChanged = nextLocale !== pluginLocale;
    if (localeChanged || (!localeMessages && nextMessages)) {
      localeMessages = nextMessages;
      pluginLocale = nextLocale;
    }
    if (localeChanged) applyStaticI18n();

    els.permWarning.hidden = stats.hasDiscordPermission !== false;

    if (!s.enabled) {
      els.connDot.dataset.state = 'idle';
      els.connText.textContent = t('Отключено пользователем');
    } else if (d.connected) {
      els.connDot.dataset.state = 'ok';
      const userLabel = d.user?.globalName || d.user?.username || '';
      els.connText.textContent = userLabel
        ? t('Подключено к Discord ({user} · {pipe})', { user: userLabel, pipe: d.pipe || 'IPC' })
        : t('Подключено ({pipe})', { pipe: d.pipe || 'Discord IPC' });
    } else if (d.lastError) {
      els.connDot.dataset.state = 'err';
      els.connText.textContent = d.lastError;
    } else {
      els.connDot.dataset.state = 'idle';
      els.connText.textContent = t('Ожидание подключения к Discord…');
    }

    els.masterEnabled.checked = s.enabled !== false;
    els.hideMediaToggle.checked = s.hideMediaDetails !== false;
    els.languageSelect.value = s.language || 'auto';
    els.privacyLevel.value = s.privacyLevel || 'standard';
    els.timestampMode.value = s.timestampMode || 'video';
    els.idleMode.value = s.idleMode || 'keep';
    els.videoCount.textContent = String(stats.sessionVideoCount || 0);

    if (document.activeElement !== els.clientIdInput) {
      els.clientIdInput.value = s.clientId || '';
    }
    if (document.activeElement !== els.customDetails) {
      els.customDetails.value = s.customDetails || '';
    }
    if (document.activeElement !== els.customState) {
      els.customState.value = s.customState || '';
    }

    els.customBox.hidden = s.statusMode !== 'custom';
    renderPresets(s.statusMode || 'auto', data.presets);

    document.querySelectorAll('[data-setting]').forEach((input) => {
      const key = input.getAttribute('data-setting');
      if (key && data.settings && key in data.settings) {
        input.checked = Boolean(data.settings[key]);
      }
    });

    els.previewVerb.textContent = verbLabel(s.activityType);
    els.previewPrivacyBadge.textContent = p.privacyTag || t('Приватно');
    els.previewModeLabel.textContent = p.modeLabel || 'TikTok Octo';
    els.previewDetails.textContent = p.details || t('Смотрит TikTok');
    els.previewState.textContent = p.state || '';
    els.previewState.hidden = !p.state;

    if (p.hasTimer) {
      els.previewTimer.hidden = false;
      els.previewTimer.textContent = p.hasVideoProgress
        ? t('Прогресс-бар ролика активен')
        : t('Таймер сессии активен');
    } else {
      els.previewTimer.hidden = true;
    }

    if (p.buttonLabel) {
      els.previewBtn.hidden = false;
      els.previewBtn.textContent = p.buttonLabel;
    } else {
      els.previewBtn.hidden = true;
    }
  }

  function refreshSnapshot() {
    octoPanel
      .invoke('getSnapshot')
      .then(render)
      .catch(() => {});
  }

  els.masterEnabled.addEventListener('change', () =>
    act('setSetting', { key: 'enabled', value: els.masterEnabled.checked }),
  );
  els.hideMediaToggle.addEventListener('change', () =>
    act('setSetting', { key: 'hide_media_details', value: els.hideMediaToggle.checked }),
  );
  els.languageSelect.addEventListener('change', () =>
    act('setSetting', { key: 'language', value: els.languageSelect.value }),
  );
  els.privacyLevel.addEventListener('change', () =>
    act('setSetting', { key: 'privacy_level', value: els.privacyLevel.value }),
  );
  els.timestampMode.addEventListener('change', () =>
    act('setSetting', { key: 'timestamp_mode', value: els.timestampMode.value }),
  );
  els.idleMode.addEventListener('change', () =>
    act('setSetting', { key: 'idle_mode', value: els.idleMode.value }),
  );

  document.querySelectorAll('[data-setting]').forEach((input) => {
    input.addEventListener('change', () => {
      const key = input.getAttribute('data-setting');
      if (key) act('setSetting', { key, value: input.checked });
    });
  });

  const scheduleCustomSave = () => {
    if (customTimer) clearTimeout(customTimer);
    customTimer = setTimeout(() => {
      act('setMany', {
        values: {
          custom_details: els.customDetails.value,
          custom_state: els.customState.value,
        },
      });
    }, 320);
  };
  els.customDetails.addEventListener('input', scheduleCustomSave);
  els.customState.addEventListener('input', scheduleCustomSave);

  els.btnSaveClientId.addEventListener('click', () => {
    const val = els.clientIdInput.value.trim();
    if (val && !/^\d{17,22}$/.test(val)) {
      octoPanel.notify(t('Application ID должен состоять из 17–22 цифр')).catch(() => {});
      return;
    }
    act('setSetting', { key: 'client_id', value: val || '1579098868203917384' });
  });

  els.btnReconnect.addEventListener('click', () => act('reconnect'));
  els.btnClear.addEventListener('click', () => act('clear'));
  els.btnResetCounter.addEventListener('click', () => act('resetCounter'));
  els.btnGrantPerm.addEventListener('click', () => act('requestDiscordPerm'));

  octoPanel.onMessage((msg) => {
    if (msg && typeof msg === 'object' && msg.preview) render(msg);
  });

  octoPanel.i18n.onChange(() => {
    applyStaticI18n();
    if (snapshot) render(snapshot);
    refreshSnapshot();
  });

  applyStaticI18n();
  refreshSnapshot();
})();
