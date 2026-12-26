import { getBadgesConfig } from './badges-store.js';

const HANDLE_RE = /^[a-z0-9._]{2,24}$/i;

/**
 * Извлекает и нормализует TikTok handle из @username, username или ссылки.
 */
export function parseTikTokHandle(raw) {
  const input = String(raw || '').trim();
  if (!input) return null;

  const urlMatch = input.match(/tiktok\.com\/@([a-z0-9._]{2,24})/i);
  const candidate = (urlMatch ? urlMatch[1] : input.replace(/^@+/, '')).trim().toLowerCase();

  if (!HANDLE_RE.test(candidate)) return null;
  return candidate;
}

/**
 * Загружает конфигурацию бейджей из D1-хранилища бота.
 */
export async function fetchClientBadges(_repo, kv) {
  return getBadgesConfig(kv);
}

/**
 * Возвращает список всех бейджей пользователя из badges.json по TikTok handle.
 */
export function resolveClientBadges(badgesConfig, handle) {
  if (!badgesConfig || !handle) return [];
  const norm = handle.toLowerCase();
  const entry = badgesConfig.users?.[norm];
  if (!entry) return [];

  const list = Array.isArray(entry) ? entry : [entry];
  const result = [];
  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i];
    if (!raw) continue;
    const spec = typeof raw === 'string' ? { role: raw } : raw;
    if (typeof spec !== 'object') continue;
    const role = spec.role ? badgesConfig.roles?.[spec.role] : null;
    const title = spec.title || role?.title;
    if (!title) continue;
    result.push({
      index: i,
      role: spec.role || 'custom',
      icon: spec.icon || role?.icon || null,
      image: spec.image || null,
      title,
      description: spec.description || role?.description || '',
      accent: spec.accent || role?.accent || 'primary',
    });
  }
  return result;
}

/**
 * Ищет первый бейдж пользователя в badges.json по TikTok handle.
 */
export function resolveClientBadge(badgesConfig, handle) {
  return resolveClientBadges(badgesConfig, handle)[0] || null;
}

/**
 * Находит иконку и описание бейджа из badges.json по названию роли/бейджа.
 */
export function findBadgeMetaByTitle(badgesConfig, title) {
  if (!badgesConfig || !title) return null;
  const needle = String(title).trim().toLowerCase();

  for (const [, role] of Object.entries(badgesConfig.roles || {})) {
    if (
      String(role.title || '')
        .trim()
        .toLowerCase() === needle
    ) {
      return { icon: role.icon || null, description: role.description || '' };
    }
  }

  for (const [, entry] of Object.entries(badgesConfig.users || {})) {
    if (
      entry &&
      typeof entry === 'object' &&
      String(entry.title || '')
        .trim()
        .toLowerCase() === needle
    ) {
      const role = entry.role ? badgesConfig.roles?.[entry.role] : null;
      return {
        icon: entry.icon || role?.icon || null,
        description: entry.description || role?.description || '',
      };
    }
  }

  return null;
}
