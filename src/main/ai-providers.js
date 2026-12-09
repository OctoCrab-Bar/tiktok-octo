'use strict';

/**
 * Провайдеры ИИ и унифицированный адаптер протоколов (OpenAI, Anthropic, Gemini).
 *
 * Чистый модуль без зависимостей от Electron-окон, чтобы пресеты, валидацию
 * адресов и преобразование сообщений/инструментов можно было проверять unit-тестами.
 */

const PROTOCOLS = new Set(['openai', 'anthropic', 'gemini']);

const AI_PROVIDER_PRESETS = [
  {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
    requiresKey: true,
    models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini', 'gpt-4o', 'o4-mini'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4.1-mini',
    requiresKey: true,
    models: [
      'openrouter/free',
      'openai/gpt-4.1-mini',
      'anthropic/claude-sonnet-4',
      'google/gemini-2.5-flash',
      'deepseek/deepseek-chat-v3-0324',
    ],
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    requiresKey: true,
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    requiresKey: true,
    models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'groq',
    label: 'Groq',
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true,
    models: ['llama-3.3-70b-versatile', 'qwen-qwq-32b', 'llama-3.1-8b-instant'],
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    protocol: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    requiresKey: true,
    models: ['mistral-small-latest', 'mistral-large-latest'],
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    protocol: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-3-mini',
    requiresKey: true,
    models: ['grok-3-mini', 'grok-3'],
  },
  {
    id: 'ollama',
    label: 'Ollama (локально)',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresKey: false,
    models: ['qwen2.5:7b', 'llama3.2', 'gemma3:12b', 'mistral'],
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (локально)',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false,
    models: ['local-model'],
  },
  {
    id: 'custom',
    label: 'Свой провайдер',
    protocol: 'openai',
    baseUrl: '',
    defaultModel: '',
    requiresKey: true,
    models: [],
  },
];

const PRESET_MAP = new Map(AI_PROVIDER_PRESETS.map((item) => [item.id, item]));

function getPreset(id) {
  return PRESET_MAP.get(String(id || '').trim()) || PRESET_MAP.get('openai');
}

function isLoopbackHost(hostname) {
  const clean = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1';
}

function validateEndpointUrl(rawUrl) {
  const text = String(rawUrl || '').trim();
  if (!text) return { ok: false, error: 'Укажите URL API провайдера', url: '' };
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return { ok: false, error: 'Некорректный URL API', url: '' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Учётные данные в URL API запрещены', url: '' };
  }
  const isLocal = isLoopbackHost(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
    return {
      ok: false,
      error: 'Для удалённого провайдера разрешён только HTTPS (HTTP — только для localhost)',
      url: '',
    };
  }
  const clean = parsed.toString().replace(/\/+$/, '');
  return { ok: true, error: '', url: clean, isLocal };
}

function maskApiKey(rawKey) {
  const key = String(rawKey || '').trim();
  if (!key) return '';
  if (key.length <= 6) return '••••••';
  const tail = key.slice(-4);
  const head = key.length >= 12 && /^[a-z0-9_-]{2,6}-/i.test(key) ? key.slice(0, 4) : '';
  return head ? `${head}••••${tail}` : `••••${tail}`;
}

function normalizeConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const preset = PRESET_MAP.get(String(src.provider || '').trim()) || PRESET_MAP.get('openai');
  const protocol =
    preset.id === 'custom' && PROTOCOLS.has(String(src.protocol || '').trim())
      ? String(src.protocol).trim()
      : preset.protocol;
  const baseUrlRaw =
    typeof src.baseUrl === 'string' && src.baseUrl.trim() ? src.baseUrl.trim() : preset.baseUrl;
  const baseUrlCheck = baseUrlRaw ? validateEndpointUrl(baseUrlRaw) : { ok: false, url: '' };
  const baseUrl = baseUrlCheck.ok ? baseUrlCheck.url : preset.baseUrl;
  const modelRaw = typeof src.model === 'string' ? src.model.trim().slice(0, 160) : '';

  const customInstructions =
    typeof src.customInstructions === 'string' ? src.customInstructions.trim().slice(0, 2000) : '';

  return {
    enabled: src.enabled === true,
    provider: preset.id,
    protocol,
    baseUrl,
    model: modelRaw || preset.defaultModel,
    confirmActions: src.confirmActions !== false,
    useAppProxy: src.useAppProxy === true,
    autoFixPlugins: src.autoFixPlugins !== false,
    customInstructions,
    wideDrawer: src.wideDrawer === true,
  };
}

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 502, 503, 504, 529]);

function isTransientNetworkError(err) {
  if (!err || err.name === 'AbortError') return false;
  const code = String(err.code || err.cause?.code || '').toUpperCase();
  if (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'EPIPE' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_SOCKET'
  ) {
    return true;
  }
  return /fetch failed|network error|socket hang up|econnreset|etimedout/i.test(
    String(err.message || ''),
  );
}

function parseRetryAfterMs(response) {
  try {
    const raw = response?.headers?.get?.('retry-after');
    if (!raw) return 0;
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs > 0) return Math.min(4000, Math.max(200, secs * 1000));
    const dateMs = Date.parse(raw) - Date.now();
    if (Number.isFinite(dateMs) && dateMs > 0) return Math.min(4000, Math.max(200, dateMs));
  } catch {
    /* ignore invalid Retry-After */
  }
  return 0;
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      return;
    }
    const timer = setTimeout(() => {
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
    function onAbort() {
      clearTimeout(timer);
      reject(signal.reason || Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    }
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

async function fetchWithRetry(
  fetchFn,
  url,
  init,
  { signal, maxRetries = 2, baseDelayMs = 300 } = {},
) {
  let attempt = 0;
  while (true) {
    try {
      const response = await fetchFn(url, init);
      if (
        response &&
        !response.ok &&
        attempt < maxRetries &&
        RETRYABLE_HTTP_STATUSES.has(Number(response.status))
      ) {
        const delay = parseRetryAfterMs(response) || baseDelayMs * 2 ** attempt;
        // Сбрасываем тело ответа перед повтором, чтобы не держать сокет.
        if (response.body && typeof response.body.cancel === 'function') {
          response.body.cancel().catch(() => {});
        }
        attempt += 1;
        await sleepAbortable(delay, signal);
        continue;
      }
      return response;
    } catch (err) {
      if (attempt < maxRetries && !signal?.aborted && isTransientNetworkError(err)) {
        const delay = baseDelayMs * 2 ** attempt;
        attempt += 1;
        await sleepAbortable(delay, signal);
        continue;
      }
      throw err;
    }
  }
}

/**
 * Потоковый фильтр тегов `<think>...</think>`: скрывает блок рассуждений на лету,
 * не задерживая обычный текст и корректно склеивая разорванные границы тегов.
 */
function createThinkStreamFilter(onDelta) {
  const OPEN_TAG = '<think>';
  const CLOSE_TAG = '</think>';
  let inThink = false;
  let pending = '';
  let emittedAny = false;

  const emit = (chunk) => {
    if (!chunk) return;
    let out = chunk;
    if (!emittedAny) {
      out = out.replace(/^\s+/, '');
      if (!out) return;
      emittedAny = true;
    }
    if (typeof onDelta === 'function') onDelta(out);
  };

  const trailingPartialLength = (str, tag) => {
    const lower = str.toLowerCase();
    const maxLen = Math.min(lower.length, tag.length - 1);
    for (let len = maxLen; len >= 1; len -= 1) {
      if (tag.startsWith(lower.slice(lower.length - len))) return len;
    }
    return 0;
  };

  return {
    push(chunk) {
      if (!chunk) return;
      pending += String(chunk);
      while (pending.length) {
        if (!inThink) {
          const idx = pending.toLowerCase().indexOf(OPEN_TAG);
          if (idx >= 0) {
            emit(pending.slice(0, idx));
            pending = pending.slice(idx + OPEN_TAG.length);
            inThink = true;
            continue;
          }
          const keep = trailingPartialLength(pending, OPEN_TAG);
          if (pending.length > keep) {
            emit(pending.slice(0, pending.length - keep));
            pending = pending.slice(pending.length - keep);
          }
          break;
        } else {
          const idx = pending.toLowerCase().indexOf(CLOSE_TAG);
          if (idx >= 0) {
            pending = pending.slice(idx + CLOSE_TAG.length);
            inThink = false;
            continue;
          }
          const keep = trailingPartialLength(pending, CLOSE_TAG);
          pending = keep > 0 ? pending.slice(pending.length - keep) : '';
          break;
        }
      }
    },
    flush() {
      if (!inThink && pending) {
        emit(pending);
      }
      pending = '';
    },
  };
}

/**
 * Безопасная обрезка истории диалога для LLM:
 * - никогда не разрывает пары assistant(toolCalls) + tool(results);
 * - никогда не начинает историю с «осиротевшего» tool-сообщения;
 * - убирает тяжёлые base64-картинки из старых ходов;
 * - подрезает слишком длинные старые ответы инструментов.
 */
function trimConversation(
  messages = [],
  { maxMessages = 100, keepImagesLastTurns = 2, maxOldToolChars = 6000 } = {},
) {
  const list = Array.isArray(messages) ? messages.filter(Boolean) : [];
  if (!list.length) return [];

  // Группируем в неделимые сегменты: [assistant(toolCalls), ...toolResults] или одиночное сообщение.
  const segments = [];
  let i = 0;
  while (i < list.length) {
    const msg = list[i];
    if (msg.role === 'tool') {
      // Осиротевший tool-результат без предшествующего assistant.toolCalls пропускаем.
      i += 1;
      continue;
    }
    if (msg.role === 'assistant' && Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0) {
      const seg = [msg];
      let j = i + 1;
      while (j < list.length && list[j]?.role === 'tool') {
        seg.push(list[j]);
        j += 1;
      }
      // Если после toolCalls вообще нет tool-ответов (например, прерванный ход),
      // сохраняем только текстовую часть assistant без висящих toolCalls.
      if (seg.length === 1) {
        if (msg.content) {
          segments.push([{ role: 'assistant', content: String(msg.content) }]);
        }
      } else {
        segments.push(seg);
      }
      i = j;
      continue;
    }
    segments.push([msg]);
    i += 1;
  }

  // Набираем с конца сегменты, не превышая maxMessages (минимум 1 последний сегмент).
  const kept = [];
  let count = 0;
  for (let idx = segments.length - 1; idx >= 0; idx -= 1) {
    const seg = segments[idx];
    if (kept.length > 0 && count + seg.length > maxMessages) break;
    kept.unshift(seg);
    count += seg.length;
  }

  // Считаем сколько user-сообщений с конца оставляем с изображениями.
  const flat = kept.flat();
  let userImgBudget = keepImagesLastTurns;
  const keepImgIndices = new Set();
  for (let idx = flat.length - 1; idx >= 0; idx -= 1) {
    if (flat[idx].role === 'user' && Array.isArray(flat[idx].images) && flat[idx].images.length) {
      if (userImgBudget > 0) {
        keepImgIndices.add(idx);
        userImgBudget -= 1;
      }
    }
  }

  // Последняя группа tool-ответов остаётся полной, более старые длинные — подрезаются.
  let lastToolIdx = -1;
  for (let idx = flat.length - 1; idx >= 0; idx -= 1) {
    if (flat[idx].role === 'tool') {
      lastToolIdx = idx;
      break;
    }
  }

  return flat.map((msg, idx) => {
    if (
      msg.role === 'user' &&
      Array.isArray(msg.images) &&
      msg.images.length &&
      !keepImgIndices.has(idx)
    ) {
      const next = { ...msg };
      delete next.images;
      const baseText = String(next.content || '').trim();
      next.content = baseText
        ? `${baseText} [изображение скрыто из старого хода]`
        : '[изображение]';
      return next;
    }
    if (
      msg.role === 'tool' &&
      idx < lastToolIdx - 6 &&
      typeof msg.content === 'string' &&
      msg.content.length > maxOldToolChars
    ) {
      return {
        ...msg,
        content: `${msg.content.slice(0, maxOldToolChars)}… [усечено для экономии контекста]`,
      };
    }
    return msg;
  });
}

function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const inputTokens = Number(raw.prompt_tokens ?? raw.input_tokens ?? raw.promptTokenCount ?? 0);
  const outputTokens = Number(
    raw.completion_tokens ?? raw.output_tokens ?? raw.candidatesTokenCount ?? 0,
  );
  const totalRaw = Number(raw.total_tokens ?? raw.totalTokenCount ?? 0);
  const totalTokens = totalRaw > 0 ? totalRaw : inputTokens + outputTokens;
  if (!inputTokens && !outputTokens && !totalTokens) return null;
  return {
    inputTokens: Math.max(0, Math.round(inputTokens)),
    outputTokens: Math.max(0, Math.round(outputTokens)),
    totalTokens: Math.max(0, Math.round(totalTokens)),
  };
}

function stripThinkTags(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseJsonArgs(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  const trimmed = raw.trim();
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    let candidate = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      candidate = candidate.slice(firstBrace, lastBrace + 1);
    }
    candidate = candidate.replace(/,\s*([}\]])/g, '$1');
    try {
      const reparsed = JSON.parse(candidate);
      return reparsed && typeof reparsed === 'object' && !Array.isArray(reparsed) ? reparsed : {};
    } catch {
      return { _raw: raw };
    }
  }
}

function resolveChatCompletionsUrl(baseUrl) {
  const clean = String(baseUrl || '').replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(clean)) return clean;
  return `${clean}/chat/completions`;
}

function resolveAnthropicMessagesUrl(baseUrl) {
  const clean = String(baseUrl || '').replace(/\/+$/, '');
  if (/\/messages$/i.test(clean)) return clean;
  return `${clean}/messages`;
}

function resolveGeminiGenerateUrl(baseUrl, model) {
  const clean = String(baseUrl || '').replace(/\/+$/, '');
  const cleanModel = String(model || '').replace(/^models\//, '');
  return `${clean}/models/${encodeURIComponent(cleanModel)}:generateContent`;
}

function resolveModelsUrl(config) {
  const clean = String(config.baseUrl || '')
    .replace(/\/+$/, '')
    .replace(/\/(?:chat\/completions|messages)$/i, '');
  return `${clean}/models`;
}

function buildOpenAiMessages(systemPrompt, messages) {
  const out = [];
  if (systemPrompt) out.push({ role: 'system', content: systemPrompt });
  for (const msg of messages || []) {
    if (!msg) continue;
    if (msg.role === 'user') {
      const text = String(msg.content || '');
      const imgs = Array.isArray(msg.images) ? msg.images : [];
      if (imgs.length) {
        const parts = [{ type: 'text', text }];
        for (const img of imgs) {
          if (!img?.base64 || !img?.mimeType) continue;
          parts.push({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
          });
        }
        out.push({ role: 'user', content: parts });
      } else {
        out.push({ role: 'user', content: text });
      }
    } else if (msg.role === 'assistant') {
      const entry = { role: 'assistant', content: msg.content ? String(msg.content) : null };
      if (Array.isArray(msg.toolCalls) && msg.toolCalls.length) {
        entry.tool_calls = msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.args || {}),
          },
        }));
      }
      if (!entry.content && !entry.tool_calls) entry.content = '';
      out.push(entry);
    } else if (msg.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: String(msg.toolCallId || ''),
        content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? {}),
      });
    }
  }
  return out;
}

function buildAnthropicMessages(messages) {
  const out = [];
  for (const msg of messages || []) {
    if (!msg) continue;
    if (msg.role === 'user') {
      const blocks = [];
      for (const img of Array.isArray(msg.images) ? msg.images : []) {
        if (!img?.base64 || !img?.mimeType) continue;
        blocks.push({
          type: 'image',
          source: { type: 'base64', media_type: img.mimeType, data: img.base64 },
        });
      }
      blocks.push({ type: 'text', text: String(msg.content || '') });
      out.push({ role: 'user', content: blocks });
    } else if (msg.role === 'assistant') {
      const blocks = [];
      if (msg.content) blocks.push({ type: 'text', text: String(msg.content) });
      for (const tc of msg.toolCalls || []) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.args && typeof tc.args === 'object' ? tc.args : {},
        });
      }
      if (blocks.length) out.push({ role: 'assistant', content: blocks });
    } else if (msg.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: String(msg.toolCallId || ''),
        content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? {}),
      };
      const prev = out[out.length - 1];
      if (
        prev &&
        prev.role === 'user' &&
        Array.isArray(prev.content) &&
        prev.content[0]?.type === 'tool_result'
      ) {
        prev.content.push(block);
      } else {
        out.push({ role: 'user', content: [block] });
      }
    }
  }
  return out;
}

function buildGeminiContents(messages) {
  const out = [];
  for (const msg of messages || []) {
    if (!msg) continue;
    if (msg.role === 'user') {
      const parts = [{ text: String(msg.content || '') }];
      for (const img of Array.isArray(msg.images) ? msg.images : []) {
        if (!img?.base64 || !img?.mimeType) continue;
        parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } });
      }
      out.push({ role: 'user', parts });
    } else if (msg.role === 'assistant') {
      const parts = [];
      if (msg.content) parts.push({ text: String(msg.content) });
      for (const tc of msg.toolCalls || []) {
        const part = tc.rawPart
          ? { ...tc.rawPart }
          : {
              functionCall: {
                name: tc.name,
                args: tc.args && typeof tc.args === 'object' ? tc.args : {},
              },
            };
        parts.push(part);
      }
      if (parts.length) out.push({ role: 'model', parts });
    } else if (msg.role === 'tool') {
      let responseObj;
      if (msg.content && typeof msg.content === 'object') {
        responseObj = msg.content;
      } else {
        try {
          responseObj = JSON.parse(String(msg.content || '{}'));
        } catch {
          responseObj = { result: String(msg.content || '') };
        }
      }
      if (!responseObj || typeof responseObj !== 'object' || Array.isArray(responseObj)) {
        responseObj = { result: responseObj };
      }
      const part = {
        functionResponse: {
          name: String(msg.name || 'tool'),
          response: responseObj,
        },
      };
      const prev = out[out.length - 1];
      if (prev && prev.role === 'user' && prev.parts?.[0]?.functionResponse) {
        prev.parts.push(part);
      } else {
        out.push({ role: 'user', parts: [part] });
      }
    }
  }
  return out;
}

/** Удаляет неподдерживаемые Gemini поля вроде additionalProperties из JSON-схемы. */
function cleanGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(cleanGeminiSchema);
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'additionalProperties' || key === '$schema') continue;
    out[key] = cleanGeminiSchema(value);
  }
  return out;
}

function formatToolsForOpenAi(tools) {
  return (tools || []).map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

function formatToolsForAnthropic(tools) {
  return (tools || []).map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }));
}

function formatToolsForGemini(tools) {
  const decls = (tools || []).map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: cleanGeminiSchema(tool.parameters),
  }));
  return decls.length ? [{ functionDeclarations: decls }] : undefined;
}

async function readErrorMessage(response) {
  const raw = await response.text().catch(() => '');
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  let msg =
    parsed?.error?.message ||
    parsed?.message ||
    (typeof parsed?.error === 'string' ? parsed.error : '') ||
    raw.slice(0, 260);
  const metaRaw =
    typeof parsed?.error?.metadata?.raw === 'string' ? parsed.error.metadata.raw.trim() : '';
  const metaProvider =
    typeof parsed?.error?.metadata?.provider_name === 'string'
      ? parsed.error.metadata.provider_name.trim()
      : '';
  if (metaRaw || metaProvider) {
    let inner = metaRaw;
    try {
      const innerJson = JSON.parse(metaRaw);
      inner = innerJson?.error?.message || innerJson?.message || metaRaw;
    } catch {
      /* оставляем текст metadata.raw как есть */
    }
    const extra = [metaProvider, String(inner || '').slice(0, 180)].filter(Boolean).join(': ');
    if (extra && (!msg || /^Provider returned error$/i.test(msg))) {
      msg = extra;
    } else if (extra && !msg.includes(extra)) {
      msg = `${msg} (${extra})`;
    }
  }
  const status = Number(response.status) || 0;
  if (status === 401 || status === 403) {
    return `Ошибка авторизации (${status}): проверьте API-ключ${msg ? ` — ${msg}` : ''}`;
  }
  if (status === 429) {
    return `Превышен лимит запросов (${status})${msg ? `: ${msg}` : ''}`;
  }
  return `HTTP ${status}${msg ? `: ${msg}` : ''}`;
}

function parseOpenAiResponse(data) {
  const choice = data?.choices?.[0];
  if (!choice || !choice.message) {
    throw new Error('Провайдер вернул пустой ответ');
  }
  const msg = choice.message;
  let rawText = '';
  if (typeof msg.content === 'string') {
    rawText = msg.content;
  } else if (Array.isArray(msg.content)) {
    rawText = msg.content
      .map((part) =>
        typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : '',
      )
      .join('');
  }
  const text = stripThinkTags(rawText);
  const toolCalls = [];
  for (let i = 0; i < (msg.tool_calls || []).length; i += 1) {
    const tc = msg.tool_calls[i];
    if (!tc?.function?.name) continue;
    toolCalls.push({
      id: String(tc.id || `call_${Date.now()}_${i}`),
      name: String(tc.function.name),
      args: parseJsonArgs(tc.function.arguments),
    });
  }
  const usage = normalizeUsage(data?.usage);
  return usage ? { text, toolCalls, usage } : { text, toolCalls };
}

function parseAnthropicResponse(data) {
  const blocks = Array.isArray(data?.content) ? data.content : [];
  const textParts = [];
  const toolCalls = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (!block) continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      textParts.push(block.text);
    } else if (block.type === 'tool_use' && block.name) {
      toolCalls.push({
        id: String(block.id || `toolu_${Date.now()}_${i}`),
        name: String(block.name),
        args: block.input && typeof block.input === 'object' ? block.input : {},
      });
    }
  }
  const usage = normalizeUsage(data?.usage);
  return usage
    ? { text: stripThinkTags(textParts.join('\n')), toolCalls, usage }
    : { text: stripThinkTags(textParts.join('\n')), toolCalls };
}

function parseGeminiResponse(data) {
  const candidate = data?.candidates?.[0];
  if (!candidate) {
    const blocked = data?.promptFeedback?.blockReason;
    throw new Error(
      blocked ? `Запрос заблокирован фильтром Gemini: ${blocked}` : 'Gemini вернул пустой ответ',
    );
  }
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const textParts = [];
  const toolCalls = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (!part) continue;
    if (typeof part.text === 'string' && !part.thought) {
      textParts.push(part.text);
    } else if (part.functionCall && part.functionCall.name) {
      toolCalls.push({
        id: `gemini_${Date.now()}_${i}`,
        name: String(part.functionCall.name),
        args:
          part.functionCall.args && typeof part.functionCall.args === 'object'
            ? part.functionCall.args
            : {},
        rawPart: part,
      });
    }
  }
  const usage = normalizeUsage(data?.usageMetadata);
  return usage
    ? { text: stripThinkTags(textParts.join('\n')), toolCalls, usage }
    : { text: stripThinkTags(textParts.join('\n')), toolCalls };
}

/**
 * Выполняет один ход обращения к выбранному провайдеру.
 */
async function completeTurn({
  config,
  apiKey = '',
  systemPrompt = '',
  messages = [],
  tools = [],
  fetchFn = globalThis.fetch,
  signal,
  allowTools = true,
  retries = 2,
}) {
  if (typeof fetchFn !== 'function') {
    throw new Error('HTTP-клиент недоступен');
  }
  const normalized = normalizeConfig(config);
  const preset = getPreset(normalized.provider);
  const endpointCheck = validateEndpointUrl(normalized.baseUrl);
  if (!endpointCheck.ok) throw new Error(endpointCheck.error);
  if (!normalized.model) throw new Error('Укажите название модели');

  const key = String(apiKey || '').trim();
  if (preset.requiresKey && !key && !endpointCheck.isLocal) {
    throw new Error('Не задан API-ключ провайдера');
  }

  const effectiveTools = allowTools && Array.isArray(tools) ? tools : [];

  if (normalized.protocol === 'anthropic') {
    const url = resolveAnthropicMessagesUrl(endpointCheck.url);
    const headers = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (key) headers['x-api-key'] = key;
    const body = {
      model: normalized.model,
      max_tokens: 4096,
      temperature: 0.2,
      system: systemPrompt || undefined,
      messages: buildAnthropicMessages(messages),
    };
    if (effectiveTools.length) body.tools = formatToolsForAnthropic(effectiveTools);

    const response = await fetchWithRetry(
      fetchFn,
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      },
      { signal, maxRetries: retries },
    );
    if (!response.ok) throw new Error(await readErrorMessage(response));
    return parseAnthropicResponse(await response.json());
  }

  if (normalized.protocol === 'gemini') {
    const url = resolveGeminiGenerateUrl(endpointCheck.url, normalized.model);
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers['x-goog-api-key'] = key;
    const body = {
      contents: buildGeminiContents(messages),
      generationConfig: { temperature: 0.2 },
    };
    if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };
    const decls = formatToolsForGemini(effectiveTools);
    if (decls) body.tools = decls;

    const response = await fetchWithRetry(
      fetchFn,
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      },
      { signal, maxRetries: retries },
    );
    if (!response.ok) throw new Error(await readErrorMessage(response));
    return parseGeminiResponse(await response.json());
  }

  // OpenAI-совместимый протокол
  const url = resolveChatCompletionsUrl(endpointCheck.url);
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (normalized.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/octomood/tiktok-octo';
    headers['X-Title'] = 'TikTok Octo';
  }

  const body = {
    model: normalized.model,
    messages: buildOpenAiMessages(systemPrompt, messages),
    temperature: 0.2,
  };
  if (effectiveTools.length) {
    body.tools = formatToolsForOpenAi(effectiveTools);
    body.tool_choice = 'auto';
  }

  const response = await fetchWithRetry(
    fetchFn,
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    },
    { signal, maxRetries: retries },
  );
  if (!response.ok) {
    const errText = await readErrorMessage(response);
    // Часть совместимых провайдеров/моделей не умеет tool_choice или tools.
    if (
      effectiveTools.length &&
      (response.status === 400 || response.status === 422) &&
      /\btools?\b|\bfunction/i.test(errText)
    ) {
      return completeTurn({
        config: normalized,
        apiKey: key,
        systemPrompt,
        messages,
        tools: [],
        fetchFn,
        signal,
        allowTools: false,
        retries,
      });
    }
    throw new Error(errText);
  }
  return parseOpenAiResponse(await response.json());
}

function resolveGeminiStreamUrl(baseUrl, model) {
  const clean = String(baseUrl || '').replace(/\/+$/, '');
  const cleanModel = String(model || '').replace(/^models\//, '');
  return `${clean}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
}

async function readSseEvents(response, onEvent) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const handleLine = (rawLine) => {
    const line = String(rawLine || '').trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    onEvent(parsed);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || '';
    for (const line of lines) handleLine(line);
  }
  const tail = buf + decoder.decode();
  if (tail) {
    for (const line of tail.split(/\r?\n/)) handleLine(line);
  }
}

/**
 * Потоковый ход обращения к выбранному провайдеру (SSE или fallback на JSON)
 * с полной поддержкой tool calling across OpenAI, Anthropic и Gemini.
 */
async function streamTurn({
  config,
  apiKey = '',
  systemPrompt = '',
  messages = [],
  tools = [],
  allowTools = true,
  fetchFn = globalThis.fetch,
  signal,
  onDelta,
  retries = 2,
}) {
  if (typeof fetchFn !== 'function') {
    throw new Error('HTTP-клиент недоступен');
  }
  const normalized = normalizeConfig(config);
  const preset = getPreset(normalized.provider);
  const endpointCheck = validateEndpointUrl(normalized.baseUrl);
  if (!endpointCheck.ok) throw new Error(endpointCheck.error);
  if (!normalized.model) throw new Error('Укажите название модели');

  const key = String(apiKey || '').trim();
  if (preset.requiresKey && !key && !endpointCheck.isLocal) {
    throw new Error('Не задан API-ключ провайдера');
  }

  const effectiveTools = allowTools && Array.isArray(tools) ? tools : [];

  if (normalized.protocol === 'anthropic') {
    const url = resolveAnthropicMessagesUrl(endpointCheck.url);
    const headers = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (key) headers['x-api-key'] = key;
    const body = {
      model: normalized.model,
      max_tokens: 4096,
      temperature: 0.2,
      stream: true,
      system: systemPrompt || undefined,
      messages: buildAnthropicMessages(messages),
    };
    if (effectiveTools.length) body.tools = formatToolsForAnthropic(effectiveTools);

    const response = await fetchWithRetry(
      fetchFn,
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      },
      { signal, maxRetries: retries },
    );
    if (!response.ok) throw new Error(await readErrorMessage(response));
    const ct = String(response.headers?.get?.('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const parsed = parseAnthropicResponse(await response.json());
      if (parsed.text && typeof onDelta === 'function') onDelta(parsed.text);
      return parsed;
    }

    let rawFull = '';
    const thinkFilter = createThinkStreamFilter(onDelta);
    const blocks = new Map();
    let inputTokens = 0;
    let outputTokens = 0;

    await readSseEvents(response, (ev) => {
      if (ev?.type === 'message_start' && ev.message?.usage) {
        inputTokens = Number(ev.message.usage.input_tokens) || inputTokens;
      } else if (ev?.type === 'message_delta' && ev.usage) {
        outputTokens = Number(ev.usage.output_tokens) || outputTokens;
      } else if (ev?.type === 'content_block_start' && ev.content_block) {
        const idx = Number(ev.index) || 0;
        if (ev.content_block.type === 'tool_use') {
          blocks.set(idx, {
            id: String(ev.content_block.id || `toolu_${Date.now()}_${idx}`),
            name: String(ev.content_block.name || ''),
            argsStr: '',
            initialInput:
              ev.content_block.input && typeof ev.content_block.input === 'object'
                ? ev.content_block.input
                : null,
          });
        }
      } else if (ev?.type === 'content_block_delta' && ev.delta) {
        if (ev.delta.type === 'text_delta' && typeof ev.delta.text === 'string') {
          rawFull += ev.delta.text;
          thinkFilter.push(ev.delta.text);
        } else if (ev.delta.type === 'input_json_delta') {
          const idx = Number(ev.index) || 0;
          const b = blocks.get(idx);
          if (b && typeof ev.delta.partial_json === 'string') {
            b.argsStr += ev.delta.partial_json;
          }
        }
      }
    });
    thinkFilter.flush();

    const toolCalls = [];
    for (const [, b] of [...blocks.entries()].sort((a, b) => a[0] - b[0])) {
      if (!b.name) continue;
      toolCalls.push({
        id: b.id,
        name: b.name,
        args: b.argsStr.trim() ? parseJsonArgs(b.argsStr) : b.initialInput || {},
      });
    }
    const usage = normalizeUsage({ input_tokens: inputTokens, output_tokens: outputTokens });
    const text = stripThinkTags(rawFull);
    return usage ? { text, toolCalls, usage } : { text, toolCalls };
  }

  if (normalized.protocol === 'gemini') {
    const url = resolveGeminiStreamUrl(endpointCheck.url, normalized.model);
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers['x-goog-api-key'] = key;
    const body = {
      contents: buildGeminiContents(messages),
      generationConfig: { temperature: 0.2 },
    };
    if (systemPrompt) body.systemInstruction = { parts: [{ text: systemPrompt }] };
    const decls = formatToolsForGemini(effectiveTools);
    if (decls) body.tools = decls;

    const response = await fetchWithRetry(
      fetchFn,
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      },
      { signal, maxRetries: retries },
    );
    if (!response.ok) throw new Error(await readErrorMessage(response));
    const ct = String(response.headers?.get?.('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const parsed = parseGeminiResponse(await response.json());
      if (parsed.text && typeof onDelta === 'function') onDelta(parsed.text);
      return parsed;
    }

    let rawFull = '';
    const thinkFilter = createThinkStreamFilter(onDelta);
    const toolCalls = [];
    let usage = null;

    await readSseEvents(response, (ev) => {
      if (ev?.usageMetadata) {
        usage = normalizeUsage(ev.usageMetadata) || usage;
      }
      const parts = Array.isArray(ev?.candidates?.[0]?.content?.parts)
        ? ev.candidates[0].content.parts
        : [];
      for (const part of parts) {
        if (!part) continue;
        if (typeof part.text === 'string' && !part.thought) {
          rawFull += part.text;
          thinkFilter.push(part.text);
        } else if (part.functionCall && part.functionCall.name) {
          toolCalls.push({
            id: `gemini_${Date.now()}_${toolCalls.length}`,
            name: String(part.functionCall.name),
            args:
              part.functionCall.args && typeof part.functionCall.args === 'object'
                ? part.functionCall.args
                : {},
            rawPart: part,
          });
        }
      }
    });
    thinkFilter.flush();
    const text = stripThinkTags(rawFull);
    return usage ? { text, toolCalls, usage } : { text, toolCalls };
  }

  // OpenAI-совместимый протокол
  const url = resolveChatCompletionsUrl(endpointCheck.url);
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (normalized.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/octomood/tiktok-octo';
    headers['X-Title'] = 'TikTok Octo';
  }
  const body = {
    model: normalized.model,
    messages: buildOpenAiMessages(systemPrompt, messages),
    temperature: 0.2,
    stream: true,
  };
  if (effectiveTools.length) {
    body.tools = formatToolsForOpenAi(effectiveTools);
    body.tool_choice = 'auto';
  }

  const response = await fetchWithRetry(
    fetchFn,
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    },
    { signal, maxRetries: retries },
  );
  if (!response.ok) {
    const errText = await readErrorMessage(response);
    if (
      effectiveTools.length &&
      (response.status === 400 || response.status === 422) &&
      /\btools?\b|\bfunction/i.test(errText)
    ) {
      return streamTurn({
        config: normalized,
        apiKey: key,
        systemPrompt,
        messages,
        tools: [],
        allowTools: false,
        fetchFn,
        signal,
        onDelta,
        retries,
      });
    }
    throw new Error(errText);
  }
  const ct = String(response.headers?.get?.('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    const parsed = parseOpenAiResponse(await response.json());
    if (parsed.text && typeof onDelta === 'function') onDelta(parsed.text);
    return parsed;
  }

  let rawFull = '';
  const thinkFilter = createThinkStreamFilter(onDelta);
  const toolMap = new Map();
  let usage = null;

  await readSseEvents(response, (ev) => {
    if (ev?.usage) usage = normalizeUsage(ev.usage) || usage;
    const choice = ev?.choices?.[0];
    if (!choice) return;
    const delta = choice.delta || {};
    const piece = typeof delta.content === 'string' ? delta.content : choice.text || '';
    if (typeof piece === 'string' && piece) {
      rawFull += piece;
      thinkFilter.push(piece);
    }
    if (Array.isArray(delta.tool_calls)) {
      for (let i = 0; i < delta.tool_calls.length; i += 1) {
        const tc = delta.tool_calls[i];
        const idx = Number.isInteger(tc?.index) ? tc.index : i;
        let entry = toolMap.get(idx);
        if (!entry) {
          entry = {
            id: String(tc?.id || `call_${Date.now()}_${idx}`),
            name: '',
            argsStr: '',
          };
          toolMap.set(idx, entry);
        }
        if (tc?.id) entry.id = String(tc.id);
        if (tc?.function?.name) entry.name += String(tc.function.name);
        if (typeof tc?.function?.arguments === 'string') {
          entry.argsStr += tc.function.arguments;
        }
      }
    }
  });
  thinkFilter.flush();

  const toolCalls = [];
  for (const [, entry] of [...toolMap.entries()].sort((a, b) => a[0] - b[0])) {
    if (!entry.name) continue;
    toolCalls.push({
      id: entry.id,
      name: entry.name,
      args: parseJsonArgs(entry.argsStr),
    });
  }
  const text = stripThinkTags(rawFull);
  return usage ? { text, toolCalls, usage } : { text, toolCalls };
}

/**
 * Запрашивает список доступных моделей у провайдера.
 */
async function fetchModels({ config, apiKey = '', fetchFn = globalThis.fetch, signal }) {
  if (typeof fetchFn !== 'function') throw new Error('HTTP-клиент недоступен');
  const normalized = normalizeConfig(config);
  const preset = getPreset(normalized.provider);
  const endpointCheck = validateEndpointUrl(normalized.baseUrl);
  if (!endpointCheck.ok) throw new Error(endpointCheck.error);

  const key = String(apiKey || '').trim();
  if (preset.requiresKey && !key && !endpointCheck.isLocal) {
    throw new Error('Не задан API-ключ провайдера');
  }

  const url = resolveModelsUrl(normalized);
  const headers = {};
  if (normalized.protocol === 'gemini') {
    if (key) headers['x-goog-api-key'] = key;
  } else if (normalized.protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    if (key) headers['x-api-key'] = key;
  } else if (key) {
    headers.Authorization = `Bearer ${key}`;
  }

  const response = await fetchFn(url, { method: 'GET', headers, signal });
  if (!response.ok) throw new Error(await readErrorMessage(response));
  const data = await response.json();

  if (normalized.protocol === 'gemini') {
    const models = (Array.isArray(data?.models) ? data.models : [])
      .filter(
        (m) =>
          !Array.isArray(m?.supportedGenerationMethods) ||
          m.supportedGenerationMethods.includes('generateContent'),
      )
      .map((m) => String(m?.name || '').replace(/^models\//, ''))
      .filter(Boolean);
    return [...new Set(models)].slice(0, 120);
  }

  const list = Array.isArray(data?.data)
    ? data.data
    : Array.isArray(data?.models)
      ? data.models
      : [];
  const models = list
    .map((item) => (typeof item === 'string' ? item : item?.id || item?.name || ''))
    .map((id) => String(id).trim())
    .filter(Boolean);
  return [...new Set(models)].slice(0, 150);
}

module.exports = {
  AI_PROVIDER_PRESETS,
  PROTOCOLS,
  getPreset,
  isLoopbackHost,
  validateEndpointUrl,
  maskApiKey,
  normalizeConfig,
  parseJsonArgs,
  stripThinkTags,
  createThinkStreamFilter,
  trimConversation,
  normalizeUsage,
  fetchWithRetry,
  parseOpenAiResponse,
  parseAnthropicResponse,
  parseGeminiResponse,
  buildOpenAiMessages,
  buildAnthropicMessages,
  buildGeminiContents,
  completeTurn,
  streamTurn,
  fetchModels,
};
