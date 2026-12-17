const SEEK_WAVE_ATTR = 'data-octo-md3-seek-wave';
const SEEK_REL_ATTR = 'data-octo-md3-seek-rel';
const SEEK_DRAG_ATTR = 'data-octo-md3-seek-drag';
const activeSeekbars = new Set();
const visibleSeekbars = new Set();
const observedSeekbars = new WeakSet();
let seekVisObserver = null;
let seekResizeObserver = null;
const seekbarState = new WeakMap();
let seekSeq = 0;
let seekRafId = 0;
let seekDelayTimer = 0;
let seekLastDrawAt = 0;
let seekWakeBound = false;
let seekScrollTimer = null;
const isOctoPipActive = () => Boolean(document.documentElement?.hasAttribute('data-octo-pip'));
let activeSeekDrag = null;
let suppressSeekClick = null;
let seekCommitTimer = null;
let seekDragListenersBound = null;

const clamp01 = (v) => Math.min(1, Math.max(0, v));

const seekSmoothstep = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1));
  return t * t * (3 - 2 * t);
};

const seekProgressFromClientX = (sb, clientX) => {
  if (!sb || !Number.isFinite(clientX)) return null;
  const rect = sb.getBoundingClientRect();
  if (!(rect.width > 0)) return null;
  return clamp01((clientX - rect.left) / rect.width);
};

const isVolumeSlider = (sb) => {
  if (!(sb instanceof Element)) return false;
  if (
    sb.closest(
      '[data-e2e="cinema-playback-panel-volume"], [data-cinema-playback-panel="volume"], [data-e2e="cinema-playback-control-volume"], [data-cinema-playback-control="volume"]',
    )
  ) {
    return true;
  }
  const info =
    String(sb.className || '') +
    ' ' +
    String(sb.getAttribute('aria-label') || '') +
    ' ' +
    String(sb.getAttribute('data-e2e') || '') +
    ' ' +
    String(sb.getAttribute('data-cinema-playback-panel') || '') +
    ' ' +
    String(sb.getAttribute('data-cinema-playback-control') || '');
  return /(?:volume|sound|audio|mute|громкост|звук)/i.test(info);
};

const applyVideoSeek = (video, progress) => {
  if (!video || !video.isConnected || !Number.isFinite(video.duration) || video.duration <= 0) {
    return false;
  }
  const duration = video.duration;
  let minStart = 0;
  let maxEnd = duration;
  try {
    const seekable = video.seekable;
    if (seekable && seekable.length > 0) {
      const s = seekable.start(0);
      const e = seekable.end(seekable.length - 1);
      if (Number.isFinite(s) && s >= 0) minStart = s;
      if (Number.isFinite(e) && e > minStart) maxEnd = Math.min(duration, e);
    }
  } catch {
    /* ignore */
  }
  let target = Math.max(minStart, Math.min(maxEnd, duration * clamp01(progress)));
  if (progress >= 0.999 && duration > 0.2) {
    target = Math.min(target, Math.max(minStart, maxEnd - 0.05));
  }
  const tolerance = Math.max(0.35, duration * 0.015);
  if (Math.abs((Number(video.currentTime) || 0) - target) <= tolerance) {
    return false;
  }
  try {
    video.currentTime = target;
    return true;
  } catch {
    return false;
  }
};

const pickBestVideo = (videos, sb, measuredRect = null) => {
  if (!videos || !videos.length) return null;
  if (videos.length === 1) return videos[0];
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 900;
  const sbRect =
    measuredRect ||
    (sb && typeof sb.getBoundingClientRect === 'function' ? sb.getBoundingClientRect() : null);
  const hasSbRect = Boolean(sbRect && sbRect.width > 0);
  const visible = [];
  for (const v of videos) {
    const vr = v.getBoundingClientRect();
    if (vr.width <= 80 || vr.height <= 80) continue;
    const overlapW = Math.max(0, Math.min(vr.right, vw) - Math.max(vr.left, 0));
    const overlapH = Math.max(0, Math.min(vr.bottom, vh) - Math.max(vr.top, 0));
    const area = overlapW * overlapH;
    if (area <= 0) continue;
    const horizOverlap =
      hasSbRect && Math.min(vr.right, sbRect.right) - Math.max(vr.left, sbRect.left) > 0;
    const nearSb = horizOverlap && vr.bottom >= sbRect.top - 160 && vr.top <= sbRect.bottom + 80;
    visible.push({ v, area, nearSb });
  }
  if (visible.length) {
    const nearPool = hasSbRect ? visible.filter((item) => item.nearSb) : [];
    const pool = nearPool.length ? nearPool : visible;
    let bestArea = 0;
    for (const item of pool) {
      if (item.area > bestArea) bestArea = item.area;
    }
    let bestVisible = null;
    for (const item of pool) {
      if (item.area >= bestArea * 0.5 && !item.v.paused && !item.v.ended) {
        return item.v;
      }
      if (!bestVisible || item.area > bestVisible.area) {
        bestVisible = item;
      }
    }
    if (bestVisible) return bestVisible.v;
  }
  for (const v of videos) {
    if (!v.paused && !v.ended) return v;
  }
  return videos[0];
};

const findSeekVideo = (sb, measuredRect = null) => {
  let cur = sb.parentElement;
  for (let depth = 0; depth < 7 && cur && cur !== document.body; depth += 1) {
    const videos = cur.querySelectorAll('video');
    if (videos.length) return pickBestVideo(videos, sb, measuredRect);
    cur = cur.parentElement;
  }
  return pickBestVideo(document.querySelectorAll('video'), sb, measuredRect);
};

const readSeekProgress = (sb, cachedVideo, meta, measuredRect = null) => {
  if (activeSeekDrag && activeSeekDrag.sb === sb) {
    return activeSeekDrag.progress;
  }
  const video =
    cachedVideo && cachedVideo.isConnected ? cachedVideo : findSeekVideo(sb, measuredRect);
  if (meta && meta.settledUntil > performance.now()) {
    if (
      video &&
      Number.isFinite(video.duration) &&
      video.duration > 0 &&
      Math.abs(video.currentTime / video.duration - meta.settledProgress) < 0.03
    ) {
      meta.settledUntil = 0;
    } else {
      return meta.settledProgress;
    }
  }
  const sbRect = measuredRect || sb.getBoundingClientRect();
  if (!sbRect.width) return 0;
  const readThumb = () => {
    const thumb =
      sb.querySelector('[' + SURFACE + '="player-seekbar-thumb"]') ||
      sb.querySelector('[class*="Circle"], [class*="Dot"], [class*="Thumb"]');
    if (!thumb) return null;
    const tr = thumb.getBoundingClientRect();
    if (tr.width > 0 && tr.width <= 28) {
      const cx = tr.left + tr.width / 2;
      return clamp01((cx - sbRect.left) / sbRect.width);
    }
    return null;
  };
  const readAria = () => {
    const host = sb.hasAttribute('aria-valuenow')
      ? sb
      : sb.querySelector('[role="slider"][aria-valuenow], [aria-valuenow]') ||
        sb.closest('[role="slider"][aria-valuenow]');
    if (!host) return null;
    const vminRaw = Number(host.getAttribute('aria-valuemin'));
    const vmin = Number.isFinite(vminRaw) ? vminRaw : 0;
    const vmax = Number(host.getAttribute('aria-valuemax'));
    const vnow = Number(host.getAttribute('aria-valuenow'));
    if (Number.isFinite(vmax) && vmax > vmin && Number.isFinite(vnow)) {
      return clamp01((vnow - vmin) / (vmax - vmin));
    }
    return null;
  };
  const readFill = () => {
    const fill =
      sb.querySelector('[' + ACCENT + '="progress"]') ||
      sb.querySelector('[class*="Progress"], [class*="Played"], [class*="Fill"]');
    if (!fill) return null;
    const fr = fill.getBoundingClientRect();
    if (fr.left < sbRect.left - 1) {
      return clamp01((fr.right - sbRect.left) / sbRect.width);
    }
    if (fr.width >= 0 && fr.width < sbRect.width - 1) {
      return clamp01(fr.width / sbRect.width);
    }
    return null;
  };
  if (sb.matches(':active')) {
    const tp = readThumb();
    if (tp !== null) return tp;
    const ap = readAria();
    if (ap !== null) return ap;
    const fp = readFill();
    if (fp !== null) return fp;
  }
  if (video && Number.isFinite(video.duration) && video.duration > 0) {
    return clamp01(video.currentTime / video.duration);
  }
  if (video && video.readyState < 2 && !sb.matches(':active')) {
    return 0;
  }
  const ap = readAria();
  if (ap !== null) return ap;
  const tp = readThumb();
  if (tp !== null) return tp;
  const fp = readFill();
  if (fp !== null) return fp;
  return 0;
};

const formatBookmarkStamp = (seconds) => {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, '0');
  return hours > 0 ? hours + ':' + String(mins).padStart(2, '0') + ':' + secs : mins + ':' + secs;
};

const extractSeekUrlParts = (rawUrl) => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return { videoId: '', pageKey: '' };
  const idMatch = rawUrl.match(/\/(?:video|photo)\/(\d+)/i);
  let pageKey = '';
  try {
    const parsed = new URL(rawUrl, location.href);
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    pageKey = parsed.origin + pathname;
  } catch {
    pageKey = '';
  }
  return { videoId: idMatch ? idMatch[1] : '', pageKey };
};

const resolveSeekbarIdentity = (sb, video) => {
  const videoIds = new Set();
  const pageKeys = new Set();
  const addUrl = (raw) => {
    const parts = extractSeekUrlParts(raw);
    if (parts.videoId) videoIds.add(parts.videoId);
    if (parts.pageKey) pageKeys.add(parts.pageKey);
  };

  const container =
    sb.closest(
      '[data-e2e="feed-video"], [data-e2e="browse-video"], [data-e2e="recommend-list-item-container"], article, [class*="DivItemContainer"], [class*="DivVideoDetailContainer"], [class*="DivBrowserModeContainer"]',
    ) ||
    video?.parentElement ||
    sb.parentElement;

  if (container) {
    const attrUrl = container.getAttribute?.('data-octo-video-url');
    if (attrUrl) addUrl(attrUrl);
    const attrId =
      container.getAttribute?.('data-video-id') || container.getAttribute?.('data-item-id');
    if (attrId && /^\d+$/.test(attrId)) videoIds.add(attrId);
    const link = container.querySelector?.('a[href*="/video/"], a[href*="/photo/"]');
    if (link?.href) addUrl(link.href);
  }

  if (typeof window.__octoSeekPageUrl === 'string') {
    addUrl(window.__octoSeekPageUrl);
  }
  if (!/^about:/i.test(location.href)) {
    addUrl(location.href);
  }

  return { videoIds, pageKeys };
};

const matchSeekBookmarks = (sb, video, duration, meta = null, now = 0) => {
  const all = Array.isArray(window.__octoSeekBookmarks) ? window.__octoSeekBookmarks : [];
  if (!all.length || !Number.isFinite(duration) || duration <= 0) return [];
  const curHref = location.href;
  const curPageUrl = typeof window.__octoSeekPageUrl === 'string' ? window.__octoSeekPageUrl : '';
  let identity = null;
  if (
    meta &&
    meta.identityCache &&
    meta.identityVideo === video &&
    meta.identityHref === curHref &&
    meta.identityPageUrl === curPageUrl &&
    now - (meta.identityAt || 0) < 1500
  ) {
    identity = meta.identityCache;
  } else {
    identity = resolveSeekbarIdentity(sb, video);
    if (meta) {
      meta.identityCache = identity;
      meta.identityVideo = video;
      meta.identityHref = curHref;
      meta.identityPageUrl = curPageUrl;
      meta.identityAt = now || Date.now();
    }
  }
  const { videoIds, pageKeys } = identity;

  const matched = [];
  const seenTimes = new Set();
  for (const item of all) {
    const time = Math.round(Number(item?.time) || 0);
    const endTime = Number(item?.endTime) > time ? Math.round(Number(item.endTime)) : 0;
    if (!endTime && time <= 0) continue;
    if (time < 0 || time > duration + 0.5) continue;
    if (!endTime && seenTimes.has(time)) continue;
    const wildcard = item?.videoId === '*';
    const idHit = !wildcard && item?.videoId && videoIds.has(String(item.videoId));
    const pageHit = item?.pageKey && pageKeys.has(String(item.pageKey));
    if (!wildcard && !idHit && !pageHit) continue;
    if (!endTime) seenTimes.add(time);
    matched.push({ ...item, time, ...(endTime ? { endTime } : {}) });
    if (matched.length >= 64) break;
  }
  return matched;
};

const renderSeekMarkers = (sb, meta, video, width, duration, now = 0) => {
  const hasBookmarks =
    Array.isArray(window.__octoSeekBookmarks) && window.__octoSeekBookmarks.length > 0;
  if (!hasBookmarks && !meta.markersEl) {
    if (meta.lastMarkersKey) meta.lastMarkersKey = '';
    return;
  }
  if (typeof meta.isVolume !== 'boolean') {
    meta.isVolume = isVolumeSlider(sb);
  }
  if (meta.isVolume) {
    if (meta.markersEl) {
      meta.markersEl.remove();
      meta.markersEl = null;
    }
    meta.lastMarkersKey = '';
    return;
  }

  const matched = matchSeekBookmarks(sb, video, duration, meta, now);
  const key =
    Math.round(width) +
    ':' +
    Math.round(duration * 10) +
    ':' +
    matched
      .map(
        (m) =>
          (m.id || '') +
          '@' +
          m.time +
          '-' +
          (m.endTime || '') +
          ':' +
          (m.color || '') +
          ':' +
          (m.note || ''),
      )
      .join('|');
  if (meta.lastMarkersKey === key && (!matched.length || meta.markersEl?.isConnected)) {
    return;
  }
  meta.lastMarkersKey = key;

  if (!matched.length) {
    if (meta.markersEl) {
      meta.markersEl.remove();
      meta.markersEl = null;
    }
    return;
  }

  let layer = meta.markersEl;
  if (!layer || !layer.isConnected || layer.parentElement !== sb) {
    layer = sb.querySelector(':scope > .octo-md3-seek-markers');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'octo-md3-seek-markers';
      sb.appendChild(layer);
    }
    meta.markersEl = layer;
  }

  const pad = 5;
  const usable = Math.max(0, width - pad * 2);
  const frag = document.createDocumentFragment();
  for (const item of matched) {
    if (item.endTime && item.endTime > item.time) {
      const rStart = Math.max(0, Math.min(1, item.time / duration));
      const rEnd = Math.max(rStart, Math.min(1, item.endTime / duration));
      const leftPx = pad + usable * rStart;
      const segWidth = Math.max(4, usable * (rEnd - rStart));
      const seg = document.createElement('div');
      seg.className = 'octo-md3-seek-segment';
      seg.dataset.time = String(item.time);
      seg.style.left = leftPx.toFixed(1) + 'px';
      seg.style.width = segWidth.toFixed(1) + 'px';
      if (item.color) seg.style.setProperty('--octo-marker-color', item.color);
      const stamp = formatBookmarkStamp(item.time) + '–' + formatBookmarkStamp(item.endTime);
      const label = item.note ? stamp + ' — ' + item.note : stamp;
      seg.title = label;
      seg.setAttribute('aria-label', label);
      frag.appendChild(seg);
      continue;
    }
    const ratio = Math.max(0, Math.min(1, item.time / duration));
    const leftPx = pad + usable * ratio;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'octo-md3-seek-marker';
    btn.dataset.time = String(item.time);
    if (item.id) btn.dataset.bookmarkId = String(item.id);
    btn.style.left = leftPx.toFixed(1) + 'px';
    if (item.color) btn.style.setProperty('--octo-marker-color', item.color);
    const stamp = formatBookmarkStamp(item.time);
    const label = item.note
      ? stamp + ' — ' + item.note
      : item.title
        ? stamp + ' — ' + item.title
        : stamp;
    btn.title = label;
    btn.setAttribute('aria-label', label);
    frag.appendChild(btn);
  }
  layer.replaceChildren(frag);
};

const jumpToBookmarkMarker = (sb, seconds) => {
  if (!sb) return false;
  const meta = seekbarState.get(sb);
  const video = meta?.video && meta.video.isConnected ? meta.video : findSeekVideo(sb);
  const targetTime = Number(seconds);
  if (!video || !Number.isFinite(targetTime) || targetTime < 0) return false;

  const duration = Number(video.duration);
  const hasDur = Number.isFinite(duration) && duration > 0;
  const clamped = hasDur ? Math.max(0, Math.min(duration, targetTime)) : targetTime;
  try {
    video.currentTime = clamped;
  } catch {
    /* элемент видео ещё не готов */
  }
  if (meta && hasDur) {
    meta.settledProgress = Math.max(0, Math.min(1, clamped / duration));
    meta.settledUntil = performance.now() + 900;
    meta.dirty = true;
  }
  suppressSeekClick = { sb, until: performance.now() + 450 };
  scheduleSeekLoop(true);
  return true;
};

const drawSeekbar = (sb, dt, reduced, themeColors, vh, now) => {
  if (isOctoPipActive()) return { keep: true, animating: false };
  const meta = seekbarState.get(sb);
  if (!meta || !meta.canvas.isConnected) return { keep: false, animating: false };
  const dragging = Boolean(activeSeekDrag && activeSeekDrag.sb === sb);
  const hoveredQuick =
    dragging ||
    sb.matches(':hover') ||
    sb.matches(':active') ||
    Boolean(sb.closest('[' + SURFACE + '="player-controls-wrap"]:hover'));
  const visTtl = hoveredQuick ? 4000 : 600;
  if (
    meta.drawnOnce &&
    !dragging &&
    typeof sb.checkVisibility === 'function' &&
    (meta.visDirty || !meta.visCheckedAt || now - meta.visCheckedAt >= visTtl)
  ) {
    meta.visCheckedAt = now;
    meta.visDirty = false;
    if (!sb.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      meta.lastVisible = false;
      return { keep: true, animating: false };
    }
    meta.lastVisible = true;
  } else if (
    meta.drawnOnce &&
    meta.lastVisible === false &&
    !meta.dirty &&
    !meta.visDirty &&
    !dragging
  ) {
    return { keep: true, animating: false };
  }
  let rect = meta.cachedRect;
  const rectTtl = seekResizeObserver && seekVisObserver ? 10000 : 2000;
  if (dragging || !rect || meta.rectDirty || now - meta.cachedRectAt >= rectTtl) {
    rect = sb.getBoundingClientRect();
    meta.cachedRect = rect;
    meta.cachedRectAt = now;
    meta.rectDirty = false;
  }
  if (rect.width < 40 || rect.bottom < -20 || rect.top > vh + 20) {
    return { keep: true, animating: false };
  }

  const needVideoLookup =
    !meta.video ||
    !meta.video.isConnected ||
    (!dragging &&
      meta.video.paused &&
      (!meta.videoCard || meta.videoCard !== sb.closest(FEED_CARD_SEL)) &&
      now - (meta.videoCheckedAt || 0) >= 600);
  if (needVideoLookup) {
    meta.video = findSeekVideo(sb, rect);
    meta.videoCard = meta.video ? meta.video.closest(FEED_CARD_SEL) : null;
    meta.videoCheckedAt = now;
  }
  const video = meta.video;
  const isPlaying = Boolean(video && !video.paused && !video.ended);
  const hovered = hoveredQuick;
  const continuousAnim = !reduced && isPlaying;
  const progress = readSeekProgress(sb, video, meta, rect);
  const width = Math.round(rect.width);
  const { primary, onSurface } = themeColors;

  if (
    (Array.isArray(window.__octoSeekBookmarks) && window.__octoSeekBookmarks.length > 0) ||
    meta.markersEl
  ) {
    renderSeekMarkers(sb, meta, video, width, Number(video?.duration) || 0, now);
  }

  if (
    !meta.drawnOnce ||
    dragging ||
    !isPlaying ||
    reduced ||
    meta.settledUntil > now ||
    Math.abs(progress - meta.displayedProgress) > 0.04
  ) {
    meta.displayedProgress = progress;
  } else {
    const pAlpha = 1 - Math.exp(-dt * 20);
    meta.displayedProgress += (progress - meta.displayedProgress) * pAlpha;
  }

  const targetHover = hovered ? 1 : 0;
  if (reduced || !meta.drawnOnce) {
    meta.hoverMix = targetHover;
  } else {
    const hAlpha = 1 - Math.exp(-dt * 16);
    meta.hoverMix += (targetHover - meta.hoverMix) * hAlpha;
  }

  const shownProgress = clamp01(meta.displayedProgress);
  const targetAmp = reduced
    ? 0
    : (3.0 + 0.5 * meta.hoverMix) *
      seekSmoothstep(0.003, 0.025, shownProgress) *
      seekSmoothstep(0.997, 0.975, shownProgress);
  if (reduced || !meta.drawnOnce) {
    meta.displayedAmp = targetAmp;
  } else {
    const aAlpha = 1 - Math.exp(-dt * 16);
    meta.displayedAmp += (targetAmp - meta.displayedAmp) * aAlpha;
  }

  const settlingAnim =
    !reduced &&
    (Math.abs(meta.hoverMix - targetHover) > 0.005 ||
      Math.abs(meta.displayedAmp - targetAmp) > 0.05 ||
      (isPlaying && Math.abs(meta.displayedProgress - progress) > 0.0005));

  const sameColors = meta.lastPrimary === primary && meta.lastOnSurface === onSurface;
  const sameProgress = Math.abs(progress - meta.lastProgress) < 0.0004;
  const sameStatic =
    meta.drawnOnce &&
    !meta.dirty &&
    !continuousAnim &&
    !settlingAnim &&
    hovered === meta.lastHovered &&
    width === meta.lastWidth &&
    sameProgress &&
    sameColors;
  if (sameStatic) {
    return { keep: true, animating: false };
  }

  const height = 20;
  const dpr = Math.min(LOW_SPEC ? 1.5 : 2, Math.max(1, window.devicePixelRatio || 1));
  const targetW = Math.round(width * dpr);
  const targetH = Math.round(height * dpr);
  if (meta.canvas.width !== targetW || meta.canvas.height !== targetH) {
    meta.canvas.width = targetW;
    meta.canvas.height = targetH;
  }
  const ctx = meta.ctx || meta.canvas.getContext('2d');
  if (!ctx) return { keep: false, animating: false };
  if (!meta.ctx) meta.ctx = ctx;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const wavelength = 26;
  if (!reduced && isPlaying && !dragging) {
    meta.phase = (meta.phase + dt * 32) % wavelength;
  }

  const strokeW = 4.4 + 0.6 * meta.hoverMix;
  const pad = 5;
  const usable = Math.max(0, width - pad * 2);
  const handleX = pad + usable * shownProgress;
  const midY = height / 2;
  const gap = 6.5 + 1.0 * meta.hoverMix;
  const amp = meta.displayedAmp;

  // Неактивная дорожка справа с точкой-ограничителем на конце
  const trackStart = shownProgress > 0.004 ? handleX + gap : pad;
  if (width - pad > trackStart + 1) {
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.strokeStyle = onSurface;
    ctx.lineWidth = strokeW;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(trackStart, midY);
    ctx.lineTo(width - pad, midY);
    ctx.stroke();
    ctx.restore();

    if (shownProgress < 0.985) {
      ctx.fillStyle = primary;
      ctx.beginPath();
      ctx.arc(width - pad, midY, Math.max(1.8, strokeW * 0.45), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Активный волновой сегмент
  const activeEnd = Math.max(pad, handleX - gap);
  if (shownProgress > 0.004 && activeEnd > pad + 0.5) {
    ctx.strokeStyle = primary;
    ctx.lineWidth = strokeW;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (amp <= 0.08) {
      ctx.moveTo(pad, midY);
      ctx.lineTo(activeEnd, midY);
    } else {
      const twoPiOverL = (Math.PI * 2) / wavelength;
      const yAt = (x) => midY + amp * Math.sin((x - meta.phase) * twoPiOverL);
      const waveStep = LOW_SPEC ? 2 : 1.5;
      ctx.moveTo(pad, yAt(pad));
      for (let x = pad + waveStep; x < activeEnd; x += waveStep) {
        ctx.lineTo(x, yAt(x));
      }
      ctx.lineTo(activeEnd, yAt(activeEnd));
    }
    ctx.stroke();
  }

  // Вертикальная пилюля-бегунок в текущей точке воспроизведения
  const handleW = 4.0 + 0.8 * meta.hoverMix;
  const handleH = 14 + 4 * meta.hoverMix;
  const hx = Math.max(pad, Math.min(width - pad, handleX));
  ctx.fillStyle = primary;
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(hx - handleW / 2, midY - handleH / 2, handleW, handleH, handleW / 2);
  } else {
    ctx.rect(hx - handleW / 2, midY - handleH / 2, handleW, handleH);
  }
  ctx.fill();

  meta.drawnOnce = true;
  meta.dirty = false;
  meta.lastWidth = width;
  meta.lastProgress = progress;
  meta.lastHovered = hovered;
  meta.lastPrimary = primary;
  meta.lastOnSurface = onSurface;

  return { keep: true, animating: continuousAnim || settlingAnim };
};

const seekMotionReduce =
  typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
let seekThemeCache = null;
let seekThemeCacheAt = 0;

const readSeekThemeColors = (now) => {
  if (!document.documentElement) {
    return { primary: '#9ac1fc', onSurface: '#f2ecf8' };
  }
  const rainbow = Boolean(document.documentElement?.hasAttribute('data-octo-rainbow'));
  const ttl = rainbow ? 500 : 10000;
  if (seekThemeCache && now - seekThemeCacheAt < ttl) {
    return seekThemeCache;
  }
  const rootStyle = getComputedStyle(document.documentElement);
  seekThemeCache = {
    primary: rootStyle.getPropertyValue('--octo-md-primary').trim() || '#9ac1fc',
    onSurface: rootStyle.getPropertyValue('--octo-md-on-surface').trim() || '#f2ecf8',
  };
  seekThemeCacheAt = now;
  return seekThemeCache;
};

const tickSeekbars = (now) => {
  seekRafId = 0;
  if (seekDelayTimer) {
    clearTimeout(seekDelayTimer);
    seekDelayTimer = 0;
  }
  if (document.visibilityState === 'hidden' || isOctoPipActive() || !activeSeekbars.size) {
    return;
  }
  if (scrolling && !activeSeekDrag) {
    seekLastDrawAt = 0;
    seekDelayTimer = setTimeout(() => {
      seekDelayTimer = 0;
      if (
        !seekRafId &&
        activeSeekbars.size &&
        document.visibilityState !== 'hidden' &&
        !isOctoPipActive()
      ) {
        seekRafId = requestAnimationFrame(tickSeekbars);
      }
    }, 120);
    return;
  }
  const dt = seekLastDrawAt > 0 ? Math.min(0.05, Math.max(0, (now - seekLastDrawAt) / 1000)) : 0;
  seekLastDrawAt = now;
  const reduced = Boolean(seekMotionReduce && seekMotionReduce.matches);
  const vh = window.innerHeight || 900;
  const themeColors = readSeekThemeColors(now);

  let anyAnimating = false;
  const pool = seekVisObserver ? Array.from(visibleSeekbars) : Array.from(activeSeekbars);
  for (const sb of pool) {
    if (!sb.isConnected || sb.getAttribute(SURFACE) !== 'player-seekbar') {
      activeSeekbars.delete(sb);
      visibleSeekbars.delete(sb);
      continue;
    }
    const res = runSafe('drawSeekbar', () => drawSeekbar(sb, dt, reduced, themeColors, vh, now), {
      keep: true,
      animating: false,
    });
    if (!res.keep) {
      activeSeekbars.delete(sb);
      visibleSeekbars.delete(sb);
    } else if (res.animating) {
      anyAnimating = true;
    }
  }
  if (activeSeekbars.size > pool.length) {
    for (const sb of Array.from(activeSeekbars)) {
      if (!sb.isConnected || sb.getAttribute(SURFACE) !== 'player-seekbar') {
        activeSeekbars.delete(sb);
        visibleSeekbars.delete(sb);
      }
    }
  }
  if (anyAnimating && activeSeekbars.size > 0 && !isOctoPipActive()) {
    seekRafId = requestAnimationFrame(tickSeekbars);
  } else {
    seekLastDrawAt = 0;
  }
};

const scheduleSeekLoop = (markDirty = false, markVisDirty = false) => {
  if (markDirty || markVisDirty) {
    for (const sb of activeSeekbars) {
      const meta = seekbarState.get(sb);
      if (!meta) continue;
      if (markDirty) meta.dirty = true;
      if (markVisDirty) meta.visDirty = true;
    }
  }
  if (
    seekRafId ||
    !activeSeekbars.size ||
    document.visibilityState === 'hidden' ||
    isOctoPipActive()
  ) {
    return;
  }
  if (seekDelayTimer) {
    clearTimeout(seekDelayTimer);
    seekDelayTimer = 0;
  }
  seekRafId = requestAnimationFrame(tickSeekbars);
};

const onSeekVideoEvent = (event) => {
  const target = event?.target;
  const evType = event?.type || '';
  if (evType === 'seeked') {
    for (const sb of activeSeekbars) {
      const meta = seekbarState.get(sb);
      if (!meta || !(meta.settledUntil > 0)) continue;
      if (!(target instanceof HTMLVideoElement) || !meta.video || meta.video === target) {
        meta.settledUntil = 0;
      }
    }
  }
  if (!activeSeekbars.size || isOctoPipActive()) return;
  if (scrolling && evType !== 'seeked') return;
  const loopActive = Boolean(seekRafId || seekDelayTimer);
  // Во время уже идущего цикла отрисовки сикбара частые медиа-события
  // (timeupdate/playing/loadedmetadata/durationchange) не должны сбрасывать
  // кадровый ритм и форсировать внеочередной reflow на всех сикбарах.
  if (
    loopActive &&
    (evType === 'timeupdate' ||
      evType === 'playing' ||
      evType === 'loadedmetadata' ||
      evType === 'durationchange' ||
      evType === 'play')
  ) {
    return;
  }
  const isVideoTarget = target instanceof HTMLVideoElement;
  let matchedAny = false;
  for (const sb of activeSeekbars) {
    const meta = seekbarState.get(sb);
    if (!meta) continue;
    if (!isVideoTarget || !meta.video || meta.video === target) {
      meta.dirty = true;
      matchedAny = true;
    }
  }
  if (matchedAny && !loopActive) {
    scheduleSeekLoop(false);
  } else if (matchedAny && (evType === 'seeked' || evType === 'pause' || evType === 'ended')) {
    scheduleSeekLoop(false);
  }
};

const detachSeekDragListeners = () => {
  if (!seekDragListenersBound) return;
  if (seekDragListenersBound === 'pointer') {
    window.removeEventListener('pointermove', updateSeekDrag, true);
    window.removeEventListener('pointerup', finishSeekDrag, true);
    window.removeEventListener('pointercancel', cancelSeekDrag, true);
  } else if (seekDragListenersBound === 'mouse') {
    window.removeEventListener('mousemove', updateSeekDrag, true);
    window.removeEventListener('mouseup', finishSeekDrag, true);
  }
  window.removeEventListener('blur', cancelSeekDrag);
  seekDragListenersBound = null;
};

const cancelSeekDrag = () => {
  if (!activeSeekDrag) {
    detachSeekDragListeners();
    return;
  }
  const drag = activeSeekDrag;
  activeSeekDrag = null;
  detachSeekDragListeners();
  delAttrIfSet(drag.sb, SEEK_DRAG_ATTR);
  if (activeSeekbars.size) scheduleSeekLoop(true);
};

const finishSeekDrag = (event) => {
  if (!activeSeekDrag) return;
  if (
    activeSeekDrag.source === 'pointer' &&
    event?.pointerId !== undefined &&
    event.pointerId !== activeSeekDrag.pointerId
  ) {
    return;
  }
  if (event && Number.isFinite(event.clientX) && activeSeekDrag.sb.isConnected) {
    const finalProgress = seekProgressFromClientX(activeSeekDrag.sb, event.clientX);
    if (finalProgress !== null) activeSeekDrag.progress = finalProgress;
    if (Math.abs(event.clientX - activeSeekDrag.startX) >= 3) activeSeekDrag.moved = true;
  }
  const drag = activeSeekDrag;
  activeSeekDrag = null;
  detachSeekDragListeners();
  delAttrIfSet(drag.sb, SEEK_DRAG_ATTR);
  if (drag.moved) {
    suppressSeekClick = { sb: drag.sb, until: performance.now() + 250 };
  }
  const meta = seekbarState.get(drag.sb);
  const resolvedVideo = drag.video && drag.video.isConnected ? drag.video : findSeekVideo(drag.sb);
  if (
    meta &&
    !drag.isVolume &&
    resolvedVideo &&
    Number.isFinite(resolvedVideo.duration) &&
    resolvedVideo.duration > 0
  ) {
    meta.settledProgress = drag.progress;
    meta.settledUntil = performance.now() + 350;
  }
  clearTimeout(seekCommitTimer);
  seekCommitTimer = setTimeout(() => {
    seekCommitTimer = null;
    const targetVideo = drag.video && drag.video.isConnected ? drag.video : findSeekVideo(drag.sb);
    if (!drag.isVolume && targetVideo) {
      applyVideoSeek(targetVideo, drag.progress);
    }
    if (activeSeekbars.size) scheduleSeekLoop(true);
  }, 0);
  if (activeSeekbars.size) scheduleSeekLoop(true);
};

const updateSeekDrag = (event) => {
  if (!activeSeekDrag) return;
  if (
    activeSeekDrag.source === 'pointer' &&
    event?.pointerId !== undefined &&
    event.pointerId !== activeSeekDrag.pointerId
  ) {
    return;
  }
  if (typeof event?.buttons === 'number' && (event.buttons & 1) === 0) {
    finishSeekDrag(event);
    return;
  }
  if (!activeSeekDrag.sb.isConnected) {
    cancelSeekDrag();
    return;
  }
  const progress = seekProgressFromClientX(activeSeekDrag.sb, event.clientX);
  if (progress === null) return;
  activeSeekDrag.lastX = event.clientX;
  activeSeekDrag.progress = progress;
  if (Math.abs(event.clientX - activeSeekDrag.startX) >= 3) {
    activeSeekDrag.moved = true;
  }
  if (activeSeekbars.size) scheduleSeekLoop(true);
};

const startSeekDrag = (sb, event, source) => {
  if (event.button !== 0 || activeSeekDrag) return;
  const progress = seekProgressFromClientX(sb, event.clientX);
  if (progress === null) return;
  clearTimeout(seekCommitTimer);
  seekCommitTimer = null;
  const meta = seekbarState.get(sb);
  if (meta) meta.settledUntil = 0;
  activeSeekDrag = {
    sb,
    video: findSeekVideo(sb),
    source,
    pointerId: source === 'pointer' ? event.pointerId : null,
    startX: event.clientX,
    lastX: event.clientX,
    progress,
    moved: false,
    isVolume: isVolumeSlider(sb),
  };
  setAttrIfDiff(sb, SEEK_DRAG_ATTR, '1');
  if (source === 'pointer') {
    window.addEventListener('pointermove', updateSeekDrag, true);
    window.addEventListener('pointerup', finishSeekDrag, true);
    window.addEventListener('pointercancel', cancelSeekDrag, true);
  } else {
    window.addEventListener('mousemove', updateSeekDrag, true);
    window.addEventListener('mouseup', finishSeekDrag, true);
  }
  window.addEventListener('blur', cancelSeekDrag);
  seekDragListenersBound = source;
  if (activeSeekbars.size) scheduleSeekLoop(true);
};

const onSeekPointerDown = (event) => {
  if (!activeSeekbars.size || event.button !== 0) return;
  const t = event?.target;
  if (!(t instanceof Element)) return;
  if (t.closest('.octo-md3-seek-marker')) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  const sb = t.closest('[' + SURFACE + '="player-seekbar"]');
  if (sb) startSeekDrag(sb, event, 'pointer');
};

const onSeekMouseDown = (event) => {
  if (!activeSeekbars.size || event.button !== 0) return;
  const t = event?.target;
  if (!(t instanceof Element)) return;
  if (t.closest('.octo-md3-seek-marker')) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  const sb = t.closest('[' + SURFACE + '="player-seekbar"]');
  if (sb) startSeekDrag(sb, event, 'mouse');
};

const onSeekMarkerClick = (event) => {
  if (!activeSeekbars.size) return;
  const t = event?.target;
  if (!(t instanceof Element)) return;
  const marker = t.closest('.octo-md3-seek-marker');
  if (!marker) return;
  const sb = marker.closest('[' + SURFACE + '="player-seekbar"]');
  if (!sb) return;
  event.preventDefault();
  event.stopPropagation();
  if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
  jumpToBookmarkMarker(sb, Number(marker.dataset.time));
};

const onSeekMarkerKeyDown = (event) => {
  if (!activeSeekbars.size) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const t = event?.target;
  if (!(t instanceof Element)) return;
  const marker = t.closest('.octo-md3-seek-marker');
  if (!marker) return;
  const sb = marker.closest('[' + SURFACE + '="player-seekbar"]');
  if (!sb) return;
  event.preventDefault();
  event.stopPropagation();
  jumpToBookmarkMarker(sb, Number(marker.dataset.time));
};

const onSeekClickGuard = (event) => {
  if (!suppressSeekClick) return;
  const pending = suppressSeekClick;
  if (performance.now() > pending.until) {
    suppressSeekClick = null;
    return;
  }
  const t = event?.target;
  if (t instanceof Element && pending.sb.contains(t)) return;
  suppressSeekClick = null;
  event.preventDefault();
  event.stopPropagation();
};

const onSeekPointerEvent = (event) => {
  if (!activeSeekbars.size) return;
  const t = event?.target;
  if (
    t instanceof Element &&
    t.closest('[' + SURFACE + '="player-seekbar"], [' + SURFACE + '="player-controls-wrap"]')
  ) {
    scheduleSeekLoop(true);
  }
};

const onSeekScroll = () => {
  if (!activeSeekbars.size) return;
  clearTimeout(seekScrollTimer);
  seekScrollTimer = setTimeout(() => {
    seekScrollTimer = null;
    const pool = seekVisObserver ? visibleSeekbars : activeSeekbars;
    if (!pool.size) return;
    for (const sb of pool) {
      const meta = seekbarState.get(sb);
      if (meta) {
        meta.rectDirty = true;
        meta.dirty = true;
        if (!seekVisObserver) meta.visDirty = true;
      }
    }
    scheduleSeekLoop(false);
  }, 220);
};

const onSeekResize = () => {
  if (!activeSeekbars.size) return;
  const pool = seekVisObserver ? visibleSeekbars : activeSeekbars;
  for (const sb of pool) {
    const meta = seekbarState.get(sb);
    if (meta) {
      meta.rectDirty = true;
      meta.dirty = true;
      if (!seekVisObserver) meta.visDirty = true;
    }
  }
  scheduleSeekLoop(false);
};

const bindSeekWakeEvents = () => {
  if (seekWakeBound) return;
  seekWakeBound = true;
  document.addEventListener('play', onSeekVideoEvent, true);
  document.addEventListener('playing', onSeekVideoEvent, true);
  document.addEventListener('pause', onSeekVideoEvent, true);
  document.addEventListener('ended', onSeekVideoEvent, true);
  document.addEventListener('seeking', onSeekVideoEvent, true);
  document.addEventListener('seeked', onSeekVideoEvent, true);
  document.addEventListener('loadedmetadata', onSeekVideoEvent, true);
  document.addEventListener('durationchange', onSeekVideoEvent, true);
  document.addEventListener('timeupdate', onSeekVideoEvent, true);
  document.addEventListener('pointerover', onSeekPointerEvent, true);
  document.addEventListener('pointerout', onSeekPointerEvent, true);
  document.addEventListener('pointerdown', onSeekPointerDown, true);
  document.addEventListener('mousedown', onSeekMouseDown, true);
  document.addEventListener('click', onSeekMarkerClick, true);
  document.addEventListener('keydown', onSeekMarkerKeyDown, true);
  document.addEventListener('click', onSeekClickGuard, true);
  window.addEventListener('scroll', onSeekScroll, { passive: true, capture: true });
  window.addEventListener('resize', onSeekResize, { passive: true });
};

const unbindSeekWakeEvents = () => {
  if (!seekWakeBound) return;
  seekWakeBound = false;
  clearTimeout(seekScrollTimer);
  seekScrollTimer = null;
  document.removeEventListener('play', onSeekVideoEvent, true);
  document.removeEventListener('playing', onSeekVideoEvent, true);
  document.removeEventListener('pause', onSeekVideoEvent, true);
  document.removeEventListener('ended', onSeekVideoEvent, true);
  document.removeEventListener('seeking', onSeekVideoEvent, true);
  document.removeEventListener('seeked', onSeekVideoEvent, true);
  document.removeEventListener('loadedmetadata', onSeekVideoEvent, true);
  document.removeEventListener('durationchange', onSeekVideoEvent, true);
  document.removeEventListener('timeupdate', onSeekVideoEvent, true);
  document.removeEventListener('pointerover', onSeekPointerEvent, true);
  document.removeEventListener('pointerout', onSeekPointerEvent, true);
  document.removeEventListener('pointerdown', onSeekPointerDown, true);
  document.removeEventListener('mousedown', onSeekMouseDown, true);
  document.removeEventListener('click', onSeekMarkerClick, true);
  document.removeEventListener('keydown', onSeekMarkerKeyDown, true);
  document.removeEventListener('click', onSeekClickGuard, true);
  window.removeEventListener('scroll', onSeekScroll, { capture: true });
  window.removeEventListener('resize', onSeekResize);
};

const ensureSeekObservers = () => {
  if (!seekVisObserver && typeof IntersectionObserver === 'function') {
    seekVisObserver = new IntersectionObserver(
      (entries) => {
        let becameVisible = false;
        for (const entry of entries) {
          const sb = entry.target;
          if (!activeSeekbars.has(sb)) continue;
          const meta = seekbarState.get(sb);
          if (entry.isIntersecting) {
            visibleSeekbars.add(sb);
            if (meta) {
              meta.rectDirty = true;
              meta.visDirty = true;
              meta.dirty = true;
            }
            becameVisible = true;
          } else {
            visibleSeekbars.delete(sb);
          }
        }
        if (becameVisible) scheduleSeekLoop(false);
      },
      { rootMargin: '120px 0px' },
    );
  }
  if (!seekResizeObserver && typeof ResizeObserver === 'function') {
    seekResizeObserver = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const meta = seekbarState.get(entry.target);
        if (meta) {
          meta.rectDirty = true;
          meta.dirty = true;
          changed = true;
        }
      }
      if (changed) scheduleSeekLoop(false);
    });
  }
};

const ensureSeekbarWave = (sb) => {
  bindSeekWakeEvents();
  ensureSeekObservers();
  let meta = seekbarState.get(sb);
  if (!meta || !meta.canvas.isConnected) {
    let canvas = sb.querySelector(':scope > canvas.octo-md3-seek-canvas');
    if (!canvas) {
      seekSeq += 1;
      canvas = document.createElement('canvas');
      canvas.id = 'octo-md3-seek-' + seekSeq;
      canvas.className = 'octo-md3-seek-canvas';
      canvas.setAttribute('aria-hidden', 'true');
      sb.appendChild(canvas);
    }
    meta = {
      canvas,
      ctx: null,
      markersEl: null,
      isVolume: undefined,
      phase: 0,
      displayedProgress: 0,
      displayedAmp: 0,
      hoverMix: 0,
      video: null,
      videoCard: null,
      videoCheckedAt: 0,
      drawnOnce: false,
      dirty: true,
      visDirty: true,
      rectDirty: true,
      cachedRect: null,
      cachedRectAt: 0,
      visCheckedAt: 0,
      lastVisible: true,
      settledProgress: 0,
      settledUntil: 0,
      lastWidth: -1,
      lastProgress: -1,
      lastHovered: false,
      lastPrimary: '',
      lastOnSurface: '',
      lastMarkersKey: '',
    };
    seekbarState.set(sb, meta);
  } else {
    meta.dirty = true;
    meta.rectDirty = true;
  }
  if (getComputedStyle(sb).position === 'static') {
    setAttrIfDiff(sb, SEEK_REL_ATTR, '1');
  } else {
    delAttrIfSet(sb, SEEK_REL_ATTR);
  }
  setAttrIfDiff(sb, SEEK_WAVE_ATTR, '1');
  activeSeekbars.add(sb);
  if (!observedSeekbars.has(sb)) {
    observedSeekbars.add(sb);
    visibleSeekbars.add(sb);
    if (seekVisObserver) seekVisObserver.observe(sb);
    if (seekResizeObserver) seekResizeObserver.observe(sb);
  }
  scheduleSeekLoop();
};

const stopSeekbars = () => {
  if (seekRafId) {
    cancelAnimationFrame(seekRafId);
    seekRafId = 0;
  }
  if (seekDelayTimer) {
    clearTimeout(seekDelayTimer);
    seekDelayTimer = 0;
  }
  clearTimeout(seekCommitTimer);
  seekCommitTimer = null;
  suppressSeekClick = null;
  cancelSeekDrag();
  unbindSeekWakeEvents();
  if (seekVisObserver) {
    seekVisObserver.disconnect();
    seekVisObserver = null;
  }
  if (seekResizeObserver) {
    seekResizeObserver.disconnect();
    seekResizeObserver = null;
  }
  activeSeekbars.clear();
  visibleSeekbars.clear();
  document.querySelectorAll('canvas.octo-md3-seek-canvas').forEach((el) => el.remove());
  document.querySelectorAll('.octo-md3-seek-markers').forEach((el) => el.remove());
  document
    .querySelectorAll('[' + SEEK_WAVE_ATTR + ']')
    .forEach((el) => el.removeAttribute(SEEK_WAVE_ATTR));
  document
    .querySelectorAll('[' + SEEK_REL_ATTR + ']')
    .forEach((el) => el.removeAttribute(SEEK_REL_ATTR));
  document
    .querySelectorAll('[' + SEEK_DRAG_ATTR + ']')
    .forEach((el) => el.removeAttribute(SEEK_DRAG_ATTR));
};

const syncPlayerControls = (root, _bgCache, _mediaRects) => {
  if (window.innerWidth < 1 || window.innerHeight < 1) {
    zeroViewportPending = true;
    return new Set();
  }
  const nextPlayerSurfaces = new Map();
  const nextNavBtns = new Map();
  const nextProgress = new Set();
  const markPlayerSurface = (el, value) => {
    nextPlayerSurfaces.set(el, value);
  };

  // 1. Связанная вертикальная группа стрелок навигации вверх/вниз в ленте
  const navPrevList = root.querySelectorAll(
    '[data-e2e="feed-navigation-prev"], [data-e2e="arrow-up"]',
  );
  for (const prev of navPrevList) {
    if (isOctoEl(prev)) continue;
    let container = prev.parentElement;
    for (let depth = 0; depth < 3 && container && container !== document.body; depth += 1) {
      const next = container.querySelector(
        '[data-e2e="feed-navigation-next"], [data-e2e="arrow-down"]',
      );
      if (next && next !== prev) {
        const cr = container.getBoundingClientRect();
        const r0 = prev.getBoundingClientRect();
        const r1 = next.getBoundingClientRect();
        if (
          cr.width > 0 &&
          cr.width <= 120 &&
          r0.width > 0 &&
          r1.width > 0 &&
          Math.abs(r0.left - r1.left) <= 16 &&
          r1.top - r0.bottom >= -2 &&
          r1.top - r0.bottom <= 28
        ) {
          markPlayerSurface(container, 'feed-nav-group');
          nextNavBtns.set(prev, 'v-first');
          nextNavBtns.set(next, 'v-last');
        }
        break;
      }
      container = container.parentElement;
    }
  }

  // 2. Панели управления плеером и прогресс-бар внутри видеокарточек
  const playerScopes = new Set();
  const PLAYER_WRAPPER_SEL =
    '[class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [data-e2e="feed-video"]';
  if (
    root instanceof Element &&
    root.matches(PLAYER_WRAPPER_SEL) &&
    !isOctoEl(root) &&
    !isSkippedFeedEl(root)
  ) {
    const rr = root.getBoundingClientRect();
    if (rr.width >= 180 && rr.height >= 160) playerScopes.add(root);
  }
  for (const el of root.querySelectorAll(PLAYER_WRAPPER_SEL)) {
    if (isOctoEl(el) || isSkippedFeedEl(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width >= 180 && r.height >= 160) playerScopes.add(el);
  }
  for (const video of root.querySelectorAll('video')) {
    if (
      isOctoEl(video) ||
      isSkippedFeedEl(video) ||
      video.closest('[role="dialog"], [aria-modal="true"]')
    ) {
      continue;
    }
    if (typeof video.checkVisibility === 'function') {
      try {
        if (!video.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
          const p = video.parentElement;
          let hasSr = false;
          if (p && p.children) {
            for (let i = 0; i < p.children.length; i += 1) {
              const ch = p.children[i];
              if (
                ch !== video &&
                String(ch.tagName || '').toUpperCase() === 'TT-VOD-SR-WRAP' &&
                ch.checkVisibility({ opacityProperty: true, visibilityProperty: true })
              ) {
                hasSr = true;
                break;
              }
            }
          }
          if (!hasSr) continue;
        }
      } catch {
        /* fallback к размерам */
      }
    }
    const vr = video.getBoundingClientRect();
    if (vr.width < 120 || vr.height < 120) continue;
    const stageHost =
      video.closest(
        '[class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"], [data-e2e="feed-video"], [data-e2e="live-room-content"], [class*="DivLivePlayer"], [class*="LivePlayer"], [class*="xgplayer"]',
      ) || video.parentElement;
    if (
      stageHost &&
      stageHost !== document.body &&
      stageHost !== document.documentElement &&
      !isOctoEl(stageHost) &&
      !stageHost.matches(
        '[class*="DivBasicPlayerWrapper"], [data-e2e="live-room-content"], main, [role="main"], [id^="main-content-"], [class*="DivFeedContainer"], [class*="DivRecommendList"], [class*="DivItemContainerV2"]',
      )
    ) {
      markPlayerSurface(stageHost, 'video-stage');
    }
    if (vr.width < 180 || vr.height < 160) continue;
    const innerHost =
      video.closest('[class*="DivBasicPlayerWrapper"], [class*="DivVideoWrapper"]') ||
      video.parentElement;
    if (innerHost) playerScopes.add(innerHost);
    const outerHost = video.closest(
      '[class*="DivItemContainerV2"], [class*="DivRecommendList"], [class*="DivBrowserModeContainer"], [class*="DivVideoDetailContainer"], [data-e2e="feed-video"], [data-e2e="recommend-list-item-container"], [data-e2e="browse-video"], article, [class*="DivItemContainer"]',
    );
    if (outerHost) playerScopes.add(outerHost);
  }

  const hasVisiblePlayerControls = (bar) => {
    const barStyle = getComputedStyle(bar);
    if (barStyle.display === 'none' || barStyle.visibility === 'hidden') return false;
    const isVisibleNode = (el) => {
      if (isOctoEl(el)) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width >= 2 && r.height >= 2;
    };
    for (const ctrl of bar.querySelectorAll(
      'button, [role="button"], [role="switch"], [role="slider"], input, svg',
    )) {
      if (isVisibleNode(ctrl)) return true;
    }
    const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
    let textNode = walker.nextNode();
    while (textNode) {
      if (textNode.nodeValue && textNode.nodeValue.trim()) {
        const parent = textNode.parentElement;
        if (parent && isVisibleNode(parent)) return true;
      }
      textNode = walker.nextNode();
    }
    return false;
  };

  const globalBars = new Set();
  for (const bar of root.querySelectorAll(
    '[class*="DivVideoControlBottom"], [class*="DivPlayerControls"], [class*="DivBottomControls"], [class*="DivMediaControl"], [class*="DivControlBottom"], [data-e2e="anchoring-playback-chrome"] [role="toolbar"]',
  )) {
    if (isOctoEl(bar) || bar.querySelector('video')) continue;
    const br = bar.getBoundingClientRect();
    if (br.width >= 120 && br.height >= 16 && br.height <= 140 && hasVisiblePlayerControls(bar)) {
      markPlayerSurface(bar, 'player-controls');
      globalBars.add(bar);
    }
  }

  const scanStructuralBars = (scope, refWidth, refBottom, barSet) => {
    for (const leaf of scope.querySelectorAll(
      'time, span, div, [class*="AutoScroll"], [class*="PlaybackRate"], [data-e2e*="video-play"]',
    )) {
      if (isOctoEl(leaf)) continue;
      const isTime =
        leaf.children.length === 0 &&
        /^\s*\d{1,2}:\d{2}\s*\/\s*\d{1,2}:\d{2}\s*$/.test(leaf.textContent || '');
      const isKnownCtrl =
        !isTime &&
        leaf.matches('[class*="AutoScroll"], [class*="PlaybackRate"], [data-e2e*="video-play"]');
      if (!isTime && !isKnownCtrl) continue;
      let inMarkedBar = false;
      for (const b of barSet) {
        if (b.contains(leaf)) {
          inMarkedBar = true;
          break;
        }
      }
      if (inMarkedBar) continue;
      let cur = leaf.parentElement;
      let picked = null;
      while (cur && cur !== scope && cur !== document.body && cur !== document.documentElement) {
        if (
          cur.querySelector('video, [data-e2e*="author"], [data-e2e*="desc"], [data-e2e*="follow"]')
        ) {
          break;
        }
        const seekCandidates = cur.querySelectorAll(
          '[class*="SeekBar"], [class*="ProgressBar"], [data-e2e*="seek" i], [role="slider"]',
        );
        let hasWideSeekbar = false;
        for (const cand of seekCandidates) {
          if (!isVolumeSlider(cand) && cand.getBoundingClientRect().width >= 120) {
            hasWideSeekbar = true;
            break;
          }
        }
        if (hasWideSeekbar) {
          break;
        }
        const cr = cur.getBoundingClientRect();
        if (cr.height > 92) break;
        if (cr.width >= refWidth * 0.45 && cr.height >= 22 && cr.bottom >= refBottom - 140) {
          picked = cur;
        }
        cur = cur.parentElement;
      }
      if (picked) {
        markPlayerSurface(picked, 'player-controls');
        barSet.add(picked);
        globalBars.add(picked);
      }
    }
  };

  for (const scope of playerScopes) {
    const sr = scope.getBoundingClientRect();
    const localBars = new Set();
    for (const bar of globalBars) {
      if (scope.contains(bar)) localBars.add(bar);
    }

    // Структурный поиск нижней панели по таймкоду / автопрокрутке / скорости / звуку
    if (localBars.size === 0) {
      scanStructuralBars(scope, sr.width, sr.bottom, localBars);
    }

    for (const bar of localBars) {
      let wrap = bar.parentElement;
      for (let d = 0; d < 2 && wrap && wrap !== scope && wrap !== document.body; d += 1) {
        if (wrap.querySelector('video, [data-e2e*="author"], [data-e2e*="desc"]')) break;
        if (
          wrap.getAttribute(SURFACE) === 'player-controls-wrap' ||
          parseFloat(getComputedStyle(wrap).opacity) < 0.85
        ) {
          markPlayerSurface(wrap, 'player-controls-wrap');
        }
        wrap = wrap.parentElement;
      }
    }

    // Прогресс-бар (seekbar) и ползунок внутри плеера (внутри scope и вне его)
  }

  if (globalBars.size === 0 && playerScopes.size > 0) {
    const rootRect =
      root !== document && typeof root.getBoundingClientRect === 'function'
        ? root.getBoundingClientRect()
        : null;
    scanStructuralBars(
      root,
      rootRect && rootRect.width > 0 ? rootRect.width : window.innerWidth || 1280,
      rootRect && rootRect.height > 0 ? rootRect.bottom : window.innerHeight || 900,
      globalBars,
    );
  }

  const markVolumeSlider = (vol) => {
    if (!(vol instanceof Element) || isOctoEl(vol)) return;
    markPlayerSurface(vol, 'player-volume-slider');
    for (const child of vol.querySelectorAll('div, span, button')) {
      if (isOctoEl(child)) continue;
      const cr = child.getBoundingClientRect();
      if (cr.width < 4 || cr.height < 4) continue;
      const isExplicitThumb =
        child.matches(
          '[class*="Circle" i], [class*="Dot" i], [class*="Thumb" i], [class*="Handle" i], [class*="Knob" i]',
        ) && !child.matches('[class*="Track" i]');
      const isKnobShape =
        child.children.length === 0 &&
        !child.querySelector('svg') &&
        !(child.textContent || '').trim() &&
        cr.width >= 6 &&
        cr.width <= 26 &&
        cr.height >= 6 &&
        cr.height <= 26 &&
        Math.abs(cr.width - cr.height) <= 8;
      if (isExplicitThumb || isKnobShape) {
        markPlayerSurface(child, 'player-volume-thumb');
      }
    }
  };

  const SEEKBAR_CHILD_NOISE =
    '[class*="Track" i], [class*="Background" i], [class*="Played" i], [class*="Fill" i], [class*="Buffer" i], [class*="Thumb" i], [class*="Circle" i], [class*="Dot" i]';
  const PHOTO_CAROUSEL_GUARD =
    '[data-e2e="photo-mode"], [data-e2e="photo-carousel"], [data-e2e="browse-photo"], [data-e2e="swiper-container"], [data-e2e="photo-slider"], [class*="PhotoMode" i], [class*="PhotoCarousel" i], [class*="PhotoSlider" i], [class*="ImageSlider" i], [class*="Swiper" i], [class*="Carousel" i], .swiper-pagination, .swiper-slide';
  const isInPhotoCarouselCard = (el) => {
    const card =
      el.closest(
        'article, [data-e2e="recommend-list-item-container"], [class*="DivItemContainer"], [class*="DivBrowserModeContainer"], [class*="DivMediaCard"]',
      ) || el.parentElement?.parentElement;
    if (!card || !card.querySelector(PHOTO_CAROUSEL_GUARD)) return false;
    const vid = card.querySelector('video');
    if (!vid) return true;
    const vr = vid.getBoundingClientRect();
    return vr.width < 40 || vr.height < 40;
  };
  for (const sb of root.querySelectorAll(
    '[class*="SeekBar"], [class*="ProgressBar"], [class*="DivSlider"], [data-e2e*="seek" i], [role="slider"]',
  )) {
    if (
      isOctoEl(sb) ||
      sb.querySelector('video') ||
      sb.matches(PHOTO_CAROUSEL_GUARD) ||
      sb.closest(
        '[class*="DivSideNavContainer"], [' +
          SURFACE +
          '="drawer"], [role="dialog"], nav, ' +
          PHOTO_CAROUSEL_GUARD,
      ) ||
      isInPhotoCarouselCard(sb)
    ) {
      continue;
    }
    const r = sb.getBoundingClientRect();
    const isVerticalSlider =
      sb.matches('[role="slider"], [class*="DivSlider"]') &&
      (sb.getAttribute('aria-orientation') === 'vertical' ||
        (r.height > r.width * 1.4 && r.width <= 80 && r.height >= 48));
    if (isVolumeSlider(sb) || isVerticalSlider) {
      markVolumeSlider(sb);
      continue;
    }
    const hasFillAndThumb = Boolean(
      sb.querySelector('[class*="Progress" i], [class*="Played" i], [class*="Fill" i]') &&
      sb.querySelector('[class*="Circle" i], [class*="Dot" i], [class*="Thumb" i]'),
    );
    if (
      !sb.matches('[role="slider"]') &&
      ((sb.matches(SEEKBAR_CHILD_NOISE) && !hasFillAndThumb) ||
        (sb.matches('[class*="Progress" i]') &&
          !sb.matches('[class*="ProgressBar" i]') &&
          !hasFillAndThumb))
    ) {
      continue;
    }
    let parentHasSeek = false;
    for (const [el, val] of nextPlayerSurfaces) {
      if (val === 'player-seekbar' && el !== sb && el.contains(sb)) {
        parentHasSeek = true;
        break;
      }
    }
    if (parentHasSeek) continue;
    const isDraggingThis = Boolean(activeSeekDrag && activeSeekDrag.sb === sb);
    let hasVisibleChildBar = false;
    if (r.width >= 80 && r.height < 1) {
      for (const ch of sb.querySelectorAll('*')) {
        if (isOctoEl(ch)) continue;
        const cr = ch.getBoundingClientRect();
        if (cr.width >= 80 && cr.height >= 1 && cr.height <= 56) {
          hasVisibleChildBar = true;
          break;
        }
      }
    }
    if (
      r.width < 80 ||
      (r.height < 1 && !hasVisibleChildBar) ||
      (!isDraggingThis && r.height > 56)
    ) {
      continue;
    }
    markPlayerSurface(sb, 'player-seekbar');
    if (
      sb.parentElement &&
      !sb.parentElement.querySelector('video, [data-e2e*="author"], [data-e2e*="desc"]')
    ) {
      if (
        sb.parentElement.getAttribute(SURFACE) === 'player-controls-wrap' ||
        parseFloat(getComputedStyle(sb.parentElement).opacity) < 0.85
      ) {
        markPlayerSurface(sb.parentElement, 'player-controls-wrap');
      }
    }
    for (const child of sb.querySelectorAll('div, span')) {
      if (
        child.classList?.contains('octo-md3-seek-canvas') ||
        child.classList?.contains('octo-md3-seek-markers')
      ) {
        continue;
      }
      const cr = child.getBoundingClientRect();
      const isThumb =
        child.matches('[class*="Circle"], [class*="Dot"], [class*="Thumb"]') ||
        (cr.width >= 6 &&
          cr.width <= 20 &&
          cr.height >= 6 &&
          cr.height <= 20 &&
          Math.abs(cr.width - cr.height) <= 3);
      if (isThumb) {
        markPlayerSurface(child, 'player-seekbar-thumb');
        continue;
      }
      const inlineStyle = child.getAttribute('style') || '';
      const isFill =
        child.matches('[class*="Progress"], [class*="Played"], [class*="Fill"]') ||
        (cr.height >= 1 &&
          cr.height <= 10 &&
          /(?:width\s*:\s*[\d.]+%|scaleX\(|translateX\()/i.test(inlineStyle));
      if (isFill) {
        nextProgress.add(child);
      }
    }
  }

  for (const vol of root.querySelectorAll(
    '[data-e2e="cinema-playback-panel-volume"], [data-cinema-playback-panel="volume"], [data-e2e="cinema-playback-control-volume"] [role="group"], [data-cinema-playback-control="volume"] [role="group"], [class*="DivVolumeControl"], [class*="DivVoiceControl"], [class*="VolumeSlider" i], [class*="SoundSlider" i]',
  )) {
    if (
      isOctoEl(vol) ||
      isSkippedFeedEl(vol) ||
      vol.querySelector('video') ||
      vol.closest(
        '[class*="DivSideNavContainer"], [' + SURFACE + '="drawer"], [role="dialog"], nav',
      )
    ) {
      continue;
    }
    const vr = vol.getBoundingClientRect();
    if (vr.width >= 8 && vr.height >= 24) {
      markVolumeSlider(vol);
    }
  }

  for (const scope of [...playerScopes, ...globalBars]) {
    if (isSkippedFeedEl(scope)) continue;
    for (const cand of scope.querySelectorAll('div')) {
      if (isOctoEl(cand) || nextPlayerSurfaces.has(cand)) continue;
      if (
        cand.matches(
          'button, a, video, [role="button"], [role="switch"], [class*="DivVideoInfo"], [class*="DivDescription"], [class*="SeekBar"], [class*="ProgressBar"]',
        ) ||
        cand.closest(
          '[class*="DivVideoInfo"], [class*="DivDescription"], [class*="Caption" i], [class*="Subtitle" i]',
        ) ||
        cand.querySelector('video, button, a')
      ) {
        continue;
      }
      let insideVol = false;
      for (const [el, val] of nextPlayerSurfaces) {
        if (val === 'player-volume-slider' && el.contains(cand)) {
          insideVol = true;
          break;
        }
      }
      if (insideVol) continue;
      const cr = cand.getBoundingClientRect();
      if (
        cr.width < 10 ||
        cr.width > 72 ||
        cr.height < 48 ||
        cr.height > 240 ||
        cr.height <= cr.width * 1.4
      ) {
        continue;
      }
      let hasTrackOrKnob = Boolean(cand.querySelector('input[type="range"]'));
      if (!hasTrackOrKnob) {
        for (const ch of cand.querySelectorAll('div, span')) {
          const chr = ch.getBoundingClientRect();
          const isNarrowBar = chr.width >= 2 && chr.width <= 8 && chr.height >= 30;
          const isKnob =
            ch.children.length === 0 &&
            chr.width >= 6 &&
            chr.width <= 26 &&
            chr.height >= 6 &&
            chr.height <= 26 &&
            Math.abs(chr.width - chr.height) <= 8;
          if (isNarrowBar || isKnob) {
            hasTrackOrKnob = true;
            break;
          }
        }
      }
      if (hasTrackOrKnob) {
        markVolumeSlider(cand);
      }
    }
  }

  // 3. Кнопка «•••» (дополнительные действия у видео)
  for (const btn of root.querySelectorAll(
    '[data-e2e="feed-more-button"], [data-e2e*="more-button"], [class*="DivMoreButton"] button, [class*="MoreButton"], [class*="ActionBar"] button, [class*="DivActionItemContainer"] button',
  )) {
    if (
      isOctoEl(btn) ||
      isSkippedFeedEl(btn) ||
      btn.closest(
        '[class*="DivSideNavContainer"], [' +
          SURFACE +
          '="drawer"], [role="dialog"], header, [data-e2e="anchoring-playback-chrome"], [class*="DivVideoControlBottom"], [class*="DivPlayerControls"], [class*="DivBottomControls"], [class*="DivMediaControl"], [class*="DivControlBottom"], [role="toolbar"]',
      ) ||
      (() => {
        for (const [el, val] of nextPlayerSurfaces) {
          if (val === 'player-controls' && el.contains(btn)) return true;
        }
        return false;
      })()
    ) {
      continue;
    }
    if (
      btn.matches(
        '[class*="ButtonActionItem"], [class*="PlayOverlay"], [class*="VideoMask"], [class*="ClickArea"], [data-e2e*="like"], [data-e2e*="comment"], [data-e2e*="favorite"], [data-e2e*="share"], [data-e2e*="follow"], [data-e2e*="arrow"], [data-e2e*="feed-navigation"]',
      ) ||
      btn.querySelector(
        '[data-e2e*="like"], [data-e2e*="comment"], [data-e2e*="favorite"], [data-e2e*="share"], [data-e2e*="follow"]',
      )
    ) {
      continue;
    }
    const br = btn.getBoundingClientRect();
    if (br.width < 28 || br.width > 56 || br.height < 28 || br.height > 56) continue;
    const explicitMore = btn.matches(
      '[data-e2e="feed-more-button"], [data-e2e*="more-button"], [class*="DivMoreButton"] button, [class*="MoreButton"]',
    );
    const label = (btn.getAttribute('aria-label') || btn.getAttribute('title') || '').trim();
    const isMoreLabel = /^(?:more|ещ[её]|опци|options?)$/i.test(label);
    const svg = btn.querySelector('svg');
    const dotsCount = svg ? svg.querySelectorAll('circle, path').length : 0;
    if (
      !explicitMore &&
      !isMoreLabel &&
      (!svg || dotsCount === 0 || dotsCount > 4 || (btn.textContent || '').trim())
    ) {
      continue;
    }
    if (btn.hasAttribute(BTN_GROUP)) delAttrIfSet(btn, BTN_GROUP);
    markPlayerSurface(btn, 'player-more');
  }

  root
    .querySelectorAll(
      '[' +
        SURFACE +
        '="player-controls"], [' +
        SURFACE +
        '="player-controls-wrap"], [' +
        SURFACE +
        '="player-seekbar"], [' +
        SURFACE +
        '="player-seekbar-thumb"], [' +
        SURFACE +
        '="player-volume-slider"], [' +
        SURFACE +
        '="player-volume-thumb"], [' +
        SURFACE +
        '="player-more"], [' +
        SURFACE +
        '="feed-nav-group"], [' +
        SURFACE +
        '="video-stage"]',
    )
    .forEach((el) => {
      if (isSkippedFeedEl(el)) return;
      if (
        el.getAttribute(SURFACE) === 'video-stage' &&
        el.isConnected &&
        (el.querySelector('video') || el.closest(FEED_CARD_SEL))
      ) {
        return;
      }
      if (!nextPlayerSurfaces.has(el)) delSurfaceAttr(el);
    });
  for (const [el, val] of nextPlayerSurfaces) {
    setSurfaceAttr(el, val);
  }
  for (const el of nextProgress) {
    setAccentAttr(el, 'progress');
  }
  for (const [el, val] of nextPlayerSurfaces) {
    if (val === 'player-seekbar') ensureSeekbarWave(el);
  }
  root
    .querySelectorAll('[' + BTN_GROUP + '="v-first"], [' + BTN_GROUP + '="v-last"]')
    .forEach((el) => {
      if (isSkippedFeedEl(el)) return;
      if (el.closest('[' + SURFACE + '="feed-nav-group"]') && !nextNavBtns.has(el)) {
        delAttrIfSet(el, BTN_GROUP);
      }
    });
  for (const [el, val] of nextNavBtns) {
    setAttrIfDiff(el, BTN_GROUP, val);
  }

  const strictSvgs = new Set();
  for (const bar of globalBars) {
    if (isSkippedFeedEl(bar)) continue;
    for (const svg of bar.querySelectorAll('svg')) strictSvgs.add(svg);
  }
  for (const bar of root.querySelectorAll(
    '[class*="DivVideoControlBottom"], [class*="DivPlayerControls"], [class*="DivBottomControls"], [class*="DivMediaControl"], [class*="DivControlBottom"]',
  )) {
    if (isOctoEl(bar) || isSkippedFeedEl(bar) || bar.querySelector('video')) continue;
    for (const svg of bar.querySelectorAll('svg')) strictSvgs.add(svg);
  }
  for (const [el, val] of nextPlayerSurfaces) {
    if (val === 'player-more' || val === 'player-controls') {
      for (const svg of el.querySelectorAll('svg')) strictSvgs.add(svg);
    }
  }
  return strictSvgs;
};
