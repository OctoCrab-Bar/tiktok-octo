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
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', 'o4-mini'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    requiresKey: true,
    models: [
      'openrouter/free',
      'openai/gpt-4o-mini',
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
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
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
    defaultModel: 'llama3.2',
    requiresKey: false,
    models: ['llama3.2', 'qwen2.5:7b', 'mistral'],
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

  return {
    enabled: src.enabled === true,
    provider: preset.id,
    protocol,
    baseUrl,
    model: modelRaw || preset.defaultModel,
    confirmActions: src.confirmActions !== false,
    useAppProxy: src.useAppProxy === true,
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
  return { text, toolCalls };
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
  return { text: stripThinkTags(textParts.join('\n')), toolCalls };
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
  return { text: stripThinkTags(textParts.join('\n')), toolCalls };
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

    const response = await fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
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

    const response = await fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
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

  const response = await fetchFn(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });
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

async function readSseDeltas(response, extractDelta, onDelta) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    return '';
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let full = '';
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
    const delta = extractDelta(parsed);
    if (delta) {
      full += delta;
      if (typeof onDelta === 'function') onDelta(delta);
    }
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
  return stripThinkTags(full);
}

/**
 * Потоковый ход обращения к выбранному провайдеру (SSE или fallback на JSON).
 */
async function streamTurn({
  config,
  apiKey = '',
  systemPrompt = '',
  messages = [],
  fetchFn = globalThis.fetch,
  signal,
  onDelta,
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

  if (normalized.protocol === 'anthropic') {
    const url = resolveAnthropicMessagesUrl(endpointCheck.url);
    const headers = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (key) headers['x-api-key'] = key;
    const response = await fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: normalized.model,
        max_tokens: 4096,
        temperature: 0.2,
        stream: true,
        system: systemPrompt || undefined,
        messages: buildAnthropicMessages(messages),
      }),
      signal,
    });
    if (!response.ok) throw new Error(await readErrorMessage(response));
    const ct = String(response.headers?.get?.('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const parsed = parseAnthropicResponse(await response.json());
      if (parsed.text && typeof onDelta === 'function') onDelta(parsed.text);
      return { text: parsed.text };
    }
    const text = await readSseDeltas(
      response,
      (p) =>
        p?.type === 'content_block_delta' && p?.delta?.type === 'text_delta'
          ? p.delta.text || ''
          : '',
      onDelta,
    );
    return { text };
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
    const response = await fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw new Error(await readErrorMessage(response));
    const ct = String(response.headers?.get?.('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const parsed = parseGeminiResponse(await response.json());
      if (parsed.text && typeof onDelta === 'function') onDelta(parsed.text);
      return { text: parsed.text };
    }
    const text = await readSseDeltas(
      response,
      (p) =>
        (Array.isArray(p?.candidates?.[0]?.content?.parts) ? p.candidates[0].content.parts : [])
          .map((part) => (typeof part?.text === 'string' ? part.text : ''))
          .join(''),
      onDelta,
    );
    return { text };
  }

  const url = resolveChatCompletionsUrl(endpointCheck.url);
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (normalized.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/octomood/tiktok-octo';
    headers['X-Title'] = 'TikTok Octo';
  }
  const response = await fetchFn(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: normalized.model,
      messages: buildOpenAiMessages(systemPrompt, messages),
      temperature: 0.2,
      stream: true,
    }),
    signal,
  });
  if (!response.ok) throw new Error(await readErrorMessage(response));
  const ct = String(response.headers?.get?.('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    const parsed = parseOpenAiResponse(await response.json());
    if (parsed.text && typeof onDelta === 'function') onDelta(parsed.text);
    return { text: parsed.text };
  }
  const text = await readSseDeltas(
    response,
    (p) => {
      const d = p?.choices?.[0]?.delta?.content ?? p?.choices?.[0]?.text ?? '';
      return typeof d === 'string' ? d : '';
    },
    onDelta,
  );
  return { text };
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
