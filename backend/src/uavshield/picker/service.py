"""Path picker service backed by Windows native dialogs."""

from __future__ import annotations

import os
import threading
from collections.abc import Callable
from pathlib import Path

from uavshield.picker.native import pick_docx as native_pick_docx
from uavshield.picker.native import pick_folder as native_pick_folder

DialogRunner = Callable[[], dict[str, str | None]]


class PickerBusyError(Exception):
    """Raised when a second picker request arrives while one is active."""


class PickerFailedError(Exception):
    """Raised when the picker reports an error or returns an invalid result."""


class PickerInvalidSelectionError(Exception):
    """Raised when the selected path fails backend revalidation."""


def validate_folder_path(raw: str) -> Path:
    """Revalidate a picker-selected folder: absolute, exists, dir, listable."""
    path = Path(raw).expanduser()
    if not path.is_absolute():
        raise PickerInvalidSelectionError(f"not absolute: {raw}")
    try:
        resolved = path.resolve()
    except OSError as error:
        raise PickerInvalidSelectionError(str(error)) from error
    if not resolved.exists() or not resolved.is_dir():
        raise PickerInvalidSelectionError(f"not a directory: {raw}")
    try:
        os.listdir(resolved)
    except OSError as error:
        raise PickerInvalidSelectionError(str(error)) from error
    return resolved


def validate_docx_path(raw: str) -> Path:
    """Revalidate a picker-selected DOCX: absolute, existing file, .docx suffix."""
    path = Path(raw).expanduser()
    if not path.is_absolute():
        raise PickerInvalidSelectionError(f"not absolute: {raw}")
    if path.suffix.lower() != ".docx":
        raise PickerInvalidSelectionError(f"not a docx file: {raw}")
    try:
        resolved = path.resolve()
    except OSError as error:
        raise PickerInvalidSelectionError(str(error)) from error
    if not resolved.is_file():
        raise PickerInvalidSelectionError(f"not a file: {raw}")
    return resolved


class PickerService:
    """Owns a process-wide busy lock and opens native dialogs on demand."""

    def __init__(
        self,
        dialog_runner: DialogRunner | None = None,
        docx_dialog_runner: DialogRunner | None = None,
    ) -> None:
        self._lock = threading.Lock()
        self._dialog_runner = dialog_runner
        self._docx_dialog_runner = docx_dialog_runner

    def pick_folder(self) -> dict[str, str | None]:
        """Open a native folder dialog and return selected/canceled result."""
        if not self._lock.acquire(blocking=False):
            raise PickerBusyError
        try:
            result = (
                self._dialog_runner() if self._dialog_runner is not None else native_pick_folder()
            )
            return self._normalize_folder_result(result)
        finally:
            self._lock.release()

    @staticmethod
    def _normalize_folder_result(result: dict[str, str | None]) -> dict[str, str | None]:
        status = result.get("status")
        if status == "canceled":
            return {"status": "canceled", "path": None}
        if status == "selected":
            raw = result.get("path")
            if not isinstance(raw, str) or raw == "":
                raise PickerFailedError("picker returned no path")
            validated = validate_folder_path(raw)
            return {"status": "selected", "path": str(validated)}
        raise PickerFailedError(str(result.get("message") or "picker failed"))

    def pick_docx(self) -> dict[str, str | None]:
        """Open a native DOCX file dialog and return selected/canceled result."""
        if not self._lock.acquire(blocking=False):
            raise PickerBusyError
        try:
            result = (
                self._docx_dialog_runner()
                if self._docx_dialog_runner is not None
                else native_pick_docx()
            )
            return self._normalize_docx_result(result)
        finally:
            self._lock.release()

    @staticmethod
    def _normalize_docx_result(result: dict[str, str | None]) -> dict[str, str | None]:
        status = result.get("status")
        if status == "canceled":
            return {"status": "canceled", "path": None}
        if status == "selected":
            raw = result.get("path")
            if not isinstance(raw, str) or raw == "":
                raise PickerFailedError("picker returned no path")
            validated = validate_docx_path(raw)
            return {"status": "selected", "path": str(validated)}
        raise PickerFailedError(str(result.get("message") or "picker failed"))
