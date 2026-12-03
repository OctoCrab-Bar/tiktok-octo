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
    const secrets = new Map(Object.entries(config.secrets || {}));
    const assets = new Map(Object.entries(config.assets || {}));
    const commands = new Map();
    const panelRows = new Map();
    const contextItems = new Map();
    const shortcuts = new Map();
    const toolbarButtons = new Map();
    const windows = new Map();
    const notifications = [];
    const systemNotifications = [];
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
      fit: config.fit || 'auto',
      picture: { brightness: 100, contrast: 100, warmth: 0, sharpness: 0 },
      abLoop: { a: null, b: null, enabled: false },
      pip: Boolean(config.pip),
      pauses: 0,
      seeks: 0,
      feed: 0,
    };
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
    };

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
        getState: async () => ({
          version: config.appVersion || '0.0.0',
          electron: '0.0.0',
          platform: 'linux',
          locale: config.locale || 'ru',
          dir: config.dir || 'ltr',
          focused: true,
          fullscreen: false,
          pip: playback.pip,
          chatOpen: false,
          playing: playback.playing,
          profile: 'default',
          pageUrl: 'https://www.tiktok.com/',
        }),
      }),

      onActivate: (callback) => register(handlers.activate, callback),
      onDeactivate: (callback) => register(handlers.deactivate, callback),
      onPageReady: (callback) => register(handlers.pageReady, callback),
      onPageNavigate: (callback) => register(handlers.pageNavigate, callback),
      onSettingsChange: (callback) => register(handlers.settings, callback),
      onSettingAction: (callback) => register(handlers.settingAction, callback),
      onThemeChange: (callback) => register(handlers.theme, callback),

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
          limit: 8 * 1024 * 1024,
        }),
        getAll: async () => Object.fromEntries(storage),
        setMany: async (entries) => {
          for (const [k, v] of Object.entries(entries || {})) storage.set(String(k), v);
          return true;
        },
      },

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
            windows.set(id, { id, title: spec?.title || '', file: spec?.file || '' });
            return { id, open: true, reused };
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
        setCSS: async (id, value) => {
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
        run: async (code, args) => {
          if (typeof code !== 'string') throw new Error('page.run принимает строку');
          if (typeof config.pageRun === 'function') return config.pageRun(code, args);
          return null;
        },
        postMessage: async (channel, data) => {
          if (typeof config.onPagePostMessage === 'function') {
            config.onPagePostMessage(channel, data);
          }
          return true;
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
        getResources: async () => [...resources],
        onResource: (callback) => register(handlers.resource, callback),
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
        get: async () => ({ locale: config.locale || 'ru', dir: config.dir || 'ltr' }),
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
        secrets,
        assets,
        commands,
        panelRows,
        contextItems,
        shortcuts,
        toolbarButtons,
        windows,
        notifications,
        systemNotifications,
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
        const list = handlers[name] || [];
        for (const callback of list) await callback(payload);
      },
    };
  }

  return { createOctoMock };
});
