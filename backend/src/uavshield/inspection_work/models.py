"""Contract models for the formal inspection work domain."""

from typing import Literal

from pydantic import BaseModel, Field

StandardTarget = Literal["UAV", "GCS"]
WorkTarget = Literal["UAV", "GCS", "UAV_GCS"]
WorkStatus = Literal["not_started", "in_progress", "completed"]
InspectionMode = Literal["separate", "joint"]

MAX_NOTE_LENGTH = 500


class InspectionPeriod(BaseModel):
    """One whole-hour Asia/Taipei period; both ends share presence or absence."""

    start: str | None = None
    end: str | None = None


class InspectionWorkData(BaseModel):
    """One inspection target work inside a single test item."""

    work_id: str
    target: WorkTarget
    status: WorkStatus = "not_started"
    revision: int = 0
    note: str = ""
    # None inherits the project default period; an object is the work's own
    # override (both ends present, or both absent when frozen empty).
    period: InspectionPeriod | None = None


class InspectionTestItemWork(BaseModel):
    """Inspection works of one test item plus the currently enabled mode."""

    mode: InspectionMode | None = None
    works: dict[WorkTarget, InspectionWorkData] = Field(
        default_factory=dict[WorkTarget, InspectionWorkData]
    )


class InspectionWorkDocument(BaseModel):
    """Inspection work section stored inside project.json."""

    test_items: dict[str, InspectionTestItemWork] = Field(default_factory=dict)


class InspectionWorkSummary(BaseModel):
    target: WorkTarget
    work_id: str
    status: WorkStatus
    revision: int
    is_active: bool


class InspectionTestItemNav(BaseModel):
    test_item_id: str
    name: str
    targets: list[StandardTarget]
    mode: InspectionMode | None = None
    works: list[InspectionWorkSummary]


class InspectionChapterNav(BaseModel):
    chapter_id: str
    name: str
    test_items: list[InspectionTestItemNav]


class InspectionWorkspaceResponse(BaseModel):
    project_id: str
    standard_version_id: str
    chapter_ids: list[str]
    chapters: list[InspectionChapterNav]


class InspectionWorkResponse(BaseModel):
    project_id: str
    chapter_id: str
    test_item_id: str
    target: WorkTarget
    work_id: str
    status: WorkStatus
    revision: int
    note: str
    # The work's own override (None inherits the project default period).
    period: InspectionPeriod | None = None
    # Resolved period: override when present, otherwise the project default.
    effective_period: InspectionPeriod | None = None


class InspectionWorkSaveRequest(BaseModel):
    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    note: str = ""
    # Omitted keeps the stored override; null clears it back to inheriting.
    period: InspectionPeriod | None = None


class InspectionModeSwitchRequest(BaseModel):
    """Dedicated command to switch the enabled inspection mode of one test item."""

    path: str
    test_item_id: str
    mode: InspectionMode
