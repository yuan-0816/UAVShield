"""Shared translation of project domain errors into ApiError responses.

The inspection-work, inspection-tools and upload-ingress routers surface the
same six project-level failures with identical status codes, codes and
message keys. One cascade here keeps those three routers from drifting
apart; domain-specific errors stay in each router's own handler.
"""

from fastapi.responses import JSONResponse

from uavshield.errors import ApiIssue, error_response
from uavshield.projects.service import (
    ProjectCorruptError,
    ProjectIncompleteError,
    ProjectNotFoundError,
    ProjectPathInvalidError,
    ProjectStandardCorruptError,
    ProjectStandardMissingError,
)
from uavshield.projects.validation import ProjectIssue

#: The project-level failures every shared cascade translates.
PROJECT_ERROR_TYPES = (
    ProjectPathInvalidError,
    ProjectNotFoundError,
    ProjectCorruptError,
    ProjectIncompleteError,
    ProjectStandardMissingError,
    ProjectStandardCorruptError,
)


def project_issues(issues: list[ProjectIssue]) -> list[ApiIssue]:
    """Map domain issues onto API issues, keeping any interpolation params."""
    return [
        ApiIssue(
            field_path=issue.field_path,
            message_key=issue.message_key,
            params=issue.params or {},
        )
        for issue in issues
    ]


def project_error_response(error: Exception) -> JSONResponse:
    """The ApiError response for one shared project-level failure."""
    if isinstance(error, ProjectPathInvalidError):
        return error_response(
            422,
            "project_path_invalid",
            "errors.projects.pathInvalid",
            field_path=error.issues[0].field_path if error.issues else None,
            issues=project_issues(error.issues),
        )
    if isinstance(error, ProjectNotFoundError):
        return error_response(404, "project_not_found", "errors.projects.notFound")
    if isinstance(error, ProjectCorruptError):
        return error_response(422, "project_corrupt", "errors.projects.corrupt")
    if isinstance(error, ProjectIncompleteError):
        return error_response(
            422,
            "project_incomplete",
            "errors.projects.incomplete",
            params={"missing": error.missing},
        )
    if isinstance(error, ProjectStandardMissingError):
        return error_response(404, "standard_not_found", "errors.standards.notFound")
    if isinstance(error, ProjectStandardCorruptError):
        return error_response(500, "standard_corrupt", "errors.standards.corrupt")
    raise ValueError(f"not a shared project error: {type(error).__name__}")
