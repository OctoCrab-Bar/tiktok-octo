/* Формы MD3 Expressive: генерация, плавное вращение на GPU и индикатор загрузки.
   clip-path вычисляется один раз без пересчёта на каждом кадре, а фоновые
   анимации автоматически ставятся на паузу вне экрана и на фоновой вкладке. */
(function shapes() {
  'use strict';

  const POINTS = 96;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  /** Радиус формы в зависимости от угла (0…2π), 1 — касание края. */
  const RADIUS = {
    circle: () => 1,
    cookie6: (t) => 0.9 + 0.1 * Math.cos(6 * t),
    cookie9: (t) => 0.92 + 0.08 * Math.cos(9 * t),
    sunny12: (t) => 0.88 + 0.12 * Math.pow(Math.abs(Math.cos(6 * t)), 2.2),
    burst8: (t) => 0.8 + 0.2 * Math.pow((1 + Math.cos(8 * t)) / 2, 1.6),
    flower6: (t) => 0.7 + 0.3 * Math.pow((1 + Math.cos(6 * t)) / 2, 0.9),
    clover4: (t) => 0.62 + 0.38 * Math.pow(Math.abs(Math.cos(2 * t)), 0.55),
    squircle: (t) => {
      const p = 4.2;
      return Math.pow(Math.pow(Math.abs(Math.cos(t)), p) + Math.pow(Math.abs(Math.sin(t)), p), -1 / p) / 1.19;
    },
  };

  const cache = new Map();
  const animMap = new WeakMap();
  const visibleSet = new Set();

  function polygon(name, rotation = 0) {
    const key = `${name}:${rotation}`;
    if (cache.has(key)) return cache.get(key);
    const fn = RADIUS[name] || RADIUS.circle;
    const raw = [];
    let max = 0;
    for (let i = 0; i < POINTS; i += 1) {
      const t = (i / POINTS) * Math.PI * 2;
      const r = fn(t);
      max = Math.max(max, r);
      raw.push([t + rotation, r]);
    }
    const pts = raw.map(([t, r]) => {
      const rr = (r / max) * 50;
      const x = 50 + rr * Math.cos(t - Math.PI / 2);
      const y = 50 + rr * Math.sin(t - Math.PI / 2);
      return `${x.toFixed(1)}% ${y.toFixed(1)}%`;
    });
    const value = `polygon(${pts.join(',')})`;
    cache.set(key, value);
    return value;
  }

  function syncAnim(el) {
    const anims = animMap.get(el);
    if (!anims) return;
    const active = !document.hidden && visibleSet.has(el);
    for (const anim of anims) {
      if (active) anim.play();
      else anim.pause();
    }
  }

  const morphObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visibleSet.add(entry.target);
        else visibleSet.delete(entry.target);
        syncAnim(entry.target);
      }
    },
    { rootMargin: '120px 0px' },
  );

  document.addEventListener('visibilitychange', () => {
    for (const el of visibleSet) syncAnim(el);
  });

  function morph(el) {
    const names = (el.dataset.morph || 'circle').split(/\s+/).filter(Boolean);
    const spin = Number(el.dataset.spin || 0);
    // Форму ставим статично, чтобы не перерастеризовывать clip-path на CPU каждый кадр.
    el.style.clipPath = polygon(names[0]);
    if (reduced.matches || !spin) return;
    const anim = el.animate([{ transform: 'rotate(0deg)' }, { transform: `rotate(${spin * 360}deg)` }], {
      duration: 64000 + Math.random() * 18000,
      iterations: Infinity,
    });
    anim.pause();
    animMap.set(el, [anim]);
    morphObserver.observe(el);
  }

  /** Индикатор загрузки: форма меняется и вращается, как в MD3 Expressive. */
  function loader(el) {
    if (el.dataset.ready) return;
    el.dataset.ready = '1';
    const order = ['sunny12', 'cookie9', 'burst8', 'flower6', 'clover4', 'cookie6'];
    el.style.clipPath = polygon(order[0]);
    if (reduced.matches) return;
    const a1 = el.animate(
      [...order, order[0]].map((name) => ({ clipPath: polygon(name) })),
      { duration: 4200, iterations: Infinity, easing: 'cubic-bezier(0.34, 0.8, 0.34, 1)' },
    );
    const a2 = el.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], {
      duration: 1600,
      iterations: Infinity,
    });
    const stopIfDetached = () => {
      if (el.isConnected && !document.hidden) {
        a1.play();
        a2.play();
        return;
      }
      a1.pause();
      a2.pause();
      if (!el.isConnected) {
        a1.cancel();
        a2.cancel();
        document.removeEventListener('visibilitychange', stopIfDetached);
      }
    };
    document.addEventListener('visibilitychange', stopIfDetached);
  }

  /** Статичная форма для иконок в плитках. */
  const STATIC = {
    'shape-cookie': 'cookie9',
    'shape-clover': 'clover4',
    'shape-sunny': 'sunny12',
    'shape-flower': 'burst8',
  };

  /** Волнистое кольцо (circular wavy progress, ограничено ~24 fps). */
  function wavyRing(svg, progress = 0.68) {
    const track = svg.querySelector('.wavy-ring__track');
    const value = svg.querySelector('.wavy-ring__value');
    if (!track || !value) return;
    const cx = 60;
    const cy = 60;
    const r = 50;
    const waves = 12;
    const amp = 3.2;
    const build = (from, to, phase) => {
      const steps = 64;
      let d = '';
      for (let i = 0; i <= steps; i += 1) {
        const a = from + ((to - from) * i) / steps;
        const rr = r + amp * Math.sin(a * waves + phase);
        const x = cx + rr * Math.cos(a - Math.PI / 2);
        const y = cy + rr * Math.sin(a - Math.PI / 2);
        d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
      }
      return d;
    };
    const end = Math.PI * 2 * progress;
    const gap = 0.16;
    track.setAttribute('d', build(end + gap, Math.PI * 2 - gap, 0).replace(/L/g, ' L'));
    let phase = 0;
    let lastDraw = 0;
    const draw = () => {
      value.setAttribute('d', build(0, end, phase));
    };
    draw();
    if (reduced.matches) return;
    const tick = (now) => {
      if (!svg.isConnected || svg.dataset.visible !== '1' || document.hidden) {
        svg.dataset.running = '';
        return;
      }
      if (now - lastDraw >= 42) {
        lastDraw = now;
        phase -= 0.08;
        draw();
      }
      requestAnimationFrame(tick);
    };
    const startIfVisible = () => {
      if (svg.dataset.visible === '1' && !document.hidden && !svg.dataset.running) {
        svg.dataset.running = '1';
        requestAnimationFrame(tick);
      }
    };
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        svg.dataset.visible = entry.isIntersecting ? '1' : '';
        startIfVisible();
      }
    });
    io.observe(svg);
    document.addEventListener('visibilitychange', startIfVisible);
  }

  function init(root = document) {
    root.querySelectorAll('[data-morph]').forEach((el) => {
      if (el.dataset.morphReady) return;
      el.dataset.morphReady = '1';
      morph(el);
    });
    root.querySelectorAll('[data-loader]').forEach(loader);
    for (const [cls, name] of Object.entries(STATIC)) {
      root.querySelectorAll(`.${cls}`).forEach((el) => {
        el.style.clipPath = polygon(name);
      });
    }
    root.querySelectorAll('.wavy-ring').forEach((svg) => wavyRing(svg));
  }

  window.OctoShapes = { polygon, init, loader };
})();
