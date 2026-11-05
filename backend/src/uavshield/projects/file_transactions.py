"""Small shared helpers for atomic save file moves (ticket 18).

Windows locked files leave a partial state: ``shutil.move`` copies the source
to the destination and then fails to unlink the source. Callers must remove
the destination copy when the source is still present, otherwise a failed
transaction leaks archive/trash residue. Rollback has the mirror case: moving
a backup back may copy successfully yet fail to unlink the backup, leaving a
duplicate once the original is restored.

``placed`` entries carry the ``existed`` flag recorded before ``copy2`` so
rollback only deletes files this transaction created and never deletes a
destination that already existed.
"""

from __future__ import annotations

import contextlib
import shutil
from pathlib import Path


def move_no_residue(current: Path, target: Path) -> None:
    """Move ``current`` to ``target``, cleaning a partial destination copy."""
    try:
        shutil.move(str(current), str(target))
    except OSError:
        if current.is_file():
            with contextlib.suppress(OSError):
                target.unlink(missing_ok=True)
        raise


def rollback_files(placed: list[tuple[Path, bool]], moves: list[tuple[Path, Path]]) -> None:
    """Discard new files and restore moved backups without leaving residue."""
    for final, existed in placed:
        if existed:
            continue
        try:
            final.unlink(missing_ok=True)
        except OSError:
            continue
    for moved, original in reversed(moves):
        try:
            shutil.move(str(moved), str(original))
        except OSError:
            if original.is_file():
                with contextlib.suppress(OSError):
                    moved.unlink(missing_ok=True)
            continue
