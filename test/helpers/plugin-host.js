'use strict';

const CONTAINER_URL = 'octo-plugin://octo--host/__octo_container.html';

function pluginHostPrefix(pluginId) {
  return `octo-plugin://octo--host/__plugin/${encodeURIComponent(pluginId)}/`;
}

async function waitForPluginHost(
  app,
  pluginId,
  { label = `хост плагина ${pluginId}`, exclude = null, attempts = 90 } = {},
) {
  const prefix = pluginHostPrefix(pluginId);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    for (const win of app.windows()) {
      if (win.url() !== CONTAINER_URL) continue;
      const frame = win
        .frames()
        .find((f) => f !== exclude && !f.isDetached() && f.url().startsWith(prefix));
      if (frame) return frame;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`фрейм плагина не появился: ${label}`);
}

module.exports = { CONTAINER_URL, pluginHostPrefix, waitForPluginHost };
