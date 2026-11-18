"""Scenario ordering, exclusion/restore and permanent deletion (ticket 10)."""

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


def seed_two_scenarios(client: TestClient, target: Path) -> Any:
    """Two scenarios: the first with an entry node, the second with content."""
    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {
                "scenario_id": "scenario-1",
                "name": "USB-A 情境",
                "nodes": [
                    {"node_id": "entry-1", "kind": "operation", "text": "查驗連接埠"},
                    {"node_id": "result-1", "kind": "result", "result_type": "pass", "text": ""},
                ],
                "connections": [
                    {
                        "connection_id": "conn-1",
                        "source_node_id": "entry-1",
                        "target_node_id": "result-1",
                    }
                ],
            },
            {
                "scenario_id": "scenario-2",
                "name": "SD 卡情境",
                "nodes": [{"node_id": "entry-2", "kind": "operation", "text": ""}],
            },
        ],
    )
    assert saved.status_code == 200, saved.text
    return saved


def post_command(client: TestClient, target: Path, endpoint: str, **extra: Any) -> Any:
    return client.post(
        f"/api/inspection-work/{endpoint}",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            **extra,
        },
    )


def mark_work_completed(target: Path) -> None:
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    stored["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]["status"] = "completed"
    (target / "project.json").write_text(
        json.dumps(stored, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def test_exclude_scenario_preserves_all_data_and_survives_reopen(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    seeded = seed_two_scenarios(client, target)
    original = seeded.json()["scenarios"][0]
    assert original["excluded"] is False

    excluded = post_command(
        client, target, "scenario-exclude", expected_revision=1, scenario_id="scenario-1"
    )
    assert excluded.status_code == 200, excluded.text
    body = excluded.json()
    assert body["revision"] == 2
    first = body["scenarios"][0]
    assert first["excluded"] is True
    assert first["name"] == original["name"]
    assert first["nodes"] == original["nodes"]
    assert first["connections"] == original["connections"]
    assert body["scenarios"][1]["excluded"] is False

    reopened = read_work(client, target)
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["scenarios"][0]["excluded"] is True
    assert reopened.json()["scenarios"][0]["nodes"] == original["nodes"]

    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    work = stored["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]
    assert work["scenarios"][0]["excluded"] is True


def test_exclude_scenario_rejects_unknown_and_repeated_exclusion(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    seed_two_scenarios(client, target)

    missing = post_command(
        client, target, "scenario-exclude", expected_revision=1, scenario_id="missing"
    )
    assert missing.status_code == 404
    assert missing.json()["code"] == "inspection_work_not_found"

    first = post_command(
        client, target, "scenario-exclude", expected_revision=1, scenario_id="scenario-1"
    )
    assert first.status_code == 200, first.text

    again = post_command(
        client, target, "scenario-exclude", expected_revision=2, scenario_id="scenario-1"
    )
    assert again.status_code == 422, again.text
    payload = again.json()
    assert payload["code"] == "inspection_work_invalid"
    assert payload["field_path"] == "scenario_id"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.scenarioAlreadyExcluded"


def test_completed_work_rejects_exclusion_until_reopened(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    seed_two_scenarios(client, target)
    mark_work_completed(target)

    blocked = post_command(
        client, target, "scenario-exclude", expected_revision=1, scenario_id="scenario-1"
    )
    assert blocked.status_code == 409, blocked.text
    payload = blocked.json()
    assert payload["code"] == "inspection_work_completed"
    assert payload["message_key"] == "errors.inspectionWork.workCompleted"
    assert read_work(client, target).json()["scenarios"][0]["excluded"] is False


def test_restore_brings_back_full_data_at_the_original_slot(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    seeded = seed_two_scenarios(client, target)
    original_first = seeded.json()["scenarios"][0]

    excluded = post_command(
        client, target, "scenario-exclude", expected_revision=1, scenario_id="scenario-1"
    )
    assert excluded.status_code == 200, excluded.text

    restored = post_command(
        client, target, "scenario-restore", expected_revision=2, scenario_id="scenario-1"
    )
    assert restored.status_code == 200, restored.text
    body = restored.json()
    assert body["revision"] == 3
    first = body["scenarios"][0]
    assert first["excluded"] is False
    assert first["scenario_id"] == "scenario-1"
    assert first["name"] == original_first["name"]
    assert first["nodes"] == original_first["nodes"]
    assert first["connections"] == original_first["connections"]
    assert [entry["scenario_id"] for entry in body["scenarios"]] == [
        "scenario-1",
        "scenario-2",
    ]

    reopened = read_work(client, target)
    assert reopened.json()["scenarios"][0]["excluded"] is False


def test_restore_rejects_participating_and_duplicate_names(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    seed_two_scenarios(client, target)

    participating = post_command(
        client, target, "scenario-restore", expected_revision=1, scenario_id="scenario-1"
    )
    assert participating.status_code == 422, participating.text
    payload = participating.json()
    assert payload["code"] == "inspection_work_invalid"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.scenarioNotExcluded"

    missing = post_command(
        client, target, "scenario-restore", expected_revision=1, scenario_id="missing"
    )
    assert missing.status_code == 404


def test_excluded_scenario_may_share_a_name_and_restore_reports_the_conflict(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {"scenario_id": "scenario-1", "name": "USB-A", "nodes": []},
            {
                "scenario_id": "scenario-2",
                "name": "  usb-a  ",
                "excluded": True,
                "nodes": [],
            },
        ],
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["scenarios"][1]["excluded"] is True

    restored = post_command(
        client, target, "scenario-restore", expected_revision=1, scenario_id="scenario-2"
    )
    assert restored.status_code == 422, restored.text
    payload = restored.json()
    assert payload["code"] == "inspection_work_invalid"
    assert payload["field_path"] == "scenarios.1.name"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.duplicateScenarioName"
    assert read_work(client, target).json()["scenarios"][1]["excluded"] is True


def test_reorder_swaps_participating_scenarios_and_keeps_scenario_content(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    seeded = seed_two_scenarios(client, target)
    original = {entry["scenario_id"]: entry for entry in seeded.json()["scenarios"]}

    reordered = post_command(
        client,
        target,
        "scenario-order",
        expected_revision=1,
        scenario_ids=["scenario-2", "scenario-1"],
    )
    assert reordered.status_code == 200, reordered.text
    body = reordered.json()
    assert body["revision"] == 2
    assert [entry["scenario_id"] for entry in body["scenarios"]] == [
        "scenario-2",
        "scenario-1",
    ]
    for entry in body["scenarios"]:
        expected = original[entry["scenario_id"]]
        assert entry["name"] == expected["name"]
        assert entry["nodes"] == expected["nodes"]
        assert entry["connections"] == expected["connections"]

    reopened = read_work(client, target)
    assert [entry["scenario_id"] for entry in reopened.json()["scenarios"]] == [
        "scenario-2",
        "scenario-1",
    ]


def test_reorder_rejects_id_sets_that_do_not_match_the_participating_scenarios(
    tmp_path: Path,
) -> None:
    client, target = prepare(tmp_path)
    seed_two_scenarios(client, target)

    def order(expected_revision: int, ids: list[str]) -> Any:
        return post_command(
            client,
            target,
            "scenario-order",
            expected_revision=expected_revision,
            scenario_ids=ids,
        )

    unknown = order(1, ["scenario-1", "missing"])
    assert unknown.status_code == 422, unknown.text
    assert unknown.json()["code"] == "inspection_work_invalid"
    assert unknown.json()["field_path"] == "scenario_ids"
    assert unknown.json()["issues"][0]["message_key"] == (
        "errors.inspectionWork.scenarioOrderInvalid"
    )

    duplicated = order(1, ["scenario-1", "scenario-1"])
    assert duplicated.status_code == 422, duplicated.text

    incomplete = order(1, ["scenario-1"])
    assert incomplete.status_code == 422, incomplete.text

    assert read_work(client, target).json()["scenarios"][0]["scenario_id"] == "scenario-1"


def test_reorder_keeps_excluded_slots_and_blocks_completed_work(tmp_path: Path) -> None:
    client, target = prepare(tmp_path)
    saved = save_work(
        client,
        target,
        0,
        scenarios=[
            {"scenario_id": "scenario-a", "name": "A", "nodes": []},
            {"scenario_id": "scenario-b", "name": "B", "excluded": True, "nodes": []},
            {"scenario_id": "scenario-c", "name": "C", "nodes": []},
        ],
    )
    assert saved.status_code == 200, saved.text

    reordered = post_command(
        client,
        target,
        "scenario-order",
        expected_revision=1,
        scenario_ids=["scenario-c", "scenario-a"],
    )
    assert reordered.status_code == 200, reordered.text
    entries = reordered.json()["scenarios"]
    assert [entry["scenario_id"] for entry in entries] == [
        "scenario-c",
        "scenario-b",
        "scenario-a",
    ]
    assert entries[1]["excluded"] is True

    excluded_id = post_command(
        client,
        target,
        "scenario-order",
        expected_revision=2,
        scenario_ids=["scenario-c", "scenario-a", "scenario-b"],
    )
    assert excluded_id.status_code == 422, excluded_id.text

    mark_work_completed(target)
    blocked = post_command(
        client,
        target,
        "scenario-order",
        expected_revision=2,
        scenario_ids=["scenario-a", "scenario-c"],
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["code"] == "inspection_work_completed"
