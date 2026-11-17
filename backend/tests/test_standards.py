import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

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


def published_files(data_dir: Path) -> list[Path]:
    return sorted((data_dir / "inspection-standards").glob("*.json"))


def write_document(data_dir: Path, document: dict[str, Any]) -> None:
    base = data_dir / "inspection-standards"
    if document["status"] == "draft":
        directory = base / "drafts"
        name = f"{document['standard_version_id']}.json"
    else:
        directory = base
        name = f"{document['standard_id']}-{document['version']}.json"
    directory.mkdir(parents=True, exist_ok=True)
    (directory / name).write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")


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
                        "release_date": "",
                        "doc_moda_no": "",
                        "doc_motc_no": "",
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
        "issues": [],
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
        json=draft_payload(name="  無人機  資安  ", standard_id="uav-security", version="1.2"),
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
        "release_date": "2026-01-15",
        "doc_moda_no": "數位韌性字第1155000517號",
        "doc_motc_no": "交航字第11500099111號",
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
        json=draft_payload(version=version),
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
        json=draft_payload(version=version),
    )

    assert response.status_code == 422
    assert response.json()["field_path"] == "version"


def test_invalid_standard_id_is_reported_on_its_field(
    client: TestClient,
) -> None:
    created = client.post("/api/standards").json()

    response = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(standard_id="UAV Security"),
    )

    assert response.status_code == 422
    assert response.json()["field_path"] == "standard_id"
    assert response.json()["message_key"] == "errors.standards.standardIdInvalid"


def test_second_draft_cannot_reuse_an_existing_formal_identity(client: TestClient) -> None:
    existing = client.post("/api/standards").json()
    client.put(
        f"/api/standards/{existing['standard_version_id']}",
        json=draft_payload(),
    )
    duplicate = client.post("/api/standards").json()

    response = client.put(
        f"/api/standards/{duplicate['standard_version_id']}",
        json=draft_payload(name="另一個規範"),
    )

    assert response.status_code == 409
    assert response.json() == {
        "code": "standard_identity_conflict",
        "message_key": "errors.standards.identityConflict",
        "field_path": "version",
        "params": {},
        "issues": [],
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
        json=draft_payload(),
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
        "issues": [],
    }


def draft_payload(
    *,
    name: str = "規範",
    standard_id: str = "uav-security",
    version: str = "1.0",
    release_date: str = "2026-01-15",
    doc_moda_no: str = "數位韌性字第1155000517號",
    doc_motc_no: str = "交航字第11500099111號",
    chapters: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    return {
        "name": name,
        "standard_id": standard_id,
        "version": version,
        "release_date": release_date,
        "doc_moda_no": doc_moda_no,
        "doc_motc_no": doc_motc_no,
        "chapters": chapters if chapters is not None else [],
    }


def chapter_payload(
    chapter_id: str,
    name: str,
    test_items: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    return {
        "chapter_id": chapter_id,
        "name": name,
        "test_items": test_items if test_items is not None else [],
    }


def item_payload(test_item_id: str = "6.1.1") -> dict[str, Any]:
    return {
        "test_item_id": test_item_id,
        "name": "測項",
        "targets": ["UAV"],
        "purpose": "目的",
        "method": "方法",
        "criteria": ["條件"],
        "criteria_logic": "AND",
        "tool_source_ids": [],
    }


def test_whole_draft_save_persists_chapters_in_given_order(
    client: TestClient, data_dir: Path
) -> None:
    created = client.post("/api/standards").json()
    chapters = [
        chapter_payload("8.1", "  地面  控制  ", [item_payload("8.1.1")]),
        chapter_payload("6", "無人機系統", [item_payload("6.1.1")]),
    ]

    response = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(chapters=chapters),
    )

    assert response.status_code == 200
    saved = response.json()
    assert [chapter["chapter_id"] for chapter in saved["chapters"]] == ["8.1", "6"]
    assert [chapter["name"] for chapter in saved["chapters"]] == ["地面 控制", "無人機系統"]
    assert saved["chapters"][0]["test_items"][0]["test_item_id"] == "8.1.1"

    stored = json.loads(draft_files(data_dir)[0].read_text(encoding="utf-8"))
    assert stored["chapters"] == saved["chapters"]

    restarted = TestClient(create_app(data_dir=data_dir))
    reopened = restarted.get(f"/api/standards/{created['standard_version_id']}")
    assert reopened.json()["chapters"] == saved["chapters"]


def test_test_item_text_is_normalized_when_the_draft_is_saved(client: TestClient) -> None:
    created = client.post("/api/standards").json()
    item = item_payload("6.1.1")
    item["name"] = "  測  項  "
    item["purpose"] = "  第一行\n第二行  "
    item["method"] = "  先開啟  裝置  "
    item["criteria"] = ["  條件   一  ", "條件二"]

    response = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(chapters=[chapter_payload("6", "章節", [item])]),
    )

    assert response.status_code == 200
    saved = response.json()["chapters"][0]["test_items"][0]
    assert saved["name"] == "測 項"
    assert saved["purpose"] == "第一行\n第二行"
    assert saved["method"] == "先開啟  裝置"
    assert saved["criteria"] == ["條件 一", "條件二"]


def test_whole_draft_save_allows_incomplete_and_duplicate_chapter_ids(
    client: TestClient,
) -> None:
    created = client.post("/api/standards").json()
    chapters = [
        chapter_payload("", ""),
        chapter_payload("6", "第一章"),
        chapter_payload("6", "重複 ID"),
    ]

    response = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(chapters=chapters),
    )

    assert response.status_code == 200
    assert [chapter["chapter_id"] for chapter in response.json()["chapters"]] == ["", "6", "6"]


@pytest.mark.parametrize("chapter_id", ["6.", ".6", "6..1", "6A", "6 1"])
def test_chapter_id_must_use_numeric_dotted_segments(client: TestClient, chapter_id: str) -> None:
    created = client.post("/api/standards").json()
    before = client.get(f"/api/standards/{created['standard_version_id']}").json()

    response = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(chapters=[chapter_payload(chapter_id, "章節")]),
    )

    assert response.status_code == 422
    assert response.json()["code"] == "standard_draft_invalid"
    assert response.json()["message_key"] == "errors.standards.chapterIdInvalid"
    assert response.json()["field_path"] == "chapters.0.chapter_id"
    assert client.get(f"/api/standards/{created['standard_version_id']}").json() == before


def test_removing_a_chapter_is_persisted_for_reopening(client: TestClient, data_dir: Path) -> None:
    created = client.post("/api/standards").json()
    client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(
            chapters=[chapter_payload("6", "第一章"), chapter_payload("8.1", "第二章")]
        ),
    )

    removed = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(chapters=[chapter_payload("8.1", "第二章")]),
    )

    assert removed.status_code == 200
    restarted = TestClient(create_app(data_dir=data_dir))
    reopened = restarted.get(f"/api/standards/{created['standard_version_id']}").json()
    assert [chapter["chapter_id"] for chapter in reopened["chapters"]] == ["8.1"]


def test_chapter_write_failure_keeps_the_previous_draft(
    client: TestClient, data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    created = client.post("/api/standards").json()
    client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(chapters=[chapter_payload("6", "第一章")]),
    )
    path = draft_files(data_dir)[0]
    before = path.read_text(encoding="utf-8")

    def fail_replace(source: object, destination: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr("uavshield.storage.os.replace", fail_replace)

    response = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(
            chapters=[chapter_payload("6", "第一章"), chapter_payload("8.1", "新增")]
        ),
    )

    assert response.status_code == 500
    assert response.json()["code"] == "standard_write_failed"
    assert path.read_text(encoding="utf-8") == before


def test_active_version_cannot_be_edited_as_a_draft(client: TestClient, data_dir: Path) -> None:
    document = document_for_version("1.0")
    document["status"] = "active"
    write_document(data_dir, document)

    response = client.put(
        "/api/standards/00000000-0000-0000-0000-000000000001",
        json=draft_payload(name="改名"),
    )

    assert response.status_code == 409
    assert response.json()["code"] == "standard_not_editable"


def valid_chapters() -> list[dict[str, Any]]:
    return [chapter_payload("6", "無人機系統", [item_payload("6.1.1")])]


def complete_payload(*, version: str = "1.0") -> dict[str, Any]:
    return draft_payload(
        name="無人機資安規範",
        standard_id="uav-security",
        version=version,
        chapters=valid_chapters(),
    )


def activate(client: TestClient, standard_version_id: str):
    return client.post(f"/api/standards/{standard_version_id}/activate")


def test_activation_reports_every_missing_identity_and_structure_field_at_once(
    client: TestClient,
) -> None:
    created = client.post("/api/standards").json()

    response = activate(client, created["standard_version_id"])

    assert response.status_code == 422
    error = response.json()
    assert error["code"] == "standard_invalid"
    assert error["message_key"] == "errors.standards.invalidForActivation"
    assert [(issue["field_path"], issue["message_key"]) for issue in error["issues"]] == [
        ("name", "errors.standards.nameRequired"),
        ("standard_id", "errors.standards.standardIdRequired"),
        ("version", "errors.standards.versionRequired"),
        ("release_date", "errors.standards.releaseDateRequired"),
        ("doc_moda_no", "errors.standards.docModaNoRequired"),
        ("doc_motc_no", "errors.standards.docMotcNoRequired"),
        ("chapters", "errors.standards.chapterRequired"),
    ]


def test_activation_reports_chapter_and_test_item_problems_with_field_paths(
    client: TestClient,
) -> None:
    created = client.post("/api/standards").json()
    client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(
            name="規範",
            chapters=[
                chapter_payload("", ""),
                chapter_payload(
                    "6",
                    "",
                    [
                        item_payload("")
                        | {
                            "name": "",
                            "targets": [],
                            "purpose": "",
                            "method": "",
                            "criteria": ["", "有效條件"],
                        }
                    ],
                ),
            ],
        ),
    )

    response = activate(client, created["standard_version_id"])

    assert response.status_code == 422
    assert [(issue["field_path"], issue["message_key"]) for issue in response.json()["issues"]] == [
        ("chapters.0.chapter_id", "errors.standards.chapterIdRequired"),
        ("chapters.0.name", "errors.standards.chapterNameRequired"),
        ("chapters.0.test_items", "errors.standards.chapterTestItemRequired"),
        ("chapters.1.name", "errors.standards.chapterNameRequired"),
        ("chapters.1.test_items.0.test_item_id", "errors.standards.testItemIdRequired"),
        ("chapters.1.test_items.0.name", "errors.standards.testItemNameRequired"),
        ("chapters.1.test_items.0.targets", "errors.standards.targetsRequired"),
        ("chapters.1.test_items.0.purpose", "errors.standards.purposeRequired"),
        ("chapters.1.test_items.0.method", "errors.standards.methodRequired"),
        ("chapters.1.test_items.0.criteria.0", "errors.standards.criterionRequired"),
    ]


def test_activation_rejects_duplicate_chapter_and_test_item_ids(client: TestClient) -> None:
    created = client.post("/api/standards").json()
    client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=draft_payload(
            name="規範",
            chapters=[
                chapter_payload("6", "第一章", [item_payload("6.1"), item_payload("6.1")]),
                chapter_payload("6", "第二章", [item_payload("6.2")]),
            ],
        ),
    )

    response = activate(client, created["standard_version_id"])

    assert response.status_code == 422
    assert [(issue["field_path"], issue["message_key"]) for issue in response.json()["issues"]] == [
        ("chapters.0.test_items.1.test_item_id", "errors.standards.testItemIdDuplicate"),
        ("chapters.1.chapter_id", "errors.standards.chapterIdDuplicate"),
    ]


def test_complete_draft_is_activated_and_persisted(client: TestClient, data_dir: Path) -> None:
    created = client.post("/api/standards").json()
    client.put(f"/api/standards/{created['standard_version_id']}", json=complete_payload())

    response = activate(client, created["standard_version_id"])

    assert response.status_code == 200
    assert response.json()["status"] == "active"
    assert response.json()["structure_locked"] is False
    assert draft_files(data_dir) == []
    stored_files = published_files(data_dir)
    assert [path.name for path in stored_files] == ["uav-security-1.0.json"]
    assert json.loads(stored_files[0].read_text(encoding="utf-8"))["status"] == "active"


def test_multiple_versions_of_one_standard_can_be_active_together(client: TestClient) -> None:
    first = client.post("/api/standards").json()
    client.put(f"/api/standards/{first['standard_version_id']}", json=complete_payload())
    second = client.post(
        f"/api/standards/{first['standard_version_id']}/copy", json={"version": "2.0"}
    ).json()
    client.put(
        f"/api/standards/{second['standard_version_id']}",
        json=complete_payload(version="2.0") | {"name": "規範第二版"},
    )

    assert activate(client, first["standard_version_id"]).status_code == 200
    assert activate(client, second["standard_version_id"]).status_code == 200

    versions = client.get("/api/standards").json()["groups"][0]["versions"]
    assert [version["status"] for version in versions] == ["active", "active"]


def test_blank_draft_cannot_activate_with_an_existing_standard_id(client: TestClient) -> None:
    original = client.post("/api/standards").json()
    client.put(f"/api/standards/{original['standard_version_id']}", json=complete_payload())
    new_standard = client.post("/api/standards").json()
    client.put(
        f"/api/standards/{new_standard['standard_version_id']}",
        json=complete_payload(version="9.9"),
    )

    response = activate(client, new_standard["standard_version_id"])

    assert response.status_code == 422
    assert response.json()["issues"] == [
        {
            "field_path": "standard_id",
            "message_key": "errors.standards.standardIdExisting",
            "params": {},
        }
    ]


def test_active_unlocked_version_returns_to_draft_and_becomes_editable(
    client: TestClient, data_dir: Path
) -> None:
    created = client.post("/api/standards").json()
    client.put(f"/api/standards/{created['standard_version_id']}", json=complete_payload())
    activate(client, created["standard_version_id"])

    returned = client.post(f"/api/standards/{created['standard_version_id']}/return-to-draft")

    assert returned.status_code == 200
    assert returned.json()["status"] == "draft"
    assert published_files(data_dir) == []
    assert [path.name for path in draft_files(data_dir)] == [
        f"{created['standard_version_id']}.json"
    ]
    edited = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json=complete_payload() | {"name": "修正後規範"},
    )
    assert edited.status_code == 200
    assert edited.json()["name"] == "修正後規範"


def test_locked_version_cannot_return_to_draft(client: TestClient, data_dir: Path) -> None:
    locked = document_for_version("1.0")
    locked["status"] = "active"
    locked["structure_locked"] = True
    locked["locked_at"] = "2026-03-01T00:00:00Z"
    write_document(data_dir, locked)

    response = client.post("/api/standards/00000000-0000-0000-0000-000000000001/return-to-draft")

    assert response.status_code == 409
    assert response.json()["code"] == "standard_structure_locked"


def test_locked_active_version_can_be_deactivated_and_reactivated(
    client: TestClient, data_dir: Path
) -> None:
    locked = document_for_version("1.0")
    locked["status"] = "active"
    locked["structure_locked"] = True
    locked["locked_at"] = "2026-03-01T00:00:00Z"
    write_document(data_dir, locked)
    standard_version_id = "00000000-0000-0000-0000-000000000001"

    deactivated = client.post(f"/api/standards/{standard_version_id}/deactivate")
    restored = client.post(f"/api/standards/{standard_version_id}/activate")

    assert deactivated.status_code == 200
    assert deactivated.json()["status"] == "inactive"
    assert restored.status_code == 200
    assert restored.json()["status"] == "active"
    assert [path.name for path in published_files(data_dir)] == ["uav-security-1.0.json"]
    assert draft_files(data_dir) == []


def test_unlocked_active_version_cannot_be_deactivated(client: TestClient) -> None:
    created = client.post("/api/standards").json()
    client.put(f"/api/standards/{created['standard_version_id']}", json=complete_payload())
    activate(client, created["standard_version_id"])

    response = client.post(f"/api/standards/{created['standard_version_id']}/deactivate")

    assert response.status_code == 409
    assert response.json()["code"] == "standard_not_deactivatable"


def test_copying_a_version_creates_an_independent_draft_with_the_same_standard_id(
    client: TestClient, data_dir: Path
) -> None:
    source = client.post("/api/standards").json()
    client.put(
        f"/api/standards/{source['standard_version_id']}",
        json=complete_payload(),
    )

    copied = client.post(
        f"/api/standards/{source['standard_version_id']}/copy", json={"version": "1.1"}
    )

    assert copied.status_code == 201
    copy = copied.json()
    assert copy["standard_version_id"] != source["standard_version_id"]
    assert copy["standard_id"] == "uav-security"
    assert copy["name"] == "無人機資安規範"
    assert copy["version"] == "1.1"
    assert copy["status"] == "draft"
    assert copy["structure_locked"] is False
    assert copy["copied_from_standard_version_id"] == source["standard_version_id"]
    assert copy["chapters"] == complete_payload()["chapters"]

    client.put(
        f"/api/standards/{copy['standard_version_id']}",
        json=draft_payload(
            name="獨立副本",
            version="1.1",
            chapters=[chapter_payload("8.1", "地面控制系統", [item_payload("8.1.1")])],
        ),
    )
    source_document = client.get(f"/api/standards/{source['standard_version_id']}").json()
    assert source_document["chapters"] == complete_payload()["chapters"]


def test_copy_requires_a_new_valid_version_and_unique_identity(client: TestClient) -> None:
    source = client.post("/api/standards").json()
    client.put(f"/api/standards/{source['standard_version_id']}", json=complete_payload())

    missing = client.post(
        f"/api/standards/{source['standard_version_id']}/copy", json={"version": ""}
    )
    invalid = client.post(
        f"/api/standards/{source['standard_version_id']}/copy", json={"version": "1.01"}
    )
    duplicate = client.post(
        f"/api/standards/{source['standard_version_id']}/copy", json={"version": "1.0"}
    )

    assert missing.status_code == 422
    assert missing.json()["field_path"] == "version"
    assert invalid.status_code == 422
    assert invalid.json()["field_path"] == "version"
    assert duplicate.status_code == 409
    assert duplicate.json()["code"] == "standard_identity_conflict"


def test_unidentified_draft_cannot_be_copied(client: TestClient) -> None:
    created = client.post("/api/standards").json()

    response = client.post(
        f"/api/standards/{created['standard_version_id']}/copy", json={"version": "1.0"}
    )

    assert response.status_code == 409
    assert response.json()["code"] == "standard_copy_unavailable"


def test_copied_draft_cannot_change_its_standard_id(client: TestClient) -> None:
    source = client.post("/api/standards").json()
    client.put(f"/api/standards/{source['standard_version_id']}", json=complete_payload())
    copy = client.post(
        f"/api/standards/{source['standard_version_id']}/copy", json={"version": "1.1"}
    ).json()

    response = client.put(
        f"/api/standards/{copy['standard_version_id']}",
        json=draft_payload(
            name="副本",
            standard_id="another-standard",
            version="1.1",
            chapters=valid_chapters(),
        ),
    )

    assert response.status_code == 409
    assert response.json()["code"] == "standard_identity_fixed"
    assert client.get(f"/api/standards/{copy['standard_version_id']}").json() == copy


def test_unused_unlocked_version_can_be_deleted(client: TestClient, data_dir: Path) -> None:
    created = client.post("/api/standards").json()

    response = client.delete(f"/api/standards/{created['standard_version_id']}")

    assert response.status_code == 204
    assert draft_files(data_dir) == []
    assert client.get(f"/api/standards/{created['standard_version_id']}").status_code == 404


def test_locked_version_cannot_be_deleted(client: TestClient, data_dir: Path) -> None:
    locked = document_for_version("1.0")
    locked["structure_locked"] = True
    locked["locked_at"] = "2026-03-01T00:00:00Z"
    write_document(data_dir, locked)
    path = draft_files(data_dir)[0]

    response = client.delete("/api/standards/00000000-0000-0000-0000-000000000001")

    assert response.status_code == 409
    assert response.json()["code"] == "standard_structure_locked"
    assert path.is_file()


def locked_document() -> dict[str, Any]:
    document = document_for_version("1.0")
    document.update(
        {
            "status": "active",
            "structure_locked": True,
            "locked_at": "2026-03-01T00:00:00Z",
            "copied_from_standard_version_id": None,
            "chapters": [chapter_payload("6", "無人機系統", [item_payload("6.1.1")])],
        }
    )
    return document


def errata_payload() -> dict[str, Any]:
    return {
        "name": {"old": "規範 1.0", "new": "規範 1.0 勘誤"},
        "chapters": [
            {
                "chapter_id": "6",
                "name": {"old": "無人機系統", "new": "無人機系統 修正"},
                "test_items": [
                    {
                        "test_item_id": "6.1.1",
                        "purpose": {"old": "目的", "new": "修正後目的"},
                        "criteria": [{"index": 0, "old": "條件", "new": "修正後條件"}],
                    }
                ],
            }
        ],
    }


def archive_files(data_dir: Path) -> list[Path]:
    return sorted((data_dir / "inspection-standards" / "archive").glob("*.json"))


def test_locked_version_accepts_text_errata_and_archives_the_previous_json(
    client: TestClient, data_dir: Path
) -> None:
    original = locked_document()
    write_document(data_dir, original)
    standard_version_id = "00000000-0000-0000-0000-000000000001"

    response = client.patch(f"/api/standards/{standard_version_id}/errata", json=errata_payload())

    assert response.status_code == 200
    corrected = response.json()
    assert corrected["name"] == "規範 1.0 勘誤"
    assert corrected["chapters"][0]["name"] == "無人機系統 修正"
    assert corrected["chapters"][0]["test_items"][0]["purpose"] == "修正後目的"
    assert corrected["chapters"][0]["test_items"][0]["criteria"] == ["修正後條件"]
    assert corrected["chapters"][0]["test_items"][0]["targets"] == ["UAV"]
    assert corrected["chapters"][0]["test_items"][0]["criteria_logic"] == "AND"
    assert corrected["status"] == "active"
    assert corrected["structure_locked"] is True
    assert corrected["locked_at"] == "2026-03-01T00:00:00Z"
    assert corrected["last_corrected_at"] is not None
    assert corrected["last_corrected_at"].endswith("+08:00")

    stored = json.loads(published_files(data_dir)[0].read_text(encoding="utf-8"))
    assert stored == corrected
    archived = archive_files(data_dir)
    assert len(archived) == 1
    assert json.loads(archived[0].read_text(encoding="utf-8")) == original
    assert client.get(f"/api/standards/{standard_version_id}").json() == corrected


def test_errata_archive_filename_matches_the_correction_time(
    client: TestClient, data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from uavshield.standards import repository as repository_module

    fixed = datetime(2026, 3, 5, 2, 5, 6, 123000, tzinfo=ZoneInfo("Asia/Taipei"))

    class _FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:
            return fixed

    monkeypatch.setattr(repository_module, "datetime", _FrozenDateTime)

    original = locked_document()
    write_document(data_dir, original)
    standard_version_id = "00000000-0000-0000-0000-000000000001"

    response = client.patch(f"/api/standards/{standard_version_id}/errata", json=errata_payload())

    assert response.status_code == 200
    corrected = response.json()
    assert corrected["last_corrected_at"] == fixed.isoformat()
    corrected_at = datetime.fromisoformat(corrected["last_corrected_at"])
    assert corrected_at.utcoffset() == timedelta(hours=8)
    expected_base = (
        f"{original['standard_id']}-{original['version']}-"
        f"{corrected_at:%Y%m%dT%H%M%S}{corrected_at.microsecond // 1000:03d}"
    )
    archived = archive_files(data_dir)
    assert len(archived) == 1
    assert archived[0].stem == expected_base


def test_errata_archive_name_collision_appends_a_suffix(
    client: TestClient, data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from uavshield.standards import repository as repository_module

    fixed = datetime(2026, 3, 5, 2, 5, 6, 123000, tzinfo=ZoneInfo("Asia/Taipei"))

    class _FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:
            return fixed

    monkeypatch.setattr(repository_module, "datetime", _FrozenDateTime)

    original = locked_document()
    write_document(data_dir, original)
    archive_dir = data_dir / "inspection-standards" / "archive"
    archive_dir.mkdir(parents=True, exist_ok=True)
    expected_base = (
        f"{original['standard_id']}-{original['version']}-"
        f"{fixed:%Y%m%dT%H%M%S}{fixed.microsecond // 1000:03d}"
    )
    (archive_dir / f"{expected_base}.json").write_text("{}", encoding="utf-8")
    standard_version_id = "00000000-0000-0000-0000-000000000001"

    response = client.patch(f"/api/standards/{standard_version_id}/errata", json=errata_payload())

    assert response.status_code == 200
    archived = archive_files(data_dir)
    assert len(archived) == 2
    suffixed = archive_dir / f"{expected_base}-1.json"
    assert suffixed.is_file()
    assert json.loads(suffixed.read_text(encoding="utf-8")) == original


def test_errata_is_rejected_for_an_unlocked_version(client: TestClient, data_dir: Path) -> None:
    original = document_for_version("1.0")
    write_document(data_dir, original)
    path = draft_files(data_dir)[0]
    before = path.read_text(encoding="utf-8")
    standard_version_id = "00000000-0000-0000-0000-000000000001"

    response = client.patch(f"/api/standards/{standard_version_id}/errata", json=errata_payload())

    assert response.status_code == 409
    assert response.json()["code"] == "standard_not_locked"
    assert path.read_text(encoding="utf-8") == before
    assert archive_files(data_dir) == []


def test_inactive_locked_version_can_be_corrected_without_changing_status(
    client: TestClient, data_dir: Path
) -> None:
    original = locked_document()
    original["status"] = "inactive"
    write_document(data_dir, original)

    response = client.patch(
        "/api/standards/00000000-0000-0000-0000-000000000001/errata",
        json=errata_payload(),
    )

    assert response.status_code == 200
    assert response.json()["status"] == "inactive"
    assert response.json()["name"] == "規範 1.0 勘誤"


def test_errata_without_effective_text_changes_is_rejected(
    client: TestClient, data_dir: Path
) -> None:
    original = locked_document()
    write_document(data_dir, original)
    path = published_files(data_dir)[0]
    before = path.read_text(encoding="utf-8")

    response = client.patch(
        "/api/standards/00000000-0000-0000-0000-000000000001/errata",
        json={
            "chapters": [
                {
                    "chapter_id": "6",
                    "name": {"old": "無人機系統", "new": "  無人機系統  "},
                }
            ]
        },
    )

    assert response.status_code == 422
    assert response.json()["code"] == "standard_errata_empty"
    assert path.read_text(encoding="utf-8") == before
    assert archive_files(data_dir) == []


def test_errata_rejects_blank_text_with_the_affected_field_path(
    client: TestClient, data_dir: Path
) -> None:
    original = locked_document()
    write_document(data_dir, original)

    response = client.patch(
        "/api/standards/00000000-0000-0000-0000-000000000001/errata",
        json={
            "chapters": [
                {
                    "chapter_id": "6",
                    "test_items": [
                        {
                            "test_item_id": "6.1.1",
                            "purpose": {"old": "目的", "new": "   "},
                        }
                    ],
                }
            ]
        },
    )

    assert response.status_code == 422
    assert response.json()["code"] == "standard_errata_invalid"
    assert response.json()["field_path"] == "chapters.0.test_items.0.purpose"
    assert response.json()["issues"] == [
        {
            "field_path": "chapters.0.test_items.0.purpose",
            "message_key": "errors.standards.errataValueRequired",
            "params": {},
        }
    ]
    assert archive_files(data_dir) == []


def test_errata_rejects_stale_old_values_and_unknown_references(
    client: TestClient, data_dir: Path
) -> None:
    original = locked_document()
    write_document(data_dir, original)

    response = client.patch(
        "/api/standards/00000000-0000-0000-0000-000000000001/errata",
        json={
            "name": {"old": "舊名稱", "new": "新名稱"},
            "chapters": [
                {"chapter_id": "9", "name": {"old": "不存在", "new": "新名稱"}},
                {
                    "chapter_id": "6",
                    "test_items": [
                        {
                            "test_item_id": "9.9.9",
                            "name": {"old": "不存在", "new": "新名稱"},
                        },
                        {
                            "test_item_id": "6.1.1",
                            "criteria": [{"index": 5, "old": "條件", "new": "新條件"}],
                        },
                    ],
                },
            ],
        },
    )

    assert response.status_code == 422
    assert [(issue["field_path"], issue["message_key"]) for issue in response.json()["issues"]] == [
        ("name", "errors.standards.errataOutdated"),
        ("chapters", "errors.standards.errataChapterUnknown"),
        ("chapters.0.test_items", "errors.standards.errataTestItemUnknown"),
        ("chapters.0.test_items.0.criteria", "errors.standards.errataCriterionUnknown"),
    ]
    assert archive_files(data_dir) == []


def test_errata_normalizes_text_fields_before_saving(client: TestClient, data_dir: Path) -> None:
    original = locked_document()
    write_document(data_dir, original)

    response = client.patch(
        "/api/standards/00000000-0000-0000-0000-000000000001/errata",
        json={
            "chapters": [
                {
                    "chapter_id": "6",
                    "name": {"old": "無人機系統", "new": "  無人機   系統  "},
                    "test_items": [
                        {
                            "test_item_id": "6.1.1",
                            "method": {"old": "方法", "new": "\n 第一行\n第二行 \n"},
                            "criteria": [{"index": 0, "old": "條件", "new": "  新   條件 "}],
                        }
                    ],
                }
            ]
        },
    )

    assert response.status_code == 200
    assert response.json()["chapters"][0]["name"] == "無人機 系統"
    assert response.json()["chapters"][0]["test_items"][0]["method"] == "第一行\n第二行"
    assert response.json()["chapters"][0]["test_items"][0]["criteria"] == ["新 條件"]


def test_errata_archive_write_failure_keeps_the_current_version(
    client: TestClient, data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    original = locked_document()
    write_document(data_dir, original)
    path = published_files(data_dir)[0]
    before = path.read_text(encoding="utf-8")

    def fail_replace(source: object, destination: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr("uavshield.storage.os.replace", fail_replace)

    response = client.patch(
        "/api/standards/00000000-0000-0000-0000-000000000001/errata",
        json=errata_payload(),
    )

    assert response.status_code == 500
    assert response.json()["code"] == "standard_write_failed"
    assert path.read_text(encoding="utf-8") == before
    assert archive_files(data_dir) == []


def test_errata_update_failure_removes_the_new_archive(
    client: TestClient, data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    original = locked_document()
    write_document(data_dir, original)
    path = published_files(data_dir)[0]
    before = path.read_text(encoding="utf-8")
    calls = 0
    real_replace = __import__("os").replace

    def replace_then_fail(source: object, destination: object) -> None:
        nonlocal calls
        calls += 1
        if calls == 2:
            raise OSError("disk full")
        real_replace(source, destination)

    monkeypatch.setattr("uavshield.storage.os.replace", replace_then_fail)

    response = client.patch(
        "/api/standards/00000000-0000-0000-0000-000000000001/errata",
        json=errata_payload(),
    )

    assert response.status_code == 500
    assert response.json()["code"] == "standard_write_failed"
    assert path.read_text(encoding="utf-8") == before
    assert archive_files(data_dir) == []


def test_each_errata_archives_one_previous_version_and_updates_the_correction_time(
    client: TestClient, data_dir: Path
) -> None:
    write_document(data_dir, locked_document())
    standard_version_id = "00000000-0000-0000-0000-000000000001"

    first = client.patch(f"/api/standards/{standard_version_id}/errata", json=errata_payload())
    second_payload = {
        "chapters": [
            {
                "chapter_id": "6",
                "name": {"old": "無人機系統 修正", "new": "無人機系統 再修正"},
            }
        ]
    }
    second = client.patch(f"/api/standards/{standard_version_id}/errata", json=second_payload)

    assert first.status_code == 200
    assert second.status_code == 200
    assert second.json()["last_corrected_at"] is not None
    assert first.json()["last_corrected_at"] != second.json()["last_corrected_at"]
    archived = [json.loads(path.read_text(encoding="utf-8")) for path in archive_files(data_dir)]
    assert len(archived) == 2
    assert sorted(document["name"] for document in archived) == ["規範 1.0", "規範 1.0 勘誤"]


def test_activation_write_failure_keeps_the_draft(
    client: TestClient, data_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    created = client.post("/api/standards").json()
    client.put(f"/api/standards/{created['standard_version_id']}", json=complete_payload())

    def fail_replace(source: object, destination: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr("uavshield.storage.os.replace", fail_replace)

    response = activate(client, created["standard_version_id"])

    assert response.status_code == 500
    assert response.json()["code"] == "standard_write_failed"
    assert (
        client.get(f"/api/standards/{created['standard_version_id']}").json()["status"] == "draft"
    )
