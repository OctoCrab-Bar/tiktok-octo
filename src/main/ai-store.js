'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Атомарное локальное хранилище диалогов и долговременной памяти Окти.
 *
 * Хранится отдельным файлом `ai-history.json` (0600) рядом с `octo-state.json`,
 * чтобы переписки и превью картинок не раздували основное состояние приложения.
 */

const FILE_NAME = 'ai-history.json';
const MAX_THREADS = 25;
const MAX_MESSAGES_PER_THREAD = 80;
const MAX_LLM_PER_THREAD = 120;
const MAX_MEMORIES = 40;
const MAX_MEMORY_LEN = 280;
const MAX_SAVED_IMAGE_CHARS = 240_000;

function defaultStorePath() {
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') {
      return path.join(app.getPath('userData'), FILE_NAME);
    }
  } catch {
    /* в чистых unit-тестах путь передаётся явно */
  }
  return '';
}

function deriveTitle(messages = [], fallback = 'Новый диалог') {
  const firstUser = (Array.isArray(messages) ? messages : []).find(
    (m) => m && m.role === 'user' && typeof m.text === 'string' && m.text.trim(),
  );
  if (!firstUser) return fallback;
  const oneLine = firstUser.text.replace(/\s+/g, ' ').trim();
  if (!oneLine) return fallback;
  return oneLine.length > 48 ? `${oneLine.slice(0, 47)}…` : oneLine;
}

function sanitizeSavedImage(img) {
  if (!img || typeof img !== 'object') return null;
  const mimeType = String(img.mimeType || 'image/jpeg').toLowerCase();
  if (!/^image\/(png|jpeg|webp)$/.test(mimeType)) return null;
  const dataUrl =
    typeof img.dataUrl === 'string' && img.dataUrl.startsWith('data:image/')
      ? img.dataUrl
      : typeof img.base64 === 'string' && img.base64
        ? `data:${mimeType};base64,${img.base64}`
        : '';
  if (!dataUrl || dataUrl.length > MAX_SAVED_IMAGE_CHARS) return null;
  return { mimeType, dataUrl };
}

function sanitizeUiMessage(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const role = msg.role === 'user' ? 'user' : 'assistant';
  const out = {
    id: typeof msg.id === 'string' && msg.id ? msg.id : crypto.randomUUID(),
    role,
    text: typeof msg.text === 'string' ? msg.text.slice(0, 40_000) : '',
    at: Number(msg.at) || Date.now(),
  };
  if (role === 'user') {
    if (Array.isArray(msg.images) && msg.images.length) {
      const imgs = msg.images.map(sanitizeSavedImage).filter(Boolean).slice(0, 3);
      if (imgs.length) out.images = imgs;
    }
    return out;
  }
  out.steps = Array.isArray(msg.steps)
    ? msg.steps
        .slice(0, 30)
        .map((s) =>
          typeof s === 'string'
            ? { label: s.slice(0, 120), status: 'done' }
            : {
                label: String(s?.label || '').slice(0, 120),
                tool: String(s?.tool || '').slice(0, 64),
                status: s?.status === 'error' ? 'error' : 'done',
                detail: typeof s?.detail === 'string' ? s.detail.slice(0, 300) : '',
                durationMs: Number(s?.durationMs) || 0,
              },
        )
        .filter((s) => s.label)
    : [];
  out.error = typeof msg.error === 'string' ? msg.error.slice(0, 1000) : '';
  if (msg.durationMs > 0) out.durationMs = Math.round(Number(msg.durationMs));
  if (msg.usage && typeof msg.usage === 'object') {
    out.usage = {
      inputTokens: Math.max(0, Math.round(Number(msg.usage.inputTokens) || 0)),
      outputTokens: Math.max(0, Math.round(Number(msg.usage.outputTokens) || 0)),
      totalTokens: Math.max(0, Math.round(Number(msg.usage.totalTokens) || 0)),
    };
  }
  if (msg.confirmation && typeof msg.confirmation === 'object') {
    const status = msg.confirmation.status;
    out.confirmation = {
      id: String(msg.confirmation.id || ''),
      kind: String(msg.confirmation.kind || ''),
      // Незавершённые pending-карточки после перезапуска теряют буфер в RAM — помечаем как устаревшие.
      status:
        status === 'pending' || status === 'running' ? 'expired' : String(status || 'expired'),
      title: String(msg.confirmation.title || ''),
      summary: String(msg.confirmation.summary || ''),
      detail: String(msg.confirmation.detail || '').slice(0, 2000),
      permissions: Array.isArray(msg.confirmation.permissions) ? msg.confirmation.permissions : [],
      hosts: Array.isArray(msg.confirmation.hosts) ? msg.confirmation.hosts : [],
      files: [],
      error: String(msg.confirmation.error || ''),
      fixPluginId: String(msg.confirmation.fixPluginId || ''),
    };
  } else {
    out.confirmation = null;
  }
  return out;
}

function sanitizeLlmMessage(msg) {
  if (!msg || typeof msg !== 'object') return null;
  if (msg.role === 'user') {
    const content = typeof msg.content === 'string' ? msg.content.slice(0, 16_000) : '';
    // Тяжёлые base64-картинки не сохраняем в llmConversation на диск,
    // чтобы файл истории оставался лёгким и быстрым.
    return {
      role: 'user',
      content: content || (Array.isArray(msg.images) && msg.images.length ? '[изображение]' : ''),
    };
  }
  if (msg.role === 'assistant') {
    const out = {
      role: 'assistant',
      content: typeof msg.content === 'string' ? msg.content.slice(0, 24_000) : '',
    };
    if (Array.isArray(msg.toolCalls) && msg.toolCalls.length) {
      out.toolCalls = msg.toolCalls.slice(0, 16).map((tc) => ({
        id: String(tc.id || ''),
        name: String(tc.name || ''),
        args: tc.args && typeof tc.args === 'object' ? tc.args : {},
      }));
    }
    return out;
  }
  if (msg.role === 'tool') {
    const content =
      typeof msg.content === 'string'
        ? msg.content.slice(0, 8000)
        : JSON.stringify(msg.content ?? {}).slice(0, 8000);
    return {
      role: 'tool',
      toolCallId: String(msg.toolCallId || ''),
      name: String(msg.name || ''),
      content,
    };
  }
  return null;
}

function sanitizeMemory(item) {
  if (!item || typeof item !== 'object') return null;
  const text = String(item.text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_MEMORY_LEN);
  if (!text) return null;
  const category = String(item.category || 'general')
    .trim()
    .toLowerCase()
    .slice(0, 24);
  return {
    id: typeof item.id === 'string' && item.id ? item.id : crypto.randomUUID(),
    text,
    category: category || 'general',
    updatedAt: Number(item.updatedAt) || Date.now(),
  };
}

function createEmptyThread(title = 'Новый диалог') {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    title,
    createdAt: now,
    updatedAt: now,
    messages: [],
    llmConversation: [],
  };
}

function createAiStore({ filePath } = {}) {
  let resolvedPath = typeof filePath === 'string' ? filePath : '';
  let loaded = false;
  let data = {
    version: 1,
    activeThreadId: '',
    threads: [],
    memories: [],
  };

  function getFilePath() {
    if (resolvedPath) return resolvedPath;
    resolvedPath = defaultStorePath();
    return resolvedPath;
  }

  function ensureActiveThread() {
    if (!Array.isArray(data.threads)) data.threads = [];
    if (!data.threads.length) {
      const fresh = createEmptyThread();
      data.threads = [fresh];
      data.activeThreadId = fresh.id;
      return fresh;
    }
    const found = data.threads.find((t) => t.id === data.activeThreadId);
    if (found) return found;
    data.activeThreadId = data.threads[0].id;
    return data.threads[0];
  }

  function load() {
    if (loaded) return data;
    loaded = true;
    const target = getFilePath();
    if (!target) {
      ensureActiveThread();
      return data;
    }
    try {
      if (fs.existsSync(target)) {
        const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
        if (raw && typeof raw === 'object') {
          const threads = Array.isArray(raw.threads)
            ? raw.threads
                .slice(0, MAX_THREADS)
                .map((t) => {
                  if (!t || typeof t !== 'object') return null;
                  const messages = Array.isArray(t.messages)
                    ? t.messages
                        .slice(-MAX_MESSAGES_PER_THREAD)
                        .map(sanitizeUiMessage)
                        .filter(Boolean)
                    : [];
                  const llmConversation = Array.isArray(t.llmConversation)
                    ? t.llmConversation
                        .slice(-MAX_LLM_PER_THREAD)
                        .map(sanitizeLlmMessage)
                        .filter(Boolean)
                    : [];
                  const title =
                    typeof t.title === 'string' && t.title.trim()
                      ? t.title.trim().slice(0, 64)
                      : deriveTitle(messages);
                  return {
                    id: typeof t.id === 'string' && t.id ? t.id : crypto.randomUUID(),
                    title,
                    createdAt: Number(t.createdAt) || Date.now(),
                    updatedAt: Number(t.updatedAt) || Date.now(),
                    messages,
                    llmConversation,
                  };
                })
                .filter(Boolean)
            : [];
          const memories = Array.isArray(raw.memories)
            ? raw.memories.slice(0, MAX_MEMORIES).map(sanitizeMemory).filter(Boolean)
            : [];
          data = {
            version: 1,
            activeThreadId: typeof raw.activeThreadId === 'string' ? raw.activeThreadId : '',
            threads,
            memories,
          };
        }
      }
    } catch {
      /* повреждённый файл не мешает запуску — начинаем с чистой истории */
    }
    ensureActiveThread();
    return data;
  }

  function save() {
    load();
    const target = getFilePath();
    if (!target) return false;
    const payload = {
      version: 1,
      activeThreadId: data.activeThreadId,
      threads: data.threads.slice(0, MAX_THREADS).map((t) => ({
        id: t.id,
        title: t.title || deriveTitle(t.messages),
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        messages: (t.messages || [])
          .slice(-MAX_MESSAGES_PER_THREAD)
          .map(sanitizeUiMessage)
          .filter(Boolean),
        llmConversation: (t.llmConversation || [])
          .slice(-MAX_LLM_PER_THREAD)
          .map(sanitizeLlmMessage)
          .filter(Boolean),
      })),
      memories: data.memories.slice(0, MAX_MEMORIES).map(sanitizeMemory).filter(Boolean),
    };
    const tmp = `${target}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
      try {
        fs.chmodSync(tmp, 0o600);
      } catch {
        /* Windows */
      }
      fs.renameSync(tmp, target);
      return true;
    } catch {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ignore */
      }
      return false;
    }
  }

  function getActiveThread() {
    load();
    return ensureActiveThread();
  }

  function listThreadsSummary() {
    load();
    ensureActiveThread();
    return data.threads.map((t) => ({
      id: t.id,
      title: t.title || deriveTitle(t.messages),
      updatedAt: t.updatedAt,
      messageCount: Array.isArray(t.messages) ? t.messages.length : 0,
      active: t.id === data.activeThreadId,
    }));
  }

  function createThread(title = 'Новый диалог') {
    load();
    // Если текущий диалог уже пуст, просто переиспользуем его.
    const current = ensureActiveThread();
    if (!current.messages.length && !current.llmConversation.length) {
      current.title = title;
      current.updatedAt = Date.now();
      save();
      return current;
    }
    const fresh = createEmptyThread(title);
    data.threads.unshift(fresh);
    if (data.threads.length > MAX_THREADS) {
      data.threads = data.threads.slice(0, MAX_THREADS);
    }
    data.activeThreadId = fresh.id;
    save();
    return fresh;
  }

  function switchThread(id) {
    load();
    const target = data.threads.find((t) => t.id === id);
    if (!target) return null;
    data.activeThreadId = target.id;
    save();
    return target;
  }

  function deleteThread(id) {
    load();
    const idx = data.threads.findIndex((t) => t.id === id);
    if (idx < 0) return false;
    data.threads.splice(idx, 1);
    ensureActiveThread();
    save();
    return true;
  }

  function renameThread(id, rawTitle) {
    load();
    const target = data.threads.find((t) => t.id === id);
    const clean = String(rawTitle || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 64);
    if (!target || !clean) return false;
    target.title = clean;
    target.updatedAt = Date.now();
    save();
    return true;
  }

  function touchActiveThread() {
    load();
    const active = ensureActiveThread();
    active.updatedAt = Date.now();
    if (!active.title || active.title === 'Новый диалог') {
      active.title = deriveTitle(active.messages);
    }
    // Поднимаем активный непустой диалог наверх списка.
    const idx = data.threads.findIndex((t) => t.id === active.id);
    if (idx > 0 && active.messages.length > 0) {
      data.threads.splice(idx, 1);
      data.threads.unshift(active);
    }
    save();
    return active;
  }

  function clearActiveThread() {
    load();
    const active = ensureActiveThread();
    active.messages = [];
    active.llmConversation = [];
    active.title = 'Новый диалог';
    active.updatedAt = Date.now();
    save();
    return active;
  }

  function listMemories() {
    load();
    return data.memories.map((m) => ({ ...m }));
  }

  function saveMemory(rawText, category = 'general') {
    load();
    const clean = String(rawText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_MEMORY_LEN);
    if (!clean) return { ok: false, error: 'Укажите текст заметки для памяти' };
    const lower = clean.toLowerCase();
    const existing = data.memories.find((m) => m.text.toLowerCase() === lower);
    if (existing) {
      existing.updatedAt = Date.now();
      existing.category = String(category || existing.category || 'general').slice(0, 24);
      save();
      return { ok: true, memory: { ...existing }, duplicate: true };
    }
    const entry = sanitizeMemory({ text: clean, category, updatedAt: Date.now() });
    data.memories.unshift(entry);
    if (data.memories.length > MAX_MEMORIES) {
      data.memories = data.memories.slice(0, MAX_MEMORIES);
    }
    save();
    return { ok: true, memory: { ...entry } };
  }

  function deleteMemory(idOrQuery) {
    load();
    const q = String(idOrQuery || '').trim();
    if (!q) return { ok: false, error: 'Укажите id или фрагмент записи памяти' };
    const qLower = q.toLowerCase();
    const idx = data.memories.findIndex((m) => m.id === q || m.text.toLowerCase().includes(qLower));
    if (idx < 0) return { ok: false, error: 'Запись памяти не найдена' };
    const [removed] = data.memories.splice(idx, 1);
    save();
    return { ok: true, removed };
  }

  function clearMemories() {
    load();
    const count = data.memories.length;
    data.memories = [];
    save();
    return { ok: true, removedCount: count };
  }

  function resetLoaded() {
    loaded = false;
  }

  return {
    load,
    save,
    resetLoaded,
    getActiveThread,
    listThreadsSummary,
    createThread,
    switchThread,
    deleteThread,
    renameThread,
    touchActiveThread,
    clearActiveThread,
    listMemories,
    saveMemory,
    deleteMemory,
    clearMemories,
  };
}

const defaultStore = createAiStore();

module.exports = {
  createAiStore,
  defaultStore,
  deriveTitle,
  MAX_THREADS,
  MAX_MEMORIES,
};
