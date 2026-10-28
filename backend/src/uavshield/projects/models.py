"""Project creation and storage models."""

from typing import Any, Literal

from pydantic import BaseModel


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
    declaration: ProjectDeclaration = ProjectDeclaration()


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


class PhotoChange(BaseModel):
    action: Literal["keep", "replace", "remove"] = "keep"
    staged_id: str | None = None


class ProjectSaveRequest(BaseModel):
    path: str
    name: str
    chapter_ids: list[str]
    values: dict[str, Any] = {}
    photo_changes: dict[str, PhotoChange] = {}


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


class PhotoDiscardRequest(BaseModel):
    path: str
    staged_ids: list[str] = []


class PhotoDiscardResponse(BaseModel):
    deleted: list[str] = []
