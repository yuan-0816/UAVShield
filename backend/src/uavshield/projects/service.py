"""Atomic project creation with first-use standard locking."""

from __future__ import annotations

import os
import shutil
import uuid
from pathlib import Path
from typing import Any

from uavshield.project_information.models import ProjectInfoCatalog, ProjectInfoField
from uavshield.project_information.repository import (
    ProjectInfoCorruptError,
    ProjectInfoRepository,
)
from uavshield.projects.models import ProjectCreateRequest, ProjectCreateResponse
from uavshield.projects.validation import (
    ProjectIssue,
    normalize_date,
    normalize_datetime_hour,
    normalize_multi_line,
    normalize_name_list,
    normalize_single_line,
    validate_project_name,
)
from uavshield.standards.repository import (
    StandardCorruptError,
    StandardNotFoundError,
    StandardsRepository,
    StandardWriteError,
)
from uavshield.storage import write_json

FIXED_PHOTO_GROUPS = ("uav.photos", "gcs.photos", "environment.photos")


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


def _field_by_id(catalog: ProjectInfoCatalog) -> dict[str, ProjectInfoField]:
    mapping: dict[str, ProjectInfoField] = {}
    for group in catalog.groups:
        for field in group.fields:
            mapping[field.id] = field
    return mapping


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


class ProjectService:
    def __init__(
        self,
        standards: StandardsRepository,
        catalogs: ProjectInfoRepository,
    ) -> None:
        self._standards = standards
        self._catalogs = catalogs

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
