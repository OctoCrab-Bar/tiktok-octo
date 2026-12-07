'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect, _electron: electron } = require('@playwright/test');

async function waitForFileWindow(app) {
  let page = app.windows().find((candidate) => candidate.url().startsWith('file://'));
  for (let attempt = 0; attempt < 60 && !page; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    page = app.windows().find((candidate) => candidate.url().startsWith('file://'));
  }
  if (page) {
    await page.waitForLoadState('load');
    await page.waitForFunction(() => Boolean(document.querySelector('#panel')?.dataset?.view));
  }
  return page;
}

function readState(userData) {
  try {
    return JSON.parse(fs.readFileSync(path.join(userData, 'octo-state.json'), 'utf8'));
  } catch {
    return {};
  }
}

function launch(userData) {
  return electron.launch({
    args: [path.join(__dirname, '..'), '--no-sandbox'],
    env: {
      ...process.env,
      OCTO_E2E: '1',
      OCTO_USER_DATA: userData,
      OCTO_HOME_URL: 'about:blank',
    },
  });
}

test('произвольный цвет палитры и покомпонентная кастомизация интерфейса', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-uicustom-'));
  let app;

  try {
    app = await launch(userData);
    await app.firstWindow();
    const page = await waitForFileWindow(app);
    expect(page, 'окно с полосой заголовка не появилось').toBeTruthy();

    await page.click('#btnPanel');
    await expect(page.locator('#panel')).toBeVisible();
    await page.click('[data-cat-head="cosmetics"]');

    // 1. Выбор произвольного цвета палитры (primary + surface) через редактор.
    await page.fill('#themeCustomPrimaryHex', '#e91e63');
    await page.locator('#themeCustomPrimaryHex').dispatchEvent('change');
    await page.fill('#themeCustomSurfaceHex', '#140c18');
    await page.locator('#themeCustomSurfaceHex').dispatchEvent('change');

    await expect(page.locator('html')).toHaveAttribute('data-palette', 'custom');
    await expect.poll(() => readState(userData).themePalette).toBe('custom');
    await expect
      .poll(() => readState(userData).themeCustom)
      .toMatchObject({
        primary: '#e91e63',
        surface: '#140c18',
      });

    const appliedVars = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        primary: cs.getPropertyValue('--md-primary').trim(),
        surface: cs.getPropertyValue('--md-surface').trim(),
      };
    });
    expect(appliedVars.primary).toBe('#e91e63');
    expect(appliedVars.surface).toBe('#140c18');

    // Проверка MD3 Expressive ползунков краски (Hue / Saturation / Lightness).
    await page.locator('#themeCustomRoleTabs [data-color-role="primary"]').click();
    await page.locator('#themeCustomHue').fill('200');
    await page.locator('#themeCustomHue').dispatchEvent('input');
    await expect.poll(() => readState(userData).themeCustom?.primary).not.toBe('#e91e63');
    const hueSliderPct = await page.evaluate(() =>
      document.getElementById('themeCustomHue')?.style.getPropertyValue('--slider-pct'),
    );
    expect(hueSliderPct).toContain('%');

    // 2. Переход в раздел «Компоненты» и кастомизация бренда, кнопки настроек и кнопки назад.
    await page.click('#btnOpenComponentsCat');
    await expect(page.locator('#catComponents')).toBeVisible();
    await expect(page.locator('#compTabElement')).toBeVisible();

    // Бренд: своё название и эмодзи-иконка.
    await page.selectOption('#compSelect', 'brand');
    await page.fill('#compLabelInput', 'My Custom Octo');
    await page.locator('#compLabelInput').dispatchEvent('change');
    await page.selectOption('#compIconType', 'emoji');
    await page.locator('#compIconEmojiChips [data-emoji="⚡"]').click();

    await expect(page.locator('.brand-custom-label')).toHaveText('My Custom Octo');
    await expect(page.locator('.brand .octo-custom-icon--emoji')).toHaveText('⚡');
    expect(await page.title()).toBe('My Custom Octo');

    // Кнопка настроек: переименование, иконка из набора (вкладка «Элемент») + цвета и шрифт (вкладка «Стиль»).
    await page.selectOption('#compSelect', 'btnPanel');
    await page.fill('#compLabelInput', 'Пульт');
    await page.locator('#compLabelInput').dispatchEvent('change');
    await page.selectOption('#compIconType', 'preset');
    await page.locator('#compIconPresetGrid [data-icon-preset="star"]').click();

    await page.click('#compSubTabs [data-comp-tab="style"]');
    await expect(page.locator('#compTabStyle')).toBeVisible();
    await page.fill('#compFgHex', '#ffffff');
    await page.locator('#compFgHex').dispatchEvent('change');
    await page.fill('#compBgHex', '#6a1b9a');
    await page.locator('#compBgHex').dispatchEvent('change');
    await page.selectOption('#compFontPreset', 'custom-name');
    await page.fill('#compFontNameInput', 'Fira Code');
    await page.click('#compFontNameApply');

    await expect(page.locator('#btnPanel .settings-label')).toHaveText('Пульт');
    await expect(page.locator('#btnPanel .octo-custom-icon--svg svg')).toBeVisible();
    const btnPanelStyles = await page.evaluate(() => {
      const btn = document.getElementById('btnPanel');
      return {
        color: btn.style.color,
        bg: btn.style.background,
        font: btn.style.fontFamily,
      };
    });
    expect(btnPanelStyles.color).toBe('rgb(255, 255, 255)');
    expect(btnPanelStyles.bg).toContain('106, 27, 154');
    expect(btnPanelStyles.font).toContain('Fira Code');

    // Своя картинка-иконка из файла для кнопки «Главная».
    await page.click('#compSubTabs [data-comp-tab="element"]');
    const sampleIcon = path.join(__dirname, '../src/renderer/assets/octo-logo-mark.png');
    await page.selectOption('#compSelect', 'btnHome');
    await page.evaluate(
      (filePath) => window.octo.cmd('uiCustomIconPick', { id: 'btnHome', filePath }),
      sampleIcon,
    );
    await expect(page.locator('#btnHome .octo-custom-icon--img')).toBeVisible();
    expect(fs.existsSync(path.join(userData, 'ui-icons', 'btnHome.png'))).toBe(true);

    // Скрытие компонента и подсказка.
    await page.selectOption('#compSelect', 'btnForward');
    await page.fill('#compTooltipInput', 'Шаг вперёд');
    await page.locator('#compTooltipInput').dispatchEvent('change');
    await page.click('#compHiddenRow');
    await expect(page.locator('#btnForward')).toBeHidden();
    await expect(page.locator('#btnForward')).toHaveAttribute('title', 'Шаг вперёд');

    // Сброс одного компонента возвращает кнопку «Вперёд».
    await page.click('#compResetBtn');
    await expect(page.locator('#btnForward')).toBeVisible();
    await expect.poll(() => readState(userData).uiCustom?.btnForward).toBeUndefined();

    // Перезапуск: кастомизация и цвет палитры сохраняются.
    await app.close();
    app = await launch(userData);
    await app.firstWindow();
    const restarted = await waitForFileWindow(app);
    await expect(restarted.locator('html')).toHaveAttribute('data-palette', 'custom');
    await expect(restarted.locator('.brand-custom-label')).toHaveText('My Custom Octo');
    await expect(restarted.locator('#btnPanel .settings-label')).toHaveText('Пульт');
    await expect(restarted.locator('#btnHome .octo-custom-icon--img')).toBeVisible();

    // Полный сброс всех компонентов.
    await restarted.click('#btnPanel');
    await restarted.click('[data-cat-head="components"]');
    await restarted.click('#compSubTabs [data-comp-tab="element"]');
    await restarted.click('#compResetAllBtn');
    await expect(restarted.locator('.brand-custom-label')).toHaveCount(0);
    await expect(restarted.locator('#btnPanel .settings-label')).toHaveText('Настройки');
    await expect(restarted.locator('#btnHome .octo-custom-icon')).toHaveCount(0);
    await expect.poll(() => Object.keys(readState(userData).uiCustom || {})).toHaveLength(0);
  } finally {
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('свои кнопки в верхней полосе, все страницы, пипетка и дочернее окно', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-topbar-allpages-'));
  let app;

  try {
    app = await launch(userData);
    await app.firstWindow();
    const page = await waitForFileWindow(app);
    expect(page, 'окно с полосой заголовка не появилось').toBeTruthy();

    await page.click('#btnPanel');
    await expect(page.locator('#panel')).toBeVisible();
    await page.click('[data-cat-head="components"]');
    await expect(page.locator('#catComponents')).toBeVisible();

    // 1. Добавление своих кнопок в верхнюю полосу и переключение встроенных.
    await page.selectOption('#topbarBtnAction', 'mute');
    await page.fill('#topbarBtnLabel', 'Тишина');
    await page.fill('#topbarBtnTooltip', 'Быстрый звук');
    await page.selectOption('#topbarBtnSlot', 'extra');
    await page.click('#topbarBtnSubmit');

    const customMuteBtn = page.locator('#customToolsGroup [data-custom-btn-id]').first();
    await expect(customMuteBtn).toBeVisible();
    await expect(customMuteBtn.locator('.octo-custom-label')).toHaveText('Тишина');
    await expect.poll(() => readState(userData).topbarButtons?.length || 0).toBe(1);

    // Клик по своей кнопке выполняет команду (переключает звук).
    await customMuteBtn.click();
    await expect(page.locator('#btnMute')).toHaveAttribute('aria-pressed', 'true');
    await expect(customMuteBtn).toHaveAttribute('aria-pressed', 'true');

    // Добавим вторую кнопку в левую навигацию и сдвинем её вверх.
    await page.selectOption('#topbarBtnAction', 'openUrl');
    await page.fill('#topbarBtnUrl', '/following');
    await page.fill('#topbarBtnLabel', 'Лента');
    await page.selectOption('#topbarBtnSlot', 'nav');
    await page.selectOption('#topbarBtnIconType', 'emoji');
    await page.locator('#topbarBtnEmojiChips [data-tb-emoji="⭐"]').click();
    await page.click('#topbarBtnSubmit');

    await expect(page.locator('#navGroup [data-custom-btn-id]')).toHaveCount(1);
    await expect(page.locator('#topbarCustomList .tb-custom-row')).toHaveCount(2);
    await page
      .locator('#topbarCustomList .tb-custom-row')
      .nth(1)
      .locator('[data-tb-act="up"]')
      .click();
    await expect.poll(() => readState(userData).topbarButtons?.[0]?.label).toBe('Лента');

    // Скрытие встроенной кнопки полосы через чипы.
    await page.click('#topbarBuiltinChips [data-tb-toggle-builtin="btnTop"]');
    await expect(page.locator('#btnTop')).toBeHidden();

    // 2. Кастомизация элементов на других страницах («Боковое меню» и «Настройки · Плеер»).
    await page.click('#compSubTabs [data-comp-tab="element"]');
    await expect(page.locator('#compTabElement')).toBeVisible();
    await page.selectOption('#compPageSelect', 'sidenav');
    await page.selectOption('#compSelect', 'sn:foryou');
    await page.fill('#compLabelInput', 'Для тебя');
    await page.locator('#compLabelInput').dispatchEvent('change');
    await page.click('#compSubTabs [data-comp-tab="style"]');
    await page.fill('#compBgHex', '#1b5e20');
    await page.locator('#compBgHex').dispatchEvent('change');

    await expect(page.locator('#appSideNav [data-sidenav="foryou"] .app-sidenav-label')).toHaveText(
      'Для тебя',
    );
    const snBg = await page.evaluate(
      () => document.querySelector('#appSideNav [data-sidenav="foryou"]').style.background,
    );
    expect(snBg).toContain('27, 94, 32');

    await page.click('#compSubTabs [data-comp-tab="element"]');
    await page.selectOption('#compPageSelect', 'settings:player');
    await page.selectOption('#compSelect', 'id:rowStartMuted');
    await page.fill('#compLabelInput', 'Старт без звука');
    await page.locator('#compLabelInput').dispatchEvent('change');
    await expect(page.locator('#rowStartMuted .panel-row-label')).toHaveText('Старт без звука');

    // 3. Интерактивная пипетка: клик по элементу выбирает его в редакторе.
    await page.selectOption('#compPageSelect', 'titlebar');
    await page.click('#compPickElementBtn');
    await expect(page.locator('#compPickerBar')).toBeVisible();
    await page.locator('#appSideNav [data-sidenav="explore"]').click();
    await expect(page.locator('#compPickerBar')).toBeHidden();
    await expect(page.locator('#compPageSelect')).toHaveValue('sidenav');
    await expect(page.locator('#compSelect')).toHaveValue('sn:explore');

    // 4. Кастомизация дочернего окна («Менеджер загрузок») и живая синхронизация.
    await page.selectOption('#compPageSelect', 'winDownloads');
    await page.selectOption('#compSelect', 'win:downloads:title');
    await page.fill('#compLabelInput', 'Мои загрузки');
    await page.locator('#compLabelInput').dispatchEvent('change');

    await page.evaluate(() => window.octo.cmd('downloadManager'));
    let dlWin = app.windows().find((w) => w.url().endsWith('/downloads.html'));
    for (let i = 0; i < 60 && !dlWin; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      dlWin = app.windows().find((w) => w.url().endsWith('/downloads.html'));
    }
    expect(dlWin, 'окно загрузок не открылось').toBeTruthy();
    await expect(dlWin.locator('.manager-title')).toHaveText('Мои загрузки');

    // В дочернем окне текст не переписывается циклически (нет петли MutationObserver -> RAF -> textContent).
    const titleMutations = await dlWin.evaluate(
      () =>
        new Promise((resolve) => {
          const titleEl = document.querySelector('.manager-title');
          const textNode = titleEl.firstChild;
          let count = 0;
          const obs = new MutationObserver(() => {
            count += 1;
          });
          obs.observe(document.body, { childList: true, subtree: true, characterData: true });
          window.requestAnimationFrame(() => {
            setTimeout(() => {
              obs.disconnect();
              resolve({ count, sameNode: titleEl.firstChild === textNode });
            }, 350);
          });
        }),
    );
    expect(titleMutations.count).toBe(0);
    expect(titleMutations.sameNode).toBe(true);

    // Повторный applyAll в дочернем окне не пересоздаёт SVG-иконку пресета и не зацикливает DOM.
    const sameSvg = await dlWin.evaluate(() => {
      const cfg = {
        'win:downloads:openFolder': { iconType: 'preset', iconValue: 'download' },
      };
      window.octoUiCore.applyAll(cfg);
      const firstSvg = document.querySelector('#btnOpenFolder .octo-custom-icon--svg svg');
      window.octoUiCore.applyAll(cfg);
      const secondSvg = document.querySelector('#btnOpenFolder .octo-custom-icon--svg svg');
      return Boolean(firstSvg && firstSvg === secondSvg);
    });
    expect(sameSvg).toBe(true);
    await dlWin.close();

    // 5. Перезапуск сохраняет свои кнопки и кастомизацию разных страниц, а удаление убирает кнопки.
    await app.close();
    app = await launch(userData);
    await app.firstWindow();
    const restarted = await waitForFileWindow(app);
    await expect(restarted.locator('#customToolsGroup [data-custom-btn-id]')).toHaveCount(1);
    await expect(restarted.locator('#navGroup [data-custom-btn-id]')).toHaveCount(1);
    await expect(restarted.locator('#btnTop')).toBeHidden();
    await expect(
      restarted.locator('#appSideNav [data-sidenav="foryou"] .app-sidenav-label'),
    ).toHaveText('Для тебя');

    await restarted.click('#btnPanel');
    await restarted.click('[data-cat-head="components"]');
    await restarted
      .locator('#topbarCustomList .tb-custom-row')
      .first()
      .locator('[data-tb-act="remove"]')
      .click();
    await expect.poll(() => readState(userData).topbarButtons?.length || 0).toBe(1);
    await restarted.click('#topbarBtnResetAll');
    await expect.poll(() => readState(userData).topbarButtons?.length || 0).toBe(0);
    await expect(restarted.locator('#customToolsGroup [data-custom-btn-id]')).toHaveCount(0);
    await expect(restarted.locator('#navGroup [data-custom-btn-id]')).toHaveCount(0);
  } finally {
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('новые эффекты, пресеты, Undo/Redo, разделители/бейджи и экспорт/импорт пака', async () => {
  test.setTimeout(90_000);
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-comp-studio-'));
  const packPath = path.join(userData, 'studio-pack.json');
  let app;

  try {
    app = await launch(userData);
    await app.firstWindow();
    const page = await waitForFileWindow(app);
    expect(page, 'окно с полосой заголовка не появилось').toBeTruthy();

    await page.click('#btnPanel');
    await page.click('[data-cat-head="components"]');
    await expect(page.locator('#catComponents')).toBeVisible();

    // 1. Вкладка «Полоса»: пресет «Медиа-студия», разделитель, бейдж и акцентный цвет, переупорядочивание.
    await page.click('#topbarPresetsGrid [data-tb-layout-preset="studio"]');
    await expect(page.locator('#customToolsGroup .octo-topbar-sep')).toHaveCount(1);
    await expect(page.locator('#customToolsGroup [data-custom-btn-id]')).toHaveCount(5);

    await page.selectOption('#topbarBtnAction', 'aiAgentDrawer');
    await page.fill('#topbarBtnLabel', 'Окти');
    await page.fill('#topbarBtnBadge', 'AI');
    await page.fill('#topbarBtnAccentHex', '#ff4081');
    await page.locator('#topbarBtnAccentHex').dispatchEvent('change');
    await page.click('#topbarBtnSubmit');

    const badgeBtn = page.locator('#customToolsGroup button[data-custom-btn-id]').last();
    await expect(badgeBtn.locator('.octo-tb-badge')).toHaveText('AI');
    await expect(badgeBtn).toHaveClass(/has-tb-accent/);

    await page.click('#topbarAddSepBtn');
    await expect(page.locator('#customToolsGroup .octo-topbar-sep')).toHaveCount(2);

    // Переупорядочивание кнопок полосы через topbarButtonsReorder.
    const reversedIds = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#topbarCustomList [data-tb-row-id]'))
        .map((el) => el.dataset.tbRowId)
        .reverse(),
    );
    await page.evaluate((ids) => window.octo.cmd('topbarButtonsReorder', { ids }), reversedIds);
    await expect
      .poll(() => readState(userData).topbarButtons?.map((b) => b.id))
      .toEqual(reversedIds);

    // 2. Вкладка «Элемент»: поиск иконок по категории, фильтр «Только изменённые», интерактивное превью.
    await page.click('#compSubTabs [data-comp-tab="element"]');
    await page.selectOption('#compSelect', 'btnReload');
    await page.selectOption('#compIconType', 'preset');
    await page.click('#compIconCatChips [data-icon-cat="tools"]');
    await page.fill('#compIconSearch', 'Бот');
    await expect(page.locator('#compIconPresetGrid [data-icon-preset="bot"]')).toBeVisible();
    await expect(page.locator('#compIconPresetGrid [data-icon-preset="home"]')).toBeHidden();
    await page.locator('#compIconPresetGrid [data-icon-preset="bot"]').click();
    await expect(page.locator('#btnReload .octo-custom-icon--svg svg')).toBeVisible();

    // 3. Вкладка «Стиль»: градиент, толщина/стиль рамки, тень, blur, hover, регистр, интервал, отступы.
    await page.click('#compSubTabs [data-comp-tab="style"]');
    await page.fill('#compBgHex', '#1e1b2e');
    await page.locator('#compBgHex').dispatchEvent('change');
    await page.fill('#compBgGradHex', '#4a148c');
    await page.locator('#compBgGradHex').dispatchEvent('change');
    await page.locator('#compGradientAngle').fill('90');
    await page.locator('#compGradientAngle').dispatchEvent('input');
    await page.fill('#compBorderHex', '#00e5ff');
    await page.locator('#compBorderHex').dispatchEvent('change');
    await page.locator('#compBorderWidth').fill('2');
    await page.locator('#compBorderWidth').dispatchEvent('input');
    await page.selectOption('#compBorderStyle', 'dashed');
    await page.selectOption('#compShadow', 'glow');
    await page.locator('#compBackdropBlur').fill('10');
    await page.locator('#compBackdropBlur').dispatchEvent('input');
    await page.selectOption('#compHoverEffect', 'lift');
    await page.selectOption('#compTextTransform', 'uppercase');
    await page.locator('#compLetterSpacing').fill('1.5');
    await page.locator('#compLetterSpacing').dispatchEvent('input');
    await page.locator('#compPaddingX').fill('14');
    await page.locator('#compPaddingX').dispatchEvent('input');
    await page.locator('#compPaddingY').fill('6');
    await page.locator('#compPaddingY').dispatchEvent('input');

    const reloadStyles = await page.evaluate(() => {
      const btn = document.getElementById('btnReload');
      return {
        bg: btn.style.background,
        borderW: btn.style.getPropertyValue('--octo-comp-border-w'),
        borderS: btn.style.getPropertyValue('--octo-comp-border-s'),
        shadow: btn.style.boxShadow,
        blur: btn.style.backdropFilter,
        hover: btn.getAttribute('data-octo-hover'),
        transform: btn.style.textTransform,
        ls: btn.style.letterSpacing,
        px: btn.style.paddingInline,
        py: btn.style.paddingBlock,
      };
    });
    expect(reloadStyles.bg).toContain('linear-gradient');
    expect(reloadStyles.borderW).toBe('2px');
    expect(reloadStyles.borderS).toBe('dashed');
    expect(reloadStyles.shadow).toBeTruthy();
    expect(reloadStyles.blur).toContain('blur(10px)');
    expect(reloadStyles.hover).toBe('lift');
    expect(reloadStyles.transform).toBe('uppercase');
    expect(reloadStyles.ls).toBe('1.5px');
    expect(reloadStyles.px).toBe('14px');
    expect(reloadStyles.py).toBe('6px');

    // Интерактивное состояние превью «Наведение» и «Активный».
    await page.click('#compPreviewStateTabs [data-preview-state="hover"]');
    await expect(page.locator('#compPreviewSample')).toHaveClass(/is-preview-hover/);
    await page.click('#compPreviewStateTabs [data-preview-state="active"]');
    await expect(page.locator('#compPreviewSample')).toHaveClass(/is-on/);

    // 4. Copy / Paste стиля, Пресеты, Пакетное применение и Undo / Redo.
    await page.click('#compCopyStyleBtn');
    await expect(page.locator('#compPasteStyleBtn')).toBeEnabled();

    await page.click('#compSubTabs [data-comp-tab="element"]');
    await page.click('#compFilterModifiedOnly');
    await expect(page.locator('#compSelect option[value="btnReload"]')).toHaveCount(1);
    await page.click('#compFilterModifiedOnly');
    await page.selectOption('#compSelect', 'btnBack');
    await page.click('#compPasteStyleBtn');
    await expect(page.locator('#btnBack')).toHaveAttribute('data-octo-hover', 'lift');

    // Undo возвращает btnBack в исходное состояние, Redo снова применяет стиль.
    await page.click('#compUndoBtn');
    await expect(page.locator('#btnBack')).not.toHaveAttribute('data-octo-hover', 'lift');
    await page.click('#compRedoBtn');
    await expect(page.locator('#btnBack')).toHaveAttribute('data-octo-hover', 'lift');

    // Пресет стиля «Неон» и пакетное применение к кнопкам полосы.
    await page.click('#compSubTabs [data-comp-tab="presets"]');
    await page.click('#compStylePresetsGrid [data-comp-style-preset="neon"]');
    await expect(page.locator('#btnBack')).toHaveAttribute('data-octo-hover', 'glow');
    await page.click('#compApplyToTopbarBtn');
    await expect(page.locator('#btnMute')).toHaveAttribute('data-octo-hover', 'glow');

    // 5. Экспорт и импорт пака компонентов JSON.
    await page.evaluate(
      (filePath) => window.octo.cmd('uiCustomPackExport', { filePath }),
      packPath,
    );
    await expect.poll(() => fs.existsSync(packPath)).toBe(true);
    const exported = JSON.parse(fs.readFileSync(packPath, 'utf8'));
    expect(exported.kind).toBe('tiktok-octo-components-pack');
    expect(exported.uiCustom.btnReload?.iconValue).toBe('bot');
    expect(exported.uiCustom.btnReload?.hoverEffect).toBe('glow');
    expect(exported.uiCustom.btnReload?.borderColor).toBe('#00e5ff');
    expect(exported.topbarButtons.length).toBeGreaterThanOrEqual(6);

    // Сбросим всё и импортируем обратно из файла.
    await page.click('#compResetAllBtn');
    await page.click('#compSubTabs [data-comp-tab="topbar"]');
    await page.click('#topbarBtnResetAll');
    await expect(page.locator('#btnReload')).not.toHaveAttribute('data-octo-hover', 'glow');
    await expect(page.locator('#customToolsGroup [data-custom-btn-id]')).toHaveCount(0);

    await page.evaluate(
      (filePath) => window.octo.cmd('uiCustomPackImport', { filePath, mode: 'replace' }),
      packPath,
    );
    await expect(page.locator('#btnReload')).toHaveAttribute('data-octo-hover', 'glow');
    await expect(page.locator('#customToolsGroup .octo-tb-badge')).toHaveText('AI');
  } finally {
    await app?.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
