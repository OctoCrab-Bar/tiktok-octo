'use strict';

const path = require('node:path');
const acorn = require('acorn');

/**
 * Чистые статические и AST-проверки сгенерированных Окти плагинов (без Electron).
 *
 * Проверяют синтаксис JS/MJS, дерево API `window.octo`, соответствие прав
 * в `permissions`, пресеты иконок toolbar, корректность `contentScripts`,
 * запрет на стилизацию оболочки через `page:css` и правила CSP.
 */

const TOOLBAR_ICON_PRESETS = new Set([
  'download',
  'bolt',
  'star',
  'bookmark',
  'sparkle',
  'camera',
  'music',
  'video',
  'sliders',
  'code',
  'eye',
  'folder',
  'puzzle',
  'heart',
  'bell',
]);

const OCTO_TOP_METHODS = new Set([
  'apiVersion',
  'plugin',
  'app',
  'onDeepLink',
  'tabs',
  'alarms',
  'onActivate',
  'onDeactivate',
  'onPageReady',
  'onPageNavigate',
  'onSettingsChange',
  'onSettingAction',
  'onThemeChange',
  'settings',
  'theme',
  'storage',
  'files',
  'assets',
  'commands',
  'ui',
  'shortcuts',
  'secrets',
  'page',
  'session',
  'net',
  'omnibox',
  'services',
  'bus',
  'playback',
  'feed',
  'downloads',
  'library',
  'notes',
  'history',
  'stats',
  'ai',
  'capture',
  'i18n',
  'chat',
  'streaks',
  'clipboard',
  'os',
  'discord',
  'updates',
  'permissions',
  'navigate',
  'openExternal',
  'notify',
  'log',
]);

const OCTO_API_TREE = {
  app: new Set([
    'version',
    'electron',
    'platform',
    'channel',
    'updateChannel',
    'getState',
    'onStateChange',
    'deepLinkUrl',
  ]),
  plugin: new Set(['id', 'name', 'version', 'author', 'permissions']),
  tabs: new Set(['list', 'getActive', 'open', 'activate', 'close', 'onChange']),
  alarms: new Set(['create', 'clear', 'clearAll', 'list', 'onAlarm']),
  settings: new Set(['get', 'set']),
  theme: new Set(['get']),
  storage: new Set(['get', 'set', 'remove', 'clear', 'keys', 'usage', 'getAll', 'setMany']),
  files: new Set([
    'readText',
    'readJson',
    'readBytes',
    'readRange',
    'writeText',
    'writeJson',
    'writeBytes',
    'append',
    'exists',
    'stat',
    'list',
    'mkdir',
    'move',
    'copy',
    'remove',
    'clear',
    'usage',
    'pickOpen',
    'pickSave',
    'reveal',
    'url',
    'jsonl',
  ]),
  'files.jsonl': new Set(['append', 'query', 'count', 'compact']),
  assets: new Set(['read', 'list', 'url']),
  commands: new Set(['add', 'remove']),
  ui: new Set([
    'panelRow',
    'updatePanelRow',
    'removePanelRow',
    'confirm',
    'prompt',
    'pick',
    'contextMenu',
    'overlay',
    'window',
    'toolbar',
    'atmosphere',
    'sidebar',
    'popover',
    'statusWidget',
  ]),
  'ui.contextMenu': new Set(['add', 'remove']),
  'ui.overlay': new Set(['show', 'hide']),
  'ui.window': new Set([
    'open',
    'update',
    'close',
    'postMessage',
    'onMessage',
    'onClose',
    'list',
    'isOpen',
    'handle',
    'invoke',
  ]),
  'ui.sidebar': new Set([
    'open',
    'update',
    'close',
    'get',
    'isOpen',
    'postMessage',
    'onMessage',
    'onClose',
    'handle',
    'invoke',
  ]),
  'ui.popover': new Set([
    'open',
    'update',
    'close',
    'get',
    'isOpen',
    'postMessage',
    'onMessage',
    'onClose',
    'handle',
    'invoke',
  ]),
  'ui.statusWidget': new Set(['set', 'update', 'remove']),
  'ui.toolbar': new Set(['add', 'update', 'remove']),
  'ui.atmosphere': new Set(['set', 'clear']),
  shortcuts: new Set(['add', 'remove']),
  secrets: new Set(['get', 'set', 'remove', 'clear']),
  page: new Set([
    'injectCSS',
    'setCSS',
    'removeCSS',
    'run',
    'runFile',
    'postMessage',
    'handle',
    'invoke',
    'onMessage',
    'waitFor',
    'getMediaInfo',
    'onVideoChange',
    'watch',
    'unwatch',
    'getResources',
    'onResource',
    'clearResources',
  ]),
  session: new Set(['fetch']),
  net: new Set(['fetch', 'stream', 'ws', 'listenLocal']),
  'net.ws': new Set(['connect']),
  omnibox: new Set(['registerProvider', 'unregisterProvider']),
  services: new Set(['provide', 'revoke', 'list', 'has', 'call']),
  bus: new Set(['emit', 'on']),
  playback: new Set([
    'status',
    'playPause',
    'play',
    'pause',
    'setMuted',
    'toggleMute',
    'seek',
    'setVolume',
    'setSpeed',
    'setLoop',
    'setEqualizer',
    'setFit',
    'setPicture',
    'resetPicture',
    'setAbLoop',
    'clearAbLoop',
    'stepFrame',
    'togglePip',
    'setNormalize',
    'setMono',
    'setMarkers',
    'clearMarkers',
    'onChange',
  ]),
  feed: new Set(['next', 'prev']),
  downloads: new Set([
    'add',
    'download',
    'save',
    'list',
    'get',
    'wait',
    'pause',
    'resume',
    'cancel',
    'showInFolder',
    'extractAudio',
    'pickDirectory',
    'exists',
    'clearFinished',
    'downloadBatch',
    'onChange',
  ]),
  library: new Set([
    'list',
    'addCurrent',
    'add',
    'remove',
    'setNote',
    'setTags',
    'openOffline',
    'toggleQueue',
    'clearQueue',
    'open',
  ]),
  notes: new Set(['list', 'get', 'set', 'remove']),
  history: new Set(['list', 'remove', 'clear', 'open']),
  stats: new Set(['get']),
  ai: new Set(['status', 'complete', 'registerTool', 'unregisterTool', 'stream']),
  capture: new Set(['frame']),
  i18n: new Set(['get', 't', 'locale', 'dir', 'messages', 'onChange']),
  chat: new Set([
    'getStatus',
    'open',
    'close',
    'toggle',
    'insertText',
    'onStatusChange',
    'replies',
    'slash',
  ]),
  'chat.replies': new Set(['list']),
  'chat.slash': new Set(['register', 'unregister']),
  streaks: new Set(['get', 'onChange']),
  clipboard: new Set(['write', 'writeImage', 'readText']),
  os: new Set(['notify']),
  discord: new Set(['setActivity', 'clearActivity', 'disconnect', 'status']),
  updates: new Set(['getInfo', 'check', 'propose']),
  permissions: new Set(['list', 'has', 'request', 'onChange']),
};

const COMMON_API_TYPOS = {
  onTheme: 'octo.onThemeChange',
  'page.injectCss': 'octo.page.injectCSS',
  'page.setCss': 'octo.page.setCSS',
  'page.removeCss': 'octo.page.removeCSS',
  'ui.openWindow': 'octo.ui.window.open',
  'ui.addToolbarButton': 'octo.ui.toolbar.add',
  'ui.addButton': 'octo.ui.toolbar.add',
};

const SHELL_SELECTOR_RE =
  /#(?:btnPanel|btnAgent|btnPluginsActive|btnChat|btnStickers|btnBack|btnForward|btnReload|btnHome|titlebar|chrome|appSideNav|panelDialog|pluginsPanel|agentPopover|pagePill)\b/;

const PANEL_ICON_ASSET_RE = /\.(?:png|jpe?g|webp|svg|ico)$/i;

const RUN_HANDLER_METHODS = new Set([
  'ui.toolbar.add',
  'commands.add',
  'ui.panelRow',
  'ui.contextMenu.add',
  'shortcuts.add',
]);

function normalizePluginId(raw) {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  if (/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/.test(clean) && clean.length >= 3) {
    const trimmed = clean.slice(0, 64).replace(/[.-]+$/g, '');
    if (trimmed.length >= 3) return trimmed;
  }
  const slug =
    clean
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/g, '') || 'plugin';
  return `ai.${slug}`;
}

function normalizeRelAssetPath(raw, baseRelPath = '') {
  const clean = String(raw || '')
    .trim()
    .split(/[?#]/)[0];
  if (!clean) return '';
  if (clean.startsWith('/')) return clean.replace(/^\/+/, '');
  const baseDir = baseRelPath ? path.posix.dirname(baseRelPath) : '.';
  const joined = baseDir && baseDir !== '.' ? path.posix.join(baseDir, clean) : clean;
  return path.posix.normalize(joined).replace(/^[./]+/, '');
}

function validateJsSyntax(filesMap, isModule, contentScriptFiles = new Set()) {
  for (const [relPath, content] of Object.entries(filesMap || {})) {
    const ext = path.posix.extname(relPath).toLowerCase();
    if (ext !== '.js' && ext !== '.mjs') continue;
    const isContentScript = contentScriptFiles.has(relPath);
    try {
      acorn.parse(content, {
        ecmaVersion: 2024,
        sourceType: !isContentScript && (isModule || ext === '.mjs') ? 'module' : 'script',
        ...(isContentScript ? { allowReturnOutsideFunction: true } : {}),
      });
    } catch (err) {
      return {
        ok: false,
        error: `Синтаксическая ошибка в ${relPath}: ${err.message}`,
      };
    }
  }
  return { ok: true };
}

function walkAst(node, visitor) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visitor);
    return;
  }
  if (typeof node.type === 'string') {
    if (visitor(node) === false) return;
  }
  for (const [key, val] of Object.entries(node)) {
    if (key === 'loc' || key === 'range' || key === 'start' || key === 'end') continue;
    if (val && typeof val === 'object') walkAst(val, visitor);
  }
}

function extractOctoChain(node) {
  const parts = [];
  let cur = node;
  while (
    cur &&
    cur.type === 'MemberExpression' &&
    !cur.computed &&
    cur.property?.type === 'Identifier'
  ) {
    parts.unshift(cur.property.name);
    cur = cur.object;
  }
  if (!cur) return null;
  if (cur.type === 'Identifier' && cur.name === 'octo') {
    return parts;
  }
  if (
    cur.type === 'MemberExpression' &&
    !cur.computed &&
    cur.property?.type === 'Identifier' &&
    cur.property.name === 'octo' &&
    cur.object?.type === 'Identifier' &&
    (cur.object.name === 'window' || cur.object.name === 'globalThis' || cur.object.name === 'self')
  ) {
    return parts;
  }
  return null;
}

function propKeyName(prop) {
  if (!prop || prop.type !== 'Property' || prop.computed) return '';
  if (prop.key?.type === 'Identifier') return prop.key.name;
  if (prop.key?.type === 'Literal' && typeof prop.key.value === 'string') return prop.key.value;
  return '';
}

function findObjProp(objExpr, targetName) {
  if (!objExpr || objExpr.type !== 'ObjectExpression') return null;
  return objExpr.properties.find((prop) => propKeyName(prop) === targetName) || null;
}

function extractStaticStrings(node) {
  if (!node) return [];
  if (node.type === 'Literal' && typeof node.value === 'string') return [node.value];
  if (node.type === 'TemplateLiteral') {
    return (node.quasis || []).map((q) => q.value?.raw || '').filter(Boolean);
  }
  return [];
}

function permissionForOctoChain(chain) {
  const top = chain[0];
  const sub = chain[1] || '';
  if (top === 'ui') {
    if (
      sub === 'toolbar' ||
      sub === 'window' ||
      sub === 'sidebar' ||
      sub === 'popover' ||
      sub === 'statusWidget'
    ) {
      return 'ui:window';
    }
    if (sub === 'atmosphere') return 'ui:atmosphere';
    if (sub === 'overlay') return 'overlay';
    return '';
  }
  if (top === 'tabs') {
    if (sub === 'open' || sub === 'activate' || sub === 'close') return 'navigation';
    return '';
  }
  if (top === 'page') {
    if (sub === 'injectCSS' || sub === 'setCSS' || sub === 'removeCSS') return 'page:css';
    if (sub === 'getResources' || sub === 'onResource' || sub === 'clearResources') {
      return 'page:network';
    }
    if (sub) return 'page:script';
    return '';
  }
  if (top === 'session') return 'page:session';
  if (top === 'net') return 'network';
  if (top === 'playback') return 'playback';
  if (top === 'feed') return 'feed';
  if (top === 'downloads') return 'downloads';
  if (top === 'files') return 'files';
  if (top === 'shortcuts') return 'shortcuts';
  if (top === 'library' || top === 'notes') return 'library';
  if (top === 'history' || top === 'stats') return 'history';
  if (top === 'ai') return 'ai';
  if (top === 'capture') return 'capture';
  if (top === 'clipboard') {
    if (sub === 'readText') return 'clipboard:read';
    if (sub === 'write' || sub === 'writeImage') return 'clipboard';
    return '';
  }
  if (top === 'os' && sub === 'notify') return 'os:notify';
  if (top === 'discord') return 'presence:discord';
  if (top === 'i18n') return sub === 'get' ? 'i18n' : '';
  if (top === 'navigate') return 'navigation';
  if (top === 'openExternal') return 'links';
  return '';
}

function validateOctoChain(chain) {
  if (!chain || chain.length === 0) return null;
  const top = chain[0];
  if (COMMON_API_TYPOS[top]) {
    return `Неизвестный метод octo.${top}. Используйте ${COMMON_API_TYPOS[top]}.`;
  }
  if (!OCTO_TOP_METHODS.has(top)) {
    return `Неизвестное свойство octo.${top}. Проверьте документацию Plugin 2.0.`;
  }
  const subSet = OCTO_API_TREE[top];
  if (!subSet || chain.length < 2) return null;

  const twoPart = `${top}.${chain[1]}`;
  if (COMMON_API_TYPOS[twoPart]) {
    return `Неизвестный метод octo.${twoPart}. Используйте ${COMMON_API_TYPOS[twoPart]}.`;
  }
  if (!subSet.has(chain[1])) {
    return `Неизвестный метод octo.${twoPart}. Доступные в ${top}: ${[...subSet].join(', ')}.`;
  }

  const deepSet = OCTO_API_TREE[twoPart];
  if (deepSet && chain.length >= 3 && !deepSet.has(chain[2])) {
    return `Неизвестный метод octo.${twoPart}.${chain[2]}. Доступные: ${[...deepSet].join(', ')}.`;
  }
  return null;
}

function validateContentScripts(manifest, filesMap, requiredPerms) {
  if (!Array.isArray(manifest?.contentScripts)) return null;
  for (let i = 0; i < manifest.contentScripts.length; i += 1) {
    const cs = manifest.contentScripts[i];
    if (!cs || typeof cs !== 'object') continue;
    if (cs.js !== undefined) {
      return `В contentScripts[${i}] используйте поле "file" (строка пути к .js), а не "js".`;
    }
    if (cs.file) {
      const clean = normalizeRelAssetPath(cs.file);
      if (clean && !filesMap[clean]) {
        return `Файл contentScript "${clean}" не найден в files.`;
      }
      requiredPerms.add('page:script');
    }
    const cssList = Array.isArray(cs.css) ? cs.css : cs.css ? [cs.css] : [];
    for (const rel of cssList) {
      const clean = normalizeRelAssetPath(rel);
      if (clean && !filesMap[clean]) {
        return `CSS-файл "${clean}" не найден в files.`;
      }
      if (clean) requiredPerms.add('page:css');
    }
  }
  return null;
}

function validateHtmlFile(relPath, content, filesMap, panelScriptCandidates) {
  const inlineScriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  let scriptSrcCount = 0;
  while ((match = inlineScriptRe.exec(content)) !== null) {
    const attrs = match[1] || '';
    const body = (match[2] || '').trim();
    const srcMatch = /\bsrc\s*=\s*['"]([^'"]+)['"]/i.exec(attrs);
    if (!srcMatch && body.length > 0) {
      return `Нарушение CSP в ${relPath}: встроенный <script> запрещён. Вынесите код в отдельный .js файл (например panel.js) и подключите <script src="panel.js"></script>.`;
    }
    if (srcMatch) {
      scriptSrcCount += 1;
      const rawSrc = srcMatch[1].trim();
      const srcRel = normalizeRelAssetPath(rawSrc, relPath);
      if (srcRel && !/^https?:/i.test(rawSrc) && !filesMap[srcRel]) {
        return `В ${relPath} подключён несуществующий скрипт "${srcRel}". Добавьте его в files.`;
      }
    }
  }

  if (/\son[a-z]+\s*=\s*(?:['"]|[^\s>]+)/i.test(content)) {
    return `Нарушение CSP в ${relPath}: inline-атрибуты (onclick и т. п.) запрещены. Навешивайте обработчики через addEventListener во внешнем .js файле.`;
  }

  const linkRe = /<link\b[^>]*\bhref\s*=\s*['"]([^'"]+)['"][^>]*>/gi;
  while ((match = linkRe.exec(content)) !== null) {
    const href = match[1].trim();
    if (!href || href === '__octo_ui.css' || /^https?:/i.test(href)) continue;
    const cleanHref = normalizeRelAssetPath(href, relPath);
    if (cleanHref && !filesMap[cleanHref]) {
      return `В ${relPath} подключён отсутствующий файл "${cleanHref}". Добавьте его в files или используйте __octo_ui.css.`;
    }
  }

  if (panelScriptCandidates.length > 0 && scriptSrcCount === 0) {
    return `В ${relPath} не подключён внешний скрипт (например <script src="${panelScriptCandidates[0]}"></script>).`;
  }
  return null;
}

function graphemeLength(str) {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return [...seg.segment(str)].length;
  }
  return [...str].length;
}

function validateToolbarIconProp(iconVal, filesMap) {
  const val = String(iconVal || '').trim();
  if (!val) return null;
  if (TOOLBAR_ICON_PRESETS.has(val)) return null;
  const assetPath = normalizeRelAssetPath(val);
  if (PANEL_ICON_ASSET_RE.test(assetPath) && filesMap[assetPath]) return null;
  if (graphemeLength(val) <= 2) return null;
  return (
    `Неизвестная иконка toolbar "${val}". Используйте пресет ` +
    `(${[...TOOLBAR_ICON_PRESETS].join(', ')}), эмодзи (1–2 символа, например "🧮") ` +
    `или путь к .svg/.png из files.`
  );
}

function validateJsFileAst(
  relPath,
  content,
  { isModule, isMain, isContentScript = false, filesMap, requiredPerms },
) {
  let ast;
  try {
    ast = acorn.parse(content, {
      ecmaVersion: 2024,
      sourceType: !isContentScript && isModule ? 'module' : 'script',
      ...(isContentScript ? { allowReturnOutsideFunction: true } : {}),
    });
  } catch (err) {
    return `Синтаксическая ошибка в ${relPath}: ${err.message}`;
  }

  let errorMsg = null;
  let octoRefs = 0;

  walkAst(ast, (node) => {
    if (errorMsg) return false;

    if (node.type === 'CallExpression' && node.callee?.type === 'Identifier') {
      if (node.callee.name === 'require') {
        errorMsg = `В ${relPath} используется Node.js (require), который недоступен в песочнице плагинов. Используйте только window.octo / octoPanel / octoBridge.`;
        return false;
      }
      if (node.callee.name === 'eval') {
        errorMsg = `В ${relPath} запрещён eval() из-за строгого CSP песочницы.`;
        return false;
      }
      if (node.callee.name === 'Function') {
        errorMsg = `В ${relPath} запрещён Function() из-за строгого CSP песочницы.`;
        return false;
      }
    }

    if (
      node.type === 'CallExpression' &&
      node.callee?.type === 'MemberExpression' &&
      !node.callee.computed &&
      node.callee.object?.type === 'Identifier' &&
      ['window', 'globalThis', 'self'].includes(node.callee.object.name) &&
      node.callee.property?.type === 'Identifier' &&
      (node.callee.property.name === 'eval' || node.callee.property.name === 'Function')
    ) {
      errorMsg = `В ${relPath} запрещён ${node.callee.object.name}.${node.callee.property.name}() из-за строгого CSP песочницы.`;
      return false;
    }

    if (
      node.type === 'NewExpression' &&
      ((node.callee?.type === 'Identifier' && node.callee.name === 'Function') ||
        (node.callee?.type === 'MemberExpression' &&
          !node.callee.computed &&
          node.callee.object?.type === 'Identifier' &&
          ['window', 'globalThis', 'self'].includes(node.callee.object.name) &&
          node.callee.property?.type === 'Identifier' &&
          node.callee.property.name === 'Function'))
    ) {
      errorMsg = `В ${relPath} запрещён new Function() из-за строгого CSP песочницы.`;
      return false;
    }

    if (
      node.type === 'MemberExpression' &&
      !node.computed &&
      node.object?.type === 'Identifier' &&
      node.object.name === 'process' &&
      node.property?.type === 'Identifier' &&
      ['env', 'exit', 'cwd', 'argv', 'platform', 'versions'].includes(node.property.name)
    ) {
      errorMsg = `В ${relPath} используется process.${node.property.name}, недоступный в песочнице плагинов.`;
      return false;
    }

    if (node.type === 'MemberExpression') {
      const chain = extractOctoChain(node);
      if (chain) {
        octoRefs += 1;
        const apiErr = validateOctoChain(chain);
        if (apiErr) {
          errorMsg = `${relPath}: ${apiErr}`;
          return false;
        }
        const perm = permissionForOctoChain(chain);
        if (perm) requiredPerms.add(perm);
      }
    }

    if (node.type === 'CallExpression') {
      const chain = extractOctoChain(node.callee);
      if (!chain) return;
      const joined = chain.join('.');
      const firstArg = node.arguments?.[0];

      if (RUN_HANDLER_METHODS.has(joined) && firstArg?.type === 'ObjectExpression') {
        const hasRun = Boolean(findObjProp(firstArg, 'run'));
        const wrongHandler =
          findObjProp(firstArg, 'onClick') ||
          findObjProp(firstArg, 'handler') ||
          findObjProp(firstArg, 'callback');
        if (!hasRun && wrongHandler) {
          const badKey = propKeyName(wrongHandler);
          errorMsg = `В ${relPath} в octo.${joined} обработчик должен называться "run", а не "${badKey}".`;
          return false;
        }
      }

      if (joined === 'ui.toolbar.add' && firstArg?.type === 'ObjectExpression') {
        const iconProp = findObjProp(firstArg, 'icon');
        if (iconProp?.value?.type === 'Literal' && typeof iconProp.value.value === 'string') {
          const iconErr = validateToolbarIconProp(iconProp.value.value, filesMap);
          if (iconErr) {
            errorMsg = `${relPath}: ${iconErr}`;
            return false;
          }
        }
      }

      if (
        (joined === 'ui.window.open' ||
          joined === 'ui.sidebar.open' ||
          joined === 'ui.popover.open') &&
        firstArg?.type === 'ObjectExpression'
      ) {
        const fileProp = findObjProp(firstArg, 'file');
        if (fileProp?.value?.type === 'Literal' && typeof fileProp.value.value === 'string') {
          const targetHtml = normalizeRelAssetPath(fileProp.value.value);
          if (targetHtml && !filesMap[targetHtml]) {
            errorMsg = `В ${relPath} указано окно "${targetHtml}", но этого файла нет в files.`;
            return false;
          }
        }
      }

      if (joined === 'page.injectCSS' || joined === 'page.setCSS') {
        const cssArg = joined === 'page.injectCSS' ? node.arguments?.[0] : node.arguments?.[1];
        for (const text of extractStaticStrings(cssArg)) {
          if (SHELL_SELECTOR_RE.test(text)) {
            errorMsg = `В ${relPath}: page.${chain[1]} работает только на сайте tiktok.com и не может менять элементы оболочки TikTok Octo (#btnPanel, #titlebar и др.). Используйте инструмент customize_ui.`;
            return false;
          }
        }
      }
    }
  });

  if (errorMsg) return errorMsg;
  if (isMain && octoRefs === 0) {
    return `Главный файл ${relPath} не содержит вызовов window.octo / octo — добавьте рабочую логику плагина.`;
  }
  return null;
}

function validatePluginStatic(manifest, filesMap) {
  const perms = Array.isArray(manifest?.permissions) ? manifest.permissions : [];
  for (const basePerm of ['ui', 'storage', 'notify']) {
    if (perms.includes(basePerm)) {
      return {
        ok: false,
        error: `Базовое разрешение "${basePerm}" уже встроено и не указывается в permissions. Для отдельного окна используйте ["ui:window"].`,
      };
    }
  }

  const mainFile = normalizeRelAssetPath(manifest?.main || 'index.js');
  if (!filesMap?.[mainFile]) {
    return { ok: false, error: `Отсутствует главный файл плагина "${mainFile}" в объекте files.` };
  }

  const requiredPerms = new Set();
  const csErr = validateContentScripts(manifest, filesMap, requiredPerms);
  if (csErr) return { ok: false, error: csErr };

  const contentJsSet = new Set();
  for (const cs of manifest?.contentScripts || []) {
    if (cs?.file) contentJsSet.add(normalizeRelAssetPath(cs.file));
  }
  const panelScriptCandidates = Object.keys(filesMap || {}).filter((p) => {
    const ext = path.posix.extname(p).toLowerCase();
    return (ext === '.js' || ext === '.mjs') && p !== mainFile && !contentJsSet.has(p);
  });

  for (const [relPath, content] of Object.entries(filesMap || {})) {
    const ext = path.posix.extname(relPath).toLowerCase();
    if (ext === '.css' && SHELL_SELECTOR_RE.test(content)) {
      return {
        ok: false,
        error: `Плагины с page:css действуют только на сайт tiktok.com и не могут стилизовать элементы оболочки TikTok Octo (#btnPanel, #titlebar и др.). Используйте инструмент customize_ui вместо плагина.`,
      };
    }
    if (ext === '.html' || ext === '.htm') {
      const htmlErr = validateHtmlFile(relPath, content, filesMap, panelScriptCandidates);
      if (htmlErr) return { ok: false, error: htmlErr };
    }
    if (ext === '.js' || ext === '.mjs') {
      const isMod = manifest?.module === true || ext === '.mjs';
      const jsErr = validateJsFileAst(relPath, content, {
        isModule: isMod,
        isMain: relPath === mainFile,
        isContentScript: contentJsSet.has(relPath),
        filesMap,
        requiredPerms,
      });
      if (jsErr) return { ok: false, error: jsErr };
    }
  }

  const missingPerms = [...requiredPerms].filter((perm) => !perms.includes(perm));
  if (missingPerms.length > 0) {
    return {
      ok: false,
      error: `Не хватает разрешений в manifest.permissions: ${missingPerms.join(', ')}`,
    };
  }

  if (
    (perms.includes('network') || requiredPerms.has('network')) &&
    (!Array.isArray(manifest?.networkHosts) || manifest.networkHosts.length === 0)
  ) {
    return {
      ok: false,
      error: 'Для разрешения network обязательно укажите домены в manifest.networkHosts.',
    };
  }

  return { ok: true };
}

module.exports = {
  TOOLBAR_ICON_PRESETS,
  normalizePluginId,
  normalizeRelAssetPath,
  validateJsSyntax,
  validatePluginStatic,
};
