"""Formal inspection work domain: workspace projection and single work read/write.

Only the contract models are re-exported here. Importing the service from
the package root would make `uavshield.inspection_work` pull
`projects.service`, which itself imports `projects.models`, which imports
`inspection_work.models` — a cycle that breaks whichever package is
initialized first. Use `uavshield.inspection_work.service` directly.
"""

from uavshield.inspection_work.models import (
    InspectionChapterNav,
    InspectionMode,
    InspectionTestItemNav,
    InspectionTestItemWork,
    InspectionWorkData,
    InspectionWorkDocument,
    InspectionWorkResponse,
    InspectionWorkSaveRequest,
    InspectionWorkspaceResponse,
    InspectionWorkSummary,
    StandardTarget,
    WorkStatus,
    WorkTarget,
)

__all__ = [
    "InspectionChapterNav",
    "InspectionMode",
    "InspectionTestItemNav",
    "InspectionTestItemWork",
    "InspectionWorkData",
    "InspectionWorkDocument",
    "InspectionWorkResponse",
    "InspectionWorkSaveRequest",
    "InspectionWorkSummary",
    "InspectionWorkspaceResponse",
    "StandardTarget",
    "WorkStatus",
    "WorkTarget",
]
