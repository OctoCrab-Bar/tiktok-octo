'use strict';

const crypto = require('node:crypto');
const { session, safeStorage } = require('electron');
const { ctx, activeContents, pushState, setPopover, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const { parseProxy } = require('./proxy-url');
const pageNetwork = require('./plugins/page-network');
const {
  AI_PROVIDER_PRESETS,
  getPreset,
  validateEndpointUrl,
  maskApiKey,
  normalizeConfig,
  completeTurn,
  streamTurn,
  fetchModels,
} = require('./ai-providers');
const {
  TOOL_DEFINITIONS,
  executeTool,
  executeConfirmation,
  verifyInstalledPluginRuntime,
} = require('./ai-tools');
const logger = require('./logger');

/**
 * ИИ-агент «Окти» в TikTok Octo.
 *
 * Хранит настройки провайдера и зашифрованный API-ключ в main-процессе,
 * ведёт диалог с поддержкой tool calling (управление клиентом, поиск,
 * настройки, скачивание видео, чат, создание и применение плагинов) и
 * отдаёт в renderer только безопасную сводку без сырых секретов.
 */

const MAX_TOOL_STEPS = 10;
const MAX_CHAT_HISTORY = 60;
const REQUEST_TIMEOUT_MS = 90_000;

const SYSTEM_PROMPT = [
  'Ты — Окти (Octi), точный, умный и дружелюбный встроенный ИИ-ассистент десктоп-клиента TikTok Octo.',
  'Отвечай живо, кратко и строго по делу на языке пользователя (обычно на русском).',
  '',
  'Выбор правильного инструмента (СТРОГАЯ ИЕРАРХИЯ):',
  '1) Правки интерфейса самого приложения TikTok Octo (изменить цвет, шрифт, размер, текст, иконку или скрыть кнопку «Настройки»/шапку/элементы оболочки, добавить кнопку в верхнюю полосу, поменять кастомную палитру цветов, радужное переливание или шрифт оболочки) → ВСЕГДА используй `customize_ui` (НИКОГДА не пиши для этого плагин!).',
  '2) Настройки клиента, тема, AMOLED, палитра, косметика, фильтры, фокус, таймер сна, картинка видео, субтитры, плеер → `configure_settings` / `control_player`.',
  '3) Действия на странице TikTok (лайк, избранное, подписка, комментарии, поиск, переходы, вкладки, скачивание, чат) → `tiktok_interact`, `tiktok_search`, `tiktok_navigate`, `manage_tabs`, `download_current_video`, `library_and_notes`, `chat_action`, `app_actions`.',
  '4) Сборки и официальный каталог плагинов → `bundle_tools`.',
  '5) Новые самостоятельные функции (окно-инструмент вроде калькулятора/блокнота/таймера ИЛИ изменения сайта tiktok.com через CSS/скрипт) → `plugin_tools`.',
  '',
  'Железные правила послушания:',
  '1) Всегда делай ровно то, что попросил пользователь — не подменяй просьбу другим действием и не трогай чужие плагины.',
  '2) НИКОГДА не перезаписывай существующий плагин с другой задачей по чужому id: для новой идеи придумывай новый id (например `ai.<slug>`). Перед изменением существующего плагина сначала прочитай его файлы (`read_files`) и обнови с `updateExisting: true`.',
  '3) Перед созданием плагина вызови `plugin_tools(action="get_docs")`, если ещё не читал спецификацию в этом диалоге.',
  '4) Правила написания UI-плагинов:',
  '   - Для инструментов, виджетов и калькуляторов — отдельное окно (`permissions: ["ui:window"]`), кнопка через `octo.ui.toolbar.add({ id, title, icon, run: () => octo.ui.window.open({ id, title, file: "panel.html", width, height }) })`.',
  '   - Базовые API `ui`, `storage`, `notify` встроены по умолчанию — НИКОГДА не включай их в `permissions[]`.',
  '   - Для `icon` в `toolbar.add` используй только пресеты (`download, bolt, star, bookmark, sparkle, camera, music, video, sliders, code, eye, folder, puzzle, heart, bell`) или эмодзи (например `"🧮"`), не выдумывай несуществующие слова.',
  '   - Колбэк клика всегда называется `run`, событие темы — `octo.onThemeChange`, скрипт в `contentScripts` — `file`.',
  '   - `page:css` работает ТОЛЬКО на `tiktok.com` и не может менять оболочку клиента (`#btnPanel` и т. п.).',
  '   - В `panel.html` подключай `<link rel="stylesheet" href="__octo_ui.css" />` и внешний `<script src="panel.js"></script>` (строгий CSP: без inline `<script>` и без `onclick=`).',
  '5) Если инструмент вернул `requiresConfirmation=true`, карточка подтверждения уже показана в чате внизу — просто объясни, что готово, и попроси нажать «Подтвердить» в карточке.',
  '6) Никогда не упоминай в ответе пользователю внутренние технические имена инструментов и полей (`customize_ui`, `tiktok_interact`, `library_and_notes` и т. д.) и не выдумывай несуществующие меню.',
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

  const contextLines = [
    '',
    'Текущее состояние TikTok Octo (живой снимок):',
    `- Страница: ${pageUrl || 'не открыта'}${pageTitle ? ` (${String(pageTitle).slice(0, 80)})` : ''}`,
    `- Тема: режим=${ctx.themeMode || 'dark'}, палитра=${ctx.themePalette || 'octo-lavender'}, AMOLED=${Boolean(ctx.themeAmoled)}`,
    `- Кастомно оформленные компоненты оболочки: ${customizedIds.length ? customizedIds.slice(0, 20).join(', ') : 'нет'}`,
    `- Подтверждение перед плагинами/чатом: ${cfg?.confirmActions !== false ? 'включено' : 'выключено'}`,
    `- Установленные плагины (${pluginsList.length}): ${pluginsList.length ? pluginsList.join('; ') : 'нет'}`,
  ];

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
let chatMessages = [];
let llmConversation = [];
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

function buildStateSnapshot() {
  const cfg = readConfig();
  const apiKey = readApiKey();
  const preset = getPreset(cfg.provider);
  const effectiveModels = availableModels.length ? availableModels : preset.models || [];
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
    messages: chatMessages.map((m) => ({
      ...m,
      steps: Array.isArray(m.steps) ? m.steps.slice() : [],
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
  if (typeof patch.enabled === 'boolean') nextPatch.enabled = patch.enabled;

  const saved = writeConfig(nextPatch);
  testStatus = { state: 'idle', text: '' };
  if (mood === 'error') {
    mood = 'normal';
    lastError = '';
  }
  logger.info('ai-agent', 'config updated', {
    provider: saved.provider,
    protocol: saved.protocol,
    confirmActions: saved.confirmActions,
    useAppProxy: saved.useAppProxy,
  });
  publish();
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
      return 'Управление плагинами';
    default:
      if (typeof toolName === 'string' && toolName.startsWith('plugin__')) {
        return `Плагин: ${toolName.slice('plugin__'.length)}`;
      }
      return toolName;
  }
}

function trimHistory() {
  if (chatMessages.length > MAX_CHAT_HISTORY) {
    chatMessages = chatMessages.slice(-MAX_CHAT_HISTORY);
  }
  if (llmConversation.length > MAX_CHAT_HISTORY * 2) {
    llmConversation = llmConversation.slice(-(MAX_CHAT_HISTORY * 2));
  }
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

async function sendMessage(rawText) {
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (!text) return { ok: false, error: 'Введите сообщение для Окти' };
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

  const userMsg = {
    id: crypto.randomUUID(),
    role: 'user',
    text,
    at: Date.now(),
  };
  const assistantMsg = {
    id: crypto.randomUUID(),
    role: 'assistant',
    text: '',
    steps: [],
    confirmation: null,
    error: '',
    at: Date.now(),
  };

  chatMessages.push(userMsg, assistantMsg);
  llmConversation.push({ role: 'user', content: text });
  trimHistory();

  activeBusy = true;
  mood = 'writing';
  lastError = '';
  const controller = new AbortController();
  activeController = controller;
  const timeout = setTimeout(() => controller.abort(new Error('timeout')), REQUEST_TIMEOUT_MS);
  if (typeof timeout.unref === 'function') timeout.unref();
  publish();

  try {
    const fetchFn = await getOutboundFetch(cfg);
    let finalReply = '';
    let preparedConfirmation = null;

    for (let step = 0; step < MAX_TOOL_STEPS; step += 1) {
      if (controller.signal.aborted) throw new Error('Остановлено пользователем');
      const sysPrompt = buildSystemPrompt(cfg);
      const pluginTools = require('./plugins').getAiTools?.() || [];
      const turnTools = pluginTools.length
        ? [...TOOL_DEFINITIONS, ...pluginTools]
        : TOOL_DEFINITIONS;
      const turn = await completeTurn({
        config: cfg,
        apiKey,
        systemPrompt: sysPrompt,
        messages: llmConversation,
        tools: turnTools,
        fetchFn,
        signal: controller.signal,
      });

      if (!turn.toolCalls || turn.toolCalls.length === 0) {
        finalReply = turn.text || 'Готово!';
        llmConversation.push({ role: 'assistant', content: finalReply });
        break;
      }

      llmConversation.push({
        role: 'assistant',
        content: turn.text || '',
        toolCalls: turn.toolCalls,
      });

      for (const tc of turn.toolCalls) {
        if (controller.signal.aborted) throw new Error('Остановлено пользователем');
        assistantMsg.steps.push(stepLabel(tc.name, tc.args));
        publish();

        let result;
        try {
          if (typeof tc.name === 'string' && tc.name.startsWith('plugin__')) {
            result = await require('./plugins').invokeAiTool(tc.name, tc.args);
          } else {
            result = await executeTool(tc.name, tc.args, {
              confirmActions: cfg.confirmActions,
            });
          }
        } catch (err) {
          result = { ok: false, error: err?.message || 'Ошибка инструмента' };
        }

        if (result?.requiresConfirmation) {
          if (preparedConfirmation) {
            llmConversation.push({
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
            pendingConfirmations.set(confirmId, result);
            assistantMsg.confirmation = sanitizeConfirmationCard(confirmId, result);
            const llmToolResult = {
              ok: true,
              requiresConfirmation: true,
              title: result.title,
              summary: result.summary,
              note: 'Карточка подтверждения показана пользователю в окне Окти.',
            };
            llmConversation.push({
              role: 'tool',
              toolCallId: tc.id,
              name: tc.name,
              content: JSON.stringify(llmToolResult),
            });
          }
        } else {
          llmConversation.push({
            role: 'tool',
            toolCallId: tc.id,
            name: tc.name,
            content: JSON.stringify(result),
          });
        }
        publish();
      }

      if (preparedConfirmation) {
        const summaryTurn = await completeTurn({
          config: cfg,
          apiKey,
          systemPrompt: buildSystemPrompt(cfg),
          messages: llmConversation,
          tools: [],
          fetchFn,
          signal: controller.signal,
          allowTools: false,
        });
        finalReply = summaryTurn.text || 'Готово! Нажмите «Подтвердить» в карточке ниже.';
        llmConversation.push({ role: 'assistant', content: finalReply });
        break;
      }

      if (step === MAX_TOOL_STEPS - 1 && !finalReply) {
        finalReply = turn.text || 'Действия выполнены.';
        llmConversation.push({ role: 'assistant', content: finalReply });
      }
    }

    assistantMsg.text = finalReply;
    mood = 'normal';
    lastError = '';
    activeBusy = false;
    activeController = null;
    trimHistory();
    publish();
    return { ok: true, reply: finalReply };
  } catch (err) {
    const aborted = controller.signal.aborted;
    const msg = aborted
      ? controller.signal.reason?.message === 'timeout'
        ? 'Таймаут ожидания ответа от модели'
        : 'Запрос остановлен'
      : err?.message || 'Не удалось получить ответ от модели';
    assistantMsg.error = msg;
    assistantMsg.text = assistantMsg.text || msg;
    mood = aborted && controller.signal.reason?.message !== 'timeout' ? 'normal' : 'error';
    lastError = mood === 'error' ? msg : '';
    activeBusy = false;
    activeController = null;
    logger.warn('ai-agent', 'turn failed', { aborted, error: msg });
    publish();
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timeout);
  }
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
  chatMessages = [];
  llmConversation = [];
  pendingConfirmations.clear();
  mood = 'normal';
  lastError = '';
  publish();
  return { ok: true };
}

function findMessageWithConfirm(confirmId) {
  return chatMessages.find((m) => m.confirmation && m.confirmation.id === confirmId) || null;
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

  msg.confirmation.status = 'running';
  mood = 'writing';
  publish();

  try {
    const startedAt = Date.now();
    const res = await executeConfirmation(pending);
    pendingConfirmations.delete(confirmId);
    if (!res?.ok) {
      msg.confirmation.status = 'error';
      msg.confirmation.error = res?.error || 'Не удалось выполнить действие';
      mood = 'error';
      lastError = msg.confirmation.error;
      llmConversation.push({
        role: 'user',
        content: `[Система] Подтверждённое действие «${msg.confirmation.title}» завершилось ошибкой: ${msg.confirmation.error}`,
      });
      trimHistory();
      publish();
      return { ok: false, error: msg.confirmation.error };
    }

    if (pending.kind === 'plugin_install' && res.record) {
      if (res.record.enabled) {
        const runtime = await verifyInstalledPluginRuntime(res.record.id, { startedAt });
        if (runtime.lastError || !runtime.active) {
          const reason = runtime.lastError || 'не удалось активировать плагин';
          msg.confirmation.status = 'error';
          msg.confirmation.error = `Плагин установлен, но возникла ошибка при запуске: ${reason}`;
          msg.confirmation.fixPluginId = res.record.id;
          mood = 'error';
          lastError = msg.confirmation.error;
          llmConversation.push({
            role: 'user',
            content:
              `[Система] Пользователь подтвердил установку плагина "${res.record.id}", ` +
              `но при запуске возникла ошибка: ${reason}` +
              (runtime.logs.length ? ` Логи: ${runtime.logs.slice(-5).join(' | ')}` : ''),
          });
          trimHistory();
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
          llmConversation.push({
            role: 'user',
            content: `[Система] Пользователь подтвердил установку плагина "${res.record.id}" v${res.record.version}. Плагин активен (${parts.join(', ')}).`,
          });
          trimHistory();
        }
      } else {
        msg.confirmation.status = 'done';
        msg.confirmation.fixPluginId = '';
        mood = 'normal';
        lastError = '';
        msg.confirmation.summary = `${res.record.name} v${res.record.version} — установлен (выключен)`;
        llmConversation.push({
          role: 'user',
          content: `[Система] Пользователь подтвердил установку плагина "${res.record.id}" v${res.record.version} (установлен выключенным).`,
        });
        trimHistory();
      }
    } else {
      msg.confirmation.status = 'done';
      mood = 'normal';
      lastError = '';
      llmConversation.push({
        role: 'user',
        content: `[Система] Пользователь подтвердил и выполнил «${msg.confirmation.title}».`,
      });
      trimHistory();
    }
    publish();
    return { ok: true, result: res };
  } catch (err) {
    pendingConfirmations.delete(confirmId);
    msg.confirmation.status = 'error';
    msg.confirmation.error = err?.message || 'Ошибка выполнения';
    mood = 'error';
    lastError = msg.confirmation.error;
    publish();
    return { ok: false, error: msg.confirmation.error };
  }
}

function rejectAction(confirmId) {
  pendingConfirmations.delete(confirmId);
  const msg = findMessageWithConfirm(confirmId);
  if (msg && msg.confirmation) {
    msg.confirmation.status = 'rejected';
    llmConversation.push({
      role: 'user',
      content: `[Система] Пользователь отменил действие «${msg.confirmation.title}». Не повторяй его без новой просьбы.`,
    });
    trimHistory();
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
      `Сначала вызови read_files и diagnose для этого плагина, исправь ошибку и обнови плагин с updateExisting: true.`,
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
      return sendMessage(payload?.text ?? payload);
    case 'stop':
      return stopActive();
    case 'clearChat':
      return clearChat();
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
