"""Inspection standard catalog endpoints."""

from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, error_response
from uavshield.standards.models import (
    StandardCatalog,
    StandardDocument,
    StandardIdentityUpdate,
)
from uavshield.standards.repository import (
    StandardCorruptError,
    StandardIdentityConflictError,
    StandardNotEditableError,
    StandardNotFoundError,
    StandardsRepository,
    StandardWriteError,
)
from uavshield.standards.validation import IdentityError, normalize_identity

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
        standard_version_id: str, update: StandardIdentityUpdate
    ) -> StandardDocument | JSONResponse:
        try:
            name, standard_id, version = normalize_identity(
                update.name, update.standard_id, update.version
            )
        except IdentityError as error:
            return error_response(
                422,
                "standard_identity_invalid",
                error.message_key,
                field_path=error.field,
            )

        try:
            return repository.update_identity(standard_version_id, name, standard_id, version)
        except StandardNotFoundError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except StandardNotEditableError:
            return error_response(409, "standard_not_editable", "errors.standards.notEditable")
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

    return router
