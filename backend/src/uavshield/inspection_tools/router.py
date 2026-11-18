"""Global inspection tool endpoints: HTTP input/output and error translation only."""

from collections.abc import Callable
from typing import Any, TypeVar

from fastapi import APIRouter, Response
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, ApiIssue, error_response
from uavshield.inspection_tools.models import (
    InspectionTool,
    InspectionToolCreateRequest,
    InspectionToolListResponse,
    InspectionToolUpdateRequest,
    ProjectTool,
    ProjectToolAddRequest,
    ProjectToolsResponse,
    ProjectToolUpdateRequest,
    WorkToolReference,
)
from uavshield.inspection_tools.project_tools import (
    ProjectToolCompletedWorksError,
    ProjectToolExistsError,
    ProjectToolInvalidError,
    ProjectToolNameConflictError,
    ProjectToolsService,
    ProjectToolUsedError,
    ProjectToolVersionConflictError,
)
from uavshield.inspection_tools.repository import (
    ToolCorruptError,
    ToolInvalidError,
    ToolNameConflictError,
    ToolNotFoundError,
    ToolVersionUnchangedError,
    ToolWriteError,
)
from uavshield.inspection_tools.service import InspectionToolsService, ToolInUseError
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


def _project_issues(issues: list[ProjectIssue]) -> list[ApiIssue]:
    return [
        ApiIssue(
            field_path=issue.field_path,
            message_key=issue.message_key,
            params=issue.params or {},
        )
        for issue in issues
    ]


# Matches the user-facing target label used by the zh-TW interface.
_TARGET_DISPLAY = {"UAV": "UAV", "GCS": "GCS", "UAV_GCS": "UAV＋GCS"}  # noqa: RUF001


def _work_reference_issues(references: list[WorkToolReference], message_key: str) -> list[ApiIssue]:
    return [
        ApiIssue(
            field_path=f"works.{reference.test_item_id}.{reference.target}",
            message_key=message_key,
            params={
                "testItem": reference.test_item_name,
                "target": _TARGET_DISPLAY.get(reference.target, reference.target),
            },
        )
        for reference in references
    ]


def _reference_issues(error: ToolInUseError) -> list[ApiIssue]:
    return [
        ApiIssue(
            field_path=(
                f"standards.{reference.standard_version_id}."
                f"{reference.chapter_id}.{reference.test_item_id}"
            ),
            message_key="errors.inspectionTools.reference",
            params={
                "standard": reference.standard_name,
                "chapter": reference.chapter_name,
                "testItem": reference.test_item_name,
            },
        )
        for reference in error.references
    ]


def _run[T](operation: Callable[[], T]) -> T | JSONResponse:
    try:
        return operation()
    except ToolNotFoundError:
        return error_response(404, "inspection_tool_not_found", "errors.inspectionTools.notFound")
    except ToolInvalidError as error:
        return error_response(
            422,
            "inspection_tool_invalid",
            error.message_key,
            field_path=error.field,
        )
    except ToolNameConflictError:
        return error_response(
            409,
            "inspection_tool_name_conflict",
            "errors.inspectionTools.nameConflict",
            field_path="name",
        )
    except ToolVersionUnchangedError:
        return error_response(
            409,
            "inspection_tool_version_unchanged",
            "errors.inspectionTools.versionUnchanged",
            field_path="version",
        )
    except ToolInUseError as error:
        return error_response(
            409,
            "inspection_tool_in_use",
            "errors.inspectionTools.inUse",
            issues=_reference_issues(error),
        )
    except ProjectPathInvalidError as error:
        return error_response(
            422,
            "project_path_invalid",
            "errors.projects.pathInvalid",
            field_path=error.issues[0].field_path if error.issues else None,
            issues=_project_issues(error.issues),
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
    except ProjectToolInvalidError as error:
        return error_response(
            422,
            "inspection_project_tool_invalid",
            error.issues[0].message_key,
            field_path=error.issues[0].field_path,
            issues=_project_issues(error.issues),
        )
    except ProjectToolVersionConflictError as error:
        return error_response(
            409,
            "inspection_project_tool_version_conflict",
            "errors.inspectionTools.projectVersionConflict",
            issues=[
                ApiIssue(
                    field_path=f"tools.{error.existing.tool_id}",
                    message_key="errors.inspectionTools.projectVersionReference",
                    params={"name": error.existing.name, "version": error.existing.version},
                )
            ],
        )
    except ProjectToolExistsError as error:
        return error_response(
            409,
            "inspection_project_tool_exists",
            "errors.inspectionTools.projectExists",
            params={"name": error.existing.name, "version": error.existing.version},
        )
    except ProjectToolNameConflictError as error:
        return error_response(
            409,
            "inspection_project_tool_name_conflict",
            "errors.inspectionTools.projectNameConflict",
            field_path="name",
            issues=[
                ApiIssue(
                    field_path=f"tools.{error.other.tool_id}",
                    message_key="errors.inspectionTools.projectVersionReference",
                    params={"name": error.other.name, "version": error.other.version},
                )
            ],
        )
    except ProjectToolCompletedWorksError as error:
        return error_response(
            409,
            "inspection_project_tool_completed_works",
            "errors.inspectionTools.projectCompletedWorks",
            issues=_work_reference_issues(
                error.references, "errors.inspectionTools.completedReference"
            ),
        )
    except ProjectToolUsedError as error:
        return error_response(
            409,
            "inspection_project_tool_in_use",
            "errors.inspectionTools.projectInUse",
            issues=_work_reference_issues(error.references, "errors.inspectionTools.usedReference"),
        )
    except ToolCorruptError:
        return error_response(500, "inspection_tool_corrupt", "errors.inspectionTools.corrupt")
    except ToolWriteError:
        return error_response(
            500, "inspection_tool_write_failed", "errors.inspectionTools.writeFailed"
        )


def build_inspection_tools_router(
    service: InspectionToolsService, project_service: ProjectToolsService
) -> APIRouter:
    router = APIRouter(tags=["inspection-tools"], responses=RESPONSES)

    @router.get("/tools", response_model=InspectionToolListResponse)
    def list_tools() -> InspectionToolListResponse | JSONResponse:
        return _run(lambda: InspectionToolListResponse(tools=service.list_tools()))

    @router.post("/tools", response_model=InspectionTool, status_code=201)
    def create_tool(
        request: InspectionToolCreateRequest,
    ) -> InspectionTool | JSONResponse:
        return _run(lambda: service.create_tool(request.name, request.version))

    @router.put("/tools/{tool_id}", response_model=InspectionTool)
    def update_tool(
        tool_id: str, request: InspectionToolUpdateRequest
    ) -> InspectionTool | JSONResponse:
        return _run(
            lambda: service.update_tool(tool_id, name=request.name, version=request.version)
        )

    @router.post("/tools/{tool_id}/activate", response_model=InspectionTool)
    def activate_tool(tool_id: str) -> InspectionTool | JSONResponse:
        return _run(lambda: service.set_tool_active(tool_id, True))

    @router.post("/tools/{tool_id}/deactivate", response_model=InspectionTool)
    def deactivate_tool(tool_id: str) -> InspectionTool | JSONResponse:
        return _run(lambda: service.set_tool_active(tool_id, False))

    @router.delete("/tools/{tool_id}", status_code=204, response_model=None)
    def delete_tool(tool_id: str) -> Response | JSONResponse:
        result = _run(lambda: service.delete_tool(tool_id))
        if isinstance(result, JSONResponse):
            return result
        return Response(status_code=204)

    @router.get("/inspection-tools/project", response_model=ProjectToolsResponse)
    def list_project_tools(path: str) -> ProjectToolsResponse | JSONResponse:
        return _run(lambda: ProjectToolsResponse(tools=project_service.list_tools(path)))

    @router.post("/inspection-tools/project", response_model=ProjectTool, status_code=201)
    def add_project_tool(request: ProjectToolAddRequest) -> ProjectTool | JSONResponse:
        def operation() -> ProjectTool | JSONResponse:
            tool, created = project_service.add_tool(request)
            if created:
                return tool
            # Joining an existing tool only adds the test item: 200, not 201.
            return JSONResponse(status_code=200, content=tool.model_dump(mode="json"))

        return _run(operation)

    @router.put("/inspection-tools/project/{tool_id}", response_model=ProjectTool)
    def update_project_tool(
        tool_id: str, request: ProjectToolUpdateRequest
    ) -> ProjectTool | JSONResponse:
        return _run(
            lambda: project_service.update_tool(
                request.path, tool_id, name=request.name, version=request.version
            )
        )

    @router.delete("/inspection-tools/project/{tool_id}", status_code=204, response_model=None)
    def delete_project_tool(tool_id: str, path: str) -> Response | JSONResponse:
        result = _run(lambda: project_service.delete_tool(path, tool_id))
        if isinstance(result, JSONResponse):
            return result
        return Response(status_code=204)

    return router
