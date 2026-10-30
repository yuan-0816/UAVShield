"""Tests for self-declaration template scanning (ticket 14, scan/validation only)."""

import hashlib
import zipfile
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from uavshield.declaration_template.scanner import (
    CatalogFieldView,
    scan_declaration_template,
)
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
    binding: str | None = None,
    title: str = "顯示名稱",
    prompt: str = "請填寫",
    empty_tag: bool = False,
) -> str:
    """Build one block-level w:sdt fragment for fixtures."""
    if tag is None:
        tag_xml = ""
    elif empty_tag:
        tag_xml = '<w:tag w:val=""/>'
    else:
        tag_xml = f'<w:tag w:val="{tag}"/>'
    if control == "plain":
        type_xml = '<w:text w:multiLine="0"/>'
    elif control == "rich":
        type_xml = ""
    elif control == "checkbox":
        type_xml = '<w14:checkbox><w14:checked w14:val="0"/></w14:checkbox>'
    elif control == "date":
        type_xml = "<w:date/>"
    else:
        raise ValueError(f"unknown control kind: {control}")
    binding_xml = f"<w:dataBinding {binding}/>" if binding is not None else ""
    if placeholder:
        content = (
            "<w:sdtContent><w:showingPlcHdr/>"
            f'<w:p><w:r><w:t xml:space="preserve">{prompt}</w:t></w:r></w:p>'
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
        f'<w:alias w:val="{title}"/>'
        f"{type_xml}{binding_xml}"
        "</w:sdtPr>"
        f"{content}</w:sdt>"
    )


def _para(inner: str, *, before: str = "", after: str = "") -> str:
    before_xml = f'<w:r><w:t xml:space="preserve">{before}</w:t></w:r>' if before else ""
    after_xml = f'<w:r><w:t xml:space="preserve">{after}</w:t></w:r>' if after else ""
    return f"<w:p>{before_xml}{inner}{after_xml}</w:p>"


def write_docx(path: Path, body_inner: str, *, extra_parts: dict[str, str] | None = None) -> Path:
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
        for name, payload in (extra_parts or {}).items():
            archive.writestr(name, payload)
    return path


def text_field(
    field_id: str = "client.name",
    tag: str | None = "客戶名稱",
    *,
    field_type: str = "single_line_text",
    is_active: bool = True,
    history: list[str] | None = None,
) -> CatalogFieldView:
    return CatalogFieldView(
        field_id=field_id,
        display_name="測試欄位",
        field_type=field_type,
        is_active=is_active,
        current_tag=tag,
        history_tags=list(history or []),
    )


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_scan_body_plain_text_placeholder_is_valid(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱"), before="委託單位-", after="-必填"),
    )
    before_hash = sha256_of(docx)

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is True
    assert result.nested_detected is False
    assert len(result.rows) == 1
    row = result.rows[0]
    assert row.field_id == "client.name"
    assert row.tag == "客戶名稱"
    assert (row.expected_count, row.actual_count) == (1, 1)
    assert row.control_type == "plain_text"
    assert row.sync_status == "single"
    assert row.text_status == "placeholder"
    assert row.status == "valid"
    assert row.nearby_text is not None and "委託單位" in row.nearby_text
    assert result.issues == []
    # Scanning is read-only: the package must be byte-identical afterwards.
    assert sha256_of(docx) == before_hash


def _table_cell(inner: str) -> str:
    return f"<w:tbl><w:tr><w:tc>{_para(inner)}</w:tc></w:tr></w:tbl>"


def test_scan_table_cell_control_is_found(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _table_cell(_sdt("客戶名稱")))

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is True
    assert result.rows[0].actual_count == 1
    assert result.rows[0].nearby_text is None


def test_placeholder_wording_is_never_compared(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", prompt="請輸入客戶全名測試版")),
    )

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is True
    assert result.rows[0].text_status == "placeholder"


def test_actual_value_in_blank_template_is_an_error(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", placeholder=False, value="測試公司")),
    )

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is False
    assert result.rows[0].text_status == "actual_value"
    assert result.rows[0].status == "error"
    assert [issue.kind for issue in result.issues] == ["actual_value"]


def test_missing_expected_tag_is_an_error(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _para("<w:r><w:t>無控制項</w:t></w:r>"))

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is False
    assert result.rows[0].actual_count == 0
    assert result.rows[0].control_type is None
    assert [issue.kind for issue in result.issues] == ["missing"]


def test_duplicate_tags_without_shared_binding_are_count_errors(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is False
    assert result.rows[0].actual_count == 2
    assert result.rows[0].sync_status == "unsynced"
    assert [issue.kind for issue in result.issues] == ["count_mismatch"]


def test_duplicate_tags_with_shared_binding_report_synced(tmp_path: Path) -> None:
    binding = (
        "w:prefixMappings=\"xmlns:ns='urn:uavshield:project-fields:v1'\" "
        "w:xpath=\"/ns:fields/ns:field[@id='client.name']\" "
        'w:storeItemID="{11111111-1111-1111-1111-111111111111}"'
    )
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1, binding=binding))
        + _para(_sdt("客戶名稱", sdt_id=2, binding=binding)),
    )

    result = scan_declaration_template(docx, [text_field()])

    assert result.rows[0].actual_count == 2
    assert result.rows[0].sync_status == "synced"
    assert result.rows[0].status == "valid"
    assert result.valid is True


def test_word_style_placeholder_flag_in_sdtpr_is_empty(tmp_path: Path) -> None:
    """Real Word puts w:showingPlcHdr in w:sdtPr, not in w:sdtContent."""
    docx = write_docx(
        tmp_path / "template.docx",
        "<w:p><w:sdt><w:sdtPr>"
        '<w:id w:val="1"/><w:tag w:val="客戶名稱"/>'
        '<w:alias w:val="顯示名稱"/><w:text w:multiLine="0"/>'
        "<w:showingPlcHdr/>"
        "</w:sdtPr><w:sdtContent>"
        "<w:p><w:r><w:t>按一下或點選這裡以輸入文字。</w:t></w:r></w:p>"
        "</w:sdtContent></w:sdt></w:p>",
    )

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is True
    assert result.rows[0].text_status == "placeholder"
    assert result.rows[0].status == "valid"


def test_blank_and_empty_tags_are_issues(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱"))
        + _para(_sdt(None, sdt_id=2))
        + _para(_sdt("ignored", sdt_id=3, empty_tag=True)),
    )

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is False
    assert [issue.kind for issue in result.issues] == ["blank_tag"]
    assert result.issues[0].detail == {"count": "2"}
    assert result.rows[0].status == "valid"


def test_unknown_tag_is_an_issue(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱")) + _para(_sdt("UNKNOWN-TAG", sdt_id=2)),
    )

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is False
    assert result.issues[-1].kind == "unknown_tag"
    assert result.issues[-1].tag == "UNKNOWN-TAG"
    assert result.rows[0].status == "valid"


def test_title_never_participates_in_mapping(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("UNKNOWN-TAG", sdt_id=1, title="客戶名稱")),
    )

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is False
    assert result.rows[0].actual_count == 0
    kinds = [issue.kind for issue in result.issues]
    assert "missing" in kinds
    assert "unknown_tag" in kinds


def test_exact_tag_match_without_trim_or_case_folding(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱 ")) + _para(_sdt("客戶名稱", sdt_id=2)),
    )

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is False
    assert result.issues[-1].kind == "unknown_tag"
    assert result.issues[-1].tag == "客戶名稱 "


def test_historical_tag_reports_current_tag(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("新名稱", sdt_id=1)) + _para(_sdt("舊名稱", sdt_id=2)),
    )
    fields = [text_field(tag="新名稱", history=["舊名稱"])]

    result = scan_declaration_template(docx, fields)

    assert result.valid is False
    assert result.rows[0].status == "valid"
    historical = [issue for issue in result.issues if issue.kind == "historical_tag"]
    assert len(historical) == 1
    assert historical[0].tag == "舊名稱"
    assert historical[0].detail == {"current_tag": "新名稱", "count": "1"}


def test_repeated_unknown_tag_reports_count(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("UNKNOWN-X", sdt_id=1)) + _para(_sdt("UNKNOWN-X", sdt_id=2)),
    )

    result = scan_declaration_template(docx, [])

    assert result.valid is False
    assert result.rows == []
    unknown = [issue for issue in result.issues if issue.kind == "unknown_tag"]
    assert len(unknown) == 1
    assert unknown[0].tag == "UNKNOWN-X"
    assert unknown[0].detail == {"count": "2", "control_type": "plain_text"}


def test_unknown_tag_reports_date_control_type_for_candidates(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("UNKNOWN-D", control="date")))

    result = scan_declaration_template(docx, [])

    unknown = [issue for issue in result.issues if issue.kind == "unknown_tag"]
    assert len(unknown) == 1
    assert unknown[0].detail == {"count": "1", "control_type": "date"}


def test_unknown_tag_with_mixed_controls_reports_mixed_for_candidates(
    tmp_path: Path,
) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("UNKNOWN-M", sdt_id=1)) + _para(_sdt("UNKNOWN-M", sdt_id=2, control="date")),
    )

    result = scan_declaration_template(docx, [])

    unknown = [issue for issue in result.issues if issue.kind == "unknown_tag"]
    assert len(unknown) == 1
    assert unknown[0].detail == {"count": "2", "control_type": "mixed"}


def test_deactivated_field_tag_is_an_issue(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("舊欄位")))
    fields = [text_field(field_id="old.field", tag="舊欄位", is_active=False)]

    result = scan_declaration_template(docx, fields)

    assert result.valid is False
    assert result.rows == []
    assert [(issue.kind, issue.tag) for issue in result.issues] == [("deactivated_tag", "舊欄位")]


def test_tag_on_non_text_field_is_a_type_error(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("檢測時刻")))
    fields = [text_field(field_id="inspect.moment", tag="檢測時刻", field_type="datetime_hour")]

    result = scan_declaration_template(docx, fields)

    assert result.valid is False
    assert result.rows == []
    assert [issue.kind for issue in result.issues] == ["unsupported_field_type"]
    assert result.issues[0].detail == {"field_type": "datetime_hour", "count": "1"}


def test_tag_with_mismatched_control_type_is_a_type_error(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("檢測日期")))

    result = scan_declaration_template(
        docx, [text_field(field_id="inspect.date", tag="檢測日期", field_type="date")]
    )

    assert result.valid is False
    assert [(issue.kind, issue.tag) for issue in result.issues] == [("type_mismatch", "檢測日期")]


def test_unsupported_control_types_are_ignored(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("甲", control="rich"))
        + _para(_sdt("乙", sdt_id=2, control="checkbox"))
        + _para(_sdt("丙", sdt_id=3, control="date")),
    )
    fields = [
        text_field(field_id="f.a", tag="甲"),
        text_field(field_id="f.b", tag="乙"),
        text_field(field_id="f.c", tag="丙", field_type="date"),
    ]

    result = scan_declaration_template(docx, fields)

    assert result.valid is False
    kinds = [issue.kind for issue in result.issues]
    assert "unsupported_control_type" not in kinds
    assert kinds.count("missing") == 2
    by_tag = {row.tag: row for row in result.rows}
    assert by_tag["丙"].control_type == "date"
    assert by_tag["丙"].status == "valid"


def test_nested_controls_are_structural_errors(tmp_path: Path) -> None:
    inner = _sdt("內層", sdt_id=2)
    outer = (
        '<w:sdt><w:sdtPr><w:id w:val="10"/><w:tag w:val="外層"/>'
        '<w:text w:multiLine="0"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>外</w:t></w:r></w:p>'
        f"{inner}</w:sdtContent></w:sdt>"
    )
    docx = write_docx(tmp_path / "template.docx", _para(outer))
    fields = [
        text_field(field_id="f.outer", tag="外層"),
        text_field(field_id="f.inner", tag="內層"),
    ]

    result = scan_declaration_template(docx, fields)

    assert result.nested_detected is True
    assert result.valid is False
    assert any(issue.kind == "nested_control" for issue in result.issues)
    assert sha256_of(docx) == sha256_of(docx)


def test_textbox_and_header_controls_are_outside_contract(tmp_path: Path) -> None:
    textbox = (
        '<w:p><w:r><mc:AlternateContent xmlns:mc="'
        'http://schemas.openxmlformats.org/markup-compatibility/2006">'
        "<mc:Fallback><w:pict/></mc:Fallback></mc:AlternateContent></w:r></w:p>"
    )
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱")) + textbox,
        extra_parts={
            "word/header1.xml": (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                f'<w:hdr xmlns:w="{W_NS}">{_para(_sdt("頁首標籤", sdt_id=9))}</w:hdr>'
            ),
            "word/customXml/item1.xml": "<unmanaged><value>1</value></unmanaged>",
        },
    )
    before_hash = sha256_of(docx)

    result = scan_declaration_template(docx, [text_field()])

    assert result.valid is True
    assert result.rows[0].actual_count == 1
    assert sha256_of(docx) == before_hash


def test_malformed_packages_raise_parse_errors(tmp_path: Path) -> None:
    from uavshield.declaration_template.scanner import TemplateParseError

    not_zip = tmp_path / "template.docx"
    not_zip.write_bytes(b"not a zip file")
    try:
        scan_declaration_template(not_zip, [text_field()])
    except TemplateParseError:
        pass
    else:
        raise AssertionError("expected TemplateParseError for non-zip input")

    missing_part = tmp_path / "empty.docx"
    with zipfile.ZipFile(missing_part, "w") as archive:
        archive.writestr("[Content_Types].xml", CONTENT_TYPES)
    try:
        scan_declaration_template(missing_part, [text_field()])
    except TemplateParseError:
        pass
    else:
        raise AssertionError("expected TemplateParseError for missing document.xml")


# --- HTTP seam: selection persistence, DOCX picker, read-only scan ---


def _photo_group(group_id: str, slot_id: str) -> dict[str, Any]:
    return {
        "id": group_id,
        "display_name": group_id,
        "fields": [
            {
                "id": group_id,
                "display_name": group_id,
                "field_type": "photo_group",
                "requirement": "optional",
                "declaration_tag": None,
                "declaration_tag_history": [],
                "is_active": True,
                "photo_slots": [
                    {
                        "id": slot_id,
                        "display_name": slot_id,
                        "requirement": "optional",
                        "is_active": True,
                    }
                ],
            }
        ],
    }


def _catalog_payload(tag: str = "客戶名稱") -> dict[str, Any]:
    return {
        "groups": [
            {
                "id": "client",
                "display_name": "委託方",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": "客戶名稱",
                        "field_type": "single_line_text",
                        "requirement": "optional",
                        "declaration_tag": tag,
                        "declaration_tag_history": [],
                        "is_active": True,
                        "photo_slots": [],
                    }
                ],
            },
            _photo_group("uav.photos", "uav.front"),
            _photo_group("gcs.photos", "gcs.front"),
            _photo_group("environment.photos", "environment.overview"),
        ]
    }


def _client(tmp_path: Path, **kwargs: Any) -> TestClient:
    return TestClient(create_app(data_dir=tmp_path / "shared-data", **kwargs))


def test_selection_roundtrip_and_scan_valid_template(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert (
        client.put("/api/project-information/catalog", json=_catalog_payload()).status_code == 200
    )

    docx = write_docx(tmp_path / "template.docx", _para(_sdt("客戶名稱")))
    response = client.put("/api/declaration-template/selection", json={"path": str(docx)})
    assert response.status_code == 200
    assert response.json() == {"path": str(docx), "exists": True}

    selection = client.get("/api/declaration-template/selection")
    assert selection.status_code == 200
    assert selection.json() == {"path": str(docx), "exists": True}

    scan = client.post("/api/declaration-template/scan")
    assert scan.status_code == 200
    body = scan.json()
    assert body["path"] == str(docx)
    assert body["valid"] is True
    assert body["nested_detected"] is False
    assert body["issues"] == []
    assert len(body["rows"]) == 1
    assert body["rows"][0]["tag"] == "客戶名稱"
    assert body["rows"][0]["status"] == "valid"
    before = docx.read_bytes()
    client.post("/api/declaration-template/scan")
    assert docx.read_bytes() == before


def test_corrupt_selection_is_reported(tmp_path: Path) -> None:
    client = _client(tmp_path)
    selection_file = tmp_path / "shared-data" / "declaration-template" / "selection.json"
    selection_file.parent.mkdir(parents=True, exist_ok=True)
    selection_file.write_text("{not json", encoding="utf-8")

    response = client.get("/api/declaration-template/selection")

    assert response.status_code == 500
    assert response.json()["code"] == "template_selection_corrupt"


def test_selection_rejects_non_docx_and_missing_files(tmp_path: Path) -> None:
    client = _client(tmp_path)

    notes = tmp_path / "notes.txt"
    notes.write_text("hello", encoding="utf-8")
    rejected = client.put("/api/declaration-template/selection", json={"path": str(notes)})
    assert rejected.status_code == 422
    assert rejected.json()["code"] == "template_invalid"

    missing = client.put(
        "/api/declaration-template/selection",
        json={"path": str(tmp_path / "gone.docx")},
    )
    assert missing.status_code == 404
    assert missing.json()["code"] == "template_not_found"


def test_scan_without_selection_is_not_found(tmp_path: Path) -> None:
    client = _client(tmp_path)

    scan = client.post("/api/declaration-template/scan")
    assert scan.status_code == 404
    assert scan.json()["code"] == "template_not_selected"


def test_scan_reports_moved_file_and_unreadable_document(tmp_path: Path) -> None:
    client = _client(tmp_path)
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("客戶名稱")))
    assert (
        client.put("/api/declaration-template/selection", json={"path": str(docx)}).status_code
        == 200
    )

    docx.unlink()
    moved = client.get("/api/declaration-template/selection")
    assert moved.json() == {"path": str(docx), "exists": False}
    scan = client.post("/api/declaration-template/scan")
    assert scan.status_code == 404
    assert scan.json()["code"] == "template_not_found"

    broken = tmp_path / "broken.docx"
    broken.write_bytes(b"not a zip file")
    assert (
        client.put("/api/declaration-template/selection", json={"path": str(broken)}).status_code
        == 200
    )
    unreadable = client.post("/api/declaration-template/scan")
    assert unreadable.status_code == 422
    assert unreadable.json()["code"] == "template_unreadable"


def test_scan_reports_template_issues_without_modifying_file(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert (
        client.put("/api/project-information/catalog", json=_catalog_payload()).status_code == 200
    )
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱")) + _para(_sdt("UNKNOWN-TAG", sdt_id=2)),
    )
    assert (
        client.put("/api/declaration-template/selection", json={"path": str(docx)}).status_code
        == 200
    )
    before_hash = sha256_of(docx)

    scan = client.post("/api/declaration-template/scan")

    assert scan.status_code == 200
    body = scan.json()
    assert body["valid"] is False
    assert body["issues"][-1]["kind"] == "unknown_tag"
    assert sha256_of(docx) == before_hash


def test_docx_picker_returns_selected_path(tmp_path: Path) -> None:
    target = write_docx(tmp_path / "picked.docx", _para("<w:r><w:t>x</w:t></w:r>"))
    client = _client(
        tmp_path,
        docx_dialog_runner=lambda: {"status": "selected", "path": str(target)},
    )

    response = client.post("/api/picker/docx")

    assert response.status_code == 200
    assert response.json()["status"] == "selected"
    assert Path(response.json()["path"]).resolve() == target.resolve()


def test_docx_picker_returns_canceled(tmp_path: Path) -> None:
    client = _client(tmp_path, docx_dialog_runner=lambda: {"status": "canceled", "path": None})

    response = client.post("/api/picker/docx")

    assert response.status_code == 200
    assert response.json() == {"status": "canceled", "path": None}


def test_docx_picker_rejects_non_docx_and_reports_busy(tmp_path: Path) -> None:
    import threading
    import time

    notes = tmp_path / "notes.txt"
    notes.write_text("hello", encoding="utf-8")
    client = _client(
        tmp_path, docx_dialog_runner=lambda: {"status": "selected", "path": str(notes)}
    )
    rejected = client.post("/api/picker/docx")
    assert rejected.status_code == 422
    assert rejected.json()["code"] == "picker_invalid_selection"

    entered = threading.Event()
    release = threading.Event()

    def blocking_runner() -> dict[str, str | None]:
        entered.set()
        assert release.wait(timeout=10)
        return {"status": "canceled", "path": None}

    busy_client = _client(tmp_path, docx_dialog_runner=blocking_runner)
    thread = threading.Thread(target=lambda: busy_client.post("/api/picker/docx"), daemon=True)
    thread.start()
    assert entered.wait(timeout=10)
    time.sleep(0.2)

    busy = busy_client.post("/api/picker/folder")

    assert busy.status_code == 409
    assert busy.json()["code"] == "picker_busy"
    release.set()
    thread.join(timeout=10)
