"""Contract models for the global inspection tools domain."""

from pydantic import BaseModel, Field


class InspectionTool(BaseModel):
    """One global tool with a permanent backend-generated source id."""

    tool_id: str
    name: str
    active: bool = True
    versions: list[str] = Field(default_factory=list[str])


class InspectionToolListResponse(BaseModel):
    tools: list[InspectionTool] = Field(default_factory=list[InspectionTool])


class InspectionToolCreateRequest(BaseModel):
    name: str
    version: str


class InspectionToolUpdateRequest(BaseModel):
    name: str
    version: str | None = None


class ToolReference(BaseModel):
    """One standard test item location that still references a tool."""

    standard_version_id: str
    standard_name: str
    chapter_id: str
    chapter_name: str
    test_item_id: str
    test_item_name: str


class ProjectTool(BaseModel):
    """Snapshot of one tool stored inside project.json.

    source_tool_id keeps the permanent link to the global catalog when the
    tool came from there; project-local tools have no source id. name and
    version are frozen at snapshot time so later global updates never
    rewrite existing projects.
    """

    tool_id: str
    source_tool_id: str | None = None
    name: str
    version: str
    test_item_ids: list[str] = Field(default_factory=list[str])
