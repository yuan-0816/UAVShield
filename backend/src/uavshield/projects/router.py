"""Project lifecycle endpoints."""

from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from uavshield.errors import ApiError, ApiIssue, error_response
from uavshield.http_cache import conditional_file_response
from uavshield.image_content import cache_control_for
from uavshield.projects.models import (
    DeclarationDiscardRequest,
    DeclarationDiscardResponse,
    DeclarationPreviewRequest,
    DeclarationPreviewResponse,
    DeclarationStageRequest,
    DeclarationStageResponse,
    PhotoDiscardRequest,
    PhotoDiscardResponse,
    PhotoEditRequest,
    PhotoEditResponse,
    PhotoStageRequest,
    PhotoStageResponse,
    ProjectCreateRequest,
    ProjectCreateResponse,
    ProjectOpenRequest,
    ProjectOpenResponse,
    ProjectSaveRequest,
)
from uavshield.projects.service import (
    DeclarationNestedError,
    DeclarationSaveConflictError,
    DeclarationSourceInvalidError,
    DeclarationSourceMissingError,
    DeclarationStagedMissingError,
    DeclarationTooLargeError,
    DeclarationTypeInvalidError,
    DeclarationUnreadableError,
    DeclarationWriteError,
    PhotoDimensionsTooLargeError,
    PhotoEditInvalidError,
    PhotoEditWriteError,
    PhotoNotFoundError,
    PhotoSlotInactiveError,
    PhotoSlotUnknownError,
    PhotoStagedMissingError,
    PhotoTooLargeError,
    PhotoTypeInvalidError,
    PhotoWriteError,
    ProjectCatalogCorruptError,
    ProjectCatalogInvalidError,
    ProjectCorruptError,
    ProjectIncompleteError,
    ProjectNotFoundError,
    ProjectParentInvalidError,
    ProjectPathInvalidError,
    ProjectService,
    ProjectStandardCorruptError,
    ProjectStandardMissingError,
    ProjectStandardUnavailableError,
    ProjectTargetExistsError,
    ProjectValidationError,
    ProjectWriteError,
    resolve_project_path,
)
from uavshield.projects.validation import ProjectIssue
from uavshield.upload_ingress import (
    ProjectCloseRequest,
    ProjectCloseResponse,
    ProjectUploadEvent,
    ProjectUploadEventsResponse,
    ProjectUploadSessionAddress,
    ProjectUploadSessionResponse,
    UploadEventInbox,
    UploadSessionRegistry,
)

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


def _path_invalid_response(issues: list[ProjectIssue]) -> JSONResponse:
    return error_response(
        422,
        "project_path_invalid",
        "errors.projects.pathInvalid",
        field_path=issues[0].field_path if issues else None,
        issues=_issues(issues),
    )


def build_projects_router(
    service: ProjectService,
    upload_sessions: UploadSessionRegistry,
    upload_events: UploadEventInbox,
) -> APIRouter:
    router = APIRouter(tags=["projects"], responses=RESPONSES)

    @router.post("/projects", response_model=ProjectCreateResponse, status_code=201)
    def create_project(request: ProjectCreateRequest) -> ProjectCreateResponse | JSONResponse:
        try:
            return service.create_project(request)
        except ProjectValidationError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_invalid",
                "errors.projects.invalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectParentInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_parent_invalid",
                "errors.projects.parentInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectTargetExistsError:
            return error_response(409, "project_target_exists", "errors.projects.targetExists")
        except ProjectStandardMissingError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except ProjectStandardUnavailableError:
            return error_response(
                422, "project_standard_unavailable", "errors.projects.standardUnavailable"
            )
        except ProjectStandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")
        except ProjectCatalogInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_catalog_invalid",
                "errors.projects.catalogInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectCatalogCorruptError:
            return error_response(
                500, "project_information_corrupt", "errors.projectInformation.corrupt"
            )
        except ProjectWriteError:
            return error_response(500, "project_write_failed", "errors.projects.writeFailed")

    @router.post("/projects/open", response_model=ProjectOpenResponse)
    def open_project(request: ProjectOpenRequest) -> ProjectOpenResponse | JSONResponse:
        try:
            response = service.open_project(request.path)
        except ProjectPathInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_path_invalid",
                "errors.projects.pathInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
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
        upload_sessions.open(Path(response.path), response.project_id, response.name)
        return response

    @router.get("/projects/upload-session", response_model=ProjectUploadSessionResponse)
    def upload_session(path: str) -> ProjectUploadSessionResponse | JSONResponse:
        resolved, issues = resolve_project_path(path)
        if issues or resolved is None:
            return _path_invalid_response(issues)
        if upload_sessions.session_for(resolved) is None:
            return error_response(
                404,
                "upload_session_not_found",
                "errors.projects.uploadSessionNotFound",
            )
        session = upload_sessions.session_for(resolved)
        addresses = upload_sessions.addresses_for(resolved)
        if session is None or not any(entry.url is not None for entry in addresses):
            return error_response(
                503,
                "upload_ingress_unavailable",
                "errors.projects.uploadSessionUnavailable",
            )
        return ProjectUploadSessionResponse(
            project_id=session.project_id,
            project_name=session.project_name,
            addresses=[
                ProjectUploadSessionAddress(
                    address=entry.address,
                    url=entry.url,
                    available=entry.available,
                )
                for entry in addresses
            ],
        )

    @router.get("/projects/upload-events", response_model=ProjectUploadEventsResponse)
    def project_upload_events(
        path: str, after: int | None = None
    ) -> ProjectUploadEventsResponse | JSONResponse:
        """Cursor-based feed of external uploads seen by this process.

        The main loopback API is the only channel through which the
        browser learns about ingress uploads; without `after` the caller
        only receives the current cursor as a baseline.
        """
        resolved, issues = resolve_project_path(path)
        if issues or resolved is None:
            return _path_invalid_response(issues)
        cursor, entries = upload_events.since(str(resolved), after)
        return ProjectUploadEventsResponse(
            cursor=cursor,
            events=[
                ProjectUploadEvent(
                    seq=seq,
                    test_item_id=event.test_item_id,
                    test_item_name=event.test_item_name,
                    target=event.target,
                    material_id=event.material_id,
                    kind=event.kind,
                )
                for seq, event in entries
            ],
        )

    @router.post("/projects/close", response_model=ProjectCloseResponse)
    def close_project(request: ProjectCloseRequest) -> ProjectCloseResponse | JSONResponse:
        resolved, issues = resolve_project_path(request.path)
        if issues or resolved is None:
            return _path_invalid_response(issues)
        revoked = upload_sessions.revoke(resolved)
        return ProjectCloseResponse(path=str(resolved), upload_session_revoked=revoked)

    @router.put("/projects/save", response_model=ProjectOpenResponse)
    def save_project(request: ProjectSaveRequest) -> ProjectOpenResponse | JSONResponse:
        try:
            return service.save_project(request)
        except ProjectPathInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_path_invalid",
                "errors.projects.pathInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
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
        except PhotoSlotUnknownError as error:
            return error_response(
                422,
                "photo_slot_unknown",
                "errors.photos.slotUnknown",
                field_path=f"photos.{error.slot_id}",
            )
        except PhotoSlotInactiveError as error:
            return error_response(
                422,
                "photo_slot_inactive",
                "errors.photos.slotInactive",
                field_path=f"photos.{error.slot_id}",
            )
        except PhotoStagedMissingError:
            return error_response(422, "photo_staged_missing", "errors.photos.stagedMissing")
        except DeclarationStagedMissingError:
            return error_response(
                422,
                "declaration_staged_missing",
                "errors.declaration.stagedMissing",
                field_path="declaration",
            )
        except DeclarationSaveConflictError:
            return error_response(
                422,
                "declaration_invalid",
                "errors.declaration.saveConflict",
                field_path="declaration",
            )
        except DeclarationTypeInvalidError:
            return error_response(
                422,
                "declaration_type_invalid",
                "errors.declaration.typeInvalid",
                field_path="declaration",
            )
        except DeclarationTooLargeError:
            return error_response(
                422,
                "declaration_too_large",
                "errors.declaration.tooLarge",
                field_path="declaration",
            )
        except DeclarationUnreadableError:
            return error_response(
                422,
                "declaration_unreadable",
                "errors.declaration.unreadable",
                field_path="declaration",
            )
        except DeclarationNestedError:
            return error_response(
                422, "declaration_nested", "errors.declaration.nested", field_path="declaration"
            )
        except ProjectValidationError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_invalid",
                "errors.projects.saveInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectStandardMissingError:
            return error_response(404, "standard_not_found", "errors.standards.notFound")
        except ProjectStandardCorruptError:
            return error_response(500, "standard_corrupt", "errors.standards.corrupt")
        except ProjectCatalogInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_catalog_invalid",
                "errors.projects.catalogInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectCatalogCorruptError:
            return error_response(
                500, "project_information_corrupt", "errors.projectInformation.corrupt"
            )
        except ProjectWriteError:
            return error_response(500, "project_write_failed", "errors.projects.saveFailed")

    @router.post("/projects/photos/stage", response_model=PhotoStageResponse, status_code=201)
    def stage_photo(request: PhotoStageRequest) -> PhotoStageResponse | JSONResponse:
        try:
            return service.stage_photo(
                request.path, request.slot_id, request.file_name, request.content_base64
            )
        except ProjectPathInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_path_invalid",
                "errors.projects.pathInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectNotFoundError:
            return error_response(404, "project_not_found", "errors.projects.notFound")
        except ProjectCorruptError:
            return error_response(422, "project_corrupt", "errors.projects.corrupt")
        except PhotoSlotUnknownError as error:
            return error_response(
                422,
                "photo_slot_unknown",
                "errors.photos.slotUnknown",
                field_path=f"photos.{error.slot_id}",
            )
        except PhotoSlotInactiveError as error:
            return error_response(
                422,
                "photo_slot_inactive",
                "errors.photos.slotInactive",
                field_path=f"photos.{error.slot_id}",
            )
        except PhotoTypeInvalidError:
            return error_response(
                422,
                "photo_type_invalid",
                "errors.photos.typeInvalid",
                field_path=f"photos.{request.slot_id}",
            )
        except PhotoTooLargeError:
            return error_response(
                422,
                "photo_too_large",
                "errors.photos.tooLarge",
                field_path=f"photos.{request.slot_id}",
            )
        except PhotoDimensionsTooLargeError:
            return error_response(
                422,
                "photo_dimensions_too_large",
                "errors.photos.dimensionsTooLarge",
                field_path=f"photos.{request.slot_id}",
            )
        except PhotoWriteError:
            return error_response(500, "photo_write_failed", "errors.photos.writeFailed")

    @router.post("/projects/photos/discard", response_model=PhotoDiscardResponse)
    def discard_staged_photos(request: PhotoDiscardRequest) -> PhotoDiscardResponse | JSONResponse:
        try:
            return service.discard_staged_photos(request.path, request.staged_ids)
        except ProjectPathInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_path_invalid",
                "errors.projects.pathInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectNotFoundError:
            return error_response(404, "project_not_found", "errors.projects.notFound")
        except ProjectCorruptError:
            return error_response(422, "project_corrupt", "errors.projects.corrupt")

    @router.put("/projects/photos/edit", response_model=PhotoEditResponse)
    def save_photo_edit(request: PhotoEditRequest) -> PhotoEditResponse | JSONResponse:
        try:
            return service.save_photo_edit(request)
        except ProjectPathInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_path_invalid",
                "errors.projects.pathInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectNotFoundError:
            return error_response(404, "project_not_found", "errors.projects.notFound")
        except ProjectCorruptError:
            return error_response(422, "project_corrupt", "errors.projects.corrupt")
        except PhotoSlotUnknownError as error:
            return error_response(
                422,
                "photo_slot_unknown",
                "errors.photos.slotUnknown",
                field_path=f"photos.{error.slot_id}",
            )
        except PhotoNotFoundError:
            return error_response(404, "photo_not_found", "errors.photos.notFound")
        except PhotoEditInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "photo_edit_invalid",
                "errors.photos.editInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectCatalogCorruptError:
            return error_response(
                500, "project_information_corrupt", "errors.projectInformation.corrupt"
            )
        except PhotoEditWriteError:
            return error_response(500, "photo_edit_write_failed", "errors.photos.editWriteFailed")

    @router.post("/projects/declaration/preview", response_model=DeclarationPreviewResponse)
    def preview_declaration(
        request: DeclarationPreviewRequest,
    ) -> DeclarationPreviewResponse | JSONResponse:
        try:
            return service.preview_declaration(
                request.path, request.source_path, request.current_values
            )
        except ProjectPathInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_path_invalid",
                "errors.projects.pathInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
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
        except ProjectCatalogInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_catalog_invalid",
                "errors.projects.catalogInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectCatalogCorruptError:
            return error_response(
                500, "project_information_corrupt", "errors.projectInformation.corrupt"
            )
        except DeclarationSourceInvalidError:
            return error_response(422, "declaration_invalid", "errors.declaration.invalidPath")
        except DeclarationSourceMissingError:
            return error_response(
                404, "declaration_source_not_found", "errors.declaration.sourceNotFound"
            )
        except DeclarationTooLargeError:
            return error_response(422, "declaration_too_large", "errors.declaration.tooLarge")
        except DeclarationUnreadableError:
            return error_response(422, "declaration_unreadable", "errors.declaration.unreadable")
        except DeclarationNestedError:
            return error_response(422, "declaration_nested", "errors.declaration.nested")

    @router.post(
        "/projects/declaration/stage", response_model=DeclarationStageResponse, status_code=201
    )
    def stage_declaration(
        request: DeclarationStageRequest,
    ) -> DeclarationStageResponse | JSONResponse:
        try:
            return service.stage_declaration(request.path, request.source_path)
        except ProjectPathInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_path_invalid",
                "errors.projects.pathInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectNotFoundError:
            return error_response(404, "project_not_found", "errors.projects.notFound")
        except ProjectCorruptError:
            return error_response(422, "project_corrupt", "errors.projects.corrupt")
        except DeclarationSourceInvalidError:
            return error_response(422, "declaration_invalid", "errors.declaration.invalidPath")
        except DeclarationSourceMissingError:
            return error_response(
                404, "declaration_source_not_found", "errors.declaration.sourceNotFound"
            )
        except DeclarationTypeInvalidError:
            return error_response(422, "declaration_type_invalid", "errors.declaration.typeInvalid")
        except DeclarationTooLargeError:
            return error_response(422, "declaration_too_large", "errors.declaration.tooLarge")
        except DeclarationUnreadableError:
            return error_response(422, "declaration_unreadable", "errors.declaration.unreadable")
        except DeclarationNestedError:
            return error_response(422, "declaration_nested", "errors.declaration.nested")
        except DeclarationWriteError:
            return error_response(500, "declaration_write_failed", "errors.declaration.writeFailed")

    @router.post("/projects/declaration/discard", response_model=DeclarationDiscardResponse)
    def discard_staged_declaration(
        request: DeclarationDiscardRequest,
    ) -> DeclarationDiscardResponse | JSONResponse:
        try:
            return service.discard_staged_declarations(request.path, request.staged_ids)
        except ProjectPathInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_path_invalid",
                "errors.projects.pathInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectNotFoundError:
            return error_response(404, "project_not_found", "errors.projects.notFound")
        except ProjectCorruptError:
            return error_response(422, "project_corrupt", "errors.projects.corrupt")

    @router.get("/projects/photos/content", response_model=None)
    def photo_content(
        request: Request,
        path: str,
        slot_id: str,
        variant: Literal["original", "display", "thumb"] = "display",
    ) -> Response | JSONResponse:
        try:
            served = service.photo_content_path(path, slot_id, variant)
        except ProjectPathInvalidError as error:
            issues = _issues(error.issues)
            return error_response(
                422,
                "project_path_invalid",
                "errors.projects.pathInvalid",
                field_path=error.issues[0].field_path if error.issues else None,
                issues=issues,
            )
        except ProjectNotFoundError:
            return error_response(404, "project_not_found", "errors.projects.notFound")
        except ProjectCorruptError:
            return error_response(422, "project_corrupt", "errors.projects.corrupt")
        except PhotoNotFoundError:
            return error_response(404, "photo_not_found", "errors.photos.notFound")
        return conditional_file_response(
            request,
            served.path,
            media_type=served.media_type,
            cache_control=cache_control_for(served),
        )

    return router
