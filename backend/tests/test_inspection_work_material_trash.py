"""Material trash, restore, purge, and cross-target copy (ticket 16)."""

import json
import re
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


def test_same_day_same_name_delete_renames_only_the_new_entry(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    first = upload(client, project, "證據.png", PNG_BYTES, "image/png").json()
    second_bytes = PNG_BYTES + b"second-copy"
    second = upload(client, project, "證據.png", second_bytes, "image/png").json()

    assert delete_material(client, project, first["material_id"]).status_code == 200
    assert delete_material(client, project, second["material_id"]).status_code == 200

    date_roots = list((project / "inspection-materials" / "6.1.1" / "UAV" / "trash").iterdir())
    assert [path.name for path in date_roots] == [TODAY]

    folder = trash_dir(project, "6.1.1", "UAV", "photos")
    names = sorted(path.name for path in folder.iterdir())
    assert len(names) == 2
    assert "證據.png" in names
    renamed = next(name for name in names if name != "證據.png")
    assert re.fullmatch(r"證據_\d{8}-\d{6}-[0-9a-f]{8}\.png", renamed) is not None

    # The existing trash entry keeps its name and content; only the new file moved in.
    assert (folder / "證據.png").read_bytes() == PNG_BYTES
    assert (folder / renamed).read_bytes() == second_bytes

    buckets = stored_materials(project)["6.1.1"]["UAV"]["trash"]
    entries = sorted(record["stored_filename"] for record in buckets.values())
    assert entries == sorted(["證據.png", renamed])
    originals = sorted(record["original_filename"] for record in buckets.values())
    assert originals == ["證據.png", "證據.png"]


def test_trash_is_never_shared_between_targets_or_test_items(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    item_uav = upload(
        client, project, "a.png", PNG_BYTES, "image/png", test_item_id="6.1.2", target="UAV"
    ).json()
    upload(client, project, "b.png", PNG_BYTES, "image/png", test_item_id="6.1.2", target="GCS")
    other_item = upload(
        client, project, "c.png", PNG_BYTES, "image/png", test_item_id="6.1.1", target="UAV"
    )
    assert other_item.status_code == 201, other_item.text

    assert (
        delete_material(
            client, project, item_uav["material_id"], test_item_id="6.1.2", target="UAV"
        ).status_code
        == 200
    )

    def ids(test_item_id: str, target: str) -> list[str]:
        response = trash_list(client, project, test_item_id, target)
        assert response.status_code == 200, response.text
        return [item["material_id"] for item in response.json()["items"]]

    assert ids("6.1.2", "UAV") == [item_uav["material_id"]]
    assert ids("6.1.2", "GCS") == []
    assert ids("6.1.1", "UAV") == []

    materials_root = project / "inspection-materials"
    assert (materials_root / "6.1.2" / "UAV" / "trash").is_dir()
    assert not (materials_root / "6.1.2" / "GCS" / "trash").exists()
    assert not (materials_root / "6.1.1" / "UAV" / "trash").exists()


def test_referenced_photo_deletion_is_blocked_with_every_usage(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "證據.png", PNG_BYTES, "image/png")
    material_id = created.json()["material_id"]

    document = json.loads((project / "project.json").read_text(encoding="utf-8"))
    record = document["inspection_work"]["materials"]["6.1.1"]["UAV"]["photos"][material_id]
    record["usage_ids"] = ["figure-group-1", "figure-group-2"]
    (project / "project.json").write_text(
        json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    response = delete_material(client, project, material_id)

    assert response.status_code == 409, response.text
    payload = response.json()
    assert payload["code"] == "material_in_use"
    assert payload["message_key"] == "errors.inspectionWork.materialInUse"
    assert payload["field_path"] == "material_id"
    assert [issue["params"]["location"] for issue in payload["issues"]] == [
        "figure-group-1",
        "figure-group-2",
    ]
    assert "figure-group-1" in payload["params"]["usages"]
    assert "figure-group-2" in payload["params"]["usages"]

    photos = project / "inspection-materials" / "6.1.1" / "UAV" / "photos"
    assert [path.name for path in photos.iterdir()] == [f"{material_id}.png"]
    materials_root = project / "inspection-materials" / "6.1.1" / "UAV"
    assert not (materials_root / "trash").exists()

    buckets = stored_materials(project)["6.1.1"]["UAV"]
    assert material_id in buckets["photos"]
    assert buckets["trash"] == {}
    assert trash_list(client, project).json()["items"] == []


def test_restore_renames_on_conflict_and_returns_an_unused_material(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "證據.png", PNG_BYTES, "image/png").json()
    material_id = created["material_id"]
    assert delete_material(client, project, material_id).status_code == 200

    photos = project / "inspection-materials" / "6.1.1" / "UAV" / "photos"
    photos.mkdir(parents=True, exist_ok=True)
    existing_bytes = b"already-restored-content"
    (photos / "證據.png").write_bytes(existing_bytes)
    scanned = client.post(
        "/api/inspection-work/materials/scan",
        json={"path": str(project), "test_item_id": "6.1.1", "target": "UAV"},
    )
    assert scanned.status_code == 200, scanned.text

    response = client.post(
        "/api/inspection-work/materials/restore",
        json={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": material_id,
        },
    )

    assert response.status_code == 200, response.text
    record = response.json()
    assert record["material_id"] == material_id
    assert record["display_name"] == "照片_001"
    assert record["original_filename"] == "證據.png"
    assert record["used"] is False

    # The conflicting file is untouched; the restored file gets a numbered name.
    assert (photos / "證據.png").read_bytes() == existing_bytes
    assert (photos / "證據_1.png").read_bytes() == PNG_BYTES

    buckets = stored_materials(project)["6.1.1"]["UAV"]
    assert material_id not in buckets["trash"]
    restored = buckets["photos"][material_id]
    assert restored["stored_filename"] == "證據_1.png"
    assert restored["relative_path"] == ("inspection-materials/6.1.1/UAV/photos/證據_1.png")
    assert restored["original_filename"] == "證據.png"
    assert restored["usage_ids"] == []
    assert restored["presence"] == "normal"

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    body = listed.json()
    assert material_id in [photo["material_id"] for photo in body["photos"]]
    assert [photo["used"] for photo in body["photos"] if photo["material_id"] == material_id] == [
        False
    ]
    assert trash_list(client, project).json()["items"] == []
