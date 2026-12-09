"""Large upload limits, disk failures, retention and background derivatives (ticket 05).

Both resumable entry points are exercised through their HTTP seams: the
restricted ingress for an external device and the loopback material-upload API
for the local queue. Tests never build derived file names themselves.
"""

from __future__ import annotations

import hashlib
import os
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import uavshield.image_pipeline as image_pipeline
import uavshield.upload_ingress.jobs as upload_jobs_module
from test_inspection_work_material_heic import encoded_heic
from test_inspection_work_material_thumbnail import encoded_image
from test_local_material_uploads import BASE as LOCAL_BASE
from test_upload_ingress import (
    Harness,
    active_token,
    make_harness,
    material_list,
    open_project,
    token_header,
)

JOB_URL = "/upload/api/uploads"
PHOTO_LIMIT = 40 * 1024 * 1024
FILE_LIMIT = 2 * 1024 * 1024 * 1024


def create_external_job(
    harness: Harness,
    token: str,
    *,
    filename: str = "raw.bin",
    content_type: str = "application/octet-stream",
    size_bytes: int = 10,
    fingerprint: str = "fingerprint-1",
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    return harness.ingress.post(
        JOB_URL,
        headers=token_header(token),
        data={
            "test_item_id": test_item_id,
            "target": target,
            "filename": filename,
            "content_type": content_type,
            "size_bytes": str(size_bytes),
            "fingerprint": fingerprint,
        },
    )


def send_external_chunk(
    harness: Harness, token: str, upload_id: str, offset: int, data: bytes
) -> Any:
    return harness.ingress.put(
        f"{JOB_URL}/{upload_id}/chunks",
        headers={**token_header(token), "Content-Type": "application/octet-stream"},
        params={"offset": offset},
        content=data,
    )


def external_job(harness: Harness, token: str, upload_id: str) -> Any:
    return harness.ingress.get(f"{JOB_URL}/{upload_id}", headers=token_header(token))


def complete_external(harness: Harness, token: str, upload_id: str) -> Any:
    return harness.ingress.post(f"{JOB_URL}/{upload_id}/complete", headers=token_header(token))


def create_local_job(
    harness: Harness,
    *,
    filename: str = "raw.bin",
    content_type: str = "application/octet-stream",
    size_bytes: int = 10,
    fingerprint: str = "fingerprint-1",
    test_item_id: str = "6.1.1",
    target: str = "UAV",
) -> Any:
    return harness.client.post(
        LOCAL_BASE,
        params={"path": str(harness.project)},
        json={
            "test_item_id": test_item_id,
            "target": target,
            "filename": filename,
            "content_type": content_type,
            "size_bytes": size_bytes,
            "fingerprint": fingerprint,
        },
    )


def send_local_chunk(harness: Harness, upload_id: str, offset: int, data: bytes) -> Any:
    return harness.client.put(
        f"{LOCAL_BASE}/{upload_id}/chunks",
        params={"path": str(harness.project), "offset": offset},
        headers={"Content-Type": "application/octet-stream"},
        content=data,
    )


def local_job(harness: Harness, upload_id: str) -> Any:
    return harness.client.get(f"{LOCAL_BASE}/{upload_id}", params={"path": str(harness.project)})


def complete_local(harness: Harness, upload_id: str) -> Any:
    return harness.client.post(
        f"{LOCAL_BASE}/{upload_id}/complete", params={"path": str(harness.project)}
    )


def staged_path(harness: Harness, upload_id: str) -> Path:
    return harness.project / "inspection-materials" / ".upload-jobs" / f"{upload_id}.part"


def test_external_job_creation_enforces_photo_and_file_size_limits(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    largest_photo = create_external_job(
        harness, token, filename="大照片.jpg", content_type="image/jpeg", size_bytes=PHOTO_LIMIT
    )
    assert largest_photo.status_code == 201, largest_photo.text

    oversized_photo = create_external_job(
        harness,
        token,
        filename="過大照片.jpg",
        content_type="image/jpeg",
        size_bytes=PHOTO_LIMIT + 1,
    )
    assert oversized_photo.status_code == 422, oversized_photo.text
    body = oversized_photo.json()
    assert body["code"] == "material_too_large"
    assert body["message_key"] == "errors.inspectionWork.materialTooLarge"
    assert body["params"] == {
        "kind": "photo",
        "limit_bytes": str(PHOTO_LIMIT),
    }

    largest_file = create_external_job(
        harness, token, filename="大檔案.bin", size_bytes=FILE_LIMIT, fingerprint="fp-file"
    )
    assert largest_file.status_code == 201, largest_file.text
    # No preallocation: the staged file is created empty, never truncated to size.
    assert staged_path(harness, largest_file.json()["upload_id"]).stat().st_size == 0

    oversized_file = create_external_job(
        harness, token, filename="過大檔案.bin", size_bytes=FILE_LIMIT + 1, fingerprint="fp-2"
    )
    assert oversized_file.status_code == 422, oversized_file.text
    file_body = oversized_file.json()
    assert file_body["code"] == "material_too_large"
    assert file_body["params"] == {"kind": "file", "limit_bytes": str(FILE_LIMIT)}


def test_local_job_creation_enforces_photo_and_file_size_limits(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)

    oversized_photo = create_local_job(
        harness, filename="過大照片.png", content_type="image/png", size_bytes=PHOTO_LIMIT + 1
    )
    assert oversized_photo.status_code == 422, oversized_photo.text
    assert oversized_photo.json()["params"] == {
        "kind": "photo",
        "limit_bytes": str(PHOTO_LIMIT),
    }

    largest_file = create_local_job(harness, filename="大檔案.bin", size_bytes=FILE_LIMIT)
    assert largest_file.status_code == 201, largest_file.text
    assert staged_path(harness, largest_file.json()["upload_id"]).stat().st_size == 0

    oversized_file = create_local_job(harness, filename="過大檔案.bin", size_bytes=FILE_LIMIT + 1)
    assert oversized_file.status_code == 422, oversized_file.text
    assert oversized_file.json()["params"] == {
        "kind": "file",
        "limit_bytes": str(FILE_LIMIT),
    }


def test_completion_reclassifies_by_content_and_rejects_a_disguised_image(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    disguised = create_external_job(
        harness, token, filename="偽裝.jpg", content_type="image/jpeg", size_bytes=12
    )
    assert disguised.status_code == 201, disguised.text
    upload_id = disguised.json()["upload_id"]
    send_external_chunk(harness, token, upload_id, 0, b"not-an-image")

    rejected = complete_external(harness, token, upload_id)
    assert rejected.status_code == 422, rejected.text
    assert rejected.json()["code"] == "material_image_content_invalid"
    assert material_list(harness).json()["photos"] == []
    photos = harness.project / "inspection-materials" / "6.1.1" / "UAV" / "photos"
    assert not photos.exists() or list(photos.iterdir()) == []

    # The opposite claim is also ignored: real JPEG bytes in a .bin are a photo.
    original = encoded_image((320, 240))
    actual_photo = create_external_job(
        harness,
        token,
        filename="未知內容.bin",
        content_type="application/octet-stream",
        size_bytes=len(original),
        fingerprint="fp-content",
    )
    photo_id = actual_photo.json()["upload_id"]
    send_external_chunk(harness, token, photo_id, 0, original)
    committed = complete_external(harness, token, photo_id)

    assert committed.status_code == 200, committed.text
    record = committed.json()
    assert record["kind"] == "photo"
    assert record["content_type"] == "image/jpeg"
    stored = (
        harness.project
        / "inspection-materials"
        / "6.1.1"
        / "UAV"
        / "photos"
        / f"{record['material_id']}.jpg"
    )
    # Original photo bytes are kept byte for byte: no compression, no rewrite.
    assert hashlib.sha256(stored.read_bytes()).digest() == hashlib.sha256(original).digest()
    assert stored.stat().st_size == len(original)


def test_completion_applies_the_actual_bucket_limit_again(tmp_path: Path, monkeypatch: Any) -> None:
    from uavshield.inspection_work.material_storage import classification

    harness = make_harness(tmp_path)
    token = active_token(harness)
    # Keep the transfer small; the 40 MiB boundary itself is covered above.
    monkeypatch.setattr(classification, "MAX_PHOTO_BYTES", 64)

    secret_photo = encoded_image((80, 40)) + b"\x00" * 96
    assert len(secret_photo) > 64
    # Declared as a plain file, so job creation accepts it and only the
    # completed content reveals the smaller photo limit.
    job = create_external_job(
        harness, token, filename="打包檔.bin", size_bytes=len(secret_photo), fingerprint="fp-limit"
    )
    upload_id = job.json()["upload_id"]
    send_external_chunk(harness, token, upload_id, 0, secret_photo)

    response = complete_external(harness, token, upload_id)
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "material_too_large"
    assert response.json()["params"]["kind"] == "photo"
    assert material_list(harness).json()["photos"] == []


def test_chunk_writes_do_not_wait_for_the_project_lock(tmp_path: Path) -> None:
    import threading

    from uavshield.project_locks import project_lock
    from uavshield.projects.service import resolve_project_path

    harness = make_harness(tmp_path)
    open_project(harness)
    job = create_local_job(harness, size_bytes=5)
    upload_id = job.json()["upload_id"]
    resolved, _ = resolve_project_path(str(harness.project))
    assert resolved is not None

    outcome: dict[str, Any] = {}
    workers: list[threading.Thread] = []

    with project_lock(resolved):
        chunk = threading.Thread(
            target=lambda: outcome.update(chunk=send_local_chunk(harness, upload_id, 0, b"hello"))
        )
        chunk.start()
        chunk.join(timeout=10)
        # A chunk never queues behind another holder of the project lock.
        assert not chunk.is_alive(), "chunk write waited for the project lock"
        assert outcome["chunk"].status_code == 200, outcome["chunk"].text

        # The final commit is the short atomic boundary: it must wait.
        commit = threading.Thread(
            target=lambda: outcome.update(commit=complete_local(harness, upload_id))
        )
        commit.start()
        commit.join(timeout=0.5)
        assert commit.is_alive(), "commit did not take the project lock"
        workers.append(commit)

    for worker in workers:
        worker.join(timeout=15)
        assert not worker.is_alive(), "commit never finished after the lock was released"
    assert outcome["commit"].status_code == 200, outcome["commit"].text


def test_failed_disk_write_rewinds_and_pauses_the_same_source(
    tmp_path: Path, monkeypatch: Any
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    failing = create_external_job(harness, token, size_bytes=10, fingerprint="fp-a")
    failing_id = failing.json()["upload_id"]
    sibling = create_external_job(harness, token, size_bytes=10, fingerprint="fp-b")
    sibling_id = sibling.json()["upload_id"]
    local = create_local_job(harness, size_bytes=10, fingerprint="fp-c")
    local_id = local.json()["upload_id"]

    assert send_external_chunk(harness, token, failing_id, 0, b"hello").status_code == 200
    real_fsync = os.fsync

    def failing_fsync(descriptor: int) -> None:
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(upload_jobs_module.os, "fsync", failing_fsync)
    try:
        response = send_external_chunk(harness, token, failing_id, 5, b"world")
    finally:
        monkeypatch.setattr(upload_jobs_module.os, "fsync", real_fsync)

    assert response.status_code == 500, response.text
    assert response.json()["code"] == "material_write_failed"

    # Confirmed progress survives; the unconfirmed tail is gone.
    body = external_job(harness, token, failing_id).json()
    assert body["status"] == "failed"
    assert body["confirmed_offset"] == 5
    assert staged_path(harness, failing_id).stat().st_size == 5

    # Only the same source's not-yet-started work is paused.
    assert external_job(harness, token, sibling_id).json()["status"] == "paused"
    assert local_job(harness, local_id).json()["status"] == "pending"

    # After space is freed, the client continues from the confirmed offset
    # without re-sending the accepted bytes.
    resumed = send_external_chunk(harness, token, failing_id, 5, b"world")
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["confirmed_offset"] == 10
    assert resumed.json()["status"] == "ready"

    assert complete_external(harness, token, failing_id).status_code == 200


def test_idle_unfinished_jobs_expire_after_the_retention_window(
    tmp_path: Path, monkeypatch: Any
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    monkeypatch.setattr(upload_jobs_module, "JOB_TTL", timedelta(seconds=-1))

    job = create_external_job(harness, token, size_bytes=10)
    upload_id = job.json()["upload_id"]
    assert staged_path(harness, upload_id).exists()

    expired = external_job(harness, token, upload_id)
    assert expired.status_code == 410, expired.text
    assert expired.json()["code"] == "upload_job_expired"
    assert not staged_path(harness, upload_id).exists()
    assert harness.ingress.get(JOB_URL, headers=token_header(token)).json()["jobs"] == []


def test_activity_refreshes_the_retention_window(tmp_path: Path, monkeypatch: Any) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    monkeypatch.setattr(upload_jobs_module, "JOB_TTL", timedelta(minutes=5))

    job = create_external_job(harness, token, size_bytes=10)
    upload_id = job.json()["upload_id"]
    first_expiry = datetime.fromisoformat(job.json()["expires_at"])
    assert first_expiry < datetime.now() + timedelta(minutes=6)

    # The default window is 24 hours; any confirmed progress renews it.
    monkeypatch.setattr(upload_jobs_module, "JOB_TTL", timedelta(hours=24))
    assert send_external_chunk(harness, token, upload_id, 0, b"hello").status_code == 200
    renewed = external_job(harness, token, upload_id).json()
    assert datetime.fromisoformat(renewed["expires_at"]) > datetime.now() + timedelta(hours=23)


def test_closing_the_project_cleans_uncommitted_work_immediately(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    external = create_external_job(harness, token, size_bytes=10)
    external_id = external.json()["upload_id"]
    send_external_chunk(harness, token, external_id, 0, b"hello")
    local = create_local_job(harness, size_bytes=10)
    local_id = local.json()["upload_id"]
    send_local_chunk(harness, local_id, 0, b"hello")

    closed = harness.client.post("/api/projects/close", json={"path": str(harness.project)})
    assert closed.status_code == 200, closed.text

    jobs_dir = harness.project / "inspection-materials" / ".upload-jobs"
    assert not jobs_dir.exists() or list(jobs_dir.iterdir()) == []
    assert external_job(harness, token, external_id).status_code == 401
    assert local_job(harness, local_id).status_code == 404
    assert (
        harness.client.get(LOCAL_BASE, params={"path": str(harness.project)}).json()["jobs"] == []
    )


def test_switching_projects_discards_the_previous_projects_uncommitted_work(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    external = create_external_job(harness, token, size_bytes=10)
    external_id = external.json()["upload_id"]
    send_external_chunk(harness, token, external_id, 0, b"hello")
    local = create_local_job(harness, size_bytes=10)
    local_id = local.json()["upload_id"]

    created = harness.client.post(
        "/api/projects",
        json={
            "name": "另一專案",
            "parent_path": str(harness.project.parent),
            "standard_version_id": open_project(harness)["standard_version_id"],
            "chapter_ids": ["6"],
        },
    )
    assert created.status_code == 201, created.text
    other = Path(created.json()["path"])
    open_project(harness, other)

    jobs_dir = harness.project / "inspection-materials" / ".upload-jobs"
    assert not jobs_dir.exists() or list(jobs_dir.iterdir()) == []
    assert external_job(harness, token, external_id).status_code == 401
    assert local_job(harness, local_id).status_code == 404


def test_external_photo_commit_is_separate_from_its_derivatives(
    tmp_path: Path, monkeypatch: Any
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    scheduled: list[Path] = []

    def record(originals: Any) -> int:
        scheduled.extend(originals)
        return 0

    monkeypatch.setattr(image_pipeline, "prefetch_derivatives", record)

    original = encoded_image((640, 480))
    job = create_external_job(
        harness, token, filename="現場照片.jpg", content_type="image/jpeg", size_bytes=len(original)
    )
    upload_id = job.json()["upload_id"]
    send_external_chunk(harness, token, upload_id, 0, original)
    completed = complete_external(harness, token, upload_id)

    assert completed.status_code == 200, completed.text
    committed = completed.json()
    assert committed["kind"] == "photo"
    # The original is committed even though its derivatives have not run yet.
    assert committed["derived_status"] == "processing"
    stored = (
        harness.project
        / "inspection-materials"
        / "6.1.1"
        / "UAV"
        / "photos"
        / f"{committed['material_id']}.jpg"
    )
    assert stored.read_bytes() == original
    assert scheduled == [stored]
    assert external_job(harness, token, upload_id).json()["status"] == "completed"

    pending = material_list(harness).json()["photos"][0]
    assert pending["derived_status"] == "processing"

    # Once the background derivative exists, the same material becomes usable.
    assert image_pipeline.ensure_thumbnail(stored) is not None
    ready = material_list(harness).json()["photos"][0]
    assert ready["derived_status"] == "ready"
    assert stored.read_bytes() == original


def test_local_heic_commit_is_separate_from_its_display_copy(
    tmp_path: Path, monkeypatch: Any
) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)
    scheduled: list[Path] = []

    def record(originals: Any) -> int:
        scheduled.extend(originals)
        return 0

    monkeypatch.setattr(image_pipeline, "prefetch_derivatives", record)

    original = encoded_heic()
    job = create_local_job(
        harness, filename="手機照片.heic", content_type="image/heic", size_bytes=len(original)
    )
    upload_id = job.json()["upload_id"]
    assert send_local_chunk(harness, upload_id, 0, original).status_code == 200
    completed = complete_local(harness, upload_id)

    assert completed.status_code == 200, completed.text
    committed = completed.json()
    assert committed["kind"] == "photo"
    assert committed["derived_status"] == "processing"
    stored = (
        harness.project
        / "inspection-materials"
        / "6.1.1"
        / "UAV"
        / "photos"
        / f"{committed['material_id']}.heic"
    )
    assert stored.read_bytes() == original
    assert scheduled == [stored]
    assert not image_pipeline.display_path(stored).exists()
    assert local_job(harness, upload_id).json()["status"] == "completed"

    assert image_pipeline.ensure_thumbnail(stored) is not None
    assert image_pipeline.ensure_display_copy(stored) is not None
    ready = material_list(harness).json()["photos"][0]
    assert ready["derived_status"] == "ready"


def test_derivative_failure_does_not_roll_back_the_committed_photo(
    tmp_path: Path, monkeypatch: Any
) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)

    def run_now(originals: Any) -> int:
        for original in originals:
            image_pipeline.ensure_thumbnail(original)
            image_pipeline.ensure_display_copy(original)
        return len(originals)

    monkeypatch.setattr(image_pipeline, "prefetch_derivatives", run_now)

    def unavailable(_: Path) -> None:
        raise OSError("image codec unavailable")

    monkeypatch.setattr(image_pipeline, "generate_thumbnail", unavailable)
    monkeypatch.setattr(image_pipeline, "generate_display_copy", unavailable)

    original = encoded_image((320, 240))
    job = create_local_job(
        harness, filename="損壞照片.jpg", content_type="image/jpeg", size_bytes=len(original)
    )
    upload_id = job.json()["upload_id"]
    send_local_chunk(harness, upload_id, 0, original)
    completed = complete_local(harness, upload_id)

    assert completed.status_code == 200, completed.text
    record = completed.json()
    assert record["derived_status"] == "failed"
    stored = (
        harness.project
        / "inspection-materials"
        / "6.1.1"
        / "UAV"
        / "photos"
        / f"{record['material_id']}.jpg"
    )
    # The committed original stays intact and registered.
    assert stored.read_bytes() == original
    listed = material_list(harness).json()["photos"]
    assert len(listed) == 1
    assert listed[0]["material_id"] == record["material_id"]
    assert listed[0]["derived_status"] == "failed"
    assert local_job(harness, upload_id).json()["status"] == "completed"
