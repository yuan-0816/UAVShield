"""Work judgment conditions and the not-applicable choice (ticket 20)."""

import json
from pathlib import Path
from typing import Any, cast

from fastapi.testclient import TestClient

from test_inspection_work import create_project, make_client, seed_catalog
from uavshield.main import create_app


def seed_judgment_standard(client: TestClient) -> dict[str, Any]:
    created = client.post("/api/standards").json()
    put = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={
            "name": "判定規範",
            "standard_id": "uav-judgment",
            "version": "1.0",
            "release_date": "2026-01-15",
            "doc_moda_no": "數位韌性字第1155000517號",
            "doc_motc_no": "交航字第11500099111號",
            "chapters": [
                {
                    "chapter_id": "6",
                    "name": "系統",
                    "test_items": [
                        {
                            "test_item_id": "6.1.1",
                            "name": "AND 測項",
                            "targets": ["UAV"],
                            "purpose": "目的",
                            "method": "方法",
                            "criteria": ["條件一", "條件二"],
                            "criteria_logic": "AND",
                        },
                        {
                            "test_item_id": "6.1.2",
                            "name": "OR 測項",
                            "targets": ["UAV", "GCS"],
                            "purpose": "目的",
                            "method": "方法",
                            "criteria": ["條件甲", "條件乙"],
                            "criteria_logic": "OR",
                        },
                    ],
                },
            ],
        },
    )
    assert put.status_code == 200, put.text
    activated = client.post(f"/api/standards/{created['standard_version_id']}/activate")
    assert activated.status_code == 200, activated.text
    return activated.json()


def open_project(tmp_path: Path) -> tuple[TestClient, Path]:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_judgment_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6"])
    return client, Path(created["path"])


def read_work(
    client: TestClient, target: Path, test_item_id: str, target_name: str
) -> dict[str, Any]:
    response = client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": test_item_id, "target": target_name},
    )
    assert response.status_code == 200, response.text
    return response.json()


def save_work(
    client: TestClient,
    target: Path,
    test_item_id: str,
    target_name: str,
    expected_revision: int,
    **fields: Any,
) -> Any:
    return client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": test_item_id,
            "target": target_name,
            "expected_revision": expected_revision,
            "note": "",
            **fields,
        },
    )


def stored_work(target: Path, test_item_id: str, target_name: str) -> dict[str, Any]:
    payload = json.loads((target / "project.json").read_text(encoding="utf-8"))
    return payload["inspection_work"]["test_items"][test_item_id]["works"][target_name]


def test_condition_values_roundtrip_and_working_result(tmp_path: Path) -> None:
    client, target = open_project(tmp_path)

    body = read_work(client, target, "6.1.1", "UAV")
    assert body["criteria"] == ["條件一", "條件二"]
    assert body["criteria_logic"] == "AND"
    assert body["condition_values"] == {}
    assert body["not_applicable"] is False
    # AND 邏輯下未勾選即條件未成立, 工作中結果為未通過。
    assert body["working_result"] == "fail"

    partial = save_work(
        client, target, "6.1.1", "UAV", body["revision"], condition_values={"0": True}
    )
    assert partial.status_code == 200, partial.text
    assert partial.json()["working_result"] == "fail"

    complete = save_work(
        client,
        target,
        "6.1.1",
        "UAV",
        partial.json()["revision"],
        condition_values={"0": True, "1": True},
    )
    assert complete.status_code == 200, complete.text
    assert complete.json()["working_result"] == "pass"
    assert complete.json()["status"] == "in_progress"

    stored = stored_work(target, "6.1.1", "UAV")
    assert stored["condition_values"] == {"0": True, "1": True}
    assert stored["not_applicable"] is False

    reopened_client = TestClient(create_app(data_dir=tmp_path / "shared-data"))
    reopened = read_work(reopened_client, target, "6.1.1", "UAV")
    assert reopened["condition_values"] == {"0": True, "1": True}
    assert reopened["working_result"] == "pass"


def test_or_logic_working_result(tmp_path: Path) -> None:
    client, target = open_project(tmp_path)

    body = read_work(client, target, "6.1.2", "UAV")
    assert body["criteria_logic"] == "OR"
    assert body["working_result"] == "fail"

    checked = save_work(
        client, target, "6.1.2", "UAV", body["revision"], condition_values={"1": True}
    )
    assert checked.status_code == 200, checked.text
    assert checked.json()["working_result"] == "pass"

    cleared = save_work(
        client,
        target,
        "6.1.2",
        "UAV",
        checked.json()["revision"],
        condition_values={"0": False, "1": False},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["working_result"] == "fail"


def test_save_rejects_condition_keys_outside_bound_criteria(tmp_path: Path) -> None:
    client, target = open_project(tmp_path)
    body = read_work(client, target, "6.1.1", "UAV")

    response = save_work(
        client, target, "6.1.1", "UAV", body["revision"], condition_values={"7": True}
    )

    assert response.status_code == 422, response.text
    payload = response.json()
    assert payload["code"] == "inspection_work_invalid"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.conditionUnknown"
    assert stored_work(target, "6.1.1", "UAV")["condition_values"] == {}


def test_condition_values_are_isolated_per_target(tmp_path: Path) -> None:
    client, target = open_project(tmp_path)

    uav = read_work(client, target, "6.1.2", "UAV")
    saved = save_work(client, target, "6.1.2", "UAV", uav["revision"], condition_values={"0": True})
    assert saved.status_code == 200, saved.text

    gcs = read_work(client, target, "6.1.2", "GCS")
    assert gcs["condition_values"] == {}
    assert gcs["working_result"] == "fail"


def decision_scenario() -> dict[str, Any]:
    """One participating scenario whose active path reaches an NA result."""
    return {
        "scenario_id": "sc-1",
        "name": "情境一",
        "excluded": False,
        "nodes": [
            {"node_id": "n1", "kind": "operation", "text": "執行檢查"},
            {
                "node_id": "n2",
                "kind": "decision",
                "text": "",
                "question": "是否套用本作業",
                "options": [
                    {"option_id": "o1", "text": "套用"},
                    {"option_id": "o2", "text": "不套用"},
                ],
            },
            {
                "node_id": "n3",
                "kind": "result",
                "text": "本案不測試此項目",
                "result_type": "not_applicable",
            },
        ],
        "connections": [
            {
                "connection_id": "c1",
                "source_node_id": "n1",
                "target_node_id": "n2",
                "source_handle": "right",
                "target_handle": "left",
                "source_option_id": None,
            },
            {
                "connection_id": "c2",
                "source_node_id": "n2",
                "target_node_id": "n3",
                "source_handle": "right",
                "target_handle": "left",
                "source_option_id": "o1",
            },
        ],
        "answers": {"n2": "o1"},
    }


def test_not_applicable_choice_keeps_conditions_and_answers(tmp_path: Path) -> None:
    client, target = open_project(tmp_path)
    body = read_work(client, target, "6.1.1", "UAV")
    conditions = {"0": True, "1": True}

    with_scenarios = save_work(
        client,
        target,
        "6.1.1",
        "UAV",
        body["revision"],
        condition_values=conditions,
        scenarios=[decision_scenario()],
    )
    assert with_scenarios.status_code == 200, with_scenarios.text
    assert with_scenarios.json()["working_result"] == "pass"

    checked = save_work(
        client,
        target,
        "6.1.1",
        "UAV",
        with_scenarios.json()["revision"],
        condition_values=conditions,
        not_applicable=True,
        scenarios=[decision_scenario()],
    )
    assert checked.status_code == 200, checked.text
    assert checked.json()["not_applicable"] is True
    assert checked.json()["working_result"] == "not_applicable"

    stored = stored_work(target, "6.1.1", "UAV")
    # 勾選不適用不得清除條件、不得改變決策樹答案或刪除資料。
    assert stored["condition_values"] == conditions
    assert stored["not_applicable"] is True
    assert stored["scenarios"][0]["answers"] == {"n2": "o1"}
    assert len(stored["scenarios"][0]["nodes"]) == 3

    # 取消勾選後條件值原樣恢復可用。
    cancelled = save_work(
        client,
        target,
        "6.1.1",
        "UAV",
        checked.json()["revision"],
        condition_values=conditions,
        not_applicable=False,
        scenarios=[decision_scenario()],
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["not_applicable"] is False
    assert cancelled.json()["condition_values"] == conditions
    assert cancelled.json()["working_result"] == "pass"


def bound_item(logic: str = "AND", criteria: list[str] | None = None) -> Any:
    from uavshield.standards.models import CriterionLogic, TestItem

    return TestItem(
        test_item_id="6.1.1",
        name="測項",
        targets=["UAV"],
        purpose="目的",
        method="方法",
        criteria=criteria if criteria is not None else ["條件一", "條件二"],
        criteria_logic=cast(CriterionLogic, logic),
    )


def work_with(
    scenarios: list[Any],
    condition_values: dict[str, bool] | None = None,
    not_applicable: bool = False,
) -> Any:
    from uavshield.inspection_work.models import InspectionWorkData

    return InspectionWorkData(
        work_id="w-1",
        target="UAV",
        scenarios=scenarios,
        condition_values=condition_values or {},
        not_applicable=not_applicable,
    )


def node(node_id: str, kind: str, **fields: Any) -> Any:
    from uavshield.inspection_work.models import InspectionCanvasNode, NodeKind

    return InspectionCanvasNode(node_id=node_id, kind=cast(NodeKind, kind), **fields)


def link(source: str, target: str, option_id: str | None = None) -> Any:
    from uavshield.inspection_work.models import InspectionConnection

    return InspectionConnection(
        connection_id=f"{source}->{target}",
        source_node_id=source,
        target_node_id=target,
        source_option_id=option_id,
    )


def path_scenario(
    *,
    reached: str | None,
    excluded: bool = False,
    result_text: str = "結果敘述",
) -> Any:
    """Scenario whose active path ends at `reached` (None leaves it open)."""
    from uavshield.inspection_work.models import InspectionScenario

    nodes = [
        node("n1", "operation", text="步驟"),
        node(
            "n2",
            "decision",
            question="判斷",
            options=[
                {"option_id": "o1", "text": "甲"},
                {"option_id": "o2", "text": "乙"},
            ],
        ),
    ]
    connections = [link("n1", "n2")]
    answers: dict[str, str] = {}
    if reached is not None:
        nodes.append(node("n3", "result", result_type=reached, text=result_text))
        connections.append(link("n2", "n3", option_id="o1"))
        answers["n2"] = "o1"
    return InspectionScenario(
        scenario_id="sc-1",
        name="情境一",
        excluded=excluded,
        nodes=nodes,
        connections=connections,
        answers=answers,
    )


def test_compute_working_result_uses_and_or_and_na_override() -> None:
    from uavshield.inspection_work.judgment import compute_working_result

    assert compute_working_result(["a", "b"], "AND", {}, False) == "fail"
    assert compute_working_result(["a", "b"], "AND", {"0": True}, False) == "fail"
    assert compute_working_result(["a", "b"], "AND", {"0": True, "1": True}, False) == "pass"
    assert compute_working_result(["a", "b"], "OR", {}, False) == "fail"
    assert compute_working_result(["a", "b"], "OR", {"1": True}, False) == "pass"
    assert compute_working_result(["a", "b"], "OR", {"0": False, "1": False}, False) == "fail"
    # 獨立的不適用選擇優先, AND/OR 無法推導出它。
    assert compute_working_result(["a", "b"], "AND", {"0": True, "1": True}, True) == (
        "not_applicable"
    )
    assert compute_working_result(["a", "b"], "OR", {}, True) == "not_applicable"


def test_scenario_path_outcome_walks_answers_or_stays_open() -> None:
    from uavshield.inspection_work.judgment import scenario_path_outcome

    reached = scenario_path_outcome(path_scenario(reached="pass"))
    assert reached is not None
    assert reached.node_id == "n3"

    # 未回答的判斷讓路徑保持未完成。
    open_scenario = path_scenario(reached=None)
    assert scenario_path_outcome(open_scenario) is None
    # 已回答但缺少分支連線時同樣沒有結果。
    broken = path_scenario(reached=None)
    broken = broken.model_copy(update={"answers": {"n2": "o1"}})
    assert scenario_path_outcome(broken) is None


def test_na_completion_requires_every_participating_scenario(tmp_path: Path) -> None:
    from uavshield.inspection_work.judgment import validate_judgment_completion

    issues = validate_judgment_completion(bound_item(), work_with([], not_applicable=True))
    assert [issue.message_key for issue in issues] == ["errors.inspectionWork.naScenarioRequired"]

    # 唯一情境已移出本次檢測時不算參與。
    moved_out = work_with(
        [path_scenario(reached="not_applicable", excluded=True)], not_applicable=True
    )
    issues = validate_judgment_completion(bound_item(), moved_out)
    assert [issue.message_key for issue in issues] == ["errors.inspectionWork.naScenarioRequired"]

    pending = work_with([path_scenario(reached=None)], not_applicable=True)
    issues = validate_judgment_completion(bound_item(), pending)
    assert [issue.message_key for issue in issues] == [
        "errors.inspectionWork.naScenarioPathIncomplete"
    ]

    other_pass = work_with([path_scenario(reached="pass")], not_applicable=True)
    issues = validate_judgment_completion(bound_item(), other_pass)
    assert [issue.message_key for issue in issues] == ["errors.inspectionWork.naScenarioResultPass"]

    other_fail = work_with([path_scenario(reached="fail")], not_applicable=True)
    issues = validate_judgment_completion(bound_item(), other_fail)
    assert [issue.message_key for issue in issues] == ["errors.inspectionWork.naScenarioResultFail"]

    blank = work_with(
        [path_scenario(reached="not_applicable", result_text="  ")],
        not_applicable=True,
    )
    issues = validate_judgment_completion(bound_item(), blank)
    assert [issue.message_key for issue in issues] == [
        "errors.inspectionWork.naScenarioResultBlank"
    ]

    complete = work_with([path_scenario(reached="not_applicable")], not_applicable=True)
    assert validate_judgment_completion(bound_item(), complete) == []


def test_single_scenario_must_match_working_result() -> None:
    from uavshield.inspection_work.judgment import validate_judgment_completion

    matched = work_with([path_scenario(reached="pass")], condition_values={"0": True, "1": True})
    assert validate_judgment_completion(bound_item("AND"), matched) == []

    mismatch = work_with([path_scenario(reached="pass")], condition_values={"0": True})
    issues = validate_judgment_completion(bound_item("AND"), mismatch)
    assert [issue.message_key for issue in issues] == [
        "errors.inspectionWork.singleScenarioMismatch"
    ]
    assert issues[0].field_path == "scenarios.0"

    failed_match = work_with([path_scenario(reached="fail")], condition_values={"0": True})
    assert validate_judgment_completion(bound_item("AND"), failed_match) == []

    # 路徑尚未到達結果屬於流程問題, 不構成判定不一致。
    open_path = work_with([path_scenario(reached=None)], condition_values={"0": True})
    assert validate_judgment_completion(bound_item("AND"), open_path) == []


def test_multi_scenario_works_do_not_require_equal_results() -> None:
    from uavshield.inspection_work.judgment import validate_judgment_completion

    first = path_scenario(reached="pass")
    first = first.model_copy(update={"scenario_id": "sc-1"})
    second = path_scenario(reached="fail")
    second = second.model_copy(update={"scenario_id": "sc-2"})
    mixed = work_with([first, second], condition_values={"0": True, "1": True})
    assert validate_judgment_completion(bound_item("AND"), mixed) == []

    na_first = path_scenario(reached="not_applicable")
    na_first = na_first.model_copy(update={"scenario_id": "sc-1"})
    na_second = path_scenario(reached=None)
    na_second = na_second.model_copy(update={"scenario_id": "sc-2"})
    na_mixed = work_with([na_first, na_second], not_applicable=True)
    issues = validate_judgment_completion(bound_item(), na_mixed)
    assert [issue.message_key for issue in issues] == [
        "errors.inspectionWork.naScenarioPathIncomplete"
    ]
    assert issues[0].field_path == "scenarios.1"


def test_judgment_fields_are_in_openapi_schema() -> None:
    schema = create_app().openapi()
    components = schema["components"]["schemas"]

    response_properties = components["InspectionWorkResponse"]["properties"]
    assert "criteria" in response_properties
    assert "criteria_logic" in response_properties
    assert "condition_values" in response_properties
    assert "not_applicable" in response_properties
    assert "working_result" in response_properties

    save_properties = components["InspectionWorkSaveRequest"]["properties"]
    assert "condition_values" in save_properties
    assert "not_applicable" in save_properties
