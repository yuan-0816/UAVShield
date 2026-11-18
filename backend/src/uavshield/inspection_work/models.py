"""Contract models for the formal inspection work domain."""

from typing import Literal

from pydantic import BaseModel, Field

StandardTarget = Literal["UAV", "GCS"]
WorkTarget = Literal["UAV", "GCS", "UAV_GCS"]
WorkStatus = Literal["not_started", "in_progress", "completed"]
InspectionMode = Literal["separate", "joint"]
WorkToolState = Literal["unconfirmed", "using", "na"]

MAX_NOTE_LENGTH = 500


class InspectionWorkData(BaseModel):
    """One inspection target work inside a single test item."""

    work_id: str
    target: WorkTarget
    status: WorkStatus = "not_started"
    revision: int = 0
    note: str = ""
    tools_state: WorkToolState = "unconfirmed"
    tool_ids: list[str] = Field(default_factory=list[str])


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
    tools_state: WorkToolState = "unconfirmed"
    tool_ids: list[str] = Field(default_factory=list[str])


class InspectionWorkSaveRequest(BaseModel):
    """Full edit snapshot of one work, guarded by the expected revision."""

    path: str
    test_item_id: str
    target: WorkTarget
    expected_revision: int
    note: str = ""
    tools_state: WorkToolState = "unconfirmed"
    tool_ids: list[str] = Field(default_factory=list[str])


class InspectionModeSwitchRequest(BaseModel):
    """Dedicated command to switch the enabled inspection mode of one test item."""

    path: str
    test_item_id: str
    mode: InspectionMode
