"""Customer self-declaration import preview and staging (ticket 16, slice 1: preview)."""

import hashlib
import zipfile
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from uavshield.main import create_app

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
W14_NS = "http://schemas.microsoft.com/office/word/2010/wordml"
MC_NS = "http://schemas.openxmlformats.org/markup-compatibility/2006"

CONTENT_TYPES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" '
    'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/word/document.xml" '
    'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    "</Types>"
)
PACKAGE_RELS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" '
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
    'Target="word/document.xml"/>'
    "</Relationships>"
)
DOCUMENT_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>"""


def _sdt(
    tag: str | None,
    *,
    sdt_id: int = 1,
    control: str = "plain",
    placeholder: bool = True,
    value: str = "",
) -> str:
    if tag is None:
        tag_xml = ""
    elif tag == "":
        tag_xml = '<w:tag w:val=""/>'
    else:
        tag_xml = f'<w:tag w:val="{tag}"/>'
    if control == "plain":
        type_xml = '<w:text w:multiLine="0"/>'
    elif control == "rich":
        type_xml = ""
    elif control == "checkbox":
        type_xml = '<w14:checkbox><w14:checked w14:val="0"/></w14:checkbox>'
    else:
        raise ValueError(f"unknown control kind: {control}")
    if placeholder:
        content = (
            "<w:sdtContent><w:showingPlcHdr/>"
            '<w:p><w:r><w:t xml:space="preserve">請填寫</w:t></w:r></w:p>'
            "</w:sdtContent>"
        )
    else:
        content = (
            "<w:sdtContent>"
            f'<w:p><w:r><w:t xml:space="preserve">{value}</w:t></w:r></w:p>'
            "</w:sdtContent>"
        )
    return (
        "<w:sdt><w:sdtPr>"
        f'<w:id w:val="{sdt_id}"/>'
        f"{tag_xml}"
        '<w:alias w:val="顯示"/>'
        f"{type_xml}"
        "</w:sdtPr>"
        f"{content}</w:sdt>"
    )


def _para(inner: str, *, before: str = "") -> str:
    before_xml = f'<w:r><w:t xml:space="preserve">{before}</w:t></w:r>' if before else ""
    return f"<w:p>{before_xml}{inner}</w:p>"


def write_docx(path: Path, body_inner: str) -> Path:
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<w:document xmlns:w="{W_NS}" xmlns:w14="{W14_NS}" xmlns:mc="{MC_NS}">'
        f"<w:body>{body_inner}</w:body></w:document>"
    )
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", CONTENT_TYPES)
        archive.writestr("_rels/.rels", PACKAGE_RELS)
        archive.writestr("word/document.xml", document)
        archive.writestr("word/_rels/document.xml.rels", DOCUMENT_RELS)
    return path


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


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
                    {"id": "uav.front", "display_name": "UAV 正面", "requirement": "optional"}
                ],
            },
            {
                "id": "gcs.photos",
                "display_name": "GCS 照片",
                "field_type": "photo_group",
                "photo_slots": [
                    {"id": "gcs.front", "display_name": "GCS 正面", "requirement": "optional"}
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
                        "requirement": "optional",
                    }
                ],
            },
        ],
    }


def seed_catalog(client: TestClient) -> None:
    payload: dict[str, Any] = {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "委託單位",
                        "field_type": "single_line_text",
                        "requirement": "optional",
                        "declaration_tag": "TAG-CLIENT",
                        "declaration_tag_history": [],
                        "is_active": True,
                        "photo_slots": [],
                    },
                    {
                        "id": "client.note",
                        "display_name": "備註",
                        "field_type": "multi_line_text",
                        "requirement": "optional",
                        "declaration_tag": "TAG-NOTE",
                        "declaration_tag_history": ["TAG-NOTE-OLD"],
                        "is_active": True,
                        "photo_slots": [],
                    },
                ],
            },
            photo_group_payload(),
        ]
    }
    response = client.put("/api/project-information/catalog", json=payload)
    assert response.status_code == 200


def seed_active_standard(client: TestClient) -> dict[str, Any]:
    created = client.post("/api/standards").json()
    put = client.put(
        f"/api/standards/{created['standard_version_id']}",
        json={
            "name": "無人機資安規範",
            "standard_id": "uav-security",
            "version": "1.0",
            "release_date": "2026-01-15",
            "doc_moda_no": "數位韌性字第1155000517號",
            "doc_motc_no": "交航字第11500099111號",
            "chapters": [
                {
                    "chapter_id": "6",
                    "name": "無人機系統",
                    "test_items": [
                        {
                            "test_item_id": "6.1.1",
                            "name": "測項",
                            "targets": ["UAV"],
                            "purpose": "目的",
                            "method": "方法",
                            "criteria": ["條件"],
                            "criteria_logic": "AND",
                        }
                    ],
                },
            ],
        },
    )
    assert put.status_code == 200
    activated = client.post(f"/api/standards/{created['standard_version_id']}/activate")
    assert activated.status_code == 200
    return activated.json()


def make_client(tmp_path: Path) -> tuple[TestClient, Path]:
    data_dir = tmp_path / "shared-data"
    parent = tmp_path / "projects-parent"
    parent.mkdir(exist_ok=True)
    return TestClient(create_app(data_dir=data_dir)), parent


def create_project(client: TestClient, parent: Path, standard_id: str) -> dict[str, Any]:
    response = client.post(
        "/api/projects",
        json={
            "name": "測試專案",
            "parent_path": str(parent),
            "standard_version_id": standard_id,
            "chapter_ids": ["6"],
            "values": {},
        },
    )
    assert response.status_code == 201
    return response.json()


def test_preview_returns_only_genuinely_different_normalized_value(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(_sdt("TAG-CLIENT", sdt_id=1, placeholder=False, value="  甲公司  "))
        + _para(_sdt("TAG-NOTE", sdt_id=2, placeholder=False, value="")),
    )
    before_hash = sha256_of(customer)

    response = client.post(
        "/api/projects/declaration/preview",
        json={
            "path": str(target),
            "source_path": str(customer),
            "current_values": {"client.name": "甲公司", "client.note": ""},
        },
    )

    assert response.status_code == 200
    body = response.json()
    # Normalized equal ("  甲公司  " -> "甲公司") and empty values produce no changes.
    assert body["changes"] == []
    # Read-only scan must not modify the customer DOCX.
    assert sha256_of(customer) == before_hash
    # Blocked or not, preview must never create a pending file by itself.
    assert not (target / ".pending-declaration").exists()


def test_preview_returns_applicable_change_with_current_and_document_values(
    tmp_path: Path,
) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(_sdt("TAG-CLIENT", sdt_id=1, placeholder=False, value="乙公司")),
    )

    response = client.post(
        "/api/projects/declaration/preview",
        json={
            "path": str(target),
            "source_path": str(customer),
            "current_values": {"client.name": "甲公司"},
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert len(body["changes"]) == 1
    change = body["changes"][0]
    assert change["field_id"] == "client.name"
    assert change["tag"] == "TAG-CLIENT"
    assert change["tag_origin"] == "current"
    assert change["current_value"] == "甲公司"
    assert change["document_value"] == "乙公司"
    assert change["has_conflict"] is False
    assert change["is_deactivated"] is False


def test_preview_historical_tag_maps_to_stable_field_id(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(_sdt("TAG-NOTE-OLD", sdt_id=1, placeholder=False, value="舊值")),
    )

    response = client.post(
        "/api/projects/declaration/preview",
        json={
            "path": str(target),
            "source_path": str(customer),
            "current_values": {},
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert len(body["changes"]) == 1
    assert body["changes"][0]["field_id"] == "client.note"
    assert body["changes"][0]["tag_origin"] == "historical"


def test_preview_word_style_placeholder_in_sdtpr_is_ignored(tmp_path: Path) -> None:
    """Real Word puts w:showingPlcHdr in w:sdtPr; it must not count as a value."""
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "customer.docx",
        "<w:p><w:sdt><w:sdtPr>"
        '<w:id w:val="1"/><w:tag w:val="TAG-CLIENT"/>'
        '<w:alias w:val="顯示"/><w:text w:multiLine="0"/>'
        "<w:showingPlcHdr/>"
        "</w:sdtPr><w:sdtContent>"
        "<w:p><w:r><w:t>按一下或點選這裡以輸入文字。</w:t></w:r></w:p>"
        "</w:sdtContent></w:sdt></w:p>",
    )

    response = client.post(
        "/api/projects/declaration/preview",
        json={
            "path": str(target),
            "source_path": str(customer),
            "current_values": {"client.name": "甲公司"},
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["changes"] == []
    assert body["issues"] == []


def test_preview_unknown_and_unsupported_tags_are_warnings_not_changes(
    tmp_path: Path,
) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(_sdt("UNKNOWN-X", sdt_id=1, placeholder=False, value="未知"))
        + _para(_sdt("TAG-CLIENT", sdt_id=2, control="checkbox", placeholder=False, value="x")),
    )

    response = client.post(
        "/api/projects/declaration/preview",
        json={"path": str(target), "source_path": str(customer), "current_values": {}},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["changes"] == []
    kinds = {issue["kind"] for issue in body["issues"]}
    assert "unknown_tag" in kinds
    assert "unsupported_control_type" not in kinds


def test_preview_duplicate_equal_values_merge_and_conflicts_require_choice(
    tmp_path: Path,
) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    merged = write_docx(
        tmp_path / "merged.docx",
        _para(_sdt("TAG-CLIENT", sdt_id=1, placeholder=False, value="同值"))
        + _para(_sdt("TAG-CLIENT", sdt_id=2, placeholder=False, value=" 同值 ")),
    )
    merged_response = client.post(
        "/api/projects/declaration/preview",
        json={"path": str(target), "source_path": str(merged), "current_values": {}},
    )
    assert merged_response.status_code == 200
    merged_body = merged_response.json()
    assert len(merged_body["changes"]) == 1
    assert merged_body["changes"][0]["has_conflict"] is False
    assert merged_body["changes"][0]["document_value"] == "同值"

    conflicted = write_docx(
        tmp_path / "conflicted.docx",
        _para(_sdt("TAG-CLIENT", sdt_id=1, placeholder=False, value="甲"))
        + _para(_sdt("TAG-CLIENT", sdt_id=2, placeholder=False, value="乙")),
    )
    conflict_response = client.post(
        "/api/projects/declaration/preview",
        json={"path": str(target), "source_path": str(conflicted), "current_values": {}},
    )
    assert conflict_response.status_code == 200
    conflict_body = conflict_response.json()
    assert len(conflict_body["changes"]) == 1
    conflict = conflict_body["changes"][0]
    assert conflict["has_conflict"] is True
    assert conflict["document_value"] is None
    assert sorted(conflict["conflict_values"]) == sorted(["甲", "乙"])

    # Current value already matching one side skips the conflict entirely.
    skipped = client.post(
        "/api/projects/declaration/preview",
        json={
            "path": str(target),
            "source_path": str(conflicted),
            "current_values": {"client.name": "甲"},
        },
    )
    assert skipped.status_code == 200
    assert skipped.json()["changes"] == []


def test_preview_nested_control_blocks_whole_import_without_pending_file(
    tmp_path: Path,
) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    inner = _sdt("TAG-CLIENT", sdt_id=2, placeholder=False, value="內")
    outer = (
        '<w:sdt><w:sdtPr><w:id w:val="10"/><w:tag w:val="TAG-NOTE"/>'
        '<w:text w:multiLine="0"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>外</w:t></w:r></w:p>'
        f"{inner}</w:sdtContent></w:sdt>"
    )
    nested = write_docx(tmp_path / "nested.docx", _para(outer))
    before_hash = sha256_of(nested)

    response = client.post(
        "/api/projects/declaration/preview",
        json={"path": str(target), "source_path": str(nested), "current_values": {}},
    )

    assert response.status_code == 422
    assert response.json()["code"] == "declaration_nested"
    assert sha256_of(nested) == before_hash
    assert not (target / ".pending-declaration").exists()


def test_stage_and_discard_keep_single_pending_and_reject_nested(tmp_path: Path) -> None:
    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    first_docx = write_docx(
        tmp_path / "first.docx",
        _para(_sdt("TAG-CLIENT", sdt_id=1, placeholder=False, value="甲")),
    )
    first = client.post(
        "/api/projects/declaration/stage",
        json={"path": str(target), "source_path": str(first_docx)},
    )
    assert first.status_code == 201
    first_id = first.json()["staged_id"]
    assert first.json()["file_name"] == "first.docx"
    assert first.json()["source_path"] == str(first_docx.resolve())
    assert (target / ".pending-declaration" / f"{first_id}.docx").is_file()

    second_docx = write_docx(
        tmp_path / "second.docx",
        _para(_sdt("TAG-CLIENT", sdt_id=1, placeholder=False, value="乙")),
    )
    second = client.post(
        "/api/projects/declaration/stage",
        json={"path": str(target), "source_path": str(second_docx)},
    )
    assert second.status_code == 201
    second_id = second.json()["staged_id"]
    # Only one confirmed unsaved import may exist; the older temp is replaced.
    assert not (target / ".pending-declaration" / f"{first_id}.docx").exists()
    assert (target / ".pending-declaration" / f"{second_id}.docx").is_file()

    discarded = client.post(
        "/api/projects/declaration/discard",
        json={"path": str(target), "staged_ids": [second_id]},
    )
    assert discarded.status_code == 200
    assert discarded.json()["deleted"] == [second_id]
    assert not (target / ".pending-declaration" / f"{second_id}.docx").exists()

    inner = _sdt("TAG-CLIENT", sdt_id=2, placeholder=False, value="內")
    outer = (
        '<w:sdt><w:sdtPr><w:id w:val="10"/><w:tag w:val="TAG-NOTE"/>'
        '<w:text w:multiLine="0"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>外</w:t></w:r></w:p>'
        f"{inner}</w:sdtContent></w:sdt>"
    )
    nested_docx = write_docx(tmp_path / "nested-stage.docx", _para(outer))
    nested = client.post(
        "/api/projects/declaration/stage",
        json={"path": str(target), "source_path": str(nested_docx)},
    )
    assert nested.status_code == 422
    assert nested.json()["code"] == "declaration_nested"


def test_open_returns_saved_declaration_metadata(tmp_path: Path) -> None:
    import json

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])
    stored = json.loads((target / "project.json").read_text(encoding="utf-8"))
    stored["declaration"] = {
        "current_path": "documents/declarations/current.docx",
        "confirmed_at": "2026-01-01T00:00:00+08:00",
    }
    (target / "project.json").write_text(
        json.dumps(stored, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    response = client.post("/api/projects/open", json={"path": str(target)})

    assert response.status_code == 200
    assert response.json()["declaration"] == {
        "current_path": "documents/declarations/current.docx",
        "confirmed_at": "2026-01-01T00:00:00+08:00",
    }


def test_declaration_size_and_magic_caps_are_hardening(tmp_path: Path) -> None:
    """20MB cap and ZIP-magic check are security hardening, not spec contracts.

    Normal DOCX fixtures are far below the cap; if a legitimate fixture ever
    hits the ceiling, widen the limit rather than deleting the check.
    """
    from uavshield.projects import declarations as declarations_module
    from uavshield.projects import service as service_module

    assert declarations_module.MAX_DECLARATION_BYTES == 20 * 1024 * 1024
    assert service_module.MAX_DECLARATION_BYTES == declarations_module.MAX_DECLARATION_BYTES

    client, parent = make_client(tmp_path)
    seed_catalog(client)
    standard = seed_active_standard(client)
    created = create_project(client, parent, standard["standard_version_id"])
    target = Path(created["path"])

    valid = write_docx(
        tmp_path / "valid.docx",
        _para(_sdt("TAG-CLIENT", sdt_id=1, placeholder=False, value="甲")),
    )
    staged = client.post(
        "/api/projects/declaration/stage",
        json={"path": str(target), "source_path": str(valid)},
    )
    assert staged.status_code == 201

    fake = tmp_path / "fake.docx"
    fake.write_bytes(b"not a zip package")
    rejected = client.post(
        "/api/projects/declaration/stage",
        json={"path": str(target), "source_path": str(fake)},
    )
    assert rejected.status_code == 422
    # Non-PK magic fails the hardening gate as a type error, not unreadable.
    assert rejected.json()["code"] == "declaration_type_invalid"

    fake_zip = tmp_path / "fake-zip.docx"
    fake_zip.write_bytes(b"PK\x03\x04corrupt-payload")
    unreadable = client.post(
        "/api/projects/declaration/stage",
        json={"path": str(target), "source_path": str(fake_zip)},
    )
    assert unreadable.status_code == 422
    assert unreadable.json()["code"] == "declaration_unreadable"

    real_max = service_module.MAX_DECLARATION_BYTES
    service_module.MAX_DECLARATION_BYTES = 10  # type: ignore[assignment]
    try:
        too_large = client.post(
            "/api/projects/declaration/stage",
            json={"path": str(target), "source_path": str(valid)},
        )
    finally:
        service_module.MAX_DECLARATION_BYTES = real_max  # type: ignore[assignment]
    assert too_large.status_code == 422
    assert too_large.json()["code"] == "declaration_too_large"
