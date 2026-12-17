/* Справочник по TikTok Octo: 6 разделов документации на русском и английском.
   Все факты, команды и пути сверяются с README.ru.md, docs/plugins/README.md
   и docs/plugins/PUBLISHING.md. */
(function docsData() {
  'use strict';

  const REPO_DOC = 'https://github.com/octomood/tiktok-octo/blob/main';

  window.OCTO_DOCS = [
    {
      id: 'quickstart',
      icon: 'rocket_launch',
      ru: {
        nav: 'Быстрый старт и установка',
        badge: 'Установка и запуск',
        title: 'Быстрый старт и установка',
        lead: 'Собранные пакеты для всех трёх систем, запуск из исходников и особенности Wayland / VA-API / Gatekeeper.',
        url: `${REPO_DOC}/README.ru.md#%D0%B1%D1%8B%D1%81%D1%82%D1%80%D1%8B%D0%B9-%D1%81%D1%82%D0%B0%D1%80%D1%82`,
        blocks: [
          {
            title: 'Платформы и форматы',
            items: [
              'Windows: NSIS-установщик (.exe) с автообновлением и ярлыком в «Пуске», либо Portable .exe без установки.',
              'Linux: AppImage (универсальный файл с автообновлением), пакет .deb для Debian / Ubuntu / Mint или .rpm для Fedora / openSUSE; в репозитории также есть манифесты AUR и Flatpak.',
              'macOS: Universal DMG (Intel + Apple Silicon) или ZIP. Перед первым запуском снимите карантин Gatekeeper командой ниже.',
            ],
            code: 'xattr -dr com.apple.quarantine "/Applications/TikTok Octo.app"',
          },
          {
            title: 'Wayland и аппаратный декодер Linux',
            items: [
              'Под Wayland композитор сам задаёт позицию и размер окна (и мини-плеера), а глобальные медиа-клавиши зависят от системного портала.',
              'Веб-плеер TikTok отдаёт H.264 до 540p, а HD-потоки в H.265. На Linux переключатель «Аппаратный декодер» (VA-API) в разделе «Плеер» включает HEVC после перезапуска.',
            ],
          },
          {
            title: 'Запуск из исходников',
            items: [
              'Требуется Node.js 20+. На npm 12+ install-скрипты блокируются, поэтому бинарник Electron ставится явной командой.',
            ],
            code: 'git clone https://github.com/octomood/tiktok-octo.git\ncd tiktok-octo && npm ci\nnode node_modules/electron/install.js\nnpm start',
          },
        ],
      },
      en: {
        nav: 'Quick start & install',
        badge: 'Install & launch',
        title: 'Quick start & installation',
        lead: 'Prebuilt packages for Windows, macOS and Linux, running from source, and Wayland / VA-API / Gatekeeper notes.',
        url: `${REPO_DOC}/README.md#quick-start`,
        blocks: [
          {
            title: 'Platforms and packages',
            items: [
              'Windows: NSIS installer (.exe) with auto-updates and Start Menu shortcut, or a single Portable .exe.',
              'Linux: universal AppImage with auto-updates, .deb for Debian / Ubuntu / Mint, or .rpm for Fedora / openSUSE. AUR and Flatpak manifests are also included in the repo.',
              'macOS: Universal DMG (Intel + Apple Silicon) or ZIP. Unsigned builds require clearing the Gatekeeper quarantine flag:',
            ],
            code: 'xattr -dr com.apple.quarantine "/Applications/TikTok Octo.app"',
          },
          {
            title: 'Wayland & Linux hardware decoding',
            items: [
              'On Wayland the compositor controls window and mini-player placement, and global media keys depend on the desktop portal.',
              'TikTok web serves H.264 up to 540p and HD variants in H.265. On Linux, toggle Hardware decoder (VA-API) in Player settings and restart.',
            ],
          },
          {
            title: 'Run from source',
            items: [
              'Requires Node.js 20+. npm 12+ blocks install scripts, so fetch the Electron binary explicitly before starting.',
            ],
            code: 'git clone https://github.com/octomood/tiktok-octo.git\ncd tiktok-octo && npm ci\nnode node_modules/electron/install.js\nnpm start',
          },
        ],
      },
    },
    {
      id: 'player',
      icon: 'smart_display',
      ru: {
        nav: 'Плеер, чат и медиа',
        badge: 'Воспроизведение и библиотека',
        title: 'Плеер, чат и медиатека',
        lead: 'Мини-плеер поверх окон, покадровый шаг, цикл A–B, боковой чат со стикерами, загрузки и локальный архив.',
        url: `${REPO_DOC}/README.ru.md#%D0%BE%D0%B1%D0%BE%D0%BB%D0%BE%D1%87%D0%BA%D0%B0-%D0%BF%D0%BB%D0%B5%D0%B5%D1%80-%D0%B8-%D0%BF%D1%80%D0%BE%D1%81%D0%BC%D0%BE%D1%82%D1%80`,
        blocks: [
          {
            title: 'Плеер, звук и режимы фокуса',
            items: [
              'Громкость 0–200 %, эквалайзер («речь» / «музыка») и моно для одного наушника через Web Audio, плюс выбор аудиовыхода.',
              'Покадровый шаг на паузе (, / .), цикл отрезка A–B, закрепление скорости и настройки яркости / контраста / резкости и субтитров.',
              'Таймер сна (15/30/60 мин, до конца ролика или N видео с затуханием), Focus mode с перерывами и режим «Амбиент» для второго монитора.',
            ],
          },
          {
            title: 'Чат сбоку и стикеры',
            items: [
              'Панель «Сообщения» (Ctrl+Shift+C) поджимает ленту и запоминает ширину, пока видео продолжает играть; двойной клик открывает полный экран.',
              'Свои стикеры (PNG / GIF / WebP до 8 МБ) отправляются как фото в открытый чат, а быстрые ответы вставляются из палитры команд (Ctrl+K).',
            ],
          },
          {
            title: 'Загрузки, снимки и архив',
            items: [
              'Сохранение роликов по шаблону {author}-{date}-{title} в папку автора, извлечение аудио (через системный ffmpeg), снимки с аннотациями и локальный GIF (до 10 с / 60 кадров).',
              'Закладки с таймкодом, очередь «посмотреть позже», история просмотров с поиском, заметки к авторам и экспорт в единый ZIP «Мой архив».',
            ],
          },
        ],
      },
      en: {
        nav: 'Player, chat & media',
        badge: 'Playback & library',
        title: 'Player, chat and media tools',
        lead: 'Always-on-top mini player, frame stepping, A–B loop, side chat with stickers, templated downloads and local archive.',
        url: `${REPO_DOC}/README.md#shell-player-and-viewing`,
        blocks: [
          {
            title: 'Player, audio & focus modes',
            items: [
              'Volume 0–200%, speech/music equalizer and mono mode via Web Audio, plus audio output device selection.',
              'Frame stepping while paused (, / .), A–B loop, persistent playback speed, brightness/contrast/sharpness filters and subtitle styling.',
              'Sleep timer (15/30/60 min, end of video or N videos with fade-out), Focus mode with breaks, and Ambient mode for a second monitor.',
            ],
          },
          {
            title: 'Side chat & custom stickers',
            items: [
              'Messages panel (Ctrl+Shift+C) squeezes the feed and remembers width while playback continues; double-click opens full messages.',
              'Send custom PNG / GIF / WebP stickers (up to 8 MB) into open chats and insert quick reply templates from the Command Palette (Ctrl+K).',
            ],
          },
          {
            title: 'Downloads, snapshots & archive',
            items: [
              'Save videos with templates like {author}-{date}-{title}, extract audio (requires ffmpeg in PATH), annotate frame snapshots and export local GIFs (up to 10 s / 60 frames).',
              'Timecoded bookmarks, Watch Later queue, searchable watch history, author notes and a single “My archive” ZIP export.',
            ],
          },
        ],
      },
    },
    {
      id: 'appearance',
      icon: 'palette',
      ru: {
        nav: 'Внешний вид и MD3',
        badge: 'Темы и кастомизация',
        title: 'Внешний вид и Material 3 Expressive',
        lead: '20 готовых палитр, генератор своей темы, скин для самого tiktok.com, редактор каждого компонента и бейджи сообщества.',
        url: `${REPO_DOC}/README.ru.md#material-design-3-expressive-%D0%B8-%D0%B2%D0%BD%D0%B5%D1%88%D0%BD%D0%B8%D0%B9-%D0%B2%D0%B8%D0%B4`,
        blocks: [
          {
            title: '20 палитр, свой цвет и AMOLED',
            items: [
              'Фирменная «Лаванда Octo», ещё 19 схем MD3, чисто чёрный AMOLED-режим, свой конструктор цветов с автогармонией и экспериментальное переливание оттенков.',
              'Тёмная, светлая и системная тема синхронизируются между полосой заголовка, окном настроек, дочерними окнами и сайтом.',
            ],
          },
          {
            title: 'Скин MD3 на tiktok.com и редактор',
            items: [
              'Кнопки, вкладки, боковое меню, поиск, комментарии, чат и модалки сайта перекрашиваются в выбранную палитру (отключается одним тумблером в «Косметике»).',
              'В «Настройки → Внешний вид → Компоненты» можно скрывать встроенные кнопки, добавлять свои на верхнюю полосу и менять цвета, шрифты, иконки и скругления любого элемента.',
            ],
          },
          {
            title: 'Шрифты и бейджи сообщества',
            items: [
              'Google Sans Medium по умолчанию в оболочке, выбор системного шрифта или загрузка собственного файла .ttf / .otf / .woff / .woff2.',
              'Анимированные векторные бейджи MD3 у ников синхронизируются из src/main/badges.json; клик по значку открывает карточку роли.',
            ],
          },
        ],
      },
      en: {
        nav: 'Appearance & MD3',
        badge: 'Themes & customization',
        title: 'Appearance & Material 3 Expressive',
        lead: '20 palettes, custom color builder, MD3 site skin on tiktok.com, per-component editor and community badges.',
        url: `${REPO_DOC}/README.md#material-design-3-expressive-and-appearance`,
        blocks: [
          {
            title: '20 palettes, custom colors & AMOLED',
            items: [
              'Signature Octo Lavender plus 19 MD3 schemes, pure black AMOLED mode, custom palette builder with auto-harmony and experimental color cycling.',
              'Dark, light and system themes stay in sync across the 52 px title bar, Settings, child windows and the web view.',
            ],
          },
          {
            title: 'MD3 skin on tiktok.com & editor',
            items: [
              'Buttons, tabs, sidebar, search, comments, chat and modals are restyled to match your active palette (toggleable in Cosmetics).',
              'In Settings → Appearance → Components, hide built-in buttons, add custom actions to the title bar, or customize any UI element’s icon, color, font and radius.',
            ],
          },
          {
            title: 'Custom fonts & community badges',
            items: [
              'Google Sans Medium by default for the shell, plus any system font or local .ttf / .otf / .woff / .woff2 font file.',
              'Animated vector MD3 badges next to usernames sync from src/main/badges.json and open a role card on click.',
            ],
          },
        ],
      },
    },
    {
      id: 'network',
      icon: 'shield_lock',
      ru: {
        nav: 'Регион, прокси и приватность',
        badge: 'Сеть и безопасность',
        title: 'Регион, прокси, обход DPI и приватность',
        lead: '230 пресетов страны, маршрутизация через ваш SOCKS5/HTTP-прокси, локальное хранение без телеметрии и 8 автокопий настроек.',
        url: `${REPO_DOC}/README.ru.md#%D1%80%D0%B5%D0%B3%D0%B8%D0%BE%D0%BD-%D0%B8-%D0%BF%D1%80%D0%BE%D0%BA%D1%81%D0%B8`,
        blocks: [
          {
            title: 'Регион, прокси и обход DPI',
            items: [
              '230 стран и территорий: приводят Accept-Language, navigator.language, часовой пояс и геолокацию браузера в соответствие выбранной стране.',
              'Свой SOCKS5 / HTTP-прокси с автопоиском локального VPN-прокси и тестом задержки. Без прокси или VPN ваш настоящий IP остаётся прежним.',
              'Экспериментальный обход DPI (DoH + фрагментация TLS ClientHello внутри SNI) и поддержка 12 языков интерфейса, включая RTL-арабский.',
            ],
          },
          {
            title: 'Приватность и отказоустойчивость',
            items: [
              'Вход происходит только на официальном tiktok.com; приложение не парсит приватные API и не обходит подписи.',
              'Прозрачный просмотр размера кэша и локальных данных с точечным удалением, 8 ежедневных автокопий и экспорт/импорт настроек JSON без cookies и паролей.',
              'Подробный журнал событий автоматически вырезает токены, cookies и переписку перед сохранением или экспортом диагностики.',
            ],
          },
        ],
      },
      en: {
        nav: 'Region, proxy & privacy',
        badge: 'Network & privacy',
        title: 'Region presets, proxy, DPI & privacy',
        lead: '230 country presets, your own SOCKS5/HTTP proxy, zero telemetry, clean logs and 8 daily automatic settings backups.',
        url: `${REPO_DOC}/README.md#region-and-proxy`,
        blocks: [
          {
            title: 'Region, proxy & DPI bypass',
            items: [
              '230 countries and territories aligning Accept-Language, navigator.language, timezone and browser geolocation.',
              'Custom SOCKS5 / HTTP proxy with local VPN proxy discovery and latency testing. Without a proxy or VPN, your real IP is unchanged.',
              'Experimental DPI bypass (DoH + TLS SNI splitting) and 12 interface languages including RTL Arabic.',
            ],
          },
          {
            title: 'Privacy & resilience',
            items: [
              'Sign-in happens directly on tiktok.com; no private endpoints, scraping or signature spoofing.',
              'Transparent local storage breakdown with per-item deletion, 8 daily automatic backups and JSON settings export without cookies or passwords.',
              'Event logs sanitize tokens, cookies and chat contents automatically before display or export.',
            ],
          },
        ],
      },
    },
    {
      id: 'plugins-api',
      icon: 'code',
      ru: {
        nav: 'API плагинов (window.octo)',
        badge: 'Документация разработчика',
        title: 'Разработка плагинов и API octo.*',
        lead: 'Плагины работают в изолированной песочнице без Node и ФС, получая доступ только к разрешённым методам window.octo.',
        url: `${REPO_DOC}/docs/plugins/README.md`,
        blocks: [
          {
            title: 'SDK, hot reload и сборка пакета',
            items: [
              'Шаблон, локальный hot reload при сохранении файлов и упаковка в .octoplugin выполняются встроенными npm-скриптами.',
            ],
            code: 'npm run plugin:new -- my-plugin\nnpm run plugin:dev -- ./my-plugin\nnpm run plugin:pack',
          },
          {
            title: 'Жизненный цикл и основные API',
            items: [
              'События: octo.onActivate, octo.onDeactivate (до 800 мс на уборку), octo.onPageReady, octo.onPageNavigate, octo.onVideoChange, octo.onSettingsChange.',
              'Интерфейс и интеграции: octo.commands, octo.ui.window (песочные HTML-окна) / toolbar / panelRow / overlay, library, notes, history, capture.frame, playback (до 200%, EQ, picture).',
              'Страница, загрузки и сеть: downloads.download/save (до 1 ГБ/128 МБ с проверкой MIME и magic bytes), page.getResources (page:network), session.fetch (page:session), page.run + octoBridge, storage (8 МБ), assets, net.fetch (32 МБ).',
            ],
          },
          {
            title: 'Пример минимального плагина',
            items: [
              'Все разрешения объявляются в plugin.json (permissions) и показываются пользователю в менеджере Ctrl+Shift+E до установки.',
            ],
            code: "octo.onActivate(async () => {\n  await octo.commands.add({\n    id: 'half-speed',\n    title: 'Скорость 0.5×',\n    run: () => octo.playback.setSpeed(0.5),\n  });\n});",
          },
        ],
      },
      en: {
        nav: 'Plugin API (window.octo)',
        badge: 'Developer documentation',
        title: 'Plugin development & octo.* API',
        lead: 'Plugins run in an isolated sandbox without Node or filesystem access, using only declared permissions on window.octo.',
        url: `${REPO_DOC}/docs/plugins/README.md`,
        blocks: [
          {
            title: 'SDK, hot reload & packaging',
            items: [
              'Scaffold a plugin, run with hot reload on file changes and pack a .octoplugin archive using the repo scripts.',
            ],
            code: 'npm run plugin:new -- my-plugin\nnpm run plugin:dev -- ./my-plugin\nnpm run plugin:pack',
          },
          {
            title: 'Lifecycle & core namespaces',
            items: [
              'Events: octo.onActivate, octo.onDeactivate (800 ms cleanup window), octo.onPageReady, octo.onPageNavigate, octo.onVideoChange, octo.onSettingsChange.',
              'UI & integrations: octo.commands, octo.ui.window (sandboxed HTML panels) / toolbar / panelRow / overlay, library, notes, history, capture.frame, playback (up to 200%, EQ, picture).',
              'Page, downloads & networking: downloads.download/save (1 GB/128 MB with MIME & magic-byte checks), page.getResources (page:network), session.fetch (page:session), page.run + octoBridge, storage (8 MB), assets, net.fetch (32 MB).',
            ],
          },
          {
            title: 'Minimal plugin example',
            items: [
              'Every capability must be declared in plugin.json and is displayed to the user in the plugin manager (Ctrl+Shift+E) before install.',
            ],
            code: "octo.onActivate(async () => {\n  await octo.commands.add({\n    id: 'half-speed',\n    title: '0.5× speed',\n    run: () => octo.playback.setSpeed(0.5),\n  });\n});",
          },
        ],
      },
    },
    {
      id: 'plugins-publish',
      icon: 'verified_user',
      ru: {
        nav: 'Публикация и безопасность',
        badge: 'Правила и подписи',
        title: 'Публикация и безопасность плагинов',
        lead: 'Требования к публикации в Telegram-канале @octo_plugins, статический аудит и подпись Ed25519 для официального статуса.',
        url: `${REPO_DOC}/docs/plugins/PUBLISHING.md`,
        blocks: [
          {
            title: 'Обязательные требования к пакету',
            items: [
              'Открытый публичный репозиторий в поле source, совпадающий с кодом внутри пакета, SPDX-лицензия (MIT, Apache-2.0 и др.) и файл LICENSE.',
              'Только JavaScript, статические ресурсы и песочные HTML-панели для ui:window (без inline-скриптов): запрещены .node, .so, .dll, .exe, .wasm, .py, .sh и .jar, а также Worker.',
              'Перед установкой менеджер выполняет статический аудит AST, проверяет квоты и целостность файлов, а при отключении очищает команды и CSS.',
            ],
          },
          {
            title: 'Подпись Ed25519 и обновления',
            items: [
              'Издатель подписывает пакет ключом TikTok Octo (OCTO-SIGNATURE.json с id, version и хэшами файлов) для метки «официальный».',
              'Автообновлений у плагинов нет: новые версии публикуются в канале t.me/octo_plugins и устанавливаются файлом с сохранением хранилища octo.storage.',
            ],
            code: 'npm run plugin:verify',
          },
        ],
      },
      en: {
        nav: 'Publishing & security',
        badge: 'Rules & signatures',
        title: 'Plugin publishing & security model',
        lead: 'Requirements for publishing in @octo_plugins, static AST auditing and Ed25519 signatures for official badges.',
        url: `${REPO_DOC}/docs/plugins/PUBLISHING.md`,
        blocks: [
          {
            title: 'Mandatory package rules',
            items: [
              'Public source repository URL matching the packaged code, valid SPDX identifier in plugin.json and a LICENSE file inside the archive.',
              'JavaScript, static assets and sandboxed HTML panels for ui:window (no inline scripts): native binaries (.node, .so, .dll, .exe), WebAssembly, Python/shell scripts, JARs and Workers are forbidden.',
              'Before installation, the manager runs a static AST audit, verifies file quotas and hashes, and tracks runtime permissions.',
            ],
          },
          {
            title: 'Ed25519 signatures & updates',
            items: [
              'Channel maintainers sign verified packages with the TikTok Octo Ed25519 key (OCTO-SIGNATURE.json) to grant the “official” badge.',
              'Plugins have no background auto-updates: new versions ship in t.me/octo_plugins and install from .octoplugin while preserving octo.storage.',
            ],
            code: 'npm run plugin:verify',
          },
        ],
      },
    },
  ];
})();
