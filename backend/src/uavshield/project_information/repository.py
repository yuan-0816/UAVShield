"""Filesystem-backed project information catalog."""

import json
from pathlib import Path

from pydantic import ValidationError

from uavshield.project_information.models import (
    ProjectInfoCatalog,
    ProjectInfoCatalogUpdate,
    ProjectInfoField,
    ProjectInfoGroup,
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
        issues = validate_catalog_update(update)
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
                            # Validated above; safe for the narrowed Literal type.
                            field_type=field.field_type,  # type: ignore[arg-type]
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
