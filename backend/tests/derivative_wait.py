"""Wait for the background derivative pool in tests.

Thumbnails and HEIC display copies are generated after a commit, on a shared
background pool. Tests that need the derived files to already exist (to delete
them, or to assert they were produced) wait for the pool instead of sleeping a
fixed time.
"""

from __future__ import annotations

import time
from pathlib import Path


def wait_for_derived_files(
    directory: Path, pattern: str = "*.thumb.webp", expected: int = 1, timeout: float = 20.0
) -> None:
    """Block until `expected` derived files exist, or fail with a clear message."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if directory.is_dir() and sum(1 for _ in directory.glob(pattern)) >= expected:
            return
        time.sleep(0.02)
    raise AssertionError(
        f"expected {expected} derived file(s) matching {pattern} in {directory} within {timeout}s"
    )
