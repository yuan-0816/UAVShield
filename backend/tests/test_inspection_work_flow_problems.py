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
