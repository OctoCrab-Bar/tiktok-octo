"""MD3 Expressive Octo Pet character design generator (6 expressive moods, pure SVG + PNG sheet + animated HTML)."""

from __future__ import annotations

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SVG_DIR = ROOT / "svg"
PNG_DIR = ROOT / "png"


def _defs(uid: str = "") -> str:
    p = f"{uid}_" if uid else ""
    return f"""  <defs>
    <linearGradient id="{p}bodyGrad" gradientUnits="userSpaceOnUse" x1="160" y1="80" x2="360" y2="390">
      <stop offset="0%" stop-color="#b4acd1"/>
      <stop offset="55%" stop-color="#8f86b0"/>
      <stop offset="100%" stop-color="#6d648f"/>
    </linearGradient>
    <linearGradient id="{p}bellyGrad" gradientUnits="userSpaceOnUse" x1="200" y1="220" x2="310" y2="360">
      <stop offset="0%" stop-color="#efe8f6" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="#cfc4dc" stop-opacity="0.72"/>
    </linearGradient>
    <linearGradient id="{p}backTentGrad" gradientUnits="userSpaceOnUse" x1="150" y1="280" x2="360" y2="430">
      <stop offset="0%" stop-color="#6a618b"/>
      <stop offset="100%" stop-color="#4e476b"/>
    </linearGradient>
    <linearGradient id="{p}frontTentGrad" gradientUnits="userSpaceOnUse" x1="160" y1="290" x2="350" y2="440">
      <stop offset="0%" stop-color="#a299c2"/>
      <stop offset="100%" stop-color="#766d98"/>
    </linearGradient>
    <radialGradient id="{p}shineGrad" gradientUnits="userSpaceOnUse" cx="205" cy="145" r="85">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.48"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="{p}accentGrad" gradientUnits="userSpaceOnUse" x1="150" y1="150" x2="360" y2="360">
      <stop offset="0%" stop-color="#f5eff9"/>
      <stop offset="100%" stop-color="#d5c9e0"/>
    </linearGradient>
  </defs>"""


def _back_tentacles(p: str, mood: str) -> str:
    # 3 subtle darker rear tentacles for natural 3D depth
    if mood == "sleepy":
        return (
            f'<g class="op-tent-back" fill="url(#{p}backTentGrad)">'
            '<path d="M 164 316 C 122 330, 108 378, 146 392 C 174 402, 194 374, 184 344 Z"/>'
            '<path d="M 348 316 C 390 330, 404 378, 366 392 C 338 402, 318 374, 328 344 Z"/>'
            "</g>"
        )
    return (
        f'<g class="op-tent-back" fill="url(#{p}backTentGrad)">'
        '<path d="M 164 310 C 116 322, 92 362, 114 386 C 132 406, 166 390, 178 354 Z"/>'
        '<path d="M 242 332 C 236 378, 246 418, 266 418 C 286 418, 290 374, 276 332 Z"/>'
        '<path d="M 348 310 C 396 322, 420 362, 398 386 C 380 406, 346 390, 334 354 Z"/>'
        "</g>"
    )


def _front_tentacles(p: str, mood: str) -> str:
    # Expressive curled front tentacles with tiny pastel suction-cup highlights
    if mood == "happy":
        return (
            f'<g class="op-tent-front" fill="url(#{p}frontTentGrad)">'
            '<path d="M 162 294 C 120 278, 92 238, 114 214 C 132 194, 160 220, 174 260 Z"/>'
            '<path d="M 192 326 C 164 368, 144 416, 174 426 C 202 436, 222 386, 224 338 Z"/>'
            '<path d="M 288 338 C 290 386, 310 436, 338 426 C 368 416, 348 368, 320 326 Z"/>'
            '<path d="M 350 294 C 392 278, 420 238, 398 214 C 380 194, 352 220, 338 260 Z"/>'
            '<circle cx="128" cy="236" r="6" fill="#ebe2f4" fill-opacity="0.55"/>'
            '<circle cx="384" cy="236" r="6" fill="#ebe2f4" fill-opacity="0.55"/>'
            "</g>"
        )
    if mood == "curious":
        return (
            f'<g class="op-tent-front" fill="url(#{p}frontTentGrad)">'
            '<path d="M 164 304 C 122 318, 108 368, 134 394 C 158 416, 186 382, 188 336 Z"/>'
            '<path d="M 196 330 C 176 376, 180 426, 210 426 C 236 426, 238 378, 232 336 Z"/>'
            '<path d="M 282 336 C 284 378, 296 426, 324 422 C 350 418, 346 372, 322 330 Z"/>'
            # Raised thinking tentacle curled near chin
            '<path d="M 332 308 C 368 308, 392 276, 366 254 C 344 236, 324 256, 318 286 Z"/>'
            '<circle cx="144" cy="374" r="6" fill="#ebe2f4" fill-opacity="0.55"/>'
            '<circle cx="358" cy="272" r="5.5" fill="#ebe2f4" fill-opacity="0.55"/>'
            "</g>"
        )
    if mood == "sleepy":
        return (
            f'<g class="op-tent-front" fill="url(#{p}frontTentGrad)">'
            '<path d="M 168 322 C 138 346, 146 394, 196 398 C 228 400, 234 366, 218 338 Z"/>'
            '<path d="M 220 340 C 224 380, 242 406, 256 406 C 270 406, 288 380, 292 340 Z"/>'
            '<path d="M 344 322 C 374 346, 366 394, 316 398 C 284 400, 278 366, 294 338 Z"/>'
            "</g>"
        )
    # Default expressive resting tentacles (idle / coding / music)
    return (
        f'<g class="op-tent-front" fill="url(#{p}frontTentGrad)">'
        '<path d="M 160 296 C 114 310, 96 356, 124 384 C 148 408, 178 378, 186 334 Z"/>'
        '<path d="M 192 326 C 166 372, 166 422, 198 426 C 228 430, 236 378, 228 336 Z"/>'
        '<path d="M 284 336 C 276 378, 284 430, 314 426 C 346 422, 346 372, 320 326 Z"/>'
        '<path d="M 352 296 C 398 310, 416 356, 388 384 C 364 408, 334 378, 326 334 Z"/>'
        '<circle cx="136" cy="364" r="6" fill="#ebe2f4" fill-opacity="0.55"/>'
        '<circle cx="198" cy="404" r="6" fill="#ebe2f4" fill-opacity="0.55"/>'
        '<circle cx="314" cy="404" r="6" fill="#ebe2f4" fill-opacity="0.55"/>'
        '<circle cx="376" cy="364" r="6" fill="#ebe2f4" fill-opacity="0.55"/>'
        "</g>"
    )


def _mantle(p: str, mood: str) -> str:
    # Squishable plump MD3 squircle-pear octopus head + subtle crown dimple + specular shine
    cy_off = 18 if mood == "sleepy" else 0
    return (
        f'<g transform="translate(0,{cy_off})">'
        f'<path d="M 256 98 C 344 98, 378 164, 374 238 C 370 306, 330 342, 256 342 '
        f'C 182 342, 142 306, 138 238 C 134 164, 168 98, 256 98 Z" fill="url(#{p}bodyGrad)"/>'
        # Soft belly/face cushion highlight
        f'<ellipse cx="256" cy="274" rx="78" ry="52" fill="url(#{p}bellyGrad)"/>'
        # Top specular shine
        f'<ellipse cx="212" cy="148" rx="44" ry="22" transform="rotate(-24 212 148)" fill="url(#{p}shineGrad)"/>'
        f'<circle cx="182" cy="176" r="8" fill="#ffffff" fill-opacity="0.35"/>'
        # Subtle MD3 forehead mark (tiny music-like curl/tuft)
        '<path d="M 244 126 Q 256 116 268 126" fill="none" stroke="#efe8f6" stroke-opacity="0.45" stroke-width="5" stroke-linecap="round"/>'
        "</g>"
    )


def _face(p: str, mood: str) -> str:
    cy_off = 18 if mood == "sleepy" else 0
    blush = (
        '<ellipse cx="180" cy="258" rx="18" ry="10" fill="#efb8c8" fill-opacity="0.68"/>'
        '<ellipse cx="332" cy="258" rx="18" ry="10" fill="#efb8c8" fill-opacity="0.68"/>'
    )

    if mood == "happy":
        eyes = (
            '<path d="M 190 232 Q 212 204 234 232" fill="none" stroke="#251f36" stroke-width="11" stroke-linecap="round"/>'
            '<path d="M 278 232 Q 300 204 322 232" fill="none" stroke="#251f36" stroke-width="11" stroke-linecap="round"/>'
        )
        mouth = '<path d="M 234 252 Q 256 280 278 252 Z" fill="#322a47" stroke="#251f36" stroke-width="6" stroke-linejoin="round"/>'
        tongue = '<ellipse cx="256" cy="264" rx="11" ry="6" fill="#efb8c8"/>'
        return f'<g class="op-face" transform="translate(0,{cy_off})">{blush}{eyes}{mouth}{tongue}</g>'

    if mood == "sleepy":
        eyes = (
            '<path d="M 192 230 Q 212 246 232 230" fill="none" stroke="#251f36" stroke-width="9" stroke-linecap="round"/>'
            '<path d="M 280 230 Q 300 246 320 230" fill="none" stroke="#251f36" stroke-width="9" stroke-linecap="round"/>'
        )
        mouth = '<path d="M 244 256 Q 256 266 268 256" fill="none" stroke="#251f36" stroke-width="7" stroke-linecap="round"/>'
        return f'<g class="op-face" transform="translate(0,{cy_off})">{blush}{eyes}{mouth}</g>'

    if mood == "curious":
        eyes = (
            '<g class="op-eyes">'
            '<rect x="192" y="200" width="38" height="48" rx="19" fill="#251f36"/>'
            '<circle cx="216" cy="215" r="9.5" fill="#ffffff"/>'
            '<circle cx="204" cy="233" r="4.5" fill="#ffffff" fill-opacity="0.75"/>'
            '<rect x="282" y="206" width="36" height="42" rx="18" fill="#251f36"/>'
            '<circle cx="305" cy="220" r="8.5" fill="#ffffff"/>'
            '<circle cx="294" cy="235" r="4" fill="#ffffff" fill-opacity="0.75"/>'
            "</g>"
        )
        mouth = '<circle cx="256" cy="260" r="9.5" fill="#251f36"/>'
        return f'<g class="op-face" transform="translate(0,{cy_off})">{blush}{eyes}{mouth}</g>'

    # idle / coding / music: big glossy capsule eyes + cute ":3" / smile mouth
    eyes = (
        '<g class="op-eyes">'
        '<rect x="192" y="202" width="36" height="46" rx="18" fill="#251f36"/>'
        '<circle cx="215" cy="217" r="8.5" fill="#ffffff"/>'
        '<circle cx="203" cy="234" r="4" fill="#ffffff" fill-opacity="0.7"/>'
        '<rect x="284" y="202" width="36" height="46" rx="18" fill="#251f36"/>'
        '<circle cx="307" cy="217" r="8.5" fill="#ffffff"/>'
        '<circle cx="295" cy="234" r="4" fill="#ffffff" fill-opacity="0.7"/>'
        "</g>"
    )
    mouth = (
        '<path d="M 238 254 Q 247 265 256 254 Q 265 265 274 254" '
        'fill="none" stroke="#251f36" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/>'
    )
    return f'<g class="op-face" transform="translate(0,{cy_off})">{blush}{eyes}{mouth}</g>'


def _extras(p: str, mood: str) -> str:
    if mood == "happy":
        return (
            '<g class="op-extra" fill="#efe7f6">'
            '<path d="M 116 146 C 116 160, 126 170, 140 170 C 126 170, 116 180, 116 194 C 116 180, 106 170, 92 170 C 106 170, 116 160, 116 146 Z"/>'
            '<path d="M 392 126 C 392 137, 400 145, 411 145 C 400 145, 392 153, 392 164 C 392 153, 384 145, 373 145 C 384 145, 392 137, 392 126 Z" fill="#efb8c8"/>'
            "</g>"
        )
    if mood == "curious":
        return (
            '<g class="op-extra">'
            '<path d="M 378 134 C 378 116, 408 116, 408 134 C 408 148, 392 150, 392 164" '
            'fill="none" stroke="#ddd2e0" stroke-width="10" stroke-linecap="round"/>'
            '<circle cx="392" cy="182" r="6" fill="#ddd2e0"/>'
            "</g>"
        )
    if mood == "sleepy":
        return (
            '<g class="op-extra" fill="none" stroke="#ddd2e0" stroke-linecap="round" stroke-linejoin="round">'
            '<path d="M 358 146 L 392 146 L 358 180 L 392 180" stroke-width="9"/>'
            '<path d="M 404 106 L 428 106 L 404 130 L 428 130" stroke-width="7" stroke-opacity="0.72"/>'
            "</g>"
        )
    if mood == "coding":
        # Rounded glasses + tiny held MD3 terminal card `< />`
        glasses = (
            '<g fill="none" stroke="#362f4b" stroke-width="7">'
            '<rect x="180" y="196" width="60" height="54" rx="18" fill="#8be0c8" fill-opacity="0.18"/>'
            '<rect x="272" y="196" width="60" height="54" rx="18" fill="#8be0c8" fill-opacity="0.18"/>'
            '<path d="M 240 220 Q 256 212 272 220"/>'
            "</g>"
        )
        tablet = (
            '<g transform="translate(290,290) rotate(-10)">'
            '<rect x="0" y="0" width="96" height="68" rx="16" fill="#2b253d" stroke="#ddd2e0" stroke-width="6"/>'
            '<path d="M 28 24 L 18 34 L 28 44 M 68 24 L 78 34 L 68 44 M 53 21 L 43 47" '
            'fill="none" stroke="#8be0c8" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>'
            "</g>"
        )
        return f'<g class="op-extra">{glasses}{tablet}</g>'
    if mood == "music":
        # Chunky MD3 headphones + floating eighth-note
        phones = (
            '<g>'
            '<path d="M 134 236 C 130 132, 186 84, 256 84 C 326 84, 382 132, 378 236" '
            'fill="none" stroke="#362f4b" stroke-width="20" stroke-linecap="round"/>'
            '<path d="M 134 236 C 130 132, 186 84, 256 84 C 326 84, 382 132, 378 236" '
            'fill="none" stroke="#ddd2e0" stroke-width="10" stroke-linecap="round"/>'
            '<rect x="108" y="198" width="38" height="74" rx="19" fill="#362f4b" stroke="#ddd2e0" stroke-width="6"/>'
            '<rect x="366" y="198" width="38" height="74" rx="19" fill="#362f4b" stroke="#ddd2e0" stroke-width="6"/>'
            '<path d="M 414 146 L 414 106 L 442 114 L 442 126 L 424 120 L 424 152 A 11 11 0 1 1 414 146 Z" fill="#efb8c8"/>'
            "</g>"
        )
        return f'<g class="op-extra">{phones}</g>'
    return ""


MOODS = [
    ("idle", "Спокойный", "Базовый милый питомец: плавно покачивается и моргает"),
    ("happy", "Радостный", "Прыгает и радуется (лайк / успех / ачивка)"),
    ("curious", "Любопытный", "Задумался, смотрит видео вместе с тобой"),
    ("sleepy", "Сонный", "Свернулся спать (ночной режим / пауза / сон)"),
    ("coding", "Кодер", "В очках и с терминалом (плагины / разработка)"),
    ("music", "Меломан", "В фирменных наушниках TikTok Octo"),
]


def render_pet_svg(mood: str, uid: str = "", animated: bool = False) -> str:
    p = f"{uid}_" if uid else ""
    body_wrap_cls = f' class="op-root op-mood-{mood}"' if animated else ""
    tilt = ' transform="rotate(-7 256 256)"' if mood == "curious" else ""
    shadow_w = 112 if mood != "happy" else 92
    shadow = f'<ellipse class="op-shadow" cx="256" cy="434" rx="{shadow_w}" ry="16" fill="#0e0b18" fill-opacity="0.34"/>'

    inner = (
        f"{shadow}"
        f'<g{body_wrap_cls}>'
        f'<g{tilt}>'
        f"{_back_tentacles(p, mood)}"
        f"{_mantle(p, mood)}"
        f"{_front_tentacles(p, mood)}"
        f"{_face(p, mood)}"
        f"{_extras(p, mood)}"
        "</g></g>"
    )
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">\n'
        f"{_defs(uid)}\n"
        f"  {inner}\n"
        "</svg>\n"
    )


def build_all() -> None:
    SVG_DIR.mkdir(parents=True, exist_ok=True)
    PNG_DIR.mkdir(parents=True, exist_ok=True)

    cols, rows = 3, 2
    cell = 340
    pad = 28
    w = cols * cell + pad * 2
    h = rows * cell + pad * 2 + 64
    cells_svg: list[str] = []
    cards_html: list[str] = []

    for idx, (mood, title, desc) in enumerate(MOODS):
        svg_static = render_pet_svg(mood, uid="", animated=False)
        svg_path = SVG_DIR / f"octo_{mood}.svg"
        png_path = PNG_DIR / f"octo_{mood}.png"
        svg_path.write_text(svg_static, encoding="utf-8")
        subprocess.run(["resvg", "-w", "1024", "-h", "1024", str(svg_path), str(png_path)], check=True)

        # For sheet embedding, scope IDs cleanly
        svg_scoped = render_pet_svg(mood, uid=f"m{idx}", animated=False)
        inner = svg_scoped.split("\n", 1)[1].rsplit("</svg>", 1)[0]
        c = idx % cols
        r = idx // cols
        x0 = pad + c * cell
        y0 = pad + 56 + r * cell
        sc = 270 / 512.0
        cells_svg.append(
            f'<g transform="translate({x0},{y0})">'
            f'<rect x="8" y="8" width="{cell - 16}" height="{cell - 16}" rx="34" fill="#231e33" stroke="#3c3454" stroke-width="2"/>'
            f'<g transform="translate(35,12) scale({sc:.5f})">{inner}</g>'
            f'<text x="{cell/2:.1f}" y="{cell - 22}" text-anchor="middle" font-family="sans-serif" font-weight="600" font-size="18" fill="#efe7f6">{title} ({mood})</text>'
            "</g>"
        )

        # Animated SVG for HTML showcase
        svg_anim = render_pet_svg(mood, uid=f"h{idx}", animated=True)
        cards_html.append(
            f'<div class="card">'
            f'<div class="stage">{svg_anim}</div>'
            f'<div class="title">{title} <span>{mood}</span></div>'
            f'<div class="desc">{desc}</div>'
            f"</div>"
        )

    sheet = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
        f'<rect width="{w}" height="{h}" fill="#14111d"/>'
        f'<text x="{w/2:.1f}" y="46" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="24" fill="#efe7f6">Octo Pet — MD3 Expressive Character Sheet</text>'
        + "".join(cells_svg)
        + "</svg>"
    )
    sheet_svg = ROOT / "preview_sheet.svg"
    sheet_png = ROOT / "preview_sheet.png"
    sheet_svg.write_text(sheet, encoding="utf-8")
    subprocess.run(["resvg", str(sheet_svg), str(sheet_png)], check=True)
    sheet_svg.unlink(missing_ok=True)

    html = f"""<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8"/>
<title>Octo Pet — Дизайн питомца для TikTok Octo</title>
<style>
  body {{ margin:0; padding:32px; background:#14111d; color:#f2ecf8; font-family:'Google Sans','Inter',system-ui,sans-serif; }}
  h1 {{ margin:0 0 6px; font-size:24px; }}
  p {{ margin:0 0 24px; color:#b8aec8; font-size:14px; }}
  .grid {{ display:grid; grid-template-columns:repeat(auto-fill,minmax(270px,1fr)); gap:18px; }}
  .card {{ background:#211d30; border:1px solid #3c3454; border-radius:28px; padding:18px; display:flex; flex-direction:column; align-items:center; text-align:center; }}
  .stage {{ width:220px; height:220px; }}
  .stage svg {{ width:100%; height:100%; overflow:visible; }}
  .title {{ margin-top:6px; font-size:16px; font-weight:700; color:#efe7f6; }}
  .title span {{ font-size:12px; font-weight:500; color:#9d94ba; background:#2e2842; padding:2px 8px; border-radius:999px; margin-left:6px; }}
  .desc {{ margin-top:6px; font-size:13px; color:#b8aec8; line-height:1.4; }}

  /* Плавная живая анимация питомца */
  .op-root {{ transform-box: fill-box; transform-origin: 256px 280px; animation: op-float 2.8s ease-in-out infinite; }}
  .op-mood-happy {{ animation: op-jump 1.3s cubic-bezier(0.34,1.45,0.64,1) infinite; }}
  .op-mood-sleepy {{ animation: op-breathe 3.6s ease-in-out infinite; }}
  .op-shadow {{ transform-origin: 256px 434px; animation: op-shadow 2.8s ease-in-out infinite; }}
  .op-tent-front {{ transform-origin: 256px 320px; animation: op-wiggle 2.8s ease-in-out infinite; }}
  .op-tent-back {{ transform-origin: 256px 320px; animation: op-wiggle 2.8s ease-in-out -0.7s infinite; }}
  .op-eyes {{ transform-box: fill-box; transform-origin: center; animation: op-blink 4.2s ease-in-out infinite; }}
  .op-extra {{ transform-box: fill-box; transform-origin: center; animation: op-extra 2.4s ease-in-out infinite; }}

  @keyframes op-float {{ 0%,100% {{ transform: translateY(0) scale(1,1); }} 50% {{ transform: translateY(-12px) scale(0.98,1.02); }} }}
  @keyframes op-jump {{ 0%,100% {{ transform: translateY(0) scale(1.04,0.96); }} 45% {{ transform: translateY(-24px) scale(0.96,1.05); }} }}
  @keyframes op-breathe {{ 0%,100% {{ transform: scale(1,1); }} 50% {{ transform: scale(1.03,0.97); }} }}
  @keyframes op-shadow {{ 0%,100% {{ transform: scaleX(1); opacity:0.34; }} 50% {{ transform: scaleX(0.86); opacity:0.22; }} }}
  @keyframes op-wiggle {{ 0%,100% {{ transform: rotate(-2deg) scaleY(1); }} 50% {{ transform: rotate(2.5deg) scaleY(1.03); }} }}
  @keyframes op-blink {{ 0%,90%,100% {{ transform: scaleY(1); }} 95% {{ transform: scaleY(0.1); }} }}
  @keyframes op-extra {{ 0%,100% {{ transform: translateY(0); }} 50% {{ transform: translateY(-6px); }} }}
</style>
</head>
<body>
<h1>Octo Pet — Дизайн питомца (MD3 Expressive)</h1>
<p>6 состояний · Чистый вектор SVG · Палитра Octo Lavender (#8c84a9 / #ddd2e0 / #3e3854)</p>
<div class="grid">{"".join(cards_html)}</div>
</body>
</html>
"""
    (ROOT / "preview.html").write_text(html, encoding="utf-8")
    print(f"Generated 6 mood SVGs + 1024px PNGs + preview_sheet.png + preview.html in {ROOT}")


if __name__ == "__main__":
    build_all()
