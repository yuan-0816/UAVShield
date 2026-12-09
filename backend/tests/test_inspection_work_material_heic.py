"""HEIC display copies and upload limits for inspection material (ticket 05).

The public seam is HTTP: upload, content variants, and the material folder.
Tests never assert derived file names, so the derived layout stays internal.
A HEIC upload must stay viewable in a browser through the display copy while
the original file is preserved and still downloadable.
"""

from __future__ import annotations

import io
import shutil
import struct
import zlib
from pathlib import Path
from typing import Any

import pillow_heif
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from derivative_wait import wait_for_derived_files
from test_inspection_work_materials import prepare_project, upload

PHOTOS_RELATIVE = Path("inspection-materials") / "6.1.1" / "UAV" / "photos"
PENDING_RELATIVE = Path("inspection-materials") / "6.1.1" / "UAV" / ".pending"


def encoded_heic(size: tuple[int, int] = (1600, 900)) -> bytes:
    # Encode through pillow-heif directly so the test never registers a global
    # opener that would hide a missing registration in the pipeline itself.
    image = Image.new("RGB", size, (30, 140, 200))
    buffer = io.BytesIO()
    pillow_heif.from_pillow(image).save(  # pyright: ignore[reportUnknownMemberType]
        buffer, quality=80
    )
    return buffer.getvalue()


def png_header_only(size: tuple[int, int] = (12001, 10)) -> bytes:
    """A PNG whose pixel data is absent: only the IHDR tells the dimensions."""

    def chunk(kind: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload))
            + kind
            + payload
            + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", size[0], size[1], 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IEND", b"")


def content(
    client: TestClient,
    project: Path,
    material_id: str,
    variant: str | None = None,
) -> Any:
    params = {
        "path": str(project),
        "test_item_id": "6.1.1",
        "target": "UAV",
        "material_id": material_id,
    }
    if variant is not None:
        params["variant"] = variant
    return client.get("/api/inspection-work/materials/content", params=params)


def stored_originals(project: Path) -> list[Path]:
    directory = project / PHOTOS_RELATIVE
    if not directory.exists():
        return []
    return [entry for entry in directory.iterdir() if entry.is_file()]


def pending_files(project: Path) -> list[Path]:
    pending = project / PENDING_RELATIVE
    if not pending.exists():
        return []
    return list(pending.iterdir())


def test_heic_upload_serves_a_jpeg_display_copy_by_default(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    original = encoded_heic()

    created = upload(client, project, "手機照片.heic", original, "image/heic")

    assert created.status_code == 201, created.text
    material_id = created.json()["material_id"]
    assert created.json()["content_type"] == "image/heic"

    default = content(client, project, material_id)
    assert default.status_code == 200, default.text
    assert default.headers["content-type"].startswith("image/jpeg")
    assert default.content != original
    with Image.open(io.BytesIO(default.content)) as image:
        assert image.format == "JPEG"
        assert image.size == (1600, 900)

    explicit = content(client, project, material_id, "display")
    assert explicit.status_code == 200, explicit.text
    assert explicit.content == default.content
    assert explicit.headers["content-type"].startswith("image/jpeg")

    original_response = content(client, project, material_id, "original")
    assert original_response.status_code == 200, original_response.text
    assert original_response.headers["content-type"].startswith("image/heic")
    assert original_response.content == original

    stored = stored_originals(project)
    assert len(stored) == 1
    assert stored[0].read_bytes() == original


def test_heic_display_copy_caps_the_long_edge_at_6000px(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    original = encoded_heic((6400, 200))

    created = upload(client, project, "全景.heic", original, "image/heic")

    assert created.status_code == 201, created.text
    display = content(client, project, created.json()["material_id"])
    assert display.status_code == 200, display.text
    with Image.open(io.BytesIO(display.content)) as image:
        assert max(image.size) == 6000
    assert content(client, project, created.json()["material_id"], "original").content == original


def test_heic_thumbnail_is_served_for_the_canvas(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    original = encoded_heic()

    created = upload(client, project, "手機照片.heic", original, "image/heic")

    assert created.status_code == 201, created.text
    thumbnail = content(client, project, created.json()["material_id"], "thumb")
    assert thumbnail.status_code == 200, thumbnail.text
    assert thumbnail.headers["content-type"].startswith("image/webp")
    with Image.open(io.BytesIO(thumbnail.content)) as image:
        assert image.format == "WEBP"
        assert image.size == (480, 270)


def test_missing_display_copy_is_regenerated_on_the_next_request(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    original = encoded_heic()
    created = upload(client, project, "手機照片.heic", original, "image/heic")
    assert created.status_code == 201, created.text
    material_id = created.json()["material_id"]

    wait_for_derived_files(project / PHOTOS_RELATIVE / ".derived", "*.display.jpg")
    shutil.rmtree(project / PHOTOS_RELATIVE / ".derived")

    regenerated = content(client, project, material_id)
    assert regenerated.status_code == 200, regenerated.text
    assert regenerated.headers["content-type"].startswith("image/jpeg")
    with Image.open(io.BytesIO(regenerated.content)) as image:
        assert image.size == (1600, 900)
    assert content(client, project, material_id, "original").content == original


def test_upload_rejects_a_file_over_40_megabytes_without_a_partial_file(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    oversized = b"\xff\xd8\xff" + b"\x00" * (40 * 1024 * 1024)

    response = upload(client, project, "過大的照片.jpg", oversized, "image/jpeg")

    assert response.status_code == 413, response.text
    body = response.json()
    assert body["code"] == "material_too_large"
    assert body["message_key"] == "errors.inspectionWork.materialTooLarge"
    assert stored_originals(project) == []
    assert pending_files(project) == []

    from uavshield.inspection_work.material_storage import classification as classification_module

    assert classification_module.MAX_PHOTO_BYTES == 40 * 1024 * 1024
    assert classification_module.MAX_FILE_BYTES == 2 * 1024 * 1024 * 1024


def test_dimension_limit_is_checked_from_the_image_header_only(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    header_only = png_header_only((12001, 10))
    # The fixture cannot be decoded, so accepting it would prove that the
    # check attempted a full decode instead of reading the header.
    with pytest.raises(OSError), Image.open(io.BytesIO(header_only)) as image:
        image.load()

    response = upload(client, project, "超寬.png", header_only, "image/png")

    assert response.status_code == 422, response.text
    body = response.json()
    assert body["code"] == "material_dimensions_too_large"
    assert body["message_key"] == "errors.inspectionWork.materialDimensionsTooLarge"
    assert stored_originals(project) == []
    assert pending_files(project) == []


def test_display_generation_failure_falls_back_to_the_original(
    tmp_path: Path, monkeypatch: Any
) -> None:
    import uavshield.image_pipeline as image_pipeline

    client, project = prepare_project(tmp_path)
    original = encoded_heic()

    def fail(_: Path) -> None:
        raise OSError("image processing unavailable")

    monkeypatch.setattr(image_pipeline, "generate_display_copy", fail)

    created = upload(client, project, "手機照片.heic", original, "image/heic")

    assert created.status_code == 201, created.text
    material_id = created.json()["material_id"]
    fallback = content(client, project, material_id)
    assert fallback.status_code == 200, fallback.text
    assert fallback.content == original
    assert fallback.headers["content-type"].startswith("image/heic")
    assert content(client, project, material_id, "original").content == original
