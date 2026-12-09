"""Project-scoped local material upload jobs on the loopback API (ticket 04).

The local queue outlives the material panel: a job fixes its destination when
the file is queued, keeps its confirmed chunks on the server, and can be paused,
resumed, cancelled, or completed after the editor moved to another work.
"""

from pathlib import Path
from typing import Any

from test_inspection_work import create_project
from test_upload_ingress import Harness, make_harness, open_project

BASE = "/api/inspection-work/material-uploads"


def create_job(
    harness: Harness,
    *,
    path: str | None = None,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
    filename: str = "raw.bin",
    content_type: str = "application/octet-stream",
    size_bytes: int = 10,
    fingerprint: str = "fingerprint-1",
) -> Any:
    return harness.client.post(
        BASE,
        params={"path": path or str(harness.project)},
        json={
            "test_item_id": test_item_id,
            "target": target,
            "filename": filename,
            "content_type": content_type,
            "size_bytes": size_bytes,
            "fingerprint": fingerprint,
        },
    )


def send_chunk(
    harness: Harness,
    upload_id: str,
    offset: int,
    data: bytes,
    *,
    path: str | None = None,
) -> Any:
    return harness.client.put(
        f"{BASE}/{upload_id}/chunks",
        params={"path": path or str(harness.project), "offset": offset},
        headers={"Content-Type": "application/octet-stream"},
        content=data,
    )


def job_response(harness: Harness, upload_id: str, *, path: str | None = None) -> Any:
    return harness.client.get(f"{BASE}/{upload_id}", params={"path": path or str(harness.project)})


def list_jobs(harness: Harness, *, path: str | None = None) -> Any:
    return harness.client.get(BASE, params={"path": path or str(harness.project)})


def command(harness: Harness, upload_id: str, action: str, *, path: str | None = None) -> Any:
    return harness.client.post(
        f"{BASE}/{upload_id}/{action}", params={"path": path or str(harness.project)}
    )


def reselect(
    harness: Harness,
    upload_id: str,
    *,
    size_bytes: int,
    fingerprint: str,
    path: str | None = None,
) -> Any:
    return harness.client.post(
        f"{BASE}/{upload_id}/reselect",
        params={"path": path or str(harness.project)},
        json={"size_bytes": size_bytes, "fingerprint": fingerprint},
    )


def test_create_list_and_query_a_local_job(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)

    created = create_job(harness, size_bytes=1234, fingerprint="abc")
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["upload_id"]
    assert body["test_item_id"] == "6.1.1"
    assert body["target"] == "UAV"
    assert body["original_filename"] == "raw.bin"
    assert body["size_bytes"] == 1234
    assert body["chunk_size"] > 0
    assert body["confirmed_offset"] == 0
    assert body["status"] == "pending"

    listed = list_jobs(harness)
    assert listed.status_code == 200, listed.text
    assert [job["upload_id"] for job in listed.json()["jobs"]] == [body["upload_id"]]

    fetched = job_response(harness, body["upload_id"])
    assert fetched.status_code == 200, fetched.text
    assert fetched.json()["upload_id"] == body["upload_id"]


def test_create_refuses_unknown_and_disabled_destinations(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)

    unknown = create_job(harness, test_item_id="9.9.9")
    assert unknown.status_code == 404, unknown.text
    assert unknown.json()["code"] == "inspection_work_not_found"

    switched = harness.client.post(
        "/api/inspection-work/mode",
        json={"path": str(harness.project), "test_item_id": "6.1.2", "mode": "joint"},
    )
    assert switched.status_code == 200, switched.text

    disabled = create_job(harness, test_item_id="6.1.2", target="UAV")
    assert disabled.status_code == 409, disabled.text
    assert disabled.json()["code"] == "inspection_work_inactive"


def test_create_refuses_a_relative_project_path(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)

    response = create_job(harness, path="not/absolute")
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "project_path_invalid"


def test_chunks_resume_idempotently_and_complete_once(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)
    upload_id = create_job(harness, size_bytes=10).json()["upload_id"]

    first = send_chunk(harness, upload_id, 0, b"hello")
    assert first.status_code == 200, first.text
    assert first.json()["confirmed_offset"] == 5
    assert first.json()["status"] == "uploading"

    # Replaying confirmed bytes is idempotent and keeps the offset.
    replay = send_chunk(harness, upload_id, 0, b"hello")
    assert replay.status_code == 200, replay.text
    assert replay.json()["confirmed_offset"] == 5

    # A gap, a different replay, and an unknown project path are refused.
    ahead = send_chunk(harness, upload_id, 7, b"world")
    assert ahead.status_code == 409, ahead.text
    assert ahead.json()["code"] == "upload_offset_conflict"
    assert ahead.json()["params"]["expected_offset"] == "5"

    conflict = send_chunk(harness, upload_id, 0, b"HELLO")
    assert conflict.status_code == 409, conflict.text
    assert conflict.json()["code"] == "upload_chunk_conflict"

    second = send_chunk(harness, upload_id, 5, b"world")
    assert second.status_code == 200, second.text
    assert second.json()["status"] == "ready"

    not_ready_id = create_job(harness, size_bytes=4).json()["upload_id"]
    send_chunk(harness, not_ready_id, 0, b"ab")
    not_ready = command(harness, not_ready_id, "complete")
    assert not_ready.status_code == 409, not_ready.text
    assert not_ready.json()["code"] == "upload_not_ready"

    completed = command(harness, upload_id, "complete")
    assert completed.status_code == 200, completed.text
    record = completed.json()
    assert record["kind"] == "file"
    stored = (
        harness.project
        / "inspection-materials"
        / "6.1.1"
        / "UAV"
        / "files"
        / f"{record['material_id']}.bin"
    )
    assert stored.read_bytes() == b"helloworld"

    # A completed job never creates a second material.
    again = command(harness, upload_id, "complete")
    assert again.status_code == 409, again.text
    assert job_response(harness, upload_id).json()["status"] == "completed"


def test_pause_and_resume_keep_confirmed_chunks(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)
    upload_id = create_job(harness, size_bytes=10).json()["upload_id"]
    send_chunk(harness, upload_id, 0, b"hello")

    paused = command(harness, upload_id, "pause")
    assert paused.status_code == 200, paused.text
    assert paused.json()["status"] == "paused"

    resumed = command(harness, upload_id, "resume")
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["confirmed_offset"] == 5
    assert resumed.json()["status"] == "uploading"

    # Resuming something that is not paused is a state conflict.
    assert command(harness, upload_id, "resume").status_code == 409

    finished = send_chunk(harness, upload_id, 5, b"world")
    assert finished.status_code == 200, finished.text
    assert finished.json()["status"] == "ready"


def test_a_paused_job_refuses_chunks_until_it_is_resumed(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)
    upload_id = create_job(harness, size_bytes=10).json()["upload_id"]
    assert send_chunk(harness, upload_id, 0, b"hello").status_code == 200
    assert command(harness, upload_id, "pause").json()["status"] == "paused"

    # A chunk that arrives after the inspector paused the job must not move
    # the job back to uploading or accept any bytes.
    refused = send_chunk(harness, upload_id, 5, b"world")
    assert refused.status_code == 409, refused.text
    assert refused.json()["code"] == "upload_job_state"
    after = job_response(harness, upload_id).json()
    assert after["status"] == "paused"
    assert after["confirmed_offset"] == 5

    assert command(harness, upload_id, "resume").json()["status"] == "uploading"
    accepted = send_chunk(harness, upload_id, 5, b"world")
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["status"] == "ready"
    assert accepted.json()["confirmed_offset"] == 10


def test_reselect_verifies_the_original_file_and_resumes_from_the_offset(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)
    upload_id = create_job(harness, size_bytes=10, fingerprint="original").json()["upload_id"]
    assert send_chunk(harness, upload_id, 0, b"hello").status_code == 200

    wrong_fingerprint = reselect(harness, upload_id, size_bytes=10, fingerprint="another-file")
    assert wrong_fingerprint.status_code == 409, wrong_fingerprint.text
    assert wrong_fingerprint.json()["code"] == "upload_file_mismatch"

    wrong_size = reselect(harness, upload_id, size_bytes=11, fingerprint="original")
    assert wrong_size.status_code == 409, wrong_size.text
    assert wrong_size.json()["code"] == "upload_file_mismatch"

    accepted = reselect(harness, upload_id, size_bytes=10, fingerprint="original")
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["confirmed_offset"] == 5

    continued = send_chunk(harness, upload_id, 5, b"world")
    assert continued.status_code == 200, continued.text
    assert continued.json()["confirmed_offset"] == 10
    assert continued.json()["status"] == "ready"


def test_cancel_discards_chunks_and_blocks_progress(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)
    upload_id = create_job(harness, size_bytes=10).json()["upload_id"]
    send_chunk(harness, upload_id, 0, b"hello")
    jobs_dir = harness.project / "inspection-materials" / ".upload-jobs"
    assert any(jobs_dir.iterdir())

    cancelled = command(harness, upload_id, "cancel")
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    assert not jobs_dir.exists() or list(jobs_dir.iterdir()) == []

    after = send_chunk(harness, upload_id, 5, b"world")
    assert after.status_code == 409, after.text
    assert after.json()["code"] == "upload_job_state"


def test_jobs_are_scoped_to_their_project_path(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)
    upload_id = create_job(harness).json()["upload_id"]

    other = create_project(
        harness.client,
        tmp_path,
        open_project(harness)["standard_version_id"],
        ["6"],
    )
    other_path = other["path"]

    assert job_response(harness, upload_id, path=other_path).status_code == 404
    assert send_chunk(harness, upload_id, 0, b"x", path=other_path).status_code == 404
    assert list_jobs(harness, path=other_path).json()["jobs"] == []
    assert create_job(harness, path=other_path).status_code == 201
