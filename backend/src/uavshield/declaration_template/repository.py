"""Persistence for the explicitly selected self-declaration template path."""

import json
from pathlib import Path
from typing import Any, cast

from uavshield.storage import read_json, write_json


class TemplateFileMissingError(Exception):
    """Raised when the saved template path no longer points to a file."""


class TemplatePathInvalidError(Exception):
    """Raised when a candidate template path fails backend revalidation."""


class TemplateSelectionCorruptError(Exception):
    """Raised when the selection file cannot be read as a valid selection."""


class TemplateSelectionWriteError(Exception):
    """Raised when the selection cannot be written to disk."""


def validate_template_path(raw: str) -> Path:
    """Revalidate a template path: absolute, existing file, .docx suffix."""
    path = Path(raw).expanduser()
    if not path.is_absolute():
        raise TemplatePathInvalidError(f"not absolute: {raw}")
    if path.suffix.lower() != ".docx":
        raise TemplatePathInvalidError(f"not a docx file: {raw}")
    try:
        resolved = path.resolve()
    except OSError as error:
        raise TemplatePathInvalidError(str(error)) from error
    if not resolved.is_file():
        raise TemplateFileMissingError(f"not a file: {raw}")
    return resolved


class DeclarationTemplateRepository:
    def __init__(self, data_dir: Path) -> None:
        self._path = data_dir / "declaration-template" / "selection.json"

    def get_path(self) -> Path | None:
        if not self._path.is_file():
            return None
        try:
            payload = cast("dict[str, Any]", read_json(self._path))
            raw: Any = payload.get("path")
        except (OSError, json.JSONDecodeError, AttributeError, ValueError) as error:
            raise TemplateSelectionCorruptError from error
        if raw is None:
            return None
        if not isinstance(raw, str) or raw == "":
            raise TemplateSelectionCorruptError
        return Path(raw)

    def save_path(self, raw: str) -> Path:
        resolved = validate_template_path(raw)
        try:
            write_json(self._path, {"path": str(resolved)})
        except OSError as error:
            raise TemplateSelectionWriteError from error
        return resolved
