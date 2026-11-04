import re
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


def photo_group_payload() -> dict[str, Any]:
    return {
        "id": "photos",
        "display_name": "照片",
        "fields": [
            {
                "id": "uav.photos",
                "display_name": "UAV 照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "uav.front",
                        "display_name": "UAV 正面",
                        "requirement": "required_before_report",
                    }
                ],
            },
            {
                "id": "gcs.photos",
                "display_name": "GCS 照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "gcs.front",
                        "display_name": "GCS 正面",
                        "requirement": "required_before_report",
                    }
                ],
            },
            {
                "id": "environment.photos",
                "display_name": "環境照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {
                        "id": "environment.overview",
                        "display_name": "檢測環境總覽",
                        "requirement": "required_before_report",
                    }
                ],
            },
        ],
    }


def test_empty_group_id_is_generated_on_save(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {"id": "", "display_name": "一般", "fields": []},
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 200
    generated = response.json()["groups"][0]["id"]
    assert generated != ""
    assert re.fullmatch(r"[a-z0-9._]+", generated) is not None
    assert client.get("/api/project-information/catalog").json()["groups"][0]["id"] == generated


def test_generated_group_ids_are_unique_and_handwritten_ids_kept(
    client: TestClient,
) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {"id": "", "display_name": "甲", "fields": []},
            {"id": "", "display_name": "乙", "fields": []},
            {"id": "client", "display_name": "委託方", "fields": []},
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 200
    ids = [group["id"] for group in response.json()["groups"]]
    assert ids[2] == "client"
    assert ids[0] != "" and ids[1] != "" and ids[0] != ids[1]


def test_empty_field_id_is_generated_on_save(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "",
                        "display_name": "單行",
                        "field_type": "single_line_text",
                    }
                ],
            },
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 200
    generated = response.json()["groups"][0]["fields"][0]["id"]
    assert generated != ""
    assert re.fullmatch(r"[a-z0-9._]+", generated) is not None
    assert (
        client.get("/api/project-information/catalog").json()["groups"][0]["fields"][0]["id"]
        == generated
    )


def test_generated_field_ids_are_unique_and_handwritten_ids_kept(
    client: TestClient,
) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {"id": "", "display_name": "甲", "field_type": "single_line_text"},
                    {"id": "", "display_name": "乙", "field_type": "multi_line_text"},
                    {
                        "id": "client.name",
                        "display_name": "手寫",
                        "field_type": "single_line_text",
                    },
                ],
            },
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 200
    fields = response.json()["groups"][0]["fields"]
    ids = [field["id"] for field in fields]
    assert ids[2] == "client.name"
    assert ids[0] != "" and ids[1] != "" and ids[0] != ids[1]
    photo_ids = [field["id"] for field in response.json()["groups"][1]["fields"]]
    assert photo_ids == ["uav.photos", "gcs.photos", "environment.photos"]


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
            },
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 200
    body = response.json()
    assert body["groups"][0]["fields"][0]["requirement"] == "optional"
    assert body["groups"][0]["fields"][0]["declaration_tag"] is None
    assert body["groups"][0]["fields"][0]["declaration_tag_history"] == []
    assert body["groups"][0]["fields"][0]["is_active"] is True
    assert client.get("/api/project-information/catalog").json() == body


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
            photo_group_payload(),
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
                        "id": "Bad!",
                        "display_name": "",
                        "field_type": "unknown_type",
                    }
                ],
            },
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 422
    paths = {issue["field_path"]: issue["message_key"] for issue in response.json()["issues"]}
    assert paths["groups.0.id"] == "errors.projectInformation.groupIdInvalid"
    assert paths["groups.0.display_name"] == "errors.projectInformation.groupNameInvalid"
    assert paths["groups.0.fields.0.id"] == "errors.projectInformation.fieldIdInvalid"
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
            photo_group_payload(),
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
            photo_group_payload(),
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
            },
            photo_group_payload(),
        ]
    }
    assert client.put("/api/project-information/catalog", json=before).status_code == 200
    path = data_dir / "project-information" / "catalog.json"
    content_before = path.read_text(encoding="utf-8")

    def fail_replace(source: object, destination: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr("uavshield.storage.os.replace", fail_replace)

    other: dict[str, Any] = {
        "groups": [
            {
                "id": "client",
                "display_name": "委託方二",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "委託單位",
                        "field_type": "single_line_text",
                    }
                ],
            },
            {"id": "other", "display_name": "其他", "fields": []},
            photo_group_payload(),
        ]
    }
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


def test_general_field_types_and_requirements_are_accepted(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行",
                        "field_type": "single_line_text",
                        "requirement": "required_on_create",
                    },
                    {
                        "id": "general.multi",
                        "display_name": "多行",
                        "field_type": "multi_line_text",
                        "requirement": "required_before_report",
                    },
                    {
                        "id": "general.date",
                        "display_name": "日期",
                        "field_type": "date",
                        "requirement": "optional",
                    },
                    {
                        "id": "general.datetime",
                        "display_name": "日期時間",
                        "field_type": "datetime_hour",
                        "requirement": "required_before_report",
                    },
                    {
                        "id": "general.list",
                        "display_name": "清單",
                        "field_type": "name_list",
                        "requirement": "optional",
                    },
                ],
            },
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 200
    body = response.json()
    assert [field["field_type"] for field in body["groups"][0]["fields"]] == [
        "single_line_text",
        "multi_line_text",
        "date",
        "datetime_hour",
        "name_list",
    ]


def test_invalid_requirement_is_rejected(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行",
                        "field_type": "single_line_text",
                        "requirement": "required",
                    }
                ],
            },
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 422
    assert response.json()["issues"][0]["field_path"] == "groups.0.fields.0.requirement"
    assert (
        response.json()["issues"][0]["message_key"]
        == "errors.projectInformation.requirementInvalid"
    )


def test_only_bindable_fields_may_have_declaration_tag(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "inspect.moment",
                        "display_name": "時刻",
                        "field_type": "datetime_hour",
                        "declaration_tag": "TAG-001",
                    }
                ],
            },
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 422
    paths = {issue["field_path"]: issue["message_key"] for issue in response.json()["issues"]}
    assert paths["groups.0.fields.0.declaration_tag"] == (
        "errors.projectInformation.declarationTagTypeInvalid"
    )


def test_date_field_may_have_declaration_tag(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "inspect.date",
                        "display_name": "日期",
                        "field_type": "date",
                        "declaration_tag": "TAG-001",
                    }
                ],
            },
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 200


def test_declaration_tags_must_be_globally_unique(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "a",
                "display_name": "甲",
                "fields": [
                    {
                        "id": "a.one",
                        "display_name": "一",
                        "field_type": "single_line_text",
                        "declaration_tag": "TAG-001",
                    }
                ],
            },
            {
                "id": "b",
                "display_name": "乙",
                "fields": [
                    {
                        "id": "b.one",
                        "display_name": "一",
                        "field_type": "multi_line_text",
                        "declaration_tag": "TAG-001",
                    }
                ],
            },
            photo_group_payload(),
        ]
    }

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 422
    assert any(
        issue["message_key"] == "errors.projectInformation.declarationTagDuplicate"
        for issue in response.json()["issues"]
    )


def test_blank_and_padded_tags_are_rejected(client: TestClient) -> None:
    for bad_tag in ["   ", " TAG-001", "TAG-001 "]:
        payload: dict[str, Any] = {
            "groups": [
                {
                    "id": "general",
                    "display_name": "一般",
                    "fields": [
                        {
                            "id": "general.single",
                            "display_name": "單行",
                            "field_type": "single_line_text",
                            "declaration_tag": bad_tag,
                        }
                    ],
                },
                photo_group_payload(),
            ]
        }
        response = client.put("/api/project-information/catalog", json=payload)
        assert response.status_code == 422
        assert response.json()["issues"][0]["message_key"] == (
            "errors.projectInformation.declarationTagInvalid"
        )


def test_changing_tag_preserves_old_tag_in_history(client: TestClient) -> None:
    first: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行",
                        "field_type": "single_line_text",
                        "declaration_tag": "TAG-001",
                    }
                ],
            },
            photo_group_payload(),
        ]
    }
    assert client.put("/api/project-information/catalog", json=first).status_code == 200

    second: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行",
                        "field_type": "single_line_text",
                        "declaration_tag": "TAG-002",
                        "declaration_tag_history": [],
                    }
                ],
            },
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=second)

    assert response.status_code == 200
    field = response.json()["groups"][0]["fields"][0]
    assert field["declaration_tag"] == "TAG-002"
    assert field["declaration_tag_history"] == ["TAG-001"]

    third: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行",
                        "field_type": "single_line_text",
                        "declaration_tag": "TAG-002",
                        "declaration_tag_history": ["TAG-001"],
                    },
                    {
                        "id": "general.other",
                        "display_name": "其他",
                        "field_type": "single_line_text",
                        "declaration_tag": "TAG-001",
                    },
                ],
            },
            photo_group_payload(),
        ]
    }
    reused = client.put("/api/project-information/catalog", json=third)
    assert reused.status_code == 422
    assert any(
        issue["message_key"] == "errors.projectInformation.declarationTagDuplicate"
        for issue in reused.json()["issues"]
    )


def test_fields_cannot_be_permanently_deleted(client: TestClient) -> None:
    before: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行",
                        "field_type": "single_line_text",
                    }
                ],
            },
            photo_group_payload(),
        ]
    }
    assert client.put("/api/project-information/catalog", json=before).status_code == 200

    after: dict[str, Any] = {
        "groups": [
            {"id": "general", "display_name": "一般", "fields": []},
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=after)

    assert response.status_code == 422
    assert response.json()["issues"][0]["message_key"] == ("errors.projectInformation.fieldDeleted")


def test_deactivate_and_reactivate_preserves_identity(client: TestClient) -> None:
    before: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行",
                        "field_type": "single_line_text",
                        "declaration_tag": "TAG-001",
                    }
                ],
            },
            photo_group_payload(),
        ]
    }
    assert client.put("/api/project-information/catalog", json=before).status_code == 200

    deactivated: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行",
                        "field_type": "single_line_text",
                        "declaration_tag": "TAG-001",
                        "declaration_tag_history": [],
                        "is_active": False,
                    }
                ],
            },
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=deactivated)
    assert response.status_code == 200
    assert response.json()["groups"][0]["fields"][0]["is_active"] is False

    reactivated: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行更名",
                        "field_type": "date",
                        "declaration_tag": None,
                        "declaration_tag_history": ["TAG-001"],
                        "is_active": True,
                    }
                ],
            },
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=reactivated)
    assert response.status_code == 200
    field = response.json()["groups"][0]["fields"][0]
    assert field["id"] == "general.single"
    assert field["is_active"] is True
    assert "TAG-001" in field["declaration_tag_history"]


def test_non_photo_type_change_does_not_require_project_scan(client: TestClient) -> None:
    before: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行",
                        "field_type": "single_line_text",
                        "declaration_tag": "TAG-001",
                    }
                ],
            },
            photo_group_payload(),
        ]
    }
    assert client.put("/api/project-information/catalog", json=before).status_code == 200

    after: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "general.single",
                        "display_name": "單行",
                        "field_type": "date",
                        "declaration_tag": None,
                        "declaration_tag_history": ["TAG-001"],
                    }
                ],
            },
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=after)

    assert response.status_code == 200
    assert response.json()["groups"][0]["fields"][0]["field_type"] == "date"


def full_nine_slot_groups() -> list[dict[str, Any]]:
    base = photo_group_payload()
    fields = {field["id"]: field for field in base["fields"]}
    fields["uav.photos"]["photo_slots"] = [
        {"id": "uav.front", "display_name": "UAV 正面", "requirement": "required_before_report"},
        {"id": "uav.back", "display_name": "UAV 背面", "requirement": "required_before_report"},
        {"id": "uav.left", "display_name": "UAV 左側", "requirement": "required_before_report"},
        {"id": "uav.right", "display_name": "UAV 右側", "requirement": "required_before_report"},
        {"id": "uav.top", "display_name": "UAV 上方", "requirement": "required_before_report"},
        {"id": "uav.bottom", "display_name": "UAV 下方", "requirement": "required_before_report"},
    ]
    fields["gcs.photos"]["photo_slots"] = [
        {"id": "gcs.front", "display_name": "GCS 正面", "requirement": "required_before_report"},
        {"id": "gcs.back", "display_name": "GCS 背面", "requirement": "required_before_report"},
    ]
    fields["environment.photos"]["photo_slots"] = [
        {
            "id": "environment.overview",
            "display_name": "檢測環境總覽",
            "requirement": "required_before_report",
        }
    ]
    return [base]


def test_fixed_photo_groups_with_nine_initial_slots_are_accepted(client: TestClient) -> None:
    payload: dict[str, Any] = {"groups": full_nine_slot_groups()}

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 200
    body = response.json()
    slots = {field["id"]: field["photo_slots"] for field in body["groups"][0]["fields"]}
    assert len(slots["uav.photos"]) == 6
    assert len(slots["gcs.photos"]) == 2
    assert len(slots["environment.photos"]) == 1


def test_missing_fixed_photo_group_is_rejected(client: TestClient) -> None:
    payload: dict[str, Any] = {"groups": [{"id": "a", "display_name": "甲", "fields": []}]}

    response = client.put("/api/project-information/catalog", json=payload)

    assert response.status_code == 422
    keys = {issue["message_key"] for issue in response.json()["issues"]}
    assert "errors.projectInformation.photoGroupMissing" in keys


def test_photo_group_cannot_be_deactivated_converted_or_extended(client: TestClient) -> None:
    base_groups = full_nine_slot_groups()

    deactivated = {
        "groups": [
            {
                "id": base_groups[0]["id"],
                "display_name": base_groups[0]["display_name"],
                "fields": [
                    {**field, "is_active": False} if field["id"] == "uav.photos" else field
                    for field in base_groups[0]["fields"]
                ],
            }
        ]
    }
    response = client.put("/api/project-information/catalog", json=deactivated)
    assert response.status_code == 422
    assert any(
        issue["message_key"] == "errors.projectInformation.photoGroupInactive"
        for issue in response.json()["issues"]
    )

    converted: dict[str, Any] = {
        "groups": [
            {
                "id": base_groups[0]["id"],
                "display_name": base_groups[0]["display_name"],
                "fields": [
                    {**field, "field_type": "single_line_text", "photo_slots": []}
                    if field["id"] == "uav.photos"
                    else field
                    for field in base_groups[0]["fields"]
                ],
            }
        ]
    }
    response = client.put("/api/project-information/catalog", json=converted)
    assert response.status_code == 422
    assert any(
        issue["message_key"] == "errors.projectInformation.photoGroupInvalid"
        for issue in response.json()["issues"]
    )

    extended: dict[str, Any] = {
        "groups": [
            {
                "id": base_groups[0]["id"],
                "display_name": base_groups[0]["display_name"],
                "fields": [
                    *base_groups[0]["fields"],
                    {
                        "id": "extra.photos",
                        "display_name": "額外照片",
                        "field_type": "photo_group",
                        "photo_slots": [
                            {
                                "id": "extra.one",
                                "display_name": "額外一",
                                "requirement": "optional",
                            }
                        ],
                    },
                ],
            }
        ]
    }
    response = client.put("/api/project-information/catalog", json=extended)
    assert response.status_code == 422
    assert any(
        issue["message_key"] == "errors.projectInformation.photoGroupInvalid"
        for issue in response.json()["issues"]
    )


def test_photo_group_requires_at_least_one_active_slot(client: TestClient) -> None:
    base_groups = full_nine_slot_groups()
    emptied: dict[str, Any] = {
        "groups": [
            {
                "id": base_groups[0]["id"],
                "display_name": base_groups[0]["display_name"],
                "fields": [
                    {**field, "photo_slots": []} if field["id"] == "gcs.photos" else field
                    for field in base_groups[0]["fields"]
                ],
            }
        ]
    }

    response = client.put("/api/project-information/catalog", json=emptied)

    assert response.status_code == 422
    assert any(
        issue["message_key"] == "errors.projectInformation.photoGroupEmpty"
        for issue in response.json()["issues"]
    )


def test_photo_slot_ids_require_prefix_and_unique_names_per_group(
    client: TestClient,
) -> None:
    base_groups = full_nine_slot_groups()
    bad_prefix: dict[str, Any] = {
        "groups": [
            {
                "id": base_groups[0]["id"],
                "display_name": base_groups[0]["display_name"],
                "fields": [
                    {
                        **field,
                        "photo_slots": [
                            {
                                "id": "gcs.front",
                                "display_name": "UAV 正面",
                                "requirement": "optional",
                            }
                        ],
                    }
                    if field["id"] == "uav.photos"
                    else field
                    for field in base_groups[0]["fields"]
                ],
            }
        ]
    }
    response = client.put("/api/project-information/catalog", json=bad_prefix)
    assert response.status_code == 422
    assert any(
        issue["message_key"] == "errors.projectInformation.photoSlotIdPrefixInvalid"
        for issue in response.json()["issues"]
    )

    bad_name: dict[str, Any] = {
        "groups": [
            {
                "id": base_groups[0]["id"],
                "display_name": base_groups[0]["display_name"],
                "fields": [
                    {
                        **field,
                        "photo_slots": [
                            {
                                "id": "uav.front",
                                "display_name": "正面",
                                "requirement": "optional",
                            }
                        ],
                    }
                    if field["id"] == "uav.photos"
                    else field
                    for field in base_groups[0]["fields"]
                ],
            }
        ]
    }
    response = client.put("/api/project-information/catalog", json=bad_name)
    assert response.status_code == 422
    assert any(
        issue["message_key"] == "errors.projectInformation.photoSlotNameInvalid"
        for issue in response.json()["issues"]
    )


def test_photo_slots_cannot_be_permanently_deleted(client: TestClient) -> None:
    before: dict[str, Any] = {"groups": full_nine_slot_groups()}
    assert client.put("/api/project-information/catalog", json=before).status_code == 200

    base_groups = full_nine_slot_groups()
    after: dict[str, Any] = {
        "groups": [
            {
                "id": base_groups[0]["id"],
                "display_name": base_groups[0]["display_name"],
                "fields": [
                    {
                        **field,
                        "photo_slots": [
                            slot for slot in field["photo_slots"] if slot["id"] != "uav.front"
                        ],
                    }
                    if field["id"] == "uav.photos"
                    else field
                    for field in base_groups[0]["fields"]
                ],
            }
        ]
    }
    response = client.put("/api/project-information/catalog", json=after)

    assert response.status_code == 422
    assert any(
        issue["message_key"] == "errors.projectInformation.photoSlotDeleted"
        for issue in response.json()["issues"]
    )
