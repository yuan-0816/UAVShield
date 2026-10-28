"""Project information catalog models."""

from typing import Literal

from pydantic import BaseModel

ProjectInfoFieldType = Literal[
    "single_line_text",
    "multi_line_text",
    "date",
    "datetime_hour",
    "name_list",
    "photo_group",
]

ProjectInfoRequirement = Literal["required_on_create", "required_before_report", "optional"]


class ProjectInfoPhotoSlot(BaseModel):
    id: str
    display_name: str
    requirement: ProjectInfoRequirement = "optional"
    is_active: bool = True


class ProjectInfoField(BaseModel):
    id: str
    display_name: str
    field_type: ProjectInfoFieldType
    requirement: ProjectInfoRequirement = "optional"
    declaration_tag: str | None = None
    declaration_tag_history: list[str] = []
    is_active: bool = True
    photo_slots: list[ProjectInfoPhotoSlot] = []


class ProjectInfoGroup(BaseModel):
    id: str
    display_name: str
    fields: list[ProjectInfoField] = []


class ProjectInfoCatalog(BaseModel):
    groups: list[ProjectInfoGroup] = []


class ProjectInfoPhotoSlotUpdate(BaseModel):
    id: str
    display_name: str
    requirement: str = "optional"
    is_active: bool = True


class ProjectInfoFieldUpdate(BaseModel):
    id: str
    display_name: str
    field_type: str
    requirement: str = "optional"
    declaration_tag: str | None = None
    declaration_tag_history: list[str] = []
    is_active: bool = True
    photo_slots: list[ProjectInfoPhotoSlotUpdate] = []


class ProjectInfoGroupUpdate(BaseModel):
    id: str
    display_name: str
    fields: list[ProjectInfoFieldUpdate] = []


class ProjectInfoCatalogUpdate(BaseModel):
    groups: list[ProjectInfoGroupUpdate] = []
