"""Operation nodes, result nodes and in-scenario connections (ticket 06)."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work_canvas import decision_tree_scenario, prepare, read_work, save_work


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


def test_scenario_allows_decision_nodes_and_results(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)

    saved = save_work(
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
    assert saved.status_code == 200, saved.text
    assert [node["kind"] for node in saved.json()["scenarios"][0]["nodes"]] == [
        "operation",
        "decision",
    ]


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


def connection_payload(source: str, target: str, connection_id: str = "conn") -> dict[str, Any]:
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
    assert self_loop.json()["issues"][0]["message_key"] == ("errors.inspectionWork.connectionSelf")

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
    assert merged.json()["issues"][0]["message_key"] == ("errors.inspectionWork.mergeIntoOperation")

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


def create_scenario(client: TestClient, target: Path, expected_revision: int) -> str:
    response = client.post(
        "/api/inspection-work/scenario",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": expected_revision,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["scenarios"][-1]["scenario_id"]


def create_entry(client: TestClient, target: Path, expected_revision: int, scenario_id: str) -> str:
    response = client.post(
        "/api/inspection-work/scenario-step",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": expected_revision,
            "scenario_id": scenario_id,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["scenarios"][-1]["nodes"][0]["node_id"]


def add_node(client: TestClient, target: Path, payload: dict[str, Any]) -> Any:
    return client.post(
        "/api/inspection-work/scenario-node",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            **payload,
        },
    )


def test_add_scenario_node_appends_operation_and_connects(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    scenario_id = create_scenario(client, target, 0)
    entry_id = create_entry(client, target, 1, scenario_id)

    created = add_node(
        client,
        target,
        {"expected_revision": 2, "scenario_id": scenario_id, "source_node_id": entry_id},
    )

    assert created.status_code == 200, created.text
    body = created.json()
    assert body["revision"] == 3
    assert body["status"] == "in_progress"
    nodes = body["scenarios"][0]["nodes"]
    assert [node["kind"] for node in nodes] == ["operation", "operation"]
    new_node = nodes[1]
    assert new_node["node_id"] != entry_id
    assert len(new_node["node_id"]) == 32
    assert new_node["text"] == ""
    assert new_node["position"] is None
    connections = body["scenarios"][0]["connections"]
    assert len(connections) == 1
    assert connections[0]["source_node_id"] == entry_id
    assert connections[0]["target_node_id"] == new_node["node_id"]
    assert len(connections[0]["connection_id"]) == 32

    reopened = read_work(client, target)
    assert len(reopened.json()["scenarios"][0]["connections"]) == 1


def test_add_scenario_node_inserts_operation_and_rewires_successor(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    scenario_id = create_scenario(client, target, 0)
    entry_id = create_entry(client, target, 1, scenario_id)
    result = add_node(
        client,
        target,
        {
            "expected_revision": 2,
            "scenario_id": scenario_id,
            "source_node_id": entry_id,
            "kind": "result",
            "result_type": "pass",
        },
    )
    assert result.status_code == 200, result.text
    original_connection = result.json()["scenarios"][0]["connections"][0]

    inserted = add_node(
        client,
        target,
        {"expected_revision": 3, "scenario_id": scenario_id, "source_node_id": entry_id},
    )

    assert inserted.status_code == 200, inserted.text
    body = inserted.json()
    nodes = body["scenarios"][0]["nodes"]
    assert [node["kind"] for node in nodes] == ["operation", "operation", "result"]
    middle_id = nodes[1]["node_id"]
    connections = body["scenarios"][0]["connections"]
    assert len(connections) == 2
    rewired = next(
        connection
        for connection in connections
        if connection["connection_id"] == original_connection["connection_id"]
    )
    assert rewired["source_node_id"] == middle_id
    assert rewired["target_node_id"] == nodes[2]["node_id"]
    added = next(
        connection
        for connection in connections
        if connection["connection_id"] != original_connection["connection_id"]
    )
    assert added["source_node_id"] == entry_id
    assert added["target_node_id"] == middle_id


def test_add_scenario_node_reuses_existing_result_type(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "情境一",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {"node_id": "op-1", "kind": "operation", "text": ""},
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text

    first = add_node(
        client,
        target,
        {
            "expected_revision": 1,
            "scenario_id": "scenario-1",
            "source_node_id": "op-1",
            "kind": "result",
            "result_type": "pass",
        },
    )
    assert first.status_code == 200, first.text
    body = first.json()
    result_nodes = [node for node in body["scenarios"][0]["nodes"] if node["kind"] == "result"]
    assert len(result_nodes) == 1
    result_id = result_nodes[0]["node_id"]

    second = add_node(
        client,
        target,
        {
            "expected_revision": 2,
            "scenario_id": "scenario-1",
            "source_node_id": "entry-1",
            "kind": "result",
            "result_type": "pass",
        },
    )

    assert second.status_code == 200, second.text
    body = second.json()
    assert len([node for node in body["scenarios"][0]["nodes"] if node["kind"] == "result"]) == 1
    targets = [connection["target_node_id"] for connection in body["scenarios"][0]["connections"]]
    assert targets.count(result_id) == 2


def test_add_scenario_node_rejects_illegal_requests(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    scenario_id = create_scenario(client, target, 0)
    entry_id = create_entry(client, target, 1, scenario_id)
    with_successor = add_node(
        client,
        target,
        {"expected_revision": 2, "scenario_id": scenario_id, "source_node_id": entry_id},
    )
    assert with_successor.status_code == 200, with_successor.text
    operation_id = with_successor.json()["scenarios"][0]["nodes"][1]["node_id"]

    insert_result = add_node(
        client,
        target,
        {
            "expected_revision": 3,
            "scenario_id": scenario_id,
            "source_node_id": entry_id,
            "kind": "result",
            "result_type": "fail",
        },
    )
    assert insert_result.status_code == 422, insert_result.text
    payload = insert_result.json()
    assert payload["field_path"] == "source_node_id"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.resultHasSuccessor"

    missing_type = add_node(
        client,
        target,
        {
            "expected_revision": 3,
            "scenario_id": scenario_id,
            "source_node_id": operation_id,
            "kind": "result",
        },
    )
    assert missing_type.status_code == 422, missing_type.text
    assert missing_type.json()["field_path"] == "result_type"
    assert missing_type.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.resultTypeRequired"
    )

    unknown_source = add_node(
        client,
        target,
        {
            "expected_revision": 3,
            "scenario_id": scenario_id,
            "source_node_id": "ghost-node",
        },
    )
    assert unknown_source.status_code == 404
    assert unknown_source.json()["code"] == "inspection_work_not_found"

    stale = add_node(
        client,
        target,
        {"expected_revision": 1, "scenario_id": scenario_id, "source_node_id": entry_id},
    )
    assert stale.status_code == 409
    assert stale.json()["code"] == "inspection_work_revision_conflict"


def delete_node(client: TestClient, target: Path, payload: dict[str, Any]) -> Any:
    return client.request(
        "DELETE",
        "/api/inspection-work/scenario-node",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            **payload,
        },
    )


def test_delete_middle_operation_rewires_predecessor_and_successor(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "情境一",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {"node_id": "op-1", "kind": "operation", "text": "中間步驟"},
                    {"node_id": "op-2", "kind": "operation", "text": ""},
                ],
                "connections": [
                    connection_payload("entry-1", "op-1", "conn-1"),
                    connection_payload("op-1", "op-2", "conn-2"),
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text

    deleted = delete_node(
        client,
        target,
        {
            "expected_revision": 1,
            "scenario_id": "scenario-1",
            "node_id": "op-1",
        },
    )

    assert deleted.status_code == 200, deleted.text
    body = deleted.json()
    assert body["revision"] == 2
    scenario = body["scenarios"][0]
    assert [node["node_id"] for node in scenario["nodes"]] == ["entry-1", "op-2"]
    assert len(scenario["connections"]) == 1
    rewired = scenario["connections"][0]
    assert rewired["source_node_id"] == "entry-1"
    assert rewired["target_node_id"] == "op-2"
    assert rewired["source_handle"] == "right"
    assert rewired["target_handle"] == "left"
    assert rewired["connection_id"] != "conn-1"

    reopened = read_work(client, target)
    assert [node["node_id"] for node in reopened.json()["scenarios"][0]["nodes"]] == [
        "entry-1",
        "op-2",
    ]


def test_delete_node_without_full_relations_only_removes_itself(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "情境一",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {"node_id": "op-1", "kind": "operation", "text": ""},
                    {"node_id": "op-2", "kind": "operation", "text": ""},
                ],
                "connections": [connection_payload("entry-1", "op-1", "conn-1")],
            }
        ],
    )
    assert saved.status_code == 200, saved.text

    deleted = delete_node(
        client,
        target,
        {"expected_revision": 1, "scenario_id": "scenario-1", "node_id": "op-1"},
    )

    assert deleted.status_code == 200, deleted.text
    scenario = deleted.json()["scenarios"][0]
    assert [node["node_id"] for node in scenario["nodes"]] == ["entry-1", "op-2"]
    assert scenario["connections"] == []


def test_delete_result_node_removes_incoming_connections_and_entry_is_protected(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "情境一",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {
                        "node_id": "decision-1",
                        "kind": "decision",
                        "question": "是否通過",
                        "options": [
                            {"option_id": "option-pass", "text": "是"},
                            {"option_id": "option-fail", "text": "否"},
                        ],
                    },
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "result_type": "pass",
                        "text": "通過敘述",
                    },
                    {
                        "node_id": "result-2",
                        "kind": "result",
                        "result_type": "fail",
                        "text": "不通過敘述",
                    },
                    {
                        "node_id": "result-3",
                        "kind": "result",
                        "result_type": "not_applicable",
                        "text": "",
                    },
                ],
                "connections": [
                    connection_payload("entry-1", "decision-1", "conn-1"),
                    {
                        **connection_payload("decision-1", "result-1", "conn-2"),
                        "source_option_id": "option-pass",
                    },
                    {
                        **connection_payload("decision-1", "result-2", "conn-3"),
                        "source_option_id": "option-fail",
                    },
                ],
                "answers": {"decision-1": "option-pass"},
            }
        ],
    )
    assert saved.status_code == 200, saved.text

    removed = delete_node(
        client,
        target,
        {"expected_revision": 1, "scenario_id": "scenario-1", "node_id": "result-1"},
    )
    assert removed.status_code == 200, removed.text
    body = removed.json()
    assert body["revision"] == 2
    scenario = body["scenarios"][0]
    assert [node["node_id"] for node in scenario["nodes"]] == [
        "entry-1",
        "decision-1",
        "result-2",
        "result-3",
    ]
    assert [connection["connection_id"] for connection in scenario["connections"]] == [
        "conn-1",
        "conn-3",
    ]
    assert scenario["answers"] == {"decision-1": "option-pass"}

    reopened = read_work(client, target)
    assert reopened.json()["scenarios"] == body["scenarios"]

    entry = delete_node(
        client,
        target,
        {"expected_revision": 2, "scenario_id": "scenario-1", "node_id": "entry-1"},
    )
    assert entry.status_code == 422, entry.text
    assert entry.json()["issues"][0]["message_key"] == ("errors.inspectionWork.entryNotDeletable")

    unreferenced = delete_node(
        client,
        target,
        {"expected_revision": 2, "scenario_id": "scenario-1", "node_id": "result-3"},
    )
    assert unreferenced.status_code == 200, unreferenced.text
    assert unreferenced.json()["revision"] == 3
    remaining = unreferenced.json()["scenarios"][0]
    assert [node["node_id"] for node in remaining["nodes"]] == [
        "entry-1",
        "decision-1",
        "result-2",
    ]
    assert [connection["connection_id"] for connection in remaining["connections"]] == [
        "conn-1",
        "conn-3",
    ]


def test_delete_decision_node_clears_its_stored_answer(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(client, target, 0, scenarios=[decision_tree_scenario()])
    assert saved.status_code == 200, saved.text
    assert saved.json()["scenarios"][0]["answers"] == {"decision-1": "option-adb"}

    deleted = delete_node(
        client,
        target,
        {"expected_revision": 1, "scenario_id": "scenario-1", "node_id": "decision-1"},
    )
    assert deleted.status_code == 200, deleted.text
    scenario = deleted.json()["scenarios"][0]
    assert scenario["answers"] == {}
    assert "decision-1" not in [node["node_id"] for node in scenario["nodes"]]

    reopened = read_work(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["scenarios"][0]["answers"] == {}


def test_delete_scenario_node_rejects_unknown_identifiers(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    scenario_id = create_scenario(client, target, 0)
    entry_id = create_entry(client, target, 1, scenario_id)

    unknown_scenario = delete_node(
        client,
        target,
        {"expected_revision": 2, "scenario_id": "ghost", "node_id": entry_id},
    )
    assert unknown_scenario.status_code == 404
    assert unknown_scenario.json()["code"] == "inspection_work_not_found"

    unknown_node = delete_node(
        client,
        target,
        {"expected_revision": 2, "scenario_id": scenario_id, "node_id": "ghost"},
    )
    assert unknown_node.status_code == 404
    assert unknown_node.json()["code"] == "inspection_work_not_found"


def save_open_scenario(client: TestClient, target: Path) -> None:
    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "情境一",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {"node_id": "op-1", "kind": "operation", "text": ""},
                    {"node_id": "op-2", "kind": "operation", "text": ""},
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text


def connection_command(client: TestClient, target: Path, payload: dict[str, Any]) -> Any:
    return client.post(
        "/api/inspection-work/scenario-connection",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "scenario_id": "scenario-1",
            **payload,
        },
    )


def connection_delete(client: TestClient, target: Path, payload: dict[str, Any]) -> Any:
    return client.request(
        "DELETE",
        "/api/inspection-work/scenario-connection",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "scenario_id": "scenario-1",
            **payload,
        },
    )


def test_create_connection_command_links_nodes_with_handles(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    save_open_scenario(client, target)

    created = connection_command(
        client,
        target,
        {
            "expected_revision": 1,
            "source_node_id": "entry-1",
            "target_node_id": "op-1",
            "source_handle": "top",
            "target_handle": "bottom",
        },
    )

    assert created.status_code == 200, created.text
    body = created.json()
    assert body["revision"] == 2
    connections = body["scenarios"][0]["connections"]
    assert len(connections) == 1
    assert len(connections[0]["connection_id"]) == 32
    assert connections[0]["source_node_id"] == "entry-1"
    assert connections[0]["target_node_id"] == "op-1"
    assert connections[0]["source_handle"] == "top"
    assert connections[0]["target_handle"] == "bottom"

    second = connection_command(
        client,
        target,
        {
            "expected_revision": 2,
            "source_node_id": "entry-1",
            "target_node_id": "op-2",
        },
    )
    assert second.status_code == 422, second.text
    payload = second.json()
    assert payload["field_path"] == "scenarios.0.connections.1.source_node_id"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.duplicateSuccessor"

    merged = connection_command(
        client,
        target,
        {
            "expected_revision": 2,
            "source_node_id": "op-2",
            "target_node_id": "op-1",
        },
    )
    assert merged.status_code == 422, merged.text
    assert merged.json()["issues"][0]["message_key"] == ("errors.inspectionWork.mergeIntoOperation")

    reopened = read_work(client, target)
    assert len(reopened.json()["scenarios"][0]["connections"]) == 1


def test_reconnect_connection_updates_original_in_place(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "情境一",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {"node_id": "op-1", "kind": "operation", "text": ""},
                    {"node_id": "op-2", "kind": "operation", "text": ""},
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "result_type": "pass",
                        "text": "",
                    },
                ],
                "connections": [
                    connection_payload("entry-1", "op-1", "conn-1"),
                    connection_payload("op-1", "op-2", "conn-2"),
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text

    reconnected = connection_command(
        client,
        target,
        {
            "expected_revision": 1,
            "connection_id": "conn-2",
            "source_node_id": "op-1",
            "target_node_id": "result-1",
            "source_handle": "bottom",
            "target_handle": "top",
        },
    )

    assert reconnected.status_code == 200, reconnected.text
    body = reconnected.json()
    assert body["revision"] == 2
    connections = body["scenarios"][0]["connections"]
    assert len(connections) == 2
    updated = next(c for c in connections if c["connection_id"] == "conn-2")
    assert updated["target_node_id"] == "result-1"
    assert updated["source_handle"] == "bottom"
    assert updated["target_handle"] == "top"
    assert len({c["connection_id"] for c in connections}) == 2

    violating = connection_command(
        client,
        target,
        {
            "expected_revision": 2,
            "connection_id": "conn-2",
            "source_node_id": "entry-1",
            "target_node_id": "result-1",
        },
    )
    assert violating.status_code == 422, violating.text
    assert violating.json()["field_path"] == "scenarios.0.connections.1.source_node_id"
    assert violating.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.duplicateSuccessor"
    )

    unknown = connection_command(
        client,
        target,
        {
            "expected_revision": 2,
            "connection_id": "ghost-connection",
            "source_node_id": "entry-1",
            "target_node_id": "op-2",
        },
    )
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "inspection_work_not_found"


def test_delete_connection_keeps_both_nodes(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "情境一",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {"node_id": "op-1", "kind": "operation", "text": "查驗"},
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "result_type": "not_applicable",
                        "text": "",
                    },
                ],
                "connections": [
                    connection_payload("entry-1", "op-1", "conn-1"),
                    connection_payload("op-1", "result-1", "conn-2"),
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text

    deleted = connection_delete(
        client,
        target,
        {"expected_revision": 1, "connection_id": "conn-2"},
    )

    assert deleted.status_code == 200, deleted.text
    body = deleted.json()
    assert body["revision"] == 2
    scenario = body["scenarios"][0]
    assert [node["node_id"] for node in scenario["nodes"]] == [
        "entry-1",
        "op-1",
        "result-1",
    ]
    assert [connection["connection_id"] for connection in scenario["connections"]] == ["conn-1"]

    unknown = connection_delete(
        client,
        target,
        {"expected_revision": 2, "connection_id": "ghost-connection"},
    )
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "inspection_work_not_found"

    reopened = read_work(client, target)
    assert len(reopened.json()["scenarios"][0]["nodes"]) == 3
    assert len(reopened.json()["scenarios"][0]["connections"]) == 1


def test_node_and_connection_endpoints_are_in_openapi_schema() -> None:
    from uavshield.main import create_app

    schema = create_app().openapi()

    for path in (
        "/api/inspection-work/scenario-node",
        "/api/inspection-work/scenario-connection",
    ):
        operations = schema["paths"][path]
        assert {"post", "delete"} <= set(operations)
        for method in ("post", "delete"):
            assert operations[method]["responses"]["200"]["content"]["application/json"]["schema"][
                "$ref"
            ].endswith("InspectionWorkResponse")

    node_request = schema["components"]["schemas"]["InspectionScenarioNodeRequest"]["properties"]
    assert {"scenario_id", "source_node_id", "kind", "result_type"} <= set(node_request)
    connection_request = schema["components"]["schemas"]["InspectionScenarioConnectionRequest"][
        "properties"
    ]
    assert {"scenario_id", "source_node_id", "target_node_id", "connection_id"} <= set(
        connection_request
    )
    scenario = schema["components"]["schemas"]["InspectionScenario"]["properties"]
    assert "connections" in scenario
    node = schema["components"]["schemas"]["InspectionCanvasNode"]["properties"]
    assert {"result_type", "position"} <= set(node)
