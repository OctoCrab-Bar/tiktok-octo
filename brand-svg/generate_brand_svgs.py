"""Generate cohesive MD3 Expressive pure-vector SVG brand icons (1:1 with-bg & no-bg) for TikTok Octo ecosystem."""

from __future__ import annotations

import math
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SVG_DIR = ROOT / "svg"
PNG_DIR = ROOT / "png"


def _fmt(v: float) -> str:
    return f"{v:.2f}".rstrip("0").rstrip(".") or "0"


def polar_rosette_path(
    cx: float,
    cy: float,
    r_base: float,
    amp: float,
    lobes: int = 8,
    sharpness: float = 0.0,
    steps: int = 128,
) -> str:
    """Smooth closed SVG path for an N-lobe MD3 scalloped flower/star rosette.

    sharpness=0 -> puffy rounded cloud lobes; sharpness>0 -> pinched inner valleys & petal peaks.
    """
    pts: list[tuple[float, float]] = []
    for i in range(steps):
        theta = (2.0 * math.pi * i) / steps - math.pi / 2.0
        wave = math.cos(lobes * theta)
        if sharpness != 0.0:
            # Blend cosine with sharper valley cusps while keeping C1 continuity
            wave = math.copysign(abs(wave) ** (1.0 - sharpness * 0.45), wave)
        r = r_base + amp * wave
        pts.append((cx + r * math.cos(theta), cy + r * math.sin(theta)))

    # Catmull-Rom to cubic Bezier for ultra-smooth C1 curves
    n = len(pts)
    cmds = [f"M {_fmt(pts[0][0])} {_fmt(pts[0][1])}"]
    tension = 6.0
    for i in range(n):
        p0 = pts[(i - 1) % n]
        p1 = pts[i]
        p2 = pts[(i + 1) % n]
        p3 = pts[(i + 2) % n]
        c1x = p1[0] + (p2[0] - p0[0]) / tension
        c1y = p1[1] + (p2[1] - p0[1]) / tension
        c2x = p2[0] - (p3[0] - p1[0]) / tension
        c2y = p2[1] - (p3[1] - p1[1]) / tension
        cmds.append(f"C {_fmt(c1x)} {_fmt(c1y)}, {_fmt(c2x)} {_fmt(c2y)}, {_fmt(p2[0])} {_fmt(p2[1])}")
    cmds.append("Z")
    return " ".join(cmds)


def rounded_poly_svg(pts: list[tuple[float, float]], radius: float | list[float], closed: bool = True) -> str:
    n = len(pts)
    radii = [radius] * n if isinstance(radius, (int, float)) else list(radius)
    segs: list[str] = []
    first_pt: tuple[float, float] | None = None

    for idx in range(n):
        if not closed and (idx == 0 or idx == n - 1):
            p = pts[idx]
            if idx == 0:
                segs.append(f"M {_fmt(p[0])} {_fmt(p[1])}")
            else:
                segs.append(f"L {_fmt(p[0])} {_fmt(p[1])}")
            continue

        p_prev = pts[(idx - 1) % n]
        p_curr = pts[idx]
        p_next = pts[(idx + 1) % n]
        vx1, vy1 = p_prev[0] - p_curr[0], p_prev[1] - p_curr[1]
        vx2, vy2 = p_next[0] - p_curr[0], p_next[1] - p_curr[1]
        l1, l2 = math.hypot(vx1, vy1), math.hypot(vx2, vy2)
        if l1 < 1e-4 or l2 < 1e-4:
            continue
        r = min(radii[idx], l1 * 0.45, l2 * 0.45)
        ax, ay = p_curr[0] + (vx1 / l1) * r, p_curr[1] + (vy1 / l1) * r
        bx, by = p_curr[0] + (vx2 / l2) * r, p_curr[1] + (vy2 / l2) * r
        if first_pt is None:
            first_pt = (ax, ay)
            segs.append(f"M {_fmt(ax)} {_fmt(ay)}")
        else:
            segs.append(f"L {_fmt(ax)} {_fmt(ay)}")
        segs.append(f"Q {_fmt(p_curr[0])} {_fmt(p_curr[1])}, {_fmt(bx)} {_fmt(by)}")

    if closed:
        segs.append("Z")
    return " ".join(segs)


def sparkle_svg(cx: float, cy: float, r: float, fill: str = "#f3ecf8") -> str:
    h = r * 0.62
    d = (
        f"M {_fmt(cx)} {_fmt(cy - r)} "
        f"C {_fmt(cx)} {_fmt(cy - r + h)}, {_fmt(cx + r - h)} {_fmt(cy)}, {_fmt(cx + r)} {_fmt(cy)} "
        f"C {_fmt(cx + r - h)} {_fmt(cy)}, {_fmt(cx)} {_fmt(cy + r - h)}, {_fmt(cx)} {_fmt(cy + r)} "
        f"C {_fmt(cx)} {_fmt(cy + r - h)}, {_fmt(cx - r + h)} {_fmt(cy)}, {_fmt(cx - r)} {_fmt(cy)} "
        f"C {_fmt(cx - r + h)} {_fmt(cy)}, {_fmt(cx)} {_fmt(cy - r + h)}, {_fmt(cx)} {_fmt(cy - r)} Z"
    )
    return f'<path d="{d}" fill="{fill}"/>'


# ---------------------------------------------------------------------------
# Central glyphs (designed optically inside the 512x512 MD3 rosette)
# ---------------------------------------------------------------------------

def glyph_client_note() -> str:
    """Refreshed crisp pure-vector TikTok Octo rounded musical note (1:1 with octo-logo-mark)."""
    notehead = rounded_poly_svg([(188, 250), (274, 250), (274, 330), (188, 330)], [28, 6, 28, 28], closed=True)
    stem_flag = (
        "M 244 260 L 244 184 "
        "C 244 166, 260 158, 274 165 "
        "C 288 172, 294 190, 316 192 "
        "C 332 194, 338 206, 333 219 "
        "C 328 232, 312 234, 296 227 "
        "C 286 223, 278 216, 274 212 "
        "L 274 304 "
        "C 274 320, 260 330, 244 330 Z"
    )
    return (
        '<g fill="url(#glyphGrad)">'
        f'<path d="{notehead}"/>'
        f'<path d="{stem_flag}"/>'
        "</g>"
    )


def glyph_chat_bubble() -> str:
    """Bold MD3 expressive speech bubble with curved tail & 3 crisp pill dots."""
    bubble_pts = [
        (178, 196),
        (334, 196),
        (334, 306),
        (244, 306),
        (194, 344),
        (202, 306),
        (178, 306),
    ]
    bubble = rounded_poly_svg(bubble_pts, [36, 36, 36, 12, 8, 10, 36], closed=True)
    dots = "".join(
        f'<circle cx="{cx}" cy="251" r="13.5" fill="#776e96"/>'
        for cx in (220, 256, 292)
    )
    return (
        '<g transform="rotate(-4 256 256)">'
        f'<path d="{bubble}" fill="url(#glyphGrad)"/>'
        f"{dots}"
        "</g>"
    )


def glyph_bot_head() -> str:
    """Cute rounded MD3 robot/bot emblem with antenna & expressive glowing visor."""
    # Antenna stem (filled pill so gradients work identically everywhere) & glowing ball
    antenna = (
        '<rect x="249" y="162" width="14" height="40" rx="7" fill="url(#glyphGrad)"/>'
        '<circle cx="256" cy="156" r="14" fill="url(#glyphGrad)"/>'
    )
    # Squircle bot head
    head = rounded_poly_svg([(176, 196), (336, 196), (336, 326), (176, 326)], 44, closed=True)
    # Side ear nubs
    ears = (
        '<rect x="158" y="238" width="24" height="46" rx="12" fill="url(#glyphGrad)"/>'
        '<rect x="330" y="238" width="24" height="46" rx="12" fill="url(#glyphGrad)"/>'
    )
    # Dark plum visor
    visor = '<rect x="196" y="224" width="120" height="72" rx="28" fill="#3a3350"/>'
    # Expressive capsule eyes
    eyes = (
        '<rect x="218" y="244" width="22" height="32" rx="11" fill="#efe7f4"/>'
        '<rect x="272" y="244" width="22" height="32" rx="11" fill="#efe7f4"/>'
    )
    return f"{antenna}{ears}<path d=\"{head}\" fill=\"url(#glyphGrad)\"/>{visor}{eyes}"


def glyph_plugins_puzzle() -> str:
    """Chunky tilted MD3 puzzle piece + tiny 4-point sparkle accent."""
    pts = [
        (190, 194),
        (234, 194),
        (234, 166), (278, 166), (278, 194),   # top knob
        (318, 194),
        (318, 238),
        (346, 238), (346, 282), (318, 282),   # right knob
        (318, 322),
        (274, 322),
        (274, 294), (234, 294), (234, 322),   # bottom socket
        (190, 322),
        (190, 278),
        (218, 278), (218, 238), (190, 238),   # left socket
    ]
    piece = rounded_poly_svg(pts, 14, closed=True)
    sp = sparkle_svg(334, 178, 18, "#f3ecf8")
    return f'<g transform="rotate(-10 256 256)"><path d="{piece}" fill="url(#glyphGrad)"/></g>{sp}'


ICONS = [
    ("octo-client", glyph_client_note, "TikTok Octo — клиент"),
    ("octo-chat", glyph_chat_bubble, "TikTok Octo — чат"),
    ("octo-bot", glyph_bot_head, "TikTok Octo — бот"),
    ("octo-plugins", glyph_plugins_puzzle, "TikTok Octo — плагины"),
]


def render_brand_svg(glyph_fn, with_bg: bool) -> str:
    # Outer 8-lobe puffy MD3 scallop (#ddd2e0) & inner 8-petal star-flower (#8c84a9)
    # Sized generously (~396px diameter) inside 512x512 so 1:1 square & Telegram circle crops both look balanced!
    outer_d = polar_rosette_path(256, 256, r_base=180, amp=20, lobes=8, sharpness=0.0)
    inner_d = polar_rosette_path(256, 256, r_base=138, amp=27, lobes=8, sharpness=0.45)

    defs = """  <defs>
    <linearGradient id="bgGrad" gradientUnits="userSpaceOnUse" x1="76" y1="26" x2="436" y2="486">
      <stop offset="0%" stop-color="#433c5b"/>
      <stop offset="55%" stop-color="#352f49"/>
      <stop offset="100%" stop-color="#272236"/>
    </linearGradient>
    <radialGradient id="bgGlow" gradientUnits="userSpaceOnUse" cx="144" cy="112" r="368">
      <stop offset="0%" stop-color="#7c739e" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#7c739e" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="outerGrad" gradientUnits="userSpaceOnUse" x1="120" y1="90" x2="392" y2="422">
      <stop offset="0%" stop-color="#ebe3ef"/>
      <stop offset="100%" stop-color="#d2c5da"/>
    </linearGradient>
    <linearGradient id="innerGrad" gradientUnits="userSpaceOnUse" x1="140" y1="120" x2="372" y2="392">
      <stop offset="0%" stop-color="#9890b5"/>
      <stop offset="100%" stop-color="#766e93"/>
    </linearGradient>
    <linearGradient id="glyphGrad" gradientUnits="userSpaceOnUse" x1="176" y1="150" x2="336" y2="350">
      <stop offset="0%" stop-color="#f5eff9"/>
      <stop offset="100%" stop-color="#dfd3e6"/>
    </linearGradient>
  </defs>"""

    bg_layer = ""
    drop_shadow = ""
    if with_bg:
        bg_layer = (
            '  <rect width="512" height="512" rx="116" fill="url(#bgGrad)"/>\n'
            '  <rect width="512" height="512" rx="116" fill="url(#bgGlow)"/>\n'
            '  <rect x="2" y="2" width="508" height="508" rx="114" fill="none" stroke="#ddd2e0" stroke-opacity="0.12" stroke-width="3"/>\n'
        )
        # Clean offset vector shadow (works identically in browsers, Figma, Illustrator, and resvg!)
        drop_shadow = f'  <path d="{outer_d}" transform="translate(0, 10)" fill="#130f1e" fill-opacity="0.36"/>\n'

    emblem = (
        f'{drop_shadow}'
        f'  <path d="{outer_d}" fill="url(#outerGrad)"/>\n'
        f'  <path d="{inner_d}" fill="url(#innerGrad)"/>\n'
        f'  {glyph_fn()}\n'
    )

    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">\n'
        f"{defs}\n"
        f"{bg_layer}"
        f"{emblem}"
        "</svg>\n"
    )


def build_all() -> None:
    SVG_DIR.mkdir(parents=True, exist_ok=True)
    PNG_DIR.mkdir(parents=True, exist_ok=True)

    # Preview grid: 4 columns x 2 rows (row 1: with-bg, row 2: no-bg on soft dark/checker backdrop)
    cell = 260
    pad = 28
    w = cell * 4 + pad * 2
    h = cell * 2 + pad * 2 + 24
    cells_svg: list[str] = []

    for col, (slug, glyph_fn, title) in enumerate(ICONS):
        svg_bg = render_brand_svg(glyph_fn, with_bg=True)
        svg_no = render_brand_svg(glyph_fn, with_bg=False)

        p_svg_bg = SVG_DIR / f"{slug}-bg.svg"
        p_svg_no = SVG_DIR / f"{slug}-nobg.svg"
        p_svg_bg.write_text(svg_bg, encoding="utf-8")
        p_svg_no.write_text(svg_no, encoding="utf-8")

        subprocess.run(["resvg", "-w", "1024", "-h", "1024", str(p_svg_bg), str(PNG_DIR / f"{slug}-bg.png")], check=True)
        subprocess.run(["resvg", "-w", "1024", "-h", "1024", str(p_svg_no), str(PNG_DIR / f"{slug}-nobg.png")], check=True)

        x0 = pad + col * cell
        # Strip outer <svg> wrapper to nest cleanly into preview sheet
        inner_bg = svg_bg.split("\n", 1)[1].rsplit("</svg>", 1)[0]
        inner_no = svg_no.split("\n", 1)[1].rsplit("</svg>", 1)[0]
        # Scope gradient IDs per cell so preview renders cleanly
        for gid in ("bgGrad", "bgGlow", "outerGrad", "innerGrad", "glyphGrad"):
            inner_bg = inner_bg.replace(gid, f"{gid}_b{col}")
            inner_no = inner_no.replace(gid, f"{gid}_n{col}")

        sc = 210 / 512.0
        cells_svg.append(
            f'<g transform="translate({x0},{pad})">'
            f'<g transform="translate(25,10) scale({sc:.5f})">{inner_bg}</g>'
            f'<text x="130" y="242" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#d9cee3">{slug}-bg</text>'
            "</g>"
        )
        y1 = pad + cell + 14
        cells_svg.append(
            f'<g transform="translate({x0},{y1})">'
            f'<rect x="14" y="0" width="232" height="232" rx="28" fill="#1e1a2b" stroke="#362f4b" stroke-width="2" stroke-dasharray="6 6"/>'
            f'<g transform="translate(25,10) scale({sc:.5f})">{inner_no}</g>'
            f'<text x="130" y="254" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#d9cee3">{slug}-nobg</text>'
            "</g>"
        )

    sheet = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
        f'<rect width="{w}" height="{h}" fill="#13101c"/>'
        + "".join(cells_svg)
        + "</svg>"
    )
    sheet_svg_path = ROOT / "preview_grid.svg"
    sheet_png_path = ROOT / "preview_grid.png"
    sheet_svg_path.write_text(sheet, encoding="utf-8")
    subprocess.run(["resvg", str(sheet_svg_path), str(sheet_png_path)], check=True)
    sheet_svg_path.unlink(missing_ok=True)
    print("Generated 8 pure-vector SVGs + 8 1024px PNGs + preview_grid.png")


if __name__ == "__main__":
    build_all()
