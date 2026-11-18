"""Operation nodes, result nodes and in-scenario connections (ticket 06)."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work_canvas import prepare, read_work, save_work


def test_result_node_roundtrip_keeps_type_and_trims_text(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": " 查驗步驟\n第二行 "},
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "result_type": "pass",
                        "text": "  通過敘述  ",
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
    nodes = body["scenarios"][0]["nodes"]
    assert nodes[0]["text"] == "查驗步驟\n第二行"
    assert nodes[1]["kind"] == "result"
    assert nodes[1]["result_type"] == "pass"
    assert nodes[1]["text"] == "通過敘述"
    connection = body["scenarios"][0]["connections"][0]
    assert connection["connection_id"] == "conn-1"
    assert connection["source_node_id"] == "entry-1"
    assert connection["target_node_id"] == "result-1"

    reopened = read_work(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["scenarios"] == body["scenarios"]


def test_result_node_requires_result_type_and_operations_forbid_it(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)

    missing = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {"node_id": "result-1", "kind": "result", "text": ""},
                ],
            }
        ],
    )
    assert missing.status_code == 422, missing.text
    assert missing.json()["field_path"] == "scenarios.0.nodes.1.result_type"
    assert missing.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.resultTypeRequired"
    )

    on_operation = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "result_type": "pass", "text": ""}
                ],
            }
        ],
    )
    assert on_operation.status_code == 422, on_operation.text
    assert on_operation.json()["field_path"] == "scenarios.0.nodes.0.result_type"
    assert on_operation.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.resultTypeNotAllowed"
    )


def test_each_result_type_appears_at_most_once_per_scenario(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    duplicate = save_work(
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
                        "result_type": "fail",
                        "text": "",
                    },
                    {
                        "node_id": "result-2",
                        "kind": "result",
                        "result_type": "fail",
                        "text": "",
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

    assert duplicate.status_code == 422, duplicate.text
    payload = duplicate.json()
    assert payload["field_path"] == "scenarios.0.nodes.2.result_type"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.duplicateResultType"


def test_scenario_still_rejects_decision_nodes_but_allows_results(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)

    decision = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {"node_id": "decision-1", "kind": "decision", "text": ""},
                ],
            }
        ],
    )
    assert decision.status_code == 422, decision.text
    assert decision.json()["field_path"] == "scenarios.0.nodes.1.kind"
    assert decision.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.invalidScenarioNodeKind"
    )


def test_node_position_is_saved_and_reopens(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A",
                "nodes": [
                    {
                        "node_id": "entry-1",
                        "kind": "operation",
                        "text": "查驗",
                        "position": {"x": 120, "y": 40},
                    }
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["scenarios"][0]["nodes"][0]["position"] == {"x": 120.0, "y": 40.0}
    assert saved.json()["status"] == "in_progress"

    reopened = read_work(client, target)
    assert reopened.json()["scenarios"][0]["nodes"][0]["position"] == {"x": 120.0, "y": 40.0}


def connection_payload(
    source: str, target: str, connection_id: str = "conn"
) -> dict[str, Any]:
    return {
        "connection_id": connection_id,
        "source_node_id": source,
        "target_node_id": target,
        "source_handle": "right",
        "target_handle": "left",
    }


def save_scenario(
    client: TestClient,
    target: Path,
    nodes: list[dict[str, Any]],
    connections: list[dict[str, Any]],
) -> Any:
    return save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "情境一",
                "nodes": nodes,
                "connections": connections,
            }
        ],
    )


def test_connection_rejects_duplicate_successor_self_and_unknown_endpoint(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    operations = [
        {"node_id": "entry-1", "kind": "operation", "text": ""},
        {"node_id": "op-1", "kind": "operation", "text": ""},
        {"node_id": "op-2", "kind": "operation", "text": ""},
    ]

    two_successors = save_scenario(
        client,
        target,
        operations,
        [
            connection_payload("entry-1", "op-1", "conn-1"),
            connection_payload("entry-1", "op-2", "conn-2"),
        ],
    )
    assert two_successors.status_code == 422, two_successors.text
    payload = two_successors.json()
    assert payload["field_path"] == "scenarios.0.connections.1.source_node_id"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.duplicateSuccessor"

    self_loop = save_scenario(
        client,
        target,
        operations,
        [connection_payload("entry-1", "entry-1", "conn-1")],
    )
    assert self_loop.status_code == 422, self_loop.text
    assert self_loop.json()["field_path"] == "scenarios.0.connections.0.target_node_id"
    assert self_loop.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.connectionSelf"
    )

    unknown = save_scenario(
        client,
        target,
        operations,
        [connection_payload("ghost-1", "op-1", "conn-1")],
    )
    assert unknown.status_code == 422, unknown.text
    assert unknown.json()["field_path"] == "scenarios.0.connections.0.source_node_id"
    assert unknown.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.connectionEndpointInvalid"
    )


def test_connection_rejects_merging_into_operation_and_result_successor(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    nodes = [
        {"node_id": "entry-1", "kind": "operation", "text": ""},
        {"node_id": "op-1", "kind": "operation", "text": ""},
        {"node_id": "op-2", "kind": "operation", "text": ""},
        {"node_id": "result-1", "kind": "result", "result_type": "pass", "text": ""},
    ]

    merged = save_scenario(
        client,
        target,
        nodes,
        [
            connection_payload("entry-1", "op-1", "conn-1"),
            connection_payload("op-2", "op-1", "conn-2"),
        ],
    )
    assert merged.status_code == 422, merged.text
    assert merged.json()["field_path"] == "scenarios.0.connections.1.target_node_id"
    assert merged.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.mergeIntoOperation"
    )

    result_successor = save_scenario(
        client,
        target,
        nodes,
        [
            connection_payload("result-1", "op-1", "conn-1"),
        ],
    )
    assert result_successor.status_code == 422, result_successor.text
    assert result_successor.json()["field_path"] == "scenarios.0.connections.0.source_node_id"
    assert result_successor.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.connectionSourceInvalid"
    )


def test_connection_rejects_cycles_but_allows_shared_result_target(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    nodes = [
        {"node_id": "entry-1", "kind": "operation", "text": ""},
        {"node_id": "op-1", "kind": "operation", "text": ""},
        {"node_id": "op-2", "kind": "operation", "text": ""},
        {"node_id": "result-1", "kind": "result", "result_type": "fail", "text": ""},
    ]

    cyclic = save_scenario(
        client,
        target,
        nodes,
        [
            connection_payload("entry-1", "op-1", "conn-1"),
            connection_payload("op-1", "op-2", "conn-2"),
            connection_payload("op-2", "entry-1", "conn-3"),
        ],
    )
    assert cyclic.status_code == 422, cyclic.text
    assert cyclic.json()["field_path"] == "scenarios.0.connections"
    assert cyclic.json()["issues"][0]["message_key"] == "errors.inspectionWork.connectionCycle"

    shared_result = save_scenario(
        client,
        target,
        nodes,
        [
            connection_payload("entry-1", "op-1", "conn-1"),
            connection_payload("op-1", "result-1", "conn-2"),
            connection_payload("op-2", "result-1", "conn-3"),
        ],
    )
    assert shared_result.status_code == 200, shared_result.text
    assert len(shared_result.json()["scenarios"][0]["connections"]) == 3


def test_connection_ids_must_be_unique_within_work(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    nodes = [
        {"node_id": "entry-1", "kind": "operation", "text": ""},
        {"node_id": "op-1", "kind": "operation", "text": ""},
        {"node_id": "op-2", "kind": "operation", "text": ""},
    ]

    duplicated = save_scenario(
        client,
        target,
        nodes,
        [
            connection_payload("entry-1", "op-1", "same-id"),
            connection_payload("op-1", "op-2", "same-id"),
        ],
    )

    assert duplicated.status_code == 422, duplicated.text
    assert duplicated.json()["field_path"] == "scenarios.0.connections.1.connection_id"
    assert duplicated.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.duplicateElementId"
    )
