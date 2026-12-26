'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/** WebContentsView сайта появляется в списке окон Playwright не сразу. */
async function waitForView(app) {
  let view = app.windows().find((candidate) => candidate.url() === 'about:blank');
  for (let attempt = 0; attempt < 50 && !view; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    view = app.windows().find((candidate) => candidate.url() === 'about:blank');
  }
  return view;
}

/**
 * Сторож воспроизведения проверяется на поддельных видео в about:blank,
 * поэтому тест не зависит от сети.
 *
 * Два сценария:
 * 1. currentTime стоит — повторный play() и перезагрузка источника;
 * 2. звук и currentTime идут, а кадры не показываются (totalVideoFrames
 *    не растёт) — сначала сдвиг слоя, затем перезагрузка.
 * Осознанная пауза не должна трогаться ни в одном из них.
 */
test('зависшее видео восстанавливается, пауза не трогается', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-media-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();

    const view = await waitForView(app);
    expect(view, 'страница сайта не появилась').toBeTruthy();

    await expect.poll(() => view.evaluate(() => typeof window.__octoMedia)).toBe('object');

    const result = await view.evaluate(() => {
      const media = window.__octoMedia;
      const realNow = Date.now;

      let clock = 10_000;
      Date.now = () => clock;

      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });

      const rect = () => ({
        width: 320,
        height: 568,
        top: 0,
        left: 0,
        right: 320,
        bottom: 568,
        x: 0,
        y: 0,
      });

      /** Видео с полностью управляемыми часами, кадрами и паузой. */
      const makeVideo = ({ source, time, frames }) => {
        const video = document.createElement('video');
        const control = {
          playCalls: 0,
          loadCalls: 0,
          seekCalls: 0,
          time,
          frames,
          paused: false,
          error: null,
        };

        Object.defineProperties(video, {
          paused: { get: () => control.paused },
          ended: { get: () => false },
          currentTime: {
            get: () => control.time,
            set: (value) => {
              control.seekCalls += 1;
              control.time = value;
            },
          },
          seekable: { get: () => ({ length: 1, end: () => 30 }) },
          readyState: { get: () => 4 },
          networkState: { get: () => 1 },
          error: { get: () => control.error },
          currentSrc: { get: () => source },
        });
        video.getVideoPlaybackQuality = () => ({ totalVideoFrames: control.frames });
        video.play = () => {
          control.playCalls += 1;
          return Promise.resolve();
        };
        video.load = () => {
          control.loadCalls += 1;
        };
        video.getBoundingClientRect = rect;
        document.body.appendChild(video);
        return { video, control };
      };

      // --- 1. currentTime не двигается ------------------------------------
      const first = makeVideo({ source: 'https://example.test/first.mp4', time: 12, frames: 300 });

      media.tick(); // знакомимся с видео
      clock += 5000;
      media.tick(); // 5 с без движения → повторный play()
      const firstPlay = first.control.playCalls;

      clock += 5000;
      media.tick(); // всё ещё стоит → перезагрузка источника
      const firstLoad = first.control.loadCalls;

      first.control.paused = true;
      clock += 30_000;
      media.tick(); // пользователь нажал паузу — не трогаем
      const pausedPlay = first.control.playCalls;
      const pausedLoad = first.control.loadCalls;

      first.video.remove();
      clock += 1000;

      // --- 2. время и звук идут, а кадры не показываются -------------------
      const second = makeVideo({
        source: 'https://example.test/second.mp4',
        time: 3,
        frames: 100,
      });

      media.tick(); // новое видео, запоминаем счётчик кадров
      clock += 1000;
      second.control.time += 1;
      media.tick(); // кадров не прибавилось, но ждём полный таймаут

      clock += 3500;
      second.control.time += 1;
      media.tick(); // кадры стоят → сдвиг слоя
      const kicked = second.video.style.transform.includes('translateZ');

      clock += 3500;
      second.control.time += 1;
      media.tick(); // не помогло → перезагрузка источника
      const frameLoads = second.control.loadCalls;

      // Кадры снова пошли: сторож успокаивается и больше не вмешивается.
      second.control.frames = 140;
      clock += 1000;
      second.control.time += 1;
      media.tick();
      const frameAttempts = media.info().frameAttempts;
      const frameLoadsAfter = second.control.loadCalls;
      second.video.remove();
      clock += 1000;

      // --- 3. blob: (MSE) без кадров восстанавливается мягким пинком без load() ---
      const blob = makeVideo({
        source: 'blob:https://www.tiktok.com/fake-mse-id',
        time: 5,
        frames: 20,
      });

      media.tick();
      clock += 1000;
      blob.control.time += 1;
      media.tick();

      clock += 3500;
      blob.control.time += 1;
      media.tick(); // попытка 1: kick

      clock += 3500;
      blob.control.time += 1;
      media.tick(); // попытка 2 для blob: мягкий seek без load()
      const blobSeeksAfter = blob.control.seekCalls;
      const blobLoadsAfter = blob.control.loadCalls;

      // repaint() перерисовывает активный ролик и не снимает пользовательскую паузу.
      blob.control.paused = true;
      const pausedPlayBefore = blob.control.playCalls;
      const repainted = media.repaint();
      const pausedPlayAfter = blob.control.playCalls;

      blob.video.remove();

      // --- 4. paused + video.error запускает восстановление, а обычная пауза нет ---
      const errored = makeVideo({
        source: 'https://example.test/broken.mp4',
        time: 4,
        frames: 10,
      });
      errored.control.paused = true;
      errored.control.error = { code: 2 };
      const errScope = document.createElement('div');
      errScope.className = 'DivBasicPlayerWrapper';
      let retryClicks = 0;
      const retryBtn = document.createElement('button');
      retryBtn.className = 'xgplayer-error-refresh';
      retryBtn.addEventListener('click', () => {
        retryClicks += 1;
      });
      errored.video.remove();
      errScope.append(errored.video, retryBtn);
      document.body.appendChild(errScope);

      media.tick(); // знакомимся с битым видео
      clock += 5000;
      media.tick(); // paused && error → клик по кнопке повтора
      const errRetryClicks = retryClicks;

      // Когда ошибки нет, paused-видео по-прежнему не трогается.
      errored.control.error = null;
      clock += 30_000;
      media.tick();
      const errRetryClicksAfterClear = retryClicks;
      const errLoadsAfterClear = errored.control.loadCalls;
      errScope.remove();

      Date.now = realNow;
      delete document.visibilityState;

      return {
        firstPlay,
        firstLoad,
        pausedPlay,
        pausedLoad,
        kicked,
        frameLoads,
        frameAttempts,
        frameLoadsAfter,
        blobSeeksAfter,
        blobLoadsAfter,
        repainted,
        pausedPlayBefore,
        pausedPlayAfter,
        errRetryClicks,
        errRetryClicksAfterClear,
        errLoadsAfterClear,
      };
    });

    expect(result.firstPlay).toBeGreaterThan(0);
    expect(result.firstLoad).toBeGreaterThan(0);
    expect(result.pausedPlay).toBe(result.firstPlay);
    expect(result.pausedLoad).toBe(result.firstLoad);

    expect(result.kicked).toBe(true);
    expect(result.frameLoads).toBe(1);
    expect(result.frameAttempts).toBe(0);
    expect(result.frameLoadsAfter).toBe(result.frameLoads);
    expect(result.blobSeeksAfter).toBeGreaterThan(0);
    expect(result.blobLoadsAfter).toBe(0);
    expect(result.repainted).toBe(true);
    expect(result.pausedPlayAfter).toBe(result.pausedPlayBefore);
    expect(result.errRetryClicks).toBe(1);
    expect(result.errRetryClicksAfterClear).toBe(1);
    expect(result.errLoadsAfterClear).toBe(0);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('playing не дёргает слой у видео, которое уже рисует кадры', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-media-playing-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();
    const view = await waitForView(app);
    expect(view, 'страница сайта не появилась').toBeTruthy();
    await expect.poll(() => view.evaluate(() => typeof window.__octoMedia)).toBe('object');

    const result = await view.evaluate(async () => {
      const make = (initialFrames) => {
        const video = document.createElement('video');
        let frames = initialFrames;
        Object.defineProperties(video, {
          paused: { get: () => false },
          ended: { get: () => false },
          videoWidth: { get: () => 720 },
          videoHeight: { get: () => 1280 },
        });
        video.getBoundingClientRect = () => ({
          width: 320,
          height: 568,
          left: 0,
          top: 0,
          right: 320,
          bottom: 568,
          x: 0,
          y: 0,
        });
        video.getVideoPlaybackQuality = () => ({ totalVideoFrames: frames });
        document.body.appendChild(video);
        return {
          video,
          setFrames: (v) => {
            frames = v;
          },
        };
      };

      const healthy = make(10);
      healthy.video.dispatchEvent(new window.Event('playing'));
      healthy.setFrames(22);
      await new Promise((r) => setTimeout(r, 220));
      const healthyKicked = healthy.video.style.transform.includes('translateZ');
      healthy.video.remove();

      // При зацикливании MSE счётчик кадров сбрасывается вниз (240 -> 6): это не фриз.
      const mseLoop = make(240);
      mseLoop.video.dispatchEvent(new window.Event('playing'));
      mseLoop.setFrames(6);
      await new Promise((r) => setTimeout(r, 220));
      const mseLoopKicked = mseLoop.video.style.transform.includes('translateZ');
      mseLoop.video.remove();

      const stalled = make(0);
      stalled.video.dispatchEvent(new window.Event('playing'));
      await new Promise((r) => setTimeout(r, 220));
      const stalledKicked = stalled.video.style.transform.includes('translateZ');
      stalled.video.remove();

      return { healthyKicked, mseLoopKicked, stalledKicked };
    });

    expect(result.healthyKicked).toBe(false);
    expect(result.mseLoopKicked).toBe(false);
    expect(result.stalledKicked).toBe(true);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

/**
 * Регрессия «звук от старого видео»: TikTok после смены ролика (в том числе
 * пока окно свёрнуто в трей) иногда оставляет играть предыдущий <video>.
 * На экране новый кадр, а звучит старый. Сторож должен оставить звук только
 * у ролика на экране и возобновить именно его после возврата окна.
 */
test('звук остаётся только у ролика на экране', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-media-sole-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();
    const view = await waitForView(app);
    expect(view, 'страница сайта не появилась').toBeTruthy();
    await expect.poll(() => view.evaluate(() => typeof window.__octoMedia)).toBe('object');

    const result = await view.evaluate(() => {
      const media = window.__octoMedia;
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });

      /** Ролик с управляемой паузой; top — положение на странице. */
      const make = ({ top, paused }) => {
        const video = document.createElement('video');
        const control = { paused, pauses: 0, plays: 0 };
        Object.defineProperties(video, {
          paused: { get: () => control.paused },
          ended: { get: () => false },
          currentTime: { get: () => 10, set: () => {} },
          readyState: { get: () => 4 },
          networkState: { get: () => 1 },
          error: { get: () => null },
          currentSrc: { get: () => 'https://example.test/video.mp4' },
        });
        video.getBoundingClientRect = () => ({
          width: 320,
          height: 568,
          left: 0,
          top,
          right: 320,
          bottom: top + 568,
          x: 0,
          y: top,
        });
        video.getVideoPlaybackQuality = () => ({ totalVideoFrames: 100 });
        video.pause = () => {
          control.pauses += 1;
          control.paused = true;
        };
        video.play = () => {
          control.plays += 1;
          control.paused = false;
          return Promise.resolve();
        };
        document.body.appendChild(video);
        return { video, control };
      };

      // Два ролика играют одновременно: прошлый остался за экраном.
      const stale = make({ top: 2000, paused: false });
      const shown = make({ top: 0, paused: false });
      media.tick();
      const stalePaused = stale.control.paused;
      const shownPaused = shown.control.paused;

      // Возврат окна: на экране новый ролик стоит на паузе, старый играет.
      stale.control.paused = false;
      shown.control.paused = true;
      media.resume();
      const afterResume = {
        stalePaused: stale.control.paused,
        shownPlaying: !shown.control.paused,
      };

      // Новый ролик въезжает снизу (частично в окне), старый на паузе — не ставим новый на паузу.
      shown.control.paused = true;
      const incoming = make({ top: Math.max(200, window.innerHeight - 120), paused: false });
      media.tick();
      const incomingKeptPlaying = !incoming.control.paused;

      // Оба ролика играют во время плавного скролла — въезжающий в окно не глушится.
      shown.control.paused = false;
      media.tick();
      const transitioningKeptPlaying = !incoming.control.paused;

      stale.video.remove();
      shown.video.remove();
      incoming.video.remove();
      delete document.visibilityState;
      return {
        stalePaused,
        shownPaused,
        afterResume,
        incomingKeptPlaying,
        transitioningKeptPlaying,
      };
    });

    expect(result.stalePaused, 'старый ролик остался со звуком').toBe(true);
    expect(result.shownPaused, 'ролик на экране не должен вставать на паузу').toBe(false);
    expect(result.afterResume.stalePaused, 'старый звук после возврата окна').toBe(true);
    expect(result.afterResume.shownPlaying, 'видимый ролик не возобновился').toBe(true);
    expect(result.incomingKeptPlaying, 'входящий ролик не должен ставиться на паузу').toBe(true);
    expect(
      result.transitioningKeptPlaying,
      'переходный ролик в области просмотра не должен ставиться на паузу',
    ).toBe(true);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

/**
 * Регрессия «звук идёт, картинка стоит»: сторож плеера не должен трогать
 * playbackRate, если скорость и так нужная. Запись на play и повтор через
 * 600 мс пересоздавала видео-конвейер в Chromium.
 */
test('скорость не переписывается без необходимости', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-player-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: 'about:blank',
      },
    });

    await app.firstWindow();

    const view = await waitForView(app);
    expect(view, 'страница сайта не появилась').toBeTruthy();
    await expect.poll(() => view.evaluate(() => typeof window.__octoPlayer)).toBe('object');

    const result = await view.evaluate(async () => {
      const video = document.createElement('video');
      let rate = 1;
      let sets = 0;
      Object.defineProperty(video, 'playbackRate', {
        get: () => rate,
        set: (value) => {
          rate = value;
          sets += 1;
        },
      });
      document.body.append(video);

      window.__octoPlayer.update({ speed: 1, loop: false, startMuted: false });
      video.dispatchEvent(new window.Event('play'));
      await new Promise((resolve) => setTimeout(resolve, 700));
      const unchanged = sets;

      window.__octoPlayer.update({ speed: 1.5 });
      const afterChange = sets;

      window.__octoPlayer.update({ speed: 1.5 });
      video.dispatchEvent(new window.Event('play'));
      await new Promise((resolve) => setTimeout(resolve, 700));

      const final = sets;
      video.remove();
      return { unchanged, afterChange, final };
    });

    expect(result.unchanged).toBe(0);
    expect(result.afterChange).toBe(1);
    expect(result.final).toBe(1);

    // Встроенное ускорение на сайте (0.75x–2.0x / удержание 2x) не должно
    // сбрасываться при скорости 1× по умолчанию или выключенном закреплении.
    const siteSpeedResult = await view.evaluate(async () => {
      const video = document.createElement('video');
      document.body.append(video);

      window.__octoPlayer.update({ speed: 1, stickySpeed: true });
      video.playbackRate = 2;
      video.dispatchEvent(new window.Event('ratechange', { bubbles: true }));
      video.dispatchEvent(new window.Event('playing', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 650));
      const defaultRateKept = video.playbackRate;

      window.__octoPlayer.update({ speed: 1, forceSpeed: true });
      const resetRate = video.playbackRate;

      window.__octoPlayer.update({ speed: 1.5, stickySpeed: true });
      video.playbackRate = 1;
      video.dispatchEvent(new window.Event('ratechange', { bubbles: true }));
      const lockedRate = video.playbackRate;

      window.__octoPlayer.update({ speed: 1.5, stickySpeed: false });
      video.playbackRate = 2;
      video.dispatchEvent(new window.Event('ratechange', { bubbles: true }));
      const unlockedRate = video.playbackRate;

      video.remove();
      return { defaultRateKept, resetRate, lockedRate, unlockedRate };
    });

    expect(siteSpeedResult.defaultRateKept).toBe(2);
    expect(siteSpeedResult.resetRate).toBe(1);
    expect(siteSpeedResult.lockedRate).toBe(1.5);
    expect(siteSpeedResult.unlockedRate).toBe(2);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

async function launchMockSite(html, state) {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/foryou`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-play-sync-'));
  if (state) fs.writeFileSync(path.join(userData, 'octo-state.json'), JSON.stringify(state));

  const app = await electron.launch({
    args: [path.join(__dirname, '..'), '--no-sandbox'],
    env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
  });
  await app.firstWindow();

  let site;
  for (let attempt = 0; attempt < 80 && !site; attempt += 1) {
    site = app.windows().find((candidate) => candidate.url().startsWith(url));
    if (!site) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  expect(site, 'страница сайта не появилась').toBeTruthy();
  await expect.poll(() => site.evaluate(() => typeof window.__octoMedia)).toBe('object');
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some(
          (w) => w.webContents.getURL().endsWith('/index.html') && w.isVisible(),
        ),
      ),
    )
    .toBe(true);

  const close = async () => {
    await app.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  };
  return { app, site, close };
}

const BUTTON_SYNC_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>TikTok</title>
<style>
  body { margin: 0; background: #000; color: #fff; }
  .DivItemContainerV2 { position: relative; width: 420px; height: 620px; }
  .DivBasicPlayerWrapper { position: relative; width: 320px; height: 568px; }
  video { width: 100%; height: 100%; display: block; }
  .play-indicator { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); }
  .DivVideoControlBottom { position: relative; height: 44px; display: flex; align-items: center; }
</style></head><body>
<div class="DivItemContainerV2">
  <div class="DivBasicPlayerWrapper">
    <video id="v"></video>
    <div id="playIndicator" class="play-indicator" hidden>▶</div>
  </div>
  <div class="DivVideoControlBottom">
    <button type="button" id="playBtn" data-e2e="video-play" aria-label="Pause">Pause</button>
  </div>
</div>
<script>
  const v = document.getElementById('v');
  const btn = document.getElementById('playBtn');
  const ind = document.getElementById('playIndicator');
  window.__mock = { paused: false, uiPlaying: true, clicks: 0 };
  Object.defineProperties(v, {
    paused: { get: () => window.__mock.paused },
    ended: { get: () => false },
    readyState: { get: () => 4 },
  });
  v.play = () => {
    window.__mock.paused = false;
    v.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  v.pause = () => {
    window.__mock.paused = true;
    v.dispatchEvent(new Event('pause'));
  };
  function syncUi() {
    btn.setAttribute('aria-label', window.__mock.uiPlaying ? 'Pause' : 'Play');
    btn.textContent = window.__mock.uiPlaying ? 'Pause' : 'Play';
    ind.hidden = window.__mock.uiPlaying;
  }
  btn.addEventListener('click', () => {
    window.__mock.clicks += 1;
    window.__mock.uiPlaying = !window.__mock.uiPlaying;
    syncUi();
    if (window.__mock.uiPlaying) v.play();
    else v.pause();
  });
  syncUi();
</script></body></html>`;

test('pauseOnBlur с кнопкой Play/Pause синхронизирует UI без лишнего нажатия', async () => {
  const { app, site, close } = await launchMockSite(BUTTON_SYNC_HTML, {
    player: { pauseOnBlur: true },
  });
  try {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      win?.emit('blur');
      win?.emit('minimize');
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          paused: window.__mock.paused,
          uiPlaying: window.__mock.uiPlaying,
          clicks: window.__mock.clicks,
          indicatorHidden: document.getElementById('playIndicator').hidden,
        })),
      )
      .toEqual({ paused: true, uiPlaying: false, clicks: 1, indicatorHidden: false });

    await site.click('[data-e2e="video-play"]');
    await expect
      .poll(() =>
        site.evaluate(() => ({
          paused: window.__mock.paused,
          uiPlaying: window.__mock.uiPlaying,
          indicatorHidden: document.getElementById('playIndicator').hidden,
        })),
      )
      .toEqual({ paused: false, uiPlaying: true, indicatorHidden: true });
  } finally {
    await close();
  }
});

const OVERLAY_SYNC_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>TikTok</title>
<style>
  body { margin: 0; background: #000; color: #fff; }
  .DivItemContainerV2 { position: relative; width: 420px; height: 620px; }
  .DivBasicPlayerWrapper { position: relative; width: 320px; height: 568px; }
  video { width: 100%; height: 100%; display: block; }
  .PlayOverlay { position: absolute; inset: 0; z-index: 2; }
  .play-indicator { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); pointer-events: none; }
</style></head><body>
<div class="DivItemContainerV2">
  <div class="DivBasicPlayerWrapper">
    <video id="v"></video>
    <div id="overlay" class="PlayOverlay"></div>
    <div id="playIndicator" class="play-indicator" hidden>▶</div>
  </div>
</div>
<script>
  const v = document.getElementById('v');
  const overlay = document.getElementById('overlay');
  const ind = document.getElementById('playIndicator');
  window.__mock = { paused: false, uiPlaying: true, likes: 0 };
  let clickTimer = null;
  Object.defineProperties(v, {
    paused: { get: () => window.__mock.paused },
    ended: { get: () => false },
    readyState: { get: () => 4 },
  });
  v.play = () => {
    window.__mock.paused = false;
    v.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  v.pause = () => {
    window.__mock.paused = true;
    v.dispatchEvent(new Event('pause'));
  };
  function syncUi() {
    ind.hidden = window.__mock.uiPlaying;
  }
  overlay.addEventListener('click', () => {
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => {
      window.__mock.uiPlaying = !window.__mock.uiPlaying;
      syncUi();
      if (window.__mock.uiPlaying) v.play();
      else v.pause();
    }, 180);
  });
  overlay.addEventListener('dblclick', () => {
    clearTimeout(clickTimer);
    window.__mock.likes += 1;
  });
  syncUi();
</script></body></html>`;

test('pauseOnBlur с PlayOverlay не ставит лайк от blur+minimize и возвращает Play', async () => {
  const { app, site, close } = await launchMockSite(OVERLAY_SYNC_HTML, {
    player: { pauseOnBlur: true },
  });
  try {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      win?.emit('blur');
      win?.emit('minimize');
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          paused: window.__mock.paused,
          uiPlaying: window.__mock.uiPlaying,
          likes: window.__mock.likes,
          indicatorHidden: document.getElementById('playIndicator').hidden,
        })),
      )
      .toEqual({ paused: true, uiPlaying: false, likes: 0, indicatorHidden: false });

    await site.click('#overlay');
    await expect
      .poll(() =>
        site.evaluate(() => ({
          paused: window.__mock.paused,
          uiPlaying: window.__mock.uiPlaying,
          likes: window.__mock.likes,
        })),
      )
      .toEqual({ paused: false, uiPlaying: true, likes: 0 });
  } finally {
    await close();
  }
});

const DESYNC_GUARD_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>TikTok</title>
<style>
  body { margin: 0; background: #000; color: #fff; }
  .DivItemContainerV2 { position: relative; width: 420px; height: 620px; }
  .DivBasicPlayerWrapper { position: relative; width: 320px; height: 568px; }
  video { width: 100%; height: 100%; display: block; }
  .PlayOverlay { position: absolute; inset: 0; z-index: 2; }
  .like-btn { position: absolute; right: 12px; bottom: 80px; z-index: 4; width: 40px; height: 40px; }
  .play-indicator { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); pointer-events: none; }
</style></head><body>
<div class="DivItemContainerV2">
  <div class="DivBasicPlayerWrapper">
    <video id="v"></video>
    <div id="overlay" class="PlayOverlay"></div>
    <button type="button" id="likeBtn" class="like-btn" data-e2e="like-icon">♥</button>
    <div id="playIndicator" class="play-indicator" hidden>▶</div>
  </div>
</div>
<script>
  const v = document.getElementById('v');
  const overlay = document.getElementById('overlay');
  const ind = document.getElementById('playIndicator');
  window.__mock = { paused: true, uiPlaying: true, likes: 0 };
  let clickTimer = null;
  Object.defineProperties(v, {
    paused: { get: () => window.__mock.paused },
    ended: { get: () => false },
    readyState: { get: () => 4 },
  });
  v.play = () => {
    window.__mock.paused = false;
    v.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  v.pause = () => {
    window.__mock.paused = true;
    v.dispatchEvent(new Event('pause'));
  };
  function syncUi() {
    ind.hidden = window.__mock.uiPlaying;
  }
  overlay.addEventListener('click', () => {
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => {
      window.__mock.uiPlaying = !window.__mock.uiPlaying;
      syncUi();
      if (window.__mock.uiPlaying) v.play();
      else v.pause();
    }, 120);
  });
  overlay.addEventListener('dblclick', () => {
    clearTimeout(clickTimer);
    window.__mock.likes += 1;
  });
  document.getElementById('likeBtn').addEventListener('click', () => {
    window.__mock.likes += 1;
  });
  syncUi();
</script></body></html>`;

test('страховка рассинхронизации: один клик по видео возобновляет, dblclick и лайк не мешают', async () => {
  const { site, close } = await launchMockSite(DESYNC_GUARD_HTML);
  try {
    // Клик по исключённой кнопке (лайк) на паузе не запускает воспроизведение.
    await site.click('#likeBtn');
    await site.waitForTimeout(450);
    expect(
      await site.evaluate(() => ({ paused: window.__mock.paused, likes: window.__mock.likes })),
    ).toEqual({
      paused: true,
      likes: 1,
    });

    // Видео на паузе, а React считает что играет: один клик доводит до play().
    await site.click('#overlay', { position: { x: 100, y: 120 } });
    await expect
      .poll(() =>
        site.evaluate(() => ({ paused: window.__mock.paused, uiPlaying: window.__mock.uiPlaying })),
      )
      .toEqual({ paused: false, uiPlaying: true });

    // Снова рассинхрон и двойной клик: лайк засчитан, воспроизведение не запущено.
    await site.evaluate(() => {
      window.__mock.paused = true;
      window.__mock.uiPlaying = true;
    });
    await site.dblclick('#overlay', { position: { x: 100, y: 120 } });
    await site.waitForTimeout(450);
    expect(
      await site.evaluate(() => ({ paused: window.__mock.paused, likes: window.__mock.likes })),
    ).toEqual({
      paused: true,
      likes: 2,
    });
  } finally {
    await close();
  }
});

test('сворачивание и возврат через focus/visibilitychange возобновляют видео при pauseOnBlur=false', async () => {
  const { app, site, close } = await launchMockSite(BUTTON_SYNC_HTML, {
    player: { pauseOnBlur: false },
  });
  try {
    await site.evaluate(() => {
      window.__mock.visibility = 'visible';
      window.__mock.playCalls = 0;
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => window.__mock.visibility,
      });
      const v = document.getElementById('v');
      const origPlay = v.play;
      v.play = () => {
        window.__mock.playCalls += 1;
        return origPlay();
      };
    });

    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      const view = win?.contentView?.children?.[0];
      view?.webContents?.emit('media-started-playing');
      win?.emit('minimize');
      view?.webContents?.emit('media-paused');
      win?.emit('hide');
    });

    await site.evaluate(() => {
      window.__mock.paused = true;
      window.__mock.visibility = 'hidden';
    });

    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      win?.emit('focus');
      win?.emit('restore');
    });

    await site.waitForTimeout(150);
    expect(await site.evaluate(() => window.__mock.playCalls)).toBe(0);

    await site.evaluate(() => {
      window.__mock.visibility = 'visible';
      document.dispatchEvent(new window.Event('visibilitychange'));
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          paused: window.__mock.paused,
          playCalls: window.__mock.playCalls,
        })),
      )
      .toEqual({ paused: false, playCalls: 1 });
  } finally {
    await close();
  }
});

test('модалка DivBrowserModeContainer ставит на паузу фоновые превью-видео за ней', async () => {
  const { app, site, close } = await launchMockSite(
    `<!doctype html><html><body style="margin:0">
      <div id="gridPreviewWrap" style="width:200px;height:300px">
        <video id="bgVideo" style="width:200px;height:300px"></video>
      </div>
      <div class="DivBrowserModeContainer" style="position:fixed;inset:0;width:800px;height:600px">
        <video id="modalVideo" style="width:400px;height:560px"></video>
      </div>
    </body></html>`,
  );
  try {
    const result = await site.evaluate(() => {
      const bg = document.getElementById('bgVideo');
      const modal = document.getElementById('modalVideo');
      let bgPaused = false;
      let modalPaused = false;
      Object.defineProperty(bg, 'paused', { configurable: true, get: () => bgPaused });
      Object.defineProperty(bg, 'ended', { configurable: true, get: () => false });
      bg.pause = () => {
        bgPaused = true;
      };
      Object.defineProperty(modal, 'paused', { configurable: true, get: () => modalPaused });
      Object.defineProperty(modal, 'ended', { configurable: true, get: () => false });
      modal.pause = () => {
        modalPaused = true;
      };
      window.__octoMedia.tick();
      return { bgPaused, modalPaused };
    });
    expect(result).toEqual({ bgPaused: true, modalPaused: false });
  } finally {
    await close();
    void app;
  }
});

test('переиспользуемый <video> со сбросом счётчика кадров не провоцирует ложные микро-seek', async () => {
  const { app, site, close } = await launchMockSite(
    `<!doctype html><html><body style="margin:0">
      <video id="recycled" style="width:400px;height:600px"></video>
    </body></html>`,
  );
  try {
    const result = await site.evaluate(() => {
      const media = window.__octoMedia;
      const realNow = Date.now;
      let clock = 50_000;
      Date.now = () => clock;
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });

      const video = document.getElementById('recycled');
      const control = {
        src: 'blob:https://www.tiktok.com/video-a',
        time: 10,
        frames: 450,
        seekCalls: 0,
      };
      Object.defineProperties(video, {
        paused: { configurable: true, get: () => false },
        ended: { configurable: true, get: () => false },
        currentSrc: { configurable: true, get: () => control.src },
        currentTime: {
          configurable: true,
          get: () => control.time,
          set: (v) => {
            control.seekCalls += 1;
            control.time = v;
          },
        },
        seekable: { configurable: true, get: () => ({ length: 1, start: () => 0, end: () => 30 }) },
        readyState: { configurable: true, get: () => 4 },
        networkState: { configurable: true, get: () => 1 },
        error: { configurable: true, get: () => null },
      });
      video.getVideoPlaybackQuality = () => ({ totalVideoFrames: control.frames });
      video.play = () => Promise.resolve();

      media.tick();
      clock += 1000;
      control.time += 1;
      control.frames = 480;
      media.tick();
      // Сбрасываем возможный стартовый kick от фокуса/показа окна до начала проверки.
      video.style.transform = '';
      const baseRecoveries = media.info().recoveries;

      // 1. Тот же <video> переиспользован с новым blob: URL и счётчиком кадров с нуля.
      control.src = 'blob:https://www.tiktok.com/video-b';
      control.time = 0.5;
      control.frames = 0;
      clock += 1000;
      media.tick();
      for (let i = 1; i <= 5; i += 1) {
        clock += 1000;
        control.time += 1;
        control.frames = i * 25;
        media.tick();
      }
      const afterSrcSwap = {
        kicked: video.style.transform.includes('translateZ'),
        seekCalls: control.seekCalls,
        frameAttempts: media.info().frameAttempts,
        recoveriesDelta: media.info().recoveries - baseRecoveries,
      };

      // 2. Тот же blob: URL, но счётчик кадров сбросился вниз (повторное использование MSE).
      control.frames = 5;
      control.time = 0.5;
      for (let i = 1; i <= 5; i += 1) {
        clock += 1000;
        control.time += 1;
        control.frames = 5 + i * 20;
        media.tick();
      }
      const afterCounterDrop = {
        kicked: video.style.transform.includes('translateZ'),
        seekCalls: control.seekCalls,
        frameAttempts: media.info().frameAttempts,
        recoveriesDelta: media.info().recoveries - baseRecoveries,
      };

      // 3. При реальном залипании кадров после nudgePipeline ждём полный FRAME_STALL_MS (3 с), а не 1.5 с.
      clock += 3500;
      control.time += 1;
      media.tick(); // попытка 1: kick
      clock += 3500;
      control.time += 1;
      media.tick(); // попытка 2: nudgePipeline
      const seeksAtSecond = control.seekCalls;

      clock += 1800;
      control.time += 1;
      media.tick(); // прошло 1.8 с < 3 с — повторного микро-seek быть не должно
      const seeksTooEarly = control.seekCalls;

      clock += 1500;
      control.time += 1;
      media.tick(); // прошло 3.3 с >= 3 с — допускается попытка 3
      const seeksAfterFullWait = control.seekCalls;
      const recoveries = media.info().recoveries;

      Date.now = realNow;
      delete document.visibilityState;
      return {
        afterSrcSwap,
        afterCounterDrop,
        seeksAtSecond,
        seeksTooEarly,
        seeksAfterFullWait,
        recoveries,
      };
    });

    expect(result.afterSrcSwap).toEqual({
      kicked: false,
      seekCalls: 0,
      frameAttempts: 0,
      recoveriesDelta: 0,
    });
    expect(result.afterCounterDrop).toEqual({
      kicked: false,
      seekCalls: 0,
      frameAttempts: 0,
      recoveriesDelta: 0,
    });
    expect(result.seeksAtSecond).toBe(1);
    expect(result.seeksTooEarly).toBe(1);
    expect(result.seeksAfterFullWait).toBe(2);
    expect(result.recoveries).toBeGreaterThanOrEqual(3);
  } finally {
    await close();
    void app;
  }
});
