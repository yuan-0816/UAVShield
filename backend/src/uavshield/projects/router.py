"""Project lifecycle endpoints."""

from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, ApiIssue, error_response
from uavshield.projects.models import ProjectCreateRequest, ProjectCreateResponse
from uavshield.projects.service import (
    ProjectCatalogCorruptError,
    ProjectCatalogInvalidError,
    ProjectParentInvalidError,
    ProjectService,
    ProjectStandardCorruptError,
    ProjectStandardMissingError,
    ProjectStandardUnavailableError,
    ProjectTargetExistsError,
    ProjectValidationError,
    ProjectWriteError,
)
from uavshield.projects.validation import ProjectIssue

RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ApiError},
    409: {"model": ApiError},
    422: {"model": ApiError},
    500: {"model": ApiError},
}


def _issues(issues: list[ProjectIssue]) -> list[ApiIssue]:
    return [
        ApiIssue(field_path=issue.field_path, message_key=issue.message_key, params={})
        for issue in issues
    ]


def build_projects_router(service: ProjectService) -> APIRouter:
    router = APIRouter(tags=["projects"], responses=RESPONSES)

    @router.post("/projects", response_model=ProjectCreateResponse, status_code=201)
    def create_project(request: ProjectCreateRequest) -> ProjectCreateResponse | JSONResponse:
        try:
            return service.create_project(request)
        except ProjectValidationError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_invalid",
                "errors.projects.invalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectParentInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_parent_invalid",
                "errors.projects.parentInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectTargetExistsError:
            return error_response(409, "project_target_exists", "errors.projects.targetExists")
        except ProjectStandardMissingError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except ProjectStandardUnavailableError:
            return error_response(
                422, "project_standard_unavailable", "errors.projects.standardUnavailable"
            )
        except ProjectStandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")
        except ProjectCatalogInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_catalog_invalid",
                "errors.projects.catalogInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectCatalogCorruptError:
            return error_response(
                500, "project_information_corrupt", "errors.projectInformation.corrupt"
            )
        except ProjectWriteError:
            return error_response(500, "project_write_failed", "errors.projects.writeFailed")

    return router
