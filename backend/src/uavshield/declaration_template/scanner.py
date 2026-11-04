"""Read-only scan of self-declaration template DOCX content controls.

Only plain-text and date-picker content controls in ordinary body paragraphs
and table cells belong to the template contract. Title (``w:alias``) is read
for display only and never participates in mapping; only the exact Tag
(``w:tag``) is compared.
Placeholder state comes from ``w:showingPlcHdr``, never from comparing the
visible prompt wording. Headers, footers, text boxes, footnotes, rich text,
checkboxes, drop-downs and other control types are outside the contract and
are ignored entirely.

Scanning never modifies the package: it only reads ``word/document.xml``.
"""

import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from lxml import etree

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
W14_NS = "http://schemas.microsoft.com/office/word/2010/wordml"
NS = {"w": W_NS, "w14": W14_NS}

DOCUMENT_PART = "word/document.xml"
NEARBY_TEXT_LIMIT = 80

SUPPORTED_CONTROL_TYPES = frozenset({"plain_text", "date"})

BINDABLE_FIELD_TYPES = frozenset({"single_line_text", "multi_line_text", "date"})

EXPECTED_CONTROLS: dict[str, frozenset[str]] = {
    "single_line_text": frozenset({"plain_text"}),
    "multi_line_text": frozenset({"plain_text"}),
    "date": frozenset({"date"}),
}


class TemplateParseError(Exception):
    """Raised when the file is not a readable DOCX document part."""


@dataclass(frozen=True, slots=True)
class CatalogFieldView:
    field_id: str
    display_name: str
    field_type: str
    is_active: bool
    current_tag: str | None
    history_tags: tuple[str, ...] = ()
    requirement: str = "optional"

    def __init__(
        self,
        field_id: str,
        display_name: str,
        field_type: str,
        is_active: bool,
        current_tag: str | None,
        history_tags: list[str] | tuple[str, ...] = (),
        requirement: str = "optional",
    ) -> None:
        object.__setattr__(self, "field_id", field_id)
        object.__setattr__(self, "display_name", display_name)
        object.__setattr__(self, "field_type", field_type)
        object.__setattr__(self, "is_active", is_active)
        object.__setattr__(self, "current_tag", current_tag)
        object.__setattr__(self, "history_tags", tuple(history_tags))
        object.__setattr__(self, "requirement", requirement)


@dataclass(frozen=True, slots=True)
class TemplateScanRow:
    field_id: str | None
    display_name: str | None
    tag: str
    expected_count: int
    actual_count: int
    control_type: str | None
    sync_status: str
    text_status: str
    status: str
    nearby_text: str | None
    titles: list[str]
    first_seen_order: int | None


@dataclass(frozen=True, slots=True)
class BlankTagControl:
    nearby_text: str | None
    title: str | None


@dataclass(frozen=True, slots=True)
class TemplateScanIssue:
    kind: str
    tag: str | None
    detail: dict[str, str] = field(default_factory=lambda: dict[str, str]())
    controls: tuple[BlankTagControl, ...] = ()


@dataclass(frozen=True, slots=True)
class TemplateScanResult:
    rows: list[TemplateScanRow]
    issues: list[TemplateScanIssue]
    nested_detected: bool
    valid: bool


@dataclass(slots=True)
class _Control:
    tag: str | None
    control_type: str
    is_placeholder: bool
    has_value: bool
    binding: tuple[str | None, str | None] | None
    nearby_text: str | None
    title: str | None
    order: int


def _local(element: Any) -> str:
    name = element.tag
    if not isinstance(name, str):
        return ""
    return name.split("}", 1)[1] if name.startswith("{") else name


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


def _content_text(sdt: Any) -> tuple[bool, bool]:
    """Return (is_placeholder, has_value) for one content control.

    Real Word writes ``w:showingPlcHdr`` inside ``w:sdtPr``; check there
    first, then fall back to ``w:sdtContent`` for compatibility.
    """
    sdt_pr = sdt.find("w:sdtPr", namespaces=NS)
    if sdt_pr is not None and sdt_pr.find("w:showingPlcHdr", namespaces=NS) is not None:
        return True, False
    content = sdt.find("w:sdtContent", namespaces=NS)
    if content is None:
        return False, False
    if content.find("w:showingPlcHdr", namespaces=NS) is not None:
        return True, False
    nested = set(content.findall(".//w:sdt", namespaces=NS))
    parts: list[str] = []
    for text_node in content.findall(".//w:t", namespaces=NS):
        node = text_node.getparent()
        inside_nested = False
        while node is not None and node is not content:
            if node in nested:
                inside_nested = True
                break
            node = node.getparent()
        if not inside_nested:
            parts.append(text_node.text or "")
    return False, "".join(parts).strip() != ""


def _title(sdt_pr: Any | None) -> str | None:
    if sdt_pr is None:
        return None
    alias = sdt_pr.find("w:alias", namespaces=NS)
    if alias is None:
        return None
    value: str | None = alias.get(f"{{{W_NS}}}val")
    if value is None:
        return None
    stripped = value.strip()
    return stripped if stripped != "" else None


def _row_titles(group: list[_Control]) -> list[str]:
    return list(dict.fromkeys(control.title for control in group if control.title))


def _binding(sdt_pr: Any | None) -> tuple[str | None, str | None] | None:
    if sdt_pr is None:
        return None
    binding = sdt_pr.find("w:dataBinding", namespaces=NS)
    if binding is None:
        return None
    return (
        binding.get(f"{{{W_NS}}}storeItemID"),
        binding.get(f"{{{W_NS}}}xpath"),
    )


def _paragraph_text_excluding(paragraph: Any, exclude: Any) -> str:
    parts: list[str] = []
    for text_node in paragraph.findall(".//w:t", namespaces=NS):
        node = text_node
        inside_excluded = False
        while node is not None and node is not paragraph:
            if node is exclude:
                inside_excluded = True
                break
            node = node.getparent()
        if not inside_excluded:
            parts.append(text_node.text or "")
    return "".join(parts).strip()


def _nearby_text(sdt: Any) -> str | None:
    paragraph = sdt.getparent()
    while paragraph is not None and _local(paragraph) != "p":
        paragraph = paragraph.getparent()
    if paragraph is None:
        return None
    visible = _paragraph_text_excluding(paragraph, sdt)
    if visible == "":
        return None
    if len(visible) > NEARBY_TEXT_LIMIT:
        return visible[:NEARBY_TEXT_LIMIT]
    return visible


def _in_textbox(sdt: Any) -> bool:
    node = sdt.getparent()
    while node is not None:
        if isinstance(node.tag, str) and node.tag == f"{{{W_NS}}}txbxContent":
            return True
        node = node.getparent()
    return False


def _is_nested(sdt: Any) -> bool:
    node = sdt.getparent()
    while node is not None:
        if isinstance(node.tag, str) and node.tag == f"{{{W_NS}}}sdt":
            return True
        node = node.getparent()
    return False


def _read_document(path: Path) -> Any:
    try:
        with zipfile.ZipFile(path) as archive:
            try:
                payload = archive.read(DOCUMENT_PART)
            except KeyError as error:
                raise TemplateParseError(f"missing {DOCUMENT_PART}") from error
    except PermissionError:
        raise
    except zipfile.BadZipFile as error:
        raise TemplateParseError("not a readable docx package") from error
    except OSError as error:
        raise TemplateParseError(str(error)) from error
    try:
        root = etree.fromstring(payload)
    except etree.XMLSyntaxError as error:
        raise TemplateParseError("malformed document.xml") from error
    return root


def scan_declaration_template(path: Path, fields: list[CatalogFieldView]) -> TemplateScanResult:
    """Scan a saved DOCX without modifying it and compare with the catalog."""
    root: Any = _read_document(path)
    body: Any = root.find("w:body", namespaces=NS)
    found: Any = body.findall(".//w:sdt", namespaces=NS) if body is not None else []
    sdts: list[Any] = list(found)

    nested_count = 0
    controls: list[_Control] = []
    for order, sdt in enumerate(sdts):
        if _in_textbox(sdt):
            continue
        if _is_nested(sdt):
            nested_count += 1
            continue
        sdt_pr: Any = sdt.find("w:sdtPr", namespaces=NS)
        tag_element: Any = sdt_pr.find("w:tag", namespaces=NS) if sdt_pr is not None else None
        raw_tag: Any = tag_element.get(f"{{{W_NS}}}val") if tag_element is not None else None
        tag: str | None = raw_tag if raw_tag not in (None, "") else None
        control_type = _control_type(sdt_pr)
        if control_type not in SUPPORTED_CONTROL_TYPES:
            continue
        is_placeholder, has_value = _content_text(sdt)
        controls.append(
            _Control(
                tag=tag,
                control_type=control_type,
                is_placeholder=is_placeholder,
                has_value=has_value,
                binding=_binding(sdt_pr),
                nearby_text=_nearby_text(sdt),
                title=_title(sdt_pr),
                order=order,
            )
        )

    current_by_tag: dict[str, CatalogFieldView] = {}
    history_owner: dict[str, CatalogFieldView] = {}
    inactive_by_tag: dict[str, CatalogFieldView] = {}
    nontext_by_tag: dict[str, CatalogFieldView] = {}
    for view in fields:
        if view.current_tag in (None, ""):
            current: str | None = None
        else:
            current = view.current_tag
        if current is not None:
            if view.is_active and view.field_type in BINDABLE_FIELD_TYPES:
                current_by_tag[current] = view
            elif not view.is_active:
                inactive_by_tag[current] = view
            else:
                nontext_by_tag[current] = view
        for history_tag in view.history_tags:
            if history_tag in (None, ""):
                continue
            if history_tag in current_by_tag:
                continue
            if view.is_active and view.field_type in BINDABLE_FIELD_TYPES:
                history_owner.setdefault(history_tag, view)
            elif not view.is_active:
                inactive_by_tag.setdefault(history_tag, view)
            else:
                nontext_by_tag.setdefault(history_tag, view)

    by_tag: dict[str | None, list[_Control]] = {}
    for control in controls:
        by_tag.setdefault(control.tag, []).append(control)

    first_seen: dict[str, int] = {}
    for control in controls:
        if control.tag is None:
            continue
        prev = first_seen.get(control.tag)
        if prev is None or control.order < prev:
            first_seen[control.tag] = control.order

    rows: list[TemplateScanRow] = []
    issues: list[TemplateScanIssue] = []

    if nested_count > 0:
        issues.append(TemplateScanIssue(kind="nested_control", tag=None, detail={}))

    unknown_groups: list[tuple[str, list[_Control]]] = []
    for tag, group in by_tag.items():
        if tag is None:
            issues.append(
                TemplateScanIssue(
                    kind="blank_tag",
                    tag=None,
                    detail={"count": str(len(group))},
                    controls=tuple(
                        BlankTagControl(nearby_text=control.nearby_text, title=control.title)
                        for control in group
                    ),
                )
            )
            continue
        if tag in current_by_tag:
            continue
        count_detail = str(len(group))
        group_control_type = (
            group[0].control_type if len({c.control_type for c in group}) == 1 else "mixed"
        )
        if tag in history_owner:
            owner = history_owner[tag]
            detail = {"count": count_detail, "control_type": group_control_type}
            if owner.current_tag:
                detail["current_tag"] = owner.current_tag
            issues.append(TemplateScanIssue(kind="historical_tag", tag=tag, detail=detail))
        elif tag in inactive_by_tag:
            issues.append(
                TemplateScanIssue(
                    kind="deactivated_tag",
                    tag=tag,
                    detail={"count": count_detail, "control_type": group_control_type},
                )
            )
        elif tag in nontext_by_tag:
            issues.append(
                TemplateScanIssue(
                    kind="unsupported_field_type",
                    tag=tag,
                    detail={
                        "field_type": nontext_by_tag[tag].field_type,
                        "count": count_detail,
                        "control_type": group_control_type,
                    },
                )
            )
        else:
            control_type = (
                group[0].control_type if len({c.control_type for c in group}) == 1 else "mixed"
            )
            issues.append(
                TemplateScanIssue(
                    kind="unknown_tag",
                    tag=tag,
                    detail={"count": count_detail, "control_type": control_type or "unknown"},
                )
            )
            unknown_groups.append((tag, group))

    for view in fields:
        if view.current_tag in (None, ""):
            continue
        if not (view.is_active and view.field_type in BINDABLE_FIELD_TYPES):
            continue
        group = by_tag.get(view.current_tag, [])
        actual = len(group)
        if actual == 0:
            rows.append(
                TemplateScanRow(
                    field_id=view.field_id,
                    display_name=view.display_name,
                    tag=view.current_tag,
                    expected_count=1,
                    actual_count=0,
                    control_type=None,
                    sync_status="single",
                    text_status="placeholder",
                    status="error",
                    nearby_text=None,
                    titles=[],
                    first_seen_order=None,
                )
            )
            issues.append(TemplateScanIssue(kind="missing", tag=view.current_tag, detail={}))
            continue
        control_type: str | None = (
            group[0].control_type if len({c.control_type for c in group}) == 1 else "mixed"
        )
        status = "valid"
        expected_controls = EXPECTED_CONTROLS.get(view.field_type, frozenset())
        type_matched = {c.control_type for c in group} <= expected_controls
        if not type_matched:
            issues.append(
                TemplateScanIssue(
                    kind="type_mismatch",
                    tag=view.current_tag,
                    detail={
                        "field_type": view.field_type,
                        "control_type": control_type or "unknown",
                    },
                )
            )
        if actual == 1:
            bindings = {c.binding for c in group}
            sync_status = "single"
            _ = bindings
        else:
            bindings = {c.binding for c in group}
            if len(bindings) == 1 and next(iter(bindings)) is not None:
                sync_status = "synced"
            else:
                sync_status = "unsynced"
        text_status = "placeholder"
        for control in group:
            if control.has_value:
                text_status = "actual_value"
                break
        status = "valid"
        if not type_matched:
            status = "error"
        if actual > 1 and sync_status != "synced":
            status = "error"
            issues.append(
                TemplateScanIssue(
                    kind="count_mismatch",
                    tag=view.current_tag,
                    detail={"actual": str(actual)},
                )
            )
        if not {c.control_type for c in group} <= set(SUPPORTED_CONTROL_TYPES):
            status = "error"
            issues.append(
                TemplateScanIssue(
                    kind="unsupported_control_type",
                    tag=view.current_tag,
                    detail={"control_type": control_type or "unknown"},
                )
            )
        if text_status == "actual_value":
            status = "error"
            issues.append(TemplateScanIssue(kind="actual_value", tag=view.current_tag, detail={}))
        nearby: str | None = None
        for control in group:
            if control.nearby_text:
                nearby = control.nearby_text
                break
        rows.append(
            TemplateScanRow(
                field_id=view.field_id,
                display_name=view.display_name,
                tag=view.current_tag,
                expected_count=1,
                actual_count=actual,
                control_type=control_type,
                sync_status=sync_status,
                text_status=text_status,
                status=status,
                nearby_text=nearby,
                titles=_row_titles(group),
                first_seen_order=first_seen.get(view.current_tag) if view.current_tag else None,
            )
        )

    for tag, group in unknown_groups:
        actual = len(group)
        unknown_control_type: str | None = (
            group[0].control_type if len({c.control_type for c in group}) == 1 else "mixed"
        )
        if actual == 1:
            unknown_sync_status = "single"
        else:
            bindings = {c.binding for c in group}
            if len(bindings) == 1 and next(iter(bindings)) is not None:
                unknown_sync_status = "synced"
            else:
                unknown_sync_status = "unsynced"
        unknown_text_status = "placeholder"
        for control in group:
            if control.has_value:
                unknown_text_status = "actual_value"
                break
        unknown_nearby: str | None = None
        for control in group:
            if control.nearby_text:
                unknown_nearby = control.nearby_text
                break
        rows.append(
            TemplateScanRow(
                field_id=None,
                display_name=None,
                tag=tag,
                expected_count=0,
                actual_count=actual,
                control_type=unknown_control_type,
                sync_status=unknown_sync_status,
                text_status=unknown_text_status,
                status="error",
                nearby_text=unknown_nearby,
                titles=_row_titles(group),
                first_seen_order=first_seen.get(tag),
            )
        )

    valid = len(issues) == 0
    return TemplateScanResult(
        rows=rows, issues=issues, nested_detected=nested_count > 0, valid=valid
    )
