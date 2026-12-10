"""Project creation and storage models."""

from typing import Any, Literal

from pydantic import BaseModel, model_validator

from uavshield.inspection_tools.models import ProjectTool
from uavshield.inspection_work.models import (
    ImageEditState,
    InspectionPeriod,
    InspectionWorkDocument,
)


class ProjectCreateRequest(BaseModel):
    name: str
    parent_path: str
    standard_version_id: str
    chapter_ids: list[str]
    values: dict[str, Any] = {}


class ProjectDeclaration(BaseModel):
    current_path: str | None = None
    confirmed_at: str | None = None


class ProjectDocument(BaseModel):
    project_id: str
    name: str
    standard_id: str
    standard_version: str
    standard_version_id: str
    chapter_ids: list[str]
    values: dict[str, Any] = {}
    photos: dict[str, dict[str, str]] = {}
    # Non-destructive edit state per fixed photo group and slot, stored next to
    # the filename. Projects written before ticket 09 simply have no entry and
    # read as unedited.
    photo_edits: dict[str, dict[str, ImageEditState]] = {}
    declaration: ProjectDeclaration = ProjectDeclaration()
    inspection_work: InspectionWorkDocument = InspectionWorkDocument()
    tools: list[ProjectTool] = []
    # Project-wide default inspection period; works without their own
    # override inherit this. Absent on projects created before ticket 19.
    inspection_period: InspectionPeriod | None = None

    @model_validator(mode="after")
    def validate_tool_identities(self) -> ProjectDocument:
        tool_ids = [tool.tool_id for tool in self.tools]
        if len(set(tool_ids)) != len(tool_ids):
            raise ValueError("project tool ids must be unique")
        source_ids = [tool.source_tool_id for tool in self.tools if tool.source_tool_id is not None]
        if len(set(source_ids)) != len(source_ids):
            raise ValueError("project tools must reference each source id once")
        return self


class ProjectCreateResponse(BaseModel):
    project_id: str
    name: str
    path: str
    standard_id: str
    standard_version: str
    standard_version_id: str
    standard_locked: bool
    chapter_ids: list[str]
    values: dict[str, Any] = {}


class ProjectOpenRequest(BaseModel):
    path: str


class ProjectUploadSessionRefreshRequest(BaseModel):
    path: str


class ProjectOpenResponse(BaseModel):
    project_id: str
    name: str
    path: str
    standard_id: str
    standard_version: str
    standard_version_id: str
    chapter_ids: list[str]
    values: dict[str, Any] = {}
    photos: dict[str, dict[str, str]] = {}
    # Per-slot content versions, updated only for the photo that changed, so a
    # save of unrelated fields keeps every preview URL stable and cached.
    photo_versions: dict[str, dict[str, str]] = {}
    photo_edits: dict[str, dict[str, ImageEditState]] = {}
    declaration: ProjectDeclaration = ProjectDeclaration()
    tools: list[ProjectTool] = []
    inspection_period: InspectionPeriod | None = None


class DeclarationPreviewRequest(BaseModel):
    path: str
    source_path: str
    current_values: dict[str, Any] = {}


class DeclarationPreviewChange(BaseModel):
    field_id: str
    display_name: str
    tag: str
    tag_origin: str
    field_type: str
    control_count: int
    current_value: str | None = None
    document_value: str | None = None
    document_values: list[str] = []
    has_conflict: bool = False
    conflict_values: list[str] = []
    is_deactivated: bool = False


class DeclarationPreviewIssue(BaseModel):
    kind: str
    tag: str | None = None
    detail: dict[str, str] = {}


class DeclarationPreviewResponse(BaseModel):
    source_path: str
    changes: list[DeclarationPreviewChange] = []
    issues: list[DeclarationPreviewIssue] = []


class DeclarationStageRequest(BaseModel):
    path: str
    source_path: str


class DeclarationStageResponse(BaseModel):
    staged_id: str
    file_name: str
    size: int
    source_path: str


class DeclarationDiscardRequest(BaseModel):
    path: str
    staged_ids: list[str] = []


class DeclarationDiscardResponse(BaseModel):
    deleted: list[str] = []


class PhotoChange(BaseModel):
    action: Literal["keep", "replace", "remove"] = "keep"
    staged_id: str | None = None


class ProjectSaveRequest(BaseModel):
    path: str
    name: str
    chapter_ids: list[str]
    values: dict[str, Any] = {}
    photo_changes: dict[str, PhotoChange] = {}
    declaration_staged_id: str | None = None
    declaration_file_name: str | None = None
    declaration_remove: bool = False
    # Full snapshot like name and values: omitted clears the default period.
    inspection_period: InspectionPeriod | None = None


class PhotoStageRequest(BaseModel):
    path: str
    slot_id: str
    file_name: str
    content_base64: str


class PhotoStageResponse(BaseModel):
    staged_id: str
    slot_id: str
    group_id: str
    file_name: str
    content_type: str
    size: int


class PhotoEditRequest(BaseModel):
    """Replace or clear the edit state of one saved project photo slot."""

    path: str
    slot_id: str
    # None resets the slot to the original image, leaving the file untouched.
    edit: ImageEditState | None = None


class PhotoEditResponse(BaseModel):
    slot_id: str
    edit: ImageEditState | None = None


class PhotoDiscardRequest(BaseModel):
    path: str
    staged_ids: list[str] = []


class PhotoDiscardResponse(BaseModel):
    deleted: list[str] = []
