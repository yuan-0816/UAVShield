"""Material storage sub-module: streaming writes, classification, and paths."""

from uavshield.inspection_work.material_storage.classification import (
    MAX_FILE_BYTES,
    MAX_PHOTO_BYTES,
    ImageContentInvalidError,
    classify_upload,
    declared_material_kind,
    detect_image_media,
    media_extension,
    size_limit,
)
from uavshield.inspection_work.material_storage.scan import (
    DiscoveredMaterial,
    scan_target_folder,
)
from uavshield.inspection_work.material_storage.storage import (
    MATERIALS_DIR_NAME,
    MaterialDestinationInvalidError,
    MaterialPathInvalidError,
    MaterialStorage,
    MaterialTooLargeError,
    MaterialWriteError,
    StagedMaterial,
    safe_suffix,
)
from uavshield.inspection_work.material_storage.trash import (
    restore_entry_name,
    trash_entry_name,
)

__all__ = [
    "MATERIALS_DIR_NAME",
    "MAX_FILE_BYTES",
    "MAX_PHOTO_BYTES",
    "DiscoveredMaterial",
    "ImageContentInvalidError",
    "MaterialDestinationInvalidError",
    "MaterialPathInvalidError",
    "MaterialStorage",
    "MaterialTooLargeError",
    "MaterialWriteError",
    "StagedMaterial",
    "classify_upload",
    "declared_material_kind",
    "detect_image_media",
    "media_extension",
    "restore_entry_name",
    "safe_suffix",
    "scan_target_folder",
    "size_limit",
    "trash_entry_name",
]
