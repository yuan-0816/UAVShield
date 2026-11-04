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
    titles: list[str]
    first_seen_order: int | None


class TemplateScanControlInfo(BaseModel):
    nearby_text: str | None = None
    title: str | None = None


class TemplateScanIssue(BaseModel):
    kind: str
    tag: str | None
    detail: dict[str, str] = {}
    controls: list[TemplateScanControlInfo] = []


class TemplateScanResponse(BaseModel):
    path: str
    rows: list[TemplateScanRow]
    issues: list[TemplateScanIssue]
    nested_detected: bool
    valid: bool


class TemplateSyncPlanEntry(BaseModel):
    tag: str
    field_id: str
    control_count: int
    store_item_id: str
    xpath: str
    already_synced: bool
    has_conflict: bool
    conflict_values: list[str] = []


class TemplateSyncPlanResponse(BaseModel):
    path: str
    entries: list[TemplateSyncPlanEntry]
    can_apply: bool
    conflict_tags: list[str] = []


class TemplateSyncApplyResponse(BaseModel):
    path: str
    bound_tags: list[str] = []
    store_item_id: str
    created_parts: list[str] = []


class TemplateUnlockResponse(BaseModel):
    path: str
    unlocked_count: int


class TemplateSyncDisconnectRequest(BaseModel):
    tag: str


class TemplateSyncDisconnectResponse(BaseModel):
    path: str
    tag: str
    disconnected_count: int


class TemplateApprovalBaselineField(BaseModel):
    field_id: str
    tag: str


class TemplateApprovalStatus(BaseModel):
    selection_path: str | None
    selection_exists: bool
    approved: bool
    needs_update: bool
    approved_path: str | None = None
    approved_exists: bool = False
    approved_at: str | None = None
    baseline_fields: list[TemplateApprovalBaselineField] = []
