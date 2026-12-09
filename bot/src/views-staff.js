import {
  ASSIGNABLE_ROLE_KEYS,
  PERMISSIONS,
  STAFF_ROLES,
  canManageTarget,
  hasPermission,
} from './staff.js';
import { richButtonsRow, richTable, richTitle } from './views.js';

function formatMemberLabel(m) {
  if (m.username) return `@${m.username}`;
  if (m.firstName) return m.firstName;
  return `ID ${m.userId}`;
}

export function renderStaffList(members, actor) {
  const blocks = [
    richTitle('shield', '🛡️', `Команда проекта (${members.length})`),
    {
      type: 'paragraph',
      text: 'Администраторы, модераторы и поддержка. Нажмите на сотрудника, чтобы посмотреть или изменить права.',
    },
  ];

  if (members.length > 0) {
    blocks.push(
      richTable(
        members
          .slice(0, 20)
          .map((m) => [
            `${formatMemberLabel(m)} (${m.userId})`,
            `${m.roleLabel}${m.muted ? ' 🔕' : ''}`,
          ]),
      ),
    );

    const editable = members.filter(
      (m) => m.role !== 'owner' || String(m.userId) === String(actor?.userId),
    );
    for (let i = 0; i < Math.min(editable.length, 10); i += 2) {
      const pair = editable.slice(i, i + 2).map((m) => ({
        text: `${m.shortLabel}: ${formatMemberLabel(m)}`,
        callback_data: `staff:view:${m.userId}`,
      }));
      blocks.push(richButtonsRow(pair));
    }
  }

  if (hasPermission(actor, 'manage_staff')) {
    blocks.push(
      richButtonsRow([
        {
          text: 'Добавить админа / модератора',
          icon: 'sparkle',
          fallback: '✨',
          callback_data: 'staff:add_start',
          style: 'primary',
        },
      ]),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Админ-панель',
        icon: 'shield',
        fallback: '🛡️',
        callback_data: 'menu:admin',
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

export function renderStaffMemberCard(target, actor, kpi = null) {
  const permNames = [...target.permissions].map((p) => PERMISSIONS[p] || p);
  const kpiLine = kpi
    ? `Тикетов: ${kpi.ticketsClosed} · Заказов: ${kpi.ordersReviewed} · Вериф.: ${kpi.verificationsReviewed} · 👍 ${kpi.ratingUp} / 👎 ${kpi.ratingDown}`
    : null;
  const blocks = [
    richTitle('shield', '🛡️', `Сотрудник: ${formatMemberLabel(target)}`),
    richTable([
      ['Telegram ID', { type: 'code', text: String(target.userId) }],
      ['Роль', target.roleLabel],
      ['Источник', target.source === 'env' ? 'Конфиг / env' : 'Назначен в боте'],
      ['Уведомления', target.muted ? '🔕 Отключены' : '🔔 Включены'],
      ['Права', permNames.length > 0 ? permNames.join(', ') : 'Нет'],
      ...(kpiLine ? [['Активность (KPI)', kpiLine]] : []),
    ]),
  ];

  if (canManageTarget(actor, target)) {
    const roleBtns = ASSIGNABLE_ROLE_KEYS.filter((k) => {
      const r = STAFF_ROLES[k];
      return r && (actor.role === 'owner' || actor.rank > r.rank);
    });
    for (let i = 0; i < roleBtns.length; i += 2) {
      const pair = roleBtns.slice(i, i + 2).map((roleKey) => ({
        text: STAFF_ROLES[roleKey].label,
        callback_data: `staff:set_role:${target.userId}:${roleKey}`,
        ...(target.role === roleKey ? { style: 'primary' } : {}),
      }));
      blocks.push(richButtonsRow(pair));
    }

    blocks.push(
      richButtonsRow([
        {
          text: 'Точечные права (галочки)',
          icon: 'key',
          fallback: '🔑',
          callback_data: `staff:perms:${target.userId}`,
        },
        {
          text: 'Снять с должности',
          icon: 'lock',
          fallback: '🔒',
          callback_data: `staff:remove:${target.userId}`,
          style: 'danger',
        },
      ]),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'К списку команды',
        icon: 'shield',
        fallback: '🛡️',
        callback_data: 'staff:list',
      },
      {
        text: 'Админ-панель',
        icon: 'home',
        fallback: '🏠',
        callback_data: 'menu:admin',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderStaffPermissionsEditor(target) {
  const keys = Object.keys(PERMISSIONS);
  const blocks = [
    richTitle('key', '🔑', `Права: ${formatMemberLabel(target)}`),
    {
      type: 'paragraph',
      text: `Базовая роль: ${target.roleLabel}. Нажмите на право, чтобы выдать или отозвать его точечно.`,
    },
  ];

  for (let i = 0; i < keys.length; i += 2) {
    const pair = keys.slice(i, i + 2).map((permKey) => {
      const enabled = target.permissions.has(permKey);
      return {
        text: `${enabled ? '✅' : '⬜'} ${PERMISSIONS[permKey]}`,
        callback_data: `staff:toggle_perm:${target.userId}:${permKey}`,
        ...(enabled ? { style: 'success' } : {}),
      };
    });
    blocks.push(richButtonsRow(pair));
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Назад к карточке',
        icon: 'shield',
        fallback: '🛡️',
        callback_data: `staff:view:${target.userId}`,
        style: 'primary',
      },
      {
        text: 'Список команды',
        icon: 'docs',
        fallback: '📖',
        callback_data: 'staff:list',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderStaffRolePicker(targetId, targetLabel, actor) {
  const blocks = [
    richTitle('sparkle', '✨', `Назначить роль: ${targetLabel}`),
    {
      type: 'paragraph',
      text: ['Выберите роль для пользователя ', { type: 'code', text: String(targetId) }, ':'],
    },
  ];

  const roleKeys = ASSIGNABLE_ROLE_KEYS.filter((k) => {
    const r = STAFF_ROLES[k];
    return r && (actor.role === 'owner' || actor.rank > r.rank);
  });

  for (let i = 0; i < roleKeys.length; i += 2) {
    const pair = roleKeys.slice(i, i + 2).map((roleKey) => ({
      text: STAFF_ROLES[roleKey].label,
      callback_data: `staff:set_role:${targetId}:${roleKey}`,
    }));
    blocks.push(richButtonsRow(pair));
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Отмена',
        icon: 'alert',
        fallback: '⚠️',
        callback_data: 'staff:list',
        style: 'danger',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderAuditLog(entries = []) {
  const blocks = [richTitle('docs', '📖', 'Журнал действий команды')];

  if (entries.length === 0) {
    blocks.push({ type: 'paragraph', text: 'Записей в журнале пока нет.' });
  } else {
    blocks.push(
      richTable(
        entries.slice(0, 15).map((e) => {
          const d = new Date(e.at || Date.now());
          const hh = String(d.getUTCHours()).padStart(2, '0');
          const mm = String(d.getUTCMinutes()).padStart(2, '0');
          return [
            `${hh}:${mm} · ${e.actorName}`,
            `${e.action}${e.target ? ` (${e.target})` : ''}${e.details ? ` — ${e.details}` : ''}`,
          ];
        }),
      ),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Админ-панель',
        icon: 'shield',
        fallback: '🛡️',
        callback_data: 'menu:admin',
        style: 'primary',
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

export function renderPendingVerifications(requests = []) {
  const blocks = [richTitle('key', '🔑', `Заявки на верификацию TikTok (${requests.length})`)];

  if (requests.length === 0) {
    blocks.push({ type: 'paragraph', text: 'Ожидающих заявок на подтверждение TikTok нет.' });
  } else {
    blocks.push(
      richTable(
        requests
          .slice(0, 10)
          .map((r) => [
            `@${r.handle}`,
            `${r.username ? `@${r.username}` : r.firstName} (${r.userId})`,
          ]),
      ),
    );
    for (const r of requests.slice(0, 5)) {
      blocks.push(
        richButtonsRow([
          {
            text: `Подтвердить @${r.handle}`,
            icon: 'check',
            fallback: '✅',
            callback_data: `admin:tt_approve:${r.userId}`,
            style: 'success',
          },
          {
            text: 'Отклонить',
            icon: 'alert',
            fallback: '⚠️',
            callback_data: `admin:tt_reject:${r.userId}`,
            style: 'danger',
          },
        ]),
      );
    }
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Админ-панель',
        icon: 'shield',
        fallback: '🛡️',
        callback_data: 'menu:admin',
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

export function renderUserDossier({
  user,
  clientBadges = [],
  staffRole = null,
  orders = [],
  openTicket = null,
  actor,
}) {
  const tgLabel = user.username ? `@${user.username}` : user.firstName || user.id;
  const ttLabel = user.tiktok?.handle
    ? `@${user.tiktok.handle} (${user.tiktok.verified ? 'подтверждён' : 'ожидает'})`
    : 'Не привязан';
  const badgesText =
    clientBadges.length > 0
      ? clientBadges.map((b) => b.title).join(', ')
      : user.badge || 'Пользователь';

  const blocks = [
    richTitle('key', '🔑', `Досье: ${tgLabel}`),
    richTable([
      ['Telegram ID', { type: 'code', text: String(user.id) }],
      ['TikTok', ttLabel],
      ['Бейджи', badgesText],
      ['Роль в команде', staffRole ? staffRole.roleLabel : 'Нет'],
      ['Заказов Stars', String(orders.length)],
      ['Открытый тикет', openTicket ? `#${openTicket.id}` : 'Нет'],
      ...(user.banned
        ? [['Статус', `🚫 Заблокирован (${user.banned.reason || 'без причины'})`]]
        : []),
    ]),
  ];

  const row1 = [];
  if (user.tiktok?.handle && hasPermission(actor, 'badges')) {
    row1.push({
      text: `Бейдж @${user.tiktok.handle}`,
      icon: 'star',
      fallback: '⭐',
      callback_data: `admin:grant_for:${user.tiktok.handle}`,
      style: 'primary',
    });
  }
  if (user.tiktok?.handle && !user.tiktok.verified && hasPermission(actor, 'verify')) {
    row1.push({
      text: 'Подтвердить TikTok',
      icon: 'check',
      fallback: '✅',
      callback_data: `admin:tt_approve:${user.id}`,
      style: 'success',
    });
  }
  if (row1.length > 0) blocks.push(richButtonsRow(row1));

  const row2 = [];
  if (openTicket && hasPermission(actor, 'tickets')) {
    row2.push({
      text: `Ответить #${openTicket.id}`,
      icon: 'chat',
      fallback: '💬',
      callback_data: `admin:reply:${openTicket.id}`,
    });
  }
  if (hasPermission(actor, 'manage_staff') && (!staffRole || staffRole.role !== 'owner')) {
    row2.push({
      text: staffRole ? 'Права сотрудника' : 'Назначить модератором',
      icon: 'shield',
      fallback: '🛡️',
      callback_data: `staff:view:${user.id}`,
    });
  }
  if (hasPermission(actor, 'users') && (!staffRole || actor.rank > staffRole.rank)) {
    row2.push(
      user.banned
        ? {
            text: 'Разблокировать ✅',
            callback_data: `staff:unban:${user.id}`,
            style: 'success',
          }
        : {
            text: 'Заблокировать 🚫',
            callback_data: `staff:ban:${user.id}`,
            style: 'danger',
          },
    );
  }
  if (row2.length > 0) blocks.push(richButtonsRow(row2));

  blocks.push(
    richButtonsRow([
      {
        text: 'Новый поиск',
        icon: 'key',
        fallback: '🔑',
        callback_data: 'admin:find_start',
      },
      {
        text: 'Админ-панель',
        icon: 'shield',
        fallback: '🛡️',
        callback_data: 'menu:admin',
      },
    ]),
  );

  return { rich_message: { blocks } };
}

export function renderStaffKpiBoard(rows = []) {
  const blocks = [richTitle('docs', '📊', 'Эффективность команды (KPI и оценки)')];

  if (rows.length === 0) {
    blocks.push({ type: 'paragraph', text: 'Данных по команде пока нет.' });
  } else {
    blocks.push(
      richTable(
        rows
          .slice(0, 15)
          .map(({ member, kpi }) => [
            `${formatMemberLabel(member)} (${member.shortLabel})`,
            `Тикетов: ${kpi.ticketsClosed} · Заказов: ${kpi.ordersReviewed} · Вериф.: ${kpi.verificationsReviewed} · 👍 ${kpi.ratingUp} / 👎 ${kpi.ratingDown}`,
          ]),
      ),
    );
  }

  blocks.push(
    richButtonsRow([
      {
        text: 'Команда',
        icon: 'shield',
        fallback: '🛡️',
        callback_data: 'staff:list',
      },
      {
        text: 'Админ-панель',
        icon: 'home',
        fallback: '🏠',
        callback_data: 'menu:admin',
      },
    ]),
  );

  return { rich_message: { blocks } };
}
