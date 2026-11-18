"""Common steps, empty scenario frames and canvas structure (ticket 05)."""

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work import (
    create_project,
    make_client,
    seed_active_standard,
    seed_catalog,
)


def prepare(tmp_path: Path) -> tuple[TestClient, Path]:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    return client, Path(created["path"])


def save_work(
    client: TestClient,
    target: Path,
    expected_revision: int,
    **overrides: Any,
) -> Any:
    payload: dict[str, Any] = {
        "path": str(target),
        "test_item_id": "6.1.1",
        "target": "UAV",
        "expected_revision": expected_revision,
        "note": "",
    }
    payload.update(overrides)
    return client.put("/api/inspection-work/work", json=payload)


def read_work(client: TestClient, target: Path) -> Any:
    return client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "6.1.1", "target": "UAV"},
    )


def test_canvas_structure_roundtrip_survives_reopen(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    saved = save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": "查驗文件"}],
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A 情境",
                "nodes": [{"node_id": "entry-1", "kind": "operation", "text": ""}],
            },
            {"scenario_id": "scenario-2", "name": "", "nodes": []},
        ],
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["revision"] == 1
    assert [step["node_id"] for step in body["common_steps"]] == ["step-1"]
    assert [scenario["scenario_id"] for scenario in body["scenarios"]] == [
        "scenario-1",
        "scenario-2",
    ]
    assert body["scenarios"][0]["name"] == "USB-A 情境"
    assert body["scenarios"][1]["nodes"] == []

    reopened = read_work(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["common_steps"] == body["common_steps"]
    assert reopened.json()["scenarios"] == body["scenarios"]

    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    work = stored["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]
    assert [step["node_id"] for step in work["common_steps"]] == ["step-1"]
    assert [scenario["name"] for scenario in work["scenarios"]] == ["USB-A 情境", ""]


def test_structure_change_starts_work_but_identical_save_does_not(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    blank = save_work(client, target, 0, common_steps=[], scenarios=[])
    assert blank.status_code == 200, blank.text
    assert blank.json()["status"] == "not_started"

    added = save_work(
        client,
        target,
        1,
        scenarios=[{"scenario_id": "scenario-1", "name": "新增情境", "nodes": []}],
    )
    assert added.status_code == 200, added.text
    assert added.json()["status"] == "in_progress"

    scenarios: list[dict[str, Any]] = [
        {"scenario_id": "scenario-1", "name": "新增情境", "nodes": []}
    ]
    identical = save_work(client, target, 2, note="", scenarios=scenarios)
    assert identical.status_code == 200, identical.text
    assert identical.json()["status"] == "in_progress"


def test_scenario_names_are_normalized_and_unique_case_insensitively(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    duplicate = save_work(
        client,
        target,
        0,
        scenarios=[
            {"scenario_id": "scenario-1", "name": "USB-A", "nodes": []},
            {"scenario_id": "scenario-2", "name": "  usb-a  ", "nodes": []},
        ],
    )
    assert duplicate.status_code == 422, duplicate.text
    payload = duplicate.json()
    assert payload["code"] == "inspection_work_invalid"
    assert payload["field_path"] == "scenarios.1.name"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.duplicateScenarioName"
    assert read_work(client, target).json()["scenarios"] == []

    accepted = save_work(
        client,
        target,
        0,
        scenarios=[
            {"scenario_id": "scenario-1", "name": "  USB  A  ", "nodes": []},
            {"scenario_id": "scenario-2", "name": "SD 卡", "nodes": []},
            {"scenario_id": "scenario-3", "name": "", "nodes": []},
            {"scenario_id": "scenario-4", "name": "", "nodes": []},
        ],
    )
    assert accepted.status_code == 200, accepted.text
    assert [scenario["name"] for scenario in accepted.json()["scenarios"]] == [
        "USB A",
        "SD 卡",
        "",
        "",
    ]


def test_scenario_cannot_start_with_non_operation_node(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    response = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "錯誤入口",
                "nodes": [{"node_id": "node-1", "kind": "decision", "text": ""}],
            }
        ],
    )

    assert response.status_code == 422, response.text
    payload = response.json()
    assert payload["code"] == "inspection_work_invalid"
    assert payload["field_path"] == "scenarios.0.nodes"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.entryMustBeOperation"
    assert read_work(client, target).json()["scenarios"] == []


def test_canvas_rejects_decision_nodes_and_non_operation_common_steps(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)

    bad_common_step = save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "step-1", "kind": "result", "text": ""}],
    )
    assert bad_common_step.status_code == 422, bad_common_step.text
    assert bad_common_step.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.invalidNodeKind"
    )
    assert bad_common_step.json()["field_path"] == "common_steps.0.kind"

    bad_inner_node = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "",
                "nodes": [
                    {"node_id": "node-1", "kind": "operation", "text": ""},
                    {"node_id": "node-2", "kind": "decision", "text": ""},
                ],
            }
        ],
    )
    assert bad_inner_node.status_code == 422, bad_inner_node.text
    assert bad_inner_node.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.invalidScenarioNodeKind"
    )
    assert bad_inner_node.json()["field_path"] == "scenarios.0.nodes.1.kind"
    assert read_work(client, target).json()["scenarios"] == []


def test_canvas_element_ids_are_unique_within_work(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    duplicated_node = save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "shared-id", "kind": "operation", "text": ""}],
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "",
                "nodes": [{"node_id": "shared-id", "kind": "operation", "text": ""}],
            }
        ],
    )
    assert duplicated_node.status_code == 422, duplicated_node.text
    assert duplicated_node.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.duplicateElementId"
    )
    assert duplicated_node.json()["field_path"] == "scenarios.0.nodes.0.node_id"

    duplicated_scenario = save_work(
        client,
        target,
        0,
        scenarios=[
            {"scenario_id": "same-id", "name": "情境一", "nodes": []},
            {"scenario_id": "same-id", "name": "情境二", "nodes": []},
        ],
    )
    assert duplicated_scenario.status_code == 422, duplicated_scenario.text
    assert duplicated_scenario.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.duplicateElementId"
    )
    assert duplicated_scenario.json()["field_path"] == "scenarios.1.scenario_id"
    assert read_work(client, target).json()["scenarios"] == []


def test_add_scenario_command_appends_blank_frame_with_backend_id(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    def add_scenario(expected_revision: int) -> Any:
        return client.post(
            "/api/inspection-work/scenario",
            json={
                "path": str(target),
                "test_item_id": "6.1.1",
                "target": "UAV",
                "expected_revision": expected_revision,
            },
        )

    first = add_scenario(0)
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["revision"] == 1
    assert body["status"] == "in_progress"
    assert len(body["scenarios"]) == 1
    scenario = body["scenarios"][0]
    assert scenario["name"] == ""
    assert scenario["nodes"] == []
    assert scenario["scenario_id"] != ""
    assert len(scenario["scenario_id"]) == 32

    second = add_scenario(1)
    assert second.status_code == 200, second.text
    assert len(second.json()["scenarios"]) == 2
    assert second.json()["scenarios"][1]["scenario_id"] != scenario["scenario_id"]

    stale = add_scenario(1)
    assert stale.status_code == 409
    assert stale.json()["code"] == "inspection_work_revision_conflict"

    reopened = read_work(client, target)
    assert [entry["scenario_id"] for entry in reopened.json()["scenarios"]] == [
        scenario["scenario_id"],
        second.json()["scenarios"][1]["scenario_id"],
    ]


def test_add_common_step_command_appends_linear_operation_node(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    def add_step(expected_revision: int) -> Any:
        return client.post(
            "/api/inspection-work/common-step",
            json={
                "path": str(target),
                "test_item_id": "6.1.1",
                "target": "UAV",
                "expected_revision": expected_revision,
            },
        )

    first = add_step(0)
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["revision"] == 1
    assert body["status"] == "in_progress"
    assert len(body["common_steps"]) == 1
    step = body["common_steps"][0]
    assert step["kind"] == "operation"
    assert step["text"] == ""
    assert len(step["node_id"]) == 32

    second = add_step(1)
    assert second.status_code == 200, second.text
    assert [entry["node_id"] for entry in second.json()["common_steps"]] == [
        step["node_id"],
        second.json()["common_steps"][1]["node_id"],
    ]
    assert second.json()["common_steps"][1]["node_id"] != step["node_id"]

    stale = add_step(1)
    assert stale.status_code == 409
    assert stale.json()["code"] == "inspection_work_revision_conflict"

    reopened = read_work(client, target)
    assert len(reopened.json()["common_steps"]) == 2


def test_scenario_entry_step_command_creates_unique_operation_entry(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    def command(payload: dict[str, Any]) -> Any:
        return client.post(
            "/api/inspection-work/scenario-step",
            json={
                "path": str(target),
                "test_item_id": "6.1.1",
                "target": "UAV",
                **payload,
            },
        )

    created = client.post(
        "/api/inspection-work/scenario",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": 0,
        },
    )
    assert created.status_code == 200, created.text
    scenario_id = created.json()["scenarios"][0]["scenario_id"]

    first = command({"expected_revision": 1, "scenario_id": scenario_id})
    assert first.status_code == 200, first.text
    body = first.json()
    assert body["revision"] == 2
    assert body["status"] == "in_progress"
    nodes = body["scenarios"][0]["nodes"]
    assert len(nodes) == 1
    assert nodes[0]["kind"] == "operation"
    assert len(nodes[0]["node_id"]) == 32

    second = command({"expected_revision": 2, "scenario_id": scenario_id})
    assert second.status_code == 422, second.text
    payload = second.json()
    assert payload["code"] == "inspection_work_invalid"
    assert payload["field_path"] == "scenario_id"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.scenarioHasEntry"

    unknown = command({"expected_revision": 2, "scenario_id": "missing-scenario"})
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "inspection_work_not_found"

    reopened = read_work(client, target)
    assert len(reopened.json()["scenarios"][0]["nodes"]) == 1


def test_canvas_endpoints_are_in_openapi_schema() -> None:
    from uavshield.main import create_app

    schema = create_app().openapi()

    for path in (
        "/api/inspection-work/scenario",
        "/api/inspection-work/common-step",
        "/api/inspection-work/scenario-step",
    ):
        assert "post" in schema["paths"][path]
        assert schema["paths"][path]["post"]["responses"]["200"]["content"]["application/json"][
            "schema"
        ]["$ref"].endswith("InspectionWorkResponse")

    properties = schema["components"]["schemas"]["InspectionWorkResponse"]["properties"]
    assert "common_steps" in properties
    assert "scenarios" in properties
    save_properties = schema["components"]["schemas"]["InspectionWorkSaveRequest"]["properties"]
    assert "common_steps" in save_properties
    assert "scenarios" in save_properties


def test_omitted_structure_is_preserved_on_note_only_save(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(
        client,
        target,
        0,
        scenarios=[{"scenario_id": "scenario-1", "name": "保留情境", "nodes": []}],
    )
    assert saved.status_code == 200, saved.text

    note_only = save_work(client, target, 1, note="只改備註")
    assert note_only.status_code == 200, note_only.text
    assert [scenario["name"] for scenario in note_only.json()["scenarios"]] == ["保留情境"]

    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    work = stored["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]
    assert [scenario["name"] for scenario in work["scenarios"]] == ["保留情境"]
    assert work["note"] == "只改備註"
