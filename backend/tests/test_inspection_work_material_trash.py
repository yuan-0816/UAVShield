"""Material trash, restore, purge, and cross-target copy (ticket 16)."""

import json
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work_materials import PNG_BYTES, prepare_project, upload

TODAY = datetime.now().strftime("%Y-%m-%d")


def material_list(
    client: TestClient,
    project: Path,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    return client.get(
        "/api/inspection-work/materials",
        params={"path": str(project), "test_item_id": test_item_id, "target": target},
    )


def trash_list(
    client: TestClient,
    project: Path,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    return client.get(
        "/api/inspection-work/materials/trash",
        params={"path": str(project), "test_item_id": test_item_id, "target": target},
    )


def delete_material(
    client: TestClient,
    project: Path,
    material_id: str,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    return client.post(
        "/api/inspection-work/materials/delete",
        json={
            "path": str(project),
            "test_item_id": test_item_id,
            "target": target,
            "material_id": material_id,
        },
    )


def stored_materials(project: Path) -> dict[str, Any]:
    document = json.loads((project / "project.json").read_text(encoding="utf-8"))
    return document.get("inspection_work", {}).get("materials", {})


def trash_dir(project: Path, test_item_id: str, target: str, kind: str) -> Path:
    return project / "inspection-materials" / test_item_id / target / "trash" / TODAY / kind


def test_delete_moves_file_and_metadata_into_target_trash(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "證據.png", PNG_BYTES, "image/png")
    material_id = created.json()["material_id"]

    response = delete_material(client, project, material_id)

    assert response.status_code == 200, response.text
    entry = response.json()
    assert entry["material_id"] == material_id
    assert entry["kind"] == "photo"
    assert entry["display_name"] == "照片_001"
    assert entry["original_filename"] == "證據.png"
    assert entry["deleted_date"] == TODAY
    assert entry["deleted_at"].startswith(TODAY)
    assert entry["size_bytes"] == len(PNG_BYTES)

    recycled = list(trash_dir(project, "6.1.1", "UAV", "photos").iterdir())
    assert [path.name for path in recycled] == ["證據.png"]
    assert recycled[0].read_bytes() == PNG_BYTES
    photos = project / "inspection-materials" / "6.1.1" / "UAV" / "photos"
    assert list(photos.iterdir()) == []

    buckets = stored_materials(project)["6.1.1"]["UAV"]
    assert material_id not in buckets["photos"]
    record = buckets["trash"][material_id]
    assert record["display_name"] == "照片_001"
    assert record["original_filename"] == "證據.png"
    assert record["stored_filename"] == "證據.png"
    assert record["original_relative_path"] == (
        f"inspection-materials/6.1.1/UAV/photos/{material_id}.png"
    )
    assert record["relative_path"] == (
        f"inspection-materials/6.1.1/UAV/trash/{TODAY}/photos/證據.png"
    )
    assert record["deleted_date"] == TODAY

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    assert listed.json()["photos"] == []

    recycled_list = trash_list(client, project)
    assert recycled_list.status_code == 200, recycled_list.text
    items = recycled_list.json()["items"]
    assert [item["material_id"] for item in items] == [material_id]
    assert items[0]["original_filename"] == "證據.png"
