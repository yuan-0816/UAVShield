"""Formal inspection work read and write (ticket 01)."""

import json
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
                    {"id": "uav.front", "display_name": "UAV 正面", "requirement": "optional"}
                ],
            },
            {
                "id": "gcs.photos",
                "display_name": "GCS 照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {"id": "gcs.front", "display_name": "GCS 正面", "requirement": "optional"}
                ],
            },
            {
                "id": "environment.photos",
                "display_name": "環境照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "environment.overview",
                        "display_name": "環境總覽",
                        "requirement": "optional",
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
                        "photo_slots": [],
                    },
                ],
            },
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=payload)
    assert response.status_code == 200


def make_test_item(
    test_item_id: str, name: str, targets: list[str], logic: str = "AND"
) -> dict[str, Any]:
    return {
        "test_item_id": test_item_id,
        "name": name,
        "targets": targets,
        "purpose": "目的",
        "method": "方法",
        "criteria": ["條件"],
        "criteria_logic": logic,
    }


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
                    "chapter_id": "6",
                    "name": "無人機系統",
                    "test_items": [
                        make_test_item("6.1.1", "機體盤查", ["UAV"]),
                        make_test_item("6.1.2", "地面站盤查", ["UAV", "GCS"], "OR"),
                    ],
                },
                {
                    "chapter_id": "8.1",
                    "name": "一般安全",
                    "test_items": [make_test_item("8.1.1", "通行防護", ["GCS"])],
                },
                {
                    "chapter_id": "8.2",
                    "name": "進階安全",
                    "test_items": [make_test_item("8.2.1", "進階驗證", ["UAV", "GCS"])],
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


def create_project(
    client: TestClient, parent: Path, standard_version_id: str, chapter_ids: list[str]
) -> dict[str, Any]:
    response = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard_version_id,
            "chapter_ids": chapter_ids,
            "values": {},
        },
    )
    assert response.status_code == 201
    return response.json()


def read_stored_work(target: Path) -> dict[str, Any]:
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    return document["inspection_work"]


def test_workspace_prepares_legal_works_for_scope(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    response = client.get("/api/inspection-work/workspace", params={"path": str(target)})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["project_id"] == created["project_id"]
    assert body["standard_version_id"] == standard["standard_version_id"]
    assert body["chapter_ids"] == ["6", "8.1"]
    assert [chapter["chapter_id"] for chapter in body["chapters"]] == ["6", "8.1"]

    first_chapter = body["chapters"][0]
    assert first_chapter["name"] == "無人機系統"
    uav_only, dual = first_chapter["test_items"]
    assert uav_only["test_item_id"] == "6.1.1"
    assert uav_only["name"] == "機體盤查"
    assert uav_only["targets"] == ["UAV"]
    assert uav_only["mode"] is None
    assert [(work["target"], work["status"], work["is_active"]) for work in uav_only["works"]] == [
        ("UAV", "not_started", True)
    ]

    assert dual["test_item_id"] == "6.1.2"
    assert dual["targets"] == ["UAV", "GCS"]
    assert dual["mode"] == "separate"
    assert [(work["target"], work["is_active"]) for work in dual["works"]] == [
        ("UAV", True),
        ("GCS", True),
    ]

    gcs_only = body["chapters"][1]["test_items"][0]
    assert gcs_only["test_item_id"] == "8.1.1"
    assert gcs_only["targets"] == ["GCS"]
    assert [work["target"] for work in gcs_only["works"]] == ["GCS"]

    work_ids = [
        work["work_id"]
        for chapter in body["chapters"]
        for item in chapter["test_items"]
        for work in item["works"]
    ]
    assert len(work_ids) == 4
    assert all(work_id for work_id in work_ids)
    assert len(set(work_ids)) == len(work_ids)
    summaries = [
        work
        for chapter in body["chapters"]
        for item in chapter["test_items"]
        for work in item["works"]
    ]
    assert all(work["revision"] == 0 for work in summaries)
    assert all(work["status"] == "not_started" for work in summaries)

    stored = read_stored_work(target)
    assert set(stored["test_items"]) == {"6.1.1", "6.1.2", "8.1.1"}
    assert stored["test_items"]["6.1.2"]["mode"] == "separate"
    assert set(stored["test_items"]["6.1.2"]["works"]) == {"UAV", "GCS"}
