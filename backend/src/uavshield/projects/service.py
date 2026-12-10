"""Atomic project creation with first-use standard locking."""

from __future__ import annotations

import base64
import binascii
import contextlib
import io
import json
import os
import shutil
import uuid
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any, Literal
from zoneinfo import ZoneInfo

from pydantic import ValidationError

from uavshield import image_pipeline
from uavshield.image_content import ServedImage, resolve_image_variant
from uavshield.inspection_tools.models import ProjectTool
from uavshield.inspection_tools.repository import ToolCorruptError
from uavshield.inspection_tools.service import InspectionToolsService
from uavshield.inspection_work.image_edit import normalize_image_edit, validate_image_edit
from uavshield.inspection_work.models import ImageEditState, InspectionPeriod
from uavshield.inspection_work.period import freeze_completed_works
from uavshield.project_information.models import (
    ProjectInfoCatalog,
    ProjectInfoField,
    ProjectInfoPhotoSlot,
)
from uavshield.project_information.repository import (
    ProjectInfoCorruptError,
    ProjectInfoRepository,
)
from uavshield.project_locks import project_lock
from uavshield.projects.declarations import (
    DECLARATION_ARCHIVE_DIR_NAME,
    DECLARATION_DIR_NAME,
    MAX_DECLARATION_BYTES,
    DeclarationNestedError,
    DeclarationTooLargeError,
    DeclarationTypeInvalidError,
    DeclarationUnreadableError,
    discard_staged_declarations,
    has_nested_controls,
    move_to_archive,
    preview_customer_declaration,
    sanitize_declaration_file_name,
    validate_source_path,
    validate_staged_content,
    write_staged_declaration,
)

# Single-identity re-exports for routers: these propagate directly from the
# declarations module without a translation layer in this service.
from uavshield.projects.declarations import (
    DeclarationSourceInvalidError as DeclarationSourceInvalidError,
)
from uavshield.projects.declarations import (
    DeclarationSourceMissingError as DeclarationSourceMissingError,
)
from uavshield.projects.declarations import (
    DeclarationWriteError as DeclarationWriteError,
)
from uavshield.projects.declarations import (
    is_staged_id as is_declaration_staged_id,
)
from uavshield.projects.declarations import (
    staging_path as declaration_staging_path,
)
from uavshield.projects.file_transactions import rollback_files
from uavshield.projects.models import (
    DeclarationDiscardResponse,
    DeclarationPreviewResponse,
    DeclarationStageResponse,
    PhotoChange,
    PhotoDiscardResponse,
    PhotoEditRequest,
    PhotoEditResponse,
    PhotoStageResponse,
    ProjectCreateRequest,
    ProjectCreateResponse,
    ProjectDeclaration,
    ProjectDocument,
    ProjectOpenResponse,
    ProjectSaveRequest,
)
from uavshield.projects.photos import (
    MAX_PHOTO_BYTES,
    MAX_PHOTO_LONG_EDGE,
    PHOTO_GROUP_DIRS,
    STAGING_DIR_NAME,
    detect_media,
    is_staged_id,
    move_to_trash,
    staging_path,
    unique_final_name,
)
from uavshield.projects.validation import (
    ProjectIssue,
    normalize_date,
    normalize_datetime_hour,
    normalize_multi_line,
    normalize_name_list,
    normalize_single_line,
    validate_period,
    validate_project_name,
)
from uavshield.standards.models import StandardDocument
from uavshield.standards.repository import (
    StandardCorruptError,
    StandardNotFoundError,
    StandardsRepository,
    StandardWriteError,
)
from uavshield.storage import read_json, write_json

FIXED_PHOTO_GROUPS = ("uav.photos", "gcs.photos", "environment.photos")
TAIPEI_TIMEZONE = ZoneInfo("Asia/Taipei")


class ProjectCatalogInvalidError(Exception):
    def __init__(self, issues: list[ProjectIssue]) -> None:
        super().__init__("project catalog is invalid")
        self.issues = issues


class ProjectCatalogCorruptError(Exception):
    pass


class ProjectStandardMissingError(Exception):
    pass


class ProjectStandardUnavailableError(Exception):
    pass


class ProjectStandardCorruptError(Exception):
    pass


class ProjectParentInvalidError(Exception):
    def __init__(self, issues: list[ProjectIssue]) -> None:
        super().__init__("parent path is invalid")
        self.issues = issues


class ProjectTargetExistsError(Exception):
    pass


class ProjectValidationError(Exception):
    def __init__(self, issues: list[ProjectIssue]) -> None:
        super().__init__("project values are invalid")
        self.issues = issues


class ProjectWriteError(Exception):
    pass


class PhotoSlotUnknownError(Exception):
    def __init__(self, slot_id: str) -> None:
        super().__init__(f"unknown photo slot: {slot_id}")
        self.slot_id = slot_id


class PhotoSlotInactiveError(Exception):
    def __init__(self, slot_id: str) -> None:
        super().__init__(f"photo slot is inactive: {slot_id}")
        self.slot_id = slot_id


class PhotoTypeInvalidError(Exception):
    pass


class PhotoTooLargeError(Exception):
    pass


class PhotoDimensionsTooLargeError(Exception):
    pass


class PhotoStagedMissingError(Exception):
    pass


class PhotoNotFoundError(Exception):
    pass


class PhotoWriteError(Exception):
    pass


class PhotoEditInvalidError(Exception):
    def __init__(self, issues: list[ProjectIssue]) -> None:
        super().__init__("photo edit state is invalid")
        self.issues = issues


class PhotoEditWriteError(Exception):
    pass


# Declaration file errors are defined once in uavshield.projects.declarations
# and re-exported here (via the import above) so that routers import a single
# identity instead of translating between two same-named hierarchies.
# Only save-time errors unique to the project transaction live here.


class DeclarationStagedMissingError(Exception):
    pass


class DeclarationSaveConflictError(Exception):
    pass


class ProjectPathInvalidError(Exception):
    def __init__(self, issues: list[ProjectIssue]) -> None:
        super().__init__("project path is invalid")
        self.issues = issues


class ProjectNotFoundError(Exception):
    pass


class ProjectCorruptError(Exception):
    pass


class ProjectIncompleteError(Exception):
    def __init__(self, missing: str) -> None:
        super().__init__(f"project structure is incomplete: {missing}")
        self.missing = missing


def _field_by_id(catalog: ProjectInfoCatalog) -> dict[str, ProjectInfoField]:
    mapping: dict[str, ProjectInfoField] = {}
    for group in catalog.groups:
        for field in group.fields:
            mapping[field.id] = field
    return mapping


def _slot_by_id(catalog: ProjectInfoCatalog) -> dict[str, tuple[str, ProjectInfoPhotoSlot]]:
    """Map photo slot ID to (photo group ID, slot model)."""
    mapping: dict[str, tuple[str, ProjectInfoPhotoSlot]] = {}
    for group in catalog.groups:
        for field in group.fields:
            if field.field_type != "photo_group":
                continue
            for slot in field.photo_slots:
                mapping[slot.id] = (field.id, slot)
    return mapping


def _photos_or_empty(document: ProjectDocument) -> dict[str, dict[str, str]]:
    photos: dict[str, dict[str, str]] = {group_id: {} for group_id in FIXED_PHOTO_GROUPS}
    for group_id, slots in (document.photos or {}).items():
        if group_id in photos:
            photos[group_id] = {slot_id: name for slot_id, name in slots.items()}
    return photos


def _photo_versions(resolved: Path, photos: dict[str, dict[str, str]]) -> dict[str, dict[str, str]]:
    """The version of each stored photo file, so only a changed photo moves.

    Saving unrelated fields rewrites project.json but never touches a photo
    file, so every preview URL keeps its version and stays cached.
    """
    versions: dict[str, dict[str, str]] = {}
    for group_id, slots in photos.items():
        group_dir = PHOTO_GROUP_DIRS.get(group_id)
        if group_dir is None:
            continue
        group_versions: dict[str, str] = {}
        for slot_id, file_name in slots.items():
            version = image_pipeline.content_version(
                resolved / "project-information" / group_dir / file_name
            )
            if version:
                group_versions[slot_id] = version
        if group_versions:
            versions[group_id] = group_versions
    return versions


def _photo_edits_or_empty(document: ProjectDocument) -> dict[str, dict[str, ImageEditState]]:
    edits: dict[str, dict[str, ImageEditState]] = {group_id: {} for group_id in FIXED_PHOTO_GROUPS}
    for group_id, slots in (document.photo_edits or {}).items():
        if group_id in edits:
            edits[group_id] = dict(slots)
    return edits


def _normalize_value(field_type: str, raw: Any) -> Any | None:
    if raw is None:
        return None
    if field_type == "single_line_text":
        if not isinstance(raw, str):
            raise ValueError("single line text must be a string")
        cleaned = normalize_single_line(raw)
        return cleaned if cleaned != "" else None
    if field_type == "multi_line_text":
        if not isinstance(raw, str):
            raise ValueError("multi line text must be a string")
        cleaned = normalize_multi_line(raw)
        return cleaned if cleaned.strip() != "" else None
    if field_type == "date":
        if not isinstance(raw, str):
            raise ValueError("date must be a string")
        if raw.strip() == "":
            return None
        return normalize_date(raw)
    if field_type == "datetime_hour":
        if not isinstance(raw, str):
            raise ValueError("datetime must be a string")
        if raw.strip() == "":
            return None
        return normalize_datetime_hour(raw)
    if field_type == "name_list":
        if not isinstance(raw, list):
            raise ValueError("name list must be a list")
        cleaned_list = normalize_name_list(raw)  # type: ignore[reportUnknownArgumentType]
        return cleaned_list if cleaned_list else None
    raise ValueError(f"unsupported field type: {field_type}")


def _resolve_parent(raw_parent: str) -> tuple[Path | None, list[ProjectIssue]]:
    parent = Path(raw_parent).expanduser()
    if not parent.is_absolute():
        return None, [
            ProjectIssue(
                field_path="parent_path",
                message_key="errors.projects.parentNotAbsolute",
            )
        ]
    try:
        resolved = parent.resolve()
    except OSError:
        return None, [
            ProjectIssue(
                field_path="parent_path",
                message_key="errors.projects.parentNotFound",
            )
        ]
    if not resolved.exists() or not resolved.is_dir():
        return None, [
            ProjectIssue(
                field_path="parent_path",
                message_key="errors.projects.parentNotFound",
            )
        ]
    try:
        os.listdir(resolved)
    except OSError:
        return None, [
            ProjectIssue(
                field_path="parent_path",
                message_key="errors.projects.parentUnreadable",
            )
        ]
    return resolved, []


REQUIRED_PROJECT_DIRS = (
    "project-information/UAV",
    "project-information/GCS",
    "project-information/ENV",
    "documents/declarations/archive",
    "trash/project-information/UAV",
    "trash/project-information/GCS",
    "trash/project-information/ENV",
    "reports/drafts",
    "reports/final",
    "reports/recovery",
)

REQUIRED_PROJECT_FILES = ("project.json", "reports/index.json")


def resolve_project_path(raw_path: str) -> tuple[Path | None, list[ProjectIssue]]:
    candidate = Path(raw_path).expanduser()
    if not candidate.is_absolute():
        return None, [
            ProjectIssue(
                field_path="path",
                message_key="errors.projects.pathNotAbsolute",
            )
        ]
    try:
        resolved = candidate.resolve()
    except OSError:
        return None, [
            ProjectIssue(
                field_path="path",
                message_key="errors.projects.pathNotFound",
            )
        ]
    if not resolved.exists() or not resolved.is_dir():
        return None, [
            ProjectIssue(
                field_path="path",
                message_key="errors.projects.pathNotFound",
            )
        ]
    try:
        os.listdir(resolved)
    except OSError:
        return None, [
            ProjectIssue(
                field_path="path",
                message_key="errors.projects.pathUnreadable",
            )
        ]
    return resolved, []


def require_project_path(raw_path: str) -> str:
    """The canonical absolute path every project-scoped API is keyed by."""
    resolved, issues = resolve_project_path(raw_path)
    if resolved is None or issues:
        raise ProjectPathInvalidError(issues)
    return str(resolved)


def load_project_document(resolved: Path) -> ProjectDocument:
    """Load project.json and verify the required project folder layout exists."""
    config_path = resolved / "project.json"
    if not config_path.is_file():
        raise ProjectNotFoundError
    try:
        document = ProjectDocument.model_validate(read_json(config_path))
    except (OSError, json.JSONDecodeError, ValidationError, ValueError) as error:
        raise ProjectCorruptError from error
    for relative in REQUIRED_PROJECT_DIRS:
        if not (resolved / relative).is_dir():
            raise ProjectIncompleteError(relative)
    for relative in REQUIRED_PROJECT_FILES:
        if relative == "project.json":
            continue
        if not (resolved / relative).is_file():
            raise ProjectIncompleteError(relative)
    return document


class ProjectService:
    def __init__(
        self,
        standards: StandardsRepository,
        catalogs: ProjectInfoRepository,
        tools: InspectionToolsService,
    ) -> None:
        self._standards = standards
        self._catalogs = catalogs
        self._tools = tools

    def _tool_snapshot(
        self,
        standard: StandardDocument,
        ordered_selection: list[str],
        existing: list[ProjectTool],
    ) -> list[ProjectTool]:
        """Build project tool snapshots for a scope; corrupt catalogs abort the write."""
        try:
            return self._tools.snapshot_for_scope(standard, ordered_selection, existing)
        except ToolCorruptError as error:
            raise ProjectWriteError from error

    def create_project(self, request: ProjectCreateRequest) -> ProjectCreateResponse:
        name_issue = validate_project_name(request.name)
        if name_issue is not None:
            raise ProjectValidationError([name_issue])

        resolved_parent, parent_issues = _resolve_parent(request.parent_path)
        if parent_issues or resolved_parent is None:
            raise ProjectParentInvalidError(parent_issues)
        target = resolved_parent / request.name
        if target.exists():
            raise ProjectTargetExistsError

        try:
            catalog = self._catalogs.get()
        except ProjectInfoCorruptError as error:
            raise ProjectCatalogCorruptError from error
        catalog_issues = self._check_catalog_ready(catalog)
        if catalog_issues:
            raise ProjectCatalogInvalidError(catalog_issues)

        try:
            standard = self._standards.get(request.standard_version_id)
        except StandardNotFoundError as error:
            raise ProjectStandardMissingError from error
        except StandardCorruptError as error:
            raise ProjectStandardCorruptError from error
        if standard.status != "active":
            raise ProjectStandardUnavailableError

        ordered_chapters = [chapter.chapter_id for chapter in standard.chapters]
        chapter_set = set(ordered_chapters)
        if not request.chapter_ids:
            raise ProjectValidationError(
                [ProjectIssue("chapter_ids", "errors.projects.chapterRequired")]
            )
        if len(set(request.chapter_ids)) != len(request.chapter_ids):
            raise ProjectValidationError(
                [ProjectIssue("chapter_ids", "errors.projects.chapterDuplicate")]
            )
        unknown = [value for value in request.chapter_ids if value not in chapter_set]
        if unknown:
            raise ProjectValidationError(
                [ProjectIssue("chapter_ids", "errors.projects.chapterUnknown")]
            )
        ordered_selection = [
            chapter_id for chapter_id in ordered_chapters if chapter_id in request.chapter_ids
        ]

        fields = _field_by_id(catalog)
        normalized_values: dict[str, Any] = {}
        value_issues: list[ProjectIssue] = []
        for field_id, raw in (request.values or {}).items():
            field = fields.get(field_id)
            if field is None or not field.is_active:
                value_issues.append(
                    ProjectIssue(f"values.{field_id}", "errors.projects.fieldUnknown")
                )
                continue
            if field.field_type == "photo_group":
                value_issues.append(
                    ProjectIssue(f"values.{field_id}", "errors.projects.fieldTypeInvalid")
                )
                continue
            try:
                cleaned = _normalize_value(field.field_type, raw)
            except ValueError:
                value_issues.append(
                    ProjectIssue(f"values.{field_id}", "errors.projects.fieldTypeInvalid")
                )
                continue
            if cleaned is not None:
                normalized_values[field_id] = cleaned
        for field_id, field in fields.items():
            if (
                field.field_type == "photo_group"
                or not field.is_active
                or field.requirement != "required_on_create"
            ):
                continue
            if field_id not in normalized_values:
                value_issues.append(
                    ProjectIssue(f"values.{field_id}", "errors.projects.fieldRequired")
                )
        if value_issues:
            raise ProjectValidationError(value_issues)

        project_id = str(uuid.uuid4())
        tool_snapshot = self._tool_snapshot(standard, ordered_selection, [])
        document: dict[str, Any] = {
            "project_id": project_id,
            "name": request.name,
            "standard_id": standard.standard_id,
            "standard_version": standard.version,
            "standard_version_id": standard.standard_version_id,
            "chapter_ids": ordered_selection,
            "values": normalized_values,
            "photos": {group_id: {} for group_id in FIXED_PHOTO_GROUPS},
            "declaration": {"current_path": None, "confirmed_at": None},
            "tools": [tool.model_dump(mode="json") for tool in tool_snapshot],
        }

        created_root = False
        try:
            target.mkdir(parents=False, exist_ok=False)
            created_root = True
            (target / "project-information" / "UAV").mkdir(parents=True, exist_ok=True)
            (target / "project-information" / "GCS").mkdir(parents=True, exist_ok=True)
            (target / "project-information" / "ENV").mkdir(parents=True, exist_ok=True)
            (target / "documents" / "declarations" / "archive").mkdir(parents=True, exist_ok=True)
            (target / "trash" / "project-information" / "UAV").mkdir(parents=True, exist_ok=True)
            (target / "trash" / "project-information" / "GCS").mkdir(parents=True, exist_ok=True)
            (target / "trash" / "project-information" / "ENV").mkdir(parents=True, exist_ok=True)
            (target / "reports" / "drafts").mkdir(parents=True, exist_ok=True)
            (target / "reports" / "final").mkdir(parents=True, exist_ok=True)
            (target / "reports" / "recovery").mkdir(parents=True, exist_ok=True)
            write_json(target / "project.json", document)
            write_json(target / "reports" / "index.json", {"reports": []})
        except (OSError, ValueError) as error:
            if created_root:
                shutil.rmtree(target, ignore_errors=True)
            raise ProjectWriteError from error

        was_locked = standard.structure_locked
        if not was_locked:
            try:
                self._standards.lock_for_first_use(standard.standard_version_id)
            except (
                StandardNotFoundError,
                StandardCorruptError,
                StandardWriteError,
            ) as error:
                shutil.rmtree(target, ignore_errors=True)
                raise ProjectWriteError from error

        return ProjectCreateResponse(
            project_id=project_id,
            name=request.name,
            path=str(target),
            standard_id=standard.standard_id,
            standard_version=standard.version,
            standard_version_id=standard.standard_version_id,
            standard_locked=True,
            chapter_ids=ordered_selection,
            values=normalized_values,
        )

    def open_project(self, raw_path: str) -> ProjectOpenResponse:
        resolved, path_issues = resolve_project_path(raw_path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        document = load_project_document(resolved)
        self._require_bound_standard(document)
        photos = _photos_or_empty(document)
        return ProjectOpenResponse(
            project_id=document.project_id,
            name=document.name,
            path=str(resolved),
            standard_id=document.standard_id,
            standard_version=document.standard_version,
            standard_version_id=document.standard_version_id,
            chapter_ids=list(document.chapter_ids),
            values=dict(document.values),
            photos=photos,
            photo_versions=_photo_versions(resolved, photos),
            photo_edits=_photo_edits_or_empty(document),
            declaration=ProjectDeclaration(
                current_path=document.declaration.current_path,
                confirmed_at=document.declaration.confirmed_at,
            ),
            tools=list(document.tools),
            inspection_period=document.inspection_period,
        )

    def save_project(self, request: ProjectSaveRequest) -> ProjectOpenResponse:
        resolved, path_issues = resolve_project_path(request.path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        # The same lock serializes every project.json read-modify-write, so a
        # full save cannot overwrite a concurrent single-slot photo edit.
        with project_lock(resolved):
            return self._save_project(request, resolved)

    def _save_project(self, request: ProjectSaveRequest, resolved: Path) -> ProjectOpenResponse:
        document = load_project_document(resolved)
        standard = self._require_bound_standard(document)

        name_issue = validate_project_name(request.name)
        if name_issue is not None:
            raise ProjectValidationError([name_issue])

        ordered_chapters = [chapter.chapter_id for chapter in standard.chapters]
        chapter_set = set(ordered_chapters)
        if not request.chapter_ids:
            raise ProjectValidationError(
                [ProjectIssue("chapter_ids", "errors.projects.chapterRequired")]
            )
        if len(set(request.chapter_ids)) != len(request.chapter_ids):
            raise ProjectValidationError(
                [ProjectIssue("chapter_ids", "errors.projects.chapterDuplicate")]
            )
        unknown = [value for value in request.chapter_ids if value not in chapter_set]
        if unknown:
            raise ProjectValidationError(
                [ProjectIssue("chapter_ids", "errors.projects.chapterUnknown")]
            )
        ordered_selection = [
            chapter_id for chapter_id in ordered_chapters if chapter_id in request.chapter_ids
        ]
        requested_period = request.inspection_period
        period_bounds, period_issues = validate_period(
            requested_period.start if requested_period is not None else None,
            requested_period.end if requested_period is not None else None,
            "inspection_period",
        )
        if period_issues:
            raise ProjectValidationError(period_issues)
        inspection_period = (
            InspectionPeriod(start=period_bounds.start, end=period_bounds.end)
            if period_bounds is not None
            else None
        )
        updated_tools = self._tool_snapshot(standard, ordered_selection, document.tools)

        try:
            catalog = self._catalogs.get()
        except ProjectInfoCorruptError as error:
            raise ProjectCatalogCorruptError from error
        catalog_issues = self._check_catalog_ready(catalog)
        if catalog_issues:
            raise ProjectCatalogInvalidError(catalog_issues)

        fields = _field_by_id(catalog)
        stored_values = dict(document.values)
        normalized_values: dict[str, Any] = {}
        value_issues: list[ProjectIssue] = []
        for field_id, raw in (request.values or {}).items():
            field = fields.get(field_id)
            if field is None:
                value_issues.append(
                    ProjectIssue(f"values.{field_id}", "errors.projects.fieldUnknown")
                )
                continue
            if field.field_type == "photo_group":
                value_issues.append(
                    ProjectIssue(f"values.{field_id}", "errors.projects.fieldTypeInvalid")
                )
                continue
            try:
                cleaned = _normalize_value(field.field_type, raw)
            except ValueError:
                stored_raw = stored_values.get(field_id)
                if stored_raw is not None and raw == stored_raw:
                    normalized_values[field_id] = stored_raw
                    continue
                value_issues.append(
                    ProjectIssue(f"values.{field_id}", "errors.projects.fieldTypeInvalid")
                )
                continue
            if cleaned is not None:
                normalized_values[field_id] = cleaned
        if value_issues:
            raise ProjectValidationError(value_issues)

        updated = document.model_copy(
            update={
                "name": request.name,
                "chapter_ids": ordered_selection,
                "values": normalized_values,
                "tools": updated_tools,
                "inspection_period": inspection_period,
            }
        )
        if inspection_period != document.inspection_period:
            # Completed works keep the period they had before the default moved.
            updated = updated.model_copy(
                update={
                    "inspection_work": freeze_completed_works(
                        updated.inspection_work, document.inspection_period
                    )
                }
            )
        # Validate declaration intent before touching any file so that a bad
        # staged reference never leaves photo trash or archive moves behind.
        declaration_plan = self._validate_declaration_intent(resolved, document, request)
        photos = _photos_or_empty(document)
        photo_edits = _photo_edits_or_empty(document)
        trash_moves: list[tuple[Path, Path]] = []
        placed: list[tuple[Path, bool]] = []
        consumed: list[Path] = []
        if request.photo_changes:
            photos, trash_moves, placed, consumed = self._stage_photo_files(
                resolved, photos, request.photo_changes
            )
            # The stored state describes the pixels of the old file, so a
            # replaced or removed slot starts unedited again. Untouched slots
            # keep their own independent state.
            for slot_id, change in request.photo_changes.items():
                if change.action == "keep":
                    continue
                for slots in photo_edits.values():
                    slots.pop(slot_id, None)
            updated = updated.model_copy(update={"photos": photos, "photo_edits": photo_edits})
        else:
            updated = updated.model_copy(update={"photo_edits": photo_edits})
        declaration_archive_moves: list[tuple[Path, Path]] = []
        declaration_placed: list[tuple[Path, bool]] = []
        declaration_consumed: list[Path] = []
        try:
            (
                declaration_rel,
                declaration_confirmed,
                declaration_archive_moves,
                declaration_placed,
                declaration_consumed,
            ) = self._apply_declaration_files(resolved, document, declaration_plan)
        except (
            DeclarationStagedMissingError,
            DeclarationSaveConflictError,
            DeclarationTypeInvalidError,
            DeclarationUnreadableError,
            DeclarationNestedError,
            DeclarationTooLargeError,
        ):
            rollback_files(placed, trash_moves)
            raise
        except (ProjectWriteError, OSError, ValueError) as error:
            # _apply_declaration_files converts file failures to
            # ProjectWriteError after cleaning its own partial moves. Photo
            # moves already succeeded at this point, so roll them back here;
            # otherwise the trash copy and the uncommitted final file remain.
            rollback_files(placed, trash_moves)
            rollback_files(declaration_placed, declaration_archive_moves)
            if isinstance(error, ProjectWriteError):
                raise
            raise ProjectWriteError from error
        if declaration_plan["mode"] != "keep":
            updated = updated.model_copy(
                update={
                    "declaration": ProjectDeclaration(
                        current_path=declaration_rel,
                        confirmed_at=declaration_confirmed,
                    )
                }
            )
        try:
            write_json(resolved / "project.json", updated.model_dump(mode="json"))
        except (OSError, ValueError) as error:
            rollback_files(placed, trash_moves)
            rollback_files(declaration_placed, declaration_archive_moves)
            raise ProjectWriteError from error
        self._consume_staged_files(consumed)
        self._consume_declaration_staged(declaration_consumed)
        return ProjectOpenResponse(
            project_id=updated.project_id,
            name=updated.name,
            path=str(resolved),
            standard_id=updated.standard_id,
            standard_version=updated.standard_version,
            standard_version_id=updated.standard_version_id,
            chapter_ids=list(updated.chapter_ids),
            values=dict(updated.values),
            photos=photos,
            photo_versions=_photo_versions(resolved, photos),
            photo_edits=_photo_edits_or_empty(updated),
            declaration=ProjectDeclaration(
                current_path=updated.declaration.current_path,
                confirmed_at=updated.declaration.confirmed_at,
            ),
            tools=list(updated.tools),
            inspection_period=inspection_period,
        )

    def preview_declaration(
        self, raw_path: str, source_raw: str, current_values: dict[str, Any]
    ) -> DeclarationPreviewResponse:
        from uavshield.declaration_template.scanner import CatalogFieldView

        resolved, path_issues = resolve_project_path(raw_path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        load_project_document(resolved)
        # Declaration errors come directly from uavshield.projects.declarations
        # (single identity re-exported above); no translation layer.
        source = validate_source_path(source_raw)
        try:
            catalog = self._catalogs.get()
        except ProjectInfoCorruptError as error:
            raise ProjectCatalogCorruptError from error
        fields = [
            CatalogFieldView(
                field_id=field.id,
                display_name=field.display_name,
                field_type=field.field_type,
                is_active=field.is_active,
                current_tag=field.declaration_tag,
                history_tags=list(field.declaration_tag_history),
                requirement=field.requirement,
            )
            for group in catalog.groups
            for field in group.fields
        ]
        result = preview_customer_declaration(source, fields, current_values or {})
        if result.nested_detected:
            raise DeclarationNestedError
        from uavshield.projects.models import DeclarationPreviewChange, DeclarationPreviewIssue

        return DeclarationPreviewResponse(
            source_path=str(source),
            changes=[
                DeclarationPreviewChange(
                    field_id=change.field_id,
                    display_name=change.display_name,
                    tag=change.tag,
                    tag_origin=change.tag_origin,
                    field_type=change.field_type,
                    control_count=change.control_count,
                    current_value=change.current_value,
                    document_value=change.document_value,
                    document_values=list(change.document_values),
                    has_conflict=change.has_conflict,
                    conflict_values=list(change.conflict_values),
                    is_deactivated=change.is_deactivated,
                )
                for change in result.changes
            ],
            issues=[
                DeclarationPreviewIssue(kind=issue.kind, tag=issue.tag, detail=dict(issue.detail))
                for issue in result.issues
            ],
        )

    def stage_declaration(self, raw_path: str, source_raw: str) -> DeclarationStageResponse:
        resolved, path_issues = resolve_project_path(raw_path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        document = load_project_document(resolved)
        self._require_bound_standard(document)
        source = validate_source_path(source_raw)
        try:
            content = source.read_bytes()
        except OSError as error:
            raise DeclarationUnreadableError from error
        # Security hardening, not a spec contract: cap bytes and require ZIP
        # magic plus a readable document part (see declarations module).
        if len(content) > MAX_DECLARATION_BYTES:
            raise DeclarationTooLargeError
        if len(content) < 4 or content[:2] != b"PK":
            raise DeclarationTypeInvalidError
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                archive.read("word/document.xml")
        except (zipfile.BadZipFile, KeyError) as error:
            raise DeclarationUnreadableError from error
        if has_nested_controls(content):
            raise DeclarationNestedError
        staged_id = write_staged_declaration(resolved, content)
        return DeclarationStageResponse(
            staged_id=staged_id,
            file_name=source.name,
            size=len(content),
            source_path=str(source),
        )

    def discard_staged_declarations(
        self, raw_path: str, staged_ids: list[str]
    ) -> DeclarationDiscardResponse:
        resolved, path_issues = resolve_project_path(raw_path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        load_project_document(resolved)
        deleted = discard_staged_declarations(resolved, staged_ids or [])
        return DeclarationDiscardResponse(deleted=deleted)

    def stage_photo(
        self, raw_path: str, slot_id: str, filename: str, content_base64: str
    ) -> PhotoStageResponse:
        resolved, path_issues = resolve_project_path(raw_path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        document = load_project_document(resolved)
        self._require_bound_standard(document)

        try:
            catalog = self._catalogs.get()
        except ProjectInfoCorruptError as error:
            raise ProjectCatalogCorruptError from error
        slots = _slot_by_id(catalog)
        located = slots.get(slot_id)
        if located is None:
            raise PhotoSlotUnknownError(slot_id)
        group_id, slot = located
        if not slot.is_active:
            raise PhotoSlotInactiveError(slot_id)

        try:
            content = base64.b64decode(content_base64, validate=True)
        except (binascii.Error, ValueError) as error:
            raise PhotoTypeInvalidError from error
        # Security hardening, not a spec contract: cap bytes and require magic
        # bytes to match the extension (see photos.detect_media).
        if len(content) > MAX_PHOTO_BYTES:
            raise PhotoTooLargeError
        detected = detect_media(filename, content)
        if detected is None:
            raise PhotoTypeInvalidError
        if image_pipeline.exceeds_long_edge(content, MAX_PHOTO_LONG_EDGE):
            raise PhotoDimensionsTooLargeError
        extension, media = detected

        staged_id = uuid.uuid4().hex
        try:
            staging_dir = resolved / STAGING_DIR_NAME
            staging_dir.mkdir(parents=True, exist_ok=True)
            staging_path(resolved, staged_id, extension).write_bytes(content)
        except OSError as error:
            raise PhotoWriteError from error
        return PhotoStageResponse(
            staged_id=staged_id,
            slot_id=slot_id,
            group_id=group_id,
            file_name=Path(filename).name,
            content_type=media,
            size=len(content),
        )

    def discard_staged_photos(self, raw_path: str, staged_ids: list[str]) -> PhotoDiscardResponse:
        resolved, path_issues = resolve_project_path(raw_path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        load_project_document(resolved)
        staging_dir = resolved / STAGING_DIR_NAME
        deleted: list[str] = []
        for staged_id in staged_ids:
            if not is_staged_id(staged_id):
                continue
            for candidate in staging_dir.glob(f"{staged_id}.*"):
                try:
                    candidate.unlink()
                    deleted.append(staged_id)
                except OSError:
                    continue
                break
        return PhotoDiscardResponse(deleted=deleted)

    def save_photo_edit(self, request: PhotoEditRequest) -> PhotoEditResponse:
        """Replace or clear one slot's edit state without a full project save.

        The same project lock and atomic temp-and-replace helper serialize this
        write with a full project save, so neither can overwrite the other's
        change. A failure leaves the previous state and the original photo
        untouched. Only the addressed slot is rewritten; name, values,
        declaration and the other slots stay exactly as stored.
        """
        resolved, path_issues = resolve_project_path(request.path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        with project_lock(resolved):
            return self._save_photo_edit_locked(request, resolved)

    def _save_photo_edit_locked(
        self, request: PhotoEditRequest, resolved: Path
    ) -> PhotoEditResponse:
        document = load_project_document(resolved)
        self._require_bound_standard(document)
        try:
            catalog = self._catalogs.get()
        except ProjectInfoCorruptError as error:
            raise ProjectCatalogCorruptError from error
        located = _slot_by_id(catalog).get(request.slot_id)
        if located is None:
            raise PhotoSlotUnknownError(request.slot_id)
        group_id, _ = located
        photos = _photos_or_empty(document)
        filename = photos.get(group_id, {}).get(request.slot_id)
        if filename is None:
            raise PhotoNotFoundError
        group_dir = PHOTO_GROUP_DIRS.get(group_id)
        if group_dir is None:
            raise PhotoSlotUnknownError(request.slot_id)
        candidate = resolved / "project-information" / group_dir / filename
        try:
            safe = candidate.resolve()
        except OSError:
            raise PhotoNotFoundError from None
        if not safe.is_relative_to(resolved) or not safe.is_file():
            raise PhotoNotFoundError

        edit: ImageEditState | None = request.edit
        if edit is not None:
            issues = validate_image_edit(edit, f"photos.{request.slot_id}.edit")
            if issues:
                raise PhotoEditInvalidError(issues)
            edit = normalize_image_edit(edit)
        photo_edits = _photo_edits_or_empty(document)
        if edit is None:
            photo_edits[group_id].pop(request.slot_id, None)
        else:
            photo_edits[group_id][request.slot_id] = edit
        updated = document.model_copy(update={"photo_edits": photo_edits})
        try:
            write_json(resolved / "project.json", updated.model_dump(mode="json"))
        except (OSError, ValueError) as error:
            raise PhotoEditWriteError from error
        return PhotoEditResponse(slot_id=request.slot_id, edit=edit)

    def photo_content_path(
        self,
        raw_path: str,
        slot_id: str,
        variant: Literal["original", "display", "thumb"] = "display",
    ) -> ServedImage:
        resolved, path_issues = resolve_project_path(raw_path)
        if path_issues or resolved is None:
            raise ProjectPathInvalidError(path_issues)
        document = load_project_document(resolved)
        photos = _photos_or_empty(document)
        for group_id, slots in photos.items():
            if slot_id not in slots:
                continue
            group_dir = PHOTO_GROUP_DIRS.get(group_id)
            if group_dir is None:
                continue
            candidate = resolved / "project-information" / group_dir / slots[slot_id]
            try:
                safe = candidate.resolve()
            except OSError:
                raise PhotoNotFoundError from None
            if not safe.is_relative_to(resolved) or not safe.is_file():
                raise PhotoNotFoundError
            suffix = safe.suffix.lower()
            media = "image/png" if suffix == ".png" else "image/jpeg"
            return resolve_image_variant(
                safe,
                variant,
                derived=True,
                fallback_media_type=media,
            )
        raise PhotoNotFoundError

    def _stage_photo_files(
        self,
        resolved: Path,
        photos: dict[str, dict[str, str]],
        changes: dict[str, PhotoChange],
    ) -> tuple[
        dict[str, dict[str, str]],
        list[tuple[Path, Path]],
        list[tuple[Path, bool]],
        list[Path],
    ]:
        try:
            catalog = self._catalogs.get()
        except ProjectInfoCorruptError as error:
            raise ProjectCatalogCorruptError from error
        catalog_issues = self._check_catalog_ready(catalog)
        if catalog_issues:
            raise ProjectCatalogInvalidError(catalog_issues)
        slots = _slot_by_id(catalog)

        for slot_id, change in changes.items():
            located = slots.get(slot_id)
            if located is None:
                raise PhotoSlotUnknownError(slot_id)
            _, slot = located
            if change.action == "replace":
                if not slot.is_active:
                    raise PhotoSlotInactiveError(slot_id)
                if not change.staged_id or not is_staged_id(change.staged_id):
                    raise PhotoStagedMissingError
                if next((resolved / STAGING_DIR_NAME).glob(f"{change.staged_id}.*"), None) is None:
                    raise PhotoStagedMissingError

        updated_photos: dict[str, dict[str, str]] = {
            group_id: dict(slots_map) for group_id, slots_map in photos.items()
        }
        trash_moves: list[tuple[Path, Path]] = []
        placed: list[tuple[Path, bool]] = []
        consumed: list[Path] = []
        try:
            for slot_id, change in changes.items():
                if change.action == "keep":
                    continue
                group_id, _ = slots[slot_id]
                group_dir = resolved / "project-information" / PHOTO_GROUP_DIRS[group_id]
                group_dir.mkdir(parents=True, exist_ok=True)
                current_name = updated_photos[group_id].pop(slot_id, None)
                if current_name is not None:
                    current_path = group_dir / current_name
                    if current_path.is_file():
                        trash_dir = (
                            resolved / "trash" / "project-information" / PHOTO_GROUP_DIRS[group_id]
                        )
                        moved = move_to_trash(current_path, trash_dir, slot_id)
                        trash_moves.append((moved, current_path))
                    image_pipeline.remove_derived(current_path)
                if change.action == "remove" or change.staged_id is None:
                    continue
                staged_file = next(
                    (resolved / STAGING_DIR_NAME).glob(f"{change.staged_id}.*"), None
                )
                if staged_file is None:
                    raise PhotoStagedMissingError
                final = group_dir / unique_final_name(slot_id, staged_file.suffix.lower())
                existed = final.is_file()
                # A leftover thumb from an earlier file with this slot name can
                # never be served for the new pixels; it is rebuilt on demand.
                image_pipeline.remove_derived(final)
                try:
                    shutil.copy2(staged_file, final)
                except OSError:
                    # A failed copy must not leave a new partial file behind.
                    # When the target already existed (locked overwrite), keep
                    # it so the formal photo is never deleted by cleanup.
                    if not existed:
                        with contextlib.suppress(OSError):
                            final.unlink(missing_ok=True)
                    raise
                placed.append((final, existed))
                consumed.append(staged_file)
                updated_photos[group_id][slot_id] = final.name
            return updated_photos, trash_moves, placed, consumed
        except PhotoStagedMissingError, PhotoSlotUnknownError, PhotoSlotInactiveError:
            rollback_files(placed, trash_moves)
            raise
        except (OSError, ValueError) as error:
            rollback_files(placed, trash_moves)
            raise ProjectWriteError from error

    @staticmethod
    def _consume_staged_files(consumed: list[Path]) -> None:
        for staged in consumed:
            try:
                staged.unlink(missing_ok=True)
            except OSError:
                continue
            parent = staged.parent
            try:
                parent.rmdir()
            except OSError:
                continue

    @staticmethod
    def _consume_declaration_staged(consumed: list[Path]) -> None:
        for staged in consumed:
            try:
                staged.unlink(missing_ok=True)
            except OSError:
                continue
            parent = staged.parent
            try:
                parent.rmdir()
            except OSError:
                continue

    def _validate_declaration_intent(
        self, resolved: Path, document: ProjectDocument, request: ProjectSaveRequest
    ) -> dict[str, Any]:
        staged_id = request.declaration_staged_id
        file_name = request.declaration_file_name
        remove = bool(request.declaration_remove)
        if remove and staged_id is not None:
            raise DeclarationSaveConflictError("cannot promote and remove at once")
        if staged_id is None:
            return {"mode": "remove" if remove else "keep"}
        if not is_declaration_staged_id(staged_id):
            raise DeclarationStagedMissingError(staged_id)
        staged_file = declaration_staging_path(resolved, staged_id)
        if not staged_file.is_file():
            raise DeclarationStagedMissingError(staged_id)
        sanitized = sanitize_declaration_file_name(file_name)
        try:
            content = staged_file.read_bytes()
        except OSError as error:
            raise ProjectWriteError from error
        validate_staged_content(content)
        return {"mode": "promote", "staged_id": staged_id, "file_name": sanitized}

    def _current_declaration_abs(self, resolved: Path, document: ProjectDocument) -> Path | None:
        current_rel = document.declaration.current_path
        if not current_rel:
            return None
        candidate = resolved / current_rel
        try:
            declarations_root = (resolved / DECLARATION_DIR_NAME).resolve()
            safe = candidate.resolve()
        except OSError:
            return None
        if not safe.is_relative_to(declarations_root) or not safe.is_relative_to(resolved):
            return None
        if not safe.is_file():
            return None
        return safe

    def _apply_declaration_files(
        self, resolved: Path, document: ProjectDocument, plan: dict[str, Any]
    ) -> tuple[
        str | None, str | None, list[tuple[Path, Path]], list[tuple[Path, bool]], list[Path]
    ]:
        mode = plan.get("mode", "keep")
        if mode == "keep":
            return (
                document.declaration.current_path,
                document.declaration.confirmed_at,
                [],
                [],
                [],
            )
        archive_moves: list[tuple[Path, Path]] = []
        placed: list[tuple[Path, bool]] = []
        consumed: list[Path] = []
        try:
            if mode == "remove":
                current_abs = self._current_declaration_abs(resolved, document)
                if current_abs is not None:
                    archive_dir = resolved / DECLARATION_ARCHIVE_DIR_NAME
                    moved = move_to_archive(current_abs, archive_dir)
                    archive_moves.append((moved, current_abs))
                return None, None, archive_moves, placed, consumed
            staged_id = plan["staged_id"]
            file_name = plan["file_name"]
            staged_file = declaration_staging_path(resolved, staged_id)
            if not staged_file.is_file():
                raise DeclarationStagedMissingError(staged_id)
            current_abs = self._current_declaration_abs(resolved, document)
            if current_abs is not None:
                archive_dir = resolved / DECLARATION_ARCHIVE_DIR_NAME
                moved = move_to_archive(current_abs, archive_dir)
                archive_moves.append((moved, current_abs))
            target_dir = resolved / DECLARATION_DIR_NAME
            target_dir.mkdir(parents=True, exist_ok=True)
            target = target_dir / file_name
            existed = target.is_file()
            try:
                shutil.copy2(staged_file, target)
            except OSError:
                if not existed:
                    with contextlib.suppress(OSError):
                        target.unlink(missing_ok=True)
                raise
            placed.append((target, existed))
            consumed.append(staged_file)
            confirmed_at = datetime.now(TAIPEI_TIMEZONE).isoformat()
            relative = f"{DECLARATION_DIR_NAME}/{file_name}"
            return relative, confirmed_at, archive_moves, placed, consumed
        except (
            DeclarationStagedMissingError,
            DeclarationSaveConflictError,
            DeclarationTypeInvalidError,
            DeclarationUnreadableError,
            DeclarationNestedError,
            DeclarationTooLargeError,
        ):
            rollback_files(placed, archive_moves)
            raise
        except (OSError, ValueError) as error:
            rollback_files(placed, archive_moves)
            raise ProjectWriteError from error

    def _require_bound_standard(self, document: ProjectDocument):  # type: ignore[no-untyped-def]
        try:
            standard = self._standards.get(document.standard_version_id)
        except StandardNotFoundError as error:
            raise ProjectStandardMissingError from error
        except StandardCorruptError as error:
            raise ProjectStandardCorruptError from error
        if (
            standard.standard_id != document.standard_id
            or standard.version != document.standard_version
        ):
            raise ProjectStandardMissingError
        return standard

    def _check_catalog_ready(self, catalog: ProjectInfoCatalog) -> list[ProjectIssue]:
        found: set[str] = set()
        active_slots: dict[str, int] = {group_id: 0 for group_id in FIXED_PHOTO_GROUPS}
        for group in catalog.groups:
            for field in group.fields:
                if field.id in FIXED_PHOTO_GROUPS:
                    found.add(field.id)
                    if field.field_type != "photo_group" or not field.is_active:
                        return [ProjectIssue("catalog", "errors.projects.catalogInvalid")]
                    for slot in field.photo_slots:
                        if slot.is_active:
                            active_slots[field.id] += 1
        if any(group_id not in found for group_id in FIXED_PHOTO_GROUPS):
            return [ProjectIssue("catalog", "errors.projects.catalogInvalid")]
        if any(count == 0 for count in active_slots.values()):
            return [ProjectIssue("catalog", "errors.projects.catalogInvalid")]
        return []
