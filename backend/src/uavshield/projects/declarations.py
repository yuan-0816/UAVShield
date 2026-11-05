"""Staged customer declaration files and unified save promotion.

Ticket 16 stages the untouched customer DOCX under ``.pending-declaration/``
without touching formal project data. Ticket 17 promotes the staged file to
``documents/declarations/<original-name>`` and archives the previous current
file under ``documents/declarations/archive/`` with a unique name, or removes
the current association while archiving the document. All file helpers here
leave unknown parts and unmanaged Custom XML untouched by copying bytes.
"""

from __future__ import annotations

import base64
import binascii
import io
import re
import uuid
import zipfile
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from lxml import etree

from uavshield.declaration_template.scanner import W_NS, CatalogFieldView
from uavshield.projects.file_transactions import move_no_residue
from uavshield.projects.validation import normalize_multi_line, normalize_single_line

STAGING_DIR_NAME = ".pending-declaration"
DECLARATION_DIR_NAME = "documents/declarations"
DECLARATION_ARCHIVE_DIR_NAME = "documents/declarations/archive"
# Security hardening (not a spec contract): cap staged customer DOCX bytes and
# require the ZIP magic ("PK") plus a readable word/document.xml part so that
# corrupt or hostile uploads fail fast. If a legitimate fixture hits the cap,
# widen the limit rather than deleting the check.
MAX_DECLARATION_BYTES = 20 * 1024 * 1024
DOCUMENT_PART = "word/document.xml"
_STAGED_ID_PATTERN = re.compile(r"^[0-9a-f]{32}$")
_WINDOWS_RESERVED = set('\\/:*?"<>|')
_RESERVED_BASENAMES = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    "COM1",
    "COM2",
    "COM3",
    "COM4",
    "COM5",
    "COM6",
    "COM7",
    "COM8",
    "COM9",
    "LPT1",
    "LPT2",
    "LPT3",
    "LPT4",
    "LPT5",
    "LPT6",
    "LPT7",
    "LPT8",
    "LPT9",
}

W14_NS = "http://schemas.microsoft.com/office/word/2010/wordml"
_NS = {"w": W_NS}


class DeclarationSourceInvalidError(Exception):
    pass


class DeclarationSourceMissingError(Exception):
    pass


class DeclarationUnreadableError(Exception):
    pass


class DeclarationNestedError(Exception):
    pass


class DeclarationTooLargeError(Exception):
    pass


class DeclarationTypeInvalidError(Exception):
    pass


class InvalidDateError(ValueError):
    """Raised when a date control value is not a valid YYYY-MM-DD date."""


class DeclarationWriteError(Exception):
    pass


def is_staged_id(value: str) -> bool:
    return _STAGED_ID_PATTERN.fullmatch(value) is not None


def staging_path(project_root: Path, staged_id: str) -> Path:
    return project_root / STAGING_DIR_NAME / f"{staged_id}.docx"


def validate_source_path(raw: str) -> Path:
    """Revalidate a customer DOCX path: absolute, .docx suffix, existing file."""
    candidate = Path(raw).expanduser()
    if not candidate.is_absolute():
        raise DeclarationSourceInvalidError(f"not absolute: {raw}")
    if candidate.suffix.lower() != ".docx":
        raise DeclarationSourceInvalidError(f"not a docx file: {raw}")
    try:
        resolved = candidate.resolve()
    except OSError as error:
        raise DeclarationSourceInvalidError(str(error)) from error
    if not resolved.is_file():
        raise DeclarationSourceMissingError(f"not a file: {raw}")
    return resolved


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
    # Real Word writes w:showingPlcHdr inside w:sdtPr; check there first,
    # then fall back to w:sdtContent for compatibility.
    sdt_pr = sdt.find("w:sdtPr", namespaces=_NS)
    if sdt_pr is not None and sdt_pr.find("w:showingPlcHdr", namespaces=_NS) is not None:
        return True, ""
    content = sdt.find("w:sdtContent", namespaces=_NS)
    if content is None:
        return False, ""
    if content.find("w:showingPlcHdr", namespaces=_NS) is not None:
        return True, ""
    nested = set(content.findall(".//w:sdt", namespaces=_NS))
    parts: list[str] = []
    for text_node in content.findall(".//w:t", namespaces=_NS):
        node = text_node.getparent()
        inside = False
        while node is not None and node is not content:
            if node in nested:
                inside = True
                break
            node = node.getparent()
        if not inside:
            parts.append(text_node.text or "")
    return False, "".join(parts)


def _date_machine_value(sdt: Any) -> str:
    """Return the ISO value Word stores in w:date/@w:fullDate."""
    sdt_pr = sdt.find("w:sdtPr", namespaces=_NS)
    if sdt_pr is None:
        return ""
    date_element = sdt_pr.find("w:date", namespaces=_NS)
    if date_element is None:
        return ""
    raw: Any = date_element.get(f"{{{W_NS}}}fullDate")
    return raw.strip() if isinstance(raw, str) else ""


def _is_nested(sdt: Any) -> bool:
    node = sdt.getparent()
    while node is not None:
        if isinstance(node.tag, str) and node.tag == f"{{{W_NS}}}sdt":
            return True
        node = node.getparent()
    return False


def _in_textbox(sdt: Any) -> bool:
    node = sdt.getparent()
    while node is not None:
        if isinstance(node.tag, str) and node.tag == f"{{{W_NS}}}txbxContent":
            return True
        node = node.getparent()
    return False


def _read_document_root(payload: bytes) -> Any:
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            try:
                document = archive.read(DOCUMENT_PART)
            except KeyError as error:
                raise DeclarationUnreadableError(f"missing {DOCUMENT_PART}") from error
    except zipfile.BadZipFile as error:
        raise DeclarationUnreadableError("not a readable docx package") from error
    try:
        return etree.fromstring(document)
    except etree.XMLSyntaxError as error:
        raise DeclarationUnreadableError("malformed document.xml") from error


def has_nested_controls(payload: bytes) -> bool:
    """Return True when the DOCX bytes contain nested content controls."""
    root = _read_document_root(payload)
    body = root.find("w:body", namespaces=_NS)
    if body is None:
        return False
    for sdt in body.findall(".//w:sdt", namespaces=_NS):
        if _in_textbox(sdt):
            continue
        if _is_nested(sdt):
            return True
    return False


def _normalize_text(field_type: str, raw: str) -> str | None:
    if field_type == "single_line_text":
        cleaned = normalize_single_line(raw)
        return cleaned if cleaned != "" else None
    if field_type == "multi_line_text":
        cleaned = normalize_multi_line(raw)
        return cleaned if cleaned.strip() != "" else None
    if field_type == "date":
        cleaned = raw.strip()
        if cleaned == "":
            return None
        try:
            datetime.strptime(cleaned, "%Y-%m-%d")
        except ValueError as error:
            raise InvalidDateError(cleaned) from error
        return cleaned
    raise ValueError(f"unsupported field type: {field_type}")


def _normalize_date_value(raw: str, *, allow_datetime: bool) -> str | None:
    cleaned = raw.strip()
    if cleaned == "":
        return None
    if allow_datetime:
        try:
            return datetime.fromisoformat(cleaned).date().isoformat()
        except ValueError:
            pass
    try:
        return datetime.strptime(cleaned, "%Y-%m-%d").date().isoformat()
    except ValueError as error:
        raise InvalidDateError(cleaned) from error


def _normalize_date_candidates(machine_value: str, raw_value: str) -> str | None:
    """Prefer Word's ISO machine value, then fall back to displayed text."""
    saw_value = False
    for candidate, allow_datetime in ((machine_value, True), (raw_value, False)):
        cleaned = candidate.strip()
        if cleaned == "":
            continue
        saw_value = True
        try:
            return _normalize_date_value(cleaned, allow_datetime=allow_datetime)
        except InvalidDateError:
            continue
    if not saw_value:
        return None
    raise InvalidDateError(machine_value or raw_value)


def _normalize_current(field_type: str, raw: Any) -> str | None:
    if raw is None:
        return None
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    if text == "":
        return None
    try:
        return _normalize_text(field_type, raw)
    except ValueError:
        return None


@dataclass(frozen=True, slots=True)
class PreviewChange:
    field_id: str
    display_name: str
    tag: str
    tag_origin: str
    field_type: str
    control_count: int
    current_value: str | None
    document_value: str | None
    document_values: tuple[str, ...]
    has_conflict: bool
    conflict_values: tuple[str, ...]
    is_deactivated: bool


@dataclass(frozen=True, slots=True)
class PreviewIssue:
    kind: str
    tag: str | None
    detail: dict[str, str] = field(default_factory=lambda: dict[str, str]())


@dataclass(frozen=True, slots=True)
class PreviewResult:
    changes: list[PreviewChange]
    issues: list[PreviewIssue]
    nested_detected: bool


def preview_customer_declaration(
    path: Path,
    fields: list[CatalogFieldView],
    current_values: dict[str, Any],
) -> PreviewResult:
    """Scan a customer DOCX read-only and compare with unsaved frontend values."""
    try:
        payload = path.read_bytes()
    except OSError as error:
        raise DeclarationUnreadableError(str(error)) from error
    if len(payload) > MAX_DECLARATION_BYTES:
        raise DeclarationTooLargeError
    if len(payload) < 4 or payload[:2] != b"PK":
        raise DeclarationUnreadableError("not a readable docx package")
    root = _read_document_root(payload)
    body = root.find("w:body", namespaces=_NS)
    found: Any = body.findall(".//w:sdt", namespaces=_NS) if body is not None else []

    nested_detected = False
    for sdt in found:
        if _in_textbox(sdt):
            continue
        if _is_nested(sdt):
            nested_detected = True
            break
    if nested_detected:
        return PreviewResult(
            changes=[],
            issues=[PreviewIssue(kind="nested_control", tag=None)],
            nested_detected=True,
        )

    # Tag mapping uses stable field IDs. Only plain-text and date-picker
    # controls on currently compatible text fields produce applicable values;
    # other control types are ignored entirely while valid fields continue.
    current_active: dict[str, CatalogFieldView] = {}
    history_active: dict[str, CatalogFieldView] = {}
    deactivated: dict[str, CatalogFieldView] = {}
    deactivated_history: dict[str, CatalogFieldView] = {}
    nontext: dict[str, CatalogFieldView] = {}
    for view in fields:
        is_text = view.field_type in ("single_line_text", "multi_line_text", "date")
        if view.current_tag not in (None, ""):
            tag = view.current_tag or ""
            if view.is_active and is_text:
                current_active.setdefault(tag, view)
            elif not view.is_active and is_text:
                deactivated.setdefault(tag, view)
            else:
                nontext.setdefault(tag, view)
        for history_tag in view.history_tags:
            if history_tag in (None, ""):
                continue
            if history_tag in current_active:
                continue
            if view.is_active and is_text:
                history_active.setdefault(history_tag, view)
            elif not view.is_active and is_text:
                deactivated_history.setdefault(history_tag, view)
            else:
                nontext.setdefault(history_tag, view)

    @dataclass(slots=True)
    class _Entry:
        tag: str
        control_type: str
        is_placeholder: bool
        raw_value: str
        machine_value: str

    by_tag: dict[str | None, list[_Entry]] = {}
    for sdt in found:
        if _in_textbox(sdt):
            continue
        # Nested already handled above; skip inner controls for value collection.
        if _is_nested(sdt):
            continue
        sdt_pr = sdt.find("w:sdtPr", namespaces=_NS)
        control_type = _control_type(sdt_pr)
        if control_type not in ("plain_text", "date"):
            continue
        tag_element = sdt_pr.find("w:tag", namespaces=_NS) if sdt_pr is not None else None
        raw_tag: Any = tag_element.get(f"{{{W_NS}}}val") if tag_element is not None else None
        tag: str | None = raw_tag if raw_tag not in (None, "") else None
        is_placeholder, raw_value = _content_of(sdt)
        machine_value = _date_machine_value(sdt) if control_type == "date" else ""
        by_tag.setdefault(tag, []).append(
            _Entry(
                tag=tag or "",
                control_type=control_type,
                is_placeholder=is_placeholder,
                raw_value=raw_value,
                machine_value=machine_value,
            )
        )

    issues: list[PreviewIssue] = []
    changes: list[PreviewChange] = []

    for tag, group in by_tag.items():
        if tag is None:
            issues.append(
                PreviewIssue(kind="blank_tag", tag=None, detail={"count": str(len(group))})
            )
            continue
        if tag in current_active or tag in history_active:
            continue
        if tag in deactivated or tag in deactivated_history:
            continue
        if tag in nontext:
            issues.append(
                PreviewIssue(
                    kind="unsupported_field_type",
                    tag=tag,
                    detail={
                        "field_type": nontext[tag].field_type,
                        "count": str(len(group)),
                    },
                )
            )
        else:
            issues.append(
                PreviewIssue(kind="unknown_tag", tag=tag, detail={"count": str(len(group))})
            )

    # Group applicable tags by stable field ID so historical Tags merge.
    grouped: dict[str, dict[str, Any]] = {}
    for tag in list(by_tag.keys()):
        if tag is None:
            continue
        owner: CatalogFieldView | None = None
        origin = "current"
        is_deactivated = False
        if tag in current_active:
            owner = current_active[tag]
            origin = "current"
        elif tag in history_active:
            owner = history_active[tag]
            origin = "historical"
        elif tag in deactivated:
            owner = deactivated[tag]
            origin = "current"
            is_deactivated = True
        elif tag in deactivated_history:
            owner = deactivated_history[tag]
            origin = "historical"
            is_deactivated = True
        else:
            continue
        slot = grouped.setdefault(
            owner.field_id,
            {"view": owner, "tags": [], "origins": set(), "deactivated": False, "entries": []},
        )
        slot["tags"].append(tag)
        slot["origins"].add(origin)
        if is_deactivated:
            slot["deactivated"] = True
        slot["entries"].extend(by_tag[tag])

    for field_id in sorted(grouped):
        slot = grouped[field_id]
        view: CatalogFieldView = slot["view"]
        entries: list[_Entry] = slot["entries"]
        # Text fields bind only plain-text controls; date fields bind only
        # date-picker controls. Anything else is a type error for this field.
        expected_controls = {"date"} if view.field_type == "date" else {"plain_text"}
        if any(entry.control_type not in expected_controls for entry in entries):
            issues.append(
                PreviewIssue(
                    kind="type_mismatch",
                    tag=slot["tags"][0],
                    detail={
                        "field_type": view.field_type,
                        "control_type": entries[0].control_type,
                    },
                )
            )
            continue
        # Placeholder and empty controls are ignored; they never clear values.
        normalized_all: list[str] = []
        try:
            for entry in entries:
                if entry.is_placeholder:
                    continue
                if view.field_type == "date":
                    item = _normalize_date_candidates(entry.machine_value, entry.raw_value)
                else:
                    if entry.raw_value.strip() == "":
                        continue
                    item = _normalize_text(view.field_type, entry.raw_value)
                if item is not None:
                    normalized_all.append(item)
        except InvalidDateError:
            issues.append(
                PreviewIssue(
                    kind="invalid_date",
                    tag=slot["tags"][0],
                    detail={"count": str(len(entries))},
                )
            )
            continue
        except ValueError:
            issues.append(
                PreviewIssue(
                    kind="unsupported_field_type",
                    tag=slot["tags"][0],
                    detail={"field_type": view.field_type},
                )
            )
            continue
        distinct = sorted(set(normalized_all))
        if not distinct:
            continue
        has_conflict = len(distinct) > 1
        origins: set[str] = slot["origins"]
        origin = "historical" if origins == {"historical"} else "current"
        # Compare with the unsaved frontend state, normalized the same way.
        current_raw = current_values.get(field_id)
        current_normalized = _normalize_current(view.field_type, current_raw)
        if not has_conflict:
            document_normalized = distinct[0]
            if current_normalized == document_normalized:
                continue
            changes.append(
                PreviewChange(
                    field_id=field_id,
                    display_name=view.display_name,
                    tag=slot["tags"][0],
                    tag_origin=origin,
                    field_type=view.field_type,
                    control_count=len(entries),
                    current_value=current_normalized,
                    document_value=document_normalized,
                    document_values=(document_normalized,),
                    has_conflict=False,
                    conflict_values=(),
                    is_deactivated=bool(slot["deactivated"]),
                )
            )
        else:
            # Conflicting repeated values require an explicit choice only when
            # the user applies the field; skip when one value already matches.
            if current_normalized is not None and current_normalized in distinct:
                continue
            changes.append(
                PreviewChange(
                    field_id=field_id,
                    display_name=view.display_name,
                    tag=slot["tags"][0],
                    tag_origin=origin,
                    field_type=view.field_type,
                    control_count=len(entries),
                    current_value=current_normalized,
                    document_value=None,
                    document_values=tuple(distinct),
                    has_conflict=True,
                    conflict_values=tuple(distinct),
                    is_deactivated=bool(slot["deactivated"]),
                )
            )
        if slot["deactivated"]:
            issues.append(PreviewIssue(kind="deactivated_tag", tag=slot["tags"][0]))

    return PreviewResult(changes=changes, issues=issues, nested_detected=False)


def decode_declaration_upload(file_name: str, content_base64: str) -> bytes:
    if Path(file_name).suffix.lower() != ".docx":
        raise DeclarationTypeInvalidError
    try:
        content = base64.b64decode(content_base64, validate=True)
    except (binascii.Error, ValueError) as error:
        raise DeclarationTypeInvalidError from error
    if len(content) > MAX_DECLARATION_BYTES:
        raise DeclarationTooLargeError
    if len(content) < 4 or content[:2] != b"PK":
        raise DeclarationTypeInvalidError
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            archive.read(DOCUMENT_PART)
    except (zipfile.BadZipFile, KeyError) as error:
        raise DeclarationUnreadableError(str(error)) from error
    if has_nested_controls(content):
        raise DeclarationNestedError
    return content


def write_staged_declaration(project_root: Path, content: bytes) -> str:
    """Write one staged DOCX, enforcing a single pending file for ticket 17."""
    staged_id = uuid.uuid4().hex
    try:
        staging_dir = project_root / STAGING_DIR_NAME
        staging_dir.mkdir(parents=True, exist_ok=True)
        staging_path(project_root, staged_id).write_bytes(content)
    except OSError as error:
        raise DeclarationWriteError from error
    # Keep only the newest staged file so at most one confirmed unsaved
    # import exists; older temp files are removed (front-end also discards).
    try:
        for candidate in staging_dir.glob("*.docx"):
            if candidate.name != f"{staged_id}.docx":
                try:
                    candidate.unlink()
                except OSError:
                    continue
    except OSError:
        pass
    return staged_id


def discard_staged_declarations(project_root: Path, staged_ids: list[str]) -> list[str]:
    staging_dir = project_root / STAGING_DIR_NAME
    deleted: list[str] = []
    for staged_id in staged_ids:
        if not is_staged_id(staged_id):
            continue
        candidate = staging_dir / f"{staged_id}.docx"
        try:
            if candidate.is_file():
                candidate.unlink()
                deleted.append(staged_id)
        except OSError:
            continue
    return deleted


def sanitize_declaration_file_name(raw: str | None) -> str:
    """Return a safe basename for the promoted current declaration file."""
    if raw is None or raw == "":
        raise DeclarationTypeInvalidError("missing declaration file name")
    if "/" in raw or "\\" in raw or Path(raw).name != raw:
        raise DeclarationTypeInvalidError(f"invalid declaration file name: {raw}")
    base = raw
    if base == "" or base in (".", ".."):
        raise DeclarationTypeInvalidError(f"invalid declaration file name: {raw}")
    if len(base) > 100:
        raise DeclarationTypeInvalidError(f"invalid declaration file name: {raw}")
    if base != base.strip() or base.endswith("."):
        raise DeclarationTypeInvalidError(f"invalid declaration file name: {raw}")
    for char in base:
        if char in _WINDOWS_RESERVED or ord(char) < 32:
            raise DeclarationTypeInvalidError(f"invalid declaration file name: {raw}")
    if Path(base).suffix.lower() != ".docx":
        raise DeclarationTypeInvalidError(f"not a docx file: {raw}")
    stem = base[: -len(Path(base).suffix)] if Path(base).suffix != "" else base
    if stem.upper() in _RESERVED_BASENAMES:
        raise DeclarationTypeInvalidError(f"invalid declaration file name: {raw}")
    return base


def archive_name(original_name: str) -> str:
    """Build a unique archive filename that never overwrites existing files."""
    suffix = Path(original_name).suffix
    stem = original_name[: -len(suffix)] if suffix != "" else original_name
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    return f"{stem}_{stamp}_{uuid.uuid4().hex[:8]}{suffix}"


def move_to_archive(current: Path, archive_dir: Path) -> Path:
    """Move the previous current declaration into the archive with a unique name."""
    archive_dir.mkdir(parents=True, exist_ok=True)
    target = archive_dir / archive_name(current.name)
    move_no_residue(current, target)
    return target


def validate_staged_content(content: bytes) -> None:
    """Re-validate staged bytes at save time so corruption never promotes silently."""
    if len(content) > MAX_DECLARATION_BYTES:
        raise DeclarationTooLargeError
    if len(content) < 4 or content[:2] != b"PK":
        raise DeclarationUnreadableError("not a readable docx package")
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            archive.read(DOCUMENT_PART)
    except (zipfile.BadZipFile, KeyError) as error:
        raise DeclarationUnreadableError(str(error)) from error
    if has_nested_controls(content):
        raise DeclarationNestedError
