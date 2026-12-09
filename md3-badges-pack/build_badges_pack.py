"""Generate 100 cohesive MD3 Expressive badges (SVG + PNG, transparent background,
softly rounded scalloped shape in deep MD3 primary-container tones without outer
border, and official Google Material Symbols Rounded glyphs inside).
"""

from __future__ import annotations

import concurrent.futures
import json
import math
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "material_symbols_100.json"
SVG_DIR = ROOT / "svg"
PNG_DIR = ROOT / "png"


def _fmt(v: float) -> str:
    return f"{v:.2f}".rstrip("0").rstrip(".") or "0"


def polar_rosette_path(
    cx: float,
    cy: float,
    r_base: float,
    amp: float,
    lobes: int = 10,
    sharpness: float = 0.0,
    steps: int = 160,
) -> str:
    """Smooth closed SVG path for a softly rounded N-lobe MD3 scalloped badge."""
    pts: list[tuple[float, float]] = []
    for i in range(steps):
        theta = (2.0 * math.pi * i) / steps - math.pi / 2.0
        wave = math.cos(lobes * theta)
        if sharpness != 0.0:
            wave = math.copysign(abs(wave) ** (1.0 - sharpness * 0.45), wave)
        r = r_base + amp * wave
        pts.append((cx + r * math.cos(theta), cy + r * math.sin(theta)))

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
        cmds.append(
            f"C {_fmt(c1x)} {_fmt(c1y)}, {_fmt(c2x)} {_fmt(c2y)}, {_fmt(p2[0])} {_fmt(p2[1])}"
        )
    cmds.append("Z")
    return " ".join(cmds)


# Softly rounded 10-lobe MD3 Scallop (no card background, no outer outline)
BADGE_SHAPE_D = polar_rosette_path(256, 256, r_base=224, amp=13, lobes=10, sharpness=0.0)


def render_badge_svg(body_24: str) -> str:
    glyph_body = body_24.replace('fill="currentColor"', 'fill="url(#glyphGrad)"')
    # Deep MD3 Expressive Primary Container (#3e3854) + On Primary Container (#ddd2e0)
    defs = """  <defs>
    <linearGradient id="badgeGrad" gradientUnits="userSpaceOnUse" x1="90" y1="70" x2="422" y2="442">
      <stop offset="0%" stop-color="#484061"/>
      <stop offset="100%" stop-color="#332d47"/>
    </linearGradient>
    <linearGradient id="glyphGrad" gradientUnits="userSpaceOnUse" x1="2" y1="2" x2="22" y2="22">
      <stop offset="0%" stop-color="#f0e9f6"/>
      <stop offset="100%" stop-color="#d7cbe0"/>
    </linearGradient>
  </defs>"""

    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">\n'
        f"{defs}\n"
        f'  <path d="{BADGE_SHAPE_D}" fill="url(#badgeGrad)"/>\n'
        f'  <g transform="translate(130,130) scale(10.5)">{glyph_body}</g>\n'
        "</svg>\n"
    )


def _render_png(task: tuple[Path, Path, int]) -> None:
    svg_path, png_path, size = task
    subprocess.run(
        ["resvg", "-w", str(size), "-h", str(size), str(svg_path), str(png_path)],
        check=True,
    )


def _scope_ids(svg_text: str, suffix: str) -> str:
    inner = svg_text.split("\n", 1)[1].rsplit("</svg>", 1)[0]
    for gid in ("badgeGrad", "glyphGrad"):
        inner = inner.replace(gid, f"{gid}_{suffix}")
    return inner


def _build_preview_grid(items: list[dict], svg_map: dict[str, str], out_png: Path) -> None:
    cols, rows = 10, 10
    cell = 192
    pad = 24
    w = cols * cell + pad * 2
    h = rows * cell + pad * 2
    cells: list[str] = []
    sc = 152 / 512.0

    for idx, item in enumerate(items):
        slug = item["slug"]
        c = idx % cols
        r = idx // cols
        x0 = pad + c * cell
        y0 = pad + r * cell
        inner = _scope_ids(svg_map[slug], f"c{idx}")
        cells.append(
            f'<g transform="translate({x0},{y0})">'
            f'<g transform="translate(20,10) scale({sc:.5f})">{inner}</g>'
            f'<text x="{cell / 2:.1f}" y="{cell - 10}" text-anchor="middle" '
            f'font-family="sans-serif" font-size="12" fill="#d9cee3">{slug[:18]}</text>'
            "</g>"
        )

    sheet = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
        f'<rect width="{w}" height="{h}" fill="#14111d"/>'
        + "".join(cells)
        + "</svg>"
    )
    tmp_svg = out_png.with_suffix(".svg")
    tmp_svg.write_text(sheet, encoding="utf-8")
    subprocess.run(["resvg", str(tmp_svg), str(out_png)], check=True)
    tmp_svg.unlink(missing_ok=True)


def _build_preview_html(items: list[dict]) -> None:
    cards_html = []
    for item in items:
        slug = item["slug"]
        emoji = item["emoji"]
        icon_name = item["icon"]
        cards_html.append(
            f'<div class="card" data-slug="{slug.lower()} {icon_name.lower()}">'
            f'<img class="icon" src="svg/{slug}.svg" alt="{slug}" loading="lazy"/>'
            f'<div class="label">{emoji} {slug}</div>'
            f'<div class="sub">{icon_name}</div>'
            "</div>"
        )

    html = f"""<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<title>MD3 Material Symbols Badges — 100 Icons</title>
<style>
  :root {{ --bg: #14111d; --card: #1d192a; --border: #322b45; --text: #ede5f5; --muted: #a699be; }}
  body.light {{ --bg: #f5effa; --card: #ece4f4; --border: #d5cae3; --text: #251f36; --muted: #655b7a; }}
  body {{ margin:0; padding:28px; background:var(--bg); color:var(--text); font-family:system-ui,-apple-system,sans-serif; transition:background 0.2s ease,color 0.2s ease; }}
  h1 {{ margin:0 0 6px; font-size:22px; }}
  p {{ margin:0 0 18px; color:var(--muted); font-size:14px; }}
  .bar {{ display:flex; gap:10px; margin-bottom:20px; align-items:center; flex-wrap:wrap; }}
  button {{ border:1px solid var(--border); background:var(--card); color:var(--text); padding:8px 16px; border-radius:999px; cursor:pointer; font-size:13px; }}
  button.active {{ background:#3e3854; color:#ede5f5; border-color:#8c84a9; font-weight:600; }}
  input {{ border:1px solid var(--border); background:var(--card); color:var(--text); padding:8px 14px; border-radius:999px; font-size:13px; min-width:220px; outline:none; }}
  .grid {{ display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:14px; }}
  .card {{ background:var(--card); border:1px solid var(--border); border-radius:26px; padding:14px 10px 12px; display:flex; flex-direction:column; align-items:center; }}
  .icon {{ width:116px; height:116px; display:block; }}
  .label {{ margin-top:10px; font-size:12px; color:var(--text); text-align:center; word-break:break-word; }}
  .sub {{ margin-top:2px; font-size:10.5px; color:var(--muted); text-align:center; word-break:break-word; }}
</style>
</head>
<body>
<h1>MD3 Badges — 100 Material Symbols Rounded</h1>
<p>512×512 SVG &amp; PNG · Скруглённая MD3-фигура (#3e3854) без фона и обводки + иконки Material Symbols Rounded</p>
<div class="bar">
  <button id="btnDark" class="active" onclick="setTheme('dark')">Тёмный фон</button>
  <button id="btnLight" onclick="setTheme('light')">Светлый фон</button>
  <input id="search" type="search" placeholder="Поиск по названию..." oninput="filterCards(this.value)" />
</div>
<div class="grid">{''.join(cards_html)}</div>
<script>
function setTheme(t) {{
  document.body.classList.toggle('light', t === 'light');
  document.getElementById('btnDark').classList.toggle('active', t === 'dark');
  document.getElementById('btnLight').classList.toggle('active', t === 'light');
}}
function filterCards(q) {{
  const needle = q.trim().toLowerCase();
  for (const card of document.querySelectorAll('.card')) {{
    card.style.display = !needle || card.dataset.slug.includes(needle) ? '' : 'none';
  }}
}}
</script>
</body>
</html>
"""
    (ROOT / "preview.html").write_text(html, encoding="utf-8")


def build_all(png_size: int = 512) -> None:
    items = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    for d in (SVG_DIR, PNG_DIR):
        d.mkdir(parents=True, exist_ok=True)
        for old in d.glob("*"):
            if old.is_file():
                old.unlink()

    svg_map: dict[str, str] = {}
    png_tasks: list[tuple[Path, Path, int]] = []

    for item in items:
        slug = item["slug"]
        svg_text = render_badge_svg(item["body"])
        svg_map[slug] = svg_text

        p_svg = SVG_DIR / f"{slug}.svg"
        p_svg.write_text(svg_text, encoding="utf-8")
        png_tasks.append((p_svg, PNG_DIR / f"{slug}.png", png_size))

    with concurrent.futures.ThreadPoolExecutor() as pool:
        list(pool.map(_render_png, png_tasks))

    _build_preview_grid(items, svg_map, ROOT / "preview_grid.png")
    _build_preview_html(items)

    print(
        f"Built {len(items)} Material Symbols Rounded MD3 badges: "
        f"{len(items)} SVGs, {len(items)} PNGs ({png_size}x{png_size}), "
        "preview_grid.png, preview.html"
    )


if __name__ == "__main__":
    build_all()
