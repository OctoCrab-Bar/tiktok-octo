'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ctx, pushState } = require('../../app-context');
const player = require('../../player');
const { ACTIVE_VIDEO_FN_SRC } = require('../../media');
const downloads = require('../../downloads');
const library = require('../../library');
const creatorNotes = require('../../creator-notes');
const history = require('../../history');
const screenshot = require('../../screenshot');
const downloadsBridge = require('../downloads-bridge');
const {
  UNHANDLED,
  resolveTargetWebContents,
  hasPermission,
  rateLimitError,
  hostForbidden,
  permissionDenied,
  pageContents,
} = require('./context');
const { getNetworkSession, hostAllowed } = require('./network');
const { onPlaybackChange } = require('./lifecycle');

async function handleMediaApi(entry, method, payload) {
  switch (method) {
    case 'playback.status': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const info = await player.status();
      const wc = await pageContents(entry);
      return {
        ok: true,
        result: {
          playing: Boolean(ctx.playing),
          muted: Boolean(wc && wc.isAudioMuted()),
          time: Number(info?.time) || 0,
          duration: Number(info?.duration) || 0,
          volume: Number(ctx.player?.volume ?? 1),
          speed: Number(ctx.player?.speed ?? 1),
          loop: Boolean(ctx.player?.loop),
          equalizer: ctx.player?.equalizer || 'off',
          mono: Boolean(ctx.player?.mono),
          normalize: Boolean(ctx.player?.normalize),
          fit: ctx.player?.fit || 'auto',
          picture: {
            brightness: Number(ctx.player?.brightness ?? 100),
            contrast: Number(ctx.player?.contrast ?? 100),
            warmth: Number(ctx.player?.warmth ?? 0),
            sharpness: Number(ctx.player?.sharpness ?? 0),
          },
          abLoop: { ...(ctx.abLoop || { a: null, b: null, enabled: false }) },
          pip: Boolean(ctx.pipActive),
        },
      };
    }

    case 'playback.playPause': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const rl = rateLimitError(entry, 'systemCalls', 300, 60_000, 'Слишком много вызовов API');
      if (rl) return rl;
      require('../../commands').handleCommand('togglePlayback');
      return { ok: true };
    }

    case 'playback.play':
    case 'playback.pause': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const rl = rateLimitError(entry, 'systemCalls', 300, 60_000, 'Слишком много вызовов API');
      if (rl) return rl;
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const wantPlay = method === 'playback.play';
      await wc
        .executeJavaScript(
          `(() => {
            const pick = (${ACTIVE_VIDEO_FN_SRC});
            const v = pick([...document.querySelectorAll('video')], true);
            if (!v) return false;
            if (${wantPlay}) { v.play().catch(() => {}); } else { v.pause(); }
            return true;
          })()`,
          false,
        )
        .catch(() => {});
      return { ok: true };
    }

    case 'playback.setMuted': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      const next = Boolean(payload?.muted);
      wc.setAudioMuted(next);
      require('../../document-pip').setMuted(next);
      pushState();
      onPlaybackChange();
      return { ok: true, result: { muted: next } };
    }

    case 'playback.toggleMute': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      require('../../commands').handleCommand('mute');
      const wc = await pageContents(entry);
      return { ok: true, result: { muted: Boolean(wc && wc.isAudioMuted()) } };
    }

    case 'playback.seek': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const rl = rateLimitError(entry, 'systemCalls', 300, 60_000, 'Слишком много вызовов API');
      if (rl) return rl;
      const seconds = Number(payload?.seconds);
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 24 * 3600) {
        return hostForbidden('Некорректная позиция');
      }
      player.seekTo(seconds);
      return { ok: true, result: { seconds } };
    }

    case 'playback.volume': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const value = Number(payload?.value);
      if (!Number.isFinite(value) || value < 0 || value > player.MAX_VOLUME) {
        return hostForbidden(`Громкость должна быть от 0 до ${player.MAX_VOLUME}`);
      }
      player.setVolume(value);
      return { ok: true, result: { volume: value } };
    }

    case 'playback.speed': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const value = Number(payload?.value);
      if (!Number.isFinite(value) || value < 0.5 || value > 3) {
        return hostForbidden('Скорость должна быть от 0.5 до 3');
      }
      player.setSpeed(value);
      return { ok: true, result: { speed: value } };
    }

    case 'playback.setLoop': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const want = Boolean(payload?.enabled);
      if (Boolean(ctx.player?.loop) !== want) {
        player.toggle('loop');
      }
      return { ok: true, result: { loop: Boolean(ctx.player?.loop) } };
    }

    case 'playback.setEqualizer': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const mode = String(payload?.mode || 'off');
      if (!player.EQUALIZERS.includes(mode)) {
        return hostForbidden('Режим эквалайзера: off, speech или music');
      }
      player.setEqualizer(mode);
      return { ok: true, result: { equalizer: mode } };
    }

    case 'playback.setFit': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const mode = String(payload?.fit || 'auto');
      if (!['auto', 'contain', 'cover'].includes(mode)) {
        return hostForbidden('Режим кадра: auto, contain или cover');
      }
      player.setFit(mode);
      return { ok: true, result: { fit: mode } };
    }

    case 'playback.setPicture': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      player.setPicture(payload || {});
      return {
        ok: true,
        result: {
          brightness: Number(ctx.player?.brightness ?? 100),
          contrast: Number(ctx.player?.contrast ?? 100),
          warmth: Number(ctx.player?.warmth ?? 0),
          sharpness: Number(ctx.player?.sharpness ?? 0),
        },
      };
    }

    case 'playback.resetPicture': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      player.resetPicture();
      return { ok: true };
    }

    case 'playback.setAbLoop': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const which = payload?.point === 'b' ? 'b' : 'a';
      const ok = await player.setAbPoint(which);
      return { ok: true, result: { ok, abLoop: { ...(ctx.abLoop || {}) } } };
    }

    case 'playback.clearAbLoop': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      player.clearAbLoop();
      return { ok: true };
    }

    case 'playback.stepFrame': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      player.stepFrame(Number(payload?.direction) < 0 ? -1 : 1);
      return { ok: true };
    }

    case 'playback.togglePip': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      require('../../commands').handleCommand('pip');
      return { ok: true, result: { pip: Boolean(ctx.pipActive) } };
    }

    case 'playback.setNormalize': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const want = Boolean(payload?.enabled);
      if (Boolean(ctx.player?.normalize) !== want) {
        player.toggle('normalize');
      }
      return { ok: true, result: { normalize: Boolean(ctx.player?.normalize) } };
    }

    case 'playback.setMono': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const want = Boolean(payload?.enabled);
      if (Boolean(ctx.player?.mono) !== want) {
        player.toggle('mono');
      }
      return { ok: true, result: { mono: Boolean(ctx.player?.mono) } };
    }

    case 'playback.setMarkers': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      const rawList = Array.isArray(payload?.markers) ? payload.markers.slice(0, 64) : [];
      const activeWc = resolveTargetWebContents('active');
      const fallbackUrl =
        typeof activeWc?.getURL === 'function' ? String(activeWc.getURL() || '') : '';
      const next = [];
      for (let i = 0; i < rawList.length; i += 1) {
        const m = rawList[i];
        if (!m || typeof m !== 'object') continue;
        const rawTime =
          m.time === undefined || m.time === null || m.time === '' ? NaN : Number(m.time);
        if (!Number.isFinite(rawTime) || rawTime < 0) continue;
        const time = Math.min(86400 * 7, Math.round(rawTime));
        const rawEnd =
          m.endTime === undefined || m.endTime === null || m.endTime === ''
            ? NaN
            : Number(m.endTime);
        const endTime =
          Number.isFinite(rawEnd) && rawEnd > time
            ? Math.min(86400 * 7, Math.round(rawEnd))
            : undefined;
        const colorRaw = typeof m.color === 'string' ? m.color.trim() : '';
        const color = /^#[0-9a-f]{3,8}$/i.test(colorRaw) ? colorRaw : '';
        const url =
          typeof m.url === 'string' && m.url.trim()
            ? m.url.trim().slice(0, 1000)
            : m.videoId
              ? ''
              : fallbackUrl;
        const videoId =
          typeof m.videoId === 'string' && m.videoId.trim() ? m.videoId.trim().slice(0, 48) : '';
        next.push({
          id: typeof m.id === 'string' && m.id.trim() ? m.id.trim().slice(0, 48) : `pm-${i}`,
          pluginId: entry.id,
          pluginName: entry.manifest.name,
          time,
          ...(endTime ? { endTime } : {}),
          label: typeof m.label === 'string' ? m.label.trim().slice(0, 120) : '',
          color,
          videoId,
          url,
        });
      }
      entry.seekMarkers = next;
      try {
        require('../../library').syncSeekMarkers?.();
      } catch {
        /* library ещё не инициализирована */
      }
      return { ok: true, result: { count: next.length } };
    }

    case 'playback.clearMarkers': {
      if (!hasPermission(entry, 'playback')) {
        return permissionDenied('playback');
      }
      entry.seekMarkers = [];
      try {
        require('../../library').syncSeekMarkers?.();
      } catch {
        /* ignore */
      }
      return { ok: true };
    }

    case 'feed.next':
    case 'feed.prev': {
      if (!hasPermission(entry, 'feed')) {
        return permissionDenied('feed');
      }
      const rl = rateLimitError(entry, 'systemCalls', 300, 60_000, 'Слишком много вызовов API');
      if (rl) return rl;
      require('../../commands').handleCommand(method === 'feed.next' ? 'feedNext' : 'feedPrev');
      return { ok: true };
    }

    case 'downloads.add':
    case 'downloads.download': {
      const rl = rateLimitError(
        entry,
        'downloadCalls',
        300,
        60_000,
        'Слишком много загрузок из плагина',
      );
      if (rl) return rl;
      return downloadsBridge.startDownload(entry, payload, {
        defaultWait: method === 'downloads.download',
        hasPermissionFn: hasPermission,
        hostAllowedFn: hostAllowed,
        getNetworkSession,
      });
    }

    case 'downloads.save': {
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      const rl = rateLimitError(
        entry,
        'downloadCalls',
        300,
        60_000,
        'Слишком много сохранений файлов',
      );
      if (rl) return rl;
      return downloadsBridge.saveData(entry, payload);
    }

    case 'downloads.pickDirectory':
      return downloadsBridge.pickDirectory(entry, payload, { hasPermissionFn: hasPermission });

    case 'downloads.exists':
      return downloadsBridge.exists(entry, payload, { hasPermissionFn: hasPermission });

    case 'downloads.clearFinished':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      downloads.clearFinished();
      return { ok: true };

    case 'downloads.list':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      return { ok: true, result: downloads.list() };

    case 'downloads.get':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      return { ok: true, result: downloads.get(String(payload?.id || '')) };

    case 'downloads.wait':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      return downloadsBridge.waitDownload(payload?.id, payload?.timeoutMs);

    case 'downloads.pause':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      downloads.pause(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.resume':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      downloads.resume(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.cancel':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      downloads.cancel(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.showInFolder':
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      downloads.showInFolder(String(payload?.id || ''));
      return { ok: true };

    case 'downloads.extractAudio': {
      if (!hasPermission(entry, 'downloads')) {
        return permissionDenied('downloads');
      }
      const id = String(payload?.id || '');
      if (!downloads.get(id)) return hostForbidden('Загрузка не найдена');
      downloads.extractAudio(id);
      return { ok: true };
    }

    case 'library.list':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      return { ok: true, result: library.snapshot() };

    case 'library.addCurrent': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const item = await library.addCurrent({ queue: payload?.queue === true });
      if (item && typeof payload?.note === 'string' && payload.note.trim()) {
        library.setNote(item.id, payload.note);
        item.note = payload.note.slice(0, 500);
      }
      if (item && (Array.isArray(payload?.tags) || typeof payload?.tags === 'string')) {
        library.setTags(item.id, payload.tags);
        const fresh = library.getItem(item.id);
        if (fresh) item.tags = fresh.tags;
      }
      return { ok: true, result: item || null };
    }

    case 'library.add': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const item = library.addItem({
        url: payload?.url,
        author: payload?.author,
        title: payload?.title,
        time: payload?.time,
        note: payload?.note,
        tags: payload?.tags,
        queue: payload?.queue === true,
        silent: payload?.silent === true,
      });
      if (!item) return hostForbidden('Нужна корректная ссылка TikTok');
      return { ok: true, result: item };
    }

    case 'library.remove':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      library.remove(String(payload?.id || ''));
      return { ok: true };

    case 'library.setNote':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      library.setNote(String(payload?.id || ''), String(payload?.note || ''));
      return { ok: true };

    case 'library.setTags': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const id = String(payload?.id || '');
      const ok = library.setTags(id, payload?.tags);
      if (!ok) return hostForbidden('Закладка не найдена');
      const updated = library.getItem(id);
      return { ok: true, result: Array.isArray(updated?.tags) ? [...updated.tags] : [] };
    }

    case 'library.openOffline': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const item = library.getItem(String(payload?.id || ''));
      if (!item || !item.localPath || !fs.existsSync(item.localPath)) {
        return { ok: true, result: false };
      }
      const win = require('../../offline-player').openBookmark(item);
      return { ok: true, result: Boolean(win) };
    }

    case 'library.toggleQueue':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      library.toggleQueue(String(payload?.id || ''));
      return { ok: true };

    case 'library.clearQueue':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      library.clearQueue();
      return { ok: true };

    case 'library.open':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      return { ok: true, result: Boolean(library.openItem(String(payload?.id || ''))) };

    case 'notes.list':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      return {
        ok: true,
        result: (ctx.creatorNotes || []).map((item) => ({ ...item, tags: [...item.tags] })),
      };

    case 'notes.get': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const author = creatorNotes.normalizeAuthor(payload?.author);
      if (!author) return { ok: true, result: null };
      const found = (ctx.creatorNotes || []).find((item) => item.author === author) || null;
      return { ok: true, result: found ? { ...found, tags: [...found.tags] } : null };
    }

    case 'notes.set': {
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      const ok = creatorNotes.set(payload?.author, {
        note: payload?.note,
        tags: payload?.tags,
      });
      if (!ok) return hostForbidden('Некорректный автор (например, @username)');
      const author = creatorNotes.normalizeAuthor(payload?.author);
      const saved = (ctx.creatorNotes || []).find((item) => item.author === author) || null;
      return { ok: true, result: saved };
    }

    case 'notes.remove':
      if (!hasPermission(entry, 'library')) return permissionDenied('library');
      return { ok: true, result: Boolean(creatorNotes.remove(payload?.author)) };

    case 'history.list': {
      if (!hasPermission(entry, 'history')) return permissionDenied('history');
      let list = Array.isArray(ctx.history) ? ctx.history : [];
      const query = typeof payload?.query === 'string' ? payload.query.trim().toLowerCase() : '';
      const author = typeof payload?.author === 'string' ? payload.author.trim().toLowerCase() : '';
      if (author) {
        list = list.filter((item) =>
          String(item.author || '')
            .toLowerCase()
            .includes(author),
        );
      }
      if (query) {
        list = list.filter(
          (item) =>
            String(item.title || '')
              .toLowerCase()
              .includes(query) ||
            String(item.author || '')
              .toLowerCase()
              .includes(query) ||
            String(item.url || '')
              .toLowerCase()
              .includes(query),
        );
      }
      const limit = Math.min(300, Math.max(1, Number(payload?.limit) || 100));
      return { ok: true, result: list.slice(0, limit).map((item) => ({ ...item })) };
    }

    case 'history.remove':
      if (!hasPermission(entry, 'history')) return permissionDenied('history');
      return { ok: true, result: Boolean(history.remove(String(payload?.id || ''))) };

    case 'history.clear':
      if (!hasPermission(entry, 'history')) return permissionDenied('history');
      history.clear();
      return { ok: true };

    case 'history.open':
      if (!hasPermission(entry, 'history')) return permissionDenied('history');
      return { ok: true, result: Boolean(history.open(String(payload?.id || ''))) };

    case 'stats.get': {
      if (!hasPermission(entry, 'history')) return permissionDenied('history');
      const s = ctx.stats || {};
      return {
        ok: true,
        result: {
          today: { ...(s.today || { minutes: 0, seconds: 0, videos: 0 }) },
          week: { ...(s.week || { minutes: 0, videos: 0 }) },
          topAuthors: Array.isArray(s.topAuthors) ? s.topAuthors.map((item) => ({ ...item })) : [],
        },
      };
    }

    case 'capture.frame': {
      if (!hasPermission(entry, 'capture')) return permissionDenied('capture');
      const rl = rateLimitError(entry, 'captureCalls', 120, 60_000, 'Слишком много снимков кадра');
      if (rl) return rl;
      const wc = await pageContents(entry, payload?.target);
      if (!wc) return hostForbidden('Страница ещё не готова');
      let rect;
      if (payload?.rect && typeof payload.rect === 'object') {
        const rx = Number(payload.rect.x);
        const ry = Number(payload.rect.y);
        const rw = Number(payload.rect.width);
        const rh = Number(payload.rect.height);
        if (Number.isFinite(rw) && Number.isFinite(rh) && rw > 0 && rh > 0) {
          const x = Number.isFinite(rx) ? Math.min(16384, Math.max(0, Math.round(rx))) : 0;
          const y = Number.isFinite(ry) ? Math.min(16384, Math.max(0, Math.round(ry))) : 0;
          const width = Math.min(8192, Math.max(1, Math.round(rw)));
          const height = Math.min(8192, Math.max(1, Math.round(rh)));
          rect = { x, y, width, height };
        }
      }
      const image = rect ? await wc.capturePage(rect) : await wc.capturePage();
      if (!image || image.isEmpty()) {
        return hostForbidden('Не удалось захватить кадр');
      }
      const format = payload?.format === 'jpeg' ? 'jpeg' : 'png';
      const quality = Math.min(100, Math.max(10, Math.round(Number(payload?.quality) || 90)));
      const buf = format === 'jpeg' ? image.toJPEG(quality) : image.toPNG();
      const mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const size = image.getSize();
      const encoding = ['dataUrl', 'base64', 'bytes'].includes(payload?.encoding)
        ? payload.encoding
        : 'dataUrl';

      const out = {
        width: size.width,
        height: size.height,
        format,
        mimeType,
      };
      if (encoding === 'bytes') out.bytes = new Uint8Array(buf);
      else if (encoding === 'base64') out.base64 = buf.toString('base64');
      else out.dataUrl = `data:${mimeType};base64,${buf.toString('base64')}`;

      if (payload?.save === true) {
        const dir = screenshot.outputDir();
        fs.mkdirSync(dir, { recursive: true });
        const ext = format === 'jpeg' ? 'jpg' : 'png';
        const filePath = downloads.uniquePath(
          path.join(dir, `plugin-frame-${screenshot.timestamp()}.${ext}`),
        );
        fs.writeFileSync(filePath, buf);
        out.savedPath = filePath;
      }
      return { ok: true, result: out };
    }
    default:
      return UNHANDLED;
  }
}

module.exports = { handleMediaApi };
