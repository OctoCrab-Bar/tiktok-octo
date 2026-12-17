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
    warp: $('welcomeWarpToggle'),
    warpStatus: $('welcomeWarpStatus'),
    warpProgress: $('welcomeWarpProgress'),
    warpProgressFill: $('welcomeWarpProgressFill'),
    toggle: $('welcomeProxyToggle'),
    fields: $('welcomeProxyFields'),
    proxy: $('welcomeProxy'),
    discover: $('welcomeDiscover'),
    scan: $('welcomeScanState'),
    found: $('welcomeFound'),
    skip: $('welcomeSkip'),
    continue: $('welcomeContinue'),
  };

  if (!el.root) return;

  let state = {};
  let warpEnabled = false;
  let proxyEnabled = false;
  let wasOpen = false;
  let lastFocused = null;
  let languagesSignature = '';
  let foundSignature = '';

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
      warpEnabled = Boolean(
        state.bypass && (state.bypass.mode === 'rf' || state.bypass.mode === 'warp'),
      );
      proxyEnabled = !warpEnabled && Boolean(state.region && state.region.proxy);
      el.proxy.value = (state.region && state.region.proxy) || '';
      if (window.octoFocusSelect) window.octoFocusSelect(el.language);
      else el.language.focus();
    }

    fillLanguages();
    if (el.warp) el.warp.setAttribute('aria-checked', String(warpEnabled));
    if (el.warpStatus) {
      const bypass = state.bypass || {};
      let statusText = '';
      let showProg = false;
      let indeterminate = false;
      let pct = 0;
      if (warpEnabled && bypass.status === 'downloading') {
        const engineName = bypass.downloadingEngine || 'sing-box';
        const loaded = Number(bypass.downloadLoaded) || 0;
        const total = Number(bypass.downloadTotal) || 0;
        showProg = true;
        if (total > 0) {
          pct = Math.max(0, Math.min(100, Number(bypass.progress) || 0));
          const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
          const mbTotal = (total / (1024 * 1024)).toFixed(1);
          statusText = tr(`Скачиваю ${engineName}: ${mbLoaded} / ${mbTotal} МБ (${pct}%)…`);
        } else {
          indeterminate = true;
          statusText = tr(`Скачиваю ${engineName}…`);
        }
      } else if (warpEnabled && bypass.status === 'connecting') {
        showProg = true;
        indeterminate = true;
        if (bypass.connectingStage === 'fetch') {
          statusText = tr('Загружаю список узлов РФ…');
        } else if (bypass.connectingStage === 'probe' && Number(bypass.poolCount) > 0) {
          statusText = tr(`Подбираю рабочий узел (${bypass.poolCount})…`);
        } else {
          statusText = tr('Подключаюсь…');
        }
      } else if (warpEnabled && bypass.status === 'error' && bypass.error) {
        statusText = tr(bypass.error);
      }
      el.warpStatus.hidden = !statusText;
      el.warpStatus.textContent = statusText;
      if (el.warpProgress && el.warpProgressFill) {
        el.warpProgress.hidden = !showProg;
        el.warpProgress.classList.toggle('is-indeterminate', indeterminate);
        el.warpProgressFill.style.width = indeterminate ? '' : `${pct}%`;
      }
    }
    el.toggle.setAttribute('aria-checked', String(proxyEnabled));
    el.fields.hidden = !proxyEnabled;

    if (proxyEnabled) {
      renderScan(state.proxyScan || { state: 'idle', items: [] });
    }
  }

  el.language.addEventListener('change', () => api.cmd('language', el.language.value));

  el.warp?.addEventListener('click', () => {
    warpEnabled = !warpEnabled;
    if (warpEnabled) proxyEnabled = false;
    render();
  });

  el.toggle.addEventListener('click', () => {
    proxyEnabled = !proxyEnabled;
    // Прокси и встроенный обход — альтернативы, одновременно не нужны.
    if (proxyEnabled) warpEnabled = false;
    render();
    if (proxyEnabled) el.proxy.focus();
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
      rfEnabled: warpEnabled,
      warpEnabled: false,
      proxyEnabled,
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
