"""Completion validation, locking and reopening (ticket 22)."""

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from test_inspection_work_canvas import prepare
from test_inspection_work_materials import PNG_BYTES, upload
from uavshield.inspection_work.field_tokens import serialize_field_token, serialize_figure_token
from uavshield.main import create_app

PERIOD = {"start": "2026-03-05T14:00:00+08:00", "end": "2026-03-05T16:00:00+08:00"}


def put_work(
    client: TestClient,
    target: Path,
    expected_revision: int,
    *,
    test_item_id: str = "6.1.1",
    work_target: str = "UAV",
    **fields: Any,
) -> Any:
    payload: dict[str, Any] = {
        "path": str(target),
        "test_item_id": test_item_id,
        "target": work_target,
        "expected_revision": expected_revision,
        "note": "",
    }
    payload.update(fields)
    return client.put("/api/inspection-work/work", json=payload)


def get_work(
    client: TestClient,
    target: Path,
    *,
    test_item_id: str = "6.1.1",
    work_target: str = "UAV",
) -> dict[str, Any]:
    response = client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": test_item_id, "target": work_target},
    )
    assert response.status_code == 200, response.text
    return response.json()


def complete(
    client: TestClient,
    target: Path,
    expected_revision: int,
    *,
    test_item_id: str = "6.1.1",
    work_target: str = "UAV",
) -> Any:
    return client.post(
        "/api/inspection-work/complete",
        json={
            "path": str(target),
            "test_item_id": test_item_id,
            "target": work_target,
            "expected_revision": expected_revision,
        },
    )


def reopen(
    client: TestClient,
    target: Path,
    expected_revision: int,
    *,
    test_item_id: str = "6.1.1",
    work_target: str = "UAV",
) -> Any:
    return client.post(
        "/api/inspection-work/reopen",
        json={
            "path": str(target),
            "test_item_id": test_item_id,
            "target": work_target,
            "expected_revision": expected_revision,
        },
    )


def stored_work(
    target: Path, test_item_id: str = "6.1.1", work_target: str = "UAV"
) -> dict[str, Any]:
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    return document["inspection_work"]["test_items"][test_item_id]["works"][work_target]


def rewrite_work(
    target: Path,
    mutate: Callable[[dict[str, Any]], None],
    *,
    test_item_id: str = "6.1.1",
    work_target: str = "UAV",
) -> None:
    """Apply one raw change that the API itself refuses to save."""
    path = target / "project.json"
    document = json.loads(path.read_text(encoding="utf-8"))
    mutate(document["inspection_work"]["test_items"][test_item_id]["works"][work_target])
    path.write_text(json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8")


def operation(node_id: str, text: str) -> dict[str, Any]:
    return {"node_id": node_id, "kind": "operation", "text": text}


def result(node_id: str, result_type: str, text: str) -> dict[str, Any]:
    return {"node_id": node_id, "kind": "result", "text": text, "result_type": result_type}


def link(connection_id: str, source: str, target: str, option_id: str | None = None) -> Any:
    payload: dict[str, Any] = {
        "connection_id": connection_id,
        "source_node_id": source,
        "target_node_id": target,
    }
    if option_id is not None:
        payload["source_option_id"] = option_id
    return payload


def decision(node_id: str, question: str = "是否通過") -> dict[str, Any]:
    return {
        "node_id": node_id,
        "kind": "decision",
        "question": question,
        "options": [
            {"option_id": f"{node_id}-opt-1", "text": "甲"},
            {"option_id": f"{node_id}-opt-2", "text": "乙"},
        ],
    }


def pass_scenario(
    scenario_id: str = "scenario-1",
    name: str = "情境一",
    entry_text: str = "執行檢查",
    result_text: str = "檢查通過",
) -> dict[str, Any]:
    """One linear scenario whose active path reaches a filled pass result."""
    return {
        "scenario_id": scenario_id,
        "name": name,
        "nodes": [
            operation(f"{scenario_id}-entry", entry_text),
            result(f"{scenario_id}-result", "pass", result_text),
        ],
        "connections": [
            link(f"{scenario_id}-link", f"{scenario_id}-entry", f"{scenario_id}-result")
        ],
        "answers": {},
    }


def unanswered_scenario() -> dict[str, Any]:
    """Entry, an unanswered decision and a result the path cannot reach yet."""
    return {
        "scenario_id": "scenario-1",
        "name": "情境一",
        "nodes": [
            operation("entry-1", "執行檢查"),
            decision("decision-1"),
            result("result-1", "pass", "檢查通過"),
        ],
        "connections": [
            link("link-1", "entry-1", "decision-1"),
            link("link-2", "decision-1", "result-1", option_id="decision-1-opt-1"),
        ],
        "answers": {},
    }


def save_valid(client: TestClient, target: Path, revision: int = 0, **overrides: Any) -> Any:
    """Save a work that passes every completion rule unless overridden."""
    payload: dict[str, Any] = {
        "common_steps": [operation("step-1", "查驗文件")],
        "scenarios": [pass_scenario()],
        "tools_state": "na",
        "condition_values": {"0": True},
        "period": PERIOD,
    }
    payload.update(overrides)
    return put_work(client, target, revision, **payload)


def create_common_field(client: TestClient, target: Path, name: str = "測試欄位") -> str:
    response = client.post(
        "/api/inspection-work/field",
        json={"path": str(target), "test_item_id": "6.1.1", "target": "UAV", "name": name},
    )
    assert response.status_code == 200, response.text
    fields = response.json()["common_fields"]
    return fields[-1]["field_id"]


def blocked_problem_types(response: Any) -> list[str]:
    """Assert one structured completion failure and return its sorted types."""
    assert response.status_code == 422, response.text
    payload = response.json()
    assert payload["code"] == "inspection_work_incomplete"
    assert payload["message_key"] == "errors.inspectionWork.incomplete"
    problems = payload["problems"]
    assert problems, "a blocked completion must report at least one problem"
    for problem in problems:
        assert problem["problem_type"]
        assert problem["message_key"]
        assert problem["element_kind"] in {
            "scenario",
            "node",
            "connection",
            "figure_group",
            "field",
            "work",
        }
        assert isinstance(problem["element_ids"], list)
        assert "scenario_id" in problem
    return sorted(problem["problem_type"] for problem in problems)


# --- data-driven gap cases -------------------------------------------------


def case_empty_work(client: TestClient, target: Path) -> list[str]:
    """A fresh work has no scenario, no confirmed tools and no period."""
    return ["scenario_missing", "period_missing", "tools_unconfirmed"]


def case_no_scenario(client: TestClient, target: Path) -> list[str]:
    assert save_valid(client, target, scenarios=[]).status_code == 200
    return ["scenario_missing"]


def case_blank_scenario_name(client: TestClient, target: Path) -> list[str]:
    scenario = pass_scenario(name="   ")
    assert save_valid(client, target, scenarios=[scenario]).status_code == 200
    return ["scenario_name_blank"]


def case_duplicate_scenario_names(client: TestClient, target: Path) -> list[str]:
    scenarios = [pass_scenario(), pass_scenario("scenario-2", name="情境二")]
    assert save_valid(client, target, scenarios=scenarios).status_code == 200
    rewrite_work(target, lambda work: work["scenarios"][1].__setitem__("name", "情境一"))
    return ["scenario_name_duplicate"]


def case_empty_scenario(client: TestClient, target: Path) -> list[str]:
    scenario: dict[str, Any] = {"scenario_id": "scenario-1", "name": "情境一", "nodes": []}
    assert save_valid(client, target, scenarios=[scenario]).status_code == 200
    return ["scenario_entry_missing"]


def case_no_result(client: TestClient, target: Path) -> list[str]:
    scenario: dict[str, Any] = {
        "scenario_id": "scenario-1",
        "name": "情境一",
        "nodes": [operation("entry-1", "執行檢查")],
        "connections": [],
        "answers": {},
    }
    assert save_valid(client, target, scenarios=[scenario]).status_code == 200
    return ["result_missing"]


def case_unanswered_decision(client: TestClient, target: Path) -> list[str]:
    assert save_valid(client, target, scenarios=[unanswered_scenario()]).status_code == 200
    return ["active_path_incomplete"]


def case_dead_end_branch(client: TestClient, target: Path) -> list[str]:
    """The answered branch ends without a result while another one has one."""
    scenario = unanswered_scenario()
    scenario["answers"] = {"decision-1": "decision-1-opt-2"}
    scenario["nodes"].append(operation("dead-1", "檢查乙"))
    scenario["connections"].append(link("link-3", "decision-1", "dead-1", "decision-1-opt-2"))
    assert save_valid(client, target, scenarios=[scenario]).status_code == 200
    return ["active_path_incomplete"]


def case_blank_result_description(client: TestClient, target: Path) -> list[str]:
    scenario = pass_scenario(result_text="   ")
    assert save_valid(client, target, scenarios=[scenario]).status_code == 200
    return ["result_description_blank"]


def case_blank_common_step(client: TestClient, target: Path) -> list[str]:
    assert save_valid(client, target, common_steps=[operation("step-1", "  ")]).status_code == 200
    return ["operation_blank"]


def case_missing_common_field_value(client: TestClient, target: Path) -> list[str]:
    field_id = create_common_field(client, target)
    scenario = pass_scenario(entry_text="查驗" + serialize_field_token(field_id))
    assert save_valid(client, target, scenarios=[scenario]).status_code == 200
    return ["field_value_missing"]


def case_missing_scenario_field_value(client: TestClient, target: Path) -> list[str]:
    scenario = pass_scenario(entry_text="查驗" + serialize_field_token("field-s"))
    scenario["fields"] = {"field-s": {"field_id": "field-s", "name": "情境欄位"}}
    assert save_valid(client, target, scenarios=[scenario]).status_code == 200
    return ["field_value_missing"]


def case_unconfirmed_tools(client: TestClient, target: Path) -> list[str]:
    assert save_valid(client, target, tools_state="unconfirmed").status_code == 200
    return ["tools_unconfirmed"]


def case_missing_period(client: TestClient, target: Path) -> list[str]:
    assert save_valid(client, target, period=None).status_code == 200
    return ["period_missing"]


def case_invalid_period(client: TestClient, target: Path) -> list[str]:
    assert save_valid(client, target).status_code == 200
    rewrite_work(
        target,
        lambda work: work["period"].__setitem__("end", "2026-03-05T12:00:00+08:00"),
    )
    return ["period_invalid"]


def case_missing_caption(client: TestClient, target: Path) -> list[str]:
    photo = upload(client, target, "證據.png", PNG_BYTES, "image/png").json()
    steps: list[dict[str, Any]] = [
        {
            **operation("step-1", "查驗文件"),
            "figure_groups": [
                {
                    "group_id": "group-1",
                    "caption": "",
                    "usages": [{"usage_id": "usage-1", "material_id": photo["material_id"]}],
                }
            ],
        }
    ]
    assert save_valid(client, target, common_steps=steps).status_code == 200
    return ["figure_caption_required"]


def case_unresolved_figure_reference(client: TestClient, target: Path) -> list[str]:
    steps: list[dict[str, Any]] = [
        {
            **operation("step-1", "見 " + serialize_figure_token("group-empty")),
            "figure_groups": [{"group_id": "group-empty", "caption": "", "usages": []}],
        }
    ]
    assert save_valid(client, target, common_steps=steps).status_code == 200
    return ["figure_reference_unresolved"]


def case_single_scenario_mismatch(client: TestClient, target: Path) -> list[str]:
    assert save_valid(client, target, condition_values={"0": False}).status_code == 200
    return ["judgment_single_mismatch"]


def case_na_open_path(client: TestClient, target: Path) -> list[str]:
    saved = save_valid(client, target, not_applicable=True, scenarios=[unanswered_scenario()])
    assert saved.status_code == 200, saved.text
    return ["judgment_na_path_incomplete"]


def case_na_without_scenario(client: TestClient, target: Path) -> list[str]:
    """The scenario rule is reported once, not twice by the NA rules."""
    saved = save_valid(client, target, not_applicable=True, scenarios=[])
    assert saved.status_code == 200, saved.text
    return ["scenario_missing"]


def case_na_wrong_result(client: TestClient, target: Path) -> list[str]:
    saved = save_valid(client, target, not_applicable=True)
    assert saved.status_code == 200, saved.text
    return ["judgment_na_result_pass"]


def case_na_blank_description(client: TestClient, target: Path) -> list[str]:
    scenario = pass_scenario()
    scenario["nodes"][1] = result("scenario-1-result", "not_applicable", "   ")
    saved = save_valid(client, target, not_applicable=True, scenarios=[scenario])
    assert saved.status_code == 200, saved.text
    return ["judgment_na_result_blank"]


GAP_CASES = [
    case_empty_work,
    case_no_scenario,
    case_blank_scenario_name,
    case_duplicate_scenario_names,
    case_empty_scenario,
    case_no_result,
    case_unanswered_decision,
    case_dead_end_branch,
    case_blank_result_description,
    case_blank_common_step,
    case_missing_common_field_value,
    case_missing_scenario_field_value,
    case_unconfirmed_tools,
    case_missing_period,
    case_invalid_period,
    case_missing_caption,
    case_unresolved_figure_reference,
    case_single_scenario_mismatch,
    case_na_open_path,
    case_na_without_scenario,
    case_na_wrong_result,
    case_na_blank_description,
]


@pytest.mark.parametrize("build", GAP_CASES, ids=[case.__name__ for case in GAP_CASES])
def test_completion_reports_exactly_the_expected_gap_set(
    tmp_path: Path, build: Callable[[TestClient, Path], list[str]]
) -> None:
    client, target = prepare(tmp_path)
    expected = build(client, target)
    response = complete(client, target, get_work(client, target)["revision"])
    assert blocked_problem_types(response) == sorted(expected)
    assert stored_work(target)["status"] != "completed"


def test_completion_returns_every_gap_at_once(tmp_path: Path) -> None:
    """One failure carries the whole set so the inspector fixes it in one pass."""
    client, target = prepare(tmp_path)
    scenario = unanswered_scenario()
    scenario["name"] = "   "
    scenario["nodes"][0] = operation("entry-1", "   ")
    scenario["nodes"][1]["question"] = ""
    saved = save_valid(
        client,
        target,
        common_steps=[operation("step-1", "   ")],
        scenarios=[scenario],
        tools_state="unconfirmed",
        period=None,
    )
    assert saved.status_code == 200, saved.text

    response = complete(client, target, saved.json()["revision"])
    problems = response.json()["problems"]
    assert len(problems) == 7
    assert sorted(problem["problem_type"] for problem in problems) == sorted(
        [
            "operation_blank",
            "operation_blank",
            "decision_question_blank",
            "scenario_name_blank",
            "active_path_incomplete",
            "tools_unconfirmed",
            "period_missing",
        ]
    )

    by_type = {problem["problem_type"]: problem for problem in problems}
    assert by_type["active_path_incomplete"]["element_ids"] == ["decision-1"]
    assert by_type["active_path_incomplete"]["scenario_id"] == "scenario-1"
    assert by_type["scenario_name_blank"]["element_kind"] == "scenario"
    assert by_type["scenario_name_blank"]["element_ids"] == ["scenario-1"]
    assert by_type["tools_unconfirmed"]["element_kind"] == "work"
    assert by_type["period_missing"]["message_key"] == (
        "errors.inspectionWork.completionPeriodMissing"
    )


def test_valid_work_completes_saves_judgment_and_locks(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_valid(client, target)
    assert saved.status_code == 200, saved.text

    response = complete(client, target, saved.json()["revision"])
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "completed"
    assert body["formal_result"] == "pass"
    assert body["completed_at"]

    stored = stored_work(target)
    assert stored["status"] == "completed"
    assert stored["formal_result"] == "pass"
    assert stored["completed_at"] == body["completed_at"]

    # The lock covers structure, answers, tools, judgment and field values.
    revision = body["revision"]
    for blocked in (
        client.post(
            "/api/inspection-work/scenario",
            json={
                "path": str(target),
                "test_item_id": "6.1.1",
                "target": "UAV",
                "expected_revision": revision,
            },
        ),
        client.post(
            "/api/inspection-work/answer",
            json={
                "path": str(target),
                "test_item_id": "6.1.1",
                "target": "UAV",
                "expected_revision": revision,
                "scenario_id": "scenario-1",
                "node_id": "nope",
                "option_id": "nope",
            },
        ),
        put_work(
            client,
            target,
            revision,
            tools_state="na",
            condition_values={"0": False},
            common_steps=[operation("step-1", "改動後的文字")],
        ),
    ):
        assert blocked.status_code == 409, blocked.text
        assert blocked.json()["code"] == "inspection_work_completed"

    # The note itself stays editable on a completed work.
    noted = put_work(
        client,
        target,
        revision,
        note="完成後補寫的備註",
        tools_state="na",
        condition_values={"0": True},
    )
    assert noted.status_code == 200, noted.text
    assert noted.json()["status"] == "completed"
    assert stored_work(target)["note"] == "完成後補寫的備註"

    workspace = client.get("/api/inspection-work/workspace", params={"path": str(target)}).json()
    item = next(
        entry
        for chapter in workspace["chapters"]
        for entry in chapter["test_items"]
        if entry["test_item_id"] == "6.1.1"
    )
    assert [work["status"] for work in item["works"]] == ["completed"]


def test_completed_work_survives_reload_with_the_same_lock(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_valid(client, target)
    assert complete(client, target, saved.json()["revision"]).status_code == 200

    reopened_client = TestClient(create_app(data_dir=tmp_path / "shared-data"))
    body = get_work(reopened_client, target)
    assert body["status"] == "completed"
    assert body["formal_result"] == "pass"
    assert body["completed_at"]

    blocked = reopened_client.post(
        "/api/inspection-work/scenario",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": body["revision"],
        },
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["code"] == "inspection_work_completed"


def test_reopen_keeps_data_clears_lock_and_allows_a_new_completion(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    saved = save_valid(client, target)
    completed = complete(client, target, saved.json()["revision"])
    assert completed.status_code == 200, completed.text
    locked = stored_work(target)

    reopened = reopen(client, target, completed.json()["revision"])
    assert reopened.status_code == 200, reopened.text
    body = reopened.json()
    assert body["status"] == "in_progress"
    assert body["formal_result"] is None
    assert body["completed_at"] is None

    after = stored_work(target)
    for key in (
        "common_steps",
        "scenarios",
        "tools_state",
        "tool_ids",
        "condition_values",
        "not_applicable",
        "period",
        "note",
        "common_field_values",
    ):
        assert after[key] == locked[key], key
    assert after["status"] == "in_progress"

    # Reopening is an explicit transition: only a completed work may reopen.
    again = reopen(client, target, body["revision"])
    assert again.status_code == 409, again.text
    assert again.json()["code"] == "inspection_work_not_completed"

    # The work is editable again and can pass validation a second time.
    added = client.post(
        "/api/inspection-work/scenario",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": body["revision"],
        },
    )
    assert added.status_code == 200, added.text
    editable = added.json()
    created_id = editable["scenarios"][-1]["scenario_id"]
    removed = client.post(
        "/api/inspection-work/scenario-delete",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": editable["revision"],
            "scenario_id": created_id,
            "confirm": False,
        },
    )
    assert removed.status_code == 200, removed.text
    second = complete(client, target, removed.json()["revision"])
    assert second.status_code == 200, second.text
    assert second.json()["status"] == "completed"
    assert second.json()["formal_result"] == "pass"


def test_not_applicable_work_completes_with_a_formal_na_judgment(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    scenario = pass_scenario()
    scenario["nodes"][1] = result("scenario-1-result", "not_applicable", "本案不測試此項目")
    saved = save_valid(client, target, not_applicable=True, scenarios=[scenario])
    assert saved.status_code == 200, saved.text

    response = complete(client, target, saved.json()["revision"])
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "completed"
    assert body["formal_result"] == "not_applicable"
    stored = stored_work(target)
    assert stored["formal_result"] == "not_applicable"
    assert stored["completed_at"] == body["completed_at"]


def test_reopened_work_reloads_as_in_progress_and_editable(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_valid(client, target)
    completed = complete(client, target, saved.json()["revision"])
    assert completed.status_code == 200, completed.text
    reopened = reopen(client, target, completed.json()["revision"])
    assert reopened.status_code == 200, reopened.text

    fresh = TestClient(create_app(data_dir=tmp_path / "shared-data"))
    body = get_work(fresh, target)
    assert body["status"] == "in_progress"
    assert body["formal_result"] is None
    assert body["completed_at"] is None
    # The inspection data and the judgment inputs survive the reopen.
    assert body["condition_values"] == {"0": True}
    assert body["tools_state"] == "na"
    assert [scenario["scenario_id"] for scenario in body["scenarios"]] == ["scenario-1"]

    added = fresh.post(
        "/api/inspection-work/scenario",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": body["revision"],
        },
    )
    assert added.status_code == 200, added.text

    workspace = fresh.get("/api/inspection-work/workspace", params={"path": str(target)}).json()
    item = next(
        entry
        for chapter in workspace["chapters"]
        for entry in chapter["test_items"]
        if entry["test_item_id"] == "6.1.1"
    )
    assert [work["status"] for work in item["works"]] == ["in_progress"]


def test_completion_requires_a_fresh_revision(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_valid(client, target)
    response = complete(client, target, saved.json()["revision"] - 1)
    assert response.status_code == 409, response.text
    assert response.json()["code"] == "inspection_work_revision_conflict"
    assert stored_work(target)["status"] != "completed"


def test_completing_twice_is_refused_until_reopened(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_valid(client, target)
    first = complete(client, target, saved.json()["revision"])
    assert first.status_code == 200, first.text

    second = complete(client, target, first.json()["revision"])
    assert second.status_code == 409, second.text
    assert second.json()["code"] == "inspection_work_completed"


def test_reopening_a_work_that_is_not_completed_is_refused(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_valid(client, target)
    response = reopen(client, target, saved.json()["revision"])
    assert response.status_code == 409, response.text
    assert response.json()["code"] == "inspection_work_not_completed"
    assert stored_work(target)["status"] == "in_progress"


def test_inactive_branches_and_removed_scenarios_do_not_block_completion(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    field_id = create_common_field(client, target)
    scenario = unanswered_scenario()
    scenario["answers"] = {"decision-1": "decision-1-opt-1"}
    scenario["nodes"][2] = result("result-1", "pass", "檢查通過")
    # The untouched branch keeps blank content, an empty description and an
    # unfilled field reference without blocking completion.
    scenario["nodes"].append(operation("inactive-1", "   " + serialize_field_token(field_id)))
    scenario["nodes"].append(result("inactive-2", "fail", ""))
    scenario["connections"].append(link("link-3", "decision-1", "inactive-1", "decision-1-opt-2"))
    scenario["connections"].append(link("link-4", "inactive-1", "inactive-2"))
    removed: dict[str, Any] = {
        "scenario_id": "scenario-2",
        "name": "",
        "excluded": True,
        "nodes": [],
    }
    saved = save_valid(client, target, scenarios=[scenario, removed])
    assert saved.status_code == 200, saved.text

    response = complete(client, target, saved.json()["revision"])
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "completed"


def test_shared_steps_are_optional(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_valid(client, target, common_steps=[])
    assert saved.status_code == 200, saved.text

    response = complete(client, target, saved.json()["revision"])
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "completed"


def test_a_blank_shared_step_blocks_completion(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_valid(client, target, common_steps=[operation("step-1", "")])
    assert saved.status_code == 200, saved.text

    response = complete(client, target, saved.json()["revision"])
    assert blocked_problem_types(response) == ["operation_blank"]


def test_completing_uav_leaves_the_gcs_work_untouched(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    structure: dict[str, Any] = {
        "common_steps": [operation("step-1", "查驗文件")],
        "scenarios": [pass_scenario()],
        "tools_state": "na",
        "condition_values": {"0": True},
        "period": PERIOD,
    }
    uav = put_work(client, target, 0, test_item_id="6.1.2", work_target="UAV", **structure)
    assert uav.status_code == 200, uav.text
    gcs = put_work(client, target, 0, test_item_id="6.1.2", work_target="GCS", **structure)
    assert gcs.status_code == 200, gcs.text

    done = complete(client, target, uav.json()["revision"], test_item_id="6.1.2", work_target="UAV")
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "completed"

    assert stored_work(target, "6.1.2", "UAV")["status"] == "completed"
    assert stored_work(target, "6.1.2", "GCS")["status"] == "in_progress"
    gcs_body = get_work(client, target, test_item_id="6.1.2", work_target="GCS")
    assert gcs_body["status"] == "in_progress"

    # The other work keeps its own editable state.
    added = client.post(
        "/api/inspection-work/scenario",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": "GCS",
            "expected_revision": gcs_body["revision"],
        },
    )
    assert added.status_code == 200, added.text


def test_joint_work_keeps_one_shared_status_and_judgment(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    structure: dict[str, Any] = {
        "common_steps": [operation("step-1", "查驗文件")],
        "scenarios": [pass_scenario()],
        "tools_state": "na",
        "condition_values": {"0": True},
        "period": PERIOD,
    }
    split = put_work(client, target, 0, test_item_id="6.1.2", work_target="UAV", **structure)
    assert split.status_code == 200, split.text

    switched = client.post(
        "/api/inspection-work/mode",
        json={"path": str(target), "test_item_id": "6.1.2", "mode": "joint"},
    )
    assert switched.status_code == 200, switched.text

    joint = get_work(client, target, test_item_id="6.1.2", work_target="UAV_GCS")
    saved = put_work(
        client,
        target,
        joint["revision"],
        test_item_id="6.1.2",
        work_target="UAV_GCS",
        **structure,
    )
    assert saved.status_code == 200, saved.text

    done = complete(
        client,
        target,
        saved.json()["revision"],
        test_item_id="6.1.2",
        work_target="UAV_GCS",
    )
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "completed"
    assert done.json()["formal_result"] == "pass"

    # One shared state only: the split works keep their own previous state.
    assert stored_work(target, "6.1.2", "UAV_GCS")["status"] == "completed"
    assert stored_work(target, "6.1.2", "UAV")["status"] == "in_progress"
    assert stored_work(target, "6.1.2", "GCS")["status"] == "not_started"

    workspace = client.get("/api/inspection-work/workspace", params={"path": str(target)}).json()
    item = next(
        entry
        for chapter in workspace["chapters"]
        for entry in chapter["test_items"]
        if entry["test_item_id"] == "6.1.2"
    )
    statuses = {work["target"]: work["status"] for work in item["works"]}
    assert statuses["UAV_GCS"] == "completed"
    assert statuses["UAV"] == "in_progress"


def test_completion_endpoints_and_models_are_in_openapi_schema() -> None:
    schema = create_app().openapi()

    assert "post" in schema["paths"]["/api/inspection-work/complete"]
    assert "post" in schema["paths"]["/api/inspection-work/reopen"]
    blocked_ref = schema["paths"]["/api/inspection-work/complete"]["post"]["responses"]["422"][
        "content"
    ]["application/json"]["schema"]["$ref"]
    assert blocked_ref.endswith("InspectionCompletionBlocked")

    components = schema["components"]["schemas"]
    problem_properties = components["CompletionProblem"]["properties"]
    assert {
        "problem_type",
        "message_key",
        "params",
        "scenario_id",
        "element_kind",
        "element_ids",
    } <= set(problem_properties)
    assert "problems" in components["InspectionCompletionBlocked"]["properties"]
    response_properties = components["InspectionWorkResponse"]["properties"]
    assert "formal_result" in response_properties
    assert "completed_at" in response_properties
