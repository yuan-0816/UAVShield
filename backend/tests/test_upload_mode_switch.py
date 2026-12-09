"""Mode switches keep upload destinations fixed (ticket 06).

Switching between separate and joint inspection hides one set of works but
never moves, merges or deletes them. A job queued before the switch keeps
completing into its original - now disabled - work, while new jobs may only
use the destinations the current mode enables. Disabled materials stay
addressable for an explicit copy and are never presented as the current work.
"""

from pathlib import Path

from test_local_material_uploads import command, create_job, send_chunk
from test_upload_ingress import (
    PNG_BYTES,
    Harness,
    active_token,
    make_harness,
    open_project,
    token_header,
)
from test_upload_jobs import create_job as create_ingress_job
from test_upload_jobs import send_chunk as send_ingress_chunk

MODE_URL = "/api/inspection-work/mode"
COPY_URL = "/api/inspection-work/materials/copy"


def switch_mode(harness: Harness, mode: str, test_item_id: str = "6.1.2") -> None:
    response = harness.client.post(
        MODE_URL,
        json={"path": str(harness.project), "test_item_id": test_item_id, "mode": mode},
    )
    assert response.status_code == 200, response.text


def read_materials(
    harness: Harness,
    *,
    test_item_id: str = "6.1.2",
    target: str = "UAV",
    include_inactive: bool = False,
):
    params = {"path": str(harness.project), "test_item_id": test_item_id, "target": target}
    if include_inactive:
        params["include_inactive"] = "true"
    return harness.client.get("/api/inspection-work/materials", params=params)


def upload_photo(harness: Harness, token: str, target: str = "UAV"):
    from upload_payloads import upload_ingress_file

    response = upload_ingress_file(
        harness,
        token,
        "切換前照片.png",
        PNG_BYTES,
        "image/png",
        test_item_id="6.1.2",
        target=target,
    )
    assert response.status_code == 200, response.text
    return response.json()


def copy_material(
    harness: Harness,
    material_id: str,
    source: str,
    destination: str,
    test_item_id: str = "6.1.2",
):
    return harness.client.post(
        COPY_URL,
        json={
            "path": str(harness.project),
            "test_item_id": test_item_id,
            "source_target": source,
            "destination_target": destination,
            "material_id": material_id,
        },
    )


def test_local_job_created_before_a_switch_completes_into_the_disabled_work(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)

    upload_id = create_job(harness, test_item_id="6.1.2", target="UAV", size_bytes=10).json()[
        "upload_id"
    ]
    send_chunk(harness, upload_id, 0, b"hello")

    switch_mode(harness, "joint")

    # The job keeps its fixed destination even though UAV is disabled now.
    finished = send_chunk(harness, upload_id, 5, b"world")
    assert finished.status_code == 200, finished.text
    completed = command(harness, upload_id, "complete")
    assert completed.status_code == 200, completed.text
    record = completed.json()

    # The material belongs to the disabled UAV work, not the joint one.
    inactive = read_materials(harness, include_inactive=True)
    assert inactive.status_code == 200, inactive.text
    assert [entry["material_id"] for entry in inactive.json()["files"]] == [record["material_id"]]
    joint = read_materials(harness, target="UAV_GCS")
    assert joint.status_code == 200, joint.text
    assert joint.json()["files"] == []
    stored = (
        harness.project
        / "inspection-materials"
        / "6.1.2"
        / "UAV"
        / "files"
        / f"{record['material_id']}.bin"
    )
    assert stored.read_bytes() == b"helloworld"

    # Reading the disabled work without asking for inactive materials still
    # reports the regular inactive error.
    assert read_materials(harness).status_code == 409

    # New work may only target the work the current mode enables.
    disabled = create_job(harness, test_item_id="6.1.2", target="UAV")
    assert disabled.status_code == 409, disabled.text
    assert disabled.json()["code"] == "inspection_work_inactive"
    enabled = create_job(harness, test_item_id="6.1.2", target="UAV_GCS")
    assert enabled.status_code == 201, enabled.text


def test_external_job_created_before_a_switch_completes_into_the_disabled_work(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    upload_id = create_ingress_job(
        harness, token, test_item_id="6.1.2", target="UAV", size_bytes=10
    ).json()["upload_id"]
    send_ingress_chunk(harness, token, upload_id, 0, b"hello")

    switch_mode(harness, "joint")

    # The external page could already be mid-transfer when the switch happens.
    finished = send_ingress_chunk(harness, token, upload_id, 5, b"world")
    assert finished.status_code == 200, finished.text
    completed = harness.ingress.post(
        f"/upload/api/uploads/{upload_id}/complete", headers=token_header(token)
    )
    assert completed.status_code == 200, completed.text
    record = completed.json()

    inactive = read_materials(harness, include_inactive=True)
    assert inactive.status_code == 200, inactive.text
    assert [entry["material_id"] for entry in inactive.json()["files"]] == [record["material_id"]]
    # The disabled destination is not offered again for a new batch.
    destinations = harness.ingress.get("/upload/api/destinations", headers=token_header(token))
    assert destinations.status_code == 200, destinations.text
    by_id = {item["test_item_id"]: item for item in destinations.json()["destinations"]}
    assert by_id["6.1.2"]["targets"] == ["UAV_GCS"]
    disabled = create_ingress_job(harness, token, test_item_id="6.1.2", target="UAV")
    assert disabled.status_code == 409, disabled.text
    assert disabled.json()["code"] == "inspection_work_inactive"


def test_disabled_material_copies_to_the_current_work_without_deleting_the_source(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)
    source = upload_photo(harness, token)

    switch_mode(harness, "joint")

    copied = copy_material(harness, source["material_id"], "UAV", "UAV_GCS")
    assert copied.status_code == 200, copied.text
    copy = copied.json()
    assert copy["material_id"] != source["material_id"]
    assert copy["original_filename"] == "切換前照片.png"

    # Both materials live on: the disabled source is not moved, merged or
    # deleted, and the current work holds an independent copy.
    source_list = read_materials(harness, include_inactive=True)
    assert source_list.status_code == 200, source_list.text
    assert [entry["material_id"] for entry in source_list.json()["photos"]] == [
        source["material_id"]
    ]
    current = read_materials(harness, target="UAV_GCS")
    assert current.status_code == 200, current.text
    assert [entry["material_id"] for entry in current.json()["photos"]] == [copy["material_id"]]
    assert (
        harness.project
        / "inspection-materials"
        / "6.1.2"
        / "UAV"
        / "photos"
        / f"{source['material_id']}.png"
    ).exists()
    assert (
        harness.project
        / "inspection-materials"
        / "6.1.2"
        / "UAV_GCS"
        / "photos"
        / f"{copy['material_id']}.png"
    ).exists()

    # Copying into a disabled work is refused: the destination must be the
    # currently enabled work.
    switch_mode(harness, "separate")
    back = copy_material(harness, source["material_id"], "UAV", "UAV_GCS")
    assert back.status_code == 409, back.text
    assert back.json()["code"] == "inspection_work_inactive"


def test_no_endpoint_changes_the_destination_of_an_unfinished_job(
    tmp_path: Path,
) -> None:
    from uavshield.openapi import build_openapi_document

    harness = make_harness(tmp_path)
    token = active_token(harness)
    upload_id = create_ingress_job(harness, token, test_item_id="6.1.2", target="UAV").json()[
        "upload_id"
    ]

    # The job resource is read-only: no endpoint accepts a new destination,
    # so a file cannot change owner while it is still being transferred.
    document = build_openapi_document()
    job_paths = {
        path: set(operations)
        for path, operations in document["paths"].items()
        if path.startswith("/upload/api/uploads")
    }
    assert job_paths["/upload/api/uploads/{upload_id}"] == {"get"}
    assert all(
        not operations & {"put", "patch", "delete"}
        for path, operations in job_paths.items()
        if path != "/upload/api/uploads/{upload_id}/chunks"
    )
    job = harness.ingress.get(f"/upload/api/uploads/{upload_id}", headers=token_header(token))
    assert job.status_code == 200, job.text
    assert job.json()["target"] == "UAV"
