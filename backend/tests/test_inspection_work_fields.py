"""Project fields and inline field references (ticket 11)."""

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work_canvas import prepare, read_work, save_work
from uavshield.inspection_work.field_tokens import serialize_field_token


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
    field_id = create_common_field(client, target, "受測設備型號", "6.1.2").json()["common_fields"][
        0
    ]["field_id"]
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


def test_field_tokens_roundtrip_and_manual_braces_stay_plain_text(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    field_id = create_common_field(client, target, "受測設備型號").json()["common_fields"][0][
        "field_id"
    ]
    token = serialize_field_token(field_id)

    saved = save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": f"查驗 {token} 是否一致"}],
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A",
                "fields": {},
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": f"記錄 {token}"},
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "result_type": "pass",
                        "text": f"通過 型號 {token}",
                    },
                ],
                "connections": [
                    {
                        "connection_id": "conn-1",
                        "source_node_id": "entry-1",
                        "target_node_id": "result-1",
                        "source_handle": "right",
                        "target_handle": "left",
                    }
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["common_steps"][0]["text"] == f"查驗 {token} 是否一致"
    assert body["scenarios"][0]["nodes"][0]["text"] == f"記錄 {token}"
    assert body["scenarios"][0]["nodes"][1]["text"] == f"通過 型號 {token}"

    references = fetch_fields(client, target).json()["common_fields"][0]["references"]
    assert references == [
        {
            "work_target": "UAV",
            "scenario_id": None,
            "scenario_name": "",
            "node_id": "step-1",
            "node_kind": "common_step",
            "node_index": 0,
        },
        {
            "work_target": "UAV",
            "scenario_id": "scenario-1",
            "scenario_name": "USB-A",
            "node_id": "entry-1",
            "node_kind": "operation",
            "node_index": 0,
        },
        {
            "work_target": "UAV",
            "scenario_id": "scenario-1",
            "scenario_name": "USB-A",
            "node_id": "result-1",
            "node_kind": "result",
            "node_index": 1,
        },
    ]

    manual = save_work(
        client,
        target,
        1,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": "查驗 {受測設備型號}"}],
        scenarios=[],
    )
    assert manual.status_code == 200, manual.text
    assert manual.json()["common_steps"][0]["text"] == "查驗 {受測設備型號}"
    assert fetch_fields(client, target).json()["common_fields"][0]["references"] == []


def test_field_tokens_must_resolve_inside_their_scope(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    create_common_field(client, target, "測項共用")

    unknown = save_work(
        client,
        target,
        0,
        common_steps=[
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": f"查驗 {serialize_field_token('missing-field')}",
            }
        ],
    )
    assert unknown.status_code == 422, unknown.text
    payload = unknown.json()
    assert payload["field_path"] == "common_steps.0.text"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.fieldReferenceUnknown"

    scenario_with_field = {
        "scenario_id": "scenario-1",
        "name": "USB-A",
        "fields": {"sf-1": {"field_id": "sf-1", "name": "介面名稱"}},
        "field_values": {"sf-1": "USB-A"},
        "nodes": [
            {
                "node_id": "entry-1",
                "kind": "operation",
                "text": f"介面 {serialize_field_token('sf-1')}",
            }
        ],
    }

    wrong_scope = save_work(
        client,
        target,
        0,
        common_steps=[
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": f"介面 {serialize_field_token('sf-1')}",
            }
        ],
        scenarios=[scenario_with_field],
    )
    assert wrong_scope.status_code == 422, wrong_scope.text
    assert wrong_scope.json()["field_path"] == "common_steps.0.text"

    other_scenario = save_work(
        client,
        target,
        0,
        scenarios=[
            scenario_with_field,
            {
                "scenario_id": "scenario-2",
                "name": "SD 卡",
                "fields": {},
                "nodes": [
                    {
                        "node_id": "entry-2",
                        "kind": "operation",
                        "text": f"介面 {serialize_field_token('sf-1')}",
                    }
                ],
            },
        ],
    )
    assert other_scenario.status_code == 422, other_scenario.text
    assert other_scenario.json()["field_path"] == "scenarios.1.nodes.0.text"

    accepted = save_work(client, target, 0, scenarios=[scenario_with_field])
    assert accepted.status_code == 200, accepted.text
    reopened = read_work(client, target)
    assert reopened.json()["scenarios"][0]["field_values"] == {"sf-1": "USB-A"}
