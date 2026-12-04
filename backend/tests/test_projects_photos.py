"""Basic project photo management (ticket 13)."""

import base64
import json
import struct
import zlib
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from uavshield.main import create_app


def make_png() -> bytes:
    def chunk(kind: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload))
            + kind
            + payload
            + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    raw = b"\x00\xff\x00\x00"
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def make_jpeg() -> bytes:
    return (
        b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
        + b"\x00" * 64
        + b"\xff\xd9"
    )


def make_png_header_only(width: int, height: int) -> bytes:
    """A PNG whose pixel data is absent: only the IHDR tells the dimensions."""

    def chunk(kind: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload))
            + kind
            + payload
            + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IEND", b"")


def photo_group_payload() -> dict[str, Any]:
    return {
        "id": "photos",
        "display_name": "照片",
        "fields": [
            {
                "id": "uav.photos",
                "display_name": "UAV 照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "uav.front",
                        "display_name": "UAV 正面含機身",
                        "requirement": "required_before_report",
                    }
                ],
            },
            {
                "id": "gcs.photos",
                "display_name": "GCS 照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "gcs.front",
                        "display_name": "GCS 正面含設備",
                        "requirement": "required_before_report",
                    }
                ],
            },
            {
                "id": "environment.photos",
                "display_name": "環境照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "environment.overview",
                        "display_name": "檢測環境總覽",
                        "requirement": "required_before_report",
                    }
                ],
            },
        ],
    }


def seed_catalog(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "委託單位",
                        "field_type": "single_line_text",
                        "requirement": "optional",
                    },
                ],
            },
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=payload)
    assert response.status_code == 200


def seed_active_standard(client: TestClient) -> dict[str, Any]:
    created = client.post("/api/standards").json()
    put = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={
            "name": "無人機資安規範",
            "standard_id": "uav-security",
            "version": "1.0",
            "release_date": "2026-01-15",
            "doc_moda_no": "數位韌性字第1155000517號",
            "doc_motc_no": "交航字第11500099111號",
            "chapters": [
                {
                    "chapter_id": "6",
                    "name": "無人機系統",
                    "test_items": [
                        {
                            "test_item_id": "6.1.1",
                            "name": "測項",
                            "targets": ["UAV"],
                            "purpose": "目的",
                            "method": "方法",
                            "criteria": ["條件"],
                            "criteria_logic": "AND",
                        }
                    ],
                },
            ],
        },
    )
    assert put.status_code == 200
    activated = client.post(f"/api/standards/{created['standard_version_id']}/activate")
    assert activated.status_code == 200
    return activated.json()


def make_client(tmp_path: Path) -> tuple[TestClient, Path]:
    data_dir = tmp_path / "shared-data"
    parent = tmp_path / "projects-parent"
    parent.mkdir(exist_ok=True)
    return TestClient(create_app(data_dir=data_dir)), parent


def create_project(client: TestClient, parent: Path, standard_id: str) -> dict[str, Any]:
    response = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard_id,
            "chapter_ids": ["6"],
            "values": {},
        },
    )
    assert response.status_code == 201
    return response.json()


def stage(
    client: TestClient,
    target: Path,
    slot_id: str,
    content: bytes,
    filename: str,
) -> Any:
    return client.post(
        "/api/projects/photos/stage",
        json={
            "path": str(target),
            "slot_id": slot_id,
            "file_name": filename,
            "content_base64": base64.b64encode(content).decode("ascii"),
        },
    )


def test_open_returns_empty_photos_map(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    response = client.post("/api/projects/open", json={"path": str(target)})

    assert response.status_code == 200
    assert response.json()["photos"] == {
        "uav.photos": {},
        "gcs.photos": {},
        "environment.photos": {},
    }


def test_stage_photo_reports_metadata_and_stays_temporary(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    content = make_png()

    response = stage(client, target, "uav.front", content, "front.png")

    assert response.status_code == 201
    body = response.json()
    assert body["slot_id"] == "uav.front"
    assert body["group_id"] == "uav.photos"
    assert body["file_name"] == "front.png"
    assert body["content_type"] == "image/png"
    assert body["size"] == len(content)
    assert body["staged_id"]
    staged_files = list((target / ".pending-photos").glob("*"))
    assert len(staged_files) == 1

    reopened = client.post("/api/projects/open", json={"path": str(target)})
    assert reopened.json()["photos"] == {
        "uav.photos": {},
        "gcs.photos": {},
        "environment.photos": {},
    }


def test_stage_rejects_non_image_and_bad_magic(tmp_path: Path) -> None:
    """Magic-bytes check is security hardening, not a spec contract.

    Suffix alone never decides the type; JPEG/PNG magic must also match so a
    misnamed file cannot enter the save transaction.
    """
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    text_response = stage(client, target, "uav.front", b"not an image", "note.txt")
    assert text_response.status_code == 422
    assert text_response.json()["code"] == "photo_type_invalid"

    fake_png = stage(client, target, "uav.front", make_jpeg(), "fake.png")
    assert fake_png.status_code == 422
    assert fake_png.json()["code"] == "photo_type_invalid"


def test_photo_size_cap_is_hardening_and_normal_fixture_passes(tmp_path: Path) -> None:
    """20MB cap is security hardening, not a spec contract.

    Normal fixtures are far below the cap; if a legitimate fixture ever hits
    the ceiling, widen the limit rather than deleting the check.
    """
    from uavshield.projects import photos as photos_module
    from uavshield.projects import service as service_module

    assert photos_module.MAX_PHOTO_BYTES == 20 * 1024 * 1024
    assert service_module.MAX_PHOTO_BYTES == photos_module.MAX_PHOTO_BYTES

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    ok = stage(client, target, "uav.front", make_png(), "front.png")
    assert ok.status_code == 201

    real_max = service_module.MAX_PHOTO_BYTES
    service_module.MAX_PHOTO_BYTES = 10  # type: ignore[assignment]
    try:
        too_large = stage(client, target, "uav.front", make_png(), "front.png")
    finally:
        service_module.MAX_PHOTO_BYTES = real_max  # type: ignore[assignment]
    assert too_large.status_code == 422
    assert too_large.json()["code"] == "photo_too_large"


def test_photo_dimension_cap_is_checked_from_the_header_and_leaves_no_staged_file(
    tmp_path: Path,
) -> None:
    """The 12000px long edge cap applies to project photos too (ticket 05)."""
    from uavshield.projects import photos as photos_module

    assert photos_module.MAX_PHOTO_BYTES == 20 * 1024 * 1024
    assert photos_module.MAX_PHOTO_LONG_EDGE == 12000

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    oversized = make_png_header_only(12001, 10)
    rejected = stage(client, target, "uav.front", oversized, "too-wide.png")

    assert rejected.status_code == 422
    body = rejected.json()
    assert body["code"] == "photo_dimensions_too_large"
    assert body["message_key"] == "errors.photos.dimensionsTooLarge"
    staging = target / ".pending-photos"
    assert not staging.exists() or list(staging.iterdir()) == []


def test_stage_rejects_unknown_and_inactive_slot(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    unknown = stage(client, target, "uav.unknown", make_png(), "front.png")
    assert unknown.status_code == 422
    assert unknown.json()["code"] == "photo_slot_unknown"

    payload = dict(seed_payload_with_inactive_slot())
    saved = client.put("/api/project-information/catalog", json=payload)
    assert saved.status_code == 200

    inactive = stage(client, target, "uav.front", make_png(), "front.png")
    assert inactive.status_code == 422
    assert inactive.json()["code"] == "photo_slot_inactive"


def seed_payload_with_inactive_slot() -> dict[str, Any]:
    group = photo_group_payload()
    for field in group["fields"]:
        if field["id"] == "uav.photos":
            field["photo_slots"].append(
                {
                    "id": "uav.side",
                    "display_name": "UAV 側面含機身",
                    "requirement": "required_before_report",
                }
            )
            for slot in field["photo_slots"]:
                if slot["id"] == "uav.front":
                    slot["is_active"] = False
    return {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "委託單位",
                        "field_type": "single_line_text",
                        "requirement": "optional",
                    },
                ],
            },
            group,
        ]
    }


def test_save_replace_promotes_staged_and_trashes_original(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    first = stage(client, target, "uav.front", make_png(), "first.png").json()
    saved_once = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {"uav.front": {"action": "replace", "staged_id": first["staged_id"]}},
        },
    )
    assert saved_once.status_code == 200
    photos_once = saved_once.json()["photos"]
    assert photos_once["uav.photos"]["uav.front"] == "uav.front.png"
    assert (target / "project-information" / "UAV" / "uav.front.png").is_file()
    assert not (target / ".pending-photos").exists()

    second = stage(client, target, "uav.front", make_jpeg(), "second.jpg").json()
    saved_twice = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {"uav.front": {"action": "replace", "staged_id": second["staged_id"]}},
        },
    )
    assert saved_twice.status_code == 200
    photos_twice = saved_twice.json()["photos"]
    assert photos_twice["uav.photos"]["uav.front"] == "uav.front.jpg"
    assert (target / "project-information" / "UAV" / "uav.front.jpg").is_file()
    trash_files = list((target / "trash" / "project-information" / "UAV").iterdir())
    assert len(trash_files) == 1
    assert "uav.front" in trash_files[0].name
    assert trash_files[0].suffix == ".png"


def test_save_remove_moves_original_to_trash_and_keeps_values(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    staged = stage(client, target, "gcs.front", make_png(), "gcs.png").json()
    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {"gcs.front": {"action": "replace", "staged_id": staged["staged_id"]}},
        },
    )
    assert saved.status_code == 200

    removed = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "改名專案",
            "chapter_ids": ["6"],
            "values": {"client.name": "委託單位"},
            "photo_changes": {"gcs.front": {"action": "remove"}},
        },
    )
    assert removed.status_code == 200
    body = removed.json()
    assert body["photos"]["gcs.photos"] == {}
    assert body["values"] == {"client.name": "委託單位"}
    trash_files = list((target / "trash" / "project-information" / "GCS").iterdir())
    assert len(trash_files) == 1
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["photos"]["gcs.photos"] == {}
    assert stored["name"] == "改名專案"


def test_save_photo_failure_rolls_back_and_keeps_staged_for_retry(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    staged = stage(client, target, "uav.front", make_png(), "first.png").json()
    first_save = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {"uav.front": {"action": "replace", "staged_id": staged["staged_id"]}},
        },
    )
    assert first_save.status_code == 200
    original_bytes = (target / "project-information" / "UAV" / "uav.front.png").read_bytes()

    retry_staged = stage(client, target, "uav.front", make_jpeg(), "retry.jpg").json()

    import uavshield.projects.service as service_module

    real_copy = service_module.shutil.copy2

    def failing_copy(*args: Any, **kwargs: Any) -> Any:
        raise OSError("disk is full")

    service_module.shutil.copy2 = failing_copy  # type: ignore[method-assign]
    try:
        failed = client.put(
            "/api/projects/save",
            json={
                "path": str(target),
                "name": "改名專案",
                "chapter_ids": ["6"],
                "values": {},
                "photo_changes": {
                    "uav.front": {"action": "replace", "staged_id": retry_staged["staged_id"]}
                },
            },
        )
    finally:
        service_module.shutil.copy2 = real_copy  # type: ignore[method-assign]

    assert failed.status_code == 500
    assert failed.json()["code"] == "project_write_failed"
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["photos"]["uav.photos"] == {"uav.front": "uav.front.png"}
    assert stored["name"] == "測試專案"
    assert (target / "project-information" / "UAV" / "uav.front.png").read_bytes() == original_bytes
    assert list((target / "trash" / "project-information" / "UAV").iterdir()) == []
    assert (target / ".pending-photos" / f"{retry_staged['staged_id']}.jpg").is_file()


def test_discard_removes_only_listed_staged_files(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    first = stage(client, target, "uav.front", make_png(), "first.png").json()
    second = stage(client, target, "gcs.front", make_png(), "second.png").json()

    discarded = client.post(
        "/api/projects/photos/discard",
        json={"path": str(target), "staged_ids": [first["staged_id"]]},
    )

    assert discarded.status_code == 200
    assert discarded.json() == {"deleted": [first["staged_id"]]}
    assert not (target / ".pending-photos" / f"{first['staged_id']}.png").exists()
    assert (target / ".pending-photos" / f"{second['staged_id']}.png").is_file()


def test_photo_content_serves_saved_bytes(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    content = make_png()

    staged = stage(client, target, "uav.front", content, "front.png").json()
    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {"uav.front": {"action": "replace", "staged_id": staged["staged_id"]}},
        },
    )
    assert saved.status_code == 200

    served = client.get(
        "/api/projects/photos/content",
        params={"path": str(target), "slot_id": "uav.front"},
    )

    assert served.status_code == 200
    assert served.headers["content-type"] == "image/png"
    assert served.content == content

    missing = client.get(
        "/api/projects/photos/content",
        params={"path": str(target), "slot_id": "gcs.front"},
    )
    assert missing.status_code == 404
    assert missing.json()["code"] == "photo_not_found"
