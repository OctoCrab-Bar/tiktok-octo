"""Build Pack 2 (50 diverse MD3 Expressive white adaptive .tgs emojis: 51..100)."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PACK1_DIR = ROOT.parent / "telegram-md3-emoji-pack"
if str(PACK1_DIR) not in sys.path:
    sys.path.insert(0, str(PACK1_DIR))

from icons_51_75 import ICONS_51_75  # noqa: E402
from icons_76_100 import ICONS_75_100  # noqa: E402
from lottie_builder import lottie_to_svg_inner, save_tgs, validate_tgs  # noqa: E402

TGS_DIR = ROOT / "tgs"
ALL_ICONS = ICONS_51_75 + ICONS_75_100


def build_all() -> None:
    TGS_DIR.mkdir(parents=True, exist_ok=True)
    for old_tgs in TGS_DIR.glob("*.tgs"):
        old_tgs.unlink()

    sizes: list[int] = []
    all_errors: list[str] = []

    cols, rows = 10, 5
    cell = 200
    pad = 24
    sheet_w = cols * cell + pad * 2
    sheet_h = rows * cell + pad * 2
    svg_cells: list[str] = []

    for idx, (slug, builder, emoji) in enumerate(ALL_ICONS):
        doc = builder()
        out_path = TGS_DIR / f"{slug}.tgs"
        sz = save_tgs(doc, out_path)
        sizes.append(sz)

        errs = validate_tgs(out_path, require_white_adaptive=True)
        if errs:
            all_errors.append(f"{slug}: {', '.join(errs)}")

        c = idx % cols
        r = idx // cols
        x0 = pad + c * cell
        y0 = pad + r * cell
        scale = (cell - 40) / 512.0
        inner_svg = lottie_to_svg_inner(doc, frame=24.0)
        svg_cells.append(
            f'<g transform="translate({x0},{y0})">'
            f'<rect x="6" y="6" width="{cell - 12}" height="{cell - 12}" rx="28" fill="#232834" stroke="#31394a" stroke-width="2"/>'
            f'<g transform="translate(20,10) scale({scale:.5f})">{inner_svg}</g>'
            f'<text x="{cell/2:.1f}" y="{cell - 15}" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#c7d2e6">{slug[:16]}</text>'
            f"</g>"
        )

    sheet_svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{sheet_w}" height="{sheet_h}" viewBox="0 0 {sheet_w} {sheet_h}">'
        f'<rect width="{sheet_w}" height="{sheet_h}" fill="#171b24"/>'
        + "".join(svg_cells)
        + "</svg>"
    )
    svg_path = ROOT / "preview_grid.svg"
    png_path = ROOT / "preview_grid.png"
    svg_path.write_text(sheet_svg, encoding="utf-8")
    subprocess.run(["resvg", str(svg_path), str(png_path)], check=True)
    svg_path.unlink(missing_ok=True)

    items_json = json.dumps(
        [{"slug": slug, "emoji": emoji, "doc": builder()} for slug, builder, emoji in ALL_ICONS],
        separators=(",", ":"),
        ensure_ascii=False,
    )
    html = f"""<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<title>MD3 Expressive White Adaptive Telegram Emojis — Pack 2 (51–100)</title>
<style>
  body {{ margin:0; padding:28px; background:#14171f; color:#e5ecfa; font-family:system-ui,-apple-system,sans-serif; }}
  h1 {{ margin:0 0 6px; font-size:22px; }}
  p {{ margin:0 0 18px; color:#96a7c4; font-size:14px; }}
  .bar {{ display:flex; gap:10px; margin-bottom:20px; align-items:center; flex-wrap:wrap; }}
  button {{ border:1px solid #39445a; background:#232938; color:#e5ecfa; padding:8px 14px; border-radius:999px; cursor:pointer; font-size:13px; }}
  button:hover {{ background:#2d364a; }}
  .grid {{ display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:14px; }}
  .card {{ background:#1f2430; border:1px solid #2e3647; border-radius:26px; padding:14px 10px 12px; display:flex; flex-direction:column; align-items:center; }}
  .anim {{ width:112px; height:112px; }}
  .label {{ margin-top:8px; font-size:12px; color:#c8d4ea; text-align:center; }}
</style>
<script src="https://cdnjs.cloudflare.com/ajax/libs/lottie-web/5.12.2/lottie.min.js"></script>
</head>
<body>
<h1>MD3 Bold White Adaptive Telegram Emojis — Pack 2 (50)</h1>
<p>512×512 · 60 FPS · 2.0s seamless loop · Pure #FFFFFF adaptive (Telegram text_color ready)</p>
<div class="bar">
  <span style="font-size:13px;color:#96a7c4">Тест адаптивного оттенка:</span>
  <button onclick="setTint('#ffffff')">Белый (#FFF)</button>
  <button onclick="setTint('#9ac1fc')">Telegram Blue</button>
  <button onclick="setTint('#d0bcff')">MD3 Lavender</button>
  <button onclick="setTint('#8be0c8')">MD3 Mint</button>
  <button onclick="setTint('#efb8c8')">MD3 Rose</button>
</div>
<div class="grid" id="grid"></div>
<script>
const ITEMS = {items_json};
const grid = document.getElementById('grid');
for (const item of ITEMS) {{
  const card = document.createElement('div');
  card.className = 'card';
  const box = document.createElement('div');
  box.className = 'anim';
  const lbl = document.createElement('div');
  lbl.className = 'label';
  lbl.textContent = `${{item.emoji}} ${{item.slug}}`;
  card.append(box, lbl);
  grid.append(card);
  if (window.lottie) {{
    lottie.loadAnimation({{ container: box, renderer: 'svg', loop: true, autoplay: true, animationData: item.doc }});
  }}
}}
function setTint(hex) {{
  document.querySelectorAll('.anim svg [stroke]').forEach(el => el.setAttribute('stroke', hex));
  document.querySelectorAll('.anim svg [fill]:not([fill="none"])').forEach(el => el.setAttribute('fill', hex));
}}
</script>
</body>
</html>
"""
    (ROOT / "preview.html").write_text(html, encoding="utf-8")

    # Also write README table
    rows_md = "\n".join(
        f"| {slug[:3].rstrip('_')} | `{slug}.tgs` | {emoji} |" for slug, _b, emoji in ALL_ICONS
    )
    readme = f"""# MD3 Expressive Bold White Adaptive Emoji Pack 2 (50 штук: 51–100)

Второй набор из **50 зацикленных векторных анимированных эмодзи** разной тематики для Telegram (белые адаптивные `#FFFFFF`, жирный стиль Material Design 3 Expressive, `512×512`, `60 FPS`, `2.0` сек, `< 64 КБ`).

- Готовые `.tgs`: [`tgs/`](./tgs/)
- Сетка всех 50 иконок: [`preview_grid.png`](./preview_grid.png)
- Живой предпросмотр в браузере: [`preview.html`](./preview.html)
- Пересборка и валидация: `python3 build_pack2.py`

## Загрузка в `@Stickers`

`/newemojipack` → **Animated emoji** → ответить **Yes** на вопрос об адаптивном цвете текста (`text_color`) → загрузить файлы из `tgs/`.

## Список эмодзи (51–100)

| № | Файл | Эмодзи |
|---:|---|:---:|
{rows_md}
"""
    (ROOT / "README.md").write_text(readme, encoding="utf-8")

    print(f"Generated {len(ALL_ICONS)} white adaptive .tgs files in {TGS_DIR}")
    print(f"Size range: {min(sizes)} .. {max(sizes)} bytes (limit: 65536)")
    if all_errors:
        print("VALIDATION ERRORS:")
        for e in all_errors:
            print(" -", e)
        raise SystemExit(1)
    print("All 50 Pack-2 .tgs files passed strict Telegram + white-adaptive validation!")


if __name__ == "__main__":
    build_all()
