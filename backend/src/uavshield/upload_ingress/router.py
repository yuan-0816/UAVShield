"""HTTP layer of the restricted upload ingress: input, auth, error translation."""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated, Any, TypeVar

from fastapi import APIRouter, File, Form, Header, Request, UploadFile
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, error_response
from uavshield.inspection_work.material_storage import (
    ImageContentInvalidError,
    MaterialDestinationInvalidError,
    MaterialWriteError,
)
from uavshield.inspection_work.models import InspectionMaterialRecord, WorkTarget
from uavshield.inspection_work.service import (
    InspectionWorkInactiveError,
    InspectionWorkNotFoundError,
    InspectionWorkWriteError,
    MaterialDimensionsTooLargeError,
    MaterialTooLargeError,
)
from uavshield.projects.error_translation import (
    PROJECT_ERROR_TYPES,
    project_error_response,
)
from uavshield.upload_ingress.jobs import (
    UploadChunkConflictError,
    UploadFileMismatchError,
    UploadJobExpiredError,
    UploadJobNotFoundError,
    UploadJobStateError,
    UploadNotReadyError,
    UploadOffsetConflictError,
)
from uavshield.upload_ingress.models import (
    UploadCancelRequest,
    UploadDestinationsResponse,
    UploadJobResponse,
    UploadJobsResponse,
    UploadReselectRequest,
)
from uavshield.upload_ingress.service import InvalidUploadSessionError, UploadIngressService

UPLOAD_API_PREFIX = "/upload/api"
TOKEN_HEADER_NAME = "X-Upload-Token"

RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"model": ApiError},
    404: {"model": ApiError},
    409: {"model": ApiError},
    422: {"model": ApiError},
    500: {"model": ApiError},
}

T = TypeVar("T")


def _run[T](operation: Callable[[], T]) -> T | JSONResponse:
    """Translate the domain errors reachable from the ingress into ApiError."""
    try:
        return operation()
    except PROJECT_ERROR_TYPES as error:
        return project_error_response(error)
    except InspectionWorkNotFoundError:
        return error_response(404, "inspection_work_not_found", "errors.inspectionWork.notFound")
    except InspectionWorkInactiveError:
        return error_response(409, "inspection_work_inactive", "errors.inspectionWork.inactiveWork")
    except InspectionWorkWriteError:
        return error_response(
            500, "inspection_work_write_failed", "errors.inspectionWork.writeFailed"
        )
    except MaterialDestinationInvalidError:
        return error_response(
            422,
            "material_destination_invalid",
            "errors.inspectionWork.materialDestinationInvalid",
            field_path="test_item_id",
        )
    except ImageContentInvalidError:
        return error_response(
            422,
            "material_image_content_invalid",
            "errors.inspectionWork.imageContentInvalid",
            field_path="file",
        )
    except MaterialWriteError:
        return error_response(
            500, "material_write_failed", "errors.inspectionWork.materialWriteFailed"
        )
    except MaterialTooLargeError:
        return error_response(422, "material_too_large", "errors.inspectionWork.materialTooLarge")
    except MaterialDimensionsTooLargeError:
        return error_response(
            422, "material_dimensions_too_large", "errors.inspectionWork.materialDimensionsTooLarge"
        )
    except UploadJobNotFoundError:
        return error_response(404, "upload_job_not_found", "errors.uploadIngress.jobNotFound")
    except UploadJobExpiredError:
        return error_response(410, "upload_job_expired", "errors.uploadIngress.jobExpired")
    except UploadOffsetConflictError as error:
        return error_response(
            409,
            "upload_offset_conflict",
            "errors.uploadIngress.offsetConflict",
            params={"expected_offset": str(error.expected_offset)},
        )
    except UploadChunkConflictError:
        return error_response(409, "upload_chunk_conflict", "errors.uploadIngress.chunkConflict")
    except UploadFileMismatchError:
        return error_response(409, "upload_file_mismatch", "errors.uploadIngress.fileMismatch")
    except UploadNotReadyError as error:
        return error_response(
            409,
            "upload_not_ready",
            "errors.uploadIngress.notReady",
            params={
                "confirmed_offset": str(error.confirmed_offset),
                "size_bytes": str(error.size_bytes),
            },
        )
    except UploadJobStateError:
        return error_response(409, "upload_job_state", "errors.uploadIngress.jobState")


def build_upload_ingress_router(service: UploadIngressService) -> APIRouter:
    router = APIRouter(tags=["upload-ingress"], responses=RESPONSES)

    @router.get("/destinations", response_model=UploadDestinationsResponse)
    def destinations(
        token: Annotated[str | None, Header(alias=TOKEN_HEADER_NAME)] = None,
    ) -> UploadDestinationsResponse | JSONResponse:
        try:
            return _run(lambda: service.destinations(token))
        except InvalidUploadSessionError:
            return error_response(
                401, "upload_session_invalid", "errors.uploadIngress.invalidSession"
            )

    @router.post("/materials", response_model=InspectionMaterialRecord, status_code=201)
    def upload_material(
        test_item_id: Annotated[str, Form()],
        target: Annotated[WorkTarget, Form()],
        file: Annotated[UploadFile, File()],
        token: Annotated[str | None, Header(alias=TOKEN_HEADER_NAME)] = None,
    ) -> InspectionMaterialRecord | JSONResponse:
        try:
            return _run(
                lambda: service.upload(
                    token,
                    test_item_id,
                    target,
                    file.filename or "",
                    file.content_type or "",
                    file.file,
                )
            )
        except InvalidUploadSessionError:
            return error_response(
                401, "upload_session_invalid", "errors.uploadIngress.invalidSession"
            )

    @router.post("/uploads", response_model=UploadJobResponse, status_code=201)
    def create_upload_job(
        test_item_id: Annotated[str, Form()],
        target: Annotated[WorkTarget, Form()],
        filename: Annotated[str, Form()],
        content_type: Annotated[str, Form()] = "",
        size_bytes: Annotated[int, Form()] = 0,
        fingerprint: Annotated[str, Form()] = "",
        token: Annotated[str | None, Header(alias=TOKEN_HEADER_NAME)] = None,
    ) -> UploadJobResponse | JSONResponse:
        try:
            return _run(
                lambda: service.create_job(
                    token,
                    test_item_id,
                    target,
                    filename,
                    content_type,
                    size_bytes,
                    fingerprint,
                )
            )
        except InvalidUploadSessionError:
            return error_response(
                401, "upload_session_invalid", "errors.uploadIngress.invalidSession"
            )

    @router.get("/uploads", response_model=UploadJobsResponse)
    def list_upload_jobs(
        token: Annotated[str | None, Header(alias=TOKEN_HEADER_NAME)] = None,
    ) -> UploadJobsResponse | JSONResponse:
        try:
            return UploadJobsResponse(jobs=service.list_jobs(token))
        except InvalidUploadSessionError:
            return error_response(
                401, "upload_session_invalid", "errors.uploadIngress.invalidSession"
            )

    @router.get("/uploads/{upload_id}", response_model=UploadJobResponse)
    def get_upload_job(
        upload_id: str,
        token: Annotated[str | None, Header(alias=TOKEN_HEADER_NAME)] = None,
    ) -> UploadJobResponse | JSONResponse:
        try:
            return _run(lambda: service.get_job(token, upload_id))
        except InvalidUploadSessionError:
            return error_response(
                401, "upload_session_invalid", "errors.uploadIngress.invalidSession"
            )

    @router.put("/uploads/{upload_id}/chunks", response_model=UploadJobResponse)
    async def write_upload_chunk(
        upload_id: str,
        offset: int,
        request: Request,
        token: Annotated[str | None, Header(alias=TOKEN_HEADER_NAME)] = None,
    ) -> UploadJobResponse | JSONResponse:
        data = await request.body()
        try:
            return _run(lambda: service.write_chunk(token, upload_id, offset, data))
        except InvalidUploadSessionError:
            return error_response(
                401, "upload_session_invalid", "errors.uploadIngress.invalidSession"
            )

    @router.post("/uploads/{upload_id}/reselect", response_model=UploadJobResponse)
    def reselect_upload_file(
        upload_id: str,
        request: UploadReselectRequest,
        token: Annotated[str | None, Header(alias=TOKEN_HEADER_NAME)] = None,
    ) -> UploadJobResponse | JSONResponse:
        try:
            return _run(
                lambda: service.reselect_job(
                    token, upload_id, request.size_bytes, request.fingerprint
                )
            )
        except InvalidUploadSessionError:
            return error_response(
                401, "upload_session_invalid", "errors.uploadIngress.invalidSession"
            )

    @router.post("/uploads/{upload_id}/complete", response_model=InspectionMaterialRecord)
    def complete_upload_job(
        upload_id: str,
        token: Annotated[str | None, Header(alias=TOKEN_HEADER_NAME)] = None,
    ) -> InspectionMaterialRecord | JSONResponse:
        try:
            return _run(lambda: service.complete_job(token, upload_id))
        except InvalidUploadSessionError:
            return error_response(
                401, "upload_session_invalid", "errors.uploadIngress.invalidSession"
            )

    @router.post("/uploads/{upload_id}/cancel", response_model=UploadJobResponse)
    def cancel_upload_job(
        upload_id: str,
        request: UploadCancelRequest | None = None,
        token: Annotated[str | None, Header(alias=TOKEN_HEADER_NAME)] = None,
    ) -> UploadJobResponse | JSONResponse:
        try:
            reason = request.reason if request is not None else None
            return _run(lambda: service.cancel_job(token, upload_id, reason))
        except InvalidUploadSessionError:
            return error_response(
                401, "upload_session_invalid", "errors.uploadIngress.invalidSession"
            )

    return router
