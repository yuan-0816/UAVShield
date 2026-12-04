"""Regenerable image derivatives shared by every photo surface (ADR 0037).

Originals are never rewritten: a thumbnail, and for HEIC/HEIF a displayable
JPEG copy, are written next to their source in a hidden derived directory, so
deleting the directory only removes data that can be rebuilt from the original
file.
"""

from __future__ import annotations

import contextlib
import io
import os
import tempfile
import threading
from pathlib import Path

import pillow_heif
from PIL import Image, ImageOps

pillow_heif.register_heif_opener()  # pyright: ignore[reportUnknownMemberType]

DERIVED_DIR_NAME = ".derived"
THUMBNAIL_LONG_EDGE = 480
THUMBNAIL_QUALITY = 80
THUMBNAIL_SUFFIX = ".thumb.webp"
DISPLAY_LONG_EDGE = 6000
DISPLAY_QUALITY = 90
DISPLAY_SUFFIX = ".display.jpg"
HEIF_SUFFIXES = {".heic", ".heif"}
MAX_IMAGE_LONG_EDGE = 12000

_DERIVED_GUARDS: dict[tuple[str, str], threading.Lock] = {}
_DERIVED_GUARDS_LOCK = threading.Lock()


def content_version(path: Path) -> str:
    """A token that changes only when the stored file changes.

    Modification time plus size is enough to detect a replaced or regenerated
    file without hashing a multi-megabyte original on every list request. An
    absent file has no version, so callers can leave the URL unversioned.
    """
    try:
        stat_result = path.stat()
    except OSError:
        return ""
    return f"{stat_result.st_mtime_ns:x}-{stat_result.st_size:x}"


def thumbnail_path(original: Path) -> Path:
    """The derived thumbnail that belongs to one original file."""
    return original.parent / DERIVED_DIR_NAME / f"{original.stem}{THUMBNAIL_SUFFIX}"


def display_path(original: Path) -> Path:
    """The derived displayable copy that belongs to one original file."""
    return original.parent / DERIVED_DIR_NAME / f"{original.stem}{DISPLAY_SUFFIX}"


def is_heif(original: Path) -> bool:
    """Whether a browser needs a display copy instead of the original bytes."""
    return original.suffix.lower() in HEIF_SUFFIXES


def long_edge_of(source: Path | bytes) -> int | None:
    """The long edge of an image, read from its header without decoding pixels.

    Image.open() only parses the container header, so the upload limit can be
    enforced before spending the time and memory of a full decode. An
    unreadable file returns None: the upload is still accepted and derivative
    generation falls back to the original, because a corrupt photo must not
    turn into a rejected transfer.
    """
    try:
        if isinstance(source, bytes):
            with Image.open(io.BytesIO(source)) as image:
                return max(image.size)
        with Image.open(source) as image:
            return max(image.size)
    except Exception:
        return None


def exceeds_long_edge(source: Path | bytes, limit: int = MAX_IMAGE_LONG_EDGE) -> bool:
    """Whether a readable image is longer than the accepted edge."""
    long_edge = long_edge_of(source)
    return long_edge is not None and long_edge > limit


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


def generate_display_copy(original: Path) -> Path:
    """Write the browser-displayable JPEG copy of one HEIC/HEIF original.

    The long edge is capped so a 48 megapixel phone photo becomes a copy the
    editor can still use at full screen without carrying a 12000px image. The
    original pixels are never touched. Like the thumbnail, the copy is written
    to a temporary sibling and replaced into place.
    """
    destination = display_path(original)
    with Image.open(original) as source:
        image = ImageOps.exif_transpose(source)
        if max(image.size) > DISPLAY_LONG_EDGE:
            image.thumbnail((DISPLAY_LONG_EDGE, DISPLAY_LONG_EDGE), Image.Resampling.LANCZOS)
        if image.mode != "RGB":
            image = image.convert("RGB")
        destination.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temporary_name = tempfile.mkstemp(
            dir=destination.parent, prefix=".display-", suffix=".tmp"
        )
        os.close(descriptor)
        temporary = Path(temporary_name)
        try:
            image.save(temporary, format="JPEG", quality=DISPLAY_QUALITY)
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


def try_generate_display_copy(original: Path) -> Path | None:
    """Generate a display copy without ever failing the caller."""
    try:
        return generate_display_copy(original)
    except Exception:
        return None


def _derived_guard(kind: str, original: Path) -> threading.Lock:
    """One generation lock per original and derivative, so requests share a run."""
    key = (kind, os.path.normcase(str(original)))
    with _DERIVED_GUARDS_LOCK:
        guard = _DERIVED_GUARDS.get(key)
        if guard is None:
            guard = threading.Lock()
            _DERIVED_GUARDS[key] = guard
        return guard


def _is_fresh(destination: Path, original: Path) -> bool:
    try:
        return destination.stat().st_mtime_ns >= original.stat().st_mtime_ns
    except OSError:
        return False


def ensure_thumbnail(original: Path) -> Path | None:
    """Return the thumbnail, generating it lazily when it is absent or stale.

    A photo that predates the pipeline, or one whose derived directory was
    deleted, gets its thumbnail on the first request. Concurrent requests for
    the same file wait for one generation instead of decoding the original
    twice. A failed generation returns None so the caller serves the original
    and a later request can retry.
    """
    with _derived_guard("thumb", original):
        destination = thumbnail_path(original)
        if _is_fresh(destination, original):
            return destination
        return try_generate_thumbnail(original)


def ensure_display_copy(original: Path) -> Path | None:
    """Return the display copy of a HEIC/HEIF photo, generating it lazily.

    Non-HEIF photos return None because their original bytes already display.
    A failed generation returns None as well, so the content endpoint serves
    the best content it still has instead of failing the request.
    """
    if not is_heif(original):
        return None
    with _derived_guard("display", original):
        destination = display_path(original)
        if _is_fresh(destination, original):
            return destination
        return try_generate_display_copy(original)


def remove_thumbnail(original: Path) -> None:
    """Drop the derived thumbnail of one original without ever failing."""
    destination = thumbnail_path(original)
    with contextlib.suppress(OSError):
        destination.unlink(missing_ok=True)
    with contextlib.suppress(OSError):
        destination.parent.rmdir()


def remove_derived(original: Path) -> None:
    """Drop every derived file of one original without ever failing.

    Called when the original is moved to trash, replaced, or purged so that a
    leftover file can never be served for the material that takes its place.
    """
    destination = display_path(original)
    with contextlib.suppress(OSError):
        destination.unlink(missing_ok=True)
    remove_thumbnail(original)
    with contextlib.suppress(OSError):
        destination.parent.rmdir()
