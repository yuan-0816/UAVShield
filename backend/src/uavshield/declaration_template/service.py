"""Application service for self-declaration template selection and scanning."""

from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from uavshield.declaration_template.approval import (
    TemplateApproval,
    TemplateApprovalRepository,
    baseline_of,
)
from uavshield.declaration_template.models import (
    TemplateScanControlInfo,
    TemplateScanIssue,
    TemplateScanResponse,
    TemplateScanRow,
)
from uavshield.declaration_template.repository import (
    DeclarationTemplateRepository,
    TemplateFileMissingError,
    TemplatePathInvalidError,
    TemplateSelectionCorruptError,
    validate_template_path,
)
from uavshield.declaration_template.scanner import (
    CatalogFieldView,
    TemplateParseError,
    TemplateScanResult,
    scan_declaration_template,
)
from uavshield.declaration_template.sync import (
    SyncApplyResult,
    SyncConflictError,
    SyncDisconnectResult,
    SyncPackageError,
    SyncPlanResult,
    UnlockResult,
    apply_sync_plan,
    build_sync_plan,
    controls_have_deletion_lock,
    disconnect_sync_tag,
    unlock_template_for_edit,
)
from uavshield.project_information.repository import (
    ProjectInfoCorruptError,
    ProjectInfoRepository,
)


class TemplateNotSelectedError(Exception):
    """Raised when scanning without a saved template path."""


class TemplateMissingError(Exception):
    """Raised when the saved template file no longer exists."""


class TemplateUnreadableError(Exception):
    """Raised when the saved template cannot be parsed as DOCX."""


class TemplateLockedError(Exception):
    """Raised when the template file is held open by another program."""


class TemplateSyncConflictError(Exception):
    """Raised when repeated controls hold conflicting actual values."""

    def __init__(self, conflicts: dict[str, list[str]]) -> None:
        super().__init__(f"conflicting repeated values: {conflicts}")
        self.conflicts = conflicts


class TemplateApprovalNotReadyError(Exception):
    """Raised when the template cannot be approved in its current state."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True, slots=True)
class ApprovalStatusView:
    selection_path: str | None
    selection_exists: bool
    approved: bool
    needs_update: bool
    approved_path: str | None
    approved_exists: bool
    approved_at: str | None
    baseline_fields: list[dict[str, str]]


class DeclarationTemplateService:
    def __init__(
        self,
        template_repository: DeclarationTemplateRepository,
        catalog_repository: ProjectInfoRepository,
        approval_repository: TemplateApprovalRepository | None = None,
    ) -> None:
        self._templates = template_repository
        self._catalog = catalog_repository
        self._approvals = approval_repository

    def get_selection(self) -> tuple[Path | None, bool]:
        try:
            saved = self._templates.get_path()
        except TemplateSelectionCorruptError:
            raise
        if saved is None:
            return None, False
        try:
            resolved = validate_template_path(str(saved))
        except TemplatePathInvalidError:
            return saved, False
        except TemplateFileMissingError:
            return saved, False
        return resolved, True

    def save_selection(self, raw: str) -> Path:
        return self._templates.save_path(raw)

    def scan_saved(self) -> tuple[Path, TemplateScanResult]:
        try:
            saved = self._templates.get_path()
        except TemplateSelectionCorruptError as error:
            raise TemplateUnreadableError from error
        if saved is None:
            raise TemplateNotSelectedError
        try:
            resolved = validate_template_path(str(saved))
        except TemplateFileMissingError as error:
            raise TemplateMissingError from error
        except TemplatePathInvalidError as error:
            raise TemplateUnreadableError from error
        fields = self._catalog_fields()
        try:
            result = scan_declaration_template(resolved, fields)
        except PermissionError as error:
            raise TemplateLockedError from error
        except TemplateParseError as error:
            raise TemplateUnreadableError from error
        return resolved, result

    def _catalog_fields(self) -> list[CatalogFieldView]:
        try:
            catalog = self._catalog.get()
        except ProjectInfoCorruptError as error:
            raise TemplateUnreadableError from error
        return [
            CatalogFieldView(
                field_id=field.id,
                display_name=field.display_name,
                field_type=field.field_type,
                is_active=field.is_active,
                current_tag=field.declaration_tag,
                history_tags=list(field.declaration_tag_history),
                requirement=field.requirement,
            )
            for group in catalog.groups
            for field in group.fields
        ]

    def _saved_path(self) -> Path:
        try:
            saved = self._templates.get_path()
        except TemplateSelectionCorruptError as error:
            raise TemplateUnreadableError from error
        if saved is None:
            raise TemplateNotSelectedError
        try:
            return validate_template_path(str(saved))
        except TemplateFileMissingError as error:
            raise TemplateMissingError from error
        except TemplatePathInvalidError as error:
            raise TemplateUnreadableError from error

    def sync_plan_saved(self) -> tuple[Path, SyncPlanResult]:
        resolved = self._saved_path()
        fields = self._catalog_fields()
        try:
            plan = build_sync_plan(resolved, fields)
        except PermissionError as error:
            raise TemplateLockedError from error
        except SyncPackageError as error:
            raise TemplateUnreadableError from error
        return resolved, plan

    def apply_sync_saved(self) -> tuple[Path, SyncApplyResult]:
        resolved = self._saved_path()
        fields = self._catalog_fields()
        try:
            applied = apply_sync_plan(resolved, fields)
        except SyncConflictError as error:
            raise TemplateSyncConflictError(error.conflicts) from error
        except PermissionError as error:
            raise TemplateLockedError from error
        except SyncPackageError as error:
            raise TemplateUnreadableError from error
        except OSError as error:
            raise TemplateUnreadableError from error
        return resolved, applied

    def unlock_saved(self) -> tuple[Path, UnlockResult]:
        resolved = self._saved_path()
        fields = self._catalog_fields()
        try:
            unlocked = unlock_template_for_edit(resolved, fields)
        except PermissionError as error:
            raise TemplateLockedError from error
        except SyncPackageError as error:
            raise TemplateUnreadableError from error
        except OSError as error:
            raise TemplateUnreadableError from error
        return resolved, unlocked

    def disconnect_saved(self, tag: str) -> tuple[Path, SyncDisconnectResult]:
        resolved = self._saved_path()
        fields = self._catalog_fields()
        try:
            disconnected = disconnect_sync_tag(resolved, fields, tag)
        except PermissionError as error:
            raise TemplateLockedError from error
        except SyncPackageError as error:
            raise TemplateUnreadableError from error
        except OSError as error:
            raise TemplateUnreadableError from error
        return resolved, disconnected

    def approval_status(self) -> ApprovalStatusView:
        saved_path, saved_exists = self.get_selection()
        approval: TemplateApproval | None = None
        if self._approvals is not None:
            approval = self._approvals.read()
        selection_path = str(saved_path) if saved_path is not None else None
        if approval is None:
            return ApprovalStatusView(
                selection_path=selection_path,
                selection_exists=saved_exists,
                approved=False,
                needs_update=False,
                approved_path=None,
                approved_exists=False,
                approved_at=None,
                baseline_fields=[],
            )
        try:
            fields = self._catalog_fields()
        except TemplateUnreadableError:
            return ApprovalStatusView(
                selection_path=selection_path,
                selection_exists=saved_exists,
                approved=True,
                needs_update=True,
                approved_path=approval.path,
                approved_exists=Path(approval.path).is_file(),
                approved_at=approval.approved_at,
                baseline_fields=list(approval.baseline_fields),
            )
        _, current_hash = baseline_of(fields)
        needs_update = (
            current_hash != approval.catalog_hash
            or (selection_path is not None and selection_path != approval.path)
            or (selection_path is None)
        )
        return ApprovalStatusView(
            selection_path=selection_path,
            selection_exists=saved_exists,
            approved=True,
            needs_update=needs_update,
            approved_path=approval.path,
            approved_exists=Path(approval.path).is_file(),
            approved_at=approval.approved_at,
            baseline_fields=list(approval.baseline_fields),
        )

    def approve_saved(self) -> TemplateApproval:
        if self._approvals is None:
            raise TemplateUnreadableError
        resolved = self._saved_path()
        fields = self._catalog_fields()
        try:
            result = scan_declaration_template(resolved, fields)
        except TemplateParseError as error:
            raise TemplateUnreadableError from error
        if result.nested_detected:
            raise TemplateApprovalNotReadyError("nested_control")
        if not result.valid:
            raise TemplateApprovalNotReadyError("scan_invalid")
        for row in result.rows:
            if row.actual_count > 1 and row.sync_status != "synced":
                raise TemplateApprovalNotReadyError("unsynced")
        try:
            if not controls_have_deletion_lock(resolved, fields):
                apply_sync_plan(resolved, fields)
        except SyncConflictError as error:
            raise TemplateApprovalNotReadyError("conflict") from error
        except SyncPackageError as error:
            raise TemplateUnreadableError from error
        except OSError as error:
            raise TemplateUnreadableError from error
        baseline_fields, catalog_hash = baseline_of(fields)
        approved_at = datetime.now(UTC).isoformat()
        return self._approvals.write(
            path=str(resolved),
            approved_at=approved_at,
            baseline_fields=baseline_fields,
            catalog_hash=catalog_hash,
        )


def to_scan_response(path: Path, result: TemplateScanResult) -> TemplateScanResponse:
    return TemplateScanResponse(
        path=str(path),
        rows=[
            TemplateScanRow(
                field_id=row.field_id,
                display_name=row.display_name,
                tag=row.tag,
                expected_count=row.expected_count,
                actual_count=row.actual_count,
                control_type=row.control_type,
                sync_status=row.sync_status,
                text_status=row.text_status,
                status=row.status,
                nearby_text=row.nearby_text,
                titles=list(row.titles),
                first_seen_order=row.first_seen_order,
            )
            for row in result.rows
        ],
        issues=[
            TemplateScanIssue(
                kind=issue.kind,
                tag=issue.tag,
                detail=dict(issue.detail),
                controls=[
                    TemplateScanControlInfo(
                        nearby_text=control.nearby_text,
                        title=control.title,
                    )
                    for control in issue.controls
                ],
            )
            for issue in result.issues
        ],
        nested_detected=result.nested_detected,
        valid=result.valid,
    )
