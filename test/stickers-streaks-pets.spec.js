'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test, expect } = require('@playwright/test');

const { createChatBridgeCore } = require('../src/main/chat-bridge-core');
const { indexChatModels } = require('../src/main/chat-models');
const { reelVeilToggleScript, siteCss, syncScript } = require('../src/main/md3-site');
const { smoothScrollScript, smoothScrollToggleScript } = require('../src/main/smooth-scroll');
const { createStreakPetCodec } = require('../src/main/streak-pet-core');
const { createStreakCodec } = require('../src/main/streak-core');

const REPO_ROOT = path.resolve(__dirname, '..');

test('стикеры и видео в чате: 1805, 10002, 5, 1802, private_image и канонические URL', () => {
  const { normalizeMessage } = createChatBridgeCore();
  const STICKER_URL = 'https://p16-tiktok-dm-sticker-sign-sg.ibyteimg.com/sticker-480.webp';
  const base = (extra) => ({
    id: 'msg-1',
    conversationId: 'conv-1',
    senderUid: 'peer-1',
    createdAt: 1700000000000,
    ...extra,
  });

  const s1805 = normalizeMessage(
    base({
      type: 1805,
      content: '{"hack":true}',
      contentPb: {
        sticker_card: { sticker: { url_list: [STICKER_URL], width: 480, height: 480 } },
      },
    }),
  );
  expect(s1805.kind).toBe('sticker');
  expect(s1805.mediaUrl).toBe(STICKER_URL);

  const s10002 = normalizeMessage(
    base({
      type: 10002,
      content: '{"hack":true}',
      contentPb: { url: { url_list: [STICKER_URL] } },
    }),
  );
  expect(s10002.kind).toBe('sticker');
  expect(s10002.mediaUrl).toBe(STICKER_URL);

  const s5 = normalizeMessage(
    base({ type: 5, content: JSON.stringify({ url: { url_list: [STICKER_URL] } }) }),
  );
  expect(s5.kind).toBe('sticker');

  const empty1805 = normalizeMessage(
    base({ type: 1805, content: '{"hack":true}', contentPb: { sticker_card: {} } }),
  );
  expect(empty1805.kind).not.toBe('sticker');
  expect(empty1805.mediaUrl).toBe('');

  const privImg = normalizeMessage(
    base({
      type: 1802,
      contentPb: {
        attachment: {
          private_image: {
            assets: [{ url_list: [STICKER_URL], size: { width: 320, height: 200 } }],
          },
        },
      },
    }),
  );
  expect(privImg.kind).toBe('image');
  expect(privImg.mediaUrl).toBe(STICKER_URL);
  expect(privImg.mediaWidth).toBe(320);

  const vid = normalizeMessage(
    base({
      type: 8,
      video: { awemeId: '7460000000000000001', unique_id: 'creator.name' },
    }),
  );
  expect(vid.kind).toBe('video');
  expect(vid.video.url).toBe('https://www.tiktok.com/@creator.name/video/7460000000000000001');

  const noUserVid = normalizeMessage(
    base({
      type: 8,
      video: {
        awemeId: '7460000000000000002',
        url: 'https://www.tiktok.com/video/7460000000000000002',
      },
    }),
  );
  expect(noUserVid.video.url).toBe('https://www.tiktok.com/@_/video/7460000000000000002');
});

test('Серийчик и огоньки: protobuf-кодек, модели, уровни, наряд и индексация', () => {
  const codec = createStreakPetCodec();
  expect(typeof createStreakCodec).toBe('function');

  expect(codec.validatePetName('').ok).toBe(false);
  expect(codec.validatePetName('Питомец 1').ok).toBe(true);

  const outfit = codec.outfitFromApiValue({
    fe_common_data: JSON.stringify({
      outfit_info: {
        outfit_config: { unlocked: true },
        current_outfit: {
          equipped_accessories: [{ id: 101 }, { id: 102 }],
        },
        outfit_accessory_tabs: [{ id: 1 }],
      },
    }),
  });
  expect(outfit).toMatchObject({ unlocked: true, equipped: [101, 102], tabs: 1 });

  const body = JSON.parse(
    codec.buildUpdateOutfitBody(
      [
        {
          id: 101,
          slot: 1,
          transform: { position: ['1', '2'], rotation: '5', scale: '1.1' },
        },
      ],
      3,
    ),
  );
  expect(body).toMatchObject({
    update_pet_outfit_request: {
      appearance_level: 3,
      equipped_accessories: [{ id: 101, slot: 1, order: 0 }],
    },
  });

  const indexed = indexChatModels([
    { id: 'short-1', peerUid: '111', title: 'Alpha' },
    { id: 'short-1', conversationId: '0:1:111:222' },
  ]);
  expect(indexed.list).toHaveLength(1);
  expect(indexed.list[0].conversationId).toBe('0:1:111:222');
  expect(indexed.list[0].id).toBe('short-1');

  const petA = {
    conversationId: '0:1:111:222',
    status: 2,
    experiencePoints: 25,
    level: 2,
    name: 'Молния',
    serverDataVersion: '10',
  };
  const merged = codec.mergePetRecord(petA, {
    conversationId: '0:1:111:222',
    status: 2,
    experiencePoints: 5,
    serverDataVersion: '4',
  });
  expect(merged.serverDataVersion).toBe('10');
  expect(merged.experiencePoints).toBe(25);
});

test('аудит переноса: ассеты Серийчика, 0600 запись, пауза rAF и без ADB-костылей', () => {
  const stickersDir = path.join(REPO_ROOT, 'src/main/stickers');
  const stickersSrc = ['storage.js', 'attach.js', 'official.js', 'index.js']
    .map((file) => fs.readFileSync(path.join(stickersDir, file), 'utf8'))
    .join('\n');
  expect(stickersSrc).not.toContain('searchStickersByPhone');
  expect(stickersSrc).not.toContain('execFile');

  const dmSendSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/main/dm-image-send.js'), 'utf8');
  expect(dmSendSrc).not.toContain('createVideoSticker');

  const petsSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/main/streak-pets.js'), 'utf8');
  expect(petsSrc).toContain('0o600');

  const spineSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/renderer/pet-spine.js'), 'utf8');
  expect(spineSrc).toContain('visibilitychange');
  expect(spineSrc).toContain('document.hidden');
  expect(spineSrc).not.toMatch(/^\s*var\s+/m);

  expect(fs.existsSync(path.join(REPO_ROOT, 'src/renderer/vendor/spine-core.min.js'))).toBe(true);
  expect(fs.existsSync(path.join(REPO_ROOT, 'src/renderer/pet-assets/lv1/lv1.json'))).toBe(true);
  expect(fs.existsSync(path.join(REPO_ROOT, 'src/renderer/pet-assets/lv4/lv4.png'))).toBe(true);
  expect(fs.readdirSync(path.join(REPO_ROOT, 'src/renderer/pet-items')).length).toBeGreaterThan(20);
});

test('затемнение переходов ленты: мгновенное выключение, короткий импульс, lowSpec и фильтры свайпа', () => {
  const createTarget = () => {
    const handlers = new Map();
    return {
      addEventListener(type, listener) {
        if (!handlers.has(type)) handlers.set(type, []);
        handlers.get(type).push(listener);
      },
      emit(type, event = {}) {
        for (const listener of handlers.get(type) || []) listener(event);
      },
    };
  };

  const setupVeil = ({
    nowStep = 0,
    videoOverrides = {},
    reducedMotion = false,
    initiallyDisconnected = false,
  } = {}) => {
    const animations = [];
    let nowValue = 1000;
    const veil = {
      style: {},
      isConnected: !initiallyDisconnected,
      getAnimations: () => [],
      animate: (frames, options) => animations.push({ frames, options }),
    };
    const video = {
      tagName: 'VIDEO',
      paused: false,
      readyState: 4,
      getBoundingClientRect: () => ({ top: 0, bottom: 900, height: 900 }),
      ...videoOverrides,
    };
    const win = {
      ...createTarget(),
      innerHeight: 900,
      __octoMd3: {},
      matchMedia: () => ({ matches: reducedMotion }),
    };
    const doc = {
      ...createTarget(),
      documentElement: {
        dataset: {},
        appendChild(node) {
          if (node === veil) veil.isConnected = true;
        },
      },
      visibilityState: 'visible',
      createElement: () => veil,
      querySelectorAll: () => [video],
    };
    const source = syncScript();
    const start = source.indexOf('    // Reel transition veil:');
    const end = source.indexOf('    return 1;', start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    vm.runInNewContext(source.slice(start, end), {
      window: win,
      document: doc,
      performance: {
        now: () => {
          nowValue += nowStep;
          return nowValue;
        },
      },
    });
    return { win, doc, video, veil, animations };
  };

  const replayCheck = setupVeil();
  for (let i = 0; i < 3; i += 1) {
    replayCheck.doc.emit('ended', { target: replayCheck.video });
    replayCheck.doc.emit('play', { target: replayCheck.video });
  }
  replayCheck.doc.emit('keydown', { key: ' ', target: replayCheck.video });
  expect(replayCheck.animations).toHaveLength(0);
  replayCheck.doc.emit('keydown', { key: 'ArrowDown', target: replayCheck.video });
  expect(replayCheck.animations).toHaveLength(1);
  expect(replayCheck.animations[0].frames.map((frame) => frame.offset)).toEqual([
    undefined,
    0.24,
    0.48,
    undefined,
  ]);
  expect(replayCheck.win.__octoSwipeUntil).toBeGreaterThan(0);

  const navCheck = setupVeil();
  navCheck.win.emit('wheel', { deltaY: 100 });
  navCheck.doc.emit('scroll');
  expect(navCheck.animations).toHaveLength(1);
  expect(navCheck.animations[0].options.duration).toBeLessThanOrEqual(350);
  expect(navCheck.animations[0].frames[0].opacity).toBe(0);
  expect(navCheck.animations[0].frames.filter((f) => f.opacity === 1)).toHaveLength(2);

  // Режим для слабых ПК не отключает композиторное затемнение — есть свой переключатель.
  const lowSpecCheck = setupVeil();
  lowSpecCheck.doc.documentElement.dataset.octoLowSpec = '1';
  lowSpecCheck.win.emit('wheel', { deltaY: 100 });
  expect(lowSpecCheck.animations).toHaveLength(1);

  // Системный prefers-reduced-motion: reduce отключает затемнение.
  const reducedCheck = setupVeil({ reducedMotion: true });
  reducedCheck.win.emit('wheel', { deltaY: 100 });
  expect(reducedCheck.animations).toHaveLength(0);

  // Отсоединённый узел #octo-reel-veil автоматически возвращается в DOM.
  const reconnectCheck = setupVeil({ initiallyDisconnected: true });
  reconnectCheck.veil.isConnected = false;
  reconnectCheck.win.emit('wheel', { deltaY: 100 });
  expect(reconnectCheck.veil.isConnected).toBe(true);
  expect(reconnectCheck.animations).toHaveLength(1);

  // Видео на паузе и горизонтальное видео в центрированной карточке также затемняются.
  const pausedHorizCheck = setupVeil({
    videoOverrides: {
      paused: true,
      readyState: 2,
      getBoundingClientRect: () => ({ top: 320, bottom: 580, height: 260 }),
      closest: () => ({ getBoundingClientRect: () => ({ top: 0, bottom: 900, height: 900 }) }),
    },
  });
  pausedHorizCheck.win.emit('wheel', { deltaY: 20 });
  expect(pausedHorizCheck.animations).toHaveLength(0);
  pausedHorizCheck.win.emit('wheel', { deltaY: 20 });
  expect(pausedHorizCheck.animations).toHaveLength(1);

  // Клик по кнопке навигации ленты запускает затемнение, а скролл в комментариях — нет.
  const commentAndBtnCheck = setupVeil({ nowStep: 500 });
  commentAndBtnCheck.win.emit('wheel', {
    deltaY: 120,
    target: { closest: (sel) => (sel.includes('DivComment') ? {} : null) },
  });
  expect(commentAndBtnCheck.animations).toHaveLength(0);
  commentAndBtnCheck.doc.emit('click', {
    target: { closest: (sel) => (sel.includes('arrow-down') ? {} : null) },
  });
  expect(commentAndBtnCheck.animations).toHaveLength(1);

  const cancelled = [];
  const activeVeil = {
    style: { opacity: '0.88' },
    getAnimations: () => [{ cancel: () => cancelled.push(1) }, { cancel: () => cancelled.push(2) }],
  };
  const offCtx = {
    window: { __octoReelVeilEnabled: true },
    document: { getElementById: (id) => (id === 'octo-reel-veil' ? activeVeil : null) },
  };
  vm.runInNewContext(reelVeilToggleScript(false), offCtx);
  expect(offCtx.window.__octoReelVeilEnabled).toBe(false);
  expect(cancelled).toEqual([1, 2]);
  expect(activeVeil.style.opacity).toBe('0');

  const onCtx = {
    window: { __octoReelVeilEnabled: false },
    document: {
      getElementById() {
        throw new Error('enabling must not clear the overlay');
      },
    },
  };
  vm.runInNewContext(reelVeilToggleScript(true), onCtx);
  expect(onCtx.window.__octoReelVeilEnabled).toBe(true);
  expect(syncScript()).not.toContain('__octoFeedSnapHooked');

  const playerSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/main/player.js'), 'utf8');
  expect(playerSrc).toContain(
    "document.addEventListener('wheel', onVolumeInteract, { capture: true, passive: true })",
  );

  // При выключенном затемнении или в период 420 мс cooldown scroll/wheel не вызывают getBoundingClientRect.
  let rectCalls = 0;
  const noReflowCheck = setupVeil({
    nowStep: 10,
    videoOverrides: {
      getBoundingClientRect: () => {
        rectCalls += 1;
        return { top: 0, bottom: 900, height: 900 };
      },
    },
  });
  noReflowCheck.win.__octoReelVeilEnabled = false;
  noReflowCheck.win.emit('wheel', { deltaY: 120 });
  noReflowCheck.doc.emit('scroll');
  expect(rectCalls).toBe(0);
  noReflowCheck.win.__octoReelVeilEnabled = true;
  noReflowCheck.win.emit('wheel', { deltaY: 120 });
  const callsAfterFirst = rectCalls;
  expect(callsAfterFirst).toBeGreaterThan(0);
  noReflowCheck.win.emit('wheel', { deltaY: 120 });
  noReflowCheck.doc.emit('scroll');
  expect(rectCalls).toBe(callsAfterFirst);

  const titlebarSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/renderer/shell/08-bootstrap.js'),
    'utf8',
  );
  const sigFn = titlebarSrc.match(/function panelStateSignature\(\) \{[\s\S]*?\n\}/)?.[0];
  expect(sigFn).toBeTruthy();
  const sigCtx = vm.createContext({ state: { reelVeil: true } });
  vm.runInContext(sigFn, sigCtx);
  const sigOn = vm.runInContext('panelStateSignature()', sigCtx);
  sigCtx.state.reelVeil = false;
  expect(vm.runInContext('panelStateSignature()', sigCtx)).not.toBe(sigOn);
});

test('shell: склейка src/renderer/shell/*.js парсится и проходит ESLint без ошибок', () => {
  const shellDir = path.join(REPO_ROOT, 'src/renderer/shell');
  const files = fs
    .readdirSync(shellDir)
    .filter((file) => file.endsWith('.js'))
    .sort();
  expect(files).toEqual([
    '01-state.js',
    '02-agent.js',
    '03-theme.js',
    '04-palette.js',
    '05-chrome-nav.js',
    '06-popovers.js',
    '07-settings.js',
    '08-bootstrap.js',
  ]);
  const combined = files
    .map((file) => fs.readFileSync(path.join(shellDir, file), 'utf8'))
    .join('\n');
  const acorn = require('acorn');
  acorn.parse(combined, { ecmaVersion: 2023 });

  const { Linter } = require('eslint');
  const linter = new Linter();
  const msgs = linter.verify(combined, [
    {
      languageOptions: {
        ecmaVersion: 2023,
        sourceType: 'script',
        globals: {
          window: 'readonly',
          document: 'readonly',
          ResizeObserver: 'readonly',
          MutationObserver: 'readonly',
          NodeFilter: 'readonly',
          getComputedStyle: 'readonly',
          setTimeout: 'readonly',
          clearTimeout: 'readonly',
          setInterval: 'readonly',
          clearInterval: 'readonly',
        },
      },
      rules: {
        'no-undef': 'error',
        'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
        'prefer-const': ['error', { destructuring: 'all' }],
        curly: ['error', 'multi-line'],
      },
    },
  ]);
  expect(msgs).toEqual([]);
});

test('shell-html: собранный src/renderer/index.html синхронизирован с фрагментами shell-html/', () => {
  const { buildShellHtml, OUTPUT_PATH } = require('../scripts/build-shell-html');
  expect(fs.readFileSync(OUTPUT_PATH, 'utf8')).toBe(buildShellHtml());
});

test('MD3 CSS сохраняет прямые правила для blur-слоёв и карточек, а syncSurfaces не держит probe через yield', async () => {
  const css = siteCss(true).replace(/'/g, '"');
  for (const selector of [
    'DivBlurBackground',
    'DivVideoBlur',
    'PlayerBlur',
    'DivBrowserModeContainer',
    'DivVideoDetailContainer',
    '[class*="DivBrowserModeContainer"] [class*="DivVideoContainer"]:not(:fullscreen)',
    'DivItemContainerV2',
    'DivBasicPlayerWrapper',
    '[id^="column-list-container"]',
    'body::before',
    'transform: translateZ(0)',
    'img[class*="Blur"]',
    '[class*="xgplayer"]:not(:fullscreen)',
    'contain: style !important',
    '[data-octo-md3-blur-hide="1"]',
    '[data-octo-freeze-pos="1"]',
    'canvas[data-octo-swipe-freeze="1"]',
    'z-index: 1 !important',
  ]) {
    expect(css).toContain(selector);
  }
  expect(css).not.toContain('background-attachment: fixed');
  expect(css).not.toMatch(/data-octo-low-spec="1"[\s\S]{0,250}isolation:\s*auto/);
  expect(css).not.toContain('scroll-behavior: auto !important');
  expect(css).not.toContain(':has([class*="DivBrowserModeContainer"');
  const acorn = require('acorn');
  const cosmeticsDir = path.join(REPO_ROOT, 'src/main/cosmetics');
  const cosmeticsSrc = [
    'index.js',
    'rules.js',
    'css/scrollbar.css',
    'css/video-no-select.css',
    'css/low-spec.css',
    'css/native-nav-hide.css',
    'css/comments-panel.css',
    'runtime/promo.js',
    'runtime/native-nav-hide.js',
    'runtime/comments-panel.js',
  ]
    .map((file) => fs.readFileSync(path.join(cosmeticsDir, file), 'utf8'))
    .join('\n');
  for (const rt of ['promo.js', 'native-nav-hide.js', 'comments-panel.js']) {
    expect(() =>
      acorn.parse(fs.readFileSync(path.join(cosmeticsDir, 'runtime', rt), 'utf8'), {
        ecmaVersion: 2023,
      }),
    ).not.toThrow();
  }
  expect(cosmeticsSrc).not.toContain('body :not(svg):not(svg *)');
  expect(cosmeticsSrc).toContain('adoptedStyleSheets');

  class MockElement {
    constructor(tag = 'DIV', attrs = {}, style = {}) {
      this.tagName = tag;
      this.attrs = new Map(Object.entries(attrs));
      this._style = {
        backgroundColor: 'rgba(0, 0, 0, 0)',
        color: 'rgb(255, 255, 255)',
        opacity: '1',
        position: 'static',
        display: 'block',
        flexDirection: 'row',
        flexWrap: 'nowrap',
        ...style,
      };
      this.children = [];
      this.childNodes = [];
      this.dataset = {};
      this.isConnected = true;
      this.style = { setProperty() {}, removeProperty() {} };
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    matches() {
      return false;
    }
    closest() {
      return null;
    }
    querySelector() {
      return null;
    }
    querySelectorAll() {
      return [];
    }
    appendChild(child) {
      this.children.push(child);
      return child;
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 1280, bottom: 900, width: 1280, height: 900 };
    }
  }

  const rootEl = new MockElement('HTML');
  const bodyEl = new MockElement('BODY');
  const pageEl = new MockElement(
    'DIV',
    { 'data-octo-md3-surface': 'page' },
    { backgroundColor: 'rgb(255, 255, 255)' },
  );
  let pageSurfaceRemovals = 0;
  const origPageRemove = pageEl.removeAttribute.bind(pageEl);
  pageEl.removeAttribute = (k) => {
    if (k === 'data-octo-md3-surface') pageSurfaceRemovals += 1;
    origPageRemove(k);
  };
  pageEl.parentElement = bodyEl;
  const yieldChecks = [];
  const rafQueue = [];
  let nowTick = 0;

  const doc = {
    documentElement: rootEl,
    body: bodyEl,
    visibilityState: 'visible',
    referrer: '',
    addEventListener() {},
    removeEventListener() {},
    createElement: (tag) => new MockElement(tag),
    getElementsByTagName: () => [],
    querySelector: () => null,
    querySelectorAll(sel) {
      if (sel.includes('#app > div')) return [pageEl];
      if (sel.includes('"page"') && pageEl.getAttribute('data-octo-md3-surface') === 'page') {
        return [pageEl];
      }
      return [];
    },
  };
  const win = {
    innerWidth: 1280,
    innerHeight: 900,
    location: { pathname: '/', hostname: 'www.tiktok.com', href: 'https://www.tiktok.com/' },
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false }),
    getComputedStyle: (el) => el._style || rootEl._style,
    requestAnimationFrame(cb) {
      yieldChecks.push({
        surface: pageEl.getAttribute('data-octo-md3-surface'),
        probe: pageEl.hasAttribute('data-octo-md3-probe'),
      });
      rafQueue.push(cb);
      return rafQueue.length;
    },
    cancelAnimationFrame() {},
  };
  const ctx = {
    window: win,
    document: doc,
    Element: MockElement,
    HTMLAnchorElement: function HTMLAnchorElement() {},
    performance: {
      now: () => {
        nowTick += 12;
        return nowTick;
      },
    },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    getComputedStyle: win.getComputedStyle,
    location: win.location,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    IntersectionObserver: class {
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  };
  win.window = win;
  vm.runInNewContext(syncScript(true, false, false, true), ctx);
  for (let steps = 0; steps < 40 && rafQueue.length > 0; steps += 1) {
    const cb = rafQueue.shift();
    cb();
    await new Promise((r) => setTimeout(r, 0));
  }
  expect(pageSurfaceRemovals).toBe(0);
  expect(yieldChecks.length).toBeGreaterThan(0);
  for (const snap of yieldChecks) {
    expect(snap.surface).toBe('page');
    expect(snap.probe).toBe(false);
  }
});

test('swipe freeze удерживает последний кадр и подложку при размонтировании уходящей карточки', () => {
  const vm = require('node:vm');
  const { syncScript } = require('../src/main/md3-site');

  const createEmitter = () => {
    const handlers = new Map();
    return {
      addEventListener(type, fn) {
        if (!handlers.has(type)) handlers.set(type, []);
        handlers.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = handlers.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      emit(type, event = {}) {
        for (const fn of [...(handlers.get(type) || [])]) fn(event);
      },
    };
  };

  class MockNode {
    constructor({
      tagName = 'DIV',
      id = '',
      className = '',
      matches = [],
      rect,
      style = {},
      attrs = {},
    } = {}) {
      this.tagName = tagName;
      this.id = id;
      this.className = className;
      this._matchSet = new Set(matches);
      this._rect = rect || { left: 0, top: 0, width: 420, height: 740, bottom: 740 };
      this._computed = {
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        position: 'static',
        backgroundColor: 'rgba(0, 0, 0, 0)',
        borderRadius: '0px',
        boxShadow: 'none',
        borderLeftWidth: '0px',
        borderTopWidth: '0px',
        objectFit: 'contain',
        filter: 'none',
        ...style,
      };
      this.attrs = new Map(Object.entries(attrs));
      this.children = [];
      this.parentNode = null;
      this.parentElement = null;
      this.isConnected = false;
      this.scrollLeft = 0;
      this.scrollTop = 0;
      this.style = { cssText: '' };
      this._emitter = createEmitter();
    }

    get firstChild() {
      return this.children[0] || null;
    }

    get nextSibling() {
      if (!this.parentNode) return null;
      const list = this.parentNode.children;
      const idx = list.indexOf(this);
      return idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null;
    }

    get previousSibling() {
      if (!this.parentNode) return null;
      const list = this.parentNode.children;
      const idx = list.indexOf(this);
      return idx > 0 ? list[idx - 1] : null;
    }

    get nextElementSibling() {
      return this.nextSibling;
    }

    get previousElementSibling() {
      return this.previousSibling;
    }

    insertBefore(child, ref) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      if (!ref) return this.appendChild(child);
      const idx = this.children.indexOf(ref);
      if (idx < 0) return this.appendChild(child);
      this.children.splice(idx, 0, child);
      child.parentNode = this;
      child.parentElement = this;
      child._syncConnected(this.isConnected);
      return child;
    }

    addEventListener(type, fn, opts) {
      this._emitter.addEventListener(type, fn, opts);
    }

    removeEventListener(type, fn, opts) {
      this._emitter.removeEventListener(type, fn, opts);
    }

    emit(type, event) {
      this._emitter.emit(type, event);
    }

    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }

    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }

    hasAttribute(k) {
      return this.attrs.has(k);
    }

    removeAttribute(k) {
      this.attrs.delete(k);
    }

    matches(sel) {
      return sel
        .split(',')
        .map((s) => s.trim())
        .some((part) => this._matchSet.has(part));
    }

    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    _syncConnected(connected) {
      this.isConnected = connected;
      for (const ch of this.children) ch._syncConnected(connected);
    }

    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      this.children.push(child);
      child.parentNode = this;
      child.parentElement = this;
      child._syncConnected(this.isConnected);
      return child;
    }

    prepend(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      this.children.unshift(child);
      child.parentNode = this;
      child.parentElement = this;
      child._syncConnected(this.isConnected);
      return child;
    }

    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
        child._syncConnected(false);
      }
      return child;
    }

    querySelector(sel) {
      for (const ch of this.children) {
        if (ch.matches(sel)) return ch;
        const hit = ch.querySelector(sel);
        if (hit) return hit;
      }
      return null;
    }

    querySelectorAll(sel) {
      const out = [];
      for (const ch of this.children) {
        if (ch.matches(sel)) out.push(ch);
        out.push(...ch.querySelectorAll(sel));
      }
      return out;
    }

    getBoundingClientRect() {
      return this._rect;
    }
  }

  let nowValue = 1000;
  const timers = [];
  const observers = [];
  const ctxStats = new Map();

  class MockCanvas extends MockNode {
    constructor() {
      super({ tagName: 'CANVAS' });
      this.width = 1;
      this.height = 1;
      const stats = { fillRects: [], drawImages: [] };
      ctxStats.set(this, stats);
      this._ctx = {
        fillStyle: '',
        save() {},
        restore() {},
        beginPath() {},
        rect() {},
        clip() {},
        fillRect: (x, y, w, h) => {
          stats.fillRects.push({ x, y, w, h, fillStyle: this._ctx.fillStyle });
        },
        drawImage: (img, dx, dy, dw, dh) => {
          stats.drawImages.push({ img, dx, dy, dw, dh });
        },
      };
    }

    getContext() {
      return this._ctx;
    }
  }

  class MockMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.disconnected = false;
      observers.push(this);
    }

    observe(target) {
      this.target = target;
    }

    disconnect() {
      this.disconnected = true;
    }

    trigger(records = [{ type: 'childList', target: this.target }]) {
      if (!this.disconnected) this.cb(records);
    }
  }

  const root = new MockNode({
    tagName: 'HTML',
    attrs: { 'data-octo-md3': '1' },
    style: { position: 'relative' },
  });
  root.isConnected = true;

  const makeReelCard = ({
    cardTop,
    bgColor = 'rgb(19, 16, 29)',
    radius = '16px',
    wrapRect,
    cardTag = 'ARTICLE',
    cardClassName = '',
    cardAttrs = {},
    cardMatches = [
      '[data-e2e="recommend-list-item-container"]',
      'article[data-e2e="recommend-list-item-container"]',
      'article',
    ],
    withVidParent = false,
    withCoverOnly = false,
  }) => {
    const wr = wrapRect || {
      left: 100,
      top: cardTop,
      width: 540,
      height: 900,
      bottom: cardTop + 900,
    };
    const card = new MockNode({
      tagName: cardTag,
      className: cardClassName,
      matches: cardMatches,
      attrs: cardAttrs,
      rect: { left: 0, top: cardTop, width: 800, height: 900, bottom: cardTop + 900 },
      style: { position: 'static' },
    });
    const wrap = new MockNode({
      matches: ['[class*="DivBasicPlayerWrapper"]'],
      rect: wr,
      style: { position: 'relative', backgroundColor: bgColor, borderRadius: radius },
    });
    let vidParent = null;
    let video = null;
    let coverImg = null;
    if (withCoverOnly) {
      coverImg = new MockNode({
        tagName: 'IMG',
        matches: ['img'],
        rect: wr,
      });
      coverImg.complete = true;
      coverImg.naturalWidth = 1080;
      coverImg.naturalHeight = 1920;
      wrap.appendChild(coverImg);
    } else {
      video = new MockNode({
        tagName: 'VIDEO',
        matches: ['video'],
        rect: wr,
        attrs: { src: 'blob:https://www.tiktok.com/test' },
      });
      video.readyState = 4;
      video.videoWidth = 1080;
      video.videoHeight = 1920;
      video.currentSrc = 'blob:https://www.tiktok.com/test';
      video.paused = false;
      if (withVidParent) {
        vidParent = new MockNode({
          tagName: 'XG-VIDEO-CONTAINER',
          rect: wr,
          style: { position: 'relative', opacity: '1' },
        });
        vidParent.appendChild(video);
        wrap.appendChild(vidParent);
      } else {
        wrap.appendChild(video);
      }
    }
    card.appendChild(wrap);
    root.appendChild(card);
    return { card, wrap, vidParent, video, coverImg };
  };

  const reel1 = makeReelCard({ cardTop: 0 });
  const winEmitter = createEmitter();
  const docEmitter = createEmitter();
  const doc = {
    ...docEmitter,
    documentElement: {
      ...root,
      hasAttribute: (k) => root.hasAttribute(k),
    },
    body: root,
    visibilityState: 'visible',
    fullscreenElement: null,
    pictureInPictureElement: null,
    createElement: (tag) => (tag === 'canvas' ? new MockCanvas() : new MockNode({ tagName: tag })),
    querySelectorAll: (sel) => root.querySelectorAll(sel),
  };
  const win = {
    ...winEmitter,
    innerHeight: 900,
    __octoMd3: {},
  };

  const source = syncScript();
  const start = source.indexOf('    // Outgoing reel frame freeze:');
  const end = source.indexOf('    // Reel transition veil:', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);

  vm.runInNewContext(source.slice(start, end), {
    window: win,
    document: doc,
    performance: { now: () => nowValue },
    getComputedStyle: (el) => {
      const cs = el._computed || {
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        position: 'static',
      };
      return {
        ...cs,
        getPropertyValue: (prop) => (prop === '--octo-md-surface-dim' ? '#13101d' : ''),
      };
    },
    MutationObserver: MockMutationObserver,
    setTimeout: (fn, ms) => {
      const id = timers.length + 1;
      timers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const item = timers.find((t) => t.id === id);
      if (item) item.cleared = true;
    },
    requestAnimationFrame: (fn) => fn(),
  });

  // 1) Decisive wheel (deltaY: 120): snapshots <=540px AND mounts immediately at t=0ms onto wrap (outside xgplayer).
  win.emit('wheel', { deltaY: 120, target: reel1.video });
  const freeze0 = [...ctxStats.keys()].find((c) => c.id === 'octo-swipe-freeze-0');
  expect(freeze0).toBeTruthy();
  expect(Math.max(freeze0.width, freeze0.height)).toBeLessThanOrEqual(540);
  expect(ctxStats.get(freeze0).fillRects).toHaveLength(1);
  expect(ctxStats.get(freeze0).drawImages).toHaveLength(1);
  expect(freeze0.isConnected).toBe(true);
  expect(freeze0.parentNode).toBe(reel1.wrap);
  expect(freeze0.style.cssText).toContain('width:100%;height:100%');

  // Dedupe rapid momentum wheel within 500ms: no second drawImage.
  nowValue += 80;
  win.emit('wheel', { deltaY: 100, target: reel1.video });
  expect(ctxStats.get(freeze0).drawImages).toHaveLength(1);

  // 180ms false-alarm timer releases an immediate mount if the card stayed stationary and video stayed playing.
  const falseAlarmTimer = [...timers].reverse().find((t) => t.ms === 180 && !t.cleared);
  expect(falseAlarmTimer).toBeTruthy();
  falseAlarmTimer.fn();
  expect(freeze0.isConnected).toBe(false);

  // Soft wheel (deltaY: 8) after window expires: arms detached without immediate mount.
  nowValue += 600;
  win.emit('wheel', { deltaY: 8, target: reel1.video });
  expect(freeze0.isConnected).toBe(false);

  // 2) Stage 1 unmount: only <video> removed while wrap remains -> mounts inside wrap at 100%x100%.
  reel1.wrap.removeChild(reel1.video);
  observers[observers.length - 1].trigger([{ type: 'childList', target: reel1.wrap }]);
  expect(freeze0.isConnected).toBe(true);
  expect(freeze0.parentNode).toBe(reel1.wrap);
  expect(freeze0.style.cssText).toContain('width:100%;height:100%');

  // 3) Stage 2 unmount: wrap removed from card -> immediately promotes canvas to card at saved coords + static pos helper.
  reel1.card.removeChild(reel1.wrap);
  observers[observers.length - 1].trigger([{ type: 'childList', target: reel1.card }]);
  expect(freeze0.isConnected).toBe(true);
  expect(freeze0.parentNode).toBe(reel1.card);
  expect(reel1.card.getAttribute('data-octo-freeze-pos')).toBe('1');
  expect(freeze0.style.cssText).toContain('left:100px;top:0px;width:540px;height:900px');
  expect(freeze0.style.cssText).toContain('border-radius:16px');
  expect(freeze0.style.cssText).toContain('background-color:rgb(19, 16, 29)');

  // 4) Trailing soft wheel on card 2 uses second pool slot without detaching freeze0 on card 1.
  nowValue += 100;
  const reel2 = makeReelCard({ cardTop: 0, bgColor: 'rgb(20, 20, 30)' });
  reel1.card._rect = { left: 0, top: -900, width: 800, height: 900, bottom: 0 };
  const obs2Idx = observers.length;
  win.emit('wheel', { deltaY: 8, target: reel2.video });
  expect(freeze0.isConnected).toBe(true);
  expect(freeze0.parentNode).toBe(reel1.card);

  // Full unmount (wrap + video at once) on reel2 mounts straight onto reel2.card.
  reel2.card.removeChild(reel2.wrap);
  observers[obs2Idx].trigger([{ type: 'childList', target: reel2.card }]);
  const freeze1 = [...ctxStats.keys()].find((c) => c.id === 'octo-swipe-freeze-1');
  expect(freeze1.isConnected).toBe(true);
  expect(freeze1.parentNode).toBe(reel2.card);

  // 5) Playing event on remounted video clears freeze1, removes data-octo-freeze-pos, shrinks canvas to 1x1.
  const remountedVideo = new MockNode({ tagName: 'VIDEO', matches: ['video'] });
  remountedVideo.readyState = 3;
  remountedVideo.videoWidth = 1080;
  remountedVideo.videoHeight = 1920;
  reel2.card.emit('playing', { target: remountedVideo });
  expect(freeze1.isConnected).toBe(false);
  expect(freeze1.width).toBe(1);
  expect(freeze1.height).toBe(1);
  expect(reel2.card.hasAttribute('data-octo-freeze-pos')).toBe(false);

  // 6) Modern <article data-scroll-index="0"> (hashed class) + proactive mount on scroll (>=8px) onto wrap (outside xg-video-container) + incoming cover freeze.
  nowValue += 700;
  const reel3 = makeReelCard({
    cardTop: 0,
    cardClassName: 'css-abc',
    cardAttrs: { 'data-scroll-index': '0' },
    cardMatches: ['article[data-scroll-index]', 'article'],
    withVidParent: true,
  });
  const reel4 = makeReelCard({
    cardTop: 900,
    cardClassName: 'css-abc',
    cardAttrs: { 'data-scroll-index': '1' },
    cardMatches: ['article[data-scroll-index]', 'article'],
    withCoverOnly: true,
  });
  const obsStart = observers.length;
  win.emit('wheel', { deltaY: 8, target: reel3.video });
  const freezeIn = [...ctxStats.keys()].find((c) => c.id === 'octo-swipe-freeze-in');
  expect(freezeIn).toBeTruthy();
  expect(ctxStats.get(freezeIn).drawImages).toHaveLength(1);
  expect(freezeIn.isConnected).toBe(false);

  // Proactive mount when scroll moves reel3 by 10px BEFORE <video> disconnects -> mounts in reel3.wrap outside vidParent.
  reel3.card._rect = { left: 0, top: -10, width: 800, height: 900, bottom: 890 };
  win.emit('scroll', { target: reel3.card });
  expect(freeze1.isConnected).toBe(true);
  expect(freeze1.parentNode).toBe(reel3.wrap);
  expect(freeze1.parentNode).not.toBe(reel3.vidParent);

  // Incoming reel4: hides cover <img> and mounts blank <video readyState=0> -> freezeIn covers reel4.
  reel4.coverImg._computed.opacity = '0';
  const incomingVid = new MockNode({
    tagName: 'VIDEO',
    matches: ['video'],
    rect: reel4.wrap._rect,
    attrs: { src: 'blob:https://www.tiktok.com/next' },
  });
  incomingVid.readyState = 0;
  incomingVid.videoWidth = 0;
  incomingVid.videoHeight = 0;
  let vfcCb = null;
  incomingVid.requestVideoFrameCallback = (cb) => {
    vfcCb = cb;
    return 1;
  };
  reel4.wrap.appendChild(incomingVid);
  const inObserver = observers[obsStart + 1];
  inObserver.trigger([{ type: 'childList', target: reel4.wrap }]);
  expect(freezeIn.isConnected).toBe(true);
  expect(freezeIn.parentNode).toBe(reel4.wrap);

  // Incoming video decodes & presents frame -> freezeIn detaches after requestVideoFrameCallback.
  incomingVid.readyState = 3;
  incomingVid.videoWidth = 1080;
  incomingVid.videoHeight = 1920;
  reel4.card.emit('playing', { target: incomingVid });
  expect(typeof vfcCb).toBe('function');
  vfcCb();
  expect(freezeIn.isConnected).toBe(false);
  expect(freezeIn.width).toBe(1);
  expect(freezeIn.height).toBe(1);

  // Ancestor CSS hiding (vidParent opacity=0 while <video> keeps opacity=1) triggers mount onto wrap on reel5 (armed via soft wheel).
  nowValue += 700;
  const reel5 = makeReelCard({
    cardTop: 0,
    cardAttrs: { 'data-scroll-index': '2' },
    cardMatches: ['article[data-scroll-index]', 'article'],
    withVidParent: true,
  });
  reel3.card._rect = { left: 0, top: -900, width: 800, height: 900, bottom: 0 };
  reel3.video._rect = { left: 100, top: -900, width: 540, height: 900, bottom: 0 };
  reel4.card._rect = { left: 0, top: -1800, width: 800, height: 900, bottom: -900 };
  const obs5Idx = observers.length;
  win.emit('wheel', { deltaY: 8, target: reel5.video });
  expect(freeze0.isConnected).toBe(false);
  reel5.vidParent._computed.opacity = '0';
  observers[obs5Idx].trigger([
    { type: 'attributes', target: reel5.vidParent, attributeName: 'style' },
  ]);
  expect(freeze0.isConnected).toBe(true);
  expect(freeze0.parentNode).toBe(reel5.wrap);

  // 7) Full-height DivVideoCardContainer wrapped in [role="dialog"] > DivBrowserModeContainer is NOT blocked & freezes immediately on decisive wheel.
  nowValue += 700;
  reel5.card._rect = { left: 0, top: -900, width: 800, height: 900, bottom: 0 };
  reel5.video._rect = { left: 100, top: -900, width: 540, height: 900, bottom: 0 };
  win.__octoSwipeFreeze.clearAll();
  const modalDialog = new MockNode({
    matches: ['[role="dialog"]'],
    rect: { left: 0, top: 0, width: 1280, height: 900, bottom: 900 },
  });
  const browseContainer = new MockNode({
    matches: ['[class*="DivBrowserModeContainer"]'],
    rect: { left: 0, top: 0, width: 800, height: 900, bottom: 900 },
  });
  const browseCard = new MockNode({
    matches: [
      '[data-e2e="browse-video"]',
      '[class*="DivVideoCardContainer"]',
      '[class*="DivVideoCard"]',
    ],
    rect: { left: 0, top: 0, width: 540, height: 900, bottom: 900 },
    style: { position: 'relative', backgroundColor: 'rgb(19, 16, 29)', borderRadius: '16px' },
  });
  const browseWrap = new MockNode({
    matches: ['[class*="DivVideoWrapper"]'],
    rect: { left: 0, top: 0, width: 540, height: 900, bottom: 900 },
    style: { position: 'relative', backgroundColor: 'rgb(19, 16, 29)', borderRadius: '16px' },
  });
  const browseVid1 = new MockNode({
    tagName: 'VIDEO',
    matches: ['video'],
    rect: { left: 0, top: 0, width: 540, height: 900, bottom: 900 },
    attrs: { src: 'blob:https://www.tiktok.com/browse-1' },
  });
  browseVid1.readyState = 4;
  browseVid1.videoWidth = 1080;
  browseVid1.videoHeight = 1920;
  browseVid1.currentSrc = 'blob:https://www.tiktok.com/browse-1';
  browseVid1.paused = false;
  browseWrap.appendChild(browseVid1);
  browseCard.appendChild(browseWrap);
  browseContainer.appendChild(browseCard);
  modalDialog.appendChild(browseContainer);
  root.appendChild(modalDialog);

  win.emit('wheel', { deltaY: 120, target: browseVid1 });
  expect(freeze0.isConnected).toBe(true);
  expect(freeze0.parentNode).toBe(browseWrap);
  expect(ctxStats.get(freeze0).drawImages.length).toBeGreaterThanOrEqual(2);

  // Old video unmounts, new blank video (readyState=0) mounts in same stage -> freeze0 stays over stage.
  browseWrap.removeChild(browseVid1);
  const browseVid2 = new MockNode({
    tagName: 'VIDEO',
    matches: ['video'],
    rect: { left: 0, top: 0, width: 540, height: 900, bottom: 900 },
    attrs: { src: 'blob:https://www.tiktok.com/browse-2' },
  });
  browseVid2.readyState = 0;
  browseVid2.videoWidth = 0;
  browseVid2.videoHeight = 0;
  let browseVfc = null;
  browseVid2.requestVideoFrameCallback = (cb) => {
    browseVfc = cb;
    return 1;
  };
  browseWrap.appendChild(browseVid2);
  expect(freeze0.isConnected).toBe(true);
  expect(freeze0.parentNode).toBe(browseWrap);

  // New video decodes & fires loadeddata -> waits for requestVideoFrameCallback then clears.
  browseVid2.readyState = 3;
  browseVid2.videoWidth = 1080;
  browseVid2.videoHeight = 1920;
  browseCard.emit('loadeddata', { target: browseVid2 });
  expect(typeof browseVfc).toBe('function');
  browseVfc();
  expect(freeze0.isConnected).toBe(false);
  expect(freeze0.width).toBe(1);
  expect(freeze0.height).toBe(1);

  // 8) Collapsed 0x0 xgplayer-container inside ArticleItemContainer (exact octo.log small-wrap case) falls back to video rect & card without bailing.
  nowValue += 700;
  browseVid2._rect = { left: 0, top: -1200, width: 540, height: 900, bottom: -300 };
  const collapsedCard = new MockNode({
    tagName: 'ARTICLE',
    className: 'css-ewt1b1-7937d88b--ArticleItemContainer edsxug',
    matches: [
      '[data-e2e="recommend-list-item-container"]',
      'article[data-e2e="recommend-list-item-container"]',
      'article',
    ],
    attrs: { 'data-e2e': 'recommend-list-item-container' },
    rect: { left: 0, top: 0, width: 800, height: 964, bottom: 964 },
    style: { position: 'static' },
  });
  const collapsedXg = new MockNode({
    className: 'xgplayer-container tiktok-web-player',
    matches: ['[class*="xgplayer"]'],
    rect: { left: 100, top: 0, width: 0, height: 0, bottom: 0 },
    style: { position: 'relative', backgroundColor: 'rgb(19, 16, 29)', borderRadius: '16px' },
  });
  const collapsedVid = new MockNode({
    tagName: 'VIDEO',
    matches: ['video'],
    rect: { left: 100, top: 0, width: 540, height: 964, bottom: 964 },
    attrs: { src: 'blob:https://www.tiktok.com/collapsed-1' },
  });
  collapsedVid.readyState = 4;
  collapsedVid.videoWidth = 1080;
  collapsedVid.videoHeight = 1920;
  collapsedVid.currentSrc = 'blob:https://www.tiktok.com/collapsed-1';
  collapsedVid.paused = false;
  collapsedXg.appendChild(collapsedVid);
  collapsedCard.appendChild(collapsedXg);
  root.appendChild(collapsedCard);

  const drawsBeforeCollapsed = ctxStats.get(freeze0).drawImages.length;
  win.emit('wheel', { deltaY: 120, target: collapsedVid });
  expect(ctxStats.get(freeze0).drawImages.length).toBe(drawsBeforeCollapsed + 1);
  expect(freeze0.isConnected).toBe(true);
  expect(freeze0.parentNode).toBe(collapsedCard);
  expect(collapsedCard.getAttribute('data-octo-freeze-pos')).toBe('1');
  expect(freeze0.style.cssText).toContain('left:100px;top:0px;width:540px;height:964px');
  expect(freeze0.style.cssText).toContain('border-radius:16px');

  // 8b) Real sized DivBasicPlayerWrapper (540x964) wrapping 0x0 xgplayer-container skips xgplayer and mounts onto DivBasicPlayerWrapper at 100%x100%.
  nowValue += 700;
  collapsedCard._rect = { left: 0, top: -1200, width: 800, height: 964, bottom: -236 };
  collapsedVid._rect = { left: 100, top: -1200, width: 540, height: 964, bottom: -236 };
  win.__octoSwipeFreeze.clearAll();
  const wrappedCard = new MockNode({
    tagName: 'ARTICLE',
    matches: [
      '[data-e2e="recommend-list-item-container"]',
      'article[data-e2e="recommend-list-item-container"]',
      'article',
    ],
    attrs: { 'data-e2e': 'recommend-list-item-container' },
    rect: { left: 0, top: 0, width: 800, height: 964, bottom: 964 },
    style: { position: 'static' },
  });
  const sizedWrap = new MockNode({
    matches: ['[class*="DivBasicPlayerWrapper"]'],
    rect: { left: 100, top: 0, width: 540, height: 964, bottom: 964 },
    style: { position: 'relative', backgroundColor: 'rgb(19, 16, 29)', borderRadius: '16px' },
  });
  const collapsedXg2 = new MockNode({
    className: 'xgplayer-container tiktok-web-player',
    matches: ['[class*="xgplayer"]'],
    rect: { left: 100, top: 0, width: 0, height: 0, bottom: 0 },
  });
  const wrappedVid = new MockNode({
    tagName: 'VIDEO',
    matches: ['video'],
    rect: { left: 100, top: 0, width: 540, height: 964, bottom: 964 },
    attrs: { src: 'blob:https://www.tiktok.com/collapsed-2' },
  });
  wrappedVid.readyState = 4;
  wrappedVid.videoWidth = 1080;
  wrappedVid.videoHeight = 1920;
  wrappedVid.currentSrc = 'blob:https://www.tiktok.com/collapsed-2';
  wrappedVid.paused = false;
  collapsedXg2.appendChild(wrappedVid);
  sizedWrap.appendChild(collapsedXg2);
  wrappedCard.appendChild(sizedWrap);
  root.appendChild(wrappedCard);

  win.emit('wheel', { deltaY: 120, target: wrappedVid });
  expect(freeze0.isConnected).toBe(true);
  expect(freeze0.parentNode).toBe(sizedWrap);
  expect(freeze0.style.cssText).toContain('width:100%;height:100%');

  // 9) clearAll cleans all active canvases (freeze0, freeze1, freeze-in) to 1x1 and removes data-octo-freeze-pos.
  win.__octoSwipeFreeze.clearAll();
  for (const c of [freeze0, freeze1, freezeIn]) {
    expect(c.isConnected).toBe(false);
    expect(c.width).toBe(1);
    expect(c.height).toBe(1);
  }
  expect(reel1.card.hasAttribute('data-octo-freeze-pos')).toBe(false);
  expect(reel5.card.hasAttribute('data-octo-freeze-pos')).toBe(false);
  expect(collapsedCard.hasAttribute('data-octo-freeze-pos')).toBe(false);
});

test('installSmoothScrollDefer: откладывает feed IntersectionObserver до посадки скролла, объединяет повторы и не трогает не-лентовые цели', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src', 'main', 'region-preload.js'), 'utf8');
  const start = src.indexOf('function installSmoothScrollDefer() {');
  const end = src.indexOf('\nif ((isTikTok || isE2eLocal) && !isAuthPage) {', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);

  const createEmitter = () => {
    const map = new Map();
    return {
      addEventListener(type, fn) {
        const list = map.get(type) || [];
        list.push(fn);
        map.set(type, list);
      },
      removeEventListener(type, fn) {
        const list = map.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      emit(type, evt) {
        for (const fn of [...(map.get(type) || [])]) fn(evt);
      },
    };
  };

  let nowMs = 1000;
  let nextId = 1;
  const timers = new Map();
  const rafs = new Map();
  const winEmitter = createEmitter();
  const docEmitter = createEmitter();

  class FakeIO {
    constructor(cb, options = {}) {
      this._cb = cb;
      this.root = options.root || null;
      this.rootMargin = options.rootMargin || '0px';
      this.thresholds = Array.isArray(options.threshold)
        ? options.threshold
        : [options.threshold ?? 0];
      this._targets = new Set();
      this._records = [];
    }

    observe(t) {
      this._targets.add(t);
    }

    unobserve(t) {
      this._targets.delete(t);
    }

    disconnect() {
      this._targets.clear();
      this._records.length = 0;
    }

    takeRecords() {
      const out = this._records.slice();
      this._records.length = 0;
      return out;
    }

    _trigger(entries) {
      this._cb(entries, this);
    }
  }

  const win = {
    ...winEmitter,
    IntersectionObserver: FakeIO,
    performance: { now: () => nowMs },
    requestAnimationFrame: (fn) => {
      const id = nextId++;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id) => {
      rafs.delete(id);
    },
  };
  const doc = {
    ...docEmitter,
    visibilityState: 'visible',
    documentElement: { nodeType: 1 },
    body: { nodeType: 1 },
    scrollingElement: null,
  };

  const sandbox = {
    window: win,
    document: doc,
    performance: { now: () => nowMs },
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, at: nowMs + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
    },
    requestAnimationFrame: (fn) => {
      const id = nextId++;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id) => {
      rafs.delete(id);
    },
    Array,
    Map,
    Set,
    WeakMap,
    Math,
    Boolean,
  };

  vm.runInNewContext(`${src.slice(start, end)}\ninstallSmoothScrollDefer();`, sandbox);
  expect(win.__octoIoDefer).toBeTruthy();

  const advance = (ms) => {
    nowMs += ms;
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const [id, t] of Array.from(timers.entries())) {
        if (t.at <= nowMs) {
          timers.delete(id);
          t.fn();
          progressed = true;
        }
      }
    }
  };
  const flushRaf = () => {
    for (const [id, fn] of Array.from(rafs.entries())) {
      rafs.delete(id);
      fn(nowMs);
    }
  };

  const makeEl = ({
    matches = [],
    closestNonFeed = false,
    scrollHeight = 0,
    clientHeight = 0,
  } = {}) => ({
    nodeType: 1,
    parentElement: null,
    scrollHeight,
    clientHeight,
    matches: (sel) =>
      sel
        .split(',')
        .map((s) => s.trim())
        .some((p) => matches.includes(p)),
    closest: (sel) => (closestNonFeed && sel.includes('comment') ? {} : null),
  });

  const deliveries = [];
  const sentinelCalls = [];
  const feedIo = new win.IntersectionObserver(
    (entries, observer) => {
      deliveries.push({ entries, sameInst: observer === feedIo });
    },
    { threshold: [0.5, 0.8], rootMargin: '10px' },
  );
  expect(feedIo instanceof win.IntersectionObserver).toBe(true);
  expect(feedIo instanceof FakeIO).toBe(true);
  expect(feedIo.rootMargin).toBe('10px');
  expect(feedIo.thresholds).toEqual([0.5, 0.8]);

  const cardA = makeEl({ matches: ['[data-e2e="recommend-list-item-container"]'] });
  const cardB = makeEl({ matches: ['[data-e2e="recommend-list-item-container"]'] });
  const sentinel = makeEl({ matches: [] });
  const commentItem = makeEl({
    matches: ['[data-e2e="recommend-list-item-container"]'],
    closestNonFeed: true,
  });
  feedIo.observe(cardA);
  feedIo.observe(cardB);

  // 1) Non-scrolling state -> immediate synchronous delivery.
  feedIo._trigger([{ target: cardA, intersectionRatio: 0.9, boundingClientRect: { height: 964 } }]);
  expect(deliveries).toHaveLength(1);
  expect(deliveries[0].sameInst).toBe(true);

  // 2) Active feed scroll defers feed IO, skips non-feed comment/sentinel, coalesces repeated entries, flushes after scrollend + rAF + setTimeout(0).
  const feedScroller = makeEl({ scrollHeight: 3000, clientHeight: 900 });
  const commentScroller = makeEl({ closestNonFeed: true, scrollHeight: 2000, clientHeight: 500 });
  win.emit('scroll', { target: commentScroller });
  expect(win.__octoIoDefer.isDeferring()).toBe(false);

  win.emit('scroll', { target: feedScroller });
  feedIo._trigger([{ target: cardA, intersectionRatio: 0.6, boundingClientRect: { height: 964 } }]);
  feedIo._trigger([
    { target: cardA, intersectionRatio: 0.1, boundingClientRect: { height: 964 } },
    { target: cardB, intersectionRatio: 0.85, boundingClientRect: { height: 964 } },
  ]);
  expect(deliveries).toHaveLength(1);
  expect(win.__octoIoDefer.isDeferring()).toBe(true);

  // Small sentinel & comment targets are NOT deferred during scroll; __octoNoDefer observers are bypassed completely.
  const auxIo = new win.IntersectionObserver((entries) => sentinelCalls.push(entries));
  auxIo._trigger([{ target: sentinel, intersectionRatio: 1, boundingClientRect: { height: 24 } }]);
  auxIo._trigger([
    { target: commentItem, intersectionRatio: 1, boundingClientRect: { height: 600 } },
  ]);
  const noDeferCalls = [];
  const noDeferIo = new win.IntersectionObserver((entries) => noDeferCalls.push(entries), {
    rootMargin: '800px 0px',
    __octoNoDefer: true,
  });
  noDeferIo._trigger([
    { target: cardA, intersectionRatio: 0.5, boundingClientRect: { height: 964 } },
  ]);
  expect(sentinelCalls).toHaveLength(2);
  expect(noDeferCalls).toHaveLength(1);

  // Check beforeFlush order & scrollend cancellation if scroll resumes during landing rAF.
  const events = [];
  win.__octoIoDefer.onBeforeFlush(() => events.push('beforeFlush'));
  const origPush = deliveries.push.bind(deliveries);
  deliveries.push = (item) => {
    events.push('deliver');
    return origPush(item);
  };

  win.emit('scrollend', { target: feedScroller });
  expect(rafs.size).toBe(1);
  // Resuming scroll cancels pending landing flush cleanly.
  win.emit('scroll', { target: feedScroller });
  expect(rafs.size).toBe(0);
  expect(deliveries).toHaveLength(1);

  // Next scrollend paints 1 frame and flushes coalesced latest entries (cardA ratio 0.1, cardB ratio 0.85).
  win.emit('scrollend', { target: feedScroller });
  flushRaf();
  advance(0);
  expect(deliveries).toHaveLength(2);
  expect(events).toEqual(['beforeFlush', 'deliver']);
  expect(deliveries[1].entries).toHaveLength(2);
  expect(deliveries[1].entries.find((e) => e.target === cardA).intersectionRatio).toBe(0.1);
  expect(deliveries[1].entries.find((e) => e.target === cardB).intersectionRatio).toBe(0.85);
  expect(win.__octoIoDefer.stats().coalescedEntries).toBeGreaterThanOrEqual(1);

  // 3) unobserve() drops buffered entry & idle fallback (110ms) flushes if scrollend never fires; hard cap (500ms) flushes continuous scroll.
  win.emit('scroll', { target: feedScroller });
  feedIo._trigger([
    { target: cardA, intersectionRatio: 0.4, boundingClientRect: { height: 964 } },
    { target: cardB, intersectionRatio: 0.7, boundingClientRect: { height: 964 } },
  ]);
  feedIo.unobserve(cardA);
  advance(115);
  expect(deliveries).toHaveLength(3);
  expect(deliveries[2].entries.map((e) => e.target)).toEqual([cardB]);

  // Hard cap 500ms even while scroll events keep arriving every 60ms.
  win.emit('scroll', { target: feedScroller });
  feedIo._trigger([{ target: cardB, intersectionRatio: 0.2, boundingClientRect: { height: 964 } }]);
  for (let i = 0; i < 9; i += 1) {
    advance(60);
    if (i < 7) win.emit('scroll', { target: feedScroller });
  }
  expect(deliveries).toHaveLength(4);

  // disconnect() cancels pending buffered delivery.
  win.emit('scroll', { target: feedScroller });
  feedIo._trigger([{ target: cardB, intersectionRatio: 0.5, boundingClientRect: { height: 964 } }]);
  feedIo.disconnect();
  advance(120);
  expect(deliveries).toHaveLength(4);

  // beginAnim() / endAnim(): 110ms idle timer & scrollend do NOT flush mid-animation; endAnim() flushes cleanly, and 700ms cap protects against stalls.
  const animIo = new win.IntersectionObserver((entries) => {
    deliveries.push({ entries, sameInst: true });
  });
  win.__octoIoDefer.beginAnim();
  expect(win.__octoIoDefer.isDeferring()).toBe(true);
  win.emit('scroll', { target: feedScroller });
  animIo._trigger([
    { target: cardA, intersectionRatio: 0.25, boundingClientRect: { height: 964 } },
  ]);
  advance(200);
  win.emit('scrollend', { target: feedScroller });
  expect(deliveries).toHaveLength(4);
  expect(rafs.size).toBe(0);
  win.__octoIoDefer.endAnim();
  expect(rafs.size).toBe(1);
  flushRaf();
  advance(0);
  expect(deliveries).toHaveLength(5);

  // Safety 700ms cap during beginAnim() if endAnim is never called.
  win.__octoIoDefer.beginAnim();
  animIo._trigger([{ target: cardB, intersectionRatio: 0.9, boundingClientRect: { height: 964 } }]);
  advance(699);
  expect(deliveries).toHaveLength(5);
  advance(1);
  expect(deliveries).toHaveLength(6);
  expect(win.__octoIoDefer.isDeferring()).toBe(false);

  // hasPreloadInput & document_start wheel/keydown forwarders to window.__octoSmoothScroll.
  expect(win.__octoIoDefer.hasPreloadInput).toBe(true);
  const forwarded = [];
  win.__octoSmoothScroll = {
    handleWheel: (e) => forwarded.push(['w', e.deltaY]),
    handleKeyDown: (e) => forwarded.push(['k', e.key]),
  };
  win.emit('wheel', { deltaY: 100 });
  win.emit('keydown', { key: 'ArrowDown' });
  expect(forwarded).toEqual([
    ['w', 100],
    ['k', 'ArrowDown'],
  ]);
});

test('swipeFreeze с __octoIoDefer: не вызывает drawImage на первом wheel, пропускает ушедшую карточку и замораживает вьюпортную', () => {
  const createEmitter = () => {
    const map = new Map();
    return {
      addEventListener(type, fn) {
        const list = map.get(type) || [];
        list.push(fn);
        map.set(type, list);
      },
      removeEventListener(type, fn) {
        const list = map.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      emit(type, evt) {
        for (const fn of [...(map.get(type) || [])]) fn(evt);
      },
    };
  };
  class MockNode {
    constructor({ tagName = 'DIV', matches = [], attrs = {}, rect = null, style = {} } = {}) {
      this.tagName = tagName;
      this._matchSet = new Set(matches);
      this._rect = rect;
      this._computed = {
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        position: 'static',
        backgroundColor: 'rgba(0, 0, 0, 0)',
        borderRadius: '0px',
        boxShadow: 'none',
        borderLeftWidth: '0px',
        borderTopWidth: '0px',
        objectFit: 'contain',
        ...style,
      };
      this.attrs = new Map(Object.entries(attrs));
      this.children = [];
      this.parentNode = null;
      this.parentElement = null;
      this.isConnected = false;
      this.scrollLeft = 0;
      this.scrollTop = 0;
      this.style = { cssText: '' };
      this._emitter = createEmitter();
    }
    get firstChild() {
      return this.children[0] || null;
    }
    get nextSibling() {
      if (!this.parentNode) return null;
      const list = this.parentNode.children;
      const idx = list.indexOf(this);
      return idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null;
    }
    get nextElementSibling() {
      return this.nextSibling;
    }
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const list = this.parentNode.children;
      const idx = list.indexOf(this);
      return idx > 0 ? list[idx - 1] : null;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    matches(sel) {
      return sel
        .split(',')
        .map((s) => s.trim())
        .some((p) => this._matchSet.has(p));
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    _syncConnected(c) {
      this.isConnected = c;
      for (const ch of this.children) ch._syncConnected(c);
    }
    appendChild(child) {
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      this.children.push(child);
      child.parentNode = this;
      child.parentElement = this;
      child._syncConnected(this.isConnected);
      return child;
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
        child.parentNode.removeChild(child);
      }
      const idx = this.children.indexOf(ref);
      this.children.splice(idx >= 0 ? idx : this.children.length, 0, child);
      child.parentNode = this;
      child.parentElement = this;
      child._syncConnected(this.isConnected);
      return child;
    }
    addEventListener(type, fn, opts) {
      this._emitter.addEventListener(type, fn, opts);
    }
    removeEventListener(type, fn, opts) {
      this._emitter.removeEventListener(type, fn, opts);
    }
    querySelectorAll(sel) {
      const out = [];
      for (const ch of this.children) {
        if (ch.matches(sel)) out.push(ch);
        out.push(...ch.querySelectorAll(sel));
      }
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    getBoundingClientRect() {
      return this._rect;
    }
  }

  const ctxStats = new Map();
  class MockCanvas extends MockNode {
    constructor() {
      super({ tagName: 'CANVAS' });
      this.width = 1;
      this.height = 1;
      const stats = { drawImages: [] };
      ctxStats.set(this, stats);
      this._ctx = {
        fillStyle: '',
        save() {},
        restore() {},
        beginPath() {},
        rect() {},
        clip() {},
        fillRect() {},
        drawImage: (img, dx, dy, dw, dh) => stats.drawImages.push({ img, dx, dy, dw, dh }),
      };
    }
    getContext() {
      return this._ctx;
    }
  }

  let beforeFlushCb = null;
  const root = new MockNode({ tagName: 'HTML' });
  root.isConnected = true;

  const makeCard = (top, videoSrc) => {
    const card = new MockNode({
      tagName: 'ARTICLE',
      matches: ['[data-e2e="recommend-list-item-container"]', 'article'],
      rect: { left: 0, top, width: 800, height: 964, bottom: top + 964 },
      style: { position: 'relative' },
    });
    const wrap = new MockNode({
      matches: ['[class*="DivBasicPlayerWrapper"]'],
      rect: { left: 100, top, width: 540, height: 964, bottom: top + 964 },
      style: { position: 'relative', backgroundColor: 'rgb(19, 16, 29)', borderRadius: '16px' },
    });
    const video = new MockNode({
      tagName: 'VIDEO',
      matches: ['video'],
      rect: { left: 100, top, width: 540, height: 964, bottom: top + 964 },
      attrs: { src: videoSrc },
    });
    video.readyState = 4;
    video.videoWidth = 1080;
    video.videoHeight = 1920;
    video.currentSrc = videoSrc;
    video.paused = false;
    wrap.appendChild(video);
    card.appendChild(wrap);
    root.appendChild(card);
    return { card, wrap, video };
  };

  const reelA = makeCard(0, 'blob:https://www.tiktok.com/a');
  const win = {
    ...createEmitter(),
    innerHeight: 964,
    __octoMd3: {},
    __octoIoDefer: {
      isDeferring: () => true,
      onBeforeFlush: (fn) => {
        beforeFlushCb = fn;
        return () => {};
      },
      stats: () => ({ deferredBatches: 1, flushedBatches: 0, coalescedEntries: 0 }),
    },
  };
  const doc = {
    ...createEmitter(),
    documentElement: { ...root, hasAttribute: () => true },
    body: root,
    visibilityState: 'visible',
    fullscreenElement: null,
    pictureInPictureElement: null,
    createElement: (tag) => (tag === 'canvas' ? new MockCanvas() : new MockNode({ tagName: tag })),
    querySelectorAll: (sel) => root.querySelectorAll(sel),
  };

  const source = syncScript();
  const start = source.indexOf('    // Outgoing reel frame freeze:');
  const end = source.indexOf('    // Reel transition veil:', start);
  let nowValue = 1000;
  vm.runInNewContext(source.slice(start, end), {
    window: win,
    document: doc,
    performance: { now: () => nowValue },
    getComputedStyle: (el) => ({
      ...el._computed,
      getPropertyValue: () => '#13101d',
    }),
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
    console: { warn: () => {} },
    Math,
    Number,
    JSON,
    Array,
    Set,
  });

  const freeze0 = [...ctxStats.keys()].find((c) => c.id === 'octo-swipe-freeze-0');
  expect(freeze0).toBeTruthy();

  // Decisive wheel on feed card with __octoIoDefer active -> ZERO drawImage & ZERO canvas mount on frame 0,
  // even when a second decisive wheel event arrives within 500ms.
  win.emit('wheel', { deltaY: 120, target: reelA.video });
  win.emit('wheel', { deltaY: 120, target: reelA.video });
  expect(ctxStats.get(freeze0).drawImages).toHaveLength(0);
  expect(freeze0.isConnected).toBe(false);

  // If reelA has already scrolled completely off-screen before scrollend flush, drawImage stays skipped!
  reelA.card._rect = { left: 0, top: -964, width: 800, height: 964, bottom: 0 };
  beforeFlushCb();
  expect(ctxStats.get(freeze0).drawImages).toHaveLength(0);

  // Reverse scroll UP to an adjacent card above that has a poster -> reversing dirHint within 500ms re-arms inSlot,
  // and ensureInSnapshot refreshes BOTH imgRect and wrapRect together so dy === 0 (never +360 off-canvas!).
  nowValue += 700;
  const makePosterCard = (top, withCover = true) => {
    const card = new MockNode({
      tagName: 'ARTICLE',
      matches: ['[data-e2e="recommend-list-item-container"]', 'article'],
      rect: { left: 0, top, width: 800, height: 964, bottom: top + 964 },
      style: { position: 'relative' },
    });
    const wrap = new MockNode({
      matches: ['[class*="DivBasicPlayerWrapper"]'],
      rect: { left: 100, top, width: 540, height: 964, bottom: top + 964 },
      style: { position: 'relative', backgroundColor: 'rgb(19, 16, 29)', borderRadius: '16px' },
    });
    let coverImg = null;
    if (withCover) {
      coverImg = new MockNode({
        tagName: 'IMG',
        matches: ['img'],
        rect: { left: 100, top, width: 540, height: 964, bottom: top + 964 },
      });
      coverImg.complete = true;
      coverImg.naturalWidth = 1080;
      coverImg.naturalHeight = 1920;
      wrap.appendChild(coverImg);
    }
    card.appendChild(wrap);
    return { card, wrap, coverImg };
  };
  const topCardNoPoster = makePosterCard(-1928, false);
  const midCardPoster = makePosterCard(-964, true);
  const bottomCard = makeCard(0, 'blob:https://www.tiktok.com/b');
  reelA.card._rect = { left: 0, top: -2892, width: 800, height: 964, bottom: -1928 };
  reelA.video._rect = { left: 100, top: -2892, width: 540, height: 964, bottom: -1928 };
  // Build parent feed container so previousElementSibling / nextElementSibling work in exact DOM order.
  const feedCol = new MockNode({ tagName: 'DIV' });
  root.appendChild(feedCol);
  feedCol.appendChild(topCardNoPoster.card);
  feedCol.appendChild(midCardPoster.card);
  feedCol.appendChild(bottomCard.card);
  const freezeIn = [...ctxStats.keys()].find((c) => c.id === 'octo-swipe-freeze-in');
  expect(freezeIn).toBeTruthy();

  // First wheel down arms down, then wheel up within 500ms flips dirHint to -1 -> arms midCardPoster!
  win.emit('wheel', { deltaY: 120, target: bottomCard.video });
  nowValue += 40;
  win.emit('wheel', { deltaY: -120, target: bottomCard.video });
  // Card scrolls up into viewport (top moves from -964 to 0) before scrollend flush.
  midCardPoster.card._rect = { left: 0, top: 0, width: 800, height: 964, bottom: 964 };
  midCardPoster.wrap._rect = { left: 100, top: 0, width: 540, height: 964, bottom: 964 };
  midCardPoster.coverImg._rect = { left: 100, top: 0, width: 540, height: 964, bottom: 964 };
  bottomCard.card._rect = { left: 0, top: 964, width: 800, height: 964, bottom: 1928 };
  bottomCard.video._rect = { left: 100, top: 964, width: 540, height: 964, bottom: 1928 };
  beforeFlushCb();
  const inDraws = ctxStats.get(freezeIn).drawImages;
  expect(inDraws).toHaveLength(1);
  expect(Math.abs(inDraws[0].dy)).toBeLessThan(2);

  // Card above with NO coverImg does NOT draw or arm a blank solid-color freeze canvas.
  nowValue += 700;
  topCardNoPoster.card._rect = { left: 0, top: -964, width: 800, height: 964, bottom: 0 };
  const noPosterVid = new MockNode({
    tagName: 'VIDEO',
    matches: ['video'],
    rect: { left: 100, top: 0, width: 540, height: 964, bottom: 964 },
    attrs: { src: 'blob:https://www.tiktok.com/mid-live' },
  });
  noPosterVid.readyState = 4;
  noPosterVid.videoWidth = 1080;
  noPosterVid.videoHeight = 1920;
  noPosterVid.currentSrc = 'blob:https://www.tiktok.com/mid-live';
  noPosterVid.paused = false;
  midCardPoster.wrap.appendChild(noPosterVid);
  win.emit('wheel', { deltaY: -120, target: noPosterVid });
  beforeFlushCb();
  expect(ctxStats.get(freezeIn).drawImages).toHaveLength(1);

  // Clear mid/bottom rects off-screen before remaining checks on reelA.
  midCardPoster.card._rect = { left: 0, top: -1928, width: 800, height: 964, bottom: -964 };
  noPosterVid._rect = { left: 100, top: -1928, width: 540, height: 964, bottom: -964 };
  bottomCard.card._rect = { left: 0, top: -1928, width: 800, height: 964, bottom: -964 };
  bottomCard.video._rect = { left: 100, top: -1928, width: 540, height: 964, bottom: -964 };

  // If a card is still visible when beforeFlush fires (e.g. partial scroll + 500ms cap), drawImage captures it cleanly.
  nowValue += 700;
  win.__octoSwipeFreeze.clearAll();
  const drawsBeforePartial = ctxStats.get(freeze0).drawImages.length;
  reelA.card._rect = { left: 0, top: -200, width: 800, height: 964, bottom: 764 };
  reelA.wrap._rect = { left: 100, top: -200, width: 540, height: 964, bottom: 764 };
  reelA.video._rect = { left: 100, top: -200, width: 540, height: 964, bottom: 764 };
  win.emit('wheel', { deltaY: 120, target: reelA.video });
  expect(ctxStats.get(freeze0).drawImages).toHaveLength(drawsBeforePartial);
  beforeFlushCb();
  expect(ctxStats.get(freeze0).drawImages).toHaveLength(drawsBeforePartial + 1);

  // An in-place modal stage (!adjacentCard && FREEZE_STAGE_SEL) STILL captures & mounts immediately on wheel.
  nowValue += 700;
  win.__octoSwipeFreeze.clearAll();
  const drawsBeforeModal = ctxStats.get(freeze0).drawImages.length;
  reelA.card._rect = { left: 0, top: -1200, width: 800, height: 964, bottom: -236 };
  reelA.video._rect = { left: 100, top: -1200, width: 540, height: 964, bottom: -236 };
  const modalStage = new MockNode({
    matches: ['[data-e2e="browse-video"]'],
    rect: { left: 0, top: 0, width: 540, height: 964, bottom: 964 },
    style: { position: 'relative', backgroundColor: 'rgb(19, 16, 29)', borderRadius: '16px' },
  });
  const stageVid = new MockNode({
    tagName: 'VIDEO',
    matches: ['video'],
    rect: { left: 0, top: 0, width: 540, height: 964, bottom: 964 },
    attrs: { src: 'blob:https://www.tiktok.com/stage' },
  });
  stageVid.readyState = 4;
  stageVid.videoWidth = 1080;
  stageVid.videoHeight = 1920;
  stageVid.currentSrc = 'blob:https://www.tiktok.com/stage';
  stageVid.paused = false;
  modalStage.appendChild(stageVid);
  root.appendChild(modalStage);
  win.emit('wheel', { deltaY: 120, target: stageVid });
  expect(freeze0.isConnected).toBe(true);
  expect(ctxStats.get(freeze0).drawImages).toHaveLength(drawsBeforeModal + 1);
});

test('smoothScrollScript: плавно перелистывает ленту (~340мс easeOutQuart), перенацеливается, копит тачпад и уважает исключения/переключатель', () => {
  const createEmitter = () => {
    const map = new Map();
    return {
      addEventListener(type, fn) {
        const list = map.get(type) || [];
        list.push(fn);
        map.set(type, list);
      },
      removeEventListener(type, fn) {
        const list = map.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      emit(type, evt) {
        for (const fn of [...(map.get(type) || [])]) fn(evt);
      },
    };
  };

  class MockEl {
    constructor({
      tagName = 'DIV',
      id = '',
      matches = [],
      scrollHeight = 0,
      clientHeight = 0,
      style = {},
    } = {}) {
      this.tagName = tagName;
      this.id = id;
      this.nodeType = 1;
      this._matchSet = new Set(matches);
      this.scrollHeight = scrollHeight;
      this.clientHeight = clientHeight;
      this._scrollTop = 0;
      this._baseTop = 0;
      this._height = clientHeight || 900;
      this._computed = {
        overflowY: 'visible',
        scrollSnapAlign: 'none',
        scrollPaddingTop: '0px',
        scrollMarginTop: '0px',
        ...style,
      };
      this.attrs = new Map();
      this.children = [];
      this.parentElement = null;
      this.isConnected = true;
    }

    get scrollTop() {
      return this._scrollTop;
    }

    set scrollTop(val) {
      this._scrollTop = val;
      if (this._onScroll) this._onScroll(val);
    }

    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }

    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }

    hasAttribute(k) {
      return this.attrs.has(k);
    }

    removeAttribute(k) {
      this.attrs.delete(k);
    }

    appendChild(ch) {
      this.children.push(ch);
      ch.parentElement = this;
      return ch;
    }

    matches(sel) {
      return sel
        .split(',')
        .map((s) => s.trim())
        .some((p) => this._matchSet.has(p));
    }

    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    querySelectorAll(sel) {
      const out = [];
      for (const ch of this.children) {
        if (ch.matches(sel)) out.push(ch);
        out.push(...ch.querySelectorAll(sel));
      }
      return out;
    }

    getBoundingClientRect() {
      return {
        left: 0,
        top: this._rectTop !== undefined ? this._rectTop : this._baseTop,
        width: 800,
        height: this._height,
      };
    }
  }

  let nowMs = 1000;
  let nextRafId = 1;
  const rafs = new Map();
  let reducedMotion = false;
  const ioEvents = [];
  const freezeArms = [];

  const scroller = new MockEl({
    tagName: 'DIV',
    scrollHeight: 3600,
    clientHeight: 900,
    style: { overflowY: 'scroll' },
  });
  const card0 = new MockEl({
    tagName: 'ARTICLE',
    matches: ['[data-e2e="recommend-list-item-container"]'],
    clientHeight: 900,
    style: { scrollSnapAlign: 'start' },
  });
  const card1 = new MockEl({
    tagName: 'ARTICLE',
    matches: ['[data-e2e="recommend-list-item-container"]'],
    clientHeight: 900,
    style: { scrollSnapAlign: 'start' },
  });
  const card2 = new MockEl({
    tagName: 'ARTICLE',
    matches: ['[data-e2e="recommend-list-item-container"]'],
    clientHeight: 800,
    style: { scrollSnapAlign: 'center' },
  });
  card0._baseTop = 0;
  card1._baseTop = 900;
  card2._baseTop = 1800;
  const updateCardRects = () => {
    for (const c of [card0, card1, card2]) c._rectTop = c._baseTop - scroller._scrollTop;
  };
  scroller._onScroll = updateCardRects;
  updateCardRects();
  scroller.appendChild(card0);
  scroller.appendChild(card1);
  scroller.appendChild(card2);

  const commentBox = new MockEl({
    tagName: 'DIV',
    matches: ['[class*="DivComment"]'],
    scrollHeight: 2000,
    clientHeight: 500,
    style: { overflowY: 'auto' },
  });
  const inputEl = new MockEl({ tagName: 'INPUT' });
  const headEl = new MockEl({ tagName: 'HEAD' });
  const elementsById = new Map();

  const winEmitter = createEmitter();
  const docEmitter = createEmitter();
  let markSwipeCalls = 0;
  const win = {
    ...winEmitter,
    innerHeight: 900,
    matchMedia: () => ({
      get matches() {
        return reducedMotion;
      },
    }),
    performance: { now: () => nowMs },
    requestAnimationFrame: (fn) => {
      const id = nextRafId++;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id) => {
      rafs.delete(id);
    },
    __octoMarkSwipe: () => {
      markSwipeCalls += 1;
    },
    __octoIoDefer: {
      beginAnim: () => ioEvents.push('beginAnim'),
      endAnim: () => ioEvents.push('endAnim'),
    },
    __octoSwipeFreeze: {
      arm: (reason, dir) => freezeArms.push({ reason, dir }),
    },
  };
  const doc = {
    ...docEmitter,
    head: headEl,
    documentElement: new MockEl({ tagName: 'HTML', scrollHeight: 900, clientHeight: 900 }),
    body: new MockEl({ tagName: 'BODY', scrollHeight: 900, clientHeight: 900 }),
    scrollingElement: scroller,
    visibilityState: 'visible',
    fullscreenElement: null,
    pictureInPictureElement: null,
    createElement: (tag) => new MockEl({ tagName: tag.toUpperCase() }),
    getElementById: (id) => elementsById.get(id) || null,
    querySelectorAll: (sel) => scroller.querySelectorAll(sel),
  };

  const sandbox = {
    window: win,
    document: doc,
    getComputedStyle: (el) => el._computed || { overflowY: 'visible' },
    Math,
    Number,
    Boolean,
    String,
    Date,
    Set,
    Array,
    Map,
  };

  vm.runInNewContext(smoothScrollScript(true, false), sandbox);
  expect(win.__octoSmoothScroll).toBeTruthy();

  const stepFrame = (dt) => {
    nowMs += dt;
    const pending = Array.from(rafs.entries());
    rafs.clear();
    for (const [, fn] of pending) fn(nowMs);
  };

  // 1) Discrete wheel down -> prevented, stopImmediatePropagation called, smoothly animates 0 -> 900 over 340ms with easeOutQuart & coordinates with __octoIoDefer/__octoSwipeFreeze/__octoMarkSwipe.
  const makeWheel = (dy, opts = {}) => {
    let prevented = false;
    let stopped = false;
    let immStopped = false;
    return {
      deltaY: dy,
      deltaX: opts.deltaX || 0,
      deltaMode: opts.deltaMode || 0,
      target: opts.target || card0,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      defaultPrevented: false,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      stopImmediatePropagation() {
        stopped = true;
        immStopped = true;
      },
      get prevented() {
        return prevented;
      },
      get stopped() {
        return stopped;
      },
      get immStopped() {
        return immStopped;
      },
    };
  };

  const w1 = makeWheel(120, { target: card0 });
  win.emit('wheel', w1);
  expect(w1.prevented).toBe(true);
  expect(w1.stopped).toBe(true);
  expect(w1.immStopped).toBe(true);
  expect(markSwipeCalls).toBe(1);
  expect(scroller.hasAttribute('data-octo-smooth-anim')).toBe(true);
  expect(ioEvents).toEqual(['beginAnim']);
  expect(freezeArms).toEqual([{ reason: 'wheel', dir: 1 }]);

  // Frame 1 with first vsync advances cleanly thanks to startTime = now - 6.
  stepFrame(16);
  expect(scroller.scrollTop).toBeGreaterThan(0);

  // Rapid second wheel tick within 110ms cooldown in same direction stays blocked from double-skipping.
  nowMs += 40;
  const wDup = makeWheel(120, { target: card0 });
  win.emit('wheel', wDup);
  expect(wDup.prevented).toBe(true);
  expect(wDup.immStopped).toBe(true);

  stepFrame(100); // ~162ms elapsed
  expect(scroller.scrollTop).toBeGreaterThan(200);
  expect(scroller.scrollTop).toBeLessThan(900);

  stepFrame(220); // >340ms -> completes exactly on 900
  expect(scroller.scrollTop).toBe(900);
  expect(scroller.hasAttribute('data-octo-smooth-anim')).toBe(false);
  expect(ioEvents).toEqual(['beginAnim', 'endAnim']);

  // 2) Scroll down to card2 (scroll-snap-align: center, height 800 in 900 viewport -> targetTop 1750) using Linux 30px wheel step over player wrapper with subpixel overflow,
  // then retarget UP mid-flight back to card1 (900).
  nowMs += 300;
  const playerWrapSubpixel = new MockEl({
    tagName: 'DIV',
    matches: ['[class*="DivBasicPlayerWrapper"]'],
    scrollHeight: 908,
    clientHeight: 900,
    style: { overflowY: 'auto' },
  });
  card1.appendChild(playerWrapSubpixel);
  const w2 = makeWheel(30, { target: playerWrapSubpixel });
  win.emit('wheel', w2);
  expect(w2.prevented).toBe(true);
  stepFrame(16);
  stepFrame(120);
  expect(scroller.scrollTop).toBeGreaterThan(950);

  const wUp = makeWheel(-120, { target: card1 });
  win.emit('wheel', wUp);
  expect(wUp.prevented).toBe(true);
  stepFrame(16);
  stepFrame(400);
  expect(scroller.scrollTop).toBe(900);

  // Genuine scrollable inner panel (not FEED_STRUCT_SEL, overflow > 16px) stays native!
  const innerCaptionBox = new MockEl({
    tagName: 'DIV',
    scrollHeight: 300,
    clientHeight: 100,
    style: { overflowY: 'auto' },
  });
  card1.appendChild(innerCaptionBox);
  const wInner = makeWheel(120, { target: innerCaptionBox });
  win.emit('wheel', wInner);
  expect(wInner.prevented).toBe(false);

  // Volume control widget stays native!
  const volBox = new MockEl({ tagName: 'DIV', matches: ['[class*="VolumeControl"]'] });
  card1.appendChild(volBox);
  const wVol = makeWheel(120, { target: volBox });
  win.emit('wheel', wVol);
  expect(wVol.prevented).toBe(false);

  // 3) Touchpad accumulation: small deltas (<40) accumulate cleanly and stop triggering after threshold via cooldown.
  nowMs += 400;
  const tp1 = makeWheel(20, { target: card1 });
  win.emit('wheel', tp1);
  expect(tp1.prevented).toBe(true);
  expect(win.__octoSmoothScroll.isAnimating()).toBe(false);

  const tp2 = makeWheel(25, { target: card1 }); // total 45 >= 42 -> triggers step to card2 (centered at 1750)
  win.emit('wheel', tp2);
  expect(win.__octoSmoothScroll.isAnimating()).toBe(true);

  const tpTail = makeWheel(25, { target: card1 }); // inside 240ms cooldown -> does NOT skip another card
  win.emit('wheel', tpTail);
  stepFrame(16);
  stepFrame(400);
  expect(scroller.scrollTop).toBe(1750);

  // 4) Non-feed targets (comments, input), horizontal wheel, fullscreen, reduced motion, lowSpec & toggle disable are NOT intercepted.
  const wComment = makeWheel(120, { target: commentBox });
  win.emit('wheel', wComment);
  expect(wComment.prevented).toBe(false);

  const wInput = makeWheel(120, { target: inputEl });
  win.emit('wheel', wInput);
  expect(wInput.prevented).toBe(false);

  const wHoriz = makeWheel(10, { deltaX: 60, target: card2 });
  win.emit('wheel', wHoriz);
  expect(wHoriz.prevented).toBe(false);

  doc.fullscreenElement = card2;
  const wFs = makeWheel(-120, { target: card2 });
  win.emit('wheel', wFs);
  expect(wFs.prevented).toBe(false);
  doc.fullscreenElement = null;

  reducedMotion = true;
  const wReduced = makeWheel(-120, { target: card2 });
  win.emit('wheel', wReduced);
  expect(wReduced.prevented).toBe(false);
  reducedMotion = false;

  vm.runInNewContext(smoothScrollToggleScript(false, false), sandbox);
  const wDisabled = makeWheel(-120, { target: card2 });
  win.emit('wheel', wDisabled);
  expect(wDisabled.prevented).toBe(false);

  vm.runInNewContext(smoothScrollToggleScript(true, true), sandbox);
  const wLowSpec = makeWheel(-120, { target: card2 });
  win.emit('wheel', wLowSpec);
  expect(wLowSpec.prevented).toBe(false);
});
