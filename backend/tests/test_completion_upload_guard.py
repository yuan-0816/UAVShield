"""Completion guard against unfinished uploads (ticket 08).

Completion only checks jobs whose fixed destination is the work being
completed. Waiting, transferring, paused, reselect and verifying jobs block
the command; derivative processing and already committed material do not.
The backend re-checks inside the completion lock so a new job cannot slip in
between the browser's warning and the save.
"""

import threading
import time
from pathlib import Path
from typing import Any

from test_inspection_work_completion import (
    PERIOD,
    complete,
    pass_scenario,
    put_work,
    save_valid,
    stored_work,
)
from test_inspection_work_materials import PNG_BYTES
from test_project_upload_center import command, create_external_job, jobs_by_filename
from test_upload_ingress import Harness, active_token, make_harness, token_header
from test_upload_jobs import send_chunk as send_ingress_chunk

INGRESS_JOBS = "/upload/api/uploads"
CENTER = "/api/projects/upload-jobs"
FLOW_PROBLEMS = "/api/inspection-work/flow-problems"


def prepare_valid_work(harness: Harness) -> dict[str, Any]:
    saved = save_valid(harness.client, harness.project)
    assert saved.status_code == 200, saved.text
    return saved.json()


def receiving(harness: Harness, action: str, *, target: str = "UAV") -> Any:
    return harness.client.post(
        f"{CENTER}/receiving/{action}",
        params={
            "path": str(harness.project),
            "test_item_id": "6.1.1",
            "target": target,
        },
    )


def flow_problem_count(harness: Harness) -> int:
    response = harness.client.get(
        FLOW_PROBLEMS,
        params={"path": str(harness.project), "test_item_id": "6.1.1", "target": "UAV"},
    )
    assert response.status_code == 200, response.text
    return response.json()["count"]


def test_completion_is_refused_while_the_destination_has_unfinished_uploads(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    saved = prepare_valid_work(harness)
    upload_id = create_external_job(
        harness, token, device_id="device-one", filename="外部.bin"
    ).json()["upload_id"]

    blocked = complete(harness.client, harness.project, saved["revision"])
    assert blocked.status_code == 409, blocked.text
    payload = blocked.json()
    assert payload["code"] == "inspection_work_uploads_pending"
    assert payload["message_key"] == "errors.inspectionWork.uploadsPending"
    assert payload["params"]["count"] == "1"
    assert payload["params"]["upload_ids"] == upload_id
    assert payload["jobs"] == [
        {
            "upload_id": upload_id,
            "original_filename": "外部.bin",
            "status": "pending",
            "source": "device-one",
        }
    ]
    # The refusal changes no work state and adds no inspection problem.
    assert stored_work(harness.project)["status"] != "completed"
    assert "problems" not in payload

    assert command(harness, upload_id, "cancel", reason="inspector_cancelled").status_code == 200
    done = complete(harness.client, harness.project, saved["revision"])
    assert done.status_code == 200, done.text
    assert stored_work(harness.project)["status"] == "completed"


def test_upload_warning_and_failure_do_not_add_inspection_problems(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    saved = prepare_valid_work(harness)
    upload_id = create_external_job(
        harness, token, device_id="device-one", filename="警告.bin"
    ).json()["upload_id"]
    before = flow_problem_count(harness)

    blocked = complete(harness.client, harness.project, saved["revision"])
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["code"] == "inspection_work_uploads_pending"
    assert flow_problem_count(harness) == before

    # A failed upload is likewise not an inspection problem.
    assert command(harness, upload_id, "cancel").status_code == 200
    done = complete(harness.client, harness.project, saved["revision"])
    assert done.status_code == 200, done.text
    assert flow_problem_count(harness) == before


def test_verifying_and_ready_jobs_block_but_a_committed_photo_does_not(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    saved = prepare_valid_work(harness)

    verifying_id = create_external_job(
        harness, token, device_id="device-one", filename="驗證.bin", size_bytes=4
    ).json()["upload_id"]
    send_ingress_chunk(harness, token, verifying_id, 0, b"abcd")
    job = harness.app.state.upload_jobs.get(str(harness.project), verifying_id)
    harness.app.state.upload_jobs.mark_verifying(job)

    blocked = complete(harness.client, harness.project, saved["revision"])
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["jobs"][0]["status"] == "verifying"
    assert stored_work(harness.project)["status"] != "completed"
    assert command(harness, verifying_id, "cancel").status_code == 200

    # A committed photo may still be making thumbnails: derivative work is
    # not an unfinished upload and must not block completion.
    photo = create_external_job(
        harness,
        token,
        device_id="device-two",
        filename="照片.png",
        size_bytes=len(PNG_BYTES),
    ).json()["upload_id"]
    send_ingress_chunk(harness, token, photo, 0, PNG_BYTES)
    committed = harness.ingress.post(
        f"{INGRESS_JOBS}/{photo}/complete", headers=token_header(token)
    )
    assert committed.status_code == 200, committed.text
    listed = jobs_by_filename(harness)["照片.png"]
    assert listed["status"] == "completed"
    assert listed["derived_status"] in ("processing", "done", "failed")

    done = complete(harness.client, harness.project, saved["revision"])
    assert done.status_code == 200, done.text


def test_a_disabled_destination_upload_does_not_block_the_active_work(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    # The job fixed its destination to the separate UAV work of 6.1.2.
    create_external_job(
        harness,
        token,
        device_id="device-one",
        filename="舊工作.bin",
        test_item_id="6.1.2",
        target="UAV",
    )
    switched = harness.client.post(
        "/api/inspection-work/mode",
        json={"path": str(harness.project), "test_item_id": "6.1.2", "mode": "joint"},
    )
    assert switched.status_code == 200, switched.text
    assert jobs_by_filename(harness)["舊工作.bin"]["target_active"] is False

    saved = put_work(
        harness.client,
        harness.project,
        0,
        test_item_id="6.1.2",
        work_target="UAV_GCS",
        common_steps=[],
        scenarios=[pass_scenario()],
        tools_state="na",
        condition_values={"0": True},
        period=PERIOD,
    )
    assert saved.status_code == 200, saved.text
    done = complete(
        harness.client,
        harness.project,
        saved.json()["revision"],
        test_item_id="6.1.2",
        work_target="UAV_GCS",
    )
    assert done.status_code == 200, done.text


def test_pause_receiving_rejects_new_external_jobs_until_resumed(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    assert receiving(harness, "pause").status_code == 200

    rejected = create_external_job(harness, token, device_id="device-one")
    assert rejected.status_code == 409, rejected.text
    assert rejected.json()["code"] == "upload_destination_paused"

    # The inspector's own local queue is not an external upload.
    local = harness.client.post(
        "/api/inspection-work/material-uploads",
        params={"path": str(harness.project)},
        json={
            "test_item_id": "6.1.1",
            "target": "UAV",
            "filename": "本機.bin",
            "content_type": "application/octet-stream",
            "size_bytes": 4,
            "fingerprint": "local-paused",
        },
    )
    assert local.status_code == 201, local.text

    resumed = receiving(harness, "resume")
    assert resumed.status_code == 200
    assert create_external_job(harness, token, device_id="device-two").status_code == 201


def test_pause_receiving_then_cancelling_leaves_no_unfinished_job(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_external_job(
        harness, token, device_id="device-one", filename="待取消.bin"
    ).json()["upload_id"]

    assert receiving(harness, "pause").status_code == 200
    assert create_external_job(harness, token, device_id="device-two").status_code == 409
    assert command(harness, upload_id, "cancel", reason="inspector_cancelled").status_code == 200

    remaining = harness.client.get(CENTER, params={"path": str(harness.project)}).json()
    assert [job["status"] for job in remaining["jobs"]] == ["cancelled"]
    assert receiving(harness, "resume").status_code == 200
    assert create_external_job(harness, token, device_id="device-three").status_code == 201


class ObservedGate:
    """A real mutex that reports when the completion guard holds it."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.held = threading.Event()
        self.release = threading.Event()

    def __enter__(self) -> ObservedGate:
        self._lock.acquire()
        self.held.set()
        assert self.release.wait(10), "test never released the completion gate"
        return self

    def __exit__(self, *_: object) -> None:
        self._lock.release()


def test_completion_and_job_creation_are_serialized_by_the_guard(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    saved = prepare_valid_work(harness)
    registry = harness.app.state.upload_jobs
    gate = ObservedGate()
    registry._gate = gate  # type: ignore[attr-defined]

    outcome: dict[str, Any] = {}

    def finish() -> None:
        outcome["complete"] = complete(harness.client, harness.project, saved["revision"])

    def create() -> None:
        outcome["create"] = create_external_job(
            harness, token, device_id="device-one", filename="競態.bin"
        )

    finisher = threading.Thread(target=finish)
    finisher.start()
    assert gate.held.wait(10), "completion never reached the guard"

    creator = threading.Thread(target=create)
    creator.start()
    # A new job cannot insert while completion holds the atomic boundary.
    time.sleep(0.2)
    assert creator.is_alive()
    assert "create" not in outcome

    gate.release.set()
    finisher.join(10)
    creator.join(10)
    assert not finisher.is_alive() and not creator.is_alive()
    assert outcome["complete"].status_code == 200, outcome["complete"].text
    # The waiting job creation resumes after the atomic boundary and now sees
    # a completed work, so no new work can be inserted behind the completion.
    assert outcome["create"].status_code == 409, outcome["create"].text
    assert outcome["create"].json()["code"] == "inspection_work_completed"
    assert stored_work(harness.project)["status"] == "completed"
