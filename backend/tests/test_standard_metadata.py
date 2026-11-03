"""Slice 01: standard version release date and document numbers."""

from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from uavshield.main import create_app


def _client(data_dir: Path) -> TestClient:
    return TestClient(create_app(data_dir=data_dir))


def _write_document(data_dir: Path, document: dict[str, Any]) -> None:
    import json

    base = data_dir / "inspection-standards"
    if document["status"] == "draft":
        directory = base / "drafts"
        name = f"{document['standard_version_id']}.json"
    else:
        directory = base
        name = f"{document['standard_id']}-{document['version']}.json"
    directory.mkdir(parents=True, exist_ok=True)
    (directory / name).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")


def _complete_payload(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "name": "規範",
        "standard_id": "uav-security",
        "version": "2.0",
        "release_date": "2026-01-15",
        "doc_moda_no": "數位韌性字第1155000517號",
        "doc_motc_no": "交航字第11500099111號",
        "chapters": [
            {
                "chapter_id": "6",
                "name": "章節",
                "test_items": [
                    {
                        "test_item_id": "6.1.1",
                        "name": "測項",
                        "targets": ["UAV"],
                        "purpose": "目的",
                        "method": "方法",
                        "criteria": ["條件"],
                        "criteria_logic": "AND",
                    }
                ],
            }
        ],
    }
    payload.update(overrides)
    return payload


def test_activation_requires_release_date_and_both_doc_nos(tmp_path: Path) -> None:
    client = _client(tmp_path)
    created = client.post("/api/standards").json()
    payload = _complete_payload(release_date="", doc_moda_no="  ", doc_motc_no="")
    update = client.put(f"/api/standards/{created['standard_version_id']}", json=payload)

    assert update.status_code == 200
    assert update.json()["release_date"] == ""
    assert update.json()["doc_moda_no"] == ""
    assert update.json()["doc_motc_no"] == ""

    response = client.post(f"/api/standards/{created['standard_version_id']}/activate")

    assert response.status_code == 422
    paths = {issue["field_path"] for issue in response.json()["issues"]}
    assert {"release_date", "doc_moda_no", "doc_motc_no"} <= paths


def test_activation_rejects_malformed_release_date(tmp_path: Path) -> None:
    client = _client(tmp_path)
    created = client.post("/api/standards").json()
    client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=_complete_payload(release_date="2026-13-40"),
    )

    response = client.post(f"/api/standards/{created['standard_version_id']}/activate")

    assert response.status_code == 422
    assert any(issue["field_path"] == "release_date" for issue in response.json()["issues"])


def test_old_document_without_metadata_shows_blank_and_blocks_activation(
    tmp_path: Path,
) -> None:
    client = _client(tmp_path)
    legacy: dict[str, Any] = {
        "standard_version_id": "00000000-0000-0000-0000-000000000001",
        "standard_id": "uav-security",
        "name": "規範 1.0",
        "version": "1.0",
        "status": "draft",
        "structure_locked": False,
        "locked_at": None,
        "last_corrected_at": None,
        "chapters": [],
    }
    _write_document(tmp_path, legacy)

    reopened = client.get("/api/standards/00000000-0000-0000-0000-000000000001").json()

    assert reopened.get("release_date", "") == ""
    assert reopened.get("doc_moda_no", "") == ""
    assert reopened.get("doc_motc_no", "") == ""

    response = client.post("/api/standards/00000000-0000-0000-0000-000000000001/activate")

    assert response.status_code == 422
    paths = {issue["field_path"] for issue in response.json()["issues"]}
    assert {"release_date", "doc_moda_no", "doc_motc_no"} <= paths


def test_errata_corrects_metadata_and_displays_immediately(tmp_path: Path) -> None:
    client = _client(tmp_path)
    locked: dict[str, Any] = {
        "standard_version_id": "00000000-0000-0000-0000-000000000001",
        "standard_id": "uav-security",
        "name": "規範 2.0",
        "version": "2.0",
        "release_date": "",
        "doc_moda_no": "",
        "doc_motc_no": "",
        "status": "active",
        "structure_locked": True,
        "locked_at": "2026-03-01T00:00:00+08:00",
        "last_corrected_at": None,
        "copied_from_standard_version_id": None,
        "chapters": [],
    }
    _write_document(tmp_path, locked)

    response = client.patch(
        "/api/standards/00000000-0000-0000-0000-000000000001/errata",
        json={
            "release_date": {"old": "", "new": "2026-01-15"},
            "doc_moda_no": {"old": "", "new": "  數位韌性字第1155000517號  "},
            "doc_motc_no": {"old": "", "new": "交航字第11500099111號"},
        },
    )

    assert response.status_code == 200
    corrected = response.json()
    assert corrected["release_date"] == "2026-01-15"
    assert corrected["doc_moda_no"] == "數位韌性字第1155000517號"
    assert corrected["doc_motc_no"] == "交航字第11500099111號"

    reopened = client.get("/api/standards/00000000-0000-0000-0000-000000000001").json()
    assert reopened["release_date"] == "2026-01-15"
    assert reopened["doc_moda_no"] == "數位韌性字第1155000517號"
