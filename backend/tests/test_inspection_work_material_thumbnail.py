"""Canvas thumbnails generated when a new photo is uploaded (ticket 03).

The public seam is HTTP: upload, content variants and scan. Tests never build
derived file names themselves, so the derived layout stays an implementation
detail.
"""

from __future__ import annotations

import io
import shutil
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from PIL import Image

from derivative_wait import wait_for_derived_files
from test_inspection_work_materials import JPEG_BYTES, prepare_project, upload

PHOTOS_RELATIVE = Path("inspection-materials") / "6.1.1" / "UAV" / "photos"


def encoded_image(
    size: tuple[int, int] = (1600, 900),
    image_format: str = "JPEG",
    orientation: int | None = None,
) -> bytes:
    image = Image.new("RGB", size, (120, 30, 200))
    buffer = io.BytesIO()
    if orientation is None:
        image.save(buffer, format=image_format)
    else:
        exif = Image.Exif()
        exif[274] = orientation
        image.save(buffer, format=image_format, exif=exif.tobytes())
    return buffer.getvalue()


def content(
    client: TestClient,
    project: Path,
    material_id: str,
    variant: str | None = None,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    params = {
        "path": str(project),
        "test_item_id": test_item_id,
        "target": target,
        "material_id": material_id,
    }
    if variant is not None:
        params["variant"] = variant
    return client.get("/api/inspection-work/materials/content", params=params)


def scan(client: TestClient, project: Path) -> Any:
    return client.post(
        "/api/inspection-work/materials/scan",
        json={"path": str(project), "test_item_id": "6.1.1", "target": "UAV"},
    )


def test_upload_generates_a_480px_long_edge_webp_thumbnail(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    original = encoded_image((1600, 900))

    created = upload(client, project, "手機照片.jpg", original, "image/jpeg")

    assert created.status_code == 200, created.text
    material_id = created.json()["material_id"]

    original_response = content(client, project, material_id)
    assert original_response.status_code == 200, original_response.text
    assert original_response.content == original
    assert original_response.headers["content-type"].startswith("image/jpeg")

    thumbnail = content(client, project, material_id, "thumb")
    assert thumbnail.status_code == 200, thumbnail.text
    assert thumbnail.headers["content-type"].startswith("image/webp")
    with Image.open(io.BytesIO(thumbnail.content)) as image:
        assert image.format == "WEBP"
        assert image.size == (480, 270)
    assert len(thumbnail.content) < len(original)


def test_thumbnail_applies_the_exif_orientation(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    # Orientation 6 means "rotate 90 CW to display"; the stored pixels are
    # landscape but the photo must be shown and thumbnailed as portrait.
    original = encoded_image((1600, 900), orientation=6)

    created = upload(client, project, "旋轉過的手機照片.jpg", original, "image/jpeg")

    assert created.status_code == 200, created.text
    thumbnail = content(client, project, created.json()["material_id"], "thumb")
    assert thumbnail.status_code == 200, thumbnail.text
    with Image.open(io.BytesIO(thumbnail.content)) as image:
        assert image.size == (270, 480)


def test_derived_thumbnail_is_not_picked_up_by_a_material_scan(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "證據.png", encoded_image((800, 600), "PNG"), "image/png")
    assert created.status_code == 200, created.text

    derived = project / PHOTOS_RELATIVE / ".derived"
    wait_for_derived_files(derived)
    (derived / "外部寫入.png").write_bytes(encoded_image((40, 30), "PNG"))

    scanned = scan(client, project)

    assert scanned.status_code == 200, scanned.text
    body = scanned.json()
    assert [entry["material_id"] for entry in body["photos"]] == [created.json()["material_id"]]
    assert body["files"] == []


def test_upload_succeeds_and_thumb_falls_back_when_processing_fails(
    tmp_path: Path, monkeypatch: Any
) -> None:
    import uavshield.image_pipeline as image_pipeline

    client, project = prepare_project(tmp_path)
    original = encoded_image((1600, 900))

    def fail(_: Path) -> None:
        raise OSError("image processing unavailable")

    monkeypatch.setattr(image_pipeline, "generate_thumbnail", fail)

    created = upload(client, project, "照片.jpg", original, "image/jpeg")

    assert created.status_code == 200, created.text
    material_id = created.json()["material_id"]
    thumbnail = content(client, project, material_id, "thumb")
    assert thumbnail.status_code == 200, thumbnail.text
    assert thumbnail.content == original
    assert thumbnail.headers["content-type"].startswith("image/jpeg")


def test_missing_thumbnail_is_regenerated_and_corrupt_original_falls_back(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    original = encoded_image((1200, 800))
    created = upload(client, project, "照片.jpg", original, "image/jpeg")
    material_id = created.json()["material_id"]

    derived = project / PHOTOS_RELATIVE / ".derived"
    wait_for_derived_files(derived)
    shutil.rmtree(derived)

    regenerated = content(client, project, material_id, "thumb")
    assert regenerated.status_code == 200, regenerated.text
    assert regenerated.headers["content-type"].startswith("image/webp")
    with Image.open(io.BytesIO(regenerated.content)) as image:
        assert image.size == (480, 320)

    unreadable = upload(client, project, "壞檔.jpg", JPEG_BYTES, "image/jpeg")
    assert unreadable.status_code == 200, unreadable.text
    fallback = content(client, project, unreadable.json()["material_id"], "thumb")
    assert fallback.status_code == 200, fallback.text
    assert fallback.content == JPEG_BYTES
    assert fallback.headers["content-type"].startswith("image/jpeg")
