'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const { ctx } = require('../../app-context');
const {
  registerWorld,
  prepareWorld,
  ensurePageWorld,
  wrapPageRun,
  unwrapPageRun,
} = require('../page-world');
const { LIMITS } = require('../constants');
const { evalInPage } = require('../../page-eval');
const { ACTIVE_VIDEO_FN_SRC } = require('../../media');
const { EXTRACT_TIMESTAMP_FN_SRC } = require('../../video-date');
const pageNetwork = require('../page-network');
const { isTikTokUrl } = require('../../shared');
const logger = require('../../logger');
const {
  hctx,
  hostWindows,
  SYSTEM_VIDEO_WORLD_ID,
  pushLog,
  send,
  getAllPageWebContents,
  getAllKnownWebContents,
  resolveTargetWebContents,
  hasPermission,
  hostForbidden,
  permissionDenied,
  targetWebContents,
  resolvePluginAssetFile,
} = require('./context');

let videoWatchInFlight = false;

function normalizeCssTargets(raw) {
  const valid = ['page', 'chat', 'frames'];
  if (!Array.isArray(raw) || raw.length === 0) return ['page'];
  const out = [];
  for (const item of raw) {
    if (valid.includes(item) && !out.includes(item)) out.push(item);
  }
  return out.length ? out : ['page'];
}

function safeFrameStyleId(pluginId, blockId) {
  const cleanPlugin = String(pluginId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanBlock = String(blockId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  const hash = crypto
    .createHash('sha1')
    .update(`${String(pluginId || '')}\0${String(blockId || '')}`)
    .digest('hex')
    .slice(0, 6);
  return `octo-plugin-css-${cleanPlugin}-${cleanBlock}-${hash}`;
}

function framesOf(wc) {
  try {
    const main = wc?.mainFrame;
    if (!main) return [];
    const list = Array.isArray(main.framesInSubtree)
      ? main.framesInSubtree
      : [main, ...(Array.isArray(main.frames) ? main.frames : [])];
    const mainOrigin = main.origin;
    return list.filter((frame) => {
      if (!frame || frame === main || frame.isDestroyed?.()) return false;
      const url = frame.url || '';
      if (url.startsWith('about:')) return true;
      if (isTikTokUrl(url)) return true;
      return frame.origin === mainOrigin;
    });
  } catch {
    return [];
  }
}

function frameCssScript(styleId, css) {
  return `(() => {
    const ID = ${JSON.stringify(styleId)};
    const CSS = ${JSON.stringify(css || '')};
    try {
      const fe = window.frameElement;
      if (fe) {
        const pw = fe.ownerDocument && fe.ownerDocument.defaultView;
        const st = pw ? pw.getComputedStyle(fe) : getComputedStyle(fe);
        const r = fe.getBoundingClientRect();
        if ((st && (st.display === 'none' || st.visibility === 'hidden')) || (r.width < 20 && r.height < 20 && /^about:/i.test(location.href))) {
          const old = document.querySelector('style#' + ID);
          if (old) old.remove();
          return false;
        }
      }
    } catch {}
    const existing = document.querySelector('style#' + ID);
    if (!CSS) {
      if (existing) existing.remove();
      return true;
    }
    const el = existing || document.createElement('style');
    if (!existing) {
      el.id = ID;
      (document.head || document.documentElement).appendChild(el);
    }
    if (el.textContent !== CSS) el.textContent = CSS;
    return true;
  })()`;
}

function applyFramesCss(wc, styleId, css) {
  if (!hasCommittedPage(wc)) return;
  for (const frame of framesOf(wc)) {
    frame.executeJavaScript(frameCssScript(styleId, css), false).catch(() => {});
  }
}

async function removeCssFromWc(wc, keys) {
  if (!wc || wc.isDestroyed() || !keys || !keys.length) return;
  await Promise.all(keys.map((key) => wc.removeInsertedCSS(key).catch(() => {})));
}

function takeWcKeys(weakMap, wc) {
  if (!weakMap || !wc) return [];
  const keys = weakMap.get(wc);
  if (!keys || !keys.length) return [];
  weakMap.delete(wc);
  return keys;
}

async function removeCss(entry) {
  const allWcs = getAllKnownWebContents();
  const tasks = [];
  for (const wc of allWcs) {
    const keys = takeWcKeys(entry.cssKeysByWc, wc);
    for (const [id, item] of entry.namedCss.entries()) {
      keys.push(...takeWcKeys(item.keysByWc, wc));
      const styleId = safeFrameStyleId(entry.id, id);
      applyFramesCss(wc, styleId, '');
    }
    if (keys.length) tasks.push(removeCssFromWc(wc, keys));
  }
  await Promise.all(tasks);
}

function hasCommittedPage(wc) {
  if (!wc || wc.isDestroyed()) return false;
  try {
    return Boolean(wc.getURL());
  } catch {
    return false;
  }
}

function waitForCommittedPage(wc, timeoutMs = 8000) {
  if (hasCommittedPage(wc)) return Promise.resolve(true);
  if (!wc || wc.isDestroyed()) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!wc.isDestroyed()) {
        wc.removeListener('dom-ready', done);
        wc.removeListener('destroyed', done);
      }
      resolve(hasCommittedPage(wc));
    };
    const timer = setTimeout(done, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    wc.once('dom-ready', done);
    wc.once('destroyed', done);
  });
}

async function applyCssToWc(entry, css, wc) {
  if (!hasCommittedPage(wc)) return false;
  try {
    const key = await wc.insertCSS(css, { cssOrigin: 'user' });
    if (entry.deactivating || !entry.cssBlocks.includes(css)) {
      wc.removeInsertedCSS(key).catch(() => {});
      return false;
    }
    const list = entry.cssKeysByWc.get(wc) || [];
    list.push(key);
    entry.cssKeysByWc.set(wc, list);
    return true;
  } catch {
    return false;
  }
}

async function applyCss(entry, css) {
  const wcs = getAllPageWebContents();
  let applied = false;
  for (const wc of wcs) {
    if (await applyCssToWc(entry, css, wc)) applied = true;
  }
  return applied;
}

async function insertNamedIntoWc(entry, id, item, wc, css) {
  if (!hasCommittedPage(wc)) return;
  try {
    const key = await wc.insertCSS(css, { cssOrigin: 'user' });
    const current = entry.namedCss.get(id);
    if (current && current.css === css && !entry.deactivating) {
      const prevKeys = current.keysByWc.get(wc);
      if (prevKeys && prevKeys.length) {
        removeCssFromWc(wc, prevKeys).catch(() => {});
      }
      current.keysByWc.set(wc, [key]);
    } else {
      wc.removeInsertedCSS(key).catch(() => {});
    }
  } catch {
    /* страница ушла */
  }
}

async function applyNamedCss(entry, id, css, targets = ['page']) {
  const normalizedTargets = normalizeCssTargets(targets);
  const allWcs = getAllKnownWebContents();
  const existing = entry.namedCss.get(id);
  if (existing) {
    await Promise.all(allWcs.map((wc) => removeCssFromWc(wc, takeWcKeys(existing.keysByWc, wc))));
  }
  const item = { css, targets: normalizedTargets, keysByWc: new WeakMap() };
  entry.namedCss.set(id, item);

  const styleId = safeFrameStyleId(entry.id, id);
  const wantsPage = normalizedTargets.includes('page');
  const wantsChat = normalizedTargets.includes('chat');
  const wantsFrames = normalizedTargets.includes('frames');
  const pageWcs = getAllPageWebContents();
  const chatWc = ctx.chatView?.webContents;

  if (wantsPage) {
    if (!pageWcs.some((wc) => hasCommittedPage(wc))) {
      logger.debug('plugin', 'named CSS queued until page ready', { id: entry.id, cssId: id });
    }
    for (const wc of pageWcs) {
      if (hasCommittedPage(wc)) await insertNamedIntoWc(entry, id, item, wc, css);
    }
  }
  if (wantsChat && hasCommittedPage(chatWc)) {
    await insertNamedIntoWc(entry, id, item, chatWc, css);
  }
  if (wantsFrames) {
    if (wantsPage) {
      for (const wc of pageWcs) applyFramesCss(wc, styleId, css);
    }
    if (wantsChat) applyFramesCss(chatWc, styleId, css);
  } else {
    for (const wc of allWcs) applyFramesCss(wc, styleId, '');
  }
  return true;
}

async function applyNamedCssForWc(entry, id, css, wc, targetKind = 'page') {
  if (!hasCommittedPage(wc)) return;
  const scopedId = `${id}::wc:${wc.id}`;
  const existing = entry.namedCss.get(scopedId);
  if (existing) {
    if (existing.css === css && existing.keysByWc.get(wc)?.length) return;
    await removeCssFromWc(wc, takeWcKeys(existing.keysByWc, wc));
  }
  const item = { css, targets: [targetKind], scopedWc: wc, keysByWc: new WeakMap() };
  entry.namedCss.set(scopedId, item);
  await insertNamedIntoWc(entry, scopedId, item, wc, css);
}

async function removeNamedCssForWc(entry, id, wc) {
  const scopedId = `${id}::wc:${wc?.id || 0}`;
  const existing = entry.namedCss.get(scopedId);
  if (!existing) return;
  entry.namedCss.delete(scopedId);
  await removeCssFromWc(wc, takeWcKeys(existing.keysByWc, wc));
}

async function removeNamedCss(entry, id) {
  const existing = entry.namedCss.get(id);
  if (!existing) return;
  entry.namedCss.delete(id);
  const allWcs = getAllKnownWebContents();
  const styleId = safeFrameStyleId(entry.id, id);
  await Promise.all(
    allWcs.map((wc) => {
      applyFramesCss(wc, styleId, '');
      return removeCssFromWc(wc, takeWcKeys(existing.keysByWc, wc));
    }),
  );
}

function totalCssBytes(entry) {
  let size = entry.cssBlocks.reduce((sum, block) => sum + Buffer.byteLength(block, 'utf8'), 0);
  for (const item of entry.namedCss.values()) size += Buffer.byteLength(item.css, 'utf8');
  return size;
}

async function reapplyCssForWc(entry, wc, targetKind = 'page') {
  if (!wc || wc.isDestroyed()) return;
  const oldKeys = takeWcKeys(entry.cssKeysByWc, wc);
  for (const [id, item] of entry.namedCss.entries()) {
    oldKeys.push(...takeWcKeys(item.keysByWc, wc));
    applyFramesCss(wc, safeFrameStyleId(entry.id, id), '');
  }
  if (oldKeys.length) await removeCssFromWc(wc, oldKeys);
  if (!hasPermission(entry, 'page:css') || !hasCommittedPage(wc)) return;

  if (targetKind === 'page') {
    for (const css of entry.cssBlocks) {
      await applyCssToWc(entry, css, wc);
    }
  }
  for (const [id, item] of entry.namedCss.entries()) {
    if (item.scopedWc && item.scopedWc !== wc) continue;
    const targets = normalizeCssTargets(item.targets);
    if (!targets.includes(targetKind)) continue;
    await insertNamedIntoWc(entry, id, item, wc, item.css);
    if (!entry.namedCss.has(id)) continue;
    if (targets.includes('frames')) {
      applyFramesCss(wc, safeFrameStyleId(entry.id, id), item.css);
    }
  }
}

async function reapplyCss(entry, { includeChat = true } = {}) {
  for (const wc of getAllPageWebContents()) {
    await reapplyCssForWc(entry, wc, 'page');
  }
  if (includeChat && ctx.chatView?.webContents) {
    await reapplyCssForWc(entry, ctx.chatView.webContents, 'chat');
  }
}

function overlayNodeId(pluginId, id) {
  const hash = crypto
    .createHash('sha1')
    .update(String(pluginId || ''))
    .digest('hex')
    .slice(0, 8);
  return `octo-plugin-overlay-${hash}-${id}`;
}

function removeAllOverlays(entry) {
  if (!entry?.overlays?.size) return;
  const ids = [...entry.overlays];
  entry.overlays.clear();
  const code = `(() => {
    for (const id of ${JSON.stringify(ids)}) {
      const node = document.getElementById(id);
      if (node) {
        clearTimeout(node.__octoTimer);
        node.remove();
      }
    }
  })()`;
  for (const wc of getAllKnownWebContents()) {
    if (hasCommittedPage(wc)) evalInPage(wc, [code]);
  }
}

function hasAnyWatchers() {
  for (const entry of hostWindows.values()) {
    if (entry.active && entry.watchers.size > 0) return true;
  }
  return false;
}

const WATCH_INTERVAL_MS = process.env.OCTO_E2E ? 900 : 2500;

const VIDEO_WATCH_INTERVAL_MS = process.env.OCTO_E2E ? 1200 : 3500;

function syncWatchTimer() {
  if (hasAnyWatchers()) {
    if (!hctx.watchTimer) {
      hctx.watchTimer = setInterval(() => {
        for (const entry of hostWindows.values()) {
          if (entry.active && entry.watchers.size > 0) {
            pollWatchersFor(entry).catch(() => {});
          }
        }
      }, WATCH_INTERVAL_MS);
      if (typeof hctx.watchTimer.unref === 'function') hctx.watchTimer.unref();
    }
  } else if (hctx.watchTimer) {
    clearInterval(hctx.watchTimer);
    hctx.watchTimer = null;
  }
}

async function pollWatchersFor(entry) {
  if (!entry || !entry.active || !entry.watchers.size || !hasPermission(entry, 'page:script')) {
    return;
  }
  const byWc = new Map();
  for (const [id, item] of entry.watchers.entries()) {
    const wc = resolveTargetWebContents(item.target || 'active');
    if (!hasCommittedPage(wc)) continue;
    let group = byWc.get(wc);
    if (!group) {
      group = [];
      byWc.set(wc, group);
    }
    group.push({
      id,
      selector: item.selector,
      attributes: Array.isArray(item.attributes) ? item.attributes : [],
      limit: Number(item.limit) || 12,
    });
  }

  for (const [wc, specs] of byWc.entries()) {
    let results;
    try {
      if (!(await prepareWorld(wc, entry.worldId))) continue;
      results = await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
        {
          code: `(() => {
            const specs = ${JSON.stringify(specs)};
            const out = {};
            for (const spec of specs) {
              try {
                const nodes = [...document.querySelectorAll(spec.selector)];
                const slice = nodes.slice(0, Math.min(30, Math.max(1, spec.limit || 12)));
                const texts = slice.map((n) => String(n.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 160));
                const entry = { count: nodes.length, texts };
                if (Array.isArray(spec.attributes) && spec.attributes.length > 0) {
                  entry.items = slice.map((n, idx) => {
                    const attrs = {};
                    for (const attr of spec.attributes) {
                      const val = n.getAttribute(attr);
                      if (val !== null) attrs[attr] = String(val).slice(0, 400);
                    }
                    return { text: texts[idx] || '', attrs };
                  });
                }
                out[spec.id] = entry;
              } catch {
                out[spec.id] = { count: 0, texts: [], invalid: true };
              }
            }
            return out;
          })()`,
        },
      ]);
    } catch {
      continue;
    }
    if (!results || typeof results !== 'object') continue;
    for (const [id, data] of Object.entries(results)) {
      const watcher = entry.watchers.get(id);
      if (!watcher || !data) continue;
      const hash = JSON.stringify(data);
      if (hash === watcher.lastHash) continue;
      watcher.lastHash = hash;
      const payload = {
        id,
        count: Number(data.count) || 0,
        matched: (Number(data.count) || 0) > 0,
        texts: Array.isArray(data.texts) ? data.texts : [],
      };
      if (Array.isArray(data.items)) payload.items = data.items;
      send(entry, 'page-watch', payload);
    }
  }
}

function collectMediaInfoScript(includeTimestamp = true) {
  return `(() => {
    const pickActive = (${ACTIVE_VIDEO_FN_SRC});
    const videos = [...document.querySelectorAll('video')];
    const videoEl = pickActive(videos, true);
    const card =
      (videoEl &&
        videoEl.closest(
          '[data-e2e="recommend-list-item-container"], [data-e2e="browse-video"], [data-e2e="feed-item"], article',
        )) ||
      document;
    // Текст без бейджей самого Octo (дата публикации и т. п. вставляются внутрь ника).
    const ownText = (el) => {
      if (!el.querySelector('.octo-video-date, [data-octo-video-date]')) return el.textContent || '';
      const clone = el.cloneNode(true);
      clone.querySelectorAll('.octo-video-date, [data-octo-video-date]').forEach((n) => n.remove());
      return clone.textContent || '';
    };
    const pickText = (selectors) => {
      for (const scope of card === document ? [document] : [card, document]) {
        for (const sel of selectors) {
          const el = scope.querySelector(sel);
          const text = el ? ownText(el).replace(/\\s+/g, ' ').trim() : '';
          if (text) return text;
        }
      }
      return '';
    };
    const url = String(document.URL || '');
    let author = pickText([
      '[data-e2e="browse-username"]',
      '[data-e2e="video-author-uniqueid"]',
      '[data-e2e="user-title"]',
    ]);
    if (!author && card !== document) {
      const authorLink = card.querySelector('a[href^="/@"]');
      if (authorLink) {
        const m = /^\\/@([^/?#]+)/.exec(authorLink.getAttribute('href') || '');
        if (m) author = '@' + decodeURIComponent(m[1]);
      }
    }
    if (!author) {
      try {
        const match = /^\\/@([^/]+)/.exec(new URL(url).pathname);
        if (match) author = '@' + decodeURIComponent(match[1]);
      } catch {}
    } else if (!author.startsWith('@')) {
      author = '@' + author;
    }
    const authorName = pickText([
      '[data-e2e="browse-nickname"]',
      '[data-e2e="video-author-nickname"]',
      '[data-e2e="user-subtitle"]',
    ]).slice(0, 120);
    const description = pickText([
      '[data-e2e="browse-video-desc"]',
      '[data-e2e="video-desc"]',
      'h1',
    ]).slice(0, 500);
    const music = pickText([
      '[data-e2e="browse-music"]',
      '[data-e2e="video-music"]',
      'a[href*="/music/"]',
    ]).slice(0, 160);
    const hashtags = [];
    const tagSet = new Set();
    const tagNodes = card.querySelectorAll('a[href*="/tag/"]');
    for (const node of tagNodes) {
      const tag = String(node.textContent || '').replace(/\\s+/g, '').trim();
      if (tag && !tagSet.has(tag.toLowerCase())) {
        tagSet.add(tag.toLowerCase());
        hashtags.push(tag.slice(0, 64));
        if (hashtags.length >= 20) break;
      }
    }

    let videoId = '';
    let videoUrl = '';
    const xgNode =
      (card !== document && card.id && card.id.includes('xgwrapper') ? card : null) ||
      card.querySelector('[id*="xgwrapper"]');
    if (xgNode) {
      const m = /(\\d{18,20})/.exec(xgNode.id || '');
      if (m) videoId = m[1];
    }
    if (!videoId) {
      const idAttrNode =
        (card !== document && card.getAttribute && card.getAttribute('data-video-id') ? card : null) ||
        card.querySelector('[data-video-id], [data-item-id], [data-aweme-id]');
      if (idAttrNode) {
        for (const attr of ['data-video-id', 'data-item-id', 'data-aweme-id']) {
          const val = String(idAttrNode.getAttribute(attr) || '').trim();
          if (/^\\d{15,22}$/.test(val)) {
            videoId = val;
            break;
          }
        }
      }
    }
    const videoLink = card.querySelector('a[href*="/video/"], a[href*="/photo/"]');
    if (videoLink) {
      const href = videoLink.getAttribute('href') || '';
      const m = /\\/(?:video|photo)\\/(\\d{15,22})/.exec(href);
      if (m && !videoId) videoId = m[1];
      if (href) {
        try {
          videoUrl = new URL(href, location.origin).href;
        } catch {}
      }
    }
    if (!videoId) {
      const m = /\\/(?:video|photo)\\/(\\d{15,22})/.exec(url);
      if (m) videoId = m[1];
    }
    if (!videoUrl) {
      if (videoId && author && url.startsWith('http')) {
        try {
          videoUrl = new URL('/' + author + '/video/' + videoId, location.origin).href;
        } catch {
          videoUrl = url;
        }
      } else {
        videoUrl = url;
      }
    }

    let createTime = 0;
    ${
      includeTimestamp
        ? `try {
      const extractTs = (${EXTRACT_TIMESTAMP_FN_SRC});
      createTime = Number(extractTs(card, true, videoEl)) || 0;
    } catch {}`
        : ''
    }

    const sources = [];
    const seenSrc = new Set();
    if (videoEl) {
      const candidates = [videoEl.currentSrc, videoEl.getAttribute('src')];
      for (const s of videoEl.querySelectorAll('source')) {
        candidates.push(s.src || s.getAttribute('src'));
      }
      for (const cand of candidates) {
        const str = typeof cand === 'string' ? cand.trim() : '';
        if (str && !seenSrc.has(str)) {
          seenSrc.add(str);
          sources.push(str);
        }
      }
    }
    const currentSrc = videoEl ? String(videoEl.currentSrc || videoEl.getAttribute('src') || '') : '';
    const poster = videoEl ? String(videoEl.poster || '') : '';
    const isBlob = Boolean(currentSrc && currentSrc.startsWith('blob:'));

    return {
      url,
      title: String(document.title || ''),
      author: author.slice(0, 120),
      authorName,
      description,
      videoId,
      videoUrl,
      hashtags,
      music,
      createTime,
      poster,
      sources,
      isBlob,
      video: videoEl
        ? {
            playing: !videoEl.paused && !videoEl.ended,
            paused: Boolean(videoEl.paused),
            ended: Boolean(videoEl.ended),
            muted: Boolean(videoEl.muted),
            volume: Number(videoEl.volume) || 0,
            playbackRate: Number(videoEl.playbackRate) || 1,
            time: Number(videoEl.currentTime) || 0,
            duration: Number.isFinite(videoEl.duration) ? videoEl.duration : 0,
            width: Number(videoEl.videoWidth) || 0,
            height: Number(videoEl.videoHeight) || 0,
            currentSrc,
            src: String(videoEl.getAttribute('src') || ''),
            poster,
            isBlob,
          }
        : null,
    };
  })()`;
}

function syncPageNetworkActive() {
  let needed = false;
  for (const entry of hostWindows.values()) {
    if (entry.active && hasPermission(entry, 'page:network')) {
      needed = true;
      break;
    }
  }
  pageNetwork.setActiveReason('plugins', needed);
}

function setBackgroundThrottling(throttled) {
  const next = Boolean(throttled);
  if (hctx.currentPluginThrottled === next) return;
  hctx.currentPluginThrottled = next;
  if (!hctx.sharedHostWin || hctx.sharedHostWin.isDestroyed()) return;
  try {
    hctx.sharedHostWin.webContents.setBackgroundThrottling(next);
  } catch {
    /* окно закрывается */
  }
}

function hasAnyVideoWatchers() {
  for (const entry of hostWindows.values()) {
    if (entry.active && entry.watchingVideo) return true;
  }
  return false;
}

const VIDEO_SIG_PROBE_SCRIPT = `(() => {
  const pickActive = window.__octoPickActiveVideo || (window.__octoPickActiveVideo = (${ACTIVE_VIDEO_FN_SRC}));
  const videoEl = pickActive(document.querySelectorAll('video'), true);
  const src = videoEl ? String(videoEl.currentSrc || videoEl.getAttribute('src') || '') : '';
  return JSON.stringify([String(document.URL || ''), src, String(document.title || '')]);
})()`;

let lastSharedLightSig = '';

let lastSharedFullInfo = null;

async function pollAllVideoWatchers() {
  if (videoWatchInFlight) return;
  if (!ctx.win || ctx.win.isDestroyed() || !ctx.win.isVisible() || ctx.win.isMinimized()) {
    return;
  }
  const wc = resolveTargetWebContents('active');
  if (!hasCommittedPage(wc)) return;

  const watchers = [];
  for (const entry of hostWindows.values()) {
    if (entry.active && entry.watchingVideo && hasPermission(entry, 'page:script')) {
      watchers.push(entry);
    }
  }
  if (!watchers.length) return;

  videoWatchInFlight = true;
  try {
    const lightSig = await (wc.mainFrame || wc)
      .executeJavaScript(VIDEO_SIG_PROBE_SCRIPT, false)
      .catch(() => '');
    const needFull = !lastSharedFullInfo || lightSig !== lastSharedLightSig;
    let info = lastSharedFullInfo;
    if (needFull) {
      registerWorld(SYSTEM_VIDEO_WORLD_ID, '__octo_system_video');
      if (!(await prepareWorld(wc, SYSTEM_VIDEO_WORLD_ID))) return;
      info = await wc
        .executeJavaScriptInIsolatedWorld(SYSTEM_VIDEO_WORLD_ID, [
          { code: collectMediaInfoScript(true) },
        ])
        .catch(() => null);
      if (!info || typeof info !== 'object') return;
      lastSharedLightSig = lightSig;
      lastSharedFullInfo = info;
    }
    const sig = JSON.stringify([
      info.videoId || '',
      info.videoUrl || '',
      info.video?.currentSrc || '',
      info.url || '',
    ]);
    for (const entry of watchers) {
      if (!entry.active || !entry.watchingVideo) continue;
      if (sig === entry.lastVideoSig) continue;
      entry.lastVideoSig = sig;
      send(entry, 'video-changed', info);
    }
  } catch {
    /* страница переходит */
  } finally {
    videoWatchInFlight = false;
  }
}

function syncVideoWatchTimer() {
  if (hasAnyVideoWatchers()) {
    if (!hctx.videoWatchTimer) {
      hctx.videoWatchTimer = setInterval(() => {
        pollAllVideoWatchers().catch(() => {});
      }, VIDEO_WATCH_INTERVAL_MS);
      if (typeof hctx.videoWatchTimer.unref === 'function') hctx.videoWatchTimer.unref();
    }
  } else if (hctx.videoWatchTimer) {
    clearInterval(hctx.videoWatchTimer);
    hctx.videoWatchTimer = null;
    lastSharedLightSig = '';
    lastSharedFullInfo = null;
  }
}

async function executePageScript(
  entry,
  code,
  args,
  { target = 'active', timeoutMs = 10_000, wc: explicitWc = null } = {},
) {
  if (!hasPermission(entry, 'page:script')) {
    return permissionDenied('page:script');
  }
  const isChat = target === 'chat';
  const wc = explicitWc || resolveTargetWebContents(target === 'page' ? 'active' : target);
  if (!wc || wc.isDestroyed()) return hostForbidden('Страница ещё не готова');
  if (!hasCommittedPage(wc)) {
    if (isChat || !(await waitForCommittedPage(wc))) {
      return hostForbidden('Страница ещё не готова');
    }
  }
  if (typeof code !== 'string' || !code.trim()) return hostForbidden('Пустой скрипт');
  if (code.length > LIMITS.pageScriptBytes) {
    return hostForbidden('Скрипт для страницы слишком большой');
  }
  // Граница — CSP мира и замки в нём (page-world.js), а не только сканер:
  // без них код плагина на страницу не попадает.
  if (!(await ensurePageWorld(wc, entry.worldId))) {
    return hostForbidden('Не удалось включить защиту изолированного мира страницы');
  }
  const timeoutLimit = Math.min(60_000, Math.max(1000, Number(timeoutMs) || 10_000));
  try {
    let timer = null;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        const err = new Error('таймаут выполнения');
        err.code = 'TIMEOUT';
        reject(err);
      }, timeoutLimit);
    });
    const runInWorld = async () => {
      const { token, source } = wrapPageRun(code, args);
      const value = await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [{ code: source }]);
      return unwrapPageRun(value, token);
    };
    const execution = runInWorld().then(async (reply) => {
      if (!reply.notReady) return reply;
      if (!(await ensurePageWorld(wc, entry.worldId))) {
        return { error: 'защита изолированного мира не включилась' };
      }
      const retry = await runInWorld();
      return retry.notReady ? { error: 'защита изолированного мира не включилась' } : retry;
    });
    let reply;
    try {
      reply = await Promise.race([execution, timeout]);
    } finally {
      clearTimeout(timer);
    }
    if (typeof reply.error === 'string') {
      return hostForbidden(`Ошибка на странице: ${reply.error}`);
    }
    return { ok: true, result: reply.result };
  } catch (err) {
    return hostForbidden(`Ошибка на странице: ${err.message}`, {
      ...(err?.code ? { code: err.code } : {}),
    });
  }
}

async function runPageCleanupForWc(entry, wc) {
  if (!entry || !entry.worldId || !hasCommittedPage(wc)) return;
  try {
    await wc.executeJavaScriptInIsolatedWorld(entry.worldId, [
      {
        code: 'if (typeof globalThis.__octoRunCleanup === "function") globalThis.__octoRunCleanup();',
      },
    ]);
  } catch {
    /* страница уже ушла */
  }
}

async function runPageCleanup(entry) {
  if (!entry || !entry.worldId) return;
  entry.injectedContentScripts = new WeakMap();
  for (const wc of getAllKnownWebContents()) {
    await runPageCleanupForWc(entry, wc);
  }
}

function matchesUrlPattern(url, patterns) {
  if (!Array.isArray(patterns) || !patterns.length) return true;
  const target = String(url || '');
  return patterns.some((pattern) => {
    const raw = String(pattern || '').trim();
    if (!raw || raw === '*' || raw === '<all_urls>') return true;
    const escaped = raw.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    try {
      return new RegExp(`^${escaped}$`, 'i').test(target);
    } catch {
      return false;
    }
  });
}

async function applyContentScripts(
  entry,
  target = 'page',
  wc = targetWebContents(target === 'chat' ? 'chat' : 'active'),
  { isSpa = false } = {},
) {
  if (!entry || !entry.active || !hasCommittedPage(wc)) return;
  const list = entry.manifest?.contentScripts;
  if (!Array.isArray(list) || !list.length) return;
  let url = '';
  try {
    url = wc.getURL() || '';
  } catch {
    return;
  }

  let injectedSet = entry.injectedContentScripts.get(wc);
  if (!injectedSet) {
    injectedSet = new Set();
    entry.injectedContentScripts.set(wc, injectedSet);
  }

  for (const spec of list) {
    if (spec.target !== 'both' && spec.target !== target) continue;
    const matched = matchesUrlPattern(url, spec.matches);
    if (!matched) {
      if (isSpa) {
        injectedSet.delete(spec.id);
        if (Array.isArray(spec.css) && spec.css.length) {
          for (let i = 0; i < spec.css.length; i += 1) {
            await removeNamedCssForWc(entry, `__cs_${spec.id}_${i}`, wc);
          }
        }
      }
      continue;
    }

    if (Array.isArray(spec.css) && spec.css.length && hasPermission(entry, 'page:css')) {
      for (let i = 0; i < spec.css.length; i += 1) {
        const cssId = `__cs_${spec.id}_${i}`;
        if (isSpa) {
          const existing = entry.namedCss.get(`${cssId}::wc:${wc.id}`);
          if (existing?.keysByWc?.get(wc)?.length) continue;
        }
        const resolved = resolvePluginAssetFile(entry, spec.css[i], LIMITS.cssBytes);
        if (!resolved) continue;
        try {
          const cssText = fs.readFileSync(resolved.file, 'utf8');
          await applyNamedCssForWc(entry, cssId, cssText, wc, target);
        } catch (err) {
          pushLog(entry, 'error', `contentScript CSS (${spec.css[i]}): ${err.message}`);
        }
      }
    }

    if (spec.file && hasPermission(entry, 'page:script') && !injectedSet.has(spec.id)) {
      const resolved = resolvePluginAssetFile(entry, spec.file, LIMITS.pageScriptBytes);
      if (!resolved) {
        pushLog(entry, 'error', `contentScript не найден: ${spec.file}`);
        continue;
      }
      injectedSet.add(spec.id);
      try {
        const code = fs.readFileSync(resolved.file, 'utf8');
        const outcome = await executePageScript(entry, code, undefined, { target, wc });
        if (!outcome.ok) {
          injectedSet.delete(spec.id);
          pushLog(entry, 'error', `contentScript (${spec.file}): ${outcome.error}`);
        }
      } catch (err) {
        injectedSet.delete(spec.id);
        pushLog(entry, 'error', `contentScript (${spec.file}): ${err.message}`);
      }
    }
  }
}

module.exports = {
  normalizeCssTargets,
  safeFrameStyleId,
  framesOf,
  frameCssScript,
  removeCss,
  hasCommittedPage,
  waitForCommittedPage,
  applyCss,
  applyNamedCss,
  removeNamedCss,
  totalCssBytes,
  reapplyCssForWc,
  reapplyCss,
  overlayNodeId,
  removeAllOverlays,
  syncWatchTimer,
  pollWatchersFor,
  collectMediaInfoScript,
  syncPageNetworkActive,
  setBackgroundThrottling,
  hasAnyVideoWatchers,
  pollAllVideoWatchers,
  syncVideoWatchTimer,
  executePageScript,
  runPageCleanup,
  applyContentScripts,
};
