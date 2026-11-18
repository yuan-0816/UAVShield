"""HTTP layer of the restricted upload ingress: input, auth, error translation."""

from __future__ import annotations

from typing import Annotated, Any, BinaryIO

from fastapi import APIRouter, File, Form, Header, UploadFile
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, error_response
from uavshield.inspection_work.models import InspectionMaterialRecord, WorkTarget
from uavshield.inspection_work.router import _run
from uavshield.upload_ingress.models import UploadDestinationsResponse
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

    return router
