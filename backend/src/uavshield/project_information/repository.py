"""Filesystem-backed project information catalog."""

import json
import secrets
from pathlib import Path

from pydantic import ValidationError

from uavshield.project_information.models import (
    ProjectInfoCatalog,
    ProjectInfoCatalogUpdate,
    ProjectInfoField,
    ProjectInfoGroup,
    ProjectInfoPhotoSlot,
)
from uavshield.project_information.validation import CatalogIssue, validate_catalog_update
from uavshield.storage import read_json, write_json


class ProjectInfoNotFoundError(Exception):
    """Raised when the catalog file is missing in an unexpected place."""


class ProjectInfoCorruptError(Exception):
    """Raised when the catalog file cannot be read as a valid catalog."""


class ProjectInfoValidationError(Exception):
    """Raised when a whole-catalog update fails validation."""

    def __init__(self, issues: list[CatalogIssue]) -> None:
        super().__init__("project information catalog is invalid")
        self.issues = issues


class ProjectInfoWriteError(Exception):
    """Raised when the catalog cannot be written to disk."""


def _generate_group_id(used: set[str]) -> str:
    """Generate a short lowercase-alphanumeric group id not in ``used``."""
    while True:
        candidate = "g" + secrets.token_hex(4)
        if candidate not in used:
            used.add(candidate)
            return candidate


def _generate_field_id(used: set[str]) -> str:
    """Generate a short lowercase-alphanumeric field id not in ``used``."""
    while True:
        candidate = "f" + secrets.token_hex(4)
        if candidate not in used:
            used.add(candidate)
            return candidate


def _merge_history(
    old_current: str | None,
    old_history: list[str],
    new_current: str | None,
    new_history: list[str],
) -> list[str]:
    merged: list[str] = []
    seen: set[str] = set()
    for tag in [*old_history, old_current, *new_history]:
        if tag is None or tag == "" or tag == new_current or tag in seen:
            continue
        seen.add(tag)
        merged.append(tag)
    return merged


class ProjectInfoRepository:
    def __init__(self, data_dir: Path) -> None:
        self._path = data_dir / "project-information" / "catalog.json"

    def get(self) -> ProjectInfoCatalog:
        if not self._path.is_file():
            return ProjectInfoCatalog(groups=[])
        try:
            return ProjectInfoCatalog.model_validate(read_json(self._path))
        except (OSError, json.JSONDecodeError, ValidationError) as error:
            raise ProjectInfoCorruptError from error

    def save(self, update: ProjectInfoCatalogUpdate) -> ProjectInfoCatalog:
        old: ProjectInfoCatalog | None = None
        if self._path.is_file():
            try:
                old = ProjectInfoCatalog.model_validate(read_json(self._path))
            except OSError, json.JSONDecodeError, ValidationError:
                old = None

        old_by_id: dict[str, ProjectInfoField] = {}
        if old is not None:
            for old_group in old.groups:
                for old_field in old_group.fields:
                    old_by_id[old_field.id] = old_field

        used_group_ids = {group.id for group in update.groups if group.id != ""}
        for group in update.groups:
            if group.id == "":
                group.id = _generate_group_id(used_group_ids)

        used_field_ids = {
            field.id for group in update.groups for field in group.fields if field.id != ""
        }
        for group in update.groups:
            for field in group.fields:
                if field.id == "":
                    field.id = _generate_field_id(used_field_ids)

        for group in update.groups:
            for field in group.fields:
                new_current = field.declaration_tag if field.declaration_tag != "" else None
                field.declaration_tag = new_current
                cleaned_history: list[str] = []
                for tag in field.declaration_tag_history:
                    if tag is None or tag == "":  # type: ignore[unreachable]
                        continue
                    if tag not in cleaned_history:
                        cleaned_history.append(tag)
                field.declaration_tag_history = cleaned_history
                old_field = old_by_id.get(field.id)
                if old_field is not None:
                    field.declaration_tag_history = _merge_history(
                        old_field.declaration_tag,
                        list(old_field.declaration_tag_history),
                        new_current,
                        cleaned_history,
                    )

        issues = validate_catalog_update(update, old)
        if issues:
            raise ProjectInfoValidationError(issues)
        catalog = ProjectInfoCatalog(
            groups=[
                ProjectInfoGroup(
                    id=group.id,
                    display_name=group.display_name,
                    fields=[
                        ProjectInfoField(
                            id=field.id,
                            display_name=field.display_name,
                            # Validated above; safe for the narrowed Literal types.
                            field_type=field.field_type,  # type: ignore[arg-type]
                            requirement=field.requirement,  # type: ignore[arg-type]
                            declaration_tag=field.declaration_tag,
                            declaration_tag_history=list(field.declaration_tag_history),
                            is_active=field.is_active,
                            photo_slots=[
                                ProjectInfoPhotoSlot(
                                    id=slot.id,
                                    display_name=slot.display_name,
                                    requirement=slot.requirement,  # type: ignore[arg-type]
                                    is_active=slot.is_active,
                                )
                                for slot in field.photo_slots
                            ],
                        )
                        for field in group.fields
                    ],
                )
                for group in update.groups
            ]
        )
        try:
            write_json(self._path, catalog.model_dump(mode="json"))
        except OSError as error:
            raise ProjectInfoWriteError from error
        return catalog
