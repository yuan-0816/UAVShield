"""Self-declaration template API models."""

from pydantic import BaseModel


class TemplateSelectionUpdate(BaseModel):
    path: str


class TemplateSelection(BaseModel):
    path: str | None
    exists: bool


class TemplateScanRow(BaseModel):
    field_id: str | None
    display_name: str | None
    tag: str
    expected_count: int
    actual_count: int
    control_type: str | None
    sync_status: str
    text_status: str
    status: str
    nearby_text: str | None


class TemplateScanIssue(BaseModel):
    kind: str
    tag: str | None
    detail: dict[str, str] = {}


class TemplateScanResponse(BaseModel):
    path: str
    rows: list[TemplateScanRow]
    issues: list[TemplateScanIssue]
    nested_detected: bool
    valid: bool
