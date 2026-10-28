"""Self-declaration template selection and scan endpoints."""

from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from uavshield.declaration_template.models import (
    TemplateScanResponse,
    TemplateSelection,
    TemplateSelectionUpdate,
)
from uavshield.declaration_template.repository import (
    TemplateFileMissingError,
    TemplatePathInvalidError,
    TemplateSelectionCorruptError,
    TemplateSelectionWriteError,
)
from uavshield.declaration_template.service import (
    DeclarationTemplateService,
    TemplateMissingError,
    TemplateNotSelectedError,
    TemplateUnreadableError,
    to_scan_response,
)
from uavshield.errors import ApiError, error_response

RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"model": ApiError},
    409: {"model": ApiError},
    422: {"model": ApiError},
    500: {"model": ApiError},
}


def build_declaration_template_router(
    service: DeclarationTemplateService,
) -> APIRouter:
    router = APIRouter(tags=["declaration-template"], responses=RESPONSES)

    @router.get("/declaration-template/selection", response_model=TemplateSelection)
    def read_selection() -> TemplateSelection | JSONResponse:
        try:
            path, exists = service.get_selection()
        except TemplateSelectionCorruptError:
            return error_response(
                500,
                "template_selection_corrupt",
                "errors.declarationTemplate.corrupt",
            )
        return TemplateSelection(path=str(path) if path is not None else None, exists=exists)

    @router.put("/declaration-template/selection", response_model=TemplateSelection)
    def replace_selection(
        update: TemplateSelectionUpdate,
    ) -> TemplateSelection | JSONResponse:
        try:
            resolved = service.save_selection(update.path)
        except TemplatePathInvalidError:
            return error_response(422, "template_invalid", "errors.declarationTemplate.invalidPath")
        except TemplateFileMissingError:
            return error_response(404, "template_not_found", "errors.declarationTemplate.notFound")
        except TemplateSelectionWriteError:
            return error_response(
                500, "template_write_failed", "errors.declarationTemplate.writeFailed"
            )
        return TemplateSelection(path=str(resolved), exists=True)

    @router.post("/declaration-template/scan", response_model=TemplateScanResponse)
    def scan_template() -> TemplateScanResponse | JSONResponse:
        try:
            path, result = service.scan_saved()
        except TemplateNotSelectedError:
            return error_response(
                404, "template_not_selected", "errors.declarationTemplate.notSelected"
            )
        except TemplateMissingError:
            return error_response(404, "template_not_found", "errors.declarationTemplate.notFound")
        except TemplateUnreadableError:
            return error_response(
                422, "template_unreadable", "errors.declarationTemplate.unreadable"
            )
        return to_scan_response(path, result)

    return router
