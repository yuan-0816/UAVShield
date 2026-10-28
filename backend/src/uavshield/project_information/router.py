"""Project information catalog endpoints."""

from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, ApiIssue, error_response
from uavshield.project_information.models import (
    ProjectInfoCatalog,
    ProjectInfoCatalogUpdate,
)
from uavshield.project_information.repository import (
    ProjectInfoCorruptError,
    ProjectInfoRepository,
    ProjectInfoValidationError,
    ProjectInfoWriteError,
)

RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ApiError},
    409: {"model": ApiError},
    422: {"model": ApiError},
    500: {"model": ApiError},
}


def build_project_information_router(
    repository: ProjectInfoRepository,
) -> APIRouter:
    router = APIRouter(tags=["project-information"], responses=RESPONSES)

    @router.get("/project-information/catalog", response_model=ProjectInfoCatalog)
    def read_catalog() -> ProjectInfoCatalog | JSONResponse:
        try:
            return repository.get()
        except ProjectInfoCorruptError:
            return error_response(
                500,
                "project_information_corrupt",
                "errors.projectInformation.corrupt",
            )

    @router.put("/project-information/catalog", response_model=ProjectInfoCatalog)
    def replace_catalog(
        update: ProjectInfoCatalogUpdate,
    ) -> ProjectInfoCatalog | JSONResponse:
        try:
            return repository.save(update)
        except ProjectInfoValidationError as error:
            issues = [
                ApiIssue(
                    field_path=issue.field_path,
                    message_key=issue.message_key,
                    params=issue.params or {},
                )
                for issue in error.issues
            ]
            return error_response(
                422,
                "project_information_invalid",
                "errors.projectInformation.invalid",
                field_path=error.issues[0].field_path,
                issues=issues,
            )
        except ProjectInfoWriteError:
            return error_response(
                500,
                "project_information_write_failed",
                "errors.projectInformation.writeFailed",
            )

    return router
