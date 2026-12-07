'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { createOctoMock } = require('../plugins/sdk/octo-mock.js');
const { validateManifest } = require('../src/main/plugins/manifest');
const { LIMITS } = require('../src/main/plugins/constants');

/**
 * SDK плагинов без Electron: мок моста и генератор стартового плагина.
 * Манифест сгенерированного шаблона проходит настоящую валидацию.
 */

test('мок octo: команды, настройки, хранилище и хуки', async () => {
  const mock = createOctoMock({
    id: 'app.test.mock',
    settings: { greeting: 'Привет' },
  });
  const { octo, state, emit } = mock;

  expect(octo.apiVersion).toBe(1);
  expect(octo.plugin.id).toBe('app.test.mock');
  expect(octo.settings.get().greeting).toBe('Привет');

  expect(await octo.storage.get('missing')).toBeNull();
  await octo.storage.set('key', { value: 1 });
  expect(await octo.storage.get('key')).toEqual({ value: 1 });
  await octo.storage.remove('key');
  expect(await octo.storage.get('key')).toBeNull();

  await octo.commands.add({ id: 'hello', title: 'Hello', run: () => {} });
  expect(state.commands.has('hello')).toBe(true);
  await octo.commands.remove('hello');
  expect(state.commands.has('hello')).toBe(false);

  await octo.ui.panelRow({ id: 'row', label: 'Строка', run: () => {} });
  expect(state.panelRows.has('row')).toBe(true);
  await expect(octo.ui.panelRow({ id: 'bad', label: 'Без run' })).rejects.toThrow();

  await octo.shortcuts.add({ id: 'key', accelerator: 'Ctrl+Shift+9', run: () => {} });
  expect(state.shortcuts.has('key')).toBe(true);

  await octo.secrets.set('token', 'abc');
  expect(await octo.secrets.get('token')).toBe('abc');
  expect(await octo.secrets.get('missing')).toBeNull();

  await octo.page.injectCSS('body { color: red; }');
  expect(state.css).toHaveLength(1);
  expect(await octo.page.run('return 42;')).toBeNull();

  await expect(octo.net.fetch('https://example.com')).rejects.toThrow();

  const customNet = createOctoMock({
    theme: { amoled: true },
    fetch: (url, opts) => ({ ok: true, url, method: opts?.method || 'GET' }),
    navigate: (url) => `nav:${url}`,
    openExternal: (url) => `ext:${url}`,
  });
  expect(await customNet.octo.net.fetch('https://api.example.com/v1', { method: 'POST' })).toEqual({
    ok: true,
    url: 'https://api.example.com/v1',
    method: 'POST',
  });
  expect(await customNet.octo.navigate('https://www.tiktok.com/@octo')).toBe(
    'nav:https://www.tiktok.com/@octo',
  );
  expect(await customNet.octo.openExternal('https://example.com')).toBe('ext:https://example.com');
  expect((await customNet.octo.theme.get()).amoled).toBe(true);
  await customNet.emit('theme', { palette: 'sunset', amoled: false });
  expect(await customNet.octo.theme.get()).toMatchObject({ palette: 'sunset', amoled: false });
  await customNet.emit('settings', { greeting: 'Новое' });
  expect(customNet.octo.settings.get().greeting).toBe('Новое');

  await octo.notify('Привет');
  expect(state.notifications).toEqual(['Привет']);

  // Новые API: плеер, лента, загрузки, плашка, язык и буфер.
  await octo.playback.seek(8);
  expect((await octo.playback.status()).time).toBe(8);
  await octo.playback.setVolume(0.3);
  expect((await octo.playback.status()).volume).toBe(0.3);
  await octo.feed.next();
  expect(state.playback.feed).toBe(1);
  await octo.downloads.add('https://www.tiktok.com/@octo/video/1');
  expect(state.downloads).toHaveLength(1);
  const overlay = await octo.ui.overlay.show({ text: 'Тест' });
  expect(state.overlays.get(overlay.id)).toBe('Тест');
  await octo.ui.overlay.hide(overlay.id);
  expect(state.overlays.size).toBe(0);
  expect((await octo.i18n.get()).locale).toBe('ru');
  await octo.clipboard.write('скопировано');
  expect(state.clipboard()).toBe('скопировано');

  // Расширенные методы: author-объект, storage keys/usage, theme, named CSS, watch, dialogs.
  expect(octo.plugin.author).toEqual({ name: 'test', url: '' });
  await octo.storage.set('alpha', 1);
  expect(await octo.storage.keys()).toEqual(['alpha']);
  expect((await octo.storage.usage()).limit).toBe(32 * 1024 * 1024);

  // octo.app.channel и octo.files / octo.files.jsonl
  expect(octo.app.channel).toBe('stable');
  expect((await octo.app.getState()).updateChannel).toBe('stable');
  await octo.files.writeJson('notes/meta.json', { ok: true }, { gzip: true });
  expect(await octo.files.readJson('notes/meta.json', { gzip: 'auto' })).toEqual({ ok: true });
  await octo.files.jsonl.append('plays.jsonl', [
    { ts: 1, track: 'A' },
    { ts: 2, track: 'B' },
  ]);
  const q = await octo.files.jsonl.query('plays.jsonl', { reverse: true, limit: 1 });
  expect(q.items[0]).toEqual({ ts: 2, track: 'B' });
  expect(await octo.files.jsonl.count('plays.jsonl')).toBe(2);
  expect((await octo.files.usage()).files).toBe(2);

  // Новые API Plugins 2.0: пакетные загрузки, папка, проверки, обновления, права и RPC.
  const picked = await octo.downloads.pickDirectory({ title: 'Downloads' });
  expect(picked?.token).toBe('mock-dir');
  expect((await octo.downloads.exists('missing.mp4')).exists).toBe(false);
  const batch = await octo.downloads.downloadBatch([
    { url: 'https://www.tiktok.com/@octo/video/1', filename: 'one.mp4' },
    { url: 'https://www.tiktok.com/@octo/video/2', filename: 'two.mp4' },
  ]);
  expect(batch.total).toBe(2);
  expect(batch.completed).toBe(2);
  expect((await octo.downloads.exists('one.mp4')).exists).toBe(true);
  await octo.downloads.clearFinished();

  octo.page.handle('echo', (v) => ({ got: v }));
  expect(await octo.page.invoke('echo', 'hi')).toEqual({ got: 'hi' });
  expect(await octo.page.runFile('content.js')).toBeNull();
  octo.ui.window.handle('ping', () => 'pong');
  expect(await octo.ui.window.invoke('ping')).toBe('pong');

  expect((await octo.updates.getInfo()).version).toBe('1.0.0');
  expect((await octo.updates.check()).ok).toBe(true);
  expect(await octo.permissions.request('downloads')).toBe(true);
  expect(octo.permissions.has('downloads')).toBe(true);
  expect(octo.permissions.list()).toContain('downloads');

  await octo.files.writeText('hello.txt', 'Привет, Octo!');
  expect(await octo.files.readText('hello.txt')).toBe('Привет, Octo!');
  expect(octo.files.url('hello.txt')).toBe('octo-plugin://app.test.mock/__data/hello.txt');
  await octo.files.jsonl.append('plays.jsonl', { ts: 1, track: 'A' });
  const comp = await octo.files.jsonl.compact('plays.jsonl', { dedupeBy: 'track' });
  expect(comp.afterLines).toBe(2);
  await octo.files.clear();
  expect((await octo.files.usage()).files).toBe(0);

  let appStateEvents = 0;
  const offAppState = octo.app.onStateChange((s) => {
    if (s && s.activeTabId === 'feed') appStateEvents += 1;
  });
  await emit('appState', { ...(await octo.app.getState()) });
  expect(appStateEvents).toBe(1);
  offAppState();

  const openedTab = await octo.tabs.open('https://www.tiktok.com/@octo', { title: 'Octo' });
  expect((await octo.tabs.getActive()).id).toBe(openedTab.id);
  expect((await octo.tabs.list()).items).toHaveLength(1);
  await octo.tabs.activate('feed');
  expect((await octo.tabs.getActive()).isFeed).toBe(true);
  expect(await octo.tabs.close(openedTab.id)).toBe(true);

  await octo.alarms.create('tick', { delayMs: 1000, periodMs: 10_000 });
  expect((await octo.alarms.list()).map((a) => a.id)).toEqual(['tick']);
  expect(await octo.alarms.clear('tick')).toBe(true);
  await octo.alarms.clearAll();

  expect(await octo.playback.setNormalize(true)).toEqual({ normalize: true });
  expect(await octo.playback.setMono(true)).toEqual({ mono: true });
  const addedLib = await octo.library.add({
    url: 'https://www.tiktok.com/@a/video/1',
    tags: ['vfx'],
  });
  expect(await octo.library.setTags(addedLib.id, ['vfx', 'demo'])).toEqual(['vfx', 'demo']);
  expect(await octo.library.openOffline(addedLib.id)).toBe(false);
  expect(await octo.stats.get()).toHaveProperty('today');

  await octo.ui.window.open({ id: 'w1', file: 'panel.html', title: 'Old', transparent: true });
  const updWin = await octo.ui.window.update('w1', { title: 'New', alwaysOnTop: true });
  expect(updWin.title).toBe('New');
  expect(updWin.alwaysOnTop).toBe(true);
  await octo.ui.window.close('w1');

  const aiStat = await octo.ai.status();
  expect(aiStat).toHaveProperty('available');
  const aiRes = await octo.ai.complete({ prompt: 'hi' });
  expect(aiRes.ok).toBe(true);
  const unregTool = await octo.ai.registerTool({ name: 't1', description: 'desc', run: () => 1 });
  expect(state.aiTools.has('t1')).toBe(true);
  await unregTool();
  expect(state.aiTools.has('t1')).toBe(false);

  const netSt = octo.net.stream('https://example.com/sse');
  expect(typeof netSt.abort).toBe('function');
  await expect(netSt.done).rejects.toThrow('Сеть отключена в моке');

  const theme = await octo.theme.get();
  expect(theme.palette).toBe('octo-lavender');
  expect(theme.amoled).toBe(false);

  await octo.page.setCSS('badge', 'body { opacity: 1; }');
  expect(state.namedCss.get('badge')).toBe('body { opacity: 1; }');
  await octo.page.removeCSS('badge');
  expect(state.namedCss.has('badge')).toBe(false);

  const media = await octo.page.getMediaInfo();
  expect(media.author).toBe('@octo');

  const stopWatch = await octo.page.watch('w1', 'video', () => {});
  expect(state.watchers.has('w1')).toBe(true);
  await stopWatch();
  expect(state.watchers.has('w1')).toBe(false);

  await octo.ui.updatePanelRow('row', { badge: 'NEW' });
  expect(state.panelRows.get('row').badge).toBe('NEW');
  expect(await octo.ui.confirm({ message: 'Ок?' })).toBe(true);
  expect(await octo.ui.prompt({ defaultValue: 'abc' })).toBe('abc');
  expect(await octo.ui.pick({ items: [{ value: 'v1', label: 'Один' }] })).toBe('v1');

  // Новые API экосистемы плагинов: sidebar, popover, statusWidget, net.ws, omnibox, setMarkers, deepLink, services, bus, ai.stream.
  const sb = await octo.ui.sidebar.open({
    file: 'side.html',
    title: 'Side',
    width: 340,
    side: 'left',
  });
  expect(sb.open).toBe(true);
  expect((await octo.ui.sidebar.update({ title: 'Side2' })).title).toBe('Side2');
  expect(await octo.ui.sidebar.isOpen()).toBe(true);
  expect(await octo.ui.sidebar.close()).toBe(true);

  const pop = await octo.ui.popover.open({
    file: 'pop.html',
    width: 300,
    height: 240,
    anchor: 'center',
  });
  expect(pop.open).toBe(true);
  expect(await octo.ui.popover.isOpen()).toBe(true);
  expect(await octo.ui.popover.close()).toBe(true);

  await octo.ui.statusWidget.set({ id: 'sync', text: '1/2', tone: 'accent', progress: 0.5 });
  await octo.ui.statusWidget.update('sync', { text: '2/2', tone: 'success', progress: 1 });
  expect(state.statusWidgets.get('sync').text).toBe('2/2');
  await octo.ui.statusWidget.remove('sync');
  expect(state.statusWidgets.has('sync')).toBe(false);

  const unregOmni = await octo.omnibox.registerProvider({
    id: 'marks',
    prefix: 'mk',
    onQuery: () => [],
  });
  expect(state.omniboxProviders.has('marks')).toBe(true);
  await unregOmni();
  expect(state.omniboxProviders.has('marks')).toBe(false);

  await octo.playback.setMarkers([{ id: 'm1', time: 5, endTime: 10, label: 'Drop' }]);
  expect(state.seekMarkers()).toHaveLength(1);
  await octo.playback.clearMarkers();
  expect(state.seekMarkers()).toHaveLength(0);

  expect(octo.app.deepLinkUrl('oauth/cb', { ok: true })).toBe(
    'tiktok-octo://plugin/app.test.mock/oauth/cb?ok=true',
  );
  let deepEv = null;
  const offDeep = octo.onDeepLink((ev) => {
    deepEv = ev;
  });
  await emit('deepLink', { url: 'tiktok-octo://plugin/app.test.mock/hi', path: '/hi', query: {} });
  expect(deepEv.path).toBe('/hi');
  offDeep();

  const unregSvc = await octo.services.provide('math:double', (n) => Number(n) * 2);
  expect(await octo.services.has('math:double')).toBe(true);
  expect((await octo.services.list()).map((s) => s.name)).toContain('math:double');
  expect(await octo.services.call('math:double', 7)).toBe(14);
  await unregSvc();

  const busGot = [];
  const offBus = octo.bus.on('ping', (data, meta) => busGot.push({ data, meta }));
  await octo.bus.emit('ping', { v: 1 });
  expect(busGot).toEqual([{ data: { v: 1 }, meta: { topic: 'ping', from: 'app.test.mock' } }]);
  offBus();

  const wsHandle = octo.net.ws.connect('wss://example.com/ws');
  await expect(wsHandle.ready).rejects.toThrow('WebSocket отключён в моке');

  const deltas = [];
  const aiStreamRes = await octo.ai.stream({ prompt: 'hi' }, (d) => deltas.push(d)).done;
  expect(aiStreamRes.ok).toBe(true);
  expect(deltas.length).toBeGreaterThan(0);

  // Локализация плагина (i18n.t/onChange), net.listenLocal, octo.chat и octo.streaks.
  const i18nEvents = [];
  const offI18n = octo.i18n.onChange((b) => i18nEvents.push(b.locale));
  expect(octo.i18n.locale()).toBe('ru');
  expect(octo.i18n.t('missing', { n: 2 }, 'Элементов: {n}')).toBe('Элементов: 2');
  await emit('i18nChange', { locale: 'en', dir: 'ltr', messages: { hi: 'Hello, {name}!' } });
  expect(octo.i18n.t('hi', { name: 'Octo' })).toBe('Hello, Octo!');
  expect(i18nEvents).toEqual(['en']);
  offI18n();

  const localSrv = await octo.net.listenLocal(() => 'ok', { port: 49999 });
  expect(localSrv.url).toBe('http://127.0.0.1:49999');
  expect(state.localServers.size).toBe(1);
  await localSrv.close();
  expect(state.localServers.size).toBe(0);

  expect((await octo.chat.getStatus()).open).toBe(false);
  await octo.chat.open();
  expect((await octo.chat.getStatus()).open).toBe(true);
  const unregSlash = await octo.chat.slash.register({
    id: 'hi',
    command: 'hi',
    run: () => 'Привет!',
  });
  expect(state.chatSlashCommands.has('hi')).toBe(true);
  await unregSlash();
  expect(state.chatSlashCommands.has('hi')).toBe(false);

  const streakSnap = await octo.streaks.get();
  expect(streakSnap.count).toBe(0);
  const streakUpdates = [];
  const offStreaks = octo.streaks.onChange((s) => streakUpdates.push(s.count));
  await emit('streaksChange', { count: 3, atRiskCount: 1, items: [] });
  expect(streakUpdates).toEqual([3]);
  expect((await octo.streaks.get()).count).toBe(3);
  offStreaks();

  let activated = 0;
  octo.onActivate(() => {
    activated += 1;
  });
  await emit('activate');
  expect(activated).toBe(1);
});

test('plugin:new создаёт плагин с валидным манифестом', () => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-sdk-'));

  try {
    const target = path.join(workspace, 'my-plugin');
    execFileSync(
      process.execPath,
      [
        path.join(__dirname, '..', 'scripts', 'create-plugin.js'),
        target,
        '--id',
        'app.example.my-plugin',
        '--name',
        'My plugin',
      ],
      { cwd: path.join(__dirname, '..'), stdio: 'pipe' },
    );

    const files = fs.readdirSync(target).sort();
    expect(files).toEqual(['README.md', 'index.js', 'plugin.json']);

    const manifest = JSON.parse(fs.readFileSync(path.join(target, 'plugin.json'), 'utf8'));
    expect(manifest.id).toBe('app.example.my-plugin');
    expect(manifest.name).toBe('My plugin');
    expect(manifest.main).toBe('index.js');
    expect(manifest.settings).toHaveLength(1);
    expect(manifest.permissions).toEqual([]);
    expect(validateManifest(manifest).ok).toBe(true);

    const source = fs.readFileSync(path.join(target, 'index.js'), 'utf8');
    expect(source).toContain('octo.commands.add');
    expect(source).toContain('octo.ui.panelRow');
    expect(source).toContain('octo.storage.set');

    // Повторная генерация в занятую папку запрещена.
    let failed = false;
    try {
      execFileSync(
        process.execPath,
        [path.join(__dirname, '..', 'scripts', 'create-plugin.js'), target],
        { cwd: path.join(__dirname, '..'), stdio: 'pipe' },
      );
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
});

test('типы SDK описывают реальные лимиты и API', () => {
  const types = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'sdk', 'octo.d.ts'), 'utf8');
  for (const api of [
    'settings',
    'storage',
    'commands',
    'panelRow',
    'updatePanelRow',
    'confirm',
    'prompt',
    'pick',
    'contextMenu',
    'shortcuts',
    'secrets',
    'injectCSS',
    'setCSS',
    'removeCSS',
    'getMediaInfo',
    'watch',
    'theme',
    'onThemeChange',
    'onSettingAction',
    'onChange',
    'run<',
    'net',
    'navigate',
    'openExternal',
    'notify',
    'playback',
    'feed',
    'downloads',
    'overlay',
    'atmosphere',
    'clipboard',
    'updates',
    'permissions',
    'runFile',
    'downloadBatch',
    'pickDirectory',
    'sidebar:',
    'popover:',
    'statusWidget:',
    'OctoWebSocketClient',
    'omnibox:',
    'registerProvider(',
    'setMarkers',
    'clearMarkers',
    'onDeepLink',
    'deepLinkUrl',
    'services:',
    'provide(',
    'bus:',
    'stream(',
    'listenLocal(',
    'OctoLocalHttpServer',
    'chat:',
    'streaks:',
    'OctoStreaksSnapshot',
  ]) {
    expect(types).toContain(api);
  }
  expect(types).toContain('32 МБ');
  expect(LIMITS.storageBytes).toBe(32 * 1024 * 1024);
  expect(LIMITS.maxCommands).toBe(128);
  expect(LIMITS.maxPanelRows).toBe(128);

  const interfaceNames = [...types.matchAll(/export interface ([A-Za-z0-9_]+)/g)].map((m) => m[1]);
  expect(new Set(interfaceNames).size).toBe(interfaceNames.length);

  const llms = fs.readFileSync(path.join(__dirname, '..', 'docs', 'plugins', 'llms.txt'), 'utf8');
  expect(llms).toContain('octo.onThemeChange');
  expect(llms).toContain('targets?:');
  expect(llms).toContain('octo.tabs');
  expect(llms).toContain('octo.alarms');
  expect(llms).toContain('octo.ai');
  expect(llms).toContain('octo.net.stream');
  expect(llms).toContain('octo.net.ws.connect');
  expect(llms).toContain('octo.net.listenLocal');
  expect(llms).toContain('octo.files.url');
  expect(llms).toContain('octo.omnibox');
  expect(llms).toContain('octo.services');
  expect(llms).toContain('octo.bus');
  expect(llms).toContain('octo.chat');
  expect(llms).toContain('octo.streaks');
  expect(llms).toContain('octo.onDeepLink');
  expect(llms).toContain('setMarkers');
  expect(llms).toContain('statusWidget');
  expect(llms).toContain('octoPanel.surface');
  expect(llms).toContain('octoPanel.i18n');
  expect(llms).not.toMatch(/octo\.onTheme\(/);
});
