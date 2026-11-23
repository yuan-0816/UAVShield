"""Split/joint inspection mode switching (ticket 03)."""

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work import (
    create_project,
    make_client,
    read_stored_work,
    seed_active_standard,
    seed_catalog,
)
from uavshield.main import create_app


def switch_mode(client: TestClient, target: Path, test_item_id: str, mode: str) -> Any:
    return client.post(
        "/api/inspection-work/mode",
        json={"path": str(target), "test_item_id": test_item_id, "mode": mode},
    )


def test_switch_to_joint_creates_blank_work_and_disables_separate(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    saved = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": "UAV",
            "expected_revision": 0,
            "note": "分開檢測紀錄",
        },
    )
    assert saved.status_code == 200, saved.text

    response = switch_mode(client, target, "6.1.2", "joint")

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["test_item_id"] == "6.1.2"
    assert body["mode"] == "joint"
    assert [(work["target"], work["is_active"]) for work in body["works"]] == [
        ("UAV", False),
        ("GCS", False),
        ("UAV_GCS", True),
    ]

    stored = read_stored_work(target)
    entry = stored["test_items"]["6.1.2"]
    assert entry["mode"] == "joint"
    uav = entry["works"]["UAV"]
    gcs = entry["works"]["GCS"]
    joint = entry["works"]["UAV_GCS"]
    assert uav["note"] == "分開檢測紀錄"
    # Saving content started the work (ticket 04); the switch must not reset it.
    assert uav["status"] == "in_progress"
    assert uav["revision"] == 1
    assert gcs["note"] == ""
    assert joint["note"] == ""
    assert joint["status"] == "not_started"
    assert joint["revision"] == 0
    assert joint["work_id"] not in {uav["work_id"], gcs["work_id"]}

    workspace = client.get("/api/inspection-work/workspace", params={"path": str(target)})
    assert workspace.status_code == 200, workspace.text
    item = workspace.json()["chapters"][0]["test_items"][1]
    assert item["mode"] == "joint"
    assert [(work["target"], work["is_active"]) for work in item["works"]] == [
        ("UAV", False),
        ("GCS", False),
        ("UAV_GCS", True),
    ]


def test_switch_back_restores_disabled_works_with_status_intact(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    for test_item_id, target_name, note in [
        ("6.1.2", "UAV", "UAV 紀錄"),
        ("6.1.2", "GCS", "GCS 紀錄"),
    ]:
        saved = client.put(
            "/api/inspection-work/work",
            json={
                "path": str(target),
                "test_item_id": test_item_id,
                "target": target_name,
                "expected_revision": 0,
                "note": note,
            },
        )
        assert saved.status_code == 200, saved.text
    # Mark the GCS work completed to prove the locked status survives both switches.
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    document["inspection_work"]["test_items"]["6.1.2"]["works"]["GCS"]["status"] = "completed"
    (target / "project.json").write_text(
        json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    assert switch_mode(client, target, "6.1.2", "joint").status_code == 200
    back = switch_mode(client, target, "6.1.2", "separate")

    assert back.status_code == 200, back.text
    body = back.json()
    assert body["mode"] == "separate"
    assert [(work["target"], work["is_active"], work["status"]) for work in body["works"]] == [
        ("UAV", True, "in_progress"),
        ("GCS", True, "completed"),
        ("UAV_GCS", False, "not_started"),
    ]

    stored = read_stored_work(target)["test_items"]["6.1.2"]
    assert stored["mode"] == "separate"
    assert stored["works"]["UAV"]["note"] == "UAV 紀錄"
    assert stored["works"]["UAV"]["revision"] == 1
    assert stored["works"]["GCS"]["note"] == "GCS 紀錄"
    assert stored["works"]["GCS"]["status"] == "completed"
    assert stored["works"]["UAV_GCS"]["note"] == ""


def test_backend_rejects_access_to_works_of_the_disabled_mode(tmp_path: Path) -> None:
    """Mutual exclusion lives on the backend, not in display state."""
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    assert switch_mode(client, target, "6.1.2", "joint").status_code == 200

    inactive_read = client.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "6.1.2", "target": "UAV"},
    )
    assert inactive_read.status_code == 409
    assert inactive_read.json()["code"] == "inspection_work_inactive"

    inactive_save = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": "GCS",
            "expected_revision": 0,
            "note": "不應保存",
        },
    )
    assert inactive_save.status_code == 409
    assert inactive_save.json()["code"] == "inspection_work_inactive"
    stored = read_stored_work(target)["test_items"]["6.1.2"]
    assert stored["works"]["GCS"]["note"] == ""
    assert stored["works"]["GCS"]["revision"] == 0

    active = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": "UAV_GCS",
            "expected_revision": 0,
            "note": "共同紀錄",
        },
    )
    assert active.status_code == 200, active.text
    assert read_stored_work(target)["test_items"]["6.1.2"]["works"]["UAV_GCS"]["note"] == "共同紀錄"


def test_mode_switch_rejects_single_target_or_unknown_item(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    single = switch_mode(client, target, "6.1.1", "joint")
    assert single.status_code == 422
    payload = single.json()
    assert payload["code"] == "inspection_mode_not_applicable"
    assert payload["message_key"] == "errors.inspectionWork.modeNotApplicable"
    assert payload["field_path"] == "mode"
    # The rejected command must not persist any mode change.
    assert read_stored_work(target) == {}

    unknown = switch_mode(client, target, "9.9.9", "joint")
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "inspection_work_not_found"


def test_reopen_preserves_mode_and_all_works(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    assert switch_mode(client, target, "6.1.2", "joint").status_code == 200
    saved = client.put(
        "/api/inspection-work/work",
        json={
            "path": str(target),
            "test_item_id": "6.1.2",
            "target": "UAV_GCS",
            "expected_revision": 0,
            "note": "共同紀錄",
        },
    )
    assert saved.status_code == 200, saved.text
    # Seed data into the disabled separate works so preservation is observable.
    document = json.loads((target / "project.json").read_text(encoding="utf-8"))
    document["inspection_work"]["test_items"]["6.1.2"]["works"]["UAV"]["note"] = "停用中的 UAV"
    (target / "project.json").write_text(
        json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    reopened = TestClient(create_app(data_dir=tmp_path / "shared-data"))
    workspace = reopened.get("/api/inspection-work/workspace", params={"path": str(target)})
    assert workspace.status_code == 200, workspace.text
    item = workspace.json()["chapters"][0]["test_items"][1]
    assert item["mode"] == "joint"
    assert [(work["target"], work["is_active"]) for work in item["works"]] == [
        ("UAV", False),
        ("GCS", False),
        ("UAV_GCS", True),
    ]

    stored = read_stored_work(target)["test_items"]["6.1.2"]
    assert stored["mode"] == "joint"
    assert stored["works"]["UAV"]["note"] == "停用中的 UAV"
    assert stored["works"]["UAV_GCS"]["note"] == "共同紀錄"

    active_read = reopened.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "6.1.2", "target": "UAV_GCS"},
    )
    assert active_read.status_code == 200, active_read.text
    assert active_read.json()["note"] == "共同紀錄"

    inactive_read = reopened.get(
        "/api/inspection-work/work",
        params={"path": str(target), "test_item_id": "6.1.2", "target": "UAV"},
    )
    assert inactive_read.status_code == 409
    assert inactive_read.json()["code"] == "inspection_work_inactive"


def test_mode_switch_endpoint_is_in_openapi_schema() -> None:
    schema = create_app().openapi()

    operations = schema["paths"]["/api/inspection-work/mode"]
    assert set(operations) == {"post"}
    assert operations["post"]["operationId"] == "switch_mode_api_inspection_work_mode_post"


def test_mode_switch_rejects_value_outside_the_two_modes(tmp_path: Path) -> None:
    """Only separate or joint can be enabled; a payload claiming both is refused."""
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    target = Path(created["path"])

    response = client.post(
        "/api/inspection-work/mode",
        json={"path": str(target), "test_item_id": "6.1.2", "mode": "both"},
    )

    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    stored = read_stored_work(target)
    assert stored == {} or stored["test_items"]["6.1.2"]["mode"] == "separate"
