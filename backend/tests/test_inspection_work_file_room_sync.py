"""Batch upload resilience and file room synchronisation (ticket 15)."""

from pathlib import Path
from typing import Any, BinaryIO, cast

import pytest

from test_inspection_work_materials import (
    JPEG_BYTES,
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
    assert created.status_code == 201, created.text

    target_root = project / "inspection-materials" / "6.1.1" / "UAV"
    pending = target_root / ".pending"
    pending.mkdir(parents=True, exist_ok=True)
    (pending / "abcd1234.part").write_bytes(b"unfinished staging bytes")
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
    assert (pending / "abcd1234.part").exists()

    stored = stored_materials(project)
    assert set(stored["6.1.1"]["UAV"]["files"]) == set()
    assert (project / "inspection-materials" / "6.1.2" / "GCS" / "files" / "別的對象.pcap").exists()


def test_scan_marks_lost_registered_file_missing_and_confirm_hides_it(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    created = upload(client, project, "封包.pcap", b"raw capture bytes", "application/octet-stream")
    assert created.status_code == 201, created.text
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
    assert first.status_code == 201, first.text
    assert raw.status_code == 201, raw.text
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
    assert retried.status_code == 201, retried.text
    assert retried.json()["serial"] == 2

    relisted = material_list(client, project)
    photos = relisted.json()["photos"]
    assert [entry["original_filename"] for entry in photos] == ["好照片.png", "壞照片.jpg"]
    assert [entry["serial"] for entry in photos] == [1, 2]
    assert not pending.exists() or list(pending.iterdir()) == []


class InterruptedStream:
    """A client connection that dies after handing over the first bytes."""

    def __init__(self, head: bytes) -> None:
        self._head = head

    def read(self, size: int = -1) -> bytes:
        if self._head:
            chunk, self._head = self._head, b""
            return chunk[:size] if size > 0 else chunk
        raise OSError("connection reset")


def test_interrupted_transfer_leaves_no_staging_or_registered_material(
    tmp_path: Path,
) -> None:
    from uavshield.inspection_work.material_storage import MaterialWriteError
    from uavshield.inspection_work.service import InspectionWorkService
    from uavshield.standards.repository import StandardsRepository

    client, project = prepare_project(tmp_path)
    service = InspectionWorkService(StandardsRepository(tmp_path / "shared-data"))

    with pytest.raises(MaterialWriteError):
        service.upload_material(
            str(project),
            "6.1.1",
            "UAV",
            "中斷的照片.png",
            "image/png",
            cast(BinaryIO, InterruptedStream(PNG_BYTES[:10])),
        )

    materials_root = project / "inspection-materials" / "6.1.1" / "UAV"
    pending = materials_root / ".pending"
    assert not pending.exists() or list(pending.iterdir()) == []
    assert not (materials_root / "photos").exists()
    assert not (materials_root / "files").exists()
    assert stored_materials(project) == {}

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    assert listed.json()["photos"] == []

    retried = upload(client, project, "中斷的照片.png", PNG_BYTES, "image/png")
    assert retried.status_code == 201, retried.text
    assert retried.json()["serial"] == 1
    assert not pending.exists() or list(pending.iterdir()) == []


class ChunkedStream:
    """Reads only ever receive a bounded size: the source is never drained at once."""

    def __init__(self, chunk: bytes, count: int) -> None:
        self._chunk = chunk
        self._remaining = count

    def read(self, size: int = -1) -> bytes:
        assert size > 0, "upload must not read the whole stream in one call"
        if self._remaining == 0:
            return b""
        self._remaining -= 1
        return self._chunk[:size]


def test_large_streaming_upload_completes_without_size_cap(tmp_path: Path) -> None:
    from uavshield.inspection_work.service import InspectionWorkService
    from uavshield.standards.repository import StandardsRepository

    client, project = prepare_project(tmp_path)
    service = InspectionWorkService(StandardsRepository(tmp_path / "shared-data"))
    chunk = JPEG_BYTES + b"\x00" * (1024 * 1024 - len(JPEG_BYTES))
    chunks = 32
    stream = ChunkedStream(chunk, chunks)

    record = service.upload_material(
        str(project),
        "6.1.1",
        "UAV",
        "全景.jpg",
        "image/jpeg",
        cast(BinaryIO, stream),
    )

    assert record.kind == "photo"
    assert record.size_bytes == len(chunk) * chunks
    stored = (
        project / "inspection-materials" / "6.1.1" / "UAV" / "photos" / f"{record.material_id}.jpg"
    )
    assert stored.stat().st_size == len(chunk) * chunks

    listed = material_list(client, project)
    assert listed.status_code == 200, listed.text
    assert listed.json()["photos"][0]["size_bytes"] == len(chunk) * chunks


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
