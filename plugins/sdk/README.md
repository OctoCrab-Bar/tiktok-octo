# SDK плагинов TikTok Octo

Локальный набор для разработки без Electron: типы моста `window.octo`, мок для
unit-тестов и шаблон проекта.

## Что внутри

| Файл           | Зачем                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------- |
| `octo.d.ts`    | Типы `window.octo` и `octoPanel`: настройки, хранилище, загрузки, сеть, сессия, окна, интеграции. |
| `octo-mock.js` | Мок `octo` в памяти: его можно подключить в Node-тест плагина.                                    |
| `template/`    | Стартовый плагин: команда, строка панели, настройка и хранилище.                                  |

## Новый плагин

```bash
npm run plugin:new -- my-plugin
# или с явным идентификатором:
npm run plugin:new -- my-plugin --id app.example.my-plugin --name "My plugin"
```

Скрипт копирует шаблон, подставляет `id` и имя и ничего не устанавливает.

## Тесты без Electron

```js
const { createOctoMock } = require('./octo-mock.js');

const { octo, state, emit } = createOctoMock({
  settings: { greeting: 'Привет' },
});

globalThis.octo = octo;
require('./index.js');
await emit('activate');

await octo.notify('проверка');
expect(state.notifications).toContain('проверка');
expect(state.commands.has('hello')).toBe(true);
```

Мок повторяет форму настоящего API, но всё хранит в памяти: `net.fetch` по
умолчанию бросает ошибку, `page.run` возвращает `null`, `navigate` и
`openExternal` отключены. Это даёт быстрые тесты логики плагина без окна и
сети.

## Лимиты и возможности

- Хранилище `octo.storage` — до **32 МБ** JSON на плагин (`getAll`, `setMany`, `usage`).
- Настройки и ассеты — `boolean`, `string`, `textarea`, `number`, `range`, `select`, `color`, `tags`, `secret`, `action`, `section`, условный показ `showIf`, `octo.settings.set()`, `octo.assets.read()` / `list()` / `url()`.
- Загрузки — `octo.downloads.download()` (поток до **2 ГБ**, до **6** параллельных слотов и 300/мин), `downloadBatch()`, `pickDirectory()`, `exists()`, `clearFinished()`, `subdir`, `silent: true`, `conflictAction: 'uniquify' | 'skip' | 'overwrite'`, `save()` до **256 МБ**, управление очередью и `extractAudio()`.
- Сеть и сессия — `octo.net.fetch` (`bytes`/`base64`/`json`, `HEAD`/`OPTIONS`, ответ до **64 МБ**, тело до **32 МБ**), `octo.page.getResources()` / `onResource()` (`page:network`), `octo.session.fetch()` (`page:session`).
- Страница и чат — `manifest.contentScripts` (автоинъекция), `octo.page.run()` и `octo.page.runFile()` (`target: 'page' | 'chat'`, код до **2 МБ**, данные до **8 МБ**), `waitFor()`, `watch()`, `getMediaInfo()`, `onVideoChange()`, двусторонний мост `octoBridge` (`emit`/`on`/`handle`/`invoke`/`onCleanup`).
- Обновления и права — `manifest.update` (`github` или `url`), `octo.updates` (`getInfo`, `check`, `propose`), `octo.permissions` (`list`, `has`, `request`, `onChange`).
- Интеграции и свой UI — `library`, `notes`, `history`, `capture.frame()`, `playback.*` (до 200%, EQ, fit, picture, A–B, PiP), `clipboard.writeImage`/`readText`, `app.getState()`, до **8** окон `octo.ui.window` (`octoPanel.settings/storage/notify/i18n/handle/invoke` + `__octo_ui.css`) и до **8** кнопок `octo.ui.toolbar`.
- Команды — до **128**, строки панели — до **128**, настройки — до **64**.
- Пакет — до **25 МБ** zip (**64 МБ** и 500 файлов распакованный), точка входа — до **6 МБ**, файл — до **16 МБ**.

Точные значения карточка плагина показывает в разделе «О плагине»: сколько
занято хранилище, сколько команд и строк панели зарегистрировано.

## Типы

Подключите `octo.d.ts` в свой проект (или скопируйте рядом с `index.js`):

```ts
/// <reference path="./octo.d.ts" />
```

Типы описывают только мост: самого `require`, `process` и Node в плагине нет.
