"""Target material area and single-file upload (ticket 14)."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work import (
    create_project,
    make_client,
    seed_active_standard,
    seed_catalog,
)

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"ticket14-fake-png-body"
JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"ticket14-fake-jpeg-body"


def prepare_project(tmp_path: Path) -> tuple[TestClient, Path]:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    return client, Path(created["path"])


def upload(
    client: TestClient,
    project: Path,
    file_name: str,
    content: bytes,
    content_type: str,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    return client.post(
        "/api/inspection-work/materials/upload",
        data={"path": str(project), "test_item_id": test_item_id, "target": target},
        files={"file": (file_name, content, content_type)},
    )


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


def stored_materials(project: Path) -> dict[str, Any]:
    import json

    document = json.loads((project / "project.json").read_text(encoding="utf-8"))
    return document.get("inspection_work", {}).get("materials", {})


def test_upload_photo_creates_target_folder_metadata_and_list_entry(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)

    response = upload(client, project, "截圖.png", PNG_BYTES, "image/png")

    assert response.status_code == 201, response.text
    record = response.json()
    material_id = record["material_id"]
    assert len(material_id) == 32
    assert record["kind"] == "photo"
    assert record["serial"] == 1
    assert record["display_name"] == "照片_001"
    assert record["description"] == ""
    assert record["original_filename"] == "截圖.png"
    assert record["size_bytes"] == len(PNG_BYTES)
    assert record["content_type"] == "image/png"
    assert record["presence"] == "normal"
    assert record["used"] is False

    photos_dir = project / "inspection-materials" / "6.1.1" / "UAV" / "photos"
    stored = photos_dir / f"{material_id}.png"
    assert stored.read_bytes() == PNG_BYTES
    pending = project / "inspection-materials" / "6.1.1" / "UAV" / ".pending"
    assert not pending.exists() or list(pending.iterdir()) == []

    materials = stored_materials(project)
    metadata = materials["6.1.1"]["UAV"]["photos"][material_id]
    assert metadata["serial"] == 1
    assert metadata["display_name"] == "照片_001"
    assert metadata["original_filename"] == "截圖.png"
    assert metadata["stored_filename"] == f"{material_id}.png"
    assert metadata["relative_path"] == (f"inspection-materials/6.1.1/UAV/photos/{material_id}.png")
    assert metadata["size_bytes"] == len(PNG_BYTES)
    assert metadata["content_type"] == "image/png"
    assert metadata["usage_ids"] == []

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    body = listed.json()
    assert body["test_item_id"] == "6.1.1"
    assert body["target"] == "UAV"
    assert [photo["material_id"] for photo in body["photos"]] == [material_id]
    assert body["photos"][0]["used"] is False
    assert body["files"] == []
