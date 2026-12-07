/**
 * Типы моста window.octo для плагинов TikTok Octo.
 *
 * Плагин — обычный классический скрипт (или ES-модуль при "module": true)
 * без Node, require, прямой сети и eval.
 * Единственный доступ к приложению — глобальный объект `octo`.
 * В песочных HTML-окнах (`octo.ui.window.open`) доступен `octoPanel`.
 */

export type SettingValue = string | number | boolean | string[];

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

export type OctoUpdateChannel = 'stable' | 'dev';

export interface OctoAppState {
  version: string;
  electron: string;
  platform: string;
  channel: OctoUpdateChannel;
  updateChannel: OctoUpdateChannel;
  locale: string;
  dir: 'ltr' | 'rtl';
  focused: boolean;
  fullscreen: boolean;
  pip: boolean;
  chatOpen: boolean;
  playing: boolean;
  profile: string;
  pageUrl: string;
  activeTabId: string;
  tabsCount: number;
  lowSpecMode: boolean;
}

export interface OctoAppInfo {
  readonly version: string;
  readonly electron: string;
  readonly platform: string;
  readonly channel: OctoUpdateChannel;
  readonly updateChannel: OctoUpdateChannel;
  getState(): Promise<OctoAppState>;
  onStateChange(callback: (state: OctoAppState) => void): () => void;
  deepLinkUrl(subPath?: string, query?: Record<string, string | number | boolean>): string;
}

export interface OctoDeepLinkEvent {
  path: string;
  query: Record<string, string>;
  hash: string;
  url: string;
}

export interface OctoFileStat {
  exists: true;
  isFile: boolean;
  isDir: boolean;
  size: number;
  mtimeMs: number;
  birthtimeMs: number;
}

export interface OctoFileEntry {
  path: string;
  name: string;
  isFile: boolean;
  isDir: boolean;
  size: number;
  mtimeMs: number;
}

export interface OctoFileReadRangeResult {
  data: Uint8Array | string;
  bytesRead: number;
  offset: number;
  totalSize: number;
  eof: boolean;
}

export interface OctoFilesUsage {
  bytes: number;
  limit: number;
  files: number;
  filesLimit: number;
}

export interface OctoPickedFile {
  name: string;
  size: number;
  ext: string;
  data: string | Uint8Array;
}

export interface OctoPickSaveResult {
  saved: boolean;
  name?: string;
  size?: number;
}

export interface OctoFileDialogFilter {
  name: string;
  extensions: string[];
}

export interface OctoJsonlQueryOptions {
  offset?: number;
  limit?: number;
  reverse?: boolean;
  match?: Record<string, unknown>;
  search?: string;
  searchFields?: string[];
  timeField?: string;
  since?: number | string;
  until?: number | string;
  includeTotal?: boolean;
}

export interface OctoJsonlQueryResult<T = unknown> {
  items: T[];
  total: number;
  totalLines: number;
  hasMore: boolean;
  nextOffset: number;
}

export interface OctoJsonlCompactOptions {
  keepLast?: number;
  maxBytes?: number;
  dedupeBy?: string;
  dedupeKeep?: 'last' | 'first';
  dropInvalid?: boolean;
}

export interface OctoJsonlCompactResult {
  beforeLines: number;
  afterLines: number;
  beforeBytes: number;
  afterBytes: number;
  removed: number;
}

export interface OctoFilesJsonlApi {
  append(
    path: string,
    recordOrRecords: unknown | unknown[],
  ): Promise<{ appended: number; size: number }>;
  query<T = unknown>(
    path: string,
    options?: OctoJsonlQueryOptions,
  ): Promise<OctoJsonlQueryResult<T>>;
  count(
    path: string,
    options?: Omit<OctoJsonlQueryOptions, 'offset' | 'limit' | 'reverse' | 'includeTotal'>,
  ): Promise<number>;
  compact(path: string, options?: OctoJsonlCompactOptions): Promise<OctoJsonlCompactResult>;
}

export interface OctoFilesApi {
  readText(path: string, options?: { gzip?: boolean | 'auto'; fallback?: string }): Promise<string>;
  readJson<T = unknown>(
    path: string,
    options?: { gzip?: boolean | 'auto'; fallback?: T },
  ): Promise<T>;
  readBytes(path: string, options?: { gzip?: boolean | 'auto' }): Promise<Uint8Array>;
  readRange(
    path: string,
    options?: { offset?: number; length?: number; encoding?: 'bytes' | 'utf8' | 'base64' },
  ): Promise<OctoFileReadRangeResult>;
  writeText(path: string, text: string, options?: { gzip?: boolean }): Promise<{ size: number }>;
  writeJson(
    path: string,
    value: unknown,
    options?: { pretty?: boolean; gzip?: boolean },
  ): Promise<{ size: number }>;
  writeBytes(
    path: string,
    data: Uint8Array | ArrayBuffer | string,
    options?: { encoding?: 'utf8' | 'base64'; gzip?: boolean },
  ): Promise<{ size: number }>;
  append(path: string, text: string): Promise<{ size: number }>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<OctoFileStat | null>;
  list(
    dir?: string,
    options?: { recursive?: boolean; prefix?: string; ext?: string; limit?: number },
  ): Promise<OctoFileEntry[]>;
  mkdir(path: string): Promise<boolean>;
  move(from: string, to: string, options?: { overwrite?: boolean }): Promise<boolean>;
  copy(from: string, to: string, options?: { overwrite?: boolean }): Promise<{ size: number }>;
  remove(path: string, options?: { recursive?: boolean }): Promise<boolean>;
  clear(): Promise<{ removedFiles: number; freedBytes: number }>;
  usage(): Promise<OctoFilesUsage>;
  pickOpen(options?: {
    title?: string;
    filters?: OctoFileDialogFilter[];
    encoding?: 'utf8' | 'base64' | 'bytes';
    multiple?: false;
  }): Promise<OctoPickedFile | null>;
  pickOpen(options: {
    title?: string;
    filters?: OctoFileDialogFilter[];
    encoding?: 'utf8' | 'base64' | 'bytes';
    multiple: true;
  }): Promise<OctoPickedFile[] | null>;
  pickSave(options: {
    title?: string;
    suggestedName?: string;
    filters?: OctoFileDialogFilter[];
    data: string | Uint8Array | ArrayBuffer;
    encoding?: 'utf8' | 'base64';
    gzip?: boolean;
  }): Promise<OctoPickSaveResult>;
  reveal(path?: string): Promise<boolean>;
  /** Локальный URL `octo-plugin://<id>/__data/<path>` с поддержкой HTTP Range (видео, аудио, WASM). */
  url(path: string): string;
  readonly jsonl: OctoFilesJsonlApi;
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

export interface OctoAtmosphereParticlesSpec {
  enabled?: boolean;
  texture?: 'crystal' | 'ornate' | 'soft' | 'stars' | 'pixel' | 'mixed';
  density?: number;
  size?: number;
  sizeSpread?: number;
  scatter?: number;
  opacity?: number;
  opacitySpread?: number;
  gravity?: number;
  wind?: number;
  turbulence?: number;
  spin?: number;
  glow?: number;
  cursor?: 'repel' | 'swirl' | 'none';
  color?: string;
  secondaryColor?: string;
  lightColor?: string;
  lightSecondaryColor?: string;
}

export interface OctoAtmosphereSpec {
  enabled?: boolean;
  targets?: {
    site?: boolean;
    chat?: boolean;
    shell?: boolean;
    frames?: boolean;
  };
  zone?:
    'everywhere' | 'around_video' | 'sides_only' | 'background' | 'video_only' | 'sidebar_only';
  particles?: OctoAtmosphereParticlesSpec;
  garland?: {
    enabled?: boolean;
    opacity?: number;
    twinkle?: boolean;
    style?: 'classic' | 'ice' | 'gold';
  };
  shellPalette?: {
    dark?: Record<string, string>;
    light?: Record<string, string>;
  } | null;
  reduceMotion?: boolean;
}

export type OctoPageTarget = 'active' | 'page' | 'feed' | 'chat' | { tabId: string };

export interface OctoPageCssOptions {
  targets?: Array<'page' | 'chat' | 'frames'>;
}

export interface OctoPluginWindowSpec {
  id?: string;
  file: string;
  title?: string;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  x?: number;
  y?: number;
  resizable?: boolean;
  alwaysOnTop?: boolean;
  closeOnEscape?: boolean;
  customChrome?: boolean;
  transparent?: boolean;
  skipTaskbar?: boolean;
  focusable?: boolean;
  ignoreMouseEvents?: boolean;
}

export interface OctoWindowUpdatePatch {
  title?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  alwaysOnTop?: boolean;
  ignoreMouseEvents?: boolean;
  focus?: boolean;
  visible?: boolean;
}

export interface OctoPageInfo {
  url: string;
  title: string;
  tabId?: string;
  spa?: boolean;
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
  normalize: boolean;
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
  subdir?: string;
  dirToken?: string;
  conflictAction?: 'uniquify' | 'skip' | 'overwrite';
  expectedMime?: string | string[];
  checkMagicBytes?: boolean;
  referer?: string;
  headers?: Record<string, string>;
  useSession?: boolean;
  saveAs?: boolean;
  silent?: boolean;
  wait?: boolean;
  timeoutMs?: number;
}

export interface OctoDownloadBatchItem extends OctoDownloadOptions {
  url: string;
}

export interface OctoDownloadBatchResult {
  total: number;
  completed: number;
  failed: number;
  skipped: number;
  results: Array<{
    ok: boolean;
    index: number;
    result?: OctoDownloadEntry;
    error?: string;
    code?: string;
  }>;
}

export interface OctoError extends Error {
  code?: 'RATE_LIMITED' | 'PERMISSION_DENIED' | string;
  retryAfterMs?: number;
  permission?: string;
}

export interface OctoDownloadEntry {
  id: string;
  name: string;
  filename: string;
  percent: number;
  state: 'progressing' | 'paused' | 'queued' | 'completed' | 'cancelled' | 'failed' | 'skipped';
  path: string;
  totalBytes: number;
  receivedBytes: number;
  url: string;
  mimeType: string;
  status: number;
  error?: string;
  skipped?: boolean;
  pluginId?: string;
}

export interface OctoLibraryItem {
  id: string;
  url: string;
  author: string;
  title: string;
  time: number;
  note: string;
  tags?: string[];
  localPath?: string;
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

export interface OctoDiscordButton {
  label: string;
  url: string;
}

export interface OctoDiscordActivitySpec {
  clientId?: string;
  /** 0 = Playing, 2 = Listening, 3 = Watching (default), 5 = Competing */
  type?: 0 | 2 | 3 | 5;
  details?: string;
  state?: string;
  startTimestamp?: number;
  endTimestamp?: number;
  largeImage?: string;
  largeImageKey?: string;
  largeImageText?: string;
  smallImage?: string;
  smallImageKey?: string;
  smallImageText?: string;
  buttons?: OctoDiscordButton[];
  instance?: boolean;
}

export interface OctoDiscordStatus {
  ok?: boolean;
  connected: boolean;
  connecting: boolean;
  clientId: string;
  pipe: string;
  user: { id: string; username: string; globalName: string } | null;
  lastError: string;
  lastUpdatedAt: number;
  activity: Record<string, unknown> | null;
  errorCode?: string;
  error?: string;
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

export interface OctoTabItem {
  id: string;
  url: string;
  title: string;
  kind?: string;
  isFeed?: boolean;
}

export interface OctoTabsState {
  activeId: string;
  feedFrozen: boolean;
  feedUrl: string;
  feedTitle: string;
  items: OctoTabItem[];
}

export interface OctoAlarmInfo {
  id: string;
  delayMs?: number;
  periodMs: number;
  nextAt: number;
}

export interface OctoSseEvent {
  event: string;
  data: string;
  id?: string;
}

export interface OctoNetStreamOptions {
  method?: 'GET' | 'HEAD' | 'OPTIONS' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | string;
  headers?: Record<string, string>;
  body?: string | Record<string, unknown> | Uint8Array | ArrayBuffer | { base64: string };
  mode?: 'text' | 'bytes' | 'lines' | 'sse';
  timeoutMs?: number;
  redirect?: 'follow' | 'manual';
  signal?: AbortSignal;
}

export interface OctoNetStreamMeta {
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  mimeType: string;
  headers: Record<string, string>;
}

export interface OctoNetStreamResult extends OctoNetStreamMeta {
  size: number;
  aborted: boolean;
}

export type OctoNetStreamChunk = Uint8Array | string | OctoSseEvent;

export interface OctoNetStreamHandle {
  abort(): Promise<boolean>;
  readonly meta: Promise<OctoNetStreamMeta>;
  readonly done: Promise<OctoNetStreamResult>;
}

export interface OctoStatsSummary {
  today: { minutes: number; seconds: number; videos: number };
  week: { minutes: number; videos: number };
  topAuthors: Array<{ author: string; count?: number; seconds?: number; [key: string]: unknown }>;
}

export interface OctoAiStatus {
  available: boolean;
  enabled: boolean;
  provider: string;
  model: string;
}

export type OctoAiImageInput =
  | string
  | Uint8Array
  | ArrayBuffer
  | { dataUrl: string }
  | { base64: string; mimeType?: 'image/png' | 'image/jpeg' | 'image/webp' }
  | { bytes: Uint8Array | ArrayBuffer; mimeType?: 'image/png' | 'image/jpeg' | 'image/webp' };

export interface OctoAiMessage {
  role: 'user' | 'assistant';
  content: string;
  image?: OctoAiImageInput;
  images?: OctoAiImageInput[];
}

export interface OctoAiCompleteOptions {
  prompt?: string;
  messages?: OctoAiMessage[];
  image?: OctoAiImageInput;
  images?: OctoAiImageInput[];
  system?: string;
  timeoutMs?: number;
}

export interface OctoAiCompleteResult {
  ok: boolean;
  text: string;
  provider: string;
  model: string;
}

export interface OctoAiStreamOptions extends OctoAiCompleteOptions {
  signal?: AbortSignal;
}

export interface OctoAiStreamHandle {
  abort(): Promise<boolean>;
  readonly done: Promise<OctoAiCompleteResult & { aborted: boolean }>;
}

export interface OctoSidebarSpec {
  file: string;
  title?: string;
  width?: number;
  side?: 'left' | 'right';
  customChrome?: boolean;
}

export interface OctoSidebarInfo {
  open: boolean;
  width: number;
  side: 'left' | 'right';
  title: string;
  file: string;
}

export interface OctoPopoverSpec {
  file: string;
  title?: string;
  width?: number;
  height?: number;
  anchor?: 'left' | 'center' | 'right';
  x?: number;
  customChrome?: boolean;
}

export interface OctoPopoverInfo {
  open: boolean;
  width: number;
  height: number;
  title: string;
  file: string;
}

export interface OctoStatusWidgetSpec {
  id: string;
  text: string;
  tooltip?: string;
  icon?: string;
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'error';
  progress?: number;
  onClick?: (id: string) => void | Promise<void>;
}

export interface OctoWebSocketClient {
  readonly ready: Promise<{ wsId: string; protocol: string }>;
  send(data: string | Uint8Array | ArrayBuffer | Record<string, unknown>): Promise<unknown>;
  close(code?: number, reason?: string): Promise<boolean>;
  onMessage(callback: (data: string | Uint8Array, meta: { binary: boolean }) => void): () => void;
  onClose(
    callback: (event: { code: number; reason: string; wasClean: boolean }) => void,
  ): () => void;
  onError(callback: (error: Error) => void): () => void;
}

export interface OctoOmniboxItem {
  id?: string;
  label: string;
  sublabel?: string;
  badge?: string;
  hint?: string;
}

export interface OctoOmniboxProviderSpec {
  id: string;
  prefix?: string;
  title?: string;
  placeholder?: string;
  onQuery: (
    query: string,
    meta: { rawQuery: string },
  ) => OctoOmniboxItem[] | Promise<OctoOmniboxItem[]>;
  onSelect?: (itemId: string, meta: { inTab: boolean }) => void | Promise<void>;
}

export interface OctoSeekMarkerSpec {
  id?: string;
  time: number;
  endTime?: number;
  label?: string;
  color?: string;
  videoId?: string;
  url?: string;
}

export interface OctoServiceInfo {
  name: string;
  pluginId: string;
  pluginName: string;
}

export interface OctoI18nBundle {
  locale: string;
  dir: 'ltr' | 'rtl';
  messages: Record<string, string>;
}

export interface OctoLocalHttpRequest {
  method: string;
  path: string;
  url: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: string;
}

export interface OctoLocalHttpResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Uint8Array | Record<string, unknown>;
}

export interface OctoLocalHttpServer {
  readonly serverId: string;
  readonly host: '127.0.0.1';
  readonly port: number;
  readonly url: string;
  close(): Promise<boolean>;
}

export interface OctoChatStatus {
  open: boolean;
  dock: string;
  unread: number;
  repliesCount: number;
}

export interface OctoChatReplyItem {
  slash: string;
  alias: string;
  text: string;
  raw: string;
}

export interface OctoChatSlashContext {
  command: string;
  args: string;
  text: string;
}

export interface OctoChatSlashCommandSpec {
  id: string;
  command: string;
  title?: string;
  description?: string;
  run: (
    ctx: OctoChatSlashContext,
  ) =>
    | string
    | { text?: string; keepInput?: boolean }
    | void
    | Promise<string | { text?: string; keepInput?: boolean } | void>;
}

export interface OctoStreakItem {
  conversationId: string;
  peerUid: string;
  counter: number;
  level: number;
  startedAt: number;
  restorableBefore: number;
  remainRestore: number;
  active: boolean;
  status?: Record<string, unknown>;
}

export interface OctoStreaksSnapshot {
  count: number;
  atRiskCount: number;
  items: OctoStreakItem[];
}

export interface OctoAiToolSpec<TArgs = Record<string, unknown>> {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
  run: (args: TArgs) => unknown | Promise<unknown>;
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
  onDeepLink(callback: (event: OctoDeepLinkEvent) => void): () => void;

  settings: {
    get(): Record<string, SettingValue>;
    set(key: string, value: SettingValue): Promise<SettingValue>;
  };

  theme: {
    get(): Promise<OctoThemeInfo>;
  };

  /** До 32 МБ JSON на плагин. */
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

  /** Разрешение `files`: изолированная папка данных плагина в профиле (до 512 МБ), gzip и JSONL. */
  files: OctoFilesApi;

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
        target?: OctoPageTarget;
      }): Promise<{ id: string }>;
      hide(id: string, options?: { target?: OctoPageTarget }): Promise<unknown>;
    };
    /** Разрешение `ui:window`: собственные песочные HTML-окна плагина. */
    window: {
      open(spec: OctoPluginWindowSpec): Promise<{ id: string; open: boolean; reused?: boolean }>;
      update(
        idOrPatch: string | OctoWindowUpdatePatch,
        maybePatch?: OctoWindowUpdatePatch,
      ): Promise<{
        id: string;
        title: string;
        x: number;
        y: number;
        width: number;
        height: number;
        alwaysOnTop: boolean;
        ignoreMouseEvents: boolean;
        visible: boolean;
      }>;
      close(id?: string): Promise<boolean>;
      postMessage(data: unknown): Promise<unknown>;
      postMessage(id: string, data: unknown): Promise<unknown>;
      onMessage(callback: (event: { id: string; data: unknown }) => void): () => void;
      onClose(callback: (event: { id: string }) => void): () => void;
      list(): Promise<Array<{ id: string; title: string; file: string }>>;
      isOpen(id?: string): Promise<boolean>;
      handle(method: string, handler: (data: unknown) => unknown | Promise<unknown>): () => void;
      invoke<T = unknown>(
        idOrMethod: string,
        maybeMethodOrData?: unknown,
        maybeDataOrOpts?: unknown,
        maybeOpts?: { timeoutMs?: number },
      ): Promise<T>;
    };
    /** Разрешение `ui:window`: кнопки плагина в верхней полосе приложения. */
    toolbar: {
      add(spec: OctoToolbarButtonSpec): Promise<unknown>;
      update(id: string, patch: Partial<OctoToolbarButtonSpec>): Promise<unknown>;
      remove(id: string): Promise<unknown>;
    };
    /** Разрешение `ui:atmosphere`: декоративные частицы, гирлянда и сезонная палитра поверх сайта, чата и оболочки. */
    atmosphere: {
      set(spec: OctoAtmosphereSpec): Promise<unknown>;
      clear(): Promise<unknown>;
    };
    /** Разрешение `ui:window`: встроенная боковая панель внутри главного окна. */
    sidebar: {
      open(spec: OctoSidebarSpec): Promise<{ id: '__sidebar' } & OctoSidebarInfo>;
      update(
        patch: Partial<Omit<OctoSidebarSpec, 'file' | 'customChrome'>>,
      ): Promise<OctoSidebarInfo>;
      close(): Promise<boolean>;
      get(): Promise<OctoSidebarInfo>;
      isOpen(): Promise<boolean>;
      postMessage(data: unknown): Promise<unknown>;
      onMessage(callback: (data: unknown) => void): () => void;
      onClose(callback: () => void): () => void;
      handle(method: string, handler: (data: unknown) => unknown | Promise<unknown>): () => void;
      invoke<T = unknown>(
        method: string,
        data?: unknown,
        options?: { timeoutMs?: number },
      ): Promise<T>;
    };
    /** Разрешение `ui:window`: встроенный поповер поверх контента в главном окне. */
    popover: {
      open(spec: OctoPopoverSpec): Promise<{ id: '__popover'; anchor: string } & OctoPopoverInfo>;
      update(patch: {
        title?: string;
        width?: number;
        height?: number;
        x?: number;
      }): Promise<OctoPopoverInfo>;
      close(): Promise<boolean>;
      get(): Promise<OctoPopoverInfo>;
      isOpen(): Promise<boolean>;
      postMessage(data: unknown): Promise<unknown>;
      onMessage(callback: (data: unknown) => void): () => void;
      onClose(callback: () => void): () => void;
      handle(method: string, handler: (data: unknown) => unknown | Promise<unknown>): () => void;
      invoke<T = unknown>(
        method: string,
        data?: unknown,
        options?: { timeoutMs?: number },
      ): Promise<T>;
    };
    /** Разрешение `ui:window`: компактные живые пилюли статуса в верхней полосе. */
    statusWidget: {
      set(spec: OctoStatusWidgetSpec): Promise<string>;
      update(
        id: string,
        patch: Partial<Omit<OctoStatusWidgetSpec, 'id'>> & { progress?: number | null },
      ): Promise<unknown>;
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
    /** Разрешение `page:css`, до 512 КБ. */
    injectCSS(css: string): Promise<unknown>;
    /** Разрешение `page:css`: заменить или удалить именованный блок CSS по id (по желанию — также в боковом чате и подфреймах). */
    setCSS(id: string, css: string, options?: OctoPageCssOptions): Promise<unknown>;
    removeCSS(id: string): Promise<unknown>;
    /** Разрешение `page:script`, изолированный мир (активная вкладка, лента, чат или `{ tabId }`), таймаут до 60 с. */
    run<T = unknown>(
      code: string,
      args?: unknown,
      options?: { target?: OctoPageTarget; timeoutMs?: number },
    ): Promise<T>;
    /** Разрешение `page:script`: выполнить относительный .js файл пакета в мире страницы/чата/вкладки. */
    runFile<T = unknown>(
      file: string,
      args?: unknown,
      options?: { target?: OctoPageTarget; timeoutMs?: number },
    ): Promise<T>;
    postMessage(
      channel: string,
      data?: unknown,
      options?: { target?: OctoPageTarget },
    ): Promise<unknown>;
    handle(method: string, handler: (data: unknown) => unknown | Promise<unknown>): () => void;
    invoke<T = unknown>(
      method: string,
      data?: unknown,
      options?: { target?: OctoPageTarget; timeoutMs?: number },
    ): Promise<T>;
    onMessage<T = unknown>(
      channel: string,
      callback: (
        data: T,
        channel: string,
        meta?: { tabId?: string; target?: 'page' | 'chat' },
      ) => void,
    ): () => void;
    onMessage(
      callback: (message: {
        channel: string;
        data: unknown;
        tabId?: string;
        target?: 'page' | 'chat';
      }) => void,
    ): () => void;
    waitFor(
      selector: string,
      options?: { timeoutMs?: number; target?: OctoPageTarget },
    ): Promise<{ found: boolean; count?: number; text?: string; attrs?: Record<string, string> }>;
    getMediaInfo(options?: { target?: OctoPageTarget }): Promise<OctoMediaInfo>;
    onVideoChange(callback: (info: OctoMediaInfo) => void): () => void;
    watch(
      id: string,
      selector: string,
      callback: (event: OctoWatchEvent) => void,
      options?: { attributes?: string[]; limit?: number; target?: OctoPageTarget },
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

  /** Мини-вкладки TikTok: список открытых вкладок, переключение, открытие и закрытие. */
  tabs: {
    list(): Promise<OctoTabsState>;
    getActive(): Promise<OctoTabItem>;
    /** Разрешение `navigation`. */
    open(
      url: string,
      options?: { background?: boolean; forceNew?: boolean; title?: string },
    ): Promise<{ id: string; url: string }>;
    /** Разрешение `navigation`. */
    activate(id: string): Promise<boolean>;
    /** Разрешение `navigation`. */
    close(id: string): Promise<boolean>;
    onChange(callback: (state: OctoTabsState) => void): () => void;
  };

  /** Таймеры и периодические задачи без разрешения: отменяются при отключении плагина. */
  alarms: {
    create(id: string, options?: { delayMs?: number; periodMs?: number }): Promise<OctoAlarmInfo>;
    clear(id: string): Promise<boolean>;
    clearAll(): Promise<unknown>;
    list(): Promise<OctoAlarmInfo[]>;
    onAlarm(callback: (alarm: OctoAlarmInfo) => void): () => void;
  };

  /** Разрешение `page:session`: запросы к tiktok.com и его CDN от имени активной сессии. */
  session: {
    fetch(url: string, options?: OctoFetchOptions): Promise<OctoFetchResponse>;
  };

  /** Разрешение `network` и (необязательно) `networkHosts` в манифесте. */
  net: {
    fetch(url: string, options?: OctoFetchOptions): Promise<OctoFetchResponse>;
    stream(
      url: string,
      optionsOrCb?: OctoNetStreamOptions | ((chunk: OctoNetStreamChunk) => void),
      maybeCb?: (chunk: OctoNetStreamChunk) => void,
    ): OctoNetStreamHandle;
    ws: {
      connect(
        url: string,
        options?: {
          protocols?: string | string[];
          timeoutMs?: number;
        },
      ): OctoWebSocketClient;
    };
    listenLocal(
      handler: (
        req: OctoLocalHttpRequest,
      ) =>
        | OctoLocalHttpResponse
        | string
        | Record<string, unknown>
        | void
        | Promise<OctoLocalHttpResponse | string | Record<string, unknown> | void>,
      options?: { port?: number; timeoutMs?: number },
    ): Promise<OctoLocalHttpServer>;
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
    setNormalize(enabled: boolean): Promise<{ normalize: boolean }>;
    setMono(enabled: boolean): Promise<{ mono: boolean }>;
    setMarkers(markers: OctoSeekMarkerSpec[]): Promise<{ count: number }>;
    clearMarkers(): Promise<unknown>;
    onChange(callback: (state: OctoPlaybackState) => void): () => void;
  };

  /** Разрешение `feed`: перелистывание ленты. */
  feed: {
    next(): Promise<unknown>;
    prev(): Promise<unknown>;
  };

  /** Разрешение `downloads`: скачивание, пачки, выбор папки, проверка MIME/статуса, сохранение и очередь. */
  downloads: {
    add(url: string, options?: OctoDownloadOptions): Promise<OctoDownloadEntry>;
    download(url: string, options?: OctoDownloadOptions): Promise<OctoDownloadEntry>;
    save(spec: {
      filename: string;
      data: string | Uint8Array | ArrayBuffer;
      encoding?: 'utf8' | 'base64';
      mimeType?: string;
      subdir?: string;
      dirToken?: string;
      conflictAction?: 'uniquify' | 'skip' | 'overwrite';
      saveAs?: boolean;
      silent?: boolean;
    }): Promise<{
      id: string;
      filename: string;
      path: string;
      totalBytes: number;
      state: string;
      skipped?: boolean;
    }>;
    list(): Promise<OctoDownloadEntry[]>;
    get(id: string): Promise<OctoDownloadEntry | null>;
    wait(id: string, timeoutMs?: number): Promise<OctoDownloadEntry>;
    pause(id: string): Promise<unknown>;
    resume(id: string): Promise<unknown>;
    cancel(id: string): Promise<unknown>;
    showInFolder(id: string): Promise<unknown>;
    extractAudio(id: string): Promise<unknown>;
    pickDirectory(options?: { title?: string }): Promise<{ token: string; name: string } | null>;
    exists(
      filename: string,
      options?: { subdir?: string; dirToken?: string },
    ): Promise<{ exists: boolean; size: number }>;
    clearFinished(): Promise<unknown>;
    downloadBatch(
      items: Array<string | OctoDownloadBatchItem>,
      options?: {
        concurrency?: number;
        silent?: boolean;
        subdir?: string;
        dirToken?: string;
        conflictAction?: 'uniquify' | 'skip' | 'overwrite';
        timeoutMs?: number;
        onProgress?: (info: {
          completed: number;
          failed: number;
          skipped: number;
          total: number;
          current: OctoDownloadBatchResult['results'][number];
        }) => void;
      },
    ): Promise<OctoDownloadBatchResult>;
    onChange(callback: (entry: OctoDownloadEntry) => void): () => void;
  };

  /** Разрешение `library`: закладки, очередь «Посмотреть позже» и заметки к авторам. */
  library: {
    list(): Promise<{ items: OctoLibraryItem[]; queue: string[]; auto: boolean }>;
    addCurrent(options?: {
      queue?: boolean;
      note?: string;
      tags?: string[];
    }): Promise<OctoLibraryItem | null>;
    add(item: {
      url: string;
      author?: string;
      title?: string;
      time?: number;
      note?: string;
      tags?: string[];
      queue?: boolean;
      silent?: boolean;
    }): Promise<OctoLibraryItem>;
    remove(id: string): Promise<unknown>;
    setNote(id: string, note: string): Promise<unknown>;
    setTags(id: string, tags: string[]): Promise<string[]>;
    openOffline(id: string): Promise<boolean>;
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

  /** Разрешение `history`: сводка статистики просмотра. */
  stats: {
    get(): Promise<OctoStatsSummary>;
  };

  /** Разрешение `capture`: снимок текущего кадра страницы. */
  capture: {
    frame(options?: {
      format?: 'png' | 'jpeg';
      quality?: number;
      encoding?: 'dataUrl' | 'base64' | 'bytes';
      rect?: { x: number; y: number; width: number; height: number };
      save?: boolean;
      target?: OctoPageTarget;
    }): Promise<OctoCaptureResult>;
  };

  /** Разрешение `i18n` для `get()`; встроенная локализация `locales/*.json` (`t`, `locale`, `dir`, `messages`, `onChange`) — базовая. */
  i18n: {
    get(): Promise<{ locale: string; dir: 'ltr' | 'rtl' }>;
    t(
      key: string,
      paramsOrFallback?: Record<string, unknown> | unknown[] | string,
      maybeFallback?: string,
    ): string;
    locale(): string;
    dir(): 'ltr' | 'rtl';
    messages(): Record<string, string>;
    onChange(callback: (bundle: OctoI18nBundle) => void): () => void;
  };

  /** Интеграция с панелью чата и собственными `/slash`-командами. */
  chat: {
    getStatus(): Promise<OctoChatStatus>;
    open(url?: string): Promise<boolean>;
    close(): Promise<boolean>;
    toggle(url?: string): Promise<boolean>;
    insertText(text: string): Promise<boolean>;
    onStatusChange(callback: (status: OctoChatStatus) => void): () => void;
    replies: {
      list(): Promise<OctoChatReplyItem[]>;
    };
    slash: {
      register(spec: OctoChatSlashCommandSpec): Promise<() => Promise<boolean>>;
      unregister(id: string): Promise<boolean>;
    };
  };

  /** Наблюдение за активными огоньками (DM Streaks, read-only, базовая возможность). */
  streaks: {
    get(): Promise<OctoStreaksSnapshot>;
    onChange(callback: (snapshot: OctoStreaksSnapshot) => void): () => void;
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

  /** Разрешение `presence:discord`: локальный статус Discord Rich Presence через IPC. */
  discord: {
    setActivity(spec: OctoDiscordActivitySpec): Promise<OctoDiscordStatus>;
    clearActivity(): Promise<OctoDiscordStatus>;
    disconnect(): Promise<OctoDiscordStatus>;
    status(): Promise<OctoDiscordStatus>;
  };

  /** Автообновления плагина и проверка новых версий. */
  updates: {
    getInfo(): Promise<{
      version: string;
      currentVersion: string;
      source: string;
      sourceType: string;
      hasSource: boolean;
      autoUpdate: boolean;
      pendingUpdate: string;
      update: {
        version: string;
        changelog: string;
        releaseUrl: string;
        sourceType: string;
        compatible: boolean;
        pendingApproval: boolean;
      } | null;
    }>;
    check(): Promise<{
      ok: boolean;
      available: boolean;
      update?: {
        version: string;
        changelog: string;
        releaseUrl: string;
        sourceType: string;
        compatible: boolean;
        pendingApproval: boolean;
      } | null;
      error?: string;
    }>;
    propose(spec: {
      version: string;
      url?: string;
      downloadUrl?: string;
      releaseUrl?: string;
      sha256?: string;
      changelog?: string;
      minAppVersion?: string;
    }): Promise<unknown>;
  };

  /** Инспекция и запрос дополнительных разрешений во время работы. */
  permissions: {
    list(): string[];
    has(permission: string): boolean;
    request(permission: string, reason?: string): Promise<boolean>;
    onChange(callback: (permissions: string[]) => void): () => void;
  };

  /** Разрешение `ai`: доступ к ИИ-агенту Окти и регистрация собственных инструментов для Окти. */
  ai: {
    status(): Promise<OctoAiStatus>;
    complete(options: OctoAiCompleteOptions): Promise<OctoAiCompleteResult>;
    stream(
      optionsOrCb: OctoAiStreamOptions | ((delta: string) => void),
      maybeCb?: (delta: string) => void,
    ): OctoAiStreamHandle;
    registerTool<TArgs = Record<string, unknown>>(
      spec: OctoAiToolSpec<TArgs>,
    ): Promise<() => Promise<unknown>>;
    unregisterTool(name: string): Promise<unknown>;
  };

  /** Провайдеры командного омнибокса `Ctrl+K` (базовая возможность). */
  omnibox: {
    registerProvider(spec: OctoOmniboxProviderSpec): Promise<() => Promise<unknown>>;
    unregisterProvider(id: string): Promise<unknown>;
  };

  /** Межплагинные RPC-сервисы (базовая возможность). */
  services: {
    provide(
      name: string,
      handler: (args: unknown, meta: { callerId: string }) => unknown | Promise<unknown>,
    ): Promise<() => Promise<unknown>>;
    revoke(name: string): Promise<unknown>;
    list(): Promise<OctoServiceInfo[]>;
    has(name: string): Promise<boolean>;
    call<T = unknown>(name: string, args?: unknown, options?: { timeoutMs?: number }): Promise<T>;
  };

  /** Межплагинная шина событий (базовая возможность). */
  bus: {
    emit(topic: string, data?: unknown): Promise<unknown>;
    on<T = unknown>(
      topic: string,
      callback: (data: T, meta: { topic: string; from: string }) => void,
    ): () => void;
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
  readonly surface: 'window' | 'sidebar' | 'popover';
  readonly theme: {
    get(): OctoThemeInfo;
    onChange(callback: (theme: OctoThemeInfo) => void): () => void;
  };
  readonly settings: {
    get(): Record<string, unknown>;
    set(key: string, value: unknown): Promise<unknown>;
    onChange(callback: (settings: Record<string, unknown>) => void): () => void;
  };
  readonly storage: {
    get<T = unknown>(key: string): Promise<T | null>;
    set(key: string, value: unknown): Promise<unknown>;
    remove(key: string): Promise<unknown>;
    getAll(): Promise<Record<string, unknown>>;
  };
  /** Разрешение `files`: доступ к файловой песочнице плагина прямо из HTML-окна. */
  readonly files: OctoFilesApi;
  /** Ассеты внутри пакета плагина (разрешение не требуется). */
  readonly assets: {
    url(path: string): string;
    read(path: string, encoding?: 'utf8' | 'base64'): Promise<string>;
    read(path: string, encoding: 'bytes'): Promise<Uint8Array>;
    list(): Promise<string[]>;
  };
  readonly i18n: {
    get(): Promise<{ locale: string; dir: 'ltr' | 'rtl' }>;
    t(
      key: string,
      paramsOrFallback?: Record<string, unknown> | unknown[] | string,
      maybeFallback?: string,
    ): string;
    locale(): string;
    dir(): 'ltr' | 'rtl';
    messages(): Record<string, string>;
    onChange(callback: (bundle: OctoI18nBundle) => void): () => void;
  };
  /** Разрешения `clipboard` и `clipboard:read`. */
  readonly clipboard: {
    write(text: string): Promise<unknown>;
    writeImage(
      image: string | Uint8Array | ArrayBuffer,
    ): Promise<{ width: number; height: number }>;
    readText(): Promise<string>;
  };
  /** Разрешение `links`: только https. */
  openExternal(url: string): Promise<unknown>;
  notify(text: string): Promise<unknown>;
  postMessage(data: unknown): Promise<unknown>;
  onMessage(callback: (data: unknown) => void): () => void;
  handle(method: string, handler: (data: unknown) => unknown | Promise<unknown>): () => void;
  invoke<T = unknown>(method: string, data?: unknown, options?: { timeoutMs?: number }): Promise<T>;
  readonly window: {
    minimize(): void;
    maximize(): void;
    close(): void;
    setTitle(title: string): Promise<unknown>;
    setBounds(bounds: {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
    }): Promise<unknown>;
    setAlwaysOnTop(flag: boolean): Promise<unknown>;
    setIgnoreMouseEvents(flag: boolean): Promise<unknown>;
    focus(): Promise<unknown>;
    hide(): Promise<unknown>;
    show(): Promise<unknown>;
  };
}

export interface OctoPageBridge {
  emit(channel: string, data?: unknown): void;
  on<T = unknown>(channel: string, callback: (data: T) => void): () => void;
  handle(method: string, handler: (data: unknown) => unknown | Promise<unknown>): () => void;
  invoke<T = unknown>(method: string, data?: unknown, options?: { timeoutMs?: number }): Promise<T>;
  onCleanup(fn: () => void): () => void;
}

declare global {
  const octo: Octo;
  const octoPanel: OctoPanelBridge;
  const octoBridge: OctoPageBridge;
  interface Window {
    octo: Octo;
    octoPanel: OctoPanelBridge;
    octoBridge: OctoPageBridge;
  }
}
