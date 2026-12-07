'use strict';

const { isPrivateHost, lookupPublicIp } = require('../dpi-bypass');

/**
 * Общие сетевые проверки для подсистемы плагинов:
 * - защита от SSRF на loopback/приватные/link-local IP после DNS-разрешения;
 * - ручной контроль редиректов (301/302/303/307/308), без поломки 304 и утечки
 *   Authorization на другой origin;
 * - потоковое чтение ответа с жёстким лимитом байт.
 */

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function isLoopbackHost(hostname) {
  const value = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return (
    value === '127.0.0.1' ||
    value === 'localhost' ||
    value.endsWith('.localhost') ||
    value === '::1' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)
  );
}

/**
 * Проверяет, что хост не указывает на приватный/локальный/link-local IP.
 * При сетевой ошибке локального DNS (например, когда резолв идёт через прокси)
 * пропускаем запрос дальше; блокируем только подтверждённый приватный IP.
 */
async function assertPublicHostIp(hostname, { allowLocal = false } = {}) {
  const clean = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!clean) return { ok: false, blocked: true, error: 'Пустой хост' };
  if (allowLocal && isLoopbackHost(clean)) return { ok: true };
  if (isPrivateHost(clean)) {
    return {
      ok: false,
      blocked: true,
      error: `Локальный или приватный адрес «${clean}» запрещён`,
    };
  }
  const dnsRes = await lookupPublicIp(clean);
  if (dnsRes.blocked) {
    return {
      ok: false,
      blocked: true,
      error: `Хост «${clean}» указывает на локальный или приватный IP-адрес`,
    };
  }
  return { ok: true };
}

function stripCrossOriginHeaders(headers) {
  const next = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (/^(?:authorization|proxy-authorization|cookie)$/i.test(k)) continue;
    next[k] = v;
  }
  return next;
}

/**
 * Потоково читает тело Response в Buffer, обрывая загрузку при превышении maxBytes.
 */
async function readResponseLimited(
  response,
  maxBytes,
  limitError = 'Ответ больше допустимого размера',
) {
  const length = Number(response.headers?.get?.('content-length')) || 0;
  if (length > maxBytes) {
    try {
      await response.body?.cancel?.();
    } catch {
      /* поток уже закрыт */
    }
    throw new Error(limitError);
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) throw new Error(limitError);
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        /* поток уже закрыт */
      }
      throw new Error(limitError);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

/**
 * Выполняет fetch с пошаговой проверкой редиректов (протокол, хост, приватные IP).
 * Возвращает { response, finalUrl }.
 */
async function fetchWithSafeRedirects(
  fetchFn,
  rawUrl,
  {
    isUrlAllowed,
    allowLocal = false,
    maxHops = 5,
    method = 'GET',
    headers = {},
    body = undefined,
    signal,
    credentials = 'omit',
    cache = 'no-store',
    redirectMode = 'follow',
  } = {},
) {
  let currentUrl = rawUrl instanceof URL ? rawUrl : new URL(String(rawUrl));
  if (typeof isUrlAllowed === 'function' && !isUrlAllowed(currentUrl)) {
    throw Object.assign(new Error('Адрес не разрешён'), { code: 'HOST_DENIED' });
  }
  const ipCheck = await assertPublicHostIp(currentUrl.hostname, { allowLocal });
  if (!ipCheck.ok) {
    throw Object.assign(new Error(ipCheck.error), { code: 'HOST_DENIED' });
  }

  let curMethod = String(method || 'GET').toUpperCase();
  let curHeaders = { ...(headers || {}) };
  let curBody = body;
  let response = null;

  for (let hop = 0; hop <= maxHops; hop += 1) {
    response = await fetchFn(currentUrl.toString(), {
      method: curMethod,
      headers: curHeaders,
      body: curMethod !== 'GET' && curMethod !== 'HEAD' ? curBody : undefined,
      signal,
      cache,
      credentials,
      redirect: 'manual',
    });

    if (redirectMode === 'follow' && REDIRECT_STATUSES.has(response.status)) {
      const loc = response.headers?.get?.('location');
      if (!loc) break;
      try {
        await response.body?.cancel?.();
      } catch {
        /* ignore */
      }
      if (hop === maxHops) {
        throw new Error('Слишком много редиректов');
      }
      let nextUrl;
      try {
        nextUrl = new URL(loc, currentUrl);
      } catch {
        throw new Error('Некорректный URL редиректа');
      }
      if (typeof isUrlAllowed === 'function' && !isUrlAllowed(nextUrl)) {
        throw Object.assign(new Error('Редирект увёл на неразрешённый хост'), {
          code: 'HOST_DENIED',
        });
      }
      const hopIp = await assertPublicHostIp(nextUrl.hostname, { allowLocal });
      if (!hopIp.ok) {
        throw Object.assign(new Error(hopIp.error), { code: 'HOST_DENIED' });
      }
      if (nextUrl.origin !== currentUrl.origin) {
        curHeaders = stripCrossOriginHeaders(curHeaders);
      }
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && curMethod === 'POST')
      ) {
        curMethod = 'GET';
        curBody = undefined;
      }
      currentUrl = nextUrl;
      continue;
    }
    break;
  }

  const finalUrl = new URL(response?.url || currentUrl.toString());
  if (typeof isUrlAllowed === 'function' && !isUrlAllowed(finalUrl)) {
    try {
      await response?.body?.cancel?.();
    } catch {
      /* ignore */
    }
    throw Object.assign(new Error('Редирект увёл на неразрешённый хост'), {
      code: 'HOST_DENIED',
    });
  }
  return { response, finalUrl };
}

module.exports = {
  REDIRECT_STATUSES,
  isLoopbackHost,
  assertPublicHostIp,
  stripCrossOriginHeaders,
  readResponseLimited,
  fetchWithSafeRedirects,
};
