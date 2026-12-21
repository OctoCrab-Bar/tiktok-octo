# Плагины TikTok Octo

Плагины — это небольшие JavaScript-пакеты, которые добавляют команды, строки в
панель функций и умеют аккуратно менять страницу TikTok. Они запускаются в
отдельном скрытом окне без Node и системного доступа, а все опасные операции
проходят через проверяемый мост `window.octo`.

Система рассчитана на обычные пользовательские расширения: скрыть блок, добавить
кнопку, посчитать видео, поменять оформление, открыть ссылку. Она не даёт
плагину прочитать файлы, выполнить команду в системе или ходить в сеть мимо
заявленных хостов. Плагин с `page:script` при этом видит всё, что показано на
странице, — подробности в разделе «Ограничения модели».

- Менеджер плагинов: **Плагины → Менеджер плагинов** или
  <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd>.
- Плагины публикуются в Telegram-канале
  [t.me/octo_plugins](https://t.me/octo_plugins).
- Установка из скачанного файла `.octoplugin` или `.zip` с проверкой SHA-256 и
  подписей.
- Обновления вручную: новая версия скачивается в канале и ставится файлом.
- Статическая проверка кода до установки.
- Разрешения из манифеста и диалог подтверждения.
- Изоляция: `sandbox: true`, `contextIsolation: true`, без Node, без сети.
- Проверка целостности файлов после установки.

> **Важно.** Плагины — это код сообщества. Даже с песочницей и проверками
> устанавливайте только те плагины, авторам и исходникам которых доверяете.

---

## SDK, шаблон и hot reload

В репозитории лежит локальный SDK: `plugins/sdk/octo.d.ts` (типы моста),
`plugins/sdk/octo-mock.js` (мок для unit-тестов без Electron) и
`plugins/sdk/template/` (стартовый плагин с командой, строкой панели,
настройкой и хранилищем).

```bash
npm run plugin:new -- my-plugin
OCTO_PLUGIN_DEV_DIR="$PWD/my-plugin" npm start
npm run plugin:dev -- my-plugin   # проверка манифеста при изменениях
```

Запущенное приложение с `OCTO_PLUGIN_DEV_DIR` само перезагружает dev-плагины,
когда меняются файлы в папке: перезапускать вручную не нужно. Подробности и
пример теста — `plugins/sdk/README.md`.

## Быстрый старт

### 1. Возьмите пример

```bash
git clone https://github.com/octomood/tiktok-octo.git
cd tiktok-octo
```

Пример лежит в `plugins/examples/hello-octo/`:

```
hello-octo/
  plugin.json
  index.js
  README.md
```

### 2. Запустите приложение в режиме разработки

```bash
OCTO_PLUGIN_DEV_DIR="$PWD/plugins/examples" npm start
```

Приложение загрузит все папки из `plugins/examples/`, в которых есть
`plugin.json`. Такие плагины:

- не подписаны и не сохраняются в профиль;
- проходят проверку манифеста;
- видны в менеджере с пометкой **«разработка»**;
- не удаляются из интерфейса — вы управляете папкой сами.

После правок нажмите **Настройки → Перезагрузить dev-плагины**.

### 3. Соберите пакет

```bash
node scripts/pack-plugin.js plugins/examples/hello-octo \
  --out plugins/packages \
  --update-registry plugins/registry.json
```

Получится `plugins/packages/app.octo.hello-1.0.0.octoplugin` и запись в
`plugins/registry.json`.

### 4. Установите

**Плагины → Установить из файла…** и выберите `.octoplugin`. Приложение
покажет автора, запрошенные разрешения и код плагина в коротком диалоге
подтверждения. После подтверждения плагин появится в панели функций и палитре
команд, а любые разрешения можно включать и отключать прямо в его карточке.

---

## Что умеет плагин

| Возможность                           | API                                                         | Разрешение         |
| :------------------------------------ | :---------------------------------------------------------- | :----------------- |
| Команда в палитре                     | `octo.commands.add()`                                       | базовое            |
| Строка в панели функций               | `octo.ui.panelRow()` / `updatePanelRow()`                   | базовое            |
| Диалоги в интерфейсе                  | `octo.ui.confirm()` / `prompt()` / `pick()`                 | базовое            |
| Пункт контекстного меню               | `octo.ui.contextMenu.add()`                                 | базовое            |
| Свои настройки                        | `manifest.settings` + `octo.settings` (`get`/`set`)         | базовое            |
| Своё хранилище                        | `octo.storage` (до 32 МБ, `getAll`/`setMany`)               | базовое            |
| Изолированные файлы и JSONL           | `octo.files` + `url()` + `octoPanel.files` (до 512 МБ)      | `files`            |
| Шифрованные секреты                   | `octo.secrets`                                              | базовое            |
| Ресурсы внутри пакета                 | `octo.assets` (`read`, `list`, `url`)                       | базовое            |
| Тема и состояние приложения           | `octo.theme.get()` + `octo.app.getState/onStateChange`      | базовое            |
| Таймеры и будильники                  | `octo.alarms`                                               | базовое            |
| Всплывающее сообщение                 | `octo.notify()`                                             | базовое            |
| Горячая клавиша                       | `octo.shortcuts.add()`                                      | `shortcuts`        |
| CSS на странице                       | `octo.page.injectCSS()` / `setCSS()` / `removeCSS()`        | `page:css`         |
| Скрипт, мост и наблюдатели            | `octo.page.run()` / `postMessage()` / `waitFor()`           | `page:script`      |
| Ресурсы и медиапотоки страницы        | `octo.page.getResources()` / `onResource()`                 | `page:network`     |
| Запросы с сессией TikTok              | `octo.session.fetch()`                                      | `page:session`     |
| Запросы, стриминг, WS и loopback      | `octo.net.{fetch, stream, ws.connect, listenLocal}`         | `network`          |
| Переход по страницам и вкладкам       | `octo.navigate()` / `octo.tabs` / `octo.chat`               | `navigation`       |
| Открыть ссылку в браузере             | `octo.openExternal()`                                       | `links`            |
| Плеер, фильтры, эквалайзер и маркеры  | `octo.playback` (`setMarkers`) + `onChange()`               | `playback`         |
| Лента вперёд и назад                  | `octo.feed`                                                 | `feed`             |
| Потоковые загрузки и сохранение       | `octo.downloads` (`download`, `save`, `extractAudio`)       | `downloads`        |
| Свои окна, панели, поповеры и виджеты | `octo.ui.{window, sidebar, popover, toolbar, statusWidget}` | `ui:window`        |
| Омнибокс `Ctrl+K`                     | `octo.omnibox.registerProvider()`                           | базовое            |
| Чат, `/slash`-команды и огоньки       | `octo.chat.{getStatus, replies, slash}` + `octo.streaks`    | базовое            |
| Межплагинные сервисы и шина           | `octo.services` + `octo.bus`                                | базовое            |
| Диплинки `tiktok-octo://plugin/…`     | `octo.onDeepLink()` + `octo.app.deepLinkUrl()`              | базовое            |
| Своя локализация `locales/*.json`     | `octo.i18n.t()` / `octoPanel.i18n.t()`                      | базовое            |
| Эффекты и атмосфера интерфейса        | `octo.ui.atmosphere`                                        | `ui:atmosphere`    |
| Плашка и прогресс поверх страницы     | `octo.ui.overlay`                                           | `overlay`          |
| Снимок кадра страницы                 | `octo.capture.frame()`                                      | `capture`          |
| Библиотека, очередь и заметки         | `octo.library` + `octo.notes`                               | `library`          |
| История и статистика просмотров       | `octo.history` + `octo.stats.get()`                         | `history`          |
| Язык интерфейса                       | `octo.i18n.get()`                                           | `i18n`             |
| Запись текста и картинок в буфер      | `octo.clipboard.write()` / `writeImage()`                   | `clipboard`        |
| Чтение текста из буфера обмена        | `octo.clipboard.readText()`                                 | `clipboard:read`   |
| Системное уведомление                 | `octo.os.notify()`                                          | `os:notify`        |
| Статус в Discord (Rich Presence)      | `octo.discord.setActivity()` / `clearActivity()`            | `presence:discord` |
| ИИ-агент Окти, зрение и стриминг      | `octo.ai` (`complete`, `stream`, `registerTool`)            | `ai`               |

Базовые возможности не перечисляются в манифесте: они не трогают страницу и не
ходят в сеть. Всё, что связано со страницей и сетью, пользователь видит в
диалоге установки.

---

## Структура пакета

Пакет — обычный ZIP с расширением `.octoplugin`. В корне обязателен
`plugin.json`:

```
my-plugin/
  plugin.json      манифест, обязателен
  index.js         точка входа, обязательна
  style.css        любые CSS (по желанию)
  icon.png         иконка для менеджера (по желанию)
  screens/         скриншоты для карточки (до 4, по желанию)
  README.md        описание для людей (рекомендуется)
  LICENSE          лицензия (рекомендуется для публикации)
```

Ограничения:

- пакет — не больше **25 МБ**, распакованный — не больше **64 МБ**;
- не больше **500 файлов**, отдельный файл — до **16 МБ**;
- точка входа — до **6 МБ**;
- текст, веб-ассеты, локальный WebAssembly (`.wasm`) и песочные HTML-панели (`.js`, `.mjs`, `.json`, `.css`, `.html`, `.md`, `.txt`, `.png`,
  `.jpg`, `.jpeg`, `.webp`, `.svg`, `.woff`, `.woff2`, `.ttf`, `.otf`, `.ico`, `.wasm`,
  а также `LICENSE`, `COPYING` и `NOTICE` без расширения);
- **запрещены** `.node`, `.so`, `.dylib`, `.dll`, `.exe`, `.bat`, `.cmd`, `.ps1`, `.sh`,
  `.app`, `.dmg`, `.deb`, `.rpm`, `.desktop`, `.jar`, `.com`, `.msi` и любые другие нативные или исполняемые форматы;
- символические ссылки, абсолютные пути, `..` и шифрование ZIP запрещены.

Приложение проверяет CRC, имена файлов и размеры. Пакет с опасным путём или
zip-бомбой не будет даже распакован.

---

## Манифест `plugin.json`

```json
{
  "id": "app.author.my-plugin",
  "name": "Мой плагин",
  "version": "1.2.0",
  "apiVersion": 1,
  "minAppVersion": "0.5.0",
  "description": "Коротко, что делает плагин.",
  "author": {
    "name": "Автор",
    "url": "https://github.com/author"
  },
  "license": "MIT",
  "homepage": "https://github.com/author/my-plugin",
  "source": "https://github.com/author/my-plugin",
  "main": "index.js",
  "icon": "icon.png",
  "screenshots": ["screens/feed.png", "screens/panel.png"],
  "permissions": ["page:css"],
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
```

### Поля

| Поле             | Обязательно    | Правила                                                                                           |
| :--------------- | :------------- | :------------------------------------------------------------------------------------------------ |
| `id`             | да             | `app.author.plugin`, латиница, цифры, `.` и `-`, до 64 символов, начинается с буквы               |
| `name`           | да             | 1–80 символов                                                                                     |
| `version`        | да             | SemVer: `1.2.3`, `1.2.3-beta.1`                                                                   |
| `apiVersion`     | да             | сейчас только `1`                                                                                 |
| `minAppVersion`  | нет            | минимальная версия приложения, по умолчанию `0.0.0`                                               |
| `description`    | да             | 1–600 символов                                                                                    |
| `author`         | да             | строка или `{ "name": "...", "url": "https://..." }`                                              |
| `license`        | рекомендуется  | SPDX-идентификатор, например `MIT`                                                                |
| `homepage`       | нет            | только `https://`                                                                                 |
| `source`         | рекомендуется  | ссылка на исходники, только `https://`                                                            |
| `main`           | нет            | относительный `.js`, по умолчанию `index.js`                                                      |
| `icon`           | нет            | относительный `png/jpg/webp/svg` до 512 КБ                                                        |
| `screenshots`    | нет            | до 4 относительных `png/jpg/webp/svg` для карточки                                                |
| `permissions`    | нет            | массив известных разрешений (до 30)                                                               |
| `networkHosts`   | нет            | до 30 https-хостов (если пусто при `network` — любые публичные https-хосты); `localhost`/IP в dev |
| `update`         | нет            | `{ "github": "owner/repo", ... }` или `{ "url": "https://.../feed.json" }` для автообновлений     |
| `contentScripts` | нет            | до 10 декларативных скриптов и CSS на странице/в чате (`file`, `css`, `matches`, `target`)        |
| `settings`       | нет            | до 64 настроек (включая `range`, `tags`, `section` и `showIf`)                                    |
| `cosmetic`       | нет            | `true` — косметический пак: разрешён только `page:css`                                            |
| `module`         | нет            | `true` — запускать точку входа как ES-модуль (разрешены только относительные `./`)                |
| `changelog`      | для обновлений | до 4000 символов                                                                                  |
| `categories`     | нет            | до 5 коротких тегов                                                                               |

Неизвестное разрешение — ошибка, а не тихое игнорирование. Если в манифесте
нет `page:script`, плагин с вызовом `octo.page.run()` или JS в `contentScripts`
не пройдёт проверку при установке.

### Настройки

Типы: `boolean`, `string`, `textarea`, `number`, `range`, `select`, `color`,
`tags`, `secret`, `action`, `section`.
Значения показываются в карточке плагина (с кнопкой «Сбросить») и сохраняются
между запусками. `range` рисует ползунок с живым значением и необязательным
`unit` (`"%"`, `"мс"`), `tags` — редактируемый список тегов (`maxItems` до 200),
`section` — заголовок-разделитель без значения, `secret` шифруется через
`safeStorage` (`octo.secrets.get(key)`), а `action` вызывает `octo.onSettingAction(fn)`.
Любой элемент может задавать условную видимость `showIf: { key, equals | notEquals }`.

```json
{
  "key": "mode",
  "type": "select",
  "title": "Режим",
  "description": "Как вести себя на странице.",
  "options": [
    { "value": "soft", "label": "Мягкий" },
    { "value": "hard", "label": "Строгий" }
  ],
  "default": "soft"
}
```

`key` — `lower_snake_case`, до 48 символов. Значения нормализуются по типу:
неизвестный вариант `select` заменяется на `default`, число обрезается по
`min`/`max`, строка — по `maxLength`.

---

### Косметические паки

Пакет с `"cosmetic": true` — это набор CSS без скриптов. Манифест разрешает
только `page:css`; `page:script`, `network`, `navigation` и остальные
разрешения с ним отклоняются. Установка, подпись и проверки те же, что у
обычного плагина: пакет ставится из файла, а история версий
позволяет откатиться.

В менеджере пакет помечен «косметика». Если он выключен, рядом появляется
**«Превью»**: пакет включается на 20 секунд, показывает изменения на ленте и
сам выключается. Кнопка включения рядом действует как обычно.

### Квоты и ресурсы

- `octo.storage` — до **32 МБ** JSON на плагин (вынесено в отдельные файлы `plugins/.storage/<id>.json`).
- `octo.files` (разрешение `files`) — до **512 МБ** на плагин, до **64 МБ** на файл, до **2 000** файлов, глубина до **8** папок, до **600** файловых операций в минуту.
- Команды — до **128**, строки панели — до **128**, окна плагина — до **8**, кнопки в шапке — до **8**, настройки — до **64**.
- `octo.page.run` / `runFile` — изолированный мир, скрипт до **2 МБ**, таймаут по умолчанию 10 с (до 60 с), аргументы, результат и сообщения `postMessage`/RPC до **8 МБ** (поддерживаются `Uint8Array`/`ArrayBuffer`).
- `octo.net.fetch` / `octo.session.fetch` — тело запроса до **32 МБ**, ответ до **64 МБ**.
- `octo.downloads.save` — до **256 МБ**; `octo.downloads.download` — поток до **2 ГБ**, до **6** параллельных слотов и **300** постановкок/мин.
- `octo.page.injectCSS` / `setCSS` — до **512 КБ** CSS на блок.
- Пакет — до **25 МБ** zip; распакованный — до **64 МБ** и **500** файлов; точка входа — до **6 МБ**; отдельный файл — до **16 МБ**.

Карточка плагина в менеджере показывает, сколько занято хранилище и сколько
команд и строк панели зарегистрировано.

## Точка входа и жизненный цикл

`index.js` (или `.mjs`) — классический скрипт (либо ES-модуль с относительными импортами `./...`,
если в манифесте указано `"module": true` или расширение `.mjs`). `require()` и внешние пакеты недоступны.
Код выполняется в скрытом окне плагина; страница TikTok в этот момент ещё не
доступна. Регистрируйте команды в `onActivate`, а к странице обращайтесь в
`onPageReady` или по действию пользователя.

```js
let greeting = 'Привет';

octo.onActivate(async () => {
  greeting = octo.settings.get().greeting || greeting;

  await octo.commands.add({
    id: 'hello',
    title: 'Поздороваться',
    description: 'Показывает приветствие.',
    run: () => octo.notify(greeting),
  });

  await octo.ui.panelRow({
    id: 'count',
    label: 'Посчитать видео',
    run: async () => {
      const count = await octo.page.run(`return document.querySelectorAll('video').length;`);
      await octo.notify(`Видео: ${count}`);
    },
  });
});

octo.onSettingsChange((values) => {
  greeting = values.greeting || greeting;
});

octo.onDeactivate(async () => {
  await octo.commands.remove('hello').catch(() => {});
  await octo.ui.removePanelRow('count').catch(() => {});
});
```

### События

| Метод                       | Когда вызывается                                                 |
| :-------------------------- | :--------------------------------------------------------------- |
| `octo.onActivate(fn)`       | плагин запущен, можно регистрировать команды                     |
| `octo.onDeactivate(fn)`     | плагин выключают или приложение закрывается; до 800 мс на уборку |
| `octo.onPageReady(fn)`      | страница TikTok загрузилась; `fn({ url, title })`                |
| `octo.onPageNavigate(fn)`   | SPA-переход внутри TikTok; `fn({ url, title })`                  |
| `octo.onSettingsChange(fn)` | пользователь изменил настройку; `fn(values)`                     |
| `octo.onSettingAction(fn)`  | нажата кнопка настройки с типом `action`; `fn(key)`              |
| `octo.onThemeChange(fn)`    | изменилась тема или палитра приложения; `fn(theme)`              |

Обработчики могут быть асинхронными. Ошибки не роняют приложение: они
попадают в лог плагина и в карточку менеджера.

### Контекст

```js
octo.apiVersion; // 1
octo.plugin; // { id, name, version, author, permissions }
octo.app; // { version, electron, platform }
```

`octo.plugin` и `octo.app` заморожены. Подменить их или получить доступ к
`ipcRenderer` из плагина нельзя.

---

## API

### `octo.settings.get()` / `octo.settings.set(key, value)`

Возвращает текущие значения настроек синхронно и позволяет обновлять обычные
настройки (`boolean`, `string`, `textarea`, `number`, `select`, `color`) из кода
плагина с немедленной синхронизацией в менеджере:

```js
const { greeting, accent } = octo.settings.get();
await octo.settings.set('greeting', 'Новое приветствие');
```

Поля типов `secret` и `action` через `settings.set()` не изменяются.

### `octo.storage`

Асинхронное хранилище плагина, до **32 МБ** на плагин (сохраняется отдельно в
`plugins/.storage/<id>.json`, чтобы не раздувать общее состояние). Значения
должны сериализоваться в JSON.

```js
await octo.storage.set('last-run', Date.now());
await octo.storage.setMany({ count: 1, mode: 'fast' });
const all = await octo.storage.getAll();
const last = await octo.storage.get('last-run');
const keys = await octo.storage.keys();
const usage = await octo.storage.usage(); // { bytes, limit }
await octo.storage.remove('last-run');
await octo.storage.clear();
```

Ключ — `[a-zA-Z0-9._-]`, до 64 символов. Хранилище переживает обновления и
удаляется вместе с плагином.

### `octo.assets` и `octo.app`

Чтение файлов, упакованных внутрь самого плагина, и получение живого состояния
окна и канала обновлений приложения:

```js
const files = await octo.assets.list();
const template = await octo.assets.read('panel.html', 'utf8');
const rawBytes = await octo.assets.read('icon.png', 'bytes'); // Uint8Array
const url = octo.assets.url('icon.png'); // octo-plugin://<id>/icon.png

octo.app.channel; // 'stable' | 'dev'
octo.app.updateChannel; // 'stable' | 'dev'
const callbackUrl = octo.app.deepLinkUrl('oauth/callback', { flow: 'pkce' });
// tiktok-octo://plugin/<id>/oauth/callback?flow=pkce
octo.onDeepLink((ev) => {
  octo.log('Диплинк:', ev.path, ev.query);
});
const appState = await octo.app.getState();
// { version, electron, platform, channel, updateChannel, locale, dir, focused, fullscreen, pip, chatOpen, playing, profile, pageUrl, activeTabId, tabsCount, lowSpecMode }
const stopAppWatch = octo.app.onStateChange((state) => {
  octo.log('Состояние изменилось:', state.activeTabId, state.focused);
});
```

### `octo.omnibox`, `octo.services` и `octo.bus`

Базовые API без отдельных разрешений:

- `octo.omnibox.registerProvider({ id, prefix?, title?, placeholder?, onQuery, onSelect })` —
  асинхронные результаты прямо в `Ctrl+K` (поддерживает `Shift+Enter` в отдельной вкладке через `meta.inTab`).
- `octo.services.provide(name, handler)` / `revoke()` / `has()` / `list()` / `call(name, args, { timeoutMs? })` —
  типовой межплагинный RPC-контракт.
- `octo.bus.emit(topic, data?)` / `on(topic, (data, meta) => void)` —
  шина событий между активными плагинами (`meta = { topic, from }`).

### `octo.tabs` и `octo.alarms`

Работа с мини-вкладками и локальными таймерами плагина (таймеры автоматически очищаются при отключении):

```js
// Чтение списка вкладок и подписка доступны без отдельных разрешений:
const tabs = await octo.tabs.list(); // { activeId, feedFrozen, items }
const active = await octo.tabs.getActive();
const offTabs = octo.tabs.onChange((state) => octo.log('Вкладок:', state.items.length));

// Открытие, активация и закрытие вкладок требуют разрешение `navigation`:
const { id } = await octo.tabs.open('https://www.tiktok.com/@tiktok', { background: true });
await octo.tabs.activate(id);
await octo.tabs.close(id);

// Таймеры (однократный или периодический, periodMs >= 10 000):
await octo.alarms.create('sync', { delayMs: 2000, periodMs: 60_000 });
octo.alarms.onAlarm((alarm) => octo.log('Будильник:', alarm.id));
```

### `octo.theme.get()`

Возвращает текущую тему и токены палитры Material 3:

```js
const theme = await octo.theme.get();
// { mode: 'dark', dark: true, amoled: false, palette: 'octo-lavender', tokens: { ... } }
```

### `octo.commands.add(spec)`

Добавляет команду в палитру команд и меню «Плагины». Возвращает полный
идентификатор вида `plugin:app.author.plugin:hello`.

```js
await octo.commands.add({
  id: 'hello',            // локальный id, [a-zA-Z0-9._-], до 48
  title: 'Поздороваться', // до 80 символов
  description: '...',     // необязательно
  run(payload) { ... },   // sync или async
});
```

Команда существует, пока плагин активен. При выключении и падении хоста она
исчезает. Не создавайте команды на верхнем уровне файла — используйте
`onActivate`.

### `octo.commands.remove(id)`

Удаляет команду по локальному `id`.

### `octo.ui.panelRow(spec)`

Добавляет строку в категорию **«Плагины»** панели функций:

```js
await octo.ui.panelRow({
  id: 'count',
  label: 'Посчитать видео', // до 80
  description: '...',
  run() { ... },
});
```

Удаление — `octo.ui.removePanelRow(id)`. Обновление на лету —
`octo.ui.updatePanelRow(id, { label, description, badge })`.

### `octo.ui.confirm` / `prompt` / `pick`

Встроенные MD3-диалоги приложения без выхода на страницу:

```js
const ok = await octo.ui.confirm({ title: 'Удалить?', message: 'Очистить список?' });
const name = await octo.ui.prompt({ title: 'Название', placeholder: 'Введите текст…' });
const choice = await octo.ui.pick({
  title: 'Выберите вариант',
  items: [{ value: 'a', label: 'Вариант А', description: 'Пояснение' }],
});
```

### `octo.ui.contextMenu.add(spec)`

Добавляет пункт в контекстное меню страницы:

```js
await octo.ui.contextMenu.add({
  id: 'copy-author',
  title: 'Скопировать автора',
  run(context) {
    // context: { pageURL, linkURL, selectionText, isEditable, mediaType, srcURL }
    octo.notify(context.linkURL || 'нет ссылки');
  },
});
```

Удаление — `octo.ui.contextMenu.remove(id)`. Пункт появляется в меню только
пока плагин активен.

### `octo.shortcuts.add(spec)` — `shortcuts`

Регистрирует внутриприложенческое сочетание клавиш:

```js
await octo.shortcuts.add({
  id: 'random-channel',
  title: 'Случайный канал',
  accelerator: 'Ctrl+Shift+Y',
  run: openRandomChannel,
});
```

Поддерживаются `Ctrl`, `Cmd`/`Meta`, `Alt`, `Shift`, буквы, цифры, F1–F24,
стрелки, Enter, Escape, Space и основные клавиши. Обязателен хотя бы один из
`Ctrl`/`Cmd`/`Alt`, чтобы плагин не перехватывал обычный ввод. Глобальные
системные сочетания недоступны. Если клавиши уже заняты приложением, приоритет
у приложения. Удаление — `octo.shortcuts.remove(id)`.

### `octo.notify(text)`

Короткое сообщение в полосе заголовка. Приложение добавляет имя плагина:
`Мой плагин: текст`. До 300 символов, не чаще 20 раз в минуту.

### `octo.page.injectCSS(css)` — `page:css`

Добавляет CSS на страницу TikTok. `@import` и внешние адреса в `url()`,
`src()` и `image-set()` запрещены, в том числе записанные через
CSS-экранирование (`u\72l(…)`): используйте `data:` URI, если нужна картинка или
шрифт. Относительные адреса (`url(/…)`) и `#фрагменты` разрешены.

```js
await octo.page.injectCSS(`
  [data-e2e="recommend-list-item-container"] {
    outline: 1px solid rgba(255, 179, 193, 0.35);
  }
`);
```

CSS применяется и после перезагрузки страницы, пока плагин включён. Не чаще
240 вызовов в минуту и не больше 512 КБ CSS на плагин. Для обновления или удаления
отдельного блока без накопления правил используйте именованный CSS:

```js
await octo.page.setCSS('frame', 'body { outline: 2px solid #8c84a9; }');
// Или с применением также к боковому чату и вложенным фреймам:
await octo.page.setCSS('theme', ':root { --octo-md-primary: #7cd4ff !important; }', {
  targets: ['page', 'chat', 'frames'],
});
await octo.page.removeCSS('frame');
```

### `octo.page.run` / `runFile` / `contentScripts` / `octoBridge` — `page:script`

Выполняет строку (`page.run(code, args, options)`) или относительный `.js`-файл
пакета (`page.runFile(file, args, options)`) в **изолированном мире** активной
вкладки, ленты, бокового чата или конкретной мини-вкладки (`options.target`:
`'active' | 'feed' | 'chat' | { tabId }`, `options.timeoutMs` до 60 с).
Также в `plugin.json` можно объявить `manifest.contentScripts` (`file`, `css`,
`matches`, `target: 'page' | 'chat' | 'both'`) — они автоматически инжектируются
в ленту, мини-вкладки и при SPA-переходах (`history.pushState`) без утечки стилей между вкладками.

- DOM доступен (`document`, `querySelector`, события, атрибуты, стили);
- внутренние объекты сайта и его JS-переменные — нет;
- Node, `require`, `process` — нет;
- скрипт до **2 МБ**, аргументы, результат и сообщения `postMessage`/RPC до **8 МБ**.

Граница проводится в самом изолированном мире Chromium, где выполняется скрипт:

- **своя CSP мира** (`default-src 'none'`, без `'unsafe-eval'`): прямые `fetch`,
  `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `import()`,
  внешние `<script>`/`<object>`, а также `eval`, `Function` и
  `[].constructor.constructor` не работают. Изображения, медиа и шрифты
  разрешены с origin страницы (`'self'`), `data:` и `blob:`;
- **замки в мире скрипта**: `document.cookie` пуст, `localStorage`,
  `sessionStorage`, `indexedDB`, `cookieStore`, `caches` и `window.open`
  бросают ошибку; нельзя создать `<iframe>`, `<frame>`, `<object>`, `<embed>`,
  `<script>`, `<base>`, `<meta>`, `<link>` или задать атрибуты `on*`. При этом
  свободная работа с DOM, `innerHTML`/`outerHTML`, `insertAdjacentHTML`,
  `<style>` и инлайн-стилями разрешена;
- если защиту мира включить не удалось, скрипт не выполняется вовсе, а вызов
  отклоняется с ошибкой.

Замки ставятся только в мире плагина: сайт и другие плагины их не видят. Внутри
изолированного мира доступен замороженный мост `octoBridge`:

- `emit(channel, data)` / `on(channel, fn)` — обмен событиями с плагином;
- `handle(method, fn)` / `invoke(method, data, { timeoutMs })` — двусторонний RPC
  в паре с `octo.page.handle(method, fn)` / `octo.page.invoke(method, data, { target, timeoutMs })`;
- `onCleanup(fn)` — хук очистки при выгрузке, отзыве прав или повторной инъекции.

```js
// Аргументы доступны внутри скрипта как переменная args:
const count = await octo.page.runFile('content/mark.js', { sel: 'video' }, { target: 'page' });

// Двусторонний RPC «страница ↔ плагин»:
octo.page.handle('fetchMeta', async ({ id }) => {
  const res = await octo.session.fetch(`https://www.tiktok.com/api/...`);
  return res.json;
});
await octo.page.run(`
  const meta = await octoBridge.invoke('fetchMeta', { id: '123' });
  octoBridge.onCleanup(() => console.log('cleaned up'));
`);

// Ожидание появления элемента через MutationObserver:
const hit = await octo.page.waitFor('[data-e2e="comment-item"]', { timeoutMs: 8000 });
```

Для типовых медиа-сценариев доступны структурированные хелперы:

```js
const media = await octo.page.getMediaInfo();
// { url, title, author, authorName, description, videoId, videoUrl, hashtags, music, createTime, poster, sources, isBlob, video }

const offVideo = octo.page.onVideoChange((info) => {
  octo.log('Новое видео:', info.videoId, info.author);
});

const stop = await octo.page.watch(
  'comments',
  '[data-e2e="comment-item"]',
  (event) => {
    // event: { id, count, matched, texts, items? }
  },
  { attributes: ['data-id'], limit: 20 },
);
```

### `octo.page.getResources()` / `onResource()` — `page:network`

Позволяет наблюдать за реальными URL, статусом, размером и MIME-типом
медиапотоков и ресурсов, которые загружает страница TikTok (полезно, когда
`<video src="blob:...">` воспроизводится через MSE). Cookies и заголовки
авторизации сюда не передаются.

```js
const streams = await octo.page.getResources({ kind: 'video', limit: 20 });
// [{ id, url, method, status, resourceType, kind, mimeType, contentLength, contentRange, pageUrl, timestamp }]

const off = octo.page.onResource(
  (item) => {
    octo.log('Найден поток:', item.url, item.mimeType, item.contentLength);
  },
  { kind: 'media' },
);
```

### `octo.session.fetch(url, options)` — `page:session`

Выполняет запрос к `tiktok.com` и его медиа-CDN с активной сессией вкладки
(cookies и `Referer: https://www.tiktok.com/`), возвращая текст, JSON или
сырые байты (до 32 МБ). Заголовки `set-cookie` из ответа вырезаются, а чужие
сайты за пределами TikTok и его CDN отклоняются.

```js
const res = await octo.session.fetch(videoStreamUrl, {
  responseType: 'bytes', // 'text' | 'json' | 'bytes' | 'base64'
});
// res.bytes -> Uint8Array
```

> **Риск.** `page:script` — самое сильное разрешение. Плагин видит содержимое
> страницы, включая сообщения и элементы интерфейса, и может передать
> прочитанное на хосты из своего `networkHosts` через `octo.net.fetch`. Прямой
> сети у скрипта нет, внешние адреса и `@import` в `<style>`, `style` и
> `CSSStyleSheet` также блокируются замками в изолированном мире (остаются только
> `data:`, `blob:` и относительные пути), однако медиаэлементы (`<audio>`/
> `<video>`) подчиняются CSP самого сайта. Поэтому `page:script` — только для
> плагинов, автору которых вы доверяете.

### `octo.playback` — `playback`

Управление текущим роликом, громкостью (до 200 %), эквалайзером, картинкой и PiP.

```js
const status = await octo.playback.status();
// { playing, muted, time, duration, volume, speed, loop, equalizer, mono, fit, picture, abLoop, pip }

await octo.playback.play();
await octo.playback.pause();
await octo.playback.setMuted(true);
await octo.playback.seek(12.5);
await octo.playback.setVolume(1.5); // 0…2 (до 200 %)
await octo.playback.setSpeed(1.5); // 0.5…3
await octo.playback.setLoop(true);
await octo.playback.setEqualizer('music'); // 'off' | 'speech' | 'music'
await octo.playback.setNormalize(true); // выравнивание громкости
await octo.playback.setMono(true); // моно-режим
await octo.playback.setPicture({ brightness: 105, contrast: 110, sharpness: 40 });
// Точки и сегменты на шкале прогресса ролика (color — hex, videoId '*' для всех)
await octo.playback.setMarkers([
  { id: 'intro', time: 2, endTime: 7, label: 'Интро', color: '#7c4dff' },
  { id: 'drop', time: 18, label: 'Кульминация' },
]);
await octo.playback.clearMarkers();
```

### `octo.feed.next()` / `octo.feed.prev()` — `feed`

Перелистывает ленту на следующее или предыдущее видео тем же путём, что и
кнопки приложения. Работает и в PiP.

### `octo.downloads` — `downloads`

Потоковая загрузка медиафайлов (до **2 ГБ**, до **6** параллельных слотов на
плагин, 300/мин) с проверкой HTTP-статуса, MIME и magic bytes, поддержкой
`Referer` и сессии TikTok, тихим режимом `silent: true`, подпапками `subdir`,
токеном папки (`pickDirectory()`), политикой конфликтов `conflictAction: 'uniquify' | 'skip' | 'overwrite'`,
пакетной загрузкой (`downloadBatch`), сохранением буферов (`save` до **256 МБ**) и
управлением очередью (`list`, `get`, `wait`, `pause`, `resume`, `cancel`,
`exists`, `clearFinished`, `extractAudio`).

```js
const dir = await octo.downloads.pickDirectory({ title: 'Папка для сохранений' });
const check = await octo.downloads.exists('clip.mp4', { dirToken: dir?.token, subdir: 'liked' });

const batch = await octo.downloads.downloadBatch(
  [{ url: videoUrl, filename: 'clip.mp4', expectedMime: 'video/' }],
  {
    concurrency: 4,
    silent: true,
    dirToken: dir?.token,
    subdir: 'liked',
    conflictAction: 'skip',
    onProgress: ({ completed, total }) => octo.log(`${completed}/${total}`),
  },
);
```

### `octo.files` и `octoPanel.files` — `files`

Изолированное файловое хранилище плагина внутри профиля приложения
(`<userData>/plugins/.data/<id>/`, до **512 МБ**, до **64 МБ** на файл, до
**2 000** файлов, глубина до **8** папок). Доступа к остальной файловой системе
нет: символические ссылки, `..`, абсолютные пути и запись исполняемых
расширений (`.exe`, `.sh`, `.bat`, `.ps1`, `.js`, `.dll`, `.desktop` и др.)
жёстко блокируются. Все записи выполняются атомарно через временный файл.

- **Обычные файлы и `gzip`:** `readText`, `readJson`, `readBytes`, `readRange`
  (поблочное чтение до 8 МБ), `writeText`, `writeJson`, `writeBytes`, `append`,
  `exists`, `stat`, `list`, `mkdir`, `move`, `copy`, `remove`, `clear`, `usage`.
  Параметр `{ gzip: true }` сжимает данные перед записью; `{ gzip: 'auto' }` или
  `{ gzip: true }` прозрачно распаковывает при чтении (с защитой от gzip-бомб).
- **JSONL-журналы (`octo.files.jsonl`):** `append(path, record | records[])`,
  `query(path, { offset, limit, reverse, match, search, searchFields, timeField, since, until })`,
  `count(path, filter)`, `compact(path, { keepLast, maxBytes, dedupeBy, dedupeKeep })`
  — идеально для длинных историй прослушиваний и логов без загрузки всего файла в память.
- **Импорт/экспорт и потоковый URL:** `pickOpen(...)` (возвращает
  `{ name, size, ext, data }` без раскрытия полного пути ОС), `pickSave(...)`,
  `reveal(path?)` и `url(path)` — локальный адрес `octo-plugin://<id>/__data/<path>`
  с поддержкой HTTP `Range` (`206 Partial Content`) для `<video>`, `<audio>`,
  `fetch()` и больших `.wasm`/медиафайлов.
- **Прямой доступ из HTML-окон:** весь API (включая `url()`) доступен в
  `octoPanel.files` при наличии разрешения `files`.

```js
// Пример: журнал истории прослушиваний с пагинацией и экспортом
await octo.files.jsonl.append('history.jsonl', {
  ts: Date.now(),
  track: 'Midnight City',
  author: '@artist',
  videoId: '734001',
});

// Страница 1 самых свежих записей с фильтрацией в main-процессе
const page = await octo.files.jsonl.query('history.jsonl', {
  reverse: true,
  offset: 0,
  limit: 50,
  search: 'Midnight',
  searchFields: ['track', 'author'],
});

// Периодическое сжатие журнала с дедупликацией по videoId
await octo.files.jsonl.compact('history.jsonl', {
  dedupeBy: 'videoId',
  keepLast: 20000,
});

// Экспорт истории через системный диалог
const dump = await octo.files.readText('history.jsonl');
await octo.files.pickSave({ suggestedName: 'listening-history.jsonl', data: dump });
```

### `octo.ui.window`, `sidebar`, `popover`, `toolbar` и `statusWidget` — `ui:window`

Позволяют открывать собственные песочные HTML-окна плагина (`ui.window`),
встраиваемую боковую панель (`octo.ui.sidebar`), всплывающий поповер поверх
страницы (`octo.ui.popover`) и живые пилюли статуса в верхней полосе
(`octo.ui.statusWidget`, до 4 на плагин). Внутри встроенных поверхностей свойство
`octoPanel.surface` равно `'window' | 'sidebar' | 'popover'`, а
`octoPanel.window.close()` закрывает саму панель или поповер без закрытия
главного окна. В HTML-окнах доступны библиотека MD3 `<link rel="stylesheet" href="__octo_ui.css" />`,
`octoPanel.settings`, `octoPanel.storage`, `octoPanel.files`, `octoPanel.assets`,
`octoPanel.clipboard`, `octoPanel.openExternal`, `octoPanel.notify`,
`octoPanel.i18n`, `octoPanel.window.{setTitle,setBounds,setAlwaysOnTop,setIgnoreMouseEvents,focus,hide,show}`,
двусторонний RPC (`octoPanel.handle/invoke` ↔ `octo.ui.{window,sidebar,popover}.handle/invoke`),
а также локальные **WebAssembly** (`'wasm-unsafe-eval'`), **Web Workers** (`blob:`)
и `fetch(octoPanel.assets.url(...))` / `fetch(octoPanel.files.url(...))`!
В верхнюю полосу приложения можно добавить до 8 кнопок с бейджами и до 4 пилюль статуса:

```js
await octo.ui.toolbar.add({
  id: 'dl-btn',
  title: 'Загрузчик',
  icon: 'download', // пресет, путь к картинке или символ
  badge: '1',
  run: () => octo.ui.sidebar.open({ file: 'sidebar.html', title: 'Загрузчик', width: 380 }),
});

await octo.ui.statusWidget.set({
  id: 'sync',
  text: 'Синхронизация 2/5',
  tone: 'accent', // 'default' | 'accent' | 'success' | 'warning' | 'error'
  progress: 40,
  onClick: () =>
    octo.ui.popover.open({ file: 'popup.html', anchor: 'right', width: 320, height: 280 }),
});
```

### `octo.ui.atmosphere.set(spec)` / `clear()` — `ui:atmosphere`

Безопасный декларативный слой декоративной атмосферы (падающие частицы/снег,
гирлянда, сезонная палитра оболочки). Плагин передаёт только проверенные
параметры: физику, текстуры, разброс, прозрачность, зоны на сайте (`everywhere`,
`around_video`, `sides_only`, `background`, `video_only`, `sidebar_only`) и
целевые экраны (`targets: { site, chat, shell, frames }`). Чужой JavaScript в
оболочке приложения не выполняется.

```js
await octo.ui.atmosphere.set({
  enabled: true,
  targets: { site: true, chat: true, shell: true, frames: true },
  zone: 'around_video',
  particles: {
    enabled: true,
    texture: 'crystal',
    density: 90,
    size: 14,
    sizeSpread: 55,
    scatter: 60,
    opacity: 0.85,
    opacitySpread: 0.35,
    gravity: 1,
    wind: 0.35,
    turbulence: 0.7,
    spin: 0.8,
    cursor: 'repel',
  },
  garland: { enabled: true, opacity: 0.95, twinkle: true, style: 'ice' },
});
await octo.ui.atmosphere.clear();
```

### `octo.ui.overlay.show(spec)` / `hide(id)` — `overlay`

Текстовая плашка поверх страницы (поддерживает обновление по `id`, `subtext`,
полосу прогресса `progress: 0..100`, `position` и `tone`).

```js
await octo.ui.overlay.show({
  id: 'dl',
  text: 'Скачивание ролика',
  subtext: '45%',
  progress: 45,
  position: 'bottom-right',
  timeoutMs: 0, // не скрывать автоматически
});
await octo.ui.overlay.hide('dl');
```

### `octo.library` и `octo.notes` — `library`

Работа с локальными закладками библиотеки, очередью «Посмотреть позже» и
заметками к авторам:

```js
await octo.library.addCurrent({ queue: true, note: 'Референс', tags: ['vfx'] });
const { items, queue } = await octo.library.list();
await octo.library.setTags(items[0].id, ['vfx', 'color']);
await octo.library.openOffline(items[0].id);
await octo.notes.set('@author', { note: 'Монтаж', tags: ['vfx', 'color'] });
```

### `octo.history` и `octo.stats` — `history`

Доступ к локальной истории просмотров и сводной статистике:
`octo.history.list({ query, author, limit })`, `remove(id)`, `clear()`, `open(id)`
и `octo.stats.get()` (`{ today: { minutes, seconds, videos }, week, topAuthors }`).

### `octo.capture.frame(options)` — `capture`

Снимает кадр страницы (`png` / `jpeg`) в `dataUrl`, `base64` или `Uint8Array`
(`bytes`), при `save: true` сохраняет файл на диск.

### `octo.i18n` и локализация пакета (`locales/*.json`)

Файлы `locales/ru.json`, `locales/en.json` и т.д. внутри плагина автоматически
подгружаются под язык приложения (базовая возможность; `i18n` нужен только для
устаревшего `octo.i18n.get()`):

```js
const label = octo.i18n.t('greeting', { name: 'Octo' });
octo.i18n.onChange((bundle) => octo.log('Язык:', bundle.locale, bundle.dir));
```

Те же `locales/*.json` локализуют карточку плагина в менеджере: описание
берётся из ключа `plugin.description`, а поля настроек — из
`setting.<key>.title`, `setting.<key>.description`, `setting.<key>.placeholder`,
`setting.<key>.button` (для `action`) и `setting.<key>.option.<value>` (для
`select`). Если ключа нет, остаётся текст из `plugin.json`.

### `octo.chat` и `octo.streaks`

Регистрация `/slash`-команд в поле ввода чата, чтение быстрых ответов и
статуса огоньков (read-only) — базовые; открытие/закрытие панели требует
`navigation`, а `insertText()` — `page:script`:

```js
await octo.chat.slash.register({
  id: 'quote',
  command: 'quote',
  title: 'Цитата дня',
  run: () => '— Вдохновляющая цитата',
});
const streaks = await octo.streaks.get(); // { count, atRiskCount, items }
```

### `octo.clipboard` — `clipboard` и `clipboard:read`

`octo.clipboard.write(text)` (до 100 000 символов) и `octo.clipboard.writeImage(input)`
работают с разрешением `clipboard`. Чтение текста `octo.clipboard.readText()`
требует отдельного разрешения `clipboard:read`.

### `octo.os.notify({ title, body })` — `os:notify`

Показывает системное уведомление от имени TikTok Octo. Заголовок до 80
символов, текст до 300; не больше 10 уведомлений в минуту.

### `octo.discord` — `presence:discord`

Локальный мост Discord Rich Presence (подключение к локальному IPC-сокету
Discord на машине пользователя без сетевых запросов в интернет).

```js
const res = await octo.discord.setActivity({
  clientId: '1234567890123456789',
  type: 3, // 0 Playing, 2 Listening, 3 Watching, 5 Competing
  details: 'Смотрит TikTok',
  state: 'Лента рекомендаций',
  startTimestamp: Math.floor(Date.now() / 1000),
  largeImage: 'tiktok_octo',
  largeImageText: 'TikTok Octo',
  buttons: [{ label: 'Открыть видео', url: 'https://www.tiktok.com/@user/video/123' }],
});

const status = await octo.discord.status();
await octo.discord.clearActivity();
await octo.discord.disconnect();
```

### `octo.net` (`fetch`, `stream`, `ws.connect`) — `network`

HTTP/HTTPS-запросы, потоковый приём (`mode: 'text' | 'bytes' | 'lines' | 'sse'`,
поддержка `AbortSignal` и `abort()`) и WebSocket-клиент `octo.net.ws.connect(url)`
(`wss://` или `ws://localhost` в dev-режиме, до 4 активных сокетов на плагин,
кадр до 1 МБ) к внешним API без cookies приложения и сессии TikTok. Если
`networkHosts` в манифесте пуст, разрешены любые публичные https/wss-хосты.

```js
const response = await octo.net.fetch('https://api.example.com/v1/file.bin', {
  method: 'GET',
  responseType: 'bytes', // 'text' | 'json' | 'bytes' | 'base64'
  timeoutMs: 30000,
});
// { ok, status, statusText, url, mimeType, headers, size, bytes }

// Стриминг SSE или построчного ответа (напр. от внешнего API):
const stream = octo.net.stream('https://api.example.com/events', { mode: 'sse' }, (ev) => {
  octo.log('SSE:', ev.event, ev.data);
});
await stream.done;

// WebSocket с автоматической очисткой при выгрузке/отзыве network:
const ws = octo.net.ws.connect('wss://stream.example.com/ws');
await ws.ready;
ws.onMessage((data, { binary }) => octo.log('WS:', binary, data));
await ws.send({ hello: 'octo' });

// Локальный loopback-приёмник 127.0.0.1 (OAuth callback, OBS / Stream Deck):
const srv = await octo.net.listenLocal((req) => ({
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8' },
  body: `OK: ${req.query.code || ''}`,
}));
octo.log('OAuth redirect URI:', `${srv.url}/callback`);
```

Ограничения: методы `GET/HEAD/OPTIONS/POST/PUT/PATCH/DELETE`, тело до **32 МБ**,
ответ/поток до **64 МБ**, таймаут до 60 с, 400 запросов в минуту (до 6 активных потоков). Заголовки `Cookie`,
`Host`, `Origin`, `Content-Length` отбрасываются (`Referer` с `https://` разрешён).

### `octo.ai` — `ai`

Работа через настроенного пользователем ИИ-агента «Окти» (ключ API и история
переписки плагину не раскрываются): одиночные ответы `complete()` с поддержкой
изображений (`image` / `images`, до 4 картинок PNG/JPEG/WebP, 4 МБ суммарно),
потоковый вывод `stream()` и регистрация собственных инструментов плагина для
вызова из чата Окти (до 8 инструментов на плагин):

```js
const ai = await octo.ai.status(); // { available, enabled, provider, model }
if (ai.available) {
  const frame = await octo.capture.frame({ format: 'jpeg', encoding: 'dataUrl' });
  const res = await octo.ai.complete({ prompt: 'Что в кадре?', image: frame.dataUrl });
  octo.log(res.text);

  const s = octo.ai.stream({ prompt: 'Перескажи в 2 строках' }, (delta) => {
    octo.log('Δ', delta);
  });
  await s.done;
}
const unregisterTool = await octo.ai.registerTool({
  name: 'summarize_saved',
  description: 'Возвращает сводку по сохранённым заметкам плагина',
  parameters: { type: 'object', properties: { tag: { type: 'string' } } },
  run: async ({ tag }) => ({ count: 3, tag }),
});
// Позже можно снять инструмент: await unregisterTool();
```

### `octo.updates` и `octo.permissions`

- `octo.updates.getInfo()` — сведения об источнике обновлений и ожидающей версии.
- `octo.updates.check()` — проверить обновления вручную по `manifest.update` или каталогу.
- `octo.updates.propose({ version, url, sha256?, changelog?, minAppVersion? })` —
  предложить обновление (требует подтверждения пользователя).
- `octo.permissions.list()` / `has(perm)` — список текущих выданных прав плагина.
- `octo.permissions.request(perm, reason?)` — показать пользователю диалог запроса
  дополнительного разрешения во время работы; `onChange(cb)` — подписка на изменения.

### `octo.navigate(url)` — `navigation`

Открывает страницу TikTok внутри приложения:

```js
await octo.navigate('/@username');
await octo.navigate('https://www.tiktok.com/search?q=octo');
```

Принимаются только относительные пути и `https://…tiktok.com`. Внешние сайты,
`javascript:` и произвольные схемы запрещены. Для навигации по клику на DOM
это удобнее, чем создавать ссылку вручную.

### `octo.secrets`

Шифрованное хранилище строк для токенов и паролей. Использует системное
хранилище ключей Electron (`safeStorage`), а не обычный JSON.

```js
await octo.secrets.set('api-token', '...');
const token = await octo.secrets.get('api-token');
await octo.secrets.remove('api-token');
await octo.secrets.clear();
```

До 64 КБ на значение и 128 КБ на плагин. Если системное хранилище недоступно,
вызов вернёт ошибку — в этом случае не сохраняйте секреты в `octo.storage`.

### `octo.openExternal(url)` — `links`

Открывает `https://`-ссылку в системном браузере. Другие схемы запрещены.

### `octo.log(...args)`

Пишет в консоль main-процесса при `OCTO_DEBUG=1` и в **логи плагина**. Логи
видны в карточке «Установленные» → «Разрешения, проверка, логи и настройки»,
их можно обновить кнопкой «Обновить». Не пишите туда токены и персональные
данные.

---

## Разрешения

Базовые возможности (`ui`, `storage`, `notify`) доступны всем. Остальные
перечисляются в `permissions`, показываются в диалоге установки и включаются по
умолчанию сразу после установки:

| Разрешение         | Риск    | Что даёт                                                                 |
| :----------------- | :------ | :----------------------------------------------------------------------- |
| `page:css`         | средний | добавлять, обновлять и удалять CSS на странице                           |
| `page:script`      | высокий | DOM, `getMediaInfo`, `watch`, `waitFor`, `octoBridge` и скрипт на стр.   |
| `page:network`     | высокий | наблюдать за URL, MIME и размером медиапотоков и ресурсов страницы       |
| `page:session`     | высокий | выполнять запросы к tiktok.com и его CDN с активной сессией вкладки      |
| `network`          | высокий | https-запросы (к хостам из `networkHosts` или любым, если список пуст)   |
| `navigation`       | средний | открывать страницы tiktok.com в приложении                               |
| `shortcuts`        | средний | назначать горячие клавиши                                                |
| `links`            | низкий  | открывать https-ссылки в браузере                                        |
| `playback`         | средний | управлять плеером, громкостью до 200 %, эквалайзером, картинкой и PiP    |
| `feed`             | средний | перелистывать ленту вперёд и назад                                       |
| `downloads`        | высокий | потоковые загрузки TikTok/CDN/разрешённых хостов, `save`, очередь, аудио |
| `ui:window`        | низкий  | открывать песочные HTML-окна плагина и добавлять кнопки в шапку          |
| `ui:atmosphere`    | низкий  | рисовать декоративные частицы, гирлянду и сезонную палитру в приложении  |
| `overlay`          | низкий  | показывать плашку и прогресс поверх страницы                             |
| `capture`          | средний | делать снимок кадра страницы (PNG/JPEG)                                  |
| `library`          | средний | читать и менять закладки библиотеки, очередь и заметки к авторам         |
| `history`          | средний | читать и очищать локальную историю просмотров                            |
| `i18n`             | низкий  | узнавать язык интерфейса и направление текста                            |
| `clipboard`        | низкий  | копировать текст и изображения в буфер обмена                            |
| `clipboard:read`   | средний | читать текст из системного буфера обмена                                 |
| `os:notify`        | низкий  | показывать системные уведомления от имени приложения                     |
| `presence:discord` | низкий  | передавать локальному клиенту Discord статус активности (IPC)            |
| `files`            | средний | изолированное файловое хранилище (`octo.files`, JSONL, gzip, `/__data/`) |
| `ai`               | высокий | запросы к настроенному ИИ-агенту Окти и свои инструменты для него        |

Пользователь может включить или отключить **любое** из 24 разрешений прямо в
карточке плагина в менеджере (изменения применяются сразу без перезапуска, а
кнопка «Сбросить по умолчанию» возвращает набор прав из манифеста). При
отключении разрешения вызовы соответствующего API отклоняются с ошибкой
`Нет разрешения ...` (`err.code === 'PERMISSION_DENIED'`, `err.permission`).

---

## Изоляция и разрешения

### Что делает приложение

1. **Манифест.** Строгая схема, известные разрешения, безопасные пути.
2. **ZIP.** CRC, лимиты, запрет symlink/path traversal/ZIP64/шифрования.
3. **Диалог установки.** Короткое подтверждение с автором, версией,
   источником, запрошенными разрешениями, сетевыми хостами и кодом плагина.
4. **Гибкие разрешения.** Любое из 22 разрешений включается и отключается
   переключателем в карточке установленного плагина без проверки подписей и
   блокировок по коду.
5. **Песочница.** Отдельное скрытое окно, `sandbox: true`,
   `contextIsolation: true`, без Node, без preload сайта, эфемерная сессия.
   Скрипты на странице (`page:script`) идут в отдельный изолированный мир со
   своей CSP и замками на cookie, хранилища сайта и фреймы (при свободном
   доступе к DOM, `innerHTML` и стилям).
6. **Сеть.** На уровне сессии плагина все прямые `http/https/ws/wss`
   отменяются. Сетевые запросы — только через `octo.net.fetch` при включённом
   разрешении `network`.
7. **Секреты.** `octo.secrets` шифрует значения через системное хранилище
   ключей; обычное `octo.storage` остаётся простым JSON.
8. **Падения.** После трёх падений подряд плагин автоматически отключается,
   чтобы не устраивать цикл перезапусков.
9. **Обновления.** Перед установкой новой версии окно показывает добавленные
   разрешения и сетевые хосты и предупреждает о понижении версии, сохраняя
   настройки, хранилище и пользовательские переключатели разрешений.

### Что плагин не может

- читать файлы, запускать процессы, ставить пакеты;
- получить `require`, `process`, `ipcRenderer`, `shell`;
- открыть своё окно, iframe, `<script>` или уйти на другой URL;
- ходить в сеть напрямую — ни из окна плагина, ни из скрипта на странице;
- остаться работать после выключения или удаления.

### Ограничения модели

Плагин с `page:script` живёт в одном DOM со страницей. Он может читать
видимый текст и элементы интерфейса. Это осознанный компромисс: без доступа к
DOM большинство полезных расширений невозможны. Что из этого следует:

- при включённом `network` прочитанное плагин может отправить во внешнюю сеть;
- CSP мира закрывает сетевые API и `eval` скрипта, но загрузки, которые браузер
  приписывает самой странице (`url()` в стилях, `<audio>`/`<video>`), подчиняются
  CSP сайта;
- переход страницы на внешний адрес не остаётся в приложении: такой адрес
  открывается в системном браузере, и пользователь это видит;
- отключайте лишние разрешения прямо в карточке плагина и ставьте плагины,
  которым доверяете.

---

## Сборка, подпись и публикация

Проверенные пакеты хранятся в репозитории (`plugins/packages/` и
`plugins/registry.json`) и доступны пользователям прямо в менеджере плагинов в
категории **«Библиотека плагинов»** (установка и обновление по одной кнопке), а
также могут публиковаться в Telegram-канале
[t.me/octo_plugins](https://t.me/octo_plugins) для установки файлом. В
репозиторий и `registry.json` попадают только плагины, одобренные владельцем
репозитория.

### Упаковка

```bash
node scripts/pack-plugin.js <папка> \
  --out plugins/packages \
  [--base-url https://raw.githubusercontent.com/.../plugins/packages] \
  [--update-registry plugins/registry.json] \
  [--key .octo-keys/plugin-private.pem]
```

Скрипт:

- проверяет манифест и запускает тот же статический аудит;
- отказывается собирать пакет с блокирующими находками;
- делает детерминированный ZIP (фиксированная дата и порядок файлов);
- считает SHA-256 и, если задан ключ, подпись Ed25519;
- с `--require-signature` отказывается собирать пакет без ключа;
- печатает готовую запись для `registry.json`.

Официальные плагины из `plugins/` собираются и подписываются одной командой
(`--only <id>` — один плагин). После сборки скрипт проверяет подписи так же,
как приложение, и падает, если ключа нет в `trusted-keys/`:

```bash
OCTO_PLUGIN_SIGNING_KEY=.octo-keys/plugin-private.pem npm run plugin:sign -- --only app.octo.shelf
```

В GitHub Actions то же делает workflow «Подпись плагинов»
(`.github/workflows/plugins-sign.yml`, запуск вручную): он берёт ключ из секрета
`OCTO_PLUGIN_SIGNING_KEY` и кладёт подписанные пакеты в артефакт
`signed-plugins`. Коммит в `plugins/packages/` и пост в канал делает издатель.
Обычный CI запускает `npm run plugin:verify`: недействительная подпись или
подпись чужим ключом в `plugins/packages/` и приватный ключ в `trusted-keys/`
роняют сборку.

### Ключи

```bash
node scripts/plugin-keygen.js --trust
gh secret set OCTO_PLUGIN_SIGNING_KEY < .octo-keys/plugin-private.pem
```

Ключи появятся в `.octo-keys/` (папка в `.gitignore`), а `--trust` положит
публичный ключ в `src/main/plugins/trusted-keys/octo-<keyId>.pem`: приложение
доверяет всем `*.pem` из этой папки. Без `--trust` скопируйте
`plugin-public.pem` туда сами.

Приватный ключ хранится только у издателя и в секрете `OCTO_PLUGIN_SIGNING_KEY`
(путь к PEM или сам PEM). В репозиторий его нельзя.

Пакеты, подписанные ключом, начинают показываться «официальными» только в
версии приложения, где этот ключ уже лежит в `trusted-keys/`. Для старых версий
`OCTO-SIGNATURE.json` — обычный файл, и пакет ставится как неподписанный.
Ротация: добавьте новый ключ рядом со старым, выпустите приложение, начните
подписывать новым и только потом удалите старый.

`OCTO-SIGNATURE.json` подписывает строку:

```
octo-plugin-files-v2
<keyId>
<id>
<version>
<файл>:<sha256>   (по строке на файл, по алфавиту, без самого OCTO-SIGNATURE.json)
```

`keyId` — первые 16 hex SHA-256 от DER публичного ключа. Подпись в
`registry.json` — строка `octo-plugin-v1`, `<id>`, `<version>`, `<sha256>`.

### `registry.json`

`plugins/registry.json` — индекс **«Библиотеки плагинов»**, который менеджер
загружает с GitHub (в отдельной сетевой сессии без cookies TikTok). Для каждой
версии проверяются `sha256`, `size`, `minAppVersion`, разрешения и
`networkHosts`. Не добавляйте в него приватные данные и не публикуйте в него
плагины без явного одобрения владельца репозитория.

---

## Обновления, ссылки и откат

Плагины могут обновляться и устанавливаться из трёх источников:

1. **Библиотека плагинов** (основной и до 3 дополнительных HTTPS-каталогов).
2. **`manifest.update`** в `plugin.json` — `"github": "owner/repo"` (GitHub Releases,
   с автоматическим поиском `.sha256`/`checksums.txt`) или `"url": "https://.../feed.json"`.
   Также любой пакет можно установить кнопкой **«По ссылке / GitHub»** или перетащив
   файл `.octoplugin`/`.zip` в окно менеджера.
3. **`octo.updates.propose(...)`** — собственный канал обновлений плагина (всегда
   требует явного подтверждения пользователя).

При включённом фоновом автообновлении (настраивается в **Настройках** менеджера)
обновления из каталога и `manifest.update` устанавливаются автоматически, если не
расширяются `permissions`, `networkHosts` и не меняется издатель. Если права
расширяются — обновление ждёт подтверждения пользователем. При любом обновлении
проверяются SHA-256, подпись, манифест и размер.

### Издатель и данные плагина

При первой установке приложение запоминает издателя: отпечаток ключа, которым
подписан пакет, а у неподписанного — `author.name`. При обновлении:

| Установлено → новая версия                          | Что происходит                                           |
| --------------------------------------------------- | -------------------------------------------------------- |
| подписан ключом A → подписан ключом A               | обычное обновление, данные сохраняются                   |
| без подписи → подписан доверенным                   | переход на подпись, данные сохраняются, ключ закреплён   |
| без подписи → без подписи, тот же автор             | данные сохраняются, окно пишет «издатель не подтверждён» |
| ключ A → ключ B, подпись пропала или сменился автор | смена издателя                                           |

При смене издателя сначала появляется отдельное предупреждение «Другой
издатель» (по умолчанию — «Отмена»). Если согласиться, новая версия встаёт как
новый плагин: настройки, `octo.storage` и `octo.secrets` старой версии ей не
передаются. Сравнение имени автора у неподписанных — не защита от подделки, а
только защита от случайной подмены: настоящую привязку даёт подпись. Поэтому
не меняйте `author.name` и ключ подписи между версиями — иначе пользователи
обновятся без своих данных.

### История версий и откат

При обновлении приложение сохраняет до трёх предыдущих версий. В карточке
«Установленные» → «История версий» можно откатить плагин на любую из них.
Настройки, обычное хранилище и секреты при откате сохраняются. Если откатиться
на версию другого издателя, она получает обратно свои данные, а данные текущей
версии остаются в истории. Резервные копии удаляются вместе с плагином.

---

## Менеджер плагинов

- **Установленные:** включение, перезагрузка, удаление, настройки (с кнопкой сброса),
  разрешения (мгновенные переключатели), живые логи (фильтр по уровню, копирование,
  очистка), автообновление и история версий с откатом.
- **Библиотека плагинов:** поиск по каталогу, установка и пакетное обновление.
- **Настройки:** фоновое автообновление и период проверки, до 3 дополнительных
  HTTPS-каталогов и **Режим разработчика** (подключение локальных папок без CLI,
  создание шаблона плагина, сборка `.octoplugin`, DevTools для любого плагина и
  его HTML-окон, а также «Скопировать API для AI» с `llms.txt`).
- **Установка:** файл `.octoplugin`/`.zip` (кнопка или Drag & Drop) и **«По ссылке / GitHub»**.

Кнопка **«Перезагрузить»** перезапускает хост плагина без перезапуска
приложения. Кнопка **«Обновить»** в блоке логов подтягивает свежие записи
`octo.log`, консоли и ошибок плагина.

---

## Отладка

| Переменная                 | Что делает                                      |
| :------------------------- | :---------------------------------------------- |
| `OCTO_PLUGIN_DEV_DIR`      | папка с распакованными плагинами для разработки |
| `OCTO_PLUGIN_TELEGRAM_URL` | адрес Telegram-канала с плагинами               |
| `OCTO_PLUGIN_DOCS_URL`     | ссылка «Документация»                           |
| `OCTO_PLUGIN_RULES_URL`    | ссылка «Правила публикации»                     |
| `OCTO_DEBUG=1`             | логи main-процесса, включая `octo.log` плагинов |

Ошибки плагина видны в карточке «Установленные»: `lastError` и отчёт проверки.
При включённом **Режиме разработчика** кнопка **DevTools** открывается прямо в
карточке плагина (отдельно для хоста и для каждого открытого HTML-окна).

---

## Ограничения

- В окне хоста и HTML-окнах (`ui:window`) разрешены локальные WebAssembly
  (`'wasm-unsafe-eval'`), Web Workers (`blob:`) и `fetch()` к своим локальным
  ассетам и `octo.files.url(...)`; нативные модули Node и прямая внешняя сеть
  запрещены.
- Нет `fetch` из плагина: сеть — только через `octo.net.fetch` и allowlist.
- Нет прямого доступа к приватным подписанным API TikTok. Плагин работает с тем
  же DOM (и `page:session` / `page:network`), что и пользователь.
- `page.run` выполняется в изолированном мире со своей CSP: глобальные объекты
  сайта и прямая сеть недоступны, но DOM общий.
- Пользователь подтверждает запросы новых прав и установки из недоверенных
  источников.
- Приложение не гарантирует работу сторонних плагинов после обновлений
  TikTok: селекторы и структура страницы могут меняться.

---

## Публикация

Правила публикации — отдельный документ:
[PUBLISHING.md](PUBLISHING.md).

Коротко:

- открытые исходники и лицензия;
- никакой обфускации и скрытых загрузок;
- минимальные разрешения;
- явные `networkHosts`;
- подпись для статуса «проверен»;
- SemVer, changelog, тесты;
- запрещены кража сессии, обход защит TikTok, майнинг, спам и накрутка;
- обновления не расширяют права без подтверждения.

---

## Документация в приложении

Документация собирается из `README.md` и `PUBLISHING.md` и входит в сборку:

```bash
node scripts/build-plugin-docs.js
# результат: src/renderer/plugins-docs/
```

Меню «Плагины», панель функций и менеджер открывают её в отдельном локальном
окне — без сети, внешних сервисов и публикации. Внутренние ссылки работают,
внешние уходят в системный браузер.

При необходимости тот же генератор умеет собрать статический сайт для любого
хостинга:

```bash
node scripts/build-plugin-docs.js --out docs/plugins/site
```

---

## FAQ

**Плагин не появился в панели.**
Проверьте «Установленные»: возможно, он выключен или упал.
Включите и посмотрите `lastError` и вкладку «Логи».

**Почему `fetch` не работает?**
Прямая сеть запрещена. Включите разрешение `network` в карточке плагина (или
добавьте его в `plugin.json`) и используйте `octo.net.fetch`.

**Почему `octo.page.run` отклонён?**
Не включено разрешение `page:script` или код упёрся в защиту изолированного мира
(например, прямой `fetch`, `eval`, `document.cookie`, `localStorage` или
`<iframe>`). Сетевые запросы делайте через `octo.net.fetch`, а работу с DOM и
`innerHTML` — свободно внутри мира.

**Нужно ли подписывать плагин для установки?**
Нет. Любой корректный пакет `.octoplugin` ставится после короткого подтверждения,
а все разрешения можно свободно включать и отключать в карточке плагина.

**Где хранятся плагины?**
В профиле приложения: `plugins/<id>/`, состояние — `plugins-state.json`.
Точный путь показан в настройках менеджера.

**Как удалить всё?**
Удалите плагин в менеджере или папку `plugins` в профиле приложения.
