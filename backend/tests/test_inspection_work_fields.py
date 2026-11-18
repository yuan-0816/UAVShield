"""Project fields and inline field references (ticket 11)."""

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work_canvas import prepare


def fetch_fields(client: TestClient, target: Path) -> Any:
    return client.get(
        "/api/inspection-work/fields",
        params={"path": str(target), "test_item_id": "6.1.1", "target": "UAV"},
    )


def create_common_field(
    client: TestClient, target: Path, name: str, test_item_id: str = "6.1.1"
) -> Any:
    return client.post(
        "/api/inspection-work/field",
        json={
            "path": str(target),
            "test_item_id": test_item_id,
            "target": "UAV",
            "name": name,
        },
    )


def test_common_field_definition_is_created_with_stable_id_and_rules(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)

    created = create_common_field(client, target, "  受測設備型號  ")
    assert created.status_code == 200, created.text
    body = created.json()
    assert len(body["common_fields"]) == 1
    first = body["common_fields"][0]
    assert first["name"] == "受測設備型號"
    assert first["field_id"]
    assert first["value"] == ""
    assert first["references"] == []

    reopened = fetch_fields(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["common_fields"] == body["common_fields"]

    duplicate = create_common_field(client, target, " 受測設備型號 ")
    assert duplicate.status_code == 422, duplicate.text
    payload = duplicate.json()
    assert payload["field_path"] == "name"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.duplicateFieldName"

    case_duplicate = create_common_field(client, target, "Device Model")
    assert case_duplicate.status_code == 200, case_duplicate.text
    assert create_common_field(client, target, "device model").status_code == 422

    blank = create_common_field(client, target, "   ")
    assert blank.status_code == 422, blank.text
    assert blank.json()["issues"][0]["message_key"] == "errors.inspectionWork.fieldNameRequired"

    too_long = create_common_field(client, target, "x" * 101)
    assert too_long.status_code == 422, too_long.text
    assert too_long.json()["issues"][0]["message_key"] == ("errors.inspectionWork.fieldNameTooLong")

    assert [entry["name"] for entry in fetch_fields(client, target).json()["common_fields"]] == [
        "受測設備型號",
        "Device Model",
    ]


def dual_target_helpers(target: Path) -> tuple[Any, Any]:
    def save(client: TestClient, work_target: str, revision: int, **overrides: Any) -> Any:
        payload: dict[str, Any] = {
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": work_target,
            "expected_revision": revision,
            "note": "",
        }
        payload.update(overrides)
        return client.put("/api/inspection-work/work", json=payload)

    def read(client: TestClient, work_target: str) -> Any:
        return client.get(
            "/api/inspection-work/work",
            params={"path": str(target), "test_item_id": "6.1.2", "target": work_target},
        )

    return save, read


def test_common_field_values_are_saved_per_target_work(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    field_id = create_common_field(client, target, "受測設備型號", "6.1.2").json()[
        "common_fields"
    ][0]["field_id"]
    save, read = dual_target_helpers(target)

    saved = save(
        client,
        "UAV",
        0,
        common_field_values={field_id: "  DJI Matrice\n300 RTK  "},
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["common_field_values"] == {field_id: "DJI Matrice 300 RTK"}
    assert body["status"] == "in_progress"

    # The GCS work of the same test item keeps its own, still empty value.
    gcs = read(client, "GCS")
    assert gcs.status_code == 200, gcs.text
    assert gcs.json()["common_field_values"] == {}
    assert gcs.json()["status"] == "not_started"

    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    works = stored["inspection_work"]["test_items"]["6.1.2"]["works"]
    assert works["UAV"]["common_field_values"] == {field_id: "DJI Matrice 300 RTK"}
    assert works["GCS"]["common_field_values"] == {}

    # Values for definitions that no longer exist are dropped, not persisted.
    cleaned = save(
        client,
        "UAV",
        1,
        common_field_values={field_id: "DJI Matrice 300 RTK", "ghost": "殘值"},
    )
    assert cleaned.status_code == 200, cleaned.text
    assert cleaned.json()["common_field_values"] == {field_id: "DJI Matrice 300 RTK"}

    # Omitting the values keeps the stored ones.
    kept = save(client, "UAV", 2, note="備註")
    assert kept.status_code == 200, kept.text
    assert kept.json()["common_field_values"] == {field_id: "DJI Matrice 300 RTK"}
