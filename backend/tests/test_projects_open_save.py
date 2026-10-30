"""Open, edit, and save project core (ticket 11)."""

import json
import shutil
import uuid
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from uavshield.main import create_app


def photo_group_payload() -> dict[str, Any]:
    return {
        "id": "photos",
        "display_name": "照片",
        "fields": [
            {
                "id": "uav.photos",
                "display_name": "UAV 照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "uav.front",
                        "display_name": "UAV 正面",
                        "requirement": "required_before_report",
                    }
                ],
            },
            {
                "id": "gcs.photos",
                "display_name": "GCS 照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "gcs.front",
                        "display_name": "GCS 正面",
                        "requirement": "required_before_report",
                    }
                ],
            },
            {
                "id": "environment.photos",
                "display_name": "環境照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "environment.overview",
                        "display_name": "檢測環境總覽",
                        "requirement": "required_before_report",
                    }
                ],
            },
        ],
    }


def seed_catalog(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "委託單位",
                        "field_type": "single_line_text",
                        "requirement": "optional",
                    },
                ],
            },
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=payload)
    assert response.status_code == 200


def seed_active_standard(client: TestClient) -> dict[str, Any]:
    created = client.post("/api/standards").json()
    put = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={
            "name": "無人機資安規範",
            "standard_id": "uav-security",
            "version": "1.0",
            "release_date": "2026-01-15",
            "doc_moda_no": "數位韌性字第1155000517號",
            "doc_motc_no": "交航字第11500099111號",
            "chapters": [
                {
                    "chapter_id": "8.1",
                    "name": "一般安全",
                    "test_items": [
                        {
                            "test_item_id": "8.1.1",
                            "name": "測項",
                            "targets": ["UAV"],
                            "purpose": "目的",
                            "method": "方法",
                            "criteria": ["條件"],
                            "criteria_logic": "AND",
                        }
                    ],
                },
                {
                    "chapter_id": "6",
                    "name": "無人機系統",
                    "test_items": [
                        {
                            "test_item_id": "6.1.1",
                            "name": "測項",
                            "targets": ["GCS"],
                            "purpose": "目的",
                            "method": "方法",
                            "criteria": ["條件"],
                            "criteria_logic": "OR",
                        }
                    ],
                },
            ],
        },
    )
    assert put.status_code == 200
    activated = client.post(f"/api/standards/{created['standard_version_id']}/activate")
    assert activated.status_code == 200
    return activated.json()


def make_client(tmp_path: Path) -> tuple[TestClient, Path]:
    data_dir = tmp_path / "shared-data"
    parent = tmp_path / "projects-parent"
    parent.mkdir(exist_ok=True)
    return TestClient(create_app(data_dir=data_dir)), parent


def create_project(client: TestClient, parent: Path, standard_id: str) -> dict[str, Any]:
    response = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard_id,
            "chapter_ids": ["6"],
            "values": {"client.name": "委託單位"},
        },
    )
    assert response.status_code == 201
    return response.json()


def test_open_project_returns_identity_and_values(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    response = client.post("/api/projects/open", json={"path": str(target)})

    assert response.status_code == 200
    body = response.json()
    assert body["project_id"] == created["project_id"]
    assert body["name"] == "測試專案"
    assert body["path"] == str(target.resolve())
    assert body["standard_id"] == "uav-security"
    assert body["standard_version"] == "1.0"
    assert body["chapter_ids"] == ["6"]
    assert body["values"] == {"client.name": "委託單位"}


def test_open_moved_folder_still_opens_by_content(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    moved = parent / "manual-rename"
    target.rename(moved)

    response = client.post("/api/projects/open", json={"path": str(moved)})

    assert response.status_code == 200
    assert response.json()["project_id"] == created["project_id"]


def test_open_missing_project_json_returns_not_found(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    seed_active_standard(client)
    empty = parent / "empty-folder"
    empty.mkdir()

    response = client.post("/api/projects/open", json={"path": str(empty)})

    assert response.status_code == 404
    assert response.json()["code"] == "project_not_found"


def test_open_corrupt_project_json_does_not_modify(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    (target / "project.json").write_text("{not json", encoding="utf-8")

    response = client.post("/api/projects/open", json={"path": str(target)})

    assert response.status_code == 422
    assert response.json()["code"] == "project_corrupt"
    assert (target / "project.json").read_text(encoding="utf-8") == "{not json"


def test_open_incomplete_structure_reports_missing(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    shutil.rmtree(target / "reports" / "drafts")

    response = client.post("/api/projects/open", json={"path": str(target)})

    assert response.status_code == 422
    assert response.json()["code"] == "project_incomplete"


def test_open_missing_standard_is_rejected(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    stored["standard_version_id"] = str(uuid.uuid4())
    (target / "project.json").write_text(json.dumps(stored, ensure_ascii=False), encoding="utf-8")

    response = client.post("/api/projects/open", json={"path": str(target)})

    assert response.status_code == 404
    assert response.json()["code"] == "standard_not_found"


def test_open_relative_path_is_rejected(tmp_path: Path) -> None:
    client, _ = make_client(tmp_path)
    seed_catalog(client)
    seed_active_standard(client)

    response = client.post("/api/projects/open", json={"path": "relative/path"})

    assert response.status_code == 422
    assert response.json()["code"] == "project_path_invalid"


def test_save_rename_orders_chapters_and_normalizes(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    old_folder = target.name

    response = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "改名專案",
            "chapter_ids": ["6", "8.1"],
            "values": {"client.name": "  甲  乙  "},
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "改名專案"
    assert body["chapter_ids"] == ["8.1", "6"]
    assert body["values"] == {"client.name": "甲 乙"}
    assert Path(body["path"]).name == old_folder
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["name"] == "改名專案"
    assert stored["project_id"] == created["project_id"]
    assert stored["chapter_ids"] == ["8.1", "6"]
    reopened = client.post("/api/projects/open", json={"path": str(target)})
    assert reopened.status_code == 200
    assert reopened.json()["name"] == "改名專案"


def test_save_rejects_empty_scope_and_bad_name(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    empty_scope = client.put(
        "/api/projects/save",
        json={"path": str(target), "name": "改名", "chapter_ids": [], "values": {}},
    )
    assert empty_scope.status_code == 422

    bad_name = client.put(
        "/api/projects/save",
        json={"path": str(target), "name": "a/b", "chapter_ids": ["6"], "values": {}},
    )
    assert bad_name.status_code == 422

    unknown_chapter = client.put(
        "/api/projects/save",
        json={"path": str(target), "name": "改名", "chapter_ids": ["9.9"], "values": {}},
    )
    assert unknown_chapter.status_code == 422


def test_save_bad_value_does_not_wipe_stored(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    response = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "改名",
            "chapter_ids": ["6"],
            "values": {"unknown.field": "x"},
        },
    )

    assert response.status_code == 422
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["values"] == {"client.name": "委託單位"}
