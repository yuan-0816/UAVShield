"""Discovery of material files that already exist in a target folder.

External detection tools may write raw data straight into the file room.
A scan only ever inspects the photo and file folders of one test item and
inspection target; unfinished staging content and other folders are never
picked up.
"""

from __future__ import annotations

import mimetypes
from dataclasses import dataclass
from pathlib import Path

from uavshield.inspection_work.material_storage.classification import detect_image_media
from uavshield.inspection_work.material_storage.storage import (
    FILES_DIR_NAME,
    HEAD_BYTES,
    MATERIALS_DIR_NAME,
    PHOTOS_DIR_NAME,
    MaterialStorage,
)
from uavshield.inspection_work.models import MaterialKind


@dataclass
class DiscoveredMaterial:
    """One existing physical file that is not yet registered."""

    kind: MaterialKind
    stored_filename: str
    relative_path: str
    size: int
    content_type: str


def _read_head(path: Path) -> bytes:
    with path.open("rb") as handle:
        return handle.read(HEAD_BYTES)


def _guessed_content_type(stored_filename: str) -> str:
    guessed, _ = mimetypes.guess_type(stored_filename)
    return guessed or "application/octet-stream"


def scan_target_folder(
    storage: MaterialStorage, test_item_id: str, target: str
) -> list[DiscoveredMaterial]:
    """List the files already present in the target photo and file folders."""
    root = storage.target_dir(test_item_id, target)
    discovered: list[DiscoveredMaterial] = []
    for bucket, is_photo_bucket in ((PHOTOS_DIR_NAME, True), (FILES_DIR_NAME, False)):
        bucket_dir = root / bucket
        if not bucket_dir.is_dir():
            continue
        for entry in sorted(bucket_dir.iterdir(), key=lambda item: item.name):
            if entry.name.startswith(".") or not entry.is_file():
                continue
            head = _read_head(entry)
            kind: MaterialKind = "file"
            content_type = _guessed_content_type(entry.name)
            if is_photo_bucket:
                media = detect_image_media(head)
                if media is not None:
                    kind = "photo"
                    content_type = media
            relative_path = "/".join((MATERIALS_DIR_NAME, test_item_id, target, bucket, entry.name))
            discovered.append(
                DiscoveredMaterial(
                    kind=kind,
                    stored_filename=entry.name,
                    relative_path=relative_path,
                    size=entry.stat().st_size,
                    content_type=content_type,
                )
            )
    return discovered
