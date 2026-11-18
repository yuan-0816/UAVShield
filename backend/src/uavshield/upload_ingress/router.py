"""HTTP layer of the restricted upload ingress: input, auth, error translation."""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated, Any, TypeVar

from fastapi import APIRouter, File, Form, Header, UploadFile
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, ApiIssue, error_response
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

T = TypeVar("T")


def _issues(issues: list[ProjectIssue]) -> list[ApiIssue]:
    return [
        ApiIssue(field_path=issue.field_path, message_key=issue.message_key, params={})
        for issue in issues
    ]


def _run[T](operation: Callable[[], T]) -> T | JSONResponse:
    """Translate the domain errors reachable from the ingress into ApiError."""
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
