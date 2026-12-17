import { tgEmoji } from './emojis.js';
import { answerCallbackQuery, editRichMessage, sendMessage, sendRichMessage } from './telegram.js';
import { escapeHtml, richButtonsRow, richTable, richTitle } from './views.js';

const ROSTER_MAX = 40;
const ROSTER_TOUCH_TTL_MS = 10 * 60 * 1000;
const KARMA_COOLDOWN_SEC = 60;

// Лёгкий кеш в памяти воркера, чтобы не дёргать KV на каждом сообщении в активном чате
const rosterTouchCache = new Map();

function rosterKey(chatId) {
  return `gfun:roster:${chatId}`;
}

function karmaKey(chatId) {
  return `gfun:karma:${chatId}`;
}

function karmaCooldownKey(chatId, fromId, toId) {
  return `gfun:kcd:${chatId}:${fromId}:${toId}`;
}

function marriagesKey(chatId) {
  return `gfun:marriages:${chatId}`;
}

function formatMention(user) {
  if (!user) return 'Участник';
  const id = String(user.id);
  const label =
    user.name ||
    user.first_name ||
    user.firstName ||
    (user.username ? `@${user.username}` : `ID ${id}`);
  return `<a href="tg://user?id=${escapeHtml(id)}">${escapeHtml(label)}</a>`;
}

function formatPlainName(user) {
  if (!user) return 'Участник';
  return (
    user.first_name ||
    user.firstName ||
    user.name ||
    (user.username ? `@${user.username}` : `ID ${user.id}`)
  );
}

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function buildProgressBar(percent) {
  const filled = Math.max(0, Math.min(10, Math.round(percent / 10)));
  return `${'█'.repeat(filled)}${'░'.repeat(10 - filled)}`;
}

function stableHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function formatTogetherDuration(sinceMs) {
  const diffSec = Math.max(60, Math.floor((Date.now() - Number(sinceMs || Date.now())) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return `${days} дн. ${hours} ч.`;
  if (hours > 0) return `${hours} ч. ${mins} мин.`;
  return `${Math.max(1, mins)} мин.`;
}

async function touchChatRoster(kv, chatId, tgUser) {
  if (!kv || !chatId || !tgUser?.id || tgUser.is_bot) return;
  const uid = String(tgUser.id);
  const cacheKey = `${chatId}:${uid}`;
  const now = Date.now();
  const lastTouch = rosterTouchCache.get(cacheKey) || 0;
  if (now - lastTouch < ROSTER_TOUCH_TTL_MS) return;

  const roster = (await kv.get(rosterKey(chatId), 'json')) || [];
  const list = Array.isArray(roster) ? roster : [];
  const name = formatPlainName(tgUser).slice(0, 64);
  const username = tgUser.username || null;

  const idx = list.findIndex((u) => String(u.id) === uid);
  if (idx >= 0) {
    const existing = list[idx];
    const unchanged =
      existing.name === name &&
      existing.username === username &&
      now - (Number(existing.seenAt) || 0) < 60 * 60 * 1000;
    if (unchanged) {
      rosterTouchCache.set(cacheKey, now);
      return;
    }
    list.splice(idx, 1);
  }

  list.unshift({ id: uid, name, username, seenAt: now });
  await kv.put(rosterKey(chatId), JSON.stringify(list.slice(0, ROSTER_MAX)));
  rosterTouchCache.set(cacheKey, now);
}

async function getChatRoster(kv, chatId) {
  if (!kv || !chatId) return [];
  const roster = await kv.get(rosterKey(chatId), 'json');
  return Array.isArray(roster) ? roster : [];
}

async function getKarmaMap(kv, chatId) {
  if (!kv || !chatId) return {};
  const data = await kv.get(karmaKey(chatId), 'json');
  return data && typeof data === 'object' ? data : {};
}

async function addKarma(kv, chatId, targetUser, delta = 1) {
  const map = await getKarmaMap(kv, chatId);
  const id = String(targetUser.id);
  const cur = map[id] || { id, name: formatPlainName(targetUser), score: 0 };
  cur.name = formatPlainName(targetUser).slice(0, 64);
  cur.score = (Number(cur.score) || 0) + delta;
  map[id] = cur;
  await kv.put(karmaKey(chatId), JSON.stringify(map));
  return cur;
}

async function getMarriages(kv, chatId) {
  if (!kv || !chatId) return [];
  const list = await kv.get(marriagesKey(chatId), 'json');
  return Array.isArray(list) ? list : [];
}

async function saveMarriages(kv, chatId, list) {
  if (!kv || !chatId) return;
  await kv.put(marriagesKey(chatId), JSON.stringify(list));
}

function findUserMarriage(marriages, userId) {
  const uid = String(userId);
  return marriages.find((m) => String(m.a) === uid || String(m.b) === uid) || null;
}

/**
 * Каталог РП-действий (ответом на сообщение участника).
 * exactOnly: слова, которые в обычной речи часто начинают длинные фразы — без префикса срабатывают только в точном виде.
 */
const RP_ACTIONS = [
  {
    triggers: ['обнять', 'обнимашки', 'обнял', 'обняла', 'hug'],
    emoji: '🤗',
    verb: 'крепко обнял(а)',
  },
  {
    triggers: ['поцеловать', 'чмок', 'чмокнуть', 'kiss'],
    emoji: '💋',
    verb: 'нежно поцеловал(а)',
  },
  {
    triggers: ['погладить', 'гладить', 'погладить по голове', 'pat'],
    emoji: '🫳',
    verb: 'ласково погладил(а) по голове',
  },
  {
    triggers: ['укусить', 'кусь', 'кусать', 'bite'],
    emoji: '🦷',
    verb: 'сделал(а) неожиданный кусь',
  },
  {
    triggers: ['ударить', 'шлёпнуть', 'шлепнуть', 'дать леща', 'лещ', 'slap'],
    emoji: '👋',
    verb: 'отвесил(а) смачного леща',
  },
  {
    triggers: ['пнуть', 'пинок', 'дать пинка'],
    emoji: '🥾',
    verb: 'отвесил(а) дружеский пинок',
  },
  {
    triggers: ['дать пять', 'пятюня', 'дай пять', 'highfive'],
    emoji: '🙌',
    verb: 'дал(а) пять',
  },
  {
    triggers: ['пожать руку', 'рукопожатие', 'жму руку', 'handshake'],
    emoji: '🤝',
    verb: 'уважительно пожал(а) руку',
  },
  {
    triggers: ['покормить', 'накормить', 'кормить', 'feed'],
    emoji: '🍕',
    verb: 'вкусно покормил(а)',
  },
  {
    triggers: ['напоить чаем', 'выпить чай', 'чай', 'tea'],
    emoji: '🍵',
    verb: 'заварил(а) ароматный чай для',
    exactOnly: new Set(['чай']),
  },
  {
    triggers: ['подарить', 'подарок', 'gift'],
    emoji: '🎁',
    verb: 'подарил(а) приятный сюрприз',
    exactOnly: new Set(['подарок']),
  },
  {
    triggers: ['похвалить', 'красава', 'praise'],
    emoji: '⭐',
    verb: 'похвалил(а)',
    exactOnly: new Set(['красава']),
  },
  {
    triggers: ['подмигнуть', 'wink'],
    emoji: '😉',
    verb: 'хитро подмигнул(а)',
  },
  {
    triggers: ['похлопать', 'аплодисменты', 'clap'],
    emoji: '👏',
    verb: 'бурно поаплодировал(а)',
  },
  {
    triggers: ['тыкнуть', 'ткнуть', 'тык', 'poke'],
    emoji: '👉',
    verb: 'тихонько тыкнул(а) в бок',
  },
  {
    triggers: ['закидать тапками', 'кинуть тапок', 'тапок'],
    emoji: '🩴',
    verb: 'закидал(а) тапками',
    exactOnly: new Set(['тапок']),
  },
  {
    triggers: ['сжечь', 'поджечь', 'burn'],
    emoji: '🔥',
    verb: 'устроил(а) фаер-шоу вокруг',
  },
  {
    triggers: ['отправить в космос', 'в космос'],
    emoji: '🚀',
    verb: 'запустил(а) на орбиту',
  },
  {
    triggers: ['поздравить', 'congrats'],
    emoji: '🎉',
    verb: 'торжественно поздравил(а)',
  },
  {
    triggers: ['извиниться', 'прости', 'sorry'],
    emoji: '🙏',
    verb: 'искренне извинился(ась) перед',
    exactOnly: new Set(['прости']),
  },
  {
    triggers: ['придушить', 'задушить'],
    emoji: '😵‍💫',
    verb: 'в шутку придушил(а) в объятиях',
  },
  {
    triggers: ['утешить', 'поддержать', 'comfort'],
    emoji: '🫂',
    verb: 'поддержал(а) и утешил(а)',
  },
];

// Индекс всех РП-триггеров (длинные фразы первыми)
const RP_INDEX = RP_ACTIONS.flatMap((action) =>
  action.triggers.map((trigger) => ({ trigger, action })),
).sort((a, b) => b.trigger.length - a.trigger.length);

const MAGIC_8BALL_ANSWERS = [
  '🟢 Бесспорно!',
  '🟢 Однозначно да.',
  '🟢 Никаких сомнений.',
  '🟢 Можешь быть уверен(а) в этом.',
  '🟢 Мне кажется — да.',
  '🟢 Вероятнее всего.',
  '🟢 Хорошие перспективы.',
  '🟢 Знаки говорят — «да».',
  '🟡 Пока не ясно, попробуй снова.',
  '🟡 Спроси позже.',
  '🟡 Лучше не рассказывать сейчас.',
  '🟡 Сейчас нельзя предсказать.',
  '🟡 Сконцентрируйся и спроси опять.',
  '🔴 Даже не думай.',
  '🔴 Мой ответ — «нет».',
  '🔴 По моим данным — нет.',
  '🔴 Перспективы не очень хорошие.',
  '🔴 Весьма сомнительно.',
];

const DUEL_SCENARIOS = [
  'выстрелил(а) быстрее тени и не оставил(а) шансов',
  'поймал(а) соперника на хитром манёвре и одержал(а) победу над',
  'хладнокровно нажал(а) на курок первым(ой) и одолел(а)',
  'совершил(а) легендарный рикошет и победил(а)',
];

const KARMA_PLUS_RE = /^(\+{1,3}|👍|\+карма|\+реп|\+rep|спасибо|спс|благодарю|респект)$/i;

function matchRpAction(rawText, hasReply) {
  if (!hasReply) return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const prefixed = trimmed[0] === '/' || trimmed[0] === '!' || trimmed[0] === '.';
  const body = prefixed ? trimmed.slice(1).trimStart() : trimmed;
  const lower = body.toLowerCase();

  for (const { trigger, action } of RP_INDEX) {
    if (lower === trigger) {
      return { action, note: '' };
    }
    if (lower.startsWith(`${trigger} `)) {
      if (!prefixed && action.exactOnly?.has(trigger)) {
        return null;
      }
      const note = body.slice(trigger.length).trim();
      // Без префикса игнорируем слишком длинные предложения, чтобы не срабатывать на обычную речь
      if (!prefixed && note.length > 48) {
        return null;
      }
      return { action, note: note.slice(0, 100) };
    }
  }
  return null;
}

function getShipVerdict(percent) {
  if (percent >= 90) return '🔥 Идеальная пара, срочно в ЗАГС!';
  if (percent >= 75) return '💖 Отличная совместимость, искры летят!';
  if (percent >= 55) return '💛 Хорошие шансы, стоит сходить на кофе.';
  if (percent >= 35) return '🤝 Крепкая дружба (или френдзона).';
  if (percent >= 15) return '🧊 Прохладненько, но чудеса бывают.';
  return '💀 Лучше держаться на безопасной дистанции!';
}

function getInfoComment(percent) {
  if (percent >= 90) return 'Почти стопроцентный факт!';
  if (percent >= 70) return 'Очень похоже на правду.';
  if (percent >= 45) return 'Фифти-фифти, как повезёт.';
  if (percent >= 20) return 'Шансы слабые, но есть.';
  return 'Практически нереально.';
}

function parseDiceRoll(args, defaultSides = 6) {
  const s = String(args || '')
    .trim()
    .toLowerCase();
  if (!s) return { count: 1, sides: defaultSides };

  // Формат 2d6 / 1d20 / 3к6
  const dMatch = s.match(/^(\d{1,2})\s*[dдк]\s*(\d{1,4})$/i);
  if (dMatch) {
    const count = Math.max(1, Math.min(10, Number(dMatch[1])));
    const sides = Math.max(2, Math.min(1000, Number(dMatch[2])));
    return { count, sides };
  }

  // Формат "ролл 100" / "кубик 20"
  const nMatch = s.match(/^(\d{1,4})$/);
  if (nMatch) {
    const sides = Math.max(2, Math.min(10000, Number(nMatch[1])));
    return { count: 1, sides };
  }

  return null;
}

export function buildFunHelpHtml() {
  return [
    `${tgEmoji('sparkle', '✨')} <b>Фан-команды беседы</b>`,
    '',
    'Работают просто текстом (и с <code>/</code>, <code>!</code>, <code>.</code>):',
    '',
    '<b>🎭 РП-действия (ответом на сообщение):</b>',
    '<code>обнять</code>, <code>поцеловать</code>, <code>погладить</code>, <code>укусить</code>, <code>ударить</code> / <code>дать леща</code>, <code>пнуть</code>, <code>дать пять</code>, <code>пожать руку</code>, <code>покормить</code>, <code>чай</code>, <code>подарить</code>, <code>похвалить</code>, <code>подмигнуть</code>, <code>похлопать</code>, <code>тыкнуть</code>, <code>тапок</code>, <code>сжечь</code>, <code>в космос</code>, <code>поздравить</code>, <code>прости</code>, <code>утешить</code>',
    '',
    '<b>🎲 Гадания и рандом:</b>',
    '• <code>инфа &lt;вопрос&gt;</code> — вероятность события (0–100%)',
    '• <code>шар &lt;вопрос&gt;</code> — ответ магического шара',
    '• <code>выбери А или Б</code> — случайный выбор из вариантов',
    '• <code>монетка</code> — орёл или решка',
    '• <code>кубик</code> / <code>ролл [100 | 2d6]</code> — бросок кубиков',
    '• <code>шип</code> / <code>совместимость</code> — проверка пары (реплаем или случайно)',
    '',
    '<b>⭐ Карма, браки и дуэли:</b>',
    '• Ответьте <code>+</code> / <code>спасибо</code> / <code>👍</code> — выдать +1 кармы',
    '• <code>карма</code> / <code>топ кармы</code> — репутация и лидеры чата',
    '• <code>брак</code> (в ответ) / <code>развод</code> / <code>браки</code> — чат-браки',
    '• <code>дуэль</code> (в ответ — вызов с кнопками; без ответа — русская рулетка)',
  ].join('\n');
}

function stripOptionalPrefix(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return { prefixed: false, body: '' };
  if (trimmed[0] === '/' || trimmed[0] === '!' || trimmed[0] === '.') {
    // Снимаем @botusername только у слэш-команд
    const raw = trimmed.slice(1).trimStart();
    if (trimmed[0] === '/') {
      const m = raw.match(/^([a-zа-яё0-9_-]+)(?:@[a-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
      if (m) {
        return { prefixed: true, body: m[2] ? `${m[1]} ${m[2]}` : m[1] };
      }
    }
    return { prefixed: true, body: raw };
  }
  return { prefixed: false, body: trimmed };
}

/**
 * Обработчик фан-команд в группах и супергруппах.
 * Возвращает true, если сообщение было обработано как фан-команда.
 */
export async function handleGroupFunMessage(env, message, settings) {
  if (!message || !message.from || message.from.is_bot) return false;
  if (!settings?.funEnabled) return false;

  const kv = env.BOT_KV;
  const chatId = message.chat.id;

  // Запоминаем активного участника в ростер беседы (для "кто ..." и "шип")
  await touchChatRoster(kv, chatId, message.from).catch(() => {});

  const rawText = (message.text || '').trim();
  if (!rawText) return false;

  const replyUser = message.reply_to_message?.from || null;
  const hasReply = Boolean(replyUser);

  // 1. Повышение кармы реплаем ("+", "спасибо", "👍", "+реп")
  if (hasReply && KARMA_PLUS_RE.test(rawText)) {
    if (replyUser.is_bot || String(replyUser.id) === String(message.from.id)) {
      return false;
    }
    const cdKey = karmaCooldownKey(chatId, message.from.id, replyUser.id);
    const onCooldown = kv ? await kv.get(cdKey) : null;
    if (onCooldown) {
      return true;
    }
    if (kv) {
      await kv.put(cdKey, '1', { expirationTtl: KARMA_COOLDOWN_SEC });
    }
    const updated = await addKarma(kv, chatId, replyUser, 1);
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${tgEmoji('star', '⭐')} ${formatMention(replyUser)} получает <b>+1 к карме</b> от ${formatMention(message.from)}! Всего: <b>${updated.score}</b>.`,
    );
    return true;
  }

  const { body } = stripOptionalPrefix(rawText);
  const lower = body.toLowerCase();

  // 2. Справка по фан-командам
  if (
    lower === 'fun' ||
    lower === 'funhelp' ||
    lower === 'фан' ||
    lower === 'фанкоманды' ||
    lower === 'фан команды' ||
    lower === 'развлечения'
  ) {
    await sendMessage(env.BOT_TOKEN, chatId, buildFunHelpHtml());
    return true;
  }

  // 3. Монетка
  if (
    lower === 'монетка' ||
    lower === 'орёл или решка' ||
    lower === 'орел или решка' ||
    lower === 'подбросить монетку' ||
    lower === 'coin' ||
    lower === 'flip'
  ) {
    const roll = Math.random();
    let result = '🪙 Выпал <b>Орёл</b>!';
    if (roll < 0.01) {
      result = '🪙 Ничего себе — монетка <b>встала на ребро</b>!';
    } else if (roll < 0.505) {
      result = '🪙 Выпала <b>Решка</b>!';
    }
    await sendMessage(env.BOT_TOKEN, chatId, result);
    return true;
  }

  // 4. Кубик / ролл
  const diceMatch = body.match(/^(кубик|кости|dice|ролл|roll)(?:\s+(.+))?$/i);
  if (diceMatch) {
    const word = diceMatch[1].toLowerCase();
    const args = (diceMatch[2] || '').trim();
    const defaultSides = word === 'ролл' || word === 'roll' ? 100 : 6;
    const parsed = parseDiceRoll(args, defaultSides);
    if (parsed) {
      const rolls = [];
      let sum = 0;
      for (let i = 0; i < parsed.count; i += 1) {
        const v = Math.floor(Math.random() * parsed.sides) + 1;
        rolls.push(v);
        sum += v;
      }
      const detail =
        parsed.count === 1
          ? `🎲 ${formatMention(message.from)} выбросил(а) <b>${sum}</b> (1–${parsed.sides}).`
          : `🎲 ${formatMention(message.from)} бросил(а) ${parsed.count}d${parsed.sides}: <b>${rolls.join(' + ')} = ${sum}</b>.`;
      await sendMessage(env.BOT_TOKEN, chatId, detail);
      return true;
    }
  }

  // 5. Инфа / вероятность <вопрос>
  const infoMatch = body.match(/^(инфа|вероятность|шанс|info)\s+([\s\S]+)$/i);
  if (infoMatch) {
    const question = infoMatch[2].trim().slice(0, 200);
    const pct = Math.floor(Math.random() * 101);
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `📊 <b>Вероятность:</b> ${pct}% <code>[${buildProgressBar(pct)}]</code>\n<i>${escapeHtml(question)}</i>\n${getInfoComment(pct)}`,
    );
    return true;
  }

  // 6. Магический шар <вопрос>
  const ballMatch = body.match(/^(шар|магический шар|8ball)\s+([\s\S]+)$/i);
  if (ballMatch) {
    const question = ballMatch[2].trim().slice(0, 200);
    const answer = pickRandom(MAGIC_8BALL_ANSWERS);
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `🎱 <i>«${escapeHtml(question)}»</i>\n<b>${answer}</b>`,
    );
    return true;
  }

  // 7. Выбери <А или Б>
  const chooseMatch = body.match(/^(выбери|выбор|choose)\s+([\s\S]+)$/i);
  if (chooseMatch) {
    const rawOpts = chooseMatch[2].trim();
    let options = rawOpts
      .split(/\s+(?:или|or)\s+/i)
      .map((s) => s.trim())
      .filter(Boolean);
    if (options.length < 2) {
      options = rawOpts
        .split(/\s*[,|/]\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (options.length < 2) {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('alert', '⚠️')} Укажите хотя бы 2 варианта через «или», например: <code>выбери пицца или суши</code>.`,
      );
      return true;
    }
    const chosen = pickRandom(options).slice(0, 120);
    await sendMessage(env.BOT_TOKEN, chatId, `🎯 Я выбираю: <b>${escapeHtml(chosen)}</b>`);
    return true;
  }

  // 8. Шип / совместимость
  if (lower === 'шип' || lower === 'совместимость' || lower === 'ship' || lower === 'шипперить') {
    let userA = null;
    let userB = null;
    if (hasReply && String(replyUser.id) !== String(message.from.id)) {
      userA = message.from;
      userB = replyUser;
    } else {
      const roster = await getChatRoster(kv, chatId);
      if (roster.length < 2) {
        await sendMessage(
          env.BOT_TOKEN,
          chatId,
          `${tgEmoji('heart', '❤️')} Ответьте словом <code>шип</code> на сообщение участника (или подождите, пока в беседе напишут хотя бы 2 человека).`,
        );
        return true;
      }
      const shuffled = [...roster].sort(() => Math.random() - 0.5);
      userA = shuffled[0];
      userB = shuffled[1];
    }
    const pairKey = [String(userA.id), String(userB.id)].sort().join(':');
    const percent = stableHash(`octo-ship:${chatId}:${pairKey}`) % 101;
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `💘 <b>Совместимость:</b> ${formatMention(userA)} + ${formatMention(userB)}\n<b>${percent}%</b> <code>[${buildProgressBar(percent)}]</code>\n${getShipVerdict(percent)}`,
    );
    return true;
  }

  // 10. Карма и топ кармы
  if (lower === 'карма' || lower === 'моя карма' || lower === 'репутация' || lower === 'karma') {
    const target = hasReply && !replyUser.is_bot ? replyUser : message.from;
    const map = await getKarmaMap(kv, chatId);
    const entry = map[String(target.id)];
    const score = Number(entry?.score) || 0;
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${tgEmoji('star', '⭐')} Карма ${formatMention(target)} в этой беседе: <b>${score}</b>.`,
    );
    return true;
  }

  if (
    lower === 'топ кармы' ||
    lower === 'топ чата' ||
    lower === 'рейтинг чата' ||
    lower === 'лидеры' ||
    lower === 'karmatop'
  ) {
    const map = await getKarmaMap(kv, chatId);
    const sorted = Object.values(map)
      .filter((item) => Number(item?.score) > 0)
      .sort((a, b) => Number(b.score) - Number(a.score))
      .slice(0, 10);
    if (sorted.length === 0) {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `${tgEmoji('star', '⭐')} В этой беседе ещё никто не получил карму. Ответьте кому-нибудь <code>+</code> или <code>спасибо</code>!`,
      );
      return true;
    }
    const medals = ['🥇', '🥈', '🥉'];
    const lines = sorted.map(
      (u, idx) =>
        `${medals[idx] || `${idx + 1}.`} <b>${escapeHtml(u.name || `ID ${u.id}`)}</b> — <b>${u.score}</b> ⭐`,
    );
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${tgEmoji('star', '⭐')} <b>Топ кармы беседы:</b>\n\n${lines.join('\n')}`,
    );
    return true;
  }

  // 11. Браки: предложение, развод, список браков
  if (
    lower === 'брак' ||
    lower === 'жениться' ||
    lower === 'выйти замуж' ||
    lower === 'предложение' ||
    lower === 'marry'
  ) {
    if (!hasReply || replyUser.is_bot) {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `💍 Ответьте словом <code>брак</code> на сообщение участника, которому хотите сделать предложение.`,
      );
      return true;
    }
    if (String(replyUser.id) === String(message.from.id)) {
      await sendMessage(env.BOT_TOKEN, chatId, '💍 Нельзя вступить в брак с самим(ой) собой!');
      return true;
    }
    const marriages = await getMarriages(kv, chatId);
    if (findUserMarriage(marriages, message.from.id)) {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        '💍 Вы уже состоите в браке в этой беседе. Сначала напишите <code>развод</code>.',
      );
      return true;
    }
    if (findUserMarriage(marriages, replyUser.id)) {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `💍 ${formatMention(replyUser)} уже состоит в браке в этой беседе!`,
      );
      return true;
    }

    await touchChatRoster(kv, chatId, replyUser).catch(() => {});
    const fromName = formatPlainName(message.from);
    const targetName = formatPlainName(replyUser);
    const blocks = [
      richTitle('heart', '💍', 'Предложение руки и сердца'),
      {
        type: 'paragraph',
        text: [
          { type: 'bold', text: fromName },
          ' делает предложение ',
          { type: 'bold', text: targetName },
          '! Примешь ли ты его?',
        ],
      },
      richButtonsRow([
        {
          text: 'Согласен(на)',
          icon: 'heart',
          fallback: '💍',
          style: 'success',
          callback_data: `gfun:marry:yes:${message.from.id}:${replyUser.id}`,
        },
        {
          text: 'Отказать',
          style: 'danger',
          callback_data: `gfun:marry:no:${message.from.id}:${replyUser.id}`,
        },
      ]),
    ];
    await sendRichMessage(env.BOT_TOKEN, chatId, { blocks });
    return true;
  }

  if (lower === 'развод' || lower === 'развестись' || lower === 'divorce') {
    const marriages = await getMarriages(kv, chatId);
    const existing = findUserMarriage(marriages, message.from.id);
    if (!existing) {
      await sendMessage(env.BOT_TOKEN, chatId, '💔 Вы не состоите в браке в этой беседе.');
      return true;
    }
    const next = marriages.filter((m) => m !== existing);
    await saveMarriages(kv, chatId, next);
    const lasted = formatTogetherDuration(existing.since);
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `💔 Брак между <b>${escapeHtml(existing.aName)}</b> и <b>${escapeHtml(existing.bName)}</b> расторгнут. Они были вместе <b>${lasted}</b>.`,
    );
    return true;
  }

  if (lower === 'браки' || lower === 'пары' || lower === 'мой брак' || lower === 'marriages') {
    const marriages = await getMarriages(kv, chatId);
    if (marriages.length === 0) {
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        '💍 В этой беседе пока нет браков. Сделайте предложение: ответьте на сообщение словом <code>брак</code>!',
      );
      return true;
    }
    const lines = marriages
      .slice(0, 20)
      .map(
        (m, idx) =>
          `${idx + 1}. <b>${escapeHtml(m.aName)}</b> 💞 <b>${escapeHtml(m.bName)}</b> — ${formatTogetherDuration(m.since)}`,
      );
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `💍 <b>Браки беседы (${marriages.length}):</b>\n\n${lines.join('\n')}`,
    );
    return true;
  }

  // 12. Дуэль (с реплаем — вызов с кнопками; без реплая — русская рулетка)
  if (
    lower === 'дуэль' ||
    lower === 'вызвать на дуэль' ||
    lower === 'выстрел' ||
    lower === 'рулетка' ||
    lower === 'русская рулетка' ||
    lower === 'duel'
  ) {
    if (hasReply && !replyUser.is_bot && String(replyUser.id) !== String(message.from.id)) {
      await touchChatRoster(kv, chatId, replyUser).catch(() => {});
      const challengerName = formatPlainName(message.from);
      const targetName = formatPlainName(replyUser);
      const blocks = [
        richTitle('sparkle', '⚔️', 'Вызов на дуэль'),
        {
          type: 'paragraph',
          text: [
            { type: 'bold', text: challengerName },
            ' бросает перчатку ',
            { type: 'bold', text: targetName },
            '! Примешь вызов? Победитель получит +1 к карме.',
          ],
        },
        richButtonsRow([
          {
            text: 'Принять вызов',
            style: 'success',
            callback_data: `gfun:duel:yes:${message.from.id}:${replyUser.id}`,
          },
          {
            text: 'Отказаться',
            style: 'danger',
            callback_data: `gfun:duel:no:${message.from.id}:${replyUser.id}`,
          },
        ]),
      ];
      await sendRichMessage(env.BOT_TOKEN, chatId, { blocks });
      return true;
    }

    // Одиночная русская рулетка (1 патрон из 6)
    const chamber = Math.floor(Math.random() * 6);
    const text =
      chamber === 0
        ? `💥 <b>БАХ!</b> ${formatMention(message.from)} нажал(а) на курок — сегодня не повезло!`
        : `🔫 <i>*щёлк*</i> — ${formatMention(message.from)} крутит барабан и остаётся в живых!`;
    await sendMessage(env.BOT_TOKEN, chatId, text);
    return true;
  }

  // 13. РП-действия (реплаем)
  const rp = matchRpAction(rawText, hasReply);
  if (rp && replyUser) {
    const actor = formatMention(message.from);
    const target =
      String(replyUser.id) === String(message.from.id) ? 'себя' : formatMention(replyUser);
    const noteLine = rp.note ? `\n💬 <i>«${escapeHtml(rp.note)}»</i>` : '';
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `${rp.action.emoji} ${actor} ${rp.action.verb} ${target}!${noteLine}`,
    );
    return true;
  }

  return false;
}

/**
 * Обработчик интерактивных кнопок фан-команд (префикс `gfun:`).
 */
export async function handleGroupFunCallback(env, query) {
  const data = query.data || '';
  if (!data.startsWith('gfun:')) return false;

  const msg = query.message;
  const from = query.from;
  if (!msg || !from) {
    await answerCallbackQuery(env.BOT_TOKEN, query.id);
    return true;
  }

  const chatId = msg.chat.id;
  const msgId = msg.message_id;
  const kv = env.BOT_KV;
  const parts = data.split(':');
  const kind = parts[1];
  const decision = parts[2];
  const actorA = parts[3];
  const actorB = parts[4];

  if (kind === 'marry') {
    const clickerId = String(from.id);
    if (decision === 'yes' && clickerId !== String(actorB)) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Ответить согласием может только тот, кому сделали предложение.',
        show_alert: true,
      });
      return true;
    }
    if (decision === 'no' && clickerId !== String(actorB) && clickerId !== String(actorA)) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Эта кнопка только для участников предложения.',
        show_alert: true,
      });
      return true;
    }

    const roster = await getChatRoster(kv, chatId);
    const infoA = roster.find((u) => String(u.id) === String(actorA));
    const infoB =
      clickerId === String(actorB)
        ? { id: clickerId, name: formatPlainName(from) }
        : roster.find((u) => String(u.id) === String(actorB));
    const nameA = infoA?.name || `ID ${actorA}`;
    const nameB = infoB?.name || `ID ${actorB}`;

    if (decision === 'no') {
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
        blocks: [
          richTitle('heart', '💔', 'Предложение отклонено'),
          {
            type: 'paragraph',
            text:
              clickerId === String(actorA)
                ? `${nameA} передумал(а) и отозвал(а) предложение.`
                : `${nameB} отклонил(а) предложение от ${nameA}.`,
          },
        ],
      });
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Отклонено' });
      return true;
    }

    const marriages = await getMarriages(kv, chatId);
    if (findUserMarriage(marriages, actorA) || findUserMarriage(marriages, actorB)) {
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
        blocks: [
          richTitle('alert', '⚠️', 'Предложение уже неактуально'),
          { type: 'paragraph', text: 'Один из участников уже успел вступить в брак.' },
        ],
      });
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Уже в браке' });
      return true;
    }

    marriages.push({
      a: String(actorA),
      aName: nameA,
      b: String(actorB),
      bName: nameB,
      since: Date.now(),
    });
    await saveMarriages(kv, chatId, marriages);

    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('heart', '💍', 'Горько! Новый брак в беседе'),
        richTable([
          ['Пара', `${nameA} 💞 ${nameB}`],
          ['Статус', 'Официально вместе 🎉'],
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Поздравляем! 💍' });
    return true;
  }

  if (kind === 'duel') {
    const clickerId = String(from.id);
    if (decision === 'yes' && clickerId !== String(actorB)) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Принять вызов может только вызванный участник.',
        show_alert: true,
      });
      return true;
    }
    if (decision === 'no' && clickerId !== String(actorB) && clickerId !== String(actorA)) {
      await answerCallbackQuery(env.BOT_TOKEN, query.id, {
        text: 'Эта кнопка только для участников дуэли.',
        show_alert: true,
      });
      return true;
    }

    const roster = await getChatRoster(kv, chatId);
    const infoA = roster.find((u) => String(u.id) === String(actorA));
    const infoB =
      clickerId === String(actorB)
        ? { id: clickerId, name: formatPlainName(from) }
        : roster.find((u) => String(u.id) === String(actorB));
    const nameA = infoA?.name || `ID ${actorA}`;
    const nameB = infoB?.name || `ID ${actorB}`;

    if (decision === 'no') {
      await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
        blocks: [
          richTitle('shield', '🏳️', 'Дуэль отменена'),
          {
            type: 'paragraph',
            text:
              clickerId === String(actorA)
                ? `${nameA} забрал(а) вызов обратно.`
                : `${nameB} отказался(ась) от дуэли с ${nameA}.`,
          },
        ],
      });
      await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: 'Дуэль отменена' });
      return true;
    }

    const aWins = Math.random() < 0.5;
    const winner = aWins
      ? { id: String(actorA), name: nameA }
      : { id: String(actorB), name: nameB };
    const loser = aWins ? { id: String(actorB), name: nameB } : { id: String(actorA), name: nameA };

    const updatedKarma = await addKarma(kv, chatId, winner, 1);
    const scenario = pickRandom(DUEL_SCENARIOS);

    await editRichMessage(env.BOT_TOKEN, chatId, msgId, {
      blocks: [
        richTitle('sparkle', '⚔️', 'Итоги дуэли'),
        {
          type: 'paragraph',
          text: [
            '🏆 ',
            { type: 'bold', text: winner.name },
            ` ${scenario} `,
            { type: 'bold', text: loser.name },
            '!',
          ],
        },
        richTable([
          ['Победитель', `${winner.name} (+1 ⭐, всего ${updatedKarma.score})`],
          ['Проигравший', loser.name],
        ]),
      ],
    });
    await answerCallbackQuery(env.BOT_TOKEN, query.id, { text: `Победил(а) ${winner.name}!` });
    return true;
  }

  await answerCallbackQuery(env.BOT_TOKEN, query.id);
  return true;
}
