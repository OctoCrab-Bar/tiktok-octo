'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Мост для плагина.
 *
 * Плагин видит только этот объект: ни require, ни process, ни ipcRenderer.
 * Все вызовы уходят в main, где проверяются разрешения из манифеста. Сами
 * колбэки живут здесь, в preload, поэтому плагин не может подменить обработчик
 * команды уже после регистрации.
 */

const arg = process.argv.find((value) => value.startsWith('--octo-plugin-id='));
let pluginId = arg ? arg.slice('--octo-plugin-id='.length) : '';

function reportError(error, { fatal = false } = {}) {
  const message =
    error && error.stack
      ? error.stack
      : error && typeof error === 'object' && typeof error.message === 'string'
        ? error.message
        : String(error);
  ipcRenderer.invoke('octo:plugin-api', 'log', { args: [message] }).catch(() => {});
  if (fatal) ipcRenderer.send('octo:plugin-runtime-error', message);
}

let init = { ok: false };
try {
  init = ipcRenderer.sendSync('octo:plugin-init');
} catch (error) {
  reportError(error, { fatal: true });
}

if (!init || !init.ok) {
  throw new Error(`Плагин ${pluginId || '(без id)'} не зарегистрирован в приложении`);
}

if (init.container !== true) {
  (() => {
    if (!pluginId && init.plugin?.id) pluginId = String(init.plugin.id);

    let settings = { ...(init.settings || {}) };
    let permissions = [...(init.plugin.permissions || [])];
    let activated = false;
    const activateHandlers = [];
    const deactivateHandlers = [];
    const pageReadyHandlers = [];
    const pageNavigateHandlers = [];
    const settingsHandlers = [];
    const permissionHandlers = [];
    const settingActionHandlers = [];
    const themeHandlers = [];
    const playbackHandlers = [];
    const pageMessageHandlers = [];
    const videoChangeHandlers = [];
    const resourceHandlers = [];
    const downloadChangeHandlers = [];
    const windowMessageHandlers = [];
    const windowCloseHandlers = [];
    const tabsChangeHandlers = [];
    const appStateHandlers = [];
    const alarmHandlers = [];
    const activeStreams = new Map();
    const earlyStreamEvents = new Map();
    const activeSockets = new Map();
    const earlyWsEvents = new Map();
    const activeAiStreams = new Map();
    const earlyAiStreamEvents = new Map();
    const activeLocalServers = new Map();
    const i18nHandlers = [];
    const chatStatusHandlers = [];
    const streaksHandlers = [];
    const chatSlashHandlers = new Map();
    const omniboxHandlers = new Map();
    let i18nBundle =
      init.i18n && typeof init.i18n === 'object'
        ? {
            locale: String(init.i18n.locale || 'ru'),
            dir: init.i18n.dir === 'rtl' ? 'rtl' : 'ltr',
            messages: { ...(init.i18n.messages || {}) },
          }
        : { locale: 'ru', dir: 'ltr', messages: {} };

    function formatI18nTemplate(template, params) {
      const out = String(template ?? '');
      if (!params || typeof params !== 'object') return out;
      if (Array.isArray(params)) {
        return out.replace(/\{(\d+)\}/g, (full, idx) => {
          const i = Number(idx);
          return i >= 0 && i < params.length && params[i] !== undefined ? String(params[i]) : full;
        });
      }
      return out.replace(/\{([a-zA-Z0-9._-]+)\}/g, (full, name) =>
        Object.prototype.hasOwnProperty.call(params, name) && params[name] !== undefined
          ? String(params[name])
          : full,
      );
    }
    const deepLinkHandlers = [];
    const serviceHandlers = new Map();
    const busHandlers = new Map();
    const widgetHandlers = new Map();
    const aiToolHandlers = new Map();
    const pageRpcHandlers = new Map();
    const pendingPageRpc = new Map();
    const windowRpcHandlers = new Map();
    const pendingWindowRpc = new Map();
    let rpcSeq = 0;
    const watchers = new Map();
    const commands = new Map();
    const panelRows = new Map();
    const contextItems = new Map();
    const shortcuts = new Map();
    const toolbarHandlers = new Map();

    function register(list, callback) {
      if (typeof callback !== 'function') return () => {};
      list.push(callback);
      return () => {
        const index = list.indexOf(callback);
        if (index >= 0) list.splice(index, 1);
      };
    }

    async function runHandler(callback, ...args) {
      try {
        return await callback(...args);
      } catch (error) {
        reportError(error);
        return undefined;
      }
    }

    function runAll(list, ...args) {
      for (const callback of [...list]) runHandler(callback, ...args);
    }

    async function call(method, payload) {
      const response = await ipcRenderer.invoke('octo:plugin-api', method, payload);
      if (!response || response.ok !== true) {
        // Простой объект, а не Error: contextBridge теряет свои поля у Error,
        // а __octo_shim.js в мире плагина собирает из него Error со status/mimeType/code.
        const err = {
          __octoError: true,
          message: String(response?.error || 'Плагин: вызов API отклонён'),
        };
        if (response?.code !== undefined) err.code = response.code;
        if (response?.retryAfterMs !== undefined) err.retryAfterMs = response.retryAfterMs;
        if (response?.permission !== undefined) err.permission = response.permission;
        if (response?.status !== undefined) err.status = response.status;
        if (response?.mimeType !== undefined) err.mimeType = response.mimeType;
        throw err;
      }
      return response.result;
    }

    async function addCommand(spec) {
      if (!spec || typeof spec !== 'object') throw new Error('commands.add: нужен объект');
      if (typeof spec.id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(spec.id)) {
        throw new Error('commands.add: некорректный id');
      }
      if (typeof spec.title !== 'string' || !spec.title.trim()) {
        throw new Error('commands.add: нужен title');
      }
      if (typeof spec.run !== 'function') throw new Error('commands.add: нужен run()');

      commands.set(spec.id, spec.run);
      try {
        return await call('command.add', {
          id: spec.id,
          title: spec.title,
          description: spec.description,
        });
      } catch (error) {
        commands.delete(spec.id);
        throw error;
      }
    }

    async function addPanelRow(spec) {
      if (!spec || typeof spec !== 'object') throw new Error('ui.panelRow: нужен объект');
      if (typeof spec.id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(spec.id)) {
        throw new Error('ui.panelRow: некорректный id');
      }
      if (typeof spec.label !== 'string' || !spec.label.trim()) {
        throw new Error('ui.panelRow: нужен label');
      }
      if (typeof spec.run !== 'function') throw new Error('ui.panelRow: нужен run()');

      panelRows.set(spec.id, spec.run);
      try {
        return await call('panel.add', {
          id: spec.id,
          label: spec.label,
          description: spec.description,
          badge: spec.badge,
        });
      } catch (error) {
        panelRows.delete(spec.id);
        throw error;
      }
    }

    async function updatePanelRow(id, patch) {
      if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(id)) {
        throw new Error('ui.updatePanelRow: некорректный id');
      }
      const options = patch && typeof patch === 'object' ? patch : {};
      const prevRun = panelRows.get(id);
      const hadRun = panelRows.has(id);
      if (typeof options.run === 'function') panelRows.set(id, options.run);
      try {
        return await call('panel.update', {
          id,
          label: options.label,
          description: options.description,
          badge: options.badge,
        });
      } catch (err) {
        if (typeof options.run === 'function') {
          if (hadRun) panelRows.set(id, prevRun);
          else panelRows.delete(id);
        }
        throw err;
      }
    }

    async function addContextItem(spec) {
      if (!spec || typeof spec !== 'object') throw new Error('ui.contextMenu.add: нужен объект');
      if (typeof spec.id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(spec.id)) {
        throw new Error('ui.contextMenu.add: некорректный id');
      }
      if (typeof spec.title !== 'string' || !spec.title.trim()) {
        throw new Error('ui.contextMenu.add: нужен title');
      }
      if (typeof spec.run !== 'function') throw new Error('ui.contextMenu.add: нужен run()');

      contextItems.set(spec.id, spec.run);
      try {
        return await call('contextMenu.add', {
          id: spec.id,
          title: spec.title,
          description: spec.description,
        });
      } catch (error) {
        contextItems.delete(spec.id);
        throw error;
      }
    }

    async function addShortcut(spec) {
      if (!spec || typeof spec !== 'object') throw new Error('shortcuts.add: нужен объект');
      if (typeof spec.id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(spec.id)) {
        throw new Error('shortcuts.add: некорректный id');
      }
      if (typeof spec.title !== 'string' || !spec.title.trim()) {
        throw new Error('shortcuts.add: нужен title');
      }
      if (typeof spec.run !== 'function') throw new Error('shortcuts.add: нужен run()');
      if (typeof spec.accelerator !== 'string' || !spec.accelerator.trim()) {
        throw new Error('shortcuts.add: нужен accelerator');
      }

      shortcuts.set(spec.id, spec.run);
      try {
        return await call('shortcuts.add', {
          id: spec.id,
          title: spec.title,
          accelerator: spec.accelerator,
        });
      } catch (error) {
        shortcuts.delete(spec.id);
        throw error;
      }
    }

    async function addToolbarButton(spec) {
      if (!spec || typeof spec !== 'object') throw new Error('ui.toolbar.add: нужен объект');
      if (typeof spec.id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(spec.id)) {
        throw new Error('ui.toolbar.add: некорректный id');
      }
      if (typeof spec.title !== 'string' || !spec.title.trim()) {
        throw new Error('ui.toolbar.add: нужен title');
      }
      if (typeof spec.run !== 'function') throw new Error('ui.toolbar.add: нужен run()');

      toolbarHandlers.set(spec.id, spec.run);
      try {
        return await call('ui.toolbar.add', {
          id: spec.id,
          title: spec.title,
          icon: spec.icon,
          badge: spec.badge,
          active: spec.active,
        });
      } catch (error) {
        toolbarHandlers.delete(spec.id);
        throw error;
      }
    }

    async function updateToolbarButton(id, patch) {
      if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(id)) {
        throw new Error('ui.toolbar.update: некорректный id');
      }
      const options = patch && typeof patch === 'object' ? patch : {};
      const prevRun = toolbarHandlers.get(id);
      const hadRun = toolbarHandlers.has(id);
      if (typeof options.run === 'function') toolbarHandlers.set(id, options.run);
      return call('ui.toolbar.update', {
        id,
        title: options.title,
        icon: options.icon,
        badge: options.badge,
        active: options.active,
      }).catch((err) => {
        if (typeof options.run === 'function') {
          if (hadRun) toolbarHandlers.set(id, prevRun);
          else toolbarHandlers.delete(id);
        }
        throw err;
      });
    }

    function resourceMatchesFilter(item, filter) {
      if (!filter || typeof filter !== 'object') return true;
      if (filter.kind && filter.kind !== 'all') {
        if (filter.kind === 'media') {
          if (item.kind !== 'video' && item.kind !== 'audio') return false;
        } else if (item.kind !== filter.kind) {
          return false;
        }
      }
      if (typeof filter.mimePrefix === 'string' && filter.mimePrefix.trim()) {
        if (!String(item.mimeType || '').startsWith(filter.mimePrefix.trim().toLowerCase())) {
          return false;
        }
      }
      if (typeof filter.host === 'string' && filter.host.trim()) {
        const wantedHost = filter.host.trim().toLowerCase();
        const itemHost = String(item.host || '').toLowerCase();
        if (itemHost !== wantedHost && !itemHost.endsWith(`.${wantedHost}`)) {
          return false;
        }
      }
      if (typeof filter.urlIncludes === 'string' && filter.urlIncludes) {
        if (!String(item.url || '').includes(filter.urlIncludes)) return false;
      }
      const since = Number(filter.since) || 0;
      if (since > 0 && Number(item.timestamp || 0) < since) {
        return false;
      }
      return true;
    }

    ipcRenderer.on('octo:plugin-event', (_event, message) => {
      if (!message || typeof message !== 'object') return;
      switch (message.type) {
        case 'activate':
          activated = true;
          runAll(activateHandlers);
          break;
        case 'deactivate':
          Promise.allSettled(deactivateHandlers.map((callback) => runHandler(callback))).finally(
            () => {
              ipcRenderer.send('octo:plugin-event-done', message.token);
            },
          );
          break;
        case 'page-ready':
          runAll(pageReadyHandlers, {
            url: message.url || '',
            title: message.title || '',
            ...(message.tabId ? { tabId: message.tabId } : {}),
          });
          break;
        case 'page-navigate':
          runAll(pageNavigateHandlers, {
            url: message.url || '',
            title: message.title || '',
            ...(message.tabId ? { tabId: message.tabId } : {}),
          });
          break;
        case 'settings-changed':
          settings = { ...(message.settings || {}) };
          runAll(settingsHandlers, { ...settings });
          break;
        case 'permissions-changed':
          permissions = Array.isArray(message.permissions) ? [...message.permissions] : [];
          runAll(permissionHandlers, [...permissions]);
          break;
        case 'setting-action':
          runAll(settingActionHandlers, String(message.key || ''));
          break;
        case 'theme-changed':
          runAll(themeHandlers, {
            mode: message.mode || 'dark',
            dark: Boolean(message.dark),
            amoled: Boolean(message.amoled),
            palette: message.palette || 'octo-lavender',
            tokens: message.tokens || {},
          });
          break;
        case 'playback-changed':
          runAll(playbackHandlers, {
            playing: Boolean(message.playing),
            muted: Boolean(message.muted),
            volume: Number(message.volume ?? 1),
            speed: Number(message.speed ?? 1),
            url: message.url || '',
          });
          break;
        case 'page-watch': {
          const handler = watchers.get(message.id);
          if (handler) {
            const eventPayload = {
              id: message.id,
              count: Number(message.count) || 0,
              matched: Boolean(message.matched),
              texts: Array.isArray(message.texts) ? message.texts : [],
            };
            if (Array.isArray(message.items)) eventPayload.items = message.items;
            runHandler(handler, eventPayload);
          }
          break;
        }
        case 'page-message': {
          const channel = String(message.channel || '');
          const target = message.target === 'chat' ? 'chat' : 'page';
          const tabId = typeof message.tabId === 'string' ? message.tabId : '';
          const replyTarget = target === 'chat' ? 'chat' : tabId ? { tabId } : 'page';
          const data = message.data;
          if (channel === '__octo_rpc_res' && data && typeof data === 'object' && data.rpcId) {
            const waiter = pendingPageRpc.get(data.rpcId);
            if (waiter) {
              pendingPageRpc.delete(data.rpcId);
              clearTimeout(waiter.timer);
              if (data.ok) waiter.resolve(data.result);
              else waiter.reject(new Error(String(data.error || 'RPC error')));
            }
            break;
          }
          if (channel === '__octo_rpc_req' && data && typeof data === 'object' && data.rpcId) {
            const handler = pageRpcHandlers.get(String(data.method || ''));
            if (!handler) {
              call('page.postMessage', {
                channel: '__octo_rpc_res',
                target: replyTarget,
                data: {
                  rpcId: data.rpcId,
                  ok: false,
                  error: `Метод не зарегистрирован в плагине: ${String(data.method || '')}`,
                },
              }).catch(() => {});
              break;
            }
            Promise.resolve()
              .then(() => handler(data.data, { target, ...(tabId ? { tabId } : {}) }))
              .then(
                (result) =>
                  call('page.postMessage', {
                    channel: '__octo_rpc_res',
                    target: replyTarget,
                    data: { rpcId: data.rpcId, ok: true, result },
                  }),
                (err) =>
                  call('page.postMessage', {
                    channel: '__octo_rpc_res',
                    target: replyTarget,
                    data: {
                      rpcId: data.rpcId,
                      ok: false,
                      error: String((err && err.message) || err),
                    },
                  }),
              )
              .catch(() => {});
            break;
          }
          for (const entry of [...pageMessageHandlers]) {
            if (entry.channel === null) {
              runHandler(entry.callback, {
                channel,
                data,
                target,
                ...(tabId ? { tabId } : {}),
              });
            } else if (entry.channel === channel) {
              runHandler(entry.callback, data, channel, target);
            }
          }
          break;
        }
        case 'video-changed':
          runAll(videoChangeHandlers, message);
          break;
        case 'page-resource': {
          const item = message.item;
          if (!item) break;
          for (const entry of [...resourceHandlers]) {
            if (resourceMatchesFilter(item, entry.filter)) {
              runHandler(entry.callback, item);
            }
          }
          break;
        }
        case 'downloads-changed':
          if (message.item) runAll(downloadChangeHandlers, message.item);
          break;
        case 'window-message': {
          const winId = String(message.id || '');
          const data = message.data;
          if (data && typeof data === 'object' && data.__octoRpc === 'res' && data.rpcId) {
            const waiter = pendingWindowRpc.get(data.rpcId);
            if (waiter) {
              pendingWindowRpc.delete(data.rpcId);
              clearTimeout(waiter.timer);
              if (data.ok) waiter.resolve(data.result);
              else waiter.reject(new Error(String(data.error || 'RPC error')));
            }
            break;
          }
          if (data && typeof data === 'object' && data.__octoRpc === 'req' && data.rpcId) {
            const methodName = String(data.method || '');
            const handler =
              windowRpcHandlers.get(`${winId}::${methodName}`) || windowRpcHandlers.get(methodName);
            if (!handler) {
              call('ui.window.postMessage', {
                id: winId || 'main',
                data: {
                  __octoRpc: 'res',
                  rpcId: data.rpcId,
                  ok: false,
                  error: `Метод не зарегистрирован в плагине: ${methodName}`,
                },
              }).catch(() => {});
              break;
            }
            Promise.resolve()
              .then(() => handler(data.data, { id: winId }))
              .then((result) =>
                call('ui.window.postMessage', {
                  id: winId || 'main',
                  data: { __octoRpc: 'res', rpcId: data.rpcId, ok: true, result },
                }),
              )
              .catch((err) =>
                call('ui.window.postMessage', {
                  id: winId || 'main',
                  data: {
                    __octoRpc: 'res',
                    rpcId: data.rpcId,
                    ok: false,
                    error: String((err && err.message) || err),
                  },
                }),
              )
              .catch(() => {});
            break;
          }
          runAll(windowMessageHandlers, { id: winId, data });
          break;
        }
        case 'window-closed':
          runAll(windowCloseHandlers, { id: String(message.id || '') });
          break;
        case 'toolbar': {
          const handler = toolbarHandlers.get(message.id);
          if (handler) runHandler(handler);
          break;
        }
        case 'widget-click': {
          const handler = widgetHandlers.get(message.id);
          if (handler) runHandler(handler, String(message.id || ''));
          break;
        }
        case 'ws-message': {
          const wsId = String(message.wsId || '');
          const rec = activeSockets.get(wsId);
          if (rec) runAll(rec.messageHandlers, message.data, { binary: Boolean(message.binary) });
          else if (wsId) {
            const q = earlyWsEvents.get(wsId) || [];
            q.push({ kind: 'message', data: message.data, binary: Boolean(message.binary) });
            earlyWsEvents.set(wsId, q);
          }
          break;
        }
        case 'ws-close': {
          const wsId = String(message.wsId || '');
          const rec = activeSockets.get(wsId);
          const ev = {
            code: Number(message.code) || 1000,
            reason: String(message.reason || ''),
            wasClean: Boolean(message.wasClean),
          };
          if (rec) {
            activeSockets.delete(wsId);
            runAll(rec.closeHandlers, ev);
          } else if (wsId) {
            const q = earlyWsEvents.get(wsId) || [];
            q.push({ kind: 'close', ev });
            earlyWsEvents.set(wsId, q);
          }
          break;
        }
        case 'ws-error': {
          const wsId = String(message.wsId || '');
          const rec = activeSockets.get(wsId);
          const err = new Error(String(message.error || 'Ошибка WebSocket'));
          if (rec) runAll(rec.errorHandlers, err);
          else if (wsId) {
            const q = earlyWsEvents.get(wsId) || [];
            q.push({ kind: 'error', err });
            earlyWsEvents.set(wsId, q);
          }
          break;
        }
        case 'omnibox-query': {
          const reqId = String(message.reqId || '');
          const prov = omniboxHandlers.get(String(message.providerId || ''));
          if (!prov || typeof prov.onQuery !== 'function') {
            ipcRenderer.send('octo:plugin-omnibox-result', { reqId, items: [] });
            break;
          }
          Promise.resolve()
            .then(() =>
              prov.onQuery(String(message.query || ''), {
                rawQuery: String(message.rawQuery || ''),
              }),
            )
            .then((items) =>
              ipcRenderer.send('octo:plugin-omnibox-result', {
                reqId,
                items: Array.isArray(items) ? items : [],
              }),
            )
            .catch(() => ipcRenderer.send('octo:plugin-omnibox-result', { reqId, items: [] }));
          break;
        }
        case 'omnibox-select': {
          const prov = omniboxHandlers.get(String(message.providerId || ''));
          if (prov && typeof prov.onSelect === 'function') {
            runHandler(prov.onSelect, String(message.itemId || ''), {
              inTab: Boolean(message.inTab),
            });
          }
          break;
        }
        case 'deep-link':
          runAll(deepLinkHandlers, {
            path: String(message.path || '/'),
            query: message.query && typeof message.query === 'object' ? message.query : {},
            hash: String(message.hash || ''),
            url: String(message.url || ''),
          });
          break;
        case 'service-call': {
          const rpcId = String(message.rpcId || '');
          const svcName = String(message.name || '');
          const handler = serviceHandlers.get(svcName);
          if (!handler) {
            ipcRenderer.send('octo:plugin-service-result', {
              rpcId,
              ok: false,
              error: `Сервис «${svcName}» не зарегистрирован`,
            });
            break;
          }
          Promise.resolve()
            .then(() => handler(message.args ?? null, { callerId: String(message.callerId || '') }))
            .then((result) =>
              ipcRenderer.send('octo:plugin-service-result', { rpcId, ok: true, result }),
            )
            .catch((err) =>
              ipcRenderer.send('octo:plugin-service-result', {
                rpcId,
                ok: false,
                error: String((err && err.message) || err),
              }),
            );
          break;
        }
        case 'bus-event': {
          const topic = String(message.topic || '');
          const meta = { topic, from: String(message.from || '') };
          const exact = busHandlers.get(topic);
          if (exact) runAll(exact, message.data ?? null, meta);
          const wildcard = busHandlers.get('*');
          if (wildcard) runAll(wildcard, message.data ?? null, meta);
          break;
        }
        case 'ai-stream-delta': {
          const streamId = String(message.streamId || '');
          const rec = activeAiStreams.get(streamId);
          if (rec) {
            if (rec.onDelta) runHandler(rec.onDelta, String(message.delta || ''));
          } else if (streamId) {
            const q = earlyAiStreamEvents.get(streamId) || [];
            q.push({ kind: 'delta', delta: String(message.delta || '') });
            earlyAiStreamEvents.set(streamId, q);
          }
          break;
        }
        case 'ai-stream-end': {
          const streamId = String(message.streamId || '');
          const rec = activeAiStreams.get(streamId);
          if (rec) {
            activeAiStreams.delete(streamId);
            rec.finish(message);
          } else if (streamId) {
            const q = earlyAiStreamEvents.get(streamId) || [];
            q.push({ kind: 'end', message });
            earlyAiStreamEvents.set(streamId, q);
          }
          break;
        }
        case 'command': {
          const handler = commands.get(message.id);
          if (handler) runHandler(handler, message.payload);
          break;
        }
        case 'panel-row': {
          const handler = panelRows.get(message.id);
          if (handler) runHandler(handler);
          break;
        }
        case 'context-menu': {
          const handler = contextItems.get(message.id);
          if (handler) runHandler(handler, message.context || {});
          break;
        }
        case 'shortcut': {
          const handler = shortcuts.get(message.id);
          if (handler) runHandler(handler);
          break;
        }
        case 'tabs-changed':
          runAll(tabsChangeHandlers, message);
          break;
        case 'app-state-changed':
          runAll(appStateHandlers, message);
          break;
        case 'alarm':
          runAll(alarmHandlers, {
            id: String(message.id || ''),
            scheduledAt: Number(message.scheduledAt) || 0,
            firedAt: Number(message.firedAt) || Date.now(),
          });
          break;
        case 'i18n-change':
          i18nBundle = {
            locale: String(message.locale || 'ru'),
            dir: message.dir === 'rtl' ? 'rtl' : 'ltr',
            messages: { ...(message.messages || {}) },
          };
          runAll(i18nHandlers, {
            locale: i18nBundle.locale,
            dir: i18nBundle.dir,
            messages: { ...i18nBundle.messages },
          });
          break;
        case 'local-http-request': {
          const reqId = String(message.reqId || '');
          const handler = activeLocalServers.get(String(message.serverId || ''));
          if (!handler) {
            ipcRenderer.send('octo:plugin-local-http-response', {
              reqId,
              status: 404,
              headers: {},
              body: 'Not Found',
            });
            break;
          }
          Promise.resolve()
            .then(() =>
              handler({
                method: String(message.method || 'GET'),
                path: String(message.path || '/'),
                url: String(message.url || '/'),
                query: message.query && typeof message.query === 'object' ? message.query : {},
                headers:
                  message.headers && typeof message.headers === 'object' ? message.headers : {},
                body: String(message.body || ''),
              }),
            )
            .then((res) => {
              if (typeof res === 'string') {
                ipcRenderer.send('octo:plugin-local-http-response', {
                  reqId,
                  status: 200,
                  headers: { 'content-type': 'text/plain; charset=utf-8' },
                  body: res,
                });
                return;
              }
              if (
                res &&
                typeof res === 'object' &&
                ('body' in res || 'status' in res || 'headers' in res)
              ) {
                const rawHeaders =
                  res.headers && typeof res.headers === 'object' ? { ...res.headers } : {};
                let body = res.body ?? '';
                if (
                  body &&
                  typeof body === 'object' &&
                  !(body instanceof Uint8Array) &&
                  !ArrayBuffer.isView(body)
                ) {
                  body = JSON.stringify(body);
                  if (!Object.keys(rawHeaders).some((k) => k.toLowerCase() === 'content-type')) {
                    rawHeaders['content-type'] = 'application/json; charset=utf-8';
                  }
                }
                ipcRenderer.send('octo:plugin-local-http-response', {
                  reqId,
                  status: Number(res.status) || 200,
                  headers: rawHeaders,
                  body,
                });
                return;
              }
              if (res && typeof res === 'object') {
                ipcRenderer.send('octo:plugin-local-http-response', {
                  reqId,
                  status: 200,
                  headers: { 'content-type': 'application/json; charset=utf-8' },
                  body: JSON.stringify(res),
                });
                return;
              }
              ipcRenderer.send('octo:plugin-local-http-response', {
                reqId,
                status: 204,
                headers: {},
                body: '',
              });
            })
            .catch(() => {
              ipcRenderer.send('octo:plugin-local-http-response', {
                reqId,
                status: 500,
                headers: { 'content-type': 'text/plain; charset=utf-8' },
                body: 'Internal Plugin Error',
              });
            });
          break;
        }
        case 'chat-status':
          runAll(chatStatusHandlers, {
            open: Boolean(message.open),
            dock: String(message.dock || 'right'),
            unread: Number(message.unread || 0),
            repliesCount: Number(message.repliesCount || 0),
          });
          break;
        case 'streaks-change':
          runAll(streaksHandlers, message);
          break;
        case 'chat-slash-run': {
          const rpcId = String(message.rpcId || '');
          const handler = chatSlashHandlers.get(String(message.commandId || ''));
          if (!handler) {
            ipcRenderer.send('octo:plugin-chat-slash-result', {
              rpcId,
              ok: false,
              error: 'Обработчик команды не найден',
            });
            break;
          }
          Promise.resolve()
            .then(() =>
              handler({
                command: String(message.command || ''),
                args: String(message.args || ''),
                text: String(message.text || ''),
              }),
            )
            .then((res) => {
              if (typeof res === 'string') {
                ipcRenderer.send('octo:plugin-chat-slash-result', {
                  rpcId,
                  ok: true,
                  text: res,
                });
              } else if (res && typeof res === 'object') {
                ipcRenderer.send('octo:plugin-chat-slash-result', {
                  rpcId,
                  ok: true,
                  ...(typeof res.text === 'string' ? { text: res.text } : {}),
                  keepInput: Boolean(res.keepInput),
                });
              } else {
                ipcRenderer.send('octo:plugin-chat-slash-result', {
                  rpcId,
                  ok: true,
                  keepInput: false,
                });
              }
            })
            .catch((err) => {
              ipcRenderer.send('octo:plugin-chat-slash-result', {
                rpcId,
                ok: false,
                error: String((err && err.message) || err),
              });
            });
          break;
        }
        case 'net-stream-chunk': {
          const streamId = String(message.streamId || '');
          const rec = activeStreams.get(streamId);
          if (rec) {
            if (rec.onChunk) runHandler(rec.onChunk, message.chunk);
          } else if (streamId) {
            const buf = earlyStreamEvents.get(streamId) || [];
            buf.push({ kind: 'chunk', chunk: message.chunk });
            earlyStreamEvents.set(streamId, buf);
          }
          break;
        }
        case 'net-stream-end': {
          const streamId = String(message.streamId || '');
          const rec = activeStreams.get(streamId);
          if (rec) {
            activeStreams.delete(streamId);
            rec.finish(message);
          } else if (streamId) {
            const buf = earlyStreamEvents.get(streamId) || [];
            buf.push({ kind: 'end', message });
            earlyStreamEvents.set(streamId, buf);
          }
          break;
        }
        case 'ai-tool-call': {
          const rpcId = String(message.rpcId || '');
          const toolName = String(message.name || '');
          const handler = aiToolHandlers.get(toolName);
          if (!handler) {
            ipcRenderer.send('octo:plugin-ai-tool-result', {
              rpcId,
              ok: false,
              error: `Инструмент ${toolName} не зарегистрирован`,
            });
            break;
          }
          Promise.resolve()
            .then(() => handler(message.args || {}))
            .then((result) =>
              ipcRenderer.send('octo:plugin-ai-tool-result', { rpcId, ok: true, result }),
            )
            .catch((err) =>
              ipcRenderer.send('octo:plugin-ai-tool-result', {
                rpcId,
                ok: false,
                error: String((err && err.message) || err),
              }),
            );
          break;
        }
        default:
          break;
      }
    });

    window.addEventListener(
      'load',
      () => {
        ipcRenderer.invoke('octo:plugin-api', 'ready').catch(reportError);
      },
      { once: true },
    );

    window.addEventListener('error', (event) => {
      reportError(event.error || event.message || 'Неизвестная ошибка плагина', { fatal: true });
    });

    window.addEventListener('unhandledrejection', (event) => {
      reportError(event.reason || 'Необработанный Promise в плагине');
    });

    const api = {
      apiVersion: 1,
      plugin: Object.freeze({
        id: init.plugin.id,
        name: init.plugin.name,
        version: init.plugin.version,
        author: init.plugin.author,
        permissions: Object.freeze([...(init.plugin.permissions || [])]),
      }),
      app: Object.freeze({
        ...init.app,
        channel: String(init.app?.channel || 'stable'),
        updateChannel: String(init.app?.updateChannel || 'stable'),
        getState() {
          return call('app.getState', {});
        },
        onStateChange(callback) {
          return register(appStateHandlers, callback);
        },
        deepLinkUrl(subPath = '', query = null) {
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
          return `tiktok-octo://plugin/${encodeURIComponent(init.plugin.id)}${clean ? `/${clean}` : ''}${qs}`;
        },
      }),
      onDeepLink(callback) {
        return register(deepLinkHandlers, callback);
      },
      tabs: {
        list() {
          return call('tabs.list', {});
        },
        getActive() {
          return call('tabs.getActive', {});
        },
        open(url, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('tabs.open', {
            url: String(url || ''),
            background: opts.background === true,
            forceNew: opts.forceNew === true,
            title: typeof opts.title === 'string' ? opts.title : undefined,
          });
        },
        activate(id) {
          return call('tabs.activate', { id: String(id || 'feed') });
        },
        close(id) {
          return call('tabs.close', { id: String(id || '') });
        },
        onChange(callback) {
          return register(tabsChangeHandlers, callback);
        },
      },
      alarms: {
        create(id, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('alarms.create', {
            id: String(id || ''),
            delayMs: opts.delayMs,
            periodMs: opts.periodMs,
          });
        },
        clear(id) {
          return call('alarms.clear', { id: String(id || '') });
        },
        clearAll() {
          return call('alarms.clearAll', {});
        },
        list() {
          return call('alarms.list', {});
        },
        onAlarm(callback) {
          return register(alarmHandlers, callback);
        },
      },
      onActivate(callback) {
        const off = register(activateHandlers, callback);
        if (activated && typeof callback === 'function') runHandler(callback);
        return off;
      },
      onDeactivate(callback) {
        return register(deactivateHandlers, callback);
      },
      onPageReady(callback) {
        return register(pageReadyHandlers, callback);
      },
      onPageNavigate(callback) {
        return register(pageNavigateHandlers, callback);
      },
      onSettingsChange(callback) {
        return register(settingsHandlers, callback);
      },
      onSettingAction(callback) {
        return register(settingActionHandlers, callback);
      },
      onThemeChange(callback) {
        return register(themeHandlers, callback);
      },
      settings: {
        get() {
          return { ...settings };
        },
        set(key, value) {
          return call('settings.set', { key: String(key), value });
        },
      },
      theme: {
        get() {
          return call('theme.get', {});
        },
      },
      storage: {
        get(key) {
          return call('storage.get', { key: String(key) });
        },
        set(key, value) {
          return call('storage.set', { key: String(key), value });
        },
        remove(key) {
          return call('storage.remove', { key: String(key) });
        },
        clear() {
          return call('storage.clear', {});
        },
        keys() {
          return call('storage.keys', {});
        },
        usage() {
          return call('storage.usage', {});
        },
        getAll() {
          return call('storage.getAll', {});
        },
        setMany(entries) {
          return call('storage.setMany', { entries });
        },
      },
      files: {
        readText(filePath, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.readText', {
            path: String(filePath ?? ''),
            gzip: opts.gzip,
            fallback: opts.fallback,
          });
        },
        readJson(filePath, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.readJson', {
            path: String(filePath ?? ''),
            gzip: opts.gzip,
            fallback: opts.fallback,
          });
        },
        readBytes(filePath, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.readBytes', {
            path: String(filePath ?? ''),
            gzip: opts.gzip,
          });
        },
        readRange(filePath, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.readRange', {
            path: String(filePath ?? ''),
            offset: opts.offset,
            length: opts.length,
            encoding: opts.encoding,
          });
        },
        writeText(filePath, text, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.writeText', {
            path: String(filePath ?? ''),
            text,
            gzip: opts.gzip === true,
          });
        },
        writeJson(filePath, value, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.writeJson', {
            path: String(filePath ?? ''),
            value,
            pretty: opts.pretty === true,
            gzip: opts.gzip === true,
          });
        },
        writeBytes(filePath, data, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.writeBytes', {
            path: String(filePath ?? ''),
            data,
            encoding: opts.encoding,
            gzip: opts.gzip === true,
          });
        },
        append(filePath, text) {
          return call('files.append', { path: String(filePath ?? ''), text });
        },
        exists(filePath) {
          return call('files.exists', { path: String(filePath ?? '') });
        },
        stat(filePath) {
          return call('files.stat', { path: String(filePath ?? '') });
        },
        list(dir = '', options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.list', {
            dir: typeof dir === 'string' ? dir : '',
            recursive: opts.recursive === true,
            prefix: opts.prefix,
            ext: opts.ext,
            limit: opts.limit,
          });
        },
        mkdir(dirPath) {
          return call('files.mkdir', { path: String(dirPath ?? '') });
        },
        move(from, to, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.move', {
            from: String(from ?? ''),
            to: String(to ?? ''),
            overwrite: opts.overwrite === true,
          });
        },
        copy(from, to, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.copy', {
            from: String(from ?? ''),
            to: String(to ?? ''),
            overwrite: opts.overwrite === true,
          });
        },
        remove(filePath, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('files.remove', {
            path: String(filePath ?? ''),
            recursive: opts.recursive === true,
          });
        },
        clear() {
          return call('files.clear', {});
        },
        usage() {
          return call('files.usage', {});
        },
        pickOpen(options = {}) {
          return call('files.pickOpen', options && typeof options === 'object' ? options : {});
        },
        pickSave(options = {}) {
          return call('files.pickSave', options && typeof options === 'object' ? options : {});
        },
        reveal(filePath = '') {
          return call('files.reveal', { path: typeof filePath === 'string' ? filePath : '' });
        },
        url(relPath) {
          const clean = String(relPath || '')
            .trim()
            .replace(/^\/+/, '');
          if (
            !clean ||
            clean.includes('\\') ||
            clean.includes('\0') ||
            clean.includes('..') ||
            /^[a-zA-Z]+:/.test(clean)
          ) {
            throw new Error('files.url: некорректный относительный путь');
          }
          return `octo-plugin://${init.plugin.id}/__data/${clean}`;
        },
        jsonl: {
          append(filePath, recordOrRecords) {
            return call(
              'files.jsonl.append',
              Array.isArray(recordOrRecords)
                ? { path: String(filePath ?? ''), records: recordOrRecords }
                : { path: String(filePath ?? ''), record: recordOrRecords },
            );
          },
          query(filePath, options = {}) {
            const opts = options && typeof options === 'object' ? options : {};
            return call('files.jsonl.query', { ...opts, path: String(filePath ?? '') });
          },
          count(filePath, options = {}) {
            const opts = options && typeof options === 'object' ? options : {};
            return call('files.jsonl.count', { ...opts, path: String(filePath ?? '') });
          },
          compact(filePath, options = {}) {
            const opts = options && typeof options === 'object' ? options : {};
            return call('files.jsonl.compact', { ...opts, path: String(filePath ?? '') });
          },
        },
      },
      assets: {
        read(relPath, encoding = 'utf8') {
          return call('assets.read', { path: String(relPath), encoding });
        },
        list() {
          return call('assets.list', {});
        },
        url(relPath) {
          const clean = String(relPath || '')
            .trim()
            .replace(/^\/+/, '');
          if (
            !clean ||
            clean.includes('\\') ||
            clean.includes('\0') ||
            clean.includes('..') ||
            /^[a-zA-Z]+:/.test(clean)
          ) {
            throw new Error('assets.url: некорректный относительный путь');
          }
          return `octo-plugin://${init.plugin.id}/${clean}`;
        },
      },
      commands: {
        add(spec) {
          return addCommand(spec);
        },
        remove(id) {
          commands.delete(String(id));
          return call('command.remove', { id: String(id) });
        },
      },
      ui: {
        panelRow(spec) {
          return addPanelRow(spec);
        },
        updatePanelRow(id, patch) {
          return updatePanelRow(id, patch);
        },
        removePanelRow(id) {
          panelRows.delete(String(id));
          return call('panel.remove', { id: String(id) });
        },
        confirm(spec = {}) {
          const options = spec && typeof spec === 'object' ? spec : {};
          return call('ui.confirm', {
            title: options.title,
            message: options.message,
            confirmText: options.confirmText,
            cancelText: options.cancelText,
          });
        },
        prompt(spec = {}) {
          const options = spec && typeof spec === 'object' ? spec : {};
          return call('ui.prompt', {
            title: options.title,
            message: options.message,
            placeholder: options.placeholder,
            defaultValue: options.defaultValue,
            confirmText: options.confirmText,
            cancelText: options.cancelText,
          });
        },
        pick(spec = {}) {
          const options = spec && typeof spec === 'object' ? spec : {};
          return call('ui.pick', {
            title: options.title,
            placeholder: options.placeholder,
            items: options.items,
          });
        },
        contextMenu: {
          add(spec) {
            return addContextItem(spec);
          },
          remove(id) {
            contextItems.delete(String(id));
            return call('contextMenu.remove', { id: String(id) });
          },
        },
        overlay: {
          show(spec) {
            const options = spec && typeof spec === 'object' ? spec : {};
            return call('overlay.show', {
              id: options.id,
              text: String(options.text || '').slice(0, 200),
              subtext:
                typeof options.subtext === 'string' ? options.subtext.slice(0, 120) : undefined,
              progress: options.progress,
              position: options.position,
              tone: options.tone,
              target: options.target,
              timeoutMs: options.timeoutMs === 0 ? 0 : Number(options.timeoutMs) || 2500,
            });
          },
          hide(id, options = {}) {
            const opts = options && typeof options === 'object' ? options : {};
            return call('overlay.hide', { id: String(id), target: opts.target });
          },
        },
        window: {
          open(spec = {}) {
            return call('ui.window.open', spec);
          },
          update(idOrPatch, maybePatch) {
            const hasId = typeof idOrPatch === 'string';
            return call('ui.window.update', {
              id: hasId ? idOrPatch : 'main',
              patch: hasId ? maybePatch : idOrPatch,
            });
          },
          close(id = 'main') {
            return call('ui.window.close', { id: String(id) });
          },
          postMessage(idOrData, maybeData) {
            const hasTwo = arguments.length >= 2;
            return call('ui.window.postMessage', {
              id: hasTwo ? String(idOrData) : 'main',
              data: hasTwo ? maybeData : idOrData,
            });
          },
          onMessage(callback) {
            if (!permissions.includes('ui:window')) {
              throw new Error('Нет разрешения ui:window');
            }
            return register(windowMessageHandlers, callback);
          },
          onClose(callback) {
            if (!permissions.includes('ui:window')) {
              throw new Error('Нет разрешения ui:window');
            }
            return register(windowCloseHandlers, callback);
          },
          list() {
            return call('ui.window.list', {});
          },
          isOpen(id = 'main') {
            return call('ui.window.isOpen', { id: String(id) });
          },
          handle(method, handler) {
            if (!permissions.includes('ui:window')) {
              throw new Error('Нет разрешения ui:window');
            }
            const name = String(method || '').slice(0, 80);
            if (!name || typeof handler !== 'function') return () => {};
            windowRpcHandlers.set(name, handler);
            return () => {
              if (windowRpcHandlers.get(name) === handler) windowRpcHandlers.delete(name);
            };
          },
          invoke(idOrMethod, maybeMethodOrData, maybeDataOrOpts, maybeOpts) {
            let winId = 'main';
            let method = '';
            let data;
            let opts = {};
            if (typeof maybeMethodOrData === 'string') {
              winId = String(idOrMethod || 'main');
              method = maybeMethodOrData;
              data = maybeDataOrOpts;
              opts = maybeOpts && typeof maybeOpts === 'object' ? maybeOpts : {};
            } else {
              method = String(idOrMethod || '');
              data = maybeMethodOrData;
              opts = maybeDataOrOpts && typeof maybeDataOrOpts === 'object' ? maybeDataOrOpts : {};
            }
            const name = String(method || '').slice(0, 80);
            if (!name) return Promise.reject(new Error('ui.window.invoke: нужен method'));
            const timeoutMs = Math.min(60_000, Math.max(500, Number(opts?.timeoutMs) || 15_000));
            const rpcId = `win-${++rpcSeq}-${Date.now().toString(36)}`;
            return new Promise((resolve, reject) => {
              const timer = setTimeout(() => {
                pendingWindowRpc.delete(rpcId);
                reject(new Error(`ui.window.invoke(${name}): таймаут`));
              }, timeoutMs);
              pendingWindowRpc.set(rpcId, { resolve, reject, timer });
              call('ui.window.postMessage', {
                id: winId,
                data: { __octoRpc: 'req', rpcId, method: name, data },
              }).catch((err) => {
                clearTimeout(timer);
                pendingWindowRpc.delete(rpcId);
                reject(err);
              });
            });
          },
        },
        toolbar: {
          add(spec) {
            return addToolbarButton(spec);
          },
          update(id, patch) {
            return updateToolbarButton(id, patch);
          },
          remove(id) {
            toolbarHandlers.delete(String(id));
            return call('ui.toolbar.remove', { id: String(id) });
          },
        },
        atmosphere: {
          set(spec) {
            if (!spec || typeof spec !== 'object') {
              throw new Error('ui.atmosphere.set: нужен объект настроек');
            }
            return call('ui.atmosphere.set', spec);
          },
          clear() {
            return call('ui.atmosphere.clear', {});
          },
        },
        sidebar: {
          open(spec = {}) {
            return call('ui.sidebar.open', spec && typeof spec === 'object' ? spec : {});
          },
          update(patch = {}) {
            return call('ui.sidebar.update', patch && typeof patch === 'object' ? patch : {});
          },
          close() {
            return call('ui.sidebar.close', {});
          },
          get() {
            return call('ui.sidebar.get', {});
          },
          isOpen() {
            return call('ui.window.isOpen', { id: '__sidebar' });
          },
          postMessage(data) {
            return call('ui.window.postMessage', { id: '__sidebar', data });
          },
          onMessage(callback) {
            if (!permissions.includes('ui:window')) {
              throw new Error('Нет разрешения ui:window');
            }
            return register(windowMessageHandlers, (ev) => {
              if (ev?.id === '__sidebar') callback(ev.data);
            });
          },
          onClose(callback) {
            if (!permissions.includes('ui:window')) {
              throw new Error('Нет разрешения ui:window');
            }
            return register(windowCloseHandlers, (ev) => {
              if (ev?.id === '__sidebar') callback();
            });
          },
          handle(method, handler) {
            if (!permissions.includes('ui:window')) {
              throw new Error('Нет разрешения ui:window');
            }
            const name = String(method || '').slice(0, 80);
            if (!name || typeof handler !== 'function') return () => {};
            const key = `__sidebar::${name}`;
            windowRpcHandlers.set(key, handler);
            return () => {
              if (windowRpcHandlers.get(key) === handler) windowRpcHandlers.delete(key);
            };
          },
          invoke(method, data, options) {
            return api.ui.window.invoke('__sidebar', method, data, options);
          },
        },
        popover: {
          open(spec = {}) {
            return call('ui.popover.open', spec && typeof spec === 'object' ? spec : {});
          },
          update(patch = {}) {
            return call('ui.popover.update', patch && typeof patch === 'object' ? patch : {});
          },
          close() {
            return call('ui.popover.close', {});
          },
          get() {
            return call('ui.popover.get', {});
          },
          isOpen() {
            return call('ui.window.isOpen', { id: '__popover' });
          },
          postMessage(data) {
            return call('ui.window.postMessage', { id: '__popover', data });
          },
          onMessage(callback) {
            if (!permissions.includes('ui:window')) {
              throw new Error('Нет разрешения ui:window');
            }
            return register(windowMessageHandlers, (ev) => {
              if (ev?.id === '__popover') callback(ev.data);
            });
          },
          onClose(callback) {
            if (!permissions.includes('ui:window')) {
              throw new Error('Нет разрешения ui:window');
            }
            return register(windowCloseHandlers, (ev) => {
              if (ev?.id === '__popover') callback();
            });
          },
          handle(method, handler) {
            if (!permissions.includes('ui:window')) {
              throw new Error('Нет разрешения ui:window');
            }
            const name = String(method || '').slice(0, 80);
            if (!name || typeof handler !== 'function') return () => {};
            const key = `__popover::${name}`;
            windowRpcHandlers.set(key, handler);
            return () => {
              if (windowRpcHandlers.get(key) === handler) windowRpcHandlers.delete(key);
            };
          },
          invoke(method, data, options) {
            return api.ui.window.invoke('__popover', method, data, options);
          },
        },
        statusWidget: {
          async set(spec) {
            if (!spec || typeof spec !== 'object') {
              throw new Error('ui.statusWidget.set: нужен объект');
            }
            const id = String(spec.id || '').trim();
            const prev = widgetHandlers.get(id);
            const had = widgetHandlers.has(id);
            if (typeof spec.onClick === 'function') widgetHandlers.set(id, spec.onClick);
            else widgetHandlers.delete(id);
            try {
              return await call('ui.statusWidget.set', {
                id,
                text: spec.text,
                tooltip: spec.tooltip,
                icon: spec.icon,
                tone: spec.tone,
                progress: spec.progress,
              });
            } catch (err) {
              if (had) widgetHandlers.set(id, prev);
              else widgetHandlers.delete(id);
              throw err;
            }
          },
          update(id, patch = {}) {
            const cleanId = String(id || '').trim();
            const opts = patch && typeof patch === 'object' ? patch : {};
            const prev = widgetHandlers.get(cleanId);
            const had = widgetHandlers.has(cleanId);
            if (typeof opts.onClick === 'function') widgetHandlers.set(cleanId, opts.onClick);
            return call('ui.statusWidget.update', {
              id: cleanId,
              text: opts.text,
              tooltip: opts.tooltip,
              icon: opts.icon,
              tone: opts.tone,
              progress: opts.progress,
            }).catch((err) => {
              if (typeof opts.onClick === 'function') {
                if (had) widgetHandlers.set(cleanId, prev);
                else widgetHandlers.delete(cleanId);
              }
              throw err;
            });
          },
          remove(id) {
            const cleanId = String(id || '').trim();
            widgetHandlers.delete(cleanId);
            return call('ui.statusWidget.remove', { id: cleanId });
          },
        },
      },
      shortcuts: {
        add(spec) {
          return addShortcut(spec);
        },
        remove(id) {
          shortcuts.delete(String(id));
          return call('shortcuts.remove', { id: String(id) });
        },
      },
      secrets: {
        get(key) {
          return call('secrets.get', { key: String(key) });
        },
        set(key, value) {
          return call('secrets.set', { key: String(key), value: String(value) });
        },
        remove(key) {
          return call('secrets.remove', { key: String(key) });
        },
        clear() {
          return call('secrets.clear', {});
        },
      },
      page: {
        injectCSS(css) {
          if (typeof css !== 'string') throw new Error('page.injectCSS принимает строку');
          return call('page.css', { css });
        },
        setCSS(id, css, options) {
          if (typeof id !== 'string') throw new Error('page.setCSS принимает id и css');
          if (typeof css !== 'string') throw new Error('page.setCSS принимает строку CSS');
          const payload = { id, css };
          if (options && typeof options === 'object' && Array.isArray(options.targets)) {
            payload.targets = options.targets;
          }
          return call('page.setCSS', payload);
        },
        removeCSS(id) {
          return call('page.removeCSS', { id: String(id) });
        },
        run(code, args, options = {}) {
          if (typeof code !== 'string') throw new Error('page.run принимает строку кода');
          const opts = options && typeof options === 'object' ? options : {};
          return call('page.run', { code, args, target: opts.target, timeoutMs: opts.timeoutMs });
        },
        runFile(file, args, options = {}) {
          if (typeof file !== 'string' || !file.trim()) {
            throw new Error('page.runFile принимает путь к .js файлу');
          }
          const opts = options && typeof options === 'object' ? options : {};
          return call('page.runFile', {
            file: file.trim(),
            args,
            target: opts.target,
            timeoutMs: opts.timeoutMs,
          });
        },
        postMessage(channel, data, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('page.postMessage', {
            channel: String(channel || ''),
            data,
            target: opts.target,
          });
        },
        handle(method, handler) {
          if (!permissions.includes('page:script')) {
            throw new Error('Нет разрешения page:script');
          }
          const name = String(method || '').slice(0, 80);
          if (!name || typeof handler !== 'function') return () => {};
          pageRpcHandlers.set(name, handler);
          return () => {
            if (pageRpcHandlers.get(name) === handler) pageRpcHandlers.delete(name);
          };
        },
        invoke(method, data, options = {}) {
          const name = String(method || '').slice(0, 80);
          if (!name) return Promise.reject(new Error('page.invoke: нужен method'));
          const opts = options && typeof options === 'object' ? options : {};
          const timeoutMs = Math.min(60_000, Math.max(500, Number(opts.timeoutMs) || 15_000));
          const rpcId = `pg-${++rpcSeq}-${Date.now().toString(36)}`;
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              pendingPageRpc.delete(rpcId);
              reject(new Error(`page.invoke(${name}): таймаут`));
            }, timeoutMs);
            pendingPageRpc.set(rpcId, { resolve, reject, timer });
            call('page.postMessage', {
              channel: '__octo_rpc_req',
              target: opts.target,
              data: { rpcId, method: name, data },
            }).catch((err) => {
              clearTimeout(timer);
              pendingPageRpc.delete(rpcId);
              reject(err);
            });
          });
        },
        onMessage(channelOrCb, maybeCb) {
          if (!permissions.includes('page:script')) {
            throw new Error('Нет разрешения page:script');
          }
          const hasChannel = typeof channelOrCb === 'string';
          const channel = hasChannel ? channelOrCb : null;
          const callback = hasChannel ? maybeCb : channelOrCb;
          if (typeof callback !== 'function') return () => {};
          const entry = { channel, callback };
          pageMessageHandlers.push(entry);
          return () => {
            const idx = pageMessageHandlers.indexOf(entry);
            if (idx >= 0) pageMessageHandlers.splice(idx, 1);
          };
        },
        waitFor(selector, options = {}) {
          if (typeof selector !== 'string' || !selector.trim()) {
            throw new Error('page.waitFor: нужен CSS-селектор');
          }
          const opts = options && typeof options === 'object' ? options : {};
          return call('page.waitFor', {
            selector,
            timeoutMs: opts.timeoutMs,
            target: opts.target,
          });
        },
        getMediaInfo(options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('page.getMediaInfo', { target: opts.target });
        },
        onVideoChange(callback) {
          if (!permissions.includes('page:script')) {
            throw new Error('Нет разрешения page:script');
          }
          if (typeof callback !== 'function') return () => {};
          const wasEmpty = videoChangeHandlers.length === 0;
          const off = register(videoChangeHandlers, callback);
          if (wasEmpty) {
            call('page.videoWatch', { enabled: true }).catch(() => {});
          }
          return () => {
            off();
            if (videoChangeHandlers.length === 0) {
              call('page.videoWatch', { enabled: false }).catch(() => {});
            }
          };
        },
        async watch(id, selector, callback, options = {}) {
          if (typeof id !== 'string' || !/^[a-zA-Z0-9._-]{1,48}$/.test(id)) {
            throw new Error('page.watch: некорректный id');
          }
          if (typeof selector !== 'string' || !selector.trim()) {
            throw new Error('page.watch: нужен CSS-селектор');
          }
          if (typeof callback !== 'function') {
            throw new Error('page.watch: нужен callback');
          }
          const opts = options && typeof options === 'object' ? options : {};
          watchers.set(id, callback);
          try {
            await call('page.watch', {
              id,
              selector,
              attributes: opts.attributes,
              limit: opts.limit,
              target: opts.target,
            });
          } catch (error) {
            watchers.delete(id);
            throw error;
          }
          return () => {
            watchers.delete(id);
            return call('page.unwatch', { id }).catch(() => {});
          };
        },
        unwatch(id) {
          watchers.delete(String(id));
          return call('page.unwatch', { id: String(id) });
        },
        getResources(filter = {}) {
          return call('page.getResources', filter && typeof filter === 'object' ? filter : {});
        },
        onResource(callback, filter = {}) {
          if (!permissions.includes('page:network')) {
            throw new Error('Нет разрешения page:network');
          }
          if (typeof callback !== 'function') return () => {};
          const entry = {
            callback,
            filter: filter && typeof filter === 'object' ? filter : {},
          };
          resourceHandlers.push(entry);
          return () => {
            const idx = resourceHandlers.indexOf(entry);
            if (idx >= 0) resourceHandlers.splice(idx, 1);
          };
        },
        clearResources() {
          return call('page.clearResources', {});
        },
      },
      session: {
        fetch(url, options = {}) {
          const rest = options && typeof options === 'object' ? { ...options } : {};
          delete rest.signal;
          return call('session.fetch', { ...rest, url: String(url) });
        },
      },
      net: {
        fetch(url, options = {}) {
          const rest = options && typeof options === 'object' ? { ...options } : {};
          delete rest.signal;
          return call('net.fetch', { ...rest, url: String(url) });
        },
        stream(url, optionsOrCb, maybeCb) {
          const hasOpts = optionsOrCb && typeof optionsOrCb === 'object';
          const opts = hasOpts ? optionsOrCb : {};
          const onChunk = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
          let streamId = '';
          let abortedEarly = false;
          let resolveDone;
          let rejectDone;
          const done = new Promise((res, rej) => {
            resolveDone = res;
            rejectDone = rej;
          });
          const finish = (endMsg) => {
            if (opts.signal && typeof opts.signal.removeEventListener === 'function') {
              opts.signal.removeEventListener('abort', onSignalAbort);
            }
            if (endMsg && endMsg.error && !endMsg.aborted) {
              const err = new Error(String(endMsg.error));
              rejectDone(err);
            } else {
              resolveDone({
                ok: Boolean(endMsg?.ok),
                status: Number(endMsg?.status) || 0,
                statusText: String(endMsg?.statusText || ''),
                url: String(endMsg?.url || ''),
                mimeType: String(endMsg?.mimeType || ''),
                headers: endMsg?.headers || {},
                size: Number(endMsg?.size) || 0,
                aborted: Boolean(endMsg?.aborted),
              });
            }
          };
          const abort = async () => {
            abortedEarly = true;
            if (!streamId) return false;
            return call('net.streamAbort', { streamId }).catch(() => false);
          };
          const onSignalAbort = () => {
            abort().catch(() => {});
          };
          if (opts.signal) {
            if (opts.signal.aborted) {
              abortedEarly = true;
            } else if (typeof opts.signal.addEventListener === 'function') {
              opts.signal.addEventListener('abort', onSignalAbort, { once: true });
            }
          }
          const startPayload = {
            url: String(url),
            method: opts.method,
            headers: opts.headers,
            body: opts.body,
            timeoutMs: opts.timeoutMs,
            redirect: opts.redirect,
            mode: opts.mode,
          };
          const meta = (async () => {
            if (abortedEarly) throw new Error('Поток отменён');
            const info = await call('net.streamStart', startPayload);
            streamId = String(info.streamId || '');
            const rec = {
              onChunk: typeof onChunk === 'function' ? onChunk : null,
              finish,
            };
            activeStreams.set(streamId, rec);
            const queued = earlyStreamEvents.get(streamId);
            if (queued) {
              earlyStreamEvents.delete(streamId);
              for (const ev of queued) {
                if (ev.kind === 'chunk' && rec.onChunk) runHandler(rec.onChunk, ev.chunk);
                else if (ev.kind === 'end') {
                  activeStreams.delete(streamId);
                  rec.finish(ev.message);
                  break;
                }
              }
            }
            if (abortedEarly && activeStreams.has(streamId)) {
              call('net.streamAbort', { streamId }).catch(() => {});
            }
            return {
              ok: info.ok,
              status: info.status,
              statusText: info.statusText,
              url: info.url,
              mimeType: info.mimeType,
              headers: info.headers,
            };
          })();
          meta.catch((err) => {
            if (opts.signal && typeof opts.signal.removeEventListener === 'function') {
              opts.signal.removeEventListener('abort', onSignalAbort);
            }
            rejectDone(err);
          });
          return { abort, meta, done };
        },
        ws: {
          connect(url, options = {}) {
            const opts = options && typeof options === 'object' ? options : {};
            const messageHandlers = [];
            const closeHandlers = [];
            const errorHandlers = [];
            let wsId = '';
            let closedLocally = false;
            let closeArgs = null;

            const ready = call('net.ws.connect', {
              url: String(url || ''),
              protocols: opts.protocols,
              timeoutMs: opts.timeoutMs,
            }).then(
              (info) => {
                wsId = String(info?.wsId || '');
                const rec = { messageHandlers, closeHandlers, errorHandlers };
                activeSockets.set(wsId, rec);
                const queued = earlyWsEvents.get(wsId);
                if (queued) {
                  earlyWsEvents.delete(wsId);
                  for (const ev of queued) {
                    if (ev.kind === 'message') {
                      runAll(messageHandlers, ev.data, { binary: ev.binary });
                    } else if (ev.kind === 'error') runAll(errorHandlers, ev.err);
                    else if (ev.kind === 'close') {
                      activeSockets.delete(wsId);
                      runAll(closeHandlers, ev.ev);
                    }
                  }
                }
                if (closedLocally && activeSockets.has(wsId)) {
                  call('net.ws.close', {
                    wsId,
                    ...(closeArgs ? { code: closeArgs.code, reason: closeArgs.reason } : {}),
                  })
                    .then((closed) => {
                      if (!closed) activeSockets.delete(wsId);
                    })
                    .catch(() => {
                      activeSockets.delete(wsId);
                    });
                }
                return { wsId, protocol: String(info?.protocol || '') };
              },
              (err) => {
                runAll(errorHandlers, err);
                throw err;
              },
            );
            ready.catch(() => {});

            return {
              ready,
              async send(data) {
                await ready;
                return call('net.ws.send', { wsId, data });
              },
              async close(code, reason) {
                if (closedLocally) return false;
                closedLocally = true;
                closeArgs = { code, reason };
                if (!wsId) {
                  try {
                    await ready;
                  } catch {
                    return false;
                  }
                  return true;
                }
                try {
                  const closed = await call('net.ws.close', { wsId, code, reason });
                  if (!closed) activeSockets.delete(wsId);
                  return closed;
                } catch (err) {
                  activeSockets.delete(wsId);
                  throw err;
                }
              },
              onMessage(callback) {
                return register(messageHandlers, callback);
              },
              onClose(callback) {
                return register(closeHandlers, callback);
              },
              onError(callback) {
                return register(errorHandlers, callback);
              },
            };
          },
        },
        async listenLocal(handler, options = {}) {
          if (typeof handler !== 'function') {
            throw new Error('net.listenLocal: нужна функция-обработчик (req) => response');
          }
          const opts = options && typeof options === 'object' ? options : {};
          const info = await call('net.localServer.listen', {
            port: opts.port,
            timeoutMs: opts.timeoutMs,
          });
          const serverId = String(info?.serverId || '');
          activeLocalServers.set(serverId, handler);
          return {
            serverId,
            host: String(info?.host || '127.0.0.1'),
            port: Number(info?.port || 0),
            url: String(info?.url || ''),
            async close() {
              activeLocalServers.delete(serverId);
              return call('net.localServer.close', { serverId });
            },
          };
        },
      },
      omnibox: {
        async registerProvider(spec) {
          if (!spec || typeof spec !== 'object') {
            throw new Error('omnibox.registerProvider: нужен объект');
          }
          const id = String(spec.id || '').trim();
          if (!id) throw new Error('omnibox.registerProvider: нужен id');
          if (typeof spec.onQuery !== 'function') {
            throw new Error('omnibox.registerProvider: нужна функция onQuery');
          }
          omniboxHandlers.set(id, {
            onQuery: spec.onQuery,
            onSelect: typeof spec.onSelect === 'function' ? spec.onSelect : null,
          });
          try {
            await call('omnibox.register', {
              id,
              prefix: spec.prefix,
              title: spec.title,
              placeholder: spec.placeholder,
            });
          } catch (err) {
            omniboxHandlers.delete(id);
            throw err;
          }
          return () => api.omnibox.unregisterProvider(id);
        },
        unregisterProvider(id) {
          const cleanId = String(id || '').trim();
          omniboxHandlers.delete(cleanId);
          return call('omnibox.unregister', { id: cleanId });
        },
      },
      services: {
        async provide(name, handler) {
          const clean = String(name || '').trim();
          if (!clean || typeof handler !== 'function') {
            throw new Error('services.provide: нужны name и функция-обработчик');
          }
          serviceHandlers.set(clean, handler);
          try {
            await call('services.provide', { name: clean });
          } catch (err) {
            serviceHandlers.delete(clean);
            throw err;
          }
          return () => api.services.revoke(clean);
        },
        revoke(name) {
          const clean = String(name || '').trim();
          serviceHandlers.delete(clean);
          return call('services.revoke', { name: clean });
        },
        list() {
          return call('services.list', {});
        },
        has(name) {
          return call('services.has', { name: String(name || '').trim() });
        },
        call(name, args, options = {}) {
          const opts = options && typeof options === 'object' ? options : {};
          return call('services.call', {
            name: String(name || '').trim(),
            args,
            timeoutMs: opts.timeoutMs,
          });
        },
      },
      bus: {
        emit(topic, data) {
          return call('bus.emit', { topic: String(topic || '').trim(), data });
        },
        on(topic, callback) {
          const clean = String(topic || '').trim();
          if (!clean || typeof callback !== 'function') return () => {};
          let list = busHandlers.get(clean);
          if (!list) {
            list = [];
            busHandlers.set(clean, list);
          }
          list.push(callback);
          return () => {
            const cur = busHandlers.get(clean);
            if (!cur) return;
            const idx = cur.indexOf(callback);
            if (idx >= 0) cur.splice(idx, 1);
            if (!cur.length) busHandlers.delete(clean);
          };
        },
      },
      playback: {
        status() {
          return call('playback.status', {});
        },
        playPause() {
          return call('playback.playPause', {});
        },
        play() {
          return call('playback.play', {});
        },
        pause() {
          return call('playback.pause', {});
        },
        setMuted(muted) {
          return call('playback.setMuted', { muted: Boolean(muted) });
        },
        toggleMute() {
          return call('playback.toggleMute', {});
        },
        seek(seconds) {
          return call('playback.seek', { seconds: Number(seconds) });
        },
        setVolume(value) {
          return call('playback.volume', { value: Number(value) });
        },
        setSpeed(value) {
          return call('playback.speed', { value: Number(value) });
        },
        setLoop(enabled) {
          return call('playback.setLoop', { enabled: Boolean(enabled) });
        },
        setEqualizer(mode) {
          return call('playback.setEqualizer', { mode: String(mode || 'off') });
        },
        setFit(fit) {
          return call('playback.setFit', { fit: String(fit || 'auto') });
        },
        setPicture(patch = {}) {
          return call('playback.setPicture', patch);
        },
        resetPicture() {
          return call('playback.resetPicture', {});
        },
        setAbLoop(point) {
          const val = point && typeof point === 'object' ? point.point : point;
          return call('playback.setAbLoop', { point: String(val || 'a') });
        },
        clearAbLoop() {
          return call('playback.clearAbLoop', {});
        },
        stepFrame(direction = 1) {
          return call('playback.stepFrame', { direction: Number(direction) < 0 ? -1 : 1 });
        },
        togglePip() {
          return call('playback.togglePip', {});
        },
        setNormalize(enabled) {
          return call('playback.setNormalize', { enabled: Boolean(enabled) });
        },
        setMono(enabled) {
          return call('playback.setMono', { enabled: Boolean(enabled) });
        },
        setMarkers(markers) {
          return call('playback.setMarkers', { markers: Array.isArray(markers) ? markers : [] });
        },
        clearMarkers() {
          return call('playback.clearMarkers', {});
        },
        onChange(callback) {
          if (!permissions.includes('playback')) {
            throw new Error('Нет разрешения playback');
          }
          return register(playbackHandlers, callback);
        },
      },
      feed: {
        next() {
          return call('feed.next', {});
        },
        prev() {
          return call('feed.prev', {});
        },
      },
      downloads: {
        add(url, options = {}) {
          return call('downloads.add', {
            ...(options && typeof options === 'object' ? options : {}),
            url: String(url),
          });
        },
        download(url, options = {}) {
          return call('downloads.download', {
            ...(options && typeof options === 'object' ? options : {}),
            url: String(url),
          });
        },
        save(spec = {}) {
          return call('downloads.save', spec && typeof spec === 'object' ? spec : {});
        },
        list() {
          return call('downloads.list', {});
        },
        get(id) {
          return call('downloads.get', { id: String(id) });
        },
        wait(id, timeoutMs) {
          return call('downloads.wait', { id: String(id), timeoutMs });
        },
        pause(id) {
          return call('downloads.pause', { id: String(id) });
        },
        resume(id) {
          return call('downloads.resume', { id: String(id) });
        },
        cancel(id) {
          return call('downloads.cancel', { id: String(id) });
        },
        showInFolder(id) {
          return call('downloads.showInFolder', { id: String(id) });
        },
        extractAudio(id) {
          return call('downloads.extractAudio', { id: String(id) });
        },
        pickDirectory(options = {}) {
          return call(
            'downloads.pickDirectory',
            options && typeof options === 'object' ? options : {},
          );
        },
        exists(filename, options = {}) {
          return call('downloads.exists', {
            ...(options && typeof options === 'object' ? options : {}),
            filename: String(filename || ''),
          });
        },
        clearFinished() {
          return call('downloads.clearFinished', {});
        },
        async downloadBatch(items, options = {}) {
          if (!Array.isArray(items)) throw new Error('downloads.downloadBatch: нужен массив items');
          const opts = options && typeof options === 'object' ? options : {};
          const concurrency = Math.min(8, Math.max(1, Math.round(Number(opts.concurrency) || 4)));
          const silent = opts.silent !== false;
          const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
          const results = new Array(items.length);
          let nextIndex = 0;
          let completed = 0;
          let failed = 0;
          let skipped = 0;

          const runWorker = async () => {
            while (true) {
              const index = nextIndex;
              nextIndex += 1;
              if (index >= items.length) return;
              const raw = items[index];
              const item =
                typeof raw === 'string' ? { url: raw } : raw && typeof raw === 'object' ? raw : {};
              const dlOpts = {
                silent,
                subdir: item.subdir !== undefined ? item.subdir : opts.subdir,
                dirToken: item.dirToken !== undefined ? item.dirToken : opts.dirToken,
                conflictAction:
                  item.conflictAction !== undefined
                    ? item.conflictAction
                    : opts.conflictAction || 'skip',
                filename: item.filename,
                headers: item.headers,
                referer: item.referer,
                expectedMime: item.expectedMime,
                checkMagicBytes: item.checkMagicBytes,
                useSession: item.useSession,
                saveAs: false,
                wait: true,
                timeoutMs: item.timeoutMs !== undefined ? item.timeoutMs : opts.timeoutMs,
              };
              let entry;
              try {
                const res = await call('downloads.download', {
                  url: String(item.url || ''),
                  ...dlOpts,
                });
                if (res && res.state === 'skipped') skipped += 1;
                else if (res && (res.state === 'failed' || res.state === 'cancelled')) failed += 1;
                else completed += 1;
                entry = { ok: true, index, result: res };
              } catch (error) {
                failed += 1;
                entry = {
                  ok: false,
                  index,
                  error: error?.message || String(error),
                  code: error?.code,
                };
              }
              results[index] = entry;
              if (onProgress) {
                try {
                  onProgress({
                    completed,
                    failed,
                    skipped,
                    total: items.length,
                    current: entry,
                  });
                } catch {
                  /* ошибка пользовательского прогресс-колбэка не прерывает очередь */
                }
              }
            }
          };

          await Promise.all(
            Array.from({ length: Math.min(concurrency, items.length || 1) }, runWorker),
          );
          return {
            total: items.length,
            completed,
            failed,
            skipped,
            results,
          };
        },
        onChange(callback) {
          if (!permissions.includes('downloads')) {
            throw new Error('Нет разрешения downloads');
          }
          return register(downloadChangeHandlers, callback);
        },
      },
      library: {
        list() {
          return call('library.list', {});
        },
        addCurrent(options = {}) {
          return call('library.addCurrent', options && typeof options === 'object' ? options : {});
        },
        add(item = {}) {
          return call('library.add', item && typeof item === 'object' ? item : {});
        },
        remove(id) {
          return call('library.remove', { id: String(id) });
        },
        setNote(id, note) {
          return call('library.setNote', { id: String(id), note: String(note || '') });
        },
        setTags(id, tags) {
          return call('library.setTags', { id: String(id), tags });
        },
        openOffline(id) {
          return call('library.openOffline', { id: String(id) });
        },
        toggleQueue(id) {
          return call('library.toggleQueue', { id: String(id) });
        },
        clearQueue() {
          return call('library.clearQueue', {});
        },
        open(id) {
          return call('library.open', { id: String(id) });
        },
      },
      notes: {
        list() {
          return call('notes.list', {});
        },
        get(author) {
          return call('notes.get', { author: String(author || '') });
        },
        set(author, payload = {}) {
          return call('notes.set', {
            ...(payload && typeof payload === 'object' ? payload : {}),
            author: String(author || ''),
          });
        },
        remove(author) {
          return call('notes.remove', { author: String(author || '') });
        },
      },
      history: {
        list(options = {}) {
          return call('history.list', options && typeof options === 'object' ? options : {});
        },
        remove(id) {
          return call('history.remove', { id: String(id) });
        },
        clear() {
          return call('history.clear', {});
        },
        open(id) {
          return call('history.open', { id: String(id) });
        },
      },
      stats: {
        get() {
          return call('stats.get', {});
        },
      },
      ai: {
        status() {
          return call('ai.status', {});
        },
        complete(spec = {}) {
          return call('ai.complete', spec && typeof spec === 'object' ? spec : {});
        },
        async registerTool(spec) {
          if (!spec || typeof spec !== 'object') throw new Error('ai.registerTool: нужен объект');
          if (typeof spec.name !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(spec.name)) {
            throw new Error('ai.registerTool: некорректное имя инструмента');
          }
          if (typeof spec.description !== 'string' || !spec.description.trim()) {
            throw new Error('ai.registerTool: нужно описание');
          }
          if (typeof spec.run !== 'function') {
            throw new Error('ai.registerTool: нужен run(args)');
          }
          aiToolHandlers.set(spec.name, spec.run);
          try {
            await call('ai.registerTool', {
              name: spec.name,
              description: spec.description,
              parameters: spec.parameters,
            });
            return () => api.ai.unregisterTool(spec.name);
          } catch (err) {
            aiToolHandlers.delete(spec.name);
            throw err;
          }
        },
        unregisterTool(name) {
          aiToolHandlers.delete(String(name || ''));
          return call('ai.unregisterTool', { name: String(name || '') });
        },
        stream(optionsOrCb, maybeCb) {
          const hasOpts = optionsOrCb && typeof optionsOrCb === 'object';
          const opts = hasOpts ? optionsOrCb : {};
          const onDelta = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
          let streamId = '';
          let abortedEarly = false;
          let resolveDone;
          let rejectDone;
          const done = new Promise((res, rej) => {
            resolveDone = res;
            rejectDone = rej;
          });
          const finish = (endMsg) => {
            if (opts.signal && typeof opts.signal.removeEventListener === 'function') {
              opts.signal.removeEventListener('abort', onSignalAbort);
            }
            if (endMsg && endMsg.ok && !endMsg.aborted) {
              resolveDone({
                ok: true,
                text: String(endMsg.text || ''),
                provider: String(endMsg.provider || ''),
                model: String(endMsg.model || ''),
                aborted: false,
              });
            } else if (endMsg?.aborted || abortedEarly) {
              rejectDone(new Error('Поток ИИ отменён'));
            } else {
              rejectDone(new Error(String(endMsg?.error || 'Ошибка потока ИИ')));
            }
          };
          const abort = async () => {
            abortedEarly = true;
            if (!streamId) return false;
            return call('ai.streamAbort', { streamId }).catch(() => false);
          };
          const onSignalAbort = () => {
            abort().catch(() => {});
          };
          if (opts.signal) {
            if (opts.signal.aborted) abortedEarly = true;
            else if (typeof opts.signal.addEventListener === 'function') {
              opts.signal.addEventListener('abort', onSignalAbort, { once: true });
            }
          }
          const restOpts = { ...opts };
          delete restOpts.signal;
          const startPromise = abortedEarly
            ? Promise.reject(new Error('Поток ИИ отменён'))
            : call('ai.streamStart', restOpts);
          startPromise
            .then((info) => {
              streamId = String(info?.streamId || '');
              const rec = { onDelta: typeof onDelta === 'function' ? onDelta : null, finish };
              activeAiStreams.set(streamId, rec);
              const queued = earlyAiStreamEvents.get(streamId);
              if (queued) {
                earlyAiStreamEvents.delete(streamId);
                for (const ev of queued) {
                  if (ev.kind === 'delta' && rec.onDelta) runHandler(rec.onDelta, ev.delta);
                  else if (ev.kind === 'end') {
                    activeAiStreams.delete(streamId);
                    rec.finish(ev.message);
                    break;
                  }
                }
              }
              if (abortedEarly && activeAiStreams.has(streamId)) {
                call('ai.streamAbort', { streamId }).catch(() => {});
              }
            })
            .catch((err) => {
              if (opts.signal && typeof opts.signal.removeEventListener === 'function') {
                opts.signal.removeEventListener('abort', onSignalAbort);
              }
              rejectDone(err);
            });
          return { abort, done };
        },
      },
      capture: {
        frame(options = {}) {
          return call('capture.frame', options && typeof options === 'object' ? options : {});
        },
      },
      i18n: {
        get() {
          return call('i18n.get', {});
        },
        t(key, paramsOrFallback, maybeFallback) {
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
          const dict = i18nBundle.messages || {};
          const raw = Object.prototype.hasOwnProperty.call(dict, k) ? dict[k] : fallback;
          return formatI18nTemplate(raw, params);
        },
        locale() {
          return i18nBundle.locale;
        },
        dir() {
          return i18nBundle.dir;
        },
        messages() {
          return { ...(i18nBundle.messages || {}) };
        },
        onChange(callback) {
          return register(i18nHandlers, callback);
        },
      },
      chat: {
        getStatus() {
          return call('chat.getStatus', {});
        },
        open(url) {
          return call('chat.open', { url: url !== undefined ? String(url) : '' });
        },
        close() {
          return call('chat.close', {});
        },
        toggle(url) {
          return call('chat.toggle', { url: url !== undefined ? String(url) : '' });
        },
        insertText(text) {
          return call('chat.insertText', { text: String(text ?? '') });
        },
        onStatusChange(callback) {
          return register(chatStatusHandlers, callback);
        },
        replies: {
          list() {
            return call('chat.replies.list', {});
          },
        },
        slash: {
          async register(spec) {
            if (!spec || typeof spec !== 'object') {
              throw new Error('chat.slash.register: нужен объект');
            }
            const id = String(spec.id || '').trim();
            const command = String(spec.command || '').trim();
            if (!id || !command || typeof spec.run !== 'function') {
              throw new Error('chat.slash.register: нужны id, command и run');
            }
            chatSlashHandlers.set(id, spec.run);
            try {
              await call('chat.slash.register', {
                id,
                command,
                title: spec.title,
                description: spec.description,
              });
            } catch (err) {
              chatSlashHandlers.delete(id);
              throw err;
            }
            return () => api.chat.slash.unregister(id);
          },
          unregister(id) {
            const cleanId = String(id || '').trim();
            chatSlashHandlers.delete(cleanId);
            return call('chat.slash.unregister', { id: cleanId });
          },
        },
      },
      streaks: {
        get() {
          return call('streaks.get', {});
        },
        onChange(callback) {
          return register(streaksHandlers, callback);
        },
      },
      clipboard: {
        write(text) {
          return call('clipboard.write', { text: String(text) });
        },
        writeImage(image) {
          return call('clipboard.writeImage', { image });
        },
        readText() {
          return call('clipboard.readText', {});
        },
      },
      os: {
        notify(spec = {}) {
          return call('os.notify', {
            title: String(spec.title || ''),
            body: String(spec.body || ''),
          });
        },
      },
      discord: {
        setActivity(spec = {}) {
          if (!spec || typeof spec !== 'object') {
            throw new Error('discord.setActivity: нужен объект параметров');
          }
          return call('discord.setActivity', spec);
        },
        clearActivity() {
          return call('discord.clearActivity', {});
        },
        disconnect() {
          return call('discord.disconnect', {});
        },
        status() {
          return call('discord.status', {});
        },
      },
      updates: {
        getInfo() {
          return call('updates.getInfo', {});
        },
        check() {
          return call('updates.check', {});
        },
        propose(spec = {}) {
          return call('updates.propose', spec && typeof spec === 'object' ? spec : {});
        },
      },
      permissions: {
        list() {
          return [...permissions];
        },
        has(permission) {
          return permissions.includes(String(permission || ''));
        },
        request(permission, reason = '') {
          return call('permissions.request', {
            permission: String(permission || ''),
            reason: typeof reason === 'string' ? reason : '',
          });
        },
        onChange(callback) {
          return register(permissionHandlers, callback);
        },
      },
      navigate(url) {
        return call('navigate', { url: String(url) });
      },
      openExternal(url) {
        return call('openExternal', { url: String(url) });
      },
      notify(text) {
        return call('notify', { text: String(text) });
      },
      log(...args) {
        const values = args.map((item) => {
          if (typeof item === 'string') return item;
          try {
            return JSON.stringify(item);
          } catch {
            return String(item);
          }
        });
        ipcRenderer.invoke('octo:plugin-api', 'log', { args: values }).catch(() => {});
      },
    };

    Object.freeze(api);
    contextBridge.exposeInMainWorld('__octoBridge', api);
  })();
}
