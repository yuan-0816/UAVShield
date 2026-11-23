"""Formal inspection work read and write (ticket 01)."""

import json
from pathlib import Path
from typing import Any

import pytest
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
    return document.get("inspection_work", {})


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


def test_work_save_roundtrip_survives_reopen(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])
    saved_project = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6", "8.1"],
            "values": {"client.name": "甲公司"},
        },
    )
    assert saved_project.status_code == 200, saved_project.text

    read = client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "6.1.2", "target": "GCS"},
    )
    assert read.status_code == 200, read.text
    body = read.json()
    assert body["project_id"] == created["project_id"]
    assert body["chapter_id"] == "6"
    assert body["test_item_id"] == "6.1.2"
    assert body["target"] == "GCS"
    assert body["status"] == "not_started"
    assert body["revision"] == 0
    assert body["note"] == ""
    work_id = body["work_id"]
    assert work_id != ""

    saved = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": "GCS",
            "expected_revision": 0,
            "note": "  第一次  紀錄  ",
        },
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["work_id"] == work_id
    assert saved.json()["revision"] == 1
    assert saved.json()["note"] == "第一次 紀錄"

    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    assert stored["inspection_work"]["test_items"]["6.1.2"]["works"]["GCS"] == {
        "work_id": work_id,
        "target": "GCS",
        "status": "in_progress",
        "revision": 1,
        "note": "第一次 紀錄",
        # 票 19 起每份作業都保存期間欄位; 沒有覆寫時為 null (沿用專案預設)。
        "period": None,
        "common_steps": [],
        "scenarios": [],
        "tools_state": "unconfirmed",
        "tool_ids": [],
        "common_field_values": {},
        "condition_values": {},
        "not_applicable": False,
        # 票 22 起完成命令保存正式判定與完成時間;尚未完成時為 null。
        "formal_result": None,
        "completed_at": None,
    }
    assert stored["values"] == {"client.name": "甲公司"}

    reopened = TestClient(create_app(data_dir=tmp_path / "shared-data"))
    again = reopened.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "6.1.2", "target": "GCS"},
    )
    assert again.status_code == 200, again.text
    assert again.json()["work_id"] == work_id
    assert again.json()["revision"] == 1
    assert again.json()["note"] == "第一次 紀錄"


def test_work_save_rejects_stale_revision(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    first = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": 0,
            "note": "第一次",
        },
    )
    assert first.status_code == 200, first.text

    stale = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": 0,
            "note": "覆寫",
        },
    )
    assert stale.status_code == 409
    payload = stale.json()
    assert payload["code"] == "inspection_work_revision_conflict"
    assert payload["message_key"] == "errors.inspectionWork.revisionConflict"
    assert payload["params"] == {"expected": "0", "actual": "1"}

    stored = read_stored_work(target)
    work = stored["test_items"]["6.1.1"]["works"]["UAV"]
    assert work["note"] == "第一次"
    assert work["revision"] == 1


def test_first_content_save_marks_work_in_progress_and_status_never_reverts(
    tmp_path: Path,
) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])
    # 開啟 (空白初始化) 本身不開始作業。
    workspace = client.get("/api/inspection-work/workspace", params={"path": str(target)})
    assert workspace.status_code == 200, workspace.text
    assert read_stored_work(target)["test_items"]["6.1.1"]["works"]["UAV"]["status"] == (
        "not_started"
    )

    def save(expected_revision: int, note: str) -> Any:
        response = client.put(
            "/api/inspection-work/work",
            json={
                "path": str(target),
                "test_item_id": "6.1.1",
                "target": "UAV",
                "expected_revision": expected_revision,
                "note": note,
            },
        )
        assert response.status_code == 200, response.text
        return response.json()

    # 空白備註保存不開始作業。
    blank = save(0, "")
    assert blank["status"] == "not_started"

    # 第一次保存實際內容轉為進行中。
    first = save(blank["revision"], "第一次內容")
    assert first["status"] == "in_progress"
    assert first["revision"] == 2

    # 清除內容不會退回未開始。
    cleared = save(first["revision"], "")
    assert cleared["status"] == "in_progress"

    stored = read_stored_work(target)["test_items"]["6.1.1"]["works"]["UAV"]
    assert stored["status"] == "in_progress"
    assert stored["revision"] == 3

    workspace = client.get("/api/inspection-work/workspace", params={"path": str(target)})
    summary = workspace.json()["chapters"][0]["test_items"][0]["works"][0]
    assert summary["status"] == "in_progress"


def test_completed_work_stays_completed_on_save(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])
    client.get("/api/inspection-work/workspace", params={"path": str(target)})

    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    work = document["inspection_work"]["test_items"]["6.1.1"]["works"]["UAV"]
    work["status"] = "completed"
    work["note"] = "完成內容"
    (target / "project.json").write_text(
        json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    response = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": work["revision"],
            "note": "完成後清除",
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "completed"
    assert read_stored_work(target)["test_items"]["6.1.1"]["works"]["UAV"]["status"] == (
        "completed"
    )


def test_concurrent_saves_are_serialized_and_stale_revision_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import threading
    import time

    import uavshield.inspection_work.service as inspection_service

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    original_write = inspection_service.write_json
    write_entered = threading.Event()
    release = threading.Event()
    blocked: list[bool] = []

    def blocking_write(path: Path, payload: Any) -> None:
        if not blocked:
            blocked.append(True)
            write_entered.set()
            assert release.wait(timeout=10)
        original_write(path, payload)

    monkeypatch.setattr(inspection_service, "write_json", blocking_write)

    results: dict[str, Any] = {}

    def run_save(name: str) -> None:
        results[name] = client.put(
            "/api/inspection-work/work",
            json={
                "path": str(target),
                "test_item_id": "6.1.1",
                "target": "UAV",
                "expected_revision": 0,
                "note": name,
            },
        )

    first = threading.Thread(target=run_save, args=("第一次",))
    first.start()
    try:
        assert write_entered.wait(timeout=10)
        second = threading.Thread(target=run_save, args=("第二次",))
        second.start()
        # 第一次保存尚未完成寫入時, 第二次請求必須排在其後, 不能平行通過 revision 檢查。
        time.sleep(0.5)
        assert "第二次" not in results
    finally:
        release.set()
    first.join(timeout=10)
    second.join(timeout=10)

    assert results["第一次"].status_code == 200, results["第一次"].text
    assert results["第二次"].status_code == 409, results["第二次"].text
    assert results["第二次"].json()["code"] == "inspection_work_revision_conflict"
    work = read_stored_work(target)["test_items"]["6.1.1"]["works"]["UAV"]
    assert work["note"] == "第一次"
    assert work["revision"] == 1


def test_work_read_and_save_reject_unknown_item_or_illegal_target(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    unknown = client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "9.9.9", "target": "UAV"},
    )
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "inspection_work_not_found"

    illegal = client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "6.1.1", "target": "GCS"},
    )
    assert illegal.status_code == 404

    illegal_save = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "GCS",
            "expected_revision": 0,
            "note": "",
        },
    )
    assert illegal_save.status_code == 404
    stored = read_stored_work(target)
    assert "9.9.9" not in stored.get("test_items", {})
    assert "GCS" not in stored.get("test_items", {}).get("6.1.1", {}).get("works", {})


def test_work_save_rejects_oversized_note(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    response = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": 0,
            "note": "x" * 501,
        },
    )
    assert response.status_code == 422
    payload = response.json()
    assert payload["code"] == "inspection_work_invalid"
    assert payload["field_path"] == "note"
    assert payload["issues"][0]["message_key"] == "errors.inspectionWork.noteTooLong"
    assert read_stored_work(target) == {}


def test_work_save_write_failure_leaves_project_json_intact(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import uavshield.inspection_work.service as inspection_service

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])
    before = (target / "project.json").read_bytes()

    def failing_write(path: Path, payload: Any) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(inspection_service, "write_json", failing_write)
    failed = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.1",
            "target": "UAV",
            "expected_revision": 0,
            "note": "失敗前",
        },
    )

    assert failed.status_code == 500
    assert failed.json()["code"] == "inspection_work_write_failed"
    assert (target / "project.json").read_bytes() == before
    assert [
        entry.name for entry in target.iterdir() if entry.name.startswith(".project.json")
    ] == []
    assert json.loads(before.decode("utf-8")).get("inspection_work", {}) == {}


def test_inspection_work_endpoints_are_in_openapi_schema() -> None:
    schema = create_app().openapi()

    assert "get" in schema["paths"]["/api/inspection-work/workspace"]
    assert schema["paths"]["/api/inspection-work/workspace"]["get"]["operationId"] == (
        "workspace_api_inspection_work_workspace_get"
    )
    operations = schema["paths"]["/api/inspection-work/work"]
    assert set(operations) == {"get", "put"}
