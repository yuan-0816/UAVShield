"""Geometry and normalization for per-usage image edit state (ticket 18).

The edit state lives in the original image pixel coordinate system. The
image content transform is

    T(p) = c + t + s * R(theta) * (p - c)

where c is the image center, s the scale, theta the rotation in degrees and
t the translation. The crop window is an axis-aligned rectangle of the same
plane; the rendered result is that window showing the transformed content.
To never show blank edges, T(image) must cover the crop window, which gives
a closed-form minimum scale and a bounded feasible translation:

    v = R(-theta) * (q - c - t)          for every crop corner q
    coverage  <=>  |v.x| / s <= W/2 and |v.y| / s <= H/2
    minScale  =  max over corners of max(2|v.x|/W, 2|v.y|/H)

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


def wrap_rotation(degrees: float) -> float:
    """Wrap an angle into (-180, 180]."""

    wrapped = math.fmod(degrees + 180.0, 360.0)
    if wrapped <= 0.0:
        wrapped += 360.0
    return round(wrapped - 180.0, PRECISION)


def _corners(edit: ImageEditState) -> list[tuple[float, float]]:
    crop = edit.crop
    return [
        (crop.x, crop.y),
        (crop.x + crop.width, crop.y),
        (crop.x, crop.y + crop.height),
        (crop.x + crop.width, crop.y + crop.height),
    ]


def min_scale(edit: ImageEditState) -> float:
    """Smallest content scale whose transformed image covers the crop window.

    Depends on rotation, translation and crop; independent of the current
    scale, so callers can always raise ``scale`` to this value.
    """

    width = edit.source_width
    height = edit.source_height
    center_x = width / 2
    center_y = height / 2
    theta = math.radians(edit.rotation)
    cos_t = math.cos(theta)
    sin_t = math.sin(theta)
    needed = 0.0
    for corner_x, corner_y in _corners(edit):
        delta_x = corner_x - center_x - edit.translate.x
        delta_y = corner_y - center_y - edit.translate.y
        # R(-theta) * delta
        v_x = delta_x * cos_t + delta_y * sin_t
        v_y = -delta_x * sin_t + delta_y * cos_t
        needed = max(needed, 2.0 * abs(v_x) / width, 2.0 * abs(v_y) / height)
    return needed


def clamp_translation(edit: ImageEditState) -> tuple[float, float]:
    """Keep the translation inside the feasible box of the current scale.

    Feasible translations form a rotated box: in the b = R(-theta)*t frame
    each crop corner bounds one axis, so clamping per axis is exact.
    """

    width = edit.source_width
    height = edit.source_height
    center_x = width / 2
    center_y = height / 2
    theta = math.radians(edit.rotation)
    cos_t = math.cos(theta)
    sin_t = math.sin(theta)

    min_a_x = math.inf
    max_a_x = -math.inf
    min_a_y = math.inf
    max_a_y = -math.inf
    for corner_x, corner_y in _corners(edit):
        delta_x = corner_x - center_x
        delta_y = corner_y - center_y
        a_x = delta_x * cos_t + delta_y * sin_t
        a_y = -delta_x * sin_t + delta_y * cos_t
        min_a_x = min(min_a_x, a_x)
        max_a_x = max(max_a_x, a_x)
        min_a_y = min(min_a_y, a_y)
        max_a_y = max(max_a_y, a_y)

    b_x = edit.translate.x * cos_t + edit.translate.y * sin_t
    b_y = -edit.translate.x * sin_t + edit.translate.y * cos_t
    half_w = edit.scale * width / 2
    half_h = edit.scale * height / 2
    low_x = max_a_x - half_w
    high_x = min_a_x + half_w
    low_y = max_a_y - half_h
    high_y = min_a_y + half_h
    # An empty box means the scale itself is too small; min_scale fixes that
    # first, so this only runs for already covered states.
    if low_x <= high_x:
        b_x = min(max(b_x, low_x), high_x)
    if low_y <= high_y:
        b_y = min(max(b_y, low_y), high_y)
    # Inverse of b = R(-theta) * t is t = R(theta) * b.
    t_x = b_x * cos_t - b_y * sin_t
    t_y = b_x * sin_t + b_y * cos_t
    return round(t_x, PRECISION), round(t_y, PRECISION)


def normalize_image_edit(edit: ImageEditState) -> ImageEditState:
    """Bring one edit state into its canonical stored form.

    Normalization clamps the crop into the source bounds, wraps the rotation
    into (-180, 180], raises the scale to the minimum that still covers the
    crop after that rotation, and rounds geometry so round trips are stable.
    Sizes are floored at a tiny epsilon so rounding can never store a
    non-positive size that would fail to reload.
    """

    crop = edit.crop
    width = float(edit.source_width)
    height = float(edit.source_height)
    crop_width = max(min(crop.width, width), MIN_SIZE)
    crop_height = max(min(crop.height, height), MIN_SIZE)
    crop_x = min(max(crop.x, 0.0), width - crop_width)
    crop_y = min(max(crop.y, 0.0), height - crop_height)
    normalized = edit.model_copy(
        update={
            "crop": edit.crop.model_copy(
                update={
                    "x": round(crop_x, PRECISION),
                    "y": round(crop_y, PRECISION),
                    "width": max(round(crop_width, PRECISION), MIN_SIZE),
                    "height": max(round(crop_height, PRECISION), MIN_SIZE),
                }
            ),
            "rotation": wrap_rotation(edit.rotation),
            "scale": edit.scale,
            "translate": edit.translate,
            "annotations": [
                annotation.model_copy(
                    update={
                        "cx": round(annotation.cx, PRECISION),
                        "cy": round(annotation.cy, PRECISION),
                        "width": max(round(annotation.width, PRECISION), MIN_SIZE),
                        "height": max(round(annotation.height, PRECISION), MIN_SIZE),
                        "rotation": wrap_rotation(annotation.rotation),
                        "color": annotation.color.lower(),
                    }
                )
                for annotation in edit.annotations
            ],
        }
    )
    # Clamping first keeps the user's pan when the scale already covers the
    # window; raising the scale afterwards only runs when it is too small.
    t_x, t_y = clamp_translation(normalized)
    normalized = normalized.model_copy(
        update={"translate": normalized.translate.model_copy(update={"x": t_x, "y": t_y})}
    )
    return normalized.model_copy(
        update={"scale": round(max(normalized.scale, min_scale(normalized)), PRECISION)}
    )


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
        if annotation.annotation_id in seen:
            claim(
                f"{annotation_path}.annotation_id",
                "errors.inspectionWork.imageEditDuplicateAnnotationId",
            )
        else:
            seen.add(annotation.annotation_id)
    return issues
