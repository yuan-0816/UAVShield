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

T = TypeVar("T")

RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ApiError},
    409: {"model": ApiError},
    422: {"model": ApiError},
    500: {"model": ApiError},
}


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
    except ToolCorruptError:
        return error_response(500, "inspection_tool_corrupt", "errors.inspectionTools.corrupt")
    except ToolWriteError:
        return error_response(
            500, "inspection_tool_write_failed", "errors.inspectionTools.writeFailed"
        )


def build_inspection_tools_router(service: InspectionToolsService) -> APIRouter:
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

    return router
