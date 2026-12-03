'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Document Picture-in-Picture («Плавающий плеер» TikTok):
 * - окно не закрывается само сразу после requestWindow();
 * - хост-окно поверх всех с панелью doc-pip.html и дочерним WebContentsView;
 * - закрытие крестиком, кнопкой «Вернуться к окну» или из страницы вызывает
 *   pagehide и возвращает плеер в основную страницу;
 * - навигация внутри PiP-окна ограничена hardening.js;
 * - blur главного окна при открытом плавающем плеере не ставит видео на паузу.
 */

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

const DOC_PIP_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>TikTok</title>
<style>body{margin:0;background:#000;color:#fff}</style></head><body>
<div id="host">
  <div id="player" data-testid="player">
    <video id="v" width="320" height="180"></video>
    <audio id="bg-audio"></audio>
  </div>
</div>
<button id="openPip" type="button">Плавающий плеер</button>
<script>
window.__pagehideCount = 0;
window.__lastError = '';
window.__pauseCalls = 0;
const audio = document.getElementById('bg-audio');
const origPause = audio.pause.bind(audio);
audio.pause = () => {
  window.__pauseCalls += 1;
  return origPause();
};
document.getElementById('openPip').addEventListener('click', async () => {
  window.__lastError = '';
  try {
    const pipWin = await window.documentPictureInPicture.requestWindow({ width: 340, height: 560 });
    const player = document.getElementById('player');
    pipWin.document.body.appendChild(player);
    pipWin.addEventListener('pagehide', () => {
      window.__pagehideCount += 1;
      document.getElementById('host').appendChild(player);
    });
  } catch (err) {
    window.__lastError = String(err && err.message ? err.message : err);
  }
});
</script></body></html>`;

test('Document PiP: открытие, возврат, закрытие, hardening и pauseOnBlur', async () => {
  test.setTimeout(60_000);
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(DOC_PIP_PAGE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/foryou`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-doc-pip-'));
  fs.writeFileSync(
    path.join(userData, 'octo-state.json'),
    JSON.stringify({ player: { pauseOnBlur: true } }),
  );

  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
    });
    await app.firstWindow();
    const site = await waitForWindow(app, (c) => c.url().startsWith(url), 'страница сайта');

    // 1. Открываем Document PiP кликом пользователя и ждём 600 мс — окно остаётся живым.
    await site.click('#openPip');
    const pipChrome = await waitForWindow(
      app,
      (c) => c.url().includes('doc-pip.html'),
      'шапка плавающего плеера',
    );
    await site.waitForTimeout(600);

    const openState = await site.evaluate(() => ({
      err: window.__lastError,
      hasWindow: Boolean(window.documentPictureInPicture?.window),
      inHost: Boolean(document.querySelector('#host #player')),
      inPip: Boolean(window.documentPictureInPicture?.window?.document?.querySelector('#player')),
    }));
    expect(openState).toEqual({ err: '', hasWindow: true, inHost: false, inPip: true });

    const hostWindowInfo = await app.evaluate(({ BrowserWindow }) => {
      const pipWin = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('doc-pip.html'),
      );
      if (!pipWin) return null;
      const child = pipWin.contentView.children[0];
      return {
        visible: pipWin.isVisible(),
        alwaysOnTop: pipWin.isAlwaysOnTop(),
        childCount: pipWin.contentView.children.length,
        childBounds: child ? child.getBounds() : null,
      };
    });
    expect(hostWindowInfo).toBeTruthy();
    expect(hostWindowInfo.visible).toBe(true);
    expect(hostWindowInfo.alwaysOnTop).toBe(true);
    expect(hostWindowInfo.childCount).toBe(1);
    expect(hostWindowInfo.childBounds.y).toBe(38);
    expect(hostWindowInfo.childBounds.width).toBe(360);
    expect(hostWindowInfo.childBounds.height).toBe(640);

    // 5a. Попытка уйти на сторонний домен в окне PiP блокируется hardening.js.
    await site.evaluate(() => {
      try {
        window.documentPictureInPicture.window.location.href = 'https://evil.example/';
      } catch {
        /* заблокировано */
      }
    });
    await site.waitForTimeout(250);
    const guestUrl = await app.evaluate(({ BrowserWindow }) => {
      const pipWin = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('doc-pip.html'),
      );
      return pipWin?.contentView?.children?.[0]?.webContents?.getURL() || '';
    });
    expect(guestUrl).toBe('about:blank');

    // 5b. Потеря фокуса главного окна не ставит медиа на паузу, пока плавающий плеер открыт.
    await app.evaluate(({ BrowserWindow }) => {
      const mainWin = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      mainWin?.emit('blur');
    });
    await site.waitForTimeout(200);
    expect(await site.evaluate(() => window.__pauseCalls)).toBe(0);

    // 2. Закрытие крестиком в шапке плавающего окна вызывает pagehide и возвращает плеер.
    await pipChrome.click('[data-win-act="close"]');
    await expect
      .poll(() =>
        site.evaluate(() => ({
          pagehide: window.__pagehideCount,
          hasWindow: Boolean(window.documentPictureInPicture?.window),
          inHost: Boolean(document.querySelector('#host #player')),
        })),
      )
      .toEqual({ pagehide: 1, hasWindow: false, inHost: true });
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some((w) =>
            w.webContents.getURL().includes('doc-pip.html'),
          ),
        ),
      )
      .toBe(false);

    // После закрытия плавающего плеера blur главного окна снова ставит на паузу.
    await app.evaluate(({ BrowserWindow }) => {
      const mainWin = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      mainWin?.emit('blur');
    });
    await expect.poll(() => site.evaluate(() => window.__pauseCalls)).toBeGreaterThan(0);

    // 3. Повторное открытие и программное закрытие со стороны сайта (pipWin.close()).
    await site.click('#openPip');
    await waitForWindow(app, (c) => c.url().includes('doc-pip.html'), 'повторный PiP');
    await site.evaluate(() => {
      window.documentPictureInPicture.window.close();
    });
    await expect
      .poll(() =>
        site.evaluate(() => ({
          pagehide: window.__pagehideCount,
          hasWindow: Boolean(window.documentPictureInPicture?.window),
          inHost: Boolean(document.querySelector('#host #player')),
        })),
      )
      .toEqual({ pagehide: 2, hasWindow: false, inHost: true });
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some((w) =>
            w.webContents.getURL().includes('doc-pip.html'),
          ),
        ),
      )
      .toBe(false);

    // 4. Повторное открытие и кнопка «Вернуться к окну» (#btnReturn).
    await site.click('#openPip');
    const pipChromeReturn = await waitForWindow(
      app,
      (c) => c.url().includes('doc-pip.html'),
      'PiP для возврата',
    );
    await pipChromeReturn.click('#btnReturn');
    await expect
      .poll(() =>
        site.evaluate(() => ({
          pagehide: window.__pagehideCount,
          hasWindow: Boolean(window.documentPictureInPicture?.window),
          inHost: Boolean(document.querySelector('#host #player')),
        })),
      )
      .toEqual({ pagehide: 3, hasWindow: false, inHost: true });
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) => {
          const hasPip = BrowserWindow.getAllWindows().some((w) =>
            w.webContents.getURL().includes('doc-pip.html'),
          );
          const mainWin = BrowserWindow.getAllWindows().find((w) =>
            w.webContents.getURL().endsWith('/index.html'),
          );
          return { hasPip, mainVisible: Boolean(mainWin?.isVisible()) };
        }),
      )
      .toEqual({ hasPip: false, mainVisible: true });
  } finally {
    await app?.close().catch(() => {});
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
