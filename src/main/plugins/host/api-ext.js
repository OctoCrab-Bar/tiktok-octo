'use strict';

const crypto = require('node:crypto');
const { ctx } = require('../../app-context');
const { openExternal } = require('../../links');
const { LIMITS } = require('../constants');
const { normalizeTikTokUrl } = require('../navigation');
const filesBridge = require('../files-bridge');
const {
  hctx,
  UNHANDLED,
  hostWindows,
  serviceRegistry,
  pendingServiceCalls,
  LOCAL_ID_RE,
  notifyChange,
  pushLog,
  send,
  hasPermission,
  rateLimitError,
  hostForbidden,
  permissionDenied,
  getStreaksSummary,
} = require('./context');
const {
  handleNetwork,
  handleNetworkStream,
  handleWsConnect,
  handleAiStream,
  handleLocalServerListen,
} = require('./network');

async function handleExtApi(entry, method, payload) {
  switch (method) {
    case 'net.fetch':
      return handleNetwork(entry, payload);

    case 'net.streamStart':
      return handleNetworkStream(entry, payload);

    case 'net.streamAbort': {
      if (!hasPermission(entry, 'network')) return permissionDenied('network');
      const streamId = String(payload?.streamId || '');
      const stream = entry.activeStreams.get(streamId);
      if (!stream) return { ok: true, result: false };
      stream.aborted = true;
      try {
        stream.controller.abort(new Error('aborted'));
      } catch {
        /* уже прерван */
      }
      return { ok: true, result: true };
    }

    case 'net.ws.connect':
      return handleWsConnect(entry, payload);

    case 'net.ws.send': {
      if (!hasPermission(entry, 'network')) return permissionDenied('network');
      const rl = rateLimitError(entry, 'wsSends', 300, 60_000, 'Слишком много сообщений WebSocket');
      if (rl) return rl;
      const wsId = String(payload?.wsId || '');
      const rec = entry.sockets.get(wsId);
      if (!rec || rec.ws.readyState !== 1) return hostForbidden('WebSocket не открыт');
      const data = payload?.data;
      if (data instanceof Uint8Array || data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        if (data.byteLength > 1024 * 1024) return hostForbidden('Сообщение WebSocket больше 1 МБ');
        rec.ws.send(data);
        return { ok: true };
      }
      const str = typeof data === 'string' ? data : JSON.stringify(data ?? '');
      if (Buffer.byteLength(str, 'utf8') > 1024 * 1024) {
        return hostForbidden('Сообщение WebSocket больше 1 МБ');
      }
      rec.ws.send(str);
      return { ok: true };
    }

    case 'net.ws.close': {
      if (!hasPermission(entry, 'network')) return permissionDenied('network');
      const wsId = String(payload?.wsId || '');
      const rec = entry.sockets.get(wsId);
      if (!rec) return { ok: true, result: false };
      entry.sockets.delete(wsId);
      try {
        const code = Number(payload?.code);
        const validCode =
          Number.isInteger(code) && (code === 1000 || (code >= 3000 && code <= 4999));
        if (validCode) {
          rec.ws.close(code, String(payload?.reason || '').slice(0, 120));
        } else {
          rec.ws.close();
        }
      } catch {
        /* ignore */
      }
      return { ok: true, result: true };
    }

    case 'omnibox.register': {
      const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('omnibox.register: некорректный id');
      if (!entry.omniboxProviders.has(id) && entry.omniboxProviders.size >= 4) {
        return hostForbidden('Максимум 4 провайдера омнибокса на плагин');
      }
      const prefixRaw = typeof payload?.prefix === 'string' ? payload.prefix.trim() : '';
      if (prefixRaw && !/^[a-z0-9._-]{1,16}$/i.test(prefixRaw)) {
        return hostForbidden('omnibox.register: некорректный prefix');
      }
      entry.omniboxProviders.set(id, {
        id,
        prefix: prefixRaw,
        title:
          typeof payload?.title === 'string'
            ? payload.title.trim().slice(0, 60)
            : entry.manifest.name,
        placeholder:
          typeof payload?.placeholder === 'string' ? payload.placeholder.trim().slice(0, 80) : '',
      });
      notifyChange();
      return { ok: true };
    }

    case 'omnibox.unregister':
      entry.omniboxProviders.delete(String(payload?.id || ''));
      notifyChange();
      return { ok: true };

    case 'services.provide': {
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      if (!/^[a-z][a-z0-9._:-]{1,63}$/i.test(name)) {
        return hostForbidden('services.provide: некорректное имя сервиса');
      }
      if (!entry.services.has(name) && entry.services.size >= 16) {
        return hostForbidden('Максимум 16 сервисов на один плагин');
      }
      const existingOwner = serviceRegistry.get(name);
      if (existingOwner && existingOwner.pluginId !== entry.id) {
        return hostForbidden(`Сервис «${name}» уже занят другим плагином`);
      }
      entry.services.add(name);
      serviceRegistry.set(name, { pluginId: entry.id, pluginName: entry.manifest.name });
      return { ok: true, result: name };
    }

    case 'services.revoke': {
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      entry.services.delete(name);
      if (serviceRegistry.get(name)?.pluginId === entry.id) serviceRegistry.delete(name);
      return { ok: true };
    }

    case 'services.list':
      return {
        ok: true,
        result: [...serviceRegistry.entries()].map(([name, info]) => ({
          name,
          pluginId: info.pluginId,
          pluginName: info.pluginName,
        })),
      };

    case 'services.has':
      return { ok: true, result: serviceRegistry.has(String(payload?.name || '').trim()) };

    case 'services.call': {
      const rl = rateLimitError(
        entry,
        'serviceCalls',
        300,
        60_000,
        'Слишком много вызовов сервисов',
      );
      if (rl) return rl;
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      const owner = serviceRegistry.get(name);
      const providerEntry = owner ? hostWindows.get(owner.pluginId) : null;
      if (!owner || !providerEntry || !providerEntry.active) {
        return hostForbidden(`Сервис «${name}» не найден`);
      }
      let argJson = 'null';
      try {
        argJson = JSON.stringify(payload?.args ?? null) || 'null';
      } catch {
        return hostForbidden('services.call: аргументы не сериализуются в JSON');
      }
      if (argJson.length > 2 * 1024 * 1024) {
        return hostForbidden('services.call: аргументы больше 2 МБ');
      }
      const timeoutMs = Math.max(1000, Math.min(30_000, Number(payload?.timeoutMs) || 10_000));
      const rpcId = `svc-${crypto.randomUUID()}`;
      try {
        const result = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            if (!pendingServiceCalls.has(rpcId)) return;
            pendingServiceCalls.delete(rpcId);
            reject(new Error(`services.call(${name}): таймаут`));
          }, timeoutMs);
          if (typeof timer.unref === 'function') timer.unref();
          pendingServiceCalls.set(rpcId, {
            callerId: entry.id,
            providerEntry,
            timer,
            resolve,
            reject,
          });
          send(providerEntry, 'service-call', {
            rpcId,
            name,
            args: JSON.parse(argJson),
            callerId: entry.id,
          });
        });
        return { ok: true, result };
      } catch (err) {
        return hostForbidden(err?.message || `Ошибка сервиса «${name}»`);
      }
    }

    case 'bus.emit': {
      const rl = rateLimitError(entry, 'busCalls', 300, 60_000, 'Слишком много событий шины');
      if (rl) return rl;
      const topic = typeof payload?.topic === 'string' ? payload.topic.trim() : '';
      if (!/^[a-z][a-z0-9._:-]{1,63}$/i.test(topic)) {
        return hostForbidden('bus.emit: некорректный topic');
      }
      let dataJson = 'null';
      try {
        dataJson = JSON.stringify(payload?.data ?? null) || 'null';
      } catch {
        return hostForbidden('bus.emit: данные не сериализуются в JSON');
      }
      if (dataJson.length > 512 * 1024) {
        return hostForbidden('bus.emit: данные больше 512 КБ');
      }
      const safeData = JSON.parse(dataJson);
      for (const peer of hostWindows.values()) {
        if (!peer.active || peer.id === entry.id) continue;
        send(peer, 'bus-event', { topic, data: safeData, from: entry.id });
      }
      return { ok: true };
    }

    case 'net.localServer.listen':
      return handleLocalServerListen(entry, payload);

    case 'net.localServer.close': {
      const serverId = String(payload?.serverId || '');
      const rec = entry.localServers.get(serverId);
      if (!rec) return { ok: true, result: false };
      entry.localServers.delete(serverId);
      try {
        rec.server.closeAllConnections?.();
        rec.server.close();
      } catch {
        /* уже закрыт */
      }
      return { ok: true, result: true };
    }

    case 'chat.getStatus':
      return {
        ok: true,
        result: {
          open: Boolean(ctx.chatOpen),
          dock: ctx.chatDock || 'right',
          unread: Number(ctx.unread || 0),
          repliesCount: Array.isArray(ctx.replies) ? ctx.replies.length : 0,
        },
      };

    case 'chat.open': {
      if (!hasPermission(entry, 'navigation')) return permissionDenied('navigation');
      const rawUrl = typeof payload?.url === 'string' ? payload.url.trim() : '';
      let targetUrl = undefined;
      if (rawUrl) {
        targetUrl = normalizeTikTokUrl(rawUrl);
        if (!targetUrl) return hostForbidden('Разрешены только ссылки tiktok.com');
      }
      return { ok: true, result: Boolean(require('../../chat').open(targetUrl)) };
    }

    case 'chat.close': {
      if (!hasPermission(entry, 'navigation')) return permissionDenied('navigation');
      require('../../chat').close();
      return { ok: true, result: true };
    }

    case 'chat.toggle': {
      if (!hasPermission(entry, 'navigation')) return permissionDenied('navigation');
      const rawUrl = typeof payload?.url === 'string' ? payload.url.trim() : '';
      let targetUrl = undefined;
      if (rawUrl) {
        targetUrl = normalizeTikTokUrl(rawUrl);
        if (!targetUrl) return hostForbidden('Разрешены только ссылки tiktok.com');
      }
      require('../../chat').toggle(targetUrl);
      return { ok: true, result: Boolean(ctx.chatOpen) };
    }

    case 'chat.insertText': {
      if (!hasPermission(entry, 'page:script')) return permissionDenied('page:script');
      const text = typeof payload?.text === 'string' ? payload.text : String(payload?.text ?? '');
      if (!text) return hostForbidden('chat.insertText: пустой текст');
      const ok = await require('../../replies').insertText(text);
      return { ok: true, result: Boolean(ok) };
    }

    case 'chat.replies.list': {
      const replies = require('../../replies');
      return {
        ok: true,
        result: (Array.isArray(ctx.replies) ? ctx.replies : []).map((raw) =>
          replies.parseReplyTemplate(raw),
        ),
      };
    }

    case 'chat.slash.register': {
      const id = typeof payload?.id === 'string' ? payload.id.trim() : '';
      if (!LOCAL_ID_RE.test(id)) return hostForbidden('chat.slash.register: некорректный id');
      const command =
        typeof payload?.command === 'string' ? payload.command.trim().replace(/^\/+/, '') : '';
      if (!/^[a-z0-9а-яё._-]{1,32}$/iu.test(command)) {
        return hostForbidden('chat.slash.register: некорректное имя /команды');
      }
      if (!entry.chatSlashCommands.has(id) && entry.chatSlashCommands.size >= 8) {
        return hostForbidden('Максимум 8 /slash-команд на плагин');
      }
      const title =
        typeof payload?.title === 'string' && payload.title.trim()
          ? payload.title.trim().slice(0, 64)
          : `/${command}`;
      const description =
        typeof payload?.description === 'string' ? payload.description.trim().slice(0, 120) : '';
      entry.chatSlashCommands.set(id, {
        id,
        command: command.toLowerCase(),
        title,
        description,
      });
      require('../../replies')
        .applyAll()
        .catch(() => {});
      return { ok: true, result: `/${command.toLowerCase()}` };
    }

    case 'chat.slash.unregister': {
      const id = String(payload?.id || '').trim();
      const deleted = entry.chatSlashCommands.delete(id);
      if (deleted) {
        require('../../replies')
          .applyAll()
          .catch(() => {});
      }
      return { ok: true, result: deleted };
    }

    case 'streaks.get':
      return { ok: true, result: getStreaksSummary() };

    case 'ai.status': {
      if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
      return { ok: true, result: require('../../ai-agent').getPluginAiStatus() };
    }

    case 'ai.complete': {
      if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
      const rl = rateLimitError(entry, 'aiCalls', 20, 60_000, 'Слишком много запросов к ИИ Окти');
      if (rl) return rl;
      const res = await require('../../ai-agent').completeForPlugin(payload || {});
      if (!res || res.ok !== true) {
        return hostForbidden(res?.error || 'Запрос к ИИ не выполнен');
      }
      return { ok: true, result: res };
    }

    case 'ai.registerTool': {
      if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      if (!/^[a-zA-Z0-9_-]{1,32}$/.test(name)) {
        return hostForbidden('ai.registerTool: некорректное имя инструмента');
      }
      const description =
        typeof payload?.description === 'string' ? payload.description.trim().slice(0, 300) : '';
      if (!description) return hostForbidden('ai.registerTool: нужно описание инструмента');
      if (!entry.aiTools.has(name) && entry.aiTools.size >= 8) {
        return hostForbidden('Максимум 8 ИИ-инструментов на один плагин');
      }
      let parameters = { type: 'object', properties: {} };
      if (payload?.parameters !== undefined) {
        if (
          !payload.parameters ||
          typeof payload.parameters !== 'object' ||
          Array.isArray(payload.parameters)
        ) {
          return hostForbidden('ai.registerTool: parameters должен быть JSON Schema объектом');
        }
        let paramJson = '';
        try {
          paramJson = JSON.stringify(payload.parameters);
        } catch {
          return hostForbidden('ai.registerTool: parameters не сериализуется в JSON');
        }
        if (paramJson.length > 8192) {
          return hostForbidden('ai.registerTool: parameters больше 8 КБ');
        }
        parameters = JSON.parse(paramJson);
      }
      const shortHash = crypto.createHash('sha1').update(entry.id).digest('hex').slice(0, 6);
      const slug = entry.id.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 14);
      const fullName = `plugin__${slug}_${shortHash}__${name}`;
      entry.aiTools.set(name, {
        name,
        fullName,
        pluginId: entry.id,
        pluginName: entry.manifest.name,
        description,
        parameters,
      });
      return { ok: true, result: fullName };
    }

    case 'ai.unregisterTool': {
      if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
      entry.aiTools.delete(String(payload?.name || ''));
      return { ok: true };
    }

    case 'ai.streamStart':
      return handleAiStream(entry, payload);

    case 'ai.streamAbort': {
      if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
      const streamId = String(payload?.streamId || '');
      const st = entry.activeAiStreams.get(streamId);
      if (!st) return { ok: true, result: false };
      st.aborted = true;
      try {
        st.controller.abort(new Error('aborted'));
      } catch {
        /* ignore */
      }
      return { ok: true, result: true };
    }

    case 'openExternal': {
      if (!hasPermission(entry, 'links')) {
        return permissionDenied('links');
      }
      const rl = rateLimitError(entry, 'systemCalls', 30, 60_000, 'Слишком много внешних ссылок');
      if (rl) return rl;
      const raw = typeof payload?.url === 'string' ? payload.url.trim() : '';
      if (!raw || raw.length > 2048 || /[\u0000-\u001f\u007f]/.test(raw)) {
        return hostForbidden('Разрешены только https-ссылки');
      }
      let parsed;
      try {
        parsed = new URL(raw);
      } catch {
        return hostForbidden('Разрешены только https-ссылки');
      }
      if (parsed.protocol !== 'https:') return hostForbidden('Разрешены только https-ссылки');
      openExternal(parsed.toString());
      return { ok: true };
    }

    case 'log': {
      const args = Array.isArray(payload?.args)
        ? payload.args.map((item) => String(item).slice(0, 500))
        : [];
      pushLog(entry, 'log', args.join(' '));
      if (process.env.OCTO_DEBUG) console.log(`[plugin:${entry.id}]`, ...args);
      return { ok: true };
    }

    case 'updates.getInfo': {
      if (!hctx.onGetUpdateInfo) return { ok: true, result: null };
      return { ok: true, result: hctx.onGetUpdateInfo(entry.id) };
    }

    case 'updates.check': {
      const rl = rateLimitError(
        entry,
        'systemCalls',
        6,
        60_000,
        'Слишком частая проверка обновлений',
      );
      if (rl) return rl;
      if (!hctx.onCheckUpdate) return hostForbidden('Проверка обновлений недоступна');
      const res = await hctx.onCheckUpdate(entry.id);
      if (!res || !res.ok) return hostForbidden(res?.error || 'Не удалось проверить обновления');
      return {
        ok: true,
        result: {
          ok: true,
          available: Boolean(res.update),
          update: res.update || null,
        },
      };
    }

    case 'updates.propose': {
      const rl = rateLimitError(
        entry,
        'systemCalls',
        3,
        60_000,
        'Слишком много предложений обновления',
      );
      if (rl) return rl;
      if (!hctx.onProposeUpdate) return hostForbidden('Обновления недоступны');
      const res = await hctx.onProposeUpdate(entry.id, payload);
      if (!res || !res.ok) return hostForbidden(res?.error || 'Не удалось предложить обновление');
      return res;
    }

    case 'permissions.request': {
      const rl = rateLimitError(
        entry,
        'systemCalls',
        10,
        60_000,
        'Слишком много запросов разрешений',
      );
      if (rl) return rl;
      if (!hctx.onRequestPermission) return hostForbidden('Запрос разрешений недоступен');
      return hctx.onRequestPermission(
        entry.id,
        String(payload?.permission || ''),
        typeof payload?.reason === 'string' ? payload.reason : '',
      );
    }

    case 'files.readText':
    case 'files.readJson':
    case 'files.readBytes':
    case 'files.readRange':
    case 'files.writeText':
    case 'files.writeJson':
    case 'files.writeBytes':
    case 'files.append':
    case 'files.exists':
    case 'files.stat':
    case 'files.list':
    case 'files.mkdir':
    case 'files.move':
    case 'files.copy':
    case 'files.remove':
    case 'files.clear':
    case 'files.usage':
    case 'files.jsonl.append':
    case 'files.jsonl.query':
    case 'files.jsonl.count':
    case 'files.jsonl.compact': {
      if (!hasPermission(entry, 'files')) {
        return permissionDenied('files');
      }
      const rl = rateLimitError(
        entry,
        'fileCalls',
        LIMITS.filesRateLimitPerMin,
        60_000,
        'Слишком много файловых операций плагина',
      );
      if (rl) return rl;
      const fnMap = {
        'files.readText': filesBridge.readText,
        'files.readJson': filesBridge.readJson,
        'files.readBytes': filesBridge.readBytes,
        'files.readRange': filesBridge.readRange,
        'files.writeText': filesBridge.writeText,
        'files.writeJson': filesBridge.writeJson,
        'files.writeBytes': filesBridge.writeBytes,
        'files.append': filesBridge.append,
        'files.exists': filesBridge.exists,
        'files.stat': filesBridge.stat,
        'files.list': filesBridge.list,
        'files.mkdir': filesBridge.mkdir,
        'files.move': filesBridge.move,
        'files.copy': filesBridge.copy,
        'files.remove': filesBridge.remove,
        'files.clear': filesBridge.clear,
        'files.usage': filesBridge.usage,
        'files.jsonl.append': filesBridge.jsonlAppend,
        'files.jsonl.query': filesBridge.jsonlQuery,
        'files.jsonl.count': filesBridge.jsonlCount,
        'files.jsonl.compact': filesBridge.jsonlCompact,
      };
      return fnMap[method](entry.id, payload);
    }

    case 'files.pickOpen':
    case 'files.pickSave':
    case 'files.reveal': {
      if (!hasPermission(entry, 'files')) {
        return permissionDenied('files');
      }
      const rl = rateLimitError(
        entry,
        'fileDialogCalls',
        20,
        60_000,
        'Слишком много файловых диалогов плагина',
      );
      if (rl) return rl;
      if (method === 'files.pickOpen') return filesBridge.pickOpen(entry, payload);
      if (method === 'files.pickSave') return filesBridge.pickSave(entry, payload);
      return filesBridge.reveal(entry, payload);
    }
    default:
      return UNHANDLED;
  }
}

module.exports = { handleExtApi };
