'use strict';

/**
 * Повышение чёткости видео на видеокарте.
 *
 * Поверх активного <video> кладётся canvas того же размера, и каждый новый
 * кадр проходит два прохода WebGL:
 *   1. AMD FSR 1.0 EASU (Edge-Adaptive Spatial Upsampling) — направленный
 *      12-точечный Lanczos-2 апскейл вдоль границ без ступенек и ореолов;
 *   2. мелкий RCAS на экранном пикселе + двухмасштабный luma-deblur / clarity
 *      на шаге исходного пикселя видео (возвращает микродетали и убирает мыло
 *      сжатого 540p-потока с порогом по шуму и защитой от ореолов).
 *
 * Это не нейросеть: новых деталей, которых нет в потоке, не появляется, зато
 * фильтр работает в реальном времени даже на встроенной графике и не тянет
 * зависимостей. Кадры читаются только у видео, которое браузер разрешает
 * обрабатывать (тот же источник, blob:/MSE или CORS). Для «чужих» роликов
 * WebGL бросает SecurityError — тогда ролик показывается как есть, а мы
 * запоминаем источник и больше его не трогаем. Программную отрисовку
 * (SwiftShader, llvmpipe) не используем: она съедает процессор.
 *
 * Функции ниже выполняются в странице: player.js встраивает их исходник через
 * toString(), поэтому внутри нельзя ссылаться на что-то вне функции.
 */

/**
 * Видимая часть кадра внутри прямоугольника <video> с учётом object-fit.
 * Возвращает положение canvas в координатах видео и диапазон текстуры.
 */
function fitRect(boxW, boxH, videoW, videoH, fit) {
  if (!(boxW > 0 && boxH > 0 && videoW > 0 && videoH > 0)) return null;
  let sx;
  let sy;
  if (fit === 'fill') {
    sx = boxW / videoW;
    sy = boxH / videoH;
  } else {
    const contain = Math.min(boxW / videoW, boxH / videoH);
    let scale = contain;
    if (fit === 'cover') scale = Math.max(boxW / videoW, boxH / videoH);
    else if (fit === 'none') scale = 1;
    else if (fit === 'scale-down') scale = Math.min(1, contain);
    sx = scale;
    sy = scale;
  }
  const cw = videoW * sx;
  const ch = videoH * sy;
  const cx = (boxW - cw) / 2;
  const cy = (boxH - ch) / 2;
  const x0 = Math.max(0, cx);
  const y0 = Math.max(0, cy);
  const x1 = Math.min(boxW, cx + cw);
  const y1 = Math.min(boxH, cy + ch);
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return {
    x: x0,
    y: y0,
    w: x1 - x0,
    h: y1 - y0,
    u0: (x0 - cx) / cw,
    v0: (y0 - cy) / ch,
    u1: (x1 - cx) / cw,
    v1: (y1 - cy) / ch,
  };
}

/**
 * Ползунок «Резкость» (0–100) задаёт силу прохода чёткости:
 * на 0 % уже даёт хорошо заметную чёткость (0.85), на 100 % — максимум (1.70).
 */
function rcasSharpness(slider) {
  const value = Math.min(100, Math.max(0, Number(slider) || 0));
  return 0.85 + 0.85 * (value / 100);
}

function createUpscaler(pickVideo, fitRect, rcasSharpness, onFallback) {
  const CANVAS_ID = 'octo-upscale';
  const MAX_SIDE = 3840;
  const MAX_BLOCKED = 200;
  const POLL_MS = 300;

  const blockedSources = new Set();
  let enabled = false;
  let allowSoftware = false;
  let sharp = rcasSharpness(0);
  let status = 'off';
  let unsupported = false;
  let video = null;
  let canvas = null;
  let gl = null;
  let res = null;
  let timer = null;
  let frame = null;
  let layoutKey = '';
  let curLeft = 0;
  let curTop = 0;
  let size = { w: 0, h: 0 };
  let uvRect = [0, 0, 1, 1];
  let lastRect = null;

  const sourceOf = (node) => (node && (node.currentSrc || node.getAttribute('src'))) || '';

  const VERT = [
    'attribute vec2 p;',
    'uniform vec4 uvRect;',
    'uniform float flip;',
    'varying vec2 uv;',
    'void main() {',
    '  vec2 t = p * 0.5 + 0.5;',
    '  if (flip > 0.5) t.y = 1.0 - t.y;',
    '  uv = uvRect.xy + t * uvRect.zw;',
    '  gl_Position = vec4(p, 0.0, 1.0);',
    '}',
  ].join('\n');

  const PRECISION = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
  ].join('\n');

  // AMD FSR 1.0 EASU (Edge-Adaptive Spatial Upsampling, MIT):
  // оценивает направление границ по 12 текселям и тянет Lanczos-2 вдоль края.
  const EASU_FRAG = [
    PRECISION,
    'uniform sampler2D src;',
    'uniform vec2 size;',
    'varying vec2 uv;',
    'float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }',
    'void easuSet(inout vec2 dir, inout float len, float w, float b, float d, float e, float f, float h) {',
    '  float dirX = f - d;',
    '  float lenX = max(abs(f - e), abs(e - d));',
    '  dir.x += dirX * w;',
    '  lenX = clamp(abs(dirX) / max(lenX, 1e-4), 0.0, 1.0);',
    '  len += lenX * lenX * w;',
    '  float dirY = h - b;',
    '  float lenY = max(abs(h - e), abs(e - b));',
    '  dir.y += dirY * w;',
    '  lenY = clamp(abs(dirY) / max(lenY, 1e-4), 0.0, 1.0);',
    '  len += lenY * lenY * w;',
    '}',
    'void easuTap(inout vec3 aC, inout float aW, vec2 off, vec2 dir, vec2 len2, float lob, float clp, vec3 c) {',
    '  vec2 v;',
    '  v.x = off.x * dir.x + off.y * dir.y;',
    '  v.y = off.x * -dir.y + off.y * dir.x;',
    '  v *= len2;',
    '  float d2 = min(dot(v, v), clp);',
    '  float wB = 0.4 * d2 - 1.0;',
    '  float wA = lob * d2 - 1.0;',
    '  wB *= wB;',
    '  wA *= wA;',
    '  wB = (25.0 / 16.0) * wB - (9.0 / 16.0);',
    '  float w = wB * wA;',
    '  aC += c * w;',
    '  aW += w;',
    '}',
    'void main() {',
    '  vec2 pp = uv * size - 0.5;',
    '  vec2 fp = floor(pp);',
    '  vec2 f = pp - fp;',
    '  vec2 p0 = (fp + 0.5) / size;',
    '  vec2 t = 1.0 / size;',
    '  vec3 cb = texture2D(src, p0 + vec2(0.0, -t.y)).rgb;',
    '  vec3 cc = texture2D(src, p0 + vec2(t.x, -t.y)).rgb;',
    '  vec3 ce = texture2D(src, p0 + vec2(-t.x, 0.0)).rgb;',
    '  vec3 cf = texture2D(src, p0).rgb;',
    '  vec3 cg = texture2D(src, p0 + vec2(t.x, 0.0)).rgb;',
    '  vec3 ch = texture2D(src, p0 + vec2(2.0 * t.x, 0.0)).rgb;',
    '  vec3 ci = texture2D(src, p0 + vec2(-t.x, t.y)).rgb;',
    '  vec3 cj = texture2D(src, p0 + vec2(0.0, t.y)).rgb;',
    '  vec3 ck = texture2D(src, p0 + vec2(t.x, t.y)).rgb;',
    '  vec3 cl = texture2D(src, p0 + vec2(2.0 * t.x, t.y)).rgb;',
    '  vec3 cn = texture2D(src, p0 + vec2(0.0, 2.0 * t.y)).rgb;',
    '  vec3 co = texture2D(src, p0 + vec2(t.x, 2.0 * t.y)).rgb;',
    '  float lb = luma(cb), lc = luma(cc), le = luma(ce), lf = luma(cf);',
    '  float lg = luma(cg), lh = luma(ch), li = luma(ci), lj = luma(cj);',
    '  float lk = luma(ck), ll = luma(cl), ln = luma(cn), lo = luma(co);',
    '  vec2 dir = vec2(0.0);',
    '  float len = 0.0;',
    '  easuSet(dir, len, (1.0 - f.x) * (1.0 - f.y), lb, le, lf, lg, lj);',
    '  easuSet(dir, len, f.x * (1.0 - f.y), lc, lf, lg, lh, lk);',
    '  easuSet(dir, len, (1.0 - f.x) * f.y, lf, li, lj, lk, ln);',
    '  easuSet(dir, len, f.x * f.y, lg, lj, lk, ll, lo);',
    '  float dirR = dot(dir, dir);',
    '  dir = dirR < (1.0 / 32768.0) ? vec2(1.0, 0.0) : dir * inversesqrt(dirR);',
    '  len = len * 0.5;',
    '  len *= len;',
    '  float stretch = dot(dir, dir) / max(abs(dir.x), abs(dir.y));',
    '  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);',
    '  float lob = 0.5 + ((1.0 / 4.0 - 0.04) - 0.5) * len;',
    '  float clp = 1.0 / lob;',
    '  vec3 aC = vec3(0.0);',
    '  float aW = 0.0;',
    '  easuTap(aC, aW, vec2(0.0, -1.0) - f, dir, len2, lob, clp, cb);',
    '  easuTap(aC, aW, vec2(1.0, -1.0) - f, dir, len2, lob, clp, cc);',
    '  easuTap(aC, aW, vec2(-1.0, 0.0) - f, dir, len2, lob, clp, ce);',
    '  easuTap(aC, aW, vec2(0.0, 0.0) - f, dir, len2, lob, clp, cf);',
    '  easuTap(aC, aW, vec2(1.0, 0.0) - f, dir, len2, lob, clp, cg);',
    '  easuTap(aC, aW, vec2(2.0, 0.0) - f, dir, len2, lob, clp, ch);',
    '  easuTap(aC, aW, vec2(-1.0, 1.0) - f, dir, len2, lob, clp, ci);',
    '  easuTap(aC, aW, vec2(0.0, 1.0) - f, dir, len2, lob, clp, cj);',
    '  easuTap(aC, aW, vec2(1.0, 1.0) - f, dir, len2, lob, clp, ck);',
    '  easuTap(aC, aW, vec2(2.0, 1.0) - f, dir, len2, lob, clp, cl);',
    '  easuTap(aC, aW, vec2(0.0, 2.0) - f, dir, len2, lob, clp, cn);',
    '  easuTap(aC, aW, vec2(1.0, 2.0) - f, dir, len2, lob, clp, co);',
    '  vec3 min4 = min(min(cf, cg), min(cj, ck));',
    '  vec3 max4 = max(max(cf, cg), max(cj, ck));',
    '  gl_FragColor = vec4(clamp(aC / max(aW, 1e-4), min4, max4), 1.0);',
    '}',
  ].join('\n');

  // Проход 2: мелкий RCAS на экранном пикселе + двухмасштабный luma-deblur и
  // локальный микроконтраст (clarity) на шаге исходного пикселя видео.
  // Ограничение перелёта пропорционально локальному контрасту — не душит
  // тонкие детали (волосы, глаза, шрифт), но гасит шум на ровном фоне и ореолы.
  const RCAS_FRAG = [
    PRECISION,
    'uniform sampler2D src;',
    'uniform vec2 texel;',
    'uniform vec2 srcTexel;',
    'uniform float sharp;',
    'varying vec2 uv;',
    'float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }',
    'void main() {',
    '  vec3 b = texture2D(src, uv - vec2(0.0, texel.y)).rgb;',
    '  vec3 d = texture2D(src, uv - vec2(texel.x, 0.0)).rgb;',
    '  vec3 e = texture2D(src, uv).rgb;',
    '  vec3 f = texture2D(src, uv + vec2(texel.x, 0.0)).rgb;',
    '  vec3 h = texture2D(src, uv + vec2(0.0, texel.y)).rgb;',
    '  vec3 mn4 = min(min(b, d), min(f, h));',
    '  vec3 mx4 = max(max(b, d), max(f, h));',
    '  vec3 hitMin = min(mn4, e) / (4.0 * mx4 + 1e-4);',
    '  vec3 hitMax = (1.0 - max(mx4, e)) / (4.0 * mn4 - 4.0 - 1e-4);',
    '  vec3 lobeRGB = max(-hitMin, hitMax);',
    '  float lobe = max(-0.1875, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * min(1.0, sharp);',
    '  vec3 base = (lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0);',
    '  vec2 st = clamp(srcTexel * 1.05, texel * 1.35, texel * 4.5);',
    '  vec2 dg = st * 0.7071;',
    '  float l0 = luma(base);',
    '  float lN = luma(texture2D(src, uv - vec2(0.0, st.y)).rgb);',
    '  float lS = luma(texture2D(src, uv + vec2(0.0, st.y)).rgb);',
    '  float lW = luma(texture2D(src, uv - vec2(st.x, 0.0)).rgb);',
    '  float lE = luma(texture2D(src, uv + vec2(st.x, 0.0)).rgb);',
    '  float lNW = luma(texture2D(src, uv + vec2(-dg.x, -dg.y)).rgb);',
    '  float lNE = luma(texture2D(src, uv + vec2(dg.x, -dg.y)).rgb);',
    '  float lSW = luma(texture2D(src, uv + vec2(-dg.x, dg.y)).rgb);',
    '  float lSE = luma(texture2D(src, uv + vec2(dg.x, dg.y)).rgb);',
    '  float lAvg = 0.15 * (lN + lS + lW + lE) + 0.10 * (lNW + lNE + lSW + lSE);',
    '  float lMin = min(l0, min(min(min(lN, lS), min(lW, lE)), min(min(lNW, lNE), min(lSW, lSE))));',
    '  float lMax = max(l0, max(max(max(lN, lS), max(lW, lE)), max(max(lNW, lNE), max(lSW, lSE))));',
    '  float contrast = lMax - lMin;',
    '  float gate = smoothstep(0.015, 0.09, contrast);',
    '  float protect = 1.0 - 0.55 * smoothstep(0.50, 0.95, contrast);',
    '  vec2 wide = st * 2.2;',
    '  float lWide = 0.25 * (',
    '    luma(texture2D(src, uv + vec2(-wide.x, -wide.y)).rgb) +',
    '    luma(texture2D(src, uv + vec2(wide.x, -wide.y)).rgb) +',
    '    luma(texture2D(src, uv + vec2(-wide.x, wide.y)).rgb) +',
    '    luma(texture2D(src, uv + vec2(wide.x, wide.y)).rgb)',
    '  );',
    '  float fineDetail = (l0 - lAvg) * (1.65 * sharp);',
    '  float clarity = (l0 - lWide) * (0.35 * sharp);',
    '  float detail = (fineDetail + clarity) * gate * protect;',
    '  float overshoot = min(0.18 * sharp, contrast * 0.55 * sharp) * protect;',
    '  float maxDelta = 0.14 + 0.18 * sharp;',
    '  detail = clamp(detail, -maxDelta, maxDelta);',
    '  float targetL = clamp(l0 + detail, max(0.0, lMin - overshoot), min(1.0, lMax + overshoot));',
    '  gl_FragColor = vec4(clamp(base + vec3(targetL - l0), 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  const compile = (context, type, source) => {
    const shader = context.createShader(type);
    context.shaderSource(shader, source);
    context.compileShader(shader);
    if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) {
      throw new Error('shader: ' + context.getShaderInfoLog(shader));
    }
    return shader;
  };

  const program = (context, fragSource) => {
    const prog = context.createProgram();
    context.attachShader(prog, compile(context, context.VERTEX_SHADER, VERT));
    context.attachShader(prog, compile(context, context.FRAGMENT_SHADER, fragSource));
    context.bindAttribLocation(prog, 0, 'p');
    context.linkProgram(prog);
    if (!context.getProgramParameter(prog, context.LINK_STATUS)) {
      throw new Error('program: ' + context.getProgramInfoLog(prog));
    }
    const uniforms = {};
    for (const name of ['src', 'size', 'texel', 'srcTexel', 'sharp', 'uvRect', 'flip']) {
      uniforms[name] = context.getUniformLocation(prog, name);
    }
    return { prog, uniforms };
  };

  const texture = (context) => {
    const tex = context.createTexture();
    context.bindTexture(context.TEXTURE_2D, tex);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    return tex;
  };

  const isSoftware = (context) => {
    try {
      const info = context.getExtension('WEBGL_debug_renderer_info');
      const name = String(
        context.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : context.RENDERER) || '',
      );
      return /swiftshader|llvmpipe|softpipe|software/i.test(name);
    } catch {
      return false;
    }
  };

  const onContextLost = (event) => {
    event.preventDefault();
    releaseGl(false);
  };

  const initGl = () => {
    if (gl) return true;
    if (unsupported) return false;
    try {
      canvas = document.createElement('canvas');
      canvas.id = CANVAS_ID;
      canvas.setAttribute('aria-hidden', 'true');
      const context = canvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
      });
      if (!context || (!allowSoftware && isSoftware(context))) {
        unsupported = true;
        canvas = null;
        return false;
      }
      const buffer = context.createBuffer();
      context.bindBuffer(context.ARRAY_BUFFER, buffer);
      context.bufferData(
        context.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        context.STATIC_DRAW,
      );
      context.enableVertexAttribArray(0);
      context.vertexAttribPointer(0, 2, context.FLOAT, false, 0, 0);

      const videoTex = texture(context);
      const midTex = texture(context);
      const fbo = context.createFramebuffer();
      res = {
        upscale: program(context, EASU_FRAG),
        rcas: program(context, RCAS_FRAG),
        videoTex,
        midTex,
        fbo,
      };
      gl = context;
      size = { w: 0, h: 0 };
      layoutKey = '';
      canvas.addEventListener('webglcontextlost', onContextLost);
      return true;
    } catch {
      unsupported = true;
      gl = null;
      res = null;
      canvas = null;
      return false;
    }
  };

  function releaseGl(lose) {
    cancelFrame();
    if (canvas) {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.remove();
    }
    if (gl && lose) {
      try {
        const ext = gl.getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();
      } catch {
        /* контекст уже потерян */
      }
    }
    gl = null;
    res = null;
    canvas = null;
    video = null;
    layoutKey = '';
    lastRect = null;
  }

  const hide = () => {
    if (canvas && canvas.style.getPropertyValue('visibility') !== 'hidden') {
      canvas.style.setProperty('visibility', 'hidden', 'important');
    }
  };

  const onReset = () => hide();

  function cancelFrame() {
    if (!frame) return;
    try {
      if (frame.kind === 'video' && typeof frame.target.cancelVideoFrameCallback === 'function') {
        frame.target.cancelVideoFrameCallback(frame.id);
      } else if (frame.kind === 'raf') {
        window.cancelAnimationFrame(frame.id);
      }
    } catch {
      /* видео ушло со страницы */
    }
    frame = null;
  }

  const schedule = () => {
    cancelFrame();
    if (!enabled || !video || !gl) return;
    const target = video;
    const run = () => {
      frame = null;
      if (target !== video) return;
      draw();
      schedule();
    };
    if (typeof target.requestVideoFrameCallback === 'function') {
      frame = { kind: 'video', target, id: target.requestVideoFrameCallback(run) };
    } else {
      frame = { kind: 'raf', target, id: window.requestAnimationFrame(run) };
    }
  };

  // TikTok включает свой <tt-vod-sr-wrap> (canvas-апскейл) поверх <video>
  // и прячет <video> через opacity: 0. Ставим наш canvas после него, иначе
  // оверлей сайта полностью перекрывает наш WebGL-кадр.
  const findAnchor = (node) => {
    let anchor = node;
    let cur = node && node.nextElementSibling;
    while (cur) {
      if (cur !== canvas && String(cur.tagName || '').toUpperCase() === 'TT-VOD-SR-WRAP') {
        anchor = cur;
      }
      cur = cur.nextElementSibling;
    }
    return anchor;
  };

  // Ставит canvas соседом видео (и после <tt-vod-sr-wrap>, если он есть) и
  // подгоняет под видимую часть кадра через фактическую дельту
  // getBoundingClientRect — это не ломается на transform/contain-контейнерах,
  // где offsetParent указывает на чужой блок.
  const place = () => {
    const box = video.getBoundingClientRect();
    const style = getComputedStyle(video);
    const rect = fitRect(
      box.width,
      box.height,
      video.videoWidth,
      video.videoHeight,
      style.objectFit,
    );
    if (!rect || !video.parentElement) {
      layoutKey = '';
      lastRect = null;
      hide();
      return false;
    }
    const anchor = findAnchor(video);
    if (canvas.previousElementSibling !== anchor || canvas.parentNode !== video.parentNode) {
      canvas.style.setProperty('position', 'absolute', 'important');
      canvas.style.setProperty('display', 'block', 'important');
      canvas.style.setProperty('left', '0px', 'important');
      canvas.style.setProperty('top', '0px', 'important');
      curLeft = 0;
      curTop = 0;
      anchor.insertAdjacentElement('afterend', canvas);
      layoutKey = '';
    }
    const cBox = canvas.getBoundingClientRect();
    const dx = box.left + rect.x - cBox.left;
    const dy = box.top + rect.y - cBox.top;
    const left = Math.abs(dx) > 0.25 ? curLeft + dx : curLeft;
    const top = Math.abs(dy) > 0.25 ? curTop + dy : curTop;
    const dpr = window.devicePixelRatio || 1;
    let pw = Math.max(1, Math.round(rect.w * dpr));
    let ph = Math.max(1, Math.round(rect.h * dpr));
    const k = Math.min(1, MAX_SIDE / Math.max(pw, ph));
    pw = Math.max(1, Math.round(pw * k));
    ph = Math.max(1, Math.round(ph * k));
    const anchorStyle = anchor !== video ? getComputedStyle(anchor) : null;
    let zIndex = style.zIndex;
    if (anchorStyle && anchorStyle.zIndex && anchorStyle.zIndex !== 'auto') {
      const vz = Number(zIndex);
      const az = Number(anchorStyle.zIndex);
      if (!Number.isFinite(vz) || (Number.isFinite(az) && az >= vz)) {
        zIndex = anchorStyle.zIndex;
      }
    }
    // Фильтры «Картинки» (яркость, контраст, тепло) переносим на canvas;
    // SVG-резкость не нужна — её заменяет RCAS.
    const filter =
      (video.style.getPropertyValue('filter') || '').replace(/url\([^)]*\)/g, '').trim() || 'none';
    const key = [
      left.toFixed(1),
      top.toFixed(1),
      rect.w.toFixed(1),
      rect.h.toFixed(1),
      pw,
      ph,
      rect.u0.toFixed(4),
      rect.v0.toFixed(4),
      rect.u1.toFixed(4),
      rect.v1.toFixed(4),
      zIndex,
      style.borderRadius,
      filter,
    ].join('|');
    if (key === layoutKey) return false;
    layoutKey = key;
    lastRect = rect;
    curLeft = left;
    curTop = top;
    const s = canvas.style;
    s.setProperty('position', 'absolute', 'important');
    s.setProperty('left', left + 'px', 'important');
    s.setProperty('top', top + 'px', 'important');
    s.setProperty('width', rect.w + 'px', 'important');
    s.setProperty('height', rect.h + 'px', 'important');
    s.setProperty('margin', '0', 'important');
    s.setProperty('padding', '0', 'important');
    s.setProperty('border', '0', 'important');
    s.setProperty('max-width', 'none', 'important');
    s.setProperty('max-height', 'none', 'important');
    s.setProperty('pointer-events', 'none', 'important');
    s.setProperty('display', 'block', 'important');
    s.setProperty('opacity', '1', 'important');
    s.setProperty('z-index', zIndex === 'auto' ? 'auto' : zIndex, 'important');
    s.setProperty(
      'border-radius',
      rect.x < 1 && rect.y < 1 ? style.borderRadius : '0',
      'important',
    );
    s.setProperty('filter', filter, 'important');
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    uvRect = [rect.u0, rect.v0, rect.u1 - rect.u0, rect.v1 - rect.v0];
    if (size.w !== pw || size.h !== ph) {
      size = { w: pw, h: ph };
      gl.bindTexture(gl.TEXTURE_2D, res.midTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pw, ph, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, res.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, res.midTex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    return true;
  };

  const remember = (source) => {
    if (!source) return;
    if (blockedSources.size >= MAX_BLOCKED) {
      blockedSources.delete(blockedSources.values().next().value);
    }
    blockedSources.add(source);
  };

  function draw() {
    if (!enabled || !video || !gl || gl.isContextLost()) return;
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    const source = sourceOf(video);
    if (blockedSources.has(source)) {
      fallback();
      return;
    }
    place();
    if (!layoutKey) return;

    gl.bindTexture(gl.TEXTURE_2D, res.videoTex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    } catch (err) {
      if (err && err.name === 'SecurityError') {
        remember(source);
        fallback();
      } else {
        status = 'error';
        hide();
      }
      return;
    }

    const up = res.upscale;
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.fbo);
    gl.viewport(0, 0, size.w, size.h);
    gl.useProgram(up.prog);
    gl.uniform1i(up.uniforms.src, 0);
    gl.uniform2f(up.uniforms.size, video.videoWidth, video.videoHeight);
    gl.uniform4f(up.uniforms.uvRect, uvRect[0], uvRect[1], uvRect[2], uvRect[3]);
    gl.uniform1f(up.uniforms.flip, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const rc = res.rcas;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, size.w, size.h);
    gl.bindTexture(gl.TEXTURE_2D, res.midTex);
    gl.useProgram(rc.prog);
    gl.uniform1i(rc.uniforms.src, 0);
    gl.uniform2f(rc.uniforms.texel, 1 / size.w, 1 / size.h);
    gl.uniform2f(
      rc.uniforms.srcTexel,
      1 / Math.max(1, video.videoWidth * uvRect[2]),
      1 / Math.max(1, video.videoHeight * uvRect[3]),
    );
    gl.uniform1f(rc.uniforms.sharp, sharp);
    gl.uniform4f(rc.uniforms.uvRect, 0, 0, 1, 1);
    gl.uniform1f(rc.uniforms.flip, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (canvas.style.getPropertyValue('visibility') !== 'visible') {
      canvas.style.setProperty('visibility', 'visible', 'important');
    }
    status = 'active';
  }

  // Кадры ролика закрыты для чтения: убираем canvas и возвращаем видео как есть.
  function fallback() {
    const target = video;
    detach();
    status = 'blocked';
    if (target && typeof onFallback === 'function') {
      try {
        onFallback(target);
      } catch {
        /* картинку применим при следующем событии видео */
      }
    }
  }

  const attach = (next) => {
    detach();
    video = next;
    if (!video) return;
    video.addEventListener('emptied', onReset);
    video.addEventListener('loadstart', onReset);
    layoutKey = '';
    hide();
    schedule();
    draw();
  };

  function detach() {
    cancelFrame();
    if (video) {
      video.removeEventListener('emptied', onReset);
      video.removeEventListener('loadstart', onReset);
    }
    video = null;
    layoutKey = '';
    lastRect = null;
    if (canvas) canvas.remove();
  }

  const poll = () => {
    if (!enabled) return;
    if (!initGl()) {
      status = 'unsupported';
      return;
    }
    let next = null;
    try {
      next = pickVideo() || null;
    } catch {
      next = null;
    }
    if (next && blockedSources.has(sourceOf(next))) {
      if (video) detach();
      status = 'blocked';
      return;
    }
    if (next !== video) attach(next);
    if (!video) {
      status = 'idle';
      return;
    }
    // На паузе или после смены источника кадры могут не приходить: перерисуем сами.
    if (
      place() ||
      (canvas && canvas.style.getPropertyValue('visibility') !== 'visible' && video.readyState >= 2)
    ) {
      draw();
    }
  };

  return {
    set(config) {
      const cfg = config || {};
      const wasEnabled = enabled;
      enabled = cfg.enabled === true;
      allowSoftware = cfg.allowSoftware === true;
      sharp = rcasSharpness(cfg.sharpness);
      if (enabled) {
        layoutKey = '';
        if (!timer) timer = setInterval(poll, POLL_MS);
        poll();
      } else if (wasEnabled || timer || gl) {
        clearInterval(timer);
        timer = null;
        detach();
        releaseGl(true);
        status = 'off';
      }
    },
    /** Видео обрабатывается (или будет обработано) апскейлом, SVG-резкость не нужна. */
    handles(node) {
      return enabled && !unsupported && !blockedSources.has(sourceOf(node));
    },
    refresh() {
      if (enabled && video && place()) draw();
    },
    status() {
      return enabled ? status : 'off';
    },
    /** Числовая диагностика геометрии оверлея (без URL и данных пользователя). */
    metrics() {
      if (!enabled || !video || !canvas || !lastRect) return null;
      const vBox = video.getBoundingClientRect();
      const cBox = canvas.getBoundingClientRect();
      return {
        videoW: video.videoWidth,
        videoH: video.videoHeight,
        canvasW: canvas.width,
        canvasH: canvas.height,
        driftX: Math.round(cBox.left - (vBox.left + lastRect.x)),
        driftY: Math.round(cBox.top - (vBox.top + lastRect.y)),
        connected: canvas.isConnected,
        visible: canvas.style.getPropertyValue('visibility') === 'visible',
        afterSr:
          canvas.previousElementSibling !== video &&
          String(canvas.previousElementSibling?.tagName || '').toUpperCase() === 'TT-VOD-SR-WRAP',
        glErr: gl ? gl.getError() : -1,
        sharp: Math.round(sharp * 100) / 100,
      };
    },
    stop() {
      this.set({ enabled: false });
    },
  };
}

/** Исходник для встраивания в страничный скрипт плеера. */
function pageSource() {
  return `(${createUpscaler.toString()})`;
}

module.exports = { fitRect, rcasSharpness, createUpscaler, pageSource };
