/**
 * Custom Emoji ID из пака tiktok_octo_ui_by_tt_octo_bot
 * и расширенного анимированного пака TikTokOcto (t.me/addemoji/TikTokOcto).
 */
export const UI_EMOJI = {
  sparkle: '4927238133247904195',
  download: '4924830237142812787',
  heart: '4927430071041395129',
  star: '4927004761904908908',
  chat: '4924966469210474860',
  link: '4925173005597807682',
  docs: '4927415489627424477',
  plugin: '4927439657408399861',
  bell: '4926994475458234345',
  home: '4927092559626374073',
  check: '4924925370668419334',
  lock: '4924965837850282144',
  key: '4927172733780887615',
  code: '4927083492950411792',
  globe: '4927302901354727774',
  alert: '4927249497731368921',
  palette: '4927466874616154554',
  branch: '4927020666168805167',
  bug: '4925162843705182141',
  rocket: '4927363189810661562',
  shield: '4927264517232003782',
  handshake: '4927031472306522300',
  megaphone: '4927207913858008903',
  lightbulb: '4922535483361200150',
  clock: '4922667205713201418',
  calendar: '4920437052534689273',
  chart: '4922855797727168269',
  coin: '4922789431892510588',
  backpack: '4922824435875973101',
  pin: '4922464328638007154',
  wave: '4922549295976025230',
  apple: '4922576590493191177',
  swords: '4922538562852751474',
  gamepad: '4920521074979902305',
  coffee: '4920382085543233914',
  hourglass: '4922623581730377082',
  folder: '4920223193228118287',
  send: '4920265404166703092',
  users: '4920477176119167345',
  smile: '4920526929020323823',
  clap: '4920286015714757243',
  party: '4920649017760680587',
  medal: '4920530511023048496',
  trophy: '4920742785486686452',
  gem: '4922957807495417220',
  crown: '4920674276463347589',
  sliders: '4920271593214577064',
  music: '4920308259350383179',
  play: '4920332001929595161',
  camera: '4920635437074090235',
  eye: '4920558312346355882',
  layers: '4920601657156306831',
  cloud: '4920738799757035607',
  database: '4922520468155533265',
  monitor: '4920420310752168710',
  wrench: '4920216836676519926',
  cpu: '4920630102724708470',
  terminal: '4917958156325226878',
  gear: '4918395259441907536',
  bolt: '4918139004513160834',
  wand: '4918065491852921198',
  fire: '4918479376376399732',
  thumbs_up: '4918474441458977786',
};

/**
 * Соответствие имени иконки из src/main/badges.json -> { key, fallback }.
 */
export const BADGE_ICON_MAP = {
  '01_code_brackets': { key: 'code', fallback: '💻' },
  '03_bug_radar': { key: 'bug', fallback: '🐛' },
  '05_puzzle_module': { key: 'plugin', fallback: '🧩' },
  '06_rocket_launch': { key: 'rocket', fallback: '🚀' },
  '09_heart_pulse': { key: 'heart', fallback: '🤍' },
  '11_star_shine': { key: 'star', fallback: '⭐' },
  '12_sparkle_burst': { key: 'sparkle', fallback: '✨' },
  '14_shield_check': { key: 'shield', fallback: '🛡️' },
  '15_check_pill': { key: 'check', fallback: '✅' },
  '19_megaphone_news': { key: 'megaphone', fallback: '📢' },
  '20_handshake_collab': { key: 'handshake', fallback: '🤝' },
  '22_git_branch': { key: 'branch', fallback: '🌿' },
  '29_palette_brush': { key: 'palette', fallback: '🎨' },
  '45_globe_web': { key: 'globe', fallback: '🌐' },
  '16_alert_triangle': { key: 'alert', fallback: '⚠️' },
  '27_key_access': { key: 'key', fallback: '🔑' },
  '28_lock_secure': { key: 'lock', fallback: '🔒' },
};

/**
 * Полный каталог 50 встроенных клиентских иконок из src/main/badge-icons.js.
 */
export const ALL_BADGE_ICONS = [
  { id: '01_code_brackets', label: 'Код', fallback: '💻', uiKey: 'code' },
  { id: '02_terminal_window', label: 'Терминал', fallback: '🖥️', uiKey: 'terminal' },
  { id: '03_bug_radar', label: 'Баг-радар', fallback: '🐛', uiKey: 'bug' },
  { id: '04_gear_cog', label: 'Шестерня', fallback: '⚙️', uiKey: 'gear' },
  { id: '05_puzzle_module', label: 'Плагин', fallback: '🧩', uiKey: 'plugin' },
  { id: '06_rocket_launch', label: 'Ракета', fallback: '🚀', uiKey: 'rocket' },
  { id: '07_terminal_bolt', label: 'Молния', fallback: '⚡', uiKey: 'bolt' },
  { id: '08_magic_wand', label: 'Палочка', fallback: '🪄', uiKey: 'wand' },
  { id: '09_heart_pulse', label: 'Сердце', fallback: '🤍', uiKey: 'heart' },
  { id: '10_fire_streak', label: 'Огонь', fallback: '🔥', uiKey: 'fire' },
  { id: '11_star_shine', label: 'Звезда', fallback: '⭐', uiKey: 'star' },
  { id: '12_sparkle_burst', label: 'Искра', fallback: '✨', uiKey: 'sparkle' },
  { id: '13_thumbs_up', label: 'Лайк', fallback: '👍', uiKey: 'thumbs_up' },
  { id: '14_shield_check', label: 'Щит', fallback: '🛡️', uiKey: 'shield' },
  { id: '15_check_pill', label: 'Галочка', fallback: '✅', uiKey: 'check' },
  { id: '16_alert_triangle', label: 'Внимание', fallback: '⚠️', uiKey: 'alert' },
  { id: '17_bell_notify', label: 'Колокол', fallback: '🔔', uiKey: 'bell' },
  { id: '18_chat_typing', label: 'Чат', fallback: '💬', uiKey: 'chat' },
  { id: '19_megaphone_news', label: 'Рупор', fallback: '📢', uiKey: 'megaphone' },
  { id: '20_handshake_collab', label: 'Помощник', fallback: '🤝', uiKey: 'handshake' },
  { id: '21_cpu_chip', label: 'Чип', fallback: '🧠', uiKey: 'cpu' },
  { id: '22_git_branch', label: 'Ветка Git', fallback: '🌿', uiKey: 'branch' },
  { id: '23_wrench_build', label: 'Ключ-ремонт', fallback: '🔧', uiKey: 'wrench' },
  { id: '24_terminal_display', label: 'Монитор', fallback: '🖥️', uiKey: 'monitor' },
  { id: '25_database_stack', label: 'База', fallback: '🗄️', uiKey: 'database' },
  { id: '26_cloud_sync', label: 'Облако', fallback: '☁️', uiKey: 'cloud' },
  { id: '27_key_access', label: 'Ключ', fallback: '🔑', uiKey: 'key' },
  { id: '28_lock_secure', label: 'Замок', fallback: '🔒', uiKey: 'lock' },
  { id: '29_palette_brush', label: 'Палитра', fallback: '🎨', uiKey: 'palette' },
  { id: '30_layers_stack', label: 'Слои', fallback: '🗂️', uiKey: 'layers' },
  { id: '31_eye_preview', label: 'Глаз', fallback: '👁️', uiKey: 'eye' },
  { id: '32_camera_snap', label: 'Камера', fallback: '📷', uiKey: 'camera' },
  { id: '33_play_capsule', label: 'Плеер', fallback: '▶️', uiKey: 'play' },
  { id: '34_music_note', label: 'Нота', fallback: '🎵', uiKey: 'music' },
  { id: '35_sliders_tune', label: 'Слайдеры', fallback: '🎛️', uiKey: 'sliders' },
  { id: '36_crown_pro', label: 'Корона', fallback: '👑', uiKey: 'crown' },
  { id: '37_gem_diamond', label: 'Кристалл', fallback: '💎', uiKey: 'gem' },
  { id: '38_trophy_winner', label: 'Кубок', fallback: '🏆', uiKey: 'trophy' },
  { id: '39_medal_award', label: 'Медаль', fallback: '🏅', uiKey: 'medal' },
  { id: '40_party_popper', label: 'Хлопушка', fallback: '🎉', uiKey: 'party' },
  { id: '41_clap_hands', label: 'Аплодисменты', fallback: '👏', uiKey: 'clap' },
  { id: '42_smile_wink', label: 'Подмиг', fallback: '😉', uiKey: 'smile' },
  { id: '43_people_team', label: 'Команда', fallback: '👥', uiKey: 'users' },
  { id: '44_paper_plane', label: 'Самолёт', fallback: '✈️', uiKey: 'send' },
  { id: '45_globe_web', label: 'Глобус', fallback: '🌐', uiKey: 'globe' },
  { id: '46_link_chain', label: 'Ссылка', fallback: '🔗', uiKey: 'link' },
  { id: '47_book_docs', label: 'Книга', fallback: '📖', uiKey: 'docs' },
  { id: '48_folder_pack', label: 'Папка', fallback: '📁', uiKey: 'folder' },
  { id: '49_hourglass_soon', label: 'Песочные', fallback: '⏳', uiKey: 'hourglass' },
  { id: '50_coffee_chill', label: 'Кофе', fallback: '☕', uiKey: 'coffee' },
];

export const BADGE_ICON_LABELS = Object.fromEntries(ALL_BADGE_ICONS.map((i) => [i.id, i.label]));

export function getBadgeIconMeta(iconId) {
  return ALL_BADGE_ICONS.find((i) => i.id === iconId) || null;
}

/**
 * Находит имя иконки (например, '01_code_brackets') по Telegram custom_emoji_id.
 */
export function findBadgeIconByCustomEmojiId(customEmojiId) {
  if (!customEmojiId) return null;
  for (const [iconName, meta] of Object.entries(BADGE_ICON_MAP)) {
    if (UI_EMOJI[meta.key] === String(customEmojiId)) {
      return iconName;
    }
  }
  return null;
}

export function resolveBadgeEmojiNode(iconName, defaultKey = 'star', defaultFallback = '⭐') {
  const spec = iconName ? BADGE_ICON_MAP[iconName] : null;
  if (spec) {
    const id = UI_EMOJI[spec.key];
    if (!id) return spec.fallback;
    return {
      type: 'custom_emoji',
      custom_emoji_id: id,
      alternative_text: spec.fallback,
    };
  }
  const full = iconName ? getBadgeIconMeta(iconName) : null;
  if (full) {
    if (full.uiKey && UI_EMOJI[full.uiKey]) {
      return {
        type: 'custom_emoji',
        custom_emoji_id: UI_EMOJI[full.uiKey],
        alternative_text: full.fallback,
      };
    }
    return full.fallback;
  }
  const id = UI_EMOJI[defaultKey];
  if (!id) return defaultFallback;
  return {
    type: 'custom_emoji',
    custom_emoji_id: id,
    alternative_text: defaultFallback,
  };
}

export function tgEmoji(key, fallback = '✨') {
  const id = UI_EMOJI[key];
  if (!id) return fallback;
  return `<tg-emoji emoji-id="${id}">${fallback}</tg-emoji>`;
}
