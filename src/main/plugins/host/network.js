'use strict';

const { session } = require('electron');
const crypto = require('node:crypto');
const http = require('node:http');
const { isAllowedNetworkHost } = require('../manifest');
const { isLoopbackHost, assertPublicHostIp, fetchWithSafeRedirects } = require('../net-guard');
const { LIMITS } = require('../constants');
const pageNetwork = require('../page-network');
const { applyRefererMarker, moveRefererToMarker } = require('../media-guard');
const logger = require('../../logger');
const {
  pendingLocalHttp,
  send,
  hasPermission,
  rateLimited,
  rateLimitError,
  hostForbidden,
  permissionDenied,
} = require('./context');

let networkSession = null;

function getNetworkSession() {
  if (networkSession) return networkSession;
  networkSession = session.fromPartition('octo-plugin-outbound', { cache: false });
  networkSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  networkSession.setPermissionCheckHandler(() => false);
  networkSession.webRequest.onBeforeSendHeaders((details, callback) => {
    if (details.requestHeaders) applyRefererMarker(details.requestHeaders);
    callback({ requestHeaders: details.requestHeaders });
  });
  return networkSession;
}

function hostAllowed(host, allowed, allowDevHosts = false) {
  const value = String(host || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!isAllowedNetworkHost(value, { allowDevHosts })) return false;
  return (Array.isArray(allowed) ? allowed : []).some((pattern) => {
    const normalized = String(pattern || '')
      .toLowerCase()
      .replace(/^\[|\]$/g, '');
    if (!isAllowedNetworkHost(normalized, { allowDevHosts })) return false;
    if (normalized === value) return true;
    if (normalized.startsWith('*.')) {
      const suffix = normalized.slice(1);
      return value.endsWith(suffix) && value !== suffix.slice(1);
    }
    return false;
  });
}

function clearAlarms(entry) {
  if (!entry?.alarms) return;
  for (const alarm of entry.alarms.values()) {
    if (alarm.timer) clearTimeout(alarm.timer);
  }
  entry.alarms.clear();
}

function abortActiveStreams(entry) {
  if (!entry?.activeStreams) return;
  for (const stream of entry.activeStreams.values()) {
    stream.aborted = true;
    try {
      stream.controller.abort();
    } catch {
      /* уже прерван */
    }
  }
  entry.activeStreams.clear();
}

function abortActiveAiStreams(entry) {
  if (!entry?.activeAiStreams) return;
  for (const stream of entry.activeAiStreams.values()) {
    stream.aborted = true;
    try {
      stream.controller.abort();
    } catch {
      /* уже прерван */
    }
  }
  entry.activeAiStreams.clear();
}

async function openOutboundResponse(
  entry,
  payload,
  { defaultTimeoutMs = 15_000, maxTimeoutMs = 60_000, externalController = null } = {},
) {
  if (!hasPermission(entry, 'network')) {
    return { ok: false, responseError: permissionDenied('network') };
  }
  const rl = rateLimitError(entry, 'networkCalls', 400, 60_000, 'Слишком много сетевых запросов');
  if (rl) return { ok: false, responseError: rl };

  const rawUrl = typeof payload?.url === 'string' ? payload.url : '';
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, responseError: hostForbidden('Некорректный URL') };
  }

  const allowLocal = Boolean(entry.record?.dev || process.env.OCTO_E2E === '1');
  const allowedHosts = entry.record?.networkHosts?.length
    ? entry.record.networkHosts
    : entry.manifest.networkHosts || [];
  const isHostPermitted = (hostname) =>
    allowedHosts.length
      ? hostAllowed(hostname, allowedHosts, allowLocal)
      : isAllowedNetworkHost(hostname, { allowDevHosts: allowLocal });

  const validateOutboundUrl = (candidate, isRedirect) => {
    const local =
      allowLocal && candidate.protocol === 'http:' && isLoopbackHost(candidate.hostname);
    if (candidate.protocol !== 'https:' && !local) {
      logger.warn(
        'plugin-net',
        isRedirect ? 'blocked redirect to unsafe protocol' : 'blocked non-https request',
        {
          id: entry.id,
          url: logger.sanitizeUrl(candidate.href),
          dev: Boolean(entry.record?.dev),
        },
      );
      return {
        ok: false,
        error: isRedirect ? 'Редирект увёл на небезопасный протокол' : 'Разрешён только https',
      };
    }
    if (!isHostPermitted(candidate.hostname)) {
      logger.warn(
        'plugin-net',
        isRedirect ? 'blocked redirect to disallowed host' : 'blocked disallowed host',
        {
          id: entry.id,
          url: logger.sanitizeUrl(candidate.href),
          dev: Boolean(entry.record?.dev),
        },
      );
      return {
        ok: false,
        error: isRedirect
          ? 'Редирект увёл на неразрешённый хост'
          : `Хост ${candidate.hostname} не разрешён в манифесте`,
        code: isRedirect ? undefined : 'HOST_DENIED',
      };
    }
    return { ok: true };
  };

  const initialCheck = validateOutboundUrl(url, false);
  if (!initialCheck.ok) {
    return {
      ok: false,
      responseError: hostForbidden(
        initialCheck.error,
        initialCheck.code ? { code: initialCheck.code } : undefined,
      ),
    };
  }

  const method = String(payload?.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return { ok: false, responseError: hostForbidden('Метод не разрешён') };
  }

  const headers = {};
  if (payload?.headers && typeof payload.headers === 'object') {
    for (const [key, value] of Object.entries(payload.headers).slice(0, 30)) {
      if (typeof value !== 'string' || value.length > 2000) continue;
      if (/^(?:cookie|host|origin|content-length|transfer-encoding|x-octo-referer)$/i.test(key)) {
        continue;
      }
      if (/^referer$/i.test(key) && !/^https:\/\//i.test(value.trim())) continue;
      headers[key] = value;
    }
  }
  moveRefererToMarker(headers);

  const parsedBody = pageNetwork.parseRequestBody(payload?.body);
  if (!parsedBody.ok) return { ok: false, responseError: hostForbidden(parsedBody.error) };
  const body = parsedBody.body;

  const redirectMode = payload?.redirect === 'manual' ? 'manual' : 'follow';
  const timeoutMs = Math.min(
    maxTimeoutMs,
    Math.max(1000, Number(payload?.timeoutMs) || defaultTimeoutMs),
  );
  const controller = externalController || new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const { response, finalUrl } = await fetchWithSafeRedirects(
      (nextUrl, init) => getNetworkSession().fetch(nextUrl, init),
      url.toString(),
      {
        method,
        headers,
        body: method !== 'GET' && method !== 'HEAD' ? body : undefined,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirectMode,
        maxHops: 5,
        allowLocal,
        isUrlAllowed: (candidate) => {
          const check = validateOutboundUrl(candidate, candidate.href !== url.href);
          if (!check.ok) {
            throw Object.assign(
              new Error(check.error),
              check.code ? { code: check.code } : undefined,
            );
          }
          return true;
        },
      },
    );

    const responseHeaders = {};
    response.headers.forEach((value, key) => {
      if (/^set-cookie2?$/i.test(key)) return;
      responseHeaders[key] = value;
    });
    const mimeType = String(response.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    return {
      ok: true,
      method,
      response,
      finalUrl: finalUrl.toString(),
      responseHeaders,
      mimeType,
      controller,
      timer,
    };
  } catch (err) {
    clearTimeout(timer);
    if (err?.code === 'HOST_DENIED') {
      return {
        ok: false,
        responseError: hostForbidden(err.message || 'Хост не разрешён', { code: 'HOST_DENIED' }),
      };
    }
    const isTimeout =
      err?.name === 'AbortError' || controller.signal?.reason?.message === 'timeout';
    return {
      ok: false,
      responseError: hostForbidden(`Сеть: ${isTimeout ? 'таймаут' : err.message}`, {
        ...(isTimeout ? { code: 'TIMEOUT' } : {}),
      }),
    };
  }
}

async function handleNetwork(entry, payload) {
  const responseType = ['text', 'json', 'bytes', 'base64'].includes(payload?.responseType)
    ? payload.responseType
    : 'text';
  const opened = await openOutboundResponse(entry, payload, {
    defaultTimeoutMs: 15_000,
    maxTimeoutMs: 60_000,
  });
  if (!opened.ok) return opened.responseError;

  const { method, response, finalUrl, responseHeaders, mimeType, timer } = opened;
  try {
    const maxRespMb = Math.round(LIMITS.networkResponseBytes / 1024 / 1024);
    const chunks = [];
    let total = 0;
    if (method !== 'HEAD') {
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.length;
          if (total > LIMITS.networkResponseBytes) {
            try {
              await reader.cancel();
            } catch {
              /* поток уже закрыт */
            }
            return hostForbidden(`Ответ больше ${maxRespMb} МБ`);
          }
          chunks.push(Buffer.from(value));
        }
      } else {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > LIMITS.networkResponseBytes) {
          return hostForbidden(`Ответ больше ${maxRespMb} МБ`);
        }
        total += buffer.length;
        chunks.push(buffer);
      }
    }

    const rawBuffer = chunks.length ? Buffer.concat(chunks, total) : Buffer.alloc(0);
    const out = {
      ok: response.ok,
      status: response.status,
      statusText: String(response.statusText || ''),
      url: finalUrl,
      mimeType,
      headers: responseHeaders,
      size: total,
    };

    if (responseType === 'bytes') {
      out.bytes = new Uint8Array(rawBuffer);
    } else if (responseType === 'base64') {
      out.base64 = rawBuffer.toString('base64');
    } else if (responseType === 'json') {
      const text = rawBuffer.toString('utf8');
      out.text = text;
      try {
        out.json = text ? JSON.parse(text) : null;
      } catch {
        out.json = null;
      }
    } else {
      out.text = rawBuffer.toString('utf8');
    }

    return { ok: true, result: out };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return hostForbidden(`Сеть: ${isTimeout ? 'таймаут' : err.message}`, {
      ...(isTimeout ? { code: 'TIMEOUT' } : {}),
    });
  } finally {
    clearTimeout(timer);
  }
}

function emitSseEvent(entry, streamId, rawBlock) {
  if (!rawBlock) return;
  let event = 'message';
  let id = '';
  const dataLines = [];
  for (const line of rawBlock.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon >= 0 ? line.slice(0, colon) : line;
    const val = colon >= 0 ? line.slice(colon + 1).replace(/^ /, '') : '';
    if (field === 'event') event = val || 'message';
    else if (field === 'data') dataLines.push(val);
    else if (field === 'id' && !val.includes('\0')) id = val;
  }
  if (!dataLines.length && event === 'message' && !id) return;
  send(entry, 'net-stream-chunk', {
    streamId,
    chunk: { event, data: dataLines.join('\n'), ...(id ? { id } : {}) },
  });
}

async function handleNetworkStream(entry, payload) {
  if (!hasPermission(entry, 'network')) {
    return permissionDenied('network');
  }
  if (entry.activeStreams.size >= 6) {
    return hostForbidden('Максимум 6 одновременных потоков на плагин');
  }
  const mode = ['text', 'bytes', 'lines', 'sse'].includes(payload?.mode) ? payload.mode : 'text';
  const controller = new AbortController();
  const streamId = `st-${crypto.randomUUID()}`;
  const streamState = { controller, aborted: false };
  entry.activeStreams.set(streamId, streamState);

  let opened;
  try {
    opened = await openOutboundResponse(entry, payload, {
      defaultTimeoutMs: 60_000,
      maxTimeoutMs: 300_000,
      externalController: controller,
    });
  } catch (err) {
    entry.activeStreams.delete(streamId);
    return hostForbidden(`Сеть: ${err?.message || 'ошибка потока'}`);
  }
  if (!opened.ok) {
    entry.activeStreams.delete(streamId);
    return opened.responseError;
  }

  const { method, response, finalUrl, responseHeaders, mimeType, timer } = opened;
  const meta = {
    streamId,
    ok: response.ok,
    status: response.status,
    statusText: String(response.statusText || ''),
    url: finalUrl,
    mimeType,
    headers: responseHeaders,
  };

  const pump = async () => {
    let total = 0;
    let streamError = '';
    try {
      if (method !== 'HEAD' && response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const decoder = mode === 'bytes' ? null : new TextDecoder('utf-8');
        let lineBuf = '';
        let sseBuf = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!entry.active || streamState.aborted) {
            await reader.cancel().catch(() => {});
            break;
          }
          total += value.length;
          if (total > LIMITS.networkResponseBytes) {
            streamError = `Поток больше ${Math.round(LIMITS.networkResponseBytes / 1024 / 1024)} МБ`;
            await reader.cancel().catch(() => {});
            break;
          }
          if (mode === 'bytes') {
            send(entry, 'net-stream-chunk', { streamId, chunk: new Uint8Array(value) });
            continue;
          }
          const text = decoder.decode(value, { stream: true });
          if (!text) continue;
          if (mode === 'text') {
            send(entry, 'net-stream-chunk', { streamId, chunk: text });
          } else if (mode === 'lines') {
            lineBuf += text;
            const parts = lineBuf.split(/\r?\n/);
            lineBuf = parts.pop() || '';
            for (const line of parts) {
              send(entry, 'net-stream-chunk', { streamId, chunk: line });
            }
          } else if (mode === 'sse') {
            sseBuf += text;
            const blocks = sseBuf.split(/\r?\n\r?\n/);
            sseBuf = blocks.pop() || '';
            for (const block of blocks) {
              emitSseEvent(entry, streamId, block);
            }
          }
        }

        if (decoder && !streamError && !streamState.aborted && entry.active) {
          const tail = decoder.decode();
          if (mode === 'text' && tail) {
            send(entry, 'net-stream-chunk', { streamId, chunk: tail });
          } else if (mode === 'lines') {
            const rem = lineBuf + tail;
            if (rem) send(entry, 'net-stream-chunk', { streamId, chunk: rem });
          } else if (mode === 'sse') {
            const rem = sseBuf + tail;
            if (rem.trim()) emitSseEvent(entry, streamId, rem);
          }
        }
      }
    } catch (err) {
      if (!streamState.aborted) {
        const isTimeout =
          err?.name === 'AbortError' || controller.signal?.reason?.message === 'timeout';
        streamError = isTimeout ? 'таймаут потока' : err?.message || 'ошибка потока';
      }
    } finally {
      clearTimeout(timer);
      entry.activeStreams.delete(streamId);
      send(entry, 'net-stream-end', {
        streamId,
        ...meta,
        size: total,
        aborted: streamState.aborted,
        ...(streamError ? { error: streamError } : {}),
      });
    }
  };

  setImmediate(() => {
    pump().catch(() => {});
  });
  return { ok: true, result: meta };
}

function scheduleAlarm(entry, alarm) {
  if (alarm.timer) clearTimeout(alarm.timer);
  const delay = Math.max(100, alarm.nextAt - Date.now());
  alarm.timer = setTimeout(() => {
    alarm.timer = null;
    if (!entry.active || entry.deactivating || entry.alarms.get(alarm.id) !== alarm) return;
    const firedAt = Date.now();
    const scheduledAt = alarm.nextAt;
    if (alarm.periodMs > 0) {
      alarm.nextAt = firedAt + alarm.periodMs;
      scheduleAlarm(entry, alarm);
    } else {
      entry.alarms.delete(alarm.id);
    }
    send(entry, 'alarm', { id: alarm.id, scheduledAt, firedAt });
  }, delay);
  if (typeof alarm.timer.unref === 'function') alarm.timer.unref();
}

function closeActiveSockets(entry) {
  if (!entry?.sockets) return;
  for (const rec of entry.sockets.values()) {
    rec.closedByHost = true;
    try {
      rec.ws.close(1000, 'plugin unloaded');
    } catch {
      /* уже закрыт */
    }
  }
  entry.sockets.clear();
}

function validateWsUrl(entry, rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || ''));
  } catch {
    return { ok: false, error: hostForbidden('Некорректный WebSocket URL') };
  }
  const allowLocal = Boolean(entry.record?.dev || process.env.OCTO_E2E === '1');
  const local = allowLocal && url.protocol === 'ws:' && isLoopbackHost(url.hostname);
  if (url.protocol !== 'wss:' && !local) {
    return {
      ok: false,
      error: hostForbidden('Разрешён только wss:// (ws:// — только в dev-режиме)'),
    };
  }
  const allowedHosts = entry.record?.networkHosts?.length
    ? entry.record.networkHosts
    : entry.manifest?.networkHosts || [];
  if (allowedHosts.length) {
    if (!hostAllowed(url.hostname, allowedHosts, allowLocal)) {
      return {
        ok: false,
        error: hostForbidden(`Хост «${url.hostname}» не входит в networkHosts плагина`),
      };
    }
  } else if (!isAllowedNetworkHost(url.hostname, { allowDevHosts: allowLocal })) {
    return { ok: false, error: hostForbidden(`Локальный адрес «${url.hostname}» запрещён`) };
  }
  return { ok: true, url };
}

async function handleWsConnect(entry, payload) {
  if (!hasPermission(entry, 'network')) return permissionDenied('network');
  if (entry.sockets.size >= 4) {
    return hostForbidden('Максимум 4 активных WebSocket на плагин');
  }
  const rl = rateLimitError(
    entry,
    'networkCalls',
    400,
    60_000,
    'Слишком много сетевых подключений',
  );
  if (rl) return rl;
  const check = validateWsUrl(entry, payload?.url);
  if (!check.ok) return check.error;

  const allowLocal = Boolean(entry.record?.dev || process.env.OCTO_E2E === '1');
  const ipCheck = await assertPublicHostIp(check.url.hostname, { allowLocal });
  if (!ipCheck.ok) {
    logger.warn('plugin-ws', 'blocked private DNS target', {
      id: entry.id,
      url: logger.sanitizeUrl(check.url.href),
    });
    return hostForbidden(ipCheck.error || 'Подключение к локальному адресу запрещено');
  }
  if (!entry.active) return hostForbidden('Плагин выгружен');
  if (entry.sockets.size >= 4) {
    return hostForbidden('Максимум 4 активных WebSocket на плагин');
  }

  const WsCtor = globalThis.WebSocket;
  if (typeof WsCtor !== 'function') {
    return hostForbidden('WebSocket недоступен в среде выполнения');
  }

  const wsId = crypto.randomUUID();
  const rawProtos = payload?.protocols;
  const protoList = Array.isArray(rawProtos)
    ? rawProtos
    : typeof rawProtos === 'string' && rawProtos.trim()
      ? [rawProtos]
      : [];
  const protocols = protoList.length
    ? protoList
        .slice(0, 6)
        .map((p) => String(p || '').trim())
        .filter(Boolean)
    : undefined;
  const timeoutMs = Math.max(2000, Math.min(30_000, Number(payload?.timeoutMs) || 15_000));

  return new Promise((resolve) => {
    let settled = false;
    let ws;
    try {
      ws =
        protocols && protocols.length
          ? new WsCtor(check.url.href, protocols)
          : new WsCtor(check.url.href);
      ws.binaryType = 'arraybuffer';
    } catch (err) {
      resolve(hostForbidden(err?.message || 'Не удалось создать WebSocket'));
      return;
    }

    const rec = { wsId, ws, closedByHost: false };
    entry.sockets.set(wsId, rec);

    const openTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      entry.sockets.delete(wsId);
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve(hostForbidden('Таймаут подключения WebSocket'));
    }, timeoutMs);
    if (typeof openTimer.unref === 'function') openTimer.unref();

    ws.addEventListener('open', () => {
      if (settled) return;
      settled = true;
      clearTimeout(openTimer);
      if (!entry.active) {
        entry.sockets.delete(wsId);
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        resolve(hostForbidden('Плагин выгружен'));
        return;
      }
      logger.info('plugin-ws', 'connected', {
        id: entry.id,
        wsId,
        url: logger.sanitizeUrl(check.url.href),
      });
      resolve({ ok: true, result: { wsId, protocol: ws.protocol || '' } });
    });

    ws.addEventListener('message', (event) => {
      if (!entry.active || rec.closedByHost) return;
      if (rateLimited(entry, 'wsRecvCalls', 3000, 10_000)) return;
      const raw = event?.data;
      if (raw instanceof ArrayBuffer) {
        if (raw.byteLength > 1024 * 1024) return;
        send(entry, 'ws-message', { wsId, data: new Uint8Array(raw), binary: true });
      } else if (typeof raw === 'string') {
        if (Buffer.byteLength(raw, 'utf8') > 1024 * 1024) return;
        send(entry, 'ws-message', { wsId, data: raw, binary: false });
      }
    });

    ws.addEventListener('error', () => {
      if (!settled) {
        settled = true;
        clearTimeout(openTimer);
        entry.sockets.delete(wsId);
        resolve(hostForbidden('Ошибка подключения WebSocket'));
        return;
      }
      if (entry.active && !rec.closedByHost) {
        send(entry, 'ws-error', { wsId, error: 'Ошибка соединения WebSocket' });
      }
    });

    ws.addEventListener('close', (event) => {
      clearTimeout(openTimer);
      entry.sockets.delete(wsId);
      if (!settled) {
        settled = true;
        resolve(hostForbidden(event?.reason || `Соединение закрыто (${event?.code || 1006})`));
        return;
      }
      if (entry.active && !rec.closedByHost) {
        send(entry, 'ws-close', {
          wsId,
          code: Number(event?.code) || 1000,
          reason: String(event?.reason || ''),
          wasClean: Boolean(event?.wasClean),
        });
      }
    });
  });
}

async function handleAiStream(entry, payload) {
  if (!hasPermission(entry, 'ai')) return permissionDenied('ai');
  if (entry.activeAiStreams.size >= 6) {
    return hostForbidden('Максимум 6 одновременных потоков на плагин');
  }
  const rl = rateLimitError(entry, 'aiCalls', 20, 60_000, 'Слишком много запросов к ИИ Окти');
  if (rl) return rl;

  const streamId = crypto.randomUUID();
  const controller = new AbortController();
  const streamState = { controller, aborted: false };
  entry.activeAiStreams.set(streamId, streamState);

  let streamPromise;
  try {
    const aiAgent = require('../../ai-agent');
    streamPromise = aiAgent.streamForPlugin(
      payload || {},
      (delta) => {
        if (entry.active && !streamState.aborted && delta) {
          send(entry, 'ai-stream-delta', { streamId, delta: String(delta) });
        }
      },
      { signal: controller.signal },
    );
  } catch (err) {
    entry.activeAiStreams.delete(streamId);
    return hostForbidden(err?.message || 'Ошибка потока ИИ');
  }

  Promise.resolve(streamPromise)
    .then((res) => {
      entry.activeAiStreams.delete(streamId);
      if (!entry.active) return;
      if (res && res.ok) {
        send(entry, 'ai-stream-end', {
          streamId,
          ok: true,
          text: String(res.text || ''),
          provider: res.provider || '',
          model: res.model || '',
          aborted: streamState.aborted,
        });
      } else {
        send(entry, 'ai-stream-end', {
          streamId,
          ok: false,
          aborted: streamState.aborted,
          error: streamState.aborted ? '' : String(res?.error || 'Ошибка потока ИИ'),
        });
      }
    })
    .catch((err) => {
      entry.activeAiStreams.delete(streamId);
      if (entry.active) {
        send(entry, 'ai-stream-end', {
          streamId,
          ok: false,
          aborted: streamState.aborted,
          error: streamState.aborted ? '' : String(err?.message || 'Ошибка потока ИИ'),
        });
      }
    });

  return { ok: true, result: { streamId } };
}

function closeLocalServers(entry) {
  if (!entry?.localServers) return;
  for (const [serverId, rec] of entry.localServers.entries()) {
    try {
      rec.server.closeAllConnections?.();
      rec.server.close();
    } catch {
      /* уже закрыт */
    }
    entry.localServers.delete(serverId);
  }
  for (const [reqId, waiter] of pendingLocalHttp.entries()) {
    if (waiter.entry === entry) {
      clearTimeout(waiter.timer);
      pendingLocalHttp.delete(reqId);
      waiter.resolve({ status: 503, headers: {}, body: 'Plugin unloaded' });
    }
  }
}

function sanitizeResponseHeaders(rawHeaders) {
  const out = {};
  if (!rawHeaders || typeof rawHeaders !== 'object') return out;
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(rawHeaders)) {
    if (count >= 24) break;
    const key = String(rawKey || '')
      .trim()
      .toLowerCase();
    if (
      !key ||
      !/^[a-z0-9-]+$/.test(key) ||
      key === 'transfer-encoding' ||
      key === 'content-length' ||
      key === 'connection' ||
      key === 'host'
    ) {
      continue;
    }
    const val = String(rawVal ?? '')
      .replace(/[^\t\x20-\x7e]/g, '')
      .slice(0, 1024);
    out[key] = val;
    count += 1;
  }
  return out;
}

const LOCAL_HTTP_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

function readHttpRequestBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      total += chunk.length;
      if (total > limitBytes) {
        tooLarge = true;
        reject(Object.assign(new Error('Payload Too Large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function handleLocalServerListen(entry, payload) {
  if (!hasPermission(entry, 'network')) return Promise.resolve(permissionDenied('network'));
  if (entry.localServers.size >= 1) {
    return Promise.resolve(hostForbidden('Максимум 1 локальный HTTP-сервер на плагин'));
  }
  const reqTimeoutMs = Math.max(1000, Math.min(30_000, Number(payload?.timeoutMs) || 15_000));
  const rawPort = Number(payload?.port);
  const port = Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535 ? rawPort : 0;
  const serverId = crypto.randomUUID();

  return new Promise((resolve) => {
    let resolved = false;
    const server = http.createServer(async (req, res) => {
      try {
        if (!entry.active) {
          res.statusCode = 503;
          res.setHeader('x-content-type-options', 'nosniff');
          res.end('Plugin inactive');
          return;
        }
        const hostHeader = String(req.headers?.host || '').trim();
        if (hostHeader && !LOCAL_HTTP_HOST_RE.test(hostHeader)) {
          res.statusCode = 403;
          res.setHeader('x-content-type-options', 'nosniff');
          res.end('Forbidden');
          return;
        }
        if (rateLimited(entry, 'localHttpReqs', 120, 60_000)) {
          res.statusCode = 429;
          res.setHeader('x-content-type-options', 'nosniff');
          res.end('Too Many Requests');
          return;
        }
        let body = '';
        try {
          body = await readHttpRequestBody(req, 1024 * 1024);
        } catch (err) {
          res.statusCode = err?.statusCode === 413 ? 413 : 400;
          res.setHeader('x-content-type-options', 'nosniff');
          res.end(res.statusCode === 413 ? 'Payload Too Large' : 'Bad Request');
          return;
        }
        let parsedUrl;
        try {
          parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
        } catch {
          parsedUrl = new URL('/', 'http://127.0.0.1');
        }
        const query = {};
        let qCount = 0;
        for (const [k, v] of parsedUrl.searchParams.entries()) {
          if (!Object.prototype.hasOwnProperty.call(query, k)) {
            if (qCount >= 64) break;
            qCount += 1;
          }
          query[String(k).slice(0, 64)] = String(v).slice(0, 2048);
        }
        const headers = {};
        let hCount = 0;
        for (const [k, v] of Object.entries(req.headers || {})) {
          if (hCount >= 32) break;
          const val = Array.isArray(v) ? v.join(', ') : String(v ?? '');
          headers[String(k).toLowerCase().slice(0, 64)] = val.slice(0, 1024);
          hCount += 1;
        }
        const reqId = crypto.randomUUID();
        const reply = await new Promise((done) => {
          const timer = setTimeout(() => {
            pendingLocalHttp.delete(reqId);
            done({ status: 504, headers: {}, body: 'Gateway Timeout' });
          }, reqTimeoutMs);
          if (typeof timer.unref === 'function') timer.unref();
          pendingLocalHttp.set(reqId, { entry, resolve: done, timer });
          send(entry, 'local-http-request', {
            serverId,
            reqId,
            method: String(req.method || 'GET').toUpperCase(),
            path: parsedUrl.pathname.slice(0, 1024),
            url: String(req.url || '/').slice(0, 2048),
            query,
            headers,
            body,
          });
        });

        if (res.destroyed || res.writableEnded) return;
        const statusNum = Number(reply?.status);
        res.statusCode =
          Number.isInteger(statusNum) && statusNum >= 100 && statusNum <= 599 ? statusNum : 200;
        const safeHeaders = sanitizeResponseHeaders(reply?.headers);
        for (const [hk, hv] of Object.entries(safeHeaders)) {
          try {
            res.setHeader(hk, hv);
          } catch {
            /* пропускаем некорректный заголовок */
          }
        }
        res.setHeader('x-content-type-options', 'nosniff');
        const rawBody = reply?.body;
        let outBuf;
        if (rawBody instanceof Uint8Array || Buffer.isBuffer(rawBody)) {
          outBuf = Buffer.from(rawBody);
        } else {
          outBuf = Buffer.from(String(rawBody ?? ''), 'utf8');
        }
        if (outBuf.length > 4 * 1024 * 1024) {
          outBuf = outBuf.subarray(0, 4 * 1024 * 1024);
        }
        res.end(outBuf);
      } catch (err) {
        logger.warn('plugin-http', 'request handler failed', {
          id: entry.id,
          error: err?.message || String(err),
        });
        if (!res.destroyed && !res.writableEnded) {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('x-content-type-options', 'nosniff');
          }
          res.end('Internal Server Error');
        }
      }
    });

    entry.localServers.set(serverId, { server });

    server.on('error', (err) => {
      if (!resolved) {
        resolved = true;
        if (entry.localServers.get(serverId)?.server === server) {
          entry.localServers.delete(serverId);
        }
        resolve(hostForbidden(err?.message || 'Не удалось запустить локальный HTTP-сервер'));
      } else {
        logger.warn('plugin-http', 'server error', {
          id: entry.id,
          serverId,
          error: err?.message || String(err),
        });
      }
    });

    server.listen(port, '127.0.0.1', () => {
      if (resolved) return;
      if (
        !entry.active ||
        entry.deactivating ||
        entry.localServers.get(serverId)?.server !== server
      ) {
        resolved = true;
        if (entry.localServers.get(serverId)?.server === server) {
          entry.localServers.delete(serverId);
        }
        try {
          server.close();
        } catch {
          /* ignore */
        }
        resolve(hostForbidden('Плагин выгружен'));
        return;
      }
      resolved = true;
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      logger.info('plugin-http', 'listening', { id: entry.id, serverId, port: boundPort });
      resolve({
        ok: true,
        result: {
          serverId,
          host: '127.0.0.1',
          port: boundPort,
          url: `http://127.0.0.1:${boundPort}`,
        },
      });
    });
  });
}

module.exports = {
  getNetworkSession,
  hostAllowed,
  clearAlarms,
  abortActiveStreams,
  abortActiveAiStreams,
  handleNetwork,
  handleNetworkStream,
  scheduleAlarm,
  closeActiveSockets,
  handleWsConnect,
  handleAiStream,
  closeLocalServers,
  handleLocalServerListen,
};
