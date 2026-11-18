"""Project overview progress projection (ticket 23).

The workspace read API returns raw counts recomputed from the current
scope, the enabled inspection mode and each work's three-state status.
No percentage is ever stored in project.json.
"""

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work import create_project, make_client, seed_active_standard, seed_catalog
from uavshield.main import create_app


def workspace(client: TestClient, target: Path) -> dict[str, Any]:
    response = client.get("/api/inspection-work/workspace", params={"path": str(target)})
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def progress_of(client: TestClient, target: Path) -> dict[str, Any]:
    body = workspace(client, target)
    assert "progress" in body, body
    progress: dict[str, Any] = body["progress"]
    return progress


def target_counts(progress: dict[str, Any]) -> dict[str, tuple[int, int, int]]:
    """target -> (completed, total, in_progress)."""
    return {
        row["target"]: (row["completed"], row["total"], row["in_progress"])
        for row in progress["targets"]
    }


def chapter_counts(progress: dict[str, Any]) -> dict[str, tuple[int, int, int]]:
    """chapter_id -> (completed, total, in_progress)."""
    return {
        row["chapter_id"]: (row["completed"], row["total"], row["in_progress"])
        for row in progress["chapters"]
    }


def make_project(
    tmp_path: Path, chapter_ids: list[str]
) -> tuple[TestClient, Path]:
    tmp_path.mkdir(parents=True, exist_ok=True)
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], chapter_ids)
    return client, Path(created["path"])


def set_work_status(
    target: Path,
    test_item_id: str,
    work_target: str,
    status: str,
    **extra: Any,
) -> None:
    """Seed a raw work status in project.json, the way other suites do."""
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    work = document["inspection_work"]["test_items"][test_item_id]["works"][work_target]
    work["status"] = status
    work.update(extra)
    (target / "project.json").write_text(
        json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def test_baseline_counts_cover_uav_only_gcs_only_and_split_items(tmp_path: Path) -> None:
    """All works not started: totals follow scope, applicability and mode."""
    cases = [
        (["6", "8.1"], {"UAV": (0, 2, 0), "GCS": (0, 2, 0)}),
        (["6", "8.1", "8.2"], {"UAV": (0, 3, 0), "GCS": (0, 3, 0)}),
        (["8.1"], {"UAV": (0, 0, 0), "GCS": (0, 1, 0)}),
    ]
    for chapter_ids, expected_targets in cases:
        client, target = make_project(tmp_path / "-".join(chapter_ids), chapter_ids)

        progress = progress_of(client, target)

        assert target_counts(progress) == expected_targets
        expected_chapters = {
            "6": (0, 2, 0),
            "8.1": (0, 1, 0),
            "8.2": (0, 1, 0),
        }
        assert chapter_counts(progress) == {
            chapter_id: expected_chapters[chapter_id] for chapter_id in chapter_ids
        }
        assert [row["chapter_id"] for row in progress["chapters"]] == chapter_ids


def test_in_progress_counts_never_increase_completed(tmp_path: Path) -> None:
    """Not started and in progress stay out of the completed numerator."""
    client, target = make_project(tmp_path / "case", ["6", "8.1"])
    progress_of(client, target)  # materialize the works before seeding statuses
    set_work_status(target, "6.1.1", "UAV", "in_progress")
    set_work_status(target, "6.1.2", "UAV", "completed")
    set_work_status(target, "8.1.1", "GCS", "in_progress")

    progress = progress_of(client, target)

    assert target_counts(progress) == {"UAV": (1, 2, 1), "GCS": (0, 2, 1)}
    # 6.1.2 stays incomplete until its GCS side finishes, so chapter 6 only
    # shows the in-progress 6.1.1; 8.1 shows its single in-progress item.
    assert chapter_counts(progress) == {"6": (0, 2, 1), "8.1": (0, 1, 1)}


def test_split_counts_are_per_target_and_chapter_waits_for_both(tmp_path: Path) -> None:
    """Finishing the UAV side must not move the GCS side or the chapter."""
    client, target = make_project(tmp_path / "case", ["6", "8.1"])
    progress_of(client, target)
    set_work_status(target, "6.1.1", "UAV", "completed")
    set_work_status(target, "6.1.2", "UAV", "completed")

    half = progress_of(client, target)

    assert target_counts(half) == {"UAV": (2, 2, 0), "GCS": (0, 2, 0)}
    assert chapter_counts(half)["6"] == (1, 2, 0)

    set_work_status(target, "6.1.2", "GCS", "completed")

    full = progress_of(client, target)

    assert target_counts(full) == {"UAV": (2, 2, 0), "GCS": (1, 2, 0)}
    assert chapter_counts(full)["6"] == (2, 2, 0)


def test_joint_work_counts_for_both_targets_but_once_per_chapter(tmp_path: Path) -> None:
    """A joint completion moves both cards; disabled split works stay out."""
    client, target = make_project(tmp_path / "case", ["6", "8.1"])
    progress_of(client, target)
    switched = client.post(
        "/api/inspection-work/mode",
        json={"path": str(target), "test_item_id": "6.1.2", "mode": "joint"},
    )
    assert switched.status_code == 200, switched.text
    # The disabled split GCS work claims completion but must not be counted.
    set_work_status(target, "6.1.2", "GCS", "completed")
    set_work_status(target, "6.1.2", "UAV_GCS", "completed")

    progress = progress_of(client, target)

    assert target_counts(progress) == {"UAV": (1, 2, 0), "GCS": (1, 2, 0)}
    assert chapter_counts(progress)["6"] == (1, 2, 0)


def test_completed_not_applicable_counts_like_pass_and_fail(tmp_path: Path) -> None:
    """The judgment result never changes the completed count."""
    for formal_result in ["pass", "fail", "not_applicable"]:
        client, target = make_project(tmp_path / formal_result, ["6", "8.1"])
        progress_of(client, target)
        set_work_status(
            target,
            "8.1.1",
            "GCS",
            "completed",
            formal_result=formal_result,
            not_applicable=formal_result == "not_applicable",
        )

        progress = progress_of(client, target)

        assert target_counts(progress) == {"UAV": (0, 2, 0), "GCS": (1, 2, 0)}
        assert chapter_counts(progress)["8.1"] == (1, 1, 0)


def test_reopen_removes_the_work_from_completed_counts(tmp_path: Path) -> None:
    """Reopening returns the work to in progress on the very next read."""
    client, target = make_project(tmp_path / "case", ["6", "8.1"])
    progress_of(client, target)
    set_work_status(target, "6.1.1", "UAV", "completed", formal_result="pass")

    done = progress_of(client, target)
    assert target_counts(done) == {"UAV": (1, 2, 0), "GCS": (0, 2, 0)}
    assert chapter_counts(done)["6"] == (1, 2, 0)

    reopened = client.post(
        "/api/inspection-work/reopen",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": 0,
        },
    )
    assert reopened.status_code == 200, reopened.text

    after = progress_of(client, target)
    assert target_counts(after) == {"UAV": (0, 2, 1), "GCS": (0, 2, 0)}
    assert chapter_counts(after)["6"] == (0, 2, 1)


def test_progress_recomputes_for_scope_changes_and_stores_no_percentage(
    tmp_path: Path,
) -> None:
    """Dropping a chapter rebuilds every denominator; nothing is persisted."""
    client, target = make_project(tmp_path / "case", ["6", "8.1"])
    progress_of(client, target)
    set_work_status(target, "6.1.1", "UAV", "completed", formal_result="pass")
    set_work_status(target, "8.1.1", "GCS", "in_progress")

    before = progress_of(client, target)
    assert target_counts(before) == {"UAV": (1, 2, 0), "GCS": (0, 2, 1)}
    assert chapter_counts(before) == {"6": (1, 2, 0), "8.1": (0, 1, 1)}

    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["8.1"],
            "values": {},
        },
    )
    assert saved.status_code == 200, saved.text

    after = progress_of(client, target)
    assert [row["chapter_id"] for row in after["chapters"]] == ["8.1"]
    assert target_counts(after) == {"UAV": (0, 0, 0), "GCS": (0, 1, 1)}
    assert chapter_counts(after) == {"8.1": (0, 1, 1)}
    # The stored chapter 6 work still exists on disk but never leaks in.
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]["status"] == (
        "completed"
    )

    assert_no_percentage(stored)
    for row in after["targets"] + after["chapters"]:
        assert set(row) <= {"target", "chapter_id", "name", "completed", "total", "in_progress"}


def assert_no_percentage(payload: Any) -> None:
    """Fail when any dictionary anywhere holds a saved percentage or ratio."""
    if isinstance(payload, dict):
        for key, value in payload.items():
            lowered = key.lower()
            assert "percent" not in lowered
            assert "progress" not in lowered
            assert "pct" not in lowered
            assert_no_percentage(value)
    elif isinstance(payload, list):
        for value in payload:
            assert_no_percentage(value)


def test_workspace_schema_exposes_the_progress_projection() -> None:
    schema = create_app().openapi()

    overview = schema["components"]["schemas"]["InspectionProgressOverview"]
    assert set(overview["properties"]) == {"targets", "chapters"}
    assert set(schema["components"]["schemas"]["InspectionTargetProgress"]["properties"]) == {
        "target",
        "completed",
        "total",
        "in_progress",
    }
    workspace = schema["components"]["schemas"]["InspectionWorkspaceResponse"]
    assert "progress" in workspace["required"]
