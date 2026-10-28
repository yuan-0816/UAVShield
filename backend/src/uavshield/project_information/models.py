"""Project information catalog models."""

from typing import Literal

from pydantic import BaseModel

ProjectInfoFieldType = Literal[
    "single_line_text", "multi_line_text", "date", "datetime_hour", "name_list"
]

ProjectInfoRequirement = Literal["required_on_create", "required_before_report", "optional"]


class ProjectInfoField(BaseModel):
    id: str
    display_name: str
    field_type: ProjectInfoFieldType
    requirement: ProjectInfoRequirement = "optional"
    declaration_tag: str | None = None
    declaration_tag_history: list[str] = []
    is_active: bool = True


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
    requirement: str = "optional"
    declaration_tag: str | None = None
    declaration_tag_history: list[str] = []
    is_active: bool = True


class ProjectInfoGroupUpdate(BaseModel):
    id: str
    display_name: str
    fields: list[ProjectInfoFieldUpdate] = []


class ProjectInfoCatalogUpdate(BaseModel):
    groups: list[ProjectInfoGroupUpdate] = []
