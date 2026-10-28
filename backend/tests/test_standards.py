import json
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


def draft_files(data_dir: Path) -> list[Path]:
    return sorted((data_dir / "inspection-standards" / "drafts").glob("*.json"))


def write_document(data_dir: Path, document: dict[str, Any]) -> None:
    drafts = data_dir / "inspection-standards" / "drafts"
    drafts.mkdir(parents=True, exist_ok=True)
    (drafts / f"{document['standard_version_id']}.json").write_text(
        json.dumps(document, ensure_ascii=False), encoding="utf-8"
    )


def test_empty_catalog_lists_no_groups(client: TestClient) -> None:
    response = client.get("/api/standards")

    assert response.status_code == 200
    assert response.json() == {"groups": []}


def test_created_draft_is_saved_as_its_own_json_document(
    client: TestClient, data_dir: Path
) -> None:
    response = client.post("/api/standards")

    assert response.status_code == 201
    created = response.json()
    assert created["standard_id"] == ""
    assert created["name"] == ""
    assert created["version"] == ""
    assert created["status"] == "draft"
    assert created["structure_locked"] is False
    assert created["locked_at"] is None
    assert created["last_corrected_at"] is None
    assert created["chapters"] == []

    saved_files = draft_files(data_dir)
    assert [path.name for path in saved_files] == [f"{created['standard_version_id']}.json"]
    assert json.loads(saved_files[0].read_text(encoding="utf-8")) == created


def test_created_draft_can_be_reopened_and_relisted(client: TestClient) -> None:
    created = client.post("/api/standards").json()

    reopened = client.get(f"/api/standards/{created['standard_version_id']}")
    catalog = client.get("/api/standards").json()

    assert reopened.status_code == 200
    assert reopened.json() == created
    assert catalog == {
        "groups": [
            {
                "standard_id": "",
                "versions": [
                    {
                        "standard_version_id": created["standard_version_id"],
                        "name": "",
                        "version": "",
                        "status": "draft",
                        "structure_locked": False,
                        "locked_at": None,
                        "last_corrected_at": None,
                    }
                ],
            }
        ]
    }


def test_unknown_standard_is_reported_with_stable_error(client: TestClient) -> None:
    response = client.get("/api/standards/00000000-0000-0000-0000-000000000000")

    assert response.status_code == 404
    assert response.json() == {
        "code": "standard_not_found",
        "message_key": "errors.standards.notFound",
        "field_path": None,
        "params": {},
    }


def test_standard_path_rejects_non_uuid_identifiers(client: TestClient) -> None:
    response = client.get("/api/standards/not-a-uuid")

    assert response.status_code == 404
    assert response.json()["code"] == "standard_not_found"


def test_standard_path_does_not_escape_the_drafts_directory(client: TestClient) -> None:
    response = client.get("/api/standards/..%2F..%2Fsettings")

    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_identity_edit_is_persisted_across_app_restarts(client: TestClient, data_dir: Path) -> None:
    created = client.post("/api/standards").json()

    updated = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={"name": "  無人機  資安  ", "standard_id": "uav-security", "version": "1.2"},
    )

    assert updated.status_code == 200
    assert updated.json()["name"] == "無人機 資安"
    assert updated.json()["standard_id"] == "uav-security"
    assert updated.json()["version"] == "1.2"

    restarted = TestClient(create_app(data_dir=data_dir))
    reopened = restarted.get(f"/api/standards/{created['standard_version_id']}")

    assert reopened.json() == updated.json()


def document_for_version(version: str) -> dict[str, Any]:
    return {
        "standard_version_id": "00000000-0000-0000-0000-000000000001",
        "standard_id": "uav-security",
        "name": f"規範 {version}",
        "version": version,
        "status": "draft",
        "structure_locked": False,
        "locked_at": None,
        "last_corrected_at": None,
        "chapters": [],
    }


def test_versions_are_sorted_by_numeric_segments_newest_first(
    client: TestClient, data_dir: Path
) -> None:
    for index, version in enumerate(["1.2", "1.10", "1.2.0", "2.0", ""]):
        document = document_for_version(version)
        document["standard_version_id"] = f"00000000-0000-0000-0000-00000000000{index}"
        write_document(data_dir, document)

    catalog = client.get("/api/standards").json()

    assert [version["version"] for version in catalog["groups"][0]["versions"]] == [
        "2.0",
        "1.10",
        "1.2.0",
        "1.2",
        "",
    ]


def test_groups_are_ordered_by_standard_id_with_unidentified_drafts_last(
    client: TestClient, data_dir: Path
) -> None:
    uav = document_for_version("1.0")
    uav["standard_id"] = "uav-security"
    uav["standard_version_id"] = "00000000-0000-0000-0000-000000000001"
    write_document(data_dir, uav)

    gcs = document_for_version("1.0")
    gcs["standard_id"] = "gcs-security"
    gcs["standard_version_id"] = "00000000-0000-0000-0000-000000000002"
    write_document(data_dir, gcs)

    unidentified = document_for_version("")
    unidentified["standard_id"] = ""
    unidentified["standard_version_id"] = "00000000-0000-0000-0000-000000000003"
    write_document(data_dir, unidentified)

    catalog = client.get("/api/standards").json()

    assert [group["standard_id"] for group in catalog["groups"]] == [
        "gcs-security",
        "uav-security",
        "",
    ]


@pytest.mark.parametrize("version", ["1", "1.0", "0", "0.1", "12.34.56"])
def test_version_accepts_numeric_segments_separated_by_dots(
    client: TestClient, version: str
) -> None:
    created = client.post("/api/standards").json()

    response = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={"name": "規範", "standard_id": "uav-security", "version": version},
    )

    assert response.status_code == 200
    assert response.json()["version"] == version


@pytest.mark.parametrize(
    "version", ["V1", "1.", ".1", "1..2", "1 .2", "01.2", "1.02", " 1.0", "1.0 "]
)
def test_version_rejects_non_numeric_or_leading_zero_segments(
    client: TestClient, version: str
) -> None:
    created = client.post("/api/standards").json()

    response = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={"name": "規範", "standard_id": "uav-security", "version": version},
    )

    assert response.status_code == 422
    assert response.json()["field_path"] == "version"


def test_invalid_standard_id_is_reported_on_its_field(
    client: TestClient,
) -> None:
    created = client.post("/api/standards").json()

    response = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={"name": "規範", "standard_id": "UAV Security", "version": "1.0"},
    )

    assert response.status_code == 422
    assert response.json()["field_path"] == "standard_id"
    assert response.json()["message_key"] == "errors.standards.standardIdInvalid"


def test_second_draft_cannot_reuse_an_existing_formal_identity(client: TestClient) -> None:
    existing = client.post("/api/standards").json()
    client.put(
        f"/api/standards/{existing['standard_version_id']}",
        json={"name": "規範", "standard_id": "uav-security", "version": "1.0"},
    )
    duplicate = client.post("/api/standards").json()

    response = client.put(
        f"/api/standards/{duplicate['standard_version_id']}",
        json={"name": "另一個規範", "standard_id": "uav-security", "version": "1.0"},
    )

    assert response.status_code == 409
    assert response.json() == {
        "code": "standard_identity_conflict",
        "message_key": "errors.standards.identityConflict",
        "field_path": "version",
        "params": {},
    }
    assert client.get(f"/api/standards/{duplicate['standard_version_id']}").json() == duplicate


def test_document_with_invalid_stored_identity_is_reported_as_corrupt(
    client: TestClient, data_dir: Path
) -> None:
    document = document_for_version("1.0.0a")
    write_document(data_dir, document)

    response = client.get("/api/standards")

    assert response.status_code == 500
    assert response.json()["code"] == "standard_corrupt"


def test_write_failure_keeps_the_previous_document(
    client: TestClient, data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    created = client.post("/api/standards").json()
    path = draft_files(data_dir)[0]
    before = path.read_text(encoding="utf-8")

    def fail_replace(source: object, destination: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr("uavshield.storage.os.replace", fail_replace)

    response = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={"name": "規範", "standard_id": "uav-security", "version": "1.0"},
    )

    assert response.status_code == 500
    assert response.json()["code"] == "standard_write_failed"
    assert path.read_text(encoding="utf-8") == before
    assert [item.name for item in path.parent.iterdir()] == [path.name]


def test_corrupt_document_is_reported_instead_of_being_hidden(
    client: TestClient, data_dir: Path
) -> None:
    drafts = data_dir / "inspection-standards" / "drafts"
    drafts.mkdir(parents=True)
    (drafts / "00000000-0000-0000-0000-000000000001.json").write_text("{", "utf-8")

    response = client.get("/api/standards")

    assert response.status_code == 500
    assert response.json() == {
        "code": "standard_corrupt",
        "message_key": "errors.standards.corrupt",
        "field_path": None,
        "params": {},
    }


def test_active_version_cannot_be_edited_as_a_draft(client: TestClient, data_dir: Path) -> None:
    document = document_for_version("1.0")
    document["status"] = "active"
    write_document(data_dir, document)

    response = client.put(
        "/api/standards/00000000-0000-0000-0000-000000000001",
        json={"name": "改名", "standard_id": "uav-security", "version": "1.0"},
    )

    assert response.status_code == 409
    assert response.json()["code"] == "standard_not_editable"
