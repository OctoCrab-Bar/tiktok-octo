'use strict';

// --- Палитра команд ---------------------------------------------------------

let paletteWasOpen = false;
let paletteIndex = 0;
let paletteFiltered = [];

function paletteItems() {
  const items = [
    { label: 'Главная', cmd: 'home' },
    { label: 'Назад', cmd: 'back' },
    { label: 'Вперёд', cmd: 'forward' },
    { label: 'Обновить', cmd: 'reload', hint: 'Ctrl R' },
    { label: 'Обновить без кэша', cmd: 'hardReload', hint: 'Ctrl Shift R' },
    { label: 'Поиск по странице', cmd: 'find', hint: 'Ctrl F' },
    {
      label: tr(
        state.feedTabs !== false
          ? 'Выключить вкладки для профилей и поиска'
          : 'Включить вкладки для профилей и поиска',
      ),
      cmd: 'feedTabsToggle',
    },
    { label: 'Настройки', cmd: 'panel', hint: 'Ctrl ,' },
    { label: 'Чат сбоку', cmd: 'chat', hint: 'Ctrl Shift C' },
    { label: 'Картинки в чат', cmd: 'stickerPanel' },
    { label: 'Добавить картинки…', cmd: 'stickerAdd' },
    { label: 'Импорт папки как пак…', cmd: 'stickerAddPack' },
    { label: 'Папка картинок', cmd: 'stickerFolder' },
    { label: 'Стикеры TikTok', cmd: 'nativeStickers' },
    { label: 'Диагностика огоньков чата', cmd: 'streakDiagnose' },
    { label: 'Диагностика стикеров TikTok', cmd: 'stickerDiagnose' },
    { label: 'Тест отправки стикера TikTok', cmd: 'stickerTestSend' },
    { label: 'Менеджер плагинов', cmd: 'plugins', hint: 'Ctrl Shift E' },
    { label: 'Активные плагины', cmd: 'pluginsActive' },
    { label: 'Установить плагин из файла', cmd: 'pluginInstallFile' },
    { label: 'Документация по плагинам', cmd: 'pluginDocs' },
    { label: 'Правила публикации плагинов', cmd: 'pluginRules' },
    { label: 'Папка плагинов', cmd: 'pluginFolder' },
    { label: 'Регион и прокси', cmd: 'regionPanel' },
    { label: 'Встроенный обход РФ (VLESS Reality)', cmd: 'bypassRfToggle' },
    { label: 'Обновить узлы обхода РФ', cmd: 'bypassRfRefresh' },
    { label: 'Встроенный обход РФ (Cloudflare WARP)', cmd: 'bypassWarpToggle' },
    { label: 'Сменить узел Cloudflare WARP', cmd: 'bypassWarpRotate' },
    { label: 'Выключить встроенный обход', cmd: 'bypassDisable' },
    { label: 'Обход DPI (экспериментально)', cmd: 'dpiToggle' },
    { label: 'DNS (DoH) для обхода', cmd: 'experimentalPanel' },
    { label: 'Окти (ИИ-агент)', cmd: 'aiAgentDrawer', hint: 'Ctrl Shift A' },
    { label: 'Настройки ИИ-агента «Окти»', cmd: 'aiAgentPanel' },
    { label: 'Мастер настройки', cmd: 'welcomeOpen' },
    { label: 'Анонс Octo Crab', cmd: 'octoCrabPromoOpen' },
    { label: 'Язык', cmd: 'languagePanel' },
    { label: 'Снимок кадра', cmd: 'screenshot', hint: 'Ctrl Shift S' },
    { label: 'Снимок с аннотацией', cmd: 'screenshotAnnotate' },
    { label: 'Открыть в браузере', cmd: 'openInBrowser', hint: 'Ctrl Shift U' },
    { label: 'QR-код видео', cmd: 'qrVideo' },
    { label: 'Экспорт GIF', cmd: 'gifExport' },
    {
      label: tr((state.focus || {}).enabled ? 'Выключить фокус-режим' : 'Включить фокус-режим'),
      cmd: 'focusToggle',
    },
    { label: 'Амбиентный режим', cmd: 'ambientToggle' },
    { label: 'Экспорт архива (ZIP)', cmd: 'archiveExport' },
    { label: 'Импорт архива (ZIP, слияние)', cmd: 'archiveImport' },
    { label: 'Сохранить ролик в библиотеку', cmd: 'libraryAdd' },
    { label: 'Добавить в «Посмотреть позже»', cmd: 'libraryQueueAdd' },
    { label: 'Библиотека', cmd: 'libraryPanel' },
    { label: 'Статистика просмотра', cmd: 'statsPanel' },
    { label: 'Режим «только полоса»', cmd: 'barOnly' },
    { label: 'Выйти из режима «только полоса»', cmd: 'barExit' },
    { label: 'Кадр как на сайте', cmd: 'pictureFit', payload: 'auto' },
    { label: 'Вписать кадр', cmd: 'pictureFit', payload: 'contain' },
    { label: 'Заполнить окно', cmd: 'pictureFit', payload: 'cover' },
    { label: 'Улучшить картинку', cmd: 'pictureEnhance' },
    { label: 'Повышение чёткости', cmd: 'playerToggle', payload: 'upscale' },
    { label: 'Сбросить картинку', cmd: 'pictureReset' },
    {
      label: tr(
        state.subtitles?.enabled
          ? 'Выключить субтитры по умолчанию'
          : 'Включить субтитры по умолчанию',
      ),
      cmd: 'captionToggle',
    },
    { label: 'Клавиши и сочетания', cmd: 'keysPanel' },
    {
      label: tr(state.feedKeys ? 'Выключить клавиатурную ленту' : 'Включить клавиатурную ленту'),
      cmd: 'feedKeys',
    },
    { label: 'Звук вкл/выкл', cmd: 'mute', hint: 'Ctrl Shift M' },
    { label: 'Картинка в картинке', cmd: 'pip', hint: 'Ctrl Shift P' },
    { label: 'Следующее видео', cmd: 'feedNext', hint: 'Ctrl Shift →' },
    { label: 'Предыдущее видео', cmd: 'feedPrev', hint: 'Ctrl Shift ←' },
    { label: 'Автолистание в PiP', cmd: 'pipAuto' },
    { label: 'Адаптивный PiP', cmd: 'pipAdaptive' },
    { label: 'Поверх окон в PiP', cmd: 'pipOnTop' },
    {
      label: tr(state.pipBarHidden ? 'Показать полосу PiP' : 'Скрыть полосу PiP'),
      cmd: 'pipBarToggle',
      hint: 'F9',
    },
    { label: 'Выйти из PiP', cmd: 'pipClose', hint: 'Esc' },
    { label: 'Поверх всех окон', cmd: 'onTop', hint: 'Ctrl Shift O' },
    {
      label: tr(state.topbarHidden ? 'Показать верхнюю полосу' : 'Скрыть верхнюю полосу'),
      cmd: 'topbarToggle',
      hint: 'F9',
    },
    { label: 'Полный экран', cmd: 'fullscreen', hint: 'F11' },
    { label: 'Инструменты разработчика', cmd: 'devtools', hint: 'Ctrl Shift I' },
    { label: 'Папка загрузок', cmd: 'openDownloads' },
    { label: 'Скопировать диагностику', cmd: 'diagnosticsCopy' },
    { label: 'Сохранить логи…', cmd: 'logsSave' },
    { label: 'Открыть папку логов', cmd: 'logsFolder' },
    { label: 'Очистить логи', cmd: 'logsClear' },
    {
      label: tr(
        state.lowSpecMode ? 'Выключить режим для слабых ПК' : 'Включить режим для слабых ПК',
      ),
      cmd: 'lowSpecMode',
    },
    {
      label: tr(
        state.webCache !== false
          ? 'Выключить кэш элементов TikTok'
          : 'Включить кэш элементов TikTok',
      ),
      cmd: 'webCache',
    },
    { label: 'Очистить кэш элементов TikTok', cmd: 'webCacheClear' },
    {
      label: tr(
        state.updateChannel === 'dev' ? 'Канал обновлений: Стабильный' : 'Канал обновлений: Dev',
      ),
      cmd: 'updateChannel',
      payload: state.updateChannel === 'dev' ? 'stable' : 'dev',
    },
    { label: 'Проверить обновления', cmd: 'checkUpdates' },
    { label: 'О программе', cmd: 'about' },
    { label: 'Подписки', cmd: 'openUrl', payload: 'https://www.tiktok.com/following' },
    { label: 'Интересное', cmd: 'openUrl', payload: 'https://www.tiktok.com/explore' },
    { label: 'Выход', cmd: 'quit' },
  ];

  for (const rule of state.cosmetics) {
    items.push({
      label: tr(rule.enabled ? `Отключить «${tr(rule.label)}»` : `Включить «${tr(rule.label)}»`),
      cmd: 'cosmetic',
      payload: rule.id,
    });
  }

  for (const minutes of [15, 30, 60]) {
    items.push({ label: `Таймер сна: ${minutes} мин`, cmd: 'sleepTimer', payload: minutes });
  }
  items.push({ label: 'Таймер сна: до конца ролика', cmd: 'sleepMode', payload: 'end' });
  items.push({ label: 'Таймер сна: выключить', cmd: 'sleepTimer', payload: 0 });
  items.push({ label: 'Плавное затухание', cmd: 'sleepFade' });

  for (const speed of [0.5, 1, 1.5, 2]) {
    items.push({ label: `Скорость ${speed}×`, cmd: 'playerSpeed', payload: speed });
  }

  items.push(
    { label: 'Эквалайзер: речь', cmd: 'playerEqualizer', payload: 'speech' },
    { label: 'Эквалайзер: музыка', cmd: 'playerEqualizer', payload: 'music' },
    { label: 'Эквалайзер: выключить', cmd: 'playerEqualizer', payload: 'off' },
    { label: 'Моно для одного наушника', cmd: 'playerToggle', payload: 'mono' },
    { label: 'Выравнивание громкости', cmd: 'playerToggle', payload: 'normalize' },
    { label: 'Обновить аудиовыходы', cmd: 'audioDevices' },
  );

  items.push(
    { label: 'Запускать без звука', cmd: 'playerToggle', payload: 'startMuted' },
    { label: 'Повторять видео', cmd: 'playerToggle', payload: 'loop' },
    { label: 'Пауза в фоне', cmd: 'playerToggle', payload: 'pauseOnBlur' },
    {
      label: tr(state.adsSkip ? 'Выключить пропуск рекламы' : 'Включить пропуск рекламы'),
      cmd: 'adsSkip',
    },
  );

  items.push(
    {
      label: tr(state.notifications?.enabled ? 'Выключить уведомления' : 'Включить уведомления'),
      cmd: 'notifyToggle',
    },
    {
      label: tr(state.chat?.dock !== false ? 'Чат поверх ленты' : 'Чат поджимает ленту'),
      cmd: 'chatDock',
    },
  );

  for (const [index, text] of (Array.isArray(state.replies) ? state.replies : []).entries()) {
    const short = text.length > 48 ? `${text.slice(0, 47)}…` : text;
    items.push({ label: tr(`Быстрый ответ: ${short}`), cmd: 'replyInsert', payload: index });
  }

  if (state.region && state.region.proxy) {
    items.push({ label: 'Сбросить прокси', cmd: 'regionProxyClear' });
  }

  items.push(
    { label: 'Покадрово: −1 кадр', cmd: 'framePrev' },
    { label: 'Покадрово: +1 кадр', cmd: 'frameNext' },
    { label: 'Цикл A–B: поставить точку A', cmd: 'abLoopA' },
    { label: 'Цикл A–B: поставить точку B', cmd: 'abLoopB' },
    { label: 'Цикл A–B: сбросить', cmd: 'abLoopClear' },
    { label: 'Проверить внешний IP', cmd: 'regionCheckIp' },
    { label: 'Проверить связь с TikTok', cmd: 'regionTestProxy' },
    { label: 'Тема: как в системе', cmd: 'themeMode', payload: 'system' },
    { label: 'Тема: тёмная', cmd: 'themeMode', payload: 'dark' },
    {
      label: tr(state.themeAmoled ? 'AMOLED-режим: выключить' : 'AMOLED-режим: включить'),
      cmd: 'themeAmoled',
      payload: !state.themeAmoled,
    },
    {
      label: tr(
        state.themeRandomOnStart
          ? 'Новая тема при каждом запуске: выключить'
          : 'Новая тема при каждом запуске: включить',
      ),
      cmd: 'themeRandomOnStart',
      payload: !state.themeRandomOnStart,
    },
    ...(Array.isArray(api.themePalettes)
      ? api.themePalettes.map((palette) => ({
          label: `${tr('Палитра')}: ${tr(palette.label)}`,
          cmd: 'themePalette',
          payload: palette.id,
        }))
      : []),
    {
      label: `${tr('Палитра')}: ${tr('Свой цвет')}`,
      cmd: 'themePalette',
      payload: 'custom',
    },
    { label: 'Сбросить данные сайта…', cmd: 'regionResetData' },
  );

  for (const profile of state.profiles?.list || []) {
    if (profile.id === state.profiles?.active) continue;
    items.push({
      label: tr(`Переключить профиль: ${profile.name}`),
      cmd: 'profileSwitch',
      payload: profile.id,
    });
  }

  if (state.appimage && state.appimage.available) {
    items.push({
      label: state.appimage.installed
        ? 'Удалить из меню приложений'
        : 'Установить в меню приложений',
      cmd: 'appimageInstall',
    });
  }

  const plugins = state.plugins || {};
  for (const item of Array.isArray(plugins.items) ? plugins.items : []) {
    items.push({
      label: tr(
        item.enabled ? `Выключить плагин «${item.name}»` : `Включить плагин «${item.name}»`,
      ),
      cmd: 'pluginToggle',
      payload: item.id,
    });
  }
  for (const command of Array.isArray(plugins.commands) ? plugins.commands : []) {
    items.push({
      label: `${command.title} · ${command.pluginName}`,
      cmd: command.id,
    });
  }
  for (const row of Array.isArray(plugins.rows) ? plugins.rows : []) {
    items.push({
      label: `${row.label} · ${row.pluginName}`,
      cmd: row.id,
    });
  }

  const openTabs = Array.isArray(state.tabs?.items) ? state.tabs.items : [];
  if (openTabs.length > 0) {
    if (state.tabs?.activeId && state.tabs.activeId !== 'feed') {
      items.push({ label: 'Вернуться к ленте', cmd: 'tabReturnFeed' });
      items.push({ label: 'Закрыть вкладку', cmd: 'tabClose', hint: 'Ctrl W' });
    }
    items.push({ label: 'Закрыть все вкладки', cmd: 'tabCloseAll' });
  }

  return items;
}

function shortOmniboxText(value, max = 56) {
  const text = String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function omniboxHandleAction(handle) {
  const clean = String(handle || '')
    .trim()
    .replace(/^@+/, '');
  const profileUrl = `https://www.tiktok.com/@${clean}`;
  return [
    {
      label: tr('Открыть профиль @{0}').replace('{0}', clean),
      cmd: 'openUrl',
      payload: profileUrl,
      tabCmd: 'tabOpen',
      tabPayload: { url: profileUrl, title: `@${clean}` },
      badge: tr('Профиль'),
      dataLabel: true,
    },
    {
      label: tr('Открыть @{0} во вкладке').replace('{0}', clean),
      cmd: 'tabOpen',
      payload: { url: profileUrl, title: `@${clean}` },
      badge: tr('Вкладка'),
      dataLabel: true,
    },
  ];
}

function omniboxSearchActions(searchText) {
  const clean = shortOmniboxText(searchText, 48);
  return [
    {
      label: tr('Искать в TikTok: «{0}»').replace('{0}', clean),
      cmd: 'sideNavSearch',
      payload: searchText,
      tabCmd: 'sideNavSearch',
      tabPayload: { query: searchText, inTab: true },
      badge: tr('Поиск'),
      dataLabel: true,
    },
    {
      label: tr('Искать «{0}» во вкладке').replace('{0}', clean),
      cmd: 'sideNavSearch',
      payload: { query: searchText, inTab: true },
      badge: tr('Вкладка'),
      dataLabel: true,
    },
  ];
}

function omniboxTabRows(openTabs, query = '') {
  const rows = [];
  if (state.tabs?.activeId && state.tabs.activeId !== 'feed') {
    const feedLabel = tr('Лента');
    if (!query || feedLabel.toLowerCase().includes(query) || 'лента'.includes(query)) {
      rows.push({
        label: feedLabel,
        sublabel: state.tabs.feedUrl || '',
        badge: tr('Вкладка'),
        cmd: 'tabReturnFeed',
        dataLabel: Boolean(state.tabs.feedUrl),
      });
    }
  }
  for (const tab of openTabs) {
    const title = tab.title || tab.url || '';
    const haystack = `${title} ${tab.url || ''}`.toLowerCase();
    if (!query || haystack.includes(query)) {
      rows.push({
        label: title,
        sublabel: tab.url || '',
        badge: tr('Вкладка'),
        cmd: 'tabSwitch',
        payload: tab.id,
        dataLabel: true,
      });
    }
  }
  return rows;
}

function omniboxItems(rawQuery) {
  const trimmed = String(rawQuery || '').trim();
  const query = trimmed.toLowerCase();
  const commands = paletteItems();
  const openTabs = Array.isArray(state.tabs?.items) ? state.tabs.items : [];

  if (!trimmed) {
    return [...omniboxTabRows(openTabs), ...commands];
  }

  if (trimmed.startsWith('>')) {
    const cmdQuery = trimmed.slice(1).trim().toLowerCase();
    if (!cmdQuery) return commands;
    return commands.filter((item) => {
      const raw = item.label.toLowerCase();
      const translated = tr(item.label).toLowerCase();
      return translated.includes(cmdQuery) || raw.includes(cmdQuery);
    });
  }

  if (trimmed.startsWith('?')) {
    const searchText = trimmed.slice(1).trim();
    return searchText ? omniboxSearchActions(searchText) : [];
  }

  const results = [];

  const handleMatch = /^@([a-zA-Z0-9._]{1,64})$/.exec(trimmed);
  if (handleMatch) {
    results.push(...omniboxHandleAction(handleMatch[1]));
  }

  if (/^https?:\/\/(?:[^/]+\.)?tiktok\.com\//i.test(trimmed)) {
    results.push(
      {
        label: trimmed,
        badge: tr('Ссылка'),
        cmd: 'openUrl',
        payload: trimmed,
        tabCmd: 'tabOpen',
        tabPayload: { url: trimmed },
        dataLabel: true,
      },
      {
        label: tr('Открыть во вкладке'),
        sublabel: trimmed,
        badge: tr('Вкладка'),
        cmd: 'tabOpen',
        payload: { url: trimmed },
        dataLabel: true,
      },
    );
  }

  results.push(...omniboxTabRows(openTabs, query));

  for (const item of commands) {
    const raw = item.label.toLowerCase();
    const translated = tr(item.label).toLowerCase();
    if (translated.includes(query) || raw.includes(query)) {
      results.push(item);
    }
  }

  const notes = Array.isArray(state.creatorNotes) ? state.creatorNotes : [];
  let noteHits = 0;
  for (const entry of notes) {
    const tagsText = Array.isArray(entry.tags) ? entry.tags.map((tag) => `#${tag}`).join(' ') : '';
    const haystack = `${entry.author || ''} ${entry.note || ''} ${tagsText}`.toLowerCase();
    if (!haystack.includes(query)) continue;
    results.push({
      label: entry.author,
      sublabel: [tagsText, shortOmniboxText(entry.note, 64)].filter(Boolean).join(' · '),
      badge: tr('Автор'),
      cmd: 'creatorNoteOpen',
      payload: entry.author,
      tabCmd: 'creatorNoteOpen',
      tabPayload: { author: entry.author, inTab: true },
      dataLabel: true,
    });
    noteHits += 1;
    if (noteHits >= 6) break;
  }

  const bookmarks = Array.isArray(state.library?.items) ? state.library.items : [];
  const seenUrls = new Set();
  let bookmarkHits = 0;
  for (const item of bookmarks) {
    const tags = Array.isArray(item.tags) ? item.tags : [];
    const haystack =
      `${item.title || ''} ${item.author || ''} ${item.note || ''} ${tags.join(' ')} ${item.url || ''}`.toLowerCase();
    if (!haystack.includes(query)) continue;
    if (item.url) seenUrls.add(item.url);
    const authorText = item.author
      ? item.author.startsWith('@')
        ? item.author
        : `@${item.author}`
      : '';
    const timeText = item.time > 0 ? formatTime(item.time) : '';
    const tagsText = tags.length ? tags.map((tag) => `#${tag}`).join(' ') : '';
    results.push({
      label: item.title || authorText || item.url,
      sublabel: [authorText, timeText, tagsText, shortOmniboxText(item.note, 48)]
        .filter(Boolean)
        .join(' · '),
      badge: tr('Закладка'),
      cmd: 'libraryOpen',
      payload: item.id,
      tabCmd: 'libraryOpen',
      tabPayload: { id: item.id, inTab: true },
      dataLabel: true,
    });
    bookmarkHits += 1;
    if (bookmarkHits >= 6) break;
  }

  const historyItems = Array.isArray(state.history) ? state.history : [];
  let historyHits = 0;
  for (const entry of historyItems) {
    if (entry.url && seenUrls.has(entry.url)) continue;
    const haystack = `${entry.title || ''} ${entry.author || ''} ${entry.url || ''}`.toLowerCase();
    if (!haystack.includes(query)) continue;
    const authorText = entry.author
      ? entry.author.startsWith('@')
        ? entry.author
        : `@${entry.author}`
      : '';
    results.push({
      label: entry.title || authorText || entry.url,
      sublabel: authorText,
      badge: tr('История'),
      cmd: 'historyOpen',
      payload: entry.id,
      tabCmd: 'historyOpen',
      tabPayload: { id: entry.id, inTab: true },
      dataLabel: true,
    });
    historyHits += 1;
    if (historyHits >= 6) break;
  }

  if (results.length === 0 && trimmed.length >= 2 && !trimmed.startsWith('@')) {
    results.push(...omniboxSearchActions(trimmed));
  }

  return results;
}

let pluginOmniboxItems = [];
let pluginOmniboxQueryText = '';
let pluginOmniboxSeq = 0;
let pluginOmniboxTimer = null;

function mergePluginOmniboxItems(items, rawQuery) {
  const trimmed = String(rawQuery || '').trim();
  if (!trimmed || !pluginOmniboxItems.length || trimmed !== pluginOmniboxQueryText) return items;
  const pluginRows = pluginOmniboxItems.map((entry) => ({
    label: String(entry.label || ''),
    sublabel: entry.sublabel ? String(entry.sublabel) : undefined,
    badge: entry.badge ? String(entry.badge) : tr('Плагин'),
    hint: entry.hint ? String(entry.hint) : undefined,
    cmd: 'pluginOmniboxSelect',
    payload: {
      pluginId: entry.pluginId,
      providerId: entry.providerId,
      itemId: entry.id,
    },
    dataLabel: true,
  }));
  return [...pluginRows, ...items];
}

function schedulePluginOmniboxQuery(rawQuery) {
  clearTimeout(pluginOmniboxTimer);
  const trimmed = String(rawQuery || '').trim();
  if (!trimmed || !state.plugins?.hasOmniboxProviders || state.safeMode === true) {
    pluginOmniboxItems = [];
    pluginOmniboxQueryText = '';
    return;
  }
  const seq = ++pluginOmniboxSeq;
  pluginOmniboxTimer = setTimeout(async () => {
    try {
      const res = await window.octoPlugins?.action?.('omniboxQuery', { query: trimmed });
      if (seq !== pluginOmniboxSeq || !state.palette) return;
      if (String(el.paletteInput?.value || '').trim() !== trimmed) return;
      pluginOmniboxQueryText = trimmed;
      pluginOmniboxItems = Array.isArray(res?.items) ? res.items : [];
      paletteFiltered = mergePluginOmniboxItems(
        omniboxItems(el.paletteInput.value),
        el.paletteInput.value,
      );
      if (paletteIndex >= paletteFiltered.length) {
        paletteIndex = Math.max(0, paletteFiltered.length - 1);
      }
      renderPaletteList();
    } catch {
      /* провайдер омнибокса не ответил */
    }
  }, 80);
}

function renderPaletteList() {
  el.paletteList.replaceChildren();

  if (!paletteFiltered.length) {
    el.paletteInput.removeAttribute('aria-activedescendant');
    const empty = document.createElement('div');
    empty.className = 'palette-empty';
    empty.textContent = 'Ничего не найдено';
    el.paletteList.append(empty);
    return;
  }

  paletteFiltered.forEach((item, index) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.id = `paletteOpt-${index}`;
    row.className = `palette-item${index === paletteIndex ? ' is-active' : ''}`;
    row.dataset.index = String(index);
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(index === paletteIndex));

    if (item.sublabel || item.badge) {
      const main = document.createElement('span');
      main.className = 'palette-item-main';

      const title = document.createElement('span');
      title.className = 'palette-item-title';
      if (item.dataLabel) title.setAttribute('data-i18n-skip', '');
      title.textContent = item.label;
      main.append(title);

      if (item.sublabel) {
        const sub = document.createElement('span');
        sub.className = 'palette-item-sub';
        sub.setAttribute('data-i18n-skip', '');
        sub.textContent = item.sublabel;
        main.append(sub);
      }

      row.append(main);

      const meta = document.createElement('span');
      meta.className = 'palette-item-meta';
      if (item.badge) {
        const badge = document.createElement('span');
        badge.className = 'palette-badge';
        badge.textContent = item.badge;
        meta.append(badge);
      }
      if (item.hint) {
        const kbd = document.createElement('kbd');
        kbd.textContent = item.hint;
        meta.append(kbd);
      }
      row.append(meta);
    } else {
      const label = document.createElement('span');
      label.textContent = item.label;
      row.append(label);

      if (item.hint) {
        const kbd = document.createElement('kbd');
        kbd.textContent = item.hint;
        row.append(kbd);
      }
    }

    el.paletteList.append(row);
  });

  const active = el.paletteList.children[paletteIndex];
  if (active && active.id) {
    el.paletteInput.setAttribute('aria-activedescendant', active.id);
  } else {
    el.paletteInput.removeAttribute('aria-activedescendant');
  }
  if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
}

function filterPalette() {
  const raw = el.paletteInput.value;
  paletteFiltered = mergePluginOmniboxItems(omniboxItems(raw), raw);

  if (paletteIndex >= paletteFiltered.length) {
    paletteIndex = Math.max(0, paletteFiltered.length - 1);
  }
  renderPaletteList();
  schedulePluginOmniboxQuery(raw);
}

function movePalette(delta) {
  if (!paletteFiltered.length) return;
  paletteIndex = (paletteIndex + delta + paletteFiltered.length) % paletteFiltered.length;
  renderPaletteList();
}

function activatePalette(index, { inTab = false } = {}) {
  const item = paletteFiltered[index];
  if (!item) return;
  api.cmd('palette');
  if (item.cmd === 'pluginOmniboxSelect') {
    window.octoPlugins
      ?.action?.('omniboxSelect', { ...(item.payload || {}), inTab })
      .catch(() => {});
    return;
  }
  if (inTab && item.tabCmd) {
    api.cmd(item.tabCmd, item.tabPayload);
    return;
  }
  if (inTab && item.cmd === 'openUrl' && typeof item.payload === 'string') {
    api.cmd('openUrl', { url: item.payload, inTab: true });
    return;
  }
  api.cmd(item.cmd, item.payload);
}

function renderPalette() {
  el.palette.hidden = !state.palette;
  el.paletteInput.setAttribute('aria-expanded', String(Boolean(state.palette)));

  if (state.palette && !paletteWasOpen) {
    el.paletteInput.value = '';
    paletteIndex = 0;
    filterPalette();
    el.paletteInput.focus();
  } else if (!state.palette && paletteWasOpen) {
    el.paletteInput.removeAttribute('aria-activedescendant');
    el.paletteInput.blur();
  }

  paletteWasOpen = Boolean(state.palette);
}
