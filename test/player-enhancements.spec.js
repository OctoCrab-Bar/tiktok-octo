'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test, expect, _electron: electron } = require('@playwright/test');

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

test('library: хелперы меток прогресса отфильтровывают нулевые таймкоды и сортируют закладки', () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-unit-lib-markers-'));
  try {
    const script = `
      const Module = require('node:module');
      const origLoad = Module._load;
      Module._load = function(request, parent, isMain) {
        if (request === 'electron') {
          return {
            app: { getPath: () => ${JSON.stringify(userData)} },
            BrowserWindow: { getAllWindows: () => [] },
          };
        }
        return origLoad.apply(this, arguments);
      };
      const lib = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'main', 'library.js'))});
      const out = {
        videoIdVideo: lib.videoIdFromUrl('https://www.tiktok.com/@octo/video/123456?lang=ru'),
        videoIdPhoto: lib.videoIdFromUrl('https://www.tiktok.com/@octo/photo/654321'),
        videoIdBad: lib.videoIdFromUrl('https://www.tiktok.com/@octo'),
        pageKey: lib.normalizePageKey('https://www.tiktok.com/@octo/video/123456/?a=1#frag'),
        markers: lib.buildSeekMarkers([
          { id: 'zero', url: 'https://www.tiktok.com/@octo/video/123456', time: 0, note: 'skip' },
          { id: 'late', url: 'https://www.tiktok.com/@octo/video/123456', time: 75, note: 'Финал' },
          {
            id: 'early',
            url: 'https://www.tiktok.com/@octo/video/123456?x=1',
            time: 25,
            note: 'Завязка',
            title: 'Ролик',
          },
          { id: 'bad', url: 'not-a-url', time: 10 },
        ]),
      };
      process.stdout.write(JSON.stringify(out));
    `;
    const raw = execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' });
    const parsed = JSON.parse(raw);

    expect(parsed.videoIdVideo).toBe('123456');
    expect(parsed.videoIdPhoto).toBe('654321');
    expect(parsed.videoIdBad).toBe('');
    expect(parsed.pageKey).toBe('https://www.tiktok.com/@octo/video/123456');
    expect(parsed.markers.map((item) => item.time)).toEqual([25, 75]);
    expect(parsed.markers[0]).toMatchObject({
      id: 'early',
      time: 25,
      note: 'Завязка',
      title: 'Ролик',
      videoId: '123456',
      pageKey: 'https://www.tiktok.com/@octo/video/123456',
    });
    expect(parsed.markers[1]).toMatchObject({
      id: 'late',
      time: 75,
      note: 'Финал',
      videoId: '123456',
    });
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('выравнивание громкости: компрессор Web Audio, настройки, палитра и сохранение состояния', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-normalize-'));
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
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith('file://'),
      'полоса заголовка',
    );
    const view = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );

    await expect.poll(() => view.evaluate(() => typeof window.__octoPlayer)).toBe('object');

    await view.evaluate(() => {
      const contexts = [];
      const node = (kind, context) => ({
        kind,
        context,
        outputs: [],
        gain: { value: 1 },
        frequency: { value: 0 },
        Q: { value: 0 },
        type: '',
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 0 },
        attack: { value: 0 },
        release: { value: 0 },
        connect(target) {
          this.outputs.push(target);
          return target;
        },
        disconnect() {
          this.outputs.length = 0;
        },
      });

      class FakeContext {
        constructor() {
          this.state = 'running';
          this.nodes = [];
          this.destination = node('destination', this);
          contexts.push(this);
        }

        createMediaElementSource(media) {
          const source = node('source', this);
          source.media = media;
          this.nodes.push(source);
          return source;
        }

        createBiquadFilter() {
          const filter = node('biquad', this);
          this.nodes.push(filter);
          return filter;
        }

        createGain() {
          const gain = node('gain', this);
          this.nodes.push(gain);
          return gain;
        }

        createChannelSplitter() {
          const splitter = node('splitter', this);
          this.nodes.push(splitter);
          return splitter;
        }

        createChannelMerger() {
          const merger = node('merger', this);
          this.nodes.push(merger);
          return merger;
        }

        createDynamicsCompressor() {
          const compressor = node('compressor', this);
          this.nodes.push(compressor);
          return compressor;
        }

        setSinkId() {
          return Promise.resolve();
        }

        resume() {
          return Promise.resolve();
        }
      }

      window.AudioContext = FakeContext;
      window.__fakeAudio = { contexts };

      const video = document.createElement('video');
      let volume = 1;
      Object.defineProperty(video, 'currentSrc', {
        configurable: true,
        get: () => 'blob:https://www.tiktok.com/normalize-test',
      });
      Object.defineProperty(video, 'volume', {
        configurable: true,
        get: () => volume,
        set: (val) => {
          volume = val;
        },
      });
      video.setSinkId = () => Promise.resolve();
      video.getBoundingClientRect = () => ({ width: 320, height: 568, top: 0, left: 0 });
      document.body.append(video);
    });

    // Открываем палитру команд Ctrl+K и проверяем наличие команды.
    await page.evaluate(() => window.octo.cmd('palette'));
    await expect(page.locator('#paletteInput')).toBeVisible();
    await page.locator('#paletteInput').fill('Выравнивание громкости');
    await expect(page.locator('#paletteList')).toContainText('Выравнивание громкости');
    await page.evaluate(() => window.octo.cmd('palette'));
    await expect(page.locator('#palette')).toBeHidden();

    // Включаем тумблер в Настройках → Плеер → Звук.
    await page.locator('#btnPanel').click();
    await page.locator('[data-cat-head="playback"]').click();
    const row = page.locator('#rowNormalize');
    await expect(row).toHaveAttribute('aria-checked', 'false');
    await row.click();
    await expect(row).toHaveAttribute('aria-checked', 'true');

    await expect
      .poll(() => Boolean(readJson(path.join(userData, 'octo-state.json')).player?.normalize))
      .toBe(true);

    await expect
      .poll(() =>
        view.evaluate(() => {
          const ctx = window.__fakeAudio?.contexts?.[0];
          if (!ctx) return null;
          const comp = ctx.nodes.find((n) => n.kind === 'compressor');
          const high = ctx.nodes.find((n) => n.kind === 'biquad' && n.type === 'highshelf');
          const makeup = comp?.outputs?.[0] || null;
          const mainGain = makeup?.outputs?.[0] || null;
          return {
            hasCompressor: Boolean(comp),
            threshold: comp?.threshold?.value,
            knee: comp?.knee?.value,
            ratio: comp?.ratio?.value,
            attack: comp?.attack?.value,
            release: comp?.release?.value,
            highToComp: Boolean(high && comp && high.outputs.includes(comp)),
            makeupGain: makeup?.gain?.value,
            mainToDest: Boolean(mainGain && mainGain.outputs.includes(ctx.destination)),
          };
        }),
      )
      .toMatchObject({
        hasCompressor: true,
        threshold: -24,
        knee: 18,
        ratio: 8,
        attack: 0.005,
        release: 0.2,
        highToComp: true,
        makeupGain: 1.6,
        mainToDest: true,
      });

    // Выключаем — компрессор обходится, усиление возвращается к 1.
    await row.click();
    await expect(row).toHaveAttribute('aria-checked', 'false');
    await expect
      .poll(() => Boolean(readJson(path.join(userData, 'octo-state.json')).player?.normalize))
      .toBe(false);

    await expect
      .poll(() =>
        view.evaluate(() => {
          const ctx = window.__fakeAudio?.contexts?.[0];
          const comp = ctx.nodes.find((n) => n.kind === 'compressor');
          const gains = ctx.nodes.filter((n) => n.kind === 'gain');
          return {
            compOutputs: comp ? comp.outputs.length : -1,
            gains: gains.map((g) => g.gain.value),
          };
        }),
      )
      .toEqual({
        compOutputs: 0,
        gains: [0.5, 0.5, 1, 1],
      });
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('маркеры закладок на волне прогресса: подсказка и переход по клику без паузы', async () => {
  test.setTimeout(60_000);
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Seek Markers Test</title>
      <style>
        body { margin: 0; background: #000; color: #fff; font-family: system-ui, sans-serif; }
        .DivItemContainerV2 { position: relative; width: 760px; height: 520px; margin: 20px auto; }
        .DivBasicPlayerWrapper { position: relative; width: 480px; height: 440px; background: #111; }
        video { width: 100%; height: 100%; display: block; }
        .DivPlayerProgressWrap { position: absolute; left: 0; right: 0; bottom: 52px; }
        .DivSeekBar { position: relative; width: 100%; height: 4px; cursor: pointer; }
        .DivSeekBarBackground { width: 100%; height: 100%; background: rgba(255,255,255,0.2); }
        .DivSeekBarProgress { width: 10%; height: 100%; background: #fe2c55; }
        .DivSeekBarCircle { position: absolute; left: 10%; top: -3px; width: 10px; height: 10px; }
        .DivVideoControlBottom { position: absolute; left: 0; right: 0; bottom: 0; height: 44px; display: flex; align-items: center; padding: 0 12px; }
      </style></head><body>
      <div class="DivItemContainerV2">
        <a href="https://www.tiktok.com/@demo/video/9876543210">Видео</a>
        <div class="DivBasicPlayerWrapper" id="playerWrap">
          <video id="mainVideo"></video>
          <div class="DivPlayerProgressWrap">
            <div class="DivSeekBar" id="seekBar">
              <div class="DivSeekBarBackground"></div>
              <div class="DivSeekBarProgress"></div>
              <div class="DivSeekBarCircle"></div>
            </div>
          </div>
          <div class="DivVideoControlBottom" id="ctrlBar">
            <span id="timeLabel">00:10 / 01:40</span>
          </div>
        </div>
      </div>
      <script>
        (() => {
          window.__wrapClicks = 0;
          const v = document.getElementById('mainVideo');
          let t = 10;
          let paused = false;
          Object.defineProperty(v, 'duration', { value: 100, configurable: true });
          Object.defineProperty(v, 'paused', { get: () => paused, configurable: true });
          Object.defineProperty(v, 'ended', { value: false, configurable: true });
          Object.defineProperty(v, 'currentTime', {
            get: () => t,
            set: (val) => {
              t = Math.max(0, Math.min(100, Number(val) || 0));
              v.dispatchEvent(new Event('seeking'));
              setTimeout(() => v.dispatchEvent(new Event('seeked')), 10);
            },
            configurable: true,
          });
          v.pause = () => {
            paused = true;
            v.dispatchEvent(new Event('pause'));
          };
          v.play = () => {
            paused = false;
            v.dispatchEvent(new Event('play'));
            return Promise.resolve();
          };
          document.getElementById('playerWrap').addEventListener('click', () => {
            window.__wrapClicks += 1;
            v.pause();
          });
        })();
      </script>
      </body></html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-seek-markers-'));
  fs.writeFileSync(
    path.join(userData, 'octo-state.json'),
    JSON.stringify({
      library: {
        items: [
          {
            id: 'bm-1',
            url: 'https://www.tiktok.com/@demo/video/9876543210',
            title: 'Демо ролик',
            author: 'demo',
            time: 25,
            note: 'Первый момент',
            savedAt: 1700000000000,
          },
          {
            id: 'bm-2',
            url: 'https://www.tiktok.com/@demo/video/9876543210',
            title: 'Демо ролик',
            author: 'demo',
            time: 75,
            note: 'Кульминация',
            savedAt: 1700000001000,
          },
        ],
        queue: [],
        auto: false,
      },
    }),
  );

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
    });

    await app.firstWindow();
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith(url),
      'страница с видео',
    );

    await expect(site.locator('#seekBar')).toHaveAttribute('data-octo-md3-seek-wave', '1');
    const markers = site.locator('#seekBar .octo-md3-seek-markers .octo-md3-seek-marker');
    await expect(markers).toHaveCount(2);

    await expect(markers.nth(0)).toHaveAttribute('title', '0:25 — Первый момент');
    await expect(markers.nth(1)).toHaveAttribute('title', '1:15 — Кульминация');

    const firstBox = await markers.nth(0).boundingBox();
    const secondBox = await markers.nth(1).boundingBox();
    expect(firstBox).toBeTruthy();
    expect(secondBox).toBeTruthy();
    expect(firstBox.x).toBeLessThan(secondBox.x);

    await markers.nth(1).click();

    await expect
      .poll(() =>
        site.evaluate(() => {
          const video = document.getElementById('mainVideo');
          return {
            time: video.currentTime,
            paused: video.paused,
            clicks: window.__wrapClicks,
          };
        }),
      )
      .toEqual({
        time: 75,
        paused: false,
        clicks: 0,
      });
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
