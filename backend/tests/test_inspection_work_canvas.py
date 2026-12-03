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


def test_canvas_rejects_non_operation_common_steps(tmp_path: Path) -> None:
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


def test_manual_common_step_outer_edge_connection_is_rejected(tmp_path: Path) -> None:
    """共用步驟與情境間的外層線由系統產生, 手動連線必須被拒絕(spec.md:286)。"""

    client, target = prepare(tmp_path)
    seeded = save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": ""}],
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "情境一",
                "nodes": [{"node_id": "entry-1", "kind": "operation", "text": ""}],
            }
        ],
    )
    assert seeded.status_code == 200, seeded.text

    # 共用步驟 → 情境第一節點: 來源不是情境內節點
    from_step = client.post(
        "/api/inspection-work/scenario-connection",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "scenario_id": "scenario-1",
            "expected_revision": 1,
            "source_node_id": "step-1",
            "target_node_id": "entry-1",
            "source_handle": "right",
            "target_handle": "left",
        },
    )
    assert from_step.status_code == 422, from_step.text
    payload = from_step.json()
    assert payload["field_path"] == "scenarios.0.connections.0.source_node_id"
    assert payload["issues"][0]["message_key"] == (
        "errors.inspectionWork.connectionEndpointInvalid"
    )

    # 情境第一節點 → 情境框識別碼: 目標不是情境內節點
    to_frame = client.post(
        "/api/inspection-work/scenario-connection",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "scenario_id": "scenario-1",
            "expected_revision": 1,
            "source_node_id": "entry-1",
            "target_node_id": "scenario-1",
            "source_handle": "right",
            "target_handle": "left",
        },
    )
    assert to_frame.status_code == 422, to_frame.text
    payload = to_frame.json()
    assert payload["field_path"] == "scenarios.0.connections.0.target_node_id"
    assert payload["issues"][0]["message_key"] == (
        "errors.inspectionWork.connectionEndpointInvalid"
    )

    # 整份儲存同樣不得寫入這類外層線
    full_save = save_work(
        client,
        target,
        1,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": ""}],
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "情境一",
                "nodes": [{"node_id": "entry-1", "kind": "operation", "text": ""}],
                "connections": [
                    {
                        "connection_id": "conn-1",
                        "source_node_id": "step-1",
                        "target_node_id": "entry-1",
                        "source_handle": "right",
                        "target_handle": "left",
                    }
                ],
            }
        ],
    )
    assert full_save.status_code == 422, full_save.text
    assert full_save.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.connectionEndpointInvalid"
    )

    # 兩次拒絕都沒有寫入任何連線
    stored = read_work(client, target).json()
    assert stored["revision"] == 1
    assert stored["scenarios"][0]["connections"] == []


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


def decision_tree_scenario() -> dict[str, Any]:
    """Entry -> decision with two options -> operation/result, one answer saved."""
    return {
        "scenario_id": "scenario-1",
        "name": "USB 傳輸情境",
        "nodes": [
            {"node_id": "entry-1", "kind": "operation", "text": ""},
            {
                "node_id": "decision-1",
                "kind": "decision",
                "text": "",
                "question": "  裝置   處於哪種  模式?  ",
                "options": [
                    {"option_id": "option-adb", "text": "  ADB  除錯模式  "},
                    {"option_id": "option-normal", "text": "一般資料傳輸模式"},
                ],
            },
            {"node_id": "op-1", "kind": "operation", "text": "查驗傳輸"},
            {"node_id": "result-1", "kind": "result", "text": "", "result_type": "pass"},
        ],
        "connections": [
            {
                "connection_id": "conn-1",
                "source_node_id": "entry-1",
                "target_node_id": "decision-1",
                "source_handle": "right",
                "target_handle": "left",
            },
            {
                "connection_id": "conn-2",
                "source_node_id": "decision-1",
                "target_node_id": "op-1",
                "source_handle": "right",
                "target_handle": "left",
                "source_option_id": "option-adb",
            },
            {
                "connection_id": "conn-3",
                "source_node_id": "decision-1",
                "target_node_id": "result-1",
                "source_handle": "bottom",
                "target_handle": "left",
                "source_option_id": "option-normal",
            },
            {
                "connection_id": "conn-4",
                "source_node_id": "op-1",
                "target_node_id": "result-1",
                "source_handle": "right",
                "target_handle": "left",
            },
        ],
        "answers": {"decision-1": "option-adb"},
    }


def test_decision_nodes_store_question_options_and_answers_across_reopen(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)

    saved = save_work(client, target, 0, scenarios=[decision_tree_scenario()])
    assert saved.status_code == 200, saved.text
    body = saved.json()
    decision = body["scenarios"][0]["nodes"][1]
    assert decision["kind"] == "decision"
    assert decision["question"] == "裝置 處於哪種 模式?"
    assert [option["option_id"] for option in decision["options"]] == [
        "option-adb",
        "option-normal",
    ]
    assert decision["options"][0]["text"] == "ADB 除錯模式"
    assert body["scenarios"][0]["answers"] == {"decision-1": "option-adb"}
    assert body["scenarios"][0]["connections"][1]["source_option_id"] == "option-adb"

    reopened = read_work(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["scenarios"] == body["scenarios"]

    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    work = stored["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]
    assert work["scenarios"][0]["answers"] == {"decision-1": "option-adb"}
    assert work["scenarios"][0]["nodes"][1]["options"][1]["text"] == "一般資料傳輸模式"
    assert work["scenarios"][0]["connections"][1]["source_option_id"] == "option-adb"


def test_decision_content_fields_are_scoped_to_decision_nodes(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    question_on_operation = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": "", "question": "問題"}
                ],
            }
        ],
    )
    assert question_on_operation.status_code == 422, question_on_operation.text
    payload = question_on_operation.json()
    assert payload["field_path"] == "scenarios.0.nodes.0.question"
    assert payload["issues"][0]["message_key"] == ("errors.inspectionWork.questionOnlyOnDecision")

    options_on_result = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "text": "",
                        "result_type": "pass",
                        "options": [{"option_id": "option-1", "text": ""}],
                    },
                ],
            }
        ],
    )
    assert options_on_result.status_code == 422, options_on_result.text
    payload = options_on_result.json()
    assert payload["field_path"] == "scenarios.0.nodes.1.options"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.optionsOnlyOnDecision"

    result_type_on_decision = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {
                        "node_id": "decision-1",
                        "kind": "decision",
                        "text": "",
                        "result_type": "pass",
                    },
                ],
            }
        ],
    )
    assert result_type_on_decision.status_code == 422, result_type_on_decision.text
    payload = result_type_on_decision.json()
    assert payload["field_path"] == "scenarios.0.nodes.1.result_type"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.resultTypeNotAllowed"


def test_option_ids_are_unique_and_answers_must_name_existing_options(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)

    duplicated_option = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {
                        "node_id": "decision-1",
                        "kind": "decision",
                        "text": "",
                        "question": "選哪個",
                        "options": [
                            {"option_id": "same-option", "text": "甲"},
                            {"option_id": "same-option", "text": "乙"},
                        ],
                    },
                ],
            }
        ],
    )
    assert duplicated_option.status_code == 422, duplicated_option.text
    payload = duplicated_option.json()
    assert payload["field_path"] == "scenarios.0.nodes.1.options.1.option_id"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.duplicateElementId"

    unknown_answer = save_work(
        client,
        target,
        0,
        scenarios=[{**decision_tree_scenario(), "answers": {"decision-1": "missing-option"}}],
    )
    assert unknown_answer.status_code == 422, unknown_answer.text
    payload = unknown_answer.json()
    assert payload["field_path"] == "scenarios.0.answers.decision-1"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.answerOptionInvalid"

    answer_on_operation = save_work(
        client,
        target,
        0,
        scenarios=[{**decision_tree_scenario(), "answers": {"entry-1": "option-adb"}}],
    )
    assert answer_on_operation.status_code == 422, answer_on_operation.text
    payload = answer_on_operation.json()
    assert payload["field_path"] == "scenarios.0.answers.entry-1"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.answerNodeInvalid"


def test_decision_connections_require_their_own_option(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    def scenario_with(connections: list[dict[str, Any]]) -> list[dict[str, Any]]:
        scenario = decision_tree_scenario()
        scenario["connections"] = connections
        return [scenario]

    base = decision_tree_scenario()["connections"]
    missing_option = save_work(
        client,
        target,
        0,
        scenarios=scenario_with([{**base[1], "source_option_id": None}, *base[:1], *base[2:]]),
    )
    assert missing_option.status_code == 422, missing_option.text
    payload = missing_option.json()
    assert payload["field_path"] == "scenarios.0.connections.0.source_option_id"
    assert payload["issues"][0]["message_key"] == ("errors.inspectionWork.sourceOptionRequired")

    unknown_option = save_work(
        client,
        target,
        0,
        scenarios=scenario_with([{**base[1], "source_option_id": "ghost"}, *base[:1], *base[2:]]),
    )
    assert unknown_option.status_code == 422, unknown_option.text
    assert unknown_option.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.sourceOptionInvalid"
    )

    option_on_operation = save_work(
        client,
        target,
        0,
        scenarios=scenario_with([{**base[0], "source_option_id": "option-adb"}, *base[1:]]),
    )
    assert option_on_operation.status_code == 422, option_on_operation.text
    assert option_on_operation.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.sourceOptionNotAllowed"
    )

    twice_from_one_option = save_work(
        client,
        target,
        0,
        scenarios=scenario_with(
            [
                base[0],
                base[1],
                {**base[2], "connection_id": "conn-9", "source_option_id": "option-adb"},
                base[2],
            ]
        ),
    )
    assert twice_from_one_option.status_code == 422, twice_from_one_option.text
    assert twice_from_one_option.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.duplicateSuccessor"
    )

    merged = decision_tree_scenario()
    merged["nodes"] = [
        *merged["nodes"],
        {"node_id": "op-2", "kind": "operation", "text": ""},
    ]
    merged["connections"] = [
        *base,
        {
            "connection_id": "conn-8",
            "source_node_id": "op-2",
            "target_node_id": "decision-1",
            "source_handle": "right",
            "target_handle": "left",
        },
    ]
    merge_into_decision = save_work(client, target, 0, scenarios=[merged])
    assert merge_into_decision.status_code == 422, merge_into_decision.text
    assert merge_into_decision.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.mergeIntoDecision"
    )


def scenario_with_entry(client: TestClient, target: Path, expected_revision: int) -> Any:
    created = client.post(
        "/api/inspection-work/scenario",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": expected_revision,
        },
    )
    assert created.status_code == 200, created.text
    scenario_id = created.json()["scenarios"][-1]["scenario_id"]
    entry = client.post(
        "/api/inspection-work/scenario-step",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": created.json()["revision"],
            "scenario_id": scenario_id,
        },
    )
    assert entry.status_code == 200, entry.text
    return (
        scenario_id,
        entry.json()["revision"],
        entry.json()["scenarios"][0]["nodes"][0]["node_id"],
    )


def node_command(
    client: TestClient,
    target: Path,
    expected_revision: int,
    scenario_id: str,
    source_node_id: str,
    kind: str,
    source_option_id: str | None = None,
) -> Any:
    payload: dict[str, Any] = {
        "path": str(target),
        "test_item_id": "6.1.1",
        "target": "UAV",
        "expected_revision": expected_revision,
        "scenario_id": scenario_id,
        "source_node_id": source_node_id,
        "kind": kind,
    }
    if source_option_id is not None:
        payload["source_option_id"] = source_option_id
    return client.post("/api/inspection-work/scenario-node", json=payload)


def test_add_decision_node_creates_two_blank_options_and_option_branch(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    scenario_id, revision, entry_id = scenario_with_entry(client, target, 0)

    created = node_command(client, target, revision, scenario_id, entry_id, "decision")
    assert created.status_code == 200, created.text
    body = created.json()
    scenario = body["scenarios"][0]
    decision = scenario["nodes"][1]
    assert decision["kind"] == "decision"
    assert decision["question"] == ""
    assert len(decision["options"]) == 2
    assert [option["text"] for option in decision["options"]] == ["", ""]
    assert len(decision["options"][0]["option_id"]) == 32
    assert decision["options"][0]["option_id"] != decision["options"][1]["option_id"]
    assert scenario["connections"][-1]["source_node_id"] == entry_id
    assert scenario["connections"][-1]["target_node_id"] == decision["node_id"]
    assert scenario["connections"][-1]["source_option_id"] is None

    branch = node_command(
        client,
        target,
        body["revision"],
        scenario_id,
        decision["node_id"],
        "operation",
        source_option_id=decision["options"][0]["option_id"],
    )
    assert branch.status_code == 200, branch.text
    branch_link = branch.json()["scenarios"][0]["connections"][-1]
    assert branch_link["source_option_id"] == decision["options"][0]["option_id"]
    assert branch_link["target_node_id"] != decision["node_id"]

    missing_option = node_command(
        client,
        target,
        branch.json()["revision"],
        scenario_id,
        decision["node_id"],
        "operation",
    )
    assert missing_option.status_code == 422, missing_option.text
    assert missing_option.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.sourceOptionRequired"
    )


def test_insert_decision_node_leaves_original_target_unconnected(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    scenario_id, revision, entry_id = scenario_with_entry(client, target, 0)
    operation = node_command(client, target, revision, scenario_id, entry_id, "operation")
    assert operation.status_code == 200, operation.text
    operation_id = operation.json()["scenarios"][0]["nodes"][1]["node_id"]

    inserted = node_command(
        client,
        target,
        operation.json()["revision"],
        scenario_id,
        entry_id,
        "decision",
    )
    assert inserted.status_code == 200, inserted.text
    scenario = inserted.json()["scenarios"][0]
    decision_id = scenario["nodes"][1]["node_id"]
    assert scenario["nodes"][1]["kind"] == "decision"
    links = scenario["connections"]
    assert len(links) == 1
    assert links[0]["source_node_id"] == entry_id
    assert links[0]["target_node_id"] == decision_id
    assert any(node["node_id"] == operation_id for node in scenario["nodes"])


def test_decision_option_commands_add_delete_and_clear_answer(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(client, target, 0, scenarios=[decision_tree_scenario()])
    assert saved.status_code == 200, saved.text

    def option_command(expected_revision: int, method: str, payload: dict[str, Any]) -> Any:
        return client.request(
            method,
            "/api/inspection-work/decision-option",
            json={
                "path": str(target),
                "test_item_id": "6.1.1",
                "target": "UAV",
                "expected_revision": expected_revision,
                "scenario_id": "scenario-1",
                "node_id": "decision-1",
                **payload,
            },
        )

    added = option_command(1, "POST", {})
    assert added.status_code == 200, added.text
    body = added.json()
    options = body["scenarios"][0]["nodes"][1]["options"]
    assert len(options) == 3
    assert options[2]["text"] == ""
    assert len(options[2]["option_id"]) == 32

    removed = option_command(2, "DELETE", {"option_id": "option-adb"})
    assert removed.status_code == 200, removed.text
    scenario = removed.json()["scenarios"][0]
    assert [option["option_id"] for option in scenario["nodes"][1]["options"]] == [
        "option-normal",
        options[2]["option_id"],
    ]
    assert scenario["answers"] == {}
    assert all(link["source_option_id"] != "option-adb" for link in scenario["connections"])
    assert any(node["node_id"] == "op-1" for node in scenario["nodes"])
    assert any(link["connection_id"] == "conn-4" for link in scenario["connections"]), (
        "downstream nodes and their own links stay untouched"
    )

    missing = option_command(3, "DELETE", {"option_id": "ghost"})
    assert missing.status_code == 404, missing.text

    reopened = read_work(client, target)
    assert reopened.json()["scenarios"][0]["answers"] == {}


def test_answer_command_persists_and_rejects_unknown_options(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(client, target, 0, scenarios=[decision_tree_scenario()])
    assert saved.status_code == 200, saved.text

    def answer(expected_revision: int, option_id: str) -> Any:
        return client.post(
            "/api/inspection-work/answer",
            json={
                "path": str(target),
                "test_item_id": "6.1.1",
                "target": "UAV",
                "expected_revision": expected_revision,
                "scenario_id": "scenario-1",
                "node_id": "decision-1",
                "option_id": option_id,
            },
        )

    switched = answer(1, "option-normal")
    assert switched.status_code == 200, switched.text
    body = switched.json()
    assert body["scenarios"][0]["answers"] == {"decision-1": "option-normal"}
    assert body["revision"] == 2

    unknown = answer(2, "ghost")
    assert unknown.status_code == 422, unknown.text
    assert unknown.json()["field_path"] == "option_id"
    assert unknown.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.answerOptionInvalid"
    )

    stale = answer(1, "option-adb")
    assert stale.status_code == 409

    reopened = read_work(client, target)
    assert reopened.json()["scenarios"][0]["answers"] == {"decision-1": "option-normal"}


def test_delete_decision_node_skips_auto_rewire_and_clears_answer(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(client, target, 0, scenarios=[decision_tree_scenario()])
    assert saved.status_code == 200, saved.text

    deleted = client.request(
        "DELETE",
        "/api/inspection-work/scenario-node",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": 1,
            "scenario_id": "scenario-1",
            "node_id": "decision-1",
        },
    )
    assert deleted.status_code == 200, deleted.text
    scenario = deleted.json()["scenarios"][0]
    assert [node["node_id"] for node in scenario["nodes"]] == [
        "entry-1",
        "op-1",
        "result-1",
    ]
    assert scenario["answers"] == {}
    assert [link["connection_id"] for link in scenario["connections"]] == ["conn-4"]


def test_optional_node_width_round_trips_and_defaults_to_absent(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    saved = save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": "", "width": 320}],
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "寬度情境",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": "", "width": 440},
                    {"node_id": "result-1", "kind": "result", "text": "", "result_type": "pass"},
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["common_steps"][0]["width"] == 320
    assert body["scenarios"][0]["nodes"][0]["width"] == 440
    # Missing width means "use the kind's default"; it is not stored as a value.
    assert body["scenarios"][0]["nodes"][1]["width"] is None

    reopened = read_work(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["common_steps"] == body["common_steps"]
    assert reopened.json()["scenarios"] == body["scenarios"]

    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    work = stored["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]
    assert work["common_steps"][0]["width"] == 320
    assert work["scenarios"][0]["nodes"][0]["width"] == 440


def test_node_width_outside_bounds_is_rejected(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    for width in (199, 481):
        response = save_work(
            client,
            target,
            0,
            common_steps=[{"node_id": "step-1", "kind": "operation", "text": "", "width": width}],
        )
        assert response.status_code == 422, response.text
        payload = response.json()
        assert payload["code"] == "inspection_work_invalid"
        assert payload["field_path"] == "common_steps.0.width"
        assert payload["issues"][0]["message_key"] == ("errors.inspectionWork.nodeWidthOutOfRange")
    assert read_work(client, target).json()["common_steps"] == []


def test_decision_node_width_round_trips_inside_bounds(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    response = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "",
                "nodes": [
                    {
                        "node_id": "entry-1",
                        "kind": "operation",
                        "text": "",
                        "width": 300,
                    },
                    {
                        "node_id": "decision-1",
                        "kind": "decision",
                        "text": "",
                        "question": "是否通過",
                        "options": [{"option_id": "option-1", "text": "是"}],
                        "width": 360,
                    },
                ],
            }
        ],
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["scenarios"][0]["nodes"][1]["width"] == 360

    reopened = read_work(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["scenarios"] == body["scenarios"]

    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    work = stored["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]
    assert work["scenarios"][0]["nodes"][1]["width"] == 360


def test_decision_node_width_outside_bounds_is_rejected(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    for width in (199, 481):
        response = save_work(
            client,
            target,
            0,
            scenarios=[
                {
                    "scenario_id": "scenario-1",
                    "name": "",
                    "nodes": [
                        {
                            "node_id": "entry-1",
                            "kind": "operation",
                            "text": "",
                        },
                        {
                            "node_id": "decision-1",
                            "kind": "decision",
                            "text": "",
                            "question": "是否通過",
                            "options": [{"option_id": "option-1", "text": "是"}],
                            "width": width,
                        },
                    ],
                }
            ],
        )
        assert response.status_code == 422, response.text
        payload = response.json()
        assert payload["code"] == "inspection_work_invalid"
        assert payload["field_path"] == "scenarios.0.nodes.1.width"
        assert payload["issues"][0]["message_key"] == ("errors.inspectionWork.nodeWidthOutOfRange")
    assert read_work(client, target).json()["scenarios"] == []


def test_existing_project_without_decision_width_still_loads(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "舊專案",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {
                        "node_id": "decision-1",
                        "kind": "decision",
                        "text": "",
                        "question": "是否通過",
                        "options": [{"option_id": "option-1", "text": "是"}],
                    },
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text

    # Older projects stored decision nodes without any width key at all.
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    work = document["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]
    for node in work["scenarios"][0]["nodes"]:
        node.pop("width", None)
    (target / "project.json").write_text(
        json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    reopened = read_work(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["scenarios"][0]["nodes"][1]["width"] is None


def test_non_numeric_node_width_is_rejected(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    response = save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": "", "width": "wide"}],
    )
    assert response.status_code == 422, response.text


def test_decision_endpoints_are_in_openapi_schema() -> None:
    from uavshield.main import create_app

    schema = create_app().openapi()

    assert "post" in schema["paths"]["/api/inspection-work/answer"]
    assert "post" in schema["paths"]["/api/inspection-work/decision-option"]
    assert "delete" in schema["paths"]["/api/inspection-work/decision-option"]
    for method in ("post", "delete"):
        ref = schema["paths"]["/api/inspection-work/decision-option"][method]["responses"]["200"][
            "content"
        ]["application/json"]["schema"]["$ref"]
        assert ref.endswith("InspectionWorkResponse")
    answer_ref = schema["paths"]["/api/inspection-work/answer"]["post"]["responses"]["200"][
        "content"
    ]["application/json"]["schema"]["$ref"]
    assert answer_ref.endswith("InspectionWorkResponse")

    answer_properties = schema["components"]["schemas"]["InspectionAnswerRequest"]["properties"]
    assert {"scenario_id", "node_id", "option_id"} <= set(answer_properties)
    node_properties = schema["components"]["schemas"]["InspectionCanvasNode"]["properties"]
    assert "question" in node_properties
    assert "options" in node_properties
    assert "width" in node_properties
    connection_properties = schema["components"]["schemas"]["InspectionConnection"]["properties"]
    assert "source_option_id" in connection_properties
    scenario_properties = schema["components"]["schemas"]["InspectionScenario"]["properties"]
    assert "answers" in scenario_properties
