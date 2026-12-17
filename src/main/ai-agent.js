'use strict';

const crypto = require('node:crypto');
const { session, safeStorage } = require('electron');
const { ctx, activeContents, pushState, setPopover, layout, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const { parseProxy } = require('./proxy-url');
const pageNetwork = require('./plugins/page-network');
const {
  AI_PROVIDER_PRESETS,
  getPreset,
  validateEndpointUrl,
  maskApiKey,
  normalizeConfig,
  trimConversation,
  completeTurn,
  streamTurn,
  fetchModels,
} = require('./ai-providers');
const { defaultStore: aiStore } = require('./ai-store');
const logger = require('./logger');

let aiToolsModule = null;
function getAiTools() {
  if (!aiToolsModule) aiToolsModule = require('./ai-tools');
  return aiToolsModule;
}

/**
 * ИИ-агент «Окти» в TikTok Octo (версия 2.0).
 *
 * Хранит настройки провайдера и зашифрованный API-ключ в main-процессе,
 * поддерживает потоковый вывод с tool calling, параллельный запуск
 * инструментов чтения, зрение (снимок экрана/кадра + вложения пользователя),
 * сохраняемые многопоточные диалоги и долговременную память.
 */

const MAX_TOOL_STEPS = 14;
const MAX_CHAT_HISTORY = 80;
const STEP_TIMEOUT_MS = 65_000;
const TOTAL_TIMEOUT_MS = 240_000;
const STREAM_THROTTLE_MS = 35;

const SYSTEM_PROMPT = [
  'Ты — Окти (Octi), точный, умный и дружелюбный встроенный ИИ-ассистент десктоп-клиента TikTok Octo.',
  'Отвечай живо, кратко и строго по делу на языке пользователя (обычно на русском).',
  '',
  'Выбор правильного инструмента (СТРОГАЯ ИЕРАРХИЯ):',
  '1) Правки интерфейса самого приложения TikTok Octo (изменить цвет, шрифт, размер, текст, иконку или скрыть кнопку «Настройки»/шапку/элементы оболочки, добавить кнопку в верхнюю полосу, поменять кастомную палитру цветов, радужное переливание или шрифт оболочки) → ВСЕГДА используй `customize_ui` (НИКОГДА не пиши для этого плагин!).',
  '2) Настройки клиента, тема, AMOLED, палитра, косметика, фильтры, фокус, таймер сна, картинка видео, субтитры, плеер → `configure_settings` / `control_player`.',
  '3) Действия на странице TikTok (лайк, избранное, подписка, комментарии, список роликов/субтитры, поиск, переходы, вкладки, скачивание, библиотека, чат) → `tiktok_interact`, `tiktok_search`, `tiktok_navigate`, `manage_tabs`, `download_current_video`, `library_and_notes`, `chat_action`, `app_actions`.',
  '4) Визуальный анализ («что на экране/видео», текст на кадре, проверка вёрстки) → `inspect_visual` (получит реальный снимок экрана для анализа).',
  '5) Статистика просмотров и управление загрузками → `watch_stats_and_downloads`.',
  '6) Долговременная память о предпочтениях пользователя («запомни…», «забудь…», «что ты помнишь») → `agent_memory`. Сохраняй только устойчивые предпочтения, не засоряй память разовыми просьбами.',
  '7) Сборки и официальный каталог плагинов → `bundle_tools`.',
  '8) Новые самостоятельные функции (окно-инструмент вроде калькулятора/блокнота/таймера ИЛИ изменения сайта tiktok.com через CSS/скрипт) → `plugin_tools`. Для точечных правок существующего плагина предпочитай `patch_file` вместо полной перезаписи; чтобы сразу открыть окно/кнопку активного плагина — используй `trigger_action`.',
  '',
  'Железные правила послушания:',
  '1) Всегда делай ровно то, что попросил пользователь — не подменяй просьбу другим действием и не трогай чужие плагины.',
  '2) НИКОГДА не перезаписывай существующий плагин с другой задачей по чужому id: для новой идеи придумывай новый id (например `ai.<slug>`). Перед изменением существующего плагина сначала прочитай его файлы (`read_files`) и обнови с `patch_file` или `create_or_update` (`updateExisting: true`).',
  '3) Перед созданием плагина вызови `plugin_tools(action="get_docs")`, если ещё не читал спецификацию в этом диалоге.',
  '4) Правила написания UI-плагинов:',
  '   - Для инструментов, виджетов и калькуляторов — отдельное окно (`permissions: ["ui:window"]`), кнопка через `octo.ui.toolbar.add({ id, title, icon, run: () => octo.ui.window.open({ id, title, file: "panel.html", width, height }) })`.',
  '   - Базовые API `ui`, `storage`, `notify` встроены по умолчанию — НИКОГДА не включай их в `permissions[]`.',
  '   - Для `icon` в `toolbar.add` используй только пресеты (`download, bolt, star, bookmark, sparkle, camera, music, video, sliders, code, eye, folder, puzzle, heart, bell`) или эмодзи (например `"🧮"`), не выдумывай несуществующие слова.',
  '   - Колбэк клика всегда называется `run`, событие темы — `octo.onThemeChange`, скрипт в `contentScripts` — `file`.',
  '   - `page:css` работает ТОЛЬКО на `tiktok.com` и не может менять оболочку клиента (`#btnPanel` и т. п.).',
  '   - В `panel.html` подключай `<link rel="stylesheet" href="__octo_ui.css" />` и внешний `<script src="panel.js"></script>` (строгий CSP: без inline `<script>` и без `onclick=`).',
  '5) Если инструмент вернул `requiresConfirmation=true`, карточка подтверждения уже показана в чате внизу — просто объясни, что готово, и попроси нажать «Подтвердить» в карточке.',
  '6) Никогда не упоминай в ответе пользователю внутренние технические имена инструментов и полей (`customize_ui`, `tiktok_interact`, `inspect_visual`, `agent_memory`, `library_and_notes` и т. д.) и не выдумывай несуществующие меню.',
].join('\n');

function buildSystemPrompt(cfg) {
  const wc =
    activeContents() ||
    (ctx.view && !ctx.view.webContents.isDestroyed() ? ctx.view.webContents : null);
  const pageUrl = wc && !wc.isDestroyed() ? wc.getURL() : '';
  const pageTitle = wc && !wc.isDestroyed() ? wc.getTitle() : '';
  const pluginsList = (ctx.plugins?.items || []).map((p) => {
    const safeName = String(p.name || p.id || '')
      .replace(/[\r\n`]+/g, ' ')
      .trim()
      .slice(0, 64);
    const errText = String(p.error || p.lastError || '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 120);
    return `${p.id} (${JSON.stringify(safeName)} v${p.version}, ${p.enabled ? 'вкл' : 'выкл'}${
      errText ? `, ошибка: ${errText}` : ''
    })`;
  });
  const customizedIds = Object.keys(ctx.uiCustom || {});
  const statsToday = ctx.stats?.today;
  const memories = aiStore.listMemories();

  const contextLines = [
    '',
    'Текущее состояние TikTok Octo (живой снимок):',
    `- Страница: ${pageUrl || 'не открыта'}${pageTitle ? ` (${String(pageTitle).slice(0, 80)})` : ''}`,
    `- Тема: режим=${ctx.themeMode || 'dark'}, палитра=${ctx.themePalette || 'octo-lavender'}, AMOLED=${Boolean(ctx.themeAmoled)}`,
    `- Статистика сегодня: ${statsToday ? `${statsToday.minutes || 0} мин, ${statsToday.videos || 0} роликов` : 'нет данных'}`,
    `- Кастомно оформленные компоненты оболочки: ${customizedIds.length ? customizedIds.slice(0, 20).join(', ') : 'нет'}`,
    `- Подтверждение перед плагинами/чатом: ${cfg?.confirmActions !== false ? 'включено' : 'выключено'}`,
    `- Автопочинка плагинов при сбое запуска: ${cfg?.autoFixPlugins !== false ? 'включена' : 'выключена'}`,
    `- Установленные плагины (${pluginsList.length}): ${pluginsList.length ? pluginsList.join('; ') : 'нет'}`,
  ];

  if (memories.length) {
    contextLines.push('', 'Долговременная память о пользователе:');
    for (const m of memories.slice(0, 25)) {
      contextLines.push(`- [${m.category}] ${m.text}`);
    }
  }

  if (cfg?.customInstructions) {
    contextLines.push(
      '',
      'Персональные инструкции пользователя (соблюдай их, если не противоречат безопасности):',
      cfg.customInstructions,
    );
  }

  return `${SYSTEM_PROMPT}\n${contextLines.join('\n')}`;
}

let aiSession = null;
let proxyKeyApplied = '';
let activeController = null;
let activeBusy = false;
let mood = 'normal';
let lastError = '';
let testStatus = { state: 'idle', text: '' };
let modelsStatus = { state: 'idle', text: '' };
let availableModels = [];
const pendingConfirmations = new Map();

function canEncryptKey() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function readStoredRecord() {
  const saved = readState().aiAgent;
  return saved && typeof saved === 'object' ? saved : {};
}

function readApiKey() {
  const saved = readStoredRecord();
  if (typeof saved.apiKeySecret === 'string' && saved.apiKeySecret) {
    try {
      const dec = safeStorage.decryptString(Buffer.from(saved.apiKeySecret, 'base64'));
      if (dec) return dec;
    } catch {
      /* пробуем запасное поле */
    }
  }
  return typeof saved.apiKey === 'string' ? saved.apiKey.trim() : '';
}

function persistApiKey(rawKey) {
  const clean = String(rawKey || '').trim();
  const prev = readStoredRecord();
  const next = { ...prev };
  delete next.apiKey;
  delete next.apiKeySecret;

  if (clean) {
    if (canEncryptKey()) {
      try {
        next.apiKeySecret = safeStorage.encryptString(clean).toString('base64');
      } catch {
        next.apiKey = clean;
      }
    } else {
      next.apiKey = clean;
    }
  }
  writeState({ aiAgent: next });
}

function readConfig() {
  return normalizeConfig(readStoredRecord());
}

function writeConfig(patch) {
  const prev = readStoredRecord();
  const merged = normalizeConfig({ ...prev, ...patch });
  const next = {
    ...prev,
    ...merged,
  };
  writeState({ aiAgent: next });
  return merged;
}

function emitStream(threadId, messageId, text, streaming = true) {
  const win = ctx.win;
  if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) return;
  try {
    win.webContents.send('octo:ai-stream', {
      threadId,
      messageId,
      text: String(text || ''),
      streaming: Boolean(streaming),
    });
  } catch {
    /* окно могло закрыться */
  }
}

function buildStateSnapshot() {
  const cfg = readConfig();
  const apiKey = readApiKey();
  const preset = getPreset(cfg.provider);
  const effectiveModels = availableModels.length ? availableModels : preset.models || [];
  const activeThread = aiStore.getActiveThread();
  return {
    enabled: cfg.enabled,
    mood,
    busy: activeBusy,
    provider: cfg.provider,
    protocol: cfg.protocol,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    confirmActions: cfg.confirmActions,
    useAppProxy: cfg.useAppProxy,
    autoFixPlugins: cfg.autoFixPlugins,
    customInstructions: cfg.customInstructions,
    wideDrawer: cfg.wideDrawer,
    requiresKey: Boolean(preset.requiresKey),
    hasApiKey: Boolean(apiKey),
    apiKeyMask: maskApiKey(apiKey),
    lastError,
    testStatus: { ...testStatus },
    modelsStatus: { ...modelsStatus },
    models: effectiveModels.slice(0, 150),
    presets: AI_PROVIDER_PRESETS.map((p) => ({
      id: p.id,
      label: p.label,
      protocol: p.protocol,
      baseUrl: p.baseUrl,
      defaultModel: p.defaultModel,
      requiresKey: p.requiresKey,
      models: p.models,
    })),
    activeThreadId: activeThread.id,
    threads: aiStore.listThreadsSummary(),
    memories: aiStore.listMemories(),
    messages: (activeThread.messages || []).map((m) => ({
      ...m,
      images: Array.isArray(m.images) ? m.images.map((img) => ({ ...img })) : undefined,
      steps: Array.isArray(m.steps)
        ? m.steps.map((s) => (typeof s === 'string' ? { label: s, status: 'done' } : { ...s }))
        : [],
      usage: m.usage ? { ...m.usage } : null,
      confirmation: m.confirmation ? { ...m.confirmation } : null,
    })),
  };
}

function publish() {
  ctx.aiAgent = buildStateSnapshot();
  pageNetwork.setActiveReason('aiAgent', Boolean(ctx.aiAgent.enabled));
  pushState();
}

function sync() {
  aiStore.load();
  publish();
}

function setEnabled(value) {
  const next = Boolean(value);
  const cfg = writeConfig({ enabled: next });
  if (!next && ctx.popover === 'agent') {
    setPopover(null);
  }
  if (!next && activeController) {
    try {
      activeController.abort();
    } catch {
      /* запрос отменяется */
    }
  }
  logger.info('ai-agent', 'toggled', { enabled: cfg.enabled });
  publish();
  toast(cfg.enabled ? 'ИИ-агент «Окти» включён' : 'ИИ-агент «Окти» выключен');
}

function updateConfig(patch = {}) {
  const current = readConfig();
  const nextPatch = {};
  if (typeof patch.provider === 'string' && patch.provider !== current.provider) {
    const preset = getPreset(patch.provider);
    nextPatch.provider = preset.id;
    nextPatch.protocol = preset.protocol;
    nextPatch.baseUrl = preset.baseUrl;
    nextPatch.model = preset.defaultModel;
    availableModels = [];
    modelsStatus = { state: 'idle', text: '' };
  }
  if (typeof patch.protocol === 'string') nextPatch.protocol = patch.protocol;
  if (typeof patch.baseUrl === 'string') {
    const trimmed = patch.baseUrl.trim();
    if (trimmed) {
      const check = validateEndpointUrl(trimmed);
      if (!check.ok) return { ok: false, error: check.error };
      nextPatch.baseUrl = check.url;
    } else {
      nextPatch.baseUrl = '';
    }
  }
  if (typeof patch.model === 'string') nextPatch.model = patch.model.trim();
  if (typeof patch.confirmActions === 'boolean') nextPatch.confirmActions = patch.confirmActions;
  if (typeof patch.useAppProxy === 'boolean') nextPatch.useAppProxy = patch.useAppProxy;
  if (typeof patch.autoFixPlugins === 'boolean') nextPatch.autoFixPlugins = patch.autoFixPlugins;
  if (typeof patch.customInstructions === 'string') {
    nextPatch.customInstructions = patch.customInstructions.trim().slice(0, 2000);
  }
  if (typeof patch.wideDrawer === 'boolean') nextPatch.wideDrawer = patch.wideDrawer;
  if (typeof patch.enabled === 'boolean') nextPatch.enabled = patch.enabled;

  const saved = writeConfig(nextPatch);
  if (
    'provider' in nextPatch ||
    'protocol' in nextPatch ||
    'baseUrl' in nextPatch ||
    'model' in nextPatch
  ) {
    testStatus = { state: 'idle', text: '' };
  }
  if (mood === 'error') {
    mood = 'normal';
    lastError = '';
  }
  logger.info('ai-agent', 'config updated', {
    provider: saved.provider,
    protocol: saved.protocol,
    confirmActions: saved.confirmActions,
    useAppProxy: saved.useAppProxy,
    autoFixPlugins: saved.autoFixPlugins,
    wideDrawer: saved.wideDrawer,
  });
  publish();
  if ('wideDrawer' in nextPatch && ctx.popover === 'agent') {
    layout();
  }
  return { ok: true, state: ctx.aiAgent };
}

function setApiKey(rawKey) {
  const clean = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!clean) return { ok: false, error: 'Введите API-ключ' };
  if (clean.length > 2048) return { ok: false, error: 'API-ключ слишком длинный' };
  persistApiKey(clean);
  testStatus = { state: 'idle', text: '' };
  if (mood === 'error') {
    mood = 'normal';
    lastError = '';
  }
  logger.info('ai-agent', 'api key saved', { masked: maskApiKey(clean) });
  publish();
  toast('API-ключ сохранён');
  return { ok: true, state: ctx.aiAgent };
}

function clearApiKey() {
  persistApiKey('');
  testStatus = { state: 'idle', text: '' };
  logger.info('ai-agent', 'api key cleared');
  publish();
  toast('API-ключ удалён');
  return { ok: true, state: ctx.aiAgent };
}

async function getOutboundFetch(config) {
  if (!aiSession) {
    aiSession = session.fromPartition('octo-ai-outbound', { cache: false });
    aiSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    aiSession.setPermissionCheckHandler(() => false);
  }
  const wantProxy = Boolean(config.useAppProxy && ctx.region?.proxy);
  const parsed = wantProxy ? parseProxy(ctx.region.proxy) : { ok: false, rules: '' };
  const proxyKey = parsed.ok && parsed.rules ? parsed.rules : 'system';
  if (proxyKey !== proxyKeyApplied) {
    proxyKeyApplied = proxyKey;
    const cfg =
      proxyKey === 'system'
        ? { mode: 'system' }
        : { proxyRules: proxyKey, proxyBypassRules: '<local>' };
    await aiSession.setProxy(cfg).catch(() => {});
  }
  return (url, init) =>
    aiSession.fetch(url, {
      ...init,
      credentials: 'omit',
      cache: 'no-store',
    });
}

async function testConnection() {
  const cfg = readConfig();
  const apiKey = readApiKey();
  testStatus = { state: 'loading', text: 'Проверяю…' };
  publish();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const fetchFn = await getOutboundFetch(cfg);
    const res = await completeTurn({
      config: cfg,
      apiKey,
      systemPrompt: 'Reply with OK.',
      messages: [{ role: 'user', content: 'Say OK' }],
      tools: [],
      fetchFn,
      signal: controller.signal,
      retries: 1,
    });
    const text = `Подключено (${cfg.model})`;
    testStatus = { state: 'done', text };
    if (mood === 'error') {
      mood = 'normal';
      lastError = '';
    }
    logger.info('ai-agent', 'connection test ok', { provider: cfg.provider, model: cfg.model });
    publish();
    toast('Подключение к ИИ работает');
    return { ok: true, reply: res.text || 'OK', text };
  } catch (err) {
    const msg =
      err?.name === 'AbortError' ? 'Таймаут ответа (>20 с)' : err?.message || 'Ошибка подключения';
    testStatus = { state: 'error', text: msg };
    logger.warn('ai-agent', 'connection test failed', { provider: cfg.provider, error: msg });
    publish();
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function refreshModels() {
  const cfg = readConfig();
  const apiKey = readApiKey();
  modelsStatus = { state: 'loading', text: 'Загружаю…' };
  publish();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const fetchFn = await getOutboundFetch(cfg);
    const list = await fetchModels({ config: cfg, apiKey, fetchFn, signal: controller.signal });
    availableModels = list;
    modelsStatus = { state: 'done', text: `Найдено: ${list.length}` };
    logger.info('ai-agent', 'models loaded', { provider: cfg.provider, count: list.length });
    publish();
    return { ok: true, models: list };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? 'Таймаут' : err?.message || 'Не удалось загрузить';
    modelsStatus = { state: 'error', text: msg };
    logger.warn('ai-agent', 'models fetch failed', { provider: cfg.provider, error: msg });
    publish();
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

function stepLabel(toolName, args = {}) {
  switch (toolName) {
    case 'get_app_context':
      return 'Читаю состояние клиента';
    case 'inspect_visual':
      return args.target === 'video_frame' ? 'Смотрю кадр видео' : 'Смотрю экран TikTok';
    case 'agent_memory': {
      const labels = {
        list: 'Читаю память',
        save: 'Запоминаю предпочтение',
        delete: 'Удаляю из памяти',
        clear: 'Очищаю память',
      };
      return labels[args.action] || 'Работа с памятью';
    }
    case 'watch_stats_and_downloads': {
      const labels = {
        get_stats: 'Читаю статистику просмотров',
        list_downloads: 'Смотрю список загрузок',
        open_download: 'Открываю файл загрузки',
        pause_download: 'Ставлю загрузку на паузу',
        resume_download: 'Возобновляю загрузку',
        cancel_download: 'Отменяю загрузку',
        clear_finished_downloads: 'Очищаю завершённые загрузки',
      };
      return labels[args.action] || 'Статистика и загрузки';
    }
    case 'tiktok_interact': {
      const labels = {
        like: 'Ставлю лайк',
        unlike: 'Снимаю лайк',
        toggle_like: 'Переключаю лайк',
        favorite: 'Добавляю в избранное',
        unfavorite: 'Убираю из избранного',
        follow: 'Подписываюсь на автора',
        unfollow: 'Отписываюсь от автора',
        open_comments: 'Открываю комментарии',
        read_comments: 'Читаю комментарии',
        post_comment: 'Готовлю комментарий',
        copy_link: 'Копирую ссылку',
        open_author: 'Открываю профиль автора',
        read_page: 'Читаю элементы страницы',
        read_feed_items: 'Читаю список роликов',
        read_subtitles: 'Читаю субтитры',
      };
      return labels[args.action] || 'Действие на странице';
    }
    case 'tiktok_search':
      return `Поиск: ${String(args.query || '').slice(0, 32)}`;
    case 'tiktok_navigate':
      return `Переход: ${args.target || args.username || args.action || 'страница'}`;
    case 'manage_tabs':
      return 'Управление вкладками';
    case 'control_player':
      return `Плеер: ${args.action || 'команда'}`;
    case 'configure_settings':
      return 'Меняю настройки';
    case 'customize_ui':
      if (args.action === 'list_components' || args.action === 'list_topbar_buttons') {
        return 'Смотрю компоненты интерфейса';
      }
      if (args.action === 'reset_component') return 'Сбрасываю оформление';
      if (args.action === 'set_custom_theme') return 'Меняю цвета темы';
      if (args.action === 'set_rainbow_theme') return 'Настраиваю переливание цветов';
      if (args.action === 'set_ui_font') return 'Меняю шрифт интерфейса';
      if (
        args.action === 'add_topbar_button' ||
        args.action === 'update_topbar_button' ||
        args.action === 'remove_topbar_button'
      ) {
        return 'Настраиваю кнопки полосы';
      }
      return 'Настраиваю компонент интерфейса';
    case 'download_current_video':
      return 'Скачиваю видео';
    case 'library_and_notes':
      return 'Работа с библиотекой';
    case 'chat_action':
      return 'Работа с чатом';
    case 'app_actions':
      return 'Открываю раздел клиента';
    case 'bundle_tools':
      if (args.action === 'list_catalog') return 'Смотрю каталог плагинов';
      if (args.action === 'install_from_catalog') return 'Готовлю установку из каталога';
      if (args.action === 'export_plugin_package') return 'Упаковываю плагин (.octoplugin)';
      if (args.action === 'export_bundle') return 'Экспортирую сборку';
      return 'Собираю и применяю сборку';
    case 'plugin_tools':
      if (args.action === 'get_docs') return 'Изучаю API плагинов';
      if (args.action === 'diagnose') return 'Проверяю работу плагина';
      if (args.action === 'create_or_update') return 'Собираю плагин';
      if (args.action === 'patch_file') {
        return `Правлю файл ${String(args.file || 'плагина').slice(0, 28)}`;
      }
      if (args.action === 'trigger_action') return 'Запускаю плагин';
      return 'Управление плагинами';
    default:
      if (typeof toolName === 'string' && toolName.startsWith('plugin__')) {
        return `Плагин: ${toolName.slice('plugin__'.length)}`;
      }
      return toolName;
  }
}

function summarizeStepResult(result) {
  if (!result || typeof result !== 'object') return '';
  if (result.requiresConfirmation) {
    return result.summary || result.title || 'Требуется подтверждение';
  }
  if (result.ok === false) return String(result.error || 'Ошибка').slice(0, 140);
  if (result.mode && result.width) return `${result.width}×${result.height}`;
  if (typeof result.count === 'number') return `Найдено: ${result.count}`;
  if (result.plugin?.name) return `${result.plugin.name} v${result.plugin.version || ''}`.trim();
  if (result.exported?.filename) return result.exported.filename;
  if (result.memory?.text) return result.memory.text.slice(0, 80);
  return '';
}

function trimActiveThreadHistory(thread) {
  if (thread.messages.length > MAX_CHAT_HISTORY) {
    thread.messages = thread.messages.slice(-MAX_CHAT_HISTORY);
  }
  thread.llmConversation = trimConversation(thread.llmConversation, {
    maxMessages: MAX_CHAT_HISTORY * 2,
    keepImagesLastTurns: 2,
  });
}

function sanitizeConfirmationCard(confirmId, res) {
  return {
    id: confirmId,
    kind: res.kind,
    status: 'pending',
    title: res.title || 'Подтвердите действие',
    summary: res.summary || '',
    detail: res.detail || '',
    permissions: Array.isArray(res.permissions) ? res.permissions : [],
    hosts: Array.isArray(res.hosts) ? res.hosts : [],
    files: Array.isArray(res.files) ? res.files : [],
    error: '',
    fixPluginId: '',
  };
}

function addUsage(acc, next) {
  if (!next) return acc;
  return {
    inputTokens: (acc?.inputTokens || 0) + (next.inputTokens || 0),
    outputTokens: (acc?.outputTokens || 0) + (next.outputTokens || 0),
    totalTokens: (acc?.totalTokens || 0) + (next.totalTokens || 0),
  };
}

function createStepAbortController(parentSignal, timeoutMs) {
  const stepCtrl = new AbortController();
  const onParentAbort = () => stepCtrl.abort(parentSignal.reason || new Error('stopped'));
  if (parentSignal.aborted) {
    onParentAbort();
  } else {
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => stepCtrl.abort(new Error('timeout')), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  return {
    controller: stepCtrl,
    cleanup() {
      clearTimeout(timer);
      parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

function normalizeUserChatImages(rawImages) {
  if (!Array.isArray(rawImages) || !rawImages.length) return [];
  const budget = { left: 4 * 1024 * 1024 };
  const out = [];
  for (const raw of rawImages) {
    if (out.length >= 3) break;
    const parsed = normalizePluginImageItem(raw, budget);
    if (parsed) {
      out.push({
        mimeType: parsed.mimeType,
        base64: parsed.base64,
        dataUrl: `data:${parsed.mimeType};base64,${parsed.base64}`,
      });
    }
  }
  return out;
}

async function runAgentLoop({ thread, assistantMsg, cfg, apiKey }) {
  const startedAt = Date.now();
  activeBusy = true;
  mood = 'writing';
  lastError = '';
  const controller = new AbortController();
  activeController = controller;
  const totalTimer = setTimeout(() => controller.abort(new Error('timeout')), TOTAL_TIMEOUT_MS);
  if (typeof totalTimer.unref === 'function') totalTimer.unref();
  publish();

  let totalUsage = null;

  const streamTurnLive = async ({ systemPrompt, messages, tools, allowTools = true, fetchFn }) => {
    const stepScope = createStepAbortController(controller.signal, STEP_TIMEOUT_MS);
    let streamedText = '';
    let lastEmitAt = 0;
    let pendingTimer = null;

    const flushStream = () => {
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      lastEmitAt = Date.now();
      assistantMsg.text = streamedText;
      emitStream(thread.id, assistantMsg.id, streamedText, true);
    };

    try {
      const turn = await streamTurn({
        config: cfg,
        apiKey,
        systemPrompt,
        messages,
        tools,
        allowTools,
        fetchFn,
        signal: stepScope.controller.signal,
        onDelta: (delta) => {
          if (!delta) return;
          streamedText += delta;
          const now = Date.now();
          if (now - lastEmitAt >= STREAM_THROTTLE_MS) {
            flushStream();
          } else if (!pendingTimer) {
            pendingTimer = setTimeout(flushStream, STREAM_THROTTLE_MS);
            if (typeof pendingTimer.unref === 'function') pendingTimer.unref();
          }
        },
      });
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      if (turn.usage) totalUsage = addUsage(totalUsage, turn.usage);
      return turn;
    } finally {
      if (pendingTimer) clearTimeout(pendingTimer);
      stepScope.cleanup();
    }
  };

  try {
    const fetchFn = await getOutboundFetch(cfg);
    let finalReply = '';
    let preparedConfirmation = null;

    for (let step = 0; step < MAX_TOOL_STEPS; step += 1) {
      if (controller.signal.aborted) throw new Error('Остановлено пользователем');
      const sysPrompt = buildSystemPrompt(cfg);
      const aiTools = getAiTools();
      const pluginTools = require('./plugins').getAiTools?.() || [];
      const turnTools = pluginTools.length
        ? [...aiTools.TOOL_DEFINITIONS, ...pluginTools]
        : aiTools.TOOL_DEFINITIONS;
      const safeMessages = trimConversation(thread.llmConversation, {
        maxMessages: MAX_CHAT_HISTORY * 2,
        keepImagesLastTurns: 2,
      });

      const turn = await streamTurnLive({
        systemPrompt: sysPrompt,
        messages: safeMessages,
        tools: turnTools,
        allowTools: true,
        fetchFn,
      });

      if (!turn.toolCalls || turn.toolCalls.length === 0) {
        finalReply = turn.text || 'Готово!';
        thread.llmConversation.push({ role: 'assistant', content: finalReply });
        break;
      }

      // Если перед вызовом инструмента пришёл предварительный текст, очищаем его из пузыря,
      // чтобы финальный ответ после инструментов стримился чисто.
      if (assistantMsg.text) {
        assistantMsg.text = '';
        emitStream(thread.id, assistantMsg.id, '', true);
      }

      thread.llmConversation.push({
        role: 'assistant',
        content: turn.text || '',
        toolCalls: turn.toolCalls,
      });

      const canRunParallel =
        turn.toolCalls.length > 1 &&
        turn.toolCalls.every(
          (tc) =>
            !(typeof tc.name === 'string' && tc.name.startsWith('plugin__')) &&
            aiTools.isToolParallelSafe(tc.name, tc.args),
        );

      const stepEntries = turn.toolCalls.map((tc) => {
        const entry = {
          label: stepLabel(tc.name, tc.args),
          tool: tc.name,
          status: 'running',
          detail: '',
          durationMs: 0,
        };
        assistantMsg.steps.push(entry);
        return entry;
      });
      publish();

      const runOneTool = async (tc, stepEntry) => {
        const t0 = Date.now();
        let result;
        try {
          if (typeof tc.name === 'string' && tc.name.startsWith('plugin__')) {
            result = await require('./plugins').invokeAiTool(tc.name, tc.args);
          } else {
            result = await aiTools.executeTool(tc.name, tc.args, {
              confirmActions: cfg.confirmActions,
            });
          }
        } catch (err) {
          result = { ok: false, error: err?.message || 'Ошибка инструмента' };
        }
        stepEntry.durationMs = Math.max(1, Date.now() - t0);
        stepEntry.status = result?.ok === false ? 'error' : 'done';
        stepEntry.detail = summarizeStepResult(result);
        return result;
      };

      let results;
      if (canRunParallel) {
        results = await Promise.all(
          turn.toolCalls.map((tc, idx) => runOneTool(tc, stepEntries[idx])),
        );
      } else {
        results = [];
        for (let idx = 0; idx < turn.toolCalls.length; idx += 1) {
          if (controller.signal.aborted) throw new Error('Остановлено пользователем');
          const res = await runOneTool(turn.toolCalls[idx], stepEntries[idx]);
          results.push(res);
          publish();
        }
      }

      const attachedImages = [];

      for (let idx = 0; idx < turn.toolCalls.length; idx += 1) {
        const tc = turn.toolCalls[idx];
        const result = results[idx];

        if (result?._attachImage?.base64 && result?._attachImage?.mimeType) {
          attachedImages.push({
            mimeType: result._attachImage.mimeType,
            base64: result._attachImage.base64,
          });
        }

        if (result?.requiresConfirmation) {
          if (preparedConfirmation) {
            thread.llmConversation.push({
              role: 'tool',
              toolCallId: tc.id,
              name: tc.name,
              content: JSON.stringify({
                ok: false,
                skipped: true,
                note: 'Карточка подтверждения уже показана пользователю.',
              }),
            });
          } else {
            preparedConfirmation = result;
            const confirmId = crypto.randomUUID();
            pendingConfirmations.set(confirmId, { ...result, threadId: thread.id });
            assistantMsg.confirmation = sanitizeConfirmationCard(confirmId, result);
            const llmToolResult = {
              ok: true,
              requiresConfirmation: true,
              title: result.title,
              summary: result.summary,
              note: 'Карточка подтверждения показана пользователю в окне Окти.',
            };
            thread.llmConversation.push({
              role: 'tool',
              toolCallId: tc.id,
              name: tc.name,
              content: JSON.stringify(llmToolResult),
            });
          }
        } else {
          thread.llmConversation.push({
            role: 'tool',
            toolCallId: tc.id,
            name: tc.name,
            content: aiTools.sanitizeToolResultForLlm(result),
          });
        }
      }

      if (attachedImages.length) {
        thread.llmConversation.push({
          role: 'user',
          content: '[Система] Вот запрошенный снимок экрана для визуального анализа.',
          images: attachedImages.slice(0, 2),
        });
      }
      publish();

      if (preparedConfirmation) {
        const summaryMessages = trimConversation(thread.llmConversation, {
          maxMessages: MAX_CHAT_HISTORY * 2,
          keepImagesLastTurns: 2,
        });
        const summaryTurn = await streamTurnLive({
          systemPrompt: buildSystemPrompt(cfg),
          messages: summaryMessages,
          tools: [],
          allowTools: false,
          fetchFn,
        });
        finalReply = summaryTurn.text || 'Готово! Нажмите «Подтвердить» в карточке ниже.';
        thread.llmConversation.push({ role: 'assistant', content: finalReply });
        break;
      }

      if (step === MAX_TOOL_STEPS - 1 && !finalReply) {
        finalReply = turn.text || 'Действия выполнены.';
        thread.llmConversation.push({ role: 'assistant', content: finalReply });
      }
    }

    assistantMsg.text = finalReply;
    assistantMsg.durationMs = Math.max(1, Date.now() - startedAt);
    if (totalUsage) assistantMsg.usage = totalUsage;
    mood = 'normal';
    lastError = '';
    activeBusy = false;
    activeController = null;
    trimActiveThreadHistory(thread);
    aiStore.touchActiveThread();
    emitStream(thread.id, assistantMsg.id, finalReply, false);
    publish();
    logger.info('ai-agent', 'turn completed', {
      durationMs: assistantMsg.durationMs,
      steps: assistantMsg.steps.length,
      tokens: totalUsage?.totalTokens || 0,
    });
    return { ok: true, reply: finalReply };
  } catch (err) {
    const aborted = controller.signal.aborted || err?.name === 'AbortError';
    const isTimeout = controller.signal.reason?.message === 'timeout' || err?.message === 'timeout';
    const msg = isTimeout
      ? 'Таймаут ожидания ответа от модели'
      : aborted
        ? 'Запрос остановлен'
        : err?.message || 'Не удалось получить ответ от модели';
    // Помечаем незавершённые running-шаги как ошибочные.
    for (const s of assistantMsg.steps) {
      if (s && typeof s === 'object' && s.status === 'running') {
        s.status = 'error';
      }
    }
    assistantMsg.error = msg;
    assistantMsg.text = assistantMsg.text || msg;
    assistantMsg.durationMs = Math.max(1, Date.now() - startedAt);
    if (totalUsage) assistantMsg.usage = totalUsage;
    mood = aborted && !isTimeout ? 'normal' : 'error';
    lastError = mood === 'error' ? msg : '';
    activeBusy = false;
    activeController = null;
    trimActiveThreadHistory(thread);
    aiStore.touchActiveThread();
    emitStream(thread.id, assistantMsg.id, assistantMsg.text, false);
    logger.warn('ai-agent', 'turn failed', { aborted, isTimeout, error: msg });
    publish();
    return { ok: false, error: msg };
  } finally {
    clearTimeout(totalTimer);
  }
}

async function sendMessage(rawInput) {
  const payload =
    rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
      ? rawInput
      : { text: rawInput };
  const rawText = typeof payload.text === 'string' ? payload.text.trim() : '';
  const attachedImages = normalizeUserChatImages(payload.images);

  if (!rawText && !attachedImages.length) {
    return { ok: false, error: 'Введите сообщение для Окти' };
  }
  if (activeBusy) return { ok: false, error: 'Окти уже отвечает на предыдущий запрос' };

  const cfg = readConfig();
  if (!cfg.enabled) {
    return { ok: false, error: 'Включите ИИ-агента в экспериментальных настройках' };
  }

  const apiKey = readApiKey();
  const preset = getPreset(cfg.provider);
  if (
    preset.requiresKey &&
    !apiKey &&
    !/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])/i.test(cfg.baseUrl)
  ) {
    mood = 'error';
    lastError = 'Привяжите API-ключ провайдера в настройках агента';
    publish();
    return { ok: false, error: lastError };
  }

  const text = rawText || 'Что на этом изображении?';
  const thread = aiStore.getActiveThread();
  const userMsg = {
    id: crypto.randomUUID(),
    role: 'user',
    text,
    ...(attachedImages.length
      ? {
          images: attachedImages.map((img) => ({
            mimeType: img.mimeType,
            dataUrl: img.dataUrl,
          })),
        }
      : {}),
    at: Date.now(),
  };
  const assistantMsg = {
    id: crypto.randomUUID(),
    role: 'assistant',
    text: '',
    steps: [],
    confirmation: null,
    error: '',
    usage: null,
    durationMs: 0,
    at: Date.now(),
  };

  thread.messages.push(userMsg, assistantMsg);
  thread.llmConversation.push({
    role: 'user',
    content: text,
    ...(attachedImages.length
      ? {
          images: attachedImages.map((img) => ({
            mimeType: img.mimeType,
            base64: img.base64,
          })),
        }
      : {}),
  });
  trimActiveThreadHistory(thread);
  aiStore.touchActiveThread();

  return runAgentLoop({ thread, assistantMsg, cfg, apiKey });
}

async function regenerateLast(targetMessageId = '') {
  if (activeBusy) return { ok: false, error: 'Окти уже отвечает на предыдущий запрос' };
  const cfg = readConfig();
  if (!cfg.enabled) {
    return { ok: false, error: 'Включите ИИ-агента в экспериментальных настройках' };
  }
  const apiKey = readApiKey();
  const preset = getPreset(cfg.provider);
  if (
    preset.requiresKey &&
    !apiKey &&
    !/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])/i.test(cfg.baseUrl)
  ) {
    mood = 'error';
    lastError = 'Привяжите API-ключ провайдера в настройках агента';
    publish();
    return { ok: false, error: lastError };
  }

  const thread = aiStore.getActiveThread();
  const msgs = thread.messages;
  if (!msgs.length) return { ok: false, error: 'Нечего повторять' };

  let assistIdx = msgs.length - 1;
  if (targetMessageId) {
    const found = msgs.findIndex((m) => m.id === targetMessageId && m.role === 'assistant');
    if (found >= 0) assistIdx = found;
  }
  if (msgs[assistIdx]?.role !== 'assistant') {
    return { ok: false, error: 'Выберите ответ Окти для повтора' };
  }
  const userIdx = assistIdx - 1;
  if (userIdx < 0 || msgs[userIdx]?.role !== 'user') {
    return { ok: false, error: 'Исходный запрос не найден' };
  }

  const prevUser = msgs[userIdx];
  // Отрезаем удаляемый ответ и всё после него, пересобираем llmConversation до этого user-сообщения.
  thread.messages = msgs.slice(0, userIdx + 1);
  thread.llmConversation = rebuildLlmFromUiMessages(thread.messages);

  const assistantMsg = {
    id: crypto.randomUUID(),
    role: 'assistant',
    text: '',
    steps: [],
    confirmation: null,
    error: '',
    usage: null,
    durationMs: 0,
    at: Date.now(),
  };
  thread.messages.push(assistantMsg);
  logger.info('ai-agent', 'regenerate message', { threadId: thread.id, userMsgId: prevUser.id });
  return runAgentLoop({ thread, assistantMsg, cfg, apiKey });
}

function rebuildLlmFromUiMessages(uiMessages = []) {
  const out = [];
  for (const m of uiMessages) {
    if (!m) continue;
    if (m.role === 'user') {
      const imgs = normalizeUserChatImages(m.images);
      out.push({
        role: 'user',
        content: m.text || '',
        ...(imgs.length
          ? { images: imgs.map((i) => ({ mimeType: i.mimeType, base64: i.base64 })) }
          : {}),
      });
    } else if (m.role === 'assistant' && m.text) {
      out.push({ role: 'assistant', content: m.text });
    }
  }
  return out;
}

async function editUserMessage(messageId, newText) {
  if (activeBusy) return { ok: false, error: 'Окти уже отвечает на предыдущий запрос' };
  const clean = typeof newText === 'string' ? newText.trim() : '';
  if (!clean) return { ok: false, error: 'Введите текст сообщения' };
  const thread = aiStore.getActiveThread();
  const idx = thread.messages.findIndex((m) => m.id === messageId && m.role === 'user');
  if (idx < 0) return { ok: false, error: 'Сообщение не найдено' };

  const oldImages = thread.messages[idx].images || [];
  thread.messages = thread.messages.slice(0, idx);
  thread.llmConversation = rebuildLlmFromUiMessages(thread.messages);
  aiStore.touchActiveThread();
  logger.info('ai-agent', 'edit user message', { threadId: thread.id, idx });
  return sendMessage({ text: clean, images: oldImages });
}

function stopActive() {
  if (!activeController) return { ok: true, stopped: false };
  try {
    activeController.abort(new Error('stopped'));
  } catch {
    /* уже остановлен */
  }
  activeBusy = false;
  activeController = null;
  mood = 'normal';
  publish();
  return { ok: true, stopped: true };
}

function clearChat() {
  stopActive();
  const active = aiStore.getActiveThread();
  for (const [cid, item] of pendingConfirmations.entries()) {
    if (item.threadId === active.id) pendingConfirmations.delete(cid);
  }
  aiStore.clearActiveThread();
  mood = 'normal';
  lastError = '';
  logger.info('ai-agent', 'chat cleared', { threadId: active.id });
  publish();
  return { ok: true };
}

function newThread() {
  if (activeBusy) return { ok: false, error: 'Дождитесь завершения ответа Окти' };
  const created = aiStore.createThread();
  mood = 'normal';
  lastError = '';
  logger.info('ai-agent', 'thread created', { threadId: created.id });
  publish();
  return { ok: true, threadId: created.id };
}

function switchThread(id) {
  if (activeBusy) return { ok: false, error: 'Дождитесь завершения ответа Окти' };
  const switched = aiStore.switchThread(String(id || ''));
  if (!switched) return { ok: false, error: 'Диалог не найден' };
  mood = 'normal';
  lastError = '';
  logger.info('ai-agent', 'thread switched', { threadId: switched.id });
  publish();
  return { ok: true, threadId: switched.id };
}

function deleteThread(id) {
  if (activeBusy) return { ok: false, error: 'Дождитесь завершения ответа Окти' };
  const cleanId = String(id || '');
  const ok = aiStore.deleteThread(cleanId);
  if (!ok) return { ok: false, error: 'Диалог не найден' };
  for (const [cid, item] of pendingConfirmations.entries()) {
    if (item.threadId === cleanId) pendingConfirmations.delete(cid);
  }
  mood = 'normal';
  lastError = '';
  logger.info('ai-agent', 'thread deleted', { threadId: cleanId });
  publish();
  return { ok: true };
}

function renameThread(id, title) {
  const ok = aiStore.renameThread(String(id || ''), title);
  if (!ok) return { ok: false, error: 'Не удалось переименовать диалог' };
  publish();
  return { ok: true };
}

async function captureFrameForComposer(mode = 'viewport') {
  const shot = await getAiTools().captureCurrentFrame({ mode, maxWidth: 1200, quality: 80 });
  if (!shot.ok) return shot;
  logger.info('ai-agent', 'composer frame captured', {
    mode: shot.mode,
    width: shot.width,
    height: shot.height,
  });
  return {
    ok: true,
    mode: shot.mode,
    width: shot.width,
    height: shot.height,
    mimeType: shot.mimeType,
    dataUrl: shot.dataUrl,
  };
}

function findMessageWithConfirm(confirmId) {
  const active = aiStore.getActiveThread();
  return (
    (active.messages || []).find((m) => m.confirmation && m.confirmation.id === confirmId) || null
  );
}

async function confirmAction(confirmId) {
  if (activeBusy) {
    return { ok: false, error: 'Дождитесь завершения ответа Окти' };
  }
  const pending = pendingConfirmations.get(confirmId);
  const msg = findMessageWithConfirm(confirmId);
  if (!pending || !msg) {
    return { ok: false, error: 'Карточка подтверждения уже устарела' };
  }

  const thread = aiStore.getActiveThread();
  msg.confirmation.status = 'running';
  mood = 'writing';
  publish();

  try {
    const startedAt = Date.now();
    const aiTools = getAiTools();
    const res = await aiTools.executeConfirmation(pending);
    pendingConfirmations.delete(confirmId);
    if (!res?.ok) {
      msg.confirmation.status = 'error';
      msg.confirmation.error = res?.error || 'Не удалось выполнить действие';
      mood = 'error';
      lastError = msg.confirmation.error;
      thread.llmConversation.push({
        role: 'user',
        content: `[Система] Подтверждённое действие «${msg.confirmation.title}» завершилось ошибкой: ${msg.confirmation.error}`,
      });
      trimActiveThreadHistory(thread);
      aiStore.touchActiveThread();
      publish();
      return { ok: false, error: msg.confirmation.error };
    }

    if (pending.kind === 'plugin_install' && res.record) {
      if (res.record.enabled) {
        const runtime = await aiTools.verifyInstalledPluginRuntime(res.record.id, { startedAt });
        if (runtime.lastError || !runtime.active) {
          const reason = runtime.lastError || 'не удалось активировать плагин';
          msg.confirmation.status = 'error';
          msg.confirmation.error = `Плагин установлен, но возникла ошибка при запуске: ${reason}`;
          msg.confirmation.fixPluginId = res.record.id;
          mood = 'error';
          lastError = msg.confirmation.error;
          thread.llmConversation.push({
            role: 'user',
            content:
              `[Система] Пользователь подтвердил установку плагина "${res.record.id}", ` +
              `но при запуске возникла ошибка: ${reason}` +
              (runtime.logs.length ? ` Логи: ${runtime.logs.slice(-5).join(' | ')}` : ''),
          });
          trimActiveThreadHistory(thread);
        } else {
          msg.confirmation.status = 'done';
          msg.confirmation.fixPluginId = '';
          mood = 'normal';
          lastError = '';
          const parts = ['установлен и включён'];
          if (runtime.toolbarButtons > 0) {
            parts.push(`кнопок в полосе: ${runtime.toolbarButtons}`);
          }
          if (runtime.commands > 0) {
            parts.push(`команд: ${runtime.commands}`);
          }
          msg.confirmation.summary = `${res.record.name} v${res.record.version} — ${parts.join(' · ')}`;
          thread.llmConversation.push({
            role: 'user',
            content: `[Система] Пользователь подтвердил установку плагина "${res.record.id}" v${res.record.version}. Плагин активен (${parts.join(', ')}).`,
          });
          trimActiveThreadHistory(thread);
        }
      } else {
        msg.confirmation.status = 'done';
        msg.confirmation.fixPluginId = '';
        mood = 'normal';
        lastError = '';
        msg.confirmation.summary = `${res.record.name} v${res.record.version} — установлен (выключен)`;
        thread.llmConversation.push({
          role: 'user',
          content: `[Система] Пользователь подтвердил установку плагина "${res.record.id}" v${res.record.version} (установлен выключенным).`,
        });
        trimActiveThreadHistory(thread);
      }
    } else {
      msg.confirmation.status = 'done';
      mood = 'normal';
      lastError = '';
      thread.llmConversation.push({
        role: 'user',
        content: `[Система] Пользователь подтвердил и выполнил «${msg.confirmation.title}».`,
      });
      trimActiveThreadHistory(thread);
    }
    aiStore.touchActiveThread();
    publish();
    return { ok: true, result: res };
  } catch (err) {
    pendingConfirmations.delete(confirmId);
    msg.confirmation.status = 'error';
    msg.confirmation.error = err?.message || 'Ошибка выполнения';
    mood = 'error';
    lastError = msg.confirmation.error;
    aiStore.touchActiveThread();
    publish();
    return { ok: false, error: msg.confirmation.error };
  }
}

function rejectAction(confirmId) {
  pendingConfirmations.delete(confirmId);
  const msg = findMessageWithConfirm(confirmId);
  if (msg && msg.confirmation) {
    const thread = aiStore.getActiveThread();
    msg.confirmation.status = 'rejected';
    thread.llmConversation.push({
      role: 'user',
      content: `[Система] Пользователь отменил действие «${msg.confirmation.title}». Не повторяй его без новой просьбы.`,
    });
    trimActiveThreadHistory(thread);
    aiStore.touchActiveThread();
    publish();
  }
  return { ok: true };
}

async function fixPlugin(payload = {}) {
  if (activeBusy) {
    return { ok: false, error: 'Дождитесь завершения ответа Окти' };
  }
  const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
  if (!id) {
    return { ok: false, error: 'Не указан id плагина для починки' };
  }
  const errText =
    typeof payload?.error === 'string' && payload.error.trim()
      ? payload.error.trim().slice(0, 300)
      : 'ошибка при запуске';
  return sendMessage(
    `Почини плагин ${id}: при запуске возникла ошибка «${errText}». ` +
      `Сначала вызови read_files и diagnose для этого плагина, исправь ошибку (через patch_file или create_or_update с updateExisting: true).`,
  );
}

function getPluginAiStatus() {
  const cfg = readConfig();
  const apiKey = readApiKey();
  const preset = getPreset(cfg.provider);
  const available = Boolean(
    cfg.enabled && cfg.baseUrl && cfg.model && (!preset.requiresKey || apiKey),
  );
  return {
    available,
    enabled: Boolean(cfg.enabled),
    provider: cfg.provider || '',
    model: cfg.model || '',
  };
}

const ALLOWED_PLUGIN_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const MAX_PLUGIN_IMAGE_BYTES = 4 * 1024 * 1024;

function normalizePluginImageItem(raw, budget, depth = 0) {
  if (!raw || budget.left <= 0 || depth > 3) return null;
  let mimeType = 'image/png';
  let base64 = '';
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const maxB64 = Math.ceil((budget.left * 4) / 3) + 64;
    if (trimmed.length > maxB64) return null;
    const m = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(trimmed);
    if (!m) return null;
    mimeType = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
    base64 = m[2];
  } else if (raw instanceof Uint8Array || Buffer.isBuffer(raw) || raw instanceof ArrayBuffer) {
    const byteLength = raw.byteLength;
    if (byteLength <= 0 || byteLength > budget.left) return null;
    const buf =
      raw instanceof ArrayBuffer
        ? Buffer.from(raw)
        : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
    budget.left -= byteLength;
    return { mimeType, base64: buf.toString('base64') };
  } else if (typeof raw === 'object') {
    if (typeof raw.dataUrl === 'string') {
      return normalizePluginImageItem(raw.dataUrl, budget, depth + 1);
    }
    const mt = String(raw.mimeType || 'image/png').toLowerCase();
    mimeType = mt === 'image/jpg' ? 'image/jpeg' : mt;
    if (!ALLOWED_PLUGIN_IMAGE_MIME.has(mimeType)) return null;
    if (typeof raw.base64 === 'string') {
      const cleaned = raw.base64.trim();
      const maxB64 = Math.ceil((budget.left * 4) / 3) + 8;
      if (!cleaned || cleaned.length > maxB64 || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) return null;
      base64 = cleaned;
    } else if (raw.bytes) {
      const parsed = normalizePluginImageItem(raw.bytes, budget, depth + 1);
      if (!parsed) return null;
      return { mimeType, base64: parsed.base64 };
    }
  }
  if (!base64) return null;
  const approxBytes = Math.floor((base64.length * 3) / 4);
  if (approxBytes <= 0 || approxBytes > budget.left) return null;
  budget.left -= approxBytes;
  return { mimeType, base64 };
}

function normalizePluginAiInput(options = {}) {
  const cfg = readConfig();
  const apiKey = readApiKey();
  const preset = getPreset(cfg.provider);
  if (!cfg.enabled) {
    return { ok: false, error: 'ИИ-агент Окти выключен в настройках' };
  }
  if (!cfg.baseUrl || !cfg.model) {
    return { ok: false, error: 'Модель или адрес провайдера ИИ не настроены' };
  }
  if (preset.requiresKey && !apiKey) {
    return { ok: false, error: 'API-ключ для ИИ не настроен' };
  }

  const normalized = [];
  let totalChars = 0;
  const imageBudget = { left: MAX_PLUGIN_IMAGE_BYTES };
  let totalImages = 0;
  const pushMsg = (role, rawContent, rawImages) => {
    const clean = typeof rawContent === 'string' ? rawContent.trim() : '';
    const imgs = [];
    if (role === 'user' && Array.isArray(rawImages)) {
      for (const item of rawImages) {
        if (totalImages >= 4) break;
        const parsedImg = normalizePluginImageItem(item, imageBudget);
        if (parsedImg) {
          imgs.push(parsedImg);
          totalImages += 1;
        }
      }
    }
    if (!clean && !imgs.length) return;
    const remaining = 32 * 1024 - totalChars;
    const sliced = clean && remaining > 0 ? clean.slice(0, remaining) : '';
    totalChars += sliced.length;
    normalized.push({
      role,
      content: sliced || (imgs.length ? 'Analyze image' : ''),
      ...(imgs.length ? { images: imgs } : {}),
    });
  };

  const topImages = Array.isArray(options?.images)
    ? options.images
    : options?.image
      ? [options.image]
      : [];

  if (Array.isArray(options?.messages) && options.messages.length) {
    for (let i = 0; i < Math.min(32, options.messages.length); i += 1) {
      const m = options.messages[i];
      if (!m || typeof m !== 'object') continue;
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      const imgs =
        m.images || (m.image ? [m.image] : i === options.messages.length - 1 ? topImages : []);
      pushMsg(role, m.content, imgs);
    }
  } else if (typeof options?.prompt === 'string' || topImages.length) {
    pushMsg('user', options?.prompt || '', topImages);
  }

  if (!normalized.length) {
    return { ok: false, error: 'Пустой запрос к ИИ' };
  }

  const systemPrompt =
    typeof options?.system === 'string' && options.system.trim()
      ? options.system.trim().slice(0, 4096)
      : 'Отвечай кратко и точно на языке запроса.';
  const timeoutMs = Math.max(3_000, Math.min(60_000, Number(options?.timeoutMs) || 30_000));
  return { ok: true, cfg, apiKey, normalized, systemPrompt, timeoutMs, totalChars };
}

async function completeForPlugin(options = {}) {
  const prep = normalizePluginAiInput(options);
  if (!prep.ok) return prep;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), prep.timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const fetchFn = await getOutboundFetch(prep.cfg);
    const turn = await completeTurn({
      config: prep.cfg,
      apiKey: prep.apiKey,
      systemPrompt: prep.systemPrompt,
      messages: prep.normalized,
      tools: [],
      fetchFn,
      signal: controller.signal,
    });
    logger.info('ai-agent', 'plugin complete ok', {
      provider: prep.cfg.provider,
      model: prep.cfg.model,
      chars: prep.totalChars,
    });
    return {
      ok: true,
      text: String(turn?.text || ''),
      provider: prep.cfg.provider || '',
      model: prep.cfg.model || '',
    };
  } catch (err) {
    logger.warn('ai-agent', 'plugin complete failed', { error: err?.message });
    return {
      ok: false,
      error: err?.message || 'Ошибка запроса к ИИ',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function streamForPlugin(options = {}, onDelta = null, { signal: externalSignal } = {}) {
  const prep = normalizePluginAiInput(options);
  if (!prep.ok) return prep;

  const controller = new AbortController();
  const abortFromExternal = () => controller.abort(new Error('aborted'));
  if (externalSignal) {
    if (externalSignal.aborted) abortFromExternal();
    else if (typeof externalSignal.addEventListener === 'function') {
      externalSignal.addEventListener('abort', abortFromExternal, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(new Error('timeout')), prep.timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const fetchFn = await getOutboundFetch(prep.cfg);
    const turn = await streamTurn({
      config: prep.cfg,
      apiKey: prep.apiKey,
      systemPrompt: prep.systemPrompt,
      messages: prep.normalized,
      fetchFn,
      signal: controller.signal,
      onDelta,
    });
    return {
      ok: true,
      text: String(turn?.text || ''),
      provider: prep.cfg.provider || '',
      model: prep.cfg.model || '',
    };
  } catch (err) {
    logger.warn('ai-agent', 'plugin stream failed', { error: err?.message });
    return {
      ok: false,
      error: err?.message || 'Ошибка потокового запроса к ИИ',
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal && typeof externalSignal.removeEventListener === 'function') {
      externalSignal.removeEventListener('abort', abortFromExternal);
    }
  }
}

async function handleIpc(action, payload = {}) {
  switch (action) {
    case 'config':
      return updateConfig(payload);
    case 'setApiKey':
      return setApiKey(payload?.apiKey ?? payload);
    case 'clearApiKey':
      return clearApiKey();
    case 'testConnection':
      return testConnection();
    case 'fetchModels':
      return refreshModels();
    case 'send':
      return sendMessage(payload);
    case 'stop':
      return stopActive();
    case 'clearChat':
      return clearChat();
    case 'newThread':
      return newThread();
    case 'switchThread':
      return switchThread(payload?.id ?? payload);
    case 'deleteThread':
      return deleteThread(payload?.id ?? payload);
    case 'renameThread':
      return renameThread(payload?.id, payload?.title);
    case 'regenerate':
      return regenerateLast(String(payload?.id ?? ''));
    case 'editMessage':
      return editUserMessage(String(payload?.id ?? ''), payload?.text ?? '');
    case 'captureFrame':
      return captureFrameForComposer(payload?.mode === 'video' ? 'video' : 'viewport');
    case 'saveMemory': {
      const res = aiStore.saveMemory(payload?.text, payload?.category || 'general');
      if (res.ok) publish();
      return res;
    }
    case 'deleteMemory': {
      const res = aiStore.deleteMemory(payload?.id ?? payload);
      if (res.ok) publish();
      return res;
    }
    case 'clearMemories': {
      const res = aiStore.clearMemories();
      publish();
      return res;
    }
    case 'confirm':
      return confirmAction(String(payload?.id ?? payload ?? ''));
    case 'reject':
      return rejectAction(String(payload?.id ?? payload ?? ''));
    case 'fixPlugin':
      return fixPlugin(payload);
    default:
      return { ok: false, error: `Неизвестное действие ИИ-агента: ${action}` };
  }
}

module.exports = {
  sync,
  setEnabled,
  updateConfig,
  setApiKey,
  clearApiKey,
  testConnection,
  refreshModels,
  sendMessage,
  stopActive,
  clearChat,
  newThread,
  switchThread,
  deleteThread,
  renameThread,
  regenerateLast,
  editUserMessage,
  captureFrameForComposer,
  confirmAction,
  rejectAction,
  fixPlugin,
  handleIpc,
  getPluginAiStatus,
  completeForPlugin,
  streamForPlugin,
  buildSystemPrompt,
  SYSTEM_PROMPT,
};
