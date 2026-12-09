"""Resumable single-file upload jobs of the restricted ingress (ticket 02)."""

from pathlib import Path
from typing import Any

from test_upload_ingress import (
    Harness,
    active_token,
    make_harness,
    material_list,
    open_project,
    session_token,
    token_header,
)

JOB_URL = "/upload/api/uploads"


def create_job(
    harness: Harness,
    token: str,
    *,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
    filename: str = "raw.bin",
    content_type: str = "application/octet-stream",
    size_bytes: int = 10,
    fingerprint: str = "fingerprint-1",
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


def send_chunk(harness: Harness, token: str, upload_id: str, offset: int, data: bytes) -> Any:
    return harness.ingress.put(
        f"{JOB_URL}/{upload_id}/chunks",
        headers={**token_header(token), "Content-Type": "application/octet-stream"},
        params={"offset": offset},
        content=data,
    )


def job_response(harness: Harness, token: str, upload_id: str) -> Any:
    return harness.ingress.get(f"{JOB_URL}/{upload_id}", headers=token_header(token))


def test_create_job_returns_fixed_destination_and_chunk_contract(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    response = create_job(harness, token, size_bytes=1234, fingerprint="abc")

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["upload_id"]
    assert body["test_item_id"] == "6.1.1"
    assert body["target"] == "UAV"
    assert body["original_filename"] == "raw.bin"
    assert body["size_bytes"] == 1234
    assert body["chunk_size"] > 0
    assert body["confirmed_offset"] == 0
    assert body["status"] == "pending"
    assert body["expires_at"]


def test_create_job_rejects_unknown_and_disabled_destinations(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    unknown = create_job(harness, token, test_item_id="9.9.9")
    assert unknown.status_code == 404, unknown.text

    harness.client.post(
        "/api/inspection-work/mode",
        json={"path": str(harness.project), "test_item_id": "6.1.2", "mode": "joint"},
    )
    disabled = create_job(harness, token, test_item_id="6.1.2", target="UAV")
    assert disabled.status_code == 409, disabled.text


def test_chunks_advance_idempotently_and_reject_bad_offsets_without_losing_progress(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_job(harness, token).json()["upload_id"]

    first = send_chunk(harness, token, upload_id, 0, b"hello")
    assert first.status_code == 200, first.text
    assert first.json()["confirmed_offset"] == 5
    assert first.json()["status"] == "uploading"

    second = send_chunk(harness, token, upload_id, 5, b"world")
    assert second.status_code == 200, second.text
    assert second.json()["confirmed_offset"] == 10
    assert second.json()["status"] == "ready"

    # Replaying the same bytes is idempotent.
    replay = send_chunk(harness, token, upload_id, 0, b"hello")
    assert replay.status_code == 200, replay.text
    assert replay.json()["confirmed_offset"] == 10

    # A different replay and an offset beyond the confirmed progress are refused.
    conflict = send_chunk(harness, token, upload_id, 0, b"HELLO")
    assert conflict.status_code == 409, conflict.text
    assert conflict.json()["code"] == "upload_chunk_conflict"

    ahead = send_chunk(harness, token, upload_id, 11, b"xyz")
    assert ahead.status_code == 409, ahead.text
    assert ahead.json()["code"] == "upload_offset_conflict"
    assert ahead.json()["params"]["expected_offset"] == "10"

    # Neither refusal damaged the confirmed bytes.
    assert job_response(harness, token, upload_id).json()["confirmed_offset"] == 10


def test_reselect_requires_matching_size_and_fingerprint(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_job(harness, token, size_bytes=10, fingerprint="fp-1").json()["upload_id"]

    wrong_size = harness.ingress.post(
        f"{JOB_URL}/{upload_id}/reselect",
        headers=token_header(token),
        json={"size_bytes": 9, "fingerprint": "fp-1"},
    )
    assert wrong_size.status_code == 409, wrong_size.text
    assert wrong_size.json()["code"] == "upload_file_mismatch"

    wrong_content = harness.ingress.post(
        f"{JOB_URL}/{upload_id}/reselect",
        headers=token_header(token),
        json={"size_bytes": 10, "fingerprint": "fp-2"},
    )
    assert wrong_content.status_code == 409, wrong_content.text

    matched = harness.ingress.post(
        f"{JOB_URL}/{upload_id}/reselect",
        headers=token_header(token),
        json={"size_bytes": 10, "fingerprint": "fp-1"},
    )
    assert matched.status_code == 200, matched.text
    assert matched.json()["confirmed_offset"] == 0


def test_complete_commits_the_original_bytes_once_and_creates_new_materials(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_job(harness, token, size_bytes=10).json()["upload_id"]

    not_ready = harness.ingress.post(f"{JOB_URL}/{upload_id}/complete", headers=token_header(token))
    assert not_ready.status_code == 409, not_ready.text
    assert not_ready.json()["code"] == "upload_not_ready"

    send_chunk(harness, token, upload_id, 0, b"0123456789")
    completed = harness.ingress.post(f"{JOB_URL}/{upload_id}/complete", headers=token_header(token))

    assert completed.status_code == 200, completed.text
    record = completed.json()
    assert record["kind"] == "file"
    assert record["size_bytes"] == 10
    stored = (
        harness.project
        / "inspection-materials"
        / "6.1.1"
        / "UAV"
        / "files"
        / f"{record['material_id']}.bin"
    )
    assert stored.read_bytes() == b"0123456789"
    jobs_dir = harness.project / "inspection-materials" / ".upload-jobs"
    assert not jobs_dir.exists() or list(jobs_dir.iterdir()) == []

    # Completing twice does not create a second material.
    again = harness.ingress.post(f"{JOB_URL}/{upload_id}/complete", headers=token_header(token))
    assert again.status_code == 409, again.text

    # The same file uploaded again is a new material, never deduplicated.
    second_id = create_job(harness, token, size_bytes=10).json()["upload_id"]
    send_chunk(harness, token, second_id, 0, b"0123456789")
    second = harness.ingress.post(f"{JOB_URL}/{second_id}/complete", headers=token_header(token))
    assert second.status_code == 200, second.text
    assert second.json()["material_id"] != record["material_id"]
    assert len(material_list(harness).json()["files"]) == 2


def test_cancel_discards_chunks_and_blocks_further_progress(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_job(harness, token).json()["upload_id"]
    send_chunk(harness, token, upload_id, 0, b"hello")

    cancelled = harness.ingress.post(f"{JOB_URL}/{upload_id}/cancel", headers=token_header(token))
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    jobs_dir = harness.project / "inspection-materials" / ".upload-jobs"
    assert not jobs_dir.exists() or list(jobs_dir.iterdir()) == []

    after = send_chunk(harness, token, upload_id, 5, b"world")
    assert after.status_code == 409, after.text
    assert after.json()["code"] == "upload_job_state"


def test_cancel_can_carry_a_reason_for_the_external_page(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_job(harness, token).json()["upload_id"]
    send_chunk(harness, token, upload_id, 0, b"hello")

    cancelled = harness.ingress.post(
        f"{JOB_URL}/{upload_id}/cancel",
        headers=token_header(token),
        json={"reason": "檢測人員已取消此上傳"},
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["cancel_reason"] == "檢測人員已取消此上傳"

    listed = harness.ingress.get(JOB_URL, headers=token_header(token))
    assert listed.status_code == 200, listed.text
    assert listed.json()["jobs"][0]["cancel_reason"] == "檢測人員已取消此上傳"

    # A cancel without a reason keeps the field empty and stays compatible.
    second_id = create_job(harness, token).json()["upload_id"]
    plain = harness.ingress.post(f"{JOB_URL}/{second_id}/cancel", headers=token_header(token))
    assert plain.status_code == 200, plain.text
    assert plain.json()["cancel_reason"] is None


def test_closing_the_project_discards_unfinished_jobs(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_job(harness, token).json()["upload_id"]
    send_chunk(harness, token, upload_id, 0, b"hello")
    jobs_dir = harness.project / "inspection-materials" / ".upload-jobs"
    assert any(jobs_dir.iterdir())

    harness.client.post("/api/projects/close", json={"path": str(harness.project)})

    assert not jobs_dir.exists() or list(jobs_dir.iterdir()) == []
    assert job_response(harness, token, upload_id).status_code == 401


def test_jobs_are_scoped_to_the_active_project_session(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_job(harness, token).json()["upload_id"]

    opened = open_project(harness)
    created = harness.client.post(
        "/api/projects",
        json={
            "name": "另一專案",
            "parent_path": str(harness.project.parent),
            "standard_version_id": opened["standard_version_id"],
            "chapter_ids": ["6"],
        },
    )
    assert created.status_code == 201, created.text
    other = Path(created.json()["path"])
    open_project(harness, other)
    other_addresses = harness.client.get(
        "/api/projects/upload-session", params={"path": str(other)}
    ).json()["addresses"]
    other_token = session_token(
        next(entry["url"] for entry in other_addresses if entry["address"] == "192.168.50.9")
    )

    assert job_response(harness, other_token, upload_id).status_code == 404
    assert send_chunk(harness, other_token, upload_id, 0, b"x").status_code == 404


def test_every_job_endpoint_requires_a_valid_session(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_job(harness, token).json()["upload_id"]

    calls: list[tuple[str, str, dict[str, Any]]] = [
        (
            "post",
            JOB_URL,
            {
                "data": {
                    "test_item_id": "6.1.1",
                    "target": "UAV",
                    "filename": "raw.bin",
                    "content_type": "application/octet-stream",
                    "size_bytes": "10",
                    "fingerprint": "fingerprint-1",
                }
            },
        ),
        ("get", JOB_URL, {}),
        ("get", f"{JOB_URL}/{upload_id}", {}),
        ("put", f"{JOB_URL}/{upload_id}/chunks", {"params": {"offset": 0}, "content": b"x"}),
        (
            "post",
            f"{JOB_URL}/{upload_id}/reselect",
            {"json": {"size_bytes": 10, "fingerprint": "fingerprint-1"}},
        ),
        ("post", f"{JOB_URL}/{upload_id}/complete", {}),
        ("post", f"{JOB_URL}/{upload_id}/cancel", {}),
    ]
    for method, path, kwargs in calls:
        response = getattr(harness.ingress, method)(path, **kwargs)
        assert response.status_code == 401, (method, path, response.text)


def test_failed_metadata_commit_rolls_back_the_promoted_file(
    tmp_path: Path, monkeypatch: Any
) -> None:
    from uavshield.inspection_work.service import InspectionWorkService, InspectionWorkWriteError

    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_job(harness, token).json()["upload_id"]
    send_chunk(harness, token, upload_id, 0, b"0123456789")

    original_persist = InspectionWorkService._persist  # pyright: ignore[reportPrivateUsage]

    def fail_persist(self: InspectionWorkService, path: Path, document: Any) -> None:
        raise InspectionWorkWriteError

    monkeypatch.setattr(InspectionWorkService, "_persist", fail_persist)

    response = harness.ingress.post(f"{JOB_URL}/{upload_id}/complete", headers=token_header(token))
    assert response.status_code == 500, response.text
    assert material_list(harness).json()["files"] == []
    files = harness.project / "inspection-materials" / "6.1.1" / "UAV" / "files"
    assert not files.exists() or list(files.iterdir()) == []

    # The job returns to a resumable state instead of pretending to be complete.
    monkeypatch.setattr(InspectionWorkService, "_persist", original_persist)
    assert job_response(harness, token, upload_id).json()["status"] == "ready"
