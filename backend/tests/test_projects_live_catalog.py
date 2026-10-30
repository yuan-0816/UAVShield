"""Live catalog changes in existing projects (ticket 12)."""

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


def seed_catalog(client: TestClient, fields: list[dict[str, Any]]) -> None:
    payload = {
        "groups": [
            {"id": "general", "display_name": "一般", "fields": fields},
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
                }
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


def test_save_accepts_deactivated_field_with_existing_value(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "single_line_text",
                "requirement": "optional",
            }
        ],
    )
    standard = seed_active_standard(client)
    created = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard["standard_version_id"],
            "chapter_ids": ["6"],
            "values": {"client.name": "委託單位"},
        },
    ).json()
    target = Path(created["path"])

    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "single_line_text",
                "requirement": "optional",
                "is_active": False,
            }
        ],
    )

    opened = client.post("/api/projects/open", json={"path": str(target)})
    assert opened.status_code == 200
    assert opened.json()["values"] == {"client.name": "委託單位"}

    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {"client.name": "委託單位"},
        },
    )
    assert saved.status_code == 200
    assert saved.json()["values"] == {"client.name": "委託單位"}


def test_save_preserves_unchanged_incompatible_while_updating_other_field(
    tmp_path: Path,
) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "single_line_text",
                "requirement": "optional",
            },
            {
                "id": "inspect.note",
                "display_name": "備註",
                "field_type": "single_line_text",
                "requirement": "optional",
            },
        ],
    )
    standard = seed_active_standard(client)
    created = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard["standard_version_id"],
            "chapter_ids": ["6"],
            "values": {"client.name": "hello", "inspect.note": "old"},
        },
    ).json()
    target = Path(created["path"])

    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "date",
                "requirement": "optional",
            },
            {
                "id": "inspect.note",
                "display_name": "備註",
                "field_type": "single_line_text",
                "requirement": "optional",
            },
        ],
    )

    opened = client.post("/api/projects/open", json={"path": str(target)})
    assert opened.status_code == 200
    assert opened.json()["values"] == {"client.name": "hello", "inspect.note": "old"}

    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {"client.name": "hello", "inspect.note": "new"},
        },
    )
    assert saved.status_code == 200
    assert saved.json()["values"] == {"client.name": "hello", "inspect.note": "new"}
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["values"] == {"client.name": "hello", "inspect.note": "new"}


def test_save_rejects_new_incompatible_value_but_keeps_stored(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "single_line_text",
                "requirement": "optional",
            },
        ],
    )
    standard = seed_active_standard(client)
    created = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard["standard_version_id"],
            "chapter_ids": ["6"],
            "values": {"client.name": "2026-10-28"},
        },
    ).json()
    target = Path(created["path"])

    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "date",
                "requirement": "optional",
            },
        ],
    )

    bad = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {"client.name": "not-a-date"},
        },
    )
    assert bad.status_code == 422
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["values"] == {"client.name": "2026-10-28"}


def test_save_clearing_incompatible_deletes_value(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "single_line_text",
                "requirement": "optional",
            },
        ],
    )
    standard = seed_active_standard(client)
    created = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard["standard_version_id"],
            "chapter_ids": ["6"],
            "values": {"client.name": "hello"},
        },
    ).json()
    target = Path(created["path"])

    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "date",
                "requirement": "optional",
            },
        ],
    )

    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
        },
    )
    assert saved.status_code == 200
    assert saved.json()["values"] == {}
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["values"] == {}


def test_open_and_save_do_not_enforce_new_required_rules(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "single_line_text",
                "requirement": "optional",
            },
        ],
    )
    standard = seed_active_standard(client)
    created = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard["standard_version_id"],
            "chapter_ids": ["6"],
            "values": {"client.name": "委託單位"},
        },
    ).json()
    target = Path(created["path"])

    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "single_line_text",
                "requirement": "optional",
            },
            {
                "id": "client.contact",
                "display_name": "聯絡人",
                "field_type": "single_line_text",
                "requirement": "required_on_create",
            },
        ],
    )

    opened = client.post("/api/projects/open", json={"path": str(target)})
    assert opened.status_code == 200

    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {"client.name": "委託單位"},
        },
    )
    assert saved.status_code == 200
    assert saved.json()["values"] == {"client.name": "委託單位"}


def test_save_clearing_deactivated_deletes_value(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "single_line_text",
                "requirement": "optional",
            },
        ],
    )
    standard = seed_active_standard(client)
    created = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard["standard_version_id"],
            "chapter_ids": ["6"],
            "values": {"client.name": "委託單位"},
        },
    ).json()
    target = Path(created["path"])

    seed_catalog(
        client,
        [
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "single_line_text",
                "requirement": "optional",
                "is_active": False,
            },
        ],
    )

    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
        },
    )
    assert saved.status_code == 200
    assert saved.json()["values"] == {}
