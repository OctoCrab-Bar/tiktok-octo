'use strict';

const { app, ipcMain, session, safeStorage } = require('electron');
const { ctx, pushState, toast } = require('./app-context');
const { readState, writeState } = require('./store');
const { HOME_URL, PARTITION, isTikTokAuthUrl } = require('./shared');
const {
  POPULAR_REGION_IDS,
  REGION_CONTINENTS,
  findPreset,
  regionLabel,
  listRegions,
} = require('./region-catalog');
const { SITE_LANGUAGES, findSiteLanguage, findAppLanguage } = require('./language-catalog');
const { showMessageBox } = require('./dialogs');
const { t } = require('./i18n');
const cosmetics = require('./cosmetics');
const { lookupExternalIp } = require('./ip-lookup');
const proxyDiscovery = require('./proxy-discovery');
const dpiBypass = require('./dpi-bypass');
const { stripProxyCredentials } = require('./proxy-url');
const logger = require('./logger');

/**
 * Подмена региона.
 *
 * Что реально меняется на стороне приложения:
 *   • Accept-Language для запросов к tiktok.com;
 *   • язык navigator, часовой пояс Intl/Date и координаты геолокации
 *     (через region-preload.js);
 *   • прокси для всей сессии, если пользователь его указал.
 *
 * IP-адрес меняет только прокси или системный VPN: без них сайт видит
 * настоящий адрес, а пресет влияет лишь на браузерные сигналы. Приложение
 * не поставляет прокси и не притворяется, что делает это за пользователя.
 */

const PROXY_SCHEMES = new Set(['http:', 'https:', 'socks4:', 'socks5:']);

let onChange = null;
let checkToken = 0;
/** Прокси текущей сессии: первую загрузку ждём до её применения. */
let proxyReady = Promise.resolve();

function activePreset() {
  return findPreset(ctx.region.preset);
}

function sync() {
  const state = readState();
  const saved = state.region;
  const preset = findPreset(saved?.preset);
  const proxy = decryptProxy(saved?.proxy, saved?.proxySecret);
  ctx.region = {
    preset: preset.id,
    proxy,
  };
  // Старое состояние хранило адрес с паролем открытым текстом. Если система
  // умеет шифровать — переводим на «адрес + секрет» без участия пользователя.
  if (!saved?.proxySecret && proxy && stripProxyCredentials(proxy) !== proxy && canEncryptProxy()) {
    persistProxy(proxy);
  }
  ctx.siteLanguage = findSiteLanguage(state.siteLanguage)?.id || 'auto';
  ctx.regionCheck = { state: 'idle', text: 'Проверить' };
}

function activeSiteLanguage() {
  return findSiteLanguage(ctx.siteLanguage);
}

function appLocale() {
  return findAppLanguage(ctx.language).locale;
}

function localizedLabel(preset) {
  return regionLabel(preset, appLocale());
}

function listForUi() {
  return listRegions(appLocale());
}

async function removeTikTokCookies(ses, name, { keepHttpOnly = false, hostOnlyOnly = false } = {}) {
  if (!ses || !name) return false;
  let cookies = [];
  try {
    cookies = await ses.cookies.get({ name });
  } catch {
    return false;
  }
  const toRemove = cookies.filter((cookie) => {
    if (keepHttpOnly && cookie.httpOnly) return false;
    const rawDomain = String(cookie.domain || '');
    if (hostOnlyOnly && rawDomain.startsWith('.')) return false;
    return true;
  });
  if (toRemove.length === 0) return false;

  const preserved = cookies.filter((cookie) => !toRemove.includes(cookie));
  let removed = false;
  for (const cookie of toRemove) {
    const rawDomain = String(cookie.domain || '');
    const host = (rawDomain || 'www.tiktok.com').replace(/^\./, '');
    try {
      await ses.cookies.remove(`https://${host}${cookie.path || '/'}`, cookie.name);
      removed = true;
    } catch {
      /* cookie уже удалена */
    }
  }
  // Electron cookies.remove(url, name) удаляет все cookie с тем же именем, подходящие
  // под url (включая доменную .tiktok.com), поэтому восстанавливаем сохранённые.
  if (removed && preserved.length > 0) {
    const remaining = await ses.cookies.get({ name }).catch(() => []);
    for (const cookie of preserved) {
      const stillThere = remaining.some(
        (item) =>
          item.name === cookie.name &&
          item.domain === cookie.domain &&
          (item.path || '/') === (cookie.path || '/'),
      );
      if (stillThere) continue;
      const rawDomain = String(cookie.domain || '');
      const host = (rawDomain || 'www.tiktok.com').replace(/^\./, '');
      await ses.cookies
        .set({
          url: `https://${host}${cookie.path || '/'}`,
          name: cookie.name,
          value: cookie.value,
          path: cookie.path || '/',
          secure: Boolean(cookie.secure),
          httpOnly: Boolean(cookie.httpOnly),
          ...(rawDomain.startsWith('.') ? { domain: rawDomain } : {}),
          ...(cookie.sameSite ? { sameSite: cookie.sameSite } : {}),
          ...(typeof cookie.expirationDate === 'number'
            ? { expirationDate: cookie.expirationDate }
            : {}),
        })
        .catch(() => {});
    }
  }
  return removed;
}

async function setTikTokCookie(ses, name, value) {
  if (!ses || !name) return;
  const expirationDate = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60;
  const common = {
    name,
    value,
    path: '/',
    secure: true,
    expirationDate,
  };

  // Дублируем host-only и доменную cookie: часть сборок TikTok читает только
  // конкретный хост, а часть — общую cookie домена.
  for (const cookie of [
    { ...common, url: 'https://www.tiktok.com/' },
    { ...common, url: 'https://tiktok.com/' },
    { ...common, url: 'https://www.tiktok.com/', domain: '.tiktok.com' },
  ]) {
    try {
      await ses.cookies.set(cookie);
    } catch (err) {
      if (process.env.OCTO_DEBUG) console.warn(`[octo] ${name} cookie failed:`, err.message);
    }
  }
}

/** Cookie default_lang — документированный способ сказать TikTok о языке. */
async function applySiteLanguageCookie(ses, { clear = false } = {}) {
  if (!ses) return false;
  const site = activeSiteLanguage();

  if (!site) {
    return clear ? removeTikTokCookies(ses, 'default_lang') : false;
  }

  await setTikTokCookie(ses, 'default_lang', site.tiktok);
  return false;
}

/**
 * Cookie store-country-code подсказывает TikTok выбранный регион ещё до
 * выполнения JS на странице. При siteLanguage === 'auto' очищаем старую
 * default_lang, чтобы рекомендации опирались на Accept-Language региона.
 */
async function applyRegionCookies(ses, { clear = false } = {}) {
  if (!ses) return;
  const preset = activePreset();
  if (preset.id === 'off') {
    if (clear) await removeTikTokCookies(ses, 'store-country-code', { keepHttpOnly: true });
    return;
  }

  // Host-only cookies мешают доменной HttpOnly cookie паспорта TikTok
  // перезаписать store-country-code на входе, поэтому держим только доменную.
  await removeTikTokCookies(ses, 'store-country-code', { keepHttpOnly: true, hostOnlyOnly: true });
  const existing = await ses.cookies.get({ name: 'store-country-code' }).catch(() => []);
  if (!existing.some((cookie) => cookie.httpOnly)) {
    const expirationDate = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60;
    try {
      await ses.cookies.set({
        url: 'https://www.tiktok.com/',
        domain: '.tiktok.com',
        name: 'store-country-code',
        value: preset.id,
        path: '/',
        secure: true,
        expirationDate,
      });
    } catch (err) {
      if (process.env.OCTO_DEBUG) {
        console.warn('[octo] store-country-code cookie failed:', err.message);
      }
    }
  }
  if (ctx.siteLanguage === 'auto') {
    await removeTikTokCookies(ses, 'default_lang');
  }
}

function appSession() {
  return (
    ctx.view?.webContents.session ||
    session.fromPartition(require('./profiles').activePartition() || PARTITION)
  );
}

/** Код страны → название на языке интерфейса (US → США / USA). */
function countryName(code) {
  if (!code) return '';
  const value = String(code).trim();
  if (value.length > 3) return value;
  try {
    const locale = findAppLanguage(ctx.language).locale;
    return new Intl.DisplayNames([locale], { type: 'region' }).of(value.toUpperCase()) || value;
  } catch {
    return value;
  }
}

/** Внешний IP через текущий прокси — для проверки, что страна действительно та. */
async function checkIp() {
  const ses = appSession();
  if (!ses) return;

  const token = ++checkToken;
  ctx.regionCheck = { state: 'loading', text: 'Проверяю…' };
  pushState();

  const info = await lookupExternalIp(ses);
  if (token !== checkToken) return;

  if (info) {
    const text = [info.ip, countryName(info.country), info.city].filter(Boolean).join(' · ');
    logger.info('region', 'checkIp ok', { country: info.country || '', city: info.city || '' });
    ctx.regionCheck = { state: 'done', text };
    pushState();
    toast(`Внешний IP: ${text}`);
    return;
  }

  logger.warn('region', 'checkIp failed');
  ctx.regionCheck = { state: 'error', text: t('Не удалось проверить') };
  pushState();
  toast('Не удалось узнать внешний IP — проверьте прокси и сеть');
}

let pingToken = 0;

/** Проверка доступности и задержки до TikTok через активную сессию (прокси/DPI). */
async function testConnection() {
  const ses = appSession();
  if (!ses) return;

  const token = ++pingToken;
  ctx.proxyTest = { state: 'loading', ms: 0, text: 'Проверяю…' };
  pushState();

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await ses.fetch(HOME_URL, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
    });
    if (token !== pingToken) return;
    const ms = Math.max(1, Date.now() - started);
    const via = ctx.dpi?.active ? 'DPI' : ctx.region.proxy ? 'Прокси' : 'Прямо';
    const text = `${via} · ${ms} мс (HTTP ${response.status})`;
    logger.info('region', 'testConnection ok', { via, ms, status: response.status });
    ctx.proxyTest = { state: 'done', ms, text };
    pushState();
    toast(`Соединение: ${text}`);
  } catch (err) {
    if (token !== pingToken) return;
    const text = err?.name === 'AbortError' ? 'Таймаут (>8 с)' : 'Нет ответа от TikTok';
    logger.warn('region', 'testConnection failed', { err: err?.message || text });
    ctx.proxyTest = { state: 'error', ms: 0, text };
    pushState();
    toast(`Проверка связи: ${text}`);
  } finally {
    clearTimeout(timer);
  }
}

let scanToken = 0;

/**
 * Поиск запущенного локального прокси для мастера первого запуска.
 * Результат кладём в состояние: интерфейс покажет список и сам подставит
 * выбранный адрес в поле.
 */
async function discoverProxies() {
  const token = ++scanToken;
  ctx.proxyScan = { state: 'loading', items: [] };
  pushState();

  let items = [];
  try {
    // В тестах сеть не трогаем: проверяем только открытые порты.
    items = await proxyDiscovery.discover({ verify: process.env.OCTO_E2E !== '1' });
  } catch (err) {
    if (process.env.OCTO_DEBUG) console.warn('[octo] proxy discovery failed:', err.message);
  }

  if (token !== scanToken) return [];
  ctx.proxyScan = { state: 'done', items };
  pushState();
  return items;
}

/**
 * Сброс cookies и хранилищ TikTok, чтобы сайт заново определил регион по
 * текущему IP. Вход придётся повторить — поэтому сначала спрашиваем.
 */
async function resetSiteData() {
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return;

  const options = {
    type: 'warning',
    destructive: true,
    buttons: ['Отмена', 'Сбросить'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: 'Сбросить данные TikTok',
    message: 'Удалить cookies, кэш и вход в TikTok?',
    detail: 'Придётся войти заново. Это помогает TikTok заново определить регион по текущему IP.',
  };
  const { response } = ctx.win
    ? await showMessageBox(ctx.win, options)
    : await showMessageBox(options);
  if (response !== 1) return;

  const ses = wc.session;
  ctx.regionCheck = { state: 'idle', text: 'Проверить' };
  pushState();

  try {
    await ses.clearData({
      dataTypes: [
        'cache',
        'cookies',
        'indexedDB',
        'localStorage',
        'serviceWorkers',
        'webSQL',
        'fileSystems',
      ],
      origins: ['https://www.tiktok.com', 'https://tiktok.com'],
    });
    await ses.clearHostResolverCache();
    require('./profile-route').clearKnownProfilePath(
      require('./profiles').activePartition() || PARTITION,
    );
    require('./session').resetMediaPermission();
    // Сброс стёр cookie темы, языка и региона — вернём их до перезагрузки страницы.
    await cosmetics.prepareTheme(ses);
    await applySiteLanguageCookie(ses);
    await applyRegionCookies(ses);
    wc.loadURL(HOME_URL);
    logger.info('region', 'site data cleared');
    toast('Данные TikTok сброшены — войдите заново');
  } catch (err) {
    logger.error('region', 'clear site data failed', err?.message);
    if (process.env.OCTO_DEBUG) console.warn('[octo] clear data failed:', err.message);
    toast('Не удалось сбросить данные сайта');
  }
}

function persist(patch) {
  const saved = readState().region;
  writeState({
    region: { ...(saved && typeof saved === 'object' ? saved : {}), ...patch },
  });
}

/** Есть ли настоящий системный keyring: basic_text на Linux — не защита. */
function canEncryptProxy() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Секрет — base64 от зашифрованного полного адреса (с логином и паролем). */
function encryptProxy(full) {
  if (!canEncryptProxy()) return '';
  try {
    return safeStorage.encryptString(full).toString('base64');
  } catch {
    return '';
  }
}

function decryptProxy(proxy, secret) {
  const address = typeof proxy === 'string' ? proxy.trim() : '';
  if (!secret) return address;
  try {
    return safeStorage.decryptString(Buffer.from(secret, 'base64')) || address;
  } catch {
    return address;
  }
}

/**
 * Сохранить прокси: адрес без учётных данных плюс зашифрованный секрет.
 * Без keyring оставляем полный адрес как раньше — прокси должен работать
 * после перезапуска, а файл и так закрыт 0600.
 */
function persistProxy(full) {
  const text = String(full || '').trim();
  const clean = stripProxyCredentials(text);
  const saved = readState().region;
  const next = { ...(saved && typeof saved === 'object' ? saved : {}), proxy: text };
  delete next.proxySecret;

  if (clean !== text) {
    const secret = encryptProxy(text);
    if (secret) {
      next.proxy = clean;
      next.proxySecret = secret;
    }
  }

  writeState({ region: next });
}

/**
 * Логин и пароль из адреса прокси. Проценты, введённые как есть (частый
 * символ в паролях), не должны ронять разбор: `decodeURIComponent` бросает
 * URIError на «%», за которым не идёт hex-пара. Такой адрес оставляем как
 * написан, а корректные `%40`/`%25` раскодируем.
 */
function decodeCredential(value) {
  const text = String(value || '');
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * Разбирает адрес прокси. Без схемы считаем, что это SOCKS5:
 * локальные VPN-клиенты чаще всего отдают именно его.
 */
function parseProxy(raw) {
  const text = String(raw || '').trim();
  if (!text) return { ok: true, rules: '', auth: null };

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `socks5://${text}`;

  let url;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, rules: '', auth: null };
  }

  const defaultPort = url.protocol === 'http:' || url.protocol === 'https:';
  if (!PROXY_SCHEMES.has(url.protocol) || !url.hostname || (!url.port && !defaultPort)) {
    return { ok: false, rules: '', auth: null };
  }

  const auth =
    url.username || url.password
      ? {
          username: decodeCredential(url.username),
          password: decodeCredential(url.password),
        }
      : null;

  return {
    ok: true,
    rules: `${url.protocol}//${url.host}`,
    hostname: url.hostname,
    port: Number(url.port) || (url.protocol === 'https:' ? 443 : 80),
    auth,
  };
}

function proxyConfig(raw) {
  // Обход DPI важнее сохранённого адреса: включённый режим означает, что
  // пользователь отказался от прокси в его пользу.
  const dpiRules = ctx.dpi.enabled && ctx.dpi.active ? dpiBypass.activeRules() : '';
  if (dpiRules) return { proxyRules: dpiRules, proxyBypassRules: '<local>' };

  const parsed = parseProxy(raw);
  if (!parsed.ok || !parsed.rules) return { mode: 'system' };
  return { proxyRules: parsed.rules, proxyBypassRules: '<local>' };
}

/** Подпись для меню — без логина и пароля, которые могут быть в адресе. */
function proxyLabel() {
  if (ctx.dpi.enabled) return 'Обход DPI включён';
  const parsed = parseProxy(ctx.region.proxy);
  if (!parsed.rules) return 'Прокси не задан';
  return `Прокси: ${parsed.rules}`;
}

function reloadView(ignoreCache = false) {
  const wc = ctx.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  if (ignoreCache) wc.reloadIgnoringCache();
  else wc.reload();
}

function applyProxy(ses) {
  if (!ses) return Promise.resolve();
  const cfg = proxyConfig(ctx.region.proxy);
  logger.info('region', 'applyProxy', {
    mode: cfg.mode || (ctx.dpi?.active ? 'dpi' : 'proxy'),
    proxy: logger.describeProxy(ctx.region.proxy),
  });
  const task = ses.setProxy(cfg).catch((err) => {
    logger.error('region', 'setProxy failed', err?.message);
    if (process.env.OCTO_DEBUG) console.warn('[octo] proxy failed:', err.message);
  });
  proxyReady = task;
  return task;
}

/** Применить текущий способ смены IP и перезагрузить ленту. */
function refreshProxy(ignoreCache = false) {
  const ses = appSession();
  if (!ses) return;
  // Перезагрузку ждём до применения прокси: иначе первый запрос страницы
  // уйдёт напрямую, а новый адрес заработает только со второго раза.
  applyProxy(ses).finally(() => {
    try {
      ses.closeAllConnections();
    } catch {
      /* старые соединения закроются сами */
    }
    reloadView(ignoreCache);
  });
}

/** После импорта настроек: применить сохранённый адрес без перезапуска. */
function applySavedProxy(ignoreCache = false) {
  if (ctx.region.proxy && ctx.dpi.enabled) {
    dpiBypass.stop();
    ctx.dpi = { enabled: false, active: false, port: 0 };
    writeState({ dpiBypass: false });
  }
  refreshProxy(ignoreCache);
}

function applyRequestHeaders(details) {
  const preset = activePreset();
  const site = activeSiteLanguage();
  // На экранах входа и паспорта TikTok не подменяем Accept-Language регионом,
  // чтобы не конфликтовать с определением региона паспорта.
  const isAuth = Boolean(details?.url && isTikTokAuthUrl(details.url));
  // Когда выбран регион, его Accept-Language приоритетнее языка интерфейса сайта:
  // сам интерфейс TikTok удерживается cookie default_lang, а заголовок помогает
  // рекомендациям и выдаче подстраиваться под выбранную страну.
  const acceptLanguage =
    !isAuth && preset.id !== 'off' ? preset.acceptLanguage : site?.acceptLanguage || '';
  if (!acceptLanguage || !details?.requestHeaders) return;
  for (const key of Object.keys(details.requestHeaders)) {
    if (key.toLowerCase() === 'accept-language') delete details.requestHeaders[key];
  }
  details.requestHeaders['Accept-Language'] = acceptLanguage;
}

/**
 * Разовая подготовка сессии для региона и языка сайта.
 * Прокси применяется отдельно перед каждым созданием/переключением view,
 * чтобы смена адреса в другом профиле подхватывалась и уже открытой сессией.
 */
function installSessionHooks(ses) {
  applySiteLanguageCookie(ses, { clear: true }).catch(() => {});
  applyRegionCookies(ses, { clear: true }).catch(() => {});
}

function setPreset(id) {
  const preset = findPreset(id);
  if (preset.id === ctx.region.preset) return preset.id;

  logger.info('region', 'preset changed', { from: ctx.region.preset, to: preset.id });
  ctx.region.preset = preset.id;
  persist({ preset: preset.id });

  const ses = appSession();
  Promise.resolve()
    .then(() => applyRegionCookies(ses, { clear: preset.id === 'off' }))
    .then(() =>
      ses?.clearStorageData?.({
        origin: 'https://www.tiktok.com',
        storages: ['cachestorage'],
      }),
    )
    .catch(() => {})
    .finally(() => reloadView(true));

  toast(preset.id === 'off' ? 'Подмена региона выключена' : `Регион: ${localizedLabel(preset)}`);
  pushState();
  onChange?.();
  return preset.id;
}

/**
 * Язык сайта TikTok. Cookie и Accept-Language применяются сразу, страницу
 * перезагружаем: SPA не перечитывает язык без новой загрузки.
 */
function setSiteLanguage(id) {
  const site = findSiteLanguage(id);
  const next = site ? site.id : 'auto';
  if (next === ctx.siteLanguage) return next;

  logger.info('region', 'siteLanguage changed', { from: ctx.siteLanguage, to: next });
  ctx.siteLanguage = next;
  writeState({ siteLanguage: next });

  const ses = appSession();
  applySiteLanguageCookie(ses, { clear: next === 'auto' })
    .catch(() => {})
    .finally(() => reloadView(true));

  toast(next === 'auto' ? 'Язык сайта сброшен' : `Язык TikTok: ${site.label}`);
  pushState();
  onChange?.();
  return next;
}

function siteLanguageMenuItems() {
  return [
    {
      label: 'Авто (как у сайта)',
      type: 'radio',
      checked: ctx.siteLanguage === 'auto',
      click: () => setSiteLanguage('auto'),
    },
    { type: 'separator' },
    ...SITE_LANGUAGES.map((language) => ({
      label: language.label,
      native: true,
      type: 'radio',
      checked: ctx.siteLanguage === language.id,
      click: () => setSiteLanguage(language.id),
    })),
  ];
}

function setProxy(raw) {
  const text = String(raw || '').trim();
  if (!parseProxy(text).ok) {
    logger.warn('region', 'invalid proxy rejected');
    toast('Прокси: нужен адрес вида socks5://host:port');
    pushState();
    return false;
  }
  logger.info('region', 'setProxy', logger.describeProxy(text));

  // Свой прокси и обход DPI — взаимоисключающие способы: адрес важнее.
  if (text && ctx.dpi.enabled) {
    dpiBypass.stop();
    ctx.dpi = { enabled: false, active: false, port: 0 };
    writeState({ dpiBypass: false });
  }

  ctx.region.proxy = text;
  persistProxy(text);
  checkToken += 1;
  ctx.regionCheck = { state: 'idle', text: 'Проверить' };

  refreshProxy();
  toast(text ? 'Прокси применён — проверьте внешний IP' : 'Прокси отключён');
  pushState();
  onChange?.();
  return true;
}

let dpiTask = Promise.resolve();

/**
 * Обход DPI фрагментацией TLS. Сервер слушает 127.0.0.1, наружу не открыт;
 * прокси и VPN не используются. Успех не гарантирован: если сайт блокируют
 * по IP, фрагментация не поможет.
 */
async function applyDpi(enabled) {
  const next = Boolean(enabled);
  if (next === ctx.dpi.enabled) return next;

  if (next) {
    let targetPort = 0;
    try {
      targetPort = await dpiBypass.start();
      logger.info('region', 'dpi bypass started', { port: targetPort });
    } catch (err) {
      ctx.dpi = { enabled: false, active: false, port: 0 };
      logger.error('region', 'dpi bypass failed', err?.message);
      if (process.env.OCTO_DEBUG) console.warn('[octo] dpi bypass failed:', err.message);
      toast('Не удалось включить обход DPI');
      pushState();
      return false;
    }

    ctx.dpi = { enabled: true, active: true, port: targetPort };
    writeState({ dpiBypass: true });

    // Адрес прокси уступает: одновременно два способа не нужны.
    if (ctx.region.proxy) {
      ctx.region.proxy = '';
      persistProxy('');
    }
  } else {
    logger.info('region', 'dpi bypass stopped');
    dpiBypass.stop();
    ctx.dpi = { enabled: false, active: false, port: 0 };
    writeState({ dpiBypass: false });
  }

  checkToken += 1;
  ctx.regionCheck = { state: 'idle', text: 'Проверить' };
  refreshProxy();
  toast(next ? 'Обход DPI включён' : 'Обход DPI выключен');
  pushState();
  onChange?.();
  return next;
}

/** Переключения подряд выполняются по очереди: старт/стоп не гоняются. */
function setDpiBypass(enabled) {
  dpiTask = dpiTask.then(() => applyDpi(enabled)).catch(() => false);
  return dpiTask;
}

/** Остановить локальный обход DPI при выходе из приложения. */
function stopDpi() {
  dpiBypass.stop();
  ctx.dpi = { enabled: false, active: false, port: 0 };
}

/** Восстановить включённый обход при старте — до первой загрузки страницы. */
async function prepareDpi() {
  if (readState().dpiBypass !== true) return;
  try {
    const targetPort = await dpiBypass.start();
    ctx.dpi = { enabled: true, active: true, port: targetPort };
    logger.info('region', 'dpi bypass restored on startup', { port: targetPort });
  } catch (err) {
    ctx.dpi = { enabled: false, active: false, port: 0 };
    logger.error('region', 'dpi bypass startup restore failed', err?.message);
    if (process.env.OCTO_DEBUG) console.warn('[octo] dpi bypass failed:', err.message);
  }
}

function countryMenuItem(entry) {
  return {
    label: entry.label,
    native: true,
    type: 'radio',
    checked: ctx.region.preset === entry.id,
    click: () => setPreset(entry.id),
  };
}

function menuItems() {
  const items = listForUi();
  const byId = new Map(items.map((item) => [item.id, item]));
  const popular = POPULAR_REGION_IDS.map((id) => byId.get(id)).filter(Boolean);
  const continentSubmenus = REGION_CONTINENTS.map((cont) => ({
    label: cont.label,
    submenu: items.filter((item) => item.continent === cont.id).map(countryMenuItem),
  })).filter((entry) => entry.submenu.length > 0);

  return [
    {
      label: 'Не подменять',
      type: 'radio',
      checked: ctx.region.preset === 'off',
      click: () => setPreset('off'),
    },
    { label: 'Популярные', submenu: popular.map(countryMenuItem) },
    ...continentSubmenus,
    { type: 'separator' },
    {
      label: 'Обход DPI (экспериментально)',
      type: 'checkbox',
      checked: ctx.dpi.enabled,
      click: () => setDpiBypass(!ctx.dpi.enabled),
    },
    { label: proxyLabel(), enabled: false },
    { label: 'Проверить внешний IP', click: () => checkIp() },
    {
      label: 'Сбросить прокси',
      enabled: Boolean(ctx.region.proxy),
      click: () => setProxy(''),
    },
    { label: 'Сбросить данные сайта…', click: () => resetSiteData() },
  ];
}

/** Preload страницы спрашивает конфиг синхронно, до скриптов сайта. */
function installIpc() {
  ipcMain.on('octo:region-config', (event) => {
    const preset = activePreset();
    const site = activeSiteLanguage();
    if (preset.id !== 'off') {
      event.returnValue = {
        locale: preset.locale,
        country: preset.id.toUpperCase(),
        timezone: preset.timezone,
        latitude: preset.latitude,
        longitude: preset.longitude,
      };
      return;
    }
    if (site?.locale) {
      event.returnValue = {
        locale: site.locale,
      };
      return;
    }
    event.returnValue = null;
  });
}

/** Прокси с логином/паролем: Electron спрашивает их через app.on('login'). */
function installLoginHandler() {
  const attempts = new Map();
  app.on('login', (event, _webContents, _details, authInfo, callback) => {
    if (!authInfo.isProxy) return;
    const parsed = parseProxy(ctx.region.proxy);
    if (!parsed.auth) return;
    if (
      authInfo.host &&
      parsed.hostname &&
      authInfo.host.toLowerCase() !== parsed.hostname.toLowerCase()
    ) {
      return;
    }
    if (authInfo.port && parsed.port && Number(authInfo.port) !== parsed.port) return;

    const key = `${parsed.hostname}:${parsed.port}:${parsed.auth.username}`;
    const count = (attempts.get(key) || 0) + 1;
    attempts.set(key, count);
    if (count > 3) {
      logger.warn('region', 'proxy auth attempt limit reached', { count });
      return;
    }
    setTimeout(() => attempts.delete(key), 15_000).unref?.();
    logger.info('region', 'providing proxy credentials', { attempt: count });

    event.preventDefault();
    callback(parsed.auth.username, parsed.auth.password);
  });
}

function setOnChange(callback) {
  onChange = typeof callback === 'function' ? callback : null;
}

module.exports = {
  sync,
  setPreset,
  setSiteLanguage,
  siteLanguageMenuItems,
  setProxy,
  parseProxy,
  setDpiBypass,
  stopDpi,
  prepareDpi,
  applySavedProxy,
  applyProxy,
  reloadView,
  checkIp,
  testConnection,
  discoverProxies,
  resetSiteData,
  applyRequestHeaders,
  installSessionHooks,
  installIpc,
  installLoginHandler,
  applySiteLanguageCookie,
  applyRegionCookies,
  listForUi,
  whenProxyReady: () => proxyReady,
  menuItems,
  setOnChange,
};
