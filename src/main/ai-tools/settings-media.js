'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const { ctx, activeContents } = require('../app-context');
const { readState } = require('../store');
const { defaultStore: aiStore } = require('../ai-store');
const { COSMETIC_RULES } = require('../cosmetic-catalog');
const { normalizePaletteId } = require('../md3-palettes');
const { APP_LANGUAGES, SITE_LANGUAGES } = require('../language-catalog');
const downloads = require('../downloads');
const downloadName = require('../download-name');
const library = require('../library');
const creatorNotes = require('../creator-notes');
const filters = require('../filters');
const pageNetwork = require('../plugins/page-network');
const { isTikTokMediaUrl, normalizeMime, detectSniffedMime } = require('../plugins/media-guard');
const logger = require('../logger');
const { runCmd, probeCurrentVideo } = require('./browser-tools');

async function execConfigureSettings(args = {}) {
  const patch = args && typeof args === 'object' ? args : {};
  const applied = [];

  if (patch.themeMode === 'system' || patch.themeMode === 'dark') {
    runCmd('themeMode', patch.themeMode);
    applied.push(`themeMode=${patch.themeMode}`);
  }
  if (typeof patch.themeAmoled === 'boolean') {
    runCmd('themeAmoled', patch.themeAmoled);
    applied.push(`themeAmoled=${patch.themeAmoled}`);
  }
  if (typeof patch.themeRandomOnStart === 'boolean') {
    runCmd('themeRandomOnStart', patch.themeRandomOnStart);
    applied.push(`themeRandomOnStart=${patch.themeRandomOnStart}`);
  }
  if (typeof patch.themePalette === 'string' && patch.themePalette.trim()) {
    const palId = normalizePaletteId(patch.themePalette.trim());
    runCmd('themePalette', palId);
    applied.push(`themePalette=${palId}`);
  }
  if (patch.cosmetics && typeof patch.cosmetics === 'object') {
    const validIds = new Set(COSMETIC_RULES.map((r) => r.id));
    for (const [ruleId, want] of Object.entries(patch.cosmetics)) {
      if (!validIds.has(ruleId) || typeof want !== 'boolean') continue;
      const cur = ctx.cosmetics.find((c) => c.id === ruleId)?.enabled;
      if (Boolean(cur) !== want) {
        runCmd('cosmetic', ruleId);
        applied.push(`cosmetic:${ruleId}=${want}`);
      }
    }
  }
  if (typeof patch.language === 'string' && APP_LANGUAGES.some((l) => l.id === patch.language)) {
    runCmd('language', patch.language);
    applied.push(`language=${patch.language}`);
  }
  if (
    typeof patch.siteLanguage === 'string' &&
    (patch.siteLanguage === 'auto' || SITE_LANGUAGES.some((l) => l.id === patch.siteLanguage))
  ) {
    runCmd('siteLanguage', patch.siteLanguage);
    applied.push(`siteLanguage=${patch.siteLanguage}`);
  }
  if (typeof patch.uiScale === 'number' && Number.isFinite(patch.uiScale)) {
    const clamped = Math.min(1.35, Math.max(0.8, Number(patch.uiScale)));
    runCmd('uiScale', clamped);
    applied.push(`uiScale=${clamped}`);
  }

  for (const key of ['startMuted', 'loop', 'pauseOnBlur']) {
    if (typeof patch[key] === 'boolean' && Boolean(ctx.player?.[key]) !== patch[key]) {
      runCmd('playerToggle', key);
      applied.push(`player.${key}=${patch[key]}`);
    }
  }
  if (typeof patch.feedKeys === 'boolean' && Boolean(ctx.feedKeys) !== patch.feedKeys) {
    runCmd('feedKeys');
    applied.push(`feedKeys=${patch.feedKeys}`);
  }
  if (typeof patch.idlePause === 'number' && Number.isFinite(patch.idlePause)) {
    runCmd('idlePause', Math.max(0, Math.round(patch.idlePause)));
    applied.push(`idlePause=${patch.idlePause}`);
  }
  if (typeof patch.keepAwake === 'boolean' && Boolean(ctx.keepAwake) !== patch.keepAwake) {
    runCmd('keepAwake');
    applied.push(`keepAwake=${patch.keepAwake}`);
  }
  if (typeof patch.adsSkip === 'boolean' && Boolean(ctx.adsSkip) !== patch.adsSkip) {
    runCmd('adsSkip');
    applied.push(`adsSkip=${patch.adsSkip}`);
  }
  if (typeof patch.adsPip === 'boolean' && Boolean(ctx.adsInPip) !== patch.adsPip) {
    runCmd('adsPip');
    applied.push(`adsPip=${patch.adsPip}`);
  }
  if (typeof patch.focusMinutes === 'number' && Number.isFinite(patch.focusMinutes)) {
    runCmd('focusMinutes', patch.focusMinutes);
    applied.push(`focusMinutes=${patch.focusMinutes}`);
  }
  if (typeof patch.focusBreak === 'number' && Number.isFinite(patch.focusBreak)) {
    runCmd('focusBreak', patch.focusBreak);
    applied.push(`focusBreak=${patch.focusBreak}`);
  }
  if (
    typeof patch.focusEnabled === 'boolean' &&
    Boolean(ctx.focus?.enabled) !== patch.focusEnabled
  ) {
    runCmd(patch.focusEnabled ? 'focusToggle' : 'focusExit');
    applied.push(`focusEnabled=${patch.focusEnabled}`);
  }
  if (typeof patch.sleepMinutes === 'number' && Number.isFinite(patch.sleepMinutes)) {
    runCmd('sleepTimer', Math.max(0, Math.round(patch.sleepMinutes)));
    applied.push(`sleepMinutes=${patch.sleepMinutes}`);
  }
  if (typeof patch.sleepVideos === 'number' && Number.isFinite(patch.sleepVideos)) {
    runCmd('sleepVideos', Math.max(1, Math.round(patch.sleepVideos)));
    applied.push(`sleepVideos=${patch.sleepVideos}`);
  }
  if (typeof patch.sleepFade === 'boolean' && Boolean(ctx.sleepTimerFade) !== patch.sleepFade) {
    runCmd('sleepFade');
    applied.push(`sleepFade=${patch.sleepFade}`);
  }
  if (
    typeof patch.filtersEnabled === 'boolean' &&
    Boolean(ctx.filters?.enabled) !== patch.filtersEnabled
  ) {
    runCmd('filtersToggle');
    applied.push(`filtersEnabled=${patch.filtersEnabled}`);
  }
  if (
    patch.filterKeywords !== undefined ||
    patch.filterHashtags !== undefined ||
    patch.filterAuthors !== undefined ||
    typeof patch.hideLive === 'boolean' ||
    typeof patch.hidePhoto === 'boolean' ||
    typeof patch.minDuration === 'number' ||
    typeof patch.maxDuration === 'number'
  ) {
    const nextFilters = {
      keywords: Array.isArray(patch.filterKeywords) ? patch.filterKeywords : ctx.filters?.keywords,
      hashtags: Array.isArray(patch.filterHashtags) ? patch.filterHashtags : ctx.filters?.hashtags,
      authors: Array.isArray(patch.filterAuthors) ? patch.filterAuthors : ctx.filters?.authors,
      hideLive: typeof patch.hideLive === 'boolean' ? patch.hideLive : ctx.filters?.hideLive,
      hidePhoto: typeof patch.hidePhoto === 'boolean' ? patch.hidePhoto : ctx.filters?.hidePhoto,
      minDuration:
        typeof patch.minDuration === 'number' ? patch.minDuration : ctx.filters?.minDuration,
      maxDuration:
        typeof patch.maxDuration === 'number' ? patch.maxDuration : ctx.filters?.maxDuration,
    };
    filters.setLists(nextFilters);
    applied.push('filters');
  }

  if (
    typeof patch.sideNavCollapsed === 'boolean' &&
    Boolean(ctx.sideNavCollapsed) !== patch.sideNavCollapsed
  ) {
    runCmd('sideNavToggle');
    applied.push(`sideNavCollapsed=${patch.sideNavCollapsed}`);
  }
  if (typeof patch.topbarHidden === 'boolean' && Boolean(ctx.topbarHidden) !== patch.topbarHidden) {
    runCmd('topbarToggle');
    applied.push(`topbarHidden=${patch.topbarHidden}`);
  }
  if (typeof patch.alwaysOnTop === 'boolean') {
    const curTop = Boolean(ctx.win && !ctx.win.isDestroyed() && ctx.win.isAlwaysOnTop());
    if (curTop !== patch.alwaysOnTop) {
      runCmd('onTop');
      applied.push(`alwaysOnTop=${patch.alwaysOnTop}`);
    }
  }
  if (typeof patch.closeToTray === 'boolean' && Boolean(ctx.closeToTray) !== patch.closeToTray) {
    runCmd('closeToTray');
    applied.push(`closeToTray=${patch.closeToTray}`);
  }
  if (typeof patch.lowSpecMode === 'boolean' && Boolean(ctx.lowSpecMode) !== patch.lowSpecMode) {
    runCmd('lowSpecMode');
    applied.push(`lowSpecMode=${patch.lowSpecMode}`);
  }
  if (typeof patch.feedTabs === 'boolean' && Boolean(ctx.tabs?.enabled) !== patch.feedTabs) {
    runCmd('feedTabsToggle', patch.feedTabs);
    applied.push(`feedTabs=${patch.feedTabs}`);
  }
  if (typeof patch.dpiBypass === 'boolean' && Boolean(ctx.dpi?.enabled) !== patch.dpiBypass) {
    runCmd('dpiToggle');
    applied.push(`dpiBypass=${patch.dpiBypass}`);
  }
  if (typeof patch.regionPreset === 'string' && patch.regionPreset.trim()) {
    runCmd('region', patch.regionPreset.trim());
    applied.push(`regionPreset=${patch.regionPreset.trim()}`);
  }
  const picPatch = {};
  for (const key of ['brightness', 'contrast', 'warmth', 'sharpness']) {
    if (typeof patch[key] === 'number' && Number.isFinite(patch[key])) {
      picPatch[key] = patch[key];
    }
  }
  if (Object.keys(picPatch).length) {
    runCmd('picture', picPatch);
    applied.push('picture');
  }
  if (typeof patch.subtitleSize === 'number' && Number.isFinite(patch.subtitleSize)) {
    runCmd('captionSize', Math.min(200, Math.max(50, Math.round(patch.subtitleSize))));
    applied.push(`subtitleSize=${patch.subtitleSize}`);
  }
  if (
    typeof patch.subtitleBackground === 'boolean' &&
    Boolean(ctx.subtitles?.background) !== patch.subtitleBackground
  ) {
    runCmd('captionBackground');
    applied.push(`subtitleBackground=${patch.subtitleBackground}`);
  }
  if (
    typeof patch.subtitleOutline === 'boolean' &&
    Boolean(ctx.subtitles?.outline) !== patch.subtitleOutline
  ) {
    runCmd('captionOutline');
    applied.push(`subtitleOutline=${patch.subtitleOutline}`);
  }
  if (typeof patch.chatDock === 'boolean' && Boolean(ctx.chatDock !== false) !== patch.chatDock) {
    runCmd('chatDock');
    applied.push(`chatDock=${patch.chatDock}`);
  }
  if (
    typeof patch.chatCustomUi === 'boolean' &&
    Boolean(ctx.chatCustomUi !== false) !== patch.chatCustomUi
  ) {
    runCmd('chatCustomUi');
    applied.push(`chatCustomUi=${patch.chatCustomUi}`);
  }

  if (!applied.length) {
    return {
      ok: true,
      applied: [],
      note: 'Параметры уже имели запрошенные значения или не были указаны.',
    };
  }
  logger.info('ai-tools', 'settings configured', { applied });
  return { ok: true, applied };
}

async function execDownloadCurrentVideo(args = {}) {
  const wc =
    activeContents() ||
    (ctx.view && !ctx.view.webContents.isDestroyed() ? ctx.view.webContents : null);
  if (!wc || wc.isDestroyed()) return { ok: false, error: 'Страница TikTok не открыта' };

  const info = await probeCurrentVideo();
  if (!info) return { ok: false, error: 'Не удалось прочитать текущий ролик со страницы' };

  const allowLocal = process.env.OCTO_E2E === '1';
  const candidates = [];
  const pushCand = (u) => {
    if (typeof u !== 'string' || !u.trim()) return;
    if (!candidates.includes(u.trim())) candidates.push(u.trim());
  };
  for (const u of info.sources || []) pushCand(u);
  for (const u of info.hydrationUrls || []) pushCand(u);

  const networkResources = pageNetwork
    .getResources(wc.session, { kind: 'video', limit: 35 })
    .sort((a, b) => (Number(b.contentLength) || 0) - (Number(a.contentLength) || 0));
  if (info.videoId) {
    for (const r of networkResources) {
      if (r.url.includes(info.videoId)) pushCand(r.url);
    }
  }
  for (const r of networkResources) pushCand(r.url);

  const validUrl = candidates.find((u) => isTikTokMediaUrl(u, allowLocal));
  if (!validUrl) {
    return {
      ok: false,
      error:
        'Не найден прямой видеопоток для скачивания. Пролистайте или воспроизведите ролик пару секунд и попробуйте снова.',
    };
  }

  const dlSettings = downloads.readSettings();
  const { directory, file } = downloadName.buildPath({
    template: dlSettings.template,
    folderPerAuthor: dlSettings.folderPerAuthor,
    baseDir: app.getPath('downloads'),
    info: {
      author: info.author || 'tiktok',
      title: info.description || info.title || info.videoId || 'video',
      ext: 'mp4',
      fallback: info.videoId || 'tiktok-video',
    },
  });

  fs.mkdirSync(directory, { recursive: true });
  const targetPath = downloads.uniquePath(path.join(directory, file));
  const controller = new AbortController();
  const managed = downloads.registerManaged(
    {
      name: path.basename(targetPath),
      path: targetPath,
      sourceUrl: info.videoUrl || info.url || validUrl,
      url: validUrl,
      mimeType: 'video/mp4',
      state: 'progressing',
    },
    { cancel: () => controller.abort(new Error('cancelled')) },
  );

  try {
    let currentUrl = new URL(validUrl);
    let response = null;
    for (let hop = 0; hop <= 5; hop += 1) {
      response = await wc.session.fetch(currentUrl.toString(), {
        method: 'GET',
        headers: { Referer: 'https://www.tiktok.com/' },
        credentials: 'include',
        redirect: 'manual',
        signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get('location');
        if (!loc || hop === 5) throw new Error('Слишком много редиректов');
        const nextUrl = new URL(loc, currentUrl);
        if (!isTikTokMediaUrl(nextUrl, allowLocal)) {
          throw new Error('Редирект увёл за пределы CDN TikTok');
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    if (!response || !response.ok) {
      throw new Error(`HTTP ${response?.status || 0}`);
    }

    const totalBytes = Number(response.headers.get('content-length')) || 0;
    const reader = response.body?.getReader ? response.body.getReader() : null;
    const tmpPath = `${targetPath}.part`;
    let receivedBytes = 0;
    let checkedMagic = false;
    const stream = fs.createWriteStream(tmpPath);

    try {
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value);
          if (!checkedMagic && buf.length > 0) {
            checkedMagic = true;
            const sniffed = detectSniffedMime(buf);
            if (sniffed === 'text/html' || sniffed === 'application/xml') {
              throw new Error('Сервер вернул страницу вместо видео');
            }
          }
          receivedBytes += buf.length;
          stream.write(buf);
          const percent =
            totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0;
          managed.update({
            receivedBytes,
            totalBytes: totalBytes || receivedBytes,
            percent,
          });
        }
      } else {
        const buf = Buffer.from(await response.arrayBuffer());
        const sniffed = detectSniffedMime(buf);
        if (sniffed === 'text/html' || sniffed === 'application/xml') {
          throw new Error('Сервер вернул страницу вместо видео');
        }
        receivedBytes = buf.length;
        stream.write(buf);
      }
      await new Promise((resolve, reject) => {
        stream.on('finish', resolve);
        stream.on('error', reject);
        stream.end();
      });
      fs.renameSync(tmpPath, targetPath);
    } catch (err) {
      try {
        stream.destroy();
      } catch {
        /* закрываем поток */
      }
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        /* уборка временного файла */
      }
      throw err;
    }

    const mimeType = normalizeMime(response.headers.get('content-type')) || 'video/mp4';
    managed.finish('completed', {
      path: targetPath,
      name: path.basename(targetPath),
      totalBytes: receivedBytes,
      receivedBytes,
      mimeType,
      status: response.status,
    });
    logger.info('ai-tools', 'video downloaded', {
      filename: path.basename(targetPath),
      bytes: receivedBytes,
    });
    if (args.audioOnly === true) {
      downloads.extractAudio(managed.id);
    }
    return {
      ok: true,
      id: managed.id,
      filename: path.basename(targetPath),
      path: targetPath,
      bytes: receivedBytes,
      audioRequested: args.audioOnly === true,
    };
  } catch (err) {
    const aborted = controller.signal.aborted;
    managed.finish(aborted ? 'cancelled' : 'failed', { error: err?.message || 'Ошибка загрузки' });
    return { ok: false, error: `Не удалось скачать видео: ${err?.message || 'ошибка сети'}` };
  }
}

async function execLibraryAndNotes(args = {}) {
  const action = String(args.action || '').trim();
  if (action === 'add_current') {
    await library.addCurrent({ queue: false });
    return { ok: true, action };
  }
  if (action === 'add_queue') {
    await library.addCurrent({ queue: true });
    return { ok: true, action };
  }
  if (action === 'list_library') {
    const snap = library.snapshot();
    return {
      ok: true,
      items: (snap.items || []).slice(0, 30),
      queue: (snap.queue || []).slice(0, 30),
    };
  }
  if (action === 'list_history') {
    return { ok: true, items: (ctx.history || []).slice(0, 30) };
  }
  if (action === 'set_creator_note') {
    const author = String(args.author || '').trim();
    const note = String(args.note || '').trim();
    if (!author) return { ok: false, error: 'Укажите автора (@username)' };
    creatorNotes.set(author, { note });
    return { ok: true, author, action };
  }
  if (action === 'open_library_item') {
    const id = String(args.id || '').trim();
    if (!id) return { ok: false, error: 'Укажите id записи библиотеки' };
    library.openItem(id, { inTab: args.inTab === true });
    return { ok: true, id };
  }
  if (action === 'search_library') {
    const q = String(args.query || args.author || '')
      .trim()
      .toLowerCase();
    const tag = String(args.tag || '')
      .trim()
      .toLowerCase();
    const snap = library.snapshot();
    const all = [...(snap.items || []), ...(snap.queue || [])];
    const filtered = all.filter((item) => {
      if (tag) {
        const tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t).toLowerCase()) : [];
        if (!tags.includes(tag)) return false;
      }
      if (!q) return true;
      const hay = [
        item.title || '',
        item.author || '',
        item.note || '',
        item.url || '',
        ...(Array.isArray(item.tags) ? item.tags : []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
    return { ok: true, count: filtered.length, items: filtered.slice(0, 25) };
  }
  if (action === 'list_creator_notes') {
    const raw = ctx.creatorNotes || readState().creatorNotes || {};
    const notes = Object.entries(raw)
      .slice(0, 50)
      .map(([author, val]) => ({
        author,
        note: typeof val === 'string' ? val : String(val?.note || ''),
      }))
      .filter((item) => item.note);
    return { ok: true, count: notes.length, notes };
  }
  return { ok: false, error: `Неизвестное действие библиотеки: ${action}` };
}

/**
 * Снимает кадр текущей страницы или области <video> для мультимодального анализа
 * (используется как инструментом inspect_visual, так и кнопкой «Кадр» в чате Окти).
 */
async function captureCurrentFrame({ mode = 'viewport', maxWidth = 1280, quality = 82 } = {}) {
  const wc =
    activeContents() ||
    (ctx.view && !ctx.view.webContents.isDestroyed() ? ctx.view.webContents : null);
  if (!wc || wc.isDestroyed()) {
    return { ok: false, error: 'Активная страница TikTok не открыта' };
  }

  let cropRect = null;
  if (mode === 'video') {
    try {
      const rect = await (wc.mainFrame || wc).executeJavaScript(
        `(() => {
          const vids = [...document.querySelectorAll('video')].filter((v) => {
            const r = v.getBoundingClientRect();
            return r.width >= 120 && r.height >= 120 && r.bottom > 0 && r.top < window.innerHeight;
          });
          const best = vids.find((v) => !v.paused && v.readyState >= 2) || vids[0];
          if (!best) return null;
          const r = best.getBoundingClientRect();
          const x = Math.max(0, Math.round(r.left));
          const y = Math.max(0, Math.round(r.top));
          const width = Math.round(Math.min(window.innerWidth - x, r.width));
          const height = Math.round(Math.min(window.innerHeight - y, r.height));
          if (width < 120 || height < 120) return null;
          return { x, y, width, height };
        })()`,
        false,
      );
      if (rect && rect.width >= 120 && rect.height >= 120) {
        cropRect = rect;
      }
    } catch {
      cropRect = null;
    }
  }

  try {
    let image = cropRect ? await wc.capturePage(cropRect) : await wc.capturePage();
    if (!image || image.isEmpty()) {
      image = await wc.capturePage();
    }
    if (!image || image.isEmpty()) {
      return { ok: false, error: 'Не удалось захватить кадр экрана' };
    }
    const size = image.getSize();
    if (size.width > maxWidth && maxWidth > 0) {
      image = image.resize({ width: maxWidth, quality: 'good' });
    }
    const finalSize = image.getSize();
    const jpegBuf = image.toJPEG(Math.max(40, Math.min(95, Number(quality) || 82)));
    const base64 = jpegBuf.toString('base64');
    return {
      ok: true,
      mode: cropRect ? 'video' : 'viewport',
      width: finalSize.width,
      height: finalSize.height,
      bytes: jpegBuf.length,
      url: wc.getURL(),
      title: wc.getTitle(),
      mimeType: 'image/jpeg',
      base64,
      dataUrl: `data:image/jpeg;base64,${base64}`,
    };
  } catch (err) {
    logger.warn('ai-tools', 'captureCurrentFrame failed', { error: err?.message });
    return { ok: false, error: `Ошибка захвата экрана: ${err?.message || 'недоступно'}` };
  }
}

async function execInspectVisual(args = {}) {
  const target = String(args.target || 'viewport').trim();
  const mode = target === 'video_frame' || target === 'video' ? 'video' : 'viewport';
  const shot = await captureCurrentFrame({ mode, maxWidth: 1200, quality: 80 });
  if (!shot.ok) return shot;
  logger.info('ai-tools', 'visual frame inspected', {
    mode: shot.mode,
    width: shot.width,
    height: shot.height,
    bytes: shot.bytes,
  });
  return {
    ok: true,
    mode: shot.mode,
    width: shot.width,
    height: shot.height,
    url: shot.url,
    title: shot.title,
    note: 'Изображение кадра приложено в следующем сообщении для визуального анализа.',
    _attachImage: {
      mimeType: shot.mimeType,
      base64: shot.base64,
    },
  };
}

function execAgentMemory(args = {}) {
  const action = String(args.action || 'list').trim();
  if (action === 'list') {
    const memories = aiStore.listMemories();
    return { ok: true, count: memories.length, memories };
  }
  if (action === 'save') {
    const res = aiStore.saveMemory(args.text, args.category || 'general');
    if (res.ok) logger.info('ai-tools', 'memory saved', { category: res.memory?.category });
    return res;
  }
  if (action === 'delete') {
    const res = aiStore.deleteMemory(args.id || args.query || args.text);
    if (res.ok) logger.info('ai-tools', 'memory deleted');
    return res;
  }
  if (action === 'clear') {
    const res = aiStore.clearMemories();
    logger.info('ai-tools', 'memories cleared', { count: res.removedCount });
    return res;
  }
  return { ok: false, error: `Неизвестное действие памяти: ${action}` };
}

function execWatchStatsAndDownloads(args = {}) {
  const action = String(args.action || '').trim();
  if (action === 'get_stats') {
    const summary = ctx.stats || {
      today: { minutes: 0, seconds: 0, videos: 0 },
      week: { minutes: 0, videos: 0 },
      topAuthors: [],
    };
    const savedDays = readState().stats?.days || {};
    const recentDays = Object.keys(savedDays)
      .sort()
      .slice(-14)
      .map((day) => ({
        date: day,
        minutes: Math.round((Number(savedDays[day]?.ms) || 0) / 60000),
        videos: Number(savedDays[day]?.videos) || 0,
      }));
    return { ok: true, summary, recentDays };
  }
  if (action === 'list_downloads') {
    const items = downloads.list().slice(0, 30);
    return { ok: true, count: items.length, items };
  }
  if (
    action === 'open_download' ||
    action === 'pause_download' ||
    action === 'resume_download' ||
    action === 'cancel_download'
  ) {
    const items = downloads.list();
    const id = String(args.id || '').trim();
    const q = String(args.query || '')
      .trim()
      .toLowerCase();
    const entry =
      (id && items.find((d) => d.id === id)) ||
      (q &&
        items.find((d) =>
          String(d.name || '')
            .toLowerCase()
            .includes(q),
        )) ||
      (!id && !q ? items[0] : null);
    if (!entry) return { ok: false, error: 'Загрузка не найдена в списке' };
    if (action === 'open_download') {
      downloads.showInFolder(entry.id);
      return { ok: true, action, id: entry.id, name: entry.name };
    }
    if (action === 'pause_download') {
      downloads.pause(entry.id);
      return { ok: true, action, id: entry.id, name: entry.name };
    }
    if (action === 'resume_download') {
      downloads.resume(entry.id);
      return { ok: true, action, id: entry.id, name: entry.name };
    }
    downloads.cancel(entry.id);
    return { ok: true, action, id: entry.id, name: entry.name };
  }
  if (action === 'clear_finished_downloads') {
    downloads.clearFinished();
    return { ok: true, action };
  }
  return { ok: false, error: `Неизвестное действие статистики/загрузок: ${action}` };
}

module.exports = {
  captureCurrentFrame,
  execConfigureSettings,
  execDownloadCurrentVideo,
  execLibraryAndNotes,
  execInspectVisual,
  execAgentMemory,
  execWatchStatsAndDownloads,
};
