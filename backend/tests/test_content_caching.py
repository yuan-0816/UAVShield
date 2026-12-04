"""Conditional content responses and stable versioned URLs (ticket 06).

The public seam is HTTP: caching is observed through status codes, headers, the
presence of a body, and the version a list response publishes. Tests never
inspect the internal version computation or the derived file layout.
"""

from __future__ import annotations

import io
import os
import time
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from PIL import Image

from test_inspection_work_materials import prepare_project, upload
from test_projects_photos import (
    create_project,
    make_client,
    seed_active_standard,
    seed_catalog,
    stage,
)

PHOTOS_RELATIVE = Path("inspection-materials") / "6.1.1" / "UAV" / "photos"


def encoded_image(
    size: tuple[int, int] = (640, 360), color: tuple[int, int, int] = (90, 20, 200)
) -> bytes:
    image = Image.new("RGB", size, color)
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG")
    return buffer.getvalue()


def content(
    client: TestClient,
    project: Path,
    material_id: str,
    variant: str | None = None,
    headers: dict[str, str] | None = None,
) -> Any:
    params = {
        "path": str(project),
        "test_item_id": "6.1.1",
        "target": "UAV",
        "material_id": material_id,
    }
    if variant is not None:
        params["variant"] = variant
    return client.get("/api/inspection-work/materials/content", params=params, headers=headers)


def material_list(client: TestClient, project: Path) -> Any:
    return client.get(
        "/api/inspection-work/materials",
        params={"path": str(project), "test_item_id": "6.1.1", "target": "UAV"},
    )


def uploaded_photo(client: TestClient, project: Path) -> str:
    created = upload(client, project, "照片.jpg", encoded_image(), "image/jpeg")
    assert created.status_code == 201, created.text
    return created.json()["material_id"]


def test_thumbnail_response_is_long_lived_and_versioned(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    material_id = uploaded_photo(client, project)

    response = content(client, project, material_id, "thumb")

    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("image/webp")
    assert response.headers["etag"].startswith('"')
    assert response.headers["last-modified"]
    cache_control = response.headers["cache-control"]
    assert "max-age=31536000" in cache_control
    assert "immutable" in cache_control


def test_original_response_asks_the_browser_to_revalidate(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    material_id = uploaded_photo(client, project)

    response = content(client, project, material_id, "original")

    assert response.status_code == 200, response.text
    assert "no-cache" in response.headers["cache-control"]
    assert "immutable" not in response.headers["cache-control"]


def corrupt_stored_photo(project: Path, material_id: str) -> None:
    """Make derivative generation fail while the original stays servable."""
    stored = next((project / PHOTOS_RELATIVE).glob(f"{material_id}.*"))
    stored.write_bytes(b"not an image")
    future = time.time() + 10
    os.utime(stored, (future, future))


def test_failed_thumbnail_falls_back_to_a_revalidating_original(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    material_id = uploaded_photo(client, project)
    corrupt_stored_photo(project, material_id)

    response = content(client, project, material_id, "thumb")

    assert response.status_code == 200, response.text
    cache_control = response.headers["cache-control"]
    assert "immutable" not in cache_control
    assert "no-cache" in cache_control


def test_display_variant_without_a_derived_copy_revalidates(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    material_id = uploaded_photo(client, project)

    # A JPEG displays natively, so display falls back to the original bytes.
    response = content(client, project, material_id, "display")

    assert response.status_code == 200, response.text
    cache_control = response.headers["cache-control"]
    assert "immutable" not in cache_control
    assert "no-cache" in cache_control


def test_matching_etag_returns_304_without_a_body(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    material_id = uploaded_photo(client, project)
    first = content(client, project, material_id, "thumb")
    etag = first.headers["etag"]

    second = content(client, project, material_id, "thumb", headers={"If-None-Match": etag})

    assert second.status_code == 304
    assert second.content == b""
    assert second.headers["etag"] == etag


def test_matching_if_modified_since_returns_304_without_a_body(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    material_id = uploaded_photo(client, project)
    first = content(client, project, material_id, "thumb")

    second = content(
        client,
        project,
        material_id,
        "thumb",
        headers={"If-Modified-Since": first.headers["last-modified"]},
    )

    assert second.status_code == 304
    assert second.content == b""


def test_material_list_publishes_a_stable_content_version(tmp_path: Path) -> None:
    client, project = prepare_project(tmp_path)
    material_id = uploaded_photo(client, project)

    first = material_list(client, project)
    assert first.status_code == 200, first.text
    photo = first.json()["photos"][0]
    assert photo["material_id"] == material_id
    assert photo["content_version"]

    second = material_list(client, project)
    assert second.json()["photos"][0]["content_version"] == photo["content_version"]


def test_replacing_the_original_changes_the_version_and_revalidates_the_thumbnail(
    tmp_path: Path,
) -> None:
    client, project = prepare_project(tmp_path)
    material_id = uploaded_photo(client, project)
    before = material_list(client, project).json()["photos"][0]["content_version"]
    old_thumb = content(client, project, material_id, "thumb")
    stored = next((project / PHOTOS_RELATIVE).glob(f"{material_id}.*"))

    stored.write_bytes(encoded_image(color=(20, 200, 40)))
    os.utime(stored, None)

    regenerated = content(client, project, material_id, "thumb")
    assert regenerated.status_code == 200, regenerated.text
    assert regenerated.content != old_thumb.content
    assert regenerated.headers["etag"] != old_thumb.headers["etag"]

    after = material_list(client, project).json()["photos"][0]["content_version"]
    assert after != before

    revalidated = content(
        client,
        project,
        material_id,
        "thumb",
        headers={"If-None-Match": old_thumb.headers["etag"]},
    )
    assert revalidated.status_code == 200
    assert revalidated.content == regenerated.content


def project_with_photo(tmp_path: Path) -> tuple[TestClient, Path]:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    staged = stage(client, target, "uav.front", encoded_image((40, 30)), "front.jpg")
    assert staged.status_code == 201, staged.text
    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {
                "uav.front": {"action": "replace", "staged_id": staged.json()["staged_id"]}
            },
        },
    )
    assert saved.status_code == 200, saved.text
    return client, target


def test_project_information_publishes_a_per_photo_version(tmp_path: Path) -> None:
    client, target = project_with_photo(tmp_path)

    opened = client.post("/api/projects/open", json={"path": str(target)})

    assert opened.status_code == 200, opened.text
    versions = opened.json()["photo_versions"]
    assert versions["uav.photos"]["uav.front"]


def test_unrelated_project_save_keeps_the_same_photo_version(tmp_path: Path) -> None:
    client, target = project_with_photo(tmp_path)
    before = client.post("/api/projects/open", json={"path": str(target)}).json()["photo_versions"]

    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "改名專案",
            "chapter_ids": ["6"],
            "values": {"client.name": "委託單位"},
            "photo_changes": {},
        },
    )

    assert saved.status_code == 200, saved.text
    assert saved.json()["photo_versions"] == before


def test_replacing_one_project_photo_changes_only_that_photo_version(tmp_path: Path) -> None:
    client, target = project_with_photo(tmp_path)
    gcs = stage(client, target, "gcs.front", encoded_image((40, 30)), "gcs.jpg")
    assert gcs.status_code == 201, gcs.text
    with_gcs = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {
                "gcs.front": {"action": "replace", "staged_id": gcs.json()["staged_id"]}
            },
        },
    )
    before = with_gcs.json()["photo_versions"]

    replacement = stage(
        client, target, "uav.front", encoded_image((50, 40), (200, 30, 30)), "new.jpg"
    )
    assert replacement.status_code == 201, replacement.text
    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {
                "uav.front": {"action": "replace", "staged_id": replacement.json()["staged_id"]}
            },
        },
    )

    assert saved.status_code == 200, saved.text
    after = saved.json()["photo_versions"]
    assert after["uav.photos"]["uav.front"] != before["uav.photos"]["uav.front"]
    assert after["gcs.photos"]["gcs.front"] == before["gcs.photos"]["gcs.front"]


def test_project_photo_content_returns_304_on_a_matching_etag(tmp_path: Path) -> None:
    client, target = project_with_photo(tmp_path)
    params = {"path": str(target), "slot_id": "uav.front", "variant": "thumb"}
    first = client.get("/api/projects/photos/content", params=params)

    assert first.status_code == 200, first.text
    second = client.get(
        "/api/projects/photos/content",
        params=params,
        headers={"If-None-Match": first.headers["etag"]},
    )

    assert second.status_code == 304
    assert second.content == b""


def test_project_photo_display_fallback_revalidates(tmp_path: Path) -> None:
    client, target = project_with_photo(tmp_path)

    response = client.get(
        "/api/projects/photos/content",
        params={"path": str(target), "slot_id": "uav.front", "variant": "display"},
    )

    assert response.status_code == 200, response.text
    cache_control = response.headers["cache-control"]
    assert "immutable" not in cache_control
    assert "no-cache" in cache_control


def test_project_photo_original_revalidates_after_replacement(tmp_path: Path) -> None:
    client, target = project_with_photo(tmp_path)
    params = {"path": str(target), "slot_id": "uav.front", "variant": "original"}
    first = client.get("/api/projects/photos/content", params=params)
    assert first.status_code == 200, first.text
    assert "no-cache" in first.headers["cache-control"]

    replacement = stage(
        client, target, "uav.front", encoded_image((50, 40), (10, 10, 10)), "new.jpg"
    )
    assert replacement.status_code == 201, replacement.text
    saved = client.put(
        "/api/projects/save",
        json={
            "path": str(target),
            "name": "測試專案",
            "chapter_ids": ["6"],
            "values": {},
            "photo_changes": {
                "uav.front": {"action": "replace", "staged_id": replacement.json()["staged_id"]}
            },
        },
    )
    assert saved.status_code == 200, saved.text

    second = client.get(
        "/api/projects/photos/content",
        params=params,
        headers={"If-None-Match": first.headers["etag"]},
    )

    assert second.status_code == 200
    assert second.content != first.content
