"""Per-slot project photo edit state (ticket 09)."""

import contextlib
import importlib
import json
import threading
import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from test_projects_photos import (
    create_project,
    make_client,
    make_png,
    seed_active_standard,
    seed_catalog,
    stage,
)
from uavshield.main import create_app


def edit_state(**overrides: Any) -> dict[str, Any]:
    state: dict[str, Any] = {
        "source_width": 800,
        "source_height": 600,
        "crop": {"x": 0, "y": 0, "width": 800, "height": 600},
        "rotation": 0,
        "scale": 1,
        "translate": {"x": 0, "y": 0},
        "flip_x": False,
        "flip_y": False,
        "annotations": [],
    }
    state.update(overrides)
    return state


def annotation(**overrides: Any) -> dict[str, Any]:
    value: dict[str, Any] = {
        "annotation_id": "annotation-1",
        "cx": 100,
        "cy": 100,
        "width": 20,
        "height": 20,
        "rotation": 0,
        "color": "#ff0000",
        "line_width": 5,
    }
    value.update(overrides)
    return value


def save_project(client: TestClient, target: Path, **payload: Any) -> Any:
    body: dict[str, Any] = {
        "path": str(target),
        "name": "測試專案",
        "chapter_ids": ["6"],
        "values": {},
        "photo_changes": {},
    }
    body.update(payload)
    return client.put("/api/projects/save", json=body)


def upload_photo(client: TestClient, target: Path, slot_id: str = "uav.front") -> None:
    staged = stage(client, target, slot_id, make_png(), f"{slot_id}.png").json()
    saved = save_project(
        client,
        target,
        photo_changes={slot_id: {"action": "replace", "staged_id": staged["staged_id"]}},
    )
    assert saved.status_code == 200


def save_edit(client: TestClient, target: Path, slot_id: str, edit: Any) -> Any:
    return client.put(
        "/api/projects/photos/edit",
        json={"path": str(target), "slot_id": slot_id, "edit": edit},
    )


def stored_document(target: Path) -> dict[str, Any]:
    return json.loads((target / "project.json").read_text(encoding="utf-8"))


def empty_photo_edits() -> dict[str, dict[str, Any]]:
    return {"uav.photos": {}, "gcs.photos": {}, "environment.photos": {}}


def prepared_project(tmp_path: Path) -> tuple[TestClient, Path]:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    return client, Path(created["path"])


def test_photo_edit_round_trips_normalized_and_keeps_original(tmp_path: Path) -> None:
    client, target = prepared_project(tmp_path)
    upload_photo(client, target)
    original = (target / "project-information" / "UAV" / "uav.front.png").read_bytes()

    edit = edit_state(
        rotation=370,
        scale=0.001,
        crop={"x": -100, "y": -100, "width": 5000, "height": 5000},
        annotations=[
            annotation(color="#FF0000", line_width="thin", rotation=370),
        ],
    )
    response = save_edit(client, target, "uav.front", edit)

    assert response.status_code == 200
    saved = response.json()
    assert saved["slot_id"] == "uav.front"
    normalized = saved["edit"]
    assert normalized["rotation"] == 10
    assert normalized["scale"] == 0.01
    assert normalized["annotations"][0]["color"] == "#ff0000"
    # 0.5% of the 600px short edge, the legacy thin width in source pixels.
    assert normalized["annotations"][0]["line_width"] == 3.0
    assert normalized["annotations"][0]["rotation"] == 10
    assert 0 < normalized["crop"]["width"] <= 800
    assert 0 < normalized["crop"]["height"] <= 600

    reopened = client.post("/api/projects/open", json={"path": str(target)})
    assert reopened.status_code == 200
    assert reopened.json()["photo_edits"]["uav.photos"]["uav.front"] == normalized
    assert stored_document(target)["photo_edits"]["uav.photos"]["uav.front"] == normalized
    assert (target / "project-information" / "UAV" / "uav.front.png").read_bytes() == original


def test_photo_edit_rejects_unknown_slot_and_missing_photo(tmp_path: Path) -> None:
    client, target = prepared_project(tmp_path)

    unknown = save_edit(client, target, "uav.unknown", edit_state())
    assert unknown.status_code == 422
    assert unknown.json()["code"] == "photo_slot_unknown"
    assert unknown.json()["field_path"] == "photos.uav.unknown"

    missing = save_edit(client, target, "uav.front", edit_state())
    assert missing.status_code == 404
    assert missing.json()["code"] == "photo_not_found"


def test_photo_edit_rejects_more_than_200_annotations(tmp_path: Path) -> None:
    client, target = prepared_project(tmp_path)
    upload_photo(client, target)

    too_many = edit_state(
        annotations=[annotation(annotation_id=f"annotation-{index}") for index in range(201)]
    )
    response = save_edit(client, target, "uav.front", too_many)

    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "photo_edit_invalid"
    assert body["issues"][0]["message_key"] == "errors.inspectionWork.imageEditTooManyAnnotations"
    assert stored_document(target)["photo_edits"] == empty_photo_edits()


def test_photo_edit_write_failure_keeps_previous_state_and_file_readable(
    tmp_path: Path, monkeypatch: Any
) -> None:
    client, target = prepared_project(tmp_path)
    upload_photo(client, target)
    first = save_edit(client, target, "uav.front", edit_state(rotation=10))
    assert first.status_code == 200
    before = (target / "project.json").read_text(encoding="utf-8")

    import uavshield.projects.service as service_module

    def failing_write(*args: Any, **kwargs: Any) -> None:
        raise OSError("disk is full")

    monkeypatch.setattr(service_module, "write_json", failing_write)
    failed = save_edit(client, target, "uav.front", edit_state(rotation=20))

    assert failed.status_code == 500
    assert failed.json()["code"] == "photo_edit_write_failed"
    assert (target / "project.json").read_text(encoding="utf-8") == before
    assert list(target.glob(".project.json.*.tmp")) == []
    reopened = client.post("/api/projects/open", json={"path": str(target)})
    assert reopened.json()["photo_edits"]["uav.photos"]["uav.front"]["rotation"] == 10


def test_photo_edit_write_leaves_other_fields_and_slots_untouched(tmp_path: Path) -> None:
    client, target = prepared_project(tmp_path)
    upload_photo(client, target, "uav.front")
    upload_photo(client, target, "gcs.front")
    saved = save_project(client, target, name="原名稱", values={"client.name": "原單位"})
    assert saved.status_code == 200
    gcs_edit = save_edit(client, target, "gcs.front", edit_state(rotation=30)).json()["edit"]
    save_edit(client, target, "uav.front", edit_state(rotation=10))

    updated = save_edit(client, target, "uav.front", edit_state(rotation=15))
    assert updated.status_code == 200

    stored = stored_document(target)
    assert stored["name"] == "原名稱"
    assert stored["values"] == {"client.name": "原單位"}
    assert stored["photo_edits"]["gcs.photos"]["gcs.front"] == gcs_edit
    assert stored["photo_edits"]["uav.photos"]["uav.front"]["rotation"] == 15


def test_old_project_without_photo_edits_opens_as_unedited(tmp_path: Path) -> None:
    client, target = prepared_project(tmp_path)
    upload_photo(client, target)

    fresh = client.post("/api/projects/open", json={"path": str(target)})
    assert fresh.status_code == 200
    assert fresh.json()["photo_edits"] == empty_photo_edits()

    stored = stored_document(target)
    stored.pop("photo_edits", None)
    (target / "project.json").write_text(
        json.dumps(stored, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    reopened = client.post("/api/projects/open", json={"path": str(target)})
    assert reopened.status_code == 200
    assert reopened.json()["photo_edits"] == empty_photo_edits()


def test_full_save_clears_edit_only_for_replaced_or_removed_slot(tmp_path: Path) -> None:
    client, target = prepared_project(tmp_path)
    upload_photo(client, target, "uav.front")
    upload_photo(client, target, "gcs.front")
    save_edit(client, target, "uav.front", edit_state(rotation=10))
    save_edit(client, target, "gcs.front", edit_state(rotation=20))

    replacement = stage(client, target, "uav.front", make_png(), "new-front.png").json()
    replaced = save_project(
        client,
        target,
        photo_changes={"uav.front": {"action": "replace", "staged_id": replacement["staged_id"]}},
    )
    assert replaced.status_code == 200
    stored = stored_document(target)
    assert "uav.front" not in stored.get("photo_edits", {}).get("uav.photos", {})
    assert stored["photo_edits"]["gcs.photos"]["gcs.front"]["rotation"] == 20

    removed = save_project(
        client,
        target,
        photo_changes={"gcs.front": {"action": "remove"}},
    )
    assert removed.status_code == 200
    stored = stored_document(target)
    assert "gcs.front" not in stored.get("photo_edits", {}).get("gcs.photos", {})
    assert stored["photos"]["gcs.photos"] == {}


def test_photo_edit_and_full_save_serialize_instead_of_losing_each_other(
    tmp_path: Path, monkeypatch: Any
) -> None:
    """A single-slot autosave and a full save must not overwrite each other.

    Both handlers read and rewrite project.json. Without the shared project
    lock they can both read the old document, then each write its own change,
    and the later write silently drops the other one.
    """

    client, target = prepared_project(tmp_path)
    upload_photo(client, target, "uav.front")
    second_client = TestClient(create_app(data_dir=tmp_path / "shared-data"))

    service_module = importlib.import_module("uavshield.projects.service")
    real_load = service_module.load_project_document
    real_write = service_module.write_json
    barrier = threading.Barrier(2, timeout=1.0)

    def synchronized_load(resolved: Path) -> Any:
        document = real_load(resolved)
        with contextlib.suppress(threading.BrokenBarrierError):
            barrier.wait()
        return document

    def delayed_write(path: Path, payload: Any) -> None:
        # The photo edit lands second, so on unlocked code it overwrites the
        # full save's name and values with its stale copy.
        if threading.current_thread().name == "photo-edit" and path.name == "project.json":
            time.sleep(0.2)
        real_write(path, payload)

    monkeypatch.setattr(service_module, "load_project_document", synchronized_load)
    monkeypatch.setattr(service_module, "write_json", delayed_write)

    failures: list[str] = []

    def full_save() -> None:
        response = second_client.put(
            "/api/projects/save",
            json={
                "path": str(target),
                "name": "改名專案",
                "chapter_ids": ["6"],
                "values": {"client.name": "新委託單位"},
                "photo_changes": {},
            },
        )
        if response.status_code != 200:
            failures.append(response.text)

    def photo_edit() -> None:
        response = client.put(
            "/api/projects/photos/edit",
            json={
                "path": str(target),
                "slot_id": "uav.front",
                "edit": edit_state(rotation=90),
            },
        )
        if response.status_code != 200:
            failures.append(response.text)

    threads = [
        threading.Thread(target=full_save, name="full-save"),
        threading.Thread(target=photo_edit, name="photo-edit"),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=20)

    assert failures == []
    stored = stored_document(target)
    assert stored["name"] == "改名專案"
    assert stored["values"]["client.name"] == "新委託單位"
    assert stored["photo_edits"]["uav.photos"]["uav.front"]["rotation"] == 90
