'use strict';

const { session } = require('electron');
const {
  PARTITION,
  CHROME_UA,
  parseUrl,
  isTikTokUrl,
  isAuthHost,
  isOAuthPopupUrl,
} = require('./shared');
const downloads = require('./downloads');
const pageNetwork = require('./plugins/page-network');
const { applyRefererMarker } = require('./plugins/media-guard');
const region = require('./region');
const bypassEngine = require('./bypass-engine');
const { findAppLanguage } = require('./language-catalog');
const { readState, writeState } = require('./store');
const profileRoute = require('./profile-route');
const webCache = require('./web-cache');
const logger = require('./logger');

/**
 * Разрешения, которые реально нужны сайту.
 *
 * display-capture и прочий screen sharing не нужны: чем меньше выдано,
 * тем меньше поверхность атаки у недоверенной страницы.
 */
const ALLOWED_PERMISSIONS = new Set([
  'media', // камера и микрофон для записи/загрузки видео
  'notifications',
  'fullscreen',
  'clipboard-sanitized-write',
  'pointerLock',
  'background-sync',
  // Выбор аудиовыхода: setSinkId для конкретного устройства требует этого
  // разрешения. Захвата звука оно не даёт — только выбор, куда его выводить.
  'speaker-selection',
  // Нужны веб-мессенджеру и встроенным экранам на доверенных доменах TikTok.
  'storage-access',
  'top-level-storage-access',
  'persistent-storage',
]);

const preparedSessions = new Set();
let mediaPrompt = null;

const INFRA_STORAGE_PERMISSIONS = new Set([
  'storage-access',
  'top-level-storage-access',
  'persistent-storage',
]);

/** Разрешения выдаём только самому TikTok, а не любому хосту в этой сессии. */
function isTrustedOrigin(url) {
  return isTikTokUrl(url);
}

function storedMediaPermission() {
  const value = readState().mediaPermission;
  return value === 'allow' || value === 'deny' ? value : '';
}

function resetMediaPermission() {
  if (!storedMediaPermission()) return;
  writeState({ mediaPermission: undefined });
  logger.info('perm', 'mediaPermission reset');
}

async function askMediaPermission(origin) {
  const saved = storedMediaPermission();
  if (saved) return saved === 'allow';
  if (mediaPrompt) return mediaPrompt;

  mediaPrompt = (async () => {
    try {
      const { ctx } = require('./app-context');
      const { showMessageBox } = require('./dialogs');
      const options = {
        type: 'question',
        title: 'Доступ к камере и микрофону',
        message: 'Разрешить TikTok доступ к камере и микрофону?',
        detail:
          'Сайт запрашивает доступ к камере и микрофону для записи видео. Решение сохранится в настройках.',
        buttons: ['Запретить', 'Разрешить'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      };
      logger.info('perm', 'media prompt opened', { origin: logger.sanitizeUrl(origin) });
      const answer = ctx.win
        ? await showMessageBox(ctx.win, options)
        : await showMessageBox(options);
      const allowed = answer?.response === 1;
      writeState({ mediaPermission: allowed ? 'allow' : 'deny' });
      logger.info('perm', 'media permission decided', {
        decision: allowed ? 'allow' : 'deny',
        origin: logger.sanitizeUrl(origin),
      });
      return allowed;
    } catch (err) {
      logger.warn('perm', 'media prompt failed', err?.message);
      return false;
    } finally {
      mediaPrompt = null;
    }
  })();

  return mediaPrompt;
}

/** Языки проверки орфографии: язык оболочки, русский и английский. */
function applySpellChecker(ses) {
  const target = ses || session.fromPartition(require('./profiles').activePartition());
  try {
    const available = target.availableSpellCheckerLanguages;
    const app = findAppLanguage(readState().language);
    const wanted = [app.spellcheck, 'ru', 'en-US']
      .filter(Boolean)
      .filter((lang, index, list) => list.indexOf(lang) === index)
      .filter((lang) => available.includes(lang));
    if (wanted.length > 0) target.setSpellCheckerLanguages(wanted);
    logger.debug('session', 'spellchecker languages applied', { wanted });
  } catch (err) {
    logger.warn('session', 'spellchecker setup failed', err?.message);
  }
}

function isTikTokInfraUrl(rawUrl) {
  if (!rawUrl) return false;
  const parsed = parseUrl(rawUrl);
  if (!parsed) return false;
  if (!/^(?:https?|wss?):$/i.test(parsed.protocol)) return false;
  return /(?:^|\.)(?:(?:tiktok|tiktokv|byteoversea|ttwstatic|tiktokcdn(?:-us|-eu)?|bytedapm|ibytedtos)\.com|tiktok(?:w|v)\.(?:us|eu)|tiktok\.in)$/i.test(
    parsed.hostname,
  );
}

function permissionAllowed(permission, origin) {
  if (!ALLOWED_PERMISSIONS.has(permission)) return false;
  if (isTrustedOrigin(origin)) return true;
  return (
    INFRA_STORAGE_PERMISSIONS.has(permission) &&
    /^https:/i.test(origin || '') &&
    (isTikTokInfraUrl(origin) || isOAuthPopupUrl(origin))
  );
}

function isDiagnosticEndpoint(rawUrl) {
  if (!rawUrl) return false;
  if (/^wss?:/i.test(rawUrl)) return isTikTokInfraUrl(rawUrl);
  if (!/^https:/i.test(rawUrl)) return false;
  if (!isTikTokUrl(rawUrl)) {
    if (isOAuthPopupUrl(rawUrl)) return true;
    return (
      isTikTokInfraUrl(rawUrl) &&
      /(?:im-api|frontier|web_dm|\/im\/|\/v\d+\/(?:message|conversation|user|stranger|token))/i.test(
        rawUrl,
      )
    );
  }
  return /(?:im-api|frontier|web_dm|\/passport|\/login|\/signup|\/register|\/oauth|\/messages|\/inbox|\/business-suite|\/im\/|\/api\/v\d+\/im|\/v\d+\/(?:message|conversation|stranger|token))/i.test(
    rawUrl,
  );
}

function hasHeaderInsensitive(headers, targetLower) {
  if (!headers) return false;
  return Object.keys(headers).some((key) => key.toLowerCase() === targetLower);
}

function deleteHeaderInsensitive(headers, targetLower) {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === targetLower) delete headers[key];
  }
}

function setHeader(headers, name, value) {
  const targetLower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === targetLower && key !== name) {
      delete headers[key];
    }
  }
  headers[name] = value;
}

function clientHintValues() {
  const full = String(process.versions.chrome || '128.0.0.0');
  const major = full.split('.')[0] || '128';
  const platform =
    process.platform === 'darwin'
      ? '"macOS"'
      : process.platform === 'win32'
        ? '"Windows"'
        : '"Linux"';
  return {
    ua: `"Chromium";v="${major}", "Not:A-Brand";v="8", "Google Chrome";v="${major}"`,
    fullVersionList: `"Chromium";v="${full}", "Not:A-Brand";v="8.0.0.0", "Google Chrome";v="${full}"`,
    mobile: '?0',
    platform,
  };
}

const profileRefreshTimers = new WeakMap();

function scheduleProfileRefreshAfterUpdate(ses, attempt = 0) {
  const prev = profileRefreshTimers.get(ses);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(
    async () => {
      profileRefreshTimers.delete(ses);
      try {
        const wc = require('./app-context').ctx.view?.webContents;
        if (!wc || wc.isDestroyed() || wc.session !== ses) return;
        if (!profileRoute.isProfilePageUrl(wc.getURL())) return;
        const modalOpen = await wc
          .executeJavaScript(
            'Boolean(document.querySelector(\'[role="dialog"], [aria-modal="true"]\'))',
            false,
          )
          .catch(() => false);
        if (modalOpen) {
          if (attempt < 3) scheduleProfileRefreshAfterUpdate(ses, attempt + 1);
          return;
        }
        logger.info('profile', 'reloading profile after update');
        await ses
          .clearStorageData({ origin: 'https://www.tiktok.com', storages: ['cachestorage'] })
          .catch(() => {});
        if (!wc.isDestroyed()) wc.reloadIgnoringCache();
      } catch {
        /* окно закрывается */
      }
    },
    attempt === 0 ? 950 : 800,
  );
  if (typeof timer.unref === 'function') timer.unref();
  profileRefreshTimers.set(ses, timer);
}

function isFreshProfileRequest(details) {
  const url = details?.url || '';
  if (!isTikTokUrl(url)) return false;
  if (profileRoute.isProfileDetailApiUrl(url)) return true;
  return details.resourceType === 'mainFrame' && profileRoute.isProfilePageUrl(url);
}

function isPassportAuthMutationUrl(rawUrl) {
  if (!isTikTokUrl(rawUrl)) return false;
  try {
    const pathname = new URL(rawUrl).pathname;
    return /^\/passport\/web\/(?:user\/login|sms\/login|email\/(?:code_login|login|register_verify_login)|auth\/(?:login_only|bind_login)|mobile\/(?:sms_login|register)|username\/register|session_delegation\/login|auth_broadcast|check_qrconnect|account\/info)(?:\/|$)/i.test(
      pathname,
    );
  } catch {
    return false;
  }
}

function installSessionHeaders(ses) {
  const hints = clientHintValues();
  // Локальные адреса нужны только тестам и dev-плагинам: для них переводим маркер Referer.
  const filter = { urls: ['https://*/*', 'http://127.0.0.1/*', 'http://localhost/*'] };
  ses.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
    const url = details.url || '';
    if (details.requestHeaders && applyRefererMarker(details.requestHeaders)) {
      logger.throttled('plugin-referer', 5000, 'DEBUG', 'session', 'plugin referer applied', {
        url: logger.sanitizeUrl(url),
      });
    }
    const parsedUrl = parseUrl(url);
    const urlOrParsed = parsedUrl || url;
    const isTikTok = isTikTokUrl(urlOrParsed);
    const isOAuth = !isTikTok && isOAuthPopupUrl(urlOrParsed);
    const isInfra = !isTikTok && !isOAuth && isTikTokInfraUrl(urlOrParsed);
    if (isTikTok) {
      region.applyRequestHeaders(details);
    }
    if ((isTikTok || isOAuth || isInfra) && details.requestHeaders) {
      setHeader(details.requestHeaders, 'Sec-CH-UA', hints.ua);
      setHeader(details.requestHeaders, 'Sec-CH-UA-Mobile', hints.mobile);
      setHeader(details.requestHeaders, 'Sec-CH-UA-Platform', hints.platform);
      if (hasHeaderInsensitive(details.requestHeaders, 'sec-ch-ua-full-version-list')) {
        setHeader(details.requestHeaders, 'Sec-CH-UA-Full-Version-List', hints.fullVersionList);
      }
      if (
        isFreshProfileRequest(details) &&
        details.method !== 'OPTIONS' &&
        !hasHeaderInsensitive(details.requestHeaders, 'x-tt-passport-force-refresh-cookie')
      ) {
        setHeader(details.requestHeaders, 'Cache-Control', 'no-cache');
        setHeader(details.requestHeaders, 'Pragma', 'no-cache');
      }
    }
    webCache.noteRequest(details);
    callback({ requestHeaders: details.requestHeaders });
  });

  ses.webRequest.onHeadersReceived(filter, (details, callback) => {
    const code = Number(details.statusCode) || 0;
    let headersModified = false;
    if (
      details.responseHeaders &&
      (bypassEngine.isActive() || require('./app-context').ctx.dpi?.active) &&
      (isTikTokUrl(details.url) || isTikTokInfraUrl(details.url))
    ) {
      if (hasHeaderInsensitive(details.responseHeaders, 'alt-svc')) {
        deleteHeaderInsensitive(details.responseHeaders, 'alt-svc');
        headersModified = true;
      }
    }
    if (
      details.responseHeaders &&
      details.method !== 'OPTIONS' &&
      !(code >= 300 && code < 400) &&
      isFreshProfileRequest(details)
    ) {
      deleteHeaderInsensitive(details.responseHeaders, 'expires');
      setHeader(details.responseHeaders, 'Cache-Control', ['no-store, no-cache, must-revalidate']);
      setHeader(details.responseHeaders, 'Pragma', ['no-cache']);
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    if (webCache.applyResponseHeaders(details) || headersModified) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    callback({});
  });
}

function headerValuesCount(headers, targetLower) {
  if (!headers) return 0;
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() !== targetLower) continue;
    return Array.isArray(val) ? val.length : val ? 1 : 0;
  }
  return 0;
}

function diagPathKey(rawUrl) {
  const parsed = parseUrl(rawUrl);
  if (parsed) return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  return logger.sanitizeUrl(rawUrl);
}

function installNetworkDiagnostics(ses) {
  const filter = { urls: ['https://*/*', 'http://*/*', 'wss://*/*', 'ws://*/*'] };

  ses.webRequest.onBeforeRedirect(filter, (details) => {
    const isFrame = details.resourceType === 'mainFrame' || details.resourceType === 'subFrame';
    if (
      !isFrame &&
      !isDiagnosticEndpoint(details.url) &&
      !isDiagnosticEndpoint(details.redirectURL)
    ) {
      return;
    }
    const fromKey = diagPathKey(details.url);
    const toKey = diagPathKey(details.redirectURL);
    if (!isFrame && `${fromKey}/` === toKey) return;
    logger.throttled(
      `net-redir:${details.resourceType}:${fromKey}`,
      30_000,
      'INFO',
      'net:redirect',
      `${details.statusCode} ${details.resourceType}`,
      {
        from: fromKey,
        to: toKey,
      },
    );
  });

  ses.webRequest.onCompleted(filter, (details) => {
    webCache.noteCompleted(details);
    pageNetwork.recordCompleted(ses, details);
    const code = Number(details.statusCode) || 0;
    const setCookieCount = headerValuesCount(details.responseHeaders, 'set-cookie');
    if (code >= 200 && code < 300 && setCookieCount > 0 && isPassportAuthMutationUrl(details.url)) {
      ses.cookies?.flushStore?.().catch(() => {});
      ses.cookies
        ?.get?.({ domain: 'tiktok.com' })
        .then((cookies) => {
          const names = new Set((cookies || []).map((c) => c.name));
          logger.throttled(
            'auth-cookies-after-passport',
            500,
            'INFO',
            'auth:cookies',
            `after:${logger.sanitizeUrl(details.url)}`,
            {
              count: cookies.length,
              sessionid: names.has('sessionid') || names.has('sessionid_ss'),
              sid_tt: names.has('sid_tt'),
              uid_tt: names.has('uid_tt'),
              passport_csrf: names.has('passport_csrf_token'),
              ttwid: names.has('ttwid'),
              store_country: names.has('store-country-code'),
              store_country_sign: names.has('store-country-sign'),
            },
          );
        })
        .catch(() => {});
    }
    if (
      details.method === 'POST' &&
      code >= 200 &&
      code < 300 &&
      profileRoute.isProfileUpdateApiUrl(details.url)
    ) {
      logger.info('profile', 'profile update request completed', {
        url: logger.sanitizeUrl(details.url),
        status: code,
      });
      scheduleProfileRefreshAfterUpdate(ses);
    }
    const isFrame = details.resourceType === 'mainFrame' || details.resourceType === 'subFrame';
    const isDiag = isDiagnosticEndpoint(details.url);
    if (code >= 400 && (isFrame || isDiag)) {
      logger.warn('net:http', `HTTP ${code} ${details.method} ${details.resourceType}`, {
        url: logger.sanitizeUrl(details.url),
        fromCache: details.fromCache,
      });
    } else if (code >= 400 && isTikTokInfraUrl(details.url)) {
      logger.throttled(
        `net-http-infra:${code}:${details.resourceType}:${logger.sanitizeUrl(details.url)}`,
        3000,
        'WARN',
        'net:http',
        `HTTP ${code} ${details.method} ${details.resourceType}`,
        { url: logger.sanitizeUrl(details.url), fromCache: details.fromCache },
      );
    } else if (isFrame && isAuthHost(details.url)) {
      logger.info('net:auth', `HTTP ${code} ${details.method} ${details.resourceType}`, {
        url: logger.sanitizeUrl(details.url),
      });
    } else if (isDiag) {
      const pathKey = diagPathKey(details.url);
      logger.throttled(
        `net-diag:${details.method}:${details.resourceType}:${pathKey}`,
        60_000,
        'DEBUG',
        'net:diag',
        `HTTP ${code} ${details.method} ${details.resourceType}`,
        {
          url: pathKey,
          setCookies: headerValuesCount(details.responseHeaders, 'set-cookie'),
          hasCors: headerValuesCount(details.responseHeaders, 'access-control-allow-origin') > 0,
          fromCache: details.fromCache,
        },
      );
    }
  });

  ses.webRequest.onErrorOccurred(filter, (details) => {
    webCache.finishRequest(details.id);
    if (details.error === 'net::ERR_ABORTED') return;
    if (bypassEngine.isActive() && (isTikTokUrl(details.url) || isTikTokInfraUrl(details.url))) {
      bypassEngine.reportNetworkStall(details.error);
    }
    const isFrame = details.resourceType === 'mainFrame' || details.resourceType === 'subFrame';
    const isDiag = isDiagnosticEndpoint(details.url);
    if (isFrame || isDiag) {
      logger.warn('net:err', `${details.error} ${details.method} ${details.resourceType}`, {
        url: logger.sanitizeUrl(details.url),
      });
      return;
    }
    if (isTikTokInfraUrl(details.url)) {
      logger.throttled(
        `net-err:${details.error}:${details.resourceType}:${logger.sanitizeUrl(details.url)}`,
        5000,
        'WARN',
        'net:err',
        `${details.error} ${details.resourceType}`,
        { url: logger.sanitizeUrl(details.url) },
      );
    }
  });
}

function prepareSession(partition) {
  const part = partition || require('./profiles').activePartition() || PARTITION;
  const ses = session.fromPartition(part);

  // Окно могут пересоздать или переключить профиль обратно — обработчики ставим
  // один раз, а текущий прокси применяем при каждом использовании сессии.
  if (!preparedSessions.has(ses)) {
    preparedSessions.add(ses);
    logger.info('session', 'prepareSession', { partition: part });

    // Язык сайта, Accept-Language для TikTok и согласованные Client Hints.
    region.installSessionHooks(ses);
    installSessionHeaders(ses);
    installNetworkDiagnostics(ses);
    pageNetwork.attachSession(ses);
    webCache.attachSession(ses);

    // Chromium сам добавляет веса (;q=0.9, …) к списку языков; если передать
    // уже взвешенную строку, получается битый заголовок «ru;q=0.9;q=0.9».
    ses.setUserAgent(CHROME_UA, 'ru-RU,ru,en-US,en');
    applySpellChecker(ses);

    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      const origin = details?.requestingUrl || details?.securityOrigin || wc?.getURL() || '';
      if (!ALLOWED_PERMISSIONS.has(permission)) {
        logger.info('perm', 'request denied (not allowed)', {
          permission,
          origin: logger.sanitizeUrl(origin),
        });
        return callback(false);
      }
      if (permission === 'media') {
        if (!isTrustedOrigin(origin)) {
          logger.info('perm', 'request denied (untrusted)', {
            permission,
            origin: logger.sanitizeUrl(origin),
          });
          return callback(false);
        }
        const saved = storedMediaPermission();
        if (saved) {
          const allowed = saved === 'allow';
          logger.info('perm', allowed ? 'request granted (saved)' : 'request denied (saved)', {
            permission,
            origin: logger.sanitizeUrl(origin),
          });
          return callback(allowed);
        }
        askMediaPermission(origin).then((allowed) => callback(allowed));
        return;
      }
      const allowed = permissionAllowed(permission, origin);
      logger.info('perm', allowed ? 'request granted' : 'request denied (untrusted)', {
        permission,
        origin: logger.sanitizeUrl(origin),
      });
      callback(allowed);
    });

    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      const origin = details?.securityOrigin || requestingOrigin || wc?.getURL() || '';
      if (permission === 'media') {
        if (!isTrustedOrigin(origin)) return false;
        return storedMediaPermission() === 'allow';
      }
      const allowed = permissionAllowed(permission, origin);
      if (!allowed && (isTikTokUrl(origin) || isTikTokInfraUrl(origin))) {
        logger.throttled(
          `perm-check:${permission}`,
          300_000,
          'DEBUG',
          'perm',
          'permissionCheck denied',
          { permission, origin: logger.sanitizeUrl(origin) },
        );
      }
      return allowed;
    });

    // Загрузки: системный диалог сохранения + очередь и прогресс в панели.
    ses.on('will-download', (_event, item, webContents) => downloads.handle(item, webContents));
  }

  region.applyProxy(ses);
  return ses;
}

module.exports = {
  prepareSession,
  applySpellChecker,
  storedMediaPermission,
  resetMediaPermission,
  ALLOWED_PERMISSIONS,
  isTikTokInfraUrl,
  permissionAllowed,
};
