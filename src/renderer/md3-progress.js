'use strict';

/**
 * Настоящие волновые и круговые индикаторы прогресса Material Design 3 Expressive.
 *
 * Рисуют плавную синусоидальную волну с округлыми концами, зазором до неактивного
 * трека и конечной точкой-ограничителем на HiDPI <canvas> без растяжения
 * статичной SVG-маски. При скрытии элемента или prefers-reduced-motion: reduce
 * цикл анимации автоматически останавливается.
 */
(() => {
  const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') || null;
  const liveProgressBars = new Set();
  let themeObserver = null;
  let visibilityBound = false;
  let cachedRootColors = null;

  const OBSERVED_ROOT_ATTRS = [
    'data-theme',
    'data-palette',
    'data-amoled',
    'data-rainbow',
    'data-low-spec',
    'style',
    'dir',
  ];
  const lastRootAttrs = new Map();

  function isLowSpec() {
    return document.documentElement?.dataset.lowSpec === 'true';
  }

  function invalidateThemeCache() {
    cachedRootColors = null;
    for (const entry of liveProgressBars) {
      entry.invalidate?.();
    }
  }

  function ensureThemeObserver() {
    if (!visibilityBound && typeof document.addEventListener === 'function') {
      visibilityBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') return;
        for (const entry of liveProgressBars) {
          if (entry.wantsResume?.() && isElementVisible(entry.host, entry.allowZeroOpacity())) {
            entry.schedule();
          }
        }
      });
    }
    if (
      themeObserver ||
      typeof window.MutationObserver !== 'function' ||
      !document.documentElement
    ) {
      return;
    }
    const root = document.documentElement;
    for (const attr of OBSERVED_ROOT_ATTRS) {
      lastRootAttrs.set(attr, root.getAttribute(attr));
    }
    themeObserver = new window.MutationObserver((mutations) => {
      let anyChanged = false;
      let themeChanged = false;
      for (const mutation of mutations) {
        const attr = mutation.attributeName;
        if (!attr || !lastRootAttrs.has(attr)) continue;
        const nextVal = root.getAttribute(attr);
        if (nextVal !== lastRootAttrs.get(attr)) {
          lastRootAttrs.set(attr, nextVal);
          anyChanged = true;
          if (attr !== 'data-low-spec') themeChanged = true;
        }
      }
      if (!anyChanged) return;
      if (themeChanged) invalidateThemeCache();
      for (const entry of liveProgressBars) {
        if (isElementVisible(entry.host, entry.allowZeroOpacity())) {
          entry.schedule();
        }
      }
    });
    themeObserver.observe(root, {
      attributes: true,
      attributeFilter: OBSERVED_ROOT_ATTRS,
    });
  }

  const clamp01 = (value) => Math.min(1, Math.max(0, Number(value) || 0));

  const smoothstep = (edge0, edge1, x) => {
    const t = clamp01((x - edge0) / (edge1 - edge0 || 1));
    return t * t * (3 - 2 * t);
  };

  const easeOutQuad = (t) => 1 - (1 - clamp01(t)) ** 2;
  const easeInOutCubic = (t) => {
    const x = clamp01(t);
    return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
  };

  function readThemeColors(host) {
    if (!cachedRootColors) {
      const rootStyle = getComputedStyle(document.documentElement);
      cachedRootColors = {
        active: rootStyle.getPropertyValue('--md-primary').trim(),
        track:
          rootStyle.getPropertyValue('--md-surface-container-highest').trim() ||
          rootStyle.getPropertyValue('--md-secondary-container').trim() ||
          '#4c4566',
      };
    }
    const active = cachedRootColors.active || getComputedStyle(host).color || '#8c84a9';
    return { active, track: cachedRootColors.track };
  }

  function isElementVisible(host, allowZeroOpacity = false) {
    if (!host || !host.isConnected || host.hidden) return false;
    if (document.visibilityState === 'hidden') return false;
    if (host.closest('[hidden]')) return false;
    const style = getComputedStyle(host);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (!allowZeroOpacity && parseFloat(style.opacity) === 0) return false;
    return host.getClientRects().length > 0;
  }

  function syncCanvasSize(canvas, host, sizeCache, lowSpec = false) {
    let width = sizeCache ? sizeCache.width : 0;
    let height = sizeCache ? sizeCache.height : 0;
    if (!width || !height) {
      const rect = host.getBoundingClientRect();
      width = Math.max(0, Math.round(rect.width));
      height = Math.max(0, Math.round(rect.height));
      if (sizeCache) {
        sizeCache.width = width;
        sizeCache.height = height;
      }
    }
    if (!width || !height) return null;
    const dpr = Math.min(lowSpec ? 1.5 : 2, Math.max(1, window.devicePixelRatio || 1));
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = (sizeCache && sizeCache.ctx) || canvas.getContext('2d');
    if (!ctx) return null;
    if (sizeCache && !sizeCache.ctx) sizeCache.ctx = ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    return { ctx, width, height };
  }

  function strokeSineWave(ctx, x1, x2, midY, amp, wavelength, phase, step = 1.5) {
    if (x2 <= x1 + 0.25) return;
    ctx.beginPath();
    if (amp <= 0.08) {
      ctx.moveTo(x1, midY);
      ctx.lineTo(x2, midY);
      ctx.stroke();
      return;
    }
    const twoPiOverLambda = (Math.PI * 2) / wavelength;
    const yAt = (x) => midY + amp * Math.sin((x - phase) * twoPiOverLambda);
    ctx.moveTo(x1, yAt(x1));
    for (let x = x1 + step; x < x2; x += step) {
      ctx.lineTo(x, yAt(x));
    }
    ctx.lineTo(x2, yAt(x2));
    ctx.stroke();
  }

  function strokeStraight(ctx, x1, x2, midY) {
    if (x2 <= x1 + 0.25) return;
    ctx.beginPath();
    ctx.moveTo(x1, midY);
    ctx.lineTo(x2, midY);
    ctx.stroke();
  }

  function drawStopDot(ctx, x, y, radius, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  function indeterminateSegments(cycleT) {
    const segs = [];
    // Два плавных MD3 Expressive отрезка в одном цикле.
    if (cycleT < 0.72) {
      const head = easeOutQuad(cycleT / 0.44);
      const tail = easeInOutCubic((cycleT - 0.16) / 0.54);
      if (head > tail + 0.01) segs.push([tail, head]);
    }
    if (cycleT > 0.42) {
      const head = easeOutQuad((cycleT - 0.42) / 0.42);
      const tail = easeInOutCubic((cycleT - 0.62) / 0.38);
      if (head > tail + 0.01) segs.push([tail, head]);
    }
    return segs;
  }

  function attachLinear(host, initial = {}) {
    if (!host) return null;
    if (host.__octoProgress) {
      host.__octoProgress.set(initial);
      return host.__octoProgress;
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'md3-progress-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    host.append(canvas);

    const state = {
      mode: initial.mode === 'indeterminate' ? 'indeterminate' : 'determinate',
      value: clamp01(initial.value),
      displayedValue: clamp01(initial.value),
      active: initial.active !== false,
      showTrack: initial.showTrack !== false,
      showDot: initial.showDot !== false,
      strokeWidth: Number(initial.strokeWidth) || 3.4,
      amplitude: Number(initial.amplitude) || 2.1,
      wavelength: Number(initial.wavelength) || 24,
      speed: Number(initial.speed) || 34,
      displayedAmp: 0,
      phase: 0,
      cycleStart: window.performance.now(),
      lastTime: 0,
      lastVisible: true,
      visDirty: true,
      rafId: 0,
      destroyed: false,
      sizeCache: { width: 0, height: 0, ctx: null },
      cachedRtl: null,
    };

    const draw = (now) => {
      state.rafId = 0;
      if (state.destroyed || document.visibilityState === 'hidden') return;
      if (!host.isConnected || host.hidden || host.closest('[hidden]')) return;

      const reduced = Boolean(reducedMotionQuery && reducedMotionQuery.matches);
      const lowSpec = isLowSpec();

      if (state.visDirty) {
        state.visDirty = false;
        state.lastVisible = isElementVisible(host, state.active);
      }
      if (!state.lastVisible) {
        state.lastTime = 0;
        return;
      }

      const dt =
        state.lastTime > 0 ? Math.min(0.05, Math.max(0, (now - state.lastTime) / 1000)) : 0;
      state.lastTime = now;

      const frame = syncCanvasSize(canvas, host, state.sizeCache, lowSpec);
      if (!frame) return;

      const { ctx, width, height } = frame;
      if (state.cachedRtl === null) {
        state.cachedRtl = getComputedStyle(host).direction === 'rtl';
      }
      const isRtl = state.cachedRtl;
      const { active: activeColor, track: trackColor } = readThemeColors(host);

      const strokeW = Math.min(state.strokeWidth, Math.max(2, height * 0.45));
      const maxAmp = Math.min(state.amplitude, Math.max(0, (height - strokeW - 0.6) / 2));
      const pad = strokeW / 2 + 1.5;
      const usable = Math.max(0, width - pad * 2);
      const midY = height / 2;
      const gap = strokeW + 3.5;

      // Плавное сглаживание прогресса и амплитуды волны.
      if (reduced) {
        state.displayedValue = state.value;
      } else {
        const alpha = 1 - Math.exp(-dt * 14);
        state.displayedValue += (state.value - state.displayedValue) * alpha;
      }

      const targetAmp =
        !state.active || reduced
          ? 0
          : state.mode === 'indeterminate'
            ? maxAmp
            : maxAmp *
              smoothstep(0.005, 0.045, state.displayedValue) *
              smoothstep(0.995, 0.955, state.displayedValue);

      if (reduced) {
        state.displayedAmp = targetAmp;
      } else {
        const ampAlpha = 1 - Math.exp(-dt * 12);
        state.displayedAmp += (targetAmp - state.displayedAmp) * ampAlpha;
        if (state.active) {
          state.phase = (state.phase + dt * state.speed) % state.wavelength;
        }
      }

      ctx.lineWidth = strokeW;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (isRtl) {
        ctx.save();
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
      }

      const waveStep = lowSpec ? 2 : 1.5;

      if (state.mode === 'indeterminate') {
        const cycleDuration = 1850;
        const cycleElapsed = Math.max(0, now - state.cycleStart);
        const cycleT = reduced ? 0.35 : (cycleElapsed % cycleDuration) / cycleDuration;
        const rawSegs = indeterminateSegments(cycleT);
        const segs = rawSegs
          .map(([a, b]) => [pad + usable * clamp01(a), pad + usable * clamp01(b)])
          .filter(([x1, x2]) => x2 - x1 > 1.5)
          .sort((a, b) => a[0] - b[0]);

        // Рисуем неактивные участки дорожки в промежутках с зазорами.
        if (state.showTrack) {
          ctx.strokeStyle = trackColor;
          let cursor = pad;
          for (const [x1, x2] of segs) {
            const trackEnd = x1 - gap;
            if (trackEnd > cursor + 0.5) strokeStraight(ctx, cursor, trackEnd, midY);
            cursor = Math.max(cursor, x2 + gap);
          }
          if (width - pad > cursor + 0.5) {
            strokeStraight(ctx, cursor, width - pad, midY);
          }
          if (state.showDot && (!segs.length || segs[segs.length - 1][1] < width - pad - strokeW)) {
            drawStopDot(ctx, width - pad, midY, Math.max(1.4, strokeW * 0.38), activeColor);
          }
        }

        // Активные волновые отрезки.
        ctx.strokeStyle = activeColor;
        for (const [x1, x2] of segs) {
          strokeSineWave(
            ctx,
            x1,
            x2,
            midY,
            state.displayedAmp,
            state.wavelength,
            state.phase,
            waveStep,
          );
        }
      } else {
        const v = clamp01(state.displayedValue);
        const activeEnd = pad + usable * v;

        if (state.showTrack) {
          const trackStart = v > 0.005 ? activeEnd + gap : pad;
          if (width - pad > trackStart + 0.5) {
            ctx.strokeStyle = trackColor;
            strokeStraight(ctx, trackStart, width - pad, midY);
          }
          if (state.showDot && v < 0.985) {
            drawStopDot(ctx, width - pad, midY, Math.max(1.4, strokeW * 0.38), activeColor);
          }
        }

        if (v > 0.005) {
          ctx.strokeStyle = activeColor;
          strokeSineWave(
            ctx,
            pad,
            Math.max(pad + 0.5, activeEnd),
            midY,
            state.displayedAmp,
            state.wavelength,
            state.phase,
            waveStep,
          );
        }
      }

      if (isRtl) ctx.restore();

      const needsMoreFrames =
        !reduced &&
        (state.active ||
          Math.abs(state.displayedValue - state.value) > 0.002 ||
          Math.abs(state.displayedAmp - targetAmp) > 0.05);

      if (needsMoreFrames) {
        state.rafId = window.requestAnimationFrame(draw);
      } else {
        state.lastTime = 0;
      }
    };

    const schedule = () => {
      if (state.destroyed) return;
      state.visDirty = true;
      if (state.rafId) return;
      state.rafId = window.requestAnimationFrame(draw);
    };

    const observer = new ResizeObserver((entries) => {
      const box = entries?.[0]?.contentRect;
      if (box) {
        state.sizeCache.width = Math.max(0, Math.round(box.width));
        state.sizeCache.height = Math.max(0, Math.round(box.height));
      } else {
        state.sizeCache.width = 0;
        state.sizeCache.height = 0;
      }
      schedule();
    });
    observer.observe(host);

    const onMediaChange = () => schedule();
    reducedMotionQuery?.addEventListener?.('change', onMediaChange);

    ensureThemeObserver();
    const themeEntry = {
      host,
      schedule,
      allowZeroOpacity: () => state.active,
      wantsResume: () => state.active,
      invalidate: () => {
        state.cachedRtl = null;
      },
    };
    liveProgressBars.add(themeEntry);

    const api = {
      set(patch = {}) {
        if (state.destroyed) return;
        let changed = false;
        if (patch.mode === 'indeterminate' || patch.mode === 'determinate') {
          if (patch.mode !== state.mode) {
            if (patch.mode === 'indeterminate') {
              state.cycleStart = window.performance.now();
            }
            state.mode = patch.mode;
            changed = true;
          }
        }
        if (patch.value !== undefined) {
          const nextValue = clamp01(patch.value);
          if (nextValue !== state.value) {
            state.value = nextValue;
            changed = true;
          }
        }
        if (patch.active !== undefined) {
          const nextActive = Boolean(patch.active);
          if (nextActive !== state.active) {
            if (nextActive && state.mode === 'indeterminate') {
              state.cycleStart = window.performance.now();
            }
            state.active = nextActive;
            changed = true;
          }
        }
        if (patch.showTrack !== undefined) {
          const nextTrack = Boolean(patch.showTrack);
          if (nextTrack !== state.showTrack) {
            state.showTrack = nextTrack;
            changed = true;
          }
        }
        if (patch.showDot !== undefined) {
          const nextDot = Boolean(patch.showDot);
          if (nextDot !== state.showDot) {
            state.showDot = nextDot;
            changed = true;
          }
        }
        if (changed || (state.active && !state.rafId)) {
          schedule();
        }
      },
      refresh: schedule,
      destroy() {
        state.destroyed = true;
        if (state.rafId) window.cancelAnimationFrame(state.rafId);
        observer.disconnect();
        reducedMotionQuery?.removeEventListener?.('change', onMediaChange);
        liveProgressBars.delete(themeEntry);
        canvas.remove();
        delete host.__octoProgress;
      },
    };

    host.__octoProgress = api;
    schedule();
    return api;
  }

  function attachCircular(host, initial = {}) {
    if (!host) return null;
    if (host.__octoCircularProgress) {
      host.__octoCircularProgress.refresh();
      return host.__octoCircularProgress;
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'md3-progress-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    host.append(canvas);

    const state = {
      strokeWidth: Number(initial.strokeWidth) || 5,
      startTime: window.performance.now(),
      lastVisible: true,
      visDirty: true,
      rafId: 0,
      destroyed: false,
      sizeCache: { width: 0, height: 0, ctx: null },
    };

    const draw = (now) => {
      state.rafId = 0;
      if (state.destroyed || document.visibilityState === 'hidden') return;
      if (!host.isConnected || host.hidden || host.closest('[hidden]')) return;
      const reduced = Boolean(reducedMotionQuery && reducedMotionQuery.matches);
      const lowSpec = isLowSpec();
      if (state.visDirty) {
        state.visDirty = false;
        state.lastVisible = isElementVisible(host, true);
      }
      if (!state.lastVisible) return;

      const frame = syncCanvasSize(canvas, host, state.sizeCache, lowSpec);
      if (!frame) return;

      const { ctx, width, height } = frame;
      const { active: activeColor, track: trackColor } = readThemeColors(host);

      const strokeW = Math.min(state.strokeWidth, Math.max(2, Math.min(width, height) * 0.1));
      const baseRadius = Math.max(4, Math.min(width, height) / 2 - strokeW / 2 - 2);
      const amp = reduced ? 0 : Math.min(2.2, baseRadius * 0.055);
      const radius = Math.max(4, baseRadius - amp);
      const cx = width / 2;
      const cy = height / 2;

      const elapsed = reduced ? 0 : Math.max(0, (now - state.startTime) / 1000);
      const breathPhase = (elapsed * 0.68) % 1;
      const sweep = reduced
        ? Math.PI * 0.65
        : Math.PI * (0.34 + 1.12 * (0.5 - 0.5 * Math.cos(breathPhase * Math.PI * 2)));
      const baseRot = reduced
        ? -Math.PI / 2
        : -Math.PI / 2 + elapsed * 3.1 + Math.sin(breathPhase * Math.PI * 2) * 0.45;
      const wavePhase = reduced ? 0 : elapsed * 3.8;
      const waves = 10;

      const gapAngle = Math.min(0.42, (strokeW * 2.15) / radius);

      ctx.lineWidth = strokeW;
      ctx.lineCap = 'round';

      // Неактивная дуга трека с разрывом на концах активной дуги.
      const trackStart = baseRot + sweep + gapAngle;
      const trackEnd = baseRot + Math.PI * 2 - gapAngle;
      if (trackEnd > trackStart + 0.05) {
        ctx.strokeStyle = trackColor;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, trackStart, trackEnd);
        ctx.stroke();
      }

      // Активная волновая дуга MD3 Expressive.
      ctx.strokeStyle = activeColor;
      ctx.beginPath();
      if (amp <= 0) {
        ctx.arc(cx, cy, radius, baseRot, baseRot + sweep);
      } else {
        const stepPx = lowSpec ? 2 : 1.5;
        const steps = Math.max(32, Math.ceil((sweep * radius) / stepPx));
        for (let i = 0; i <= steps; i += 1) {
          const u = i / steps;
          const angle = baseRot + sweep * u;
          const edgeFade = smoothstep(0, 0.14, u) * smoothstep(1, 0.86, u);
          const r = radius + amp * edgeFade * Math.sin(angle * waves - wavePhase);
          const x = cx + r * Math.cos(angle);
          const y = cy + r * Math.sin(angle);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      }
      ctx.stroke();

      if (!reduced) {
        state.rafId = window.requestAnimationFrame(draw);
      }
    };

    const schedule = () => {
      if (state.destroyed) return;
      state.visDirty = true;
      if (state.rafId) return;
      state.rafId = window.requestAnimationFrame(draw);
    };

    const observer = new ResizeObserver((entries) => {
      const box = entries?.[0]?.contentRect;
      if (box) {
        state.sizeCache.width = Math.max(0, Math.round(box.width));
        state.sizeCache.height = Math.max(0, Math.round(box.height));
      } else {
        state.sizeCache.width = 0;
        state.sizeCache.height = 0;
      }
      schedule();
    });
    observer.observe(host);

    const onMediaChange = () => schedule();
    reducedMotionQuery?.addEventListener?.('change', onMediaChange);

    ensureThemeObserver();
    const themeEntry = { host, schedule, allowZeroOpacity: () => true, wantsResume: () => true };
    liveProgressBars.add(themeEntry);

    const api = {
      refresh: schedule,
      destroy() {
        state.destroyed = true;
        if (state.rafId) window.cancelAnimationFrame(state.rafId);
        observer.disconnect();
        reducedMotionQuery?.removeEventListener?.('change', onMediaChange);
        liveProgressBars.delete(themeEntry);
        canvas.remove();
        delete host.__octoCircularProgress;
      },
    };

    host.__octoCircularProgress = api;
    schedule();
    return api;
  }

  window.octoProgress = { attachLinear, attachCircular };
})();
