"""Material storage sub-module: streaming writes, classification, and paths."""

from uavshield.inspection_work.material_storage.classification import (
    ImageContentInvalidError,
    classify_upload,
    detect_image_media,
    media_extension,
)
from uavshield.inspection_work.material_storage.scan import (
    DiscoveredMaterial,
    scan_target_folder,
)
from uavshield.inspection_work.material_storage.storage import (
    MATERIALS_DIR_NAME,
    MAX_MATERIAL_BYTES,
    MaterialDestinationInvalidError,
    MaterialPathInvalidError,
    MaterialStorage,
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
    "MAX_MATERIAL_BYTES",
    "DiscoveredMaterial",
    "ImageContentInvalidError",
    "MaterialDestinationInvalidError",
    "MaterialPathInvalidError",
    "MaterialStorage",
    "MaterialWriteError",
    "StagedMaterial",
    "classify_upload",
    "detect_image_media",
    "media_extension",
    "restore_entry_name",
    "safe_suffix",
    "scan_target_folder",
    "trash_entry_name",
]
