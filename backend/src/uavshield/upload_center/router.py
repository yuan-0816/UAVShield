"""Loopback HTTP layer of the project-level upload centre."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, TypeVar

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError
from uavshield.inspection_work.models import WorkTarget
from uavshield.projects.error_translation import PROJECT_ERROR_TYPES, project_error_response
from uavshield.upload_center.models import (
    ProjectUploadCancelRequest,
    ProjectUploadClearResponse,
    ProjectUploadJobResponse,
    ProjectUploadJobsResponse,
    ProjectUploadReceivingResponse,
)
from uavshield.upload_center.service import ProjectUploadCenterService
from uavshield.upload_ingress.error_translation import (
    UPLOAD_JOB_ERROR_TYPES,
    upload_job_error_response,
)

PROJECT_UPLOAD_JOBS_PATH = "/projects/upload-jobs"

RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ApiError},
    409: {"model": ApiError},
    410: {"model": ApiError},
    422: {"model": ApiError},
    500: {"model": ApiError},
}

T = TypeVar("T")


def _run[T](operation: Callable[[], T]) -> T | JSONResponse:
    try:
        return operation()
    except PROJECT_ERROR_TYPES as error:
        return project_error_response(error)
    except UPLOAD_JOB_ERROR_TYPES as error:
        return upload_job_error_response(error)


def build_project_upload_center_router(service: ProjectUploadCenterService) -> APIRouter:
    router = APIRouter(tags=["projects"], responses=RESPONSES)

    @router.get(PROJECT_UPLOAD_JOBS_PATH, response_model=ProjectUploadJobsResponse)
    def list_upload_jobs(path: str) -> ProjectUploadJobsResponse | JSONResponse:
        return _run(lambda: service.list_jobs(path))

    # Literal paths must precede the ``{upload_id}`` routes below.
    @router.post(
        f"{PROJECT_UPLOAD_JOBS_PATH}/clear-finished",
        response_model=ProjectUploadClearResponse,
    )
    def clear_finished(path: str) -> ProjectUploadClearResponse | JSONResponse:
        return _run(lambda: ProjectUploadClearResponse(cleared=service.clear_finished(path)))

    @router.post(
        f"{PROJECT_UPLOAD_JOBS_PATH}/receiving/pause",
        response_model=ProjectUploadReceivingResponse,
    )
    def pause_receiving(
        path: str, test_item_id: str, target: WorkTarget
    ) -> ProjectUploadReceivingResponse | JSONResponse:
        return _run(lambda: service.set_receiving(path, test_item_id, target, True))

    @router.post(
        f"{PROJECT_UPLOAD_JOBS_PATH}/receiving/resume",
        response_model=ProjectUploadReceivingResponse,
    )
    def resume_receiving(
        path: str, test_item_id: str, target: WorkTarget
    ) -> ProjectUploadReceivingResponse | JSONResponse:
        return _run(lambda: service.set_receiving(path, test_item_id, target, False))

    @router.post(
        f"{PROJECT_UPLOAD_JOBS_PATH}/{{upload_id}}/pause",
        response_model=ProjectUploadJobResponse,
    )
    def pause_upload_job(upload_id: str, path: str) -> ProjectUploadJobResponse | JSONResponse:
        return _run(lambda: service.pause(path, upload_id))

    @router.post(
        f"{PROJECT_UPLOAD_JOBS_PATH}/{{upload_id}}/resume",
        response_model=ProjectUploadJobResponse,
    )
    def resume_upload_job(upload_id: str, path: str) -> ProjectUploadJobResponse | JSONResponse:
        return _run(lambda: service.resume(path, upload_id))

    @router.post(
        f"{PROJECT_UPLOAD_JOBS_PATH}/{{upload_id}}/cancel",
        response_model=ProjectUploadJobResponse,
    )
    def cancel_upload_job(
        upload_id: str,
        path: str,
        request: ProjectUploadCancelRequest | None = None,
    ) -> ProjectUploadJobResponse | JSONResponse:
        reason = request.reason if request is not None else None
        return _run(lambda: service.cancel(path, upload_id, reason))

    return router
