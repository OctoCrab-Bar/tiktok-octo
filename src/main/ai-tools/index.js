'use strict';

const { normalizePluginId, validateJsSyntax, validatePluginStatic } = require('../ai-plugin-check');
const plugins = require('../plugins');
const { TOOL_DEFINITIONS } = require('./definitions');
const {
  probeCurrentVideo,
  getAppContext,
  execTikTokSearch,
  execTikTokNavigate,
  execManageTabs,
  execControlPlayer,
  execTikTokInteract,
  execAppActions,
} = require('./browser-tools');
const {
  verifyInstalledPluginRuntime,
  execBundleTools,
  execPluginTools,
} = require('./bundles-plugins');
const { resolveColorHex, execCustomizeUi } = require('./ui-custom-tools');
const {
  captureCurrentFrame,
  execConfigureSettings,
  execDownloadCurrentVideo,
  execLibraryAndNotes,
  execInspectVisual,
  execAgentMemory,
  execWatchStatsAndDownloads,
} = require('./settings-media');
const { execChatAction } = require('./chat-tools');

function isToolParallelSafe(name, args = {}) {
  if (name === 'get_app_context') return true;
  if (name === 'manage_tabs' && args?.action === 'list') return true;
  if (
    name === 'watch_stats_and_downloads' &&
    (args?.action === 'get_stats' || args?.action === 'list_downloads')
  ) {
    return true;
  }
  if (name === 'agent_memory' && args?.action === 'list') return true;
  if (
    name === 'library_and_notes' &&
    (args?.action === 'list_library' ||
      args?.action === 'search_library' ||
      args?.action === 'list_history' ||
      args?.action === 'list_creator_notes')
  ) {
    return true;
  }
  if (name === 'bundle_tools' && args?.action === 'list_catalog') return true;
  if (
    name === 'plugin_tools' &&
    (args?.action === 'get_docs' ||
      args?.action === 'list' ||
      args?.action === 'read_files' ||
      args?.action === 'diagnose')
  ) {
    return true;
  }
  return false;
}

const MAX_TOOL_RESULT_JSON_CHARS = 28_000;

function sanitizeToolResultForLlm(result) {
  if (!result || typeof result !== 'object') return JSON.stringify(result ?? {});
  let clean = result;
  if ('_attachImage' in result) {
    clean = { ...result };
    delete clean._attachImage;
  }
  const serialized = JSON.stringify(clean);
  if (serialized.length <= MAX_TOOL_RESULT_JSON_CHARS) return serialized;
  return JSON.stringify({
    ok: Boolean(clean.ok),
    truncated: true,
    preview: serialized.slice(0, MAX_TOOL_RESULT_JSON_CHARS - 200),
    note: 'Ответ инструмента усечён из-за большого объёма.',
  });
}

async function executeTool(name, args = {}, options = {}) {
  switch (name) {
    case 'get_app_context':
      return getAppContext();
    case 'tiktok_interact':
      return execTikTokInteract(args, options);
    case 'tiktok_search':
      return execTikTokSearch(args);
    case 'tiktok_navigate':
      return execTikTokNavigate(args);
    case 'manage_tabs':
      return execManageTabs(args);
    case 'control_player':
      return execControlPlayer(args);
    case 'configure_settings':
      return execConfigureSettings(args);
    case 'customize_ui':
      return execCustomizeUi(args);
    case 'download_current_video':
      return execDownloadCurrentVideo(args);
    case 'library_and_notes':
      return execLibraryAndNotes(args);
    case 'inspect_visual':
      return execInspectVisual(args);
    case 'agent_memory':
      return execAgentMemory(args);
    case 'watch_stats_and_downloads':
      return execWatchStatsAndDownloads(args);
    case 'chat_action':
      return execChatAction(args, options);
    case 'app_actions':
      return execAppActions(args);
    case 'bundle_tools':
      return execBundleTools(args, options);
    case 'plugin_tools':
      return execPluginTools(args, options);
    default:
      return { ok: false, error: `Неизвестный инструмент: ${name}` };
  }
}

async function executeConfirmation(item) {
  if (!item || typeof item !== 'object') {
    return { ok: false, error: 'Запрос подтверждения не найден' };
  }
  if (item.kind === 'plugin_install') {
    const buf = Buffer.from(String(item.bufferBase64 || ''), 'base64');
    if (!buf.length) return { ok: false, error: 'Пакет плагина пуст' };
    const res = await plugins.installFromBuffer(buf, {
      source: item.source || 'ai',
      auto: true,
      enable: item.enable !== false,
    });
    return res;
  }
  if (item.kind === 'bundle_apply') {
    return execBundleTools(item.actionArgs || {}, { confirmActions: false, bypassConfirm: true });
  }
  if (item.kind === 'tiktok_comment') {
    return execTikTokInteract(item.actionArgs || {}, {
      confirmActions: false,
      bypassConfirm: true,
    });
  }
  if (item.kind === 'plugin_remove') {
    return execPluginTools(item.actionArgs || {}, { confirmActions: false, bypassConfirm: true });
  }
  if (item.kind === 'chat_send') {
    return execChatAction(item.actionArgs || {}, { confirmActions: false, bypassConfirm: true });
  }
  return { ok: false, error: 'Неизвестный тип подтверждения' };
}

module.exports = {
  TOOL_DEFINITIONS,
  executeTool,
  executeConfirmation,
  verifyInstalledPluginRuntime,
  captureCurrentFrame,
  isToolParallelSafe,
  sanitizeToolResultForLlm,
  resolveColorHex,
  probeCurrentVideo,
  normalizePluginId,
  validateJsSyntax,
  validatePluginStatic,
};
