"""Choose the bytes an image content endpoint serves and how to cache them.

Both the inspection material and project photo endpoints resolve the same
three variants. A real derived file is immutable for its own version, but a
fallback to the original must revalidate: the original can be replaced in
place, while a derived file is regenerated next to it.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from uavshield import image_pipeline
from uavshield.http_cache import LONG_LIVED_CACHE_CONTROL, REVALIDATE_CACHE_CONTROL

ImageVariant = Literal["original", "display", "thumb"]


@dataclass(frozen=True)
class ServedImage:
    """One resolved image response: its file, media type, and cache policy."""

    path: Path
    media_type: str
    immutable: bool


def resolve_image_variant(
    original: Path,
    variant: ImageVariant,
    *,
    derived: bool,
    fallback_media_type: str,
) -> ServedImage:
    """Return the file to serve for a variant, falling back to the original.

    `derived` is false for materials that are not photos: their bytes are
    always served as stored. A failed derivative generation also falls back,
    and only a file produced by the pipeline is reported as immutable.
    """
    if derived and variant == "thumb":
        thumbnail = image_pipeline.ensure_thumbnail(original)
        if thumbnail is not None:
            return ServedImage(thumbnail, "image/webp", True)
    elif derived and variant == "display":
        display = image_pipeline.ensure_display_copy(original)
        if display is not None:
            return ServedImage(display, "image/jpeg", True)
    return ServedImage(original, fallback_media_type, False)


def cache_control_for(served: ServedImage) -> str:
    """A derived file may be cached for a year; a fallback original may not."""
    return LONG_LIVED_CACHE_CONTROL if served.immutable else REVALIDATE_CACHE_CONTROL
