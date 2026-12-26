export const OCTO_PLUGINS_SKILL_MD = `---
name: tiktok-octo-plugins
description: Создание, отладка и упаковка плагинов для десктоп-клиента TikTok Octo (Plugins 2.0 / API v1) на базе изолированного API window.octo, octoBridge и octoPanel.
---

# Плагины TikTok Octo (Plugins 2.0) — инструкция для ИИ-ассистента

Плагин — это ZIP с расширением \`.octoplugin\`: манифест \`plugin.json\` и JavaScript. Поддерживается установка из файла, Drag & Drop, из каталога и **по URL / GitHub** (\`owner/repo\`, прямая ссылка на \`.octoplugin\` или \`feed.json\`).

## 1. Архитектура и рантайм

- **Хост-окно плагина**: скрытый песочный \`BrowserWindow\` (\`sandbox: true\`, \`contextIsolation: true\`), без Node.js, \`require\`, \`process\` и прямой ФС. Работают локальный WebAssembly (\`'wasm-unsafe-eval'\`), Web Workers (\`worker-src 'self' blob:\`) и локальный \`fetch(octo.assets.url(...))\` / \`fetch(octo.files.url(...))\` / \`blob:\` / \`data:\`. Вся внешняя HTTP/HTTPS/WS-сеть заблокирована на уровне сессии — используйте \`octo.net\`.
- **Точка входа (\`main\`)**: классический скрипт (\`.js\`) или ES-модуль (\`.mjs\` либо \`"module": true\` в \`plugin.json\`, только относительные импорты \`./\`).
- **Мир страницы и мини-вкладок (\`page:script\`)**: изолированный мир Chromium на страницах TikTok и мини-вкладках (\`target: 'active' | 'feed' | 'chat' | { tabId }\`). Общий DOM с сайтом, собственный CSP (\`default-src 'none'\`, без \`eval\` и прямого \`fetch\`), cookies и storage сайта закрыты; связь с хостом через \`octoBridge\`.
- **Песочные HTML-панели (\`ui:window\`)**: \`octo-plugin://<id>/<file>.html\` для окон (\`octo.ui.window\`), боковых панелей (\`octo.ui.sidebar\`) и поповеров (\`octo.ui.popover\`). Доступен глобальный мост \`window.octoPanel\`, внешние \`<script src="..."></script>\` (CSP \`script-src 'self' 'wasm-unsafe-eval'\`), локальные WASM/Workers и опциональная тема MD3 \`<link rel="stylesheet" href="__octo_ui.css" />\`.

## 2. Структура пакета и форматы

\`\`\`text
my-plugin/
├── plugin.json      # манифест, обязателен
├── index.js         # точка входа (или .mjs), обязательна
├── style.css        # CSS (по желанию)
├── content.js       # декларативный content script (по желанию)
├── panel.html       # HTML для ui:window / sidebar / popover (по желанию)
├── icon.png         # иконка для менеджера (до 512 КБ, по желанию)
├── screens/         # до 4 скриншотов для карточки (по желанию)
├── README.md        # описание для людей
└── LICENSE          # лицензия (SPDX, нужна для публикации)
\`\`\`

- **Лимиты пакета**: до **25 МБ** ZIP, до **64 МБ** распакованный, до **500** файлов, отдельный файл до **16 МБ**, \`main\` до **6 МБ**, \`plugin.json\` до **128 КБ**.
- **Разрешены**: \`.js\`, \`.mjs\`, \`.json\`, \`.css\`, \`.html\`, \`.wasm\`, \`.md\`, \`.txt\`, \`.png\`, \`.jpg\`, \`.jpeg\`, \`.webp\`, \`.svg\`, \`.woff\`, \`.woff2\`, \`.ttf\`, \`.otf\`, \`.ico\`, а также \`LICENSE\`, \`COPYING\`, \`NOTICE\`.
- **Запрещены**: \`.node\`, \`.so\`, \`.dylib\`, \`.dll\`, \`.exe\`, \`.bat\`, \`.cmd\`, \`.ps1\`, \`.sh\`, \`.app\`, \`.dmg\`, \`.deb\`, \`.rpm\`, \`.desktop\`, \`.jar\`, \`.com\`, \`.msi\`, \`.py\` и любые нативные/исполняемые форматы, симлинки, \`..\` и шифрование ZIP.

## 3. Манифест \`plugin.json\`

\`\`\`json
{
  "id": "app.example.my-plugin",
  "name": "Мой плагин",
  "version": "1.0.0",
  "apiVersion": 1,
  "minAppVersion": "3.0.0",
  "description": "Коротко, что делает плагин.",
  "author": {
    "name": "Ваше имя",
    "url": "https://github.com/author"
  },
  "license": "MIT",
  "homepage": "https://github.com/author/my-plugin",
  "source": "https://github.com/author/my-plugin",
  "main": "index.js",
  "module": false,
  "icon": "icon.png",
  "screenshots": ["screens/feed.png"],
  "permissions": ["page:css", "page:script"],
  "networkHosts": ["api.example.com"],
  "update": {
    "github": "owner/repo",
    "assetPattern": "*.octoplugin",
    "prerelease": false
  },
  "contentScripts": [
    {
      "id": "main-ui",
      "file": "content.js",
      "css": ["style.css"],
      "matches": ["https://www.tiktok.com/*"],
      "target": "page"
    }
  ],
  "settings": [
    {
      "key": "enabled",
      "type": "boolean",
      "title": "Включено",
      "description": "Пояснение для пользователя.",
      "default": true
    }
  ],
  "changelog": "Что изменилось в этой версии."
}
\`\`\`

- Обязательные поля: \`id\` (латиница, цифры, \`.\`, \`-\`, с буквы, до 64 символов), \`name\` (1–80), \`version\` (SemVer), \`apiVersion\` (\`1\`), \`description\` (1–600), \`author\`. Для публикации нужны \`license\` и \`source\`.
- \`minAppVersion\` — минимальная версия клиента (по умолчанию \`0.0.0\`; для фич 3.0 ставьте \`"3.0.0"\`).
- \`networkHosts\` (до 30 хостов, \`*.example.com\`; в dev разрешены \`localhost\`/IP) — ограничивает \`network\`; если при \`network\` поле пусто, разрешены любые публичные HTTPS-хосты.
- \`update\` — автообновления из GitHub Releases (\`{ "github": "owner/repo", "assetPattern"?, "prerelease"? }\` с поддержкой \`.sha256\`/\`checksums.txt\`) или JSON-фида (\`{ "url": "https://.../feed.json" }\`). Обновление без расширения прав/хостов и смены издателя ставится тихо; при расширении ждёт подтверждения пользователя.
- \`contentScripts\` (до 10) — декларативные скрипты/CSS для \`target\`: \`'page' | 'chat' | 'both'\` (\`'page'\` покрывает и ленту, и мини-вкладки). Автоматически переинжектятся при навигации и вызывают \`octoBridge.onCleanup\`. Для \`file\` нужно \`page:script\`, для \`css\` — \`page:css\`.
- \`cosmetic: true\` — косметический пак (только CSS, разрешено единственное \`page:css\`, в менеджере доступно превью на 20 с).
- \`settings\` (до 64, \`key\` в \`lower_snake_case\` до 48 символов): \`boolean\`, \`string\`, \`textarea\`, \`number\`, \`range\` (\`min\`, \`max\`, \`step\`, \`unit\`), \`select\`, \`color\`, \`tags\` (\`maxItems\` до 200), \`secret\` (\`octo.secrets\`), \`action\` (\`buttonLabel\` → \`octo.onSettingAction\`), \`section\` (разделитель). У любого поля возможен \`showIf: { key, equals | notEquals }\`.

## 4. Жизненный цикл

| Метод | Когда вызывается |
| :--- | :--- |
| \`octo.onActivate(fn)\` | плагин запущен; регистрируйте команды, UI, инструменты |
| \`octo.onDeactivate(fn)\` | плагин выключают; до 800 мс на уборку |
| \`octo.onPageReady(fn)\` | страница TikTok загрузилась; \`fn({ url, title })\` |
| \`octo.onPageNavigate(fn)\` | SPA-переход внутри TikTok |
| \`octo.onSettingsChange(fn)\` | изменились настройки; \`fn(values)\` |
| \`octo.onSettingAction(fn)\` | нажата кнопка настройки \`action\`; \`fn(key)\` |
| \`octo.onThemeChange(fn)\` | изменилась тема или палитра приложения |
| \`octo.onDeepLink(fn)\` | переход по \`tiktok-octo://plugin/<id>/<subPath>?...\` |

Не регистрируйте команды и элементы UI на верхнем уровне файла — только внутри \`onActivate\`.

## 5. API \`window.octo\`

### Базовое ядро, хранилище, ассеты, права, обновления, шина
- **Настройки и секреты**: \`octo.settings.get()\`, \`set(key, value)\` (не для \`secret\`/\`action\`/\`section\`); \`octo.secrets.get(k)\`, \`set(k, v)\`, \`remove(k)\`, \`clear()\`.
- **Хранилище (до 32 МБ JSON)**: \`octo.storage.get(k)\`, \`set(k, v)\`, \`remove(k)\`, \`clear()\`, \`keys()\`, \`usage()\`, \`getAll()\`, \`setMany(obj)\`.
- **Ассеты пакета**: \`octo.assets.read(relPath, 'utf8' | 'base64' | 'bytes')\`, \`list()\`, \`url(relPath)\`.
- **Приложение, тема, локализация**: \`octo.app\` (\`version\`, \`electron\`, \`platform\`, \`channel\`, \`updateChannel\`, \`deepLinkUrl(subPath?, query?)\`, \`getState()\`, \`onStateChange(cb)\`), \`octo.theme.get()\`, \`octo.i18n\` (\`t(key, paramsOrFallback?, fallback?)\`, \`locale()\`, \`dir()\`, \`messages()\`, \`onChange(cb)\`, и \`get()\` при праве \`i18n\`), \`octo.notify(text)\`, \`octo.log(...args)\`.
- **Runtime-права**: \`octo.permissions.list()\`, \`has(perm)\`, \`request(perm, reason?)\` (показывает диалог пользователю), \`onChange(cb)\`.
- **Автообновления**: \`octo.updates.getInfo()\`, \`check()\`, \`propose({ version, url?, downloadUrl?, releaseUrl?, sha256?, changelog?, minAppVersion? })\`.
- **Межплагинное взаимодействие**: \`octo.services.provide(name, fn)\`, \`revoke(name)\`, \`has(name)\`, \`list()\`, \`call(name, args?, { timeoutMs? })\`; \`octo.bus.emit(topic, data?)\`, \`on(topic, (data, meta) => void)\`.
- **Таймеры и Omnibox (\`Ctrl+K\`)**: \`octo.alarms.create(id, { delayMs?, periodMs? })\`, \`clear(id)\`, \`clearAll()\`, \`list()\`, \`onAlarm(cb)\` (до 16); \`octo.omnibox.registerProvider({ id, prefix?, title?, placeholder?, onQuery, onSelect? })\`, \`unregisterProvider(id)\`.
- **Чат и Streaks**: \`octo.chat.getStatus()\`, \`onStatusChange(cb)\`, \`replies.list()\`, \`slash.register({ id, command, title?, description?, run })\`, \`slash.unregister(id)\` (базовые); \`open(url?)\`, \`close()\`, \`toggle(url?)\` (\`navigation\`); \`insertText(text)\` (\`page:script\`). \`octo.streaks.get()\`, \`onChange(cb)\` (только чтение).

### Файловая система плагина (\`files\`, \`plugins/.data/<id>\`)
- \`octo.files.url(path)\` → \`octo-plugin://<id>/__data/<path>\` с HTTP \`Range\` (для \`<video>\`, \`<audio>\`, \`fetch()\`, больших \`.wasm\`).
- Чтение/запись: \`readText\`, \`readJson\`, \`readBytes\`, \`readRange\`, \`writeText\`, \`writeJson\`, \`writeBytes\`, \`append\` (поддержка \`{ gzip? }\`).
- Управление: \`exists\`, \`stat\`, \`list(dir?, { recursive?, prefix?, ext?, limit? })\`, \`mkdir\`, \`move\`, \`copy\`, \`remove\`, \`clear\`, \`usage\`.
- JSONL-логи: \`octo.files.jsonl.append\`, \`query\`, \`count\`, \`compact\`.
- Диалоги ОС (без раскрытия системного пути): \`pickOpen({ title?, filters?, encoding?, multiple? })\`, \`pickSave({ title?, suggestedName?, filters?, data, encoding?, gzip? })\`, \`reveal(path?)\`.

### UI, окна, панель, тулбар, оверлей
- \`octo.commands.add({ id, title, description?, run })\`, \`remove(id)\`.
- \`octo.ui.panelRow({ id, label, description?, badge?, run })\`, \`updatePanelRow(id, patch)\`, \`removePanelRow(id)\`.
- Диалоги и меню: \`octo.ui.confirm\`, \`prompt\`, \`pick\`, \`contextMenu.add({ id, title, description?, run(ctx) })\`, \`contextMenu.remove(id)\`.
- Кнопки тулбара: \`octo.ui.toolbar.add({ id, title, icon?, badge?, active?, run })\`, \`update(id, patch)\`, \`remove(id)\` (до 8).
- Оверлей (\`overlay\`): \`octo.ui.overlay.show({ id?, text, subtext?, progress?, position?, tone?, timeoutMs?, target? })\`, \`hide(id, { target? })\`.
- Атмосфера (\`ui:atmosphere\`): \`octo.ui.atmosphere.set(spec)\`, \`clear()\`.
- Плавающие HTML-окна, сайдбар, поповер и статус-виджет (\`ui:window\`):
  - \`octo.ui.window.open({ id?, title?, file, width?, height?, x?, y?, resizable?, alwaysOnTop?, closeOnEscape?, customChrome?, transparent?, skipTaskbar?, focusable?, ignoreMouseEvents? })\`, \`update\`, \`close\`, \`postMessage\`, \`onMessage\`, \`onClose\`, \`list\`, \`isOpen\`, \`handle\`, \`invoke\`.
  - \`octo.ui.sidebar.open({ file, title?, width?, side?: 'left' | 'right', customChrome? })\`, \`update\`, \`close\`, \`get\`, \`isOpen\`, \`postMessage\`, \`onMessage\`, \`onClose\`, \`handle\`, \`invoke\`.
  - \`octo.ui.popover.open({ file, title?, width?, height?, anchor?: 'left' | 'center' | 'right', x?, customChrome? })\`, \`update\`, \`close\`, \`get\`, \`isOpen\`, \`postMessage\`, \`onMessage\`, \`onClose\`, \`handle\`, \`invoke\`.
  - \`octo.ui.statusWidget.set({ id, text, tooltip?, icon?, tone?, progress?, onClick? })\`, \`update\`, \`remove\` (до 4 на плагин).
- \`octo.shortcuts.add({ id, title, accelerator, run })\`, \`remove(id)\` (\`shortcuts\`).

### Страница TikTok, чат, мини-вкладки и \`octoBridge\`
Опции принимают \`target: 'active' | 'feed' | 'chat' | { tabId }\`:
- \`octo.page.injectCSS(css)\`, \`setCSS(id, css, { targets?: ['page' | 'chat' | 'frames'] })\`, \`removeCSS(id)\` (\`page:css\`).
- \`octo.page.run(code, args?, { target?, timeoutMs? })\` и \`runFile(relPath, args?, { target?, timeoutMs? })\` (\`page:script\`, до 8 МБ аргументы/результат, поддерживаются \`Uint8Array\`/\`ArrayBuffer\`).
- Мост со страницей (\`page:script\`): \`octo.page.postMessage(channel, data?, { target? })\`, \`onMessage(channel?, cb)\`, \`handle(method, fn)\`, \`invoke(method, data?, { target?, timeoutMs? })\`.
- Наблюдение за DOM (\`page:script\`): \`waitFor(selector, opts?)\`, \`getMediaInfo({ target? })\`, \`onVideoChange(cb)\`, \`watch(id, selector, cb, opts?)\`, \`unwatch(id)\`.
- Сетевые ресурсы страницы (\`page:network\`): \`getResources(filter?)\`, \`onResource(cb, filter?)\`, \`clearResources()\`.
- Запросы в сессии TikTok (\`page:session\`): \`octo.session.fetch(url, options?)\`.
- Вкладки: \`octo.tabs.list()\`, \`getActive()\`, \`onChange(cb)\` (базовые); \`open(url, { background?, forceNew?, title? })\`, \`activate(id)\`, \`close(id)\` (\`navigation\`).
- В мире страницы/чата доступен **\`octoBridge\`**: \`emit(channel, data?)\`, \`on(channel, cb)\`, \`handle(method, fn)\`, \`invoke(method, data?, { timeoutMs? })\`, \`onCleanup(fn)\`.

### Загрузки, плеер, лента, медиа, сеть, ИИ, Discord
- **Загрузки (\`downloads\`)**: \`download(url, opts?)\`, \`add(url, opts?)\`, \`save({ filename, data, encoding?, mimeType?, subdir?, dirToken?, conflictAction?, saveAs?, silent? })\`, \`downloadBatch(items, opts?)\`, \`pickDirectory({ title? })\` (возвращает \`{ token, name }\`), \`exists(filename, opts?)\`, \`list()\`, \`get(id)\`, \`wait(id, timeoutMs?)\`, \`pause(id)\`, \`resume(id)\`, \`cancel(id)\`, \`clearFinished()\`, \`showInFolder(id)\`, \`extractAudio(id)\`, \`onChange(cb)\`.
- **Плеер и лента**: \`octo.playback\` (\`status\`, \`playPause\`, \`play\`, \`pause\`, \`setMuted\`, \`toggleMute\`, \`seek\`, \`setVolume(0..2)\`, \`setSpeed(0.5..3)\`, \`setLoop\`, \`setEqualizer\`, \`setFit\`, \`setPicture\`, \`resetPicture\`, \`setAbLoop\`, \`clearAbLoop\`, \`stepFrame\`, \`togglePip\`, \`setNormalize\`, \`setMono\`, \`setMarkers\`, \`clearMarkers\`, \`onChange\`, право \`playback\`); \`octo.feed.next()\`, \`prev()\` (\`feed\`).
- **Библиотека, заметки, история, захват кадра**: \`octo.library\` (\`list\`, \`addCurrent\`, \`add\`, \`remove\`, \`setNote\`, \`setTags\`, \`openOffline\`, \`toggleQueue\`, \`clearQueue\`, \`open\`, право \`library\`), \`octo.notes\` (\`library\`), \`octo.history\` и \`octo.stats.get()\` (\`history\`), \`octo.capture.frame({ format?, quality?, encoding?, rect?, save?, target? })\` (\`capture\`).
- **Сеть (\`network\`)**: \`octo.net.fetch(url, opts?)\`, \`stream(url, opts, onChunk)\` (SSE/lines/bytes/text), \`ws.connect(url, opts?)\`, \`listenLocal(handler, { port?, timeoutMs? })\` (только \`127.0.0.1\` для OAuth/OBS, 1 на плагин).
- **Буфер, ссылки, ОС, Discord, ИИ**: \`octo.clipboard.write(text)\` / \`writeImage(img)\` (\`clipboard\`), \`readText()\` (\`clipboard:read\`), \`octo.os.notify({ title?, body? })\` (\`os:notify\`), \`octo.navigate(url)\` (\`navigation\`), \`octo.openExternal(url)\` (\`links\`), \`octo.discord.setActivity/clearActivity/disconnect/status\` (\`presence:discord\`), \`octo.ai\` (\`status\`, \`complete\`, \`stream\`, \`registerTool\`, \`unregisterTool\`, право \`ai\`, без доступа к ключу и истории чата; до 4 картинок PNG/JPEG/WebP суммарно до 4 МБ).
- **Ошибки**: отклоняемые промисы содержат \`err.code\` (\`'RATE_LIMITED'\` + \`err.retryAfterMs\`, \`'PERMISSION_DENIED'\` + \`err.permission\`, \`'QUOTA_EXCEEDED'\`, \`'ENOENT'\`, \`'SECURITY_ERROR'\`, \`'BLOCKED_EXTENSION'\`, \`'CONFLICT'\`, \`'CANCELLED'\`).

## 6. API \`window.octoPanel\` (внутри HTML-окон)

Подключайте встроенные MD3-стили: \`<link rel="stylesheet" href="__octo_ui.css" />\`.
Классы: \`.octo-page\`, \`.octo-card\`, \`.octo-row\`, \`.octo-stack\`, \`.octo-muted\`, \`.octo-btn\`, \`.octo-btn--primary\`, \`.octo-btn--tonal\`, \`.octo-btn--ghost\`, \`.octo-btn--danger\`, \`.octo-input\`, \`.octo-textarea\`, \`.octo-select\`, \`.octo-range\`, \`.octo-switch\`, \`.octo-badge\`, \`.octo-tabs\`, \`.octo-tab\`, \`.octo-empty\`.

На глобальном \`window.octoPanel\`:
- \`plugin\` (\`{ id, name, version }\`), \`windowId\`, \`surface\` (\`'window' | 'sidebar' | 'popover'\`).
- \`theme\` (\`get\`, \`onChange\`), \`settings\` (\`get\`, \`set\`, \`onChange\`), \`storage\` (\`get\`, \`set\`, \`remove\`, \`getAll\`).
- \`files\` (полный \`octo.files\` + \`url()\` + \`jsonl\`, право \`files\`), \`assets\` (\`url\`, \`read\`, \`list\`).
- \`clipboard\` (\`write\`, \`writeImage\`, \`readText\`), \`openExternal(url)\`, \`i18n\` (\`get\`, \`t\`, \`locale\`, \`dir\`, \`messages\`, \`onChange\`), \`notify(text)\`.
- \`postMessage(data)\`, \`onMessage(cb)\`, \`handle(method, fn)\`, \`invoke(method, data?, { timeoutMs? })\`.
- \`window\`: \`minimize()\`, \`maximize()\`, \`close()\`, \`setTitle(t)\`, \`setBounds({ x?, y?, width?, height? })\`, \`setAlwaysOnTop(b)\`, \`setIgnoreMouseEvents(b)\`, \`focus()\`, \`hide()\`, \`show()\`.

## 7. Разрешения (\`permissions[]\`, макс. 30)

Базовые (\`ui\`, \`storage\`, \`notify\`, \`alarms\`, \`tabs\` read-only) доступны всегда — **не добавляйте их в \`permissions[]\`**.

| Разрешение | Что даёт |
| :--- | :--- |
| \`page:css\` | добавлять, обновлять и удалять CSS на странице и в чате |
| \`page:script\` | DOM, \`contentScripts\`, \`getMediaInfo\`, \`watch\`, \`page.run\`/\`runFile\` и \`octoBridge\` |
| \`page:network\` | наблюдение за сетевыми ресурсами страницы и мини-вкладок |
| \`page:session\` | \`octo.session.fetch\` в сессии TikTok |
| \`network\` | \`octo.net.fetch\` / \`stream\` / \`ws\` / \`listenLocal\` (учитывает \`networkHosts\`) |
| \`navigation\` | \`octo.navigate\`, управление вкладками и окном чата |
| \`shortcuts\` | назначать глобальные горячие клавиши |
| \`links\` | открывать \`https://\`-ссылки во внешнем браузере |
| \`playback\` | управлять плеером, эквалайзером, A/B-петлёй, маркерами |
| \`feed\` | перелистывать ленту вперёд и назад |
| \`downloads\` | скачивать файлы и потоки, сохранять буферы, извлекать аудио |
| \`files\` | песочное хранилище \`octo.files\` (\`plugins/.data/<id>\`) и потоковый \`url()\` |
| \`overlay\` | показывать короткие плашки поверх страницы/чата |
| \`ui:window\` | HTML-окна, боковая панель, поповер и статус-виджет |
| \`ui:atmosphere\` | визуальная атмосфера/эффекты интерфейса |
| \`library\` | избранное, очередь и заметки |
| \`history\` | история просмотров и статистика |
| \`capture\` | захват кадра видео (\`octo.capture.frame\`) |
| \`clipboard\` | запись текста и изображений в буфер обмена |
| \`clipboard:read\` | чтение текста из буфера обмена |
| \`os:notify\` | системные уведомления ОС |
| \`presence:discord\` | Discord Rich Presence (локальный IPC) |
| \`i18n\` | доступ к \`octo.i18n.get()\` |
| \`ai\` | текстовые/мультимодальные запросы и регистрация tool в ИИ-агенте Окти |

Просите минимум прав: лишние неиспользуемые или отсутствующие разрешения отклоняются при проверке.

## 8. Правила и запреты

- Нельзя \`require\`, \`process\`, \`Buffer\`, \`ipcRenderer\`, \`eval\`, \`new Function\`, динамический \`import()\`.
- Нельзя внешний \`fetch\`, \`XMLHttpRequest\`, \`WebSocket\`, \`EventSource\`, \`sendBeacon\` в обход \`octo.net\` (локальные \`octo.assets.url\` / \`octo.files.url\` / \`blob:\` / \`data:\` в хосте и HTML-панелях разрешены).
- Нельзя \`document.cookie\`, \`localStorage\`, \`sessionStorage\`, \`indexedDB\`, \`caches\` — храните данные в \`octo.storage\`, \`octo.files\` и \`octo.secrets\`.
- В мире страницы нельзя \`innerHTML\`, \`outerHTML\`, \`insertAdjacentHTML\`, \`document.write\`, \`<iframe>\`, \`<script>\`, \`window.open\` — используйте только DOM-методы (\`createElement\`, \`append\`, \`textContent\`).
- Нельзя майнинг, обфускацию, длинные base64-блоки кода и \`\\x\`/\`\\u\`-сокрытие кода.
- Нельзя собирать или отправлять cookies, токены, содержимое чатов и приватные данные; нельзя парсить приватные API TikTok, накручивать метрики и обходить защиты сайта.
- Внешние URL в CSS запрещены — картинки и шрифты только \`data:\` или относительные пути в пакете.
- Не пишите токены и персональные данные в \`octo.log\`.

## 9. Лимиты и квоты

| Ресурс | Лимит |
| :--- | :--- |
| Пакет \`.octoplugin\` / распакованный | **25 МБ** zip / **64 МБ** распакованный / **500** файлов |
| \`main\` / отдельный файл / \`plugin.json\` | **6 МБ** \`main\` / **16 МБ** файл / **128 КБ** манифест |
| \`octo.storage\` / \`octo.secrets\` | **32 МБ** JSON / **64 КБ** секрет (**128 КБ** всего) |
| \`octo.files\` (\`files\`) | **512 МБ** квота / **64 МБ** файл / **2 000** файлов / **600/мин** |
| IPC (\`postMessage\`, RPC, \`page.run\`) | **8 МБ** (включая \`Uint8Array\`/\`ArrayBuffer\`) |
| \`page.run\` / \`page.runFile\` | код до **2 МБ**, таймаут 10 с (до 60 с) |
| \`page.injectCSS\` / \`setCSS\` | **512 КБ** на CSS-блок |
| \`net.fetch\` / \`session.fetch\` | запрос до **32 МБ** / ответ до **64 МБ** |
| \`downloads.save\` / \`downloads.download\` | **256 МБ** буфер / **2 ГБ** поток / **6** слотов / **300/мин** |
| Регистрации UI и настроек | **128** команд, **128** строк панели, **8** окон, **8** кнопок тулбара, **64** настройки |
| \`octo.notify\` / падения | 300 символов, **20/мин**; таймаут зависания 5 с, автоотключение после 3 падений |

## 10. Разработка, тест и публикация

\`\`\`bash
npm run plugin:new -- my-plugin        # шаблон плагина
npm run plugin:dev -- my-plugin        # проверка манифеста при изменениях
OCTO_PLUGIN_DEV_DIR="$PWD/my-plugin" npm start   # hot reload (запускает человек)
node scripts/pack-plugin.js my-plugin --out plugins/packages
\`\`\`

Установка: **Плагины → Менеджер плагинов** (\`Ctrl+Shift+E\`) → **Установить из файла…**, Drag & Drop или **По ссылке / GitHub**. В самом менеджере также есть кнопка копирования \`llms.txt\`.

Тест без Electron — \`plugins/sdk/octo-mock.js\`:

\`\`\`js
const { createOctoMock } = require('./octo-mock.js');
const { octo, state, emit } = createOctoMock({ settings: { greeting: 'Привет' } });
globalThis.octo = octo;
require('./index.js');
await emit('activate');
\`\`\`

Перед сдачей: \`npm run lint\` и \`npx prettier --check\` по своим файлам. Для публикации: публичный репозиторий в \`source\` совпадает с пакетом, есть \`LICENSE\` (SPDX), SemVer + \`changelog\`, минимальные \`permissions\`, неизменные \`author.name\` и ключ подписи между версиями.

- Полная документация: https://github.com/OctoCrab-Bar/tiktok-octo/blob/main/docs/plugins/README.md
- Компактный справочник (\`llms.txt\`): https://github.com/OctoCrab-Bar/tiktok-octo/blob/main/docs/plugins/llms.txt
- Правила публикации: https://github.com/OctoCrab-Bar/tiktok-octo/blob/main/docs/plugins/PUBLISHING.md
- Канал плагинов: https://t.me/octo_plugins
`;
