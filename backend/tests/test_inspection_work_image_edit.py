"""Per-usage non-destructive image edit state (ticket 18)."""

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work_canvas import prepare, read_work, save_work
from test_inspection_work_materials import PNG_BYTES, upload
from uavshield.inspection_work.image_edit import (
    normalize_image_edit,
    transformed_bounds,
)
from uavshield.inspection_work.models import ImageEditState


def stored_work(project: Path) -> dict[str, Any]:
    document = json.loads((project / "project.json").read_text(encoding="utf-8"))
    return document["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]


def full_edit_state() -> dict[str, Any]:
    return {
        "source_width": 8,
        "source_height": 4,
        "crop": {"x": 1, "y": 0.5, "width": 6, "height": 3},
        "rotation": 30,
        "scale": 2,
        "flip_x": False,
        "flip_y": False,
        "translate": {"x": 0.25, "y": -0.5},
        "annotations": [
            {
                "annotation_id": "ann-1",
                "cx": 2,
                "cy": 1,
                "width": 3,
                "height": 1.5,
                "rotation": 15,
                "color": "#ff0000",
                "line_width": 1,
            }
        ],
    }


def usage_with(edit: dict[str, Any] | None, usage_id: str = "usage-1") -> dict[str, Any]:
    usage: dict[str, Any] = {"usage_id": usage_id, "material_id": "photo-1"}
    if edit is not None:
        usage["edit"] = edit
    return usage


def structure_with(usages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "node_id": "step-1",
            "kind": "operation",
            "text": "",
            "figure_groups": [{"group_id": "group-a", "usages": usages}],
        }
    ]


def test_normalization_keeps_an_off_centre_rotation_crop_in_place() -> None:
    """Rotating about the crop centre must not drag the crop back to an edge."""

    state = ImageEditState.model_validate(
        {
            "source_width": 480,
            "source_height": 640,
            # Post-rotation crop centred on the framed content point.
            "crop": {"x": 58.2177, "y": 94.8959, "width": 184.8132, "height": 301.2487},
            "rotation": 90,
            "translate": {"x": -163.8554, "y": 14.8959},
        }
    )
    normalized = normalize_image_edit(state)

    assert normalized.crop == state.crop
    assert normalized.translate == state.translate
    bounds_x, bounds_y, bounds_width, bounds_height = transformed_bounds(normalized)
    assert normalized.crop.x >= bounds_x - 1e-3
    assert normalized.crop.y >= bounds_y - 1e-3
    assert normalized.crop.x + normalized.crop.width <= bounds_x + bounds_width + 1e-3
    assert normalized.crop.y + normalized.crop.height <= bounds_y + bounds_height + 1e-3


def test_image_edit_state_round_trips_and_survives_reopen(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    photo = upload(client, target, "證據.png", PNG_BYTES, "image/png").json()

    saved = save_work(
        client,
        target,
        0,
        common_steps=structure_with(
            [usage_with(full_edit_state()) | {"material_id": photo["material_id"]}]
        ),
    )
    assert saved.status_code == 200, saved.text
    group = saved.json()["common_steps"][0]["figure_groups"][0]
    assert group["usages"][0]["edit"] == full_edit_state()

    reopened = read_work(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"] == (
        full_edit_state()
    )

    stored = stored_work(target)
    assert stored["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"] == (full_edit_state())


def test_same_material_two_usages_keep_independent_edit_state(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    photo = upload(client, target, "證據.png", PNG_BYTES, "image/png").json()

    edited = full_edit_state()
    saved = save_work(
        client,
        target,
        0,
        common_steps=structure_with(
            [
                usage_with(edited, "usage-1") | {"material_id": photo["material_id"]},
                usage_with(None, "usage-2") | {"material_id": photo["material_id"]},
            ]
        ),
    )
    assert saved.status_code == 200, saved.text
    usages = saved.json()["common_steps"][0]["figure_groups"][0]["usages"]
    assert usages[0]["edit"] == edited
    assert usages[1].get("edit") in (None, {})

    # Only the first usage is edited again; the second one stays untouched.
    edited_again = full_edit_state()
    edited_again["rotation"] = -45
    next_save = save_work(
        client,
        target,
        saved.json()["revision"],
        common_steps=structure_with(
            [
                usage_with(edited_again, "usage-1") | {"material_id": photo["material_id"]},
                usage_with(None, "usage-2") | {"material_id": photo["material_id"]},
            ]
        ),
    )
    assert next_save.status_code == 200, next_save.text
    reopened = read_work(client, target)
    usages = reopened.json()["common_steps"][0]["figure_groups"][0]["usages"]
    assert usages[0]["edit"]["rotation"] == -45
    assert usages[1].get("edit") in (None, {})


def normalized_state(**overrides: Any) -> dict[str, Any]:
    state = full_edit_state()
    state.update(overrides)
    return state


def save_single_edit(
    client: TestClient,
    target: Path,
    edit: dict[str, Any],
    revision: int = 0,
) -> Any:
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    photos = document["inspection_work"]["materials"]["6.1.1"]["UAV"]["photos"]
    material_id = next(iter(photos))
    return save_work(
        client,
        target,
        revision,
        common_steps=structure_with([usage_with(edit) | {"material_id": material_id}]),
    )


def test_edit_state_is_normalized_on_save(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    upload(client, target, "證據.png", PNG_BYTES, "image/png")

    saved = save_single_edit(
        client,
        target,
        normalized_state(
            # Out of bounds crop is clamped back into the source image.
            crop={"x": 100, "y": -5, "width": 6, "height": 3},
            # Angles wrap into (-180, 180].
            rotation=450,
            scale=1,
            translate={"x": 0, "y": 0},
            annotations=[
                {
                    "annotation_id": "ann-1",
                    "cx": 2,
                    "cy": 1,
                    "width": 3,
                    "height": 1.5,
                    "rotation": -270,
                    "color": "#AABBCC",
                    "line_width": "thin",
                }
            ],
        ),
    )
    assert saved.status_code == 200, saved.text
    edit = saved.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"]
    # The crop is clamped into the rotated image's axis-aligned footprint.
    assert edit["crop"] == {"x": 2, "y": -2, "width": 4, "height": 3}
    assert edit["rotation"] == 90
    assert edit["annotations"][0]["rotation"] == 90
    assert edit["annotations"][0]["color"] == "#aabbcc"
    # The legacy "thin" value becomes 0.5% of the 4px short edge, floored to 1px.
    assert edit["annotations"][0]["line_width"] == 1
    # Transparent corners are allowed now, so the scale is no longer raised.
    assert edit["scale"] == 1

    reopened = read_work(client, target)
    assert reopened.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"] == edit


def test_rotation_keeps_scale_and_allows_transparent_corners(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    upload(client, target, "證據.png", PNG_BYTES, "image/png")

    saved = save_single_edit(
        client,
        target,
        normalized_state(
            crop={"x": 0, "y": 0, "width": 8, "height": 4},
            rotation=45,
            scale=1,
            translate={"x": 0, "y": 0},
        ),
    )
    assert saved.status_code == 200, saved.text
    edit = saved.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"]
    assert edit["scale"] == 1
    # The 8x4 crop fits the rotated footprint, and the corners outside the
    # rotated image stay transparent instead of forcing a larger scale.
    assert edit["crop"] == {"x": 0, "y": 0, "width": 8, "height": 4}


def test_flip_flags_round_trip_and_reset_clears_them(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    upload(client, target, "證據.png", PNG_BYTES, "image/png")

    flipped = normalized_state(
        crop={"x": 0, "y": 0, "width": 8, "height": 4},
        rotation=0,
        scale=1,
        translate={"x": 0, "y": 0},
        flip_x=True,
        flip_y=True,
    )
    saved = save_single_edit(client, target, flipped)
    assert saved.status_code == 200, saved.text
    edit = saved.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"]
    assert edit["flip_x"] is True
    assert edit["flip_y"] is True

    reset = normalized_state(
        crop={"x": 0, "y": 0, "width": 8, "height": 4},
        rotation=0,
        scale=1,
        translate={"x": 0, "y": 0},
        flip_x=False,
        flip_y=False,
    )
    saved = save_single_edit(client, target, reset, saved.json()["revision"])
    assert saved.status_code == 200, saved.text
    edit = saved.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"]
    assert edit["flip_x"] is False
    assert edit["flip_y"] is False


def test_translation_cannot_leave_the_crop_entirely(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    upload(client, target, "證據.png", PNG_BYTES, "image/png")

    saved = save_single_edit(
        client,
        target,
        normalized_state(
            crop={"x": 2, "y": 1, "width": 2, "height": 2},
            rotation=0,
            scale=1,
            translate={"x": 10_000, "y": 10_000},
        ),
    )
    assert saved.status_code == 200, saved.text
    edit = saved.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"]
    # The 8x4 image is shifted but must still overlap the 2x2 crop window.
    assert edit["translate"]["x"] < 2 + 2
    assert edit["translate"]["x"] + 8 > 2
    assert edit["translate"]["y"] < 1 + 2
    assert edit["translate"]["y"] + 4 > 1


def test_edit_state_rejects_duplicate_annotation_ids(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    upload(client, target, "證據.png", PNG_BYTES, "image/png")

    duplicate = {
        "annotation_id": "ann-1",
        "cx": 1,
        "cy": 1,
        "width": 2,
        "height": 2,
        "rotation": 0,
        "color": "#00ff00",
        "line_width": 1,
    }
    saved = save_single_edit(
        client,
        target,
        normalized_state(annotations=[duplicate, dict(duplicate)]),
    )
    assert saved.status_code == 422, saved.text
    body = saved.json()
    assert body["message_key"] == "errors.inspectionWork.invalid"
    matching = [
        issue
        for issue in body["issues"]
        if issue["message_key"] == "errors.inspectionWork.imageEditDuplicateAnnotationId"
    ]
    assert matching
    assert matching[0]["field_path"] == (
        "common_steps.0.figure_groups.0.usages.0.edit.annotations.1.annotation_id"
    )


def test_edit_state_rejects_unknown_line_width(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    upload(client, target, "證據.png", PNG_BYTES, "image/png")

    saved = save_single_edit(
        client,
        target,
        normalized_state(
            annotations=[
                {
                    "annotation_id": "ann-1",
                    "cx": 1,
                    "cy": 1,
                    "width": 2,
                    "height": 2,
                    "rotation": 0,
                    "color": "#00ff00",
                    "line_width": "extra-bold",
                }
            ]
        ),
    )
    assert saved.status_code == 422, saved.text


def test_annotation_outside_crop_is_kept_verbatim(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    upload(client, target, "證據.png", PNG_BYTES, "image/png")

    far_away = {
        "annotation_id": "ann-outside",
        "cx": 500,
        "cy": 500,
        "width": 40,
        "height": 40,
        "rotation": 10,
        "color": "#ffffff",
        "line_width": 1,
    }
    saved = save_single_edit(client, target, normalized_state(annotations=[far_away]))
    assert saved.status_code == 200, saved.text
    edit = saved.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"]
    assert edit["annotations"] == [far_away]

    reopened = read_work(client, target)
    assert reopened.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"][
        "annotations"
    ] == [far_away]


def test_reset_transform_and_clear_annotations_stay_separate(tmp_path: Path) -> None:
    """重設圖片變換 keeps annotations; 移除所有標註 keeps the transform."""

    client, target = prepare(tmp_path)
    upload(client, target, "證據.png", PNG_BYTES, "image/png")

    # A saved state with both a transform and annotations.
    both = save_single_edit(client, target, normalized_state())
    assert both.status_code == 200, both.text
    revision = both.json()["revision"]

    # Reset only the transform: crop back to full image, identity transform.
    reset_transform = normalized_state(
        crop={"x": 0, "y": 0, "width": 8, "height": 4},
        rotation=0,
        scale=1,
        translate={"x": 0, "y": 0},
    )
    saved = save_single_edit(client, target, reset_transform, revision)
    assert saved.status_code == 200, saved.text
    edit = saved.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"]
    assert edit["rotation"] == 0
    assert edit["scale"] == 1
    assert edit["annotations"] == full_edit_state()["annotations"]
    revision = saved.json()["revision"]

    # Clear only the annotations: the transform stays as saved.
    cleared = normalized_state(annotations=[])
    saved = save_single_edit(client, target, cleared, revision)
    assert saved.status_code == 200, saved.text
    edit = saved.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"]
    assert edit["annotations"] == []
    assert edit["rotation"] == 30
    assert edit["scale"] == 2


def wide_edit(annotations: list[dict[str, Any]], **overrides: Any) -> dict[str, Any]:
    state = {
        "source_width": 800,
        "source_height": 600,
        "crop": {"x": 0, "y": 0, "width": 800, "height": 600},
        "rotation": 0,
        "scale": 1,
        "flip_x": False,
        "flip_y": False,
        "translate": {"x": 0, "y": 0},
        "annotations": annotations,
    }
    state.update(overrides)
    return state


def annotation_with(line_width: Any, index: int = 0) -> dict[str, Any]:
    return {
        "annotation_id": f"ann-{index}",
        "cx": 100 + index * 60,
        "cy": 100,
        "width": 40,
        "height": 30,
        "rotation": 0,
        "color": "#ff0000",
        "line_width": line_width,
    }


def test_legacy_line_widths_convert_to_source_pixel_fractions(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    upload(client, target, "證據.png", PNG_BYTES, "image/png")

    saved = save_single_edit(
        client,
        target,
        wide_edit(
            [
                annotation_with("thin", 0),
                annotation_with("medium", 1),
                annotation_with("thick", 2),
            ]
        ),
    )
    assert saved.status_code == 200, saved.text
    annotations = saved.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"][
        "annotations"
    ]
    # The 600px short edge gives 0.5% = 3px, 1% = 6px and 2% = 12px.
    assert [entry["line_width"] for entry in annotations] == [3, 6, 12]

    reopened = read_work(client, target)
    assert [
        entry["line_width"]
        for entry in reopened.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"][
            "annotations"
        ]
    ] == [3, 6, 12]


def test_numeric_line_width_is_clamped_to_one_and_three_percent(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    upload(client, target, "證據.png", PNG_BYTES, "image/png")

    saved = save_single_edit(
        client,
        target,
        wide_edit(
            [
                annotation_with(0.2, 0),
                annotation_with(999, 1),
                annotation_with(7.5, 2),
            ]
        ),
    )
    assert saved.status_code == 200, saved.text
    annotations = saved.json()["common_steps"][0]["figure_groups"][0]["usages"][0]["edit"][
        "annotations"
    ]
    assert [entry["line_width"] for entry in annotations] == [1, 18, 7.5]
