/* Сайт TikTok Octo: тема и палитры, языки, анимации, клавиатура,
   загрузка файлов из последнего релиза GitHub и шаги установки. */
(function app() {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const html = document.documentElement;
  const I18N = window.OctoI18n;
  const R = window.OctoReleases;
  const Shapes = window.OctoShapes;
  const PALETTES = window.OCTO_PALETTES || [];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  // Последняя известная версия: ссылки на случай, если GitHub API недоступен.
  const FALLBACK_VERSION = '2.2.6';

  const store = {
    get(key, fallback) {
      try {
        return localStorage.getItem(key) || fallback;
      } catch (_) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch (_) {}
    },
  };

  const DOCS = window.OCTO_DOCS || [];

  const state = {
    lang: detectLang(),
    mode: store.get('octo-site-theme', 'system'),
    palette: store.get('octo-site-palette', 'octo-lavender'),
    docId: (DOCS[0] && DOCS[0].id) || 'quickstart',
    list: null,
    release: null,
    source: '',
    groups: null,
    os: null,
    detected: R.detectOS(navigator.userAgent, navigator.platform),
    arch: 'x64',
    selected: null,
    started: null,
  };
  const isMac = state.detected === 'mac' || state.detected === 'ios';

  function detectLang() {
    const saved = store.get('octo-site-lang', '');
    if (saved === 'ru' || saved === 'en') return saved;
    const langs = navigator.languages || [navigator.language || 'ru'];
    return langs.some((l) => /^(ru|uk|be|kk)\b/i.test(l)) ? 'ru' : 'en';
  }

  function t(key, ...args) {
    const dict = I18N.dyn[state.lang] || I18N.dyn.ru;
    const value = dict[key];
    const str = value !== undefined ? value : I18N.dyn.ru[key] !== undefined ? I18N.dyn.ru[key] : key;
    if (typeof str !== 'string') return str;
    return str.replace(/\{(\d+)\}/g, (_, i) => (args[Number(i)] !== undefined ? args[Number(i)] : ''));
  }

  const esc = R.escapeHtml;

  /* ───────────── Языки ───────────── */

  const originals = new Map();
  const originalAttrs = new Map();

  function captureOriginals() {
    $$('[data-i18n], [data-i18n-html]').forEach((el) => originals.set(el, el.innerHTML));
    $$('[data-i18n-attr]').forEach((el) => {
      const pairs = el.dataset.i18nAttr.split(';').map((pair) => pair.split(':'));
      originalAttrs.set(
        el,
        pairs.map(([attr, key]) => ({ attr, key, value: el.getAttribute(attr) || '' })),
      );
    });
  }

  function applyLang() {
    const en = state.lang === 'en';
    html.lang = state.lang;
    originals.forEach((ru, el) => {
      const key = el.dataset.i18n || el.dataset.i18nHtml;
      const value = en ? I18N.en[key] : ru;
      if (value !== undefined) el.innerHTML = value;
    });
    originalAttrs.forEach((list, el) => {
      for (const item of list) {
        const value = en ? I18N.en[item.key] : item.value;
        if (value !== undefined) el.setAttribute(item.attr, value);
      }
    });
    document.title = t('title');
    const btn = $('#langBtn');
    btn.setAttribute('aria-label', t('langAria'));
    btn.title = en ? 'Русский' : 'English';
    $('#langBadge').textContent = en ? 'RU' : 'EN';
    renderRibbon();
    renderKeys();
    renderSwatches();
    renderDocs();
    updateThemeButton();
    renderRelease();
    syncNavIndicator(true);
  }

  /* ───────────── Тема и палитры ───────────── */

  function applyTheme(withTransition, origin) {
    const run = () => window.OctoTheme.apply(state.mode, state.palette);
    if (!withTransition || reduced.matches || !document.startViewTransition) {
      run();
      afterTheme();
      return;
    }
    const x = origin ? origin.x : window.innerWidth / 2;
    const y = origin ? origin.y : window.innerHeight / 2;
    const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    html.style.setProperty('--vt-x', `${x}px`);
    html.style.setProperty('--vt-y', `${y}px`);
    html.style.setProperty('--vt-r', `${r}px`);
    document.startViewTransition(run).finished.finally(afterTheme);
  }

  function afterTheme() {
    updateThemeButton();
    renderSwatches();
  }

  function updateThemeButton() {
    const icons = { system: 'brightness_auto', dark: 'dark_mode', light: 'light_mode' };
    $('#themeIcon').textContent = icons[state.mode] || icons.system;
    const label = t(`theme.${state.mode}.aria`);
    const btn = $('#themeBtn');
    btn.setAttribute('aria-label', label);
    btn.title = label;
    $$('#schemeGroup button').forEach((b) => {
      b.setAttribute('aria-checked', String(b.dataset.mode === state.mode));
    });
  }

  function setMode(mode, origin) {
    state.mode = mode;
    store.set('octo-site-theme', mode);
    applyTheme(true, origin);
  }

  function originOf(event) {
    const el = event.currentTarget;
    if (event.clientX || event.clientY) return { x: event.clientX, y: event.clientY };
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function renderSwatches() {
    const box = $('#swatches');
    if (!box) return;
    const scheme = html.dataset.scheme === 'light' ? 'light' : 'dark';
    if (!box.children.length) {
      box.innerHTML = PALETTES.map(
        (p) => `<button type="button" class="swatch" role="radio" data-id="${esc(p.id)}">
          <span class="swatch__disc"><i></i><i></i><i></i><span class="swatch__check ms">check</span></span>
          <span class="swatch__name"></span></button>`,
      ).join('');
      $$('.swatch', box).forEach((btn) => {
        btn.addEventListener('click', (event) => {
          if (state.palette === btn.dataset.id) return;
          state.palette = btn.dataset.id;
          store.set('octo-site-palette', state.palette);
          applyTheme(true, originOf(event));
        });
      });
    }
    $$('.swatch', box).forEach((btn) => {
      const p = PALETTES.find((item) => item.id === btn.dataset.id);
      const tk = p[scheme];
      const [a, b, c] = $$('.swatch__disc i', btn);
      a.style.background = tk.primary;
      b.style.background = tk.secondaryContainer;
      c.style.background = tk.tertiary;
      $('.swatch__name', btn).textContent = p[state.lang] || p.ru;
      const on = p.id === html.dataset.palette;
      btn.setAttribute('aria-checked', String(on));
      btn.tabIndex = on ? 0 : -1;
    });
    const current = PALETTES.find((p) => p.id === html.dataset.palette) || PALETTES[0];
    if (current) $('#paletteName').textContent = current[state.lang] || current.ru;

    const dots = $('#heroDots');
    if (dots && !dots.children.length) {
      const pick = ['octo-lavender', 'sakura-rose', 'amber-honey', 'emerald-forest', 'sky-cerulean'];
      dots.innerHTML = pick
        .map((id) => PALETTES.find((p) => p.id === id))
        .filter(Boolean)
        .map((p) => `<i style="background:${p.dark.primary}"></i>`)
        .join('');
    }
  }

  // Стрелки внутри группы палитр, как у radiogroup.
  function initSwatchKeys() {
    $('#swatches').addEventListener('keydown', (event) => {
      const items = $$('.swatch');
      const index = items.indexOf(document.activeElement);
      if (index < 0) return;
      const cols = getComputedStyle($('#swatches')).gridTemplateColumns.split(' ').length;
      const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols };
      if (!(event.key in moves)) return;
      event.preventDefault();
      const next = items[(index + moves[event.key] + items.length) % items.length];
      next.focus();
      next.click();
    });
  }

  /* ───────────── Панель, меню, появление ───────────── */

  let syncNavIndicator = () => {};

  function initAppbar() {
    const bar = $('#appbar');
    const navWrap = $('.appbar__nav');
    const indicator = $('#navIndicator');
    const links = $$('.appbar__nav a');
    const sections = links.map((a) => $(a.getAttribute('href'))).filter(Boolean);
    let activeHref = (links[0] && links[0].getAttribute('href')) || '#features';
    let navLockUntil = 0;

    syncNavIndicator = (instant = false) => {
      if (!navWrap || !indicator) return;
      const active = links.find((a) => a.getAttribute('href') === activeHref);
      if (!active || !active.offsetWidth) {
        navWrap.classList.remove('has-indicator');
        indicator.style.opacity = '0';
        return;
      }
      if (instant) indicator.style.transition = 'none';
      navWrap.classList.add('has-indicator');
      indicator.style.width = `${active.offsetWidth}px`;
      indicator.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
      indicator.style.opacity = '1';
      if (instant) {
        void indicator.offsetWidth;
        indicator.style.transition = '';
      }
    };

    const setActiveNav = (href, instant = false) => {
      if (!href) return;
      activeHref = href;
      links.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === href));
      syncNavIndicator(instant);
    };

    links.forEach((a) => {
      a.addEventListener('click', () => {
        navLockUntil = Date.now() + 700;
        setActiveNav(a.getAttribute('href'));
      });
    });

    const pageBg = $('.page-bg');
    let lastScrollY = -1;
    let raf = 0;
    const syncScroll = () => {
      raf = 0;
      const y = Math.round(window.scrollY);
      const changed = y !== lastScrollY;
      lastScrollY = y;

      // Сначала чтения layout, потом записи в DOM, чтобы не вызывать forced reflow.
      let nextHref = null;
      if (Date.now() >= navLockUntil && sections.length) {
        let current = sections[0];
        for (const sec of sections) {
          if (sec.getBoundingClientRect().top <= 170) current = sec;
        }
        if (current) nextHref = `#${current.id}`;
      }

      bar.classList.toggle('is-scrolled', y > 8);
      if (changed && pageBg && !reduced.matches) {
        pageBg.style.setProperty('--scroll-y', `${y}px`);
      }
      if (nextHref && nextHref !== activeHref) setActiveNav(nextHref);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(syncScroll);
    };

    setActiveNav(activeHref, true);
    syncScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => syncNavIndicator(true));
    }

    const menuBtn = $('#menuBtn');
    const nav = $('#mobileNav');
    const closeNav = () => {
      nav.hidden = true;
      menuBtn.setAttribute('aria-expanded', 'false');
      $('.ms', menuBtn).textContent = 'menu';
    };
    menuBtn.addEventListener('click', () => {
      const open = nav.hidden;
      nav.hidden = !open;
      menuBtn.setAttribute('aria-expanded', String(open));
      $('.ms', menuBtn).textContent = open ? 'close' : 'menu';
    });
    nav.addEventListener('click', (event) => {
      if (event.target.closest('a')) closeNav();
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 1040) closeNav();
      syncNavIndicator(true);
    });
  }

  function initReveal() {
    const items = $$('.reveal');
    items.forEach((el, i) => el.style.setProperty('--delay', `${(i % 4) * 70}ms`));
    if (!('IntersectionObserver' in window)) {
      items.forEach((el) => el.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('is-in');
          io.unobserve(entry.target);
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
    );
    items.forEach((el) => io.observe(el));
  }

  function initCounters() {
    const nums = $$('[data-count]');
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          io.unobserve(entry.target);
          const el = entry.target;
          const target = Number(el.dataset.count);
          if (reduced.matches) continue;
          const start = performance.now();
          const dur = 1100;
          const step = (now) => {
            const p = Math.min(1, (now - start) / dur);
            const eased = 1 - Math.pow(1 - p, 4);
            el.textContent = String(Math.round(target * eased));
            if (p < 1) requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        }
      },
      { threshold: 0.6 },
    );
    nums.forEach((el) => io.observe(el));
  }

  function renderRibbon() {
    const track = $('#ribbon');
    const items = t('ribbon');
    const chips = items
      .map(([icon, label]) => `<span class="ribbon__chip"><span class="ms">${icon}</span>${esc(label)}</span>`)
      .join('');
    track.innerHTML = chips + chips;
  }

  /* ───────────── Клавиатура ───────────── */

  const MOD = isMac ? '⌘' : 'Ctrl';
  const KEYS = [
    { id: 'k', keys: ['K'], test: (e, k) => k === 'k' && !e.ctrlKey && !e.metaKey },
    { id: 'j', keys: ['J'], test: (e, k) => k === 'j' && !e.ctrlKey && !e.metaKey },
    { id: 'l', keys: ['L'], test: (e, k) => k === 'l' && !e.ctrlKey && !e.metaKey },
    { id: 'comma', keys: [','], test: (e, k) => k === ',' && !e.ctrlKey && !e.metaKey },
    { id: 'period', keys: ['.'], test: (e, k) => k === '.' && !e.ctrlKey && !e.metaKey },
    { id: 'digit', keys: ['0–9'], test: (e, k) => /^[0-9]$/.test(k) && !e.ctrlKey && !e.metaKey },
    { id: 's', keys: ['S'], test: (e, k) => k === 's' && !e.ctrlKey && !e.metaKey && !e.shiftKey },
    { id: 'help', keys: ['?'], test: (e, k) => k === '?' },
    { id: 'palette', keys: [MOD, 'K'], test: (e, k) => k === 'k' && (e.ctrlKey || e.metaKey) && !e.shiftKey, block: true },
    { id: 'settings', keys: [MOD, ','], test: (e, k) => k === ',' && (e.ctrlKey || e.metaKey), block: true },
    { id: 'chat', keys: [MOD, 'Shift', 'C'], test: (e, k) => k === 'c' && (e.ctrlKey || e.metaKey) && e.shiftKey },
    { id: 'mute', keys: [MOD, 'Shift', 'M'], test: (e, k) => k === 'm' && (e.ctrlKey || e.metaKey) && e.shiftKey, block: true },
    { id: 'pip', keys: [MOD, 'Shift', 'P'], test: (e, k) => k === 'p' && (e.ctrlKey || e.metaKey) && e.shiftKey, block: true },
    { id: 'top', keys: [MOD, 'Shift', 'O'], test: (e, k) => k === 'o' && (e.ctrlKey || e.metaKey) && e.shiftKey, block: true },
    { id: 'plugins', keys: [MOD, 'Shift', 'E'], test: (e, k) => k === 'e' && (e.ctrlKey || e.metaKey) && e.shiftKey, block: true },
    { id: 'full', keys: ['F11'], test: (e) => e.key === 'F11' },
  ];

  function keyAction(def, digit) {
    const map = t('keys');
    if (def.id === 'digit') return String(map.digit).replace('{0}', String((digit || 0) * 10));
    return map[def.id];
  }

  let activeKeyDef = null;
  let activeKeyDigit;

  function showKey(def, digit) {
    activeKeyDef = def;
    activeKeyDigit = digit;
    const keys = def.id === 'digit' && digit !== undefined ? [String(digit)] : def.keys;
    $('#keyCombo').innerHTML = keys
      .map((k) => `<kbd>${esc(k)}</kbd>`)
      .join('<span class="plus">+</span>');
    $('#keyAction').textContent = keyAction(def, digit);
    $$('.key-row').forEach((row) => row.classList.toggle('is-hit', row.dataset.id === def.id));
  }

  function renderKeys() {
    const grid = $('#keyGrid');
    grid.innerHTML = KEYS.map(
      (def) => `<button type="button" class="key-row" data-id="${def.id}">
        <span>${esc(keyAction(def, def.id === 'digit' ? 5 : undefined))}</span>
        <span class="key-row__keys">${def.keys.map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span>
      </button>`,
    ).join('');
    $$('.key-row', grid).forEach((row) => {
      row.addEventListener('click', () => {
        const def = KEYS.find((d) => d.id === row.dataset.id);
        showKey(def, def.id === 'digit' ? 5 : undefined);
      });
    });
    showKey(activeKeyDef || KEYS[0], activeKeyDigit);
  }

  function initKeys() {
    const section = $('#keys');
    let visible = false;
    new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
    }, { threshold: 0.35 }).observe(section);

    window.addEventListener('keydown', (event) => {
      if (!visible || event.repeat) return;
      if (event.target.closest && event.target.closest('input, textarea, [contenteditable]')) return;
      const k = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const def = KEYS.find((d) => d.test(event, k));
      if (!def) return;
      if (def.block) event.preventDefault();
      showKey(def, def.id === 'digit' ? Number(k) : undefined);
    });
  }

  /* ───────────── Snackbar и буфер обмена ───────────── */

  let snackTimer = 0;
  function snackbar(text, action) {
    const bar = $('#snackbar');
    const btn = $('#snackbarAction');
    clearTimeout(snackTimer);
    bar.classList.remove('is-out');
    $('#snackbarText').textContent = text;
    btn.hidden = !action;
    btn.onclick = null;
    if (action) {
      btn.textContent = action.label;
      btn.onclick = () => {
        action.run();
        hide();
      };
    }
    bar.hidden = false;
    // Перезапуск анимации появления.
    bar.style.animation = 'none';
    void bar.offsetWidth;
    bar.style.animation = '';
    function hide() {
      bar.classList.add('is-out');
      setTimeout(() => {
        bar.hidden = true;
        bar.classList.remove('is-out');
      }, 220);
    }
    snackTimer = setTimeout(hide, 6000);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (_) {}
      area.remove();
      return ok;
    }
  }

  /* ───────────── Документация ───────────── */

  function syncDocsIndicator(instant = false) {
    const nav = $('#docsNav');
    const indicator = $('#docsIndicator');
    if (!nav || !indicator) return;
    const active = $('.docs__tab[aria-selected="true"]', nav);
    if (!active || !active.offsetHeight || getComputedStyle(indicator).display === 'none') {
      nav.classList.remove('has-indicator');
      return;
    }
    if (instant) indicator.style.transition = 'none';
    nav.classList.add('has-indicator');
    indicator.style.height = `${active.offsetHeight}px`;
    indicator.style.transform = `translate3d(0, ${active.offsetTop}px, 0)`;
    indicator.style.opacity = '1';
    if (instant) {
      void indicator.offsetHeight;
      indicator.style.transition = '';
    }
  }

  function renderDocs(animatePanel = false) {
    const nav = $('#docsNav');
    const panel = $('#docsPanel');
    if (!nav || !panel || !DOCS.length) return;
    const lang = state.lang === 'en' ? 'en' : 'ru';
    const current = DOCS.find((d) => d.id === state.docId) || DOCS[0];
    state.docId = current.id;

    let tabs = $$('.docs__tab', nav);
    if (!tabs.length) {
      for (const doc of DOCS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'docs__tab';
        btn.setAttribute('role', 'tab');
        btn.dataset.doc = doc.id;
        btn.id = `doc-tab-${doc.id}`;
        btn.innerHTML = `<span class="ms" aria-hidden="true">${esc(doc.icon)}</span><span class="docs__tab-label"></span>`;
        btn.addEventListener('click', () => {
          if (state.docId === doc.id) return;
          state.docId = doc.id;
          renderDocs(true);
        });
        nav.appendChild(btn);
      }
      tabs = $$('.docs__tab', nav);
    }

    tabs.forEach((btn) => {
      const doc = DOCS.find((d) => d.id === btn.dataset.doc);
      const copy = doc[lang] || doc.ru;
      const on = doc.id === current.id;
      $('.docs__tab-label', btn).textContent = copy.nav;
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    });

    const data = current[lang] || current.ru;
    const blocksHtml = data.blocks
      .map((block) => {
        const itemsHtml = block.items
          ? `<ul>${block.items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`
          : '';
        const codeHtml = block.code
          ? `<div class="copy-line"><code>${esc(block.code)}</code><button type="button" data-copy="${esc(block.code)}" aria-label="${esc(t('copy'))}" title="${esc(t('copy'))}"><span class="ms">content_copy</span></button></div>`
          : '';
        return `<section class="docs__block"><h4>${esc(block.title)}</h4>${itemsHtml}${codeHtml}</section>`;
      })
      .join('');

    panel.setAttribute('aria-labelledby', `doc-tab-${current.id}`);
    panel.innerHTML = `<div class="${animatePanel ? 'docs__inner' : ''}">
      <div class="docs__head">
        <div>
          <span class="docs__badge"><span class="ms ms--fill" aria-hidden="true">${esc(current.icon)}</span>${esc(data.badge)}</span>
          <h3 class="docs__title">${esc(data.title)}</h3>
          <p class="docs__lead">${esc(data.lead)}</p>
        </div>
        <a class="btn btn--tonal btn--s" href="${esc(data.url)}" rel="noopener">
          <span>${esc(t('openFullDoc'))}</span>
          <span class="ms" aria-hidden="true">open_in_new</span>
        </a>
      </div>
      <div class="docs__blocks">${blocksHtml}</div>
    </div>`;

    requestAnimationFrame(() => syncDocsIndicator(!animatePanel));
  }

  function initDocs() {
    const nav = $('#docsNav');
    if (!nav) return;
    nav.addEventListener('keydown', (event) => {
      const tabs = $$('.docs__tab', nav);
      const idx = tabs.indexOf(document.activeElement);
      if (idx < 0) return;
      const moves = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
      if (!(event.key in moves)) return;
      event.preventDefault();
      const next = tabs[(idx + moves[event.key] + tabs.length) % tabs.length];
      next.focus();
      next.click();
    });
    window.addEventListener('resize', () => syncDocsIndicator(true));
  }

  /* ───────────── Релизы и загрузка ───────────── */

  const KIND_ICON = {
    setup: 'install_desktop',
    portable: 'usb',
    msi: 'inventory_2',
    dmg: 'album',
    zip: 'folder_zip',
    appimage: 'deployed_code',
    deb: 'package_2',
    rpm: 'package_2',
    pacman: 'package_2',
    snap: 'widgets',
    flatpak: 'widgets',
    tar: 'folder_zip',
  };
  const ICON_SHAPES = ['cookie9', 'clover4', 'sunny12', 'burst8'];

  function fallbackRelease(version) {
    const base = `https://github.com/${R.REPO}/releases/download/v${version}/`;
    const names = [
      `tiktok-octo-${version}-win-x64-setup.exe`,
      `tiktok-octo-${version}-win-x64-portable.exe`,
      `tiktok-octo-${version}-mac-universal.dmg`,
      `tiktok-octo-${version}-mac-universal.zip`,
      `tiktok-octo-${version}-linux-x86_64.AppImage`,
      `tiktok-octo-${version}-linux-amd64.deb`,
      `tiktok-octo-${version}-linux-x86_64.rpm`,
    ];
    return {
      tag_name: `v${version}`,
      html_url: `https://github.com/${R.REPO}/releases/tag/v${version}`,
      published_at: '',
      body: '',
      assets: names.map((name) => ({ name, size: 0, browser_download_url: base + name })),
    };
  }

  function fmtDate(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    const sameYear = date.getFullYear() === new Date().getFullYear();
    return new Intl.DateTimeFormat(state.lang === 'ru' ? 'ru-RU' : 'en-US', {
      day: 'numeric',
      month: 'long',
      ...(sameYear ? {} : { year: 'numeric' }),
    }).format(date);
  }

  function osLabel(os) {
    return t(`os.${os}`);
  }

  function assetTitle(asset) {
    return t(`kind.${asset.kind}.t`);
  }

  async function detectArch() {
    try {
      if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        const info = await navigator.userAgentData.getHighEntropyValues(['architecture']);
        if (/arm/i.test(info.architecture || '')) state.arch = 'arm64';
      }
    } catch (_) {}
  }

  function desktopOS() {
    return ['windows', 'mac', 'linux'].includes(state.detected) ? state.detected : null;
  }

  async function loadReleases() {
    await detectArch();
    try {
      const { list, source } = await R.fetchReleases({ storage: window.localStorage });
      state.list = list;
      state.source = source;
      state.release = R.latestStable(list) || fallbackRelease(FALLBACK_VERSION);
    } catch (_) {
      state.list = null;
      state.source = 'error';
      state.release = fallbackRelease(FALLBACK_VERSION);
    }
    state.groups = R.groupAssets(state.release, state.arch);
    if (!state.os) state.os = desktopOS() || 'windows';
    renderRelease();
  }

  function renderRelease() {
    if (!state.release) return;
    renderHero();
    renderMeta();
    renderTabs();
    renderAssets();
    renderSteps();
    renderChangelog();
  }

  function renderHero() {
    const os = desktopOS();
    const chip = $('#releaseChipText');
    const rel = state.release;
    if (rel.published_at) chip.textContent = `${rel.tag_name} · ${t('released', fmtDate(rel.published_at))}`;
    else chip.textContent = rel.tag_name ? `${rel.tag_name} · ${t('chipFallback')}` : t('chipFallback');

    const main = $('#heroDownload');
    const best = os && state.groups[os] && state.groups[os][0];
    if (best) {
      main.href = best.url;
      main.setAttribute('download', best.name);
      main.dataset.asset = best.name;
      $('#heroDownloadLabel').textContent = t('downloadFor', osLabel(os));
      const size = R.formatSize(best.size, state.lang);
      $('#heroDownloadSub').textContent = [rel.tag_name, size, assetTitle(best)]
        .filter(Boolean)
        .join(' · ');
    } else {
      main.href = '#download';
      main.removeAttribute('download');
      delete main.dataset.asset;
      $('#heroDownloadLabel').textContent = t('downloadFree');
      $('#heroDownloadSub').textContent = 'Linux · Windows · macOS';
    }
    renderMenu();
  }

  function renderMenu() {
    const menu = $('#heroMenu');
    const order = ['windows', 'mac', 'linux'];
    const os = desktopOS();
    if (os) order.sort((a, b) => (a === os ? -1 : b === os ? 1 : 0));
    let out = '';
    order.forEach((key, i) => {
      const items = state.groups[key] || [];
      if (!items.length) return;
      if (i > 0) out += '<div class="menu__sep" role="separator"></div>';
      out += `<div class="menu__label">${esc(i === 0 && os ? t('menuFor', osLabel(key)) : osLabel(key))}</div>`;
      for (const a of items) {
        const size = R.formatSize(a.size, state.lang);
        out += `<a class="menu__item" role="menuitem" href="${esc(a.url)}" data-asset="${esc(a.name)}" download>
          <span class="ms">${KIND_ICON[a.kind] || 'download'}</span>
          <span><b>${esc(assetTitle(a))}</b><small>${esc([size, a.arch].filter(Boolean).join(' · '))}</small></span></a>`;
      }
    });
    out += `<div class="menu__sep" role="separator"></div>
      <a class="menu__item" role="menuitem" href="${esc(state.release.html_url || `https://github.com/${R.REPO}/releases`)}" rel="noopener">
        <span class="ms">open_in_new</span><span><b>${esc(t('allReleases'))}</b></span></a>`;
    menu.innerHTML = out;
  }

  function renderMeta() {
    const meta = $('#dlMeta');
    const rel = state.release;
    const parts = [];
    if (rel.tag_name) {
      parts.push(`<span class="meta-chip meta-chip--strong"><span class="ms">new_releases</span>${esc(t('version', rel.tag_name))}</span>`);
    }
    if (rel.published_at) {
      parts.push(`<span class="meta-chip"><span class="ms">event</span>${esc(t('released', fmtDate(rel.published_at)))}</span>`);
    }
    parts.push(`<span class="meta-chip"><svg class="i-svg" aria-hidden="true"><use href="#i-github"/></svg>${esc(t('fromGithub'))}</span>`);
    if (state.source === 'stale') parts.push(`<span class="meta-chip"><span class="ms">cloud_off</span>${esc(t('cachedNote'))}</span>`);
    meta.innerHTML = parts.join('');
    if (state.source === 'error') {
      meta.insertAdjacentHTML('beforeend', `<span class="meta-chip"><span class="ms">cloud_off</span>${esc(t('error', `v${FALLBACK_VERSION}`))}</span>`);
    }
  }

  function renderTabs() {
    $$('#osTabs button').forEach((btn) => {
      const on = btn.dataset.os === state.os;
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    });
    $('#assets').setAttribute('aria-labelledby', `tab-${state.os}`);
    const note = $('#osNote');
    if (state.detected === 'android' || state.detected === 'ios') {
      note.hidden = false;
      note.innerHTML = `<span class="ms">devices</span><span>${esc(t('mobileNote'))}</span>`;
    } else if (desktopOS() && state.os === desktopOS()) {
      note.hidden = false;
      note.innerHTML = `<span class="ms">check_circle</span><span>${esc(t('detected', osLabel(state.os)))}</span>`;
    } else {
      note.hidden = true;
    }
  }

  function renderAssets() {
    const box = $('#assets');
    const items = (state.groups && state.groups[state.os]) || [];
    if (!items.length) {
      box.innerHTML = `<div class="assets__empty">${esc(t('emptyOs'))}</div>`;
      return;
    }
    box.innerHTML = items
      .map((a, i) => {
        const size = R.formatSize(a.size, state.lang);
        const ext = a.name.includes('.') ? a.name.slice(a.name.lastIndexOf('.')) : '';
        const meta = [
          size ? `<span><span class="ms">hard_drive</span>${esc(size)}</span>` : '',
          `<span>${esc(a.arch)}</span>`,
          ext ? `<span>${esc(ext)}</span>` : '',
        ].join('');
        const started = state.started === a.name;
        return `<article class="asset${a.recommended ? ' asset--rec' : ''}${started ? ' is-started' : ''}" style="--i:${i}">
          ${a.recommended ? `<span class="asset__badge"><span class="ms ms--fill">star</span>${esc(t('recommended'))}</span>` : ''}
          <div class="asset__top">
            <span class="asset__icon" data-shape="${ICON_SHAPES[i % ICON_SHAPES.length]}"><span class="ms ms--fill">${KIND_ICON[a.kind] || 'download'}</span></span>
            <div><h3 class="asset__title">${esc(assetTitle(a))}</h3><p class="asset__desc">${esc(t(`kind.${a.kind}.d`))}</p></div>
          </div>
          <div class="asset__meta">${meta}</div>
          <div class="asset__actions">
            <a class="btn ${a.recommended ? 'btn--filled' : 'btn--tonal'} btn--m" href="${esc(a.url)}" download data-asset="${esc(a.name)}">
              <span class="ms ms--fill">${started ? 'download_done' : 'download'}</span>
              <span>${esc(started ? t('downloading') : t('download'))}</span>
            </a>
            ${a.digest ? `<button type="button" class="icon-btn hash-btn" data-hash="${esc(a.digest)}" aria-label="${esc(t('copyHash'))}" title="${esc(t('copyHash'))}"><span class="ms">fingerprint</span></button>` : ''}
          </div>
        </article>`;
      })
      .join('');
    $$('.asset__icon', box).forEach((el) => {
      el.style.clipPath = Shapes.polygon(el.dataset.shape);
    });
  }

  function findAsset(name) {
    if (!state.groups || !name) return null;
    for (const os of Object.keys(state.groups)) {
      const hit = state.groups[os].find((a) => a.name === name);
      if (hit) return hit;
    }
    return null;
  }

  function currentAsset() {
    const picked = findAsset(state.selected);
    if (picked && picked.os === state.os) return picked;
    return (state.groups && state.groups[state.os] && state.groups[state.os][0]) || null;
  }

  function stepsFor(asset) {
    const file = asset.name;
    const path = `~/Downloads/${file}`;
    const list = [{ key: 'download' }];
    switch (asset.kind) {
      case 'setup':
        list.push({ key: 'setup' });
        break;
      case 'portable':
        list.push({ key: 'portable' });
        break;
      case 'dmg':
      case 'zip':
        list.push({ key: asset.kind });
        list.push({ key: 'mac2', code: 'xattr -dr com.apple.quarantine "/Applications/TikTok Octo.app"' });
        break;
      case 'appimage':
        list.push({ key: 'appimage', code: `chmod +x ${path}\n${path}` });
        break;
      case 'deb':
        list.push({ key: 'deb', code: `sudo apt install ${path}` });
        break;
      case 'rpm':
        list.push({ key: 'rpm', code: `sudo dnf install ${path}` });
        break;
      case 'pacman':
        list.push({ key: 'pacman', code: `sudo pacman -U ${path}` });
        break;
      default:
        list.push({ key: 'generic' });
    }
    const autoUpdates = ['setup', 'dmg', 'appimage'].includes(asset.kind);
    list.push({ key: 'update', text: autoUpdates ? t('step.update.d') : t('step.update.portable') });
    return list;
  }

  let stepTimer = 0;
  function renderSteps(phase) {
    const asset = currentAsset();
    const box = $('#installSteps');
    const title = $('#installTitle');
    if (!asset) {
      box.innerHTML = '';
      return;
    }
    title.textContent = t('howto', assetTitle(asset));
    const started = state.started === asset.name;
    const steps = stepsFor(asset);
    box.innerHTML = steps
      .map((step, i) => {
        let cls = 'step';
        if (started && i === 0) cls += phase === 'next' ? ' is-done' : ' is-active';
        if (started && i === 1 && phase === 'next') cls += ' is-active';
        const desc =
          step.text ||
          (started && i === 0 && phase !== 'next' ? t('step.download.active') : t(`step.${step.key}.d`));
        const wave =
          started && i === 0 && phase !== 'next'
            ? '<span class="step__wave"><svg viewBox="0 0 200 10" preserveAspectRatio="none"><path d="M-20 5 Q -15 1 -10 5 T 0 5 T 10 5 T 20 5 T 30 5 T 40 5 T 50 5 T 60 5 T 70 5 T 80 5 T 90 5 T 100 5 T 110 5 T 120 5 T 130 5 T 140 5 T 150 5 T 160 5 T 170 5 T 180 5 T 190 5 T 200 5 T 210 5 T 220 5"/></svg></span>'
            : '';
        const code = step.code
          ? `<div class="copy-line"><code>${esc(step.code)}</code><button type="button" data-copy="${esc(step.code)}" aria-label="${esc(t('copy'))}" title="${esc(t('copy'))}"><span class="ms">content_copy</span></button></div>`
          : '';
        return `<li class="${cls}"><span class="step__num" aria-hidden="true"></span><b>${esc(t(`step.${step.key}.t`))}</b><p>${esc(desc)}</p>${wave}${code}</li>`;
      })
      .join('');
  }

  function startDownload(name, from) {
    const asset = findAsset(name);
    if (!asset) return;
    state.started = asset.name;
    state.selected = asset.name;
    if (asset.os !== state.os) state.os = asset.os;
    renderTabs();
    renderAssets();
    renderSteps('active');
    clearTimeout(stepTimer);
    stepTimer = setTimeout(() => renderSteps('next'), 2600);
    const action =
      from === 'hero' || from === 'menu'
        ? {
            label: state.lang === 'ru' ? 'Как установить' : 'How to install',
            run: () => $('#install').scrollIntoView({ behavior: 'smooth', block: 'center' }),
          }
        : { label: t('snackRetry'), run: () => triggerDownload(asset.url) };
    snackbar(t('snackStart', asset.name), action);
  }

  function triggerDownload(url) {
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function renderChangelog() {
    const box = $('#releases');
    if (!state.list || !state.list.length) {
      if (state.source === 'error') {
        box.innerHTML = `<div class="rel-latest"><p class="notes">${esc(t('errorShort'))}</p>
          <a class="btn btn--tonal btn--m rel-more" href="https://github.com/${R.REPO}/releases" rel="noopener"><span class="ms">open_in_new</span>${esc(t('allReleases'))}</a></div>`;
      }
      return;
    }
    const stable = state.list.filter((r) => !r.draft);
    const [latest, ...rest] = stable;
    const latestDate = latest.published_at ? t('released', fmtDate(latest.published_at)) : '';
    const latestHtml = `<article class="rel-latest">
        <div class="rel-latest__head">
          <span class="rel-tag">${esc(latest.tag_name)}</span>
          ${latestDate ? `<span class="rel-date">${esc(latestDate)}</span>` : ''}
          <a class="btn btn--text btn--s" href="${esc(latest.html_url)}" rel="noopener"><span>${esc(t('openGithub'))}</span><span class="ms">open_in_new</span></a>
        </div>
        <div class="notes">${R.renderHeadlines(latest.body)}</div>
      </article>`;
    const historyHtml = rest.length
      ? `<div class="rel-history"><p class="rel-history__title">${esc(t('history'))}</p>
        ${rest
          .slice(0, 6)
          .map((r) => {
            const d = r.published_at ? `<small>${esc(fmtDate(r.published_at))}</small>` : '';
            return `<details class="rel-item" name="releases"><summary><span>${esc(r.tag_name)}${d}</span><span class="ms qa__icon">add</span></summary>
            <div class="notes">${R.renderHeadlines(r.body) || `<p>${esc(r.name || '')}</p>`}</div></details>`;
          })
          .join('')}
        <a class="btn btn--outlined btn--m rel-more" href="https://github.com/${R.REPO}/releases" rel="noopener"><span class="ms">history</span>${esc(t('allReleases'))}</a>
        </div>`
      : '';
    box.innerHTML = latestHtml + historyHtml;
  }

  function initDownloads() {
    // Табы систем: клик и стрелки.
    const tabs = $$('#osTabs button');
    tabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.os = btn.dataset.os;
        state.selected = null;
        renderTabs();
        renderAssets();
        renderSteps();
      });
    });
    $('#osTabs').addEventListener('keydown', (event) => {
      const idx = tabs.indexOf(document.activeElement);
      if (idx < 0) return;
      const delta = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!delta) return;
      event.preventDefault();
      const next = tabs[(idx + delta + tabs.length) % tabs.length];
      next.focus();
      next.click();
    });

    // Загрузки: ссылка ведёт прямо на файл релиза, страница остаётся на месте.
    document.addEventListener('click', async (event) => {
      const link = event.target.closest('a[data-asset]');
      if (link) {
        const from = link.id === 'heroDownload' ? 'hero' : link.closest('#heroMenu') ? 'menu' : 'card';
        if (from === 'menu') closeMenu();
        // Отдаём клик браузеру — он скачивает файл по Content-Disposition.
        setTimeout(() => startDownload(link.dataset.asset, from), 0);
        return;
      }
      const hash = event.target.closest('[data-hash]');
      if (hash) {
        const ok = await copyText(hash.dataset.hash.replace(/^sha256:/, ''));
        if (ok) snackbar(`${t('copied')}: ${hash.dataset.hash.replace(/^sha256:/, '').slice(0, 16)}…`);
        return;
      }
      const copy = event.target.closest('[data-copy]');
      if (copy) {
        const ok = await copyText(copy.dataset.copy);
        if (ok) {
          snackbar(t('copiedCmd'));
          $('.ms', copy).textContent = 'check';
          setTimeout(() => {
            $('.ms', copy).textContent = 'content_copy';
          }, 1600);
        }
      }
    });

    // Меню сплит-кнопки.
    const toggle = $('#heroSplitToggle');
    const menu = $('#heroMenu');
    toggle.addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
    document.addEventListener('click', (event) => {
      if (!menu.hidden && !event.target.closest('#heroSplit')) closeMenu();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !menu.hidden) {
        closeMenu();
        toggle.focus();
      }
    });
    menu.addEventListener('keydown', (event) => {
      const items = $$('.menu__item', menu);
      const idx = items.indexOf(document.activeElement);
      const delta = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!delta) return;
      event.preventDefault();
      items[(idx + delta + items.length) % items.length].focus();
    });

    function openMenu() {
      menu.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      const first = $('.menu__item', menu);
      if (first) first.focus({ preventScroll: true });
    }
    function closeMenu() {
      menu.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
    }
  }

  /* ───────────── Запуск ───────────── */

  function initPerfPause() {
    const syncTab = () => html.classList.toggle('is-tab-hidden', document.hidden);
    syncTab();
    document.addEventListener('visibilitychange', syncTab);

    if (!('IntersectionObserver' in window)) return;
    const targets = $$('.hero, .ribbon, .bento, .outro');
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          entry.target.classList.toggle('is-offscreen', !entry.isIntersecting);
        }
      },
      { rootMargin: '140px 0px' },
    );
    targets.forEach((el) => io.observe(el));
  }

  function init() {
    captureOriginals();
    Shapes.init();
    initPerfPause();

    $('#langBtn').addEventListener('click', () => {
      state.lang = state.lang === 'ru' ? 'en' : 'ru';
      store.set('octo-site-lang', state.lang);
      applyLang();
    });
    $('#themeBtn').addEventListener('click', (event) => {
      const order = ['system', 'dark', 'light'];
      setMode(order[(order.indexOf(state.mode) + 1) % order.length], originOf(event));
    });
    $$('#schemeGroup button').forEach((btn) => {
      btn.addEventListener('click', (event) => setMode(btn.dataset.mode, originOf(event)));
    });
    window.OctoTheme.media.addEventListener('change', () => {
      if (state.mode === 'system') applyTheme(false);
    });

    initAppbar();
    initReveal();
    initCounters();
    initSwatchKeys();
    initKeys();
    initDocs();
    initDownloads();
    applyLang();
    loadReleases();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
