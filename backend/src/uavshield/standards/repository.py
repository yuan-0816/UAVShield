"""Filesystem-backed inspection standard catalog."""

import json
import uuid
from pathlib import Path

from pydantic import ValidationError

from uavshield.standards.models import (
    StandardCatalog,
    StandardDocument,
    StandardDraftUpdate,
    StandardGroup,
    StandardVersionSummary,
)
from uavshield.standards.validation import version_sort_key
from uavshield.storage import read_json, write_json


class StandardNotFoundError(Exception):
    """Raised when a standard version does not exist in the catalog."""


class StandardCorruptError(Exception):
    """Raised when a catalog file cannot be read as a valid standard document."""


class StandardNotEditableError(Exception):
    """Raised when a standard version is no longer an editable draft."""


class StandardIdentityConflictError(Exception):
    """Raised when another version already uses the same formal identity."""


class StandardWriteError(Exception):
    """Raised when a standard document cannot be written to disk."""


class StandardsRepository:
    def __init__(self, data_dir: Path) -> None:
        self._drafts_dir = data_dir / "inspection-standards" / "drafts"

    def catalog(self) -> StandardCatalog:
        grouped: dict[str, list[StandardDocument]] = {}
        for document in self.list_documents():
            grouped.setdefault(document.standard_id, []).append(document)

        groups: list[StandardGroup] = []
        for standard_id in sorted(grouped, key=lambda value: (value == "", value)):
            versions = sorted(
                grouped[standard_id],
                key=lambda document: (
                    version_sort_key(document.version),
                    document.standard_version_id,
                ),
                reverse=True,
            )
            groups.append(
                StandardGroup(
                    standard_id=standard_id,
                    versions=[
                        StandardVersionSummary(
                            standard_version_id=document.standard_version_id,
                            name=document.name,
                            version=document.version,
                            status=document.status,
                            structure_locked=document.structure_locked,
                            locked_at=document.locked_at,
                            last_corrected_at=document.last_corrected_at,
                        )
                        for document in versions
                    ],
                )
            )
        return StandardCatalog(groups=groups)

    def list_documents(self) -> list[StandardDocument]:
        if not self._drafts_dir.is_dir():
            return []
        return [self._read(path) for path in sorted(self._drafts_dir.glob("*.json"))]

    def create_draft(self) -> StandardDocument:
        document = StandardDocument(
            standard_version_id=str(uuid.uuid4()),
            standard_id="",
            name="",
            version="",
            status="draft",
            structure_locked=False,
            locked_at=None,
            last_corrected_at=None,
            chapters=[],
        )
        self._write(document)
        return document

    def get(self, standard_version_id: str) -> StandardDocument:
        path = self._path_for(standard_version_id)
        if path is None or not path.is_file():
            raise StandardNotFoundError
        return self._read(path)

    def update_draft(
        self, standard_version_id: str, update: StandardDraftUpdate
    ) -> StandardDocument:
        document = self.get(standard_version_id)
        if document.status != "draft" or document.structure_locked:
            raise StandardNotEditableError
        if (
            update.standard_id
            and update.version
            and self._identity_is_taken(
                update.standard_id, update.version, except_id=standard_version_id
            )
        ):
            raise StandardIdentityConflictError

        updated = document.model_copy(
            update={
                "name": update.name,
                "standard_id": update.standard_id,
                "version": update.version,
                "chapters": update.chapters,
            }
        )
        self._write(updated)
        return updated

    def _identity_is_taken(self, standard_id: str, version: str, *, except_id: str) -> bool:
        return any(
            document.standard_version_id != except_id
            and document.standard_id == standard_id
            and document.version == version
            for document in self.list_documents()
        )

    def _path_for(self, standard_version_id: str) -> Path | None:
        try:
            identifier = uuid.UUID(standard_version_id)
        except ValueError:
            return None
        if str(identifier) != standard_version_id:
            return None
        return self._drafts_dir / f"{identifier}.json"

    def _read(self, path: Path) -> StandardDocument:
        try:
            return StandardDocument.model_validate(read_json(path))
        except (OSError, json.JSONDecodeError, ValidationError) as error:
            raise StandardCorruptError(path.name) from error

    def _write(self, document: StandardDocument) -> None:
        path = self._path_for(document.standard_version_id)
        if path is None:
            raise StandardWriteError
        try:
            write_json(path, document.model_dump(mode="json"))
        except OSError as error:
            raise StandardWriteError from error
