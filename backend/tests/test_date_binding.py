"""Date binding and control-type matching (ticket 02, red slice).

Covers: date fields may carry a Tag; text controls bind only text fields and
date-picker controls bind only date fields; mixed controls on one Tag are a
type error; customer DOCX date values import as YYYY-MM-DD while blanks are
ignored and invalid dates are skipped with a type error.
"""

import zipfile
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from uavshield.declaration_template.scanner import (
    CatalogFieldView,
    scan_declaration_template,
)
from uavshield.declaration_template.sync import apply_sync_plan, build_sync_plan
from uavshield.main import create_app
from uavshield.projects.declarations import preview_customer_declaration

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
    tag: str,
    *,
    sdt_id: int = 1,
    control: str = "plain",
    placeholder: bool = True,
    value: str = "",
    full_date: str | None = None,
) -> str:
    if control == "plain":
        type_xml = '<w:text w:multiLine="0"/>'
    elif control == "date":
        type_xml = "<w:date/>" if full_date is None else f'<w:date w:fullDate="{full_date}"/>'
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
        f'<w:tag w:val="{tag}"/>'
        '<w:alias w:val="顯示"/>'
        f"{type_xml}"
        "</w:sdtPr>"
        f"{content}</w:sdt>"
    )


def _para(inner: str) -> str:
    return f"<w:p>{inner}</w:p>"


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


def text_field(tag: str = "客戶名稱") -> CatalogFieldView:
    return CatalogFieldView(
        field_id="client.name",
        display_name="客戶名稱",
        field_type="single_line_text",
        is_active=True,
        current_tag=tag,
    )


def date_field(tag: str = "檢測日期") -> CatalogFieldView:
    return CatalogFieldView(
        field_id="inspect.date",
        display_name="檢測日期",
        field_type="date",
        is_active=True,
        current_tag=tag,
    )


def photo_groups() -> dict[str, Any]:
    def group(field_id: str, prefix: str, slot_name: str) -> dict[str, Any]:
        return {
            "id": field_id,
            "display_name": field_id,
            "field_type": "photo_group",
            "photo_slots": [
                {"id": f"{prefix}.front", "display_name": slot_name, "requirement": "optional"}
            ],
        }

    return {
        "id": "photos",
        "display_name": "照片",
        "fields": [
            group("uav.photos", "uav", "UAV 正面"),
            group("gcs.photos", "gcs", "GCS 正面"),
            group("environment.photos", "environment", "環境總覽"),
        ],
    }


@pytest.fixture
def data_dir(tmp_path: Path) -> Path:
    return tmp_path / "shared-data"


@pytest.fixture
def client(data_dir: Path) -> TestClient:
    return TestClient(create_app(data_dir=data_dir))


def catalog_payload(fields: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "groups": [
            {
                "id": "general",
                "display_name": "一般",
                "fields": fields,
            },
            photo_groups(),
        ]
    }


def test_date_field_may_have_declaration_tag(client: TestClient) -> None:
    response = client.put(
        "/api/project-information/catalog",
        json=catalog_payload(
            [
                {
                    "id": "inspect.date",
                    "display_name": "檢測日期",
                    "field_type": "date",
                    "declaration_tag": "TAG-DATE",
                }
            ]
        ),
    )

    assert response.status_code == 200
    issues = response.json().get("issues", [])
    assert all(issue["field_path"] != "groups.0.fields.0.declaration_tag" for issue in issues)


def test_datetime_field_may_not_have_declaration_tag(client: TestClient) -> None:
    response = client.put(
        "/api/project-information/catalog",
        json=catalog_payload(
            [
                {
                    "id": "inspect.moment",
                    "display_name": "時刻",
                    "field_type": "datetime_hour",
                    "declaration_tag": "TAG-DT",
                }
            ]
        ),
    )

    assert response.status_code == 422
    paths = {issue["field_path"]: issue["message_key"] for issue in response.json()["issues"]}
    assert (
        paths["groups.0.fields.0.declaration_tag"]
        == "errors.projectInformation.declarationTagTypeInvalid"
    )


def test_scan_date_control_matches_date_field(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("檢測日期", control="date")))

    result = scan_declaration_template(docx, [date_field()])

    assert result.valid is True
    assert result.rows[0].control_type == "date"
    assert result.rows[0].status == "valid"


def test_scan_plain_control_on_date_field_is_type_mismatch(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("檢測日期", control="plain")))

    result = scan_declaration_template(docx, [date_field()])

    assert result.valid is False
    assert [(issue.kind, issue.tag) for issue in result.issues] == [("type_mismatch", "檢測日期")]


def test_scan_date_control_on_text_field_is_type_mismatch(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("客戶名稱", control="date")))

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is False
    assert [(issue.kind, issue.tag) for issue in result.issues] == [("type_mismatch", "客戶名稱")]


def test_scan_mixed_controls_on_one_tag_is_type_mismatch(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("檢測日期", sdt_id=1, control="plain"))
        + _para(_sdt("檢測日期", sdt_id=2, control="date")),
    )

    result = scan_declaration_template(docx, [date_field()])

    assert result.valid is False
    kinds = [issue.kind for issue in result.issues]
    assert "type_mismatch" in kinds


def test_sync_supports_repeated_date_controls(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("檢測日期", sdt_id=1, control="date"))
        + _para(_sdt("檢測日期", sdt_id=2, control="date")),
    )
    fields = [date_field()]

    plan = build_sync_plan(docx, fields)

    assert plan.can_apply is True
    assert [entry.tag for entry in plan.entries] == ["檢測日期"]

    applied = apply_sync_plan(docx, fields)

    assert applied.bound_tags == ["檢測日期"]
    assert scan_declaration_template(docx, fields).valid is True


def test_preview_imports_date_value(tmp_path: Path) -> None:
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(_sdt("檢測日期", sdt_id=1, control="date", placeholder=False, value="2026-03-01")),
    )

    result = preview_customer_declaration(customer, [date_field()], {"inspect.date": ""})

    assert result.nested_detected is False
    assert result.issues == []
    assert len(result.changes) == 1
    assert result.changes[0].document_value == "2026-03-01"


def test_preview_prefers_word_full_date_over_taiwan_calendar_display_text(
    tmp_path: Path,
) -> None:
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(
            _sdt(
                "檢測日期",
                sdt_id=1,
                control="date",
                placeholder=False,
                value="115年11月4日",
                full_date="2026-11-04T00:00:00Z",
            )
        ),
    )

    result = preview_customer_declaration(customer, [date_field()], {"inspect.date": ""})

    assert result.issues == []
    assert [change.document_value for change in result.changes] == ["2026-11-04"]


def test_preview_falls_back_to_display_text_when_full_date_is_invalid(tmp_path: Path) -> None:
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(
            _sdt(
                "檢測日期",
                sdt_id=1,
                control="date",
                placeholder=False,
                value="2026-11-04",
                full_date="not-a-date",
            )
        ),
    )

    result = preview_customer_declaration(customer, [date_field()], {"inspect.date": ""})

    assert result.issues == []
    assert [change.document_value for change in result.changes] == ["2026-11-04"]


def test_preview_rejects_date_when_machine_and_display_values_are_invalid(
    tmp_path: Path,
) -> None:
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(
            _sdt(
                "檢測日期",
                sdt_id=1,
                control="date",
                placeholder=False,
                value="115年11月4日",
                full_date="not-a-date",
            )
        )
        + _para(_sdt("客戶名稱", sdt_id=2, control="plain", placeholder=False, value="乙公司")),
    )

    result = preview_customer_declaration(customer, [date_field(), text_field()], {})

    assert [(issue.kind, issue.tag) for issue in result.issues] == [("invalid_date", "檢測日期")]
    assert [change.field_id for change in result.changes] == ["client.name"]


def test_preview_ignores_blank_date_and_keeps_existing_value(tmp_path: Path) -> None:
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(_sdt("檢測日期", sdt_id=1, control="date", placeholder=True)),
    )

    result = preview_customer_declaration(customer, [date_field()], {"inspect.date": "2026-01-15"})

    assert result.changes == []
    assert result.issues == []


def test_preview_invalid_date_is_type_error_and_skipped(tmp_path: Path) -> None:
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(_sdt("檢測日期", sdt_id=1, control="date", placeholder=False, value="not-a-date"))
        + _para(_sdt("客戶名稱", sdt_id=2, control="plain", placeholder=False, value="乙公司")),
    )
    fields = [date_field(), text_field()]

    result = preview_customer_declaration(customer, fields, {})

    kinds = [(issue.kind, issue.tag) for issue in result.issues]
    assert ("invalid_date", "檢測日期") in kinds
    assert [change.field_id for change in result.changes] == ["client.name"]


def test_preview_mismatched_control_is_type_error(tmp_path: Path) -> None:
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(_sdt("檢測日期", sdt_id=1, control="plain", placeholder=False, value="2026-03-01")),
    )

    result = preview_customer_declaration(customer, [date_field()], {})

    assert result.changes == []
    assert [(issue.kind, issue.tag) for issue in result.issues] == [("type_mismatch", "檢測日期")]
