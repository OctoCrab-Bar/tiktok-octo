/**
 * Типы моста window.octo для плагинов TikTok Octo.
 *
 * Плагин — обычный классический скрипт (или ES-модуль при "module": true)
 * без Node, require, прямой сети и eval.
 * Единственный доступ к приложению — глобальный объект `octo`.
 * В песочных HTML-окнах (`octo.ui.window.open`) доступен `octoPanel`.
 */

export type SettingValue = string | number | boolean;

export interface OctoPluginAuthor {
  readonly name: string;
  readonly url: string;
}

export interface OctoPluginInfo {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly author: OctoPluginAuthor;
  readonly permissions: readonly string[];
}

export interface OctoAppState {
  version: string;
  electron: string;
  platform: string;
  locale: string;
  dir: 'ltr' | 'rtl';
  focused: boolean;
  fullscreen: boolean;
  pip: boolean;
  chatOpen: boolean;
  playing: boolean;
  profile: string;
  pageUrl: string;
}

export interface OctoAppInfo {
  readonly version: string;
  readonly electron: string;
  readonly platform: string;
  getState(): Promise<OctoAppState>;
}

export interface OctoCommandSpec {
  id: string;
  title: string;
  description?: string;
  run: (payload?: unknown) => void | Promise<void>;
}

export interface OctoPanelRowSpec {
  id: string;
  label: string;
  description?: string;
  badge?: string;
  run: () => void | Promise<void>;
}

export interface OctoContextMenuContext {
  pageURL: string;
  linkURL: string;
  selectionText: string;
  isEditable: boolean;
  mediaType: string;
  srcURL: string;
}

export interface OctoContextMenuItemSpec {
  id: string;
  title: string;
  description?: string;
  run: (context: OctoContextMenuContext) => void | Promise<void>;
}

export interface OctoShortcutSpec {
  id: string;
  title: string;
  accelerator: string;
  run: () => void | Promise<void>;
}

export type OctoToolbarIconPreset =
  | 'download'
  | 'bolt'
  | 'star'
  | 'bookmark'
  | 'sparkle'
  | 'camera'
  | 'music'
  | 'video'
  | 'sliders'
  | 'code'
  | 'eye'
  | 'folder'
  | 'puzzle'
  | 'heart'
  | 'bell';

export interface OctoToolbarButtonSpec {
  id: string;
  title: string;
  icon?: OctoToolbarIconPreset | string;
  badge?: string;
  active?: boolean;
  run: () => void | Promise<void>;
}

export interface OctoPluginWindowSpec {
  id?: string;
  file: string;
  title?: string;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  resizable?: boolean;
  alwaysOnTop?: boolean;
  closeOnEscape?: boolean;
  customChrome?: boolean;
}

export interface OctoPageInfo {
  url: string;
  title: string;
}

export interface OctoThemeInfo {
  mode: 'system' | 'dark' | 'light';
  dark: boolean;
  amoled: boolean;
  palette: string;
  tokens: Record<string, string>;
}

export interface OctoPlaybackState {
  playing: boolean;
  muted: boolean;
  volume: number;
  speed: number;
  url: string;
}

export interface OctoPlaybackStatus {
  playing: boolean;
  muted: boolean;
  time: number;
  duration: number;
  volume: number;
  speed: number;
  loop: boolean;
  equalizer: 'off' | 'speech' | 'music';
  mono: boolean;
  fit: 'auto' | 'contain' | 'cover';
  picture: {
    brightness: number;
    contrast: number;
    warmth: number;
    sharpness: number;
  };
  abLoop: {
    a: number | null;
    b: number | null;
    enabled: boolean;
  };
  pip: boolean;
}

export interface OctoMediaInfo {
  url: string;
  title: string;
  author: string;
  authorName: string;
  description: string;
  videoId: string;
  videoUrl: string;
  hashtags: string[];
  music: string;
  createTime: number;
  poster: string;
  sources: string[];
  isBlob: boolean;
  video: {
    playing: boolean;
    paused: boolean;
    ended: boolean;
    muted: boolean;
    volume: number;
    playbackRate: number;
    time: number;
    duration: number;
    width: number;
    height: number;
    currentSrc: string;
    src: string;
    poster: string;
    isBlob: boolean;
  } | null;
}

export interface OctoWatchEvent {
  id: string;
  count: number;
  matched: boolean;
  texts: string[];
  items?: Array<{ text: string; attrs: Record<string, string> }>;
}

export interface OctoPageResource {
  id: string;
  url: string;
  method: string;
  status: number;
  resourceType: string;
  kind: 'video' | 'audio' | 'image' | 'subtitle' | 'api' | 'other';
  mimeType: string;
  contentLength: number;
  contentRange: string;
  pageUrl: string;
  timestamp: number;
}

export interface OctoPageResourceFilter {
  kind?: 'all' | 'media' | 'video' | 'audio' | 'image' | 'subtitle' | 'api' | 'other';
  mimePrefix?: string;
  host?: string;
  urlIncludes?: string;
  since?: number;
  limit?: number;
}

export interface OctoFetchOptions {
  method?: 'GET' | 'HEAD' | 'OPTIONS' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | string;
  headers?: Record<string, string>;
  body?: string | Record<string, unknown> | Uint8Array | ArrayBuffer | { base64: string };
  responseType?: 'text' | 'json' | 'bytes' | 'base64';
  timeoutMs?: number;
  redirect?: 'follow' | 'manual';
}

export interface OctoFetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  mimeType: string;
  headers: Record<string, string>;
  size: number;
  text?: string;
  json?: unknown;
  bytes?: Uint8Array;
  base64?: string;
}

export interface OctoDownloadOptions {
  filename?: string;
  expectedMime?: string | string[];
  checkMagicBytes?: boolean;
  referer?: string;
  headers?: Record<string, string>;
  useSession?: boolean;
  saveAs?: boolean;
  wait?: boolean;
  timeoutMs?: number;
}

export interface OctoDownloadEntry {
  id: string;
  name: string;
  filename: string;
  percent: number;
  state: 'progressing' | 'paused' | 'queued' | 'completed' | 'cancelled' | 'failed';
  path: string;
  totalBytes: number;
  receivedBytes: number;
  url: string;
  mimeType: string;
  status: number;
  error?: string;
  pluginId?: string;
}

export interface OctoLibraryItem {
  id: string;
  url: string;
  author: string;
  title: string;
  time: number;
  note: string;
  savedAt: number;
}

export interface OctoCreatorNote {
  author: string;
  note: string;
  tags: string[];
  updatedAt: number;
}

export interface OctoHistoryItem {
  id: string;
  url: string;
  author: string;
  title: string;
  watchedAt: number;
}

export interface OctoCaptureResult {
  width: number;
  height: number;
  format: 'png' | 'jpeg';
  mimeType: string;
  dataUrl?: string;
  base64?: string;
  bytes?: Uint8Array;
  savedPath?: string;
}

export interface Octo {
  readonly apiVersion: 1;
  readonly plugin: OctoPluginInfo;
  readonly app: OctoAppInfo;

  onActivate(callback: () => void | Promise<void>): () => void;
  onDeactivate(callback: () => void | Promise<void>): () => void;
  onPageReady(callback: (page: OctoPageInfo) => void): () => void;
  onPageNavigate(callback: (page: OctoPageInfo) => void): () => void;
  onSettingsChange(callback: (values: Record<string, SettingValue>) => void): () => void;
  onSettingAction(callback: (key: string) => void): () => void;
  onThemeChange(callback: (theme: OctoThemeInfo) => void): () => void;

  settings: {
    get(): Record<string, SettingValue>;
    set(key: string, value: SettingValue): Promise<SettingValue>;
  };

  theme: {
    get(): Promise<OctoThemeInfo>;
  };

  /** До 8 МБ JSON на плагин. */
  storage: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<unknown>;
    remove(key: string): Promise<unknown>;
    clear(): Promise<unknown>;
    keys(): Promise<string[]>;
    usage(): Promise<{ bytes: number; limit: number }>;
    getAll(): Promise<Record<string, unknown>>;
    setMany(entries: Record<string, unknown>): Promise<unknown>;
  };

  /** Файлы внутри пакета плагина. */
  assets: {
    read(path: string, encoding?: 'utf8' | 'base64'): Promise<string>;
    read(path: string, encoding: 'bytes'): Promise<Uint8Array>;
    list(): Promise<string[]>;
    url(path: string): string;
  };

  commands: {
    add(spec: OctoCommandSpec): Promise<unknown>;
    remove(id: string): Promise<unknown>;
  };

  ui: {
    panelRow(spec: OctoPanelRowSpec): Promise<unknown>;
    updatePanelRow(id: string, patch: Partial<OctoPanelRowSpec>): Promise<unknown>;
    removePanelRow(id: string): Promise<unknown>;
    confirm(spec: {
      title?: string;
      message: string;
      confirmText?: string;
      cancelText?: string;
    }): Promise<boolean>;
    prompt(spec: {
      title?: string;
      message?: string;
      placeholder?: string;
      defaultValue?: string;
      confirmText?: string;
      cancelText?: string;
    }): Promise<string | null>;
    pick(spec: {
      title?: string;
      placeholder?: string;
      items: Array<string | { value: string; label: string; description?: string }>;
    }): Promise<string | null>;
    contextMenu: {
      add(spec: OctoContextMenuItemSpec): Promise<unknown>;
      remove(id: string): Promise<unknown>;
    };
    /** Разрешение `overlay`: текстовая плашка поверх страницы (с прогрессом и позицией). */
    overlay: {
      show(spec: {
        id?: string;
        text: string;
        subtext?: string;
        progress?: number;
        position?: 'top' | 'bottom' | 'top-right' | 'bottom-right';
        tone?: 'default' | 'success' | 'error';
        timeoutMs?: number;
      }): Promise<{ id: string }>;
      hide(id: string): Promise<unknown>;
    };
    /** Разрешение `ui:window`: собственные песочные HTML-окна плагина. */
    window: {
      open(spec: OctoPluginWindowSpec): Promise<{ id: string; open: boolean; reused?: boolean }>;
      close(id?: string): Promise<boolean>;
      postMessage(data: unknown): Promise<unknown>;
      postMessage(id: string, data: unknown): Promise<unknown>;
      onMessage(callback: (event: { id: string; data: unknown }) => void): () => void;
      onClose(callback: (event: { id: string }) => void): () => void;
      list(): Promise<Array<{ id: string; title: string; file: string }>>;
      isOpen(id?: string): Promise<boolean>;
    };
    /** Разрешение `ui:window`: кнопки плагина в верхней полосе приложения. */
    toolbar: {
      add(spec: OctoToolbarButtonSpec): Promise<unknown>;
      update(id: string, patch: Partial<OctoToolbarButtonSpec>): Promise<unknown>;
      remove(id: string): Promise<unknown>;
    };
  };

  /** Требует разрешение `shortcuts` и Ctrl/Cmd/Alt в сочетании. */
  shortcuts: {
    add(spec: OctoShortcutSpec): Promise<unknown>;
    remove(id: string): Promise<unknown>;
  };

  /** Системное хранилище ключей через safeStorage, без обычного storage. */
  secrets: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<unknown>;
    remove(key: string): Promise<unknown>;
    clear(): Promise<unknown>;
  };

  page: {
    /** Разрешение `page:css`, до 256 КБ. */
    injectCSS(css: string): Promise<unknown>;
    /** Разрешение `page:css`: заменить или удалить именованный блок CSS по id. */
    setCSS(id: string, css: string): Promise<unknown>;
    removeCSS(id: string): Promise<unknown>;
    /** Разрешение `page:script`, изолированный мир, таймаут 10 секунд. */
    run<T = unknown>(code: string, args?: unknown): Promise<T>;
    postMessage(channel: string, data?: unknown): Promise<unknown>;
    onMessage<T = unknown>(
      channel: string,
      callback: (data: T, channel: string) => void,
    ): () => void;
    onMessage(callback: (message: { channel: string; data: unknown }) => void): () => void;
    waitFor(
      selector: string,
      options?: { timeoutMs?: number },
    ): Promise<{ found: boolean; count?: number; text?: string; attrs?: Record<string, string> }>;
    getMediaInfo(): Promise<OctoMediaInfo>;
    onVideoChange(callback: (info: OctoMediaInfo) => void): () => void;
    watch(
      id: string,
      selector: string,
      callback: (event: OctoWatchEvent) => void,
      options?: { attributes?: string[]; limit?: number },
    ): Promise<() => Promise<unknown>>;
    unwatch(id: string): Promise<unknown>;
    /** Разрешение `page:network`: ресурсы и медиапотоки страницы. */
    getResources(filter?: OctoPageResourceFilter): Promise<OctoPageResource[]>;
    onResource(
      callback: (resource: OctoPageResource) => void,
      filter?: OctoPageResourceFilter,
    ): () => void;
    clearResources(): Promise<unknown>;
  };

  /** Разрешение `page:session`: запросы к tiktok.com и его CDN от имени активной сессии. */
  session: {
    fetch(url: string, options?: OctoFetchOptions): Promise<OctoFetchResponse>;
  };

  /** Разрешение `network` и (необязательно) `networkHosts` в манифесте. */
  net: {
    fetch(url: string, options?: OctoFetchOptions): Promise<OctoFetchResponse>;
  };

  /** Разрешение `playback`: управление плеером и картинкой. */
  playback: {
    status(): Promise<OctoPlaybackStatus>;
    playPause(): Promise<unknown>;
    play(): Promise<unknown>;
    pause(): Promise<unknown>;
    setMuted(muted: boolean): Promise<{ muted: boolean }>;
    toggleMute(): Promise<{ muted: boolean }>;
    seek(seconds: number): Promise<unknown>;
    /** 0…2 (до 200 %). */
    setVolume(value: number): Promise<unknown>;
    /** 0.5…3. */
    setSpeed(value: number): Promise<unknown>;
    setLoop(enabled: boolean): Promise<{ loop: boolean }>;
    setEqualizer(mode: 'off' | 'speech' | 'music'): Promise<{ equalizer: string }>;
    setFit(fit: 'auto' | 'contain' | 'cover'): Promise<{ fit: string }>;
    setPicture(patch: {
      brightness?: number;
      contrast?: number;
      warmth?: number;
      sharpness?: number;
    }): Promise<{ brightness: number; contrast: number; warmth: number; sharpness: number }>;
    resetPicture(): Promise<unknown>;
    setAbLoop(point: 'a' | 'b' | { point: 'a' | 'b' }): Promise<unknown>;
    clearAbLoop(): Promise<unknown>;
    stepFrame(direction?: 1 | -1): Promise<unknown>;
    togglePip(): Promise<{ pip: boolean }>;
    onChange(callback: (state: OctoPlaybackState) => void): () => void;
  };

  /** Разрешение `feed`: перелистывание ленты. */
  feed: {
    next(): Promise<unknown>;
    prev(): Promise<unknown>;
  };

  /** Разрешение `downloads`: скачивание, проверка MIME/статуса, сохранение файлов и очередь. */
  downloads: {
    add(url: string, options?: OctoDownloadOptions): Promise<OctoDownloadEntry>;
    download(url: string, options?: OctoDownloadOptions): Promise<OctoDownloadEntry>;
    save(spec: {
      filename: string;
      data: string | Uint8Array | ArrayBuffer;
      encoding?: 'utf8' | 'base64';
      mimeType?: string;
      saveAs?: boolean;
      silent?: boolean;
    }): Promise<{ id: string; filename: string; path: string; totalBytes: number; state: string }>;
    list(): Promise<OctoDownloadEntry[]>;
    get(id: string): Promise<OctoDownloadEntry | null>;
    wait(id: string, timeoutMs?: number): Promise<OctoDownloadEntry>;
    pause(id: string): Promise<unknown>;
    resume(id: string): Promise<unknown>;
    cancel(id: string): Promise<unknown>;
    showInFolder(id: string): Promise<unknown>;
    extractAudio(id: string): Promise<unknown>;
    onChange(callback: (entry: OctoDownloadEntry) => void): () => void;
  };

  /** Разрешение `library`: закладки, очередь «Посмотреть позже» и заметки к авторам. */
  library: {
    list(): Promise<{ items: OctoLibraryItem[]; queue: string[]; auto: boolean }>;
    addCurrent(options?: { queue?: boolean; note?: string }): Promise<OctoLibraryItem | null>;
    add(item: {
      url: string;
      author?: string;
      title?: string;
      time?: number;
      note?: string;
      queue?: boolean;
      silent?: boolean;
    }): Promise<OctoLibraryItem>;
    remove(id: string): Promise<unknown>;
    setNote(id: string, note: string): Promise<unknown>;
    toggleQueue(id: string): Promise<unknown>;
    clearQueue(): Promise<unknown>;
    open(id: string): Promise<boolean>;
  };

  /** Разрешение `library`: заметки и теги к авторам. */
  notes: {
    list(): Promise<OctoCreatorNote[]>;
    get(author: string): Promise<OctoCreatorNote | null>;
    set(
      author: string,
      payload: { note?: string; tags?: string[] | string },
    ): Promise<OctoCreatorNote | null>;
    remove(author: string): Promise<boolean>;
  };

  /** Разрешение `history`: локальная история просмотров. */
  history: {
    list(options?: { query?: string; author?: string; limit?: number }): Promise<OctoHistoryItem[]>;
    remove(id: string): Promise<boolean>;
    clear(): Promise<unknown>;
    open(id: string): Promise<boolean>;
  };

  /** Разрешение `capture`: снимок текущего кадра страницы. */
  capture: {
    frame(options?: {
      format?: 'png' | 'jpeg';
      quality?: number;
      encoding?: 'dataUrl' | 'base64' | 'bytes';
      rect?: { x: number; y: number; width: number; height: number };
      save?: boolean;
    }): Promise<OctoCaptureResult>;
  };

  /** Разрешение `i18n`: выбранный язык приложения. */
  i18n: {
    get(): Promise<{ locale: string; dir: 'ltr' | 'rtl' }>;
  };

  /** Разрешение `clipboard` / `clipboard:read`. */
  clipboard: {
    write(text: string): Promise<unknown>;
    writeImage(
      image: string | Uint8Array | ArrayBuffer,
    ): Promise<{ width: number; height: number }>;
    readText(): Promise<string>;
  };

  /** Разрешение `os:notify`: системное уведомление от имени приложения. */
  os: {
    notify(spec: { title?: string; body?: string }): Promise<unknown>;
  };

  /** Разрешение `navigation`: только пути и ссылки tiktok.com. */
  navigate(url: string): Promise<unknown>;
  /** Разрешение `links`: только https. */
  openExternal(url: string): Promise<unknown>;
  notify(text: string): Promise<unknown>;
  log(...args: unknown[]): void;
}

export interface OctoPanelBridge {
  readonly plugin: { readonly id: string; readonly name: string; readonly version: string };
  readonly windowId: string;
  readonly theme: {
    get(): OctoThemeInfo;
    onChange(callback: (theme: OctoThemeInfo) => void): () => void;
  };
  postMessage(data: unknown): Promise<unknown>;
  onMessage(callback: (data: unknown) => void): () => void;
  readonly window: {
    minimize(): void;
    maximize(): void;
    close(): void;
  };
}

declare global {
  const octo: Octo;
  const octoPanel: OctoPanelBridge;
  interface Window {
    octo: Octo;
    octoPanel: OctoPanelBridge;
  }
}
