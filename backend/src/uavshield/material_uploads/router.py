"""HTTP layer of the loopback local material upload API."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, TypeVar

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, error_response
from uavshield.inspection_work.material_storage import (
    ImageContentInvalidError,
    MaterialWriteError,
)
from uavshield.inspection_work.models import InspectionMaterialRecord
from uavshield.inspection_work.service import (
    InspectionWorkCompletedError,
    InspectionWorkInactiveError,
    InspectionWorkNotFoundError,
    MaterialDimensionsTooLargeError,
    MaterialTooLargeError,
)
from uavshield.material_uploads.models import MaterialUploadCreateRequest
from uavshield.material_uploads.service import MaterialUploadService
from uavshield.projects.error_translation import PROJECT_ERROR_TYPES, project_error_response
from uavshield.upload_ingress.error_translation import (
    UPLOAD_JOB_ERROR_TYPES,
    upload_job_error_response,
)
from uavshield.upload_ingress.models import (
    UploadJobResponse,
    UploadJobsResponse,
    UploadReselectRequest,
)

LOCAL_UPLOAD_API_PREFIX = "/inspection-work/material-uploads"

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
    except InspectionWorkNotFoundError:
        return error_response(404, "inspection_work_not_found", "errors.inspectionWork.notFound")
    except InspectionWorkInactiveError:
        return error_response(409, "inspection_work_inactive", "errors.inspectionWork.inactiveWork")
    except InspectionWorkCompletedError:
        return error_response(
            409, "inspection_work_completed", "errors.inspectionWork.workCompleted"
        )
    except UPLOAD_JOB_ERROR_TYPES as error:
        return upload_job_error_response(error)
    except MaterialWriteError:
        return error_response(
            500, "material_write_failed", "errors.inspectionWork.materialWriteFailed"
        )
    except MaterialTooLargeError as error:
        return error_response(
            422,
            "material_too_large",
            "errors.inspectionWork.materialTooLarge",
            field_path="file",
            params={"kind": error.kind, "limit_bytes": str(error.limit_bytes)},
        )
    except MaterialDimensionsTooLargeError:
        return error_response(
            422, "material_dimensions_too_large", "errors.inspectionWork.materialDimensionsTooLarge"
        )
    except ImageContentInvalidError:
        return error_response(
            422,
            "material_image_content_invalid",
            "errors.inspectionWork.imageContentInvalid",
            field_path="file",
        )


def build_material_uploads_router(service: MaterialUploadService) -> APIRouter:
    router = APIRouter(tags=["inspection-work"], responses=RESPONSES)

    @router.post(LOCAL_UPLOAD_API_PREFIX, response_model=UploadJobResponse, status_code=201)
    def create_job(
        path: str, request: MaterialUploadCreateRequest
    ) -> UploadJobResponse | JSONResponse:
        return _run(
            lambda: service.create(
                path,
                request.test_item_id,
                request.target,
                request.filename,
                request.content_type,
                request.size_bytes,
                request.fingerprint,
            )
        )

    @router.get(LOCAL_UPLOAD_API_PREFIX, response_model=UploadJobsResponse)
    def list_jobs(path: str) -> UploadJobsResponse | JSONResponse:
        return _run(lambda: UploadJobsResponse(jobs=service.list_jobs(path)))

    @router.get(f"{LOCAL_UPLOAD_API_PREFIX}/{{upload_id}}", response_model=UploadJobResponse)
    def get_job(upload_id: str, path: str) -> UploadJobResponse | JSONResponse:
        return _run(lambda: service.get_job(path, upload_id))

    @router.put(
        f"{LOCAL_UPLOAD_API_PREFIX}/{{upload_id}}/chunks",
        response_model=UploadJobResponse,
    )
    async def write_chunk(
        upload_id: str, offset: int, path: str, request: Request
    ) -> UploadJobResponse | JSONResponse:
        data = await request.body()
        return _run(lambda: service.write_chunk(path, upload_id, offset, data))

    @router.post(
        f"{LOCAL_UPLOAD_API_PREFIX}/{{upload_id}}/pause",
        response_model=UploadJobResponse,
    )
    def pause_job(upload_id: str, path: str) -> UploadJobResponse | JSONResponse:
        return _run(lambda: service.pause_job(path, upload_id))

    @router.post(
        f"{LOCAL_UPLOAD_API_PREFIX}/{{upload_id}}/resume",
        response_model=UploadJobResponse,
    )
    def resume_job(upload_id: str, path: str) -> UploadJobResponse | JSONResponse:
        return _run(lambda: service.resume_job(path, upload_id))

    @router.post(
        f"{LOCAL_UPLOAD_API_PREFIX}/{{upload_id}}/reselect",
        response_model=UploadJobResponse,
    )
    def reselect_job(
        upload_id: str, request: UploadReselectRequest, path: str
    ) -> UploadJobResponse | JSONResponse:
        return _run(
            lambda: service.reselect_job(path, upload_id, request.size_bytes, request.fingerprint)
        )

    @router.post(
        f"{LOCAL_UPLOAD_API_PREFIX}/{{upload_id}}/complete",
        response_model=InspectionMaterialRecord,
    )
    def complete_job(upload_id: str, path: str) -> InspectionMaterialRecord | JSONResponse:
        return _run(lambda: service.complete_job(path, upload_id))

    @router.post(
        f"{LOCAL_UPLOAD_API_PREFIX}/{{upload_id}}/cancel",
        response_model=UploadJobResponse,
    )
    def cancel_job(upload_id: str, path: str) -> UploadJobResponse | JSONResponse:
        return _run(lambda: service.cancel_job(path, upload_id))

    return router
