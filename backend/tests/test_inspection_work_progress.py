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
