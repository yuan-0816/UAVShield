"""Filesystem-backed inspection standard catalog."""

import json
import uuid
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from pydantic import ValidationError

from uavshield.standards.activation import StandardIssue, validate_for_activation
from uavshield.standards.errata import apply_errata
from uavshield.standards.models import (
    StandardCatalog,
    StandardDocument,
    StandardDraftUpdate,
    StandardErrata,
    StandardGroup,
    StandardVersionSummary,
)
from uavshield.standards.validation import DraftFieldError, normalize_version, version_sort_key
from uavshield.storage import read_json, write_json

TAIPEI_TIMEZONE = ZoneInfo("Asia/Taipei")

DraftValidator = Callable[[StandardDraftUpdate, StandardDocument], None]


class StandardNotFoundError(Exception):
    """Raised when a standard version does not exist in the catalog."""


class StandardCorruptError(Exception):
    """Raised when a catalog file cannot be read as a valid standard document."""


class StandardNotEditableError(Exception):
    """Raised when a standard version is no longer an editable draft."""


class StandardIdentityConflictError(Exception):
    """Raised when another version already uses the same formal identity."""


class StandardIdentityFixedError(Exception):
    """Raised when a copied draft tries to change its inherited standard_id."""


class StandardStructureLockedError(Exception):
    """Raised when a lifecycle operation is forbidden for a locked version."""


class StandardStatusConflictError(Exception):
    """Raised when a lifecycle operation does not fit the current status."""


class StandardNotDeactivatableError(Exception):
    """Raised when an unlocked active version is asked to deactivate."""


class StandardCopyUnavailableError(Exception):
    """Raised when an unidentified draft cannot seed a new version."""


class StandardActivationError(Exception):
    """Raised when a draft cannot be activated because content is incomplete."""

    def __init__(self, issues: list[StandardIssue]) -> None:
        super().__init__("standard is not valid for activation")
        self.issues = issues


class StandardWriteError(Exception):
    """Raised when a standard document cannot be written to disk."""


class StandardNotLockedError(Exception):
    """Raised when errata is attempted on a version without a locked structure."""


class StandardsRepository:
    def __init__(self, data_dir: Path) -> None:
        self._root_dir = data_dir / "inspection-standards"
        self._drafts_dir = self._root_dir / "drafts"
        self._archive_dir = self._root_dir / "archive"
        self._draft_validator: DraftValidator | None = None

    def set_draft_validator(self, validator: DraftValidator) -> None:
        """Inject cross-module draft rules, such as global tool link checks."""
        self._draft_validator = validator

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
                            release_date=document.release_date,
                            doc_moda_no=document.doc_moda_no,
                            doc_motc_no=document.doc_motc_no,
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
        return [document for _, document in self._entries()]

    def _entries(self) -> list[tuple[Path, StandardDocument]]:
        entries: list[tuple[Path, StandardDocument]] = []
        for directory in (self._drafts_dir, self._root_dir):
            if not directory.is_dir():
                continue
            for path in sorted(directory.glob("*.json")):
                try:
                    entries.append((path, self._read(path)))
                except FileNotFoundError:
                    continue
        return entries

    def _locate(self, standard_version_id: str) -> tuple[Path, StandardDocument]:
        for path, document in self._entries():
            if document.standard_version_id == standard_version_id:
                return path, document
        raise StandardNotFoundError

    def _target_path(self, document: StandardDocument) -> Path:
        if document.status == "draft":
            return self._drafts_dir / f"{document.standard_version_id}.json"
        return self._root_dir / f"{document.standard_id}-{document.version}.json"

    def create_draft(self) -> StandardDocument:
        document = StandardDocument(
            standard_version_id=str(uuid.uuid4()),
            standard_id="",
            name="",
            version="",
            release_date="",
            doc_moda_no="",
            doc_motc_no="",
            status="draft",
            structure_locked=False,
            locked_at=None,
            last_corrected_at=None,
            chapters=[],
        )
        self._write(document)
        return document

    def get(self, standard_version_id: str) -> StandardDocument:
        _, document = self._locate(standard_version_id)
        return document

    def update_draft(
        self, standard_version_id: str, update: StandardDraftUpdate
    ) -> StandardDocument:
        path, document = self._locate(standard_version_id)
        if document.status != "draft" or document.structure_locked:
            raise StandardNotEditableError
        if (
            document.copied_from_standard_version_id is not None
            and update.standard_id != document.standard_id
        ):
            raise StandardIdentityFixedError
        if (
            update.standard_id
            and update.version
            and self._identity_is_taken(
                update.standard_id, update.version, except_id=standard_version_id
            )
        ):
            raise StandardIdentityConflictError
        if self._draft_validator is not None:
            self._draft_validator(update, document)

        updated = document.model_copy(
            update={
                "name": update.name,
                "standard_id": update.standard_id,
                "version": update.version,
                "release_date": update.release_date,
                "doc_moda_no": update.doc_moda_no,
                "doc_motc_no": update.doc_motc_no,
                "chapters": update.chapters,
            }
        )
        self._write(updated, previous_path=path)
        return updated

    def activate(self, standard_version_id: str) -> StandardDocument:
        path, document = self._locate(standard_version_id)
        if document.status == "active":
            raise StandardStatusConflictError
        issues = (
            []
            if document.structure_locked
            else validate_for_activation(document, self.list_documents())
        )
        if issues:
            raise StandardActivationError(issues)
        updated = document.model_copy(update={"status": "active"})
        self._write(updated, previous_path=path)
        return updated

    def deactivate(self, standard_version_id: str) -> StandardDocument:
        path, document = self._locate(standard_version_id)
        if document.status != "active":
            raise StandardStatusConflictError
        if not document.structure_locked:
            raise StandardNotDeactivatableError
        updated = document.model_copy(update={"status": "inactive"})
        self._write(updated, previous_path=path)
        return updated

    def return_to_draft(self, standard_version_id: str) -> StandardDocument:
        path, document = self._locate(standard_version_id)
        if document.structure_locked:
            raise StandardStructureLockedError
        if document.status != "active":
            raise StandardStatusConflictError
        updated = document.model_copy(update={"status": "draft"})
        self._write(updated, previous_path=path)
        return updated

    def copy_version(self, standard_version_id: str, version: str) -> StandardDocument:
        _, source = self._locate(standard_version_id)
        if source.standard_id == "":
            raise StandardCopyUnavailableError
        if version == "":
            raise DraftFieldError("version", "errors.standards.versionRequired")
        normalize_version(version)
        if self._identity_is_taken(source.standard_id, version, except_id=""):
            raise StandardIdentityConflictError

        copied = source.model_copy(
            deep=True,
            update={
                "standard_version_id": str(uuid.uuid4()),
                "version": version,
                "status": "draft",
                "structure_locked": False,
                "locked_at": None,
                "last_corrected_at": None,
                "copied_from_standard_version_id": source.standard_version_id,
            },
        )
        self._write(copied)
        return copied

    def delete(self, standard_version_id: str) -> None:
        path, document = self._locate(standard_version_id)
        if document.structure_locked:
            raise StandardStructureLockedError
        try:
            path.unlink()
        except OSError as error:
            raise StandardWriteError from error

    def lock_for_first_use(self, standard_version_id: str) -> StandardDocument:
        path, document = self._locate(standard_version_id)
        if document.structure_locked:
            return document
        if document.status != "active":
            raise StandardStatusConflictError
        locked = document.model_copy(
            update={
                "structure_locked": True,
                "locked_at": datetime.now(TAIPEI_TIMEZONE),
            }
        )
        self._write(locked, previous_path=path)
        return locked

    def correct(self, standard_version_id: str, errata: StandardErrata) -> StandardDocument:
        path, document = self._locate(standard_version_id)
        if not document.structure_locked:
            raise StandardNotLockedError

        corrected_at = datetime.now(TAIPEI_TIMEZONE)
        corrected = apply_errata(document, errata, corrected_at)
        archive_path = self._archive_path(document, corrected_at)
        try:
            write_json(archive_path, document.model_dump(mode="json"))
        except OSError as error:
            raise StandardWriteError from error

        try:
            self._write(corrected, previous_path=path)
        except StandardWriteError:
            archive_path.unlink(missing_ok=True)
            raise
        return corrected

    def _archive_path(self, document: StandardDocument, corrected_at: datetime) -> Path:
        base = (
            f"{document.standard_id}-{document.version}-"
            f"{corrected_at:%Y%m%dT%H%M%S}{corrected_at.microsecond // 1000:03d}"
        )
        candidate = self._archive_dir / f"{base}.json"
        suffix = 1
        while candidate.exists():
            candidate = self._archive_dir / f"{base}-{suffix}.json"
            suffix += 1
        return candidate

    def _identity_is_taken(self, standard_id: str, version: str, *, except_id: str) -> bool:
        return any(
            document.standard_version_id != except_id
            and document.standard_id == standard_id
            and document.version == version
            for document in self.list_documents()
        )

    def _read(self, path: Path) -> StandardDocument:
        try:
            return StandardDocument.model_validate(read_json(path))
        except FileNotFoundError:
            raise
        except (OSError, json.JSONDecodeError, ValidationError) as error:
            raise StandardCorruptError(path.name) from error

    def _write(self, document: StandardDocument, *, previous_path: Path | None = None) -> None:
        path = self._target_path(document)
        try:
            write_json(path, document.model_dump(mode="json"))
            if previous_path is not None and previous_path != path:
                previous_path.unlink(missing_ok=True)
        except OSError as error:
            raise StandardWriteError from error
