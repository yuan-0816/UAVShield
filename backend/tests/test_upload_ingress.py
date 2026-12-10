"""Restricted QR upload ingress (ticket 24)."""

import os
import socket
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from fastapi import FastAPI
from fastapi.testclient import TestClient

from test_inspection_work import create_project, seed_active_standard, seed_catalog
from uavshield.main import create_app

TOKEN_HEADER = "X-Upload-Token"
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"ticket24-fake-png-body"


class RecordingListener:
    """Stands in for the LAN listener so tests never open a real socket."""

    def __init__(self) -> None:
        self.start_calls = 0
        self.stop_calls = 0
        self.reconfigure_calls: list[list[str]] = []
        self.running = False

    def start(self) -> None:
        self.start_calls += 1
        self.running = True

    def stop(self) -> None:
        self.stop_calls += 1
        self.running = False

    def reconfigure(self, hosts: list[str]) -> None:
        self.reconfigure_calls.append(list(hosts))
        self.running = True

    @property
    def endpoints(self) -> list[Any]:
        from uavshield.upload_ingress.listener import IngressEndpoint

        return [
            IngressEndpoint("127.0.0.1", self.running),
            IngressEndpoint("192.168.50.9", self.running),
            IngressEndpoint("10.0.0.7", False),
        ]

    def url_for(self, address: str) -> str | None:
        if not self.running or address == "10.0.0.7":
            return None
        return f"http://{address}:8001"


@dataclass
class Harness:
    app: FastAPI
    client: TestClient
    ingress: TestClient
    ingress_app: FastAPI
    project: Path
    listener: RecordingListener
    sleep: RecordingSleepInhibitor


class RecordingSleepInhibitor:
    """Records the system wake request without touching the OS."""

    def __init__(self) -> None:
        self.acquire_calls = 0
        self.release_calls = 0
        self.active = False

    def acquire(self) -> None:
        self.acquire_calls += 1
        self.active = True

    def release(self) -> None:
        self.release_calls += 1
        self.active = False


def make_harness(
    tmp_path: Path,
    static_dir: Path | None = None,
    dev_server_url: str | None = None,
) -> Harness:
    listener = RecordingListener()
    sleep = RecordingSleepInhibitor()
    app = create_app(
        data_dir=tmp_path / "shared-data",
        static_dir=static_dir,
        ingress_listener_factory=lambda _app: listener,
        sleep_inhibitor=sleep,
        dev_server_url=dev_server_url,
    )
    client = TestClient(app)
    parent = tmp_path / "projects-parent"
    parent.mkdir(exist_ok=True)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    return Harness(
        app=app,
        client=client,
        ingress=TestClient(app.state.upload_ingress_app),
        ingress_app=app.state.upload_ingress_app,
        project=Path(created["path"]),
        listener=listener,
        sleep=sleep,
    )


def open_project(harness: Harness, path: Path | None = None) -> dict[str, Any]:
    response = harness.client.post(
        "/api/projects/open", json={"path": str(path or harness.project)}
    )
    assert response.status_code == 200, response.text
    return response.json()


def upload_session(harness: Harness, path: Path | None = None) -> Any:
    return harness.client.get(
        "/api/projects/upload-session", params={"path": str(path or harness.project)}
    )


def session_token(url: str) -> str:
    return parse_qs(urlparse(url).query)["token"][0]


def session_addresses(harness: Harness, path: Path | None = None) -> list[dict[str, Any]]:
    return upload_session(harness, path).json()["addresses"]


def active_token(harness: Harness) -> str:
    open_project(harness)
    addresses = session_addresses(harness)
    url = next(
        entry["url"] for entry in addresses if entry["address"] == "192.168.50.9" and entry["url"]
    )
    return session_token(url)


def token_header(token: str) -> dict[str, str]:
    return {TOKEN_HEADER: token}


def route_paths(app: FastAPI) -> set[str]:
    """Every path an app serves, including include_in_schema=False routes."""
    paths: set[str] = set()

    def walk(routes: Any, prefix: str) -> None:
        for route in routes:
            inner = getattr(route, "original_router", None)
            if inner is not None:
                context_prefix = getattr(route.include_context, "prefix", "") or ""
                walk(inner.routes, f"{prefix}{context_prefix}")
                continue
            path = getattr(route, "path", None)
            if path is not None:
                paths.add(f"{prefix}{path}")

    walk(app.routes, "")
    return paths


def test_open_project_mints_upload_session_and_close_revokes_it(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)

    open_project(harness)

    session = upload_session(harness)
    assert session.status_code == 200, session.text
    body = session.json()
    assert body["project_name"] == "測試專案"
    by_address = {entry["address"]: entry for entry in body["addresses"]}
    assert set(by_address) == {"127.0.0.1", "192.168.50.9", "10.0.0.7"}
    assert by_address["127.0.0.1"]["available"] is True
    assert by_address["127.0.0.1"]["url"].startswith("http://127.0.0.1:8001/upload?token=")
    assert by_address["192.168.50.9"]["url"].startswith("http://192.168.50.9:8001/upload?token=")
    assert by_address["10.0.0.7"] == {
        "address": "10.0.0.7",
        "url": None,
        "available": False,
    }
    token = session_token(by_address["192.168.50.9"]["url"])
    assert len(token) == 64
    assert harness.listener.start_calls == 1

    closed = harness.client.post("/api/projects/close", json={"path": str(harness.project)})
    assert closed.status_code == 200, closed.text
    assert closed.json() == {"path": str(harness.project), "upload_session_revoked": True}
    assert harness.listener.stop_calls == 1

    assert upload_session(harness).status_code == 404


def test_repeated_open_of_the_same_project_keeps_the_session_token(tmp_path: Path) -> None:
    """Spec: the token stays fixed while the process keeps one project open."""
    harness = make_harness(tmp_path)

    open_project(harness)
    first = session_token(
        next(
            entry["url"]
            for entry in session_addresses(harness)
            if entry["address"] == "192.168.50.9"
        )
    )
    open_project(harness)
    second = session_token(
        next(
            entry["url"]
            for entry in session_addresses(harness)
            if entry["address"] == "192.168.50.9"
        )
    )
    open_project(harness)

    assert second == first
    assert harness.app.state.upload_sessions.resolve(first) is not None
    assert harness.listener.start_calls == 1


def test_changing_the_displayed_address_does_not_change_the_token(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)

    addresses = session_addresses(harness)
    loopback = next(entry for entry in addresses if entry["address"] == "127.0.0.1")
    lan = next(entry for entry in addresses if entry["address"] == "192.168.50.9")

    assert session_token(loopback["url"]) == session_token(lan["url"])


def test_refresh_rebinds_addresses_without_rotating_the_token(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)
    before = session_token(
        next(
            entry["url"]
            for entry in session_addresses(harness)
            if entry["address"] == "192.168.50.9"
        )
    )

    refreshed = harness.client.post(
        "/api/projects/upload-session/refresh", params={"path": str(harness.project)}
    )

    assert refreshed.status_code == 200, refreshed.text
    assert harness.listener.reconfigure_calls, "refresh must re-detect interfaces"
    after = session_token(
        next(
            entry["url"]
            for entry in refreshed.json()["addresses"]
            if entry["address"] == "192.168.50.9"
        )
    )
    assert after == before
    assert harness.app.state.upload_sessions.resolve(after) is not None

    harness.client.post("/api/projects/close", json={"path": str(harness.project)})
    missing = harness.client.post(
        "/api/projects/upload-session/refresh", params={"path": str(harness.project)}
    )
    assert missing.status_code == 404, missing.text


def test_opening_another_project_revokes_the_previous_session(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)

    first_open = open_project(harness)
    stale_token = session_token(
        next(
            entry["url"]
            for entry in session_addresses(harness)
            if entry["address"] == "192.168.50.9"
        )
    )

    created = harness.client.post(
        "/api/projects",
        json={
            "name": "另一專案",
            "parent_path": str(harness.project.parent),
            "standard_version_id": first_open["standard_version_id"],
            "chapter_ids": ["6"],
        },
    )
    assert created.status_code == 201, created.text
    other = Path(created.json()["path"])

    open_project(harness, other)
    assert upload_session(harness).status_code == 404
    assert upload_session(harness, other).status_code == 200
    other_addresses = session_addresses(harness, other)
    other_token = session_token(
        next(entry["url"] for entry in other_addresses if entry["address"] == "192.168.50.9")
    )
    assert stale_token != other_token


def test_upload_session_validates_the_requested_project_path(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    open_project(harness)

    missing = harness.client.get(
        "/api/projects/upload-session", params={"path": str(tmp_path / "不存在")}
    )
    assert missing.status_code == 422, missing.text

    wrong = harness.client.get(
        "/api/projects/upload-session", params={"path": str(tmp_path / "projects-parent")}
    )
    assert wrong.status_code == 404, wrong.text


def test_destinations_list_only_in_scope_test_items_and_active_targets(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    response = harness.ingress.get("/upload/api/destinations", headers=token_header(token))

    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == {"project_name", "destinations"}
    assert body["project_name"] == "測試專案"
    # Only the display name leaves the process: no project path or token.
    assert str(harness.project) not in response.text
    assert token not in response.text
    assert body["destinations"] == [
        {"test_item_id": "6.1.1", "name": "機體盤查", "targets": ["UAV"]},
        {"test_item_id": "6.1.2", "name": "地面站盤查", "targets": ["UAV", "GCS"]},
        {"test_item_id": "8.1.1", "name": "通行防護", "targets": ["GCS"]},
    ]

    # Chapter 8.2 is outside the project scope and must not be offered.
    listed = {item["test_item_id"] for item in body["destinations"]}
    assert "8.2.1" not in listed


def test_destinations_follow_the_enabled_inspection_mode(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    switched = harness.client.post(
        "/api/inspection-work/mode",
        json={"path": str(harness.project), "test_item_id": "6.1.2", "mode": "joint"},
    )
    assert switched.status_code == 200, switched.text

    response = harness.ingress.get("/upload/api/destinations", headers=token_header(token))
    assert response.status_code == 200, response.text
    by_id = {item["test_item_id"]: item for item in response.json()["destinations"]}
    assert by_id["6.1.2"]["targets"] == ["UAV_GCS"]


def test_destinations_reject_missing_and_foreign_tokens(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    without_header = harness.ingress.get("/upload/api/destinations")
    assert without_header.status_code == 401, without_header.text
    assert without_header.json()["code"] == "upload_session_invalid"

    wrong_token = harness.ingress.get("/upload/api/destinations", headers=token_header("f" * 64))
    assert wrong_token.status_code == 401, wrong_token.text

    # A revoked token stops working the moment the project is closed.
    harness.client.post("/api/projects/close", json={"path": str(harness.project)})
    after_close = harness.ingress.get("/upload/api/destinations", headers=token_header(token))
    assert after_close.status_code == 401, after_close.text


def material_list(harness: Harness, test_item_id: str = "6.1.1", target: str = "UAV") -> Any:
    return harness.client.get(
        "/api/inspection-work/materials",
        params={"path": str(harness.project), "test_item_id": test_item_id, "target": target},
    )


def create_external_job(
    harness: Harness,
    token: str | None,
    *,
    test_item_id: str = "6.1.1",
    target: str = "UAV",
    filename: str = "截圖.png",
    content_type: str = "image/png",
    size_bytes: int = len(PNG_BYTES),
) -> Any:
    headers = token_header(token) if token is not None else {}
    return harness.ingress.post(
        "/upload/api/uploads",
        headers=headers,
        data={
            "test_item_id": test_item_id,
            "target": target,
            "filename": filename,
            "content_type": content_type,
            "size_bytes": str(size_bytes),
            "fingerprint": "e2e-fingerprint",
        },
    )


def test_valid_token_transfers_one_job_and_main_project_reads_it_back(
    tmp_path: Path,
) -> None:
    from upload_payloads import upload_ingress_file

    harness = make_harness(tmp_path)
    token = active_token(harness)

    response = upload_ingress_file(harness, token, "截圖.png", PNG_BYTES, "image/png")

    assert response.status_code == 200, response.text
    record = response.json()
    assert record["kind"] == "photo"
    assert record["display_name"] == "照片_001"
    assert record["original_filename"] == "截圖.png"
    assert record["size_bytes"] == len(PNG_BYTES)

    material_id = record["material_id"]
    stored = (
        harness.project / "inspection-materials" / "6.1.1" / "UAV" / "photos" / f"{material_id}.png"
    )
    assert stored.read_bytes() == PNG_BYTES
    jobs = harness.project / "inspection-materials" / ".upload-jobs"
    assert not jobs.exists() or list(jobs.iterdir()) == []

    # Read back through the main loopback API of the formal project.
    listed = material_list(harness)
    assert listed.status_code == 200, listed.text
    assert [photo["material_id"] for photo in listed.json()["photos"]] == [material_id]


def test_close_during_an_in_flight_upload_prevents_registration(tmp_path: Path) -> None:
    from upload_payloads import fingerprint

    harness = make_harness(tmp_path)
    token = active_token(harness)
    project = harness.project

    created = harness.ingress.post(
        "/upload/api/uploads",
        headers=token_header(token),
        data={
            "test_item_id": "6.1.1",
            "target": "UAV",
            "filename": "截圖.png",
            "content_type": "image/png",
            "size_bytes": str(len(PNG_BYTES)),
            "fingerprint": fingerprint(PNG_BYTES),
        },
    )
    assert created.status_code == 201, created.text
    upload_id = created.json()["upload_id"]
    partial = harness.ingress.put(
        f"/upload/api/uploads/{upload_id}/chunks",
        headers={**token_header(token), "Content-Type": "application/octet-stream"},
        params={"offset": 0},
        content=PNG_BYTES[:10],
    )
    assert partial.status_code == 200, partial.text

    harness.client.post("/api/projects/close", json={"path": str(project)})
    response = harness.ingress.post(
        f"/upload/api/uploads/{upload_id}/complete", headers=token_header(token)
    )

    assert response.status_code == 401, response.text
    assert response.json()["code"] == "upload_session_invalid"
    assert material_list(harness).json()["photos"] == []

    target_dir = project / "inspection-materials" / "6.1.1" / "UAV"
    photos = target_dir / "photos"
    assert not photos.exists() or list(photos.iterdir()) == []
    files = target_dir / "files"
    assert not files.exists() or list(files.iterdir()) == []
    jobs = project / "inspection-materials" / ".upload-jobs"
    assert not jobs.exists() or list(jobs.iterdir()) == []


def test_upload_rejects_missing_wrong_and_revoked_tokens(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    without_token = create_external_job(harness, None)
    assert without_token.status_code == 401, without_token.text
    assert without_token.json()["code"] == "upload_session_invalid"

    wrong_token = create_external_job(harness, "0" * 64)
    assert wrong_token.status_code == 401, wrong_token.text

    harness.client.post("/api/projects/close", json={"path": str(harness.project)})
    revoked = create_external_job(harness, token)
    assert revoked.status_code == 401, revoked.text
    assert material_list(harness).json()["photos"] == []


def test_upload_rejects_destinations_outside_the_active_scope(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    unknown_item = create_external_job(harness, token, test_item_id="9.9.9")
    assert unknown_item.status_code == 404, unknown_item.text

    harness.client.post(
        "/api/inspection-work/mode",
        json={"path": str(harness.project), "test_item_id": "6.1.2", "mode": "joint"},
    )
    disabled_target = create_external_job(harness, token, test_item_id="6.1.2", target="UAV")
    assert disabled_target.status_code == 409, disabled_target.text

    out_of_scope = create_external_job(harness, token, test_item_id="8.2.1")
    assert out_of_scope.status_code == 404, out_of_scope.text


def test_upload_ignores_path_injection_in_identifiers_and_filenames(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    from upload_payloads import upload_ingress_file

    injected_item = create_external_job(harness, token, test_item_id="../../..")
    assert injected_item.status_code in (404, 422), injected_item.text

    injected_target = create_external_job(harness, token, target="../GCS")
    assert injected_target.status_code == 422, injected_target.text

    traversal_name = upload_ingress_file(
        harness, token, "../../../evil.png", PNG_BYTES, "image/png"
    )
    assert traversal_name.status_code == 200, traversal_name.text
    record = traversal_name.json()
    assert record["original_filename"] == "evil.png"
    assert not (harness.project.parent / "evil.png").exists()
    assert not (harness.project / "evil.png").exists()

    junk_token = create_external_job(harness, "../../etc/passwd")
    assert junk_token.status_code == 401, junk_token.text


def test_ingress_offers_no_listing_or_download_of_existing_data(
    tmp_path: Path,
) -> None:
    from upload_payloads import upload_ingress_file

    harness = make_harness(tmp_path)
    token = active_token(harness)
    assert (
        upload_ingress_file(harness, token, "截圖.png", PNG_BYTES, "image/png").status_code == 200
    )

    allowed_routes = {
        "/upload/api/destinations",
        "/upload/api/uploads",
        "/upload/api/uploads/{upload_id}",
        "/upload/api/uploads/{upload_id}/chunks",
        "/upload/api/uploads/{upload_id}/reselect",
        "/upload/api/uploads/{upload_id}/complete",
        "/upload/api/uploads/{upload_id}/cancel",
        "/upload/api/{rest:path}",
        "/assets",
        "/",
        "/{requested_path:path}",
    }
    assert route_paths(harness.ingress_app) <= allowed_routes

    probes = [
        "/upload/api/materials",
        "/upload/api/materials/content",
        "/upload/api/destinations/extra",
        "/api/inspection-work/materials",
        "/api/projects",
        "/api/standards",
        "/projects/workspace",
        "/standards",
    ]
    for probe in probes:
        get_status = harness.ingress.get(probe).status_code
        head_status = harness.ingress.head(probe).status_code
        assert get_status in (404, 405), probe
        assert head_status in (404, 405), probe
        assert "material_id" not in harness.ingress.get(probe).text, probe


def test_main_api_does_not_serve_ingress_routes(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    assert not any(path.startswith("/upload/api") for path in route_paths(harness.app))


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def test_serve_binds_the_main_server_to_loopback_only(monkeypatch: Any) -> None:
    from uavshield.main import serve
    from uavshield.settings import Settings

    captured: dict[str, Any] = {}
    args: list[Any] = []

    def fake_run(*run_args: Any, **kwargs: Any) -> None:
        args.extend(run_args)
        captured.update(kwargs)

    monkeypatch.setenv("UAVSHIELD_INGRESS_PORT", "8124")
    monkeypatch.setattr("uavshield.main.uvicorn.run", fake_run)

    serve(Settings(port=8123))

    assert args[0] == "uavshield.main:create_app_with_ingress"
    assert captured["factory"] is True
    assert captured["host"] == "127.0.0.1"
    assert captured["port"] == 8123
    assert captured["workers"] == 1


def test_ingress_port_follows_the_main_port(monkeypatch: Any) -> None:
    from uavshield.settings import DEFAULT_PORT, ingress_port_from_environment

    monkeypatch.delenv("UAVSHIELD_INGRESS_PORT", raising=False)
    assert ingress_port_from_environment() == DEFAULT_PORT + 1

    monkeypatch.setenv("UAVSHIELD_INGRESS_PORT", "9123")
    assert ingress_port_from_environment() == 9123


def test_serve_respects_an_explicit_ingress_port_override(monkeypatch: Any) -> None:
    """ADR-0035: a set UAVSHIELD_INGRESS_PORT wins over main port + 1."""
    from uavshield.main import serve
    from uavshield.settings import Settings

    monkeypatch.setenv("UAVSHIELD_INGRESS_PORT", "7777")

    def fake_run(*run_args: Any, **kwargs: Any) -> None:
        return None

    monkeypatch.setattr("uavshield.main.uvicorn.run", fake_run)

    serve(Settings(port=8123))

    assert os.environ["UAVSHIELD_INGRESS_PORT"] == "7777"


def test_serve_derives_the_ingress_port_one_above_a_custom_main_port(
    monkeypatch: Any,
) -> None:
    """Without an override the ingress tracks the actual main port."""
    from uavshield.main import serve
    from uavshield.settings import Settings

    def fake_run(*run_args: Any, **kwargs: Any) -> None:
        return None

    monkeypatch.setattr("uavshield.main.uvicorn.run", fake_run)
    original = os.environ.pop("UAVSHIELD_INGRESS_PORT", None)
    try:
        serve(Settings(port=9000))
        assert os.environ.get("UAVSHIELD_INGRESS_PORT") == "9001"
    finally:
        if original is None:
            os.environ.pop("UAVSHIELD_INGRESS_PORT", None)
        else:
            os.environ["UAVSHIELD_INGRESS_PORT"] = original


def test_private_ipv4_enumeration_filters_non_usable_addresses() -> None:
    from uavshield.upload_ingress.listener import enumerate_private_ipv4

    addresses = enumerate_private_ipv4(
        [
            "127.0.0.1",
            "192.168.50.9",
            "10.0.0.7",
            "172.16.4.2",
            "8.8.8.8",
            "169.254.12.34",
            "203.0.113.9",
            "100.64.0.3",
            "192.168.50.9",
        ]
    )

    assert addresses == ["10.0.0.7", "172.16.4.2", "192.168.50.9"]


def test_session_holds_a_system_wake_request_until_close(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)

    open_project(harness)
    assert harness.sleep.active is True
    assert harness.sleep.acquire_calls == 1

    # Reopening the same project neither rotates the token nor asks twice.
    open_project(harness)
    assert harness.sleep.acquire_calls == 1

    harness.client.post("/api/projects/close", json={"path": str(harness.project)})
    assert harness.sleep.active is False
    assert harness.sleep.release_calls == 1


def test_threaded_listener_keeps_working_addresses_when_one_bind_fails(tmp_path: Path) -> None:
    from uavshield.upload_ingress.listener import ThreadedIngressListener

    port = free_port()
    listener = ThreadedIngressListener(
        ["127.0.0.1", "203.0.113.9"], port, create_app(data_dir=tmp_path / "data")
    )
    listener.start()
    try:
        endpoints = {entry.address: entry.available for entry in listener.endpoints}
        assert endpoints["127.0.0.1"] is True
        assert endpoints["203.0.113.9"] is False
        assert listener.url_for("127.0.0.1") == f"http://127.0.0.1:{port}"
        assert listener.url_for("203.0.113.9") is None
    finally:
        listener.stop()


def test_development_ingress_serves_the_upload_page_without_built_assets(
    tmp_path: Path,
) -> None:
    harness = make_harness(tmp_path, dev_server_url="http://127.0.0.1:5173")

    page = harness.ingress.get("/upload")
    assert page.status_code == 200, page.text
    assert "http://127.0.0.1:5173/src/main.tsx" in page.text
    assert "http://127.0.0.1:5173/@react-refresh" in page.text
    assert "__vite_plugin_react_preamble_installed__" in page.text
    assert "/assets" not in page.text


def test_production_ingress_without_built_assets_still_reports_not_built(tmp_path: Path) -> None:
    harness = make_harness(tmp_path, static_dir=tmp_path / "empty-dist")

    page = harness.ingress.get("/upload")
    assert page.status_code == 503, page.text
    assert page.json()["code"] == "frontend_not_built"


def test_threaded_listener_serves_real_http_and_stops_after_close(tmp_path: Path) -> None:
    import httpx2

    from uavshield.upload_ingress.listener import ThreadedIngressListener

    port = free_port()

    def factory(app: FastAPI) -> ThreadedIngressListener:
        return ThreadedIngressListener("127.0.0.1", port, app)

    listener_app = create_app(
        data_dir=tmp_path / "shared-data",
        ingress_listener_factory=factory,
    )
    client = TestClient(listener_app)
    parent = tmp_path / "projects-parent"
    parent.mkdir(exist_ok=True)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"], ["6", "8.1"])
    project = Path(created["path"])
    opened = client.post("/api/projects/open", json={"path": str(project)})
    assert opened.status_code == 200, opened.text
    addresses = client.get("/api/projects/upload-session", params={"path": str(project)}).json()[
        "addresses"
    ]
    token = session_token(
        next(entry["url"] for entry in addresses if entry["address"] == "127.0.0.1")
    )

    with httpx2.Client(base_url=f"http://127.0.0.1:{port}", timeout=5.0) as http:
        listed = http.get("/upload/api/destinations", headers=token_header(token))
        assert listed.status_code == 200, listed.text
        assert listed.json()["destinations"][0]["test_item_id"] == "6.1.1"

    closed = client.post("/api/projects/close", json={"path": str(project)})
    assert closed.status_code == 200, closed.text

    with httpx2.Client(base_url=f"http://127.0.0.1:{port}", timeout=5.0) as http:
        try:
            http.get("/upload/api/destinations", headers=token_header(token))
        except httpx2.ConnectError:
            pass
        else:
            raise AssertionError("ingress listener kept serving after project close")


def test_ingress_serves_only_the_upload_page_and_its_assets(tmp_path: Path) -> None:
    static = tmp_path / "dist"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<!doctype html><title>外部上傳</title>", encoding="utf-8")
    (static / "assets" / "app.js").write_text("console.log('app');", encoding="utf-8")
    harness = make_harness(tmp_path, static_dir=static)

    page = harness.ingress.get("/upload")
    assert page.status_code == 200, page.text
    assert "外部上傳" in page.text
    assert page.headers["content-type"].startswith("text/html")

    shell = harness.ingress.get("/")
    assert shell.status_code == 200, shell.text

    asset = harness.ingress.get("/assets/app.js")
    assert asset.status_code == 200, asset.text
    assert "console.log" in asset.text

    # The SPA shell of the main workspace must not be reachable on the LAN.
    for restricted in (
        "/projects/workspace",
        "/projects/open",
        "/standards",
        "/inspection-tools",
        "/api/health",
        "/api/openapi.json",
        "/upload/api/openapi.json",
        "/upload/docs",
    ):
        assert harness.ingress.get(restricted).status_code == 404, restricted

    traversal = harness.ingress.get("/assets/..%2findex.html")
    assert traversal.status_code == 404, traversal.text


def test_openapi_documents_ingress_and_main_contracts_in_the_generated_schema(
    tmp_path: Path,
) -> None:
    from uavshield.openapi import build_openapi_document

    harness = make_harness(tmp_path)

    # The live loopback app never advertises the ingress contract.
    main_document = harness.app.openapi()
    assert not any(path.startswith("/upload/api") for path in main_document["paths"])

    # The generated document (source of the frontend API types) covers both.
    document = build_openapi_document()
    assert "/upload/api/destinations" in document["paths"]
    assert "/upload/api/uploads" in document["paths"]
    assert "/upload/api/materials" not in document["paths"]
    assert "/api/projects/upload-session" in document["paths"]
    assert "/api/projects/upload-events" not in document["paths"]
    assert "/api/projects/close" in document["paths"]

    destinations_get = document["paths"]["/upload/api/destinations"]["get"]
    schema = destinations_get["responses"]["200"]["content"]["application/json"]["schema"]
    assert schema["$ref"].endswith("UploadDestinationsResponse")
    assert "401" in destinations_get["responses"]

    upload_post = document["paths"]["/upload/api/uploads"]["post"]
    assert "201" in upload_post["responses"]
    request_body = next(iter(upload_post["requestBody"]["content"].values()))
    request_ref = request_body["schema"]["$ref"]
    body_schema = document["components"]["schemas"][request_ref.rsplit("/", 1)[-1]]
    assert {"test_item_id", "target", "filename", "size_bytes"} <= set(body_schema["properties"])


def test_legacy_whole_file_and_event_contracts_are_removed(tmp_path: Path) -> None:
    """Ticket 09 retires the old whole-file upload and event feed contracts."""
    from uavshield.openapi import build_openapi_document

    harness = make_harness(tmp_path)
    token = active_token(harness)
    document = build_openapi_document()

    assert "/upload/api/materials" not in document["paths"]
    assert "/api/inspection-work/materials/upload" not in document["paths"]
    assert "/api/projects/upload-events" not in document["paths"]
    assert "/upload/api/materials" not in route_paths(harness.ingress_app)
    assert "/api/inspection-work/materials/upload" not in route_paths(harness.app)
    assert "/api/projects/upload-events" not in route_paths(harness.app)

    legacy_ingress = harness.ingress.post(
        "/upload/api/materials",
        headers=token_header(token),
        data={"test_item_id": "6.1.1", "target": "UAV"},
        files={"file": ("截圖.png", PNG_BYTES, "image/png")},
    )
    assert legacy_ingress.status_code == 404, legacy_ingress.text

    legacy_local = harness.client.post(
        "/api/inspection-work/materials/upload",
        data={"path": str(harness.project), "test_item_id": "6.1.1", "target": "UAV"},
        files={"file": ("截圖.png", PNG_BYTES, "image/png")},
    )
    assert legacy_local.status_code == 404, legacy_local.text

    legacy_events = harness.client.get(
        "/api/projects/upload-events", params={"path": str(harness.project)}
    )
    assert legacy_events.status_code == 404, legacy_events.text


def test_session_token_is_never_written_to_disk(tmp_path: Path) -> None:
    harness = make_harness(tmp_path)
    token = active_token(harness)

    scanned = 0
    for candidate in tmp_path.rglob("*"):
        if not candidate.is_file():
            continue
        scanned += 1
        assert token.encode("ascii") not in candidate.read_bytes(), candidate

    assert scanned > 0
