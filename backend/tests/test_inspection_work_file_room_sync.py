"""Batch upload resilience and file room synchronisation (ticket 15)."""

from pathlib import Path
from typing import Any

from test_inspection_work_materials import (
    PNG_BYTES,
    material_list,
    prepare_project,
    stored_materials,
    upload,
)


def scan(client: Any, project: Path, test_item_id: str = "6.1.1", target: str = "UAV") -> Any:
    return client.post(
        "/api/inspection-work/materials/scan",
        json={"path": str(project), "test_item_id": test_item_id, "target": target},
    )


def confirm_missing(
    client: Any, project: Path, material_id: str, test_item_id: str = "6.1.1", target: str = "UAV"
) -> Any:
    return client.post(
        "/api/inspection-work/materials/confirm-missing",
        json={
            "path": str(project),
            "test_item_id": test_item_id,
            "target": target,
            "material_id": material_id,
        },
    )


def test_scan_registers_external_file_written_into_file_room(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    files_dir = project / "inspection-materials" / "6.1.1" / "UAV" / "files"
    files_dir.mkdir(parents=True)
    payload = b"\xd4\xc3\xb2\xa1 external raw data"
    (files_dir / "外部封包.pcap").write_bytes(payload)

    response = scan(client, project)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["test_item_id"] == "6.1.1"
    assert body["target"] == "UAV"
    assert body["photos"] == []
    assert len(body["files"]) == 1
    record = body["files"][0]
    assert record["kind"] == "file"
    assert record["serial"] == 1
    assert record["display_name"] == "檔案_001"
    assert record["original_filename"] == "外部封包.pcap"
    assert record["size_bytes"] == len(payload)
    assert record["presence"] == "normal"

    metadata = stored_materials(project)["6.1.1"]["UAV"]["files"]
    assert len(metadata) == 1
    stored = next(iter(metadata.values()))
    assert stored["original_filename"] == "外部封包.pcap"
    assert stored["relative_path"] == ("inspection-materials/6.1.1/UAV/files/外部封包.pcap")
    assert stored["size_bytes"] == len(payload)

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    assert [entry["original_filename"] for entry in listed.json()["files"]] == ["外部封包.pcap"]


def test_scan_keeps_registered_materials_and_ignores_pending_and_other_folders(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "已上傳.png", PNG_BYTES, "image/png")
    assert created.status_code == 200, created.text

    jobs = project / "inspection-materials" / ".upload-jobs"
    jobs.mkdir(parents=True, exist_ok=True)
    (jobs / "abcd1234.part").write_bytes(b"unfinished staging bytes")
    other_target = project / "inspection-materials" / "6.1.2" / "GCS" / "files"
    other_target.mkdir(parents=True, exist_ok=True)
    (other_target / "別的對象.pcap").write_bytes(b"other target data")

    response = scan(client, project)

    assert response.status_code == 200, response.text
    body = response.json()
    assert [entry["original_filename"] for entry in body["files"]] == []
    assert [entry["material_id"] for entry in body["photos"]] == [created.json()["material_id"]]

    files_dir = project / "inspection-materials" / "6.1.1" / "UAV" / "files"
    assert not files_dir.exists()
    assert (jobs / "abcd1234.part").exists()

    stored = stored_materials(project)
    assert set(stored["6.1.1"]["UAV"]["files"]) == set()
    assert (project / "inspection-materials" / "6.1.2" / "GCS" / "files" / "別的對象.pcap").exists()


def test_scan_marks_lost_registered_file_missing_and_confirm_hides_it(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "封包.pcap", b"raw capture bytes", "application/octet-stream")
    assert created.status_code == 200, created.text
    material_id = created.json()["material_id"]
    stored_path = (
        project / "inspection-materials" / "6.1.1" / "UAV" / "files" / f"{material_id}.pcap"
    )
    assert stored_path.exists()
    stored_path.unlink()

    scanned = scan(client, project)
    assert scanned.status_code == 200, scanned.text
    body = scanned.json()
    assert len(body["files"]) == 1
    record = body["files"][0]
    assert record["material_id"] == material_id
    assert record["presence"] == "missing"
    assert record["display_name"] == "檔案_001"
    assert record["original_filename"] == "封包.pcap"

    metadata = stored_materials(project)["6.1.1"]["UAV"]["files"][material_id]
    assert metadata["presence"] == "missing"
    assert metadata["relative_path"] == (f"inspection-materials/6.1.1/UAV/files/{material_id}.pcap")

    confirmed = confirm_missing(client, project, material_id)
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["presence"] == "missing_confirmed"
    assert stored_materials(project)["6.1.1"]["UAV"]["files"][material_id]["presence"] == (
        "missing_confirmed"
    )

    listed = material_list(client, project)
    assert listed.json()["files"][0]["presence"] == "missing_confirmed"

    rescan = scan(client, project)
    assert rescan.status_code == 200, rescan.text
    assert rescan.json()["files"][0]["presence"] == "missing_confirmed"
    assert len(rescan.json()["files"]) == 1


def test_confirm_missing_is_rejected_while_the_file_still_exists(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "封包.pcap", b"raw capture bytes", "application/octet-stream")
    material_id = created.json()["material_id"]

    response = confirm_missing(client, project, material_id)

    assert response.status_code == 422, response.text
    assert response.json()["code"] == "material_not_missing"
    assert response.json()["field_path"] == "material_id"
    assert stored_materials(project)["6.1.1"]["UAV"]["files"][material_id]["presence"] == ("normal")

    unknown = confirm_missing(client, project, "0" * 32)
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "material_not_found"


def test_scan_restores_presence_when_an_external_file_returns(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "封包.pcap", b"raw capture bytes", "application/octet-stream")
    material_id = created.json()["material_id"]
    stored_path = (
        project / "inspection-materials" / "6.1.1" / "UAV" / "files" / f"{material_id}.pcap"
    )
    stored_path.unlink()
    scan(client, project)
    confirm_missing(client, project, material_id)

    stored_path.write_bytes(b"raw capture bytes")

    rescan = scan(client, project)
    assert rescan.status_code == 200, rescan.text
    assert rescan.json()["files"][0]["presence"] == "normal"
    assert stored_materials(project)["6.1.1"]["UAV"]["files"][material_id]["presence"] == ("normal")


def test_partial_batch_failure_keeps_uploaded_materials_and_retry_completes(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)

    first = upload(client, project, "好照片.png", PNG_BYTES, "image/png")
    raw = upload(
        client, project, "封包.pcap", b"\xd4\xc3\xb2\xa1 mixed batch", "application/octet-stream"
    )
    broken = upload(client, project, "壞照片.jpg", b"not an image", "image/jpeg")
    assert first.status_code == 200, first.text
    assert raw.status_code == 200, raw.text
    assert broken.status_code == 422, broken.text

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    body = listed.json()
    assert [entry["original_filename"] for entry in body["photos"]] == ["好照片.png"]
    assert body["photos"][0]["serial"] == 1
    assert [entry["original_filename"] for entry in body["files"]] == ["封包.pcap"]
    assert body["files"][0]["serial"] == 1

    pending = project / "inspection-materials" / "6.1.1" / "UAV" / ".pending"
    assert not pending.exists() or list(pending.iterdir()) == []

    retried = upload(client, project, "壞照片.jpg", PNG_BYTES, "image/png")
    assert retried.status_code == 200, retried.text
    assert retried.json()["serial"] == 2

    relisted = material_list(client, project)
    photos = relisted.json()["photos"]
    assert [entry["original_filename"] for entry in photos] == ["好照片.png", "壞照片.jpg"]
    assert [entry["serial"] for entry in photos] == [1, 2]
    assert not pending.exists() or list(pending.iterdir()) == []


BASE = "/api/inspection-work/material-uploads"


def start_job(client: Any, project: Path, filename: str, content: bytes, content_type: str) -> Any:
    from upload_payloads import fingerprint

    return client.post(
        BASE,
        params={"path": str(project)},
        json={
            "test_item_id": "6.1.1",
            "target": "UAV",
            "filename": filename,
            "content_type": content_type,
            "size_bytes": len(content),
            "fingerprint": fingerprint(content),
        },
    )


def test_interrupted_transfer_keeps_resumable_chunks_and_registers_nothing(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    created = start_job(client, project, "中斷的照片.png", PNG_BYTES, "image/png")
    assert created.status_code == 201, created.text
    upload_id = created.json()["upload_id"]
    first = PNG_BYTES[:10]
    partial = client.put(
        f"{BASE}/{upload_id}/chunks",
        params={"path": str(project), "offset": 0},
        headers={"Content-Type": "application/octet-stream"},
        content=first,
    )
    assert partial.status_code == 200, partial.text

    incomplete = client.post(f"{BASE}/{upload_id}/complete", params={"path": str(project)})
    assert incomplete.status_code == 409, incomplete.text
    assert incomplete.json()["code"] == "upload_not_ready"

    materials_root = project / "inspection-materials" / "6.1.1" / "UAV"
    assert not (materials_root / "photos").exists()
    assert not (materials_root / "files").exists()
    assert stored_materials(project) == {}

    staged = project / "inspection-materials" / ".upload-jobs" / f"{upload_id}.part"
    assert staged.read_bytes() == first

    rest = client.put(
        f"{BASE}/{upload_id}/chunks",
        params={"path": str(project), "offset": len(first)},
        headers={"Content-Type": "application/octet-stream"},
        content=PNG_BYTES[len(first) :],
    )
    assert rest.status_code == 200, rest.text
    retried = client.post(f"{BASE}/{upload_id}/complete", params={"path": str(project)})
    assert retried.status_code == 200, retried.text
    assert retried.json()["serial"] == 1
    assert not staged.exists()

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    assert [entry["original_filename"] for entry in listed.json()["photos"]] == ["中斷的照片.png"]


def test_scan_and_confirm_missing_endpoints_are_in_openapi_schema() -> None:
    from uavshield.main import create_app

    schema = create_app().openapi()

    scan_paths = schema["paths"]["/api/inspection-work/materials/scan"]
    assert set(scan_paths) == {"post"}
    assert scan_paths["post"]["operationId"] == (
        "scan_materials_api_inspection_work_materials_scan_post"
    )
    confirm_paths = schema["paths"]["/api/inspection-work/materials/confirm-missing"]
    assert set(confirm_paths) == {"post"}
    assert confirm_paths["post"]["operationId"] == (
        "confirm_material_missing_api_inspection_work_materials_confirm_missing_post"
    )
