from fastapi.testclient import TestClient

from uavshield.main import create_app


def test_health_reports_service_status() -> None:
    client = TestClient(create_app())

    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": "0.1.0"}


def test_unknown_api_route_returns_stable_error_envelope() -> None:
    client = TestClient(create_app())

    response = client.get("/api/not-a-route")

    assert response.status_code == 404
    assert response.json() == {
        "code": "not_found",
        "message_key": "errors.notFound",
        "field_path": None,
        "params": {},
        "issues": [],
    }
