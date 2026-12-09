"""Existing photos and the material lifecycle keep derivatives consistent (ticket 04).

The public seam is HTTP: upload, content variants, scan, trash actions and
copy. A deleted derived thumbnail is simulated by removing the rebuildable
directory, which is safe because originals are never rewritten.
"""

from __future__ import annotations

import io
import shutil
import threading
import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from PIL import Image

from derivative_wait import wait_for_derived_files
from test_inspection_work_material_thumbnail import encoded_image
from test_inspection_work_materials import prepare_project, upload

PHOTOS_RELATIVE = Path("inspection-materials") / "6.1.1" / "UAV" / "photos"


def derived_dir(project: Path) -> Path:
    return project / PHOTOS_RELATIVE / ".derived"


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


def thumbnail_size(response: Any) -> tuple[int, int]:
    with Image.open(io.BytesIO(response.content)) as image:
        return image.size


def scan(
    client: TestClient, project: Path, test_item_id: str = "6.1.1", target: str = "UAV"
) -> Any:
    return client.post(
        "/api/inspection-work/materials/scan",
        json={"path": str(project), "test_item_id": test_item_id, "target": target},
    )


def thumbnail_file(project: Path, material_id: str) -> Path:
    return derived_dir(project) / f"{material_id}.thumb.webp"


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


def purge_material(
    client: TestClient,
    project: Path,
    material_id: str,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    return client.post(
        "/api/inspection-work/materials/purge",
        json={
            "path": str(project),
            "test_item_id": test_item_id,
            "target": target,
            "material_id": material_id,
            "confirm": True,
        },
    )


def restore_material(
    client: TestClient,
    project: Path,
    material_id: str,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    return client.post(
        "/api/inspection-work/materials/restore",
        json={
            "path": str(project),
            "test_item_id": test_item_id,
            "target": target,
            "material_id": material_id,
        },
    )


def copy_material(
    client: TestClient,
    project: Path,
    material_id: str,
    source_target: str,
    destination_target: str,
    test_item_id: str = "6.1.2",
) -> Any:
    return client.post(
        "/api/inspection-work/materials/copy",
        json={
            "path": str(project),
            "test_item_id": test_item_id,
            "source_target": source_target,
            "destination_target": destination_target,
            "material_id": material_id,
        },
    )


def material_derived_dir(project: Path, test_item_id: str, target: str) -> Path:
    return project / "inspection-materials" / test_item_id / target / "photos" / ".derived"


def material_thumbnail(project: Path, test_item_id: str, target: str, stored_filename: str) -> Path:
    stem = Path(stored_filename).stem
    return material_derived_dir(project, test_item_id, target) / f"{stem}.thumb.webp"


def test_lazily_generated_thumbnails_stay_out_of_the_material_scan(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "既有照片.jpg", encoded_image((1600, 900)), "image/jpeg")
    assert created.status_code == 201, created.text
    material_id = created.json()["material_id"]
    wait_for_derived_files(derived_dir(project))
    shutil.rmtree(derived_dir(project))

    assert content(client, project, material_id, "thumb").status_code == 200
    assert derived_dir(project).is_dir()

    scanned = scan(client, project)

    assert scanned.status_code == 200, scanned.text
    body = scanned.json()
    assert [photo["material_id"] for photo in body["photos"]] == [material_id]
    assert body["files"] == []


def test_existing_photo_gets_a_thumbnail_on_first_request(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    original = encoded_image((1600, 900))
    created = upload(client, project, "既有照片.jpg", original, "image/jpeg")
    assert created.status_code == 201, created.text
    material_id = created.json()["material_id"]

    # An existing project has originals but no rebuildable derivatives.
    wait_for_derived_files(derived_dir(project))
    shutil.rmtree(derived_dir(project))

    response = content(client, project, material_id, "thumb")

    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("image/webp")
    assert thumbnail_size(response) == (480, 270)


def test_failed_lazy_generation_falls_back_and_can_be_retried(
    tmp_path: Path, monkeypatch: Any
) -> None:
    import uavshield.image_pipeline as image_pipeline

    client, project = prepare_project(tmp_path)
    original = encoded_image((1200, 800))
    created = upload(client, project, "照片.jpg", original, "image/jpeg")
    assert created.status_code == 201, created.text
    material_id = created.json()["material_id"]
    wait_for_derived_files(derived_dir(project))
    shutil.rmtree(derived_dir(project))

    def fail(_: Path) -> None:
        raise OSError("image processing unavailable")

    monkeypatch.setattr(image_pipeline, "generate_thumbnail", fail)
    fallback = content(client, project, material_id, "thumb")
    assert fallback.status_code == 200, fallback.text
    assert fallback.content == original
    assert fallback.headers["content-type"].startswith("image/jpeg")

    monkeypatch.undo()
    retried = content(client, project, material_id, "thumb")
    assert retried.status_code == 200, retried.text
    assert retried.headers["content-type"].startswith("image/webp")
    assert thumbnail_size(retried) == (480, 320)


def test_concurrent_thumbnail_requests_generate_only_once(tmp_path: Path, monkeypatch: Any) -> None:
    import uavshield.image_pipeline as image_pipeline

    client, project = prepare_project(tmp_path)
    created = upload(client, project, "併發照片.jpg", encoded_image((1600, 900)), "image/jpeg")
    assert created.status_code == 201, created.text
    material_id = created.json()["material_id"]
    wait_for_derived_files(derived_dir(project))
    shutil.rmtree(derived_dir(project))

    real_generate = image_pipeline.generate_thumbnail
    calls = 0
    calls_lock = threading.Lock()

    def slow_generate(original: Path) -> Path:
        nonlocal calls
        with calls_lock:
            calls += 1
        time.sleep(0.2)
        return real_generate(original)

    monkeypatch.setattr(image_pipeline, "generate_thumbnail", slow_generate)

    responses: list[Any] = []
    responses_lock = threading.Lock()

    def request() -> None:
        response = content(client, project, material_id, "thumb")
        with responses_lock:
            responses.append(response)

    threads = [threading.Thread(target=request) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert len(responses) == 2
    for response in responses:
        assert response.status_code == 200, response.text
        assert response.headers["content-type"].startswith("image/webp")
    assert calls == 1


def test_delete_moves_the_original_and_drops_its_thumbnail(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "證據.jpg", encoded_image((900, 600)), "image/jpeg")
    assert created.status_code == 201, created.text
    material_id = created.json()["material_id"]
    assert content(client, project, material_id, "thumb").status_code == 200
    assert thumbnail_file(project, material_id).is_file()

    deleted = delete_material(client, project, material_id)

    assert deleted.status_code == 200, deleted.text
    assert not thumbnail_file(project, material_id).exists()
    assert content(client, project, material_id, "thumb").status_code == 404


def test_purge_removes_a_leftover_thumbnail_from_an_older_project(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "證據.jpg", encoded_image((900, 600)), "image/jpeg")
    assert created.status_code == 201, created.text
    material_id = created.json()["material_id"]
    assert delete_material(client, project, material_id).status_code == 200

    # A project written before this ticket may still carry an orphaned thumb.
    derived_dir(project).mkdir(parents=True, exist_ok=True)
    thumbnail_file(project, material_id).write_bytes(b"legacy-orphan")

    purged = purge_material(client, project, material_id)

    assert purged.status_code == 200, purged.text
    assert not thumbnail_file(project, material_id).exists()


def test_restore_regenerates_the_thumbnail_for_the_restored_original(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "證據.jpg", encoded_image((1600, 900)), "image/jpeg")
    assert created.status_code == 201, created.text
    material_id = created.json()["material_id"]
    assert content(client, project, material_id, "thumb").status_code == 200
    assert delete_material(client, project, material_id).status_code == 200
    assert not thumbnail_file(project, material_id).exists()

    restored = restore_material(client, project, material_id)

    assert restored.status_code == 200, restored.text
    # No conflicting name, so the restored file uses its original filename.
    assert material_thumbnail(
        project, "6.1.1", "UAV", restored.json()["original_filename"]
    ).is_file()
    thumbnail = content(client, project, material_id, "thumb")
    assert thumbnail.status_code == 200, thumbnail.text
    assert thumbnail.headers["content-type"].startswith("image/webp")
    assert thumbnail_size(thumbnail) == (480, 270)


def test_cross_target_copy_gets_its_own_thumbnail_for_the_copied_original(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    source = upload(
        client,
        project,
        "源圖.jpg",
        encoded_image((1600, 900)),
        "image/jpeg",
        test_item_id="6.1.2",
        target="UAV",
    )
    assert source.status_code == 201, source.text
    source_id = source.json()["material_id"]
    assert content(client, project, source_id, "thumb", "6.1.2", "UAV").status_code == 200

    copied = copy_material(client, project, source_id, "UAV", "GCS")

    assert copied.status_code == 200, copied.text
    copy_id = copied.json()["material_id"]
    assert copy_id != source_id
    assert material_thumbnail(project, "6.1.2", "GCS", copy_id).is_file()
    thumbnail = content(client, project, copy_id, "thumb", "6.1.2", "GCS")
    assert thumbnail.status_code == 200, thumbnail.text
    assert thumbnail.headers["content-type"].startswith("image/webp")
    assert thumbnail_size(thumbnail) == (480, 270)

    # The copy keeps its own derivative after the source material is deleted.
    assert (
        delete_material(client, project, source_id, test_item_id="6.1.2", target="UAV").status_code
        == 200
    )
    still_available = content(client, project, copy_id, "thumb", "6.1.2", "GCS")
    assert still_available.status_code == 200, still_available.text
    assert still_available.headers["content-type"].startswith("image/webp")
