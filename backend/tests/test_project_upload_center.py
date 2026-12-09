"""Project-level upload centre over the shared upload job registry (ticket 07).

The centre is a projection of the one registry that already holds local and
external work: it never owns a job, it only lists destinations, sources and
progress, and commands that are safe to perform from the computer side.
"""

from pathlib import Path
from typing import Any

from test_inspection_work import create_project
from test_local_material_uploads import create_job as create_local_job
from test_local_material_uploads import send_chunk as send_local_chunk
from test_upload_ingress import Harness, active_token, make_harness, open_project, token_header
from test_upload_jobs import send_chunk as send_ingress_chunk

BASE = "/api/projects/upload-jobs"
INGRESS_JOBS = "/upload/api/uploads"


def create_external_job(
    harness: Harness,
    token: str,
    *,
    device_id: str,
    filename: str = "external.bin",
    test_item_id: str = "6.1.1",
    target: str = "UAV",
    size_bytes: int = 4,
    fingerprint: str = "fingerprint-external",
) -> Any:
    return harness.ingress.post(
        INGRESS_JOBS,
        headers=token_header(token),
        data={
            "test_item_id": test_item_id,
            "target": target,
            "filename": filename,
            "content_type": "application/octet-stream",
            "size_bytes": str(size_bytes),
            "fingerprint": fingerprint,
            "device_id": device_id,
        },
    )


def list_jobs(harness: Harness, *, path: str | None = None) -> Any:
    return harness.client.get(BASE, params={"path": path or str(harness.project)})


def command(
    harness: Harness,
    upload_id: str,
    action: str,
    *,
    path: str | None = None,
    reason: str | None = None,
) -> Any:
    body = {} if reason is None else {"reason": reason}
    return harness.client.post(
        f"{BASE}/{upload_id}/{action}",
        params={"path": path or str(harness.project)},
        json=body,
    )


def clear_finished(harness: Harness, *, path: str | None = None) -> Any:
    return harness.client.post(
        f"{BASE}/clear-finished", params={"path": path or str(harness.project)}
    )


def jobs_by_filename(harness: Harness) -> dict[str, dict[str, Any]]:
    listed = list_jobs(harness)
    assert listed.status_code == 200, listed.text
    return {job["original_filename"]: job for job in listed.json()["jobs"]}


def test_list_aggregates_local_and_every_external_device(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    local = create_local_job(harness, filename="本機.bin", size_bytes=6)
    assert local.status_code == 201, local.text
    first_device = create_external_job(
        harness, token, device_id="device-one", filename="裝置一.bin"
    )
    assert first_device.status_code == 201, first_device.text
    second_device = create_external_job(
        harness, token, device_id="device-two", filename="裝置二.bin"
    )
    assert second_device.status_code == 201, second_device.text

    listed = list_jobs(harness)
    assert listed.status_code == 200, listed.text
    jobs = listed.json()["jobs"]
    assert [job["original_filename"] for job in jobs] == ["本機.bin", "裝置一.bin", "裝置二.bin"]

    by_name = {job["original_filename"]: job for job in jobs}
    assert by_name["本機.bin"]["source"] == "local"
    # A temporary device id from the external page becomes the job's source;
    # two devices never collapse into the one upload session.
    assert by_name["裝置一.bin"]["source"] == "device-one"
    assert by_name["裝置二.bin"]["source"] == "device-two"

    assert by_name["裝置一.bin"]["test_item_id"] == "6.1.1"
    assert by_name["裝置一.bin"]["test_item_name"] == "機體盤查"
    assert by_name["裝置一.bin"]["target"] == "UAV"
    assert by_name["裝置一.bin"]["target_active"] is True
    assert by_name["裝置一.bin"]["size_bytes"] == 4
    assert by_name["裝置一.bin"]["confirmed_offset"] == 0
    assert by_name["裝置一.bin"]["status"] == "pending"
    assert by_name["裝置一.bin"]["cancel_reason"] is None
    assert by_name["裝置一.bin"]["created_at"]


def test_commands_pause_resume_and_cancel_any_source(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_external_job(harness, token, device_id="device-one").json()["upload_id"]
    send_ingress_chunk(harness, token, upload_id, 0, b"ab")

    paused = command(harness, upload_id, "pause")
    assert paused.status_code == 200, paused.text
    assert paused.json()["status"] == "paused"

    resumed = command(harness, upload_id, "resume")
    assert resumed.status_code == 200, resumed.text
    assert resumed.json()["status"] == "uploading"
    assert resumed.json()["confirmed_offset"] == 2

    cancelled = command(harness, upload_id, "cancel", reason="inspector_cancelled")
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["cancel_reason"] == "inspector_cancelled"

    local_id = create_local_job(harness, size_bytes=4).json()["upload_id"]
    send_local_chunk(harness, local_id, 0, b"ab")
    local_paused = command(harness, local_id, "pause")
    assert local_paused.status_code == 200, local_paused.text
    assert local_paused.json()["status"] == "paused"


def test_clear_finished_keeps_unfinished_work(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    completed_id = create_local_job(harness, filename="完成.bin", size_bytes=4).json()["upload_id"]
    send_local_chunk(harness, completed_id, 0, b"abcd")
    assert (
        harness.client.post(
            f"/api/inspection-work/material-uploads/{completed_id}/complete",
            params={"path": str(harness.project)},
        ).status_code
        == 200
    )
    cancelled_id = create_external_job(
        harness, token, device_id="device-one", filename="取消.bin"
    ).json()["upload_id"]
    assert command(harness, cancelled_id, "cancel").status_code == 200
    unfinished_id = create_external_job(
        harness, token, device_id="device-two", filename="進行中.bin"
    ).json()["upload_id"]

    cleared = clear_finished(harness)
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["cleared"] == 2

    remaining = [job["upload_id"] for job in list_jobs(harness).json()["jobs"]]
    assert remaining == [unfinished_id]

    # The unfinished job is still operable after the cleanup.
    assert command(harness, unfinished_id, "pause").status_code == 200
    assert command(harness, completed_id, "pause").status_code == 404


def test_disabled_destination_is_flagged_but_the_job_stays_visible(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_external_job(
        harness, token, device_id="device-one", test_item_id="6.1.2"
    ).json()["upload_id"]

    switched = harness.client.post(
        "/api/inspection-work/mode",
        json={"path": str(harness.project), "test_item_id": "6.1.2", "mode": "joint"},
    )
    assert switched.status_code == 200, switched.text

    job = jobs_by_filename(harness)["external.bin"]
    assert job["upload_id"] == upload_id
    assert job["target"] == "UAV"
    assert job["target_active"] is False
    assert job["test_item_name"] == "地面站盤查"

    # The fixed destination still completes into the disabled work.
    send_ingress_chunk(harness, token, upload_id, 0, b"abcd")
    completed = harness.ingress.post(
        f"{INGRESS_JOBS}/{upload_id}/complete", headers=token_header(token)
    )
    assert completed.status_code == 200, completed.text
    assert jobs_by_filename(harness)["external.bin"]["status"] == "completed"


def test_completed_photo_reports_derived_processing_state(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    png = b"\x89PNG\r\n\x1a\n" + b"upload-center-photo-body"
    created = create_external_job(
        harness,
        token,
        device_id="device-one",
        filename="照片.png",
        size_bytes=len(png),
    )
    upload_id = created.json()["upload_id"]
    send_ingress_chunk(harness, token, upload_id, 0, png)
    completed = harness.ingress.post(
        f"{INGRESS_JOBS}/{upload_id}/complete", headers=token_header(token)
    )
    assert completed.status_code == 200, completed.text

    job = jobs_by_filename(harness)["照片.png"]
    assert job["status"] == "completed"
    assert job["material_id"] == completed.json()["material_id"]
    # The centre reads the derivative state of the committed photo, so a row
    # can say 處理中 until previews exist and then 成功.
    assert job["derived_status"] in ("processing", "done", "failed")


def test_jobs_and_commands_are_scoped_to_their_project_path(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_external_job(harness, token, device_id="device-one").json()["upload_id"]

    other = create_project(
        harness.client,
        tmp_path,
        open_project(harness)["standard_version_id"],
        ["6"],
    )
    other_path = other["path"]

    assert list_jobs(harness, path=other_path).json()["jobs"] == []
    assert command(harness, upload_id, "pause", path=other_path).status_code == 404
    assert command(harness, upload_id, "cancel", path=other_path).status_code == 404
    assert clear_finished(harness, path=other_path).json()["cleared"] == 0
    # The job still belongs to the project that created it.
    assert jobs_by_filename(harness)["external.bin"]["upload_id"] == upload_id
