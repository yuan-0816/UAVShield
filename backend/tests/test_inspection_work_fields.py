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

    # The panel read model serves this work's saved value.
    view = client.get(
        "/api/inspection-work/fields",
        params={"path": str(target), "test_item_id": "6.1.2", "target": "UAV"},
    )
    assert view.status_code == 200, view.text
    assert view.json()["common_fields"][0]["value"] == "DJI Matrice 300 RTK"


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


def create_scenario_field(
    client: TestClient,
    target: Path,
    scenario_id: str,
    name: str,
    expected_revision: int,
) -> Any:
    return client.post(
        "/api/inspection-work/scenario-field",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": expected_revision,
            "scenario_id": scenario_id,
            "name": name,
        },
    )


def rename_scenario_field(
    client: TestClient,
    target: Path,
    scenario_id: str,
    field_id: str,
    name: str,
    expected_revision: int,
) -> Any:
    return client.patch(
        "/api/inspection-work/scenario-field",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": expected_revision,
            "scenario_id": scenario_id,
            "field_id": field_id,
            "name": name,
        },
    )


def test_scenario_field_commands_create_and_rename_with_revision(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A",
                "fields": {},
                "nodes": [{"node_id": "entry-1", "kind": "operation", "text": ""}],
            }
        ],
    )

    created = create_scenario_field(client, target, "scenario-1", "  介面名稱  ", 1)
    assert created.status_code == 200, created.text
    body = created.json()
    assert body["revision"] == 2
    fields = body["scenarios"][0]["fields"]
    assert len(fields) == 1
    field_id = next(iter(fields))
    assert fields[field_id]["name"] == "介面名稱"

    duplicate = create_scenario_field(client, target, "scenario-1", "介面名稱", 2)
    assert duplicate.status_code == 422, duplicate.text
    assert duplicate.json()["field_path"] == "name"
    assert duplicate.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.duplicateFieldName"
    )

    blank = create_scenario_field(client, target, "scenario-1", "   ", 2)
    assert blank.status_code == 422, blank.text
    assert blank.json()["issues"][0]["message_key"] == "errors.inspectionWork.fieldNameRequired"

    renamed = rename_scenario_field(client, target, "scenario-1", field_id, "連接埠名稱", 2)
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["revision"] == 3
    assert renamed.json()["scenarios"][0]["fields"] == {
        field_id: {"field_id": field_id, "name": "連接埠名稱"}
    }

    stale = rename_scenario_field(client, target, "scenario-1", field_id, "其他名稱", 2)
    assert stale.status_code == 409, stale.text

    missing = rename_scenario_field(client, target, "scenario-1", "ghost", "名稱", 3)
    assert missing.status_code == 404, missing.text
    assert missing.json()["message_key"] == "errors.inspectionWork.fieldNotFound"

    reopened = read_work(client, target)
    assert reopened.json()["scenarios"][0]["fields"] == {
        field_id: {"field_id": field_id, "name": "連接埠名稱"}
    }


def test_scenario_field_values_are_isolated_per_scenario(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    # Two scenarios may each own a field with the same display name.
    save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A",
                "fields": {"usb-field": {"field_id": "usb-field", "name": "介面名稱"}},
                "nodes": [{"node_id": "entry-1", "kind": "operation", "text": ""}],
            },
            {
                "scenario_id": "scenario-2",
                "name": "SD 卡",
                "fields": {"sd-field": {"field_id": "sd-field", "name": "介面名稱"}},
                "nodes": [{"node_id": "entry-2", "kind": "operation", "text": ""}],
            },
        ],
    )
    saved = save_work(
        client,
        target,
        1,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A",
                "fields": {"usb-field": {"field_id": "usb-field", "name": "介面名稱"}},
                "field_values": {"usb-field": "USB 3.2"},
                "nodes": [{"node_id": "entry-1", "kind": "operation", "text": ""}],
            },
            {
                "scenario_id": "scenario-2",
                "name": "SD 卡",
                "fields": {"sd-field": {"field_id": "sd-field", "name": "介面名稱"}},
                "field_values": {"sd-field": "microSD"},
                "nodes": [{"node_id": "entry-2", "kind": "operation", "text": ""}],
            },
        ],
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["scenarios"][0]["field_values"] == {"usb-field": "USB 3.2"}
    assert body["scenarios"][1]["field_values"] == {"sd-field": "microSD"}

    reopened = read_work(client, target)
    scenarios = reopened.json()["scenarios"]
    assert scenarios[0]["fields"]["usb-field"]["name"] == "介面名稱"
    assert scenarios[1]["fields"]["sd-field"]["name"] == "介面名稱"
    assert scenarios[0]["field_values"] == {"usb-field": "USB 3.2"}
    assert scenarios[1]["field_values"] == {"sd-field": "microSD"}


def test_fields_response_lists_participating_scenario_fields_in_stored_order(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    first_token = serialize_field_token("sf-1")
    save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A",
                "fields": {
                    "sf-1": {"field_id": "sf-1", "name": "介面名稱"},
                    "sf-2": {"field_id": "sf-2", "name": "連接埠"},
                },
                "field_values": {"sf-1": "USB 3.2"},
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": f"介面 {first_token}"},
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "result_type": "pass",
                        "text": "完成",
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
            },
            {
                "scenario_id": "scenario-2",
                "name": "空情境",
                "fields": {},
                "field_values": {},
                "nodes": [{"node_id": "entry-2", "kind": "operation", "text": ""}],
            },
            {
                "scenario_id": "scenario-3",
                "name": "已移除情境",
                "excluded": True,
                "fields": {"sf-3": {"field_id": "sf-3", "name": "殘留欄位"}},
                "field_values": {"sf-3": "殘值"},
                "nodes": [{"node_id": "entry-3", "kind": "operation", "text": ""}],
            },
        ],
    )

    response = fetch_fields(client, target)
    assert response.status_code == 200, response.text
    body = response.json()

    assert [entry["scenario_id"] for entry in body["scenario_fields"]] == [
        "scenario-1",
        "scenario-2",
    ]
    first, empty = body["scenario_fields"]
    assert first["scenario_name"] == "USB-A"
    assert [field["field_id"] for field in first["fields"]] == ["sf-1", "sf-2"]
    assert first["fields"][0] == {
        "field_id": "sf-1",
        "name": "介面名稱",
        "value": "USB 3.2",
        "references": [
            {
                "work_target": "UAV",
                "scenario_id": "scenario-1",
                "scenario_name": "USB-A",
                "node_id": "entry-1",
                "node_kind": "operation",
                "node_index": 0,
            }
        ],
    }
    assert first["fields"][1]["value"] == ""
    assert first["fields"][1]["references"] == []
    assert empty == {
        "scenario_id": "scenario-2",
        "scenario_name": "空情境",
        "fields": [],
    }


def test_scenario_field_names_and_values_are_validated_on_save(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    duplicate = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A",
                "fields": {
                    "a": {"field_id": "a", "name": "介面名稱"},
                    "b": {"field_id": "b", "name": "  介面名稱 "},
                },
                "nodes": [{"node_id": "entry-1", "kind": "operation", "text": ""}],
            }
        ],
    )
    assert duplicate.status_code == 422, duplicate.text
    payload = duplicate.json()
    assert payload["field_path"] == "scenarios.0.fields.1.name"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.duplicateFieldName"

    accepted = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A",
                "fields": {"a": {"field_id": "a", "name": "  連接埠  名稱 "}},
                "field_values": {"a": "  USB\n3.2 ", "ghost": "殘值"},
                "nodes": [{"node_id": "entry-1", "kind": "operation", "text": ""}],
            }
        ],
    )
    assert accepted.status_code == 200, accepted.text
    scenario = accepted.json()["scenarios"][0]
    assert scenario["fields"]["a"]["name"] == "連接埠 名稱"
    assert scenario["field_values"] == {"a": "USB 3.2"}


def rename_common_field(
    client: TestClient, target: Path, field_id: str, name: str, test_item_id: str = "6.1.1"
) -> Any:
    return client.patch(
        "/api/inspection-work/field",
        json={
            "path": str(target),
            "test_item_id": test_item_id,
            "target": "UAV",
            "field_id": field_id,
            "name": name,
        },
    )


def delete_common_field(
    client: TestClient,
    target: Path,
    field_id: str,
    confirm: bool = False,
    test_item_id: str = "6.1.1",
) -> Any:
    return client.request(
        "DELETE",
        "/api/inspection-work/field",
        json={
            "path": str(target),
            "test_item_id": test_item_id,
            "target": "UAV",
            "field_id": field_id,
            "confirm": confirm,
        },
    )


def test_common_field_rename_keeps_existing_references_resolving(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    field_id = create_common_field(client, target, "受測設備型號").json()["common_fields"][0][
        "field_id"
    ]
    token = serialize_field_token(field_id)
    save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": f"查驗 {token}"}],
    )

    renamed = rename_common_field(client, target, field_id, "  產品型號  ")
    assert renamed.status_code == 200, renamed.text
    body = renamed.json()
    assert body["common_fields"][0]["name"] == "產品型號"
    assert body["common_fields"][0]["references"][0]["node_id"] == "step-1"

    conflict = create_common_field(client, target, "產品型號")
    assert conflict.status_code == 422, conflict.text
    freed = create_common_field(client, target, "受測設備型號")
    assert freed.status_code == 200, freed.text

    missing = rename_common_field(client, target, "ghost", "名稱")
    assert missing.status_code == 404, missing.text
    assert missing.json()["message_key"] == "errors.inspectionWork.fieldNotFound"

    # The stored token still carries the stable id, so the text is untouched.
    reopened = read_work(client, target)
    assert reopened.json()["common_steps"][0]["text"] == f"查驗 {token}"


def test_common_field_deletion_blocks_references_and_requires_value_confirm(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    field_id = create_common_field(client, target, "受測設備型號", "6.1.2").json()["common_fields"][
        0
    ]["field_id"]
    token = serialize_field_token(field_id)
    save, _ = dual_target_helpers(target)

    # The GCS work references the field while the UAV work holds the value.
    assert (
        save(
            client,
            "GCS",
            0,
            common_steps=[{"node_id": "step-1", "kind": "operation", "text": f"查驗 {token}"}],
        ).status_code
        == 200
    )
    assert (
        save(client, "UAV", 0, common_field_values={field_id: "DJI Matrice 300 RTK"}).status_code
        == 200
    )

    blocked = delete_common_field(client, target, field_id, test_item_id="6.1.2")
    assert blocked.status_code == 409, blocked.text
    payload = blocked.json()
    assert payload["code"] == "inspection_field_in_use"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.fieldInUseLocation"
    assert "GCS" in payload["issues"][0]["params"]["location"]

    # The definition is untouched: fetching test item 6.1.2 still lists it.
    fields_612 = client.get(
        "/api/inspection-work/fields",
        params={"path": str(target), "test_item_id": "6.1.2", "target": "UAV"},
    ).json()
    assert [entry["field_id"] for entry in fields_612["common_fields"]] == [field_id]

    # Remove the reference; the value still requires an explicit confirmation.
    assert (
        save(
            client,
            "GCS",
            1,
            common_steps=[{"node_id": "step-1", "kind": "operation", "text": "查驗"}],
        ).status_code
        == 200
    )
    needs_confirm = delete_common_field(client, target, field_id, test_item_id="6.1.2")
    assert needs_confirm.status_code == 422, needs_confirm.text
    assert needs_confirm.json()["field_path"] == "confirm"
    assert needs_confirm.json()["message_key"] == "errors.inspectionWork.fieldConfirmRequired"

    deleted = delete_common_field(client, target, field_id, confirm=True, test_item_id="6.1.2")
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["common_fields"] == []

    # The value disappears from every work together with the definition.
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    works = stored["inspection_work"]["test_items"]["6.1.2"]["works"]
    assert works["UAV"]["common_field_values"] == {}
    assert works["GCS"]["common_field_values"] == {}

    # An unreferenced field without a value deletes without confirmation.
    empty = create_common_field(client, target, "備用欄位", "6.1.2")
    empty_id = empty.json()["common_fields"][0]["field_id"]
    removed = delete_common_field(client, target, empty_id, test_item_id="6.1.2")
    assert removed.status_code == 200, removed.text
    assert removed.json()["common_fields"] == []


def test_scenario_field_deletion_blocks_references_and_requires_value_confirm(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    token = serialize_field_token("sf-1")
    save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A",
                "fields": {"sf-1": {"field_id": "sf-1", "name": "介面名稱"}},
                "field_values": {"sf-1": "USB-A"},
                "nodes": [{"node_id": "entry-1", "kind": "operation", "text": f"介面 {token}"}],
            }
        ],
    )

    def delete(expected_revision: int, confirm: bool) -> Any:
        return client.request(
            "DELETE",
            "/api/inspection-work/scenario-field",
            json={
                "path": str(target),
                "test_item_id": "6.1.1",
                "target": "UAV",
                "expected_revision": expected_revision,
                "scenario_id": "scenario-1",
                "field_id": "sf-1",
                "confirm": confirm,
            },
        )

    blocked = delete(1, False)
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.fieldInUseLocation"
    )
    assert "USB-A" in blocked.json()["issues"][0]["params"]["location"]

    assert (
        save_work(
            client,
            target,
            1,
            scenarios=[
                {
                    "scenario_id": "scenario-1",
                    "name": "USB-A",
                    "fields": {"sf-1": {"field_id": "sf-1", "name": "介面名稱"}},
                    "field_values": {"sf-1": "USB-A"},
                    "nodes": [{"node_id": "entry-1", "kind": "operation", "text": "介面"}],
                }
            ],
        ).status_code
        == 200
    )

    needs_confirm = delete(2, False)
    assert needs_confirm.status_code == 422, needs_confirm.text
    assert needs_confirm.json()["message_key"] == "errors.inspectionWork.fieldConfirmRequired"

    deleted = delete(2, True)
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["scenarios"][0]["fields"] == {}
    assert deleted.json()["scenarios"][0]["field_values"] == {}
    assert deleted.json()["revision"] == 3

    # An unreferenced empty scenario field deletes without confirmation.
    created = client.post(
        "/api/inspection-work/scenario-field",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": 3,
            "scenario_id": "scenario-1",
            "name": "備用欄位",
        },
    )
    assert created.status_code == 200, created.text
    removed = client.request(
        "DELETE",
        "/api/inspection-work/scenario-field",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": created.json()["revision"],
            "scenario_id": "scenario-1",
            "field_id": next(iter(created.json()["scenarios"][0]["fields"])),
            "confirm": False,
        },
    )
    assert removed.status_code == 200, removed.text
    assert removed.json()["scenarios"][0]["fields"] == {}


def test_field_endpoints_are_in_openapi_schema() -> None:
    from uavshield.main import create_app

    schema = create_app().openapi()

    assert {"post", "patch", "delete"} <= set(schema["paths"]["/api/inspection-work/field"])
    assert {"post", "patch", "delete"} <= set(
        schema["paths"]["/api/inspection-work/scenario-field"]
    )
    fields_operation = schema["paths"]["/api/inspection-work/fields"]["get"]
    assert fields_operation["responses"]["200"]["content"]["application/json"]["schema"][
        "$ref"
    ].endswith("InspectionFieldsResponse")
    create_request = schema["components"]["schemas"]["InspectionFieldCreateRequest"]["properties"]
    assert {"path", "test_item_id", "target", "name"} <= set(create_request)
    delete_request = schema["components"]["schemas"]["InspectionFieldDeleteRequest"]["properties"]
    assert {"field_id", "confirm"} <= set(delete_request)
    scenario_request = schema["components"]["schemas"]["InspectionScenarioFieldCreateRequest"][
        "properties"
    ]
    assert {"scenario_id", "expected_revision", "name"} <= set(scenario_request)
