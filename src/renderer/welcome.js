'use strict';

/**
 * Мастер первого запуска: язык интерфейса и прокси.
 *
 * Разметка лежит в index.html, состояние приходит из main через octo:state.
 * Никакой сети и Node: поиск прокси выполняет main (proxy-discovery.js),
 * здесь только команды и отрисовка результата.
 */
(() => {
  const api = window.octo;
  const $ = (id) => document.getElementById(id);
  const tr = (text) => (window.octoI18n ? window.octoI18n.translate(text) : text);

  const el = {
    root: $('welcome'),
    language: $('welcomeLanguage'),
    toggle: $('welcomeProxyToggle'),
    fields: $('welcomeProxyFields'),
    proxy: $('welcomeProxy'),
    discover: $('welcomeDiscover'),
    scan: $('welcomeScanState'),
    found: $('welcomeFound'),
    dpi: $('welcomeDpiToggle'),
    dpiNote: $('welcomeDpiNote'),
    dnsPreset: $('welcomeDnsPreset'),
    dnsCustomBox: $('welcomeDnsCustomBox'),
    dnsCustomInput: $('welcomeDnsCustomInput'),
    skip: $('welcomeSkip'),
    continue: $('welcomeContinue'),
  };

  if (!el.root) return;

  let state = {};
  let proxyEnabled = false;
  let dpiEnabled = false;
  let dnsPreset = 'off';
  let wasOpen = false;
  let lastFocused = null;
  let languagesSignature = '';
  let foundSignature = '';
  let dnsPresetsSignature = '';

  function visibleFocusables() {
    return [...el.root.querySelectorAll('button, input, select, textarea, [tabindex]')].filter(
      (node) => {
        if (node.disabled || node.tabIndex < 0) return false;
        if (node.hidden || node.closest('[hidden]')) return false;
        return node.offsetParent !== null || getComputedStyle(node).position === 'fixed';
      },
    );
  }

  function fillLanguages() {
    const languages = Array.isArray(state.languages) ? state.languages : [];
    const selected = state.language || 'ru';
    const signature = `${selected}#${languages.map((item) => `${item.id}:${item.label}`).join('|')}`;
    if (signature === languagesSignature) return;
    languagesSignature = signature;

    el.language.replaceChildren(
      ...languages.map((item) => {
        const option = document.createElement('option');
        option.value = item.id;
        option.textContent = item.label;
        option.selected = item.id === selected;
        // Названия языков принято показывать на самом языке, не переводим.
        option.dataset.i18nSkip = '1';
        return option;
      }),
    );
    el.language.value = selected;
  }

  function fillDnsPresets() {
    if (!el.dnsPreset) return;
    const presets = Array.isArray(state.dnsPresets) ? state.dnsPresets : [];
    const signature = presets.map((item) => `${item.id}:${item.label}`).join('|');
    if (signature && signature !== dnsPresetsSignature) {
      dnsPresetsSignature = signature;
      el.dnsPreset.replaceChildren(
        ...presets.map((item) => {
          const option = document.createElement('option');
          option.value = item.id;
          option.textContent = item.label;
          if (item.id !== 'off' && item.id !== 'malw' && item.id !== 'custom') {
            option.dataset.i18nSkip = '1';
          }
          option.selected = item.id === dnsPreset;
          return option;
        }),
      );
    }
    if (el.dnsPreset.value !== dnsPreset) {
      el.dnsPreset.value = dnsPreset;
    }
  }

  function foundLabel(item) {
    const tail = item.online ? item.country || 'OK' : tr('нет интернета');
    return [item.label, item.url, tail].filter(Boolean).join(' · ');
  }

  function fillFound(scan) {
    const items = Array.isArray(scan.items) ? scan.items : [];
    // Язык в подписи: при его смене подпись «нет интернета» переводится заново.
    const signature = `${state.language || 'ru'}#${items
      .map((item) => `${item.url}:${item.online}:${item.country}:${item.city}`)
      .join('|')}`;
    if (signature === foundSignature) return;
    foundSignature = signature;

    el.found.hidden = items.length === 0;
    el.found.replaceChildren(
      ...items.map((item) => {
        const option = document.createElement('option');
        option.value = item.url;
        option.textContent = foundLabel(item);
        // Адрес и страна — данные, не текст интерфейса.
        option.dataset.i18nSkip = '1';
        return option;
      }),
    );

    if (items.length > 0) {
      el.found.value = items[0].url;
      // Поле ещё пустое — подставляем первый работающий прокси.
      if (!el.proxy.value) el.proxy.value = items[0].url;
    }
  }

  function renderScan(scan) {
    const loading = scan.state === 'loading';
    el.discover.disabled = loading;

    if (loading) {
      el.scan.textContent = tr('Ищу запущенные прокси…');
      el.scan.hidden = false;
      return;
    }

    if (scan.state !== 'done') {
      el.scan.textContent = '';
      el.scan.hidden = true;
      return;
    }

    const count = Array.isArray(scan.items) ? scan.items.length : 0;
    el.scan.textContent =
      count === 0
        ? tr('Ничего не найдено. Запустите VPN-клиент или укажите адрес вручную.')
        : tr(`Найдено прокси: ${count}`);
    el.scan.hidden = false;
    fillFound(scan);
  }

  function render() {
    const open = Boolean(state.welcome && state.welcome.open);
    el.root.hidden = !open;

    if (!open) {
      if (
        wasOpen &&
        lastFocused &&
        lastFocused.isConnected &&
        typeof lastFocused.focus === 'function'
      ) {
        try {
          lastFocused.focus({ preventScroll: true });
        } catch {
          /* элемент уже недоступен */
        }
      }
      lastFocused = null;
      wasOpen = false;
      return;
    }

    // Открыли мастер (впервые или повторно) — берём сохранённый адрес.
    if (!wasOpen) {
      lastFocused = document.activeElement;
      wasOpen = true;
      proxyEnabled = Boolean(state.region && state.region.proxy);
      dpiEnabled = Boolean(state.dpi && state.dpi.enabled);
      dnsPreset = (state.dpi && state.dpi.dnsPreset) || (state.dpi?.malwDns ? 'malw' : 'off');
      el.proxy.value = (state.region && state.region.proxy) || '';
      if (el.dnsCustomInput) el.dnsCustomInput.value = (state.dpi && state.dpi.dnsCustomUrl) || '';
      if (window.octoFocusSelect) window.octoFocusSelect(el.language);
      else el.language.focus();
    }

    fillLanguages();
    fillDnsPresets();
    el.toggle.setAttribute('aria-checked', String(proxyEnabled));
    el.fields.hidden = !proxyEnabled;
    el.dpi.setAttribute('aria-checked', String(dpiEnabled));
    el.dpiNote.hidden = !dpiEnabled;
    if (el.dnsCustomBox) el.dnsCustomBox.hidden = proxyEnabled || dnsPreset !== 'custom';

    if (proxyEnabled) {
      renderScan(state.proxyScan || { state: 'idle', items: [] });
    }
  }

  el.language.addEventListener('change', () => api.cmd('language', el.language.value));

  el.toggle.addEventListener('click', () => {
    proxyEnabled = !proxyEnabled;
    // Прокси и локальный туннель (обход DPI / DoH) — альтернативы, одновременно не нужны.
    if (proxyEnabled) {
      dpiEnabled = false;
      dnsPreset = 'off';
    }
    render();
    if (proxyEnabled) el.proxy.focus();
  });

  el.dpi.addEventListener('click', () => {
    dpiEnabled = !dpiEnabled;
    if (dpiEnabled) proxyEnabled = false;
    render();
  });

  el.dnsPreset?.addEventListener('change', () => {
    dnsPreset = el.dnsPreset.value || 'off';
    if (dnsPreset !== 'off') proxyEnabled = false;
    api.log?.('info', 'welcome', 'dnsPreset selected', { dnsPreset });
    render();
    if (dnsPreset === 'custom') el.dnsCustomInput?.focus();
  });

  el.dnsCustomInput?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    el.continue.click();
  });

  el.discover.addEventListener('click', () => api.cmd('welcomeDiscover'));

  el.found.addEventListener('change', () => {
    if (el.found.value) el.proxy.value = el.found.value;
  });

  el.proxy.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    el.continue.click();
  });

  el.skip.addEventListener('click', () => api.cmd('welcomeSkip'));

  el.continue.addEventListener('click', () => {
    api.cmd('welcomeFinish', {
      language: el.language.value,
      proxyEnabled,
      dpiEnabled,
      dnsPreset,
      dnsCustomUrl: el.dnsCustomInput ? el.dnsCustomInput.value.trim() : '',
      proxy: el.proxy.value.trim(),
    });
  });

  document.addEventListener('keydown', (event) => {
    if (!wasOpen || el.root.hidden || event.key !== 'Tab') return;
    const focusables = visibleFocusables();
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!el.root.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  api.onState((next) => {
    // app-context присылает и частичные обновления (например, {toast}):
    // заменять состояние целиком нельзя, иначе мастер закроется на тосте.
    state = { ...state, ...next };
    render();
  });
  render();
})();
