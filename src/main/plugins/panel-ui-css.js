'use strict';

/**
 * Встроенный набор MD3-стилей для песочных HTML-окон плагинов
 * (`octo-plugin://<id>/__octo_ui.css`).
 *
 * Использует CSS-переменные `--md-sys-color-*`, которые `plugin-panel-preload.js`
 * синхронизирует с выбранной палитрой и темой TikTok Octo.
 */

const PANEL_UI_CSS = `
:root {
  color-scheme: dark light;
  font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}

* {
  box-sizing: border-box;
}

[hidden] {
  display: none !important;
}

body {
  margin: 0;
  background: var(--md-sys-color-surface, #141218);
  color: var(--md-sys-color-on-surface, #e6e0e9);
  font: 400 14px/1.45 'Inter', system-ui, -apple-system, sans-serif;
  -webkit-font-smoothing: antialiased;
}

::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--md-sys-color-on-surface-variant, #938f99) 36%, transparent);
  border-radius: 999px;
}

.octo-page {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.octo-card {
  background: var(--md-sys-color-surface-container, #211f26);
  border: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant, #49454f) 55%, transparent);
  border-radius: 16px;
  padding: 14px 16px;
}

.octo-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.octo-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.octo-muted {
  color: var(--md-sys-color-on-surface-variant, #cac4d0);
  font-size: 12.5px;
}

.octo-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  font-family: inherit;
  font-weight: 600;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  background: var(--md-sys-color-surface-container-high, #2b2930);
  color: var(--md-sys-color-on-surface, #e6e0e9);
  transition: background 0.15s ease, transform 0.15s ease, opacity 0.15s ease;
}

.octo-btn:hover:not(:disabled) {
  background: var(--md-sys-color-surface-container-highest, #36343b);
}

.octo-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.octo-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.octo-btn--primary {
  background: var(--md-sys-color-primary, #d0bcff);
  color: var(--md-sys-color-on-primary, #381e72);
}

.octo-btn--primary:hover:not(:disabled) {
  filter: brightness(1.06);
  background: var(--md-sys-color-primary, #d0bcff);
}

.octo-btn--tonal {
  background: var(--md-sys-color-secondary-container, #4a4458);
  color: var(--md-sys-color-on-secondary-container, #e8def8);
}

.octo-btn--ghost {
  background: transparent;
  border: 1px solid var(--md-sys-color-outline-variant, #49454f);
  color: var(--md-sys-color-on-surface-variant, #cac4d0);
}

.octo-btn--danger {
  background: var(--md-sys-color-error-container, #8c1d18);
  color: var(--md-sys-color-on-error-container, #f9dedc);
}

.octo-input,
.octo-textarea,
.octo-select {
  width: 100%;
  padding: 8px 12px;
  border-radius: 12px;
  border: 1px solid var(--md-sys-color-outline-variant, #49454f);
  background: var(--md-sys-color-surface-container-lowest, #0f0d13);
  color: var(--md-sys-color-on-surface, #e6e0e9);
  font: inherit;
  font-size: 13px;
}

.octo-input:focus,
.octo-textarea:focus,
.octo-select:focus {
  outline: 2px solid var(--md-sys-color-primary, #d0bcff);
  outline-offset: 1px;
}

.octo-range {
  width: 100%;
  accent-color: var(--md-sys-color-primary, #d0bcff);
}

.octo-switch {
  appearance: none;
  position: relative;
  width: 42px;
  height: 24px;
  border-radius: 999px;
  border: 1px solid var(--md-sys-color-outline, #938f99);
  background: var(--md-sys-color-surface-container-highest, #36343b);
  cursor: pointer;
  flex: none;
  transition: background 0.16s ease, border-color 0.16s ease;
}

.octo-switch::after {
  content: '';
  position: absolute;
  top: 3px;
  left: 3px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--md-sys-color-outline, #938f99);
  transition: transform 0.16s ease, background 0.16s ease;
}

.octo-switch:checked {
  background: var(--md-sys-color-primary, #d0bcff);
  border-color: var(--md-sys-color-primary, #d0bcff);
}

.octo-switch:checked::after {
  transform: translateX(18px);
  background: var(--md-sys-color-on-primary, #381e72);
}

.octo-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: var(--md-sys-color-secondary-container, #4a4458);
  color: var(--md-sys-color-on-secondary-container, #e8def8);
}

.octo-tabs {
  display: flex;
  gap: 6px;
  padding: 4px;
  border-radius: 999px;
  background: var(--md-sys-color-surface-container-low, #1d1b20);
}

.octo-tab {
  flex: 1;
  height: 30px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--md-sys-color-on-surface-variant, #cac4d0);
  font-family: inherit;
  font-weight: 600;
  font-size: 12.5px;
  line-height: 1;
  cursor: pointer;
}

.octo-tab.is-active {
  background: var(--md-sys-color-primary, #d0bcff);
  color: var(--md-sys-color-on-primary, #381e72);
}

.octo-empty {
  padding: 28px 16px;
  text-align: center;
  color: var(--md-sys-color-on-surface-variant, #cac4d0);
  font-size: 13px;
}
`;

module.exports = { PANEL_UI_CSS };
