"""Trash naming rules for one test item and inspection target.

Trash lives below the addressed target material folder, split by deletion
date (`YYYY-MM-DD`) and by photo/file class. A file keeps its original
filename when nothing in that folder carries the name yet; only the newly
moved file receives a collision suffix made of the deletion date, time, and
a short system id, so existing trash content is never overwritten. Restored
files use the original filename as the base and get a numbered suffix on a
conflict instead of demanding a name from the inspector.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from pathlib import Path

_INVALID_CHARACTERS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED_NAMES = {
    "con",
    "prn",
    "aux",
    "nul",
    *(f"com{index}" for index in range(1, 10)),
    *(f"lpt{index}" for index in range(1, 10)),
}


def _entry_base(original_filename: str, fallback: str) -> str:
    """A filesystem-safe base name that keeps the readable original filename."""
    name = Path(original_filename.replace("\\", "/")).name
    name = _INVALID_CHARACTERS.sub("_", name).strip().rstrip(". ")
    if not name or name in {".", ".."} or name.split(".")[0].casefold() in _RESERVED_NAMES:
        name = Path(fallback.replace("\\", "/")).name.strip().rstrip(". ") or "material"
    return name


def trash_entry_name(
    folder: Path, original_filename: str, stored_filename: str, now: datetime
) -> str:
    """Name one file entering the trash without touching existing entries."""
    base = _entry_base(original_filename, stored_filename)
    if not (folder / base).exists():
        return base
    stem = Path(base).stem
    suffix = Path(base).suffix
    stamp = now.strftime("%Y%m%d-%H%M%S")
    while True:
        candidate = f"{stem}_{stamp}-{uuid.uuid4().hex[:8]}{suffix}"
        if not (folder / candidate).exists():
            return candidate


def restore_entry_name(folder: Path, original_filename: str, stored_filename: str) -> str:
    """Base a restore on the original filename; number it on a conflict."""
    base = _entry_base(original_filename, stored_filename)
    if not (folder / base).exists():
        return base
    stem = Path(base).stem
    suffix = Path(base).suffix
    index = 1
    while (folder / f"{stem}_{index}{suffix}").exists():
        index += 1
    return f"{stem}_{index}{suffix}"
