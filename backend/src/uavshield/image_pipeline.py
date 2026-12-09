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
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Literal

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

# Thumbnail work is CPU and memory bound. A missing-thumbnail project can ask
# for dozens at once when the canvas opens, so generation is capped instead of
# unbounded: eight workers on a big machine, fewer on a small one.
_GENERATION_WORKERS = max(2, min(8, os.cpu_count() or 4))
_GENERATION_SEMAPHORE = threading.BoundedSemaphore(_GENERATION_WORKERS)
# Prefetch is deliberately smaller than the generation cap: an actual content
# request (the one the user is waiting for) must never queue behind a queue of
# speculative work. Two background workers leave the rest of the semaphore for
# the browser's requests.
_PREFETCH_POOL = ThreadPoolExecutor(
    max_workers=max(1, _GENERATION_WORKERS // 4), thread_name_prefix="thumb-prefetch"
)
_PREFETCH_PENDING: set[tuple[str, str]] = set()
_PREFETCH_LOCK = threading.Lock()

# Derivative state reported next to a material. "processing" means the
# original is committed but its browser-friendly copies are still missing;
# "failed" means generation raised and must not be retried on every list open.
PROCESSING = "processing"
READY = "ready"
FAILED = "failed"

_DERIVATIVE_FAILURES: set[str] = set()
_DERIVATIVE_FAILURES_LOCK = threading.Lock()


def _derivative_key(original: Path) -> str:
    return os.path.normcase(str(original))


def _record_generation_failure(original: Path) -> None:
    with _DERIVATIVE_FAILURES_LOCK:
        _DERIVATIVE_FAILURES.add(_derivative_key(original))


def _clear_generation_failure(original: Path) -> None:
    with _DERIVATIVE_FAILURES_LOCK:
        _DERIVATIVE_FAILURES.discard(_derivative_key(original))


def generation_failed(original: Path) -> bool:
    """Whether the last generation attempt for this original raised."""
    with _DERIVATIVE_FAILURES_LOCK:
        return _derivative_key(original) in _DERIVATIVE_FAILURES


def derivatives_ready(original: Path) -> bool:
    """Whether every browser-facing derivative of this photo already exists."""
    if not _is_fresh(thumbnail_path(original), original):
        return False
    return not (is_heif(original) and not _is_fresh(display_path(original), original))


def derivative_state(original: Path) -> Literal["processing", "ready", "failed"]:
    """Processing, ready, or failed for one committed photo."""
    if generation_failed(original):
        return FAILED
    return READY if derivatives_ready(original) else PROCESSING


def content_version(path: Path) -> str | None:
    """A token that changes only when the stored file changes.

    Modification time plus size is enough to detect a replaced or regenerated
    file without hashing a multi-megabyte original on every list request. An
    absent file has no version, so callers can leave the URL unversioned.
    """
    try:
        stat_result = path.stat()
    except OSError:
        return None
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


def _save_derived(
    image: Image.Image,
    destination: Path,
    *,
    format: str,
    quality: int,
    prefix: str,
    method: int | None = None,
) -> Path:
    """Write one derived image to a temporary sibling and replace it into place.

    A failed encode or replace never leaves a half file for the content
    endpoint to serve. Expected processing errors are cleaned up here;
    KeyboardInterrupt still propagates untouched.
    """
    destination.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary_name = tempfile.mkstemp(
        dir=destination.parent, prefix=prefix, suffix=".tmp"
    )
    os.close(descriptor)
    temporary = Path(temporary_name)
    try:
        if method is None:
            image.save(temporary, format=format, quality=quality)
        else:
            image.save(temporary, format=format, quality=quality, method=method)
        os.replace(temporary, destination)
    except Exception:
        temporary.unlink(missing_ok=True)
        raise
    return destination


def _draft_target(size: tuple[int, int]) -> tuple[int, int]:
    """The decode target that lets the JPEG decoder discard the most pixels.

    Pillow picks its DCT scale from the *short* edge, so asking for 480px on a
    4:3 photo only decodes at 1/4. Asking for the short edge that results from
    a 1/8 decode makes it pick 1/8 while the long edge still stays at or above
    the thumbnail size. Smaller photos that would fall below 480px fall back to
    the normal request so the thumbnail is never upscaled.
    """
    long_edge = max(size)
    if long_edge < THUMBNAIL_LONG_EDGE * 8:
        return (THUMBNAIL_LONG_EDGE, THUMBNAIL_LONG_EDGE)
    edge = max(1, min(size) // 8)
    return (edge, edge)


def generate_thumbnail(original: Path) -> Path:
    """Write the 480px WebP thumbnail of one original and return its path.

    The pixels are transposed by their EXIF orientation before scaling, so a
    portrait phone photo stays portrait. JPEG decoders are asked to decode at a
    reduced scale ("draft") first: a 12 megapixel phone photo is never decoded
    at full resolution just to become a 480px thumbnail, which roughly halves
    the cost. The transparent padding of a draft-reduced JPEG is not needed for
    a symmetric target, so EXIF rotation stays correct.
    """
    destination = thumbnail_path(original)
    with _GENERATION_SEMAPHORE, Image.open(original) as source:
        if source.format == "JPEG" and source.mode in ("RGB", "L"):
            source.draft(source.mode, _draft_target(source.size))
        image = ImageOps.exif_transpose(source)
        # The decoded frame is already near the target size, so a cheap filter
        # loses nothing visible and keeps first-open generation fast.
        image.thumbnail((THUMBNAIL_LONG_EDGE, THUMBNAIL_LONG_EDGE), Image.Resampling.BILINEAR)
        if image.mode not in ("RGB", "RGBA"):
            image = image.convert("RGBA")
        return _save_derived(
            image,
            destination,
            format="WEBP",
            quality=THUMBNAIL_QUALITY,
            # method 0 is the fast encoder: the same visual quality and a
            # nearly identical file size, at roughly half the encode cost.
            method=0,
            prefix=".thumb-",
        )


def generate_display_copy(original: Path) -> Path:
    """Write the browser-displayable JPEG copy of one HEIC/HEIF original.

    The long edge is capped so a 48 megapixel phone photo becomes a copy the
    editor can still use at full screen without carrying a 12000px image. The
    original pixels are never touched.
    """
    destination = display_path(original)
    with Image.open(original) as source:
        image = ImageOps.exif_transpose(source)
        if max(image.size) > DISPLAY_LONG_EDGE:
            image.thumbnail((DISPLAY_LONG_EDGE, DISPLAY_LONG_EDGE), Image.Resampling.LANCZOS)
        if image.mode != "RGB":
            image = image.convert("RGB")
        return _save_derived(
            image,
            destination,
            format="JPEG",
            quality=DISPLAY_QUALITY,
            prefix=".display-",
        )


def try_generate_thumbnail(original: Path) -> Path | None:
    """Generate a thumbnail without ever failing the caller.

    Image processing is an optimization: a corrupt file or a missing codec
    must not turn a successful upload into an error, and the content endpoint
    already falls back to the original when the derived file is absent.
    """
    try:
        thumbnail = generate_thumbnail(original)
    except Exception:
        _record_generation_failure(original)
        return None
    _clear_generation_failure(original)
    return thumbnail


def try_generate_display_copy(original: Path) -> Path | None:
    """Generate a display copy without ever failing the caller."""
    try:
        display = generate_display_copy(original)
    except Exception:
        _record_generation_failure(original)
        return None
    _clear_generation_failure(original)
    return display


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


def prefetch_derivatives(originals: Iterable[Path]) -> int:
    """Generate missing derivatives in the background with bounded concurrency.

    Opening a project that predates the thumbnail pipeline asks for every
    canvas preview at once, so the material list starts the work ahead of the
    browser instead of doing it while the commit or the list request waits.
    A HEIC photo also gets its display copy here. Each file still goes through
    its own guard, so a content request that needs the same thumbnail waits for
    the run already in flight instead of repeating it. A failed run is not
    retried on every list open; an explicit content request may retry it.

    Returns how many files were newly scheduled.
    """
    scheduled = 0
    for original in originals:
        if not original.is_file():
            continue
        if derivatives_ready(original) or generation_failed(original):
            continue
        key = ("derived", os.path.normcase(str(original)))
        with _PREFETCH_LOCK:
            if key in _PREFETCH_PENDING:
                continue
            _PREFETCH_PENDING.add(key)
        _PREFETCH_POOL.submit(_prefetch_derivative, original, key)
        scheduled += 1
    return scheduled


def _prefetch_derivative(original: Path, key: tuple[str, str]) -> None:
    """One background run; it never raises into the caller."""
    try:
        ensure_thumbnail(original)
        ensure_display_copy(original)
    except Exception:
        # ensure_* already swallow expected failures; this is only a last line
        # of defence so a pool worker is never lost to a surprise.
        pass
    finally:
        with _PREFETCH_LOCK:
            _PREFETCH_PENDING.discard(key)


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
