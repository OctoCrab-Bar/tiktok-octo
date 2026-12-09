"""Additional 30 bold Material 3 Expressive white adaptive icons (21..50) for a total of 50."""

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
    star_5pt_path,
    wrap_base_layer,
)
from lottie_builder import make_tgs_doc


def icon_21_cpu_chip() -> dict[str, Any]:
    box = shape_group("ChipBox", [sh_item(pill_rect_path(256, 256, 200, 200, 46)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    core_r = anim_1d([(0, 0, EASE_EXP_DECEL), (50, 90, EASE_SMOOTH), (120, 90, None)])
    core = shape_group(
        "Core",
        [sh_item(pill_rect_path(0, 0, 74, 74, 20)), shape_fill(WHITE, 26), shape_stroke(WHITE, 30)],
        p=(256, 256),
        r=core_r,
        s=anim_nd([(0, [100, 100], EASE_EXP_DECEL), (28, [116, 116], EASE_SMOOTH), (56, [100, 100], EASE_LINEAR), (120, [100, 100], None)]),
    )
    pins = []
    for off in (-52, 0, 52):
        pins.append(shape_group(f"PinT{off}", [sh_item(line_path(256 + off, 152, 256 + off, 112)), shape_stroke(WHITE, 30)]))
        pins.append(shape_group(f"PinB{off}", [sh_item(line_path(256 + off, 360, 256 + off, 400)), shape_stroke(WHITE, 30)]))
        pins.append(shape_group(f"PinL{off}", [sh_item(line_path(152, 256 + off, 112, 256 + off)), shape_stroke(WHITE, 30)]))
        pins.append(shape_group(f"PinR{off}", [sh_item(line_path(360, 256 + off, 400, 256 + off)), shape_stroke(WHITE, 30)]))
    return make_tgs_doc("21_cpu_chip", wrap_base_layer("CpuChip", [*pins, core, box], tilt=-6, rock_amp=3.5))


def icon_22_git_branch() -> dict[str, Any]:
    stem = shape_group("Stem", [sh_item(line_path(172, 160, 172, 352)), shape_stroke(WHITE, 36)])
    curve = shape_group(
        "Curve",
        [
            sh_item(bezier_path([(172, 306), (336, 198)], [(0, 0), (0, 62)], [(0, -68), (0, 0)], closed=False)),
            shape_stroke(WHITE, 36),
        ],
    )
    n1 = shape_group("N1", [sh_item(circle_path(172, 144, 38)), shape_fill(WHITE, 26), shape_stroke(WHITE, 32)])
    n2 = shape_group("N2", [sh_item(circle_path(172, 368, 38)), shape_fill(WHITE, 26), shape_stroke(WHITE, 32)])
    n3_s = anim_nd([(0, [100, 100], EASE_LINEAR), (35, [100, 100], EASE_EXP_DECEL), (56, [124, 124], EASE_SMOOTH), (84, [100, 100], EASE_LINEAR), (120, [100, 100], None)])
    n3 = shape_group("N3", [sh_item(circle_path(0, 0, 38)), shape_fill(WHITE, 30), shape_stroke(WHITE, 32)], p=(336, 178), s=n3_s)
    pulse = dot_group(
        "Pulse",
        0,
        0,
        16,
        WHITE,
        p=anim_nd([(0, [172, 368], EASE_EXP_DECEL), (25, [172, 286], EASE_SMOOTH), (56, [336, 178], EASE_LINEAR), (120, [172, 368], None)], is_spatial=True),
        opacity=anim_1d([(0, 0, EASE_EXP_DECEL), (10, 100, EASE_LINEAR), (52, 100, EASE_EXP_ACCEL), (66, 0, EASE_LINEAR), (120, 0, None)]),
    )
    return make_tgs_doc("22_git_branch", wrap_base_layer("GitBranch", [pulse, n1, n2, n3, curve, stem], tilt=-6, rock_amp=3, squash=False))


def icon_23_wrench_build() -> dict[str, Any]:
    wrench_pts = [
        (288, 120), (326, 132), (296, 178), (338, 220), (384, 190), (394, 228),
        (370, 268), (308, 274), (188, 392), (140, 394), (120, 348), (240, 228), (246, 160),
    ]
    wrench = shape_group(
        "Wrench",
        [sh_item(rounded_poly(wrench_pts, 18, closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)],
        p=(256, 256),
        a=(256, 256),
        r=spring_1d(0, -18, t0=6, t_peak=26, t_under=50, t_settle=82),
    )
    nut_pts = [(126 + 46 * math.cos(i * math.pi / 3), 146 + 46 * math.sin(i * math.pi / 3)) for i in range(6)]
    nut = shape_group(
        "Nut",
        [sh_item(rounded_poly(nut_pts, 12)), shape_fill(WHITE, 22), shape_stroke(WHITE, 28)],
        p=(126, 146),
        a=(126, 146),
        r=anim_1d([(0, 0, EASE_EXP_DECEL), (55, 60, EASE_LINEAR), (120, 60, None)]),
    )
    return make_tgs_doc("23_wrench_build", [layer_shape(1, "WrenchLayer", [nut, wrench], p=(256, 256), a=(256, 256))])


def icon_24_terminal_display() -> dict[str, Any]:
    screen = shape_group("Screen", [sh_item(pill_rect_path(256, 222, 316, 214, 48)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    stand = shape_group("Stand", [sh_item(rounded_poly([(256, 330), (256, 382), (184, 382), (328, 382)], 6, closed=False)), shape_stroke(WHITE, 36)])
    wave_line = shape_group(
        "Line",
        [sh_item(rounded_poly([(174, 212), (222, 212)], 8, closed=False)), sh_item(rounded_poly([(174, 260), (288, 260)], 8, closed=False)), shape_stroke(WHITE, 30)],
        o=anim_1d([(0, 100, EASE_SMOOTH), (60, 55, EASE_SMOOTH), (120, 100, None)]),
    )
    sp = sparkle_group("Sp", 336, 182, 22, t_start=12, t_peak=36, t_end=82, color=WHITE)
    return make_tgs_doc("24_terminal_display", wrap_base_layer("Display", [sp, wave_line, stand, screen], tilt=-7, rock_amp=3.5))


def icon_25_database_stack() -> dict[str, Any]:
    layers = []
    for idx, (y, t0) in enumerate([(326, 20), (256, 10), (186, 0)]):
        dy = -16 if idx == 2 else (12 if idx == 0 else -4)
        pos = bounce_pos(0, 0, dx=0, dy=dy, t0=t0, t_peak=t0 + 24, t_under=t0 + 48, t_settle=t0 + 76, dim3=False)
        pill = shape_group(f"Tier{idx}", [sh_item(pill_rect_path(256, y, 276, 62, 31)), shape_fill(WHITE, 20 if idx < 2 else 28), shape_stroke(WHITE, 32)], p=pos)
        dot = dot_group(f"Led{idx}", 162, y, 11, WHITE, p=pos)
        layers.extend([dot, pill])
    return make_tgs_doc("25_database_stack", wrap_base_layer("Database", layers, tilt=-6, rock_amp=3.5, squash=False))


def icon_26_cloud_sync() -> dict[str, Any]:
    cloud_pts = [(146, 336), (108, 294), (132, 226), (192, 166), (282, 152), (350, 208), (402, 256), (380, 336)]
    cloud = shape_group("Cloud", [sh_item(rounded_poly(cloud_pts, 44, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    arrow = shape_group(
        "UpArrow",
        [
            sh_item(line_path(256, 314, 256, 222)),
            sh_item(rounded_poly([(218, 254), (256, 214), (294, 254)], 10, closed=False)),
            shape_stroke(WHITE, 32),
        ],
        p=bounce_pos(0, 0, dx=0, dy=-16, t0=10, t_peak=30, t_under=52, t_settle=78, dim3=False),
    )
    return make_tgs_doc("26_cloud_sync", wrap_base_layer("CloudSync", [arrow, cloud], tilt=-4, rock_amp=3.5, bob_dy=-10))


def icon_27_key_access() -> dict[str, Any]:
    bow = shape_group("Bow", [sh_item(circle_path(164, 256, 62)), shape_fill(WHITE, 20), shape_stroke(WHITE, 38)])
    shaft = shape_group("Shaft", [sh_item(rounded_poly([(228, 256), (392, 256), (392, 314)], 14, closed=False)), shape_stroke(WHITE, 38)])
    tooth = shape_group("Tooth", [sh_item(line_path(332, 256, 332, 302)), shape_stroke(WHITE, 34)])
    sp = sparkle_group("Glint", 374, 192, 24, t_start=16, t_peak=40, t_end=84, color=WHITE)
    return make_tgs_doc("27_key_access", wrap_base_layer("Key", [sp, tooth, shaft, bow], tilt=-24, rock_amp=10))


def icon_28_lock_secure() -> dict[str, Any]:
    body = shape_group(
        "LockBody",
        [sh_item(pill_rect_path(256, 308, 232, 170, 44)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)],
        p=(256, 308),
        a=(256, 308),
        s=squash_scale(t0=16, t_squash=30, t_stretch=48, t_rebound=68, t_settle=88),
    )
    shackle = shape_group(
        "Shackle",
        [sh_item(rounded_poly([(180, 222), (180, 128), (332, 128), (332, 222)], 68, closed=False)), shape_stroke(WHITE, 38)],
        p=bounce_pos(0, 0, dx=0, dy=-22, t0=4, t_peak=22, t_under=38, t_settle=62, dim3=False),
    )
    keyhole = dot_group("Keyhole", 256, 308, 24, WHITE)
    return make_tgs_doc("28_lock_secure", [layer_shape(1, "Lock", [keyhole, body, shackle], p=(256, 256), a=(256, 256), r=-6)])


def icon_29_palette_brush() -> dict[str, Any]:
    pal_v = [(256, 114), (390, 162), (400, 272), (318, 298), (322, 370), (240, 398), (120, 340), (118, 196)]
    pal = shape_group("Palette", [sh_item(rounded_poly(pal_v, 46, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    dots = []
    for idx, (dx, dy, ph) in enumerate([(192, 214, 0), (278, 184, 14), (174, 300, 28)]):
        sc = anim_nd([(0, [100, 100], EASE_LINEAR), (ph + 4, [100, 100], EASE_EXP_DECEL), (ph + 24, [134, 134], EASE_SMOOTH), (ph + 48, [100, 100], EASE_LINEAR), (TOTAL_FRAMES, [100, 100], None)])
        dots.append(dot_group(f"Paint{idx}", dx, dy, 22, WHITE, s=sc))
    return make_tgs_doc("29_palette_brush", wrap_base_layer("Palette", [*dots, pal], tilt=-10, rock_amp=5))


def icon_30_layers_stack() -> dict[str, Any]:
    layers = []
    for idx, (y_base, t_off) in enumerate([(324, 16), (256, 8), (188, 0)]):
        dy = -26 if idx == 2 else (26 if idx == 0 else 0)
        pos = bounce_pos(0, y_base - 256, dx=0, dy=dy, t0=t_off, t_peak=28 + t_off, t_under=52 + t_off, t_settle=84 + t_off, dim3=False)
        diamond = rounded_poly([(256, 194), (398, 256), (256, 318), (114, 256)], 22, closed=True)
        layers.append(shape_group(f"Card{idx}", [sh_item(diamond), shape_fill(WHITE, 18 if idx < 2 else 26), shape_stroke(WHITE, 34)], p=pos))
    return make_tgs_doc("30_layers_stack", [layer_shape(1, "Layers", layers, p=(256, 256), a=(256, 256), r=-6)])


def icon_31_eye_preview() -> dict[str, Any]:
    eye_open = bezier_path([(104, 256), (256, 156), (408, 256), (256, 356)], [(-36, 50), (-74, 0), (-36, -50), (74, 0)], [(36, -50), (74, 0), (36, 50), (-74, 0)], closed=True)
    eye_closed = bezier_path([(104, 256), (256, 256), (408, 256), (256, 256)], [(-36, 0), (-74, 0), (-36, 0), (74, 0)], [(36, 0), (74, 0), (36, 0), (-74, 0)], closed=True)
    eye_path = anim_path([(0, eye_open, EASE_LINEAR), (38, eye_open, EASE_EXP_ACCEL), (48, eye_closed, EASE_EXP_DECEL), (60, eye_open, EASE_LINEAR), (120, eye_open, None)])
    eye = shape_group("Eye", [sh_item(eye_path), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    pupil_p = anim_nd([(0, [256, 256], EASE_SMOOTH), (22, [284, 252], EASE_LINEAR), (64, [230, 256], EASE_SMOOTH), (92, [256, 256], EASE_LINEAR), (120, [256, 256], None)], is_spatial=True)
    pupil_s = anim_nd([(0, [100, 100], EASE_LINEAR), (40, [100, 100], EASE_EXP_ACCEL), (48, [100, 10], EASE_EXP_DECEL), (58, [100, 100], EASE_LINEAR), (120, [100, 100], None)])
    pupil = shape_group("Pupil", [sh_item(circle_path(0, 0, 44)), shape_fill(WHITE, 34), shape_stroke(WHITE, 30)], p=pupil_p, s=pupil_s)
    return make_tgs_doc("31_eye_preview", [layer_shape(1, "EyeLayer", [pupil, eye], p=(256, 256), a=(256, 256), r=-6)])


def icon_32_camera_snap() -> dict[str, Any]:
    body = shape_group("CameraBody", [sh_item(pill_rect_path(256, 272, 304, 212, 50)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    bump = shape_group("Bump", [sh_item(rounded_poly([(184, 166), (210, 128), (302, 128), (328, 166)], 14, closed=False)), shape_stroke(WHITE, 34)])
    lens = shape_group(
        "Lens",
        [sh_item(circle_path(0, 0, 56)), shape_fill(WHITE, 26), shape_stroke(WHITE, 34)],
        p=(256, 276),
        s=anim_nd([(0, [100, 100], EASE_LINEAR), (16, [100, 100], EASE_EXP_DECEL), (30, [78, 78], EASE_SMOOTH), (48, [112, 112], EASE_SMOOTH), (70, [100, 100], EASE_LINEAR), (120, [100, 100], None)]),
    )
    flash = sparkle_group("Flash", 352, 206, 24, t_start=12, t_peak=26, t_end=58, color=WHITE)
    return make_tgs_doc("32_camera_snap", wrap_base_layer("Camera", [flash, lens, bump, body], tilt=-7, rock_amp=3.5))


def icon_33_play_capsule() -> dict[str, Any]:
    frame = shape_group("Frame", [sh_item(squircle_path(256, 256, 156, 156, 0.72)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    tri_s = anim_nd([(0, [100, 100], EASE_EXP_DECEL), (22, [120, 120], EASE_SMOOTH), (46, [92, 92], EASE_SMOOTH), (72, [100, 100], EASE_LINEAR), (120, [100, 100], None)])
    tri = shape_group("PlayTri", [sh_item(rounded_poly([(-36, -56), (58, 0), (-36, 56)], 18, closed=True)), shape_fill(WHITE, 30), shape_stroke(WHITE, 34)], p=(266, 256), s=tri_s)
    return make_tgs_doc("33_play_capsule", wrap_base_layer("Play", [tri, frame], tilt=-8, rock_amp=4))


def icon_34_music_note() -> dict[str, Any]:
    stem = shape_group("Stems", [sh_item(rounded_poly([(204, 330), (204, 150), (350, 124), (350, 300)], 18, closed=False)), shape_stroke(WHITE, 36)])
    beam2 = shape_group("Beam2", [sh_item(line_path(204, 202, 350, 176)), shape_stroke(WHITE, 28)])
    n1 = shape_group("NoteL", [sh_item(circle_path(0, 0, 42, 33)), shape_fill(WHITE, 28), shape_stroke(WHITE, 34)], p=(168, 340), r=-20)
    n2 = shape_group("NoteR", [sh_item(circle_path(0, 0, 42, 33)), shape_fill(WHITE, 28), shape_stroke(WHITE, 34)], p=(314, 310), r=-20)
    return make_tgs_doc("34_music_note", wrap_base_layer("Music", [n1, n2, beam2, stem], tilt=-6, rock_amp=8, bob_dy=-14))


def icon_35_sliders_tune() -> dict[str, Any]:
    groups = []
    for idx, (y, x_a, x_b, ph) in enumerate([(168, 198, 314, 0), (256, 318, 194, 20), (344, 212, 302, 40)]):
        groups.append(shape_group(f"Track{idx}", [sh_item(line_path(118, y, 394, y)), shape_stroke(WHITE, 32)]))
        mid, amp = (x_a + x_b) / 2.0, (x_b - x_a) / 2.0
        kfs = [(s * 30, [mid - amp * math.cos(2 * math.pi * ((s * 30 + ph) / TOTAL_FRAMES)), y], EASE_SMOOTH if s < 4 else None) for s in range(5)]
        knob = shape_group(f"Knob{idx}", [sh_item(circle_path(0, 0, 30)), shape_fill(WHITE, 34), shape_stroke(WHITE, 32)], p=anim_nd(kfs, is_spatial=True))
        groups.insert(0, knob)
    return make_tgs_doc("35_sliders_tune", [layer_shape(1, "Sliders", groups, p=(256, 256), a=(256, 256), r=-6)])


def icon_36_crown_pro() -> dict[str, Any]:
    pts = [(122, 334), (108, 188), (190, 246), (256, 146), (322, 246), (404, 188), (390, 334)]
    crown = shape_group("Crown", [sh_item(rounded_poly(pts, 18, closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)])
    base = shape_group("BaseBar", [sh_item(line_path(138, 372, 374, 372)), shape_stroke(WHITE, 32)])
    gems = [
        dot_group("GemL", 108, 166, 16, WHITE, s=squash_scale(t0=0)),
        dot_group("GemC", 256, 122, 20, WHITE, s=squash_scale(t0=14)),
        dot_group("GemR", 404, 166, 16, WHITE, s=squash_scale(t0=28)),
    ]
    return make_tgs_doc("36_crown_pro", wrap_base_layer("CrownLayer", [*gems, base, crown], tilt=-6, rock_amp=5, bob_dy=-10))


def icon_37_gem_diamond() -> dict[str, Any]:
    pts = [(166, 140), (346, 140), (410, 224), (256, 394), (102, 224)]
    gem = shape_group("Gem", [sh_item(rounded_poly(pts, 18, closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 38)])
    facet = shape_group("Facet", [sh_item(line_path(118, 224, 394, 224)), sh_item(rounded_poly([(188, 150), (256, 380), (324, 150)], 8, closed=False)), shape_stroke(WHITE, 26)])
    sp = sparkle_group("Glint", 368, 128, 26, t_start=14, t_peak=38, t_end=84, color=WHITE)
    return make_tgs_doc("37_gem_diamond", wrap_base_layer("GemLayer", [sp, facet, gem], tilt=-8, rock_amp=6))


def icon_38_trophy_winner() -> dict[str, Any]:
    cup = shape_group("Cup", [sh_item(rounded_poly([(176, 134), (336, 134), (322, 262), (256, 304), (190, 262)], [16, 16, 48, 24, 48], closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)])
    handle_l = shape_group("HandleL", [sh_item(rounded_poly([(174, 154), (122, 154), (122, 224), (178, 236)], 24, closed=False)), shape_stroke(WHITE, 30)])
    handle_r = shape_group("HandleR", [sh_item(rounded_poly([(338, 154), (390, 154), (390, 224), (334, 236)], 24, closed=False)), shape_stroke(WHITE, 30)])
    stem = shape_group("Stem", [sh_item(line_path(256, 306, 256, 368)), sh_item(line_path(190, 374, 322, 374)), shape_stroke(WHITE, 36)])
    sp = sparkle_group("Sp", 364, 118, 24, t_start=12, t_peak=34, t_end=78, color=WHITE)
    return make_tgs_doc("38_trophy_winner", wrap_base_layer("Trophy", [sp, stem, handle_l, handle_r, cup], tilt=-6, rock_amp=5, bob_dy=-10))


def icon_39_medal_award() -> dict[str, Any]:
    ribbon = shape_group("Ribbon", [sh_item(rounded_poly([(186, 108), (256, 172), (326, 108)], 12, closed=False)), shape_stroke(WHITE, 32)])
    badge = shape_group("MedalDisk", [sh_item(scallop_path(256, 294, 102, 12, lobes=10)), shape_fill(WHITE, 20), shape_stroke(WHITE, 34)])
    star = shape_group("MedalStar", [sh_item(star_5pt_path(256, 294, 50, 24, 8)), shape_fill(WHITE, 34), shape_stroke(WHITE, 20)])
    return make_tgs_doc("39_medal_award", [layer_shape(1, "Medal", [star, badge, ribbon], p=(256, 120), a=(256, 120), r=rock_1d(7, center=0))])


def icon_40_party_popper() -> dict[str, Any]:
    cone = shape_group("Cone", [sh_item(rounded_poly([(118, 384), (174, 204), (310, 340)], 24, closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 38)], p=bounce_pos(0, 0, dx=-10, dy=10, t0=6, t_peak=22, t_under=44, t_settle=70, dim3=False))
    stripe = shape_group("Stripe", [sh_item(line_path(160, 288, 224, 352)), shape_stroke(WHITE, 28)], p=bounce_pos(0, 0, dx=-10, dy=10, t0=6, t_peak=22, t_under=44, t_settle=70, dim3=False))
    c1 = dot_group("Conf1", 0, 0, 18, WHITE, p=anim_nd([(0, [260, 238], EASE_EXP_DECEL), (34, [358, 132], EASE_SMOOTH), (74, [382, 120], EASE_LINEAR), (120, [260, 238], None)], is_spatial=True), opacity=anim_1d([(0, 0, EASE_EXP_DECEL), (12, 100, EASE_LINEAR), (64, 100, EASE_EXP_ACCEL), (84, 0, EASE_LINEAR), (120, 0, None)]))
    c2 = dot_group("Conf2", 0, 0, 15, WHITE, p=anim_nd([(0, [276, 254], EASE_EXP_DECEL), (38, [396, 232], EASE_SMOOTH), (78, [408, 240], EASE_LINEAR), (120, [276, 254], None)], is_spatial=True), opacity=anim_1d([(0, 0, EASE_EXP_DECEL), (14, 100, EASE_LINEAR), (66, 100, EASE_EXP_ACCEL), (86, 0, EASE_LINEAR), (120, 0, None)]))
    sp = sparkle_group("Sp", 282, 134, 28, t_start=12, t_peak=36, t_end=84, color=WHITE)
    return make_tgs_doc("40_party_popper", [layer_shape(1, "Party", [sp, c1, c2, stripe, cone], p=(256, 256), a=(256, 256))])


def icon_41_clap_hands() -> dict[str, Any]:
    palm_l_pts = [(-38, -90), (12, -92), (22, -14), (50, -34), (58, 4), (26, 82), (-28, 82), (-48, 12)]
    palm_r_pts = [(-12, -92), (38, -90), (48, 12), (28, 82), (-26, 82), (-58, 4), (-50, -34), (-22, -14)]
    left_hand = shape_group("HandL", [sh_item(rounded_poly(palm_l_pts, 18, closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 32)], p=anim_nd([(0, [186, 298], EASE_EXP_DECEL), (24, [220, 292], EASE_SMOOTH), (50, [178, 300], EASE_SMOOTH), (80, [186, 298], EASE_LINEAR), (120, [186, 298], None)], is_spatial=True), r=anim_1d([(0, -22, EASE_EXP_DECEL), (24, -8, EASE_SMOOTH), (50, -28, EASE_SMOOTH), (80, -22, EASE_LINEAR), (120, -22, None)]))
    right_hand = shape_group("HandR", [sh_item(rounded_poly(palm_r_pts, 18, closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 32)], p=anim_nd([(0, [326, 298], EASE_EXP_DECEL), (24, [292, 292], EASE_SMOOTH), (50, [334, 300], EASE_SMOOTH), (80, [326, 298], EASE_LINEAR), (120, [326, 298], None)], is_spatial=True), r=anim_1d([(0, 22, EASE_EXP_DECEL), (24, 8, EASE_SMOOTH), (50, 28, EASE_SMOOTH), (80, 22, EASE_LINEAR), (120, 22, None)]))
    pops = []
    for idx, (px, py, ang) in enumerate([(256, 130, 0), (182, 148, -32), (330, 148, 32)]):
        op = anim_1d([(0, 0, EASE_LINEAR), (18, 0, EASE_EXP_DECEL), (28, 100, EASE_SMOOTH), (56, 0, EASE_LINEAR), (120, 0, None)])
        pops.append(shape_group(f"Pop{idx}", [sh_item(line_path(0, 0, 0, -30)), shape_stroke(WHITE, 28)], p=(px, py), r=ang, o=op))
    return make_tgs_doc("41_clap_hands", [layer_shape(1, "Clap", [*pops, left_hand, right_hand], p=(256, 256), a=(256, 256))])


def icon_42_smile_wink() -> dict[str, Any]:
    face = shape_group("Face", [sh_item(squircle_path(256, 256, 152, 152, 0.76)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    eye_l = dot_group("EyeL", 202, 230, 20, WHITE)
    eye_r_s = anim_nd([(0, [100, 100], EASE_LINEAR), (20, [100, 100], EASE_EXP_ACCEL), (30, [120, 18], EASE_EXP_DECEL), (56, [120, 18], EASE_SMOOTH), (70, [100, 100], EASE_LINEAR), (120, [100, 100], None)])
    eye_r = dot_group("EyeR", 310, 230, 20, WHITE, s=eye_r_s)
    smile = shape_group("Smile", [sh_item(arc_path(256, 266, 66, 24, 156)), shape_stroke(WHITE, 34)])
    return make_tgs_doc("42_smile_wink", wrap_base_layer("SmileWink", [smile, eye_l, eye_r, face], tilt=-8, rock_amp=6))


def icon_43_people_team() -> dict[str, Any]:
    main_head = shape_group("Head1", [sh_item(circle_path(218, 182, 50)), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)])
    main_body = shape_group("Body1", [sh_item(rounded_poly([(116, 374), (132, 276), (304, 276), (320, 374)], 44, closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 36)])
    sec_head = shape_group("Head2", [sh_item(circle_path(336, 202, 38)), shape_fill(WHITE, 24), shape_stroke(WHITE, 32)], p=bob_pos(0, 0, dy=-10, phase=20, dim3=False))
    sec_arc = shape_group("Body2", [sh_item(arc_path(336, 362, 70, 280, 355)), shape_stroke(WHITE, 32)], p=bob_pos(0, 0, dy=-10, phase=20, dim3=False))
    return make_tgs_doc("43_people_team", wrap_base_layer("Team", [sec_arc, sec_head, main_body, main_head], tilt=-5, rock_amp=3.5))


def icon_44_paper_plane() -> dict[str, Any]:
    plane_pts = [(106, 236), (398, 130), (312, 382), (242, 282)]
    plane = shape_group("Plane", [sh_item(rounded_poly(plane_pts, 18, closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 38)])
    fold = shape_group("Fold", [sh_item(line_path(242, 282, 382, 144)), shape_stroke(WHITE, 28)])
    trail = shape_group("Trail", [sh_item(line_path(98, 372, 160, 328)), shape_stroke(WHITE, 28)], o=anim_1d([(0, 40, EASE_SMOOTH), (60, 100, EASE_SMOOTH), (120, 40, None)]))
    return make_tgs_doc("44_paper_plane", wrap_base_layer("PaperPlane", [trail, fold, plane], tilt=-4, rock_amp=7, bob_dy=-14))


def icon_45_globe_web() -> dict[str, Any]:
    outer = shape_group("Globe", [sh_item(circle_path(256, 256, 150)), shape_fill(WHITE, 18), shape_stroke(WHITE, 38)])
    eq = shape_group("Equator", [sh_item(line_path(108, 256, 404, 256)), shape_stroke(WHITE, 30)])
    m_left = circle_path(256, 256, 78, 150)
    m_thin = circle_path(256, 256, 14, 150)
    m_wide = circle_path(256, 256, 112, 150)
    meridian_anim = anim_path([(0, m_left, EASE_SMOOTH), (35, m_thin, EASE_SMOOTH), (70, m_wide, EASE_SMOOTH), (120, m_left, None)])
    meridian = shape_group("Meridian", [sh_item(meridian_anim), shape_stroke(WHITE, 30)])
    return make_tgs_doc("45_globe_web", [layer_shape(1, "GlobeLayer", [meridian, eq, outer], p=(256, 256), a=(256, 256), r=-8)])


def icon_46_link_chain() -> dict[str, Any]:
    link_l = shape_group("LinkL", [sh_item(pill_rect_path(0, 0, 172, 96, 48)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)], p=bounce_pos(206, 306, dx=-12, dy=12, t0=8, t_peak=28, t_under=52, t_settle=78, dim3=False), r=-45)
    link_r = shape_group("LinkR", [sh_item(pill_rect_path(0, 0, 172, 96, 48)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)], p=bounce_pos(306, 206, dx=12, dy=-12, t0=8, t_peak=28, t_under=52, t_settle=78, dim3=False), r=-45)
    return make_tgs_doc("46_link_chain", [layer_shape(1, "Link", [link_r, link_l], p=(256, 256), a=(256, 256), r=rock_1d(4))])


def icon_47_book_docs() -> dict[str, Any]:
    page_l = shape_group("PageL", [sh_item(rounded_poly([(256, 174), (118, 148), (118, 346), (256, 374)], 18, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    page_r = shape_group("PageR", [sh_item(rounded_poly([(256, 174), (394, 148), (394, 346), (256, 374)], 18, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 36)])
    ribbon = shape_group("Ribbon", [sh_item(rounded_poly([(310, 162), (310, 260), (332, 238), (354, 260), (354, 156)], 6, closed=False)), shape_stroke(WHITE, 28)], p=bob_pos(0, 0, dy=-8, phase=10, dim3=False))
    return make_tgs_doc("47_book_docs", wrap_base_layer("Book", [ribbon, page_l, page_r], tilt=-6, rock_amp=4.5))


def icon_48_folder_pack() -> dict[str, Any]:
    back = shape_group("Back", [sh_item(rounded_poly([(118, 142), (222, 142), (252, 180), (394, 180), (394, 364), (118, 364)], 28, closed=True)), shape_fill(WHITE, 16), shape_stroke(WHITE, 36)])
    card = shape_group("Card", [sh_item(pill_rect_path(256, 232, 200, 90, 22)), shape_fill(WHITE, 28), shape_stroke(WHITE, 28)], p=bounce_pos(0, 0, dx=0, dy=-28, t0=10, t_peak=32, t_under=58, t_settle=84, dim3=False))
    front = shape_group("Front", [sh_item(pill_rect_path(256, 290, 276, 148, 30)), shape_fill(WHITE, 24), shape_stroke(WHITE, 36)])
    return make_tgs_doc("48_folder_pack", wrap_base_layer("Folder", [front, card, back], tilt=-7, rock_amp=4))


def icon_49_hourglass_soon() -> dict[str, Any]:
    top_cap = shape_group("TopCap", [sh_item(line_path(164, 122, 348, 122)), shape_stroke(WHITE, 36)])
    bot_cap = shape_group("BotCap", [sh_item(line_path(164, 390, 348, 390)), shape_stroke(WHITE, 36)])
    glass = shape_group("Glass", [sh_item(rounded_poly([(180, 128), (332, 128), (268, 256), (332, 384), (180, 384), (244, 256)], 18, closed=True)), shape_fill(WHITE, 18), shape_stroke(WHITE, 34)])
    sand = dot_group("Sand", 256, 340, 20, WHITE, s=squash_scale(sx_sq=120, sy_sq=80, sx_st=90, sy_st=115))
    rot = anim_1d([(0, 0, EASE_LINEAR), (52, 0, EASE_EXP_DECEL), (96, 180, EASE_SMOOTH), (120, 180, None)])
    return make_tgs_doc("49_hourglass_soon", [layer_shape(1, "Hourglass", [sand, glass, top_cap, bot_cap], p=(256, 256), a=(256, 256), r=rot)])


def icon_50_coffee_chill() -> dict[str, Any]:
    cup = shape_group("Cup", [sh_item(rounded_poly([(148, 212), (328, 212), (316, 382), (160, 382)], [16, 16, 56, 56], closed=True)), shape_fill(WHITE, 20), shape_stroke(WHITE, 38)])
    handle = shape_group("Handle", [sh_item(arc_path(328, 288, 50, -78, 78)), shape_stroke(WHITE, 34)])
    s1 = shape_group("Steam1", [sh_item(bezier_path([(210, 170), (220, 108)], [(18, 22), (0, 0)], [(-18, -24), (0, 0)], closed=False)), shape_stroke(WHITE, 28)], p=bob_pos(0, 0, dx=6, dy=-12, phase=0, dim3=False), o=anim_1d([(0, 50, EASE_SMOOTH), (60, 100, EASE_SMOOTH), (120, 50, None)]))
    s2 = shape_group("Steam2", [sh_item(bezier_path([(268, 170), (278, 108)], [(18, 22), (0, 0)], [(-18, -24), (0, 0)], closed=False)), shape_stroke(WHITE, 28)], p=bob_pos(0, 0, dx=-6, dy=-12, phase=30, dim3=False), o=anim_1d([(0, 100, EASE_SMOOTH), (60, 50, EASE_SMOOTH), (120, 100, None)]))
    return make_tgs_doc("50_coffee_chill", wrap_base_layer("Coffee", [s1, s2, handle, cup], tilt=-8, rock_amp=5))


ICONS_21_50 = [
    ("21_cpu_chip", icon_21_cpu_chip, "🤖"),
    ("22_git_branch", icon_22_git_branch, "🌿"),
    ("23_wrench_build", icon_23_wrench_build, "🔧"),
    ("24_terminal_display", icon_24_terminal_display, "🖥️"),
    ("25_database_stack", icon_25_database_stack, "🗄️"),
    ("26_cloud_sync", icon_26_cloud_sync, "☁️"),
    ("27_key_access", icon_27_key_access, "🔑"),
    ("28_lock_secure", icon_28_lock_secure, "🔒"),
    ("29_palette_brush", icon_29_palette_brush, "🎨"),
    ("30_layers_stack", icon_30_layers_stack, "📚"),
    ("31_eye_preview", icon_31_eye_preview, "👀"),
    ("32_camera_snap", icon_32_camera_snap, "📸"),
    ("33_play_capsule", icon_33_play_capsule, "▶️"),
    ("34_music_note", icon_34_music_note, "🎵"),
    ("35_sliders_tune", icon_35_sliders_tune, "🎛️"),
    ("36_crown_pro", icon_36_crown_pro, "👑"),
    ("37_gem_diamond", icon_37_gem_diamond, "💎"),
    ("38_trophy_winner", icon_38_trophy_winner, "🏆"),
    ("39_medal_award", icon_39_medal_award, "🏅"),
    ("40_party_popper", icon_40_party_popper, "🎉"),
    ("41_clap_hands", icon_41_clap_hands, "👏"),
    ("42_smile_wink", icon_42_smile_wink, "😉"),
    ("43_people_team", icon_43_people_team, "👥"),
    ("44_paper_plane", icon_44_paper_plane, "✈️"),
    ("45_globe_web", icon_45_globe_web, "🌐"),
    ("46_link_chain", icon_46_link_chain, "🔗"),
    ("47_book_docs", icon_47_book_docs, "📖"),
    ("48_folder_pack", icon_48_folder_pack, "📁"),
    ("49_hourglass_soon", icon_49_hourglass_soon, "⏳"),
    ("50_coffee_chill", icon_50_coffee_chill, "☕"),
]
