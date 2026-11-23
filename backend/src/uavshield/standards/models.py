"""Validated JSON models for an inspection standard version."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from uavshield.standards.validation import STANDARD_ID_PATTERN, VERSION_PATTERN

StandardStatus = Literal["draft", "active", "inactive"]
CriterionLogic = Literal["AND", "OR"]
InspectionTarget = Literal["UAV", "GCS"]


class TestItem(BaseModel):
    test_item_id: str
    name: str
    targets: list[InspectionTarget]
    purpose: str
    method: str
    criteria: list[str]
    criteria_logic: CriterionLogic
    tool_source_ids: list[str] = Field(default_factory=list[str])


class Chapter(BaseModel):
    chapter_id: str
    name: str
    test_items: list[TestItem]


class StandardDocument(BaseModel):
    standard_version_id: str
    standard_id: str
    name: str
    version: str
    release_date: str = ""
    doc_moda_no: str = ""
    doc_motc_no: str = ""
    status: StandardStatus
    structure_locked: bool
    locked_at: datetime | None
    last_corrected_at: datetime | None
    copied_from_standard_version_id: str | None = None
    chapters: list[Chapter]

    @field_validator("standard_id")
    @classmethod
    def validate_standard_id(cls, value: str) -> str:
        if value and STANDARD_ID_PATTERN.fullmatch(value) is None:
            raise ValueError("standard_id must use lowercase letters, digits, and hyphens")
        return value

    @field_validator("version")
    @classmethod
    def validate_version(cls, value: str) -> str:
        if value and VERSION_PATTERN.fullmatch(value) is None:
            raise ValueError("version must use dot-separated numeric segments")
        return value


class StandardDraftUpdate(BaseModel):
    name: str
    standard_id: str
    version: str
    release_date: str = ""
    doc_moda_no: str = ""
    doc_motc_no: str = ""
    chapters: list[Chapter]


class StandardCopyRequest(BaseModel):
    version: str


class ErrataTextChange(BaseModel):
    old: str
    new: str


class ErrataCriterionChange(BaseModel):
    index: int
    old: str
    new: str


class ErrataTestItemChange(BaseModel):
    test_item_id: str
    name: ErrataTextChange | None = None
    purpose: ErrataTextChange | None = None
    method: ErrataTextChange | None = None
    criteria: list[ErrataCriterionChange] = []


class ErrataChapterChange(BaseModel):
    chapter_id: str
    name: ErrataTextChange | None = None
    test_items: list[ErrataTestItemChange] = []


class StandardErrata(BaseModel):
    name: ErrataTextChange | None = None
    release_date: ErrataTextChange | None = None
    doc_moda_no: ErrataTextChange | None = None
    doc_motc_no: ErrataTextChange | None = None
    chapters: list[ErrataChapterChange] = []


class StandardVersionSummary(BaseModel):
    standard_version_id: str
    name: str
    version: str
    release_date: str = ""
    doc_moda_no: str = ""
    doc_motc_no: str = ""
    status: StandardStatus
    structure_locked: bool
    locked_at: datetime | None
    last_corrected_at: datetime | None


class StandardGroup(BaseModel):
    standard_id: str
    versions: list[StandardVersionSummary]


class StandardCatalog(BaseModel):
    groups: list[StandardGroup]
