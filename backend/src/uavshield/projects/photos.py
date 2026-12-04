"""Staging, transaction, and trash handling for basic project photos."""

from __future__ import annotations

import re
import uuid
from datetime import UTC, datetime
from pathlib import Path

from uavshield import image_pipeline
from uavshield.projects.file_transactions import move_no_residue

PHOTO_GROUP_DIRS = {"uav.photos": "UAV", "gcs.photos": "GCS", "environment.photos": "ENV"}
STAGING_DIR_NAME = ".pending-photos"
# Security hardening (not a spec contract): reject absurdly large uploads and
# files whose magic bytes disagree with the extension so that a misnamed or
# truncated file never enters the save transaction. If a legitimate fixture
# hits this ceiling, widen the limit rather than deleting the check.
MAX_PHOTO_BYTES = 20 * 1024 * 1024
MAX_PHOTO_LONG_EDGE = image_pipeline.MAX_IMAGE_LONG_EDGE
EXTENSION_MEDIA = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}
JPEG_MAGIC = b"\xff\xd8\xff"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_STAGED_ID_PATTERN = re.compile(r"^[0-9a-f]{32}$")


def detect_media(filename: str, content: bytes) -> tuple[str, str] | None:
    """Return (extension, media type) when the file is an accepted JPEG or PNG.

    Security hardening (not a spec contract): both the suffix allow-list and
    the JPEG/PNG magic bytes must agree. A mismatch means the file is not a
    readable photo, not a new supported format.
    """
    suffix = Path(filename).suffix.lower()
    media = EXTENSION_MEDIA.get(suffix)
    if media is None:
        return None
    if media == "image/jpeg" and content[:3] != JPEG_MAGIC:
        return None
    if media == "image/png" and content[:8] != PNG_MAGIC:
        return None
    return suffix, media


def is_staged_id(value: str) -> bool:
    return _STAGED_ID_PATTERN.fullmatch(value) is not None


def staging_path(project_root: Path, staged_id: str, extension: str) -> Path:
    return project_root / STAGING_DIR_NAME / f"{staged_id}{extension}"


def trash_name(slot_id: str, extension: str) -> str:
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    return f"{stamp}_{uuid.uuid4().hex[:8]}_{slot_id}{extension}"


def unique_final_name(slot_id: str, extension: str) -> str:
    return f"{slot_id}{extension}"


def move_to_trash(current: Path, trash_dir: Path, slot_id: str) -> Path:
    trash_dir.mkdir(parents=True, exist_ok=True)
    target = trash_dir / trash_name(slot_id, current.suffix.lower())
    move_no_residue(current, target)
    return target
