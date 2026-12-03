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

- Хранилище `octo.storage` — до **8 МБ** JSON на плагин (`getAll`, `setMany`, `usage`).
- Настройки и ассеты — `octo.settings.set()`, `octo.assets.read()` / `list()` / `url()`.
- Загрузки — `octo.downloads.download()` (поток до **1 ГБ** с проверкой HTTP, MIME и magic bytes), `save()` до **128 МБ**, `list()`, `get()`, `wait()`, `pause()`, `resume()`, `cancel()`, `extractAudio()`, `onChange()`.
- Сеть и сессия — `octo.net.fetch` (`bytes`/`base64`/`json`, `HEAD`/`OPTIONS`, ответ до **32 МБ**, тело до **10 МБ**), `octo.page.getResources()` / `onResource()` (`page:network`), `octo.session.fetch()` (`page:session`).
- Страница — `octo.page.run(code, args)` (таймаут 10 секунд, аргументы/результат до 256 КБ), `waitFor()`, `watch()`, `getMediaInfo()`, `onVideoChange()`, двусторонний мост `octoBridge`.
- Интеграции и свой UI — `library`, `notes`, `history`, `capture.frame()`, `playback.*` (до 200%, EQ, fit, picture, A–B, PiP), `clipboard.writeImage`/`readText`, `app.getState()`, до **4** окон `octo.ui.window` (`octoPanel`) и до **4** кнопок `octo.ui.toolbar`.
- Команды — до 64, строки панели — до 64.
- Пакет — до 8 МБ (распакованный — до 24 МБ), точка входа — до 2 МБ, файл — до 6 МБ.

Точные значения карточка плагина показывает в разделе «О плагине»: сколько
занято хранилище, сколько команд и строк панели зарегистрировано.

## Типы

Подключите `octo.d.ts` в свой проект (или скопируйте рядом с `index.js`):

```ts
/// <reference path="./octo.d.ts" />
```

Типы описывают только мост: самого `require`, `process` и Node в плагине нет.
