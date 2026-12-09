"""Export all 20 bold Material 3 Expressive icons to src/main/badge-icons.js with CSS-animated currentColor SVG."""

from __future__ import annotations

import json
import re
from pathlib import Path

from icons_20 import ICONS_20
from icons_21_50 import ICONS_21_50
from lottie_builder import lottie_to_svg_inner

ALL_ICONS = ICONS_20 + ICONS_21_50
ROOT = Path(__file__).resolve().parent
OUT_FILE = ROOT.parent / "src" / "main" / "badge-icons.js"

# Map layer/group animation roles to CSS classes evaluated in the page
ANIM_HINTS: dict[str, dict[str, str]] = {
    "01_code_brackets": {
        "base": "ob-rock",
        "LeftBracket": "ob-nudge-l",
        "RightBracket": "ob-nudge-r",
        "Slash": "ob-tilt-pop",
        "Sparkle": "ob-sparkle",
    },
    "02_terminal_window": {"base": "ob-rock", "Prompt": "ob-nudge-r", "Cursor": "ob-blink"},
    "03_bug_radar": {"base": "ob-float-tilt", "AntL": "ob-wiggle-l", "AntR": "ob-wiggle-r"},
    "04_gear_cog": {"base": "ob-spin-45", "CogInner": "ob-pulse"},
    "05_puzzle_module": {"base": "ob-squash-tilt", "Sparkle": "ob-sparkle"},
    "06_rocket_launch": {"base": "ob-float", "Flame": "ob-flame"},
    "07_terminal_bolt": {"base": "ob-squash-tilt", "Sp1": "ob-sparkle", "Sp2": "ob-sparkle-d"},
    "08_magic_wand": {"base": "ob-rock", "Sp1": "ob-sparkle", "Sp2": "ob-sparkle-d"},
    "09_heart_pulse": {"base": "ob-heartbeat", "Sparkle": "ob-sparkle"},
    "10_fire_streak": {"base": "ob-rock", "FlameInner": "ob-pulse", "Ember": "ob-ember"},
    "11_star_shine": {"base": "ob-squash-tilt", "Sp1": "ob-sparkle", "Sp2": "ob-sparkle-d"},
    "12_sparkle_burst": {"BigSparkle": "ob-pulse", "TopSparkle": "ob-sparkle", "BotSparkle": "ob-sparkle-d"},
    "13_thumbs_up": {"base": "ob-bounce-tilt", "Sp": "ob-sparkle"},
    "14_shield_check": {"base": "ob-rock", "Check": "ob-pulse"},
    "15_check_pill": {"Scallop": "ob-spin-36", "Check": "ob-pulse"},
    "16_alert_triangle": {"base": "ob-alert", "ExclDot": "ob-bounce"},
    "17_bell_notify": {"base": "ob-bell", "Clapper": "ob-nudge-l", "WaveL": "ob-wave", "WaveR": "ob-wave"},
    "18_chat_typing": {"base": "ob-rock", "Dot0": "ob-dot0", "Dot1": "ob-dot1", "Dot2": "ob-dot2"},
    "19_megaphone_news": {"base": "ob-bounce-tilt", "Wave1": "ob-wave", "Wave2": "ob-wave-d"},
    "20_handshake_collab": {"ArmL": "ob-nudge-r", "ArmR": "ob-nudge-l", "Clasp": "ob-bounce", "CollabSp": "ob-sparkle"},
    "21_cpu_chip": {"base": "ob-rock", "Core": "ob-pulse"},
    "22_git_branch": {"base": "ob-rock", "N3": "ob-pulse", "Pulse": "ob-dot0"},
    "23_wrench_build": {"Wrench": "ob-rock", "Nut": "ob-spin-36"},
    "24_terminal_display": {"base": "ob-rock", "Line": "ob-blink", "Sp": "ob-sparkle"},
    "25_database_stack": {"base": "ob-rock", "Tier2": "ob-dot0", "Tier1": "ob-dot1"},
    "26_cloud_sync": {"base": "ob-float", "UpArrow": "ob-bounce"},
    "27_key_access": {"base": "ob-rock", "Glint": "ob-sparkle"},
    "28_lock_secure": {"Shackle": "ob-bounce", "LockBody": "ob-pulse"},
    "29_palette_brush": {"base": "ob-rock", "Paint0": "ob-dot0", "Paint1": "ob-dot1", "Paint2": "ob-dot2"},
    "30_layers_stack": {"Card2": "ob-dot0", "Card1": "ob-dot1"},
    "31_eye_preview": {"base": "ob-rock", "Pupil": "ob-nudge-r"},
    "32_camera_snap": {"base": "ob-squash-tilt", "Lens": "ob-pulse", "Flash": "ob-sparkle"},
    "33_play_capsule": {"base": "ob-rock", "PlayTri": "ob-pulse"},
    "34_music_note": {"base": "ob-bounce-tilt"},
    "35_sliders_tune": {"Knob0": "ob-nudge-r", "Knob1": "ob-nudge-l", "Knob2": "ob-nudge-r"},
    "36_crown_pro": {"base": "ob-float-tilt", "GemC": "ob-pulse"},
    "37_gem_diamond": {"base": "ob-rock", "Glint": "ob-sparkle"},
    "38_trophy_winner": {"base": "ob-float-tilt", "Sp": "ob-sparkle"},
    "39_medal_award": {"base": "ob-bell", "MedalStar": "ob-pulse"},
    "40_party_popper": {"Cone": "ob-nudge-l", "Sp": "ob-sparkle"},
    "41_clap_hands": {"HandL": "ob-nudge-r", "HandR": "ob-nudge-l"},
    "42_smile_wink": {"base": "ob-rock", "EyeR": "ob-blink"},
    "43_people_team": {"base": "ob-rock", "Head2": "ob-dot1"},
    "44_paper_plane": {"base": "ob-float-tilt", "Trail": "ob-blink"},
    "45_globe_web": {"base": "ob-rock", "Meridian": "ob-pulse"},
    "46_link_chain": {"LinkL": "ob-nudge-l", "LinkR": "ob-nudge-r"},
    "47_book_docs": {"base": "ob-rock", "Ribbon": "ob-dot0"},
    "48_folder_pack": {"base": "ob-rock", "Card": "ob-bounce"},
    "49_hourglass_soon": {"base": "ob-spin-180", "Sand": "ob-pulse"},
    "50_coffee_chill": {"base": "ob-rock", "Steam1": "ob-ember", "Steam2": "ob-ember"},
}

ALIASES = {
    "code": "01_code_brackets",
    "terminal": "02_terminal_window",
    "bug": "03_bug_radar",
    "gear": "04_gear_cog",
    "puzzle": "05_puzzle_module",
    "rocket": "06_rocket_launch",
    "bolt": "07_terminal_bolt",
    "wand": "08_magic_wand",
    "heart": "09_heart_pulse",
    "fire": "10_fire_streak",
    "star": "11_star_shine",
    "sparkles": "12_sparkle_burst",
    "thumbs-up": "13_thumbs_up",
    "shield": "14_shield_check",
    "check": "15_check_pill",
    "alert": "16_alert_triangle",
    "bell": "17_bell_notify",
    "chat": "18_chat_typing",
    "megaphone": "19_megaphone_news",
    "handshake": "20_handshake_collab",
    "cpu": "21_cpu_chip",
    "git": "22_git_branch",
    "wrench": "23_wrench_build",
    "display": "24_terminal_display",
    "database": "25_database_stack",
    "cloud": "26_cloud_sync",
    "key": "27_key_access",
    "lock": "28_lock_secure",
    "palette": "29_palette_brush",
    "layers": "30_layers_stack",
    "eye": "31_eye_preview",
    "camera": "32_camera_snap",
    "play": "33_play_capsule",
    "music": "34_music_note",
    "sliders": "35_sliders_tune",
    "crown": "36_crown_pro",
    "gem": "37_gem_diamond",
    "trophy": "38_trophy_winner",
    "medal": "39_medal_award",
    "party": "40_party_popper",
    "clap": "41_clap_hands",
    "wink": "42_smile_wink",
    "team": "43_people_team",
    "plane": "44_paper_plane",
    "globe": "45_globe_web",
    "link": "46_link_chain",
    "book": "47_book_docs",
    "folder": "48_folder_pack",
    "hourglass": "49_hourglass_soon",
    "coffee": "50_coffee_chill",
}


def _recolor_current(svg_inner: str) -> str:
    # Convert white hex strokes/fills to currentColor while keeping opacities clean
    svg_inner = re.sub(r'stroke="#ffffff"', 'stroke="currentColor"', svg_inner, flags=re.I)
    svg_inner = re.sub(r'fill="#ffffff"', 'fill="currentColor"', svg_inner, flags=re.I)
    # Clean redundant zero translates and opacity="1.00"
    svg_inner = svg_inner.replace(' opacity="1.00"', "")
    return svg_inner


def _wrap_group_classes(doc: dict, slug: str) -> str:
    """Render frame-0 SVG and inject CSS classes on named groups/base layer."""
    # Evaluate at frame=0 for resting pose so CSS keyframes animate cleanly from rest
    svg_inner = _recolor_current(lottie_to_svg_inner(doc, frame=0.0))
    hints = ANIM_HINTS.get(slug, {})
    base_cls = hints.get("base", "")

    # For simple, clean CSS transforms centered on the icon, wrap inner SVG with base class
    # and attach per-group classes when present via group names
    # Note: lottie_to_svg_inner flattens groups in layer order; let's render groups explicitly
    # from the doc layers at frame 0 with data-g classes so sub-parts animate independently!
    from lottie_builder import _eval_prop, _path_to_svg_d, _tr_svg, circle_path, pill_rect_path

    def render_items_with_cls(items: list[dict], cls_name: str = "") -> str:
        paths = []
        stroke = None
        fill = None
        tr_item = None
        subgroups = []
        for it in items:
            ty = it["ty"]
            if ty == "gr":
                g_name = it.get("nm", "")
                sub_cls = hints.get(g_name, "")
                subgroups.append(render_items_with_cls(it["it"], sub_cls))
            elif ty == "sh":
                ev = _eval_prop(it["ks"], 0.0)
                p_obj = ev[0] if isinstance(ev, list) else ev
                paths.append(_path_to_svg_d(p_obj))
            elif ty == "rc":
                sz = _eval_prop(it["s"], 0.0)
                ps = _eval_prop(it["p"], 0.0)
                rd = _eval_prop(it["r"], 0.0)
                rd_v = rd[0] if isinstance(rd, list) else rd
                paths.append(_path_to_svg_d(pill_rect_path(ps[0], ps[1], sz[0], sz[1], rd_v)))
            elif ty == "el":
                sz = _eval_prop(it["s"], 0.0)
                ps = _eval_prop(it["p"], 0.0)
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
                fo = _eval_prop(fill["o"], 0.0)
                fo_v = (fo[0] if isinstance(fo, list) else fo) / 100.0
                fill_attr = f'fill="currentColor" fill-opacity="{fo_v:.2f}"'
            stroke_attr = ""
            if stroke:
                so = _eval_prop(stroke["o"], 0.0)
                sw = _eval_prop(stroke["w"], 0.0)
                so_v = (so[0] if isinstance(so, list) else so) / 100.0
                sw_v = sw[0] if isinstance(sw, list) else sw
                op_part = f' stroke-opacity="{so_v:.2f}"' if so_v < 0.99 else ""
                stroke_attr = (
                    f'stroke="currentColor"{op_part} '
                    f'stroke-width="{sw_v:.1f}" stroke-linecap="round" stroke-linejoin="round"'
                )
            out.append(f'<path d="{d_all}" {fill_attr} {stroke_attr}/>')
        inner = "".join(out)
        if tr_item:
            t, o_val = _tr_svg(tr_item, 0.0)
            tr_attrs = []
            if t and t != "translate(0.00,0.00) rotate(0.00) scale(1.0000,1.0000) translate(-0.00,-0.00)":
                tr_attrs.append(f'transform="{t}"')
            if o_val < 0.99 and cls_name not in ("ob-sparkle", "ob-sparkle-d", "ob-wave", "ob-wave-d", "ob-ember"):
                tr_attrs.append(f'opacity="{o_val:.2f}"')
            if tr_attrs:
                inner = f'<g {" ".join(tr_attrs)}>{inner}</g>'
        if cls_name:
            return f'<g class="{cls_name}">{inner}</g>'
        return inner

    chunks = []
    for layer in reversed(doc["layers"]):
        if layer.get("ty") != 4:
            continue
        t, _ = _tr_svg(layer["ks"], 0.0)
        inner = render_items_with_cls(layer.get("shapes", []), "")
        if t and t != "translate(0.00,0.00) rotate(0.00) scale(1.0000,1.0000) translate(-0.00,-0.00)":
            inner = f'<g transform="{t}">{inner}</g>'
        if base_cls:
            inner = f'<g class="{base_cls}">{inner}</g>'
        chunks.append(inner)

    return (
        '<svg viewBox="64 64 384 384" fill="none" aria-hidden="true">'
        + "".join(chunks)
        + "</svg>"
    )


def main() -> None:
    icons = {}
    for slug, builder, _emoji in ALL_ICONS:
        doc = builder()
        icons[slug] = _wrap_group_classes(doc, slug)

    js = (
        "'use strict';\n\n"
        "/**\n"
        " * Встроенные анимированные векторные иконки MD3 Expressive для бейджей у ников.\n"
        " * Сгенерировано из telegram-md3-emoji-pack (currentColor + CSS-анимации).\n"
        " */\n\n"
        f"const BADGE_ICONS = {json.dumps(icons, indent=2, ensure_ascii=False)};\n\n"
        f"const BADGE_ALIASES = {json.dumps(ALIASES, indent=2, ensure_ascii=False)};\n\n"
        "function resolveIconId(raw) {\n"
        "  const key = String(raw || '').trim().toLowerCase();\n"
        "  if (BADGE_ICONS[key]) return key;\n"
        "  if (BADGE_ALIASES[key]) return BADGE_ALIASES[key];\n"
        "  return '01_code_brackets';\n"
        "}\n\n"
        "function getBadgeSvg(raw) {\n"
        "  return BADGE_ICONS[resolveIconId(raw)] || BADGE_ICONS['01_code_brackets'];\n"
        "}\n\n"
        "module.exports = { BADGE_ICONS, BADGE_ALIASES, resolveIconId, getBadgeSvg };\n"
    )
    OUT_FILE.write_text(js, encoding="utf-8")
    print(f"Wrote {len(icons)} animated SVG icons to {OUT_FILE} ({len(js)} bytes)")


if __name__ == "__main__":
    main()
