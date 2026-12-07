"""Target material area and single-file upload (ticket 14)."""

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from test_inspection_work import (
    create_project,
    make_client,
    seed_active_standard,
    seed_catalog,
)
from uavshield.main import create_app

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


def test_generic_files_enter_file_room_without_extension_allow_list(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)

    first = upload(
        client, project, "封包.pcap", b"\xd4\xc3\xb2\xa1raw-bytes", "application/octet-stream"
    )
    second = upload(
        client, project, "工具.exe", b"MZ\x90\x00 executable", "application/x-msdownload"
    )

    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    first_record = first.json()
    second_record = second.json()
    assert first_record["kind"] == "file"
    assert first_record["serial"] == 1
    assert first_record["display_name"] == "檔案_001"
    assert first_record["content_type"] == "application/octet-stream"
    assert second_record["serial"] == 2
    assert second_record["display_name"] == "檔案_002"

    files_dir = project / "inspection-materials" / "6.1.1" / "UAV" / "files"
    assert (files_dir / f"{first_record['material_id']}.pcap").read_bytes() == (
        b"\xd4\xc3\xb2\xa1raw-bytes"
    )
    assert (files_dir / f"{second_record['material_id']}.exe").read_bytes() == (
        b"MZ\x90\x00 executable"
    )
    assert not (project / "inspection-materials" / "6.1.1" / "UAV" / "photos").exists()

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    body = listed.json()
    assert body["photos"] == []
    assert [entry["display_name"] for entry in body["files"]] == [
        "檔案_001",
        "檔案_002",
    ]
    assert [entry["original_filename"] for entry in body["files"]] == [
        "封包.pcap",
        "工具.exe",
    ]

    materials = stored_materials(project)
    file_metadata = materials["6.1.1"]["UAV"]["files"][first_record["material_id"]]
    assert file_metadata["stored_filename"] == f"{first_record['material_id']}.pcap"
    assert file_metadata["content_type"] == "application/octet-stream"


def test_image_like_upload_with_invalid_content_is_reported_not_diverted(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)

    by_extension = upload(client, project, "壞掉的照片.jpg", b"not-an-image", "image/jpeg")
    by_content_type = upload(client, project, "沒有副檔名", b"still not an image", "image/png")

    for response in (by_extension, by_content_type):
        assert response.status_code == 422, response.text
        payload = response.json()
        assert payload["code"] == "material_image_content_invalid"
        assert payload["message_key"] == "errors.inspectionWork.imageContentInvalid"
        assert payload["field_path"] == "file"

    materials_root = project / "inspection-materials" / "6.1.1" / "UAV"
    photos = materials_root / "photos"
    files = materials_root / "files"
    assert not photos.exists() or list(photos.iterdir()) == []
    assert not files.exists() or list(files.iterdir()) == []
    pending = materials_root / ".pending"
    assert not pending.exists() or list(pending.iterdir()) == []
    assert stored_materials(project) == {}

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    assert listed.json()["photos"] == []
    assert listed.json()["files"] == []


def test_classification_uses_content_not_extension(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)

    cases = [
        ("資料.bin", PNG_BYTES, "application/octet-stream"),
        ("相片.jpg", JPEG_BYTES, "image/jpeg"),
        ("動圖.webp", b"RIFF\x1a\x00\x00\x00WEBPVP8 ", "image/webp"),
        ("手機相片.heic", b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00heic", "image/heic"),
        ("相簿.heif", b"\x00\x00\x00\x18ftypmif1\x00\x00\x00\x00heic", "image/heif"),
    ]

    for file_name, content, content_type in cases:
        response = upload(client, project, file_name, content, content_type)
        assert response.status_code == 201, response.text
        record = response.json()
        assert record["kind"] == "photo", file_name

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    photos = listed.json()["photos"]
    assert [photo["serial"] for photo in photos] == [1, 2, 3, 4, 5]
    assert [photo["original_filename"] for photo in photos] == [case[0] for case in cases]
    assert [photo["display_name"] for photo in photos] == [
        f"照片_{serial:03d}" for serial in range(1, 6)
    ]
    assert [photo["content_type"] for photo in photos] == [
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/heic",
        "image/heif",
    ]

    photos_dir = project / "inspection-materials" / "6.1.1" / "UAV" / "photos"
    stored_names = [entry.name for entry in photos_dir.iterdir()]
    assert sorted(name.rsplit(".", 1)[1] for name in stored_names) == [
        "heic",
        "heif",
        "jpg",
        "png",
        "webp",
    ]
    assert not (project / "inspection-materials" / "6.1.1" / "UAV" / "files").exists()


def test_material_folders_are_isolated_per_test_item_and_target(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)

    first = upload(client, project, "a.png", PNG_BYTES, "image/png", test_item_id="6.1.1")
    second = upload(client, project, "b.png", PNG_BYTES, "image/png", test_item_id="6.1.2")
    third = upload(
        client, project, "c.png", PNG_BYTES, "image/png", test_item_id="6.1.2", target="GCS"
    )
    assert [response.status_code for response in (first, second, third)] == [201, 201, 201]

    materials_root = project / "inspection-materials"
    assert (materials_root / "6.1.1" / "UAV" / "photos").is_dir()
    assert (materials_root / "6.1.2" / "UAV" / "photos").is_dir()
    assert (materials_root / "6.1.2" / "GCS" / "photos").is_dir()
    assert not (materials_root / "6.1.1" / "GCS").exists()
    assert not (materials_root / "6.1.1" / "UAV_GCS").exists()
    for folder in (
        materials_root / "6.1.1" / "UAV" / "photos",
        materials_root / "6.1.2" / "UAV" / "photos",
        materials_root / "6.1.2" / "GCS" / "photos",
    ):
        assert len(list(folder.iterdir())) == 1

    listed_uav = material_list(client, project, test_item_id="6.1.2", target="UAV").json()
    listed_gcs = material_list(client, project, test_item_id="6.1.2", target="GCS").json()
    listed_item = material_list(client, project, test_item_id="6.1.1", target="UAV").json()
    assert [photo["material_id"] for photo in listed_uav["photos"]] == [
        second.json()["material_id"]
    ]
    assert [photo["material_id"] for photo in listed_gcs["photos"]] == [third.json()["material_id"]]
    assert [photo["material_id"] for photo in listed_item["photos"]] == [
        first.json()["material_id"]
    ]

    basic_photos = project / "project-information" / "UAV"
    assert list(basic_photos.iterdir()) == []
    assert [entry.name for entry in (project / "trash").iterdir()] == ["project-information"]


def test_description_edit_changes_display_name_without_touching_file_or_id(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "原始檔名.png", PNG_BYTES, "image/png")
    material_id = created.json()["material_id"]
    stored_name = f"{material_id}.png"

    edited = client.patch(
        "/api/inspection-work/materials/description",
        json={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": material_id,
            "description": "  異常   流量畫面  ",
        },
    )
    assert edited.status_code == 200, edited.text
    record = edited.json()
    assert record["material_id"] == material_id
    assert record["serial"] == 1
    assert record["description"] == "異常 流量畫面"
    assert record["display_name"] == "照片_001_異常 流量畫面"
    assert record["original_filename"] == "原始檔名.png"

    photos_dir = project / "inspection-materials" / "6.1.1" / "UAV" / "photos"
    assert [entry.name for entry in photos_dir.iterdir()] == [stored_name]
    assert (photos_dir / stored_name).read_bytes() == PNG_BYTES

    metadata = stored_materials(project)["6.1.1"]["UAV"]["photos"][material_id]
    assert metadata["stored_filename"] == stored_name
    assert metadata["relative_path"] == f"inspection-materials/6.1.1/UAV/photos/{stored_name}"
    assert metadata["serial"] == 1
    assert metadata["display_name"] == "照片_001_異常 流量畫面"

    listed = material_list(client, project).json()
    assert listed["photos"][0]["display_name"] == "照片_001_異常 流量畫面"


def test_description_edit_rejects_oversized_or_unknown_material(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "照片.png", PNG_BYTES, "image/png")
    material_id = created.json()["material_id"]

    oversized = client.patch(
        "/api/inspection-work/materials/description",
        json={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": material_id,
            "description": "字" * 101,
        },
    )
    assert oversized.status_code == 422
    assert oversized.json()["code"] == "material_description_invalid"
    assert oversized.json()["field_path"] == "description"

    unknown = client.patch(
        "/api/inspection-work/materials/description",
        json={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": "f" * 32,
            "description": "查無此素材",
        },
    )
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "material_not_found"

    metadata = stored_materials(project)["6.1.1"]["UAV"]["photos"][material_id]
    assert metadata["description"] == ""
    assert metadata["display_name"] == "照片_001"


def test_material_list_and_content_survive_project_reopen(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    photo = upload(client, project, "證據.png", PNG_BYTES, "image/png").json()
    raw = upload(client, project, "紀錄.txt", b"plain raw data", "text/plain").json()

    photo_content = client.get(
        "/api/inspection-work/materials/content",
        params={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": photo["material_id"],
        },
    )
    assert photo_content.status_code == 200, photo_content.text
    assert photo_content.content == PNG_BYTES
    assert photo_content.headers["content-type"].startswith("image/png")
    assert "inline" in photo_content.headers["content-disposition"]

    file_content = client.get(
        "/api/inspection-work/materials/content",
        params={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": raw["material_id"],
        },
    )
    assert file_content.status_code == 200, file_content.text
    assert file_content.content == b"plain raw data"
    assert "attachment" in file_content.headers["content-disposition"]

    missing = client.get(
        "/api/inspection-work/materials/content",
        params={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": "0" * 32,
        },
    )
    assert missing.status_code == 404
    assert missing.json()["code"] == "material_not_found"

    reopened = TestClient(create_app(data_dir=tmp_path / "shared-data"))
    listed = material_list(reopened, project)
    assert listed.status_code == 200, listed.text
    body = listed.json()
    assert [entry["material_id"] for entry in body["photos"]] == [photo["material_id"]]
    assert [entry["material_id"] for entry in body["files"]] == [raw["material_id"]]
    assert body["photos"][0]["display_name"] == "照片_001"
    assert body["files"][0]["display_name"] == "檔案_001"

    reopened_content = reopened.get(
        "/api/inspection-work/materials/content",
        params={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": photo["material_id"],
        },
    )
    assert reopened_content.status_code == 200, reopened_content.text
    assert reopened_content.content == PNG_BYTES


def test_metadata_write_failure_leaves_no_file_or_temp_residue(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import uavshield.inspection_work.service as inspection_service

    client, project = prepare_project(tmp_path)
    before = (project / "project.json").read_bytes()

    def failing_write(path: Path, payload: Any) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(inspection_service, "write_json", failing_write)

    response = upload(client, project, "證據.png", PNG_BYTES, "image/png")

    assert response.status_code == 500, response.text
    assert response.json()["code"] == "material_write_failed"
    assert (project / "project.json").read_bytes() == before
    assert stored_materials(project) == {}

    materials_root = project / "inspection-materials" / "6.1.1" / "UAV"
    photos = materials_root / "photos"
    files = materials_root / "files"
    assert not photos.exists() or list(photos.iterdir()) == []
    assert not files.exists() or list(files.iterdir()) == []
    pending = materials_root / ".pending"
    assert not pending.exists() or list(pending.iterdir()) == []

    monkeypatch.undo()
    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    assert listed.json()["photos"] == []
    assert listed.json()["files"] == []


def test_large_upload_has_no_fixed_size_cap(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    payload = JPEG_BYTES + b"\x00" * (12 * 1024 * 1024)

    response = upload(client, project, "全景.jpg", payload, "image/jpeg")

    assert response.status_code == 201, response.text
    record = response.json()
    assert record["size_bytes"] == len(payload)
    stored = (
        project
        / "inspection-materials"
        / "6.1.1"
        / "UAV"
        / "photos"
        / f"{record['material_id']}.jpg"
    )
    assert stored.stat().st_size == len(payload)


def test_material_endpoints_are_in_openapi_schema() -> None:
    schema = create_app().openapi()

    list_operation = schema["paths"]["/api/inspection-work/materials"]["get"]
    assert list_operation["operationId"] == "list_materials_api_inspection_work_materials_get"
    upload_paths = schema["paths"]["/api/inspection-work/materials/upload"]["post"]
    assert upload_paths["operationId"] == (
        "upload_material_api_inspection_work_materials_upload_post"
    )
    operations = schema["paths"]["/api/inspection-work/materials/content"]
    assert set(schema["paths"]["/api/inspection-work/materials/description"]) == {"patch"}
    assert set(operations) == {"get"}


def test_upload_rejects_unknown_or_inactive_destination(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)

    unknown = upload(client, project, "a.png", PNG_BYTES, "image/png", test_item_id="9.9.9")
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "inspection_work_not_found"

    illegal = upload(
        client, project, "a.png", PNG_BYTES, "image/png", test_item_id="6.1.1", target="GCS"
    )
    assert illegal.status_code == 404

    switched = client.post(
        "/api/inspection-work/mode",
        json={"path": str(project), "test_item_id": "6.1.2", "mode": "joint"},
    )
    assert switched.status_code == 200, switched.text
    inactive = upload(client, project, "a.png", PNG_BYTES, "image/png", test_item_id="6.1.2")
    assert inactive.status_code == 409
    assert inactive.json()["code"] == "inspection_work_inactive"

    assert not (project / "inspection-materials" / "9.9.9").exists()
    assert not (project / "inspection-materials" / "6.1.1" / "GCS").exists()
    assert not (project / "inspection-materials" / "6.1.2" / "UAV").exists()


def lock_work(project: Path) -> None:
    """Mark the UAV work completed the way the completion command would."""
    import json

    path = project / "project.json"
    document = json.loads(path.read_text(encoding="utf-8"))
    document["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]["status"] = "completed"
    path.write_text(json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8")


def test_material_mutations_are_blocked_once_the_work_is_completed(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    trashed = client.post(
        "/api/inspection-work/materials/delete",
        json={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": upload(client, project, "a.png", PNG_BYTES, "image/png").json()[
                "material_id"
            ],
        },
    )
    assert trashed.status_code == 200, trashed.text
    trashed_id = trashed.json()["material_id"]
    live = upload(client, project, "b.png", PNG_BYTES, "image/png").json()["material_id"]
    lock_work(project)

    def address(**extra: Any) -> dict[str, Any]:
        return {
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            **extra,
        }

    mutations = {
        "upload": lambda: upload(client, project, "c.png", PNG_BYTES, "image/png"),
        "description": lambda: client.patch(
            "/api/inspection-work/materials/description",
            json=address(material_id=live, description="完成後不得改"),
        ),
        "confirm-missing": lambda: client.post(
            "/api/inspection-work/materials/confirm-missing",
            json=address(material_id=live),
        ),
        "delete": lambda: client.post(
            "/api/inspection-work/materials/delete",
            json=address(material_id=live),
        ),
        "copy": lambda: client.post(
            "/api/inspection-work/materials/copy",
            json={
                "path": str(project),
                "test_item_id": "6.1.1",
                "source_target": "UAV",
                "destination_target": "GCS",
                "material_id": live,
            },
        ),
        "restore": lambda: client.post(
            "/api/inspection-work/materials/restore",
            json=address(material_id=trashed_id),
        ),
        "purge": lambda: client.post(
            "/api/inspection-work/materials/purge",
            json=address(material_id=trashed_id, confirm=True),
        ),
    }

    for name, call in mutations.items():
        response = call()
        assert response.status_code == 409, (name, response.text)
        assert response.json()["code"] == "inspection_work_completed", name

    assert material_list(client, project).status_code == 200
    scan = client.post(
        "/api/inspection-work/materials/scan",
        json={"path": str(project), "test_item_id": "6.1.1", "target": "UAV"},
    )
    assert scan.status_code == 200


def test_material_mutations_resume_after_the_work_reopens(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    material_id = upload(client, project, "a.png", PNG_BYTES, "image/png").json()["material_id"]
    lock_work(project)

    blocked = client.post(
        "/api/inspection-work/materials/delete",
        json={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": material_id,
        },
    )
    assert blocked.status_code == 409

    import json

    path = project / "project.json"
    document = json.loads(path.read_text(encoding="utf-8"))
    document["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]["status"] = "in_progress"
    path.write_text(json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8")

    allowed = client.post(
        "/api/inspection-work/materials/delete",
        json={
            "path": str(project),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "material_id": material_id,
        },
    )
    assert allowed.status_code == 200, allowed.text
