'use strict';

el.themeModeSelect.addEventListener('change', () => {
  api.cmd('themeMode', el.themeModeSelect.value);
});

el.themePaletteGrid?.addEventListener('click', (event) => {
  const swatch = event.target.closest('[data-theme-palette]');
  if (swatch) api.cmd('themePalette', swatch.dataset.themePalette);
});

el.themePaletteGrid?.addEventListener('keydown', (event) => {
  const radios = [...el.themePaletteGrid.querySelectorAll('[data-theme-palette]')];
  if (!radios.length) return;
  const cur = Math.max(0, radios.indexOf(document.activeElement));
  const isRtl = document.documentElement.dir === 'rtl';
  let next = cur;
  if (event.key === 'ArrowRight') next += isRtl ? -1 : 1;
  else if (event.key === 'ArrowLeft') next += isRtl ? 1 : -1;
  else if (event.key === 'ArrowDown') next += 1;
  else if (event.key === 'ArrowUp') next -= 1;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = radios.length - 1;
  else return;
  event.preventDefault();
  const idx = (next + radios.length) % radios.length;
  const target = radios[idx];
  if (!target) return;
  radios.forEach((btn, i) => {
    btn.tabIndex = i === idx ? 0 : -1;
  });
  target.focus();
  api.cmd('themePalette', target.dataset.themePalette);
});

el.themeCustomTrigger?.addEventListener('click', () => {
  api.cmd('themePalette', 'custom');
});

el.btnOpenComponentsCat?.addEventListener('click', () => {
  openPanelCategory('components');
  window.octoUiCustom?.setTab?.('element');
});

el.btnOpenTopbarSettings?.addEventListener('click', () => {
  openPanelCategory('components');
  window.octoUiCustom?.setTab?.('topbar');
  const sel = document.getElementById('topbarBtnAction');
  if (window.octoFocusSelect) window.octoFocusSelect(sel);
  else sel?.focus();
});

let activeThemeColorRole = 'primary';

const CUSTOM_ACCENT_SWATCHES = [
  '#8c84a9',
  '#e91e63',
  '#ff5722',
  '#ffb300',
  '#4caf50',
  '#00bfa5',
  '#00b0ff',
  '#3f51b5',
  '#9c27b0',
  '#78909c',
];

function currentCustomThemeDraft() {
  const saved = state.themeCustom || {};
  return {
    primary: saved.primary || '#8c84a9',
    secondary: saved.secondary || '',
    tertiary: saved.tertiary || '',
    surface: saved.surface || '',
    text: saved.text || '',
  };
}

function pushCustomThemePatch(fieldKey, val) {
  const next = { ...currentCustomThemeDraft(), [fieldKey]: val };
  state.themeCustom = next;
  state.themePalette = 'custom';
  api.cmd('themeCustom', next);
}

function syncCustomThemePaintControls(isDark) {
  const helpers = window.octoUiCustom?.colorHelpers;
  if (!helpers) return;
  const custom = currentCustomThemeDraft();
  const fallbacks = {
    primary: '#8c84a9',
    secondary: custom.primary,
    tertiary: custom.primary,
    surface: isDark ? '#191624' : '#f6f1f8',
    text: isDark ? '#ddd2e0' : '#282338',
  };
  if (el.themeCustomRoleTabs) {
    for (const tab of el.themeCustomRoleTabs.children) {
      const active = tab.dataset.colorRole === activeThemeColorRole;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
  }
  const activeHex = custom[activeThemeColorRole] || fallbacks[activeThemeColorRole] || '#8c84a9';
  const hsl = helpers.hexToHsl(activeHex);
  if (el.themeCustomHue && document.activeElement !== el.themeCustomHue) {
    el.themeCustomHue.value = String(hsl.h);
  }
  if (el.themeCustomSat && document.activeElement !== el.themeCustomSat) {
    el.themeCustomSat.value = String(hsl.s);
  }
  if (el.themeCustomLight && document.activeElement !== el.themeCustomLight) {
    el.themeCustomLight.value = String(hsl.l);
  }
  if (el.themeCustomHueVal) el.themeCustomHueVal.textContent = `${hsl.h}°`;
  if (el.themeCustomSatVal) el.themeCustomSatVal.textContent = `${hsl.s} %`;
  if (el.themeCustomLightVal) el.themeCustomLightVal.textContent = `${hsl.l} %`;
  helpers.paintHslSliders(el.themeCustomHue, el.themeCustomSat, el.themeCustomLight, hsl);

  if (el.themeCustomSwatches) {
    if (el.themeCustomSwatches.dataset.swatchSig !== activeHex) {
      el.themeCustomSwatches.dataset.swatchSig = activeHex;
      el.themeCustomSwatches.replaceChildren(
        ...CUSTOM_ACCENT_SWATCHES.map((hex) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `color-swatch-dot${hex === activeHex ? ' is-selected' : ''}`;
          btn.dataset.themeSwatchHex = hex;
          btn.title = hex;
          btn.setAttribute('aria-label', hex);
          btn.style.backgroundColor = hex;
          return btn;
        }),
      );
    }
  }
}

el.themeCustomRoleTabs?.addEventListener('click', (event) => {
  const tab = event.target.closest('[data-color-role]');
  if (!tab) return;
  activeThemeColorRole = tab.dataset.colorRole;
  syncCustomThemePaintControls(state.themeDark !== false);
});

el.themeCustomRoleTabs?.addEventListener('keydown', (event) => {
  const tabs = [...el.themeCustomRoleTabs.querySelectorAll('[data-color-role]')];
  if (!tabs.length) return;
  const cur = Math.max(0, tabs.indexOf(document.activeElement));
  const isRtl = document.documentElement.dir === 'rtl';
  let next = cur;
  if (event.key === 'ArrowRight') next += isRtl ? -1 : 1;
  else if (event.key === 'ArrowLeft') next += isRtl ? 1 : -1;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = tabs.length - 1;
  else return;
  event.preventDefault();
  const idx = (next + tabs.length) % tabs.length;
  const target = tabs[idx];
  if (!target) return;
  activeThemeColorRole = target.dataset.colorRole;
  syncCustomThemePaintControls(state.themeDark !== false);
  target.focus();
});

let themeHslTimer = null;
function handleThemeHslInput() {
  const helpers = window.octoUiCustom?.colorHelpers;
  if (!helpers) return;
  const hsl = {
    h: Number(el.themeCustomHue?.value) || 0,
    s: Number(el.themeCustomSat?.value) || 0,
    l: Number(el.themeCustomLight?.value) || 50,
  };
  helpers.paintHslSliders(el.themeCustomHue, el.themeCustomSat, el.themeCustomLight, hsl);
  if (el.themeCustomHueVal) el.themeCustomHueVal.textContent = `${hsl.h}°`;
  if (el.themeCustomSatVal) el.themeCustomSatVal.textContent = `${hsl.s} %`;
  if (el.themeCustomLightVal) el.themeCustomLightVal.textContent = `${hsl.l} %`;
  const hex = helpers.hslToHex(hsl.h, hsl.s, hsl.l);
  clearTimeout(themeHslTimer);
  themeHslTimer = setTimeout(() => pushCustomThemePatch(activeThemeColorRole, hex), 30);
}

let rainbowInputTimer = null;
function currentRainbowDraft() {
  const saved = state.themeRainbow || {};
  return {
    hueFrom: Number.isFinite(Number(saved.hueFrom)) ? Number(saved.hueFrom) : 0,
    hueTo: Number.isFinite(Number(saved.hueTo)) ? Number(saved.hueTo) : 360,
    speed: Number.isFinite(Number(saved.speed)) ? Number(saved.speed) : 1,
  };
}

function paintRainbowPreview(cfg) {
  const from = Math.round(Number(cfg.hueFrom) || 0);
  const to = Math.round(cfg.hueTo === undefined ? 360 : Number(cfg.hueTo));
  const speed = Math.min(4, Math.max(0.2, Number(cfg.speed) || 1));
  const isFull = Math.abs(to - from) >= 360;
  const span = isFull ? 360 : (((to - from) % 360) + 360) % 360;

  if (el.rainbowRangeBadge) {
    el.rainbowRangeBadge.textContent = `${from}° – ${to}° · ${speed.toFixed(1)}×`;
  }
  if (el.rainbowHueFromVal) el.rainbowHueFromVal.textContent = `${from}°`;
  if (el.rainbowHueToVal) el.rainbowHueToVal.textContent = `${to}°`;
  if (el.rainbowSpeedVal) el.rainbowSpeedVal.textContent = `${speed.toFixed(1)}×`;

  const paintHueSlider = (slider, hueVal) => {
    if (!slider) return;
    slider.style.setProperty('--slider-pct', `${((hueVal / 360) * 100).toFixed(2)}%`);
    slider.style.setProperty('--thumb-color', `hsl(${hueVal % 360} 90% 56%)`);
  };
  paintHueSlider(el.rainbowHueFrom, from);
  paintHueSlider(el.rainbowHueTo, to);
  if (el.rainbowSpeed) {
    const pct = ((speed - 0.2) / (4 - 0.2)) * 100;
    el.rainbowSpeed.style.setProperty(
      '--slider-pct',
      `${Math.min(100, Math.max(0, pct)).toFixed(2)}%`,
    );
  }

  if (el.rainbowGradientBar) {
    const stops = [];
    const count = isFull ? 6 : 4;
    for (let i = 0; i <= count; i += 1) {
      const h = (from + (span * i) / count) % 360;
      stops.push(`hsl(${h.toFixed(0)} 88% 58%)`);
    }
    el.rainbowGradientBar.style.background = `linear-gradient(90deg, ${stops.join(', ')})`;
  }

  if (el.rainbowPresets) {
    for (const btn of el.rainbowPresets.children) {
      const match = Number(btn.dataset.hueFrom) === from && Number(btn.dataset.hueTo) === to;
      btn.classList.toggle('is-active', match);
      btn.setAttribute('aria-pressed', String(match));
    }
  }
}

function handleRainbowSliderInput() {
  const next = {
    hueFrom: Math.round(Number(el.rainbowHueFrom?.value) || 0),
    hueTo: Math.round(Number(el.rainbowHueTo?.value ?? 360)),
    speed: Math.round((Number(el.rainbowSpeed?.value) || 1) * 10) / 10,
  };
  state.themeRainbow = next;
  paintRainbowPreview(next);
  clearTimeout(rainbowInputTimer);
  rainbowInputTimer = setTimeout(() => api.cmd('themeRainbow', next), 30);
}

el.rainbowHueFrom?.addEventListener('input', handleRainbowSliderInput);
el.rainbowHueTo?.addEventListener('input', handleRainbowSliderInput);
el.rainbowSpeed?.addEventListener('input', handleRainbowSliderInput);

el.rainbowPresets?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-rainbow-preset]');
  if (!btn) return;
  const next = {
    ...currentRainbowDraft(),
    hueFrom: Number(btn.dataset.hueFrom) || 0,
    hueTo: Number(btn.dataset.hueTo ?? 360),
  };
  state.themeRainbow = next;
  if (el.rainbowHueFrom) el.rainbowHueFrom.value = String(next.hueFrom);
  if (el.rainbowHueTo) el.rainbowHueTo.value = String(next.hueTo);
  paintRainbowPreview(next);
  api.cmd('themeRainbow', next);
});

el.themeCustomHue?.addEventListener('input', handleThemeHslInput);
el.themeCustomSat?.addEventListener('input', handleThemeHslInput);
el.themeCustomLight?.addEventListener('input', handleThemeHslInput);

el.themeCustomSwatches?.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-theme-swatch-hex]');
  if (!btn) return;
  pushCustomThemePatch(activeThemeColorRole, btn.dataset.themeSwatchHex);
});

function bindCustomThemeColor(picker, hexInput, resetBtn, fieldKey, required = false) {
  let timer = null;
  const selectRole = () => {
    if (activeThemeColorRole !== fieldKey) {
      activeThemeColorRole = fieldKey;
      syncCustomThemePaintControls(state.themeDark !== false);
    }
  };
  picker?.addEventListener('focus', selectRole);
  picker?.addEventListener('input', () => {
    selectRole();
    const val = picker.value;
    if (hexInput) hexInput.value = val;
    clearTimeout(timer);
    timer = setTimeout(() => pushCustomThemePatch(fieldKey, val), 40);
  });
  hexInput?.addEventListener('focus', selectRole);
  hexInput?.addEventListener('change', () => {
    selectRole();
    const raw = hexInput.value.trim();
    if (!raw && !required) {
      pushCustomThemePatch(fieldKey, '');
      return;
    }
    const hex = window.octoUiCustom?.colorHelpers?.normalizeHex(raw) || '';
    if (hex) {
      hexInput.value = hex;
      if (picker) picker.value = hex;
      pushCustomThemePatch(fieldKey, hex);
    } else {
      hexInput.value = currentCustomThemeDraft()[fieldKey] || '';
    }
  });
  resetBtn?.addEventListener('click', () => {
    if (hexInput) hexInput.value = '';
    pushCustomThemePatch(fieldKey, '');
  });
}

bindCustomThemeColor(el.themeCustomPrimary, el.themeCustomPrimaryHex, null, 'primary', true);
bindCustomThemeColor(
  el.themeCustomSecondary,
  el.themeCustomSecondaryHex,
  el.themeCustomSecondaryReset,
  'secondary',
);
bindCustomThemeColor(
  el.themeCustomTertiary,
  el.themeCustomTertiaryHex,
  el.themeCustomTertiaryReset,
  'tertiary',
);
bindCustomThemeColor(
  el.themeCustomSurface,
  el.themeCustomSurfaceHex,
  el.themeCustomSurfaceReset,
  'surface',
);
bindCustomThemeColor(el.themeCustomText, el.themeCustomTextHex, el.themeCustomTextReset, 'text');

el.btnThemeCustomAuto?.addEventListener('click', () => {
  const next = {
    primary: currentCustomThemeDraft().primary || '#8c84a9',
    secondary: '',
    tertiary: '',
    surface: '',
    text: '',
  };
  state.themeCustom = next;
  state.themePalette = 'custom';
  api.cmd('themeCustom', next);
});

function renderRainbowSettings() {
  if (!el.rainbowSettingsBox) return;
  const rainbowRule = Array.isArray(state.cosmetics)
    ? state.cosmetics.find((item) => item.id === 'rainbow-theme')
    : null;
  const enabled = Boolean(rainbowRule && rainbowRule.enabled);
  el.rainbowSettingsBox.hidden = !enabled;

  if (!rainbowPresetsBuilt && el.rainbowPresets) {
    rainbowPresetsBuilt = true;
    const presets = Array.isArray(api.rainbowPresets) ? api.rainbowPresets : [];
    el.rainbowPresets.replaceChildren(
      ...presets.map((preset) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rainbow-preset-chip';
        btn.dataset.rainbowPreset = preset.id;
        btn.dataset.hueFrom = String(preset.hueFrom);
        btn.dataset.hueTo = String(preset.hueTo);
        btn.setAttribute('aria-pressed', 'false');
        btn.textContent = preset.label;
        return btn;
      }),
    );
  }

  const cfg = currentRainbowDraft();
  if (el.rainbowHueFrom && document.activeElement !== el.rainbowHueFrom) {
    el.rainbowHueFrom.value = String(cfg.hueFrom);
  }
  if (el.rainbowHueTo && document.activeElement !== el.rainbowHueTo) {
    el.rainbowHueTo.value = String(cfg.hueTo);
  }
  if (el.rainbowSpeed && document.activeElement !== el.rainbowSpeed) {
    el.rainbowSpeed.value = String(cfg.speed);
  }
  paintRainbowPreview(cfg);
}

let paletteGridSignature = '';

function renderThemePalettes(isDark) {
  if (!el.themePaletteGrid) return;
  const list = Array.isArray(api.themePalettes) ? api.themePalettes : [];
  const activeId = state.themePalette || 'octo-lavender';
  const modeKey = isDark ? 'dark' : 'light';
  const signature = `${modeKey}#${list.map((p) => p.id).join('|')}`;

  if (signature !== paletteGridSignature) {
    paletteGridSignature = signature;
    el.themePaletteGrid.replaceChildren(
      ...list.map((palette) => {
        const scheme = palette[modeKey] || palette.dark || {};
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'theme-swatch';
        button.dataset.themePalette = palette.id;
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-checked', String(palette.id === activeId));
        button.title = palette.label;

        const wheel = document.createElement('span');
        wheel.className = 'theme-swatch-wheel';
        wheel.setAttribute('aria-hidden', 'true');

        const c1 = document.createElement('span');
        c1.className = 'theme-swatch-c1';
        c1.style.backgroundColor = scheme.primary || '#8c84a9';

        const c2 = document.createElement('span');
        c2.className = 'theme-swatch-c2';
        c2.style.backgroundColor = scheme.primaryContainer || '#3e3854';

        const c3 = document.createElement('span');
        c3.className = 'theme-swatch-c3';
        c3.style.backgroundColor = scheme.tertiary || '#ddd2e0';

        const check = document.createElement('span');
        check.className = 'theme-swatch-check';
        check.innerHTML =
          '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 10.5 3.6 3.6 7.4-7.8"/></svg>';

        wheel.append(c1, c2, c3, check);

        const name = document.createElement('span');
        name.className = 'theme-swatch-name';
        name.textContent = palette.label;

        button.append(wheel, name);
        return button;
      }),
    );
  }

  let activeLabel = '';
  let hasSelectedRadio = false;
  for (const button of el.themePaletteGrid.children) {
    const isSelected = button.dataset.themePalette === activeId;
    if (isSelected) hasSelectedRadio = true;
    button.setAttribute('aria-checked', String(isSelected));
    button.tabIndex = isSelected ? 0 : -1;
    if (isSelected) {
      const palette = list.find((p) => p.id === activeId);
      activeLabel = palette ? palette.label : '';
    }
  }
  if (!hasSelectedRadio && el.themePaletteGrid.firstElementChild) {
    el.themePaletteGrid.firstElementChild.tabIndex = 0;
  }
  const isCustom = activeId === 'custom';
  if (isCustom) activeLabel = 'Свой цвет';
  if (el.themePaletteActiveName) el.themePaletteActiveName.textContent = activeLabel;

  const custom = state.themeCustom || {};
  const primaryHex = custom.primary || '#8c84a9';
  if (el.themeCustomTrigger) {
    el.themeCustomTrigger.setAttribute('aria-pressed', String(isCustom));
    el.themeCustomTrigger.classList.toggle('is-active', isCustom);
  }
  if (el.themeCustomWheel1) el.themeCustomWheel1.style.backgroundColor = primaryHex;
  if (el.themeCustomWheel2) {
    el.themeCustomWheel2.style.backgroundColor = custom.secondary || custom.surface || primaryHex;
  }
  if (el.themeCustomWheel3) {
    el.themeCustomWheel3.style.backgroundColor = custom.tertiary || custom.text || primaryHex;
  }
  if (el.themeCustomSummary) {
    const parts = [primaryHex];
    if (custom.secondary) parts.push(custom.secondary);
    if (custom.tertiary) parts.push(custom.tertiary);
    if (custom.surface) parts.push(custom.surface);
    if (custom.text) parts.push(custom.text);
    el.themeCustomSummary.textContent = parts.join(' · ');
  }
  if (el.themeCustomPrimary && document.activeElement !== el.themeCustomPrimary) {
    el.themeCustomPrimary.value = primaryHex;
  }
  if (el.themeCustomPrimaryHex && document.activeElement !== el.themeCustomPrimaryHex) {
    el.themeCustomPrimaryHex.value = primaryHex;
  }
  const syncOptColor = (picker, hexInput, resetBtn, val, fallback) => {
    if (picker && document.activeElement !== picker) picker.value = val || fallback;
    if (hexInput && document.activeElement !== hexInput) hexInput.value = val || '';
    if (resetBtn) resetBtn.disabled = !val;
  };
  syncOptColor(
    el.themeCustomSecondary,
    el.themeCustomSecondaryHex,
    el.themeCustomSecondaryReset,
    custom.secondary,
    primaryHex,
  );
  syncOptColor(
    el.themeCustomTertiary,
    el.themeCustomTertiaryHex,
    el.themeCustomTertiaryReset,
    custom.tertiary,
    primaryHex,
  );
  syncOptColor(
    el.themeCustomSurface,
    el.themeCustomSurfaceHex,
    el.themeCustomSurfaceReset,
    custom.surface,
    isDark ? '#191624' : '#f6f1f8',
  );
  syncOptColor(
    el.themeCustomText,
    el.themeCustomTextHex,
    el.themeCustomTextReset,
    custom.text,
    isDark ? '#ddd2e0' : '#282338',
  );
  syncCustomThemePaintControls(isDark);
}

let panelInitialized = false;
let panelFilterDirty = true;
let lastPanelBodySig = '';
let panelIdleTimer = null;
