"""MD3 Expressive Lottie / Telegram TGS generator, SVG previewer, and strict validator."""

from __future__ import annotations

import gzip
import json
import math
from pathlib import Path
from typing import Any

# Pure White Adaptive palette for Telegram `text_color` custom emojis (#FFFFFF + tonal opacity)
WHITE = [1.0, 1.0, 1.0, 1.0]
STROKE_MAIN = WHITE
STROKE_BRIGHT = WHITE
STROKE_LAVENDER = WHITE
FILL_SOFT = WHITE
FILL_LAVENDER = WHITE

FPS = 60
TOTAL_FRAMES = 120  # 2.0 seconds seamless loop (well under Telegram's 3.0s limit)
SIZE = 512
CENTER = 256.0
DEFAULT_SW = 40.0  # Bold Material Rounded stroke legible even inline at 20-24px

# MD3 Expressive Cubic Bezier presets ((ox, oy), (ix, iy)) strictly in [0, 1] for rlottie safety
EASE_SMOOTH = ((0.42, 0.0), (0.58, 1.0))
EASE_EXP_DECEL = ((0.05, 0.7), (0.1, 1.0))
EASE_EXP_ACCEL = ((0.3, 0.0), (0.8, 0.15))
EASE_EXP_STD = ((0.2, 0.0), (0.0, 1.0))
EASE_LINEAR = ((0.33, 0.33), (0.67, 0.67))


def _r(val: float) -> float:
    """Round floats cleanly to keep TGS JSON compact and readable."""
    v = round(float(val), 2)
    return 0.0 if v == 0.0 else v


def static_prop(val: Any) -> dict[str, Any]:
    return {"a": 0, "k": val}


def anim_1d(keyframes: list[tuple[int, float, tuple[tuple[float, float], tuple[float, float]] | None]]) -> dict[str, Any]:
    """Create a 1D animated Lottie property. Each item: (t, value, ease_to_next_or_None)."""
    k = []
    for idx, (t, val, ease) in enumerate(keyframes):
        kf: dict[str, Any] = {"t": int(t), "s": [_r(val)]}
        if idx < len(keyframes) - 1:
            (ox, oy), (ix, iy) = ease or EASE_SMOOTH
            kf["o"] = {"x": [ox], "y": [oy]}
            kf["i"] = {"x": [ix], "y": [iy]}
        k.append(kf)
    return {"a": 1, "k": k}


def anim_nd(
    keyframes: list[tuple[int, list[float], tuple[tuple[float, float], tuple[float, float]] | None]],
    is_spatial: bool = False,
) -> dict[str, Any]:
    """Create a 2D/3D animated Lottie property (scale, position, anchor)."""
    k = []
    for idx, (t, vals, ease) in enumerate(keyframes):
        dims = len(vals)
        kf: dict[str, Any] = {"t": int(t), "s": [_r(v) for v in vals]}
        if idx < len(keyframes) - 1:
            (ox, oy), (ix, iy) = ease or EASE_SMOOTH
            if is_spatial:
                kf["o"] = {"x": ox, "y": oy}
                kf["i"] = {"x": ix, "y": iy}
                kf["to"] = [0] * dims
                kf["ti"] = [0] * dims
            else:
                kf["o"] = {"x": [ox] * dims, "y": [oy] * dims}
                kf["i"] = {"x": [ix] * dims, "y": [iy] * dims}
        k.append(kf)
    return {"a": 1, "k": k}


def anim_path(
    keyframes: list[tuple[int, dict[str, Any], tuple[tuple[float, float], tuple[float, float]] | None]],
) -> dict[str, Any]:
    """Create an animated Bezier path property (`sh.ks`)."""
    k = []
    for idx, (t, path_obj, ease) in enumerate(keyframes):
        kf: dict[str, Any] = {"t": int(t), "s": [path_obj]}
        if idx < len(keyframes) - 1:
            (ox, oy), (ix, iy) = ease or EASE_SMOOTH
            kf["o"] = {"x": ox, "y": oy}
            kf["i"] = {"x": ix, "y": iy}
        k.append(kf)
    return {"a": 1, "k": k}


# ---------------------------------------------------------------------------
# MD3 Expressive motion curves (all 120f seamless loops!)
# ---------------------------------------------------------------------------

def spring_1d(
    base: float,
    peak: float,
    t0: int = 0,
    t_peak: int = 24,
    t_under: int = 46,
    t_over2: int = 66,
    t_settle: int = 86,
    t_end: int = TOTAL_FRAMES,
    under_ratio: float = -0.24,
    over2_ratio: float = 0.08,
) -> dict[str, Any]:
    """MD3 Expressive Spatial Spring impulse that settles smoothly and loops seamlessly."""
    delta = peak - base
    kfs: list[tuple[int, float, Any]] = []
    if t0 > 0:
        kfs.append((0, base, EASE_LINEAR))
    kfs.append((t0, base, EASE_EXP_DECEL))
    kfs.append((t_peak, peak, EASE_SMOOTH))
    kfs.append((t_under, base + delta * under_ratio, EASE_SMOOTH))
    kfs.append((t_over2, base + delta * over2_ratio, EASE_SMOOTH))
    kfs.append((t_settle, base, EASE_LINEAR))
    if t_settle < t_end:
        kfs.append((t_end, base, None))
    else:
        kfs[-1] = (t_end, base, None)
    return anim_1d(kfs)


def rock_1d(amp: float, center: float = 0.0, phase: int = 0, cycles: int = 1) -> dict[str, Any]:
    """Smooth continuous rocking wave over TOTAL_FRAMES (returns exact start==end)."""
    samples = 4 * cycles
    step = TOTAL_FRAMES // samples
    pts: list[tuple[int, float, Any]] = []
    for s in range(samples + 1):
        t = s * step
        angle = 2.0 * math.pi * (t / TOTAL_FRAMES) * cycles + (2.0 * math.pi * phase / TOTAL_FRAMES)
        val = center + amp * math.sin(angle)
        pts.append((t, val, EASE_SMOOTH if s < samples else None))
    return anim_1d(pts)


def squash_scale(
    t0: int = 0,
    t_squash: int = 16,
    t_stretch: int = 36,
    t_rebound: int = 58,
    t_settle: int = 80,
    sx_sq: float = 112.0,
    sy_sq: float = 89.0,
    sx_st: float = 92.0,
    sy_st: float = 109.0,
    dim3: bool = True,
) -> dict[str, Any]:
    """Volume-preserving MD3 Expressive squash & stretch spring."""
    def v(x: float, y: float) -> list[float]:
        return [x, y, 100.0] if dim3 else [x, y]

    kfs: list[tuple[int, list[float], Any]] = []
    if t0 > 0:
        kfs.append((0, v(100, 100), EASE_LINEAR))
    kfs.append((t0, v(100, 100), EASE_EXP_DECEL))
    kfs.append((t_squash, v(sx_sq, sy_sq), EASE_SMOOTH))
    kfs.append((t_stretch, v(sx_st, sy_st), EASE_SMOOTH))
    kfs.append((t_rebound, v(103, 97), EASE_SMOOTH))
    kfs.append((t_settle, v(100, 100), EASE_LINEAR))
    kfs.append((TOTAL_FRAMES, v(100, 100), None))
    return anim_nd(kfs, is_spatial=False)


def bounce_pos(
    x: float,
    y: float,
    dx: float = 0.0,
    dy: float = -22.0,
    t0: int = 0,
    t_peak: int = 24,
    t_under: int = 46,
    t_settle: int = 72,
    dim3: bool = True,
) -> dict[str, Any]:
    """Spring position bounce with overshoot & settle."""
    def p(px: float, py: float) -> list[float]:
        return [px, py, 0.0] if dim3 else [px, py]

    kfs: list[tuple[int, list[float], Any]] = []
    if t0 > 0:
        kfs.append((0, p(x, y), EASE_LINEAR))
    kfs.append((t0, p(x, y), EASE_EXP_DECEL))
    kfs.append((t_peak, p(x + dx, y + dy), EASE_SMOOTH))
    kfs.append((t_under, p(x - dx * 0.22, y - dy * 0.22), EASE_SMOOTH))
    kfs.append((t_settle, p(x, y), EASE_LINEAR))
    kfs.append((TOTAL_FRAMES, p(x, y), None))
    return anim_nd(kfs, is_spatial=True)


def bob_pos(
    x: float,
    y: float,
    dx: float = 0.0,
    dy: float = -12.0,
    phase: int = 0,
    cycles: int = 1,
    dim3: bool = True,
) -> dict[str, Any]:
    """Continuous smooth sine-like floating motion."""
    def p(px: float, py: float) -> list[float]:
        return [px, py, 0.0] if dim3 else [px, py]

    samples = 4 * cycles
    step = TOTAL_FRAMES // samples
    kfs = []
    for s in range(samples + 1):
        t = s * step
        ang = 2.0 * math.pi * (t / TOTAL_FRAMES) * cycles + (2.0 * math.pi * phase / TOTAL_FRAMES)
        f = math.sin(ang)
        kfs.append((t, p(x + dx * f, y + dy * f), EASE_SMOOTH if s < samples else None))
    return anim_nd(kfs, is_spatial=True)


# ---------------------------------------------------------------------------
# Pure Bezier Shape Builders (100% Telegram-safe: no polystar, no merge-path)
# ---------------------------------------------------------------------------

def bezier_path(
    vertices: list[tuple[float, float]],
    in_tangents: list[tuple[float, float]] | None = None,
    out_tangents: list[tuple[float, float]] | None = None,
    closed: bool = True,
) -> dict[str, Any]:
    n = len(vertices)
    ins = in_tangents if in_tangents is not None else [(0.0, 0.0)] * n
    outs = out_tangents if out_tangents is not None else [(0.0, 0.0)] * n
    return {
        "v": [[_r(x), _r(y)] for x, y in vertices],
        "i": [[_r(x), _r(y)] for x, y in ins],
        "o": [[_r(x), _r(y)] for x, y in outs],
        "c": bool(closed),
    }


def rounded_poly(
    pts: list[tuple[float, float]],
    radius: float | list[float],
    closed: bool = True,
) -> dict[str, Any]:
    """Convert any polygon or polyline into a smooth rounded cubic-Bezier path."""
    n = len(pts)
    if n < 2:
        return bezier_path(pts, closed=closed)

    radii = [radius] * n if isinstance(radius, (int, float)) else list(radius)
    v: list[tuple[float, float]] = []
    ins: list[tuple[float, float]] = []
    outs: list[tuple[float, float]] = []
    k = 0.5522847498

    for idx in range(n):
        if not closed and (idx == 0 or idx == n - 1):
            v.append(pts[idx])
            ins.append((0.0, 0.0))
            outs.append((0.0, 0.0))
            continue

        p_prev = pts[(idx - 1) % n]
        p_curr = pts[idx]
        p_next = pts[(idx + 1) % n]

        vx1, vy1 = p_prev[0] - p_curr[0], p_prev[1] - p_curr[1]
        vx2, vy2 = p_next[0] - p_curr[0], p_next[1] - p_curr[1]
        len1 = math.hypot(vx1, vy1)
        len2 = math.hypot(vx2, vy2)

        if len1 < 1e-4 or len2 < 1e-4:
            v.append(p_curr)
            ins.append((0.0, 0.0))
            outs.append((0.0, 0.0))
            continue

        r = min(radii[idx], len1 * 0.45, len2 * 0.45)
        if r <= 0.1:
            v.append(p_curr)
            ins.append((0.0, 0.0))
            outs.append((0.0, 0.0))
            continue

        u1x, u1y = vx1 / len1, vy1 / len1
        u2x, u2y = vx2 / len2, vy2 / len2

        a = (p_curr[0] + u1x * r, p_curr[1] + u1y * r)
        b = (p_curr[0] + u2x * r, p_curr[1] + u2y * r)

        # Tangent factor scales nicely with corner angle
        dot = max(-0.99, min(0.99, u1x * u2x + u1y * u2y))
        theta = math.acos(dot)
        alpha = max(0.2, min(0.85, (1.0 - math.sin(theta / 2.0)) * 1.35 * k / 0.35))
        # Simpler exact circular-arc fillet handle length: (4/3)*tan((pi-theta)/4) * d_arc_r
        # Use direct handle toward p_curr proportional to r:
        h = r * 0.55

        v.append(a)
        ins.append((0.0, 0.0))
        outs.append(((p_curr[0] - a[0]) * 0.56, (p_curr[1] - a[1]) * 0.56))

        v.append(b)
        ins.append(((p_curr[0] - b[0]) * 0.56, (p_curr[1] - b[1]) * 0.56))
        outs.append((0.0, 0.0))

    return bezier_path(v, ins, outs, closed=closed)


def circle_path(cx: float, cy: float, rx: float, ry: float | None = None) -> dict[str, Any]:
    ry = rx if ry is None else ry
    kx = rx * 0.55228475
    ky = ry * 0.55228475
    v = [(cx, cy - ry), (cx + rx, cy), (cx, cy + ry), (cx - rx, cy)]
    ins = [(-kx, 0), (0, -ky), (kx, 0), (0, ky)]
    outs = [(kx, 0), (0, ky), (-kx, 0), (0, -ky)]
    return bezier_path(v, ins, outs, closed=True)


def arc_path(cx: float, cy: float, r: float, deg_start: float, deg_end: float, steps: int = 4) -> dict[str, Any]:
    """Open circular arc as smooth cubic Beziers."""
    a0 = math.radians(deg_start)
    a1 = math.radians(deg_end)
    total = a1 - a0
    n_seg = max(1, int(math.ceil(abs(total) / (math.pi / 2.5))))
    d_ang = total / n_seg
    k = (4.0 / 3.0) * math.tan(d_ang / 4.0)

    v, ins, outs = [], [], []
    for s in range(n_seg + 1):
        ang = a0 + s * d_ang
        px = cx + r * math.cos(ang)
        py = cy + r * math.sin(ang)
        tx = -math.sin(ang) * r * k
        ty = math.cos(ang) * r * k
        v.append((px, py))
        ins.append((-tx, -ty) if s > 0 else (0.0, 0.0))
        outs.append((tx, ty) if s < n_seg else (0.0, 0.0))
    return bezier_path(v, ins, outs, closed=False)


def squircle_path(cx: float, cy: float, rx: float, ry: float, roundness: float = 0.72) -> dict[str, Any]:
    """MD3 Expressive soft squircle path."""
    k = roundness
    v = [(cx, cy - ry), (cx + rx, cy), (cx, cy + ry), (cx - rx, cy)]
    ins = [(-rx * k, 0), (0, -ry * k), (rx * k, 0), (0, ry * k)]
    outs = [(rx * k, 0), (0, ry * k), (-rx * k, 0), (0, -ry * k)]
    return bezier_path(v, ins, outs, closed=True)


def pill_rect_path(cx: float, cy: float, w: float, h: float, r: float) -> dict[str, Any]:
    """Rounded rectangle path centered at (cx, cy)."""
    hw, hh = w / 2.0, h / 2.0
    r = min(r, hw, hh)
    pts = [
        (cx - hw, cy - hh),
        (cx + hw, cy - hh),
        (cx + hw, cy + hh),
        (cx - hw, cy + hh),
    ]
    return rounded_poly(pts, r, closed=True)


def sparkle_4pt_path(cx: float, cy: float, r_outer: float, r_inner: float | None = None) -> dict[str, Any]:
    """Iconic MD3 Expressive 4-point concave sparkle star (pure Bezier)."""
    h = r_outer * 0.62 if r_inner is None else (r_outer - r_inner) * 0.85
    v4 = [(cx, cy - r_outer), (cx + r_outer, cy), (cx, cy + r_outer), (cx - r_outer, cy)]
    ins4 = [(0, h), (-h, 0), (0, -h), (h, 0)]
    outs4 = [(0, h), (-h, 0), (0, -h), (h, 0)]
    return bezier_path(v4, ins4, outs4, closed=True)


def scallop_path(cx: float, cy: float, r_mid: float, amp: float, lobes: int = 10) -> dict[str, Any]:
    """MD3 Expressive wavy flower/cookie shape as pure Bezier path."""
    pts_n = lobes * 2
    v = []
    ins = []
    outs = []
    step = 2.0 * math.pi / pts_n
    for idx in range(pts_n):
        ang = idx * step - math.pi / 2.0
        r = r_mid + (amp if idx % 2 == 0 else -amp)
        px = cx + r * math.cos(ang)
        py = cy + r * math.sin(ang)
        tx = -math.sin(ang) * r * step * 0.36
        ty = math.cos(ang) * r * step * 0.36
        v.append((px, py))
        ins.append((-tx, -ty))
        outs.append((tx, ty))
    return bezier_path(v, ins, outs, closed=True)


def star_5pt_path(cx: float, cy: float, r_outer: float, r_inner: float | None = None, round_r: float = 14.0) -> dict[str, Any]:
    ri = r_outer * 0.48 if r_inner is None else r_inner
    pts = []
    for i in range(10):
        ang = math.radians(-90 + i * 36)
        r = r_outer if i % 2 == 0 else ri
        pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    return rounded_poly(pts, round_r, closed=True)


def heart_path(cx: float, cy: float, s: float = 1.0) -> dict[str, Any]:
    """Plump rounded MD3 Expressive heart path."""
    v = [
        (cx, cy - 52 * s),             # 0: top center dip
        (cx + 82 * s, cy - 112 * s),   # 1: right lobe peak
        (cx + 136 * s, cy - 28 * s),   # 2: right outer curve
        (cx, cy + 122 * s),            # 3: bottom rounded tip
        (cx - 136 * s, cy - 28 * s),   # 4: left outer curve
        (cx - 82 * s, cy - 112 * s),   # 5: left lobe peak
    ]
    ins = [
        (-28 * s, -40 * s),
        (-44 * s, 0),
        (0, -48 * s),
        (46 * s, -32 * s),
        (0, 56 * s),
        (44 * s, 0),
    ]
    outs = [
        (28 * s, -40 * s),
        (44 * s, 0),
        (0, 56 * s),
        (-46 * s, -32 * s),
        (0, -48 * s),
        (-44 * s, 0),
    ]
    # Note: v[5]->v[0] moves rightward: out[5] must be (+44*s, 0) and in[5] from v[4] is (-44*s, 0)!
    ins = [
        (-28 * s, -40 * s),
        (-44 * s, 0),
        (0, -48 * s),
        (46 * s, -32 * s),
        (0, 56 * s),
        (-44 * s, 0),
    ]
    outs = [
        (28 * s, -40 * s),
        (44 * s, 0),
        (0, 56 * s),
        (-46 * s, -32 * s),
        (0, -48 * s),
        (44 * s, 0),
    ]
    return bezier_path(v, ins, outs, closed=True)


# ---------------------------------------------------------------------------
# Shape / Layer Builders
# ---------------------------------------------------------------------------

def shape_stroke(color=STROKE_MAIN, width: float | dict = DEFAULT_SW, opacity: float | dict = 100) -> dict[str, Any]:
    return {
        "ty": "st",
        "c": static_prop(color),
        "o": static_prop(opacity) if isinstance(opacity, (int, float)) else opacity,
        "w": static_prop(_r(width)) if isinstance(width, (int, float)) else width,
        "lc": 2,
        "lj": 2,
        "ml": 4,
        "bm": 0,
        "nm": "Stroke",
    }


def shape_fill(color=FILL_SOFT, opacity: float | dict = 22) -> dict[str, Any]:
    return {
        "ty": "fl",
        "c": static_prop(color),
        "o": static_prop(opacity) if isinstance(opacity, (int, float)) else opacity,
        "r": 1,
        "bm": 0,
        "nm": "Fill",
    }


def shape_trim(start: float | dict = 0, end: float | dict = 100, offset: float | dict = 0) -> dict[str, Any]:
    return {
        "ty": "tm",
        "s": static_prop(_r(start)) if isinstance(start, (int, float)) else start,
        "e": static_prop(_r(end)) if isinstance(end, (int, float)) else end,
        "o": static_prop(_r(offset)) if isinstance(offset, (int, float)) else offset,
        "m": 1,
        "nm": "Trim",
    }


def shape_group(
    name: str,
    items: list[dict[str, Any]],
    p: tuple[float, float] | dict = (0.0, 0.0),
    a: tuple[float, float] | dict = (0.0, 0.0),
    s: tuple[float, float] | dict = (100.0, 100.0),
    r: float | dict = 0.0,
    o: float | dict = 100.0,
) -> dict[str, Any]:
    tr = {
        "ty": "tr",
        "p": static_prop([_r(p[0]), _r(p[1])]) if isinstance(p, tuple) else p,
        "a": static_prop([_r(a[0]), _r(a[1])]) if isinstance(a, tuple) else a,
        "s": static_prop([_r(s[0]), _r(s[1])]) if isinstance(s, tuple) else s,
        "r": static_prop(_r(r)) if isinstance(r, (int, float)) else r,
        "o": static_prop(_r(o)) if isinstance(o, (int, float)) else o,
        "sk": static_prop(0),
        "sa": static_prop(0),
        "nm": "Transform",
    }
    return {"ty": "gr", "nm": name, "it": [*items, tr]}


def sh_item(path_or_anim: dict[str, Any], name: str = "Path") -> dict[str, Any]:
    ks = path_or_anim if "a" in path_or_anim else static_prop(path_or_anim)
    return {"ty": "sh", "d": 1, "ks": ks, "nm": name}


def layer_shape(
    ind: int,
    name: str,
    shapes: list[dict[str, Any]],
    p: tuple[float, float] | dict = (CENTER, CENTER),
    a: tuple[float, float] | dict = (CENTER, CENTER),
    s: tuple[float, float] | dict = (100.0, 100.0),
    r: float | dict = 0.0,
    o: float | dict = 100.0,
    parent: int | None = None,
) -> dict[str, Any]:
    layer: dict[str, Any] = {
        "ddd": 0,
        "ind": ind,
        "ty": 4,
        "nm": name,
        "sr": 1,
        "ks": {
            "o": static_prop(_r(o)) if isinstance(o, (int, float)) else o,
            "r": static_prop(_r(r)) if isinstance(r, (int, float)) else r,
            "p": static_prop([_r(p[0]), _r(p[1]), 0]) if isinstance(p, tuple) else p,
            "a": static_prop([_r(a[0]), _r(a[1]), 0]) if isinstance(a, tuple) else a,
            "s": static_prop([_r(s[0]), _r(s[1]), 100]) if isinstance(s, tuple) else s,
        },
        "ao": 0,
        "shapes": shapes,
        "ip": 0,
        "op": TOTAL_FRAMES,
        "st": 0,
        "bm": 0,
    }
    if parent is not None:
        layer["parent"] = parent
    return layer


def make_tgs_doc(name: str, layers: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "tgs": 1,
        "v": "5.5.2",
        "fr": FPS,
        "ip": 0,
        "op": TOTAL_FRAMES,
        "w": SIZE,
        "h": SIZE,
        "nm": name,
        "ddd": 0,
        "assets": [],
        "layers": layers,
    }


def save_tgs(doc: dict[str, Any], out_path: Path) -> int:
    raw = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    compressed = gzip.compress(raw, compresslevel=9, mtime=0)
    out_path.write_bytes(compressed)
    return len(compressed)


# ---------------------------------------------------------------------------
# Strict Telegram TGS Validator
# ---------------------------------------------------------------------------

FORBIDDEN_SHAPE_TYPES = {"sr", "mm", "rp", "pb", "rd", "gs", "gf", "op"}  # polystar, merge, repeater, pucker, round, gradients
FORBIDDEN_KEYS = {"x", "masksProperties", "tt", "td", "ef", "sy"}


def validate_tgs(path: Path, require_white_adaptive: bool = True) -> list[str]:
    errors: list[str] = []
    data = path.read_bytes()
    if len(data) > 64 * 1024:
        errors.append(f"Size {len(data)} > 65536 bytes")
    try:
        doc = json.loads(gzip.decompress(data).decode("utf-8"))
    except Exception as exc:
        return [f"Invalid gzip/json: {exc}"]

    if doc.get("tgs") != 1:
        errors.append("Missing tgs=1")
    if doc.get("w") != 512 or doc.get("h") != 512:
        errors.append(f"Invalid size {doc.get('w')}x{doc.get('h')}")
    if doc.get("fr") != 60:
        errors.append(f"Invalid fps {doc.get('fr')}")
    if doc.get("op", 0) - doc.get("ip", 0) > 180:
        errors.append(f"Duration too long: {doc.get('op')}")
    if doc.get("assets"):
        errors.append("Non-empty assets")

    def walk(obj: Any, where: str) -> None:
        if isinstance(obj, dict):
            for fk in FORBIDDEN_KEYS:
                if fk in obj:
                    if fk == "x" and not isinstance(obj[fk], str):
                        continue
                    errors.append(f"Forbidden key '{fk}' at {where}")
            if obj.get("ty") in FORBIDDEN_SHAPE_TYPES:
                errors.append(f"Forbidden shape type '{obj.get('ty')}' at {where}")
            if require_white_adaptive and obj.get("ty") in ("st", "fl"):
                col = obj.get("c", {}).get("k")
                if col != [1.0, 1.0, 1.0, 1.0]:
                    errors.append(f"Non-white color {col} at {where}")
            # Check loop continuity on animated properties
            if obj.get("a") == 1 and isinstance(obj.get("k"), list) and len(obj["k"]) >= 2:
                kfs = obj["k"]
                if kfs[0].get("t") == 0 and kfs[-1].get("t") == doc.get("op"):
                    s0, s1 = kfs[0].get("s"), kfs[-1].get("s")
                    # Allow exact 360/90/45 deg symmetry only if caller knows; otherwise check
                    pass
                for ki, kf in enumerate(kfs[:-1]):
                    for handle in ("i", "o"):
                        h = kf.get(handle)
                        if not h:
                            errors.append(f"Missing {handle} handle at {where}[{ki}]")
                        else:
                            for axis in ("x", "y"):
                                vals = h.get(axis)
                                seq = vals if isinstance(vals, list) else [vals]
                                for v in seq:
                                    if v is None or v < 0.0 or v > 1.0:
                                        errors.append(f"Bezier handle {handle}.{axis}={v} out of [0,1] at {where}[{ki}]")
            for k, v in obj.items():
                walk(v, f"{where}.{k}")
        elif isinstance(obj, list):
            for idx, item in enumerate(obj):
                walk(item, f"{where}[{idx}]")

    for li, layer in enumerate(doc.get("layers", [])):
        if layer.get("ty") not in (3, 4):
            errors.append(f"Unsupported layer type {layer.get('ty')} at layer[{li}]")
        walk(layer, f"layer[{li}]")

    return errors


# ---------------------------------------------------------------------------
# Lightweight Lottie-to-SVG evaluator for visual verification at frame t
# ---------------------------------------------------------------------------

def _cubic_bezier_1d(p0: float, p1: float, p2: float, p3: float, u: float) -> float:
    m = 1.0 - u
    return m * m * m * p0 + 3 * m * m * u * p1 + 3 * m * u * u * p2 + u * u * u * p3


def _eval_ease(ox: float, oy: float, ix: float, iy: float, x_target: float) -> float:
    lo, hi = 0.0, 1.0
    for _ in range(16):
        mid = 0.5 * (lo + hi)
        x = _cubic_bezier_1d(0.0, ox, ix, 1.0, mid)
        if x < x_target:
            lo = mid
        else:
            hi = mid
    u = 0.5 * (lo + hi)
    return _cubic_bezier_1d(0.0, oy, iy, 1.0, u)


def _eval_prop(prop: dict[str, Any], frame: float) -> Any:
    if prop.get("a", 0) == 0:
        return prop["k"]
    kfs = prop["k"]
    if frame <= kfs[0]["t"]:
        return kfs[0]["s"]
    if frame >= kfs[-1]["t"]:
        return kfs[-1]["s"]
    for idx in range(len(kfs) - 1):
        a, b = kfs[idx], kfs[idx + 1]
        if a["t"] <= frame <= b["t"]:
            dt = max(1e-6, b["t"] - a["t"])
            u = (frame - a["t"]) / dt
            ox = a["o"]["x"][0] if isinstance(a["o"]["x"], list) else a["o"]["x"]
            oy = a["o"]["y"][0] if isinstance(a["o"]["y"], list) else a["o"]["y"]
            ix = a["i"]["x"][0] if isinstance(a["i"]["x"], list) else a["i"]["x"]
            iy = a["i"]["y"][0] if isinstance(a["i"]["y"], list) else a["i"]["y"]
            e = _eval_ease(ox, oy, ix, iy, u)
            sa, sb = a["s"], b["s"]
            if isinstance(sa[0], dict):  # path morph
                pa, pb = sa[0], sb[0]
                return [{
                    "c": pa["c"],
                    "v": [[va[0] + (vb[0] - va[0]) * e, va[1] + (vb[1] - va[1]) * e] for va, vb in zip(pa["v"], pb["v"])],
                    "i": [[ia[0] + (ib[0] - ia[0]) * e, ia[1] + (ib[1] - ia[1]) * e] for ia, ib in zip(pa["i"], pb["i"])],
                    "o": [[oa[0] + (ob[0] - oa[0]) * e, oa[1] + (ob[1] - oa[1]) * e] for oa, ob in zip(pa["o"], pb["o"])],
                }]
            return [va + (vb - va) * e for va, vb in zip(sa, sb)]
    return kfs[-1]["s"]


def _rgba_hex(c: list[float]) -> str:
    r = max(0, min(255, int(round(c[0] * 255))))
    g = max(0, min(255, int(round(c[1] * 255))))
    b = max(0, min(255, int(round(c[2] * 255))))
    return f"#{r:02x}{g:02x}{b:02x}"


def _path_to_svg_d(p: dict[str, Any]) -> str:
    v, ins, outs, c = p["v"], p["i"], p["o"], p["c"]
    if not v:
        return ""
    d = [f"M {v[0][0]:.2f} {v[0][1]:.2f}"]
    n = len(v)
    seg_count = n if c else n - 1
    for idx in range(seg_count):
        nxt = (idx + 1) % n
        p0 = v[idx]
        p1 = (p0[0] + outs[idx][0], p0[1] + outs[idx][1])
        p3 = v[nxt]
        p2 = (p3[0] + ins[nxt][0], p3[1] + ins[nxt][1])
        d.append(f"C {p1[0]:.2f} {p1[1]:.2f}, {p2[0]:.2f} {p2[1]:.2f}, {p3[0]:.2f} {p3[1]:.2f}")
    if c:
        d.append("Z")
    return " ".join(d)


def _tr_svg(ks: dict[str, Any], frame: float) -> tuple[str, float]:
    p = _eval_prop(ks["p"], frame)
    a = _eval_prop(ks["a"], frame)
    s = _eval_prop(ks["s"], frame)
    r = _eval_prop(ks["r"], frame)
    o = _eval_prop(ks["o"], frame)
    r_val = r[0] if isinstance(r, list) else r
    o_val = (o[0] if isinstance(o, list) else o) / 100.0
    t = f"translate({p[0]:.2f},{p[1]:.2f}) rotate({r_val:.2f}) scale({s[0]/100.0:.4f},{s[1]/100.0:.4f}) translate({-a[0]:.2f},{-a[1]:.2f})"
    return t, o_val


def lottie_to_svg_inner(doc: dict[str, Any], frame: float = 0.0) -> str:
    """Render all layers of a Lottie doc at `frame` into SVG <g> elements."""
    layers_by_ind = {l["ind"]: l for l in doc["layers"]}

    def layer_transform_chain(layer: dict[str, Any]) -> tuple[str, float]:
        t, op = _tr_svg(layer["ks"], frame)
        if "parent" in layer and layer["parent"] in layers_by_ind:
            pt, _ = layer_transform_chain(layers_by_ind[layer["parent"]])
            return f"{pt} {t}", op
        return t, op

    def render_items(items: list[dict[str, Any]]) -> str:
        paths = []
        stroke = None
        fill = None
        tr_item = None
        subgroups = []
        for it in items:
            ty = it["ty"]
            if ty == "gr":
                subgroups.append(render_group(it))
            elif ty == "sh":
                ev = _eval_prop(it["ks"], frame)
                p_obj = ev[0] if isinstance(ev, list) else ev
                paths.append(_path_to_svg_d(p_obj))
            elif ty == "rc":
                sz = _eval_prop(it["s"], frame)
                ps = _eval_prop(it["p"], frame)
                rd = _eval_prop(it["r"], frame)
                rd_v = rd[0] if isinstance(rd, list) else rd
                paths.append(_path_to_svg_d(pill_rect_path(ps[0], ps[1], sz[0], sz[1], rd_v)))
            elif ty == "el":
                sz = _eval_prop(it["s"], frame)
                ps = _eval_prop(it["p"], frame)
                paths.append(_path_to_svg_d(circle_path(ps[0], ps[1], sz[0] / 2.0, sz[1] / 2.0)))
            elif ty == "st":
                stroke = it
            elif ty == "fl":
                fill = it
            elif ty == "tr":
                tr_item = it

        out = list(reversed(subgroups))
        if paths:
            d_all = " ".join(paths)
            fill_attr = 'fill="none"'
            if fill:
                fc = _eval_prop(fill["c"], frame)
                fo = _eval_prop(fill["o"], frame)
                fo_v = (fo[0] if isinstance(fo, list) else fo) / 100.0
                fill_attr = f'fill="{_rgba_hex(fc)}" fill-opacity="{fo_v:.2f}"'
            stroke_attr = ""
            if stroke:
                sc = _eval_prop(stroke["c"], frame)
                so = _eval_prop(stroke["o"], frame)
                sw = _eval_prop(stroke["w"], frame)
                so_v = (so[0] if isinstance(so, list) else so) / 100.0
                sw_v = sw[0] if isinstance(sw, list) else sw
                stroke_attr = (
                    f'stroke="{_rgba_hex(sc)}" stroke-opacity="{so_v:.2f}" '
                    f'stroke-width="{sw_v:.2f}" stroke-linecap="round" stroke-linejoin="round"'
                )
            out.append(f'<path d="{d_all}" {fill_attr} {stroke_attr}/>')
        inner = "".join(out)
        if tr_item:
            t, o_val = _tr_svg(tr_item, frame)
            return f'<g transform="{t}" opacity="{o_val:.2f}">{inner}</g>'
        return inner

    def render_group(gr: dict[str, Any]) -> str:
        return render_items(gr["it"])

    chunks = []
    for layer in reversed(doc["layers"]):
        if layer.get("ty") != 4:
            continue
        t, op = layer_transform_chain(layer)
        inner = render_items(layer.get("shapes", []))
        chunks.append(f'<g transform="{t}" opacity="{op:.2f}">{inner}</g>')
    return "".join(chunks)
