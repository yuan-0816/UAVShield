"""Project information photos keep their rebuildable thumbnails consistent (ticket 04)."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from PIL import Image

from test_inspection_work_material_thumbnail import encoded_image
from test_projects_photos import (
    create_project,
    make_client,
    seed_active_standard,
    seed_catalog,
    stage,
)


def photo_content(
    client: TestClient, project: Path, slot_id: str, variant: str | None = None
) -> Any:
    params = {"path": str(project), "slot_id": slot_id}
    if variant is not None:
        params["variant"] = variant
    return client.get("/api/projects/photos/content", params=params)


def save_photo(client: TestClient, project: Path, slot_id: str, staged_id: str) -> Any:
    return client.put(
        "/api/projects/save",
        json={
            "path": str(project),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {slot_id: {"action": "replace", "staged_id": staged_id}},
        },
    )


def remove_photo(client: TestClient, project: Path, slot_id: str) -> Any:
    return client.put(
        "/api/projects/save",
        json={
            "path": str(project),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {slot_id: {"action": "remove"}},
        },
    )


def thumbnail_size(response: Any) -> tuple[int, int]:
    with Image.open(io.BytesIO(response.content)) as image:
        return image.size


def project_thumbnail(project: Path, group_dir: str = "UAV", stem: str = "uav.front") -> Path:
    return project / "project-information" / group_dir / ".derived" / f"{stem}.thumb.webp"


def make_project(client: TestClient, parent: Path) -> Path:
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    return Path(created["path"])


def test_project_photo_preview_generates_a_thumbnail_on_first_request(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    project = make_project(client, parent)
    staged = stage(client, project, "uav.front", encoded_image((1600, 900)), "front.jpg").json()
    assert save_photo(client, project, "uav.front", staged["staged_id"]).status_code == 200

    response = photo_content(client, project, "uav.front", "thumb")

    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("image/webp")
    assert thumbnail_size(response) == (480, 270)


def test_replacing_a_project_photo_never_serves_the_old_thumbnail(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    project = make_project(client, parent)
    first = stage(client, project, "uav.front", encoded_image((1600, 900)), "front.jpg").json()
    assert save_photo(client, project, "uav.front", first["staged_id"]).status_code == 200
    assert thumbnail_size(photo_content(client, project, "uav.front", "thumb")) == (480, 270)

    second = stage(
        client, project, "uav.front", encoded_image((900, 1600), "PNG"), "front.png"
    ).json()
    assert save_photo(client, project, "uav.front", second["staged_id"]).status_code == 200

    replaced = photo_content(client, project, "uav.front", "thumb")
    assert replaced.status_code == 200, replaced.text
    assert replaced.headers["content-type"].startswith("image/webp")
    assert thumbnail_size(replaced) == (270, 480)


def test_removing_a_project_photo_drops_its_thumbnail(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    project = make_project(client, parent)
    staged = stage(client, project, "uav.front", encoded_image((1600, 900)), "front.jpg").json()
    assert save_photo(client, project, "uav.front", staged["staged_id"]).status_code == 200
    assert photo_content(client, project, "uav.front", "thumb").status_code == 200
    assert project_thumbnail(project).is_file()

    removed = remove_photo(client, project, "uav.front")

    assert removed.status_code == 200, removed.text
    assert photo_content(client, project, "uav.front", "thumb").status_code == 404
    assert not project_thumbnail(project).exists()
