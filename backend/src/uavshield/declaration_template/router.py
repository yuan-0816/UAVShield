"""Self-declaration template selection and scan endpoints."""

from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from uavshield.declaration_template.approval import TemplateApprovalCorruptError
from uavshield.declaration_template.models import (
    TemplateApprovalBaselineField,
    TemplateApprovalStatus,
    TemplateScanResponse,
    TemplateSelection,
    TemplateSelectionUpdate,
    TemplateSyncApplyResponse,
    TemplateSyncDisconnectRequest,
    TemplateSyncDisconnectResponse,
    TemplateSyncPlanEntry,
    TemplateSyncPlanResponse,
    TemplateUnlockResponse,
)
from uavshield.declaration_template.repository import (
    TemplateFileMissingError,
    TemplatePathInvalidError,
    TemplateSelectionCorruptError,
    TemplateSelectionWriteError,
)
from uavshield.declaration_template.service import (
    ApprovalStatusView,
    DeclarationTemplateService,
    TemplateApprovalNotReadyError,
    TemplateLockedError,
    TemplateMissingError,
    TemplateNotSelectedError,
    TemplateSyncConflictError,
    TemplateUnreadableError,
    to_scan_response,
)
from uavshield.errors import ApiError, error_response

RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ApiError},
    409: {"model": ApiError},
    422: {"model": ApiError},
    500: {"model": ApiError},
}


def build_declaration_template_router(
    service: DeclarationTemplateService,
) -> APIRouter:
    router = APIRouter(tags=["declaration-template"], responses=RESPONSES)

    @router.get("/declaration-template/selection", response_model=TemplateSelection)
    def read_selection() -> TemplateSelection | JSONResponse:
        try:
            path, exists = service.get_selection()
        except TemplateSelectionCorruptError:
            return error_response(
                500,
                "template_selection_corrupt",
                "errors.declarationTemplate.corrupt",
            )
        return TemplateSelection(path=str(path) if path is not None else None, exists=exists)

    @router.put("/declaration-template/selection", response_model=TemplateSelection)
    def replace_selection(
        update: TemplateSelectionUpdate,
    ) -> TemplateSelection | JSONResponse:
        try:
            resolved = service.save_selection(update.path)
        except TemplatePathInvalidError:
            return error_response(422, "template_invalid", "errors.declarationTemplate.invalidPath")
        except TemplateFileMissingError:
            return error_response(404, "template_not_found", "errors.declarationTemplate.notFound")
        except TemplateSelectionWriteError:
            return error_response(
                500, "template_write_failed", "errors.declarationTemplate.writeFailed"
            )
        return TemplateSelection(path=str(resolved), exists=True)

    @router.post("/declaration-template/scan", response_model=TemplateScanResponse)
    def scan_template() -> TemplateScanResponse | JSONResponse:
        try:
            path, result = service.scan_saved()
        except TemplateNotSelectedError:
            return error_response(
                404, "template_not_selected", "errors.declarationTemplate.notSelected"
            )
        except TemplateMissingError:
            return error_response(404, "template_not_found", "errors.declarationTemplate.notFound")
        except TemplateLockedError:
            return error_response(409, "template_locked", "errors.declarationTemplate.locked")
        except TemplateUnreadableError:
            return error_response(
                422, "template_unreadable", "errors.declarationTemplate.unreadable"
            )
        return to_scan_response(path, result)

    @router.post("/declaration-template/sync-plan", response_model=TemplateSyncPlanResponse)
    def sync_plan() -> TemplateSyncPlanResponse | JSONResponse:
        try:
            path, plan = service.sync_plan_saved()
        except TemplateNotSelectedError:
            return error_response(
                404, "template_not_selected", "errors.declarationTemplate.notSelected"
            )
        except TemplateMissingError:
            return error_response(404, "template_not_found", "errors.declarationTemplate.notFound")
        except TemplateLockedError:
            return error_response(409, "template_locked", "errors.declarationTemplate.locked")
        except TemplateUnreadableError:
            return error_response(
                422, "template_unreadable", "errors.declarationTemplate.unreadable"
            )
        return TemplateSyncPlanResponse(
            path=str(path),
            entries=[
                TemplateSyncPlanEntry(
                    tag=entry.tag,
                    field_id=entry.field_id,
                    control_count=entry.control_count,
                    store_item_id=entry.store_item_id,
                    xpath=entry.xpath,
                    already_synced=entry.already_synced,
                    has_conflict=entry.has_conflict,
                    conflict_values=list(entry.conflict_values),
                )
                for entry in plan.entries
            ],
            can_apply=plan.can_apply,
            conflict_tags=list(plan.conflict_tags),
        )

    @router.post("/declaration-template/sync-apply", response_model=TemplateSyncApplyResponse)
    def sync_apply() -> TemplateSyncApplyResponse | JSONResponse:
        try:
            path, applied = service.apply_sync_saved()
        except TemplateNotSelectedError:
            return error_response(
                404, "template_not_selected", "errors.declarationTemplate.notSelected"
            )
        except TemplateMissingError:
            return error_response(404, "template_not_found", "errors.declarationTemplate.notFound")
        except TemplateSyncConflictError as error:
            return error_response(
                409,
                "template_sync_conflict",
                "errors.declarationTemplate.syncConflict",
                params={"tags": ", ".join(sorted(error.conflicts))},
            )
        except TemplateLockedError:
            return error_response(409, "template_locked", "errors.declarationTemplate.locked")
        except TemplateUnreadableError:
            return error_response(
                422, "template_unreadable", "errors.declarationTemplate.unreadable"
            )
        return TemplateSyncApplyResponse(
            path=str(path),
            bound_tags=list(applied.bound_tags),
            store_item_id=applied.store_item_id,
            created_parts=list(applied.created_parts),
        )

    @router.post(
        "/declaration-template/sync-disconnect",
        response_model=TemplateSyncDisconnectResponse,
    )
    def sync_disconnect(
        request: TemplateSyncDisconnectRequest,
    ) -> TemplateSyncDisconnectResponse | JSONResponse:
        try:
            path, disconnected = service.disconnect_saved(request.tag)
        except TemplateNotSelectedError:
            return error_response(
                404, "template_not_selected", "errors.declarationTemplate.notSelected"
            )
        except TemplateMissingError:
            return error_response(404, "template_not_found", "errors.declarationTemplate.notFound")
        except TemplateLockedError:
            return error_response(409, "template_locked", "errors.declarationTemplate.locked")
        except TemplateUnreadableError:
            return error_response(
                422, "template_unreadable", "errors.declarationTemplate.unreadable"
            )
        return TemplateSyncDisconnectResponse(
            path=str(path),
            tag=disconnected.tag,
            disconnected_count=disconnected.disconnected_count,
        )

    @router.post("/declaration-template/unlock", response_model=TemplateUnlockResponse)
    def unlock_template() -> TemplateUnlockResponse | JSONResponse:
        try:
            path, unlocked = service.unlock_saved()
        except TemplateNotSelectedError:
            return error_response(
                404, "template_not_selected", "errors.declarationTemplate.notSelected"
            )
        except TemplateMissingError:
            return error_response(404, "template_not_found", "errors.declarationTemplate.notFound")
        except TemplateLockedError:
            return error_response(409, "template_locked", "errors.declarationTemplate.locked")
        except TemplateUnreadableError:
            return error_response(
                422, "template_unreadable", "errors.declarationTemplate.unreadable"
            )
        return TemplateUnlockResponse(path=str(path), unlocked_count=unlocked.unlocked_count)

    def _to_approval_status(status: ApprovalStatusView) -> TemplateApprovalStatus:
        return TemplateApprovalStatus(
            selection_path=status.selection_path,
            selection_exists=status.selection_exists,
            approved=status.approved,
            needs_update=status.needs_update,
            approved_path=status.approved_path,
            approved_exists=status.approved_exists,
            approved_at=status.approved_at,
            baseline_fields=[
                TemplateApprovalBaselineField(field_id=item["field_id"], tag=item["tag"])
                for item in status.baseline_fields
            ],
        )

    @router.get("/declaration-template/approval", response_model=TemplateApprovalStatus)
    def read_approval() -> TemplateApprovalStatus | JSONResponse:
        try:
            status = service.approval_status()
        except TemplateSelectionCorruptError:
            return error_response(
                500,
                "template_selection_corrupt",
                "errors.declarationTemplate.corrupt",
            )
        except TemplateApprovalCorruptError:
            return error_response(
                500,
                "template_approval_corrupt",
                "errors.declarationTemplate.approvalCorrupt",
            )
        return _to_approval_status(status)

    @router.post("/declaration-template/approve", response_model=TemplateApprovalStatus)
    def approve_template() -> TemplateApprovalStatus | JSONResponse:
        try:
            service.approve_saved()
        except TemplateNotSelectedError:
            return error_response(
                404, "template_not_selected", "errors.declarationTemplate.notSelected"
            )
        except TemplateMissingError:
            return error_response(404, "template_not_found", "errors.declarationTemplate.notFound")
        except TemplateApprovalNotReadyError as error:
            return error_response(
                422,
                "template_not_approved",
                "errors.declarationTemplate.notApproved",
                params={"reason": error.reason},
            )
        except TemplateUnreadableError:
            return error_response(
                422, "template_unreadable", "errors.declarationTemplate.unreadable"
            )
        try:
            status = service.approval_status()
        except TemplateSelectionCorruptError:
            return error_response(
                500,
                "template_selection_corrupt",
                "errors.declarationTemplate.corrupt",
            )
        except TemplateApprovalCorruptError:
            return error_response(
                500,
                "template_approval_corrupt",
                "errors.declarationTemplate.approvalCorrupt",
            )
        return _to_approval_status(status)

    return router
