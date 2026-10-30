"""Tests for self-declaration template XML sync and approval (ticket 15)."""

import hashlib
import zipfile
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from lxml import etree

from uavshield.declaration_template.scanner import CatalogFieldView
from uavshield.declaration_template.sync import (
    SYSTEM_NS,
    SyncConflictError,
    apply_sync_plan,
    build_sync_plan,
    controls_have_deletion_lock,
    unlock_template_for_edit,
    xpath_for_field,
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
    placeholder: bool = True,
    value: str = "",
    binding: str | None = None,
    lock: bool = False,
) -> str:
    tag_xml = "" if tag is None else f'<w:tag w:val="{tag}"/>'
    binding_xml = f"<w:dataBinding {binding}/>" if binding is not None else ""
    lock_xml = '<w:lock w:val="sdtLocked"/>' if lock else ""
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
        '<w:alias w:val="顯示名稱"/>'
        f'<w:text w:multiLine="0"/>{binding_xml}{lock_xml}'
        "</w:sdtPr>"
        f"{content}</w:sdt>"
    )


def _para(inner: str) -> str:
    return f"<w:p>{inner}</w:p>"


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
) -> CatalogFieldView:
    return CatalogFieldView(
        field_id=field_id,
        display_name="測試欄位",
        field_type=field_type,
        is_active=is_active,
        current_tag=tag,
        history_tags=[],
    )


def sha256_of(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_part(path: Path, name: str) -> bytes:
    with zipfile.ZipFile(path) as archive:
        return archive.read(name)


def part_names(path: Path) -> list[str]:
    with zipfile.ZipFile(path) as archive:
        return archive.namelist()


# --- Sync plan: fixed namespace, field-ID XPath, shared storeItemID ---


def test_plan_reports_single_control_as_nothing_to_do(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("客戶名稱")))

    plan = build_sync_plan(docx, [text_field()])

    assert plan.entries == []
    assert plan.can_apply is True
    assert plan.conflict_tags == []


def test_plan_links_repeated_tag_with_fixed_namespace_and_field_xpath(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )

    plan = build_sync_plan(docx, [text_field()])

    assert plan.can_apply is True
    assert len(plan.entries) == 1
    entry = plan.entries[0]
    assert entry.tag == "客戶名稱"
    assert entry.field_id == "client.name"
    assert entry.control_count == 2
    assert entry.already_synced is False
    assert entry.has_conflict is False
    assert SYSTEM_NS in entry.store_item_id or entry.store_item_id.startswith("{")
    assert entry.xpath == xpath_for_field("client.name")
    assert "client.name" in entry.xpath
    assert "客戶名稱" not in entry.xpath


def test_plan_is_read_only(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )
    before = sha256_of(docx)

    build_sync_plan(docx, [text_field()])

    assert sha256_of(docx) == before


def test_plan_reports_conflicting_values_without_choosing(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1, placeholder=False, value="甲公司"))
        + _para(_sdt("客戶名稱", sdt_id=2, placeholder=False, value="乙公司")),
    )

    plan = build_sync_plan(docx, [text_field()])

    assert plan.can_apply is False
    assert plan.conflict_tags == ["客戶名稱"]
    assert plan.entries[0].has_conflict is True
    assert sorted(plan.entries[0].conflict_values) == ["乙公司", "甲公司"]


def test_apply_conflict_leaves_file_untouched(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1, placeholder=False, value="甲公司"))
        + _para(_sdt("客戶名稱", sdt_id=2, placeholder=False, value="乙公司")),
    )
    before = sha256_of(docx)

    try:
        apply_sync_plan(docx, [text_field()])
    except SyncConflictError as error:
        assert error.conflicts == {"客戶名稱": ["乙公司", "甲公司"]}
    else:
        raise AssertionError("expected SyncConflictError")

    assert sha256_of(docx) == before


# --- Apply: targeted edits, preservation, idempotency ---


def test_apply_binds_duplicates_and_locks_with_system_xml(tmp_path: Path) -> None:
    unmanaged = "<unmanaged><value>1</value></unmanaged>"
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
        extra_parts={
            "word/header1.xml": "header",
            "customXml/item9.xml": unmanaged,
        },
    )

    applied = apply_sync_plan(docx, [text_field()])

    assert applied.bound_tags == ["客戶名稱"]
    document = read_part(docx, "word/document.xml").decode("utf-8")
    root: Any = etree.fromstring(read_part(docx, "word/document.xml"))
    ns = {"w": W_NS}
    found: Any = root.xpath(".//w:sdt/w:sdtPr/w:dataBinding", namespaces=ns)
    bindings: list[tuple[Any, Any, Any]] = [
        (
            node.get(f"{{{W_NS}}}storeItemID"),
            node.get(f"{{{W_NS}}}xpath"),
            node.get(f"{{{W_NS}}}prefixMappings"),
        )
        for node in found
    ]
    assert len(bindings) == 2
    assert bindings[0] == bindings[1]
    store_item_id, xpath, prefix = bindings[0]
    assert store_item_id == applied.store_item_id
    assert xpath == xpath_for_field("client.name")
    assert SYSTEM_NS in (prefix or "")
    assert document.count('w:val="sdtLocked"') == 2
    # System Custom XML part exists with the field node.
    names = part_names(docx)
    system_items = [
        name
        for name in names
        if name.startswith("customXml/item") and "Props" not in name and "_rels" not in name
    ]
    assert len(system_items) == 2  # system item + unmanaged item9
    # Unknown parts and unmanaged Custom XML are preserved byte-for-byte.
    assert read_part(docx, "word/header1.xml") == b"header"
    assert read_part(docx, "customXml/item9.xml") == unmanaged.encode("utf-8")
    assert controls_have_deletion_lock(docx, [text_field()]) is True


def test_apply_is_idempotent(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )

    first = apply_sync_plan(docx, [text_field()])
    after_first = sha256_of(docx)
    second = apply_sync_plan(docx, [text_field()])

    assert sha256_of(docx) == after_first
    assert second.store_item_id == first.store_item_id
    assert second.created_parts == []


def test_apply_locks_single_controls_but_creates_no_binding(tmp_path: Path) -> None:
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("客戶名稱")))

    applied = apply_sync_plan(docx, [text_field()])

    assert applied.bound_tags == []
    root: Any = etree.fromstring(read_part(docx, "word/document.xml"))
    binding_count: Any = root.xpath("count(//w:sdt/w:sdtPr/w:dataBinding)", namespaces={"w": W_NS})
    assert binding_count == 0
    assert controls_have_deletion_lock(docx, [text_field()]) is True


def test_apply_preserves_unknown_tag_bindings(tmp_path: Path) -> None:
    external_binding = (
        "w:prefixMappings=\"xmlns:ext='urn:external:v1'\" "
        'w:xpath="/ext:root[1]" '
        'w:storeItemID="{AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA}"'
    )
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1))
        + _para(_sdt("客戶名稱", sdt_id=2))
        + _para(_sdt("UNKNOWN", sdt_id=3, binding=external_binding)),
    )

    apply_sync_plan(docx, [text_field()])

    root: Any = etree.fromstring(read_part(docx, "word/document.xml"))
    unknown: Any = root.xpath(
        ".//w:sdt[w:sdtPr/w:tag[@w:val='UNKNOWN']]/w:sdtPr/w:dataBinding",
        namespaces={"w": W_NS},
    )
    assert len(unknown) == 1
    unknown_store_id: Any = unknown[0].get(f"{{{W_NS}}}storeItemID")
    assert unknown_store_id == "{AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA}"


def test_unlock_removes_deletion_locks_but_keeps_bindings(tmp_path: Path) -> None:
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1, lock=True)) + _para(_sdt("客戶名稱", sdt_id=2, lock=True)),
    )

    unlocked = unlock_template_for_edit(docx, [text_field()])

    assert unlocked.unlocked_count == 2
    root: Any = etree.fromstring(read_part(docx, "word/document.xml"))
    lock_count: Any = root.xpath("count(//w:sdt/w:sdtPr/w:lock)", namespaces={"w": W_NS})
    assert lock_count == 0
    assert controls_have_deletion_lock(docx, [text_field()]) is False


# --- HTTP seam: sync-plan/apply/unlock/approval/approve ---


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


def _catalog_payload(
    tag: str = "客戶名稱",
    *,
    requirement: str = "optional",
    display_name: str = "客戶名稱",
    field_type: str = "single_line_text",
    is_active: bool = True,
) -> dict[str, Any]:
    return {
        "groups": [
            {
                "id": "client",
                "display_name": "委託方",
                "fields": [
                    {
                        "id": "client.name",
                        "display_name": display_name,
                        "field_type": field_type,
                        "requirement": requirement,
                        "declaration_tag": tag,
                        "declaration_tag_history": [],
                        "is_active": is_active,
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


def _select(client: TestClient, docx: Path) -> None:
    response = client.put("/api/declaration-template/selection", json={"path": str(docx)})
    assert response.status_code == 200


def test_sync_plan_and_apply_through_api(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert (
        client.put("/api/project-information/catalog", json=_catalog_payload()).status_code == 200
    )
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )
    _select(client, docx)

    plan = client.post("/api/declaration-template/sync-plan")
    assert plan.status_code == 200
    assert plan.json()["can_apply"] is True
    assert plan.json()["entries"][0]["xpath"] == xpath_for_field("client.name")

    applied = client.post("/api/declaration-template/sync-apply")
    assert applied.status_code == 200
    assert applied.json()["bound_tags"] == ["客戶名稱"]

    scan = client.post("/api/declaration-template/scan")
    assert scan.json()["rows"][0]["sync_status"] == "synced"
    assert scan.json()["valid"] is True


def test_sync_conflict_returns_409_and_leaves_file_untouched(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert (
        client.put("/api/project-information/catalog", json=_catalog_payload()).status_code == 200
    )
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1, placeholder=False, value="甲公司"))
        + _para(_sdt("客戶名稱", sdt_id=2, placeholder=False, value="乙公司")),
    )
    _select(client, docx)
    before = sha256_of(docx)

    response = client.post("/api/declaration-template/sync-apply")

    assert response.status_code == 409
    assert response.json()["code"] == "template_sync_conflict"
    assert sha256_of(docx) == before


def test_approve_requires_fully_valid_template(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert (
        client.put("/api/project-information/catalog", json=_catalog_payload()).status_code == 200
    )
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱")) + _para(_sdt("UNKNOWN-TAG", sdt_id=2)),
    )
    _select(client, docx)

    response = client.post("/api/declaration-template/approve")

    assert response.status_code == 422
    assert response.json()["code"] == "template_not_approved"


def test_approve_saves_baseline_and_catalog_change_marks_needs_update(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert (
        client.put("/api/project-information/catalog", json=_catalog_payload()).status_code == 200
    )
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )
    _select(client, docx)
    assert client.post("/api/declaration-template/sync-apply").status_code == 200

    approved = client.post("/api/declaration-template/approve")

    assert approved.status_code == 200
    body = approved.json()
    assert body["approved"] is True
    assert body["needs_update"] is False
    assert body["approved_path"] == str(docx)
    assert body["baseline_fields"] == [{"field_id": "client.name", "tag": "客戶名稱"}]

    status = client.get("/api/declaration-template/approval")
    assert status.json()["needs_update"] is False

    changed = _catalog_payload(tag="客戶別名")
    assert client.put("/api/project-information/catalog", json=changed).status_code == 200

    stale = client.get("/api/declaration-template/approval")
    assert stale.json()["approved"] is True
    assert stale.json()["needs_update"] is True


def test_catalog_attribute_changes_mark_needs_update(tmp_path: Path) -> None:
    """Approval fingerprint covers requirement/display name/type/active (spec 80).

    baseline_fields stays minimal for display, but catalog_hash must change when
    any directory attribute changes so that the approved template is marked as
    needing update.
    """

    cases = [
        _catalog_payload(requirement="required_on_create"),
        _catalog_payload(display_name="客戶全名"),
        _catalog_payload(field_type="multi_line_text"),
        _catalog_payload(is_active=False),
    ]
    for index, payload in enumerate(cases):
        # Use an isolated data dir per case so hashes do not leak across runs.
        case_dir = tmp_path / f"case-{index}"
        case_dir.mkdir(exist_ok=True)
        client = _client(case_dir)
        assert (
            client.put("/api/project-information/catalog", json=_catalog_payload()).status_code
            == 200
        )
        docx = write_docx(
            case_dir / "template.docx",
            _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
        )
        _select(client, docx)
        assert client.post("/api/declaration-template/sync-apply").status_code == 200
        approved = client.post("/api/declaration-template/approve")
        assert approved.status_code == 200
        # Baseline stays minimal for backward compatibility.
        assert approved.json()["baseline_fields"] == [
            {"field_id": "client.name", "tag": "客戶名稱"}
        ]
        assert client.put("/api/project-information/catalog", json=payload).status_code == 200
        stale = client.get("/api/declaration-template/approval")
        assert stale.json()["approved"] is True
        assert stale.json()["needs_update"] is True


def test_approval_reports_missing_file_but_retains_path(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert (
        client.put("/api/project-information/catalog", json=_catalog_payload()).status_code == 200
    )
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("客戶名稱")))
    _select(client, docx)
    assert client.post("/api/declaration-template/approve").status_code == 200

    docx.unlink()

    status = client.get("/api/declaration-template/approval")
    body = status.json()
    assert body["approved"] is True
    assert body["approved_path"] == str(docx)
    assert body["approved_exists"] is False
    assert body["selection_exists"] is False

    scan = client.post("/api/declaration-template/scan")
    assert scan.status_code == 404
    assert scan.json()["code"] == "template_not_found"


def test_unlock_enters_edit_mode_through_api(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert (
        client.put("/api/project-information/catalog", json=_catalog_payload()).status_code == 200
    )
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("客戶名稱")))
    _select(client, docx)
    assert client.post("/api/declaration-template/sync-apply").status_code == 200
    assert controls_have_deletion_lock(docx, [text_field()]) is True

    unlocked = client.post("/api/declaration-template/unlock")

    assert unlocked.status_code == 200
    assert unlocked.json()["unlocked_count"] == 1
    assert controls_have_deletion_lock(docx, [text_field()]) is False


def test_disconnect_removes_system_binding_but_keeps_tag_and_text(tmp_path: Path) -> None:
    from uavshield.declaration_template.sync import apply_sync_plan, disconnect_sync_tag

    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1, placeholder=False, value="同值"))
        + _para(_sdt("客戶名稱", sdt_id=2, placeholder=False, value="同值")),
    )
    apply_sync_plan(docx, [text_field()])

    result = disconnect_sync_tag(docx, [text_field()], "客戶名稱")

    assert result.disconnected_count == 2
    root: Any = etree.fromstring(read_part(docx, "word/document.xml"))
    ns = {"w": W_NS}
    bindings: Any = root.xpath("//w:sdt/w:sdtPr/w:dataBinding", namespaces=ns)
    assert len(bindings) == 0
    tags: Any = root.xpath("//w:sdt/w:sdtPr/w:tag[@w:val='客戶名稱']", namespaces=ns)
    assert len(tags) == 2
    document_text = read_part(docx, "word/document.xml").decode("utf-8")
    assert document_text.count("同值") == 2


def test_disconnect_preserves_foreign_binding_and_unknown_parts(tmp_path: Path) -> None:
    from uavshield.declaration_template.sync import apply_sync_plan, disconnect_sync_tag

    foreign_binding = (
        "w:prefixMappings=\"xmlns:ext='urn:external:v1'\" "
        'w:xpath="/ext:root[1]" '
        'w:storeItemID="{AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA}"'
    )
    unmanaged = "<unmanaged><value>1</value></unmanaged>"
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1))
        + _para(_sdt("客戶名稱", sdt_id=2))
        + _para(_sdt("UNKNOWN", sdt_id=3, binding=foreign_binding)),
        extra_parts={
            "word/header1.xml": "header",
            "customXml/item9.xml": unmanaged,
        },
    )
    apply_sync_plan(docx, [text_field()])

    result = disconnect_sync_tag(docx, [text_field()], "客戶名稱")

    assert result.disconnected_count == 2
    root: Any = etree.fromstring(read_part(docx, "word/document.xml"))
    unknown: Any = root.xpath(
        ".//w:sdt[w:sdtPr/w:tag[@w:val='UNKNOWN']]/w:sdtPr/w:dataBinding",
        namespaces={"w": W_NS},
    )
    assert len(unknown) == 1
    assert unknown[0].get(f"{{{W_NS}}}storeItemID") == "{AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA}"
    assert read_part(docx, "word/header1.xml") == b"header"
    assert read_part(docx, "customXml/item9.xml") == unmanaged.encode("utf-8")


def test_disconnect_keeps_same_tag_foreign_binding(tmp_path: Path) -> None:
    from lxml import etree as _etree

    from uavshield.declaration_template.sync import apply_sync_plan, disconnect_sync_tag

    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )
    applied = apply_sync_plan(docx, [text_field()])
    # Rewrite one control binding to a foreign storeItemID.
    with zipfile.ZipFile(docx) as archive:
        parts = {info.filename: archive.read(info.filename) for info in archive.infolist()}
    root: Any = _etree.fromstring(parts["word/document.xml"])
    first_binding: Any = root.xpath("(.//w:sdt/w:sdtPr/w:dataBinding)[1]", namespaces={"w": W_NS})[
        0
    ]
    first_binding.set(f"{{{W_NS}}}storeItemID", "{BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB}")
    parts["word/document.xml"] = _etree.tostring(
        root, xml_declaration=True, encoding="UTF-8", standalone=True
    )
    with zipfile.ZipFile(docx, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, payload in parts.items():
            archive.writestr(name, payload)
    before_system = applied.store_item_id

    result = disconnect_sync_tag(docx, [text_field()], "客戶名稱")

    assert result.disconnected_count == 1
    after: Any = _etree.fromstring(read_part(docx, "word/document.xml"))
    remaining: Any = after.xpath("//w:sdt/w:sdtPr/w:dataBinding", namespaces={"w": W_NS})
    assert len(remaining) == 1
    assert remaining[0].get(f"{{{W_NS}}}storeItemID") == "{BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB}"
    assert before_system != "{BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB}"


def test_disconnect_unknown_tag_is_idempotent_success(tmp_path: Path) -> None:
    from uavshield.declaration_template.sync import apply_sync_plan, disconnect_sync_tag

    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )
    apply_sync_plan(docx, [text_field()])
    before = sha256_of(docx)

    result = disconnect_sync_tag(docx, [text_field()], "不存在TAG")

    assert result.disconnected_count == 0
    assert sha256_of(docx) == before


def test_disconnect_is_idempotent(tmp_path: Path) -> None:
    from uavshield.declaration_template.sync import apply_sync_plan, disconnect_sync_tag

    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )
    apply_sync_plan(docx, [text_field()])

    first = disconnect_sync_tag(docx, [text_field()], "客戶名稱")
    after_first = sha256_of(docx)
    second = disconnect_sync_tag(docx, [text_field()], "客戶名稱")

    assert first.disconnected_count == 2
    assert second.disconnected_count == 0
    assert sha256_of(docx) == after_first


def test_disconnect_then_rescan_is_unsynced_and_blocks_approve(tmp_path: Path) -> None:
    from uavshield.declaration_template.scanner import scan_declaration_template
    from uavshield.declaration_template.sync import apply_sync_plan, disconnect_sync_tag

    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )
    apply_sync_plan(docx, [text_field()])
    assert scan_declaration_template(docx, [text_field()]).valid is True

    disconnect_sync_tag(docx, [text_field()], "客戶名稱")

    result = scan_declaration_template(docx, [text_field()])
    assert result.valid is False
    assert result.rows[0].sync_status == "unsynced"
    assert result.rows[0].status == "error"
    assert any(
        issue.kind == "count_mismatch" and issue.tag == "客戶名稱" for issue in result.issues
    )


def test_disconnect_write_failure_leaves_file_untouched(tmp_path: Path, monkeypatch: Any) -> None:
    from uavshield.declaration_template import sync as sync_module
    from uavshield.declaration_template.sync import apply_sync_plan, disconnect_sync_tag

    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )
    apply_sync_plan(docx, [text_field()])
    before = sha256_of(docx)

    def _boom(*args: Any, **kwargs: Any) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(sync_module.os, "replace", _boom)
    try:
        disconnect_sync_tag(docx, [text_field()], "客戶名稱")
    except OSError:
        pass
    else:
        raise AssertionError("expected OSError")

    assert sha256_of(docx) == before
    leftovers = [p for p in tmp_path.iterdir() if p.suffix == ".tmp"]
    assert leftovers == []


def test_disconnected_duplicate_preview_conflict_requires_choice(tmp_path: Path) -> None:
    from uavshield.declaration_template.sync import apply_sync_plan, disconnect_sync_tag
    from uavshield.projects.declarations import preview_customer_declaration

    template = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )
    apply_sync_plan(template, [text_field()])
    disconnect_sync_tag(template, [text_field()], "客戶名稱")

    # Customer edits the two controls independently after disconnect.
    customer = write_docx(
        tmp_path / "customer.docx",
        _para(_sdt("客戶名稱", sdt_id=1, placeholder=False, value="甲公司"))
        + _para(_sdt("客戶名稱", sdt_id=2, placeholder=False, value="乙公司")),
    )

    result = preview_customer_declaration(customer, [text_field()], {})

    assert len(result.changes) == 1
    change = result.changes[0]
    assert change.has_conflict is True
    assert sorted(change.conflict_values) == ["乙公司", "甲公司"]
    assert change.document_value is None

    # Blank controls are still ignored and never clear values.
    blank = write_docx(
        tmp_path / "blank.docx",
        _para(_sdt("客戶名稱", sdt_id=1, placeholder=True))
        + _para(_sdt("客戶名稱", sdt_id=2, placeholder=True)),
    )
    blank_result = preview_customer_declaration(blank, [text_field()], {"client.name": "甲公司"})
    assert blank_result.changes == []


def test_sync_disconnect_through_api(tmp_path: Path) -> None:
    client = _client(tmp_path)
    assert (
        client.put("/api/project-information/catalog", json=_catalog_payload()).status_code == 200
    )
    docx = write_docx(
        tmp_path / "template.docx",
        _para(_sdt("客戶名稱", sdt_id=1)) + _para(_sdt("客戶名稱", sdt_id=2)),
    )
    _select(client, docx)
    assert client.post("/api/declaration-template/sync-apply").status_code == 200
    assert client.post("/api/declaration-template/scan").json()["valid"] is True

    response = client.post("/api/declaration-template/sync-disconnect", json={"tag": "客戶名稱"})

    assert response.status_code == 200
    assert response.json()["disconnected_count"] == 2
    scan = client.post("/api/declaration-template/scan")
    assert scan.json()["valid"] is False
    assert scan.json()["rows"][0]["sync_status"] == "unsynced"

    # Unknown tag is idempotent success.
    unknown = client.post("/api/declaration-template/sync-disconnect", json={"tag": "不存在"})
    assert unknown.status_code == 200
    assert unknown.json()["disconnected_count"] == 0


def _raise_locked(path: Path, fields: list[Any]) -> None:
    raise PermissionError(13, "Permission denied")


def test_locked_file_reports_close_word_hint_through_api(tmp_path: Path, monkeypatch: Any) -> None:
    client = _client(tmp_path)
    assert (
        client.put("/api/project-information/catalog", json=_catalog_payload()).status_code == 200
    )
    docx = write_docx(tmp_path / "template.docx", _para(_sdt("客戶名稱")))
    _select(client, docx)

    monkeypatch.setattr(
        "uavshield.declaration_template.service.unlock_template_for_edit", _raise_locked
    )
    unlocked = client.post("/api/declaration-template/unlock")
    assert unlocked.status_code == 409
    assert unlocked.json()["code"] == "template_locked"
    assert unlocked.json()["message_key"] == "errors.declarationTemplate.locked"

    monkeypatch.setattr("uavshield.declaration_template.service.apply_sync_plan", _raise_locked)
    applied = client.post("/api/declaration-template/sync-apply")
    assert applied.status_code == 409
    assert applied.json()["code"] == "template_locked"
