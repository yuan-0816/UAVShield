from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from uavshield.main import create_app

INDEX_MARKER = "<title>UAVShield</title>"


@pytest.fixture
def built_frontend(tmp_path: Path) -> Path:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text(
        f"<!doctype html><html><head>{INDEX_MARKER}</head></html>", "utf-8"
    )
    (dist / "assets" / "app.js").write_text("console.log('uavshield');", "utf-8")
    return dist


def test_root_serves_built_index(built_frontend: Path) -> None:
    client = TestClient(create_app(static_dir=built_frontend))

    response = client.get("/")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert INDEX_MARKER in response.text


def test_client_route_falls_back_to_index(built_frontend: Path) -> None:
    client = TestClient(create_app(static_dir=built_frontend))

    response = client.get("/settings/project-information")

    assert response.status_code == 200
    assert INDEX_MARKER in response.text


def test_built_asset_is_served_from_disk(built_frontend: Path) -> None:
    client = TestClient(create_app(static_dir=built_frontend))

    response = client.get("/assets/app.js")

    assert response.status_code == 200
    assert response.text == "console.log('uavshield');"


def test_unknown_api_route_is_not_swallowed_by_spa_fallback(built_frontend: Path) -> None:
    client = TestClient(create_app(static_dir=built_frontend))

    response = client.get("/api/not-a-route")

    assert response.status_code == 404
    assert response.headers["content-type"].startswith("application/json")


def test_missing_build_reports_unbuilt_frontend(tmp_path: Path) -> None:
    client = TestClient(create_app(static_dir=tmp_path / "missing"))

    response = client.get("/")

    assert response.status_code == 503
    assert response.json()["code"] == "frontend_not_built"


def test_missing_static_asset_is_not_replaced_by_index(built_frontend: Path) -> None:
    client = TestClient(create_app(static_dir=built_frontend))

    response = client.get("/assets/missing.js")

    assert response.status_code == 404


def test_static_server_does_not_escape_build_directory(
    built_frontend: Path, tmp_path: Path
) -> None:
    (tmp_path / "secret.txt").write_text("secret", "utf-8")
    client = TestClient(create_app(static_dir=built_frontend))

    response = client.get("/..%2Fsecret.txt")

    assert response.status_code == 404
    assert "secret" not in response.text
