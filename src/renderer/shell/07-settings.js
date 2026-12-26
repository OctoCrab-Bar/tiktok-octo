'use strict';

function renderSleep() {
  const ends = Number(state.sleepTimerEnds) || 0;
  const mode = state.sleepTimerMode || 'off';
  const active = mode === 'minutes' && ends > Date.now();
  el.sleepLabel.textContent = active
    ? `Таймер сна · ${formatRemaining(ends - Date.now())}`
    : 'Таймер сна';

  const minutes = active ? Number(state.sleepTimerMinutes) || 0 : 0;
  for (const button of el.panel.querySelectorAll('[data-sleep]')) {
    const value = Number(button.dataset.sleep);
    const selected = value !== 0 && value === minutes;
    button.classList.toggle('is-on', selected);
    button.setAttribute('aria-pressed', String(selected));
  }

  setSwitch(el.rowSleepEnd, mode === 'end');
  setSwitch(el.rowSleepFade, Boolean(state.sleepTimerFade));

  const total = Math.max(1, Number(state.sleepTimerVideos) || 3);
  const left = mode === 'videos' ? Math.max(0, Number(state.sleepTimerVideosLeft) || 0) : 0;
  el.sleepVideosLabel.textContent =
    mode === 'videos' ? `Стоп после видео · осталось ${left}` : 'Стоп после видео';
  el.sleepVideosValue.textContent = String(mode === 'videos' ? left : total);
  el.sleepVideosValue.classList.toggle('is-on', mode === 'videos');
}

/** Прогресс и таймкод в полосе PiP. */
function renderPipProgress() {
  if (!state.pip) pipSeeking = false;
  if (pipSeeking || Date.now() < pipSeekHold) return;

  const duration = Math.max(0, Number(state.pipDuration) || 0);
  const time = Math.max(0, Number(state.pipTime) || 0);
  const fraction = duration > 0 ? Math.min(1, time / duration) : 0;

  el.pipSeek.value = String(Math.round(fraction * 1000));
  el.pipSeek.style.setProperty('--progress', `${(fraction * 100).toFixed(1)}%`);
  el.pipTime.textContent = duration > 0 ? `${formatTime(time)} / ${formatTime(duration)}` : '—';
}

function renderPlayer() {
  const player = state.player || { speed: 1 };
  for (const button of el.panel.querySelectorAll('[data-player-speed]')) {
    const value = Number(button.dataset.playerSpeed);
    const active = Math.abs(value - Number(player.speed || 1)) < 0.001;
    button.classList.toggle('is-on', active);
    button.setAttribute('aria-pressed', String(active));
  }

  // Пока пользователь тянет ползунок, не перебиваем его значениями из main.
  if (document.activeElement !== el.volumeRange) {
    const volume = player.volume === undefined ? 1 : Number(player.volume);
    const percent = Math.round(Math.min(2, Math.max(0, volume || 0)) * 100);
    el.volumeRange.value = String(percent);
    paintVolume(percent);
  }

  if (document.activeElement !== el.eqSelect) {
    el.eqSelect.value = player.equalizer || 'off';
  }

  setSwitch(el.rowStartMuted, player.startMuted);
  setSwitch(el.rowStickySpeed, player.stickySpeed !== false);
  setSwitch(el.rowLoop, player.loop);
  const ab = state.abLoop || {};
  if (ab.enabled && ab.a !== null && ab.b !== null) {
    el.abLoopValue.textContent = `${formatTime(ab.a)} – ${formatTime(ab.b)}`;
  } else if (ab.a !== null) {
    el.abLoopValue.textContent = `A: ${formatTime(ab.a)}`;
  } else if (ab.b !== null) {
    el.abLoopValue.textContent = `B: ${formatTime(ab.b)}`;
  } else {
    el.abLoopValue.textContent = 'Выкл';
  }
  setSwitch(el.rowPauseBlur, player.pauseOnBlur);
  setSwitch(el.rowMono, player.mono);
  setSwitch(el.rowNormalize, player.normalize);
  setSwitch(el.rowKeepAwake, state.keepAwake);
  el.idlePauseSelect.value = String(Number(state.idlePause) || 0);
  renderAudioSinks(player);

  const hardware = state.hardwareVideo || { enabled: false, supported: false };
  el.rowHardwareVideo.hidden = !hardware.supported;
  el.hardwareVideoNote.hidden = !hardware.supported;
  setSwitch(el.rowHardwareVideo, hardware.enabled);
  setSwitch(el.rowReelVeil, state.reelVeil !== false);
  setSwitch(el.rowSmoothScroll, state.smoothScroll !== false);

  const quality = state.videoQuality || {};
  const width = Math.max(0, Number(quality.width) || 0);
  const height = Math.max(0, Number(quality.height) || 0);
  const bitrate = Math.max(0, Number(quality.bitrate) || 0);
  if (!width || !height) {
    el.videoQualityValue.textContent = '—';
  } else if (bitrate > 0) {
    const mbps = (bitrate / 1000).toFixed(1).replace('.', ',');
    el.videoQualityValue.textContent = `${width}×${height} · ~${mbps} ${tr('Мбит/с')}`;
  } else {
    el.videoQualityValue.textContent = `${width}×${height}`;
  }
  el.videoHevcValue.textContent = quality.hevc ? tr('поддерживается') : tr('не поддерживается');
}

let sinkSignature = '';

/** Список аудиовыходов приходит из страницы: в main нет mediaDevices. */
function renderAudioSinks(player) {
  const devices = Array.isArray(state.audioDevices) ? state.audioDevices : [];
  const selected = typeof player.sinkId === 'string' ? player.sinkId : '';
  const signature = `${state.language || 'ru'}#${selected}#${devices.map((device) => `${device.id}:${device.label}`).join('|')}`;
  if (signature === sinkSignature) return;
  sinkSignature = signature;

  const label = (index) => tr('Выход {0}').replace('{0}', String(index + 1));
  const options = [{ id: '', label: 'Системный вывод', skip: false }];
  devices.forEach((device, index) => {
    options.push({ id: device.id, label: device.label || label(index), skip: true });
  });
  // Выбранного устройства может уже не быть в системе — не подменяем его чужим.
  if (selected && !options.some((item) => item.id === selected)) {
    options.push({ id: selected, label: 'Выбранное устройство', skip: false });
  }

  el.audioSinkSelect.replaceChildren(
    ...options.map((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      option.selected = item.id === selected;
      if (item.skip) option.dataset.i18nSkip = '1';
      return option;
    }),
  );
  el.audioSinkSelect.value = selected;
}

/** Редактор горячих клавиш: профили, строки команд и подсветка конфликтов. */
function renderKeymap() {
  const keymap = state.keymap || { profile: 'default', profiles: [], rows: [] };
  const profiles = Array.isArray(keymap.profiles) ? keymap.profiles : [];
  const rows = Array.isArray(keymap.rows) ? keymap.rows : [];

  const profileSignature = `${keymap.profile}#${profiles
    .map((profile) => `${profile.id}:${profile.label}`)
    .join('|')}`;
  if (profileSignature !== keymapProfileSignature) {
    keymapProfileSignature = profileSignature;
    el.keymapProfile.replaceChildren(
      ...profiles.map((profile) => {
        const option = document.createElement('option');
        option.value = profile.id;
        option.textContent = profile.label;
        option.selected = profile.id === keymap.profile;
        return option;
      }),
    );
    el.keymapProfile.value = keymap.profile;
  }

  setSwitch(el.rowFeedKeys, state.feedKeys !== false);

  const signature = `${capturing || ''}#${rows.map((row) => `${row.id}:${row.keys}`).join('|')}`;
  if (signature === keymapSignature) return;
  keymapSignature = signature;

  const counts = new Map();
  for (const row of rows) {
    if (!row.keys) continue;
    counts.set(row.keys, (counts.get(row.keys) || 0) + 1);
  }

  el.keymapRows.replaceChildren(
    ...rows.map((row) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'keymap-row';
      button.dataset.keymap = row.id;
      button.classList.toggle('is-capturing', capturing === row.id);
      button.classList.toggle('is-conflict', Boolean(row.keys) && (counts.get(row.keys) || 0) > 1);

      const label = document.createElement('span');
      label.className = 'keymap-label';
      label.textContent = row.label;

      const key = document.createElement('kbd');
      key.className = 'keymap-key';
      key.textContent = capturing === row.id ? 'Нажмите сочетание…' : row.keys || 'Не назначено';

      button.append(label, key);
      return button;
    }),
  );
}

/** Подсказка под «Повышением чёткости»: что сейчас с апскейлом активного ролика. */
const UPSCALE_NOTES = {
  off: 'Апскейл и адаптивная резкость на видеокарте (как AMD FSR). Ползунок «Резкость» задаёт силу.',
  idle: 'Ждём видео на экране.',
  active: 'Работает: кадр обрабатывается на видеокарте.',
  blocked: 'Сайт не разрешает обрабатывать кадры этого ролика — он показан как есть.',
  unsupported: 'Видеокарта недоступна (нет WebGL или программная отрисовка) — функция не работает.',
  error: 'Не удалось обработать кадр — ролик показан как есть.',
};

/** Картинка и субтитры: ползунки, «вписать/заполнить» и тумблеры. */
function renderPicture() {
  const player = state.player || {};
  const subtitles = state.subtitles || {};

  if (document.activeElement !== el.brightnessRange) {
    el.brightnessRange.value = String(Math.round(player.brightness ?? 100));
  }
  paintRange(el.brightnessRange, el.brightnessValue, Number(el.brightnessRange.value));

  if (document.activeElement !== el.contrastRange) {
    el.contrastRange.value = String(Math.round(player.contrast ?? 100));
  }
  paintRange(el.contrastRange, el.contrastValue, Number(el.contrastRange.value));

  if (document.activeElement !== el.sharpnessRange) {
    el.sharpnessRange.value = String(Math.round(player.sharpness ?? 0));
  }
  paintRange(el.sharpnessRange, el.sharpnessValue, Number(el.sharpnessRange.value));

  if (document.activeElement !== el.warmthRange) {
    el.warmthRange.value = String(Math.round(player.warmth ?? 0));
  }
  paintRange(el.warmthRange, el.warmthValue, Number(el.warmthRange.value));

  setSwitch(el.rowUpscale, player.upscale);
  el.upscaleNote.textContent = tr(UPSCALE_NOTES[state.upscaleStatus] || UPSCALE_NOTES.off);

  if (document.activeElement !== el.captionSizeRange) {
    el.captionSizeRange.value = String(Math.round(subtitles.size ?? 100));
  }
  paintRange(el.captionSizeRange, el.captionSizeValue, Number(el.captionSizeRange.value));

  const fit = player.fit === 'contain' || player.fit === 'cover' ? player.fit : 'auto';
  for (const button of el.panel.querySelectorAll('[data-picture-fit]')) {
    const active = button.dataset.pictureFit === fit;
    button.classList.toggle('is-on', active);
    button.setAttribute('aria-pressed', String(active));
  }

  setSwitch(el.rowCaptions, subtitles.enabled);
  setSwitch(el.rowCaptionBg, subtitles.background !== false);
  setSwitch(el.rowCaptionOutline, subtitles.outline !== false);

  el.videoDateValue.textContent = state.videoDate || '—';
}

let qrSignature = '';

/** QR рисуем на canvas: CSP не нужно расширять ради картинки из data:. */
function renderQr() {
  const qr = state.qr;
  el.qrCard.hidden = !qr;
  if (!qr) {
    qrSignature = '';
    return;
  }

  el.qrUrl.textContent = qr.url;
  const signature = `${qr.url}#${qr.count}`;
  if (signature === qrSignature) return;
  qrSignature = signature;

  const canvas = el.qrCanvas;
  const context = canvas.getContext('2d');
  if (!context) return;

  const size = canvas.width;
  const cell = size / qr.count;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#000000';
  for (let y = 0; y < qr.count; y += 1) {
    const row = qr.rows[y] || '';
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== '1') continue;
      context.fillRect(
        Math.floor(x * cell),
        Math.floor(y * cell),
        Math.ceil(cell),
        Math.ceil(cell),
      );
    }
  }
}

/** Компактный пульт: без сайта и видео, только управление. */
function renderBar() {
  const bar = Boolean(state.barOnly);
  document.body.classList.toggle('is-bar', bar);
  el.baronly.hidden = !bar;
  if (!bar) return;

  const baseTitle = prettyTitle(state.title);
  el.barTitle.textContent =
    toastText ||
    (window.octoUiCustom
      ? window.octoUiCustom.getPageTitle('baronly', baseTitle, state.uiCustom)
      : baseTitle);
  el.barTitle.classList.toggle('is-toast', Boolean(toastText));
  el.barPlay.classList.toggle('is-playing', Boolean(state.playing));
  el.barPlay.title = state.playing ? 'Пауза' : 'Играть';
  el.barPlay.setAttribute('aria-label', state.playing ? 'Пауза' : 'Играть');
  el.barMute.classList.toggle('is-on', Boolean(state.muted));
  el.barMute.setAttribute('aria-pressed', String(Boolean(state.muted)));

  if (document.activeElement !== el.barVolume) {
    const percent = Math.round(Math.min(2, Math.max(0, Number(state.player?.volume ?? 1))) * 100);
    el.barVolume.value = String(percent);
    paintBarVolume(percent);
  }
}

/** Полоска ширины чата: видна только когда открыта мини-панель и не в PiP/полосе. */
function renderChatHandle() {
  const chat = state.chat || {};
  const visible =
    Boolean(chat.open) && !chat.full && !state.pip && !state.barOnly && !state.chromeHidden;
  el.chatResize.hidden = !visible;
  if (!visible) return;
  if (chatDrag) return; // во время перетаскивания позицией управляет pointermove
  el.chatResize.style.left = `${chatLeftOffset() + clampChatWidth(chat.width || 420)}px`;
}

function renderNotifications() {
  const settings = state.notifications || {};
  setSwitch(el.rowNotify, settings.enabled);
  setSwitch(el.rowNotifyQuiet, settings.quietFocused !== false);
  setSwitch(el.rowNotifyDnd, settings.dnd);

  if (document.activeElement !== el.notifyFrom) {
    el.notifyFrom.value = settings.dndFrom || '23:00';
  }
  if (document.activeElement !== el.notifyTo) {
    el.notifyTo.value = settings.dndTo || '08:00';
  }
}

function renderReplies() {
  const replies = Array.isArray(state.replies) ? state.replies : [];
  if (document.activeElement === el.repliesInput) return;
  const text = replies.join('\n');
  if (el.repliesInput.value !== text) el.repliesInput.value = text;
}

let librarySignature = '';
let statsSignature = '';

function tagColorIndex(tag) {
  let hash = 0;
  const text = String(tag || '').toLowerCase();
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return hash % 6;
}

function createLibraryItem(item, inQueue) {
  const wrapper = document.createElement('div');
  wrapper.className = 'library-item';
  wrapper.dataset.id = item.id;

  const head = document.createElement('div');
  head.className = 'library-head';

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'library-open';
  open.dataset.libraryOpen = '1';
  open.dataset.i18nSkip = '1';
  open.textContent = item.title || item.url;

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'library-remove';
  remove.dataset.libraryRemove = '1';
  remove.title = 'Удалить';
  remove.setAttribute('aria-label', 'Удалить');
  remove.textContent = '×';

  head.append(open, remove);

  const meta = document.createElement('div');
  meta.className = 'library-meta';
  meta.dataset.i18nSkip = '1';
  meta.textContent = [item.author ? `@${item.author}` : '', formatTime(item.time)]
    .filter(Boolean)
    .join(' · ');

  const itemTags = Array.isArray(item.tags) ? item.tags : [];
  let tagsRow = null;
  if (itemTags.length) {
    tagsRow = document.createElement('div');
    tagsRow.className = 'library-item-tags';
    tagsRow.append(
      ...itemTags.map((tag) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `library-tag library-tag--c${tagColorIndex(tag)}${
          activeLibraryTag === tag.toLowerCase() ? ' is-active' : ''
        }`;
        chip.dataset.libraryTagFilter = tag.toLowerCase();
        chip.dataset.i18nSkip = '1';
        chip.textContent = `#${tag}`;
        return chip;
      }),
    );
  }

  const note = document.createElement('input');
  note.type = 'text';
  note.className = 'library-note';
  note.dataset.libraryNote = '1';
  note.placeholder = 'Заметка';
  note.setAttribute('aria-label', 'Заметка');
  note.value = item.note || '';

  const tagsInput = document.createElement('input');
  tagsInput.type = 'text';
  tagsInput.className = 'library-note library-tags-input';
  tagsInput.dataset.libraryTags = '1';
  tagsInput.placeholder = 'Теги через запятую';
  tagsInput.setAttribute('aria-label', 'Теги через запятую');
  tagsInput.value = itemTags.join(', ');

  const actions = document.createElement('div');
  actions.className = 'library-actions';

  const queue = document.createElement('button');
  queue.type = 'button';
  queue.className = `library-chip${inQueue ? ' is-on' : ''}`;
  queue.dataset.libraryQueue = '1';
  queue.textContent = inQueue ? 'Из очереди' : 'В очередь';
  queue.setAttribute('aria-pressed', String(inQueue));
  actions.append(queue);

  if (item.hasLocalFile) {
    const offline = document.createElement('button');
    offline.type = 'button';
    offline.className = 'library-chip library-chip--offline';
    offline.dataset.libraryOffline = '1';
    offline.textContent = 'Оффлайн';
    actions.append(offline);
  }

  wrapper.append(head, meta);
  if (tagsRow) wrapper.append(tagsRow);
  wrapper.append(note, tagsInput, actions);
  return wrapper;
}

function renderLibraryTagsBar(items) {
  if (!el.libraryTagsBar) return;
  const counts = new Map();
  for (const item of items) {
    for (const tag of Array.isArray(item.tags) ? item.tags : []) {
      const key = tag.toLowerCase();
      const prev = counts.get(key) || { key, label: tag, count: 0 };
      prev.count += 1;
      counts.set(key, prev);
    }
  }
  if (activeLibraryTag && !counts.has(activeLibraryTag)) {
    activeLibraryTag = '';
  }
  if (counts.size === 0) {
    el.libraryTagsBar.hidden = true;
    el.libraryTagsBar.replaceChildren();
    return;
  }
  el.libraryTagsBar.hidden = false;
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = `library-tag${activeLibraryTag ? '' : ' is-active'}`;
  allBtn.dataset.libraryTag = '';
  allBtn.textContent = 'Все';

  const sorted = [...counts.values()].sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  el.libraryTagsBar.replaceChildren(
    allBtn,
    ...sorted.map((entry) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `library-tag library-tag--c${tagColorIndex(entry.label)}${
        activeLibraryTag === entry.key ? ' is-active' : ''
      }`;
      btn.dataset.libraryTag = entry.key;
      btn.dataset.i18nSkip = '1';
      btn.textContent = `#${entry.label} · ${entry.count}`;
      return btn;
    }),
  );
}

function renderLibrary() {
  const library = state.library || { items: [], queue: [] };
  const items = Array.isArray(library.items) ? library.items : [];
  const queue = new Set(Array.isArray(library.queue) ? library.queue : []);
  const query = el.librarySearch.value.trim().toLowerCase();

  renderLibraryTagsBar(items);

  const visible = items.filter((item) => {
    const tags = Array.isArray(item.tags) ? item.tags : [];
    if (activeLibraryTag && !tags.some((t) => t.toLowerCase() === activeLibraryTag)) {
      return false;
    }
    if (!query) return true;
    return `${item.title} ${item.author} ${item.note} ${tags.join(' ')}`
      .toLowerCase()
      .includes(query);
  });

  el.libraryEmpty.hidden = visible.length > 0;
  el.libraryEmpty.textContent = items.length
    ? 'Ничего не найдено'
    : 'Пока пусто: сохраните ролик кнопкой выше.';

  const signature = `${state.language || 'ru'}#${activeLibraryTag}#${query}#${visible
    .map(
      (item) =>
        `${item.id}:${item.note}:${(item.tags || []).join(',')}:${item.title}:${
          item.hasLocalFile ? 1 : 0
        }:${queue.has(item.id) ? 1 : 0}`,
    )
    .join('|')}`;
  if (signature === librarySignature) return;
  librarySignature = signature;

  el.libraryList.replaceChildren(
    ...visible.map((item) => createLibraryItem(item, queue.has(item.id))),
  );
}

let historySignature = '';
let creatorNotesSignature = '';
let profilesSignature = '';

function renderProfiles() {
  const profiles = state.profiles || { active: 'default', list: [] };
  const list = Array.isArray(profiles.list) ? profiles.list : [];
  const signature = `${profiles.active}#${list.map((p) => `${p.id}:${p.name}`).join('|')}`;
  el.btnProfileDelete.disabled = !profiles.active || profiles.active === 'default';
  if (signature === profilesSignature) return;
  profilesSignature = signature;

  el.profileSelect.replaceChildren(
    ...list.map((item) => {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.name;
      if (item.id !== 'default') opt.dataset.i18nSkip = '1';
      opt.selected = item.id === profiles.active;
      return opt;
    }),
  );
  el.profileSelect.value = profiles.active || 'default';
}

function renderHistory() {
  const list = Array.isArray(state.history) ? state.history : [];
  const query = el.historySearch.value.trim().toLowerCase();
  const visible = list
    .filter((item) => {
      if (!query) return true;
      return `${item.title} ${item.author}`.toLowerCase().includes(query);
    })
    .slice(0, 60);

  el.historyEmpty.hidden = visible.length > 0;
  el.historyEmpty.textContent = list.length
    ? 'Ничего не найдено'
    : 'История просмотров пока пуста.';

  const signature = `${state.language || 'ru'}#${query}#${visible.map((item) => `${item.id}:${item.title}`).join('|')}`;
  if (signature === historySignature) return;
  historySignature = signature;

  el.historyList.replaceChildren(
    ...visible.map((item) => {
      const row = document.createElement('div');
      row.className = 'library-item';
      row.dataset.id = item.id;

      const head = document.createElement('div');
      head.className = 'library-head';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'library-open';
      openBtn.dataset.historyOpen = '1';
      openBtn.dataset.i18nSkip = '1';
      openBtn.textContent = item.title || item.author || item.url;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'library-remove';
      removeBtn.dataset.historyRemove = '1';
      removeBtn.setAttribute('aria-label', tr('Удалить'));
      removeBtn.textContent = '×';

      head.append(openBtn, removeBtn);

      if (item.author) {
        const meta = document.createElement('div');
        meta.className = 'library-meta';
        meta.dataset.i18nSkip = '1';
        meta.textContent = `@${item.author}`;
        row.append(head, meta);
      } else {
        row.append(head);
      }
      return row;
    }),
  );
}

function renderCreatorNotes() {
  const list = Array.isArray(state.creatorNotes) ? state.creatorNotes : [];
  const signature = `${state.language || 'ru'}#${list
    .map((item) => `${item.author}:${item.note}:${(item.tags || []).join(',')}`)
    .join('|')}`;
  if (signature === creatorNotesSignature) return;
  creatorNotesSignature = signature;

  el.creatorNotesList.replaceChildren(
    ...list.map((item) => {
      const row = document.createElement('div');
      row.className = 'library-item';
      row.dataset.author = item.author;

      const head = document.createElement('div');
      head.className = 'library-head';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'library-open';
      openBtn.dataset.creatorOpen = '1';
      openBtn.dataset.i18nSkip = '1';
      openBtn.textContent = item.author;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'library-remove';
      removeBtn.dataset.creatorRemove = '1';
      removeBtn.setAttribute('aria-label', tr('Удалить'));
      removeBtn.textContent = '×';

      head.append(openBtn, removeBtn);
      row.append(head);

      const details = [
        ...(Array.isArray(item.tags) && item.tags.length
          ? [item.tags.map((t) => `#${t}`).join(' ')]
          : []),
        ...(item.note ? [item.note] : []),
      ].join(' · ');
      if (details) {
        const meta = document.createElement('div');
        meta.className = 'library-meta';
        meta.dataset.i18nSkip = '1';
        meta.textContent = details;
        row.append(meta);
      }
      return row;
    }),
  );
}

function renderStats() {
  const stats = state.stats || {};
  const today = stats.today || { minutes: 0, videos: 0 };
  const week = stats.week || { minutes: 0, videos: 0 };
  const authors = Array.isArray(stats.topAuthors) ? stats.topAuthors : [];

  el.statsToday.textContent = String(Number(today.minutes) || 0);
  el.statsTodayVideos.textContent = String(Number(today.videos) || 0);
  el.statsWeek.textContent = String(Number(week.minutes) || 0);
  el.statsWeekVideos.textContent = String(Number(week.videos) || 0);

  const signature = authors.map((author) => `${author.name}:${author.videos}`).join('|');
  el.statsEmpty.hidden = authors.length > 0;
  if (signature === statsSignature) return;
  statsSignature = signature;

  el.statsAuthors.replaceChildren(
    ...authors.map((author) => {
      const row = document.createElement('div');
      row.className = 'library-item';

      const head = document.createElement('div');
      head.className = 'library-head';

      const name = document.createElement('span');
      name.className = 'library-open';
      name.dataset.i18nSkip = '1';
      name.textContent = `@${author.name}`;

      const count = document.createElement('span');
      count.className = 'library-chip';
      count.dataset.i18nSkip = '1';
      count.textContent = String(author.videos);

      head.append(name, count);
      row.append(head);
      return row;
    }),
  );
}

let adsSignature = '';

/** Фильтры, пропуск рекламы и настройки загрузок. */
function renderFiltersSettings() {
  const filters = state.filters || {};
  setSwitch(el.rowFilters, filters.enabled === true);
  setSwitch(el.rowFilterHideLive, filters.hideLive === true);
  setSwitch(el.rowFilterHidePhoto, filters.hidePhoto === true);

  if (document.activeElement !== el.filterMinDuration) {
    el.filterMinDuration.value = String(Number(filters.minDuration) || 0);
  }
  if (document.activeElement !== el.filterMaxDuration) {
    el.filterMaxDuration.value = String(Number(filters.maxDuration) || 0);
  }

  const fill = (field, list) => {
    if (document.activeElement === field) return;
    const text = (Array.isArray(list) ? list : []).join('\n');
    if (field.value !== text) field.value = text;
  };
  fill(el.filterKeywords, filters.keywords);
  fill(el.filterHashtags, filters.hashtags);
  fill(el.filterAuthors, filters.authors);

  setSwitch(el.rowAdsPip, state.adsInPip !== false);
  el.adsCount.textContent = String(Number(state.adsSkipped) || 0);

  const journal = Array.isArray(state.adJournal) ? state.adJournal : [];
  const signature = journal.join('|');
  if (signature !== adsSignature) {
    adsSignature = signature;
    el.adsJournal.replaceChildren(
      ...journal.map((at) => {
        const date = new Date(Number(at) || Date.now());
        const item = document.createElement('span');
        item.className = 'ad-journal-item';
        item.textContent = `${String(date.getHours()).padStart(2, '0')}:${String(
          date.getMinutes(),
        ).padStart(2, '0')}`;
        item.title = date.toLocaleString();
        return item;
      }),
    );
  }

  const naming = state.downloadNaming || {};
  setSwitch(el.rowDownloadAuto, naming.auto === true);
  setSwitch(el.rowDownloadFolder, naming.folderPerAuthor === true);
  if (document.activeElement !== el.downloadTemplate) {
    el.downloadTemplate.value = naming.template || '{author}-{date}-{title}';
  }
  if (document.activeElement !== el.downloadLimit) {
    el.downloadLimit.value = String(Number(naming.limit) || 2);
  }

  const gif = state.gif || {};
  if (document.activeElement !== el.gifDuration) {
    el.gifDuration.value = String(Number(gif.duration) || 3);
  }
  if (document.activeElement !== el.gifFps) {
    el.gifFps.value = String(Number(gif.fps) || 10);
  }
  if (document.activeElement !== el.gifWidth) {
    el.gifWidth.value = String(Number(gif.width) || 480);
  }
}

let languageSignature = '';
let siteLanguageSignature = '';

function fillLanguageSelect(select, items, selected, native) {
  select.replaceChildren(
    ...(Array.isArray(items) ? items : []).map((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      option.selected = item.id === selected;
      // Названия языков принято показывать на самом языке, не переводим.
      if (native || item.id !== 'auto') option.dataset.i18nSkip = '1';
      return option;
    }),
  );
  select.value = selected;
}

function renderLanguages() {
  const languages = Array.isArray(state.languages) ? state.languages : [];
  const siteLanguages = Array.isArray(state.siteLanguages) ? state.siteLanguages : [];
  const selected = state.language || 'ru';
  const selectedSite = state.siteLanguage || 'auto';

  const signature = `${selected}#${languages.map((item) => `${item.id}:${item.label}`).join('|')}`;
  if (signature !== languageSignature) {
    languageSignature = signature;
    fillLanguageSelect(el.appLanguageSelect, languages, selected, true);
  }

  const siteSignature = `${selectedSite}#${siteLanguages
    .map((item) => `${item.id}:${item.label}`)
    .join('|')}`;
  if (siteSignature !== siteLanguageSignature) {
    siteLanguageSignature = siteSignature;
    fillLanguageSelect(el.siteLanguageSelect, siteLanguages, selectedSite, false);
  }
}

let loadedFontKey = '';
let loadedFontFace = null;
const ONEST_STACK = "'Onest', var(--ui-font-fallback)";
const GOOGLE_SANS_STACK =
  "'Google Sans', 'Google Sans Flex', 'Google Sans Medium', var(--ui-font-fallback)";
let lastAppliedUiFontKey = '';

function applyUiFontCss(font) {
  const preset = (font && font.preset) || 'onest';
  const cacheKey =
    preset === 'custom-name'
      ? `name:${font?.family || ''}`
      : preset === 'custom-file'
        ? `file:${font?.fileName || ''}:${font?.dataBase64 ? font.dataBase64.length : 0}:${font?.dataBase64 ? font.dataBase64.slice(0, 32) : ''}`
        : preset;
  if (cacheKey === lastAppliedUiFontKey) return;
  const root = document.documentElement.style;

  if (preset === 'google-sans-medium') {
    lastAppliedUiFontKey = cacheKey;
    root.setProperty('--ui-font', GOOGLE_SANS_STACK);
    return;
  }
  if (preset === 'inter') {
    lastAppliedUiFontKey = cacheKey;
    root.setProperty('--ui-font', 'var(--ui-font-fallback)');
    return;
  }
  if (preset === 'system') {
    lastAppliedUiFontKey = cacheKey;
    root.setProperty(
      '--ui-font',
      "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    );
    return;
  }
  if (preset === 'custom-name' && font.family) {
    lastAppliedUiFontKey = cacheKey;
    root.setProperty('--ui-font', `'${font.family}', var(--ui-font-fallback)`);
    return;
  }
  if (preset === 'custom-file' && font.dataBase64) {
    const key = `${font.fileName || ''}:${font.dataBase64.length}:${font.dataBase64.slice(0, 32)}`;
    if (key === loadedFontKey) {
      lastAppliedUiFontKey = cacheKey;
      root.setProperty('--ui-font', "'OctoCustomFont', var(--ui-font-fallback)");
      return;
    }
    try {
      const bin = window.atob(font.dataBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const face = new window.FontFace('OctoCustomFont', bytes);
      lastAppliedUiFontKey = cacheKey;
      face
        .load()
        .then((ready) => {
          if (loadedFontFace) document.fonts.delete(loadedFontFace);
          document.fonts.add(ready);
          loadedFontFace = ready;
          loadedFontKey = key;
          root.setProperty('--ui-font', "'OctoCustomFont', var(--ui-font-fallback)");
        })
        .catch(() => {
          lastAppliedUiFontKey = '';
          root.setProperty('--ui-font', ONEST_STACK);
        });
    } catch {
      /* некорректные данные шрифта — остаётся шрифт по умолчанию */
    }
    return;
  }

  lastAppliedUiFontKey = cacheKey;
  root.setProperty('--ui-font', ONEST_STACK);
}

function renderUiFont() {
  const font = state.uiFont || { preset: 'onest', family: '', fileName: '' };
  applyUiFontCss(font);
  const effectivePreset = pendingFontPreset || font.preset || 'onest';

  if (document.activeElement !== el.uiFontSelect) {
    el.uiFontSelect.value = effectivePreset;
  }
  el.uiFontCustomNameRow.hidden = effectivePreset !== 'custom-name';
  el.uiFontCustomFileRow.hidden = effectivePreset !== 'custom-file';

  if (document.activeElement !== el.uiFontNameInput && font.family) {
    el.uiFontNameInput.value = font.family;
  }
  el.uiFontFileName.textContent = font.fileName || tr('Файл не выбран');
}

let lastLoadingLeftPx = '';

function renderLoadingScreen() {
  if (!el.loadingScreen) return;
  const chatOffset =
    state.chat?.open && state.chat?.dock !== false ? clampChatWidth(state.chat.width) + 6 : 0;
  const nextLeft = `${sideNavLeftOffset() + chatOffset}px`;
  if (nextLeft !== lastLoadingLeftPx) {
    lastLoadingLeftPx = nextLeft;
    el.loadingScreen.style.setProperty('--loading-left', nextLeft);
  }
  const wasHidden = el.loadingScreen.hidden;
  el.loadingScreen.hidden =
    state.viewLoading !== true ||
    state.offline === true ||
    Boolean(state.welcome?.open) ||
    Boolean(state.octoCrabPromo?.open) ||
    Boolean(state.ambient) ||
    Boolean(state.pip) ||
    Boolean(state.barOnly);
  if (wasHidden && !el.loadingScreen.hidden) loadingRingCtrl?.refresh();
}

function renderResilience() {
  const safeMode = state.safeMode === true;
  el.rowSafeMode.hidden = !safeMode;
  el.safeModeNote.hidden = !safeMode;
  setSwitch(el.rowMemoryGuard, state.memoryGuard !== false);
  setSwitch(el.rowEco, state.ecoOnBattery !== false);
  setSwitch(el.rowLowSpec, Boolean(state.lowSpecMode));
  setSwitch(el.rowWebCache, state.webCache !== false);

  renderUiFont();

  const parts = [];
  parts.push(tr(state.onBattery === true ? 'Питание: батарея' : 'Питание: сеть'));
  if (state.eco === true) parts.push(tr('экономный режим включён'));
  el.ecoNote.textContent = parts.join(' · ');
}

function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} Б`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} КБ`;
  return `${(value / 1024 / 1024).toFixed(1)} МБ`;
}

let privacySignature = '';

function renderPrivacy(privacy) {
  const items = Array.isArray(privacy.items) ? privacy.items : [];
  const signature = `${state.language || 'ru'}#${items
    .map((item) => `${item.id}:${item.bytes}:${item.detail}:${item.deletable}`)
    .join('|')}`;
  el.privacySize.textContent = formatSize(privacy.totalBytes || 0);

  if (signature === privacySignature) return;
  privacySignature = signature;

  el.privacyList.replaceChildren(
    ...items.map((item) => {
      const row = document.createElement('div');
      row.className = 'panel-row panel-row--static privacy-row';

      const main = document.createElement('span');
      main.className = 'privacy-main';
      const label = document.createElement('span');
      label.className = 'panel-row-label';
      label.textContent = item.label;
      const detail = document.createElement('span');
      detail.className = 'privacy-detail';
      detail.textContent = item.detail || '';
      main.append(label, detail);
      row.append(main);

      const size = document.createElement('span');
      size.className = 'panel-value';
      size.textContent = formatSize(item.bytes);
      row.append(size);

      if (item.deletable) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'panel-mini privacy-delete';
        button.dataset.cmd = 'privacyDelete';
        button.dataset.id = item.id;
        button.textContent = 'Удалить';
        button.setAttribute('aria-label', `${tr('Удалить')}: ${tr(item.label)}`);
        row.append(button);
      }
      return row;
    }),
  );
}

function renderBackups(backups) {
  const date = backups.latest ? new Date(backups.latest) : null;
  el.backupLatest.textContent =
    date && !Number.isNaN(date.getTime())
      ? date.toLocaleDateString(state.language || 'ru', { day: '2-digit', month: '2-digit' })
      : '—';
  el.rowBackupRestore.disabled = !(Number(backups.count) > 0);
}

function renderRegion() {
  const region = state.region || { preset: 'off', proxy: '' };
  const regions = Array.isArray(state.regions) ? state.regions : [];
  const signature = `${regions.map((item) => `${item.id}:${item.label}`).join('|')}#${region.preset}`;

  if (signature !== regionSignature) {
    regionSignature = signature;
    el.regionSelect.replaceChildren(
      ...regions.map((item) => {
        const option = document.createElement('option');
        option.value = item.id;
        option.textContent = item.label;
        if (item.id !== 'off') option.dataset.i18nSkip = '1';
        option.selected = item.id === region.preset;
        return option;
      }),
    );
    el.regionSelect.value = region.preset;
  }

  // Не перебиваем ввод, пока пользователь печатает адрес прокси.
  if (document.activeElement !== el.regionProxy && el.regionProxy.value !== region.proxy) {
    el.regionProxy.value = region.proxy;
  }

  const bypass = state.bypass || {};
  const bypassMode = bypass.mode || 'off';
  const bypassStatus = bypass.status || 'idle';
  const bypassActive = bypassStatus === 'active';
  const bypassBusy = bypassStatus === 'downloading' || bypassStatus === 'connecting';
  const rfChecked = bypassMode === 'rf' && (bypassActive || bypassBusy);
  const warpChecked = bypassMode === 'warp' && (bypassActive || bypassBusy);
  setSwitch(el.rowBypassRf, rfChecked);
  setSwitch(el.rowBypassWarp, warpChecked);
  if (el.btnBypassRfRefresh) {
    el.btnBypassRfRefresh.hidden = !(bypassMode === 'rf' && bypassActive);
    el.btnBypassRfRefresh.disabled = bypassBusy;
  }
  if (el.btnBypassWarpRotate) {
    el.btnBypassWarpRotate.hidden = !(bypassMode === 'warp' && bypassActive);
    el.btnBypassWarpRotate.disabled = bypassBusy;
  }
  if (el.btnBypassRefreshSub) {
    el.btnBypassRefreshSub.hidden = !bypass.subscriptionUrl;
    el.btnBypassRefreshSub.disabled = bypassBusy;
  }
  if (el.btnBypassDisable) {
    el.btnBypassDisable.hidden = bypassMode === 'off' && !bypassBusy && bypassStatus !== 'error';
  }
  const rawBypassNodes = Array.isArray(bypass.nodes) ? bypass.nodes : [];
  const bypassNodes = rawBypassNodes
    .map((node, index) => ({ node, index }))
    .sort((a, b) => {
      const la = Number.isFinite(a.node?.latencyMs) ? a.node.latencyMs : 0;
      const lb = Number.isFinite(b.node?.latencyMs) ? b.node.latencyMs : 0;
      const ta = la > 0 ? 0 : la < 0 ? 2 : 1;
      const tb = lb > 0 ? 0 : lb < 0 ? 2 : 1;
      if (ta !== tb) return ta - tb;
      if (ta === 0 && la !== lb) return la - lb;
      return a.index - b.index;
    })
    .map((entry) => entry.node);
  if (el.bypassNodeRow && el.bypassNodeSelect) {
    el.bypassNodeRow.hidden = bypassNodes.length === 0;
    const outboundNodesCount = bypassNodes.filter((n) => n.type !== 'wireguard').length;
    const nodeSig = `${state.language || 'ru'}#${bypassNodes.map((n) => `${n.id}:${n.name}:${Number.isFinite(n.latencyMs) ? n.latencyMs : ''}`).join('|')}#${bypass.activeNodeId || ''}`;
    if (nodeSig !== bypassNodesSignature) {
      bypassNodesSignature = nodeSig;
      const options = [];
      if (outboundNodesCount >= 2) {
        const autoOpt = document.createElement('option');
        autoOpt.value = '__auto__';
        autoOpt.textContent = tr('Автовыбор (лучший узел)');
        autoOpt.dataset.i18nSkip = '1';
        autoOpt.selected = bypass.activeNodeId === '__auto__';
        options.push(autoOpt);
      }
      for (const node of bypassNodes) {
        const option = document.createElement('option');
        option.value = node.id;
        option.textContent = node.name || `${node.type.toUpperCase()} ${node.host}:${node.port}`;
        option.dataset.i18nSkip = '1';
        if (typeof node.latencyMs === 'number' && Number.isFinite(node.latencyMs)) {
          if (node.latencyMs > 0) {
            const ms = Math.round(node.latencyMs);
            option.dataset.meta = tr(`${ms} мс`);
            option.dataset.metaTone = ms <= 150 ? 'ok' : ms <= 350 ? 'warn' : 'bad';
          } else if (node.latencyMs < 0) {
            option.dataset.meta = '—';
            option.dataset.metaTone = 'muted';
          }
        }
        option.selected = node.id === bypass.activeNodeId;
        options.push(option);
      }
      el.bypassNodeSelect.replaceChildren(...options);
      if (bypass.activeNodeId) el.bypassNodeSelect.value = bypass.activeNodeId;
    }
  }
  if (el.bypassStatusLine) {
    let line = '';
    let meta = '';
    let showProgress = false;
    let indeterminate = false;
    let percent = 0;

    if (bypassStatus === 'downloading') {
      const engineName = bypass.downloadingEngine || 'sing-box';
      const loaded = Number(bypass.downloadLoaded) || 0;
      const total = Number(bypass.downloadTotal) || 0;
      const speedBps = Number(bypass.downloadSpeedBps) || 0;
      line = tr(`Скачиваю ${engineName}…`);
      showProgress = true;
      if (total > 0) {
        percent = Math.max(0, Math.min(100, Number(bypass.progress) || 0));
        const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
        const mbTotal = (total / (1024 * 1024)).toFixed(1);
        meta = tr(`${mbLoaded} / ${mbTotal} МБ · ${percent}%`);
      } else {
        indeterminate = true;
        if (loaded > 0) {
          const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
          meta = tr(`${mbLoaded} МБ`);
        }
      }
      if (speedBps > 0) {
        const speedText =
          speedBps >= 1024 * 1024
            ? tr(`${(speedBps / (1024 * 1024)).toFixed(1)} МБ/с`)
            : tr(`${Math.max(1, Math.round(speedBps / 1024))} КБ/с`);
        meta = meta ? `${meta} · ${speedText}` : speedText;
      }
    } else if (bypassStatus === 'connecting') {
      showProgress = true;
      indeterminate = true;
      if (bypass.connectingStage === 'fetch') {
        line = bypassMode === 'rf' ? tr('Загружаю список узлов РФ…') : tr('Загружаю подписку…');
      } else if (bypass.connectingStage === 'probe' && Number(bypass.poolCount) > 0) {
        line = tr(`Подбираю рабочий узел (${bypass.poolCount})…`);
      } else if (bypassMode === 'warp' && bypass.warpEndpoint) {
        line = tr(`Подключаюсь: ${bypass.warpEndpoint}…`);
      } else {
        line = tr('Подключаюсь…');
      }
    } else if (bypassActive) {
      if (bypassMode === 'uri' && bypass.activeNodeId === '__auto__') {
        line = bypass.activeLabel
          ? tr(`Активно: Автовыбор · ${bypass.activeLabel}`)
          : tr('Активно: Автовыбор');
      } else {
        line = tr(
          `Активно: ${bypass.activeLabel || (bypassMode === 'rf' ? 'VLESS Reality' : bypassMode === 'warp' ? 'Cloudflare WARP' : 'sing-box')}`,
        );
      }
      if (Number(bypass.activeLatencyMs) > 0) {
        meta = tr(`${bypass.activeLatencyMs} мс`);
      } else if (Number(bypass.poolCount) > 0) {
        meta = tr(`${bypass.poolCount} узл.`);
      }
    } else if (bypassStatus === 'error' && bypass.error) {
      line = tr(bypass.error);
    }

    if (el.bypassStatusCard) {
      el.bypassStatusCard.hidden = !line;
      el.bypassStatusCard.classList.toggle('is-busy', bypassBusy);
      el.bypassStatusCard.classList.toggle('is-active', bypassActive);
      el.bypassStatusCard.classList.toggle('is-error', bypassStatus === 'error');
    }
    el.bypassStatusLine.hidden = !line;
    el.bypassStatusLine.textContent = line;
    el.bypassStatusLine.classList.toggle('is-error', bypassStatus === 'error');
    if (el.bypassStatusMeta) {
      el.bypassStatusMeta.hidden = !meta;
      el.bypassStatusMeta.textContent = meta;
    }
    if (el.bypassProgressTrack && el.bypassProgressFill) {
      el.bypassProgressTrack.hidden = !showProgress;
      el.bypassProgressTrack.classList.toggle('is-indeterminate', indeterminate);
      if (indeterminate) {
        el.bypassProgressTrack.removeAttribute('aria-valuenow');
        el.bypassProgressFill.style.width = '';
      } else {
        el.bypassProgressTrack.setAttribute('aria-valuenow', String(percent));
        el.bypassProgressFill.style.width = `${percent}%`;
      }
    }
  }
  if (el.rowBypassRemoveEngine && el.bypassEngineVersion) {
    el.rowBypassRemoveEngine.hidden = !bypass.engineInstalled;
    el.bypassEngineVersion.textContent = bypass.engineVersion
      ? `sing-box v${bypass.engineVersion}`
      : 'sing-box';
  }

  const dpiOn = Boolean(state.dpi && state.dpi.enabled);
  const dnsPreset = (state.dpi && state.dpi.dnsPreset) || (state.dpi?.malwDns ? 'malw' : 'off');
  const dnsCustomUrl = (state.dpi && state.dpi.dnsCustomUrl) || '';
  const dnsOn = dnsPreset !== 'off' && (dnsPreset !== 'custom' || Boolean(dnsCustomUrl));
  setSwitch(el.rowDpiBypass, dpiOn);

  const dnsPresets = Array.isArray(state.dnsPresets) ? state.dnsPresets : [];
  const dnsSig = `${dnsPresets.map((item) => `${item.id}:${item.label}`).join('|')}#${dnsPreset}`;
  if (el.dnsPresetSelect && dnsSig !== dnsPresetSignature) {
    dnsPresetSignature = dnsSig;
    el.dnsPresetSelect.replaceChildren(
      ...dnsPresets.map((item) => {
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
    el.dnsPresetSelect.value = dnsPreset;
  }
  if (el.dnsCustomBox) el.dnsCustomBox.hidden = dnsPreset !== 'custom';
  if (
    el.dnsCustomInput &&
    document.activeElement !== el.dnsCustomInput &&
    el.dnsCustomInput.value !== dnsCustomUrl
  ) {
    el.dnsCustomInput.value = dnsCustomUrl;
  }

  el.regionProxyState.textContent = bypassActive
    ? 'Встроенный обход активен — ручной прокси не используется.'
    : dpiOn && dnsOn
      ? 'Обход DPI и DoH включены — прокси не используется.'
      : dpiOn
        ? 'Обход DPI включён — прокси не используется.'
        : dnsOn
          ? 'DoH для обхода включён — прокси не используется.'
          : region.proxy
            ? 'Прокси включён — сайт видит IP прокси.'
            : 'Прокси не задан — сайт видит ваш IP.';

  const check = state.regionCheck || { state: 'idle', text: 'Проверить' };
  const checkLabel =
    check.state === 'loading'
      ? 'Проверяю…'
      : check.state === 'done'
        ? 'Готово'
        : check.state === 'error'
          ? 'Ошибка'
          : 'Проверить';
  el.regionIpValue.textContent = checkLabel;
  el.regionIpValue.classList.toggle('is-error', check.state === 'error');
  el.regionIpValue.classList.toggle('is-loading', check.state === 'loading');

  const hasResult = check.state === 'done' || check.state === 'error';
  el.regionIpResult.hidden = !hasResult;
  el.regionIpResult.textContent = hasResult ? check.text : '';
  el.regionIpResult.classList.toggle('is-error', check.state === 'error');

  const ping = state.proxyTest || { state: 'idle', text: 'Проверить' };
  const pingLabel =
    ping.state === 'loading'
      ? 'Проверяю…'
      : ping.state === 'done'
        ? `${ping.ms} мс`
        : ping.state === 'error'
          ? 'Ошибка'
          : 'Проверить';
  el.regionPingValue.textContent = pingLabel;
  el.regionPingValue.classList.toggle('is-error', ping.state === 'error');
  el.regionPingValue.classList.toggle('is-loading', ping.state === 'loading');
  const hasPingResult = ping.state === 'done' || ping.state === 'error';
  el.regionPingResult.hidden = !hasPingResult;
  el.regionPingResult.textContent = hasPingResult ? ping.text : '';
  el.regionPingResult.classList.toggle('is-error', ping.state === 'error');
}
