"""Regenerable image derivatives shared by every photo surface (ADR 0037).

Originals are never rewritten: a thumbnail is written next to its source in a
hidden derived directory, so deleting the directory only removes data that can
be rebuilt from the original file.
"""

from __future__ import annotations

import contextlib
import os
import tempfile
import threading
from pathlib import Path

from PIL import Image, ImageOps

DERIVED_DIR_NAME = ".derived"
THUMBNAIL_LONG_EDGE = 480
THUMBNAIL_QUALITY = 80
THUMBNAIL_SUFFIX = ".thumb.webp"

_THUMBNAIL_GUARDS: dict[str, threading.Lock] = {}
_THUMBNAIL_GUARDS_LOCK = threading.Lock()


def thumbnail_path(original: Path) -> Path:
    """The derived thumbnail that belongs to one original file."""
    return original.parent / DERIVED_DIR_NAME / f"{original.stem}{THUMBNAIL_SUFFIX}"


def generate_thumbnail(original: Path) -> Path:
    """Write the 480px WebP thumbnail of one original and return its path.

    The pixels are transposed by their EXIF orientation before scaling, so a
    portrait phone photo stays portrait. The file is written to a temporary
    sibling and replaced into place, so a failed run never leaves a half file
    that the content endpoint could serve.
    """
    destination = thumbnail_path(original)
    with Image.open(original) as source:
        image = ImageOps.exif_transpose(source)
        image.thumbnail((THUMBNAIL_LONG_EDGE, THUMBNAIL_LONG_EDGE), Image.Resampling.LANCZOS)
        if image.mode not in ("RGB", "RGBA"):
            image = image.convert("RGBA")
        destination.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temporary_name = tempfile.mkstemp(
            dir=destination.parent, prefix=".thumb-", suffix=".tmp"
        )
        os.close(descriptor)
        temporary = Path(temporary_name)
        try:
            image.save(temporary, format="WEBP", quality=THUMBNAIL_QUALITY)
            os.replace(temporary, destination)
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise
    return destination


def try_generate_thumbnail(original: Path) -> Path | None:
    """Generate a thumbnail without ever failing the caller.

    Image processing is an optimization: a corrupt file or a missing codec
    must not turn a successful upload into an error, and the content endpoint
    already falls back to the original when the derived file is absent.
    """
    try:
        return generate_thumbnail(original)
    except Exception:
        return None


def _thumbnail_guard(original: Path) -> threading.Lock:
    """One generation lock per original, so simultaneous requests share a run."""
    key = os.path.normcase(str(original))
    with _THUMBNAIL_GUARDS_LOCK:
        guard = _THUMBNAIL_GUARDS.get(key)
        if guard is None:
            guard = threading.Lock()
            _THUMBNAIL_GUARDS[key] = guard
        return guard


def ensure_thumbnail(original: Path) -> Path | None:
    """Return the thumbnail, generating it lazily when it is absent or stale.

    A photo that predates the pipeline, or one whose derived directory was
    deleted, gets its thumbnail on the first request. Concurrent requests for
    the same file wait for one generation instead of decoding the original
    twice. A failed generation returns None so the caller serves the original
    and a later request can retry.
    """
    with _thumbnail_guard(original):
        destination = thumbnail_path(original)
        try:
            if destination.stat().st_mtime_ns >= original.stat().st_mtime_ns:
                return destination
        except OSError:
            pass
        return try_generate_thumbnail(original)


def remove_thumbnail(original: Path) -> None:
    """Drop the derived thumbnail of one original without ever failing.

    Called when the original is moved to trash, replaced, or purged so that a
    leftover file can never be served for the material that takes its place.
    """
    destination = thumbnail_path(original)
    with contextlib.suppress(OSError):
        destination.unlink(missing_ok=True)
    with contextlib.suppress(OSError):
        destination.parent.rmdir()
