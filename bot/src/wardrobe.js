import {
  addEntryToUserWardrobe,
  grantBadgeAndSync,
  moveBadgeToTopAndSync,
  ungrantBadgeAndSync,
} from './badge-admin.js';
import { resolveBadgeEmojiNode } from './emojis.js';
import { saveUser } from './storage.js';
import { fetchClientBadges, resolveClientBadges } from './tiktok.js';
import { richButtonsRow, richTable, richTitle } from './views.js';

export function badgeIdentityKey(spec) {
  if (!spec || typeof spec !== 'object') return '';
  if (spec.image) return `img:${spec.image}`;
  const role = spec.role && spec.role !== 'custom' ? spec.role : '';
  return `r:${role}|i:${spec.icon || ''}|t:${spec.title || ''}`;
}

export async function syncUserWardrobe(kv, user, badgesConfig) {
  const existing = Array.isArray(user.wardrobe) ? [...user.wardrobe] : [];
  if (!user.tiktok?.verified || !user.tiktok?.handle) {
    return { equipped: [], stored: existing };
  }

  const equipped = resolveClientBadges(badgesConfig, user.tiktok.handle);
  const beforeLen = existing.length;
  user.wardrobe = existing;
  for (const b of equipped) {
    addEntryToUserWardrobe(
      user,
      {
        role: b.role === 'custom' ? null : b.role,
        icon: b.icon,
        image: b.image,
        title: b.title,
        description: b.description,
        accent: b.accent,
      },
      b,
    );
  }
  if (user.wardrobe.length !== beforeLen && kv) {
    await saveUser(kv, user);
  }

  const equippedKeys = new Set(equipped.map(badgeIdentityKey));
  const stored = (user.wardrobe || []).filter((w) => !equippedKeys.has(badgeIdentityKey(w)));
  return { equipped, stored };
}

export async function equipWardrobeBadge(env, user, wardrobeUid) {
  if (!user.tiktok?.verified || !user.tiktok?.handle) {
    return { ok: false, reason: 'Сначала подтвердите свой TikTok профиль.' };
  }
  const list = Array.isArray(user.wardrobe) ? user.wardrobe : [];
  const item = list.find((w) => w.uid === wardrobeUid);
  if (!item) {
    return { ok: false, reason: 'Значок не найден в вашем гардеробе.' };
  }

  return grantBadgeAndSync({
    env,
    handle: user.tiktok.handle,
    role: item.role && item.role !== 'custom' ? item.role : null,
    icon: item.icon || null,
    image: item.image || null,
    title: item.title || null,
    description: item.description || null,
    accent: item.accent || null,
    mode: 'append',
  });
}

export async function unequipWardrobeBadge(env, user, equippedIndex) {
  if (!user.tiktok?.verified || !user.tiktok?.handle) {
    return { ok: false, reason: 'Сначала подтвердите свой TikTok профиль.' };
  }
  const repo = env.GITHUB_REPO || 'octomood/tiktok-octo';
  const badgesConfig = await fetchClientBadges(repo, env.BOT_KV);
  await syncUserWardrobe(env.BOT_KV, user, badgesConfig);
  return ungrantBadgeAndSync({
    env,
    handle: user.tiktok.handle,
    index: equippedIndex,
  });
}

export async function makeWardrobeBadgePrimary(env, user, equippedIndex) {
  if (!user.tiktok?.verified || !user.tiktok?.handle) {
    return { ok: false, reason: 'Сначала подтвердите свой TikTok профиль.' };
  }
  return moveBadgeToTopAndSync({
    env,
    handle: user.tiktok.handle,
    index: equippedIndex,
  });
}

export function renderWardrobeView(user, { equipped = [], stored = [] } = {}) {
  const blocks = [
    richTitle('star', '🎒', 'Гардероб значков'),
    {
      type: 'paragraph',
      text: user.tiktok?.verified
        ? `Управление значками профиля @${user.tiktok.handle}: можно надевать несколько значков рядом, менять главный и временно убирать значки в гардероб без потери.`
        : 'Подтвердите владение профилем TikTok, чтобы свободно надевать, снимать и менять порядок своих значков.',
    },
  ];

  if (equipped.length > 0) {
    blocks.push(
      { type: 'paragraph', text: { type: 'bold', text: `Надето сейчас (${equipped.length}):` } },
      richTable(
        equipped.map((b, idx) => [
          idx === 0 ? '#1 (главный)' : `#${idx + 1}`,
          [resolveBadgeEmojiNode(b.icon), ` ${b.title}${b.image ? ' 🖼️' : ''}`],
        ]),
      ),
    );
    if (user.tiktok?.verified) {
      for (let i = 0; i < Math.min(equipped.length, 4); i += 1) {
        const b = equipped[i];
        const row = [];
        if (i > 0) {
          row.push({
            text: `⬆️ Главный #${i + 1}`,
            callback_data: `wardrobe:top:${i}`,
          });
        }
        row.push({
          text: `📦 Снять #${i + 1} (${String(b.title || '').slice(0, 16)})`,
          callback_data: `wardrobe:unequip:${i}`,
        });
        blocks.push(richButtonsRow(row));
      }
    }
  } else {
    blocks.push({ type: 'paragraph', text: 'На профиле пока нет надетых значков.' });
  }

  if (stored.length > 0) {
    blocks.push(
      { type: 'paragraph', text: { type: 'bold', text: `В гардеробе (${stored.length}):` } },
      richTable(
        stored
          .slice(0, 8)
          .map((b, idx) => [
            `#${idx + 1}`,
            [resolveBadgeEmojiNode(b.icon), ` ${b.title}${b.image ? ' 🖼️' : ''}`],
          ]),
      ),
    );
    if (user.tiktok?.verified) {
      for (let i = 0; i < Math.min(stored.length, 6); i += 2) {
        const pair = stored.slice(i, i + 2).map((b) => ({
          text: `✨ Надеть: ${String(b.title || 'Значок').slice(0, 18)}`,
          callback_data: `wardrobe:equip:${b.uid}`,
          style: 'primary',
        }));
        blocks.push(richButtonsRow(pair));
      }
    }
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Купить ещё значок ⭐',
        icon: 'star',
        fallback: '⭐',
        callback_data: 'menu:shop',
        style: 'primary',
      },
      {
        text: 'Подарить другу 🎁',
        callback_data: 'shop:gift_menu',
      },
    ]),
    richButtonsRow([
      {
        text: 'Профиль TikTok',
        icon: 'key',
        fallback: '🔑',
        callback_data: 'menu:tiktok',
      },
      {
        text: 'На главную',
        icon: 'home',
        fallback: '🏠',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}
