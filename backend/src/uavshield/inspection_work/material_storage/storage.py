"""Physical material paths and file operations.

Every file system path for test item material lives behind this sub-module:
the frontend only ever sends stable identifiers, never a local path.
"""

from __future__ import annotations

import contextlib
import os
import re
import shutil
from pathlib import Path, PurePosixPath

MATERIALS_DIR_NAME = "inspection-materials"
UPLOAD_JOBS_DIR_NAME = ".upload-jobs"
PHOTOS_DIR_NAME = "photos"
FILES_DIR_NAME = "files"
TRASH_DIR_NAME = "trash"
HEAD_BYTES = 64

_SEGMENT_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")
_SUFFIX_PATTERN = re.compile(r"^\.[A-Za-z0-9]{1,10}$")


class MaterialWriteError(Exception):
    """The material file could not be staged, promoted, or removed."""


class MaterialTooLargeError(Exception):
    """One file exceeds the byte limit of the bucket it belongs to."""

    def __init__(self, limit_bytes: int, kind: str) -> None:
        super().__init__("material exceeds its single-file byte limit")
        self.limit_bytes = limit_bytes
        self.kind = kind


class MaterialDestinationInvalidError(Exception):
    """A destination identifier cannot be used as a project folder segment."""


class MaterialPathInvalidError(Exception):
    """A stored relative path does not point inside the project material area."""


def safe_suffix(filename: str) -> str:
    """Keep a plain ASCII suffix for the file room; never build a path from it."""
    suffix = Path(filename.replace("\\", "/")).suffix.lower()
    return suffix if _SUFFIX_PATTERN.match(suffix) else ""


class MaterialStorage:
    """Owns the material folder layout of one project."""

    def __init__(self, project_root: Path) -> None:
        self._root = project_root

    @staticmethod
    def _segment(value: str) -> str:
        if not _SEGMENT_PATTERN.match(value):
            raise MaterialDestinationInvalidError
        return value

    def target_dir(self, test_item_id: str, target: str) -> Path:
        return self._root / MATERIALS_DIR_NAME / self._segment(test_item_id) / self._segment(target)

    def upload_job_path(self, upload_id: str) -> Path:
        """Temporary chunk file of one resumable upload job."""
        return (
            self._root
            / MATERIALS_DIR_NAME
            / UPLOAD_JOBS_DIR_NAME
            / f"{self._segment(upload_id)}.part"
        )

    def ensure_upload_job_dir(self) -> None:
        try:
            (self._root / MATERIALS_DIR_NAME / UPLOAD_JOBS_DIR_NAME).mkdir(
                parents=True, exist_ok=True
            )
        except OSError as error:
            raise MaterialWriteError from error

    def clear_upload_job_files(self) -> int:
        """Remove every staged chunk file; no live job may still own one."""
        directory = self._root / MATERIALS_DIR_NAME / UPLOAD_JOBS_DIR_NAME
        if not directory.is_dir():
            return 0
        removed = 0
        try:
            candidates = list(directory.glob("*.part"))
        except OSError:
            return 0
        for path in candidates:
            with contextlib.suppress(OSError):
                path.unlink()
                removed += 1
        return removed

    def promote_staged_path(
        self, staged_path: Path, test_item_id: str, target: str, kind: str, stored_filename: str
    ) -> Path:
        """Move an already written upload job file into the material area."""
        bucket = PHOTOS_DIR_NAME if kind == "photo" else FILES_DIR_NAME
        destination_dir = self.target_dir(test_item_id, target) / bucket
        destination = destination_dir / stored_filename
        try:
            destination_dir.mkdir(parents=True, exist_ok=True)
            os.replace(staged_path, destination)
        except OSError as error:
            raise MaterialWriteError from error
        return destination

    def relative_path(self, test_item_id: str, target: str, kind: str, name: str) -> str:
        bucket = PHOTOS_DIR_NAME if kind == "photo" else FILES_DIR_NAME
        parts = (
            MATERIALS_DIR_NAME,
            self._segment(test_item_id),
            self._segment(target),
            bucket,
            name,
        )
        return "/".join(parts)

    @staticmethod
    def _bucket_name(kind: str) -> str:
        return PHOTOS_DIR_NAME if kind == "photo" else FILES_DIR_NAME

    def material_dir(self, test_item_id: str, target: str, kind: str) -> Path:
        """The photo area or file room of one test item and inspection target."""
        return self.target_dir(test_item_id, target) / self._bucket_name(kind)

    def trash_dir(self, test_item_id: str, target: str, kind: str, date: str) -> Path:
        """One target's own trash folder for a deletion date and a class."""
        return (
            self.target_dir(test_item_id, target)
            / TRASH_DIR_NAME
            / self._segment(date)
            / self._bucket_name(kind)
        )

    def trash_relative_path(
        self, test_item_id: str, target: str, kind: str, date: str, name: str
    ) -> str:
        parts = (
            MATERIALS_DIR_NAME,
            self._segment(test_item_id),
            self._segment(target),
            TRASH_DIR_NAME,
            self._segment(date),
            self._bucket_name(kind),
            name,
        )
        return "/".join(parts)

    def move_file(self, source: Path, destination: Path) -> None:
        """Rename one promoted file to its destination inside the same project."""
        try:
            destination.parent.mkdir(parents=True, exist_ok=True)
            os.replace(source, destination)
        except OSError as error:
            raise MaterialWriteError from error

    def clone_file(
        self, source_relative_path: str, test_item_id: str, target: str, kind: str, name: str
    ) -> str:
        """Copy one existing material into another target folder (ticket 16)."""
        try:
            source = self.resolve(source_relative_path)
            destination_dir = self.material_dir(test_item_id, target, kind)
            destination_dir.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, destination_dir / name)
        except (OSError, MaterialPathInvalidError) as error:
            raise MaterialWriteError from error
        return self.relative_path(test_item_id, target, kind, name)

    def resolve(self, relative_path: str) -> Path:
        """Resolve a stored relative path, rejecting anything outside the area."""
        pure = PurePosixPath(relative_path)
        if pure.is_absolute() or ".." in pure.parts or pure.parts[:1] != (MATERIALS_DIR_NAME,):
            raise MaterialPathInvalidError
        return self._root.joinpath(*pure.parts)

    def remove(self, relative_path: str) -> None:
        """Roll back a promoted file after a failed metadata commit."""
        try:
            target = self.resolve(relative_path)
        except MaterialPathInvalidError:
            return
        with contextlib.suppress(OSError):
            target.unlink(missing_ok=True)
