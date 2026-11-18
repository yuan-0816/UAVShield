"""Inspection work endpoints: HTTP input/output and error translation only."""

from collections.abc import Callable
from typing import Any, TypeVar

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, ApiIssue, error_response
from uavshield.inspection_work.models import (
    InspectionCanvasCommandRequest,
    InspectionModeSwitchRequest,
    InspectionTestItemNav,
    InspectionWorkResponse,
    InspectionWorkSaveRequest,
    InspectionWorkspaceResponse,
    WorkTarget,
)
from uavshield.inspection_work.service import (
    InspectionModeNotApplicableError,
    InspectionWorkInactiveError,
    InspectionWorkInvalidError,
    InspectionWorkNotFoundError,
    InspectionWorkRevisionConflictError,
    InspectionWorkService,
    InspectionWorkWriteError,
)
from uavshield.projects.service import (
    ProjectCorruptError,
    ProjectIncompleteError,
    ProjectNotFoundError,
    ProjectPathInvalidError,
    ProjectStandardCorruptError,
    ProjectStandardMissingError,
)
from uavshield.projects.validation import ProjectIssue

T = TypeVar("T")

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


def _run[T](operation: Callable[[], T]) -> T | JSONResponse:
    try:
        return operation()
    except ProjectPathInvalidError as error:
        return error_response(
            422,
            "project_path_invalid",
            "errors.projects.pathInvalid",
            field_path=error.issues[0].field_path if error.issues else None,
            issues=_issues(error.issues),
        )
    except ProjectNotFoundError:
        return error_response(404, "project_not_found", "errors.projects.notFound")
    except ProjectCorruptError:
        return error_response(422, "project_corrupt", "errors.projects.corrupt")
    except ProjectIncompleteError as error:
        return error_response(
            422,
            "project_incomplete",
            "errors.projects.incomplete",
            params={"missing": error.missing},
        )
    except ProjectStandardMissingError:
        return error_response(404, "standard_not_found", "errors.standards.notFound")
    except ProjectStandardCorruptError:
        return error_response(500, "standard_corrupt", "errors.standards.corrupt")
    except InspectionWorkNotFoundError:
        return error_response(404, "inspection_work_not_found", "errors.inspectionWork.notFound")
    except InspectionWorkInactiveError:
        return error_response(409, "inspection_work_inactive", "errors.inspectionWork.inactiveWork")
    except InspectionModeNotApplicableError:
        return error_response(
            422,
            "inspection_mode_not_applicable",
            "errors.inspectionWork.modeNotApplicable",
            field_path="mode",
        )
    except InspectionWorkRevisionConflictError as error:
        return error_response(
            409,
            "inspection_work_revision_conflict",
            "errors.inspectionWork.revisionConflict",
            params={"expected": str(error.expected), "actual": str(error.actual)},
        )
    except InspectionWorkInvalidError as error:
        return error_response(
            422,
            "inspection_work_invalid",
            "errors.inspectionWork.invalid",
            field_path=error.issues[0].field_path if error.issues else None,
            issues=_issues(error.issues),
        )
    except InspectionWorkWriteError:
        return error_response(
            500, "inspection_work_write_failed", "errors.inspectionWork.writeFailed"
        )


def build_inspection_work_router(service: InspectionWorkService) -> APIRouter:
    router = APIRouter(tags=["inspection-work"], responses=RESPONSES)

    @router.get("/inspection-work/workspace", response_model=InspectionWorkspaceResponse)
    def workspace(path: str) -> InspectionWorkspaceResponse | JSONResponse:
        return _run(lambda: service.workspace(path))

    @router.get(
        "/inspection-work/work",
        response_model=InspectionWorkResponse,
    )
    def read_work(
        path: str, test_item_id: str, target: WorkTarget
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.read_work(path, test_item_id, target))

    @router.put("/inspection-work/work", response_model=InspectionWorkResponse)
    def save_work(
        request: InspectionWorkSaveRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.save_work(request))

    @router.post("/inspection-work/scenario", response_model=InspectionWorkResponse)
    def add_scenario(
        request: InspectionCanvasCommandRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.add_scenario(request))

    @router.post("/inspection-work/common-step", response_model=InspectionWorkResponse)
    def add_common_step(
        request: InspectionCanvasCommandRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.add_common_step(request))

    @router.post("/inspection-work/scenario-step", response_model=InspectionWorkResponse)
    def add_scenario_step(
        request: InspectionCanvasCommandRequest,
    ) -> InspectionWorkResponse | JSONResponse:
        return _run(lambda: service.add_scenario_step(request))

    @router.post("/inspection-work/mode", response_model=InspectionTestItemNav)
    def switch_mode(
        request: InspectionModeSwitchRequest,
    ) -> InspectionTestItemNav | JSONResponse:
        return _run(lambda: service.switch_mode(request))

    return router
