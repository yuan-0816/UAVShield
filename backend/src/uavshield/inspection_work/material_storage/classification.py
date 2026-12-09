"""Content-based classification for uploaded material.

The photo area is decided by file content, never by the declared extension.
A file that claims to be a supported image but fails content validation must
be reported instead of being silently diverted into the file room.
"""

from __future__ import annotations

from pathlib import Path

from uavshield.inspection_work.models import MaterialKind

JPEG_MAGIC = b"\xff\xd8\xff"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
RIFF_MAGIC = b"RIFF"
WEBP_MAGIC = b"WEBP"
HEIF_BOX = b"ftyp"
HEIC_BRANDS = {b"heic", b"heix", b"hevc", b"hevx", b"heim", b"heis", b"hevm", b"hevs"}
HEIF_BRANDS = {b"mif1", b"msf1"}

MEDIA_EXTENSIONS = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/heic": ".heic",
    "image/heif": ".heif",
}
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"}
IMAGE_CONTENT_TYPES = set(MEDIA_EXTENSIONS)

# A photo keeps its original bytes and stays in the photo area, so its single
# file limit is small; the file room accepts a large inspection artefact.
MAX_PHOTO_BYTES = 40 * 1024 * 1024
MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024


class ImageContentInvalidError(Exception):
    """The upload claims to be a supported image but its content is not one."""


def detect_image_media(head: bytes) -> str | None:
    """Return the media type when the leading bytes are a supported image."""
    if head.startswith(JPEG_MAGIC):
        return "image/jpeg"
    if head.startswith(PNG_MAGIC):
        return "image/png"
    if len(head) >= 12 and head[:4] == RIFF_MAGIC and head[8:12] == WEBP_MAGIC:
        return "image/webp"
    if len(head) >= 12 and head[4:8] == HEIF_BOX:
        brand = head[8:12]
        if brand in HEIC_BRANDS:
            return "image/heic"
        if brand in HEIF_BRANDS:
            return "image/heif"
    return None


def media_extension(media: str) -> str:
    return MEDIA_EXTENSIONS[media]


def looks_like_supported_image(filename: str, declared_content_type: str) -> bool:
    suffix = Path(filename).suffix.lower()
    if suffix in IMAGE_SUFFIXES:
        return True
    media = declared_content_type.split(";")[0].strip().lower()
    return media in IMAGE_CONTENT_TYPES


def declared_material_kind(filename: str, declared_content_type: str) -> MaterialKind:
    """The bucket a file claims before any byte arrived.

    Only the declared name and content type are known when a resumable job is
    created, so the pre-transfer limit follows the claim. The final commit
    reclassifies by actual content and applies that bucket's limit again.
    """
    return "photo" if looks_like_supported_image(filename, declared_content_type) else "file"


def size_limit(kind: MaterialKind) -> int:
    return MAX_PHOTO_BYTES if kind == "photo" else MAX_FILE_BYTES


def classify_upload(
    head: bytes, filename: str, declared_content_type: str
) -> tuple[MaterialKind, str]:
    """Return (kind, content type) for one streamed upload.

    Raises ImageContentInvalidError when the upload presents itself as a
    supported image but the content fails validation, so the failure is
    reported instead of stored as a plain file.
    """
    media = detect_image_media(head)
    if media is not None:
        return "photo", media
    if looks_like_supported_image(filename, declared_content_type):
        raise ImageContentInvalidError
    normalized = declared_content_type.split(";")[0].strip().lower()
    return "file", normalized or "application/octet-stream"
