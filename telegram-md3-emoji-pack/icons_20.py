"""20 core bold Material 3 Expressive white adaptive icons for Telegram."""

from __future__ import annotations

import math
from typing import Any

from icon_helpers import (
    CENTER,
    EASE_EXP_ACCEL,
    EASE_EXP_DECEL,
    EASE_LINEAR,
    EASE_SMOOTH,
    TOTAL_FRAMES,
    WHITE,
    anim_1d,
    anim_nd,
    anim_path,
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
    rock_1d,
    rounded_poly,
    scallop_path,
    sh_item,
    shape_fill,
    shape_group,
    shape_stroke,
    sparkle_4pt_path,
    sparkle_group,
    spring_1d,
    squash_scale,
    squircle_path,
    star_5pt_path,
    wrap_base_layer,
)
from lottie_builder import make_tgs_doc

SW = 40.0
SW_MED = 34.0
SW_SUB = 28.0


def icon_01_code_brackets() -> dict[str, Any]:
    left_p = anim_nd(
        [(0, [0, 0], EASE_EXP_DECEL), (22, [-24, 0], EASE_SMOOTH), (46, [6, 0], EASE_SMOOTH), (70, [0, 0], EASE_LINEAR), (TOTAL_FRAMES, [0, 0], None)],
        is_spatial=True,
    )
    right_p = anim_nd(
        [(0, [0, 0], EASE_EXP_DECEL), (22, [24, 0], EASE_SMOOTH), (46, [-6, 0], EASE_SMOOTH), (70, [0, 0], EASE_LINEAR), (TOTAL_FRAMES, [0, 0], None)],
        is_spatial=True,
    )
    left_g = shape_group(
        "LeftBracket",
        [sh_item(rounded_poly([(184, 174), (104, 256), (184, 338)], 20, closed=False)), shape_stroke(WHITE, 42)],
        p=left_p,
    )
    right_g = shape_group(
        "RightBracket",
        [sh_item(rounded_poly([(328, 174), (408, 256), (328, 338)], 20, closed=False)), shape_stroke(WHITE, 42)],
        p=right_p,
    )
    slash_g = shape_group(
        "Slash",
        [sh_item(line_path(28, -96, -28, 96)), shape_stroke(WHITE, 36, opacity=92)],
        p=(256, 256),
        r=spring_1d(0.0, 14.0, t0=8, t_peak=28, t_under=52, t_settle=82),
    )
    sp = sparkle_group("Sparkle", 386, 128, 28, t_start=14, t_peak=38, t_end=84, color=WHITE)
    return make_tgs_doc("01_code_brackets", wrap_base_layer("CodeBrackets", [sp, slash_g, left_g, right_g], tilt=-7, rock_amp=3.5, squash=False))


def icon_02_terminal_window() -> dict[str, Any]:
    body = shape_group(
        "Card",
        [sh_item(pill_rect_path(256, 256, 326, 252, 58)), shape_fill(WHITE, 16), shape_stroke(WHITE, 38)],
    )
    dots = [
        dot_group("Dot1", 156, 182, 12, WHITE),
        dot_group("Dot2", 198, 182, 12, WHITE, opacity=75),
    ]
    prompt = shape_group(
        "Prompt",
        [sh_item(rounded_poly([(168, 232), (222, 276), (168, 320)], 14, closed=False)), shape_stroke(WHITE, 36)],
        p=bounce_pos(0, 0, dx=14, dy=0, t0=10, t_peak=28, t_under=48, t_settle=70, dim3=False),
    )
    cursor_op = anim_1d([(0, 100, EASE_LINEAR), (25, 100, EASE_SMOOTH), (45, 22, EASE_SMOOTH), (65, 100, EASE_SMOOTH), (90, 22, EASE_SMOOTH), (110, 100, EASE_LINEAR), (TOTAL_FRAMES, 100, None)])
    cursor = shape_group(
        "Cursor",
        [sh_item(line_path(256, 320, 336, 320)), shape_stroke(WHITE, 36)],
        o=cursor_op,
    )
    return make_tgs_doc("02_terminal_window", wrap_base_layer("Terminal", [cursor, prompt, *dots, body], tilt=-9, rock_amp=3.5))


def icon_03_bug_radar() -> dict[str, Any]:
    shell = shape_group(
        "Shell",
        [sh_item(squircle_path(256, 278, 92, 104, 0.74)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)],
    )
    head = shape_group("Head", [sh_item(arc_path(256, 192, 54, 196, 344)), shape_stroke(WHITE, 34)])
    seam = shape_group("Seam", [sh_item(line_path(256, 204, 256, 370)), shape_stroke(WHITE, 28, opacity=90)])
    ant_l = shape_group(
        "AntL",
        [sh_item(rounded_poly([(0, 0), (-18, -36), (-42, -44)], 14, closed=False)), shape_stroke(WHITE, 30)],
        p=(224, 148),
        r=rock_1d(14, phase=0, cycles=2),
    )
    ant_r = shape_group(
        "AntR",
        [sh_item(rounded_poly([(0, 0), (18, -36), (42, -44)], 14, closed=False)), shape_stroke(WHITE, 30)],
        p=(288, 148),
        r=rock_1d(-14, phase=15, cycles=2),
    )
    legs = []
    for idx, ly in enumerate([232, 282, 332]):
        off = 12 if idx == 1 else 0
        ang = rock_1d(10 if idx % 2 == 0 else -10, phase=idx * 12, cycles=2)
        legs.append(shape_group(f"LegL{idx}", [sh_item(line_path(0, 0, -44 - off, -10)), shape_stroke(WHITE, 30)], p=(164, ly), r=ang))
        legs.append(shape_group(f"LegR{idx}", [sh_item(line_path(0, 0, 44 + off, -10)), shape_stroke(WHITE, 30)], p=(348, ly), r=rock_1d(-10 if idx % 2 == 0 else 10, phase=idx * 12, cycles=2)))
    return make_tgs_doc("03_bug_radar", wrap_base_layer("Bug", [*legs, ant_l, ant_r, seam, head, shell], tilt=-10, rock_amp=5, bob_dy=-8))


def icon_04_gear_cog() -> dict[str, Any]:
    pts = []
    for i in range(16):
        ang_mid = i * (2 * math.pi / 16)
        ang1 = ang_mid - 0.13
        ang2 = ang_mid + 0.13
        r = 160.0 if i % 2 == 0 else 114.0
        pts.append((256 + r * math.cos(ang1), 256 + r * math.sin(ang1)))
        pts.append((256 + r * math.cos(ang2), 256 + r * math.sin(ang2)))
    outer = shape_group("CogOuter", [sh_item(rounded_poly(pts, 14, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    inner = shape_group(
        "CogInner",
        [sh_item(circle_path(256, 256, 48)), shape_stroke(WHITE, 34)],
        s=anim_nd([(0, [100, 100], EASE_SMOOTH), (60, [114, 114], EASE_SMOOTH), (120, [100, 100], None)]),
        a=(256, 256),
        p=(256, 256),
    )
    rot = anim_1d([(0, 0, EASE_EXP_DECEL), (55, 45, EASE_SMOOTH), (65, 45, EASE_EXP_DECEL), (120, 90, None)])
    return make_tgs_doc("04_gear_cog", [layer_shape(1, "Gear", [inner, outer], p=(256, 256), a=(256, 256), r=rot)])


def icon_05_puzzle_module() -> dict[str, Any]:
    v = [
        (148, 160),
        (216, 160),
        (216, 114), (296, 114), (296, 160),
        (356, 160),
        (356, 224),
        (402, 224), (402, 304), (356, 304),
        (356, 364),
        (288, 364),
        (288, 322), (224, 322), (224, 364),
        (148, 364),
        (148, 296),
        (190, 296), (190, 232), (148, 232),
    ]
    puzzle = shape_group("Puzzle", [sh_item(rounded_poly(v, 24, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    sp = sparkle_group("Sparkle", 386, 136, 26, t_start=18, t_peak=42, t_end=88, color=WHITE)
    return make_tgs_doc("05_puzzle_module", wrap_base_layer("Puzzle", [sp, puzzle], tilt=-13, rock_amp=6, squash=True))


def icon_06_rocket_launch() -> dict[str, Any]:
    body = shape_group("RocketBody", [sh_item(squircle_path(256, 240, 68, 124, 0.78)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    win = shape_group("Window", [sh_item(circle_path(256, 214, 28)), shape_fill(WHITE, 28), shape_stroke(WHITE, 28)])
    fin_l = shape_group("FinL", [sh_item(rounded_poly([(190, 284), (134, 338), (172, 360), (204, 338)], 14)), shape_fill(WHITE, 22), shape_stroke(WHITE, 32)])
    fin_r = shape_group("FinR", [sh_item(rounded_poly([(322, 284), (378, 338), (340, 360), (308, 338)], 14)), shape_fill(WHITE, 22), shape_stroke(WHITE, 32)])
    flame_s = anim_nd([(0, [100, 90], EASE_SMOOTH), (30, [116, 132], EASE_SMOOTH), (60, [95, 85], EASE_SMOOTH), (90, [114, 126], EASE_SMOOTH), (120, [100, 90], None)])
    flame = shape_group("Flame", [sh_item(rounded_poly([(-26, 0), (0, 58), (26, 0)], 12, closed=False)), shape_stroke(WHITE, 32)], p=(256, 372), s=flame_s)
    pos = bob_pos(256, 256, dx=10, dy=-12, cycles=2)
    return make_tgs_doc(
        "06_rocket_launch",
        [layer_shape(1, "Rocket", [flame, fin_l, fin_r, win, body], p=pos, a=(256, 256), r=34, s=squash_scale(sx_sq=105, sy_sq=95, sx_st=96, sy_st=105))],
    )


def icon_07_terminal_bolt() -> dict[str, Any]:
    bolt_pts = [(290, 100), (156, 268), (248, 268), (218, 412), (358, 236), (266, 236)]
    bolt = shape_group("Bolt", [sh_item(rounded_poly(bolt_pts, 18, closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 38)])
    sp1 = sparkle_group("Sp1", 374, 138, 28, t_start=12, t_peak=34, t_end=78, color=WHITE)
    sp2 = sparkle_group("Sp2", 134, 348, 22, t_start=26, t_peak=48, t_end=92, color=WHITE)
    return make_tgs_doc("07_terminal_bolt", wrap_base_layer("BoltLayer", [sp1, sp2, bolt], tilt=6, rock_amp=5, squash=True))


def icon_08_magic_wand() -> dict[str, Any]:
    wand = shape_group(
        "Wand",
        [sh_item(pill_rect_path(256, 268, 58, 252, 28)), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)],
        p=(256, 256),
        a=(256, 256),
        r=rock_1d(8, center=38),
    )
    tip = shape_group(
        "WandTip",
        [sh_item(line_path(224, 194, 288, 194)), shape_stroke(WHITE, 28)],
        p=(256, 256),
        a=(256, 256),
        r=rock_1d(8, center=38),
    )
    sp1 = sparkle_group("Sp1", 150, 146, 38, t_start=6, t_peak=32, t_end=84, color=WHITE)
    sp2 = sparkle_group("Sp2", 370, 192, 28, t_start=26, t_peak=52, t_end=102, color=WHITE)
    return make_tgs_doc("08_magic_wand", [layer_shape(1, "MagicWand", [sp1, sp2, tip, wand], p=(256, 256), a=(256, 256))])


def icon_09_heart_pulse() -> dict[str, Any]:
    heart = shape_group("Heart", [sh_item(heart_path(256, 266, 1.08)), shape_fill(WHITE, 20), shape_stroke(WHITE, 40)])
    sc = anim_nd(
        [(0, [100, 100, 100], EASE_EXP_DECEL), (14, [116, 114, 100], EASE_SMOOTH), (28, [96, 98, 100], EASE_EXP_DECEL), (42, [111, 110, 100], EASE_SMOOTH), (66, [100, 100, 100], EASE_LINEAR), (TOTAL_FRAMES, [100, 100, 100], None)]
    )
    sp = sparkle_group("Sparkle", 390, 126, 28, t_start=12, t_peak=36, t_end=84, color=WHITE)
    return make_tgs_doc("09_heart_pulse", [layer_shape(1, "HeartLayer", [sp, heart], p=(256, 256), a=(256, 256), s=sc, r=rock_1d(4.5, center=-10))])


def icon_10_fire_streak() -> dict[str, Any]:
    flame_a = bezier_path(
        [(256, 102), (362, 252), (256, 398), (150, 252)],
        [(36, 44), (10, -56), (76, 0), (-10, -56)],
        [(56, 50), (0, 76), (-76, 0), (14, -58)],
        closed=True,
    )
    flame_b = bezier_path(
        [(274, 108), (370, 246), (256, 398), (146, 262)],
        [(20, 48), (12, -54), (76, 0), (-14, -56)],
        [(48, 44), (0, 78), (-76, 0), (10, -64)],
        closed=True,
    )
    flame_c = bezier_path(
        [(238, 108), (364, 262), (256, 398), (142, 246)],
        [(48, 44), (14, -56), (76, 0), (-12, -54)],
        [(20, 48), (0, 78), (-76, 0), (14, -58)],
        closed=True,
    )
    f_morph = anim_path([(0, flame_a, EASE_SMOOTH), (40, flame_b, EASE_SMOOTH), (80, flame_c, EASE_SMOOTH), (120, flame_a, None)])
    outer = shape_group("FlameOuter", [sh_item(f_morph), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    inner = shape_group(
        "FlameInner",
        [sh_item(squircle_path(256, 308, 44, 58, 0.7)), shape_fill(WHITE, 26), shape_stroke(WHITE, 28)],
        p=(256, 308),
        a=(256, 308),
        s=squash_scale(sx_sq=110, sy_sq=92, sx_st=94, sy_st=108),
    )
    ember = dot_group(
        "Ember",
        0,
        0,
        16,
        WHITE,
        p=anim_nd([(0, [256, 166], EASE_EXP_DECEL), (70, [274, 90], EASE_LINEAR), (120, [256, 166], None)], is_spatial=True),
        opacity=anim_1d([(0, 0, EASE_EXP_DECEL), (16, 100, EASE_LINEAR), (58, 0, EASE_LINEAR), (120, 0, None)]),
    )
    return make_tgs_doc("10_fire_streak", [layer_shape(1, "Fire", [ember, inner, outer], p=(256, 256), a=(256, 256), r=-5)])


def icon_11_star_shine() -> dict[str, Any]:
    star = shape_group("Star", [sh_item(star_5pt_path(256, 256, 152, 74, 18)), shape_fill(WHITE, 20), shape_stroke(WHITE, 38)])
    sp1 = sparkle_group("Sp1", 382, 136, 28, t_start=8, t_peak=32, t_end=76, color=WHITE)
    sp2 = sparkle_group("Sp2", 134, 356, 20, t_start=34, t_peak=58, t_end=102, color=WHITE)
    return make_tgs_doc("11_star_shine", wrap_base_layer("StarLayer", [sp1, sp2, star], tilt=-8, rock_amp=10))


def icon_12_sparkle_burst() -> dict[str, Any]:
    big = shape_group(
        "BigSparkle",
        [sh_item(sparkle_4pt_path(0, 0, 132)), shape_fill(WHITE, 22), shape_stroke(WHITE, 36)],
        p=(232, 266),
        s=squash_scale(sx_sq=114, sy_sq=88, sx_st=90, sy_st=112),
        r=rock_1d(8, center=-6),
    )
    top_r = shape_group(
        "TopSparkle",
        [sh_item(sparkle_4pt_path(0, 0, 58)), shape_fill(WHITE, 26), shape_stroke(WHITE, 28)],
        p=(360, 148),
        s=anim_nd([(0, [86, 86], EASE_EXP_DECEL), (40, [118, 118], EASE_SMOOTH), (80, [86, 86], EASE_LINEAR), (120, [86, 86], None)]),
        r=rock_1d(-12, phase=20),
    )
    bot_r = shape_group(
        "BotSparkle",
        [sh_item(sparkle_4pt_path(0, 0, 42)), shape_fill(WHITE, 100)],
        p=(362, 350),
        s=anim_nd([(0, [100, 100], EASE_SMOOTH), (60, [64, 64], EASE_SMOOTH), (120, [100, 100], None)]),
    )
    return make_tgs_doc("12_sparkle_burst", [layer_shape(1, "Sparkles", [bot_r, top_r, big], p=(256, 256), a=(256, 256))])


def icon_13_thumbs_up() -> dict[str, Any]:
    cuff = shape_group("Cuff", [sh_item(pill_rect_path(144, 288, 60, 140, 22)), shape_fill(WHITE, 22), shape_stroke(WHITE, 36)])
    hand_pts = [(196, 222), (244, 122), (294, 128), (278, 210), (382, 210), (400, 250), (382, 360), (196, 360)]
    hand = shape_group("Hand", [sh_item(rounded_poly(hand_pts, 26, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    sp = sparkle_group("Sp", 368, 142, 26, t_start=12, t_peak=34, t_end=82, color=WHITE)
    return make_tgs_doc("13_thumbs_up", wrap_base_layer("ThumbsUp", [sp, cuff, hand], tilt=-10, rock_amp=7, bob_dy=-14))


def icon_14_shield_check() -> dict[str, Any]:
    shield_pts = [(256, 108), (390, 158), (376, 298), (256, 404), (136, 298), (122, 158)]
    shield = shape_group("Shield", [sh_item(rounded_poly(shield_pts, 30, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    chk = shape_group(
        "Check",
        [sh_item(rounded_poly([(-50, 6), (-14, 42), (56, -36)], 12, closed=False)), shape_stroke(WHITE, 38)],
        p=(256, 256),
        s=anim_nd([(0, [100, 100], EASE_EXP_DECEL), (24, [118, 118], EASE_SMOOTH), (48, [94, 94], EASE_SMOOTH), (76, [100, 100], EASE_LINEAR), (120, [100, 100], None)]),
    )
    return make_tgs_doc("14_shield_check", wrap_base_layer("ShieldLayer", [chk, shield], tilt=-6, rock_amp=4))


def icon_15_check_pill() -> dict[str, Any]:
    badge = shape_group(
        "Scallop",
        [sh_item(scallop_path(256, 256, 150, 17, lobes=10)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)],
        p=(256, 256),
        a=(256, 256),
        r=anim_1d([(0, 0, EASE_LINEAR), (120, 36, None)]),
    )
    chk = shape_group(
        "Check",
        [sh_item(rounded_poly([(-54, 6), (-14, 46), (58, -40)], 14, closed=False)), shape_stroke(WHITE, 40)],
        p=(256, 256),
        s=squash_scale(sx_sq=116, sy_sq=88, sx_st=92, sy_st=112),
    )
    return make_tgs_doc("15_check_pill", [layer_shape(1, "CheckBadge", [chk, badge], p=(256, 256), a=(256, 256))])


def icon_16_alert_triangle() -> dict[str, Any]:
    tri = shape_group("Triangle", [sh_item(rounded_poly([(256, 112), (408, 378), (104, 378)], 38, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    bar = shape_group("ExclBar", [sh_item(line_path(256, 206, 256, 280)), shape_stroke(WHITE, 36)])
    dot = dot_group("ExclDot", 256, 334, 20, WHITE, p=bounce_pos(0, 0, dx=0, dy=-12, t0=10, t_peak=26, t_under=46, t_settle=70, dim3=False))
    rot = anim_1d([(0, -4, EASE_EXP_DECEL), (14, 7, EASE_SMOOTH), (28, -9, EASE_SMOOTH), (42, 4, EASE_SMOOTH), (60, -4, EASE_LINEAR), (120, -4, None)])
    return make_tgs_doc("16_alert_triangle", [layer_shape(1, "Alert", [dot, bar, tri], p=(256, 256), a=(256, 256), r=rot)])


def icon_17_bell_notify() -> dict[str, Any]:
    bell_pts = [(190, 184), (256, 142), (322, 184), (348, 294), (386, 338), (126, 338), (164, 294)]
    bell = shape_group("Bell", [sh_item(rounded_poly(bell_pts, [36, 48, 36, 24, 18, 18, 24], closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    knob = dot_group("BellKnob", 256, 122, 17, WHITE)
    clapper = dot_group(
        "Clapper",
        256,
        372,
        24,
        WHITE,
        p=anim_nd([(0, [0, 0], EASE_SMOOTH), (22, [-20, 0], EASE_SMOOTH), (52, [20, 0], EASE_SMOOTH), (80, [0, 0], EASE_LINEAR), (120, [0, 0], None)], is_spatial=True),
    )
    arc_l = shape_group("WaveL", [sh_item(arc_path(256, 246, 158, 158, 202)), shape_stroke(WHITE, 28)], o=anim_1d([(0, 0, EASE_EXP_DECEL), (24, 100, EASE_SMOOTH), (64, 0, EASE_LINEAR), (120, 0, None)]))
    arc_r = shape_group("WaveR", [sh_item(arc_path(256, 246, 158, -22, 22)), shape_stroke(WHITE, 28)], o=anim_1d([(0, 0, EASE_EXP_DECEL), (24, 100, EASE_SMOOTH), (64, 0, EASE_LINEAR), (120, 0, None)]))
    rot = anim_1d([(0, 0, EASE_EXP_DECEL), (18, 16, EASE_SMOOTH), (44, -15, EASE_SMOOTH), (68, 6, EASE_SMOOTH), (88, 0, EASE_LINEAR), (120, 0, None)])
    return make_tgs_doc("17_bell_notify", [layer_shape(1, "BellLayer", [arc_l, arc_r, clapper, knob, bell], p=(256, 146), a=(256, 146), r=rot)])


def icon_18_chat_typing() -> dict[str, Any]:
    pts = [(110, 142), (402, 142), (402, 326), (214, 326), (138, 386), (138, 326), (110, 326)]
    bubble = shape_group("Bubble", [sh_item(rounded_poly(pts, [44, 44, 44, 18, 12, 12, 44], closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    dots = []
    for idx, dx in enumerate([192, 256, 320]):
        p_anim = bounce_pos(0, 0, dx=0, dy=-22, t0=idx * 12, t_peak=idx * 12 + 20, t_under=idx * 12 + 40, t_settle=idx * 12 + 64, dim3=False)
        dots.append(dot_group(f"Dot{idx}", dx, 234, 22, WHITE, p=p_anim))
    return make_tgs_doc("18_chat_typing", wrap_base_layer("Chat", [*dots, bubble], tilt=-6, rock_amp=3.5, squash=False))


def icon_19_megaphone_news() -> dict[str, Any]:
    horn = shape_group("Horn", [sh_item(rounded_poly([(116, 220), (316, 140), (316, 348), (116, 276)], 24, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    handle = shape_group("Handle", [sh_item(rounded_poly([(158, 294), (182, 380), (234, 380), (218, 308)], 16, closed=True)), shape_fill(WHITE, 22), shape_stroke(WHITE, 32)])
    w1 = shape_group("Wave1", [sh_item(arc_path(330, 244, 56, -44, 44)), shape_stroke(WHITE, 30)], o=anim_1d([(0, 40, EASE_EXP_DECEL), (30, 100, EASE_SMOOTH), (75, 40, EASE_LINEAR), (120, 40, None)]))
    w2 = shape_group("Wave2", [sh_item(arc_path(330, 244, 100, -44, 44)), shape_stroke(WHITE, 28)], o=anim_1d([(0, 0, EASE_EXP_DECEL), (40, 100, EASE_SMOOTH), (90, 0, EASE_LINEAR), (120, 0, None)]))
    return make_tgs_doc("19_megaphone_news", wrap_base_layer("Megaphone", [w1, w2, handle, horn], tilt=-12, rock_amp=6))


def icon_20_handshake_collab() -> dict[str, Any]:
    arm_l = shape_group(
        "ArmL",
        [sh_item(rounded_poly([(106, 248), (190, 170), (278, 246), (204, 324)], 26, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)],
        p=bounce_pos(0, 0, dx=8, dy=6, t0=8, t_peak=26, t_under=50, t_settle=76, dim3=False),
    )
    arm_r = shape_group(
        "ArmR",
        [sh_item(rounded_poly([(406, 248), (322, 170), (234, 246), (308, 324)], 26, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)],
        p=bounce_pos(0, 0, dx=-8, dy=6, t0=8, t_peak=26, t_under=50, t_settle=76, dim3=False),
    )
    clasp = shape_group(
        "Clasp",
        [sh_item(line_path(224, 314, 256, 346)), sh_item(line_path(258, 290, 290, 322)), shape_stroke(WHITE, 28)],
        p=bounce_pos(0, 0, dx=0, dy=6, t0=8, t_peak=26, t_under=50, t_settle=76, dim3=False),
    )
    sp = sparkle_group("CollabSp", 256, 128, 28, t_start=14, t_peak=38, t_end=84, color=WHITE)
    return make_tgs_doc("20_handshake_collab", wrap_base_layer("Collab", [sp, clasp, arm_r, arm_l], tilt=-5, rock_amp=4))


ICONS_20 = [
    ("01_code_brackets", icon_01_code_brackets, "👨‍💻"),
    ("02_terminal_window", icon_02_terminal_window, "⌨️"),
    ("03_bug_radar", icon_03_bug_radar, "🐛"),
    ("04_gear_cog", icon_04_gear_cog, "⚙️"),
    ("05_puzzle_module", icon_05_puzzle_module, "🧩"),
    ("06_rocket_launch", icon_06_rocket_launch, "🚀"),
    ("07_terminal_bolt", icon_07_terminal_bolt, "⚡"),
    ("08_magic_wand", icon_08_magic_wand, "🪄"),
    ("09_heart_pulse", icon_09_heart_pulse, "🤍"),
    ("10_fire_streak", icon_10_fire_streak, "🔥"),
    ("11_star_shine", icon_11_star_shine, "⭐"),
    ("12_sparkle_burst", icon_12_sparkle_burst, "✨"),
    ("13_thumbs_up", icon_13_thumbs_up, "👍"),
    ("14_shield_check", icon_14_shield_check, "🛡️"),
    ("15_check_pill", icon_15_check_pill, "✅"),
    ("16_alert_triangle", icon_16_alert_triangle, "⚠️"),
    ("17_bell_notify", icon_17_bell_notify, "🔔"),
    ("18_chat_typing", icon_18_chat_typing, "💬"),
    ("19_megaphone_news", icon_19_megaphone_news, "📢"),
    ("20_handshake_collab", icon_20_handshake_collab, "🤝"),
]
