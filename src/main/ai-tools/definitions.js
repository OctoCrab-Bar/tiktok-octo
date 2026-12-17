'use strict';

const TOOL_DEFINITIONS = [
  {
    name: 'get_app_context',
    description:
      'Получить текущее состояние TikTok Octo: открытую страницу и видео (автор, описание, id, громкость, скорость), вкладки, чат, настройки, темы, косметику, установленные плагины и стикеры.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'tiktok_interact',
    description:
      'Взаимодействовать со страницей TikTok: поставить/убрать лайк (like, unlike, toggle_like), добавить/убрать избранное (favorite, unfavorite), подписаться/отписаться (follow, unfollow), открыть или прочитать комментарии (open_comments, read_comments), оставить комментарий (post_comment), скопировать ссылку на видео (copy_link), открыть профиль автора (open_author), прочитать элементы страницы (read_page), список роликов ленты/поиска/профиля (read_feed_items) и видимые субтитры (read_subtitles).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'like',
            'unlike',
            'toggle_like',
            'favorite',
            'unfavorite',
            'follow',
            'unfollow',
            'open_comments',
            'read_comments',
            'post_comment',
            'copy_link',
            'open_author',
            'read_page',
            'read_feed_items',
            'read_subtitles',
          ],
        },
        text: { type: 'string', description: 'Текст комментария для post_comment' },
        limit: {
          type: 'number',
          description: 'Сколько комментариев или роликов прочитать (1..30)',
        },
        inTab: { type: 'boolean', description: 'Открыть профиль автора в новой вкладке' },
      },
      required: ['action'],
    },
  },
  {
    name: 'tiktok_search',
    description: 'Выполнить поиск в TikTok по запросу (в текущей ленте или в новой вкладке).',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Поисковый запрос' },
        inTab: { type: 'boolean', description: 'Открыть поиск в новой мини-вкладке' },
      },
      required: ['query'],
    },
  },
  {
    name: 'tiktok_navigate',
    description:
      'Перейти в раздел TikTok (foryou, explore, following, friends, live, upload, profile, messages), на профиль пользователя (@username), по URL tiktok.com или назад/вперёд/обновить/домой.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['section', 'user', 'url', 'back', 'forward', 'reload', 'home'],
        },
        target: { type: 'string', description: 'Раздел или цель перехода' },
        username: { type: 'string', description: 'Ник TikTok без или с @ для action=user' },
        url: {
          type: 'string',
          description: 'URL внутри https://www.tiktok.com/... для action=url',
        },
        inTab: { type: 'boolean', description: 'Открыть в новой мини-вкладке' },
      },
      required: ['action'],
    },
  },
  {
    name: 'manage_tabs',
    description:
      'Управление мини-вкладками TikTok Octo: список, открыть, переключить, закрыть, вернуться в ленту.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'open', 'switch', 'close', 'return_feed', 'close_all'],
        },
        url: { type: 'string' },
        title: { type: 'string' },
        tabId: { type: 'string' },
      },
      required: ['action'],
    },
  },
  {
    name: 'control_player',
    description:
      'Управление плеером и лентой: следующее/предыдущее видео, пауза/плей, звук, громкость (0..200), скорость (0.5..3), перемотка (seek, rewind в секундах +/-), покадровый шаг, A-B цикл, улучшение/масштаб картинки, мини-строка, подсветка, весь экран, эквалайзер, повтор, PiP, субтитры, скриншот, GIF.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'next',
            'prev',
            'play_pause',
            'pause',
            'mute',
            'unmute',
            'set_volume',
            'set_speed',
            'seek',
            'rewind',
            'step_frame_prev',
            'step_frame_next',
            'ab_loop_a',
            'ab_loop_b',
            'ab_loop_clear',
            'picture_enhance',
            'picture_reset',
            'bar_only',
            'ambient_mode',
            'fullscreen',
            'set_loop',
            'toggle_pip',
            'set_fit',
            'set_equalizer',
            'toggle_subtitles',
            'screenshot',
            'export_gif',
          ],
        },
        value: {
          description:
            'Число или строковое значение для set_volume, set_speed, seek, rewind (+/- сек), set_loop, set_fit, set_equalizer',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'configure_settings',
    description:
      'Изменить настройки TikTok Octo: тему, AMOLED, палитру, косметические правила, язык интерфейса/сайта, масштаб, авто-пропуск рекламы, фокус-режим, таймер сна, фильтры, боковую панель, обход DPI, регион.',
    parameters: {
      type: 'object',
      properties: {
        themeMode: { type: 'string', enum: ['system', 'dark'] },
        themeAmoled: { type: 'boolean' },
        themePalette: { type: 'string' },
        themeRandomOnStart: { type: 'boolean' },
        cosmetics: {
          type: 'object',
          description: 'Карта ruleId -> boolean для косметических переключателей',
        },
        language: { type: 'string' },
        siteLanguage: { type: 'string' },
        uiScale: { type: 'number' },
        startMuted: { type: 'boolean' },
        loop: { type: 'boolean' },
        pauseOnBlur: { type: 'boolean' },
        feedKeys: { type: 'boolean' },
        idlePause: { type: 'number' },
        keepAwake: { type: 'boolean' },
        adsSkip: { type: 'boolean' },
        adsPip: { type: 'boolean' },
        focusEnabled: { type: 'boolean' },
        focusMinutes: { type: 'number' },
        focusBreak: { type: 'number' },
        sleepMinutes: { type: 'number' },
        sleepVideos: { type: 'number' },
        sleepFade: { type: 'boolean' },
        filtersEnabled: { type: 'boolean' },
        filterKeywords: { type: 'array', items: { type: 'string' } },
        filterHashtags: { type: 'array', items: { type: 'string' } },
        filterAuthors: { type: 'array', items: { type: 'string' } },
        hideLive: { type: 'boolean' },
        hidePhoto: { type: 'boolean' },
        sideNavCollapsed: { type: 'boolean' },
        topbarHidden: { type: 'boolean' },
        alwaysOnTop: { type: 'boolean' },
        closeToTray: { type: 'boolean' },
        lowSpecMode: { type: 'boolean' },
        feedTabs: { type: 'boolean' },
        dpiBypass: { type: 'boolean' },
        regionPreset: { type: 'string' },
        brightness: { type: 'number' },
        contrast: { type: 'number' },
        warmth: { type: 'number' },
        sharpness: { type: 'number' },
        subtitleSize: { type: 'number' },
        subtitleBackground: { type: 'boolean' },
        subtitleOutline: { type: 'boolean' },
        chatDock: { type: 'boolean' },
        chatCustomUi: { type: 'boolean' },
      },
    },
  },
  {
    name: 'customize_ui',
    description:
      'Покомпонентный редактор интерфейса самого приложения TikTok Octo (НЕ плагин!): список компонентов оболочки (list_components), изменение текста, цвета шрифта/фона/рамки, иконки, шрифта, размера и скрытия кнопок/панелей оболочки (set_component — например btnPanel для «Настройки», titlebar, brand, btnChat), сброс оформления (reset_component), свои кнопки в верхней полосе (list_topbar_buttons, add_topbar_button, update_topbar_button, remove_topbar_button), своя палитра цветов приложения (set_custom_theme), радужный перелив (set_rainbow_theme) и шрифт оболочки (set_ui_font).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'list_components',
            'set_component',
            'reset_component',
            'list_topbar_buttons',
            'add_topbar_button',
            'update_topbar_button',
            'remove_topbar_button',
            'set_custom_theme',
            'set_rainbow_theme',
            'set_ui_font',
          ],
        },
        query: { type: 'string', description: 'Поиск компонента для list_components' },
        page: { type: 'string', description: 'Фильтр страницы для list_components' },
        id: {
          type: 'string',
          description:
            'ID или имя компонента (btnPanel, titlebar, brand, "Настройки" и т. д.) либо id кнопки',
        },
        fgColor: {
          type: 'string',
          description:
            'Цвет текста/иконки (hex #FFD600 или название: жёлтый, красный и др., пусто/reset — сброс)',
        },
        bgColor: { type: 'string', description: 'Цвет фона компонента (hex или название цвета)' },
        borderColor: { type: 'string', description: 'Цвет рамки компонента' },
        label: { type: 'string', description: 'Текст/подпись компонента или своей кнопки' },
        tooltip: { type: 'string', description: 'Всплывающая подсказка' },
        iconType: { type: 'string', enum: ['default', 'preset', 'emoji', 'none'] },
        iconValue: { type: 'string' },
        fontPreset: {
          type: 'string',
          enum: [
            'inherit',
            'onest',
            'google-sans-medium',
            'inter',
            'system',
            'mono',
            'custom-name',
          ],
        },
        fontFamily: { type: 'string' },
        fontSize: { type: 'number' },
        fontWeight: { type: 'string', enum: ['', '400', '500', '600', '700'] },
        iconSize: { type: 'number' },
        radius: { type: 'number' },
        opacity: { type: 'number' },
        height: { type: 'number' },
        hidden: { type: 'boolean' },
        cmd: {
          type: 'string',
          description: 'Команда для add_topbar_button / update_topbar_button',
        },
        slot: { type: 'string', enum: ['nav', 'actions', 'tools', 'extra'] },
        payload: { description: 'Аргумент команды (например URL для openUrl)' },
        primary: { type: 'string' },
        secondary: { type: 'string' },
        tertiary: { type: 'string' },
        surface: { type: 'string' },
        text: { type: 'string' },
        enabled: { type: 'boolean', description: 'Включить/выключить радужное переливание' },
        hueFrom: { type: 'number' },
        hueTo: { type: 'number' },
        speed: { type: 'number' },
        preset: {
          type: 'string',
          enum: ['onest', 'google-sans-medium', 'inter', 'system', 'custom-name'],
        },
        family: { type: 'string', description: 'Название системного шрифта' },
      },
      required: ['action'],
    },
  },
  {
    name: 'download_current_video',
    description:
      'Скачать текущее видео TikTok в папку «Загрузки» (с учётом шаблона имён клиента). При audioOnly=true дополнительно извлечёт аудио.',
    parameters: {
      type: 'object',
      properties: {
        audioOnly: {
          type: 'boolean',
          description: 'Извлечь также MP3/M4A аудиодорожку через ffmpeg',
        },
      },
    },
  },
  {
    name: 'library_and_notes',
    description:
      'Добавить текущий ролик в библиотеку или «Посмотреть позже», прочитать библиотеку/историю или сохранить заметку об авторе.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'add_current',
            'add_queue',
            'list_library',
            'search_library',
            'list_history',
            'set_creator_note',
            'list_creator_notes',
            'open_library_item',
          ],
        },
        author: { type: 'string' },
        note: { type: 'string' },
        query: { type: 'string', description: 'Поиск по закладкам и заметкам для search_library' },
        tag: { type: 'string', description: 'Фильтр по тегу для search_library' },
        id: { type: 'string' },
        inTab: { type: 'boolean' },
      },
      required: ['action'],
    },
  },
  {
    name: 'inspect_visual',
    description:
      'Сделать и визуально посмотреть снимок текущей страницы TikTok или кадра видео (зрение Окти). Используй, когда пользователь спрашивает «что на экране / на видео», просит прочитать текст с картинки, оценить стиль/вёрстку или разобрать визуальную деталь.',
    parameters: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          enum: ['viewport', 'video_frame'],
          description: 'viewport — вся открытая страница, video_frame — кадр активного видео',
        },
      },
    },
  },
  {
    name: 'agent_memory',
    description:
      'Долговременная память Окти между диалогами и перезапусками: прочитать заметки (list), запомнить факт или предпочтение пользователя (save), удалить конкретную запись (delete) или очистить память (clear).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'save', 'delete', 'clear'],
        },
        text: { type: 'string', description: 'Краткий факт или предпочтение пользователя' },
        category: {
          type: 'string',
          description: 'Категория: style, interests, authors, workflow, general',
        },
        id: { type: 'string', description: 'ID записи памяти для delete' },
        query: { type: 'string', description: 'Фрагмент текста записи памяти для delete' },
      },
      required: ['action'],
    },
  },
  {
    name: 'watch_stats_and_downloads',
    description:
      'Статистика просмотров TikTok Octo (сколько времени и роликов сегодня/за неделю/по дням, топ авторов — get_stats) и управление списком загрузок (list_downloads, open_download, pause_download, resume_download, cancel_download, clear_finished_downloads).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'get_stats',
            'list_downloads',
            'open_download',
            'pause_download',
            'resume_download',
            'cancel_download',
            'clear_finished_downloads',
          ],
        },
        id: { type: 'string', description: 'ID загрузки' },
        query: { type: 'string', description: 'Часть имени файла для поиска загрузки' },
      },
      required: ['action'],
    },
  },
  {
    name: 'chat_action',
    description:
      'Работа с чатом TikTok: открыть/закрыть боковой чат, отправить текстовое сообщение, поделиться текущим видео или отправить стикер.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'open_panel',
            'close_panel',
            'send_message',
            'share_current_video',
            'send_sticker',
          ],
        },
        recipient: {
          type: 'string',
          description: 'Необязательно: ник или имя собеседника для поиска переписки',
        },
        text: { type: 'string', description: 'Текст сообщения или подпись к видео' },
        stickerId: { type: 'string', description: 'ID стикера' },
        query: { type: 'string', description: 'Поиск стикера по имени' },
      },
      required: ['action'],
    },
  },
  {
    name: 'app_actions',
    description:
      'Открыть разделы и окна TikTok Octo: менеджер загрузок, папку «Загрузки», библиотеку, статистику, менеджер плагинов, панель настроек или скопировать диагностику.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'open_downloads',
            'open_downloads_folder',
            'open_library',
            'open_stats',
            'open_plugins',
            'open_settings',
            'copy_diagnostics',
          ],
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'bundle_tools',
    description:
      'Сборки и каталог плагинов: получить список официальных плагинов каталога, палитр и косметики (list_catalog), установить плагин из каталога (install_from_catalog), собрать и применить готовую сборку из настроек и плагинов (apply_bundle), экспортировать один плагин в .octoplugin (export_plugin_package) или всю сборку в .zip (export_bundle) в папку «Загрузки».',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'list_catalog',
            'install_from_catalog',
            'apply_bundle',
            'export_plugin_package',
            'export_bundle',
          ],
        },
        id: { type: 'string', description: 'ID плагина' },
        name: { type: 'string', description: 'Название сборки' },
        enable: { type: 'boolean' },
        settings: {
          type: 'object',
          description: 'Объект настроек для apply_bundle (поля как в configure_settings)',
        },
        catalogPlugins: {
          type: 'array',
          items: { type: 'string' },
          description: 'ID официальных плагинов из каталога для установки и включения в сборку',
        },
        enablePlugins: {
          type: 'array',
          items: { type: 'string' },
          description: 'ID уже установленных плагинов, которые нужно включить',
        },
        disablePlugins: {
          type: 'array',
          items: { type: 'string' },
          description: 'ID плагинов, которые нужно выключить',
        },
        includePlugins: {
          type: 'array',
          items: { type: 'string' },
          description: 'Какие плагины включить в ZIP-архив при export_bundle',
        },
        exportToDownloads: {
          type: 'boolean',
          description: 'Также сохранить ZIP-архив сборки в папку «Загрузки» после apply_bundle',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'plugin_tools',
    description:
      'Работа с системой плагинов TikTok Octo (Plugin 2.0): получить документацию API (get_docs), список установленных плагинов (list), прочитать код плагина (read_files), проверить логи/статус выполнения (diagnose), создать или обновить плагин целиком (create_or_update), точечно пропатчить один файл существующего плагина без перезаписи остальных (patch_file), запустить кнопку/команду активного плагина (trigger_action), включить/выключить/удалить/изменить настройки (manage).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'get_docs',
            'list',
            'read_files',
            'diagnose',
            'create_or_update',
            'patch_file',
            'trigger_action',
            'manage',
          ],
        },
        id: { type: 'string', description: 'ID плагина' },
        updateExisting: {
          type: 'boolean',
          description: 'Обязательно true при обновлении уже существующего плагина по его id',
        },
        manifest: {
          type: 'object',
          description:
            'Содержимое plugin.json для create_or_update (id, name, version, description, main, permissions, contentScripts, settings и т.д.)',
        },
        files: {
          type: 'object',
          description:
            'Карта путь -> исходный код файлов плагина для create_or_update (например {"index.js": "...", "content.js": "..."})',
        },
        file: {
          type: 'string',
          description: 'Относительный путь файла плагина для patch_file (например "panel.js")',
        },
        edits: {
          type: 'array',
          description: 'Список точечных замен [{find, replace}] для patch_file',
          items: {
            type: 'object',
            properties: {
              find: { type: 'string' },
              replace: { type: 'string' },
            },
            required: ['find', 'replace'],
          },
        },
        content: {
          type: 'string',
          description: 'Полное новое содержимое одного файла для patch_file (альтернатива edits)',
        },
        manifestPatch: {
          type: 'object',
          description: 'Необязательные поля для обновления plugin.json при patch_file',
        },
        buttonId: { type: 'string', description: 'ID кнопки полосы плагина для trigger_action' },
        command: { type: 'string', description: 'ID команды плагина для trigger_action' },
        enable: {
          type: 'boolean',
          description: 'Включить плагин сразу после установки (по умолчанию true)',
        },
        op: {
          type: 'string',
          enum: ['enable', 'disable', 'toggle', 'set_setting', 'remove'],
          description: 'Операция для action=manage',
        },
        settingKey: { type: 'string' },
        settingValue: {},
      },
      required: ['action'],
    },
  },
];

module.exports = { TOOL_DEFINITIONS };
