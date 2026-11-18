"""Inspection standard catalog endpoints."""

from typing import Any

from fastapi import APIRouter, Response
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, ApiIssue, error_response
from uavshield.standards.draft import normalize_draft
from uavshield.standards.errata import StandardErrataEmptyError, StandardErrataValidationError
from uavshield.standards.models import (
    StandardCatalog,
    StandardCopyRequest,
    StandardDocument,
    StandardDraftUpdate,
    StandardErrata,
)
from uavshield.standards.repository import (
    StandardActivationError,
    StandardCopyUnavailableError,
    StandardCorruptError,
    StandardIdentityConflictError,
    StandardIdentityFixedError,
    StandardNotDeactivatableError,
    StandardNotEditableError,
    StandardNotFoundError,
    StandardNotLockedError,
    StandardsRepository,
    StandardStatusConflictError,
    StandardStructureLockedError,
    StandardWriteError,
)
from uavshield.standards.validation import DraftFieldError

RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ApiError},
    409: {"model": ApiError},
    422: {"model": ApiError},
    500: {"model": ApiError},
}


def build_standards_router(repository: StandardsRepository) -> APIRouter:
    router = APIRouter(tags=["standards"], responses=RESPONSES)

    @router.get("/standards", response_model=StandardCatalog)
    def list_standards() -> StandardCatalog | JSONResponse:
        try:
            return repository.catalog()
        except StandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")

    @router.post("/standards", response_model=StandardDocument, status_code=201)
    def create_standard() -> StandardDocument | JSONResponse:
        try:
            return repository.create_draft()
        except StandardWriteError:
            return error_response(500, "standard_write_failed", "errors.standards.writeFailed")

    @router.get("/standards/{standard_version_id}", response_model=StandardDocument)
    def read_standard(standard_version_id: str) -> StandardDocument | JSONResponse:
        try:
            return repository.get(standard_version_id)
        except StandardNotFoundError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except StandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")

    @router.put("/standards/{standard_version_id}", response_model=StandardDocument)
    def update_standard(
        standard_version_id: str, update: StandardDraftUpdate
    ) -> StandardDocument | JSONResponse:
        try:
            normalized = normalize_draft(update)
        except DraftFieldError as error:
            return error_response(
                422,
                "standard_draft_invalid",
                error.message_key,
                field_path=error.field,
            )

        try:
            return repository.update_draft(standard_version_id, normalized)
        except DraftFieldError as error:
            return error_response(
                422,
                "standard_draft_invalid",
                error.message_key,
                field_path=error.field,
            )
        except StandardNotFoundError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except StandardNotEditableError:
            return error_response(409, "standard_not_editable", "errors.standards.notEditable")
        except StandardIdentityFixedError:
            return error_response(
                409,
                "standard_identity_fixed",
                "errors.standards.identityFixed",
                field_path="standard_id",
            )
        except StandardIdentityConflictError:
            return error_response(
                409,
                "standard_identity_conflict",
                "errors.standards.identityConflict",
                field_path="version",
            )
        except StandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")
        except StandardWriteError:
            return error_response(500, "standard_write_failed", "errors.standards.writeFailed")

    @router.patch("/standards/{standard_version_id}/errata", response_model=StandardDocument)
    def correct_standard(
        standard_version_id: str, errata: StandardErrata
    ) -> StandardDocument | JSONResponse:
        try:
            return repository.correct(standard_version_id, errata)
        except StandardNotFoundError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except StandardNotLockedError:
            return error_response(409, "standard_not_locked", "errors.standards.errataNotLocked")
        except StandardErrataEmptyError:
            return error_response(422, "standard_errata_empty", "errors.standards.errataEmpty")
        except StandardErrataValidationError as error:
            issues = [
                ApiIssue(
                    field_path=issue.field_path,
                    message_key=issue.message_key,
                    params=issue.params,
                )
                for issue in error.issues
            ]
            return error_response(
                422,
                "standard_errata_invalid",
                "errors.standards.errataInvalid",
                field_path=error.issues[0].field_path,
                issues=issues,
            )
        except StandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")
        except StandardWriteError:
            return error_response(500, "standard_write_failed", "errors.standards.writeFailed")

    @router.post("/standards/{standard_version_id}/activate", response_model=StandardDocument)
    def activate_standard(standard_version_id: str) -> StandardDocument | JSONResponse:
        try:
            return repository.activate(standard_version_id)
        except StandardNotFoundError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except StandardActivationError as error:
            issues = [
                ApiIssue(
                    field_path=issue.field_path,
                    message_key=issue.message_key,
                    params=issue.params,
                )
                for issue in error.issues
            ]
            return error_response(
                422,
                "standard_invalid",
                "errors.standards.invalidForActivation",
                field_path=error.issues[0].field_path,
                issues=issues,
            )
        except StandardStatusConflictError:
            return error_response(
                409, "standard_status_conflict", "errors.standards.statusConflict"
            )
        except StandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")
        except StandardWriteError:
            return error_response(500, "standard_write_failed", "errors.standards.writeFailed")

    @router.post("/standards/{standard_version_id}/deactivate", response_model=StandardDocument)
    def deactivate_standard(standard_version_id: str) -> StandardDocument | JSONResponse:
        try:
            return repository.deactivate(standard_version_id)
        except StandardNotFoundError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except StandardNotDeactivatableError:
            return error_response(
                409, "standard_not_deactivatable", "errors.standards.notDeactivatable"
            )
        except StandardStatusConflictError:
            return error_response(
                409, "standard_status_conflict", "errors.standards.statusConflict"
            )
        except StandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")
        except StandardWriteError:
            return error_response(500, "standard_write_failed", "errors.standards.writeFailed")

    @router.post(
        "/standards/{standard_version_id}/return-to-draft", response_model=StandardDocument
    )
    def return_standard_to_draft(standard_version_id: str) -> StandardDocument | JSONResponse:
        try:
            return repository.return_to_draft(standard_version_id)
        except StandardNotFoundError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except StandardStructureLockedError:
            return error_response(
                409, "standard_structure_locked", "errors.standards.structureLocked"
            )
        except StandardStatusConflictError:
            return error_response(
                409, "standard_status_conflict", "errors.standards.statusConflict"
            )
        except StandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")
        except StandardWriteError:
            return error_response(500, "standard_write_failed", "errors.standards.writeFailed")

    @router.post(
        "/standards/{standard_version_id}/copy",
        response_model=StandardDocument,
        status_code=201,
    )
    def copy_standard_version(
        standard_version_id: str, request: StandardCopyRequest
    ) -> StandardDocument | JSONResponse:
        try:
            return repository.copy_version(standard_version_id, request.version)
        except DraftFieldError as error:
            return error_response(
                422,
                "standard_copy_invalid",
                error.message_key,
                field_path=error.field,
            )
        except StandardNotFoundError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except StandardCopyUnavailableError:
            return error_response(
                409, "standard_copy_unavailable", "errors.standards.copyUnavailable"
            )
        except StandardIdentityConflictError:
            return error_response(
                409,
                "standard_identity_conflict",
                "errors.standards.identityConflict",
                field_path="version",
            )
        except StandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")
        except StandardWriteError:
            return error_response(500, "standard_write_failed", "errors.standards.writeFailed")

    @router.delete(
        "/standards/{standard_version_id}",
        status_code=204,
        response_model=None,
    )
    def delete_standard_version(standard_version_id: str) -> Response | JSONResponse:
        try:
            repository.delete(standard_version_id)
        except StandardNotFoundError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except StandardStructureLockedError:
            return error_response(
                409, "standard_structure_locked", "errors.standards.structureLocked"
            )
        except StandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")
        except StandardWriteError:
            return error_response(500, "standard_write_failed", "errors.standards.writeFailed")
        return Response(status_code=204)

    return router
