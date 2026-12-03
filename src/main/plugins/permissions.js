'use strict';

/**
 * Каталог разрешений плагинов.
 *
 * Базовые возможности (интерфейс, хранилище, уведомления) даны всем плагинам:
 * они не трогают страницу и не ходят в сеть. Всё остальное перечисляется в
 * манифесте и показывается пользователю перед установкой.
 */

const PERMISSIONS = {
  'page:css': {
    id: 'page:css',
    label: 'Стили страницы',
    risk: 'medium',
    description: 'Может добавлять CSS на страницу TikTok: менять внешний вид ленты и интерфейса.',
  },
  'page:script': {
    id: 'page:script',
    label: 'Скрипты на странице',
    risk: 'high',
    description:
      'Может выполнять JavaScript в изолированном мире страницы TikTok: читать и менять DOM, ' +
      'реагировать на события. Видит всё, что показано на странице, включая сообщения; прямой сети и Node у скрипта нет.',
  },
  network: {
    id: 'network',
    label: 'Сеть',
    risk: 'high',
    description:
      'Может отправлять https-запросы (на хосты из манифеста или любые внешние, если список не задан). ' +
      'Печенья приложения и сессия TikTok не передаются.',
  },
  navigation: {
    id: 'navigation',
    label: 'Навигация TikTok',
    risk: 'medium',
    description:
      'Может открывать страницы tiktok.com внутри приложения: ленту, профили, поиск. ' +
      'Внешние сайты и произвольные URL запрещены.',
  },
  shortcuts: {
    id: 'shortcuts',
    label: 'Горячие клавиши',
    risk: 'medium',
    description:
      'Может назначать сочетания клавиш внутри приложения. Системные и занятые ' +
      'приложением сочетания не перехватываются.',
  },
  links: {
    id: 'links',
    label: 'Внешние ссылки',
    risk: 'low',
    description: 'Может открывать https-ссылки в системном браузере.',
  },
  playback: {
    id: 'playback',
    label: 'Управление плеером',
    risk: 'medium',
    description:
      'Может ставить ролик на паузу, перематывать, менять громкость и скорость ' +
      'воспроизведения. Настройки сохраняются как обычные настройки приложения.',
  },
  feed: {
    id: 'feed',
    label: 'Лента вперёд и назад',
    risk: 'medium',
    description: 'Может перелистывать ленту на следующее или предыдущее видео.',
  },
  downloads: {
    id: 'downloads',
    label: 'Загрузки',
    risk: 'high',
    description:
      'Может запускать загрузку файла по ссылке TikTok или его CDN. ' +
      'Произвольные адреса и загрузка в обход сайта запрещены.',
  },
  overlay: {
    id: 'overlay',
    label: 'Плашка на странице',
    risk: 'low',
    description:
      'Может показывать короткую текстовую плашку поверх страницы. ' +
      'HTML, картинки и чужие элементы не вставляются.',
  },
  i18n: {
    id: 'i18n',
    label: 'Язык интерфейса',
    risk: 'low',
    description: 'Может узнать выбранный язык приложения и его направление.',
  },
  clipboard: {
    id: 'clipboard',
    label: 'Буфер обмена',
    risk: 'low',
    description:
      'Может копировать текст в буфер обмена. Читать буфер и подменять его ' +
      'без вызова плагина нельзя.',
  },
  'os:notify': {
    id: 'os:notify',
    label: 'Системные уведомления',
    risk: 'low',
    description:
      'Может показывать системное уведомление от имени TikTok Octo. ' +
      'Заголовок и текст ограничены, читать чужие уведомления нельзя.',
  },
};

const BASELINE = [
  {
    id: 'ui',
    label: 'Интерфейс',
    risk: 'low',
    description: 'Команды в палитре и строки в панели функций.',
  },
  {
    id: 'storage',
    label: 'Своё хранилище',
    risk: 'low',
    description: 'До 256 КБ данных плагина в профиле приложения.',
  },
  {
    id: 'notify',
    label: 'Уведомления',
    risk: 'low',
    description: 'Короткие всплывающие сообщения в интерфейсе.',
  },
];

const RISK_LABELS = {
  low: 'низкий',
  medium: 'средний',
  high: 'высокий',
};

const RISK_RANK = { low: 0, medium: 1, high: 2 };

const ALL_PERMISSION_IDS = Object.keys(PERMISSIONS);

function isKnownPermission(id) {
  return Object.prototype.hasOwnProperty.call(PERMISSIONS, id);
}

function normalizePermissions(list) {
  if (!Array.isArray(list)) return [];
  const result = [];
  for (const value of list) {
    if (typeof value !== 'string' || !isKnownPermission(value)) continue;
    if (!result.includes(value)) result.push(value);
  }
  return result;
}

function resolvePermissions(manifestPermissions, overrides) {
  const set = new Set(normalizePermissions(manifestPermissions));
  if (overrides && typeof overrides === 'object') {
    for (const [id, value] of Object.entries(overrides)) {
      if (!isKnownPermission(id) || typeof value !== 'boolean') continue;
      if (value) set.add(id);
      else set.delete(id);
    }
  }
  return normalizePermissions([...set]);
}

function describePermissions(list) {
  const normalized = normalizePermissions(list);
  return normalized.map((id) => ({ ...PERMISSIONS[id] }));
}

function describeAllPermissions(activeList, requestedList) {
  const activeSet = new Set(normalizePermissions(activeList));
  const requestedSet = new Set(normalizePermissions(requestedList));
  const ordered = [
    ...ALL_PERMISSION_IDS.filter((id) => requestedSet.has(id)),
    ...ALL_PERMISSION_IDS.filter((id) => !requestedSet.has(id)),
  ];
  return ordered.map((id) => ({
    ...PERMISSIONS[id],
    enabled: activeSet.has(id),
    requested: requestedSet.has(id),
  }));
}

function hasPermissionOverrides(activeList, requestedList) {
  const activeSet = new Set(normalizePermissions(activeList));
  const requestedSet = new Set(normalizePermissions(requestedList));
  if (activeSet.size !== requestedSet.size) return true;
  for (const id of activeSet) {
    if (!requestedSet.has(id)) return true;
  }
  return false;
}

function baselinePermissions() {
  return BASELINE.map((item) => ({ ...item }));
}

function highestRisk(list) {
  let rank = 0;
  for (const id of normalizePermissions(list)) {
    rank = Math.max(rank, RISK_RANK[PERMISSIONS[id].risk] ?? 0);
  }
  return Object.keys(RISK_RANK).find((key) => RISK_RANK[key] === rank) || 'low';
}

function riskLabel(risk) {
  return RISK_LABELS[risk] || RISK_LABELS.low;
}

module.exports = {
  PERMISSIONS,
  ALL_PERMISSION_IDS,
  BASELINE,
  RISK_LABELS,
  isKnownPermission,
  normalizePermissions,
  resolvePermissions,
  describePermissions,
  describeAllPermissions,
  hasPermissionOverrides,
  baselinePermissions,
  highestRisk,
  riskLabel,
};
