"""XML synchronization plan generation and targeted package application.

Covers the third and fourth OOXML responsibilities for the self-declaration
template: synchronization-plan generation and targeted package application.
Read-only scan/validation lives in ``scanner.py``.

Contract (proven by the 2026-10-28 Word round-trip spike):

- System Custom XML uses the fixed namespace
  ``urn:uavshield:project-fields:v1``. XPath identities use immutable project
  information field IDs, never the mutable Word Tag.
- Every supported plain-text or date-picker control for one Tag shares one ``storeItemID``
  and one Custom XML field node. The XPath points at that field ID.
- Repeated controls holding conflicting non-placeholder values stop the
  whole synchronization; the system never picks a value.
- Application only adds or rewrites system-owned parts (the system Custom
  XML item, its props, its rels entry, the document rel, and target
  ``w:sdt`` elements). Unknown parts, unsupported controls, unknown
  controls, and unmanaged Custom XML are preserved byte-for-byte, and
  repeated application is idempotent.
"""

from __future__ import annotations

import os
import tempfile
import uuid
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

from lxml import etree

from uavshield.declaration_template.scanner import (
    W14_NS,
    W_NS,
    CatalogFieldView,
)

SYSTEM_NS = "urn:uavshield:project-fields:v1"
SYSTEM_PREFIX = "ns"
PREFIX_MAPPINGS = f"xmlns:{SYSTEM_PREFIX}='{SYSTEM_NS}'"

DOCUMENT_PART = "word/document.xml"
DOCUMENT_RELS_PART = "word/_rels/document.xml.rels"
CONTENT_TYPES_PART = "[Content_Types].xml"

_PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
_CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types"
_DS_NS = "http://schemas.openxmlformats.org/officeDocument/2006/customXml"
_CUSTOM_XML_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml"
_CUSTOM_XML_PROPS_REL = (
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps"
)
_CUSTOM_XML_PROPS_CT = "application/vnd.openxmlformats-officedocument.customXmlProperties+xml"

_NS = {"w": W_NS, "w14": W14_NS}
_R = f"{{{_PKG_REL_NS}}}"
_C = f"{{{_CT_NS}}}"
_D = f"{{{_DS_NS}}}"
_W = f"{{{W_NS}}}"


class SyncPackageError(Exception):
    """Raised when the DOCX package cannot be read or rewritten."""


class SyncConflictError(Exception):
    """Raised when repeated controls hold conflicting actual values."""

    def __init__(self, conflicts: dict[str, list[str]]) -> None:
        super().__init__(f"conflicting repeated values: {conflicts}")
        self.conflicts = conflicts


def xpath_for_field(field_id: str) -> str:
    """Return the immutable field-ID XPath for one catalog field."""
    return f"/{SYSTEM_PREFIX}:fields/{SYSTEM_PREFIX}:field[@id='{field_id}']"


def default_store_item_id() -> str:
    """Return the deterministic store item ID for newly created system XML."""
    return "{" + str(uuid.uuid5(uuid.NAMESPACE_URL, SYSTEM_NS)).upper() + "}"


@dataclass(frozen=True, slots=True)
class SyncPlanEntry:
    tag: str
    field_id: str
    control_count: int
    store_item_id: str
    xpath: str
    already_synced: bool
    has_conflict: bool
    conflict_values: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class SyncPlanResult:
    entries: list[SyncPlanEntry]
    can_apply: bool
    conflict_tags: list[str]


@dataclass(frozen=True, slots=True)
class SyncApplyResult:
    bound_tags: list[str]
    store_item_id: str
    created_parts: list[str]


@dataclass(frozen=True, slots=True)
class UnlockResult:
    unlocked_count: int


@dataclass(frozen=True, slots=True)
class SyncDisconnectResult:
    tag: str
    disconnected_count: int


@dataclass(slots=True)
class _Target:
    element: Any
    sdt_pr: Any | None
    tag: str
    field_id: str
    is_placeholder: bool
    value: str
    binding: tuple[str | None, str | None] | None


def _read_package(path: Path) -> tuple[dict[str, bytes], dict[str, zipfile.ZipInfo], list[str]]:
    try:
        with zipfile.ZipFile(path) as archive:
            order = [info.filename for info in archive.infolist()]
            infos = {info.filename: info for info in archive.infolist()}
            parts = {name: archive.read(name) for name in order}
    except PermissionError:
        raise
    except zipfile.BadZipFile as error:
        raise SyncPackageError("not a readable docx package") from error
    except OSError as error:
        raise SyncPackageError(str(error)) from error
    if DOCUMENT_PART not in parts:
        raise SyncPackageError(f"missing {DOCUMENT_PART}")
    return parts, infos, order


def _parse_xml(payload: bytes, *, what: str) -> Any:
    try:
        return etree.fromstring(payload)
    except etree.XMLSyntaxError as error:
        raise SyncPackageError(f"malformed {what}") from error


def _in_textbox(sdt: Any) -> bool:
    node = sdt.getparent()
    while node is not None:
        if isinstance(node.tag, str) and node.tag == f"{_W}txbxContent":
            return True
        node = node.getparent()
    return False


def _is_nested(sdt: Any) -> bool:
    node = sdt.getparent()
    while node is not None:
        if isinstance(node.tag, str) and node.tag == f"{_W}sdt":
            return True
        node = node.getparent()
    return False


def _control_type(sdt_pr: Any | None) -> str:
    if sdt_pr is None:
        return "rich_text"
    for child in sdt_pr:
        if not isinstance(child.tag, str):
            continue
        namespace, _, local = (
            child.tag[1:].partition("}") if child.tag.startswith("{") else ("", "", child.tag)
        )
        if namespace == W_NS:
            if local == "text":
                return "plain_text"
            if local == "richText":
                return "rich_text"
            if local == "picture":
                return "picture"
            if local == "comboBox":
                return "combo_box"
            if local == "dropDownList":
                return "drop_down"
            if local == "date":
                return "date"
            if local == "docPartList":
                return "doc_part_list"
        if namespace == W14_NS and local == "checkbox":
            return "checkbox"
    return "rich_text"


def _content_of(sdt: Any) -> tuple[bool, str]:
    """Return (is_placeholder, visible_value) for one content control."""
    content = sdt.find("w:sdtContent", namespaces=_NS)
    if content is None:
        return False, ""
    placeholder = sdt.find("w:sdtPr/w:showingPlcHdr", namespaces=_NS) is not None
    if placeholder:
        return True, ""
    nested = set(content.findall(".//w:sdt", namespaces=_NS))
    texts: list[str] = []
    for text_node in content.findall(".//w:t", namespaces=_NS):
        node = text_node.getparent()
        inside = False
        while node is not None and node is not content:
            if node in nested:
                inside = True
                break
            node = node.getparent()
        if not inside:
            texts.append(text_node.text or "")
    return False, "".join(texts).strip()


def _binding_of(sdt_pr: Any | None) -> tuple[str | None, str | None] | None:
    if sdt_pr is None:
        return None
    binding = sdt_pr.find("w:dataBinding", namespaces=_NS)
    if binding is None:
        return None
    store_item_id: Any = binding.get(f"{_W}storeItemID")
    xpath: Any = binding.get(f"{_W}xpath")
    if not isinstance(store_item_id, str) or not isinstance(xpath, str):
        return None
    return (store_item_id, xpath)


def _active_text_fields(fields: list[CatalogFieldView]) -> dict[str, CatalogFieldView]:
    mapping: dict[str, CatalogFieldView] = {}
    for view in fields:
        tag = view.current_tag
        if (
            view.is_active
            and view.field_type in ("single_line_text", "multi_line_text", "date")
            and tag is not None
            and tag != ""
        ):
            mapping[tag] = view
    return mapping


def _collect_targets(root: Any, by_tag: dict[str, CatalogFieldView]) -> dict[str, list[_Target]]:
    body = root.find("w:body", namespaces=_NS)
    found: Any = body.findall(".//w:sdt", namespaces=_NS) if body is not None else []
    grouped: dict[str, list[_Target]] = {}
    for sdt in found:
        if _in_textbox(sdt) or _is_nested(sdt):
            continue
        sdt_pr = sdt.find("w:sdtPr", namespaces=_NS)
        tag_element = sdt_pr.find("w:tag", namespaces=_NS) if sdt_pr is not None else None
        raw: Any = tag_element.get(f"{_W}val") if tag_element is not None else None
        if not isinstance(raw, str) or raw == "":
            continue
        view = by_tag.get(raw)
        if view is None:
            continue
        if _control_type(sdt_pr) not in ("plain_text", "date"):
            continue
        is_placeholder, value = _content_of(sdt)
        grouped.setdefault(raw, []).append(
            _Target(
                element=sdt,
                sdt_pr=sdt_pr,
                tag=raw,
                field_id=view.field_id,
                is_placeholder=is_placeholder,
                value=value,
                binding=_binding_of(sdt_pr),
            )
        )
    return grouped


def _locate_system_part(parts: dict[str, bytes]) -> tuple[str, str] | None:
    """Return (item_name, store_item_id) for the system Custom XML, if present."""
    for name, payload in parts.items():
        if not name.startswith("customXml/itemProps") or not name.endswith(".xml"):
            continue
        try:
            root = etree.fromstring(payload)
        except etree.XMLSyntaxError:
            continue
        refs: Any = root.findall(f".//{_D}schemaRef")
        matched = False
        for ref in refs:
            uri: Any = ref.get(f"{_D}uri")
            if uri == SYSTEM_NS:
                matched = True
                break
        if not matched:
            continue
        item_id: Any = root.get(f"{_D}itemID")
        if not isinstance(item_id, str) or item_id == "":
            continue
        suffix = name.removeprefix("customXml/itemProps").removesuffix(".xml")
        item_name = f"customXml/item{suffix}.xml"
        if item_name in parts:
            return item_name, item_id
    return None


def _allocate_index(parts: dict[str, bytes]) -> int:
    index = 1
    while any(
        name in parts
        for name in (
            f"customXml/item{index}.xml",
            f"customXml/itemProps{index}.xml",
            f"customXml/_rels/item{index}.xml.rels",
        )
    ):
        index += 1
    return index


def _xml_bytes(root: Any) -> bytes:
    return etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


def _props_payload(store_item_id: str) -> bytes:
    root = etree.Element(f"{_D}datastoreItem", nsmap={"ds": _DS_NS})
    root.set(f"{_D}itemID", store_item_id)
    refs = etree.SubElement(root, f"{_D}schemaRefs")
    ref = etree.SubElement(refs, f"{_D}schemaRef")
    ref.set(f"{_D}uri", SYSTEM_NS)
    return _xml_bytes(root)


def _item_rels_payload(props_filename: str) -> bytes:
    root = etree.Element(_R + "Relationships", nsmap=cast("Any", {None: _PKG_REL_NS}))
    rel = etree.SubElement(root, _R + "Relationship")
    rel.set("Id", "rId1")
    rel.set("Type", _CUSTOM_XML_PROPS_REL)
    rel.set("Target", props_filename)
    return _xml_bytes(root)


def _ensure_props_override(parts: dict[str, bytes], part_name: str) -> None:
    root = _parse_xml(parts[CONTENT_TYPES_PART], what=CONTENT_TYPES_PART)
    normalized = f"/{part_name}"
    for override in root.findall(f"{_C}Override"):
        part_name_value: Any = override.get("PartName")
        if part_name_value == normalized:
            return
    override = etree.SubElement(root, f"{_C}Override")
    override.set("PartName", normalized)
    override.set("ContentType", _CUSTOM_XML_PROPS_CT)
    parts[CONTENT_TYPES_PART] = _xml_bytes(root)


def _ensure_document_relationship(parts: dict[str, bytes], *, target: str) -> None:
    root = _parse_xml(parts[DOCUMENT_RELS_PART], what=DOCUMENT_RELS_PART)
    for rel in root.findall(f"{_R}Relationship"):
        rel_type: Any = rel.get("Type")
        rel_target: Any = rel.get("Target")
        if rel_type == _CUSTOM_XML_REL and rel_target == target:
            return
    used: set[str] = set()
    for node in root.findall(f"{_R}Relationship"):
        node_id: Any = node.get("Id")
        if isinstance(node_id, str):
            used.add(node_id)
    index = 1
    while f"rId{index}" in used:
        index += 1
    node = etree.SubElement(root, f"{_R}Relationship")
    node.set("Id", f"rId{index}")
    node.set("Type", _CUSTOM_XML_REL)
    node.set("Target", target)
    parts[DOCUMENT_RELS_PART] = _xml_bytes(root)


def build_sync_plan(path: Path, fields: list[CatalogFieldView]) -> SyncPlanResult:
    """Build a synchronization plan without modifying the package."""
    parts, _, _ = _read_package(path)
    root = _parse_xml(parts[DOCUMENT_PART], what=DOCUMENT_PART)
    by_tag = _active_text_fields(fields)
    grouped = _collect_targets(root, by_tag)
    system = _locate_system_part(parts)
    shared_store_id = system[1] if system is not None else default_store_item_id()

    entries: list[SyncPlanEntry] = []
    conflicts: list[str] = []
    for tag in sorted(grouped):
        targets = grouped[tag]
        if len(targets) <= 1:
            continue
        view = by_tag[tag]
        expected = (shared_store_id, xpath_for_field(view.field_id))
        already = all(target.binding == expected for target in targets)
        observed = sorted({target.value for target in targets if target.value != ""})
        has_conflict = len(observed) > 1
        if has_conflict:
            conflicts.append(tag)
        entries.append(
            SyncPlanEntry(
                tag=tag,
                field_id=view.field_id,
                control_count=len(targets),
                store_item_id=shared_store_id,
                xpath=xpath_for_field(view.field_id),
                already_synced=already,
                has_conflict=has_conflict,
                conflict_values=tuple(observed),
            )
        )
    return SyncPlanResult(entries=entries, can_apply=len(conflicts) == 0, conflict_tags=conflicts)


def _set_binding(sdt_pr: Any, *, store_item_id: str, xpath: str) -> None:
    existing = sdt_pr.find("w:dataBinding", namespaces=_NS)
    if existing is not None:
        sdt_pr.remove(existing)
    binding = etree.SubElement(sdt_pr, f"{_W}dataBinding")
    binding.set(f"{_W}prefixMappings", PREFIX_MAPPINGS)
    binding.set(f"{_W}xpath", xpath)
    binding.set(f"{_W}storeItemID", store_item_id)


def _set_deletion_lock(sdt_pr: Any) -> None:
    lock = sdt_pr.find("w:lock", namespaces=_NS)
    if lock is None:
        lock = etree.SubElement(sdt_pr, f"{_W}lock")
    lock.set(f"{_W}val", "sdtLocked")


def apply_sync_plan(path: Path, fields: list[CatalogFieldView]) -> SyncApplyResult:
    """Bind repeated supported controls and lock them against deletion.

    Raises :class:`SyncConflictError` without touching the file when repeated
    controls hold conflicting actual values.
    """
    parts, infos, order = _read_package(path)
    root = _parse_xml(parts[DOCUMENT_PART], what=DOCUMENT_PART)
    by_tag = _active_text_fields(fields)
    grouped = _collect_targets(root, by_tag)

    conflicts: dict[str, list[str]] = {}
    for tag in sorted(grouped):
        targets = grouped[tag]
        if len(targets) <= 1:
            continue
        observed = sorted({target.value for target in targets if target.value != ""})
        if len(observed) > 1:
            conflicts[tag] = observed
    if conflicts:
        raise SyncConflictError(conflicts)

    system = _locate_system_part(parts)
    created_parts: list[str] = []
    if system is not None:
        item_name, store_item_id = system
        custom_root = _parse_xml(parts[item_name], what=item_name)
    else:
        index = _allocate_index(parts)
        item_name = f"customXml/item{index}.xml"
        props_name = f"customXml/itemProps{index}.xml"
        rels_name = f"customXml/_rels/item{index}.xml.rels"
        store_item_id = default_store_item_id()
        custom_root = etree.Element(f"{{{SYSTEM_NS}}}fields", nsmap={SYSTEM_PREFIX: SYSTEM_NS})
        parts[props_name] = _props_payload(store_item_id)
        parts[rels_name] = _item_rels_payload(Path(props_name).name)
        if DOCUMENT_RELS_PART not in parts:
            raise SyncPackageError(f"missing {DOCUMENT_RELS_PART}")
        _ensure_props_override(parts, props_name)
        _ensure_document_relationship(parts, target=f"../{item_name}")
        created_parts.extend([item_name, props_name, rels_name])

    existing: dict[str, Any] = {}
    for node in custom_root.findall(f"{{{SYSTEM_NS}}}field"):
        node_id: Any = node.get("id")
        if isinstance(node_id, str) and node_id != "":
            existing[node_id] = node
    values: dict[str, str] = {}
    for tag in sorted(grouped):
        targets = grouped[tag]
        if len(targets) <= 1:
            continue
        observed = sorted({target.value for target in targets if target.value != ""})
        values[by_tag[tag].field_id] = observed[0] if observed else ""
    for field_id in sorted(values):
        node = existing.get(field_id)
        if node is None:
            node = etree.SubElement(custom_root, f"{{{SYSTEM_NS}}}field")
            node.set("id", field_id)
        node.text = values[field_id]
    parts[item_name] = _xml_bytes(custom_root)

    bound_tags: list[str] = []
    for tag in sorted(grouped):
        targets = grouped[tag]
        is_repeated = len(targets) > 1
        xpath = xpath_for_field(by_tag[tag].field_id)
        for target in targets:
            if target.sdt_pr is None:
                raise SyncPackageError("target content control has no sdtPr")
            _set_deletion_lock(target.sdt_pr)
            if is_repeated:
                _set_binding(target.sdt_pr, store_item_id=store_item_id, xpath=xpath)
        if is_repeated:
            bound_tags.append(tag)
    # Single (non-repeated) supported controls also receive the deletion lock
    # so every approved control is protected while remaining editable.

    parts[DOCUMENT_PART] = _xml_bytes(root)

    # Verify the rewritten XML parses before replacing the original file.
    _parse_xml(parts[DOCUMENT_PART], what=DOCUMENT_PART)
    _parse_xml(parts[item_name], what=item_name)

    _write_package_atomically(path, parts, infos, order)
    return SyncApplyResult(
        bound_tags=bound_tags, store_item_id=store_item_id, created_parts=created_parts
    )


def disconnect_sync_tag(
    path: Path, fields: list[CatalogFieldView], tag: str
) -> SyncDisconnectResult:
    """Remove system-owned data bindings for one Tag, keeping Tag and text.

    Only ``w:dataBinding`` elements whose ``storeItemID`` equals the system
    Custom XML part ID are removed. Foreign bindings, unknown Tags, and
    non-system parts are preserved. Unknown Tags or Tags without system
    bindings succeed idempotently with ``disconnected_count=0``.
    """
    parts, infos, order = _read_package(path)
    root = _parse_xml(parts[DOCUMENT_PART], what=DOCUMENT_PART)
    by_tag = _active_text_fields(fields)
    if tag not in by_tag:
        return SyncDisconnectResult(tag=tag, disconnected_count=0)
    grouped = _collect_targets(root, by_tag)
    targets = grouped.get(tag, [])
    if not targets:
        return SyncDisconnectResult(tag=tag, disconnected_count=0)
    system = _locate_system_part(parts)
    if system is None:
        return SyncDisconnectResult(tag=tag, disconnected_count=0)
    _, store_item_id = system
    disconnected = 0
    for target in targets:
        if target.sdt_pr is None:
            continue
        binding = target.sdt_pr.find("w:dataBinding", namespaces=_NS)
        if binding is None:
            continue
        store_value: Any = binding.get(f"{_W}storeItemID")
        if store_value != store_item_id:
            continue
        target.sdt_pr.remove(binding)
        disconnected += 1
    if disconnected == 0:
        return SyncDisconnectResult(tag=tag, disconnected_count=0)
    parts[DOCUMENT_PART] = _xml_bytes(root)
    _parse_xml(parts[DOCUMENT_PART], what=DOCUMENT_PART)
    _write_package_atomically(path, parts, infos, order)
    return SyncDisconnectResult(tag=tag, disconnected_count=disconnected)


def unlock_template_for_edit(path: Path, fields: list[CatalogFieldView]) -> UnlockResult:
    """Remove deletion locks from system-owned controls (explicit edit mode)."""
    parts, infos, order = _read_package(path)
    root = _parse_xml(parts[DOCUMENT_PART], what=DOCUMENT_PART)
    by_tag = _active_text_fields(fields)
    grouped = _collect_targets(root, by_tag)
    unlocked = 0
    for targets in grouped.values():
        for target in targets:
            if target.sdt_pr is None:
                continue
            lock = target.sdt_pr.find("w:lock", namespaces=_NS)
            if lock is not None:
                lock_value: Any = lock.get(f"{_W}val")
                if lock_value == "sdtLocked":
                    target.sdt_pr.remove(lock)
                    unlocked += 1
    if unlocked == 0:
        return UnlockResult(unlocked_count=0)
    parts[DOCUMENT_PART] = _xml_bytes(root)
    _parse_xml(parts[DOCUMENT_PART], what=DOCUMENT_PART)
    _write_package_atomically(path, parts, infos, order)
    return UnlockResult(unlocked_count=unlocked)


def controls_have_deletion_lock(path: Path, fields: list[CatalogFieldView]) -> bool:
    """Return True when every target control currently carries sdtLocked."""
    parts, _, _ = _read_package(path)
    root = _parse_xml(parts[DOCUMENT_PART], what=DOCUMENT_PART)
    grouped = _collect_targets(root, _active_text_fields(fields))
    checked = 0
    for targets in grouped.values():
        for target in targets:
            if target.sdt_pr is None:
                return False
            lock = target.sdt_pr.find("w:lock", namespaces=_NS)
            if lock is None:
                return False
            lock_value: Any = lock.get(f"{_W}val")
            if lock_value != "sdtLocked":
                return False
            checked += 1
    return checked > 0


def _write_package_atomically(
    path: Path,
    parts: dict[str, bytes],
    infos: dict[str, zipfile.ZipInfo],
    order: list[str],
) -> None:
    handle, temporary_name = tempfile.mkstemp(
        dir=str(path.parent), prefix=f".{path.name}.", suffix=".tmp"
    )
    os.close(handle)
    temporary_path = Path(temporary_name)
    try:
        with zipfile.ZipFile(temporary_path, "w") as archive:
            emitted: set[str] = set()
            for name in order:
                if name not in parts:
                    continue
                info = infos.get(name)
                if info is None:
                    archive.writestr(name, parts[name], compress_type=zipfile.ZIP_DEFLATED)
                else:
                    archive.writestr(info, parts[name])
                emitted.add(name)
            for name in sorted(set(parts) - emitted):
                archive.writestr(name, parts[name], compress_type=zipfile.ZIP_DEFLATED)
        os.replace(temporary_path, path)
    except BaseException:
        temporary_path.unlink(missing_ok=True)
        raise


__all__ = [
    "PREFIX_MAPPINGS",
    "SYSTEM_NS",
    "SYSTEM_PREFIX",
    "SyncApplyResult",
    "SyncConflictError",
    "SyncDisconnectResult",
    "SyncPackageError",
    "SyncPlanEntry",
    "SyncPlanResult",
    "UnlockResult",
    "apply_sync_plan",
    "build_sync_plan",
    "controls_have_deletion_lock",
    "default_store_item_id",
    "disconnect_sync_tag",
    "unlock_template_for_edit",
    "xpath_for_field",
]
