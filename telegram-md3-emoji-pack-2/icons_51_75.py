"""Pack 2 (51..75): Gaming, Weather/Space, and Food in bold white adaptive MD3 Expressive style."""

from __future__ import annotations

import math
import sys
from pathlib import Path
from typing import Any

PACK1_DIR = Path(__file__).resolve().parent.parent / "telegram-md3-emoji-pack"
if str(PACK1_DIR) not in sys.path:
    sys.path.insert(0, str(PACK1_DIR))

from icon_helpers import (  # noqa: E402
    CENTER,
    EASE_EXP_ACCEL,
    EASE_EXP_DECEL,
    EASE_LINEAR,
    EASE_SMOOTH,
    TOTAL_FRAMES,
    WHITE,
    anim_1d,
    anim_nd,
    arc_path,
    bezier_path,
    bob_pos,
    bounce_pos,
    circle_path,
    dot_group,
    layer_shape,
    line_path,
    pill_rect_path,
    rock_1d,
    rounded_poly,
    scallop_path,
    sh_item,
    shape_fill,
    shape_group,
    shape_stroke,
    sparkle_group,
    spring_1d,
    squash_scale,
    squircle_path,
    wrap_base_layer,
)
from lottie_builder import make_tgs_doc  # noqa: E402


# ---------------------------------------------------------------------------
# 51..58: Gaming & Esports
# ---------------------------------------------------------------------------

def icon_51_gamepad() -> dict[str, Any]:
    body_pts = [(116, 224), (176, 174), (336, 174), (396, 224), (406, 336), (344, 354), (300, 304), (212, 304), (168, 354), (106, 336)]
    body = shape_group("PadBody", [sh_item(rounded_poly(body_pts, [44, 32, 32, 44, 34, 24, 18, 18, 24, 34], closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    dpad = shape_group("DPad", [sh_item(line_path(168, 244, 218, 244)), sh_item(line_path(193, 219, 193, 269)), shape_stroke(WHITE, 26)])
    b1 = dot_group("BtnA", 316, 226, 14, WHITE, s=squash_scale(t0=0))
    b2 = dot_group("BtnB", 344, 256, 14, WHITE, s=squash_scale(t0=18))
    return make_tgs_doc("51_gamepad", wrap_base_layer("Gamepad", [b1, b2, dpad, body], tilt=-7, rock_amp=6))


def icon_52_dice_roll() -> dict[str, Any]:
    cube = shape_group("Die", [sh_item(squircle_path(256, 256, 140, 140, 0.72)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    pips = [
        dot_group("Pip1", 204, 204, 18, WHITE),
        dot_group("Pip2", 308, 204, 18, WHITE),
        dot_group("Pip3", 256, 256, 20, WHITE, s=squash_scale(t0=10)),
        dot_group("Pip4", 204, 308, 18, WHITE),
        dot_group("Pip5", 308, 308, 18, WHITE),
    ]
    return make_tgs_doc("52_dice_roll", wrap_base_layer("Dice", [*pips, cube], tilt=-10, rock_amp=12, bob_dy=-10))


def icon_53_sword_clash() -> dict[str, Any]:
    sw1 = shape_group("Sword1", [sh_item(line_path(132, 380, 380, 132)), sh_item(line_path(158, 294, 218, 354)), shape_stroke(WHITE, 34)], p=(256, 256), a=(256, 256), r=spring_1d(0, 10, t0=6, t_peak=24, t_under=46, t_settle=74))
    sw2 = shape_group("Sword2", [sh_item(line_path(380, 380, 132, 132)), sh_item(line_path(354, 294, 294, 354)), shape_stroke(WHITE, 34)], p=(256, 256), a=(256, 256), r=spring_1d(0, -10, t0=6, t_peak=24, t_under=46, t_settle=74))
    sp = sparkle_group("ClashSp", 256, 154, 28, t_start=12, t_peak=32, t_end=76, color=WHITE)
    return make_tgs_doc("53_sword_clash", [layer_shape(1, "Swords", [sp, sw1, sw2], p=(256, 256), a=(256, 256))])


def icon_54_headset_mic() -> dict[str, Any]:
    band = shape_group("Band", [sh_item(arc_path(256, 258, 140, 180, 360)), shape_stroke(WHITE, 36)])
    cup_l = shape_group("CupL", [sh_item(pill_rect_path(128, 292, 56, 114, 26)), shape_fill(WHITE, 22), shape_stroke(WHITE, 34)])
    cup_r = shape_group("CupR", [sh_item(pill_rect_path(384, 292, 56, 114, 26)), shape_fill(WHITE, 22), shape_stroke(WHITE, 34)])
    return make_tgs_doc("54_headset_mic", wrap_base_layer("Headset", [cup_l, cup_r, band], tilt=-5, rock_amp=5, squash=True))


def icon_55_ghost_arcade() -> dict[str, Any]:
    pts = [(146, 366), (146, 232), (256, 116), (366, 232), (366, 366), (318, 336), (282, 376), (256, 336), (230, 376), (194, 336)]
    body = shape_group("GhostBody", [sh_item(rounded_poly(pts, [16, 48, 86, 48, 16, 12, 12, 12, 12, 12], closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    el = dot_group("EyeL", 218, 236, 18, WHITE)
    er = dot_group("EyeR", 294, 236, 18, WHITE)
    return make_tgs_doc("55_ghost_arcade", wrap_base_layer("Ghost", [el, er, body], tilt=0, rock_amp=6, bob_dy=-16))


def icon_56_joystick() -> dict[str, Any]:
    base = shape_group("Base", [sh_item(pill_rect_path(256, 346, 268, 88, 32)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    stick = shape_group("Stick", [sh_item(line_path(256, 302, 256, 178)), shape_stroke(WHITE, 34)], p=(256, 302), a=(256, 302), r=rock_1d(14))
    knob = dot_group("Knob", 256, 166, 42, WHITE, p=bob_pos(0, 0, dx=26, dy=0, phase=0, dim3=False))
    btn = dot_group("FireBtn", 336, 346, 15, WHITE, s=squash_scale(t0=14))
    return make_tgs_doc("56_joystick", [layer_shape(1, "Joystick", [btn, knob, stick, base], p=(256, 256), a=(256, 256), r=-5)])


def icon_57_skull_gg() -> dict[str, Any]:
    head = shape_group("Skull", [sh_item(rounded_poly([(144, 224), (256, 114), (368, 224), (344, 316), (318, 376), (194, 376), (168, 316)], [42, 76, 42, 24, 22, 22, 24], closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    el = dot_group("EyeL", 210, 244, 24, WHITE)
    er = dot_group("EyeR", 302, 244, 24, WHITE)
    teeth = shape_group("Teeth", [sh_item(line_path(232, 342, 232, 374)), sh_item(line_path(280, 342, 280, 374)), shape_stroke(WHITE, 26)])
    return make_tgs_doc("57_skull_gg", wrap_base_layer("Skull", [teeth, el, er, head], tilt=-6, rock_amp=6, bob_dy=-10))


def icon_58_bomb_boom() -> dict[str, Any]:
    orb = shape_group("BombOrb", [sh_item(circle_path(236, 286, 122)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    fuse = shape_group("Fuse", [sh_item(bezier_path([(312, 194), (368, 138)], [(-12, 28), (0, 0)], [(18, -32), (0, 0)], closed=False)), shape_stroke(WHITE, 30)])
    sp = sparkle_group("FuseSp", 378, 130, 32, t_start=0, t_peak=30, t_end=90, color=WHITE)
    return make_tgs_doc("58_bomb_boom", wrap_base_layer("Bomb", [sp, fuse, orb], tilt=-6, rock_amp=5, squash=True))


# ---------------------------------------------------------------------------
# 59..66: Weather, Nature & Space
# ---------------------------------------------------------------------------

def icon_59_sun_rays() -> dict[str, Any]:
    core = shape_group("SunCore", [sh_item(circle_path(256, 256, 86)), shape_fill(WHITE, 20), shape_stroke(WHITE, 38)])
    rays = []
    for i in range(8):
        ang = i * math.pi / 4.0
        x1, y1 = 256 + 132 * math.cos(ang), 256 + 132 * math.sin(ang)
        x2, y2 = 256 + 166 * math.cos(ang), 256 + 166 * math.sin(ang)
        rays.append(shape_group(f"Ray{i}", [sh_item(line_path(x1, y1, x2, y2)), shape_stroke(WHITE, 32)]))
    rot = anim_1d([(0, 0, EASE_LINEAR), (120, 45, None)])
    return make_tgs_doc("59_sun_rays", [layer_shape(1, "Sun", [*rays, core], p=(256, 256), a=(256, 256), r=rot)])


def icon_60_moon_crescent() -> dict[str, Any]:
    moon = bezier_path(
        [(304, 122), (126, 256), (304, 390), (242, 256)],
        [(72, 26), (0, -86), (-72, 26), (0, 74)],
        [(-96, 12), (0, 86), (-18, -46), (0, -74)],
        closed=True,
    )
    m_grp = shape_group("Moon", [sh_item(moon), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)])
    sp = sparkle_group("MoonStar", 358, 174, 28, t_start=10, t_peak=36, t_end=84, color=WHITE)
    return make_tgs_doc("60_moon_crescent", wrap_base_layer("MoonLayer", [sp, m_grp], tilt=-8, rock_amp=7))


def icon_61_rainbow_arc() -> dict[str, Any]:
    arcs = []
    for idx, (r, ph) in enumerate([(154, 0), (108, 15), (62, 30)]):
        op = anim_1d([(0, 100, EASE_SMOOTH), (ph + 30 if ph < 60 else 60, 45, EASE_SMOOTH), (120, 100, None)])
        arcs.append(shape_group(f"Arc{idx}", [sh_item(arc_path(256, 336, r, 185, 355)), shape_stroke(WHITE, 30)], o=op))
    return make_tgs_doc("61_rainbow_arc", wrap_base_layer("Rainbow", arcs, tilt=-4, rock_amp=4))


def icon_62_snowflake() -> dict[str, Any]:
    arms = []
    for i in range(6):
        ang = i * math.pi / 3.0
        ca, sa = math.cos(ang), math.sin(ang)
        x2, y2 = 256 + 150 * ca, 256 + 150 * sa
        arms.append(shape_group(f"Stem{i}", [sh_item(line_path(256, 256, x2, y2)), shape_stroke(WHITE, 30)]))
        mx, my = 256 + 98 * ca, 256 + 98 * sa
        a1, a2 = ang + 0.65, ang - 0.65
        arms.append(shape_group(f"Twig{i}", [sh_item(rounded_poly([(mx + 40 * math.cos(a1), my + 40 * math.sin(a1)), (mx, my), (mx + 40 * math.cos(a2), my + 40 * math.sin(a2))], 6, closed=False)), shape_stroke(WHITE, 26)]))
    rot = anim_1d([(0, 0, EASE_LINEAR), (120, 60, None)])
    return make_tgs_doc("62_snowflake", [layer_shape(1, "Snowflake", arms, p=(256, 256), a=(256, 256), r=rot)])


def icon_63_rain_cloud() -> dict[str, Any]:
    cloud = shape_group("Cloud", [sh_item(rounded_poly([(146, 286), (112, 246), (138, 182), (196, 130), (284, 118), (350, 170), (398, 216), (376, 286)], 40, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    drops = []
    for idx, (dx, ph) in enumerate([(186, 0), (256, 18), (326, 36)]):
        p_anim = anim_nd([(0, [0, 0], EASE_EXP_ACCEL), (60, [0, 56], EASE_LINEAR), (120, [0, 0], None)], is_spatial=True)
        op_anim = anim_1d([(0, 0, EASE_EXP_DECEL), (22, 100, EASE_LINEAR), (58, 0, EASE_LINEAR), (120, 0, None)])
        drops.append(shape_group(f"Drop{idx}", [sh_item(line_path(dx, 324, dx - 14, 360)), shape_stroke(WHITE, 28)], p=p_anim, o=op_anim))
    return make_tgs_doc("63_rain_cloud", wrap_base_layer("Rain", [*drops, cloud], tilt=-4, rock_amp=3.5))


def icon_64_leaf_eco() -> dict[str, Any]:
    leaf = bezier_path(
        [(132, 372), (210, 198), (382, 128), (306, 302)],
        [(-28, 72), (-52, 48), (74, -22), (52, -48)],
        [(72, -28), (48, -52), (-22, 74), (-48, 52)],
        closed=True,
    )
    l_grp = shape_group("Leaf", [sh_item(leaf), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)])
    vein = shape_group("Vein", [sh_item(line_path(122, 382, 282, 224)), shape_stroke(WHITE, 30)])
    return make_tgs_doc("64_leaf_eco", wrap_base_layer("LeafLayer", [vein, l_grp], tilt=0, rock_amp=7))


def icon_65_planet_saturn() -> dict[str, Any]:
    planet = shape_group("Planet", [sh_item(circle_path(256, 256, 102)), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)])
    ring = shape_group("Ring", [sh_item(circle_path(256, 256, 174, 52)), shape_stroke(WHITE, 28)], p=(256, 256), a=(256, 256), r=rock_1d(6, center=-22))
    sp = sparkle_group("OrbStar", 374, 140, 22, t_start=12, t_peak=38, t_end=84, color=WHITE)
    return make_tgs_doc("65_planet_saturn", [layer_shape(1, "Saturn", [sp, ring, planet], p=(256, 256), a=(256, 256), s=squash_scale())])


def icon_66_tornado_spin() -> dict[str, Any]:
    lines = []
    specs = [(146, 126, 386, 0), (216, 146, 366, 14), (286, 184, 328, 28), (356, 224, 288, 42)]
    for idx, (y, x1, x2, ph) in enumerate(specs):
        p = bob_pos(0, 0, dx=22 if idx % 2 == 0 else -22, dy=0, phase=ph, dim3=False)
        lines.append(shape_group(f"Wind{idx}", [sh_item(line_path(x1, y, x2, y)), shape_stroke(WHITE, 34)], p=p))
    return make_tgs_doc("66_tornado_spin", wrap_base_layer("Tornado", lines, tilt=-6, rock_amp=4))


# ---------------------------------------------------------------------------
# 67..74: Food & Drinks
# ---------------------------------------------------------------------------

def icon_67_pizza_slice() -> dict[str, Any]:
    crust = shape_group("Crust", [sh_item(arc_path(256, 378, 232, 238, 302)), shape_stroke(WHITE, 38)])
    slice_g = shape_group("Slice", [sh_item(rounded_poly([(136, 166), (376, 166), (256, 384)], 22, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 34)])
    p1 = dot_group("Pep1", 232, 228, 18, WHITE, s=squash_scale(t0=0))
    p2 = dot_group("Pep2", 292, 244, 16, WHITE, s=squash_scale(t0=16))
    p3 = dot_group("Pep3", 254, 302, 16, WHITE, s=squash_scale(t0=32))
    return make_tgs_doc("67_pizza_slice", wrap_base_layer("Pizza", [p1, p2, p3, slice_g, crust], tilt=-10, rock_amp=6))


def icon_68_burger() -> dict[str, Any]:
    top_bun = shape_group("TopBun", [sh_item(rounded_poly([(128, 226), (146, 142), (366, 142), (384, 226)], [20, 62, 62, 20], closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 34)], p=bounce_pos(0, 0, dx=0, dy=-14, t0=0, t_peak=22, t_under=46, t_settle=74, dim3=False))
    patty = shape_group("Patty", [sh_item(pill_rect_path(256, 276, 268, 46, 23)), shape_fill(WHITE, 28), shape_stroke(WHITE, 30)])
    bot_bun = shape_group("BotBun", [sh_item(pill_rect_path(256, 346, 256, 58, 24)), shape_fill(WHITE, 20), shape_stroke(WHITE, 34)])
    return make_tgs_doc("68_burger", wrap_base_layer("Burger", [bot_bun, patty, top_bun], tilt=-5, rock_amp=4))


def icon_69_donut_sweet() -> dict[str, Any]:
    outer = shape_group("DonutOuter", [sh_item(circle_path(256, 256, 148)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    hole = shape_group("DonutHole", [sh_item(circle_path(256, 256, 46)), shape_stroke(WHITE, 32)])
    sp1 = dot_group("Spr1", 184, 184, 13, WHITE, s=squash_scale(t0=0))
    sp2 = dot_group("Spr2", 328, 194, 13, WHITE, s=squash_scale(t0=16))
    sp3 = dot_group("Spr3", 294, 336, 13, WHITE, s=squash_scale(t0=32))
    return make_tgs_doc("69_donut_sweet", wrap_base_layer("Donut", [sp1, sp2, sp3, hole, outer], tilt=-8, rock_amp=8))


def icon_70_cake_bday() -> dict[str, Any]:
    base = shape_group("CakeBase", [sh_item(pill_rect_path(256, 316, 260, 126, 28)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    icing = shape_group("Icing", [sh_item(rounded_poly([(136, 294), (176, 324), (216, 294), (256, 324), (296, 294), (336, 324), (376, 294)], 16, closed=False)), shape_stroke(WHITE, 28)])
    candle = shape_group("Candle", [sh_item(line_path(256, 246, 256, 190)), shape_stroke(WHITE, 30)])
    flame = shape_group("Flame", [sh_item(circle_path(256, 142, 22, 30)), shape_fill(WHITE, 34), shape_stroke(WHITE, 22)], p=(256, 142), a=(256, 142), s=squash_scale(sx_sq=114, sy_sq=88, sx_st=90, sy_st=114))
    return make_tgs_doc("70_cake_bday", wrap_base_layer("Cake", [flame, candle, icing, base], tilt=-5, rock_amp=4))


def icon_71_ice_cream() -> dict[str, Any]:
    cone = shape_group("Cone", [sh_item(rounded_poly([(176, 236), (336, 236), (256, 396)], 18, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    scoop = shape_group("Scoop", [sh_item(circle_path(256, 178, 86)), shape_fill(WHITE, 22), shape_stroke(WHITE, 36)])
    return make_tgs_doc("71_ice_cream", wrap_base_layer("IceCream", [cone, scoop], tilt=-10, rock_amp=7))


def icon_72_cocktail_party() -> dict[str, Any]:
    glass = shape_group("Glass", [sh_item(rounded_poly([(144, 160), (368, 160), (256, 290)], 16, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    stem = shape_group("Stem", [sh_item(line_path(256, 292, 256, 376)), sh_item(line_path(188, 382, 324, 382)), shape_stroke(WHITE, 34)])
    straw = shape_group("Straw", [sh_item(rounded_poly([(278, 220), (324, 114), (362, 114)], 8, closed=False)), shape_stroke(WHITE, 26)])
    bub = dot_group("Bubble", 224, 198, 14, WHITE, p=bob_pos(0, 0, dy=-16, dim3=False))
    return make_tgs_doc("72_cocktail_party", wrap_base_layer("Cocktail", [bub, straw, stem, glass], tilt=-8, rock_amp=6))


def icon_73_apple_fresh() -> dict[str, Any]:
    apple = shape_group("Apple", [sh_item(squircle_path(256, 274, 130, 116, 0.78)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    stem = shape_group("Stem", [sh_item(bezier_path([(256, 166), (296, 114)], [(0, 0), (-14, 18)], [(6, -34), (0, 0)], closed=False)), shape_stroke(WHITE, 30)])
    return make_tgs_doc("73_apple_fresh", wrap_base_layer("AppleLayer", [stem, apple], tilt=-8, rock_amp=6))


def icon_74_cookie_bite() -> dict[str, Any]:
    cookie = shape_group("Cookie", [sh_item(scallop_path(256, 256, 144, 14, lobes=8)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    c1 = dot_group("Chip1", 212, 208, 18, WHITE)
    c2 = dot_group("Chip2", 304, 232, 16, WHITE)
    c3 = dot_group("Chip3", 236, 304, 17, WHITE)
    rot = anim_1d([(0, 0, EASE_LINEAR), (120, 45, None)])
    return make_tgs_doc("74_cookie_bite", [layer_shape(1, "CookieLayer", [c1, c2, c3, cookie], p=(256, 256), a=(256, 256), r=rot)])


ICONS_51_75 = [
    ("51_gamepad", icon_51_gamepad, "🎮"),
    ("52_dice_roll", icon_52_dice_roll, "🎲"),
    ("53_sword_clash", icon_53_sword_clash, "⚔️"),
    ("54_headset_mic", icon_54_headset_mic, "🎧"),
    ("55_ghost_arcade", icon_55_ghost_arcade, "👻"),
    ("56_joystick", icon_56_joystick, "🕹️"),
    ("57_skull_gg", icon_57_skull_gg, "💀"),
    ("58_bomb_boom", icon_58_bomb_boom, "💣"),
    ("59_sun_rays", icon_59_sun_rays, "☀️"),
    ("60_moon_crescent", icon_60_moon_crescent, "🌙"),
    ("61_rainbow_arc", icon_61_rainbow_arc, "🌈"),
    ("62_snowflake", icon_62_snowflake, "❄️"),
    ("63_rain_cloud", icon_63_rain_cloud, "🌧️"),
    ("64_leaf_eco", icon_64_leaf_eco, "🍃"),
    ("65_planet_saturn", icon_65_planet_saturn, "🪐"),
    ("66_tornado_spin", icon_66_tornado_spin, "🌪️"),
    ("67_pizza_slice", icon_67_pizza_slice, "🍕"),
    ("68_burger", icon_68_burger, "🍔"),
    ("69_donut_sweet", icon_69_donut_sweet, "🍩"),
    ("70_cake_bday", icon_70_cake_bday, "🎂"),
    ("71_ice_cream", icon_71_ice_cream, "🍦"),
    ("72_cocktail_party", icon_72_cocktail_party, "🍹"),
    ("73_apple_fresh", icon_73_apple_fresh, "🍎"),
    ("74_cookie_bite", icon_74_cookie_bite, "🍪"),
]
