"""Project information catalog models."""

from typing import Literal

from pydantic import BaseModel

ProjectInfoFieldType = Literal["single_line_text", "multi_line_text"]


class ProjectInfoField(BaseModel):
    id: str
    display_name: str
    field_type: ProjectInfoFieldType


class ProjectInfoGroup(BaseModel):
    id: str
    display_name: str
    fields: list[ProjectInfoField] = []


class ProjectInfoCatalog(BaseModel):
    groups: list[ProjectInfoGroup] = []


class ProjectInfoFieldUpdate(BaseModel):
    id: str
    display_name: str
    field_type: str


class ProjectInfoGroupUpdate(BaseModel):
    id: str
    display_name: str
    fields: list[ProjectInfoFieldUpdate] = []


class ProjectInfoCatalogUpdate(BaseModel):
    groups: list[ProjectInfoGroupUpdate] = []
