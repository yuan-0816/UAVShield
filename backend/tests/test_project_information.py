from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from uavshield.main import create_app


@pytest.fixture
def data_dir(tmp_path: Path) -> Path:
    return tmp_path / "shared-data"


@pytest.fixture
def client(data_dir: Path) -> TestClient:
    return TestClient(create_app(data_dir=data_dir))


def test_empty_catalog_returns_no_groups(client: TestClient) -> None:
    response = client.get("/api/project-information/catalog")

    assert response.status_code == 200
    assert response.json() == {"groups": []}


def test_whole_catalog_save_persists_groups_and_text_fields(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "client",
                "display_name": "委託方",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "委託單位",
                        "field_type": "single_line_text",
                    },
                    {
                        "id": "client.note",
                        "display_name": "備註",
                        "field_type": "multi_line_text",
                    },
                ],
            }
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 200
    assert response.json() == payload
    assert client.get("/api/project-information/catalog").json() == payload


def test_duplicate_group_and_field_ids_are_rejected_together(
    client: TestClient,
) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "client",
                "display_name": "委託方",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "單位",
                        "field_type": "single_line_text",
                    }
                ],
            },
            {
                "id": "client",
                "display_name": "委託方二",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "單位二",
                        "field_type": "single_line_text",
                    }
                ],
            },
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 422
    assert response.json()["code"] == "project_information_invalid"
    paths = {(issue["field_path"], issue["message_key"]) for issue in response.json()["issues"]}
    assert ("groups.1.id", "errors.projectInformation.groupIdDuplicate") in paths
    assert ("groups.1.fields.0.id", "errors.projectInformation.fieldIdDuplicate") in paths
    assert client.get("/api/project-information/catalog").json() == {"groups": []}


def test_invalid_ids_and_names_report_field_paths(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "Client!",
                "display_name": "  前後空白  ",
                "fields": [
                    {
                        "id": "",
                        "display_name": "",
                        "field_type": "photo_group",
                    }
                ],
            }
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 422
    paths = {issue["field_path"]: issue["message_key"] for issue in response.json()["issues"]}
    assert paths["groups.0.id"] == "errors.projectInformation.groupIdInvalid"
    assert paths["groups.0.display_name"] == "errors.projectInformation.groupNameInvalid"
    assert paths["groups.0.fields.0.id"] == "errors.projectInformation.fieldIdRequired"
    assert paths["groups.0.fields.0.display_name"] == "errors.projectInformation.fieldNameRequired"
    assert paths["groups.0.fields.0.field_type"] == "errors.projectInformation.fieldTypeInvalid"


def test_field_display_names_must_be_unique_within_their_group(
    client: TestClient,
) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "client",
                "display_name": "委託方",
                "fields": [
                    {
                        "id": "client.a",
                        "display_name": "名稱",
                        "field_type": "single_line_text",
                    },
                    {
                        "id": "client.b",
                        "display_name": "名稱",
                        "field_type": "single_line_text",
                    },
                ],
            },
            {
                "id": "other",
                "display_name": "其他",
                "fields": [
                    {
                        "id": "other.a",
                        "display_name": "名稱",
                        "field_type": "single_line_text",
                    }
                ],
            },
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 422
    assert response.json()["issues"] == [
        {
            "field_path": "groups.0.fields.1.display_name",
            "message_key": "errors.projectInformation.fieldNameDuplicate",
            "params": {},
        }
    ]


def test_group_display_names_must_be_unique_across_the_catalog(
    client: TestClient,
) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {"id": "a", "display_name": "委託方", "fields": []},
            {"id": "b", "display_name": "委託方", "fields": []},
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 422
    assert response.json()["issues"] == [
        {
            "field_path": "groups.1.display_name",
            "message_key": "errors.projectInformation.groupNameDuplicate",
            "params": {},
        }
    ]


def test_write_failure_keeps_the_previous_catalog(
    client: TestClient, data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    before: dict[str, Any] = {
        "groups": [
            {
                "id": "client",
                "display_name": "委託方",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "委託單位",
                        "field_type": "single_line_text",
                    }
                ],
            }
        ]
    }
    assert client.put("/api/project-information/catalog", json=before).status_code == 200
    path = data_dir / "project-information" / "catalog.json"
    content_before = path.read_text(encoding="utf-8")

    def fail_replace(source: object, destination: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr("uavshield.storage.os.replace", fail_replace)

    other: dict[str, Any] = {"groups": [{"id": "other", "display_name": "其他", "fields": []}]}
    response = client.put(
        "/api/project-information/catalog",
        json=other,
    )

    assert response.status_code == 500
    assert response.json()["code"] == "project_information_write_failed"
    assert path.read_text(encoding="utf-8") == content_before


def test_corrupt_catalog_is_reported_instead_of_hidden(client: TestClient, data_dir: Path) -> None:
    catalog_dir = data_dir / "project-information"
    catalog_dir.mkdir(parents=True)
    (catalog_dir / "catalog.json").write_text("{", "utf-8")

    response = client.get("/api/project-information/catalog")

    assert response.status_code == 500
    assert response.json()["code"] == "project_information_corrupt"
