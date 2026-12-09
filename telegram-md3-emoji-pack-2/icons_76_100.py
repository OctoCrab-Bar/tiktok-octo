"""Pack 2 (75..100): Emotions, Travel, Productivity, Animals & Fun in bold white adaptive MD3 style."""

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
    heart_path,
    layer_shape,
    line_path,
    pill_rect_path,
    pulse_ring_group,
    rock_1d,
    rounded_poly,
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
# 75..82: Emotions, Gestures & Love
# ---------------------------------------------------------------------------

def icon_75_laugh_xd() -> dict[str, Any]:
    face = shape_group("Face", [sh_item(squircle_path(256, 256, 150, 150, 0.76)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    el = shape_group("EyeL", [sh_item(rounded_poly([(180, 212), (218, 232), (180, 252)], 6, closed=False)), shape_stroke(WHITE, 26)])
    er = shape_group("EyeR", [sh_item(rounded_poly([(332, 212), (294, 232), (332, 252)], 6, closed=False)), shape_stroke(WHITE, 26)])
    mouth = shape_group("Mouth", [sh_item(rounded_poly([(188, 286), (324, 286), (256, 352)], [14, 14, 48], closed=True)), shape_fill(WHITE, 28), shape_stroke(WHITE, 28)])
    return make_tgs_doc("75_laugh_xd", wrap_base_layer("LaughXD", [mouth, el, er, face], tilt=-6, rock_amp=6, bob_dy=-12))


def icon_76_heart_eyes() -> dict[str, Any]:
    face = shape_group("Face", [sh_item(squircle_path(256, 256, 150, 150, 0.76)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    hl = shape_group("HeartL", [sh_item(heart_path(200, 224, 0.28)), shape_fill(WHITE, 100)], p=(200, 224), a=(200, 224), s=squash_scale(t0=0))
    hr = shape_group("HeartR", [sh_item(heart_path(312, 224, 0.28)), shape_fill(WHITE, 100)], p=(312, 224), a=(312, 224), s=squash_scale(t0=10))
    smile = shape_group("Smile", [sh_item(arc_path(256, 268, 66, 22, 158)), shape_stroke(WHITE, 32)])
    return make_tgs_doc("76_heart_eyes", wrap_base_layer("HeartEyes", [smile, hl, hr, face], tilt=-6, rock_amp=5))


def icon_77_cool_shades() -> dict[str, Any]:
    face = shape_group("Face", [sh_item(squircle_path(256, 256, 150, 150, 0.76)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    shades_p = bounce_pos(0, 0, dx=0, dy=-14, t0=8, t_peak=26, t_under=48, t_settle=74, dim3=False)
    shades = shape_group(
        "Shades",
        [
            sh_item(pill_rect_path(200, 230, 82, 54, 18)),
            sh_item(pill_rect_path(312, 230, 82, 54, 18)),
            sh_item(line_path(238, 224, 274, 224)),
            shape_fill(WHITE, 95),
            shape_stroke(WHITE, 20),
        ],
        p=shades_p,
    )
    smirk = shape_group("Smirk", [sh_item(arc_path(266, 286, 52, 20, 130)), shape_stroke(WHITE, 30)])
    return make_tgs_doc("77_cool_shades", wrap_base_layer("Cool", [smirk, shades, face], tilt=-8, rock_amp=5))


def icon_78_mind_blown() -> dict[str, Any]:
    face = shape_group("Face", [sh_item(arc_path(256, 266, 132, -18, 198)), shape_stroke(WHITE, 38)])
    el = dot_group("EyeL", 204, 274, 18, WHITE)
    er = dot_group("EyeR", 308, 274, 18, WHITE)
    mouth = shape_group("Mouth", [sh_item(circle_path(256, 336, 26)), shape_fill(WHITE, 24), shape_stroke(WHITE, 26)])
    sp1 = sparkle_group("Sp1", 256, 134, 34, t_start=0, t_peak=28, t_end=84, color=WHITE)
    sp2 = sparkle_group("Sp2", 164, 162, 24, t_start=14, t_peak=42, t_end=96, color=WHITE)
    sp3 = sparkle_group("Sp3", 348, 162, 24, t_start=22, t_peak=50, t_end=104, color=WHITE)
    return make_tgs_doc("78_mind_blown", wrap_base_layer("MindBlown", [sp1, sp2, sp3, mouth, el, er, face], tilt=-4, rock_amp=4))


def icon_79_sleep_zzz() -> dict[str, Any]:
    face = shape_group("Face", [sh_item(squircle_path(256, 266, 142, 142, 0.76)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    el = shape_group("EyeL", [sh_item(arc_path(204, 244, 26, 20, 160)), shape_stroke(WHITE, 28)])
    er = shape_group("EyeR", [sh_item(arc_path(308, 244, 26, 20, 160)), shape_stroke(WHITE, 28)])
    mouth = shape_group("Mouth", [sh_item(circle_path(256, 326, 20)), shape_fill(WHITE, 28), shape_stroke(WHITE, 26)])
    z_g = shape_group(
        "Z",
        [sh_item(rounded_poly([(338, 114), (392, 114), (338, 168), (392, 168)], 4, closed=False)), shape_stroke(WHITE, 24)],
        p=bob_pos(0, 0, dx=6, dy=-16, dim3=False),
        o=anim_1d([(0, 45, EASE_SMOOTH), (60, 100, EASE_SMOOTH), (120, 45, None)]),
    )
    return make_tgs_doc("79_sleep_zzz", wrap_base_layer("Sleep", [z_g, mouth, el, er, face], tilt=-6, rock_amp=4))


def icon_80_peace_hand() -> dict[str, Any]:
    palm = shape_group("Palm", [sh_item(squircle_path(256, 316, 82, 74, 0.74)), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)])
    f1 = shape_group("FingerL", [sh_item(line_path(224, 248, 190, 124)), shape_stroke(WHITE, 36)])
    f2 = shape_group("FingerR", [sh_item(line_path(288, 248, 322, 124)), shape_stroke(WHITE, 36)])
    thumb = shape_group("Thumb", [sh_item(line_path(184, 300, 264, 300)), shape_stroke(WHITE, 32)])
    return make_tgs_doc("80_peace_hand", wrap_base_layer("Peace", [thumb, f1, f2, palm], tilt=-8, rock_amp=10))


def icon_81_wave_hello() -> dict[str, Any]:
    palm = shape_group("Hand", [sh_item(rounded_poly([(188, 362), (168, 240), (206, 146), (256, 126), (314, 152), (344, 246), (324, 362)], [36, 28, 24, 24, 24, 28, 36], closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 34)])
    f1 = shape_group("Sep1", [sh_item(line_path(228, 146, 232, 224)), sh_item(line_path(284, 146, 280, 224)), shape_stroke(WHITE, 24)])
    w1 = shape_group("Wave1", [sh_item(arc_path(256, 256, 162, 190, 232)), shape_stroke(WHITE, 26)], o=anim_1d([(0, 35, EASE_SMOOTH), (60, 100, EASE_SMOOTH), (120, 35, None)]))
    w2 = shape_group("Wave2", [sh_item(arc_path(256, 256, 162, -52, -10)), shape_stroke(WHITE, 26)], o=anim_1d([(0, 100, EASE_SMOOTH), (60, 35, EASE_SMOOTH), (120, 100, None)]))
    return make_tgs_doc("81_wave_hello", [layer_shape(1, "Wave", [w1, w2, f1, palm], p=(256, 360), a=(256, 360), r=rock_1d(14, center=-6))])


def icon_82_sparkles_love() -> dict[str, Any]:
    heart = shape_group("Heart", [sh_item(heart_path(256, 262, 0.88)), shape_fill(WHITE, 22), shape_stroke(WHITE, 36)], p=(256, 256), a=(256, 256), s=squash_scale())
    ring = pulse_ring_group("Ring", 256, 256, 134, 22, WHITE, t0=6, t1=76)
    sp = sparkle_group("Sp", 380, 136, 26, t_start=12, t_peak=36, t_end=84, color=WHITE)
    return make_tgs_doc("82_sparkles_love", [layer_shape(1, "SparkleLove", [sp, ring, heart], p=(256, 256), a=(256, 256), r=-6)])


# ---------------------------------------------------------------------------
# 83..90: Lifestyle, Travel & City
# ---------------------------------------------------------------------------

def icon_83_car_drive() -> dict[str, Any]:
    body = shape_group("CarBody", [sh_item(rounded_poly([(114, 304), (124, 240), (186, 174), (322, 174), (384, 240), (398, 304)], [24, 24, 34, 34, 24, 24], closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    wl = shape_group("WheelL", [sh_item(circle_path(184, 326, 36)), shape_fill(WHITE, 32), shape_stroke(WHITE, 30)])
    wr = shape_group("WheelR", [sh_item(circle_path(328, 326, 36)), shape_fill(WHITE, 32), shape_stroke(WHITE, 30)])
    return make_tgs_doc("83_car_drive", wrap_base_layer("Car", [wl, wr, body], tilt=0, rock_amp=3, bob_dy=-10))


def icon_84_compass_nav() -> dict[str, Any]:
    ring = shape_group("CompassRing", [sh_item(circle_path(256, 256, 150)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    needle = shape_group("Needle", [sh_item(rounded_poly([(0, -88), (36, 0), (0, 88), (-36, 0)], 10, closed=True)), shape_fill(WHITE, 34), shape_stroke(WHITE, 28)], p=(256, 256), r=spring_1d(36, -16, t0=6, t_peak=32, t_under=58, t_settle=88))
    return make_tgs_doc("84_compass_nav", [layer_shape(1, "Compass", [needle, ring], p=(256, 256), a=(256, 256))])


def icon_85_map_pin() -> dict[str, Any]:
    pin = shape_group("Pin", [sh_item(rounded_poly([(256, 114), (366, 212), (256, 362), (146, 212)], [74, 64, 16, 64], closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)], p=bounce_pos(0, 0, dx=0, dy=-22, t0=6, t_peak=26, t_under=48, t_settle=74, dim3=False))
    hole = dot_group("PinHole", 256, 216, 28, WHITE, p=bounce_pos(0, 0, dx=0, dy=-22, t0=6, t_peak=26, t_under=48, t_settle=74, dim3=False))
    ring = pulse_ring_group("GroundRing", 256, 376, 56, 20, WHITE, t0=24, t1=84)
    return make_tgs_doc("85_map_pin", [layer_shape(1, "MapPin", [ring, hole, pin], p=(256, 256), a=(256, 256))])


def icon_86_house_home() -> dict[str, Any]:
    roof = shape_group("Roof", [sh_item(rounded_poly([(106, 246), (256, 120), (406, 246)], 18, closed=False)), shape_stroke(WHITE, 38)])
    wall = shape_group("Wall", [sh_item(rounded_poly([(148, 224), (148, 382), (364, 382), (364, 224)], [8, 28, 28, 8], closed=False)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    door = shape_group("Door", [sh_item(pill_rect_path(256, 330, 74, 96, 24)), shape_fill(WHITE, 28), shape_stroke(WHITE, 26)])
    return make_tgs_doc("86_house_home", wrap_base_layer("House", [door, wall, roof], tilt=0, rock_amp=3.5))


def icon_87_backpack_trip() -> dict[str, Any]:
    bag = shape_group("Bag", [sh_item(rounded_poly([(154, 174), (358, 174), (376, 380), (136, 380)], [68, 68, 36, 36], closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    handle = shape_group("Handle", [sh_item(arc_path(256, 168, 44, 180, 360)), shape_stroke(WHITE, 30)])
    pocket = shape_group("Pocket", [sh_item(pill_rect_path(256, 314, 152, 74, 22)), shape_fill(WHITE, 28), shape_stroke(WHITE, 28)])
    return make_tgs_doc("87_backpack_trip", wrap_base_layer("Backpack", [pocket, handle, bag], tilt=-6, rock_amp=5, bob_dy=-10))


def icon_88_umbrella() -> dict[str, Any]:
    canopy = shape_group("Canopy", [sh_item(rounded_poly([(114, 246), (256, 126), (398, 246)], [28, 88, 28], closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    handle = shape_group("Handle", [sh_item(rounded_poly([(256, 250), (256, 368), (218, 392), (186, 368)], [6, 24, 24, 12], closed=False)), shape_stroke(WHITE, 34)])
    return make_tgs_doc("88_umbrella", wrap_base_layer("Umbrella", [handle, canopy], tilt=-8, rock_amp=8))


def icon_89_anchor_sea() -> dict[str, Any]:
    ring = shape_group("TopRing", [sh_item(circle_path(256, 144, 28)), shape_stroke(WHITE, 32)])
    stem = shape_group("Stem", [sh_item(line_path(256, 176, 256, 374)), sh_item(line_path(184, 226, 328, 226)), shape_stroke(WHITE, 34)])
    fluke = shape_group("Fluke", [sh_item(arc_path(256, 276, 118, 18, 162)), shape_stroke(WHITE, 36)])
    return make_tgs_doc("89_anchor_sea", wrap_base_layer("Anchor", [fluke, stem, ring], tilt=0, rock_amp=9))


def icon_90_bicycle() -> dict[str, Any]:
    wl = shape_group("WheelL", [sh_item(circle_path(164, 304, 58)), shape_fill(WHITE, 16), shape_stroke(WHITE, 32)])
    wr = shape_group("WheelR", [sh_item(circle_path(348, 304, 58)), shape_fill(WHITE, 16), shape_stroke(WHITE, 32)])
    frame = shape_group("Frame", [sh_item(rounded_poly([(164, 304), (236, 212), (324, 212), (254, 304), (164, 304)], 10, closed=False)), sh_item(rounded_poly([(308, 172), (324, 212), (348, 304)], 10, closed=False)), shape_stroke(WHITE, 30)])
    return make_tgs_doc("90_bicycle", wrap_base_layer("Bike", [frame, wl, wr], tilt=-4, rock_amp=4, bob_dy=-8))


# ---------------------------------------------------------------------------
# 91..100: Productivity, Animals & Fun
# ---------------------------------------------------------------------------

def icon_91_money_coin() -> dict[str, Any]:
    coin = shape_group(
        "Coin",
        [
            sh_item(circle_path(256, 256, 142)),
            shape_fill(WHITE, 20),
            shape_stroke(WHITE, 38),
        ],
    )
    inner = shape_group("CoinInner", [sh_item(rounded_poly([(288, 214), (232, 214), (232, 256), (284, 256), (284, 298), (224, 298)], 14, closed=False)), sh_item(line_path(256, 186, 256, 326)), shape_stroke(WHITE, 28)])
    spin_s = anim_nd([(0, [100, 100, 100], EASE_EXP_ACCEL), (40, [48, 100, 100], EASE_EXP_DECEL), (80, [100, 100, 100], EASE_LINEAR), (120, [100, 100, 100], None)])
    sp = sparkle_group("Glint", 364, 136, 24, t_start=18, t_peak=42, t_end=88, color=WHITE)
    return make_tgs_doc("91_money_coin", [layer_shape(1, "CoinLayer", [sp, inner, coin], p=(256, 256), a=(256, 256), s=spin_s, r=-6)])


def icon_92_chart_up() -> dict[str, Any]:
    axes = shape_group("Axes", [sh_item(rounded_poly([(124, 134), (124, 376), (388, 376)], 18, closed=False)), shape_stroke(WHITE, 34)])
    line = shape_group("Trend", [sh_item(rounded_poly([(176, 314), (240, 246), (290, 276), (366, 168)], 12, closed=False)), shape_stroke(WHITE, 36)], p=bounce_pos(0, 0, dx=0, dy=-12, t0=8, t_peak=28, t_under=52, t_settle=80, dim3=False))
    sp = sparkle_group("PeakSp", 374, 148, 24, t_start=14, t_peak=38, t_end=84, color=WHITE)
    return make_tgs_doc("92_chart_up", wrap_base_layer("ChartUp", [sp, line, axes], tilt=-4, rock_amp=3.5))


def icon_93_calendar_date() -> dict[str, Any]:
    card = shape_group("CalCard", [sh_item(pill_rect_path(256, 272, 290, 244, 42)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    bar = shape_group("TopBar", [sh_item(line_path(122, 224, 390, 224)), shape_stroke(WHITE, 30)])
    r1 = shape_group("RingL", [sh_item(line_path(192, 126, 192, 174)), shape_stroke(WHITE, 32)])
    r2 = shape_group("RingR", [sh_item(line_path(320, 126, 320, 174)), shape_stroke(WHITE, 32)])
    dot = dot_group("DateDot", 256, 304, 28, WHITE, s=squash_scale(t0=10))
    return make_tgs_doc("93_calendar_date", wrap_base_layer("Calendar", [dot, r1, r2, bar, card], tilt=-6, rock_amp=4))


def icon_94_clock_time() -> dict[str, Any]:
    ring = shape_group("ClockRing", [sh_item(circle_path(256, 256, 148)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    hour = shape_group("Hour", [sh_item(line_path(256, 256, 324, 256)), shape_stroke(WHITE, 34)], p=(256, 256), a=(256, 256), r=rock_1d(8))
    minute = shape_group("Minute", [sh_item(line_path(256, 256, 256, 166)), shape_stroke(WHITE, 34)], p=(256, 256), a=(256, 256), r=anim_1d([(0, 0, EASE_EXP_DECEL), (60, 360, EASE_LINEAR), (120, 360, None)]))
    return make_tgs_doc("94_clock_time", [layer_shape(1, "Clock", [minute, hour, ring], p=(256, 256), a=(256, 256), r=-6)])


def icon_95_bulb_idea() -> dict[str, Any]:
    bulb = shape_group("Bulb", [sh_item(rounded_poly([(196, 300), (154, 226), (178, 144), (256, 118), (334, 144), (358, 226), (316, 300)], [24, 58, 64, 68, 64, 58, 24], closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)])
    base = shape_group("Base", [sh_item(line_path(212, 344, 300, 344)), sh_item(line_path(228, 384, 284, 384)), shape_stroke(WHITE, 32)])
    sp = sparkle_group("IdeaSp", 256, 214, 30, t_start=8, t_peak=34, t_end=88, color=WHITE)
    return make_tgs_doc("95_bulb_idea", wrap_base_layer("BulbLayer", [sp, base, bulb], tilt=-6, rock_amp=5))


def icon_96_magnet_pull() -> dict[str, Any]:
    mag = shape_group("Magnet", [sh_item(rounded_poly([(158, 152), (158, 316), (256, 382), (354, 316), (354, 152)], [14, 68, 86, 68, 14], closed=False)), shape_stroke(WHITE, 42)])
    tip_l = shape_group("TipL", [sh_item(line_path(138, 198, 178, 198)), shape_stroke(WHITE, 24)])
    tip_r = shape_group("TipR", [sh_item(line_path(334, 198, 374, 198)), shape_stroke(WHITE, 24)])
    sp = sparkle_group("PullSp", 256, 134, 26, t_start=12, t_peak=36, t_end=84, color=WHITE)
    return make_tgs_doc("96_magnet_pull", wrap_base_layer("MagnetLayer", [sp, tip_l, tip_r, mag], tilt=-12, rock_amp=9))


def icon_97_cat_face() -> dict[str, Any]:
    head = shape_group("CatHead", [sh_item(rounded_poly([(136, 134), (208, 174), (304, 174), (376, 134), (390, 294), (256, 374), (122, 294)], [16, 18, 18, 16, 74, 78, 74], closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    el = dot_group("EyeL", 206, 254, 18, WHITE)
    er = dot_group("EyeR", 306, 254, 18, WHITE)
    nose = dot_group("Nose", 256, 294, 14, WHITE)
    return make_tgs_doc("97_cat_face", wrap_base_layer("Cat", [nose, el, er, head], tilt=-6, rock_amp=6))


def icon_98_paw_print() -> dict[str, Any]:
    pad = shape_group("Pad", [sh_item(squircle_path(256, 312, 86, 68, 0.78)), shape_fill(WHITE, 22), shape_stroke(WHITE, 34)])
    toes = [
        dot_group("Toe1", 150, 220, 26, WHITE, s=squash_scale(t0=0)),
        dot_group("Toe2", 214, 162, 26, WHITE, s=squash_scale(t0=10)),
        dot_group("Toe3", 298, 162, 26, WHITE, s=squash_scale(t0=20)),
        dot_group("Toe4", 362, 220, 26, WHITE, s=squash_scale(t0=30)),
    ]
    return make_tgs_doc("98_paw_print", wrap_base_layer("Paw", [*toes, pad], tilt=-8, rock_amp=6))


def icon_99_ufo_alien() -> dict[str, Any]:
    dome = shape_group("Dome", [sh_item(arc_path(256, 232, 76, 180, 360)), shape_fill(WHITE, 24), shape_stroke(WHITE, 34)])
    saucer = shape_group("Saucer", [sh_item(pill_rect_path(256, 256, 306, 82, 41)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    beam = shape_group("Beam", [sh_item(rounded_poly([(214, 336), (184, 392)], 6, closed=False)), sh_item(rounded_poly([(298, 336), (328, 392)], 6, closed=False)), shape_stroke(WHITE, 24)], o=anim_1d([(0, 35, EASE_SMOOTH), (60, 100, EASE_SMOOTH), (120, 35, None)]))
    return make_tgs_doc("99_ufo_alien", wrap_base_layer("UFO", [beam, saucer, dome], tilt=0, rock_amp=9, bob_dy=-14))


def icon_100_100_score() -> dict[str, Any]:
    one = shape_group("One", [sh_item(rounded_poly([(124, 214), (154, 174), (154, 304)], 6, closed=False)), shape_stroke(WHITE, 34)])
    z1 = shape_group("Zero1", [sh_item(pill_rect_path(236, 240, 74, 126, 37)), shape_fill(WHITE, 18), shape_stroke(WHITE, 34)])
    z2 = shape_group("Zero2", [sh_item(pill_rect_path(348, 240, 74, 126, 37)), shape_fill(WHITE, 18), shape_stroke(WHITE, 34)])
    ul = shape_group("Under", [sh_item(line_path(132, 352, 380, 344)), sh_item(line_path(154, 388, 362, 380)), shape_stroke(WHITE, 26)])
    sp = sparkle_group("Sp", 392, 140, 24, t_start=10, t_peak=34, t_end=80, color=WHITE)
    return make_tgs_doc("100_100_score", wrap_base_layer("Score100", [sp, ul, z2, z1, one], tilt=-8, rock_amp=6, bob_dy=-10))


ICONS_75_100 = [
    ("75_laugh_xd", icon_75_laugh_xd, "😂"),
    ("76_heart_eyes", icon_76_heart_eyes, "😍"),
    ("77_cool_shades", icon_77_cool_shades, "😎"),
    ("78_mind_blown", icon_78_mind_blown, "🤯"),
    ("79_sleep_zzz", icon_79_sleep_zzz, "😴"),
    ("80_peace_hand", icon_80_peace_hand, "✌️"),
    ("81_wave_hello", icon_81_wave_hello, "👋"),
    ("82_sparkles_love", icon_82_sparkles_love, "💖"),
    ("83_car_drive", icon_83_car_drive, "🚗"),
    ("84_compass_nav", icon_84_compass_nav, "🧭"),
    ("85_map_pin", icon_85_map_pin, "📍"),
    ("86_house_home", icon_86_house_home, "🏠"),
    ("87_backpack_trip", icon_87_backpack_trip, "🎒"),
    ("88_umbrella", icon_88_umbrella, "☂️"),
    ("89_anchor_sea", icon_89_anchor_sea, "⚓"),
    ("90_bicycle", icon_90_bicycle, "🚲"),
    ("91_money_coin", icon_91_money_coin, "🪙"),
    ("92_chart_up", icon_92_chart_up, "📈"),
    ("93_calendar_date", icon_93_calendar_date, "📅"),
    ("94_clock_time", icon_94_clock_time, "⏰"),
    ("95_bulb_idea", icon_95_bulb_idea, "💡"),
    ("96_magnet_pull", icon_96_magnet_pull, "🧲"),
    ("97_cat_face", icon_97_cat_face, "🐱"),
    ("98_paw_print", icon_98_paw_print, "🐾"),
    ("99_ufo_alien", icon_99_ufo_alien, "🛸"),
    ("100_100_score", icon_100_100_score, "💯"),
]
