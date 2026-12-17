/* Сцена Серийчика на Spine 4.2 (скелет lv1): canvas2d-рендер треугольников
 * атласа + HTML-оверлей надетых вещей по костям DIY_*. Зависит от
 * window.spine (vendor/spine-core.min.js). */
/* global Image, requestAnimationFrame, cancelAnimationFrame */
(function () {
  'use strict';

  const SLOT_BONE = {
    1: 'DIY_Head',
    2: 'DIY_Hand_R',
    3: 'DIY_Body',
    6: 'DIY_Face',
    7: 'DIY_Hand_L',
  };
  // Калибровка ширины вещи: ширина картинки в spine-единицах относительно
  // пиксельной ширины PNG в панели. Подбирается по скриншотам.
  const ITEM_K = 1.3;

  function num(v, d) {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  }

  function fmtNum(n) {
    const v = Math.round(num(n, 0) * 1000) / 1000;
    return String(v === 0 ? 0 : v);
  }

  function copyTransform(tr) {
    if (!tr || typeof tr !== 'object') return { position: ['0', '0'], rotation: '0', scale: '1' };
    const p = Array.isArray(tr.position) ? tr.position : ['0', '0'];
    return {
      position: [fmtNum(p[0]), fmtNum(p[1])],
      rotation: fmtNum(tr.rotation),
      scale: tr.scale === undefined ? '1' : fmtNum(tr.scale),
    };
  }

  function createStage(container, assets, opts) {
    const spine = window.spine;
    if (
      !spine ||
      !container ||
      !assets ||
      !assets.json ||
      !assets.atlasText ||
      !assets.pngDataUrl
    ) {
      return null;
    }
    container.classList.add('pet-stage-ready');

    const canvas = document.createElement('canvas');
    canvas.className = 'pet-stage-canvas';
    const itemsLayer = document.createElement('div');
    itemsLayer.className = 'pet-stage-items';
    container.replaceChildren(canvas, itemsLayer);
    const ctx = canvas.getContext('2d');

    const sk = assets.json.skeleton || {};
    const bw0 = Math.max(1, num(sk.width, 320));
    const bh0 = Math.max(1, num(sk.height, 340));
    // Skeleton export bounds clip feet/hair meshes below/above the rect: pad
    // generously downward so ступни stay inside the stage.
    const bounds = {
      x: num(sk.x, -160) - bw0 * 0.06,
      y: num(sk.y, -40) - bh0 * 0.22,
      w: bw0 * 1.12,
      h: bh0 * 1.28,
    };

    const atlas = new spine.TextureAtlas(assets.atlasText);
    const img = new Image();
    let ready = false;
    let destroyed = false;
    let raf = 0;
    let lastTs = 0;
    let skeleton = null;
    let state = null;
    const itemEls = new Map();
    let pendingItems = (opts && opts.items) || [];
    let lastFit = null;
    let drag = null;
    const interactive = !!(opts && opts.interactive);
    const onTransform = opts && typeof opts.onTransform === 'function' ? opts.onTransform : null;
    let meshVerts = new Float32Array(0);
    const regionVerts = new Float32Array(8);

    function fitFor(w, h) {
      const pad = Math.min(w, h) * 0.05;
      let s = Math.min((w - pad * 2) / bounds.w, (h - pad * 2) / bounds.h);
      if (!(s > 0)) s = 1;
      return {
        s: s,
        ox: (w - bounds.w * s) / 2,
        oy: (h - bounds.h * s) / 2,
      };
    }

    function toPx(fit, dpr, sx, sy) {
      return [
        ((sx - bounds.x) * fit.s + fit.ox) * dpr,
        ((bounds.y + bounds.h - sy) * fit.s + fit.oy) * dpr,
      ];
    }

    function drawTriangle(dst, src) {
      const iw = img.naturalWidth;
      const ih = img.naturalHeight;
      const p0 = [src[0][0] * iw, (1 - src[0][1]) * ih];
      const p1 = [src[1][0] * iw, (1 - src[1][1]) * ih];
      const p2 = [src[2][0] * iw, (1 - src[2][1]) * ih];
      const det = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
      if (!det) return;
      const a =
        ((dst[1][0] - dst[0][0]) * (p2[1] - p0[1]) - (dst[2][0] - dst[0][0]) * (p1[1] - p0[1])) /
        det;
      const c =
        ((p1[0] - p0[0]) * (dst[2][0] - dst[0][0]) - (p2[0] - p0[0]) * (dst[1][0] - dst[0][0])) /
        det;
      const b =
        ((dst[1][1] - dst[0][1]) * (p2[1] - p0[1]) - (dst[2][1] - dst[0][1]) * (p1[1] - p0[1])) /
        det;
      const d =
        ((p1[0] - p0[0]) * (dst[2][1] - dst[0][1]) - (p2[0] - p0[0]) * (dst[1][1] - dst[0][1])) /
        det;
      const e = dst[0][0] - a * p0[0] - c * p0[1];
      const f = dst[0][1] - b * p0[0] - d * p0[1];
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.beginPath();
      ctx.moveTo(dst[0][0], dst[0][1]);
      ctx.lineTo(dst[1][0], dst[1][1]);
      ctx.lineTo(dst[2][0], dst[2][1]);
      ctx.closePath();
      ctx.clip();
      ctx.setTransform(a, b, c, d, e, f);
      ctx.drawImage(img, 0, 0);
      ctx.restore();
    }

    function drawAttachment(slot, att, fit, dpr) {
      let alpha = 1;
      try {
        alpha = slot.getColor().a;
      } catch {
        alpha = 1;
      }
      if (!(alpha > 0)) return;
      ctx.globalAlpha = Math.min(1, alpha);
      const uvs = att.uvs;
      const iw = img.naturalWidth;
      const ih = img.naturalHeight;
      if (!iw || !ih) return;
      if (att.triangles && att.worldVerticesLength) {
        const len = att.worldVerticesLength;
        if (meshVerts.length < len) meshVerts = new Float32Array(len);
        att.computeWorldVertices(slot, 0, len, meshVerts, 0, 2);
        const tris = att.triangles;
        for (let t = 0; t + 2 < tris.length; t += 3) {
          const dst = [];
          const src = [];
          for (let k = 0; k < 3; k += 1) {
            const vi = tris[t + k];
            dst.push(toPx(fit, dpr, meshVerts[vi * 2], meshVerts[vi * 2 + 1]));
            // Атлас в top-origin конвенции: нужен пред-флип v как в
            // регион-ветке, иначе drawTriangle сэмплирует зеркальными строками.
            src.push([uvs[vi * 2], 1 - uvs[vi * 2 + 1]]);
          }
          drawTriangle(dst, src);
        }
      } else if (att.computeWorldVertices) {
        if (att.region && att.updateRegion && !att.__octoUv) {
          try {
            att.updateRegion();
          } catch {
            /* регион без текстуры — останется фолбэк */
          }
          att.__octoUv = 1;
        }
        att.computeWorldVertices(slot, regionVerts, 0, 2);
        const ruvs =
          uvs && uvs.length >= 8 && uvs.some((v) => v !== 0) ? uvs : [0, 1, 0, 0, 1, 0, 1, 1];
        const corners = [0, 1, 2, 3];
        const rd = corners.map(function (i) {
          return toPx(fit, dpr, regionVerts[i * 2], regionVerts[i * 2 + 1]);
        });
        // Углы региона идут [br,bl,ul,ur], а его uv посчитаны под GL-конвенцию:
        // без инверсии v текстура региона оказывается перевёрнутой.
        const rs = corners.map(function (i) {
          return [ruvs[i * 2], 1 - ruvs[i * 2 + 1]];
        });
        drawTriangle([rd[0], rd[1], rd[2]], [rs[0], rs[1], rs[2]]);
        drawTriangle([rd[0], rd[2], rd[3]], [rs[0], rs[2], rs[3]]);
      }
      ctx.globalAlpha = 1;
    }

    function layoutItems(fit) {
      if (!ready || !skeleton) return;
      itemEls.forEach(function (rec) {
        const boneName = SLOT_BONE[rec.slot];
        if (!boneName) {
          rec.el.style.display = 'none';
          return;
        }
        const bone = skeleton.findBone(boneName);
        if (!bone) {
          rec.el.style.display = 'none';
          return;
        }
        const tr = rec.transform || {};
        const pos = Array.isArray(tr.position) ? tr.position : ['0', '0'];
        const ox = num(pos[0], 0);
        const oy = num(pos[1], 0);
        const rot = num(tr.rotation, 0);
        const scale = num(tr.scale, 1);
        const th = (num(bone.worldRotation, 0) * Math.PI) / 180;
        const cos = Math.cos(th);
        const sin = Math.sin(th);
        const sx = bone.worldX + ox * cos - oy * sin;
        const sy = bone.worldY + ox * sin + oy * cos;
        const px = (sx - bounds.x) * fit.s + fit.ox;
        const py = (bounds.y + bounds.h - sy) * fit.s + fit.oy;
        const natW = rec.el.naturalWidth || 120;
        rec.el.style.display = '';
        rec.el.style.width = `${Math.max(8, natW * scale * fit.s * ITEM_K)}px`;
        rec.el.style.transform =
          `translate(${px}px, ${py}px) rotate(${-(num(bone.worldRotation, 0) + rot)}deg) ` +
          'translate(-50%, -50%)';
      });
    }

    function stopLoop() {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    }

    function frame(ts) {
      raf = 0;
      if (destroyed || document.hidden) return;
      raf = requestAnimationFrame(frame);
      if (!ready || !skeleton || !state) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const dw = Math.round(w * dpr);
      const dh = Math.round(h * dpr);
      if (canvas.width !== dw || canvas.height !== dh) {
        canvas.width = dw;
        canvas.height = dh;
      }
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0;
      lastTs = ts;
      state.update(dt);
      state.apply(skeleton);
      skeleton.updateWorldTransform(spine.Physics.update);
      const fit = fitFor(w, h);
      lastFit = fit;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, dw, dh);
      const order = skeleton.drawOrder;
      for (let i = 0; i < order.length; i += 1) {
        const slot = order[i];
        const att = slot.getAttachment();
        if (att) drawAttachment(slot, att, fit, dpr);
      }
      layoutItems(fit);
    }

    function startLoop() {
      if (destroyed || raf || document.hidden) return;
      raf = requestAnimationFrame(function (ts) {
        lastTs = ts;
        frame(ts);
      });
    }

    function onVisibilityChange() {
      if (document.hidden) {
        stopLoop();
      } else {
        lastTs = 0;
        startLoop();
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange);

    function emitTransform(rec) {
      if (onTransform) onTransform(rec.id, copyTransform(rec.transform));
    }

    function applyDrag(rec, clientX, clientY) {
      if (!drag || !lastFit || !skeleton) return;
      const boneName = SLOT_BONE[rec.slot];
      const bone = boneName ? skeleton.findBone(boneName) : null;
      if (!bone) return;
      const dx = (clientX - drag.x0) / lastFit.s;
      const dy = -(clientY - drag.y0) / lastFit.s;
      const th = (num(bone.worldRotation, 0) * Math.PI) / 180;
      const cos = Math.cos(th);
      const sin = Math.sin(th);
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      const ox = Math.max(-250, Math.min(250, drag.ox0 + lx));
      const oy = Math.max(-250, Math.min(250, drag.oy0 + ly));
      rec.transform.position = [fmtNum(ox), fmtNum(oy)];
      layoutItems(lastFit);
    }

    function attachDragHandlers(rec) {
      const el = rec.el;
      el.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (!skeleton || !lastFit) return;
        const boneName = SLOT_BONE[rec.slot];
        if (!boneName || !skeleton.findBone(boneName)) return;
        drag = {
          id: rec.id,
          x0: e.clientX,
          y0: e.clientY,
          ox0: num(rec.transform.position && rec.transform.position[0], 0),
          oy0: num(rec.transform.position && rec.transform.position[1], 0),
        };
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        el.classList.add('is-dragging');
        e.preventDefault();
      });
      el.addEventListener('pointermove', function (e) {
        if (drag && drag.id === rec.id) applyDrag(rec, e.clientX, e.clientY);
      });
      function endDrag() {
        if (!drag || drag.id !== rec.id) return;
        drag = null;
        el.classList.remove('is-dragging');
        layoutItems(lastFit);
        emitTransform(rec);
      }
      el.addEventListener('pointerup', endDrag);
      el.addEventListener('pointercancel', endDrag);
      el.addEventListener('lostpointercapture', endDrag);
      el.addEventListener(
        'wheel',
        function (e) {
          e.preventDefault();
          e.stopPropagation();
          if (!skeleton || !lastFit) return;
          if (e.shiftKey) {
            let rot = num(rec.transform.rotation, 0) + e.deltaY * 0.1;
            rot = Math.max(-360, Math.min(360, rot));
            rec.transform.rotation = fmtNum(rot);
          } else {
            const factor = Math.max(0.8, Math.min(1.25, Math.exp(-e.deltaY * 0.001)));
            let sc = num(rec.transform.scale, 1) * factor;
            sc = Math.max(0.1, Math.min(3, sc));
            rec.transform.scale = fmtNum(sc);
          }
          layoutItems(lastFit);
          emitTransform(rec);
        },
        { passive: false },
      );
    }

    function setItems(list) {
      itemEls.forEach(function (rec) {
        rec.el.remove();
      });
      itemEls.clear();
      const items = Array.isArray(list) ? list : [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (!item || typeof item !== 'object' || !item.src) continue;
        const el = document.createElement('img');
        el.className = 'pet-stage-item';
        el.alt = '';
        el.draggable = false;
        el.addEventListener('error', function () {
          el.style.display = 'none';
        });
        el.src = item.src;
        itemsLayer.appendChild(el);
        const rec = {
          id: item.id != null ? item.id : `i${i}`,
          el: el,
          slot: Number(item.slot) || 0,
          transform: copyTransform(item.transform),
        };
        itemEls.set(rec.id, rec);
        if (interactive) {
          el.classList.add('is-draggable');
          attachDragHandlers(rec);
        }
      }
    }

    function playOnce(name) {
      if (!ready || !state || !skeleton) return;
      const data = state.data && state.data.skeletonData;
      if (!data || !data.findAnimation(name)) return;
      state.setAnimation(0, name, false);
      state.addAnimation(0, 'idle', true, 0);
    }

    canvas.addEventListener('click', function () {
      playOnce('click');
    });
    canvas.addEventListener('dblclick', function () {
      playOnce('double_click');
    });

    img.addEventListener('load', function () {
      try {
        atlas.pages.forEach(function (page) {
          const tex = new spine.Texture(img);
          page.texture = tex;
          (page.regions || []).forEach(function (region) {
            region.texture = tex;
          });
        });
        const loader = new spine.AtlasAttachmentLoader(atlas);
        const data = new spine.SkeletonJson(loader).readSkeletonData(assets.json);
        skeleton = new spine.Skeleton(data);
        if (data.defaultSkin) skeleton.setSkin(data.defaultSkin);
        skeleton.setSlotsToSetupPose();
        skeleton.setToSetupPose();
        skeleton.updateWorldTransform(spine.Physics.update);
        const stateData = new spine.AnimationStateData(data);
        state = new spine.AnimationState(stateData);
        if (data.findAnimation('idle')) state.setAnimation(0, 'idle', true);
        ready = true;
        setItems(pendingItems);
        pendingItems = [];
      } catch {
        ready = false;
      }
    });
    img.addEventListener('error', function () {
      ready = false;
    });
    img.src = assets.pngDataUrl;
    startLoop();

    return {
      setItems: setItems,
      destroy: function () {
        destroyed = true;
        document.removeEventListener('visibilitychange', onVisibilityChange);
        stopLoop();
        container.replaceChildren();
        container.classList.remove('pet-stage-ready');
      },
    };
  }

  window.OctoPetSpine = { createStage: createStage, SLOT_BONE: SLOT_BONE, ITEM_K: ITEM_K };
})();
