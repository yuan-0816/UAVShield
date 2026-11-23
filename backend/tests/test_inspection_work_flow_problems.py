"""Flow validation and problem navigation (ticket 08)."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work_canvas import prepare, read_work, save_work
from uavshield.inspection_work.flow_validation import collect_flow_problems
from uavshield.inspection_work.models import (
    InspectionCanvasNode,
    InspectionConnection,
    InspectionScenario,
)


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
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "text": "通過",
                        "result_type": "pass",
                    },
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


def test_missing_and_unreachable_results_report_result_reachability(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "未接結果",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": "查驗文件"},
                    {"node_id": "op-1", "kind": "operation", "text": "查驗設定"},
                ],
                "connections": [
                    {
                        "connection_id": "conn-1",
                        "source_node_id": "entry-1",
                        "target_node_id": "op-1",
                    }
                ],
            },
            {
                "scenario_id": "scenario-2",
                "name": "孤立結果",
                "nodes": [
                    {"node_id": "entry-2", "kind": "operation", "text": "查驗文件"},
                    {"node_id": "result-2", "kind": "result", "text": "", "result_type": "pass"},
                ],
            },
        ],
    )
    assert saved.status_code == 200, saved.text

    problems = flow_problems(client, target).json()["problems"]
    assert [
        (problem["problem_type"], problem["scenario_id"], problem["element_ids"])
        for problem in problems
    ] == [
        ("result_missing", "scenario-1", ["scenario-1"]),
        ("result_missing", "scenario-2", ["scenario-2"]),
        ("result_unreachable", "scenario-2", ["result-2"]),
    ]
    assert problems[0]["message_key"] == "inspectionWork.flow.resultMissing"
    assert problems[0]["element_kind"] == "scenario"
    assert problems[2]["message_key"] == "inspectionWork.flow.resultUnreachable"
    assert problems[2]["element_kind"] == "node"


def test_decision_question_and_option_problems_report_on_the_node(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "判斷情境",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": "查驗文件"},
                    {
                        "node_id": "decision-1",
                        "kind": "decision",
                        "question": "  ",
                        "options": [
                            {"option_id": "opt-1", "text": ""},
                            {"option_id": "opt-2", "text": " Wi-Fi "},
                            {"option_id": "opt-3", "text": "wi-fi"},
                        ],
                    },
                    {
                        "node_id": "decision-2",
                        "kind": "decision",
                        "question": "選擇哪個測項",
                        "options": [{"option_id": "opt-4", "text": "唯一選項"}],
                    },
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "text": "完成",
                        "result_type": "pass",
                    },
                ],
                "connections": [
                    {
                        "connection_id": "conn-1",
                        "source_node_id": "entry-1",
                        "target_node_id": "decision-1",
                    },
                    {
                        "connection_id": "conn-2",
                        "source_node_id": "decision-1",
                        "target_node_id": "decision-2",
                        "source_option_id": "opt-2",
                    },
                    {
                        "connection_id": "conn-3",
                        "source_node_id": "decision-1",
                        "target_node_id": "result-1",
                        "source_option_id": "opt-1",
                    },
                ],
            },
        ],
    )
    assert saved.status_code == 200, saved.text

    problems = flow_problems(client, target).json()["problems"]
    assert [(problem["problem_type"], problem["element_ids"]) for problem in problems] == [
        ("decision_question_blank", ["decision-1"]),
        ("decision_option_blank", ["decision-1"]),
        ("decision_option_duplicate", ["decision-1"]),
        ("decision_option_count", ["decision-2"]),
    ]
    assert all(problem["scenario_id"] == "scenario-1" for problem in problems)
    assert all(problem["element_kind"] == "node" for problem in problems)
    assert problems[0]["message_key"] == "inspectionWork.flow.decisionQuestionBlank"
    assert problems[2]["message_key"] == "inspectionWork.flow.decisionOptionDuplicate"
    assert problems[3]["message_key"] == "inspectionWork.flow.decisionOptionCount"


def test_invalid_connections_report_cycle_cross_scenario_and_duplicate_successor() -> None:
    common_steps = [InspectionCanvasNode(node_id="step-1", kind="operation", text="查驗文件")]
    scenarios = [
        InspectionScenario(
            scenario_id="scenario-1",
            name="循環與重複",
            nodes=[
                InspectionCanvasNode(node_id="entry-1", kind="operation", text="查驗甲"),
                InspectionCanvasNode(node_id="op-a", kind="operation", text="查驗乙"),
                InspectionCanvasNode(node_id="op-b", kind="operation", text="查驗丙"),
            ],
            connections=[
                InspectionConnection(
                    connection_id="conn-dup-a",
                    source_node_id="entry-1",
                    target_node_id="op-a",
                ),
                InspectionConnection(
                    connection_id="conn-dup-b",
                    source_node_id="entry-1",
                    target_node_id="op-b",
                ),
                InspectionConnection(
                    connection_id="conn-cycle-a",
                    source_node_id="op-a",
                    target_node_id="op-b",
                ),
                InspectionConnection(
                    connection_id="conn-cycle-b",
                    source_node_id="op-b",
                    target_node_id="op-a",
                ),
            ],
        ),
        InspectionScenario(
            scenario_id="scenario-2",
            name="跨情境連線",
            nodes=[InspectionCanvasNode(node_id="entry-2", kind="operation", text="查驗丁")],
            connections=[
                InspectionConnection(
                    connection_id="conn-cross",
                    source_node_id="entry-2",
                    target_node_id="entry-1",
                ),
                InspectionConnection(
                    connection_id="conn-dangling",
                    source_node_id="entry-2",
                    target_node_id="ghost-9",
                ),
            ],
        ),
    ]

    problems = collect_flow_problems(common_steps, scenarios)

    assert [
        (problem.problem_type, problem.scenario_id, problem.element_ids) for problem in problems
    ] == [
        ("result_missing", "scenario-1", ["scenario-1"]),
        (
            "connection_duplicate_successor",
            "scenario-1",
            ["conn-dup-a", "conn-dup-b"],
        ),
        ("connection_cycle", "scenario-1", ["conn-cycle-a", "conn-cycle-b"]),
        ("result_missing", "scenario-2", ["scenario-2"]),
        ("connection_cross_scenario", "scenario-2", ["conn-cross"]),
        ("connection_endpoint_invalid", "scenario-2", ["conn-dangling"]),
    ]
    assert problems[1].element_kind == "connection"
    assert problems[1].message_key == "inspectionWork.flow.connectionDuplicateSuccessor"
    assert problems[2].message_key == "inspectionWork.flow.connectionCycle"
    assert problems[4].message_key == "inspectionWork.flow.connectionCrossScenario"
    assert problems[5].message_key == "inspectionWork.flow.connectionEndpointInvalid"


def test_flow_problem_endpoint_is_in_openapi_schema() -> None:
    from uavshield.main import create_app

    schema = create_app().openapi()

    assert "get" in schema["paths"]["/api/inspection-work/flow-problems"]
    ref = schema["paths"]["/api/inspection-work/flow-problems"]["get"]["responses"]["200"][
        "content"
    ]["application/json"]["schema"]["$ref"]
    assert ref.endswith("InspectionFlowProblemsResponse")
    problem_properties = schema["components"]["schemas"]["FlowProblem"]["properties"]
    assert {
        "problem_type",
        "message_key",
        "params",
        "scenario_id",
        "element_kind",
        "element_ids",
    } <= set(problem_properties)
