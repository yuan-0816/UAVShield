import json
import threading
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from uavshield.main import create_app


@pytest.fixture
def data_dir(tmp_path: Path) -> Path:
    return tmp_path / "shared-data"


@pytest.fixture
def parent_dir(tmp_path: Path) -> Path:
    parent = tmp_path / "projects-parent"
    parent.mkdir()
    return parent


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


def seed_catalog(client: TestClient, extra_fields: list[dict[str, Any]] | None = None) -> None:
    fields = extra_fields if extra_fields is not None else []
    payload: dict[str, Any] = {
        "groups": [
            {"id": "general", "display_name": "一般", "fields": fields},
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=payload)
    assert response.status_code == 200


def seed_active_standard(client: TestClient) -> dict[str, Any]:
    created = client.post("/api/standards").json()
    chapters = [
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
    ]
    put = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={
            "name": "無人機資安規範",
            "standard_id": "uav-security",
            "version": "1.0",
            "release_date": "2026-01-15",
            "doc_moda_no": "數位韌性字第1155000517號",
            "doc_motc_no": "交航字第11500099111號",
            "chapters": chapters,
        },
    )
    assert put.status_code == 200
    activated = client.post(f"/api/standards/{created['standard_version_id']}/activate")
    assert activated.status_code == 200
    return activated.json()


def create_payload(parent: Path, standard_version_id: str, **overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "name": "測試專案",
        "parent_path": str(parent),
        "standard_version_id": standard_version_id,
        "chapter_ids": ["6"],
        "values": {},
    }
    payload.update(overrides)
    return payload


def test_create_project_builds_folders_locks_standard_and_returns_path(
    tmp_path: Path, parent_dir: Path
) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)
    standard = seed_active_standard(client)

    response = client.post(
        "/api/projects", json=create_payload(parent_dir, standard["standard_version_id"])
    )

    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "測試專案"
    assert body["standard_id"] == "uav-security"
    assert body["standard_locked"] is True
    target = Path(body["path"])
    assert target.parent == parent_dir.resolve()
    assert (target / "project.json").is_file()
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["project_id"] == body["project_id"]
    assert stored["chapter_ids"] == ["6"]
    assert stored["photos"] == {"uav.photos": {}, "gcs.photos": {}, "environment.photos": {}}
    assert stored["declaration"] == {"current_path": None, "confirmed_at": None}
    for relative in [
        "project-information/UAV",
        "project-information/GCS",
        "project-information/ENV",
        "documents/declarations/archive",
        "trash/project-information/UAV",
        "trash/project-information/GCS",
        "trash/project-information/ENV",
        "reports/drafts",
        "reports/final",
        "reports/recovery",
    ]:
        assert (target / relative).is_dir()
    assert json.loads((target / "reports" / "index.json").read_text(encoding="utf-8")) == {
        "reports": []
    }
    assert not (target / "evidence").exists()
    locked = client.get(f"/api/standards/{standard['standard_version_id']}").json()
    assert locked["structure_locked"] is True
    assert locked["locked_at"] is not None


def test_create_project_orders_chapters_by_standard_not_request_order(
    tmp_path: Path, parent_dir: Path
) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)
    standard = seed_active_standard(client)

    response = client.post(
        "/api/projects",
        json=create_payload(parent_dir, standard["standard_version_id"], chapter_ids=["6", "8.1"]),
    )

    assert response.status_code == 201
    assert response.json()["chapter_ids"] == ["8.1", "6"]


def test_second_project_with_locked_standard_succeeds(tmp_path: Path, parent_dir: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)
    standard = seed_active_standard(client)
    first = client.post(
        "/api/projects", json=create_payload(parent_dir, standard["standard_version_id"])
    )
    assert first.status_code == 201

    second = client.post(
        "/api/projects",
        json=create_payload(
            parent_dir,
            standard["standard_version_id"],
            name="第二個專案",
        ),
    )

    assert second.status_code == 201
    assert second.json()["project_id"] != first.json()["project_id"]


@pytest.mark.parametrize(
    "name",
    [
        "",
        "   ",
        " 前導空白",
        "尾隨空白 ",
        "a/b",
        "a\\b",
        "a:b",
        "a*b",
        "a?b",
        'a"b',
        "a<b",
        "a>b",
        "a|b",
        ".",
        "..",
        "末尾點.",
        "CON",
        "com1",
        "NUL.txt",
        "x" * 101,
    ],
)
def test_invalid_project_names_are_rejected(tmp_path: Path, parent_dir: Path, name: str) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)
    standard = seed_active_standard(client)

    response = client.post(
        "/api/projects",
        json=create_payload(parent_dir, standard["standard_version_id"], name=name),
    )

    assert response.status_code == 422
    assert response.json()["code"] == "project_invalid"
    assert list(parent_dir.iterdir()) == []


def test_existing_target_folder_is_never_overwritten(tmp_path: Path, parent_dir: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)
    standard = seed_active_standard(client)
    existing = parent_dir / "測試專案"
    existing.mkdir()
    (existing / "keep.txt").write_text("keep", encoding="utf-8")

    response = client.post(
        "/api/projects", json=create_payload(parent_dir, standard["standard_version_id"])
    )

    assert response.status_code == 409
    assert response.json()["code"] == "project_target_exists"
    assert (existing / "keep.txt").read_text(encoding="utf-8") == "keep"
    unlocked = client.get(f"/api/standards/{standard['standard_version_id']}").json()
    assert unlocked["structure_locked"] is False


def test_draft_and_inactive_standards_are_unavailable(tmp_path: Path, parent_dir: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)
    draft = client.post("/api/standards").json()

    draft_response = client.post(
        "/api/projects", json=create_payload(parent_dir, draft["standard_version_id"])
    )
    assert draft_response.status_code == 422
    assert draft_response.json()["code"] == "project_standard_unavailable"

    standard = seed_active_standard(client)
    locked_id = standard["standard_version_id"]
    first = client.post("/api/projects", json=create_payload(parent_dir, locked_id))
    assert first.status_code == 201
    client.post(f"/api/standards/{locked_id}/deactivate")

    inactive_response = client.post(
        "/api/projects",
        json=create_payload(parent_dir, locked_id, name="新專案"),
    )
    assert inactive_response.status_code == 422
    assert inactive_response.json()["code"] == "project_standard_unavailable"


def test_unknown_standard_returns_not_found(tmp_path: Path, parent_dir: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)

    response = client.post(
        "/api/projects",
        json=create_payload(parent_dir, "00000000-0000-0000-0000-000000000000"),
    )

    assert response.status_code == 404
    assert response.json()["code"] == "standard_not_found"


@pytest.mark.parametrize(
    "chapter_ids",
    [[], ["9.9"], ["6", "6"]],
)
def test_invalid_chapter_selections_are_rejected(
    tmp_path: Path, parent_dir: Path, chapter_ids: list[str]
) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)
    standard = seed_active_standard(client)

    response = client.post(
        "/api/projects",
        json=create_payload(parent_dir, standard["standard_version_id"], chapter_ids=chapter_ids),
    )

    assert response.status_code == 422
    assert response.json()["code"] == "project_invalid"


def test_missing_creation_required_value_blocks_creation(tmp_path: Path, parent_dir: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(
        client,
        extra_fields=[
            {
                "id": "client.name",
                "display_name": "委託單位",
                "field_type": "single_line_text",
                "requirement": "required_on_create",
            },
            {
                "id": "client.note",
                "display_name": "備註",
                "field_type": "multi_line_text",
                "requirement": "optional",
            },
        ],
    )
    standard = seed_active_standard(client)

    missing = client.post(
        "/api/projects", json=create_payload(parent_dir, standard["standard_version_id"])
    )
    assert missing.status_code == 422
    assert any(issue["field_path"] == "values.client.name" for issue in missing.json()["issues"])

    ok = client.post(
        "/api/projects",
        json=create_payload(
            parent_dir,
            standard["standard_version_id"],
            values={"client.name": "  委託  單位  "},
        ),
    )
    assert ok.status_code == 201
    assert ok.json()["values"] == {"client.name": "委託 單位"}


def test_value_normalization_and_type_errors(tmp_path: Path, parent_dir: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(
        client,
        extra_fields=[
            {"id": "a.single", "display_name": "單行", "field_type": "single_line_text"},
            {"id": "a.multi", "display_name": "多行", "field_type": "multi_line_text"},
            {"id": "a.date", "display_name": "日期", "field_type": "date"},
            {"id": "a.dt", "display_name": "時間", "field_type": "datetime_hour"},
            {"id": "a.list", "display_name": "清單", "field_type": "name_list"},
        ],
    )
    standard = seed_active_standard(client)

    response = client.post(
        "/api/projects",
        json=create_payload(
            parent_dir,
            standard["standard_version_id"],
            values={
                "a.single": "  甲  乙  ",
                "a.multi": "\n\n第一行\n第二行\n\n",
                "a.date": "2026-10-28",
                "a.dt": "2026-10-28 14:37",
                "a.list": ["  王小明  ", "   ", "陳大文", "王小明"],
            },
        ),
    )

    assert response.status_code == 201
    values = response.json()["values"]
    assert values["a.single"] == "甲 乙"
    assert values["a.multi"] == "第一行\n第二行"
    assert values["a.date"] == "2026-10-28"
    assert values["a.dt"] == "2026-10-28T14:00:00+08:00"
    assert values["a.list"] == ["王小明", "陳大文", "王小明"]

    bad = client.post(
        "/api/projects",
        json=create_payload(
            parent_dir,
            standard["standard_version_id"],
            name="型別錯誤",
            values={"a.date": "2026/10/28"},
        ),
    )
    assert bad.status_code == 422

    unknown = client.post(
        "/api/projects",
        json=create_payload(
            parent_dir,
            standard["standard_version_id"],
            name="未知欄位",
            values={"unknown.field": "x"},
        ),
    )
    assert unknown.status_code == 422

    photo = client.post(
        "/api/projects",
        json=create_payload(
            parent_dir,
            standard["standard_version_id"],
            name="照片欄位",
            values={"uav.photos": "x"},
        ),
    )
    assert photo.status_code == 422


def test_relative_and_missing_parent_paths_are_rejected(tmp_path: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)
    standard = seed_active_standard(client)

    relative = client.post(
        "/api/projects",
        json=create_payload(Path("relative-parent"), standard["standard_version_id"], name="專案"),
    )
    assert relative.status_code == 422
    assert relative.json()["code"] == "project_parent_invalid"

    missing = client.post(
        "/api/projects",
        json=create_payload(tmp_path / "no-such-dir", standard["standard_version_id"], name="專案"),
    )
    assert missing.status_code == 422


def test_catalog_without_photo_groups_blocks_creation(tmp_path: Path, parent_dir: Path) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    payload: dict[str, Any] = {"groups": [{"id": "general", "display_name": "一般", "fields": []}]}
    # Bypass catalog validation by writing directly is not possible; use invalid save attempt
    # to confirm setup, then create a catalog file missing photo groups manually.
    assert client.put("/api/project-information/catalog", json=payload).status_code == 422
    catalog_path = data_dir / "project-information" / "catalog.json"
    catalog_path.parent.mkdir(parents=True, exist_ok=True)
    catalog_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    standard = seed_active_standard(client)

    response = client.post(
        "/api/projects", json=create_payload(parent_dir, standard["standard_version_id"])
    )

    assert response.status_code == 422
    assert response.json()["code"] == "project_catalog_invalid"


def test_lock_failure_removes_new_project_folder(
    tmp_path: Path, parent_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)
    standard = seed_active_standard(client)

    from uavshield.standards import repository as repository_module

    real_lock = repository_module.StandardsRepository.lock_for_first_use

    def fail_lock(self: Any, standard_version_id: str) -> Any:
        raise repository_module.StandardWriteError

    monkeypatch.setattr(repository_module.StandardsRepository, "lock_for_first_use", fail_lock)

    response = client.post(
        "/api/projects", json=create_payload(parent_dir, standard["standard_version_id"])
    )

    assert response.status_code == 500
    assert response.json()["code"] == "project_write_failed"
    assert list(parent_dir.iterdir()) == []
    assert real_lock is not None


def test_project_write_failure_does_not_falsely_lock(
    tmp_path: Path, parent_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir))
    seed_catalog(client)
    standard = seed_active_standard(client)

    import uavshield.projects.service as service_module

    real_write = service_module.write_json

    def fail_reports(path: Any, payload: Any) -> None:
        if str(path).endswith("index.json"):
            raise OSError("disk full")
        real_write(path, payload)

    monkeypatch.setattr(service_module, "write_json", fail_reports)

    response = client.post(
        "/api/projects", json=create_payload(parent_dir, standard["standard_version_id"])
    )

    assert response.status_code == 500
    assert list(parent_dir.iterdir()) == []
    unlocked = client.get(f"/api/standards/{standard['standard_version_id']}").json()
    assert unlocked["structure_locked"] is False


def test_picker_health_stays_responsive_during_long_dialog(tmp_path: Path) -> None:
    entered = threading.Event()
    release = threading.Event()

    def blocking_runner() -> dict[str, str | None]:
        entered.set()
        assert release.wait(timeout=10)
        return {"status": "canceled", "path": None}

    data_dir = tmp_path / "shared-data"
    client = TestClient(create_app(data_dir=data_dir, picker_dialog_runner=blocking_runner))

    errors: list[BaseException | None] = [None]

    def call_picker() -> None:
        try:
            response = client.post("/api/picker/folder")
            assert response.status_code == 200
        except BaseException as error:  # pragma: no cover
            errors[0] = error

    thread = threading.Thread(target=call_picker, daemon=True)
    thread.start()
    assert entered.wait(timeout=10)
    health = client.get("/api/health")
    assert health.status_code == 200
    release.set()
    thread.join(timeout=10)
    assert errors[0] is None
