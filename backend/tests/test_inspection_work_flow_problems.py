"""Flow validation and problem navigation (ticket 08)."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work_canvas import prepare, read_work, save_work


def flow_problems(client: TestClient, target: Path) -> Any:
    return client.get(
        "/api/inspection-work/flow-problems",
        params={"path": str(target), "test_item_id": "6.1.1", "target": "UAV"},
    )


def test_new_work_returns_an_empty_structured_problem_list(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    response = flow_problems(client, target)

    assert response.status_code == 200, response.text
    body = response.json()
    work = read_work(client, target).json()
    assert body["project_id"] == work["project_id"]
    assert body["chapter_id"] == work["chapter_id"]
    assert body["test_item_id"] == "6.1.1"
    assert body["target"] == "UAV"
    assert body["work_id"] == work["work_id"]
    assert body["revision"] == 0
    assert body["count"] == 0
    assert body["problems"] == []


def test_blank_operations_and_empty_scenario_report_locatable_problems(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    saved = save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": "  "}],
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB 情境",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": "  "},
                    {"node_id": "result-1", "kind": "result", "text": "通過", "result_type": "pass"},
                ],
                "connections": [
                    {
                        "connection_id": "conn-1",
                        "source_node_id": "entry-1",
                        "target_node_id": "result-1",
                    }
                ],
            },
            {"scenario_id": "scenario-2", "name": "空白情境", "nodes": []},
        ],
    )
    # Editing keeps incomplete structures saved; problems stay reportable.
    assert saved.status_code == 200, saved.text

    body = flow_problems(client, target).json()
    problems = body["problems"]
    assert [problem["problem_type"] for problem in problems] == [
        "operation_blank",
        "operation_blank",
        "scenario_entry_missing",
    ]
    step_problem, entry_problem, empty_problem = problems
    assert step_problem["message_key"] == "inspectionWork.flow.operationBlank"
    assert step_problem["scenario_id"] is None
    assert step_problem["element_kind"] == "node"
    assert step_problem["element_ids"] == ["step-1"]
    assert entry_problem["scenario_id"] == "scenario-1"
    assert entry_problem["element_kind"] == "node"
    assert entry_problem["element_ids"] == ["entry-1"]
    assert empty_problem["message_key"] == "inspectionWork.flow.entryMissing"
    assert empty_problem["scenario_id"] == "scenario-2"
    assert empty_problem["element_kind"] == "scenario"
    assert empty_problem["element_ids"] == ["scenario-2"]
    assert body["count"] == 3

    # Reopening the work keeps the same problems so they can be fixed later.
    assert read_work(client, target).status_code == 200
    assert flow_problems(client, target).json()["count"] == 3
