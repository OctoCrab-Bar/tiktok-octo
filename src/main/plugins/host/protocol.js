'use strict';

const { protocol, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { isSafeRelativePath } = require('../manifest');
const { LIMITS, PROTOCOL } = require('../constants');
const state = require('../state');
const filesBridge = require('../files-bridge');
const { PANEL_UI_CSS } = require('../panel-ui-css');
const { PLUGIN_SCHEME_PRIVILEGE: SCHEME_PRIVILEGE } = require('../../schemes');
const {
  hctx,
  hostWindows,
  SHARED_HOST_NAME,
  CORS_HEADERS,
  PANEL_WINDOW_CSP,
  ACTIVE_DOC_EXTS,
  MIME,
  pluginHostUrl,
  extractPluginIdFromUrl,
  isContainerUrl,
  hasPermission,
} = require('./context');

function registerScheme() {
  protocol.registerSchemesAsPrivileged([SCHEME_PRIVILEGE]);
}

/**
 * contextBridge копирует Error без своих полей (status, mimeType), поэтому
 * preload отклоняет промисы простым объектом, а этот скрипт в мире плагина
 * собирает из него настоящий Error и публикует window.octo.
 */
const HOST_SHIM_JS = `'use strict';
(() => {
  const raw = window.__octoBridge;
  if (!raw) return;
  const restore = (err) => {
    if (!err || typeof err !== 'object' || err.__octoError !== true) return err;
    const out = new Error(String(err.message || 'Плагин: вызов API отклонён'));
    if (err.code !== undefined) out.code = err.code;
    if (err.retryAfterMs !== undefined) out.retryAfterMs = err.retryAfterMs;
    if (err.permission !== undefined) out.permission = err.permission;
    if (err.status !== undefined) out.status = err.status;
    if (err.mimeType !== undefined) out.mimeType = err.mimeType;
    return out;
  };
  const wrapPromise = (promise) =>
    promise.then(
      (res) => wrapHandle(res),
      (err) => {
        throw restore(err);
      },
    );
  const wrapHandle = (obj) => {
    if (typeof obj === 'function') return wrap(obj);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
    if (typeof obj.then === 'function') return wrapPromise(obj);
    const proto = Object.getPrototypeOf(obj);
    if (proto !== Object.prototype && proto !== null) return obj;
    const keys = Object.keys(obj);
    const hasCallable = keys.some((k) => {
      const v = obj[k];
      return typeof v === 'function' || (v && typeof v === 'object' && typeof v.then === 'function');
    });
    if (!hasCallable) return obj;
    const copy = {};
    for (const key of keys) {
      const v = obj[key];
      if (typeof v === 'function') copy[key] = wrap(v);
      else if (v && typeof v === 'object' && typeof v.then === 'function') copy[key] = wrapPromise(v);
      else copy[key] = v;
    }
    return Object.isFrozen(obj) ? Object.freeze(copy) : copy;
  };
  const wrap = (value) => {
    if (typeof value === 'function') {
      return function octoApi(...args) {
        let out;
        try {
          out = value(...args);
        } catch (err) {
          throw restore(err);
        }
        if (out && typeof out.then === 'function') {
          return wrapPromise(out);
        }
        return wrapHandle(out);
      };
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const copy = {};
      for (const key of Object.keys(value)) copy[key] = wrap(value[key]);
      return Object.isFrozen(value) ? Object.freeze(copy) : copy;
    }
    return value;
  };
  Object.defineProperty(window, 'octo', {
    value: Object.freeze(wrap(raw)),
    writable: false,
    configurable: false,
    enumerable: true,
  });
  try {
    delete window.__octoBridge;
  } catch {
    /* свойство моста может быть неудаляемым */
  }
})();
`;

function containerHtml() {
  const csp = `default-src 'none'; frame-src 'self' ${PROTOCOL}://${SHARED_HOST_NAME}; base-uri 'none';`;
  return `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <title>Octo Plugin Host</title>
  </head>
  <body></body>
</html>`;
}

function hostHtml(manifest, id = manifest?.id || '') {
  const originHost = id
    ? `${PROTOCOL}://${SHARED_HOST_NAME}/__plugin/${encodeURIComponent(id)}/`
    : '';
  const originDirect = id ? `${PROTOCOL}://${id}/` : "'self'";
  const origins = originHost ? `${originHost} ${originDirect}` : originDirect;
  const csp = [
    "default-src 'none'",
    `script-src ${origins} 'wasm-unsafe-eval'`,
    `worker-src ${origins} blob:`,
    `style-src ${origins} 'unsafe-inline'`,
    `img-src ${origins} data: blob:`,
    `font-src ${origins} data:`,
    `media-src ${origins} data: blob:`,
    `connect-src ${origins} data: blob:`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="${csp};"
    />
    <title>${manifest.name.replace(/[<>&"]/g, '')}</title>
  </head>
  <body>
    <script src="./__octo_shim.js"></script>
    <script ${manifest.module || manifest.main.endsWith('.mjs') ? 'type="module" ' : ''}src="./${manifest.main.replace(/[<>&"]/g, '')}"></script>
  </body>
</html>`;
}

function textResponse(body, status = 200, type = 'text/plain; charset=utf-8') {
  return new Response(body, {
    status,
    headers: {
      ...CORS_HEADERS,
      'content-type': type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function serveHostFile(manifest, id) {
  return textResponse(hostHtml(manifest, id), 200, MIME['.html']);
}

function servePluginFile(id, pathname, root = state.pluginDir(id)) {
  if (!isSafeRelativePath(pathname)) return textResponse('Not found', 404);

  const file = path.join(root, ...pathname.split('/'));
  const relative = path.relative(root, file);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return textResponse('Not found', 404);
  }

  try {
    const realRoot = fs.realpathSync(root);
    const realFile = fs.realpathSync(file);
    const realRel = path.relative(realRoot, realFile);
    if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
      return textResponse('Not found', 404);
    }
    const stat = fs.statSync(realFile);
    if (!stat.isFile() || stat.size > LIMITS.fileBytes) return textResponse('Not found', 404);
    const data = fs.readFileSync(realFile);
    const ext = path.extname(realFile).toLowerCase();
    const headers = {
      ...CORS_HEADERS,
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    };
    if (ACTIVE_DOC_EXTS.has(ext)) {
      headers['content-security-policy'] = PANEL_WINDOW_CSP;
    }
    return new Response(new Uint8Array(data), {
      status: 200,
      headers,
    });
  } catch {
    return textResponse('Not found', 404);
  }
}

function serveDataFile(entry, id, relPath, request) {
  if (!entry || !entry.active || !hasPermission(entry, 'files')) {
    return textResponse('Forbidden', 403);
  }
  const resolved = filesBridge.resolveSafeTarget(id, relPath, {
    allowEmpty: false,
    createRoot: false,
  });
  if (!resolved.ok) {
    return textResponse(
      resolved.error || 'Forbidden',
      resolved.code === 'SECURITY_ERROR' ? 403 : 404,
    );
  }
  if (!resolved.rootExists) return textResponse('Not found', 404);
  if (filesBridge.hasBlockedExtension(resolved.rel)) {
    return textResponse('Forbidden', 403);
  }
  let stat;
  try {
    stat = fs.lstatSync(resolved.target);
  } catch {
    return textResponse('Not found', 404);
  }
  if (stat.isSymbolicLink()) return textResponse('Forbidden', 403);
  if (!stat.isFile()) return textResponse('Not found', 404);

  const ext = path.extname(resolved.target).toLowerCase();
  const isActiveDoc = ACTIVE_DOC_EXTS.has(ext);
  const contentType = isActiveDoc
    ? 'application/octet-stream'
    : MIME[ext] || 'application/octet-stream';
  const totalSize = stat.size;
  const baseHeaders = {
    ...CORS_HEADERS,
    'content-type': contentType,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(isActiveDoc
      ? {
          'content-disposition': 'attachment',
          'content-security-policy': "sandbox; default-src 'none'",
        }
      : {}),
  };

  const rangeHeader = request?.headers?.get?.('range') || '';
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2])) {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, 'content-range': `bytes */${totalSize}` },
      });
    }
    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : totalSize - 1;
    if (!match[1] && match[2]) {
      const suffix = Number(match[2]);
      start = Math.max(0, totalSize - suffix);
      end = totalSize - 1;
    }
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      start >= totalSize
    ) {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, 'content-range': `bytes */${totalSize}` },
      });
    }
    end = Math.min(end, totalSize - 1);
    const stream = Readable.toWeb(fs.createReadStream(resolved.target, { start, end }));
    return new Response(stream, {
      status: 206,
      headers: {
        ...baseHeaders,
        'content-range': `bytes ${start}-${end}/${totalSize}`,
        'content-length': String(end - start + 1),
      },
    });
  }

  const stream = Readable.toWeb(fs.createReadStream(resolved.target));
  return new Response(stream, {
    status: 200,
    headers: {
      ...baseHeaders,
      'content-length': String(totalSize),
    },
  });
}

function getSharedPluginSession() {
  if (hctx.sharedSession) return hctx.sharedSession;

  const ses = session.fromPartition('octo-plugin-runtime', { cache: false });
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setSpellCheckerEnabled(false);

  // Сеть плагину не нужна: его код загружается с octo-plugin://, а данные —
  // через разрешение network и отдельную сессию без cookies.
  ses.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true }),
  );

  ses.webRequest.onBeforeRequest({ urls: [`${PROTOCOL}://*/*`] }, (details, callback) => {
    if (details.resourceType === 'mainFrame' && isContainerUrl(details.url)) {
      return callback({});
    }
    if (details.resourceType === 'subFrame') {
      const targetPluginId = extractPluginIdFromUrl(details.url);
      const fromContainer =
        isContainerUrl(details.frame?.url || '') ||
        isContainerUrl(details.frame?.parent?.url || '');
      if (fromContainer && targetPluginId && details.url === pluginHostUrl(targetPluginId)) {
        return callback({});
      }
      return callback({ cancel: true });
    }
    if (
      details.resourceType === 'mainFrame' &&
      extractPluginIdFromUrl(details.url) &&
      !details.url.startsWith(`${PROTOCOL}://${SHARED_HOST_NAME}/`)
    ) {
      return callback({});
    }
    const ownerId =
      extractPluginIdFromUrl(details.frame?.url || '') ||
      (!details.frame ? extractPluginIdFromUrl(details.referrer || '') : '');
    const targetId = extractPluginIdFromUrl(details.url);
    if (!ownerId || !targetId || ownerId !== targetId) {
      return callback({ cancel: true });
    }
    return callback({});
  });

  ses.protocol.handle(PROTOCOL, (request) => {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...CORS_HEADERS,
          'access-control-allow-methods': 'GET, HEAD, OPTIONS',
          'access-control-allow-headers': 'range',
          'access-control-max-age': '600',
        },
      });
    }
    if (isContainerUrl(request.url)) {
      return textResponse(containerHtml(), 200, MIME['.html']);
    }

    let parsed;
    try {
      parsed = new URL(request.url);
    } catch {
      return textResponse('Bad request', 400);
    }

    const id = extractPluginIdFromUrl(request.url);
    if (!id) return textResponse('Not found', 404);

    let pathname;
    try {
      const rawPath =
        parsed.hostname === SHARED_HOST_NAME
          ? parsed.pathname.replace(/^\/__plugin\/[^/]+\/?/, '')
          : parsed.pathname;
      pathname = decodeURIComponent(rawPath).replace(/^\/+/, '');
    } catch {
      return textResponse('Bad request', 400);
    }

    const current = hostWindows.get(id);
    if (!current) return textResponse('Not found', 404);

    if (pathname === '__octo_host.html') {
      return serveHostFile(current.manifest, id);
    }
    if (pathname === '__octo_shim.js') {
      return textResponse(HOST_SHIM_JS, 200, MIME['.js']);
    }
    if (pathname === '__octo_ui.css') {
      return textResponse(PANEL_UI_CSS, 200, MIME['.css']);
    }
    if (pathname.startsWith('__data/')) {
      return serveDataFile(current, id, pathname.slice('__data/'.length), request);
    }
    const root = current?.record?.devDir || state.pluginDir(id);
    return servePluginFile(id, pathname, root);
  });

  hctx.sharedSession = ses;
  return ses;
}

function createSession(_id, _manifest, entry) {
  const ses = getSharedPluginSession();
  if (entry) entry.session = ses;
  return ses;
}

module.exports = {
  registerScheme,
  getSharedPluginSession,
  createSession,
};
