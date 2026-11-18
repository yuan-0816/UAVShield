"""One serialization lock per project path.

Every module that rewrites project.json (inspection work saves and project
tool edits) must share this lock so read-modify-write cycles queue instead
of racing on the same file.
"""

from __future__ import annotations

import threading
from pathlib import Path

_PROJECT_LOCKS: dict[str, threading.Lock] = {}
_PROJECT_LOCKS_GUARD = threading.Lock()


def project_lock(resolved: Path) -> threading.Lock:
    """One serialization lock per project: saves queue instead of racing."""
    key = str(resolved)
    with _PROJECT_LOCKS_GUARD:
        lock = _PROJECT_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _PROJECT_LOCKS[key] = lock
        return lock
