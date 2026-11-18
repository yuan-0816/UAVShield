"""Report figure groups, material usages and figure references (ticket 17)."""

import json
from pathlib import Path
from typing import Any

from test_inspection_work_canvas import prepare, read_work, save_work
from test_inspection_work_materials import PNG_BYTES, material_list, upload
from uavshield.inspection_work.field_tokens import serialize_figure_token


def stored_work(project: Path) -> dict[str, Any]:
    document = json.loads((project / "project.json").read_text(encoding="utf-8"))
    return document["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]


def test_figure_groups_round_trip_with_usages_and_live_figure_numbers(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    photo = upload(client, target, "證據.png", PNG_BYTES, "image/png").json()

    saved = save_work(
        client,
        target,
        0,
        common_steps=[
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": "",
                "figure_groups": [
                    {
                        "group_id": "group-a",
                        "layout": "double",
                        "caption": "外觀照片",
                        "usages": [{"usage_id": "usage-1", "material_id": photo["material_id"]}],
                    }
                ],
            }
        ],
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB 情境",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": ""},
                    {"node_id": "result-1", "kind": "result", "result_type": "pass"},
                ],
                "connections": [
                    {
                        "connection_id": "link-1",
                        "source_node_id": "entry-1",
                        "target_node_id": "result-1",
                    }
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    group = body["common_steps"][0]["figure_groups"][0]
    assert group["group_id"] == "group-a"
    assert group["layout"] == "double"
    assert group["caption"] == "外觀照片"
    assert group["usages"] == [{"usage_id": "usage-1", "material_id": photo["material_id"]}]
    assert body["figure_numbers"] == {"group-a": "1"}

    listed = material_list(client, target)
    assert listed.status_code == 200, listed.text
    assert listed.json()["photos"][0]["used"] is True

    stored = stored_work(target)
    assert stored["common_steps"][0]["figure_groups"] == [group]
    materials = json.loads((target / "project.json").read_text(encoding="utf-8"))[
        "inspection_work"
    ]["materials"]["6.1.1"]["UAV"]["photos"]
    assert materials[photo["material_id"]]["usage_ids"] == ["usage-1"]

    reopened = read_work(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["common_steps"] == body["common_steps"]
    assert reopened.json()["figure_numbers"] == {"group-a": "1"}


def decision_work_structure(material_id: str) -> dict[str, Any]:
    def group(group_id: str, used: bool = True) -> dict[str, Any]:
        usages = [] if not used else [{"usage_id": f"usage-{group_id}", "material_id": material_id}]
        return {"group_id": group_id, "usages": usages}

    return {
        "common_steps": [
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": "",
                "figure_groups": [group("g1"), group("g2", used=False)],
            }
        ],
        "scenarios": [
            {
                "scenario_id": "scenario-1",
                "name": "第一情境",
                "nodes": [
                    {
                        "node_id": "entry-1",
                        "kind": "operation",
                        "text": "",
                        "figure_groups": [group("g3")],
                    },
                    {
                        "node_id": "decision-1",
                        "kind": "decision",
                        "question": "走哪條路",
                        "options": [
                            {"option_id": "opt-a", "text": "A"},
                            {"option_id": "opt-b", "text": "B"},
                        ],
                    },
                    {
                        "node_id": "op-a",
                        "kind": "operation",
                        "text": "",
                        "figure_groups": [group("g4")],
                    },
                    {
                        "node_id": "op-b",
                        "kind": "operation",
                        "text": "",
                        "figure_groups": [group("g5")],
                    },
                    {"node_id": "result-a", "kind": "result", "result_type": "pass"},
                    {"node_id": "result-b", "kind": "result", "result_type": "fail"},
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
                        "target_node_id": "op-a",
                        "source_option_id": "opt-a",
                    },
                    {
                        "connection_id": "link-3",
                        "source_node_id": "decision-1",
                        "target_node_id": "op-b",
                        "source_option_id": "opt-b",
                    },
                    {
                        "connection_id": "link-4",
                        "source_node_id": "op-a",
                        "target_node_id": "result-a",
                    },
                    {
                        "connection_id": "link-5",
                        "source_node_id": "op-b",
                        "target_node_id": "result-b",
                    },
                ],
                "answers": {"decision-1": "opt-a"},
            },
            {
                "scenario_id": "scenario-2",
                "name": "第二情境",
                "nodes": [
                    {
                        "node_id": "entry-2",
                        "kind": "operation",
                        "text": "",
                        "figure_groups": [group("g6")],
                    },
                    {"node_id": "result-2", "kind": "result", "result_type": "pass"},
                ],
                "connections": [
                    {
                        "connection_id": "link-6",
                        "source_node_id": "entry-2",
                        "target_node_id": "result-2",
                    }
                ],
            },
            {
                "scenario_id": "scenario-3",
                "name": "移出情境",
                "excluded": True,
                "nodes": [
                    {
                        "node_id": "entry-3",
                        "kind": "operation",
                        "text": "",
                        "figure_groups": [group("g7")],
                    }
                ],
            },
        ],
    }


def test_figure_numbers_follow_shared_steps_scenario_order_and_effective_path(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    photo = upload(client, target, "共用.png", PNG_BYTES, "image/png").json()

    saved = save_work(client, target, 0, **decision_work_structure(photo["material_id"]))
    assert saved.status_code == 200, saved.text
    # g2 and the excluded scenario's g7 take no number; the inactive branch
    # of the unanswered-out path stays unnumbered until its answer selects it.
    assert saved.json()["figure_numbers"] == {
        "g1": "1",
        "g3": "2",
        "g4": "3",
        "g6": "4",
    }

    reordered = client.post(
        "/api/inspection-work/scenario-order",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": saved.json()["revision"],
            "scenario_ids": ["scenario-2", "scenario-1"],
        },
    )
    assert reordered.status_code == 200, reordered.text
    assert reordered.json()["figure_numbers"] == {
        "g1": "1",
        "g6": "2",
        "g3": "3",
        "g4": "4",
    }

    answered = client.post(
        "/api/inspection-work/answer",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": reordered.json()["revision"],
            "scenario_id": "scenario-1",
            "node_id": "decision-1",
            "option_id": "opt-b",
        },
    )
    assert answered.status_code == 200, answered.text
    assert answered.json()["figure_numbers"] == {
        "g1": "1",
        "g6": "2",
        "g3": "3",
        "g5": "4",
    }

    reopened = read_work(client, target)
    assert reopened.json()["figure_numbers"] == answered.json()["figure_numbers"]


def test_figure_structure_and_reference_validation(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    photo = upload(client, target, "證據.png", PNG_BYTES, "image/png").json()
    token = serialize_figure_token("group-x")

    unknown_reference = save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": f"查驗 {token}"}],
    )
    assert unknown_reference.status_code == 422, unknown_reference.text
    payload = unknown_reference.json()
    assert payload["field_path"] == "common_steps.0.text"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.figureReferenceUnknown"

    unknown_material = save_work(
        client,
        target,
        0,
        common_steps=[
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": "",
                "figure_groups": [
                    {
                        "group_id": "group-x",
                        "usages": [{"usage_id": "usage-1", "material_id": "ghost"}],
                    }
                ],
            }
        ],
    )
    assert unknown_material.status_code == 422, unknown_material.text
    assert (
        unknown_material.json()["issues"][0]["message_key"]
        == "errors.inspectionWork.figureUsageMaterialUnknown"
    )

    duplicate_group = save_work(
        client,
        target,
        0,
        common_steps=[
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": "",
                "figure_groups": [{"group_id": "group-x"}, {"group_id": "group-x"}],
            }
        ],
    )
    assert duplicate_group.status_code == 422, duplicate_group.text
    assert (
        duplicate_group.json()["issues"][0]["message_key"]
        == "errors.inspectionWork.duplicateFigureGroupId"
    )

    duplicate_usage = save_work(
        client,
        target,
        0,
        common_steps=[
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": "",
                "figure_groups": [
                    {
                        "group_id": "group-x",
                        "usages": [{"usage_id": "usage-same", "material_id": photo["material_id"]}],
                    },
                    {
                        "group_id": "group-y",
                        "usages": [{"usage_id": "usage-same", "material_id": photo["material_id"]}],
                    },
                ],
            }
        ],
    )
    assert duplicate_usage.status_code == 422, duplicate_usage.text
    assert (
        duplicate_usage.json()["issues"][0]["message_key"]
        == "errors.inspectionWork.duplicateFigureUsageId"
    )

    groups_on_result = save_work(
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
                        "result_type": "pass",
                        "figure_groups": [{"group_id": "group-x"}],
                    },
                ],
                "connections": [
                    {
                        "connection_id": "link-1",
                        "source_node_id": "entry-1",
                        "target_node_id": "result-1",
                    }
                ],
            }
        ],
    )
    assert groups_on_result.status_code == 422, groups_on_result.text
    assert (
        groups_on_result.json()["issues"][0]["message_key"]
        == "errors.inspectionWork.figureGroupsOnlyOnOperation"
    )

    token_on_result = save_work(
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
                        "figure_groups": [{"group_id": "group-x"}],
                    },
                    {
                        "node_id": "result-1",
                        "kind": "result",
                        "result_type": "pass",
                        "text": f"通過 {token}",
                    },
                ],
                "connections": [
                    {
                        "connection_id": "link-1",
                        "source_node_id": "entry-1",
                        "target_node_id": "result-1",
                    }
                ],
            }
        ],
    )
    assert token_on_result.status_code == 422, token_on_result.text
    assert token_on_result.json()["field_path"] == "scenarios.0.nodes.1.text"
    assert (
        token_on_result.json()["issues"][0]["message_key"]
        == "errors.inspectionWork.figureReferenceNotAllowed"
    )

    valid = save_work(
        client,
        target,
        0,
        common_steps=[
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": f"查驗 {token} 外觀",
                "figure_groups": [
                    {
                        "group_id": "group-x",
                        "caption": "外觀",
                        "usages": [{"usage_id": "usage-1", "material_id": photo["material_id"]}],
                    }
                ],
            }
        ],
    )
    assert valid.status_code == 200, valid.text
    assert valid.json()["common_steps"][0]["text"] == f"查驗 {token} 外觀"
    assert valid.json()["figure_numbers"] == {"group-x": "1"}


def test_figure_references_never_cross_target_works(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)

    uav = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": "UAV",
            "expected_revision": 0,
            "note": "",
            "common_steps": [
                {
                    "node_id": "step-uav",
                    "kind": "operation",
                    "text": "",
                    "figure_groups": [{"group_id": "group-shared"}],
                }
            ],
        },
    )
    assert uav.status_code == 200, uav.text

    gcs = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": "GCS",
            "expected_revision": 0,
            "note": "",
            "common_steps": [
                {
                    "node_id": "step-gcs",
                    "kind": "operation",
                    "text": f"參照 {serialize_figure_token('group-shared')}",
                }
            ],
        },
    )
    assert gcs.status_code == 422, gcs.text
    assert gcs.json()["issues"][0]["message_key"] == "errors.inspectionWork.figureReferenceUnknown"
