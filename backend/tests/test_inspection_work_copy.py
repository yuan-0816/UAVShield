"""Cross-target flow structure copy and complete overwrite (ticket 21)."""

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from test_inspection_work_canvas import prepare
from test_inspection_work_materials import PNG_BYTES, upload
from test_inspection_work_tools import add_project_tool
from uavshield.inspection_work import service as service_module
from uavshield.inspection_work.field_tokens import (
    TOKEN_END,
    TOKEN_START,
    field_ids_in,
    figure_ids_in,
    serialize_field_token,
    serialize_figure_token,
)
from uavshield.main import create_app


def switch_mode(client: TestClient, target: Path, mode: str) -> Any:
    return client.post(
        "/api/inspection-work/mode",
        json={"path": str(target), "test_item_id": "6.1.2", "mode": mode},
    )


def save_work(
    client: TestClient,
    target: Path,
    work_target: str,
    expected_revision: int,
    **overrides: Any,
) -> Any:
    payload: dict[str, Any] = {
        "path": str(target),
        "test_item_id": "6.1.2",
        "target": work_target,
        "expected_revision": expected_revision,
        "note": "",
    }
    payload.update(overrides)
    return client.put("/api/inspection-work/work", json=payload)


def read_work(client: TestClient, target: Path, work_target: str) -> Any:
    return client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "6.1.2", "target": work_target},
    )


def copy_structure(
    client: TestClient,
    target: Path,
    source: str,
    destination: str,
    overwrite: bool = False,
) -> Any:
    return client.post(
        "/api/inspection-work/structure-copy",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "source_target": source,
            "destination_target": destination,
            "overwrite": overwrite,
        },
    )


def create_common_field(
    client: TestClient, target: Path, name: str, work_target: str = "UAV_GCS"
) -> Any:
    return client.post(
        "/api/inspection-work/field",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": work_target,
            "name": name,
        },
    )


def copy_impact(
    client: TestClient,
    target: Path,
    source: str,
    destination: str,
) -> Any:
    return client.get(
        "/api/inspection-work/structure-copy-impact",
        params={
            "path": str(target),
            "test_item_id": "6.1.2",
            "source_target": source,
            "destination_target": destination,
        },
    )


def without_tokens(text: str) -> str:
    """Drop structured tokens so texts with freshly minted ids stay comparable."""
    parts = text.split(TOKEN_START)
    cleaned = [parts[0]]
    for part in parts[1:]:
        cleaned.append(part.split(TOKEN_END, 1)[-1] if TOKEN_END in part else part)
    return "".join(cleaned)


def joint_structure(field_id: str, photo_id: str, tool_id: str) -> dict[str, Any]:
    return {
        "common_steps": [
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": (
                    f"查驗{serialize_field_token(field_id)}文件{serialize_figure_token('group-a')}"
                ),
                "figure_groups": [
                    {
                        "group_id": "group-a",
                        "layout": "double",
                        "caption": "外觀照片",
                        "usages": [{"usage_id": "usage-1", "material_id": photo_id}],
                    }
                ],
            }
        ],
        "scenarios": [
            {
                "scenario_id": "scenario-1",
                "name": "USB 情境",
                "fields": {"field-a": {"field_id": "field-a", "name": "設備序號"}},
                "field_values": {"field-a": "ABC-123"},
                "nodes": [
                    {
                        "node_id": "entry-1",
                        "kind": "operation",
                        "text": f"插入測試隨身碟並輸入{serialize_field_token('field-a')}",
                    },
                    {
                        "node_id": "decision-1",
                        "kind": "decision",
                        "question": "是否阻擋資料外洩",
                        "options": [
                            {"option_id": "option-1", "text": "阻擋"},
                            {"option_id": "option-2", "text": "未阻擋"},
                        ],
                    },
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "result_type": "pass",
                        "text": "通過",
                    },
                ],
                "connections": [
                    {
                        "connection_id": "link-1",
                        "source_node_id": "entry-1",
                        "target_node_id": "decision-1",
                    },
                    {
                        "connection_id": "link-2",
                        "source_node_id": "decision-1",
                        "target_node_id": "result-1",
                        "source_option_id": "option-1",
                    },
                ],
                "answers": {"decision-1": "option-1"},
            }
        ],
        "tools_state": "using",
        "tool_ids": [tool_id],
        "condition_values": {"0": True},
        "common_field_values": {field_id: "已填值"},
        "note": "共同作業紀錄",
        "period": {"start": "2026-03-05T14:00:00+08:00", "end": "2026-03-05T15:00:00+08:00"},
    }


def prepare_joint_work(tmp_path: Path) -> tuple[TestClient, Path, dict[str, Any]]:
    """Client, project path and the stored joint source work of test item 6.1.2."""
    client, target = prepare(tmp_path)
    assert switch_mode(client, target, "joint").status_code == 200
    field_id = create_common_field(client, target, "受測設備型號").json()["common_fields"][0][
        "field_id"
    ]
    photo = upload(
        client, target, "證據.png", PNG_BYTES, "image/png", test_item_id="6.1.2", target="UAV_GCS"
    ).json()
    tool = add_project_tool(client, target, "6.1.2")
    saved = save_work(
        client,
        target,
        "UAV_GCS",
        0,
        **joint_structure(field_id, photo["material_id"], tool["tool_id"]),
    )
    assert saved.status_code == 200, saved.text
    return (
        client,
        target,
        {
            "field_id": field_id,
            "material_id": photo["material_id"],
            "tool_id": tool["tool_id"],
        },
    )


@pytest.mark.parametrize("destination", ["UAV", "GCS"])
def test_copy_joint_structure_reaches_empty_destination_with_fresh_ids(
    tmp_path: Path,
    destination: str,
) -> None:
    client, target, seed = prepare_joint_work(tmp_path)

    response = copy_structure(client, target, "UAV_GCS", destination)

    assert response.status_code == 200, response.text
    copied = response.json()
    assert copied["target"] == destination
    assert copied["status"] == "not_started"
    assert copied["revision"] == 1

    source = read_work(client, target, "UAV_GCS").json()
    # The source keeps its own structure, ids and execution data untouched.
    assert source["revision"] == 1
    assert source["status"] == "in_progress"
    assert source["scenarios"][0]["scenario_id"] == "scenario-1"

    # Structure mirrors the source while every instance id is re-minted.
    assert [without_tokens(step["text"]) for step in copied["common_steps"]] == [
        without_tokens(step["text"]) for step in source["common_steps"]
    ]
    assert copied["common_steps"][0]["node_id"] != "step-1"
    group = copied["common_steps"][0]["figure_groups"][0]
    assert group["group_id"] != "group-a"
    assert group["layout"] == "double"
    assert group["caption"] == "外觀照片"
    assert group["usages"] == []

    copied_scenario = copied["scenarios"][0]
    source_scenario = source["scenarios"][0]
    assert copied_scenario["scenario_id"] != "scenario-1"
    assert copied_scenario["name"] == "USB 情境"
    assert [node["kind"] for node in copied_scenario["nodes"]] == [
        node["kind"] for node in source_scenario["nodes"]
    ]
    assert copied_scenario["nodes"][1]["question"] == "是否阻擋資料外洩"
    assert [option["text"] for option in copied_scenario["nodes"][1]["options"]] == [
        "阻擋",
        "未阻擋",
    ]
    assert copied_scenario["nodes"][2]["text"] == "通過"
    assert copied_scenario["answers"] == {}
    assert copied_scenario["field_values"] == {}

    # The source material keeps its usage link; the destination never gains one.
    materials = json.loads((target / "project.json").read_text(encoding="utf-8"))[
        "inspection_work"
    ]["materials"]["6.1.2"]
    assert materials["UAV_GCS"]["photos"][seed["material_id"]]["usage_ids"] == ["usage-1"]
    assert materials.get(destination, {}).get("photos", {}) == {}


def test_copy_split_structure_into_the_blank_joint_work(tmp_path: Path) -> None:
    """The other direction: one split work becomes the joint work's source."""
    client, target = prepare(tmp_path)
    field_id = create_common_field(client, target, "受測設備型號", work_target="UAV").json()[
        "common_fields"
    ][0]["field_id"]
    photo = upload(
        client, target, "UAV證據.png", PNG_BYTES, "image/png", test_item_id="6.1.2", target="UAV"
    ).json()
    tool = add_project_tool(client, target, "6.1.2")
    saved = save_work(
        client, target, "UAV", 0, **split_structure(field_id, photo["material_id"], tool["tool_id"])
    )
    assert saved.status_code == 200, saved.text
    # Switching creates the blank joint work, then split mode is enabled again.
    assert switch_mode(client, target, "joint").status_code == 200
    assert switch_mode(client, target, "separate").status_code == 200

    response = copy_structure(client, target, "UAV", "UAV_GCS")

    assert response.status_code == 200, response.text
    copied = response.json()
    assert copied["target"] == "UAV_GCS"
    assert copied["status"] == "not_started"
    assert [scenario["name"] for scenario in copied["scenarios"]] == ["UAV 情境"]
    assert copied["scenarios"][0]["scenario_id"] != "uav-scenario"
    assert copied["scenarios"][0]["answers"] == {}
    assert copied["common_steps"][0]["figure_groups"][0]["usages"] == []

    works = stored_inspection(target)["test_items"]["6.1.2"]["works"]
    assert works["UAV"]["status"] == "in_progress"
    assert works["UAV"]["scenarios"][0]["scenario_id"] == "uav-scenario"
    assert works["UAV_GCS"]["common_field_values"] == {}
    assert works["UAV_GCS"]["tools_state"] == "unconfirmed"


def test_copy_rebuilds_field_definitions_and_drops_execution_data(tmp_path: Path) -> None:
    client, target, seed = prepare_joint_work(tmp_path)

    copied = copy_structure(client, target, "UAV_GCS", "UAV").json()

    # Test-item common fields stay shared: same id, blank value in the copy.
    assert copied["common_field_values"] == {}
    common_step_text = copied["common_steps"][0]["text"]
    assert field_ids_in(common_step_text) == [seed["field_id"]]

    # Scenario fields are rebuilt as independent definitions with blank values.
    copied_scenario = copied["scenarios"][0]
    [definition] = copied_scenario["fields"].values()
    assert definition["name"] == "設備序號"
    assert definition["field_id"] != "field-a"
    assert copied_scenario["field_values"] == {}
    assert field_ids_in(copied_scenario["nodes"][0]["text"]) == [definition["field_id"]]

    # Figure group references follow the freshly minted group id.
    [group] = copied["common_steps"][0]["figure_groups"]
    assert group["group_id"] != "group-a"
    assert figure_ids_in(common_step_text) == [group["group_id"]]

    # Nothing executable crosses over: tools, judgment, note and period.
    assert copied["tools_state"] == "unconfirmed"
    assert copied["tool_ids"] == []
    assert copied["condition_values"] == {}
    assert copied["not_applicable"] is False
    assert copied["note"] == ""
    assert copied["period"] is None


def split_structure(field_id: str, photo_id: str, tool_id: str) -> dict[str, Any]:
    """A filled split-mode UAV work: structure, values, tools and a usage."""
    return {
        "common_steps": [
            {
                "node_id": "uav-step",
                "kind": "operation",
                "text": "查驗安規文件",
                "figure_groups": [
                    {
                        "group_id": "uav-group",
                        "caption": "外觀照片",
                        "usages": [{"usage_id": "uav-usage", "material_id": photo_id}],
                    }
                ],
            }
        ],
        "scenarios": [
            {
                "scenario_id": "uav-scenario",
                "name": "UAV 情境",
                "fields": {"uav-field": {"field_id": "uav-field", "name": "機身序號"}},
                "field_values": {"uav-field": "UAV-001"},
                "nodes": [
                    {"node_id": "uav-entry", "kind": "operation", "text": "確認機身標示"},
                    {
                        "node_id": "uav-decision",
                        "kind": "decision",
                        "question": "是否符合規範",
                        "options": [
                            {"option_id": "uav-option-1", "text": "符合"},
                            {"option_id": "uav-option-2", "text": "不符合"},
                        ],
                    },
                    {
                        "node_id": "uav-result",
                        "kind": "result",
                        "result_type": "fail",
                        "text": "未通過",
                    },
                ],
                "connections": [
                    {
                        "connection_id": "uav-link-1",
                        "source_node_id": "uav-entry",
                        "target_node_id": "uav-decision",
                    },
                    {
                        "connection_id": "uav-link-2",
                        "source_node_id": "uav-decision",
                        "target_node_id": "uav-result",
                        "source_option_id": "uav-option-1",
                    },
                ],
                "answers": {"uav-decision": "uav-option-1"},
            }
        ],
        "tools_state": "using",
        "tool_ids": [tool_id],
        "condition_values": {"0": True},
        "common_field_values": {field_id: "UAV 型號"},
        "note": "UAV 作業備註",
        "period": {"start": "2026-03-05T14:00:00+08:00", "end": "2026-03-05T15:00:00+08:00"},
    }


def prepare_split_and_joint(tmp_path: Path) -> tuple[TestClient, Path, dict[str, Any]]:
    """Both works exist: a filled UAV work, then a joint work, back to split."""
    client, target = prepare(tmp_path)
    field_id = create_common_field(client, target, "受測設備型號", work_target="UAV").json()[
        "common_fields"
    ][0]["field_id"]
    photo = upload(
        client, target, "UAV證據.png", PNG_BYTES, "image/png", test_item_id="6.1.2", target="UAV"
    ).json()
    tool = add_project_tool(client, target, "6.1.2")
    saved = save_work(
        client, target, "UAV", 0, **split_structure(field_id, photo["material_id"], tool["tool_id"])
    )
    assert saved.status_code == 200, saved.text

    assert switch_mode(client, target, "joint").status_code == 200
    joint_photo = upload(
        client,
        target,
        "共同證據.png",
        PNG_BYTES,
        "image/png",
        test_item_id="6.1.2",
        target="UAV_GCS",
    ).json()
    saved_joint = save_work(
        client,
        target,
        "UAV_GCS",
        0,
        **joint_structure(field_id, joint_photo["material_id"], tool["tool_id"]),
    )
    assert saved_joint.status_code == 200, saved_joint.text

    # Back to split mode: the copy runs from the now-disabled joint work.
    assert switch_mode(client, target, "separate").status_code == 200
    return (
        client,
        target,
        {
            "field_id": field_id,
            "uav_material_id": photo["material_id"],
            "joint_material_id": joint_photo["material_id"],
            "tool_id": tool["tool_id"],
        },
    )


def test_overwrite_impact_lists_every_category_of_the_confirmation(
    tmp_path: Path,
) -> None:
    client, target, _seed = prepare_split_and_joint(tmp_path)

    response = copy_impact(client, target, "UAV_GCS", "UAV")

    assert response.status_code == 200, response.text
    impact = response.json()
    assert impact["source_target"] == "UAV_GCS"
    assert impact["destination_target"] == "UAV"
    assert impact["destination_status"] == "in_progress"
    assert impact["common_step_count"] == 1
    assert impact["scenario_count"] == 1
    # One shared step node plus the three nodes of the scenario.
    assert impact["node_count"] == 4
    assert impact["connection_count"] == 2
    # One scenario value plus the shared field value of this work.
    assert impact["field_value_count"] == 2
    assert impact["tool_count"] == 1
    assert impact["tools_state"] == "using"
    assert impact["answer_count"] == 1
    assert impact["result_count"] == 1
    assert impact["condition_count"] == 1
    assert impact["figure_usage_count"] == 1
    assert impact["empty"] is False


def test_impact_reports_a_blank_destination_as_directly_copyable(
    tmp_path: Path,
) -> None:
    client, target, _seed = prepare_joint_work(tmp_path)

    impact = copy_impact(client, target, "UAV_GCS", "UAV").json()

    assert impact["destination_status"] == "not_started"
    assert impact["empty"] is True
    assert impact["common_step_count"] == 0
    assert impact["scenario_count"] == 0
    assert impact["node_count"] == 0
    assert impact["connection_count"] == 0
    assert impact["field_value_count"] == 0
    assert impact["tool_count"] == 0
    assert impact["answer_count"] == 0
    assert impact["result_count"] == 0
    assert impact["condition_count"] == 0
    assert impact["figure_usage_count"] == 0


def stored_inspection(target: Path) -> dict[str, Any]:
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    return document.get("inspection_work", {})


def mark_completed(target: Path, work_target: str) -> None:
    """Lock one work as completed, the way the completion command will."""
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    document["inspection_work"]["test_items"]["6.1.2"]["works"][work_target]["status"] = "completed"
    (target / "project.json").write_text(
        json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def test_plain_copy_refuses_a_destination_that_already_holds_content(
    tmp_path: Path,
) -> None:
    client, target, _seed = prepare_split_and_joint(tmp_path)
    before = stored_inspection(target)

    response = copy_structure(client, target, "UAV_GCS", "UAV")

    assert response.status_code == 409, response.text
    payload = response.json()
    assert payload["code"] == "inspection_copy_target_occupied"
    assert payload["message_key"] == "errors.inspectionWork.copyTargetOccupied"
    assert payload["field_path"] == "overwrite"
    assert stored_inspection(target) == before


def test_complete_overwrite_replaces_structure_and_resets_execution_data(
    tmp_path: Path,
) -> None:
    client, target, seed = prepare_split_and_joint(tmp_path)
    mark_completed(target, "UAV")

    # Even a completed work needs the explicit overwrite, never a silent copy.
    refused = copy_structure(client, target, "UAV_GCS", "UAV")
    assert refused.status_code == 409, refused.text

    response = copy_structure(client, target, "UAV_GCS", "UAV", overwrite=True)

    assert response.status_code == 200, response.text
    overwritten = response.json()
    assert overwritten["status"] == "not_started"
    assert overwritten["revision"] == 2
    assert [scenario["name"] for scenario in overwritten["scenarios"]] == ["USB 情境"]
    assert [scenario["scenario_id"] for scenario in overwritten["scenarios"]] != ["uav-scenario"]
    assert overwritten["scenarios"][0]["field_values"] == {}
    assert overwritten["scenarios"][0]["answers"] == {}
    assert overwritten["common_field_values"] == {}
    assert overwritten["tools_state"] == "unconfirmed"
    assert overwritten["tool_ids"] == []
    assert overwritten["condition_values"] == {}
    assert overwritten["not_applicable"] is False
    # The work's own note and period are not execution data and survive.
    assert overwritten["note"] == "UAV 作業備註"
    assert overwritten["period"] == {
        "start": "2026-03-05T14:00:00+08:00",
        "end": "2026-03-05T15:00:00+08:00",
    }

    # The photo stays in the destination photo area; only its usage link goes.
    materials = stored_inspection(target)["materials"]["6.1.2"]["UAV"]
    assert materials["photos"][seed["uav_material_id"]]["usage_ids"] == []
    photos_dir = target / "inspection-materials" / "6.1.2" / "UAV" / "photos"
    assert len(list(photos_dir.iterdir())) == 1
    assert [path for path in (target / "trash").rglob("*") if path.is_file()] == []

    # The source keeps its own structure and status.
    source = stored_inspection(target)["test_items"]["6.1.2"]["works"]["UAV_GCS"]
    assert source["revision"] == 1
    assert source["status"] == "in_progress"
    assert source["scenarios"][0]["scenario_id"] == "scenario-1"


def test_copy_rejects_pairs_outside_the_two_directions(tmp_path: Path) -> None:
    client, target, _seed = prepare_split_and_joint(tmp_path)
    before = stored_inspection(target)

    illegal = [("UAV", "GCS"), ("GCS", "UAV"), ("UAV", "UAV"), ("UAV_GCS", "UAV_GCS")]
    for source, destination in illegal:
        copied = copy_structure(client, target, source, destination)
        assert copied.status_code == 422, copied.text
        payload = copied.json()
        assert payload["code"] == "inspection_copy_pair_invalid"
        assert payload["message_key"] == "errors.inspectionWork.copyPairInvalid"
        assert payload["field_path"] == "source_target"
        impact = copy_impact(client, target, source, destination)
        assert impact.status_code == 422, impact.text
        assert impact.json()["code"] == "inspection_copy_pair_invalid"

    # No rejected command may modify the project.
    assert stored_inspection(target) == before


def test_copy_reports_missing_works_before_touching_anything(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    # Split mode only: the joint work has never been created, so no source.
    response = copy_structure(client, target, "UAV_GCS", "UAV")

    assert response.status_code == 404, response.text
    assert response.json()["code"] == "inspection_work_not_found"
    assert stored_inspection(target) == {}


def test_copy_leaves_source_and_destination_independent(tmp_path: Path) -> None:
    client, target, _seed = prepare_joint_work(tmp_path)
    copied = copy_structure(client, target, "UAV_GCS", "UAV").json()
    copied_scenario_id = copied["scenarios"][0]["scenario_id"]

    added = client.post(
        "/api/inspection-work/scenario",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": "UAV_GCS",
            "expected_revision": 1,
        },
    )
    assert added.status_code == 200, added.text

    # The joint source gained a scenario; the copied UAV work did not follow.
    works = stored_inspection(target)["test_items"]["6.1.2"]["works"]
    assert len(works["UAV_GCS"]["scenarios"]) == 2
    assert works["UAV"]["revision"] == copied["revision"]
    assert [scenario["scenario_id"] for scenario in works["UAV"]["scenarios"]] == [
        copied_scenario_id
    ]


def test_failed_save_leaves_the_destination_and_materials_untouched(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, target, seed = prepare_split_and_joint(tmp_path)
    before = (target / "project.json").read_text(encoding="utf-8")

    def fail_write(path: object, payload: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(service_module, "write_json", fail_write)
    response = copy_structure(client, target, "UAV_GCS", "UAV", overwrite=True)

    assert response.status_code == 500, response.text
    assert response.json()["code"] == "inspection_work_write_failed"
    assert (target / "project.json").read_text(encoding="utf-8") == before
    materials = stored_inspection(target)["materials"]["6.1.2"]["UAV"]
    assert materials["photos"][seed["uav_material_id"]]["usage_ids"] == ["uav-usage"]


def test_structure_copy_endpoints_are_in_openapi_schema() -> None:
    schema = create_app().openapi()

    copy_operation = schema["paths"]["/api/inspection-work/structure-copy"]
    assert set(copy_operation) == {"post"}
    assert (
        copy_operation["post"]["operationId"]
        == "copy_structure_api_inspection_work_structure_copy_post"
    )
    impact_operation = schema["paths"]["/api/inspection-work/structure-copy-impact"]
    assert set(impact_operation) == {"get"}
