'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

/**
 * Material Design 3 для всего сайта TikTok:
 * проверяем на локальной странице с разметкой основных разделов сайта
 * (навигация, шапка, поиск, вкладки, кнопки, карточки, комментарии, чат,
 * модалка, подфрейм и динамический shadow root), устойчивость при SPA-переходе,
 * переключение светлой/тёмной палитры и мгновенный возврат к обычному виду
 * через настройки.
 */

const MOCK_SITE = `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <title>TikTok MD3 Test</title>
    <style>
      :root {
        --tux-colorBGPrimary: #ffffff;
        --tux-colorPrimary: #fe2c55;
      }
      body {
        margin: 0;
        background: #ffffff;
        color: #161823;
        font-family: system-ui, sans-serif;
      }
      .DivHeaderContainer {
        display: flex;
        align-items: center;
        gap: 12px;
        height: 60px;
        padding: 0 16px;
        background: #ffffff;
      }
      .DivSideNavContainer {
        width: 220px;
        padding: 12px;
        background: #ffffff;
      }
      .DivSideNavScroll {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .DivNavItem {
        display: block;
        padding: 10px 14px;
        background: transparent;
        color: #161823;
        border-radius: 4px;
      }
      .DivNavItem--Interactive {
        background: #252525;
      }
      .ObfuscatedFollowBtn {
        background: #fe2c55;
        color: #ffffff;
        border: 0;
        padding: 6px 14px;
      }
      .ObfuscatedSwitch {
        width: 40px;
        height: 22px;
        background: #25f4ee;
      }
      .ObfuscatedSwitchOff {
        width: 40px;
        height: 22px;
        background: rgb(28, 128, 134);
      }
      .SearchForm {
        display: flex;
        align-items: center;
        padding: 6px 12px;
        background: #f1f1f2;
        border-radius: 4px;
      }
      .SearchForm input {
        border: 0;
        background: transparent;
      }
      .TUXButton--primary {
        padding: 8px 18px;
        background: #fe2c55;
        color: #ffffff;
        border: 0;
        border-radius: 4px;
      }
      .TUXButton--secondary {
        padding: 8px 18px;
        background: #f1f1f2;
        color: #161823;
        border: 0;
        border-radius: 4px;
      }
      .PlayOverlay {
        position: relative;
        width: 120px;
        height: 120px;
        background: transparent;
        border: 0;
      }
      .DivTabItem {
        padding: 8px 16px;
        background: transparent;
        color: #555;
        border: 0;
        border-radius: 0;
      }
      .DivModalContainer {
        padding: 20px;
        background: #ffffff;
        border-radius: 8px;
      }
      .DivConversationItem {
        padding: 10px;
        border-radius: 4px;
      }
    </style>
  </head>
  <body>
    <header class="DivHeaderContainer" id="siteHeader">
      <form class="SearchForm" action="/search" id="searchBox" data-e2e="search-box">
        <input id="searchInput" value="octo" />
        <button type="submit" data-e2e="search-button">Поиск</button>
      </form>
      <div role="tooltip" id="siteTooltip"><span id="siteTooltipText" style="color: var(--tux-colorTextPrimary)">Подсказка</span></div>
      <button type="button" class="TUXButton--primary" id="btnLogin" data-e2e="top-login-button">
        Войти
      </button>
      <button type="button" class="TUXButton--secondary" id="btnEdit" data-e2e="edit-profile-button">
        Профиль
      </button>
    </header>

    <aside class="DivSideNavContainer" id="sideNav">
      <div class="DivSideNavScroll" id="sideNavScroll" style="background: #000000">
        <div role="button" class="DivNavItemWrapper" id="nestedNavWrapper">
          <a href="/foryou" class="DivNavItem IsActive" data-e2e="nav-foryou" aria-current="page" id="navForYou">
            <svg width="20" height="20" viewBox="0 0 20 20"><path id="homeIconPath" fill="#FE2C55" d="M2 10h16" /></svg>
            <span>Рекомендации</span>
          </a>
        </div>
        <div class="TUXTooltip-reference" id="tooltipWrapper">
          <a href="/following" class="DivNavItem DivNavItem--Interactive" data-e2e="nav-following" id="navFollowing">
            <span>Подписки</span>
            <sup data-e2e="inbox-badge" id="navBadge"><span id="navBadgeText" style="color: #ffffff;">16</span></sup>
          </a>
        </div>
        <div class="NavRowOuter" id="spanNavRow">
          <span class="TUXTooltip-reference" id="spanTooltipRef">
            <a href="/friends" class="DivNavItem" data-e2e="nav-friends" id="navFriends">
              <span>Друзья</span>
            </a>
          </span>
        </div>
        <div class="NavRowOuter" id="nestedControlNavRow" style="height: 44px; padding-bottom: 4px;">
          <span class="TUXTooltip-reference" id="nestedControlTooltipRef">
            <a href="/live" class="DivNavItem" data-e2e="nav-live" id="navLive">
              <div role="button">Трансляция</div>
            </a>
          </span>
        </div>
        <button type="submit" class="TUXButton--primary" id="showMoreBtn">Показать все</button>
        <div class="DivLoginContainer" id="sideLoginWrap">
          <button type="button" data-e2e="nav-login-button" id="sideLoginBtn">Войти</button>
        </div>
      </div>
    </aside>

    <div class="DivMoreContainer" id="moreDrawer" style="position: fixed; left: 72px; top: 12px; width: 320px; height: 420px; background: rgba(0, 0, 0, 0.85);">
      <div class="MoreDrawerItem" id="moreDrawerItem"><a href="/settings">Настройки</a></div>
      <button type="button" class="TUXCard" id="moreDrawerBtn" style="border: 1px solid #444; box-shadow: 0 2px 6px #000;">Русский</button>
    </div>

    <main id="main-content-homepage_hot">
      <div id="profileTabBar" style="background: #000000; width: 640px; height: 48px;">
        <div role="tablist" id="profileTabs">
          <button type="button" role="tab" class="DivTabItem IsActive" aria-selected="true" id="tabVideos">
            Видео
          </button>
          <button type="button" role="tab" class="DivTabItem" aria-selected="false" id="tabLiked">
            Понравившиеся
          </button>
        </div>
      </div>

      <button type="button" class="ObfuscatedFollowBtn" id="obfFollow">Подписаться</button>
      <div role="switch" aria-checked="false" class="ObfuscatedSwitch" id="obfSwitch"></div>
      <div role="switch" aria-checked="false" class="ObfuscatedSwitchOff" id="obfSwitchOff"></div>
      <div class="TUXTooltip-reference" id="likeTooltipWrapper">
        <button type="button" class="ButtonActionItem" id="likeActionBtn">
          <span data-e2e="like-icon" id="likeIconCircle"><svg width="20" height="20"></svg></span>
          <strong data-e2e="like-count" id="likeCount">21.9K</strong>
        </button>
      </div>
      <button type="button" class="PlayerActionCustom" id="commentActionBtn">
        <div id="commentIconWrap" style="width: 40px; height: 40px">
          <svg data-e2e="comment-icon" width="20" height="20"></svg>
        </div>
        <strong data-e2e="comment-count">318</strong>
      </button>
      <button type="button" class="ButtonActionItem" id="directSvgActionBtn">
        <svg id="directActionSvg" data-e2e="share-icon" width="24" height="24"></svg>
        <strong data-e2e="share-count">12</strong>
      </button>
      <div class="DivPlayerControls">
        <div id="playerAutoScrollPill" style="width: 36px; height: 20px; background: rgb(25, 85, 88);"></div>
      </div>
      <button type="button" class="PlayOverlay" id="playOverlay">play</button>
      <button type="button" data-e2e="feed-navigation-next" id="feedNext">↓</button>
      <div class="DivVideoCard" id="videoCard">Карточка</div>
      <div class="DivRecommendList" id="feedSlide" style="position: relative; width: 560px; height: 420px; display: flex;">
        <div class="DivBasicPlayerWrapper" id="feedPlayerWrap" style="width: 380px; height: 360px; background: rgb(18, 18, 18);">
          <video id="feedVideo" style="width: 300px; height: 300px;"></video>
        </div>
        <div class="ActionBar" id="feedActions" style="width: 60px;">
          <button type="button" data-e2e="like-icon">L</button>
          <button type="button" data-e2e="comment-icon">C</button>
        </div>
      </div>
      <div class="DivItemContainerV2" id="theaterSlide" style="position: relative; width: 920px; height: 420px;">
        <div class="DivBasicPlayerWrapper" id="theaterPlayerWrap" style="width: 100%; height: 100%; background: rgb(18, 18, 18);">
          <video id="theaterVideo" style="width: 100%; height: 100%;"></video>
        </div>
        <div class="OverlayAll" id="theaterOverlay" style="position: absolute; inset: 0;">
          <div class="DivAuthor" data-e2e="video-author-uniqueid" id="theaterAuthor" style="position: absolute; left: 16px; bottom: 56px;">kksush</div>
          <div class="DivBottomControls" id="theaterControls" style="position: absolute; left: 0; right: 0; bottom: 0;">00:04 / 00:25</div>
          <div class="ActionBar" id="theaterActions" style="position: absolute; right: 16px; bottom: 68px; width: 64px;">
            <button type="button" data-e2e="like-icon">L</button>
            <button type="button" data-e2e="comment-icon">C</button>
          </div>
        </div>
      </div>
      <button type="submit" data-e2e="comment-post" id="commentPostBtn">Опубликовать</button>
      <div class="DivConversationItem Active" id="chatRow">Диалог</div>
      <div role="dialog" class="DivModalContainer" id="siteModal">
        Диалог сайта
        <div id="codeFieldOuter" style="background: rgba(255, 255, 255, 0.12); border-radius: 9999px; height: 44px; padding: 0 12px;">
          <input id="codeFieldInput" placeholder="Код" />
        </div>
        <button type="button" id="resendBtn" style="color: rgb(156, 52, 76); background: transparent;">Отправить код заново</button>
        <button type="submit" id="nextDisabledBtn" disabled style="background: rgba(254, 44, 85, 0.34); color: rgba(255, 255, 255, 0.5);">Далее</button>
      </div>

      <iframe
        id="studioFrame"
        srcdoc="<!doctype html><html><body style='background:#fff'><button class='TUXButton--primary' id='frameBtn'>Опубликовать</button></body></html>"
      ></iframe>

      <div id="shadowHost"></div>
    </main>
  </body>
</html>`;

async function waitForWindow(app, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = app.windows().find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`окно не появилось: ${label}`);
}

test('MD3 дизайн для всего сайта: все элементы, SPA, светлая/тёмная тема и возврат в настройках', async () => {
  test.setTimeout(90_000);
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(MOCK_SITE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-md3-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: url,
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
      (candidate) => candidate.url().startsWith(url),
      'страница сайта',
    );

    // 1. MD3 включён по умолчанию и красит весь сайт в тёмную MD3-палитру.
    await expect
      .poll(() =>
        page.evaluate(() => ({
          navBorder: getComputedStyle(document.querySelector('.nav')).borderTopWidth,
          pillBorder: getComputedStyle(document.querySelector('.page-pill')).borderTopWidth,
          winBorder: getComputedStyle(document.querySelector('.win-controls')).borderTopWidth,
        })),
      )
      .toEqual({ navBorder: '0px', pillBorder: '0px', winBorder: '0px' });

    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-octo-md3')))
      .toBe('dark');

    await expect
      .poll(() =>
        site.evaluate(() => ({
          bodyBg: getComputedStyle(document.body).backgroundColor,
          tuxPrimary: getComputedStyle(document.documentElement)
            .getPropertyValue('--tux-colorPrimary')
            .trim(),
          sideNavDisplay: getComputedStyle(document.getElementById('sideNav')).display,
          likeWrapperBg: getComputedStyle(document.getElementById('likeTooltipWrapper'))
            .backgroundColor,
          likeBtnBg: getComputedStyle(document.getElementById('likeActionBtn')).backgroundColor,
          likeCircleBg: getComputedStyle(document.getElementById('likeIconCircle')).backgroundColor,
          likeCountColor: getComputedStyle(document.getElementById('likeCount')).color,
          obfFollowBg: getComputedStyle(document.getElementById('obfFollow')).backgroundColor,
          obfSwitchBg: getComputedStyle(document.getElementById('obfSwitch')).backgroundColor,
          obfSwitchOffBg: getComputedStyle(document.getElementById('obfSwitchOff')).backgroundColor,
          commentCircleBg: getComputedStyle(document.getElementById('commentIconWrap'))
            .backgroundColor,
          directSvgCircleBg: getComputedStyle(document.getElementById('directActionSvg'))
            .backgroundColor,
          playerAutoScrollBg: getComputedStyle(document.getElementById('playerAutoScrollPill'))
            .backgroundColor,
          moreDrawerBg: getComputedStyle(document.getElementById('moreDrawer')).backgroundColor,
          moreDrawerRadius: getComputedStyle(document.getElementById('moreDrawer'))
            .borderTopLeftRadius,
          moreDrawerItemBg: getComputedStyle(document.getElementById('moreDrawerItem'))
            .backgroundColor,
          moreDrawerItemShadow: getComputedStyle(document.getElementById('moreDrawerItem'))
            .boxShadow,
          moreDrawerBtnBg: getComputedStyle(document.getElementById('moreDrawerBtn'))
            .backgroundColor,
          moreDrawerBtnShadow: getComputedStyle(document.getElementById('moreDrawerBtn')).boxShadow,
          searchRadius: getComputedStyle(document.getElementById('searchBox')).borderTopLeftRadius,
          searchShadow: getComputedStyle(document.getElementById('searchBox')).boxShadow,
          loginBg: getComputedStyle(document.getElementById('btnLogin')).backgroundColor,
          loginRadius: getComputedStyle(document.getElementById('btnLogin')).borderTopLeftRadius,
          loginInnerRadius: getComputedStyle(document.getElementById('btnLogin'))
            .borderTopRightRadius,
          editBg: getComputedStyle(document.getElementById('btnEdit')).backgroundColor,
          editInnerRadius: getComputedStyle(document.getElementById('btnEdit')).borderTopLeftRadius,
          tabColor: getComputedStyle(document.getElementById('tabVideos')).color,
          tabRadius: getComputedStyle(document.getElementById('tabVideos')).borderTopLeftRadius,
          tabBarBg: getComputedStyle(document.getElementById('profileTabBar')).backgroundColor,
          tabBarRadius: getComputedStyle(document.getElementById('profileTabBar'))
            .borderTopLeftRadius,
          searchInputBg: getComputedStyle(document.getElementById('searchInput')).backgroundColor,
          commentPostBg: getComputedStyle(document.getElementById('commentPostBtn'))
            .backgroundColor,
          commentPostColor: getComputedStyle(document.getElementById('commentPostBtn')).color,
          modalBg: getComputedStyle(document.getElementById('siteModal')).backgroundColor,
          modalRadius: getComputedStyle(document.getElementById('siteModal')).borderTopLeftRadius,
          codeOuterRadius: getComputedStyle(document.getElementById('codeFieldOuter'))
            .borderTopLeftRadius,
          codeInnerBg: getComputedStyle(document.getElementById('codeFieldInput')).backgroundColor,
          codeInnerRadius: getComputedStyle(document.getElementById('codeFieldInput'))
            .borderTopLeftRadius,
          resendColor: getComputedStyle(document.getElementById('resendBtn')).color,
          nextDisabledBg: getComputedStyle(document.getElementById('nextDisabledBtn'))
            .backgroundColor,
          playOverlayBg: getComputedStyle(document.getElementById('playOverlay')).backgroundColor,
          feedNextRadius: getComputedStyle(document.getElementById('feedNext')).borderTopLeftRadius,
          cardRadius: getComputedStyle(document.getElementById('videoCard')).borderTopLeftRadius,
        })),
      )
      .toEqual({
        bodyBg: 'rgb(25, 22, 36)', // #191624
        tuxPrimary: '#8c84a9',
        sideNavDisplay: 'none', // нативное левое меню TikTok полностью скрыто
        likeWrapperBg: 'rgba(0, 0, 0, 0)',
        likeBtnBg: 'rgba(0, 0, 0, 0)',
        likeCircleBg: 'rgba(0, 0, 0, 0)', // без лишнего круга вокруг иконки
        likeCountColor: 'rgb(255, 255, 255)', // чёткий белый счётчик под иконкой
        obfFollowBg: 'rgb(140, 132, 169)', // #8c84a9 — перекрашенный розовый TikTok
        obfSwitchBg: 'rgb(140, 132, 169)', // #8c84a9 — перекрашенный бирюзовый свитч
        obfSwitchOffBg: 'rgb(76, 69, 102)', // #4c4566 — приглушённый свитч выключен
        commentCircleBg: 'rgba(0, 0, 0, 0)',
        directSvgCircleBg: 'rgba(0, 0, 0, 0)',
        playerAutoScrollBg: 'rgb(76, 69, 102)', // #4c4566 — приглушённый свитч в плеере
        moreDrawerBg: 'rgb(43, 38, 61)', // #2b263d — панель «Ещё» непрозрачная в стиле MD3 Expressive
        moreDrawerRadius: '16px',
        moreDrawerItemBg: 'rgba(0, 0, 0, 0)', // внутренние элементы панели без рамок и фона
        moreDrawerItemShadow: 'none',
        moreDrawerBtnBg: 'rgba(0, 0, 0, 0)',
        moreDrawerBtnShadow: 'none',
        searchRadius: '14px',
        searchShadow: 'none',
        loginBg: 'rgb(140, 132, 169)', // #8c84a9
        loginRadius: '24px',
        loginInnerRadius: '6px', // соединённый край пары кнопок в шапке
        editBg: 'rgb(86, 78, 112)', // #564e70
        editInnerRadius: '6px',
        tabColor: 'rgb(197, 189, 219)', // #c5bddb
        tabRadius: '12px',
        tabBarBg: expect.not.stringMatching(/^rgb\(0,\s*0,\s*0\)$/),
        tabBarRadius: '0px',
        searchInputBg: 'rgba(0, 0, 0, 0)',
        commentPostBg: 'rgba(0, 0, 0, 0)',
        commentPostColor: 'rgb(197, 189, 219)',
        modalBg: 'rgb(62, 56, 84)', // #3e3854
        modalRadius: '20px',
        codeOuterRadius: '14px',
        codeInnerBg: 'rgba(0, 0, 0, 0)',
        codeInnerRadius: '0px',
        resendColor: 'rgb(140, 132, 169)',
        nextDisabledBg: expect.not.stringMatching(/254|156|140/),
        playOverlayBg: 'rgba(0, 0, 0, 0)',
        feedNextRadius: '14px',
        cardRadius: '14px',
      });

    await site.evaluate(() => {
      // 2.6. Шторка «Уведомления» с фильтрующими чипами не обрезается
      // и оформляется отдельными MD3-чипами.
      const notif = document.createElement('div');
      notif.id = 'notifDrawer';
      notif.style.cssText =
        'position:fixed;left:72px;top:12px;width:280px;height:420px;padding:16px;background:#161823;';
      notif.innerHTML = `
        <h2 style="margin:0 0 12px;">Уведомления</h2>
        <div id="notifChips" style="display:flex;flex-wrap:wrap;gap:6px;">
          <button type="button" id="notifChipAll" aria-pressed="true" style="padding:6px 12px;background:#fff;color:#161823;">Вся активность</button>
          <button type="button" id="notifChipLikes" style="padding:6px 12px;background:#2f2f2f;color:#fff;">Лайки</button>
          <button type="button" id="notifChipComments" style="padding:6px 12px;background:#2f2f2f;color:#fff;">Комментарии</button>
          <button type="button" id="notifChipMentions" style="padding:6px 12px;background:#2f2f2f;color:#fff;">Упоминания и отметки</button>
          <button type="button" id="notifChipFollowers" style="padding:6px 12px;background:#2f2f2f;color:#fff;">Подписчики</button>
        </div>
      `;
      document.body.appendChild(notif);
    });
    await expect
      .poll(() =>
        site.evaluate(() => {
          const bar = document.getElementById('notifChips');
          const all = document.getElementById('notifChipAll');
          const followers = document.getElementById('notifChipFollowers');
          return {
            drawerSurface: document
              .getElementById('notifDrawer')
              ?.getAttribute('data-octo-md3-surface'),
            barSurface: bar?.getAttribute('data-octo-md3-surface'),
            barOverflow: bar ? getComputedStyle(bar).overflow : '',
            barRadius: bar ? getComputedStyle(bar).borderTopLeftRadius : '',
            allSurface: all?.getAttribute('data-octo-md3-surface'),
            allBg: all ? getComputedStyle(all).backgroundColor : '',
            allRadius: all ? getComputedStyle(all).borderTopLeftRadius : '',
            followersSurface: followers?.getAttribute('data-octo-md3-surface'),
            followersBg: followers ? getComputedStyle(followers).backgroundColor : '',
            followersRadius: followers ? getComputedStyle(followers).borderTopLeftRadius : '',
          };
        }),
      )
      .toEqual({
        drawerSurface: 'drawer',
        barSurface: 'chip-bar',
        barOverflow: 'visible',
        barRadius: '0px',
        allSurface: 'chip-active',
        allBg: 'rgb(86, 78, 112)', // #564e70 — active secondary-container
        allRadius: '24px',
        followersSurface: 'chip',
        followersBg: 'rgb(62, 56, 84)', // #3e3854 — surface-container-high (видимая пилюля)
        followersRadius: '24px',
      });
    await site.evaluate(() => document.getElementById('notifDrawer')?.remove());

    // 2. Подфрейм и динамический Shadow DOM тоже получают MD3-стили.
    await expect
      .poll(() =>
        site.evaluate(() => {
          const doc = document.getElementById('studioFrame')?.contentDocument;
          const btn = doc?.getElementById('frameBtn');
          return btn ? getComputedStyle(btn).backgroundColor : '';
        }),
      )
      .toBe('rgb(140, 132, 169)');

    await site.evaluate(() => {
      const host = document.getElementById('shadowHost');
      const root = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = '.TUXButton--primary { background: #fe2c55; }';
      const btn = document.createElement('button');
      btn.id = 'shadowBtn';
      btn.className = 'TUXButton--primary';
      btn.textContent = 'Shadow MD3';
      root.append(style, btn);
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const root = document.getElementById('shadowHost')?.shadowRoot;
          const btn = root?.getElementById('shadowBtn');
          return btn ? getComputedStyle(btn).backgroundColor : '';
        }),
      )
      .toBe('rgb(140, 132, 169)');

    // 3. SPA-переход (pushState), динамическое переключение свитча и попытка сайта стереть атрибут.
    await site.evaluate(() => {
      window.history.pushState({}, '', '/explore');
      document.documentElement.removeAttribute('data-octo-md3');
      document.getElementById('obfSwitchOff').setAttribute('aria-checked', 'true');
    });
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-octo-md3')))
      .toBe('dark');
    await expect
      .poll(() =>
        site.evaluate(
          () => getComputedStyle(document.getElementById('obfSwitchOff')).backgroundColor,
        ),
      )
      .toBe('rgb(140, 132, 169)');
    await expect
      .poll(() => site.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .toBe('rgb(25, 22, 36)');

    // 4. Выключение в настройках («Косметика») сразу возвращает обычный вид TikTok.
    await page.click('#btnPanel');
    await page.locator('[data-cat-head="cosmetics"]').click();
    const md3Switch = page.locator('#panelCosmetics [data-cosmetic="md3-design"]');
    await expect(md3Switch).toHaveAttribute('aria-checked', 'true');
    await md3Switch.click();
    await expect(md3Switch).toHaveAttribute('aria-checked', 'false');

    await expect
      .poll(() => site.evaluate(() => document.documentElement.hasAttribute('data-octo-md3')))
      .toBe(false);
    await expect
      .poll(() =>
        site.evaluate(() => ({
          loginBg: getComputedStyle(document.getElementById('btnLogin')).backgroundColor,
          loginRadius: getComputedStyle(document.getElementById('btnLogin')).borderTopLeftRadius,
          tuxPrimary: getComputedStyle(document.documentElement)
            .getPropertyValue('--tux-colorPrimary')
            .trim(),
          shadowBtnBg: getComputedStyle(
            document.getElementById('shadowHost').shadowRoot.getElementById('shadowBtn'),
          ).backgroundColor,
        })),
      )
      .toEqual({
        loginBg: 'rgb(254, 44, 85)', // #fe2c55 — исходный TikTok
        loginRadius: '4px',
        tuxPrimary: '#fe2c55',
        shadowBtnBg: 'rgb(254, 44, 85)', // #fe2c55 — исходная кнопка в shadow root
      });

    // 5. Повторное включение возвращает MD3, а светлая тема TikTok (переключатель
    // «Тёмная тема везде») переводит сайт на светлую палитру, не меняя оболочку.
    await md3Switch.click();
    await expect(md3Switch).toHaveAttribute('aria-checked', 'true');
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-octo-md3')))
      .toBe('dark');

    await page.evaluate(() => window.octo.cmd('cosmetic', 'dark-theme'));
    await expect
      .poll(async () => {
        try {
          return await site.evaluate(() => document.documentElement.getAttribute('data-octo-md3'));
        } catch {
          return '';
        }
      })
      .toBe('light');
    await expect
      .poll(async () => {
        try {
          return await site.evaluate(() => ({
            bodyBg: getComputedStyle(document.body).backgroundColor,
            loginBg: getComputedStyle(document.getElementById('btnLogin')).backgroundColor,
            likeCountColor: getComputedStyle(document.getElementById('likeCount')).color,
            tooltipTextColor: getComputedStyle(document.getElementById('siteTooltipText')).color,
          }));
        } catch {
          return null;
        }
      })
      .toEqual({
        bodyBg: 'rgb(246, 241, 248)', // #f6f1f8
        loginBg: 'rgb(86, 77, 116)', // #564d74
        likeCountColor: 'rgb(40, 35, 56)', // #282338
        tooltipTextColor: 'rgb(221, 210, 224)', // #ddd2e0
      });

    // Смена палитры обновляет токены как в оболочке, так и на сайте без перезагрузки.
    await page.click('[data-theme-palette="teal-lagoon"]');
    await expect
      .poll(() =>
        site.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--octo-md-primary').trim(),
        ),
      )
      .not.toBe('#564d74');
    await page.click('[data-theme-palette="octo-lavender"]');
    await expect
      .poll(() =>
        site.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--octo-md-primary').trim(),
        ),
      )
      .toBe('#564d74');

    // 6. Видео не перекрыто фоном EXPRESSIVE_BG, оверлей автора/управления не ломается.
    await expect
      .poll(() =>
        site.evaluate(() => ({
          wrapBgImg: getComputedStyle(document.getElementById('feedPlayerWrap')).backgroundImage,
          theaterAuthorLeft: getComputedStyle(document.getElementById('theaterAuthor')).left,
        })),
      )
      .toEqual({
        wrapBgImg: 'none',
        theaterAuthorLeft: '16px',
      });

    // 7. Страница сообщений (/messages с iframe Business Suite): пустая левая
    // колонка и заглушка 💬 скрываются, iframe занимает всю ширину, а белые
    // шапки, активный диалог, кнопки и тёмный текст перекрашиваются в MD3.
    await page.evaluate(() => window.octo.cmd('cosmetic', 'dark-theme'));
    await expect
      .poll(async () => {
        try {
          return await site.evaluate(() => document.documentElement.getAttribute('data-octo-md3'));
        } catch {
          return '';
        }
      })
      .toBe('dark');

    // AMOLED-режим делает фон сайта чисто чёрным без декоративных фигур и перезагрузки.
    await page.click('#rowThemeAmoled');
    await expect
      .poll(() =>
        site.evaluate(() => document.documentElement.getAttribute('data-octo-md3-amoled')),
      )
      .toBe('true');
    await expect
      .poll(() =>
        site.evaluate(() => ({
          bodyBg: getComputedStyle(document.body).backgroundColor,
          bodyBgImg: getComputedStyle(document.body).backgroundImage,
          surface: getComputedStyle(document.documentElement)
            .getPropertyValue('--octo-md-surface')
            .trim(),
        })),
      )
      .toEqual({
        bodyBg: 'rgb(0, 0, 0)',
        bodyBgImg: 'none',
        surface: '#000000',
      });
    await page.click('#rowThemeAmoled');
    await expect
      .poll(() =>
        site.evaluate(() => document.documentElement.getAttribute('data-octo-md3-amoled')),
      )
      .toBeNull();
    await expect
      .poll(() =>
        site.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--octo-md-surface').trim(),
        ),
      )
      .toBe('#191624');

    await page.click('#btnPanel');

    // 6.5. Нижняя панель плеера, прогресс-бар, переключатель автопрокрутки, кнопка «•••»
    // и соединённые стрелки навигации не выцветают и не перекрывают видеокарточку.
    await site.evaluate(() => {
      const stage = document.getElementById('feedSlide');
      const card = document.getElementById('feedPlayerWrap');
      stage.style.width = '760px';
      card.style.position = 'relative';
      card.style.width = '480px';
      card.style.height = '420px';

      const barWrap = document.createElement('div');
      barWrap.id = 'feedBarWrap';
      barWrap.style.cssText = 'position:absolute;left:0;right:0;bottom:0;opacity:0.35;';

      const seekBar = document.createElement('div');
      seekBar.id = 'feedSeekBar';
      seekBar.setAttribute('role', 'slider');
      seekBar.style.cssText = 'position:relative;width:100%;height:6px;opacity:0.35;';
      const seekFill = document.createElement('div');
      seekFill.id = 'feedSeekFill';
      seekFill.style.cssText = 'width:25%;height:100%;background:rgba(255,255,255,0.2);';
      seekBar.appendChild(seekFill);

      const ctrlRow = document.createElement('div');
      ctrlRow.id = 'feedCtrlRow';
      ctrlRow.style.cssText =
        'display:flex;align-items:center;gap:10px;height:40px;padding:0 12px;opacity:0.35;';
      const timeSpan = document.createElement('span');
      timeSpan.id = 'feedTime';
      timeSpan.textContent = '00:03 / 00:14';
      timeSpan.style.color = 'rgba(255,255,255,0.34)';
      const autoLabel = document.createElement('div');
      autoLabel.className = 'AutoScrollBox';
      const autoPill = document.createElement('div');
      autoPill.id = 'feedAutoPill';
      autoPill.style.cssText = 'width:34px;height:18px;background:rgba(255,255,255,0.2);';
      const autoKnob = document.createElement('div');
      autoKnob.style.cssText = 'width:12px;height:12px;';
      autoPill.appendChild(autoKnob);
      autoLabel.appendChild(autoPill);
      const speedBtn = document.createElement('button');
      speedBtn.type = 'button';
      speedBtn.id = 'feedSpeedBtn';
      speedBtn.textContent = '1.0x';
      ctrlRow.append(timeSpan, autoLabel, speedBtn);
      barWrap.append(seekBar, ctrlRow);
      card.appendChild(barWrap);

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.id = 'feedMoreBtn';
      moreBtn.setAttribute('data-e2e', 'feed-more-button');
      moreBtn.style.cssText = 'width:40px;height:40px;opacity:0.35;background:rgba(0,0,0,0.4);';
      moreBtn.innerHTML =
        '<svg width="20" height="20"><circle cx="5" cy="10" r="1.5" fill="rgba(255,255,255,0.35)"></circle><circle cx="10" cy="10" r="1.5" fill="rgba(255,255,255,0.35)"></circle><circle cx="15" cy="10" r="1.5" fill="rgba(255,255,255,0.35)"></circle></svg>';
      document.getElementById('feedActions').appendChild(moreBtn);

      const navGroup = document.createElement('div');
      navGroup.id = 'feedNavGroup';
      navGroup.className = 'DivFeedNavigation';
      navGroup.style.cssText =
        'position:absolute;right:12px;top:16px;width:44px;display:flex;flex-direction:column;gap:8px;';
      const navUp = document.createElement('button');
      navUp.type = 'button';
      navUp.id = 'feedNavUp';
      navUp.setAttribute('data-e2e', 'feed-navigation-prev');
      navUp.style.cssText = 'width:44px;height:44px;';
      const navDown = document.createElement('button');
      navDown.type = 'button';
      navDown.id = 'feedNavDown';
      navDown.setAttribute('data-e2e', 'feed-navigation-next');
      navDown.style.cssText = 'width:44px;height:44px;';
      navGroup.append(navUp, navDown);
      stage.appendChild(navGroup);
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          wrapOpacity: getComputedStyle(document.getElementById('feedBarWrap')).opacity,
          ctrlSurface: document.getElementById('feedCtrlRow').getAttribute('data-octo-md3-surface'),
          ctrlOpacity: getComputedStyle(document.getElementById('feedCtrlRow')).opacity,
          ctrlBg: getComputedStyle(document.getElementById('feedCtrlRow')).backgroundColor,
          ctrlBorderTop: getComputedStyle(document.getElementById('feedCtrlRow')).borderTopWidth,
          timeColor: getComputedStyle(document.getElementById('feedTime')).color,
          seekFillBg: getComputedStyle(document.getElementById('feedSeekFill')).backgroundColor,
          autoPillBg: getComputedStyle(document.getElementById('feedAutoPill')).backgroundColor,
          moreBg: getComputedStyle(document.getElementById('feedMoreBtn')).backgroundColor,
          moreRadius: getComputedStyle(document.getElementById('feedMoreBtn')).borderTopLeftRadius,
          moreOpacity: getComputedStyle(document.getElementById('feedMoreBtn')).opacity,
          navUpTopRadius: getComputedStyle(document.getElementById('feedNavUp'))
            .borderTopLeftRadius,
          navUpBottomRadius: getComputedStyle(document.getElementById('feedNavUp'))
            .borderBottomLeftRadius,
          navDownTopRadius: getComputedStyle(document.getElementById('feedNavDown'))
            .borderTopLeftRadius,
          navDownBottomRadius: getComputedStyle(document.getElementById('feedNavDown'))
            .borderBottomLeftRadius,
        })),
      )
      .toEqual({
        wrapOpacity: '1',
        ctrlSurface: 'player-controls',
        ctrlOpacity: '1',
        ctrlBg: 'rgba(0, 0, 0, 0)',
        ctrlBorderTop: '0px',
        timeColor: 'rgb(221, 210, 224)', // #ddd2e0 — без тусклого серого текста
        seekFillBg: 'rgb(140, 132, 169)', // #8c84a9 — акцентный прогресс
        autoPillBg: 'rgb(76, 69, 102)', // #4c4566 — MD3 switch-off для серого тоггла
        moreBg: 'rgb(62, 56, 84)', // #3e3854 — тональная кнопка «•••»
        moreRadius: '24px',
        moreOpacity: '1',
        navUpTopRadius: '20px',
        navUpBottomRadius: '6px',
        navDownTopRadius: '6px',
        navDownBottomRadius: '20px',
      });

    await expect(site.locator('#feedSeekBar .octo-md3-seek-canvas')).toBeVisible();

    // И внешний полноширинный seekbar (вне DivVideoWrapper) тоже получает волновой canvas.
    await site.evaluate(() => {
      const stage = document.getElementById('feedSlide');
      const outerSeek = document.createElement('div');
      outerSeek.id = 'outerSeekBar';
      outerSeek.className = 'DivSeekBar-outer';
      outerSeek.style.cssText = 'position:relative;width:480px;height:4px;';
      const bg = document.createElement('div');
      bg.className = 'DivSeekBarBackground';
      bg.style.cssText = 'width:100%;height:100%;';
      const prog = document.createElement('div');
      prog.className = 'DivSeekBarProgress';
      prog.style.cssText = 'width:100%;height:100%;transform:translateX(-60%);';
      const dot = document.createElement('div');
      dot.className = 'DivSeekBarCircle';
      dot.style.cssText = 'width:10px;height:10px;';
      outerSeek.append(bg, prog, dot);
      stage.appendChild(outerSeek);
    });
    await expect(site.locator('#outerSeekBar')).toHaveAttribute('data-octo-md3-seek-wave', '1');
    await expect(site.locator('#outerSeekBar .octo-md3-seek-canvas')).toBeVisible();

    // Полноширинный fill (width: 100% без translateX) не перебивает реальный прогресс <video>.
    await site.evaluate(() => {
      const fullStage = document.createElement('div');
      fullStage.id = 'fullFillStage';
      fullStage.style.cssText = 'position:fixed;left:16px;top:16px;width:480px;z-index:50;';
      const v = document.createElement('video');
      v.style.cssText = 'width:480px;height:200px;display:block;';
      Object.defineProperty(v, 'duration', { value: 10, configurable: true });
      Object.defineProperty(v, 'currentTime', { value: 4, configurable: true });
      Object.defineProperty(v, 'paused', { value: false, configurable: true });

      const fullWrap = document.createElement('div');
      fullWrap.id = 'fullFillSeekBar';
      fullWrap.className = 'DivSeekBar-outer';
      fullWrap.style.cssText = 'position:relative;width:480px;height:4px;';
      const bg = document.createElement('div');
      bg.className = 'DivSeekBarBackground';
      bg.style.cssText = 'width:100%;height:100%;';
      const prog = document.createElement('div');
      prog.className = 'DivSeekBarProgress';
      prog.style.cssText = 'width:100%;height:100%;';
      fullWrap.append(bg, prog);
      fullStage.append(v, fullWrap);
      document.body.appendChild(fullStage);
    });
    await expect(site.locator('#fullFillSeekBar .octo-md3-seek-canvas')).toBeVisible();
    await expect
      .poll(() =>
        site.evaluate(() => {
          const canvas = document.querySelector('#fullFillSeekBar .octo-md3-seek-canvas');
          if (!canvas || !canvas.width || !canvas.height) return null;
          const ctx = canvas.getContext('2d');
          const dpr = Math.max(1, window.devicePixelRatio || 1);
          const midY = Math.round(10 * dpr);
          const midRow = ctx.getImageData(0, midY, canvas.width, 1).data;
          const x80 = Math.round(canvas.width * 0.8);
          const peakBand = ctx.getImageData(
            Math.round(canvas.width * 0.15),
            0,
            Math.round(canvas.width * 0.2),
            Math.round(7 * dpr),
          ).data;
          let hasWavePeak = false;
          for (let i = 3; i < peakBand.length; i += 4) {
            if (peakBand[i] > 40) {
              hasWavePeak = true;
              break;
            }
          }
          // Пилюля-бегунок (40% ширины, высота 14px -> верх на y=3px) должна быть около 40%, а не у правого края.
          const pillNear40 = ctx.getImageData(
            Math.round(canvas.width * 0.37),
            Math.round(3 * dpr),
            Math.round(canvas.width * 0.06),
            Math.round(3 * dpr),
          ).data;
          let hasPillAt40 = false;
          for (let i = 3; i < pillNear40.length; i += 4) {
            if (pillNear40[i] > 40) {
              hasPillAt40 = true;
              break;
            }
          }
          return {
            hasMidPixel: midRow[x80 * 4 + 3] > 0,
            hasWavePeak,
            hasPillAt40,
          };
        }),
      )
      .toEqual({ hasMidPixel: true, hasWavePeak: true, hasPillAt40: true });

    await site.evaluate(() => {
      document.body.innerHTML = `
        <div class="DivBodyContainer" style="display:flex;width:100vw;height:100vh;">
          <div class="DivEmptyLeft" id="emptyLeftCol" style="width:320px;height:100%;"></div>
          <div class="DivChatMain" id="emptyChatPlaceholder" style="width:240px;height:100%;">
            <svg width="48" height="48" viewBox="0 0 24 24"></svg>
          </div>
          <iframe
            id="bsFrame"
            src="about:blank"
            style="width:600px;height:100%;border:0;"
          ></iframe>
        </div>
      `;
      const frame = document.getElementById('bsFrame');
      frame.setAttribute('src', 'about:blank#business-suite/messages');
      const doc = frame.contentDocument;
      doc.open();
      doc.write(`<!doctype html><html><body style="margin:0;background:#ffffff;">
        <div id="root">
          <div id="bsOuter" style="background:#f7f8fd;min-height:100vh;">
            <div id="bsTopBar" style="height:56px;background:#ffffff;display:flex;align-items:center;">
              <svg id="bsLogo" width="90" height="24"><path id="bsLogoPath" fill="#161823" d="M0 0h20v20H0z"/></svg>
            </div>
            <div id="bsSubBar" style="height:48px;background:#ffffff;display:flex;align-items:center;">
              <span id="bsTitle" style="color:#161823;">Сообщения</span>
              <span class="unread-count" id="bsHeaderBadge" style="background:#fe2c55;color:#fff;width:20px;height:20px;">9</span>
            </div>
            <div style="display:flex;">
              <div class="SessionList" id="bsList" style="width:280px;">
                <div class="SessionItem" id="bsActiveRow" style="background:#ffffff;padding:12px;">
                  <span id="bsActiveName" style="color:#161823;">unnamed user</span>
                </div>
                <div class="SessionItem" id="bsOtherRow" style="padding:12px;">
                  <span>qwartt</span>
                  <span class="unread-count" id="bsRowBadge" style="background:#fe2c55;color:#fff;width:18px;height:18px;">2</span>
                </div>
              </div>
              <div class="ChatDetail" id="bsThread" style="flex:1;padding:16px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <span id="bsPeerName" style="color:#161823;">unnamed user</span>
                  <button type="button" id="bsContactBtn" style="background:#ffffff;color:#161823;padding:8px 14px;">Создать контактные данные</button>
                </div>
                <div id="bsComposerWrap" style="margin-top:24px;padding:8px;">
                  <div id="bsComposer" contenteditable="true" style="color:#161823;"></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </body></html>`);
      doc.close();
      window.history.pushState({}, '', '/messages');
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          emptyDisplay: getComputedStyle(document.getElementById('emptyLeftCol')).display,
          placeholderDisplay: getComputedStyle(document.getElementById('emptyChatPlaceholder'))
            .display,
          frameLeft: Math.round(document.getElementById('bsFrame').getBoundingClientRect().left),
          frameWidth: Math.round(document.getElementById('bsFrame').getBoundingClientRect().width),
          winWidth: window.innerWidth,
        })),
      )
      .toEqual({
        emptyDisplay: 'none',
        placeholderDisplay: 'none',
        frameLeft: 0,
        frameWidth: expect.any(Number),
        winWidth: expect.any(Number),
      });
    const layoutInfo = await site.evaluate(() => ({
      frameWidth: Math.round(document.getElementById('bsFrame').getBoundingClientRect().width),
      winWidth: window.innerWidth,
    }));
    expect(layoutInfo.frameWidth).toBeGreaterThanOrEqual(layoutInfo.winWidth - 2);

    // Повторные сканирования после DOM-мутаций не должны сбрасывать layout (без мигания).
    await site.evaluate(() => {
      const marker = document.createElement('div');
      marker.id = 'lateMutation';
      document.body.appendChild(marker);
    });
    await new Promise((resolve) => setTimeout(resolve, 450));
    const stableLayout = await site.evaluate(() => ({
      emptyDisplay: getComputedStyle(document.getElementById('emptyLeftCol')).display,
      placeholderDisplay: getComputedStyle(document.getElementById('emptyChatPlaceholder')).display,
      frameLeft: Math.round(document.getElementById('bsFrame').getBoundingClientRect().left),
    }));
    expect(stableLayout).toEqual({
      emptyDisplay: 'none',
      placeholderDisplay: 'none',
      frameLeft: 0,
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const doc = document.getElementById('bsFrame')?.contentDocument;
          if (!doc) return null;
          return {
            topBarBg: getComputedStyle(doc.getElementById('bsTopBar')).backgroundColor,
            subBarBg: getComputedStyle(doc.getElementById('bsSubBar')).backgroundColor,
            outerBg: getComputedStyle(doc.getElementById('bsOuter')).backgroundColor,
            logoFill: getComputedStyle(doc.getElementById('bsLogoPath')).fill,
            activeRowBg: getComputedStyle(doc.getElementById('bsActiveRow')).backgroundColor,
            activeNameColor: getComputedStyle(doc.getElementById('bsActiveName')).color,
            peerNameColor: getComputedStyle(doc.getElementById('bsPeerName')).color,
            contactBtnBg: getComputedStyle(doc.getElementById('bsContactBtn')).backgroundColor,
            contactBtnColor: getComputedStyle(doc.getElementById('bsContactBtn')).color,
            composerBg: getComputedStyle(doc.getElementById('bsComposerWrap')).backgroundColor,
            composerColor: getComputedStyle(doc.getElementById('bsComposer')).color,
            rowBadgeBg: getComputedStyle(doc.getElementById('bsRowBadge')).backgroundColor,
          };
        }),
      )
      .toEqual({
        topBarBg: 'rgb(33, 29, 48)', // #211d30 — шапка Business Suite в MD3
        subBarBg: 'rgb(33, 29, 48)', // #211d30 — подшапка «Сообщения» в MD3
        outerBg: 'rgba(0, 0, 0, 0)', // белая подложка стала прозрачной над #191624
        logoFill: 'rgb(221, 210, 224)', // #ddd2e0 — тёмный логотип виден на тёмной шапке
        activeRowBg: 'rgb(86, 78, 112)', // #564e70 — выбранный диалог без белого фона
        activeNameColor: 'rgb(221, 210, 224)', // #ddd2e0 — читаемый текст на #564e70
        peerNameColor: 'rgb(221, 210, 224)', // #ddd2e0 — имя собеседника в шапке диалога
        contactBtnBg: 'rgb(86, 78, 112)', // #564e70 — тональная кнопка MD3 вместо белой
        contactBtnColor: 'rgb(221, 210, 224)', // #ddd2e0
        composerBg: 'rgb(62, 56, 84)', // #3e3854 — поле ввода сообщения
        composerColor: 'rgb(221, 210, 224)', // #ddd2e0 — читаемый ввод в поле
        rowBadgeBg: 'rgb(140, 132, 169)', // #8c84a9 — бейдж непрочитанных в MD3
      });

    // 7.5. Прямая страница /business-suite/messages: узкое левое меню (~145 px), вложенная
    // белая шапка и выпадающее меню профиля не остаются белыми или с чёрным текстом.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="bsApp" style="min-height:100vh;">
          <div id="bsDeepWrap" style="background:#ffffff;">
            <div>
              <div>
                <div id="bsMainHeader" style="height:56px;background:#ffffff;display:flex;align-items:center;padding:0 16px;">
                  <svg id="bsMainLogo" width="90" height="24"><path id="bsMainLogoPath" fill="#161823" d="M0 0h20v20H0z"/></svg>
                </div>
              </div>
            </div>
          </div>
          <div role="menu" id="bsProfileMenu" style="position:fixed;right:12px;top:56px;width:220px;padding:8px;">
            <a role="menuitem" id="bsMenuItem" style="display:flex;align-items:center;gap:8px;padding:8px;">
              <svg width="16" height="16"><path id="bsMenuIcon" fill="#161823" d="M0 0h16v16H0z"/></svg>
              <span id="bsMenuText" style="color:#161823;">Смотреть профиль</span>
            </a>
          </div>
          <div style="display:flex;min-height:calc(100vh - 56px);">
            <div id="bsLeftMenu" style="width:145px;background:#ffffff;padding:12px;">
              <div style="color:#161823;">Главная страница</div>
            </div>
            <div class="SessionList" id="bsInboxCol" style="flex:1;padding:12px;">
              <div>Диалог</div>
            </div>
          </div>
        </div>
      `;
      window.history.pushState({}, '', '/business-suite/messages');
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          menuDisplay: getComputedStyle(document.getElementById('bsLeftMenu')).display,
          menuBg: getComputedStyle(document.getElementById('bsLeftMenu')).backgroundColor,
          headerBg: getComputedStyle(document.getElementById('bsMainHeader')).backgroundColor,
          headerLogoFill: getComputedStyle(document.getElementById('bsMainLogoPath')).fill,
          dropdownTextColor: getComputedStyle(document.getElementById('bsMenuText')).color,
          dropdownIconFill: getComputedStyle(document.getElementById('bsMenuIcon')).fill,
        })),
      )
      .toEqual({
        menuDisplay: 'block',
        menuBg: 'rgb(33, 29, 48)',
        headerBg: 'rgb(33, 29, 48)',
        headerLogoFill: 'rgb(221, 210, 224)',
        dropdownTextColor: 'rgb(221, 210, 224)',
        dropdownIconFill: 'rgb(221, 210, 224)',
      });

    // 8. Страница трансляций (/live и /@user/live, стек live_new + TUX v2):
    // левый сайдбар без DivSideNavContainer, сцена, плашка Recharge и правый чат
    // получают токены и поверхности выбранной MD3-палитры.
    await site.evaluate(() => {
      document.documentElement.setAttribute('data-tux-color-scheme', 'dark');
      const liveCss = document.createElement('style');
      liveCss.id = 'mockLiveCss';
      liveCss.textContent = `
        [data-tux-color-scheme="dark"] {
          --bg-base: #000000;
          --bg-primary: #121212;
          --bg-input: rgba(255, 255, 255, 0.12);
          --ui-shape-primary: #fe2c55;
          --tux-v2-color-live-revenue-recharge-shape-1: #392f25;
          --tux-v2-color-ui-shape-primary: #fe2c55;
        }
        .live-side-bg { background: var(--bg-base); }
        .live-chat-bg { background: rgb(15, 15, 15); }
        .live-recharge-box { background: var(--tux-v2-color-live-revenue-recharge-shape-1); }
        .live-heart-btn { background: var(--tux-v2-color-ui-shape-primary); }
      `;
      document.head.appendChild(liveCss);

      document.body.innerHTML = `
        <div id="liveApp" style="display:flex;width:100vw;height:100vh;">
          <aside id="liveSideNav" class="live-side-bg" style="width:220px;height:100%;padding:12px;display:flex;flex-direction:column;gap:4px;">
            <a href="/" data-e2e="tiktok-logo" style="height:42px;">Logo</a>
            <button type="button" id="liveSearchBtn" class="TUXButton--secondary" style="height:36px;">Поиск</button>
            <a href="/foryou" id="liveNavForYou" class="TUXButton--secondary" style="height:36px;">Рекомендации</a>
            <a href="/explore" id="liveNavExplore" class="TUXButton--secondary" style="height:36px;">Смотреть</a>
            <a href="/live" id="liveNavLive" class="TUXButton--secondary" style="height:36px;">Трансляция</a>
            <a href="/@me" id="liveNavProfile" data-e2e="nav-profile" class="TUXButton--secondary DivUserLink" style="height:36px;">
              <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="24" height="24" alt="" />
              <span>Профиль</span>
            </a>
            <button type="button" id="liveCoinsBtn" class="TUXButton--primary" style="margin-top:24px;height:40px;">Приобрести Монеты</button>
            <a href="/@pilaman/live" id="liveCreatorRow" style="display:flex;align-items:center;gap:8px;height:44px;padding:6px;">
              <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="28" height="28" alt="" />
              <span>pilaman</span>
            </a>
          </aside>
          <div class="live-room-container" id="liveRoom" style="flex:1;display:flex;height:100%;">
            <div data-e2e="live-room-content" id="liveStage" style="flex:1;position:relative;height:100%;background:#121212;">
              <div class="live-recharge-box" id="liveRechargeBar" style="position:absolute;left:16px;right:16px;bottom:16px;height:64px;display:flex;align-items:center;justify-content:space-between;padding:0 12px;">
                <span>Подарки отправляются ведущим</span>
                <button type="button" id="liveRechargeBtn">Recharge</button>
              </div>
            </div>
            <div id="liveChatCol" style="width:320px;height:100%;display:flex;flex-direction:column;">
              <div id="liveChatHeader" class="live-chat-bg" style="height:48px;padding:12px;">Зрители</div>
              <div id="liveChatBody" class="live-chat-bg" style="flex:1;padding:12px;">Загрузка...</div>
              <div id="liveChatFooter" class="live-chat-bg" style="height:60px;display:flex;align-items:center;gap:8px;padding:8px;">
                <div id="liveChatInputWrap" style="flex:1;background:var(--bg-input);padding:6px 10px;">
                  <input id="liveChatInput" placeholder="Загрузка..." style="width:100%;" />
                </div>
                <div id="liveHeartBtn" class="live-heart-btn" style="width:36px;height:36px;">♥</div>
              </div>
            </div>
          </div>
        </div>
      `;
      window.history.pushState({}, '', '/@pilaman/live');
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          sideDisplay: getComputedStyle(document.getElementById('liveSideNav')).display,
          rechargeToken: getComputedStyle(document.documentElement)
            .getPropertyValue('--tux-v2-color-live-revenue-recharge-shape-1')
            .trim(),
          rechargeBg: getComputedStyle(document.getElementById('liveRechargeBar')).backgroundColor,
          chatSurface: document
            .getElementById('liveChatCol')
            ?.getAttribute('data-octo-md3-surface'),
          chatBg: getComputedStyle(document.getElementById('liveChatCol')).backgroundColor,
          chatPaneBg: getComputedStyle(document.getElementById('liveChatBody')).backgroundColor,
          chatInputSurface: document
            .getElementById('liveChatInputWrap')
            ?.getAttribute('data-octo-md3-surface'),
          chatInputBg: getComputedStyle(document.getElementById('liveChatInputWrap'))
            .backgroundColor,
          heartBg: getComputedStyle(document.getElementById('liveHeartBtn')).backgroundColor,
        })),
      )
      .toEqual({
        sideDisplay: 'none', // нативное левое меню трансляции тоже полностью скрыто
        rechargeToken: '#3e3854',
        rechargeBg: 'rgb(43, 38, 61)', // #2b263d — донатная панель вместо #392f25
        chatSurface: 'live-chat',
        chatBg: 'rgb(33, 29, 48)', // #211d30 — правый чат трансляции в MD3
        chatPaneBg: 'rgba(0, 0, 0, 0)', // внутренние обёртки #0f0f0f не перекрывают фон MD3
        chatInputSurface: 'live-chat-input',
        chatInputBg: 'rgb(62, 56, 84)', // #3e3854 — поле ввода в чате трансляции
        heartBg: 'rgb(140, 132, 169)', // #8c84a9 — кнопка лайка в чате перекрашена в primary
      });

    // Повторные сканы после мутаций в чате трансляции не сбрасывают live-chat-pane
    // и не открывают заново скрытое нативное меню слева (#liveSideNav без DivSideNavContainer).
    await site.evaluate(() => {
      const msg = document.createElement('div');
      msg.textContent = 'ping';
      document.getElementById('liveChatBody')?.appendChild(msg);
      window.__octoNativeNavHide?.scan?.();
      window.__octoMd3?.rescan?.();
    });
    await site.waitForTimeout(300);
    await site.evaluate(() => {
      const msg2 = document.createElement('div');
      msg2.textContent = 'pong';
      document.getElementById('liveChatBody')?.appendChild(msg2);
      window.__octoNativeNavHide?.scan?.();
      window.__octoMd3?.rescan?.();
    });
    await expect
      .poll(async () => {
        await site.waitForTimeout(250);
        return site.evaluate(() => {
          const nav = document.getElementById('liveSideNav');
          return {
            paneSurface: document
              .getElementById('liveChatBody')
              ?.getAttribute('data-octo-md3-surface'),
            paneBg: getComputedStyle(document.getElementById('liveChatBody')).backgroundColor,
            sideDisplay: getComputedStyle(nav).display,
            sideNativeMark: nav?.getAttribute('data-octo-native-sidenav'),
          };
        });
      })
      .toEqual({
        paneSurface: 'live-chat-pane',
        paneBg: 'rgba(0, 0, 0, 0)',
        sideDisplay: 'none',
        sideNativeMark: '1',
      });

    // Если на скрытом #liveSideNav также стояла поверхность sidenav (от md3-site),
    // повторный скан не снимает ни data-octo-md3-surface="sidenav", ни data-octo-native-sidenav="1".
    await site.evaluate(() => {
      const nav = document.getElementById('liveSideNav');
      nav?.setAttribute('data-octo-md3-surface', 'sidenav');
      const msg3 = document.createElement('div');
      msg3.textContent = 'stay-hidden';
      document.getElementById('liveChatBody')?.appendChild(msg3);
      window.__octoNativeNavHide?.scan?.();
      window.__octoMd3?.rescan?.();
    });
    await expect
      .poll(async () => {
        await site.waitForTimeout(250);
        return site.evaluate(() => {
          const nav = document.getElementById('liveSideNav');
          return {
            sideDisplay: getComputedStyle(nav).display,
            sideSurface: nav?.getAttribute('data-octo-md3-surface'),
            sideNativeMark: nav?.getAttribute('data-octo-native-sidenav'),
          };
        });
      })
      .toEqual({
        sideDisplay: 'none',
        sideSurface: 'sidenav',
        sideNativeMark: '1',
      });

    // 9. Поверхность page не мигает между сканами, а плеер без DivBasicPlayerWrapper
    // (например, превью эфира в ленте) получает непрозрачный video-stage.
    await site.evaluate(() => {
      const host = document.createElement('div');
      host.id = 'main-content-homepage_hot';
      host.style.cssText = 'position:relative;width:960px;height:640px;';
      const pageInner = document.createElement('div');
      pageInner.id = 'pageWrapStable';
      pageInner.style.cssText = 'width:100%;height:100%;background:rgb(18, 18, 18);';
      const liveWrap = document.createElement('div');
      liveWrap.className = 'DivLiveContainer';
      liveWrap.style.cssText = 'width:520px;height:320px;';
      const livePlayer = document.createElement('div');
      livePlayer.id = 'liveFeedStage';
      livePlayer.className = 'LivePlayerBox';
      livePlayer.style.cssText = 'width:480px;height:270px;';
      const liveVideo = document.createElement('video');
      liveVideo.id = 'liveFeedVideo';
      liveVideo.style.cssText = 'width:480px;height:270px;';
      livePlayer.appendChild(liveVideo);
      liveWrap.appendChild(livePlayer);
      pageInner.appendChild(liveWrap);
      host.appendChild(pageInner);
      document.body.appendChild(host);
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          pageSurface: document
            .getElementById('pageWrapStable')
            ?.getAttribute('data-octo-md3-surface'),
          stageSurface: document
            .getElementById('liveFeedStage')
            ?.getAttribute('data-octo-md3-surface'),
          stageBg: getComputedStyle(document.getElementById('liveFeedStage')).backgroundColor,
        })),
      )
      .toEqual({
        pageSurface: 'page',
        stageSurface: 'video-stage',
        stageBg: 'rgb(19, 16, 28)', // #13101c — surface-dim под видео эфира в ленте
      });

    // Повторные мутации DOM не сбрасывают surface="page" (нет цикла мигания фигур).
    const stableAfterMutations = await site.evaluate(async () => {
      const el = document.getElementById('pageWrapStable');
      const seen = [];
      for (let i = 0; i < 3; i += 1) {
        const probe = document.createElement('div');
        el.appendChild(probe);
        await new Promise((resolve) => setTimeout(resolve, 450));
        seen.push(el.getAttribute('data-octo-md3-surface'));
        probe.remove();
      }
      return seen;
    });
    expect(stableAfterMutations).toEqual(['page', 'page', 'page']);
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('MD3 скин сайта: переходы учитывают системную настройку «Уменьшить движение»', async () => {
  test.setTimeout(60_000);
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(MOCK_SITE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-md3-motion-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: url,
      },
    });

    await app.firstWindow();
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith(url),
      'страница сайта',
    );
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-octo-md3')))
      .toBe('dark');

    await site.evaluate(() => {
      const root = document.getElementById('shadowHost').attachShadow({ mode: 'open' });
      const btn = document.createElement('button');
      btn.id = 'shadowBtn';
      btn.className = 'TUXButton--primary';
      btn.textContent = 'Shadow MD3';
      root.append(btn);
    });

    // Длительности переходов скина: кнопка, подфрейм и shadow root.
    const durations = () =>
      site.evaluate(() => {
        const frameBtn = document
          .getElementById('studioFrame')
          ?.contentDocument?.getElementById('frameBtn');
        const shadowBtn = document
          .getElementById('shadowHost')
          .shadowRoot?.getElementById('shadowBtn');
        const of = (el) => (el ? getComputedStyle(el).transitionDuration : '');
        return {
          button: of(document.getElementById('btnLogin')),
          frame: of(frameBtn),
          shadow: of(shadowBtn),
        };
      });

    // 1. Без настройки скин анимирует смену цвета и формы, как раньше.
    await expect.poll(durations).toEqual({
      button: '0.16s, 0.22s, 0.16s, 0.16s, 0.16s',
      frame: '0.16s, 0.22s, 0.16s, 0.16s, 0.16s',
      shadow: '0.16s, 0.22s, 0.16s, 0.16s, 0.16s',
    });

    // 2. «Уменьшить движение» обнуляет все переходы скина, включая подфреймы и shadow root.
    await site.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(durations).toEqual({
      button: '0s, 0s, 0s, 0s, 0s',
      frame: '0s, 0s, 0s, 0s, 0s',
      shadow: '0s, 0s, 0s, 0s, 0s',
    });

    // 3. Возврат настройки возвращает переходы без перезагрузки страницы.
    await site.emulateMedia({ reducedMotion: 'no-preference' });
    await expect
      .poll(async () => (await durations()).button)
      .toBe('0.16s, 0.22s, 0.16s, 0.16s, 0.16s');
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

const JOINED_SITE = `<!doctype html><html lang="ru"><meta charset="utf-8"><title>MD3</title>
<style>body{font-family:system-ui;padding:32px}section{display:flex;gap:48px;align-items:flex-start}.group{display:flex;gap:4px}.vertical{flex-direction:column}button{height:44px;min-width:120px;padding:0 20px}</style>
<section><div class="group" id="horizontal"><button class="TUXButton--secondary">Назад</button><button class="TUXButton--secondary">Сохранить</button><button class="TUXButton--secondary">Далее</button></div>
<div class="group vertical" id="vertical"><button class="TUXButton--secondary">Создать</button><button class="TUXButton--secondary">Изменить</button><button class="TUXButton--secondary">Отменить</button></div></section></html>`;

test('MD3 соединённые кнопки: определение групп и углы в покое и при наведении', async () => {
  test.setTimeout(60_000);
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(JOINED_SITE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-md3-joined-'));
  let app;
  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
    });
    await app.firstWindow();
    const site = await waitForWindow(app, (candidate) => candidate.url().startsWith(url), 'кнопки');
    const buttons = site.locator('.group > button');
    // Атрибуты выставляет настоящий observer скина по геометрии, не тест.
    await expect
      .poll(() =>
        buttons.evaluateAll((els) => els.map((el) => el.getAttribute('data-octo-md3-btn'))),
      )
      .toEqual(['h-first', 'h-mid', 'h-last', 'v-first', 'v-mid', 'v-last']);
    const corners = (i) =>
      buttons.nth(i).evaluate((el) => {
        const s = getComputedStyle(el);
        return [
          s.borderTopLeftRadius,
          s.borderTopRightRadius,
          s.borderBottomRightRadius,
          s.borderBottomLeftRadius,
        ];
      });
    const resting = [
      [24, 6, 6, 24],
      [6, 6, 6, 6],
      [6, 24, 24, 6],
      [24, 24, 6, 6],
      [6, 6, 6, 6],
      [6, 6, 24, 24],
    ];
    const hovered = resting.map((values) => values.map((r) => (r === 6 ? 12 : r)));
    for (const reducedMotion of ['no-preference', 'reduce']) {
      await site.emulateMedia({ reducedMotion });
      await site.mouse.move(0, 0);
      for (let i = 0; i < resting.length; i++) {
        await expect.poll(() => corners(i)).toEqual(resting[i].map((r) => `${r}px`));
        await buttons.nth(i).hover();
        await expect.poll(() => corners(i)).toEqual(hovered[i].map((r) => `${r}px`));
        await site.mouse.move(0, 0);
        await expect.poll(() => corners(i)).toEqual(resting[i].map((r) => `${r}px`));
      }
    }
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

// Страница сообщений с незнакомыми классами (новая вёрстка Business Suite): светлые
// подложки сайта распознаются по цвету. Повторные сканирования не должны сбрасывать
// MD3-подложку обратно в белую, а строка под курсором — оставаться белой с белым текстом.
const MESSAGES_SITE = `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8" />
    <title>Сообщения</title>
    <style>
      body { margin: 0; background: #ffffff; color: #161823; font-family: system-ui, sans-serif; }
      .x1hdr { height: 56px; background: #ffffff; display: flex; align-items: center; }
      .x1box { width: 400px; background: #ffffff; padding: 8px; }
      .x1row { display: flex; align-items: center; height: 64px; padding: 0 12px; color: #161823; }
      .x1row span { color: #161823; }
      .x1row:hover, .x1row.x1on { background: #f1f1f2; }
    </style>
  </head>
  <body>
    <div class="x1hdr" id="msgHeader"><span id="msgTitle">Сообщения</span></div>
    <div class="x1box" id="msgInbox">
      <div class="x1row x1on" id="rowSelected"><span id="rowSelectedName">вандерюша</span></div>
      <div class="x1row" id="rowHover"><span id="rowHoverName">Xidintonka</span></div>
      <div class="x1row" id="rowPlain"><span>hollatrigga</span></div>
    </div>
    <div id="msgAway" style="height:200px;"></div>
  </body>
</html>`;

test('MD3 на странице сообщений: подложки не мигают при сканировании, строка под курсором читаема', async () => {
  test.setTimeout(60_000);
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(MESSAGES_SITE);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/messages`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-md3-msg-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: url,
      },
    });
    await app.firstWindow();
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith(url),
      'страница сообщений',
    );
    await expect
      .poll(() => site.evaluate(() => document.documentElement.getAttribute('data-octo-md3')))
      .toBe('dark');

    const read = () =>
      site.evaluate(() => {
        const bg = (id) => getComputedStyle(document.getElementById(id)).backgroundColor;
        const color = (id) => getComputedStyle(document.getElementById(id)).color;
        return {
          header: bg('msgHeader'),
          inbox: bg('msgInbox'),
          selected: bg('rowSelected'),
          selectedName: color('rowSelectedName'),
        };
      });
    const expected = {
      header: 'rgb(33, 29, 48)', // #211d30 — светлая шапка в MD3
      inbox: 'rgb(33, 29, 48)', // #211d30 — карточка списка переписок
      selected: 'rgb(86, 78, 112)', // #564e70 — выбранный диалог, secondary-container
      selectedName: 'rgb(221, 210, 224)', // #ddd2e0 — читаемое имя на #564e70
    };
    await expect.poll(read).toEqual(expected);

    // DOM сайта меняется постоянно (время, «печатает…», подгрузка): каждое изменение
    // запускает новое сканирование, и подложки не должны возвращаться к белым.
    const samples = [];
    for (let i = 0; i < 16; i += 1) {
      await site.evaluate(() => {
        const marker = document.createElement('i');
        document.getElementById('msgAway').appendChild(marker);
      });
      await new Promise((resolve) => setTimeout(resolve, 120));
      samples.push(await read());
    }
    expect(samples.filter((sample) => JSON.stringify(sample) !== JSON.stringify(expected))).toEqual(
      [],
    );

    // Наведение не меняет DOM, а сайт красит строку светлым :hover.
    await site.hover('#rowHover');
    const hovered = () =>
      site.evaluate(() => ({
        bg: getComputedStyle(document.getElementById('rowHover')).backgroundColor,
        name: getComputedStyle(document.getElementById('rowHoverName')).color,
      }));
    await expect.poll(hovered).toEqual({
      bg: 'rgb(62, 56, 84)', // #3e3854 — surface-container-high при наведении (§16)
      name: 'rgb(221, 210, 224)', // #ddd2e0
    });

    // Курсор ушёл — строка снова прозрачная, без «залипшей» подсветки.
    await site.hover('#msgAway');
    await expect
      .poll(() =>
        site.evaluate(() => getComputedStyle(document.getElementById('rowHover')).backgroundColor),
      )
      .toBe('rgba(0, 0, 0, 0)');
    expect(await read()).toEqual(expected);

    // 9.5. Сообщения со вложенной белой шапкой внутри <header> и узким списком
    // чатов (~76 px): шапка и выбранная строка не остаются белыми.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <header id="msgTopHdr" style="height:56px;">
          <div id="msgTopHdrInner" style="height:100%;background:#ffffff;display:flex;align-items:center;justify-content:space-between;padding:0 16px;">
            <span>TikTok</span>
            <svg id="msgDmSvg" width="20" height="20" fill="currentColor"><path d="M0 0h20v20H0z"/></svg>
          </div>
        </header>
        <div style="display:flex;height:360px;">
          <div id="narrowChatList" style="width:76px;">
            <div class="x1narrow" id="narrowRow1" style="width:72px;height:60px;background:#f1f1f1;">A</div>
            <div class="x1narrow" id="narrowRow2" style="width:72px;height:60px;">B</div>
            <div class="x1narrow" id="narrowRow3" style="width:72px;height:60px;">C</div>
          </div>
          <div id="narrowChatBody" style="flex:1;">Чат</div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          hdrBg: getComputedStyle(document.getElementById('msgTopHdr')).backgroundColor,
          hdrInnerBg: getComputedStyle(document.getElementById('msgTopHdrInner')).backgroundColor,
          dmColor: getComputedStyle(document.getElementById('msgDmSvg')).color,
          narrowRowBg: getComputedStyle(document.getElementById('narrowRow1')).backgroundColor,
        })),
      )
      .toEqual({
        hdrBg: 'rgb(33, 29, 48)',
        hdrInnerBg: 'rgba(0, 0, 0, 0)',
        dmColor: 'rgb(221, 210, 224)',
        narrowRowBg: 'rgb(86, 78, 112)',
      });

    // 9.6. Центрированный /messages со скрытым DivSideNavContainer, белыми полями,
    // кнопкой «Назад», чёрным логотипом, красным бейджем и белым :hover на вложенном div:
    // контейнер разворачивается на всю ширину, поля и бейджи стилизованы под MD3,
    // а наведение на строку остаётся тёмным даже после DOM-мутации внутри строки.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <style>
          #obfList .obf-row:hover,
          #obfList .obf-row:hover .obf-inner {
            background-color: #ffffff !important;
          }
        </style>
        <div class="DivSideNavContainer" style="display:none;"><a href="/foryou" data-e2e="nav-foryou">F</a></div>
        <div class="DivHeaderWrapper" id="msgFullHdr" style="height:56px;background:#ffffff;display:flex;align-items:center;gap:12px;padding:0 16px;">
          <a href="/">
            <svg id="msgLogoSvg" width="110" height="28" viewBox="0 0 110 28">
              <path id="msgLogoWord" d="M0 0h80v28H0z" fill="rgb(22, 24, 35)" />
              <path id="msgLogoCyan" d="M84 0h10v28H84z" fill="rgb(37, 244, 238)" />
            </svg>
          </a>
          <div id="msgHdrBadge" style="width:28px;height:20px;background:rgb(254,44,85);color:#fff;">30</div>
        </div>
        <div id="msgShell" style="background:#ffffff;height:420px;padding:0 80px;">
          <div id="msgCenterBox" style="max-width:720px;margin:0 auto;padding:0 72px;height:100%;background:#ffffff;display:flex;">
            <div id="msgBackCol" style="width:72px;background:#ffffff;padding:12px;">
              <button id="msgBackBtn" style="width:36px;height:36px;border-radius:9999px;background:rgb(241,241,242);">←</button>
            </div>
            <div id="obfList" class="ConversationList" style="width:280px;height:100%;background:#ffffff;">
              <div class="obf-row" id="obfRowHover" role="button" tabindex="0" style="height:64px;width:260px;">
                <div class="obf-inner" id="obfInnerHover" style="height:64px;display:flex;align-items:center;justify-content:space-between;">
                  <span id="obfRowName" style="color:rgb(22,24,35);">вандерюша</span>
                  <span id="obfRowBadge" style="width:24px;height:20px;background:rgb(254,44,85);color:#fff;">13</span>
                </div>
              </div>
              <div class="obf-row" role="button" tabindex="0" style="height:64px;width:260px;">B</div>
              <div class="obf-row" role="button" tabindex="0" style="height:64px;width:260px;">C</div>
            </div>
            <div id="obfChatMain" class="DivChatMain" style="flex:1;height:100%;background:#ffffff;">Диалог</div>
          </div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const box = document.getElementById('msgCenterBox');
          return {
            boxWidth: Math.round(box.getBoundingClientRect().width),
            winWidth: window.innerWidth,
            shellBg: getComputedStyle(document.getElementById('msgShell')).backgroundColor,
            boxBg: getComputedStyle(box).backgroundColor,
            backColBg: getComputedStyle(document.getElementById('msgBackCol')).backgroundColor,
            backBtnBg: getComputedStyle(document.getElementById('msgBackBtn')).backgroundColor,
            logoWordFill: getComputedStyle(document.getElementById('msgLogoWord')).fill,
            logoCyanFill: getComputedStyle(document.getElementById('msgLogoCyan')).fill,
            hdrBadgeBg: getComputedStyle(document.getElementById('msgHdrBadge')).backgroundColor,
            rowBadgeBg: getComputedStyle(document.getElementById('obfRowBadge')).backgroundColor,
          };
        }),
      )
      .toEqual({
        boxWidth: expect.any(Number),
        winWidth: expect.any(Number),
        shellBg: 'rgba(0, 0, 0, 0)',
        boxBg: 'rgba(0, 0, 0, 0)',
        backColBg: 'rgb(33, 29, 48)',
        backBtnBg: 'rgb(86, 78, 112)',
        logoWordFill: 'rgb(221, 210, 224)',
        logoCyanFill: 'rgb(37, 244, 238)',
        hdrBadgeBg: 'rgb(140, 132, 169)',
        rowBadgeBg: 'rgb(140, 132, 169)',
      });

    const boxWidths = await site.evaluate(() => ({
      box: Math.round(document.getElementById('msgCenterBox').getBoundingClientRect().width),
      win: window.innerWidth,
      left: Math.round(document.getElementById('msgCenterBox').getBoundingClientRect().left),
    }));
    expect(boxWidths.box).toBeGreaterThanOrEqual(boxWidths.win - 4);
    expect(boxWidths.left).toBeLessThanOrEqual(2);

    // Проверка устойчивости dark hover при вложенном .obf-inner и мутации (появление кнопки «...»).
    await site.hover('#obfRowHover');
    await site.evaluate(() => {
      const more = document.createElement('button');
      more.textContent = '…';
      document.getElementById('obfInnerHover').appendChild(more);
    });
    await expect
      .poll(() =>
        site.evaluate(() => ({
          rowBg: getComputedStyle(document.getElementById('obfRowHover')).backgroundColor,
          innerBg: getComputedStyle(document.getElementById('obfInnerHover')).backgroundColor,
          nameColor: getComputedStyle(document.getElementById('obfRowName')).color,
        })),
      )
      .toEqual({
        rowBg: 'rgb(62, 56, 84)',
        innerBg: 'rgba(0, 0, 0, 0)',
        nameColor: 'rgb(221, 210, 224)',
      });

    // 9.7. Полностью обфусцированный /messages в тёмном варианте сайта (без классов
    // ConversationList / DivChatMain / DivHeaderWrapper): шапка с логотипом,
    // центрированный блок на 100%, расширение узкого списка, бейдж 13 и белый
    // ::before-hover на строке переписки.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <style>
          #pureObfRowHover {
            position: relative;
          }
          #pureObfRowHover:hover::before {
            content: '';
            position: absolute;
            inset: 0;
            background-color: #ffffff !important;
          }
        </style>
        <div id="pureObfTopBar" style="height:56px;background:rgb(18,27,32);display:flex;align-items:center;padding:0 16px;">
          <a href="/">
            <svg width="118" height="28" viewBox="0 0 118 28">
              <path id="pureObfWord" d="M0 0h80v28H0z" fill="rgb(0, 0, 0)" />
              <path id="pureObfRed" d="M84 0h12v28H84z" fill="rgb(254, 44, 85)" />
            </svg>
          </a>
        </div>
        <div id="pureObfCenter" style="max-width:860px;margin:0 auto;height:400px;display:flex;">
          <div id="pureObfSidebar" style="width:288px;height:100%;background:rgb(18,27,32);">
            <div style="padding:12px;">Сообщения</div>
            <div id="pureObfRowHover" style="height:64px;width:270px;display:flex;align-items:center;justify-content:space-between;">
              <span id="pureObfName" style="color:rgb(230,230,230);">hollatrigga</span>
              <span id="pureObfBadge" style="width:22px;height:20px;background:rgb(254,44,85);color:#fff;">13</span>
            </div>
            <div style="height:64px;width:270px;">вандерюша</div>
            <div style="height:64px;width:270px;">unnamed user</div>
          </div>
          <div id="pureObfThread" style="flex:1;height:100%;background:rgb(15,20,25);">Чат</div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          wordFill: getComputedStyle(document.getElementById('pureObfWord')).fill,
          redFill: getComputedStyle(document.getElementById('pureObfRed')).fill,
          badgeBg: getComputedStyle(document.getElementById('pureObfBadge')).backgroundColor,
          centerWidth: Math.round(
            document.getElementById('pureObfCenter').getBoundingClientRect().width,
          ),
          winWidth: window.innerWidth,
          sidebarWidth: Math.round(
            document.getElementById('pureObfSidebar').getBoundingClientRect().width,
          ),
          sidebarBg: getComputedStyle(document.getElementById('pureObfSidebar')).backgroundColor,
          threadBg: getComputedStyle(document.getElementById('pureObfThread')).backgroundColor,
        })),
      )
      .toEqual({
        wordFill: 'rgb(221, 210, 224)',
        redFill: 'rgb(254, 44, 85)',
        badgeBg: 'rgb(140, 132, 169)',
        centerWidth: expect.any(Number),
        winWidth: expect.any(Number),
        sidebarWidth: 348,
        sidebarBg: 'rgb(33, 29, 48)',
        threadBg: 'rgb(25, 22, 36)',
      });

    const pureDims = await site.evaluate(() => ({
      center: Math.round(document.getElementById('pureObfCenter').getBoundingClientRect().width),
      win: window.innerWidth,
    }));
    expect(pureDims.center).toBeGreaterThanOrEqual(pureDims.win - 4);

    await site.hover('#pureObfRowHover');
    await expect
      .poll(() =>
        site.evaluate(() => ({
          rowBg: getComputedStyle(document.getElementById('pureObfRowHover')).backgroundColor,
          beforeBg: getComputedStyle(document.getElementById('pureObfRowHover'), '::before')
            .backgroundColor,
          nameColor: getComputedStyle(document.getElementById('pureObfName')).color,
        })),
      )
      .toEqual({
        rowBg: 'rgb(62, 56, 84)',
        beforeBg: 'rgba(0, 0, 0, 0)',
        nameColor: 'rgb(221, 210, 224)',
      });

    // 9.8. Загрузка /messages без верхней шапки (r.top === 0) при пустой левой
    // колонке (скелетон + ссылка с data-e2e="tiktok-logo") и уже смонтированной
    // заглушкой DivChatMain (💬): левая колонка не скрывается, а после подгрузки
    // обфусцированных строк разворачивается вместе с диалогом на всю ширину окна.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div class="DivBodyContainer" id="msgAsyncShell" style="max-width:860px;margin:0 auto;height:420px;display:flex;">
          <div id="msgAsyncLeft" style="width:280px;height:100%;background:rgb(18,27,32);">
            <a href="/foryou" id="msgLogoInCol" style="display:flex;align-items:center;height:44px;padding:0 12px;">
              <svg data-e2e="tiktok-logo" width="28" height="28" viewBox="0 0 28 28"></svg>
            </a>
          </div>
          <div class="DivChatMain" id="msgAsyncMain" style="width:580px;height:100%;background:#ffffff;">
            <svg width="48" height="48" viewBox="0 0 24 24"></svg>
          </div>
        </div>
      `;
    });

    await new Promise((resolve) => setTimeout(resolve, 250));
    const beforeLoad = await site.evaluate(() => {
      const left = document.getElementById('msgAsyncLeft');
      const main = document.getElementById('msgAsyncMain');
      return {
        leftDisplay: getComputedStyle(left).display,
        leftNativeMark: left.getAttribute('data-octo-native-sidenav'),
        leftChatLayout: left.getAttribute('data-octo-md3-chat-layout'),
        mainChatLayout: main.getAttribute('data-octo-md3-chat-layout'),
      };
    });
    expect(beforeLoad).toEqual({
      leftDisplay: 'block',
      leftNativeMark: null,
      leftChatLayout: null,
      mainChatLayout: null,
    });

    await site.evaluate(() => {
      const left = document.getElementById('msgAsyncLeft');
      for (const name of ['hollatrigga', 'вандерюша', 'qwartt']) {
        const row = document.createElement('div');
        row.style.cssText = 'height:64px;width:260px;display:flex;align-items:center;';
        row.textContent = name;
        left.appendChild(row);
      }
    });

    await expect
      .poll(
        () =>
          site.evaluate(() => ({
            leftDisplay: getComputedStyle(document.getElementById('msgAsyncLeft')).display,
            leftWidth: Math.round(
              document.getElementById('msgAsyncLeft').getBoundingClientRect().width,
            ),
            shellWidth: Math.round(
              document.getElementById('msgAsyncShell').getBoundingClientRect().width,
            ),
            winWidth: window.innerWidth,
            mainLayout: document
              .getElementById('msgAsyncMain')
              .getAttribute('data-octo-md3-chat-layout'),
          })),
        { timeout: 6000 },
      )
      .toEqual({
        leftDisplay: 'block',
        leftWidth: 348,
        shellWidth: expect.any(Number),
        winWidth: expect.any(Number),
        mainLayout: 'main',
      });
    const asyncDims = await site.evaluate(() => ({
      shell: Math.round(document.getElementById('msgAsyncShell').getBoundingClientRect().width),
      mainRight: Math.round(document.getElementById('msgAsyncMain').getBoundingClientRect().right),
      win: window.innerWidth,
    }));
    expect(asyncDims.shell).toBeGreaterThanOrEqual(asyncDims.win - 4);
    expect(asyncDims.mainRight).toBeGreaterThanOrEqual(asyncDims.win - 4);

    // 9.9. Позднее появление Business Suite iframe после уже смонтированных пустой
    // левой колонки и заглушки DivChatMain (💬): заглушка не блокирует распознавание
    // iframe, обёртка вокруг iframe не скрывается, а iframe занимает 100% ширины.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div class="DivBodyContainer" id="lazyBsShell" style="display:flex;width:100vw;height:420px;">
          <div class="DivEmptyLeft" id="lazyBsEmptyLeft" style="width:300px;height:100%;"></div>
          <div class="DivChatMain" id="lazyBsPlaceholder" style="width:320px;height:100%;">
            <svg width="48" height="48" viewBox="0 0 24 24"></svg>
          </div>
        </div>
      `;
    });

    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(
      await site.evaluate(() => ({
        leftDisplay: getComputedStyle(document.getElementById('lazyBsEmptyLeft')).display,
        placeholderLayout: document
          .getElementById('lazyBsPlaceholder')
          .getAttribute('data-octo-md3-chat-layout'),
      })),
    ).toEqual({ leftDisplay: 'block', placeholderLayout: null });

    await site.evaluate(() => {
      const wrap = document.createElement('div');
      wrap.id = 'lazyBsFrameWrap';
      wrap.style.cssText = 'flex:1;height:100%;';
      const frame = document.createElement('iframe');
      frame.id = 'lazyBsFrame';
      frame.setAttribute('src', 'about:blank#business-suite/messages');
      frame.style.cssText = 'width:500px;height:100%;border:0;';
      wrap.appendChild(frame);
      document.getElementById('lazyBsShell').appendChild(wrap);
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          emptyLeftDisplay: getComputedStyle(document.getElementById('lazyBsEmptyLeft')).display,
          placeholderDisplay: getComputedStyle(document.getElementById('lazyBsPlaceholder'))
            .display,
          wrapDisplay: getComputedStyle(document.getElementById('lazyBsFrameWrap')).display,
          frameLayout: document
            .getElementById('lazyBsFrame')
            .getAttribute('data-octo-md3-chat-layout'),
          frameWidth: Math.round(
            document.getElementById('lazyBsFrame').getBoundingClientRect().width,
          ),
          winWidth: window.innerWidth,
        })),
      )
      .toEqual({
        emptyLeftDisplay: 'none',
        placeholderDisplay: 'none',
        wrapDisplay: 'block',
        frameLayout: 'frame',
        frameWidth: expect.any(Number),
        winWidth: expect.any(Number),
      });
    const lazyFrameDims = await site.evaluate(() => ({
      frameWidth: Math.round(document.getElementById('lazyBsFrame').getBoundingClientRect().width),
      frameLeft: Math.round(document.getElementById('lazyBsFrame').getBoundingClientRect().left),
      winWidth: window.innerWidth,
    }));
    expect(lazyFrameDims.frameLeft).toBe(0);
    expect(lazyFrameDims.frameWidth).toBeGreaterThanOrEqual(lazyFrameDims.winWidth - 2);

    // 9.10. Посторонний служебный iframe на /messages не прячет левую колонку переписок,
    // а findSidebars не помечает DivConversationList как скрываемый sidenav.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div class="DivBodyContainer" id="safeChatShell" style="display:flex;width:100vw;height:420px;">
          <div class="DivConversationList" id="safeChatList" style="width:280px;height:100%;">
            <a href="/foryou">Foryou</a>
            <a href="/explore">Explore</a>
            <a href="/following">Following</a>
          </div>
          <div class="DivChatMain" id="safeChatMain" style="flex:1;height:100%;">
            <iframe id="auxFrame" src="https://example.invalid/widget" style="width:240px;height:240px;border:0;"></iframe>
          </div>
        </div>
      `;
    });

    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(
      await site.evaluate(() => ({
        listDisplay: getComputedStyle(document.getElementById('safeChatList')).display,
        listSurface: document.getElementById('safeChatList').getAttribute('data-octo-md3-surface'),
        listLayout: document
          .getElementById('safeChatList')
          .getAttribute('data-octo-md3-chat-layout'),
        auxFrameLayout: document
          .getElementById('auxFrame')
          .getAttribute('data-octo-md3-chat-layout'),
      })),
    ).toEqual({
      listDisplay: 'block',
      listSurface: null,
      listLayout: expect.not.stringMatching(/^hidden$/),
      auxFrameLayout: null,
    });

    // 9.11. Многообёрточная split-раскладка: левая обёртка колонки с DivConversationList
    // рядом с DivChatMain не получает host (width: 100%), даже когда внешний контейнер
    // центрирован (max-width + margin: auto), а DivChatMain получает main.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="multiOuter" style="max-width:960px;margin:0 auto;height:440px;">
          <div id="multiSplitRow" style="display:flex;width:100%;height:100%;">
            <div id="multiLeftWrap" style="width:280px;display:flex;flex-direction:column;height:100%;">
              <div id="multiSearchHead" style="height:44px;">Поиск</div>
              <div class="DivConversationList" id="multiChatList" style="flex:1;height:100%;">Диалог 1</div>
            </div>
            <div class="DivChatMain" id="multiChatMain" style="flex:1;height:100%;">Переписка</div>
          </div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const outer = document.getElementById('multiOuter');
          const wrap = document.getElementById('multiLeftWrap');
          const main = document.getElementById('multiChatMain');
          const wr = wrap.getBoundingClientRect();
          const mr = main.getBoundingClientRect();
          return {
            outerLayout: outer.getAttribute('data-octo-md3-chat-layout'),
            wrapLayout: wrap.getAttribute('data-octo-md3-chat-layout'),
            wrapWidth: Math.round(wr.width),
            mainLayout: main.getAttribute('data-octo-md3-chat-layout'),
            mainLeft: Math.round(mr.left),
            mainWidth: Math.round(mr.width),
          };
        }),
      )
      .toEqual({
        outerLayout: 'host-flush',
        wrapLayout: 'sidebar',
        wrapWidth: 348,
        mainLayout: 'main',
        mainLeft: 348,
        mainWidth: (await site.evaluate(() => window.innerWidth)) - 348,
      });

    // 9.12. Скрытые 0x0/visibility:hidden подфреймы не прячут левый список,
    // обфусцированный/ChatSideNavContainer список с ролью list не скрывается ни CSS, ни JS.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="obfShell" style="display:flex;width:100vw;height:440px;">
          <iframe id="tinyAboutFrame" src="about:blank" style="width:0;height:0;border:0;display:none;"></iframe>
          <iframe id="hiddenImFrame" src="https://www.tiktok.com/im/sdk" style="width:240px;height:240px;visibility:hidden;position:fixed;left:0;top:0;"></iframe>
          <div class="ChatSideNavContainer" id="obfLeftList" style="width:300px;height:100%;">
            <a href="/messages">Сообщения</a>
            <a href="/upload">Загрузить</a>
            <div role="list" style="height:300px;">
              <div role="listitem" style="height:56px;">
                <button type="button" id="obfChatBtn">Пользователь 1</button>
              </div>
            </div>
          </div>
          <div id="obfRightPane" style="flex:1;height:100%;">Выберите чат</div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const left = document.getElementById('obfLeftList');
          const right = document.getElementById('obfRightPane');
          return {
            leftDisplay: getComputedStyle(left).display,
            leftNativeMark: left.getAttribute('data-octo-native-sidenav'),
            leftSurface: left.getAttribute('data-octo-md3-surface'),
            leftLayout: left.getAttribute('data-octo-md3-chat-layout'),
            rightDisplay: getComputedStyle(right).display,
            tinyFrameLayout: document
              .getElementById('tinyAboutFrame')
              .getAttribute('data-octo-md3-chat-layout'),
            hiddenFrameLayout: document
              .getElementById('hiddenImFrame')
              .getAttribute('data-octo-md3-chat-layout'),
          };
        }),
      )
      .toEqual({
        leftDisplay: 'block',
        leftNativeMark: null,
        leftSurface: null,
        leftLayout: 'sidebar',
        rightDisplay: 'block',
        tinyFrameLayout: null,
        hiddenFrameLayout: null,
      });

    // 9.13. Крупный динамический about:blank iframe чата раскрывается на всю ширину,
    // а действительно пустая соседняя панель (без текста и кнопок) скрывается.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="studioHost" style="display:flex;width:100vw;height:440px;">
          <div id="studioEmptyLeft" style="width:260px;height:100%;"><svg width="24" height="24"></svg><div></div></div>
          <iframe id="studioBlankFrame" src="about:blank" style="width:70vw;height:440px;border:0;"></iframe>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const ph = document.getElementById('studioEmptyLeft');
          const frame = document.getElementById('studioBlankFrame');
          return {
            phDisplay: getComputedStyle(ph).display,
            phLayout: ph.getAttribute('data-octo-md3-chat-layout'),
            frameLayout: frame.getAttribute('data-octo-md3-chat-layout'),
            frameWidth: Math.round(frame.getBoundingClientRect().width),
            winWidth: window.innerWidth,
          };
        }),
      )
      .toEqual({
        phDisplay: 'none',
        phLayout: 'hidden',
        frameLayout: 'frame',
        frameWidth: await site.evaluate(() => window.innerWidth),
        winWidth: await site.evaluate(() => window.innerWidth),
      });

    // 9.14. На /messages нативный рельс TikTok (DivSideNavContainer и обфусцированный
    // рельс с пунктами ленты) остаётся скрытым, даже когда общий предок получает
    // data-octo-md3-chat-layout="host" или находится внутри IMProvider / DivChatMain.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div class="IMProvider" id="imHostShell" style="max-width:960px;margin:0 auto;height:440px;display:flex;">
          <aside class="DivSideNavContainer" id="dupNativeRail" style="width:72px;height:100%;display:flex;flex-direction:column;">
            <a data-e2e="tiktok-logo" href="/">Logo</a>
            <a data-e2e="nav-foryou" href="/foryou">For You</a>
            <a data-e2e="nav-explore" href="/explore">Explore</a>
            <a data-e2e="nav-following" href="/following">Following</a>
            <a data-e2e="nav-friends" href="/friends">Friends</a>
            <a data-e2e="nav-messages" href="/messages">Messages</a>
          </aside>
          <div class="DivChatMain" id="dupChatWrap" style="flex:1;display:flex;height:100%;">
            <aside id="obfFeedRailInsideChatMain" style="width:72px;height:100%;display:flex;flex-direction:column;">
              <a data-e2e="nav-foryou" href="/foryou">For You</a>
              <a data-e2e="nav-explore" href="/explore">Explore</a>
              <a data-e2e="nav-following" href="/following">Following</a>
              <a data-e2e="nav-friends" href="/friends">Friends</a>
            </aside>
            <div class="ConversationList" id="dupChatList" style="width:300px;height:100%;">
              <div data-e2e="chat-list-item" style="height:56px;">Ame Chan</div>
              <div data-e2e="chat-list-item" style="height:56px;">Dani</div>
            </div>
            <div class="DivChatBox" id="dupChatBox" style="flex:1;height:100%;">Чат</div>
          </div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const host = document.getElementById('imHostShell');
          const nativeRail = document.getElementById('dupNativeRail');
          const obfRail = document.getElementById('obfFeedRailInsideChatMain');
          const list = document.getElementById('dupChatList');
          const box = document.getElementById('dupChatBox');
          return {
            hostLayout: host.getAttribute('data-octo-md3-chat-layout'),
            nativeDisplay: getComputedStyle(nativeRail).display,
            obfDisplay: getComputedStyle(obfRail).display,
            obfHiddenByAttr:
              obfRail.getAttribute('data-octo-md3-surface') === 'sidenav' ||
              obfRail.getAttribute('data-octo-native-sidenav') === '1',
            listDisplay: getComputedStyle(list).display,
            listLayout: list.getAttribute('data-octo-md3-chat-layout'),
            listLeft: Math.round(list.getBoundingClientRect().left),
            boxDisplay: getComputedStyle(box).display,
            boxRight: Math.round(box.getBoundingClientRect().right),
            winWidth: window.innerWidth,
          };
        }),
      )
      .toEqual({
        hostLayout: 'host-flush',
        nativeDisplay: 'none',
        obfDisplay: 'none',
        obfHiddenByAttr: true,
        listDisplay: 'block',
        listLayout: 'sidebar',
        listLeft: 0,
        boxDisplay: 'block',
        boxRight: await site.evaluate(() => window.innerWidth),
        winWidth: await site.evaluate(() => window.innerWidth),
      });

    // 9.15. Фиксированный левый рельс (72px) и фиксированная плавающая карточка списка
    // переписок (left: 72px, width: 320px) не помечаются как drawer, не обнуляют
    // отступ у DivBodyContainer и не перекрывают правый тред сообщений.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="fixedChatRail" style="position:fixed;left:0;top:0;bottom:0;width:72px;background:rgb(18,27,32);">
          <button type="button" id="railGear">S</button>
        </div>
        <div id="fixedChatCard" style="position:fixed;left:72px;top:16px;bottom:16px;width:320px;background:rgb(22,22,26);">
          <div style="padding:12px;">Сообщения</div>
          <div class="row" style="height:56px;display:flex;align-items:center;"><button type="button">Ame Chan</button></div>
          <div class="row" style="height:56px;display:flex;align-items:center;"><button type="button">H.Chandler</button></div>
          <div class="row" style="height:56px;display:flex;align-items:center;"><button type="button">Dani</button></div>
        </div>
        <div class="DivBodyContainer" id="fixedBodyWrap" style="margin-left:72px;height:440px;">
          <div class="DivChatMain" id="fixedThreadMain" style="height:100%;padding:12px;">
            <div data-e2e="dm-new-message-list">Паш</div>
            <div data-e2e="message-input-area"><div role="textbox" contenteditable="true">Сообщение</div></div>
          </div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const card = document.getElementById('fixedChatCard');
          const main = document.getElementById('fixedThreadMain');
          const cr = card.getBoundingClientRect();
          const mr = main.getBoundingClientRect();
          return {
            cardSurface: card.getAttribute('data-octo-md3-surface'),
            nonOverlapping: mr.left >= cr.right - 1 && mr.right <= window.innerWidth + 1,
          };
        }),
      )
      .toEqual({
        cardSurface: null,
        nonOverlapping: true,
      });
    const fixedDims = await site.evaluate(() => {
      const cr = document.getElementById('fixedChatCard').getBoundingClientRect();
      const mr = document.getElementById('fixedThreadMain').getBoundingClientRect();
      return {
        listRight: Math.round(cr.right),
        mainLeft: Math.round(mr.left),
        mainRight: Math.round(mr.right),
        winWidth: window.innerWidth,
      };
    });
    expect(fixedDims.mainLeft).toBeGreaterThanOrEqual(fixedDims.listRight - 1);
    expect(fixedDims.mainRight).toBeLessThanOrEqual(fixedDims.winWidth + 1);

    // 9.16. Составная левая колонка (72px рельс + 320px список = 392px) рядом с DivChatMain
    // не сжимается до 348px и не перекрывает переписку.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="compShell" style="display:flex;width:100vw;height:440px;">
          <div id="compLeftCol" style="width:392px;display:flex;flex:0 0 392px;height:100%;">
            <div id="compRail" style="width:72px;height:100%;">R</div>
            <div class="ConversationList" id="compList" style="width:320px;height:100%;">
              <div data-e2e="chat-list-item" style="height:56px;">Ame Chan</div>
              <div data-e2e="chat-list-item" style="height:56px;">Dani</div>
            </div>
          </div>
          <div class="DivChatMain" id="compMain" style="flex:1;height:100%;">Переписка</div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const left = document.getElementById('compLeftCol');
          const list = document.getElementById('compList');
          const main = document.getElementById('compMain');
          return {
            leftLayout: left.getAttribute('data-octo-md3-chat-layout'),
            leftWidth: Math.round(left.getBoundingClientRect().width),
            listRight: Math.round(list.getBoundingClientRect().right),
            mainLeft: Math.round(main.getBoundingClientRect().left),
          };
        }),
      )
      .toEqual({
        leftLayout: 'list',
        leftWidth: 392,
        listRight: 392,
        mainLeft: 392,
      });

    // 10. Контраст текста и иконок: --const-text-primary, нижняя панель плеера
    // вне DivBasicPlayerWrapper (пауза, 1.0x, CC-контур, звук, <use>, Animation),
    // плашка над автором и ИИ-метка с opacity-подложкой, устойчивые к повторному скану.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <svg style="display:none" aria-hidden="true">
          <symbol id="octoMockPip" viewBox="0 0 20 20">
            <path id="octoMockPipPath" d="M2 4h16v12H2z" fill="#161823" />
          </symbol>
        </svg>
        <div class="DivItemContainerV2" id="contrastSlide" style="position:relative;width:820px;height:520px;background:rgb(25,22,36);">
          <div class="DivBasicPlayerWrapper" id="contrastWrap" style="position:relative;width:360px;height:460px;margin:0 auto;">
            <video id="contrastVideo" style="width:100%;height:100%;"></video>
            <div id="anchorPill" style="position:absolute;left:16px;bottom:84px;padding:4px 10px;border-radius:8px;background:rgba(255,255,255,0.14);display:inline-flex;align-items:center;gap:6px;">
              <svg id="anchorSvg" width="14" height="14" viewBox="0 0 14 14"><rect id="anchorRect" width="10" height="10" x="2" y="2" fill="var(--const-text-primary)"/></svg>
              <span id="anchorText" style="color:var(--const-text-primary);">Промо</span>
            </div>
            <div id="aiOpacityPill" aria-disabled="true" style="position:absolute;left:16px;bottom:52px;padding:4px 10px;border-radius:9999px;background:#ffffff;opacity:0.14;display:inline-flex;align-items:center;gap:6px;">
              <svg id="aiSvg" width="14" height="14" viewBox="0 0 14 14"><path id="aiIconPath" d="M7 1l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="#161823"/></svg>
              <span id="aiLabelText" style="color:#161823;">Содержит контент, созданный ИИ</span>
            </div>
          </div>
          <div class="DivVideoControlBottom" id="emptyBottomBar" style="position:absolute;left:16px;top:16px;width:200px;height:28px;"><div></div></div>
          <div class="DivVideoControlBottom" id="outerBar" style="position:absolute;left:0;right:0;bottom:0;height:48px;display:flex;align-items:center;gap:12px;padding:0 16px;">
            <button type="button" id="outerPauseBtn" style="width:28px;height:28px;">
              <svg id="outerPauseSvg" width="20" height="20" viewBox="0 0 20 20"><rect id="outerPauseRect" x="4" y="3" width="4" height="14" fill="var(--const-text-primary)"/></svg>
            </button>
            <div id="outerSpeed" style="color:var(--const-text-primary);">1.0x</div>
            <button type="button" id="outerPipBtn" style="width:28px;height:28px;">
              <svg id="outerPipSvg" width="20" height="20" viewBox="0 0 20 20"><use href="#octoMockPip"/></svg>
            </button>
            <button type="button" id="outerCcBtn" style="width:28px;height:28px;">
              <svg id="outerCcSvg" width="20" height="20" viewBox="0 0 20 20"><g fill="none"><path id="outerCcPath" d="M3 5h14v10H3z" stroke="#161823" stroke-width="2"/></g></svg>
            </button>
            <button type="button" id="outerVolBtn" class="DivVolumeAnimation" style="width:28px;height:28px;">
              <svg id="outerVolSvg" width="20" height="20" viewBox="0 0 20 20"><path id="outerVolPath" d="M3 8h4l5-4v12l-5-4H3z" fill="rgba(255,255,255,0.35)"/></svg>
            </button>
          </div>
          <div id="darkCard" class="DivInfoCard" style="position:absolute;right:16px;top:16px;padding:10px;">
            <span id="darkCardText" style="color:#161823;">Тёмный текст на карточке</span>
          </div>
          <div id="lightPillInDark" style="position:absolute;right:16px;top:76px;padding:6px 10px;background:#ffffff;">
            <span id="lightPillText" style="color:#f5f5f5;">Белый текст на белом</span>
          </div>
        </div>
      `;
      window.history.pushState({}, '', '/foryou');
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          constPrimary: getComputedStyle(document.documentElement)
            .getPropertyValue('--const-text-primary')
            .trim(),
          anchorText: getComputedStyle(document.getElementById('anchorText')).color,
          anchorRect: getComputedStyle(document.getElementById('anchorRect')).fill,
          aiLabelText: getComputedStyle(document.getElementById('aiLabelText')).color,
          aiIconPath: getComputedStyle(document.getElementById('aiIconPath')).fill,
          pauseRect: getComputedStyle(document.getElementById('outerPauseRect')).fill,
          speedColor: getComputedStyle(document.getElementById('outerSpeed')).color,
          pipPath: getComputedStyle(document.getElementById('octoMockPipPath')).fill,
          ccStroke: getComputedStyle(document.getElementById('outerCcPath')).stroke,
          ccFill: getComputedStyle(document.getElementById('outerCcPath')).fill,
          volFill: getComputedStyle(document.getElementById('outerVolPath')).fill,
          cardText: getComputedStyle(document.getElementById('darkCardText')).color,
          lightPillText: getComputedStyle(document.getElementById('lightPillText')).color,
          outerBarSurface: document
            .getElementById('outerBar')
            .getAttribute('data-octo-md3-surface'),
          emptyBarSurface: document
            .getElementById('emptyBottomBar')
            .getAttribute('data-octo-md3-surface'),
          emptyBarBg: getComputedStyle(document.getElementById('emptyBottomBar')).backgroundColor,
        })),
      )
      .toEqual({
        constPrimary: '#ffffff',
        anchorText: 'rgb(255, 255, 255)',
        anchorRect: 'rgb(255, 255, 255)',
        aiLabelText: 'rgb(221, 210, 224)',
        aiIconPath: 'rgb(221, 210, 224)',
        pauseRect: 'rgb(255, 255, 255)',
        speedColor: 'rgb(221, 210, 224)',
        pipPath: 'rgb(221, 210, 224)',
        ccStroke: 'rgb(221, 210, 224)',
        ccFill: 'none',
        volFill: 'rgb(221, 210, 224)',
        cardText: 'rgb(221, 210, 224)',
        lightPillText: 'rgb(37, 32, 53)',
        outerBarSurface: 'player-controls',
        emptyBarSurface: null,
        emptyBarBg: 'rgba(0, 0, 0, 0)',
      });

    // Повторное сканирование после мутации DOM не сбрасывает иконки нижней панели.
    await site.evaluate(() => {
      const marker = document.createElement('span');
      document.getElementById('contrastSlide').appendChild(marker);
    });
    await expect
      .poll(async () => {
        await site.waitForTimeout(160);
        return site.evaluate(() => ({
          volFill: getComputedStyle(document.getElementById('outerVolPath')).fill,
          pipPath: getComputedStyle(document.getElementById('octoMockPipPath')).fill,
          aiLabelText: getComputedStyle(document.getElementById('aiLabelText')).color,
        }));
      })
      .toEqual({
        volFill: 'rgb(221, 210, 224)',
        pipPath: 'rgb(221, 210, 224)',
        aiLabelText: 'rgb(221, 210, 224)',
      });

    // 10.1. TikTok Studio (/tiktokstudio/upload): внешний белый контейнер превращается
    // в прозрачный surface="page", но тёмный текст левого меню, логотипа SVG и
    // отключённых кнопок всё равно остаётся читаемым на тёмном фоне.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div id="app">
          <div id="studioShell" style="width:100vw;height:100vh;background:#ffffff;display:flex;">
            <aside id="studioLeftNav" style="width:220px;height:100%;padding:12px;">
              <div class="HeaderLogoItem">
                <svg id="studioBrandSvg" width="180" height="28" viewBox="0 0 180 28">
                  <path id="studioNoteRed" d="M8 4v14a4 4 0 1 1-4-4" fill="#fe2c55" />
                  <text id="studioWordmarkText" x="28" y="20" fill="#161823">TikTok Studio</text>
                </svg>
              </div>
              <span id="studioSectionLabel" style="display:block;color:rgb(22, 24, 35);">ОСНОВНОЕ</span>
              <div id="studioNavHome" style="color:rgb(22, 24, 35);">Главная</div>
            </aside>
            <div style="flex:1;padding:24px;">
              <button type="button" id="studioPublishDisabled" disabled style="color:rgb(22, 24, 35);">
                <span id="studioPublishLabel" style="color:rgb(22, 24, 35);opacity:0.4;">Опубликовать</span>
              </button>
            </div>
          </div>
        </div>
      `;
      window.history.pushState({}, '', '/tiktokstudio/upload');
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          shellSurface: document
            .getElementById('studioShell')
            .getAttribute('data-octo-md3-surface'),
          sectionFg: getComputedStyle(document.getElementById('studioSectionLabel')).color,
          homeFg: getComputedStyle(document.getElementById('studioNavHome')).color,
          wordmarkFill: getComputedStyle(document.getElementById('studioWordmarkText')).fill,
          noteRedFill: getComputedStyle(document.getElementById('studioNoteRed')).fill,
          disabledColor: getComputedStyle(document.getElementById('studioPublishLabel')).color,
          disabledOpacity: getComputedStyle(document.getElementById('studioPublishLabel')).opacity,
        })),
      )
      .toEqual({
        shellSurface: 'page',
        sectionFg: 'rgb(221, 210, 224)',
        homeFg: 'rgb(221, 210, 224)',
        wordmarkFill: 'rgb(221, 210, 224)',
        noteRedFill: 'rgb(254, 44, 85)',
        disabledColor: expect.not.stringMatching(/^rgb\(22, 24, 35\)$/),
        disabledOpacity: '1',
      });

    // 11. Активные лайки, избранное (undefined-icon / favorite-icon) и лайки в комментариях:
    // круглая подложка заполняется акцентом темы с контрастной иконкой (не сбрасывается
    // в белый проверкой контраста и не перебивается стилями диалога/комментариев),
    // а при снятии реакции возвращается исходный неактивный вид.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div class="ActionBar" id="feedReactionBar" style="display:flex;flex-direction:column;gap:12px;padding:16px;background:rgb(25,22,36);">
          <button type="button" class="ButtonActionItem" id="rxLikeBtn" aria-pressed="true">
            <span data-e2e="like-icon" id="rxLikeCircle" style="width:48px;height:48px;border-radius:50%;background:rgba(255,255,255,0.12);display:flex;align-items:center;justify-content:center;">
              <svg id="rxLikeSvg" width="24" height="24" viewBox="0 0 24 24"><path id="rxLikePath" d="M12 21l-8-8a5 5 0 018-6 5 5 0 018 6z" fill="var(--octo-md-primary)"/></svg>
            </span>
            <strong data-e2e="like-count">110.6K</strong>
          </button>
          <button type="button" class="ButtonActionItem" id="rxFavBtn" aria-pressed="false">
            <span data-e2e="undefined-icon" id="rxFavCircle" style="width:48px;height:48px;border-radius:50%;background:rgba(255,255,255,0.12);display:flex;align-items:center;justify-content:center;">
              <svg id="rxFavSvg" width="24" height="24" viewBox="0 0 24 24"><path id="rxFavPath" d="M6 3h12v18l-6-4-6 4z" fill="rgb(250, 206, 21)"/></svg>
            </span>
            <strong data-e2e="undefined-count">12.1K</strong>
          </button>
          <button type="button" class="ButtonActionItem" id="rxCommentBtn" aria-pressed="true">
            <span data-e2e="comment-icon" id="rxCommentCircle" style="width:48px;height:48px;border-radius:50%;background:rgba(255,255,255,0.12);display:flex;align-items:center;justify-content:center;">
              <svg id="rxCommentSvg" width="24" height="24" viewBox="0 0 24 24"><path id="rxCommentPath" d="M4 4h16v12H7l-3 3z" fill="rgb(255, 255, 255)"/></svg>
            </span>
            <strong data-e2e="comment-count">385</strong>
          </button>
        </div>
        <aside id="rxComments" style="position:fixed;right:0;top:0;width:320px;height:420px;background:#161823;">
          <div class="DivCommentItemContainer">
            <div role="button" id="rxCommentMoreBtn" style="width:24px;height:24px;background:rgba(116, 216, 182, 0.08);">
              <svg width="20" height="20"><circle cx="4" cy="10" r="1.5"/><circle cx="10" cy="10" r="1.5"/><circle cx="16" cy="10" r="1.5"/></svg>
            </div>
            <button type="button" data-e2e="comment-like-icon" id="rxCommentLikeBtn" style="color:rgb(254, 44, 85);">
              <svg id="rxCommentLikeSvg" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path id="rxCommentLikePath" d="M8 14L2 8a4 4 0 016-5 4 4 0 016 5z"/></svg>
            </button>
          </div>
        </aside>
        <div role="dialog" id="rxModal" style="width:320px;padding:12px;">
          <button type="button" class="ButtonActionItem" id="rxModalFavBtn">
            <span data-e2e="favorite-icon" id="rxModalFavWrap">
              <svg id="rxModalFavSvg" width="20" height="20" viewBox="0 0 20 20"><path id="rxModalFavPath" d="M5 2h10v16l-5-3-5 3z" fill="#FACE15"/></svg>
            </span>
          </button>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          likeAction: document.getElementById('rxLikeCircle')?.getAttribute('data-octo-md3-action'),
          likeCircleBg: getComputedStyle(document.getElementById('rxLikeCircle')).backgroundColor,
          likePathFill: getComputedStyle(document.getElementById('rxLikePath')).fill,
          favAction: document.getElementById('rxFavCircle')?.getAttribute('data-octo-md3-action'),
          favCircleBg: getComputedStyle(document.getElementById('rxFavCircle')).backgroundColor,
          favPathFill: getComputedStyle(document.getElementById('rxFavPath')).fill,
          commentAction: document
            .getElementById('rxCommentCircle')
            ?.getAttribute('data-octo-md3-action'),
          commentPathFill: getComputedStyle(document.getElementById('rxCommentPath')).fill,
          commentLikeIcon: document
            .getElementById('rxCommentLikeSvg')
            ?.getAttribute('data-octo-md3-icon'),
          commentLikeFill: getComputedStyle(document.getElementById('rxCommentLikePath')).fill,
          commentMoreAccent: document
            .getElementById('rxCommentMoreBtn')
            ?.getAttribute('data-octo-md3-accent'),
          modalFavIcon: document
            .getElementById('rxModalFavSvg')
            ?.getAttribute('data-octo-md3-icon'),
          modalFavFill: getComputedStyle(document.getElementById('rxModalFavPath')).fill,
        })),
      )
      .toEqual({
        likeAction: 'active',
        likeCircleBg: 'rgb(140, 132, 169)',
        likePathFill: 'rgb(23, 20, 34)',
        favAction: 'active',
        favCircleBg: 'rgb(140, 132, 169)',
        favPathFill: 'rgb(23, 20, 34)',
        commentAction: null,
        commentPathFill: 'rgb(255, 255, 255)',
        commentLikeIcon: 'active',
        commentLikeFill: 'rgb(140, 132, 169)',
        commentMoreAccent: null,
        modalFavIcon: 'active',
        modalFavFill: 'rgb(140, 132, 169)',
      });

    // Снятие лайка и избранного (через атрибут/fill/style) сразу убирает активную подсветку.
    await site.evaluate(() => {
      document.getElementById('rxLikeBtn').setAttribute('aria-pressed', 'false');
      document.getElementById('rxLikePath').setAttribute('fill', 'rgb(255, 255, 255)');
      document.getElementById('rxFavPath').setAttribute('fill', 'rgb(255, 255, 255)');
      document.getElementById('rxCommentLikeBtn').style.color = 'rgb(255, 255, 255)';
    });

    await expect
      .poll(() =>
        site.evaluate(() => ({
          likeAction: document.getElementById('rxLikeCircle')?.getAttribute('data-octo-md3-action'),
          favAction: document.getElementById('rxFavCircle')?.getAttribute('data-octo-md3-action'),
          commentLikeIcon: document
            .getElementById('rxCommentLikeSvg')
            ?.getAttribute('data-octo-md3-icon'),
        })),
      )
      .toEqual({
        likeAction: null,
        favAction: null,
        commentLikeIcon: null,
      });

    // 9.15. Business Suite: виртуализированные строки с белым ::before при выборе,
    // чёрный ник в .UserAvatarInfo / .EmojiText, широкий SVG-логотип в <main> и белая кнопка-пилюля.
    await site.evaluate(() => {
      document.body.innerHTML = `
        <style>
          #vList .vlist-row.is-sel::before {
            content: '';
            position: absolute;
            inset: 0;
            background: #ffffff;
          }
          #vList .vlist-row:hover {
            background: #ffffff;
            color: #161823;
          }
        </style>
        <main style="min-height:420px;background:#191624;">
          <div style="height:48px;display:flex;align-items:center;padding:0 16px;">
            <svg id="bsWordmarkSvg" width="110" height="28" viewBox="0 0 110 28">
              <path id="bsWordmarkPath" d="M0 0h80v28H0z" fill="rgb(22, 24, 35)" />
            </svg>
          </div>
          <div style="display:flex;height:320px;">
            <div id="vList" class="SessionList" style="width:260px;">
              <div class="vlist-item"><div class="vlist-row" id="vRow1" role="button" style="position:relative;height:58px;"><span id="vRow1Text" style="position:relative;color:#161823;">андрюша</span></div></div>
              <div class="vlist-item"><div class="vlist-row" id="vRow2" role="button" style="position:relative;height:58px;"><span id="vRow2Text" style="position:relative;color:#161823;">чёрт</span><span class="octo-streak-badge" data-octo-streak="1" data-level="5" style="color:rgb(229, 88, 241);"><svg id="vRow2StreakSvg" class="octo-streak-fire-svg" width="16" height="16" viewBox="0 0 24 24"><path class="octo-streak-flame-mid" fill="rgb(229, 88, 241)" d="M12 2L20 20H4Z"></path></svg><span id="vRow2StreakNum" class="octo-streak-count">487</span></span></div></div>
              <div class="vlist-item"><div class="vlist-row" id="vRow3" role="button" style="position:relative;height:58px;"><span style="position:relative;">Xidintonka</span></div></div>
            </div>
            <div class="ChatDetail" style="flex:1;padding:12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <div class="UserAvatarInfo" style="display:flex;align-items:center;gap:8px;width:220px;">
                  <div class="UserAvatar" style="width:36px;height:36px;border-radius:50%;"></div>
                  <div class="EmojiText" id="bsPeerNick" style="color:rgb(22, 24, 35);">андрюша 🦄</div>
                </div>
                <div id="bsContactPill" tabindex="0" class="pill-action" style="background:#ffffff;color:#161823;display:inline-flex;align-items:center;padding:6px 14px;border-radius:999px;cursor:pointer;">Создать контактные данные</div>
              </div>
            </div>
          </div>
        </main>
      `;
    });

    await site.locator('#vRow1').evaluate((el) => {
      el.classList.add('is-sel');
    });
    await site.locator('#vRow1').click();
    await site.hover('#bsPeerNick');

    await expect
      .poll(() =>
        site.evaluate(() => {
          const row = document.getElementById('vRow1');
          const rowText = document.getElementById('vRow1Text');
          const peerNick = document.getElementById('bsPeerNick');
          const wordmark = document.getElementById('bsWordmarkPath');
          const pill = document.getElementById('bsContactPill');
          return {
            rowBg: getComputedStyle(row).backgroundColor,
            rowBeforeBg: getComputedStyle(row, '::before').backgroundColor,
            rowTextColor: getComputedStyle(rowText).color,
            peerNickColor: getComputedStyle(peerNick).color,
            wordmarkFill: getComputedStyle(wordmark).fill,
            pillAccent: pill.getAttribute('data-octo-md3-accent'),
            pillBg: getComputedStyle(pill).backgroundColor,
            pillColor: getComputedStyle(pill).color,
          };
        }),
      )
      .toEqual({
        rowBg: 'rgb(86, 78, 112)',
        rowBeforeBg: 'rgba(0, 0, 0, 0)',
        rowTextColor: 'rgb(221, 210, 224)',
        peerNickColor: 'rgb(221, 210, 224)',
        wordmarkFill: 'rgb(221, 210, 224)',
        pillAccent: 'tonal',
        pillBg: 'rgb(86, 78, 112)',
        pillColor: 'rgb(221, 210, 224)',
      });

    // Наведение на виртуализованную строку #vRow2 с белым :hover не должно красить её в белый.
    await site.hover('#vRow2');
    await expect
      .poll(() =>
        site.evaluate(() => {
          const row2 = document.getElementById('vRow2');
          const row2Text = document.getElementById('vRow2Text');
          const streakNum = document.getElementById('vRow2StreakNum');
          return {
            surface: row2.getAttribute('data-octo-md3-surface'),
            bg: getComputedStyle(row2).backgroundColor,
            textColor: getComputedStyle(row2Text).color,
            streakColor: getComputedStyle(streakNum).color,
            streakIconAttr: document
              .getElementById('vRow2StreakSvg')
              ?.getAttribute('data-octo-md3-icon'),
          };
        }),
      )
      .toEqual({
        surface: 'chat-hover',
        bg: 'rgb(62, 56, 84)',
        textColor: 'rgb(221, 210, 224)',
        streakColor: 'rgb(229, 88, 241)',
        streakIconAttr: null,
      });

    // Клик по #vRow2 под :hover и увод курсора: выбранная строка должна сразу стать chat-active, а не белой.
    await site.locator('#vRow2').evaluate((el) => {
      document.getElementById('vRow1')?.classList.remove('is-sel');
      el.classList.add('is-sel');
    });
    await site.hover('#bsPeerNick');
    await expect
      .poll(() =>
        site.evaluate(() => {
          const row2 = document.getElementById('vRow2');
          return {
            surface: row2.getAttribute('data-octo-md3-surface'),
            bg: getComputedStyle(row2).backgroundColor,
          };
        }),
      )
      .toEqual({
        surface: 'chat-active',
        bg: 'rgb(86, 78, 112)',
      });

    // Повторное выполнение MD3-скрипта (как при did-finish-load / schedule)
    // не должно падать с ReferenceError по lastScanAt/state, а переключение AMOLED/light обновляет MODE/AMOLED.
    const { syncScript } = require('../src/main/md3-site');
    const darkScript = syncScript(true, false);
    expect(darkScript).toContain('(?:expand|collapse)\\s*sidebar');
    const rerunResult = await site.evaluate((code) => window.eval(code), darkScript);
    expect(rerunResult).toBe(0);
    await expect(site.evaluate(() => Boolean(window.__octoMd3))).resolves.toBe(true);

    await site.evaluate((code) => window.eval(code), syncScript(true, true));
    await expect(
      site.evaluate(() => document.documentElement.getAttribute('data-octo-md3-amoled')),
    ).resolves.toBe('true');

    await site.evaluate((code) => window.eval(code), syncScript(false, false));
    await expect(
      site.evaluate(() => ({
        mode: document.documentElement.getAttribute('data-octo-md3'),
        amoled: document.documentElement.getAttribute('data-octo-md3-amoled'),
      })),
    ).resolves.toEqual({ mode: 'light', amoled: null });
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('MD3 аудит: палитра, подгруппы, узкий рельс 960px, вход в чате, подсказка и радиусы', async () => {
  test.setTimeout(90_000);
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if ((req.url || '').startsWith('/messages')) {
      res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>
        html,body{margin:0;background:#000;color:#fff;font-family:system-ui}
        .DivBodyContainer{margin-left:240px;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:space-between;background:#000}
        .login-card{width:340px;padding:24px;background:#121212;border-radius:12px}
        .login-btn{display:block;width:100%;height:42px;background:#1f1f23;color:#fff;border:0}
        .signup-link{color:#fe2c55}
        footer.DivFooter{width:100%;padding:12px;background:#000;color:#888}
      </style></head><body>
        <div class="DivBodyContainer">
          <div class="login-card">
            <h2>Войдите в TikTok</h2>
            <button class="login-btn" type="button">Введите QR-код</button>
            <div>Ещё нет аккаунта? <a class="signup-link" href="/signup" id="signupLink">Регистрация</a></div>
          </div>
          <footer class="DivFooter" id="chatFooter"><span>© 2026 TikTok</span></footer>
        </div>
      </body></html>`);
      return;
    }
    res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>
      body{margin:0;background:#fff;color:#161823;font-family:system-ui}
      .DivSideNavContainer{width:240px;position:fixed;left:0;top:0;bottom:0}
      .DivBodyContainer{margin-left:240px;min-height:100vh;padding:40px}
      .TUXTooltip-tooltip{position:fixed;background:#fff;color:#161823;padding:8px 12px}
    </style></head><body>
      <div class="DivSideNavContainer" id="sideNav">
        <a href="/foryou">Рекомендации</a>
        <button type="button" id="promoRef" aria-describedby="promoTip">Магазин</button>
      </div>
      <div class="DivBodyContainer"><main>Лента</main></div>
      <div role="tooltip" class="TUXTooltip-tooltip" id="promoTip" style="left:0;top:0">Предложения Киберпонедельника</div>
      <div role="tooltip" class="TUXTooltip-tooltip" id="validTip" style="left:420px;top:240px">Обычная подсказка</div>
    </body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-md3-audit-'));
  let app;

  try {
    // 1. В CSS нет анимируемых радиусов 9999px и :hover:not(.is-on) с 9999px.
    const stylesDir = path.join(__dirname, '../src/renderer/styles');
    const css = fs
      .readdirSync(stylesDir)
      .filter((file) => file.endsWith('.css'))
      .sort()
      .map((file) => fs.readFileSync(path.join(stylesDir, file), 'utf8'))
      .join('\n');
    expect(css).not.toMatch(/\.icon-btn\.is-on[\s\S]{0,160}var\(--md-shape-full\)/);
    expect(css).not.toMatch(/\.timer-btn\.is-on[\s\S]{0,160}var\(--md-shape-full\)/);
    expect(css).not.toMatch(/\.color-reset-btn:hover[\s\S]{0,120}var\(--md-shape-full\)/);
    expect(css).not.toMatch(/\.comp-emoji-chip:hover[\s\S]{0,120}var\(--md-shape-full\)/);

    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: `${baseUrl}/`,
        OCTO_CHAT_URL: `${baseUrl}/messages`,
      },
    });
    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().endsWith('/index.html'),
      'оболочка',
    );
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith(baseUrl),
      'сайт',
    );

    // 2. Подсказка у скрытого сайдбара на (0, 0) скрыта, а обычная в (420, 240) видна.
    await expect
      .poll(() =>
        site.evaluate(() => ({
          promoVis: getComputedStyle(document.getElementById('promoTip')).visibility,
          validVis: getComputedStyle(document.getElementById('validTip')).visibility,
        })),
      )
      .toEqual({ promoVis: 'hidden', validVis: 'visible' });

    // 3. Страница входа /messages в основном окне: не чёрный фон, «Регистрация» в primary.
    await site.goto(`${baseUrl}/messages`);
    await expect
      .poll(() =>
        site.evaluate(() => {
          const link = document.getElementById('signupLink');
          const card = document.querySelector('.login-card');
          return {
            bodyBg: getComputedStyle(document.body).backgroundColor,
            cardSurface: card?.getAttribute('data-octo-md3-surface'),
            signupAccent: link?.getAttribute('data-octo-md3-accent'),
            signupColor: link ? getComputedStyle(link).color : '',
          };
        }),
      )
      .toEqual({
        bodyBg: expect.not.stringMatching(/^rgb\(0,\s*0,\s*0\)$/),
        cardSurface: 'card',
        signupAccent: 'primary-text',
        signupColor: expect.not.stringMatching(/^rgb\(254,\s*44,\s*85\)$/),
      });

    // 4. Палитра команд: hover != active, нет прямоугольного outline, aria-activedescendant, светлая тема.
    await page.evaluate(() => window.octo.cmd('palette'));
    await expect(page.locator('#palette')).toBeVisible();
    await page.evaluate(() => {
      const palette =
        window.octo.themePalettes.find((item) => item.id === 'octo-lavender') ||
        window.octo.themePalettes[0];
      if (palette?.light) {
        window.octoTheme.apply({ dark: false, palette: palette.id, tokens: palette.light });
      }
    });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.locator('#paletteInput').focus();
    const hoveredItem = page.locator('#paletteList .palette-item').nth(6);
    const box = await hoveredItem.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

    const paletteCheck = await page.evaluate(() => {
      const input = document.getElementById('paletteInput');
      const active = document.querySelector('#paletteList .palette-item.is-active');
      const items = document.querySelectorAll('#paletteList .palette-item');
      const hovered = items[6];
      const card = document.querySelector('.palette-card');
      const parse = (s) =>
        s
          .match(/\d+(\.\d+)?/g)
          .slice(0, 3)
          .map(Number);
      const lum = ([r, g, b]) => {
        const ch = (v) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
      };
      const aBg = parse(getComputedStyle(active).backgroundColor);
      const cBg = parse(getComputedStyle(card).backgroundColor);
      const ratio = (Math.max(lum(aBg), lum(cBg)) + 0.05) / (Math.min(lum(aBg), lum(cBg)) + 0.05);
      return {
        outlineStyle: getComputedStyle(input).outlineStyle,
        activedescendant: input.getAttribute('aria-activedescendant'),
        activeId: active?.id,
        activeBg: getComputedStyle(active).backgroundColor,
        hoverBg: getComputedStyle(hovered).backgroundColor,
        lightContrast: ratio,
      };
    });
    expect(paletteCheck.outlineStyle).toBe('none');
    expect(paletteCheck.activedescendant).toBe(paletteCheck.activeId);
    expect(paletteCheck.activeBg).not.toBe(paletteCheck.hoverBg);
    expect(paletteCheck.lightContrast).toBeGreaterThan(1.3);

    await page.evaluate(() => window.octo.cmd('palette'));
    await page.evaluate(() => window.octo.cmd('themeMode', 'dark'));

    // 5. Настройки: подгруппы и стрелки у действий; на 960px меню сворачиваются в рельсы 44x44.
    await page.click('#btnPanel');
    await expect(page.locator('#catPage .panel-subhead').first()).toBeVisible();
    await expect(page.locator('#catPage button[data-cmd="home"] .panel-row-action')).toBeVisible();

    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith('/index.html'),
      );
      if (win) win.setSize(960, 760);
    });
    await expect
      .poll(() =>
        page.evaluate(() => ({
          sideW: Math.round(document.getElementById('appSideNav').getBoundingClientRect().width),
          sideCollapsed: document.getElementById('appSideNav').classList.contains('is-collapsed'),
          navW: Math.round(document.getElementById('settingsNav').getBoundingClientRect().width),
          tileW: Math.round(
            document.querySelector('.settings-nav .panel-cat-head').getBoundingClientRect().width,
          ),
          titleVis: getComputedStyle(document.querySelector('.settings-nav .panel-cat-title'))
            .display,
        })),
      )
      .toEqual({
        sideW: 72,
        sideCollapsed: true,
        navW: 76,
        tileW: 44,
        titleVis: 'none',
      });
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('волновой ползунок плеера: перетаскивание назад/вперёд и зона клика', async () => {
  test.setTimeout(60_000);
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Seek Test</title>
      <style>
        body { margin: 0; background: #000; color: #fff; font-family: system-ui, sans-serif; }
        .DivItemContainerV2 { position: relative; width: 760px; height: 520px; margin: 20px auto; }
        .DivBasicPlayerWrapper { position: relative; width: 480px; height: 440px; background: #111; }
        video { width: 100%; height: 100%; display: block; }
        .DivPlayerProgressWrap { position: absolute; left: 0; right: 0; bottom: 52px; }
        .DivSeekBar { position: relative; width: 100%; height: 4px; cursor: pointer; }
        .DivSeekBarBackground { width: 100%; height: 100%; background: rgba(255,255,255,0.2); }
        .DivSeekBarProgress { width: 62.5%; height: 100%; background: #fe2c55; }
        .DivSeekBarCircle { position: absolute; left: 62.5%; top: -3px; width: 10px; height: 10px; }
        .DivVideoControlBottom { position: absolute; left: 0; right: 0; bottom: 0; height: 44px; display: flex; align-items: center; padding: 0 12px; }
        .NeighborCard { width: 480px; height: 420px; margin: 16px auto 0; position: relative; }
      </style></head><body>
      <div class="DivItemContainerV2">
        <div class="DivBasicPlayerWrapper" id="playerWrap">
          <video id="mainVideo"></video>
          <div class="DivPlayerProgressWrap">
            <div class="DivSeekBar" id="seekBar">
              <div class="DivSeekBarBackground"></div>
              <div class="DivSeekBarProgress" id="seekFill"></div>
              <div class="DivSeekBarCircle" id="seekDot"></div>
            </div>
          </div>
          <div class="DivVideoControlBottom" id="ctrlBar">
            <span id="timeLabel">00:15 / 00:24</span>
          </div>
        </div>
      </div>
      <div class="NeighborCard">
        <video id="neighborVideo"></video>
      </div>
      <script>
        (() => {
          window.__wrapClicks = 0;
          const setupVideo = (el, initialTime, paused) => {
            let t = initialTime;
            let isPaused = paused;
            Object.defineProperty(el, 'duration', { value: 24, configurable: true });
            Object.defineProperty(el, 'paused', { get: () => isPaused, configurable: true });
            Object.defineProperty(el, 'ended', { value: false, configurable: true });
            Object.defineProperty(el, 'currentTime', {
              get: () => t,
              set: (val) => {
                t = Math.max(0, Math.min(24, Number(val) || 0));
                el.dispatchEvent(new Event('seeking'));
                setTimeout(() => el.dispatchEvent(new Event('seeked')), 10);
              },
              configurable: true,
            });
            el.pause = () => { isPaused = true; el.dispatchEvent(new Event('pause')); };
            el.play = () => { isPaused = false; el.dispatchEvent(new Event('play')); return Promise.resolve(); };
          };

          const v = document.getElementById('mainVideo');
          const neighbor = document.getElementById('neighborVideo');
          setupVideo(v, 15, false);
          setupVideo(neighbor, 0, false);

          const wrap = document.getElementById('playerWrap');
          const sb = document.getElementById('seekBar');
          wrap.addEventListener('click', () => {
            window.__wrapClicks += 1;
          });

          // Имитируем поведение плеера TikTok: при нажатии ставит на паузу и ждёт
          // mouseup строго внутри полосы; при уходе курсора за пределы полосы сбрасывает drag.
          let nativeDragging = false;
          let nativeFrac = 0.625;
          sb.addEventListener('mousedown', (e) => {
            nativeDragging = true;
            const r = sb.getBoundingClientRect();
            nativeFrac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
            v.pause();
          });
          sb.addEventListener('mousemove', (e) => {
            if (!nativeDragging) return;
            const r = sb.getBoundingClientRect();
            nativeFrac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
          });
          sb.addEventListener('mouseleave', () => {
            nativeDragging = false;
          });
          sb.addEventListener('mouseup', () => {
            if (!nativeDragging) return;
            nativeDragging = false;
            v.currentTime = nativeFrac * 24;
          });
          sb.addEventListener('click', (e) => {
            e.stopPropagation();
          });
        })();
      </script>
    </body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-seek-drag-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
    });
    await app.firstWindow();
    const page = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith('file://'),
      'полоса заголовка',
    );
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith(url),
      'страница с видео',
    );

    await expect(page.locator('#panelVersion')).toContainText('v');
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }) => {
          const w = BrowserWindow.getAllWindows()[0];
          return Boolean(w && !w.isDestroyed() && w.isVisible());
        }),
      )
      .toBe(true);
    await expect(site.locator('#seekBar')).toHaveAttribute('data-octo-md3-seek-wave', '1');
    await expect(site.locator('#seekBar .octo-md3-seek-canvas')).toBeVisible();

    const box = await site.locator('#seekBar').boundingBox();
    const midY = box.y + box.height / 2;

    const pillVisibleAt = (frac) =>
      site.evaluate((targetFrac) => {
        const canvas = document.querySelector('#seekBar .octo-md3-seek-canvas');
        if (!canvas || !canvas.width || !canvas.height) return false;
        const ctx = canvas.getContext('2d');
        const dpr = Math.max(1, window.devicePixelRatio || 1);
        const startX = Math.max(0, Math.round(canvas.width * (targetFrac - 0.035)));
        const bandW = Math.max(2, Math.round(canvas.width * 0.07));
        const topBand = ctx.getImageData(
          startX,
          Math.round(1.5 * dpr),
          bandW,
          Math.max(1, Math.round(1.5 * dpr)),
        ).data;
        for (let i = 3; i < topBand.length; i += 4) {
          if (topBand[i] > 40) return true;
        }
        return false;
      }, frac);

    // 1. Во время удержания и перетаскивания (даже на паузе) бегунок на canvas двигается в реальном времени.
    await site.mouse.move(box.x + box.width * 0.5, midY);
    await expect
      .poll(() => site.evaluate(() => document.getElementById('seekBar').matches(':hover')))
      .toBe(true);
    await site.mouse.down();
    await site.mouse.move(box.x + box.width * 0.25, midY, { steps: 6 });

    await expect(site.locator('#seekBar')).toHaveAttribute('data-octo-md3-seek-drag', '1');
    await expect.poll(() => pillVisibleAt(0.25)).toBe(true);
    expect(await pillVisibleAt(0.5)).toBe(false);
    expect(await pillVisibleAt(0.625)).toBe(false);

    await site.mouse.up();
    await expect(site.locator('#seekBar')).not.toHaveAttribute('data-octo-md3-seek-drag', '1');
    await expect
      .poll(() => site.evaluate(() => document.getElementById('mainVideo').currentTime))
      .toBeCloseTo(6, 0);

    // 2. Вертикальный уход курсора с тонкой полосы при перетаскивании назад и вперёд не теряет перемотку
    // и не вызывает лишний клик по плееру (паузу/плей).
    await site.evaluate(() => {
      window.__wrapClicks = 0;
      document.getElementById('mainVideo').currentTime = 11;
    });
    await site.mouse.move(box.x + box.width * 0.46, midY);
    await site.mouse.down();
    await site.mouse.move(box.x + box.width * 0.2, midY + 24, { steps: 8 });
    await expect.poll(() => pillVisibleAt(0.2)).toBe(true);
    await site.mouse.up();

    await expect
      .poll(() =>
        site.evaluate(() => ({
          main: Number(document.getElementById('mainVideo').currentTime.toFixed(1)),
          neighbor: document.getElementById('neighborVideo').currentTime,
          clicks: window.__wrapClicks,
        })),
      )
      .toEqual({ main: 4.8, neighbor: 0, clicks: 0 });

    await site.mouse.move(box.x + box.width * 0.2, midY);
    await site.mouse.down();
    await site.mouse.move(box.x + box.width * 0.75, midY - 24, { steps: 8 });
    await expect.poll(() => pillVisibleAt(0.75)).toBe(true);
    await site.mouse.up();

    await expect
      .poll(() =>
        site.evaluate(() => ({
          main: Number(document.getElementById('mainVideo').currentTime.toFixed(1)),
          neighbor: document.getElementById('neighborVideo').currentTime,
          clicks: window.__wrapClicks,
        })),
      )
      .toEqual({ main: 18, neighbor: 0, clicks: 0 });

    // 3. Зона наведения и клика совпадает с 20px высотой волны (7px выше центра 4px полосы).
    await site.mouse.move(box.x + box.width * 0.8, midY - 7);
    await expect
      .poll(() => site.evaluate(() => document.getElementById('seekBar').matches(':hover')))
      .toBe(true);
    await site.mouse.click(box.x + box.width * 0.8, midY - 7);

    await expect
      .poll(() =>
        site.evaluate(() => ({
          main: Number(document.getElementById('mainVideo').currentTime.toFixed(1)),
          clicks: window.__wrapClicks,
        })),
      )
      .toEqual({ main: 19.2, clicks: 0 });

    // Волновой seekbar при воспроизведении рисуется на каждом кадре rAF без 80 мс троттлинга.
    const seekSmoothCheck = await site.evaluate(
      () =>
        new Promise((resolve) => {
          const canvas = document.querySelector('#seekBar .octo-md3-seek-canvas');
          const origClear = window.CanvasRenderingContext2D.prototype.clearRect;
          let draws = 0;
          let frames = 0;
          window.CanvasRenderingContext2D.prototype.clearRect = function (...args) {
            if (this.canvas === canvas) draws += 1;
            return origClear.apply(this, args);
          };
          const tick = () => {
            frames += 1;
            if (frames >= 4) {
              window.CanvasRenderingContext2D.prototype.clearRect = origClear;
              resolve({ hasCanvas: Boolean(canvas), draws, frames });
              return;
            }
            window.requestAnimationFrame(tick);
          };
          window.requestAnimationFrame(tick);
        }),
    );
    expect(seekSmoothCheck.hasCanvas).toBe(true);
    expect(seekSmoothCheck.draws).toBeGreaterThanOrEqual(3);

    // 4. Очистка при выключении MD3 убирает canvas и все атрибуты ползунка.
    await site.evaluate(() => window.__octoMd3.stop());
    expect(
      await site.evaluate(() => ({
        canvas: document.querySelectorAll('#seekBar .octo-md3-seek-canvas').length,
        wave: document.getElementById('seekBar').getAttribute('data-octo-md3-seek-wave'),
        drag: document.getElementById('seekBar').getAttribute('data-octo-md3-seek-drag'),
      })),
    ).toEqual({ canvas: 0, wave: null, drag: null });
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('MD3 устойчив к DOM-clobbering форм, битым href и слайдеру громкости в нижней панели', async () => {
  const md3Site = require('../src/main/md3-site');
  for (const [dark, amoled, lowSpec] of [
    [true, false, false],
    [true, true, false],
    [false, false, false],
    [true, false, true],
  ]) {
    const code = md3Site.syncScript(dark, amoled, lowSpec);
    expect(() => new Function(code)).not.toThrow();
  }

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (req.url === '/detached') {
      res.end(`<!DOCTYPE html>
        <html><body style="margin:0;background:#120a05;color:#fff;">
          <main style="margin-left:80px;height:100vh;position:relative;">
            <article style="width:520px;height:520px;background:#1a1009;">
              <video style="width:100%;height:100%;display:block;"></video>
            </article>
            <div id="detachedDock" style="position:fixed;left:80px;right:0;bottom:0;padding:8px 16px;">
              <div id="zeroSeekBar" data-e2e="video-seek-bar" style="position:relative;width:100%;height:0px;overflow:visible;">
                <div class="Track" style="width:100%;height:4px;"></div>
                <div class="Played" style="width:45%;height:4px;"></div>
                <div class="Thumb" style="width:10px;height:10px;"></div>
              </div>
              <div id="detachedBar" class="ObfuscatedDockBar" style="display:flex;align-items:center;gap:12px;height:40px;width:100%;">
                <span>00:02 / 00:12</span>
              </div>
            </div>
          </main>
        </body></html>`);
      return;
    }
    res.end(`<!DOCTYPE html>
      <html><body style="margin:0;background:#120a05;color:#fff;">
        <div class="DivSideNavContainer" style="position:fixed;left:0;top:0;width:220px;height:600px;">
          <a href="http://[invalid">Битая ссылка</a>
          <form action="/search"><input name="id" value="1" /></form>
        </div>
        <main id="main-content-homepage_hot" style="margin-left:240px;">
          <form class="DivClobberForm" action="/comment"><input name="id" value="2" /></form>
          <div id="videoStage" class="DivBasicPlayerWrapper" style="position:relative;width:540px;height:620px;background:#1a1009;">
            <video style="width:100%;height:100%;display:block;"></video>
            <div id="obfuscatedWrap" style="position:absolute;left:0;right:0;bottom:0;padding:8px 12px;">
              <div id="seekBar" class="DivSeekBar" role="slider" style="position:relative;width:516px;height:14px;">
                <div class="ProgressBarTrack" style="width:100%;height:4px;"></div>
                <div class="ProgressFill" style="width:30%;height:4px;"></div>
                <div class="SeekCircle" style="width:10px;height:10px;"></div>
              </div>
              <div id="bottomBar" class="ObfuscatedControlsRow" style="display:flex;align-items:center;gap:12px;height:40px;">
                <button type="button" id="playBtn" style="width:28px;height:28px;background:transparent;border:0;">
                  <svg id="playSvg" width="18" height="18" viewBox="0 0 24 24" style="color:rgb(26, 16, 9);fill:rgb(26, 16, 9);">
                    <path id="playPath" d="M6 5h4v14H6zm8 0h4v14h-4z" fill="rgb(26, 16, 9)" />
                  </svg>
                </button>
                <span id="timeCode">00:00 / 00:06</span>
                <div class="AutoScrollRow" style="margin-left:auto;display:flex;align-items:center;gap:8px;">
                  <span>Автоматическая прокрутка</span>
                  <div id="autoSwitch" role="switch" aria-checked="false" style="width:36px;height:20px;border-radius:999px;background:rgb(85, 85, 85);">
                    <div style="width:14px;height:14px;border-radius:999px;background:#fff;"></div>
                  </div>
                </div>
                <div id="volumeSlider" role="slider" aria-label="Volume" style="width:68px;height:14px;"></div>
                <button type="button" id="volBtn" style="width:28px;height:28px;background:transparent;border:0;">
                  <svg id="volSvg" width="18" height="18" viewBox="0 0 24 24" style="color:rgb(26, 16, 9);fill:rgb(26, 16, 9);">
                    <path id="volPath" d="M3 9v6h4l5 5V4L7 9H3z" fill="rgb(26, 16, 9)" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </main>
      </body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-md3-resilience-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
    });
    await app.firstWindow();
    await waitForWindow(app, (c) => c.url().startsWith('file://'), 'полоса заголовка');
    const site = await waitForWindow(
      app,
      (c) => c.url().startsWith(url),
      'страница с формой и плеером',
    );

    await expect(site.locator('#seekBar')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-seekbar',
    );
    await expect(site.locator('#seekBar')).toHaveAttribute('data-octo-md3-seek-wave', '1');
    await expect(site.locator('#seekBar .octo-md3-seek-canvas')).toBeVisible();
    await expect(site.locator('#bottomBar')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-controls',
    );
    await expect(site.locator('#volumeSlider')).not.toHaveAttribute(
      'data-octo-md3-surface',
      'player-seekbar',
    );
    await expect(site.locator('#autoSwitch')).toHaveAttribute('data-octo-md3-accent', 'switch-off');
    await expect
      .poll(() =>
        site.evaluate(() => ({
          playIcon: Boolean(
            document.getElementById('playSvg').getAttribute('data-octo-md3-icon') ||
            document.getElementById('playPath').getAttribute('data-octo-md3-icon'),
          ),
          volIcon: Boolean(
            document.getElementById('volSvg').getAttribute('data-octo-md3-icon') ||
            document.getElementById('volPath').getAttribute('data-octo-md3-icon'),
          ),
        })),
      )
      .toEqual({ playIcon: true, volIcon: true });

    await site.goto(`${url}detached`);
    await expect(site.locator('#zeroSeekBar')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-seekbar',
    );
    await expect(site.locator('#zeroSeekBar')).toHaveAttribute('data-octo-md3-seek-wave', '1');
    await expect(site.locator('#zeroSeekBar .octo-md3-seek-canvas')).toBeVisible();
    await expect(site.locator('#detachedBar')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-controls',
    );
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('MD3 текстуры: вложенные свитчи с обёрткой трека и вертикальный ползунок громкости', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html>
      <html>
        <head>
          <style>
            #cinemaRangeVol::-webkit-slider-runnable-track {
              height: 4px;
              border-radius: 4px;
              background: linear-gradient(to right, #8c84a9 100%, rgba(255, 255, 255, 0.2) 100%);
            }
            #cinemaRangeVol::-webkit-slider-thumb {
              -webkit-appearance: none;
              box-sizing: border-box;
              width: 16px;
              height: 20px;
              margin-top: -8px;
              border-radius: 8px;
              border: 0.5px solid rgba(255, 255, 255, 0.2);
              background-color: var(--ui-shape-text-1-on-primary);
            }
          </style>
        </head>
        <body style="margin:0;background:#120a05;color:#fff;">
        <main style="padding:24px;">
          <div class="DivBasicPlayerWrapper" style="position:relative;width:540px;height:620px;background:#1a1009;">
            <video style="width:100%;height:100%;display:block;"></video>
            <div style="position:absolute;left:0;right:0;bottom:0;padding:8px 12px;">
              <div id="bottomRow" class="DivPlayerControls" style="position:relative;display:flex;align-items:center;gap:12px;height:40px;">
                <span>00:00 / 00:06</span>
                <div class="AutoScrollRow" style="margin-left:auto;display:flex;align-items:center;gap:8px;">
                  <span>Автоматическая прокрутка</span>
                  <div id="nestedSwitch" role="switch" aria-checked="false" style="position:relative;width:40px;height:22px;border-radius:9999px;background:rgb(85,85,85);">
                    <input id="nestedSwitchInput" type="checkbox" style="position:absolute;inset:0;opacity:0;" />
                    <div id="nestedSwitchTrack" style="position:relative;width:100%;height:100%;border-radius:9999px;">
                      <div id="nestedSwitchThumb" style="position:absolute;left:3px;top:3px;width:16px;height:16px;border-radius:9999px;background:#fff;"></div>
                    </div>
                  </div>
                </div>
                <div id="tuxVolSlider" role="slider" aria-orientation="vertical" aria-label="Громкость" style="position:relative;width:28px;height:110px;display:flex;flex-direction:column;align-items:center;justify-content:center;">
                  <div id="tuxVolTrack" style="width:4px;height:90px;background:rgba(255,255,255,0.2);"></div>
                  <div id="tuxVolThumb" style="width:14px;height:14px;border-radius:9999px;background:var(--ui-shape-text-1-on-primary);"></div>
                </div>
                <div id="obfVolPopup" style="position:absolute;right:12px;bottom:48px;width:28px;height:112px;background:rgb(40,40,40);">
                  <div id="obfVolBar" style="width:4px;height:84px;margin:14px auto;"></div>
                  <div id="obfVolKnob" style="width:14px;height:14px;background:var(--tux-v2-color-ui-shape-text-1-on-primary);"></div>
                </div>
              </div>
            </div>
          </div>
          <div id="anchoringChrome" data-e2e="anchoring-playback-chrome" style="position:relative;margin-top:24px;width:540px;">
            <div id="anchoringSeekbar" data-e2e="anchoring-progress-bar" class="7937d88b--DivProgressBar" style="position:relative;width:100%;height:12px;">
              <div style="width:50%;height:4px;"></div>
            </div>
            <div id="anchoringToolbar" role="toolbar" style="position:relative;display:flex;align-items:center;justify-content:space-between;height:52px;">
              <span>00:02 / 00:10</span>
              <div data-e2e="cinema-playback-control-volume" style="position:relative;display:flex;align-items:center;height:36px;">
                <button type="button" aria-label="Громкость" style="width:36px;height:36px;"></button>
                <div id="cinemaPanelVol" role="group" data-e2e="cinema-playback-panel-volume" style="position:absolute;left:50%;bottom:calc(100% + 10px);z-index:2;width:44px;height:168px;display:flex;justify-content:center;align-items:center;background:var(--ui-sheet-flat-3);">
                  <div style="position:relative;width:28px;height:136px;display:flex;align-items:center;justify-content:center;">
                    <input id="cinemaRangeVol" type="range" min="0" max="1" step="0.01" value="1" aria-label="Громкость" style="width:136px;height:20px;transform:rotate(-90deg);background:transparent;-webkit-appearance:none;" />
                    <span aria-hidden="true" style="position:absolute;top:50%;width:6px;height:2px;"></span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>
        </body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-md3-textures-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
    });
    await app.firstWindow();
    await waitForWindow(app, (c) => c.url().startsWith('file://'), 'полоса заголовка');
    const site = await waitForWindow(
      app,
      (c) => c.url().startsWith(url),
      'страница с вложенным свитчем и громкостью',
    );

    await expect(site.locator('#nestedSwitch')).toHaveAttribute(
      'data-octo-md3-accent',
      'switch-off',
    );
    await expect(site.locator('#nestedSwitchTrack')).toHaveAttribute(
      'data-octo-md3-accent',
      'switch-track',
    );
    await expect(site.locator('#nestedSwitchThumb')).toHaveAttribute(
      'data-octo-md3-accent',
      'switch-thumb',
    );

    await expect
      .poll(() =>
        site.evaluate(() => ({
          pillBg: getComputedStyle(document.getElementById('nestedSwitch')).backgroundColor,
          trackBg: getComputedStyle(document.getElementById('nestedSwitchTrack')).backgroundColor,
          inputOpacity: getComputedStyle(document.getElementById('nestedSwitchInput')).opacity,
          thumbBg: getComputedStyle(document.getElementById('nestedSwitchThumb')).backgroundColor,
        })),
      )
      .toEqual({
        pillBg: 'rgb(76, 69, 102)', // #4c4566 — surface-container-highest
        trackBg: 'rgba(0, 0, 0, 0)', // внутренняя обёртка не залита плоским outline
        inputOpacity: '0', // скрытый checkbox остаётся невидимым
        thumbBg: 'rgb(140, 132, 169)', // #8c84a9 — outline
      });

    await site.evaluate(() => {
      document.getElementById('nestedSwitch').setAttribute('aria-checked', 'true');
    });

    await expect(site.locator('#nestedSwitch')).toHaveAttribute('data-octo-md3-accent', 'switch');
    await expect
      .poll(() =>
        site.evaluate(() => ({
          pillBg: getComputedStyle(document.getElementById('nestedSwitch')).backgroundColor,
          trackBg: getComputedStyle(document.getElementById('nestedSwitchTrack')).backgroundColor,
          thumbBg: getComputedStyle(document.getElementById('nestedSwitchThumb')).backgroundColor,
        })),
      )
      .toEqual({
        pillBg: 'rgb(140, 132, 169)', // #8c84a9 — primary
        trackBg: 'rgba(0, 0, 0, 0)',
        thumbBg: 'rgb(23, 20, 34)', // #171422 — on-primary
      });

    await expect(site.locator('#tuxVolSlider')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-volume-slider',
    );
    await expect(site.locator('#tuxVolSlider')).not.toHaveAttribute(
      'data-octo-md3-surface',
      'player-seekbar',
    );
    await expect(site.locator('#tuxVolThumb')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-volume-thumb',
    );
    await expect(site.locator('#obfVolPopup')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-volume-slider',
    );
    await expect(site.locator('#obfVolKnob')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-volume-thumb',
    );

    await expect
      .poll(() =>
        site.evaluate(() => ({
          tuxThumbBg: getComputedStyle(document.getElementById('tuxVolThumb')).backgroundColor,
          obfKnobBg: getComputedStyle(document.getElementById('obfVolKnob')).backgroundColor,
          cinemaPanelZ: getComputedStyle(document.getElementById('cinemaPanelVol')).zIndex,
          cinemaVar: getComputedStyle(document.getElementById('cinemaPanelVol'))
            .getPropertyValue('--ui-shape-text-1-on-primary')
            .trim(),
        })),
      )
      .toEqual({
        tuxThumbBg: 'rgb(140, 132, 169)', // #8c84a9 — primary, а не тёмный on-primary
        obfKnobBg: 'rgb(140, 132, 169)',
        cinemaPanelZ: '20',
        cinemaVar: '#8c84a9',
      });

    // Реальные пиксели ручки rotate(-90deg) <input type="range"> в верхней точке (value=1) — светлый primary #8c84a9, а не тёмный #171422.
    const panelShot = await site.locator('#cinemaPanelVol').screenshot();
    const thumbColors = await app.evaluate(({ nativeImage }, b64) => {
      const img = nativeImage.createFromBuffer(Buffer.from(b64, 'base64'));
      const { width, height } = img.getSize();
      const buf = img.toBitmap();
      let hasPrimary = false;
      let hasDarkOnPrimary = false;
      for (let y = 14; y < Math.min(height, 36); y += 1) {
        for (let x = 14; x < Math.min(width, 30); x += 1) {
          const i = (y * width + x) * 4;
          const b = buf[i];
          const g = buf[i + 1];
          const r = buf[i + 2];
          if (Math.abs(r - 140) <= 6 && Math.abs(g - 132) <= 6 && Math.abs(b - 169) <= 6) {
            hasPrimary = true;
          }
          if (Math.abs(r - 23) <= 6 && Math.abs(g - 20) <= 6 && Math.abs(b - 34) <= 6) {
            hasDarkOnPrimary = true;
          }
        }
      }
      return { hasPrimary, hasDarkOnPrimary };
    }, panelShot.toString('base64'));
    expect(thumbColors).toEqual({ hasPrimary: true, hasDarkOnPrimary: false });
    await expect(site.locator('#cinemaPanelVol')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-volume-slider',
    );
    await expect(site.locator('#cinemaPanelVol')).not.toHaveAttribute(
      'data-octo-md3-surface',
      'player-seekbar',
    );
    await expect(site.locator('#anchoringSeekbar')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-seekbar',
    );
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('MD3 не запускает полный перескан от субтитров и fade-анимаций плеера, но красит лайк локально', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html>
      <html><body style="margin:0;background:#121212;color:#fff;">
        <div class="DivSideNavContainer" style="position:fixed;left:0;top:0;width:220px;height:600px;background:#181818;">
          <a href="/foryou"><span>For You</span></a>
        </div>
        <main style="margin-left:240px;padding:16px;">
          <div id="unrelatedCard" style="width:260px;height:60px;background:#121212;margin-bottom:16px;">
            <span id="unrelatedText" style="color:#1b1b1b;">Unrelated card</span>
          </div>
          <div id="playerWrap" class="DivBasicPlayerWrapper" style="position:relative;width:480px;height:520px;background:#000;">
            <video style="width:100%;height:100%;display:block;"></video>
            <div id="captionBox" class="DivCaptionContainer" data-e2e="caption-container">
              <span class="SpanCaptionText">First subtitle</span>
            </div>
            <xg-text-track id="xgTrack"><span>Track 1</span></xg-text-track>
            <div id="playerControls" class="DivPlayerControls" style="position:absolute;left:0;right:0;bottom:0;height:44px;opacity:1;">
              <button type="button" id="playBtn">Play</button>
            </div>
            <div id="actionBar" class="DivActionItemContainer" style="position:absolute;right:12px;bottom:80px;">
              <button type="button" id="likeBtn" class="ButtonActionItem" data-e2e="like-icon" style="width:44px;height:44px;background:rgba(255,255,255,0.12);border:0;">
                <svg id="likeSvg" width="24" height="24" viewBox="0 0 24 24">
                  <path id="likePath" d="M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z" fill="rgb(255, 255, 255)" />
                </svg>
              </button>
            </div>
          </div>
        </main>
      </body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-md3-playback-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: `http://127.0.0.1:${port}/`,
      },
    });

    await app.firstWindow();
    const site = await waitForWindow(
      app,
      (w) => w.url().startsWith(`http://127.0.0.1:${port}`),
      'страница сайта',
    );
    expect(site, 'страница сайта не появилась').toBeTruthy();

    await expect
      .poll(() =>
        site.evaluate(() =>
          Boolean(window.__octoMd3 && document.documentElement.dataset.octoMd3 === 'dark'),
        ),
      )
      .toBe(true);
    await expect
      .poll(() =>
        site.evaluate(() =>
          Boolean(
            document.getElementById('unrelatedCard')?.hasAttribute('data-octo-md3-surface') ||
            document.getElementById('unrelatedText')?.hasAttribute('data-octo-md3-fg'),
          ),
        ),
      )
      .toBe(true);

    // Ждём пока пройдут стартовые отложенные сканы после dom-ready (350/600/3000 мс).
    await new Promise((resolve) => setTimeout(resolve, 3400));

    // Наблюдаем за data-octo-md3-probe на посторонней карточке и её тексте: полный scan(document)
    // гарантированно ставит probe (проверяем это первым шагом), а субтитры и локальный лайк — нет.
    const result = await site.evaluate(async () => {
      const card = document.getElementById('unrelatedCard');
      let fullScanProbes = 0;
      const spy = new window.MutationObserver((muts) => {
        for (const m of muts) {
          if (m.attributeName === 'data-octo-md3-probe') fullScanProbes += 1;
        }
      });
      spy.observe(card, {
        attributes: true,
        subtree: true,
        attributeFilter: ['data-octo-md3-probe'],
      });

      // Самопроверка шпиона: прямой полный apply() обязан дать probe > 0.
      window.__octoMd3.apply();
      await new Promise((r) => setTimeout(r, 50));
      const probesFromFullApply = fullScanProbes;
      fullScanProbes = 0;

      // 1. Серия обновлений субтитров + fade-анимация контролов плеера.
      const cap = document.getElementById('captionBox');
      const track = document.getElementById('xgTrack');
      const controls = document.getElementById('playerControls');
      for (let i = 1; i <= 3; i += 1) {
        cap.innerHTML = `<p class="SpanCaptionText">Subtitle cue ${i}</p>`;
        track.innerHTML = `<span>Track cue ${i}</span>`;
        controls.style.opacity = i % 2 ? '0' : '1';
        controls.style.transform = `translateY(${i}px)`;
        await new Promise((r) => setTimeout(r, 150));
      }
      await new Promise((r) => setTimeout(r, 950));
      const probesAfterCaptions = fullScanProbes;

      // 2. Лайк внутри actionBar обновляется локально через scanFragment без полного скана.
      const likePath = document.getElementById('likePath');
      likePath.setAttribute('fill', 'rgb(254, 44, 85)');
      const deadline = Date.now() + 2000;
      let likeActive = false;
      while (Date.now() < deadline) {
        const iconAttr = document.getElementById('likeSvg').getAttribute('data-octo-md3-icon');
        if (iconAttr === 'active') {
          likeActive = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      const probesAfterLike = fullScanProbes;
      spy.disconnect();
      return { probesFromFullApply, probesAfterCaptions, likeActive, probesAfterLike };
    });

    expect(result.probesFromFullApply).toBeGreaterThan(0);
    expect(result.probesAfterCaptions).toBe(0);
    expect(result.likeActive).toBe(true);
    expect(result.probesAfterLike).toBe(0);
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('MD3 лайк в модалке мгновенно переключает дизайн без залипания active и fill', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html>
      <html>
      <head>
        <style>
          body { margin: 0; background: #121212; color: #fff; }
          .obf-like { color: #161823; transition: color 200ms linear; background: transparent; border: 0; width: 44px; height: 44px; }
          .obf-like svg path { fill: currentColor; }
          .div-like svg path { fill: #161823; }
          .div-like.is-liked svg path { fill: #fe2c55; }
          .bar-wrap.is-liked .bar-btn svg path { fill: #fe2c55; }
          .bar-btn svg path { fill: #161823; }
        </style>
      </head>
      <body>
        <div id="unrelatedCard" style="width:240px;height:60px;background:#121212;">
          <span id="unrelatedText" style="color:#1b1b1b;">Unrelated</span>
        </div>
        <div role="dialog" aria-modal="true" style="position:fixed;inset:60px 40px 40px 260px;background:#16161a;">
          <div class="DivBasicPlayerWrapper" style="position:relative;width:480px;height:520px;background:#000;">
            <video style="width:100%;height:100%;display:block;"></video>
            <button type="button" id="obfLikeBtn" class="obf-like" style="position:absolute;right:12px;bottom:140px;color:rgb(254, 44, 85);">
              <span data-e2e="browse-like-icon">
                <svg id="obfLikeSvg" width="24" height="24" viewBox="0 0 24 24">
                  <path id="obfLikePath" d="M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z"/>
                </svg>
              </span>
              <strong id="obfCount">964</strong>
            </button>
            <div id="divLike" class="div-like is-liked" data-e2e="browse-like-icon" style="position:absolute;right:12px;bottom:80px;width:44px;height:44px;cursor:pointer;">
              <svg id="divLikeSvg" width="24" height="24" viewBox="0 0 24 24">
                <path id="divLikePath" d="M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z"/>
              </svg>
            </div>
            <button type="button" id="swapLikeBtn" class="ButtonActionItem" data-e2e="like-icon" style="position:absolute;right:12px;bottom:20px;width:44px;height:44px;background:transparent;border:0;">
              <svg id="swapLikeSvg" width="24" height="24" viewBox="0 0 24 24">
                <path d="M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z" style="fill:rgb(254, 44, 85)"/>
              </svg>
            </button>
          </div>
          <div id="barWrap" class="DivActionItemContainer bar-wrap is-liked" style="position:absolute;right:16px;top:120px;">
            <button type="button" id="barBtn" class="bar-btn" style="width:44px;height:44px;background:transparent;border:0;">
              <svg id="barSvg" width="24" height="24" viewBox="0 0 24 24">
                <path id="barPath" d="M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z"/>
              </svg>
            </button>
          </div>
        </div>
      </body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-e2e-md3-like-toggle-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: `http://127.0.0.1:${port}/`,
      },
    });

    await app.firstWindow();
    const site = await waitForWindow(
      app,
      (w) => w.url().startsWith(`http://127.0.0.1:${port}`),
      'страница сайта',
    );
    expect(site, 'страница сайта не появилась').toBeTruthy();

    await expect
      .poll(() =>
        site.evaluate(() => ({
          mode: document.documentElement.dataset.octoMd3,
          obf: document.getElementById('obfLikeSvg')?.getAttribute('data-octo-md3-icon'),
          div: document.getElementById('divLikeSvg')?.getAttribute('data-octo-md3-icon'),
          swap: document.getElementById('swapLikeSvg')?.getAttribute('data-octo-md3-icon'),
          bar: document.getElementById('barSvg')?.getAttribute('data-octo-md3-icon'),
        })),
      )
      .toEqual({
        mode: 'dark',
        obf: 'active',
        div: 'active',
        swap: 'active',
        bar: 'active',
      });

    await new Promise((resolve) => setTimeout(resolve, 3400));

    const result = await site.evaluate(async () => {
      const card = document.getElementById('unrelatedCard');
      let unrelatedProbes = 0;
      const spy = new window.MutationObserver((muts) => {
        for (const m of muts) {
          if (m.attributeName === 'data-octo-md3-probe') unrelatedProbes += 1;
        }
      });
      spy.observe(card, {
        attributes: true,
        subtree: true,
        attributeFilter: ['data-octo-md3-probe'],
      });

      const waitFor = async (fn, ms = 1200) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (fn()) return true;
          await new Promise((r) => setTimeout(r, 25));
        }
        return fn();
      };

      const obfBtn = document.getElementById('obfLikeBtn');
      const obfSvg = document.getElementById('obfLikeSvg');
      const obfCount = document.getElementById('obfCount');
      const divLike = document.getElementById('divLike');
      const divSvg = document.getElementById('divLikeSvg');
      const swapBtn = document.getElementById('swapLikeBtn');
      const barWrap = document.getElementById('barWrap');
      const barSvg = document.getElementById('barSvg');

      const steps = [];
      for (const liked of [false, true, false, true]) {
        obfBtn.style.color = liked ? 'rgb(254, 44, 85)' : 'rgb(22, 24, 35)';
        obfCount.textContent = liked ? '964' : '963';
        divLike.classList.toggle('is-liked', liked);
        barWrap.classList.toggle('is-liked', liked);
        swapBtn.innerHTML = liked
          ? '<svg id="swapLikeSvg" width="24" height="24" viewBox="0 0 24 24"><path d="M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z" style="fill:rgb(254, 44, 85)"/></svg>'
          : '<svg id="swapLikeSvg" width="24" height="24" viewBox="0 0 24 24"><path d="M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z" style="fill:rgb(22, 24, 35)"/></svg>';
        const ok = await waitFor(() => {
          const check = (el) =>
            liked
              ? el?.getAttribute('data-octo-md3-icon') === 'active'
              : el?.getAttribute('data-octo-md3-icon') !== 'active';
          return (
            check(obfSvg) &&
            check(divSvg) &&
            check(document.getElementById('swapLikeSvg')) &&
            check(barSvg)
          );
        });
        steps.push({
          liked,
          ok,
          obf: obfSvg.getAttribute('data-octo-md3-icon'),
          obfColor: getComputedStyle(obfBtn).color,
          obfInline: obfBtn.style.color,
          obfPathFill: getComputedStyle(document.getElementById('obfLikePath')).fill,
          div: divSvg.getAttribute('data-octo-md3-icon'),
          swap: document.getElementById('swapLikeSvg')?.getAttribute('data-octo-md3-icon'),
          bar: barSvg.getAttribute('data-octo-md3-icon'),
        });
      }

      spy.disconnect();
      return { steps, unrelatedProbes };
    });

    for (const s of result.steps) {
      expect(s.ok, JSON.stringify(s)).toBe(true);
    }
    expect(result.unrelatedProbes).toBe(0);
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('MD3 скин ленты: новая карточка, старт видео и наведение не пересканируют соседние карточки', async () => {
  test.setTimeout(60_000);
  const makeCard = (id) => `
    <article data-e2e="recommend-list-item-container" class="DivItemContainerV2" id="card-${id}" style="height:760px;background:#18181c;padding:12px;box-sizing:border-box;display:flex;gap:12px;">
      <div class="DivBasicPlayerWrapper" style="position:relative;width:400px;height:700px;background:#000;">
        <video id="vid-${id}" muted loop playsinline width="400" height="700" style="width:400px;height:700px;display:block;"></video>
        <div class="DivVideoControlBottom" data-e2e="anchoring-playback-chrome" style="position:absolute;left:0;right:0;bottom:0;height:44px;display:flex;align-items:center;gap:8px;padding:0 10px;background:rgba(0,0,0,0.45);">
          <div class="DivSeekBarContainer" role="slider" aria-valuemin="0" aria-valuemax="100" aria-valuenow="25" style="position:relative;flex:1;height:14px;">
            <div class="DivSeekBarProgress" style="position:absolute;left:0;top:5px;height:4px;width:100%;background:rgba(255,255,255,0.28);"></div>
          </div>
        </div>
      </div>
      <div class="DivActionItemContainer" style="display:flex;flex-direction:column;gap:10px;">
        <button type="button" class="ButtonActionItem" data-e2e="like-icon" aria-label="Like">
          <svg viewBox="0 0 24 24" width="24" height="24"><path fill="rgb(22, 24, 35)" d="M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z"/></svg>
          <span style="color:#161823;">123</span>
        </button>
      </div>
    </article>`;

  const html = `<!doctype html>
  <html lang="ru">
    <head>
      <meta charset="utf-8" />
      <title>TikTok MD3 Feed Incremental</title>
      <style>body { margin: 0; background: #121212; color: #fff; font-family: system-ui, sans-serif; }</style>
    </head>
    <body>
      <main id="feedRoot">
        ${[0, 1, 2, 3, 4, 5].map((i) => makeCard(i)).join('\n')}
      </main>
      <script>
        window.__newCardHtml = ${JSON.stringify(makeCard(99))};
      </script>
    </body>
  </html>`;

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-md3-inc-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: {
        ...process.env,
        OCTO_E2E: '1',
        OCTO_USER_DATA: userData,
        OCTO_HOME_URL: url,
      },
    });
    await app.firstWindow();
    const site = await waitForWindow(
      app,
      (candidate) => candidate.url().startsWith(url),
      'страница ленты',
    );

    await expect
      .poll(() =>
        site.evaluate(() => ({
          mode: document.documentElement.getAttribute('data-octo-md3'),
          card0Done: document.getElementById('card-0')?.dataset?.octoMd3CardDone || '',
          card0Seek: Boolean(document.querySelector('#card-0 [data-octo-md3-seek-wave="1"]')),
        })),
      )
      .toEqual({ mode: 'dark', card0Done: '1', card0Seek: true });

    // Даём стартовым таймерам завершиться до установки шпионов.
    await new Promise((r) => setTimeout(r, 700));

    const result = await site.evaluate(async () => {
      const card0 = document.getElementById('card-0');
      const card5 = document.getElementById('card-5');
      const card5InitiallyDone = card5?.dataset?.octoMd3CardDone || '';

      let probesOnCard0 = 0;
      const spy = new window.MutationObserver((muts) => {
        for (const m of muts) {
          if (m.attributeName === 'data-octo-md3-probe') probesOnCard0 += 1;
        }
      });
      spy.observe(card0, {
        attributes: true,
        subtree: true,
        attributeFilter: ['data-octo-md3-probe'],
      });

      let fullApplyCalls = 0;
      const origApply = window.__octoMd3.apply;
      window.__octoMd3.apply = function (...args) {
        fullApplyCalls += 1;
        return origApply.apply(this, args);
      };
      let navHideScansOnSwipe = 0;
      const origNavHideScan = window.__octoNativeNavHide?.scan;
      if (origNavHideScan) {
        window.__octoNativeNavHide.scan = function (...args) {
          navHideScansOnSwipe += 1;
          return origNavHideScan.apply(this, args);
        };
      }
      let promoScansOnSwipe = 0;
      const origPromoScan = window.__octoPromo?.scan;
      if (origPromoScan) {
        window.__octoPromo.scan = function (...args) {
          promoScansOnSwipe += 1;
          return origPromoScan.apply(this, args);
        };
      }

      // Вставляем новую карточку в обёртке-контейнере (как делает виртуализированная лента TikTok),
      // запускаем видео, SPA pushState и hover.
      const wrap = document.createElement('div');
      wrap.className = 'DivItemWrapper';
      wrap.innerHTML = window.__newCardHtml;
      const newCard = wrap.firstElementChild;
      card0.after(wrap);
      window.history.pushState({}, '', '/@creator_99/video/7700000000000000099');
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx2d = c.getContext('2d');
      ctx2d.fillStyle = '#334';
      ctx2d.fillRect(0, 0, 64, 64);
      const vid = newCard.querySelector('video');
      vid.srcObject = c.captureStream(15);
      await vid.play().catch(() => {});
      const wrapper = newCard.querySelector('.DivBasicPlayerWrapper');
      wrapper.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }));

      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        if (
          newCard.dataset.octoMd3CardDone === '1' &&
          newCard.querySelector('[data-octo-md3-seek-wave="1"]')
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      // Дожидаемся окна отложенных таймеров media-started-playing / did-navigate-in-page.
      await new Promise((r) => setTimeout(r, 700));

      // Имитация спиннера прогрузки и автоповтора на уже оформленной карточке:
      // domObserver не должен запускать повторный PROBE-пересчёт на card-0.
      const probesBeforeLoop = probesOnCard0;
      const card0Wrap = card0.querySelector('.DivBasicPlayerWrapper');
      const card0Vid = card0.querySelector('video');
      if (card0Wrap && card0Vid) {
        card0Wrap.classList.add('xgplayer-isloading');
        const spinner = document.createElement('div');
        spinner.className = 'xg-loading DivLoadingSpinner';
        spinner.innerHTML = '<svg width="24" height="24"><circle cx="12" cy="12" r="10"/></svg>';
        card0Wrap.appendChild(spinner);
        await new Promise((r) => setTimeout(r, 120));
        spinner.remove();
        card0Wrap.classList.remove('xgplayer-isloading');
        card0Wrap.classList.add('xgplayer-playing');
        card0Vid.dispatchEvent(new window.Event('seeking'));
        card0Vid.dispatchEvent(new window.Event('seeked'));
        card0Vid.dispatchEvent(new window.Event('play'));
        card0Vid.dispatchEvent(new window.Event('playing'));
        await new Promise((r) => setTimeout(r, 350));
      }
      const probesDuringLoadLoop = probesOnCard0 - probesBeforeLoop;

      const afterNewCard = {
        newCardDone: newCard.dataset.octoMd3CardDone || '',
        newCardSeek: Boolean(newCard.querySelector('[data-octo-md3-seek-wave="1"]')),
        newCardFg: newCard
          .querySelector('.ButtonActionItem span')
          ?.getAttribute('data-octo-md3-fg'),
        fullApplyCalls,
        navHideScansOnSwipe,
        promoScansOnSwipe,
        probesOnCard0,
        probesDuringLoadLoop,
      };
      spy.disconnect();
      window.__octoMd3.apply = origApply;
      if (origNavHideScan && window.__octoNativeNavHide) {
        window.__octoNativeNavHide.scan = origNavHideScan;
      }
      if (origPromoScan && window.__octoPromo) {
        window.__octoPromo.scan = origPromoScan;
      }

      // Прокрутка к дальней карточке card-5 подхватывает её через IntersectionObserver.
      card5.scrollIntoView();
      const deadline5 = Date.now() + 3000;
      while (Date.now() < deadline5) {
        if (card5.dataset.octoMd3CardDone === '1') break;
        await new Promise((r) => setTimeout(r, 50));
      }
      return {
        card5InitiallyDone,
        card5AfterScroll: card5.dataset.octoMd3CardDone || '',
        card5SeekAfterScroll: Boolean(card5.querySelector('[data-octo-md3-seek-wave="1"]')),
        ...afterNewCard,
      };
    });

    expect(result.newCardDone).toBe('1');
    expect(result.newCardSeek).toBe(true);
    expect(result.newCardFg).toBe('on-surface');
    expect(result.fullApplyCalls).toBe(0);
    expect(result.navHideScansOnSwipe).toBe(0);
    expect(result.promoScansOnSwipe).toBe(0);
    expect(result.probesOnCard0).toBe(0);
    expect(result.probesDuringLoadLoop).toBe(0);
    expect(result.card5InitiallyDone).toBe('');
    expect(result.card5AfterScroll).toBe('1');
    expect(result.card5SeekAfterScroll).toBe(true);
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('MD3 плеер: не перехватывает индикаторы и слайдеры фото-карусели, сохраняя сикбар видео', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html>
      <html><body style="margin:0;background:#120a05;color:#fff;">
        <main id="main-content-homepage_hot">
          <article id="photoCard" class="DivItemContainer" style="position:relative;width:480px;height:520px;background:#18121a;">
            <div class="swiper" data-e2e="swiper-container" style="position:relative;width:480px;height:460px;overflow:hidden;">
              <div class="swiper-wrapper">
                <div class="swiper-slide" style="width:480px;height:460px;">Слайд 1</div>
              </div>
              <div id="innerCarouselSlider" class="DivSlider" role="slider" style="position:relative;width:360px;height:10px;"></div>
            </div>
            <div id="siblingCarouselBar" class="DivProgressBar" role="slider" style="position:relative;width:400px;height:10px;">
              <div class="ProgressFill" style="width:50%;height:4px;"></div>
            </div>
            <button type="button" id="nextSlideBtn" style="position:absolute;right:12px;top:220px;width:36px;height:36px;">→</button>
          </article>
          <article id="videoCard" class="DivItemContainer" style="position:relative;width:480px;height:520px;background:#1a1009;">
            <div class="DivBasicPlayerWrapper" style="position:relative;width:480px;height:460px;">
              <video style="width:480px;height:460px;display:block;"></video>
              <div id="videoSeekBar" class="DivProgressBar" role="slider" style="position:relative;width:440px;height:14px;">
                <div class="ProgressBarTrack" style="width:100%;height:4px;"></div>
                <div class="ProgressFill" style="width:30%;height:4px;"></div>
                <div class="SeekCircle" style="width:10px;height:10px;"></div>
              </div>
            </div>
          </article>
        </main>
        <script>
          window.__slideClicks = 0;
          document.getElementById('nextSlideBtn').addEventListener('click', () => {
            window.__slideClicks += 1;
          });
        </script>
      </body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-md3-photo-carousel-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
    });
    await app.firstWindow();
    await waitForWindow(app, (c) => c.url().startsWith('file://'), 'полоса заголовка');
    const site = await waitForWindow(app, (c) => c.url().startsWith(url), 'страница с каруселью');

    await expect(site.locator('#videoSeekBar')).toHaveAttribute(
      'data-octo-md3-surface',
      'player-seekbar',
    );
    await expect(site.locator('#videoSeekBar')).toHaveAttribute('data-octo-md3-seek-wave', '1');

    await expect(site.locator('#innerCarouselSlider')).not.toHaveAttribute(
      'data-octo-md3-surface',
      'player-seekbar',
    );
    await expect(site.locator('#innerCarouselSlider')).not.toHaveAttribute(
      'data-octo-md3-seek-wave',
      '1',
    );
    await expect(site.locator('#siblingCarouselBar')).not.toHaveAttribute(
      'data-octo-md3-surface',
      'player-seekbar',
    );
    await expect(site.locator('#siblingCarouselBar')).not.toHaveAttribute(
      'data-octo-md3-seek-wave',
      '1',
    );

    await site.click('#nextSlideBtn');
    expect(await site.evaluate(() => window.__slideClicks)).toBe(1);
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('MD3 фиксация: профиль, сторис, закреп, поповер, TikTok Studio dropzone и комментарий', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html><body style="margin:0;background:#161823;color:#fff;"></body></html>',
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-md3-fixes-'));
  let app;

  try {
    app = await electron.launch({
      args: [path.join(__dirname, '..'), '--no-sandbox'],
      env: { ...process.env, OCTO_E2E: '1', OCTO_USER_DATA: userData, OCTO_HOME_URL: url },
    });
    await app.firstWindow();
    await waitForWindow(app, (c) => c.url().startsWith('file://'), 'полоса заголовка');
    const site = await waitForWindow(app, (c) => c.url().startsWith(url), 'тестовая страница');

    // 1. Профиль: прозрачные шапка и панель вкладок, разведение + Создайте плейлист, без фона над «Закреплено».
    await site.evaluate(() => {
      window.history.pushState({}, '', '/@creator_demo');
      document.body.innerHTML = `
        <main id="main-content-profile" style="width:760px;padding:20px;">
          <div id="profileHeadBox" style="width:680px;height:140px;background:#1b1b22;">
            <img data-e2e="user-avatar" width="80" height="80" alt="avatar" />
            <h1 data-e2e="user-title">creator_demo</h1>
          </div>
          <div id="tabRow" style="position:relative;display:flex;align-items:center;width:680px;height:44px;background:#1b1b22;">
            <div role="tablist" id="profileTabs" style="display:flex;gap:16px;background:#1b1b22;width:360px;height:44px;">
              <button type="button" role="tab" data-e2e="videos-tab" aria-selected="true" style="width:100px;height:40px;">Видео</button>
              <button type="button" role="tab" data-e2e="repost-tab" style="width:100px;height:40px;">Репосты</button>
              <button type="button" role="tab" data-e2e="favorites-tab" style="width:100px;height:40px;">Избранное</button>
            </div>
            <div id="playlistOverlap" class="DivPlaylistBtn" style="position:absolute;right:180px;top:6px;width:180px;height:32px;">
              <button type="button" id="playlistBtn" style="color:rgb(254, 44, 85);background:transparent;">+ Создайте плейлист</button>
            </div>
            <div id="profileSort" class="DivSortGroup" role="radiogroup" style="position:absolute;right:0;top:6px;display:flex;gap:4px;">
              <button type="button" aria-pressed="true">Недавнее</button>
              <button type="button">Популярное</button>
              <button type="button">Старое</button>
            </div>
          </div>
          <div data-e2e="user-post-item" id="pinnedCard" style="position:relative;width:220px;height:320px;margin-top:16px;background:#000;">
            <header id="pinnedBand" style="position:absolute;top:0;left:0;width:220px;height:36px;background:#2a2540;">
              <span data-e2e="video-card-badge">Закреплено</span>
            </header>
          </div>
          <div id="storyStrip" style="display:flex;gap:8px;margin-top:16px;">
            <button type="button" id="storyTile" class="StoryAvatarTile" style="width:68px;background:rgb(254,44,85);display:flex;flex-direction:column;align-items:center;">
              <img class="ImgAvatar" width="44" height="44" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" />
              <span id="storyName">very_long_username_overflow</span>
            </button>
          </div>
        </main>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const head = document.getElementById('profileHeadBox');
          const tabs = document.getElementById('profileTabs');
          const tabRow = document.getElementById('tabRow');
          const extra = document.getElementById('playlistOverlap');
          const playlistBtn = document.getElementById('playlistBtn');
          const sortBox = document.getElementById('profileSort');
          const pinnedBand = document.getElementById('pinnedBand');
          const storyTile = document.getElementById('storyTile');
          const storyName = document.getElementById('storyName');
          const er = extra.getBoundingClientRect();
          const sr = sortBox.getBoundingClientRect();
          const overlapsSort =
            Math.min(er.right, sr.right) - Math.max(er.left, sr.left) > 0 &&
            Math.min(er.bottom, sr.bottom) - Math.max(er.top, sr.top) > 0;
          return {
            headBg: getComputedStyle(head).backgroundColor,
            headShadow: getComputedStyle(head).boxShadow,
            tabBg: getComputedStyle(tabs).backgroundColor,
            tabShadow: getComputedStyle(tabs).boxShadow,
            tabWrap: tabRow.getAttribute('data-octo-md3-tab-wrap'),
            extraAttr: extra.getAttribute('data-octo-md3-tab-extra'),
            extraPos: getComputedStyle(extra).position,
            sortAttr: sortBox.getAttribute('data-octo-md3-tab-extra'),
            overlapsSort,
            playlistAccent: playlistBtn.getAttribute('data-octo-md3-accent'),
            pinnedBandHdr: pinnedBand.getAttribute('data-octo-s-hdr'),
            pinnedBandBg: getComputedStyle(pinnedBand).backgroundColor,
            storyAccent: storyTile.getAttribute('data-octo-md3-accent'),
            storyOverflow: getComputedStyle(storyName).textOverflow,
          };
        }),
      )
      .toEqual({
        headBg: 'rgba(0, 0, 0, 0)',
        headShadow: 'none',
        tabBg: 'rgba(0, 0, 0, 0)',
        tabShadow: 'none',
        tabWrap: '1',
        extraAttr: '1',
        extraPos: 'static',
        sortAttr: '1',
        overlapsSort: false,
        playlistAccent: 'primary-text',
        pinnedBandHdr: null,
        pinnedBandBg: 'rgba(0, 0, 0, 0)',
        storyAccent: null,
        storyOverflow: 'ellipsis',
      });

    // Повторное изменение DOM не должно сбрасывать data-octo-md3-tab-extra на втором проходе.
    await site.evaluate(() => {
      const marker = document.createElement('span');
      marker.id = 'rescanProbe';
      document.getElementById('main-content-profile').appendChild(marker);
    });
    await site.waitForTimeout(350);
    expect(
      await site.evaluate(() => ({
        extraAttr: document
          .getElementById('playlistOverlap')
          .getAttribute('data-octo-md3-tab-extra'),
        extraPos: getComputedStyle(document.getElementById('playlistOverlap')).position,
      })),
    ).toEqual({
      extraAttr: '1',
      extraPos: 'static',
    });

    // 2. Поповер аватарки без двойной рамки и комментарий без поглощения [↑].
    await site.evaluate(() => {
      document.body.innerHTML = `
        <div class="TUXPopover-content" id="avatarPop" style="width:200px;border:1px solid #fff;background:#222;">
          <div role="menu" id="innerPopMenu" style="border:1px solid #fff;background:#333;">
            <div role="menuitem">Профиль</div>
            <div role="menuitem">Выйти</div>
          </div>
        </div>
        <aside id="commentCol" style="position:fixed;right:0;top:0;width:360px;height:600px;background:#161823;">
          <div class="DivCommentListContainer" data-e2e="comment-list" id="commentList" style="height:500px;padding-left:16px;border-left:1px solid #444;">
            <div class="DivCommentItemContainer" data-e2e="comment-item">Комментарии</div>
          </div>
          <div class="DivBottomCommentContainer" id="commentBottom" style="display:flex;align-items:center;gap:8px;padding:8px;">
            <div class="DivCommentInput" data-e2e="comment-input" id="commentInp" style="flex:1;display:flex;align-items:center;padding:6px;">
              <div contenteditable="true" id="commentEditor" style="flex:1;min-height:20px;"></div>
              <button type="button">@</button>
            </div>
            <button type="button" data-e2e="comment-post" id="commentPostBtn" style="width:32px;height:32px;">↑</button>
          </div>
        </aside>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const pop = document.getElementById('avatarPop');
          const innerMenu = document.getElementById('innerPopMenu');
          const commentCol = document.getElementById('commentCol');
          const commentList = document.getElementById('commentList');
          const bottom = document.getElementById('commentBottom');
          const inp = document.getElementById('commentInp');
          const post = document.getElementById('commentPostBtn');
          return {
            popBorder: getComputedStyle(pop).borderTopWidth,
            innerPopScope: innerMenu.getAttribute('data-octo-s-pop'),
            innerMenuBorder: getComputedStyle(innerMenu).borderTopWidth,
            innerMenuShadow: getComputedStyle(innerMenu).boxShadow,
            commentColSurface: commentCol.getAttribute('data-octo-md3-surface'),
            commentColBorderLeft: getComputedStyle(commentCol).borderLeftWidth,
            commentListSurface: commentList.getAttribute('data-octo-md3-surface'),
            commentListScope: commentList.getAttribute('data-octo-s-cmt'),
            commentListBorderLeft: getComputedStyle(commentList).borderLeftWidth,
            bottomScope: bottom.getAttribute('data-octo-s-cinp'),
            bottomBg: getComputedStyle(bottom).backgroundColor,
            inpScope: inp.getAttribute('data-octo-s-cinp'),
            postBtnRadius: getComputedStyle(post).borderTopLeftRadius,
          };
        }),
      )
      .toEqual({
        popBorder: '0px',
        innerPopScope: null,
        innerMenuBorder: '0px',
        innerMenuShadow: 'none',
        commentColSurface: 'comments',
        commentColBorderLeft: '1px',
        commentListSurface: null,
        commentListScope: null,
        commentListBorderLeft: '0px',
        bottomScope: null,
        bottomBg: 'rgba(0, 0, 0, 0)',
        inpScope: '1',
        postBtnRadius: '9999px',
      });

    // 3. TikTok Studio /tiktokstudio/upload: оболочка остаётся page, dropzone становится непрозрачным dropzone.
    await site.evaluate(() => {
      window.history.pushState({}, '', '/tiktokstudio/upload');
      document.body.innerHTML = `
        <div id="app">
          <div id="studioShell" style="width:100vw;height:100vh;background:#ffffff;display:flex;align-items:center;justify-content:center;">
            <div id="uploadCard" style="width:620px;height:420px;background:#ffffff;border-radius:16px;padding:24px;display:flex;">
              <div id="uploadDropzone" style="width:560px;height:360px;border:2px dashed #ccc;background:transparent;">
                <input type="file" id="uploadFileInput" />
                <span>Выберите видео для загрузки</span>
              </div>
            </div>
          </div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const shell = document.getElementById('studioShell');
          const dz = document.getElementById('uploadDropzone');
          return {
            shellSurface: shell.getAttribute('data-octo-md3-surface'),
            dzSurface: dz.getAttribute('data-octo-md3-surface'),
            dzBg: getComputedStyle(dz).backgroundColor,
            dzBorderStyle: getComputedStyle(dz).borderTopStyle,
          };
        }),
      )
      .toEqual({
        shellSurface: 'page',
        dzSurface: 'dropzone',
        dzBg: expect.not.stringMatching(/^rgba\(0,\s*0,\s*0,\s*0\)$/),
        dzBorderStyle: 'dashed',
      });

    // 4. Модальное окно «Поделиться» и исключение двойных рамок / вложенных полей ввода.
    await site.evaluate(() => {
      window.history.pushState({}, '', '/foryou');
      document.body.innerHTML = `
        <div role="dialog" class="TUXModal-container" id="shareBackdrop" style="position:fixed;inset:0;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;">
          <div class="TUXModal-content" id="shareModal" style="width:420px;height:360px;background:#222;border:1px solid #fff;border-radius:16px;">
            <header class="DivHeaderWrapper" id="shareHdr" style="height:56px;display:flex;align-items:center;justify-content:space-between;background:#222;border-bottom:1px solid #444;">
              <button type="button" id="shareSearchBtn" style="width:36px;height:36px;border:1px solid #555;border-radius:12px;">Q</button>
              <span>Поделиться</span>
              <button type="button" id="shareCloseBtn" style="width:36px;height:36px;border:1px solid #555;border-radius:12px;">X</button>
            </header>
            <div style="height:240px;"></div>
            <footer class="DivFooter" id="shareFoot" style="height:56px;background:#222;border-top:1px solid #444;">Отправить</footer>
          </div>
        </div>
        <div class="DivSearchSuggestion" id="searchSugList" style="width:280px;border:1px solid #fff;">Подсказка</div>
        <div class="DivUserCard" id="userInfoCard" style="width:240px;height:80px;border:1px solid #fff;">Автор</div>
        <div class="DivInputWrapper" id="standaloneInp" style="width:240px;height:40px;border:1px solid #fff;"><input type="text" /></div>
        <div data-e2e="search-box" id="outerSearchBox" style="width:260px;height:40px;">
          <div class="DivInputWrapper" id="nestedSearchInp" style="width:220px;height:32px;border:1px solid #fff;"><input type="search" /></div>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const shareBackdrop = document.getElementById('shareBackdrop');
          const shareModal = document.getElementById('shareModal');
          const shareHdr = document.getElementById('shareHdr');
          const shareFoot = document.getElementById('shareFoot');
          const shareSearchBtn = document.getElementById('shareSearchBtn');
          const shareCloseBtn = document.getElementById('shareCloseBtn');
          const searchSugList = document.getElementById('searchSugList');
          const userInfoCard = document.getElementById('userInfoCard');
          const standaloneInp = document.getElementById('standaloneInp');
          const nestedSearchInp = document.getElementById('nestedSearchInp');
          return {
            backdropDlg: shareBackdrop.getAttribute('data-octo-s-dlg'),
            modalDlg: shareModal.getAttribute('data-octo-s-dlg'),
            modalBorder: getComputedStyle(shareModal).borderTopWidth,
            hdrScope: shareHdr.getAttribute('data-octo-s-hdr'),
            hdrBg: getComputedStyle(shareHdr).backgroundColor,
            hdrBorderBottom: getComputedStyle(shareHdr).borderBottomWidth,
            footScope: shareFoot.getAttribute('data-octo-s-foot'),
            footBg: getComputedStyle(shareFoot).backgroundColor,
            footBorderTop: getComputedStyle(shareFoot).borderTopWidth,
            searchBtnRadius: getComputedStyle(shareSearchBtn).borderTopLeftRadius,
            searchBtnBorder: getComputedStyle(shareSearchBtn).borderTopWidth,
            searchBtnBg: getComputedStyle(shareSearchBtn).backgroundColor,
            searchBtnAttr: shareSearchBtn.getAttribute('data-octo-md3-btn'),
            closeBtnRadius: getComputedStyle(shareCloseBtn).borderTopLeftRadius,
            closeBtnBorder: getComputedStyle(shareCloseBtn).borderTopWidth,
            closeBtnBg: getComputedStyle(shareCloseBtn).backgroundColor,
            closeBtnAttr: shareCloseBtn.getAttribute('data-octo-md3-btn'),
            searchListBorder: getComputedStyle(searchSugList).borderTopWidth,
            userCardBorder: getComputedStyle(userInfoCard).borderTopWidth,
            standaloneInpBorder: getComputedStyle(standaloneInp).borderTopWidth,
            nestedSearchInpScope: nestedSearchInp.getAttribute('data-octo-s-inpc'),
          };
        }),
      )
      .toEqual({
        backdropDlg: null,
        modalDlg: '1',
        modalBorder: '0px',
        hdrScope: null,
        hdrBg: 'rgba(0, 0, 0, 0)',
        hdrBorderBottom: '0px',
        footScope: null,
        footBg: 'rgba(0, 0, 0, 0)',
        footBorderTop: '0px',
        searchBtnRadius: '9999px',
        searchBtnBorder: '0px',
        searchBtnBg: 'rgba(0, 0, 0, 0)',
        searchBtnAttr: null,
        closeBtnRadius: '9999px',
        closeBtnBorder: '0px',
        closeBtnBg: 'rgba(0, 0, 0, 0)',
        closeBtnAttr: null,
        searchListBorder: '0px',
        userCardBorder: '0px',
        standaloneInpBorder: '0px',
        nestedSearchInpScope: null,
      });

    // 5. Детальная карточка видео: кнопка «Подписаться», реакции без пилюль-чипов, табы, поиск и пилюли «Реклама»/CapCut.
    await site.evaluate(() => {
      window.history.pushState({}, '', '/@author/video/123456');
      document.body.innerHTML = `
        <div id="fgProbe" style="color: var(--octo-md-on-surface);"></div>
        <div style="padding:16px;">
          <span id="adPill" style="display:inline-block;padding:4px 10px;border-radius:9999px;background:var(--ui-shape-neutral-3);color:var(--ui-shape-text-1-on-neutral);">Реклама</span>
          <a id="capcutPill" style="display:inline-flex;padding:4px 10px;border-radius:9999px;background:var(--tux-v2-color-ui-shape-neutral-3);color:var(--tux-v2-color-ui-shape-text-1-on-neutral);">CapCut · Попробуйте новые эффекты</a>
          <form class="SearchFormWrapper" style="border-radius:9999px;background:#333;padding:4px 12px;margin-top:8px;width:320px;">
            <input id="relatedSearchInput" type="search" class="InputSearch" placeholder="Найти связанный контент" style="border:1px solid #858585;outline:1px solid #858585;width:100%;" />
          </form>
          <form class="css-obf-form" style="border-radius:9999px;background:#333;padding:4px 12px;margin-top:8px;width:320px;display:flex;">
            <input id="obfRelatedSearch" type="text" placeholder="Найти связанный контент" style="border:1px solid #858585;outline:1px solid #858585;flex:1;" />
            <button type="submit">Q</button>
          </form>
          <div data-e2e="search-box" id="wrappedSearchBox" style="border-radius:14px;background:#333;padding:4px 12px;margin-top:8px;width:320px;">
            <form id="innerSearchForm" style="border:1px solid #858585;outline:1px solid #858585;display:flex;">
              <input id="bareBoxInput" type="text" style="border:1px solid #858585;outline:1px solid #858585;width:100%;" />
            </form>
          </div>
        </div>
        <aside id="detailCol" class="DivContentContainer CommentCol" style="position:fixed;right:0;top:0;width:440px;height:620px;background:#161823;padding:12px;">
          <div class="DivAuthorCard" style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <span>sv1nota155</span>
            <button type="button" data-e2e="browse-follow" class="TUXButton TUXButton--primary" id="detailFollowBtn" style="padding:6px 16px;">Подписаться</button>
          </div>
          <div class="DivFlexCenterRow" id="detailActions" style="display:flex;gap:12px;margin-bottom:12px;">
            <button type="button" id="actLike" style="display:flex;align-items:center;height:32px;background:transparent;"><span data-e2e="browse-like-icon" style="width:32px;height:32px;border-radius:50%;"></span><strong data-e2e="browse-like-count">153.5K</strong></button>
            <button type="button" id="actComment" disabled style="display:flex;align-items:center;height:32px;background:transparent;"><span data-e2e="browse-comment-icon" style="width:32px;height:32px;border-radius:50%;"></span><strong data-e2e="browse-comment-count">576</strong></button>
            <button type="button" id="actFav" aria-pressed="true" style="display:flex;align-items:center;height:32px;background:transparent;"><span data-e2e="undefined-icon" style="width:32px;height:32px;border-radius:50%;"></span><strong data-e2e="undefined-count">17.3K</strong></button>
          </div>
          <div class="DivTabMenuContainer" id="detailTabMenu" style="display:flex;gap:16px;background:#191919;padding:8px 0;">
            <div role="tab" class="DivTabItem IsActive" aria-selected="true" id="detailActiveTab" style="border-bottom:2px solid #fff;">Комментарии (576)</div>
            <div role="tab" class="DivTabItem" aria-selected="false">Видео автора</div>
          </div>
          <div class="DivCommentListContainer" data-e2e="comment-list" style="height:260px;">
            <div class="DivCommentItemContainer" data-e2e="comment-item">Первый</div>
          </div>
          <div id="detailBottomWrap" class="DivCommentInputContainer" style="background:#191919;padding:8px;">
            <div class="DivCommentInput" data-e2e="comment-input" style="display:flex;align-items:center;padding:4px 8px;">
              <form style="display:flex;align-items:center;gap:4px;">
                <button type="submit" id="commentAtBtn" data-e2e="comment-at-icon">@</button>
                <button type="submit" id="commentEmojiBtn" data-e2e="comment-emoji-icon">☺</button>
              </form>
            </div>
          </div>
        </aside>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const onSurfaceColor = getComputedStyle(document.getElementById('fgProbe')).color;
          const followBtn = document.getElementById('detailFollowBtn');
          const detailActions = document.getElementById('detailActions');
          const actLike = document.getElementById('actLike');
          const actComment = document.getElementById('actComment');
          const actFav = document.getElementById('actFav');
          const detailTabMenu = document.getElementById('detailTabMenu');
          const detailActiveTab = document.getElementById('detailActiveTab');
          const adPill = document.getElementById('adPill');
          const capcutPill = document.getElementById('capcutPill');
          const relatedSearch = document.getElementById('relatedSearchInput');
          const obfRelatedSearch = document.getElementById('obfRelatedSearch');
          const innerSearchForm = document.getElementById('innerSearchForm');
          const bareBoxInput = document.getElementById('bareBoxInput');
          const detailBottomWrap = document.getElementById('detailBottomWrap');
          const commentAtBtn = document.getElementById('commentAtBtn');
          const commentEmojiBtn = document.getElementById('commentEmojiBtn');
          return {
            followScope: followBtn.getAttribute('data-octo-s-pri'),
            followBg: getComputedStyle(followBtn).backgroundColor,
            actionsSurface: detailActions.getAttribute('data-octo-md3-surface'),
            actLikeSurface: actLike.getAttribute('data-octo-md3-surface'),
            actCommentSurface: actComment.getAttribute('data-octo-md3-surface'),
            actFavSurface: actFav.getAttribute('data-octo-md3-surface'),
            actCommentBg: getComputedStyle(actComment).backgroundColor,
            actFavBg: getComputedStyle(actFav).backgroundColor,
            tabMenuScope: detailTabMenu.getAttribute('data-octo-s-tlst'),
            tabMenuBg: getComputedStyle(detailTabMenu).backgroundColor,
            activeTabBottomLeft: getComputedStyle(detailActiveTab).borderBottomLeftRadius,
            activeTabBottomRight: getComputedStyle(detailActiveTab).borderBottomRightRadius,
            adColorMatch: getComputedStyle(adPill).color === onSurfaceColor,
            capcutColorMatch: getComputedStyle(capcutPill).color === onSurfaceColor,
            relatedSearchBorder: getComputedStyle(relatedSearch).borderTopWidth,
            relatedSearchOutline: getComputedStyle(relatedSearch).outlineStyle,
            obfSearchBorder: getComputedStyle(obfRelatedSearch).borderTopWidth,
            obfSearchOutline: getComputedStyle(obfRelatedSearch).outlineStyle,
            innerSearchFormBorder: getComputedStyle(innerSearchForm).borderTopWidth,
            innerSearchFormOutline: getComputedStyle(innerSearchForm).outlineStyle,
            bareBoxBorder: getComputedStyle(bareBoxInput).borderTopWidth,
            bareBoxOutline: getComputedStyle(bareBoxInput).outlineStyle,
            bottomWrapBg: getComputedStyle(detailBottomWrap).backgroundColor,
            atBtnPri: commentAtBtn.getAttribute('data-octo-s-pri'),
            atBtnBg: getComputedStyle(commentAtBtn).backgroundColor,
            emojiBtnPri: commentEmojiBtn.getAttribute('data-octo-s-pri'),
            emojiBtnBg: getComputedStyle(commentEmojiBtn).backgroundColor,
          };
        }),
      )
      .toEqual({
        followScope: '1',
        followBg: expect.not.stringMatching(/^rgba\(0,\s*0,\s*0,\s*0\)$/),
        actionsSurface: null,
        actLikeSurface: null,
        actCommentSurface: null,
        actFavSurface: null,
        actCommentBg: 'rgba(0, 0, 0, 0)',
        actFavBg: 'rgba(0, 0, 0, 0)',
        tabMenuScope: '1',
        tabMenuBg: 'rgba(0, 0, 0, 0)',
        activeTabBottomLeft: '0px',
        activeTabBottomRight: '0px',
        adColorMatch: true,
        capcutColorMatch: true,
        relatedSearchBorder: '0px',
        relatedSearchOutline: 'none',
        obfSearchBorder: '0px',
        obfSearchOutline: 'none',
        innerSearchFormBorder: '0px',
        innerSearchFormOutline: 'none',
        bareBoxBorder: '0px',
        bareBoxOutline: 'none',
        bottomWrapBg: 'rgba(0, 0, 0, 0)',
        atBtnPri: null,
        atBtnBg: 'rgba(0, 0, 0, 0)',
        emojiBtnPri: null,
        emojiBtnBg: 'rgba(0, 0, 0, 0)',
      });

    // 6. Страница /following («Подписки»): фон контейнера и верхняя лента аватарок без заливки акцентом.
    await site.evaluate(() => {
      window.history.pushState({}, '', '/following');
      document.body.innerHTML = `
        <div id="followingPage" data-e2e="following-page" class="DivFollowingPage" style="width:900px;height:600px;background:transparent;">
          <div id="followingTray" data-e2e="following-list" class="DivFollowingTray" style="display:flex;gap:10px;padding:12px;">
            <button type="button" id="flwTile1" data-e2e="following-item" style="width:64px;height:76px;background:transparent;"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" width="48" height="48" style="width:48px;height:48px;border-radius:50%;" /><span>metawka</span></button>
            <button type="button" id="flwTile2" data-e2e="following-item" style="width:64px;height:76px;background:transparent;"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" width="48" height="48" style="width:48px;height:48px;border-radius:50%;" /><span>patue</span></button>
            <button type="button" id="flwTile3" data-e2e="following-item" style="width:64px;height:76px;background:transparent;"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" width="48" height="48" style="width:48px;height:48px;border-radius:50%;" /><span>ynchq</span></button>
            <button type="button" id="flwTile4" data-e2e="following-item" style="width:64px;height:76px;background:transparent;"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" width="48" height="48" style="width:48px;height:48px;border-radius:50%;" /><span>ozonby</span></button>
          </div>
          <button type="button" id="realFollowedBtn" data-e2e="follow-button" class="Following" aria-pressed="true" style="padding:6px 16px;">Подписки</button>
        </div>
      `;
    });

    await expect
      .poll(() =>
        site.evaluate(() => {
          const followingPage = document.getElementById('followingPage');
          const followingTray = document.getElementById('followingTray');
          const flwTile1 = document.getElementById('flwTile1');
          const realFollowedBtn = document.getElementById('realFollowedBtn');
          return {
            pageTon: followingPage.getAttribute('data-octo-s-ton'),
            pageBg: getComputedStyle(followingPage).backgroundColor,
            traySurface: followingTray.getAttribute('data-octo-md3-surface'),
            tilePri: flwTile1.getAttribute('data-octo-s-pri'),
            tileTon: flwTile1.getAttribute('data-octo-s-ton'),
            tileSurface: flwTile1.getAttribute('data-octo-md3-surface'),
            tileBg: getComputedStyle(flwTile1).backgroundColor,
            followedBtnTon: realFollowedBtn.getAttribute('data-octo-s-ton'),
          };
        }),
      )
      .toEqual({
        pageTon: null,
        pageBg: 'rgba(0, 0, 0, 0)',
        traySurface: null,
        tilePri: null,
        tileTon: null,
        tileSurface: null,
        tileBg: 'rgba(0, 0, 0, 0)',
        followedBtnTon: '1',
      });
  } finally {
    if (app) await app.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('md3-site: кэширование siteCss, shadowCss и syncScript изолировано от мутаций и порядка ключей', () => {
  const md3Site = require('../src/main/md3-site');

  const customA = { primary: '#aa3366', surface: '#12101a' };
  const customB = { surface: '#12101a', primary: '#aa3366' };

  const css1 = md3Site.siteCss(true, 'custom', customA, false, false);
  const css2 = md3Site.siteCss(true, 'custom', customB, false, false);
  expect(css2).toBe(css1);

  customA.primary = '#3366aa';
  const css3 = md3Site.siteCss(true, 'custom', customA, false, false);
  expect(css3).not.toBe(css1);
  expect(css3).toBe(
    md3Site.siteCss(true, 'custom', { surface: '#12101a', primary: '#3366aa' }, false, false),
  );

  const shadow1 = md3Site.shadowCss(false, 'custom', customB, false, false);
  const shadow2 = md3Site.shadowCss(
    false,
    'custom',
    { surface: '#12101a', primary: '#aa3366' },
    false,
    false,
  );
  expect(shadow2).toBe(shadow1);
  expect(md3Site.shadowCss(true, 'custom', customB, true, false)).not.toBe(shadow1);

  const script1 = md3Site.syncScript(true, false, false, true);
  const script2 = md3Site.syncScript(true, false, false, true);
  expect(script2).toBe(script1);
  expect(md3Site.syncScript(true, true, false, true)).not.toBe(script1);
  expect(md3Site.syncScript(true, false, true, true)).not.toBe(script1);
  expect(md3Site.syncScript(true, false, false, false)).not.toBe(script1);

  const subScript = md3Site.syncScript(true, false, false, true, { subframe: true });
  expect(subScript).not.toBe(script1);
  expect(subScript).not.toContain('installReelFreeze');
  expect(subScript).not.toContain('installReelVeil');
  expect(script1.length - subScript.length).toBeGreaterThan(30000);

  const acorn = require('acorn');
  acorn.parse(script1, { ecmaVersion: 2023 });
  acorn.parse(subScript, { ecmaVersion: 2023 });
  acorn.parse(md3Site.CLEANUP_JS, { ecmaVersion: 2023 });

  const { Linter } = require('eslint');
  const linter = new Linter();
  const lintMsgs = linter.verify(script1, [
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
          URL: 'readonly',
          console: 'readonly',
          Element: 'readonly',
          HTMLAnchorElement: 'readonly',
          HTMLVideoElement: 'readonly',
          IntersectionObserver: 'readonly',
          Node: 'readonly',
          PerformanceObserver: 'readonly',
          cancelAnimationFrame: 'readonly',
          cancelIdleCallback: 'readonly',
          location: 'readonly',
          performance: 'readonly',
          requestAnimationFrame: 'readonly',
          requestIdleCallback: 'readonly',
        },
      },
      linterOptions: { reportUnusedDisableDirectives: 'off' },
      rules: {
        'no-undef': 'error',
        'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
        'prefer-const': ['error', { destructuring: 'all' }],
        curly: ['error', 'multi-line'],
      },
    },
  ]);
  expect(lintMsgs).toEqual([]);
});
