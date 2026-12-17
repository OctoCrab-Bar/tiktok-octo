'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');
const { fitRect, rcasSharpness } = require('../src/main/upscale');

/**
 * Повышение чёткости видео на GPU (WebGL Catmull-Rom + RCAS).
 *
 * Математика раскладки кадра и кривой резкости проверяется unit-тестом без
 * Electron. В E2E используется локальный поток из canvas.captureStream(),
 * чтобы Chromium реально скомпилировал шейдеры, загрузил кадры в текстуру
 * и отрисовал оверлей без выхода в сеть.
 */

test('upscale: геометрия кадра (fitRect) и сила резкости (rcasSharpness)', () => {
  // contain: 16:9 внутри квадрата 400×400 — поля сверху и снизу, UV полный.
  const contain = fitRect(400, 400, 160, 90, 'contain');
  expect(contain.x).toBeCloseTo(0, 3);
  expect(contain.y).toBeCloseTo(87.5, 3);
  expect(contain.w).toBeCloseTo(400, 3);
  expect(contain.h).toBeCloseTo(225, 3);
  expect([contain.u0, contain.v0, contain.u1, contain.v1]).toEqual([0, 0, 1, 1]);

  // cover: 16:9 внутри 200×200 — заполняет весь бокс и обрезает края по U.
  const cover = fitRect(200, 200, 160, 90, 'cover');
  expect([cover.x, cover.y, cover.w, cover.h]).toEqual([0, 0, 200, 200]);
  expect(cover.u0).toBeGreaterThan(0.2);
  expect(cover.u1).toBeLessThan(0.8);
  expect(cover.u0 + cover.u1).toBeCloseTo(1, 5);
  expect([cover.v0, cover.v1]).toEqual([0, 1]);

  // fill: растягивает без обрезки.
  const fill = fitRect(300, 500, 160, 90, 'fill');
  expect(fill).toEqual({ x: 0, y: 0, w: 300, h: 500, u0: 0, v0: 0, u1: 1, v1: 1 });

  // scale-down и none: не увеличивают мелкое видео.
  const none = fitRect(400, 400, 100, 50, 'none');
  expect(none).toEqual({ x: 150, y: 175, w: 100, h: 50, u0: 0, v0: 0, u1: 1, v1: 1 });
  expect(fitRect(400, 400, 100, 50, 'scale-down')).toEqual(none);

  // Нулевые размеры не рисуем.
  expect(fitRect(0, 200, 160, 90, 'contain')).toBeNull();
  expect(fitRect(200, 200, 0, 90, 'contain')).toBeNull();

  // Кривая резкости RCAS: [0.85, 1.70].
  expect(rcasSharpness(0)).toBeCloseTo(0.85, 5);
  expect(rcasSharpness(50)).toBeCloseTo(1.275, 5);
  expect(rcasSharpness(100)).toBeCloseTo(1.7, 5);
  expect(rcasSharpness(-20)).toBeCloseTo(0.85, 5);
  expect(rcasSharpness(250)).toBeCloseTo(1.7, 5);
  expect(rcasSharpness('bad')).toBeCloseTo(0.85, 5);
});

async function waitForWindow(app, predicate) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('окно не появилось');
}

test('повышение чёткости: WebGL-оверлей, фильтры и сброс', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-upscale-'));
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
    const page = await waitForWindow(app, (candidate) => candidate.url().startsWith('file://'));
    const site = await waitForWindow(app, (candidate) => candidate.url() === 'about:blank');

    // Реальный локальный видеопоток внутри transform-контейнера с position: static
    // (как в ленте TikTok, где offsetParent указывает на чужой блок).
    await site.evaluate(async () => {
      const host = document.createElement('div');
      host.style.cssText = 'margin:40px 0 0 60px;transform:translate3d(0, 10px, 0);';
      const wrap = document.createElement('div');
      wrap.style.cssText = 'width:320px;height:180px;';
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = 160;
      srcCanvas.height = 90;
      const c2d = srcCanvas.getContext('2d');
      c2d.fillStyle = '#303030';
      c2d.fillRect(0, 0, 160, 90);
      // Размытый переход и тонкая полоса — как детали в сжатом 540p-потоке.
      const grad = c2d.createLinearGradient(76, 0, 84, 0);
      grad.addColorStop(0, '#303030');
      grad.addColorStop(1, '#d0d0d0');
      c2d.fillStyle = grad;
      c2d.fillRect(76, 0, 8, 90);
      c2d.fillStyle = '#d0d0d0';
      c2d.fillRect(84, 0, 76, 90);
      c2d.fillStyle = '#686868';
      c2d.fillRect(30, 0, 2, 90);

      const video = document.createElement('video');
      video.muted = true;
      video.autoplay = true;
      video.playsInline = true;
      video.style.cssText = 'width:320px;height:180px;display:block;object-fit:contain;';
      video.srcObject = srcCanvas.captureStream(15);
      wrap.append(video);
      host.append(wrap);
      document.body.append(host);
      window.__upscaleVideo = video;
      await video.play();
      await new Promise((resolve) => {
        if (video.readyState >= 2 && video.videoWidth > 0) return resolve();
        video.addEventListener('loadeddata', resolve, { once: true });
        setTimeout(resolve, 2000);
      });
    });

    // Открываем панель -> «Картинка» и включаем «Повышение чёткости».
    await page.evaluate(() => window.octo.cmd('panel'));
    await expect(page.locator('#panel')).toBeVisible();
    await page.click('[data-cat-head="picture"]');
    await expect(page.locator('#catPicture')).toBeVisible();
    await page.click('#rowUpscale');
    await expect(page.locator('#rowUpscale')).toHaveAttribute('aria-checked', 'true');

    // WebGL-canvas должен появиться прямо после <video> и стать видимым.
    await expect
      .poll(() =>
        site.evaluate(() => {
          const c = document.getElementById('octo-upscale');
          return c
            ? {
                afterVideo: c.previousElementSibling === window.__upscaleVideo,
                visibility: c.style.visibility,
                pointerEvents: c.style.pointerEvents,
                width: c.width,
                height: c.height,
                status: window.__octoPlayer?.status?.().upscale,
              }
            : null;
        }),
      )
      .toEqual({
        afterVideo: true,
        visibility: 'visible',
        pointerEvents: 'none',
        width: expect.any(Number),
        height: expect.any(Number),
        status: 'active',
      });

    await expect(page.locator('#upscaleNote')).toContainText('видеокарте', { timeout: 8000 });

    // Проверяем точное совпадение координат даже в transform-контейнере и
    // измеримое усиление как размытой границы, так и тонкой детали.
    const edge = await site.evaluate(() => {
      window.__octoPlayer.update({ upscale: true, sharpness: 0, upscaleSoftware: true });
      const glCanvas = document.getElementById('octo-upscale');
      const m = window.__octoPlayer.status().upscaleMetrics;
      const w = glCanvas.width;
      const h = glCanvas.height;
      const sample = (source) => {
        const probe = document.createElement('canvas');
        probe.width = w;
        probe.height = h;
        const ctx2d = probe.getContext('2d');
        ctx2d.drawImage(source, 0, 0, w, h);
        const row = ctx2d.getImageData(0, Math.floor(h / 2), w, 1).data;
        let maxSlope = 0;
        let thinPeak = 0;
        for (let x = 1; x < w; x += 1) {
          const diff = Math.abs(row[x * 4] - row[(x - 1) * 4]);
          if (diff > maxSlope) maxSlope = diff;
          if (x >= 50 && x <= 70 && row[x * 4] > thinPeak) thinPeak = row[x * 4];
        }
        return { left: row[10 * 4], right: row[(w - 10) * 4], maxSlope, thinPeak };
      };
      return { m, raw: sample(window.__upscaleVideo), up: sample(glCanvas) };
    });
    expect(edge.m.driftX).toBe(0);
    expect(edge.m.driftY).toBe(0);
    expect(edge.m.glErr).toBe(0);
    expect(edge.up.left).toBeLessThan(65);
    expect(edge.up.right).toBeGreaterThan(190);
    expect(edge.up.maxSlope).toBeGreaterThan(edge.raw.maxSlope * 1.4);
    expect(edge.up.thinPeak).toBeGreaterThan(edge.raw.thinPeak + 12);

    // Яркость переносится на canvas, а SVG-резкость при активном RCAS не дублируется.
    await page.evaluate(() => window.octo.cmd('picture', { brightness: 125, sharpness: 70 }));
    await expect
      .poll(() =>
        site.evaluate(() => ({
          videoFilter: window.__upscaleVideo.style.getPropertyValue('filter'),
          canvasFilter: document.getElementById('octo-upscale')?.style.getPropertyValue('filter'),
        })),
      )
      .toEqual({
        videoFilter: 'brightness(1.25)',
        canvasFilter: 'brightness(1.25)',
      });

    // Сценарий TikTok VOD Super-Resolution: сайт добавляет <tt-vod-sr-wrap>
    // поверх активного <video> и прячет сам <video> через opacity: 0, а рядом
    // есть закадровый preload-ролик и 50×50 decoy-видео с opacity: 0.001.
    // Оверлей #octo-upscale обязан остаться на активном ролике и встать ПОСЛЕ
    // <tt-vod-sr-wrap>, а не перескочить на предзагруженное видео.
    await site.evaluate(() => {
      const video = window.__upscaleVideo;
      const wrap = video.parentElement;
      wrap.style.position = 'relative';

      const sr = document.createElement('tt-vod-sr-wrap');
      sr.id = 'mock-sr-wrap';
      sr.style.cssText =
        'position:absolute;inset:0;display:block;pointer-events:none;background:#000;';
      wrap.append(sr);
      video.style.opacity = '0';

      const preload = document.createElement('video');
      preload.id = 'preload-video';
      preload.muted = true;
      preload.style.cssText =
        'position:absolute;left:0;top:2400px;width:320px;height:180px;display:block;';
      document.body.append(preload);

      const decoy = document.createElement('video');
      decoy.id = 'decoy-video';
      decoy.muted = true;
      decoy.style.cssText =
        'position:fixed;left:0;top:0;width:50px;height:50px;opacity:0.001;display:block;';
      document.body.append(decoy);
    });
    // Принудительно применяем фильтры, чтобы проверить перенос на <tt-vod-sr-wrap>.
    await page.evaluate(() => window.octo.cmd('picture', { brightness: 120, sharpness: 50 }));

    await expect
      .poll(() =>
        site.evaluate(() => {
          const video = window.__upscaleVideo;
          const sr = document.getElementById('mock-sr-wrap');
          const c = document.getElementById('octo-upscale');
          const m = window.__octoPlayer?.status?.().upscaleMetrics;
          if (!c || !sr) return null;
          const vb = video.getBoundingClientRect();
          const cx = vb.left + vb.width / 2;
          const cy = vb.top + vb.height / 2;
          c.style.setProperty('pointer-events', 'auto', 'important');
          sr.style.setProperty('pointer-events', 'auto', 'important');
          const hit = document.elementsFromPoint(cx, cy);
          const canvasIdx = hit.indexOf(c);
          const srIdx = hit.indexOf(sr);
          c.style.setProperty('pointer-events', 'none', 'important');
          sr.style.setProperty('pointer-events', 'none', 'important');
          return {
            sameParent: c.parentNode === video.parentNode,
            afterSr: c.previousElementSibling === sr,
            canvasAboveSr: canvasIdx >= 0 && srIdx >= 0 && canvasIdx < srIdx,
            metricsAfterSr: Boolean(m && m.afterSr),
            driftX: m ? m.driftX : -1,
            driftY: m ? m.driftY : -1,
            srFilter: sr.style.getPropertyValue('filter'),
            status: window.__octoPlayer?.status?.().upscale,
          };
        }),
      )
      .toEqual({
        sameParent: true,
        afterSr: true,
        canvasAboveSr: true,
        metricsAfterSr: true,
        driftX: 0,
        driftY: 0,
        srFilter: 'brightness(1.2)',
        status: 'active',
      });

    // Настройка сохранена в octo-state.json.
    await expect
      .poll(
        () =>
          JSON.parse(fs.readFileSync(path.join(userData, 'octo-state.json'), 'utf8')).player
            .upscale,
      )
      .toBe(true);

    // «Сбросить картинку» выключает повышение чёткости и убирает canvas.
    await page.evaluate(() => window.octo.cmd('pictureReset'));
    await expect(page.locator('#rowUpscale')).toHaveAttribute('aria-checked', 'false');
    await expect
      .poll(() => site.evaluate(() => document.getElementById('octo-upscale')))
      .toBeNull();
    await expect
      .poll(() =>
        site.evaluate(() =>
          document.getElementById('mock-sr-wrap')?.style.getPropertyValue('filter'),
        ),
      )
      .toBe('');
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
