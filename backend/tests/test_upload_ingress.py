"""Restricted QR upload ingress (ticket 24)."""

from pathlib import Path
from urllib.parse import parse_qs, urlparse
from typing import Any

from fastapi.testclient import TestClient

from test_inspection_work import create_project, seed_active_standard, seed_catalog
from uavshield.main import create_app


class RecordingListener:
    """Stands in for the LAN listener so tests never open a real socket."""

    def __init__(self) -> None:
        self.start_calls = 0
        self.stop_calls = 0
        self.running = False

    def start(self) -> None:
        self.start_calls += 1
        self.running = True

    def stop(self) -> None:
        self.stop_calls += 1
        self.running = False

    @property
    def base_url(self) -> str | None:
        return "http://192.168.50.9:8001" if self.running else None


def make_client(tmp_path: Path) -> tuple[TestClient, Path, RecordingListener]:
    listener = RecordingListener()
    client = TestClient(
        create_app(
            data_dir=tmp_path / "shared-data",
            ingress_listener_factory=lambda _app: listener,
        )
    )
    parent = tmp_path / "projects-parent"
    parent.mkdir(exist_ok=True)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    return client, Path(created["path"]), listener


def upload_session(client: TestClient, project: Path) -> Any:
    return client.get("/api/projects/upload-session", params={"path": str(project)})


def session_token(url: str) -> str:
    return parse_qs(urlparse(url).query)["token"][0]


def test_open_project_mints_upload_session_and_close_revokes_it(tmp_path: Path) -> None:
    client, project, listener = make_client(tmp_path)

    opened = client.post("/api/projects/open", json={"path": str(project)})
    assert opened.status_code == 200, opened.text

    session = upload_session(client, project)
    assert session.status_code == 200, session.text
    url = session.json()["url"]
    token = session_token(url)
    assert url.startswith("http://192.168.50.9:8001/upload?token=")
    assert len(token) == 64
    assert listener.start_calls == 1

    closed = client.post("/api/projects/close", json={"path": str(project)})
    assert closed.status_code == 200, closed.text
    assert closed.json() == {"path": str(project), "upload_session_revoked": True}
    assert listener.stop_calls == 1

    assert upload_session(client, project).status_code == 404

    # Reopening the same project issues a brand new link.
    client.post("/api/projects/open", json={"path": str(project)})
    reopened = upload_session(client, project)
    assert reopened.status_code == 200
    assert session_token(reopened.json()["url"]) != token


def test_repeated_open_keeps_the_active_session_token(tmp_path: Path) -> None:
    client, project, _listener = make_client(tmp_path)

    client.post("/api/projects/open", json={"path": str(project)})
    first = session_token(upload_session(client, project).json()["url"])
    # The workspace re-queries the open endpoint; the published QR must survive.
    client.post("/api/projects/open", json={"path": str(project)})
    second = session_token(upload_session(client, project).json()["url"])

    assert second == first


def test_opening_another_project_revokes_the_previous_session(tmp_path: Path) -> None:
    client, project, _listener = make_client(tmp_path)

    first_open = client.post("/api/projects/open", json={"path": str(project)})
    assert first_open.status_code == 200, first_open.text
    stale_token = session_token(upload_session(client, project).json()["url"])

    created = client.post(
        "/api/projects",
        json={
            "name": "另一專案",
            "parent_path": str(project.parent),
            "standard_version_id": first_open.json()["standard_version_id"],
            "chapter_ids": ["6"],
        },
    )
    assert created.status_code == 201, created.text
    other = Path(created.json()["path"])

    client.post("/api/projects/open", json={"path": str(other)})
    assert upload_session(client, project).status_code == 404
    assert upload_session(client, other).status_code == 200
    assert stale_token != session_token(upload_session(client, other).json()["url"])


def test_upload_session_validates_the_requested_project_path(tmp_path: Path) -> None:
    client, project, _listener = make_client(tmp_path)
    client.post("/api/projects/open", json={"path": str(project)})

    missing = client.get(
        "/api/projects/upload-session", params={"path": str(tmp_path / "不存在")}
    )
    assert missing.status_code == 422, missing.text

    wrong = client.get(
        "/api/projects/upload-session", params={"path": str(tmp_path / "projects-parent")}
    )
    assert wrong.status_code == 404, wrong.text
