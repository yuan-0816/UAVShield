"""First-open thumbnail behavior for projects whose derived files are missing.

A project that predates the thumbnail pipeline has no `.derived` files. The
canvas asks for every preview at once, so the content endpoint must not hold the
project write lock while it decodes and encodes: that serialized the first open
into one thumbnail at a time. These tests drive the service directly so the
concurrency is the service's own, not the HTTP server's thread pool.
"""

from __future__ import annotations

import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from derivative_wait import wait_for_derived_files
from test_inspection_work_material_thumbnail import encoded_image
from test_inspection_work_materials import prepare_project, upload
from uavshield.inspection_work.service import InspectionWorkService
from uavshield.standards.repository import StandardsRepository

PHOTOS_RELATIVE = Path("inspection-materials") / "6.1.1" / "UAV" / "photos"


def service_for(tmp_path: Path) -> InspectionWorkService:
    """The same service the app builds, pointed at this test's data dir."""
    return InspectionWorkService(StandardsRepository(tmp_path / "shared-data"))


def uploaded_photo_ids(client: TestClient, project: Path, count: int) -> list[str]:
    ids: list[str] = []
    for index in range(count):
        created = upload(
            client,
            project,
            f"既有照片-{index}.jpg",
            encoded_image((1200 + index * 40, 800)),
            "image/jpeg",
        )
        assert created.status_code == 201, created.text
        ids.append(created.json()["material_id"])
    return ids


def drop_derived(project: Path, expected: int = 1) -> None:
    """Remove the derived directory once the background pool has filled it."""
    wait_for_derived_files(project / PHOTOS_RELATIVE / ".derived", expected=expected)
    shutil.rmtree(project / PHOTOS_RELATIVE / ".derived")


def test_content_requests_do_not_serialize_thumbnail_generation(
    tmp_path: Path, monkeypatch: Any
) -> None:
    """Every missing thumbnail generates while the others are still running."""
    from uavshield import image_pipeline

    client, project = prepare_project(tmp_path)
    service = service_for(tmp_path)
    material_ids = uploaded_photo_ids(client, project, 6)
    drop_derived(project, len(material_ids))

    calls: list[Path] = []
    calls_lock = threading.Lock()
    barrier = threading.Barrier(len(material_ids), timeout=15)
    original = image_pipeline.generate_thumbnail

    def counted(original_path: Path) -> Path:
        with calls_lock:
            calls.append(original_path)
        # All six requests have to be inside generation at the same time. A
        # project lock held across generation would let only one through and
        # break the barrier.
        barrier.wait()
        return original(original_path)

    monkeypatch.setattr(image_pipeline, "generate_thumbnail", counted)

    def serve(material_id: str) -> Any:
        return service.material_content(str(project), "6.1.1", "UAV", material_id, "thumb")

    with ThreadPoolExecutor(max_workers=len(material_ids)) as pool:
        served = list(pool.map(serve, material_ids))

    assert all(result[0].immutable for result in served)
    assert all(result[0].media_type == "image/webp" for result in served)
    assert len(calls) == len(material_ids)


def test_material_list_prefetches_missing_thumbnails_without_a_content_request(
    tmp_path: Path, monkeypatch: Any
) -> None:
    """Opening the material list starts the work the canvas is about to need."""
    from uavshield import image_pipeline

    client, project = prepare_project(tmp_path)
    material_ids = uploaded_photo_ids(client, project, 5)
    drop_derived(project, len(material_ids))

    generated: list[Path] = []
    generated_lock = threading.Lock()
    original = image_pipeline.generate_thumbnail

    def counted(original_path: Path) -> Path:
        time.sleep(0.05)
        result = original(original_path)
        with generated_lock:
            generated.append(original_path)
        return result

    monkeypatch.setattr(image_pipeline, "generate_thumbnail", counted)

    response = client.get(
        "/api/inspection-work/materials",
        params={"path": str(project), "test_item_id": "6.1.1", "target": "UAV"},
    )
    assert response.status_code == 200, response.text

    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        with generated_lock:
            if len(generated) == len(material_ids):
                break
        time.sleep(0.05)
    with generated_lock:
        assert len(generated) == len(material_ids), "每個缺縮圖的照片都應被預先產生"

    # A second open must not regenerate anything: the prefetch skips fresh files.
    second = client.get(
        "/api/inspection-work/materials",
        params={"path": str(project), "test_item_id": "6.1.1", "target": "UAV"},
    )
    assert second.status_code == 200, second.text
    time.sleep(0.3)
    with generated_lock:
        assert len(generated) == len(material_ids)


def test_concurrent_requests_for_one_photo_generate_one_thumbnail(
    tmp_path: Path, monkeypatch: Any
) -> None:
    """Six simultaneous previews of one photo share a single generation."""
    from uavshield import image_pipeline

    client, project = prepare_project(tmp_path)
    service = service_for(tmp_path)
    material_id = uploaded_photo_ids(client, project, 1)[0]
    drop_derived(project)
    calls: list[Path] = []
    calls_lock = threading.Lock()
    original = image_pipeline.generate_thumbnail

    def counted(original_path: Path) -> Path:
        with calls_lock:
            calls.append(original_path)
        time.sleep(0.2)
        return original(original_path)

    monkeypatch.setattr(image_pipeline, "generate_thumbnail", counted)

    def serve(_: int) -> Any:
        return service.material_content(str(project), "6.1.1", "UAV", material_id, "thumb")

    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(serve, range(6)))

    assert len(calls) == 1
