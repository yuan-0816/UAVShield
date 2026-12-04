"""Pure geometry of the image edit state: crop bounds under pan and rotation."""

from __future__ import annotations

import math

from uavshield.inspection_work.image_edit import (
    clamp_translation,
    normalize_image_edit,
    transformed_bounds,
)
from uavshield.inspection_work.models import (
    ImageEditPoint,
    ImageEditRect,
    ImageEditState,
)


def edit_state(**overrides: object) -> ImageEditState:
    values: dict[str, object] = {
        "source_width": 800.0,
        "source_height": 600.0,
        "crop": ImageEditRect(x=0.0, y=0.0, width=800.0, height=600.0),
        "rotation": 0.0,
        "scale": 1.0,
        "translate": ImageEditPoint(x=0.0, y=0.0),
        "flip_x": False,
        "flip_y": False,
        "annotations": [],
    }
    values.update(overrides)
    return ImageEditState.model_validate(values)


def assert_crop_inside_transformed_bounds(edit: ImageEditState) -> None:
    bounds_x, bounds_y, bounds_width, bounds_height = transformed_bounds(edit)
    crop = edit.crop
    epsilon = 1e-3
    assert crop.x >= bounds_x - epsilon
    assert crop.y >= bounds_y - epsilon
    assert crop.x + crop.width <= bounds_x + bounds_width + epsilon
    assert crop.y + crop.height <= bounds_y + bounds_height + epsilon


def test_panning_a_rotated_image_keeps_the_crop_inside_its_bounds() -> None:
    normalized = normalize_image_edit(
        edit_state(
            crop=ImageEditRect(x=200.0, y=150.0, width=300.0, height=200.0),
            rotation=30.0,
            scale=1.3,
            translate=ImageEditPoint(x=50_000.0, y=-40_000.0),
        )
    )

    assert_crop_inside_transformed_bounds(normalized)
    # Translation is clamped to the interval that keeps the crop covered, not
    # left wherever the saved state happened to point.
    assert abs(normalized.translate.x) <= 800.0
    assert abs(normalized.translate.y) <= 600.0


def test_crop_resized_to_the_footprint_survives_a_large_pan() -> None:
    rotated = edit_state(rotation=45.0, scale=0.8)
    bounds_x, bounds_y, bounds_width, bounds_height = transformed_bounds(rotated)
    normalized = normalize_image_edit(
        rotated.model_copy(
            update={
                "crop": ImageEditRect(
                    x=bounds_x, y=bounds_y, width=bounds_width, height=bounds_height
                ),
                "translate": ImageEditPoint(x=-9_000.0, y=9_000.0),
            }
        )
    )

    assert_crop_inside_transformed_bounds(normalized)


def test_clamp_translation_is_exact_for_a_rotated_crop() -> None:
    state = edit_state(
        crop=ImageEditRect(x=250.0, y=200.0, width=250.0, height=180.0),
        rotation=25.0,
        scale=1.1,
        translate=ImageEditPoint(x=400.0, y=-400.0),
    )

    t_x, t_y = clamp_translation(state)
    translated = state.model_copy(update={"translate": ImageEditPoint(x=t_x, y=t_y)})

    assert_crop_inside_transformed_bounds(translated)
    bounds_x, _, bounds_width, _ = transformed_bounds(translated)
    # The crop touches the footprint edge at the clamp, so the pan is bounded.
    assert math.isclose(bounds_x, 250.0, abs_tol=1e-3) or math.isclose(
        bounds_x + bounds_width, 500.0, abs_tol=1e-3
    )
