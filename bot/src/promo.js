import { listAllKeys } from './storage.js';
import { richButtonsRow, richTable, richTitle } from './views.js';

export const PROMO_KINDS = {
  free_standard: { key: 'free_standard', label: '🎁 Бесплатный обычный значок (0 ⭐)' },
  free_custom: { key: 'free_custom', label: '🎨 Бесплатный кастомный значок (0 ⭐)' },
  discount_stars: { key: 'discount_stars', label: '⭐ Скидка в Stars' },
  discount_percent: { key: 'discount_percent', label: '📉 Скидка в %' },
};

const PROMO_RE = /^[A-Z0-9_-]{3,24}$/;

export function normalizePromoCode(raw) {
  const code = String(raw || '')
    .trim()
    .toUpperCase();
  return PROMO_RE.test(code) ? code : null;
}

export function formatPromoEffect(promo) {
  if (!promo) return '';
  const durSuffix = promo.badgeDurationDays > 0 ? ` (на ${promo.badgeDurationDays} дн.)` : '';
  if (promo.kind === 'free_standard') return `Обычный значок за 0 ⭐${durSuffix}`;
  if (promo.kind === 'free_custom') return `Кастомный значок за 0 ⭐${durSuffix}`;
  if (promo.kind === 'discount_stars') return `Скидка -${promo.value} ⭐${durSuffix}`;
  if (promo.kind === 'discount_percent') return `Скидка -${promo.value}%${durSuffix}`;
  return promo.kind;
}

export function computeDiscountedStars(baseStars, promo, badgeKind) {
  if (!promo) return baseStars;
  if (promo.kind === 'free_standard' && badgeKind === 'standard') return 0;
  if (promo.kind === 'free_custom' && badgeKind === 'custom') return 0;
  if (promo.kind === 'discount_stars') {
    return Math.max(1, baseStars - (Number(promo.value) || 0));
  }
  if (promo.kind === 'discount_percent') {
    const pct = Math.max(1, Math.min(99, Number(promo.value) || 0));
    return Math.max(1, Math.round((baseStars * (100 - pct)) / 100));
  }
  return baseStars;
}

export async function getPromo(kv, code) {
  const norm = normalizePromoCode(code);
  if (!norm || !kv) return null;
  return kv.get(`promo:${norm}`, 'json');
}

export async function createPromo(
  kv,
  { code, kind, value = 0, maxUses = 1, badgeDurationDays = 0, createdBy = null },
) {
  const norm = normalizePromoCode(code);
  if (!norm) {
    return {
      ok: false,
      reason: 'Код промокода должен содержать 3–24 латинских букв/цифр (A-Z, 0-9, _, -).',
    };
  }
  if (!PROMO_KINDS[kind]) {
    return { ok: false, reason: 'Неизвестный тип промокода.' };
  }
  const uses = Math.max(1, Math.min(10000, Number.parseInt(maxUses, 10) || 1));
  const val = Math.max(0, Number.parseInt(value, 10) || 0);
  const durDays = Math.max(0, Math.min(365, Number.parseInt(badgeDurationDays, 10) || 0));
  if ((kind === 'discount_stars' || kind === 'discount_percent') && val <= 0) {
    return { ok: false, reason: 'Укажите положительное значение скидки.' };
  }

  const record = {
    code: norm,
    kind,
    value: val,
    maxUses: uses,
    badgeDurationDays: durDays,
    usedBy: [],
    createdBy: createdBy ? String(createdBy) : null,
    createdAt: Date.now(),
  };
  await kv.put(`promo:${norm}`, JSON.stringify(record));
  return { ok: true, promo: record };
}

export async function deletePromo(kv, code) {
  const norm = normalizePromoCode(code);
  if (!norm) return false;
  await kv.delete(`promo:${norm}`);
  return true;
}

export async function listPromos(kv) {
  if (!kv) return [];
  const keys = await listAllKeys(kv, 'promo:');
  const list = await Promise.all(keys.map((k) => kv.get(k, 'json')));
  return list.filter(Boolean).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function redeemPromo(kv, rawCode, userId) {
  const norm = normalizePromoCode(rawCode);
  if (!norm) {
    return { ok: false, reason: 'Некорректный формат промокода.' };
  }
  const promo = await kv.get(`promo:${norm}`, 'json');
  if (!promo) {
    return { ok: false, reason: 'Промокод не найден или уже удалён.' };
  }
  const usedBy = Array.isArray(promo.usedBy) ? promo.usedBy : [];
  if (usedBy.includes(String(userId))) {
    return { ok: false, reason: 'Вы уже использовали этот промокод.' };
  }
  if (usedBy.length >= (promo.maxUses || 1)) {
    return { ok: false, reason: 'Лимит активаций этого промокода исчерпан.' };
  }

  usedBy.push(String(userId));
  promo.usedBy = usedBy;
  await kv.put(`promo:${norm}`, JSON.stringify(promo));
  return { ok: true, promo };
}

export async function releasePromoUse(kv, code, userId) {
  const promo = await getPromo(kv, code);
  if (!promo || !Array.isArray(promo.usedBy)) return;
  const uid = String(userId);
  const next = promo.usedBy.filter((id) => id !== uid);
  if (next.length !== promo.usedBy.length) {
    promo.usedBy = next;
    await kv.put(`promo:${promo.code}`, JSON.stringify(promo));
  }
}

export function renderAdminPromosList(promos = []) {
  const blocks = [richTitle('sparkle', '🎟️', `Промокоды (${promos.length})`)];

  if (promos.length === 0) {
    blocks.push({ type: 'paragraph', text: 'Активных промокодов пока нет.' });
  } else {
    blocks.push(
      richTable(
        promos
          .slice(0, 15)
          .map((p) => [
            { type: 'code', text: p.code },
            `${formatPromoEffect(p)} · ${(p.usedBy || []).length}/${p.maxUses}`,
          ]),
      ),
    );
    for (let i = 0; i < Math.min(promos.length, 6); i += 2) {
      const pair = promos.slice(i, i + 2).map((p) => ({
        text: `🗑️ Удалить ${p.code}`,
        callback_data: `promo:delete:${p.code}`,
        style: 'danger',
      }));
      blocks.push(richButtonsRow(pair));
    }
  }

  blocks.push(
    richButtonsRow([
      {
        text: '➕ Создать',
        callback_data: 'promo:create_start',
        style: 'primary',
      },
    ]),
    richButtonsRow([
      {
        text: '🛡️ Админка',
        callback_data: 'menu:admin',
      },
      {
        text: '🏠 Главная',
        callback_data: 'menu:home',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderPromoCreateMenu() {
  return {
    rich_message: {
      blocks: [
        richTitle('sparkle', '🎟️', 'Создать промокод'),
        {
          type: 'paragraph',
          text: [
            'Отправьте параметры промокода одной строкой:\n',
            { type: 'code', text: '<КОД> <тип> [значение] [лимит_активаций]' },
            '\n\nТипы:\n',
            '• ',
            { type: 'code', text: 'free_standard' },
            ' — бесплатный обычный значок (0 ⭐)\n',
            '• ',
            { type: 'code', text: 'free_custom' },
            ' — бесплатный кастомный значок (0 ⭐)\n',
            '• ',
            { type: 'code', text: 'discount_stars' },
            ' — скидка в Stars (напр. ',
            { type: 'code', text: 'SALE50 discount_stars 50 10' },
            ')\n',
            '• ',
            { type: 'code', text: 'discount_percent' },
            ' — скидка в % (напр. ',
            { type: 'code', text: 'OCTO30 discount_percent 30 20' },
            ')',
          ],
        },
        richButtonsRow([
          {
            text: '❌ Отмена',
            callback_data: 'admin:promos',
            style: 'danger',
          },
        ]),
      ],
    },
  };
}
