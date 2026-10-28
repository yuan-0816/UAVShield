"""Folder picker endpoints."""

from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from uavshield.errors import ApiError, error_response
from uavshield.picker.models import DocxPickResult, FolderPickResult
from uavshield.picker.service import (
    PickerBusyError,
    PickerFailedError,
    PickerInvalidSelectionError,
    PickerService,
)

RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ApiError},
    409: {"model": ApiError},
    422: {"model": ApiError},
    500: {"model": ApiError},
}


def build_picker_router(service: PickerService) -> APIRouter:
    router = APIRouter(tags=["picker"], responses=RESPONSES)

    @router.post("/picker/folder", response_model=FolderPickResult)
    def pick_folder() -> FolderPickResult | JSONResponse:
        try:
            result = service.pick_folder()
        except PickerBusyError:
            return error_response(409, "picker_busy", "errors.picker.busy")
        except PickerInvalidSelectionError:
            return error_response(422, "picker_invalid_selection", "errors.picker.invalidSelection")
        except PickerFailedError:
            return error_response(500, "picker_failed", "errors.picker.failed")
        if result.get("status") == "selected":
            path = result.get("path")
            if not isinstance(path, str):
                return error_response(500, "picker_failed", "errors.picker.failed")
            return FolderPickResult(status="selected", path=path)
        return FolderPickResult(status="canceled", path=None)

    @router.post("/picker/docx", response_model=DocxPickResult)
    def pick_docx() -> DocxPickResult | JSONResponse:
        try:
            result = service.pick_docx()
        except PickerBusyError:
            return error_response(409, "picker_busy", "errors.picker.busy")
        except PickerInvalidSelectionError:
            return error_response(422, "picker_invalid_selection", "errors.picker.invalidSelection")
        except PickerFailedError:
            return error_response(500, "picker_failed", "errors.picker.failed")
        if result.get("status") == "selected":
            path = result.get("path")
            if not isinstance(path, str):
                return error_response(500, "picker_failed", "errors.picker.failed")
            return DocxPickResult(status="selected", path=path)
        return DocxPickResult(status="canceled", path=None)

    return router
