/* Релизы TikTok Octo с GitHub: какой файл кому подходит, разбор описания
   и загрузка списка через публичный API. Ядро без DOM — его проверяет
   test/site-releases.spec.js. */
(function releases(root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OctoReleases = api;
})(typeof window !== 'undefined' ? window : globalThis, function factory() {
  'use strict';

  const REPO = 'octomood/tiktok-octo';
  const API = `https://api.github.com/repos/${REPO}/releases?per_page=8`;
  const CACHE_KEY = 'octo-site-releases-v1';
  const CACHE_TTL = 15 * 60 * 1000;

  /** Какой ОС и формату соответствует файл релиза; служебные файлы — null. */
  function classifyAsset(name) {
    const lower = String(name || '').toLowerCase();
    if (!lower || /\.(yml|yaml|blockmap|sig|asc|sha256|txt|json)$/.test(lower)) return null;

    let arch = 'x64';
    if (/(arm64|aarch64)/.test(lower)) arch = 'arm64';
    else if (/universal/.test(lower)) arch = 'universal';
    else if (/(ia32|i386|x86(?!_64))/.test(lower)) arch = 'x86';
    else if (/armv7l/.test(lower)) arch = 'armv7l';

    if (lower.endsWith('.exe')) {
      const kind = /portable/.test(lower) ? 'portable' : 'setup';
      return { os: 'windows', kind, arch, rank: kind === 'setup' ? 0 : 1 };
    }
    if (lower.endsWith('.msi')) return { os: 'windows', kind: 'msi', arch, rank: 2 };
    if (lower.endsWith('.dmg')) return { os: 'mac', kind: 'dmg', arch, rank: 0 };
    if (lower.endsWith('.zip') && /(mac|darwin|osx)/.test(lower)) {
      return { os: 'mac', kind: 'zip', arch, rank: 1 };
    }
    if (lower.endsWith('.appimage')) return { os: 'linux', kind: 'appimage', arch, rank: 0 };
    if (lower.endsWith('.deb')) return { os: 'linux', kind: 'deb', arch, rank: 1 };
    if (lower.endsWith('.rpm')) return { os: 'linux', kind: 'rpm', arch, rank: 2 };
    if (lower.endsWith('.pacman') || lower.endsWith('.pkg.tar.zst')) {
      return { os: 'linux', kind: 'pacman', arch, rank: 3 };
    }
    if (lower.endsWith('.snap')) return { os: 'linux', kind: 'snap', arch, rank: 4 };
    if (lower.endsWith('.flatpak')) return { os: 'linux', kind: 'flatpak', arch, rank: 4 };
    if (/\.tar\.(gz|xz)$/.test(lower) && /linux/.test(lower)) {
      return { os: 'linux', kind: 'tar', arch, rank: 5 };
    }
    return null;
  }

  /** Раскладывает файлы релиза по системам; рекомендуемый — первым. */
  function groupAssets(release, preferArch = 'x64') {
    const groups = { windows: [], mac: [], linux: [] };
    const assets = (release && release.assets) || [];
    for (const asset of assets) {
      const info = classifyAsset(asset.name);
      if (!info) continue;
      groups[info.os].push({
        name: asset.name,
        size: asset.size || 0,
        url: asset.browser_download_url,
        digest: typeof asset.digest === 'string' ? asset.digest : '',
        downloads: asset.download_count || 0,
        ...info,
      });
    }
    const archScore = (item) => {
      if (item.arch === preferArch) return 0;
      if (item.arch === 'universal') return 0;
      return 1;
    };
    for (const os of Object.keys(groups)) {
      groups[os].sort((a, b) => archScore(a) - archScore(b) || a.rank - b.rank);
      groups[os].forEach((item, index) => {
        item.recommended = index === 0;
      });
    }
    return groups;
  }

  /** Система посетителя по userAgent/platform. */
  function detectOS(ua, platform) {
    const text = `${ua || ''} ${platform || ''}`.toLowerCase();
    if (/android/.test(text)) return 'android';
    if (/iphone|ipad|ipod/.test(text)) return 'ios';
    if (/win/.test(text)) return 'windows';
    if (/mac|darwin/.test(text)) return 'mac';
    if (/linux|x11|cros|bsd/.test(text)) return 'linux';
    return null;
  }

  /** Последний опубликованный релиз (без черновиков и пре-релизов). */
  function latestStable(list) {
    if (!Array.isArray(list)) return null;
    return list.find((item) => item && !item.draft && !item.prerelease) || null;
  }

  function formatSize(bytes, lang) {
    const mb = bytes / (1024 * 1024);
    const unit = lang === 'ru' ? 'МБ' : 'MB';
    if (!bytes) return '';
    return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} ${unit}`;
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function inline(text) {
    let out = escapeHtml(text);
    const codes = [];
    out = out.replace(/`([^`]+)`/g, (_, code) => {
      codes.push(code);
      return `\u0000${codes.length - 1}\u0000`;
    });
    out = out
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noopener">$1</a>');
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
  }

  /** Выделяет только заголовок пункта из строки списка релиза. */
  function extractHeadline(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    const boldStart = /^\*\*([^*]+)\*\*(?:\s*[—–\-:]|\s*$)/.exec(text);
    if (boldStart) return boldStart[1].trim();
    const sep = text.search(/\s+(?:—|–|-)\s+|:\s+/);
    const head = sep > 0 ? text.slice(0, sep).trim() : text;
    const clean = head.replace(/^\*\*([^*]+)\*\*$/, '$1').trim();
    return clean.length > 120 ? `${clean.slice(0, 119).trimEnd()}…` : clean;
  }

  /** Компактный рендер релиза: только секции и заголовки изменений. */
  function renderHeadlines(md) {
    const lines = String(md || '')
      .replace(/\r\n?/g, '\n')
      .split('\n');
    const html = [];
    let list = null;
    let hasPara = false;
    const flushList = () => {
      if (list && list.length) {
        html.push(`<ul>${list.map((item) => `<li>${inline(item)}</li>`).join('')}</ul>`);
      }
      list = null;
    };
    for (const raw of lines) {
      const line = raw.trimEnd();
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
      if (heading) {
        flushList();
        hasPara = false;
        const level = Math.min(4, Math.max(3, heading[1].length));
        html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      } else if (bullet) {
        const title = extractHeadline(bullet[1]);
        if (title) {
          list = list || [];
          list.push(title);
        }
      } else if (!line.trim()) {
        flushList();
      } else if (list && /^\s{2,}\S/.test(raw)) {
        // Продолжение длинного описания пункта пропускаем.
      } else if (!hasPara && !list) {
        const clean = line.trim();
        html.push(`<p>${inline(clean.length > 140 ? `${clean.slice(0, 139).trimEnd()}…` : clean)}</p>`);
        hasPara = true;
      }
    }
    flushList();
    return html.join('');
  }

  /** Небольшой и безопасный разбор Markdown из описания релиза. */
  function renderMarkdown(md) {
    const lines = String(md || '')
      .replace(/\r\n?/g, '\n')
      .split('\n');
    const html = [];
    let list = null;
    let para = [];
    const flushPara = () => {
      if (para.length) html.push(`<p>${inline(para.join(' '))}</p>`);
      para = [];
    };
    const flushList = () => {
      if (list) html.push(`<ul>${list.map((item) => `<li>${inline(item)}</li>`).join('')}</ul>`);
      list = null;
    };
    for (const raw of lines) {
      const line = raw.trimEnd();
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
      if (heading) {
        flushPara();
        flushList();
        const level = Math.min(4, Math.max(3, heading[1].length));
        html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      } else if (bullet) {
        flushPara();
        list = list || [];
        list.push(bullet[1]);
      } else if (!line.trim()) {
        flushPara();
        flushList();
      } else if (list && /^\s{2,}\S/.test(raw)) {
        list[list.length - 1] += ` ${line.trim()}`;
      } else {
        flushList();
        para.push(line.trim());
      }
    }
    flushPara();
    flushList();
    return html.join('');
  }

  /** Урезанная копия релиза для кэша: только то, что нужно странице. */
  function slim(release) {
    return {
      tag_name: release.tag_name,
      name: release.name,
      html_url: release.html_url,
      published_at: release.published_at,
      draft: Boolean(release.draft),
      prerelease: Boolean(release.prerelease),
      body: String(release.body || '').slice(0, 20000),
      assets: (release.assets || []).map((asset) => ({
        name: asset.name,
        size: asset.size,
        digest: asset.digest || '',
        download_count: asset.download_count,
        browser_download_url: asset.browser_download_url,
      })),
    };
  }

  function readCache(storage) {
    try {
      const raw = storage && storage.getItem(CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.list)) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  /**
   * Список релизов: свежий кэш → GitHub API (с повтором и паузой) → старый кэш.
   * Возвращает { list, source: 'cache' | 'network' | 'stale' }.
   */
  async function fetchReleases({ fetchImpl, storage, now = Date.now() } = {}) {
    const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    const cached = readCache(storage);
    if (cached && now - cached.time < CACHE_TTL) return { list: cached.list, source: 'cache' };

    let lastError = null;
    for (let attempt = 0; attempt < 3 && doFetch; attempt += 1) {
      try {
        const res = await doFetch(API, { headers: { Accept: 'application/vnd.github+json' } });
        if (res.status === 403 || res.status === 429) throw new Error(`rate-limit ${res.status}`);
        if (!res.ok) throw new Error(`http ${res.status}`);
        const data = await res.json();
        const list = (Array.isArray(data) ? data : []).filter((r) => !r.draft).map(slim);
        try {
          storage && storage.setItem(CACHE_KEY, JSON.stringify({ time: now, list }));
        } catch (_) {}
        return { list, source: 'network' };
      } catch (error) {
        lastError = error;
        if (/rate-limit/.test(String(error && error.message))) break;
        await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
      }
    }
    if (cached) return { list: cached.list, source: 'stale' };
    throw lastError || new Error('fetch unavailable');
  }

  return {
    REPO,
    API,
    CACHE_KEY,
    classifyAsset,
    groupAssets,
    detectOS,
    latestStable,
    formatSize,
    renderMarkdown,
    renderHeadlines,
    escapeHtml,
    fetchReleases,
  };
});
