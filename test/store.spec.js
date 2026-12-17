'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

/**
 * Модульный тест хранилища состояния: кэширование в памяти, изоляция копий
 * и сброс кэша при внешнем изменении octo-state.json на диске.
 */

function loadStoreWithUserData(dir) {
  const electronId = require.resolve('electron');
  const storeId = require.resolve('../src/main/store');
  const loggerId = require.resolve('../src/main/logger');
  const prevElectron = require.cache[electronId];
  const prevStore = require.cache[storeId];
  const prevLogger = require.cache[loggerId];

  require.cache[electronId] = {
    id: electronId,
    filename: electronId,
    loaded: true,
    exports: {
      app: {
        getPath: (name) => (name === 'userData' ? dir : dir),
      },
    },
  };
  delete require.cache[loggerId];
  delete require.cache[storeId];

  const store = require('../src/main/store');

  return {
    store,
    restore() {
      delete require.cache[storeId];
      delete require.cache[loggerId];
      if (prevElectron) require.cache[electronId] = prevElectron;
      else delete require.cache[electronId];
      if (prevLogger) require.cache[loggerId] = prevLogger;
      if (prevStore) require.cache[storeId] = prevStore;
    },
  };
}

test('store: кэш в памяти изолирует копии и сбрасывается при внешнем изменении', () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-store-'));
  const loaded = loadStoreWithUserData(userData);
  const { store } = loaded;

  try {
    expect(store.readState()).toEqual({});

    store.writeState({ language: 'en', nested: { flag: true, list: [1, 2] } });
    const first = store.readState();
    expect(first).toEqual({ language: 'en', nested: { flag: true, list: [1, 2] } });

    // Изменение полученного объекта не должно портить кэш внутри store.
    first.nested.flag = false;
    first.nested.list.push(3);
    expect(store.readState()).toEqual({ language: 'en', nested: { flag: true, list: [1, 2] } });

    // Внешняя запись в файл сбрасывает кэш при следующем readState().
    const file = store.statePath();
    fs.writeFileSync(file, JSON.stringify({ language: 'de', nested: { flag: false, list: [9] } }));
    expect(store.readState()).toEqual({ language: 'de', nested: { flag: false, list: [9] } });

    // readStateField: примитивы, значение по умолчанию и изоляция вложенных объектов.
    expect(store.readStateField('language')).toBe('de');
    expect(store.readStateField('missing', 'fallback')).toBe('fallback');
    const nestedCopy = store.readStateField('nested');
    nestedCopy.flag = true;
    nestedCopy.list.push(42);
    expect(store.readStateField('nested')).toEqual({ flag: false, list: [9] });

    // Внешняя запись сбрасывает кэш и для readStateField().
    fs.writeFileSync(file, JSON.stringify({ language: 'fr', nested: { flag: true, list: [7] } }));
    expect(store.readStateField('language')).toBe('fr');

    // replaceState обновляет и диск, и кэш.
    store.replaceState({ restored: true });
    expect(store.readState()).toEqual({ restored: true });
    expect(store.readStateField('restored')).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ restored: true });
  } finally {
    loaded.restore();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
