"""Project fields and inline field references (ticket 11)."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work_canvas import prepare


def fetch_fields(client: TestClient, target: Path) -> Any:
    return client.get(
        "/api/inspection-work/fields",
        params={"path": str(target), "test_item_id": "6.1.1", "target": "UAV"},
    )


def create_common_field(client: TestClient, target: Path, name: str) -> Any:
    return client.post(
        "/api/inspection-work/field",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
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
