/**
 * Мок window.octo для unit-тестов плагина без Electron.
 *
 * В браузере: `const { octo } = createOctoMock({ settings })`.
 * В Node: `const { createOctoMock } = require('./octo-mock.js')`.
 *
 * Мок повторяет форму настоящего API, но всё хранит в памяти и не трогает
 * страницу. Сетевых запросов нет: `net.fetch` и `session.fetch` по умолчанию
 * бросают ошибку, если не переданы в config.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.createOctoMock = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildMock() {
  'use strict';

  function byteLengthUtf8(text) {
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(text).length;
    }
    if (typeof Buffer === 'function') {
      return Buffer.byteLength(text, 'utf8');
    }
    return String(text).length;
  }

  function createOctoMock(options) {
    const config = options && typeof options === 'object' ? options : {};
    const settings = { ...(config.settings || {}) };
    const storage = new Map(Object.entries(config.storage || {}));
    const files = new Map();
    const fileDirs = new Set();
    const secrets = new Map(Object.entries(config.secrets || {}));
    const assets = new Map(Object.entries(config.assets || {}));
    const commands = new Map();
    const panelRows = new Map();
    const contextItems = new Map();
    const shortcuts = new Map();
    const toolbarButtons = new Map();
    const windows = new Map();
    let atmosphere = null;
    const notifications = [];
    const systemNotifications = [];
    let discordState = {
      connected: false,
      connecting: false,
      clientId: '',
      pipe: '',
      user: config.discordUser || null,
      lastError: '',
      lastUpdatedAt: 0,
      activity: null,
    };
    const discordHistory = [];
    const logs = [];
    const css = [];
    const namedCss = new Map();
    const watchers = new Map();
    const overlays = new Map();
    const downloads = [];
    const resources = Array.isArray(config.resources) ? [...config.resources] : [];
    const libraryItems = Array.isArray(config.library?.items) ? [...config.library.items] : [];
    const libraryQueue = Array.isArray(config.library?.queue) ? [...config.library.queue] : [];
    const notes = new Map(Object.entries(config.notes || {}));
    const historyItems = Array.isArray(config.history) ? [...config.history] : [];
    const theme = {
      mode: config.theme?.mode || 'dark',
      dark: config.theme?.dark !== false,
      amoled: Boolean(config.theme?.amoled),
      palette: config.theme?.palette || 'octo-lavender',
      tokens: config.theme?.tokens || {},
    };
    const playback = {
      time: Number(config.time) || 0,
      duration: Number(config.duration) || 0,
      volume: Number(config.volume ?? 1),
      speed: Number(config.speed ?? 1),
      playing: config.playing !== false,
      muted: Boolean(config.muted),
      loop: Boolean(config.loop),
      equalizer: config.equalizer || 'off',
      mono: Boolean(config.mono),
      normalize: Boolean(config.normalize),
      fit: config.fit || 'auto',
      picture: { brightness: 100, contrast: 100, warmth: 0, sharpness: 0 },
      abLoop: { a: null, b: null, enabled: false },
      pip: Boolean(config.pip),
      pauses: 0,
      seeks: 0,
      feed: 0,
    };
    const tabsState = {
      activeId: config.activeTabId || 'feed',
      feedFrozen: false,
      feedUrl: 'https://www.tiktok.com/',
      feedTitle: 'Лента',
      items: Array.isArray(config.tabs) ? [...config.tabs] : [],
    };
    const alarms = new Map();
    const aiTools = new Map();
    const statusWidgets = new Map();
    const omniboxProviders = new Map();
    const services = new Map();
    const busHandlers = new Map();
    const chatSlashCommands = new Map();
    const localServers = new Map();
    let i18nState = {
      locale: config.locale || 'ru',
      dir: config.dir === 'rtl' ? 'rtl' : 'ltr',
      messages: { ...(config.messages || {}) },
    };
    let chatStatus = {
      open: Boolean(config.chatStatus?.open),
      dock: config.chatStatus?.dock || 'right',
      unread: Number(config.chatStatus?.unread || 0),
      repliesCount: Array.isArray(config.replies) ? config.replies.length : 0,
    };
    let streaksSnapshot = config.streaks || { count: 0, atRiskCount: 0, items: [] };
    let sidebarState = { open: false, width: 360, side: 'right', title: '', file: '' };
    let popoverState = { open: false, width: 320, height: 380, title: '', file: '' };
    let seekMarkers = [];
    let clipboardText = '';
    let clipboardImage = null;
    const handlers = {
      activate: [],
      deactivate: [],
      pageReady: [],
      pageNavigate: [],
      settings: [],
      settingAction: [],
      theme: [],
      playback: [],
      pageMessage: [],
      videoChange: [],
      resource: [],
      downloadChange: [],
      windowMessage: [],
      windowClose: [],
      permissionChange: [],
      appState: [],
      tabs: [],
      alarm: [],
      deepLink: [],
      i18nChange: [],
      chatStatus: [],
      streaksChange: [],
    };
    const pageRpc = new Map();
    const windowRpc = new Map();
    const permissions = new Set(config.permissions || []);

    const register = (list, callback) => {
      if (typeof callback !== 'function') throw new Error('Нужна функция');
      list.push(callback);
      return () => {
        const index = list.indexOf(callback);
        if (index !== -1) list.splice(index, 1);
      };
    };

    const pluginId = config.id || 'app.octo.test';

    const octo = {
      apiVersion: 1,
      plugin: Object.freeze({
        id: pluginId,
        name: config.name || 'Test plugin',
        version: config.version || '1.0.0',
        author:
          config.author && typeof config.author === 'object'
            ? config.author
            : { name: String(config.author || 'test'), url: '' },
        permissions: Object.freeze([...(config.permissions || [])]),
      }),
      app: Object.freeze({
        version: config.appVersion || '0.0.0',
        electron: '0.0.0',
        platform: 'linux',
        channel: config.channel === 'dev' ? 'dev' : 'stable',
        updateChannel: config.updateChannel === 'dev' ? 'dev' : 'stable',
        getState: async () => ({
          version: config.appVersion || '0.0.0',
          electron: '0.0.0',
          platform: 'linux',
          channel: config.channel === 'dev' ? 'dev' : 'stable',
          updateChannel: config.updateChannel === 'dev' ? 'dev' : 'stable',
          locale: config.locale || 'ru',
          dir: config.dir || 'ltr',
          focused: true,
          fullscreen: false,
          pip: playback.pip,
          chatOpen: false,
          playing: playback.playing,
          profile: 'default',
          pageUrl: 'https://www.tiktok.com/',
          activeTabId: tabsState.activeId,
          tabsCount: tabsState.items.length,
          lowSpecMode: Boolean(config.lowSpecMode),
        }),
        onStateChange: (callback) => register(handlers.appState, callback),
        deepLinkUrl: (subPath = '', query = null) => {
          const clean = String(subPath || '').replace(/^\/+/, '');
          let qs = '';
          if (query && typeof query === 'object') {
            const params = new URLSearchParams();
            for (const [k, v] of Object.entries(query)) {
              if (v !== undefined && v !== null) params.set(String(k), String(v));
            }
            const raw = params.toString();
            if (raw) qs = `?${raw}`;
          }
          return `tiktok-octo://plugin/${encodeURIComponent(pluginId)}${clean ? `/${clean}` : ''}${qs}`;
        },
      }),

      onActivate: (callback) => register(handlers.activate, callback),
      onDeactivate: (callback) => register(handlers.deactivate, callback),
      onPageReady: (callback) => register(handlers.pageReady, callback),
      onPageNavigate: (callback) => register(handlers.pageNavigate, callback),
      onSettingsChange: (callback) => register(handlers.settings, callback),
      onSettingAction: (callback) => register(handlers.settingAction, callback),
      onThemeChange: (callback) => register(handlers.theme, callback),
      onDeepLink: (callback) => register(handlers.deepLink, callback),

      settings: {
        get: () => ({ ...settings }),
        set: async (key, value) => {
          settings[String(key)] = value;
          for (const cb of handlers.settings) await cb({ ...settings });
          return value;
        },
      },

      theme: {
        get: async () => ({ ...theme }),
      },

      storage: {
        get: async (key) => (storage.has(String(key)) ? storage.get(String(key)) : null),
        set: async (key, value) => {
          storage.set(String(key), value);
          return true;
        },
        remove: async (key) => {
          storage.delete(String(key));
          return true;
        },
        clear: async () => {
          storage.clear();
          return true;
        },
        keys: async () => [...storage.keys()],
        usage: async () => ({
          bytes: byteLengthUtf8(JSON.stringify(Object.fromEntries(storage))),
          limit: 32 * 1024 * 1024,
        }),
        getAll: async () => Object.fromEntries(storage),
        setMany: async (entries) => {
          for (const [k, v] of Object.entries(entries || {})) storage.set(String(k), v);
          return true;
        },
      },

      files: (() => {
        const nodeZlib = (() => {
          try {
            return typeof require === 'function' ? require('node:zlib') : null;
          } catch {
            return null;
          }
        })();
        const normPath = (raw, allowEmpty = false) => {
          if (raw === undefined || raw === null) {
            if (allowEmpty) return '';
            throw new Error('Укажите путь к файлу');
          }
          const clean = String(raw).trim().replace(/\/+$/, '');
          if (!clean) {
            if (allowEmpty) return '';
            throw new Error('Укажите непустой путь');
          }
          if (clean.includes('\\') || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean)) {
            throw new Error('Недопустимый путь');
          }
          const segs = clean.split('/');
          if (segs.some((s) => !s || s === '.' || s === '..')) {
            throw new Error('Переход выше папки плагина запрещён');
          }
          return segs.join('/');
        };
        const toBytes = (data, encoding = 'utf8') => {
          if (data instanceof Uint8Array) return new Uint8Array(data);
          if (data instanceof ArrayBuffer) return new Uint8Array(data);
          if (typeof data === 'string') {
            if (encoding === 'base64' && typeof Buffer === 'function') {
              return new Uint8Array(Buffer.from(data, 'base64'));
            }
            return new TextEncoder().encode(data);
          }
          throw new Error('Неподдерживаемый формат данных');
        };
        const fromBytes = (bytes, encoding = 'utf8') => {
          if (encoding === 'bytes') return new Uint8Array(bytes);
          if (encoding === 'base64' && typeof Buffer === 'function') {
            return Buffer.from(bytes).toString('base64');
          }
          return new TextDecoder().decode(bytes);
        };
        const pack = (bytes, gzip) => {
          if (gzip === true && nodeZlib) return new Uint8Array(nodeZlib.gzipSync(bytes));
          return bytes;
        };
        const unpack = (bytes, gzip) => {
          const isGz = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
          if ((gzip === true || (gzip === 'auto' && isGz)) && nodeZlib) {
            return new Uint8Array(nodeZlib.gunzipSync(bytes));
          }
          return bytes;
        };
        const ensureParents = (rel) => {
          const segs = rel.split('/');
          for (let i = 1; i < segs.length; i += 1) {
            fileDirs.add(segs.slice(0, i).join('/'));
          }
        };
        const dotGet = (obj, dot) => {
          let cur = obj;
          for (const part of String(dot).split('.')) {
            if (!cur || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return undefined;
            cur = cur[part];
          }
          return cur;
        };
        const runJsonlFilter = (rel, opts = {}) => {
          const entry = files.get(rel);
          if (!entry) return { items: [], totalLines: 0 };
          const lines = new TextDecoder().decode(entry.data).split('\n');
          const match = opts.match && typeof opts.match === 'object' ? opts.match : null;
          const search = typeof opts.search === 'string' ? opts.search.trim().toLowerCase() : '';
          const searchFields = Array.isArray(opts.searchFields) ? opts.searchFields : null;
          const sinceMs =
            opts.since !== undefined && opts.since !== null ? Number(opts.since) : null;
          const untilMs =
            opts.until !== undefined && opts.until !== null ? Number(opts.until) : null;
          const timeField = opts.timeField || '';
          const items = [];
          let totalLines = 0;
          for (const raw of lines) {
            const trimmed = raw.trim();
            if (!trimmed) continue;
            let parsed;
            try {
              parsed = JSON.parse(trimmed);
            } catch {
              continue;
            }
            totalLines += 1;
            if (match && Object.entries(match).some(([k, v]) => dotGet(parsed, k) !== v)) continue;
            if (sinceMs !== null || untilMs !== null) {
              const t = Number(
                timeField ? dotGet(parsed, timeField) : (parsed?.ts ?? parsed?.timestamp),
              );
              if (!Number.isFinite(t)) continue;
              if (sinceMs !== null && t < sinceMs) continue;
              if (untilMs !== null && t > untilMs) continue;
            }
            if (search) {
              const hit = searchFields
                ? searchFields.some((f) =>
                    String(dotGet(parsed, f) ?? '')
                      .toLowerCase()
                      .includes(search),
                  )
                : trimmed.toLowerCase().includes(search);
              if (!hit) continue;
            }
            items.push(parsed);
          }
          return { items, totalLines };
        };

        return {
          readText: async (filePath, opts = {}) => {
            const rel = normPath(filePath);
            const entry = files.get(rel);
            if (!entry) {
              if (opts.fallback !== undefined) return opts.fallback;
              throw new Error('Файл не найден');
            }
            return fromBytes(unpack(entry.data, opts.gzip), 'utf8');
          },
          readJson: async (filePath, opts = {}) => {
            const rel = normPath(filePath);
            const entry = files.get(rel);
            if (!entry) {
              if (opts.fallback !== undefined) return opts.fallback;
              throw new Error('Файл не найден');
            }
            return JSON.parse(fromBytes(unpack(entry.data, opts.gzip), 'utf8'));
          },
          readBytes: async (filePath, opts = {}) => {
            const rel = normPath(filePath);
            const entry = files.get(rel);
            if (!entry) throw new Error('Файл не найден');
            return new Uint8Array(unpack(entry.data, opts.gzip));
          },
          readRange: async (filePath, opts = {}) => {
            const rel = normPath(filePath);
            const entry = files.get(rel);
            if (!entry) throw new Error('Файл не найден');
            const offset = Math.max(0, Math.floor(Number(opts.offset) || 0));
            const len =
              opts.length === undefined ? 65536 : Math.max(0, Math.floor(Number(opts.length) || 0));
            const slice = entry.data.slice(offset, offset + len);
            return {
              data: fromBytes(slice, opts.encoding || 'bytes'),
              bytesRead: slice.length,
              offset,
              totalSize: entry.data.length,
              eof: offset + slice.length >= entry.data.length,
            };
          },
          writeText: async (filePath, text, opts = {}) => {
            const rel = normPath(filePath);
            ensureParents(rel);
            const data = pack(toBytes(String(text), 'utf8'), opts.gzip);
            const now = Date.now();
            const prev = files.get(rel);
            files.set(rel, { data, mtimeMs: now, birthtimeMs: prev?.birthtimeMs || now });
            return { size: data.length };
          },
          writeJson: async (filePath, value, opts = {}) => {
            const rel = normPath(filePath);
            ensureParents(rel);
            const json = JSON.stringify(
              value === undefined ? null : value,
              null,
              opts.pretty ? 2 : 0,
            );
            const data = pack(toBytes(json, 'utf8'), opts.gzip);
            const now = Date.now();
            const prev = files.get(rel);
            files.set(rel, { data, mtimeMs: now, birthtimeMs: prev?.birthtimeMs || now });
            return { size: data.length };
          },
          writeBytes: async (filePath, raw, opts = {}) => {
            const rel = normPath(filePath);
            ensureParents(rel);
            const data = pack(toBytes(raw, opts.encoding), opts.gzip);
            const now = Date.now();
            const prev = files.get(rel);
            files.set(rel, { data, mtimeMs: now, birthtimeMs: prev?.birthtimeMs || now });
            return { size: data.length };
          },
          append: async (filePath, text) => {
            const rel = normPath(filePath);
            ensureParents(rel);
            const add = toBytes(String(text), 'utf8');
            const prev = files.get(rel);
            const next = prev ? new Uint8Array(prev.data.length + add.length) : add;
            if (prev) {
              next.set(prev.data, 0);
              next.set(add, prev.data.length);
            }
            const now = Date.now();
            files.set(rel, { data: next, mtimeMs: now, birthtimeMs: prev?.birthtimeMs || now });
            return { size: next.length };
          },
          exists: async (filePath) => {
            const rel = normPath(filePath);
            return files.has(rel) || fileDirs.has(rel);
          },
          stat: async (filePath) => {
            const rel = normPath(filePath);
            const entry = files.get(rel);
            if (entry) {
              return {
                exists: true,
                isFile: true,
                isDir: false,
                size: entry.data.length,
                mtimeMs: entry.mtimeMs,
                birthtimeMs: entry.birthtimeMs,
              };
            }
            if (fileDirs.has(rel)) {
              const now = Date.now();
              return {
                exists: true,
                isFile: false,
                isDir: true,
                size: 0,
                mtimeMs: now,
                birthtimeMs: now,
              };
            }
            return null;
          },
          list: async (dir = '', opts = {}) => {
            const base = normPath(dir, true);
            const recursive = opts.recursive === true;
            const out = [];
            for (const [p, entry] of files) {
              if (base && !p.startsWith(`${base}/`)) continue;
              const sub = base ? p.slice(base.length + 1) : p;
              if (!recursive && sub.includes('/')) continue;
              if (opts.prefix && !p.startsWith(opts.prefix)) continue;
              if (opts.ext && !p.toLowerCase().endsWith(opts.ext.toLowerCase())) continue;
              const name = p.split('/').pop();
              out.push({
                path: p,
                name,
                isFile: true,
                isDir: false,
                size: entry.data.length,
                mtimeMs: entry.mtimeMs,
              });
            }
            for (const d of fileDirs) {
              if (base && !d.startsWith(`${base}/`)) continue;
              const sub = base ? d.slice(base.length + 1) : d;
              if (!recursive && sub.includes('/')) continue;
              if (opts.ext) continue;
              if (opts.prefix && !d.startsWith(opts.prefix)) continue;
              out.push({
                path: d,
                name: d.split('/').pop(),
                isFile: false,
                isDir: true,
                size: 0,
                mtimeMs: Date.now(),
              });
            }
            return out.sort((a, b) => a.path.localeCompare(b.path));
          },
          mkdir: async (dirPath) => {
            const rel = normPath(dirPath);
            ensureParents(rel);
            fileDirs.add(rel);
            return true;
          },
          move: async (from, to, opts = {}) => {
            const src = normPath(from);
            const dst = normPath(to);
            const entry = files.get(src);
            if (!entry) throw new Error('Файл не найден');
            if (!opts.overwrite && files.has(dst))
              throw new Error('Файл назначения уже существует');
            ensureParents(dst);
            files.delete(src);
            files.set(dst, entry);
            return true;
          },
          copy: async (from, to, opts = {}) => {
            const src = normPath(from);
            const dst = normPath(to);
            const entry = files.get(src);
            if (!entry) throw new Error('Файл не найден');
            if (!opts.overwrite && files.has(dst))
              throw new Error('Файл назначения уже существует');
            ensureParents(dst);
            const now = Date.now();
            files.set(dst, { data: new Uint8Array(entry.data), mtimeMs: now, birthtimeMs: now });
            return { size: entry.data.length };
          },
          remove: async (filePath) => {
            const rel = normPath(filePath);
            let removed = files.delete(rel);
            for (const key of [...files.keys()]) {
              if (key.startsWith(`${rel}/`)) {
                files.delete(key);
                removed = true;
              }
            }
            if (fileDirs.delete(rel)) removed = true;
            return removed;
          },
          clear: async () => {
            let freedBytes = 0;
            for (const entry of files.values()) freedBytes += entry.data.length;
            const removedFiles = files.size;
            files.clear();
            fileDirs.clear();
            return { removedFiles, freedBytes };
          },
          usage: async () => {
            let bytes = 0;
            for (const entry of files.values()) bytes += entry.data.length;
            return { bytes, limit: 512 * 1024 * 1024, files: files.size, filesLimit: 2000 };
          },
          pickOpen: async (opts = {}) =>
            typeof config.pickOpen === 'function' ? config.pickOpen(opts) : null,
          pickSave: async (opts = {}) => {
            if (typeof config.pickSave === 'function') return config.pickSave(opts);
            const buf = toBytes(opts.data || '', opts.encoding);
            return { saved: true, name: opts.suggestedName || 'export.json', size: buf.length };
          },
          reveal: async () => true,
          url: (filePath) => `octo-plugin://${pluginId}/__data/${normPath(filePath)}`,
          jsonl: {
            append: async (filePath, recordOrRecords) => {
              const rel = normPath(filePath);
              ensureParents(rel);
              const list = Array.isArray(recordOrRecords) ? recordOrRecords : [recordOrRecords];
              const chunk =
                list.map((r) => JSON.stringify(r)).join('\n') + (list.length ? '\n' : '');
              const add = toBytes(chunk, 'utf8');
              const prev = files.get(rel);
              const next = prev ? new Uint8Array(prev.data.length + add.length) : add;
              if (prev) {
                next.set(prev.data, 0);
                next.set(add, prev.data.length);
              }
              const now = Date.now();
              files.set(rel, { data: next, mtimeMs: now, birthtimeMs: prev?.birthtimeMs || now });
              return { appended: list.length, size: next.length };
            },
            query: async (filePath, opts = {}) => {
              const rel = normPath(filePath);
              const { items: matched, totalLines } = runJsonlFilter(rel, opts);
              const ordered = opts.reverse ? [...matched].reverse() : matched;
              const offset = Math.max(0, Math.floor(Number(opts.offset) || 0));
              const limit = Math.max(1, Math.floor(Number(opts.limit) || 100));
              const items = ordered.slice(offset, offset + limit);
              return {
                items,
                total: matched.length,
                totalLines,
                hasMore: offset + items.length < matched.length,
                nextOffset: offset + items.length,
              };
            },
            count: async (filePath, opts = {}) =>
              runJsonlFilter(normPath(filePath), opts).items.length,
            compact: async (filePath, opts = {}) => {
              const rel = normPath(filePath);
              const entry = files.get(rel);
              if (!entry)
                return { beforeLines: 0, afterLines: 0, beforeBytes: 0, afterBytes: 0, removed: 0 };
              const beforeBytes = entry.data.length;
              const lines = new TextDecoder()
                .decode(entry.data)
                .split('\n')
                .filter((l) => l.trim());
              const beforeLines = lines.length;
              let records = [];
              for (const raw of lines) {
                try {
                  records.push({ valid: true, raw, parsed: JSON.parse(raw) });
                } catch {
                  if (opts.dropInvalid === false) records.push({ valid: false, raw, parsed: null });
                }
              }
              if (opts.dedupeBy) {
                const seen = new Set();
                const rev = opts.dedupeKeep === 'first' ? records : [...records].reverse();
                const kept = [];
                for (const item of rev) {
                  const r = item.valid ? item.parsed : null;
                  const k = r && typeof r === 'object' ? dotGet(r, opts.dedupeBy) : undefined;
                  if (k !== undefined && k !== null) {
                    const sig = String(k);
                    if (seen.has(sig)) continue;
                    seen.add(sig);
                  }
                  kept.push(item);
                }
                records = opts.dedupeKeep === 'first' ? kept : kept.reverse();
              }
              if (opts.keepLast !== undefined && records.length > opts.keepLast) {
                records = records.slice(records.length - opts.keepLast);
              }
              const serialized = records.map((item) =>
                item.valid ? JSON.stringify(item.parsed) : item.raw,
              );
              let keptLines = serialized;
              if (opts.maxBytes !== undefined) {
                const maxBytes = Math.max(0, Math.floor(Number(opts.maxBytes) || 0));
                const chosen = [];
                let totalBytes = 0;
                for (let i = serialized.length - 1; i >= 0; i -= 1) {
                  const lineBytes = toBytes(`${serialized[i]}\n`, 'utf8').length;
                  if (totalBytes + lineBytes > maxBytes) break;
                  chosen.push(serialized[i]);
                  totalBytes += lineBytes;
                }
                keptLines = chosen.reverse();
              }
              const outText = keptLines.length ? `${keptLines.join('\n')}\n` : '';
              const nextData = toBytes(outText, 'utf8');
              const now = Date.now();
              files.set(rel, { data: nextData, mtimeMs: now, birthtimeMs: entry.birthtimeMs });
              return {
                beforeLines,
                afterLines: keptLines.length,
                beforeBytes,
                afterBytes: nextData.length,
                removed: Math.max(0, beforeLines - keptLines.length),
              };
            },
          },
        };
      })(),

      assets: {
        read: async (relPath, encoding = 'utf8') => {
          if (!assets.has(relPath)) throw new Error('Файл плагина не найден');
          const raw = assets.get(relPath);
          if (encoding === 'bytes') {
            return raw instanceof Uint8Array ? raw : new TextEncoder().encode(String(raw));
          }
          return String(raw);
        },
        list: async () => [...assets.keys()],
        url: (relPath) => `octo-plugin://${pluginId}/${String(relPath).replace(/^\/+/, '')}`,
      },

      commands: {
        add: async (spec) => {
          if (!spec || typeof spec.id !== 'string' || typeof spec.run !== 'function') {
            throw new Error('Команде нужны id и run');
          }
          commands.set(spec.id, spec);
          return true;
        },
        remove: async (id) => {
          commands.delete(String(id));
          return true;
        },
      },

      ui: {
        panelRow: async (spec) => {
          if (
            !spec ||
            typeof spec.id !== 'string' ||
            typeof spec.label !== 'string' ||
            typeof spec.run !== 'function'
          ) {
            throw new Error('Строке нужны id, label и run');
          }
          panelRows.set(spec.id, spec);
          return true;
        },
        updatePanelRow: async (id, patch) => {
          const existing = panelRows.get(String(id));
          if (!existing) throw new Error('Строка панели не найдена');
          panelRows.set(String(id), { ...existing, ...(patch || {}) });
          return true;
        },
        removePanelRow: async (id) => {
          panelRows.delete(String(id));
          return true;
        },
        confirm: async (spec) =>
          typeof config.confirm === 'function' ? Boolean(config.confirm(spec)) : true,
        prompt: async (spec) =>
          typeof config.prompt === 'function'
            ? config.prompt(spec)
            : spec && spec.defaultValue !== undefined
              ? String(spec.defaultValue)
              : null,
        pick: async (spec) => {
          if (typeof config.pick === 'function') return config.pick(spec);
          const first = spec && Array.isArray(spec.items) ? spec.items[0] : null;
          if (!first) return null;
          return typeof first === 'string' ? first : first.value;
        },
        overlay: {
          show: async (spec) => {
            const id = (spec && spec.id) || `ov-${overlays.size + 1}`;
            overlays.set(id, String(spec && spec.text ? spec.text : ''));
            return { id };
          },
          hide: async (id) => {
            overlays.delete(String(id));
            return true;
          },
        },
        window: {
          open: async (spec) => {
            const id = (spec && spec.id) || 'main';
            const reused = windows.has(id);
            windows.set(id, {
              id,
              title: spec?.title || '',
              file: spec?.file || '',
              x: Number.isFinite(Number(spec?.x)) ? Number(spec.x) : 100,
              y: Number.isFinite(Number(spec?.y)) ? Number(spec.y) : 100,
              width: Number(spec?.width) || 420,
              height: Number(spec?.height) || 560,
              alwaysOnTop: Boolean(spec?.alwaysOnTop),
              ignoreMouseEvents: Boolean(spec?.ignoreMouseEvents),
              transparent: Boolean(spec?.transparent),
              visible: true,
            });
            return { id, open: true, reused };
          },
          update: async (idOrPatch, maybePatch) => {
            const hasId = typeof idOrPatch === 'string';
            const id = hasId ? idOrPatch : 'main';
            const patch = (hasId ? maybePatch : idOrPatch) || {};
            const win = windows.get(id);
            if (!win) throw new Error('Окно плагина не открыто');
            if (typeof patch.title === 'string') win.title = patch.title;
            if (Number.isFinite(Number(patch.x))) win.x = Number(patch.x);
            if (Number.isFinite(Number(patch.y))) win.y = Number(patch.y);
            if (Number.isFinite(Number(patch.width))) win.width = Number(patch.width);
            if (Number.isFinite(Number(patch.height))) win.height = Number(patch.height);
            if (typeof patch.alwaysOnTop === 'boolean') win.alwaysOnTop = patch.alwaysOnTop;
            if (typeof patch.ignoreMouseEvents === 'boolean') {
              win.ignoreMouseEvents = patch.ignoreMouseEvents;
            }
            if (typeof patch.visible === 'boolean') win.visible = patch.visible;
            return { ...win };
          },
          close: async (id = 'main') => {
            const existed = windows.delete(String(id));
            if (existed) {
              for (const cb of handlers.windowClose) await cb({ id: String(id) });
            }
            return existed;
          },
          postMessage: async (idOrData, maybeData) => {
            const hasTwo = arguments.length >= 2;
            const id = hasTwo ? String(idOrData) : 'main';
            const data = hasTwo ? maybeData : idOrData;
            if (!windows.has(id)) throw new Error('Окно плагина не открыто');
            if (typeof config.onPanelPostMessage === 'function') {
              config.onPanelPostMessage(id, data);
            }
            return true;
          },
          onMessage: (callback) => register(handlers.windowMessage, callback),
          onClose: (callback) => register(handlers.windowClose, callback),
          list: async () => [...windows.values()],
          isOpen: async (id = 'main') => windows.has(String(id)),
          handle: (method, handler) => {
            windowRpc.set(String(method), handler);
            return () => windowRpc.delete(String(method));
          },
          invoke: async (_idOrMethod, maybeMethodOrData, maybeDataOrOpts) => {
            const method =
              typeof maybeMethodOrData === 'string' ? maybeMethodOrData : String(_idOrMethod || '');
            const data =
              typeof maybeMethodOrData === 'string' ? maybeDataOrOpts : maybeMethodOrData;
            if (typeof config.windowInvoke === 'function') {
              return config.windowInvoke(method, data);
            }
            const fn = windowRpc.get(method);
            return fn ? fn(data) : null;
          },
        },
        toolbar: {
          add: async (spec) => {
            toolbarButtons.set(spec.id, { ...spec });
            return true;
          },
          update: async (id, patch) => {
            const existing = toolbarButtons.get(String(id));
            if (!existing) throw new Error('Кнопка полосы не найдена');
            toolbarButtons.set(String(id), { ...existing, ...(patch || {}) });
            return true;
          },
          remove: async (id) => {
            toolbarButtons.delete(String(id));
            return true;
          },
        },
        atmosphere: {
          set: async (spec) => {
            if (!spec || typeof spec !== 'object') {
              throw new Error('ui.atmosphere.set: нужен объект настроек');
            }
            atmosphere = JSON.parse(JSON.stringify(spec));
            return true;
          },
          clear: async () => {
            atmosphere = null;
            return true;
          },
        },
        sidebar: {
          open: async (spec = {}) => {
            if (!spec || typeof spec !== 'object' || !String(spec.file || '').trim()) {
              throw new Error('ui.sidebar.open: нужен HTML-файл плагина (file)');
            }
            sidebarState = {
              open: true,
              width: Number(spec.width) || 360,
              side: spec.side === 'left' ? 'left' : 'right',
              title: String(spec.title || config.name || pluginId),
              file: String(spec.file),
            };
            return { id: '__sidebar', ...sidebarState };
          },
          update: async (patch = {}) => {
            if (!sidebarState.open) throw new Error('Боковая панель плагина не открыта');
            if (patch && typeof patch === 'object') {
              if (patch.title !== undefined) sidebarState.title = String(patch.title);
              if (patch.width !== undefined)
                sidebarState.width = Number(patch.width) || sidebarState.width;
              if (patch.side === 'left' || patch.side === 'right') sidebarState.side = patch.side;
            }
            return { ...sidebarState };
          },
          close: async () => {
            const wasOpen = sidebarState.open;
            sidebarState = { ...sidebarState, open: false };
            if (wasOpen) {
              for (const cb of handlers.windowClose) await cb({ id: '__sidebar' });
            }
            return wasOpen;
          },
          get: async () => ({ ...sidebarState }),
          isOpen: async () => Boolean(sidebarState.open),
          postMessage: async (data) => {
            if (!sidebarState.open) throw new Error('Боковая панель плагина не открыта');
            if (typeof config.onPanelPostMessage === 'function') {
              config.onPanelPostMessage('__sidebar', data);
            }
            return true;
          },
          onMessage: (callback) => {
            if (typeof callback !== 'function') throw new Error('Нужна функция');
            return register(handlers.windowMessage, (payload) => {
              if (payload && payload.id === '__sidebar') return callback(payload);
            });
          },
          onClose: (callback) => {
            if (typeof callback !== 'function') throw new Error('Нужна функция');
            return register(handlers.windowClose, (payload) => {
              if (payload && payload.id === '__sidebar') return callback(payload);
            });
          },
          handle: (method, handler) => {
            const key = `__sidebar::${String(method)}`;
            windowRpc.set(key, handler);
            return () => windowRpc.delete(key);
          },
          invoke: async (method, data) => {
            if (typeof config.windowInvoke === 'function') {
              return config.windowInvoke(method, data);
            }
            const fn =
              windowRpc.get(`__sidebar::${String(method)}`) || windowRpc.get(String(method));
            return fn ? fn(data) : null;
          },
        },
        popover: {
          open: async (spec = {}) => {
            if (!spec || typeof spec !== 'object' || !String(spec.file || '').trim()) {
              throw new Error('ui.popover.open: нужен HTML-файл плагина (file)');
            }
            popoverState = {
              open: true,
              width: Number(spec.width) || 320,
              height: Number(spec.height) || 380,
              title: String(spec.title || config.name || pluginId),
              file: String(spec.file),
            };
            const anchor =
              spec.anchor === 'left' || spec.anchor === 'center' ? spec.anchor : 'right';
            return { id: '__popover', anchor, ...popoverState };
          },
          update: async (patch = {}) => {
            if (!popoverState.open) throw new Error('Поповер плагина не открыт');
            if (patch && typeof patch === 'object') {
              if (patch.title !== undefined) popoverState.title = String(patch.title);
              if (patch.width !== undefined)
                popoverState.width = Number(patch.width) || popoverState.width;
              if (patch.height !== undefined)
                popoverState.height = Number(patch.height) || popoverState.height;
            }
            return { ...popoverState };
          },
          close: async () => {
            const wasOpen = popoverState.open;
            popoverState = { ...popoverState, open: false };
            if (wasOpen) {
              for (const cb of handlers.windowClose) await cb({ id: '__popover' });
            }
            return wasOpen;
          },
          get: async () => ({ ...popoverState }),
          isOpen: async () => Boolean(popoverState.open),
          postMessage: async (data) => {
            if (!popoverState.open) throw new Error('Поповер плагина не открыт');
            if (typeof config.onPanelPostMessage === 'function') {
              config.onPanelPostMessage('__popover', data);
            }
            return true;
          },
          onMessage: (callback) => {
            if (typeof callback !== 'function') throw new Error('Нужна функция');
            return register(handlers.windowMessage, (payload) => {
              if (payload && payload.id === '__popover') return callback(payload);
            });
          },
          onClose: (callback) => {
            if (typeof callback !== 'function') throw new Error('Нужна функция');
            return register(handlers.windowClose, (payload) => {
              if (payload && payload.id === '__popover') return callback(payload);
            });
          },
          handle: (method, handler) => {
            const key = `__popover::${String(method)}`;
            windowRpc.set(key, handler);
            return () => windowRpc.delete(key);
          },
          invoke: async (method, data) => {
            if (typeof config.windowInvoke === 'function') {
              return config.windowInvoke(method, data);
            }
            const fn =
              windowRpc.get(`__popover::${String(method)}`) || windowRpc.get(String(method));
            return fn ? fn(data) : null;
          },
        },
        statusWidget: {
          set: async (spec = {}) => {
            if (!spec || typeof spec !== 'object' || !String(spec.id || '').trim()) {
              throw new Error('ui.statusWidget.set: нужен id');
            }
            const widgetId = String(spec.id).trim();
            statusWidgets.set(widgetId, {
              id: widgetId,
              text: String(spec.text || ''),
              tooltip: String(spec.tooltip || ''),
              icon: String(spec.icon || ''),
              tone: spec.tone || 'default',
              progress: typeof spec.progress === 'number' ? spec.progress : null,
              onClick: typeof spec.onClick === 'function' ? spec.onClick : null,
            });
            return widgetId;
          },
          update: async (widgetId, patch = {}) => {
            const existing = statusWidgets.get(String(widgetId));
            if (!existing) throw new Error('Виджет статуса не найден');
            const next = { ...existing };
            if (patch.text !== undefined) next.text = String(patch.text);
            if (patch.tooltip !== undefined) next.tooltip = String(patch.tooltip);
            if (patch.icon !== undefined) next.icon = String(patch.icon);
            if (patch.tone !== undefined) next.tone = patch.tone;
            if (patch.progress !== undefined) {
              next.progress = typeof patch.progress === 'number' ? patch.progress : null;
            }
            if (typeof patch.onClick === 'function') next.onClick = patch.onClick;
            statusWidgets.set(String(widgetId), next);
            return true;
          },
          remove: async (widgetId) => statusWidgets.delete(String(widgetId)),
        },
        contextMenu: {
          add: async (spec) => {
            if (!spec || typeof spec.id !== 'string' || typeof spec.run !== 'function') {
              throw new Error('Пункту меню нужны id и run');
            }
            contextItems.set(spec.id, spec);
            return true;
          },
          remove: async (id) => {
            contextItems.delete(String(id));
            return true;
          },
        },
      },

      shortcuts: {
        add: async (spec) => {
          if (!spec || typeof spec.id !== 'string' || typeof spec.run !== 'function') {
            throw new Error('Клавише нужны id и run');
          }
          shortcuts.set(spec.id, spec);
          return true;
        },
        remove: async (id) => {
          shortcuts.delete(String(id));
          return true;
        },
      },

      secrets: {
        get: async (key) => (secrets.has(String(key)) ? secrets.get(String(key)) : null),
        set: async (key, value) => {
          secrets.set(String(key), String(value));
          return true;
        },
        remove: async (key) => {
          secrets.delete(String(key));
          return true;
        },
        clear: async () => {
          secrets.clear();
          return true;
        },
      },

      page: {
        injectCSS: async (value) => {
          if (typeof value !== 'string') throw new Error('page.injectCSS принимает строку');
          css.push(value);
          return true;
        },
        setCSS: async (id, value, _options) => {
          if (typeof id !== 'string' || typeof value !== 'string') {
            throw new Error('page.setCSS принимает id и строку CSS');
          }
          namedCss.set(id, value);
          return true;
        },
        removeCSS: async (id) => {
          namedCss.delete(String(id));
          return true;
        },
        run: async (code, args, _options) => {
          if (typeof code !== 'string') throw new Error('page.run принимает строку');
          if (typeof config.pageRun === 'function') return config.pageRun(code, args);
          return null;
        },
        runFile: async (file, args, _options) => {
          if (typeof file !== 'string' || !file.trim()) {
            throw new Error('page.runFile принимает путь к файлу');
          }
          if (typeof config.pageRun === 'function') {
            return config.pageRun(String(assets.get(file) || ''), args);
          }
          return null;
        },
        postMessage: async (channel, data, _options) => {
          if (typeof config.onPagePostMessage === 'function') {
            config.onPagePostMessage(channel, data);
          }
          return true;
        },
        handle: (method, handler) => {
          pageRpc.set(String(method), handler);
          return () => pageRpc.delete(String(method));
        },
        invoke: async (method, data, _options) => {
          if (typeof config.pageInvoke === 'function') return config.pageInvoke(method, data);
          const fn = pageRpc.get(String(method));
          return fn ? fn(data) : null;
        },
        onMessage: (channelOrCb, maybeCb) => {
          const hasChannel = typeof channelOrCb === 'string';
          const channel = hasChannel ? channelOrCb : null;
          const callback = hasChannel ? maybeCb : channelOrCb;
          return register(handlers.pageMessage, (msg) => {
            if (channel === null) callback(msg);
            else if (msg && msg.channel === channel) callback(msg.data, msg.channel);
          });
        },
        waitFor: async () => ({ found: true, count: 1, text: '', attrs: {} }),
        getMediaInfo: async () =>
          typeof config.mediaInfo === 'function'
            ? config.mediaInfo()
            : config.mediaInfo || {
                url: 'https://www.tiktok.com/@octo/video/1',
                title: 'TikTok',
                author: '@octo',
                authorName: 'octo',
                description: '',
                videoId: '1',
                videoUrl: 'https://www.tiktok.com/@octo/video/1',
                hashtags: [],
                music: '',
                createTime: 0,
                poster: '',
                sources: [],
                isBlob: false,
                video: null,
              },
        onVideoChange: (callback) => register(handlers.videoChange, callback),
        watch: async (id, selector, callback) => {
          if (
            typeof id !== 'string' ||
            typeof selector !== 'string' ||
            typeof callback !== 'function'
          ) {
            throw new Error('page.watch требует id, selector и callback');
          }
          watchers.set(id, { selector, callback });
          return async () => {
            watchers.delete(id);
            return true;
          };
        },
        unwatch: async (id) => {
          watchers.delete(String(id));
          return true;
        },
        getResources: async (filter) => {
          const f = filter && typeof filter === 'object' ? filter : null;
          let list = resources.filter((item) => {
            if (!f) return true;
            if (f.type && item.type !== f.type) return false;
            if (f.mimePrefix && !String(item.mimeType || '').startsWith(String(f.mimePrefix))) {
              return false;
            }
            if (f.urlContains && !String(item.url || '').includes(String(f.urlContains))) {
              return false;
            }
            if (f.host) {
              try {
                const h = new URL(String(item.url || '')).hostname.toLowerCase();
                const target = String(f.host).toLowerCase();
                if (h !== target && !h.endsWith(`.${target}`)) return false;
              } catch {
                return false;
              }
            }
            if (Number.isFinite(Number(f.since)) && Number(item.timestamp || 0) < Number(f.since)) {
              return false;
            }
            return true;
          });
          if (f && Number.isFinite(Number(f.limit)) && Number(f.limit) > 0) {
            list = list.slice(-Math.floor(Number(f.limit)));
          }
          return [...list];
        },
        onResource: (callback, filter) => {
          if (typeof callback !== 'function') throw new Error('Нужна функция');
          const f = filter && typeof filter === 'object' ? filter : null;
          if (!f) return register(handlers.resource, callback);
          return register(handlers.resource, (item) => {
            if (!item || typeof item !== 'object') return;
            if (f.type && item.type !== f.type) return;
            if (f.mimePrefix && !String(item.mimeType || '').startsWith(String(f.mimePrefix))) {
              return;
            }
            if (f.urlContains && !String(item.url || '').includes(String(f.urlContains))) {
              return;
            }
            if (f.host) {
              try {
                const h = new URL(String(item.url || '')).hostname.toLowerCase();
                const target = String(f.host).toLowerCase();
                if (h !== target && !h.endsWith(`.${target}`)) return;
              } catch {
                return;
              }
            }
            if (Number.isFinite(Number(f.since)) && Number(item.timestamp || 0) < Number(f.since)) {
              return;
            }
            return callback(item);
          });
        },
        clearResources: async () => {
          resources.length = 0;
          return true;
        },
      },

      playback: {
        status: async () => ({ ...playback }),
        playPause: async () => {
          playback.playing = !playback.playing;
          playback.pauses += 1;
          return true;
        },
        play: async () => {
          playback.playing = true;
          return true;
        },
        pause: async () => {
          playback.playing = false;
          return true;
        },
        setMuted: async (muted) => {
          playback.muted = Boolean(muted);
          return { muted: playback.muted };
        },
        toggleMute: async () => {
          playback.muted = !playback.muted;
          return { muted: playback.muted };
        },
        seek: async (seconds) => {
          playback.time = Number(seconds) || 0;
          playback.seeks += 1;
          return true;
        },
        setVolume: async (value) => {
          playback.volume = Number(value) || 0;
          return true;
        },
        setSpeed: async (value) => {
          playback.speed = Number(value) || 1;
          return true;
        },
        setLoop: async (enabled) => {
          playback.loop = Boolean(enabled);
          return { loop: playback.loop };
        },
        setEqualizer: async (mode) => {
          playback.equalizer = String(mode || 'off');
          return { equalizer: playback.equalizer };
        },
        setFit: async (fit) => {
          playback.fit = String(fit || 'auto');
          return { fit: playback.fit };
        },
        setPicture: async (patch) => {
          Object.assign(playback.picture, patch || {});
          return { ...playback.picture };
        },
        resetPicture: async () => {
          playback.picture = { brightness: 100, contrast: 100, warmth: 0, sharpness: 0 };
          return true;
        },
        setAbLoop: async () => ({ ok: true, abLoop: playback.abLoop }),
        clearAbLoop: async () => {
          playback.abLoop = { a: null, b: null, enabled: false };
          return true;
        },
        stepFrame: async () => true,
        togglePip: async () => {
          playback.pip = !playback.pip;
          return { pip: playback.pip };
        },
        setNormalize: async (enabled) => {
          playback.normalize = Boolean(enabled);
          return { normalize: playback.normalize };
        },
        setMono: async (enabled) => {
          playback.mono = Boolean(enabled);
          return { mono: playback.mono };
        },
        setMarkers: async (markers) => {
          seekMarkers = Array.isArray(markers) ? markers.map((m) => ({ ...m })) : [];
          return { count: seekMarkers.length };
        },
        clearMarkers: async () => {
          seekMarkers = [];
          return true;
        },
        onChange: (callback) => register(handlers.playback, callback),
      },

      feed: {
        next: async () => {
          playback.feed += 1;
          return true;
        },
        prev: async () => {
          playback.feed -= 1;
          return true;
        },
      },

      downloads: {
        add: async (url, opts) => {
          const entry = {
            id: `dl-${downloads.length + 1}`,
            url: String(url),
            filename: opts?.filename || 'video.mp4',
            name: opts?.filename || 'video.mp4',
            state: 'completed',
            status: 200,
            mimeType: 'video/mp4',
            path: `/tmp/${opts?.filename || 'video.mp4'}`,
            percent: 100,
            totalBytes: 0,
            receivedBytes: 0,
          };
          downloads.push(entry);
          return entry;
        },
        download: async (url, opts) => octo.downloads.add(url, opts),
        save: async (spec) => ({
          id: `dl-${downloads.length + 1}`,
          filename: spec.filename,
          path: `/tmp/${spec.filename}`,
          totalBytes: String(spec.data || '').length,
          state: 'completed',
        }),
        list: async () => [...downloads],
        get: async (id) => downloads.find((item) => item.id === id) || null,
        wait: async (id) => downloads.find((item) => item.id === id) || null,
        pause: async () => true,
        resume: async () => true,
        cancel: async () => true,
        showInFolder: async () => true,
        extractAudio: async () => true,
        pickDirectory: async () => ({ token: 'mock-dir', name: 'Downloads' }),
        exists: async (filename) => {
          const hit = downloads.find((item) => item.filename === String(filename || ''));
          return hit ? { exists: true, size: hit.totalBytes || 0 } : { exists: false, size: 0 };
        },
        clearFinished: async () => true,
        downloadBatch: async (items, opts = {}) => {
          const results = [];
          let completed = 0;
          for (let index = 0; index < items.length; index += 1) {
            const raw = items[index];
            const spec = typeof raw === 'string' ? { url: raw } : raw;
            const res = await octo.downloads.add(spec.url, { ...opts, ...spec });
            completed += 1;
            results.push({ ok: true, index, result: res });
          }
          return { total: items.length, completed, failed: 0, skipped: 0, results };
        },
        onChange: (callback) => register(handlers.downloadChange, callback),
      },

      library: {
        list: async () => ({ items: [...libraryItems], queue: [...libraryQueue], auto: false }),
        addCurrent: async () => null,
        add: async (spec) => {
          const item = {
            id: `lib-${libraryItems.length + 1}`,
            url: spec.url,
            author: spec.author || '',
            title: spec.title || '',
            time: spec.time || 0,
            note: spec.note || '',
            tags: Array.isArray(spec.tags) ? [...spec.tags] : [],
            savedAt: Date.now(),
          };
          libraryItems.unshift(item);
          return item;
        },
        remove: async (id) => {
          const idx = libraryItems.findIndex((i) => i.id === id);
          if (idx >= 0) libraryItems.splice(idx, 1);
          return true;
        },
        setNote: async (id, note) => {
          const item = libraryItems.find((i) => i.id === id);
          if (item) item.note = String(note || '');
          return true;
        },
        setTags: async (id, tags) => {
          const item = libraryItems.find((i) => i.id === id);
          if (!item) throw new Error('Закладка не найдена');
          item.tags = Array.isArray(tags) ? tags.map((t) => String(t)) : [];
          return [...item.tags];
        },
        openOffline: async (id) => {
          const item = libraryItems.find((i) => i.id === id);
          return Boolean(item && item.localPath);
        },
        toggleQueue: async () => true,
        clearQueue: async () => {
          libraryQueue.length = 0;
          return true;
        },
        open: async () => true,
      },

      notes: {
        list: async () => [...notes.values()],
        get: async (author) => notes.get(String(author)) || null,
        set: async (author, payload) => {
          const rec = {
            author: String(author),
            note: payload?.note || '',
            tags: Array.isArray(payload?.tags) ? payload.tags : [],
            updatedAt: Date.now(),
          };
          notes.set(rec.author, rec);
          return rec;
        },
        remove: async (author) => notes.delete(String(author)),
      },

      history: {
        list: async () => [...historyItems],
        remove: async (id) => {
          const idx = historyItems.findIndex((i) => i.id === id);
          if (idx < 0) return false;
          historyItems.splice(idx, 1);
          return true;
        },
        clear: async () => {
          historyItems.length = 0;
          return true;
        },
        open: async () => true,
      },

      stats: {
        get: async () => ({
          today: config.stats?.today || { minutes: 0, seconds: 0, videos: 0 },
          week: config.stats?.week || { minutes: 0, videos: 0 },
          topAuthors: Array.isArray(config.stats?.topAuthors) ? [...config.stats.topAuthors] : [],
        }),
      },

      tabs: {
        list: async () => ({ ...tabsState, items: tabsState.items.map((t) => ({ ...t })) }),
        getActive: async () => {
          if (tabsState.activeId === 'feed') {
            return {
              id: 'feed',
              url: tabsState.feedUrl,
              title: tabsState.feedTitle,
              kind: 'page',
              isFeed: true,
            };
          }
          const found = tabsState.items.find((t) => t.id === tabsState.activeId);
          return found
            ? { ...found, isFeed: false }
            : {
                id: 'feed',
                url: tabsState.feedUrl,
                title: tabsState.feedTitle,
                kind: 'page',
                isFeed: true,
              };
        },
        open: async (url, opts = {}) => {
          const id = `tab-${tabsState.items.length + 1}`;
          const item = {
            id,
            url: String(url || 'https://www.tiktok.com/'),
            title: opts.title || 'TikTok',
            kind: 'page',
          };
          tabsState.items.push(item);
          if (!opts.background) tabsState.activeId = id;
          for (const cb of handlers.tabs) await cb({ ...tabsState, items: [...tabsState.items] });
          return { id, url: item.url };
        },
        activate: async (id) => {
          const exists = id === 'feed' || tabsState.items.some((t) => t.id === id);
          if (!exists) return false;
          tabsState.activeId = String(id);
          for (const cb of handlers.tabs) await cb({ ...tabsState, items: [...tabsState.items] });
          return true;
        },
        close: async (id) => {
          const idx = tabsState.items.findIndex((t) => t.id === id);
          if (idx < 0) return false;
          tabsState.items.splice(idx, 1);
          if (tabsState.activeId === id) tabsState.activeId = 'feed';
          for (const cb of handlers.tabs) await cb({ ...tabsState, items: [...tabsState.items] });
          return true;
        },
        onChange: (callback) => register(handlers.tabs, callback),
      },

      alarms: {
        create: async (id, opts = {}) => {
          const next = {
            id: String(id || ''),
            delayMs: Number(opts.delayMs) || 1000,
            periodMs: Number(opts.periodMs) || 0,
            nextAt: Date.now() + (Number(opts.delayMs) || Number(opts.periodMs) || 1000),
          };
          alarms.set(next.id, next);
          return { ...next };
        },
        clear: async (id) => alarms.delete(String(id || '')),
        clearAll: async () => {
          alarms.clear();
          return true;
        },
        list: async () => [...alarms.values()].map((a) => ({ ...a })),
        onAlarm: (callback) => register(handlers.alarm, callback),
      },

      ai: {
        status: async () => ({
          available: Boolean(config.ai?.available),
          enabled: Boolean(config.ai?.enabled),
          provider: config.ai?.provider || 'mock',
          model: config.ai?.model || 'mock-model',
        }),
        complete: async (spec = {}) => {
          if (typeof config.aiComplete === 'function') return config.aiComplete(spec);
          return {
            ok: true,
            text: `mock-ai: ${spec.prompt || spec.messages?.[0]?.content || ''}`,
            provider: config.ai?.provider || 'mock',
            model: config.ai?.model || 'mock-model',
          };
        },
        stream: (optionsOrCb, maybeCb) => {
          const opts = optionsOrCb && typeof optionsOrCb === 'object' ? optionsOrCb : {};
          const onDelta = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
          if (typeof config.aiStream === 'function') return config.aiStream(opts, onDelta);
          const text = `mock-stream: ${opts.prompt || opts.messages?.[0]?.content || ''}`;
          const done = Promise.resolve().then(() => {
            if (typeof onDelta === 'function') onDelta(text);
            return {
              ok: true,
              text,
              provider: config.ai?.provider || 'mock',
              model: config.ai?.model || 'mock-model',
              aborted: false,
            };
          });
          return { abort: async () => false, done };
        },
        registerTool: async (spec) => {
          const name = String(spec?.name || '');
          if (!name || typeof spec?.run !== 'function') throw new Error('Нужны name и run');
          aiTools.set(name, { ...spec });
          return async () => {
            aiTools.delete(name);
            return true;
          };
        },
        unregisterTool: async (name) => {
          aiTools.delete(String(name || ''));
          return true;
        },
      },

      capture: {
        frame: async () => ({
          width: 1280,
          height: 720,
          format: 'png',
          mimeType: 'image/png',
          dataUrl: 'data:image/png;base64,',
        }),
      },

      i18n: {
        get: async () => ({ locale: i18nState.locale, dir: i18nState.dir }),
        t: (key, paramsOrFallback, maybeFallback) => {
          const k = String(key ?? '');
          const hasParams = paramsOrFallback && typeof paramsOrFallback === 'object';
          const params = hasParams ? paramsOrFallback : null;
          const fallback = hasParams
            ? typeof maybeFallback === 'string'
              ? maybeFallback
              : k
            : typeof paramsOrFallback === 'string'
              ? paramsOrFallback
              : k;
          let raw = Object.prototype.hasOwnProperty.call(i18nState.messages, k)
            ? i18nState.messages[k]
            : fallback;
          if (params && typeof raw === 'string') {
            raw = Array.isArray(params)
              ? raw.replace(/\{(\d+)\}/g, (f, idx) =>
                  params[Number(idx)] !== undefined ? String(params[Number(idx)]) : f,
                )
              : raw.replace(/\{([a-zA-Z0-9._-]+)\}/g, (f, name) =>
                  Object.prototype.hasOwnProperty.call(params, name) && params[name] !== undefined
                    ? String(params[name])
                    : f,
                );
          }
          return raw;
        },
        locale: () => i18nState.locale,
        dir: () => i18nState.dir,
        messages: () => ({ ...i18nState.messages }),
        onChange: (cb) => register(handlers.i18nChange, cb),
      },

      chat: {
        getStatus: async () => ({ ...chatStatus }),
        open: async () => {
          chatStatus.open = true;
          return true;
        },
        close: async () => {
          chatStatus.open = false;
          return true;
        },
        toggle: async () => {
          chatStatus.open = !chatStatus.open;
          return chatStatus.open;
        },
        insertText: async () => true,
        onStatusChange: (cb) => register(handlers.chatStatus, cb),
        replies: {
          list: async () => (Array.isArray(config.replies) ? [...config.replies] : []),
        },
        slash: {
          register: async (spec) => {
            const id = String(spec?.id || '');
            const command = String(spec?.command || '');
            if (!id || !command || typeof spec?.run !== 'function') {
              throw new Error('Нужны id, command и run');
            }
            chatSlashCommands.set(id, { ...spec, command: command.toLowerCase() });
            return async () => {
              chatSlashCommands.delete(id);
              return true;
            };
          },
          unregister: async (id) => chatSlashCommands.delete(String(id || '')),
        },
      },

      streaks: {
        get: async () => JSON.parse(JSON.stringify(streaksSnapshot)),
        onChange: (cb) => register(handlers.streaksChange, cb),
      },

      clipboard: {
        write: async (text) => {
          clipboardText = String(text);
          return true;
        },
        writeImage: async (img) => {
          clipboardImage = img;
          return { width: 1, height: 1 };
        },
        readText: async () => clipboardText,
      },
      os: {
        notify: async (spec = {}) => {
          systemNotifications.push({
            title: String(spec.title || ''),
            body: String(spec.body || ''),
          });
          return true;
        },
      },
      discord: {
        setActivity: async (spec = {}) => {
          if (!spec || typeof spec !== 'object') {
            throw new Error('discord.setActivity: нужен объект параметров');
          }
          const cid = String(spec.clientId || discordState.clientId || '').trim();
          if (!/^\d{17,22}$/.test(cid)) {
            discordState.lastError = 'Укажите Discord Application ID (clientId)';
            return {
              ok: false,
              errorCode: 'MISSING_CLIENT_ID',
              error: discordState.lastError,
              ...discordState,
            };
          }
          if (typeof config.discordSetActivity === 'function') {
            const custom = await config.discordSetActivity(spec);
            if (custom && typeof custom === 'object') {
              Object.assign(discordState, custom);
              discordHistory.push(JSON.parse(JSON.stringify(spec)));
              return { ok: custom.ok !== false, ...discordState };
            }
          }
          discordState = {
            ...discordState,
            connected: true,
            connecting: false,
            clientId: cid,
            pipe: 'discord-ipc-0',
            lastError: '',
            lastUpdatedAt: Date.now(),
            activity: JSON.parse(JSON.stringify(spec)),
          };
          discordHistory.push(JSON.parse(JSON.stringify(spec)));
          return { ok: true, ...discordState };
        },
        clearActivity: async () => {
          discordState = { ...discordState, activity: null, lastError: '' };
          return { ok: true, ...discordState };
        },
        disconnect: async () => {
          discordState = {
            ...discordState,
            connected: false,
            connecting: false,
            pipe: '',
            activity: null,
          };
          return { ok: true, ...discordState };
        },
        status: async () => ({ ...discordState }),
      },

      updates: {
        getInfo: async () => ({
          version: octo.plugin.version,
          currentVersion: octo.plugin.version,
          source: 'mock',
          sourceType: 'mock',
          hasSource: false,
          autoUpdate: true,
          pendingUpdate: '',
          update: null,
        }),
        check: async () => ({ ok: true, available: false, update: null }),
        propose: async (spec) => ({
          ok: true,
          accepted: true,
          version: spec?.version || '',
          pendingUpdate: spec?.version || '',
        }),
      },

      permissions: {
        list: () => [...permissions],
        has: (perm) => permissions.has(String(perm || '')),
        request: async (perm) => {
          permissions.add(String(perm || ''));
          for (const cb of handlers.permissionChange) await cb([...permissions]);
          return true;
        },
        onChange: (callback) => register(handlers.permissionChange, callback),
      },

      session: {
        fetch: async (url, fetchOptions) => {
          if (typeof config.sessionFetch === 'function') {
            return config.sessionFetch(url, fetchOptions);
          }
          throw new Error('Сессия отключена в моке');
        },
      },

      net: {
        fetch: async (url, fetchOptions) => {
          if (typeof config.fetch === 'function') return config.fetch(url, fetchOptions);
          throw new Error('Сеть отключена в моке');
        },
        stream: (url, optionsOrCb, maybeCb) => {
          const opts = optionsOrCb && typeof optionsOrCb === 'object' ? optionsOrCb : {};
          const onChunk = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
          if (typeof config.netStream === 'function') {
            return config.netStream(url, opts, onChunk);
          }
          let aborted = false;
          const done = Promise.reject(new Error('Сеть отключена в моке'));
          done.catch(() => {});
          return {
            abort: async () => {
              aborted = true;
              return aborted;
            },
            meta: Promise.resolve({
              ok: true,
              status: 200,
              statusText: 'OK',
              url: String(url),
              mimeType: 'text/plain',
              headers: {},
            }),
            done,
          };
        },
        ws: {
          connect: (url, opts = {}) => {
            if (typeof config.wsConnect === 'function') return config.wsConnect(url, opts);
            const rejected = Promise.reject(new Error('WebSocket отключён в моке'));
            rejected.catch(() => {});
            return {
              ready: rejected,
              send: async () => false,
              close: async () => false,
              onMessage: () => () => {},
              onClose: () => () => {},
              onError: () => () => {},
            };
          },
        },
        listenLocal: async (handler, opts = {}) => {
          if (typeof handler !== 'function') throw new Error('Нужен handler');
          if (typeof config.listenLocal === 'function') return config.listenLocal(handler, opts);
          const serverId = `mock-srv-${localServers.size + 1}`;
          const port = Number(opts?.port) || 49152;
          const srv = {
            serverId,
            host: '127.0.0.1',
            port,
            url: `http://127.0.0.1:${port}`,
            handler,
            close: async () => localServers.delete(serverId),
          };
          localServers.set(serverId, srv);
          return srv;
        },
      },

      omnibox: {
        registerProvider: async (spec) => {
          const id = String(spec?.id || '');
          if (!id || typeof spec?.onQuery !== 'function') throw new Error('Нужны id и onQuery');
          omniboxProviders.set(id, { ...spec });
          return async () => {
            omniboxProviders.delete(id);
            return true;
          };
        },
        unregisterProvider: async (id) => {
          omniboxProviders.delete(String(id || ''));
          return true;
        },
      },

      services: {
        provide: async (name, handler) => {
          services.set(String(name), handler);
          return async () => {
            services.delete(String(name));
            return true;
          };
        },
        revoke: async (name) => {
          services.delete(String(name));
          return true;
        },
        list: async () =>
          [...services.keys()].map((name) => ({ name, pluginId, pluginName: 'Test plugin' })),
        has: async (name) => services.has(String(name)),
        call: async (name, args) => {
          const fn = services.get(String(name));
          if (!fn) throw new Error(`Сервис «${name}» не найден`);
          return fn(args, { callerId: pluginId });
        },
      },

      bus: {
        emit: async (topic, data) => {
          const list = busHandlers.get(String(topic)) || [];
          const wild = busHandlers.get('*') || [];
          for (const cb of [...list, ...wild]) await cb(data, { topic, from: pluginId });
          return true;
        },
        on: (topic, cb) => {
          const clean = String(topic || '');
          if (!clean || typeof cb !== 'function') return () => {};
          let list = busHandlers.get(clean);
          if (!list) {
            list = [];
            busHandlers.set(clean, list);
          }
          list.push(cb);
          return () => {
            const cur = busHandlers.get(clean);
            if (!cur) return;
            const i = cur.indexOf(cb);
            if (i >= 0) cur.splice(i, 1);
          };
        },
      },

      navigate: async (url) => {
        if (typeof config.navigate === 'function') return config.navigate(url);
        throw new Error('navigate отключён в моке');
      },
      openExternal: async (url) => {
        if (typeof config.openExternal === 'function') return config.openExternal(url);
        throw new Error('openExternal отключён в моке');
      },
      notify: async (text) => {
        notifications.push(String(text));
        return true;
      },
      log: (...args) => {
        logs.push(args);
      },
    };

    return {
      octo,
      state: {
        settings,
        storage,
        files,
        secrets,
        assets,
        commands,
        panelRows,
        contextItems,
        shortcuts,
        toolbarButtons,
        windows,
        atmosphere: () => atmosphere,
        notifications,
        systemNotifications,
        discord: () => ({ ...discordState }),
        discordHistory,
        logs,
        css,
        namedCss,
        watchers,
        overlays,
        downloads,
        resources,
        libraryItems,
        notes,
        historyItems,
        playback,
        theme,
        clipboard: () => clipboardText,
        clipboardImage: () => clipboardImage,
        tabs: tabsState,
        alarms,
        aiTools,
        statusWidgets,
        omniboxProviders,
        services,
        chatSlashCommands,
        localServers,
        sidebar: () => ({ ...sidebarState }),
        popover: () => ({ ...popoverState }),
        seekMarkers: () => seekMarkers.map((m) => ({ ...m })),
      },
      handlers,
      /** Вызвать все зарегистрированные обработчики — как это делает хост. */
      async emit(name, payload) {
        if (name === 'settings' && payload && typeof payload === 'object') {
          Object.assign(settings, payload);
        }
        if (name === 'theme' && payload && typeof payload === 'object') {
          Object.assign(theme, payload);
        }
        if (name === 'i18nChange' && payload && typeof payload === 'object') {
          i18nState = {
            locale: String(payload.locale || i18nState.locale),
            dir: payload.dir === 'rtl' ? 'rtl' : 'ltr',
            messages: { ...(payload.messages || i18nState.messages) },
          };
        }
        if (name === 'chatStatus' && payload && typeof payload === 'object') {
          chatStatus = { ...chatStatus, ...payload };
        }
        if (name === 'streaksChange' && payload && typeof payload === 'object') {
          streaksSnapshot = payload;
        }
        const list = handlers[name] || [];
        for (const callback of list) await callback(payload);
      },
    };
  }

  return { createOctoMock };
});
