"""Report figure groups, material usages and figure references (ticket 17)."""

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work_canvas import prepare, read_work, save_work
from test_inspection_work_materials import PNG_BYTES, material_list, upload
from uavshield.inspection_work.field_tokens import serialize_figure_token
from uavshield.inspection_work.models import InspectionWorkData
from uavshield.inspection_work.service import figure_completion_issues


def stored_work(project: Path) -> dict[str, Any]:
    document = json.loads((project / "project.json").read_text(encoding="utf-8"))
    return document["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]


def stored_work_materials(project: Path) -> dict[str, Any]:
    document = json.loads((project / "project.json").read_text(encoding="utf-8"))
    return document.get("inspection_work", {}).get("materials", {}).get("6.1.1", {}).get("UAV", {})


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
    assert body["figure_numbers"] == {"group-a": "6.1.1-1"}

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
    assert reopened.json()["figure_numbers"] == {"group-a": "6.1.1-1"}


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
        "g1": "6.1.1-1",
        "g3": "6.1.1-2",
        "g4": "6.1.1-3",
        "g6": "6.1.1-4",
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
        "g1": "6.1.1-1",
        "g6": "6.1.1-2",
        "g3": "6.1.1-3",
        "g4": "6.1.1-4",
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
        "g1": "6.1.1-1",
        "g6": "6.1.1-2",
        "g3": "6.1.1-3",
        "g5": "6.1.1-4",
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
    assert valid.json()["figure_numbers"] == {"group-x": "6.1.1-1"}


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


def figure_command(
    client: TestClient,
    target: Path,
    expected_revision: int,
    node_id: str,
    scenario_id: str | None = None,
    **extra: Any,
) -> Any:
    payload: dict[str, Any] = {
        "path": str(target),
        "test_item_id": "6.1.1",
        "target": "UAV",
        "expected_revision": expected_revision,
        "scenario_id": scenario_id,
        "node_id": node_id,
    }
    payload.update(extra)
    return client.post("/api/inspection-work/figure-group", json=payload)


def test_figure_group_commands_create_and_delete_with_reference_protection(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    photo = upload(client, target, "證據.png", PNG_BYTES, "image/png").json()
    step = save_work(
        client,
        target,
        0,
        common_steps=[{"node_id": "step-1", "kind": "operation", "text": ""}],
    )
    assert step.status_code == 200, step.text
    revision = step.json()["revision"]

    created = figure_command(client, target, revision, node_id="step-1")
    assert created.status_code == 200, created.text
    body = created.json()
    groups = body["common_steps"][0]["figure_groups"]
    assert len(groups) == 1
    group_id = groups[0]["group_id"]
    assert len(group_id) == 32
    assert groups[0]["layout"] == "single"
    assert groups[0]["caption"] == ""
    assert groups[0]["usages"] == []
    revision = body["revision"]

    linked = client.post(
        "/api/inspection-work/figure-usage",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": revision,
            "scenario_id": None,
            "node_id": "step-1",
            "group_id": group_id,
            "material_id": photo["material_id"],
        },
    )
    assert linked.status_code == 200, linked.text
    usage = linked.json()["common_steps"][0]["figure_groups"][0]["usages"][0]
    assert len(usage["usage_id"]) == 32
    assert usage["material_id"] == photo["material_id"]
    revision = linked.json()["revision"]

    unknown_material = client.post(
        "/api/inspection-work/figure-usage",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": revision,
            "scenario_id": None,
            "node_id": "step-1",
            "group_id": group_id,
            "material_id": "ghost",
        },
    )
    assert unknown_material.status_code == 422, unknown_material.text
    assert (
        unknown_material.json()["issues"][0]["message_key"]
        == "errors.inspectionWork.figureUsageMaterialUnknown"
    )

    # A figure token in another node's text blocks the group deletion.
    token = serialize_figure_token(group_id)
    referenced = save_work(
        client,
        target,
        revision,
        common_steps=[
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": "",
                "figure_groups": [
                    {
                        "group_id": group_id,
                        "usages": [
                            {"usage_id": usage["usage_id"], "material_id": photo["material_id"]}
                        ],
                    }
                ],
            },
            {"node_id": "step-2", "kind": "operation", "text": f"參照 {token}"},
        ],
    )
    assert referenced.status_code == 200, referenced.text
    revision = referenced.json()["revision"]

    blocked = client.request(
        "DELETE",
        "/api/inspection-work/figure-group",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": revision,
            "scenario_id": None,
            "node_id": "step-1",
            "group_id": group_id,
        },
    )
    assert blocked.status_code == 409, blocked.text
    payload = blocked.json()
    assert payload["code"] == "inspection_figure_group_in_use"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.figureGroupInUseLocation"
    assert payload["issues"][0]["params"]["location"] == "共用步驟 2"
    assert len(read_work(client, target).json()["common_steps"][0]["figure_groups"]) == 1

    # Dropping the reference releases the group; the photo itself survives.
    unreferenced = save_work(
        client,
        target,
        revision,
        common_steps=[
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": "",
                "figure_groups": [
                    {
                        "group_id": group_id,
                        "usages": [
                            {"usage_id": usage["usage_id"], "material_id": photo["material_id"]}
                        ],
                    }
                ],
            },
            {"node_id": "step-2", "kind": "operation", "text": ""},
        ],
    )
    assert unreferenced.status_code == 200, unreferenced.text
    deleted = client.request(
        "DELETE",
        "/api/inspection-work/figure-group",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": unreferenced.json()["revision"],
            "scenario_id": None,
            "node_id": "step-1",
            "group_id": group_id,
        },
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["common_steps"][0]["figure_groups"] == []

    materials = stored_work_materials(target)
    assert materials["photos"][photo["material_id"]]["usage_ids"] == []
    photos_dir = target / "inspection-materials" / "6.1.1" / "UAV" / "photos"
    assert list(photos_dir.iterdir()) != []

    missing = client.request(
        "DELETE",
        "/api/inspection-work/figure-group",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": deleted.json()["revision"],
            "scenario_id": None,
            "node_id": "step-1",
            "group_id": "no-such-group",
        },
    )
    assert missing.status_code == 404, missing.text


def test_figure_usage_delete_unlinks_only_the_usage_position(tmp_path: Path) -> None:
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
                        "usages": [{"usage_id": "usage-a", "material_id": photo["material_id"]}],
                    },
                    {
                        "group_id": "group-b",
                        "usages": [{"usage_id": "usage-b", "material_id": photo["material_id"]}],
                    },
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text

    # Deleting one usage position keeps the other group and the photo itself.
    unlinked = client.request(
        "DELETE",
        "/api/inspection-work/figure-usage",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": saved.json()["revision"],
            "usage_id": "usage-a",
        },
    )
    assert unlinked.status_code == 200, unlinked.text
    body = unlinked.json()
    assert [group["group_id"] for group in body["common_steps"][0]["figure_groups"]] == [
        "group-a",
        "group-b",
    ]
    assert body["common_steps"][0]["figure_groups"][0]["usages"] == []
    assert stored_work_materials(target)["photos"][photo["material_id"]]["usage_ids"] == ["usage-b"]
    assert material_list(client, target).json()["photos"][0]["used"] is True
    photos_dir = target / "inspection-materials" / "6.1.1" / "UAV" / "photos"
    assert len(list(photos_dir.iterdir())) == 1

    unknown = client.request(
        "DELETE",
        "/api/inspection-work/figure-usage",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": unlinked.json()["revision"],
            "usage_id": "no-such-usage",
        },
    )
    assert unknown.status_code == 404, unknown.text


def test_material_delete_reports_readable_figure_locations(tmp_path: Path) -> None:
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
                        "usages": [{"usage_id": "usage-a", "material_id": photo["material_id"]}],
                    }
                ],
            }
        ],
    )
    assert saved.status_code == 200, saved.text

    blocked = client.post(
        "/api/inspection-work/materials/delete",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": photo["material_id"],
        },
    )
    assert blocked.status_code == 409, blocked.text
    payload = blocked.json()
    assert payload["params"]["usages"] == "共用步驟 1 / 圖組 1"
    assert payload["issues"][0]["params"]["location"] == "共用步驟 1 / 圖組 1"


def work_from(structure: dict[str, Any]) -> InspectionWorkData:
    return InspectionWorkData.model_validate({"work_id": "work-1", "target": "UAV", **structure})


def test_completion_issues_cover_captions_and_unresolved_references() -> None:
    token = serialize_figure_token("group-empty")
    work = work_from(
        {
            "common_steps": [
                {
                    "node_id": "step-1",
                    "kind": "operation",
                    "text": "",
                    "figure_groups": [
                        {
                            "group_id": "group-caption",
                            "usages": [{"usage_id": "u1", "material_id": "m1"}],
                        },
                        {
                            "group_id": "group-blank",
                            "caption": "有說明",
                            "usages": [{"usage_id": "u2", "material_id": "m1"}],
                        },
                        {"group_id": "group-empty"},
                    ],
                },
                {
                    "node_id": "step-2",
                    "kind": "operation",
                    "text": f"參照 {token}",
                },
            ],
            "scenarios": [],
        }
    )
    issues = figure_completion_issues(work)
    paths = {(issue.field_path, issue.message_key) for issue in issues}
    # An empty group on its own is never a gap; the token pointing at it is.
    assert (
        "common_steps.0.figure_groups.0.caption",
        "errors.inspectionWork.figureCaptionRequired",
    ) in paths
    assert (
        "common_steps.0.figure_groups.1.caption",
        "errors.inspectionWork.figureCaptionRequired",
    ) not in paths
    assert (
        "common_steps.0.figure_groups.2.caption",
        "errors.inspectionWork.figureCaptionRequired",
    ) not in paths
    assert ("common_steps.1.text", "errors.inspectionWork.figureReferenceUnresolved") in paths

    captioned = work_from(
        {
            "common_steps": [
                {
                    "node_id": "step-1",
                    "kind": "operation",
                    "text": f"參照 {serialize_figure_token('group-ok')}",
                    "figure_groups": [
                        {
                            "group_id": "group-ok",
                            "caption": "外觀",
                            "usages": [{"usage_id": "u1", "material_id": "m1"}],
                        },
                        {"group_id": "group-empty"},
                    ],
                }
            ],
            "scenarios": [],
        }
    )
    assert figure_completion_issues(captioned) == []


def test_completion_issues_skip_inactive_branches_and_excluded_scenarios() -> None:
    structure = decision_work_structure("material-1")
    # The effective path's operation points at the inactive branch's group.
    token = serialize_figure_token("g5")
    structure["scenarios"][0]["nodes"][0]["text"] = f"參照 {token}"

    on_branch_a = figure_completion_issues(work_from(structure))
    paths_a = {issue.field_path for issue in on_branch_a}
    # g4 is on the answered path and lacks a caption. g5 is not on the
    # effective path, so it receives no figure number (ticket 17): the token
    # resolving to it is an unresolved reference that blocks completion
    # (spec 116/117), while its blank caption alone still does not.
    assert "scenarios.0.nodes.2.figure_groups.0.caption" in paths_a
    assert not any(path.startswith("scenarios.0.nodes.3") for path in paths_a)
    assert "scenarios.0.nodes.0.text" in paths_a
    assert not any(path.startswith("scenarios.2") for path in paths_a)

    answered = work_from(
        {
            **structure,
            "scenarios": [
                {**structure["scenarios"][0], "answers": {"decision-1": "opt-b"}},
                *structure["scenarios"][1:],
            ],
        }
    )
    paths_b = {issue.field_path for issue in figure_completion_issues(answered)}
    # Switching the answer moves the caption gap to branch B, releases A and
    # gives g5 a figure number, so the same token resolves again.
    assert "scenarios.0.nodes.3.figure_groups.0.caption" in paths_b
    assert not any(path.startswith("scenarios.0.nodes.2") for path in paths_b)
    assert "scenarios.0.nodes.0.text" not in paths_b


def test_completion_issues_block_references_to_excluded_scenario_groups() -> None:
    """A token may only point at a group that receives a live figure number.

    Excluded scenarios never contribute numbers, so a report-content token
    aimed at their group would dangle in the finished report.
    """
    structure = decision_work_structure("material-1")
    token = serialize_figure_token("g7")
    structure["scenarios"][0]["nodes"][0]["text"] = f"參照 {token}"

    issues = figure_completion_issues(work_from(structure))
    paths = {(issue.field_path, issue.message_key) for issue in issues}
    assert (
        "scenarios.0.nodes.0.text",
        "errors.inspectionWork.figureReferenceUnresolved",
    ) in paths

    # Restoring the scenario gives g7 its number and the reference resolves.
    restored = work_from(
        {
            **structure,
            "scenarios": [
                {**structure["scenarios"][0]},
                structure["scenarios"][1],
                {**structure["scenarios"][2], "excluded": False},
            ],
        }
    )
    assert not any(
        issue.message_key == "errors.inspectionWork.figureReferenceUnresolved"
        for issue in figure_completion_issues(restored)
    )


def test_scenario_and_node_delete_are_blocked_by_surviving_figure_references(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    photo = upload(client, target, "證據.png", PNG_BYTES, "image/png").json()
    structure = decision_work_structure(photo["material_id"])
    structure.pop("common_steps")
    saved = save_work(client, target, 0, **structure)
    assert saved.status_code == 200, saved.text
    revision = saved.json()["revision"]

    token = serialize_figure_token("g3")
    referenced = save_work(
        client,
        target,
        revision,
        scenarios=[
            {**structure["scenarios"][0]},
            {
                **structure["scenarios"][1],
                "nodes": [
                    {
                        "node_id": "entry-2",
                        "kind": "operation",
                        "text": f"參照 {token}",
                        "figure_groups": [{"group_id": "g6"}],
                    },
                    {"node_id": "result-2", "kind": "result", "result_type": "pass"},
                ],
            },
            structure["scenarios"][2],
        ],
    )
    assert referenced.status_code == 200, referenced.text
    revision = referenced.json()["revision"]

    blocked_scenario = client.post(
        "/api/inspection-work/scenario-delete",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": revision,
            "scenario_id": "scenario-1",
            "confirm": True,
        },
    )
    assert blocked_scenario.status_code == 409, blocked_scenario.text
    assert blocked_scenario.json()["issues"][0]["params"]["location"] == "第二情境 / 操作節點 1"

    blocked_node = client.request(
        "DELETE",
        "/api/inspection-work/scenario-node",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": revision,
            "scenario_id": "scenario-1",
            "node_id": "entry-1",
        },
    )
    assert blocked_node.status_code == 409, blocked_node.text
    assert blocked_node.json()["issues"][0]["params"]["location"] == "第二情境 / 操作節點 1"

    # Deleting a node whose groups only it references stays allowed.
    unreferenced = save_work(
        client,
        target,
        revision,
        scenarios=[
            {**structure["scenarios"][0]},
            {
                **structure["scenarios"][1],
                "nodes": [
                    {"node_id": "entry-2", "kind": "operation", "text": ""},
                    {"node_id": "result-2", "kind": "result", "result_type": "pass"},
                ],
            },
            structure["scenarios"][2],
        ],
    )
    assert unreferenced.status_code == 200, unreferenced.text
    revision = unreferenced.json()["revision"]
    own_reference = client.post(
        "/api/inspection-work/scenario-delete",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": revision,
            "scenario_id": "scenario-1",
            "confirm": True,
        },
    )
    assert own_reference.status_code == 200, own_reference.text


def test_paste_failure_leaves_no_material_or_usage(tmp_path: Path) -> None:
    """Clipboard paste stores the PNG first; a failed store creates nothing."""
    client, target = prepare(tmp_path)
    saved = save_work(
        client,
        target,
        0,
        common_steps=[
            {
                "node_id": "step-1",
                "kind": "operation",
                "text": "",
                "figure_groups": [{"group_id": "group-a"}],
            }
        ],
    )
    assert saved.status_code == 200, saved.text

    failed = upload(client, target, "貼上.png", b"not-an-image", "image/png")
    assert failed.status_code == 422, failed.text

    listed = material_list(client, target)
    assert listed.status_code == 200, listed.text
    assert listed.json()["photos"] == []
    materials = stored_work_materials(target)
    assert materials.get("photos", {}) == {}
    photos_dir = target / "inspection-materials" / "6.1.1" / "UAV" / "photos"
    assert not photos_dir.exists() or list(photos_dir.iterdir()) == []
    # The stored group still has no usage: no reference ever points at a file.
    assert stored_work(target)["common_steps"][0]["figure_groups"][0]["usages"] == []


def test_figure_endpoints_are_in_openapi_schema() -> None:
    from uavshield.main import create_app

    schema = create_app().openapi()
    assert "/api/inspection-work/figure-group" in schema["paths"]
    assert "/api/inspection-work/figure-usage" in schema["paths"]
    assert {"post", "delete"} <= set(schema["paths"]["/api/inspection-work/figure-group"])
    assert {"post", "delete"} <= set(schema["paths"]["/api/inspection-work/figure-usage"])
    properties = schema["components"]["schemas"]["InspectionWorkResponse"]["properties"]
    assert "figure_numbers" in properties
    node_properties = schema["components"]["schemas"]["InspectionCanvasNode"]["properties"]
    assert "figure_groups" in node_properties
