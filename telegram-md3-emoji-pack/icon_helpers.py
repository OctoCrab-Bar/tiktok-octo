"""Shared MD3 Expressive geometry and micro-animation helpers for all 50 icons."""

from __future__ import annotations

import math
from typing import Any

from lottie_builder import (
    CENTER,
    DEFAULT_SW,
    EASE_EXP_ACCEL,
    EASE_EXP_DECEL,
    EASE_LINEAR,
    EASE_SMOOTH,
    FILL_LAVENDER,
    FILL_SOFT,
    STROKE_BRIGHT,
    STROKE_LAVENDER,
    STROKE_MAIN,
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
    heart_path,
    layer_shape,
    pill_rect_path,
    rock_1d,
    rounded_poly,
    scallop_path,
    sh_item,
    shape_fill,
    shape_group,
    shape_stroke,
    shape_trim,
    sparkle_4pt_path,
    spring_1d,
    squash_scale,
    squircle_path,
    star_5pt_path,
    static_prop,
)


def line_path(x1: float, y1: float, x2: float, y2: float) -> dict[str, Any]:
    return bezier_path([(x1, y1), (x2, y2)], closed=False)


def dot_group(
    name: str,
    cx: float,
    cy: float,
    r: float = 15.0,
    color=STROKE_BRIGHT,
    opacity: float | dict = 100.0,
    s: tuple[float, float] | dict = (100.0, 100.0),
    p: tuple[float, float] | dict = (0.0, 0.0),
) -> dict[str, Any]:
    is_anim_p = isinstance(p, dict)
    return shape_group(
        name,
        [sh_item(circle_path(cx if is_anim_p else 0, cy if is_anim_p else 0, r)), shape_fill(color, opacity=100)],
        p=p if is_anim_p else (cx + p[0], cy + p[1]),
        s=s,
        o=opacity,
    )


def sparkle_group(
    name: str,
    cx: float,
    cy: float,
    radius: float = 28.0,
    t_start: int = 10,
    t_peak: int = 34,
    t_end: int = 76,
    color=STROKE_LAVENDER,
) -> dict[str, Any]:
    """Pop-in, rotate 90 deg, and pop-out MD3 4-point sparkle seamlessly inside 120f."""
    sc = anim_nd(
        [
            (0, [0, 0], EASE_LINEAR),
            (t_start, [0, 0], EASE_EXP_DECEL),
            (t_peak, [118, 118], EASE_SMOOTH),
            ((t_peak + t_end) // 2, [96, 96], EASE_EXP_ACCEL),
            (t_end, [0, 0], EASE_LINEAR),
            (TOTAL_FRAMES, [0, 0], None),
        ],
        is_spatial=False,
    )
    rot = anim_1d(
        [
            (0, 0, EASE_LINEAR),
            (t_start, -25, EASE_EXP_DECEL),
            (t_end, 65, EASE_LINEAR),
            (TOTAL_FRAMES, 65, None),
        ]
    )
    op = anim_1d(
        [
            (0, 0, EASE_LINEAR),
            (t_start, 0, EASE_EXP_DECEL),
            (t_start + 8, 100, EASE_LINEAR),
            (t_end - 10, 100, EASE_EXP_ACCEL),
            (t_end, 0, EASE_LINEAR),
            (TOTAL_FRAMES, 0, None),
        ]
    )
    return shape_group(
        name,
        [
            sh_item(sparkle_4pt_path(0, 0, radius)),
            shape_fill(color, opacity=100),
        ],
        p=(cx, cy),
        s=sc,
        r=rot,
        o=op,
    )


def pulse_ring_group(
    name: str,
    cx: float,
    cy: float,
    r: float = 110.0,
    sw: float = 16.0,
    color=STROKE_LAVENDER,
    t0: int = 12,
    t1: int = 72,
) -> dict[str, Any]:
    """Subtle expanding MD3 ripple ring that fades cleanly."""
    sc = anim_nd(
        [
            (0, [70, 70], EASE_LINEAR),
            (t0, [72, 72], EASE_EXP_DECEL),
            (t1, [122, 122], EASE_LINEAR),
            (TOTAL_FRAMES, [70, 70], None),
        ],
        is_spatial=False,
    )
    op = anim_1d(
        [
            (0, 0, EASE_LINEAR),
            (t0, 0, EASE_EXP_DECEL),
            (t0 + 10, 65, EASE_SMOOTH),
            (t1, 0, EASE_LINEAR),
            (TOTAL_FRAMES, 0, None),
        ]
    )
    return shape_group(
        name,
        [sh_item(circle_path(0, 0, r)), shape_stroke(color, width=sw)],
        p=(cx, cy),
        s=sc,
        o=op,
    )


def trim_draw_anim(t_draw_end: int = 38, t_hold: int = 86, t_erase_end: int = 114) -> dict[str, Any]:
    """Smooth draw-and-reset trim end for clean continuous looping."""
    return anim_1d(
        [
            (0, 100, EASE_LINEAR),
            (10, 100, EASE_EXP_ACCEL),
            (32, 0, EASE_EXP_DECEL),
            (t_draw_end + 28, 100, EASE_LINEAR),
            (TOTAL_FRAMES, 100, None),
        ]
    )


def wrap_base_layer(
    name: str,
    groups: list[dict[str, Any]],
    tilt: float = -8.0,
    rock_amp: float = 4.0,
    squash: bool = True,
    bob_dy: float = 0.0,
) -> list[dict[str, Any]]:
    """Standard single-layer expressive wrapper with playful MD3 tilt, rock, and squash."""
    r_prop = rock_1d(rock_amp, center=tilt) if rock_amp != 0 else tilt
    s_prop = squash_scale() if squash else (100.0, 100.0)
    p_prop = bob_pos(CENTER, CENTER, dy=bob_dy) if bob_dy != 0 else (CENTER, CENTER)
    return [
        layer_shape(
            1,
            name,
            groups,
            p=p_prop,
            a=(CENTER, CENTER),
            s=s_prop,
            r=r_prop,
        )
    ]
