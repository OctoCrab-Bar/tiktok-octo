'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Громкость из панели должна переживать переключение ролика. TikTok создаёт
 * новое <video> и иногда возвращает свою громкость уже после play — например,
 * когда снимает mute с автозапуска. Раньше такая поздняя запись оставалась
 * до конца ролика: следующий ролик звучал громче, чем выбрано в приложении.
 */

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

test('громкость применяется к следующему ролику после поздней записи сайта', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-volume-'));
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
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );

    await expect.poll(() => site.evaluate(() => typeof window.__octoPlayer)).toBe('object');

    await page.evaluate(() => window.octo.cmd('playerVolume', 0.4));

    const addVideo = (id) =>
      site.evaluate(async (videoId) => {
        const video = document.createElement('video');
        video.id = videoId;
        video.style.cssText = 'width: 320px; height: 568px;';
        document.body.append(video);
        video.dispatchEvent(new window.Event('play', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 100));
        return video.volume;
      }, id);

    // Первый ролик: громкость выставляет приложение.
    expect(await addVideo('first')).toBeCloseTo(0.4, 2);

    // Сайт создаёт следующий ролик с полной громкостью до play.
    const beforePlay = await site.evaluate(async () => {
      const video = document.createElement('video');
      video.id = 'second';
      video.style.cssText = 'width: 320px; height: 568px;';
      document.body.append(video);
      video.volume = 1;
      video.dispatchEvent(new window.Event('play', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 100));
      return video.volume;
    });
    expect(beforePlay).toBeCloseTo(0.4, 2);

    // Сайт возвращает 100 % уже после play и после отложенной правки плеера.
    const lateReset = await site.evaluate(async () => {
      const video = document.createElement('video');
      video.id = 'late-reset';
      video.style.cssText = 'width: 320px; height: 568px;';
      document.body.append(video);
      video.dispatchEvent(new window.Event('play', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 1000));
      video.volume = 1;
      await new Promise((resolve) => setTimeout(resolve, 300));
      return video.volume;
    });
    expect(lateReset).toBeCloseTo(0.4, 2);

    // Снятие mute у автозапуска тоже не должно возвращать полную громкость.
    const afterUnmute = await site.evaluate(async () => {
      const video = document.createElement('video');
      video.id = 'unmute';
      video.style.cssText = 'width: 320px; height: 568px;';
      document.body.append(video);
      video.muted = true;
      video.volume = 1;
      video.dispatchEvent(new window.Event('play', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 800));
      video.muted = false;
      await new Promise((resolve) => setTimeout(resolve, 100));
      return video.volume;
    });
    expect(afterUnmute).toBeCloseTo(0.4, 2);

    // Панель продолжает показывать выбранное значение.
    await page.click('#btnPanel');
    await page.locator('[data-cat-head="playback"]').click();
    await expect(page.locator('#volumeRange')).toHaveValue('40');
    await expect(page.locator('#volumeValue')).toHaveText('40 %');

    // Реальный клик по ползунку меняет громкость и у DOM <audio>, и у detached Audio(), Shadow DOM и iframe.
    await site.evaluate(() => {
      const audio = document.createElement('audio');
      audio.id = 'dom-audio';
      document.body.append(audio);

      const detached = new window.Audio();
      window.__detachedAudio = detached;
      detached.play().catch(() => {});

      const host = document.createElement('div');
      const shadow = host.attachShadow({ mode: 'open' });
      const shadowVideo = document.createElement('video');
      shadow.append(shadowVideo);
      document.body.append(host);
      window.__shadowVideo = shadowVideo;

      const iframe = document.createElement('iframe');
      iframe.src = 'about:blank';
      document.body.append(iframe);
      const frameDoc = iframe.contentDocument;
      const frameVideo = frameDoc.createElement('video');
      frameDoc.body.append(frameVideo);
      window.__frameVideo = frameVideo;
    });

    const box = await page.locator('#volumeRange').boundingBox();
    expect(box).toBeTruthy();
    // 20 % от шкалы 0…200 % — левее центра; проверяем реальное нажатие мышью.
    await page.mouse.click(box.x + box.width * 0.1, box.y + box.height / 2);

    await expect
      .poll(() => site.evaluate(() => document.getElementById('dom-audio').volume))
      .toBeLessThan(0.35);
    await expect.poll(() => site.evaluate(() => window.__detachedAudio.volume)).toBeLessThan(0.35);
    await expect.poll(() => site.evaluate(() => window.__shadowVideo.volume)).toBeLessThan(0.35);
    await expect.poll(() => site.evaluate(() => window.__frameVideo.volume)).toBeLessThan(0.35);

    // Видео без источника при громкости > 100 % не должно заранее захватываться в AudioContext.
    await page.evaluate(() => window.octo.cmd('playerVolume', 1.6));
    const emptyGraphState = await site.evaluate(() => {
      let created = 0;
      window.AudioContext = class {
        constructor() {
          created += 1;
        }
      };
      const emptyVideo = document.createElement('video');
      document.body.append(emptyVideo);
      emptyVideo.dispatchEvent(new window.Event('play', { bubbles: true }));
      return { created, blocked: window.__octoPlayer.status().blocked };
    });
    expect(emptyGraphState.created).toBe(0);

    // Смена скорости при startMuted не глушит уже размученное пользователем видео.
    await page.evaluate(() => window.octo.cmd('playerToggle', 'startMuted'));
    await site.evaluate(() => {
      const video = document.createElement('video');
      video.id = 'unmuted-seen';
      video.style.cssText = 'width: 320px; height: 568px;';
      document.body.append(video);
      video.dispatchEvent(new window.Event('play', { bubbles: true }));
      video.muted = false;
    });
    await expect
      .poll(() => site.evaluate(() => document.getElementById('unmuted-seen').muted))
      .toBe(false);
    await page.evaluate(() => window.octo.cmd('playerSpeed', 1.25));
    await expect
      .poll(() =>
        site.evaluate(
          () => window.__octoPlayer && document.getElementById('unmuted-seen').playbackRate,
        ),
      )
      .toBe(1.25);
    expect(await site.evaluate(() => document.getElementById('unmuted-seen').muted)).toBe(false);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('громкость меняется встроенным ползунком плеера сайта и переживает смену ролика', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-site-volume-'));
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
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );

    await expect.poll(() => site.evaluate(() => typeof window.__octoPlayer)).toBe('object');

    await page.evaluate(() => window.octo.cmd('playerVolume', 0.8));

    await site.evaluate(() => {
      const makeFakeContext = () => {
        const contexts = [];
        class FakeContext {
          constructor() {
            this.state = 'running';
            this.destination = { kind: 'destination' };
            this.nodes = [];
            contexts.push(this);
          }

          createMediaElementSource(media) {
            const node = {
              kind: 'source',
              media,
              outputs: [],
              connect: (t) => node.outputs.push(t),
            };
            this.nodes.push(node);
            return node;
          }

          createBiquadFilter() {
            const node = {
              kind: 'biquad',
              type: 'lowshelf',
              frequency: { value: 0 },
              Q: { value: 0 },
              gain: { value: 0 },
              outputs: [],
              connect: (t) => node.outputs.push(t),
              disconnect: () => {
                node.outputs.length = 0;
              },
            };
            this.nodes.push(node);
            return node;
          }

          createChannelSplitter() {
            const node = {
              kind: 'splitter',
              outputs: [],
              connect: (t) => node.outputs.push(t),
              disconnect: () => {
                node.outputs.length = 0;
              },
            };
            this.nodes.push(node);
            return node;
          }

          createChannelMerger() {
            const node = {
              kind: 'merger',
              outputs: [],
              connect: (t) => node.outputs.push(t),
              disconnect: () => {
                node.outputs.length = 0;
              },
            };
            this.nodes.push(node);
            return node;
          }

          createGain() {
            const node = {
              kind: 'gain',
              gain: { value: 1 },
              outputs: [],
              connect: (t) => node.outputs.push(t),
              disconnect: () => {
                node.outputs.length = 0;
              },
            };
            this.nodes.push(node);
            return node;
          }

          resume() {
            return Promise.resolve();
          }
        }
        window.AudioContext = FakeContext;
        window.__fakeAudioContexts = contexts;
      };
      makeFakeContext();

      const video = document.createElement('video');
      video.id = 'site-vol-v1';
      video.style.cssText = 'width: 320px; height: 568px;';
      Object.defineProperty(video, 'currentSrc', {
        configurable: true,
        get: () => 'blob:https://www.tiktok.com/site-slider-1',
      });
      document.body.append(video);
      video.dispatchEvent(new window.Event('play', { bubbles: true }));

      const controls = document.createElement('div');
      controls.className = 'DivPlayerControls';

      const slider = document.createElement('div');
      slider.id = 'siteVolumeSlider';
      slider.setAttribute('role', 'slider');
      slider.setAttribute('aria-orientation', 'vertical');
      slider.setAttribute('aria-label', 'Громкость');
      slider.style.cssText =
        'position:fixed;left:24px;top:24px;width:28px;height:120px;background:#333;';
      slider.addEventListener('pointerdown', (e) => {
        const r = slider.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
        video.volume = Math.round(ratio * 100) / 100;
      });

      const obfPopup = document.createElement('div');
      obfPopup.id = 'obfVolPopup';
      obfPopup.style.cssText =
        'position:fixed;left:80px;top:24px;width:26px;height:110px;background:#333;';
      obfPopup.innerHTML =
        '<div style="width:4px;height:80px;margin:8px auto;"></div><div style="width:12px;height:12px;"></div>';
      obfPopup.addEventListener('click', () => {
        video.volume = 0.6;
      });

      controls.append(slider, obfPopup);
      document.body.append(controls);
    });

    await expect
      .poll(() => site.evaluate(() => document.getElementById('site-vol-v1').volume))
      .toBeCloseTo(0.8, 2);

    // Клик по встроенному вертикальному ползунку сайта (~25 % снизу) меняет громкость и не откатывается.
    const sliderBox = await site.locator('#siteVolumeSlider').boundingBox();
    await site.mouse.click(
      sliderBox.x + sliderBox.width / 2,
      sliderBox.y + sliderBox.height * 0.75,
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(await site.evaluate(() => document.getElementById('site-vol-v1').volume)).toBeCloseTo(
      0.25,
      2,
    );

    // Новое видео наследует громкость с ползунка сайта, а программный сброс без клика всё ещё блокируется.
    const nextCheck = await site.evaluate(async () => {
      const v2 = document.createElement('video');
      v2.id = 'site-vol-v2';
      v2.style.cssText = 'width: 320px; height: 568px;';
      document.body.append(v2);
      v2.dispatchEvent(new window.Event('play', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 100));
      const initial = v2.volume;
      v2.volume = 1;
      await new Promise((resolve) => setTimeout(resolve, 120));
      return { initial, afterProgrammaticReset: v2.volume };
    });
    expect(nextCheck.initial).toBeCloseTo(0.25, 2);
    expect(nextCheck.afterProgrammaticReset).toBeCloseTo(0.25, 2);

    // Обфусцированный вертикальный попап громкости без role="slider" тоже принимается.
    const obfBox = await site.locator('#obfVolPopup').boundingBox();
    await site.mouse.click(obfBox.x + obfBox.width / 2, obfBox.y + obfBox.height / 2);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(await site.evaluate(() => document.getElementById('site-vol-v1').volume)).toBeCloseTo(
      0.6,
      2,
    );

    // Новый PlaybackChrome TikTok: нативный <input type="range" step="0.01"> (rotate -90deg),
    // асинхронное обновление <video>.volume уже после pointerup, шаг 0.01 и кнопка звука.
    await site.evaluate(() => {
      const video = document.getElementById('site-vol-v1');
      const chrome = document.createElement('div');
      chrome.id = 'playbackChrome';
      chrome.setAttribute('data-e2e', 'anchoring-playback-chrome');
      chrome.addEventListener('pointerdown', (e) => e.stopPropagation());

      const row = document.createElement('div');
      row.setAttribute('role', 'toolbar');

      const volWrap = document.createElement('div');
      volWrap.id = 'cinemaVolControl';
      volWrap.setAttribute('data-e2e', 'cinema-playback-control-volume');
      volWrap.setAttribute('data-cinema-playback-control', 'volume');
      volWrap.style.cssText = 'position:fixed;right:24px;bottom:24px;width:36px;height:36px;';

      const muteBtn = document.createElement('button');
      muteBtn.id = 'cinemaMuteBtn';
      muteBtn.type = 'button';
      muteBtn.setAttribute('aria-label', 'Громкость');
      muteBtn.style.cssText = 'width:36px;height:36px;';
      muteBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M3 9v6h4l5 5V4L7 9H3z"/></svg>';
      muteBtn.addEventListener('click', () => {
        video.muted = false;
        video.volume = 0.65;
      });

      const panel = document.createElement('div');
      panel.id = 'cinemaVolPanel';
      panel.setAttribute('role', 'group');
      panel.setAttribute('data-e2e', 'cinema-playback-panel-volume');
      panel.setAttribute('data-cinema-playback-panel', 'volume');
      panel.style.cssText =
        'position:absolute;left:50%;bottom:46px;transform:translateX(-50%);width:44px;height:168px;display:flex;align-items:center;justify-content:center;background:#222;';

      const box = document.createElement('div');
      box.style.cssText =
        'position:relative;display:flex;align-items:center;justify-content:center;width:28px;height:136px;';

      const range = document.createElement('input');
      range.id = 'cinemaVolRange';
      range.type = 'range';
      range.min = '0';
      range.max = '1';
      range.step = '0.01';
      range.value = String(video.volume);
      range.setAttribute('aria-label', 'Громкость');
      range.style.cssText =
        'width:136px;height:20px;margin:0;transform:rotate(-90deg);cursor:pointer;';

      // Эмулируем React onChange -> atom -> async useEffect (>400 мс после pointerup)
      // и параллельный прелоад другого <video> с loadedmetadata.
      range.addEventListener('input', () => {
        const next = Number(range.value);
        const bg = document.createElement('video');
        bg.dispatchEvent(new window.Event('loadedmetadata', { bubbles: true }));
        setTimeout(() => {
          video.volume = next;
        }, 420);
      });

      box.append(range);
      panel.append(box);
      volWrap.append(muteBtn, panel);
      row.append(volWrap);
      chrome.append(row);
      document.body.append(chrome);
    });

    const rangeBox = await site.locator('#cinemaVolRange').boundingBox();
    // Клик в нижнюю часть (~29 % от низа для rotate(-90deg)) и ожидание > 500 мс.
    await site.mouse.click(rangeBox.x + rangeBox.width / 2, rangeBox.y + rangeBox.height * 0.71);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const asyncVol = await site.evaluate(() => document.getElementById('site-vol-v1').volume);
    expect(asyncVol).toBeGreaterThan(0.15);
    expect(asyncVol).toBeLessThan(0.45);

    // Шаг 0.01 (пример 0.30 -> 0.29, где |delta| < 0.01 в float64) не теряется и не откатывается.
    const stepDownTarget = Math.round((asyncVol - 0.01) * 100) / 100;
    await site.locator('#cinemaVolRange').focus();
    await site.keyboard.press('ArrowDown');
    await new Promise((resolve) => setTimeout(resolve, 550));
    expect(await site.evaluate(() => document.getElementById('site-vol-v1').volume)).toBeCloseTo(
      stepDownTarget,
      2,
    );

    // Клик по кнопке динамика при снятии mute также принимается.
    const muteBox = await site.locator('#cinemaMuteBtn').boundingBox();
    await site.mouse.click(muteBox.x + muteBox.width / 2, muteBox.y + muteBox.height / 2);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(await site.evaluate(() => document.getElementById('site-vol-v1').volume)).toBeCloseTo(
      0.65,
      2,
    );

    // При активном Web Audio-графе (эквалайзер) ползунок сайта продолжает менять громкость.
    await page.evaluate(() => window.octo.cmd('playerEqualizer', 'speech'));
    await expect
      .poll(() => site.evaluate(() => window.__octoPlayer.status().graphs))
      .toBeGreaterThanOrEqual(1);

    await site.mouse.click(
      sliderBox.x + sliderBox.width / 2,
      sliderBox.y + sliderBox.height * 0.65,
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    const withGraph = await site.evaluate(() => {
      const v = document.getElementById('site-vol-v1');
      const ctx = window.__fakeAudioContexts?.[0];
      const outGain = ctx?.nodes?.find(
        (n) => n.kind === 'gain' && n.outputs.some((o) => o.kind === 'destination'),
      );
      return { vol: v.volume, gain: outGain ? outGain.gain.value : null };
    });
    expect(withGraph.vol).toBeCloseTo(0.35, 2);
    expect(withGraph.gain).toBeCloseTo(1, 2);

    // Возврат к ползунку панели приложения (даже к прежнему значению 0.8) снова перебивает сайт.
    await page.evaluate(() => window.octo.cmd('playerVolume', 0.8));
    await expect
      .poll(() =>
        site.evaluate(() => {
          const ctx = window.__fakeAudioContexts?.[0];
          const outGain = ctx?.nodes?.find(
            (n) => n.kind === 'gain' && n.outputs.some((o) => o.kind === 'destination'),
          );
          return outGain ? Math.round(outGain.gain.value * 100) / 100 : null;
        }),
      )
      .toBeCloseTo(0.8, 2);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('ползунок громкости внутри обёртки ProgressBar и глубокой вложенности работает без окна предыдущего клика', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-volume-nested-'));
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
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url() === 'about:blank',
      'страница сайта',
    );

    await expect.poll(() => site.evaluate(() => typeof window.__octoPlayer)).toBe('object');
    await page.evaluate(() => window.octo.cmd('playerVolume', 0.8));

    await site.evaluate(() => {
      const video = document.createElement('video');
      video.id = 'nested-vol-v';
      video.style.cssText = 'width: 320px; height: 568px;';
      document.body.append(video);
      video.dispatchEvent(new window.Event('play', { bubbles: true }));

      const wrap = document.createElement('div');
      wrap.className = 'DivProgressBarWrap';
      wrap.style.cssText = 'position:fixed;right:24px;bottom:24px;width:200px;height:200px;';

      const panel = document.createElement('div');
      panel.setAttribute('data-e2e', 'cinema-playback-panel-volume');
      panel.setAttribute('data-cinema-playback-panel', 'volume');
      panel.style.cssText =
        'position:relative;width:44px;height:160px;display:flex;align-items:center;justify-content:center;';

      let inner = panel;
      for (let i = 0; i < 10; i += 1) {
        const d = document.createElement('div');
        d.className = `layer-${i}`;
        d.style.cssText = 'display:flex;align-items:center;justify-content:center;';
        inner.append(d);
        inner = d;
      }

      const range = document.createElement('input');
      range.id = 'nestedVolRange';
      range.type = 'range';
      range.min = '0';
      range.max = '1';
      range.step = '0.01';
      range.value = '0.8';
      range.style.cssText =
        'width:136px;height:20px;margin:0;transform:rotate(-90deg);cursor:pointer;';
      range.addEventListener('input', () => {
        video.volume = Number(range.value);
      });
      inner.append(range);
      wrap.append(panel);
      document.body.append(wrap);
    });

    const box = await site.locator('#nestedVolRange').boundingBox();
    await site.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const vol = await site.evaluate(() => document.getElementById('nested-vol-v').volume);
    expect(vol).toBeGreaterThan(0.15);
    expect(vol).toBeLessThan(0.45);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
