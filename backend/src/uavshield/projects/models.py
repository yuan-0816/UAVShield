"""Project creation and storage models."""

from typing import Any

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


class ProjectSaveRequest(BaseModel):
    path: str
    name: str
    chapter_ids: list[str]
    values: dict[str, Any] = {}
