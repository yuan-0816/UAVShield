"""Geometry and normalization for per-usage image edit state (ticket 18/07).

The edit state lives in the original image pixel coordinate system. The
image content transform is

    T(p) = c + t + s * R(theta) * F * (p - c)

where c is the image center, s the scale, theta the rotation in degrees, t
the translation and F = diag(flip_x, flip_y). The crop window is an
axis-aligned rectangle of the same plane; the rendered result is that window
showing the transformed content.

Since ticket 07 the transformed image no longer has to cover the crop: a
rotated image may leave transparent corners. The crop only has to stay inside
the axis-aligned bounds of the transformed image, and the image has to keep
overlapping the crop so it cannot be panned completely out of sight.

Both the backend (this module) and the frontend projection keep the same
rules, so a state normalized here renders identically in the editor.
"""

from __future__ import annotations

import math

from uavshield.inspection_work.models import ImageEditState, InspectionCanvasNode
from uavshield.projects.validation import ProjectIssue

# Geometry is rounded to this many decimals so stored states compare equal
# across round trips instead of carrying float noise.
PRECISION = 4

# Sizes are floored here so rounding can never store a non-positive size.
MIN_SIZE = 0.0001

# Smallest crop the mouse gestures may produce, in plane pixels.
MIN_CROP = 1.0

# Zoom limits of the editor wheel.
MIN_SCALE = 0.01
MAX_SCALE = 12.0

# The crop window catches the image if they overlap even slightly.
MIN_VISIBLE = 0.01

# Annotation strokes are stored in original image pixels (ticket 08): one
# pixel up to 3% of the source image's short edge, defaulting to 1%. Legacy
# thin/medium/thick values read as 0.5% / 1% / 2% of that edge.
MIN_STROKE_WIDTH = 1.0
MAX_STROKE_RATIO = 0.03
DEFAULT_STROKE_RATIO = 0.01
LEGACY_STROKE_RATIOS = {"thin": 0.005, "medium": 0.01, "thick": 0.02}


def _round(value: float) -> float:
    return round(value, PRECISION)


def _source_short_edge(edit: ImageEditState) -> float:
    return float(min(edit.source_width, edit.source_height))


def normalize_stroke_width(annotation_line_width: float | str, edit: ImageEditState) -> float:
    """Convert one annotation stroke to a clamped source-pixel value.

    Numeric values are kept in [1px, 3% of the short edge]; the legacy
    semantic values are read as 0.5% / 1% / 2% of that edge. The frontend
    uses the same constants and rounding so both sides store equal states.
    """

    short_edge = _source_short_edge(edit)
    if isinstance(annotation_line_width, str):
        value = LEGACY_STROKE_RATIOS[annotation_line_width] * short_edge
    else:
        value = float(annotation_line_width)
    max_width = max(MIN_STROKE_WIDTH, short_edge * MAX_STROKE_RATIO)
    return round(min(max(value, MIN_STROKE_WIDTH), max_width), PRECISION)


def wrap_rotation(degrees: float) -> float:
    """Wrap an angle into (-180, 180]."""

    wrapped = math.fmod(degrees + 180.0, 360.0)
    if wrapped <= 0.0:
        wrapped += 360.0
    return round(wrapped - 180.0, PRECISION)


def _transformed_point(edit: ImageEditState, x: float, y: float) -> tuple[float, float]:
    center_x = edit.source_width / 2
    center_y = edit.source_height / 2
    theta = math.radians(edit.rotation)
    cos_t = math.cos(theta)
    sin_t = math.sin(theta)
    dx = (x - center_x) * (-1.0 if edit.flip_x else 1.0)
    dy = (y - center_y) * (-1.0 if edit.flip_y else 1.0)
    return (
        center_x + edit.translate.x + edit.scale * (dx * cos_t - dy * sin_t),
        center_y + edit.translate.y + edit.scale * (dx * sin_t + dy * cos_t),
    )


def transformed_bounds(edit: ImageEditState) -> tuple[float, float, float, float]:
    """Axis-aligned bounds (x, y, width, height) of the transformed image."""

    corners = [
        _transformed_point(edit, 0.0, 0.0),
        _transformed_point(edit, float(edit.source_width), 0.0),
        _transformed_point(edit, float(edit.source_width), float(edit.source_height)),
        _transformed_point(edit, 0.0, float(edit.source_height)),
    ]
    xs = [x for x, _ in corners]
    ys = [y for _, y in corners]
    min_x = min(xs)
    max_x = max(xs)
    min_y = min(ys)
    max_y = max(ys)
    return min_x, min_y, max_x - min_x, max_y - min_y


def clamp_translation(edit: ImageEditState) -> tuple[float, float]:
    """Keep the image from leaving the crop window entirely.

    The image may partly leave the window so transparent corners show, but a
    little overlap always remains. Moving the image is additive on the plane
    bounds, so a per-axis box is exact.
    """

    origin_x, origin_y, origin_width, origin_height = transformed_bounds(
        edit.model_copy(
            update={"translate": edit.translate.model_copy(update={"x": 0.0, "y": 0.0})}
        )
    )
    crop = edit.crop
    visible = min(
        MIN_VISIBLE,
        crop.width / 2,
        crop.height / 2,
        origin_width / 2,
        origin_height / 2,
    )
    min_x = crop.x - (origin_x + origin_width) + visible
    max_x = crop.x + crop.width - origin_x - visible
    min_y = crop.y - (origin_y + origin_height) + visible
    max_y = crop.y + crop.height - origin_y - visible
    t_x = min(max(edit.translate.x, min_x), max_x) if min_x <= max_x else (min_x + max_x) / 2
    t_y = min(max(edit.translate.y, min_y), max_y) if min_y <= max_y else (min_y + max_y) / 2
    return _round(t_x), _round(t_y)


def _image_bounds(edit: ImageEditState) -> tuple[float, float, float, float]:
    """Transformed footprint before pan.

    Rotation and scale move the footprint; translation only shifts it. Crop
    constraints use the un-panned footprint so panning the image never drags
    the crop window along with it.
    """

    return transformed_bounds(
        edit.model_copy(
            update={"translate": edit.translate.model_copy(update={"x": 0.0, "y": 0.0})}
        )
    )


def _clamp_crop_to_bounds(edit: ImageEditState) -> ImageEditState:
    """Round the crop and pull it inside the transformed image bounds."""

    bounds_x, bounds_y, bounds_width, bounds_height = _image_bounds(edit)
    bounds_width = max(bounds_width, MIN_SIZE)
    bounds_height = max(bounds_height, MIN_SIZE)
    width = min(max(edit.crop.width, min(MIN_CROP, bounds_width)), bounds_width)
    height = min(max(edit.crop.height, min(MIN_CROP, bounds_height)), bounds_height)
    width = max(_round(width), MIN_SIZE)
    height = max(_round(height), MIN_SIZE)
    x = min(max(edit.crop.x, bounds_x), bounds_x + bounds_width - width)
    y = min(max(edit.crop.y, bounds_y), bounds_y + bounds_height - height)
    return edit.model_copy(
        update={
            "crop": edit.crop.model_copy(
                update={"x": _round(x), "y": _round(y), "width": width, "height": height}
            )
        }
    )


def normalize_image_edit(edit: ImageEditState) -> ImageEditState:
    """Bring one edit state into its canonical stored form.

    Normalization wraps the rotation into (-180, 180], clamps the crop into
    the transformed image bounds, keeps the image overlapping the crop and
    rounds geometry so round trips are stable. The scale is never raised to
    cover the crop anymore: transparent corners are part of the design.
    """

    normalized = edit.model_copy(
        update={
            "crop": edit.crop.model_copy(update={"width": max(edit.crop.width, MIN_SIZE)}),
            "rotation": wrap_rotation(edit.rotation),
            "scale": _round(min(max(edit.scale, MIN_SCALE), MAX_SCALE)),
            "translate": edit.translate.model_copy(
                update={"x": _round(edit.translate.x), "y": _round(edit.translate.y)}
            ),
            "annotations": [
                annotation.model_copy(
                    update={
                        "cx": round(annotation.cx, PRECISION),
                        "cy": round(annotation.cy, PRECISION),
                        "width": max(round(annotation.width, PRECISION), MIN_SIZE),
                        "height": max(round(annotation.height, PRECISION), MIN_SIZE),
                        "rotation": wrap_rotation(annotation.rotation),
                        "color": annotation.color.lower(),
                        "line_width": normalize_stroke_width(annotation.line_width, edit),
                    }
                )
                for annotation in edit.annotations
            ],
        }
    )
    with_crop = _clamp_crop_to_bounds(normalized)
    t_x, t_y = clamp_translation(with_crop)
    translated = with_crop.model_copy(
        update={"translate": with_crop.translate.model_copy(update={"x": t_x, "y": t_y})}
    )
    return _clamp_crop_to_bounds(translated)


MAX_ANNOTATIONS = 200


def normalize_figure_edits(nodes: list[InspectionCanvasNode]) -> list[InspectionCanvasNode]:
    """Normalize the edit state of every figure usage on these nodes.

    The structure itself is untouched unless a usage actually carries an
    edit state, so plain text saves keep their identity.
    """

    changed = False
    result: list[InspectionCanvasNode] = []
    for node in nodes:
        groups = node.figure_groups
        if not any(usage.edit is not None for group in groups for usage in group.usages):
            result.append(node)
            continue
        changed = True
        new_groups = [
            group.model_copy(
                update={
                    "usages": [
                        usage.model_copy(update={"edit": normalize_image_edit(usage.edit)})
                        if usage.edit is not None
                        else usage
                        for usage in group.usages
                    ]
                }
            )
            for group in groups
        ]
        result.append(node.model_copy(update={"figure_groups": new_groups}))
    return result if changed else nodes


def validate_image_edit(edit: ImageEditState, field_base: str) -> list[ProjectIssue]:
    """Structural checks normalization cannot fix (ticket 18).

    Geometry is normalized elsewhere; this rejects non-finite numbers,
    duplicate annotation ids inside one usage and runaway annotation counts
    so a saved state always stays renderable.
    """

    issues: list[ProjectIssue] = []

    def claim(field_path: str, message_key: str) -> None:
        issues.append(ProjectIssue(field_path, message_key))

    numbers: list[tuple[str, float]] = [
        (f"{field_base}.crop.x", edit.crop.x),
        (f"{field_base}.crop.y", edit.crop.y),
        (f"{field_base}.crop.width", edit.crop.width),
        (f"{field_base}.crop.height", edit.crop.height),
        (f"{field_base}.rotation", edit.rotation),
        (f"{field_base}.scale", edit.scale),
        (f"{field_base}.translate.x", edit.translate.x),
        (f"{field_base}.translate.y", edit.translate.y),
    ]
    for path, value in numbers:
        if not math.isfinite(value):
            claim(path, "errors.inspectionWork.imageEditNonFinite")

    if len(edit.annotations) > MAX_ANNOTATIONS:
        claim(f"{field_base}.annotations", "errors.inspectionWork.imageEditTooManyAnnotations")

    seen: set[str] = set()
    for index, annotation in enumerate(edit.annotations):
        annotation_path = f"{field_base}.annotations.{index}"
        if not math.isfinite(annotation.cx) or not math.isfinite(annotation.cy):
            claim(f"{annotation_path}.cx", "errors.inspectionWork.imageEditNonFinite")
        if not math.isfinite(annotation.width) or not math.isfinite(annotation.height):
            claim(f"{annotation_path}.width", "errors.inspectionWork.imageEditNonFinite")
        if not math.isfinite(annotation.rotation):
            claim(f"{annotation_path}.rotation", "errors.inspectionWork.imageEditNonFinite")
        if not isinstance(annotation.line_width, str) and not math.isfinite(annotation.line_width):
            claim(f"{annotation_path}.line_width", "errors.inspectionWork.imageEditNonFinite")
        if annotation.annotation_id in seen:
            claim(
                f"{annotation_path}.annotation_id",
                "errors.inspectionWork.imageEditDuplicateAnnotationId",
            )
        else:
            seen.add(annotation.annotation_id)
    return issues
